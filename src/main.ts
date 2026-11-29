import { Platform, Plugin } from 'obsidian';
import { around } from 'monkey-around';
import { QPSModal } from './main_modal.ts';
import { isEnabled } from './utils.ts';
import { QPSSettingTab } from './settings.ts';
import { CPModal, fetchData, updateNotes } from './community-plugins_modal.ts';
import {
	COMMPLUGINS,
	COMMPLUGINSTATS,
	CommFilters,
	DEFAULT_SETTINGS,
	Filters,
	SortBy,
	TargetPlatform
} from './types/variables.ts';
import { focusSearchInput, reOpenModal } from './modal_utils.ts';
import { addCommandToPlugin, removeCommandFromPlugin } from './modal_components.ts';

// note: if the notes file doesn't exist, the green class on noted plugins should be removed
export default class QuickPluginSwitcher extends Plugin {
	settings: QPSSettings;
	lengthAll = 0;
	lengthDisabled = 0;
	lengthEnabled = 0;
	private scheduledTimeouts = new Set<number>();
	private delayedPluginTimeouts = new Map<string, number>();
	private immediatePluginEnables = new Set<string>();
	private communityInfoUpdate: Promise<boolean> | null = null;
	private initializationPromise: Promise<void> | null = null;
	private activeModals = new Set<QPSModal | CPModal>();
	private unloading = false;

	isUnloading(): boolean {
		return this.unloading;
	}

	trackModal(modal: QPSModal | CPModal): void {
		this.activeModals.add(modal);
	}

	untrackModal(modal: QPSModal | CPModal): void {
		this.activeModals.delete(modal);
	}

	async onload(): Promise<void> {
		this.unloading = false;
		this.register(() => {
			this.unloading = true;
			for (const modal of [...this.activeModals]) {
				modal.close();
			}
			this.activeModals.clear();
			for (const timeoutId of this.scheduledTimeouts) {
				window.clearTimeout(timeoutId);
			}
			this.scheduledTimeouts.clear();
			this.delayedPluginTimeouts.clear();
		});
		await this.loadSettings();
		this.app.workspace.onLayoutReady(() => {
			if (this.unloading) return;
			this.initializationPromise = this.initializePlugin().catch((error: unknown) => {
				console.error('Quick Plugin Switcher failed to initialize:', error);
			});
		});
		this.addSettingTab(new QPSSettingTab(this.app, this));
		this.addCommands();
	}

	/** Initializes the plugin on startup */
	private async initializePlugin(): Promise<void> {
		this.settings.savedVersion = this.manifest.version;
		await this.updateInstalledPlugins();
		await this.setupPluginWrappers();
		await this.syncEnabled();
		await this.handleDelayedPlugins();
	}

	/** Removes plugins from settings that are no longer installed in Obsidian. */
	async updateInstalledPlugins(): Promise<void> {
		const installed = this.settings.installed || {};
		const manifests = this.app.plugins.manifests || {};

		for (const pluginId of Object.keys(installed)) {
			if (!(pluginId in manifests)) {
				if (installed[pluginId].commandified) {
					await removeCommandFromPlugin(this, installed[pluginId]);
				}
				delete this.settings.unofficialPluginRepos[pluginId];
				delete this.settings.unofficialPluginZipMode[pluginId];
				delete installed[pluginId];
			}
		}
	}

	/**
	 * Monkey-patches disablePluginAndSave/enablePluginAndSave to intercept calls
	 * and keep our enabled state in sync for delayed or platform-dependent plugins.
	 */
	async setupPluginWrappers(): Promise<void> {
		const { wrapper1, wrapper2 } = this.wrapDisableEnablePluginAndSave();
		this.register(wrapper1);
		this.register(wrapper2);
	}

	/** Ensures our enabled state matches Obsidian's for non-delayed, non-platform-dependent plugins. */
	async syncEnabled(): Promise<void> {
		const installed = this.settings.installed;
		// plugin has been toggled from obsidian UI ? or if is delayed unabled
		for (const id of Object.keys(installed)) {
			if (
				isEnabled(this, id) !== installed[id].enabled &&
				!installed[id].delayed &&
				!(
					installed[id].target === TargetPlatform.Mobile ||
					installed[id].target === TargetPlatform.Desktop
				) //because if delayed isEnabled false
			) {
				installed[id].enabled = !installed[id].enabled;
			}
		}
		await this.saveSettings();
	}

