import { DEFAULT_SETTINGS, Filters, CommFilters, SortBy, TargetPlatform } from './types/variables.ts';

type Data = Record<string, unknown>;
const object = (value: unknown): Data => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
const bool = (value: unknown, fallback = false): boolean => typeof value === 'boolean' ? value : fallback;
const delay = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
const count = (value: unknown): number => typeof value === 'number' && Number.isInteger(value) ? Math.min(6, Math.max(1, value)) : 4;
const indices = (value: unknown): number[] => Array.isArray(value) ? [...new Set(value.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= 6))] : [];

/** Compare only normalized values. Shared branches (notably the catalog) are skipped.
 * Object key order is irrelevant; no serialization or traversal of untouched data.
 */
export function sameSettingValue(before: unknown, after: unknown): boolean {
	if (Object.is(before, after)) return true;
	if (Array.isArray(before) || Array.isArray(after)) {
		return Array.isArray(before) && Array.isArray(after) &&
			before.length === after.length && before.every((value, index) => sameSettingValue(value, after[index]));
	}
	if (before === null || after === null || typeof before !== 'object' || typeof after !== 'object') return false;
	const left = before as Data;
	const right = after as Data;
	const keys = Object.keys(left);
	return keys.length === Object.keys(right).length && keys.every((key) =>
		Object.hasOwn(right, key) && sameSettingValue(left[key], right[key]));
}

/** Pure, preserves unknown fields; omitted legacy fields receive defaults without coercion. */
export function normalizeSettingsData(raw: unknown): { data: Partial<QPSSettings>; repaired: boolean } {
	if (raw === null || raw === undefined) return { data: {}, repaired: false };
	const source = object(raw);
	const data: Data = { ...source };
	for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
		if (!(key in source)) continue;
		if (typeof fallback === 'boolean') data[key] = bool(source[key], fallback);
		if (typeof fallback === 'string') data[key] = typeof source[key] === 'string' ? source[key] : fallback;
	}
	for (const key of ['numberOfGroups', 'numberOfGroupsComm']) if (key in source) data[key] = count(source[key]);
	for (const key of ['lastFetchExe', 'catalogFormatVersion']) if (key in source) data[key] = delay(source[key]);
	for (const [key, choices, fallback] of [
		['filters', Object.values(Filters), Filters.all], ['filtersComm', Object.values(CommFilters), CommFilters.all], ['sortBy', Object.keys(SortBy), 'Downloads']
	] as const) if (key in source && !(choices as readonly unknown[]).includes(source[key])) data[key] = fallback;
	for (const key of ['selectedGroup', 'selectedGroupComm']) {
		if (key in source && (typeof source[key] !== 'string' || !/^(SelectGroup|Group[1-6])$/.test(source[key] as string))) data[key] = 'SelectGroup';
	}
	for (const key of ['wasEnabled', 'plugins']) if (key in source) data[key] = Array.isArray(source[key]) ? [...new Set((source[key] as unknown[]).filter((v): v is string => typeof v === 'string' && v.length > 0))] : [];
	for (const key of ['unofficialPluginRepos', 'unofficialPluginZipMode']) if (key in source) {
		data[key] = Object.fromEntries(Object.entries(object(source[key])).filter(([, value]) => typeof value === (key === 'unofficialPluginRepos' ? 'string' : 'boolean')));
	}
	for (const key of ['groups', 'groupsComm']) if (key in source) {
		data[key] = Object.fromEntries(Object.entries(object(source[key])).map(([id, value]) => {
			const item = object(value);
			return [id, { ...item, name: typeof item.name === 'string' ? item.name : '', hidden: bool(item.hidden), ...(key === 'groups' ? { delayed: bool(item.delayed), applied: bool(item.applied), time: delay(item.time) } : {}) }];
		}));
	}
	if ('installed' in source) data.installed = Object.fromEntries(Object.entries(object(source.installed)).map(([id, value]) => {
		const item = object(value);
		const group = object(item.groupInfo);
		return [id, {
			...item, id, name: typeof item.name === 'string' ? item.name : id,
			enabled: bool(item.enabled), delayed: bool(item.delayed), time: delay(item.time),
			groupInfo: { ...group, hidden: bool(group.hidden), groupIndices: indices(group.groupIndices), groupWasEnabled: bool(group.groupWasEnabled) },
			...(item.target !== undefined ? { target: [TargetPlatform.Desktop, TargetPlatform.Mobile, TargetPlatform.Both].includes(item.target as TargetPlatform) ? item.target : TargetPlatform.Both } : {}),
			...Object.fromEntries(['commandified', 'toUpdate', 'isDesktopOnly'].filter((key) => key in item).map((key) => [key, bool(item[key])]))
		}];
	}));
	return { data: data as Partial<QPSSettings>, repaired: !sameSettingValue(raw, data) };
}
