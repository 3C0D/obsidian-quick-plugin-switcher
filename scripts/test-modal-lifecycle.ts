import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
class Modal {
  opened = false;
  closed = 0;
  constructor(public app: object) {}
  open(): void { this.opened = true; }
  close(): void { this.opened = false; this.closed++; }
}
const exports: any = {};
const code = ts.transpileModule(fs.readFileSync('src/modal_lifecycle.ts', 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
new Function('exports', 'require', code)(exports, () => ({ Modal }));
const app = {};
let cleanup!: () => void;
const owner = { app, isUnloading: () => false, register: (cb: () => void) => { cleanup = cb; } };
exports.registerSecondaryModals(owner);
const note = new exports.ManagedModal(app);
const readme = new exports.ManagedModal(app);
const closed = new exports.ManagedModal(app);
note.open(); readme.open(); closed.open(); closed.close();
cleanup();
assert.equal(note.opened, false); assert.equal(readme.opened, false);
assert.equal(closed.closed, 1);
note.open(); assert.equal(note.opened, false);
assert.equal(note.ownerUnloaded, true);
exports.registerSecondaryModals(owner);
note.open(); assert.equal(note.opened, false); // Old modal cannot attach to new load.
const current = new exports.ManagedModal(app); current.open(); assert.equal(current.opened, true);
cleanup(); assert.equal(current.opened, false);
console.log('PASS secondary-window cleanup, normal close, obsolete reopen guard and reload isolation.');
