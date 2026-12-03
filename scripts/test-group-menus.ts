import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { Groups, GroupsComm } from '../src/types/variables.ts';

const Platform = { isDesktop: true, isMobile: false };
let refreshes = 0;
const code = ts.transpileModule(fs.readFileSync('src/groups.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const exports: any = {};
new Function('exports', 'require', code)(exports, (id: string) => {
  if (id === 'obsidian') return { Platform };
  if (id === './types/variables.ts') return { Groups, GroupsComm };
  if (id === './utils.ts')
    return {
      withHint: (text: string) => text,
      removeItem: (items: number[], value: number) => {
        const index = items.indexOf(value);
        if (index >= 0) items.splice(index, 1);
      }
    };
  if (id === './modal_utils.ts')
    return {
      reOpenModal: async () => {
        refreshes++;
      }
    };
  return {};
});
class Menu {
  items: any[] = [];
  addItem(callback: (item: any) => void): void {
    const item = {
      title: '',
      disabled: false,
      action: async () => {},
      setTitle(value: string) {
        this.title = value;
        return this;
      },
      setDisabled(value: boolean) {
        this.disabled = value;
        return this;
      },
      onClick(value: () => Promise<void>) {
        this.action = value;
        return this;
      }
    };
    callback(item);
    this.items.push(item);
  }
}
let passed = 0;
for (const mobile of [false, true])
  for (const kind of ['installed', 'community']) {
    Platform.isMobile = mobile;
    Platform.isDesktop = !mobile;
    for (const key of Object.keys(Groups)) delete Groups[key];
    for (const key of Object.keys(GroupsComm)) delete GroupsComm[key];
    Object.assign(Groups, { SelectGroup: 'All', Group1: 'Installed only' });
    Object.assign(GroupsComm, {
      SelectGroup: 'All',
      Group1: 'Community one',
      Group2: 'Community two'
    });
    const installed = {
      id: 'same',
      groupInfo: { groupIndices: [] as number[], hidden: false }
    };
    const community = {
      id: 'same',
      groupCommInfo: { groupIndices: [] as number[], hidden: false }
    };
    const settings = {
      installed: { same: installed },
      commPlugins: { same: community },
      groups: { 1: { hidden: false } },
      groupsComm: { 1: { hidden: false }, 2: { hidden: true } }
    };
    const modal = { modalKind: kind, plugin: { settings } };
    const item = kind === 'installed' ? installed : community;
    const own = kind === 'installed' ? installed.groupInfo : community.groupCommInfo;
    const other = kind === 'installed' ? community.groupCommInfo : installed.groupInfo;
    const add = new Menu();
    exports.addToGroupSubMenu(add, item, modal);
    assert.deepEqual(
      add.items.map((i) => i.title),
      kind === 'installed'
        ? ['Add to Installed only']
        : ['Add to Community one', 'Add to Community two']
    );
    const index = kind === 'installed' ? 1 : 2;
    await add.items.at(-1).action();
    assert.deepEqual(own.groupIndices, [index]);
    assert.deepEqual(other.groupIndices, []);
    assert.equal(own.hidden, kind === 'community');
    assert.equal(other.hidden, false);
    const again = new Menu();
    exports.addToGroupSubMenu(again, item, modal);
    if (mobile) assert.ok(!again.items.some((i) => i.title === add.items.at(-1).title));
    else assert.equal(again.items.at(-1).disabled, true);
    const remove = new Menu();
    exports.addRemoveItemGroupMenuItems(modal, remove, item);
    assert.deepEqual(
      remove.items.map((i) => i.title),
      [kind === 'installed' ? 'Remove from Installed only' : 'Remove from Community two']
    );
    await remove.items[0].action();
    assert.deepEqual(own.groupIndices, []);
    assert.deepEqual(other.groupIndices, []);
      const empty = new Menu();
    exports.addRemoveItemGroupMenuItems(modal, empty, item);
    assert.equal(empty.items.length, 0);
    passed++;
  }
assert.equal(refreshes, 8);
console.log(
  `${passed} group menu scenarios passed: desktop/mobile × installed/community, add/remove callbacks and isolation.`
);
