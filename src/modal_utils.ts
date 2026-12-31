import { isPluginManifest, normalizeGitHubRepository } from './plugin_repository.ts';
import { isPluginPlatformMismatch } from './platform_policy.ts';
import { prepareGitHubReadme } from './readme.ts';
import type Plugin from './main.ts';
import type { QPSModal } from './main_modal.ts';
import type { App, PluginManifest } from 'obsidian';
import type { HotkeysSettingTab } from 'obsidian-typings';
import { normalizePath, Notice, Platform } from 'obsidian';
import type { CPModal } from './community-plugins_modal.ts';
import { getHkeyCondition } from './modal_components.ts';
import { Filters, TargetPlatform } from './types/variables.ts';
import { getIndexFromSelectedGroup } from './groups.ts';
import { runPluginBatch, runPluginRestoreBatch } from './plugin_batch.ts';
import type { PluginBatchOptions, PluginBatchResult } from './plugin_batch.ts';
import { isEnabled as isPluginEnabled } from './utils.ts';
import { isValidPluginId } from './plugin_id.ts';
import {
	clearTemporarySwitchState,
	getEffectivePluginEnabled,
	getTemporarySwitchState,
	setTemporarySwitchState
} from './temporary_switch.ts';

export { isValidPluginId };

/** Sorts installed plugins by name alphabetically. */
export const sortByName = (plugin: Plugin, listItems: string[]): string[] => {
	const { settings } = plugin;
	const { installed } = settings;
	return listItems.sort((a, b) => installed[a].name.localeCompare(installed[b].name));
};

export const togglePlugin = async (
	modal: QPSModal,
	pluginItem: PluginInstalled
): Promise<void> => {
	const { plugin } = modal;
	if (isPluginPlatformMismatch(pluginItem, Platform.isMobile)) return;
	const shouldBeEnabled = !getEffectivePluginEnabled(plugin, pluginItem);
	// A regular switch always replaces the temporary session state with a classic toggle.
	clearTemporarySwitchState(plugin, pluginItem.id);
	try {
		if (shouldBeEnabled) await conditionalEnable(modal, pluginItem.id);
		else await modal.app.plugins.disablePluginAndSave(pluginItem.id);
	} catch (error: unknown) {
		const action = shouldBeEnabled ? 'enable' : 'disable';
		console.warn(`Quick Plugin Switcher could not ${action} ${pluginItem.id}:`, error);
		new Notice(`Could not ${action} ${pluginItem.name}.`, 4000);
	}
	// Obsidian is the source of truth, after a success as well as after a failure: an
	// operation that threw half-way must not leave QPS with a state Obsidian does not have.
	pluginItem.enabled = isPluginEnabled(modal, pluginItem.id);
	plugin.getLength();
	await reOpenModal(modal, false, true, true);
};

/** Simple notice shared by the Temporary Switch and the command palette (details were a debug aid). */
export const temporarySwitchNotice = (
	pluginItem: PluginInstalled,
	runtimeEnabled: boolean
): string => `${pluginItem.name} ${runtimeEnabled ? 'enabled' : 'disabled'}`;

export interface TemporarySwitchResult {
	/** False when the platform policy blocks the toggle (nothing was attempted). */
	attempted: boolean;
	/** Runtime state re-read from Obsidian after the toggle. */
	runtimeEnabled: boolean;
	/** True when Obsidian threw; the reconciliation still ran. */
	failed: boolean;
}

/**
 * Runtime-only switch shared by the Temporary Switch and the command palette:
 * cancels any pending startup delay, toggles without saving, and records/clears
 * the temporary state (red) against the saved next-startup baseline. Never persists.
 */
export const applyTemporarySwitch = async (
	app: App,
	plugin: Plugin,
	pluginItem: PluginInstalled,
	desiredEnabled: boolean
): Promise<TemporarySwitchResult> => {
	const { id } = pluginItem;
	if (isPluginPlatformMismatch(pluginItem, Platform.isMobile)) {
		return { attempted: false, runtimeEnabled: false, failed: false };
	}
	plugin.cancelDelayedPluginEnable(id);
	let failed = false;

	try {
		if (desiredEnabled) await app.plugins.enablePlugin(id);
		else await app.plugins.disablePlugin(id);
	} catch (error: unknown) {
		failed = true;
		const action = desiredEnabled ? 'enable' : 'disable';
		console.warn(`Quick Plugin Switcher could not temporarily ${action} ${id}:`, error);
		new Notice(`Could not temporarily ${action} ${pluginItem.name}.`, 4000);
	}

	// Reconcile from Obsidian even after a partial failure. The red state exists exactly
	// when the runtime state differs from the state saved for the next startup.
	const runtimeEnabled = app.plugins.getPlugin(id) !== null;
	if (runtimeEnabled === pluginItem.enabled) clearTemporarySwitchState(plugin, id);
	else setTemporarySwitchState(plugin, id, runtimeEnabled);

	plugin.getLength();
	return { attempted: true, runtimeEnabled, failed };
};

