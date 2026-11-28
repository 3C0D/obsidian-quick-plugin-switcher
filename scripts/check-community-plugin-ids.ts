import { readFile } from 'node:fs/promises';
import { isValidPluginId } from '../src/plugin_id.ts';

const catalogPath = process.argv[2];
let catalog: unknown;

if (catalogPath) {
	catalog = JSON.parse(await readFile(catalogPath, 'utf8')) as unknown;
} else {
	const response = await fetch(
		'https://api.github.com/repos/obsidianmd/obsidian-releases/contents/community-plugins.json?ref=master',
		{
			headers: {
				Accept: 'application/vnd.github.raw+json',
				'User-Agent': 'obsidian-quick-plugin-switcher'
			}
		}
	);
	if (!response.ok) {
		throw new Error(`Could not fetch the community catalog (HTTP ${response.status}).`);
	}
	catalog = (await response.json()) as unknown;
}

if (!Array.isArray(catalog) || catalog.length === 0) {
	throw new Error('The community catalog is empty or has an unexpected format.');
}

const invalidEntries = catalog.filter(
	(entry: unknown) =>
		typeof entry !== 'object' ||
		entry === null ||
		!('id' in entry) ||
		!isValidPluginId(entry.id)
);

if (invalidEntries.length > 0) {
	const invalidIds = invalidEntries.map((entry: unknown) =>
		typeof entry === 'object' && entry !== null && 'id' in entry
			? String(entry.id)
			: '<missing id>'
	);
	throw new Error(`Invalid community plugin IDs: ${invalidIds.join(', ')}`);
}

console.log(`Validated ${catalog.length} official community plugin IDs.`);
