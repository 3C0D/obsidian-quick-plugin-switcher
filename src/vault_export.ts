import {
	type App,
	ButtonComponent,
	FileSystemAdapter,
	Modal,
	Notice,
	Platform,
	type PluginManifest,
	Setting,
	SuggestModal
} from 'obsidian';
import { compare, valid } from 'semver';
import type QuickPluginSwitcher from './main.ts';
import {
	getPluginFolderPath,
	isCommunityPluginCatalogLoaded,
	isDevelopmentFolder,
	isUnofficialPlugin,
	SELF_PLUGIN_ID
} from './modal_utils.ts';
import { isPluginPlatformDependent } from './platform_policy.ts';
import { isValidPluginId } from './plugin_id.ts';
import { confirm } from './secondary_modals.ts';
import {
	chooseKnownVault,
	getKnownVaultEntries,
	isKnownVaultOpen
} from './vault_chooser.ts';

export type ExportVersionStatus =
	| 'missing'
	| 'same'
	| 'upgrade'
	| 'downgrade'
	| 'unknown';

export type ExportPluginOrigin = 'official' | 'unofficial' | 'unknown';

export interface ExportPluginCandidate {
	id: string;
	name: string;
	sourceVersion: string;
	targetVersion: string | null;
	existsInTarget: boolean;
	status: ExportVersionStatus;
	origin: ExportPluginOrigin;
	sourceDir: string;
	isSelf: boolean;
	isDev: boolean;
	/** True when the source plugin folder contains a data.json to copy. */
	hasSourceData: boolean;
}

export interface ExportFs {
	existsSync(targetPath: string): boolean;
	statSync(targetPath: string): { isDirectory(): boolean };
	lstatSync(targetPath: string): {
		isDirectory(): boolean;
		isFile(): boolean;
		isSymbolicLink(): boolean;
	};
	readdirSync(targetPath: string): string[];
	readFileSync(targetPath: string, encoding: 'utf-8'): string;
	writeFileSync(targetPath: string, data: string, encoding?: 'utf-8'): void;
	mkdirSync(targetPath: string, options?: { recursive?: boolean }): void;
	copyFileSync(src: string, dest: string): void;
	renameSync(oldPath: string, newPath: string): void;
	rmSync(targetPath: string, options?: { recursive?: boolean; force?: boolean }): void;
}

export interface ExportPath {
	join(...paths: string[]): string;
	basename(targetPath: string): string;
}

const QPS_CATALOG_CACHE_FILE = 'community-catalog.json';
const QPS_REPAIR_BACKUP_PREFIX = 'data-before-repair-';
const CONFIG_DIR_MARKERS = [
	'plugins',
	'app.json',
	'appearance.json',
	'core-plugins.json',
	'community-plugins.json',
	'workspace.json'
];
const IGNORED_DOT_DIRS = new Set(['.git', '.github', '.trash', '.vscode', '.idea']);

/** Detects Obsidian configuration folders directly inside a vault root (`.obsidian` first). */
export function findVaultConfigFolders(
	fs: ExportFs,
	path: ExportPath,
	vaultRoot: string
): string[] {
	let entries: string[];
	try {
		entries = fs.readdirSync(vaultRoot);
	} catch {
		return [];
	}
	const found: string[] = [];
	for (const name of entries) {
		if (!name.startsWith('.') || IGNORED_DOT_DIRS.has(name)) continue;
		const fullPath = path.join(vaultRoot, name);
		try {
			if (!fs.statSync(fullPath).isDirectory()) continue;
			const isObsidianConfig =
				name === '.obsidian' ||
				CONFIG_DIR_MARKERS.some((marker) => fs.existsSync(path.join(fullPath, marker)));
			if (isObsidianConfig) found.push(fullPath);
		} catch {
			// Skip unreadable entries.
		}
	}
	return found.sort((left, right) => {
		const leftBase = path.basename(left);
		const rightBase = path.basename(right);
		if (leftBase === '.obsidian' && rightBase !== '.obsidian') return -1;
		if (rightBase === '.obsidian' && leftBase !== '.obsidian') return 1;
		return leftBase.localeCompare(rightBase, undefined, { sensitivity: 'base' });
	});
}

interface ConfigFolderChoice {
	path: string | null;
	label: string;
}

/** null = browse manually; undefined = cancelled. */
export function chooseVaultConfigFolder(
	app: App,
	configPaths: string[],
	path: ExportPath
): Promise<string | null | undefined> {
	return new Promise((resolve) => {
		class ConfigFolderChooser extends SuggestModal<ConfigFolderChoice> {
			private selected = false;
			getSuggestions(query: string): ConfigFolderChoice[] {
				const lower = query.toLowerCase();
				return [
					...configPaths
						.map((value) => ({ path: value, label: path.basename(value) || value }))
						.filter((choice) => choice.label.toLowerCase().includes(lower)),
					{ path: null, label: 'Choose another folder…' }
				];
			}
			renderSuggestion(choice: ConfigFolderChoice, el: HTMLElement): void {
				el.createDiv({ text: choice.label });
				if (choice.path) {
					el.createDiv({ text: choice.path, cls: 'setting-item-description' });
				}
			}
			onChooseSuggestion(choice: ConfigFolderChoice): void {
				this.selected = true;
				resolve(choice.path);
			}
			onClose(): void {
				super.onClose();
				queueMicrotask(() => {
					if (!this.selected) resolve(undefined);
				});
			}
		}
		const chooser = new ConfigFolderChooser(app);
		chooser.setPlaceholder('Multiple configuration folders found — choose one');
		chooser.open();
	});
}

/** Excludes VCS internals and QPS-only cache/backup files from exported plugin folders. */
export function shouldSkipExportEntry(
	pluginId: string,
	entryName: string,
	isRoot: boolean
): boolean {
	if (entryName === '.git') return true;
	if (isRoot && pluginId === SELF_PLUGIN_ID) {
		if (entryName === QPS_CATALOG_CACHE_FILE) return true;
		if (entryName.startsWith(QPS_REPAIR_BACKUP_PREFIX) && entryName.endsWith('.json')) {
			return true;
		}
	}
	return false;
}

