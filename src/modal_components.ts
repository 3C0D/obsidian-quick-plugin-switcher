import type { QPSModal } from './main_modal.ts';
import {
	AddGitHubPluginModal,
	ConfigureGitHubRepoModal,
	DescriptionModal,
	PluginCommandAddedModal,
	PluginCommandsModal,
	ReadMeModal,
	confirm,
	confirmDevelopmentPluginUninstall
} from './secondary_modals.ts';
import type { App, SearchComponent, MenuItem } from 'obsidian';
import {
	ButtonComponent,
	Menu,
	Notice,
	Platform,
	Setting,
	TextComponent,
	debounce,
	prepareSimpleSearch,
	setTooltip
} from 'obsidian';
import {
	finishPluginBatch,
	isCommunityPluginCatalogLoaded,
	isDevelopmentPlugin,
	isInstalled,
	openDirectoryInFileManager,
	openPluginSettings,
	reOpenModal,
	runPluginBatchForModal,
	runPluginRestoreBatchForModal,
	showPluginBatchNotice,
	showHotkeysFor,
	getElementFromMousePosition,
	createInput,
	focusSearchInput,
	delayedReEnable,
	installPluginFromRepository,
	isUnofficialPlugin,
	normalizeGitHubRepository,
	orderUpdatesWithSelfLast,
	SELF_PLUGIN_ID,
	uninstallPluginAndClearSource,
	withPluginOperation,
	clearTemporarySwitch,
	temporarySwitchPlugin
} from './modal_utils.ts';
import {
	getEffectivePluginEnabled,
	getTemporarySwitchState
} from './temporary_switch.ts';
import { withPluginBatchLock } from './plugin_batch.ts';
import type { PluginBatchResult } from './plugin_batch.ts';
import { getSelectedContent, hasKeyStartingWith, isEnabled, withHint } from './utils.ts';
import {
	extractPluginReleaseArchive,
	MAX_RELEASE_ZIP_SIZE,
	preparePluginReleaseArchive
} from './plugin_zip.ts';
import type { CPModal } from './community-plugins_modal.ts';
import { handleNote } from './community_notes.ts';
import {
	getPluginsList,
	installFromList,
	installPluginFromOtherVault
} from './community_sync.ts';
import {
	createUnofficialRepoDiscoveryCache,
	discoverUnofficialPluginRepository,
	fetchGitHubBinary,
	formatGitHubRateLimitRetry,
	formatGitHubRequestFailure,
	formatManifestFetchFailure,
	formatPluginReleaseFailure,
	getLatestPluginRelease,
	getManifestResult,
	getPluginReleaseZipAsset,
	getReleaseVersion,
	isGitHubReleaseAssetUrl
} from './github_api.ts';
import { Filters, Groups, SortBy, TargetPlatform } from './types/variables.ts';
import {
	getPluginsInGroup,
	editGroupName,
	groupMenu,
	addRemoveGroupMenuItems,
	addToGroupSubMenu,
	addRemoveItemGroupMenuItems,
	getIndexFromSelectedGroup,
	groupNbFromEmoticon,
	rmvAllGroupsFromPlugin,
	groupNbFromGrpName,
	addDelayToGroup
} from './groups.ts';
import type QuickPluginSwitcher from './main.ts';
import { translation } from './translate.ts';
import { compare, valid } from 'semver';

/** Returns null for non-semver plugin versions instead of comparing them lexicographically. */
function comparePluginVersions(left: string, right: string): number | null {
	const normalizedLeft = valid(left);
	const normalizedRight = valid(right);
	if (!normalizedLeft || !normalizedRight) return null;
	return compare(normalizedLeft, normalizedRight);
}

function getUnofficialPluginRepository(
	modal: QPSModal,
	pluginItem: PluginInstalled
): string | undefined {
	const repository =
		modal.plugin.settings.unofficialPluginRepos[pluginItem.id] ||
		modal.plugin.settings.commPlugins[pluginItem.id]?.repo;
	return repository ? normalizeGitHubRepository(repository) ?? undefined : undefined;
}

/**
 * Ensures Obsidian loads the newly updated Quick Plugin Switcher instance and
 * reopens the QPS window from that new instance so no stale modal/code remains active.
 */
async function finishSelfPluginUpdate(
	app: App,
	oldPlugin: QuickPluginSwitcher,
	selfId: string,
	reopenModal: boolean
): Promise<void> {
	const currentInstance = app.plugins.getPlugin(selfId);
	if (currentInstance === oldPlugin) {
		await app.plugins.disablePlugin(selfId);
		await app.plugins.enablePlugin(selfId);
	} else if (!currentInstance) {
		await app.plugins.enablePlugin(selfId);
	}

	if (!reopenModal) return;

	const reloadedPlugin = app.plugins.getPlugin(selfId) as
		| (QuickPluginSwitcher & { openQuickPluginSwitcherModal?: () => Promise<void> })
		| null;
	if (typeof reloadedPlugin?.openQuickPluginSwitcherModal === 'function') {
		await reloadedPlugin.openQuickPluginSwitcherModal();
	} else {
		app.commands.executeCommandById(`${selfId}:quick-plugin-switcher-modal`);
	}
}

/** Ensures QPS remains enabled and reopens its window if a self-update fails mid-way. */
async function recoverSelfPluginAfterError(
	app: App,
	oldPlugin: QuickPluginSwitcher,
	modal: QPSModal,
	selfId: string,
	reopenModal: boolean
): Promise<void> {
	try {
		if (!app.plugins.getPlugin(selfId)) {
			await app.plugins.enablePlugin(selfId);
		}
	} catch (reloadError) {
		console.error(`Could not re-enable ${selfId} after a failed self-update:`, reloadError);
		return;
	}

	if (!reopenModal) return;

	const activePlugin = app.plugins.getPlugin(selfId) as
		| (QuickPluginSwitcher & { openQuickPluginSwitcherModal?: () => Promise<void> })
		| null;
	if (activePlugin && activePlugin !== oldPlugin) {
		if (typeof activePlugin.openQuickPluginSwitcherModal === 'function') {
			await activePlugin.openQuickPluginSwitcherModal();
		} else {
			app.commands.executeCommandById(`${selfId}:quick-plugin-switcher-modal`);
		}
	} else if (!oldPlugin.isUnloading()) {
		await oldPlugin.openQuickPluginSwitcherModal();
	} else if (modal.containerEl.isConnected) {
		modal.close();
	}
}

export const addSearch = async (
	modal: CPModal | QPSModal,
	contentEl: HTMLElement,
	placeholder: string
): Promise<void> => {
	const { plugin } = modal;
	const { settings } = plugin;

	new Setting(contentEl)
		.addSearch(async (search: SearchComponent) => {
			search.setValue(settings.search).setPlaceholder(placeholder);
			const debounceMs = modal.modalKind === 'community' ? 200 : 20;
			const debouncedSearch = debounce(async (value: string) => {
				if (!modal.searchTyping) return;
				settings.search = value;
				if (modal.modalKind === 'community') {
					await modal.addItems(value);
				} else {
					modal.items.empty();
					await modal.addItems(value);
				}
			}, debounceMs);

			if (modal.modalKind === 'community') {
				modal.setSearchDebounceCancel(() => debouncedSearch.cancel());
			}
			search.onChange((value) => {
				if (modal.modalKind === 'community' && modal.searchTyping) {
					settings.search = value;
					modal.cancelPendingItemRender();
				}
				debouncedSearch(value);
			});
		})
		.setClass('qps-search-component');
};

/** Search for QPS — searches by name, optionally also by author. */
export function doSearchQPS(
	modal: QPSModal,
	value: string,
	plugins: Record<string, PluginInstalled>
): string[] {
	const { byAuthor } = modal.plugin.settings;
	const search = prepareSimpleSearch(value);

	return Object.keys(plugins).filter((id) => {
		if (value.trim() === '') return true;
		const { name, author } = plugins[id];
		const list = byAuthor ? [name, author] : [name];
		let res = false;
		for (const e of list) {
			if (search(e)?.matches.length) {
				res = true;
			}
		}
		return res;
	});
}

/** Search for CPM — searches by name, author and description. */
export function doSearchCPM(
	value: string,
	commPlugins: Record<string, PluginCommInfo>
): string[] {
	const search = prepareSimpleSearch(value);
	return Object.keys(commPlugins).filter((id) => {
		if (value.trim() === '') return true;
		const { name, author, description } = commPlugins[id];
		return Boolean(
			search(name)?.matches.length ||
				search(author)?.matches.length ||
				search(description)?.matches.length
		);
	});
}

export const getFilters = (modal: CPModal, contentEl: HTMLElement): void => {
	const { plugin } = modal;
	const { settings } = plugin;

	new ButtonComponent(contentEl)
		.setIcon('arrow-up-narrow-wide')
		.setClass('comm-button')
		.setTooltip('change type of sorting')
		.buttonEl.addEventListener('click', async (evt: MouseEvent) => {
			const menu = new Menu();
			// Use Object.keys() instead of for...in to avoid iterating over inherited prototype properties
			Object.keys(SortBy).forEach((key) => {
				menu.addItem((item) =>
					item
						.setTitle(SortBy[key as keyof typeof SortBy])
						.onClick(async () => {
							settings.sortBy = key;
							await reOpenModal(modal);
						})
						.setChecked(key === settings.sortBy)
				);
			});
			menu.showAtMouseEvent(evt);
		});
};

function getPendingPluginUpdates(modal: QPSModal): PluginInstalled[] {
	const settings = modal.plugin.settings;
	if (!isCommunityPluginCatalogLoaded(settings)) return [];
	return Object.values(settings.installed).filter(
		(item) => item.toUpdate === true && !isUnofficialPlugin(modal.app, item, settings)
	);
}

function getPendingUnofficialPluginUpdates(modal: QPSModal): PluginInstalled[] {
	const settings = modal.plugin.settings;
	if (!isCommunityPluginCatalogLoaded(settings)) return [];
	return Object.values(settings.installed).filter(
		(item) => item.toUpdate === true && isUnofficialPlugin(modal.app, item, settings)
	);
}

