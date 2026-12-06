import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { TargetPlatform } from '../src/types/variables.ts';

// Exercise the actual startup methods without starting Obsidian or loading plugins.
const source = ts.createSourceFile(
  'main.ts',
  fs.readFileSync('src/main.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const importsNoticeFromObsidian = source.statements.some(
  (stmt) =>
    ts.isImportDeclaration(stmt) &&
    ts.isStringLiteral(stmt.moduleSpecifier) &&
    stmt.moduleSpecifier.text === 'obsidian' &&
    !stmt.importClause?.isTypeOnly &&
    stmt.importClause?.namedBindings !== undefined &&
    ts.isNamedImports(stmt.importClause.namedBindings) &&
    stmt.importClause.namedBindings.elements.some(
      (el) => !el.isTypeOnly && el.name.text === 'Notice'
    )
);
assert.equal(
  importsNoticeFromObsidian,
  true,
  'src/main.ts must import Notice from obsidian instead of relying on an implicit global'
);
const cls = source.statements.find(ts.isClassDeclaration)!;
const methods = ['handleDelayedPlugins', 'initializePlugin', 'measureStartupStep', 'syncEnabled', 'updateInstalledPlugins']
  .map((name) =>
    cls.members.find((member) => member.name?.getText(source) === name)!.getText(source)
  )
  .join('\n');
const notices: string[] = [];
const errors: unknown[][] = [];
const output = ts.transpileModule(
  `class Subject { ${methods} }; exports.Subject = Subject;`,
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
).outputText;
const exports: any = {};
let failCommand = false;
new Function('exports', 'addCommandToPlugin', 'Notice', 'console', 'getTemporarySwitchState', 'isEnabled', 'TargetPlatform', 'clearTemporarySwitchState', 'removeCommandFromPlugin', output)(
  exports,
  async (_subject: unknown, item: any) => {
    if (failCommand && item.id === 'a') throw new Error('command failure');
  },
  class {
    constructor(message: string) {
      notices.push(message);
    }
  },
  { error: (...args: unknown[]) => errors.push(args) },
  () => undefined,
  (owner: any, id: string) => !!owner.app.plugins.getPlugin(id),
  TargetPlatform,
  () => {},
  async () => {}
);
function harness(mode = 'delayed'): any {
  notices.length = 0;
  errors.length = 0;
  failCommand = false;
  const subject = new exports.Subject();
  subject.settings = {
    installed: Object.fromEntries(
      ['a', 'b'].map((id) => [
        id,
        {
          id,
          name: id.toUpperCase(),
          enabled: true,
          delayed: mode === 'delayed',
          time: id === 'a' ? 1 : 2,
          toUpdate: true
        }
      ])
    )
  };
  subject.isPlatformDependent = () => mode !== 'delayed';
  subject.isPlatformMismatch = () => mode === 'mismatch';
  subject.tasks = [];
  subject.disabled = [];
  subject.enabled = [];
  subject.scheduleTimeout = (callback: () => Promise<void>, delay: number, id: string) =>
    subject.tasks.push({ callback, delay, id });
  subject.app = {
    plugins: {
      getPlugin: () => undefined,
      disablePlugin: async (id: string) => {
        subject.disabled.push(id);
        if (id === 'a') throw new Error('disable failure');
      },
      enablePlugin: async (id: string) => {
        subject.enabled.push(id);
        if (id === 'a') throw new Error('enable failure');
      }
    }
  };
  return subject;
}
let passed = 0;
for (const mode of ['delayed', 'mismatch', 'immediate', 'command']) {
  const h = harness(mode);
  if (mode === 'delayed') h.app.plugins.getPlugin = () => ({});
  if (mode === 'command') {
    failCommand = true;
    h.settings.installed.a.commandified = true;
  }
  await h.handleDelayedPlugins();
  assert.equal(errors.length, 1);
  assert.equal(notices.length, 1);
  assert.ok(notices[0].includes('A'));
  assert.equal(h.settings.installed.a.toUpdate, false);
  assert.equal(h.settings.installed.b.toUpdate, false);
  assert.equal(h.settings.installed.a.enabled, true);
  if (mode === 'delayed')
    assert.deepEqual(
      h.tasks.map((t: any) => [t.id, t.delay]),
      [['b', 2000]]
    );
  else if (mode === 'mismatch') assert.deepEqual(h.disabled, ['a', 'b']);
  else assert.ok(h.enabled.includes('b'));
  passed++;
}
{
  const h = harness();
  await h.handleDelayedPlugins();
  assert.equal(notices.length, 0);
  assert.deepEqual(
    h.tasks.map((t: any) => [t.id, t.delay]),
    [
      ['a', 1000],
      ['b', 2000]
    ]
  );
  await h.tasks[0].callback();
  await h.tasks[1].callback();
  assert.deepEqual(h.enabled, ['a', 'b']);
  assert.equal(notices.length, 1);
  assert.equal(errors.length, 1);
  passed++;
}
for (const reason of ['disabled', 'mismatch', 'loaded']) {
  const h = harness();
  await h.handleDelayedPlugins();
  if (reason === 'disabled') h.settings.installed.a.enabled = false;
  if (reason === 'mismatch') h.isPlatformMismatch = () => true;
  if (reason === 'loaded') h.app.plugins.getPlugin = () => ({});
  await h.tasks[0].callback();
  assert.deepEqual(h.enabled, []);
  passed++;
}
{
  const h = harness();
  h.unloading = true;
  await h.handleDelayedPlugins();
  assert.equal(h.tasks.length, 0);
  assert.equal(notices.length, 0);
  passed++;
}
{
  const h = harness('immediate');
  let warmed = false;
  h.manifest = { version: 'test' };
  h.updateInstalledPlugins = h.setupPluginWrappers = h.syncEnabled = async () => {};
  h.scheduleCatalogWarmup = () => {
    warmed = true;
  };
  await h.initializePlugin();
  assert.equal(warmed, true);
  assert.deepEqual(h.enabled, ['a', 'b']);
  passed++;
}
console.log(`${passed} startup regression scenarios passed.`);


{
  const subject = new exports.Subject();
  const order: string[] = [];
  assert.equal(await subject.measureStartupStep('disabled', async () => { order.push('disabled'); return 7; }), 7);
  assert.equal(subject.startupTimings, undefined);
  subject.startupTimings = [];
  assert.equal(await subject.measureStartupStep('enabled', async () => { order.push('enabled'); return 9; }), 9);
  const failure = new Error('expected timing failure');
  await assert.rejects(subject.measureStartupStep('failed', async () => { throw failure; }), error => error === failure);
  assert.deepEqual(subject.startupTimings.map((row: any) => row.step), ['enabled', 'failed']);
  assert.ok(subject.startupTimings.every((row: any) => Number.isFinite(row.milliseconds) && row.milliseconds >= 0));
  assert.deepEqual(order, ['disabled', 'enabled']);
}
console.log('PASS opt-in startup timing preserves values, errors and execution with no disabled collection.');


for (const mode of ['unchanged', 'version', 'removed', 'enabled', 'repair', 'save-failure', 'desktop-flag-removed']) {
  const subject = new exports.Subject();
  subject.settings = {
    savedVersion: mode === 'version' ? 'old' : 'current',
    installed: { p: { id: 'p', enabled: false, delayed: false } },
    unofficialPluginRepos: { p: 'owner/repo' }, unofficialPluginZipMode: { p: true }
  };
  if (mode === 'desktop-flag-removed') subject.settings.installed.p.isDesktopOnly = true;
  subject.manifest = { version: 'current' };
  subject.app = { plugins: { manifests: mode === 'removed' ? {} : { p: {} }, getPlugin: () => mode === 'enabled' ? {} : null } };
  subject.startupSettingsChanged = mode === 'repair' || mode === 'save-failure';
  subject.setupPluginWrappers = subject.handleDelayedPlugins = async () => {};
  subject.scheduleCatalogWarmup = () => {};
  let saves = 0;
  subject.saveSettings = async () => { saves++; if (mode === 'save-failure') throw new Error('expected save failure'); };
  if (mode === 'save-failure') {
    await assert.rejects(subject.initializePlugin(), /expected save failure/);
    assert.equal(subject.startupSettingsChanged, true);
  } else {
    await subject.initializePlugin();
    assert.equal(saves, mode === 'unchanged' ? 0 : 1);
    assert.equal(subject.settings.savedVersion, 'current');
    if (mode === 'removed') {
      assert.deepEqual(subject.settings.installed, {});
      assert.deepEqual(subject.settings.unofficialPluginRepos, {});
      assert.deepEqual(subject.settings.unofficialPluginZipMode, {});
    }
    if (mode === 'enabled') assert.equal(subject.settings.installed.p.enabled, true);
    if (mode === 'desktop-flag-removed') {
      assert.equal(Object.hasOwn(subject.settings.installed.p, 'isDesktopOnly'), false);
    }
    const before = saves;
    await subject.syncEnabled(true);
    assert.equal(saves, before);
    await subject.syncEnabled();
    assert.equal(saves, before + 1, 'normal callers retain their existing persistence behavior');
  }
}
console.log('PASS conditional startup save: unchanged/version/removal/state/repair/failure and normal callers.');