/** Compares source plugin version against an optional version installed in the target vault. */
export function compareExportVersions(
	sourceVersion: string,
	targetVersion: string | null
): ExportVersionStatus {
	if (targetVersion === null) return 'missing';
	const sourceValid = valid(sourceVersion);
	const targetValid = valid(targetVersion);
	if (sourceValid && targetValid) {
		const diff = compare(sourceValid, targetValid);
		if (diff === 0) return 'same';
		return diff > 0 ? 'upgrade' : 'downgrade';
	}
	return sourceVersion.trim() === targetVersion.trim() ? 'same' : 'unknown';
}

function readTargetManifestVersion(
	fs: ExportFs,
	path: ExportPath,
	targetPluginDir: string
): string | null {
	const manifestPath = path.join(targetPluginDir, 'manifest.json');
	if (!fs.existsSync(manifestPath)) return null;
	try {
		const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
		if (
			parsed &&
			typeof parsed === 'object' &&
			'version' in parsed &&
			typeof parsed.version === 'string' &&
			parsed.version.trim().length > 0
		) {
			return parsed.version.trim();
		}
	} catch {
		return null;
	}
	return null;
}

/** True when a plugin folder holds a data.json file; tolerant of unreadable folders. */
export function hasSourceDataFile(fs: ExportFs, path: ExportPath, sourceDir: string): boolean {
	try {
		const dataPath = path.join(sourceDir, 'data.json');
		return fs.existsSync(dataPath) && !fs.statSync(dataPath).isDirectory();
	} catch {
		return false;
	}
}

/** Builds the sorted list of exportable plugins, with QPS pinned first. */
export function inspectExportCandidates(
	fs: ExportFs,
	path: ExportPath,
	manifests: Record<string, PluginManifest>,
	resolveSourceDir: (pluginId: string) => string | null,
	targetPluginsDir: string,
	checkDevFolder: (dir: string) => boolean = isDevelopmentFolder,
	classifyOrigin: (pluginId: string) => ExportPluginOrigin = () => 'unknown'
): ExportPluginCandidate[] {
	const candidates: ExportPluginCandidate[] = [];
	for (const [id, manifest] of Object.entries(manifests)) {
		if (!isValidPluginId(id)) continue;
		const sourceDir = resolveSourceDir(id);
		if (!sourceDir) continue;
		try {
			if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) continue;
		} catch {
			continue;
		}
		const targetDir = path.join(targetPluginsDir, id);
		let existsInTarget = false;
		try {
			existsInTarget = fs.existsSync(targetDir);
		} catch {
			existsInTarget = false;
		}
		const targetVersion = existsInTarget
			? readTargetManifestVersion(fs, path, targetDir)
			: null;
		const sourceVersion = (manifest.version ?? '').trim() || '0.0.0';
		const status: ExportVersionStatus = existsInTarget
			? targetVersion === null
				? 'unknown'
				: compareExportVersions(sourceVersion, targetVersion)
			: 'missing';
		candidates.push({
			id,
			name: manifest.name || id,
			sourceVersion,
			targetVersion,
			existsInTarget,
			status,
			origin: classifyOrigin(id),
			sourceDir,
			isSelf: id === SELF_PLUGIN_ID,
			isDev: checkDevFolder(sourceDir),
			hasSourceData: hasSourceDataFile(fs, path, sourceDir)
		});
	}

	return candidates.sort((left, right) => {
		if (left.isSelf !== right.isSelf) return left.isSelf ? -1 : 1;
		return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
	});
}

/**
 * True when QPS will run in the target vault and is itself enabled there. Startup rules
 * (delayed or platform-bound plugins) only belong to a QPS that actually manages startup.
 */
export function qpsRulesWillBeInTarget(
	qpsPresentInTarget: boolean,
	targetEnabledIds: ReadonlySet<string>
): boolean {
	return qpsPresentInTarget && targetEnabledIds.has(SELF_PLUGIN_ID);
}

/**
 * Computes whether an exported plugin should be listed in the target vault's
 * community-plugins.json based on its saved startup state (ignoring temporary switches).
 * Delayed or platform-bound plugins stay out of community-plugins.json when QPS will
 * manage startup in the target vault.
 */
export function computeExportTargetEnabledState(
	pluginId: string,
	installedItem: Pick<PluginInstalled, 'enabled' | 'delayed' | 'time'> | undefined,
	isPlatformDependent: boolean,
	inSourceEnabledPlugins: boolean,
	qpsWillBeInTarget: boolean
): boolean {
	const savedEnabled = installedItem ? installedItem.enabled : inSourceEnabledPlugins;
	if (!savedEnabled) return false;
	if (pluginId === SELF_PLUGIN_ID) return true;
	const managedByQps =
		installedItem !== undefined &&
		((installedItem.delayed && installedItem.time > 0) || isPlatformDependent);
	if (managedByQps && qpsWillBeInTarget) return false;
	return true;
}

/**
 * Atomically updates only the exported plugin IDs inside target community-plugins.json,
 * leaving all other entries and their ordering untouched.
 */
export function syncTargetCommunityPlugins(
	fs: ExportFs,
	path: ExportPath,
	targetConfigPath: string,
	states: ReadonlyMap<string, boolean>
): void {
	const filePath = path.join(targetConfigPath, 'community-plugins.json');
	let current: string[] = [];
	if (fs.existsSync(filePath)) {
		const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
		if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === 'string')) {
			throw new Error('community-plugins.json is not a valid JSON string array.');
		}
		current = [...parsed];
	}
	const next = current.filter((id) => !states.has(id) || states.get(id) === true);
	const present = new Set(next);
	for (const [id, shouldEnable] of states) {
		if (shouldEnable && !present.has(id)) {
			next.push(id);
			present.add(id);
		}
	}
	const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	const tempPath = `${filePath}.qps-export-tmp-${nonce}`;
	try {
		fs.writeFileSync(tempPath, `${JSON.stringify(next, null, 2)}\n`, 'utf-8');
		fs.renameSync(tempPath, filePath);
	} catch (error) {
		try {
			if (fs.existsSync(tempPath)) fs.rmSync(tempPath, { force: true });
		} catch {
			// Best-effort temp cleanup.
		}
		throw error;
	}
}

/**
 * Reads enabled plugin IDs from a vault's community-plugins.json, plus any delayed
 * or platform-bound plugins marked enabled in source QPS data.json (which QPS keeps
 * out of community-plugins.json).
 */