export const Check4UpdatesButton = (modal: QPSModal, el: HTMLSpanElement): void => {
	new ButtonComponent(el)
		.setIcon('rocket')
		.setCta()
		.setClass('update-button')
		.setTooltip('Manage official and unofficial plugin updates')
		.buttonEl.addEventListener('click', (evt: MouseEvent) => {
			const catalogLoaded = isCommunityPluginCatalogLoaded(modal.plugin.settings);
			const pendingUpdates = getPendingPluginUpdates(modal);
			const pendingUnofficialUpdates = getPendingUnofficialPluginUpdates(modal);
			const menu = new Menu();

			if (!catalogLoaded) {
				menu.addItem((item) =>
					item
						.setTitle('Community catalog not loaded, try again online')
						.setDisabled(true)
				);
				menu.addSeparator();
			}

			menu.addItem((item) =>
				item
					.setTitle('Search for official plugin updates')
					.setIcon('search')
					.setDisabled(!catalogLoaded)
					.onClick(async () => {
						await searchUpdates(modal);
					})
			);
			menu.addSeparator();
			menu.addItem((item) =>
				item
					.setTitle('Cancel pending official plugin updates')
					.setIcon('cross')
					.setDisabled(pendingUpdates.length === 0)
					.onClick(async () => {
						for (const pluginItem of getPendingPluginUpdates(modal)) {
							pluginItem.toUpdate = false;
						}
						await reOpenModal(modal);
						new Notice('Pending official plugin updates cleared.', 2500);
					})
			);
			menu.addItem((item) =>
				item
					.setTitle(
						pendingUpdates.length
							? `Apply official plugin updates (${pendingUpdates.length})`
							: 'Apply official plugin updates'
					)
					.setIcon('checkmark')
					.setDisabled(pendingUpdates.length === 0)
					.onClick(async () => {
						await applyOfficialPluginUpdates(modal);
					})
			);

			menu.addSeparator();
			menu.addItem((item) =>
				item
					.setTitle('Search for unofficial plugin updates')
					.setIcon('search')
					.setDisabled(!catalogLoaded)
					.onClick(async () => {
						await searchUnofficialPluginUpdates(modal);
					})
			);
			menu.addItem((item) =>
				item
					.setTitle('Cancel pending unofficial plugin updates')
					.setIcon('cross')
					.setDisabled(pendingUnofficialUpdates.length === 0)
					.onClick(async () => {
						for (const pluginItem of getPendingUnofficialPluginUpdates(modal)) {
							pluginItem.toUpdate = false;
						}
						await reOpenModal(modal);
						new Notice('Pending unofficial plugin updates cleared.', 2500);
					})
			);
			menu.addItem((item) =>
				item
					.setTitle(
						pendingUnofficialUpdates.length
							? `Apply unofficial plugin updates (${pendingUnofficialUpdates.length})`
							: 'Apply unofficial plugin updates'
					)
					.setIcon('checkmark')
					.setDisabled(pendingUnofficialUpdates.length === 0)
					.onClick(async () => {
						await applyUnofficialPluginUpdates(modal);
					})
			);

			menu.showAtMouseEvent(evt);
		});
};

/** In QPSModal: toggles byAuthor search. In CPModal: toggles invertFiltersComm. */
export const checkbox = (
	modal: QPSModal | CPModal,
	contentEl: HTMLElement,
	text: string
): void => {
	const { plugin } = modal;
	const { settings } = plugin;

	if (modal.modalKind === 'installed' && settings.filters === Filters.byGroup) return;
	const isQPS = modal.modalKind === 'installed';
	contentEl.createDiv({ text: text, cls: 'qps-comm-invert' }, (el) => {
		if (isQPS) {
			setTooltip(
				el,
				'Also search installed plugins by author.',
				{ placement: 'top' }
			);
		}
		el.createEl(
			'input',
			{
				attr: {
					cls: 'qps-invert-button',
					type: 'checkbox',
					checked: isQPS ? settings.byAuthor : settings.invertFiltersComm
				}
			},
				(checkbox) => {
					checkbox.checked = isQPS
						? settings.byAuthor
						: settings.invertFiltersComm;
					checkbox.onchange = async () => {
						isQPS
							? (settings.byAuthor = checkbox.checked)
							: (settings.invertFiltersComm = checkbox.checked);
						await reOpenModal(modal);
					};
				}
		);
	});
};

/**
 * Scans official installed plugins for available updates, skipping dev plugins (those with .git, package.json, or node_modules).
 * Sets toUpdate flag on official plugins that have a newer version available.
 */
async function searchUpdates(modal: QPSModal): Promise<void> {
	const settings = modal.plugin.settings;
	await modal.plugin.ensureCatalog();
	if (!isCommunityPluginCatalogLoaded(settings)) {
		new Notice('Community catalog not loaded, try again online', 3500);
		return;
	}
	const { installed } = settings;
	const installedPlugins = Object.values(installed).filter(
		(item) => !isUnofficialPlugin(modal.app, item, settings)
	);
	installedPlugins.forEach((item) => (item.toUpdate = false));
	let open = false;
	let count = 0;
	let failedChecks = 0;
	let rateLimitStatus: 403 | 429 | undefined;
	let rateLimitReset: number | undefined;
	let pluginsAttempted = 0;
	for (const item of installedPlugins) {
		if (isDevelopmentPlugin(modal.app, item, settings)) continue;

		pluginsAttempted++;
		const manifestResult = await getManifestResult(modal, item.id);
		if (
			manifestResult.kind === 'http-error' &&
			(manifestResult.status === 403 || manifestResult.status === 429)
		) {
			failedChecks++;
			rateLimitStatus = manifestResult.status;
			rateLimitReset = manifestResult.rateLimitReset;
			console.warn(`GitHub is throttling requests (HTTP ${rateLimitStatus}); stopping update scan.`);
			break;
		}
		if (manifestResult.kind !== 'success') {
			item.toUpdate = false;
			failedChecks++;
			console.warn(formatManifestFetchFailure(manifestResult, item.id));
			continue;
		}
		const installedVersion =
			modal.app.plugins.manifests[item.id]?.version ?? item.version;
		const versionComparison = comparePluginVersions(
			manifestResult.data.version,
			installedVersion
		);
		if (versionComparison === null) {
			console.warn(`Skipping update check for ${item.id}: invalid semver version.`);
			failedChecks++;
			item.toUpdate = false;
			continue;
		}
		if (versionComparison <= 0) {
			item.toUpdate = false;
			continue;
		}
		count += 1;
		open = true;
		item.toUpdate = true;
	}
	if (rateLimitStatus !== undefined) {
		new Notice(
			`GitHub is throttling requests (HTTP ${rateLimitStatus}). Stopped after checking ${pluginsAttempted} plugin${pluginsAttempted === 1 ? '' : 's'}; found ${count} update${count === 1 ? '' : 's'} and ${failedChecks} check${failedChecks === 1 ? '' : 's'} failed. ${formatGitHubRateLimitRetry(rateLimitReset)}`,
			7000
		);
	} else if (open) {
		const notice = failedChecks
			? `${count} official plugins to update; could not check ${failedChecks} other official plugin${failedChecks === 1 ? '' : 's'}.`
			: `${count} official plugins to update`;
		new Notice(notice, 3000);
	} else if (failedChecks > 0) {
		new Notice(
			`Could not check updates for ${failedChecks} official plugin${failedChecks === 1 ? '' : 's'}.`
		);
	} else {
		new Notice('All official plugins are up to date');
	}
	await reOpenModal(modal);
}

