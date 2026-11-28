import { QPSModal } from './main_modal.ts';
import {
	AddGitHubPluginModal,
	DescriptionModal,
	PluginCommandAddedModal,
	PluginCommandsModal,
	ReadMeModal,
	confirm
} from './secondary_modals.ts';
import type { SearchComponent, MenuItem, PluginManifest } from 'obsidian';
import {
	ButtonComponent,
	ExtraButtonComponent,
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
	conditionalEnable,
	isInstalled,
	openDirectoryInFileManager,
	openPluginSettings,
	reOpenModal,
	reset,
	showHotkeysFor,
	getElementFromMousePosition,
	createInput,
	focusSearchInput,
	delayedReEnable,
	installPluginFromRepository,
	getOfficialCommunityPluginIds,
	isOfficialCommunityPlugin,
	isUnofficialPlugin,
	normalizeGitHubRepository,
	uninstallPluginAndClearSource,
	withPluginOperation
} from './modal_utils.ts';
import { getSelectedContent, hasKeyStartingWith, isEnabled, withHint } from './utils.ts';
import {
	CPModal,
	formatGitHubRequestFailure,
	formatManifestFetchFailure,
	getManifestResult,
	getPluginsList,
	getReleaseVersion,
	handleNote,
	installFromList,
	installPluginFromOtherVault
} from './community-plugins_modal.ts';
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
import { normalize } from 'path';
import { coerce, compare, valid } from 'semver';

/** Returns null for non-semver plugin versions instead of comparing them lexicographically. */
function comparePluginVersions(left: string, right: string): number | null {
	const normalizedLeft = valid(left);
	const normalizedRight = valid(right);
	if (!normalizedLeft || !normalizedRight) return null;
	return compare(normalizedLeft, normalizedRight);
}

// BRAT does not expose a public plugin-update API; access its guarded runtime helper when present.
const BRAT_PLUGIN_ID = 'obsidian42-brat';

interface BratTrackedPlugin {
	repo: string;
	version?: string;
	tokenName?: string;
}

interface BratIntegration {
	settings?: {
		pluginList?: string[];
		pluginSubListFrozenVersion?: BratTrackedPlugin[];
		globalTokenName?: string;
	};
	betaPlugins?: {
		validateRepository?: (
			repositoryPath: string,
			getBetaManifest?: boolean,
			reportIssues?: boolean,
			specifyVersion?: string,
			privateApiKey?: string
		) => Promise<PluginManifest | null>;
		updatePlugin?: (
			repositoryPath: string,
			onlyCheckDontUpdate?: boolean,
			reportIfNotUpdated?: boolean,
			forceReinstall?: boolean,
			secretName?: string
		) => Promise<boolean>;
	};
}

interface UnofficialRepositoryCandidate {
	repository: string;
	pluginId?: string;
}

function getBratIntegration(modal: QPSModal): BratIntegration | undefined {
	const brat = modal.app.plugins.plugins[BRAT_PLUGIN_ID] as unknown as
		| BratIntegration
		| undefined;
	if (
		typeof brat?.betaPlugins?.validateRepository !== 'function' ||
		typeof brat.betaPlugins.updatePlugin !== 'function'
	) {
		return undefined;
	}
	return brat;
}

function getBratRepositorySettings(
	brat: BratIntegration,
	repository: string
): BratTrackedPlugin | undefined {
	const normalizedRepository = normalizeGitHubRepository(repository);
	if (!normalizedRepository) return undefined;
	return brat.settings?.pluginSubListFrozenVersion?.find(
		(item) => normalizeGitHubRepository(item.repo) === normalizedRepository
	);
}

function getBratRepositorySecretName(
	brat: BratIntegration,
	repository: string
): string {
	return (
		getBratRepositorySettings(brat, repository)?.tokenName ||
		brat.settings?.globalTokenName ||
		''
	);
}

function getBratRepositoryToken(
	modal: QPSModal,
	brat: BratIntegration,
	repository: string
): string {
	const secretName = getBratRepositorySecretName(brat, repository);
	if (!secretName) return '';
	try {
		return modal.app.secretStorage.getSecret(secretName) || '';
	} catch {
		return '';
	}
}

