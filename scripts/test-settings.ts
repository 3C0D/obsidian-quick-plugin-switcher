import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { normalizeSettingsData, sameSettingValue } from '../src/settings_normalization.ts';
import { normalizeRepositoryHistory } from '../src/repository_history.ts';
import {
  DEFAULT_SETTINGS,
  Filters,
  CommFilters,
  SortBy
} from '../src/types/variables.ts';

for (const raw of [null, undefined, {}])
  assert.equal(normalizeSettingsData(raw).repaired, false);
for (const raw of [[], 'bad', 5, true])
  assert.equal(normalizeSettingsData(raw).repaired, true);
const raw = {
  installed: {
    p: {
      name: 'P',
      enabled: true,
      delayed: 'false',
      time: -5,
      target: 9,
      groupInfo: { groupIndices: [1, 1, 0, 7, '2'], hidden: 'false' },
      custom: 'keep'
    },
    q: null
  },
  groups: { 1: null, 2: { name: 4, time: Infinity } },
  groupsComm: null,
  wasEnabled: ['p', 'p', null],
  unofficialPluginRepos: [],
  unofficialPluginZipMode: { p: true, q: 'false' },
  filters: 'All',
  numberOfGroups: 99,
  numberOfGroupsComm: '4',
  selectedGroup: 'oops',
  search: 4,
  showHotKeys: 'false',
  custom: { keep: true }
};
const before = JSON.stringify(raw);
const result = normalizeSettingsData(raw);
assert.equal(JSON.stringify(raw), before);
assert.equal(result.repaired, true);
const data: any = result.data;
assert.equal(data.installed.p.enabled, true);
assert.equal(data.installed.p.delayed, false);
assert.equal(data.installed.p.time, 0);
assert.equal(data.installed.p.target, 2);
assert.deepEqual(data.installed.p.groupInfo.groupIndices, [1]);
assert.equal(data.installed.p.groupInfo.hidden, false);
assert.equal(data.installed.p.custom, 'keep');
assert.deepEqual(data.installed.q.groupInfo.groupIndices, []);
assert.deepEqual(data.wasEnabled, ['p']);
assert.deepEqual(data.groupsComm, {});
assert.equal(data.numberOfGroups, 6);
assert.equal(data.numberOfGroupsComm, 4);
assert.equal(data.filters, Filters.all);
assert.equal(data.selectedGroup, 'SelectGroup');
assert.equal(data.showHotKeys, true);
assert.equal(data.search, '');
assert.deepEqual(data.custom, { keep: true });
assert.equal(normalizeSettingsData(data).repaired, false);
assert.equal(normalizeSettingsData(DEFAULT_SETTINGS).repaired, false);

