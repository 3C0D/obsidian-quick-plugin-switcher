import type Plugin from './main.ts';
import type { QPSModal } from './main_modal.ts';
import type { App, PluginManifest } from 'obsidian';
import type { HotkeysSettingTab } from 'obsidian-typings';
import { normalizePath, Notice, Platform } from 'obsidian';
import type { CPModal } from './community-plugins_modal.ts';
import { getHkeyCondition } from './modal_components.ts';
import { Filters } from './types/variables.ts';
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

/** Applies a runtime-only override without changing the saved next-startup state. */
export const temporarySwitchPlugin = async (
	modal: QPSModal,
	pluginItem: PluginInstalled,
	desiredEnabled: boolean
): Promise<void> => {
	const { plugin } = modal;
	const { id } = pluginItem;
	plugin.cancelDelayedPluginEnable(id);
	let failed = false;

	try {
		if (desiredEnabled) await modal.app.plugins.enablePlugin(id);
		else await modal.app.plugins.disablePlugin(id);
	} catch (error: unknown) {
		failed = true;
		const action = desiredEnabled ? 'enable' : 'disable';
		console.warn(
			`Quick Plugin Switcher could not temporarily ${action} ${id}:`,
			error
		);
		new Notice(`Could not temporarily ${action} ${pluginItem.name}.`, 4000);
	}

	// Reconcile from Obsidian even after a partial failure. The red state exists exactly
	// when the runtime state differs from the state saved for the next startup.
	const runtimeEnabled = isPluginEnabled(modal, id);
	if (runtimeEnabled === pluginItem.enabled) clearTemporarySwitchState(plugin, id);
	else setTemporarySwitchState(plugin, id, runtimeEnabled);

	plugin.getLength();
	await reOpenModal(modal, false, false, true);
	if (!failed && runtimeEnabled === desiredEnabled) {
		new Notice(
			runtimeEnabled === pluginItem.enabled
				? `${pluginItem.name}: saved state restored (${runtimeEnabled ? 'enabled' : 'disabled'}).`
				: `${pluginItem.name} temporarily ${desiredEnabled ? 'enabled' : 'disabled'}; ` +
					`${pluginItem.enabled ? 'enabled' : 'disabled'} at next startup.`,
			4000
		);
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
			if (pluginItem.enabled) await modal.app.plugins.enablePlugin(id);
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
	const filePath = modal.app.vault.adapter.getFullPath(pluginItem.dir as string);
	try {
		await shell.openPath(filePath);
	} catch {
		const plugins = modal.app.vault.adapter.getFullPath('.obsidian/plugins');
		await shell.openPath(plugins);
	}
}

/**
 * Disables then immediately re-enables a plugin without saving between the two steps,
 * used to apply a delayed start without persisting the disabled state.
 */
export const delayedReEnable = async (modal: QPSModal, id: string): Promise<void> => {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed } = settings;
	await modal.app.plugins.disablePluginAndSave(id);
	await modal.app.plugins.enablePlugin(id);
	installed[id].enabled = true;
};

/**
 * Enables a plugin, using enablePlugin (no save) if it has a delay configured,
 * so the delay logic in onload can handle it — otherwise uses enablePluginAndSave.
 */
export const conditionalEnable = async (modal: QPSModal, id: string): Promise<void> => {
	const plugin = modal.plugin;
	plugin.cancelDelayedPluginEnable(id);
	const { installed } = plugin.settings;
	if (installed[id].delayed && installed[id].time > 0) {
		await modal.app.plugins.enablePlugin(id);
		await modal.plugin.saveSettings();
	} else {
		await modal.app.plugins.enablePluginAndSave(id);
	}
};

