/** Audit snapshot: these assertions demonstrate existing bugs, NOT desired behavior.
 * Run: yarn exec tsx scripts/audit-plugin.ts
 * Uses actual source transpiled with small injected Obsidian/file mocks. No vault/network IO.
 * Convert these scenarios to regression tests when the corresponding bugs are fixed.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
const { around } = createRequire(import.meta.url)('monkey-around');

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
await proof('A1a: Git note overwrites GitHub section (prefix matching)', async () => {
  const h = noteHarness('# GitHub\n\nOriginal\n\n# Other\n\nKeep\n');
  await h.open('Git');
  await h.save('Git note\n');
  assert.ok(!h.read().includes('# GitHub'));
});
await proof('A1b: editing B replaces identical text in A', async () => {
  const h = noteHarness('# A\n\nsame\n\n# B\n\nsame\n');
  await h.open('B');
  await h.save('changed\n');
  assert.ok(h.read().startsWith('# A\n\nchanged\n'));
  assert.ok(h.read().includes('# B\n\nsame\n'));
});
await proof(
  'A1c: filling an empty middle section appends to the last plugin',
  async () => {
    const h = noteHarness('# A\n\n\n# B\n\nB note\n');
    await h.open('A');
    await h.save('A note\n');
    assert.ok(h.read().endsWith('B note\nA note\n'));
  }
);
await proof('A2: saving a note discards a concurrent external edit', async () => {
  const h = noteHarness('# A\n\nold\n');
  await h.open('A');
  h.externalEdit('# A\n\nold\n\n# B\n\nNew external note\n');
  await h.save('edited\n');
  assert.ok(!h.read().includes('New external note'));
});
await proof('A3: rejected H1 callback removes the previous note', async () => {
  const h = noteHarness('# A\n\nOld note\n');
  await h.open('A');
  await h.save(null);
  assert.ok(!h.read().includes('Old note'));
  assert.equal(/^#\s*/.test('## Valid subheading'), true);
});

const groupItems: any[] = [];
const groups = evaluate(read('src/groups.ts'), (id) => {
  if (id === 'obsidian') return obsidian;
  if (id === './types/variables.ts') return vars;
  if (id === './utils.ts') return { withHint: (s: string) => s };
  if (id === './modal_utils.ts')
    return {
      isInstalled: () => false,
      installPluginFromRepository: async () => true,
      reOpenModal: noop
    };
  if (id === './github_api.ts')
    return {
      getManifestResult: async (_modal: unknown, id: string) => ({
        kind: 'success',
        data: { id }
      })
    };
  return {};
});
const menu = {
  addItem(cb: (item: any) => void) {
    const item = {
      title: '',
      click: noop,
      setTitle(value: string) {
        this.title = value;
        return this;
      },
      setDisabled() {
        return this;
      },
      onClick(fn: typeof noop) {
        this.click = fn;
        return this;
      }
    };
    cb(item);
    groupItems.push(item);
  }
};
await proof('A5: community Add to group uses installed group names/count', async () => {
  vars.Groups.Group1 = 'Installed only';
  vars.GroupsComm.Group1 = 'Catalog one';
  vars.GroupsComm.Group2 = 'Catalog two';
  groupItems.length = 0;
  groups.addToGroupSubMenu(
    menu,
    { groupCommInfo: { groupIndices: [] } },
    { modalKind: 'community', plugin: { settings: { groupsComm: {} } } }
  );
  assert.equal(groupItems.length, 1);
  assert.match(groupItems[0].title, /Installed only/);
});
await proof('A6: clearing a hidden group leaves the second plugin hidden', async () => {
  const settings = {
    installed: {
      a: { groupInfo: { groupIndices: [1], hidden: true } },
      b: { groupInfo: { groupIndices: [1], hidden: true } }
    },
    groups: { 1: { hidden: true } },
    commPlugins: {},
    groupsComm: {}
  };
  groupItems.length = 0;
  groups.addRemoveGroupMenuItems(
    { modalKind: 'installed', plugin: { settings } },
    menu,
    1
  );
  await groupItems[0].click();
  assert.deepEqual(settings.installed.b.groupInfo.groupIndices, []);
  assert.equal(settings.installed.b.groupInfo.hidden, true);
});
await proof('A8: one activation failure stops the remaining group installs', async () => {
  const calls: string[] = [];
  const modal = {
    plugin: {
      settings: {
        commPlugins: { a: { name: 'A', repo: 'o/a' }, b: { name: 'B', repo: 'o/b' } }
      }
    },
    app: {
      plugins: {
        enablePluginAndSave: async (id: string) => {
          calls.push(id);
          throw new Error('activation failed');
        }
      }
    }
  };
  await assert.rejects(
    groups.installAllPluginsInGroup(modal, ['a', 'b'], true),
    /activation failed/
  );
  assert.deepEqual(calls, ['a']);
});

