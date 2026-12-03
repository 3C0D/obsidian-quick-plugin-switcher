import { isPluginPlatformMismatch } from './platform_policy.ts';
import type { App } from 'obsidian';
import {
	DropdownComponent,
	Modal,
	Platform,
	ToggleComponent,
	setIcon,
	setTooltip
} from 'obsidian';
import { removeItem } from './utils.ts';
import type QuickPluginSwitcher from './main.ts';
import { handleContextMenu } from './context_menus.ts';
import {
	itemToggleClass,
	itemTextComponent,
	openCommunityPage,
	openGitHubRepo,
	searchDivButtons,
	addSearch,
	handleDblClick,
	findMatchingItem,
	doSearchQPS,
	hideOnCLick,
	checkbox,
	vertDotsButton,
	handleClick,
	handleTouchStart
} from './modal_components.ts';
import {
	delayedReEnable,
	openDirectoryInFileManager,
	pressDelay,
	togglePlugin,
	temporarySwitchPlugin,
	clearTemporarySwitch,
	reOpenModal,
	openPluginSettings,
	showHotkeysFor,
	getElementFromMousePosition,
	modeSort,
	getHidden,
	isCommunityPluginCatalogLoaded,
	isUnofficialPlugin
} from './modal_utils.ts';
import { DescriptionModal } from './secondary_modals.ts';
import { Filters, Groups, TargetPlatform } from './types/variables.ts';
import {
	setGroupTitle,
	byGroupDropdowns,
	getEmojiForGroup,
	createCircleItem,
	addMobileGroupOptions,
	rmvAllGroupsFromPlugin,
	groupIsEmpty,
	groupNbFromEmoticon,
	getPluginsInGroup,
	groupNbFromGrpName,
	tryAddGroupHotkey,
	showRemoveGroupsMenu
} from './groups.ts';
import type { CPModal } from './community-plugins_modal.ts';
import type { KeyToSettingsMapType } from './types/global.ts';
import {
	getEffectivePluginEnabled,
	getTemporarySwitchState
} from './temporary_switch.ts';

/** Main modal for QPS — lists all installed plugins with toggle, group, and filter controls. */
export class QPSModal extends Modal {
	readonly modalKind = 'installed' as const;
	header: HTMLElement;
	items: HTMLElement;
	search: HTMLElement;
	groups: HTMLElement;
	hotkeysDesc: HTMLElement;
	searchTyping = true;
	isDblClick = false;
	mousePosition: { x: number; y: number };
	pressed = false;
	searchInit = true;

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

	/** Creates the DOM structure and attaches all event listeners. */
	container(): void {
		const { contentEl } = this;
		this.modalEl.addClass('qps-modal');
		this.header = contentEl.createEl('div', {
			cls: 'qps-header'
		});
		this.search = contentEl.createEl('div', { cls: 'qps-search' });
		this.groups = contentEl.createEl('div', { cls: 'qps-groups' });
		this.hotkeysDesc = contentEl.createEl('p', { cls: 'qps-hk-desc' });
		this.items = contentEl.createEl('div', { cls: 'qps-items' });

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
		this.removeListeners();
		const { plugin, contentEl } = this;
		const { settings } = plugin;
		if (this.searchInit) settings.search = '';
		this.searchInit = true;
		contentEl.empty();
		this.container();
		setGroupTitle(this, Groups, settings.numberOfGroups);
		this.addHeader(this.header);
		await addSearch(this, this.search, 'Search plugins');
		checkbox(this, this.search, 'Author');
		searchDivButtons(this, this.search);
		this.addGroups(this.groups);
		if (settings.showHotKeys && !this.app.isMobile) this.setHotKeysdesc();
		await this.addItems(settings.search);
	}

