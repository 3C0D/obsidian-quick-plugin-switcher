import * as batches from '../src/plugin_batch.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
import {
  isPluginPlatformMismatch,
  isPluginPlatformDependent
} from '../src/platform_policy.ts';
import { TargetPlatform } from '../src/types/variables.ts';
const { around } = createRequire(import.meta.url)('monkey-around');
const policy = { isPluginPlatformMismatch, isPluginPlatformDependent };
const Platform = { isMobile: false, isDesktop: true };
const noop = async (): Promise<void> => {};
function evaluate(
  text: string,
  requireMock: (id: string) => any,
  bindings: Record<string, unknown> = {}
): any {
  const output = ts.transpileModule(text, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const exports = {};
  new Function('exports', 'require', ...Object.keys(bindings), output)(
    exports,
    requireMock,
    ...Object.values(bindings)
  );
  return exports;
}
const utils = evaluate(fs.readFileSync('src/modal_utils.ts', 'utf8'), (id) => {
  if (id === './types/variables.ts') return { TargetPlatform };
  if (id === './plugin_batch.ts') return batches;
  if (id === './utils.ts')
    return { isEnabled: (modal: any, _id: string) => !!modal.app.plugins.getPlugin() };
  if (id === './platform_policy.ts') return policy;
  if (id === 'obsidian') return { Platform };
  if (id === './temporary_switch.ts') return { clearTemporarySwitchState() {} };
  return {};
});
const main = ts.createSourceFile(
  'main.ts',
  fs.readFileSync('src/main.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const cls = main.statements.find(ts.isClassDeclaration)!;
const names = [
  'wrapDisableEnablePluginAndSave',
  'enablePluginNow',
  'isPlatformMismatch',
  'isPlatformDependent',
  'syncEnabled',
  'measureStartupStep',
  'handleDelayedPlugins',
  'updateInstalledPlugins',
  'installedUpdate'
];
const methods = names
  .map((name) =>
    cls.members.find((member) => member.name?.getText(main) === name)!.getText(main)
  )
  .join('\n');
const { Subject } = evaluate(
  `class Subject { ${methods} }; exports.Subject = Subject;`,
  () => ({}),
  {
    ...policy,
    Platform,
    TargetPlatform,
    around,
    clearTemporarySwitchState() {},
    getTemporarySwitchState() {},
    isEnabled: (owner: any, id: string) => !!owner.app.plugins.getPlugin(id),
    addCommandToPlugin: noop,
    Notice: class {}
  }
);
let passed = 0;
for (const mobile of [false, true]) {
  Platform.isMobile = mobile;
  Platform.isDesktop = !mobile;
  for (const native of [false, true])
    for (const target of [
      undefined,
      TargetPlatform.Both,
      TargetPlatform.Desktop,
      TargetPlatform.Mobile
    ])
      for (const enabled of [false, true]) {
        const item: any = { id: 'p', name: 'P', target, isDesktopOnly: native, enabled };
        const mismatch = native
          ? mobile
          : mobile
            ? target === TargetPlatform.Desktop
            : target === TargetPlatform.Mobile;
        assert.equal(isPluginPlatformMismatch(item, mobile), mismatch);
        const subject = new Subject();
        subject.settings = { installed: { p: item } };
        subject.saveSettings = noop;
        subject.immediatePluginEnables = new Set();
        subject.cancelDelayedPluginEnable = () => {};
        let loaded = false;
        let savedNative = 0;
        subject.app = {
          plugins: {
            getPlugin: () => (loaded ? {} : undefined),
            enablePlugin: async () => {
              loaded = true;
            },
            disablePlugin: async () => {
              loaded = false;
            },
            enablePluginAndSave: async () => {
              savedNative++;
              loaded = true;
            },
            disablePluginAndSave: async () => {
              savedNative++;
              loaded = false;
            }
          }
        };
        subject.scheduleTimeout = () => {
          throw new Error('No delay expected');
        };
        const wrappers = subject.wrapDisableEnablePluginAndSave();
        try {
          await subject.handleDelayedPlugins();
          if (mismatch) assert.equal(loaded, false);
          if (enabled && isPluginPlatformDependent(item) && !mismatch)
            assert.equal(loaded, true);
          assert.equal(item.enabled, enabled);
          await subject.syncEnabled();
          if (isPluginPlatformDependent(item)) assert.equal(item.enabled, enabled);
          item.enabled = enabled;
          const modal = { plugin: subject, app: subject.app };
          if (mismatch) {
            loaded = false;
            await utils.runPluginBatchForModal(modal, ['p'], false);
            assert.equal(item.enabled, enabled);
            await utils.runPluginBatchForModal(modal, ['p'], true);
            assert.equal(item.enabled, enabled);
            assert.equal(loaded, false);
          }
          loaded = false;
          await utils.conditionalEnable(modal, 'p');
          assert.equal(loaded, !mismatch);
          if (mismatch) assert.equal(item.enabled, enabled);
          item.enabled = enabled;
          if (!native) {
            for (const next of [
              TargetPlatform.Both,
              TargetPlatform.Mobile,
              TargetPlatform.Desktop
            ]) {
              const beforeSave = savedNative;
              await utils.setPluginTarget(modal, item, next);
              assert.equal(item.enabled, enabled);
              assert.equal(loaded, enabled && !isPluginPlatformMismatch(item, mobile));
              assert.equal(savedNative, beforeSave + (next === TargetPlatform.Both ? 1 : 0));
            }
          } else {
            const before = item.target;
            await utils.setPluginTarget(modal, item, TargetPlatform.Mobile);
            assert.equal(item.target, before);
          }
          if (!isPluginPlatformMismatch(item, Platform.isMobile)) {
            item.delayed = true;
            item.time = 5;
            item.enabled = false;
            loaded = false;
            const beforeImmediateEnable = savedNative;
            await utils.runPluginBatchForModal(modal, ['p'], true);
            assert.equal(loaded, true, 'Immediate restore must not wait for a startup delay');
            assert.equal(item.enabled, true);
            assert.equal(
              savedNative,
              beforeImmediateEnable + 1,
              'Immediate restore must use the native saved enable operation'
            );
          }
          passed++;
        } finally {
          wrappers.wrapper1();
          wrappers.wrapper2();
        }
      }
}
console.log(
  `${passed} platform matrix scenarios passed (including target transitions and real wrappers).`
);

Platform.isMobile = true;
Platform.isDesktop = false;
for (const [previous, current] of [[true, undefined], [true, true], [undefined, true]] as const) {
  const subject = new Subject();
  const groupInfo = { hidden: true, groupIndices: [2], groupWasEnabled: false };
  const authorUrl = current ? 'https://example.com/new' : undefined;
  subject.settings = { installed: { p: { enabled: true, isDesktopOnly: previous, groupInfo, authorUrl: 'https://example.com/old' } } };
  subject.getLength = () => {};
  subject.saveSettings = noop;
  let disabled = 0;
  subject.app = { plugins: {
    manifests: { p: current === undefined ? { id: 'p' } : { id: 'p', isDesktopOnly: current, authorUrl } },
    getPlugin: () => ({}),
    disablePlugin: async () => { disabled++; }
  } };
  await subject.installedUpdate();
  assert.equal(disabled, current ? 1 : 0, 'Mobile reconciliation must use the current manifest');
  assert.equal(subject.settings.installed.p.isDesktopOnly, current);
  assert.equal(Object.hasOwn(subject.settings.installed.p, 'isDesktopOnly'), current !== undefined);
  assert.equal(subject.settings.installed.p.authorUrl, authorUrl);
  assert.equal(Object.hasOwn(subject.settings.installed.p, 'authorUrl'), authorUrl !== undefined);
  assert.deepEqual(subject.settings.installed.p.groupInfo, groupInfo);
}
