import {
	ButtonComponent,
	FileSystemAdapter,
	Modal,
	Notice,
	Platform,
	type PluginManifest,
	setIcon,
	Setting,
	ToggleComponent
} from 'obsidian';
import type { CPModal } from './community-plugins_modal.ts';
import { installAllPluginsInGroup } from './groups.ts';
import type { QPSModal } from './main_modal.ts';
import {
	getInstalled,
	getOfficialCommunityPluginIds,
	isCommunityPluginCatalogLoaded,
	isDevelopmentFolder,
	reOpenModal,
	SELF_PLUGIN_ID
} from './modal_utils.ts';
import { isValidPluginId } from './plugin_id.ts';
import { confirm } from './secondary_modals.ts';
import { clearTemporarySwitchState } from './temporary_switch.ts';
import { chooseKnownVault, getKnownVaultEntries } from './vault_chooser.ts';
import {
	chooseVaultConfigFolder,
	compareExportVersions,
	computeDataAllState,
	copyPluginDirectoryAtomic,
	type ExportFs,
	type ExportPath,
	type ExportPluginOrigin,
	type ExportVersionStatus,
	findVaultConfigFolders,
	formatStatusBadge,
	hasSourceDataFile,
	readVaultEnabledPluginIds,
	readVaultDelayedPluginIds
} from './vault_export.ts';

export interface ImportPluginCandidate {
	id: string;
	name: string;
	sourceVersion: string;
	targetVersion: string | null;
	existsInTarget: boolean;
	status: ExportVersionStatus;
	origin: ExportPluginOrigin;
	sourceDir: string;
	sourceEnabled: boolean;
	/** True when the source plugin folder contains a data.json to copy. */
	hasSourceData: boolean;
	/** Startup delay (seconds) read from the source QPS data.json, if any. */
	sourceDelay?: number;
}

export interface InspectImportResult {
	candidates: ImportPluginCandidate[];
	skippedFolders: string[];
}

interface NodeFsWithRealpath extends ExportFs {
	realpathSync(targetPath: string): string;
}

interface NodePathWithRelative extends ExportPath {
	relative(from: string, to: string): string;
	isAbsolute(targetPath: string): boolean;
	sep: string;
}

async function ensureCatalogLoaded(modal: QPSModal | CPModal): Promise<boolean> {
	await modal.plugin.ensureCatalog();
	if (modal.plugin.isUnloading()) return false;
	if (!isCommunityPluginCatalogLoaded(modal.plugin.settings)) {
		new Notice('Community catalog not loaded, try again online', 3500);
		return false;
	}
	return true;
}

export async function installFromList(
	modal: QPSModal | CPModal,
	enable = false
): Promise<void> {
	if (!Platform.isDesktop) {
		new Notice('File import only available in desktop version', 3000);
		return;
	}
	if (!(await ensureCatalogLoaded(modal))) return;

	const pluginList = await getPluginListFromFile();
	if (!pluginList) return;

	const plugins = Object.keys(modal.plugin.settings.commPlugins).filter((id) =>
		pluginList.includes(id)
	);
	if (!plugins.length) {
		new Notice('Found no plugin to install', 2500);
		return;
	}
	await installAllPluginsInGroup(modal, plugins, enable);
}

async function getPluginListFromFile(): Promise<string[] | null> {
	if (!Platform.isDesktop) {
		new Notice('File import only available in desktop version', 3000);
		return null;
	}

	const properties = ['openFile'];
	const filePaths = (
		window as unknown as WindowWithElectron
	).electron!.remote.dialog.showOpenDialogSync({
		title: 'Pick json list file of plugins to install',
		properties,
		filters: [{ name: 'JsonList', extensions: ['json'] }]
	}) as string[] | undefined;

	if (filePaths && filePaths.length) {
		try {
			const fs = window.require('fs');
			const contenu = fs.readFileSync(filePaths[0], 'utf-8');
			const pluginList = JSON.parse(contenu);
			if (Array.isArray(pluginList)) {
				return pluginList;
			} else {
				console.error('this file is not a JSON list.');
				new Notice('Error: The selected file is not a valid JSON list.', 3000);
			}
		} catch (erreur) {
			const errorMsg = erreur instanceof Error ? erreur.message : String(erreur);
			console.error('Error reading JSON file: ', errorMsg);
			new Notice('Error: Could not read the selected JSON file.', 3000);
		}
	}
	return null;
}