const commands = evaluate(read('src/plugin_commands.ts'), (id) =>
  id === 'obsidian' ? obsidian : vars
);
await proof(
  'A7: palette callback announces success and resolves before failed activation',
  async () => {
    let command: any;
    let reject!: (reason: Error) => void;
    const pending = new Promise<void>((_resolve, fail) => {
      reject = fail;
    });
    // Catch separately to keep this audit process free of unhandled rejections.
    void pending.catch(() => {});
    const plugin = {
      app: { plugins: { getPlugin: () => null, enablePlugin: () => pending } },
      addCommand: (value: unknown) => {
        command = value;
      }
    };
    await commands.addCommandToPlugin(plugin, {
      id: 'p',
      name: 'P',
      commandified: true,
      target: vars.TargetPlatform.Both
    });
    notices.length = 0;
    await command.callback();
    assert.deepEqual(notices, ['P enabled']);
    reject(new Error('activation actually failed'));
  }
);

await proof(
  'A4: one startup plugin failure prevents processing later plugins',
  async () => {
    const source = ts.createSourceFile(
      'main.ts',
      read('src/main.ts'),
      ts.ScriptTarget.Latest,
      true
    );
    const cls = source.statements.find(ts.isClassDeclaration)!;
    const method = cls.members.find(
      (member) => member.name?.getText(source) === 'handleDelayedPlugins'
    )!;
    const { Subject } = evaluate(
      `class Subject { ${method.getText(source)} }; exports.Subject = Subject;`,
      () => ({}),
      { addCommandToPlugin: noop }
    );
    const scheduled: string[] = [];
    const disabled: string[] = [];
    const subject = new Subject();
    subject.settings = {
      installed: {
        a: { enabled: true, delayed: true, time: 1 },
        b: { enabled: true, delayed: true, time: 2 }
      }
    };
    subject.isPlatformMismatch = () => false;
    subject.scheduleTimeout = (_cb: unknown, _delay: unknown, id: string) =>
      scheduled.push(id);
    subject.app = {
      plugins: {
        getPlugin: () => ({}),
        disablePlugin: async (id: string) => {
          disabled.push(id);
          if (id === 'a') throw new Error('startup unload failed');
        }
      }
    };
    await assert.rejects(subject.handleDelayedPlugins(), /startup unload failed/);
    assert.deepEqual(disabled, ['a']);
    assert.deepEqual(scheduled, []);
  }
);
await proof(
  'A9: changing target to Mobile on Desktop erases saved enabled preference',
  async () => {
    const main = ts.createSourceFile(
      'main.ts',
      read('src/main.ts'),
      ts.ScriptTarget.Latest,
      true
    );
    const cls = main.statements.find(ts.isClassDeclaration)!;
    const method = cls.members.find(
      (member) => member.name?.getText(main) === 'wrapDisableEnablePluginAndSave'
    )!;
    const { Subject } = evaluate(
      `class Subject { ${method.getText(main)} }; exports.Subject = Subject;`,
      () => ({}),
      { around, clearTemporarySwitchState: () => {} }
    );
    const item = { id: 'p', enabled: true, target: vars.TargetPlatform.Both };
    const subject = new Subject();
    subject.settings = { installed: { p: item } };
    subject.saveSettings = noop;
    subject.immediatePluginEnables = new Set();
    subject.isPlatformDependent = (p: typeof item) =>
      p.target !== vars.TargetPlatform.Both;
    subject.app = { plugins: { disablePluginAndSave: noop, enablePluginAndSave: noop } };
    const wrappers = subject.wrapDisableEnablePluginAndSave();
    try {
      const context = ts.createSourceFile(
        'context.ts',
        read('src/context_menus.ts'),
        ts.ScriptTarget.Latest,
        true
      );
      let callback: ts.ArrowFunction | undefined;
      function visit(node: ts.Node): void {
        if (
          ts.isArrowFunction(node) &&
          ts.isBlock(node.body) &&
          node.body.statements.some(
            (s) =>
              ts.isExpressionStatement(s) &&
              ts.isBinaryExpression(s.expression) &&
              s.expression.left.getText(context) === 'matchingItem.target'
          )
        )
          callback = node;
        ts.forEachChild(node, visit);
      }
      visit(context);
      assert.ok(callback);
      const { action } = evaluate(
        `exports.action = ${callback!.getText(context)};`,
        () => ({}),
        {
          key: 'Mobile',
          matchingItem: item,
          TargetPlatform: vars.TargetPlatform,
          Platform: obsidian.Platform,
          modal: { app: subject.app },
          reOpenModal: noop
        }
      );
      await action();
      assert.equal(item.target, vars.TargetPlatform.Mobile);
      assert.equal(item.enabled, false);
    } finally {
      wrappers.wrapper1();
      wrappers.wrapper2();
    }
  }
);
await proof(
  'A10: group conditional-enable ignores a mismatched QPS platform target',
  async () => {
    const utils = evaluate(read('src/modal_utils.ts'), (id) =>
      id === 'obsidian' ? obsidian : {}
    );
    let enabled = false;
    await utils.conditionalEnable(
      {
        plugin: {
          cancelDelayedPluginEnable() {},
          settings: {
            installed: { p: { delayed: false, target: vars.TargetPlatform.Mobile } }
          }
        },
        app: {
          plugins: {
            enablePluginAndSave: async () => {
              enabled = true;
            }
          }
        }
      },
      'p'
    );
    assert.equal(enabled, true);
  }
);

console.log(
  `\n${count} audit scenarios reproduced. These are bug confirmations, not a clean health check.`
);