/** Applies a runtime-only override without changing the saved next-startup state. */
export const temporarySwitchPlugin = async (
	modal: QPSModal,
	pluginItem: PluginInstalled,
	desiredEnabled: boolean
): Promise<void> => {
	const { plugin } = modal;
	const applied = await applyTemporarySwitch(modal.app, plugin, pluginItem, desiredEnabled);
	if (!applied.attempted) return;
	await reOpenModal(modal, false, false, true);
	if (!applied.failed && applied.runtimeEnabled === desiredEnabled) {
		new Notice(temporarySwitchNotice(pluginItem, applied.runtimeEnabled), 4000);
	}
};

/** Restores the saved next-startup state now and removes the temporary indicator. */
export const clearTemporarySwitch = async (
	modal: QPSModal,
	pluginItem: PluginInstalled
): Promise<void> => {
	const { plugin } = modal;
	const { id } = pluginItem;
	if (getTemporarySwitchState(plugin, id) === undefined) return;

	plugin.cancelDelayedPluginEnable(id);
	try {
		if (isPluginEnabled(modal, id) !== pluginItem.enabled) {
			if (pluginItem.enabled && !isPluginPlatformMismatch(pluginItem, Platform.isMobile)) await modal.app.plugins.enablePlugin(id);
			else await modal.app.plugins.disablePlugin(id);
		}
	} catch (error: unknown) {
		console.warn(`Quick Plugin Switcher could not clear the temporary state of ${id}:`, error);
		new Notice(`Could not restore the saved state of ${pluginItem.name}.`, 4000);
	}

	const runtimeEnabled = isPluginEnabled(modal, id);
	if (runtimeEnabled === pluginItem.enabled) clearTemporarySwitchState(plugin, id);
	else setTemporarySwitchState(plugin, id, runtimeEnabled);
	plugin.getLength();
	await reOpenModal(modal, false, false, true);
};

//desktop only
export async function openDirectoryInFileManager(
	modal: QPSModal,
	pluginItem: PluginInstalled
): Promise<void> {
	const shell = (window as unknown as WindowWithElectron).electron!.remote.shell;
	const { vault } = modal.app;
	try {
		try {
			const filePath = vault.adapter.getFullPath(pluginItem.dir as string);
			const error = await shell.openPath(filePath);
			if (!error) return;
		} catch {
			// Try the plugins directory if this plugin's directory cannot be opened.
		}
		const plugins = vault.adapter.getFullPath(normalizePath(`${vault.configDir}/plugins`));
		const error = await shell.openPath(plugins);
		if (error) throw new Error(error);
	} catch (error: unknown) {
		console.warn('Quick Plugin Switcher could not open the plugin directory:', error);
		new Notice('Could not open the plugin directory.', 4000);
	}
}

export interface PluginRuntimeStateSnapshot {
	wasEnabled: boolean;
	savedEnabled: boolean | undefined;
	temporaryState: boolean | undefined;
}

/** Captures a plugin's live runtime state and any active temporary-switch override. */
export function capturePluginRuntimeState(
	app: App,
	plugin: Plugin,
	pluginId: string,
	fallbackSavedEnabled?: boolean
): PluginRuntimeStateSnapshot {
	const installedItem = plugin.settings.installed?.[pluginId];
	return {
		wasEnabled: Boolean(app.plugins.getPlugin(pluginId)),
		savedEnabled: installedItem?.enabled ?? fallbackSavedEnabled,
		temporaryState: getTemporarySwitchState(plugin, pluginId)
	};
}

/**
 * Restores a plugin's in-memory enabled/disabled state without calling *AndSave,
 * keeping Obsidian's saved startup list and any active temporary switch in sync.
 */
export async function restorePluginRuntimeState(
	app: App,
	plugin: Plugin,
	pluginId: string,
	snapshot: PluginRuntimeStateSnapshot,
	options: { rethrow?: boolean } = {}
): Promise<void> {
	const currentlyEnabled = Boolean(app.plugins.getPlugin(pluginId));
	try {
		if (snapshot.wasEnabled && !currentlyEnabled) {
			try {
				await app.plugins.enablePlugin(pluginId);
			} catch (error) {
				if (options.rethrow) throw error;
				console.error(
					`Could not restore the enabled state for ${pluginId}:`,
					error
				);
			}
		} else if (!snapshot.wasEnabled && currentlyEnabled) {
			try {
				await app.plugins.disablePlugin(pluginId);
			} catch (error) {
				if (options.rethrow) throw error;
				console.error(
					`Could not restore the disabled state for ${pluginId}:`,
					error
				);
			}
		}
	} finally {
		if (snapshot.temporaryState !== undefined) {
			const runtimeEnabled = Boolean(app.plugins.getPlugin(pluginId));
			const baselineEnabled =
				snapshot.savedEnabled ?? plugin.settings.installed?.[pluginId]?.enabled;
			if (baselineEnabled !== undefined) {
				if (runtimeEnabled === baselineEnabled) {
					clearTemporarySwitchState(plugin, pluginId);
				} else {
					setTemporarySwitchState(plugin, pluginId, runtimeEnabled);
				}
			}
		}
	}
}

