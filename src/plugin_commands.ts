import { Notice, Platform } from 'obsidian';
import type QuickPluginSwitcher from './main.ts';
import type { QPSModal } from './main_modal.ts';
import { TargetPlatform } from './types/variables.ts';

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
	const disabled =
		(Platform.isDesktop && pluginItem.target === TargetPlatform.Mobile) ||
		(Platform.isMobile && pluginItem.target === TargetPlatform.Desktop);
	plugin.addCommand({
		id: getPluginCommandId(pluginItem),
		name: getPluginCommandName(pluginItem),
		callback: async () => {
			const isLoaded = modal.app.plugins.getPlugin(pluginItem.id);
			if (disabled) {
				new Notice(`${pluginItem.name} not available on this platform`, 2500);
				return;
			}
			if (isLoaded) {
				new Notice(`${pluginItem.name} disabled`, 2500);
				modal.app.plugins.disablePlugin(pluginItem.id);
			} else {
				new Notice(`${pluginItem.name} enabled`, 2500);
				modal.app.plugins.enablePlugin(pluginItem.id);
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
