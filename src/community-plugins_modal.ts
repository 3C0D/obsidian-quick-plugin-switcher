import {
	type App,
	DropdownComponent,
	Modal,
	Notice,
	Platform,
	prepareSimpleSearch,
	setIcon,
	setTooltip
} from 'obsidian';
import type QuickPluginSwitcher from './main.ts';
import {
	calculateTimeElapsed,
	formatNumber,
	getSelectedContent
} from './utils.ts';
import {
	pressDelay,
	getOfficialCommunityPluginIds,
	isCommunityPluginCatalogLoaded,
	isOfficialCommunityPlugin,
	reOpenModal,
	getElementFromMousePosition,
	getHidden,
	focusSearchInput,
	getHasNote,
	getScrollContainer
} from './modal_utils.ts';
import { handleContextMenu } from './context_menus.ts';
import {
	addSearch,
	clearModalInteractions,
	checkbox,
	doSearchCPM,
	findMatchingItem,
	getFilters,
	handleClick,
	handleDblClick,
	handleTouchStart,
	notesButton,
	openGitHubRepo,
	openCommunityPage,
	vertDotsButton
} from './modal_components.ts';
import { ReadMeModal } from './secondary_modals.ts';
import { circleCSSModif, toggleVisibility } from './main_modal.ts';
import { CommFilters, GroupsComm } from './types/variables.ts';
import {
	setGroupTitle,
	byGroupDropdowns,
	createCircleItem,
	addMobileGroupOptions,
	getIndexFromSelectedGroup,
	rmvAllGroupsFromPlugin,
	rmvGroupFromPlugin,
	tryAddGroupHotkey,
	showRemoveGroupsMenu
} from './groups.ts';
import { handleNote, updateNotes } from './community_notes.ts';
import type { KeyToSettingsMapType } from './types/global.ts';
import { translation } from './translate.ts';

function getCommunityPluginIds(settings: QPSSettings): string[] {
	return getOfficialCommunityPluginIds(settings).filter((id) => settings.commPlugins[id]);
}

function getCommunityPluginState(
	app: App,
	settings: QPSSettings
): { installedIds: Set<string>; enabledIds: Set<string> } {
	const installedIds = new Set<string>();
	const enabledIds = new Set<string>();

	for (const id of getCommunityPluginIds(settings)) {
		const installedManifest = app.plugins.manifests[id];
		if (
			!isOfficialCommunityPlugin(
				app,
				installedManifest,
				settings.commPlugins[id],
				settings.unofficialPluginRepos[id],
				settings
			)
		) {
			continue;
		}
		installedIds.add(id);
		if (app.plugins.plugins[id]) enabledIds.add(id);
	}

	return { installedIds, enabledIds };
}

/** Main modal for the community plugins browser. Closes back to QPSModal on exit. */
export class CPModal extends Modal {
	readonly modalKind = 'community' as const;
	header: HTMLElement;
	items: HTMLElement;
	search: HTMLElement;
	searchTyping = true;
	groups: HTMLElement;
	hotkeysDesc: HTMLElement;
	interactionTimers = new Set<ReturnType<typeof setTimeout>>();
	touchState?: { element: HTMLElement; timer: ReturnType<typeof setTimeout> };
	isDblClick = false;
	pressed = false;
	mousePosition: { x: number; y: number };
	searchInit = true;
	private notesRefreshStarted = false;
	private notesRefreshToken = 0;
	private itemRenderToken = 0;
	private itemRenderObserver: IntersectionObserver | null = null;
	private searchDebounceCancel: (() => void) | null = null;

	constructor(
		app: App,
		public plugin: QuickPluginSwitcher
	) {
		super(app);
		this.plugin = plugin;
	}

	// stored as arrow functions so they can be added/removed as event listeners
	getMousePosition = (event: MouseEvent): void => {
		this.mousePosition = { x: event.clientX, y: event.clientY };
	};
	getHandleKeyDown = async (event: KeyboardEvent): Promise<void> => {
		await handleKeyDown(event, this);
	};
	/** Guards all event handlers against firing during a double-click sequence. */
	private shouldIgnoreEvent(): boolean {
		return this.isDblClick;
	}

