# Quick Plugin Switcher (QPS)

**Quick Plugin Switcher** simplifies managing your Obsidian plugins—installed, unofficial/GitHub, and community catalog—from two fast, keyboard-friendly windows.

Open QPS at any time from the **ribbon icon** or via the command **`Quick Plugin Switcher: Open modal`**.

## Contents

- [Overview](#overview)
- [Main Window — Installed Plugins](#main-window--installed-plugins)
  - [Search Bar & Action Toolbar](#search-bar--action-toolbar)
  - [More Actions: Command Palette Switches & GitHub Install](#more-actions-command-palette-switches--github-install)
  - [Official & Unofficial Updates](#official--unofficial-updates)
  - [Filters](#filters)
  - [Visual Indicators](#visual-indicators)
  - [Temporary Switch (Session Only)](#temporary-switch-session-only)
  - [Startup Delays](#startup-delays)
  - [Context Menu & Platform Targets](#context-menu--platform-targets)
  - [Floating Groups Bar](#floating-groups-bar)
  - [Keyboard Shortcuts (Installed Plugins)](#keyboard-shortcuts-installed-plugins)
- [Second Window — Community Plugins](#second-window--community-plugins)
  - [Filters & Sorting](#filters--sorting)
  - [Vault & JSON Sync (Desktop only)](#vault--json-sync-desktop-only)
  - [Community Groups](#community-groups)
  - [Plugin Cards, Notes & Built-in README](#plugin-cards-notes--built-in-readme)
  - [Keyboard Shortcuts (Community Plugins)](#keyboard-shortcuts-community-plugins)
- [Settings & Desktop / Mobile Notes](#settings--desktop--mobile-notes)
- [Videos & Demos](#videos--demos)
- [Development](#development)

---

## Overview

QPS is built around two windows that share your current vault settings:

1. **Installed Plugins** — toggle plugins, organize groups, set startup delays, target Desktop/Mobile platforms, manage Command Palette switch commands, install unofficial plugins from GitHub, and check for updates.
2. **Community Plugins** — browse and search the full Obsidian community catalog with sorting, separate groups, built-in GitHub README viewer, personal notes, translation support, and vault/JSON batch installation.

### Installed Plugins Window

![Installed Plugins main window overview](img/main_window.png)

### Community Plugins Window

![Community Plugins window overview](img/second_window.png)

### Highlights

- Toggle installed plugins individually or in bulk (all plugins or by group, with quick restore).
- **Enable or disable temporarily** for the current session without changing the saved startup state, with a red switch to highlight the temporary override.
- Organize installed and community plugins into **1–6 independent color-coded groups**.
- **Delay plugin activation at startup** per plugin or per group.
- Set **All devices / Desktop only / Mobile only** platform targets per plugin for cloud-synced vaults.
- Add **Command Palette switch commands** (`⇔ switch [plugin name]`) to toggle any plugin via hotkey or palette.
- **Install unofficial plugins directly from GitHub** (standard release files or advanced release ZIP mode).
- Check, cancel, and apply **official and unofficial plugin updates** separately.
- Browse the **Community Plugins catalog** with personal Markdown notes, inline README preview, and **Vault / JSON sync**.
- Hover over any plugin card to use **instant single-key shortcuts** (desktop) or tap the **`⋮` action button** (mobile).

---

## Main Window — Installed Plugins

### Search Bar & Action Toolbar

![Search bar and action toolbar](img/searchbar.png)

- **Search plugins**: filters immediately by plugin name. Check **Author** to include author names in the search.
- **Plugin tools (`⋮`)**: install an unofficial plugin from GitHub, save or install plugin lists, toggle plugins in bulk, manage Command Palette switch commands, or open Obsidian's **Startup time** breakdown.
- **Toggle all plugins** (inside `⋮`): disable all enabled plugins (except QPS itself) while remembering them for one-click restore, or disable enabled plugins in a specific group and restore them later.
- **Community Plugins button** (cloud icon): switch to the Community Plugins catalog window.
- **Updates button** (rocket icon): check, cancel, or apply official and unofficial plugin updates.

### More Actions: Command Palette Switches & GitHub Install

Clicking **`⋮`** (**Plugin tools**) in the top-right toolbar opens additional plugin management tools, including **Toggle all plugins** and **Import / export plugins**:

![Plugin tools menu](img/more_actions_menu.png)

![Toggle all plugins submenu with global and per-group actions](img/toggle_plugins_menu.png)

#### Command Palette Switch Commands

Create dedicated Obsidian commands to enable or disable any installed plugin straight from the Command Palette (or bind a custom Obsidian hotkey to it).

![Plugin switch commands modal](img/plugin_commands_modal.png)

Search for an installed plugin by name or ID, select it, and click **`+`**, or use **`Add switch command to Command Palette`** in any plugin's right-click context menu. Added commands appear in the Command Palette as `Quick Plugin Switcher: ⇔ switch [plugin name]`:

![Switch command in Obsidian Command Palette](img/command_in_palette.png)

> On an incompatible platform target, running a QPS switch command shows a notice instead of toggling the plugin.
>
> A switch command is a [temporary switch](#temporary-switch-session-only): the saved startup state shown by default in QPS does not change, the toggle is red only while the override differs from the saved state, and the saved state is restored at the next Obsidian startup.

#### Install Unofficial Plugin from GitHub

Install plugins from any public GitHub repository—even if they are not listed in Obsidian's official Community Plugins catalog. QPS remembers the repository so you can check for updates later.

![Install unofficial plugin from GitHub modal](img/install_github_modal.png)

- Paste a **Repository URL** (for example `https://github.com/owner/repo`) or enter the **Publisher / GitHub owner** and **Plugin name / repository** separately.
- Paste a URL to fill the other fields automatically, or reuse a repository from the searchable history.
- **Advanced mode: install the release ZIP**: use for plugins that ship extra files, assets, or subfolders beyond the 3 standard release files (`main.js`, `manifest.json`, `styles.css`). QPS validates and extracts the archive (preserving existing `data.json`) and remembers this mode for future updates. Only install plugins from sources you trust.

#### Configure GitHub repository

Right-click any installed unofficial plugin to link it to a public GitHub repository for update checks—useful when QPS could not detect it automatically. **Edit GitHub repository** appears instead when one is already configured.

![Context menu entry Set GitHub repository](img/github_repo_context_menu.png)

![Configure GitHub repository modal](img/configure_github_repo_modal.png)

- **Save & verify** checks that the repository exists and contains the plugin before saving.
- **Clear** (shown only when a repository is configured) removes the link.
- **Advanced mode: update via release ZIP** makes future updates download and extract the release ZIP instead of the standard release files. Only enable it for sources you trust.

#### Show Startup Time

Opens Obsidian's built-in **Startup time** breakdown modal and automatically expands the **Community plugins** section so you can inspect per-plugin load times. Requires **Debug startup time** to be enabled in **Obsidian Settings → General → Advanced**.

### Official & Unofficial Updates

Click the **rocket icon** to manage updates separately for official community catalog plugins and unofficial/GitHub plugins:

![Updates menu for official and unofficial plugins](img/updates_menu.png)

- **Search** checks for newer releases and marks plugins with pending updates (gold double border for official plugins, orange double border for unofficial plugins).
- **Cancel pending** clears all pending update markers for that category (or right-click an individual marked plugin and choose **`Cancel pending update`** to exclude it from bulk apply).
- **Apply** installs pending updates for that category. QPS updates itself last.
- QPS tries to find the repository for installed unofficial plugins. Use **Set GitHub repository** in the context menu to choose it manually (see [Configure GitHub repository](#configure-github-repository)).
- Local development plugins are protected from release updates and require confirmation before uninstalling.

Pending updates use distinct border colors depending on plugin provenance—a **gold double border** for official catalog plugins and an **orange double border** for unofficial/GitHub plugins:

![Pending official plugin updates highlighted with a gold double border](img/official_update_pending.png)

![Pending unofficial plugin update highlighted with an orange double border](img/unofficial_update_pending.png)

### Filters

Use the top-left dropdown to narrow the installed plugin list. Enable **Keep dropdowns last value** in QPS settings (on by default) to preserve your selected filter when reopening the window.

![Installed plugins filter dropdown](img/filters.png)

Available filters:
- **All**, **Enabled**, **Disabled**, **Enabled First**
- **Official Plugins** / **Unofficial Plugins** (based on the loaded Obsidian community catalog)
- **Desktop only** / **Not desktop only** (based on the plugin manifest, not its QPS platform target)
- **With delay** (plugins with an active startup delay)
- **By Group** (adds a group selector dropdown)
- **Hidden** (lists plugins currently hidden via their group)

### Visual Indicators

Plugin cards communicate catalog provenance, startup delays, desktop-only requirements, and platform targets at a glance:

![Plugin card visual indicators legend](img/plugin_indicators.png)

- **Official catalog plugin**: default border and text style.
- **Unofficial / GitHub plugin**: teal border and plugin name.
- **Pending update**: gold double border for official plugins, orange double border for unofficial/GitHub plugins.
- **Startup delay badge**: green number on the toggle showing the delay in seconds.
- **[Temporary switch](#temporary-switch-session-only)**: red toggle background when the current state differs from the saved startup preference.
- **Desktop-only plugin (`ᴰ`)**: superscript `ᴰ` prefix and solid double bottom border (hidden on mobile; desktop settings are retained).
- **Platform target — Desktop** (`Desktop only`): purple dashed bottom border.
- **Platform target — Mobile** (`Mobile only`): green dashed bottom border (greyed/inactive while viewing on desktop).
- **Group membership**: colored dots appear on cards belonging to one or more groups (up to 6 groups).

### Temporary Switch (Session Only)

Try a disabled plugin or pause an enabled one **for the current session**, without changing its saved startup preference. Right-click its card on desktop (or open its action menu on mobile), then choose **Temporary Switch**. The menu offers only the action opposite to the current effective state.

![Annotated menu: Temporary Switch offers Enable temporarily for a disabled plugin](img/temporary_switch_enable.png)

Starting from a plugin with no temporary override:

| Saved state | Command | Now | Next startup (saved preference) |
| --- | --- | --- | --- |
| Disabled | **Enable temporarily** | Enabled | Disabled |
| Enabled | **Disable temporarily** | Disabled | Enabled |

![Annotated temporary state: red toggle, Disable temporarily and Clear temporary state](img/temporary_switch_active.png)

- **Red toggle**: temporary state that differs from the saved one; its position shows whether the plugin is currently enabled.
- **Clear temporary state**: return to the saved state.
- Using the regular toggle returns to normal, saved control.

Desktop shortcuts: **Ctrl+click the switch** to toggle temporarily; hover the switch and press **Delete** to restore the saved state.

> **Command Palette switch commands are the same Temporary Switch.** Running `Quick Plugin Switcher: ⇔ switch [plugin]` (also bindable as an Obsidian hotkey) does not change the plugin's saved startup preference: QPS shows the red toggle only while the temporary state differs from the saved one, and at the next Obsidian startup the saved state takes over again. Run the command a second time to return to the saved state immediately. The switch's starting position after Obsidian loads is not altered by the palette command.


### Startup Delays

Delay specific plugins after Obsidian starts—either per plugin or for an entire group.

![Inline startup delay editor and active delay badge](img/delay_editor.png)

- **Single plugin**: **double-click** the plugin name (or choose **`Set delay (dbl-click)`** in its context menu), type the delay in seconds, and press `Enter`. Enter **`0`** or leave empty to remove the delay.
- **Whole group**: **double-click** a group's colored circle or right-click the group and select **`Set group delay (dbl-click color circle)`** (this overrides individual delays for plugins in that group).
- QPS itself cannot be delayed.

> Delays start when QPS schedules activation after Obsidian’s interface is ready, not when Obsidian launches. Keep QPS enabled so it can start your delayed plugins.

### Context Menu & Platform Targets

Right-click any plugin card on desktop (or tap its action button on mobile) to access per-plugin actions:

![Installed plugin right-click context menu](img/contextmenu.png)

- **Plugin features**: open **Quick info** *(or hover a plugin name and press **`Ctrl` / `Cmd`**)*, official community page, GitHub repo, plugin settings, or Obsidian hotkeys.

![Quick plugin info with version, author and description](img/quick_info.png)

- **Plugin folder (`f`)**: reveal the plugin's folder in your OS file manager (desktop).
- **All devices / Desktop only / Mobile only**: store a platform target in QPS settings without modifying the plugin's manifest. Useful when syncing a vault across desktop and mobile devices—at startup, QPS disables plugins that don't match the current device for the session and enables matching ones (immediately or after their delay).
- **[Temporary Switch](#temporary-switch-session-only)**: enable or disable for this session without changing the saved startup preference.
- **Set / Edit delay (dbl-click)**, **Remove delay** (when configured), **Update plugin**, **Cancel pending update** (when marked for update), **Set / Edit GitHub repository** (for unofficial plugins), **Add switch command to Command Palette**.
- **Add to group (`1`–`6`)** / **Remove from group (`Del`)**.
- **Uninstall plugin** (QPS protects itself from individual disable/uninstall actions).

### Floating Groups Bar

![Floating groups bar](img/groupbar.png)

- Configure **1 to 6 groups** in settings (4 by default). Installed plugins and Community Plugins have separate group sets.
- **Double-click a group name** to rename it (`Esc` cancels).

![Renaming a group inline](img/group_rename.png)

- **Double-click a group's colored circle** to set a shared startup delay for all plugins in that group (`Esc` cancels).

![Setting a shared startup delay inline for a group](img/group_delay.png)

- Hover a group and press **`h`** (or use its context menu) to **hide or show** its plugins (struck-through when hidden).

![Hidden group shown struck-through in the groups bar](img/group_hidden.png)

- **Right-click a group** to open batch group actions:

![Installed plugins group context menu](img/groupcontext.png)

### Keyboard Shortcuts (Installed Plugins)

Hover over a plugin card and press a key (you can toggle the on-screen helper bar in settings under **Show hotkeys line reminder**):

![Installed plugins shortcuts bar](img/shortcuts.png)

| Key / Gesture | Action |
| --- | --- |
| `1`–`6` | Add plugin to group `1`–`6` (up to your configured group count) |
| `Delete` | Remove plugin from group(s) |
| `f` | Open plugin folder (desktop) |
| `g` | Open GitHub repository |
| `Ctrl` / `Cmd` over name | Open quick plugin info |
| `Ctrl` + click on switch | Toggle temporarily |
| `Delete` / `Suppr` over switch | Clear temporary state (restore saved state) |
| `i` | Open official Obsidian community page |
| `s` | Open plugin settings |
| `h` | Open plugin hotkeys in Obsidian |
| Double-click name | Set or clear startup delay |

---

## Second Window — Community Plugins

Click the **cloud button** in the main window to open the Community Plugins browser. QPS caches the catalog and download statistics locally and refreshes them in the background.

### Filters & Sorting

![Community plugins filter dropdown, sort button, invert checkbox and search](img/comfilters.png)

- **Filters**: `All`, `Enabled`, `Installed`, `Not Installed`, `By Group`, `Hidden`, and `With Note`.
- **Sort**: click the sort button for downloads, alphabetical, recently updated, or recently released—plus **`Inv`** to invert the sort direction.
- **Search**: matches plugin **name**, **author**, and **description** with highlighted matches.

### Vault & JSON Sync (Desktop only)

Open **`⋮` → Import / export plugins** in the Installed Plugins window to migrate or replicate plugin setups across vaults:

![Import / export plugins submenu](img/import_export_menu.png)

- **Import plugins from another Vault**: choose a known vault or browse for one (`.obsidian` auto-detected), pick official or unofficial plugins (works offline, nothing pre-selected), choose **Data** per plugin (pre-checked when the source vault has a `data.json`), and sync or override each plugin's **Enable** switch. The **Sync enabled state** toggle pre-fills the switches: on = match the source vault's enabled state and its **startup delay** (if any), off = keep this vault's current enabled state (new plugins arrive disabled, no delay imported). Green **`●`** / hollow **`○`** dots in the **Source** column show each plugin's state in the source vault (including QPS-delayed and platform-bound plugins). After import, a notice points to the rocket button to check for updates and reminds you to restart Obsidian if an imported plugin does not appear.

![Import plugins from another vault modal with Official/Unofficial badges, Source status dots and per-plugin Enable switches](img/import_vault_modal.png)

- **Export only QPS** is a shortcut: a single confirmation dialog (whether QPS is already in the target or not) with a **Plugin data** checkbox, checked by default (greyed out when the source has no `data.json`), then the copy runs straight away — the plugin list never opens. The dialog states the version it installs, or both versions when QPS is already there (`9.4.0 → 9.5.0`, `same version`, or a downgrade warning). Uncheck it to ship the plugin without its settings.
- **Export plugins to another Vault**: copy full selected plugin folders (including ZIP subfolders/assets, excluding `.git` and QPS cache files) into another vault. Shows **Official / Unofficial** tags, version comparison badges (`New`, `Installed`, `Update`, downgrade warning), open-vault warning banner, nothing pre-selected (only QPS itself when the target does not have it yet), a **Data** box on each row plus a **Data for all** master box in the toolbar (per-row boxes are pre-checked when the source has a `data.json`; unchecked keeps any existing target `data.json`) and the **Sync enabled state** toggle.

![Export plugins to another vault modal with open-vault warning, per-plugin Data boxes and Sync enabled state toggle](img/export_vault_modal.png)

- **Save installed plugins to JSON list**: exports a JSON array of installed plugin IDs via the OS save dialog.
- **Install (or Install & enable) plugins from a JSON list**: installs catalog plugins from an exported JSON ID list.

*Note: This submenu is desktop-only and hidden on mobile, since OS file/folder pickers are unavailable on iOS and Android. For vaults synced between desktop and mobile, use the per-plugin **All devices / Desktop only / Mobile only** platform targets instead.*

### Community Groups

Right-click any group in the Community Plugins bar to rename it or run catalog batch operations (install & enable, install, uninstall, or clear group memberships without uninstalling plugins):

![Community plugins group context menu](img/commgroupcontext.png)

### Plugin Cards, Notes & Built-in README

![Community plugin cards with notes and enabled status](img/compluginitems.png)

- **Status indicators**: the purple **Installed** badge marks installed plugins; the green power icon marks enabled plugins.

- **Personal plugin notes**: click the **note button** (or hover a card and press **`n`**) to write notes about any community plugin. Cards with an existing note display a highlighted green note icon:

Use the **With Note** filter to show only plugins with saved notes. Click a card’s **note icon** to open and edit its note:

![Community plugin note opened from its note icon](img/notemodal.png)

  Notes are saved in **Community plugins notes.md**, sorted alphabetically by plugin name. Entries use `# Plugin name (id: plugin-id)` so notes remain linked if a plugin is renamed. Whenever the community window is opened, recognized old titles are converted if needed in the background, without creating a backup. A removable line in the document explains the new format; older titles remain supported. Choose a different folder in settings if needed. Use **Save**, **Cancel**, or **Delete note** to manage your notes. Markdown is supported; use headings level 2 (`##`) or below, since level 1 separates plugin entries.

![Alphabetically sorted plugin notes in the shared Markdown document](img/notes_document.png)

- **Built-in GitHub README viewer**: **double-click** a card or press **`Ctrl`/`Cmd`** while hovering to read the plugin's GitHub README right inside Obsidian. Includes a button to add or edit personal notes, and action buttons that adapt once the plugin is installed:

![Built-in GitHub README modal](img/readme.png)

  If loading fails, use **Retry** or open the GitHub repository.

- **Translation**: select text on a card or inside the README modal and press **`t`** (or use the context menu) to translate it via the external `obsidian-translate` plugin (with a translator configured).

### Keyboard Shortcuts (Community Plugins)

Hover over a community plugin card and press:

![Community plugins shortcuts bar](img/comshortcuts.png)

| Key / Gesture | Action |
| --- | --- |
| `1`–`6` | Add plugin to community group `1`–`6` |
| `Delete` | Remove plugin from group(s) |
| `g` | Open GitHub repository |
| Double-click or `Ctrl` / `Cmd` | Open built-in GitHub README viewer |
| `n` | Open plugin note editor (created on Save) |
| `i` | Open official Obsidian community page |
| `t` | Translate selected text (requires `obsidian-translate`) |

---

## Settings & Desktop / Mobile Notes

### Settings

- **Show hotkeys line reminder**: toggle the desktop shortcut helper strip in both windows.
- **Keep dropdowns last value**: remember your last filter/group selection between sessions.
- **Community plugins notes folder**: select a folder or enter a path such as `Notes/Plugins`. Missing folders are created when you leave the field, with a confirmation notice. Leave empty for the vault root. Existing notes are not moved.
- **Number of groups**: configure **1–6 groups** independently for Installed Plugins and Community Plugins.

### Mobile Support

QPS provides desktop and touch interfaces. Mobile improvements have been tested in desktop emulation; physical Android/iOS validation remains incomplete.

- On mobile, the keyboard shortcut helper strip is hidden and touch menus / **`⋮` action buttons** / double-taps replace right-clicks and hotkeys.
- Native desktop-only plugins (`ᴰ`) are hidden on mobile; their desktop settings are retained. Cross-platform plugins targeted to **Desktop only** remain visible on mobile with their toggle disabled.
- OS file-system actions (open plugin folder, **Import / export plugins** vault/JSON submenu) and Command Palette switch-command creation are desktop-only and hidden on mobile.

---

## Videos & Demos

- **YouTube overview**: [Main presentation](https://youtu.be/-sPDQBTuEkc?si=uUKovOgOgnkdefyI)

### Add Command Palette switch command
![Add switch command demo](gif/add_command_to_plugin.gif)

### Shortcuts helper
![Shortcuts helper demo](gif/shortcuts_helper.gif)

### Startup delay
![Startup delay demo](gif/demo_delay.gif)

### Multi-group management & renaming
![Groups and renaming demo](gif/multi-group-rename.gif)

### Quick overview demo
![Quick Plugin Switcher overview demo](gif/demo.gif)

---

## Development

### Environment Setup

- Run **`yarn install`** to install dependencies.
- For development outside a vault, copy **`.env.example`** to **`.env`** and set **`TEST_VAULT`** to your development vault path.
- If the repository is already inside the vault's plugins folder, builds stay in that folder.

### Managing Vaults (IMPORTANT)

- Use a separate **development vault** to test QPS safely.
- **`TEST_VAULT`** is used by `yarn dev`; **`REAL_VAULT`** is used by `yarn real`.
- Keep local vault paths and API keys in `.env`, which is excluded from Git.

### Available Commands

- **`yarn dev`**: watch the source and rebuild QPS in the development vault's plugins folder.
- **`yarn build`**: type-check and build the plugin in the repository folder.
- **`yarn real`**: build and install QPS in the main vault configured with `REAL_VAULT`.
- **`yarn lint`**: check TypeScript code with ESLint.
- **`yarn check:versions`**: verify that `manifest.json`, `package.json` and `versions.json` agree.

### Tests

- **`yarn test`** runs all test files in `tests/`.
- **`yarn tsx --test tests/platform.test.ts`** runs one test file; replace `platform.test.ts` with the file you want to run.

See [Testing](docs/TESTS.md) for automated checks and manual verification in Obsidian.
