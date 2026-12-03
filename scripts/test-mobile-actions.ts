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
      selector === 'button, input, textarea, select, a'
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
