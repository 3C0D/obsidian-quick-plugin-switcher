import { type App, type PluginManifest, requestUrl } from 'obsidian';
import type { CPModal } from './community-plugins_modal.ts';
import type { QPSModal } from './main_modal.ts';
import {
	extractGitHubOwner,
	extractGitHubUsernameCandidate,
	isPluginManifest,
	normalizeGitHubRepository,
	rankGitHubRepositoryCandidates,
	type GitHubRepositoryCandidate
} from './modal_utils.ts';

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
