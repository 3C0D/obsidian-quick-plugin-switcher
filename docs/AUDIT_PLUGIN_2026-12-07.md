# Audit du plugin — 7 décembre 2026

Références : `master` = `2a1c6cc` (PR #42 fusionnée), arbre identique à `c106bee`. QPS 9.5.0, `minAppVersion` 1.5.7.
Ce document remplace `docs/AUDIT_PLUGIN_2026-12-06.md` comme base de travail et intègre un second jeu de recommandations, revérifié point par point dans le code.

## Résumé (10 lignes)

1. Aucun code n'a été modifié. `yarn build`, `yarn lint` et 17/17 suites passent sur `master` (≈ 25 s au total, `test:catalog` à lui seul ≈ 6 s).
2. L'audit du 4 décembre est périmé sur B1–B8, B10, B12–B14, R1, R2, R5, R8, R14, C1, C6 ; ses points encore ouverts sont repris en N-01 et suivants. R7, R9 et C1 n'étaient corrigés que sur l'ancienne branche : ils sont désormais dans `master`.
3. Un défaut haut reste ouvert : les écritures concurrentes des notes partagées (N-01). N-02 est **corrigé** dans la PR #44 (voir la mise à jour ci-dessous).
4. Le point de décision N-17 est **tranché** dans la PR #44 : le `data.json` de QPS ne voyage plus par effet de bord, il suit la case `Data` de sa ligne comme les autres plugins. N-02 et N-17 sont donc traités ensemble, comme prévu.
5. La release ne lance ni lint ni tests (N-18) : un tag peut publier du code que la CI aurait refusé.
6. La fenêtre détachée reste une **hypothèse** à tester dans Obsidian, pas un correctif (N-19) : `document` global dans 7 points d'appel vérifiés.
7. Les tests sont classés suite par suite, avec mesure de durée et test de mutation (N-14) ; 16/17 suites échouent quand on casse le comportement qu'elles visent, avec des angles morts identifiés.
8. Aucune suppression de suite proposée : chaque suite protège un comportement réel, y compris `test:desktop-filter` (fusion avec `test:platform` techniquement possible, gain négligeable → ne pas faire).
9. `check:plugin-ids` dépend du réseau (fetch de la liste officielle) : confirmé, il doit rester hors CI.
10. Dependabot est écarté explicitement ; `preversion` et le formatage Prettier global restent confinés à une session de maintenance séparée.

## Mise à jour du soir — PR #44 (15 commits)

La branche `arena/5d836fab-obsidian-quick-plugin-switcher` remplace le toggle global « Copy plugin data » par un choix **par plugin**, symétrique à l'export et à l'import. Conséquences sur cet audit :

- **N-17 est tranché** (option B de la liste ci-dessous, sans le troisième toggle) : chaque ligne possède une case `Data`, et une case maîtresse **`Data for all`** dans la barre d'outils reprend le rôle de l'ancien toggle global. Le `data.json` de QPS n'est plus copié implicitement : il suit sa propre case, cochée par défaut comme les autres plugins qui ont un `data.json` source.
- **N-02 est corrigé** : `qpsRulesWillBeInTarget(qpsPresent, enabledIds)` ne touche aux entrées différées/plateforme de `community-plugins.json` que si QPS est réellement présent **et** activé dans la cible ; la liste n'est plus amputée sur la seule présence du dossier.
- Le raccourci **`Export only QPS`** n'ouvre plus la liste des plugins : une boîte de confirmation montre les versions (cible → source), l'avertissement « coffre cible ouvert » sur sa propre ligne, et la case `Plugin data (groups, notes folder, startup rules)`.
- Présélection de l'export : **rien**, sauf QPS quand elle est absente de la cible.
- UI des deux modales : en-têtes de colonnes sur leur propre rangée, une seule barre de défilement (la liste), fermeture de la modale après un export réussi.
- `test:vault-import` couvre ces chemins (dialogue only-QPS annulé/Échap/avec et sans données, comparaison des deux versions, case maîtresse via `computeDataAllState`, fermeture de la modale, synchronisation de `community-plugins.json` en échec de plateforme).
- Restent ouverts dans cet audit : N-18, N-20, et les points « plus tard ».

## Mise à jour — N-01, N-03, N-04

- **N-01 est corrigé et déjà dans `master`** (PR #43, commits `3d6cdb2`, `ef56de6`, `fe51374`). Le présent audit le comptait encore ouvert à tort : `writeNoteSection` recalcule la section dans `Vault#process`, une section disparue n'est ni revendiquée ni recréée, un brouillon inchangé n'écrase pas une édition concurrente et `commPluginsNotesFolder` est normalisé par `.trim()`. `reopenModals` attrape déjà le rejet de `onOpen()`.
- **N-04 corrigé** : « Show/hide group content » est proposé sur desktop comme sur mobile dans `groupMenuCPM`, et le compteur `All(n)` du filtre **By Group** compte désormais les identifiants officiels présents dans `commPlugins` (`getOfficialCommunityPluginIds`), au lieu de toutes les clés — les plugins retirés du catalogue ne gonflent plus le compteur.
- **N-18 et N-10 corrigés** : `yarn test:all` (`scripts/test-suites.ts`) lit la liste des suites dans `package.json`, `release.yml` exécute `check:versions`, `lint`, `test:all` puis `build` avant de publier, et `yarn release` lance les mêmes contrôles avant de créer le tag. La CI garde une étape par suite, pour localiser un échec ; seule une étape `release-checks` a été ajoutée.
- **Point 3 de N-20 corrigé** : `scripts/check-versions.ts` compare `manifest.json`, `package.json` et `versions.json` (version identique, entrée `versions.json` présente, `minAppVersion` correspondant). Il tourne en CI, à la publication, et dans `test:release-checks`.
- **Reprise de N-18/N-10 après relecture** : les deux scripts comparant `import.meta.url` à une chaîne construite depuis `process.argv[1]` ne s'exécutaient pas sous Windows (`C:\...` contre `file:///C:/...`) et sortaient en code 0 — le garde-fou de `yarn release` était un faux vert. Le test d'entrée passe par `scripts/main-module.ts` (`isMainModule`), qui compare des chemins résolus. `test:all` ajoute `node_modules/.bin` au `PATH`, donc il fonctionne aussi bien par `yarn` que directement. L'ordre est désormais identique partout : `check:versions`, `lint`, `build`, `test:all`. `test:release-checks` vérifie en plus que `ci.yml` liste toutes les suites et que `release.yml` lance les quatre contrôles.
- **N-03 corrigé** : la couleur du nom de plugin passe par une variable `--qps-origin-text` et une règle `.theme-light`. Contrastes mesurés sur fond blanc : officiel **10,3:1** (ancienne valeur 1,6:1), non officiel **7,0:1** (ancienne valeur 2,8:1), au-delà du seuil AAA de 7:1 pour le texte normal. Le rendu réel (thème clair d'Obsidian, thèmes tiers) reste à contrôler visuellement.

---

## Conventions

- Preuve = fichier + fonction. Aucun numéro de ligne, conformément à la consigne.
- **Vérifié** : lu dans le code, ou confirmé par test de mutation / exécution. **Hypothèse** : plausible mais non exécutable ici (Obsidian réel indisponible).
- Décisions possibles : corriger maintenant / plus tard / ne pas faire.
- Les identifiants N-01 à N-16 sont ceux du backlog précédent, conservés pour la continuité. N-17 à N-20 sont les ajouts de cette passe.

## Découvertes nouvelles

### N-17 — Export : le `data.json` de QPS est écrit dans le coffre cible — point de décision

**Vérifié.** Le toggle « Copy plugin data » vaut `true` par défaut (`ExportToVaultModal.copyPluginData`) et `runExport` le transmet à chaque candidat (`copyPluginDirectoryAtomic(..., { copyData: this.copyPluginData })`). `copyDirectoryContents` ne saute que `.git` et, pour QPS, le cache catalogue et les sauvegardes de réparation (`shouldSkipExportEntry`) : le `data.json` de QPS est donc copié comme celui des autres plugins, et écrase celui du QPS déjà installé dans la cible (cas « downgrade » : la confirmation parle de « settings/data »).
`test-vault-import` fige même ce comportement (`copyPluginDirectoryAtomic` sur `quick-plugin-switcher` → `data.json` = contenu source).

**Conséquence sur I-1.** La règle convenue dit « aucune écriture dans le `data.json` cible ». En l'état, l'export en écrit un : celui de QPS. La règle est donc déjà violée, indépendamment de N-02.

**Conséquence sur N-02.** Le `data.json` source de QPS contient les règles par plugin (`installed`, `delayed`, `time`, `target`, `isDesktopOnly` — structure lue par `readVaultEnabledPluginIds`). En le copiant, QPS dans la cible hérite des règles de la source, ce qui rend « cohérent » le retrait actuel des entrées différées ; en ne le copiant plus, la cible garde ses propres règles et N-02 doit alors laisser les entrées intactes. **Les deux points doivent être tranchés ensemble.**

**Options, sans trancher** :

| Option | Coût | Conséquences |
|---|---|---|
| A. Ne jamais copier le `data.json` de QPS (saut dans `shouldSkipExportEntry`, comme le cache), annoncé dans la notice d'export | ≈ 10 lignes + 1 scénario `test:vault-import` | Respecte I-1 à la lettre et rend N-02 simple (entrées conservées quand la cible n'a pas de règle). Coût : on perd la migration des réglages QPS (dossier de notes, groupes) ; il faut le dire et renvoyer à une copie manuelle. |
| B. Troisième toggle « Copy QPS settings », désactivé par défaut, avec avertissement | UI + états supplémentaires | Réglages migrables à la demande, mais I-1 doit alors être réécrite en « aucune écriture **non annoncée** ». Deux toggles dont les interactions croisées sont difficiles à expliquer. |
| C. Désactiver « Copy plugin data » automatiquement quand seule QPS est sélectionnée (`onlyQps`) | faible | Ne règle que le cas « QPS seul » ; l'export mixte continue d'écrire le `data.json` cible → incohérent. |
| D. Garder tel quel et amender I-1 en « le `data.json` de QPS est la seule écriture autorisée dans la cible, annoncée dans la confirmation » | quasi nul | Honnête et déjà à moitié vrai (la confirmation mentionne « settings/data », sauf dans le chemin pré-confirmé `qpsOverwritePreConfirmed` qui saute la confirmation). |

Point à noter pour l'option D : le chemin `qpsOverwritePreConfirmed` écrit sans redemander confirmation ; l'announcement doit alors être reportée dans la notice finale.

**Hypothèse non vérifiée** : au premier démarrage dans la cible, QPS y relit ces règles héritées et peut réécrire son propre `data.json` (voire l'état d'activation qu'il gère). Effet exact non mesurable ici.

---

### N-18 — La release ne lance ni lint ni tests

**Vérifié.** `.github/workflows/release.yml` (job `build`) exécute seulement `yarn install --frozen-lockfile` puis `yarn build`, avant `ncipollo/release-action`. Aucun `yarn lint`, aucune suite. `ci.yml` ne se déclenche que sur `pull_request` et `push` sur `master` : un tag poussé sur un commit non vérifié (ou sur un commit de merge dont la CI a échoué et qui a été fusionné en contournement admin) publie quand même.
Le script local `yarn release` (`scripts/release.ts`) ne lance pas non plus lint ni tests : il crée le tag et le pousse.

**Coût** : faible. Ajouter `yarn lint` et un agrégateur `yarn test:all` (voir N-10/N-20) entre `Build` et `Create Release`, soit ≈ 6 lignes et ≈ 30 s de CI par tag. **Décision proposée : corriger maintenant** (c'est de la CI, pas du code plugin), en même temps que N-10 pour éviter une liste dupliquée.

---

### N-19 — Fenêtre détachée : `document` et `window` globaux — hypothèse à tester

**Vérifié dans le code** (usage), **hypothèse** (effet). QPS s'exécute dans la fenêtre principale ; dans une fenêtre détachée, le `document` de la fenêtre principale n'est ni celui du modal, ni celui qui reçoit les événements.

Points d'appel vérifiés :

| Emplacement | Fonction | Usage |
|---|---|---|
| `src/main_modal.ts` | `QPSModal.onOpen` / `onClose` | `document.addEventListener('keydown', this.getHandleKeyDown)` / `removeEventListener` |
| `src/community-plugins_modal.ts` | `CPModal.onOpen` / `onClose` | idem |
| `src/modal_utils.ts` | `getElementFromMousePosition` | `document.elementFromPoint(x, y)` — utilisé par `handleKeyDown` des deux modaux et par les menus de contexte (`src/context_menus.ts`, `src/main_modal.ts`, `src/community-plugins_modal.ts`, `src/modal_components.ts`) |
| `src/modal_utils.ts` | `focusSearchInput` | `document.querySelector('.qps-search-component input')` |
| `src/main_modal.ts`, `src/community-plugins_modal.ts` | `handleKeyDown` (corps) | `document.querySelector('.qps-search-component input')?.blur()` |
| `src/utils.ts` | `getSelectedContent` | `window.getSelection()` — copie du README |
| `src/suggester.ts`, `src/modal_utils.ts` | divers | `document.createElement` (inoffensif : élément de la fenêtre principale) |

Prédiction à tester : dans une fenêtre détachée, les raccourcis « au survol » (Suppr, Ctrl, h, t, s…) ne réagissent pas (le `keydown` n'arrive pas sur le mauvais document et `elementFromPoint` renvoie `null` pour des coordonnées d'un autre document), le focus automatique de la recherche échoue, et la copie de sélection du README est vide. Correctif probable mais **non décidé** : `modalEl.ownerDocument` / `modalEl.win`. Le fichier `openStartupBreakdown` montre déjà ce réflexe (`button.ownerDocument`).
Le CHANGELOG officiel confirme le cadre : v0.15.0 « Pop-out windows arrived, so there can be more than one `document`. New `activeWindow` and `activeDocument` are those of the window in focus. » ; v0.15.3 documente `el.doc` / `el.win`.

**Décision proposée : ne pas faire maintenant** — recette manuelle d'abord (ouvrir QPS dans une fenêtre détachée, tester Suppr, h, t, Ctrl, focus recherche, copie README).

---

### N-20 — Process : ce que la CI couvre, ce qu'elle ne couvre pas

**Vérifié.**

Couvert (`ci.yml`, PR + `push` sur `master`, Node 22, `timeout-minutes: 10`, concurrence annulée) : `install --frozen-lockfile`, `build` (tsc `-noEmit` + bundle esbuild), `lint`, les 17 suites, une étape nommée par suite.
Règles de branche : ruleset « CI master » actif sur la branche par défaut — suppression et force-push bloqués, statut requis `check`, contournement administrateur autorisé.
Non couvert : la publication (N-18) ; `yarn prettier` (script existant, jamais appelé) ; `check:plugin-ids` ; la cohérence `manifest.json` / `package.json` / `versions.json` (rien ne la vérifie, alors que `update-version` écrit les trois) ; la fraîcheur documentaire (`docs/TESTS.md` recopie à la main la liste des 17 suites) ; un démarrage réel dans Obsidian ; la couverture de code ; `yarn audit`.
`check:plugin-ids` : **confirme la dépendance réseau** — sans argument, il `fetch` `COMMPLUGINS` (`raw.githubusercontent.com`, `src/types/variables.ts`), avec un `User-Agent`, et échoue si la réponse n'est pas OK. Il accepte un fichier local en argument. Il ne doit pas entrer en CI (dépendance à GitHub + contenu tiers non figé) ; il reste un outil manuel, ce que `docs/TESTS.md` documente déjà correctement.

Bénéfice réel pour un seul mainteneur, par ordre de rapport valeur/coût :
1. `yarn lint` + suites dans `release.yml` (N-18) : empêche de publier un tag cassé.
2. Script `test:all` unique (N-10), consommé par la release : la liste cesse de diverger entre trois endroits (package.json, ci.yml, TESTS.md).
3. Contrôle de cohérence des trois fichiers de version : évite un `versions.json` incohérent, invisible aujourd'hui.
4. `prettier --check` en CI : **seulement après** la session de formatage (sinon CI rouge immédiate).

**Écarté explicitement : Dependabot.** La majorité des `devDependencies` est volontairement en `latest` (`eslint`, `prettier`, `obsidian-typings`, `esbuild`, `tsx`…) : Dependabot n'aurait presque rien à proposer et générerait du bruit non relisible, sans protection réelle (pas de `yarn audit` dans la boucle). Les montées de version appartiennent à la session de maintenance (N-15).
**Écarté aussi** : couverture de code (les suites transpilent du code extrait, un pourcentage n'y aurait pas de sens), gabarits de PR, étiquettes automatiques.

---

### N-14 — Tests : classement suite par suite (remplace la version générale)

**Méthode.** Durée mesurée = temps mural de `yarn test:<suite>` (démarrage yarn inclus, machine de cet audit, Node 22.22). « Mutation » = cassure volontaire du comportement visé dans `src/`, suite relancée, puis `git checkout` de restauration ; `échec` = la suite sort en code 1.

| Suite | Protège | Mutation essayée → résultat | Mode | Durée | Classement |
|---|---|---|---|---|---|
| `test:catalog` | découpage `data.json` / `community-catalog.json`, migration pré-9.2, cache périmé | `catalogFileMatches` accepte tout → **échec** | import direct + faux coffre | 6,2 s | indispensable (lent, mais cœur de la migration 9.2) |
| `test:vault-import` | règles import/export, comparaison de versions, copie atomique + rollback, confirmation QPS | `computeExportTargetEnabledState` toujours `true` → **échec** | AST sur `vault_export` + import direct | 1,7 s | indispensable (sera à modifier pour N-02/N-17) |
| `test:group-menus` | routage des menus de groupe desktop/communauté, visibilité après suppression, délais de groupe, Escape | `normalizeGroupSelection` no-op → **échec** | AST sur `modal_utils`/`groups` | 1,8 s | indispensable |
| `test:mobile-actions` | double-tap, délais individuels, timers suivis, isolation tactile | timer non annulé → **échec** ; `previous.element === element` → `previous` → **succès** (angle mort sur l'isolation par fenêtre) | AST sur `modal_components`/`groups` | 1,5 s | utile, partiellement fragile |
| `test:platform` | matrice plateforme × cible × état, wrappers réels (`monkey-around`), réconciliation `isDesktopOnly`/`authorUrl` | `isPluginPlatformMismatch` → `false` → **échec** | AST sur `main.ts` + `modal_utils` + import direct | 1,4 s | indispensable (aurait attrapé la réconciliation `isDesktopOnly` périmée) |
| `test:notes` | sections H1 exactes, migration d'en-têtes, fences, CRLF, écritures `process` | `findNoteSection` → `undefined` → **échec** | AST sur `community_notes`/`secondary_modals` + import direct | 1,4 s | indispensable |
| `test:action-errors` | isolation des erreurs, notices véridiques, échec d'installation | notice « Installation failed » de `groups` supprimée → **échec** ; texte du message de `plugin_batch` remplacé → **succès** ; notice de `secondary_modals` supprimée → **succès** | AST + `new Function` | 1,3 s | utile, fragile (2 angles morts mesurés) |
| `test:repository-history` | normalisation, déduplication, recherche, tri des suggestions | dédup désactivée → **échec** | import direct + AST | 1,3 s | utile |
| `test:modal-lifecycle` | registre des modaux, garde de déchargement, nettoyage, annulation | `trackModal` accepte toujours → **échec** | AST sur `main.ts` | 1,3 s | indispensable |
| `test:settings` | normalisation/repair, sauvegarde, debounces indépendants, `hide()` | `sameSettingValue` → toujours `false` → **échec** ; debounce partagé entre sliders → **échec** (aurait attrapé B10) | AST + import direct | 1,3 s | indispensable |
| `test:desktop-filter` | filtres « desktop only » / « with delay », sans mutation d'entrée | `modeSort` identité → **échec** | AST sur `modal_utils` (2 variables) | 1,2 s | utile ; **fusion avec `platform` possible mais non recommandée** (voir ci-dessous) |
| `test:startup` | sauvegarde conditionnelle au démarrage, modes réparation/erreur, et vérification AST que `main.ts` importe `Notice` | sauvegarde inconditionnelle → **échec** | AST sur `main.ts` | 1,2 s | indispensable (la vérification `Notice` protège le bug B1 réel) |
| `test:dev-plugin` | protection des plugins de développement, modes ZIP, `fileManager` | `isDevelopmentPlugin` → toujours `false` → **échec** | bundle esbuild réel + `vm` | 1,0 s | indispensable |
| `test:plugin-zip` | archives de release, traversée de chemin, fichiers d'état protégés | `isProtectedPluginStateFile` → `false` → **échec** | bundle esbuild réel | 0,7 s | indispensable |
| `test:mobile-load` | le bundle complet s'évalue sans import Node | `import fs from 'node:fs'` ajouté dans le graphe → **échec** | bundle esbuild + `vm` | 0,7 s | indispensable (le moins cher du lot) |
| `test:plugin-batch` | isolation par plugin, états réels, verrou de lot | échec silencieux classé en succès → **échec** | import direct | 0,5 s | indispensable |
| `test:readme` | URLs GitHub/README, HTML préservé | `prepareGitHubReadme` identité → **échec** | import direct | 0,5 s | utile |

Total mesuré : ≈ 25 s.

**`desktop-filter` → `platform` ?** Techniquement oui : les deux transpilent `src/modal_utils.ts` ; `evaluate()` de `test-platform` sait déjà charger le module complet avec des `require` simulés, il suffirait d'y injecter `Filters` et d'ajouter les 8 scénarios. Cela ferait gagner ≈ 1,2 s de CI, un script et une étape, au prix d'une suite `platform` déjà chargée qui mélangerait matrice plateforme et filtres d'affichage. Avec un statut requis unique `check`, la granularité par étape est le seul signal de localisation d'échec : **ne pas faire**.

**Fragilité structurelle (constat, pas proposition de suppression)** : 11 suites sur 17 extraient des méthodes par AST et les réexécutent via `ts.transpileModule` + `new Function` ; elles cassent à un simple renommage et ne détectent pas un import manquant (source du bug B1, d'où la vérification AST dédiée dans `test:startup`). Le helper `evaluate()` est dupliqué dans `test-platform`, `test-plugin-action-errors` et `scripts/audit-plugin.ts`. Règle conservée : pas de nouvelle suite fondée sur l'AST, et toute réduction se fait au fil des correctifs avec transfert de couverture — jamais par suppression sèche.

## Backlog consolidé

| Id | Constat | Preuve (fichier / fonction) | Gravité | Coût | Décision |
|---|---|---|---|---|---|
| N-01 | Écritures concurrentes perdues sur les notes partagées ; `updateNotes` ne fait pas `.trim()` du dossier ; `reopenModals` ignore le rejet de `onOpen()` | `src/community_notes.ts` : `cb`, `deletePluginNote`, `updateNotes`, `reopenModals` | haute | moyen | **corrigé dans `master`** (PR #43 : `3d6cdb2`, `ef56de6`, `fe51374`) |
| N-02 | Retrait d'entrées de `community-plugins.json` cible fondé sur les règles de la **source** et sur la simple présence du dossier QPS, sans annonce | `src/vault_export.ts` : `runExport`, `computeExportTargetEnabledState`, `syncTargetCommunityPlugins` | haute | moyen | **corrigé dans la PR #44** (`qpsRulesWillBeInTarget`) |
| N-03 | Contraste thème clair : couleur de texte forcée, aucune règle `.theme-light` | `src/styles.css`, `.qps-official-plugin input` | faible/moyenne (visuel = hypothèse) | faible | **corrigé** : `--qps-origin-text` + `.theme-light` (10,3:1 / 7,0:1) |
| N-04 | « Show/hide group content » absent du menu de groupe communauté sur desktop, alors qu'il existe côté installés ; compteur « By Group » basé sur `Object.keys(commPlugins)` | `src/groups.ts` : `groupMenuCPM`, `byGroupDropdowns` | faible | faible | **corrigé**, testé par mutation |
| N-05 | Minuteurs bruts non rattachés au cycle de vie (`setTimeout` nus) | `src/groups.ts` `editGroupName`, `src/modal_utils.ts` `pressDelay`, `focusSearchInput` | moyenne | faible | plus tard |
| N-06 | `openTabById` utilisé comme test de présence, avec effet de bord d'onglet | `src/context_menus.ts` `pluginFeatureSubmenu`, `src/secondary_modals.ts` `ReadMeModal.onOpen` | faible | faible | plus tard |
| N-07 | `onExternalSettingsChange` recharge sans reconstruire commandes/minuteurs | `src/main.ts` `onExternalSettingsChange` | moyenne | faible | plus tard |
| N-08 | Noms réservés Windows et points/espaces finaux acceptés dans les archives | `src/plugin_zip.ts` `normalizeArchivePath` | moyenne | faible | plus tard |
| N-09 | Cible esbuild `esNext` alors que `tsconfig` vise ES2022 | `scripts/esbuild.config.ts` `createBuildContext` | faible | faible | plus tard |
| N-10 | Pas de script agrégateur `test:all` ; la liste des suites est dupliquée (package.json, ci.yml, TESTS.md) | `package.json` `scripts` | faible | faible | **corrigé** : `test:all` lit la liste (18 suites) dans `package.json` |
| N-11 | Code mort et scories : `getManifest()` sans appelant, `hideOnCLick` (6 occurrences), commentaire orphelin, `desktopOnlyOff = platformOff`, littéral `'quick-plugin-switcher'` encore 12 fois | `src/github_api.ts`, `src/modal_components.ts`, `src/plugin_updates.ts`, `src/main_modal.ts` | faible | faible | plus tard |
| N-12 | `app.isMobile` et `Platform.isMobile` mélangés | `src/main_modal.ts`, `src/groups.ts`, `src/modal_utils.ts` | faible | faible/moyen | plus tard |
| N-13 | Augmentation globale de `DataAdapter.getFullPath` | `src/types/global.d.ts`, `src/modal_utils.ts` `getPluginFolderPath`, `isDevelopmentPlugin` | faible | moyen | plus tard |
| N-14 | Classement des tests + angles morts mesurés (voir tableau ci-dessus) | `scripts/test-*.ts` | faible | moyen | plus tard (au fil des correctifs) |
| N-15 | Session de maintenance : `obsidian@1.12.3` / `obsidian-typings@5.18.0` figés, formatage Prettier global, `scripts/audit-plugin.ts` à retirer | `yarn.lock`, `docs/CHANGEMENTS_FUTURS.md` | faible | moyen | plus tard, séparément |
| N-16 | Relever `minAppVersion` 1.5.7 → 1.13.4 (APIs : `Vault.getAllFolders`, `window.open('_external')`, `setDestructive`, réglages déclaratifs, `ConfirmationModal`, affichage natif du slider) | `manifest.json`, `src/settings.ts`, `src/suggester.ts`, `src/modal_components.ts`, `src/secondary_modals.ts` | faible | moyen | plus tard, proposition séparée |
| **N-17** | Le `data.json` de QPS est recopié dans la cible (toggle actif par défaut) → écriture dans le `data.json` cible, contraire à I-1 | `src/vault_export.ts` : `ExportToVaultModal.copyPluginData`, `runExport`, `copyPluginDirectoryAtomic`, `shouldSkipExportEntry` | haute | faible/moyen | **tranché et corrigé dans la PR #44** : case `Data` par plugin + case maîtresse `Data for all` |
| **N-18** | La release ne lance ni lint ni tests ; `scripts/release.ts` non plus | `.github/workflows/release.yml`, `scripts/release.ts` | moyenne | faible | **corrigé** : `check:versions` + `lint` + `test:all` + `build` avant publication et avant tag |
| **N-19** | `document`/`window` globaux : raccourcis, `elementFromPoint`, focus recherche, copie de sélection en fenêtre détachée | `src/main_modal.ts`, `src/community-plugins_modal.ts`, `src/modal_utils.ts` (`getElementFromMousePosition`, `focusSearchInput`), `src/utils.ts` (`getSelectedContent`) | inconnue (hypothèse) | faible | ne pas faire avant recette manuelle |
| **N-20** | Couverture CI/process et trous identifiés ; `check:plugin-ids` dépend du réseau | `.github/workflows/ci.yml`, `scripts/check-community-plugin-ids.ts`, ruleset « CI master » | faible | faible | **points 1–3 faits** (release vérifiée, `test:all`, `check:versions`) ; point 4 (`prettier --check`) plus tard, avec N-15 |

## Vérifié / non vérifié dans cette passe

**Vérifié par lecture** : N-01 (les trois fonctions et l'absence de `process` dans `cb`), N-02 (`computeExportTargetEnabledState`, `syncTargetCommunityPlugins`), N-04 (garde `modal.app.isMobile` dans `groupMenuCPM`, compteur de `byGroupDropdowns`), N-17 (chaîne complète du toggle jusqu'à `copyDirectoryContents`), N-18, N-19 (7 emplacements), N-20 (`release.yml`, `ci.yml`, `check-community-plugin-ids.ts`, ruleset via l'API).
**Vérifié par exécution** : `yarn build`, `yarn lint`, 17/17 suites vertes ; durées ; 20 mutations dans `src/` (toutes restaurées, arbre propre).
**Non vérifié** : comportement réel dans Obsidian 1.13.4/1.15/1.16 (fenêtre détachée, thème clair, mobile physique, redémarrage de coffre cible) ; effet exact de règles QPS héritées par copie du `data.json` (N-17) ; la rédaction exacte du CHANGELOG sur `_external` au-delà de la note v1.9.0 ; la protection de branche côté GitHub au-delà du ruleset lisible par l'API (403 sur `branches/master/protection`).

## Écarté volontairement

Architecture en sous-dossiers et objectif zéro cycle ; fusion `QPSModal`/`CPModal` ; `github_install.ts` ; parseur de notes partagé ; façades `desktop_bridge` / `obsidian_plugins` ; `preversion` ; formatage Prettier global dans les correctifs ; montée générale des dépendances ; remplacement de `fflate` ; optimisations non mesurées ; **Dependabot** ; couverture de code ; **`check:plugin-ids` en CI** ; fusion `desktop-filter` → `platform` ; toute référence non vérifiable dans le code ou dans le CHANGELOG d'`obsidianmd/obsidian-api`.
