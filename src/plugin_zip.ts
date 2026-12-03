import { unzipSync } from 'fflate/browser';
import { normalizePath, type App, type PluginManifest } from 'obsidian';
import { COMMUNITY_CATALOG_FILENAME } from './types/variables.ts';

export const MAX_RELEASE_ZIP_SIZE = 100 * 1024 * 1024;
const MAX_UNCOMPRESSED_SIZE = 256 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 10_000;

/**
 * Plugin-owned state files that a release ZIP must never overwrite:
 * - `data.json` is where Obsidian stores the settings of every plugin;
 * - `community-catalog.json` is QPS's own community-plugin catalog cache.
 * Only the root of the plugin folder is protected: a nested file with the same name is an
 * ordinary plugin resource.
 */
export const PROTECTED_PLUGIN_STATE_FILES: readonly string[] = [
	'data.json',
	COMMUNITY_CATALOG_FILENAME
];

/** True for a root-level plugin state file that must not be extracted from a release ZIP. */
export function isProtectedPluginStateFile(relativePath: string): boolean {
	const normalized = normalizeArchivePath(relativePath);
	if (!normalized || normalized.includes('/')) return false;
	return PROTECTED_PLUGIN_STATE_FILES.includes(normalized.toLowerCase());
}

export interface PluginArchiveFile {
	relativePath: string;
	data: Uint8Array;
}

interface ParsedArchiveEntry extends PluginArchiveFile {
	path: string;
}

interface ArchiveManifestCandidate {
	entry: ParsedArchiveEntry;
	version: string;
}

interface PluginFileBackup {
	path: string;
	existed: boolean;
	data?: ArrayBuffer;
}

/** Normalizes a ZIP path and rejects absolute or parent-traversing paths. */
function normalizeArchivePath(path: string): string | null {
	const normalized = path.replace(/\\/g, '/');
	if (
		!normalized ||
		normalized.startsWith('/') ||
		/^[a-z]:/i.test(normalized) ||
		normalized.includes('\0')
	) {
		return null;
	}

	const segments = normalized.split('/').filter((segment) => segment && segment !== '.');
	if (
		!segments.length ||
		segments.some((segment) => segment === '..' || segment.includes(':'))
	) {
		return null;
	}
	return segments.join('/');
}

/**
 * Parses and validates a release ZIP before writing any files to the vault.
 * Plugin state files (`data.json`, `community-catalog.json`) are excluded: they belong to
 * the installed plugin, never to a release archive.
 */
