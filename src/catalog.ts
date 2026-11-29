import { CATALOG_FORMAT_VERSION, COMMUNITY_CATALOG_VERSION } from './types/variables.ts';

/**
 * Community catalog storage.
 *
 * The official community-plugin catalog is public data (thousands of entries, several
 * megabytes) that used to live inside the plugin's data.json. Reading and
 * deserializing it dominated the plugin startup time, so it now lives in its own cache
 * file (`community-catalog.json`) which is loaded lazily: after the plugin finished
 * initializing, or on demand when a feature needs it.
 *
 * data.json keeps only user-owned data: preferences, installed plugins, groups, hidden
 * flags, note markers and the community-plugin customizations.
 *
 * Safety rules implemented here:
 * - A legacy inline catalog is written to the cache file and verified by reading it back
 *   *before* data.json is allowed to drop it. Until then data.json is written verbatim.
 * - Cache writes are serialized and go through a temporary file plus rename.
 * - A missing, corrupted or incompatible cache is rebuilt from the official registry.
 * - Cache loads never touch the network and never reject.
 */

/** One community plugin, as stored in the cache file (public data only). */
export interface CommunityCatalogEntry {
	id: string;
	name: string;
	description: string;
	author: string;
	repo: string;
	downloads: number;
	updated: number;
}

/** Content of `community-catalog.json`. */
export interface CommunityCatalogFile {
	version: number;
	fetchedAt: number;
	/** Official plugin ids in community-plugins.json order (used by the "Released" sort). */
	pluginIds: string[];
	plugins: Record<string, CommunityCatalogEntry>;
}

/** Normalized payloads of the official obsidian-releases registry files. */
export interface OfficialCatalogPayload {
	plugins: CommPlugin[];
	/** Per-plugin download/update counters. Per-version counters are not kept. */
	stats: Record<string, { downloads: number; updated: number }>;
}

/** Subset of the Obsidian vault adapter used for the cache file. */
export interface CatalogAdapter {
	read(normalizedPath: string): Promise<string>;
	write(normalizedPath: string, data: string): Promise<void>;
	rename?(normalizedPath: string, newPath: string): Promise<void>;
	remove?(normalizedPath: string): Promise<void>;
	exists?(normalizedPath: string): Promise<boolean>;
}

/** Everything the catalog manager needs from the plugin. */
export interface CommunityCatalogHost {
	/** Live plugin settings; the manager writes the merged catalog into them. */
	readonly settings: QPSSettings;
	/** Vault-relative cache path, or null when the plugin folder is unknown. */
	readonly catalogPath: string | null;
	readonly adapter: CatalogAdapter;
	/** Reads data.json (Obsidian `Plugin.loadData`). */
	loadData(): Promise<unknown>;
	/** Writes data.json (Obsidian `Plugin.saveData`). */
	saveData(data: unknown): Promise<void>;
	/** Fetches and normalizes the official registry; null when unavailable. */
	fetchOfficialCatalog(): Promise<OfficialCatalogPayload | null>;
}

/** Inline catalog found in a pre-9.2 data.json. */
export interface LegacyCatalogData {
	commPlugins: Record<string, PluginCommInfo>;
	pluginStats: Record<string, { downloads?: number; updated?: number }>;
	plugins: string[];
	fetchedAt: number;
}

/** User-owned part of a community plugin entry, as persisted in data.json. */
export interface PluginCommUserData {
	groupCommInfo?: PluginCommGroupInfo;
	hasNote?: boolean;
	/** Public metadata, only kept for plugins that are missing from the catalog. */
	name?: string;
	description?: string;
	author?: string;
	repo?: string;
	downloads?: number;
	updated?: number;
}

