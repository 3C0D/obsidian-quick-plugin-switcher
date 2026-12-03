/** Audit snapshot: these assertions demonstrate existing bugs, NOT desired behavior.
 * Run: yarn exec tsx scripts/audit-plugin.ts
 * Uses actual source transpiled with small injected Obsidian/file mocks. No vault/network IO.
 * Convert these scenarios to regression tests when the corresponding bugs are fixed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';


function evaluate(
  source: string,
  requireMock: (id: string) => any,
  bindings: Record<string, unknown> = {}
): any {
  const output = ts.transpileModule(source, {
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
const read = (file: string): string => fs.readFileSync(file, 'utf8');
const vars = evaluate(read('src/types/variables.ts'), () => {
  throw new Error('Unexpected import');
});
const platformPolicy = evaluate(read('src/platform_policy.ts'), () => vars);
const notices: string[] = [];
const obsidian = {
  Notice: class {
    constructor(message: string) {
      notices.push(message);
    }
  },
  Platform: { isDesktop: true, isMobile: false },
  normalizePath: (p: string) => p
};
const noop = async (): Promise<void> => {};
let count = 0;
async function proof(name: string, run: () => Promise<void>): Promise<void> {
  await run();
  count++;
  console.log(`REPRODUCED ${name}`);
}

function noteHarness(initial: string): {
  open: (name: string) => Promise<void>;
  save: (text: string | null) => Promise<void>;
  read: () => string;
  externalEdit: (text: string) => void;
} {
  let content = initial;
  let callback: (text: string | null) => Promise<void>;
  const notes = evaluate(read('src/community_notes.ts'), (id) => {
    if (id === './platform_policy.ts') return platformPolicy;
    if (id === 'obsidian') return obsidian;
    if (id === './secondary_modals.ts')
      return {
        SeeNoteModal: class {
          constructor(
            _app: unknown,
            _modal: unknown,
            _item: unknown,
            _section: unknown,
            cb: typeof callback
          ) {
            callback = cb;
          }
          open(): void {}
        }
      };
    throw new Error(`Unexpected import ${id}`);
  });
  const file = {};
  const modal = {
    plugin: { settings: { commPluginsNotesFolder: '' }, saveSettings: noop },
    onOpen: noop,
    app: {
      vault: {
        getFileByPath: () => file,
        read: async () => content,
        modify: async (_file: unknown, value: string) => {
          content = value;
        },
        append: async (_file: unknown, value: string) => {
          content += value;
        }
      }
    }
  };
  return {
    open: (name) => notes.handleNote({}, modal, { id: name.toLowerCase(), name }),
    save: (text) => callback(text),
    read: () => content,
    externalEdit: (text) => {
      content = text;
    }
  };
}
// A1 section targeting is now covered by test-notes.ts.
await proof('A2: saving a note discards a concurrent external edit', async () => {
  const h = noteHarness('# A\n\nold\n');
  await h.open('A');
  h.externalEdit('# A\n\nold\n\n# B\n\nNew external note\n');
  await h.save('edited\n');
  assert.ok(!h.read().includes('New external note'));
});
// A3 was fixed in step 1; its desired behavior lives in test-notes.ts.

// A7/A8 now have desired-behavior coverage in test-plugin-action-errors.ts.

console.log(
  `\n${count} audit scenarios reproduced. These are bug confirmations, not a clean health check.`
);
