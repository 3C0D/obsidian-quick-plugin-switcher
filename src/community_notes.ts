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
	let section = findNoteSection(content, pluginItem.name);
	if (!section) {
		const added = content + (content ? (content.endsWith('\n') ? '\n' : '\n\n') : '') + sectionHeader + '\n\n';
		await modal.app.vault.modify(note as TFile, added);
		content = added;
		section = findNoteSection(content, pluginItem.name);
	}
	if (!section) return;
	const sectionContent = content.slice(section.bodyStart, section.end);

	new SeeNoteModal(
		modal.app,
		modal,
		pluginItem,
		sectionContent,
		async (result, deleteNote) => {
			await cb(
				result,
				modal,
				pluginItem,
				sectionContent,
				note as TFile,
				content,
				_this,
				deleteNote
			);
		},
		_this
	).open();
}

/** Delete a plugin section directly, without opening or creating a note. */
export async function deletePluginNote(modal: CPModal, pluginItem: PluginCommInfo): Promise<void> {
	try {
		const dir = modal.plugin.settings.commPluginsNotesFolder.trim();
		const path = normalizePath(dir ? `${dir}/Community plugins notes.md` : 'Community plugins notes.md');
		const note = modal.app.vault.getFileByPath(path);
		if (note) {
			const content = await modal.app.vault.read(note);
			const section = findNoteSection(content, pluginItem.name);
			if (section) {
				await modal.app.vault.modify(note, content.slice(0, section.start) + content.slice(section.end));
			}
		}
		await updatePluginSettings(modal, pluginItem, false);
		reopenModals(modal);
	} catch (error: unknown) {
		console.warn('Quick Plugin Switcher could not delete the note:', error);
		new Notice('Could not delete the note. Please try again.', 5000);
	}
}

/** Callback from SeeNoteModal — handles the 4 possible outcomes: null, empty, unchanged, updated. */
async function cb(
	result: string | null,
	modal: CPModal,
	pluginItem: PluginCommInfo,
	sectionContent: string,
	note: TFile,
	content: string,
	_this?: ReadMeModal,
	deleteNote = false
): Promise<void> {
	// Cancellation or rejected input must never modify the existing note.
	if (result === null) return;

	const section = findNoteSection(content, pluginItem.name);
	if (!section) return;

	if (deleteNote) {
		await modal.app.vault.modify(note, content.slice(0, section.start) + content.slice(section.end));
		await updatePluginSettings(modal, pluginItem, false);
		reopenModals(modal, _this);
		return;
	}
	if (sectionContent.trim() === result.trim()) {
		await updatePluginSettings(modal, pluginItem, true);
		reopenModals(modal, _this);
		return;
	}

	// Replace only this section's body, never a matching string elsewhere.
	const newline = content.slice(section.start, section.bodyStart).includes('\r\n') ? '\r\n' : '\n';
	const body = result.replace(/\r?\n/g, newline).replace(/(?:\r?\n)*$/, '') + newline;
	const separator = section.end < content.length ? newline : '';
	await modal.app.vault.modify(note,
		content.slice(0, section.bodyStart) + body + separator + content.slice(section.end)
	);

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

/** Locate exact H1 sections by offsets; headings inside fenced examples are ignored. */
export function findNoteSection(content: string, name: string): { start: number; bodyStart: number; end: number } | undefined {
	const headings: { name: string; start: number; bodyStart: number }[] = [];
	let offset = 0;
	let fence: { char: string; length: number } | undefined;
	for (const line of content.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
		const text = line.replace(/\r?\n$/, '');
		const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
		if (fence) {
			if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
		} else if (marker) {
			fence = { char: marker[1][0], length: marker[1].length };
		} else {
			const heading = /^# (.*)$/.exec(text);
			if (heading) {
				let bodyStart = offset + line.length;
				const blank = /^(?:\r?\n)/.exec(content.slice(bodyStart));
				if (blank) bodyStart += blank[0].length;
				headings.push({ name: heading[1].trim(), start: offset, bodyStart });
			}
		}
		offset += line.length;
	}
	const index = headings.findIndex((heading) => heading.name === name);
	if (index < 0) return undefined;
	return { ...headings[index], end: headings[index + 1]?.start ?? content.length };
}
