import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { compare, valid } from 'semver';
import { isPluginPlatformDependent } from '../src/platform_policy.ts';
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
const importConfirms: string[] = [];
const importConfirmAnswer = true;
let choices: (string[] | undefined)[] = [];
let configFolderPick: string | null | undefined;
let saveChoice: string | undefined;
let installed: string[][] = [];
const installedIds: string[] = ['p', 'q'];
let ensureCatalogCalls = 0;
let catalogReady = true;
const unloading = false;
let openedImportModal: any = null;
const getOpenedImportModal = (): any => openedImportModal;
let reOpenCalls = 0;
const clearedTempSwitches: string[] = [];
const disableAndSaveCalls: string[] = [];
const cancelledDelays: string[] = [];
const Platform = { isDesktop: true, isWin: process.platform === 'win32' };
// Junctions avoid the elevation requirement for directory symlinks on Windows.
const directoryLinkType = process.platform === 'win32' ? 'junction' : 'dir';

class MockImportModal {
  contentEl = { empty() {} };
  modalEl = { addClass() {} };
  constructor(public app: unknown) {}
  open() {
    openedImportModal = this;
  }
  close() {}
}

// Transpile real vault_export helpers for reuse in community_sync tests.
const sharedExportMod: any = {};
const sharedExportCode = ts.transpileModule(fs.readFileSync('src/vault_export.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
new Function('exports', 'require', 'window', 'console', sharedExportCode)(
  sharedExportMod,
  (id: string) => {
    if (id === 'obsidian') {
      return {
        ButtonComponent: class {},
        FileSystemAdapter,
        Modal: class {},
        Setting: class {},
        SuggestModal: class {},
        Notice: class {},
        Platform
      };
    }
    if (id === 'semver') return { compare, valid };
    if (id === './platform_policy.ts') return { isPluginPlatformDependent };
    if (id === './plugin_id.ts') return { isValidPluginId };
    if (id === './modal_utils.ts') {
      return {
        SELF_PLUGIN_ID: 'quick-plugin-switcher',
        isDevelopmentFolder: (dir: string) => fs.existsSync(path.join(dir, '.git')),
        getPluginFolderPath: (_app: unknown, pluginId: string) => `.obsidian/plugins/${pluginId}`,
        isCommunityPluginCatalogLoaded: (settings: { plugins?: string[] }) =>
          Array.isArray(settings?.plugins) && settings.plugins.length > 0,
        isUnofficialPlugin: (_app: unknown, item: { id: string }, settings: { plugins?: string[] }) =>
          !(settings?.plugins ?? []).includes(item.id)
      };
    }
    if (id === './secondary_modals.ts') return { confirm: async () => true };
    if (id === './vault_chooser.ts') {
      return {
        chooseKnownVault: async () => null,
        getKnownVaultEntries: () => [],
        isKnownVaultOpen: () => false
      };
    }
    throw new Error(`Unexpected shared export import: ${id}`);
  },
  { require: (id: string) => (id === 'fs' ? fs : path) },
  { warn: () => {}, error: () => {} }
);

const syncCode = ts.transpileModule(fs.readFileSync('src/community_sync.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const exports: any = {};
new Function('exports', 'require', 'window', 'console', syncCode)(
  exports,
  (id: string) => {
    if (id === 'obsidian') {
      return {
        ButtonComponent: class {},
        FileSystemAdapter,
        Modal: MockImportModal,
        Notice: class {
          constructor(message: unknown) {
            notices.push(String(message));
          }
        },
        Platform,
        setIcon: () => {},
        Setting: class {},
        ToggleComponent: class {}
      };
    }
    if (id === './groups.ts') {
      return {
        installAllPluginsInGroup: async (_modal: unknown, ids: string[]) => {
          installed.push(ids);
        }
      };
    }
    if (id === './modal_utils.ts') {
      return {
        SELF_PLUGIN_ID: 'quick-plugin-switcher',
        getInstalled: () => installedIds,
        getOfficialCommunityPluginIds: (settings: { plugins?: string[] }) => settings.plugins ?? [],
        isCommunityPluginCatalogLoaded: (settings: { plugins?: string[] }) =>
          Array.isArray(settings.plugins) && settings.plugins.length > 0,
        isDevelopmentFolder: (dir: string) => fs.existsSync(path.join(dir, '.git')),
        reOpenModal: async () => {
          reOpenCalls++;
        }
      };
    }
    if (id === './plugin_id.ts') return { isValidPluginId };
    if (id === './temporary_switch.ts') {
      return {
        clearTemporarySwitchState: (_owner: unknown, pluginId: string) => {
          clearedTempSwitches.push(pluginId);
        }
      };
    }
    if (id === './secondary_modals.ts') {
      return {
        confirm: async (_app: unknown, message: string) => {
          importConfirms.push(message);
          return importConfirmAnswer;
        }
      };
    }
    if (id === './vault_chooser.ts') {
      return {
        getKnownVaultEntries: () => [],
        chooseKnownVault: async () => undefined
      };
    }
    if (id === './vault_export.ts') {
      return {
        ...sharedExportMod,
        chooseVaultConfigFolder: async () => configFolderPick
      };
    }
    throw new Error(`Unexpected community_sync import: ${id}`);
  },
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
  { warn: () => {}, error: () => {} }
);

const current = path.join(root, 'a', 'Notes');
const source = path.join(root, 'b', 'Notes');
for (const vault of [current, source]) fs.mkdirSync(vault, { recursive: true });
for (const folder of ['.obsidian', '.custom']) {
  const plugin = path.join(source, folder, 'plugins', 'p');
  fs.mkdirSync(plugin, { recursive: true });
  fs.writeFileSync(path.join(plugin, 'manifest.json'), JSON.stringify({ id: 'p', name: 'Plugin P', version: '1.2.0' }));
  fs.writeFileSync(path.join(plugin, 'main.js'), 'console.log("p");');
  fs.writeFileSync(path.join(plugin, 'data.json'), '{"src":true}');
  const unofficial = path.join(source, folder, 'plugins', 'u-unofficial');
  fs.mkdirSync(unofficial, { recursive: true });
  fs.writeFileSync(path.join(unofficial, 'manifest.json'), JSON.stringify({ id: 'u-unofficial', name: 'Unofficial U', version: '0.5.0' }));
  fs.writeFileSync(path.join(unofficial, 'main.js'), 'console.log("u");');
  fs.writeFileSync(path.join(unofficial, 'data.json'), '{"u":1}');
  // Self plugin (QPS) in source must be skipped on live import.
  const qps = path.join(source, folder, 'plugins', 'quick-plugin-switcher');
  fs.mkdirSync(qps, { recursive: true });
  fs.writeFileSync(path.join(qps, 'manifest.json'), JSON.stringify({ id: 'quick-plugin-switcher', version: '9.5.0' }));
  fs.writeFileSync(path.join(qps, 'main.js'), '');
  fs.writeFileSync(path.join(source, folder, 'community-plugins.json'), JSON.stringify(['p']));
}

const enabledInCurrent = new Set<string>();
const runningInCurrent = new Set<string>();
let loadManifestsCalls = 0;
const modal: any = {
  app: {
    vault: {
      adapter: new FileSystemAdapter(current),
      configDir: '.custom',
      getName: () => 'Notes',
      create: async () => {
        throw new Error('vault.create must never be called for desktop-only JSON export');
      }
    },
    plugins: {
      manifests: {} as Record<string, any>,
      enabledPlugins: enabledInCurrent,
      getPlugin: (id: string) => (runningInCurrent.has(id) ? {} : null),
      loadManifests: async () => { loadManifestsCalls++; },
      enablePluginAndSave: async (id: string) => { enabledInCurrent.add(id); runningInCurrent.add(id); },
      disablePluginAndSave: async (id: string) => { disableAndSaveCalls.push(id); enabledInCurrent.delete(id); runningInCurrent.delete(id); },
      // Real Obsidian disablePlugin() also clears in-memory enabledPlugins without saving to disk.
      disablePlugin: async (id: string) => { enabledInCurrent.delete(id); runningInCurrent.delete(id); }
    }
  },
  plugin: {
    isUnloading: () => unloading,
    trackModal: () => true,
    untrackModal: () => {},
    cancelDelayedPluginEnable: (id: string) => { cancelledDelays.push(id); },
    ensureCatalog: async () => {
      ensureCatalogCalls++;
      if (catalogReady) {
        modal.plugin.settings.plugins = ['p'];
        modal.plugin.settings.commPlugins = { p: { id: 'p', repo: 'owner/p' } };
      }
    },
    settings: {
      plugins: [] as string[],
      commPlugins: {} as Record<string, unknown>,
      installed: {} as Record<string, { enabled: boolean; delayed?: boolean; time?: number }>
    },
    installedUpdate: async () => {
      for (const id of runningInCurrent) {
        modal.plugin.settings.installed[id] ??= { enabled: true };
      }
    }
  }
};
async function run(answer: (string[] | undefined)[], pickedConfig?: string | null): Promise<void> {
  notices.length = 0;
  dialogs.length = 0;
  importConfirms.length = 0;
  installed = [];
  openedImportModal = null;
  configFolderPick = pickedConfig;
  choices = [...answer];
  modal.plugin.settings.plugins = [];
  modal.plugin.settings.commPlugins = {};
  await exports.installPluginFromOtherVault(modal);
}
try {
  // Multi-config source vault uses SuggestModal (no 2nd OS Explorer dialog).
  await run([[source]], path.join(source, '.obsidian'));
  assert.equal(dialogs.length, 1);
  assert.ok(openedImportModal);
  assert.deepEqual(
    openedImportModal.config.candidates.map((c: any) => [c.id, c.origin, c.sourceEnabled]),
    [
      ['p', 'official', true],
      ['u-unofficial', 'unofficial', false]
    ]
  );
  assert.equal(openedImportModal.syncEnabledState, true);
  // Data is per plugin: only source folders with a data.json start checked.
  assert.deepEqual([...openedImportModal.dataIds].sort(), ['p', 'u-unofficial']);
  assert.deepEqual(
    openedImportModal.config.candidates.map((c: any) => [c.id, c.hasSourceData]),
    [
      ['p', true],
      ['u-unofficial', true]
    ]
  );
  assert.equal(openedImportModal.enabledStates.get('p'), true);
  assert.equal(openedImportModal.enabledStates.get('u-unofficial'), false);

  // Sync off pre-fills the switches from the local vault state (unknown plugins stay off); turning
  // back on restores the source state; per-row override works.
  enabledInCurrent.add('p');
  modal.plugin.settings.installed['p'] = { enabled: true };
  openedImportModal.applySyncEnabledState(false);
  assert.equal(openedImportModal.enabledStates.get('p'), true);
  assert.equal(openedImportModal.enabledStates.get('u-unofficial'), false);
  delete modal.plugin.settings.installed['p'];
  enabledInCurrent.delete('p');
  openedImportModal.applySyncEnabledState(false);
  assert.equal(openedImportModal.enabledStates.get('p'), false);
  openedImportModal.applySyncEnabledState(true);
  assert.equal(openedImportModal.enabledStates.get('p'), true);
  openedImportModal.enabledStates.set('u-unofficial', true);

  // Execute live import: copies both official & unofficial folders, reloads manifests, applies per-row switches, shows rocket notice.
  // Like the export modal, the import starts with nothing selected.
  assert.deepEqual([...openedImportModal.selectedIds], [], 'the import pre-selects nothing');
  openedImportModal.selectedIds.add('p');
  openedImportModal.selectedIds.add('u-unofficial');
  await openedImportModal.runImport();
  const curPlugins = path.join(current, '.custom', 'plugins');
  assert.equal(fs.readFileSync(path.join(curPlugins, 'p', 'data.json'), 'utf8'), '{"src":true}');
  assert.equal(fs.readFileSync(path.join(curPlugins, 'u-unofficial', 'data.json'), 'utf8'), '{"u":1}');
  assert.equal(loadManifestsCalls, 1);
  assert.equal(enabledInCurrent.has('p'), true);
  assert.equal(enabledInCurrent.has('u-unofficial'), true);
  assert.equal(reOpenCalls, 1);
  assert.ok(String(notices[0]).includes('🚀'));

  // Re-import an existing plugin with its Data box unchecked keeps the local data.json and asks for confirmation.
  fs.writeFileSync(path.join(curPlugins, 'p', 'data.json'), '{"local":true}');
  modal.app.plugins.manifests.p = { id: 'p', name: 'Plugin P', version: '2.0.0' };
  await run([[source]], path.join(source, '.custom'));
  assert.deepEqual([...openedImportModal.selectedIds], []); // Both already exist in target.
  assert.equal(openedImportModal.config.candidates[0].status, 'downgrade');
  openedImportModal.selectedIds.add('p');
  openedImportModal.dataIds.delete('p');
  openedImportModal.syncDataRowStates();
  openedImportModal.enabledStates.set('p', false);
  disableAndSaveCalls.length = 0;
  clearedTempSwitches.length = 0;
  cancelledDelays.length = 0;
  await openedImportModal.runImport();
  assert.equal(importConfirms.length, 1);
  assert.ok(importConfirms[0].includes('downgraded'));
  assert.equal(fs.readFileSync(path.join(curPlugins, 'p', 'data.json'), 'utf8'), '{"local":true}');
  assert.equal(enabledInCurrent.has('p'), false);
  assert.deepEqual(disableAndSaveCalls, ['p']);
  assert.deepEqual(clearedTempSwitches, ['p']);
  assert.deepEqual(cancelledDelays, ['p']);

  // Re-import an existing plugin with its Data box unchecked keeps the local data.json and asks for confirmation.
  fs.writeFileSync(path.join(curPlugins, 'p', 'data.json'), '{"local":true}');
  modal.app.plugins.manifests.p = { id: 'p', name: 'Plugin P', version: '2.0.0' };
  await run([[source]], path.join(source, '.custom'));
  assert.deepEqual([...openedImportModal.selectedIds], []); // Both already exist in target.
  assert.equal(openedImportModal.config.candidates[0].status, 'downgrade');
  openedImportModal.selectedIds.add('p');
  openedImportModal.dataIds.delete('p');
  openedImportModal.syncDataRowStates();
  openedImportModal.enabledStates.set('p', false);
  disableAndSaveCalls.length = 0;
  clearedTempSwitches.length = 0;
  cancelledDelays.length = 0;
  await openedImportModal.runImport();
  assert.equal(importConfirms.length, 1);
  assert.ok(importConfirms[0].includes('downgraded'));
  assert.equal(fs.readFileSync(path.join(curPlugins, 'p', 'data.json'), 'utf8'), '{"local":true}');
  assert.equal(enabledInCurrent.has('p'), false);
  assert.deepEqual(disableAndSaveCalls, ['p']);
  assert.deepEqual(clearedTempSwitches, ['p']);
  assert.deepEqual(cancelledDelays, ['p']);

  // A row that is not selected shows an inactive Data box but keeps the user's choice.
  const fakeDataRows = new Map<string, any>();
  const makeRow = (id: string, hasSourceData: boolean) => {
    const classes = new Set<string>();
    const entry = {
      hasSourceData,
      input: { disabled: hasSourceData ? false : true, checked: true },
      wrapper: {
        toggleClass: (cls: string, on: boolean) => {
          if (on) classes.add(cls);
          else classes.delete(cls);
        },
        hasClass: (cls: string) => classes.has(cls)
      }
    };
    fakeDataRows.set(id, entry);
    return entry;
  };
  const realDataRows = openedImportModal.dataRows;
  const pRow = makeRow('p', true);
  const uRow = makeRow('u-unofficial', true);
  const noDataRow = makeRow('no-data', false);
  openedImportModal.dataRows = fakeDataRows;
  openedImportModal.selectedIds.add('p');
  openedImportModal.selectedIds.delete('u-unofficial');
  openedImportModal.syncDataRowStates();
  assert.equal(pRow.input.disabled, false, 'selected row with data keeps its box active');
  assert.equal(uRow.input.disabled, true, 'unselected row shows an inactive Data box');
  assert.equal(uRow.wrapper.hasClass('qps-export-data-disabled'), true);
  assert.equal(uRow.input.checked, true, 'the Data choice survives a deselection');
  assert.equal(noDataRow.input.disabled, true, 'no data.json means a disabled Data box');
  openedImportModal.selectedIds.delete('p');
  openedImportModal.importing = true;
  openedImportModal.syncDataRowStates();
  assert.equal(pRow.input.disabled, true, 'Data boxes are frozen while importing');
  openedImportModal.importing = false;
  openedImportModal.dataRows = realDataRows;

  // The import modal reuses the same master-box logic as the export modal.
  assert.deepEqual(sharedExportMod.computeDataAllState(3, 3, false), { checked: true, indeterminate: false, disabled: false });
  assert.deepEqual(sharedExportMod.computeDataAllState(3, 1, false), { checked: false, indeterminate: true, disabled: false });
  assert.deepEqual(sharedExportMod.computeDataAllState(3, 0, false), { checked: false, indeterminate: false, disabled: false });
  assert.deepEqual(sharedExportMod.computeDataAllState(0, 0, false), { checked: false, indeterminate: false, disabled: true });
  assert.deepEqual(sharedExportMod.computeDataAllState(3, 3, true), { checked: true, indeterminate: false, disabled: true });

  // Mixed re-import: only the plugin whose Data box is checked replaces the local data.json.
  fs.writeFileSync(path.join(curPlugins, 'u-unofficial', 'data.json'), '{"local-u":true}');
  await run([[source]], path.join(source, '.custom'));
  openedImportModal.selectedIds.add('p');
  openedImportModal.selectedIds.add('u-unofficial');
  openedImportModal.dataIds.delete('u-unofficial');
  importConfirms.length = 0;
  await openedImportModal.runImport();
  assert.equal(importConfirms.length, 1);
  assert.ok(
    (importConfirms[0] ?? '').includes(
      'Data will be replaced for 1 of them (1 will keep the existing data.json).'
    ),
    importConfirms[0]
  );
  assert.equal(fs.readFileSync(path.join(curPlugins, 'p', 'data.json'), 'utf8'), '{"src":true}');
  assert.equal(fs.readFileSync(path.join(curPlugins, 'u-unofficial', 'data.json'), 'utf8'), '{"local-u":true}');

  // readVaultEnabledPluginIds merges delayed & platform-bound enabled plugins from source QPS data.json.
  const qpsCfg = path.join(root, 'qps-source-cfg');
  fs.mkdirSync(path.join(qpsCfg, 'plugins', 'quick-plugin-switcher'), { recursive: true });
  fs.writeFileSync(path.join(qpsCfg, 'community-plugins.json'), JSON.stringify(['normal-on']));
  fs.writeFileSync(
    path.join(qpsCfg, 'plugins', 'quick-plugin-switcher', 'data.json'),
    JSON.stringify({
      installed: {
        'delayed-on': { enabled: true, delayed: true, time: 3 },
        'delayed-off': { enabled: false, delayed: true, time: 3 },
        'desktop-only-on': { enabled: true, delayed: false, time: 0, isDesktopOnly: true },
        'target-desktop-on': { enabled: true, delayed: false, time: 0, target: 0 },
        'normal-stale': { enabled: true, delayed: false, time: 0, target: 2 }
      }
    })
  );
  const detectedEnabled = sharedExportMod.readVaultEnabledPluginIds(fs, path, qpsCfg);
  assert.deepEqual(
    [...detectedEnabled].sort(),
    ['delayed-on', 'desktop-only-on', 'normal-on', 'target-desktop-on']
  );

  // readVaultDelayedPluginIds reports delay seconds for delayed entries, even disabled ones.
  const detectedDelays = sharedExportMod.readVaultDelayedPluginIds(fs, path, qpsCfg);
  assert.deepEqual(
    [...detectedDelays.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    [['delayed-off', 3], ['delayed-on', 3]]
  );

  // An active startup delay in the source QPS data.json travels with the imported plugin when sync is on.
  const sourceQpsCustom = path.join(source, '.custom', 'plugins', 'quick-plugin-switcher');
  fs.writeFileSync(
    path.join(sourceQpsCustom, 'data.json'),
    JSON.stringify({
      installed: {
        p: { enabled: true, delayed: true, time: 3 },
        'u-unofficial': { enabled: false, delayed: true, time: 7 }
      }
    })
  );
  delete modal.plugin.settings.installed['p'];
  enabledInCurrent.delete('p');
  runningInCurrent.delete('p');
  await run([[source]], path.join(source, '.custom'));
  const delayImport = openedImportModal;
  assert.equal(delayImport.config.candidates.find((c: any) => c.id === 'p').sourceDelay, 3);
  assert.equal(delayImport.config.candidates.find((c: any) => c.id === 'u-unofficial').sourceDelay, 7);
  assert.equal(delayImport.syncEnabledState, true);
  delayImport.selectedIds.add('p');
  await delayImport.runImport();
  assert.equal(modal.plugin.settings.installed['p']?.delayed, true);
  assert.equal(modal.plugin.settings.installed['p']?.time, 3);
  // Not selected for import: its source delay is not applied.
  assert.equal(modal.plugin.settings.installed['u-unofficial']?.delayed ?? false, false);

  // Sync off keeps the source startup delay out of the local settings.
  delete modal.plugin.settings.installed['p'];
  enabledInCurrent.delete('p');
  runningInCurrent.delete('p');
  enabledInCurrent.add('p');
  await run([[source]], path.join(source, '.custom'));
  openedImportModal.applySyncEnabledState(false);
  openedImportModal.selectedIds.add('p');
  await openedImportModal.runImport();
  assert.equal(modal.plugin.settings.installed['p']?.delayed ?? false, false);

  // Clean up installed test plugins for remaining identity/error checks.
  fs.rmSync(curPlugins, { recursive: true, force: true });
  modal.app.plugins.manifests = {};

  await run([[current]]);
  assert.equal(dialogs.length, 1);
  assert.equal(openedImportModal, null);
  const alias = path.join(root, 'alias');
  fs.symlinkSync(current, alias, directoryLinkType);
  await run([[alias]]);
  assert.equal(dialogs.length, 1);
  assert.equal(openedImportModal, null);
  await run([undefined]);
  assert.equal(openedImportModal, null);
  await run([[source]], undefined);
  assert.equal(openedImportModal, null);
  // Browse manually inside multi-config picker rejects config outside source vault or missing plugins folder.
  await run([[source], [current]], null);
  assert.equal(openedImportModal, null);
  assert.ok(notices.length);
  await run([[source], [path.join(source, 'missing')]], null);
  assert.equal(openedImportModal, null);
  assert.ok(notices.length);

  // Single config folder (.custom after removing .obsidian) is auto-detected directly with ZERO 2nd dialog!
  fs.rmSync(path.join(source, '.obsidian'), { recursive: true });
  await run([[source]]);
  assert.equal(dialogs.length, 1);
  assert.ok(openedImportModal);

  // Offline vault import succeeds with neutral ('unknown') origins instead of blocking.
  catalogReady = false;
  await run([[source]]);
  assert.ok(getOpenedImportModal());
  assert.equal(getOpenedImportModal().config.candidates.every((c: any) => c.origin === 'unknown'), true);
  catalogReady = true;

  // A malformed entry before the valid plugins must not abort the source scan.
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
  fs.mkdirSync(path.join(pluginsRoot, 'f-unreadable', 'manifest.json'), { recursive: true });
  fs.writeFileSync(path.join(pluginsRoot, 'f-unreadable', 'main.js'), '');
  await run([[source]]);
  assert.equal(getOpenedImportModal().config.candidates.length, 2);
  assert.equal(notices.length, 1);
  for (const folder of ['a-broken-json', 'b-null', 'c-missing-id', 'd-invalid-id', 'e-wrong-type', 'f-unreadable']) {
    assert.ok(String(notices[0]).includes(folder));
  }
  fs.rmSync(path.join(pluginsRoot, 'p'), { recursive: true });
  fs.rmSync(path.join(pluginsRoot, 'u-unofficial'), { recursive: true });
  await run([[source]]);
  assert.equal(openedImportModal, null);
  assert.ok(notices.some(message => String(message).includes('Found no plugin')));
  assert.ok(notices.some(message => String(message).includes('a-broken-json')));
  console.log('PASS invalid/unreadable manifests are isolated; valid plugins continue; all-invalid source is reported.');
  Platform.isDesktop = false;
  const callsBeforeMobile = ensureCatalogCalls;
  await run([[source]]);
  assert.equal(dialogs.length, 0);
  assert.equal(openedImportModal, null);
  assert.equal(ensureCatalogCalls, callsBeforeMobile, 'mobile vault import must exit before loading catalog');
  Platform.isDesktop = true;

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

  // pluginActionsButton hides "Import / export plugins" on mobile and exposes it on desktop.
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
  assert.equal(menuTitles.includes('Import / export plugins'), true);
  assert.equal(menuTitles.includes('Toggle all plugins'), true);
  menuTitles.length = 0;
  actionsPlatform.isDesktop = false;
  clickHandler!({});
  assert.equal(menuTitles.includes('Import / export plugins'), false);
  assert.equal(menuTitles.includes('Toggle all plugins'), true);

  const componentsSrc = fs.readFileSync('src/modal_components.ts', 'utf8');
  assert.equal(componentsSrc.includes("'Import plugins from another Vault'"), true);
  assert.equal(componentsSrc.includes('based on another Vault'), false);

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
  fs.symlinkSync(first, alias, directoryLinkType);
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
    onOpen(): void {}
    onClose(): void {}
  }
  const tracker = {
    tracked: [] as unknown[],
    trackModal(modal: unknown) { this.tracked.push(modal); return true; },
    untrackModal(modal: unknown) {
      const index = this.tracked.indexOf(modal);
      if (index >= 0) this.tracked.splice(index, 1);
    }
  };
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
  let pending = module.chooseKnownVault(app, tracker, [first, second]);
  chooser.onOpen();
  assert.deepEqual(tracker.tracked, [chooser]);
  assert.equal(chooser.getSuggestions('Notes').length, 3);
  assert.equal(chooser.getSuggestions('no-match').length, 1); // Browse always available.
  const rendered: any[] = [];
  chooser.renderSuggestion(
    { label: 'Notes', path: first },
    { createDiv: (value: any) => rendered.push(value.text) }
  );
  assert.deepEqual(rendered, ['Notes', first]);
  chooser.onClose();
  assert.deepEqual(tracker.tracked, []);
  chooser.onChooseSuggestion({ path: first });
  assert.equal(await pending, first); // Close-before-select ordering.
  pending = module.chooseKnownVault(app, tracker, [first]);
  chooser.onClose();
  assert.equal(await pending, undefined);
  pending = module.chooseKnownVault(app, tracker, [first]);
  chooser.onChooseSuggestion({ path: null });
  chooser.onClose();
  assert.equal(await pending, null);

  // Open flag detection & "(open)" label in chooser.
  fs.writeFileSync(
    registry,
    JSON.stringify({
      vaults: {
        a: { path: first, open: true },
        b: { path: second }
      }
    })
  );
  assert.deepEqual(module.getKnownVaultEntries(app), [
    { path: first, isOpen: true },
    { path: second, isOpen: false }
  ]);
  assert.equal(module.isKnownVaultOpen(app, first), true);
  assert.equal(module.isKnownVaultOpen(app, alias), true);
  assert.equal(module.isKnownVaultOpen(app, second), false);
  pending = module.chooseKnownVault(app, tracker, [first, second], {
    placeholder: 'Pick target',
    openPaths: new Set([first])
  });
  const suggestions = chooser.getSuggestions('Notes');
  assert.equal(suggestions[1].label, 'Notes (open)');
  assert.equal(suggestions[2].label, 'Notes');
  chooser.onClose();
  assert.equal(await pending, undefined);
  console.log(
    'PASS registry validation, open-state detection, stale entries, deduplication, current-vault exclusion, same names, mobile guard and chooser selection/cancellation/browse.'
  );
} finally {
  fs.rmSync(registryRoot, { recursive: true, force: true });
}

// Vault export helpers, atomic directory copy, QPS exclusion rules, version comparison, and QPS-exists prompt.
const exportRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qps-vault-export-'));
try {
  const { compare, valid } = await import('semver');
  const exportNotices: string[] = [];
  const exportConfirms: string[] = [];
  let confirmAnswer = true;
  let openedExportModal: any = null;
  let exportDialogAnswers: (string[] | undefined)[] = [];
  let targetVaultOpen = false;
  const exportPlatform = { isDesktop: true, isWin: process.platform === 'win32' };
  const exportMod: any = {};
  const exportCode = ts.transpileModule(fs.readFileSync('src/vault_export.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;

  class MockElement {
    children: MockElement[] = [];
    checked = false;
    disabled = false;
    text = '';
    listeners = new Map<string, () => void>();
    constructor(public tag = 'div', public cls = '') {}
    createEl(tag: string, opts?: { cls?: string; type?: string }): MockElement {
      const child = new MockElement(tag, opts?.cls ?? '');
      this.children.push(child);
      return child;
    }
    createDiv(opts?: { cls?: string }): MockElement {
      return this.createEl('div', opts);
    }
    createSpan(): MockElement {
      return this.createEl('span');
    }
    empty(): void { this.children = []; }
    addClass(): void {}
    setAttribute(): void {}
    setText(value: string): void { this.text = value; }
    getText(): string { return this.text; }
    toggleClass(cls: string, on?: boolean): void {
      const names = new Set(this.cls.split(' ').filter(Boolean));
      if (on) names.add(cls);
      else names.delete(cls);
      this.cls = [...names].join(' ');
    }
    hasClass(cls: string): boolean { return this.cls.split(' ').includes(cls); }
    addEventListener(name: string, cb: () => void): void { this.listeners.set(name, cb); }
    fire(name: string): void { this.listeners.get(name)?.(); }
    querySelectorAll(): MockElement[] { return []; }
    getByClass(cls: string): MockElement[] {
      const found: MockElement[] = [];
      const walk = (node: MockElement): void => {
        if (node.cls.split(' ').includes(cls)) found.push(node);
        node.children.forEach(walk);
      };
      this.children.forEach(walk);
      return found;
    }
  }

  // The only-QPS confirmation is a Modal too: answer it as soon as it opens.
  let qpsDialogs: {
    includeData: boolean | null;
    dataAvailable: boolean | null;
    answer: boolean | null;
    message?: string;
    warning?: string;
  }[] = [];
  let qpsDialogAnswer: boolean | null = true;
  let qpsEscapeOnOpen = false;
  const closes: unknown[] = [];
  class MockModal {
    contentEl = new MockElement();
    modalEl = new MockElement();
    constructor(public app: unknown) {}
    open() {
      const dialog = this as unknown as {
        options?: {
          onResolve?: (v: boolean | null) => void;
          message?: string;
          warning?: string;
          dataAvailable?: boolean;
        };
        includeData?: boolean;
        onClose?: () => void;
      };
      if (dialog.options?.onResolve) {
        qpsDialogs.push({
          includeData: dialog.includeData ?? null,
          dataAvailable: dialog.options?.dataAvailable ?? null,
          answer: qpsDialogAnswer,
          message: dialog.options?.message,
          warning: dialog.options?.warning
        });
        if (qpsEscapeOnOpen) {
          // Escape or an outside click: no button pressed, the modal just closes.
          dialog.onClose?.();
          return;
        }
        dialog.options.onResolve(qpsDialogAnswer);
        return;
      }
      openedExportModal = this;
    }
    close() {
      closes.push(this as unknown);
    }
  }

  let openedConfigChooser: any = null;
  class MockSuggestModal {
    constructor(public app: unknown) { openedConfigChooser = this; }
    setPlaceholder() {}
    open() {}
    onClose() {}
  }

  new Function('exports', 'require', 'window', 'console', exportCode)(
    exportMod,
    (id: string) => {
      if (id === 'obsidian') {
        return {
          ButtonComponent: class {
            text = '';
            disabled = false;
            constructor(_el?: unknown) {}
            setButtonText(value: string) { this.text = value; return this; }
            setCta() { return this; }
            setDisabled(value: boolean) { this.disabled = value; return this; }
            onClick(_cb: () => void) { return this; }
          },
          FileSystemAdapter,
          Modal: MockModal,
          Setting: class {
            settingEl = { addClass() {} };
            setName() { return this; }
            setDesc() { return this; }
            addToggle(cb: (t: any) => void) {
              cb({ setValue() { return this; }, onChange() { return this; } });
              return this;
            }
          },
          SuggestModal: MockSuggestModal,
          Notice: class { constructor(message: string) { exportNotices.push(message); } },
          Platform: exportPlatform
        };
      }
      if (id === 'semver') return { compare, valid };
      if (id === './platform_policy.ts') return { isPluginPlatformDependent };
      if (id === './plugin_id.ts') return { isValidPluginId };
      if (id === './modal_utils.ts') {
        return {
          SELF_PLUGIN_ID: 'quick-plugin-switcher',
          isDevelopmentFolder: (dir: string) => fs.existsSync(path.join(dir, '.git')),
          getPluginFolderPath: (_app: unknown, pluginId: string) => `.obsidian/plugins/${pluginId}`,
          isCommunityPluginCatalogLoaded: (settings: { plugins?: string[] }) =>
            Array.isArray(settings?.plugins) && settings.plugins.length > 0,
          isUnofficialPlugin: (_app: unknown, item: { id: string }, settings: { plugins?: string[] }) =>
            !(settings?.plugins ?? []).includes(item.id)
        };
      }
      if (id === './secondary_modals.ts') {
        return {
          confirm: async (_app: unknown, message: string) => {
            exportConfirms.push(message);
            return confirmAnswer;
          }
        };
      }
      if (id === './vault_chooser.ts') {
        return {
          getKnownVaultEntries: () => [],
          chooseKnownVault: async () => null,
          isKnownVaultOpen: () => targetVaultOpen
        };
      }
      throw new Error(`Unexpected require in vault_export test: ${id}`);
    },
    {
      require: (id: string) => (id === 'fs' ? fs : path),
      electron: {
        remote: {
          dialog: {
            showOpenDialogSync: () => exportDialogAnswers.shift()
          }
        }
      }
    },
    { warn: () => {}, error: () => {} }
  );

  // Entry skip rules
  assert.equal(exportMod.shouldSkipExportEntry('any', '.git', true), true);
  assert.equal(exportMod.shouldSkipExportEntry('any', '.git', false), true);
  assert.equal(exportMod.shouldSkipExportEntry('quick-plugin-switcher', 'community-catalog.json', true), true);
  assert.equal(exportMod.shouldSkipExportEntry('quick-plugin-switcher', 'data-before-repair-123.json', true), true);
  assert.equal(exportMod.shouldSkipExportEntry('quick-plugin-switcher', 'data.json', true), false);
  assert.equal(exportMod.shouldSkipExportEntry('other-plugin', 'community-catalog.json', true), false);
  assert.equal(exportMod.shouldSkipExportEntry('other-plugin', 'theme.json', true), false);

  // Version comparisons
  assert.equal(exportMod.compareExportVersions('1.2.0', null), 'missing');
  assert.equal(exportMod.compareExportVersions('1.2.0', '1.2.0'), 'same');
  assert.equal(exportMod.compareExportVersions('1.3.0', '1.2.0'), 'upgrade');
  assert.equal(exportMod.compareExportVersions('1.1.0', '1.2.0'), 'downgrade');
  assert.equal(exportMod.compareExportVersions('custom-a', 'custom-b'), 'unknown');
  assert.equal(exportMod.compareExportVersions('custom-a', 'custom-a'), 'same');

  // Candidate inspection pins QPS first and computes statuses
  const srcVault = path.join(exportRoot, 'src-vault');
  const dstVault = path.join(exportRoot, 'dst-vault');
  const srcPlugins = path.join(srcVault, '.obsidian', 'plugins');
  const dstPlugins = path.join(dstVault, '.obsidian', 'plugins');
  fs.mkdirSync(dstPlugins, { recursive: true });
  const communityPluginsFile = path.join(dstVault, '.obsidian', 'community-plugins.json');
  fs.writeFileSync(communityPluginsFile, '["existing-same"]');

  const writePlugin = (base: string, id: string, version: string, extra?: Record<string, string>) => {
    const dir = path.join(base, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id, name: id, version }));
    fs.writeFileSync(path.join(dir, 'main.js'), `// ${id}@${version}`);
    for (const [rel, content] of Object.entries(extra ?? {})) {
      const full = path.join(dir, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
  };
  writePlugin(srcPlugins, 'zeta-zip', '2.0.0', {
    'data.json': '{"ok":true}',
    'formatters/fmt.js': 'export default 1;',
    'monaco-themes/dark.json': '{"dark":true}',
    '.git/HEAD': 'ref: refs/heads/main'
  });
  writePlugin(srcPlugins, 'alpha-newer-in-target', '1.0.0');
  writePlugin(srcPlugins, 'beta-upgrade', '1.5.0', { 'data.json': '{"beta":1}' });
  writePlugin(srcPlugins, 'quick-plugin-switcher', '9.5.0', {
    'data.json': '{"saved":true}',
    'community-catalog.json': '{"cached":true}',
    'data-before-repair-999.json': '{"old":true}'
  });
  writePlugin(dstPlugins, 'alpha-newer-in-target', '2.1.0');
  writePlugin(dstPlugins, 'beta-upgrade', '1.2.0');
  writePlugin(dstPlugins, 'quick-plugin-switcher', '9.4.0', { 'data.json': '{"oldQps":true}' });

  const manifests: Record<string, any> = {
    'zeta-zip': { id: 'zeta-zip', name: 'Zeta ZIP', version: '2.0.0' },
    'alpha-newer-in-target': { id: 'alpha-newer-in-target', name: 'Alpha', version: '1.0.0' },
    'beta-upgrade': { id: 'beta-upgrade', name: 'Beta', version: '1.5.0' },
    'quick-plugin-switcher': { id: 'quick-plugin-switcher', name: 'Quick Plugin Switcher', version: '9.5.0' }
  };
  const candidates = exportMod.inspectExportCandidates(
    fs,
    path,
    manifests,
    (id: string) => path.join(srcPlugins, id),
    dstPlugins
  );
  assert.deepEqual(
    candidates.map((c: any) => [c.id, c.status, c.isDev]),
    [
      ['quick-plugin-switcher', 'upgrade', false],
      ['alpha-newer-in-target', 'downgrade', false],
      ['beta-upgrade', 'upgrade', false],
      ['zeta-zip', 'missing', true]
    ]
  );

  // Atomic copy keeps subfolders + extra JSON files + data.json, skips .git & QPS cache/backups & symlinks.
  const externalSecret = path.join(exportRoot, 'secret.txt');
  fs.writeFileSync(externalSecret, 'do-not-copy');
  // Windows file symlinks may require elevation; use a directory junction there.
  const linkedEntry = process.platform === 'win32' ? 'linked-directory' : 'linked.txt';
  const linkedTarget = process.platform === 'win32' ? exportRoot : externalSecret;
  fs.symlinkSync(
    linkedTarget,
    path.join(srcPlugins, 'zeta-zip', linkedEntry),
    process.platform === 'win32' ? 'junction' : 'file'
  );

  exportMod.copyPluginDirectoryAtomic(fs, path, path.join(srcPlugins, 'zeta-zip'), path.join(dstPlugins, 'zeta-zip'), 'zeta-zip');
  assert.equal(fs.existsSync(path.join(dstPlugins, 'zeta-zip', 'formatters', 'fmt.js')), true);
  assert.equal(fs.existsSync(path.join(dstPlugins, 'zeta-zip', 'monaco-themes', 'dark.json')), true);
  assert.equal(fs.existsSync(path.join(dstPlugins, 'zeta-zip', 'data.json')), true);
  assert.equal(fs.existsSync(path.join(dstPlugins, 'zeta-zip', '.git')), false);
  assert.equal(fs.existsSync(path.join(dstPlugins, 'zeta-zip', linkedEntry)), false);

  exportMod.copyPluginDirectoryAtomic(fs, path, path.join(srcPlugins, 'quick-plugin-switcher'), path.join(dstPlugins, 'quick-plugin-switcher'), 'quick-plugin-switcher');
  assert.equal(fs.readFileSync(path.join(dstPlugins, 'quick-plugin-switcher', 'data.json'), 'utf8'), '{"saved":true}');
  assert.equal(fs.existsSync(path.join(dstPlugins, 'quick-plugin-switcher', 'community-catalog.json')), false);
  assert.equal(fs.existsSync(path.join(dstPlugins, 'quick-plugin-switcher', 'data-before-repair-999.json')), false);

  // Atomic rollback restores previous target folder if final rename fails.
  const originalContent = fs.readFileSync(path.join(dstPlugins, 'beta-upgrade', 'main.js'), 'utf8');
  let renameCount = 0;
  const failingFs = {
    ...fs,
    renameSync(oldPath: string, newPath: string) {
      renameCount++;
      if (renameCount === 2) throw new Error('simulated rename error');
      return fs.renameSync(oldPath, newPath);
    }
  };
  assert.throws(() =>
    exportMod.copyPluginDirectoryAtomic(failingFs, path, path.join(srcPlugins, 'beta-upgrade'), path.join(dstPlugins, 'beta-upgrade'), 'beta-upgrade')
  );
  assert.equal(fs.readFileSync(path.join(dstPlugins, 'beta-upgrade', 'main.js'), 'utf8'), originalContent);
  assert.equal(fs.readFileSync(communityPluginsFile, 'utf8'), '["existing-same"]');

  // Enabled-state calculation (respects saved state and QPS-managed delayed/platform plugins).
  assert.equal(exportMod.computeExportTargetEnabledState('p', { enabled: true, delayed: false, time: 0 }, false, false, true), true);
  assert.equal(exportMod.computeExportTargetEnabledState('p', { enabled: false, delayed: false, time: 0 }, false, true, true), false);
  assert.equal(exportMod.computeExportTargetEnabledState('delayed', { enabled: true, delayed: true, time: 5 }, false, false, true), false);
  assert.equal(exportMod.computeExportTargetEnabledState('delayed', { enabled: true, delayed: true, time: 5 }, false, false, false), true);
  assert.equal(exportMod.computeExportTargetEnabledState('plat', { enabled: true, delayed: false, time: 0 }, true, false, true), false);
  assert.equal(exportMod.computeExportTargetEnabledState('plat', { enabled: true, delayed: false, time: 0 }, true, false, false), true);
  assert.equal(exportMod.computeExportTargetEnabledState('quick-plugin-switcher', { enabled: true, delayed: false, time: 0 }, false, false, true), true);

  // Startup rules only apply when QPS itself is enabled in the target vault.
  assert.equal(exportMod.qpsRulesWillBeInTarget(true, new Set(['quick-plugin-switcher'])), true);
  assert.equal(exportMod.qpsRulesWillBeInTarget(true, new Set(['other-plugin'])), false);
  assert.equal(exportMod.qpsRulesWillBeInTarget(false, new Set(['quick-plugin-switcher'])), false);

  // syncTargetCommunityPlugins preserves untouched entries, applies enabled/disabled, creates file if absent, rejects malformed JSON.
  const syncCfgDir = path.join(exportRoot, 'sync-cfg');
  fs.mkdirSync(syncCfgDir, { recursive: true });
  exportMod.syncTargetCommunityPlugins(fs, path, syncCfgDir, new Map([['a', true], ['b', false]]));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(syncCfgDir, 'community-plugins.json'), 'utf8')), ['a']);
  fs.writeFileSync(path.join(syncCfgDir, 'community-plugins.json'), JSON.stringify(['keep-first', 'drop-me', 'keep-last']));
  exportMod.syncTargetCommunityPlugins(fs, path, syncCfgDir, new Map([['drop-me', false], ['add-unofficial', true], ['keep-first', true]]));
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(syncCfgDir, 'community-plugins.json'), 'utf8')),
    ['keep-first', 'keep-last', 'add-unofficial']
  );
  fs.writeFileSync(path.join(syncCfgDir, 'community-plugins.json'), '{"not":"an-array"}');
  assert.throws(() =>
    exportMod.syncTargetCommunityPlugins(fs, path, syncCfgDir, new Map([['a', true]]))
  );
  assert.equal(fs.readFileSync(path.join(syncCfgDir, 'community-plugins.json'), 'utf8'), '{"not":"an-array"}');

  // exportPluginsToOtherVault: QPS-only mode asks confirmation immediately when QPS already exists.
  const exportApp: any = {
    vault: { adapter: new FileSystemAdapter(srcVault), configDir: '.obsidian' },
    plugins: { manifests, enabledPlugins: new Set(['beta-upgrade', 'quick-plugin-switcher']) }
  };
  let exportCatalogLoaded = true;
  const exportPlugin: any = {
    isUnloading: () => false,
    trackModal: () => true,
    untrackModal: () => {},
    isPlatformDependent: () => false,
    ensureCatalog: async () => {
      exportPlugin.settings.plugins = exportCatalogLoaded ? ['alpha-newer-in-target', 'beta-upgrade'] : [];
    },
    settings: {
      plugins: [] as string[],
      installed: {
        'quick-plugin-switcher': { id: 'quick-plugin-switcher', enabled: true, delayed: false, time: 0 },
        'alpha-newer-in-target': { id: 'alpha-newer-in-target', enabled: false, delayed: false, time: 0 },
        'beta-upgrade': { id: 'beta-upgrade', enabled: true, delayed: false, time: 0 },
        'zeta-zip': { id: 'zeta-zip', enabled: true, delayed: false, time: 0 }
      }
    }
  };

  // Auto-detection of single .obsidian config folder skips any second OS Explorer dialog.
  assert.deepEqual(exportMod.findVaultConfigFolders(fs, path, dstVault), [
    path.join(dstVault, '.obsidian')
  ]);
  // Only-QPS is a shortcut: cancel opens nothing and writes nothing.
  // Put an older QPS in the target so the dialog has two versions to compare.
  writePlugin(dstPlugins, 'quick-plugin-switcher', '9.4.0', { 'data.json': '{"oldQps":true}' });
  exportConfirms.length = 0;
  openedExportModal = null;
  qpsDialogs = [];
  qpsDialogAnswer = null;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin, { onlyQps: true });
  assert.equal(exportDialogAnswers.length, 0);
  assert.equal(qpsDialogs.length, 1, 'the only-QPS dialog asks for the overwrite');
  assert.equal(qpsDialogs[0].includeData, true, 'the dialog pre-checks the data copy');
  assert.equal(qpsDialogs[0].dataAvailable, true, 'the source has a data.json to offer');
  assert.ok(
    qpsDialogs[0].message?.includes('already installed in "dst-vault"'),
    qpsDialogs[0].message
  );
  // Both versions are shown when QPS is already there: the target one first, the exported one second.
  assert.equal(
    qpsDialogs[0].message,
    'Quick Plugin Switcher is already installed in "dst-vault" (9.4.0 → 9.5.0).',
    'the overwrite message compares the two versions'
  );
  assert.equal(
    qpsDialogs[0].message?.includes('Continue?'),
    false,
    'the buttons already ask for the choice'
  );
  assert.equal(
    qpsDialogs[0].message?.includes('settings'),
    false,
    'data is described once, by the checkbox'
  );
  assert.equal(openedExportModal, null, 'the only-QPS shortcut never opens the plugin list');

  // Escape / outside click closes the dialog: it resolves to "cancel" instead of hanging.
  openedExportModal = null;
  qpsDialogs = [];
  qpsEscapeOnOpen = true;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin, { onlyQps: true });
  assert.equal(qpsDialogs.length, 1, 'the escape path still opens the dialog');
  assert.equal(openedExportModal, null, 'closing the dialog exports nothing');
  assert.equal(fs.existsSync(path.join(dstPlugins, 'quick-plugin-switcher', 'main.js')), true, 'no copy on escape');
  qpsEscapeOnOpen = false;

  // Confirm with data: the copy runs right away, without any modal.
  qpsDialogs = [];
  qpsDialogAnswer = true;
  targetVaultOpen = true;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin, { onlyQps: true });
  assert.equal(qpsDialogs.length, 1);
  assert.equal(openedExportModal, null, 'no plugin list after the only-QPS confirmation');
  assert.equal(
    qpsDialogs[0].message?.includes('The target vault is open'),
    false,
    'the warning is not glued to the question'
  );
  assert.ok(
    qpsDialogs[0].warning?.includes('The target vault is open'),
    'the open-target warning is its own paragraph'
  );
  assert.equal(
    fs.readFileSync(path.join(dstPlugins, 'quick-plugin-switcher', 'data.json'), 'utf8'),
    '{"saved":true}',
    'accepting the data copy replaces the target QPS data.json'
  );
  assert.ok(
    exportNotices.some((msg) => msg.startsWith('Exported 1 plugin')),
    'the only-QPS export reports itself in a notice'
  );

  // Confirm without data: the same shortcut keeps the target QPS settings.
  fs.writeFileSync(path.join(dstPlugins, 'quick-plugin-switcher', 'data.json'), '{"oldQps":true}');
  openedExportModal = null;
  qpsDialogs = [];
  qpsDialogAnswer = false;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin, { onlyQps: true });
  assert.equal(qpsDialogs.length, 1);
  assert.equal(openedExportModal, null);
  assert.equal(
    fs.readFileSync(path.join(dstPlugins, 'quick-plugin-switcher', 'data.json'), 'utf8'),
    '{"oldQps":true}',
    'declining the data copy keeps the target QPS data.json'
  );

  // QPS absent from the target: the same dialog asks about data, no overwrite wording.
  fs.rmSync(path.join(dstPlugins, 'quick-plugin-switcher'), { recursive: true, force: true });
  openedExportModal = null;
  qpsDialogs = [];
  qpsDialogAnswer = false;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin, { onlyQps: true });
  assert.equal(qpsDialogs.length, 1, 'a fresh install also asks about data');
  assert.equal(
    qpsDialogs[0].message,
    'Quick Plugin Switcher will be installed in "dst-vault" (9.5.0).',
    'a fresh install shows the exported version only'
  );
  assert.equal(openedExportModal, null);
  assert.equal(
    fs.existsSync(path.join(dstPlugins, 'quick-plugin-switcher', 'data.json')),
    false,
    'a fresh install without data ships no data.json'
  );
  assert.equal(fs.existsSync(path.join(dstPlugins, 'quick-plugin-switcher', 'main.js')), true);

  // Same version on both sides: the message says so instead of a pointless "9.5.0 → 9.5.0".
  fs.rmSync(path.join(dstPlugins, 'quick-plugin-switcher'), { recursive: true, force: true });
  writePlugin(dstPlugins, 'quick-plugin-switcher', '9.5.0', { 'data.json': '{"oldQps":true}' });
  qpsDialogs = [];
  qpsDialogAnswer = false;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin, { onlyQps: true });
  assert.equal(
    qpsDialogs[0].message,
    'Quick Plugin Switcher is already installed in "dst-vault" (9.5.0, same version).',
    're-exporting the same version is said plainly'
  );

  // No data.json in the source: the box is still offered in the dialog, but flagged unavailable.
  const srcQpsData = path.join(srcPlugins, 'quick-plugin-switcher', 'data.json');
  const parkedQpsData = `${srcQpsData}.parked`;
  fs.renameSync(srcQpsData, parkedQpsData);
  qpsDialogs = [];
  qpsDialogAnswer = true;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin, { onlyQps: true });
  assert.equal(qpsDialogs.length, 1, 'the box is still shown without a data.json');
  assert.equal(qpsDialogs[0].dataAvailable, false, 'the box cannot be ticked without a source data.json');
  assert.equal(qpsDialogs[0].includeData, false, 'nothing to copy, so nothing is pre-checked');
  assert.equal(
    fs.readFileSync(path.join(dstPlugins, 'quick-plugin-switcher', 'data.json'), 'utf8'),
    '{"oldQps":true}',
    'an unavailable data box never overwrites the target data.json'
  );
  fs.renameSync(parkedQpsData, srcQpsData);
  fs.rmSync(path.join(dstPlugins, 'quick-plugin-switcher'), { recursive: true, force: true });
  writePlugin(dstPlugins, 'quick-plugin-switcher', '9.4.0', { 'data.json': '{"oldQps":true}' });

  // Full export mode pre-selects nothing (QPS is already in the target here) and labels Official / Unofficial.
  fs.rmSync(path.join(dstPlugins, 'zeta-zip'), { recursive: true, force: true });
  exportConfirms.length = 0;
  openedExportModal = null;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin);
  assert.equal(exportConfirms.length, 0);
  assert.deepEqual([...openedExportModal.selectedIds], [], 'nothing is pre-selected');
  assert.equal(openedExportModal.syncEnabledState, true);
  // Data is per plugin now: only plugins whose source folder has a data.json start checked.
  assert.deepEqual([...openedExportModal.dataIds].sort(), [
    'beta-upgrade',
    'quick-plugin-switcher',
    'zeta-zip'
  ]);
  assert.deepEqual(
    openedExportModal.config.candidates
      .map((c: any) => [c.id, c.hasSourceData])
      .sort((left: any[], right: any[]) => left[0].localeCompare(right[0])),
    [
      ['alpha-newer-in-target', false],
      ['beta-upgrade', true],
      ['quick-plugin-switcher', true],
      ['zeta-zip', true]
    ]
  );
  // A folder without data.json is reported as such, and an unreadable file does not throw.
  assert.equal(exportMod.hasSourceDataFile(fs, path, path.join(srcPlugins, 'alpha-newer-in-target')), false);
  fs.writeFileSync(path.join(srcPlugins, 'alpha-newer-in-target', 'data.json'), '{}');
  assert.equal(exportMod.hasSourceDataFile(fs, path, path.join(srcPlugins, 'alpha-newer-in-target')), true);
  assert.equal(exportMod.hasSourceDataFile(fs, path, path.join(srcPlugins, 'does-not-exist')), false);

  // Render the modal: one Data box per plugin, outside the selection label.
  openedExportModal.onOpen();
  const dataBoxes: Map<string, any> = openedExportModal.dataRows;
  assert.deepEqual([...dataBoxes.keys()], [
    'quick-plugin-switcher',
    'alpha-newer-in-target',
    'beta-upgrade',
    'zeta-zip'
  ]);
  assert.equal(openedExportModal.contentEl.getByClass('qps-export-data').length, 4);
  // A plugin without data.json can never carry data, even once selected.
  assert.equal(dataBoxes.get('alpha-newer-in-target').input.disabled, true);
  assert.equal(dataBoxes.get('alpha-newer-in-target').wrapper.hasClass('qps-export-data-disabled'), true);
  // Nothing is pre-selected, so every Data box is inactive but keeps its default state.
  assert.equal(dataBoxes.get('zeta-zip').input.disabled, true);
  assert.equal(dataBoxes.get('zeta-zip').input.checked, true);
  assert.equal(dataBoxes.get('zeta-zip').wrapper.hasClass('qps-export-data-disabled'), true);
  assert.equal(openedExportModal.dataIds.has('zeta-zip'), true);
  assert.equal(dataBoxes.get('quick-plugin-switcher').input.disabled, true);
  assert.equal(dataBoxes.get('quick-plugin-switcher').input.checked, true);
  assert.equal(openedExportModal.countEl.getText(), '0 / 4 selected · 3 already installed');
  assert.equal(openedExportModal.exportButton.text, 'Export');
  assert.equal(openedExportModal.exportButton.disabled, true, 'Export stays disabled with no selection');

  // Master Data box: off/indeterminate/on, ignoring the plugins that have no data.json.
  const dataAll = openedExportModal.dataAllCheckbox;
  assert.ok(dataAll, 'the toolbar carries a master Data box');
  assert.equal(dataAll.disabled, false);
  assert.equal(dataAll.checked, true, 'every eligible plugin has data by default');
  assert.equal(dataAll.indeterminate, false);
  dataAll.checked = false;
  dataAll.fire('change');
  assert.deepEqual([...openedExportModal.dataIds], []);
  assert.equal(dataBoxes.get('zeta-zip').input.checked, false);
  assert.equal(dataAll.indeterminate, false);
  openedExportModal.dataIds.add('zeta-zip');
  openedExportModal.syncDataAllState();
  assert.equal(dataAll.indeterminate, true, 'a partial selection is indeterminate');
  dataAll.checked = true;
  dataAll.fire('change');
  assert.deepEqual(
    [...openedExportModal.dataIds].sort(),
    ['beta-upgrade', 'quick-plugin-switcher', 'zeta-zip'],
    'the master box never adds a plugin without data.json'
  );
  assert.equal(dataAll.checked, true);
  assert.equal(dataAll.indeterminate, false);

  // Selecting a row activates its Data box.
  openedExportModal.checkboxes.get('zeta-zip').checked = true;
  openedExportModal.checkboxes.get('zeta-zip').fire('change');
  assert.equal(dataBoxes.get('zeta-zip').input.disabled, false);
  assert.equal(dataBoxes.get('zeta-zip').wrapper.hasClass('qps-export-data-disabled'), false);
  assert.equal(openedExportModal.countEl.getText(), '1 / 4 selected · 3 already installed · data for 1');
  assert.equal(openedExportModal.exportButton.text, 'Export (1, data for 1)');

  // Unchecking Data must not unselect the plugin (the box lives outside the label).
  dataBoxes.get('zeta-zip').input.checked = false;
  dataBoxes.get('zeta-zip').input.fire('change');
  assert.equal(openedExportModal.dataIds.has('zeta-zip'), false);
  assert.equal(openedExportModal.selectedIds.has('zeta-zip'), true);
  assert.equal(openedExportModal.countEl.getText(), '1 / 4 selected · 3 already installed');
  assert.equal(openedExportModal.exportButton.text, 'Export (1)');

  // Deselecting keeps the Data choice, so re-selecting restores it.
  dataBoxes.get('zeta-zip').input.checked = true;
  dataBoxes.get('zeta-zip').input.fire('change');
  openedExportModal.checkboxes.get('zeta-zip').checked = false;
  openedExportModal.checkboxes.get('zeta-zip').fire('change');
  assert.equal(dataBoxes.get('zeta-zip').input.disabled, true);
  assert.equal(openedExportModal.dataIds.has('zeta-zip'), true);
  openedExportModal.checkboxes.get('zeta-zip').checked = true;
  openedExportModal.checkboxes.get('zeta-zip').fire('change');
  assert.equal(dataBoxes.get('zeta-zip').input.checked, true);

  // Confirm dialog counts replaced vs kept data on the selected existing plugins.
  exportConfirms.length = 0;
  confirmAnswer = false;
  openedExportModal.checkboxes.get('zeta-zip').checked = false;
  openedExportModal.checkboxes.get('zeta-zip').fire('change');
  // Two installed plugins selected: QPS keeps its data, beta-upgrade does not.
  openedExportModal.checkboxes.get('quick-plugin-switcher').checked = true;
  openedExportModal.checkboxes.get('quick-plugin-switcher').fire('change');
  openedExportModal.checkboxes.get('beta-upgrade').checked = true;
  openedExportModal.checkboxes.get('beta-upgrade').fire('change');
  dataBoxes.get('beta-upgrade').input.checked = false;
  dataBoxes.get('beta-upgrade').input.fire('change');
  assert.equal(
    openedExportModal.countEl.getText(),
    '2 / 4 selected · 3 already installed · data for 1'
  );
  openedExportModal.runExport();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(exportConfirms.length, 1);
  assert.ok(
    (exportConfirms[0] ?? '').includes(
      'Data will be replaced for 1 of them (1 will keep the target data.json).'
    ),
    exportConfirms[0]
  );
  // Both selections are dropped from the payload when the confirmation is declined.
  assert.equal(fs.existsSync(path.join(dstPlugins, 'beta-upgrade', 'data.json')), false);
  confirmAnswer = true;

  // copyPluginDirectoryAtomic with copyData: false copies ZIP subfolders/assets while keeping target data.json.
  fs.writeFileSync(path.join(dstPlugins, 'beta-upgrade', 'data.json'), '{"keepTarget":true}');
  fs.writeFileSync(path.join(srcPlugins, 'beta-upgrade', 'data.json'), '{"fromSource":true}');
  fs.mkdirSync(path.join(srcPlugins, 'beta-upgrade', 'assets'), { recursive: true });
  fs.writeFileSync(path.join(srcPlugins, 'beta-upgrade', 'assets', 'extra.json'), '{"asset":1}');
  exportMod.copyPluginDirectoryAtomic(
    fs,
    path,
    path.join(srcPlugins, 'beta-upgrade'),
    path.join(dstPlugins, 'beta-upgrade'),
    'beta-upgrade',
    { copyData: false }
  );
  assert.equal(fs.readFileSync(path.join(dstPlugins, 'beta-upgrade', 'data.json'), 'utf8'), '{"keepTarget":true}');
  assert.equal(fs.readFileSync(path.join(dstPlugins, 'beta-upgrade', 'assets', 'extra.json'), 'utf8'), '{"asset":1}');
  assert.deepEqual(
    openedExportModal.config.candidates.map((c: any) => [c.id, c.origin]),
    [
      ['quick-plugin-switcher', 'unofficial'],
      ['alpha-newer-in-target', 'official'],
      ['beta-upgrade', 'official'],
      ['zeta-zip', 'unofficial']
    ]
  );

  // QPS exported in the same run into a vault without QPS: the delayed plugin must stay out of
  // community-plugins.json, because the sync below enables QPS in the target right after.
  fs.writeFileSync(communityPluginsFile, '["existing-same"]');
  fs.rmSync(path.join(dstPlugins, 'quick-plugin-switcher'), { recursive: true, force: true });
  exportPlugin.settings.installed['beta-upgrade'] = { id: 'beta-upgrade', enabled: true, delayed: true, time: 30 };
  openedExportModal = null;
  exportConfirms.length = 0;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin);
  openedExportModal.selectedIds.add('quick-plugin-switcher');
  openedExportModal.selectedIds.add('beta-upgrade');
  openedExportModal.dataIds.add('quick-plugin-switcher');
  closes.length = 0;
  await openedExportModal.runExport();
  assert.equal(closes.length, 1, 'a successful export closes the modal');
  // A throw after the copy must not swallow the outcome: files are copied, the notice fires,
  // and the modal still closes.
  closes.length = 0;
  const noticesBefore = exportNotices.length;
  // An unreadable settings entry used to throw outside any guard.
  const originalIsPlatformDependent = exportPlugin.isPlatformDependent;
  exportPlugin.isPlatformDependent = () => {
    throw new Error('simulated platform policy failure');
  };
  fs.writeFileSync(communityPluginsFile, '["existing-same"]');
  fs.rmSync(path.join(dstPlugins, 'zeta-zip'), { recursive: true, force: true });
  fs.rmSync(path.join(dstPlugins, 'quick-plugin-switcher'), { recursive: true, force: true });
  openedExportModal = null;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin);
  // Nothing is pre-selected any more, so pick QPS explicitly.
  openedExportModal.selectedIds.add('quick-plugin-switcher');
  await openedExportModal.runExport();
  exportPlugin.isPlatformDependent = originalIsPlatformDependent;
  assert.equal(closes.length, 1, 'the modal closes even when the state sync fails');
  assert.ok(
    exportNotices.length > noticesBefore && exportNotices.some((m) => m.startsWith('Exported')),
    'the export notice is still reported'
  );
  assert.equal(
    fs.existsSync(path.join(dstPlugins, 'quick-plugin-switcher', 'main.js')),
    true,
    'the files are there'
  );
  // The state sync still ran: a failing platform lookup does not block it.
  assert.equal(
    JSON.parse(fs.readFileSync(communityPluginsFile, 'utf8')).includes('quick-plugin-switcher'),
    true,
    'the enabled state is still synced'
  );
  fs.rmSync(path.join(dstPlugins, 'quick-plugin-switcher'), { recursive: true, force: true });
  writePlugin(dstPlugins, 'quick-plugin-switcher', '9.4.0', { 'data.json': '{"oldQps":true}' });
  // Restore the "not installed yet" state the next scenario relies on.
  fs.rmSync(path.join(dstPlugins, 'zeta-zip'), { recursive: true, force: true });

  // QPS installed but disabled in the target: startup rules stay untouched by QPS
  // (the delayed plugin is exported as a plain enabled entry instead of being removed).
  fs.writeFileSync(communityPluginsFile, '["existing-same"]');
  exportPlugin.settings.installed['beta-upgrade'] = { id: 'beta-upgrade', enabled: true, delayed: true, time: 30 };
  openedExportModal = null;
  exportConfirms.length = 0;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin);
  assert.deepEqual([...openedExportModal.selectedIds], []);
  openedExportModal.selectedIds.add('zeta-zip');
  openedExportModal.selectedIds.add('beta-upgrade');
  await openedExportModal.runExport();
  assert.deepEqual(JSON.parse(fs.readFileSync(communityPluginsFile, 'utf8')), [
    'existing-same',
    'beta-upgrade',
    'zeta-zip'
  ]);
  // Once QPS is enabled there, the same export leaves the delayed plugin to QPS.
  fs.writeFileSync(communityPluginsFile, '["existing-same","quick-plugin-switcher"]');
  openedExportModal = null;
  exportConfirms.length = 0;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin);
  openedExportModal.selectedIds.add('beta-upgrade');
  openedExportModal.selectedIds.add('zeta-zip');
  await openedExportModal.runExport();
  assert.deepEqual(JSON.parse(fs.readFileSync(communityPluginsFile, 'utf8')), [
    'existing-same',
    'quick-plugin-switcher',
    'zeta-zip'
  ]);

  // Offline / unloaded catalog keeps origin neutral ('unknown') without blocking export.
  exportCatalogLoaded = false;
  openedExportModal = null;
  exportDialogAnswers = [[dstVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin);
  assert.equal(openedExportModal.config.candidates.every((c: any) => c.origin === 'unknown'), true);
  exportCatalogLoaded = true;

  // Multiple config folders (.obsidian + .obsidian-mobile) open Obsidian SuggestModal (no OS dialog).
  const altConfig = path.join(dstVault, '.obsidian-mobile');
  fs.mkdirSync(path.join(altConfig, 'plugins'), { recursive: true });
  fs.mkdirSync(path.join(dstVault, '.git'), { recursive: true });
  fs.mkdirSync(path.join(dstVault, '.random-empty'), { recursive: true });
  assert.deepEqual(exportMod.findVaultConfigFolders(fs, path, dstVault), [
    path.join(dstVault, '.obsidian'),
    altConfig
  ]);
  openedConfigChooser = null;
  openedExportModal = null;
  exportDialogAnswers = [[dstVault]];
  const multiPending = exportMod.exportPluginsToOtherVault(exportApp, exportPlugin);
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(openedConfigChooser !== null);
  assert.deepEqual(
    openedConfigChooser.getSuggestions('').map((s: any) => s.label),
    ['.obsidian', '.obsidian-mobile', 'Choose another folder…']
  );
  openedConfigChooser.onChooseSuggestion({ path: altConfig, label: '.obsidian-mobile' });
  await multiPending;
  assert.equal(openedExportModal.config.targetConfigName, '.obsidian-mobile');
  fs.rmSync(altConfig, { recursive: true, force: true });

  // Mobile and current-vault guards.
  exportNotices.length = 0;
  openedExportModal = null;
  exportDialogAnswers = [[srcVault]];
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin);
  assert.equal(openedExportModal, null);
  assert.ok(exportNotices.some((msg) => msg.includes('current vault')));

  exportPlatform.isDesktop = false;
  exportNotices.length = 0;
  await exportMod.exportPluginsToOtherVault(exportApp, exportPlugin);
  assert.ok(exportNotices.some((msg) => msg.includes('only available in desktop')));
  console.log('PASS vault export rules, version comparison, atomic copy/rollback, QPS overwrite prompt, defaults and guards.');
} finally {
  fs.rmSync(exportRoot, { recursive: true, force: true });
}