export function readVaultEnabledPluginIds(
	fs: ExportFs,
	path: ExportPath,
	configPath: string
): Set<string> {
	const enabled = new Set<string>();
	const filePath = path.join(configPath, 'community-plugins.json');
	try {
		if (fs.existsSync(filePath)) {
			const parsed: unknown = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
			if (Array.isArray(parsed)) {
				for (const entry of parsed) {
					if (typeof entry === 'string') enabled.add(entry);
				}
			}
		}
	} catch {
		// Ignore malformed community-plugins.json and fall back to partial data.
	}

	const qpsDataPath = path.join(configPath, 'plugins', SELF_PLUGIN_ID, 'data.json');
	try {
		if (fs.existsSync(qpsDataPath)) {
			const parsed: unknown = JSON.parse(fs.readFileSync(qpsDataPath, 'utf-8'));
			const installed =
				parsed && typeof parsed === 'object' && 'installed' in parsed
					? parsed.installed
					: null;
			if (installed && typeof installed === 'object' && !Array.isArray(installed)) {
				for (const [id, rawItem] of Object.entries(installed as Record<string, unknown>)) {
					if (!rawItem || typeof rawItem !== 'object') continue;
					const item = rawItem as {
						enabled?: unknown;
						delayed?: unknown;
						time?: unknown;
						isDesktopOnly?: unknown;
						target?: unknown;
					};
					if (item.enabled !== true) continue;
					const isDelayed =
						item.delayed === true && typeof item.time === 'number' && item.time > 0;
					const isPlatform = isPluginPlatformDependent({
						isDesktopOnly: item.isDesktopOnly === true,
						target: typeof item.target === 'number' ? item.target : undefined
					});
					if (isDelayed || isPlatform) enabled.add(id);
				}
			}
		}
	} catch {
		// Ignore unreadable source QPS data.json.
	}

	return enabled;
}

/** Reads the source QPS settings and returns Map<id, delay in seconds> for plugins with an active startup delay. */
export function readVaultDelayedPluginIds(
	fs: ExportFs,
	path: ExportPath,
	configPath: string
): Map<string, number> {
	const delayed = new Map<string, number>();
	const qpsDataPath = path.join(configPath, 'plugins', SELF_PLUGIN_ID, 'data.json');
	try {
		if (fs.existsSync(qpsDataPath)) {
			const parsed: unknown = JSON.parse(fs.readFileSync(qpsDataPath, 'utf-8'));
			const installed =
				parsed && typeof parsed === 'object' && 'installed' in parsed
					? parsed.installed
					: null;
			if (installed && typeof installed === 'object' && !Array.isArray(installed)) {
				for (const [id, rawItem] of Object.entries(installed as Record<string, unknown>)) {
					if (!rawItem || typeof rawItem !== 'object') continue;
					const item = rawItem as { delayed?: unknown; time?: unknown };
					if (item.delayed !== true) continue;
					if (typeof item.time !== 'number') continue;
					if (!Number.isFinite(item.time) || item.time <= 0) continue;
					delayed.set(id, item.time);
				}
			}
		}
	} catch {
		// Ignore unreadable source QPS data.json.
	}
	return delayed;
}

function copyDirectoryContents(
	fs: ExportFs,
	path: ExportPath,
	sourceDir: string,
	destDir: string,
	pluginId: string,
	isRoot: boolean,
	skipRootDataJson: boolean
): void {
	fs.mkdirSync(destDir, { recursive: true });
	for (const entryName of fs.readdirSync(sourceDir)) {
		if (shouldSkipExportEntry(pluginId, entryName, isRoot)) continue;
		if (isRoot && skipRootDataJson && entryName.toLowerCase() === 'data.json') continue;
		const srcPath = path.join(sourceDir, entryName);
		const destPath = path.join(destDir, entryName);
		const stat = fs.lstatSync(srcPath);
		// Skip symlinks to avoid leaking external files or looping indefinitely.
		if (stat.isSymbolicLink()) continue;
		if (stat.isDirectory()) {
			copyDirectoryContents(fs, path, srcPath, destPath, pluginId, false, false);
		} else if (stat.isFile()) {
			fs.copyFileSync(srcPath, destPath);
		}
	}
}

export interface CopyPluginDirectoryOptions {
	/** When false, skips source root data.json and preserves any existing target data.json. */
	copyData?: boolean;
}

/**
 * Copies a plugin directory through a sibling temporary folder and backup rename
 * so an I/O failure never leaves a half-written plugin in the target vault.
 */
export function copyPluginDirectoryAtomic(
	fs: ExportFs,
	path: ExportPath,
	sourceDir: string,
	targetDir: string,
	pluginId: string,
	options: CopyPluginDirectoryOptions = {}
): void {
	const skipRootDataJson = options.copyData === false;
	const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
	const tempDir = `${targetDir}.qps-export-tmp-${nonce}`;
	const backupDir = `${targetDir}.qps-export-bak-${nonce}`;
	let movedExistingToBackup = false;

	try {
		copyDirectoryContents(fs, path, sourceDir, tempDir, pluginId, true, skipRootDataJson);
		if (skipRootDataJson) {
			const existingDataPath = path.join(targetDir, 'data.json');
			if (fs.existsSync(existingDataPath) && fs.lstatSync(existingDataPath).isFile()) {
				fs.copyFileSync(existingDataPath, path.join(tempDir, 'data.json'));
			}
		}
		if (fs.existsSync(targetDir)) {
			fs.renameSync(targetDir, backupDir);
			movedExistingToBackup = true;
		}
		fs.renameSync(tempDir, targetDir);
		if (movedExistingToBackup) {
			try {
				fs.rmSync(backupDir, { recursive: true, force: true });
			} catch (cleanupError) {
				console.warn(
					`Quick Plugin Switcher exported ${pluginId}, but could not remove backup folder:`,
					cleanupError
				);
			}
		}
	} catch (error) {
		try {
			if (fs.existsSync(tempDir)) {
				fs.rmSync(tempDir, { recursive: true, force: true });
			}
		} catch {
			// Best-effort temp cleanup.
		}
		if (movedExistingToBackup && !fs.existsSync(targetDir) && fs.existsSync(backupDir)) {
			try {
				fs.renameSync(backupDir, targetDir);
			} catch (restoreError) {
				console.error(
					`Quick Plugin Switcher could not restore previous folder for ${pluginId}:`,
					restoreError
				);
			}
		}
		throw error;
	}
}

