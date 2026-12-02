# Audit et plan de refactorisation — Quick Plugin Switcher

Date de l'audit : 1er décembre 2026  
Version analysée : `9.3.0` (`minAppVersion`: `1.5.7`, `isDesktopOnly`: `false`)  
Branche de travail : `arena/6ba9563f-obsidian-quick-plugin-switcher`

> **Note sur les vérifications dans le sandbox :** `yarn install --frozen-lockfile` n'a pas pu s'exécuter dans cet environnement car `yarn.lock` référence `registry.yarnpkg.com` (bloqué par le pare-feu réseau). L'audit ci-dessous repose sur la lecture complète du code source, des configurations et de la documentation du dépôt. Les vérifications `yarn build`, `yarn lint` et les suites `yarn test:*` devront être exécutées en CI (GitHub Actions) ou en local lors de l'application des tâches.

---

## 1. Synthèse de l'existant

### Points forts déjà en place
- **Typage propre** : aucun `: any`, `as any`, `@ts-ignore`, `@ts-expect-error` ni `eslint-disable` dans tout `src/` (~11 100 lignes). `strictNullChecks`, `noImplicitAny`, `noImplicitThis` et `verbatimModuleSyntax` sont activés dans `tsconfig.json`.
- **API Obsidian déjà modernes** : `FolderSuggest` (`src/suggester.ts`) utilise déjà `AbstractInputSuggest` (introduit en Obsidian 1.4.10, compatible `minAppVersion: 1.5.7`). `MarkdownRenderer.render` est utilisé avec un `Component` dédié (`ReadMeModal.comp`) proprement déchargé dans `onClose()`.
- **Cycle de vie global bien géré dans `main.ts`** : les timers de démarrage (`scheduledTimeouts`), les modales actives (`activeModals`) et les wrappers `monkey-around` sont enregistrés via `this.register(...)` pour un nettoyage propre à `onunload()`.
- **Modules récents bien isolés** : `src/catalog.ts`, `src/plugin_zip.ts`, `src/plugin_batch.ts`, `src/temporary_switch.ts` et `src/plugin_id.ts` ont des responsabilités claires et sont couverts par 4 suites de tests automatisés en CI.

### Problèmes réels identifiés

#### A. Priorité haute (conformité guidelines Obsidian, architecture, bugs latents)

1. **Conformité aux guidelines Obsidian — 3 usages de `innerHTML`**
   - `src/settings.ts:52` : `div.innerHTML = ...` pour la description du champ *Community plugins notes folder*.
   - `src/main_modal.ts:571` et `src/community-plugins_modal.ts:1596` : injection de `getCirclesItem(parts)` (défini dans `src/groups.ts:693`) via `innerHTML`.
   - **Intérêt concret** : les guidelines officielles et le scanner automatisé Obsidian (*Review*) signalent tout usage de `innerHTML`. Remplacer par des appels DOM natifs (`createEl` / `appendText` / `document.createElement`) élimine 100 % des `innerHTML` du projet sans risque.

2. **Fichiers « fourre-tout » (god files) et dépendances circulaires**
   - `src/modal_components.ts` (**2 617 lignes**) mêle 5 domaines distincts : mises à jour officielles/non officielles (~550 lignes), commandes de la Command Palette (~100 lignes), menus contextuels (~570 lignes), gestes souris/clavier/tactile (~220 lignes) et composants de barre d'outils/recherche (~500 lignes).
   - `src/community-plugins_modal.ts` (**1 960 lignes**) mêle l'UI de `CPModal` (~575 lignes), toute la couche réseau GitHub (~715 lignes : `fetchGitHubJson`, `fetchGitHubBinary`, `getReadMe`, `getManifestResult`, `getLatestPluginReleaseForRepository`, `discoverUnofficialPluginRepository`, formatage rate-limit), l'import/export JSON/coffre (~165 lignes) et la gestion des notes communautaires (~170 lignes).
   - `src/modal_utils.ts` (**1 180 lignes**) mêle validation/découverte GitHub, détection des plugins de développement/provenance, opérations d'installation/bascule/batch et utilitaires DOM.
   - **Conséquence directe** : graphe de dépendances circulaires (`import/no-cycle`) entre `main.ts`, `main_modal.ts`, `community-plugins_modal.ts`, `modal_components.ts`, `modal_utils.ts`, `groups.ts` et `secondary_modals.ts` (par exemple, `main.ts` et `secondary_modals.ts` doivent importer depuis `community-plugins_modal.ts` juste pour appeler `fetchData` ou `getReadMe`).
   - **Intérêt concret** : extraire la couche réseau GitHub, les mises à jour, les commandes Command Palette, les notes communautaires et l'import/export rend les modules testables isolément, casse les cycles d'imports et facilite grandement la maintenance.