async function updateUnofficialPlugin(
	modal: QPSModal,
	pluginItem: PluginInstalled,
	reportIfNotUpdated = false
): Promise<void> {
	await withPluginOperation(pluginItem.id, async () => {
		const isSelfUpdate = pluginItem.id === SELF_PLUGIN_ID;
		const app = modal.app;
		const oldPlugin = modal.plugin;
		const wasEnabled = isEnabled(modal, pluginItem.id);
		let modalWasOpen = false;
		let selfReloadHandled = false;
		const currentItem = oldPlugin.settings.installed[pluginItem.id];
		if (currentItem) currentItem.toUpdate = false;
		pluginItem.toUpdate = false;
		try {
			if (!app.plugins.manifests[pluginItem.id]) {
				new Notice(`${pluginItem.id} is no longer installed.`, 3500);
				return;
			}
			if (isDevelopmentPlugin(app, pluginItem, oldPlugin.settings)) {
				if (reportIfNotUpdated) {
					new Notice(`Development plugin ${pluginItem.id} was not updated.`, 3500);
				}
				return;
			}

			if (!getUnofficialPluginRepository(modal, pluginItem)) {
				const discoveryNotice = new Notice(
					`Finding GitHub repository for ${pluginItem.id}...`,
					0
				);
				let discoveryResult;
				try {
					discoveryResult = await discoverUnofficialPluginRepository(
						app,
						oldPlugin.settings,
						pluginItem
					);
				} finally {
					discoveryNotice.hide();
				}
				if (discoveryResult.kind === 'rate-limit') {
					new Notice(
						`GitHub rate limit reached (HTTP ${discoveryResult.status}). ${formatGitHubRateLimitRetry(discoveryResult.rateLimitReset)}`,
						7000
					);
					return;
				}
				if (discoveryResult.kind === 'found') {
					oldPlugin.settings.unofficialPluginRepos[pluginItem.id] =
						discoveryResult.repository;
					await oldPlugin.saveSettings();
				} else {
					new Notice(
						`No GitHub repository is configured for ${pluginItem.id}. Right-click the plugin and choose "Set GitHub repository".`,
						5000
					);
					return;
				}
			}

			const releaseResult = await getLatestPluginRelease(modal, pluginItem.id);
			if (releaseResult.kind !== 'success') {
				const isRateLimited =
					releaseResult.kind === 'http-error' &&
					(releaseResult.rateLimited ||
						releaseResult.status === 403 ||
						releaseResult.status === 429);
				new Notice(
					formatPluginReleaseFailure(releaseResult, pluginItem.id),
					isRateLimited ? 7000 : 5000
				);
				return;
			}

			const release = releaseResult.data;
			const { repository, tagName, manifest } = release;
			const useReleaseZip =
				oldPlugin.settings.unofficialPluginZipMode?.[pluginItem.id] === true;
			const installedVersion =
				app.plugins.manifests[pluginItem.id]?.version ?? pluginItem.version;
			const versionComparison = comparePluginVersions(manifest.version, installedVersion);
			if (versionComparison === null) {
				new Notice(`Cannot compare plugin versions for ${pluginItem.id}.`, 4000);
				return;
			}
			if (versionComparison <= 0) {
				if (reportIfNotUpdated) {
					new Notice(
						versionComparison === 0
							? `Already at version ${installedVersion}.`
							: `Skipped stale release ${manifest.version}; ${installedVersion} is installed.`,
						3000
					);
				}
				return;
			}

			let archiveFiles: ReturnType<typeof preparePluginReleaseArchive> | undefined;
			if (useReleaseZip) {
				const zipAsset = getPluginReleaseZipAsset(release);
				if (!zipAsset) {
					new Notice(
						`No unambiguous .zip asset was found in the latest release of ${repository}.`,
						5000
					);
					return;
				}
				if (!isGitHubReleaseAssetUrl(zipAsset.browserDownloadUrl)) {
					new Notice('The release ZIP URL is not a trusted GitHub download URL.', 5000);
					return;
				}
				if (zipAsset.size !== undefined && zipAsset.size > MAX_RELEASE_ZIP_SIZE) {
					new Notice('The release ZIP exceeds the 100 MB safety limit.', 5000);
					return;
				}

				const zipResult = await fetchGitHubBinary(zipAsset.browserDownloadUrl);
				if (zipResult.kind !== 'success') {
					new Notice(
						formatGitHubRequestFailure(zipResult, `Could not download ${zipAsset.name}.`),
						5000
					);
					return;
				}
				try {
					archiveFiles = preparePluginReleaseArchive(zipResult.data, manifest);
				} catch (error: unknown) {
					const message = error instanceof Error ? error.message : String(error);
					new Notice(`Could not use ${zipAsset.name}: ${message}`, 5000);
					return;
				}
			}

			if (isSelfUpdate) {
				modalWasOpen = modal.containerEl.isConnected;
				// Persist cleared update state before unloading and reloading this plugin.
				await oldPlugin.saveSettings();
				if (modalWasOpen) modal.close();
				selfReloadHandled = true;
			}

			// Always use the external release manifest for the version and tag metadata.
			if (useReleaseZip) {
				if (!archiveFiles) throw new Error('The release ZIP was not prepared.');
				if (isSelfUpdate) {
					if (wasEnabled) await app.plugins.disablePlugin(pluginItem.id);
					await extractPluginReleaseArchive(app, manifest, archiveFiles);
					await app.plugins.loadManifests();
					if (wasEnabled) await app.plugins.enablePlugin(pluginItem.id);
				} else {
					if (wasEnabled) await app.plugins.disablePluginAndSave(pluginItem.id);
					await extractPluginReleaseArchive(app, manifest, archiveFiles);
					await app.plugins.loadManifests();
					if (wasEnabled) await app.plugins.enablePluginAndSave(pluginItem.id);
				}
			} else {
				await app.plugins.installPlugin(repository, tagName, manifest);
			}

			if (isSelfUpdate) {
				new Notice(
					`Updated ${pluginItem.id} from ${installedVersion} to ${manifest.version}. Restarting Quick Plugin Switcher...`,
					3500
				);
				await finishSelfPluginUpdate(app, oldPlugin, pluginItem.id, modalWasOpen);
				return;
			}

			try {
				await oldPlugin.installedUpdate();
			} catch (error) {
				console.error(
					`Plugin ${pluginItem.id} was updated, but Quick Plugin Switcher could not refresh its plugin list:`,
					error
				);
			}
			new Notice(
				`Updated ${pluginItem.id} from ${installedVersion} to ${manifest.version}.`,
				3500
			);
		} catch (error: unknown) {
			const message = error instanceof Error ? error.message : String(error);
			new Notice(`Failed to update ${pluginItem.id}: ${message}`, 5000);
			if (selfReloadHandled) {
				await recoverSelfPluginAfterError(
					app,
					oldPlugin,
					modal,
					pluginItem.id,
					modalWasOpen
				);
			}
		} finally {
			if (!selfReloadHandled) {
				if (wasEnabled && !isEnabled(modal, pluginItem.id)) {
					try {
						await app.plugins.enablePluginAndSave(pluginItem.id);
					} catch (error) {
						console.error(
							`Could not restore the enabled state for ${pluginItem.id}:`,
							error
						);
					}
				} else if (!wasEnabled && isEnabled(modal, pluginItem.id)) {
					try {
						await app.plugins.disablePlugin(pluginItem.id);
					} catch (error) {
						console.error(
							`Could not restore the disabled state for ${pluginItem.id}:`,
							error
						);
					}
				}
				const latestItem = oldPlugin.settings.installed[pluginItem.id];
				if (latestItem) latestItem.toUpdate = false;
				pluginItem.toUpdate = false;
				await reOpenModal(modal);
			}
		}
	});
}

async function searchUnofficialPluginUpdates(modal: QPSModal): Promise<void> {
	const settings = modal.plugin.settings;
	await modal.plugin.ensureCatalog();
	if (!isCommunityPluginCatalogLoaded(settings)) {
		new Notice('Community catalog not loaded, try again online', 3500);
		return;
	}
	const unofficialPlugins = Object.values(settings.installed).filter((item) =>
		isUnofficialPlugin(modal.app, item, settings)
	);
	unofficialPlugins.forEach((item) => (item.toUpdate = false));
	const pluginsToCheck = unofficialPlugins.filter(
		(item) => !isDevelopmentPlugin(modal.app, item, settings)
	);

	if (pluginsToCheck.length === 0) {
		await reOpenModal(modal);
		new Notice('No unofficial plugins were found to check.', 3500);
		return;
	}

	let updatesFound = 0;
	let failedChecks = 0;
	let discoveredRepos = 0;
	let rateLimitStatus: 403 | 429 | undefined;
	let rateLimitReset: number | undefined;
	let pluginsAttempted = 0;
	const discoveryCache = createUnofficialRepoDiscoveryCache();
	const progressNotice = new Notice(
		`Searching unofficial plugin updates (0/${pluginsToCheck.length})...`,
		0
	);

	try {
		for (let index = 0; index < pluginsToCheck.length; index++) {
			pluginsAttempted = index + 1;
			const pluginItem = pluginsToCheck[index];
			progressNotice.setMessage(
				`Searching unofficial plugin updates (${index + 1}/${pluginsToCheck.length}): ${pluginItem.id}`
			);
			try {
				if (!getUnofficialPluginRepository(modal, pluginItem)) {
					const discoveryResult = await discoverUnofficialPluginRepository(
						modal.app,
						settings,
						pluginItem,
						discoveryCache
					);
					if (discoveryResult.kind === 'rate-limit') {
						failedChecks++;
						rateLimitStatus = discoveryResult.status;
						rateLimitReset = discoveryResult.rateLimitReset;
						console.warn(
							`GitHub rate limit reached (HTTP ${rateLimitStatus}); stopping update scan.`
						);
						break;
					}
					if (discoveryResult.kind === 'found') {
						settings.unofficialPluginRepos[pluginItem.id] =
							discoveryResult.repository;
						discoveredRepos++;
					} else {
						failedChecks++;
						console.warn(
							`No GitHub repository is configured for ${pluginItem.id}. Use "Set GitHub repository" in the plugin menu to configure one.`
						);
						continue;
					}
				}

				const releaseResult = await getLatestPluginRelease(modal, pluginItem.id);
				if (
					releaseResult.kind === 'http-error' &&
					(releaseResult.status === 403 || releaseResult.status === 429)
				) {
					failedChecks++;
					rateLimitStatus = releaseResult.status;
					rateLimitReset = releaseResult.rateLimitReset;
					console.warn(`GitHub rate limit reached (HTTP ${rateLimitStatus}); stopping update scan.`);
					break;
				}
				if (releaseResult.kind !== 'success') {
					failedChecks++;
					console.warn(formatPluginReleaseFailure(releaseResult, pluginItem.id));
					continue;
				}

				const installedVersion =
					modal.app.plugins.manifests[pluginItem.id]?.version ?? pluginItem.version;
				const versionComparison = comparePluginVersions(
					releaseResult.data.manifest.version,
					installedVersion
				);
				if (versionComparison === null) {
					failedChecks++;
					console.warn(`Skipping update check for ${pluginItem.id}: invalid semver version.`);
					continue;
				}
				pluginItem.toUpdate = versionComparison > 0;
				if (pluginItem.toUpdate) updatesFound++;
			} catch (error: unknown) {
				failedChecks++;
				console.warn(`Could not check GitHub releases for ${pluginItem.id}:`, error);
			}
		}
	} finally {
		progressNotice.hide();
		if (discoveredRepos > 0) {
			await modal.plugin.saveSettings();
		}
	}

	if (rateLimitStatus !== undefined) {
		new Notice(
			`GitHub rate limit reached (HTTP ${rateLimitStatus}). Stopped after ${pluginsAttempted}/${pluginsToCheck.length} plugin checks; found ${updatesFound} update${updatesFound === 1 ? '' : 's'} and ${failedChecks} check${failedChecks === 1 ? '' : 's'} failed. ${formatGitHubRateLimitRetry(rateLimitReset)}`,
			7000
		);
	} else if (updatesFound > 0) {
		new Notice(
			`${updatesFound} unofficial plugin update${updatesFound === 1 ? '' : 's'} found${failedChecks ? `; could not check ${failedChecks} other plugin${failedChecks === 1 ? '' : 's'}` : ''}.`,
			4000
		);
	} else if (failedChecks > 0) {
		new Notice(
			`Could not check updates for ${failedChecks} unofficial plugin${failedChecks === 1 ? '' : 's'}.`,
			5000
		);
	} else {
		new Notice('All unofficial plugins are up to date.', 3500);
	}
	await reOpenModal(modal);
}