export async function getPluginsList(
	modal: QPSModal | CPModal,
	_save = false
): Promise<void> {
	if (!Platform.isDesktop) {
		new Notice('File export only available in desktop version', 3000);
		return;
	}

	const installed = getInstalled(modal.app);
	const filePath = (
		window as unknown as WindowWithElectron
	).electron!.remote.dialog.showSaveDialogSync({
		title: 'Save installed plugins list as JSON',
		filters: [{ name: 'JSON Files', extensions: ['json'] }]
	}) as string | undefined;
	if (filePath && filePath.length) {
		try {
			const jsonContent = JSON.stringify(installed, null, 2);
			const fs = window.require('fs');
			fs.writeFileSync(filePath, jsonContent);
			new Notice(`${filePath} created`, 2500);
		} catch (error) {
			const errorMsg = error instanceof Error ? error.message : String(error);
			console.error('Error saving JSON file:', errorMsg);
			new Notice('Error: Could not save the JSON file.', 3000);
		}
	}
}

/** Scans a source vault's plugins folder, isolating unreadable/invalid entries. */
export function inspectImportCandidates(
	fs: ExportFs,
	path: ExportPath,
	sourcePluginsDir: string,
	targetPluginsDir: string,
	targetManifests: Record<string, PluginManifest>,
	sourceEnabledIds: ReadonlySet<string>,
	sourceDelayedIds?: ReadonlyMap<string, number>,
	checkDevFolder: (dir: string) => boolean = isDevelopmentFolder,
	classifyOrigin: (pluginId: string) => ExportPluginOrigin = () => 'unknown'
): InspectImportResult {
	const candidates: ImportPluginCandidate[] = [];
	const skippedFolders: string[] = [];
	const seenIds = new Set<string>();

	for (const pluginFolder of fs.readdirSync(sourcePluginsDir)) {
		const pluginFolderPath = path.join(sourcePluginsDir, pluginFolder);
		const manifestJsonPath = path.join(pluginFolderPath, 'manifest.json');
		const mainJsPath = path.join(pluginFolderPath, 'main.js');

		try {
			if (checkDevFolder(pluginFolderPath)) {
				continue;
			}
			if (!fs.existsSync(manifestJsonPath) || !fs.existsSync(mainJsPath)) {
				continue;
			}
			const manifestData: unknown = JSON.parse(
				fs.readFileSync(manifestJsonPath, 'utf-8')
			);
			if (
				!manifestData ||
				typeof manifestData !== 'object' ||
				!('id' in manifestData) ||
				!isValidPluginId(manifestData.id)
			) {
				throw new Error('Invalid plugin manifest ID');
			}
			const id = manifestData.id;
			if (id === SELF_PLUGIN_ID || seenIds.has(id)) continue;
			seenIds.add(id);

			const rawName = 'name' in manifestData ? manifestData.name : undefined;
			const rawVersion = 'version' in manifestData ? manifestData.version : undefined;
			const name =
				typeof rawName === 'string' && rawName.trim().length > 0 ? rawName.trim() : id;
			const sourceVersion =
				typeof rawVersion === 'string' && rawVersion.trim().length > 0
					? rawVersion.trim()
					: '0.0.0';

			const targetDir = path.join(targetPluginsDir, id);
			const targetManifest = targetManifests[id];
			let existsInTarget = Boolean(targetManifest);
			if (!existsInTarget) {
				try {
					existsInTarget = fs.existsSync(targetDir);
				} catch {
					existsInTarget = false;
				}
			}
			let targetVersion: string | null = null;
			if (targetManifest?.version && targetManifest.version.trim().length > 0) {
				targetVersion = targetManifest.version.trim();
			} else if (existsInTarget) {
				try {
					const targetManifestPath = path.join(targetDir, 'manifest.json');
					if (fs.existsSync(targetManifestPath)) {
						const parsed: unknown = JSON.parse(
							fs.readFileSync(targetManifestPath, 'utf-8')
						);
						if (
							parsed &&
							typeof parsed === 'object' &&
							'version' in parsed &&
							typeof parsed.version === 'string' &&
							parsed.version.trim().length > 0
						) {
							targetVersion = parsed.version.trim();
						}
					}
				} catch {
					targetVersion = null;
				}
			}

			const status: ExportVersionStatus = existsInTarget
				? targetVersion === null
					? 'unknown'
					: compareExportVersions(sourceVersion, targetVersion)
				: 'missing';

			candidates.push({
				id,
				name,
				sourceVersion,
				targetVersion,
				existsInTarget,
				status,
				origin: classifyOrigin(id),
				sourceDir: pluginFolderPath,
				sourceEnabled: sourceEnabledIds.has(id),
				hasSourceData: hasSourceDataFile(fs, path, pluginFolderPath),
				sourceDelay: sourceDelayedIds?.get(id)
			});
		} catch (error: unknown) {
			skippedFolders.push(pluginFolder);
			console.warn(
				`Quick Plugin Switcher skipped source plugin folder ${pluginFolder}:`,
				error
			);
		}
	}

	candidates.sort((left, right) =>
		left.name.localeCompare(right.name, undefined, { sensitivity: 'base' })
	);
	return { candidates, skippedFolders };
}

