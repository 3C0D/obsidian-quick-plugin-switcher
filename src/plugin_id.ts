/** Validates a plugin ID as a safe, single path component. */
export function isValidPluginId(id: unknown): id is string {
	if (
		typeof id !== 'string' ||
		id.length === 0 ||
		id.length > 100 ||
		id !== id.trim() ||
		id === '.' ||
		id === '..' ||
		id.startsWith('.') ||
		id.endsWith('.') ||
		id.includes('/') ||
		id.includes('\\') ||
		id.includes(':') ||
		id.includes('\0')
	) {
		return false;
	}
	return /^[A-Za-z0-9._-]+$/.test(id);
}
