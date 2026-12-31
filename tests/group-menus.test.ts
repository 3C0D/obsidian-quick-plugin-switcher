import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import { Groups, GroupsComm, Filters, CommFilters } from '../src/types/variables.ts';
import {
  clearTemporarySwitchState,
  getTemporarySwitchState,
  setTemporarySwitchState
} from '../src/temporary_switch.ts';

function loadRuntimeStateHelpers() {
  const modalUtilsFile = ts.createSourceFile(
    'modal_utils.ts',
    fs.readFileSync('src/modal_utils.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const snippet = modalUtilsFile.statements
    .filter(
      (node) =>
        ts.isFunctionDeclaration(node) &&
        (node.name?.text === 'capturePluginRuntimeState' ||
          node.name?.text === 'restorePluginRuntimeState')
    )
    .map((node) => node.getText(modalUtilsFile))
    .join('\n');
  const transpiled = ts.transpileModule(snippet, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const mod: any = {};
  new Function(
    'exports',
    'getTemporarySwitchState',
    'setTemporarySwitchState',
    'clearTemporarySwitchState',
    transpiled
  )(mod, getTemporarySwitchState, setTemporarySwitchState, clearTemporarySwitchState);
  return mod;
}
const runtimeStateHelpers = loadRuntimeStateHelpers();

const Platform = { isDesktop: true, isMobile: false };
let refreshes = 0;
let delayInput: any;
let lastGroupEscape: (() => void) | null = null;
let activeGroupEscapes = 0;
const delayNotices: string[] = [];
let dropdown: any;
class DropdownComponent {
  options: any;
  value = '';
  change: any;
  constructor(_el: unknown) {
    dropdown = this;
  }
  addOptions(options: unknown) {
    this.options = options;
    return this;
  }
  setValue(value: string) {
    this.value = value;
    return this;
  }
  onChange(callback: unknown) {
    this.change = callback;
    return this;
  }
}
const code = ts.transpileModule(fs.readFileSync('src/groups.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const exports: any = {};
new Function('exports', 'require', code)(exports, (id: string) => {
  if (id === 'obsidian') return { Platform, DropdownComponent, Notice: class { constructor(message: string) { delayNotices.push(message); } }, setTooltip: () => {} };
  if (id === './types/variables.ts') return { Groups, GroupsComm, Filters, CommFilters };
  if (id === './platform_policy.ts') return { isPluginPlatformMismatch: (item: any, mobile: boolean) => item.isDesktopOnly && mobile };
  if (id === './utils.ts')
    return {
      isEnabled: (modal: any, id: string) => modal.app.plugins.getPlugin(id) !== null,
      withHint: (text: string) => text,
      removeItem: (items: number[], value: number) => {
        const index = items.indexOf(value);
        if (index >= 0) items.splice(index, 1);
      }
    };
  if (id === './modal_components.ts')
    return {
      pushInlineEscapeScope: (_modal: unknown, onEscape: () => void) => {
        lastGroupEscape = onEscape;
        activeGroupEscapes++;
        let released = false;
        return () => {
          if (released) return;
          released = true;
          activeGroupEscapes--;
        };
      }
    };
  if (id === './modal_utils.ts')
    return {
      createInput: () => delayInput,
      getKnownCommunityPluginIds: (settings: any) =>
        (Array.isArray(settings.plugins) ? settings.plugins : []).filter(
          (id: string) => settings.commPlugins[id]
        ),
      capturePluginRuntimeState: runtimeStateHelpers.capturePluginRuntimeState,
      restorePluginRuntimeState: runtimeStateHelpers.restorePluginRuntimeState,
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

Groups.Group2 = 'Installed two';
Groups.Group3 = 'Installed three';
GroupsComm.Group3 = 'Community three';
let visibilityPassed = 0;
for (const kind of ['installed', 'community'])
  for (const hidden of [false, true]) {
    const info = (indices: number[], state = true) => ({
      groupIndices: indices,
      hidden: state
    });
    const own = {
      a: info([1]),
      b: info([1]),
      c: info([1, 2]),
      d: info([1, 3]),
      untouched: info([2])
    };
    const installed = Object.fromEntries(
      Object.entries(own).map(([id, groupInfo]) => [id, { id, groupInfo }])
    );
    const community = Object.fromEntries(
      Object.entries(own).map(([id, groupCommInfo]) => [
        id,
        { id, repo: 'o/r', groupCommInfo }
      ])
    );
    const otherInfo = info([1]);
    const settings = {
      installed: kind === 'installed' ? installed : { other: { groupInfo: otherInfo } },
      commPlugins:
        kind === 'community' ? community : { other: { groupCommInfo: otherInfo } },
      groups: { 1: { hidden }, 2: { hidden: true }, 3: { hidden: false } },
      groupsComm: { 1: { hidden }, 2: { hidden: true }, 3: { hidden: false } }
    };
    const modal = { modalKind: kind, plugin: { settings } };
    const empty = new Menu();
    exports.addRemoveGroupMenuItems(modal, empty, 1);
    assert.equal(empty.items.length, 1);
    await empty.items[0].action();
    assert.deepEqual(own.a.groupIndices, []);
    assert.equal(own.a.hidden, false);
    assert.deepEqual(own.b.groupIndices, []);
    assert.equal(own.b.hidden, false);
    assert.deepEqual(own.c.groupIndices, [2]);
    assert.equal(own.c.hidden, true);
    assert.deepEqual(own.d.groupIndices, [3]);
    assert.equal(own.d.hidden, false);
    assert.deepEqual(own.untouched, info([2]));
    assert.deepEqual(otherInfo, info([1]));
    const activeGroups = kind === 'installed' ? settings.groups : settings.groupsComm;
    const otherGroups = kind === 'installed' ? settings.groupsComm : settings.groups;
    assert.equal(activeGroups[1].hidden, false);
    assert.equal(otherGroups[1].hidden, hidden);
    // Removing the last hidden membership individually must reveal the card too.
    const item = kind === 'installed' ? installed.c : community.c;
    const remove = new Menu();
    exports.addRemoveItemGroupMenuItems(modal, remove, item);
    assert.equal(remove.items.length, 1);
    await remove.items[0].action();
    assert.deepEqual(own.c.groupIndices, []);
    assert.equal(own.c.hidden, false);
    own.c.groupIndices = [1, 2];
    own.c.hidden = true;
    const removeOne = new Menu();
    exports.addRemoveItemGroupMenuItems(modal, removeOne, item);
    await removeOne.items
      .find((entry) =>
        entry.title.includes(kind === 'installed' ? 'Installed only' : 'Community one')
      )
      .action();
    assert.deepEqual(own.c.groupIndices, [2]);
    assert.equal(own.c.hidden, true);
    await exports.rmvAllGroupsFromPlugin(modal, item);
    assert.deepEqual(own.c.groupIndices, []);
    assert.equal(own.c.hidden, false);
    visibilityPassed++;
  }
console.log(
  `${visibilityPassed} group visibility scenarios passed, covering clear/single removal/remove all and multiple memberships.`
);

// Execute the actual rename handler with deterministic timers and an inline-input mock.
const renameSource = ts.createSourceFile(
  'groups.ts',
  fs.readFileSync('src/groups.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const renameStatement = renameSource.statements.find(
  (node) =>
    ts.isVariableStatement(node) &&
    node.declarationList.declarations.some(
      (d) => d.name.getText(renameSource) === 'editGroupName'
    )
)!;
const renameCode = ts.transpileModule(renameStatement.getText(renameSource), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
for (const kind of ['installed', 'community'])
  for (const changed of [false, true]) {
    const timers: (() => Promise<void>)[] = [];
    const reopen: unknown[][] = [];
    let restored = false;
    const span = { textContent: 'Original' };
    const input: any = {
      value: 'Original',
      replaceWith: (node: unknown) => {
        assert.equal(node, span);
        restored = true;
      }
    };
    const rename: any = {};
    new Function('exports', 'createInput', 'reOpenModal', 'setTimeout', 'pushInlineEscapeScope', renameCode)(
      rename,
      () => input,
      async (...args: unknown[]) => {
        reopen.push(args);
      },
      (callback: () => Promise<void>) => timers.push(callback),
      () => () => {}
    );
    const settings = {
      groups: { 1: { name: 'Original' } },
      groupsComm: { 1: { name: 'Original' } }
    };
    const modal = { modalKind: kind, isDblClick: false, plugin: { settings } };
    rename.editGroupName(modal, span, 1);
    input.value = changed ? 'New name' : 'Original';
    input.onkeydown({ key: 'Enter', preventDefault() {} });
    input.onblur();
    for (const run of timers) await run();
    if (changed) {
      assert.equal(reopen.length, 1);
      assert.deepEqual(reopen[0], [modal, false, true, true]);
      assert.equal(
        (kind === 'installed' ? settings.groups : settings.groupsComm)[1].name,
        'New name'
      );
      assert.equal(
        (kind === 'installed' ? settings.groupsComm : settings.groups)[1].name,
        'Original'
      );
    } else {
      assert.equal(reopen.length, 0);
      assert.equal(restored, true);
    }
  }
console.log(
  '4 group rename scenarios passed: unchanged restores in place, changed preserves scroll, Enter+blur runs once.'
);

// A11: exercise real dropdown, removal callbacks, title rebuild and community filter.
const commFile = ts.createSourceFile(
  'community.ts',
  fs.readFileSync('src/community-plugins_modal.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const filterNode = commFile.statements.find(
  (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'cpmModeSort'
)!;
const filterCode = ts.transpileModule(filterNode.getText(commFile), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText;
const communityFilter = new Function(
  'CommFilters',
  'getIndexFromSelectedGroup',
  filterCode + '; return cpmModeSort;'
)(CommFilters, exports.getIndexFromSelectedGroup);
let selectionPassed = 0;
for (const kind of ['installed', 'community']) {
  Object.assign(Groups, {
    SelectGroup: 'All',
    Group1: 'Installed one',
    Group2: 'Installed two'
  });
  Object.assign(GroupsComm, {
    SelectGroup: 'All',
    Group1: 'Community one',
    Group2: 'Community two'
  });
  const settings: any = {
    selectedGroup: 'Group1',
    selectedGroupComm: 'Group2',
    filters: Filters.byGroup,
    filtersComm: CommFilters.byGroup,
    groups: {},
    groupsComm: {},
    installed: { a: { groupInfo: { groupIndices: [1, 2] } } },
    // 'gone' is still customized locally but is no longer part of the official catalogue.
    plugins: ['a', 'b'],
    commPlugins: {
      a: { repo: 'o/a', groupCommInfo: { groupIndices: [1] } },
      b: { repo: 'o/b', groupCommInfo: { groupIndices: [2] } },
      gone: { repo: 'o/gone', groupCommInfo: { groupIndices: [] } }
    }
  };
  const modal = { modalKind: kind, plugin: { settings, lengthAll: 1 } };
  const key = kind === 'community' ? 'selectedGroupComm' : 'selectedGroup';
  const other = kind === 'community' ? 'selectedGroup' : 'selectedGroupComm';
  const otherInitial = settings[other];
  exports.byGroupDropdowns(modal, {});
  assert.equal(dropdown.value, settings[key]);
  // Community "All" counts the catalogue this vault still knows, not stale customizations.
  if (kind === 'community') assert.equal(dropdown.options.SelectGroup, 'All(2)');
  await dropdown.change('Group2');
  assert.equal(settings[key], 'Group2');
  assert.equal(settings[other], otherInitial);
  assert.deepEqual(communityFilter(modal, ['a', 'b'], new Set(), new Set()), ['b']);
  selectionPassed++;
  // Emptying the selected group resets only this window.
  const menu = new Menu();
  exports.addRemoveGroupMenuItems(modal, menu, 2);
  await menu.items[0].action();
  assert.equal(settings[key], 'SelectGroup');
  assert.equal(settings[other], otherInitial);
  selectionPassed++;
  settings[key] = 'Group6';
  exports.setGroupTitle(modal, kind === 'community' ? GroupsComm : Groups, 1);
  assert.equal(settings[key], 'SelectGroup');
  assert.equal(settings[other], otherInitial);
  selectionPassed++;
  settings[key] = 'Group1';
  exports.byGroupDropdowns(modal, {});
  assert.equal(dropdown.value, 'Group1');
  const remove = new Menu();
  const item = kind === 'community' ? settings.commPlugins.a : settings.installed.a;
  exports.addRemoveItemGroupMenuItems(modal, remove, item);
  await remove.items[0].action();
  assert.equal(settings[key], 'SelectGroup');
  assert.equal(settings[other], otherInitial);
  selectionPassed++;
}
console.log(`${selectionPassed} independent group selection scenarios passed.`);

const settingsFile = ts.createSourceFile(
  'settings.ts',
  fs.readFileSync('src/settings.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
const settingsClass = settingsFile.statements.find(
  (node) => ts.isClassDeclaration(node) && node.name?.text === 'QPSSettingTab'
) as ts.ClassDeclaration;
const reduction = settingsClass.members.find(
  (node) =>
    ts.isMethodDeclaration(node) &&
    node.name.getText(settingsFile) === 'handleGroupReduction'
)!;
const reductionCode = ts.transpileModule(
  'class Reduction { ' + reduction.getText(settingsFile) + ' }',
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }
).outputText;
const Reduction = new Function(reductionCode + ';return Reduction;')();
for (const community of [false, true]) {
  for (const selected of ['Group1', 'Group3']) {
    const tab = new Reduction();
    const settings = {
      selectedGroup: 'Group3',
      selectedGroupComm: 'Group3',
      installed: {},
      commPlugins: {}
    };
    const key = community ? 'selectedGroupComm' : 'selectedGroup';
    const other = community ? 'selectedGroup' : 'selectedGroupComm';
    settings[key] = selected;
    tab.plugin = { settings };
    let saves = 0;
    tab.persistSettings = async () => {
      saves++;
    };
    await tab.handleGroupReduction(
      community ? 'numberOfGroupsComm' : 'numberOfGroups',
      1
    );
    assert.equal(settings[key], selected === 'Group1' ? 'Group1' : 'SelectGroup');
    assert.equal(settings[other], 'Group3');
    assert.equal(saves, 1);
  }
}
console.log('4 settings group-reduction selection scenarios passed.');

// Reduction must derive visibility from the surviving memberships in this window only.
for (const community of [false, true]) {
  const infoKey = community ? 'groupCommInfo' : 'groupInfo';
  const cases = [
    { id: 'removedOnly', indices: [3], hidden: true, expected: [], expectedHidden: false },
    { id: 'visibleRemaining', indices: [1, 3], hidden: true, expected: [1], expectedHidden: false },
    { id: 'hiddenRemaining', indices: [2, 3], hidden: true, expected: [2], expectedHidden: true },
    { id: 'alreadyVisible', indices: [1], hidden: false, expected: [1], expectedHidden: false },
    { id: 'alreadyHidden', indices: [2], hidden: true, expected: [2], expectedHidden: true },
    { id: 'noMembership', indices: [], hidden: true, expected: [], expectedHidden: false }
  ];
  const entries = Object.fromEntries(cases.map(test => [test.id, {
    [infoKey]: { groupIndices: [...test.indices], hidden: test.hidden },
    enabled: true, time: 7, marker: test.id
  }]));
  const untouched = { other: { groupInfo: { groupIndices: [3], hidden: true },
    groupCommInfo: { groupIndices: [3], hidden: true } } };
  const settings = {
    numberOfGroups: 3, numberOfGroupsComm: 3,
    selectedGroup: 'Group3', selectedGroupComm: 'Group3',
    groups: { 1: { hidden: community }, 2: { hidden: !community }, 3: { hidden: true } },
    groupsComm: { 1: { hidden: !community }, 2: { hidden: community }, 3: { hidden: true } },
    installed: community ? untouched : entries,
    commPlugins: community ? entries : untouched
  };
  const originalOther = JSON.stringify(untouched);
  const originalGroups = JSON.stringify([settings.groups, settings.groupsComm]);
  const tab = new Reduction();
  tab.plugin = { settings };
  let saves = 0;
  tab.persistSettings = async () => { saves++; };
  const key = community ? 'numberOfGroupsComm' : 'numberOfGroups';
  await tab.handleGroupReduction(key, 2);
  for (const test of cases) {
    const info = entries[test.id][infoKey] as { groupIndices: number[]; hidden: boolean };
    assert.deepEqual(info.groupIndices, test.expected, test.id);
    assert.equal(info.hidden, test.expectedHidden, test.id);
    assert.equal(entries[test.id].enabled, true);
    assert.equal(entries[test.id].time, 7);
    assert.equal(entries[test.id].marker, test.id);
  }
  assert.equal(JSON.stringify(untouched), originalOther);
  assert.equal(JSON.stringify([settings.groups, settings.groupsComm]), originalGroups);
  assert.equal(settings[key], 2);
  assert.equal(settings[community ? 'numberOfGroups' : 'numberOfGroupsComm'], 3);
  assert.equal(settings[community ? 'selectedGroup' : 'selectedGroupComm'], 'Group3');
  assert.equal(saves, 1);
}
console.log('12 group-reduction visibility cases passed, including cross-window isolation and unchanged preferences.');


// Exercise the real group-delay editor and its application loop through DOM callbacks.
function delayFixture(value: string, failure = '', mobile = false) {
  const calls: string[] = [];
  const loaded = new Set(['a', 'b', 'desktop']);
  const installed: any = Object.fromEntries(['a', 'b', 'off', 'desktop'].map(id =>
    [id, { name: id, enabled: id !== 'off', time: 4, delayed: true, isDesktopOnly: id === 'desktop' }]));
  const settings = { groups: { 1: { time: 4, applied: true } }, installed };
  const modal = { plugin: { settings }, app: { plugins: {
    getPlugin: (id: string) => loaded.has(id) ? {} : null,
    disablePluginAndSave: async (id: string) => {
      calls.push('disable:' + id);
      if (failure === 'disable:' + id) throw new Error('expected disable failure');
      loaded.delete(id);
    },
    enablePlugin: async (id: string) => {
      calls.push('runtime:' + id);
      if (failure === 'enable:' + id) throw new Error('expected enable failure');
      loaded.add(id);
    },
    enablePluginAndSave: async (id: string) => { calls.push('saved:' + id); loaded.add(id); }
  } } };
  Platform.isMobile = mobile;
  const classes = new Set<string>();
  delayInput = {
    value,
    inputMode: '',
    classList: { add: (name: string) => classes.add(name), has: (name: string) => classes.has(name) },
    onblur: null,
    onkeydown: null
  };
  const input = delayInput;
  const span = { textContent: '4' };
  exports.addDelayToGroup(modal, 1, span, ['a', 'b', 'off', 'desktop', 'missing', 'a']);
  assert.equal(classes.has('qps-group-delay-input'), true);
  assert.equal(input.inputMode, 'decimal');
  return { input, settings, calls, span };
}
for (const value of ['-2', 'Infinity', 'NaN', '12abc']) {
  const f = delayFixture(value);
  await f.input.onblur();
  assert.equal(f.settings.groups[1].time, 4);
  assert.equal(f.span.textContent, '4');
  assert.deepEqual(f.calls, []);
  f.input.value = '3';
  await f.input.onblur();
  assert.equal(f.settings.groups[1].time, 3);
}
for (const value of ['', '0', '2.5']) {
  const f = delayFixture(value);
  const blur = f.input.onblur;
  const enter = f.input.onkeydown;
  const before: number = refreshes;
  let prevented = false;
  await Promise.all([enter({ key: 'Enter', preventDefault: () => { prevented = true; } }), blur()]);
  const seconds = Number(value);
  assert.equal(prevented, true);
  assert.equal(f.settings.groups[1].time, seconds);
  assert.equal(f.settings.groups[1].applied, seconds > 0);
  assert.equal(f.settings.installed.off.time, seconds);
  assert.equal(f.calls.filter(c => c === 'disable:a').length, 1);
  assert.equal(f.calls.some(c => c.endsWith(':off')), false);
  assert.equal(f.calls.includes((seconds > 0 ? 'runtime:' : 'saved:') + 'a'), true);
  assert.equal(refreshes, before + 1);
}
for (const failure of ['disable:a', 'enable:a']) {
  const f = delayFixture('5', failure);
  const originalWarn = console.warn;
  console.warn = () => {};
  try { await f.input.onblur(); } finally { console.warn = originalWarn; }
  assert.equal(f.settings.installed.a.enabled, failure === 'disable:a');
  assert.equal(f.calls.includes('runtime:b'), true);
  assert.equal(delayNotices.at(-1)?.includes('a'), true);
}
{
  const f = delayFixture('5', '', true);
  await f.input.onblur();
  assert.equal(f.calls.some(c => c.endsWith(':desktop')), false);
  assert.equal(f.settings.installed.desktop.enabled, true);
  assert.equal(f.settings.installed.desktop.time, 5);
  Platform.isMobile = false;
}
for (const value of ['5', '0']) {
  const calls: string[] = [];
  const loaded = new Set<string>();
  const owner = {
    settings: {
      groups: { 1: { time: 4, applied: true } },
      installed: {
        tempOff: { name: 'tempOff', enabled: true, time: 4, delayed: true, isDesktopOnly: false }
      }
    }
  };
  setTemporarySwitchState(owner, 'tempOff', false);
  const modal = {
    plugin: owner,
    app: {
      plugins: {
        getPlugin: (id: string) => (loaded.has(id) ? {} : null),
        disablePluginAndSave: async (id: string) => {
          calls.push('disableAndSave:' + id);
          clearTemporarySwitchState(owner, id);
          loaded.delete(id);
        },
        enablePluginAndSave: async (id: string) => {
          calls.push('enableAndSave:' + id);
          clearTemporarySwitchState(owner, id);
          loaded.add(id);
        },
        enablePlugin: async (id: string) => {
          calls.push('enable:' + id);
          loaded.add(id);
        },
        disablePlugin: async (id: string) => {
          calls.push('disable:' + id);
          loaded.delete(id);
        }
      }
    }
  };
  delayInput = {
    value,
    inputMode: '',
    classList: { add() {}, has: () => true },
    onblur: null,
    onkeydown: null
  };
  exports.addDelayToGroup(modal, 1, { textContent: '4' }, ['tempOff']);
  await delayInput.onblur();
  assert.equal(loaded.has('tempOff'), false, `temp-disabled plugin must stay unloaded for delay=${value}`);
  assert.equal(owner.settings.installed.tempOff.enabled, true);
  assert.equal(getTemporarySwitchState(owner, 'tempOff'), false);
  if (value === '5') {
    assert.deepEqual(calls, ['disableAndSave:tempOff']);
  } else {
    assert.deepEqual(calls, ['disableAndSave:tempOff', 'enableAndSave:tempOff', 'disable:tempOff']);
  }
}
console.log('12 group-delay scenarios passed (validation, single submit, partial failures, platform, temporary switch).');

// Single-group removal helper must recompute hidden and reset empty group selections in both windows.
for (const kind of ['installed', 'community'] as const) {
  for (const key of Object.keys(Groups)) delete Groups[key];
  for (const key of Object.keys(GroupsComm)) delete GroupsComm[key];
  Object.assign(Groups, { SelectGroup: 'All', Group1: 'Hidden 1', Group2: 'Hidden 2', Group3: 'Visible 3' });
  Object.assign(GroupsComm, { SelectGroup: 'All', Group1: 'Hidden 1', Group2: 'Hidden 2', Group3: 'Visible 3' });

  const soloInfo = { hidden: true, groupIndices: [1], groupWasEnabled: false };
  const dualHiddenInfo = { hidden: true, groupIndices: [1, 2], groupWasEnabled: false };
  const mixedInfo = { hidden: true, groupIndices: [2, 3], groupWasEnabled: false };
  const settings: any = {
    selectedGroup: 'Group1',
    selectedGroupComm: 'Group1',
    groups: { 1: { hidden: true }, 2: { hidden: true }, 3: { hidden: false } },
    groupsComm: { 1: { hidden: true }, 2: { hidden: true }, 3: { hidden: false } },
    installed:
      kind === 'installed'
        ? {
            solo: { id: 'solo', groupInfo: soloInfo },
            dual: { id: 'dual', groupInfo: dualHiddenInfo },
            mixed: { id: 'mixed', groupInfo: mixedInfo }
          }
        : {},
    commPlugins:
      kind === 'community'
        ? {
            solo: { id: 'solo', repo: 'o/s', groupCommInfo: soloInfo },
            dual: { id: 'dual', repo: 'o/d', groupCommInfo: dualHiddenInfo },
            mixed: { id: 'mixed', repo: 'o/m', groupCommInfo: mixedInfo }
          }
        : {}
  };
  const modal = { modalKind: kind, plugin: { settings } };
  const items = kind === 'installed' ? settings.installed : settings.commPlugins;

  // Removing a hidden group while another hidden group remains keeps hidden = true.
  await exports.rmvGroupFromPlugin(modal, items.dual, 1);
  assert.deepEqual(dualHiddenInfo.groupIndices, [2]);
  assert.equal(dualHiddenInfo.hidden, true);
  assert.equal(kind === 'installed' ? settings.selectedGroup : settings.selectedGroupComm, 'Group1');

  // Removing the last member of the selected hidden group resets hidden and selection.
  await exports.rmvGroupFromPlugin(modal, items.solo, 1);
  assert.deepEqual(soloInfo.groupIndices, []);
  assert.equal(soloInfo.hidden, false);
  assert.equal(kind === 'installed' ? settings.selectedGroup : settings.selectedGroupComm, 'SelectGroup');

  // Removing the only hidden group while a visible group remains clears hidden.
  await exports.rmvGroupFromPlugin(modal, items.mixed, 2);
  assert.deepEqual(mixedInfo.groupIndices, [3]);
  assert.equal(mixedInfo.hidden, false);
}

// Verify both modals route Delete single-group removal through rmvGroupFromPlugin, and menus advertise Del.
for (const modalPath of ['src/main_modal.ts', 'src/community-plugins_modal.ts']) {
  const modalText = fs.readFileSync(modalPath, 'utf8');
  const deleteBranch = modalText.slice(modalText.indexOf("keyPressed === 'Delete'"));
  assert.equal(
    (deleteBranch.match(/rmvGroupFromPlugin\(/g) ?? []).length >= 2,
    true,
    `${modalPath} must route both single and multi-group Delete removal through rmvGroupFromPlugin`
  );
}
const contextMenusText = fs.readFileSync('src/context_menus.ts', 'utf8');
assert.equal(contextMenusText.includes("withHint('Remove from group', '0')"), false);
assert.equal(
  (contextMenusText.match(/withHint\('Remove from group', 'Del'\)/g) ?? []).length,
  2
);
console.log('6 Delete group-removal visibility and menu-hint checks passed.');

// Community modal must hide hidden items in every filter except By Group and Hidden (matching QPSModal).
{
  const cpSource = ts.createSourceFile(
    'community-plugins_modal.ts',
    fs.readFileSync('src/community-plugins_modal.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const cpClass = cpSource.statements.find(ts.isClassDeclaration)!;
  const addItemsMethod = cpClass.members.find(
    (m) => m.name?.getText(cpSource) === 'addItems'
  )!;
  const cpmModeSortFn = cpSource.statements.find(
    (s) => ts.isFunctionDeclaration(s) && s.name?.text === 'cpmModeSort'
  )!;
  const harness = ts.transpileModule(
    `
    ${cpmModeSortFn.getText(cpSource)}
    class Subject {
      app = {};
      plugin;
      items = { empty() {}, createDiv() { return { setAttribute() {} }; } };
      itemRenderToken = 0;
      rendered = [];
      constructor(plugin) { this.plugin = plugin; }
      cancelPendingItemRender() {}
      renderCommunityItem(id) { this.rendered.push(id); }
      ${addItemsMethod.getText(cpSource)}
    }
    exports.Subject = Subject;
    `,
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
  ).outputText;
  const cpExports: any = {};
  new Function(
    'exports',
    'CommFilters',
    // Same helper name as the module now imports, so the extracted method resolves.
    'getKnownCommunityPluginIds',
    'getCommunityPluginState',
    'doSearchCPM',
    'sortItemsBy',
    'getIndexFromSelectedGroup',
    'getScrollContainer',
    harness
  )(
    cpExports,
    CommFilters,
    () => ['visible-on', 'hidden-on', 'visible-off', 'hidden-off'],
    () => ({
      installedIds: new Set(['visible-on', 'hidden-on']),
      enabledIds: new Set(['visible-on', 'hidden-on'])
    }),
    (_v: string, plugins: Record<string, unknown>) => Object.keys(plugins),
    () => {},
    exports.getIndexFromSelectedGroup,
    () => null
  );
  const cases: Array<[string, string, string[]]> = [
    [CommFilters.all, 'SelectGroup', ['visible-on', 'visible-off']],
    [CommFilters.enabled, 'SelectGroup', ['visible-on']],
    [CommFilters.installed, 'SelectGroup', ['visible-on']],
    [CommFilters.notInstalled, 'SelectGroup', ['visible-off']],
    [CommFilters.hasNote, 'SelectGroup', ['visible-on', 'visible-off']],
    [CommFilters.byGroup, 'SelectGroup', ['visible-on', 'hidden-on', 'visible-off', 'hidden-off']],
    [CommFilters.byGroup, 'Group1', ['hidden-on', 'hidden-off']],
    [CommFilters.hidden, 'SelectGroup', ['hidden-on', 'hidden-off']]
  ];
  for (const [filter, selectedGroupComm, ids] of cases) {
    const subject = new cpExports.Subject({
      settings: {
        filtersComm: filter,
        selectedGroupComm,
        commPlugins: {
          'visible-on': { hasNote: true, groupCommInfo: { hidden: false, groupIndices: [2] } },
          'hidden-on': { hasNote: true, groupCommInfo: { hidden: true, groupIndices: [1] } },
          'visible-off': { hasNote: true, groupCommInfo: { hidden: false, groupIndices: [] } },
          'hidden-off': { hasNote: true, groupCommInfo: { hidden: true, groupIndices: [1] } }
        }
      }
    });
    await subject.addItems('');
    assert.deepEqual(subject.rendered, ids, `Unexpected items for community filter ${filter}/${selectedGroupComm}`);
  }
  console.log('8 community hidden-filter consistency checks passed.');
}

// Hotkey prefix detection must include ":" so "notes" never matches "notes-sync:open",
// and desktop context menus must populate Plugin features synchronously inside Menu#addItem.
{
  const mcSource = ts.createSourceFile(
    'modal_components.ts',
    fs.readFileSync('src/modal_components.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const hkeyStmt = mcSource.statements.find(
    (s) =>
      ts.isVariableStatement(s) &&
      s.declarationList.declarations.some((d) => d.name.getText(mcSource) === 'getHkeyCondition')
  )!;
  const utilsSource = ts.createSourceFile(
    'utils.ts',
    fs.readFileSync('src/utils.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const prefixFn = utilsSource.statements.find(
    (s) => ts.isFunctionDeclaration(s) && s.name?.text === 'hasKeyStartingWith'
  )!;
  const hkeyCode = ts.transpileModule(
    `${prefixFn.getText(utilsSource)}\n${hkeyStmt.getText(mcSource)}`,
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
  ).outputText;
  const hkeyExports: any = {};
  new Function('exports', hkeyCode)(hkeyExports);
  const fakeModal = {
    app: { commands: { commands: { 'notes-sync:open': {}, 'other:cmd': {} } } }
  };
  assert.strictEqual(hkeyExports.getHkeyCondition(fakeModal, { id: 'notes' }), false);
  assert.strictEqual(hkeyExports.getHkeyCondition(fakeModal, { id: 'notes-sync' }), true);

  const cmText = fs.readFileSync('src/context_menus.ts', 'utf8');
  assert.equal(/\.addItem\(\s*async\b/.test(cmText), false, 'Menu#addItem callbacks must stay synchronous');
  assert.equal(/const pluginFeatureSubmenu\s*=\s*async\b/.test(cmText), false);
  console.log('4 hotkey-prefix and synchronous submenu checks passed.');
}

// Desktop right-click on a group name must pass the sibling color circle to groupMenu,
// and missing span in installed mode must stay on the installed menu instead of falling through to community.
{
  const cmSource = ts.createSourceFile(
    'context_menus.ts',
    fs.readFileSync('src/context_menus.ts', 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  const handleCtxFn = cmSource.statements.find(
    (s) => ts.isFunctionDeclaration(s) && s.name?.text === 'handleContextMenu'
  )!;
  const ctxCode = ts.transpileModule(handleCtxFn.getText(cmSource), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const ctxExports: any = {};
  const circleEl = { tag: 'circle' };
  const groupNameEl = {
    textContent: '2. Work',
    closest(selector: string) {
      if (selector === '.qps-groups-name') return groupNameEl;
      if (selector === '.qps-group-span-container') {
        return {
          querySelector(inner: string) {
            return inner === '.qps-circle-title-group' ? circleEl : null;
          }
        };
      }
      return null;
    }
  };
  const calls: any[] = [];
  new Function(
    'exports',
    'getElementFromMousePosition',
    'groupNbFromGrpName',
    'groupMenu',
    'findMatchingItem',
    'contextMenuQPS',
    'contextMenuCPM',
    ctxCode
  )(
    ctxExports,
    () => groupNameEl,
    exports.groupNbFromGrpName,
    async (_evt: unknown, _modal: unknown, groupNumber: number, span: unknown) => {
      calls.push({ groupNumber, span });
    },
    () => null,
    async () => {},
    async () => {}
  );
  await ctxExports.handleContextMenu({}, { modalKind: 'installed' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].groupNumber, 2);
  assert.strictEqual(calls[0].span, circleEl);

  const shownMenus: Array<Array<{ title: string; disabled: boolean; warning: boolean }>> = [];
  class MockMenu {
    items: Array<{ title: string; disabled: boolean; warning: boolean }> = [];
    addItem(cb: (item: any) => void) {
      const entry = { title: '', disabled: false, warning: false };
      const builder = {
        setTitle(t: string) { entry.title = t; return builder; },
        setIcon() { return builder; },
        setDisabled(d: boolean) { entry.disabled = d; return builder; },
        setWarning(w: boolean) { entry.warning = w; return builder; },
        onClick() { return builder; }
      };
      cb(builder);
      this.items.push(entry);
    }
    addSeparator() {}
    showAtMouseEvent() { shownMenus.push(this.items); }
  }
  const installedSet = new Set<string>(['inst', 'quick-plugin-switcher']);
  const groupMenuExports: any = {};
  new Function('exports', 'require', code)(groupMenuExports, (id: string) => {
    if (id === 'obsidian') return { Platform, Menu: MockMenu, DropdownComponent, Notice: class {}, setTooltip: () => {} };
    if (id === './types/variables.ts') return { Groups, GroupsComm, Filters, CommFilters };
    if (id === './platform_policy.ts') return { isPluginPlatformMismatch: () => false };
    if (id === './utils.ts') return { isEnabled: () => false, withHint: (t: string) => t, removeItem: (a: number[]) => a };
    if (id === './context_menus.ts') return { createClearGroupsMenuItem: () => {} };
    if (id === './modal_utils.ts')
      return {
        SELF_PLUGIN_ID: 'quick-plugin-switcher',
        isInstalled: (_app: unknown, pluginId: string) => installedSet.has(pluginId),
        createInput: () => null,
        reOpenModal: async () => {}
      };
    return {};
  });
  const baseModal = {
    modalKind: 'installed',
    app: { isMobile: false },
    plugin: { settings: { installed: {}, groups: { 1: { time: 0, hidden: false }, 2: { time: 0, hidden: true } } } }
  };
  await groupMenuExports.groupMenu({}, { ...baseModal, groups: { querySelectorAll: () => [] } }, 1, undefined);
  assert.equal(shownMenus[0].some((i) => i.title.includes('Install & enable in group')), false);
  const disabledDelay = shownMenus[0].find((i) => i.title.includes('Set group delay'));
  assert.equal(disabledDelay?.disabled, true);
  assert.equal(shownMenus[0].find((i) => i.title === 'Show/hide group content')?.disabled, true);

  // An empty group that is still marked hidden stays enabled so it can be unhidden.
  await groupMenuExports.groupMenu({}, { ...baseModal, groups: { querySelectorAll: () => [] } }, 2, undefined);
  assert.equal(shownMenus[1].find((i) => i.title === 'Show/hide group content')?.disabled, false);

  await groupMenuExports.groupMenu(
    {},
    {
      ...baseModal,
      groups: {
        querySelectorAll: () => [
          { querySelector: (sel: string) => (sel === '.qps-circle-title-group' ? circleEl : null) }
        ]
      }
    },
    1,
    undefined
  );
  const resolvedDelay = shownMenus[2].find((i) => i.title.includes('Set group delay'));
  assert.equal(resolvedDelay?.disabled, false);

  // Community group menu disabled states: empty, QPS-only, all-installed, uninstalled-only, mixed.
  const commModal = (commPlugins: Record<string, unknown>, hidden = false, isMobile = true) => ({
    modalKind: 'community',
    app: { isMobile },
    plugin: { settings: { commPlugins, groupsComm: { 1: { hidden } } } }
  });
  await groupMenuExports.groupMenu({}, commModal({}), 1);
  const emptyCpm = shownMenus.at(-1)!;
  assert.equal(emptyCpm.find((i) => i.title === 'Install & enable in group')?.disabled, true);
  assert.equal(emptyCpm.find((i) => i.title === 'Install plugins in group')?.disabled, true);
  assert.equal(emptyCpm.find((i) => i.title === 'Uninstall plugins in group')?.disabled, true);
  assert.equal(emptyCpm.find((i) => i.title === 'Uninstall plugins in group')?.warning, true);
  assert.equal(emptyCpm.find((i) => i.title === 'Show/hide group content')?.disabled, true);

  await groupMenuExports.groupMenu(
    {},
    commModal({ 'quick-plugin-switcher': { groupCommInfo: { groupIndices: [1] } } }),
    1
  );
  const selfOnlyCpm = shownMenus.at(-1)!;
  assert.equal(selfOnlyCpm.find((i) => i.title === 'Install & enable in group')?.disabled, true);
  assert.equal(selfOnlyCpm.find((i) => i.title === 'Uninstall plugins in group')?.disabled, true);
  assert.equal(selfOnlyCpm.find((i) => i.title === 'Show/hide group content')?.disabled, false);

  await groupMenuExports.groupMenu(
    {},
    commModal({ inst: { groupCommInfo: { groupIndices: [1] } } }),
    1
  );
  const allInstCpm = shownMenus.at(-1)!;
  assert.equal(allInstCpm.find((i) => i.title === 'Install & enable in group')?.disabled, true);
  assert.equal(allInstCpm.find((i) => i.title === 'Install plugins in group')?.disabled, true);
  assert.equal(allInstCpm.find((i) => i.title === 'Uninstall plugins in group')?.disabled, false);

  await groupMenuExports.groupMenu(
    {},
    commModal({ fresh: { groupCommInfo: { groupIndices: [1] } } }),
    1
  );
  const freshCpm = shownMenus.at(-1)!;
  assert.equal(freshCpm.find((i) => i.title === 'Install & enable in group')?.disabled, false);
  assert.equal(freshCpm.find((i) => i.title === 'Install plugins in group')?.disabled, false);
  assert.equal(freshCpm.find((i) => i.title === 'Uninstall plugins in group')?.disabled, true);
  // "Show/hide group content" is offered on desktop as well, exactly like the installed list.
  assert.equal(freshCpm.some((i) => i.title === 'Show/hide group content'), true);
  await groupMenuExports.groupMenu(
    {},
    commModal({ inst: { groupCommInfo: { groupIndices: [1] } } }, false, false),
    1
  );
  assert.equal(
    shownMenus.at(-1)!.find((i) => i.title === 'Show/hide group content')?.disabled,
    false,
    'the desktop community menu can hide a non-empty group'
  );

  // Clear group(s) disabled when no group has members, and no dangling separator when only another group has members.
  const clearStmts = cmSource.statements.filter(
    (s) =>
      (ts.isFunctionDeclaration(s) && ['hasAnyGroupedPlugins', 'hasPluginsInGroup', 'clearAllGroups'].includes(s.name?.text ?? '')) ||
      (ts.isVariableStatement(s) && s.declarationList.declarations.some((d) => d.name.getText(cmSource) === 'createClearGroupsMenuItem'))
  );
  const clearExports: any = {};
  new Function('exports', 'addRemoveGroupMenuItems', 'confirm', 'reOpenModal', 'Notice',
    ts.transpileModule(clearStmts.map((s) => s.getText(cmSource)).join('\n'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText
  )(clearExports, () => {}, async () => false, async () => {}, class {});
  const buildClearMenu = (installed: Record<string, unknown>, isMobile = false) => {
    const entries: any[] = [];
    const subEvents: string[] = [];
    const fakeMenu = {
      addItem(cb: (item: any) => void) {
        const entry: any = { title: '', disabled: false };
        const b = {
          setTitle(t: string) { entry.title = t; return b; },
          setIcon() { return b; },
          setDisabled(d: boolean) { entry.disabled = d; return b; },
          onClick() { return b; },
          setSubmenu() {
            return {
              addSeparator() { subEvents.push('sep'); },
              addItem(scb: (si: any) => void) {
                const sub: any = { title: '', disabled: false };
                const sb = {
                  setTitle(t: string) { sub.title = t; return sb; },
                  setDisabled(d: boolean) { sub.disabled = d; return sb; },
                  onClick() { return sb; }
                };
                scb(sb);
                subEvents.push(`item:${sub.title}:${sub.disabled}`);
              }
            };
          }
        };
        cb(b);
        entries.push(entry);
      }
    };
    clearExports.createClearGroupsMenuItem(
      { modalKind: 'installed', app: { isMobile }, plugin: { settings: { installed, commPlugins: {}, groups: {}, groupsComm: {} } } },
      fakeMenu,
      1
    );
    return { entries, subEvents };
  };
  assert.equal(buildClearMenu({ a: { groupInfo: { groupIndices: [] } } }).entries[0].disabled, true);
  const otherOnly = buildClearMenu({ a: { groupInfo: { groupIndices: [2] } } });
  assert.equal(otherOnly.entries[0].disabled, false);
  assert.deepEqual(otherOnly.subEvents, ['item:All groups:false']);
  const mobileEmpty = buildClearMenu({ a: { groupInfo: { groupIndices: [] } } }, true);
  assert.equal(mobileEmpty.entries[0].disabled, true);
  assert.equal(mobileEmpty.entries[1].disabled, true);
  console.log('12 desktop/community group-menu routing and empty-state disabled checks passed.');
}

// Escape must cancel inline group delay and group rename via the pushed Obsidian Scope without saving.
{
  activeGroupEscapes = 0;
  lastGroupEscape = null;
  const f = delayFixture('abc');
  assert.equal(activeGroupEscapes, 1);
  // Invalid Enter keeps edit mode and its Escape scope active.
  await f.input.onkeydown({ key: 'Enter', preventDefault() {} });
  assert.equal(activeGroupEscapes, 1);
  let restoredNode: unknown;
  const queuedBlur = f.input.onblur;
  f.input.replaceWith = (node: unknown) => {
    restoredNode = node;
    queuedBlur();
  };
  const beforeRefreshes = refreshes;
  lastGroupEscape!();
  assert.equal(activeGroupEscapes, 0);
  assert.strictEqual(restoredNode, f.span);
  assert.equal(f.input.onblur, null);
  assert.equal(f.input.onkeydown, null);
  assert.equal(f.settings.groups[1].time, 4);
  assert.equal(f.calls.length, 0);
  assert.equal(refreshes, beforeRefreshes);

  for (const kind of ['installed', 'community']) {
    const timers: (() => Promise<void>)[] = [];
    let reopened = 0;
    let restored = false;
    let renameEscape: (() => void) | null = null;
    let renameScopeActive = 0;
    const span = { textContent: 'Original' };
    const input: any = {
      value: 'Original',
      replaceWith(node: unknown) {
        assert.strictEqual(node, span);
        restored = true;
      }
    };
    const rename: any = {};
    new Function('exports', 'createInput', 'reOpenModal', 'setTimeout', 'pushInlineEscapeScope', renameCode)(
      rename,
      () => input,
      async () => { reopened++; },
      (callback: () => Promise<void>) => timers.push(callback),
      (_modal: unknown, onEscape: () => void) => {
        renameEscape = onEscape;
        renameScopeActive++;
        let done = false;
        return () => { if (!done) { done = true; renameScopeActive--; } };
      }
    );
    const settings = {
      groups: { 1: { name: 'Original' } },
      groupsComm: { 1: { name: 'Original' } }
    };
    rename.editGroupName({ modalKind: kind, isDblClick: false, plugin: { settings } }, span, 1);
    assert.equal(renameScopeActive, 1);
    input.value = 'Draft name';
    const blur = input.onblur;
    renameEscape!();
    blur();
    for (const run of timers) await run();
    assert.equal(renameScopeActive, 0);
    assert.equal(restored, true);
    assert.equal(reopened, 0);
    assert.equal((kind === 'installed' ? settings.groups : settings.groupsComm)[1].name, 'Original');
  }
  console.log('3 inline Escape Scope cancellation checks passed (group delay + group rename).');
}