async function applyOfficialPluginUpdates(modal: QPSModal): Promise<void> {
	const orderedUpdates = orderUpdatesWithSelfLast(getPendingPluginUpdates(modal));
	const otherUpdates = orderedUpdates.filter((item) => item.id !== SELF_PLUGIN_ID);
	const selfUpdate = orderedUpdates.find((item) => item.id === SELF_PLUGIN_ID);

	if (otherUpdates.length > 0) {
		await Promise.allSettled(
			otherUpdates.map((pluginItem) =>
				updatePlugin(modal, pluginItem, modal.plugin.settings.commPlugins)
			)
		);
	}

	if (selfUpdate && !modal.plugin.isUnloading()) {
		const latestSelf = modal.plugin.settings.installed[SELF_PLUGIN_ID];
		if (latestSelf?.toUpdate) {
			await updatePlugin(modal, latestSelf, modal.plugin.settings.commPlugins);
		}
	}
}

async function applyUnofficialPluginUpdates(modal: QPSModal): Promise<void> {
	const updatesToApply = orderUpdatesWithSelfLast(
		getPendingUnofficialPluginUpdates(modal)
	).map((item) => item.id);
	for (const id of updatesToApply) {
		if (modal.plugin.isUnloading()) break;
		const pluginItem = modal.plugin.settings.installed[id];
		if (!pluginItem?.toUpdate) continue;
		await updateUnofficialPlugin(modal, pluginItem);
	}
}

export const vertDotsButton = (el: HTMLElement): void => {
	new ButtonComponent(el).setButtonText('\u2807').setTooltip('open context-menu');
};

export const notesButton = (el: HTMLElement): void => {
	new ButtonComponent(el).setTooltip('open plugin notes').setButtonText('📝');
};

export const commButton = (modal: QPSModal, el: HTMLSpanElement): void => {
	const { plugin } = modal;
	new ButtonComponent(el)
		.setIcon('download-cloud')
		.setCta()
		.setClass('comm-button')
		.setTooltip(
			'community plugins: you can tag plugins with groups, install by group...'
		)
		.buttonEl.addEventListener('click', async (_evt: MouseEvent) => {
			await plugin.exeAfterDelay(plugin.pluginsCommInfo.bind(plugin));
			modal.close();
			plugin.openCommunityModal();
			focusSearchInput(10);
		});
};

export const commOptionButton = (modal: CPModal, el: HTMLSpanElement): void => {
	new ButtonComponent(el)
		.setIcon('list-end')
		.setCta()
		.setTooltip(
			'Install & enable plugins based on another Vault content or from a JSON list'
		)
		.buttonEl.addEventListener('click', (evt: MouseEvent) => {
			const menu = new Menu();
			menu.addItem((item) =>
				item
					.setTitle('Install plugins based on another Vault')
					.setIcon('book-copy')
					.onClick(async () => {
						await installPluginFromOtherVault(modal);
					})
			);
			menu.addItem((item) =>
				item
					.setTitle('Install & enable plugins based on another Vault')
					.setIcon('book-copy')
					.onClick(async () => {
						await installPluginFromOtherVault(modal, true);
					})
			);
			menu.addSeparator();

			menu.addItem((item) =>
				item
					.setTitle('Save installed plugins list')
					.setIcon('pen-square')
					.onClick(async () => {
						await getPluginsList(modal, true);
					})
			);
			menu.addItem((item) =>
				item
					.setTitle('Install plugins from json list')
					.setIcon('list')
					.onClick(async () => {
						await installFromList(modal);
					})
			);
			menu.addItem((item) =>
				item
					.setTitle('Install & enable plugins from json list')
					.setIcon('list')
					.onClick(async () => {
						await installFromList(modal, true);
					})
			);

			menu.showAtMouseEvent(evt);
		});
};

export const powerButton = (modal: QPSModal, el: HTMLSpanElement): void => {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed } = settings;

	const emptyBatchResult = (): PluginBatchResult => ({
		succeeded: [],
		skipped: [],
		failed: []
	});
	const recordUnexpectedFailure = (
		result: PluginBatchResult,
		operation: string,
		error: unknown
	): void => {
		const message = error instanceof Error ? error.message : String(error);
		console.error(`${operation} failed unexpectedly:`, error);
		result.failed.push({ id: 'batch', name: operation, message });
	};
	const clearRestoreState = (): void => {
		settings.wasEnabled = [];
		plugin.settings.wasEnabled = [];
	};

	const disableAllPlugins = async (): Promise<void> => {
		// Use Object.keys() to safely iterate only over own properties.
		const ids = Object.keys(installed).filter((id) => id !== 'quick-plugin-switcher');
		let result = emptyBatchResult();
		try {
			result = await runPluginBatchForModal(modal, ids, false);
		} catch (error: unknown) {
			recordUnexpectedFailure(result, 'Disable all plugins', error);
		} finally {
			// Remember only plugins that actually reached the disabled state.
			const actuallyDisabled = result.succeeded.filter((id) => Boolean(installed[id]));
			settings.wasEnabled = actuallyDisabled;
			plugin.settings.wasEnabled = actuallyDisabled;
			await finishPluginBatch(modal, () => reOpenModal(modal, false, false));
		}
		showPluginBatchNotice(
			result,
			'Disabled',
			'All plugins disabled',
			result.succeeded.length
		);
	};

	const reEnablePreviouslyEnabledPlugins = async (): Promise<void> => {
		const ids = [...settings.wasEnabled];
		let result = emptyBatchResult();
		try {
			// Cancel all pending startup timers before restoring any plugin.
			for (const id of new Set(ids)) {
				try {
					plugin.cancelDelayedPluginEnable(id);
				} catch (error) {
					console.error(`Could not cancel the startup delay for plugin ${id}:`, error);
				}
			}
			result = await runPluginRestoreBatchForModal(modal, ids, clearRestoreState);
		} catch (error: unknown) {
			recordUnexpectedFailure(result, 'Re-enable previously enabled plugins', error);
		} finally {
			// Clear this before rendering so the action returns to "Disable all plugins".
			clearRestoreState();
			await finishPluginBatch(modal, async () => {
				// Re-sync live plugin state and rebuild the modal through its normal open path.
				try {
					modal.close();
				} finally {
					await plugin.openQuickPluginSwitcherModal();
				}
			});
		}
		showPluginBatchNotice(
			result,
			'Re-enabled',
			'All plugins re-enabled',
			result.succeeded.length
		);
	};

	new ButtonComponent(el)
		.setIcon('power')
		.setCta()
		.setTooltip('toggle plugins: you can disable some plugins and enable them later')
		.buttonEl.addEventListener('click', (evt: MouseEvent) => {
			const menu = new Menu();
			const shouldRestore = settings.wasEnabled.length > 0;
			if (plugin.lengthEnabled === 1 && !shouldRestore) {
				menu.addItem((item) => item.setTitle('No enabled plugins'));
			} else {
				menu.addItem((item) =>
					item
						.setTitle(
							shouldRestore
								? 'Re-enable previously enabled plugins'
								: 'Disable all plugins'
						)
						.setIcon(shouldRestore ? 'power' : 'power-off')
						.onClick(async () => {
							menu.hide();
							await withPluginBatchLock(plugin, async () => {
								if (shouldRestore !== (plugin.settings.wasEnabled.length > 0)) return;
								// Restore a saved set first, even if the enabled count is stale.
								if (shouldRestore) {
									await reEnablePreviouslyEnabledPlugins();
								} else if (plugin.lengthEnabled > 1) {
									await disableAllPlugins();
								}
							});
						})
				);
				if (shouldRestore) {
					menu.addItem((item) =>
						item
							.setTitle('Skip re-enable')
							.setIcon('reset')
							.onClick(async () => {
								menu.hide();
								await withPluginBatchLock(plugin, async () => {
									const confirmReset = await confirm(
										modal.app,
										'reset to disable',
										300
									);
									if (confirmReset) {
										clearRestoreState();
										await modal.plugin.saveSettings();
										new Notice('Done', 2500);
									} else {
										new Notice('Operation cancelled', 2500);
									}
								});
							})
					);
				}

				menu.addSeparator();
				menu.addItem((item) =>
					item.setTitle('Toggle enabled-plugins by group').setDisabled(true)
				);

				Object.keys(Groups).forEach((groupKey) => {
					if (groupKey === 'SelectGroup') return;
					const groupValue = Groups[groupKey as keyof typeof Groups];
					const groupIndex = getIndexFromSelectedGroup(groupKey);
					const inGroup = Object.keys(installed).filter((id) =>
						installed[id].groupInfo.groupIndices.includes(groupIndex)
					);
					const idsToRestore = inGroup
						.filter((id) => installed[id].groupInfo.groupWasEnabled)
						.slice();
					const shouldRestoreGroup = idsToRestore.length > 0;

					if (
						inGroup.length > 0 &&
						(inGroup.some((id) => isEnabled(modal, id)) || shouldRestoreGroup)
					) {
						menu.addItem((item) =>
							item
								.setTitle(shouldRestoreGroup ? `Re-enable ${groupValue}` : groupValue)
								.setIcon(shouldRestoreGroup ? 'power' : 'power-off')
								.onClick(async () => {
									menu.hide();
									await withPluginBatchLock(plugin, async () => {
										const currentGroupRestoreMode = inGroup.some(
											(id) => installed[id]?.groupInfo.groupWasEnabled
										);
										if (shouldRestoreGroup !== currentGroupRestoreMode) return;
										let result = emptyBatchResult();
										try {
											if (shouldRestoreGroup) {
												// Cancel pending delays before restoring any plugin in this group.
												for (const id of new Set(idsToRestore)) {
													try {
														plugin.cancelDelayedPluginEnable(id);
													} catch (error) {
														console.error(`Could not cancel the startup delay for plugin ${id}:`, error);
													}
												}
												result = await runPluginBatchForModal(modal, idsToRestore, true);
											} else {
												result = await runPluginBatchForModal(modal, inGroup, false);
											}
										} catch (error: unknown) {
											recordUnexpectedFailure(
												result,
												`${shouldRestoreGroup ? 'Re-enable' : 'Disable'} ${groupValue}`,
												error
											);
										} finally {
											for (const id of inGroup) {
												if (installed[id]) {
													installed[id].groupInfo.groupWasEnabled =
														shouldRestoreGroup ? false : result.succeeded.includes(id);
												}
											}
											await finishPluginBatch(modal, () =>
												reOpenModal(modal, false, false)
											);
										}
										showPluginBatchNotice(
											result,
											shouldRestoreGroup ? 'Re-enabled' : 'Disabled',
											shouldRestoreGroup ? 'All plugins re-enabled' : 'All plugins disabled',
											result.succeeded.length
										);
									});
							})
						);
						if (shouldRestoreGroup) {
							menu.addItem((item) =>
								item
									.setTitle('Skip re-enable')
									.setIcon('reset')
									.onClick(async () => {
										menu.hide();
										await withPluginBatchLock(plugin, async () => {
											const confirmReset = await confirm(
												modal.app,
												'skip re-enable ?',
												200
											);
											if (confirmReset) {
												for (const id of idsToRestore) {
													installed[id].groupInfo.groupWasEnabled = false;
												}
												await modal.plugin.saveSettings();
												new Notice('Done', 2500);
											} else {
												new Notice('Operation cancelled', 2500);
											}
										});
									})
							);
						}
					}
				});
			}
			menu.showAtMouseEvent(evt);
		});
};

