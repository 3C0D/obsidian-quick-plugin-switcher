import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {
  normalizeRepositoryHistory,
  rememberRepository,
  searchRepositoryHistory
} from '../src/repository_history.ts';
const entry = { repository: 'Owner/plugin', name: 'Readable Name', id: 'plugin-id' };
assert.deepEqual(normalizeRepositoryHistory(null), []);
assert.deepEqual(
  normalizeRepositoryHistory([
    { ...entry, repository: 'https://token@github.com/owner/repo' }
  ]),
  []
);
assert.deepEqual(normalizeRepositoryHistory([{ repository: '../bad' }, entry]), [entry]);
assert.equal(
  rememberRepository([entry], { ...entry, repository: 'owner/PLUGIN' }).length,
  1
);
assert.equal(
  normalizeRepositoryHistory(
    Array.from({ length: 60 }, (_, i) => ({ ...entry, repository: `owner/p${i}` }))
  ).length,
  50
);
assert.deepEqual(searchRepositoryHistory([entry], 'readable owner'), [entry]);
assert.deepEqual(searchRepositoryHistory([entry], 'PLUGIN-ID'), [entry]);
assert.deepEqual(searchRepositoryHistory([entry], 'missing'), []);
const source = ts.createSourceFile(
  'modal.ts',
  fs.readFileSync('src/secondary_modals.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const cls = source.statements.find(
  (node) => ts.isClassDeclaration(node) && node.name?.text === 'AddGitHubPluginModal'
)!;
const code = ts.transpileModule(cls.getText(source), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const inputs: any[] = [];
const buttons = new Map<string, any>();
const suggestions: any[] = [];
class Text {
  inputEl = {};
  value = '';
  change: (value: string) => void = () => {};
  setPlaceholder(): this {
    return this;
  }
  setValue(value: string): this {
    this.value = value;
    return this;
  }
  onChange(cb: (value: string) => void): this {
    this.change = cb;
    return this;
  }
}
class Button {
  click!: () => Promise<void>;
  setDisabled(): this {
    return this;
  }
  setButtonText(text: string): this {
    buttons.set(text, this);
    return this;
  }
  setCta(): this {
    return this;
  }
  onClick(cb: () => Promise<void>): this {
    this.click = cb;
    return this;
  }
}
class Setting {
  setName(): this {
    return this;
  }
  setDesc(): this {
    return this;
  }
  addText(cb: (text: Text) => void): this {
    const text = new Text();
    inputs.push(text);
    cb(text);
    return this;
  }
  addButton(cb: (button: Button) => void): this {
    cb(new Button());
    return this;
  }
  addToggle(cb: (toggle: any) => void): this {
    cb({
      setValue() {
        return this;
      },
      onChange() {}
    });
    return this;
  }
}
class Modal {
  contentEl = { empty() {}, createEl() {} };
  setTitle(): void {}
  constructor(public app: unknown) {}
  close(): void {}
}
let closed = 0;
class Suggest {
  constructor(
    _app: unknown,
    _el: unknown,
    public history: () => unknown,
    public pick: (entry: unknown) => void
  ) {
    suggestions.push(this);
  }
  close(): void {
    closed++;
  }
}
const exports: any = {};
const normalizeGitHubRepository = (value: string): string | null => {
  const match = /^(?:https:\/\/github.com\/)?([\w-]+\/[\w.-]+)$/.exec(value);
  return match?.[1] ?? null;
};
new Function(
  'exports',
  'Modal',
  'Setting',
  'RepositorySuggest',
  'normalizeRepositoryHistory',
  'rememberRepository',
  'normalizeGitHubRepository',
  'Notice',
  code
)(
  exports,
  Modal,
  Setting,
  Suggest,
  normalizeRepositoryHistory,
  rememberRepository,
  normalizeGitHubRepository,
  class {}
);
let saves = 0;
const plugin = {
  settings: { repositoryHistory: [entry] },
  saveSettings: async () => {
    saves++;
  }
};
const modal = new exports.AddGitHubPluginModal({}, plugin);
modal.onOpen();
assert.equal(suggestions.length, 3);
inputs[0].change('https://github.com/owner/another');
assert.equal(inputs[1].value, 'owner');
assert.equal(inputs[2].value, 'another');
for (const suggest of suggestions) {
  suggest.pick(entry);
  assert.equal(inputs[0].value, 'https://github.com/Owner/plugin');
  assert.equal(inputs[1].value, 'Owner');
  assert.equal(inputs[2].value, 'plugin');
}
assert.equal(saves, 0); // Typing/selecting never memorizes unvalidated input.
inputs[1].change('different');
assert.equal(inputs[0].value, '');
let submitted: unknown[] = [];
modal.installFromRepository = async (...args: unknown[]) => {
  submitted = args;
};
await buttons.get('Install plugin').click();
assert.deepEqual(submitted.slice(0, 3), ['', 'different', 'plugin']);
await modal.rememberSuccessfulRepository('owner/another', {
  id: 'other',
  name: 'Other Name'
});
assert.equal(plugin.settings.repositoryHistory[0].repository, 'owner/another');
await buttons.get('Clear history').click();
assert.deepEqual(plugin.settings.repositoryHistory, []);
assert.deepEqual(suggestions[0].history(), []);
modal.onClose();
assert.equal(closed, 3);
console.log(
  'Repository history validation, deduplication, limits, search and actual modal autofill/clear checks passed.'
);
