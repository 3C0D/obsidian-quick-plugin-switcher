import type { App, TFile } from 'obsidian';
import {
	DropdownComponent,
	Modal,
	Notice,
	Platform,
	type PluginManifest,
	normalizePath,
	prepareSimpleSearch,
	requestUrl,
	setIcon,
	setTooltip
} from 'obsidian';
import type QuickPluginSwitcher from './main.ts';
import {
	calculateTimeElapsed,
	formatNumber,
	getSelectedContent,
	removeItem
} from './utils.ts';
import {
	pressDelay,
	getInstalled,
	getOfficialCommunityPluginIds,
	isCommunityPluginCatalogLoaded,
	isDevelopmentFolder,
	isOfficialCommunityPlugin,
	isPluginManifest,
	reOpenModal,
	getElementFromMousePosition,
	getHidden,
	focusSearchInput,
	getHasNote,
	normalizeGitHubRepository,
	extractGitHubOwner,
	extractGitHubUsernameCandidate,
	rankGitHubRepositoryCandidates,
	type GitHubRepositoryCandidate
} from './modal_utils.ts';
import {
	addSearch,
	checkbox,
	doSearchCPM,
	findMatchingItem,
	getFilters,
	handleClick,
	handleContextMenu,
	handleDblClick,
	handleTouchStart,
	notesButton,
	openGitHubRepo,
	searchCommDivButton,
	openCommunityPage,
	vertDotsButton
} from './modal_components.ts';
import { ReadMeModal, SeeNoteModal } from './secondary_modals.ts';
import type { QPSModal } from './main_modal.ts';
import { circleCSSModif, toggleVisibility } from './main_modal.ts';
import { CommFilters, GroupsComm } from './types/variables.ts';
import {
	setGroupTitle,
	byGroupDropdowns,
	getCirclesItem,
	installAllPluginsInGroup,
	getIndexFromSelectedGroup,
	rmvAllGroupsFromPlugin,
	tryAddGroupHotkey,
	showRemoveGroupsMenu
} from './groups.ts';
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
	isDblClick = false;
	pressed = false;
	mousePosition: { x: number; y: number };
	searchInit = true;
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
		if (Platform.isDesktop) {
			this.modalEl.removeEventListener('dblclick', this.getHandleDblClick);
			this.modalEl.removeEventListener('click', this.getHandleClick);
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
		if (Platform.isDesktop) {
			this.modalEl.addEventListener('dblclick', this.getHandleDblClick);
			this.modalEl.addEventListener('click', this.getHandleClick);
		}
		if (Platform.isMobile) {
			this.modalEl.addEventListener('touchstart', this.getHandleTouch);
		}
	}

	async onOpen(): Promise<void> {
		this.plugin.trackModal(this);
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
		if (plugin.isUnloading()) return;
		setGroupTitle(this, GroupsComm, settings.numberOfGroupsComm);
		this.addHeader(this.header);
		await addSearch(this, this.search, 'Search community plugins');
		if (Platform.isDesktopApp) {
			searchCommDivButton(this, this.search);
		}
		this.addGroups(this, this.groups);
		if (settings.showHotKeys && !this.app.isMobile) this.setHotKeysdesc();
		await this.addItems(settings.search);
		if (plugin.isUnloading() || !this.containerEl.isConnected) return;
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
								`${modal.app.isMobile ? 'Double-tap' : 'Double-click'}: rename. H: hide/show this group's plugins.`,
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
								`Press ${i} over a plugin to add it to this group.`,
								{ placement: 'top' }
							)
					);
					span.insertBefore(groupNumberText, span.firstChild);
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
			contentEl.createSpan(
				{ text: '(🖱️x2)name ' },
				(el) =>
					setTooltip(el, 'Double-tap a group name: rename.', {
						placement: 'top'
					})
			);
			contentEl.createSpan(
				{ text: '(🖱️...)context-menu' },
				(el) =>
					setTooltip(
						el,
						'Long-press: group options.',
						{ placement: 'top' }
					)
			);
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
				{ text: '(0/Del)❌ ' },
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
		if (filtersComm === CommFilters.all) {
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
		this.plugin.untrackModal(this);
		this.cancelPendingCommunityWork();
		const { contentEl } = this;
		contentEl.empty();
		this.removeListeners();
		if (this.plugin.isUnloading()) return;
		await this.plugin.installedUpdate();
		if (this.plugin.isUnloading()) return;
		this.plugin.openInstalledModal();
		focusSearchInput(100);
	}
}