	addHeader = (contentEl: HTMLElement): void => {
		const { plugin } = this;
		const { settings } = plugin;
		new DropdownComponent(contentEl)
			.addOptions({
				all: `All(${plugin.lengthAll})`,
				enabled: `Enabled(${plugin.lengthEnabled})`,
				disabled: `Disabled(${plugin.lengthDisabled})`,
				enabledFirst: 'Enabled First',
				official: 'Official Plugins',
				unofficial: 'Unofficial Plugins',
				desktopOnly: 'Desktop only',
				notDesktopOnly: 'Not desktop only',
				byGroup: `By Group`,
				hidden: `Hidden(${getHidden(this, Object.keys(settings.installed)).length})`
			})
			.setValue(settings.filters)
			.onChange(async (value) => {
				settings.filters = value as keyof typeof Filters;
				await reOpenModal(this);
			});

		byGroupDropdowns(this, contentEl);
	};

	addGroups(contentEl: HTMLElement): void {
		const groups = Object.values(Groups);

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
							setTooltip(
								el,
								this.app.isMobile
									? 'Group color. Double-tap: shared startup delay.'
									: 'Group color. Double-click: shared startup delay.',
								{ placement: 'top' }
							);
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
								this.app.isMobile ? 'Double-tap: rename group.' : "Double-click: rename. H: hide/show this group's plugins.",
								{ placement: 'top' }
							);
							const { plugin } = this;
							const { settings } = plugin;
							const hidden = settings.groups[i]?.hidden;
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
			hints.createDiv({ text: 'Dbl-tap plugin name: delay' });
		}
	}

	setHotKeysdesc(): void {
		const numberOfGroups = this.plugin.settings.numberOfGroups;
		this.hotkeysDesc.createSpan({ cls: 'qps-desktop-only-hint' }, (el) => {
			el.createSpan({ text: 'ᴰ =' });
			el.createSpan({ cls: 'qps-desktop-only-icon', attr: { 'aria-hidden': 'true' } }, (icon) => setIcon(icon, 'monitor'));
			el.createSpan({ text: 'only' });
			el.setAttribute('aria-label', 'Desktop only (ᴰ)');
			setTooltip(el, 'ᴰ marks desktop-only plugins.', { placement: 'top' });
		});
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
			el.createSpan(
				{ text: '(f)📁 ' },
				(hint) =>
					setTooltip(hint, 'Over a plugin: open its folder.', {
						placement: 'top'
					})
			);
			el.createSpan({ text: '(g)' }, (hint) => {
				setTooltip(hint, 'Over a plugin: open its GitHub.', {
					placement: 'top'
				});
				const gitHubIcon = hint.createSpan({ cls: 'git-hub-icon' });
				setIcon(gitHubIcon, 'github');
			});
			el.createSpan(
				{ text: ' (ctrl)🚩 ' },
				(hint) =>
					setTooltip(
						hint,
						'Over a plugin name: quick info.',
						{ placement: 'top' }
					)
			);
			el.createSpan(
				{ text: '(i)🌐 ' },
				(hint) =>
					setTooltip(hint, 'Over a plugin: community page.', {
						placement: 'top'
					})
			);
			el.createSpan(
				{ text: '(s)⚙️ ' },
				(hint) =>
					setTooltip(hint, 'Over a plugin: its settings.', {
						placement: 'top'
					})
			);
			el.createSpan(
				{ text: '(h)⌨️ ' },
				(hint) =>
					setTooltip(hint, 'Over a plugin: its hotkeys.', {
						placement: 'top'
					})
			);
			el.createSpan(
				{
					cls: 'qps-hk-desc-last-part',
					text: '(🖱️x2)delay'
				},
				(hint) =>
					setTooltip(
						hint,
						'Double-click a plugin name: startup delay. 0 or empty cancels.',
						{ placement: 'top' }
					)
			);
		});
	}

	async addItems(value: string): Promise<void> {
		const { plugin } = this;
		const { settings } = plugin;
		const { installed, filters } = settings;
		const catalogLoaded = isCommunityPluginCatalogLoaded(settings);

		let listItems = doSearchQPS(this, value, installed);
		listItems = modeSort(this, plugin, listItems);

		const itemsToShow = listItems.filter((id) => {
			if (Platform.isMobile && installed[id].isDesktopOnly) return false;
			if (
				filters !== Filters.byGroup &&
				installed[id].groupInfo.hidden &&
				filters !== Filters.hidden
			) {
				return false;
			}
			if (filters === Filters.official || filters === Filters.unofficial) {
				if (!catalogLoaded) return false;
				const unofficial = isUnofficialPlugin(this.app, installed[id], settings);
				if (
					(filters === Filters.official && unofficial) ||
					(filters === Filters.unofficial && !unofficial)
				) {
					return false;
				}
			}
			const enabled = !isPluginPlatformMismatch(installed[id], Platform.isMobile) && getEffectivePluginEnabled(plugin, installed[id]);
			if (filters === Filters.enabled && !enabled) {
				return false;
			}
			if (filters === Filters.disabled && enabled) {
				return false;
			}
			return true;
		});

		itemsToShow.forEach((id) => {
			const itemContainer = this.items.createEl('div', { cls: 'qps-item-line' });
			itemTogglePluginButton(this, installed[id], itemContainer);
			const input = itemTextComponent(installed[id], itemContainer);
			itemContainer.setAttribute('data-plugin-id', id);
			itemToggleClass(this, installed[id], itemContainer);
			addGroupCircles(this, input, installed[id]);

			if (this.app.isMobile) {
				itemContainer.addClass('qps-item-line-mobile');
				itemContainer.createEl('div', { cls: 'button-container' }, (el) =>
					vertDotsButton(el)
				);
			}
		});
	}

	/** Sets the delay for a plugin and re-enables it so the delay takes effect immediately. */
	addDelay = async (id: string, input: HTMLInputElement): Promise<void> => {
		await this.updateDelay(id, input.value);
	};

	removeDelay = async (id: string): Promise<void> => {
		await this.updateDelay(id, '');
	};

	private updateDelay = async (id: string, value: string): Promise<void> => {
		const { plugin } = this;
		const { settings } = plugin;
		const { installed } = settings;
		const pluginItem = installed[id];
		const wasDelayed = pluginItem.delayed;
		pluginItem.time = Math.max(0, Number.parseInt(value, 10) || 0);
		pluginItem.delayed = pluginItem.time > 0;

		if (
			wasDelayed &&
			!pluginItem.delayed &&
			pluginItem.enabled &&
			pluginItem.target !== TargetPlatform.Desktop &&
			pluginItem.target !== TargetPlatform.Mobile
		) {
			await this.app.plugins.enablePluginAndSave(id);
		}
		if (pluginItem.delayed && pluginItem.enabled) {
			await delayedReEnable(this, id);
		}
		await reOpenModal(this);
	};

	onClose(): void {
		this.plugin.untrackModal(this);
		const { contentEl } = this;
		contentEl.empty();
		this.removeListeners();
	}
}