3. **Duplication et complexité dans `src/main.ts` (629 lignes)**
   - Le nettoyage d'un plugin désinstallé (`clearTemporarySwitchState`, `removeCommandFromPlugin`, suppression de `unofficialPluginRepos`, `unofficialPluginZipMode` et `installed[id]`) est dupliqué à l'identique entre `updateInstalledPlugins()` (`src/main.ts:155-171`) et `installedUpdate()` (`src/main.ts:452-463`).
   - Dans `installedUpdate()` (`src/main.ts:467`), `stillInstalled.find((id) => id === key)` est en $O(n^2)$ alors qu'un `Set` (ou `key in installed` après la boucle de nettoyage) est en $O(1)$.
   - `main.ts` porte encore la logique complète de réconciliation d'inventaire et de gestion des délais/plateformes ; factoriser le nettoyage et clarifier ces helpers allège `main.ts` sans changer le cycle de vie.

4. **Événements DOM et petits défauts de cycle de vie**
   - `src/settings.ts:67` : `inputEl.onblur = async () => { ... }` utilisé avec `FolderSuggest` (`AbstractInputSuggest`). Lors d'un clic sur une suggestion, `blur` peut se déclencher avant `selectSuggestion`, ou ne pas se déclencher tant que le focus reste dans le champ. Utiliser `component.onChange` (ou sauvegarder aussi lors de la sélection) sécurise la persistance.
   - `src/secondary_modals.ts:922-941` (`ReadMeModal`) : `this.modalEl.addEventListener('mousemove', ...)` et `contextmenu` peuvent être enregistrés via `this.comp.registerDomEvent(this.modalEl, ...)` pour garantir leur nettoyage automatique dans `this.comp.unload()`.
   - `src/secondary_modals.ts:986` (`ReadMeModal`) : `'quick-plugin-switcher'` est codé en dur au lieu de réutiliser `SELF_PLUGIN_ID` (`src/modal_utils.ts:927`).

#### B. Priorité secondaire (typage fin, hygiène, documentation)

5. **Typage trop large des constantes de filtres et tris (`src/types/variables.ts`)**
   - `Filters`, `CommFilters` et `SortBy` sont annotés `: StringString` (`{ [key: string]: string }`). En conséquence, `keyof typeof Filters`, `keyof typeof CommFilters` et `keyof typeof SortBy` dans `QPSSettings` (`src/types/global.d.ts`) s'évaluent à `string`, ce qui annule le contrôle de type sur les valeurs de filtres et tris.
   - Utiliser `as const` (ou `satisfies Record<string, string>`) restaure des types littéraux stricts sans changer les valeurs persistées.

6. **Logs `console.log` / `console.warn` verbeux en fonctionnement normal (`src/main.ts:530-544`)**
   - `console.warn('Fetching community plugins info...')`, `console.log('Community plugins info updated successfully.')` et `console.log('Skipping fetch: less than 2 minutes since last update')` polluent la console utilisateur à chaque ouverture.

7. **Dépendances `devDependencies` inutilisées dans `package.json`**
   - `@popperjs/core`, `@types/markdown-it` et `json-stringify-pretty-compact` ne sont importés nulle part dans `src/` ni `scripts/`.
   - *Règle respectée* : ne pas toucher à `package.json` / `yarn.lock` sans accord préalable.

8. **Décalage mineur dans `docs/GUIDE_AGENT_IA.md`**
   - Le document mentionne encore une exception d'import statique de `path` dans `src/modal_components.ts` (qui a déjà été corrigée) et indique d'éditer `styles.css` à la racine alors que `scripts/esbuild.config.ts` compile `src/styles.css` en priorité vers `styles.css` minifié.

---

## 2. API Obsidian et risques de compatibilité

| Sujet | État actuel | Action proposée | Impact `minAppVersion` (`1.5.7`) |
| --- | --- | --- | --- |
| Suggester de dossier (`src/suggester.ts`) | Déjà sur `AbstractInputSuggest` | Conserver tel quel | Aucun (1.4.10+) |
| Rendu Markdown (`ReadMeModal`) | Déjà sur `MarkdownRenderer.render` + `Component` | Enregistrer les listeners DOM via `this.comp.registerDomEvent` | Aucun |
| Infobulles (`setTooltip`) | Déjà sur l'API native `setTooltip` | Conserver tel quel | Aucun |
| `innerHTML` (3 occurrences) | `settings.ts`, `main_modal.ts`, `community-plugins_modal.ts` | Remplacer par DOM natif (`createEl`, `createDiv`) | Aucun |
| Formats persistés (`data.json`, `community-catalog.json`, JSON export) | Invariants documentés | **Strictement inchangés** | Aucun |
| `manifest.json` & commandes | `9.3.0` / `1.5.7` | **Strictement inchangés** | Aucun |