export function formatStatusBadge(
	candidate: Pick<
		ExportPluginCandidate,
		'existsInTarget' | 'status' | 'sourceVersion' | 'targetVersion'
	>,
	newerLabel = 'Target is newer'
): {
	text: string;
	cls: string;
} {
	if (!candidate.existsInTarget) {
		return { text: 'New', cls: 'qps-export-badge-new' };
	}
	switch (candidate.status) {
		case 'upgrade':
			return {
				text: `Installed · Update ${candidate.targetVersion} → ${candidate.sourceVersion}`,
				cls: 'qps-export-badge-upgrade'
			};
		case 'downgrade':
			return {
				text: `⚠ ${newerLabel} (${candidate.targetVersion} > ${candidate.sourceVersion})`,
				cls: 'qps-export-badge-downgrade'
			};
		case 'same':
			return {
				text: `Installed (${candidate.targetVersion ?? candidate.sourceVersion})`,
				cls: 'qps-export-badge-same'
			};
		default:
			return {
				text: candidate.targetVersion
					? `Installed (${candidate.targetVersion})`
					: 'Installed',
				cls: 'qps-export-badge-same'
			};
	}
}

function buildQpsExistsMessage(
	candidate: ExportPluginCandidate,
	vaultLabel: string
): string {
	// The dialog already offers Cancel / Overwrite and the data checkbox below, so the message
	// only says what would be replaced - no "Continue?", no duplicated settings wording.
	if (!candidate.targetVersion) {
		return `Quick Plugin Switcher is already installed in "${vaultLabel}".`;
	}
	if (candidate.status === 'same') {
		return (
			`Quick Plugin Switcher is already installed in "${vaultLabel}" ` +
			`(${candidate.targetVersion}, same version).`
		);
	}
	if (candidate.status === 'downgrade') {
		return (
			`Quick Plugin Switcher is already installed in "${vaultLabel}" ` +
			`(${candidate.targetVersion} > ${candidate.sourceVersion}): exporting would downgrade it.`
		);
	}
	return (
		`Quick Plugin Switcher is already installed in "${vaultLabel}" ` +
		`(${candidate.targetVersion} → ${candidate.sourceVersion}).`
	);
}

/**
 * Describes the overwrite before it happens. Data is no longer a single choice:
 * the message states how many of the existing plugins will get their data replaced.
 */
function buildOverwriteConfirmMessage(
	existingSelected: ExportPluginCandidate[],
	vaultLabel: string,
	dataIds: ReadonlySet<string>
): string {
	const downgrades = existingSelected.filter((item) => item.status === 'downgrade');
	const includesQps = existingSelected.some((item) => item.isSelf);
	const namesPreview = existingSelected
		.slice(0, 6)
		.map((item) => {
			if (item.status === 'downgrade' && item.targetVersion) {
				return `⚠ ${item.name} (${item.sourceVersion} < ${item.targetVersion})`;
			}
			return item.name;
		})
		.join(', ');
	const remainder =
		existingSelected.length > 6 ? ` (+${existingSelected.length - 6} more)` : '';
	const parts: string[] = [
		`Overwrite ${existingSelected.length} installed plugin${existingSelected.length === 1 ? '' : 's'} in "${vaultLabel}": ${namesPreview}${remainder}?`
	];
	if (includesQps) {
		parts.push('Includes Quick Plugin Switcher.');
	}
	if (downgrades.length > 0) {
		parts.push(`${downgrades.length} would be downgraded.`);
	}
	const withData = existingSelected.filter((item) => dataIds.has(item.id)).length;
	const keptData = existingSelected.length - withData;
	if (withData > 0) {
		parts.push(
			`Data will be replaced for ${withData} of them (${keptData} will keep the target data.json).`
		);
	} else {
		parts.push('The target data.json files will be kept.');
	}
	if (existingSelected.some((item) => item.isSelf) && dataIds.has(existingSelected.find((item) => item.isSelf)!.id)) {
		parts.push('This replaces Quick Plugin Switcher settings in the target vault.');
	}
	return parts.join(' ');
}

export interface VaultExportRunOptions {
	app: App;
	plugin: QuickPluginSwitcher;
	targetPluginsDir: string;
	targetConfigPath: string;
	targetVaultLabel: string;
	targetIsOpen: boolean;
	chosen: ExportPluginCandidate[];
	dataIds: ReadonlySet<string>;
	syncEnabledState: boolean;
}

export interface VaultExportRunResult {
	exported: ExportPluginCandidate[];
	failed: string[];
}

/**
 * Copies the chosen plugins and syncs the target enabled state, then reports the outcome.
 * Shared by the export modal and by the silent "Export only QPS" shortcut.
 */
