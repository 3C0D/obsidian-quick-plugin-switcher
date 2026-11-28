export const COMMPLUGINS =
	'https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins.json';

export const COMMPLUGINSTATS =
	'https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugin-stats.json';

export const Filters: StringString = {
	all: 'all',
	enabled: 'enabled',
	disabled: 'disabled',
	enabledFirst: 'enabledFirst',
	mostSwitched: 'mostSwitched',
	official: 'official',
	unofficial: 'unofficial',
	byGroup: 'byGroup',
	hidden: 'hidden'
};

export const CommFilters: StringString = {
	all: 'all',
	enabled: 'enabled',
	notInstalled: 'notInstalled',
	installed: 'installed',
	byGroup: 'byGroup',
	hidden: 'hidden',
	hasNote: 'hasNote'
};

export enum TargetPlatform {
	Desktop,
	Mobile,
	Both
}

export const SortBy: StringString = {
	Downloads: 'by downloads',
	Alpha: 'by alphanum',
	Updated: 'by (recent) update',
	Released: 'by (recent) release'
};

export const Groups: StringString = {
	SelectGroup: 'All'
};

export const GroupsComm: StringString = {
	SelectGroup: 'All'
};

export const DEFAULT_SETTINGS: QPSSettings = {
	lastFetchExe: 0,
	savedVersion: '0.0.0',
	installed: {},
	wasEnabled: [],
	sortBy: 'Downloads',
	filters: Filters.all,
	selectedGroup: 'SelectGroup',
	search: '',
	numberOfGroups: 4,
	groups: {},
	showHotKeys: true,
	// commnunity plugins
	pluginStats: {},
	plugins: [],
	commPlugins: {},
	unofficialPluginRepos: {},
	unofficialPluginZipMode: {},
	filtersComm: CommFilters.all,
	selectedGroupComm: 'SelectGroup',
	numberOfGroupsComm: 4,
	groupsComm: {},
	byAuthor: false,
	invertFiltersComm: false,
	commPluginsNotesFolder: '',
	keepDropDownValues: true
};