	/** Returns true if the plugin is configured for a platform other than the current one. */
	isPlatformMismatch(pluginItem: PluginInstalled): boolean {
		return (
			(pluginItem.target === TargetPlatform.Mobile && Platform.isDesktop) ||
			(pluginItem.target === TargetPlatform.Desktop && Platform.isMobile)
		);
	}

	/** Returns true if the plugin is restricted to a specific platform (not Both). */
	isPlatformDependent(pluginItem: PluginInstalled): boolean {
		return (
			pluginItem.target === TargetPlatform.Mobile ||
			pluginItem.target === TargetPlatform.Desktop
		);
	}

	/** Run delayed tasks only while this plugin is loaded and report async failures. */
	private scheduleTimeout(
		callback: () => Promise<void>,
		delayMs: number,
		delayedPluginId?: string
	): void {
		if (delayedPluginId) this.cancelDelayedPluginEnable(delayedPluginId);
		const timeoutId = window.setTimeout(() => {
			this.scheduledTimeouts.delete(timeoutId);
			if (
				delayedPluginId &&
				this.delayedPluginTimeouts.get(delayedPluginId) === timeoutId
			) {
				this.delayedPluginTimeouts.delete(delayedPluginId);
			}
			if (this.unloading) return;

			void callback().catch((error: unknown) => {
				console.error('Quick Plugin Switcher scheduled task failed:', error);
			});
		}, delayMs);
		this.scheduledTimeouts.add(timeoutId);
		if (delayedPluginId) this.delayedPluginTimeouts.set(delayedPluginId, timeoutId);
	}

	/** Cancels a pending startup delay when a user explicitly enables the plugin. */
	cancelDelayedPluginEnable(pluginId: string): void {
		const timeoutId = this.delayedPluginTimeouts.get(pluginId);
		if (timeoutId === undefined) return;
		window.clearTimeout(timeoutId);
		this.scheduledTimeouts.delete(timeoutId);
		this.delayedPluginTimeouts.delete(pluginId);
	}

	/** Enables a plugin immediately, bypassing its configured startup delay. */
	async enablePluginNow(pluginId: string): Promise<void> {
		this.cancelDelayedPluginEnable(pluginId);
		this.immediatePluginEnables.add(pluginId);
		try {
			await this.app.plugins.enablePluginAndSave(pluginId);
		} finally {
			this.immediatePluginEnables.delete(pluginId);
		}
	}

	/**
	 * At startup: re-registers commandified plugins, disables platform-mismatched plugins,
	 * and schedules delayed plugins via setTimeout.
	 */
	async handleDelayedPlugins(): Promise<void> {
		const installed = this.settings.installed;

		for (const id of Object.keys(installed)) {
			const pluginItem = installed[id];

			if (pluginItem.commandified) {
				await addCommandToPlugin(this, pluginItem);
			}

			// Handle delayed or platform-dependent plugins
			if (
				(pluginItem.delayed || this.isPlatformDependent(pluginItem)) &&
				pluginItem.enabled
			) {
				if (this.isPlatformMismatch(pluginItem)) {
					await this.app.plugins.disablePlugin(id);
				} else if (pluginItem.delayed) {
					// An installed plugin may already have been auto-loaded by Obsidian.
					// Unload it without saving, then enable it after the configured delay.
					if (this.app.plugins.getPlugin(id)) {
						await this.app.plugins.disablePlugin(id);
					}
					const delay = Number.isFinite(pluginItem.time)
						? Math.max(0, pluginItem.time * 1000)
						: 0;
					this.scheduleTimeout(async () => {
						const currentItem = this.settings.installed[id];
						if (
							!currentItem?.enabled ||
							this.isPlatformMismatch(currentItem) ||
							this.app.plugins.getPlugin(id)
						) {
							return;
						}
						await this.app.plugins.enablePlugin(id);
					}, delay, id);
				} else {
					await this.app.plugins.enablePlugin(id);
				}
			}

			//reset toUpdate
			installed[id].toUpdate = false;
		}
	}

	addCommands(): void {
		this.addCommand({
			id: 'quick-plugin-switcher-modal',
			name: 'Open modal',
			callback: () => this.openQuickPluginSwitcherModal()
		});

		this.addRibbonIcon(
			'toggle-right',
			'Quick Plugin Switcher',
			(_evt: MouseEvent): void => {
				this.openQuickPluginSwitcherModal();
			}
		);
	}

	openInstalledModal(): QPSModal {
		const modal = new QPSModal(this.app, this);
		modal.open();
		return modal;
	}

	openCommunityModal(): CPModal {
		const modal = new CPModal(this.app, this);
		modal.open();
		return modal;
	}

