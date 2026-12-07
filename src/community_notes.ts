import { isValidPluginId } from './plugin_id.ts';
import { normalizePath, Notice, type TFile } from 'obsidian';
import type { CPModal } from './community-plugins_modal.ts';
import type QuickPluginSwitcher from './main.ts';
import { type ReadMeModal, SeeNoteModal } from './secondary_modals.ts';

export async function updateNotes(plugin: QuickPluginSwitcher): Promise<boolean> {
	const name = 'Community plugins notes';
	const dir = plugin.settings.commPluginsNotesFolder.trim();
	const path = normalizePath(dir ? `${dir}/${name}.md` : `${name}.md`);
	const note = plugin.app.vault.getFileByPath(path);

	// hasNote flags are stored per community plugin: make sure the catalog is in memory.
	await plugin.ensureCatalog();
	const { commPlugins } = plugin.settings;
	let changed = false;

	if (note) {
		// The note file exists, we update the hasNote values according to the content
		let content = await plugin.app.vault.read(note);
		try {
			const converted = convertLegacyNoteHeadings(content, Object.values(commPlugins));
			if (converted !== content) {
				const original = content;
				const newline = content.includes('\r\n') ? '\r\n' : '\n';
				const explanation = '> QPS: This file was converted to the new heading format: `# Plugin name (id: plugin-id)`. You can delete this line.';
				content = await plugin.app.vault.process(note, (current) => {
					if (current !== original) throw new Error('Notes changed during conversion; conversion postponed.');
					return converted.includes(explanation) ? converted : explanation + newline + newline + converted;
				});
			}
		} catch (error: unknown) {
			console.warn('Quick Plugin Switcher could not convert note headings:', error);
			new Notice('Could not convert note headings. Existing notes remain readable.', 5000);
			content = await plugin.app.vault.read(note);
		}
		const headings = noteHeadings(content);
		const ids = new Set(headings.flatMap((heading) => heading.id ? [heading.id] : []));
		const legacyNames = new Set(headings.filter((heading) => !heading.id).map((heading) => heading.name));

		for (const item of Object.values(commPlugins)) {
			const hasNote = ids.has(item.id) || legacyNames.has(item.name);
			if (item.hasNote !== hasNote) changed = true;
			item.hasNote = hasNote;
		}
	} else {
		// The note file does not exist, we set all hasNote values to false
		for (const item of Object.values(commPlugins)) {
			if (item.hasNote !== false) changed = true;
			item.hasNote = false;
		}
	}
	return changed;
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
	const path = normalizePath(dir ? `${dir}/${name}.md` : `${name}.md`);
	const note = modal.app.vault.getFileByPath(path);
	let content: string;
	try {
		content = note ? await modal.app.vault.read(note) : '';
	} catch (error: unknown) {
		console.warn('Could not read notes file:', error);
		new Notice('Could not open notes file.', 5000);
		return;
	}
	const section = findNoteSection(content, pluginItem.name, pluginItem.id);
	const sectionContent = section ? content.slice(section.bodyStart, section.end) : '';

	new SeeNoteModal(
		modal.app,
		modal,
		pluginItem,
		sectionContent,
		async (result, deleteNote) => {
			if (result === null) return;
			if (deleteNote && !section) return;
			const outcome = await writeNoteSection(
				modal,
				pluginItem,
				note,
				path,
				dir,
				result,
				deleteNote === true,
				section !== undefined,
				sectionContent
			);
			if (outcome === 'missing') {
				// A stale editor must not claim a note that no longer exists.
				new Notice(
					'The note section was removed or renamed elsewhere. Nothing was saved.',
					6000
				);
			} else if (outcome === 'empty') {
				new Notice('Nothing to save: the note is empty.', 4000);
				// No section was created: a pre-existing flag must not claim one.
				if (!section && pluginItem.hasNote) {
					await updatePluginSettings(modal, pluginItem, false);
				}
			} else {
				await updatePluginSettings(modal, pluginItem, !deleteNote);
			}
			reopenModals(modal, _this);
		},
		// Only an existing section can be deleted: the button stays disabled otherwise.
		section !== undefined,
		_this
	).open();
}

/** Newline convention of the note being edited, so CRLF files stay CRLF. */
function noteNewline(content: string): string {
	return content.includes('\r\n') ? '\r\n' : '\n';
}