/** Shape of data.json. */
export type PersistedSettings = Omit<QPSSettings, 'commPlugins' | 'plugins'> & {
	/** 0 while a legacy inline catalog still has to be migrated. */
	catalogFormatVersion: number;
	commPlugins: Record<string, PluginCommUserData>;
	/** Only written while a legacy inline catalog is kept in data.json. */
	plugins?: string[];
};

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toFiniteNumber(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function toIdList(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	const ids: string[] = [];
	for (const item of value) {
		if (typeof item === 'string' && !ids.includes(item)) ids.push(item);
	}
	return ids;
}

/** Builds a catalog entry from loosely typed data, defaulting every public field. */
function normalizeCatalogEntry(id: string, value: unknown): CommunityCatalogEntry | null {
	if (!isRecord(value)) return null;
	return {
		id,
		name: typeof value.name === 'string' && value.name ? value.name : id,
		description: typeof value.description === 'string' ? value.description : '',
		author: typeof value.author === 'string' ? value.author : '',
		repo: typeof value.repo === 'string' ? value.repo : '',
		downloads: toFiniteNumber(value.downloads),
		updated: toFiniteNumber(value.updated)
	};
}

/** Validates a parsed cache file; returns null when it is missing, partial or incompatible. */
export function parseCommunityCatalog(raw: unknown): CommunityCatalogFile | null {
	if (!isRecord(raw)) return null;
	if (raw.version !== COMMUNITY_CATALOG_VERSION) return null;
	if (!Array.isArray(raw.pluginIds)) return null;
	if (!isRecord(raw.plugins)) return null;

	const pluginIds: string[] = [];
	const plugins: Record<string, CommunityCatalogEntry> = {};
	for (const id of raw.pluginIds) {
		if (typeof id !== 'string' || Object.hasOwn(plugins, id)) continue;
		const entry = normalizeCatalogEntry(id, raw.plugins[id]);
		if (!entry) continue;
		pluginIds.push(id);
		plugins[id] = entry;
	}

	if (pluginIds.length === 0) return null;
	return {
		version: COMMUNITY_CATALOG_VERSION,
		fetchedAt: toFiniteNumber(raw.fetchedAt),
		pluginIds,
		plugins
	};
}

/** Serializes a catalog for the cache file (compact: the file stays as small as possible). */
export function serializeCommunityCatalog(catalog: CommunityCatalogFile): string {
	return JSON.stringify(catalog);
}

/** Compares a cache file against the catalog that was supposed to be written. */
export function catalogFileMatches(raw: string, expected: CommunityCatalogFile): boolean {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return false;
	}
	const actual = parseCommunityCatalog(parsed);
	if (!actual) return false;
	if (actual.fetchedAt !== expected.fetchedAt) return false;
	if (actual.pluginIds.length !== expected.pluginIds.length) return false;
	for (let index = 0; index < expected.pluginIds.length; index++) {
		if (actual.pluginIds[index] !== expected.pluginIds[index]) return false;
	}
	for (const id of expected.pluginIds) {
		const wanted = expected.plugins[id];
		const stored = actual.plugins[id];
		if (!wanted || !stored) return false;
		if (
			stored.name !== wanted.name ||
			stored.description !== wanted.description ||
			stored.author !== wanted.author ||
			stored.repo !== wanted.repo ||
			stored.downloads !== wanted.downloads ||
			stored.updated !== wanted.updated
		) {
			return false;
		}
	}
	return true;
}

/** Detects a catalog that is still inlined in data.json. */
export function detectLegacyCatalog(saved: unknown): LegacyCatalogData | null {
	if (!isRecord(saved)) return null;
	// data.json written by this format explicitly marks itself: anything else is legacy.
	if (saved.catalogFormatVersion === CATALOG_FORMAT_VERSION) return null;

	const commPlugins = isRecord(saved.commPlugins) ? saved.commPlugins : {};
	const pluginStats = isRecord(saved.pluginStats) ? saved.pluginStats : {};
	const plugins = toIdList(saved.plugins);

	const hasPublicMetadata = Object.values(commPlugins).some(
		(entry) =>
			isRecord(entry) &&
			(typeof entry.name === 'string' || typeof entry.repo === 'string')
	);
	if (
		!hasPublicMetadata &&
		Object.keys(pluginStats).length === 0 &&
		plugins.length === 0
	) {
		return null;
	}

	return {
		commPlugins: commPlugins as Record<string, PluginCommInfo>,
		pluginStats: pluginStats as LegacyCatalogData['pluginStats'],
		plugins,
		fetchedAt: toFiniteNumber(saved.lastFetchExe)
	};
}