	getHandleContextMenu = async (evt: MouseEvent): Promise<void> => {
		if (this.shouldIgnoreEvent()) return;
		await handleContextMenu(evt, this);
	};
	getHandleDblClick = (evt: MouseEvent): void => {
		if (this.shouldIgnoreEvent()) return;
		handleDblClick(evt, this);
	};
	getHandleClick = (evt: MouseEvent): void => {
		if (this.shouldIgnoreEvent()) return;
		handleClick(evt, this);
	};
	getHandleTouch = (evt: TouchEvent): void => {
		if (this.shouldIgnoreEvent()) return;
		handleTouchStart(evt, this);
	};

	removeListeners(): void {
		this.modalEl.removeEventListener('mousemove', this.getMousePosition);
		document.removeEventListener('keydown', this.getHandleKeyDown);
		this.modalEl.removeEventListener('contextmenu', this.getHandleContextMenu);
		this.modalEl.removeEventListener('click', this.getHandleClick);
		if (Platform.isDesktop) {
			this.modalEl.removeEventListener('dblclick', this.getHandleDblClick);

		}
		if (Platform.isMobile) {
			this.modalEl.removeEventListener('touchstart', this.getHandleTouch);
		}
	}

	/** Stores the community search debounce cancellation callback. */
	setSearchDebounceCancel(cancel: () => void): void {
		this.searchDebounceCancel = cancel;
	}

	/** Invalidates pending batches and disconnects the community-list observer. */
	cancelPendingItemRender(): void {
		this.itemRenderToken++;
		this.itemRenderObserver?.disconnect();
		this.itemRenderObserver = null;
	}

	/**
	 * Cancels pending search work and incremental rendering before a refresh or close.
	 * Keep the debounce cancel callback registered so work scheduled during an awaited
	 * settings save can still be cancelled by the following onOpen/onClose call.
	 */
	cancelPendingCommunityWork(): void {
		this.searchDebounceCancel?.();
		this.cancelPendingItemRender();
	}

	/** Creates the DOM structure and attaches all event listeners. */
	container(): void {
		const { contentEl } = this;
		this.modalEl.addClass('community-plugins-modal');
		this.header = contentEl.createEl('div', {
			cls: 'qps-community-header'
		});
		this.search = contentEl.createEl('div', {
			cls: 'qps-community-search'
		});
		this.groups = contentEl.createEl('div', {
			cls: ['qps-community-groups', 'qps-comm-group']
		});
		this.hotkeysDesc = contentEl.createEl('p', { cls: 'qps-hk-desc' });
		this.items = contentEl.createEl('div', { cls: 'qps-community-items' });

		this.modalEl.addEventListener('mousemove', this.getMousePosition);
		document.addEventListener('keydown', this.getHandleKeyDown);
		this.modalEl.addEventListener('contextmenu', this.getHandleContextMenu);
		this.modalEl.addEventListener('click', this.getHandleClick);
		if (Platform.isDesktop) {
			this.modalEl.addEventListener('dblclick', this.getHandleDblClick);

		}
		if (Platform.isMobile) {
			this.modalEl.addEventListener('touchstart', this.getHandleTouch);
		}
	}

	async onOpen(): Promise<void> {
		if (!this.plugin.trackModal(this)) return;
		clearModalInteractions(this);
		this.cancelPendingCommunityWork();
		this.removeListeners();
		const { plugin, contentEl } = this;
		const { settings } = plugin;
		if (this.searchInit) settings.search = '';
		this.searchInit = true;
		contentEl.empty();
		this.container();
		// The community catalog is not loaded at startup: make sure it is available
		// (local cache only, this never waits on the network) before rendering.
		await plugin.ensureCatalog();
		if (plugin.isUnloading() || !this.containerEl.isConnected) return;
		setGroupTitle(this, GroupsComm, settings.numberOfGroupsComm);
		this.addHeader(this.header);
		await addSearch(this, this.search, 'Search community plugins');
		this.addGroups(this, this.groups);
		if (settings.showHotKeys && !this.app.isMobile) this.setHotKeysdesc();
		await this.addItems(settings.search);
		if (plugin.isUnloading() || !this.containerEl.isConnected) return;
		this.refreshNotesAfterRender();
		if (!isCommunityPluginCatalogLoaded(settings)) {
			// No usable cache: fetch the official registry and refresh once it arrives.
			void plugin
				.exeAfterDelay(plugin.pluginsCommInfo.bind(plugin))
				.then(async (communityInfoUpdated) => {
					if (
						!plugin.isUnloading() &&
						communityInfoUpdated &&
						this.containerEl.isConnected
					) {
						await reOpenModal(this, false, false);
					}
				})
				.catch((error: unknown) => {
					console.error('Failed to refresh community plugins info:', error);
				});
		}
	}

