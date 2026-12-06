# Audit complet QPS — 4 décembre 2026

## Objet, référence et méthode

Ce document remplace comme point de départ l’audit du 2 décembre 2026 (`docs/AUDIT_PLUGIN_2026-12-02.md`, conservé pour l’historique). Il rassemble :

- une relecture intégrale et fraîche de tous les fichiers `src/**/*.ts`, des configurations (`manifest.json`, `package.json`, `tsconfig.json`, `eslint.config.mts`, `.prettierrc`, `scripts/esbuild.config.ts`, `scripts/constants.ts`), des workflows CI/Release et des documents de `docs/` (dont `CHANGEMENTS_FUTURS.md`) ;
- la vérification au **4 décembre 2026** des recommandations officielles Obsidian, du plugin officiel `eslint-plugin-obsidianmd` (`0.6.0`), du registre npm (`obsidian@1.16.0`, `obsidian-typings@6.64.0`) et des sources officielles `obsidianmd/obsidian-api` (`CHANGELOG.md` et `obsidian.d.ts`, jusqu’à la **v1.16.0**) ;
- le recoupement critique avec l’audit ouvert dans la **PR #40** (`docs/AUDIT_2026-12-04.md` sur une autre branche, non fusionnée à cette date) : les points pertinents et vérifiés dans le code y ont été intégrés, et les inexactitudes ont été corrigées (voir §2).

**Référence de travail :**

