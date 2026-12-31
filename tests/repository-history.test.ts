import { normalizeGitHubRepository, isPluginManifest, extractGitHubOwner, extractGitHubUsernameCandidate, rankGitHubRepositoryCandidates } from '../src/plugin_repository.ts';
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
  isUnloading: () => false, trackModal: () => true, untrackModal: () => {},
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
suggestions[0].pick(entry);
assert.equal(inputs[0].value, 'https://github.com/Owner/plugin');
assert.equal(inputs[1].value, 'Owner');
assert.equal(inputs[2].value, 'plugin');
suggestions[1].pick({ ...entry, repository: 'Different/unused' });
assert.equal(inputs[0].value, '');
assert.equal(inputs[1].value, 'Different');
assert.equal(inputs[2].value, 'plugin');
suggestions[2].pick({ ...entry, repository: 'Ignored/another' });
assert.equal(inputs[1].value, 'Different');
assert.equal(inputs[2].value, 'another');
suggestions[0].pick(entry);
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

const suggesterSource = ts.createSourceFile(
  'suggester.ts',
  fs.readFileSync('src/suggester.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const suggesterClass = suggesterSource.statements.find(
  (node) => ts.isClassDeclaration(node) && node.name?.text === 'RepositorySuggest'
)!;
const suggestionCode = ts.transpileModule(suggesterClass.getText(suggesterSource), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const realSuggestions: any = {};
new Function(
  'exports',
  'AbstractInputSuggest',
  'searchRepositoryHistory',
  suggestionCode
)(realSuggestions, class {}, searchRepositoryHistory);
const recent = [entry, { repository: 'Owner/second', name: 'Second', id: 'second' }];
for (const [field, expected] of [
  ['owner', ['Owner']],
  ['name', ['plugin', 'second']]
] as const) {
  const suggest = new realSuggestions.RepositorySuggest(
    {},
    {},
    () => recent,
    () => {},
    field
  );
  const results = suggest.getSuggestions('');
  const labels: string[] = [];
  for (const item of results)
    suggest.renderSuggestion(item, {
      createEl: (_tag: string, options: { text: string }) => labels.push(options.text)
    });
  assert.deepEqual(labels, expected);
}
console.log('Field-specific suggestion labels and owner deduplication passed.');


// Import the actual pure repository helpers, without an Obsidian runtime or UI mocks.
for (const input of ['Owner/Repo', 'https://github.com/Owner/Repo', 'git@github.com:Owner/Repo.git', 'git+https://github.com/Owner/Repo.git']) {
  assert.equal(normalizeGitHubRepository(input), 'owner/repo');
}
for (const input of ['', 'https://example.com/owner/repo', '../repo', 'owner/repo/tree/main']) {
  assert.equal(normalizeGitHubRepository(input), null);
}
assert.equal(extractGitHubOwner('https://github.com/Owner'), 'owner');
assert.equal(extractGitHubOwner('https://github.com/owner/repo'), null);
assert.equal(extractGitHubUsernameCandidate('Owner'), 'owner');
assert.equal(extractGitHubUsernameCandidate('settings'), null);
assert.equal(extractGitHubUsernameCandidate('not a user'), null);
const manifest = { id: 'safe-plugin', name: 'Safe Plugin', version: '1.0.0' };
assert.equal(isPluginManifest(manifest), true);
for (const value of [null, [], { ...manifest, id: '../unsafe' }, { ...manifest, name: '' }, { ...manifest, version: 1 }, { ...manifest, author: false }]) {
  assert.equal(isPluginManifest(value), false);
}
const candidates = [
  { fullName: 'owner/unrelated', name: 'unrelated', description: 'Nothing relevant' },
  { fullName: 'Owner/obsidian-safe-plugin', name: 'obsidian-safe-plugin' },
  { fullName: 'owner/obsidian-safe-plugin', name: 'obsidian-safe-plugin' },
  { fullName: 'https://example.com/owner/safe', name: 'safe' }
];
const snapshot = JSON.stringify(candidates);
assert.deepEqual(rankGitHubRepositoryCandidates('safe-plugin', 'Safe Plugin', candidates), ['owner/obsidian-safe-plugin']);
assert.deepEqual(rankGitHubRepositoryCandidates('safe-plugin', 'Safe Plugin', candidates, 0), []);
assert.equal(JSON.stringify(candidates), snapshot);
console.log('PASS directly imported repository helpers: URLs, owners, manifests, ranking/deduplication and immutability.');