/** Applies CSS classes to the plugin item row based on its state (platform, delayed, update, group...). */
export const itemToggleClass = (
	modal: QPSModal,
	pluginItem: PluginInstalled,
	itemContainer: HTMLDivElement
): void => {
	if (pluginItem.target === 0) {
		itemContainer.toggleClass('qps-is-desktop', true);
	}
	if (pluginItem.target === 1) {
		itemContainer.toggleClass('qps-is-mobile', true);
	}
	const { settings } = modal.plugin;
	if (pluginItem.id === 'quick-plugin-switcher') {
		itemContainer.toggleClass('qps-quick-plugin-switcher', true);
	}
	const catalogLoaded = isCommunityPluginCatalogLoaded(settings);
	const isUnofficial =
		catalogLoaded && isUnofficialPlugin(modal.app, pluginItem, settings);
	itemContainer.toggleClass('qps-unofficial-plugin', catalogLoaded && isUnofficial);
	itemContainer.toggleClass('qps-official-plugin', catalogLoaded && !isUnofficial);
	if (pluginItem.isDesktopOnly === true) {
		itemContainer.addClass('qps-desktop-only');
	}
	if (pluginItem.toUpdate === true && catalogLoaded) {
		itemContainer.toggleClass(
			isUnofficial ? 'qps-update-unofficial' : 'qps-update',
			true
		);
	}
	if (pluginItem.delayed) {
		itemContainer.toggleClass('toggle-bullet-color', true);
		itemContainer.style.setProperty('--bullet-content', `"${pluginItem.time}"`);
	}
};

/** Renders the plugin name + version as a read-only text input, prefixed with ᴰ if desktop-only. */
export const itemTextComponent = (
	pluginItem: PluginInstalled,
	itemContainer: HTMLDivElement
): HTMLInputElement => {
	let customValue = pluginItem.name;
	if (pluginItem.isDesktopOnly) {
		customValue = '\u1D30' + customValue;
	}
	customValue = customValue + ` (${pluginItem.version})`;
	const labelContainer = document.createElement('div');
	labelContainer.className = 'qps-plugin-label';
	itemContainer.appendChild(labelContainer);
	const text = new TextComponent(labelContainer).setValue(customValue);
	const input = text.inputEl;
	input.classList.add('qps-plugin-name');
	input.readOnly = true;
	setTooltip(
		input,
		pluginItem.id === 'quick-plugin-switcher'
			? 'Delay unavailable.'
			: Platform.isMobile
				? 'Double-tap: startup delay.'
				: 'Double-click: startup delay.',
		{ placement: 'top' }
	);
	return input;
};

/** Submenu items for info, github, settings and hotkeys — shared between desktop context menu and mobile. */
const pluginFeatureSubmenu = async (
	evt: MouseEvent | TouchEvent,
	submenu: Menu,
	pluginItem: PluginInstalled,
	modal: QPSModal
): Promise<void> => {
	// Community page / update entries depend on the catalog: no-op once it is in memory.
	await modal.plugin.ensureCatalog();
	const { settings } = modal.plugin;
	const { installed } = settings;
	const id = pluginItem.id;
	submenu.addItem((item) =>
		item
			.setTitle(withHint('Short info', 'ctrl/i'))
			.setIcon('text')
			.onClick(() => {
				new DescriptionModal(
					modal.plugin.app,
					modal.plugin,
					installed[id]
				).open();
			})
	);

	submenu.addItem((item) =>
		item
			.setTitle(withHint('Community page', 'c'))
			.setIcon('globe')
			.setDisabled(!Object.hasOwn(settings.commPlugins, id))
			.onClick(() => openCommunityPage(id))
	);

	submenu.addItem((item) =>
		item
			.setTitle(withHint('Plugin GitHub', 'g'))
			.setIcon('github')
			.onClick(async () => {
				await openGitHubRepo(evt, modal, installed[id]);
			})
	);

	const hasSettingsTab = modal.app.setting.openTabById(id);
	submenu.addItem((item) =>
		item
			.setTitle(withHint('Plugin settings', 's'))
			.setIcon('settings')
			.setDisabled(!hasSettingsTab)
			.onClick(async () => {
				await openPluginSettings(modal, pluginItem);
			})
	);

	// helped by hotkey-helper code, even if it is extremly simplified
	const condition = await getHkeyCondition(modal, pluginItem);
	submenu.addItem((item) =>
		item
			.setTitle(withHint('Modify hotkeys', 'h'))
			.setIcon('plus-circle')
			.setDisabled(!condition)
			.onClick(async () => {
				await showHotkeysFor(modal, pluginItem);
			})
	);
};

export const getHkeyCondition = async function (
	modal: QPSModal | CPModal,
	item: PluginInstalled | PluginCommInfo
): Promise<boolean> {
	const pluginCommands = modal.app.commands.commands;
	// command keys are "plugin-id:command-name", so we only need the plugin id as prefix
	return hasKeyStartingWith(pluginCommands, item.id);
};

export const openGitHubRepo = async (
	e: MouseEvent | KeyboardEvent | TouchEvent,
	modal: QPSModal | CPModal,
	plugin: PluginInstalled | PluginCommInfo
): Promise<void> => {
	const key = plugin.id;
	await modal.plugin.ensureCatalog();
	const { commPlugins, unofficialPluginRepos } = modal.plugin.settings;
	let repo =
		unofficialPluginRepos[key] ||
		('groupCommInfo' in plugin ? plugin.repo : commPlugins[key]?.repo) ||
		'';
	if (!repo && !('groupCommInfo' in plugin)) {
		const discoveryResult = await discoverUnofficialPluginRepository(
			modal.app,
			modal.plugin.settings,
			plugin
		);
		if (discoveryResult.kind === 'found') {
			repo = discoveryResult.repository;
			unofficialPluginRepos[key] = repo;
			await modal.plugin.saveSettings();
		} else if (discoveryResult.kind === 'rate-limit') {
			new Notice(
				`GitHub rate limit reached (HTTP ${discoveryResult.status}). ${formatGitHubRateLimitRetry(discoveryResult.rateLimitReset)}`,
				7000
			);
			return;
		}
	}
	if (!repo) {
		new Notice(
			'No GitHub repository is known for this plugin. Use "Set GitHub repository" in the plugin menu.',
			4000
		);
		return;
	}
	const repoURL = `https://github.com/${repo}`;
	window.open(repoURL, '_blank'); // open
};

/** Opens the official community page for a plugin id. */
export function openCommunityPage(id: string): void {
	window.open(
		`https://community.obsidian.md/plugins/${encodeURIComponent(id)}`,
		'_blank'
	);
}

export const searchDivButtons = (modal: QPSModal, contentEl: HTMLElement): void => {
	// toggle plugin options
	contentEl.createEl(
		'span',
		{
			cls: 'qps-toggle-plugins'
		},
		(el) => {
			pluginActionsButton(modal, el);
			powerButton(modal, el);
			commButton(modal, el);
			Check4UpdatesButton(modal, el);
		}
	);
};

/** Opens the menu of additional actions for installed plugins. */
export const pluginActionsButton = (modal: QPSModal, el: HTMLSpanElement): void => {
	new ButtonComponent(el)
		.setButtonText('⋮')
		.setClass('qps-actions-menu-button')
		.setTooltip('Switch commands & GitHub install')
		.onClick((event: MouseEvent) => {
			const menu = new Menu();
			menu.addItem((item) =>
				item
					.setTitle('Manage Command Palette switch commands')
					.setIcon('list')
					.onClick(() =>
						new PluginCommandsModal(modal.app, modal.plugin).open()
					)
			);
			menu.addItem((item) =>
				item
					.setTitle('Install unofficial plugin from GitHub')
					.setIcon('github')
					.onClick(() =>
						new AddGitHubPluginModal(
							modal.app,
							modal.plugin,
							() => reOpenModal(modal, false, false)
						).open()
					)
			);
			menu.showAtMouseEvent(event);
		});
};

export const searchCommDivButton = (modal: CPModal, contentEl: HTMLElement): void => {
	// toggle plugin options
	contentEl.createEl(
		'span',
		{
			cls: 'qps-toggle-plugins'
		},
		(el) => {
			commOptionButton(modal, el);
		}
	);
};

/**
 * Toggles group visibility and propagates the hidden state to each plugin in the group.
 * A plugin stays hidden if any of its other groups is also hidden.
 */
export async function hideOnCLick(
	modal: QPSModal | CPModal,
	groupNumber: number,
	inGroup: string[]
): Promise<void> {
	const { plugin } = modal;
	const { settings } = plugin;
	const { groups, groupsComm, installed, commPlugins } = settings;

	if (modal.modalKind === 'installed') {
		if (groups[groupNumber]) {
			if (!groups[groupNumber].hidden && !inGroup.length) {
				new Notice('empty group', 3000);
				return;
			}
			groups[groupNumber].hidden = !groups[groupNumber].hidden;
		}
		inGroup.forEach((id) => {
			if (groups[groupNumber].hidden) installed[id].groupInfo.hidden = true;
			else {
				let prevent = false;
				for (const i of installed[id].groupInfo.groupIndices) {
					if (groups[i].hidden) prevent = true;
				}
				if (!prevent) installed[id].groupInfo.hidden = false;
			}
		});
	} else {
		if (groupsComm[groupNumber]) {
			if (!groupsComm[groupNumber].hidden && !inGroup.length) {
				new Notice('empty group', 3000);
				return;
			}
			groupsComm[groupNumber].hidden = !groupsComm[groupNumber]?.hidden;
		}
		inGroup.forEach((id) => {
			if (groupsComm[groupNumber].hidden)
				commPlugins[id].groupCommInfo.hidden = true;
			else {
				let prevent = false;
				for (const i of commPlugins[id].groupCommInfo.groupIndices) {
					if (groupsComm[i].hidden) prevent = true;
				}
				if (!prevent) {
					commPlugins[id].groupCommInfo.hidden = false;
				}
			}
		});
	}
	await reOpenModal(modal);
}

