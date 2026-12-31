import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

// Exercise the existing QPS registry, now shared by main and secondary windows.
const source = ts.createSourceFile(
  'main.ts',
  fs.readFileSync('src/main.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const cls = source.statements.find(
  (node) => ts.isClassDeclaration(node) && node.name?.text === 'QuickPluginSwitcher'
) as ts.ClassDeclaration;
const methods = cls.members
  .filter(
    (node) =>
      ts.isMethodDeclaration(node) &&
      ['trackModal', 'untrackModal'].includes(node.name.getText(source))
  )
  .map((node) => node.getText(source))
  .join('\n');
const code = ts.transpileModule(
  `class Registry { activeModals = new Set(); unloading = false; ${methods} }`,
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }
).outputText;
const Registry = new Function(code + ';return Registry;')();
const registry = new Registry();
let closes = 0;
const modal = {
  close: () => {
    closes++;
    registry.untrackModal(modal);
  }
};
assert.equal(registry.trackModal(modal), true);
assert.equal(registry.trackModal(modal), true);
assert.equal(registry.activeModals.size, 1);
modal.close();
assert.equal(registry.activeModals.size, 0);
registry.unloading = true;
assert.equal(registry.trackModal(modal), false);
assert.equal(closes, 2);
assert.equal(registry.activeModals.size, 0);
const secondary = ts.createSourceFile(
  'secondary.ts',
  fs.readFileSync('src/secondary_modals.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
for (const node of secondary.statements) {
  if (!ts.isClassDeclaration(node)) continue;
  assert.ok(
    node.heritageClauses?.some((clause) =>
      clause.getText(secondary).includes('extends Modal')
    )
  );
  const open = node.members.find(
    (member) =>
      ts.isMethodDeclaration(member) && member.name.getText(secondary) === 'onOpen'
  );
  const close = node.members.find(
    (member) =>
      ts.isMethodDeclaration(member) && member.name.getText(secondary) === 'onClose'
  );
  const opening = open as ts.MethodDeclaration;
  const first = opening.body!.statements[0];
  assert.ok(ts.isIfStatement(first), `${node.name?.text}: opening must stop on failed registration`);
  assert.match(first.expression.getText(secondary), /^!this\.(?:plugin|options\.plugin|modal\.plugin)\.trackModal\(this\)$/);
  assert.ok(ts.isReturnStatement(first.thenStatement));
  assert.ok(close?.getText(secondary).includes('untrackModal(this)'));
}
console.log(
  'PASS shared QPS registry, unload guard and all secondary Modal open/close registrations.'
);

// Run the real registered unload callback, not a rewritten approximation.
const onload = cls.members.find(
  (n) => ts.isMethodDeclaration(n) && n.name.getText(source) === 'onload'
) as ts.MethodDeclaration;
const registration = onload.body!.statements.find(
  (n) =>
    ts.isExpressionStatement(n) &&
    ts.isCallExpression(n.expression) &&
    n.expression.expression.getText(source) === 'this.register'
) as ts.ExpressionStatement;
const callback = (registration.expression as ts.CallExpression).arguments[0];
let warnings = 0;
const cleared: number[] = [];
let resets = 0;
const unload = new Function(
  'window',
  'console',
  `return (${callback.getText(source)});`
).call(
  registry,
  { clearTimeout: (id: number) => cleared.push(id) },
  {
    warn: () => {
      warnings++;
    }
  }
);
registry.unloading = false;
registry.scheduledTimeouts = new Set([1, 2]);
registry.delayedPluginTimeouts = new Map([['p', 2]]);
registry.catalogManager = {
  reset: () => {
    resets++;
  }
};
let afterErrorClosed = false;
registry.trackModal({
  close: () => {
    throw new Error('simulated close failure');
  }
});
registry.trackModal({
  close: () => {
    afterErrorClosed = true;
  }
});
unload();
assert.equal(afterErrorClosed, true);
assert.equal(warnings, 1);
assert.equal(registry.activeModals.size, 0);
assert.equal(registry.unloading, true);
assert.deepEqual(cleared, [1, 2]);
assert.equal(registry.scheduledTimeouts.size, 0);
assert.equal(registry.delayedPluginTimeouts.size, 0);
assert.equal(resets, 1);

// Execute the actual ConfirmModal: unload cancels once, clears focus timer and untracks.
const confirmNode = secondary.statements.find(
  (n) => ts.isClassDeclaration(n) && n.name?.text === 'ConfirmModal'
)!;
class Modal {
  contentEl = { empty: () => {}, createEl: () => ({ setText: () => {} }) };
  modalEl = { style: {} };
  constructor(_app: unknown) {}
  open(): void {
    (this as any).onOpen();
  }
  close(): void {
    (this as any).onClose();
  }
}
class Setting {
  constructor(_el: unknown) {}
  addButton(cb: (button: any) => void): this {
    const button: any = { buttonEl: { focus: () => {} } };
    for (const name of ['setIcon', 'setTooltip', 'setWarning', 'setCta', 'onClick'])
      button[name] = () => button;
    cb(button);
    return this;
  }
}
const confirmCode = ts.transpileModule(confirmNode.getText(secondary), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText;
let clearedFocus = 0;
const Confirm = new Function(
  'Modal',
  'Setting',
  'setTimeout',
  'clearTimeout',
  confirmCode + ';return ConfirmModal;'
)(
  Modal,
  Setting,
  () => 123,
  (id: number) => {
    assert.equal(id, 123);
    clearedFocus++;
  }
);
registry.unloading = false;
const owner = {
  isUnloading: () => registry.unloading,
  trackModal: registry.trackModal.bind(registry),
  untrackModal: registry.untrackModal.bind(registry)
};
const answers: boolean[] = [];
const confirmation = new Confirm(
  {},
  'Confirm?',
  (value: boolean) => answers.push(value),
  undefined,
  undefined,
  { plugin: owner, destructive: true }
);
confirmation.open();
assert.equal(registry.activeModals.has(confirmation), true);
unload();
assert.deepEqual(answers, [false]);
assert.equal(clearedFocus, 1);
confirmation.close();
assert.deepEqual(answers, [false]);
const late = new Confirm(
  {},
  'Too late',
  (value: boolean) => answers.push(value),
  undefined,
  undefined,
  { plugin: owner }
);
late.open();
assert.deepEqual(answers, [false, false]);
assert.equal(registry.activeModals.size, 0);
console.log(
  'PASS real unload callback: close failure isolation, timers/cache cleanup and confirmation cancellation exactly once.'
);