/** Re-registers a plugin for delayed startup without overriding its temporary runtime state. */
export const delayedReEnable = async (modal: QPSModal, id: string): Promise<void> => {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed } = settings;
	if (isPluginPlatformMismatch(installed[id], Platform.isMobile)) return;
	const runtimeSnapshot = capturePluginRuntimeState(
		modal.app,
		plugin,
		id,
		installed[id].enabled
	);
	await modal.app.plugins.disablePluginAndSave(id);
	installed[id].enabled = true;
	await restorePluginRuntimeState(modal.app, plugin, id, runtimeSnapshot);
};

/**
 * Enables a plugin, using enablePlugin (no save) if it has a delay configured,
 * so the delay logic in onload can handle it — otherwise uses enablePluginAndSave.
 */
export const conditionalEnable = async (modal: QPSModal, id: string): Promise<void> => {
	const plugin = modal.plugin;
	const { installed } = plugin.settings;
	if (!installed[id] || isPluginPlatformMismatch(installed[id], Platform.isMobile)) return;
	plugin.cancelDelayedPluginEnable(id);
	if (installed[id].delayed && installed[id].time > 0) {
		await modal.app.plugins.enablePlugin(id);
		await modal.plugin.saveSettings();
	} else {
		await modal.app.plugins.enablePluginAndSave(id);
	}
};

/** Change only platform policy; never persist an exclusion as a user disable. */
export async function setPluginTarget(modal: QPSModal, item: PluginInstalled, target: TargetPlatform): Promise<void> {
	if (item.isDesktopOnly) return;
	item.target = target;
	clearTemporarySwitchState(modal.plugin, item.id);
	modal.plugin.cancelDelayedPluginEnable(item.id);
	await modal.plugin.saveSettings();
	if (target === TargetPlatform.Both) {
		// Restore normal Obsidian persistence when the restriction is removed.
		if (item.enabled) await modal.app.plugins.enablePluginAndSave(item.id);
		else await modal.app.plugins.disablePluginAndSave(item.id);
	} else if (isPluginPlatformMismatch(item, Platform.isMobile) || !item.enabled) {
		await modal.app.plugins.disablePlugin(item.id);
	} else {
		await modal.app.plugins.enablePlugin(item.id);
	}
}

/** Immediately restores a plugin from a user action, bypassing its startup delay. */
export const enablePluginImmediately = async (
	modal: QPSModal,
	id: string
): Promise<void> => {
	const plugin = modal.plugin;
	const pluginItem = plugin.settings.installed[id];
	if (!pluginItem || isPluginPlatformMismatch(pluginItem, Platform.isMobile)) return;

	const hasStartupDelay = pluginItem.delayed && pluginItem.time > 0;
	if (hasStartupDelay) {
		// Keep the configured delay for the next startup, but bypass it for this restore.
		await plugin.enablePluginNow(id);
		return;
	}

	await conditionalEnable(modal, id);
};

/** Builds injected plugin actions for the Obsidian-independent batch runner. */
function pluginBatchOptions(
	modal: QPSModal,
	ids: readonly string[],
	desiredEnabled: boolean,
	enableAction: (id: string) => Promise<void> | void = (id) =>
		enablePluginImmediately(modal, id)
): PluginBatchOptions {
	const { installed } = modal.plugin.settings;
	return {
		ids: ids.filter((id) => !installed[id] || !isPluginPlatformMismatch(installed[id], Platform.isMobile)),
		desiredEnabled,
		disable: (id) => modal.app.plugins.disablePluginAndSave(id),
		enable: enableAction,
		isEnabled: (id) => isPluginEnabled(modal, id),
		getName: (id) => installed[id]?.name,
		setEnabled: (id, enabled) => {
			clearTemporarySwitchState(modal.plugin, id);
			if (installed[id]) installed[id].enabled = enabled;
		}
	};
}

export const runPluginBatchForModal = (
	modal: QPSModal,
	ids: readonly string[],
	desiredEnabled: boolean,
	enableAction?: (id: string) => Promise<void> | void
): Promise<PluginBatchResult> =>
	runPluginBatch(pluginBatchOptions(modal, ids, desiredEnabled, enableAction));

export const runPluginRestoreBatchForModal = (
	modal: QPSModal,
	ids: readonly string[],
	clearRestoreState: () => void
): Promise<PluginBatchResult> =>
	runPluginRestoreBatch(
		pluginBatchOptions(modal, ids, true),
		clearRestoreState
	);

export const showPluginBatchNotice = (
	result: PluginBatchResult,
	action: 'Disabled' | 'Re-enabled',
	successMessage: string,
	successCount: number
): void => {
	if (!result.failed.length) {
		new Notice(successMessage, 8000);
		return;
	}

	const failedNames = [...new Set(result.failed.map(({ name, id }) => name || id))];
	new Notice(
		`${action} ${successCount} plugin${successCount === 1 ? '' : 's'}. Failed: ${failedNames.join(', ')} (see console)`,
		8000
	);
};