// Execute actual loadSettings, including mandatory backup before catalog integration.
const file = ts.createSourceFile(
  'main.ts',
  fs.readFileSync('src/main.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const cls = file.statements.find(
  (n) => ts.isClassDeclaration(n) && n.name?.text === 'QuickPluginSwitcher'
) as ts.ClassDeclaration;
const methods = cls.members
  .filter(
    (n) =>
      ts.isMethodDeclaration(n) &&
      ['loadSettings', 'normalizeGroupCount'].includes(n.name.getText(file))
  )
  .map((n) => n.getText(file))
  .join('\n');
const code = ts.transpileModule(`class Loader { ${methods} }`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText;
const Loader = new Function(
  'normalizeSettingsData',
  'sameSettingValue',
  'normalizeRepositoryHistory',
  'DEFAULT_SETTINGS',
  'Filters',
  'CommFilters',
  'SortBy',
  'normalizePath',
  code + ';return Loader;'
)(
  normalizeSettingsData,
  sameSettingValue,
  normalizeRepositoryHistory,
  DEFAULT_SETTINGS,
  Filters,
  CommFilters,
  SortBy,
  (v: string) => v
);
for (const failure of [false, true]) {
  const loader = new Loader();
  loader.manifest = { dir: '.obsidian/plugins/qps' };
  loader.loadData = async () => raw;
  let backup = '';
  let applied = false;
  const original = '{ "installed": null, "original formatting": true }';
  loader.app = {
    vault: {
      adapter: {
        read: async () => original,
        write: async (name: string, value: string) => {
          assert.ok(name.includes('data-before-repair-'));
          if (failure) throw new Error('disk full');
          backup = value;
        }
      }
    }
  };
  loader.catalog = {
    applyLoadedSettings: () => {
      assert.equal(backup, original);
      applied = true;
    }
  };
  if (failure) {
    await assert.rejects(loader.loadSettings(), /disk full/);
    assert.equal(applied, false);
  } else {
    await loader.loadSettings();
    assert.equal(applied, true);
    assert.equal(loader.settings.installed.p.enabled, true);
  }
}
console.log(
  'PASS settings normalization, immutability, preservation, idempotence and actual load backup/failure ordering.'
);


// Untouched catalog must never be traversed or serialized during repair detection.
const catalog = new Proxy({}, {
  ownKeys: () => { throw new Error('Untouched catalog traversed'); },
  get: () => { throw new Error('Untouched catalog read/serialized'); }
});
const withCatalog = normalizeSettingsData({ ...DEFAULT_SETTINGS, commPlugins: catalog });
assert.equal(withCatalog.repaired, false);
assert.equal(withCatalog.data.commPlugins, catalog);
const reordered = { installed: { p: {
  groupInfo: { groupWasEnabled: false, groupIndices: [], hidden: false },
  time: 0, delayed: false, enabled: true, name: 'P', id: 'p'
} } };
assert.equal(normalizeSettingsData(reordered).repaired, false);
assert.equal(normalizeSettingsData({ installed: null, commPlugins: catalog }).repaired, true);
console.log('PASS no serialization/catalog traversal and no false repair from property order.');

// Actual settings-folder commit: create before saving, preserve old choice on failure.
const settingsSource = ts.createSourceFile('settings.ts', fs.readFileSync('src/settings.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const settingsClass = settingsSource.statements.find((n) => ts.isClassDeclaration(n) && n.name?.text === 'QPSSettingTab') as ts.ClassDeclaration;
const commitMethod = settingsClass.members.find((n) => ts.isMethodDeclaration(n) && n.name.getText(settingsSource) === 'commitNotesFolder')!;
const validation = settingsSource.statements.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === 'isValidNotesFolderPath')!;
const persistMethod = settingsClass.members.find((n) => ts.isMethodDeclaration(n) && n.name.getText(settingsSource) === 'persistSettings')!;
const folderCode = ts.transpileModule(validation.getText(settingsSource) + '\nclass FolderSettings { ' + commitMethod.getText(settingsSource) + '\n' + persistMethod.getText(settingsSource) + ' }', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
class TFolder {}
const folderNotices: string[] = [];
const FolderSettings = new Function('TFolder', 'normalizePath', 'Notice', 'console', 'INVALID_FOLDER_CHARS', folderCode + ';return FolderSettings;')(
  TFolder, (value: string) => value.replace(/\/{2,}/g, '/').replace(/^\/|\/$/g, ''),
  class { constructor(message: string) { folderNotices.push(message); } }, { warn: () => {}, error: () => {} }, /[*"\\<>:|?]/
);
for (const scenario of ['new', 'existing', 'file', 'failure', 'root', 'invalid', 'save-new-failure', 'save-existing-failure', 'save-root-failure']) {
  const tab = new FolderSettings();
  tab.plugin = { settings: { commPluginsNotesFolder: 'Old' } };
  const events: string[] = []; folderNotices.length = 0;
  tab.app = { vault: {
    getAbstractFileByPath: () => ['existing', 'save-existing-failure'].includes(scenario) ? new TFolder() : scenario === 'file' ? {} : null,
    createFolder: async (value: string) => { events.push(`create:${value}`); if (scenario === 'failure') throw new Error('denied'); }
  } };
  tab.plugin.saveSettings = async () => { events.push('save'); if (scenario.startsWith('save-')) throw new Error('disk full'); };
  await tab.commitNotesFolder(['root', 'save-root-failure'].includes(scenario) ? '' : scenario === 'invalid' ? '../Bad' : 'Notes/Subfolder');
  if (scenario === 'new') { assert.deepEqual(events, ['create:Notes/Subfolder', 'save']); assert.ok(folderNotices[0].includes('Folder created')); }
  if (scenario === 'existing') { assert.deepEqual(events, ['save']); assert.deepEqual(folderNotices, []); }
  if (['file', 'failure', 'invalid'].includes(scenario)) { assert.equal(tab.plugin.settings.commPluginsNotesFolder, 'Old'); assert.ok(!events.includes('save')); }
  if (scenario === 'root') { assert.deepEqual(events, ['save']); assert.equal(tab.plugin.settings.commPluginsNotesFolder, ''); }
  if (scenario.startsWith('save-')) {
    assert.equal(tab.plugin.settings.commPluginsNotesFolder, 'Old');
    assert.deepEqual(folderNotices, ['Could not save the settings.']);
    assert.deepEqual(events, scenario === 'save-new-failure' ? ['create:Notes/Subfolder', 'save'] : ['save']);
    // A failed choice can be retried and persisted successfully.
    tab.plugin.saveSettings = async () => { events.push('retry'); };
    await tab.commitNotesFolder('Notes/Subfolder');
    assert.equal(tab.plugin.settings.commPluginsNotesFolder, 'Notes/Subfolder');
    assert.ok(events.includes('retry'));
  }
}
console.log('PASS notes-folder creation, nested path, existing folder, file collision, failure, root and invalid path.');


for (const mode of ['unchanged', 'missing-default', 'history', 'repair', 'catalog-version']) {
  const raw: any = structuredClone(DEFAULT_SETTINGS);
  delete raw.plugins; // Intentionally absent from modern data.json, not a missing user setting.
  raw.repositoryHistory = [];
  if (mode === 'missing-default') delete raw.showHotKeys;
  if (mode === 'history') raw.repositoryHistory = [{ repository: 'invalid', name: 'X', id: 'x' }];
  if (mode === 'repair') raw.numberOfGroups = -1;
  if (mode === 'catalog-version') raw.catalogFormatVersion = 0;
  const loader = new Loader();
  loader.manifest = { dir: '.obsidian/plugins/qps' };
  loader.loadData = async () => raw;
  loader.catalog = { applyLoadedSettings() {} };
  loader.app = { vault: { adapter: { read: async () => JSON.stringify(raw), write: async () => {} } } };
  await loader.loadSettings();
  assert.equal(loader.startupSettingsChanged, mode !== 'unchanged', mode);
}
console.log('PASS load flags preserve repairs/defaults/history/catalog updates without catalog serialization.');


// B10: per-slider debounce independence, hide() cancellation and display() refresh.
const b10Source = fs.readFileSync('src/settings.ts', 'utf8');
const b10File = ts.createSourceFile('settings.ts', b10Source, ts.ScriptTarget.Latest, true);
const b10Class = b10File.statements.find(
  (n) => ts.isClassDeclaration(n) && (n as ts.ClassDeclaration).name?.text === 'QPSSettingTab'
) as ts.ClassDeclaration;
const memberNames = ['constructor', 'snapshotGroupValues', 'display', 'hide', 'makeDebouncedGroupChange', 'handleGroupReduction', 'persistSettings'];
const b10Members = b10Class.members
  .filter(
    (n) =>
      ts.isConstructorDeclaration(n) ||
      (ts.isMethodDeclaration(n) && memberNames.includes(n.name.getText(b10File)))
  )
  .map((n) => n.getText(b10File))
  .join('\n');
const b10Code = ts.transpileModule(
  'class B10Tab extends PluginSettingTab {\n' +
    "addGroupSlider(): void { this.recordedSliderValues.push({ ...this.lastConfirmedValues }); }\n" +
    b10Members +
    '\n}',
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }
).outputText;
const makeFakeDebounce = () => {
  const instances: Array<{ pending: Array<unknown[]>; cancelled: boolean; cb: (...args: unknown[]) => unknown }> = [];
  const fakeDebounce = (cb: (...args: unknown[]) => unknown, _timeout?: number, _reset?: boolean) => {
    const instance = { pending: [] as Array<unknown[]>, cancelled: false, cb };
    const fn = (...args: unknown[]) => { if (!instance.cancelled) instance.pending.push(args); };
    (fn as unknown as { cancel: () => void }).cancel = () => { instance.cancelled = true; instance.pending = []; };
    instances.push(instance);
    return fn as unknown as import('obsidian').Debouncer<unknown[], void>;
  };
  return { instances, fakeDebounce };
};
class FeedbackPluginSettingTab {
  public app: unknown;
  public containerEl: unknown;
  public hidden = false;
  constructor(app: unknown, plugin: unknown) {
    this.app = app;
    this.containerEl = {
      empty: () => {},
      createDiv: () => ({
        appendText: () => {},
        createEl: () => ({ appendText: () => {}, createEl: () => {} })
      })
    };
  }
  hide() {
    this.hidden = true;
  }
}
const buildTab = (settings: Record<string, unknown>) => {
  const { instances, fakeDebounce } = makeFakeDebounce();
  const notices: string[] = [];
  const B10Tab = new Function(
    'PluginSettingTab', 'debounce', 'Setting', 'Notice', 'console', 'DocumentFragment', 'FolderSuggest', 'Platform', 'confirm',
    b10Code + ';return B10Tab;'
  )(
    FeedbackPluginSettingTab,
    fakeDebounce,
    class {
      setName() { return this; }
      setDesc() { return this; }
      addToggle(cb: (toggle: { setValue: () => { onChange: () => void } }) => void) {
        cb({ setValue: () => ({ onChange: () => {} }) });
        return this;
      }
      addSlider() { return this; }
      addText() { return this; }
    },
    class { constructor(message: string) { notices.push(message); } },
    { warn: () => {}, error: () => {} },
    class { createDiv(_opts: unknown, cb: (div: { appendText: () => void; createEl: () => unknown }) => void) { cb({ appendText: () => {}, createEl: () => ({}) }); } },
    class { close() {} },
    { isMobile: false, isDesktop: true },
    async () => true
  );
  const plugin = {
    settings,
    saveSettings: async () => { savedGroupValues.push(settings.numberOfGroups as number); }
  };
  const tab = new (B10Tab as any)({ isMobile: false }, plugin);
  tab.recordedSliderValues = [];
  return { tab, instances, plugin, notices };
};
const savedGroupValues: number[] = [];
// Constructor: two independent debounce instances and baseline from current settings.
const base = buildTab({ numberOfGroups: 3, numberOfGroupsComm: 2, installed: {}, groups: {} });
assert.equal(base.instances.length, 2);
assert.notEqual(base.instances[0], base.instances[1]);
assert.deepEqual(base.tab.lastConfirmedValues, { numberOfGroups: 3, numberOfGroupsComm: 2 });
// display() re-reads persisted values (constructor may have been stale) before sliders render.
base.plugin.settings.numberOfGroups = 6;
base.tab.display();
assert.deepEqual(base.tab.lastConfirmedValues, { numberOfGroups: 6, numberOfGroupsComm: 2 });
assert.deepEqual(base.tab.recordedSliderValues, [
  { numberOfGroups: 6, numberOfGroupsComm: 2 },
  { numberOfGroups: 6, numberOfGroupsComm: 2 }
]);
// Both cursors moved within the same window: each debounce records its own arguments.
const interactive = buildTab({ numberOfGroups: 3, numberOfGroupsComm: 2, installed: {}, groups: {} });
const sliderA = { value: 0, setValue(v: number) { this.value = v; } };
const sliderB = { value: 0, setValue(v: number) { this.value = v; } };
(interactive.tab as any).debouncedGroupChange.numberOfGroups(5, sliderA);
(interactive.tab as any).debouncedGroupChange.numberOfGroupsComm(4, sliderB);
assert.deepEqual(interactive.instances[0].pending, [[5, sliderA]]);
assert.deepEqual(interactive.instances[1].pending, [[4, sliderB]]);
// Flushing one does not touch the other.
await interactive.instances[0].cb(5, sliderA);
assert.equal(interactive.plugin.settings.numberOfGroups, 5);
assert.equal(interactive.plugin.settings.numberOfGroupsComm, 2);
await interactive.instances[1].cb(4, sliderB);
assert.equal(interactive.plugin.settings.numberOfGroupsComm, 4);
// hide() cancels both pending debounces and marks the base tab hidden.
(interactive.tab as any).debouncedGroupChange.numberOfGroups(6, sliderA);
interactive.tab.hide();
assert.equal(interactive.instances[0].cancelled, true);
assert.equal(interactive.instances[1].cancelled, true);
assert.equal((interactive.tab as any).hidden, true);
console.log('PASS B10 settings tab: independent slider debounces, hide() cancellation, display() refresh.');
