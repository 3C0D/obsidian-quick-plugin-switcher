# Audit QPS — 2 décembre 2026

## Objet et état de référence

Ce document remplace l'ancien rapport et son historique détaillé. Il sert de référence pour les prochaines corrections, à réaliser séparément avec validation de l'utilisateur.

- Référence de travail après synchronisation : `92e8670`, identique à `origin/master`, version 9.5.0.
- La revue a été effectuée avant cette synchronisation. Une comparaison des fichiers a confirmé que seules les métadonnées de version (`manifest.json`, `package.json`, `versions.json`) et `.github/workflows/release-body.md` différaient du contenu de master ; le code examiné est donc identique.
- Le remplacement initial du document ne comportait aucun correctif métier. Les corrections ultérieures sont suivies ci-dessous.
- Les anciennes corrections sont conservées dans l'historique Git. Leur présence ne prouve pas que tous les chemins voisins sont couverts.

## 1. Résumé

Le projet dispose de protections et de tests utiles. Les gains attendus viennent de corrections ciblées et de séparations progressives entre interface et opérations métier, pas d'une réécriture générale.

Principaux constats :

1. Les notes peuvent écraser une modification concurrente du fichier partagé (A2, connu et différé).
2. Le délai de groupe accepte les valeurs négatives et ne protège pas suffisamment la validation et les erreurs par plugin.
3. Des états tactiles et minuteurs d'interface sont partagés ou non rattachés au cycle de vie de la fenêtre.
4. La réduction du nombre de groupes ne recalcule pas la visibilité des fiches.
5. Le démarrage effectue une sauvegarde systématique des réglages ; son coût réel doit être mesuré avant toute optimisation.

Aucun nouveau défaut critique démontré. Ce n'est pas une certification d'absence de vulnérabilités.

## 2. Suivi et ordre proposé

Une case ne doit être cochée qu'après correction et compte rendu des validations réellement exécutées.

- [x] I2 — délai de groupe : validation, anti-double déclenchement, isolation des erreurs.
- [x] I4 — visibilité après réduction du nombre de groupes.
- [x] M4 — même analyseur pour détection et édition des notes.
- [x] M3 — chemin de repli fondé sur `vault.configDir`.
- [x] I3 — cycle de vie des interactions tactiles et minuteurs.
- [x] M2 — instrumentation et sauvegarde conditionnelle au démarrage ; comparaison réelle après correction restante.
- [x] M5 — retour explicite des erreurs de sauvegarde des réglages.
- [x] M6 — import externe : isoler les manifests invalides.
- [x] H1 — vérifier les dépendances prétendument inutilisées et leur configuration.
- [ ] H2 — décider des versions de dépendances et du contrôle de formatage.
- [ ] M1/M7 — extractions métier et évolution des tests, progressivement.

Sujets nécessitant un accord spécifique, sans les réintroduire implicitement dans les travaux :

- **I1 / A2 : édition concurrente des notes**, volontairement différée précédemment.
- **I5 : réconciliation des réglages externes à chaud**, volontairement différée.
- **I6 : adaptation des accès internes**, à traiter lorsqu'une modification le justifie ; aucune incompatibilité précise démontrée.

## 3. Défauts fonctionnels et risques identifiés

Les emplacements sont ceux de la revue ; les lignes évolueront avec les corrections. « Confirmé par lecture » ne signifie pas « reproduit dans Obsidian ».

### I1 — Sauvegarde des notes sur une ancienne copie du fichier — connu, différé

**Source :** `src/community_notes.ts`, `handleNote()`, callback de sauvegarde et `cb()`.

**Preuve :** le contenu du fichier est lu à l'ouverture, conservé dans une fermeture, puis réutilisé pour construire le fichier complet envoyé à `vault.modify()`. Une modification externe ou une autre fenêtre peut donc être écrasée.

**Correction proposée :** transformer le contenu courant avec `Vault.process()`, rechercher de nouveau la section exacte dans cette transformation et détecter une modification concurrente de la section éditée. Traiter séparément la création d'un fichier absent. Conserver les règles de tri et de paragraphes.

**Risque de régression : moyen. Effort : moyen.**

A2 était déjà identifié et volontairement différé. Ne pas l'appliquer sans décision explicite.

### I2 — Délai de groupe : validation et robustesse du lot — corrigé

**Source :** `src/groups.ts`, environ 103–154, `addDelayToGroup()`, `setDelay()`, `applyGroupDelay()`.

**Preuves :**

- `parseInt(input.value) || 0` accepte une valeur négative.
- `!!installed[id].time` considère cette valeur comme un délai actif.
- Entrée et blur appellent `setDelay()` sans garde de validation unique.
- La boucle de désactivation/réactivation ne capture pas les erreurs par plugin : un rejet arrête les suivants et peut empêcher la réouverture de la fenêtre.