/** Selects all text in an input, used to make it easy to replace the current value. */
export const selectValue = (input: HTMLInputElement | null): void => {
	input?.setSelectionRange(0, input?.value.length);
};

/**
 * Sorts and filters the plugin list according to the active filter mode.
 */
export const modeSort = (
	modal: QPSModal,
	plugin: Plugin,
	listItems: string[]
): string[] => {
	const { settings } = plugin;
	const { installed, filters } = settings;

	const sortFunctions: { [key: string]: () => string[] } = {
		[Filters.enabledFirst]: () => {
			const [enabled, disabled] = listItems.reduce(
				(acc, id) => {
					acc[getEffectivePluginEnabled(plugin, installed[id]) ? 0 : 1].push(id);
					return acc;
				},
				[[], []] as [string[], string[]]
			);
			return [...sortByName(plugin, enabled), ...sortByName(plugin, disabled)];
		},
		[Filters.byGroup]: () => {
			const groupIndex = getIndexFromSelectedGroup(settings.selectedGroup);
			return groupIndex !== 0
				? sortByName(
						plugin,
						listItems.filter((i) =>
							installed[i].groupInfo.groupIndices.includes(groupIndex)
						)
					)
				: sortByName(plugin, [...listItems]);
		},
		[Filters.withDelay]: () => sortByName(plugin, listItems.filter((id) => installed[id].delayed === true && Number.isFinite(installed[id].time) && installed[id].time > 0)),
		[Filters.desktopOnly]: () => sortByName(plugin, listItems.filter((id) => installed[id].isDesktopOnly === true)),
		[Filters.notDesktopOnly]: () => sortByName(plugin, listItems.filter((id) => installed[id].isDesktopOnly !== true)),
		[Filters.hidden]: () => getHidden(modal, listItems),
		[Filters.all]: () => sortByName(plugin, [...listItems])
	};

	return (sortFunctions[filters] || sortFunctions[Filters.all])();
};

/**
 * Replaces an element in-place with a focused text input pre-filled with currentValue.
 * Used for inline editing of group names and delay values.
 */
export function createInput(
	el: HTMLElement | null,
	currentValue: string
): HTMLInputElement | undefined {
	if (el) {
		const input = document.createElement('input');
		input.type = 'text';
		input.value = currentValue;
		el.replaceWith(input);
		input.focus();
		selectValue(input);
		return input;
	} else {
		return undefined;
	}
}

/**
 * Sets modal.pressed to true for 1ms — used to debounce accidental double triggers
 * on touch/click events where a keydown and click fire simultaneously.
 */
export const pressDelay = (modal: CPModal | QPSModal): void => {
	modal.pressed = true;
	setTimeout(() => {
		modal.pressed = false;
	}, 1);
};

/** Returns the list of installed plugin ids from Obsidian's manifest registry. */
export function getInstalled(app: App): string[] {
	return Object.keys(app.plugins.manifests);
}

/**
 * Returns the official community-plugin ids in release order.
 * The list is only available once the catalog cache has been loaded: settings.commPlugins
 * is not a valid fallback because it also holds user customizations for plugins that are
 * missing from the official catalog.
 */
export function getOfficialCommunityPluginIds(settings: QPSSettings): string[] {
	return Array.isArray(settings.plugins) ? settings.plugins : [];
}

/**
 * Official community-plugin ids this vault still knows: present in the official catalogue
 * AND still customized locally. Removed plugins keep their settings but are not listed.
 */
export function getKnownCommunityPluginIds(settings: QPSSettings): string[] {
	return getOfficialCommunityPluginIds(settings).filter((id) => settings.commPlugins[id]);
}

/** Reports whether an official community-plugin catalog is available for classification. */
export function isCommunityPluginCatalogLoaded(settings: QPSSettings): boolean {
	return getOfficialCommunityPluginIds(settings).length > 0;
}

interface InstalledPluginRepositoryInfo {
	repository: string | null;
	isDevelopment: boolean;
}

const STRONG_DEVELOPMENT_FOLDER_MARKERS = ['.git'] as const;
const PACKAGE_DEVELOPMENT_FOLDER_MARKERS = [
	'package.json',
	'node_modules'
] as const;
const DEVELOPMENT_FOLDER_MARKERS = [
	...STRONG_DEVELOPMENT_FOLDER_MARKERS,
	...PACKAGE_DEVELOPMENT_FOLDER_MARKERS
] as const;

export interface DevelopmentFolderOptions {
	installedViaReleaseZip?: boolean;
}

/**
 * Detects local development plugin folders on desktop by checking markers in priority order.
 * For plugins installed by QPS via release ZIP, only strong VCS markers (.git) trigger detection
 * so bundled package.json or node_modules files do not cause false positives.
 */
export function isDevelopmentFolder(
	fullPath: string,
	options: DevelopmentFolderOptions = {}
): boolean {
	if (!Platform.isDesktop || !fullPath) return false;
	const markers = options.installedViaReleaseZip
		? STRONG_DEVELOPMENT_FOLDER_MARKERS
		: DEVELOPMENT_FOLDER_MARKERS;
	try {
		const fs = window.require('fs');
		const path = window.require('path');
		return markers.some((marker) =>
			fs.existsSync(path.join(fullPath, marker))
		);
	} catch {
		return false;
	}
}

