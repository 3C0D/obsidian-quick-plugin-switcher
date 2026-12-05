import type { PluginManifest } from 'obsidian';
import { isValidPluginId } from './plugin_id.ts';

/** Validates the required fields and path-safe ID of an Obsidian plugin manifest. */
export function isPluginManifest(value: unknown): value is PluginManifest {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
	const manifest = value as Record<string, unknown>;
	return (
		isValidPluginId(manifest.id) &&
		typeof manifest.name === 'string' &&
		manifest.name.trim().length > 0 &&
		typeof manifest.version === 'string' &&
		manifest.version.trim().length > 0 &&
		(manifest.author === undefined || typeof manifest.author === 'string') &&
		(manifest.minAppVersion === undefined ||
			typeof manifest.minAppVersion === 'string') &&
		(manifest.description === undefined || typeof manifest.description === 'string')
	);
}

/** Normalizes a GitHub repository URL, clone URL, or owner/repository path. */
export function normalizeGitHubRepository(input: string): string | null {
	const value = input.trim().replace(/^git\+/i, '');
	if (!value) return null;

	let path = value;
	if (/^git@github\.com:/i.test(value)) {
		path = value.replace(/^git@github\.com:/i, '');
	} else if (/^(https?:\/\/|git:\/\/|ssh:\/\/|www\.github\.com\/|github\.com\/)/i.test(value)) {
		const urlValue = /^(https?:\/\/|git:\/\/|ssh:\/\/)/i.test(value)
			? value
			: `https://${value}`;
		try {
			const url = new URL(urlValue);
			if (!['github.com', 'www.github.com'].includes(url.hostname.toLowerCase())) {
				return null;
			}
			path = url.pathname;
		} catch {
			return null;
		}
	} else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || value.startsWith('/')) {
		return null;
	} else if (/^github:/i.test(value)) {
		path = value.replace(/^github:/i, '');
	}

	const parts = path.split('/').filter(Boolean);
	if (parts.length !== 2) return null;
	const owner = parts[0];
	const rawRepository = parts[1];
	if (!owner || !rawRepository) return null;
	const repository = rawRepository.replace(/\.git$/i, '');
	const validPart = (part: string | undefined): part is string =>
		Boolean(part && /^[A-Za-z0-9_.-]+$/.test(part) && part !== '.' && part !== '..');
	if (!validPart(owner) || !validPart(repository)) return null;
	return `${owner}/${repository}`.toLowerCase();
}

const GITHUB_USERNAME_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const RESERVED_GITHUB_PATHS = new Set([
	'about',
	'apps',
	'collections',
	'contact',
	'enterprise',
	'events',
	'explore',
	'features',
	'issues',
	'login',
	'marketplace',
	'new',
	'notifications',
	'orgs',
	'pricing',
	'pulls',
	'search',
	'security',
	'settings',
	'signup',
	'sponsors',
	'team',
	'topics',
	'trending',
	'users'
]);

/** Validates a standalone GitHub username/organization handle. */
export function extractGitHubUsernameCandidate(input?: string): string | null {
	const value = input?.trim() ?? '';
	if (!value || !GITHUB_USERNAME_PATTERN.test(value)) return null;
	const lower = value.toLowerCase();
	if (RESERVED_GITHUB_PATHS.has(lower)) return null;
	return lower;
}

/** Extracts a GitHub profile owner from a URL like https://github.com/owner. */
export function extractGitHubOwner(input?: string): string | null {
	const value = input?.trim() ?? '';
	if (!value) return null;
	if (!/^(https?:\/\/|www\.github\.com\/|github\.com\/)/i.test(value)) return null;
	const urlValue = /^https?:\/\//i.test(value) ? value : `https://${value}`;
	try {
		const url = new URL(urlValue);
		if (!['github.com', 'www.github.com'].includes(url.hostname.toLowerCase())) {
			return null;
		}
		const parts = url.pathname.split('/').filter(Boolean);
		if (parts.length !== 1) return null;
		return extractGitHubUsernameCandidate(parts[0]);
	} catch {
		return null;
	}
}

export interface GitHubRepositoryCandidate {
	fullName: string;
	name: string;
	description?: string | null;
}

const REPO_STOPWORDS = new Set([
	'a',
	'an',
	'and',
	'by',
	'for',
	'in',
	'obsidian',
	'of',
	'on',
	'plugin',
	'the',
	'to',
	'with'
]);

function tokenizePluginLabel(value: string): string[] {
	return value
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);
}

function stripObsidianWrapperTokens(tokens: string[]): string[] {
	const stripped = tokens.filter((token) => token !== 'obsidian' && token !== 'plugin');
	return stripped.length > 0 ? stripped : tokens;
}

/**
 * Ranks GitHub repositories by name/description relevance to an installed plugin
 * so manifest.json verification checks the most likely repositories first.
 */
export function rankGitHubRepositoryCandidates(
	pluginId: string,
	pluginName: string,
	repositories: readonly GitHubRepositoryCandidate[],
	maxCandidates = 20
): string[] {
	const idTokens = stripObsidianWrapperTokens(tokenizePluginLabel(pluginId));
	const nameTokens = stripObsidianWrapperTokens(tokenizePluginLabel(pluginName));
	const idKey = idTokens.join('-');
	const nameKey = nameTokens.join('-');
	const significantTargetTokens = new Set(
		[...idTokens, ...nameTokens].filter(
			(token) => token.length > 1 && !REPO_STOPWORDS.has(token)
		)
	);

	const scored: Array<{ repo: string; score: number }> = [];
	const seen = new Set<string>();

	for (const candidate of repositories) {
		const normalized = normalizeGitHubRepository(candidate.fullName);
		if (!normalized || seen.has(normalized)) continue;
		seen.add(normalized);

		const rawRepoTokens = tokenizePluginLabel(candidate.name);
		const repoTokens = stripObsidianWrapperTokens(rawRepoTokens);
		const repoKey = repoTokens.join('-');
		const repoDescription = candidate.description?.toLowerCase() ?? '';
		const mentionsObsidian =
			rawRepoTokens.includes('obsidian') || repoDescription.includes('obsidian');

		let score = 0;
		if (repoKey && (repoKey === idKey || repoKey === nameKey)) {
			score += 1000;
		} else if (
			repoKey &&
			((idKey && (repoKey.includes(idKey) || idKey.includes(repoKey))) ||
				(nameKey && (repoKey.includes(nameKey) || nameKey.includes(repoKey))))
		) {
			score += 200;
		}

		const repoSignificantTokens = new Set(
			repoTokens.filter((token) => token.length > 1 && !REPO_STOPWORDS.has(token))
		);
		let overlap = 0;
		for (const token of repoSignificantTokens) {
			if (significantTargetTokens.has(token)) overlap++;
		}
		if (overlap > 0) {
			score += overlap * 30;
			if (significantTargetTokens.size > 0) {
				score += Math.round((overlap / significantTargetTokens.size) * 40);
			}
		}

		if (mentionsObsidian) {
			score += overlap > 0 || score > 0 ? 15 : 5;
		}

		if (score > 0) {
			scored.push({ repo: normalized, score });
		}
	}

	scored.sort((a, b) => b.score - a.score);
	return scored.slice(0, maxCandidates).map((entry) => entry.repo);
}