/** Normalizes an editor result into one section body that ends with a single newline. */
function formatSectionBody(result: string, newline: string): string {
	return result.replace(/\r?\n/g, newline).replace(/(?:\r?\n)*$/, '') + newline;
}

/**
 * 'written': the file content was updated, 'unchanged': nothing happened,
 * 'empty': the draft was empty and there is no section to delete,
 * 'missing': the section the editor opened on no longer exists in the file.
 */
type WriteNoteOutcome = 'written' | 'unchanged' | 'empty' | 'missing';

/**
 * Applies the editor result to the section inside the current file content, using
 * Vault#process. The content read when the editor opened may be stale: recomputing
 * the section here preserves an external edit made meanwhile in another section.
 * An untouched draft never overwrites the section body, so a concurrent edit of the
 * same section survives a plain "Save".
 */
async function writeNoteSection(
	modal: CPModal,
	pluginItem: PluginCommInfo,
	note: TFile | null,
	path: string,
	dir: string,
	result: string,
	deleteNote: boolean,
	sectionKnownAtOpen: boolean,
	sectionContent: string
): Promise<WriteNoteOutcome> {
	let outcome: WriteNoteOutcome = 'unchanged';
	const transform = (current: string): string => {
		const section = findNoteSection(current, pluginItem.name, pluginItem.id);
		if (!section) {
			if (deleteNote) return current;
			// The editor opened on an existing section that is gone now: rewrite nothing,
			// otherwise a concurrent delete would be undone by a stale editor.
			if (sectionKnownAtOpen) {
				outcome = 'missing';
				return current;
			}
			if (!result.trim()) {
				// An empty draft never creates a heading on its own: a section without a
				// body is meaningless and only Delete note removes one.
				outcome = 'empty';
				return current;
			}
			const prefix =
				current && !current.endsWith('\n') ? `${current}\n\n` : current ? `${current}\n` : '';
			outcome = 'written';
			return formatNoteSections(
				`${prefix}# ${noteTitle(pluginItem)}\n\n${formatSectionBody(result, noteNewline(current))}`
			);
		}
		if (deleteNote) {
			outcome = 'written';
			return formatNoteSections(current.slice(0, section.start) + current.slice(section.end));
		}
		const newline = noteNewline(current);
		if (result.trim() === sectionContent.trim()) {
			// The draft was not changed: only normalize the layout. Writing the body back
			// would overwrite an edit another window made to this very section meanwhile.
			const formatted = formatNoteSections(current);
			return formatted === current ? current : ((outcome = 'written'), formatted);
		}
		const separator = section.end < current.length ? newline : '';
		outcome = 'written';
		return formatNoteSections(
			current.slice(0, section.bodyStart) +
				formatSectionBody(result, newline) +
				separator +
				current.slice(section.end)
		);
	};

	if (note) {
		await modal.app.vault.process(note, transform);
		return outcome;
	}
	const existing = modal.app.vault.getFileByPath(path);
	if (existing) {
		await modal.app.vault.process(existing, transform);
		return outcome;
	}
	// No file yet: only a non-empty draft may create the folder, the file and the section.
	if (!result.trim()) return 'empty';
	if (dir && !modal.app.vault.getAbstractFileByPath(dir)) {
		await modal.app.vault.createFolder(dir);
	}
	const raced = modal.app.vault.getFileByPath(path);
	if (raced) {
		await modal.app.vault.process(raced, transform);
		return outcome;
	}
	await modal.app.vault.create(path, transform(''));
	return outcome;
}

/** Delete a plugin section directly, without opening or creating a note. */
export async function deletePluginNote(modal: CPModal, pluginItem: PluginCommInfo): Promise<void> {
	try {
		const dir = modal.plugin.settings.commPluginsNotesFolder.trim();
		const path = normalizePath(dir ? `${dir}/Community plugins notes.md` : 'Community plugins notes.md');
		const note = modal.app.vault.getFileByPath(path);
		if (note) {
			const current = await modal.app.vault.read(note);
			// Nothing to delete: avoid a pointless write. The section is located again
			// inside process() below, on the content that is current at write time.
			if (findNoteSection(current, pluginItem.name, pluginItem.id)) {
				await modal.app.vault.process(note, (latest) => {
					const section = findNoteSection(latest, pluginItem.name, pluginItem.id);
					if (!section) return latest;
					return formatNoteSections(latest.slice(0, section.start) + latest.slice(section.end));
				});
			}
		}
		await updatePluginSettings(modal, pluginItem, false);
		reopenModals(modal);
	} catch (error: unknown) {
		console.warn('Quick Plugin Switcher could not delete the note:', error);
		new Notice('Could not delete the note. Please try again.', 5000);
	}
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
		void _this.refresh().catch((error: unknown) => {
			console.warn('Quick Plugin Switcher could not refresh the README modal:', error);
		});
	}
	modal.searchInit = false;
	void modal.onOpen().catch((error: unknown) => {
		console.warn('Quick Plugin Switcher could not reopen the community modal:', error);
	});
}