export type ZipModeSettings = Pick<QPSSettings, 'unofficialPluginZipMode'>;

/** Detects local development plugin folders on desktop (contains .git, package.json, or node_modules). */
export function isDevelopmentPlugin(
	app: App,
	pluginItem: PluginManifest,
	settings: ZipModeSettings
): boolean {
	if (!Platform.isDesktop || !pluginItem.dir) return false;
	try {
		const pluginPath = app.vault.adapter.getFullPath(pluginItem.dir);
		if (!pluginPath) return false;

		const installedViaReleaseZip =
			settings.unofficialPluginZipMode?.[pluginItem.id] === true;
		return isDevelopmentFolder(pluginPath, { installedViaReleaseZip });
	} catch {
		return false;
	}
}

/** Returns the validated vault-relative folder path for a plugin ID. */
export function getPluginFolderPath(app: App, pluginId: string): string | null {
	if (!isValidPluginId(pluginId)) return null;
	const manifestDir = app.plugins.manifests[pluginId]?.dir;
	const pluginFolder = normalizePath(
		manifestDir ?? `${app.plugins.getPluginFolder()}/${pluginId}`
	);
	if (
		!pluginFolder ||
		pluginFolder === '.' ||
		pluginFolder.startsWith('/') ||
		pluginFolder.split('/').includes('..')
	) {
		return null;
	}
	return pluginFolder;
}

/** Checks whether an installed plugin is a local development plugin. */
export function isInstalledDevelopmentPlugin(
	app: App,
	pluginId: string,
	settings: ZipModeSettings
): boolean {
	const manifest = app.plugins.manifests[pluginId];
	return manifest ? isDevelopmentPlugin(app, manifest, settings) : false;
}

/** Checks whether the target plugin folder on disk is a local development folder, even if unloaded. */
export function isDevelopmentPluginFolderOnDisk(
	app: App,
	pluginId: string
): boolean {
	if (!Platform.isDesktop) return false;
	const pluginFolder = getPluginFolderPath(app, pluginId);
	if (!pluginFolder) return false;
	try {
		const fullPath = app.vault.adapter.getFullPath(pluginFolder);
		if (!fullPath) return false;
		return isDevelopmentFolder(fullPath);
	} catch {
		return false;
	}
}

/** Finds trusted repository metadata and detects local development plugin folders. */
function getInstalledPluginRepositoryInfo(
	app: App,
	pluginItem: PluginManifest,
	configuredRepository: string | undefined,
	settings: ZipModeSettings
): InstalledPluginRepositoryInfo {
	const isDevelopment = isDevelopmentPlugin(app, pluginItem, settings);
	if (configuredRepository?.trim()) {
		const repository = normalizeGitHubRepository(configuredRepository);
		return { repository, isDevelopment: isDevelopment || repository === null };
	}
	return {
		repository: null,
		isDevelopment
	};
}

/** Confirms an installed plugin's ID and known GitHub source match the catalog entry. */
export function isOfficialCommunityPlugin(
	app: App,
	pluginItem: PluginManifest | undefined,
	communityPlugin: PluginCommInfo,
	configuredRepository: string | undefined,
	settings: ZipModeSettings
): boolean {
	if (!pluginItem || pluginItem.id !== communityPlugin.id) return false;
	const officialRepository = normalizeGitHubRepository(communityPlugin.repo);
	if (!officialRepository) return false;

	const installedSource = getInstalledPluginRepositoryInfo(
		app,
		pluginItem,
		configuredRepository,
		settings
	);
	if (installedSource.isDevelopment) return false;
	if (installedSource.repository) {
		return installedSource.repository === officialRepository;
	}

	// Obsidian's community installer stores only the manifest, not its repository URL.
	// In that case an exact catalog ID is the only source identity the API exposes.
	return true;
}

/** Identifies installed plugins that are outside the official community-plugin catalog. */
export function isUnofficialPlugin(
	app: App,
	pluginItem: PluginInstalled,
	settings: QPSSettings
): boolean {
	const officialIds = getOfficialCommunityPluginIds(settings);
	// Keep unknown catalog state neutral until official IDs are available again.
	if (officialIds.length === 0) return false;
	if (!officialIds.includes(pluginItem.id)) return true;

	const officialPlugin = settings.commPlugins[pluginItem.id];
	if (!officialPlugin) {
		// The official catalog ID list is trusted even if its richer metadata is unavailable.
		return false;
	}

	const installedManifest = app.plugins.manifests[pluginItem.id] ?? pluginItem;
	return !isOfficialCommunityPlugin(
		app,
		installedManifest,
		officialPlugin,
		settings.unofficialPluginRepos[pluginItem.id],
		settings
	);
}

interface PluginOperationContext {
	app: App;
	plugin: Plugin;
}

const pluginOperationQueues = new Map<string, Promise<void>>();

