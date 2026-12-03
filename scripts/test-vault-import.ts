import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qps-vault-import-'));
class FileSystemAdapter {
  constructor(private base: string) {}
  getBasePath(): string {
    return this.base;
  }
}
const notices: string[] = [];
const dialogs: any[] = [];
let choices: (string[] | undefined)[] = [];
let installed: string[][] = [];
const Platform = { isDesktop: true, isWin: process.platform === 'win32' };
const file = ts.createSourceFile(
  'sync.ts',
  fs.readFileSync('src/community_sync.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const node = file.statements.find(
  (node) =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'installPluginFromOtherVault'
)!;
const code = ts.transpileModule(node.getText(file), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const exports: any = {};
new Function(
  'exports',
  'Platform',
  'Notice',
  'FileSystemAdapter',
  'window',
  'installAllPluginsInGroup',
  'isDevelopmentFolder',
  'console',
  code
)(
  exports,
  Platform,
  class {
    constructor(message: string) {
      notices.push(message);
    }
  },
  FileSystemAdapter,
  {
    require: (id: string) => (id === 'fs' ? fs : path),
    electron: {
      remote: {
        dialog: {
          showOpenDialogSync: (options: unknown) => {
            dialogs.push(options);
            return choices.shift();
          }
        }
      }
    }
  },
  async (_modal: unknown, ids: string[]) => {
    installed.push(ids);
  },
  () => false,
  { warn: () => {}, error: () => {} }
);
const current = path.join(root, 'a', 'Notes');
const source = path.join(root, 'b', 'Notes');
for (const vault of [current, source]) fs.mkdirSync(vault, { recursive: true });
for (const folder of ['.obsidian', '.custom']) {
  const plugin = path.join(source, folder, 'plugins', 'p');
  fs.mkdirSync(plugin, { recursive: true });
  fs.writeFileSync(path.join(plugin, 'manifest.json'), JSON.stringify({ id: 'p' }));
  fs.writeFileSync(path.join(plugin, 'main.js'), '');
}
const modal = {
  app: {
    vault: {
      adapter: new FileSystemAdapter(current),
      configDir: '.custom',
      getName: () => 'Notes'
    }
  },
  plugin: { settings: { commPlugins: { p: {} } } }
};
async function run(answer: (string[] | undefined)[]): Promise<void> {
  notices.length = 0;
  dialogs.length = 0;
  installed = [];
  choices = [...answer];
  await exports.installPluginFromOtherVault(modal);
}
try {
  await run([[source], [path.join(source, '.obsidian')]]);
  assert.deepEqual(installed, [['p']]); // Same basename, different vault.
  assert.equal(dialogs[1].defaultPath, path.join(source, '.obsidian'));
  assert.ok(dialogs[1].properties.includes('showHiddenFiles'));
  await run([[source], [path.join(source, '.custom')]]);
  assert.deepEqual(installed, [['p']]); // Custom source even when .obsidian exists.
  await run([[current]]);
  assert.equal(dialogs.length, 1);
  assert.equal(installed.length, 0);
  const alias = path.join(root, 'alias');
  fs.symlinkSync(current, alias, 'dir');
  await run([[alias]]);
  assert.equal(dialogs.length, 1);
  assert.equal(installed.length, 0);
  await run([undefined]);
  assert.equal(installed.length, 0);
  await run([[source], undefined]);
  assert.equal(installed.length, 0);
  await run([[source], [current]]);
  assert.equal(installed.length, 0);
  assert.ok(notices.length);
  await run([[source], [path.join(source, 'missing')]]);
  assert.equal(installed.length, 0);
  assert.ok(notices.length);
  fs.rmSync(path.join(source, '.obsidian'), { recursive: true });
  await run([[source], [path.join(source, '.custom')]]);
  assert.equal(dialogs[1].defaultPath, path.join(source, '.custom'));
  assert.deepEqual(installed, [['p']]);
  Platform.isDesktop = false;
  await run([[source]]);
  assert.equal(dialogs.length, 0);
  assert.equal(installed.length, 0);
  console.log('10 vault import identity/configuration/cancellation scenarios passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