async function runVaultExport(options: VaultExportRunOptions): Promise<VaultExportRunResult> {
	const { app, plugin, targetPluginsDir, targetConfigPath } = options;
	const fs = window.require('fs') as ExportFs;
	const path = window.require('path') as ExportPath;

	const exported: ExportPluginCandidate[] = [];
	const failed: string[] = [];
	try {
		fs.mkdirSync(targetPluginsDir, { recursive: true });
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.error('Could not create target plugins directory:', error);
		new Notice(`Could not prepare target plugins folder: ${message}`, 5000);
		return { exported, failed };
	}

	for (const candidate of options.chosen) {
		const targetDir = path.join(targetPluginsDir, candidate.id);
		try {
			copyPluginDirectoryAtomic(fs, path, candidate.sourceDir, targetDir, candidate.id, {
				copyData: options.dataIds.has(candidate.id)
			});
			exported.push(candidate);
		} catch (error) {
			console.error(`Failed to export plugin ${candidate.id}:`, error);
			failed.push(candidate.name);
		}
	}

	// The state sync must never swallow the outcome: the files are already copied, so the notice
	// and the caller's cleanup run whatever happens to community-plugins.json.
	let syncError = '';
	if (options.syncEnabledState && exported.length > 0) {
		try {
			const qpsPresentInTarget =
				exported.some((item) => item.isSelf) ||
				fs.existsSync(path.join(targetPluginsDir, SELF_PLUGIN_ID));
			const targetEnabledIds = readVaultEnabledPluginIds(fs, path, targetConfigPath);
			// QPS is the running plugin: when it is exported, the sync below also enables it in the
			// target, so its startup rules apply even though community-plugins.json is not updated yet.
			if (exported.some((item) => item.isSelf)) targetEnabledIds.add(SELF_PLUGIN_ID);
			const qpsWillBeInTarget = qpsRulesWillBeInTarget(qpsPresentInTarget, targetEnabledIds);
			const states = new Map<string, boolean>();
			for (const candidate of exported) {
				const installedItem = plugin.settings.installed[candidate.id];
				let isPlatformDependent = false;
				try {
					isPlatformDependent = installedItem
						? Boolean(plugin.isPlatformDependent(installedItem))
						: false;
				} catch (error) {
					console.warn(`Could not read the platform policy of ${candidate.id}:`, error);
				}
				const inSourceEnabled = Boolean(app.plugins.enabledPlugins?.has(candidate.id));
				states.set(
					candidate.id,
					computeExportTargetEnabledState(
						candidate.id,
						installedItem,
						isPlatformDependent,
						inSourceEnabled,
						qpsWillBeInTarget
					)
				);
			}
			syncTargetCommunityPlugins(fs, path, targetConfigPath, states);
		} catch (error) {
			console.error('Could not update target community-plugins.json:', error);
			syncError = ' Could not sync enabled state.';
		}
	}

	try {
		if (exported.length > 0) {
			const restartHint = options.targetIsOpen ? ' Restart the target vault.' : '';
			const suffix = failed.length > 0 ? ` Failed: ${failed.join(', ')}.` : '';
			new Notice(
				`Exported ${exported.length} plugin${exported.length === 1 ? '' : 's'} to "${options.targetVaultLabel}".${restartHint}${syncError}${suffix}`,
				5000
			);
		} else {
			new Notice(
				`Could not export selected plugins: ${failed.join(', ')}. See console for details.`,
				6000
			);
		}
	} catch (error) {
		console.error('Could not report the export outcome:', error);
	}
	return { exported, failed };
}

/**
 * State of the master "Data for all" box: checked when every eligible row carries data,
 * indeterminate for a partial choice, disabled when no row can or while running.
 */
export function computeDataAllState(
	available: number,
	withData: number,
	frozen: boolean
): { checked: boolean; indeterminate: boolean; disabled: boolean } {
	return {
		checked: available > 0 && withData === available,
		indeterminate: withData > 0 && withData < available,
		disabled: frozen || available === 0
	};
}

interface QpsExportDialogOptions {
	plugin: QuickPluginSwitcher;
	message: string;
	/** Second paragraph, e.g. the open-target warning: its own line, never glued to the question. */
	warning?: string;
	confirmLabel: string;
	includeData: boolean;
	/** False when the source QPS folder has no data.json: the box is shown but cannot be ticked. */
	dataAvailable: boolean;
	onResolve: (includeData: boolean | null) => void;
}

/**
 * Confirmation of the "Export only QPS" menu entry. That entry is a shortcut, so the dialog
 * asks everything at once: confirm the export (or the overwrite) AND decide whether the
 * plugin data.json travels too. Cancel resolves with null.
 */
class QpsExportConfirmModal extends Modal {
	private resolved = false;
	private includeData: boolean;

	constructor(
		app: App,
		private readonly options: QpsExportDialogOptions
	) {
		super(app);
		this.includeData = options.includeData;
	}

	private resolveChoice(includeData: boolean | null): void {
		if (this.resolved) return;
		this.resolved = true;
		this.options.onResolve(includeData);
	}

	onOpen(): void {
		if (!this.options.plugin.trackModal(this)) return;
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('p', { text: this.options.message });
		if (this.options.warning) {
			contentEl.createEl('p', {
				cls: 'qps-export-banner qps-export-banner-warning',
				text: this.options.warning
			});
		}

		const dataLabel = contentEl.createEl('label', {
			cls: 'qps-export-data-label qps-confirm-data'
		});
		const dataInput = dataLabel.createEl('input', { type: 'checkbox' });
		dataInput.checked = this.includeData && this.options.dataAvailable;
		dataLabel.createSpan({
			text: 'Plugin data (groups, notes folder, startup rules)'
		});
		if (!this.options.dataAvailable) {
			dataInput.disabled = true;
			dataLabel.addClass('qps-export-data-disabled');
			dataLabel.title = 'This vault has no plugin data to export.';
			this.includeData = false;
		}
		dataInput.addEventListener('change', () => {
			this.includeData = dataInput.checked;
		});

		const actions = contentEl.createDiv({ cls: 'qps-export-actions' });
		new ButtonComponent(actions).setButtonText('Cancel').onClick(() => {
			this.resolveChoice(null);
			this.close();
		});
		new ButtonComponent(actions)
			.setButtonText(this.options.confirmLabel)
			.setCta()
			.onClick(() => {
				this.resolveChoice(this.includeData);
				this.close();
			});
	}

	onClose(): void {
		this.options.plugin.untrackModal(this);
		// Escape or a click outside counts as Cancel; no-op after a button click (resolved guard).
		this.resolveChoice(null);
		this.contentEl.empty();
	}
}

interface ExportModalConfig {
	plugin: QuickPluginSwitcher;
	targetVaultPath: string;
	targetVaultLabel: string;
	targetConfigPath: string;
	targetConfigName: string;
	targetPluginsDir: string;
	targetIsOpen: boolean;
	candidates: ExportPluginCandidate[];
}

class ExportToVaultModal extends Modal {
	private selectedIds = new Set<string>();
	private checkboxes = new Map<string, HTMLInputElement>();
	private selectAllCheckbox: HTMLInputElement | null = null;
	private dataAllCheckbox: HTMLInputElement | null = null;
	private countEl: HTMLElement | null = null;
	private exportButton: ButtonComponent | null = null;
	/** Plugins selected to carry their data.json. Pre-filled like the old global toggle. */
	private dataIds = new Set<string>();
	private dataRows = new Map<
		string,
		{ input: HTMLInputElement; wrapper: HTMLElement; hasSourceData: boolean }
	>();
	private syncEnabledState = true;
	private exporting = false;