function buildImportOverwriteMessage(
	existingSelected: ImportPluginCandidate[],
	dataIds: ReadonlySet<string>
): string {
	const downgrades = existingSelected.filter((item) => item.status === 'downgrade');
	const preview = existingSelected
		.slice(0, 6)
		.map((item) =>
			item.status === 'downgrade' && item.targetVersion
				? `⚠ ${item.name} (${item.sourceVersion} < ${item.targetVersion})`
				: item.name
		)
		.join(', ');
	const remainder =
		existingSelected.length > 6 ? ` (+${existingSelected.length - 6} more)` : '';
	const parts = [
		`Overwrite ${existingSelected.length} installed plugin${existingSelected.length === 1 ? '' : 's'}: ${preview}${remainder}?`
	];
	if (downgrades.length > 0) {
		parts.push(
			`${downgrades.length} would be downgraded.`
		);
	}
	const withData = existingSelected.filter((item) => dataIds.has(item.id)).length;
	if (withData > 0) {
		parts.push(
			`Data will be replaced for ${withData} of them (${existingSelected.length - withData} will keep the existing data.json).`
		);
	} else {
		parts.push('The existing data.json files will be kept.');
	}
	return parts.join(' ');
}

function buildImportCompleteNotice(
	importedCount: number,
	enabledCount: number,
	sourceVaultLabel: string,
	failed: string[],
	activationFailures: string[]
): string | DocumentFragment {
	const enabledPart = enabledCount > 0 ? ` (${enabledCount} enabled)` : '';
	const prefix = `Imported ${importedCount} plugin${importedCount === 1 ? '' : 's'} from "${sourceVaultLabel}"${enabledPart}. Use `;
	const tailParts = [
		' to update official & unofficial plugins. Restart Obsidian if an imported plugin does not appear.'
	];
	if (failed.length > 0) tailParts.push(` Failed: ${failed.join(', ')}.`);
	if (activationFailures.length > 0) {
		tailParts.push(` Could not enable: ${activationFailures.join(', ')}.`);
	}
	const tail = tailParts.join('');

	if (typeof DocumentFragment === 'undefined' || typeof document === 'undefined') {
		return `${prefix}🚀${tail}`;
	}
	const fragment = document.createDocumentFragment();
	fragment.appendText(prefix);
	const iconSpan = document.createElement('span');
	iconSpan.className = 'qps-notice-icon';
	iconSpan.setAttribute('aria-label', 'Updates');
	setIcon(iconSpan, 'rocket');
	fragment.appendChild(iconSpan);
	fragment.appendText(tail);
	return fragment;
}

interface ImportModalConfig {
	parentModal: QPSModal | CPModal;
	sourceVaultLabel: string;
	sourceConfigName: string;
	targetPluginsDir: string;
	candidates: ImportPluginCandidate[];
}

class ImportFromVaultModal extends Modal {
	private selectedIds = new Set<string>();
	private enabledStates = new Map<string, boolean>();
	private checkboxes = new Map<string, HTMLInputElement>();
	private toggles = new Map<string, { component: ToggleComponent; wrapper: HTMLElement }>();
	private selectAllCheckbox: HTMLInputElement | null = null;
	private dataAllCheckbox: HTMLInputElement | null = null;
	private countEl: HTMLElement | null = null;
	private importButton: ButtonComponent | null = null;
	/** Plugins selected to carry their source data.json. Pre-filled like the old global toggle. */
	private dataIds = new Set<string>();
	private dataRows = new Map<
		string,
		{ input: HTMLInputElement; wrapper: HTMLElement; hasSourceData: boolean }
	>();
	private syncEnabledState = true;
	private importing = false;
	private syncSetting: Setting | null = null;

	constructor(private readonly config: ImportModalConfig) {
		super(config.parentModal.app);
		// Nothing is pre-selected here either: the same rule as the export modal, which only
		// pre-selects QPS and only when the target vault is missing it.
		for (const candidate of config.candidates) {
			this.enabledStates.set(candidate.id, candidate.sourceEnabled);
			// Default mirrors the previous "Copy plugin data" default: everything that has data.
			if (candidate.hasSourceData) this.dataIds.add(candidate.id);
		}
	}