/** Sets the colored circle background and shows the delay time if any. */
export function circleCSSModif(
	modal: QPSModal | CPModal,
	el: HTMLSpanElement,
	groupIndex: number
): void {
	const { color } = getEmojiForGroup(groupIndex);
	el.style.backgroundColor = color;
	if (modal.modalKind === 'installed') {
		const { settings } = modal.plugin;
		el.textContent = (
			settings.groups[groupIndex]?.time ? settings.groups[groupIndex].time : ''
		).toString();
	}
}

/**
 * Renders the enable/disable toggle for a plugin item.
 * Disabled for QPS itself, desktop-only plugins on mobile, and platform-mismatched plugins.
 */
const itemTogglePluginButton = (
	modal: QPSModal,
	pluginItem: PluginInstalled,
	itemContainer: HTMLDivElement
): void => {
	const platformOff = isPluginPlatformMismatch(pluginItem, Platform.isMobile);
	const desktopOnlyOff = platformOff;
	const disable =
		(pluginItem.id === 'quick-plugin-switcher' || desktopOnlyOff || platformOff) ??
		false;
	const temporaryState = getTemporarySwitchState(modal.plugin, pluginItem.id);
	const enabled = desktopOnlyOff
		? false
		: getEffectivePluginEnabled(modal.plugin, pluginItem);
	itemContainer.toggleClass('qps-temporary-switch', temporaryState !== undefined);
	const toggle = new ToggleComponent(itemContainer)
		.setTooltip(
			temporaryState === undefined
				? (modal.app.isMobile ? 'Enable/disable. Temporary actions are in ⋮.' : 'Enable/disable. Ctrl+click: temporary.')
				: `Temporary ${enabled ? 'enabled' : 'disabled'}. Saved: ${pluginItem.enabled ? 'enabled' : 'disabled'}. ${modal.app.isMobile ? 'Restore in ⋮.' : 'Del: restore.'}`
		)
		.setValue(enabled)
		.setDisabled(disable)
		.onChange(async () => {
			await togglePlugin(modal, pluginItem); // searchInit = ? → in reOpenModal...
		});
	// Capture before ToggleComponent's click handler to avoid a saved toggle as well.
	toggle.toggleEl.addEventListener('click', (event: MouseEvent) => {
		if (!event.ctrlKey) return;
		event.preventDefault();
		event.stopImmediatePropagation();
		if (!disable) {
			void temporarySwitchPlugin(
				modal, pluginItem, !getEffectivePluginEnabled(modal.plugin, pluginItem)
			);
		}
	}, { capture: true });
};

