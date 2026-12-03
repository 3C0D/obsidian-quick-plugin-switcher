export interface RepositoryHistoryEntry {
	repository: string;
	name: string;
	id: string;
}

export const REPOSITORY_HISTORY_LIMIT = 50;

/** Treat persisted history as untrusted; do not retain URLs, tokens or arbitrary fields. */
export function normalizeRepositoryHistory(value: unknown): RepositoryHistoryEntry[] {
	if (!Array.isArray(value)) return [];
	const seen = new Set<string>();
	const entries: RepositoryHistoryEntry[] = [];
	for (const raw of value) {
		if (!raw || typeof raw !== 'object') continue;
		const { repository, name, id } = raw;
		if (typeof repository !== 'string' || !/^[a-z\d](?:[a-z\d-]*[a-z\d])?\/[\w.-]+$/i.test(repository)) continue;
		if (typeof name !== 'string' || typeof id !== 'string' || !name.trim() || !id.trim()) continue;
		const key = repository.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		entries.push({ repository, name: name.slice(0, 200), id: id.slice(0, 200) });
		if (entries.length >= REPOSITORY_HISTORY_LIMIT) break;
	}
	return entries;
}

export function rememberRepository(history: unknown, entry: RepositoryHistoryEntry): RepositoryHistoryEntry[] {
	return normalizeRepositoryHistory([entry, ...normalizeRepositoryHistory(history)]);
}

export function searchRepositoryHistory(history: RepositoryHistoryEntry[], query: string): RepositoryHistoryEntry[] {
	const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
	return history.filter((entry) => {
		const label = `${entry.repository} ${entry.name} ${entry.id}`.toLocaleLowerCase();
		return words.every((word) => label.includes(word));
	});
}