	onOpen(): void {
		if (!this.config.parentModal.plugin.trackModal(this)) return;
		const { contentEl, modalEl } = this;
		modalEl.addClass('qps-export-modal');
		contentEl.empty();

		contentEl.createEl('h3', { text: 'Import plugins from another vault' });
		contentEl.createDiv({
			cls: 'setting-item-description qps-export-target',
			text: `Source: ${this.config.sourceVaultLabel} (${this.config.sourceConfigName}/plugins)`
		});

		this.syncSetting = new Setting(contentEl)
			.setName('Sync enabled state')
			.setDesc('Match the enabled state from the source vault.')
			.addToggle((toggle) =>
				toggle.setValue(this.syncEnabledState).onChange((value) => {
					this.applySyncEnabledState(value);
				})
			);
		this.syncSetting.settingEl.addClass('qps-export-sync-toggle');

		const toolbar = contentEl.createDiv({ cls: 'qps-export-toolbar' });
		const selectAllLabel = toolbar.createEl('label', { cls: 'qps-export-select-all' });
		const selectAll = selectAllLabel.createEl('input', { type: 'checkbox' });
		selectAllLabel.createSpan({ text: 'Select all' });
		selectAll.addEventListener('change', () => {
			this.selectedIds.clear();
			if (selectAll.checked) {
				for (const candidate of this.config.candidates) {
					this.selectedIds.add(candidate.id);
				}
			}
			for (const [id, input] of this.checkboxes) {
				input.checked = this.selectedIds.has(id);
			}
			this.syncToggleDisabledStates();
			this.syncDataRowStates();
			this.updateSummary();
		});
		this.selectAllCheckbox = selectAll;

		// Master Data box, mirroring the export modal: one click for every eligible row.
		const dataAllLabel = toolbar.createEl('label', { cls: 'qps-export-select-all qps-export-data-all' });
		const dataAll = dataAllLabel.createEl('input', { type: 'checkbox' });
		dataAllLabel.createSpan({ text: 'Data for all' });
		dataAll.addEventListener('change', () => {
			for (const candidate of this.config.candidates) {
				if (!candidate.hasSourceData) continue;
				if (dataAll.checked) this.dataIds.add(candidate.id);
				else this.dataIds.delete(candidate.id);
			}
			for (const [id, entry] of this.dataRows) {
				entry.input.checked = this.dataIds.has(id);
			}
			this.syncDataAllState();
			this.updateSummary();
		});
		this.dataAllCheckbox = dataAll;

		this.countEl = toolbar.createSpan({ cls: 'qps-export-count' });

		// Column headers get their own row so they line up with the values below, and the
		// summary keeps the whole first row instead of being squeezed into it.
		const headers = contentEl.createDiv({ cls: 'qps-import-headers' });
		headers.createSpan({ cls: 'qps-import-header-spacer' });
		headers.createSpan({ cls: 'qps-import-source-header', text: 'Source' });
		headers.createSpan({ cls: 'qps-import-data-header', text: 'Data' });
		headers.createSpan({ cls: 'qps-import-enabled-header', text: 'Enable' });

		const listEl = contentEl.createDiv({ cls: 'qps-export-list' });
		this.checkboxes.clear();
		this.toggles.clear();
		this.dataRows.clear();
		for (const candidate of this.config.candidates) {
			this.renderRow(listEl, candidate);
		}

		const footer = contentEl.createDiv({ cls: 'qps-import-footer' });
		const legend = footer.createDiv({ cls: 'qps-import-legend' });
		const onLegend = legend.createSpan({ cls: 'qps-import-legend-item' });
		onLegend.createSpan({ cls: 'qps-import-source-dot qps-import-source-dot-on' });
		onLegend.createSpan({ text: 'Enabled in source' });
		const offLegend = legend.createSpan({ cls: 'qps-import-legend-item' });
		offLegend.createSpan({ cls: 'qps-import-source-dot qps-import-source-dot-off' });
		offLegend.createSpan({ text: 'Disabled in source' });

		const actions = footer.createDiv({ cls: 'qps-export-actions' });
		new ButtonComponent(actions).setButtonText('Cancel').onClick(() => {
			if (!this.importing) this.close();
		});
		this.importButton = new ButtonComponent(actions).setCta().onClick(() => {
			void this.runImport();
		});

		this.syncDataRowStates();
		this.syncDataAllState();
		this.syncToggleDisabledStates();
		this.updateSummary();
	}

