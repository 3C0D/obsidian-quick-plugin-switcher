import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';

// Exercise the existing QPS registry, now shared by main and secondary windows.
const source = ts.createSourceFile('main.ts', fs.readFileSync('src/main.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const cls = source.statements.find((node) => ts.isClassDeclaration(node) && node.name?.text === 'QuickPluginSwitcher') as ts.ClassDeclaration;
const methods = cls.members.filter((node) => ts.isMethodDeclaration(node) && ['trackModal', 'untrackModal'].includes(node.name.getText(source))).map((node) => node.getText(source)).join('\n');
const code = ts.transpileModule(`class Registry { activeModals = new Set(); unloading = false; ${methods} }`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const Registry = new Function(code + ';return Registry;')();
const registry = new Registry();
let closes = 0;
const modal = { close: () => { closes++; registry.untrackModal(modal); } };
registry.trackModal(modal); registry.trackModal(modal);
assert.equal(registry.activeModals.size, 1);
modal.close(); assert.equal(registry.activeModals.size, 0);
registry.unloading = true; registry.trackModal(modal);
assert.equal(closes, 2); assert.equal(registry.activeModals.size, 0);
const secondary = ts.createSourceFile('secondary.ts', fs.readFileSync('src/secondary_modals.ts', 'utf8'), ts.ScriptTarget.Latest, true);
for (const node of secondary.statements) {
  if (!ts.isClassDeclaration(node)) continue;
  assert.ok(node.heritageClauses?.some((clause) => clause.getText(secondary).includes('extends Modal')));
  const open = node.members.find((member) => ts.isMethodDeclaration(member) && member.name.getText(secondary) === 'onOpen');
  const close = node.members.find((member) => ts.isMethodDeclaration(member) && member.name.getText(secondary) === 'onClose');
  assert.ok(open?.getText(secondary).includes('trackModal(this)'));
  assert.ok(close?.getText(secondary).includes('untrackModal(this)'));
}
console.log('PASS shared QPS registry, unload guard and all secondary Modal open/close registrations.');
