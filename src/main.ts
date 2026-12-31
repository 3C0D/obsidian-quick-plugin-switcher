import { normalizeSettingsData, sameSettingValue } from './settings_normalization.ts';
import { normalizeRepositoryHistory } from './repository_history.ts';
import { isPluginPlatformMismatch, isPluginPlatformDependent } from './platform_policy.ts';
import { Notice, Platform, Plugin, type Modal, normalizePath } from 'obsidian';
import { around } from 'monkey-around';
import { QPSModal } from './main_modal.ts';
import { isEnabled } from './utils.ts';
import { QPSSettingTab } from './settings.ts';
import { CPModal } from './community-plugins_modal.ts';
import { fetchData } from './github_api.ts';
import {
	COMMPLUGINS,
	COMMPLUGINSTATS,
	COMMUNITY_CATALOG_FILENAME,
	CommFilters,
	DEFAULT_SETTINGS,
	Filters,
	SortBy,
	TargetPlatform
} from './types/variables.ts';
import { focusSearchInput, reOpenModal } from './modal_utils.ts';
import { addCommandToPlugin, removeCommandFromPlugin } from './plugin_commands.ts';
import {
	CommunityCatalogManager,
	normalizeOfficialPluginList,
	normalizeOfficialStats,
	type CatalogAdapter,
	type CommunityCatalogHost,
	type OfficialCatalogPayload
} from './catalog.ts';
import {
	clearTemporarySwitchState,
	getEffectivePluginEnabled,
	getTemporarySwitchState
} from './temporary_switch.ts';

/** Idle delay before the community catalog cache is read in the background. */
const CATALOG_IDLE_LOAD_DELAY_MS = 2000;

// note: if the notes file doesn't exist, the green class on noted plugins should be removed
export default class QuickPluginSwitcher extends Plugin implements CommunityCatalogHost {
	settings: QPSSettings;
	lengthAll = 0;
	lengthDisabled = 0;
	lengthEnabled = 0;
	private scheduledTimeouts = new Set<number>();
	private delayedPluginTimeouts = new Map<string, number>();
	private immediatePluginEnables = new Set<string>();
	private communityInfoUpdate: Promise<boolean> | null = null;
	private initializationPromise: Promise<void> | null = null;
	private activeModals = new Set<Modal>();
	private unloading = false;
	private catalogManager: CommunityCatalogManager | null = null;

	/** Vault-relative path of the community catalog cache, when the plugin folder is known. */
	get catalogPath(): string | null {
		const dir = this.manifest.dir;
		if (!dir) return null;
		return normalizePath(`${dir}/${COMMUNITY_CATALOG_FILENAME}`);
	}

	get adapter(): CatalogAdapter {
		return this.app.vault.adapter;
	}

	/** Fetches and normalizes the official community-plugin registry. */
	async fetchOfficialCatalog(): Promise<OfficialCatalogPayload | null> {
		const [pluginsResponse, statsResponse] = await Promise.all([
			fetchData(COMMPLUGINS),
			fetchData(COMMPLUGINSTATS)
		]);
		const plugins = normalizeOfficialPluginList(pluginsResponse);
		if (!plugins) {
			console.error('Failed to fetch plugin data or stats.');
			return null;
		}
		return { plugins, stats: normalizeOfficialStats(statsResponse) };
	}

	private get catalog(): CommunityCatalogManager {
		if (!this.catalogManager) {
			this.catalogManager = new CommunityCatalogManager(this);
		}
		return this.catalogManager;
	}

	/**
	 * Makes the community catalog available in memory. Reads the local cache only, so it
	 * never waits on the network; concurrent callers share a single load.
	 */
	async ensureCatalog(): Promise<void> {
		await this.catalog.ensureCatalog();
	}

	/** Reads the catalog cache in the background, after the plugin finished starting. */
	private scheduleCatalogWarmup(): void {
		this.scheduleTimeout(async () => {
			await this.catalog.ensureCatalog();
			if (this.catalog.isLoaded) return;
			// No usable cache: rebuild it from the official registry (throttled and coalesced).
			await this.exeAfterDelay(this.pluginsCommInfo.bind(this));
		}, CATALOG_IDLE_LOAD_DELAY_MS);
	}

	isUnloading(): boolean {
		return this.unloading;
	}