/** Immediately restores a plugin from a user action, bypassing its startup delay. */
export const enablePluginImmediately = async (
	modal: QPSModal,
	id: string
): Promise<void> => {
	const plugin = modal.plugin;
	const pluginItem = plugin.settings.installed[id];
	if (!pluginItem) return;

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
		ids,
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

/** Reports whether an official community-plugin catalog is available for classification. */
export function isCommunityPluginCatalogLoaded(settings: QPSSettings): boolean {
	return getOfficialCommunityPluginIds(settings).length > 0;
}

/** Validates the required fields and path-safe ID of an Obsidian plugin manifest. */
export function isPluginManifest(value: unknown): value is PluginManifest {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const manifest = value as Record<string, unknown>;
	return (
		isValidPluginId(manifest.id) &&
		typeof manifest.name === 'string' &&
		manifest.name.trim().length > 0 &&
		typeof manifest.version === 'string' &&
		manifest.version.trim().length > 0 &&
		(manifest.author === undefined || typeof manifest.author === 'string') &&
		(manifest.minAppVersion === undefined ||
			typeof manifest.minAppVersion === 'string') &&
		(manifest.description === undefined || typeof manifest.description === 'string')
	);
}

/** Normalizes a GitHub repository URL, clone URL, or owner/repository path. */
export function normalizeGitHubRepository(input: string): string | null {
	const value = input.trim().replace(/^git\+/i, '');
	if (!value) return null;

	let path = value;
	if (/^git@github\.com:/i.test(value)) {
		path = value.replace(/^git@github\.com:/i, '');
	} else if (/^(https?:\/\/|git:\/\/|ssh:\/\/|www\.github\.com\/|github\.com\/)/i.test(value)) {
		const urlValue = /^(https?:\/\/|git:\/\/|ssh:\/\/)/i.test(value)
			? value
			: `https://${value}`;
		try {
			const url = new URL(urlValue);
			if (!['github.com', 'www.github.com'].includes(url.hostname.toLowerCase())) {
				return null;
			}
			path = url.pathname;
		} catch {
			return null;
		}
	} else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || value.startsWith('/')) {
		return null;
	} else if (/^github:/i.test(value)) {
		path = value.replace(/^github:/i, '');
	}

	const parts = path.split('/').filter(Boolean);
	if (parts.length !== 2) return null;
	const owner = parts[0];
	const rawRepository = parts[1];
	if (!owner || !rawRepository) return null;
	const repository = rawRepository.replace(/\.git$/i, '');
	const validPart = (part: string | undefined): part is string =>
		Boolean(part && /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..');
	if (!validPart(owner) || !validPart(repository)) return null;
	return `${owner}/${repository}`.toLowerCase();
}

const GITHUB_USERNAME_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const RESERVED_GITHUB_PATHS = new Set([
	'about',
	'apps',
	'collections',
	'contact',
	'enterprise',
	'events',
	'explore',
	'features',
	'issues',
	'login',
	'marketplace',
	'new',
	'notifications',
	'orgs',
	'pricing',
	'pulls',
	'search',
	'security',
	'settings',
	'signup',
	'sponsors',
	'team',
	'topics',
	'trending',
	'users'
]);

/** Validates a standalone GitHub username/organization handle. */
export function extractGitHubUsernameCandidate(input?: string): string | null {
	const value = input?.trim() ?? '';
	if (!value || !GITHUB_USERNAME_PATTERN.test(value)) return null;
	const lower = value.toLowerCase();
	if (RESERVED_GITHUB_PATHS.has(lower)) return null;
	return lower;
}

/** Extracts a GitHub profile owner from a URL like https://github.com/owner. */
export function extractGitHubOwner(input?: string): string | null {
	const value = input?.trim() ?? '';
	if (!value) return null;
	if (!/^(https?:\/\/|www\.github\.com\/|github\.com\/)/i.test(value)) return null;
	const urlValue = /^https?:\/\//i.test(value) ? value : `https://${value}`;
	try {
		const url = new URL(urlValue);
		if (!['github.com', 'www.github.com'].includes(url.hostname.toLowerCase())) {
			return null;
		}
		const parts = url.pathname.split('/').filter(Boolean);
		if (parts.length !== 1) return null;
		return extractGitHubUsernameCandidate(parts[0]);
	} catch {
		return null;
	}
}

export interface GitHubRepositoryCandidate {
	fullName: string;
	name: string;
	description?: string | null;
}

const REPO_STOPWORDS = new Set([
	'a',
	'an',
	'and',
	'by',
	'for',
	'in',
	'obsidian',
	'of',
	'on',
	'plugin',
	'the',
	'to',
	'with'
]);

function tokenizePluginLabel(value: string): string[] {
	return value
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);
}

