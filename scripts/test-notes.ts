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
let draft = '';
let input: { rows?: number; cols?: number; onblur?: () => Promise<void> };
let closed = false;
const notices: string[] = [];
class Modal {
  contentEl = { createEl() {} };
  close(): void {
    closed = true;
  }
}
class Setting {
  addTextArea(callback: (text: unknown) => void): void {
    input = {};
    callback({
      setValue: (value: string) => {
        draft = value;
      },
      getValue: () => draft,
      inputEl: input
    });
  }
}
const output = ts.transpileModule(declaration.getText(source), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const exports: any = {};
new Function('exports', 'Modal', 'Setting', 'Notice', output)(
  exports,
  Modal,
  Setting,
  class {
    constructor(message: string) {
      notices.push(message);
    }
  }
);
let passed = 0;
for (const heading of ['# Invalid', '#', '   # Indented', '#\tTabbed', '#\r\nBody']) {
  closed = false;
  const saved: unknown[] = [];
  const modal = new exports.SeeNoteModal(
    {},
    {},
    { name: 'A', author: 'Author' },
    'Original',
    async (value: unknown) => {
      saved.push(value);
    }
  );
  modal.onOpen();
  draft = heading;
  await input!.onblur!();
  assert.equal(closed, false);
  assert.deepEqual(saved, []);
  assert.ok(notices.at(-1)?.includes('not been changed'));
  // Correcting the same draft must still allow saving it.
  draft = '## Corrected';
  await input!.onblur!();
  assert.equal(closed, true);
  assert.deepEqual(saved, ['## Corrected\n']);
  passed++;
}
for (const body of ['## Subheading', '### Subheading', '#tag', 'Ordinary note', '']) {
  closed = false;
  const saved: unknown[] = [];
  const modal = new exports.SeeNoteModal(
    {},
    {},
    { name: 'A', author: 'Author' },
    'Original',
    async (value: unknown) => {
      saved.push(value);
    }
  );
  modal.onOpen();
  draft = body;
  await input!.onblur!();
  assert.equal(closed, true);
  assert.deepEqual(saved, [body ? body + '\n' : '']);
  passed++;
}

// Guard the persistence boundary as well: a null callback is cancellation,
// never an instruction to remove the old body.
let callback: (value: string | null) => Promise<void>;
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
console.log(`${passed + 1} note regression scenarios passed.`);

const noop = async (): Promise<void> => {};
async function saveSection(initial: string, name: string, body: string): Promise<string> {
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
  await callback!(body);
  return content;
}
assert.equal(
  await saveSection('# GitHub\n\nOriginal\n', 'Git', 'New'),
  '# GitHub\n\nOriginal\n\n# Git\n\nNew\n'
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
  await saveSection('# A\n\nsame\n\n# B\n\nsame\n', 'B', ''),
  '# A\n\nsame\n\n'
);
assert.equal(
  await saveSection('# A (test)+\n\nOld\n\n# B\n\nKeep\n', 'A (test)+', ''),
  '# B\n\nKeep\n'
);
assert.equal(
  await saveSection('# A\r\n\r\nOld\r\n\r\n# B\r\n\r\nKeep\r\n', 'A', 'New\nLine'),
  '# A\r\n\r\nNew\r\nLine\r\n\r\n# B\r\n\r\nKeep\r\n'
);
assert.equal(
  await saveSection('# A\nOld\n# B\nKeep\n', 'A', 'New'),
  '# A\nNew\n\n# B\nKeep\n'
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
