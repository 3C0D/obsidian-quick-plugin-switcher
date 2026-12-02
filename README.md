# Quick Plugin Switcher (QPS)

**Quick Plugin Switcher** simplifies managing your Obsidian plugins—installed, unofficial/GitHub, and community catalog—from two fast, keyboard-friendly windows.

Open QPS at any time from the **ribbon icon** or via the command **`Quick Plugin Switcher: Open modal`**.

## Contents

- [Overview](#overview)
- [Main Window — Installed Plugins](#main-window--installed-plugins)
  - [Search Bar & Action Toolbar](#search-bar--action-toolbar)
  - [Plugin Tools Menu: Installs, Batch Toggles and Utilities](#plugin-tools-menu-installs-batch-toggles-and-utilities)
  - [Save and Install Plugin Lists](#save-and-install-plugin-lists)
  - [Install Unofficial Plugin from GitHub](#install-unofficial-plugin-from-github)
  - [Show Startup Time](#show-startup-time)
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
  - [Community Groups](#community-groups)
  - [Plugin Cards, Menus, Notes & Built-in README](#plugin-cards-menus-notes--built-in-readme)
  - [Keyboard Shortcuts (Community Plugins)](#keyboard-shortcuts-community-plugins)
- [Settings & Desktop / Mobile Notes](#settings--desktop--mobile-notes)
- [Videos & Demos](#videos--demos)
- [Development](#development)

---

## Overview

QPS is built around two windows that share your current vault settings:

1. **Installed Plugins** — toggle plugins, organize groups, set startup delays, target Desktop/Mobile platforms, manage Command Palette switch commands, install unofficial plugins from GitHub, and check for updates.
2. **Community Plugins** — browse and search the Obsidian catalog with sorting, separate groups, a built-in GitHub README viewer, personal notes and translation support. Install catalog plugins from card or group actions.

### Installed Plugins Window

![Installed Plugins main window overview](img/main_window.png)

### Community Plugins Window

![Annotated Community Plugins window overview with numbered legend](img/second_window.png)

### At a glance

QPS combines installed-plugin controls with a searchable Community Plugins catalog. Use groups and filters to organize either list; use the installed-window tools for batch actions, plugin imports, GitHub installs and updates. The sections below explain each workflow once, with the platform-specific shortcuts noted where they apply.

---

## Main Window — Installed Plugins

### Search Bar & Action Toolbar

- **Search** filters the installed list by plugin name; enable **Author** to include author names.
- **Plugin tools (`⋮`)** opens GitHub installation, plugin-list import/export, batch toggles, Command Palette switch commands and Obsidian's Startup time view. Details are below.
- **Cloud button** opens the Community Plugins catalog.
- **Rocket button** opens separate official and unofficial update actions (search, cancel pending, apply).

### Plugin Tools Menu: Installs, Batch Toggles and Utilities

The **`⋮`** menu groups less-frequent actions into two submenus. It is the current home for batch power controls and Vault/JSON import-export; the dedicated buttons shown in older screenshots are no longer on this toolbar.

![Annotated Installed Plugins tools menu with numbered legend](img/main_tools_menu.png)

- **Install unofficial plugin from GitHub** opens the GitHub installer.
- **Save & install plugins** contains the Vault and JSON workflows described below.
- **Toggle plugins** can disable all plugins (except QPS), restore the previously enabled set, or disable/re-enable plugins by group. The available all-plugin action changes with state: **Disable all plugins** when no restore is pending; **Re-enable previously enabled plugins** and **Skip re-enable** while a restore is pending.
- **Manage Command Palette switch commands** opens the command manager.
- **Show startup time** opens Obsidian's startup breakdown; enable **Debug startup time** in **Settings → General → Advanced** first.

![Annotated comparison of Toggle plugins actions before and during a pending restore](img/toggle_plugins_states.png)

### Save and Install Plugin Lists

Use **`⋮` → Save & install plugins** in the Installed Plugins window to move a plugin setup between vaults or save a portable list. These operations match IDs against the Community Plugins catalog; they do not copy plugin folders directly.

![Annotated Save & install plugins submenu with numbered legend](img/save_install_menu.png)

- **From another vault:** choose **Install plugins based on another Vault** or **Install & enable plugins based on another Vault**, then select that vault. QPS skips development folders and installs catalog plugins it can match.
- **JSON:** **Save installed plugins to JSON list** exports installed plugin IDs. Later, choose **Install plugins from JSON list** or **Install & enable plugins from JSON list** and select the exported file.
- **Platform note:** choosing another vault or importing a JSON file is desktop-only. On mobile, JSON export is saved in the vault root.

### Command Palette Switch Commands

Create dedicated Obsidian commands to enable or disable any installed plugin straight from the Command Palette (or bind a custom Obsidian hotkey to it).

![Plugin switch commands modal](img/plugin_commands_modal.png)

Select any installed plugin from the dropdown and click **`+`**, or use **`Add switch command to Command Palette`** in any plugin's right-click context menu. Added commands appear in the Command Palette as `Quick Plugin Switcher: ⇔ switch [plugin name]`:

![Switch command in Obsidian Command Palette](img/command_in_palette.png)

> On an incompatible platform target, running a QPS switch command shows a notice instead of toggling the plugin.

### Install Unofficial Plugin from GitHub

Install plugins from any public GitHub repository—even if they are not listed in Obsidian's official Community Plugins catalog. QPS remembers the repository so you can check for updates later.

![Install unofficial plugin from GitHub modal](img/install_github_modal.png)

- Paste a **Repository URL** (for example `https://github.com/owner/repo`) or enter the **Publisher / GitHub owner** and **Plugin name / repository** separately.
- **Advanced mode: install the release ZIP** downloads the latest release ZIP archive, validates the plugin manifest, ID, paths, and size limits, and extracts the files into the plugin folder (remembering ZIP mode for future updates). Only use this mode with releases you trust.

### Show Startup Time

Opens Obsidian's built-in **Startup time** breakdown modal and automatically expands the **Community plugins** section so you can inspect per-plugin load times. Requires **Debug startup time** to be enabled in **Obsidian Settings → General → Advanced**.

### Official & Unofficial Updates

Click the **rocket icon** to manage updates separately for official community catalog plugins and unofficial/GitHub plugins:

![Updates menu for official and unofficial plugins](img/updates_menu.png)

- **Search** checks for newer releases and marks plugins with pending updates (gold double border for official plugins, orange double border for unofficial plugins).
- **Cancel pending** clears all pending update markers for that category (or right-click an individual marked plugin and choose **`Cancel pending update`** to exclude it from bulk apply).
- **Apply** downloads and installs all pending updates for that category. If Quick Plugin Switcher itself is in the update list, it is always updated last, then reloaded so its window restarts cleanly on the new version.
- For already-installed unofficial plugins without a saved GitHub repository, QPS automatically tries to discover and verify the repository from the plugin's `manifest.json` (`authorUrl` / `author`, confirming an exact `manifest.id` match). You can also configure or override a repository manually via **`Set GitHub repository`** in the plugin's context menu.
- Development plugins (detected locally on desktop when their folder contains `.git`, `package.json`, or `node_modules`) are skipped during update checks, never uninstalled without an explicit confirmation, and protected against being overwritten by a GitHub release install.

Pending updates use distinct border colors depending on plugin provenance—a **gold double border** for official catalog plugins and an **orange double border** for unofficial/GitHub plugins:

![Pending official plugin updates highlighted with a gold double border](img/official_update_pending.png)

![Pending unofficial plugin update highlighted with an orange double border](img/unofficial_update_pending.png)

### Filters

Use the top-left dropdown to narrow the installed plugin list. Enable **Keep dropdowns last value** in QPS settings (on by default) to preserve your selected filter when reopening the window.

![Installed plugins filter dropdown](img/filters.png)

Available filters:
- **All**, **Enabled**, **Disabled**, **Enabled First**
- **Official Plugins** / **Unofficial Plugins** (based on the loaded Obsidian community catalog)
- **By Group** (adds a group selector dropdown)
- **Hidden** (lists plugins currently hidden via their group)

### Visual Indicators

Plugin cards communicate catalog provenance, startup delays, desktop-only requirements, and platform targets at a glance:

![Plugin card visual indicators legend](img/plugin_indicators.png)

- **Official catalog plugin**: default border and text style.
- **Unofficial / GitHub plugin**: teal border and plugin name.
- **Pending update**: gold double border for official plugins, orange double border for unofficial/GitHub plugins.
- **Startup delay badge**: green number on the toggle showing the delay in seconds.
- **[Temporary switch](#temporary-switch-session-only)**: a red toggle marks a runtime state that differs from the saved startup state.
- **Desktop-only plugin (`ᴰ`)**: superscript `ᴰ` prefix and solid double bottom border (automatically disabled on mobile).
- **Platform target — Desktop** (`Run on Desktop`): purple dashed bottom border.
- **Platform target — Mobile** (`Run on Mobile`): green dashed bottom border (greyed/inactive while viewing on desktop).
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

1. **Red toggle** — the current state differs from the saved startup preference. Red marks both temporary activation and temporary deactivation; the toggle position still shows whether the plugin is currently enabled.
2. **Opposite action** — the menu updates after the change. In this example, Smart Print was disabled and is now temporarily enabled, so it offers **Disable temporarily**. Returning to the saved state removes the red marker.
3. **Clear temporary state** — restore the saved state immediately and remove the marker. In this example, Smart Print becomes disabled again. Clear is available only while a temporary override exists.

Using the **regular toggle** also exits temporary mode, but performs a normal saved toggle. Bulk actions clear temporary markers for the plugins they affect. **Ctrl+click directly on the switch** performs a temporary toggle. Hover the switch and press **Delete** (**Suppr** on a French keyboard) to restore the saved state, just like Clear. Without a temporary marker, Delete does nothing on the switch. Over the plugin name, Delete keeps its group-removal action; double-click still edits the startup delay; **`Ctrl` / `Cmd`** opens quick info (scoped to the name input so it never conflicts with Ctrl+click on the switch). Escape keeps its normal modal-closing role.

The switch tooltip stays brief:
- Normal: `Enable/disable. Ctrl+click: temporary.`
- Temporary (example): `Temporary disabled. Saved: enabled. Del: restore.` Here, **Saved** is the startup preference and **Del** means Delete / Suppr.

The temporary command uses Obsidian's runtime-only enable/disable methods: it does not save QPS settings or change the stored enabled preference. The marker lives only in memory.

> **Verification note:** persistence after a later saved toggle of another plugin must be checked in Obsidian, not just in the simulated tests. See the [manual verification procedure](docs/TESTS.md#vérification-manuelle-dans-obsidian).

### Startup Delays

Delay specific plugins after Obsidian starts—either per plugin or for an entire group.

![Inline startup delay editor and active delay badge](img/delay_editor.png)

- **Single plugin**: **double-click** the plugin name (or choose **`Set delay (dbl-click)`** in its context menu), type the delay in seconds, and press `Enter`. Enter **`0`** or leave empty to remove the delay.
- **Whole group**: **double-click** a group's colored circle or right-click the group and select **`Delay group`** (this overrides individual delays for plugins in that group).
- QPS itself cannot be delayed.

> **How startup delays work:** Obsidian loads enabled plugins before QPS initializes, so a delayed plugin is loaded once at startup, unloaded by QPS, and then reloaded after the configured delay (its initial `onload` still runs).

### Context Menu & Platform Targets

Right-click any plugin card on desktop (or tap its action button on mobile) to access per-plugin actions:

![Installed plugin right-click context menu](img/contextmenu.png)

- **Plugin features**: open quick info, official community page, GitHub repo, plugin settings, or Obsidian hotkeys.
- **Plugin folder (`f`)**: reveal the plugin's folder in your OS file manager (desktop).
- **Run on Desktop / Mobile / Both**: store a platform target in QPS settings without modifying the plugin's manifest. Useful when syncing a vault across desktop and mobile devices—at startup, QPS disables plugins that don't match the current device for the session and enables matching ones (immediately or after their delay).
- **[Temporary Switch](#temporary-switch-session-only)**: the menu offers the temporary action and, while active, **Clear temporary state**.
- **Set delay (dbl-click)**, **Update plugin**, **Cancel pending update** (when marked), **Set / Edit GitHub repository** (unofficial plugins), **Add switch command to Command Palette**.
- **Add to group (`1`–`6`)** / **Remove from group (`0`)**.
- **Uninstall plugin** (QPS protects itself from individual disable/uninstall actions).

### Floating Groups Bar

![Installed plugin group bar with actions explained](img/groupbar.png)

- Configure **1 to 6 groups** in settings (4 by default). Installed plugins and Community Plugins have separate group sets.
- **Double-click a group name** to rename it.
- **Double-click a group's colored circle** to set a shared startup delay for all plugins in that group.
- Hover a group and press **`h`** (or use its context menu) to **hide or show** its plugins.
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

![Community plugins filters and sort dropdowns](img/comfilters.jpg)

- **Filters**: `All`, `Enabled`, `Installed`, `Not Installed`, `By Group`, `Hidden`, and `With Note`.
- **Sort**: downloads, alphabetical, recently updated, or catalog order—plus **`Inv`** to invert the sort direction.
- **Search**: matches plugin **name**, **author**, and **description** with highlighted matches.

### Community Groups

The Community Plugins window has its own groups, separate from the installed-plugin groups. Use the group bar to assign and filter catalog plugins; right-click a group for batch install, install & enable, uninstall, or clear-group actions.

![Community Plugins group bar with actions explained](img/community_groupbar.png)

![Annotated Community Plugins group context menu](img/commgroupcontext.png)

### Plugin Cards, Menus, Notes & Built-in README

![Community plugin cards with notes and enabled status](img/compluginitems.png)

Each catalog card has a **`⋮` action menu** for plugin links and actions, plus a separate notes button. On mobile, use the card menu instead of right-clicking.

> **Image to add — Community Plugins:** capture a current card `⋮` menu open, ideally showing the install, README and notes actions.

- **Personal plugin notes:** click the **note button** (or hover a card and press **`n`**) to write notes about any community plugin. Cards with an existing note display a highlighted green note icon:

![Note button indicator with tooltip](img/note_button.png)

![Community plugin note editor modal](img/notemodal.png)

  Notes are stored in a single Markdown file (`Community plugins notes.md`) in your vault root or the folder configured under **Community plugins notes folder** in settings. QPS uses `#` (`H1`) headings to separate plugin entries, so avoid `H1` headings inside note content. Delete all text in a note to remove it.

- **Built-in GitHub README viewer**: **double-click** a card or press **`Ctrl`/`Cmd`** while hovering to read the plugin's GitHub README right inside Obsidian. For plugins that are not installed, **Install & enable** comes first, followed by **Install**; enabling or disabling an installed plugin is done in the main window. The README also provides GitHub Repo, Uninstall, Settings, Hotkeys, and Notes actions:

![Built-in GitHub README modal](img/readme.png)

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
| `n` | Open or create plugin note |
| `i` | Open official Obsidian community page |
| `t` | Translate selected text (requires `obsidian-translate`) |

---

## Settings & Desktop / Mobile Notes

### Settings

- **Show hotkeys line reminder**: toggle the desktop shortcut helper strip in both windows.
- **Keep dropdowns last value**: remember your last filter/group selection between sessions.
- **Community plugins notes folder**: choose where `Community plugins notes.md` is saved (with vault folder autocomplete).
- **Number of groups**: configure **1–6 groups** independently for Installed Plugins and Community Plugins.

### Mobile Support

QPS runs on both **Desktop** and **Mobile** (`isDesktopOnly: false`):

- On mobile, the keyboard shortcut helper strip is hidden and touch menus / **`⋮` action buttons** / double-taps replace right-clicks and hotkeys.
- Desktop-only plugins (`ᴰ`) and Desktop-targeted plugins remain visible on mobile, with their toggle disabled so they cannot be activated on an incompatible device.
- OS file-system actions (open plugin folder, Vault/JSON import dialogs) and Command Palette switch-command creation are desktop-only.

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

### Optional (SASS)
If you add a `styles.scss` file to the `src` folder, it will automatically be converted to CSS when you run commands such as `npm run dev`.

### Environment Setup

- **Development in the plugins folder of your vault:**
  - Set the `REAL` variable to `-1` in the `.env` file. This indicates that you are developing your plugin directly in the plugins folder of your vault.

- **Development outside the vault:**
  - If your plugin's source code is outside the vault, set the `REAL` variable to `0` in the `.env` file. In this case, the necessary files, including `main.js`, will be automatically copied to the vault during development. During the build process, the JS and CSS files will be generated in the folder containing your source code. You can then push to GitHub and create a release directly from this folder using the commands listed below.

### Managing Vaults (IMPORTANT)

- Two vault paths are defined in the `.env` file:
  1. One for your **development vault** to protect your main vault.
  2. One for your **main vault**, where you can perform a real installation.

- Depending on the command executed, the `REAL` variable will take a different value and adapt to the corresponding path.

### Available Commands

- **`npm run dev` and `npm start`**: Used for development in your development vault. `npm start` opens Visual Studio Code, runs `npm install`, and then `npm run dev`, allowing for a quick start from the folder containing the source code.

- **`npm run build`**: Builds the project in the folder containing the source code.

- **`npm run real`**: Equivalent to a traditional installation of the plugin in your main vault. Note: `main.js` is generated via a build.

- **`npm run bacp`**: After development and before creating a release. `b` stands for build, and `acp` stands for add, commit, push. You will be prompted for the commit message.

- **`npm run acp`**: Performs add, commit, push without going through the build step.

- **`npm run version`**: Asks for the type of version update, modifies the relevant files, and then performs an add, commit, push. It makes sense to run this after `bacp`.

- **`npm run release`**: Asks for the release title and creates the release. This command works with the configurations in the `.github` folder. The title can be multiline by using `\n`.