/** Serializes QPS install, update, and uninstall operations for the same plugin ID. */
export async function withPluginOperation<T>(
	pluginId: string,
	operation: () => Promise<T>
): Promise<T> {
	const previous = pluginOperationQueues.get(pluginId) ?? Promise.resolve();
	let release!: () => void;
	const current = new Promise<void>((resolve) => {
		release = resolve;
	});
	const queued = previous.then(() => current);
	pluginOperationQueues.set(pluginId, queued);

	await previous;
	try {
		return await operation();
	} finally {
		release();
		if (pluginOperationQueues.get(pluginId) === queued) {
			pluginOperationQueues.delete(pluginId);
		}
	}
}

interface PluginInstallOptions {
	releaseTag?: string;
	useReleaseZip?: boolean;
	installer?: () => Promise<void>;
	allowReplace?: boolean;
}

/** Installs a plugin while persisting its repository and optional ZIP-install mode. */
export async function installPluginFromRepository(
	context: PluginOperationContext,
	repositoryAddress: string,
	manifest: PluginManifest,
	source: 'community' | 'unofficial',
	options: PluginInstallOptions = {}
): Promise<boolean> {
	const repository = normalizeGitHubRepository(repositoryAddress);
	if (!repository) throw new Error('Invalid GitHub repository.');
	if (!isPluginManifest(manifest)) throw new Error('Invalid plugin manifest.');
	if (Platform.isMobile && manifest.isDesktopOnly) throw new Error('This plugin only supports desktop devices.');
	if (options.useReleaseZip && !options.installer) {
		throw new Error('ZIP mode requires a validated release archive installer.');
	}

	return withPluginOperation(manifest.id, async () => {
		if (!options.allowReplace && context.app.plugins.manifests[manifest.id]) return false;
		if (isDevelopmentPluginFolderOnDisk(context.app, manifest.id)) {
			throw new Error(
				`A local development folder already exists on disk for ${manifest.id}.`
			);
		}

		const repositories = context.plugin.settings.unofficialPluginRepos;
		const zipModes = (context.plugin.settings.unofficialPluginZipMode ??= {});
		const previousRepository = repositories[manifest.id];
		const previousZipMode = zipModes[manifest.id];
		const restoreSourceSettings = (): void => {
			if (previousRepository === undefined) delete repositories[manifest.id];
			else repositories[manifest.id] = previousRepository;
			if (previousZipMode === undefined) delete zipModes[manifest.id];
			else zipModes[manifest.id] = previousZipMode;
		};

		if (source === 'unofficial') {
			repositories[manifest.id] = repository;
			if (options.useReleaseZip) zipModes[manifest.id] = true;
			else delete zipModes[manifest.id];
		} else {
			delete repositories[manifest.id];
			delete zipModes[manifest.id];
		}

		try {
			await context.plugin.saveSettings();
		} catch (error) {
			restoreSourceSettings();
			throw error;
		}

		const isReplacing =
			Boolean(options.allowReplace && context.app.plugins.manifests[manifest.id]) &&
			manifest.id !== SELF_PLUGIN_ID;
		const runtimeSnapshot = isReplacing
			? capturePluginRuntimeState(context.app, context.plugin, manifest.id)
			: null;

		try {
			if (runtimeSnapshot?.wasEnabled) {
				await context.app.plugins.disablePlugin(manifest.id);
			}
			if (options.installer) {
				await options.installer();
			} else {
				await context.app.plugins.installPlugin(
					repository,
					options.releaseTag ?? manifest.version,
					manifest
				);
			}
		} catch (error) {
			if (!context.app.plugins.manifests[manifest.id]) {
				restoreSourceSettings();
				try {
					await context.plugin.saveSettings();
				} catch (saveError) {
					console.error('Failed to restore plugin source settings after install failure:', saveError);
				}
			}
			throw error;
		} finally {
			if (runtimeSnapshot && context.app.plugins.manifests[manifest.id]) {
				await restorePluginRuntimeState(
					context.app,
					context.plugin,
					manifest.id,
					runtimeSnapshot
				);
			}
		}

		try {
			await context.plugin.installedUpdate();
		} catch (error) {
			console.error('Plugin installed, but Quick Plugin Switcher could not refresh its plugin list:', error);
		}
		return true;
	});
}

interface PluginUninstallOptions {
	allowDevelopment?: boolean;
}