**Conclusion compatibilité :** aucune tâche du plan ci-dessous n'exige de hausse de `minAppVersion` ni de modification de `manifest.json`.

---

## 3. Plan de refactorisation ordonné par priorité

Chaque tâche est indépendante, ciblée et fera l'objet d'un commit distinct sur cette branche.

### Priorité haute

- [x] **Tâche 1 — Éliminer tous les usages de `innerHTML`**
  - Remplacer `getCirclesItem()` (`src/groups.ts`) par une fonction retournant un `HTMLDivElement` (`createCircleItem`) et mettre à jour `src/main_modal.ts` et `src/community-plugins_modal.ts`.
  - Remplacer `div.innerHTML` dans `src/settings.ts` par `DocumentFragment` / `appendText` / `createEl('br')`.

- [x] **Tâche 2 — Extraire la couche réseau GitHub hors de `src/community-plugins_modal.ts`**
  - Créer `src/github_api.ts` pour isoler les requêtes GitHub (`fetchGitHubJson`, `fetchGitHubBinary`, `fetchData`, `getReadMe`, `getManifestResult`, `getManifest`, `getReleaseVersion`, `getLatestPluginReleaseForRepository`, `getLatestPluginRelease`, `getPluginReleaseZipAsset`, `verifyGitHubRepositoryForPlugin`, `discoverUnofficialPluginRepository` et le formatage des erreurs).
  - Mettre à jour les imports dans `main.ts`, `community-plugins_modal.ts`, `modal_components.ts` et `secondary_modals.ts` pour supprimer les cycles d'imports liés au réseau.

- [x] **Tâche 3 — Extraire les notes communautaires et l'import/export hors de `src/community-plugins_modal.ts`**
  - Extraire `updateNotes`, `handleNote` et leurs helpers dans `src/community_notes.ts`.
  - Extraire `installFromList`, `getPluginsList`, `installPluginFromOtherVault` dans `src/community_sync.ts`.
  - Ramener `src/community-plugins_modal.ts` à son rôle de modal UI (`CPModal` + tri/rendu).

- [x] **Tâche 4 — Découper `src/modal_components.ts` par domaine**
  - Extraire la gestion des mises à jour officielles et non officielles (`Check4UpdatesButton`, `searchUpdates`, `updateUnofficialPlugin`, `searchUnofficialPluginUpdates`, `applyOfficialPluginUpdates`, `applyUnofficialPluginUpdates`, `updatePlugin`, `finishSelfPluginUpdate`, `recoverSelfPluginAfterError`) dans `src/plugin_updates.ts`.
  - Extraire la gestion des commandes Command Palette (`getPluginCommandId`, `getPluginCommandName`, `getCommandPaletteName`, `addCommandToPlugin`, `removeCommandFromPlugin`, `setPluginCommandifiedState`) dans `src/plugin_commands.ts`.
  - Extraire les menus contextuels (`contextMenuQPS`, `contextMenuCPM`, `handleContextMenu`, `clearAllGroups`) dans `src/context_menus.ts`.

- [x] **Tâche 5 — Factoriser et alléger `src/main.ts`**
  - Factoriser le nettoyage d'un plugin désinstallé (dupliqué entre `updateInstalledPlugins()` et `installedUpdate()`).
  - Remplacer `stillInstalled.find(...)` ($O(n^2)$) par un `Set` ($O(1)$) dans `installedUpdate()`.
  - Supprimer les logs `console.log`/`console.warn` bruyants lors du rafraîchissement normal du catalogue.

- [x] **Tâche 6 — Sécuriser les événements DOM dans `src/settings.ts` et `src/secondary_modals.ts`**
  - Sécuriser la sauvegarde du dossier de notes dans `src/settings.ts` (éviter la perte de valeur sur sélection `FolderSuggest` vs `onblur`).
  - Utiliser `this.comp.registerDomEvent` dans `ReadMeModal` (`src/secondary_modals.ts`) et réutiliser `SELF_PLUGIN_ID`.

### Priorité secondaire

- [x] **Tâche 7 — Renforcer le typage des constantes de filtres et tris (`src/types/variables.ts`)**
  - Typage strict (`as const`) pour `Filters`, `CommFilters`, `SortBy` et mise à jour des signatures associées sans changer aucune valeur persistée.

- [x] **Tâche 8 — Nettoyage optionnel (soumis à validation préalable)**
  - `docs/GUIDE_AGENT_IA.md` mis à jour (carte des modules, suppression de l'ancienne exception `path`, précision sur `src/styles.css` → `styles.css`).
  - `package.json` laissé intact (`@popperjs/core`, `@types/markdown-it`, `json-stringify-pretty-compact` non retirés sans validation explicite).
