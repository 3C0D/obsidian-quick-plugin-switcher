import type { App, Debouncer, SliderComponent } from 'obsidian';
import { debounce, Notice, PluginSettingTab, Setting, TFolder, normalizePath } from 'obsidian';
import type QuickPluginSwitcher from './main.ts';
import { confirm } from './secondary_modals.ts';
import { FolderSuggest } from './suggester.ts';

const INVALID_FOLDER_CHARS = /[*"\\<>:|?]/;

/** Validates a vault-relative folder path (empty string = vault root). */
function isValidNotesFolderPath(value: string): boolean {
	const trimmed = value.trim();
	if (!trimmed) return true;
	const segments = trimmed.split('/').filter((segment) => segment.length > 0);
	return segments.every(
		(segment) =>
			segment !== '.' &&
			segment !== '..' &&
			!INVALID_FOLDER_CHARS.test(segment)
	);
}

export class QPSSettingTab extends PluginSettingTab {
	plugin: QuickPluginSwitcher;
	private lastConfirmedValues: { numberOfGroups: number; numberOfGroupsComm: number };
	/** One debounce per slider, so editing both quickly never drops the first change. */
	private readonly debouncedGroupChange: Record<
		'numberOfGroups' | 'numberOfGroupsComm',
		Debouncer<[number, SliderComponent], Promise<void>>
	>;
	private folderSuggest: FolderSuggest | undefined;

	constructor(app: App, plugin: QuickPluginSwitcher) {
		super(app, plugin);
		this.plugin = plugin;
		this.lastConfirmedValues = this.snapshotGroupValues();
		this.debouncedGroupChange = {
			numberOfGroups: this.makeDebouncedGroupChange('numberOfGroups'),
			numberOfGroupsComm: this.makeDebouncedGroupChange('numberOfGroupsComm')
		};
	}

	private snapshotGroupValues(): { numberOfGroups: number; numberOfGroupsComm: number } {
		return {
			numberOfGroups: this.plugin.settings.numberOfGroups,
			numberOfGroupsComm: this.plugin.settings.numberOfGroupsComm
		};
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		// Display may re-run without hide(): cancel pending slider callbacks and drop
		// any previous folder suggester first, so nothing fires on detached elements.
		this.debouncedGroupChange.numberOfGroups.cancel();
		this.debouncedGroupChange.numberOfGroupsComm.cancel();
		this.folderSuggest?.close();
		this.folderSuggest = undefined;
		// Re-read the persisted values: the settings may have changed since construction.
		this.lastConfirmedValues = this.snapshotGroupValues();

		this.addGroupSlider('Number of plugins groups', 'numberOfGroups');
		this.addGroupSlider('Number of community plugins groups', 'numberOfGroupsComm');

		new Setting(containerEl)
			.setName('Show hotkeys line reminder')
			.addToggle((toggle) => {
				toggle.setValue(this.plugin.settings.showHotKeys).onChange((value) => {
					this.plugin.settings.showHotKeys = value;
					void this.persistSettings();
				});
			});

		new Setting(containerEl)
			.setName('Keep dropdowns last value')
			.setDesc(
				'If enabled, dropdowns will be kept in last value when opening the modal'
			)
			.addToggle((toggle) => {
				toggle
					.setValue(this.plugin.settings.keepDropDownValues)
					.onChange((value) => {
						this.plugin.settings.keepDropDownValues = value;
						void this.persistSettings();
					});
			});

		const fragment = new DocumentFragment();
		fragment.createDiv({}, (div) => {
			div.appendText('Enter a new folder path or search it.');
			div.createEl('br');
			div.appendText(
				'New folders (including subfolders) are created when you leave this field. Leave empty to use the vault root.'
			);
			div.createEl('br');
			div.appendText('The notes file is created on Save. Changing this folder does not move existing notes.');
		});

		new Setting(containerEl)
			.setName('Community plugins notes folder')
			.setDesc(fragment)
			.addText((component) => {
				const inputEl = component.inputEl;
				let wasInvalid = false;

				const clearInvalidState = (): void => {
					wasInvalid = false;
					inputEl.style.borderColor = '';
					inputEl.removeAttribute('aria-invalid');
				};

				component
					.setPlaceholder('Folder/subfolder (empty = vault root)')
					.setValue(this.plugin.settings.commPluginsNotesFolder)
					.onChange((value) => {
						if (!isValidNotesFolderPath(value)) {
							if (!wasInvalid) {
								new Notice(
									'Invalid folder path: cannot contain * " \\ < > : | ? or "." / ".."',
									4500
								);
							}
							wasInvalid = true;
							inputEl.style.borderColor = 'var(--text-error)';
							inputEl.setAttribute('aria-invalid', 'true');
							return;
						}
						clearInvalidState();
						// Commit the path only on blur, after ensuring the folder exists.
					});

				this.folderSuggest = new FolderSuggest(this.app, inputEl);
				const suggest = this.folderSuggest;
				suggest.onSelect((folder) => {
					clearInvalidState();
					component.setValue(folder.path);
				});
				inputEl.addEventListener('blur', async () => {
					const value = component.getValue();
					if (!isValidNotesFolderPath(value)) {
						component.setValue(this.plugin.settings.commPluginsNotesFolder);
						clearInvalidState();
						return;
					}
					clearInvalidState();
					await this.commitNotesFolder(value);
					component.setValue(this.plugin.settings.commPluginsNotesFolder);
				});
			});
	}

	/** Cancels pending slider debounces and closes the folder suggester. */
	hide(): void {
		this.debouncedGroupChange.numberOfGroups.cancel();
		this.debouncedGroupChange.numberOfGroupsComm.cancel();
		this.folderSuggest?.close();
		this.folderSuggest = undefined;
		super.hide();
	}

	private async commitNotesFolder(value: string): Promise<void> {
		if (!isValidNotesFolderPath(value)) return;
		const folder = value.trim() ? normalizePath(value.trim()) : '';
		try {
			let created = false;
			if (folder) {
				const existing = this.app.vault.getAbstractFileByPath(folder);
				if (existing && !(existing instanceof TFolder)) throw new Error('The path belongs to a file');
				if (!existing) {
					await this.app.vault.createFolder(folder);
					created = true;
				}
			}
			const previousFolder = this.plugin.settings.commPluginsNotesFolder;
			this.plugin.settings.commPluginsNotesFolder = folder;
			if (!await this.persistSettings()) {
				this.plugin.settings.commPluginsNotesFolder = previousFolder;
				return;
			}
			if (created) new Notice(`Folder created: ${folder}`, 3500);
		} catch (error: unknown) {
			console.warn('Could not create notes folder:', error);
			new Notice('Could not use this notes folder. Check the path and permissions.', 4500);
		}
	}

	/**
	 * Saves the settings and reports a failure instead of leaving an unhandled rejection
	 * (the toggles cannot await, so this is the only place the error would surface).
	 */
	private async persistSettings(): Promise<boolean> {
		try {
			await this.plugin.saveSettings();
			return true;
		} catch (error: unknown) {
			console.error('Quick Plugin Switcher could not save the settings:', error);
			new Notice('Could not save the settings.', 4000);
			return false;
		}
	}

	private addGroupSlider(
		name: string,
		key: 'numberOfGroups' | 'numberOfGroupsComm'
	): void {
		new Setting(this.containerEl)
			.setName(name)
			.setDesc('To treat plugins by groups')
			.addSlider((slider) => {
				slider
					.setLimits(1, 6, 1)
					.setValue(this.lastConfirmedValues[key])
					.setDynamicTooltip()
					.onChange((value) => {
						void this.debouncedGroupChange[key](value, slider);
					});
			});
	}

	/**
	 * Debounced to avoid firing on every slider tick; one instance per slider.
	 * Asks for confirmation when reducing group count, since higher group assignments will be lost.
	 */
	private makeDebouncedGroupChange(
		key: 'numberOfGroups' | 'numberOfGroupsComm'
	): Debouncer<[number, SliderComponent], Promise<void>> {
		return debounce(
			async (value: number, slider: SliderComponent) => {
				if (value < this.lastConfirmedValues[key]) {
					const confirmReset = await confirm(
						this.app,
						'Reducing number of groups, higher groups info will be lost',
						350, undefined, { plugin: this.plugin }
					);
					if (confirmReset) {
						await this.handleGroupReduction(key, value);
						this.lastConfirmedValues[key] = value;
					} else {
						slider.setValue(this.lastConfirmedValues[key]);
					}
				} else {
					this.plugin.settings[key] = value;
					this.lastConfirmedValues[key] = value;
					await this.persistSettings();
				}
			},
			600,
			true
		);
	}

	/** Removes deleted memberships and derives visibility from the remaining groups. */
	private async handleGroupReduction(
		key: 'numberOfGroups' | 'numberOfGroupsComm',
		value: number
	): Promise<void> {
		const { settings } = this.plugin;
		const targetGroup =
			key === 'numberOfGroups' ? settings.installed : settings.commPlugins;
		const groups = key === 'numberOfGroups' ? settings.groups : settings.groupsComm;

		// Use Object.keys() instead of for...in to avoid iterating over prototype properties
		for (const pluginKey of Object.keys(targetGroup)) {
			const plugin = targetGroup[pluginKey];
			const groupInfo =
				key === 'numberOfGroups'
					? (plugin as PluginInstalled).groupInfo
					: (plugin as PluginCommInfo).groupCommInfo;

			if (groupInfo && groupInfo.groupIndices) {
				groupInfo.groupIndices = groupInfo.groupIndices.filter(
					(groupIndex: number) => groupIndex <= value
				);
				groupInfo.hidden = groupInfo.groupIndices.some(
					(groupIndex) => groups[groupIndex]?.hidden === true
				);
			}
		}

		const selectionKey = key === 'numberOfGroups' ? 'selectedGroup' : 'selectedGroupComm';
		const selected = settings[selectionKey];
		if (selected !== 'SelectGroup' &&
			(!/^Group[1-6]$/.test(selected) || Number(selected.slice(5)) > value)) {
			settings[selectionKey] = 'SelectGroup';
		}
		settings[key] = value;
		await this.persistSettings();
	}
}