	/** Refresh notes only after rendering the community window, never the installed list. */
	private refreshNotesAfterRender(): void {
		if (this.notesRefreshStarted || !isCommunityPluginCatalogLoaded(this.plugin.settings)) return;
		this.notesRefreshStarted = true;
		const token = this.notesRefreshToken;
		void updateNotes(this.plugin)
			.then(async (changed) => {
				if (!changed || token !== this.notesRefreshToken || this.plugin.isUnloading() || !this.containerEl.isConnected) return;
				await reOpenModal(this, false, false, true);
			})
			.catch((error: unknown) => {
				console.warn('Quick Plugin Switcher could not refresh notes:', error);
			});
	}

	addHeader = (contentEl: HTMLElement): void => {
		const { settings } = this.plugin;
		const commPluginIds = getCommunityPluginIds(settings);
		const { installedIds, enabledIds } = getCommunityPluginState(
			this.app,
			settings
		);
		//dropdown filters
		new DropdownComponent(contentEl)
			.addOptions({
				all: `All(${commPluginIds.length})`,
				enabled: `Enabled(${enabledIds.size})`,
				installed: `Installed(${installedIds.size})`,
				notInstalled: Platform.isMobile
					? 'Not Installed'
					: `Not Installed(${commPluginIds.length - installedIds.size})`,
				byGroup: `By Group`,
				hidden: `Hidden(${getHidden(this, commPluginIds).length})`,
				hasNote: `With Note(${getHasNote(this, commPluginIds).length})`
			})
			.setValue(settings.filtersComm as string)
			.onChange(async (value: keyof typeof CommFilters) => {
				settings.filtersComm = value;
				await reOpenModal(this);
			});

		byGroupDropdowns(this, contentEl);
		getFilters(this, contentEl);
		checkbox(this, contentEl, 'Inv');
	};

	addGroups(modal: CPModal, contentEl: HTMLElement): void {
		const groups = Object.values(GroupsComm);

		for (let i = 1; i < groups.length; i++) {
			const groupKey = groups[i];

			contentEl.createEl(
				'span',
				{
					cls: 'qps-group-span-container'
				},
				(cont) => {
					cont.createEl(
						'span',
						{
							cls: 'qps-circle-title-group'
						},
						(el) => {
							circleCSSModif(this, el, i);
							setTooltip(el, 'Group color on plugin cards.', {
								placement: 'top'
							});
						}
					);

					const span = cont.createEl(
						'span',
						{
							cls: 'qps-groups-name',
							text: `${groupKey}`
						},
						(el) => {
							setTooltip(
								el,
								modal.app.isMobile ? 'Double-tap: rename group.' : "Double-click: rename. H: hide/show this group's plugins.",
								{ placement: 'top' }
							);
							const { plugin } = modal;
							const { settings } = plugin;
							const hidden = settings.groupsComm[i]?.hidden;
							if (hidden) {
								el.style.textDecoration = 'line-through';
								el.style.opacity = '0.6';
							} else {
								el.style.textDecoration = 'none';
							}
						}
					);

					const groupNumberText = cont.createSpan(
						{
							cls: 'shortcut-number',
							text: `${i}:`
						},
						(el) =>
							setTooltip(
								el,
								this.app.isMobile ? `Group ${i}` : `Press ${i} over a plugin to add it to this group.`,
								{ placement: 'top' }
							)
					);
					span.insertBefore(groupNumberText, span.firstChild);
					addMobileGroupOptions(this, cont, i);
				}
			);
		}
		if (!this.app.isMobile) {
			contentEl.createSpan({ text: '> ' });
			contentEl.createSpan({ text: '(h)' });
			contentEl.createSpan(
				{ cls: 'qps-hide-groups-icon', text: '🚫' },
				(el) =>
					setTooltip(el, 'Over a group: hide/show its plugins.', {
						placement: 'top'
					})
			);
			contentEl.createSpan({ text: ' ' });
			contentEl.createSpan(
				{ text: '(🖱️x2)name' },
				(el) =>
					setTooltip(el, 'Double-click a group name: rename.', {
						placement: 'top'
					})
			);
		} else {
			const hints = contentEl.createDiv({ cls: 'qps-mobile-hints' });
			hints.createDiv({ text: 'Dbl-tap plugin card: README' });
		}
	}

