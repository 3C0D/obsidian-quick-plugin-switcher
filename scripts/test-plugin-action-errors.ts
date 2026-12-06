import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { isPluginPlatformMismatch } from '../src/platform_policy.ts';

const notices: string[] = [];
const warnings: unknown[][] = [];
class Notice {
  constructor(message: string, _timeout?: number) {
    notices.push(message);
  }
}
function functions(path: string, names: string[]): string {
  const file = ts.createSourceFile(
    path,
    fs.readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  return file.statements
    .filter((node) => ts.isFunctionDeclaration(node) && names.includes(node.name!.text))
    .map((node) => node.getText(file))
    .join('\n');
}
function evaluate(source: string, bindings: Record<string, unknown>): any {
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const exports = {};
  new Function('exports', ...Object.keys(bindings), output)(
    exports,
    ...Object.values(bindings)
  );
  return exports;
}
const commands = evaluate(
  functions('src/plugin_commands.ts', [
    'getPluginCommandId',
    'getPluginCommandName',
    'addCommandToPlugin',
    'removeCommandFromPlugin'
  ]),
  {
    Notice,
    Platform: { isMobile: false },
    isPluginPlatformMismatch,
    console: { warn: (...args: unknown[]) => warnings.push(args) },
    getEffectivePluginEnabled: (_plugin: unknown, item: { enabled: boolean }) => item.enabled,
    temporarySwitchNotice: (item: { name: string; enabled: boolean }, runtimeEnabled: boolean, desiredEnabled: boolean) =>
      runtimeEnabled === item.enabled
        ? `${item.name}: saved state restored (${runtimeEnabled ? 'enabled' : 'disabled'}).`
        : `${item.name} temporarily ${desiredEnabled ? 'enabled' : 'disabled'}; ` +
          `${item.enabled ? 'enabled' : 'disabled'} at next startup.`,
    applyTemporarySwitch: async (
      app: { plugins: { enablePlugin(id: string): Promise<void>; disablePlugin(id: string): Promise<void>; getPlugin(id: string): unknown } },
      _plugin: unknown,
      item: { id: string; name: string },
      desiredEnabled: boolean
    ) => {
      let failed = false;
      try {
        if (desiredEnabled) await app.plugins.enablePlugin(item.id);
        else await app.plugins.disablePlugin(item.id);
      } catch (error: unknown) {
        failed = true;
        console.warn(`Quick Plugin Switcher could not temporarily ${desiredEnabled ? 'enable' : 'disable'} ${item.id}:`, error);
        new Notice(`Could not temporarily ${desiredEnabled ? 'enable' : 'disable'} ${item.name}.`, 4000);
        return { attempted: true, runtimeEnabled: app.plugins.getPlugin(item.id) !== null, failed };
      }
      return { attempted: true, runtimeEnabled: app.plugins.getPlugin(item.id) !== null, failed };
    }
  }
);
let passed = 0;
for (const initiallyLoaded of [false, true])
  for (const outcome of ['success', 'reject', 'no-change']) {
    notices.length = 0;
    let loaded = initiallyLoaded;
    let complete!: () => void;
    let calls = 0;
    const operation = async (): Promise<void> => {
      calls++;
      await new Promise<void>((resolve) => {
        complete = resolve;
      });
      if (outcome === 'reject') throw new Error('simulated runtime error');
      if (outcome === 'success') loaded = !initiallyLoaded;
    };
    let command: any;
    const item = { id: 'p', name: 'P', commandified: true, enabled: initiallyLoaded };
    const plugin = {
      app: {
        plugins: {
          getPlugin: () => (loaded ? {} : null),
          enablePlugin: operation,
          disablePlugin: operation
        }
      },
      settings: { installed: { p: item } },
      addCommand: (value: unknown) => {
        command = value;
      }
    };
    await commands.addCommandToPlugin(plugin, item);
    let resolved = false;
    const pending = command.callback().then(() => {
      resolved = true;
    });
    await Promise.resolve();
    assert.equal(resolved, false);
    assert.deepEqual(notices, []);
    await command.callback();
    assert.equal(calls, 1); // Repeated invocation while pending is ignored.
    complete();
    await pending;
    const expectedNotice =
      outcome === 'success'
        ? `P temporarily ${!initiallyLoaded ? 'enabled' : 'disabled'}; ${initiallyLoaded ? 'enabled' : 'disabled'} at next startup.`
        : outcome === 'reject'
          ? `Could not temporarily ${!initiallyLoaded ? 'enable' : 'disable'} P.`
          : `Could not ${!initiallyLoaded ? 'enable' : 'disable'} P. See console for details.`;
    assert.deepEqual(notices, [expectedNotice]);
    assert.equal(item.enabled, initiallyLoaded); // Runtime-only semantics unchanged.
    passed++;
  }
let refreshes = 0;
let failManifest = false;
let failInstall = false;
let installationCalls: string[] = [];
const group = evaluate(functions('src/groups.ts', ['installAllPluginsInGroup']), {
  Notice,
  isInstalled: (_app: unknown, id: string) => id === 'existing',
  SELF_PLUGIN_ID: 'quick-plugin-switcher',
  getManifestResult: async (_modal: unknown, id: string) => {
    if (id === 'a' && failManifest) throw new Error('manifest transport failed');
    return { kind: 'success', data: { id } };
  },
  formatManifestFetchFailure: () => 'manifest unavailable',
  installPluginFromRepository: async (
    _modal: unknown,
    _repo: unknown,
    manifest: { id: string }
  ) => {
    installationCalls.push(manifest.id);
    if (failInstall && manifest.id === 'a') throw new Error('install failed');
    return true;
  },
  reOpenModal: async () => {
    refreshes++;
  },
  console: { warn: (...args: unknown[]) => warnings.push(args) }
});
for (const scenario of [
  'activation-reject',
  'activation-no-change',
  'install-reject',
  'manifest-reject',
  'install-only',
  'success'
]) {
  notices.length = 0;
  installationCalls = [];
  refreshes = 0;
  failManifest = scenario === 'manifest-reject';
  failInstall = scenario === 'install-reject';
  const loaded = new Set<string>();
  const activationCalls: string[] = [];
  const modal = {
    plugin: {
      settings: {
        commPlugins: Object.fromEntries(
          ['a', 'b', 'existing'].map((id) => [
            id,
            { id, name: id.toUpperCase(), repo: `owner/${id}` }
          ])
        )
      }
    },
    app: {
      plugins: {
        enablePluginAndSave: async (id: string) => {
          activationCalls.push(id);
          if (id === 'a' && scenario === 'activation-reject')
            throw new Error('activation failed');
          if (id !== 'a' || scenario !== 'activation-no-change') loaded.add(id);
        },
        getPlugin: (id: string) => (loaded.has(id) ? {} : undefined)
      }
    }
  };
  await group.installAllPluginsInGroup(
    modal,
    ['existing', 'quick-plugin-switcher', 'a', 'b'],
    scenario !== 'install-only'
  );
  assert.equal(installationCalls.includes('quick-plugin-switcher'), false);
  assert.ok(installationCalls.includes('b'));
  assert.equal(refreshes, 1);
  assert.equal(notices.length, 1);
  if (scenario.startsWith('activation-')) {
    assert.deepEqual(activationCalls, ['a', 'b']);
    assert.ok(notices[0].includes('Installed 2 plugin(s); enabled 1.'));
    assert.ok(notices[0].includes('Installed but could not enable: A.'));
  } else if (scenario.endsWith('reject')) {
    assert.ok(notices[0].includes('Installation failed: A.'));
    assert.deepEqual(activationCalls, ['b']);
  } else if (scenario === 'install-only') {
    assert.deepEqual(activationCalls, []);
    assert.equal(notices[0], 'Installed 2 plugin(s).');
  } else assert.equal(notices[0], 'Installed 2 plugin(s); enabled 2.');
  passed++;
}

// Official batch updates run strictly sequentially, keep QPS last, read fresh items,
// isolate unexpected rejections, skip cancelled items, and stop when unloading.
{
  const orderUpdatesWithSelfLast = <T extends { id: string }>(items: T[]): T[] => [
    ...items.filter((item) => item.id !== 'quick-plugin-switcher'),
    ...items.filter((item) => item.id === 'quick-plugin-switcher')
  ];
  const errors: unknown[][] = [];
  const updateEvents: string[] = [];
  let inFlight = 0;
  let maxConcurrent = 0;
  let unloading = false;
  let installed: Record<string, { id: string; toUpdate: boolean; rev: number }> = {};

  const officialUpdates = evaluate(
    `${functions('src/plugin_updates.ts', ['applyOfficialPluginUpdates'])}\nexport { applyOfficialPluginUpdates };`,
    {
      orderUpdatesWithSelfLast,
      getPendingPluginUpdates: () => Object.values(installed).filter((i) => i.toUpdate),
      updatePlugin: async (
        _modal: unknown,
        item: { id: string; toUpdate: boolean; rev: number }
      ) => {
        inFlight++;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        updateEvents.push(`start:${item.id}@${item.rev}`);
        await Promise.resolve();
        if (item.id === 'a') {
          // Simulate installedUpdate() replacing item objects and user cancelling 'cancelled'.
          installed.b = { id: 'b', toUpdate: true, rev: 2 };
          installed.cancelled.toUpdate = false;
        }
        if (item.id === 'b') {
          inFlight--;
          updateEvents.push(`throw:${item.id}`);
          throw new Error('simulated official update failure');
        }
        item.toUpdate = false;
        inFlight--;
        updateEvents.push(`end:${item.id}`);
      },
      console: { error: (...args: unknown[]) => errors.push(args) }
    }
  );

  installed = {
    'quick-plugin-switcher': { id: 'quick-plugin-switcher', toUpdate: true, rev: 1 },
    a: { id: 'a', toUpdate: true, rev: 1 },
    cancelled: { id: 'cancelled', toUpdate: true, rev: 1 },
    b: { id: 'b', toUpdate: true, rev: 1 },
    c: { id: 'c', toUpdate: true, rev: 1 }
  };
  const modal = {
    plugin: {
      isUnloading: () => unloading,
      settings: { installed, commPlugins: {} }
    }
  };

  await officialUpdates.applyOfficialPluginUpdates(modal);
  assert.equal(maxConcurrent, 1);
  assert.deepEqual(updateEvents, [
    'start:a@1',
    'end:a',
    'start:b@2',
    'throw:b',
    'start:c@1',
    'end:c',
    'start:quick-plugin-switcher@1',
    'end:quick-plugin-switcher'
  ]);
  assert.equal(errors.length, 1);
  passed++;

  // Stops immediately when plugin starts unloading mid-batch.
  updateEvents.length = 0;
  errors.length = 0;
  maxConcurrent = 0;
  unloading = false;
  installed = {
    first: { id: 'first', toUpdate: true, rev: 1 },
    second: { id: 'second', toUpdate: true, rev: 1 }
  };
  const unloadingModal = {
    plugin: {
      isUnloading: () => unloading,
      settings: { installed, commPlugins: {} }
    }
  };
  const stopUpdates = evaluate(
    `${functions('src/plugin_updates.ts', ['applyOfficialPluginUpdates'])}\nexport { applyOfficialPluginUpdates };`,
    {
      orderUpdatesWithSelfLast,
      getPendingPluginUpdates: () => Object.values(installed).filter((i) => i.toUpdate),
      updatePlugin: async (_modal: unknown, item: { id: string }) => {
        updateEvents.push(item.id);
        unloading = true;
      },
      console: { error: (...args: unknown[]) => errors.push(args) }
    }
  );
  await stopUpdates.applyOfficialPluginUpdates(unloadingModal);
  assert.deepEqual(updateEvents, ['first']);
  assert.equal(errors.length, 0);
  passed++;
}

console.log(
  `${passed} plugin action error-isolation and truthful-notice scenarios passed.`
);
