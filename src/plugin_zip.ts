import { unzipSync } from 'fflate';
import { normalizePath, type App, type PluginManifest } from 'obsidian';

export const MAX_RELEASE_ZIP_SIZE = 100 * 1024 * 1024;
const MAX_UNCOMPRESSED_SIZE = 256 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 10_000;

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

/** Parses and validates a release ZIP before writing any files to the vault. */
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
		const pathKey = relativePath.toLocaleLowerCase();
		if (seenRelativePaths.has(pathKey)) {
			throw new Error(`The ZIP contains duplicate plugin file ${relativePath}.`);
		}
		seenRelativePaths.add(pathKey);
		files.push({ relativePath, data: entry.data });
	}

	if (!files.some((file) => file.relativePath === 'main.js')) {
		throw new Error('The ZIP must contain main.js beside its manifest.json.');
	}
	return files;
}

async function ensureDirectory(app: App, directory: string): Promise<void> {
	const adapter = app.vault.adapter;
	let current = '';
	for (const segment of normalizePath(directory).split('/').filter(Boolean)) {
		current = current ? `${current}/${segment}` : segment;
		if (!(await adapter.exists(current))) await adapter.mkdir(current);
	}
}

/** Extracts validated release files into the plugin directory and restores the release manifest. */
export async function extractPluginReleaseArchive(
	app: App,
	manifest: PluginManifest,
	files: PluginArchiveFile[]
): Promise<void> {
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

	await ensureDirectory(app, pluginFolder);
	for (const file of files) {
		const relativePath = normalizeArchivePath(file.relativePath);
		if (!relativePath) throw new Error(`Unsafe plugin archive path: ${file.relativePath}`);
		const destination = normalizePath(`${pluginFolder}/${relativePath}`);
		if (!destination.startsWith(`${pluginFolder}/`)) {
			throw new Error(`Plugin archive path escapes its folder: ${file.relativePath}`);
		}

		const parentFolder = destination.slice(0, destination.lastIndexOf('/'));
		await ensureDirectory(app, parentFolder);
		const binary = new Uint8Array(file.data.byteLength);
		binary.set(file.data);
		await app.vault.adapter.writeBinary(destination, binary.buffer);
	}

	await app.vault.adapter.write(
		normalizePath(`${pluginFolder}/manifest.json`),
		`${JSON.stringify(manifest, null, 2)}\n`
	);
}