	private applySyncEnabledState(sync: boolean): void {
		this.syncEnabledState = sync;
		// ON pre-fills the row switches with the source vault's enabled state;
		// OFF keeps this vault's current enabled state (new plugins stay disabled).
		for (const candidate of this.config.candidates) {
			const next = sync ? candidate.sourceEnabled : this.localEnabled(candidate);
			this.enabledStates.set(candidate.id, next);
			this.toggles.get(candidate.id)?.component.setValue(next);
		}
		this.syncSetting?.setDesc(
			sync
				? 'Match the enabled state from the source vault.'
				: "Keep this vault's enabled state (new plugins arrive disabled)."
		);
	}

	private localEnabled(candidate: ImportPluginCandidate): boolean {
		const id = candidate.id;
		return Boolean(
			this.app.plugins.getPlugin?.(id) ||
				this.app.plugins.enabledPlugins?.has(id) ||
				this.config.parentModal.plugin.settings.installed[id]?.enabled
		);
	}

	private renderRow(container: HTMLElement, candidate: ImportPluginCandidate): void {
		const row = container.createDiv({ cls: 'qps-export-row qps-import-row' });
		const label = row.createEl('label', { cls: 'qps-import-row-label' });
		const input = label.createEl('input', { type: 'checkbox' });
		input.checked = this.selectedIds.has(candidate.id);
		input.addEventListener('change', () => {
			if (input.checked) this.selectedIds.add(candidate.id);
			else this.selectedIds.delete(candidate.id);
			this.syncToggleDisabledStates();
			this.syncDataRowStates();
			this.updateSummary();
		});
		this.checkboxes.set(candidate.id, input);

		const main = label.createDiv({ cls: 'qps-export-row-main' });
		const titleLine = main.createDiv({ cls: 'qps-export-row-title' });
		titleLine.createSpan({ text: candidate.name });
		titleLine.createSpan({
			cls: 'qps-export-version',
			text: `v${candidate.sourceVersion}`
		});
		if (candidate.origin === 'official') {
			titleLine.createSpan({
				cls: 'qps-export-origin qps-export-origin-official',
				text: 'Official'
			});
		} else if (candidate.origin === 'unofficial') {
			titleLine.createSpan({
				cls: 'qps-export-origin qps-export-origin-unofficial',
				text: 'Unofficial'
			});
		}

		const badge = formatStatusBadge(candidate, 'Current is newer');
		label.createSpan({ cls: `qps-export-badge ${badge.cls}`, text: badge.text });

		const sourceCol = row.createDiv({ cls: 'qps-import-source-col' });
		const sourceStateLabel = candidate.sourceEnabled
			? 'Enabled in source'
			: 'Disabled in source';
		sourceCol.createSpan({
			cls: candidate.sourceEnabled
				? 'qps-import-source-dot qps-import-source-dot-on'
				: 'qps-import-source-dot qps-import-source-dot-off',
			attr: { 'aria-label': sourceStateLabel, title: sourceStateLabel }
		});

		const dataWrapper = row.createDiv({ cls: 'qps-export-data qps-import-data' });
		const dataLabel = dataWrapper.createEl('label', { cls: 'qps-export-data-label' });
		const dataInput = dataLabel.createEl('input', { type: 'checkbox' });
		dataInput.checked = candidate.hasSourceData && this.dataIds.has(candidate.id);
		dataInput.disabled = !candidate.hasSourceData;
		dataLabel.createSpan({ text: 'Data' });
		const dataTitle = candidate.hasSourceData
			? 'Copy this plugin data.json (settings and state)'
			: 'This plugin has no data.json in the source vault';
		dataLabel.setAttribute('aria-label', dataTitle);
		dataLabel.setAttribute('title', dataTitle);
		dataInput.addEventListener('change', () => {
			if (dataInput.checked) this.dataIds.add(candidate.id);
			else this.dataIds.delete(candidate.id);
			this.syncDataAllState();
			this.updateSummary();
		});
		this.dataRows.set(candidate.id, {
			input: dataInput,
			wrapper: dataWrapper,
			hasSourceData: candidate.hasSourceData
		});

		const toggleWrapper = row.createDiv({ cls: 'qps-import-toggle' });
		const toggle = new ToggleComponent(toggleWrapper)
			.setValue(this.enabledStates.get(candidate.id) ?? false)
			.setTooltip('Enable after import')
			.onChange((value) => {
				this.enabledStates.set(candidate.id, value);
			});
		this.toggles.set(candidate.id, { component: toggle, wrapper: toggleWrapper });
	}