/** Finds the nearest vertically scrollable ancestor for modal-bound observers. */
function getScrollContainer(element: HTMLElement): HTMLElement | null {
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

export type GitHubRequestResult<T> =
	| { kind: 'success'; data: T }
	| {
			kind: 'http-error';
			status: number;
			rateLimited?: boolean;
			rateLimitReset?: number;
	  }
	| { kind: 'network-error'; error: unknown }
	| { kind: 'invalid-json'; error: unknown };

export type PluginManifestFetchResult =
	| GitHubRequestResult<PluginManifest>
	| { kind: 'missing-repository' }
	| { kind: 'invalid-manifest' };

export type ReleaseCheckResult =
	| GitHubRequestResult<boolean>
	| { kind: 'missing-repository' };

export interface GitHubPluginReleaseAsset {
	name: string;
	browserDownloadUrl: string;
	size?: number;
}

export interface GitHubPluginRelease {
	repository: string;
	tagName: string;
	manifest: PluginManifest;
	assets: GitHubPluginReleaseAsset[];
}

export type PluginReleaseResult =
	| GitHubRequestResult<GitHubPluginRelease>
	| { kind: 'missing-repository' }
	| { kind: 'no-release' }
	| { kind: 'invalid-release' }
	| { kind: 'invalid-manifest' };

type GitHubResponseResult =
	| { kind: 'response'; response: Awaited<ReturnType<typeof requestUrl>> }
	| { kind: 'network-error'; error: unknown };

async function requestGitHubResponse(url: string): Promise<GitHubResponseResult> {
	try {
		const response = await requestUrl({ url, throw: false });
		return { kind: 'response', response };
	} catch (error) {
		return { kind: 'network-error', error };
	}
}

function getResponseHeader(
	headers: Record<string, string> | undefined,
	name: string
): string | undefined {
	if (!headers) return undefined;
	const target = name.toLowerCase();
	for (const [key, value] of Object.entries(headers)) {
		if (key.toLowerCase() === target) return value;
	}
	return undefined;
}

function buildGitHubHttpError(
	response: Awaited<ReturnType<typeof requestUrl>>
): Extract<GitHubRequestResult<never>, { kind: 'http-error' }> {
	const status = response.status;
	let rateLimited = status === 429;
	let rateLimitReset: number | undefined;

	if (status === 403 || status === 429) {
		const remaining = getResponseHeader(response.headers, 'x-ratelimit-remaining');
		const resetHeader = getResponseHeader(response.headers, 'x-ratelimit-reset');
		const retryAfterHeader = getResponseHeader(response.headers, 'retry-after');

		if (remaining?.trim() === '0' || retryAfterHeader !== undefined) {
			rateLimited = true;
		} else if (status === 403) {
			try {
				if (typeof response.text === 'string' && /rate limit/i.test(response.text)) {
					rateLimited = true;
				}
			} catch {
				// Binary responses may not decode as text.
			}
		}

		const resetSeconds = resetHeader ? Number(resetHeader) : NaN;
		if (Number.isFinite(resetSeconds) && resetSeconds > 0) {
			rateLimitReset = resetSeconds * 1000;
		} else {
			const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
			if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0) {
				rateLimitReset = Date.now() + retryAfterSeconds * 1000;
			}
		}
	}

	return {
		kind: 'http-error',
		status,
		...(rateLimited ? { rateLimited: true } : {}),
		...(rateLimitReset !== undefined ? { rateLimitReset } : {})
	};
}

/** Fetches JSON while preserving HTTP, transport, and parse failures separately. */
export async function fetchGitHubJson(url: string): Promise<GitHubRequestResult<unknown>> {
	const result = await requestGitHubResponse(url);
	if (result.kind === 'network-error') return result;
	if (result.response.status !== 200) {
		return buildGitHubHttpError(result.response);
	}
	try {
		return { kind: 'success', data: result.response.json };
	} catch (error) {
		return { kind: 'invalid-json', error };
	}
}

/** Fetches a binary release asset while preserving HTTP and transport failures. */
export async function fetchGitHubBinary(
	url: string
): Promise<GitHubRequestResult<ArrayBuffer>> {
	const result = await requestGitHubResponse(url);
	if (result.kind === 'network-error') return result;
	if (result.response.status !== 200) {
		return buildGitHubHttpError(result.response);
	}
	return { kind: 'success', data: result.response.arrayBuffer };
}

/** Generic fetch wrapper — returns parsed JSON or null on error. */
export async function fetchData(url: string, message?: string): Promise<unknown> {
	const result = await fetchGitHubJson(url);
	if (result.kind === 'success') return result.data;
	const context = message ?? `Error fetching data from ${url}:`;
	console.warn(
		context,
		result.kind === 'http-error' ? `HTTP ${result.status}` : result
	);
	return null;
}

/** Formats the retry hint for a GitHub rate-limit notice. */
export function formatGitHubRateLimitRetry(rateLimitReset?: number): string {
	if (rateLimitReset !== undefined && Number.isFinite(rateLimitReset)) {
		const remainingMs = rateLimitReset - Date.now();
		if (remainingMs > 0) {
			const remainingMinutes = Math.max(1, Math.ceil(remainingMs / 60000));
			const resetTime = new Date(rateLimitReset).toLocaleTimeString([], {
				hour: '2-digit',
				minute: '2-digit'
			});
			return `Try again in ~${remainingMinutes} min (at ${resetTime}).`;
		}
	}
	return 'Try again later.';
}

/** Describes a preserved GitHub request failure for a user-facing notice. */
export function formatGitHubRequestFailure(
	result: GitHubRequestResult<unknown>,
	context: string
): string {
	switch (result.kind) {
		case 'success':
			return context;
		case 'http-error':
			if (result.rateLimited || result.status === 429) {
				return `${context} GitHub rate limit reached (HTTP ${result.status}). ${formatGitHubRateLimitRetry(result.rateLimitReset)}`;
			}
			if (result.status === 403) {
				return `${context} (HTTP 403 — GitHub rate limit may have been reached). ${formatGitHubRateLimitRetry(result.rateLimitReset)}`;
			}
			return `${context} (HTTP ${result.status}).`;
		case 'network-error':
			return `${context} A network error occurred; check your connection and try again.`;
		case 'invalid-json':
			return `${context} GitHub returned invalid JSON.`;
	}
}

