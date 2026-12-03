import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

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
function openEditor(cb: (value: string, deleteNote?: boolean) => Promise<void>): any {
  closed = false;
  buttons.clear();
  const modal = new exports.SeeNoteModal(
    {},
    { plugin: { isUnloading: () => false, trackModal: () => true, untrackModal: () => {} } },
    { name: 'A', author: 'Author' },
    'Original',
    cb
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
let content = '# A\n\nOriginal\n';
let writes = 0;
const file = {};
const vault = {
  getFileByPath: () => file,
  read: async () => content,
  modify: async (_file: unknown, value: string) => {
    writes++;
    content = value;
  }
};
const notesSource = fs.readFileSync('src/community_notes.ts', 'utf8');
const notesOutput = ts.transpileModule(notesSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const notes: any = {};
new Function('exports', 'require', notesOutput)(notes, (id: string) => {
  if (id === 'obsidian') return { normalizePath: (p: string) => p, Notice: class {} };
  if (id === './secondary_modals.ts')
    return {
      SeeNoteModal: class {
        constructor(
          _app: unknown,
          _modal: unknown,
          _item: unknown,
          _body: unknown,
          cb: typeof callback
        ) {
          callback = cb;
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

assert.equal(await saveSection('# A\n\nOld\n', 'A', ''), '# A\n');
assert.equal(await saveSection('# A\n\n', 'A', ''), '# A\n');
let deleted = false;
openEditor(async (_value, remove) => {
  deleted = remove === true;
});
await buttons.get('Delete note').action();
assert.equal(deleted, true);
assert.equal(closed, true);
console.log('3 explicit deletion/empty save scenarios passed.');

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
  const settings: any = { commPluginsNotesFolder: 'Notes', commPlugins: {} };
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
    settings: { commPluginsNotesFolder: '', commPlugins: entries },
    ensureCatalog: async () => {},
    app: { vault: { getFileByPath: () => null, read: async () => { throw new Error('unexpected read'); } } }
  });
  assert.equal(entries.a.hasNote, false);
  assert.equal(entries.b.hasNote, false);
}
console.log('PASS note indicators match actual sections: LF/CRLF, fences, exact titles, empty sections and missing file.');