- Version du plugin : **`9.5.0`** (`minAppVersion: "1.5.7"`, `isDesktopOnly: false`).
- Commit de base : `1a21631` (fusionné dans `master` via la PR #39).
- **Important :** ce commit n’ajoute que le présent document d’audit ; aucun fichier de code n’a encore été modifié.

### Ce qui n’a pas été exécuté ou reste à vérifier en conditions réelles

- `node_modules` n’étant pas installé dans l’environnement au moment de la rédaction, `yarn build`, `yarn lint` et les 17 suites `yarn test:*` n’ont pas été relancés pour ce document (ils le seront à chaque commit de code).
- **Obsidian graphique, thème clair/sombre, Windows physique, iOS/Android, synchro réelle :** hors environnement automatique, à valider manuellement côté mainteneur.
- **Points à confirmer à l’usage ou au moment du correctif :**
  - exposition éventuelle d’un `Notice` global dans les versions récentes d’Obsidian lorsque l’import manque (**B1**) ;
  - effet de bord exact de `app.setting.openTabById(id)` sur l’onglet actif en arrière-plan dans Obsidian 1.15/1.16 (**B11**) ;
  - comportement interne de `fflate` si un ZIP malveillant falsifie `originalSize` dans son en-tête (**R12**) ;
  - raison exacte pour laquelle `eslint` (`import/no-cycle`) peut rester silencieux alors que 7 cycles directs existent (probable résolution des imports avec extension `.ts` explicite — à vérifier une fois les dépendances installées) ;
  - statut de QPS vis-à-vis du répertoire communautaire officiel d’Obsidian.

---

## 1. Ce qui est déjà très bien fait (à préserver)

- **Hygiène TypeScript et sécurité DOM :** zéro `innerHTML` / `outerHTML` / `insertAdjacentHTML`, zéro `: any` / `as any` / `@ts-ignore` / `@ts-expect-error` / `eslint-disable` dans tout `src/` ; `strictNullChecks` et `noImplicitAny` actifs ; zéro `Array#contains` / `String#contains` ; pas de `console.log` bruyants en fonctionnement normal (seul `console.table` derrière `qpsDebugStartup`).
- **API Obsidian déjà bien utilisées :** `requestUrl` (pas de `fetch`), `AbstractInputSuggest`, `normalizePath`, `debounce`, `Setting` / `Menu` / `Notice`, `MarkdownRenderer` + `Component`, `vault.configDir` (depuis M3).
- **Cache communautaire séparé (`src/catalog.ts`) :** migration prudente de l’ancien `data.json`, écriture atomique par fichier temporaire + double relecture de vérification avant nettoyage.
- **Protection des réglages (`src/settings_normalization.ts`) :** copie de sauvegarde exacte (`data-before-repair-*.json`) avant réparation ; abandon si la sauvegarde échoue.
- **Petits modules récents exemplaires :** `platform_policy.ts`, `temporary_switch.ts`, `plugin_batch.ts`, `readme_loader.ts`, `plugin_repository.ts`, `plugin_id.ts`, `repository_history.ts` — courts, autonomes, faciles à tester sans Obsidian.
- **Protections ZIP (`src/plugin_zip.ts`) :** validation complète avant écriture, exclusion des fichiers d’état (`data.json`, `community-catalog.json`) à la racine, restauration des fichiers écrasés en cas d’erreur.
- **Corrections récentes cochées dans l’audit du 2 décembre** (I2, I3, I4, M2, M3, M4, M5, M6, H1, 1re étape de M1) : globalement sobres et bien menées, malgré quelques angles morts listés en §4.

---

## 2. Recoupement avec l’audit de la PR #40 (`docs/AUDIT_2026-12-04.md`)

### Éléments utiles vérifiés et repris ici

1. **Sauvegardes silencieuses dans `ConfigureGitHubRepoModal` (boutons « Clear » et « Save & verify »)** — `src/secondary_modals.ts:796-859`, plus `catch` de sécurité sur le bouton « Install plugin » (`src/secondary_modals.ts:451`). Même motif que la branche « même auteur » (`B14`).
2. **Précision sur `DataAdapter.getFullPath` (`src/types/global.d.ts:8`)** — déclaré obligatoire sur tout `DataAdapter` au lieu d’être protégé par `instanceof FileSystemAdapter` (ex-**I6**, `R15`), plus rappel prudent que la dépréciation d’`electron.remote` reste un risque futur à surveiller (non démontré aujourd’hui).
3. **Liste complète des documents en retard** — en plus de `docs/GUIDE_AGENT_IA.md`, les fichiers `docs/TESTS.md`, `docs/CONFIGURATION_PLUGIN_OBSIDIAN.md`, `docs/FONCTIONNALITES.md` et `docs/README.md` indiquent encore 4/6 suites ou la version `8.2.1` (`C6`).
4. **Rappel explicite de la checklist officielle pour `Vault.process()`** — éviter `Vault.modify()` sur les fichiers modifiés en arrière-plan (`B9`).
5. **Contrôle Prettier rapporté par la PR #40** — `yarn prettier` signalerait **47 fichiers** non conformes (constat à confirmer lors de la session finale de maintenance `C7`).
6. **Point confirmé non critique (`delete ...unofficialPluginZipMode[pluginId]`)** — `src/main.ts:203` et `src/modal_utils.ts:703` sont déjà garantis objet par `normalizeSettingsData()` ; une garde `??= {}` reste purement cosmétique (`C5`).

### Affirmations de la PR #40 corrigées après vérification du code

- **Cycles d’imports :** la PR #40 affirmait qu’il n’y avait plus de cycles d’imports. En réalité, **7 boucles directes d’imports runtime** existent toujours dans `src/` (listées en §5).
- **Suivi des modales :** la PR #40 affirmait que `trackModal`/`untrackModal` couvrait toutes les modales. En réalité, `TranslateModal` (`src/translate.ts:84`) et `VaultChooser` (`src/vault_chooser.ts:54`) ne sont pas suivies (`R5`).
- **Version de l’API Obsidian :** la PR #40 s’est limitée aux typings locaux (`obsidian@1.12.3`) sans vérifier `obsidian@1.16.0` (publique `1.15.1`), manquant les dépréciations 1.13+.
- **Bugs non repérés par la PR #40 :** `B1` à `B8`, `B10` à `B13`, `R1` à `R10`, regex *lookbehind* mobile, point final manquant dans `manifest.json`, `.github/workflows/release.yml`, `target: 'esNext'`, et `getManifest()` inutilisé.

---

## 3. Évolution de l’API Obsidian (`1.5.7` → `1.16.0`) et conformité

- `yarn.lock` est verrouillé sur **`obsidian@1.12.3`** et **`obsidian-typings@5.18.0`**.
- Au 4 décembre 2026 sur npm : **`obsidian@1.16.0`** (early access du 2 déc. 2026 ; dernière publique **`1.15.1`** du 12 nov. 2026), **`obsidian-typings@6.64.0`**, et **`eslint-plugin-obsidianmd@0.6.0`** (linter officiel compatible avec `eslint@10.1.0`).

| API / élément | Version Obsidian | Impact dans QPS |
| --- | --- | --- |
| `Vault.process()` | Depuis **1.1.0** | Utilisable sans relever `minAppVersion` pour les notes (`B9`). |
| `Vault.getAllFolders()` | Depuis **1.6.6** | Remplace `getAllLoadedFiles()` dans `src/suggester.ts:10` (repli possible si `minAppVersion` reste en `1.5.7`). |
| `window.open(url, '_external')` | Depuis **1.9.0** | Ouvre les liens GitHub / communautaires dans le vrai navigateur même avec le Web viewer intégré (`src/modal_components.ts:630, 635`). |
| `ButtonComponent` spinner auto | Depuis **1.9.0** | Indicateur de chargement automatique si `onClick` retourne une `Promise`. |
| `SettingGroup` / `SettingTab.icon` | Depuis **1.11.0** | Optionnel (cosmétique dans les réglages). |
| **`ButtonComponent.setWarning()` déprécié** | **1.13.0** | Remplacé par **`setDestructive()`** (`src/secondary_modals.ts:799, 935`). *`MenuItem.setWarning(true)` n’est **pas** déprécié.* |
| **`SliderComponent.setDynamicTooltip()` déprécié** | **1.13.1** | La valeur est désormais toujours affichée à côté (`src/settings.ts:180`). |
| **`SettingTab.display()` déprécié** | **1.13.0** | **À conserver** tant que `minAppVersion < 1.13.0` (et vu la logique de confirmation sur les curseurs et le dossier au `blur`). |
| `ConfirmationModal` / `Setting.setErrorMessage()` | Depuis **1.13.0** | Utiles seulement si `minAppVersion >= 1.13.0`. |
| `window.setTimeout` | **1.15.1** | Recommandé plutôt que `activeWindow.setTimeout` (QPS le fait déjà dans `main.ts`). |
| Gestion des plugins (`app.plugins`) | **1.16.0** | **Toujours aucune API publique officielle** (vérifié dans `obsidian.d.ts` 1.16.0). L’isolation dans une petite façade reste donc la meilleure pratique. |

### Écarts aux recommandations officielles Obsidian

- **`manifest.json` :** `description` sans point final `.`.
- **Regex *lookbehind* mobile (`src/readme.ts:141`) :** `content.split(/(?<=\n)/)` — signalé par `obsidianmd/regex-lookbehind`, remplaçable par le même découpage ligne par ligne que `src/community_notes.ts`.
- **ID de commande (`src/main.ts:371`) :** `'quick-plugin-switcher-modal'` répète l’ID du plugin. **Attention :** le renommer casserait les raccourcis clavier déjà configurés par les utilisateurs — à laisser tel quel sauf décision contraire.
- **Styles inline (`.style.*`, 14 occurrences)** : préférer des classes CSS hors valeurs vraiment dynamiques.
- **Majuscules UI (*Sentence case*)** : plusieurs libellés mélangent minuscules et Title Case (`open context-menu`, `no selection`, `reset to disable`, `Enabled First`, `By Group`, `Official Plugins`, `Not Installed`, `Temporary Switch`, `HotKeys`…).
- **`globalThis` (`src/main.ts:137`)** : `eslint-plugin-obsidianmd` préfère `window` (`no-global-this`).
- **`document.*` global (9 occurrences)** : moins propre en cas de fenêtre Obsidian détachée (*pop-out*).
- **Politiques du répertoire communautaire officiel :**
  - les plugins publiés sur le répertoire officiel ne doivent pas s’installer ni se mettre à jour eux-mêmes (`finishSelfPluginUpdate` dans `src/plugin_updates.ts`) ;
  - l’usage réseau (GitHub) et l’accès aux fichiers hors coffre (import/export desktop) doivent être explicitement documentés dans `README.md`.

---

## 4. Catalogue complet des constats

### Priorité A — Bugs et risques concrets

| ID | Emplacement | Résumé simple |
| --- | --- | --- |
| **B1** | `src/main.ts:4, 349, 366` | `new Notice(...)` utilisé en cas d’échec d’un plugin différé **sans importer `Notice`** depuis `'obsidian'` (masqué par `scripts/test-startup.ts` qui injecte un faux `Notice` via `new Function`). |
| **B2** | `src/main_modal.ts:722-742`, `src/community-plugins_modal.ts:843-866` | Retirer un plugin d’un groupe masqué avec la touche **`Delete`** ne recalcule pas `hidden` (même bug que l’ancien I4, laissé sur le raccourci clavier). |
| **B3** | `src/plugin_updates.ts:687` | Les mises à jour officielles s’exécutent **toutes en parallèle** (`Promise.allSettled`), provoquant des appels concurrents à `installedUpdate()`, `saveSettings()` et `reOpenModal()`, et un risque de rate-limit GitHub. À passer en séquence comme les non officielles. |
| **B4** | `src/community_sync.ts:9-16, 215` | `installFromList()` et `installPluginFromOtherVault()` lisent `settings.commPlugins` sans appeler `await modal.plugin.ensureCatalog()` avant : risque d’importer « 0 plugin » silencieusement si le cache n’est pas encore chargé. |
| **B5** | `src/context_menus.ts:348` | `menu.addItem(async (item) => ...)` est **asynchrone** dans une API Obsidian **synchrone** : le menu peut s’afficher avant la construction du sous-menu `Plugin features` (alors que `ensureCatalog()` vient déjà d’être appelé). |
| **B6** | `src/modal_components.ts:589` | `hasKeyStartingWith(pluginCommands, item.id)` oublie le `:` final : un plugin `notes` peut détecter comme siens les raccourcis de `notes-sync:open`. |
| **B7** | `src/groups.ts:355-409`, `src/community-plugins_modal.ts:824` | `uninstallAllPluginsInGroup()` n’exclut pas QPS (qu’on peut ajouter dans un groupe communautaire) et ne demande **aucune confirmation** quand le groupe ne contient pas de plugin de dev. |
| **B8** | `src/community-plugins_modal.ts:664` | `CPModal.onClose()` est `async` et appelle `installedUpdate()` sans `try/catch` : en cas d’erreur, la fenêtre principale ne se rouvre pas. |
| **B9** | `src/community_notes.ts:9, 114, 187` | *(Ex-I1/A2, différé — accord requis.)* Le fichier partagé `Community plugins notes.md` est réécrit via `vault.modify()` au lieu de `vault.process()`, écrasant toute édition concurrente. De plus `updateNotes()` oublie `.trim()` sur `commPluginsNotesFolder`, et `reopenModals()` appelle `modal.onOpen()` sans gestion d’erreur. |
| **B10** | `src/settings.ts:29, 191` | `lastConfirmedValues` n’est initialisé qu’au constructeur (jamais rafraîchi à la réouverture) ; les deux curseurs partagent **un seul** `debounce` (bouger les deux en < 600 ms perd le premier) ; pas de méthode `hide()` pour annuler le `debounce` et fermer `FolderSuggest`. |
| **B11** | `src/context_menus.ts:102`, `src/secondary_modals.ts:1179` | `openTabById(id)` est appelé juste pour savoir si un plugin a un onglet de réglages, ce qui peut changer l’onglet actif en arrière-plan. *(À vérifier : lecture directe de `pluginTabs` préférable.)* |
| **B12** | `src/context_menus.ts:134-141`, `src/groups.ts:204, 348-352` | Sur desktop, le clic droit sur un nom de groupe passe `.qps-groups-name` (le nom) au lieu de `.qps-circle-title-group` (la pastille) : « Set group delay » remplace le texte du nom par le champ numérique. En plus, si `span` est absent en mode installé, `groupMenu()` bascule silencieusement dans `groupMenuCPM()` (menu communautaire). |
| **B13** | `src/plugin_commands.ts:32-63` | `addCommandToPlugin()` capture l’objet `pluginItem` en closure (périmé après `installedUpdate()` ou changement de cible Desktop/Mobile). De plus, la bascule Command Palette (uniquement en mémoire) n’est pas enregistrée dans `temporary_switch.ts`. |
| **B14** | `src/secondary_modals.ts:451, 550, 796-859` | Sauvegardes silencieuses sans `try/catch` ni restauration en mémoire dans `AddGitHubPluginModal` (branche « même auteur » + bouton « Install plugin ») **et** `ConfigureGitHubRepoModal` (boutons « Clear » et « Save & verify », *repris de la PR #40*). |

### Priorité B — Robustesse, confort d’utilisation, mobile et performance

| ID | Emplacement | Résumé simple |
| --- | --- | --- |
| **R1** | `src/modal_components.ts:224` | Le bouton « Browse community plugins » attend la requête réseau *avant* de fermer `QPSModal` et d’ouvrir `CPModal`, donnant l’impression de geler si Internet est lent alors que le cache local existe. |
| **R2** | `src/modal_components.ts:677`, `src/community_sync.ts:81, 89` | Le menu « Save & install plugins » est affiché sur mobile alors que les imports sont desktop-only ; sur desktop, une erreur d’écriture JSON n’affiche aucune `Notice` ; sur mobile, exporter deux fois le même jour échoue car `installed-plugins-YYYY-MM-DD.json` existe déjà (`vault.create`). |
| **R3** | `src/context_menus.ts:276, 595`, `src/groups.ts:60, 327` | Les menus affichent `Remove from group (0)` au lieu de **`(Del)`** ; `groupMenuCPM` cache « Show/hide group content » sur desktop ; le compteur total `By Group` communautaire compte aussi les plugins retirés du catalogue (`Object.keys(settings.commPlugins).length`). |
| **R4** | `src/styles.css` | Aucune règle `.theme-light` ; `.qps-official-plugin input` force un texte très pâle (`rgba(193, 205, 226, 0.98)`), risquant d’être quasi illisible sur thème clair. |
| **R5** | `src/translate.ts:50, 84`, `src/vault_chooser.ts:54` | `TranslateModal` et `VaultChooser` ne sont pas suivies par `trackModal`/`untrackModal` (restent ouvertes si QPS est déchargé) ; `translate.ts` peut planter si `plugin.loadData()` renvoie `null`. |
| **R6** | `src/groups.ts:711`, `src/modal_utils.ts:352, 909`, `src/context_menus.ts:465` | Petits minuteurs restants (`editGroupName`, `pressDelay`, `focusSearchInput`, `window.setTimeout(..., 0)`) non rattachés au cycle de vie (`scheduleModalInteraction` / garde `isUnloading()`). |
| **R7** | `src/modal_components.ts:184-191` | `checkbox()` place `cls: 'qps-invert-button'` **dans `attr`**, créant un attribut HTML littéral `cls="..."` au lieu d’une classe CSS `class="..."`. |
| **R8** | `src/plugin_updates.ts:522` | En cas d’échec d’une mise à jour non officielle ZIP, la restauration appelle `enablePluginAndSave()`, écrasant une éventuelle bascule temporaire. |
| **R9** | `src/main.ts:535, 550` | La fusion `{ ...installed[key], ...manifests[key] }` ne supprime jamais `isDesktopOnly: true` si un manifest mis à jour retire ce champ optionnel. |
| **R10** | `src/main.ts:555`, `src/community-plugins_modal.ts`, `src/catalog.ts:112` | `installedUpdate()` sauvegarde `data.json` à chaque ouverture même sans changement ; `CPModal.onOpen()` calcule `getCommunityPluginState()` deux fois ; `toIdList()` fait `!ids.includes(...)` en O(n²). |
| **R11** | `src/**/*.ts` | Mélange entre `app.isMobile` (25 occurrences) et `Platform.isMobile` : à unifier. |
| **R12** | `src/plugin_zip.ts` | *(Ex-H3.)* Cas limites ZIP : noms réservés Windows (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`), points/espaces finaux, caractères interdits ; limites connues sur liens symboliques, RAM sur gros ZIP et `originalSize` dans `fflate`. |
| **R13** | `src/main.ts:675` | *(Ex-I5, différé — accord requis.)* `onExternalSettingsChange()` recharge les données sans reconstruire commandes/minuteurs actifs : afficher une `Notice` invitant à recharger QPS quand les ressources actives diffèrent. |
| **R14** | `src/main_modal.ts:719`, `src/community-plugins_modal.ts:229, 839`, `src/main.ts:371`, `src/modal_components.ts:731` | Appels async sans `.catch()` (`KeyToSettingsMap[keyPressed]()`, commande/ruban) ; garde `!this.containerEl.isConnected` manquante juste après `await plugin.ensureCatalog()` ; `groups[i].hidden` sans `?.` dans `hideOnCLick`. |
| **R15** | `src/types/global.d.ts:8`, `src/modal_utils.ts:137, 143, 432, 480`, `src/community_sync.ts`, `src/vault_chooser.ts` | *(Ex-I6, précision reprise de la PR #40.)* Retirer l’augmentation globale `DataAdapter.getFullPath`, utiliser `instanceof FileSystemAdapter`, et centraliser `window.electron?.remote` / `window.require` dans une petite façade. |

### Priorité C — Build, CI, code mort, documentation et `CHANGEMENTS_FUTURS.md`

- **C1 — `.github/workflows/release.yml` :** utilise `yarn install` sans `--frozen-lockfile`, ne lance ni `yarn lint` ni les tests avant publication, et définit `artifactErrorsFailBuild: false`.
- **C2 — `scripts/esbuild.config.ts:104` :** `target: 'esNext'` (préférer une cible explicite comme `es2022`, alignée sur `tsconfig.json`).
- **C3 — Garde-fou `preversion` (`docs/CHANGEMENTS_FUTURS.md`) :** bloquer `yarn version` en renvoyant vers `yarn v` / `yarn update-version`.
- **C4 — Script agrégateur `yarn test:all`** dans `package.json` pour exécuter les 17+ suites d’une commande.
- **C5 — Code mort et petites duplications :**
  - `getManifest()` inutilisé (`src/github_api.ts:276`) ;
  - `'quick-plugin-switcher'` écrit en dur 11 fois au lieu de `SELF_PLUGIN_ID` ;
  - bloc ZIP dupliqué mot pour mot entre `src/secondary_modals.ts` et `src/plugin_updates.ts` ;
  - parseur de blocs de code Markdown dupliqué entre `src/community_notes.ts` et `SeeNoteModal` ;
  - validation de réglages dupliquée entre `src/settings_normalization.ts` et `src/main.ts` (vers ligne 657) ;
  - commentaire orphelin en bas de `src/plugin_updates.ts:834`, variable redondante `desktopOnlyOff = platformOff` (`src/main_modal.ts:507`), faute de casse `hideOnCLick` → `hideOnClick`, garde cosmétique optionnelle `??= {}` sur `delete ...unofficialPluginZipMode[pluginId]` (`src/main.ts:203`, `src/modal_utils.ts:703`, confirmée non critique).
- **C6 — Documentation désynchronisée** *(liste consolidée avec la PR #40)* : `docs/GUIDE_AGENT_IA.md` (validation dépôts, notes H1, menu `Save & install`, nombre de suites), `docs/TESTS.md` (6/5 → 17 suites), `docs/CONFIGURATION_PLUGIN_OBSIDIAN.md` (4 → 17 suites), `docs/FONCTIONNALITES.md` (`8.2.1` → `9.5.0`, cache catalogue dans `community-catalog.json`), `docs/README.md` (`8.2.1` → `9.5.0`), et `scripts/audit-plugin.ts` (ancien snapshot).
- **C7 — Session finale de maintenance (`docs/CHANGEMENTS_FUTURS.md`, ex-H2) :**
  1. `yarn upgrade` (en conservant `latest` / `*`, passage `obsidian` → `1.16.0`, `obsidian-typings` → `6.64.0`, etc.) + adaptation des API dépréciées + évaluation/ajout d’`eslint-plugin-obsidianmd` ;
  2. formatage global `yarn prettier:fix` (commit dédié, seul — ~47 fichiers d’après la PR #40) ;
  3. activation de `yarn prettier` dans `.github/workflows/ci.yml` (commit dédié).

---

## 5. Plan de refactorisation propre (sans surfactoriser)

### État actuel mesuré

- **30 fichiers à plat** dans `src/`, dont 5 gros fichiers cumulant plus de 5 100 lignes (`secondary_modals.ts` 1 423, `modal_components.ts` 1 012, `modal_utils.ts` 996, `community-plugins_modal.ts` 898, `groups.ts` 863).
- **7 boucles directes d’imports runtime** :
  - `src/community_notes.ts` ↔ `src/secondary_modals.ts`
  - `src/context_menus.ts` ↔ `src/groups.ts`
  - `src/context_menus.ts` ↔ `src/modal_components.ts`
  - `src/groups.ts` ↔ `src/modal_components.ts`
  - `src/groups.ts` ↔ `src/modal_utils.ts`
  - `src/modal_components.ts` ↔ `src/modal_utils.ts`
  - `src/modal_components.ts` ↔ `src/secondary_modals.ts`
- **Globaux mutables** `Groups` et `GroupsComm` dans `src/types/variables.ts`.

### Cible simple en 4 sous-dossiers (règle : `types` → `domain` → `services` → `ui` → `main.ts`)

```text
src/
  main.ts                     # Point d'entrée léger (cycle de vie, commandes, wrappers)
  types/                      # variables.ts, global.d.ts
  settings/                   # settings_tab.ts, settings_normalization.ts
  domain/                     # Règles pures sans UI ni Obsidian (testables par vrai import)
    plugin_id.ts
    plugin_repository.ts      # (déjà extrait)
    platform_policy.ts
    temporary_switch.ts
    plugin_batch.ts
    repository_history.ts
    readme.ts / readme_loader.ts
    notes_parser.ts           # Parseur unique H1 / blocs de code
    groups_state.ts           # Règles pures de groupes (hidden, sélection, sans globaux mutables)
  services/                   # Réseau, fichiers, ZIP, API Obsidian
    desktop_bridge.ts         # Façade instanceof FileSystemAdapter + Electron/Node (ex-I6)
    obsidian_plugins.ts       # Petite façade typée autour de app.plugins
    catalog.ts
    github_api.ts
    plugin_zip.ts
    dev_plugins.ts            # Détection dossiers de dev
    plugin_operations.ts      # File unique (singleton) + install/uninstall
    github_install.ts         # Flux métier installation GitHub + helper ZIP partagé
    plugin_updates.ts
    plugin_commands.ts
    community_notes.ts
    community_sync.ts
    translate.ts
  ui/                         # Fenêtres, menus et composants visuels uniquement
    installed_modal.ts        # (ex main_modal.ts)
    community_modal.ts        # (ex community-plugins_modal.ts)
    shared_modal_ui.ts        # Écouteurs, barre de groupes, pastilles (fin des doublons)
    toolbar_components.ts     # Barre de recherche, boutons, menu Power
    context_menus.ts
    group_menus.ts
    confirm_modal.ts          # Casse les cycles liés aux confirmations
    github_modals.ts          # AddGitHubPluginModal + ConfigureGitHubRepoModal
    readme_modal.ts
    note_modal.ts             # Casse le cycle avec community_notes.ts
    misc_modals.ts            # Description + commandes palette
    suggester.ts
    vault_chooser.ts
  styles.css
```

Les tests existants fondés sur `new Function()` seront conservés durant la transition puis progressivement remplacés par de **vrais imports** (**M7**), afin d’éviter qu’un import manquant comme `Notice` (**B1**) puisse passer inaperçu.

---

## 6. Suivi et ordre d’exécution (1 point = 1 commit)

Une case n’est cochée qu’après modification, vérifications automatiques exécutées et commit dédié.

### Phase 0 — Documentation
- [x] **0.** Synchroniser la documentation en retard (`TESTS.md`, `CONFIGURATION_PLUGIN_OBSIDIAN.md`, `FONCTIONNALITES.md`, `GUIDE_AGENT_IA.md`, `docs/README.md`) (`C6`).

### Phase 1 — Bugs et robustesse (avant de déplacer les fichiers)
- [x] **1.** Importer `Notice` dans `src/main.ts` (`B1`).
- [x] **2.** Touche `Delete` : recalculer `hidden` + corriger l’indice de menu `(0)` → `(Del)` (`B2`, `R3`).
- [x] **2 bis.** Alignement du filtrage des plugins masqués dans `CPModal` sur `QPSModal` (masqués partout sauf dans `Hidden` et `By Group`).
- [x] **3.** Raccourcis clavier (`:` manquant) + sous-menu desktop `Plugin features` synchrone (`B6`, `B5`).
- [x] **4.** Clic droit desktop « Set group delay » sur `.qps-circle-title-group` + garde `groupMenu()` (`B12`).
- [x] **5.** Désinstallation d’un groupe : protéger QPS + demander confirmation + griser les entrées de menus de groupes sans action applicable (`B7`).
- [x] **6.** Mises à jour officielles séquentielles (`B3`).
- [x] **6 bis.** Préservation de l’état en mémoire et des bascules temporaires lors des mises à jour (ZIP, non officielles, officielles), remplacements de dépôt et changements de délai (`R8`).
- [x] **7.** Import/export JSON & autre coffre : `ensureCatalog()` + notice catalogue absent, `Notice` d’erreur d’export desktop, et passage complet de *Save & install plugins* (import **et** export) en desktop-only (masqué sur mobile + suppression de la branche `vault.create` + note `README.md`) (`B4`, `R2`).
- [x] **7 bis.** Auto-détecter `.obsidian` côté **import** depuis un autre coffre (`src/community_sync.ts`), entrée unique **Import plugins from another Vault** avec modal symétrique à l’export (copie dossiers officiels/non officiels, option *Copy plugin data*, badges `Official`/`Unofficial`, *Sync enabled state* + switch individuel *Enabled*, notice icône fusée), et sous-menus `⋮` renommés en **Import / export plugins** et **Toggle all plugins**. *(Clarification éventuelle des imports JSON conservée si besoin.)*
- [x] **8.** Sauvegardes protégées avec restauration dans `AddGitHubPluginModal` et `ConfigureGitHubRepoModal` (`B14`).
- [x] **9.** Command Palette : relire `settings.installed[id]` à l’exécution + lien avec `temporary_switch.ts` (`B13`).
- [x] **10.** Onglet Réglages : rafraîchir `lastConfirmedValues`, un `debounce` par curseur, nettoyage `hide()` (`B10`).
- [x] **11.** Résilience fenêtres & erreurs async : `CPModal.onClose()`, garde `isConnected` après `ensureCatalog()`, bouton Communauté non bloquant, `KeyToSettingsMap` / commande / ruban, suivi `TranslateModal` / `VaultChooser` + garde `loadData()` null, `groups[i]?.hidden` (`B8`, `R1`, `R5`, `R14`).
- [ ] **12.** Petits angles morts : minuteurs restants (`editGroupName`, etc.), classe `qps-invert-button` hors `attr`, retrait de `isDesktopOnly` absent du manifest, vérification lecture seule d’onglet réglages (`R6`, `R7`, `R9`, `B11`), « Show/hide group content » sur `groupMenuCPM` desktop et compteur officiel `By Group` (`R3`).
- [ ] **12 bis.** Cohérence des menus et boutons (`src/context_menus.ts`, `src/groups.ts`, `src/modal_components.ts`, `src/secondary_modals.ts`) :
  - vérifier les options actuellement masquées/supprimées qui gagneraient à être **grisées** (`setDisabled(true)`) selon leur disponibilité (comme dans les menus de groupes) ;
  - **modal README (`src/secondary_modals.ts:1174-1201`) :** ajouter un bouton **`Enable`** quand le plugin est installé mais désactivé, et renommer **`Options`** → **`Settings`** *(cohérent avec la 1re fenêtre et `Hotkeys` juste à côté)* ;
  - **menu carte Communauté (`src/context_menus.ts:233-248`) :** ajouter une 3e entrée **`Enable plugin`** quand le plugin est installé mais désactivé *(grisée sinon)*.
- [ ] **13.** *(Accord requis)* Notes concurrentes via `Vault.process()` + `.trim()` unifié + `reopenModals()` protégé (`B9` / ex-I1).
- [ ] **14.** *(Accord requis)* Notification en cas de changement externe des réglages (`R13` / ex-I5).
- [ ] **15.** Contraste thème clair (`src/styles.css`) + gains à l’ouverture (`installedUpdate` conditionnel, `getCommunityPluginState` unique, `toIdList` avec `Set`) (`R4`, `R10`).
- [ ] **16.** Garde-fous ZIP Windows et vérification `fflate` (`R12` / ex-H3).

### Phase 2 — Conformité Obsidian
- [ ] **17.** Point final `manifest.json`, retrait du *lookbehind* (`src/readme.ts`), `globalThis` → `window`, uniformisation `Platform.isMobile`, styles inline → classes CSS, `SELF_PLUGIN_ID` partout, `Vault.getAllFolders()`, `window.open(..., '_external')` (selon `minAppVersion`), *Sentence case* optionnel.

### Phase 3 — Refactorisation progressive (M1 + M7)
- [ ] **18.** Extraction de l’installation GitHub (`github_install.ts`) + mutualisation du bloc ZIP avec `plugin_updates.ts` + tests directs.
- [ ] **19.** Extraction du parseur de notes (`notes_parser.ts`) et des règles pures de groupes (`groups_state.ts`, fin des globaux mutables `Groups`/`GroupsComm`).
- [ ] **20.** Extraction `dev_plugins.ts`, `plugin_operations.ts` (file unique préservée) et façades `desktop_bridge.ts` (`instanceof FileSystemAdapter`, `R15` / ex-I6) + `obsidian_plugins.ts`.
- [ ] **21.** Mutualisation `QPSModal` / `CPModal` (`shared_modal_ui.ts`) + découpage de `secondary_modals.ts` (suppression des 7 cycles directs).
- [ ] **22.** Rangement en sous-dossiers (`domain/`, `services/`, `ui/`, `settings/`), suppression du code mort (`getManifest`, renommage `hideOnClick`, commentaire orphelin, etc., `C5`), modernisation des tests fragiles (`M7`), et mise à jour finale de `docs/GUIDE_AGENT_IA.md`.

### Phase 4 — Build, scripts et publication (`CHANGEMENTS_FUTURS.md`)
- [ ] **23.** Hook `preversion` bloquant `yarn version`, script `yarn test:all`, cible `es2022` dans `scripts/esbuild.config.ts`, durcissement de `.github/workflows/release.yml` (`C1`–`C4`).
- [ ] **23 bis.** Réévoquer la gestion de `src/styles.css` vs `styles.css` à la racine (en cohérence avec le dépôt partagé `plugin config`).
  - *Explication relevée dans `scripts/esbuild.config.ts:124-139` :* le build cherche dans l’ordre `src/styles.scss` → `src/styles.css` → `styles.css` (racine). En mode `production` (`yarn build`), `esbuild` active `minify: true` et écrit dans `styles.css` à la racine. Quand `src/styles.css` existe (cas actuel de QPS), il reste lisible et `styles.css` racine est sa copie minifiée (suivie par Git, contrairement à `main.js` qui est ignoré). En revanche, **quand `src/styles.css` n’existe pas**, `esbuild` lit `styles.css` à la racine et **s’écrase lui-même en version condensée/minifiée** (avec `outbase` pointant vers `src`). À revoir à la fin : suivi Git de `styles.css` racine vs `.gitignore`, et protection contre l’auto-écrasement si le CSS est placé à la racine.

### Phase 5 — Session finale de maintenance (`CHANGEMENTS_FUTURS.md`, ex-H2)
- [ ] **24.** Commit 1 : `yarn upgrade` (`obsidian` → `1.16.0`, `obsidian-typings` → `6.64.0`, etc., en gardant `latest`/`*`) + adaptation des API dépréciées (`setWarning` → `setDestructive`, `setDynamicTooltip`) + ajout éventuel d’`eslint-plugin-obsidianmd`.
- [ ] **25.** Commit 2 : formatage global `yarn prettier:fix` (seul, sans code métier).
- [ ] **26.** Commit 3 : ajout de `yarn prettier` dans `.github/workflows/ci.yml`.
- [ ] **27.** Validation manuelle complète dans Obsidian (desktop + mobile) avant toute publication.

---

## 7. Méthode de validation et décisions attendues

### À chaque commit de code
- Automatique : `yarn build`, `yarn lint`, les 17+ suites `yarn test:*` (ou `yarn test:all` dès le point 23), `git diff --check`.
- Manuel dans Obsidian : copie de `main.js`, `manifest.json` et `styles.css` (ou `yarn dev` / `yarn real`), rechargement du plugin, et scénario ciblé fourni à la fin de chaque étape.

### Décisions mainteneur
1. **`minAppVersion` :** cible retenue **`1.13.4`** (validée par le mainteneur ; à appliquer dans `manifest.json` lors de la mise à jour de l’API Obsidian en Phase 2 / Phase 5).
2. **Statut répertoire officiel :** QPS n’est **pas** publié sur le répertoire communautaire officiel (auto-mise à jour conservée). Points différés encore à confirmer avant d’y arriver : `B9` (notes concurrentes / `I1`) et `R13` (avis sur changement externe des réglages / `I5`).
3. **Ordre retenu :** exécution pas à pas dans l’ordre de la liste ci-dessus (en commençant par le point 0).