/** Builds the cache content from a legacy inline catalog. */
export function buildCatalogFromLegacy(legacy: LegacyCatalogData): CommunityCatalogFile {
	const orderedIds = legacy.plugins.length
		? legacy.plugins
		: Object.keys(legacy.commPlugins);

	const pluginIds: string[] = [];
	const plugins: Record<string, CommunityCatalogEntry> = {};
	for (const id of orderedIds) {
		if (Object.hasOwn(plugins, id)) continue;
		const source: Record<string, unknown> = isRecord(legacy.commPlugins[id])
			? legacy.commPlugins[id]
			: {};
		const stats: Record<string, unknown> = isRecord(legacy.pluginStats[id])
			? legacy.pluginStats[id]
			: {};
		const entry = normalizeCatalogEntry(id, {
			...stats,
			...source,
			downloads: source.downloads ?? stats.downloads,
			updated: source.updated ?? stats.updated
		});
		if (!entry) continue;
		pluginIds.push(id);
		plugins[id] = entry;
	}

	return {
		version: COMMUNITY_CATALOG_VERSION,
		fetchedAt: legacy.fetchedAt || Date.now(),
		pluginIds,
		plugins
	};
}

/** Normalizes community-plugins.json. */
export function normalizeOfficialPluginList(raw: unknown): CommPlugin[] | null {
	if (!Array.isArray(raw)) return null;
	const plugins: CommPlugin[] = [];
	for (const item of raw) {
		if (!isRecord(item)) continue;
		if (typeof item.id !== 'string' || !item.id) continue;
		plugins.push({
			id: item.id,
			name: typeof item.name === 'string' ? item.name : item.id,
			description: typeof item.description === 'string' ? item.description : '',
			author: typeof item.author === 'string' ? item.author : '',
			repo: typeof item.repo === 'string' ? item.repo : ''
		});
	}
	return plugins;
}

/** Normalizes community-plugin-stats.json, dropping the unused per-version counters. */
export function normalizeOfficialStats(
	raw: unknown
): Record<string, { downloads: number; updated: number }> {
	const stats: Record<string, { downloads: number; updated: number }> = {};
	if (!isRecord(raw)) return stats;
	for (const [id, value] of Object.entries(raw)) {
		if (!isRecord(value)) continue;
		stats[id] = {
			downloads: toFiniteNumber(value.downloads),
			updated: toFiniteNumber(value.updated)
		};
	}
	return stats;
}

/** Builds the cache content from freshly fetched official data. */
export function buildCatalogFromOfficialData(
	payload: OfficialCatalogPayload,
	previous?: CommunityCatalogFile
): CommunityCatalogFile {
	const pluginIds: string[] = [];
	const plugins: Record<string, CommunityCatalogEntry> = {};

	for (const plugin of payload.plugins) {
		if (Object.hasOwn(plugins, plugin.id)) continue;
		const stats = payload.stats[plugin.id];
		const previousEntry = previous?.plugins[plugin.id];
		pluginIds.push(plugin.id);
		plugins[plugin.id] = {
			id: plugin.id,
			name: plugin.name,
			description: plugin.description,
			author: plugin.author,
			repo: plugin.repo,
			downloads: stats?.downloads ?? previousEntry?.downloads ?? 0,
			updated: stats?.updated ?? previousEntry?.updated ?? 0
		};
	}

	return {
		version: COMMUNITY_CATALOG_VERSION,
		fetchedAt: Date.now(),
		pluginIds,
		plugins
	};
}

/** Fills every field of a community plugin entry so the UI never reads undefined. */
export function normalizeCommPluginEntry(id: string, value: unknown): PluginCommInfo {
	const source: Record<string, unknown> = isRecord(value) ? value : {};
	const groupInfo = isRecord(source.groupCommInfo) ? source.groupCommInfo : {};
	return {
		id,
		name: typeof source.name === 'string' && source.name ? source.name : id,
		description: typeof source.description === 'string' ? source.description : '',
		author: typeof source.author === 'string' ? source.author : '',
		repo: typeof source.repo === 'string' ? source.repo : '',
		downloads: toFiniteNumber(source.downloads),
		updated: toFiniteNumber(source.updated),
		groupCommInfo: {
			hidden: groupInfo.hidden === true,
			groupIndices: Array.isArray(groupInfo.groupIndices)
				? groupInfo.groupIndices.filter((index): index is number =>
						Number.isInteger(index)
					)
				: []
		},
		hasNote: source.hasNote === true
	};
}

/** Reads the user-owned community plugin data persisted in data.json. */
export function normalizeLoadedCommPlugins(raw: unknown): Record<string, PluginCommInfo> {
	const commPlugins: Record<string, PluginCommInfo> = {};
	if (!isRecord(raw)) return commPlugins;
	for (const [id, value] of Object.entries(raw)) {
		if (isRecord(value)) commPlugins[id] = normalizeCommPluginEntry(id, value);
	}
	return commPlugins;
}