/** Describes a missing or invalid manifest separately from a request failure. */
export function formatManifestFetchFailure(
	result: PluginManifestFetchResult,
	pluginId: string
): string {
	if (result.kind === 'missing-repository') {
		return `No GitHub repository is configured for ${pluginId}.`;
	}
	if (result.kind === 'invalid-manifest') {
		return `No valid Obsidian manifest was found for ${pluginId}.`;
	}
	return formatGitHubRequestFailure(result, `Could not fetch the manifest for ${pluginId}.`);
}

export function formatPluginReleaseFailure(
	result: PluginReleaseResult,
	pluginId: string
): string {
	switch (result.kind) {
		case 'success':
			return '';
		case 'missing-repository':
			return `No GitHub repository is configured for ${pluginId}.`;
		case 'no-release':
			return `No published stable GitHub release was found for ${pluginId}.`;
		case 'invalid-release':
			return `Could not read the latest GitHub release for ${pluginId}.`;
		case 'invalid-manifest':
			return `The latest GitHub release for ${pluginId} has no valid manifest.json.`;
		default:
			return formatGitHubRequestFailure(
				result,
				`Could not fetch the latest GitHub release for ${pluginId}.`
			);
	}
}

/**
 * Tries README.md, readme.md, README.org then readme.org from raw.githubusercontent.com — the same host as the
 * update checks, which has no GitHub API hourly quota (60 requests/hour without a token).
 * Returns the markdown text or null.
 */
export async function getReadMe(item: PluginCommInfo): Promise<string | null> {
	const repo = item.repo;
	// raw.githubusercontent.com is case-sensitive, hence the lowercase fallbacks.
	const readmeFormats = ['README.md', 'readme.md', 'README.org', 'readme.org'];

	for (const format of readmeFormats) {
		const result = await requestGitHubResponse(
			`https://raw.githubusercontent.com/${repo}/HEAD/${format}`
		);
		if (result.kind === 'response') {
			const { status, text } = result.response;
			if (status === 200 && text.trim().length > 0) {
				return text;
			}
		}
	}

	console.warn(`No README found for ${repo}`);
	return null;
}

function getPluginRepositoryForModal(
	modal: CPModal | QPSModal,
	id: string
): string | undefined {
	const { commPlugins, unofficialPluginRepos } = modal.plugin.settings;
	return modal.modalKind === 'installed'
		? unofficialPluginRepos[id] || commPlugins[id]?.repo
		: commPlugins[id]?.repo || unofficialPluginRepos[id];
}

export async function getManifestResult(
	modal: CPModal | QPSModal,
	id: string
): Promise<PluginManifestFetchResult> {
	const repo = getPluginRepositoryForModal(modal, id);
	if (!repo) return { kind: 'missing-repository' };

	const result = await fetchGitHubJson(
		`https://raw.githubusercontent.com/${repo}/HEAD/manifest.json`
	);
	if (result.kind !== 'success') return result;
	if (!isPluginManifest(result.data) || result.data.id !== id) {
		return { kind: 'invalid-manifest' };
	}
	return { kind: 'success', data: result.data };
}

/** Returns a manifest when available; intended for background update scans. */
export async function getManifest(
	modal: CPModal | QPSModal,
	id: string
): Promise<PluginManifest | null> {
	const result = await getManifestResult(modal, id);
	if (result.kind === 'success') return result.data;
	if (result.kind === 'network-error') {
		console.warn(`Network error fetching manifest for ${id}:`, result.error);
	} else if (result.kind === 'http-error') {
		console.warn(`HTTP ${result.status} fetching manifest for ${id}.`);
	}
	return null;
}

export async function getReleaseVersion(
	modal: CPModal | QPSModal,
	id: string,
	manifest: PluginManifest
): Promise<ReleaseCheckResult> {
	const repo = getPluginRepositoryForModal(modal, id);
	if (!repo) return { kind: 'missing-repository' };

	const releaseUrl = `https://github.com/${repo}/releases/tag/${encodeURIComponent(manifest.version)}`;
	const result = await requestGitHubResponse(releaseUrl);
	if (result.kind === 'network-error') return result;
	if (result.response.status === 200) return { kind: 'success', data: true };
	if (result.response.status === 404) return { kind: 'success', data: false };
	return buildGitHubHttpError(result.response);
}

interface GitHubReleaseAsset {
	name: string;
	browser_download_url: string;
	size?: number;
}

interface GitHubReleaseData {
	tag_name: string;
	draft: boolean;
	prerelease: boolean;
	assets: GitHubReleaseAsset[];
}

function isGitHubReleaseData(value: unknown): value is GitHubReleaseData {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const release = value as Record<string, unknown>;
	return (
		typeof release.tag_name === 'string' &&
		release.tag_name.length > 0 &&
		typeof release.draft === 'boolean' &&
		typeof release.prerelease === 'boolean' &&
		Array.isArray(release.assets) &&
		release.assets.every(
			(asset) =>
				typeof asset === 'object' &&
					asset !== null &&
					typeof (asset as Record<string, unknown>).name === 'string' &&
				typeof (asset as Record<string, unknown>).browser_download_url === 'string' &&
				((asset as Record<string, unknown>).size === undefined ||
					typeof (asset as Record<string, unknown>).size === 'number')
		)
	);
}