	setHotKeysdesc(): void {
		const numberOfGroups = this.plugin.settings.numberOfGroupsComm;
		this.hotkeysDesc.createSpan({}, (el) => {
			el.createSpan(
				{ text: `(1-${numberOfGroups})➕ ` },
				(hint) =>
					setTooltip(
						hint,
						'Over a plugin: add to a group.',
						{ placement: 'top' }
					)
			);
			el.createSpan(
				{ text: '(Del)❌ ' },
				(hint) =>
					setTooltip(
						hint,
						'Over a plugin: remove its group.',
						{ placement: 'top' }
					)
			);
			el.createSpan({ text: '(g)' }, (hint) => {
				setTooltip(hint, 'Over a plugin: open its GitHub.', {
					placement: 'top'
				});
				const gitHubIcon = hint.createSpan({ cls: 'git-hub-icon' });
				setIcon(gitHubIcon, 'github');
			});
			el.createSpan(
				{ text: ' (🖱️x2/ctrl)Readme ' },
				(hint) =>
					setTooltip(
						hint,
						'Open the Readme.',
						{ placement: 'top' }
					)
			);
			el.createSpan(
				{ text: '(n)📝 ' },
				(hint) =>
					setTooltip(hint, 'Over a plugin: plugin notes.', {
						placement: 'top'
					})
			);
			el.createSpan(
				{ text: '(i)🌐 ' },
				(hint) =>
					setTooltip(hint, 'Over a plugin: community page.', {
						placement: 'top'
					})
			);
			el.createSpan(
				{ text: '(t)translate' },
				(hint) =>
					setTooltip(hint, 'Translate the selected text.', {
						placement: 'top'
					})
			);
		});
	}

	async addItems(value: string): Promise<void> {
		this.cancelPendingItemRender();
		const renderToken = this.itemRenderToken;
		this.items.empty();

		const { settings } = this.plugin;
		const { commPlugins, filtersComm } = settings;
		const { installedIds, enabledIds } = getCommunityPluginState(this.app, settings);
		const communityPluginIds = new Set(getCommunityPluginIds(settings));

		let listItems = doSearchCPM(value, commPlugins).filter((id) =>
			communityPluginIds.has(id)
		);
		listItems = cpmModeSort(this, listItems, installedIds, enabledIds);
		sortItemsBy(this, listItems);

		// Match the former item-rendering behavior before dividing results into batches.
		for (const id of listItems) {
			const groupInfo = commPlugins[id].groupCommInfo;
			if (groupInfo?.hidden && groupInfo.groupIndices.length === 0) {
				groupInfo.hidden = false;
			}
		}
		if (filtersComm !== CommFilters.byGroup && filtersComm !== CommFilters.hidden) {
			listItems = listItems.filter(
				(id) => commPlugins[id].groupCommInfo?.hidden !== true
			);
		}

		const batchSize = 50;
		let nextIndex = 0;
		const appendNextBatch = (): void => {
			if (renderToken !== this.itemRenderToken) return;
			const endIndex = Math.min(nextIndex + batchSize, listItems.length);
			for (; nextIndex < endIndex; nextIndex++) {
				if (renderToken !== this.itemRenderToken) return;
				this.renderCommunityItem(
					listItems[nextIndex],
					value,
					commPlugins,
					installedIds,
					enabledIds
				);
			}
		};

		appendNextBatch();
		if (nextIndex >= listItems.length) return;

		const sentinel = this.items.createDiv({ cls: 'qps-community-load-more' });
		sentinel.setAttribute('aria-hidden', 'true');
		const observer = new IntersectionObserver(
			(entries) => {
				if (
					renderToken !== this.itemRenderToken ||
					!entries.some((entry) => entry.isIntersecting)
				) {
					return;
				}
				appendNextBatch();
				if (nextIndex >= listItems.length) {
					observer.disconnect();
					if (this.itemRenderObserver === observer) {
						this.itemRenderObserver = null;
					}
					sentinel.remove();
				} else {
					// Move and re-observe the sentinel to notify again if it remains visible.
					observer.unobserve(sentinel);
					this.items.appendChild(sentinel);
					observer.observe(sentinel);
				}
			},
			{ root: getScrollContainer(this.items) }
		);
		this.itemRenderObserver = observer;
		observer.observe(sentinel);
	}