	constructor(
		app: App,
		private readonly config: ExportModalConfig
	) {
		super(app);
		// Nothing is pre-selected: a pre-filled list made it easy to export more than intended.
		// The exception is QPS itself, only when the target vault does not have it yet.
		const qpsCandidate = config.candidates.find((item) => item.isSelf);
		if (qpsCandidate && !qpsCandidate.existsInTarget) {
			this.selectedIds.add(qpsCandidate.id);
		}
		for (const candidate of config.candidates) {
			// Default mirrors the previous "Copy plugin data" default: everything that has data.
			if (candidate.hasSourceData) this.dataIds.add(candidate.id);
		}
	}

	onOpen(): void {
		if (!this.config.plugin.trackModal(this)) return;
		const { contentEl, modalEl } = this;
		modalEl.addClass('qps-export-modal');
		contentEl.empty();

		contentEl.createEl('h3', { text: 'Export plugins to another vault' });
		contentEl.createDiv({
			cls: 'setting-item-description qps-export-target',
			text: `Target: ${this.config.targetVaultLabel} (${this.config.targetConfigName}/plugins)`
		});

		if (this.config.targetIsOpen) {
			contentEl.createDiv({
				cls: 'qps-export-banner qps-export-banner-warning',
				text: '⚠ Target vault is open. Close it before exporting, or restart it afterwards.'
			});
		}

		const syncSetting = new Setting(contentEl)
			.setName('Sync enabled state')
			.setDesc('Keep the enabled state of exported plugins.')
			.addToggle((toggle) =>
				toggle.setValue(this.syncEnabledState).onChange((value) => {
					this.syncEnabledState = value;
				})
			);
		syncSetting.settingEl.addClass('qps-export-sync-toggle');

		const toolbar = contentEl.createDiv({ cls: 'qps-export-toolbar' });
		const selectAllLabel = toolbar.createEl('label', { cls: 'qps-export-select-all' });
		const selectAll = selectAllLabel.createEl('input', { type: 'checkbox' });
		selectAllLabel.createSpan({ text: 'Select all' });
		selectAll.addEventListener('change', () => {
			this.selectedIds.clear();
			if (selectAll.checked) {
				for (const candidate of this.config.candidates) {
					this.selectedIds.add(candidate.id);
				}
			}
			for (const [id, input] of this.checkboxes) {
				input.checked = this.selectedIds.has(id);
			}
			this.syncDataRowStates();
			this.updateSummary();
		});
		this.selectAllCheckbox = selectAll;

		// Master Data box: toggles every row that can actually carry data in one click.
		const dataAllLabel = toolbar.createEl('label', { cls: 'qps-export-select-all qps-export-data-all' });
		const dataAll = dataAllLabel.createEl('input', { type: 'checkbox' });
		dataAllLabel.createSpan({ text: 'Data for all' });
		dataAll.addEventListener('change', () => {
			for (const candidate of this.config.candidates) {
				if (!candidate.hasSourceData) continue;
				if (dataAll.checked) this.dataIds.add(candidate.id);
				else this.dataIds.delete(candidate.id);
			}
			for (const [id, entry] of this.dataRows) {
				entry.input.checked = this.dataIds.has(id);
			}
			this.syncDataAllState();
			this.updateSummary();
		});
		this.dataAllCheckbox = dataAll;

		this.countEl = toolbar.createSpan({ cls: 'qps-export-count' });

		const listEl = contentEl.createDiv({ cls: 'qps-export-list' });
		this.checkboxes.clear();
		this.dataRows.clear();
		const qpsCandidate = this.config.candidates.find((item) => item.isSelf);
		const otherCandidates = this.config.candidates.filter((item) => !item.isSelf);

		if (qpsCandidate) {
			this.renderRow(listEl, qpsCandidate);
			if (otherCandidates.length > 0) {
				listEl.createEl('hr', { cls: 'qps-export-separator' });
			}
		}
		for (const candidate of otherCandidates) {
			this.renderRow(listEl, candidate);
		}

		const actions = contentEl.createDiv({ cls: 'qps-export-actions' });
		new ButtonComponent(actions).setButtonText('Cancel').onClick(() => {
			if (!this.exporting) this.close();
		});
		this.exportButton = new ButtonComponent(actions)
			.setCta()
			.onClick(() => {
				void this.runExport();
			});

		this.syncDataRowStates();
		this.syncDataAllState();
		this.updateSummary();
	}

	private renderRow(container: HTMLElement, candidate: ExportPluginCandidate): void {
		const row = container.createDiv({
			cls: candidate.isSelf ? 'qps-export-row qps-export-row-self' : 'qps-export-row'
		});
		// The selection zone is the label; the Data checkbox stays outside it, otherwise a
		// click on Data would also select or deselect the plugin.
		const label = row.createEl('label', { cls: 'qps-export-row-select' });
		const input = label.createEl('input', { type: 'checkbox' });
		input.checked = this.selectedIds.has(candidate.id);
		input.addEventListener('change', () => {
			if (input.checked) this.selectedIds.add(candidate.id);
			else this.selectedIds.delete(candidate.id);
			this.syncDataRowStates();
			this.updateSummary();
		});
		this.checkboxes.set(candidate.id, input);

		const main = label.createDiv({ cls: 'qps-export-row-main' });
		const titleLine = main.createDiv({ cls: 'qps-export-row-title' });
		titleLine.createSpan({ text: candidate.name });
		titleLine.createSpan({
			cls: 'qps-export-version',
			text: `v${candidate.sourceVersion}`
		});
		if (candidate.origin === 'official') {
			titleLine.createSpan({
				cls: 'qps-export-origin qps-export-origin-official',
				text: 'Official'
			});
		} else if (candidate.origin === 'unofficial') {
			titleLine.createSpan({
				cls: 'qps-export-origin qps-export-origin-unofficial',
				text: 'Unofficial'
			});
		}
		if (candidate.isDev) {
			titleLine.createSpan({ cls: 'qps-export-dev', text: 'dev' });
		}

		const badge = formatStatusBadge(candidate);
		label.createSpan({ cls: `qps-export-badge ${badge.cls}`, text: badge.text });

		const dataWrapper = row.createDiv({ cls: 'qps-export-data' });
		const dataLabel = dataWrapper.createEl('label', { cls: 'qps-export-data-label' });
		const dataInput = dataLabel.createEl('input', { type: 'checkbox' });
		dataInput.checked = candidate.hasSourceData && this.dataIds.has(candidate.id);
		dataInput.disabled = !candidate.hasSourceData;
		dataLabel.createSpan({ text: 'Data' });
		const dataTitle = candidate.hasSourceData
			? 'Copy this plugin data.json (settings and state)'
			: 'This plugin has no data.json in the source vault';
		dataLabel.setAttribute('aria-label', dataTitle);
		dataLabel.setAttribute('title', dataTitle);
		dataInput.addEventListener('change', () => {
			if (dataInput.checked) this.dataIds.add(candidate.id);
			else this.dataIds.delete(candidate.id);
			this.syncDataAllState();
			this.updateSummary();
		});
		this.dataRows.set(candidate.id, {
			input: dataInput,
			wrapper: dataWrapper,
			hasSourceData: candidate.hasSourceData
		});
	}