export function isGitHubReleaseAssetUrl(url: string): boolean {
	try {
		const parsed = new URL(url);
		return parsed.protocol === 'https:' && parsed.hostname === 'github.com';
	} catch {
		return false;
	}
}

async function getReleaseManifest(
	repository: string,
	tagName: string,
	assets: GitHubReleaseAsset[],
	pluginId: string
): Promise<PluginManifestFetchResult> {
	const manifestAsset = assets.find((asset) => asset.name.toLowerCase() === 'manifest.json');
	if (manifestAsset && isGitHubReleaseAssetUrl(manifestAsset.browser_download_url)) {
		const assetResult = await fetchGitHubJson(manifestAsset.browser_download_url);
		if (
			assetResult.kind === 'success' &&
			isPluginManifest(assetResult.data) &&
			assetResult.data.id === pluginId
		) {
			return { kind: 'success', data: assetResult.data };
		}
	}

	const rawManifestUrl =
		`https://raw.githubusercontent.com/${repository}/` +
		`${encodeURIComponent(tagName)}/manifest.json`;
	const rawResult = await fetchGitHubJson(rawManifestUrl);
	if (rawResult.kind !== 'success') {
		if (rawResult.kind === 'http-error' && rawResult.status === 404) {
			return { kind: 'invalid-manifest' };
		}
		return rawResult;
	}
	if (!isPluginManifest(rawResult.data) || rawResult.data.id !== pluginId) {
		return { kind: 'invalid-manifest' };
	}
	return { kind: 'success', data: rawResult.data };
}

/** Fetches the latest stable release and its external manifest from a repository. */
export async function getLatestPluginReleaseForRepository(
	repositoryAddress: string,
	pluginId: string
): Promise<PluginReleaseResult> {
	const repository = normalizeGitHubRepository(repositoryAddress);
	if (!repository) return { kind: 'missing-repository' };

	const [owner, name] = repository.split('/');
	const releaseResult = await fetchGitHubJson(
		`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/releases/latest`
	);
	if (releaseResult.kind === 'http-error' && releaseResult.status === 404) {
		return { kind: 'no-release' };
	}
	if (releaseResult.kind !== 'success') return releaseResult;
	if (!isGitHubReleaseData(releaseResult.data)) return { kind: 'invalid-release' };
	if (releaseResult.data.draft || releaseResult.data.prerelease) {
		return { kind: 'no-release' };
	}

	const manifestResult = await getReleaseManifest(
		repository,
		releaseResult.data.tag_name,
		releaseResult.data.assets,
		pluginId
	);
	if (manifestResult.kind !== 'success') return manifestResult;

	return {
		kind: 'success',
		data: {
			repository,
			tagName: releaseResult.data.tag_name,
			manifest: manifestResult.data,
			assets: releaseResult.data.assets.map((asset) => ({
				name: asset.name,
				browserDownloadUrl: asset.browser_download_url,
				size: asset.size
			}))
		}
	};
}

/** Reads the latest stable GitHub release and its manifest for an installed plugin. */
export async function getLatestPluginRelease(
	modal: CPModal | QPSModal,
	id: string
): Promise<PluginReleaseResult> {
	const repository = getPluginRepositoryForModal(modal, id);
	if (!repository) return { kind: 'missing-repository' };
	return getLatestPluginReleaseForRepository(repository, id);
}

/** Selects the single ZIP asset or an unambiguous repository-named ZIP asset. */
export function getPluginReleaseZipAsset(
	release: GitHubPluginRelease
): GitHubPluginReleaseAsset | undefined {
	const zipAssets = release.assets.filter((asset) => asset.name.toLowerCase().endsWith('.zip'));
	if (zipAssets.length === 1) return zipAssets[0];
	const repositoryName = release.repository.split('/')[1]?.toLowerCase();
	const matchingAssets = zipAssets.filter((asset) =>
		asset.name.toLowerCase().includes(repositoryName ?? '')
	);
	return matchingAssets.length === 1 ? matchingAssets[0] : undefined;
}

export interface UnofficialRepoDiscoveryCache {
	ownerRepos: Map<string, GitHubRepositoryCandidate[]>;
	/** Maps normalized owner/repo -> verified manifest.id (or null if missing/invalid). */
	repoManifestIds: Map<string, string | null>;
}

export function createUnofficialRepoDiscoveryCache(): UnofficialRepoDiscoveryCache {
	return {
		ownerRepos: new Map(),
		repoManifestIds: new Map()
	};
}

export type UnofficialRepoDiscoveryResult =
	| { kind: 'found'; repository: string }
	| { kind: 'not-found' }
	| { kind: 'rate-limit'; status: 403 | 429; rateLimitReset?: number };

export type RepositoryVerificationResult =
	| { kind: 'success'; repository: string; manifest: PluginManifest }
	| { kind: 'wrong-plugin'; foundId: string; foundName: string }
	| { kind: 'error'; message: string };

