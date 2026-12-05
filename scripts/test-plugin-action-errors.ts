import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { isPluginPlatformMismatch } from '../src/platform_policy.ts';

const notices: string[] = [];
const warnings: unknown[][] = [];
class Notice {
  constructor(message: string) {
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
    'addCommandToPlugin'
  ]),
  {
    Notice,
    Platform: { isMobile: false },
    isPluginPlatformMismatch,
    console: { warn: (...args: unknown[]) => warnings.push(args) }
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
    assert.deepEqual(notices, [
      outcome === 'success'
        ? `P ${initiallyLoaded ? 'disabled' : 'enabled'}`
        : `Could not ${initiallyLoaded ? 'disable' : 'enable'} P. See console for details.`
    ]);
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
console.log(
  `${passed} plugin action error-isolation and truthful-notice scenarios passed.`
);
