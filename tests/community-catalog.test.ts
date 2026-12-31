/**
 * Community catalog tests.
 *
 * Covers the data.json / community-catalog.json split: legacy migration, size reduction,
 * preservation of user customizations (including orphaned plugins), failure safety,
 * missing/corrupted caches, concurrent loads, saves during a load, external settings
 * reloads and the invariants the UI relies on with and without a loaded catalog.
 *
 * Run with: yarn tsx --test tests/community-catalog.test.ts
 */
import assert from 'node:assert/strict';
import {
	CATALOG_FORMAT_VERSION,
	COMMUNITY_CATALOG_FILENAME,
	COMMUNITY_CATALOG_VERSION,
	DEFAULT_SETTINGS
} from '../src/types/variables.ts';
import {
	CommunityCatalogManager,
	buildCatalogFromLegacy,
	buildCatalogFromOfficialData,
	catalogFileMatches,
	detectLegacyCatalog,
	mergeCatalogIntoSettings,
	normalizeLoadedCommPlugins,
	normalizeOfficialStats,
	parseCommunityCatalog,
	projectCommPluginsForDataJson,
	serializeCommunityCatalog,
	type CatalogAdapter,
	type CommunityCatalogFile,
	type CommunityCatalogHost,
	type OfficialCatalogPayload
} from '../src/catalog.ts';

/** Size of the generated catalog, representative of the public registry. */
const CATALOG_SIZE = 9000;
/** Number of generated versions per plugin in the legacy stats payload. */
const LEGACY_VERSION_COUNT = 20;
const PLUGIN_DIR = '.obsidian/plugins/quick-plugin-switcher';
const CATALOG_PATH = `${PLUGIN_DIR}/${COMMUNITY_CATALOG_FILENAME}`;

const warnings: string[] = [];
const originalWarn = console.warn;
console.warn = (...args: unknown[]): void => {
	warnings.push(args.map(String).join(' '));
};

let failures = 0;
let passed = 0;

async function test(name: string, run: () => Promise<void> | void): Promise<void> {
	try {
		await run();
		passed++;
		console.log(`  ✓ ${name}`);
	} catch (error) {
		failures++;
		console.error(`  ✗ ${name}`);
		console.error(`    ${error instanceof Error ? error.message : String(error)}`);
	}
}

const sleep = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

/** In-memory vault adapter with injectable failures and latency. */
class FakeVault {
	files = new Map<string, string>();
	reads: string[] = [];
	writes: string[] = [];
	renames: [string, string][] = [];
	failWrites = false;
	failReads = false;
	corruptWrittenContent: ((data: string) => string) | null = null;
	readDelayMs = 0;

	adapter: CatalogAdapter = {
		read: async (path: string): Promise<string> => {
			this.reads.push(path);
			if (this.readDelayMs > 0) await sleep(this.readDelayMs);
			if (this.failReads) throw new Error('read failed');
			const content = this.files.get(path);
			if (content === undefined) throw new Error('file not found');
			return content;
		},
		write: async (path: string, data: string): Promise<void> => {
			this.writes.push(path);
			if (this.failWrites) throw new Error('disk full');
			this.files.set(
				path,
				this.corruptWrittenContent ? this.corruptWrittenContent(data) : data
			);
		},
		rename: async (from: string, to: string): Promise<void> => {
			this.renames.push([from, to]);
			const content = this.files.get(from);
			if (content === undefined) throw new Error('file not found');
			this.files.delete(from);
			this.files.set(to, content);
		},
		remove: async (path: string): Promise<void> => {
			this.files.delete(path);
		},
		exists: async (path: string): Promise<boolean> => this.files.has(path)
	};
}

/** Plugin stand-in: data.json plus the catalog cache on a fake vault. */
class FakeHost implements CommunityCatalogHost {
	settings: QPSSettings = { ...DEFAULT_SETTINGS };
	readonly vault = new FakeVault();
	readonly catalogPath = CATALOG_PATH;

	get adapter(): CatalogAdapter {
		return this.vault.adapter;
	}
	dataJson: string | null = null;
	savedPayloads: unknown[] = [];
	fetchResult: OfficialCatalogPayload | null = null;
	fetchCalls = 0;
	readonly manager = new CommunityCatalogManager(this);

	async loadData(): Promise<unknown> {
		return this.dataJson === null ? null : JSON.parse(this.dataJson);
	}

	async saveData(data: unknown): Promise<void> {
		this.savedPayloads.push(data);
		this.dataJson = JSON.stringify(data);
	}

	async fetchOfficialCatalog(): Promise<OfficialCatalogPayload | null> {
		this.fetchCalls++;
		return this.fetchResult;
	}

