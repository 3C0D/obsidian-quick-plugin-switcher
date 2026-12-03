import { FileSystemAdapter, Platform, SuggestModal } from 'obsidian';
import type { App } from 'obsidian';

/** Desktop only. Read the registry, never scan the disk or modify Obsidian's config. */
export function getKnownVaultPaths(app: App): string[] {
	if (!Platform.isDesktop) return [];
	try {
		const fs = window.require('fs');
		const path = window.require('path');
		let userData: string;
		try {
			// Electron knows the actual application config location (including overrides).
			userData = window.require('electron').remote.app.getPath('userData');
		} catch {
			const home = window.require('os').homedir();
			if (Platform.isWin) userData = path.join(home, 'AppData', 'Roaming', 'obsidian');
			else if (Platform.isMacOS) userData = path.join(home, 'Library', 'Application Support', 'obsidian');
			else if (Platform.isLinux) userData = path.join(home, '.config', 'obsidian');
			else return [];
		}
		const config: unknown = JSON.parse(fs.readFileSync(path.join(userData, 'obsidian.json'), 'utf8'));
		if (!config || typeof config !== 'object' || !('vaults' in config)) return [];
		const vaults = config.vaults;
		if (!vaults || typeof vaults !== 'object' || Array.isArray(vaults)) return [];
		const canonical = (value: string): string => {
			const real = fs.realpathSync(value);
			return Platform.isWin ? real.toLowerCase() : real;
		};
		const adapter = app.vault.adapter;
		if (!(adapter instanceof FileSystemAdapter)) return [];
		const seen = new Set<string>([canonical(adapter.getBasePath())]);
		const result: string[] = [];
		for (const entry of Object.values(vaults)) {
			if (!entry || typeof entry !== 'object' || !('path' in entry) || typeof entry.path !== 'string' || !path.isAbsolute(entry.path)) continue;
			try {
				if (!fs.statSync(entry.path).isDirectory()) continue;
				const key = canonical(entry.path);
				if (seen.has(key)) continue;
				seen.add(key);
				result.push(entry.path);
			} catch { /* Ignore stale or inaccessible entries, not the other vaults. */ }
		}
		return result.sort((a, b) => a.localeCompare(b));
	} catch {
		return [];
	}
}

interface VaultChoice { path: string | null; label: string }

/** null = browse manually; undefined = cancelled. */
export function chooseKnownVault(app: App, paths: string[]): Promise<string | null | undefined> {
	return new Promise((resolve) => {
		class VaultChooser extends SuggestModal<VaultChoice> {
			private selected = false;
			getSuggestions(query: string): VaultChoice[] {
				return [
					{ path: null, label: 'Choose another folder…' },
					...paths.filter((value) => value.toLowerCase().includes(query.toLowerCase()))
						.map((value) => ({ path: value, label: value.split(/[\\/]/).filter(Boolean).pop() || value }))
				];
			}
			renderSuggestion(choice: VaultChoice, el: HTMLElement): void {
				el.createDiv({ text: choice.label });
				if (choice.path) el.createDiv({ text: choice.path, cls: 'setting-item-description' });
			}
			onChooseSuggestion(choice: VaultChoice): void {
				this.selected = true;
				resolve(choice.path);
			}
			onClose(): void {
				super.onClose();
				// SuggestModal may close before dispatching onChooseSuggestion.
				queueMicrotask(() => { if (!this.selected) resolve(undefined); });
			}
		}
		const chooser = new VaultChooser(app);
		chooser.setPlaceholder('Choose a source vault or browse another folder');
		chooser.open();
	});
}
