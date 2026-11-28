import type Plugin from './main.ts';
import { QPSModal } from './main_modal.ts';
import type { App, PluginManifest } from 'obsidian';
import type { HotkeysSettingTab } from 'obsidian-typings';
import { Notice, Platform } from 'obsidian';
import { confirm } from './secondary_modals.ts';
import { CPModal } from './community-plugins_modal.ts';
import { getHkeyCondition } from './modal_components.ts';
import { Filters } from './types/variables.ts';
import { getIndexFromSelectedGroup } from './groups.ts';

/**
 * Reset most switched values.
 */
export const reset = async (modal: QPSModal): Promise<void> => {
	const { plugin } = modal;
	const confirmed = await confirm(modal.app, 'Reset most switched values?', 250);
	if (confirmed) {
		plugin.reset = true; //if true, reset done in modal>addItems()
		plugin.getLength();
		await reOpenModal(modal);
		new Notice('Done', 2500);
	} else {
		new Notice('Operation cancelled', 2500);
	}
};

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
	pluginItem.enabled = !pluginItem.enabled;
	pluginItem.enabled
		? await conditionalEnable(modal, pluginItem.id)
		: await modal.app.plugins.disablePluginAndSave(pluginItem.id);
	plugin.getLength();
	await reOpenModal(modal);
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
	const { installed } = modal.plugin.settings;
	if (installed[id].delayed && installed[id].time > 0) {
		await modal.app.plugins.enablePlugin(id);
		await modal.plugin.saveSettings();
	} else {
		installed[id].switched++; // besoin que là?
		await modal.app.plugins.enablePluginAndSave(id);
	}
};

/** Selects all text in an input, used to make it easy to replace the current value. */
export const selectValue = (input: HTMLInputElement | null): void => {
	input?.setSelectionRange(0, input?.value.length);
};

/**
 * Sorts and filters the plugin list according to the active filter mode.
 * Also handles resetting switched counts when plugin.reset is true.
 */