	/** Mirrors QuickPluginSwitcher.loadSettings(): defaults, then catalog integration. */
	loadSettings(
		saved: unknown = this.dataJson === null ? null : JSON.parse(this.dataJson)
	): void {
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
			...((saved as Partial<QPSSettings> | null) ?? {})
		};
		this.manager.applyLoadedSettings(saved, this.settings);
	}
}

interface GeneratedPlugin {
	id: string;
	name: string;
	description: string;
	author: string;
	repo: string;
	downloads: number;
	updated: number;
}

/** Deterministic catalog of the requested size, with realistic field lengths. */
function generatePlugins(size = CATALOG_SIZE): GeneratedPlugin[] {
	const plugins: GeneratedPlugin[] = [];
	for (let index = 0; index < size; index++) {
		const slug = `sample-plugin-${index.toString().padStart(5, '0')}`;
		plugins.push({
			id: slug,
			name: `Sample Plugin ${index}`,
			description:
				'A reasonably long description that mirrors the average community plugin ' +
				`entry, generated for plugin number ${index} of the test catalog.`,
			author: `author-${index % 350}`,
			repo: `author-${index % 350}/obsidian-${slug}`,
			downloads: 1000 + ((index * 7919) % 900000),
			updated: 1600000000000 + index * 3600000
		});
	}
	return plugins;
}

/** Builds a pre-9.2 data.json: full catalog, stats with per-version counters, user data. */
function buildLegacyDataJson(plugins: GeneratedPlugin[]): string {
	const commPlugins: Record<string, unknown> = {};
	const pluginStats: Record<string, unknown> = {};

	plugins.forEach((plugin, index) => {
		commPlugins[plugin.id] = {
			...plugin,
			groupCommInfo:
				index % 45 === 0
					? { hidden: index % 90 === 0, groupIndices: [1 + (index % 4)] }
					: { hidden: false, groupIndices: [] },
			hasNote: index % 300 === 0
		};

		const stats: Record<string, number> = {
			downloads: plugin.downloads,
			updated: plugin.updated
		};
		for (let version = 0; version < LEGACY_VERSION_COUNT; version++) {
			stats[`1.${version}.0`] = Math.floor(plugin.downloads / (version + 2));
		}
		pluginStats[plugin.id] = stats;
	});

	return JSON.stringify({
		...DEFAULT_SETTINGS,
		catalogFormatVersion: undefined,
		installed: {
			'local-plugin': {
				id: 'local-plugin',
				name: 'Local Plugin',
				version: '1.0.0',
				minAppVersion: '1.0.0',
				description: 'installed outside of the catalog',
				author: 'me',
				isDesktopOnly: false,
				enabled: true,
				groupInfo: { hidden: false, groupIndices: [2], groupWasEnabled: false },
				delayed: false,
				time: 0
			}
		},
		groups: {
			1: { name: 'Group 1', delayed: false, time: 0, applied: false, hidden: false }
		},
		groupsComm: { 2: { name: 'Comm group 2', hidden: false } },
		numberOfGroupsComm: 4,
		unofficialPluginRepos: { 'local-plugin': 'me/local-plugin' },
		unofficialPluginZipMode: { 'local-plugin': true },
		commPluginsNotesFolder: 'Notes/Plugins',
		lastFetchExe: 1700000000000,
		commPlugins,
		pluginStats,
		plugins: plugins.map((plugin) => plugin.id)
	});
}

function newHost(): FakeHost {
	return new FakeHost();
}