function stripObsidianWrapperTokens(tokens: string[]): string[] {
	const stripped = tokens.filter((token) => token !== 'obsidian' && token !== 'plugin');
	return stripped.length > 0 ? stripped : tokens;
}

/**
 * Ranks GitHub repositories by name/description relevance to an installed plugin
 * so manifest.json verification checks the most likely repositories first.
 */
export function rankGitHubRepositoryCandidates(
	pluginId: string,
	pluginName: string,
	repositories: readonly GitHubRepositoryCandidate[],
	maxCandidates = 20
): string[] {
	const idTokens = stripObsidianWrapperTokens(tokenizePluginLabel(pluginId));
	const nameTokens = stripObsidianWrapperTokens(tokenizePluginLabel(pluginName));
	const idKey = idTokens.join('-');
	const nameKey = nameTokens.join('-');
	const significantTargetTokens = new Set(
		[...idTokens, ...nameTokens].filter(
			(token) => token.length > 1 && !REPO_STOPWORDS.has(token)
		)
	);

	const scored: Array<{ repo: string; score: number }> = [];
	const seen = new Set<string>();

	for (const candidate of repositories) {
		const normalized = normalizeGitHubRepository(candidate.fullName);
		if (!normalized || seen.has(normalized)) continue;
		seen.add(normalized);

		const rawRepoTokens = tokenizePluginLabel(candidate.name);
		const repoTokens = stripObsidianWrapperTokens(rawRepoTokens);
		const repoKey = repoTokens.join('-');
		const repoDescription = candidate.description?.toLowerCase() ?? '';
		const mentionsObsidian =
			rawRepoTokens.includes('obsidian') || repoDescription.includes('obsidian');

		let score = 0;
		if (repoKey && (repoKey === idKey || repoKey === nameKey)) {
			score += 1000;
		} else if (
			repoKey &&
			((idKey && (repoKey.includes(idKey) || idKey.includes(repoKey))) ||
				(nameKey && (repoKey.includes(nameKey) || nameKey.includes(repoKey))))
		) {
			score += 200;
		}

		const repoSignificantTokens = new Set(
			repoTokens.filter((token) => token.length > 1 && !REPO_STOPWORDS.has(token))
		);
		let overlap = 0;
		for (const token of repoSignificantTokens) {
			if (significantTargetTokens.has(token)) overlap++;
		}
		if (overlap > 0) {
			score += overlap * 30;
			if (significantTargetTokens.size > 0) {
				score += Math.round((overlap / significantTargetTokens.size) * 40);
			}
		}

		if (mentionsObsidian) {
			score += overlap > 0 || score > 0 ? 15 : 5;
		}

		if (score > 0) {
			scored.push({ repo: normalized, score });
		}
	}

	scored.sort((a, b) => b.score - a.score);
	return scored.slice(0, maxCandidates).map((entry) => entry.repo);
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

		try {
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

	const condition = await getHkeyCondition(modal, pluginItem);
	if (!condition) {
		new Notice('No HotKeys on this plugin', 2500);
		return;
	}
	await modal.app.setting.open();
	await modal.app.setting.openTabById('hotkeys');
	const tab = modal.app.setting.activeTab as HotkeysSettingTab | null;
	// Defensive guard: setting tab activation is async and can fail silently.
	if (!tab) return;
	let name = pluginItem.name;
	if (modal.modalKind === 'community') {
		name = modal.plugin.settings.installed[pluginItem.id].name;
	}
	tab.searchComponent.inputEl.value = name + ':';
	tab.updateHotkeyVisibility();
	tab.searchComponent.inputEl.blur();
};

/**
 * Rewrites relative URLs in a README's markdown/HTML content to absolute GitHub URLs,
 * so that images and links render correctly when displayed outside of GitHub.
 */
export function modifyGitHubLinks(content: string, pluginItem: PluginCommInfo): string {
	const baseUrl = `https://githubusercontent.com/${pluginItem.repo}/raw/HEAD/`;

	// absolute URLs need a space before closing quote to prevent Obsidian from swallowing the quote
	content = content.replace(
		/(?!href=\s*)(["'])(https?:\/\/[^"'\s]+)(["'])/g,
		(_, openChar, url, closeChar): string => {
			return `${openChar}${url} ${closeChar}`;
		}
	);

	// relative URLs need to be resolved against the raw GitHub base URL
	const normalizeUrl = (url: string): string => {
		if (url.startsWith('http')) return url;
		return url.startsWith('.')
			? `https://github.com/${pluginItem.repo}/raw/HEAD${url.substring(1)}`
			: `https://github.com/${pluginItem.repo}/raw/HEAD/${url}`;
	};

	const extractDimensions = (
		match: string
	): { width: number | null; height: number | null } => {
		const getDimension = (type: string): number | null => {
			const patterns = [
				// style="width: 100px" or style="width: 100"
				new RegExp(
					`style=["'][^"']*${type}\\s*:\\s*(\\d+)(?:px|em|rem|%)?\\s*(!important)?["']`,
					'i'
				),
				// width="100px", width='100' or width=100
				new RegExp(
					`${type}\\s*=\\s*["']?(\\d+)(?:px|em|rem|%)?["']?(?:\\s|>)`,
					'i'
				)
			];

			for (const pattern of patterns) {
				// pattern.exec is RegExp.exec, not a shell command — false positive for OS injection
				const newMatch = pattern.exec(match); // nosemgrep
				if (newMatch && newMatch[1]) {
					return parseInt(newMatch[1], 10);
				}
			}
			return null;
		};

		return {
			width: getDimension('width'),
			height: getDimension('height')
		};
	};

	// convert <img> tags to markdown syntax, preserving dimensions for Obsidian's image resizing
	content = content.replace(
		/<img[^>]*src=["']?(\.?\/?[^"'\s]+)["']?[^>]*>/gi,
		(match, url) => {
			const normalizedUrl = normalizeUrl(url.trim());
			const { width, height } = extractDimensions(match);

			const altMatch = match.match(/alt=["']([^"']*)["']/i);
			const alt = altMatch ? altMatch[1] : 'Image';

			if (width && height) return `![${alt}|${width}x${height}](${normalizedUrl})`;
			if (width) return `![${alt}|${width}](${normalizedUrl})`;
			if (height) return `![${alt}|${height}](${normalizedUrl})`;
			return `![${alt}](${normalizedUrl})`;
		}
	);

	// resolve relative markdown links (but not anchors # or absolute /)
	content = content.replace(
		/(!?)\[(.*?)\]\(((?!http)(?!#)(?!\/).*?)\)/g,
		(_, isImage, text, link) => `${isImage}[${text}](${baseUrl}${link})`
	);

	// rewrite github.com blob URLs to raw.githubusercontent.com so images actually load
	content = content.replace(
		/https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+?)\.(png|jpe?g|gif|svg|webp)/gi,
		(_, user, repo, branch, path, ext) =>
			`https://raw.githubusercontent.com/${user}/${repo}/${branch}/${path}.${ext}`
	);

	return content;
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

/** Known labels of the "Community plugins" row in the startup breakdown. */
const COMMUNITY_PLUGINS_LABEL =
	/community plugins|plugins? communautaires?|modules? compl[ée]mentaires?/i;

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
 * expands the "Community plugins" row in the resulting breakdown modal.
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

	// Rows that have their own label (excludes nested wrappers).
	const getRows = (): HTMLElement[] =>
		Array.from(doc.querySelectorAll<HTMLElement>('.tree-item')).filter((el) =>
			el.querySelector(':scope > .tree-item-self .startup-label')
		);

	const row = await waitForElement<HTMLElement>(
		() =>
			getRows().find((el) =>
				COMMUNITY_PLUGINS_LABEL.test(
					el.querySelector('.startup-label')?.textContent ?? ''
				)
			) ?? null,
		3000
	);

	if (!row) {
		console.warn(
			'Community plugins row not found. Labels seen:',
			getRows().map((el) => el.querySelector('.startup-label')?.textContent)
		);
		return;
	}

	if (row.classList.contains('is-collapsed')) {
		row.querySelector<HTMLElement>(':scope > .tree-item-self')?.click();
	}
	row.scrollIntoView({ block: 'center' });
}