	/** Reflects the per-row Data choices on the master box (checked / indeterminate / off). */
	private syncDataAllState(): void {
		if (!this.dataAllCheckbox) return;
		const withData = this.config.candidates.filter(
			(item) => item.hasSourceData && this.dataIds.has(item.id)
		).length;
		const available = this.config.candidates.filter((item) => item.hasSourceData).length;
		const state = computeDataAllState(available, withData, this.importing);
		this.dataAllCheckbox.checked = state.checked;
		this.dataAllCheckbox.indeterminate = state.indeterminate;
		this.dataAllCheckbox.disabled = state.disabled;
	}

	/** A row that is not selected carries nothing: its Data box is shown but inactive. */
	private syncDataRowStates(): void {
		for (const [id, entry] of this.dataRows) {
			const disabled =
				this.importing || !this.selectedIds.has(id) || !entry.hasSourceData;
			entry.input.disabled = disabled;
			entry.wrapper.toggleClass('qps-export-data-disabled', disabled);
		}
	}

	private syncToggleDisabledStates(): void {
		for (const [id, entry] of this.toggles) {
			const disabled = this.importing || !this.selectedIds.has(id);
			entry.component.setDisabled(disabled);
			entry.wrapper.toggleClass('qps-import-toggle-disabled', disabled);
		}
	}

	private updateSummary(): void {
		const total = this.config.candidates.length;
		const selected = this.selectedIds.size;
		const existingCount = this.config.candidates.filter(
			(item) => item.existsInTarget
		).length;
		if (this.selectAllCheckbox) {
			this.selectAllCheckbox.checked = total > 0 && selected === total;
			this.selectAllCheckbox.indeterminate = selected > 0 && selected < total;
		}
		// Counted on the effective intersection: selected rows that actually carry data.
		const withData = [...this.selectedIds].filter((id) => this.dataIds.has(id)).length;
		if (this.countEl) {
			const installedHint =
				existingCount > 0 ? ` · ${existingCount} already installed` : '';
			const dataHint = withData > 0 ? ` · data for ${withData}` : '';
			this.countEl.setText(`${selected} / ${total} selected${installedHint}${dataHint}`);
		}
		if (this.importButton) {
			const dataHint = withData > 0 ? `, data for ${withData}` : '';
			this.importButton
				.setButtonText(selected > 0 ? `Import (${selected}${dataHint})` : 'Import')
				.setDisabled(this.importing || selected === 0);
		}
	}