/** Locate exact H1 sections by offsets; headings inside fenced examples are ignored. */
function noteHeadings(content: string): { name: string; id?: string; start: number; bodyStart: number }[] {
	const headings: { name: string; id?: string; start: number; bodyStart: number }[] = [];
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
				headings.push({ ...parseNoteTitle(heading[1].trim()), start: offset, bodyStart });
			}
		}
		offset += line.length;
	}
	return headings;
}

export function findNoteSection(content: string, name: string, id?: string): { start: number; bodyStart: number; end: number } | undefined {
	const headings = noteHeadings(content);
	let index = id ? headings.findIndex((heading) => heading.id === id) : -1;
	if (index < 0) index = headings.findIndex((heading) => !heading.id && heading.name === name);
	if (index < 0) return undefined;
	return { ...headings[index], end: headings[index + 1]?.start ?? content.length };
}

/** Sort complete sections; normalize boundary blank lines only, never internal paragraphs. */
export function formatNoteSections(content: string): string {
	const headings = noteHeadings(content);
	if (!headings.length) return content;
	const newline = content.includes('\r\n') ? '\r\n' : '\n';
	const prefix = content.slice(0, headings[0].start);
	const sections = headings.map((heading, index) => {
		const end = headings[index + 1]?.start ?? content.length;
		const titleEnd = content.indexOf('\n', heading.start);
		const rawBody = titleEnd < 0 ? '' : content.slice(titleEnd + 1, end);
		// Only whole blank lines at section boundaries are separator whitespace.
		const body = rawBody.replace(/^(?:[ \t]*\r?\n)+/, '').replace(/(?:\r?\n[ \t]*)+$/, '');
		const title = content.slice(heading.start, titleEnd < 0 ? end : titleEnd).replace(/\r$/, '');
		return { name: heading.name, text: title + (body ? newline + newline + body : '') };
	});
	sections.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }));
	return prefix + sections.map((section) => section.text).join(newline + newline) + newline;
}

/** The explicit suffix identifies new sections; ordinary H1s remain legacy boundaries. */
function parseNoteTitle(title: string): { name: string; id?: string } {
	const match = /^(.*?) \(id: ([A-Za-z0-9._-]+)\)$/.exec(title);
	return match && isValidPluginId(match[2])
		? { name: match[1], id: match[2] }
		: { name: title };
}

function noteTitle(item: { name: string; id?: string }): string {
	return isValidPluginId(item.id) ? `${item.name} (id: ${item.id})` : item.name;
}

/** Change heading text only: preserve bodies, fences, line endings and unknown titles. */
export function convertLegacyNoteHeadings(content: string, plugins: { name: string; id?: string }[]): string {
	const byName = new Map<string, Set<string>>();
	for (const item of plugins) {
		if (!isValidPluginId(item.id)) continue;
		const ids = byName.get(item.name) ?? new Set<string>();
		ids.add(item.id);
		byName.set(item.name, ids);
	}
	const headings = noteHeadings(content);
	const existingIds = new Set(headings.flatMap((heading) => heading.id ? [heading.id] : []));
	const counts = new Map<string, number>();
	for (const heading of headings) {
		if (!heading.id) counts.set(heading.name, (counts.get(heading.name) ?? 0) + 1);
	}
	for (const heading of [...headings].reverse()) {
		if (heading.id || counts.get(heading.name) !== 1) continue;
		const ids = byName.get(heading.name);
		if (!ids || ids.size !== 1) continue;
		const id = [...ids][0];
		if (existingIds.has(id)) continue;
		const lineEnd = content.indexOf('\n', heading.start);
		const end = lineEnd < 0 ? content.length : lineEnd;
		const textEnd = content[end - 1] === '\r' ? end - 1 : end;
		content = content.slice(0, heading.start) + '# ' + noteTitle({ name: heading.name, id }) + content.slice(textEnd);
		existingIds.add(id);
	}
	return content;
}