/**
 * Merges a catalog into the settings: public metadata comes from the catalog, while
 * groups, hidden flags and note markers are taken from the user's own data. Plugins that
 * disappeared from the catalog are kept (with their metadata) instead of being dropped.
 */
export function mergeCatalogIntoSettings(
	settings: QPSSettings,
	catalog: CommunityCatalogFile
): void {
	const existing = settings.commPlugins ?? {};
	const merged: Record<string, PluginCommInfo> = {};

	for (const id of catalog.pluginIds) {
		const entry = catalog.plugins[id];
		if (!entry) continue;
		const userData = existing[id];
		merged[id] = {
			...entry,
			groupCommInfo: userData?.groupCommInfo
				? {
						hidden: userData.groupCommInfo.hidden === true,
						groupIndices: Array.isArray(userData.groupCommInfo.groupIndices)
							? [...userData.groupCommInfo.groupIndices]
							: []
					}
				: { hidden: false, groupIndices: [] },
			hasNote: userData?.hasNote === true
		};
	}

	// Keep customizations of plugins that are no longer part of the official catalog.
	for (const [id, entry] of Object.entries(existing)) {
		if (Object.hasOwn(merged, id)) continue;
		merged[id] = normalizeCommPluginEntry(id, entry);
	}

	settings.commPlugins = merged;
	settings.plugins = [...catalog.pluginIds];
}

/**
 * Projects the in-memory community plugin map onto what data.json should keep:
 * user customizations for catalogued plugins, plus the metadata of plugins that the
 * cache file does not cover. Default values are never written, so data.json stays small.
 */
export function projectCommPluginsForDataJson(
	commPlugins: Record<string, PluginCommInfo>,
	catalogIds: ReadonlySet<string> | null
): Record<string, PluginCommUserData> {
	const persisted: Record<string, PluginCommUserData> = {};

	for (const [id, entry] of Object.entries(commPlugins)) {
		if (!entry) continue;

		const groupIndices = Array.isArray(entry.groupCommInfo?.groupIndices)
			? entry.groupCommInfo.groupIndices
			: [];
		const hidden = entry.groupCommInfo?.hidden === true;

		const customization: PluginCommUserData = {};
		if (hidden || groupIndices.length > 0) {
			customization.groupCommInfo = { hidden, groupIndices: [...groupIndices] };
		}
		if (entry.hasNote === true) customization.hasNote = true;

		const metadata: PluginCommUserData = {};
		if (entry.name && entry.name !== id) metadata.name = entry.name;
		if (entry.description) metadata.description = entry.description;
		if (entry.author) metadata.author = entry.author;
		if (entry.repo) metadata.repo = entry.repo;
		if (entry.downloads > 0) metadata.downloads = entry.downloads;
		if (entry.updated > 0) metadata.updated = entry.updated;

		const covered = catalogIds !== null && catalogIds.has(id);
		if (
			Object.keys(customization).length === 0 &&
			(covered || Object.keys(metadata).length === 0)
		) {
			// Nothing user-owned to keep, and the cache file already knows this plugin.
			continue;
		}

		// Public metadata is only kept for plugins the cache file does not cover.
		persisted[id] = covered ? customization : { ...metadata, ...customization };
	}

	return persisted;
}

/**
 * Owns the community catalog lifecycle: lazy loading, one-time migration of the legacy
 * inline catalog, verified cache writes and the data.json projection.
 */
export class CommunityCatalogManager {
	private catalog: CommunityCatalogFile | null = null;
	private catalogPersisted = false;
	private legacy: LegacyCatalogData | null = null;
	private loadPromise: Promise<void> | null = null;
	private migrationPromise: Promise<void> | null = null;
	private writeChain: Promise<unknown> = Promise.resolve();

	constructor(private readonly host: CommunityCatalogHost) {}

	/** True when a catalog is available in memory. */
	get isLoaded(): boolean {
		return (this.catalog?.pluginIds.length ?? 0) > 0;
	}

	/** True while a legacy inline catalog still has to be written to the cache file. */
	get hasPendingMigration(): boolean {
		return this.legacy !== null;
	}

	getCatalog(): CommunityCatalogFile | null {
		return this.catalog;
	}

