import type { QPSModal } from './main_modal.ts';
import {
	AddGitHubPluginModal,
	PluginCommandsModal,
	ReadMeModal,
	confirm
} from './secondary_modals.ts';
import type { SearchComponent } from 'obsidian';
import {
	ButtonComponent,
	Menu,
	Notice,
	Platform,
	Scope,
	Setting,
	TextComponent,
	debounce,
	prepareSimpleSearch,
	setTooltip
} from 'obsidian';
import {
	finishPluginBatch,
	isCommunityPluginCatalogLoaded,
	isUnofficialPlugin,
	reOpenModal,
	runPluginBatchForModal,
	runPluginRestoreBatchForModal,
	showPluginBatchNotice,
	getElementFromMousePosition,
	createInput,
	focusSearchInput,
	installPluginFromRepository,
	openStartupBreakdown
} from './modal_utils.ts';
import { withPluginBatchLock } from './plugin_batch.ts';
import type { PluginBatchResult } from './plugin_batch.ts';
import { hasKeyStartingWith, isEnabled } from './utils.ts';
import type { CPModal } from './community-plugins_modal.ts';
import { handleNote } from './community_notes.ts';
import {
	getPluginsList,
	installFromList,
	installPluginFromOtherVault
} from './community_sync.ts';
import { exportPluginsToOtherVault } from './vault_export.ts';
import {
	discoverUnofficialPluginRepository,
	formatGitHubRateLimitRetry,
	formatManifestFetchFailure,
	getManifestResult
} from './github_api.ts';
import { contextMenuCPM, contextMenuQPS } from './context_menus.ts';
import { Check4UpdatesButton } from './plugin_updates.ts';
import { Filters, Groups, SortBy } from './types/variables.ts';
import {
	getPluginsInGroup,
	editGroupName,
	getIndexFromSelectedGroup,
	groupNbFromEmoticon,
	groupNbFromGrpName,
	addDelayToGroup
} from './groups.ts';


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
			(Object.keys(SortBy) as Array<keyof typeof SortBy>).forEach((key) => {
				menu.addItem((item) =>
					item
						.setTitle(SortBy[key])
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
	contentEl.createDiv({ text: text, cls: isQPS ? 'qps-comm-invert qps-author-filter' : 'qps-comm-invert' }, (el) => {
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
		.setTooltip('Browse community plugins')
		.buttonEl.addEventListener('click', (_evt: MouseEvent) => {
			// Open the community window from the local cache immediately; refresh the catalog in the background.
			const communityModal = plugin.openCommunityModal();
			modal.close();
			focusSearchInput(10);
			void plugin
				.exeAfterDelay(plugin.pluginsCommInfo.bind(plugin))
				.then((communityInfoUpdated) => {
					if (
						communityInfoUpdated &&
						!plugin.isUnloading() &&
						communityModal.containerEl.isConnected
					) {
						void reOpenModal(communityModal, false, false);
					}
				})
				.catch((error: unknown) => {
					console.error('Failed to refresh community plugins info:', error);
				});
		});
};

/** Populates a Menu (or submenu) with Vault and JSON plugin list import/export actions. */
export const populatePluginListMenu = (
	modal: QPSModal | CPModal,
	menu: Menu
): void => {
	menu.addItem((item) =>
		item
			.setTitle('Import plugins from another Vault')
			.setIcon('download')
			.onClick(async () => {
				await installPluginFromOtherVault(modal);
			})
	);
	menu.addItem((item) =>
		item
			.setTitle('Export plugins to another Vault')
			.setIcon('upload')
			.onClick(async () => {
				await exportPluginsToOtherVault(modal.app, modal.plugin);
			})
	);
	menu.addItem((item) =>
		item
			.setTitle('Export only QPS to another Vault')
			.setIcon('upload')
			.onClick(async () => {
				await exportPluginsToOtherVault(modal.app, modal.plugin, { onlyQps: true });
			})
	);
	menu.addSeparator();

	menu.addItem((item) =>
		item
			.setTitle('Save installed plugins to JSON list')
			.setIcon('pen-square')
			.onClick(async () => {
				await getPluginsList(modal, true);
			})
	);
	menu.addItem((item) =>
		item
			.setTitle('Install plugins from JSON list')
			.setIcon('list')
			.onClick(async () => {
				await installFromList(modal);
			})
	);
	menu.addItem((item) =>
		item
			.setTitle('Install & enable plugins from JSON list')
			.setIcon('list')
			.onClick(async () => {
				await installFromList(modal, true);
			})
	);
};

/** Populates a Menu (or submenu) with Power actions: disable/re-enable all plugins or toggle plugins by group. */
export const populatePowerMenu = (modal: QPSModal, menu: Menu): void => {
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
										300, undefined, { plugin: modal.plugin }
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
												200, undefined, { plugin: modal.plugin }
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
	const delayHint = pluginItem.id === 'quick-plugin-switcher'
		? 'Delay unavailable.'
		: Platform.isMobile
			? 'Double-tap: startup delay.'
			: 'Double-click: startup delay.';
	setTooltip(
		input,
		`${delayHint}\nᴰ prefix = desktop only`,
		{ placement: 'top' }
	);
	return input;
};

export const getHkeyCondition = function (
	modal: QPSModal | CPModal,
	item: PluginInstalled | PluginCommInfo
): boolean {
	const pluginCommands = modal.app.commands.commands;
	// Command keys are "plugin-id:command-name"; include ":" to avoid prefix collisions.
	return hasKeyStartingWith(pluginCommands, `${item.id}:`);
};

export const openGitHubRepo = async (
	e: MouseEvent | KeyboardEvent | TouchEvent,
	modal: QPSModal | CPModal,
	plugin: PluginInstalled | PluginCommInfo
): Promise<void> => {
	const key = plugin.id;
	await modal.plugin.ensureCatalog();
	if (!modal.containerEl.isConnected) return;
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
		.setTooltip('Plugin tools')
		.onClick((event: MouseEvent) => {
			const menu = new Menu();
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
			if (Platform.isDesktop) {
				menu.addItem((item) => {
					item.setTitle('Import / export plugins').setIcon('files');
					const submenu = item.setSubmenu();
					populatePluginListMenu(modal, submenu);
				});
			}
			menu.addItem((item) => {
				item.setTitle('Toggle all plugins').setIcon('toggle-right');
				const submenu = item.setSubmenu();
				populatePowerMenu(modal, submenu);
			});
			menu.addSeparator();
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
					.setTitle('Show startup time')
					.setIcon('timer')
					.onClick(async () => {
						await openStartupBreakdown(modal.app);
					})
			);
			menu.showAtMouseEvent(event);
		});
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
					if (groups[i]?.hidden) prevent = true;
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
					if (groupsComm[i]?.hidden) prevent = true;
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
	const elementFromPoint = (evt.target as Element | null)?.closest('.button-container, .button-container1');
	if (elementFromPoint?.classList.contains('button-container')) {
		const matchingItem = findMatchingItem(
			modal,
			elementFromPoint.parentElement as HTMLElement
		);
		if (matchingItem) {
			if (modal.modalKind === 'installed') {
				await contextMenuQPS(evt, modal, matchingItem as PluginInstalled);
			} else {
				await contextMenuCPM(evt, modal, matchingItem as PluginCommInfo);
			}
		}
	} else if (elementFromPoint?.classList.contains('button-container1')) {
		const matchingItem = findMatchingItem(
			modal,
			elementFromPoint.parentElement as HTMLElement
		);
		if (matchingItem && modal.modalKind === 'community') {
			await handleNote(evt, modal, matchingItem as PluginCommInfo);
		}
	}
}

const activeInlineEscapes = new WeakMap<object, Set<() => void>>();

/**
 * Pushes a child Obsidian Scope above modal.scope so Escape cancels an active
 * inline input before Obsidian's Modal keymap handler closes the window.
 * Returns an idempotent callback that pops the scope.
 */
export function pushInlineEscapeScope(
	modal: QPSModal | CPModal,
	onEscape: () => void
): () => void {
	const keymap = modal.app?.keymap;
	if (!keymap?.pushScope || !keymap?.popScope) return () => {};
	const editScope = new Scope(modal.scope);
	let released = false;
	const release = (): void => {
		if (released) return;
		released = true;
		activeInlineEscapes.get(modal)?.delete(release);
		keymap.popScope(editScope);
	};
	editScope.register([], 'Escape', () => {
		onEscape();
		return false;
	});
	let releases = activeInlineEscapes.get(modal);
	if (!releases) {
		releases = new Set();
		activeInlineEscapes.set(modal, releases);
	}
	releases.add(release);
	keymap.pushScope(editScope);
	return release;
}

/** Pending interactions belong to the window that created them. */
export function clearModalInteractions(modal: QPSModal | CPModal): void {
	const releases = activeInlineEscapes.get(modal);
	if (releases) {
		for (const release of [...releases]) release();
		activeInlineEscapes.delete(modal);
	}
	for (const timer of modal.interactionTimers) clearTimeout(timer);
	modal.interactionTimers.clear();
	modal.touchState = undefined;
	modal.isDblClick = false;
}

export function scheduleModalInteraction(modal: QPSModal | CPModal, callback: () => void | Promise<void>, delay: number): ReturnType<typeof setTimeout> {
	const timer = setTimeout(() => {
		modal.interactionTimers.delete(timer);
		if (modal.plugin.isUnloading() || !modal.containerEl.isConnected) return;
		void Promise.resolve().then(callback).catch((error: unknown) => {
			console.warn('Quick Plugin Switcher interaction failed:', error);
		});
	}, delay);
	modal.interactionTimers.add(timer);
	return timer;
}

/** Single tap opens the context menu; double tap is scoped to one target/window. */
export function handleTouchStart(evt: TouchEvent, modal: QPSModal | CPModal): void {
	if ((evt.target as Element | null)?.closest('button, input:not(.qps-plugin-name[readonly]), textarea, select, a')) return;
	const touch = evt.changedTouches[0];
	if (touch) modal.mousePosition = { x: touch.clientX, y: touch.clientY };
	const element = evt.target as HTMLElement;
	const previous = modal.touchState;
	if (previous && previous.element === element) {
		clearTimeout(previous.timer);
		modal.interactionTimers.delete(previous.timer);
		modal.touchState = undefined;
		handleDblClick(evt, modal, element);
		return;
	}
	if (previous) {
		clearTimeout(previous.timer);
		modal.interactionTimers.delete(previous.timer);
	}
	const timer = scheduleModalInteraction(modal, async () => {
		modal.touchState = undefined;
		await handleClick(evt, modal);
	}, 300);
	modal.touchState = { element, timer };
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
			scheduleModalInteraction(modal, () => {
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
export const openDelayEditor = (
	modal: QPSModal,
	pluginNameInput: HTMLInputElement,
	pluginItem: PluginInstalled
): void => {
	if (pluginItem.id === 'quick-plugin-switcher' || !pluginNameInput) return;
	const currentValue = pluginItem.time.toString();
	const input = createInput(pluginNameInput, currentValue);
	if (!input) return;
	input.inputMode = 'decimal';

	modal.isDblClick = true;
	setTooltip(
		input,
		'Delay in seconds. 0 or empty cancels.',
		{ placement: 'top' }
	);

	let saved = false;
	let releaseEscape = (): void => {};
	const setDelay = (): void => {
		if (saved) return;
		const value = Number(input.value.trim());
		if (!Number.isFinite(value) || value < 0) {
			new Notice('Enter a positive delay in seconds, or 0 to cancel.', 4000);
			return;
		}
		saved = true;
		releaseEscape();
		input.onblur = null;
		input.onkeydown = null;
		scheduleModalInteraction(modal, async () => {
			try {
				await modal.addDelay(pluginItem.id, input);
			} catch (error: unknown) {
				console.warn('Quick Plugin Switcher could not save the plugin delay:', error);
				new Notice('Could not save the plugin delay.', 4000);
			} finally {
				modal.isDblClick = false;
			}
		}, 100);
	};

	const cancelEdit = (): void => {
		if (saved) return;
		saved = true;
		releaseEscape();
		input.onblur = null;
		input.onkeydown = null;
		modal.isDblClick = false;
		input.replaceWith(pluginNameInput);
	};
	releaseEscape = pushInlineEscapeScope(modal, cancelEdit);
	input.onkeydown = (event) => {
		if (event.key === 'Enter') {
			event.preventDefault();
			setDelay();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			cancelEdit();
		}
	};
	input.onblur = setDelay;
};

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
