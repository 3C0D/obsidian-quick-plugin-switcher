# Tests et vérifications — Quick Plugin Switcher

> État vérifié le 29 novembre 2026 contre le code et le manifest `9.1.1`. Ce document décrit les vérifications existantes, ce qu'elles couvrent réellement et ce qu'elles ne couvrent pas. Le code reste la source de vérité.

## Commandes

Les dépendances s'installent avec Yarn (le dépôt l'exige via `engines` et `.npmrc`) :

```bash
yarn install --frozen-lockfile
```

Les quatre suites de tests, dans l'ordre de coût croissant :

```bash
yarn test:plugin-batch   # opérations groupées (activation / désactivation par lot)
yarn test:plugin-zip     # installation d'une release ZIP et protection des fichiers d'état
yarn test:dev-plugin     # protection des plugins de développement, rollback ZIP, installation GitHub
yarn test:catalog        # cache communautaire, migration de data.json, sécurité des données
```

Tout lancer d'un coup, en arrêtant à la première erreur :

```bash
yarn build && yarn lint \
  && yarn test:plugin-batch && yarn test:plugin-zip \
  && yarn test:dev-plugin && yarn test:catalog \
  && git diff --check && echo "Toutes les vérifications sont passées"
```

> **Note sur `yarn prettier`** — la commande n'est pas dans la chaîne ci-dessus, car la configuration Prettier du dépôt (`useTabs: false` dans `.prettierrc`) est incohérente avec le code existant, qui est indenté avec des onglets. `yarn prettier` signale donc 24 fichiers d'avant cette PR, et `yarn prettier:fix` les reformaterait tous les 24 — à éviter si vous voulez un diff minimal. Pour vérifier uniquement les fichiers que vous avez modifiés : `./node_modules/.bin/prettier --use-tabs --check <fichiers>`.

Chaque suite dure quelques secondes au plus et n'a pas besoin d'Obsidian ni du réseau (sauf `yarn check:plugin-ids`, voir plus bas).

## Les quatre suites de tests

Il n'y a pas de cadre de test (pas de Jest, de Vitest ni de Mocha) : chaque suite est un script `tsx` exécuté directement par Node, qui s'appuie sur `node:assert/strict` et se termine par un code de sortie non nul en cas d'échec. Deux modèles coexistent :

- **import direct** pour les modules qui n'importent pas Obsidian (`src/plugin_batch.ts`, `src/catalog.ts`) : le script importe le code source tel quel ;
- **bundle esbuild + module `obsidian` simulé + coffre temporaire réel** pour tout ce qui touche à Obsidian (`Modal`, `Notice`, `Platform`, `normalizePath`, `requestUrl`…) : le script construit les modules visés dans un dossier temporaire, remplace `obsidian` par un stub minimal, puis exécute les mêmes fonctions contre un faux `app` branché sur un vrai système de fichiers.

### `yarn test:plugin-batch` — `scripts/test-plugin-batch.ts`

Cible `src/plugin_batch.ts` (import direct, 23 assertions). Vérifie le moteur des actions par lot utilisé par les groupes et par « tout activer / tout désactiver » :

- une désactivation par lot continue après l'échec d'un plugin (`onunload` en erreur) : les autres sont traitées, l'échec est renvoyé dans `failed` avec le nom du plugin ;
- une restauration par lot se comporte de la même façon et vide l'état de restauration même quand un plugin échoue ;
- une erreur levée **après** une désactivation réussie n'invalide pas le résultat ;
- un lot entièrement réussi renvoie tous les ids dans `succeeded` ;
- les ids déjà dans l'état demandé sont ignorés et classés dans `skipped` (pas de double activation) ;
- deux opérations groupées concurrentes sur la même fenêtre : la seconde est ignorée (`withPluginBatchLock` renvoie `false`) ;
- le verrou est libéré même quand l'opération échoue.

`console.error` est capturé pendant l'exécution pour vérifier que les échecs sont bien journalisés sans polluer la sortie.

### `yarn test:plugin-zip` — `scripts/test-plugin-zip.ts`