/** Handles click on the vertical dots button (mobile) or notes button, opening the relevant context menu. */
export async function handleClick(
	evt: MouseEvent | TouchEvent,
	modal: QPSModal | CPModal
): Promise<void> {
	const elementFromPoint = getElementFromMousePosition(modal)?.parentElement;
	if (elementFromPoint?.classList.contains('button-container')) {
		const matchingItem = findMatchingItem(
			modal,
			elementFromPoint.parentElement as HTMLElement
		);
		if (matchingItem) {
			if (modal.modalKind === 'installed') {
				await contextMenuQPS(evt, modal, matchingItem as PluginInstalled);
			} else {
				contextMenuCPM(evt, modal, matchingItem as PluginCommInfo);
			}
		}
	} else if (elementFromPoint?.classList.contains('button-container1')) {
		const matchingItem = findMatchingItem(
			modal,
			elementFromPoint.parentElement as HTMLElement
		);
		if (matchingItem && modal.modalKind === 'community') {
			handleNote(evt, modal, matchingItem as PluginCommInfo);
		}
	}
}

let touchCount = 0;
const touchDelay = 300;
let clickTimeout: NodeJS.Timeout;
let element: HTMLElement;
/**
 * Simulates single/double tap on mobile by counting touches within a 300ms window.
 * Single tap → context menu, double tap → dblclick handler.
 */
export function handleTouchStart(evt: TouchEvent, modal: QPSModal | CPModal): void {
	const touch = evt.changedTouches[0];
	if (touch) modal.mousePosition = { x: touch.clientX, y: touch.clientY };
	touchCount++;
	if (touchCount === 1) {
		element = evt.target as HTMLElement;
		clickTimeout = setTimeout(() => {
			handleClick(evt, modal);
			touchCount = 0;
		}, touchDelay);
	}

	if (touchCount === 2) {
		handleDblClick(evt, modal, element);
		touchCount = 0;
		clearTimeout(clickTimeout);
	}
}

export function handleDblClick(
	evt: MouseEvent | TouchEvent,
	modal: QPSModal | CPModal,
	element?: HTMLElement
): void {
	const elementFromPoint = element ? element : getElementFromMousePosition(modal);

	const targetBlock = elementFromPoint?.closest('.qps-comm-block') as HTMLElement;

	const targetGroup = elementFromPoint?.closest('.qps-groups-name') as HTMLElement;

	const pluginItemBlock = elementFromPoint?.closest(
		'.qps-item-line input[readonly]'
	) as HTMLInputElement | null;

	const targetGroupIcon = elementFromPoint?.closest(
		'.qps-circle-title-group'
	) as HTMLElement;

	if (targetBlock) {
		const matchingItem = findMatchingItem(modal, targetBlock);
		if (!matchingItem) return;
		if (Platform.isMobile) {
			setTimeout(() => {
				new ReadMeModal(
					modal.plugin.app,
					modal as CPModal,
					matchingItem as PluginCommInfo
				).open();
			}, 250);
		} else {
			new ReadMeModal(
				modal.plugin.app,
				modal as CPModal,
				matchingItem as PluginCommInfo
			).open();
		}
	}

	if (pluginItemBlock) {
		const matchingItem = findMatchingItem(
			modal,
			pluginItemBlock.closest('.qps-item-line') as HTMLElement
		);
		if (!matchingItem) return;
		if (modal.modalKind === 'installed') {
			openDelayEditor(
				modal,
				pluginItemBlock,
				matchingItem as PluginInstalled
			);
		}
	}

	if (targetGroup) {
		const groupName = targetGroup?.textContent;
		const groupNumber = groupNbFromGrpName(groupName as string);
		editGroupName(modal, targetGroup, groupNumber);
	}

	if (targetGroupIcon && modal.modalKind === 'installed') {
		const groupNumber = groupNbFromEmoticon(targetGroupIcon);
		const inGroup = getPluginsInGroup(modal, groupNumber);
		addDelayToGroup(modal, groupNumber, targetGroupIcon, inGroup);
	}
}

// Replaces a plugin name with an inline delay editor; the current delay stays intact until saved.
const openDelayEditor = (
	modal: QPSModal,
	pluginNameInput: HTMLInputElement,
	pluginItem: PluginInstalled
): void => {
	if (pluginItem.id === 'quick-plugin-switcher' || !pluginNameInput) return;
	const currentValue = pluginItem.time.toString();
	const input = createInput(pluginNameInput, currentValue);
	if (!input) return;

	modal.isDblClick = true;
	setTooltip(
		input,
		'Delay in seconds. 0 or empty cancels.',
		{ placement: 'top' }
	);

	let saved = false;
	const setDelay = (): void => {
		if (saved) return;
		saved = true;
		input.onblur = null;
		input.onkeydown = null;
		setTimeout(async () => {
			try {
				await modal.addDelay(pluginItem.id, input);
			} finally {
				modal.isDblClick = false;
			}
		}, 100);
	};

	input.onkeydown = (event) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			setDelay();
		}
	};
	input.onblur = setDelay;
};

export async function handleContextMenu(
	evt: MouseEvent,
	modal: QPSModal | CPModal
): Promise<void> {
	const elementFromPoint = getElementFromMousePosition(modal);
	let targetBlock;

	const targetGroup = elementFromPoint?.closest('.qps-groups-name') as HTMLElement;

	const groupName = targetGroup?.textContent;
	const groupNumber = groupNbFromGrpName(groupName as string);

	if (targetGroup) {
		await groupMenu(evt, modal, groupNumber, targetGroup);
		return;
	}

	if (modal.modalKind === 'installed') {
		targetBlock = elementFromPoint?.closest('.qps-item-line') as HTMLElement;
	} else {
		targetBlock = elementFromPoint?.closest('.qps-comm-block') as HTMLElement;
	}

	if (targetBlock) {
		const matchingItem = findMatchingItem(modal, targetBlock);
		if (matchingItem) {
			if (modal.modalKind === 'installed') {
				if (!modal.app.isMobile) {
					await contextMenuQPS(evt, modal, matchingItem as PluginInstalled);
				}
			} else {
				contextMenuCPM(evt, modal, matchingItem as PluginCommInfo);
			}
		}
	}
}

/**
 * Installs a community plugin and optionally enables it immediately.
 * Returns true once installation completes, including when only the activation fails,
 * so callers can refresh the displayed installation state.
 */
export async function installCommunityPlugin(
	modal: CPModal,
	pluginItem: PluginCommInfo,
	enable: boolean
): Promise<boolean> {
	const { id, name } = pluginItem;
	const manifestResult = await getManifestResult(modal, id);
	if (manifestResult.kind !== 'success') {
		new Notice(formatManifestFetchFailure(manifestResult, id), 4000);
		return false;
	}

	let installed = false;
	try {
		installed = await installPluginFromRepository(
			modal,
			pluginItem.repo,
			manifestResult.data,
			'community'
		);
		if (!installed) {
			new Notice(`${name} is already installed.`, 2500);
			return false;
		}
		if (enable) await modal.app.plugins.enablePluginAndSave(id);
		new Notice(
			`${name} installed${enable ? ' and enabled' : ''}`,
			enable ? 5000 : 4000
		);
		return true;
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		new Notice(
			installed
				? `${name} installed, but could not be enabled: ${message}`
				: `Failed to install ${name}: ${message}`,
			5000
		);
		return installed;
	}
}