**Correction proposée :** nombre fini positif ou nul, validation unique, gestion des erreurs par plugin et bilan cohérent avec l'état réel. Vérifier les conséquences des mutations avant activation.

**Risque : moyen. Effort : moyen.** Défauts de code confirmés ; double déclenchement UI à reproduire.

### I3 — État tactile partagé et minuteurs d'interface non suivis — corrigé

**Source :** `src/modal_components.ts`, environ 792–920, `handleTouchStart()`, `handleDblClick()`, `pressDelay()` et éditeur du délai individuel.

**Preuves :** `touchCount`, `clickTimeout` et `element` sont des variables de module. Des tâches de 250 ms et 100 ms ne sont pas enregistrées dans le registre des délais du plugin. Le callback asynchrone du délai individuel utilise un `finally` sans capture locale de l'erreur de `modal.addDelay()`.

**Correction proposée :** état propre à la fenêtre, annulation et remise à zéro à sa fermeture, capture des rejets. Réutiliser les mécanismes de cycle de vie existants sans ajouter un second registre global.

**Risque : moyen. Effort : moyen.** La structure est confirmée ; aucun symptôme précis n'a été reproduit sur appareil physique.

### I4 — Réduction des groupes : visibilité non recalculée — corrigé

**Source :** `src/settings.ts`, environ 214–245, `handleGroupReduction()`.

**Preuve :** les appartenances supprimées sont filtrées, mais `groupInfo.hidden` / `groupCommInfo.hidden` ne sont pas recalculés. Une fiche uniquement rattachée à un groupe masqué supprimé peut rester masquée.

**Correction proposée :** recalculer la visibilité à partir des appartenances restantes, pour les deux fenêtres. Les chemins de retrait de `groups.ts` appliquent déjà cette règle.

**Risque : faible à moyen. Effort : faible.** Confirmé par lecture ; essai graphique restant.

### I5 — Réglages externes : ressources actives non réconciliées — limite acceptée

**Source :** `src/main.ts`, `onExternalSettingsChange()`.

**Preuve :** recharge les réglages via `loadSettings()` sans reconstruire les commandes et minuteurs actifs.

**Proposition :** informer du besoin de recharger QPS lorsqu'un changement externe concerne ces ressources, avant d'envisager une reconfiguration complète à chaud.

**Risque : moyen. Effort : faible pour l'information, élevé pour une réconciliation complète.** Sujet déjà différé ; ne concerne pas indistinctement les changements effectués dans l'interface QPS.

### I6 — Accès internes : point de compatibilité, pas bug démontré

**Sources :** `src/main.ts` (wrappers du gestionnaire de plugins), `src/community_sync.ts` (Electron), `src/types/global.d.ts` (`DataAdapter.getFullPath`).

**Preuve :** dépendance à `app.plugins`, à des détails Electron et à une augmentation globale supposant une capacité de l'adaptateur.

**Proposition :** isoler ces appels dans une petite frontière typée et vérifier les capacités ou utiliser `FileSystemAdapter` selon le contexte. Garder les protections de plateforme.

**Risque : moyen. Effort : moyen.** Aucun remplacement public complet vérifié pour la gestion des plugins ; ne pas promettre leur suppression ni déclarer une incompatibilité non observée.

## 4. Maintenabilité et correctifs mineurs

### M1 — Modules volumineux et dépendances croisées

Tailles observées : `secondary_modals.ts` 1 407 lignes, `modal_utils.ts` 1 206, `modal_components.ts` 987, `community-plugins_modal.ts` 872, `groups.ts` 848, `main.ts` 655.

La taille seule n'est pas un défaut. En revanche, `modal_utils.ts` mélange tri, activation, installation, fichiers et README ; `secondary_modals.ts` réunit des fenêtres de responsabilités différentes. `github_api.ts` dépend de validateurs placés dans `modal_utils.ts`. Un import croisé runtime est visible entre `community_notes.ts` et `secondary_modals.ts`.

**Proposition :** extraire des opérations métier cohérentes, notamment l'installation GitHub et les validateurs purs, sans découper chaque fonction dans son propre fichier. Les petits modules ciblés existants sont justifiés.

**Risque : moyen. Effort : moyen par extraction, élevé globalement.**

### M2 — Sauvegarde systématique au démarrage — corrigé, mesure après correction restante

**Source :** `src/main.ts`, `initializePlugin()` / `syncEnabled()`.

`syncEnabled()` sauvegarde les réglages même sans changement, avant `handleDelayedPlugins()`.