Cible `src/plugin_zip.ts` (bundle esbuild, coffre temporaire réel, adaptateur système de fichiers avec panne d'écriture injectable). Vérifie ce qu'une release ZIP a le droit d'écrire dans le dossier du plugin :

- `preparePluginReleaseArchive()` exclut les fichiers d'état du plugin situés à la racine : `data.json` et `community-catalog.json` ;
- la protection est insensible à la casse (`DATA.JSON`) et s'applique aussi quand l'archive est imbriquée dans un dossier (`mon-plugin/data.json`) ;
- un `data.json` **imbriqué** (`assets/data.json`) reste une ressource ordinaire et s'installe normalement ;
- `isProtectedPluginStateFile()` ne protège que la racine : ni les sous-dossiers, ni `main.js`, ni un chemin vide, ni `../data.json`, ni `/data.json` ;
- lors d'une mise à jour, `data.json` et `community-catalog.json` restent **octet pour octet identiques** pendant que `main.js`, `styles.css` et les ressources sont mis à jour, et `manifest.json` est réécrit depuis la release ;
- un fichier présent dans le dossier mais absent de l'archive n'est pas touché ;
- `extractPluginReleaseArchive()` filtre une seconde fois les fichiers d'état : un appelant qui contournerait la préparation ne peut rien écraser ;
- une installation fraîche ne crée jamais de `data.json` à partir de l'archive ;
- sur échec d'écriture en cours de mise à jour, le retour arrière restaure `main.js`, `manifest.json` et `styles.css`, sans toucher aux fichiers d'état ;
- sur échec d'une installation fraîche, le dossier partiel est supprimé.

### `yarn test:dev-plugin` — `scripts/test-dev-plugin.ts`

Cible `src/modal_utils.ts`, `src/plugin_zip.ts`, `src/secondary_modals.ts` et `src/groups.ts` (bundle esbuild, stub `obsidian`, `requestUrl` simulé, coffre temporaire réel, 59 assertions). Vérifie la protection des plugins de développement et les retours arrière :

1. détection ordonnée d'un dossier de développement (`.git`, puis `package.json`, puis `node_modules`) et arrêt au premier indice ;
2. les plugins installés depuis une release ZIP qui contiennent `package.json` ou `node_modules` ne doivent pas être pris à tort pour des plugins de développement ;
3. garde-fou de désinstallation, nettoyage du mode ZIP et dialogue de confirmation destructif ;
4. désinstallation par groupe : annulation → les plugins de développement sont ignorés avec un `Notice` tandis que les autres sont désinstallés ; confirmation → tout est désinstallé ;
5. refus d'installer par-dessus un dossier de développement, retour arrière ZIP unitaire et parcours de `AddGitHubPluginModal` :
   - 5a. refus d'enregistrer le dépôt/le ZIP pour un plugin de développement déjà installé ;
   - 5b. échec d'une installation ZIP fraîche **avant** le chargement du manifest : le dossier extrait est supprimé, même avec `package.json`/`node_modules` ;
   - 5c. échec **après** le chargement du manifest : retour arrière via `uninstallPluginAndClearSource` ;
   - 5d. échec sur un dossier **préexistant** : ni désinstallation ni suppression, les fichiers de l'utilisateur restent intacts ;
6. un plugin de développement dont le dépôt correspond au catalogue officiel n'est jamais classé comme officiel.

### `yarn test:catalog` — `scripts/test-community-catalog.ts`

Cible `src/catalog.ts` (import direct, 21 tests, catalogue généré de 9 000 plugins). Chaque test est isolé : un échec est affiché et la suite continue, le code de sortie est non nul si au moins un test échoue. Couvre la séparation `data.json` / `community-catalog.json` :

- détection du catalogue inline (ancien format) et ignorance du format marqué `catalogFormatVersion` ;
- migration : écriture du cache, `data.json` réduit (6,76 Mo → 16,6 Ko sur les données générées), absence de seconde migration au redémarrage suivant, chargement différé ;
- conservation des groupes, drapeaux `hidden`, marqueurs `hasNote`, dépôts/ZIP non officiels, dossier de notes et de toutes les préférences ;
- conservation des entrées orphelines (plugins disparus du catalogue) avec leurs métadonnées ;
- échec d'écriture du cache : la migration échoue, aucun fichier partiel ne subsiste, et `saveSettings()` écrit un `data.json` complet au format antérieur — rien n'est perdu ;
- une migration en échec ne bloque jamais l'interface (`ensureCatalog()` se résout, le catalogue inline reste utilisable, la migration est retentée ensuite) ;
- un catalogue récupéré mais impossible à mettre en cache reste inline dans `data.json` ;
- cache absent, corrompu (JSON tronqué), incompatible (autre `version`) : signalé, ignoré, jamais fatal ;
- cache absent : `ensureCatalog()` ne touche pas au réseau ; un `refreshFromNetwork()` sans réponse renvoie `false` sans lever d'exception ;
- appels concurrents à `ensureCatalog()` : une seule lecture du fichier ;
- sauvegardes pendant le chargement du cache : les données utilisateur ne sont pas perdues ;
- sauvegardes pendant une migration : le cache est écrit et vérifié **avant** que `data.json` ne soit allégé ;
- rechargement externe des réglages (`onExternalSettingsChange`) : le catalogue en mémoire est réappliqué et les nouvelles données utilisateur prises en compte ;
- retour d'un `data.json` ancien format alors qu'un cache existe : le **cache** l'emporte et n'est pas réécrit ;
- invariants d'interface avec et sans catalogue chargé (aucun champ `undefined`, `settings.plugins` vide avant le chargement différé) ;
- écriture vérifiée : contenu tronqué, version modifiée ou identifiant altéré sont détectés ;
- installation fraîche : aucun cache écrit avant un fetch, puis création du cache à la première récupération ;
- la fusion suit l'ordre du catalogue et conserve les personnalisations hors catalogue ;
- les écritures du cache sont sérialisées (aucun recouvrement, aucun fichier temporaire résiduel) ;
- emplacement de cache indisponible : tout reste dans `data.json`.

## Autres vérifications

| Commande | Ce qu'elle vérifie |
| --- | --- |
| `yarn build` | `tsc -noEmit -skipLibCheck` (typage de `src/` et `scripts/`) puis le bundle esbuild de production. Écrit `main.js` à la racine (ignoré par Git). |
| `yarn lint` | ESLint sur tous les `.ts`. |
| `yarn prettier` | Conformité au formatage Prettier. **Non fiable comme garde-fou** : la config `useTabs: false` est incohérente avec le code en onglets, la commande échoue sur 24 fichiers préexistants. À remplacer par `prettier --use-tabs --check <fichiers modifiés>` sur les seuls fichiers touchés. |
| `git diff --check` | Espaces et fins de ligne : à lancer avant toute livraison, le dépôt n'a pas de hook. |
| `yarn check:plugin-ids` | Valide les identifiants du catalogue officiel contre `isValidPluginId()`. **Nécessite le réseau** (API GitHub) sauf si un fichier local est passé en argument : `yarn check:plugin-ids /chemin/vers/community-plugins.json`. |

Bon à savoir : `yarn build` compile aussi `scripts/`, donc un script de test doit être valide pour le typage strict — une erreur de type dans un test fait échouer le build.

## Ce que ces tests ne couvrent pas

- **Aucun environnement Obsidian.** Les stubs remplacent `Modal`, `Notice`, `Platform`, `requestUrl`, `setIcon`… Le rendu DOM, les menus contextuels, les raccourcis clavier, le tactile et le cycle de vie réel (`onload`, `onExternalSettingsChange`, `onLayoutReady`) ne sont pas testés.
- **Pas d'intégration continue sur les pull requests.** `.github/workflows/release.yml` ne se déclenche que sur un push de tag et n'exécute que `yarn install` puis `yarn build` : ni lint, ni tests. Les suites doivent être lancées à la main avant toute livraison.
- **Pas de test réseau réel.** `requestUrl` et `fetch` sont simulés ; les limites GitHub (`403`/`429`), les redirects et les archives réelles ne sont vérifiées que par les branchements simulés.
- **Pas de test mobile.** Les parcours `app.vault.adapter` sont couverts par un adaptateur de fichiers, pas par l'adaptateur Capacitor d'Obsidian mobile.
- **Le rollback ZIP reste partiel** : seuls `main.js`, `manifest.json` et `styles.css` sont restaurés. Une ressource écrasée puis un échec peut laisser un mélange d'anciens et de nouveaux fichiers (voir `GUIDE_AGENT_IA.md`).
- **Mesures de performance** : les chiffres affichés par `yarn test:catalog` (tailles, temps de parsing) viennent de données générées et de la machine qui exécute le test, pas d'Obsidian.

Les vérifications manuelles restent indispensables pour : le démarrage réel et l'ouverture des deux fenêtres, un parcours desktop **et** mobile, une installation depuis un dépôt GitHub réel, et un retour arrière ZIP sur une installation réelle.

## Ajouter un test

1. **Choisir le bon modèle.** Module sans import Obsidian → import direct dans un script `tsx`. Sinon → bundle esbuild avec le stub `obsidian` et un coffre temporaire, comme `scripts/test-dev-plugin.ts` ou `scripts/test-plugin-zip.ts`.
2. **Étendre la suite existante** quand le sujet s'y rattache (le catalogue dans `test-community-catalog.ts`, les archives dans `test-plugin-zip.ts`). Un script séparé doit rester réservé à un sujet autonome, avec son entrée `test:*` dans `package.json`.
3. **Respecter les conventions** : `node:assert/strict` avec un message explicite par assertion ; dossier temporaire créé avec `fs.mkdtempSync(os.tmpdir())` et supprimé dans un `finally` ; `console.error`/`console.warn` restaurés en fin d'exécution ; une unique ligne de succès en fin de script (`… tests passed.`) ; code de sortie non nul en cas d'échec.
4. **Vérifier le typage** avec `yarn build` (les scripts sont compilés) et le style avec `yarn lint`, puis `git diff --check`.
5. **Ne pas survendre** : un test ne vaut que ce qu'il affirme. Si un parcours exige Obsidian, le dire dans ce document plutôt que de laisser croire qu'il est couvert.