export function contextMenuCPM(
	evt: MouseEvent | TouchEvent,
	modal: CPModal,
	matchingItem: PluginCommInfo
): void {
	evt.preventDefault();
	const menu = new Menu();
	const id = matchingItem.id;
	const selectedContent = getSelectedContent();
	if (selectedContent) {
		menu.addItem((item) =>
			item.setTitle('Copy').onClick(async () => {
				await navigator.clipboard.writeText(selectedContent);
			})
		);
		menu.addItem((item) =>
			item.setTitle(withHint('Translate', 't')).onClick(async () => {
				await translation(modal.app, selectedContent);
			})
		);
		menu.addSeparator();
	}

	menu.addItem((item) =>
		item
			.setTitle(withHint('Community page', 'i'))
			.setIcon('globe')
			.onClick(() => openCommunityPage(id))
	);
	menu.addItem((item) =>
		item
			.setTitle(withHint('Plugin GitHub', 'g'))
			.setIcon('github')
			.onClick(async () => {
				await openGitHubRepo(evt, modal, matchingItem);
			})
	);
	menu.addItem((item) =>
		item
			.setTitle(
				Platform.isDesktop
					? withHint('Readme', 'ctrl / dbl-click')
					: 'Readme (dbl touch)'
			)
			.setIcon('book-open')
			.onClick(() => {
				new ReadMeModal(modal.app, modal, matchingItem).open();
			})
	);
	menu.addItem((item) =>
		item
			.setTitle(withHint('Plugin notes', 'n'))
			.setIcon('sticky-note')
			.onClick(async () => {
				await handleNote(evt, modal, matchingItem);
			})
	);

	menu.addSeparator();
	for (const enable of [true, false]) {
		menu.addItem((item) => {
			item
				.setTitle(enable ? 'Install & enable plugin' : 'Install plugin')
				.setDisabled(isInstalled(modal.app, id) || id === 'quick-plugin-switcher')
				.setIcon(enable ? 'power' : 'log-in')
				.onClick(async () => {
					const installed = await installCommunityPlugin(
						modal,
						matchingItem,
						enable
					);
					if (installed) await reOpenModal(modal, false, false);
				});
		});
	}

	menu.addSeparator();
	if (modal.app.isMobile) {
		addToGroupSubMenu(menu, matchingItem, modal);
		menu.addSeparator();
		addRemoveItemGroupMenuItems(modal, menu, matchingItem);
		menu.addItem((item) =>
			item
				.setTitle('Remove all groups')
				.setIcon('user-minus')
				.setDisabled(matchingItem.groupCommInfo.groupIndices.length === 0)
				.onClick(async () => {
					await rmvAllGroupsFromPlugin(modal, matchingItem);
				})
		);
	} else {
		menu.addItem((item) => {
			item.setTitle(
				withHint(
					'Add to group',
					`1-${modal.plugin.settings.numberOfGroupsComm}`
				)
			).setIcon('user');
			const submenu = (item as MenuItem).setSubmenu() as Menu;
			addToGroupSubMenu(submenu, matchingItem, modal);
		});
		menu.addItem((item) => {
			item
				.setTitle(withHint('Remove from group', '0'))
				.setIcon('user-minus')
				.setDisabled(matchingItem.groupCommInfo.groupIndices.length === 0);
			const submenu = (item as MenuItem).setSubmenu() as Menu;
			submenu.addItem((subitem) =>
				subitem
					.setTitle('All groups')
					.setDisabled(matchingItem.groupCommInfo.groupIndices.length === 0)
					.onClick(async () => {
						await rmvAllGroupsFromPlugin(modal, matchingItem);
					})
			);
			submenu.addSeparator();
			addRemoveItemGroupMenuItems(modal, submenu, matchingItem);
		});
	}

	menu.addSeparator();
	menu.addItem((item) => {
		item
			.setTitle('Uninstall plugin')
			.setDisabled(!isInstalled(modal.app, id) || id === 'quick-plugin-switcher')
			.setIcon('log-out')
			.setWarning(true)
			.onClick(async () => {
				try {
					const confirmed = await confirmDevelopmentPluginUninstall(
						modal.app,
						[{ id, name: matchingItem.name }],
						{ settings: modal.plugin.settings }
					);
					if (!confirmed) return;
					const uninstalled = await uninstallPluginAndClearSource(modal, id, {
						allowDevelopment: true
					});
					if (!uninstalled) return;
					new Notice(`${matchingItem.name} uninstalled`, 2500);
					await reOpenModal(modal, false, false);
				} catch (error: unknown) {
					const message =
						error instanceof Error ? error.message : String(error);
					new Notice(
						`Failed to uninstall ${matchingItem.name}: ${message}`,
						3500
					);
				}
			});
	});

	if (evt instanceof MouseEvent) {
		menu.showAtMouseEvent(evt);
	} else {
		const touch = evt.changedTouches[0];
		menu.showAtPosition(
			touch
				? { x: touch.clientX, y: touch.clientY }
				: modal.mousePosition
		);
	}
}

async function contextMenuQPS(
	evt: MouseEvent | TouchEvent,
	modal: QPSModal,
	matchingItem: PluginInstalled
): Promise<void> {
	const { plugin } = modal;
	// Official / unofficial detection and the community entries need the catalog.
	await plugin.ensureCatalog();
	const menu = new Menu();

	if (!modal.app.isMobile) {
		menu.addItem(async (item) => {
			item.setTitle('Plugin features').setIcon('package-plus');
			const submenu = (item as MenuItem).setSubmenu() as Menu;
			await pluginFeatureSubmenu(evt, submenu, matchingItem, modal);
		});
	} else {
		await pluginFeatureSubmenu(evt, menu, matchingItem, modal);
	}
	if (!modal.app.isMobile) {
		menu.addItem((item) =>
			item
				.setTitle(withHint('Plugin folder', 'f'))
				.setIcon('folder-open')
				.onClick(async () => {
					await openDirectoryInFileManager(modal, matchingItem);
				})
		);
	}

	menu.addSeparator();
	menu.addItem((item) => {
		if (Platform.isDesktop) {
			const text =
				matchingItem.target !== undefined
					? `Run on ${TargetPlatform[matchingItem.target as unknown as keyof typeof TargetPlatform]}`
					: 'Run on Both';
			item.setTitle(text);
		}
		const submenu = Platform.isMobile
			? menu
			: ((item as MenuItem).setSubmenu() as Menu);
		// Get only the string keys
		Object.keys(TargetPlatform)
			.filter((key) => isNaN(Number(key)))
			.forEach((key) => {
				let text = key;
				if (Platform.isMobile) {
					text = `Run on ${key}`;
				}
				submenu.addItem((sub) => {
					sub.setTitle(text).onClick(async () => {
						const target = TargetPlatform[key as keyof typeof TargetPlatform];
						if (
							matchingItem.isDesktopOnly &&
							target === TargetPlatform.Mobile
						) {
							new Notice('Plugin is only for desktop', 2500);
							return;
						}
						// set target
						matchingItem.target = target;
						if (matchingItem.commandified) {
							await removeCommandFromPlugin(modal, matchingItem);
							await addCommandToPlugin(modal, matchingItem);
						}
						if (matchingItem.enabled) {
							if (
								(target === TargetPlatform.Mobile &&
									Platform.isDesktop) ||
								(target === TargetPlatform.Desktop && Platform.isMobile)
							) {
								await modal.app.plugins.disablePluginAndSave(
									matchingItem.id
								);
							} else if (
								((target === TargetPlatform.Mobile &&
									Platform.isMobile) ||
									(target === TargetPlatform.Desktop &&
										Platform.isDesktop)) &&
								!matchingItem.delayed
							) {
								await delayedReEnable(modal, matchingItem.id);
							} else if (
								target === TargetPlatform.Both &&
								!matchingItem.delayed
							) {
								await modal.app.plugins.enablePluginAndSave(
									matchingItem.id
								);
							}
						}
						await reOpenModal(modal);
					});
				});
			});
	});

	if (isInstalled(modal.app, matchingItem.id)) {
		menu.addSeparator();
		const temporaryState = getTemporarySwitchState(plugin, matchingItem.id);
		const temporaryDisabled =
			matchingItem.id === SELF_PLUGIN_ID ||
			plugin.isPlatformMismatch(matchingItem) ||
			(matchingItem.isDesktopOnly === true && Platform.isMobile);
		const addTemporarySwitchItems = (targetMenu: Menu): void => {
			const desiredEnabled = !getEffectivePluginEnabled(plugin, matchingItem);
			targetMenu.addItem((item) => {
				item
					.setTitle(desiredEnabled ? 'Enable temporarily' : 'Disable temporarily')
					.setIcon(desiredEnabled ? 'power' : 'power-off')
					.setDisabled(temporaryDisabled)
					.onClick(async () => {
						await temporarySwitchPlugin(modal, matchingItem, desiredEnabled);
					});
			});
			if (temporaryState !== undefined) {
				targetMenu.addItem((item) => {
					item
						.setTitle('Clear temporary state')
						.setIcon('reset')
						.onClick(async () => {
							await clearTemporarySwitch(modal, matchingItem);
						});
				});
			}
		};

		if (modal.app.isMobile) {
			menu.addItem((item) => {
				item.setTitle('Temporary Switch').setIcon('clock').setDisabled(true);
			});
			addTemporarySwitchItems(menu);
		} else {
			menu.addItem((item) => {
				item
					.setTitle('Temporary Switch')
					.setIcon('clock')
					.setDisabled(temporaryDisabled);
				const submenu = (item as MenuItem).setSubmenu() as Menu;
				addTemporarySwitchItems(submenu);
			});
		}

		const delayTitle = matchingItem.delayed ? 'Edit delay' : 'Set delay';
		const delayDisabled = matchingItem.id === 'quick-plugin-switcher';
		menu.addItem((item) =>
			item
				.setTitle(withHint(delayTitle, 'dbl-click'))
				.setIcon('timer')
				.setDisabled(delayDisabled)
				.onClick(() => {
					const pluginNameInput = Array.from(
						modal.items.querySelectorAll<HTMLInputElement>(
							'.qps-item-line input[readonly]'
						)
					).find(
						(input) =>
							input.closest('.qps-item-line')?.getAttribute('data-plugin-id') ===
							matchingItem.id
					);
					if (pluginNameInput) {
						window.setTimeout(
							() => openDelayEditor(modal, pluginNameInput, matchingItem),
							0
						);
					}
				})
		);
		if (matchingItem.delayed) {
			menu.addItem((item) =>
				item
					.setTitle('Remove delay')
					.setDisabled(delayDisabled)
					.onClick(async () => {
						await modal.removeDelay(matchingItem.id);
					})
			);
		}

		const isDevPlugin = isDevelopmentPlugin(modal.app, matchingItem, plugin.settings);
		const catalogLoaded = isCommunityPluginCatalogLoaded(plugin.settings);
		const isUnofficial =
			catalogLoaded && isUnofficialPlugin(modal.app, matchingItem, plugin.settings);

		menu.addItem((item) => {
			const disabled = isDevPlugin || !catalogLoaded;
			const { commPlugins } = plugin.settings;
			item.setTitle('Update plugin')
				.setDisabled(disabled)
				.setIcon('rocket')
				.onClick(async () => {
					if (isUnofficial) {
						await updateUnofficialPlugin(modal, matchingItem, true);
					} else {
						await updatePlugin(modal, matchingItem, commPlugins);
					}
				});
		});

		if (matchingItem.toUpdate && catalogLoaded) {
			menu.addItem((item) => {
				item.setTitle('Cancel pending update')
					.setIcon('cross')
					.onClick(async () => {
						const currentItem = plugin.settings.installed[matchingItem.id];
						if (currentItem) currentItem.toUpdate = false;
						matchingItem.toUpdate = false;
						await reOpenModal(modal);
						new Notice(`Pending update canceled for ${matchingItem.name}.`, 2500);
					});
			});
		}

		if (isUnofficial && !isDevPlugin) {
			const hasConfiguredRepo = Boolean(
				plugin.settings.unofficialPluginRepos[matchingItem.id]
			);
			menu.addItem((item) => {
				item.setTitle(
					hasConfiguredRepo ? 'Edit GitHub repository' : 'Set GitHub repository'
				)
					.setIcon('github')
					.onClick(() => {
						new ConfigureGitHubRepoModal(
							modal.app,
							plugin,
							matchingItem,
							async () => {
								await reOpenModal(modal);
							}
						).open();
					});
			});
		}

		if (Platform.isDesktop) {
			const text = matchingItem.commandified
				? 'Remove switch command from Command Palette'
				: 'Add switch command to Command Palette';
			const disabled =
				(Platform.isDesktop && matchingItem.target === TargetPlatform.Mobile) ||
				(Platform.isMobile && matchingItem.target === TargetPlatform.Desktop);
			menu.addItem((item) => {
				item.setTitle(text)
					.setIcon('arrow-right-left')
					.setDisabled(disabled)
					.onClick(async () => {
						const addingCommand = !matchingItem.commandified;
						try {
							await setPluginCommandifiedState(
								plugin,
								matchingItem,
								addingCommand
							);
						} catch (error: unknown) {
							const message =
								error instanceof Error ? error.message : String(error);
							new Notice(`Failed to update plugin command: ${message}`, 5000);
							return;
						}
						if (addingCommand) {
							new PluginCommandAddedModal(
								modal.app,
								getCommandPaletteName(plugin, matchingItem)
							).open();
						}
					});
			});
		}
	}

	if (matchingItem.id !== 'quick-plugin-switcher') {
		menu.addSeparator();
		if (!modal.app.isMobile) {
			menu.addItem((item) => {
				item
					.setTitle(
						withHint('Add to group', `1-${plugin.settings.numberOfGroups}`)
					)
					.setIcon('user');
				const submenu = (item as MenuItem).setSubmenu() as Menu;
				addToGroupSubMenu(submenu, matchingItem, modal);
			});
		} else {
			addToGroupSubMenu(menu, matchingItem, modal);
		}

		if (!modal.app.isMobile) {
			menu.addItem((item) => {
				item
					.setTitle(withHint('Remove from group', '0'))
					.setIcon('user-minus')
					.setDisabled(matchingItem.groupInfo.groupIndices.length === 0);
				const submenu = (item as MenuItem).setSubmenu() as Menu;
				submenu.addItem((subitem) => {
					subitem
						.setTitle('All groups')
						.setDisabled(matchingItem.groupInfo.groupIndices.length === 0)
						.onClick(async () => {
							// matchingItem.groupInfo.groupIndices;
							await rmvAllGroupsFromPlugin(modal, matchingItem);
						});
				});
				addRemoveItemGroupMenuItems(modal, submenu, matchingItem);
			});
		} else {
			menu.addSeparator();
			addRemoveItemGroupMenuItems(modal, menu, matchingItem);
			menu.addItem((item) => {
				item
					.setTitle('Remove all groups')
					.setDisabled(matchingItem.groupInfo.groupIndices.length === 0)
					.onClick(async () => {
						// matchingItem.groupInfo.groupIndices;
						await rmvAllGroupsFromPlugin(modal, matchingItem);
					});
			});
		}
	}

	if (isInstalled(modal.app, matchingItem.id)) {
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle('Uninstall plugin')
				.setDisabled(matchingItem.id === 'quick-plugin-switcher')
				.setIcon('log-out')
				.setWarning(true)
				.onClick(async () => {
					try {
						const confirmed = await confirmDevelopmentPluginUninstall(
							modal.app,
							[{ id: matchingItem.id, name: matchingItem.name }],
							{ settings: plugin.settings }
						);
						if (!confirmed) return;
						const uninstalled = await uninstallPluginAndClearSource(
							modal,
							matchingItem.id,
							{ allowDevelopment: true }
						);
						if (!uninstalled) return;
						new Notice(`${matchingItem.name} uninstalled`, 2500);
						await reOpenModal(modal);
					} catch (error: unknown) {
						const message =
							error instanceof Error ? error.message : String(error);
						new Notice(
							`Failed to uninstall ${matchingItem.name}: ${message}`,
							3500
						);
					}
				})
		);
	}

	if (evt instanceof MouseEvent) {
		menu.showAtMouseEvent(evt);
	} else {
		menu.showAtPosition(modal.mousePosition);
	}
}

