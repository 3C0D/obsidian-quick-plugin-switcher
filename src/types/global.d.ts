import type { RepositoryHistoryEntry } from '../repository_history.ts';
import type { PluginManifest } from 'obsidian';
import type { CommFilters, Filters, SortBy, TargetPlatform } from './variables.ts';
import 'obsidian-typings';

declare module 'obsidian' {
	interface DataAdapter {
		getFullPath: (normalizedPath: string) => string;
	}
}

declare global {
	interface StringString {
		[key: string]: string;
	}

	interface PluginInstalled extends PluginManifest {
		enabled: boolean;
		groupInfo: PluginGroupInfo;
		delayed: boolean;
		time: number;
		commandified?: boolean;
		toUpdate?: boolean;
		target?: TargetPlatform;
	}

	interface PluginGroupInfo {
		hidden: boolean;
		groupIndices: number[];
		groupWasEnabled: boolean;
	}

	interface PluginCommGroupInfo {
		hidden: boolean;
		groupIndices: number[];
	}

	interface QPSSettings {
		lastFetchExe: number;
		savedVersion: string;
		/**
		 * data.json marker: CATALOG_FORMAT_VERSION when the community catalog lives in
		 * community-catalog.json, 0 while a legacy inline catalog still has to be migrated.
		 */
		catalogFormatVersion: number;
		installed: Record<string, PluginInstalled>;
		wasEnabled: string[];
		sortBy: keyof typeof SortBy;
		filters: keyof typeof Filters;
		selectedGroup: string;
		search: string;
		numberOfGroups: number;
		groups: Record<
			number,
			{
				name: string;
				delayed: boolean;
				time: number;
				applied: boolean;
				hidden: boolean;
			}
		>;
		showHotKeys: boolean;
		/**
		 * Official community plugin ids in release order. Public data: kept in memory only,
		 * persisted in community-catalog.json.
		 */
		plugins: string[];
		/**
		 * Community catalog merged with the user's customizations (groups, hidden, notes).
		 * data.json only keeps the user-owned part, see PluginCommUserData.
		 */
		commPlugins: Record<string, PluginCommInfo>;
		unofficialPluginRepos: Record<string, string>;
		repositoryHistory?: RepositoryHistoryEntry[];
		unofficialPluginZipMode: Record<string, boolean>;
		filtersComm: keyof typeof CommFilters;
		selectedGroupComm: string;
		numberOfGroupsComm: number;
		groupsComm: Record<number, { name: string; hidden: boolean }>;
		byAuthor: boolean;
		invertFiltersComm: boolean;
		commPluginsNotesFolder: string;
		notesIdMigrationDone: boolean;
		keepDropDownValues: boolean;
	}

	interface CommPlugin {
		name: string;
		id: string;
		description: string;
		author: string;
		repo: string;
	}

	interface PluginCommInfo extends CommPlugin {
		groupCommInfo: PluginCommGroupInfo;
		downloads: number;
		updated: number;
		hasNote: boolean;
	}

	interface WindowWithElectron {
		electron: {
			remote: {
				dialog: {
					showOpenDialogSync(options: {
						defaultPath?: string;
						title?: string;
						properties?: string[];
						filters?: Array<{ name: string; extensions: string[] }>;
					}): string[] | undefined;
					showSaveDialogSync(options: {
						title?: string;
						filters?: Array<{ name: string; extensions: string[] }>;
					}): string | undefined;
				};
				shell: {
					openPath(path: string): Promise<string>;
				};
			};
		};
	}
}

export type CommPlugins = Record<string, PluginCommInfo>;

export type KeyToSettingsMapType = {
	[key: string]: () => Promise<void> | void;
};