function isBratRepositoryFrozen(
	brat: BratIntegration,
	repository: string
): boolean {
	const version = getBratRepositorySettings(brat, repository)?.version;
	return Boolean(version && version !== 'latest');
}

async function getBratManifest(
	modal: QPSModal,
	brat: BratIntegration,
	repository: string
): Promise<PluginManifest | null> {
	const betaPlugins = brat.betaPlugins;
	const validateRepository = betaPlugins?.validateRepository;
	if (!betaPlugins || !validateRepository) return null;
	const token = getBratRepositoryToken(modal, brat, repository);
	const trackedVersion = getBratRepositorySettings(brat, repository)?.version;
	const specifyVersion = trackedVersion && trackedVersion !== 'latest' ? trackedVersion : '';
	const betaManifest = await validateRepository.call(
		betaPlugins,
		repository,
		true,
		false,
		specifyVersion,
		token
	);
	if (betaManifest) return betaManifest;
	return validateRepository.call(
		betaPlugins,
		repository,
		false,
		false,
		specifyVersion,
		token
	);
}

function compareBratPluginVersions(left: string, right: string): number | null {
	const normalizedLeft = valid(left) ?? coerce(left, { includePrerelease: true, loose: true })?.version;
	const normalizedRight = valid(right) ?? coerce(right, { includePrerelease: true, loose: true })?.version;
	if (!normalizedLeft || !normalizedRight) return null;
	return compare(normalizedLeft, normalizedRight);
}

function isUnofficialRepositoryForPlugin(
	modal: QPSModal,
	pluginItem: PluginInstalled,
	repository: string
): boolean {
	const settings = modal.plugin.settings;
	const officialIds = getOfficialCommunityPluginIds(settings);
	if (!officialIds.includes(pluginItem.id)) return true;
	const officialPlugin = settings.commPlugins[pluginItem.id];
	if (!officialPlugin) return false;
	return !isOfficialCommunityPlugin(
		modal.app,
		modal.app.plugins.manifests[pluginItem.id] ?? pluginItem,
		officialPlugin,
		repository
	);
}

function getUnofficialRepositoryCandidates(
	modal: QPSModal,
	brat: BratIntegration
): UnofficialRepositoryCandidate[] {
	const candidates = new Map<string, UnofficialRepositoryCandidate>();
	const addCandidate = (repository: string, pluginId?: string): void => {
		const normalizedRepository = normalizeGitHubRepository(repository);
		if (!normalizedRepository || candidates.has(normalizedRepository)) return;
		candidates.set(normalizedRepository, {
			repository: normalizedRepository,
			pluginId
		});
	};

	for (const [pluginId, repository] of Object.entries(
		modal.plugin.settings.unofficialPluginRepos
	)) {
		if (modal.plugin.settings.installed[pluginId]) {
			addCandidate(repository, pluginId);
		}
	}
	for (const repository of brat.settings?.pluginList ?? []) {
		addCandidate(repository);
	}
	return [...candidates.values()];
}

function isDevelopmentPlugin(modal: QPSModal, pluginItem: PluginInstalled): boolean {
	if (!Platform.isDesktop || !pluginItem.dir) return false;
	const filePath = modal.app.vault.adapter.getFullPath(pluginItem.dir);
	if (!filePath) return false;
	try {
		const fs = window.require('fs');
		return (
			fs.existsSync(normalize(filePath + '/package.json')) ||
			fs.existsSync(normalize(filePath + '/.git'))
		);
	} catch {
		return false;
	}
}