	/** Safely renders search highlights as text nodes instead of parsing plugin metadata as HTML. */
	private appendHighlightedText(el: HTMLElement, value: string, text: string): void {
		const matches =
			value.trim() === '' ? [] : (prepareSimpleSearch(value)(text)?.matches ?? []);
		if (!matches.length) {
			el.appendChild(document.createTextNode(text));
			return;
		}

		let lastIndex = 0;
		for (const [start, end] of matches) {
			const matchStart = Math.max(lastIndex, Math.min(text.length, start));
			const matchEnd = Math.max(matchStart, Math.min(text.length, end));
			if (matchStart > lastIndex) {
				el.appendChild(document.createTextNode(text.slice(lastIndex, matchStart)));
			}
			if (matchEnd > matchStart) {
				el.createSpan({
					cls: 'highlighted',
					text: text.slice(matchStart, matchEnd)
				});
			}
			lastIndex = matchEnd;
		}
		if (lastIndex < text.length) {
			el.appendChild(document.createTextNode(text.slice(lastIndex)));
		}
	}

	/** Renders one community plugin card for the current incremental batch. */
	private renderCommunityItem(
		item: string,
		value: string,
		commPlugins: Record<string, PluginCommInfo>,
		installedIds: ReadonlySet<string>,
		enabledIds: ReadonlySet<string>
	): void {
		// blocks
		const itemContainer = this.items.createEl('div', {
			cls: 'qps-comm-block'
		});
		itemContainer.setAttribute('data-plugin-id', item);
		if (Platform.isDesktop) {
			itemContainer.addClass('qps-comm-block-desktop');
		}

		itemContainer.createEl(
			'div',
			{
				cls: 'button-container'
			},
			(el) => {
				vertDotsButton(el);
			}
		);

		const notesButtonContainer = itemContainer.createEl(
			'div',
			{
				cls: 'button-container1'
			},
			(el) => {
				notesButton(el);
			}
		);
		// color background
		if (commPlugins[item].hasNote) {
			notesButtonContainer.addClass('notes-button-background');
		}
		// Render community metadata as text nodes; the registry is external input.
		itemContainer.createDiv(
			{ cls: 'qps-community-item-name' },
			(el: HTMLElement) => {
				this.appendHighlightedText(el, value, commPlugins[item].name);
				if (installedIds.has(item)) {
					el.createSpan({ cls: 'installed-span', text: 'installed' });
				}
				if (enabledIds.has(item)) {
					const span = el.createSpan({ cls: 'enabled-span' });
					setIcon(span, 'power');
				}
			}
		);

		// Author
		itemContainer.createDiv(
			{ cls: 'qps-community-item-author' },
			(el: HTMLElement) => {
				el.appendText('by ');
				this.appendHighlightedText(el, value, commPlugins[item].author);
			}
		);

		const pluginInfo = commPlugins[item];
		itemContainer.createDiv(
			{ cls: 'qps-community-item-downloads' },
			(el: HTMLElement) => {
				el.createSpan({ cls: 'downloads-span' }, (el) => {
					const preSpan = el.createSpan();
					const text =
						pluginInfo.downloads > 0
							? formatNumber(pluginInfo.downloads, 1).toString()
							: '0';
					const span = el.createSpan({
						text: text,
						cls: 'downloads-text-span'
					});
					addGroupCircles(this, span, item);
					setIcon(preSpan, 'download-cloud');
				});
			}
		);

		const lastUpdated = pluginInfo.updated > 0 ? new Date(pluginInfo.updated) : null;
		const timeSinceUpdate = lastUpdated ? calculateTimeElapsed(lastUpdated) : '';
		// Updated
		itemContainer.createDiv({
			cls: 'qps-community-item-updated',
			text: lastUpdated ? `Updated ${timeSinceUpdate}` : 'Updated: not available yet'
		});

		// Description
		itemContainer.createDiv(
			{ cls: 'qps-community-item-desc' },
			(el: HTMLElement) => {
				this.appendHighlightedText(el, value, commPlugins[item].description);
			}
		);
	}