	/** Reflects the per-row Data choices on the master box (checked / indeterminate / off). */
	private syncDataAllState(): void {
		if (!this.dataAllCheckbox) return;
		const withData = this.config.candidates.filter(
			(item) => item.hasSourceData && this.dataIds.has(item.id)
		).length;
		const available = this.config.candidates.filter((item) => item.hasSourceData).length;
		const state = computeDataAllState(available, withData, this.exporting);
		this.dataAllCheckbox.checked = state.checked;
		this.dataAllCheckbox.indeterminate = state.indeterminate;
		this.dataAllCheckbox.disabled = state.disabled;
	}

	/** A row that is not selected carries nothing: its Data box is shown but inactive. */
	private syncDataRowStates(): void {
		for (const [id, entry] of this.dataRows) {
			const disabled =
				this.exporting || !this.selectedIds.has(id) || !entry.hasSourceData;
			entry.input.disabled = disabled;
			entry.wrapper.toggleClass('qps-export-data-disabled', disabled);
		}
	}

	private updateSummary(): void {
		const total = this.config.candidates.length;
		const selected = this.selectedIds.size;
		const existingCount = this.config.candidates.filter((item) => item.existsInTarget).length;
		if (this.selectAllCheckbox) {
			this.selectAllCheckbox.checked = total > 0 && selected === total;
			this.selectAllCheckbox.indeterminate = selected > 0 && selected < total;
		}
		// Counted on the effective intersection: selected rows that actually carry data.
		const withData = [...this.selectedIds].filter((id) => this.dataIds.has(id)).length;
		if (this.countEl) {
			const installedHint = existingCount > 0 ? ` · ${existingCount} already installed` : '';
			const dataHint = withData > 0 ? ` · data for ${withData}` : '';
			this.countEl.setText(`${selected} / ${total} selected${installedHint}${dataHint}`);
		}
		if (this.exportButton) {
			const dataHint = withData > 0 ? `, data for ${withData}` : '';
			this.exportButton
				.setButtonText(selected > 0 ? `Export (${selected}${dataHint})` : 'Export')
				.setDisabled(this.exporting || selected === 0);
		}
	}

	private async runExport(): Promise<void> {
		if (this.exporting || this.selectedIds.size === 0) return;
		const chosen = this.config.candidates.filter((item) => this.selectedIds.has(item.id));
		const existingSelected = chosen.filter((item) => item.existsInTarget);
		if (existingSelected.length > 0) {
			const confirmed = await confirm(
				this.app,
				buildOverwriteConfirmMessage(
					existingSelected,
					this.config.targetVaultLabel,
					this.dataIds
				),
				440,
				undefined,
				{ destructive: true, plugin: this.config.plugin }
			);
			if (!confirmed || this.config.plugin.isUnloading()) return;
		}

		this.exporting = true;
		this.syncDataAllState();
		this.updateSummary();
		let result: VaultExportRunResult = { exported: [], failed: [] };
		try {
			result = await runVaultExport({
			app: this.app,
			plugin: this.config.plugin,
			targetPluginsDir: this.config.targetPluginsDir,
			targetConfigPath: this.config.targetConfigPath,
			targetVaultLabel: this.config.targetVaultLabel,
			targetIsOpen: this.config.targetIsOpen,
			chosen,
				dataIds: this.dataIds,
				syncEnabledState: this.syncEnabledState
			});
		} catch (error) {
			console.error('Export failed:', error);
			new Notice('The export failed. See console for details.', 6000);
		}
		this.exporting = false;
		this.syncDataAllState();
		if (result.exported.length === 0) {
			// Nothing left the vault: keep the modal open so the selection can be fixed.
			this.updateSummary();
			return;
		}
		this.close();
	}

	onClose(): void {
		this.config.plugin.untrackModal(this);
		this.checkboxes.clear();
		this.contentEl.empty();
	}
}

/**
 * Opens the only-QPS confirmation and resolves with the data choice, or null when cancelled.
 * The checkbox starts on `includeData` (true when the source folder holds a data.json).
 */
export function askQpsExportChoice(
	app: App,
	plugin: QuickPluginSwitcher,
	options: {
		message: string;
		warning?: string;
		confirmLabel: string;
		includeData: boolean;
		dataAvailable: boolean;
	}
): Promise<boolean | null> {
	return new Promise((resolve) => {
		if (plugin.isUnloading()) {
			resolve(null);
			return;
		}
		new QpsExportConfirmModal(app, {
			plugin,
			message: options.message,
			warning: options.warning,
			confirmLabel: options.confirmLabel,
			includeData: options.includeData,
			dataAvailable: options.dataAvailable,
			onResolve: resolve
		}).open();
	});
}

