import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { isValidPluginId } from '../src/plugin_id.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qps-vault-import-'));
class FileSystemAdapter {
  constructor(private base: string) {}
  getBasePath(): string {
    return this.base;
  }
}
const notices: string[] = [];
const dialogs: any[] = [];
let choices: (string[] | undefined)[] = [];
let saveChoice: string | undefined;
let installed: string[][] = [];
let installedIds: string[] = ['p', 'q'];
let ensureCatalogCalls = 0;
let catalogReady = true;
let unloading = false;
const Platform = { isDesktop: true, isWin: process.platform === 'win32' };
const file = ts.createSourceFile(
  'sync.ts',
  fs.readFileSync('src/community_sync.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const code = ts.transpileModule(
  file.statements
    .filter((node) => ts.isFunctionDeclaration(node))
    .map((node) => node.getText(file))
    .join('\n'),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }
).outputText;
const exports: any = {};
new Function(
  'exports',
  'Platform',
  'isValidPluginId',
  'Notice',
  'FileSystemAdapter',
  'window',
  'installAllPluginsInGroup',
  'getInstalled',
  'isCommunityPluginCatalogLoaded',
  'isDevelopmentFolder',
  'getKnownVaultPaths',
  'chooseKnownVault',
  'console',
  code
)(
  exports,
  Platform,
  isValidPluginId,
  class {
    constructor(message: string) {
      notices.push(message);
    }
  },
  FileSystemAdapter,
  {
    require: (id: string) => (id === 'fs' ? fs : path),
    electron: {
      remote: {
        dialog: {
          showOpenDialogSync: (options: unknown) => {
            dialogs.push(options);
            return choices.shift();
          },
          showSaveDialogSync: (options: unknown) => {
            dialogs.push(options);
            return saveChoice;
          }
        }
      }
    }
  },
  async (_modal: unknown, ids: string[]) => {
    installed.push(ids);
  },
  () => installedIds,
  (settings: { plugins?: string[] }) => Array.isArray(settings.plugins) && settings.plugins.length > 0,
  () => false,
  () => [],
  async () => undefined,
  { warn: () => {}, error: () => {} }
);
const current = path.join(root, 'a', 'Notes');
const source = path.join(root, 'b', 'Notes');
for (const vault of [current, source]) fs.mkdirSync(vault, { recursive: true });
for (const folder of ['.obsidian', '.custom']) {
  const plugin = path.join(source, folder, 'plugins', 'p');
  fs.mkdirSync(plugin, { recursive: true });
  fs.writeFileSync(path.join(plugin, 'manifest.json'), JSON.stringify({ id: 'p' }));
  fs.writeFileSync(path.join(plugin, 'main.js'), '');
}
const modal: any = {
  app: {
    vault: {
      adapter: new FileSystemAdapter(current),
      configDir: '.custom',
      getName: () => 'Notes',
      create: async () => {
        throw new Error('vault.create must never be called for desktop-only JSON export');
      }
    }
  },
  plugin: {
    isUnloading: () => unloading,
    ensureCatalog: async () => {
      ensureCatalogCalls++;
      if (catalogReady) {
        modal.plugin.settings.plugins = ['p'];
        modal.plugin.settings.commPlugins = { p: { id: 'p', repo: 'owner/p' } };
      }
    },
    settings: { plugins: [] as string[], commPlugins: {} as Record<string, unknown> }
  }
};
async function run(answer: (string[] | undefined)[]): Promise<void> {
  notices.length = 0;
  dialogs.length = 0;
  installed = [];
  choices = [...answer];
  modal.plugin.settings.plugins = [];
  modal.plugin.settings.commPlugins = {};
  await exports.installPluginFromOtherVault(modal);
}
try {
  await run([[source], [path.join(source, '.obsidian')]]);
  assert.deepEqual(installed, [['p']]); // Same basename, different vault.
  assert.equal(dialogs[1].defaultPath, path.join(source, '.obsidian'));
  assert.ok(dialogs[1].properties.includes('showHiddenFiles'));
  await run([[source], [path.join(source, '.custom')]]);
  assert.deepEqual(installed, [['p']]); // Custom source even when .obsidian exists.
  await run([[current]]);
  assert.equal(dialogs.length, 1);
  assert.equal(installed.length, 0);
  const alias = path.join(root, 'alias');
  fs.symlinkSync(current, alias, 'dir');
  await run([[alias]]);
  assert.equal(dialogs.length, 1);
  assert.equal(installed.length, 0);
  await run([undefined]);
  assert.equal(installed.length, 0);
  await run([[source], undefined]);
  assert.equal(installed.length, 0);
  await run([[source], [current]]);
  assert.equal(installed.length, 0);
  assert.ok(notices.length);
  await run([[source], [path.join(source, 'missing')]]);
  assert.equal(installed.length, 0);
  assert.ok(notices.length);
  fs.rmSync(path.join(source, '.obsidian'), { recursive: true });
  await run([[source], [path.join(source, '.custom')]]);
  assert.equal(dialogs[1].defaultPath, path.join(source, '.custom'));
  assert.deepEqual(installed, [['p']]);

  // A malformed entry before the valid plugin must not abort the source scan.
  const pluginsRoot = path.join(source, '.custom', 'plugins');
  for (const [folder, manifest] of [
    ['a-broken-json', '{broken'], ['b-null', 'null'], ['c-missing-id', '{}'],
    ['d-invalid-id', '{"id":"../unsafe"}'], ['e-wrong-type', '{"id":42}']
  ]) {
    const directory = path.join(pluginsRoot, folder);
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'manifest.json'), manifest);
    fs.writeFileSync(path.join(directory, 'main.js'), '');
  }
  // A directory where manifest.json should be simulates an unreadable manifest.
  fs.mkdirSync(path.join(pluginsRoot, 'f-unreadable', 'manifest.json'), { recursive: true });
  fs.writeFileSync(path.join(pluginsRoot, 'f-unreadable', 'main.js'), '');
  await run([[source], [path.join(source, '.custom')]]);
  assert.deepEqual(installed, [['p']]);
  assert.equal(notices.length, 1);
  for (const folder of ['a-broken-json', 'b-null', 'c-missing-id', 'd-invalid-id', 'e-wrong-type', 'f-unreadable']) {
    assert.ok(notices[0].includes(folder));
  }
  fs.rmSync(path.join(pluginsRoot, 'p'), { recursive: true });
  await run([[source], [path.join(source, '.custom')]]);
  assert.deepEqual(installed, []);
  assert.ok(notices.some(message => message.includes('Found no plugin')));
  assert.ok(notices.some(message => message.includes('a-broken-json')));
  console.log('PASS invalid/unreadable manifests are isolated; valid plugins continue; all-invalid source is reported.');
  Platform.isDesktop = false;
  const callsBeforeMobile = ensureCatalogCalls;
  await run([[source]]);
  assert.equal(dialogs.length, 0);
  assert.equal(installed.length, 0);
  assert.equal(ensureCatalogCalls, callsBeforeMobile, 'mobile vault import must exit before loading catalog');

  // Vault import fails fast before opening OS dialogs when catalog cannot be loaded.
  Platform.isDesktop = true;
  catalogReady = false;
  await run([[source]]);
  assert.equal(dialogs.length, 0);
  assert.equal(installed.length, 0);
  assert.ok(notices.some((message) => message.includes('Community catalog not loaded')));
  catalogReady = true;

  // JSON list import calls ensureCatalog(), skips dialogs when catalog unavailable, and handles empty matches & mobile.
  const listFile = path.join(root, 'plugins.json');
  fs.writeFileSync(listFile, JSON.stringify(['p', 'unknown']));
  notices.length = 0;
  dialogs.length = 0;
  installed = [];
  modal.plugin.settings.plugins = [];
  modal.plugin.settings.commPlugins = {};
  choices = [[listFile]];
  await exports.installFromList(modal, true);
  assert.deepEqual(installed, [['p']]);

  fs.writeFileSync(listFile, JSON.stringify(['unknown-only']));
  notices.length = 0;
  installed = [];
  choices = [[listFile]];
  await exports.installFromList(modal, false);
  assert.deepEqual(installed, []);
  assert.ok(notices.some((message) => message.includes('Found no plugin')));

  catalogReady = false;
  notices.length = 0;
  dialogs.length = 0;
  modal.plugin.settings.plugins = [];
  modal.plugin.settings.commPlugins = {};
  choices = [[listFile]];
  await exports.installFromList(modal, false);
  assert.equal(dialogs.length, 0);
  assert.ok(notices.some((message) => message.includes('Community catalog not loaded')));
  catalogReady = true;

  Platform.isDesktop = false;
  notices.length = 0;
  dialogs.length = 0;
  await exports.installFromList(modal, false);
  assert.equal(dialogs.length, 0);
  assert.ok(notices.some((message) => message.includes('only available in desktop')));

  // JSON export is desktop-only and displays a Notice on write error.
  notices.length = 0;
  dialogs.length = 0;
  await exports.getPluginsList(modal);
  assert.equal(dialogs.length, 0);
  assert.ok(notices.some((message) => message.includes('only available in desktop')));

  Platform.isDesktop = true;
  const exportedPath = path.join(root, 'exported.json');
  saveChoice = exportedPath;
  notices.length = 0;
  await exports.getPluginsList(modal);
  assert.deepEqual(JSON.parse(fs.readFileSync(exportedPath, 'utf8')), ['p', 'q']);
  assert.ok(notices.some((message) => message.includes('created')));

  // Writing into a directory path forces fs.writeFileSync to fail and triggers a desktop Notice.
  saveChoice = root;
  notices.length = 0;
  await exports.getPluginsList(modal);
  assert.ok(notices.some((message) => message.includes('Could not save the JSON file')));

  // pluginActionsButton hides "Save & install plugins" on mobile and exposes it on desktop.
  const componentsFile = ts.createSourceFile(
    'modal_components.ts',
    fs.readFileSync('src/modal_components.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const actionsStmt = componentsFile.statements.find(
    (stmt) =>
      ts.isVariableStatement(stmt) &&
      stmt.declarationList.declarations.some(
        (d) => ts.isIdentifier(d.name) && d.name.text === 'pluginActionsButton'
      )
  )!;
  const actionsCode = ts.transpileModule(actionsStmt.getText(componentsFile), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const actionsExports: any = {};
  let clickHandler: ((event: unknown) => void) | null = null;
  const menuTitles: string[] = [];
  const actionsPlatform = { isDesktop: true };
  class MockButton {
    setButtonText() { return this; }
    setClass() { return this; }
    setTooltip() { return this; }
    onClick(fn: (event: unknown) => void) { clickHandler = fn; return this; }
  }
  class MockMenu {
    addItem(cb: (item: any) => void) {
      const item = {
        setTitle(title: string) { menuTitles.push(title); return this; },
        setIcon() { return this; },
        onClick() { return this; },
        setSubmenu() { return new MockMenu(); }
      };
      cb(item);
      return this;
    }
    addSeparator() { return this; }
    showAtMouseEvent() {}
  }
  new Function(
    'exports',
    'ButtonComponent',
    'Menu',
    'Platform',
    'AddGitHubPluginModal',
    'PluginCommandsModal',
    'populatePluginListMenu',
    'populatePowerMenu',
    'openStartupBreakdown',
    'reOpenModal',
    actionsCode
  )(
    actionsExports,
    MockButton,
    MockMenu,
    actionsPlatform,
    class { open() {} },
    class { open() {} },
    () => {},
    () => {},
    async () => {},
    async () => {}
  );
  actionsExports.pluginActionsButton(modal, {});
  menuTitles.length = 0;
  actionsPlatform.isDesktop = true;
  clickHandler!({});
  assert.equal(menuTitles.includes('Save & install plugins'), true);
  menuTitles.length = 0;
  actionsPlatform.isDesktop = false;
  clickHandler!({});
  assert.equal(menuTitles.includes('Save & install plugins'), false);

  console.log('18 vault/JSON sync scenarios passed (identity, catalog preload, desktop export notice, mobile hiding).');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

// Registry discovery and chooser lifecycle, independent of native Electron UI.
const registryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qps-registry-'));
try {
  const current = path.join(registryRoot, 'current');
  const first = path.join(registryRoot, 'a', 'Notes');
  const second = path.join(registryRoot, 'b', 'Notes');
  for (const directory of [current, first, second])
    fs.mkdirSync(directory, { recursive: true });
  const alias = path.join(registryRoot, 'alias');
  fs.symlinkSync(first, alias, 'dir');
  fs.writeFileSync(path.join(registryRoot, 'file'), 'not a directory');
  const registry = path.join(registryRoot, 'obsidian.json');
  const platform = { isDesktop: true, isWin: false };
  let chooser: any;
  class SuggestModal {
    constructor(_app: unknown) {
      chooser = this;
    }
    setPlaceholder(_value: string): void {}
    open(): void {}
    onClose(): void {}
  }
  const module: any = {};
  const source = ts.transpileModule(fs.readFileSync('src/vault_chooser.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  new Function('exports', 'require', 'window', source)(
    module,
    () => ({ FileSystemAdapter, SuggestModal, Platform: platform }),
    {
      require: (id: string) => {
        if (id === 'fs') return fs;
        if (id === 'path') return path;
        if (id === 'electron')
          return { remote: { app: { getPath: () => registryRoot } } };
        throw new Error('Unexpected dependency');
      }
    }
  );
  const app = { vault: { adapter: new FileSystemAdapter(current) } };
  fs.writeFileSync(
    registry,
    JSON.stringify({
      vaults: {
        current: { path: current },
        a: { path: first },
        duplicate: { path: alias },
        b: { path: second },
        stale: { path: path.join(registryRoot, 'gone') },
        bad: null,
        wrong: { path: 4 },
        relative: { path: 'relative' },
        file: { path: path.join(registryRoot, 'file') }
      }
    })
  );
  assert.deepEqual(module.getKnownVaultPaths(app), [first, second]);
  platform.isDesktop = false;
  assert.deepEqual(module.getKnownVaultPaths(app), []);
  platform.isDesktop = true;
  for (const invalid of [
    'invalid json',
    'null',
    '{}',
    '{"vaults":[]}',
    '{"vaults":null}'
  ]) {
    fs.writeFileSync(registry, invalid);
    assert.deepEqual(module.getKnownVaultPaths(app), []);
  }
  fs.unlinkSync(registry);
  assert.deepEqual(module.getKnownVaultPaths(app), []);
  let pending = module.chooseKnownVault(app, [first, second]);
  assert.equal(chooser.getSuggestions('Notes').length, 3);
  assert.equal(chooser.getSuggestions('no-match').length, 1); // Browse always available.
  const rendered: any[] = [];
  chooser.renderSuggestion(
    { label: 'Notes', path: first },
    { createDiv: (value: any) => rendered.push(value.text) }
  );
  assert.deepEqual(rendered, ['Notes', first]);
  chooser.onClose();
  chooser.onChooseSuggestion({ path: first });
  assert.equal(await pending, first); // Close-before-select ordering.
  pending = module.chooseKnownVault(app, [first]);
  chooser.onClose();
  assert.equal(await pending, undefined);
  pending = module.chooseKnownVault(app, [first]);
  chooser.onChooseSuggestion({ path: null });
  chooser.onClose();
  assert.equal(await pending, null);
  console.log(
    'PASS registry validation, stale entries, deduplication, current-vault exclusion, same names, mobile guard and chooser selection/cancellation/browse.'
  );
} finally {
  fs.rmSync(registryRoot, { recursive: true, force: true });
}