	async onClose(): Promise<void> {
		clearModalInteractions(this);
		this.notesRefreshToken++;
		this.notesRefreshStarted = false;
		this.plugin.untrackModal(this);
		this.cancelPendingCommunityWork();
		const { contentEl } = this;
		contentEl.empty();
		this.removeListeners();
		if (this.plugin.isUnloading()) return;
		try {
			await this.plugin.installedUpdate();
		} catch (error: unknown) {
			console.warn('Quick Plugin Switcher could not refresh installed plugins after closing the community window:', error);
			new Notice('Could not refresh the installed plugins list.', 4000);
		}
		if (this.plugin.isUnloading()) return;
		this.plugin.openInstalledModal();
		focusSearchInput(100);
	}
}


/** Sorts by the active sortBy setting, respecting the invertFiltersComm toggle. */
function sortItemsBy(modal: CPModal, listItems: string[]): string[] {
	const { settings } = modal.plugin;
	const { commPlugins } = settings;
	const { sortBy } = settings;
	const releasedOrder = new Map<string, number>();

	if (sortBy === 'Released') {
		settings.plugins.forEach((id, index) => {
			if (!releasedOrder.has(id)) releasedOrder.set(id, index);
		});
	}

	const sortFunctions: { [key: string]: () => string[] } = {
		Downloads: () =>
			listItems.sort((a, b) => {
				return settings.invertFiltersComm
					? commPlugins[a].downloads - commPlugins[b].downloads
					: commPlugins[b].downloads - commPlugins[a].downloads;
			}),
		Updated: () =>
			listItems.sort((a, b) =>
				settings.invertFiltersComm
					? commPlugins[a].updated - commPlugins[b].updated
					: commPlugins[b].updated - commPlugins[a].updated
			),
		Alpha: () =>
			listItems.sort((a, b) =>
				settings.invertFiltersComm
					? commPlugins[b].name.localeCompare(commPlugins[a].name)
					: commPlugins[a].name.localeCompare(commPlugins[b].name)
			),
		Released: () =>
			listItems.sort((a, b) => {
				// "Released" follows the order from community-plugins.json (settings.plugins).
				const indexA = releasedOrder.get(commPlugins[a].id) ?? -1;
				const indexB = releasedOrder.get(commPlugins[b].id) ?? -1;
				return settings.invertFiltersComm ? indexA - indexB : indexB - indexA;
			})
	};

	return (sortFunctions[sortBy] || sortFunctions['Downloads'])();
}

/** Applies the active filter mode (enabled, installed, notInstalled, byGroup, hidden, hasNote). */
function cpmModeSort(
	modal: CPModal,
	listItems: string[],
	installedIds: ReadonlySet<string>,
	enabledIds: ReadonlySet<string>
): string[] {
	const { settings } = modal.plugin;
	const { filtersComm, commPlugins } = settings;

	const sortFunctions: { [key: string]: () => string[] } = {
		[CommFilters.enabled]: () => listItems.filter((item) => enabledIds.has(item)),
		[CommFilters.installed]: () =>
			listItems.filter((item) => installedIds.has(item)),
		[CommFilters.notInstalled]: () =>
			listItems.filter((item) => !installedIds.has(item)),
		[CommFilters.hasNote]: () => {
			return listItems.filter((item) => commPlugins[item].hasNote);
		},
		[CommFilters.byGroup]: () => {
			const groupIndex = getIndexFromSelectedGroup(settings.selectedGroupComm);
			if (groupIndex !== 0) {
				return listItems.filter(
					(i) =>
						commPlugins[i].groupCommInfo?.groupIndices.indexOf(groupIndex) !==
						-1
				);
			}
			return listItems;
		},
		[CommFilters.hidden]: () =>
			listItems.filter((item) => commPlugins[item].groupCommInfo.hidden === true),
		[CommFilters.all]: () => listItems
	};

	return (sortFunctions[filtersComm] || sortFunctions[CommFilters.all])();
}