/** Desktop only. Copies selected installed plugin folders into another vault. */
export async function exportPluginsToOtherVault(
	app: App,
	plugin: QuickPluginSwitcher,
	options: { onlyQps?: boolean } = {}
): Promise<void> {
	if (!Platform.isDesktop) {
		new Notice('Export to another vault only available in desktop version', 3000);
		return;
	}

	const entries = getKnownVaultEntries(app);
	const openPaths = new Set(entries.filter((entry) => entry.isOpen).map((entry) => entry.path));
	const knownPaths = entries.map((entry) => entry.path);
	const selected = knownPaths.length
		? await chooseKnownVault(app, plugin, knownPaths, {
				placeholder: 'Choose a target vault or browse another folder',
				openPaths
			})
		: null;
	if (selected === undefined || plugin.isUnloading()) return;

	const electronDialog = (window as unknown as WindowWithElectron).electron!.remote.dialog;
	const dirPaths =
		selected !== null
			? [selected]
			: electronDialog.showOpenDialogSync({
					title: 'Select the target vault directory',
					properties: ['openDirectory', 'showHiddenFiles']
				});
	if (!dirPaths?.length) return;

	const targetVaultPath = dirPaths[0];
	const fs = window.require('fs');
	const path = window.require('path');

	let currentVaultPath: string;
	try {
		const canonicalPath = (value: string): string => {
			const resolved = fs.realpathSync(value);
			return Platform.isWin ? resolved.toLowerCase() : resolved;
		};
		const adapter = app.vault.adapter;
		if (!(adapter instanceof FileSystemAdapter)) {
			throw new Error('Current vault filesystem path unavailable');
		}
		currentVaultPath = adapter.getBasePath();
		if (canonicalPath(targetVaultPath) === canonicalPath(currentVaultPath)) {
			new Notice('You have selected the current vault!', 2500);
			return;
		}
	} catch (error) {
		console.warn('Could not identify target vault:', error);
		new Notice('Could not verify the selected vault folder.', 3000);
		return;
	}

	const detectedConfigs = findVaultConfigFolders(fs, path, targetVaultPath);
	let targetConfigPath: string | undefined;
	if (detectedConfigs.length === 1) {
		targetConfigPath = detectedConfigs[0];
	} else {
		const pickedConfig =
			detectedConfigs.length > 1
				? await chooseVaultConfigFolder(app, detectedConfigs, path)
				: null;
		if (pickedConfig === undefined || plugin.isUnloading()) return;
		if (pickedConfig !== null) {
			targetConfigPath = pickedConfig;
		} else {
			const defaultConfig = path.join(targetVaultPath, '.obsidian');
			const suggestedConfig = path.join(targetVaultPath, app.vault.configDir);
			const configPaths = electronDialog.showOpenDialogSync({
				title: 'Select the target vault configuration folder (usually .obsidian)',
				defaultPath: fs.existsSync(defaultConfig)
					? defaultConfig
					: fs.existsSync(suggestedConfig)
						? suggestedConfig
						: targetVaultPath,
				properties: ['openDirectory', 'showHiddenFiles']
			});
			if (!configPaths?.length) return;
			targetConfigPath = configPaths[0];
		}
	}
	try {
		const targetRoot = fs.realpathSync(targetVaultPath);
		const targetConfigReal = fs.realpathSync(targetConfigPath);
		const relative = path.relative(targetRoot, targetConfigReal);
		if (
			!relative ||
			relative === '..' ||
			relative.startsWith(`..${path.sep}`) ||
			path.isAbsolute(relative)
		) {
			new Notice('Select a configuration folder inside the target vault.', 3000);
			return;
		}
	} catch (error) {
		console.warn('Could not validate target configuration folder:', error);
		new Notice('Could not verify the target configuration folder.', 3000);
		return;
	}

	try {
		await plugin.ensureCatalog();
	} catch {
		// Export works offline; origin tags stay neutral when the catalog cache is unavailable.
	}
	if (plugin.isUnloading()) return;

	const catalogLoaded = isCommunityPluginCatalogLoaded(plugin.settings);
	const classifyOrigin = (pluginId: string): ExportPluginOrigin => {
		if (!catalogLoaded) return 'unknown';
		const installedItem = plugin.settings.installed[pluginId];
		if (!installedItem) return 'unknown';
		return isUnofficialPlugin(app, installedItem, plugin.settings)
			? 'unofficial'
			: 'official';
	};

	const targetPluginsDir = path.join(targetConfigPath, 'plugins');
	const targetVaultLabel = path.basename(targetVaultPath) || targetVaultPath;
	const targetConfigName = path.basename(targetConfigPath) || '.obsidian';
	const targetIsOpen = isKnownVaultOpen(app, targetVaultPath);

	const candidates = inspectExportCandidates(
		fs,
		path,
		app.plugins.manifests,
		(pluginId) => {
			const rel = getPluginFolderPath(app, pluginId);
			return rel ? path.join(currentVaultPath, rel) : null;
		},
		targetPluginsDir,
		isDevelopmentFolder,
		classifyOrigin
	);

	if (candidates.length === 0) {
		new Notice('No installed plugins found to export.', 2500);
		return;
	}

	const onlyQps = Boolean(options.onlyQps);
	const qpsCandidate = candidates.find((item) => item.isSelf);
	if (onlyQps && !qpsCandidate) {
		new Notice('Quick Plugin Switcher folder could not be located.', 3500);
		return;
	}

	if (onlyQps && qpsCandidate) {
		// A shortcut entry point: the dialog is the whole flow. It confirms the install or the
		// overwrite and asks about the data, then the copy runs directly - no plugin list.
		const alreadyThere = qpsCandidate.existsInTarget;
		// The shortcut no longer shows the modal banner, so its warning becomes a second paragraph.
		const openWarning = targetIsOpen
			? 'The target vault is open: close it first, or restart it afterwards.'
			: undefined;
		const answer = await askQpsExportChoice(app, plugin, {
			message: alreadyThere
				? buildQpsExistsMessage(qpsCandidate, targetVaultLabel)
				: `Quick Plugin Switcher will be installed in "${targetVaultLabel}" (${qpsCandidate.sourceVersion}).`,
			warning: openWarning,
			confirmLabel: alreadyThere ? 'Overwrite' : 'Export',
			includeData: qpsCandidate.hasSourceData,
			dataAvailable: qpsCandidate.hasSourceData
		});
		if (answer === null || plugin.isUnloading()) return;
		try {
			await runVaultExport({
				app,
				plugin,
				targetPluginsDir,
				targetConfigPath,
				targetVaultLabel,
				targetIsOpen,
				chosen: [qpsCandidate],
				// No source data.json means nothing to copy, whatever the dialog could report back.
				dataIds:
					answer && qpsCandidate.hasSourceData
						? new Set([qpsCandidate.id])
						: new Set<string>(),
				syncEnabledState: true
			});
		} catch (error) {
			console.error('Export failed:', error);
			new Notice('The export failed. See console for details.', 6000);
		}
		return;
	}

	new ExportToVaultModal(app, {
		plugin,
		targetVaultPath,
		targetVaultLabel,
		targetConfigPath,
		targetConfigName,
		targetPluginsDir,
		targetIsOpen,
		candidates
	}).open();
}