	async openQuickPluginSwitcherModal(): Promise<void> {
		if (this.initializationPromise) {
			await this.initializationPromise;
		}
		if (this.unloading) return;
		if (!this.settings.keepDropDownValues) {
			this.settings.filters = Filters.all;
			this.settings.filtersComm = CommFilters.all;
		}
		await this.installedUpdate();
		if (this.unloading) return;
		const modal = this.openInstalledModal();
		focusSearchInput(10);
		this.scheduleTimeout(async () => {
			await updateNotes(this);
		}, 700);
		void this.exeAfterDelay(this.pluginsCommInfo.bind(this))
			.then(async (communityInfoUpdated) => {
				if (
					!this.unloading &&
					communityInfoUpdated &&
					modal.containerEl.isConnected
				) {
					await reOpenModal(modal, false, false);
				}
			})
			.catch((error: unknown) => {
				console.error('Failed to refresh community plugins info:', error);
			});
	}

	/**
	 * Intercepts Obsidian's plugin manager methods to keep delayed-plugin state in sync.
	 * Delayed plugins are deliberately enabled without saving Obsidian's plugin list;
	 * QPS persists their desired state and restores them after the configured delay.
	 */
	wrapDisableEnablePluginAndSave(): {
		wrapper1: () => void;
		wrapper2: () => void;
	} {
		const plugin = this;
		const manager = this.app.plugins;

		const wrapper1 = around(manager, {
			disablePluginAndSave(oldMethod) {
				return async function (this: typeof manager, pluginId: string) {
					const result = await oldMethod.call(this, pluginId);
					const pluginItem = plugin.settings.installed[pluginId];

					if (
						pluginItem &&
						((pluginItem.delayed && pluginItem.time > 0) ||
							plugin.isPlatformDependent(pluginItem))
					) {
						pluginItem.enabled = false;
						await plugin.saveSettings();
					}

					return result;
				};
			}
		});

		const wrapper2 = around(manager, {
			enablePluginAndSave(oldMethod) {
				return async function (this: typeof manager, pluginId: string) {
					const pluginItem = plugin.settings.installed[pluginId];

					if (
						pluginItem?.delayed &&
						pluginItem.time > 0 &&
						!plugin.immediatePluginEnables.has(pluginId)
					) {
						await manager.enablePlugin(pluginId);
						pluginItem.enabled = true;
						await plugin.saveSettings();
						return;
					}

					return oldMethod.call(this, pluginId);
				};
			}
		});

		return { wrapper1, wrapper2 };
	}

	/**
	 * Syncs settings.installed with Obsidian's manifest registry:
	 * removes uninstalled plugins, adds new ones, and updates manifest fields.
	 * Also handles enabled state drift for delayed/platform-dependent plugins.
	 */
	async installedUpdate(): Promise<void> {
		const installed = this.settings.installed || {};
		const manifests = this.app.plugins.manifests || {};

		// plugin have been deleted from obsidian UI ?
		const stillInstalled: string[] = [];

		for (const id of Object.keys(installed)) {
			if (id in manifests) stillInstalled.push(id);
			else {
				if (installed[id].commandified) {
					await removeCommandFromPlugin(this, installed[id]);
				}
				delete this.settings.unofficialPluginRepos[id];
				delete this.settings.unofficialPluginZipMode[id];
				delete installed[id];
			}
		}

		for (const key of Object.keys(manifests)) {
			// plugin has been toggled from obsidian UI ? or if is delayed unabled
			const inListId = stillInstalled.find((id) => id === key);
			if (inListId) {
				if (isEnabled(this, key) !== installed[key].enabled) {
					if (
						!(
							installed[key].delayed ||
							installed[key].target === TargetPlatform.Mobile ||
							installed[key].target === TargetPlatform.Desktop
						)
					) {
						installed[key].enabled = !installed[key].enabled;
					} else {
						if (isEnabled(this, key)) {
							installed[key].enabled = true;
							// Re-apply runtime state for delayed/platform-bound plugins without
							// persisting a regular enable toggle from this reconciliation step.
							await this.app.plugins.disablePluginAndSave(key);
							await this.app.plugins.enablePlugin(key);
							// The wrapper records explicit disables; restore the desired state
							// after this reconciliation-only unload/reload cycle.
							installed[key].enabled = true;
						}
					}
				}
				installed[key] = {
					...installed[key],
					...manifests[key]
				};
			} else {
				const complement = {
					enabled: isEnabled(this, key) || false,
					groupInfo: {
						hidden: false,
						groupIndices: [],
						groupWasEnabled: false
					},
					delayed: false,
					time: 0
				};

				installed[key] = {
					...manifests[key],
					...complement
				};
			}
		}
		this.getLength();
		await this.saveSettings();
	}