/** Uninstalls a plugin and clears its saved source before another operation can run. */
export async function uninstallPluginAndClearSource(
	context: PluginOperationContext,
	pluginId: string,
	options: PluginUninstallOptions = {}
): Promise<boolean> {
	return withPluginOperation(pluginId, async () => {
		if (
			!options.allowDevelopment &&
			isInstalledDevelopmentPlugin(context.app, pluginId, context.plugin.settings)
		) {
			return false;
		}
		if (context.app.plugins.manifests[pluginId]) {
			await context.app.plugins.uninstallPlugin(pluginId);
		}

		delete context.plugin.settings.unofficialPluginRepos[pluginId];
		delete context.plugin.settings.unofficialPluginZipMode[pluginId];
		try {
			await context.plugin.installedUpdate();
		} catch (error) {
			console.error('Plugin uninstalled, but Quick Plugin Switcher could not refresh its plugin list:', error);
		}

		// Obsidian can briefly retain an uninstalled manifest. Never let reconciliation
		// recreate the QPS entry after the uninstall itself has succeeded.
		delete context.plugin.settings.installed[pluginId];
		context.plugin.getLength();
		try {
			await context.plugin.saveSettings();
		} catch (saveError) {
			console.error('Plugin uninstalled, but its saved QPS state could not be cleared:', saveError);
			throw new Error(
				'Plugin was uninstalled, but Quick Plugin Switcher could not save the cleared plugin state.'
			);
		}
		return true;
	});
}

/** Returns only items currently marked as hidden in the active modal context. */
export function getHidden(modal: QPSModal | CPModal, listItems: string[]): string[] {
	const { settings } = modal.plugin;
	const { installed, commPlugins } = settings;
	if (modal.modalKind === 'installed') {
		return listItems.filter((key) => installed[key].groupInfo.hidden === true);
	}
	return listItems.filter((key) => commPlugins[key].groupCommInfo.hidden === true);
}

/** Filters community plugins that currently have a note attached. */
export function getHasNote(modal: CPModal, listItems: string[]): string[] {
	return listItems.filter((item) => modal.plugin.settings.commPlugins[item].hasNote);
}

/** Checks installation state against the live Obsidian manifest registry. */
export function isInstalled(app: App, id: string): boolean {
	return getInstalled(app).includes(id);
}

export const SELF_PLUGIN_ID = 'quick-plugin-switcher';

/** Places Quick Plugin Switcher itself at the end of a pending update batch. */
export function orderUpdatesWithSelfLast<T extends { id: string }>(
	items: readonly T[],
	selfPluginId = SELF_PLUGIN_ID
): T[] {
	const others: T[] = [];
	const selfItems: T[] = [];
	for (const item of items) {
		if (item.id === selfPluginId) selfItems.push(item);
		else others.push(item);
	}
	return [...others, ...selfItems];
}

/** Finds the nearest vertically scrollable ancestor: the element the modal's list scrolls in. */
export function getScrollContainer(element: HTMLElement): HTMLElement | null {
	let ancestor: HTMLElement | null = element;
	while (ancestor && ancestor !== document.body) {
		const overflowY = window.getComputedStyle(ancestor).overflowY;
		if (
			overflowY === 'auto' ||
			overflowY === 'scroll' ||
			overflowY === 'overlay'
		) {
			return ancestor;
		}
		ancestor = ancestor.parentElement;
	}
	return null;
}

/**
 * Persists and refreshes the installed-plugin modal. The list is rebuilt from scratch, so
 * `keepScrollPosition` puts the scroll bar back where the user was (an action that does not
 * change the list, such as toggling a plugin, must not send them back to the top).
 */
export async function reOpenModal(
	modal: QPSModal | CPModal,
	searchInit = false,
	persistSettings = true,
	keepScrollPosition = false
): Promise<void> {
	if (modal.plugin.isUnloading()) return;
	if (modal.modalKind === 'community') modal.cancelPendingCommunityWork();
	if (persistSettings) {
		await modal.plugin.saveSettings();
	}
	if (modal.plugin.isUnloading()) return;
	const scrollTop = keepScrollPosition
		? (getScrollContainer(modal.items)?.scrollTop ?? null)
		: null;
	modal.searchInit = searchInit;
	await modal.onOpen();
	if (scrollTop !== null) {
		const container = getScrollContainer(modal.items);
		if (container) container.scrollTop = scrollTop;
	}
}

/** Persists and refreshes the installed-plugin modal after a bulk operation. */
export async function finishPluginBatch(
	modal: QPSModal,
	reopen: () => Promise<void>
): Promise<void> {
	try {
		modal.plugin.getLength();
	} catch (error) {
		console.error('Failed to update plugin counts after a bulk operation:', error);
	}

	try {
		await modal.plugin.saveSettings();
	} catch (error) {
		console.error('Failed to save plugin state after a bulk operation:', error);
	}

	try {
		await reopen();
	} catch (error) {
		console.error('Failed to refresh the plugin modal after a bulk operation:', error);
	}
}

export async function openPluginSettings(
	modal: QPSModal | CPModal,
	pluginItem: PluginInstalled | PluginCommInfo
): Promise<void> {
	const installedItem = modal.plugin.settings.installed[pluginItem.id];
	const enabled = installedItem
		? getEffectivePluginEnabled(modal.plugin, installedItem)
		: false;

	if (!enabled) {
		new Notice('Plugin disabled, no Settings to show', 3500);
		return;
	}

	const pluginSettings = modal.app.setting.openTabById(pluginItem.id);
	if (!pluginSettings) {
		new Notice('No Settings on this plugin', 2500);
		return;
	}
	modal.app.setting.open();
	await pluginSettings?.display();
}

/**
 * Navigates to the hotkeys settings tab and pre-fills the search with the plugin name,
 * so the user lands directly on that plugin's hotkeys.
 */