/**
 * Renders colored group indicator circles next to the plugin name.
 * Up to 2 groups = 1 circle, 3-4 = 2 circles, 5-6 = 3 circles.
 * Markers are anchored at the far right of the plugin label.
 */
const addGroupCircles = (
	modal: QPSModal,
	input: HTMLElement,
	item: PluginInstalled
): void => {
	const indices = [...item.groupInfo.groupIndices].sort((left, right) => left - right);
	if (!indices.length) return;

	const label = input.closest('.qps-plugin-label');
	if (!label) return;

	const indicators = document.createElement('div');
	indicators.className = 'qps-plugin-groups';
	label.appendChild(indicators);

	const addIndicator = (parts: number[]): void => {
		const indicator = createCircleItem(parts);

		const groupNames = parts.map(
			(index) =>
				modal.plugin.settings.groups[index]?.name ||
					Groups[`Group${index}`] ||
					`Group ${index}`
		);
		setTooltip(indicator, `Group: ${groupNames.join(', ')}.`, {
			placement: 'top'
		});
		indicators.appendChild(indicator);
	};

	if (indices.length < 3) {
		addIndicator(indices);
	} else if (indices.length < 5) {
		addIndicator(indices.slice(0, 2));
		addIndicator(indices.slice(2));
	} else {
		addIndicator(indices.slice(0, 2));
		addIndicator(indices.slice(2, 4));
		addIndicator(indices.slice(4));
	}
};

async function handleKeyDown(event: KeyboardEvent, modal: QPSModal): Promise<void> {
	const elementFromPoint = getElementFromMousePosition(modal);
	const pluginItemBlock = elementFromPoint?.closest('.qps-item-line') as HTMLDivElement;

	// Delete is scoped to the switch; over the name it retains its group action.
	if (pluginItemBlock && elementFromPoint?.closest('.checkbox-container') && event.key === 'Delete') {
		event.preventDefault();
		event.stopPropagation();
		const item = findMatchingItem(modal, pluginItemBlock) as PluginInstalled | undefined;
		if (item && !event.repeat && !modal.isDblClick) await clearTemporarySwitch(modal, item);
		return;
	}
	// Ctrl/Cmd over the plugin name input opens short info without conflicting with Ctrl+click on the switch.
	if (
		pluginItemBlock &&
		elementFromPoint?.closest('.qps-plugin-name') &&
		(event.key === 'Control' || event.key === 'Meta')
	) {
		const item = findMatchingItem(modal, pluginItemBlock) as PluginInstalled | undefined;
		if (item && !event.repeat && !modal.isDblClick) {
			new DescriptionModal(modal.plugin.app, modal.plugin, item).open();
		}
		return;
	}
	// Modifiers do not trigger other hover hotkeys.
	if (event.ctrlKey || event.metaKey || event.key === 'Control' || event.key === 'Meta') return;

	const targetGroupIcon = elementFromPoint?.closest(
		'.qps-circle-title-group'
	) as HTMLElement;
	const targetGroup = elementFromPoint?.closest('.qps-groups-name') as HTMLElement;

	if (pluginItemBlock) {
		(
			document.querySelector('.qps-search-component input') as HTMLInputElement
		)?.blur(); // for a reason not working in a function
		modal.searchTyping = false; // useless after blur but it's a security
		const matchingItem = findMatchingItem(modal, pluginItemBlock);
		if (matchingItem) {
			await handleHotkeysQPS(modal, event, matchingItem as PluginInstalled);
		}
	} else if ((targetGroupIcon || targetGroup) && event.key === 'h') {
		(
			document.querySelector('.qps-search-component input') as HTMLInputElement
		)?.blur();
		modal.searchTyping = false;
		await toggleVisibility(modal, targetGroupIcon, targetGroup);
	} else {
		modal.searchTyping = true;
	}
}