/** Verifies that a GitHub repository contains a manifest matching the given plugin ID. */
export async function verifyGitHubRepositoryForPlugin(
	repositoryAddress: string,
	pluginId: string
): Promise<RepositoryVerificationResult> {
	const repository = normalizeGitHubRepository(repositoryAddress);
	if (!repository) {
		return {
			kind: 'error',
			message: 'Enter a valid GitHub repository URL or owner/repository.'
		};
	}

	const headResult = await fetchGitHubJson(
		`https://raw.githubusercontent.com/${repository}/HEAD/manifest.json`
	);
	if (headResult.kind === 'success') {
		if (isPluginManifest(headResult.data)) {
			if (headResult.data.id === pluginId) {
				return { kind: 'success', repository, manifest: headResult.data };
			}
			return {
				kind: 'wrong-plugin',
				foundId: headResult.data.id,
				foundName: headResult.data.name
			};
		}
	} else if (headResult.kind === 'network-error') {
		return {
			kind: 'error',
			message: formatGitHubRequestFailure(
				headResult,
				`Could not verify ${repository}.`
			)
		};
	} else if (
		headResult.kind === 'http-error' &&
		(headResult.status === 403 || headResult.status === 429)
	) {
		return {
			kind: 'error',
			message: formatGitHubRequestFailure(
				headResult,
				`Could not verify ${repository}.`
			)
		};
	}

	// Fallback to the latest release manifest when manifest.json is only attached to releases.
	const releaseResult = await getLatestPluginReleaseForRepository(repository, pluginId);
	if (releaseResult.kind === 'success') {
		return { kind: 'success', repository, manifest: releaseResult.data.manifest };
	}
	return {
		kind: 'error',
		message: formatPluginReleaseFailure(releaseResult, pluginId)
	};
}

async function fetchOwnerRepositories(
	owner: string,
	cache: UnofficialRepoDiscoveryCache
): Promise<
	| { kind: 'success'; repos: GitHubRepositoryCandidate[] }
	| { kind: 'rate-limit'; status: 403 | 429; rateLimitReset?: number }
> {
	const cached = cache.ownerRepos.get(owner);
	if (cached !== undefined) return { kind: 'success', repos: cached };

	const result = await fetchGitHubJson(
		`https://api.github.com/users/${encodeURIComponent(owner)}/repos?per_page=100&type=owner&sort=updated`
	);
	if (
		result.kind === 'http-error' &&
		(result.status === 403 || result.status === 429)
	) {
		return {
			kind: 'rate-limit',
			status: result.status,
			rateLimitReset: result.rateLimitReset
		};
	}
	if (result.kind !== 'success' || !Array.isArray(result.data)) {
		if (result.kind === 'http-error' && result.status === 404) {
			cache.ownerRepos.set(owner, []);
		}
		return { kind: 'success', repos: [] };
	}

	const repos: GitHubRepositoryCandidate[] = [];
	for (const entry of result.data) {
		if (typeof entry !== 'object' || entry === null) continue;
		const record = entry as Record<string, unknown>;
		if (typeof record.full_name !== 'string' || typeof record.name !== 'string') {
			continue;
		}
		const normalized = normalizeGitHubRepository(record.full_name);
		if (!normalized) continue;
		repos.push({
			fullName: normalized,
			name: record.name,
			description:
				typeof record.description === 'string' ? record.description : null
		});
	}
	cache.ownerRepos.set(owner, repos);
	return { kind: 'success', repos };
}

async function checkRepositoryManifestId(
	repository: string,
	cache: UnofficialRepoDiscoveryCache
): Promise<
	| { kind: 'checked'; manifestId: string | null }
	| { kind: 'rate-limit'; status: 403 | 429; rateLimitReset?: number }
> {
	if (cache.repoManifestIds.has(repository)) {
		return {
			kind: 'checked',
			manifestId: cache.repoManifestIds.get(repository) ?? null
		};
	}

	const result = await fetchGitHubJson(
		`https://raw.githubusercontent.com/${repository}/HEAD/manifest.json`
	);
	if (
		result.kind === 'http-error' &&
		(result.status === 403 || result.status === 429)
	) {
		return {
			kind: 'rate-limit',
			status: result.status,
			rateLimitReset: result.rateLimitReset
		};
	}
	if (result.kind === 'success') {
		const manifestId = isPluginManifest(result.data) ? result.data.id : null;
		cache.repoManifestIds.set(repository, manifestId);
		return { kind: 'checked', manifestId };
	}
	if (
		(result.kind === 'http-error' && result.status === 404) ||
		result.kind === 'invalid-json'
	) {
		cache.repoManifestIds.set(repository, null);
	}
	return { kind: 'checked', manifestId: null };
}

/**
 * Attempts to locate and verify the GitHub repository of an installed unofficial plugin
 * using its manifest metadata (authorUrl / author).
 * Only accepts a repository whose manifest.json matches pluginItem.id.
 */
