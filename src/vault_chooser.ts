import { FileSystemAdapter, Platform, SuggestModal } from 'obsidian';
import type { App, Modal } from 'obsidian';

/** Minimal slice of the QPS plugin needed to tie the chooser to the plugin lifecycle. */
export interface ModalTracker {
	trackModal(modal: Modal): boolean;
	untrackModal(modal: Modal): void;
}

export interface KnownVaultEntry {
	path: string;
	isOpen: boolean;
}

/** Desktop only. Read the registry, never scan the disk or modify Obsidian's config. */
export function getKnownVaultEntries(app: App): KnownVaultEntry[] {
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
		const result: KnownVaultEntry[] = [];
		for (const entry of Object.values(vaults)) {
			if (!entry || typeof entry !== 'object' || !('path' in entry) || typeof entry.path !== 'string' || !path.isAbsolute(entry.path)) continue;
			try {
				if (!fs.statSync(entry.path).isDirectory()) continue;
				const key = canonical(entry.path);
				if (seen.has(key)) continue;
				seen.add(key);
				const isOpen = 'open' in entry && entry.open === true;
				result.push({ path: entry.path, isOpen });
			} catch { /* Ignore stale or inaccessible entries, not the other vaults. */ }
		}
		return result.sort((a, b) => a.path.localeCompare(b.path));
	} catch {
		return [];
	}
}

/** Desktop only. Returns known vault paths excluding the current vault. */
export function getKnownVaultPaths(app: App): string[] {
	return getKnownVaultEntries(app).map((entry) => entry.path);
}

/** Desktop only. Best-effort check against obsidian.json `open: true` flag. */
export function isKnownVaultOpen(app: App, vaultPath: string): boolean {
	if (!Platform.isDesktop) return false;
	try {
		const fs = window.require('fs');
		const canonical = (value: string): string => {
			const real = fs.realpathSync(value);
			return Platform.isWin ? real.toLowerCase() : real;
		};
		const targetKey = canonical(vaultPath);
		return getKnownVaultEntries(app).some((entry) => {
			if (!entry.isOpen) return false;
			try {
				return canonical(entry.path) === targetKey;
			} catch {
				return false;
			}
		});
	} catch {
		return false;
	}
}

interface VaultChoice { path: string | null; label: string }

export interface ChooseKnownVaultOptions {
	placeholder?: string;
	openPaths?: ReadonlySet<string>;
}

/** null = browse manually; undefined = cancelled. */
export function chooseKnownVault(
	app: App,
	tracker: ModalTracker,
	paths: string[],
	options: ChooseKnownVaultOptions = {}
): Promise<string | null | undefined> {
	return new Promise((resolve) => {
		class VaultChooser extends SuggestModal<VaultChoice> {
			private selected = false;
			constructor(app: App) {
				super(app);
			}
			onOpen(): void {
				// trackModal closes the chooser itself when the plugin is unloading.
				if (!tracker.trackModal(this)) return;
				super.onOpen();
			}
			getSuggestions(query: string): VaultChoice[] {
				return [
					{ path: null, label: 'Choose another folder…' },
					...paths.filter((value) => value.toLowerCase().includes(query.toLowerCase()))
						.map((value) => {
							const base = value.split(/[\\/]/).filter(Boolean).pop() || value;
							const label = options.openPaths?.has(value) ? `${base} (open)` : base;
							return { path: value, label };
						})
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
				tracker.untrackModal(this);
				super.onClose();
				// SuggestModal may close before dispatching onChooseSuggestion.
				queueMicrotask(() => { if (!this.selected) resolve(undefined); });
			}
		}
		const chooser = new VaultChooser(app);
		chooser.setPlaceholder(
			options.placeholder ?? 'Choose a source vault or browse another folder'
		);
		chooser.open();
	});
}
