# Audit QPS — 2 décembre 2026

## Suivi des corrections

- **A14 — simplification après revue** : suppression de `ManagedModal` et du registre global par application. Les fenêtres secondaires étendent directement `Modal`, s'inscrivent au registre QPS déjà existant dans `onOpen` et s'en retirent dans `onClose`. Pas de surcharge `open`/`close`. Les confirmations reçoivent explicitement le propriétaire ; les gardes de reprise utilisent son `isUnloading()`. Les notes historiques plus bas décrivent les étapes précédentes.

- **A14 — nettoyage des fenêtres secondaires renforcé** : toutes les fenêtres de `secondary_modals.ts` utilisent un cycle de vie lié au chargement QPS (fermeture au déchargement, retrait lors d'une fermeture normale, ancienne instance non réouvrable après reload). Les nettoyages existants sont conservés, y compris annulation des confirmations et invalidation README. Gardes ajoutées pour les actions et les étapes asynchrones sensibles, sans annuler de force une écriture déjà engagée. Tests `test:modal-lifecycle`, notes, historique des dépôts, protection des plugins de développement, chargement mobile, build/lint réussis. Limites : pas de preuve sur UI native, pas d'annulation transactionnelle générale des installations, sélecteur de vaults/dialogues Electron hors de ce registre.

- **A12 — protection structurelle au chargement ajoutée** : normalisation des entrées installées, groupes, appartenances, booléens, délais, listes et valeurs de filtre/cible. Champs inconnus préservés. Avant application d'une réparation structurelle, copie exacte du `data.json` original dans `data-before-repair-*.json` à côté ; échec de copie = chargement abandonné pour éviter un écrasement au démarrage. Aucun enregistrement immédiat déclenché par la normalisation. Tests dédiés `yarn test:settings`, build/lint, catalogue (21), démarrage (10) et plateformes (32) réussis. **Limite A12 encore ouverte : réconciliation des commandes et tâches différées après modification externe à chaud.** Cette étape ne prétend pas réparer un JSON syntaxiquement illisible ni modifier la normalisation communautaire déjà existante.

- **Import d'un autre vault — A13 corrigé** : comparaison des chemins réels (liens symboliques résolus, casse normalisée sur Windows), via `FileSystemAdapter.getBasePath()` pour le vault ouvert, et non des noms finaux. Une seconde sélection explicite du dossier de configuration source remplace l'hypothèse `.obsidian`. Le dialogue affiche les dossiers cachés et propose `.obsidian` s'il existe, sinon le nom `app.vault.configDir` du vault ouvert s'il existe aussi dans la source, sinon la racine source. Ce dernier nom n'est qu'une suggestion : `configDir` ne décrit pas le vault externe. Le dossier confirmé doit être dans le vault source et contenir `plugins`. Dix scénarios passent : `yarn test:vault-import`, plus build/lint, chargement mobile simulé et tests d'erreurs d'actions. Pas de test natif du dialogue Electron ni d'essai Windows. Aucun nouveau registre des vaults connus n'a été ajouté.

- **Sélection des groupes — A11 corrigé** : chaque fenêtre lit et écrit son propre champ de sélection ; le filtre communautaire utilise `selectedGroupComm`. Une sélection vide ou absente revient à « All », sans modifier l'autre fenêtre, après retrait, vidage ou reconstruction des groupes. La réduction dans les réglages réinitialise uniquement une sélection supprimée. Douze scénarios supplémentaires dans `yarn test:group-menus` (24 au total). Compilation, lint, tests groupes, actions mobiles et erreurs d'actions réussis. Pas de nouvel essai graphique Obsidian.

- **Actions — A7 et A8 corrigés** : les commandes de palette attendent et vérifient l'état réel, capturent les échecs et ignorent les réinvocations pendant l'opération. Les installations par lot continuent après erreur et récapitulent séparément les échecs d'installation et d'activation. Douze scénarios : `yarn test:action-errors`. La sémantique runtime-only des commandes est inchangée. Le script de confirmation d'audit ne conserve que A2 (édition concurrente des notes), volontairement différé ; les autres constats statiques du rapport ne sont pas pour autant tous soldés.

- **Visibilité des groupes — A6 corrigé pour les retraits** : après vidage, chaque fiche recalcule son état masqué selon ses appartenances restantes ; le groupe vidé est réinitialisé une seule fois. Même règle pour retrait individuel et retrait de tous les groupes. Huit parcours dans `yarn test:group-menus`, dont quatre dédiés à la visibilité. Pas de réparation rétroactive des anciennes fiches orphelines ni de modification de la réduction du nombre de groupes. Le script d'audit conserve trois scénarios non corrigés.

- **Menus de groupes — A5 corrigé** : les menus Add to group / Remove from group énumèrent les groupes de leur fenêtre. Les callbacks utilisaient déjà les appartenances de la bonne fenêtre : pas de contamination entre collections démontrée. Le menu d'ajout pouvait afficher les mauvais noms et le retrait manquer des groupes supplémentaires. Quatre parcours de régression desktop/mobile × installed/community : `yarn test:group-menus`. Le script d'audit conserve quatre scénarios non corrigés. A6 (visibilité après vidage) et A11 (sélection du groupe) restent distincts.

- **Plateformes — A9 et A10 corrigés** : préservation de l'intention lors des changements de cible, blocage des activations sur plateforme exclue et lots ignorant ces plugins sans écraser leurs préférences. Menu à choix unique, plugins nativement desktop-only masqués dans la liste installée sur mobile. Voir [PLATFORM_SYNC.md](PLATFORM_SYNC.md). Trente-deux scénarios simulés ; synchronisation et UI sur appareils réels restent à valider. Le script d'audit conserve cinq scénarios non corrigés.

- **Démarrage — A4 corrigé** : isolation par plugin dans `handleDelayedPlugins`, bilan des échecs de préparation et signalement des erreurs d'activation différée. Les plugins suivants et le préchargement du catalogue restent traités après une erreur isolée. Dix scénarios : `yarn test:startup`. Le script d'audit ne reproduit plus que sept scénarios non corrigés. Les autres étapes d'initialisation restent hors périmètre.

- **Étape 4 — suppression explicite** : ajout de Delete note à droite de l'indication Markdown ; Save vide conserve la section et son titre au lieu de la supprimer. Vingt-huit scénarios de notes passent. Cette règle remplace la suppression par effacement du texte décrite dans les étapes antérieures.

- **Étape 3 — interface des notes** : boutons Save/Cancel, suppression de la sauvegarde sur blur, dimensions adaptatives. Le contrôle H1 est effectué au Save sans fermer la fenêtre en cas de refus. Le brouillon reste disponible après erreur de sauvegarde. La croix/Échap annulent sans sauvegarde via le comportement standard de Modal. Vingt-cinq scénarios de notes passent ; rendu réel desktop/mobile à vérifier dans Obsidian.

- **Étape 2 — A1 corrigé** : recherche du titre H1 exact et remplacement/suppression par positions dans sa seule section. Les fiches peuvent avoir des corps identiques. Une section vide est remplie sur place ; les noms contenant des caractères de regex sont traités littéralement. Les titres dans les blocs de code clôturés ne délimitent pas les sections. Dix scénarios supplémentaires passent dans `yarn test:notes` (21 au total). Le script d'audit ne conserve que huit scénarios non corrigés. **A2 reste inchangé, volontairement hors périmètre de cette étape après discussion avec l'utilisateur.**

- **Étape 1 — A3 corrigé** : une annulation ne modifie plus le fichier ; une saisie contenant un H1 est refusée sans sauvegarde et reste dans l'éditeur. Les sous-titres H2/H3 sont acceptés. Onze scénarios de régression : `yarn test:notes`. Le scénario A3 a été retiré du script de confirmation des bugs, qui reproduit désormais onze scénarios non corrigés. Aucun essai graphique Obsidian effectué. La détection des titres reste volontairement conservative dans les blocs de code ; leur analyse relève du prochain travail sur le format des sections.
- Le reste du rapport ci-dessous décrit l'état constaté au moment de l'audit initial ; A2 reste notamment non corrigé ; A1 a été traité à l’étape 2.

## Conclusion

La base n'a pas besoin d'une réécriture générale. Les protections ZIP, le cache du catalogue et les tests existants sont utiles. En revanche, **les notes personnelles présentent des risques de perte ou de mauvais rattachement de contenu**. La gestion des erreurs au démarrage et la conservation de l'état lors d'un changement de plateforme doivent également être corrigées en priorité.

Bilan de cette revue : **5 constats P1**, **8 constats P2**, plus des vérifications d'intégration et de sécurité spécifiques aux plateformes. Dix constats sont étayés par **12 scénarios exécutables** ; les autres reposent sur les chemins de code indiqués ci-dessous. Aucun correctif fonctionnel n'est appliqué par cet audit.

- **P1** : perte possible de données/préférences, ou interruption du traitement d'autres plugins.
- **P2** : fonctionnement incorrect, défaut de robustesse ou résultat trompeur, sans perte de données démontrée dans le scénario considéré.
- **À vérifier** : risque identifié, sans reproduction dans le véritable environnement concerné.

## Périmètre et méthode

- Référence locale : `d758c50`, branche `arena/1a87e9b4-obsidian-quick-plugin-switcher`.
- La PR #36 est bien fusionnée. Comparaison avec `origin/master` (`ef37ec5`) : seules les métadonnées de version diffèrent (`9.4.0` local / `9.4.1` sur master), pas le code source audité.
- Revue transversale des sources : démarrage, états enregistrés/temporaires, délais, plateformes, commandes, lots, groupes, catalogue/cache, notes, import/export, installation/mise à jour/désinstallation, ZIP, lecteur README, réglages et événements des fenêtres.
- Exécution de la compilation, du lint et des cinq suites automatisées existantes.
- Reproductions supplémentaires via [`scripts/audit-plugin.ts`](../scripts/audit-plugin.ts), sur le code réel transpillé avec dépendances Obsidian et stockage simulés. Certains scénarios isolent une méthode ou un callback par l'AST TypeScript ; ils ne constituent pas un lancement complet d'Obsidian.
- Pas d'accès à une instance graphique d'Obsidian, à iOS/Android/Windows ni aux vaults de l'utilisateur. Cette revue n'est ni une certification de sécurité ni une preuve d'absence d'autres bugs.

## Résultats des vérifications

| Vérification | Résultat |
| --- | --- |
| `yarn build` | Réussi : typage + bundle |
| `yarn lint` | Réussi |
| `yarn test:readme` | 30 scénarios réussis |
| `yarn test:plugin-batch` | Réussi |
| `yarn test:plugin-zip` | Réussi |
| `yarn test:dev-plugin` | Réussi |
| `yarn test:catalog` | 21 scénarios réussis |
| `yarn exec tsx scripts/audit-plugin.ts` | 12 scénarios reproduisent les anomalies décrites |

Les erreurs simulées affichées par les tests de protection/catalogue sont attendues et ne signifient pas un échec des suites. La réussite des suites existantes ne couvre pas les chemins de notes, de menus et d'intégration recensés ici.

**Attention :** le script d'audit vérifie volontairement le comportement défectueux actuel. Son succès signifie « bug reproduit », pas « plugin sain ». Ne pas l'ajouter tel quel à la CI ; transformer ses scénarios en tests du comportement attendu lors des corrections.

## Constats prioritaires

### A1 — P1 — Une note peut modifier la section d'un autre plugin

**État : reproduit, trois scénarios.**

Sources : [`community_notes.ts:64–79`](../src/community_notes.ts#L64), [`community_notes.ts:147–152`](../src/community_notes.ts#L147).

Trois mécanismes distincts :

1. La recherche `content.indexOf('# ' + pluginItem.name)` n'exige ni début de ligne ni fin exacte du titre. Ouvrir une note « Git » peut trouver la section « GitHub ». Sa modification remplace alors le contenu de la mauvaise section, titre compris.
2. `content.replace(sectionContent, result)` cherche le premier texte identique dans tout le fichier. Si A et B ont la même note, modifier B peut remplacer la note de A.
3. Pour une section existante mais vide située avant une autre section, `vault.append` ajoute la nouvelle note à la fin du fichier : elle se retrouve rattachée au dernier plugin.

**Correction :** analyser les sections H1 exactes et modifier leur plage précise, jamais faire un remplacement global du corps ni un append indifférencié. Échapper aussi le nom du plugin dans la regex de suppression (`:132`). Prévoir CRLF, noms contenant des caractères regex et titres présents dans des blocs de code. À terme, utiliser l'ID du plugin comme identité stable plutôt que son nom public.

### A2 — P1 — Une sauvegarde de note peut écraser une modification concurrente

**État : reproduit.**

Sources : [`community_notes.ts:64`](../src/community_notes.ts#L64), [`community_notes.ts:97–104`](../src/community_notes.ts#L97), [`community_notes.ts:124–152`](../src/community_notes.ts#L124).

Le fichier entier est lu à l'ouverture et cette ancienne copie est réutilisée à la sauvegarde. Une modification effectuée entre-temps dans l'éditeur Obsidian, par une synchronisation ou dans une autre fenêtre peut être perdue.

**Reproduction :** ouvrir la note de A, ajouter une section B au fichier partagé, puis sauvegarder A. Dans le scénario simulé, B disparaît.

**Correction :** mettre à jour atomiquement la section sur le contenu courant, par exemple avec `vault.process`, et détecter un conflit si cette même section a changé depuis l'ouverture. Ne pas écraser silencieusement la version concurrente.

### A3 — P1 — Le refus d'un titre supprime l'ancienne note

**État : reproduit pour le callback de suppression ; branche de l'éditeur vérifiée dans le code.**

Sources : [`secondary_modals.ts:1250–1263`](../src/secondary_modals.ts#L1250), [`community_notes.ts:122–126`](../src/community_notes.ts#L122).

Quand la saisie contient un titre interdit, l'éditeur appelle `cb(null)` pour refuser l'entrée. Ce callback retire pourtant le contenu précédent du fichier partagé. La copie vers le presse-papiers concerne la nouvelle saisie, n'est pas attendue et ne protège pas l'ancienne note.

De plus, `/^#\s*/` reconnaît aussi `## Sous-titre` et `### Sous-titre`, alors que le texte annonce uniquement l'interdiction des H1.

**Correction :** distinguer explicitement annulation, validation invalide et suppression volontaire ; une saisie invalide ne doit rien écrire. Laisser l'éditeur ouvert et limiter le contrôle aux véritables H1 hors blocs de code.

### A4 — P1 — Une erreur d'un plugin interrompt le traitement de tous les suivants au démarrage

**État : reproduit.**

Sources : [`main.ts:150–156`](../src/main.ts#L150), [`main.ts:273–315`](../src/main.ts#L273).

`handleDelayedPlugins` attend chaque désactivation/activation sans `try/catch` par plugin. Si l'un échoue, les suivants ne sont pas traités. L'erreur est seulement journalisée au niveau de l'initialisation ; le préchargement du catalogue placé après cet appel n'est pas programmé non plus.

**Reproduction :** deux plugins différés A et B ; faire échouer la désactivation initiale de A. Aucune tâche différée n'est programmée pour B.

**Correction :** isoler les échecs par plugin, poursuivre les autres et récapituler les erreurs. Garantir séparément les tâches indépendantes de fin d'initialisation. Vérifier aussi l'arrêt du plugin pendant les `await` d'initialisation.

### A9 — P1 — Changer la plateforme peut effacer la préférence d'activation

**État : reproduit avec le callback de menu et le véritable wrapper de méthodes.**

Sources : [`context_menus.ts:389–402`](../src/context_menus.ts#L389), [`main.ts:395–408`](../src/main.ts#L395), [`main.ts:283–286`](../src/main.ts#L283).

Sur desktop, passer un plugin activé à **Run on Mobile** appelle `disablePluginAndSave`. Le wrapper interprète cet appel comme une désactivation volontaire et met `pluginItem.enabled = false`. Le démarrage sur la plateforme compatible n'a ensuite plus la préférence activée à restaurer.

**Correction :** pour l'incompatibilité de plateforme, utiliser une désactivation d'exécution sans sauvegarde, préserver explicitement l'état de démarrage voulu et séparer ce cas d'un véritable clic « désactiver ». Tester les transitions Both/Desktop/Mobile avec et sans délai.

## Autres bugs à corriger

### A5 — P2 — Les menus communautaires utilisent les groupes des plugins installés

**État : reproduit pour l'ajout ; même défaut présent dans le retrait.**

Sources : [`groups.ts:603`](../src/groups.ts#L603), [`groups.ts:476`](../src/groups.ts#L476).

L'ajout et le retrait parcourent `Groups` même dans la fenêtre communautaire, au lieu de `GroupsComm`. Les noms et le nombre de groupes proposés peuvent être ceux de la mauvaise fenêtre ; un groupe communautaire supplémentaire peut manquer.

**Correction :** sélectionner la collection de groupes selon `modalKind` pour chaque menu, et tester des noms et nombres différents entre les deux fenêtres.

### A6 — P2 — Vider un groupe masqué peut laisser des plugins invisibles

**État : reproduit côté plugins installés.**

Source : [`groups.ts:558–582`](../src/groups.ts#L558).

Le drapeau `groups[groupNumber].hidden` est remis à `false` dès le premier plugin traité. Pour les suivants, la condition n'est plus vraie et leur drapeau individuel `hidden` reste activé, même sans aucun groupe. La vue installée masque encore ces cartes. Le cas multi-groupes demande aussi de recalculer la visibilité à partir des appartenances restantes, pas de forcer un booléen.

**Correction :** effectuer le retrait de toutes les appartenances, puis recalculer la visibilité de chaque plugin indépendamment. Appliquer la même règle lors de la réduction du nombre de groupes (`settings.ts:218–221`).

### A7 — P2 — La commande de palette annonce la réussite avant l'opération

**État : reproduit.**

Source : [`plugin_commands.ts:40–52`](../src/plugin_commands.ts#L40).

Le callback affiche « enabled/disabled », appelle la méthode asynchrone sans l'attendre et se termine immédiatement. Une activation qui échoue peut donc produire une notice de succès et une rejection non traitée.

**Correction :** attendre l'opération, capturer les erreurs et vérifier l'état réel avant la notice. Clarifier le contrat sauvegardé/session de ces commandes et le tester avec les états temporaires et les délais.

**Faux positif écarté :** le booléen de plateforme est capturé à l'inscription de la commande, mais le menu de changement de plateforme la réinscrit déjà (`context_menus.ts:390–392`). Cela ne suffit donc pas à conclure à un bug dans le parcours normal de ce menu.

### A8 — P2 — Une erreur d'activation arrête les installations restantes d'un lot

**État : reproduit.**

Source : [`groups.ts:368–399`](../src/groups.ts#L368).

L'installation est dans un `try/catch`, mais l'activation **Install & enable** est après celui-ci. Si l'activation de A échoue, B et les suivants ne sont plus traités et le rafraîchissement final n'est pas atteint. Le chemin est partagé par groupes, import JSON et import d'un autre vault.

**Correction :** isoler installation et activation par plugin, continuer le lot et afficher un bilan distinguant « installé mais activation échouée » de « non installé ».

### A10 — P2 — L'activation par groupe contourne la cible de plateforme QPS

**État : reproduit sur le chemin `conditionalEnable`.**

Sources : [`groups.ts:174–180`](../src/groups.ts#L174), [`modal_utils.ts:155–165`](../src/modal_utils.ts#L155).

Le switch individuel peut être désactivé par la cible de plateforme, mais **Enable all plugins in group** passe par `conditionalEnable`, qui n'effectue pas cette vérification. Obsidian ne connaît pas la cible privée QPS d'un plugin compatible techniquement avec les deux appareils : il peut donc être chargé sur la plateforme exclue par QPS.

**Correction :** centraliser les vérifications de cible et `isDesktopOnly` dans la couche d'action, pas seulement dans les contrôles visuels ; comptabiliser les plugins ignorés dans le bilan du lot.

### A11 — P2 — La sélection du groupe n'est pas indépendante entre les deux fenêtres

**État : confirmé par lecture croisée, non exécuté dans le DOM.**

Sources : [`groups.ts:59–64`](../src/groups.ts#L59), [`community-plugins_modal.ts:730–731`](../src/community-plugins_modal.ts#L730), [`types/variables.ts:72–83`](../src/types/variables.ts#L72).

Le sélecteur partagé et le filtre communautaire lisent/écrivent tous deux `selectedGroup`, alors qu'un champ `selectedGroupComm` existe. Choisir un groupe communautaire change ainsi la sélection utilisée dans la fenêtre installée ; une sélection absente des options de l'autre fenêtre peut subsister.

**Correction :** utiliser le champ correspondant à la fenêtre, y compris lors du retrait/vidage/réduction des groupes, et revenir à « All » si la sélection n'est plus valide.

### A12 — P2 — Les réglages installés ne sont pas suffisamment normalisés au chargement

**État : confirmé par lecture ; concerne un fichier altéré/ancien, pas les réglages par défaut.**

Sources : [`main.ts:559–599`](../src/main.ts#L559), [`main.ts:193–197`](../src/main.ts#L193), [`groups.ts:409–412`](../src/groups.ts#L409).

Le catalogue communautaire est normalisé, mais l'objet `saved` remplace directement `installed`, `groups`, `wasEnabled`, etc. Une valeur `installed: null` ou une entrée sans `groupInfo.groupIndices` peut faire échouer l'initialisation ou l'affichage. Les valeurs de filtre et nombres de groupes sont déjà réparés : appliquer le même principe aux structures restantes.

**Correction :** valider les objets, tableaux, booléens et délais sans supprimer les autres données ; conserver une copie de sauvegarde avant une réparation persistante. Pour les modifications externes, réconcilier explicitement commandes et tâches différées au lieu de seulement remplacer les réglages en mémoire.

### A13 — P2 — L'import d'un autre vault confond son nom et son identité

**État : confirmé par lecture, essai Electron non réalisé.**

Source : [`community_sync.ts:117–133`](../src/community_sync.ts#L117).

Deux vaults distincts `/projet-a/Notes` et `/projet-b/Notes` sont considérés identiques car seul leur nom final est comparé. De plus, le dossier de configuration est imposé à `.obsidian`, ce qui exclut les vaults utilisant un autre dossier de configuration.

**Correction :** comparer les chemins absolus canoniques du vault courant et du dossier choisi. Pour la source, permettre de préciser son dossier de configuration ou de sélectionner explicitement son dossier de plugins. Ne pas supposer qu'il est identique à celui du vault courant.

## Points d'intégration et sécurité à vérifier

### A14 — Fenêtres secondaires lors du déchargement de QPS

**État : risque confirmé structurellement, effet visible à vérifier dans Obsidian.**

Sources : [`main.ts:47`](../src/main.ts#L47), [`main.ts:117–128`](../src/main.ts#L117), [`secondary_modals.ts:964–984`](../src/secondary_modals.ts#L964).

Le registre de nettoyage suit les fenêtres installée et communautaire, pas leurs fenêtres secondaires (README, notes, installation GitHub…). Les protections de fermeture du README fonctionnent quand `onClose` est appelé, mais ne le sont pas automatiquement si seul QPS est déchargé. Une fenêtre peut conserver du code ancien et des callbacks vers le plugin déchargé.

**À tester :** ouvrir un README ou une note, puis désactiver/recharger QPS depuis Obsidian ; tenter une sauvegarde ou attendre la fin d'un chargement. Étendre le propriétaire de cycle de vie aux fenêtres secondaires si elles subsistent.

### R1 — ZIP : noms Windows et liens symboliques préexistants

**État : vérification complémentaire, pas d'exploitation démontrée.**

Source : [`plugin_zip.ts:49–67`](../src/plugin_zip.ts#L49).

Les chemins absolus et `..` sont contrôlés et les fichiers d'état racine sont protégés. Il reste à vérifier les règles Windows sur points/espaces terminaux et noms réservés, ainsi que l'écriture via un sous-dossier déjà lié symboliquement hors du plugin. Ne pas conclure à une traversée exploitable sans contrôler le comportement du véritable adaptateur Obsidian sur ces systèmes.

### R2 — Persistance réelle des états temporaires

Le risque déjà documenté reste à vérifier : un changement temporaire de A suivi d'un `...AndSave` sur B ne doit pas sauvegarder l'état temporaire de A. Les mocks ne prouvent pas le fonctionnement interne de `.obsidian/community-plugins.json`. Suivre [`TESTS.md`](TESTS.md#vérification-manuelle-dans-obsidian), dans les deux sens, puis redémarrer Obsidian.

### R3 — Concurrence, réseau et montée de version des dépendances

- Les mises à jour officielles peuvent lancer de nombreuses opérations en parallèle (`plugin_updates.ts:690–695`) ; elles sérialisent un même ID mais partagent les sauvegardes et rafraîchissements de l'interface. Tester une grosse mise à jour avec fermeture, actions utilisateur et déchargement ; limiter la concurrence si nécessaire.
- Les requêtes et gros README/ZIP sont chargés en mémoire. Vérifier les délais réseau et les volumes sur mobile ; les limites ZIP contrôlent l'archive reçue mais ne remplacent pas une limite de téléchargement en streaming.
- Le lockfile rend les installations reproductibles, mais les nombreux `latest`/`*` rendent sa régénération risquée. Un essai initial sans les versions verrouillées lors des travaux précédents avait produit une incompatibilité de typage avec une API Obsidian plus récente. Garder le lockfile et mettre à jour les dépendances dans des changements dédiés.
- L'interrogation CVE via `npm audit` n'a pas abouti (politique d'engine Yarn du dépôt). Aucun résultat « zéro vulnérabilité » n'est affirmé pour l'arbre verrouillé ; prévoir un audit de dépendances compatible avec le lockfile, séparé de cette revue du code.

## Points solides observés

- Validation des identifiants et dépôts GitHub, vérification du `manifest.id` avant installation/mise à jour.
- Exclusion des dossiers de développement et confirmation avant désinstallation destructive de ces dossiers.
- Mise à jour de QPS placée après les autres et logique de récupération de l'instance après auto-mise à jour.
- ZIP : contrôle des chemins, limites de taille/nombre d'entrées, préservation des fichiers d'état et rollback des fichiers remplacés.
- Catalogue : séparation des données utilisateur, migration vérifiée avant suppression de l'ancien contenu, écriture du cache via fichier temporaire et conservation des données en cas d'échec.
- Affichage des métadonnées communautaires via nœuds texte, et non injection HTML directe.
- Utilisation du moteur Markdown d'Obsidian plutôt qu'une injection brute du README ; ce moteur reste chargé de la désinfection HTML.
- Nettoyage explicite des événements des fenêtres principales et annulation du rendu incrémental communautaire.
- Pas de nouvelle faille d'exécution arbitraire démontrée dans cette revue. Installer un plugin tiers exécute par nature son JavaScript : les contrôles d'archive ne constituent pas une sandbox.

## Ordre de correction proposé

1. **Notes : A1, A2, A3.** Faire une sauvegarde du fichier partagé avant de modifier le stockage. Transformer les reproductions en tests du comportement attendu.
2. **États et démarrage : A4, A9, A10.** Conserver séparément intention persistante et état d'exécution ; poursuivre les traitements indépendants après erreur.
3. **Groupes : A5, A6, A11.** Centraliser la collection de groupes, le filtre actif et le calcul de visibilité.
4. **Actions : A7, A8.** Attendre les opérations, gérer les erreurs par plugin et présenter un bilan exact.
5. **Robustesse/compatibilité : A12, A13, A14**, puis essais Windows/mobile et concurrence.

## Matrice minimale de validation manuelle

- Desktop et mobile : cibles Both/Desktop/Mobile, avec et sans délais ; actions individuelles, commandes et groupes.
- Notes : noms préfixes, corps identiques, section vide intermédiaire, sous-titres, modification simultanée et sauvegarde après fermeture de QPS.
- Démarrage : un plugin qui échoue ne bloque pas les suivants ; désactiver QPS pendant une étape asynchrone.
- Groupes : nombres/noms différents entre fenêtres ; vider ou réduire un groupe masqué ; appartenance à plusieurs groupes masqués.
- Mises à jour : plugin actif/inactif/temporaire/différé, échec réseau/disque, interruption et auto-mise à jour de QPS.
- Imports : deux vaults de même nom dans des chemins différents et dossier de configuration non standard.
- README : images HTML/Markdown, document en sous-dossier, absence de fichier, hors ligne, fermeture/réouverture et déchargement de QPS.

## Complément ergonomique — sélection du vault source

L'import propose désormais un sélecteur des vaults connus, filtrable par chemin, avec noms et chemins complets pour distinguer les homonymes. Le registre global d'Obsidian est lu uniquement sur desktop et validé défensivement ; entrées périmées, doublons et vault courant exclus. « Choose another folder… » reste disponible ; registre absent ou illisible : accès direct au dialogue manuel précédent. Le choix du dossier de configuration source reste explicite. Les dépendances Node/Electron sont chargées uniquement à la demande. Build, lint, tests d'import étendus et chargement mobile simulé réussis ; aucun essai graphique natif supplémentaire.

### Finition A14 après revue externe

Propriétaire rendu obligatoire (confirmations et information de commande), formatage local clarifié et tests renforcés sur le callback de nettoyage réel et ConfirmModal. Vérification explicite de la poursuite après erreur de fermeture et de l'annulation d'une confirmation au déchargement. Les contrôles dans `onOpen` sont conservés : ils arrêtent la construction de l'interface quand QPS est déchargé. L'utilisateur rapporte des essais dans Obsidian ; couverture exacte des scénarios de déchargement non détaillée, donc aucune validation générale des appareils n'est déduite.
