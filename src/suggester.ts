import { searchRepositoryHistory, type RepositoryHistoryEntry } from './repository_history.ts';
import type { App } from 'obsidian';
import { AbstractInputSuggest, prepareFuzzySearch, TFolder } from 'obsidian';

/** Autocomplete suggester for vault folder paths, used in the notes folder setting. */
export class FolderSuggest extends AbstractInputSuggest<TFolder> {
	protected getSuggestions(query: string): TFolder[] | Promise<TFolder[]> {
		const result: TFolder[] = [];
		query = query.toLocaleLowerCase();
		for (const abstractFile of this.app.vault.getAllLoadedFiles()) {
			if (
				abstractFile instanceof TFolder &&
				abstractFile.path.toLocaleLowerCase().includes(query)
			) {
				result.push(abstractFile);
			}
		}
		return result;
	}

	renderSuggestion(value: TFolder, el: HTMLElement): void {
		el.createEl('span', { text: value.path });
	}

	selectSuggestion(value: TFolder, evt: MouseEvent | KeyboardEvent): void {
		this.setValue(value.path);
		super.selectSuggestion(value, evt);
		this.close();
	}
}

/** Fuzzy autocomplete suggester for installed plugins, used in PluginCommandsModal. */
export class PluginSuggest extends AbstractInputSuggest<PluginInstalled> {
	constructor(
		app: App,
		inputEl: HTMLInputElement,
		private readonly plugins: PluginInstalled[],
		private readonly onPick: (pluginItem: PluginInstalled) => void
	) {
		super(app, inputEl);
	}

	protected getSuggestions(query: string): PluginInstalled[] {
		const trimmed = query.trim();
		if (!trimmed) {
			return this.plugins;
		}
		const fuzzy = prepareFuzzySearch(trimmed);
		const matches: Array<{ item: PluginInstalled; score: number }> = [];
		for (const pluginItem of this.plugins) {
			const match = fuzzy(`${pluginItem.name} (${pluginItem.id})`);
			if (match) {
				matches.push({ item: pluginItem, score: match.score });
			}
		}
		matches.sort((a, b) => b.score - a.score);
		return matches.map((entry) => entry.item);
	}

	renderSuggestion(value: PluginInstalled, el: HTMLElement): void {
		el.createEl('span', { text: `${value.name} (${value.id})` });
	}

	selectSuggestion(value: PluginInstalled, evt: MouseEvent | KeyboardEvent): void {
		this.setValue(`${value.name} (${value.id})`);
		this.onPick(value);
		super.selectSuggestion(value, evt);
		this.close();
	}
}

/** Recent validated GitHub repositories, searchable by owner, repository or plugin name. */
export class RepositorySuggest extends AbstractInputSuggest<RepositoryHistoryEntry> {
	constructor(app: App, inputEl: HTMLInputElement,
		private readonly history: () => RepositoryHistoryEntry[],
		private readonly onPick: (entry: RepositoryHistoryEntry) => void,
		private readonly field: 'repository' | 'owner' | 'name' = 'repository') {
		super(app, inputEl);
	}
	protected getSuggestions(query: string): RepositoryHistoryEntry[] {
		if (this.field === 'repository') return searchRepositoryHistory(this.history(), query);
		const seen = new Set<string>();
		return this.history().filter((entry) => {
			const value = entry.repository.split('/')[this.field === 'owner' ? 0 : 1];
			const key = value.toLocaleLowerCase();
			if (seen.has(key) || !key.includes(query.trim().toLocaleLowerCase())) return false;
			seen.add(key);
			return true;
		});
	}
	renderSuggestion(entry: RepositoryHistoryEntry, el: HTMLElement): void {
		if (this.field === 'repository') {
			el.createEl('div', { text: entry.name });
			el.createEl('small', { text: entry.repository, cls: 'setting-item-description' });
		} else {
			el.createEl('div', { text: entry.repository.split('/')[this.field === 'owner' ? 0 : 1] });
		}
	}
	selectSuggestion(entry: RepositoryHistoryEntry): void {
		this.onPick(entry);
		this.close();
	}
}