/** Shows the reset button only when mostSwitched filter is active and some plugins have been switched. */
export const mostSwitchedResetButton = (
	modal: QPSModal,
	contentEl: HTMLElement
): void => {
	const { settings } = modal.plugin;
	const { filters, installed } = settings;
	if (
		filters === Filters.mostSwitched &&
		Object.keys(installed).some((id) => installed[id].switched !== 0)
	) {
		new ExtraButtonComponent(contentEl)
			.setIcon('reset')
			.setTooltip('Reset mostSwitched values')
			.onClick(async () => {
				reset(modal);
				await reOpenModal(modal);
			});
	}
};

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
			const debounceMs = modal instanceof CPModal ? 200 : 20;
			const debouncedSearch = debounce(async (value: string) => {
				if (!modal.searchTyping) return;
				settings.search = value;
				if (modal instanceof CPModal) {
					await modal.addItems(value);
				} else {
					modal.items.empty();
					await modal.addItems(value);
				}
			}, debounceMs);

			if (modal instanceof CPModal) {
				modal.setSearchDebounceCancel(() => debouncedSearch.cancel());
			}
			search.onChange((value) => {
				if (modal instanceof CPModal && modal.searchTyping) {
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
	return Object.values(settings.installed).filter(
		(item) => item.toUpdate === true && !isUnofficialPlugin(modal.app, item, settings)
	);
}

function getPendingUnofficialPluginUpdates(modal: QPSModal): PluginInstalled[] {
	const settings = modal.plugin.settings;
	return Object.values(settings.installed).filter(
		(item) => item.toUpdate === true && isUnofficialPlugin(modal.app, item, settings)
	);
}

async function findUnofficialRepositoryForPlugin(
	modal: QPSModal,
	pluginItem: PluginInstalled,
	brat: BratIntegration
): Promise<string | undefined> {
	const configuredRepository =
		modal.plugin.settings.unofficialPluginRepos[pluginItem.id];
	const normalizedConfiguredRepository = configuredRepository
		? normalizeGitHubRepository(configuredRepository)
		: null;
	const candidates = getUnofficialRepositoryCandidates(modal, brat).filter(
		(candidate) =>
			!normalizedConfiguredRepository ||
			candidate.repository === normalizedConfiguredRepository
	);
	const progressNotice = normalizedConfiguredRepository
		? undefined
		: new Notice(`Finding the BRAT repository for ${pluginItem.id}...`, 0);

	try {
		for (let index = 0; index < candidates.length; index++) {
			const candidate = candidates[index];
			if (progressNotice) {
				progressNotice.setMessage(
					`Finding ${pluginItem.id} in BRAT repositories (${index + 1}/${candidates.length})...`
				);
			}
			if (candidate.pluginId && candidate.pluginId !== pluginItem.id) continue;
			const manifest = await getBratManifest(modal, brat, candidate.repository);
			if (manifest?.id !== pluginItem.id) continue;
			if (!isUnofficialRepositoryForPlugin(modal, pluginItem, candidate.repository)) {
				continue;
			}
			modal.plugin.settings.unofficialPluginRepos[pluginItem.id] = candidate.repository;
			return candidate.repository;
		}
		return undefined;
	} finally {
		progressNotice?.hide();
	}
}

export const Check4UpdatesButton = (modal: QPSModal, el: HTMLSpanElement): void => {
	new ButtonComponent(el)
		.setIcon('rocket')
		.setCta()
		.setClass('update-button')
		.setTooltip('Manage official plugin updates')
		.buttonEl.addEventListener('click', (evt: MouseEvent) => {
			const pendingUpdates = getPendingPluginUpdates(modal);
			const menu = new Menu();

			menu.addItem((item) =>
				item
					.setTitle('Search for official plugin updates')
					.setIcon('search')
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
						const updatesToApply = getPendingPluginUpdates(modal);
						await Promise.allSettled(
							updatesToApply.map((pluginItem) =>
								updatePlugin(
									modal,
									pluginItem,
									modal.plugin.settings.commPlugins
								)
							)
						);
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

	if (modal instanceof QPSModal && settings.filters === Filters.byGroup) return;
	const isQPS = modal instanceof QPSModal;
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
 * Scans official installed plugins for available updates, skipping dev plugins (those with package.json).
 * Sets toUpdate flag on official plugins that have a newer version available.
 */
async function searchUpdates(modal: QPSModal): Promise<void> {
	const settings = modal.plugin.settings;
	const { installed } = settings;
	const installedPlugins = Object.values(installed).filter(
		(item) => !isUnofficialPlugin(modal.app, item, settings)
	);
	installedPlugins.forEach((item) => (item.toUpdate = false));
	let open = false;
	let count = 0;
	let failedChecks = 0;
	for (const item of installedPlugins) {
		// is dev ?
		if (!item.dir) continue;
		const filePath = modal.app.vault.adapter.getFullPath(item.dir);
		if (!filePath) continue;

		if (Platform.isDesktop) {
			const devPath = normalize(filePath + '/package.json');
			const isDevPath = await modal.app.vault.adapter.stat(devPath);
			if (isDevPath) continue; // it's a dev plugin
		}

		const manifestResult = await getManifestResult(modal, item.id);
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
	if (open) {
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
	const brat = getBratIntegration(modal);
	const betaPlugins = brat?.betaPlugins;
	const updatePlugin = betaPlugins?.updatePlugin;
	if (!brat || !betaPlugins || !updatePlugin) {
		new Notice('Install and enable BRAT to update unofficial plugins.', 4500);
		return;
	}

	await withPluginOperation(pluginItem.id, async () => {
		const wasEnabled = isEnabled(modal, pluginItem.id);
		const currentItem = modal.plugin.settings.installed[pluginItem.id];
		if (currentItem) currentItem.toUpdate = false;
		pluginItem.toUpdate = false;
		try {
			const repository = await findUnofficialRepositoryForPlugin(
				modal,
				pluginItem,
				brat
			);
			if (!repository) {
				new Notice(`BRAT could not find a repository for ${pluginItem.id}.`, 4500);
				return;
			}
			if (isBratRepositoryFrozen(brat, repository)) {
				new Notice(
					`${pluginItem.id} is pinned to a version in BRAT; set it to latest before updating.`,
					5000
				);
				return;
			}

			const updateSucceeded = await updatePlugin.call(
				betaPlugins,
				repository,
				false,
				reportIfNotUpdated,
				false,
				getBratRepositorySecretName(brat, repository)
			);
				if (!updateSucceeded) {
					new Notice(`BRAT could not update ${pluginItem.id}.`, 4500);
					return;
				}
				if (!wasEnabled && isEnabled(modal, pluginItem.id)) {
					await modal.app.plugins.disablePlugin(pluginItem.id);
				}

				try {
					await modal.plugin.installedUpdate();
			} catch (error: unknown) {
				console.error(
					`BRAT updated ${pluginItem.id}, but Quick Plugin Switcher could not refresh its plugin list:`,
					error
				);
			}
		} catch (error: unknown) {
			const message = error instanceof Error ? error.message : String(error);
			new Notice(`Failed to update ${pluginItem.id} with BRAT: ${message}`, 5000);
		} finally {
			if (!wasEnabled && isEnabled(modal, pluginItem.id)) {
				try {
					await modal.app.plugins.disablePlugin(pluginItem.id);
				} catch (error) {
					console.error(`Could not restore the disabled state for ${pluginItem.id}:`, error);
				}
			}
			const latestItem = modal.plugin.settings.installed[pluginItem.id];
			if (latestItem) latestItem.toUpdate = false;
			pluginItem.toUpdate = false;
			await reOpenModal(modal);
		}
	});
}

async function searchUnofficialPluginUpdates(modal: QPSModal): Promise<void> {
	const brat = getBratIntegration(modal);
	if (!brat) {
		new Notice('Install and enable BRAT to search for unofficial plugin updates.', 4500);
		return;
	}

	const settings = modal.plugin.settings;
	const { installed } = settings;
	const knownUnofficialPlugins = Object.values(installed).filter(
		(item) => isUnofficialPlugin(modal.app, item, settings) && !isDevelopmentPlugin(modal, item)
	);
	knownUnofficialPlugins.forEach((item) => (item.toUpdate = false));

	const candidates = getUnofficialRepositoryCandidates(modal, brat);
	if (!candidates.length) {
		await reOpenModal(modal);
		new Notice(
			knownUnofficialPlugins.length
				? `Could not find BRAT repositories for ${knownUnofficialPlugins.length} unofficial plugin${knownUnofficialPlugins.length === 1 ? '' : 's'}.`
				: 'No unofficial plugin repositories are available in BRAT.',
			5000
		);
		return;
	}

	let updatesFound = 0;
	let failedChecks = 0;
	const resolvedPluginIds = new Set<string>();
	const progressNotice = new Notice(
		`Searching unofficial plugin updates (0/${candidates.length})...`,
		0
	);

	for (let index = 0; index < candidates.length; index++) {
		const candidate = candidates[index];
		progressNotice.setMessage(
			`Searching unofficial plugin updates (${index + 1}/${candidates.length}): ${candidate.repository}`
		);
		try {
			const manifest = await getBratManifest(modal, brat, candidate.repository);
			if (!manifest?.id) {
				if (candidate.pluginId) {
					const pluginItem = installed[candidate.pluginId];
					if (pluginItem) {
						pluginItem.toUpdate = false;
						resolvedPluginIds.add(pluginItem.id);
						failedChecks++;
					}
				}
				continue;
			}
			if (candidate.pluginId && candidate.pluginId !== manifest.id) {
				const pluginItem = installed[candidate.pluginId];
				if (pluginItem) {
					pluginItem.toUpdate = false;
					resolvedPluginIds.add(pluginItem.id);
					failedChecks++;
				}
				continue;
			}

			const pluginItem = installed[manifest.id];
			if (!pluginItem || isDevelopmentPlugin(modal, pluginItem)) continue;
			const configuredRepository = settings.unofficialPluginRepos[pluginItem.id];
			if (
				configuredRepository &&
				normalizeGitHubRepository(configuredRepository) !==
					normalizeGitHubRepository(candidate.repository)
			) {
				continue;
			}
			if (!isUnofficialRepositoryForPlugin(modal, pluginItem, candidate.repository)) {
				continue;
			}
			if (resolvedPluginIds.has(pluginItem.id)) continue;

			resolvedPluginIds.add(pluginItem.id);
			pluginItem.toUpdate = false;
			settings.unofficialPluginRepos[pluginItem.id] = candidate.repository;
			if (isBratRepositoryFrozen(brat, candidate.repository)) continue;

			const installedVersion =
				modal.app.plugins.manifests[pluginItem.id]?.version ?? pluginItem.version;
			const versionComparison = compareBratPluginVersions(
				manifest.version,
				installedVersion
			);
			if (versionComparison === null) {
				failedChecks++;
				continue;
			}
			if (versionComparison > 0) {
				pluginItem.toUpdate = true;
				updatesFound++;
			}
		} catch (error: unknown) {
			if (candidate.pluginId) {
				const pluginItem = installed[candidate.pluginId];
				if (pluginItem) {
					pluginItem.toUpdate = false;
					resolvedPluginIds.add(pluginItem.id);
					failedChecks++;
				}
			}
			console.warn(`Could not check BRAT updates for ${candidate.repository}:`, error);
		}
	}
	progressNotice.hide();

	const unresolvedCount = knownUnofficialPlugins.filter(
		(item) => !resolvedPluginIds.has(item.id)
	).length;
	const unableToCheck = failedChecks + unresolvedCount;
	if (updatesFound > 0) {
		new Notice(
			`${updatesFound} unofficial plugin update${updatesFound === 1 ? '' : 's'} found${unableToCheck ? `; could not check ${unableToCheck} other plugin${unableToCheck === 1 ? '' : 's'}` : ''}.`,
			4000
		);
	} else if (unableToCheck > 0) {
		new Notice(
			`Could not check updates for ${unableToCheck} unofficial plugin${unableToCheck === 1 ? '' : 's'}.`,
			5000
		);
	} else if (knownUnofficialPlugins.length === 0 && resolvedPluginIds.size === 0) {
		new Notice('No unofficial plugins were found to check.', 3500);
	} else {
		new Notice('All unofficial plugins are up to date.', 3500);
	}
	await reOpenModal(modal);
}

async function applyUnofficialPluginUpdates(modal: QPSModal): Promise<void> {
	if (!getBratIntegration(modal)) {
		new Notice('Install and enable BRAT to update unofficial plugins.', 4500);
		return;
	}
	const updatesToApply = getPendingUnofficialPluginUpdates(modal).map(
		(item) => item.id
	);
	for (const id of updatesToApply) {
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
			new CPModal(modal.app, plugin).open();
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
					.setTitle('Install & enable plugins from json list')
					.setIcon('list')
					.onClick(async () => {
						await installFromList(modal, true);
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

			menu.showAtMouseEvent(evt);
		});
};

export const powerButton = (modal: QPSModal, el: HTMLSpanElement): void => {
	const { plugin } = modal;
	const { settings } = plugin;
	const { installed } = settings;
	new ButtonComponent(el)
		.setIcon('power')
		.setCta()
		.setTooltip('toggle plugins: you can disable some plugins and enable them later')
		.buttonEl.addEventListener('click', (evt: MouseEvent) => {
			const menu = new Menu();
			if (plugin.lengthEnabled === 1 && settings.wasEnabled.length === 0) {
				menu.addItem((item) => item.setTitle('No enabled plugins'));
			} else {
				menu.addItem((item) =>
					item
						.setTitle(
							settings.wasEnabled.length > 0
								? 'Enable previous disabled plugins'
								: 'Disable all plugins'
						)
						.setIcon(settings.wasEnabled.length > 0 ? 'power' : 'power-off')
						.onClick(async () => {
							// disable all except this plugin
							if (plugin.lengthEnabled > 1) {
								// Use Object.keys() to safely iterate only over own properties
								for (const id of Object.keys(installed)) {
									if (id === 'quick-plugin-switcher') continue;
									if (installed[id].enabled)
										settings.wasEnabled.push(id);
									await modal.app.plugins.disablePluginAndSave(id);
									installed[id].enabled = false;
								}
								plugin.getLength();
								await reOpenModal(modal);
								new Notice('All plugins disabled', 2500);
							} else if (settings.wasEnabled.length > 0) {
								for (const i of settings.wasEnabled) {
									//check plugin not deleted between
									const toUpdate = Object.keys(installed).find(
										(id) => id === i
									);
									if (toUpdate) {
										await conditionalEnable(modal, toUpdate);
										installed[toUpdate].enabled = true;
									}
								}
								plugin.getLength();
								await reOpenModal(modal);
								settings.wasEnabled = [];
								new Notice('All plugins re-enabled', 2500);
								await modal.plugin.saveSettings();
							}
						})
				);
				if (settings.wasEnabled.length > 0) {
					menu.addItem((item) =>
						item
							.setTitle('Skip re-enable')
							.setIcon('reset')
							.onClick(async () => {
								const confirmReset = await confirm(
									modal.app,
									'reset to disable',
									300
								);
								if (confirmReset) {
									settings.wasEnabled = [];
									await modal.plugin.saveSettings();
									new Notice('Done', 2500);
								} else {
									new Notice('Operation cancelled', 2500);
								}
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
					const inGroup = Object.keys(installed).filter((id) => {
						return (
							installed[id].groupInfo.groupIndices.indexOf(groupIndex) !==
							-1
						);
					});
					const previousWasEnabled = inGroup.filter(
						(id) => installed[id].groupInfo.groupWasEnabled === true
					);

					if (
						inGroup.length > 0 &&
						(inGroup.some((id) => installed[id].enabled === true) ||
							previousWasEnabled.length > 0)
					) {
						menu.addItem((item) =>
							item
								.setTitle(
									previousWasEnabled.length > 0
										? `Re-enable ${groupValue}`
										: groupValue
								)
								.setIcon(
									previousWasEnabled.length > 0 ? 'power' : 'power-off'
								)
								.onClick(async () => {
									if (previousWasEnabled.length === 0) {
										const toDisable = inGroup
											.filter(
												(id) => installed[id].enabled === true
											)
											.map(async (id) => {
												installed[id].groupInfo.groupWasEnabled =
													true;
												await modal.app.plugins.disablePluginAndSave(
													id
												);
												installed[id].enabled = false;
											});
										await Promise.all(toDisable);
										if (toDisable.length) {
											plugin.getLength();
											await reOpenModal(modal);
											new Notice('All plugins disabled', 2500);
										}
									} else {
										for (const id of previousWasEnabled) {
											await conditionalEnable(modal, id);
											installed[id].enabled = true;
											installed[id].switched++;
										}
										previousWasEnabled.map((id) => {
											installed[id].groupInfo.groupWasEnabled =
												false;
										});
										plugin.getLength();
										await reOpenModal(modal);
										new Notice('All plugins re-enabled', 2500);
									}
								})
						);
						if (previousWasEnabled.length > 0) {
							menu.addItem((item) =>
								item
									.setTitle('Skip re-enable')
									.setIcon('reset')
									.onClick(async () => {
										const confirmReset = await confirm(
											modal.app,
											'skip re-enable ?',
											200
										);
										if (confirmReset) {
											previousWasEnabled.map((id) => {
												installed[id].groupInfo.groupWasEnabled =
													false;
											});
											await modal.plugin.saveSettings();
											new Notice('Done', 2500);
										} else {
											new Notice('Operation cancelled', 2500);
										}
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
	const isUnofficial = isUnofficialPlugin(modal.app, pluginItem, settings);
	itemContainer.toggleClass('qps-unofficial-plugin', isUnofficial);
	itemContainer.toggleClass('qps-official-plugin', !isUnofficial);
	itemContainer.toggleClass(
		'qps-no-groups',
		pluginItem.groupInfo.groupIndices.length === 0
	);
	if (pluginItem.isDesktopOnly === true) {
		itemContainer.addClass('qps-desktop-only');
	}
	if (pluginItem.toUpdate === true) {
		itemContainer.toggleClass(
			isUnofficial ? 'qps-update-unofficial' : 'qps-update',
			true
		);
	}
	if (settings.filters === Filters.mostSwitched && pluginItem.switched !== 0) {
		itemContainer.toggleClass('qps-most-switched', true);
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
	customValue = customValue + `|${pluginItem.version}`;
	const text = new TextComponent(itemContainer).setValue(customValue);
	const input = text.inputEl;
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
	const { commPlugins, unofficialPluginRepos } = modal.plugin.settings;
	const repo =
		unofficialPluginRepos[key] ||
		('groupCommInfo' in plugin ? plugin.repo : commPlugins[key]?.repo) ||
		'';
	if (!repo) {
		new Notice('No GitHub repository is known for this plugin.', 3500);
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
		.setTooltip('More plugin actions')
		.onClick((event: MouseEvent) => {
			const menu = new Menu();
			menu.addItem((item) =>
				item
					.setTitle('Manage plugin commands')
					.setIcon('list')
					.onClick(() =>
						new PluginCommandsModal(modal.app, modal.plugin).open()
					)
			);
			menu.addItem((item) =>
				item
					.setTitle('Add plugin from GitHub')
					.setIcon('github')
					.onClick(() =>
						new AddGitHubPluginModal(
							modal.app,
							modal.plugin,
							() => reOpenModal(modal, false, false)
						).open()
					)
			);
			menu.addSeparator();
			const pendingUnofficialUpdates = getPendingUnofficialPluginUpdates(modal);
			menu.addItem((item) =>
				item
					.setTitle('Search for unofficial plugin updates')
					.setIcon('search')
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

	if (modal instanceof QPSModal) {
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
			if (modal instanceof QPSModal) {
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
		if (matchingItem && modal instanceof CPModal) {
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
		if (modal instanceof QPSModal) {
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

	if (targetGroupIcon && modal instanceof QPSModal) {
		const groupNumber = groupNbFromEmoticon(targetGroupIcon);
		const inGroup = getPluginsInGroup(modal, groupNumber);
		addDelayToGroup(modal as QPSModal, groupNumber, targetGroupIcon, inGroup);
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

	if (modal instanceof QPSModal) {
		targetBlock = elementFromPoint?.closest('.qps-item-line') as HTMLElement;
	} else {
		targetBlock = elementFromPoint?.closest('.qps-comm-block') as HTMLElement;
	}

	if (targetBlock) {
		const matchingItem = findMatchingItem(modal, targetBlock);
		if (matchingItem) {
			if (modal instanceof QPSModal) {
				if (!modal.app.isMobile) {
					await contextMenuQPS(evt, modal, matchingItem as PluginInstalled);
				}
			} else {
				contextMenuCPM(evt, modal, matchingItem as PluginCommInfo);
			}
		}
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
	menu.addItem((item) => {
		item
			.setTitle('Install plugin')
			.setDisabled(isInstalled(modal.app, id) || id === 'quick-plugin-switcher')
			.setIcon('log-in')
			.onClick(async () => {
				const manifestResult = await getManifestResult(modal, id);
				if (manifestResult.kind !== 'success') {
					new Notice(formatManifestFetchFailure(manifestResult, id), 4000);
					return;
				}
				try {
					const installed = await installPluginFromRepository(
						modal,
						matchingItem.repo,
						manifestResult.data,
						'community'
					);
					if (!installed) {
						new Notice(`${matchingItem.name} is already installed.`, 2500);
						return;
					}
					await reOpenModal(modal, false, false);
				} catch (error: unknown) {
					const message = error instanceof Error ? error.message : String(error);
					new Notice(`Failed to install ${matchingItem.name}: ${message}`, 5000);
				}
			});
	});

	const enabled = isEnabled(modal, id);
	menu.addItem((item) => {
		item
			.setTitle(enabled ? 'Disable plugin' : 'Enable plugin')
			.setDisabled(!isInstalled(modal.app, id) || id === 'quick-plugin-switcher')
			.setIcon(enabled ? 'poweroff' : 'power')
			.onClick(async () => {
				enabled
					? await modal.app.plugins.disablePluginAndSave(id)
					: await modal.app.plugins.enablePluginAndSave(id);

				const msg = enabled ? 'disabled' : 'enabled';
				new Notice(`${matchingItem.name} ${msg}`, 2500);
				await reOpenModal(modal, false, false);
			});
	});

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
					await uninstallPluginAndClearSource(modal, id);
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

		const isDevPlugin = isDevelopmentPlugin(modal, matchingItem);
		const isUnofficial = isUnofficialPlugin(
			modal.app,
			matchingItem,
			plugin.settings
		);

		menu.addItem((item) => {
			const disabled = matchingItem.id === 'quick-plugin-switcher' || isDevPlugin;
			const { commPlugins } = plugin.settings;
			item.setTitle(isUnofficial ? 'Update plugin via BRAT' : 'Update plugin')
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

		if (Platform.isDesktop) {
			const text = matchingItem.commandified
				? 'Remove command from plugin'
				: 'Add command to plugin';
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
						await uninstallPluginAndClearSource(modal, matchingItem.id);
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
		const currentItem = modal.plugin.settings.installed[id];
		if (currentItem) currentItem.toUpdate = false;
		matchingItem.toUpdate = false;
		try {
			if (!matchingItem.dir) {
				new Notice('Not a published plugin', 2500);
				return;
			}
			const filePath = modal.app.vault.adapter.getFullPath(matchingItem.dir);
			if (!filePath) return;

			if (Platform.isDesktop) {
				const devPath = normalize(filePath + '/package.json');
				const isDevPath = await modal.app.vault.adapter.stat(devPath);
				if (isDevPath) return;
			}

			const repo = modal.plugin.settings.unofficialPluginRepos[id] || commPlugins[id]?.repo;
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

			const installedManifest = modal.app.plugins.manifests[id];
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

			await modal.app.plugins.installPlugin(repo, manifest.version, manifest);
			try {
				await modal.plugin.installedUpdate();
			} catch (error) {
				console.error('Plugin updated, but Quick Plugin Switcher could not refresh its plugin list:', error);
			}
			new Notice(`Updated ${id} from ${installedVersion} to ${manifest.version}.`, 3500);
		} catch (error: unknown) {
			const message = error instanceof Error ? error.message : String(error);
			new Notice(`Failed to update ${id}: ${message}`, 5000);
		} finally {
			const latestItem = modal.plugin.settings.installed[id];
			if (latestItem) latestItem.toUpdate = false;
			matchingItem.toUpdate = false;
			await reOpenModal(modal);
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
	if (modal instanceof QPSModal) {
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
				if (modal instanceof QPSModal) {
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
	const plugin = modal instanceof QPSModal ? modal.plugin : modal;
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
	const plugin = modal instanceof QPSModal ? modal.plugin : modal;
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