**Proposition :** instrumenter les étapes, puis sauvegarder seulement si nécessaire. Ce constat ne démontre pas la cause des quelque 865 ms observées à froid. Ne pas déplacer artificiellement l'initialisation pour améliorer un compteur.

**Risque : faible à moyen. Effort : faible pour la garde, mesure préalable nécessaire.**

### M3 — Repli `.obsidian` codé en dur — corrigé

**Source :** `src/modal_utils.ts`, environ 128–139, `openDirectoryInFileManager()`.

Le repli utilise `adapter.getFullPath('.obsidian/plugins')`.

**Proposition :** utiliser `vault.configDir` pour le vault courant. Vérifier aussi la manière dont `shell.openPath()` signale un échec, sans présumer que le `catch` couvre tous les cas.

**Risque : faible. Effort : faible.**

### M4 — Détection des notes différente de l'analyse des sections — corrigé

**Source :** `src/community_notes.ts`, `updateNotes()` / `noteHeadings()`.

`updateNotes()` collecte les lignes `# ` sans la gestion des blocs de code de `noteHeadings()`. Un titre montré dans un exemple peut produire un faux indicateur de note.

**Proposition :** réutiliser l'analyseur de sections existant.

**Risque : faible. Effort : faible.**

### M5 — Échec de sauvegarde non transmis à l'appelant — corrigé

**Source :** `src/settings.ts`, environ 128–160, `persistSettings()` / `commitNotesFolder()`.

`persistSettings()` capture l'erreur et retourne normalement ; l'appelant ne distingue pas la préférence enregistrée d'un échec. « Folder created » peut être vrai alors que la préférence ne sera pas conservée.

**Proposition :** résultat explicite ou propagation contrôlée, avec message distinguant création du dossier et enregistrement de la préférence. Conserver le comportement de validation sur blur demandé par l'utilisateur.

**Risque : faible. Effort : faible.**

### M6 — Manifest invalide : arrêt de l'import externe — corrigé

**Source :** `src/community_sync.ts`, `installPluginFromOtherVault()`.

Un même `try/catch` englobe la lecture de tous les manifests ; un JSON invalide interrompt la collecte.

**Proposition :** isoler chaque entrée et signaler les dossiers ignorés.

**Risque : faible. Effort : faible.**

### M7 — Tests et formatage

Certains tests, dont `scripts/test-modal-lifecycle.ts`, extraient des déclarations TypeScript et les exécutent avec `new Function()`. Ils exercent du code réel, mais restent sensibles à sa forme et ne prouvent pas l'intégration complète des modules.

**Proposition :** conserver ces tests ; rendre les nouvelles fonctions métier directement importables lorsque pertinent ; compléter par quelques tests d'intégration. Ne pas mélanger reformatage massif et correction fonctionnelle.

**Risque : faible. Effort : moyen.**

## 5. Compléments issus de l'autre rapport : à vérifier avant action

Ces éléments ne sont pas des défauts indépendamment confirmés par la présente revue. Le retour d'une autre revue les rend utiles à examiner, mais ne remplace pas une vérification locale.

### H1 — Dépendances potentiellement inutilisées

Candidats cités : `@popperjs/core`, `@types/markdown-it`, `json-stringify-pretty-compact`, `cross-env`, `fs-extra`, `jiti`.

L'absence d'import dans `src/` et `scripts/` ne suffit pas : vérifier configurations, commandes et usages indirects avant retrait. Une dépendance de développement n'est pas nécessairement incluse dans le bundle.

### H2 — Versions, formatage et artefacts

Vérifier les versions `latest` / `*`, le rôle du lockfile et l'absence de contrôle Prettier en CI. Décider d'une politique avant modification. La présence d'un `styles.css` généré et commité n'est pas automatiquement une anomalie : vérifier le processus de livraison. Ne pas changer ces conventions dans un correctif fonctionnel.

### H3 — Vérifications natives restantes

- Persistance des bascules temporaires après sauvegarde d'un autre plugin et après redémarrage.
- ZIP : noms particuliers Windows, liens symboliques préexistants et limites des protections.
- Concurrence des mises à jour et mémoire des téléchargements.

Ce sont des vérifications à mener, pas des exploitations ou pertes d'état démontrées.

## 6. API natives : possibilités et compatibilité

Le minimum déclaré est Obsidian 1.5.7. Les versions ci-dessous proviennent des déclarations officielles consultées pendant la revue.