export async function discoverUnofficialPluginRepository(
	app: App,
	settings: QPSSettings,
	pluginItem: PluginInstalled,
	cache: UnofficialRepoDiscoveryCache = createUnofficialRepoDiscoveryCache()
): Promise<UnofficialRepoDiscoveryResult> {
	const existing = settings.unofficialPluginRepos[pluginItem.id];
	const normalizedExisting = existing ? normalizeGitHubRepository(existing) : null;
	if (normalizedExisting) {
		return { kind: 'found', repository: normalizedExisting };
	}

	const officialRepo = settings.commPlugins[pluginItem.id]?.repo
		? normalizeGitHubRepository(settings.commPlugins[pluginItem.id].repo)
		: null;
	const isAcceptableRepo = (repo: string): boolean =>
		!officialRepo || repo !== officialRepo;

	// Fast path: reuse any repository already verified during the current scan.
	for (const [cachedRepo, cachedId] of cache.repoManifestIds.entries()) {
		if (cachedId === pluginItem.id && isAcceptableRepo(cachedRepo)) {
			return { kind: 'found', repository: cachedRepo };
		}
	}

	const checked = new Set<string>();
	const tryCandidateRepo = async (
		repository: string
	): Promise<
		| { kind: 'found'; repository: string }
		| { kind: 'miss' }
		| { kind: 'rate-limit'; status: 403 | 429; rateLimitReset?: number }
	> => {
		if (checked.has(repository) || !isAcceptableRepo(repository)) {
			return { kind: 'miss' };
		}
		checked.add(repository);
		const check = await checkRepositoryManifestId(repository, cache);
		if (check.kind === 'rate-limit') return check;
		if (check.manifestId === pluginItem.id) {
			return { kind: 'found', repository };
		}
		return { kind: 'miss' };
	};

	const manifest = app.plugins.manifests[pluginItem.id] ?? pluginItem;
	const directRepo = manifest.authorUrl
		? normalizeGitHubRepository(manifest.authorUrl)
		: null;

	// 1. Direct GitHub repository URL in manifest.authorUrl (e.g. https://github.com/owner/repo)
	if (directRepo) {
		const res = await tryCandidateRepo(directRepo);
		if (res.kind !== 'miss') return res;
	}

	// 2. GitHub owner repositories from manifest.authorUrl (profile or repo owner),
	// falling back to manifest.author when it is a valid standalone GitHub handle.
	const candidateOwners: string[] = [];
	const urlOwner =
		extractGitHubOwner(manifest.authorUrl) ??
		(directRepo ? directRepo.split('/')[0] : null);
	if (urlOwner) candidateOwners.push(urlOwner);
	if (candidateOwners.length === 0) {
		const authorOwner = extractGitHubUsernameCandidate(manifest.author);
		if (authorOwner) candidateOwners.push(authorOwner);
	}

	for (const owner of candidateOwners) {
		const ownerResult = await fetchOwnerRepositories(owner, cache);
		if (ownerResult.kind === 'rate-limit') return ownerResult;
		if (ownerResult.repos.length === 0) continue;

		const rankedRepos = rankGitHubRepositoryCandidates(
			pluginItem.id,
			pluginItem.name,
			ownerResult.repos
		);
		for (const repo of rankedRepos) {
			const res = await tryCandidateRepo(repo);
			if (res.kind !== 'miss') return res;
		}
	}

	return { kind: 'not-found' };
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
			const groupIndex = getIndexFromSelectedGroup(settings.selectedGroup);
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
 * number keys add to group, 0/Delete/Backspace removes, g/n/i/t open GitHub/note/community page/translate,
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
			if (selectedContent) await translation(modal.app, selectedContent);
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
		KeyToSettingsMap[keyPressed]();
	} else if (evt.metaKey || evt.ctrlKey) {
		new ReadMeModal(plugin.app, modal, pluginItem).open();
	} else if (
		keyPressed === 'Delete' ||
		keyPressed === 'Backspace' ||
		keyPressed === '0'
	) {
		if (groupIndices.length === 1) {
			pluginItem.groupCommInfo.groupIndices = [];
			await reOpenModal(modal);
		} else if (groupIndices.length > 1) {
			showRemoveGroupsMenu(
				modal,
				groupIndices,
				async () => {
					await rmvAllGroupsFromPlugin(modal, pluginItem);
				},
				async (groupIndex) => {
					pluginItem.groupCommInfo.groupIndices = removeItem(
						pluginItem.groupCommInfo.groupIndices,
						groupIndex
					);
					await reOpenModal(modal);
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
		const div = document.createElement('div');
		div.innerHTML = getCirclesItem(parts);
		const indicator = div.firstElementChild as HTMLElement | null;
		if (indicator) {
			const groupNames = parts.map(
				(index) =>
					settings.groupsComm[index]?.name ||
						GroupsComm[`Group${index}`] ||
						`Group ${index}`
			);
			setTooltip(indicator, `Group: ${groupNames.join(', ')}.`, {
				placement: 'top'
			});
		}
		Array.from(div.children).forEach((child) =>
			el.insertAdjacentElement('afterend', child)
		);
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

export async function installFromList(modal: CPModal, enable = false): Promise<void> {
	const pluginList = await getPluginListFromFile();

	if (pluginList) {
		const plugins = Object.keys(modal.plugin.settings.commPlugins).filter((id) =>
			pluginList.includes(id)
		);
		await installAllPluginsInGroup(modal, plugins, enable);
	}
}

async function getPluginListFromFile(): Promise<string[] | null> {
	if (!Platform.isDesktop) {
		new Notice('File import only available in desktop version', 3000);
		return null;
	}

	const properties = ['openFile'];
	const filePaths = (
		window as unknown as WindowWithElectron
	).electron!.remote.dialog.showOpenDialogSync({
		title: 'Pick json list file of plugins to install',
		properties,
		filters: [{ name: 'JsonList', extensions: ['json'] }]
	}) as string[] | undefined;

	if (filePaths && filePaths.length) {
		try {
			// Use Node.js fs for reading files outside the vault
			const fs = window.require('fs');
			const contenu = fs.readFileSync(filePaths[0], 'utf-8');
			const pluginList = JSON.parse(contenu);
			if (Array.isArray(pluginList)) {
				return pluginList;
			} else {
				console.error('this file is not a JSON list.');
				new Notice('Error: The selected file is not a valid JSON list.', 3000);
			}
		} catch (erreur) {
			const errorMsg = erreur instanceof Error ? erreur.message : String(erreur);
			console.error('Error reading JSON file: ', errorMsg);
			new Notice('Error: Could not read the selected JSON file.', 3000);
		}
	}
	return null;
}

export async function getPluginsList(modal: CPModal, _save = false): Promise<void> {
	const installed = getInstalled(modal.app);

	if (Platform.isDesktop) {
		// Desktop version: use file dialog
		const filePath = (
			window as unknown as WindowWithElectron
		).electron!.remote.dialog.showSaveDialogSync({
			title: 'Save installed plugins list as JSON',
			filters: [{ name: 'JSON Files', extensions: ['json'] }]
		}) as string | undefined;
		if (filePath && filePath.length) {
			try {
				const jsonContent = JSON.stringify(installed, null, 2);
				const fs = window.require('fs');
				fs.writeFileSync(filePath, jsonContent);
				new Notice(`${filePath} created`, 2500);
			} catch (error) {
				const errorMsg = error instanceof Error ? error.message : String(error);
				console.error('Error saving JSON file:', errorMsg);
			}
		}
	} else {
		// Portable version: save to vault
		try {
			const jsonContent = JSON.stringify(installed, null, 2);
			const fileName = `installed-plugins-${new Date().toISOString().split('T')[0]}.json`;
			await modal.app.vault.create(fileName, jsonContent);
			new Notice(`${fileName} created in vault root`, 2500);
		} catch (error) {
			const errorMsg = error instanceof Error ? error.message : String(error);
			console.error('Error saving JSON file:', errorMsg);
			new Notice('Error saving plugin list', 2500);
		}
	}
}

export async function installPluginFromOtherVault(
	modal: CPModal,
	enable = false
): Promise<void> {
	if (!Platform.isDesktop) {
		new Notice('Import from other vault only available in desktop version', 3000);
		return;
	}

	const dirPath = (
		window as unknown as WindowWithElectron
	).electron!.remote.dialog.showOpenDialogSync({
		title: 'Select your vault directory, you want plugins list from',
		properties: ['openDirectory']
	}) as string[] | undefined;
	if (dirPath && dirPath.length) {
		const vaultPath = dirPath[0];
		const fs = window.require('fs');
		const path = window.require('path');

		const obsidianPath = path.join(vaultPath, '.obsidian');
		// isVault?
		if (!fs.existsSync(obsidianPath)) {
			new Notice('Select a vault folder!', 2500);
			return;
		}

		// don't select actual vault!
		const selectedVaultName = path.basename(vaultPath);
		const currentVaultName = modal.app.vault.getName();

		if (selectedVaultName === currentVaultName) {
			new Notice('You have selected the current vault!', 2500);
			return;
		}

		const pluginsPath = path.join(obsidianPath, 'plugins');
		if (!fs.existsSync(pluginsPath)) {
			new Notice("This vault doesn't contain any installed plugin!", 2500);
			return;
		}

		const installedPlugins: string[] = [];
		try {
			const pluginFolders = fs.readdirSync(pluginsPath);

			for (const pluginFolder of pluginFolders) {
				const pluginFolderPath = path.join(pluginsPath, pluginFolder);
				const manifestJsonPath = path.join(pluginFolderPath, 'manifest.json');
				const mainJsPath = path.join(pluginFolderPath, 'main.js');

				if (isDevelopmentFolder(pluginFolderPath)) {
					// Skip local development plugins (.git, package.json, or node_modules)
					continue;
				}

				if (fs.existsSync(manifestJsonPath) && fs.existsSync(mainJsPath)) {
					const manifestContent = fs.readFileSync(manifestJsonPath, 'utf-8');
					const manifestData = JSON.parse(manifestContent);
					const pluginId = manifestData.id;
					installedPlugins.push(pluginId);
				}
			}
		} catch (error) {
			const errorMsg = error instanceof Error ? error.message : String(error);
			console.error('Error reading plugins directory:', errorMsg);
			new Notice('Error reading plugins directory', 2500);
			return;
		}

		if (!installedPlugins.length) {
			new Notice('Found no plugin to install', 2500);
			return;
		}

		const plugins = Object.keys(modal.plugin.settings.commPlugins).filter((id) => {
			return installedPlugins.includes(id);
		});
		await installAllPluginsInGroup(modal, plugins, enable);
	}
}

export async function updateNotes(plugin: QuickPluginSwitcher): Promise<void> {
	const name = 'Community plugins notes';
	const dir = plugin.settings.commPluginsNotesFolder;
	const path = normalizePath(dir ? `${dir}/${name}.md` : `${name}.md`);
	const note = plugin.app.vault.getFileByPath(path);

	// hasNote flags are stored per community plugin: make sure the catalog is in memory.
	await plugin.ensureCatalog();
	const { commPlugins } = plugin.settings;

	if (note) {
		// The note file exists, we update the hasNote values according to the content
		const content = await plugin.app.vault.read(note);
		const h1Titles: string[] = content
			.split('\n')
			.filter((line: string) => line.startsWith('# '))
			.map((line: string) => line.substring(2).trim());

		for (const plugin of Object.values(commPlugins)) {
			plugin.hasNote = h1Titles.includes(plugin.name);
		}
	} else {
		// The note file does not exist, we set all hasNote values to false
		for (const item of Object.values(commPlugins)) {
			item.hasNote = false;
		}
	}
}

/**
 * Opens or creates the shared notes file, finds or creates the plugin's H1 section,
 * then opens SeeNoteModal for editing.
 */
export async function handleNote(
	_e: KeyboardEvent | MouseEvent | TouchEvent,
	modal: CPModal,
	pluginItem: PluginCommInfo,
	_this?: ReadMeModal
): Promise<void> {
	const name = 'Community plugins notes';
	const dir = modal.plugin.settings.commPluginsNotesFolder;
	let note: TFile | null;
	if (dir && !modal.app.vault.getAbstractFileByPath(dir)) {
		await modal.app.vault.createFolder(dir);
	}
	const path = normalizePath(dir ? `${dir}/${name}.md` : `${name}.md`);
	note = modal.app.vault.getFileByPath(path);

	if (!note) {
		await modal.app.vault.create(path, '');
		note = modal.app.vault.getFileByPath(path);
	}
	let content = note ? await modal.app.vault.read(note) : '';
	const sectionHeader = '# ' + pluginItem.name;
	const sectionIndex = content.indexOf(sectionHeader);
	let sectionContent = '';

	if (sectionIndex !== -1) {
		const contentAfterSection = content.substring(sectionIndex);
		const nextSectionIndex = contentAfterSection.indexOf(
			'\n# ',
			sectionHeader.length
		);
		sectionContent =
			nextSectionIndex !== -1
				? contentAfterSection.substring(0, nextSectionIndex)
				: contentAfterSection;
		sectionContent = sectionContent.replace(sectionHeader + '\n\n', '');
	} else {
		if (content && !content.endsWith('\n')) {
			content = content + '\n';
		}
		const added = content
			? content + '\n' + sectionHeader + '\n\n'
			: sectionHeader + '\n\n';
		await modal.app.vault.modify(note as TFile, added);
		content = await modal.app.vault.read(note as TFile);
		sectionContent = '';
	}

	new SeeNoteModal(
		modal.app,
		modal,
		pluginItem,
		sectionContent,
		async (result) => {
			await cb(
				result,
				modal,
				pluginItem,
				sectionContent,
				note as TFile,
				content,
				_this
			);
		},
		_this
	).open();
}

/** Callback from SeeNoteModal — handles the 4 possible outcomes: null, empty, unchanged, updated. */
async function cb(
	result: string | null,
	modal: CPModal,
	pluginItem: PluginCommInfo,
	sectionContent: string,
	note: TFile,
	content: string,
	_this?: ReadMeModal
): Promise<void> {
	// Case 1: Result is null - Removes the section
	if (result === null) {
		const updatedContent = content.replace(sectionContent, '');
		await modal.app.vault.modify(note, updatedContent);
		return;
	}

	// Case 2: Result is empty - Removes the section and updates settings
	if (result.trim() === '') {
		const regexPattern = new RegExp(
			`# ${pluginItem.name}\n\n?${escapeRegExp(sectionContent)}\n?`,
			'g'
		);
		const updatedContent = content.replace(regexPattern, '');
		await modal.app.vault.modify(note, updatedContent);
		await updatePluginSettings(modal, pluginItem, false);
		reopenModals(modal, _this);
		return;
	}

	// Case 3: Content is unchanged - Does nothing
	if (sectionContent.trim() === result.trim()) {
		return;
	}

	// Case 4: Content is updated
	if (!sectionContent) {
		await modal.app.vault.append(note, result);
	} else {
		const updatedContent = content.replace(sectionContent, result);
		await modal.app.vault.modify(note, updatedContent);
	}

	await updatePluginSettings(modal, pluginItem, true);
	reopenModals(modal, _this);
}

async function updatePluginSettings(
	modal: CPModal,
	pluginItem: PluginCommInfo,
	hasNote: boolean
): Promise<void> {
	pluginItem.hasNote = hasNote;
	await modal.plugin.saveSettings();
}

/** Refreshes both the ReadMeModal (if open) and the CPModal after a note change. */
function reopenModals(modal: CPModal, _this?: ReadMeModal): void {
	if (_this) {
		_this.onOpen();
	}
	modal.searchInit = false;
	modal.onOpen();
}

/** Escapes special regex characters in a string for safe use in RegExp constructor. */
function escapeRegExp(string: string): string {
	return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