	private async runImport(): Promise<void> {
		if (this.importing || this.selectedIds.size === 0) return;
		const plugin = this.config.parentModal.plugin;
		const chosen = this.config.candidates.filter((item) => this.selectedIds.has(item.id));
		const existingSelected = chosen.filter((item) => item.existsInTarget);

		if (existingSelected.length > 0) {
			const confirmed = await confirm(
				this.app,
				buildImportOverwriteMessage(existingSelected, this.dataIds),
				420,
				undefined,
				{ destructive: true, plugin }
			);
			if (!confirmed || plugin.isUnloading()) return;
		}

		this.importing = true;
		this.syncToggleDisabledStates();
		this.syncDataRowStates();
		this.syncDataAllState();
		this.updateSummary();
		const fs = window.require('fs') as ExportFs;
		const path = window.require('path') as ExportPath;

		try {
			fs.mkdirSync(this.config.targetPluginsDir, { recursive: true });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			console.error('Could not prepare plugins directory:', error);
			new Notice(`Could not prepare plugins folder: ${message}`, 5000);
			this.importing = false;
			this.syncToggleDisabledStates();
			this.syncDataAllState();
			this.updateSummary();
			return;
		}

		const copied: ImportPluginCandidate[] = [];
		const failed: string[] = [];
		const previouslyEnabled = new Set<string>();
		for (const candidate of chosen) {
			const targetDir = path.join(this.config.targetPluginsDir, candidate.id);
			const wasRunning = Boolean(this.app.plugins.getPlugin?.(candidate.id));
			// Capture before disablePlugin() mutates in-memory enabledPlugins.
			if (
				wasRunning ||
				this.app.plugins.enabledPlugins?.has(candidate.id) ||
				plugin.settings.installed[candidate.id]?.enabled
			) {
				previouslyEnabled.add(candidate.id);
			}
			try {
				if (wasRunning) {
					await this.app.plugins.disablePlugin(candidate.id);
				}
				copyPluginDirectoryAtomic(fs, path, candidate.sourceDir, targetDir, candidate.id, {
					copyData: this.dataIds.has(candidate.id)
				});
				copied.push(candidate);
			} catch (error) {
				console.error(`Failed to import plugin ${candidate.id}:`, error);
				if (wasRunning) {
					// Keep runtime state aligned with the saved one after a failed copy.
					try {
						await this.app.plugins.enablePlugin(candidate.id);
					} catch (reEnableError: unknown) {
						console.warn(`Could not re-enable ${candidate.id} after a failed import:`, reEnableError);
					}
				}
				failed.push(candidate.name);
			}
		}

		let enabledCount = 0;
		const activationFailures: string[] = [];
		if (copied.length > 0) {
			try {
				await this.app.plugins.loadManifests();
			} catch (error) {
				console.error('Could not reload plugin manifests after import:', error);
			}
			for (const candidate of copied) {
				const shouldEnable = this.enabledStates.get(candidate.id) === true;
				try {
					plugin.cancelDelayedPluginEnable?.(candidate.id);
					clearTemporarySwitchState(plugin, candidate.id);
					if (shouldEnable) {
						await this.app.plugins.enablePluginAndSave(candidate.id);
						if (!this.app.plugins.getPlugin(candidate.id)) {
							throw new Error('The plugin was not activated.');
						}
						enabledCount++;
					} else if (previouslyEnabled.has(candidate.id)) {
						await this.app.plugins.disablePluginAndSave(candidate.id);
					}
				} catch (error) {
					console.warn(`Could not update state for imported plugin ${candidate.id}:`, error);
					if (shouldEnable) activationFailures.push(candidate.name);
				}
			}
		}

		this.importing = false;
		this.syncDataAllState();
		if (copied.length > 0) {
			const noticeContent = buildImportCompleteNotice(
				copied.length,
				enabledCount,
				this.config.sourceVaultLabel,
				failed,
				activationFailures
			);
			new Notice(
				noticeContent,
				failed.length > 0 || activationFailures.length > 0 ? 10000 : 7000
			);
			this.close();
			if (!plugin.isUnloading()) {
				// Sync settings.installed with the manifests just reloaded, so the
				// imported plugins appear right away.
				try {
					await plugin.installedUpdate();
				} catch (error: unknown) {
					console.warn('Could not refresh the installed plugins after import:', error);
				}
				// Sync enabled state also carries the source startup delay (only when set there).
				if (this.syncEnabledState) {
					let delayedApplied = 0;
					for (const candidate of copied) {
						const time = candidate.sourceDelay;
						const entry = plugin.settings.installed[candidate.id];
						if (time === undefined || !entry) continue;
						entry.delayed = true;
						entry.time = time;
						delayedApplied++;
					}
					if (delayedApplied > 0) {
						try {
							await plugin.saveSettings();
						} catch (error: unknown) {
							console.warn('Could not save the imported startup delays:', error);
						}
					}
				}
				await reOpenModal(this.config.parentModal, false, false);
			}
		} else {
			new Notice(
				`Could not import selected plugins: ${failed.join(', ')}.`,
				6000
			);
			this.syncToggleDisabledStates();
			this.syncDataRowStates();
			this.syncDataAllState();
			this.updateSummary();
		}
	}

	onClose(): void {
		this.config.parentModal.plugin.untrackModal(this);
		this.checkboxes.clear();
		this.toggles.clear();
		this.contentEl.empty();
	}
}