async function main(): Promise<void> {
	const plugins = generatePlugins();
	const legacyDataJson = buildLegacyDataJson(plugins);
	const legacySize = Buffer.byteLength(legacyDataJson);
	console.log(
		`Generated legacy data.json for ${plugins.length} plugins: ${(legacySize / 1024 / 1024).toFixed(2)} MB`
	);

	await test('legacy detection recognizes an inlined catalog and ignores the new format', () => {
		const legacy = detectLegacyCatalog(JSON.parse(legacyDataJson));
		assert.ok(legacy, 'the legacy payload must be detected');
		assert.equal(legacy.plugins.length, CATALOG_SIZE);
		assert.equal(Object.keys(legacy.pluginStats).length, CATALOG_SIZE);

		const fresh = detectLegacyCatalog(null);
		assert.equal(fresh, null, 'a missing data.json is not a legacy catalog');

		const current = detectLegacyCatalog({
			...DEFAULT_SETTINGS,
			catalogFormatVersion: CATALOG_FORMAT_VERSION,
			commPlugins: { 'sample-plugin-00001': { name: 'kept', repo: 'a/b' } }
		});
		assert.equal(current, null, 'a marked data.json is never migrated again');
	});

	await test('migration moves the catalog to community-catalog.json and slims data.json', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();

		assert.equal(host.manager.hasPendingMigration, true, 'migration must be pending');
		assert.equal(
			host.settings.plugins.length,
			CATALOG_SIZE,
			'the inline catalog stays usable in memory'
		);

		await host.manager.migrateLegacyCatalog();

		assert.equal(host.manager.hasPendingMigration, false, 'migration completed');
		assert.ok(host.vault.files.has(CATALOG_PATH), 'the cache file must exist');
		assert.equal(host.manager.isLoaded, true, 'the catalog is available in memory');

		const stored = parseCommunityCatalog(JSON.parse(host.vault.files.get(CATALOG_PATH)!));
		assert.ok(stored, 'the cache file must parse');
		assert.equal(stored.pluginIds.length, CATALOG_SIZE);
		assert.equal(stored.plugins['sample-plugin-00042'].repo, plugins[42].repo);
		assert.equal(stored.plugins['sample-plugin-00042'].downloads, plugins[42].downloads);
		assert.equal(
			Object.keys(stored.plugins['sample-plugin-00042']).length,
			7,
			'per-version counters must not be kept'
		);

		await host.manager.saveSettings();
		const payload = host.savedPayloads.at(-1) as Record<string, unknown>;
		assert.equal(
			payload.catalogFormatVersion,
			CATALOG_FORMAT_VERSION,
			'data.json is marked as migrated'
		);
		assert.equal(
			payload.plugins,
			undefined,
			'the official id list is not persisted anymore'
		);
		assert.equal(
			payload.pluginStats,
			undefined,
			'the stats map is not persisted anymore'
		);

		const slimSize = Buffer.byteLength(JSON.stringify(payload));
		assert.ok(
			slimSize < legacySize / 100,
			`data.json must shrink drastically (${slimSize} bytes vs ${legacySize})`
		);
		const cacheSize = Buffer.byteLength(host.vault.files.get(CATALOG_PATH)!);
		console.log(
			`    data.json: ${(legacySize / 1024 / 1024).toFixed(2)} MB -> ${(slimSize / 1024).toFixed(1)} KB` +
				` | community-catalog.json: ${(cacheSize / 1024 / 1024).toFixed(2)} MB`
		);

		// A second startup with the migrated files must not migrate again.
		const restarted = newHost();
		restarted.dataJson = host.dataJson;
		restarted.vault.files.set(CATALOG_PATH, host.vault.files.get(CATALOG_PATH)!);
		restarted.loadSettings();
		assert.equal(restarted.manager.hasPendingMigration, false, 'no second migration');
		assert.equal(
			restarted.settings.plugins.length,
			0,
			'the catalog is not loaded at startup'
		);
		await restarted.manager.ensureCatalog();
		assert.equal(
			restarted.settings.plugins.length,
			CATALOG_SIZE,
			'lazy load restores the catalog'
		);
	});

	await test('groups, notes and every other customization survive the migration', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();
		await host.manager.migrateLegacyCatalog();
		await host.manager.saveSettings();

		const payload = host.savedPayloads.at(-1) as Record<string, unknown>;
		const commPlugins = payload.commPlugins as Record<string, Record<string, unknown>>;

		assert.deepEqual(payload.groups, {
			1: { name: 'Group 1', delayed: false, time: 0, applied: false, hidden: false }
		});
		assert.deepEqual(payload.groupsComm, { 2: { name: 'Comm group 2', hidden: false } });
		assert.equal(payload.numberOfGroupsComm, 4);
		assert.equal(payload.commPluginsNotesFolder, 'Notes/Plugins');
		assert.deepEqual(payload.unofficialPluginRepos, {
			'local-plugin': 'me/local-plugin'
		});
		assert.deepEqual(payload.unofficialPluginZipMode, { 'local-plugin': true });
		assert.ok(payload.installed, 'installed plugins are kept');
		assert.equal(payload.lastFetchExe, 1700000000000);

		const grouped = Object.values(commPlugins).filter(
			(entry) =>
				((entry.groupCommInfo as { groupIndices?: number[] } | undefined)?.groupIndices
					?.length ?? 0) > 0
		);
		assert.equal(
			grouped.length,
			Math.ceil(CATALOG_SIZE / 45),
			'every group assignment is kept'
		);
		const hidden = Object.values(commPlugins).filter(
			(entry) =>
				(entry.groupCommInfo as { hidden?: boolean } | undefined)?.hidden === true
		);
		assert.equal(
			hidden.length,
			Math.ceil(CATALOG_SIZE / 90),
			'every hidden flag is kept'
		);
		const noted = Object.values(commPlugins).filter((entry) => entry.hasNote === true);
		assert.equal(
			noted.length,
			Math.ceil(CATALOG_SIZE / 300),
			'every note marker is kept'
		);

		// Entries without customization are not stored at all: they are public data.
		const expectedIds = new Set(
			plugins
				.filter((_plugin, index) => index % 45 === 0 || index % 300 === 0)
				.map((plugin) => plugin.id)
		);
		assert.equal(
			Object.keys(commPlugins).length,
			expectedIds.size,
			'only customized plugins remain in data.json'
		);
		assert.deepEqual(Object.keys(commPlugins).sort(), [...expectedIds].sort());
		for (const entry of Object.values(commPlugins)) {
			assert.equal(
				entry.repo,
				undefined,
				'public metadata is not duplicated in data.json'
			);
			assert.equal(
				entry.downloads,
				undefined,
				'counters are not duplicated in data.json'
			);
		}

		// The in-memory view still exposes the merged data the UI expects.
		assert.equal(
			host.settings.commPlugins['sample-plugin-00045'].groupCommInfo.groupIndices[0],
			2
		);
		assert.equal(host.settings.commPlugins['sample-plugin-00045'].repo, plugins[45].repo);
		assert.equal(host.settings.commPlugins['sample-plugin-00000'].hasNote, true);
	});

	await test('plugins that disappeared from the catalog are not dropped', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();
		await host.manager.migrateLegacyCatalog();

		// A customized plugin that the next registry refresh no longer knows.
		const orphanId = 'sample-plugin-00045';
		delete host.settings.commPlugins[orphanId];
		host.settings.commPlugins['removed-from-catalog'] = {
			id: 'removed-from-catalog',
			name: 'Removed From Catalog',
			description: 'still mine',
			author: 'someone',
			repo: 'someone/removed-from-catalog',
			downloads: 42,
			updated: 1650000000000,
			groupCommInfo: { hidden: true, groupIndices: [3] },
			hasNote: true
		};
		host.settings.plugins = host.settings.plugins.filter((id) => id !== orphanId);

		const persisted = projectCommPluginsForDataJson(
			host.settings.commPlugins,
			new Set(host.settings.plugins)
		);
		assert.deepEqual(persisted['removed-from-catalog'], {
			name: 'Removed From Catalog',
			description: 'still mine',
			author: 'someone',
			repo: 'someone/removed-from-catalog',
			downloads: 42,
			updated: 1650000000000,
			groupCommInfo: { hidden: true, groupIndices: [3] },
			hasNote: true
		});

		// Reloading that data.json without a catalog keeps the orphan entry intact.
		const restarted = newHost();
		restarted.dataJson = JSON.stringify({
			...DEFAULT_SETTINGS,
			catalogFormatVersion: CATALOG_FORMAT_VERSION,
			commPlugins: persisted
		});
		restarted.loadSettings();
		const orphan = restarted.settings.commPlugins['removed-from-catalog'];
		assert.equal(orphan.name, 'Removed From Catalog');
		assert.equal(orphan.repo, 'someone/removed-from-catalog');
		assert.deepEqual(orphan.groupCommInfo, { hidden: true, groupIndices: [3] });
		assert.equal(orphan.hasNote, true);
	});

	await test('a failed cache write keeps the previous data.json untouched', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();

		host.vault.failWrites = true;
		await assert.rejects(
			() => host.manager.migrateLegacyCatalog(),
			/atomic-write|disk full/,
			'the migration must report the failure'
		);
		assert.equal(host.manager.hasPendingMigration, true, 'the migration stays pending');
		assert.equal(
			host.vault.files.has(CATALOG_PATH),
			false,
			'no partial cache file is left behind'
		);

		// saveSettings must not slim data.json while the catalog could not be cached.
		await host.manager.saveSettings();
		const payload = host.savedPayloads.at(-1) as Record<string, unknown>;
		assert.equal(payload.catalogFormatVersion, 0, 'data.json stays in the legacy format');
		assert.equal(
			payload.commPlugins && Object.keys(payload.commPlugins).length,
			CATALOG_SIZE
		);
		assert.equal(
			(payload.commPlugins as Record<string, Record<string, unknown>>)[
				'sample-plugin-00001'
			].repo,
			plugins[1].repo,
			'the public metadata is still in data.json'
		);
		assert.ok(
			Array.isArray(payload.plugins),
			'the official id list is still in data.json'
		);
		assert.equal(
			Buffer.byteLength(JSON.stringify(payload)) > legacySize / 2,
			true,
			'data.json is not slimmed down'
		);

		// Once the disk works again, the same data migrates without any loss.
		host.vault.failWrites = false;
		await host.manager.migrateLegacyCatalog();
		assert.equal(host.manager.hasPendingMigration, false);
		assert.equal(host.manager.isLoaded, true);
	});

	await test('a failing migration never blocks the interface', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();
		host.vault.failWrites = true;

		// ensureCatalog must resolve: the inline catalog stays available in memory.
		await host.manager.ensureCatalog();
		assert.equal(host.manager.isLoaded, false, 'no cache could be written');
		assert.equal(
			host.manager.hasPendingMigration,
			true,
			'the migration is still pending'
		);
		assert.equal(
			host.settings.plugins.length,
			CATALOG_SIZE,
			'the inline catalog is still usable'
		);
		assert.equal(host.settings.commPlugins['sample-plugin-00042'].repo, plugins[42].repo);

		// Every later call retries the migration instead of failing forever.
		host.vault.failWrites = false;
		await host.manager.ensureCatalog();
		assert.equal(host.manager.isLoaded, true);
		assert.equal(host.manager.hasPendingMigration, false);
		assert.equal(host.vault.files.has(CATALOG_PATH), true);
	});

	await test('a fetched catalog that cannot be cached stays inside data.json', async () => {
		const host = newHost();
		host.loadSettings(null);
		host.fetchResult = {
			plugins: plugins.slice(0, 25).map((plugin) => ({
				id: plugin.id,
				name: plugin.name,
				description: plugin.description,
				author: plugin.author,
				repo: plugin.repo
			})),
			stats: {}
		};
		host.vault.failWrites = true;

		assert.equal(
			await host.manager.refreshFromNetwork(),
			false,
			'the refresh is reported as failed'
		);
		assert.equal(
			host.manager.isLoaded,
			true,
			'the fresh catalog is still usable this session'
		);

		await host.manager.saveSettings();
		const payload = host.savedPayloads.at(-1) as Record<string, unknown>;
		assert.equal(payload.catalogFormatVersion, 0, 'data.json keeps the catalog inline');
		assert.equal(Object.keys(payload.commPlugins as object).length, 25);
		assert.equal(
			(payload.commPlugins as Record<string, Record<string, unknown>>)[
				'sample-plugin-00003'
			].repo,
			plugins[3].repo
		);
		assert.equal((payload.plugins as string[]).length, 25);
	});

	await test('a corrupted cache file is reported, ignored and rebuilt', async () => {
		const host = newHost();
		host.vault.files.set(CATALOG_PATH, '{"version":1,"pluginIds":["sample-plugin-00001"');
		host.loadSettings(null);

		await host.manager.ensureCatalog();
		assert.equal(host.manager.isLoaded, false, 'a corrupted cache is not usable');
		assert.equal(host.settings.plugins.length, 0);
		assert.ok(
			warnings.some((warning) => warning.includes('corrupted')),
			'the corruption is reported in the console'
		);

		// The catalog is rebuilt from the official registry.
		host.fetchResult = {
			plugins: plugins.map((plugin) => ({
				id: plugin.id,
				name: plugin.name,
				description: plugin.description,
				author: plugin.author,
				repo: plugin.repo
			})),
			stats: normalizeOfficialStats(
				Object.fromEntries(
					plugins.map((plugin) => [
						plugin.id,
						{ downloads: plugin.downloads, updated: plugin.updated, '1.0.0': 12 }
					])
				)
			)
		};
		assert.equal(await host.manager.refreshFromNetwork(), true);
		assert.equal(host.manager.isLoaded, true);
		assert.equal(host.settings.plugins.length, CATALOG_SIZE);
		assert.equal(
			host.settings.commPlugins['sample-plugin-00007'].downloads,
			plugins[7].downloads
		);
		assert.ok(host.vault.files.get(CATALOG_PATH), 'the rebuilt cache is stored');
		assert.equal(
			host.vault.writes.includes(`${CATALOG_PATH}.tmp`),
			true,
			'writes go through a temporary file'
		);
		assert.deepEqual(host.vault.renames.at(-1), [`${CATALOG_PATH}.tmp`, CATALOG_PATH]);
	});

	await test('an incompatible cache version is rejected instead of half-applied', async () => {
		const host = newHost();
		const catalog = buildCatalogFromLegacy(
			detectLegacyCatalog(JSON.parse(legacyDataJson))!
		);
		host.vault.files.set(
			CATALOG_PATH,
			JSON.stringify({ ...catalog, version: COMMUNITY_CATALOG_VERSION + 7 })
		);
		host.loadSettings(null);
		await host.manager.ensureCatalog();
		assert.equal(host.manager.isLoaded, false);
		assert.equal(
			host.settings.commPlugins && Object.keys(host.settings.commPlugins).length,
			0
		);
		assert.ok(warnings.some((warning) => warning.includes('incompatible')));
	});

	await test('a missing cache degrades gracefully and never blocks on the network', async () => {
		const host = newHost();
		host.loadSettings(null);
		assert.equal(host.fetchCalls, 0);
		await host.manager.ensureCatalog();
		assert.equal(host.manager.isLoaded, false);
		assert.equal(host.fetchCalls, 0, 'ensureCatalog must not touch the network');
		assert.deepEqual(host.settings.commPlugins, {});
		assert.deepEqual(host.settings.plugins, []);

		// Offline recovery attempt: reported, not thrown.
		assert.equal(await host.manager.refreshFromNetwork(), false);
		assert.equal(host.manager.isLoaded, false);
	});

	await test('concurrent ensureCatalog calls share a single cache read', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();
		await host.manager.migrateLegacyCatalog();

		const restarted = newHost();
		restarted.dataJson = host.dataJson;
		restarted.vault.files.set(CATALOG_PATH, host.vault.files.get(CATALOG_PATH)!);
		restarted.loadSettings();
		restarted.vault.readDelayMs = 40;

		const loads = await Promise.all([
			restarted.manager.ensureCatalog(),
			restarted.manager.ensureCatalog(),
			restarted.manager.ensureCatalog(),
			restarted.manager.ensureCatalog(),
			restarted.manager.ensureCatalog()
		]);
		assert.equal(loads.length, 5);
		assert.equal(restarted.vault.reads.length, 1, 'the cache is read once');
		assert.equal(restarted.manager.isLoaded, true);
		assert.equal(restarted.settings.plugins.length, CATALOG_SIZE);
	});

	await test('saves during a cache load never lose user data', async () => {
		const host = newHost();
		host.dataJson = JSON.stringify({
			...DEFAULT_SETTINGS,
			catalogFormatVersion: CATALOG_FORMAT_VERSION,
			commPlugins: {
				'sample-plugin-00045': {
					groupCommInfo: { hidden: false, groupIndices: [2] },
					hasNote: true
				}
			}
		});
		const cache = buildCatalogFromLegacy(
			detectLegacyCatalog(JSON.parse(legacyDataJson))!
		);
		host.vault.files.set(CATALOG_PATH, serializeCommunityCatalog(cache));
		host.loadSettings();
		host.vault.readDelayMs = 60;

		const loading = host.manager.ensureCatalog();
		await host.manager.saveSettings();
		const duringLoad = host.savedPayloads.at(-1) as {
			commPlugins: Record<string, unknown>;
		};
		assert.deepEqual(duringLoad.commPlugins, {
			'sample-plugin-00045': {
				groupCommInfo: { hidden: false, groupIndices: [2] },
				hasNote: true
			}
		});

		await loading;
		host.vault.readDelayMs = 0;
		await host.manager.saveSettings();
		const afterLoad = host.savedPayloads.at(-1) as {
			commPlugins: Record<string, Record<string, unknown>>;
		};
		assert.deepEqual(afterLoad.commPlugins, {
			'sample-plugin-00045': {
				groupCommInfo: { hidden: false, groupIndices: [2] },
				hasNote: true
			}
		});
		assert.equal(host.settings.commPlugins['sample-plugin-00045'].repo, plugins[45].repo);
	});

	await test('saves wait for a pending migration before slimming data.json', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();
		// Slow cache writes: data.json must never be slimmed before they complete.
		const originalWrite = host.vault.adapter.write;
		const originalRename = host.vault.adapter.rename!;
		const events: string[] = [];
		host.vault.adapter = {
			...host.vault.adapter,
			write: async (path: string, data: string): Promise<void> => {
				await sleep(30);
				await originalWrite(path, data);
				events.push(`write:${path}`);
			},
			rename: async (from: string, to: string): Promise<void> => {
				await originalRename(from, to);
				events.push(`rename:${to}`);
			}
		};

		const saving = host.manager.saveSettings();
		await saving;

		assert.deepEqual(
			events,
			[`write:${CATALOG_PATH}.tmp`, `rename:${CATALOG_PATH}`],
			'the cache is written and verified before data.json is slimmed'
		);
		const payload = host.savedPayloads.at(-1) as Record<string, unknown>;
		assert.equal(payload.catalogFormatVersion, CATALOG_FORMAT_VERSION);
		assert.equal(
			payload.plugins,
			undefined,
			'data.json is slimmed once the cache is verified'
		);
		assert.ok(
			host.vault.files.get(CATALOG_PATH)!.length > 1_000_000,
			'the cache file holds the whole catalog'
		);
	});

	await test('an external settings reload keeps the catalog and applies the new user data', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();
		await host.manager.migrateLegacyCatalog();

		// Another device rewrote data.json (already in the new format) with new group data.
		host.dataJson = JSON.stringify({
			...DEFAULT_SETTINGS,
			catalogFormatVersion: CATALOG_FORMAT_VERSION,
			numberOfGroupsComm: 3,
			commPlugins: {
				'sample-plugin-00045': {
					groupCommInfo: { hidden: false, groupIndices: [1, 3] },
					hasNote: true
				}
			}
		});
		host.loadSettings();

		assert.equal(
			host.manager.hasPendingMigration,
			false,
			'no migration is triggered again'
		);
		assert.equal(host.settings.plugins.length, CATALOG_SIZE, 'the catalog is re-applied');
		assert.deepEqual(host.settings.commPlugins['sample-plugin-00045'].groupCommInfo, {
			hidden: false,
			groupIndices: [1, 3]
		});
		assert.equal(host.settings.commPlugins['sample-plugin-00045'].hasNote, true);
		assert.equal(host.settings.commPlugins['sample-plugin-00045'].name, plugins[45].name);
		assert.equal(host.settings.numberOfGroupsComm, 3);
	});

	await test('a legacy data.json coming back does not downgrade the cache file', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();
		await host.manager.migrateLegacyCatalog();
		const cacheBefore = host.vault.files.get(CATALOG_PATH)!;

		host.loadSettings(JSON.parse(legacyDataJson));
		assert.equal(
			host.manager.hasPendingMigration,
			false,
			'the cache file wins over the inline copy'
		);
		await host.manager.migrateLegacyCatalog();
		assert.equal(
			host.vault.files.get(CATALOG_PATH),
			cacheBefore,
			'the cache file is not rewritten'
		);
		assert.equal(host.settings.plugins.length, CATALOG_SIZE);
	});

	await test('the UI invariants hold with and without a loaded catalog', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();
		await host.manager.migrateLegacyCatalog();
		await host.manager.saveSettings();

		// Startup: the catalog is not loaded yet.
		const restarted = newHost();
		restarted.dataJson = host.dataJson;
		restarted.vault.files.set(CATALOG_PATH, host.vault.files.get(CATALOG_PATH)!);
		restarted.loadSettings();

		assert.equal(
			restarted.settings.plugins.length,
			0,
			'official ids are unknown before the lazy load'
		);
		for (const entry of Object.values(restarted.settings.commPlugins)) {
			// Every entry stays renderable: no undefined metadata even without a catalog.
			assert.equal(typeof entry.name, 'string');
			assert.equal(typeof entry.author, 'string');
			assert.equal(typeof entry.description, 'string');
			assert.equal(typeof entry.repo, 'string');
			assert.equal(typeof entry.downloads, 'number');
			assert.equal(typeof entry.updated, 'number');
			assert.deepEqual(Object.keys(entry.groupCommInfo).sort(), [
				'groupIndices',
				'hidden'
			]);
			assert.equal(typeof entry.hasNote, 'boolean');
		}

		await restarted.manager.ensureCatalog();
		assert.equal(
			restarted.settings.plugins.length,
			CATALOG_SIZE,
			'official ids are restored in order'
		);
		assert.equal(restarted.settings.plugins[0], plugins[0].id);
		assert.equal(
			restarted.settings.plugins[CATALOG_SIZE - 1],
			plugins[CATALOG_SIZE - 1].id
		);
		const sample = restarted.settings.commPlugins['sample-plugin-00123'];
		assert.equal(sample.name, plugins[123].name);
		assert.equal(sample.repo, plugins[123].repo);
		assert.ok(sample.downloads > 0);
		assert.ok(sample.updated > 0);
		// Customizations survive the round trip through the slim data.json.
		assert.deepEqual(
			restarted.settings.commPlugins['sample-plugin-00045'].groupCommInfo,
			{
				hidden: false,
				groupIndices: [1 + (45 % 4)]
			}
		);
		assert.equal(restarted.settings.commPlugins['sample-plugin-00300'].hasNote, true);
	});

	await test('written cache files are verified and tampering is detected', async () => {
		const catalog = buildCatalogFromLegacy(
			detectLegacyCatalog(JSON.parse(legacyDataJson))!
		);
		const serialized = serializeCommunityCatalog(catalog);
		assert.equal(catalogFileMatches(serialized, catalog), true);
		assert.equal(
			catalogFileMatches(serialized.slice(0, serialized.length - 1), catalog),
			false,
			'truncated content is rejected'
		);
		assert.equal(
			catalogFileMatches(
				serialized.replace('sample-plugin-00001', 'sample-plugin-99999'),
				catalog
			),
			false,
			'a single altered id is rejected'
		);
		assert.equal(
			catalogFileMatches(serialized.replace('"version":1', '"version":2'), catalog),
			false,
			'a wrong version is rejected'
		);
		assert.equal(catalogFileMatches('not json', catalog), false);

		const host = newHost();
		host.vault.corruptWrittenContent = (data) =>
			data.slice(0, Math.floor(data.length / 2));
		await assert.rejects(
			() => host.manager.persistCatalog(catalog),
			/verified/,
			'a silently truncated write is detected'
		);
	});

	await test('a fresh install writes no catalog and fetches it on demand', async () => {
		const host = newHost();
		host.loadSettings(null);
		assert.equal(host.manager.hasPendingMigration, false);
		await host.manager.ensureCatalog();
		assert.equal(host.manager.isLoaded, false);
		await host.manager.saveSettings();
		const payload = host.savedPayloads.at(-1) as Record<string, unknown>;
		assert.equal(payload.catalogFormatVersion, CATALOG_FORMAT_VERSION);
		assert.deepEqual(payload.commPlugins, {});
		assert.equal(
			host.vault.files.has(CATALOG_PATH),
			false,
			'no cache file is written before a fetch'
		);

		host.fetchResult = {
			plugins: plugins.slice(0, 10).map((plugin) => ({
				id: plugin.id,
				name: plugin.name,
				description: plugin.description,
				author: plugin.author,
				repo: plugin.repo
			})),
			stats: {}
		};
		assert.equal(await host.manager.refreshFromNetwork(), true);
		assert.equal(host.settings.plugins.length, 10);
		assert.ok(host.vault.files.has(CATALOG_PATH));
	});

	await test('merging follows the catalog and keeps customizations outside of it', () => {
		const legacy = detectLegacyCatalog(JSON.parse(legacyDataJson))!;
		const settings = {
			...DEFAULT_SETTINGS,
			commPlugins: normalizeLoadedCommPlugins(legacy.commPlugins)
		} as QPSSettings;
		const catalog = buildCatalogFromLegacy(legacy);
		mergeCatalogIntoSettings(settings, catalog);
		assert.equal(settings.commPlugins['sample-plugin-00090'].groupCommInfo.hidden, true);

		const smaller: CommunityCatalogFile = {
			...catalog,
			pluginIds: catalog.pluginIds.slice(0, 100),
			plugins: Object.fromEntries(
				Object.entries(catalog.plugins).filter(
					([id]) => catalog.pluginIds.indexOf(id) < 100
				)
			)
		};
		mergeCatalogIntoSettings(settings, smaller);
		assert.equal(
			settings.plugins.length,
			100,
			'the official id list follows the catalog'
		);
		assert.equal(settings.commPlugins['sample-plugin-00090'].groupCommInfo.hidden, true);
		assert.ok(
			settings.commPlugins['sample-plugin-00500'],
			'customized plugins outside the new catalog are preserved'
		);
	});

	await test('cache writes are serialized', async () => {
		const host = newHost();
		const catalog = buildCatalogFromLegacy(
			detectLegacyCatalog(JSON.parse(legacyDataJson))!
		);
		let active = 0;
		let maxActive = 0;
		const originalWrite = host.vault.adapter.write;
		host.vault.adapter = {
			...host.vault.adapter,
			write: async (path: string, data: string): Promise<void> => {
				active++;
				maxActive = Math.max(maxActive, active);
				await sleep(15);
				await originalWrite(path, data);
				active--;
			}
		};
		await Promise.all([
			host.manager.persistCatalog(catalog),
			host.manager.persistCatalog(catalog),
			host.manager.persistCatalog(catalog)
		]);
		assert.equal(maxActive, 1, 'cache writes must not overlap');
		assert.equal(
			host.vault.files.has(`${CATALOG_PATH}.tmp`),
			false,
			'no temporary file is left behind'
		);
	});

	await test('an unusable catalog location keeps everything inside data.json', async () => {
		const host = newHost();
		host.dataJson = legacyDataJson;
		host.loadSettings();
		// Simulate a plugin folder that cannot be resolved.
		Object.defineProperty(host, 'catalogPath', { value: null });

		await host.manager.saveSettings();
		const payload = host.savedPayloads.at(-1) as Record<string, unknown>;
		assert.equal(
			payload.catalogFormatVersion,
			0,
			'no slimming without a usable cache location'
		);
		assert.equal(Object.keys(payload.commPlugins as object).length, CATALOG_SIZE);
	});

	console.log(`\n${passed} passed, ${failures} failed`);
	console.warn = originalWarn;
	if (failures > 0) process.exit(1);
}

await main();