export const showHotkeysFor = async function (
	modal: QPSModal | CPModal,
	pluginItem: PluginInstalled | PluginCommInfo
): Promise<void> {
	const installedItem = modal.plugin.settings.installed[pluginItem.id];
	const enabled = installedItem
		? getEffectivePluginEnabled(modal.plugin, installedItem)
		: false;

	if (!enabled) {
		new Notice('Plugin disabled, no HotKeys to show', 3500);
		return;
	}

	const condition = getHkeyCondition(modal, pluginItem);
	if (!condition) {
		new Notice('No HotKeys on this plugin', 2500);
		return;
	}
	await modal.app.setting.open();
	const openedTab = await modal.app.setting.openTabById('hotkeys');
	const tab = (openedTab ?? modal.app.setting.activeTab) as
		| (HotkeysSettingTab & {
				setQuery?: (query: string) => void;
				updateHotkeyVisibility?: () => void;
		  })
		| null;
	// Defensive guard: setting tab activation can fail silently or change internal methods across Obsidian versions.
	if (!tab) return;
	let name = pluginItem.name;
	if (modal.modalKind === 'community') {
		name = modal.plugin.settings.installed[pluginItem.id]?.name ?? pluginItem.name;
	}
	const query = `${name}:`;
	if (typeof tab.setQuery === 'function') {
		tab.setQuery(query);
	} else if (tab.searchComponent) {
		tab.searchComponent.setValue(query);
		if (typeof tab.updateHotkeyVisibility === 'function') {
			tab.updateHotkeyVisibility();
		} else if (typeof tab.searchComponent.onChanged === 'function') {
			tab.searchComponent.onChanged();
		} else {
			tab.searchComponent.inputEl?.dispatchEvent(
				new Event('input', { bubbles: true })
			);
		}
	}
	tab.searchComponent?.inputEl?.blur();
};

/** Resolve README resources while retaining HTML blocks for Obsidian's renderer. */
export function modifyGitHubLinks(content: string, pluginItem: PluginCommInfo, readmePath = 'README.md'): string {
	return prepareGitHubReadme(content, pluginItem.repo, readmePath);
}

/** Returns the element currently under the stored mouse position in the modal. */
export function getElementFromMousePosition(modal: QPSModal | CPModal): Element | null {
	if (modal.mousePosition) {
		const elementFromPoint = document.elementFromPoint(
			modal.mousePosition.x,
			modal.mousePosition.y
		);
		return elementFromPoint;
	}
	return null;
}

/** Focuses the search input after a delay, needed because the DOM may not be ready yet. */
export function focusSearchInput(time: number): void {
	setTimeout(() => {
		(
			document.querySelector('.qps-search-component input') as HTMLInputElement
		)?.focus();
	}, time);
}

/** Polls until the getter returns a truthy value or the timeout expires. */
function waitForElement<T>(
	getter: () => T | null | undefined,
	timeoutMs = 2000
): Promise<T | null> {
	return new Promise((resolve) => {
		const start = Date.now();
		const tick = (): void => {
			const value = getter();
			if (value) {
				resolve(value);
				return;
			}
			if (Date.now() - start > timeoutMs) {
				resolve(null);
				return;
			}
			setTimeout(tick, 50);
		};
		tick();
	});
}

/**
 * Opens Settings > General, clicks the startup time button, and optionally
 * expands the last top-level collapsible row (Community plugins) in the breakdown modal.
 */
export async function openStartupBreakdown(
	app: App,
	expandCommunityPlugins = true
): Promise<void> {
	const setting = app.setting;
	setting.open();
	setting.openTabById('general');

	// The settings window may have its own document, so we go through the tab container.
	const button = await waitForElement<HTMLElement>(
		() =>
			setting.activeTab?.containerEl?.querySelector<HTMLElement>(
				'.extra-setting-button:has(svg.lucide-timer)'
			) ?? null
	);
	if (!button) {
		new Notice(
			'Startup time button not found. Enable "Debug startup time" in Settings → General → Advanced.',
			4500
		);
		return;
	}

	const doc = button.ownerDocument;
	button.click();

	if (!expandCommunityPlugins) return;

	// Top-level collapsible rows only (nested rows like "Boot" are excluded).
	const getTopRows = (): HTMLElement[] =>
		Array.from(doc.querySelectorAll<HTMLElement>('.tree-item')).filter(
			(el) =>
				!el.parentElement?.closest('.tree-item') &&
				el.querySelector(':scope > .tree-item-self.mod-collapsible')
		);

	// Community plugins is assumed to be the last collapsible top-level row (language-independent).
	const row = await waitForElement<HTMLElement>(
		() => getTopRows().at(-1) ?? null,
		3000
	);

	if (!row) {
		console.warn('No collapsible row found in the startup breakdown.');
		return;
	}

	if (row.classList.contains('is-collapsed')) {
		row.querySelector<HTMLElement>(':scope > .tree-item-self')?.click();
	}
	row.scrollIntoView({ block: 'center' });
}