	getLength(): void {
		const installed = this.settings.installed;
		this.lengthAll = Object.keys(installed).length;
		this.lengthEnabled = 0;
		this.lengthDisabled = 0;

		for (const key of Object.keys(installed)) {
			if (installed[key].enabled) {
				this.lengthEnabled++;
			} else {
				this.lengthDisabled++;
			}
		}
	}

	/**
	 * Fetches community plugins and stats, preserving group/note data;
	 * exeAfterDelay persists the merge.
	 */
	async pluginsCommInfo(): Promise<boolean> {
		console.warn('Fetching community plugins info...');
		try {
			const [pluginsResponse, statsResponse] = await Promise.all([
				fetchData(COMMPLUGINS),
				fetchData(COMMPLUGINSTATS)
			]);
			const plugins = pluginsResponse as PluginCommInfo[] | null;
			const stats = statsResponse as Record<
				string,
				{ downloads: number; updated: number }
			> | null;

			if (!plugins || !stats) {
				console.error('Failed to fetch plugin data or stats.');
				return false;
			}

			const { commPlugins } = this.settings;

			plugins.forEach((plugin: PluginCommInfo) => {
				const updateStats = stats[plugin.id] || { downloads: 0, updated: 0 };
				commPlugins[plugin.id] = {
					...commPlugins[plugin.id],
					...plugin,
					...updateStats,
					groupCommInfo: commPlugins[plugin.id]?.groupCommInfo || {
						hidden: false,
						groupIndices: []
					},
					hasNote: commPlugins[plugin.id]?.hasNote || false
				};
			});

			this.settings.pluginStats = { ...this.settings.pluginStats, ...stats };
			this.settings.plugins = plugins.map((plugin: PluginCommInfo) => plugin.id);
			console.log('Community plugins info updated successfully.');
			return true;
		} catch (error) {
			console.error('Failed to process plugin data:', error);
			return false;
		}
	}

	/** Throttles community data refreshes for two minutes and coalesces concurrent requests. */
	exeAfterDelay = async (func: () => Promise<boolean>): Promise<boolean> => {
		if (this.communityInfoUpdate) return this.communityInfoUpdate;

		const currentTime = Date.now();
		if (currentTime - this.settings.lastFetchExe < 120000) {
			console.log('Skipping fetch: less than 2 minutes since last update');
			return false;
		}

		const update = (async (): Promise<boolean> => {
			const success = await func();
			if (success) {
				this.settings.lastFetchExe = Date.now();
				await this.saveSettings();
			} else {
				console.warn('Community plugins update failed, please check your connection');
			}
			return success;
		})();
		this.communityInfoUpdate = update;

		try {
			return await update;
		} finally {
			if (this.communityInfoUpdate === update) this.communityInfoUpdate = null;
		}
	};

	async loadSettings(): Promise<void> {
		const saved = (await this.loadData()) as Partial<QPSSettings> | null;
		this.settings = {
			...DEFAULT_SETTINGS,
			installed: {},
			wasEnabled: [],
			groups: {},
			pluginStats: {},
			plugins: [],
			commPlugins: {},
			unofficialPluginRepos: {},
			unofficialPluginZipMode: {},
			groupsComm: {},
			...(saved ?? {})
		};
		this.settings.unofficialPluginRepos ??= {};
		this.settings.unofficialPluginZipMode ??= {};

		// Repair invalid values from older settings files instead of leaving a filter
		// selected that does not exist in the dropdown (older releases saved "All").
		if (!Object.values(Filters).includes(this.settings.filters as string)) {
			this.settings.filters = Filters.all;
		}
		if (!Object.values(CommFilters).includes(this.settings.filtersComm as string)) {
			this.settings.filtersComm = CommFilters.all;
		}
		if (!Object.hasOwn(SortBy, this.settings.sortBy)) {
			this.settings.sortBy = 'Downloads';
		}

		this.settings.numberOfGroups = this.normalizeGroupCount(
			this.settings.numberOfGroups
		);
		this.settings.numberOfGroupsComm = this.normalizeGroupCount(
			this.settings.numberOfGroupsComm
		);
	}

	private normalizeGroupCount(value: number): number {
		return Number.isInteger(value)
			? Math.min(6, Math.max(1, value))
			: DEFAULT_SETTINGS.numberOfGroups;
	}

	async onExternalSettingsChange(): Promise<void> {
		await this.loadSettings();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}
}
