import { isPluginPlatformMismatch } from './platform_policy.ts';
import { Notice, Platform } from 'obsidian';
import type QuickPluginSwitcher from './main.ts';
import type { QPSModal } from './main_modal.ts';
import { applyTemporarySwitch, temporarySwitchNotice } from './modal_utils.ts';
import { getEffectivePluginEnabled } from './temporary_switch.ts';

/** Returns the command identifier registered with Obsidian for an installed plugin. */
export function getPluginCommandId(pluginItem: PluginInstalled): string {
	return `${pluginItem.id}-switcher`;
}

/** Returns the command name as registered with Obsidian (without the plugin prefix). */
export function getPluginCommandName(pluginItem: PluginInstalled): string {
	return '⇔ switch ' + pluginItem.name.toLocaleLowerCase();
}

/** Returns the full command label as it appears in Obsidian's command palette. */
export function getCommandPaletteName(
	plugin: QuickPluginSwitcher,
	pluginItem: PluginInstalled
): string {
	return `${plugin.manifest.name}: ${getPluginCommandName(pluginItem)}`;
}

/**
 * Registers a toggle command for the plugin in Obsidian's command palette.
 * The command is disabled (with notice) if the plugin targets a different platform.
 */
export async function addCommandToPlugin(
	modal: QPSModal | QuickPluginSwitcher,
	pluginItem: PluginInstalled
): Promise<void> {
	const plugin = 'plugin' in modal ? modal.plugin : modal;
	if (!pluginItem.commandified) return;
	let running = false;

	plugin.addCommand({
		id: getPluginCommandId(pluginItem),
		name: getPluginCommandName(pluginItem),
		callback: async () => {
			if (running) return;
			running = true;
			try {
				// Re-read the entry: installedUpdate() replaces it, so the captured object can be stale.
				const current = plugin.settings.installed[pluginItem.id];
				if (!current) {
					await removeCommandFromPlugin(plugin, pluginItem);
					new Notice(`${pluginItem.name} is no longer installed.`, 2500);
					return;
				}
				if (isPluginPlatformMismatch(current, Platform.isMobile)) {
					new Notice(`${current.name} not available on this platform`, 2500);
					return;
				}
				// Exactly what Ctrl+click on the switch does: a runtime-only
				// temporary toggle, never saved, red until restored.
				const desiredEnabled = !getEffectivePluginEnabled(plugin, current);
				const applied = await applyTemporarySwitch(
					plugin.app,
					plugin,
					current,
					desiredEnabled
				);
				if (applied.attempted && !applied.failed) {
					if (applied.runtimeEnabled === desiredEnabled) {
						new Notice(temporarySwitchNotice(current, applied.runtimeEnabled, desiredEnabled), 4000);
					} else {
						new Notice(`Could not ${desiredEnabled ? 'enable' : 'disable'} ${current.name}. See console for details.`, 5000);
					}
				}
			} catch (error: unknown) {
				console.warn(`Quick Plugin Switcher could not switch ${pluginItem.id}:`, error);
				new Notice(`Could not switch ${pluginItem.name}. See console for details.`, 5000);
			} finally {
				running = false;
			}
		}
	});
}

// removeCommandFromPlugin
export async function removeCommandFromPlugin(
	modal: QPSModal | QuickPluginSwitcher,
	pluginItem: PluginInstalled
): Promise<void> {
	const plugin = 'plugin' in modal ? modal.plugin : modal;
	const commandId = `${plugin.manifest.id}:${getPluginCommandId(pluginItem)}`;
	plugin.app.commands.removeCommand(commandId);
}

/** Updates command registration and its persisted flag as one recoverable operation. */
export async function setPluginCommandifiedState(
	plugin: QuickPluginSwitcher,
	pluginItem: PluginInstalled,
	commandified: boolean
): Promise<void> {
	const previousCommandified = pluginItem.commandified;
	const wasCommandified = Boolean(previousCommandified);
	if (wasCommandified === commandified) return;

	try {
		if (commandified) {
			pluginItem.commandified = true;
			await addCommandToPlugin(plugin, pluginItem);
		} else {
			delete pluginItem.commandified;
			await removeCommandFromPlugin(plugin, pluginItem);
		}
		await plugin.saveSettings();
	} catch (error: unknown) {
		if (previousCommandified === undefined) {
			delete pluginItem.commandified;
		} else {
			pluginItem.commandified = previousCommandified;
		}

		try {
			if (wasCommandified) {
				await addCommandToPlugin(plugin, pluginItem);
			} else {
				await removeCommandFromPlugin(plugin, pluginItem);
			}
		} catch (rollbackError: unknown) {
			console.error('Failed to restore plugin command after update failure:', rollbackError);
		}

		throw error;
	}
}
