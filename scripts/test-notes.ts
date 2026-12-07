import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { isValidPluginId } from '../src/plugin_id.ts';

// Execute the actual modal class with only its Obsidian UI dependencies mocked.
const source = ts.createSourceFile(
  'secondary_modals.ts',
  fs.readFileSync('src/secondary_modals.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const declaration = source.statements.find(
  (node): node is ts.ClassDeclaration =>
    ts.isClassDeclaration(node) && node.name?.text === 'SeeNoteModal'
);
assert.ok(declaration);
let closed = false;
let editor: any;
const buttons = new Map<string, any>();
const notices: string[] = [];
function element(tag = ''): any {
  const el: any = {
    value: '',
    isConnected: true,
    addClass() {},
    empty() {},
    setAttribute(name: string, value: string) {
      this[name] = value;
    },
    focus() { this.focused = true; },
    createEl: (child: string) => element(child),
    createDiv: () => element()
  };
  if (tag === 'textarea') editor = el;
  return el;
}
class Modal {
  contentEl = element();
  modalEl = element();
  close(): void {
    closed = true;
  }
}
class ButtonComponent {
  disabled = false;
  action!: () => Promise<void> | void;
  setButtonText(text: string): this {
    buttons.set(text, this);
    return this;
  }
  setCta(): this {
    return this;
  }
  setDisabled(value: boolean): this {
    this.disabled = value;
    return this;
  }
  onClick(action: () => Promise<void> | void): this {
    this.action = action;
    return this;
  }
}
const output = ts.transpileModule(declaration.getText(source), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const exports: any = {};
const focusTasks = new Map<number, () => void>();
let nextFocusTask = 0;
new Function('exports', 'Modal', 'ButtonComponent', 'Notice', 'setTimeout', 'clearTimeout', output)(
  exports,
  Modal,
  ButtonComponent,
  class {
    constructor(message: string) {
      notices.push(message);
    }
  },
  (cb: () => void) => { const id = ++nextFocusTask; focusTasks.set(id, cb); return id; },
  (id: number) => focusTasks.delete(id)
);
let passed = 0;
function openEditor(
  cb: (value: string, deleteNote?: boolean) => Promise<void>,
  hasExistingSection = true
): any {
  closed = false;
  buttons.clear();
  const modal = new exports.SeeNoteModal(
    {},
    { plugin: { isUnloading: () => false, trackModal: () => true, untrackModal: () => {} } },
    { name: 'A', author: 'Author' },
    hasExistingSection ? 'Original' : '',
    cb,
    hasExistingSection
  );
  modal.onOpen();
  assert.notEqual(editor.focused, true);
  for (const [id, task] of focusTasks) { focusTasks.delete(id); task(); }
  assert.equal(editor.focused, true, 'Note editor receives focus on opening');
  return modal;
}
for (const heading of ['# Invalid', '#', '   # Indented', '#\tTabbed', '#\r\nBody']) {
  const saved: unknown[] = [];
  openEditor(async (value) => {
    saved.push(value);
  });
  editor.value = heading;
  await buttons.get('Save').action();
  assert.equal(closed, false);
  assert.deepEqual(saved, []);
  assert.equal(editor.value, heading);
  assert.ok(notices.at(-1)?.includes('H1'));
  editor.value = '## Corrected';
  await buttons.get('Save').action();
  assert.equal(closed, true);
  assert.deepEqual(saved, ['## Corrected\n']);
  passed++;
}
for (const body of ['## Subheading', '### Subheading', '#tag', 'Ordinary note', '']) {
  const saved: unknown[] = [];
  openEditor(async (value) => {
    saved.push(value);
  });
  editor.value = body;
  assert.equal(editor.onblur, undefined);
  assert.equal(editor['aria-label'], undefined);
  assert.ok(editor['aria-labelledby']?.startsWith('qps-note-title-'));
  assert.deepEqual(saved, []);
  await buttons.get('Save').action();
  assert.equal(closed, true);
  assert.deepEqual(saved, [body ? body + '\n' : '']);
  passed++;
}
for (const cancel of [true, false]) {
  const saved: unknown[] = [];
  const modal = openEditor(async (value) => {
    saved.push(value);
  });
  editor.value = 'Unsaved';
  if (cancel) buttons.get('Cancel').action();
  else modal.close();
  assert.equal(closed, true);
  assert.deepEqual(saved, []);
  passed++;
}
let attempts = 0;
openEditor(async () => {
  if (++attempts === 1) throw new Error('simulated save error');
});
editor.value = 'Keep draft';
const originalWarn = console.warn;
try {
  console.warn = () => {};
  await buttons.get('Save').action();
} finally {
  console.warn = originalWarn;
}
assert.equal(closed, false);
assert.equal(editor.value, 'Keep draft');
assert.equal(buttons.get('Save').disabled, false);
await buttons.get('Save').action();
assert.equal(closed, true);
passed++;
let release!: () => void;
let calls = 0;
openEditor(async () => {
  calls++;
  await new Promise<void>((resolve) => {
    release = resolve;
  });
});
const pending = buttons.get('Save').action();
assert.equal(closed, false);
assert.equal(buttons.get('Save').disabled, true);
await buttons.get('Save').action();
assert.equal(calls, 1);
release();
await pending;
assert.equal(closed, true);
passed++;

// Guard the persistence boundary as well: a null callback is cancellation,
// never an instruction to remove the old body.
let callback: (value: string | null, deleteNote?: boolean) => Promise<void>;
let lastEditorState: boolean | undefined;
let content = '# A\n\nOriginal\n';
let writes = 0;
// An external edit injected right before a Vault#process transform runs, used to
// prove that a concurrent change to another section survives the write.
let externalEdit: ((current: string) => string) | null = null;
let modifyCalls = 0;
const file = {};
const vault = {
  getFileByPath: () => file,
  read: async () => content,
  modify: async (_file: unknown, value: string) => {
    modifyCalls++;
    writes++;
    content = value;
  },
  process: async (_file: unknown, transform: (body: string) => string) => {
    writes++;
    if (externalEdit) {
      const edit = externalEdit;
      externalEdit = null;
      content = edit(content);
    }
    content = transform(content);
    return content;
  }
};
const notesSource = fs.readFileSync('src/community_notes.ts', 'utf8');
const notesOutput = ts.transpileModule(notesSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const notes: any = {};
new Function('exports', 'require', notesOutput)(notes, (id: string) => {
  if (id === './plugin_id.ts') return { isValidPluginId };
  if (id === 'obsidian') return { normalizePath: (p: string) => p, Notice: class { constructor(message: string) { notices.push(message); } } };
  if (id === './secondary_modals.ts')
    return {
      SeeNoteModal: class {
        constructor(
          _app: unknown,
          _modal: unknown,
          _item: unknown,
          _body: unknown,
          cb: typeof callback,
          public hasExistingSection?: boolean
        ) {
          callback = cb;
          lastEditorState = hasExistingSection;
        }
        open(): void {}
      }
    };
  throw new Error(`Unexpected import ${id}`);
});
await notes.handleNote(
  {},
  { app: { vault }, plugin: { settings: { commPluginsNotesFolder: '' } } },
  { name: 'A' }
);
await callback!(null);
assert.equal(content, '# A\n\nOriginal\n');
assert.equal(writes, 0);
console.log(`${passed + 1} note editor/cancellation regression scenarios passed.`);

const noop = async (): Promise<void> => {};
async function saveSection(
  initial: string,
  name: string,
  body: string,
  deleteNote = false
): Promise<string> {
  content = initial;
  await notes.handleNote(
    {},
    {
      app: { vault },
      onOpen: noop,
      plugin: { settings: { commPluginsNotesFolder: '' }, saveSettings: noop }
    },
    { name }
  );
  await callback!(body, deleteNote);
  return content;
}
assert.equal(
  await saveSection('# GitHub\n\nOriginal\n', 'Git', 'New'),
  '# Git\n\nNew\n\n# GitHub\n\nOriginal\n'
);
assert.equal(
  await saveSection('# A\n\nsame\n\n# B\n\nsame\n', 'B', 'changed'),
  '# A\n\nsame\n\n# B\n\nchanged\n'
);
assert.equal(
  await saveSection('# A\n\n\n# B\n\nKeep\n', 'A', 'New'),
  '# A\n\nNew\n\n# B\n\nKeep\n'
);
assert.equal(
  await saveSection('# A\n\nsame\n\n# B\n\nsame\n', 'B', '', true),
  '# A\n\nsame\n'
);
assert.equal(
  await saveSection('# A (test)+\n\nOld\n\n# B\n\nKeep\n', 'A (test)+', '', true),
  '# B\n\nKeep\n'
);
assert.equal(
  await saveSection('# A\r\n\r\nOld\r\n\r\n# B\r\n\r\nKeep\r\n', 'A', 'New\nLine'),
  '# A\r\n\r\nNew\r\nLine\r\n\r\n# B\r\n\r\nKeep\r\n'
);
assert.equal(
  await saveSection('# A\nOld\n# B\nKeep\n', 'A', 'New'),
  '# A\n\nNew\n\n# B\n\nKeep\n'
);
assert.equal(await saveSection('# A\n\nOld', 'A', 'New'), '# A\n\nNew\n');
const fenced = '# A\n\nExample\n```md\n# B\n```\n\n# B\n\nReal\n';
assert.equal(
  await saveSection(fenced, 'B', 'Changed'),
  fenced.replace('Real\n', 'Changed\n')
);
const tilde = '# A\n\n~~~md\n# B\n~~~\n\n# B\n\nReal\n';
assert.equal(
  await saveSection(tilde, 'B', 'Changed'),
  tilde.replace('Real\n', 'Changed\n')
);
console.log('10 exact-section storage regression scenarios passed.');

// An empty draft never creates a section or the notes file: a heading without a body
// is meaningless, and removing a note stays the job of "Delete note". Emptying an
// existing section keeps behaving as before (the heading stays, without a body).
const emptyNotices = notices.length;
let foldersCreated = 0;
const folderVault = {
  getFileByPath: () => null,
  read: async () => '',
  create: async () => { throw new Error('an empty draft must not create the notes file'); },
  createFolder: async () => { foldersCreated++; },
  getAbstractFileByPath: () => null
};
await notes.handleNote(
  {},
  { app: { vault: folderVault }, onOpen: noop, plugin: { settings: { commPluginsNotesFolder: 'Notes' }, saveSettings: noop } },
  { name: 'Absent', hasNote: false }
);
await callback!('');
assert.equal(foldersCreated, 0);
assert.equal(await saveSection('# A\n\nOld\n', 'Absent', ''), '# A\n\nOld\n');
assert.equal(notices.length, emptyNotices + 2);
assert.ok(notices.slice(-2).every((message) => /Nothing to save/.test(message)));
assert.equal(await saveSection('# A\n\nOld\n', 'A', ''), '# A\n');
let deleted = false;
openEditor(async (_value, remove) => {
  deleted = remove === true;
});
assert.equal(buttons.get('Delete note').disabled, false);
await buttons.get('Delete note').action();
assert.equal(deleted, true);
assert.equal(closed, true);
// No existing section: nothing to delete, so the button starts disabled and stays disabled.
let deletedMissing = false;
openEditor(async (_value, remove) => {
  deletedMissing = remove === true;
}, false);
assert.equal(buttons.get('Delete note').disabled, true);
await buttons.get('Delete note').action();
assert.equal(deletedMissing, false);
assert.equal(closed, false);
await buttons.get('Save').action();
assert.equal(buttons.get('Delete note').disabled, true);
console.log('3 explicit deletion/empty save scenarios passed, Delete note disabled without a section.');

const directItem = { name: 'B', hasNote: true };
const directModal = {
  app: { vault },
  onOpen: noop,
  plugin: { settings: { commPluginsNotesFolder: '' }, saveSettings: noop }
};
content = '# A\n\nsame\n\n# B\n\nsame\n';
await notes.deletePluginNote(directModal, directItem);
assert.equal(content, '# A\n\nsame\n');
assert.equal(directItem.hasNote, false);
const previousWrites = writes;
await notes.deletePluginNote(directModal, directItem);
assert.equal(writes, previousWrites);
content = '# B\n\n';
directItem.hasNote = true;
await notes.deletePluginNote(directModal, directItem);
assert.equal(content, '');
assert.equal(directItem.hasNote, false);
console.log('3 direct deletion regression scenarios passed.');

// Concurrent edits must not be lost: the section is located again inside Vault#process,
// on the current content, instead of being rebuilt from the content read at editor open.
content = '# A\n\nSame\n\n# B\n\nSame\n';
externalEdit = (current) => `${current}\n# C\n\nWritten elsewhere\n`;
await saveSection('# A\n\nSame\n\n# B\n\nSame\n', 'B', 'Changed');
assert.equal(content, '# A\n\nSame\n\n# B\n\nChanged\n\n# C\n\nWritten elsewhere\n');
content = '# A\n\nSame\n\n# B\n\nSame\n';
externalEdit = (current) => `${current}\n# C\n\nWritten elsewhere\n`;
await saveSection('# A\n\nSame\n\n# B\n\nSame\n', 'B', '', true);
assert.equal(content, '# A\n\nSame\n\n# C\n\nWritten elsewhere\n');
content = '# A\n\nSame\n\n# B\n\nSame\n';
externalEdit = (current) => `${current}\n# C\n\nWritten elsewhere\n`;
await notes.deletePluginNote(directModal, { name: 'B', hasNote: true });
assert.equal(content, '# A\n\nSame\n\n# C\n\nWritten elsewhere\n');
// The editor must know whether a section exists, so "Delete note" can start disabled.
content = '# A\n\nSame\n';
await notes.handleNote(
  {},
  { app: { vault }, onOpen: noop, plugin: { settings: { commPluginsNotesFolder: '' }, saveSettings: noop } },
  { name: 'A', hasNote: true }
);
assert.equal(lastEditorState, true);
content = '# A\n\nSame\n';
await notes.handleNote(
  {},
  { app: { vault }, onOpen: noop, plugin: { settings: { commPluginsNotesFolder: '' }, saveSettings: noop } },
  { name: 'Absent', hasNote: false }
);
assert.equal(lastEditorState, false);

// A section removed meanwhile is never recreated and is never claimed: the stale editor
// must neither undo the delete nor mark the plugin as having a note, and it says so.
content = '# A\n\nSame\n\n# B\n\nSame\n';
const missingItem: any = { name: 'B', id: undefined, hasNote: true };
{
  const noticesBefore = notices.length;
  await notes.handleNote(
    {},
    { app: { vault }, onOpen: noop, plugin: { settings: { commPluginsNotesFolder: '' }, saveSettings: noop } },
    missingItem
  );
  externalEdit = () => '# A\n\nSame\n';
  await callback!('Changed');
  assert.equal(content, '# A\n\nSame\n');
  assert.equal(missingItem.hasNote, true);
  assert.equal(notices.length, noticesBefore + 1);
  assert.ok(/removed or renamed elsewhere/.test(notices.at(-1) ?? ''));
}
// Saving an untouched draft must not overwrite a concurrent edit of the same section.
content = '# A\n\nSame\n\n# B\n\nSame\n';
externalEdit = () => '# A\n\nSame\n\n# B\n\nSame\n\nEdited elsewhere\n';
await saveSection('# A\n\nSame\n\n# B\n\nSame\n', 'B', 'Same');
assert.equal(content, '# A\n\nSame\n\n# B\n\nSame\n\nEdited elsewhere\n');
console.log('PASS concurrent section edits preserved, missing section neither claimed nor recreated, untouched draft never overwrites.');


for (const newline of ['\n', '\r\n']) {
  const original = ['Preamble', '', '# Zebra', '', 'First', '', '', 'Second', '', '', '', '# alpha', '', 'Keep', '', '', '# Middle', '', ''].join(newline);
  const formatted = notes.formatNoteSections(original);
  assert.equal(formatted, ['Preamble', '', '# alpha', '', 'Keep', '', '# Middle', '', '# Zebra', '', 'First', '', '', 'Second', ''].join(newline));
  assert.equal(notes.formatNoteSections(formatted), formatted);
}
let cycle = '# A\n\nKeep A\n\n# Z\n\nKeep Z\n';
const baseline = cycle;
for (let i = 0; i < 5; i++) {
  cycle = await saveSection(cycle, 'Middle', 'Text\n\nParagraph');
  assert.ok(cycle.indexOf('# A') < cycle.indexOf('# Middle'));
  assert.ok(cycle.indexOf('# Middle') < cycle.indexOf('# Z'));
  cycle = await saveSection(cycle, 'Middle', '', true);
  assert.equal(cycle, baseline);
}
assert.equal(notes.formatNoteSections('# B\n\n```md\n# A\n```\n\n# A\n\nReal\n'), '# A\n\nReal\n\n# B\n\n```md\n# A\n```\n');
console.log('PASS alphabetical order, stable add/delete cycles, LF/CRLF, preamble, fences and internal blank lines.');

const focusModal = openEditor(async () => {});
focusModal.onOpen();
assert.ok(focusTasks.size > 0);
focusModal.onClose();
assert.equal(focusTasks.size, 0);
console.log('PASS deferred note focus and cancellation on close.');

content = '# A\n\nExisting\n';
const beforeOpenWrites = writes;
await notes.handleNote({}, directModal, { name: 'Never saved' });
assert.equal(content, '# A\n\nExisting\n');
assert.equal(writes, beforeOpenWrites);
await callback!(null);
assert.equal(content, '# A\n\nExisting\n');
assert.equal(writes, beforeOpenWrites);
console.log('PASS opening/cancelling a missing section writes no heading.');

// Note indicators must agree with section editing, including fenced examples.
for (const newline of ['\n', '\r\n']) {
  const text = [
    '# Real', '', 'Body', '```md', '# Backtick example', '```',
    '~~~md', '# Tilde example', '~~~', '# Empty', '',
    '# Name [exact]', 'Text', '```md', '# Unclosed example'
  ].join(newline);
  const entries = Object.fromEntries([
    'Real', 'Backtick example', 'Tilde example', 'Empty',
    'Name [exact]', 'Name', 'real', 'Unclosed example'
  ].map(name => [name, { name, hasNote: true }]));
  const settings: any = { commPluginsNotesFolder: 'Notes', commPlugins: {}, notesIdMigrationDone: true };
  let reads = 0;
  let ensured = 0;
  const host = {
    settings,
    ensureCatalog: async () => { ensured++; settings.commPlugins = entries; },
    app: { vault: {
      getFileByPath: (path: string) => {
        assert.equal(path, 'Notes/Community plugins notes.md');
        return file;
      },
      read: async () => { reads++; return text; }
    } }
  };
  await notes.updateNotes(host);
  assert.equal(ensured, 1);
  assert.equal(reads, 1);
  for (const item of Object.values(entries)) {
    assert.equal(item.hasNote, !!notes.findNoteSection(text, item.name), item.name);
    assert.equal(item.hasNote, ['Real', 'Empty', 'Name [exact]'].includes(item.name), item.name);
  }
}
{
  const entries = { a: { name: 'A', hasNote: true }, b: { name: 'B', hasNote: true } };
  await notes.updateNotes({
    settings: { commPluginsNotesFolder: '', commPlugins: entries, notesIdMigrationDone: true },
    ensureCatalog: async () => {},
    app: { vault: { getFileByPath: () => null, read: async () => { throw new Error('unexpected read'); } } }
  });
  assert.equal(entries.a.hasNote, false);
  assert.equal(entries.b.hasNote, false);
}
console.log('PASS note indicators match actual sections: LF/CRLF, fences, exact titles, empty sections and missing file.');

const migrationPlugins = [
  { id: 'alpha', name: 'Alpha' }, { id: 'beta', name: 'Beta' },
  { id: 'one', name: 'Ambiguous' }, { id: 'two', name: 'Ambiguous' }
];
for (const newline of ['\n', '\r\n']) {
  const original = ['Preamble', '# Beta', '', 'Body  ', '', '```md', '# Alpha', '```',
    '# Alpha', '', 'Paragraph', '', '~~~md', '# Beta', '~~~',
    '# Unknown', 'Keep', '# Ambiguous', 'Keep too'].join(newline);
  const expected = original.replace('# Beta' + newline, '# Beta (id: beta)' + newline)
    .replace('```' + newline + '# Alpha' + newline, '```' + newline + '# Alpha (id: alpha)' + newline);
  const converted = notes.convertLegacyNoteHeadings(original, migrationPlugins);
  assert.equal(converted, expected);
  assert.equal(notes.convertLegacyNoteHeadings(converted, migrationPlugins), converted);
  assert.ok(notes.findNoteSection(converted, 'Renamed Alpha', 'alpha'));
  assert.equal(notes.findNoteSection(converted, 'Alpha', 'different'), undefined);
  assert.equal(notes.findNoteSection(converted, 'Alpha'), undefined);
  assert.ok(notes.findNoteSection(original, 'Alpha', 'alpha'));
}
for (const original of ['# Alpha', '# Alpha\n# Alpha\n', '# Alpha (id: alpha)\n# Alpha\n']) {
  const converted = notes.convertLegacyNoteHeadings(original, migrationPlugins);
  assert.equal(converted, original === '# Alpha' ? '# Alpha (id: alpha)' : original);
}
const priority = '# New name\nlegacy\n# Old name (id: alpha)\nidentified\n';
const selectedById = notes.findNoteSection(priority, 'New name', 'alpha');
assert.equal(priority.slice(selectedById.bodyStart, selectedById.end), 'identified\n');
assert.equal(notes.findNoteSection('# Alpha (id: other)\n', 'Alpha', 'alpha'), undefined);

// Recheck on each community opening, but write only when conversion is needed.
for (const mode of ['success', 'process-failure', 'concurrent-edit', 'no-file', 'no-change']) {
  let text = mode === 'no-change' ? '# Unknown\nBody\n' : '# Alpha\n\nOriginal body\n';
  const original = text;
  const operations: string[] = [];
  let exists = mode !== 'no-file';
  const entry = { id: 'alpha', name: 'Alpha', hasNote: false };
  const host = {
    // A leftover marker from a local trial must no longer suppress conversion.
    settings: { commPluginsNotesFolder: 'Notes', commPlugins: { alpha: entry } as Record<string, { id: string; name: string; hasNote: boolean }>, notesIdMigrationDone: true },
    ensureCatalog: async () => {},
    saveSettings: async () => { throw new Error('No migration settings should be saved'); },
    app: { vault: {
      getFileByPath: () => exists ? file : null,
      read: async () => text,
      create: async () => { throw new Error('No backup should be created'); },
      process: async (_file: unknown, transform: (body: string) => string) => {
        operations.push('process');
        if (mode === 'process-failure') throw new Error('write failed');
        if (mode === 'concurrent-edit') text += 'External edit\n';
        text = transform(text);
        return text;
      }
    } }
  };
  const beforeNotices = notices.length;
  const oldWarn = console.warn;
  console.warn = () => {};
  try { await notes.updateNotes(host); } finally { console.warn = oldWarn; }
  const failed = ['process-failure', 'concurrent-edit'].includes(mode);
  assert.equal(notices.length, beforeNotices + (failed ? 1 : 0));
  if (mode === 'success') {
    assert.ok(text.startsWith('> QPS:'));
    assert.ok(text.endsWith('# Alpha (id: alpha)\n\nOriginal body\n'));
    assert.deepEqual(operations, ['process']);
    await notes.updateNotes(host);
    assert.deepEqual(operations, ['process']); // No unnecessary write.
    text += '# Beta\nLater legacy note\n';
    host.settings.commPlugins['beta'] = { id: 'beta', name: 'Beta', hasNote: false };
    await notes.updateNotes(host);
    assert.equal((text.match(/> QPS:/g) ?? []).length, 1);
    assert.ok(text.endsWith('# Beta (id: beta)\nLater legacy note\n'));
    assert.deepEqual(operations, ['process', 'process']);
  } else if (mode === 'no-file' || mode === 'no-change') {
    assert.equal(text, original);
    assert.deepEqual(operations, []);
  } else {
    assert.equal(text, original + (mode === 'concurrent-edit' ? 'External edit\n' : ''));
    assert.deepEqual(operations, ['process']);
  }
  if (!failed) {
    // Recreating the file must permit conversion again, without any data.json reset.
    exists = true;
    text = '# Alpha\nRecreated body\n';
    const before = operations.length;
    await notes.updateNotes(host);
    assert.equal(operations.length, before + 1);
    assert.ok(text.endsWith('# Alpha (id: alpha)\nRecreated body\n'));
  }
}

// The configured notes folder is trimmed like every other notes path, otherwise the
// file is looked up elsewhere and every hasNote flag is reset to false.
{
  const host = {
    settings: {
      commPluginsNotesFolder: ' Notes ',
      commPlugins: { alpha: { id: 'alpha', name: 'Alpha', hasNote: true } }
    },
    ensureCatalog: async () => {},
    app: { vault: {
      getFileByPath: (p: string) => (p === 'Notes/Community plugins notes.md' ? file : null),
      read: async () => '# Alpha\n\nBody\n',
      process: async (_file: unknown, transform: (body: string) => string) => transform('# Alpha\n\nBody\n')
    } }
  };
  await notes.updateNotes(host);
  // The trailing space must not make the file unreachable and reset every flag.
  assert.equal(host.settings.commPlugins.alpha.hasNote, true);
}
console.log('PASS notes folder is trimmed before resolving the notes file.');

// New identified sections can be saved, renamed in the catalog, opened and deleted by ID.
{
  let text = '';
  let exists = false;
  const entry = { id: 'alpha', name: 'Alpha', hasNote: false };
  const noteVault = {
    getFileByPath: () => exists ? file : null,
    read: async () => text,
    create: async (_path: string, body: string) => { exists = true; text = body; return file; },
    process: async (_file: unknown, transform: (body: string) => string) => {
      text = transform(text);
      return text;
    },
    modify: async (_file: unknown, body: string) => { text = body; }
  };
  const modal = { app: { vault: noteVault }, onOpen: noop,
    plugin: { settings: { commPluginsNotesFolder: '' }, saveSettings: noop } };
  await notes.handleNote({}, modal, entry);
  await callback!('Body');
  assert.equal(text, '# Alpha (id: alpha)\n\nBody\n');
  entry.name = 'Renamed';
  await notes.handleNote({}, modal, entry);
  await callback!('Updated');
  assert.equal(text, '# Alpha (id: alpha)\n\nUpdated\n');
  await notes.deletePluginNote(modal, entry);
  assert.equal(text, '');
  assert.equal(entry.hasNote, false);
}
console.log('PASS ID headings: legacy compatibility, repeatable silent migration, recreated files/error/conflict handling, rename/save/delete.');


for (const newline of ['\n', '\r\n']) {
  const mixed = ['# Old (display) (id: removed-plugin)', 'Keep body',
    '# Alpha (id: alpha)', 'Alpha body', '```md', '# Beta - id: beta', '```',
    '# Beta', 'Beta body'].join(newline);
  const expected = mixed.replace('# Beta' + newline, '# Beta (id: beta)' + newline);
  const converted = notes.convertLegacyNoteHeadings(mixed, migrationPlugins);
  assert.equal(converted, expected);
  assert.equal(notes.convertLegacyNoteHeadings(converted, migrationPlugins), converted);
  assert.ok(notes.findNoteSection(converted, 'Renamed', 'removed-plugin'));
  assert.ok(notes.findNoteSection(converted, 'Renamed Alpha', 'alpha'));
  assert.equal(notes.findNoteSection(converted, 'Alpha', 'wrong'), undefined);
}
console.log('PASS parenthesized ID format: legacy and parenthesized formats, unknown IDs, fences and idempotence.');

// The installed window no longer schedules notes; the community window starts after rendering.
const communityFile = ts.createSourceFile('community.ts', fs.readFileSync('src/community-plugins_modal.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const communityClass = communityFile.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === 'CPModal') as ts.ClassDeclaration;
const refreshMethod = communityClass.members.find(node => node.name?.getText(communityFile) === 'refreshNotesAfterRender')!;
const communityOpen = communityClass.members.find(node => node.name?.getText(communityFile) === 'onOpen')!.getText(communityFile);
assert.ok(communityOpen.indexOf('this.refreshNotesAfterRender()') > communityOpen.indexOf('await this.addItems('));
assert.ok(!fs.readFileSync('src/main.ts', 'utf8').includes('updateNotes'));
const closeMethod = communityClass.members.find(node => node.name?.getText(communityFile) === 'onClose')!.getText(communityFile);
assert.ok(closeMethod.includes('this.notesRefreshToken++'));
const refreshCode = ts.transpileModule(`class RefreshHarness {
  notesRefreshStarted = false; notesRefreshToken = 0;
  ${refreshMethod.getText(communityFile)}
}`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
for (const outcome of ['open', 'unchanged', 'closed', 'unloading', 'invalidated', 'error']) {
  let loaded = false;
  let reads = 0;
  let refreshes = 0;
  let resolveRead!: (changed: boolean) => void;
  let rejectRead!: (error: Error) => void;
  const RefreshHarness = new Function('updateNotes', 'isCommunityPluginCatalogLoaded', 'reOpenModal', refreshCode + ';return RefreshHarness;')(
    () => { reads++; return new Promise<boolean>((resolve, reject) => { resolveRead = resolve; rejectRead = reject; }); },
    () => loaded,
    async (_modal: unknown, searchInit: boolean, persist: boolean, scroll: boolean) => {
      assert.equal(searchInit, false); assert.equal(persist, false); assert.equal(scroll, true);
      refreshes++;
    }
  );
  let unloading = false;
  const modal = new RefreshHarness();
  modal.plugin = { settings: {}, isUnloading: () => unloading };
  modal.containerEl = { isConnected: true };
  modal.refreshNotesAfterRender();
  assert.equal(reads, 0);
  loaded = true;
  modal.refreshNotesAfterRender();
  modal.refreshNotesAfterRender();
  assert.equal(reads, 1);
  assert.equal(refreshes, 0);
  if (outcome === 'closed') modal.containerEl.isConnected = false;
  if (outcome === 'unloading') unloading = true;
  if (outcome === 'invalidated') modal.notesRefreshToken++;
  const oldWarn = console.warn;
  console.warn = () => {};
  try {
    if (outcome === 'error') rejectRead(new Error('expected read error'));
    else resolveRead(outcome !== 'unchanged');
    await new Promise<void>(resolve => setImmediate(resolve));
  } finally { console.warn = oldWarn; }
  assert.equal(refreshes, outcome === 'open' ? 1 : 0);
  modal.refreshNotesAfterRender();
  assert.equal(reads, 1);
}
console.log('PASS notes refresh: community-only, after render, single flight, catalog readiness and lifecycle/error guards.');


// Local trial formats have no dedicated parser or migration support.
for (const trial of ['# Alpha {id: alpha}\nBody\n', '# Alpha - id: alpha\nBody\n']) {
  assert.equal(notes.convertLegacyNoteHeadings(trial, migrationPlugins), trial);
  assert.equal(notes.findNoteSection(trial, 'Alpha', 'alpha'), undefined);
}
console.log('PASS unsupported local trial formats remain untouched.');

for (const body of ['```md\n# Example\n```', '~~~markdown\r\n# Example\r\n~~~', '````md\n```\n# Example\n````']) {
  const saved: string[] = [];
  openEditor(async value => { saved.push(value); });
  editor.value = body;
  await buttons.get('Save').action();
  assert.equal(closed, true);
  assert.deepEqual(saved, [body + '\n']);
}
for (const body of ['```md\n# Example\n```\n# Forbidden', '~~~\n# Example\n~~~\n# Forbidden', '```md\n# Unclosed']) {
  openEditor(async () => { throw new Error('Invalid note must not be saved'); });
  editor.value = body;
  await buttons.get('Save').action();
  assert.equal(closed, false);
  assert.equal(editor.value, body);
}
assert.ok(fs.readFileSync('src/secondary_modals.ts', 'utf8').includes('Stored in “Community plugins notes.md”. Do not use H1 headings.'));
console.log('PASS editor accepts fenced H1 examples, rejects outside H1s and unclosed fences, and uses agreed help text.');
