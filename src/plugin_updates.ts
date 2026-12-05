import { normalizeGitHubRepository } from './plugin_repository.ts';
import { type App, ButtonComponent, Menu, Notice, Platform } from 'obsidian';
import { compare, valid } from 'semver';
import type QuickPluginSwitcher from './main.ts';
import type { QPSModal } from './main_modal.ts';
import { isEnabled } from './utils.ts';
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
import {
	capturePluginRuntimeState,
	isCommunityPluginCatalogLoaded,
	isDevelopmentPlugin,
	isUnofficialPlugin,
	orderUpdatesWithSelfLast,
	type PluginRuntimeStateSnapshot,
	reOpenModal,
	restorePluginRuntimeState,
	SELF_PLUGIN_ID,
	withPluginOperation
} from './modal_utils.ts';
import {
	extractPluginReleaseArchive,
	MAX_RELEASE_ZIP_SIZE,
	preparePluginReleaseArchive
} from './plugin_zip.ts';

/** Returns a concise hint with the OS-appropriate shortcut to open Obsidian's DevTools console. */
function getConsoleHint(): string {
	const shortcut = Platform.isMacOS ? 'Cmd+Opt+I' : 'Ctrl+Shift+I';
	return `Open console (${shortcut}) for details.`;
}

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
		.setTooltip('Update plugins')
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
			? `${count} official plugins to update; could not check ${failedChecks} other official plugin${failedChecks === 1 ? '' : 's'}. ${getConsoleHint()}`
			: `${count} official plugins to update`;
		new Notice(notice, failedChecks ? 5000 : 3000);
	} else if (failedChecks > 0) {
		new Notice(
			`Could not check updates for ${failedChecks} official plugin${failedChecks === 1 ? '' : 's'}. ${getConsoleHint()}`,
			5000
		);
	} else {
		new Notice('All official plugins are up to date');
	}
	await reOpenModal(modal);
}

export async function updateUnofficialPlugin(
	modal: QPSModal,
	pluginItem: PluginInstalled,
	reportIfNotUpdated = false
): Promise<void> {
	await withPluginOperation(pluginItem.id, async () => {
		const isSelfUpdate = pluginItem.id === SELF_PLUGIN_ID;
		const app = modal.app;
		const oldPlugin = modal.plugin;
		let modalWasOpen = false;
		let selfReloadHandled = false;
		let runtimeSnapshot: PluginRuntimeStateSnapshot | null = null;
		let runtimeStatePendingRestore = false;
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

			const wasEnabled = isEnabled(modal, pluginItem.id);
			if (isSelfUpdate) {
				modalWasOpen = modal.containerEl.isConnected;
				// Persist cleared update state before unloading and reloading this plugin.
				await oldPlugin.saveSettings();
				if (modalWasOpen) modal.close();
				selfReloadHandled = true;
			} else {
				runtimeSnapshot = capturePluginRuntimeState(
					app,
					oldPlugin,
					pluginItem.id,
					currentItem?.enabled ?? pluginItem.enabled
				);
				runtimeStatePendingRestore = true;
			}

			// Always use the external release manifest for the version and tag metadata.
			// Reload in memory only (without *AndSave) to preserve startup preferences and temporary switches.
			if (useReleaseZip) {
				if (!archiveFiles) throw new Error('The release ZIP was not prepared.');
				if (wasEnabled) await app.plugins.disablePlugin(pluginItem.id);
				await extractPluginReleaseArchive(app, manifest, archiveFiles);
				await app.plugins.loadManifests();
				if (isSelfUpdate && wasEnabled) {
					await app.plugins.enablePlugin(pluginItem.id);
				}
			} else {
				if (!isSelfUpdate && runtimeSnapshot?.wasEnabled) {
					await app.plugins.disablePlugin(pluginItem.id);
				}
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

			if (runtimeSnapshot) {
				await restorePluginRuntimeState(app, oldPlugin, pluginItem.id, runtimeSnapshot);
				runtimeStatePendingRestore = false;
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
				if (runtimeStatePendingRestore && runtimeSnapshot) {
					await restorePluginRuntimeState(app, oldPlugin, pluginItem.id, runtimeSnapshot);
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
		const notice = failedChecks
			? `${updatesFound} unofficial plugin update${updatesFound === 1 ? '' : 's'} found; could not check ${failedChecks} other plugin${failedChecks === 1 ? '' : 's'}. ${getConsoleHint()}`
			: `${updatesFound} unofficial plugin update${updatesFound === 1 ? '' : 's'} found.`;
		new Notice(notice, failedChecks ? 5000 : 4000);
	} else if (failedChecks > 0) {
		new Notice(
			`Could not check updates for ${failedChecks} unofficial plugin${failedChecks === 1 ? '' : 's'}. ${getConsoleHint()}`,
			5000
		);
	} else {
		new Notice('All unofficial plugins are up to date.', 3500);
	}
	await reOpenModal(modal);
}

async function applyOfficialPluginUpdates(modal: QPSModal): Promise<void> {
	const updatesToApply = orderUpdatesWithSelfLast(
		getPendingPluginUpdates(modal)
	).map((item) => item.id);
	for (const id of updatesToApply) {
		if (modal.plugin.isUnloading()) break;
		const pluginItem = modal.plugin.settings.installed[id];
		if (!pluginItem?.toUpdate) continue;
		try {
			await updatePlugin(modal, pluginItem, modal.plugin.settings.commPlugins);
		} catch (error) {
			console.error(
				`Quick Plugin Switcher could not finish updating ${id}:`,
				error
			);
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
		let runtimeSnapshot: PluginRuntimeStateSnapshot | null = null;
		let runtimeStatePendingRestore = false;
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
			} else {
				runtimeSnapshot = capturePluginRuntimeState(
					app,
					oldPlugin,
					id,
					currentItem?.enabled ?? matchingItem.enabled
				);
				runtimeStatePendingRestore = true;
				if (runtimeSnapshot.wasEnabled) {
					await app.plugins.disablePlugin(id);
				}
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

			if (runtimeSnapshot) {
				await restorePluginRuntimeState(app, oldPlugin, id, runtimeSnapshot);
				runtimeStatePendingRestore = false;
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
				if (runtimeStatePendingRestore && runtimeSnapshot) {
					await restorePluginRuntimeState(app, oldPlugin, id, runtimeSnapshot);
				}
				const latestItem = oldPlugin.settings.installed[id];
				if (latestItem) latestItem.toUpdate = false;
				matchingItem.toUpdate = false;
				await reOpenModal(modal);
			}
		}
	});
}

/** Finds the plugin data object from a DOM element using its data-plugin-id attribute. */
