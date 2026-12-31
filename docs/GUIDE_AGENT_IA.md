# Guide de travail pour les agents IA

> Repères opérationnels pour modifier QPS sans supposer que les parcours desktop existent aussi sur mobile. Vérifié le 4 décembre 2026 (`manifest.json` `9.5.0`) ; relire le code avant toute modification, car lui seul fait autorité.

## Invariants de plateforme

- `manifest.json` déclare `isDesktopOnly: false` : toute nouvelle fonction doit préserver la compatibilité mobile, ou être explicitement masquée et gardée derrière le contrôle de plateforme adéquat.
- Ne pas confondre `Platform.isDesktop`, `Platform.isDesktopApp`, `Platform.isMobile` et `app.isMobile`. Le projet les emploie pour des capacités différentes. Certaines options du catalogue sont masquées avec `Platform.isDesktopApp`, alors que leurs fonctions vérifient `Platform.isDesktop`. Examiner le chemin d’appel, pas seulement le helper ; aucun prédicat unique ne remplace cet audit.
- Les API Electron (`window.electron`) et les accès Node (`window.require('fs')`, `window.require('path')`) sont réservés aux parcours filesystem desktop. Pour les fichiers du coffre, préférer `app.vault.*` ou `app.vault.adapter.*` ; dialogues système et chemins absolus hors du coffre n’ont pas d’équivalent portable automatique. Ne pas ajouter d’import Node statique au niveau du module afin de préserver le démarrage sur Obsidian mobile.
- L’ensemble du flux **Import / export plugins** (`src/community_sync.ts` et `src/vault_export.ts` : export/import JSON, import/export entre coffres) utilise des dialogues système Electron / Node `fs` et est **desktop seulement**. Le sous-menu est masqué hors desktop dans `src/modal_components.ts` (`Platform.isDesktop`) et chaque fonction retourne une notice hors desktop. L’import par liste JSON exige le catalogue (`await modal.plugin.ensureCatalog()` + `isCommunityPluginCatalogLoaded()`) ; l’import/export entre coffres copient les dossiers atomiquement (utilisables hors ligne ; `ensureCatalog()` sert uniquement à afficher les badges `Official` / `Unofficial`).
- **Format des listes :** import et export utilisent un tableau d’identifiants. `getInstalled(app)` exporte les clés des manifests installés ; l’import filtre ensuite ces IDs contre le catalogue communautaire courant. Ne pas transformer le format en objet sans adapter simultanément l’import et les données sauvegardées.
- Menus contextuels, survol et raccourcis clavier n’ont pas les mêmes affordances sur tactile. Les modals ajoutent boutons d’actions et chemins de tap/double-tap ; ne pas supprimer ces handlers en refactorisant les événements.
- Les cibles Desktop/Mobile/Both et `isDesktopOnly` doivent rester cohérentes au démarrage, dans les commutateurs et dans les commandes QPS générées.

## État et comportement à préserver