	/**
	 * Integrates a data.json payload that was just loaded (startup or external change).
	 * Must be called before any catalog access.
	 */
	applyLoadedSettings(saved: unknown, settings: QPSSettings): void {
		settings.commPlugins = normalizeLoadedCommPlugins(
			isRecord(saved) ? saved.commPlugins : undefined
		);
		settings.plugins = [];

		// An already available cache file wins over an inline copy: it cannot be older
		// than what this session verified, and rewriting it would risk a downgrade.
		if (this.catalog) {
			mergeCatalogIntoSettings(settings, this.catalog);
			return;
		}

		const legacy = detectLegacyCatalog(saved);
		const inline = legacy ? buildCatalogFromLegacy(legacy) : null;
		if (!legacy || !inline || inline.pluginIds.length === 0) {
			this.legacy = null;
			return;
		}

		// Keep the inline catalog usable in memory until it is safely cached.
		this.legacy = legacy;
		mergeCatalogIntoSettings(settings, inline);
	}

	/**
	 * Loads the catalog from the cache file. Concurrent calls share one read, the cache
	 * is preferred over the network and failures are logged instead of thrown so that a
	 * broken cache can never make the plugin unusable.
	 */
	async ensureCatalog(): Promise<void> {
		if (this.legacy) {
			try {
				await this.runMigration();
			} catch (error) {
				// The inline catalog stays in data.json (and in memory): nothing is lost and
				// the migration is retried on the next save or startup.
				console.error(
					'Quick Plugin Switcher could not migrate the community catalog to its cache file:',
					error
				);
			}
		}
		if (this.catalog) return;
		if (!this.loadPromise) {
			const load = this.loadCatalogFromCache().finally(() => {
				if (this.loadPromise === load) this.loadPromise = null;
			});
			this.loadPromise = load;
		}
		await this.loadPromise;
	}

	/** Fetches the official registry, applies it and stores it in the cache file. */
	async refreshFromNetwork(): Promise<boolean> {
		let payload: OfficialCatalogPayload | null = null;
		try {
			payload = await this.host.fetchOfficialCatalog();
		} catch (error) {
			console.error(
				'Quick Plugin Switcher failed to fetch the community catalog:',
				error
			);
			return false;
		}
		if (!payload) return false;

		const catalog = buildCatalogFromOfficialData(payload, this.catalog ?? undefined);
		if (catalog.pluginIds.length === 0) {
			console.error('Quick Plugin Switcher received an empty community catalog.');
			return false;
		}

		mergeCatalogIntoSettings(this.host.settings, catalog);
		this.catalog = catalog;
		try {
			await this.persistCatalog(catalog);
			this.catalogPersisted = true;
		} catch (error) {
			console.error(
				'Quick Plugin Switcher could not store the community catalog cache:',
				error
			);
			return false;
		}
		return true;
	}

	/**
	 * Builds the data.json payload. The catalog is only dropped from data.json once it is
	 * safely stored in the cache file (or when there is nothing public to lose); otherwise
	 * data.json keeps everything it had, so a failed write can never lose data.
	 */
	buildPersistedSettings(settings: QPSSettings): PersistedSettings {
		const { pluginStats: _legacyStats, ...rest } = settings as QPSSettings & {
			pluginStats?: unknown;
		};
		const { plugins: _pluginIds, commPlugins: _commPlugins, ...scalars } = rest;

		const canDropCatalog =
			!this.legacy && (this.catalog === null || this.catalogPersisted);
		if (!canDropCatalog) {
			return {
				...scalars,
				catalogFormatVersion: 0,
				commPlugins: settings.commPlugins,
				plugins: settings.plugins
			};
		}

		const catalogIds = this.catalog ? new Set(this.catalog.pluginIds) : null;
		return {
			...scalars,
			catalogFormatVersion: CATALOG_FORMAT_VERSION,
			commPlugins: projectCommPluginsForDataJson(settings.commPlugins, catalogIds)
		};
	}

	/**
	 * Saves data.json. A pending migration is completed first: if it fails, the payload
	 * still contains the whole inline catalog, so nothing can be lost.
	 */
	async saveSettings(): Promise<void> {
		if (this.legacy) {
			try {
				await this.runMigration();
			} catch (error) {
				console.error(
					'Quick Plugin Switcher kept the community catalog inside data.json because the cache could not be written:',
					error
				);
			}
		}
		await this.host.saveData(this.buildPersistedSettings(this.host.settings));
	}

	/** Runs the one-time legacy migration; concurrent calls share the same attempt. */
	async migrateLegacyCatalog(): Promise<void> {
		if (!this.legacy) return;
		await this.runMigration();
	}