/** Toggles visibility of a group via keyboard shortcut (h) or group icon/name target. */
export const toggleVisibility = async (
	modal: QPSModal | CPModal,
	targetGroupIcon: HTMLElement,
	targetGroup: HTMLElement
): Promise<void> => {
	let groupNumber: number;
	if (targetGroupIcon) {
		groupNumber = groupNbFromEmoticon(targetGroupIcon);
	} else {
		const groupName = targetGroup?.textContent;
		groupNumber = groupNbFromGrpName(groupName!);
	}
	const inGroup = getPluginsInGroup(modal, groupNumber);
	await hideOnCLick(modal, groupNumber, inGroup);
};

/**
 * Handles keyboard shortcuts over a plugin item:
 * number keys add to group, Delete removes, c/f/g/s/h open community/folder/GitHub/settings/hotkeys,
 * i opens the description modal; Ctrl+click is handled by the switch itself.
 */
const handleHotkeysQPS = async (
	modal: QPSModal,
	evt: KeyboardEvent,
	pluginItem: PluginInstalled
): Promise<void> => {
	const { plugin } = modal;
	const { settings } = plugin;
	const { groups, installed } = settings;
	const numberOfGroups = settings.numberOfGroups;

	const KeyToSettingsMap: KeyToSettingsMapType = {
		i: async () => {
			await plugin.ensureCatalog();
			if (Object.hasOwn(settings.commPlugins, pluginItem.id)) {
				openCommunityPage(pluginItem.id);
			}
		},
		g: async () => await openGitHubRepo(evt, modal, pluginItem),
		s: async () => await openPluginSettings(modal, pluginItem),
		h: async () => await showHotkeysFor(modal, pluginItem)
	};
	if (Platform.isDesktopApp)
		KeyToSettingsMap['f'] = async () =>
			await openDirectoryInFileManager(modal, pluginItem);

	const keyPressed = evt.key;
	if (!pluginItem.groupInfo) {
		pluginItem.groupInfo = {
			groupIndices: [],
			groupWasEnabled: false,
			hidden: false
		};
		await reOpenModal(modal);
	}
	if (modal.pressed) {
		return;
	}
	pressDelay(modal);

	if (modal.isDblClick) return;
	const isSelfPlugin = pluginItem.id === 'quick-plugin-switcher';
	const groupIndices = pluginItem.groupInfo.groupIndices;
	if (
		await tryAddGroupHotkey(
			keyPressed,
			groupIndices,
			numberOfGroups,
			isSelfPlugin,
			async (groupIndex) => {
				if (groups[groupIndex]?.hidden) {
					installed[pluginItem.id].groupInfo.hidden = true;
				}
				await reOpenModal(modal);
			}
		)
	) {
		return;
	} else if (keyPressed in KeyToSettingsMap) {
		KeyToSettingsMap[keyPressed]();
	} else if (keyPressed === 'Delete' && !isSelfPlugin) {
		if (!groupIndices.length) return;
		if (groupIndices.length === 1) {
			const groupIndex = groupIndices[0];
			pluginItem.groupInfo.groupIndices = [];
			if (groupIsEmpty(groupIndex, modal)) {
				settings.selectedGroup = 'SelectGroup';
			}
			await reOpenModal(modal);
		} else {
			showRemoveGroupsMenu(
				modal,
				groupIndices,
				async () => {
					await rmvAllGroupsFromPlugin(modal, pluginItem);
				},
				async (groupIndex) => {
					pluginItem.groupInfo.groupIndices = removeItem(
						pluginItem.groupInfo.groupIndices,
						groupIndex
					);
					await reOpenModal(modal);
				}
			);
		}
	}
};
