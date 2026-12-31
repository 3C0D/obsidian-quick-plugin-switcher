import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

const source = ts.createSourceFile(
  'components.ts',
  fs.readFileSync('src/modal_components.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const names = ['handleClick', 'handleTouchStart'];
const functions = names
  .map((name) =>
    source.statements
      .find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)!
      .getText(source)
  )
  .join('\n');
const calls: string[] = [];
let timers = 0;
const exports: any = {};
const code = ts.transpileModule(functions, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
new Function(
  'exports',
  'findMatchingItem',
  'contextMenuQPS',
  'contextMenuCPM',
  'handleNote',
  'setTimeout',
  code
)(
  exports,
  (_modal: unknown, card: unknown) => (card ? { id: 'p' } : undefined),
  async () => calls.push('installed menu'),
  async () => calls.push('community menu'),
  async () => calls.push('note'),
  () => {
    timers++;
  }
);
const card = {};
function target(container: string): any {
  return {
    closest: (selector: string) =>
      selector === 'button, input:not(.qps-plugin-name[readonly]), textarea, select, a'
        ? {}
        : container
          ? {
              classList: { contains: (name: string) => name === container },
              parentElement: card
            }
          : null
  };
}
let passed = 0;
for (const kind of ['installed', 'community']) {
  // The event target may be the button, a nested icon, or a touch-generated click;
  // closest must identify the action without document.elementFromPoint/mouse state.
  for (const origin of ['button', 'svg', 'tap']) {
    calls.length = 0;
    await exports.handleClick(
      { target: target('button-container'), origin },
      { modalKind: kind }
    );
    assert.deepEqual(calls, [`${kind} menu`]);
    passed++;
  }
}
calls.length = 0;
await exports.handleClick(
  { target: target('button-container1') },
  { modalKind: 'community' }
);
assert.deepEqual(calls, ['note']);
passed++;
calls.length = 0;
await exports.handleClick({ target: target('') }, { modalKind: 'community' });
assert.deepEqual(calls, []);
passed++;
exports.handleTouchStart({ target: target('button-container') }, {});
assert.equal(timers, 0);
passed++;

// Registration/removal must be unconditional, not inside a desktop-only branch.
for (const path of ['src/main_modal.ts', 'src/community-plugins_modal.ts']) {
  const file = ts.createSourceFile(
    path,
    fs.readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const cls = file.statements.find(ts.isClassDeclaration)!;
  for (const [method, operation] of [
    ['container', 'addEventListener'],
    ['removeListeners', 'removeEventListener']
  ]) {
    const member = cls.members.find(
      (node) => node.name?.getText(file) === method
    ) as ts.MethodDeclaration;
    assert.ok(
      member.body!.statements.some(
        (statement) =>
          statement
            .getText(file)
            .includes(`this.modalEl.${operation}('click', this.getHandleClick)`) &&
          !ts.isIfStatement(statement)
      )
    );
    passed++;
  }
}
console.log(
  `${passed} mobile action routing/registration checks passed. Physical touch behavior still requires Obsidian testing.`
);

// The plugin name is a readonly INPUT, not an editable control. It must still
// reach the double-tap path while native buttons and actual editors stay excluded.
const touchFunction = source.statements.find(
  (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'handleTouchStart'
)!;
const touchCode = ts.transpileModule(
  source.statements.filter(node => ts.isFunctionDeclaration(node) && ['scheduleModalInteraction', 'handleTouchStart'].includes(node.name?.text ?? '')).map(node => node.getText(source)).join('\n'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
).outputText;
const taps: any = {};
const doubles: unknown[] = [];
let scheduled = 0;
let cancelled = 0;
new Function(
  'exports',
  'handleClick',
  'handleDblClick',
  'setTimeout',
  'clearTimeout',
  touchCode
)(
  taps,
  () => {},
  (_event: unknown, _modal: unknown, target: unknown) => doubles.push(target),
  () => {
    scheduled++;
    return 1;
  },
  () => {
    cancelled++;
  }
);
const readonlyName = { closest: () => null };
const touch = { target: readonlyName, changedTouches: [{ clientX: 20, clientY: 30 }] };
const mobileModal: any = { interactionTimers: new Set() };
taps.handleTouchStart(touch, mobileModal);
assert.equal(doubles.length, 0);
taps.handleTouchStart(touch, mobileModal);
assert.deepEqual(doubles, [readonlyName]);
assert.equal(scheduled, 1);
assert.equal(cancelled, 1);
assert.deepEqual(mobileModal.mousePosition, { x: 20, y: 30 });
for (const control of ['button', 'editable input', 'textarea', 'select', 'link']) {
  const event = { target: { closest: () => ({ control }) }, changedTouches: [] };
  taps.handleTouchStart(event, mobileModal);
  taps.handleTouchStart(event, mobileModal);
}
assert.equal(scheduled, 1);
assert.equal(doubles.length, 1);
console.log('PASS readonly plugin name double-tap; native controls remain excluded.');

const doubleFunction = source.statements.find(
  (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'handleDblClick'
)!;
const doubleCode = ts.transpileModule(doubleFunction.getText(source), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const doubleHandler: any = {};
let delayOpened = 0;
const pluginInput: any = {
  closest: (selector: string) =>
    selector === '.qps-item-line input[readonly]'
      ? pluginInput
      : selector === '.qps-item-line'
        ? card
        : null
};
new Function('exports', 'findMatchingItem', 'openDelayEditor', doubleCode)(
  doubleHandler,
  (_modal: unknown, block: unknown) => (block === card ? { id: 'p' } : undefined),
  (_modal: unknown, input: unknown, item: { id: string }) => {
    assert.equal(input, pluginInput);
    assert.equal(item.id, 'p');
    delayOpened++;
  }
);
doubleHandler.handleDblClick({}, { modalKind: 'installed' }, pluginInput);
assert.equal(delayOpened, 1);
console.log(
  'PASS actual double-tap handler routes readonly plugin input to delay editor.'
);

// Render the actual mobile legend branches to check their visible wording.
for (const path of ['src/main_modal.ts', 'src/community-plugins_modal.ts']) {
  const file = ts.createSourceFile(
    path,
    fs.readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  let branch: ts.Statement | undefined;
  function visit(node: ts.Node): void {
    if (
      ts.isIfStatement(node) &&
      node.elseStatement?.getText(file).includes("cls: 'qps-mobile-hints'")
    )
      branch = node.elseStatement;
    ts.forEachChild(node, visit);
  }
  visit(file);
  assert.ok(branch);
  const labels: string[] = [];
  new Function('contentEl', branch!.getText(file))({
    createDiv: () => ({
      createDiv: (options: { text: string }) => labels.push(options.text)
    })
  });
  const legend = labels.join(' ');
  assert.ok(!legend.includes('grp name: rename'));
  assert.ok(!legend.includes('⋮: options'));
  assert.ok(!/🖱|Long-press|Ctrl|Del:|H:/.test(legend));
  if (path.includes('main_modal'))
    assert.ok(legend.includes('Dbl-tap plugin name: delay'));
  else assert.ok(legend.includes('README'));
}
console.log(
  'PASS visible mobile legends use touch instructions without mouse/keyboard hints.'
);

const groupSource = ts.createSourceFile(
  'groups.ts',
  fs.readFileSync('src/groups.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const groupFunctions = ['addMobileGroupOptions', 'addRenameGroupOption']
  .map((name) =>
    groupSource.statements
      .find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)!
      .getText(groupSource)
  )
  .join('\n');
const groupCode = ts.transpileModule(
  groupFunctions + '\nexports.rename = addRenameGroupOption;',
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
).outputText;
let action: (event: any) => Promise<void>;
let groupsOpened = 0;
let renamed = 0;
class GroupButton {
  setButtonText(): this {
    return this;
  }
  setTooltip(): this {
    return this;
  }
  onClick(cb: typeof action): this {
    action = cb;
    return this;
  }
}
const groupHelpers: any = {};
const circle = {};
new Function('exports', 'ButtonComponent', 'groupMenu', 'editGroupName', groupCode)(
  groupHelpers,
  GroupButton,
  async (_evt: unknown, _modal: unknown, index: number, anchor: unknown) => {
    assert.equal(index, 2);
    assert.equal(anchor, circle);
    groupsOpened++;
  },
  (_modal: unknown, _name: unknown, index: number) => {
    assert.equal(index, 2);
    renamed++;
  }
);
let holders = 0;
const groupContainer = {
  createSpan: () => {
    holders++;
    return {};
  },
  querySelector: () => circle
};
groupHelpers.addMobileGroupOptions({ app: { isMobile: false } }, groupContainer, 2);
assert.equal(holders, 0);
groupHelpers.addMobileGroupOptions({ app: { isMobile: true } }, groupContainer, 2);
let stopped = false;
await action!({
  stopPropagation: () => {
    stopped = true;
  }
});
assert.equal(stopped, true);
assert.equal(groupsOpened, 1);
let renameAction: () => void;
const renameItem = {
  setTitle: () => renameItem,
  setIcon: () => renameItem,
  onClick: (cb: () => void) => {
    renameAction = cb;
    return renameItem;
  }
};
groupHelpers.rename(
  { addItem: (cb: any) => cb(renameItem) },
  { app: { isMobile: true },
    groups: { querySelectorAll: () => [{}, { querySelector: () => ({}) }] } },
  2
);
renameAction!();
assert.equal(renamed, 1);
console.log(
  'PASS explicit mobile group menu button and rename action; no long press required.'
);

// Real individual-delay editor: invalid input must remain editable without saving.
const delayDeclaration = source.statements.find(node => ts.isVariableStatement(node) &&
  node.declarationList.declarations.some(declaration => declaration.name.getText(source) === 'openDelayEditor'))!;
const editorCode = ts.transpileModule(delayDeclaration.getText(source), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
let editorInput: any;
const delayMessages: string[] = [];
const pendingDelaySaves: Array<() => Promise<void>> = [];
const editorExports: any = {};
let lastDelayEscape: (() => void) | null = null;
let activeDelayEscapes = 0;
new Function('exports', 'createInput', 'setTooltip', 'Notice', 'scheduleModalInteraction', 'pushInlineEscapeScope', editorCode)(
  editorExports,
  () => editorInput,
  () => {},
  class { constructor(message: string) { delayMessages.push(message); } },
  (_modal: unknown, callback: () => Promise<void>) => { pendingDelaySaves.push(callback); },
  (_modal: unknown, onEscape: () => void) => {
    lastDelayEscape = onEscape;
    activeDelayEscapes++;
    let done = false;
    return () => { if (!done) { done = true; activeDelayEscapes--; } };
  }
);
const mainSource = ts.createSourceFile('main_modal.ts', fs.readFileSync('src/main_modal.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const modalClass = mainSource.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === 'QPSModal') as ts.ClassDeclaration;
const updateDelay = modalClass.members.find(node => node.name?.getText(mainSource) === 'updateDelay')!.getText(mainSource);
const modalUtilsFile = ts.createSourceFile('modal_utils.ts', fs.readFileSync('src/modal_utils.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const tempSwitchFile = ts.createSourceFile('temporary_switch.ts', fs.readFileSync('src/temporary_switch.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const tempSwitchExports: any = {};
new Function('exports', ts.transpileModule(tempSwitchFile.getText(tempSwitchFile), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText)(tempSwitchExports);
const runtimeHelpersSnippet = modalUtilsFile.statements
  .filter(node => ts.isFunctionDeclaration(node) && (node.name?.text === 'capturePluginRuntimeState' || node.name?.text === 'restorePluginRuntimeState'))
  .map(node => node.getText(modalUtilsFile))
  .join('\n');
const runtimeHelpers: any = {};
new Function('exports', 'getTemporarySwitchState', 'setTemporarySwitchState', 'clearTemporarySwitchState',
  ts.transpileModule(runtimeHelpersSnippet, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
)(runtimeHelpers, tempSwitchExports.getTemporarySwitchState, tempSwitchExports.setTemporarySwitchState, tempSwitchExports.clearTemporarySwitchState);
const delayRefreshes: string[] = [];
const UpdateDelay = new Function('reOpenModal', 'delayedReEnable', 'TargetPlatform', 'capturePluginRuntimeState', 'restorePluginRuntimeState',
  ts.transpileModule(`class DelayHarness { ${updateDelay} }`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText + '; return DelayHarness;'
)(
  async () => { delayRefreshes.push('refresh'); },
  async () => {},
  { Desktop: 'desktop', Mobile: 'mobile' },
  runtimeHelpers.capturePluginRuntimeState,
  runtimeHelpers.restorePluginRuntimeState
);
for (const value of ['abc', '12abc', '-1', 'Infinity', 'NaN', '', '0', '2.5']) {
  const item = { id: 'p', time: 4, delayed: true, enabled: false };
  const modal = new UpdateDelay();
  modal.plugin = { settings: { installed: { p: item } } };
  modal.addDelay = async (id: string, input: { value: string }) => modal.updateDelay(id, input.value);
  editorInput = { value, inputMode: '', onblur: null, onkeydown: null, replaceWith() {} };
  const input = editorInput;
  editorExports.openDelayEditor(modal, {}, item);
  assert.equal(input.inputMode, 'decimal');
  const valid = Number.isFinite(Number(value)) && Number(value) >= 0;
  const beforeMessages = delayMessages.length;
  const enter = input.onkeydown;
  const blur = input.onblur;
  enter({ key: 'Enter', preventDefault() {} });
  if (!valid) {
    assert.equal(delayMessages.length, beforeMessages + 1);
    assert.equal(pendingDelaySaves.length, 0);
    assert.equal(item.time, 4);
    assert.equal(item.delayed, true);
    assert.equal(input.onblur, blur);
    assert.equal(input.onkeydown, enter);
    input.value = '3';
    enter({ key: 'Enter', preventDefault() {} });
  }
  blur(); // A blur already queued after Enter must not schedule a second save.
  assert.equal(pendingDelaySaves.length, 1);
  await pendingDelaySaves.shift()!();
  assert.equal(item.time, valid ? Number(value) : 3);
  assert.equal(item.delayed, item.time > 0);
  assert.equal(modal.isDblClick, false);
}
assert.equal(delayRefreshes.length, 8);
// Clearing a delay on a saved-enabled plugin that is temporarily disabled preserves its runtime disabled state.
{
  const item = { id: 'temp-off', time: 4, delayed: true, enabled: true };
  const loaded = new Set<string>();
  const calls: string[] = [];
  const modal = new UpdateDelay();
  modal.plugin = { settings: { installed: { 'temp-off': item } } };
  tempSwitchExports.setTemporarySwitchState(modal.plugin, 'temp-off', false);
  modal.app = {
    plugins: {
      getPlugin: (id: string) => (loaded.has(id) ? {} : null),
      enablePluginAndSave: async (id: string) => {
        calls.push('enableAndSave');
        tempSwitchExports.clearTemporarySwitchState(modal.plugin, id);
        loaded.add(id);
      },
      disablePlugin: async (id: string) => {
        calls.push('disable');
        loaded.delete(id);
      }
    }
  };
  await modal.updateDelay('temp-off', '0');
  assert.deepEqual(calls, ['enableAndSave', 'disable']);
  assert.equal(loaded.has('temp-off'), false);
  assert.equal(item.enabled, true);
  assert.equal(item.delayed, false);
  assert.equal(tempSwitchExports.getTemporarySwitchState(modal.plugin, 'temp-off'), false);
}
{
  const item = { id: 'p', time: 4, delayed: true, enabled: false };
  const modal = new UpdateDelay();
  modal.plugin = { settings: { installed: { p: item } } };
  const originalNameInput = { tag: 'name-input' };
  let restoredNode: unknown;
  editorInput = {
    value: 'abc',
    inputMode: '',
    onblur: null,
    onkeydown: null,
    replaceWith(node: unknown) {
      restoredNode = node;
    }
  };
  const input = editorInput;
  editorExports.openDelayEditor(modal, originalNameInput, item);
  assert.equal(activeDelayEscapes, 1);
  const queuedBlur = input.onblur;
  const beforeMessages = delayMessages.length;
  lastDelayEscape!();
  queuedBlur();
  assert.equal(activeDelayEscapes, 0);
  assert.strictEqual(restoredNode, originalNameInput);
  assert.equal(modal.isDblClick, false);
  assert.equal(pendingDelaySaves.length, 0);
  assert.equal(delayMessages.length, beforeMessages);
  assert.equal(item.time, 4);
}
console.log('PASS 8 individual-delay validation/correction scenarios, single submit, decimal inputMode and Escape Scope cancel.');

// Real interaction scheduler, touch handler, and child Scope Escape registration with deterministic mocks.
const interactionCode = ts.transpileModule(source.statements.filter(node =>
  (ts.isVariableStatement(node) && node.declarationList.declarations.some(d => d.name.getText(source) === 'activeInlineEscapes')) ||
  (ts.isFunctionDeclaration(node) && ['pushInlineEscapeScope', 'scheduleModalInteraction', 'clearModalInteractions', 'handleTouchStart'].includes(node.name?.text ?? ''))
).map(node => node.getText(source)).join('\n'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const interactionExports: any = {};
const tasks = new Map<number, () => void>();
let nextTimer = 0;
let singleTaps = 0;
let doubleTaps = 0;
class FakeScope {
  parent: unknown;
  handlers: Array<{ modifiers: unknown; key: string | null; fn: () => unknown }> = [];
  constructor(parent?: unknown) { this.parent = parent; }
  register(modifiers: unknown, key: string | null, fn: () => unknown) {
    this.handlers.push({ modifiers, key, fn });
  }
}
new Function('exports', 'Scope', 'setTimeout', 'clearTimeout', 'handleClick', 'handleDblClick', interactionCode)(
  interactionExports,
  FakeScope,
  (callback: () => void) => { tasks.set(++nextTimer, callback); return nextTimer; },
  (id: number) => tasks.delete(id),
  async () => { singleTaps++; },
  () => { doubleTaps++; }
);
{
  const scopeStack: FakeScope[] = [];
  const modalScope = new FakeScope();
  scopeStack.push(modalScope);
  const scopedModal: any = {
    scope: modalScope,
    interactionTimers: new Set(),
    app: {
      keymap: {
        pushScope(s: FakeScope) { scopeStack.push(s); },
        popScope(s: FakeScope) {
          const idx = scopeStack.indexOf(s);
          if (idx >= 0) scopeStack.splice(idx, 1);
        }
      }
    }
  };
  let cancelled = 0;
  const release = interactionExports.pushInlineEscapeScope(scopedModal, () => {
    cancelled++;
    release();
  });
  assert.equal(scopeStack.length, 2);
  assert.strictEqual(scopeStack[1].parent, modalScope);
  const escHandler = scopeStack[1].handlers.find(h => h.key === 'Escape');
  assert.ok(escHandler);
  assert.deepEqual(escHandler.modifiers, []);
  assert.strictEqual(escHandler.fn(), false, 'Escape handler must return false so Modal does not close');
  assert.equal(cancelled, 1);
  assert.equal(scopeStack.length, 1);

  // Closing the modal via backdrop/X (clearModalInteractions) must pop any active inline Scope.
  interactionExports.pushInlineEscapeScope(scopedModal, () => {});
  assert.equal(scopeStack.length, 2);
  interactionExports.clearModalInteractions(scopedModal);
  assert.equal(scopeStack.length, 1);
}
function interactionModal(): any {
  return { interactionTimers: new Set(), plugin: { isUnloading: () => false }, containerEl: { isConnected: true }, isDblClick: false };
}
const first = interactionModal();
const second = interactionModal();
interactionExports.handleTouchStart(touch, first);
interactionExports.handleTouchStart(touch, second);
assert.equal(doubleTaps, 0, 'different windows must not combine taps');
assert.equal(tasks.size, 2);
interactionExports.handleTouchStart(touch, first);
assert.equal(doubleTaps, 1);
assert.equal(first.interactionTimers.size, 0);
assert.equal(second.interactionTimers.size, 1);
interactionExports.clearModalInteractions(second);
assert.equal(tasks.size, 0);
assert.equal(second.touchState, undefined);
for (const mode of ['open', 'closed', 'unloading', 'cleared']) {
  const modal = interactionModal();
  let ran = 0;
  interactionExports.scheduleModalInteraction(modal, () => { ran++; }, 100);
  const callback = tasks.get(nextTimer)!;
  if (mode === 'closed') modal.containerEl.isConnected = false;
  if (mode === 'unloading') modal.plugin.isUnloading = () => true;
  if (mode === 'cleared') {
    modal.isDblClick = true;
    interactionExports.clearModalInteractions(modal);
    assert.equal(modal.isDblClick, false);
    assert.equal(tasks.has(nextTimer), false);
  } else {
    tasks.delete(nextTimer);
    callback();
  }
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(ran, mode === 'open' ? 1 : 0);
  assert.equal(modal.interactionTimers.size, 0);
}
// Refresh/close hooks must both clear each window's actual interaction state.
for (const filePath of ['src/main_modal.ts', 'src/community-plugins_modal.ts']) {
  const file = ts.createSourceFile(filePath, fs.readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true);
  const declaration = file.statements.find(ts.isClassDeclaration)!;
  for (const method of ['onOpen', 'onClose']) {
    assert.ok(declaration.members.find(member => member.name?.getText(file) === method)!.getText(file).includes('clearModalInteractions(this)'));
  }
}
assert.equal(singleTaps, 0);
console.log('PASS per-window touch isolation, tracked timers, close/refresh cancellation and unload guards.');
