/** Network-independent README loading, also usable by the regression tests. */
export type ReadmeResult =
  | { kind: 'success'; content: string; path: string; format: 'markdown' | 'text' }
  | { kind: 'not-found' }
  | { kind: 'http-error'; status: number }
  | { kind: 'network-error' }
  | { kind: 'cancelled' };

export interface ReadmeResponse {
  status: number;
  text: string;
}

export async function loadGitHubReadme(
  repo: string,
  request: (url: string) => Promise<ReadmeResponse>,
  isCurrent: () => boolean = () => true
): Promise<ReadmeResult> {
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
    repo.split('/').some((part) => part === '.' || part === '..')
  ) {
    return { kind: 'not-found' };
  }
  const tried = new Set<string>();
  const rawBase = `https://raw.githubusercontent.com/${repo}/HEAD/`;
  let discoveryFailure: ReadmeResult | undefined;

  const fetchPath = async (path: string): Promise<ReadmeResult> => {
    tried.add(path);
    if (!isCurrent()) return { kind: 'cancelled' };
    try {
      const response = await request(
        rawBase + path.split('/').map(encodeURIComponent).join('/')
      );
      if (!isCurrent()) return { kind: 'cancelled' };
      if (response.status === 404 || (response.status === 200 && !response.text.trim())) {
        return { kind: 'not-found' };
      }
      if (response.status !== 200) return { kind: 'http-error', status: response.status };
      return {
        kind: 'success',
        content: response.text,
        path,
        format: /\.(md|markdown|mdown|mkd)$/i.test(path) ? 'markdown' : 'text'
      };
    } catch {
      return isCurrent() ? { kind: 'network-error' } : { kind: 'cancelled' };
    }
  };

  // Keep the common case independent of GitHub API quotas.
  for (const path of ['README.md', 'readme.md']) {
    const result = await fetchPath(path);
    if (result.kind !== 'not-found') return result;
  }

  // GitHub discovers mixed-case names, alternate extensions and .github/docs READMEs.
  // Use only the returned repository path, never an arbitrary download_url.
  if (!isCurrent()) return { kind: 'cancelled' };
  try {
    const response = await request(`https://api.github.com/repos/${repo}/readme`);
    if (!isCurrent()) return { kind: 'cancelled' };
    if (response.status === 200) {
      const metadata: unknown = JSON.parse(response.text);
      const path =
        metadata && typeof metadata === 'object' && 'path' in metadata
          ? metadata.path
          : undefined;
      if (
        typeof path === 'string' &&
        path.length <= 1024 &&
        !path.startsWith('/') &&
        path
          .split('/')
          .every((part) => part !== '..' && part !== '.' && part.length > 0) &&
        !tried.has(path)
      ) {
        const result = await fetchPath(path);
        if (result.kind !== 'not-found') return result;
      }
    } else if (response.status !== 404) {
      discoveryFailure = { kind: 'http-error', status: response.status };
    }
  } catch {
    if (!isCurrent()) return { kind: 'cancelled' };
    discoveryFailure = { kind: 'network-error' };
  }

  // Discovery may be rate-limited: retain a small, bounded raw-content fallback.
  for (const path of ['README.markdown', 'readme.markdown', 'README.org', 'readme.org']) {
    if (tried.has(path)) continue;
    const result = await fetchPath(path);
    if (result.kind !== 'not-found') return result;
  }
  return discoveryFailure ?? { kind: 'not-found' };
}

export function readmeFailureMessage(
  result: Exclude<ReadmeResult, { kind: 'success' }>
): string {
  switch (result.kind) {
    case 'not-found':
      return 'No README was found. You can open the GitHub repository above.';
    case 'network-error':
      return 'Could not load the README. Check your connection and try again.';
    case 'http-error':
      return result.status === 403 || result.status === 429
        ? 'GitHub denied the README request or its request limit was reached. Try again later.'
        : `Could not load the README (HTTP ${result.status}). Try again later.`;
    case 'cancelled':
      return '';
  }
}