const handleKeyDown = async (event: KeyboardEvent, modal: CPModal): Promise<void> => {
	const elementFromPoint = getElementFromMousePosition(modal);
	const targetBlock = elementFromPoint?.closest('.qps-comm-block') as HTMLElement;

	const targetGroupIcon = elementFromPoint?.closest(
		'.qps-circle-title-group'
	) as HTMLElement;
	const targetGroup = elementFromPoint?.closest('.qps-groups-name') as HTMLElement;

	if (targetBlock) {
		(
			document.querySelector('.qps-search-component input') as HTMLInputElement
		)?.blur(); // Ensure key handlers act on item shortcuts, not the search input.
		modal.searchTyping = false;
		const matchingItem = findMatchingItem(modal, targetBlock);
		if (matchingItem) {
			event.preventDefault();
			await handleHotkeysCPM(modal, event, matchingItem as PluginCommInfo);
		}
	} else if ((targetGroupIcon || targetGroup) && event.key === 'h') {
		modal.searchTyping = false;
		await toggleVisibility(modal, targetGroupIcon, targetGroup);
	} else {
		modal.searchTyping = true;
	}
};

/**
 * Handles keyboard shortcuts over a community plugin block:
 * number keys add to group, Delete removes, g/n/i/t open GitHub/note/community page/translate,
 * ctrl/meta opens the README modal.
 */
const handleHotkeysCPM = async (
	modal: CPModal,
	evt: KeyboardEvent,
	pluginItem: PluginCommInfo
): Promise<void> => {
	if (modal.pressed) {
		// with press delay...
		return;
	}
	pressDelay(modal);
	const { plugin } = modal;
	const { settings } = plugin;
	const { groupsComm, commPlugins } = settings;
	const numberOfGroups = settings.numberOfGroupsComm;

	const KeyToSettingsMap: KeyToSettingsMapType = {
		g: async () => await openGitHubRepo(evt, modal, pluginItem),
		n: async () => await handleNote(evt, modal, pluginItem),
		i: () => openCommunityPage(pluginItem.id),
		t: async () => {
			const selectedContent = getSelectedContent();
			if (selectedContent) await translation(modal.app, modal.plugin, selectedContent);
		}
	};

	const keyPressed = evt.key;
	const groupIndices = pluginItem.groupCommInfo.groupIndices;
	if (
		await tryAddGroupHotkey(
			keyPressed,
			groupIndices,
			numberOfGroups,
			false,
			async (groupIndex) => {
				if (groupsComm[groupIndex]?.hidden) {
					commPlugins[pluginItem.id].groupCommInfo.hidden = true;
				}
				await reOpenModal(modal);
			}
		)
	) {
		return;
	} else if (keyPressed in KeyToSettingsMap) {
		void Promise.resolve(KeyToSettingsMap[keyPressed]()).catch((error: unknown) => {
			console.warn('Quick Plugin Switcher could not run this shortcut:', error);
		});
	} else if (evt.metaKey || evt.ctrlKey) {
		new ReadMeModal(plugin.app, modal, pluginItem).open();
	} else if (keyPressed === 'Delete') {
		if (groupIndices.length === 1) {
			await rmvGroupFromPlugin(modal, pluginItem, groupIndices[0]);
		} else if (groupIndices.length > 1) {
			showRemoveGroupsMenu(
				modal,
				groupIndices,
				async () => {
					await rmvAllGroupsFromPlugin(modal, pluginItem);
				},
				async (groupIndex) => {
					await rmvGroupFromPlugin(modal, pluginItem, groupIndex);
				}
			);
		}
	}
};

const addGroupCircles = (modal: CPModal, el: HTMLElement, item: string): void => {
	const { settings } = modal.plugin;
	const { commPlugins } = settings;
	const indices = [...commPlugins[item].groupCommInfo.groupIndices].sort(
		(left, right) => left - right
	);
	if (!indices.length) return;

	const insertElements = (parts: number[]): void => {
		const indicator = createCircleItem(parts);
		const groupNames = parts.map(
			(index) =>
				settings.groupsComm[index]?.name ||
					GroupsComm[`Group${index}`] ||
					`Group ${index}`
		);
		setTooltip(indicator, `Group: ${groupNames.join(', ')}.`, {
			placement: 'top'
		});
		el.insertAdjacentElement('afterend', indicator);
	};

	if (indices.length < 3) {
		insertElements(indices);
	} else if (indices.length < 5) {
		insertElements(indices.slice(0, 2));
		insertElements(indices.slice(2));
	} else {
		insertElements(indices.slice(0, 2));
		insertElements(indices.slice(2, 4));
		insertElements(indices.slice(4));
	}
};