export const modeSort = (
	modal: QPSModal,
	plugin: Plugin,
	listItems: string[]
): string[] => {
	const { settings } = plugin;
	const { installed, filters } = settings;

	if (plugin.reset) {
		listItems.forEach((id) => (installed[id].switched = 0));
		plugin.reset = false;
	}

	const sortFunctions: { [key: string]: () => string[] } = {
		[Filters.enabledFirst]: () => {
			const [enabled, disabled] = listItems.reduce(
				(acc, id) => {
					acc[installed[id].enabled ? 0 : 1].push(id);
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
		[Filters.mostSwitched]: () =>
			[...listItems].sort(
				(a, b) =>
					installed[b].switched - installed[a].switched ||
					// Stable tie-breaker for deterministic ordering.
					installed[a].name.localeCompare(installed[b].name)
			),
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

/** Returns the current official community-plugin IDs, falling back to cached metadata. */
export function getOfficialCommunityPluginIds(settings: QPSSettings): string[] {
	return settings.plugins.length ? settings.plugins : Object.keys(settings.commPlugins);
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

interface InstalledPluginRepositoryInfo {
	repository: string | null;
	isDevelopment: boolean;
}

/** Finds the source repository for a plugin installed through QPS or a local checkout. */
function getInstalledPluginRepositoryInfo(
	app: App,
	pluginItem: PluginManifest,
	configuredRepository?: string
): InstalledPluginRepositoryInfo {
	if (configuredRepository?.trim()) {
		const repository = normalizeGitHubRepository(configuredRepository);
		return { repository, isDevelopment: repository === null };
	}

	const extendedManifest = pluginItem as PluginManifest & {
		repo?: unknown;
		repository?: unknown;
	};
	for (const candidate of [extendedManifest.repo, extendedManifest.repository]) {
		const candidateUrl =
			typeof candidate === 'string'
				? candidate
				: typeof candidate === 'object' && candidate !== null && 'url' in candidate
					? (candidate as { url?: unknown }).url
					: null;
			if (typeof candidateUrl === 'string') {
				const repository = normalizeGitHubRepository(candidateUrl);
				if (repository) return { repository, isDevelopment: false };
			}
		}

	if (!Platform.isDesktop || !pluginItem.dir) {
		return { repository: null, isDevelopment: false };
	}

	let isDevelopment = false;
	try {
		const pluginPath = app.vault.adapter.getFullPath(pluginItem.dir);
		if (!pluginPath) return { repository: null, isDevelopment: false };

		const fs = window.require('fs');
		const path = window.require('path');
		const packageJsonPath = path.join(pluginPath, 'package.json');
		const gitPath = path.join(pluginPath, '.git');
		isDevelopment = fs.existsSync(packageJsonPath) || fs.existsSync(gitPath);

		if (fs.existsSync(packageJsonPath)) {
			try {
				const packageJson = JSON.parse(
					fs.readFileSync(packageJsonPath, 'utf8')
				) as { repository?: string | { url?: string } };
				const packageRepository =
					typeof packageJson.repository === 'string'
						? packageJson.repository
						: packageJson.repository?.url;
				if (packageRepository) {
					const repository = normalizeGitHubRepository(packageRepository);
					if (repository) return { repository, isDevelopment };
				}
			} catch {
				// Try the Git origin when package metadata is missing or invalid.
			}
		}

		const gitConfigPath = path.join(gitPath, 'config');
		if (fs.existsSync(gitConfigPath)) {
			const gitConfig = fs.readFileSync(gitConfigPath, 'utf8') as string;
			const origin = gitConfig.match(
				/\[remote\s+"origin"\]([\s\S]*?)(?=\r?\n\[|$)/i
			)?.[1];
			const originUrl = origin?.match(/^\s*url\s*=\s*(.+)\s*$/im)?.[1];
			const repository = originUrl ? normalizeGitHubRepository(originUrl) : null;
			if (repository) return { repository, isDevelopment };
		}
	} catch {
		// Local source metadata is optional; installed community plugins still match by manifest.
	}

	return { repository: null, isDevelopment };
}

/** Confirms an installed plugin's ID and known GitHub source match the catalog entry. */
export function isOfficialCommunityPlugin(
	app: App,
	pluginItem: PluginManifest | undefined,
	communityPlugin: PluginCommInfo,
	configuredRepository?: string
): boolean {
	if (!pluginItem || pluginItem.id !== communityPlugin.id) return false;
	const officialRepository = normalizeGitHubRepository(communityPlugin.repo);
	if (!officialRepository) return false;

	const installedSource = getInstalledPluginRepositoryInfo(
		app,
		pluginItem,
		configuredRepository
	);
	if (installedSource.repository) {
		return installedSource.repository === officialRepository;
	}
	if (installedSource.isDevelopment) return false;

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
	if (officialIds.length > 0 && !officialIds.includes(pluginItem.id)) return true;

	const officialPlugin = settings.commPlugins[pluginItem.id];
	if (officialPlugin && officialIds.includes(pluginItem.id)) {
		const installedManifest = app.plugins.manifests[pluginItem.id] ?? pluginItem;
		return !isOfficialCommunityPlugin(
			app,
			installedManifest,
			officialPlugin,
			settings.unofficialPluginRepos[pluginItem.id]
		);
	}

	if (officialIds.includes(pluginItem.id)) return false;
	if (settings.unofficialPluginRepos[pluginItem.id]) return true;
	return getInstalledPluginRepositoryInfo(app, pluginItem).isDevelopment;
}

/** Returns only items currently marked as hidden in the active modal context. */
export function getHidden(modal: QPSModal | CPModal, listItems: string[]): string[] {
	const { settings } = modal.plugin;
	const { installed, commPlugins } = settings;
	if (modal instanceof QPSModal) {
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

/** Re-opens a modal, optionally skipping settings persistence for view-only refreshes. */
export async function reOpenModal(
	modal: QPSModal | CPModal,
	searchInit = false,
	persistSettings = true
): Promise<void> {
	if (modal instanceof CPModal) modal.cancelPendingCommunityWork();
	if (persistSettings) {
		await modal.plugin.saveSettings();
	}
	modal.searchInit = searchInit;
	await modal.onOpen();
}

export async function openPluginSettings(
	modal: QPSModal | CPModal,
	pluginItem: PluginInstalled | PluginCommInfo
): Promise<void> {
	const enabled = modal.plugin.settings.installed[pluginItem.id]?.enabled;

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
	const enabled =
		modal instanceof CPModal
			? modal.plugin.settings.installed[pluginItem.id].enabled
			: (pluginItem as PluginInstalled).enabled;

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
	if (modal instanceof CPModal) {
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