export function preparePluginReleaseArchive(
	zipData: ArrayBuffer,
	expectedManifest: PluginManifest
): PluginArchiveFile[] {
	if (zipData.byteLength === 0 || zipData.byteLength > MAX_RELEASE_ZIP_SIZE) {
		throw new Error('The release ZIP is empty or exceeds the 100 MB size limit.');
	}

	let entryCount = 0;
	let uncompressedSize = 0;
	let rejectionReason = '';
	let archive: Record<string, Uint8Array>;
	try {
		archive = unzipSync(new Uint8Array(zipData), {
			filter: (file) => {
				if (!normalizeArchivePath(file.name)) {
					rejectionReason = 'The ZIP contains an unsafe file path.';
					return false;
				}
				entryCount++;
				if (entryCount > MAX_ARCHIVE_ENTRIES) {
					rejectionReason = 'The ZIP contains too many files.';
					return false;
				}
				if (
					!Number.isSafeInteger(file.originalSize) ||
					file.originalSize < 0 ||
					file.originalSize > MAX_UNCOMPRESSED_SIZE
				) {
					rejectionReason = 'The ZIP contains an invalid or oversized file.';
					return false;
				}
				uncompressedSize += file.originalSize;
				if (uncompressedSize > MAX_UNCOMPRESSED_SIZE) {
					rejectionReason = 'The ZIP expands beyond the 256 MB safety limit.';
					return false;
				}
				return true;
			}
		});
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Could not read the release ZIP: ${message}`);
	}
	if (rejectionReason) throw new Error(rejectionReason);

	const entries: ParsedArchiveEntry[] = [];
	const seenPaths = new Set<string>();
	for (const [archivePath, data] of Object.entries(archive)) {
		if (archivePath.endsWith('/') || archivePath.endsWith('\\')) continue;
		const path = normalizeArchivePath(archivePath);
		if (!path) throw new Error('The ZIP contains an unsafe file path.');
		const key = path.toLocaleLowerCase();
		if (seenPaths.has(key)) throw new Error(`The ZIP contains duplicate file path ${path}.`);
		seenPaths.add(key);
		entries.push({ path, relativePath: path, data });
	}

	const manifestCandidates: ArchiveManifestCandidate[] = [];
	for (const entry of entries) {
		const fileName = entry.path.split('/').at(-1)?.toLowerCase();
		if (fileName !== 'manifest.json') continue;
		try {
			const content = new TextDecoder().decode(entry.data).replace(/^\uFEFF/, '');
			const value = JSON.parse(content) as unknown;
			if (
				typeof value === 'object' &&
					value !== null &&
					!Array.isArray(value) &&
					'id' in value &&
					value.id === expectedManifest.id &&
					'version' in value &&
					typeof value.version === 'string' &&
					value.version.trim().length > 0
			) {
				manifestCandidates.push({ entry, version: value.version });
			}
		} catch {
			// Ignore unrelated or malformed manifests; another matching plugin manifest may exist.
		}
	}

	if (manifestCandidates.length === 0) {
		throw new Error(`The ZIP does not contain a manifest.json for ${expectedManifest.id}.`);
	}

	const exactVersionCandidates = manifestCandidates.filter(
		(candidate) => candidate.version === expectedManifest.version
	);
	const candidates = exactVersionCandidates.length ? exactVersionCandidates : manifestCandidates;
	const rootCandidates = candidates.filter(
		(candidate) => candidate.entry.path.toLowerCase() === 'manifest.json'
	);
	const selectedManifest =
		rootCandidates.length === 1
			? rootCandidates[0]
			: candidates.length === 1
				? candidates[0]
				: undefined;
	if (!selectedManifest) {
		throw new Error('The ZIP contains multiple matching manifests; its plugin folder is ambiguous.');
	}

	const manifestPath = selectedManifest.entry.path;
	const manifestSeparator = manifestPath.lastIndexOf('/');
	const rootPrefix = manifestSeparator < 0 ? '' : manifestPath.slice(0, manifestSeparator + 1);
	const files: PluginArchiveFile[] = [];
	const seenRelativePaths = new Set<string>();
	const ignoredStateFiles: string[] = [];
	for (const entry of entries) {
		const relativePath = rootPrefix
			? entry.path.startsWith(rootPrefix)
				? entry.path.slice(rootPrefix.length)
				: ''
			: entry.path;
		if (!relativePath || relativePath.toLowerCase() === 'manifest.json') continue;
		if (
			relativePath.split('/').includes('__MACOSX') ||
			relativePath.toLowerCase().endsWith('/.ds_store') ||
			relativePath.toLowerCase() === '.ds_store'
		) {
			continue;
		}
		if (isProtectedPluginStateFile(relativePath)) {
			// Never let a release ZIP replace the plugin settings or QPS's catalog cache.
			ignoredStateFiles.push(relativePath);
			continue;
		}
		const pathKey = relativePath.toLocaleLowerCase();
		if (seenRelativePaths.has(pathKey)) {
			throw new Error(`The ZIP contains duplicate plugin file ${relativePath}.`);
		}
		seenRelativePaths.add(pathKey);
		files.push({ relativePath, data: entry.data });
	}

	if (ignoredStateFiles.length > 0) {
		console.warn(
			`Ignored plugin state file(s) from the release ZIP, they are never overwritten: ${ignoredStateFiles.join(', ')}`
		);
	}

	if (!files.some((file) => file.relativePath === 'main.js')) {
		throw new Error('The ZIP must contain main.js beside its manifest.json.');
	}
	return files;
}

function getPluginFolder(app: App, manifest: PluginManifest): string {
	const installedManifest = app.plugins.manifests[manifest.id];
	const pluginFolder = normalizePath(
		installedManifest?.dir ?? `${app.plugins.getPluginFolder()}/${manifest.id}`
	);
	if (
		!pluginFolder ||
		pluginFolder === '.' ||
		pluginFolder.startsWith('/') ||
		pluginFolder.split('/').includes('..')
	) {
		throw new Error(`Could not determine a safe plugin folder for ${manifest.id}.`);
	}
	return pluginFolder;
}

async function ensureDirectory(app: App, directory: string): Promise<void> {
	const adapter = app.vault.adapter;
	let current = '';
	for (const segment of normalizePath(directory).split('/').filter(Boolean)) {
		current = current ? `${current}/${segment}` : segment;
		if (!(await adapter.exists(current))) await adapter.mkdir(current);
	}
}

/**
 * Reads every file the update is about to overwrite, so that a failure can put the plugin
 * back exactly as it was. Only overwritten files are held in memory, so the cost stays
 * proportional to what the archive replaces, not to the size of the plugin folder.
 */
async function backupPluginFiles(
	app: App,
	paths: string[]
): Promise<PluginFileBackup[]> {
	const adapter = app.vault.adapter;
	const backups: PluginFileBackup[] = [];
	for (const path of paths) {
		const existed = await adapter.exists(path);
		backups.push({
			path,
			existed,
			...(existed ? { data: await adapter.readBinary(path) } : {})
		});
	}
	return backups;
}

/** Restores the files read by backupPluginFiles and removes the ones the update created. */
async function restorePluginFiles(
	app: App,
	backups: PluginFileBackup[]
): Promise<string[]> {
	const adapter = app.vault.adapter;
	const errors: string[] = [];
	for (const backup of backups) {
		try {
			if (backup.existed && backup.data) {
				await adapter.writeBinary(backup.path, backup.data);
			} else if (await adapter.exists(backup.path)) {
				await adapter.remove(backup.path);
			}
		} catch (error: unknown) {
			const message = error instanceof Error ? error.message : String(error);
			errors.push(`${backup.path}: ${message}`);
		}
	}
	return errors;
}

/**
 * Extracts validated release files into the plugin directory and restores the release manifest.
 * On a failed update, every overwritten file is restored and every file created by the
 * update is removed; a failed fresh install removes its partial folder.
 */
export async function extractPluginReleaseArchive(
	app: App,
	manifest: PluginManifest,
	files: PluginArchiveFile[]
): Promise<void> {
	const adapter = app.vault.adapter;
	const pluginFolder = getPluginFolder(app, manifest);
	const pluginFolderExisted = await adapter.exists(pluginFolder);
	const destinations = files
		// Defense in depth: plugin state files are dropped even if a caller did not filter
		// them, so no code path can overwrite settings or the catalog cache.
		.filter((file) => !isProtectedPluginStateFile(file.relativePath))
		.map((file) => {
			const relativePath = normalizeArchivePath(file.relativePath);
			if (!relativePath)
				throw new Error(`Unsafe plugin archive path: ${file.relativePath}`);
			const destination = normalizePath(`${pluginFolder}/${relativePath}`);
			if (!destination.startsWith(`${pluginFolder}/`)) {
				throw new Error(`Plugin archive path escapes its folder: ${file.relativePath}`);
			}
			return { file, destination };
		});

	// Everything the update may change: the extracted files plus the manifest, which is
	// always rewritten from the release.
	const pathsToRestore = Array.from(
		new Set([
			...destinations.map(({ destination }) => destination),
			normalizePath(`${pluginFolder}/manifest.json`)
		])
	);
	const backups = pluginFolderExisted
		? await backupPluginFiles(app, pathsToRestore)
		: [];

	try {
		await ensureDirectory(app, pluginFolder);
		for (const { file, destination } of destinations) {
			const parentFolder = destination.slice(0, destination.lastIndexOf('/'));
			await ensureDirectory(app, parentFolder);
			const binary = new Uint8Array(file.data.byteLength);
			binary.set(file.data);
			await adapter.writeBinary(destination, binary.buffer);
		}

		await adapter.write(
			normalizePath(`${pluginFolder}/manifest.json`),
			`${JSON.stringify(manifest, null, 2)}\n`
		);
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		if (pluginFolderExisted) {
			const rollbackErrors = await restorePluginFiles(app, backups);
			if (rollbackErrors.length > 0) {
				throw new Error(
					`${message} The previous plugin files could not be fully restored: ${rollbackErrors.join('; ')}`
				);
			}
		} else {
			try {
				await removePluginFolderAfterFailedZipInstall(app, manifest, false);
			} catch (rollbackError: unknown) {
				const rollbackMessage =
					rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
				throw new Error(`${message} The partial plugin folder could not be removed: ${rollbackMessage}`);
			}
		}
		throw error;
	}
}

/** Removes the folder created by a failed ZIP-only fresh install, never touching a pre-existing folder. */
export async function removePluginFolderAfterFailedZipInstall(
	app: App,
	manifest: PluginManifest,
	folderExistedBeforeInstall = false
): Promise<void> {
	if (folderExistedBeforeInstall) return;
	const adapter = app.vault.adapter;
	const pluginFolder = getPluginFolder(app, manifest);
	if (await adapter.exists(pluginFolder)) await adapter.rmdir(pluginFolder, true);
}