- Les réglages sont persistés par coffre. Pour une nouvelle option, ajouter sa valeur par défaut dans `src/types/variables.ts` et réparer les anciennes valeurs de façon non destructive dans `loadSettings()` (`src/main.ts`). Ne pas remplacer tout l’état d’un plugin si cela risque d’effacer groupes, notes, délai, provenance ou cible.
- **Répartition des données communautaires :** le catalogue officiel et ses compteurs sont publics et vivent dans `community-catalog.json`, à côté de `data.json`, qui ne conserve que les personnalisations (groupes, masqué, notes) et les préférences. Ne pas remettre `commPlugins` ou `plugins` en entier dans `data.json` : passer par `CommunityCatalogManager` (`src/catalog.ts`). Ce fichier n’est chargé qu’après l’initialisation (ou à la demande), donc `settings.plugins` est vide au démarrage ; toute fonction qui a besoin du catalogue appelle `await plugin.ensureCatalog()` et garde le comportement neutre prévu quand il est absent.
- Les groupes installés et communautaires sont séparés, numérotés de 1 à 6 et peuvent se chevaucher. Réduire le nombre via les réglages retire les associations supérieures après confirmation.
- **Garde QPS :** les menus individuels et les actions de lot de groupe (`installAllPluginsInGroup()` et `uninstallAllPluginsInGroup()` dans `src/groups.ts`) excluent explicitement `SELF_PLUGIN_ID` (`quick-plugin-switcher`). La désinstallation par groupe demande confirmation (confirmation dédiée s’il y a des plugins de développement, confirmation destructive sinon).
- L’état activé souhaité, l’état runtime, les délais et la cible de plateforme sont liés. Utiliser les API de gestion de plugins Obsidian et respecter les wrappers de synchronisation de `src/main.ts` ; éviter de modifier uniquement `settings.installed[id].enabled` ou d’appeler une autre API sans vérifier ses effets sur les délais.
- **Temporary Switch :** utiliser uniquement `enablePlugin` / `disablePlugin`, sans `...AndSave` ni sauvegarde QPS. `installed[id].enabled` conserve la préférence enregistrée ; le registre de session de `src/temporary_switch.ts` fournit l’état effectif. Préserver les gardes de resynchronisation de `main.ts`, les wrappers et le nettoyage des marqueurs lors des bascules ordinaires ou par lot. Clear restaure la préférence enregistrée sans sauvegarde. Ne pas réintroduire un cycle qui sauvegarde l’état inverse. Le risque de persistance après un `...AndSave` sur un autre plugin nécessite le contrôle manuel décrit dans [Tests](TESTS.md#vérification-manuelle-dans-obsidian).
- Les timers de démarrage sont suivis et annulés au déchargement du plugin. Toute nouvelle tâche différée doit avoir le même soin de cycle de vie.
- Sans identifiants du catalogue officiel, la provenance reste neutre : ne pas inférer « non officiel » depuis une absence de données. Les styles de provenance restent neutres et les filtres Official/Unofficial n’affichent pas d’entrées tant que le catalogue n’est pas disponible. Une source GitHub connue peut aussi participer à la classification.
- Les noms, auteurs, descriptions et métadonnées du catalogue sont des entrées externes. Les cartes communautaires les rendent volontairement sous forme de nœuds texte, pas de HTML.
- Les notes communautaires sont dans un fichier Markdown partagé ; le format actuel des titres H1 est `# Nom du plugin (id: plugin-id)` (les anciens titres `# Nom du plugin` sans suffixe restent reconnus lors de la migration/lecture). Les titres H1 dans le corps d’une note ne sont autorisés qu’à l’intérieur d’un bloc de code fermé ; en cas de H1 hors bloc de code ou de bloc non fermé, `SeeNoteModal` affiche une notice, refuse l’enregistrement et **conserve le brouillon ouvert** dans l’éditeur sans effacer la note.

## Garde-fous GitHub et ZIP

- Les opérations de dépôt passent par les fonctions de normalisation/validation de `src/plugin_repository.ts`. Ne pas construire un chemin de plugin à partir d’un identifiant non validé.
- Ne pas contourner `preparePluginReleaseArchive()` / `extractPluginReleaseArchive()` dans `src/plugin_zip.ts`. Le flux valide le manifeste et les chemins de l’archive, limite la ZIP à 100 Mo, la taille décompressée à 256 Mo et à 10 000 entrées, puis, si une écriture échoue, restaure chaque fichier écrasé et supprime ceux que l'archive a créés.
- **Les fichiers d'état du plugin ne viennent jamais d'une archive.** `data.json` (réglages écrits par Obsidian) et `community-catalog.json` (cache communautaire de QPS) sont exclus à la racine du dossier du plugin, sans tenir compte de la casse, par `isProtectedPluginStateFile()` : au moment de préparer l'archive, puis à nouveau à l'extraction. Un `data.json` dans un sous-dossier reste une ressource ordinaire. Toute nouvelle donnée persistée dans le dossier du plugin doit être ajoutée à `PROTECTED_PLUGIN_STATE_FILES`.
- Ne jamais commencer à écrire une archive avant sa validation complète. Le rollback restaure chaque fichier que l'archive a écrasé et supprime ceux qu'elle a créés ; les fichiers du plugin absents de l'archive ne sont pas touchés et les dossiers créés pendant l'opération peuvent rester vides. Les fichiers d'état protégés ne sont jamais concernés.
- Le mode ZIP exécute du code tiers : garder l’avertissement utilisateur et les contrôles de confiance/URL. Une compilation réussie ne remplace pas un test manuel d’installation, de mise à jour et d’échec d’écriture dans Obsidian.
- Les scans de mises à jour sont séparés entre plugins officiels et non officiels. Une réponse GitHub `403`/`429` doit arrêter le scan concerné sans effacer les mises à jour trouvées pendant ce scan.

## Concision (UI, messages et commentaires)

- Garder les textes d’interface, notices, descriptions de réglages et commentaires **succincts**, clairs et orientés vers l’essentiel.
- Éviter le jargon technique côté utilisateur (noms de fichiers internes, détails d’implémentation) et les consignes évidentes.
- Ne pas écrire de longs commentaires qui paraphrasent le code.

## CSS

- Éditer `src/styles.css` (source lisible) ; `scripts/esbuild.config.ts` le compile vers `styles.css` minifié à la racine du dépôt, qui est le fichier livré à Obsidian.

## Carte des modules

- `src/main.ts` : cycle de vie, état du plugin, cibles, délais et catalogues.
- `src/catalog.ts` : cache communautaire séparé, migration de `data.json`, chargement différé et écritures vérifiées.
- `src/main_modal.ts` : modal des plugins installés.
- `src/community-plugins_modal.ts` : modal communautaire (`CPModal`), tri et rendu des cartes.
- `src/github_api.ts` : requêtes réseau GitHub (manifests, releases, README, découverte de dépôts, gestion du rate-limit).
- `src/community_notes.ts` : gestion du fichier partagé de notes communautaires (`updateNotes`, `handleNote`).
- `src/community_sync.ts` : import/export JSON et installation depuis un autre coffre (desktop uniquement).
- `src/vault_export.ts` : export de dossiers complets de plugins (ou de QPS seul) vers un autre coffre avec fenêtre de sélection, badges `Official`/`Unofficial`, détection d’état `obsidian.json` (`open: true`), comparaison `semver`, copie atomique et toggle optionnel de synchronisation de `community-plugins.json` (desktop uniquement).
- `src/modal_components.ts` : recherche, barre d’outils, boutons et gestes souris/clavier/tactile.
- `src/context_menus.ts` : menus contextuels des deux fenêtres et actions de groupes associées.
- `src/plugin_updates.ts` : recherche, annulation et application des mises à jour officielles et non officielles.
- `src/plugin_commands.ts` : commandes de bascule dans la Command Palette Obsidian.
- `src/modal_utils.ts` : fonctions transversales, provenance et opérations plugin.
- `src/plugin_repository.ts` : normalisation et validation des dépôts GitHub, extraction des comptes et classement des candidats.
- `src/repository_history.ts` : normalisation de l’historique des dépôts GitHub.
- `src/platform_policy.ts` : règles pures de compatibilité Desktop/Mobile.
- `src/readme.ts`, `src/readme_loader.ts` : réécriture des liens/images et chargement borné des README GitHub.
- `src/groups.ts` : création et modification des groupes.
- `src/secondary_modals.ts` : README, notes, installation GitHub et dialogues.
- `src/settings.ts`, `src/settings_normalization.ts`, `src/suggester.ts`, `src/vault_chooser.ts`, `src/types/variables.ts`, `src/types/global.d.ts` : réglages, validation/réparation, suggestions, choix de coffre et modèles.
- `src/plugin_id.ts`, `src/plugin_zip.ts` : validation d’identifiant et sûreté des archives.
- `src/temporary_switch.ts` : état temporaire de session en mémoire.
- `src/plugin_batch.ts` : verrouillage et exécution des opérations par lot.
- `src/translate.ts` : intégration facultative à `obsidian-translate`.
- `src/utils.ts` : petits utilitaires partagés.
- `src/styles.css` → `styles.css` : feuille de style source et version minifiée à la racine du dépôt.

## Vérifications avant de terminer

1. Repérer les appels et comportements existants avant de modifier une fonction partagée ; conserver les commentaires existants. Les nouveaux commentaires et le code restent en anglais.
2. Exécuter `yarn check:versions`, `yarn lint`, `yarn test`, `yarn build` et `git diff --check` (18 suites au total, liste dans [Tests](TESTS.md)).
3. `yarn test` exécute tous les fichiers `tests/*.test.ts` ; pour un seul test, utilise `yarn tsx --test tests/platform.test.ts` en adaptant le chemin. `yarn check:versions` compare `manifest.json`, `package.json` et `versions.json`. La CI (`.github/workflows/ci.yml`) exécute `yarn check:versions`, `yarn lint`, `yarn test` puis `yarn build` sur chaque pull request et push vers `master` ; la publication (`release.yml`) et le script local `yarn release` exécutent les mêmes contrôles dans le même ordre avant un tag. Le contenu de chaque test est décrit dans [Tests](TESTS.md).
4. Pour une logique de plateforme, vérifier au minimum les parcours desktop et mobile dans Obsidian ou un environnement mobile fiable. Tester les menus tactiles, pas seulement les raccourcis.
5. Pour une modification d’installation/mise à jour, tester une source réelle, les refus/erreurs réseau et le rollback avant d’affirmer que le parcours est validé.

Voir aussi l’[inventaire des fonctionnalités](FONCTIONNALITES.md) pour la liste actuelle des fonctions utilisateur.
