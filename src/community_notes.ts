import { normalizePath, Notice, type TFile } from 'obsidian';
import type { CPModal } from './community-plugins_modal.ts';
import type QuickPluginSwitcher from './main.ts';
import { type ReadMeModal, SeeNoteModal } from './secondary_modals.ts';

export async function updateNotes(plugin: QuickPluginSwitcher): Promise<void> {
	const name = 'Community plugins notes';
	const dir = plugin.settings.commPluginsNotesFolder;
	const path = normalizePath(dir ? `${dir}/${name}.md` : `${name}.md`);
	const note = plugin.app.vault.getFileByPath(path);

	// hasNote flags are stored per community plugin: make sure the catalog is in memory.
	await plugin.ensureCatalog();
	const { commPlugins } = plugin.settings;

	if (note) {
		// The note file exists, we update the hasNote values according to the content
		const content = await plugin.app.vault.read(note);
		const h1Titles: string[] = content
			.split('\n')
			.filter((line: string) => line.startsWith('# '))
			.map((line: string) => line.substring(2).trim());

		for (const plugin of Object.values(commPlugins)) {
			plugin.hasNote = h1Titles.includes(plugin.name);
		}
	} else {
		// The note file does not exist, we set all hasNote values to false
		for (const item of Object.values(commPlugins)) {
			item.hasNote = false;
		}
	}
}

/**
 * Opens or creates the shared notes file, finds or creates the plugin's H1 section,
 * then opens SeeNoteModal for editing.
 */
export async function handleNote(
	_e: KeyboardEvent | MouseEvent | TouchEvent,
	modal: CPModal,
	pluginItem: PluginCommInfo,
	_this?: ReadMeModal
): Promise<void> {
	const name = 'Community plugins notes';
	const dir = modal.plugin.settings.commPluginsNotesFolder.trim();
	let note: TFile | null;
	try {
		if (dir && !modal.app.vault.getAbstractFileByPath(dir)) {
			await modal.app.vault.createFolder(dir);
		}
		const path = normalizePath(dir ? `${dir}/${name}.md` : `${name}.md`);
		note = modal.app.vault.getFileByPath(path);

		if (!note) {
			await modal.app.vault.create(path, '');
			note = modal.app.vault.getFileByPath(path);
		}
	} catch (error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		new Notice(`Could not open or create notes file: ${message}`, 5000);
		return;
	}
	let content = note ? await modal.app.vault.read(note) : '';
	const sectionHeader = '# ' + pluginItem.name;
	const sectionIndex = content.indexOf(sectionHeader);
	let sectionContent = '';

	if (sectionIndex !== -1) {
		const contentAfterSection = content.substring(sectionIndex);
		const nextSectionIndex = contentAfterSection.indexOf(
			'\n# ',
			sectionHeader.length
		);
		sectionContent =
			nextSectionIndex !== -1
				? contentAfterSection.substring(0, nextSectionIndex)
				: contentAfterSection;
		sectionContent = sectionContent.replace(sectionHeader + '\n\n', '');
	} else {
		if (content && !content.endsWith('\n')) {
			content = content + '\n';
		}
		const added = content
			? content + '\n' + sectionHeader + '\n\n'
			: sectionHeader + '\n\n';
		await modal.app.vault.modify(note as TFile, added);
		content = await modal.app.vault.read(note as TFile);
		sectionContent = '';
	}

	new SeeNoteModal(
		modal.app,
		modal,
		pluginItem,
		sectionContent,
		async (result) => {
			await cb(
				result,
				modal,
				pluginItem,
				sectionContent,
				note as TFile,
				content,
				_this
			);
		},
		_this
	).open();
}

/** Callback from SeeNoteModal — handles the 4 possible outcomes: null, empty, unchanged, updated. */
async function cb(
	result: string | null,
	modal: CPModal,
	pluginItem: PluginCommInfo,
	sectionContent: string,
	note: TFile,
	content: string,
	_this?: ReadMeModal
): Promise<void> {
	// Case 1: Result is null - Removes the section
	if (result === null) {
		const updatedContent = content.replace(sectionContent, '');
		await modal.app.vault.modify(note, updatedContent);
		return;
	}

	// Case 2: Result is empty - Removes the section and updates settings
	if (result.trim() === '') {
		const regexPattern = new RegExp(
			`# ${pluginItem.name}\n\n?${escapeRegExp(sectionContent)}\n?`,
			'g'
		);
		const updatedContent = content.replace(regexPattern, '');
		await modal.app.vault.modify(note, updatedContent);
		await updatePluginSettings(modal, pluginItem, false);
		reopenModals(modal, _this);
		return;
	}

	// Case 3: Content is unchanged - Does nothing
	if (sectionContent.trim() === result.trim()) {
		return;
	}

	// Case 4: Content is updated
	if (!sectionContent) {
		await modal.app.vault.append(note, result);
	} else {
		const updatedContent = content.replace(sectionContent, result);
		await modal.app.vault.modify(note, updatedContent);
	}

	await updatePluginSettings(modal, pluginItem, true);
	reopenModals(modal, _this);
}

async function updatePluginSettings(
	modal: CPModal,
	pluginItem: PluginCommInfo,
	hasNote: boolean
): Promise<void> {
	pluginItem.hasNote = hasNote;
	await modal.plugin.saveSettings();
}

/** Refreshes both the ReadMeModal (if open) and the CPModal after a note change. */
function reopenModals(modal: CPModal, _this?: ReadMeModal): void {
	if (_this) {
		void _this.refresh();
	}
	modal.searchInit = false;
	modal.onOpen();
}

/** Escapes special regex characters in a string for safe use in RegExp constructor. */
function escapeRegExp(string: string): string {
	return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