| API | Usage pertinent | Précaution |
| --- | --- | --- |
| `Vault.process()` | Transformation des notes sur le contenu courant | Depuis 1.1.0 ; ne résout pas seul les conflits sur une même section |
| `Component.registerDomEvent()` | Nettoyage des événements | Le composant doit suivre la durée de vie de la fenêtre |
| `Vault.getAllFolders()` | Éviter de parcourir tous les fichiers dans `FolderSuggest` | Depuis 1.6.6 : fallback ou relèvement du minimum requis |
| `ConfirmationModal` | Éventuel remplacement d'une confirmation personnalisée | Déclaré depuis 1.13.0 ; disponibilité et compatibilité à vérifier avant adoption |
| `vault.configDir` | Chemin de configuration du vault courant | Ne décrit pas un vault externe |
| `AbstractInputSuggest`, `SuggestModal` | Suggestions natives | Déjà utilisés : ne pas les réinventer |

Aucun équivalent public complet vérifié pour les opérations internes du gestionnaire de plugins.

## 7. Bonnes pratiques à préserver

- Lots séquentiels, déduplication, verrou et vérification de l'état réel dans `plugin_batch.ts`.
- Politique de plateforme centralisée ; priorité à l'incompatibilité native.
- État temporaire séparé de l'intention persistante.
- Cache communautaire séparé des données utilisateur, migration prudente et écritures sérialisées.
- Résultats réseau typés et protections contre les réponses README obsolètes.
- Contrôles ZIP : chemins, limites, fichiers d'état protégés et mécanisme de restauration. Cela ne certifie pas tous les cas Windows ou symlinks.
- Registre unique des fenêtres QPS, `Modal` natif et fermeture standard. Ne pas réintroduire `ManagedModal` ou un registre global par application.
- Sauvegarde exacte avant réparation structurelle des réglages ; pas de double sérialisation globale.
- Suites de régression et CI existantes.
- Notes : fichier Markdown unique, sélection par titre exact, Save/Cancel, aucun enregistrement au blur de l'éditeur ; ouverture et annulation sans création de note.

## 8. Vérifications réalisées et limites

### Lecture

Revue transversale du démarrage, réglages, plateformes, notes, groupes, délais, fenêtres, import de vaults, mises à jour, réseau, cache, README, ZIP, types, tests et CI.

Les quelque 12 000 lignes TypeScript n'ont pas été relues intégralement ligne par ligne. Les documents historiques locaux n'ont pas tous été consultés pendant cette revue. Les affirmations de couverture exhaustive d'un autre rapport ne sont pas reprises comme preuve.

### Exécution pendant l'audit

| Commande | Résultat |
| --- | --- |
| `yarn build` | Bloqué : `tsc: not found` ; arrêt avant génération |
| `yarn lint` | Bloqué : `eslint: not found` |
| Chacune des 17 commandes `test:*` de `package.json` | Bloquée : `tsx: not found` |
| `git diff --check` | Réussi |

Aucune dépendance installée pendant la revue. Aucun résultat vert historique n'est une validation de cette session. Pour lancer toutes les suites, exécuter leurs scripts explicitement ou utiliser un agrégateur adapté : `yarn test:*` n'est pas une commande générique garantie.

Le checkout comportait des changements préexistants lors de la revue. Ils ont été préservés ; avant synchronisation avec master, ils ont été sauvegardés dans un stash local. Après synchronisation, l'arbre était propre et identique à `origin/master`.

### Références réellement consultées