/** Desktop only. Copies selected plugin folders from another vault with per-plugin enable toggles. */
export async function installPluginFromOtherVault(
	modal: QPSModal | CPModal
): Promise<void> {
	if (!Platform.isDesktop) {
		new Notice('Import from other vault only available in desktop version', 3000);
		return;
	}

	const { app, plugin } = modal;
	const knownEntries = getKnownVaultEntries(app);
	const openPaths = new Set(
		knownEntries.filter((entry) => entry.isOpen).map((entry) => entry.path)
	);
	const selected = knownEntries.length
		? await chooseKnownVault(
				app,
				plugin,
				knownEntries.map((entry) => entry.path),
				{
					placeholder: 'Choose a source vault to import plugins from',
					openPaths
				}
			)
		: null;
	if (selected === undefined || plugin.isUnloading()) return;

	const dirPath =
		selected !== null
			? [selected]
			: ((
					window as unknown as WindowWithElectron
				).electron!.remote.dialog.showOpenDialogSync({
					title: 'Select source vault folder',
					properties: ['openDirectory', 'showHiddenFiles']
				}) as string[] | undefined);
	if (!dirPath?.length) return;

	const vaultPath = dirPath[0];
	const fs = window.require('fs') as NodeFsWithRealpath;
	const path = window.require('path') as NodePathWithRelative;

	let currentVaultPath: string;
	try {
		const canonicalPath = (value: string): string => {
			const resolved = fs.realpathSync(value);
			return Platform.isWin ? resolved.toLowerCase() : resolved;
		};
		const adapter = app.vault.adapter;
		const basePath =
			adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null;
		if (!basePath) throw new Error('Current vault filesystem path unavailable');
		currentVaultPath = basePath;
		if (canonicalPath(vaultPath) === canonicalPath(currentVaultPath)) {
			new Notice('You have selected the current vault!', 2500);
			return;
		}
	} catch (error) {
		console.warn('Could not identify source vault:', error);
		new Notice('Could not verify the selected vault folder.', 3000);
		return;
	}

	const detectedConfigs = findVaultConfigFolders(fs, path, vaultPath);
	let sourceConfigPath: string | null = null;
	if (detectedConfigs.length === 1) {
		sourceConfigPath = detectedConfigs[0];
	} else if (detectedConfigs.length > 1) {
		const picked = await chooseVaultConfigFolder(app, detectedConfigs, path);
		if (picked === undefined || plugin.isUnloading()) return;
		sourceConfigPath = picked;
	}
	if (sourceConfigPath === null) {
		const configPaths = (
			window as unknown as WindowWithElectron
		).electron!.remote.dialog.showOpenDialogSync({
			title: 'Select the source vault configuration folder (usually .obsidian)',
			defaultPath: vaultPath,
			properties: ['openDirectory', 'showHiddenFiles']
		}) as string[] | undefined;
		if (!configPaths?.length) return;
		sourceConfigPath = configPaths[0];
	}

	const sourcePluginsDir = path.join(sourceConfigPath, 'plugins');
	try {
		const sourceRoot = fs.realpathSync(vaultPath);
		const sourceConfig = fs.realpathSync(sourceConfigPath);
		const relative = path.relative(sourceRoot, sourceConfig);
		if (
			!relative ||
			relative === '..' ||
			relative.startsWith(`..${path.sep}`) ||
			path.isAbsolute(relative)
		) {
			new Notice('Select a configuration folder inside the source vault.', 3000);
			return;
		}
		if (!fs.statSync(sourcePluginsDir).isDirectory()) {
			throw new Error('Missing plugins directory');
		}
	} catch (error) {
		console.warn('Could not read source plugins folder:', error);
		new Notice('This configuration folder has no accessible plugins directory.', 3000);
		return;
	}

	try {
		await plugin.ensureCatalog();
	} catch {
		// Import works offline; origin tags stay neutral when the catalog is unavailable.
	}
	if (plugin.isUnloading()) return;

	const catalogLoaded = isCommunityPluginCatalogLoaded(plugin.settings);
	const officialIds = catalogLoaded
		? new Set(getOfficialCommunityPluginIds(plugin.settings))
		: new Set<string>();
	const classifyOrigin = (pluginId: string): ExportPluginOrigin => {
		if (!catalogLoaded) return 'unknown';
		return officialIds.has(pluginId) ? 'official' : 'unofficial';
	};

	const sourceEnabledIds = readVaultEnabledPluginIds(fs, path, sourceConfigPath);
	const sourceDelayedIds = readVaultDelayedPluginIds(fs, path, sourceConfigPath);
	const targetPluginsDir = path.join(currentVaultPath, app.vault.configDir, 'plugins');

	let scan: InspectImportResult;
	try {
		scan = inspectImportCandidates(
			fs,
			path,
			sourcePluginsDir,
			targetPluginsDir,
			app.plugins?.manifests ?? {},
			sourceEnabledIds,
			sourceDelayedIds,
			isDevelopmentFolder,
			classifyOrigin
		);
	} catch (error) {
		const errorMsg = error instanceof Error ? error.message : String(error);
		console.error('Error reading plugins directory:', errorMsg);
		new Notice('Error reading plugins directory', 2500);
		return;
	}

	if (scan.skippedFolders.length) {
		new Notice(
			`Skipped unreadable or invalid plugin folders: ${scan.skippedFolders.join(', ')}.`,
			6000
		);
	}

	if (!scan.candidates.length) {
		new Notice('Found no plugin to import', 2500);
		return;
	}

	new ImportFromVaultModal({
		parentModal: modal,
		sourceVaultLabel: path.basename(vaultPath) || vaultPath,
		sourceConfigName: path.basename(sourceConfigPath) || '.obsidian',
		targetPluginsDir,
		candidates: scan.candidates
	}).open();
}
