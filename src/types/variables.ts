export const COMMPLUGINS =
	'https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins.json';

export const COMMPLUGINSTATS =
	'https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugin-stats.json';

/**
 * Public community-plugin data (catalog + download/update counters) is cached in its own
 * file so that data.json only holds user data and stays fast to load.
 */
export const COMMUNITY_CATALOG_FILENAME = 'community-catalog.json';

/** Version of the community-catalog.json cache file. */
export const COMMUNITY_CATALOG_VERSION = 1;

/**
 * data.json marker. Values below the current one still carry the catalog inline
 * (legacy) and are migrated to the cache file on the first run.
 */
export const CATALOG_FORMAT_VERSION = 1;

export const Filters = {
	all: 'all',
	enabled: 'enabled',
	disabled: 'disabled',
	enabledFirst: 'enabledFirst',
	official: 'official',
	unofficial: 'unofficial',
	desktopOnly: 'desktopOnly',
	notDesktopOnly: 'notDesktopOnly',
	withDelay: 'withDelay',
	byGroup: 'byGroup',
	hidden: 'hidden'
} as const;

export const CommFilters = {
	all: 'all',
	enabled: 'enabled',
	notInstalled: 'notInstalled',
	installed: 'installed',
	byGroup: 'byGroup',
	hidden: 'hidden',
	hasNote: 'hasNote'
} as const;

export enum TargetPlatform {
	Desktop,
	Mobile,
	Both
}

export const SortBy = {
	Downloads: 'by downloads',
	Alpha: 'by alphanum',
	Updated: 'by (recent) update',
	Released: 'by (recent) release'
} as const;

export const Groups: StringString = {
	SelectGroup: 'All'
};

export const GroupsComm: StringString = {
	SelectGroup: 'All'
};

export const DEFAULT_SETTINGS: QPSSettings = {
	lastFetchExe: 0,
	savedVersion: '0.0.0',
	catalogFormatVersion: CATALOG_FORMAT_VERSION,
	installed: {},
	wasEnabled: [],
	sortBy: 'Downloads',
	filters: Filters.all,
	selectedGroup: 'SelectGroup',
	search: '',
	numberOfGroups: 4,
	groups: {},
	showHotKeys: true,
	// commnunity plugins (public catalog data lives in community-catalog.json)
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
	notesIdMigrationDone: false,
	keepDropDownValues: true
};