	/** Forgets the in-memory state (plugin unload). */
	reset(): void {
		this.catalog = null;
		this.catalogPersisted = false;
		this.legacy = null;
		this.loadPromise = null;
		this.migrationPromise = null;
	}

	private async runMigration(): Promise<void> {
		if (!this.legacy) return;
		if (!this.migrationPromise) {
			const migration = this.migrateLegacyCatalogOnce().finally(() => {
				if (this.migrationPromise === migration) this.migrationPromise = null;
			});
			this.migrationPromise = migration;
		}
		await this.migrationPromise;
	}

	private async migrateLegacyCatalogOnce(): Promise<void> {
		const legacy = this.legacy;
		if (!legacy) return;

		const existing = await this.readCatalogFile();
		if (existing) {
			this.catalog = existing;
			this.catalogPersisted = true;
			this.legacy = null;
			mergeCatalogIntoSettings(this.host.settings, existing);
			return;
		}

		const catalog = buildCatalogFromLegacy(legacy);
		if (catalog.pluginIds.length === 0) {
			this.legacy = null;
			return;
		}

		// Throws when the cache cannot be written: data.json must then stay untouched.
		await this.persistCatalog(catalog);
		this.catalog = catalog;
		this.catalogPersisted = true;
		this.legacy = null;
		mergeCatalogIntoSettings(this.host.settings, catalog);
	}

	private async loadCatalogFromCache(): Promise<void> {
		try {
			const stored = await this.readCatalogFile();
			if (!stored) return;
			this.catalog = stored;
			this.catalogPersisted = true;
			mergeCatalogIntoSettings(this.host.settings, stored);
		} catch (error) {
			console.error(
				'Quick Plugin Switcher could not load the community catalog cache:',
				error
			);
		}
	}

	private async readCatalogFile(): Promise<CommunityCatalogFile | null> {
		const path = this.host.catalogPath;
		if (!path) return null;

		let raw: string;
		try {
			raw = await this.host.adapter.read(path);
		} catch {
			return null;
		}

		let parsed: unknown;
		try {
			parsed = JSON.parse(raw);
		} catch {
			console.warn(
				'Quick Plugin Switcher found a corrupted community catalog cache; it will be rebuilt.'
			);
			return null;
		}

		const catalog = parseCommunityCatalog(parsed);
		if (!catalog) {
			console.warn(
				'Quick Plugin Switcher found an incompatible community catalog cache; it will be rebuilt.'
			);
			return null;
		}
		return catalog;
	}

	/** Serializes cache writes and stores the catalog through a temporary file. */
	async persistCatalog(catalog: CommunityCatalogFile): Promise<void> {
		const write = this.writeChain.then(() => this.writeCatalogFile(catalog));
		// Keep the chain usable even when a write fails.
		this.writeChain = write.then(
			() => undefined,
			() => undefined
		);
		await write;
	}

	private async writeCatalogFile(catalog: CommunityCatalogFile): Promise<void> {
		const path = this.host.catalogPath;
		if (!path) {
			throw new Error('The community catalog cache location is unavailable.');
		}

		const { adapter } = this.host;
		const serialized = serializeCommunityCatalog(catalog);
		const temporaryPath = `${path}.tmp`;

		try {
			await adapter.write(temporaryPath, serialized);
			const written = await adapter.read(temporaryPath);
			if (!catalogFileMatches(written, catalog)) {
				throw new Error(
					'The community catalog cache could not be verified after writing.'
				);
			}

			if (adapter.rename) {
				try {
					await adapter.rename(temporaryPath, path);
				} catch {
					// Some adapters cannot replace an existing file: fall back to a direct write.
					await adapter.write(path, serialized);
					await this.removeQuietly(temporaryPath);
				}
			} else {
				await adapter.write(path, serialized);
				await this.removeQuietly(temporaryPath);
			}
		} catch (error) {
			await this.removeQuietly(temporaryPath);
			throw error;
		}

		const stored = await adapter.read(path);
		if (!catalogFileMatches(stored, catalog)) {
			throw new Error('The community catalog cache could not be verified after writing.');
		}
	}

	private async removeQuietly(path: string): Promise<void> {
		try {
			await this.host.adapter.remove?.(path);
		} catch {
			// Best effort: a leftover temporary file is overwritten by the next write.
		}
	}
}