	trackModal(modal: Modal): boolean {
		if (this.unloading) {
			modal.close();
			return false;
		}
		this.activeModals.add(modal);
		return true;
	}

	untrackModal(modal: Modal): void {
		this.activeModals.delete(modal);
	}

	private startupSettingsChanged = false;
	private startupTimings?: { step: string; milliseconds: number }[];

	/** Session-only diagnostics: no settings, disk writes or production logging. */
	private async measureStartupStep<T>(step: string, task: () => Promise<T>): Promise<T> {
		if (!this.startupTimings) return task();
		const start = performance.now();
		try {
			return await task();
		} finally {
			this.startupTimings.push({ step, milliseconds: performance.now() - start });
		}
	}

	async onload(): Promise<void> {
		this.startupTimings = (globalThis as typeof globalThis & { qpsDebugStartup?: boolean }).qpsDebugStartup === true ? [] : undefined;
		this.unloading = false;
		this.register(() => {
			this.unloading = true;
			for (const modal of [...this.activeModals]) {
				try {
					modal.close();
				} catch (error) {
					console.warn('Could not close QPS window:', error);
				}
			}
			this.activeModals.clear();
			for (const timeoutId of this.scheduledTimeouts) {
				window.clearTimeout(timeoutId);
			}
			this.scheduledTimeouts.clear();
			this.delayedPluginTimeouts.clear();
			this.catalogManager?.reset();
		});
		await this.measureStartupStep('Load and validate settings', () => this.loadSettings());
		// A legacy inline catalog is moved to the cache file in the background. data.json
		// keeps its full content until that write has been verified.
		void this.catalog.migrateLegacyCatalog().catch((error: unknown) => {
			console.error(
				'Quick Plugin Switcher could not migrate the community catalog:',
				error
			);
		});
		const layoutWaitStart = this.startupTimings ? performance.now() : 0;
		this.app.workspace.onLayoutReady(() => {
			this.startupTimings?.push({ step: 'Wait for workspace layout (not QPS CPU time)', milliseconds: performance.now() - layoutWaitStart });
			if (this.unloading) return;
			this.initializationPromise = this.initializePlugin().catch((error: unknown) => {
				console.error('Quick Plugin Switcher failed to initialize:', error);
			}).finally(() => {
				if (this.startupTimings) console.table(this.startupTimings);
				this.startupTimings = undefined;
			});
		});
		this.addSettingTab(new QPSSettingTab(this.app, this));
		this.addCommands();
	}

	/** Initializes the plugin on startup */
	private async initializePlugin(): Promise<void> {
		if (this.settings.savedVersion !== this.manifest.version) this.startupSettingsChanged = true;
		this.settings.savedVersion = this.manifest.version;
		await this.measureStartupStep('Remove uninstalled plugin entries', () => this.updateInstalledPlugins());
		await this.measureStartupStep('Install plugin manager wrappers', () => this.setupPluginWrappers());
		await this.measureStartupStep('Synchronize enabled states (save only when changed)', () => this.syncEnabled(true));
		await this.measureStartupStep('Prepare delayed plugins (not delay countdown)', () => this.handleDelayedPlugins());
		this.scheduleCatalogWarmup();
	}

