import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { Filters, TargetPlatform } from '../src/types/variables.ts';

// Execute the real sorter/filter, without importing the Obsidian runtime.
const source = ts.createSourceFile(
  'modal_utils.ts',
  fs.readFileSync('src/modal_utils.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const wanted = ['sortByName', 'modeSort'];
const statements = source.statements.filter(
  (node) =>
    ts.isVariableStatement(node) &&
    node.declarationList.declarations.some((d) => wanted.includes(d.name.getText(source)))
);
assert.equal(statements.length, 2);
const code = ts.transpileModule(statements.map((s) => s.getText(source)).join('\n'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const exports: any = {};
new Function('exports', 'Filters', code)(exports, Filters);
const installed = {
  desktop: { name: 'Zulu', isDesktopOnly: true, target: TargetPlatform.Both },
  compatible: { name: 'Alpha', isDesktopOnly: false, target: TargetPlatform.Desktop },
  unspecified: { name: 'Beta', target: TargetPlatform.Mobile }
};
let passed = 0;
function check(filter: string, input: string[], expected: string[]): void {
  const before = [...input];
  const plugin = { settings: { installed, filters: filter } };
  assert.deepEqual(exports.modeSort({}, plugin, input), expected);
  assert.deepEqual(input, before);
  passed++;
}
check(Filters.desktopOnly, Object.keys(installed), ['desktop']);
check(Filters.notDesktopOnly, Object.keys(installed), ['compatible', 'unspecified']);
// Search results are already narrowed before this filter is applied.
check(Filters.desktopOnly, ['compatible'], []);
check(Filters.notDesktopOnly, ['unspecified'], ['unspecified']);
check(Filters.desktopOnly, [], []);
check(Filters.notDesktopOnly, [], []);
check(Filters.all, Object.keys(installed), ['compatible', 'unspecified', 'desktop']);
console.log(`${passed} desktop compatibility filter regression scenarios passed.`);


const delayed = {
  individual: { name: 'Zulu', delayed: true, time: 15 },
  group: { name: 'Alpha', delayed: true, time: 5 },
  zero: { name: 'Zero', delayed: true, time: 0 },
  inactive: { name: 'Inactive', delayed: false, time: 10 },
  invalid: { name: 'Invalid', delayed: true, time: Infinity },
  negative: { name: 'Negative', delayed: true, time: -1 },
  normal: { name: 'Normal' }
};
const delayPlugin = { settings: { installed: delayed, filters: Filters.withDelay } };
const delayInput = Object.keys(delayed);
assert.deepEqual(exports.modeSort({}, delayPlugin, delayInput), ['group', 'individual']);
assert.deepEqual(delayInput, Object.keys(delayed));
assert.deepEqual(exports.modeSort({}, delayPlugin, ['individual', 'normal']), ['individual']);
assert.deepEqual(exports.modeSort({}, delayPlugin, []), []);
console.log('PASS With delay filter: active positive delays only, search intersection, alphabetical order, no mutation.');