export async function updatePlugin(
	modal: QPSModal,
	matchingItem: PluginInstalled,
	commPlugins: Record<string, PluginCommInfo>
): Promise<void> {
	const { id } = matchingItem;
	await withPluginOperation(id, async () => {
		const isSelfUpdate = id === SELF_PLUGIN_ID;
		const app = modal.app;
		const oldPlugin = modal.plugin;
		let modalWasOpen = false;
		let selfReloadHandled = false;
		const currentItem = oldPlugin.settings.installed[id];
		if (currentItem) currentItem.toUpdate = false;
		matchingItem.toUpdate = false;
		try {
			if (isDevelopmentPlugin(app, matchingItem, oldPlugin.settings)) {
				new Notice(`Development plugin ${id} was not updated.`, 3500);
				return;
			}

			const repo = oldPlugin.settings.unofficialPluginRepos[id] || commPlugins[id]?.repo;
			if (!repo) {
				new Notice('Not a published plugin', 2500);
				return;
			}

			const manifestResult = await getManifestResult(modal, id);
			if (manifestResult.kind !== 'success') {
				new Notice(formatManifestFetchFailure(manifestResult, id), 5000);
				return;
			}
			const manifest = manifestResult.data;
			const releaseResult = await getReleaseVersion(modal, id, manifest);
			if (releaseResult.kind === 'missing-repository') {
				new Notice('Not a published plugin', 2500);
				return;
			}
			if (releaseResult.kind !== 'success') {
				new Notice(
					formatGitHubRequestFailure(
						releaseResult,
						`Could not verify release ${manifest.version} in ${repo}.`
					),
					5000
				);
				return;
			}
			if (!releaseResult.data) {
				new Notice(`Version ${manifest.version} is not published as a GitHub release.`, 4000);
				return;
			}

			const installedManifest = app.plugins.manifests[id];
			if (!installedManifest) {
				new Notice(`${id} is no longer installed.`, 3500);
				return;
			}
			const installedVersion = installedManifest.version;
			const versionComparison = comparePluginVersions(
				manifest.version,
				installedVersion
			);
			if (versionComparison === null) {
				new Notice(`Cannot compare plugin versions for ${id}.`, 4000);
				return;
			}
			if (versionComparison <= 0) {
				new Notice(
					versionComparison === 0
						? `Already at version ${installedVersion}.`
						: `Skipped stale release ${manifest.version}; ${installedVersion} is installed.`,
					3000
				);
				return;
			}

			if (isSelfUpdate) {
				modalWasOpen = modal.containerEl.isConnected;
				await oldPlugin.saveSettings();
				if (modalWasOpen) modal.close();
				selfReloadHandled = true;
			}

			await app.plugins.installPlugin(repo, manifest.version, manifest);

			if (isSelfUpdate) {
				new Notice(
					`Updated ${id} from ${installedVersion} to ${manifest.version}. Restarting Quick Plugin Switcher...`,
					3500
				);
				await finishSelfPluginUpdate(app, oldPlugin, id, modalWasOpen);
				return;
			}

			try {
				await oldPlugin.installedUpdate();
			} catch (error) {
				console.error('Plugin updated, but Quick Plugin Switcher could not refresh its plugin list:', error);
			}
			new Notice(`Updated ${id} from ${installedVersion} to ${manifest.version}.`, 3500);
		} catch (error: unknown) {
			const message = error instanceof Error ? error.message : String(error);
			new Notice(`Failed to update ${id}: ${message}`, 5000);
			if (selfReloadHandled) {
				await recoverSelfPluginAfterError(app, oldPlugin, modal, id, modalWasOpen);
			}
		} finally {
			if (!selfReloadHandled) {
				const latestItem = oldPlugin.settings.installed[id];
				if (latestItem) latestItem.toUpdate = false;
				matchingItem.toUpdate = false;
				await reOpenModal(modal);
			}
		}
	});
}

/** Finds the plugin data object from a DOM element using its data-plugin-id attribute. */
export const findMatchingItem = (
	modal: CPModal | QPSModal,
	targetBlock: HTMLElement
): PluginInstalled | PluginCommInfo | undefined => {
	const { installed, commPlugins } = modal.plugin.settings;
	const pluginId = targetBlock.getAttribute('data-plugin-id');
	if (!pluginId) return undefined;
	if (modal.modalKind === 'installed') {
		return Object.hasOwn(installed, pluginId) ? installed[pluginId] : undefined;
	}
	return Object.hasOwn(commPlugins, pluginId) ? commPlugins[pluginId] : undefined;
};

export const createClearGroupsMenuItem = (
	modal: QPSModal | CPModal,
	menu: Menu,
	groupNumber: number
): void => {
	if (!modal.app.isMobile) {
		menu.addItem((item) => {
			item.setTitle('Clear group(s)').setIcon('user-minus');

			const submenu = (item as MenuItem).setSubmenu() as Menu;
			addRemoveGroupMenuItems(modal, submenu, groupNumber);
			submenu.addSeparator();
			clearAllGroups(submenu, modal);
		});
	} else {
		menu.addItem((item) => {
			item.setTitle('Clear group(s)').setIcon('user-minus');
		});
		addRemoveGroupMenuItems(modal, menu, groupNumber);
		clearAllGroups(menu, modal);
	}
};

export function clearAllGroups(submenu: Menu, modal: CPModal | QPSModal): void {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed, commPlugins, groups, groupsComm } = settings;
	submenu.addItem((subitem) => {
		subitem.setTitle('All groups').onClick(async () => {
			const confirmReset = await confirm(
				modal.app,
				'Detach all groups from all plugins?',
				300
			);
			if (confirmReset) {
				if (modal.modalKind === 'installed') {
					// Object.keys() ensures we only iterate over the object's own properties, not inherited ones
					for (const id of Object.keys(installed)) {
						installed[id].groupInfo.hidden = false;
						installed[id].groupInfo.groupIndices = [];
					}
					for (const group of Object.keys(groups))
						groups[group as unknown as number].hidden = false;
					await reOpenModal(modal);
					new Notice(`All groups empty`, 2500);
				} else {
					for (const group of Object.keys(groupsComm))
						groupsComm[group as unknown as number].hidden = false;
					for (const id of Object.keys(commPlugins)) {
						commPlugins[id].groupCommInfo.hidden = false;
						commPlugins[id].groupCommInfo.groupIndices = [];
					}
					await reOpenModal(modal);
					new Notice(`All groups empty`, 2500);
				}
			} else {
				new Notice('Operation cancelled', 2500);
			}
		});
	});
}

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