	/** Removes plugins from settings that are no longer installed in Obsidian. */
	async updateInstalledPlugins(): Promise<void> {
		const installed = this.settings.installed || {};
		const manifests = this.app.plugins.manifests || {};

		for (const pluginId of Object.keys(installed)) {
			if (!(pluginId in manifests)) {
				clearTemporarySwitchState(this, pluginId);
				if (installed[pluginId].commandified) {
					await removeCommandFromPlugin(this, installed[pluginId]);
				}
				delete this.settings.unofficialPluginRepos[pluginId];
				delete this.settings.unofficialPluginZipMode[pluginId];
				delete installed[pluginId];
				this.startupSettingsChanged = true;
			} else {
				const item = installed[pluginId];
				const { isDesktopOnly } = manifests[pluginId];
				if (item.isDesktopOnly !== isDesktopOnly) {
					if (isDesktopOnly === undefined) delete item.isDesktopOnly;
					else item.isDesktopOnly = isDesktopOnly;
					this.startupSettingsChanged = true;
				}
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
	async syncEnabled(onlyIfChanged = false): Promise<void> {
		const installed = this.settings.installed;
		// plugin has been toggled from obsidian UI ? or if is delayed unabled
		for (const id of Object.keys(installed)) {
			if (
				getTemporarySwitchState(this, id) === undefined &&
				isEnabled(this, id) !== installed[id].enabled &&
				!installed[id].delayed &&
				!installed[id].isDesktopOnly &&
				!(
					installed[id].target === TargetPlatform.Mobile ||
					installed[id].target === TargetPlatform.Desktop
				) //because if delayed isEnabled false
			) {
				installed[id].enabled = !installed[id].enabled;
				this.startupSettingsChanged = true;
			}
		}
		if (!onlyIfChanged || this.startupSettingsChanged) {
			await this.measureStartupStep('Save settings inside state synchronization', () => this.saveSettings());
			this.startupSettingsChanged = false;
		}
	}

	/** Returns true if the plugin is configured for a platform other than the current one. */
	isPlatformMismatch(pluginItem: PluginInstalled): boolean {
		return isPluginPlatformMismatch(pluginItem, Platform.isMobile);
	}

	/** Returns true if the plugin is restricted to a specific platform (not Both). */
	isPlatformDependent(pluginItem: PluginInstalled): boolean {
		return isPluginPlatformDependent(pluginItem);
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
		const failures: string[] = [];

		for (const id of Object.keys(installed)) {
			const pluginItem = installed[id];

			if (this.unloading) break;
			try {
				if (pluginItem.commandified) {
					await addCommandToPlugin(this, pluginItem);
				}

				if (this.unloading) break;

				// Handle delayed or platform-dependent plugins
				if (
					this.isPlatformMismatch(pluginItem) ||
					((pluginItem.delayed || this.isPlatformDependent(pluginItem)) && pluginItem.enabled)
				) {
					if (this.isPlatformMismatch(pluginItem)) {
						await this.app.plugins.disablePlugin(id);
					} else if (pluginItem.delayed) {
						// An installed plugin may already have been auto-loaded by Obsidian.
						// Unload it without saving, then enable it after the configured delay.
						if (this.app.plugins.getPlugin(id)) {
							await this.app.plugins.disablePlugin(id);
						}
						if (this.unloading) break;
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
							try {
								await this.app.plugins.enablePlugin(id);
							} catch (error: unknown) {
								console.error(`Quick Plugin Switcher could not start delayed plugin ${id}:`, error);
								if (!this.unloading) new Notice(`Could not start delayed plugin: ${pluginItem.name || id}. See console for details.`, 7000);
							}
						}, delay, id);
					} else {
						await this.app.plugins.enablePlugin(id);
					}
				}

			} catch (error: unknown) {
				failures.push(pluginItem.name || id);
				console.error(`Quick Plugin Switcher startup failed for ${id}:`, error);
			} finally {
				pluginItem.toUpdate = false;
			}

		}
		if (failures.length && !this.unloading) {
			new Notice(`QPS could not prepare ${failures.length} plugin(s): ${failures.join(', ')}. Other plugins were still processed. See console for details.`, 10000);
		}
	}

	addCommands(): void {
		this.addCommand({
			id: 'quick-plugin-switcher-modal',
			name: 'Open modal',
			callback: () => {
				void this.openQuickPluginSwitcherModal().catch((error: unknown) => {
					console.warn('Quick Plugin Switcher could not open the window:', error);
					new Notice('Could not open Quick Plugin Switcher. See console for details.', 4000);
				});
			}
		});

		this.addRibbonIcon(
			'toggle-right',
			'Quick Plugin Switcher',
			(_evt: MouseEvent): void => {
				void this.openQuickPluginSwitcherModal().catch((error: unknown) => {
					console.warn('Quick Plugin Switcher could not open the window:', error);
					new Notice('Could not open Quick Plugin Switcher. See console for details.', 4000);
				});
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
		// The community catalog is loaded lazily: warm it from the local cache (never from
		// the network) while the installed plugin list is refreshed, so that the official /
		// unofficial filters and the update actions work on the first opening too.
		const catalogReady = this.ensureCatalog();
		await this.installedUpdate();
		await catalogReady;
		if (this.unloading) return;
		const modal = this.openInstalledModal();
		focusSearchInput(10);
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
					clearTemporarySwitchState(plugin, pluginId);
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
					clearTemporarySwitchState(plugin, pluginId);
					const pluginItem = plugin.settings.installed[pluginId];

					if (
						pluginItem &&
						!plugin.immediatePluginEnables.has(pluginId) &&
						((pluginItem.delayed && pluginItem.time > 0) ||
							plugin.isPlatformDependent(pluginItem))
					) {
						if (plugin.isPlatformMismatch(pluginItem)) return;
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
		await this.updateInstalledPlugins();
		const stillInstalled = new Set(Object.keys(installed));

		for (const key of Object.keys(manifests)) {
			// plugin has been toggled from obsidian UI ? or if is delayed unabled
			if (stillInstalled.has(key)) {
				if (this.isPlatformMismatch(installed[key])) {
					if (isEnabled(this, key)) await this.app.plugins.disablePlugin(key);
				} else if (
					getTemporarySwitchState(this, key) === undefined &&
					isEnabled(this, key) !== installed[key].enabled
				) {
					if (
						!(
							installed[key].delayed || installed[key].isDesktopOnly ||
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
				if (manifests[key].authorUrl === undefined) delete installed[key].authorUrl;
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
			if (getEffectivePluginEnabled(this, installed[key])) {
				this.lengthEnabled++;
			} else {
				this.lengthDisabled++;
			}
		}
	}

	/**
	 * Fetches the community plugins registry, applies it to the settings (preserving
	 * groups/notes) and stores it in the catalog cache; exeAfterDelay persists the fetch date.
	 */
	async pluginsCommInfo(): Promise<boolean> {
		return await this.catalog.refreshFromNetwork();
	}

	/** Throttles community data refreshes for two minutes and coalesces concurrent requests. */
	exeAfterDelay = async (func: () => Promise<boolean>): Promise<boolean> => {
		if (this.communityInfoUpdate) return this.communityInfoUpdate;

		const currentTime = Date.now();
		if (currentTime - this.settings.lastFetchExe < 120000) {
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
		const raw: unknown = await this.loadData();
		const normalized = normalizeSettingsData(raw);
		if (normalized.repaired) {
			// Abort loading if backup fails: never let startup overwrite the only copy.
			const dir = this.manifest.dir;
			if (!dir) throw new Error('Cannot back up invalid QPS settings: plugin directory unavailable');
			const source = normalizePath(`${dir}/data.json`);
			const backup = normalizePath(`${dir}/data-before-repair-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
			await this.app.vault.adapter.write(backup, await this.app.vault.adapter.read(source));
			console.warn(`Quick Plugin Switcher repaired invalid settings; original saved to ${backup}`);
		}
		const saved = normalized.data;
		this.settings = {
			...DEFAULT_SETTINGS,
			installed: {},
			wasEnabled: [],
			groups: {},
			plugins: [],
			commPlugins: {},
			unofficialPluginRepos: {},
			unofficialPluginZipMode: {},
			groupsComm: {},
			...(saved ?? {})
		};
		this.settings.unofficialPluginRepos ??= {};
		this.settings.repositoryHistory = normalizeRepositoryHistory(this.settings.repositoryHistory);
		// Only small user-setting branches are compared; never serialize/traverse the catalog.
		this.startupSettingsChanged = normalized.repaired ||
			Object.keys(DEFAULT_SETTINGS).some((key) => key !== 'plugins' && !Object.hasOwn(saved, key)) ||
			saved.catalogFormatVersion !== DEFAULT_SETTINGS.catalogFormatVersion ||
			!sameSettingValue(saved.repositoryHistory, this.settings.repositoryHistory);
		this.settings.unofficialPluginZipMode ??= {};

		// Community catalog data lives outside data.json: keep the user part in memory and
		// re-apply an already loaded catalog, or keep a legacy inline catalog until the
		// migration to community-catalog.json has been verified.
		this.catalog.applyLoadedSettings(saved, this.settings);

		// Repair invalid values from older settings files instead of leaving a filter
		// selected that does not exist in the dropdown (older releases saved "All").
		if (!(Object.values(Filters) as string[]).includes(this.settings.filters)) {
			this.settings.filters = Filters.all;
		}
		if (!(Object.values(CommFilters) as string[]).includes(this.settings.filtersComm)) {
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
		await this.catalog.saveSettings();
	}
}