- [Déclarations officielles Obsidian](https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts) : méthodes et versions d'introduction citées.
- [Plugin d'exemple officiel, point d'entrée](https://github.com/obsidianmd/obsidian-sample-plugin/blob/master/src/main.ts) : orchestration et nettoyage natif. Le premier essai sur le chemin racine a renvoyé 404 ; le chemin sous `src/` a ensuite été consulté.
- [Obsidian Tasks, point d'entrée](https://github.com/obsidian-tasks-group/obsidian-tasks/blob/main/src/main.ts) : délégation vers des collaborateurs métier. Seul un fragment du point d'entrée a été examiné, pas tout le dépôt ni sa maintenance.

### Non vérifié dans cet environnement

Obsidian graphique, Android/iOS physiques, Windows, synchronisation réelle, profil de performance à froid, persistance réelle de tous les états temporaires, particularités ZIP Windows/symlinks.

Le fonctionnement des délais au démarrage n'est pas déclaré défectueux : les derniers essais utilisateur avaient montré un démarrage différé correct. Aucune interception supplémentaire de `saveConfig()` n'est justifiée par l'ancienne hypothèse.

## 9. Méthode pour chaque correction

1. Relire le chemin concerné et confirmer le comportement actuel.
2. Expliquer le changement fonctionnel et son périmètre.
3. Ajouter une régression ciblée, puis appliquer un correctif limité.
4. Exécuter les vérifications disponibles et distinguer blocage d'environnement et échec du code.
5. Mettre à jour ici le statut, les résultats exacts et les essais Obsidian restant à faire.
6. Ne pas enchaîner silencieusement sur le point suivant.

### Correction I2 réalisée

- Saisie convertie en nombre fini positif ou nul ; vide = 0. Les valeurs négatives, infinies ou mal formées ne modifient pas les réglages et peuvent être corrigées dans le champ. Les secondes décimales sont acceptées.
- Validation unique pour Entrée + blur, avec retrait des deux callbacks avant les opérations asynchrones.
- Traitement dédupliqué et isolé par plugin ; une entrée absente est ignorée, les plugins désactivés ou incompatibles ne sont pas activés.
- Après une erreur de redémarrage, indicateur d'activation relu depuis Obsidian et bilan des plugins en échec. La configuration du délai reste appliquée ; pas de promesse de rollback du lot.
- Capture des erreurs de sauvegarde/rafraîchissement pour éviter un rejet DOM non géré.
- Dix scénarios ajoutés à `test:group-menus` : saisies invalides et correction, zéro/vide/décimal, double validation, échecs de désactivation et d'activation, plateforme mobile. Déduplication et entrée absente sont également exercées.
- **Vérifications après correction :** build, lint, les 17 suites `test:*` et `git diff --check` réussis. Un premier build avait signalé une annotation manquante dans le test ajouté ; corrigée avant ces résultats.
- **Environnement :** tentative npm refusée par la politique du projet ; installation ensuite réalisée avec Yarn dans un dossier temporaire, à partir du lockfile dont seules les URL du registre ont été adaptées dans la copie temporaire. Aucun changement à `package.json`, `yarn.lock` ou la configuration du dépôt. Dépendances accessibles par le `node_modules` ignoré du dépôt.
- **Essais manuels restants :** dans Obsidian, vérifier Entrée puis perte de focus, saisie négative puis correction, délai positif et retour à zéro sur un groupe de plugins de test. Pas de nouvelle validation graphique ou sur mobile physique.

### Complément I2 — délai individuel harmonisé

- Même validation avant la validation unique de l'éditeur : lettres, nombres non finis et valeurs négatives refusés avec la notice courte existante. Le champ et ses callbacks restent disponibles pour corriger la saisie ; le délai enregistré est inchangé.
- Vide ou 0 annule le délai. Les secondes décimales sont conservées, comme pour les groupes, au lieu d'être tronquées.
- Capture des erreurs asynchrones de sauvegarde avec notice et nettoyage du drapeau d'édition.
- Huit scénarios ajoutés à `test:mobile-actions`, exerçant l'éditeur et la méthode réelle de stockage : refus, correction, zéro/vide/décimal et Entrée + blur.
- Vérifications : build, lint, `test:mobile-actions`, `test:group-menus` et `git diff --check` réussis. Affichage réel de la notice à confirmer dans Obsidian ; les tests utilisent un mock de Notice.

### Correction I4 réalisée

- `handleGroupReduction()` recalcule `hidden` immédiatement après le retrait des appartenances supprimées, à partir des groupes restants de la même fenêtre.
- Sans groupe restant masqué, la fiche redevient visible ; avec un autre groupe masqué, elle le reste. Aucun changement des préférences d'activation, délais ou réglages des groupes ; l'autre fenêtre n'est pas modifiée.
- Douze cas ajoutés à `test:group-menus` (six par fenêtre) : appartenance supprimée seule, appartenance visible ou masquée restante, fiches déjà visibles/masquées et absence d'appartenance. Contrôles supplémentaires d'isolation et de sauvegarde unique.
- Le test a d'abord reproduit le défaut (`removedOnly`, `hidden` restait vrai), puis réussi après correction. Une erreur de typage dans le test ajouté a été corrigée avant validation finale.
- Vérifications réussies : build, lint, `test:group-menus`, `test:settings`, `test:mobile-actions` et `git diff --check`.
- Essai Obsidian restant : masquer un groupe de test puis le supprimer en réduisant le nombre de groupes ; vérifier la réapparition et le maintien du masquage si une autre appartenance masquée subsiste, dans les deux fenêtres.
- Validation utilisateur : réapparition confirmée dans la liste communautaire après suppression du groupe masqué. La liste installée reste couverte par les tests, sans nouvelle confirmation manuelle.
- Portée : recalcul lors d'une réduction ; pas de migration automatique de toutes les fiches anciennement orphelines au démarrage.

### Correction M4 réalisée

- `updateNotes()` réutilise `noteHeadings()` pour construire un ensemble de noms exacts ; aucun nouvel analyseur ni changement du format des notes.
- Les titres montrés dans des blocs clôturés par backticks ou tildes ne créent plus de faux indicateurs. Les sections vides restent reconnues.
- Tests ajoutés pour LF/CRLF, clôtures et bloc non fermé, noms exacts/casse, section vide, catalogue chargé avant parcours et fichier absent.
- Le test a d'abord reproduit le faux indicateur (`Backtick example`), puis réussi après correction.
- Vérifications : `test:notes`, build, lint, `test:desktop-filter` et `git diff --check` réussis. Pas d'essai graphique Obsidian pour ce point.
- Aucun changement de sauvegarde ou de concurrence des notes : A2 reste différé.

**Prochaine correction proposée : M3, chemin de repli du dossier des plugins fondé sur `vault.configDir`.** Attendre l'accord utilisateur avant de commencer.


### Évolution validée — notes identifiées, vérification à chaque ouverture communautaire

Cette description remplace les essais successifs de présentation et de sauvegarde pendant le développement.

- Format final : `# Nom du plugin (id: identifiant-du-plugin)` ; recherche par ID et compatibilité historique par nom exact. Pas de compatibilité spécifique pour les essais tiret/accolades.
- Vérification à chaque ouverture communautaire, après affichage et lorsque le catalogue est disponible. Pas de marqueur dans `data.json` ; l'ancien marqueur expérimental est ignoré. Les recherches et filtres ne relancent pas le traitement.
- Écriture uniquement si des titres doivent être convertis. Aucun backup et aucune notice de succès. Une ligne explicative effaçable est ajoutée si elle n'est pas déjà présente, sans accumulation.
- Un fichier recréé ou de nouvelles sections anciennes sont donc convertis à l'ouverture suivante. Aucun enregistrement de réglages requis par la conversion.
- Corps, blocs de code et fins de ligne préservés ; titres inconnus/ambigus/répétés ou en conflit laissés inchangés. `Vault.process` refuse de modifier un contenu changé entre-temps.
- L'aide de l'éditeur nomme le fichier exact, le dossier configurable, le modèle générique et la règle H2 ou suivants. Refus des H1 conservé.
- Les backups des essais précédents ne sont pas effacés automatiquement. A2 reste différé pour les écritures ordinaires.
- Vérifications de cette révision : build, lint, `test:notes` réussis ; tests simulés, essais Obsidian restant à faire.


### Aide courte de l'éditeur — règle finale cohérente avec le fichier

Texte : “Stored in ‘Community plugins notes.md’. Do not use H1 headings outside fenced code blocks.” Les H1 sont acceptés dans les blocs clôturés par au moins trois backticks ou tildes, et refusés à l'extérieur. Les blocs non fermés sont refusés à la sauvegarde pour ne pas absorber les sections suivantes du fichier partagé. Brouillon conservé en cas de refus. Les tests couvrent les deux clôtures, CRLF, clôture plus longue et H1 après fermeture. Cette règle remplace les essais précédents de refus sans exception.


### Formulation finale simplifiée

Texte affiché : “Stored in ‘Community plugins notes.md’. Do not use H1 headings.” Aucun changement de validation : les lignes de code dans les blocs clôturés ne sont pas des titres Markdown. L'explication des clôtures reste dans les détails techniques, pas dans l'aide courte.


### Correction M3 — ouverture du dossier sur desktop

- L'ouverture vise toujours d'abord le chemin réel du plugin. En cas d'échec, le repli utilise désormais `${vault.configDir}/plugins`, normalisé, au lieu de `.obsidian/plugins` en dur.
- `shell.openPath()` renvoie normalement une chaîne vide sur réussite et une description sur échec : le repli traite ce retour, ainsi que les exceptions. Échec des deux chemins : notice et journal, sans rejet non géré de cette opération.
- Huit scénarios ajoutés au test du bundle réel (`test:dev-plugin`) : configuration standard/personnalisée, premier chemin réussi, erreur textuelle, rejet, repli échoué.
- Vérifications réussies : build, lint, `test:dev-plugin`, `test:mobile-load` et `git diff --check`. Une annotation manquante dans le test ajouté a été corrigée avant le build final.
- Essai manuel restant sur desktop : ouvrir un dossier réel de plugin et vérifier le repli avec un dossier de configuration personnalisé. Aucun essai natif de l'explorateur Windows/macOS/Linux dans cet environnement.

**Prochain point proposé : I3, état tactile et minuteurs liés au cycle de vie des fenêtres.**


### Correction I3 — interactions appartenant à leur fenêtre

- Suppression de l'état tactile partagé du module. Chaque fenêtre possède son premier tap et son minuteur : deux fenêtres ou deux cibles différentes ne constituent plus un double tap.
- Les trois temporisations de `modal_components.ts` (tap simple, ouverture README mobile et validation différée du délai individuel) passent par un ordonnanceur commun, avec minuteurs détenus par la fenêtre.
- Annulation et remise à zéro dans `onOpen` et `onClose` des deux fenêtres principales. Garde de connexion/déchargement avant exécution et capture des rejets asynchrones. Pas de nouveau registre global, pas d'abstraction ManagedModal.
- Les opérations déjà démarrées ne sont pas annulées transactionnellement. Les autres minuteurs du plugin restent hors de cette correction ciblée.
- Tests : isolation entre fenêtres, double tap local, annulation, fermeture/déchargement et branchements réels des hooks ; adaptation du test d'édition du délai à l'ordonnanceur. Les 17 suites réussissent ; build/lint à nouveau exécutés avant commit.
- Essais Obsidian restant : simple/double tap sur appareil mobile, fermer pendant les 250 ms avant README, fermer pendant les 100 ms avant validation du délai, et rafraîchir sans action tardive. Aucun appareil mobile physique testé ici.

**Prochain point : M2, mesurer le démarrage avant toute optimisation de sauvegarde.**

### M2 — première étape : instrumentation, sans optimisation appliquée

- Diagnostic opt-in par `window.qpsDebugStartup = true`, puis réactivation de QPS. Tableau console après initialisation ; désactivé par défaut, aucun réglage persistant, aucun nouveau fichier.
- Mesure du chargement des réglages, de l'attente layout et des étapes d'initialisation, avec mesure distincte de la sauvegarde imbriquée dans `syncEnabled`.
- Aucune sauvegarde supprimée, aucune validation retirée, aucune étape métier déplacée. La sauvegarde existante continue à enregistrer version, nettoyages et réparations.
- Les 17 suites, build et lint réussissent. Aucun chiffre Obsidian réel disponible dans cet environnement ; pas de gain revendiqué. M2 reste ouvert en attendant les mesures et une décision de correction.
- Le protocole de réactivation est détaillé dans `TESTS.md` ; il ne prouve pas le coût d'un démarrage à froid, ni celui des travaux du catalogue en arrière-plan. Les lignes imbriquées ne doivent pas être additionnées.


### M2 — sauvegarde de démarrage conditionnelle

Mesures utilisateur avant correction (réactivation, pas démarrage Windows à froid) : sauvegarde 54,6 / 32,4 / 35,4 ms, synchronisation totale 54,8 / 32,8 / 35,8 ms ; préparation des délais 40 / 30,3 / 1,2 ms. Ces chiffres ne prouvent ni le coût à froid ni que chaque sauvegarde était inutile.

- Le démarrage appelle désormais `syncEnabled(true)` et ne sauvegarde que si une modification doit être conservée : version, suppression d'un plugin et de ses références, état activé corrigé, réparation structurelle, valeurs par défaut manquantes, historique normalisé ou ancien format de catalogue.
- Les autres appels à `syncEnabled()` conservent leur comportement de sauvegarde. Aucune modification du cycle de vie des plugins ni déplacement des délais.
- Un drapeau en mémoire suit ces changements ; pas de nouveau champ dans `data.json`. Il est remis à zéro seulement après une sauvegarde réussie. La comparaison structurelle existante est réutilisée uniquement sur le petit historique de dépôts ; aucun parcours comparatif du catalogue et aucune double sérialisation globale.
- Validation et backup avant réparation conservés. Les migrations restent disponibles. L'absence volontaire de `plugins` dans le format récent de `data.json` ne déclenche pas une sauvegarde inutile.
- Tests ajoutés : démarrage inchangé, version, suppression, état corrigé, réparation et échec de sauvegarde ; chargement avec défaut manquant, historique modifié et version de catalogue ancienne. Build, lint, les 17 suites et `git diff --check` réussis.
- Essai manuel restant : installer puis réactiver une première fois pour enregistrer les éventuelles modifications ; réactiver encore sans changement. La ligne de sauvegarde doit disparaître du diagnostic lorsque rien ne nécessite d'écriture. Ne pas promettre un gain à froid à partir de ce test.

**Prochain point proposé : M5, retour explicite des erreurs de sauvegarde des réglages.**


### M2 — retour utilisateur après optimisation

Deux réactivations sans changement : ligne de sauvegarde absente, synchronisation 0,2 ms dans les deux cas ; total des étapes 42,5 puis 11,3 ms. Cela confirme l'absence d'écriture inutile sur ces essais, pas la résolution du démarrage Windows à froid. Fonctionnement et diagnostic expliqués dans [DEMARRAGE_QPS.md](DEMARRAGE_QPS.md).


### Correction M5 — résultat de persistance du dossier de notes

- `persistSettings()` retourne désormais un booléen, sans laisser remonter de rejet aux callbacks des interrupteurs : réussite vraie, échec faux avec la notice existante.
- `commitNotesFolder()` rétablit l'ancien chemin en mémoire si l'enregistrement échoue et n'affiche pas de notice de réussite. Le callback blur existant réaffiche ce chemin précédent.
- Si un dossier avait été créé avant l'échec, il reste présent ; aucune suppression automatique susceptible d'effacer un contenu. Validation et création sur blur inchangées.
- Tests du véritable `persistSettings()` couplé à `commitNotesFolder()` : échec d'enregistrement après création, dossier existant et racine, chemin précédent conservé, notice unique d'erreur, puis nouvelle tentative réussie.
- Build, lint, les 17 suites et `git diff --check` réussis. Essai natif en situation de disque non accessible non effectué. Ce changement ne promet pas un rollback de toutes les autres actions de réglages.

**Prochain point proposé : M6, poursuivre la collecte lors d'un import de vault malgré un manifest invalide.**


### Correction M6 — import de vault tolérant aux manifests invalides

- Capture des erreurs par dossier source : JSON invalide, manifest illisible et ID absent/invalide sont ignorés, avec un bilan des dossiers concernés et détails console. Les autres plugins sont collectés normalement.
- Validation de l'ID avec le validateur partagé existant. Les dossiers de développement restent exclus ; les dossiers sans manifest ou sans main.js restent ignorés comme auparavant.
- Une erreur de lecture du répertoire global reste bloquante et signalée. Aucune modification des fichiers du vault source.
- Tests sur dossiers temporaires : JSON cassé, null, ID absent, traversée de chemin, ID numérique, manifest non lisible (chemin répertoire), poursuite vers une entrée valide et source entièrement invalide.
- Build, lint, les 17 suites et `git diff --check` réussis. Pas de nouvel essai du dialogue natif Electron ni de véritable permission Windows refusée.

**Prochaine étape proposée : H1, vérifier les dépendances potentiellement inutilisées avant tout retrait.**


### H1 — dépendances directes inutilisées : vérifiées et retirées

- Recherche dans sources, scripts, configurations et commandes du dépôt ; contrôle des dépendances indirectes avec `yarn why`.
- Retrait de `@popperjs/core`, `@types/markdown-it`, `cross-env`, `fs-extra`, `@types/fs-extra` et `json-stringify-pretty-compact`. Lockfile élagué sans changement des versions conservées.
- **`jiti` conservé** : le chargeur ESLint (`lib/config/config-loader.js`) l'importe pour charger la configuration TypeScript `eslint.config.mts`. L'absence d'import dans le code QPS n'était pas une preuve d'inutilité.
- Une ancienne version de `fs-extra` reste transitive via Electron/obsidian-typings ; elle ne doit pas être supprimée manuellement.
- Installation propre dans un dossier temporaire avec les versions du lockfile (URL du registre adaptées dans la copie de travail pour l'accès réseau), scripts d'installation désactivés. Build, lint, les 17 suites et `git diff --check` réussis sans les dépendances retirées. Les workflows réels de release et les cibles externes de développement n'ont pas été exécutés.
- Aucun changement fonctionnel ni gain de performance d'Obsidian revendiqué. Les avertissements de peer dependencies déjà présents restent hors périmètre.

**Prochain point proposé : H2, politique de versions des dépendances et formatage CI, à traiter séparément.**

### M1/M7 — première extraction : dépôts GitHub et manifests

- Déplacement du bloc de 221 lignes de `modal_utils.ts` vers `plugin_repository.ts` : validation de manifest, normalisation de dépôt, extraction de compte et classement de candidats, constantes et helpers privés associés.
- Bloc déplacé vérifié identique octet pour octet, hors nouveaux imports du module. Le nouveau module ne dépend à l'exécution que de `plugin_id.ts` ; `PluginManifest` est un import de type uniquement.
- Imports directs adaptés dans `github_api.ts`, `plugin_updates.ts`, `secondary_modals.ts` et `modal_utils.ts`. Aucune réexportation de compatibilité inutile. `github_api.ts` n'importe plus `modal_utils.ts` ; les autres dépendances/cycles restent hors périmètre.
- `test:repository-history` utilise désormais le vrai normaliseur au lieu d'une imitation locale. Tests directs ajoutés pour URL, comptes, manifests, classement, déduplication et absence de mutation, sans runtime Obsidian.
- Les 17 suites passent ; build, lint et contrôle du diff exécutés avant commit. Pas de nouvelle fonctionnalité ni gain de performance revendiqué. M1/M7 restent ouverts pour les extractions suivantes éventuelles.
