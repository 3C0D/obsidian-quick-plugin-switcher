# Tests — Quick Plugin Switcher

Les 18 suites `test:*` plus la vérification réseau `check:plugin-ids` servent à vérifier le plugin sans ouvrir Obsidian. Chacun dure quelques secondes.

## Lancer les tests

Tout d'un coup, dans l'ordre, avec un récapitulatif à la fin :

```
yarn test:all
```

La liste est lue dans `package.json` : ajouter une suite suffit, il n'y a qu'un seul endroit à mettre à jour. Le lanceur s'arrête à la fin, pas au premier échec, et affiche tous les noms des suites cassées.

Une suite à la fois :

```
yarn test:plugin-batch
yarn test:plugin-zip
yarn test:dev-plugin
yarn test:catalog
yarn test:readme
yarn test:vault-import
yarn test:settings
yarn test:modal-lifecycle
yarn test:notes
yarn test:startup
yarn test:platform
yarn test:mobile-load
yarn test:mobile-actions
yarn test:desktop-filter
yarn test:repository-history
yarn test:group-menus
yarn test:action-errors
yarn test:release-checks
yarn check:versions
yarn check:plugin-ids
```

À chaque pull request, GitHub Actions exécute `yarn build`, `yarn lint`, `yarn check:versions` et les 18 suites `test:*`, une étape nommée par suite (`.github/workflows/ci.yml`) : un échec se localise d'un coup d'œil. `yarn check:plugin-ids` en est exclu : il a besoin du réseau.

À chaque tag (`release.yml`), la même chose s'exécute **avant** la publication : `yarn check:versions`, `yarn lint`, `yarn test:all` puis `yarn build`. Le script local `yarn release` lance les mêmes contrôles avant de créer le tag. Un tag ne peut donc plus publier un code que la CI aurait refusé.

`test:release-checks` garde ces deux outils : `check-versions.ts` compare `manifest.json`, `package.json` et `versions.json` (une version à moitié mise à jour est signalée), et le lanceur vérifie que la liste des suites vient bien de `package.json` sans doublon.

## Ce que teste chaque script

### `test-plugin-batch.ts` — `yarn test:plugin-batch`

Les actions par lot : « tout activer », « tout désactiver », les groupes.

- Si un plugin plante pendant une désactivation, les autres sont quand même traités.
- Un plugin déjà activé n'est pas réactivé deux fois.
- Deux opérations de groupe lancées en même temps ne se marchent pas dessus.

Fin normale : `Plugin batch tests passed.`

### `test-plugin-zip.ts` — `yarn test:plugin-zip`

L'installation d'un plugin depuis un ZIP.

- Un ZIP n'écrase jamais votre `data.json` (vos réglages) ni `community-catalog.json` (le cache du catalogue) situés à la racine du dossier du plugin, même écrits en majuscules (`DATA.JSON`) ou placés dans un dossier à l'intérieur du ZIP (`mon-plugin/data.json`).
- Une mise à jour conserve vos réglages octet pour octet.
- Si l'écriture plante en plein milieu, chaque fichier écrasé est remis dans son état d'avant et les fichiers créés par l'archive sont supprimés.

Fin normale : `Release ZIP tests passed.`

### `test-dev-plugin.ts` — `yarn test:dev-plugin`

La protection de vos plugins de développement (dossiers contenant `.git`, `package.json` ou `node_modules`).

- Ils sont reconnus comme tels ; un plugin installé depuis un ZIP qui contient `package.json` n'est pas pris à tort pour un plugin de développement.
- Ils ne se désinstallent pas par accident : une confirmation est demandée.
- Lors d'une désinstallation par groupe, ils sont ignorés si vous ne confirmez pas.
- Un plugin de développement n'est jamais classé comme officiel.
- Après une désinstallation, l'entrée QPS et les compteurs sont mis à jour même si l'ancien manifeste reste temporairement dans le registre Obsidian.
- Activer/désactiver un plugin : l'état affiché est toujours celui d'Obsidian, même si l'opération échoue (un message le signale).
- Les deux transitions proposées sont vérifiées : un plugin désactivé est activé temporairement avec `enablePlugin`, un plugin activé est désactivé temporairement avec `disablePlugin`. Aucune méthode `...AndSave` ni `saveSettings` n'est appelée ; l'état enregistré pour le prochain démarrage et `installed[id].enabled` restent inchangés.
- **Clear temporary state** restaure l'état enregistré ; un commutateur ordinaire quitte lui aussi le mode temporaire et enregistre une bascule classique.

Fin normale : `Development plugin protection tests passed.`

#### Vérification manuelle dans Obsidian

Raccourcis du switch : vérifier **Ctrl + clic** depuis les deux états et confirmer qu’aucune bascule sauvegardée ne suit la bascule temporaire. **Suppr / Delete** au survol du switch doit restaurer l’état enregistré, sans retirer de groupe. Sans marqueur temporaire, Delete ne doit rien faire sur le switch. Sur le nom, Delete conserve le retrait des groupes et le double-clic édite toujours le délai. `i` ouvre la fiche depuis les deux zones ; Ctrl seul ne l’ouvre plus. Vérifier les protections QPS/plateforme et le tooltip. La notice annonce simplement le nouvel état (« Plugin enabled » / « Plugin disabled »), sans verbeuse. Ces interactions DOM restent à vérifier dans Obsidian.

Pour le parcours visuel, utiliser les [captures annotées du README](../README.md#temporary-switch-session-only) comme repères : vérifier la commande unique adaptée à l’état courant, le rouge dans les deux états temporaires, Clear et le retour au switch ordinaire. Contrôler aussi le menu d’actions sur mobile. Ces captures illustrent l’interface ; elles ne prouvent pas le résultat du test de persistance ci-dessous.

Le harnais simule séparément l'état chargé et l'état sauvegardé. Il ne peut donc pas prouver comment une version donnée d'Obsidian réécrit `.obsidian/community-plugins.json` lors d'une sauvegarde ultérieure. Pour vérifier ce comportement réel :

1. Choisir un plugin A activé et le passer par **Disable temporarily**.
2. Utiliser le commutateur ordinaire d'un autre plugin B pour provoquer un `...AndSave`.
3. Vérifier que l'identifiant de A est toujours présent dans `.obsidian/community-plugins.json`, puis redémarrer Obsidian : A doit être activé.
4. Refaire le contrôle symétrique avec A initialement désactivé et **Enable temporarily** : son identifiant doit rester absent du fichier après le switch de B, et A doit rester désactivé au redémarrage.

Si l'état temporaire de A est écrit dans ce fichier à l'étape 2 ou persiste au redémarrage, le comportement doit être signalé ; le test simulé ne permet pas de le détecter.

### `test-community-catalog.ts` — `yarn test:catalog`

Le cache du catalogue communautaire (`community-catalog.json`).

- La migration depuis l'ancien `data.json` (qui contenait tout le catalogue) : le cache est écrit, `data.json` est allégé, et au redémarrage suivant il ne se passe plus rien.
- Rien n'est perdu si l'écriture du cache échoue : l'ancien `data.json` reste tel quel.
- Un cache absent, corrompu ou d'une autre version est ignoré sans planter le plugin.
- Les sauvegardes pendant le chargement ne perdent pas vos réglages.

Il affiche une ligne `✓` par test.

Fin normale : `21 passed, 0 failed`

### `test-readme.ts` — `yarn test:readme`

La préparation des liens et images des README GitHub avant leur rendu dans Obsidian.

- Les images relatives de Templater et de Git pointent vers `raw.githubusercontent.com`.
- Les images HTML de Copilot restent dans leurs blocs HTML, avec leurs dimensions et liens : elles ne sont plus converties en Markdown brut.
- Les liens vers les documents restent navigables sur GitHub ; les ancres, URL externes, exemples de code et commentaires sont préservés.
- Les images liées, références Markdown, titres et URL contenant des parenthèses sont couverts.
- Le chargeur distingue absence de README, erreur réseau et erreur HTTP. Le cas habituel ne dépend pas du quota de l'API GitHub ; la découverte de noms et emplacements alternatifs conserve des essais directs de secours.
- Les chemins découverts sont validés et les liens relatifs tiennent compte du dossier du README.
- Les formats Org et les autres formats non Markdown sont identifiés pour un affichage en texte brut.
- Une fermeture ou un nouveau chargement invalide les réponses de chargement précédentes et arrête les essais suivants.

Fin normale : `30 README regression tests passed.`

#### Vérification manuelle dans Obsidian

Ces tests contrôlent le contenu transmis au moteur de rendu, pas l'affichage réel ni le chargement réseau. Dans la fenêtre communautaire, double-cliquer successivement sur **Templater**, **Copilot** et **Git** :

1. Vérifier le logo de Templater et les captures de Git en faisant défiler le README.
2. Vérifier que la bannière de Copilot apparaît comme une image cliquable, sans syntaxe `![...]` visible.
3. Vérifier les liens, les proportions des images et l'absence de débordement sur une fenêtre étroite.
4. Vérifier que les actions Installer, Notes, Options et Hotkeys restent disponibles selon l'état du plugin.
5. Couper le réseau : vérifier le message d'erreur et le bouton **Retry**, puis rétablir le réseau et réessayer.
6. Fermer la fenêtre pendant le chargement, puis ouvrir un autre README ; vérifier qu'aucun contenu ancien ne réapparaît. Répéter pendant une modification de note ou une installation.
7. Vérifier un README découvert dans un sous-dossier et un README `.org` : le premier doit conserver ses images relatives, le second doit apparaître comme du texte brut, pas du faux Markdown.

Les tests simulent les requêtes et leur invalidation ; le cycle de vie du moteur de rendu, les messages et les boutons dans le DOM réel restent à vérifier dans Obsidian.

### `check-community-plugin-ids.ts` — `yarn check:plugin-ids`

Pas vraiment un test. Télécharge la liste officielle des plugins communautaires depuis GitHub (**connexion Internet nécessaire**) et vérifie que chaque identifiant est accepté par `isValidPluginId()`.

Fin normale : `Validated <nombre> official community plugin IDs.`

## Notes personnelles — étape 1

`yarn test:notes` : onze scénarios sur la classe réelle de l’éditeur et le callback de stockage, avec dépendances Obsidian simulées. Vérifie le refus sans écriture des H1 (y compris indentation, tabulation et CRLF), la correction du même brouillon, les H2/H3, les tags, la suppression volontaire par texte vide et l’annulation sans écriture.

À vérifier dans Obsidian : saisir un H1 dans une note existante puis quitter le champ ; vérifier que le texte reste corrigeable et que le fichier n’a pas changé. Remplacer par un H2 puis sauvegarder. Les autres défauts de découpage des sections et de modifications concurrentes ne sont pas corrigés par cette étape.

## Notes personnelles — étape 2

`yarn test:notes` comprend aussi dix scénarios sur le stockage : titres préfixes (Git/GitHub), corps identiques, section vide intermédiaire, suppression ciblée, noms contenant des caractères regex, CRLF, absence de ligne vide après le titre, absence de saut final et exemples avec clôtures backticks/tildes. Le total est de 21 scénarios. Aucun changement de format ni migration ; les sauvegardes concurrentes restent hors périmètre.

## Notes personnelles — étape 3 : éditeur explicite

L'éditeur utilise maintenant **Save** et **Cancel** ; la perte de focus ne fait rien. La croix/Échap ferment sans sauvegarder. Save refuse les H1 avec une notice sans fermer la fenêtre. Une erreur d'enregistrement garde le brouillon et permet une nouvelle tentative ; les clics Save simultanés sont ignorés pendant l'écriture.

`yarn test:notes` : 25 scénarios au total (15 éditeur/annulation, 10 stockage ciblé). Les mocks ne valident pas le rendu CSS ni le comportement réel de la croix/Échap d'Obsidian.

À vérifier dans Obsidian : largeur étroite, petit écran et clavier mobile ; zone de texte sans débordement horizontal, boutons accessibles, clic hors du texte sans sauvegarde, Cancel/croix/Échap sans modification, Save valide et ferme, H1 refusé avec texte conservé, H2 accepté. Effacer le texte puis Save supprime la note comme auparavant.

### Étape 4 — suppression explicite

Le bouton **Delete note** est maintenant la seule action de suppression. **Save** avec un texte vide conserve le titre du plugin, y compris pour une fiche vide. La courte indication en haut précise que le document Markdown est éditable et accepte les titres à partir du niveau 2. Ces règles remplacent les instructions précédentes sur l'effacement du texte.

`yarn test:notes` : 28 scénarios. Vérifier dans Obsidian le placement de Delete note à droite de l'indication (retour à la ligne sur écran étroit), la conservation d'une fiche vide avec Save, et sa suppression uniquement avec Delete note.

### Étape 5 — suppression depuis le menu contextuel

Une entrée directe **Delete note** apparaît sous **Plugin notes**, désactivée si `hasNote` est faux. Elle retire seulement la section exacte du plugin et actualise son indicateur sans ouvrir l'éditeur. Une section absente n'est pas créée. `yarn test:notes` couvre trois cas supplémentaires : corps identiques dans deux sections, nouvelle suppression d'une section absente et suppression d'une section vide (31 scénarios au total). À vérifier dans Obsidian : placement et état grisé de l'entrée sur desktop/mobile, puis disparition de l'indicateur après suppression. La fiabilité de `hasNote` après édition externe reste un sujet séparé.

## Isolation des erreurs au démarrage

`yarn test:startup` : dix scénarios sur les méthodes réelles extraites de `main.ts`, avec un gestionnaire de plugins simulé. Échecs de désactivation, activation immédiate, inscription d'une commande et activation différée ; poursuite des plugins suivants, délais conservés, état désiré inchangé, gardes disabled/mismatch/already-loaded, arrêt avant traitement si QPS se décharge, et préchargement du catalogue après une erreur isolée.

Dans Obsidian : vérifier les délais sur plusieurs plugins ; en environnement de test, provoquer une erreur sur l'un d'eux et vérifier que les suivants restent traités. Les échecs de préparation produisent un bilan unique, les échecs d'activation différée une notice au moment de l'échec. Ce correctif n'isole pas les erreurs des étapes précédentes de l'initialisation (`updateInstalledPlugins`, wrappers, synchronisation), ni celles de l'installation par lot.

## Plateformes / configuration partagée

Voir [PLATFORM_SYNC.md](PLATFORM_SYNC.md) pour le contrat fonctionnel, la réalisation, les limites et la matrice manuelle. `yarn test:platform` couvre 32 combinaisons sur les méthodes réelles et la politique commune, avec gestionnaire Obsidian simulé. Ne pas confondre ces tests avec une validation de synchronisation réelle ou un essai mobile physique.

## Chargement initial sans Node.js

`yarn test:mobile-load` vérifie le bundle complet dans un contexte simulé mobile, sans packages Node disponibles. Régression ciblée : import de `module.createRequire` via l'entrée Node de fflate. Il ne démarre pas le cycle de vie Obsidian. Réexécuter l'émulation mobile dans Obsidian après déploiement pour confirmer le chargement réel.

## Boutons mobile : menus et notes

`yarn test:mobile-actions` vérifie le routage des clics à partir de leur cible, l'absence de timer tactile pour les contrôles natifs et l'inscription/retrait du listener click hors des branches desktop. Voir PLATFORM_SYNC.md pour les vérifications manuelles nécessaires. Ces mocks ne reproduisent pas la séquence d'événements complète d'un écran tactile.

## Filtres de compatibilité native desktop

`yarn test:desktop-filter` : sept scénarios sur le vrai `modeSort`. Desktop only sélectionne strictement `isDesktopOnly === true` ; Not desktop only inclut false/absent. La cible QPS Desktop/Mobile n'intervient pas. Les filtres s'appliquent aux résultats de recherche existants et conservent le tri alphabétique sans modifier la liste d'entrée. Les règles existantes de masquage des cartes restent appliquées ensuite ; sur mobile, les plugins nativement desktop-only restent invisibles, même avec ce filtre. Vérifier les deux nouvelles options dans le sélecteur de la fenêtre installée.

## Historique des dépôts GitHub

`yarn test:repository-history` vérifie normalisation des données sauvegardées, déduplication insensible à la casse, limite de 50 dépôts, recherche par mots/nom/identifiant, et le vrai formulaire avec dépendances Obsidian simulées : sélection depuis les trois champs, URL remplissant owner/repository, saisie séparée retirant la priorité de l'ancienne URL, absence de mémorisation à la simple saisie, ajout après succès, effacement et fermeture des suggesteurs. Les chemins d'installation existants restent couverts par `test:dev-plugin`.

Les entrées sont ajoutées après installation réussie ou association réussie d'un plugin déjà installé, jamais après un échec de validation/installation. L'historique stocke uniquement dépôt canonique, nom du manifeste et identifiant, reste après désinstallation et utilise les réglages QPS (donc peut être synchronisé si ces réglages le sont). La sélection ne remplace jamais la validation réseau lors d'une nouvelle installation. Les anciens dépôts déjà enregistrés avant cette fonctionnalité ne sont pas rétroactivement importés.

À vérifier dans Obsidian : suggestions souris/clavier/tactile dans les trois champs, collage URL, installation puis réouverture, désinstallation/réinstallation depuis l'historique, Clear history. Aucun envoi réseau à la simple recherche dans l'historique.

Les suggestions sont maintenant spécifiques au champ : URL = fiche complète et remplissage des trois champs ; Publisher = propriétaire seul ; Repository = nom du dépôt seul. Les deux derniers ne changent que leur propre champ et effacent l'ancienne URL prioritaire. Les valeurs répétées sont dédupliquées dans chaque liste. Le test couvre aussi le rendu réel des suggestions et la déduplication des propriétaires.

## Menus de groupes : isolation entre fenêtres

`yarn test:group-menus` vérifie aussi l'entrée **Show/hide group content** présente dans le menu de groupe communauté **desktop** (et son état actif sur un groupe non vide), ainsi que le compteur `All(n)` du filtre **By Group** : il ne compte que les identifiants officiels encore présents dans `commPlugins`, donc une fiche retirée du catalogue ne le gonfle plus. Les deux assertions ont été validées par mutation (revenir à l'ancien code fait échouer la suite).

`yarn test:group-menus` couvre quatre parcours (installed/community × desktop/mobile) sur les fonctions réelles : noms et nombres de groupes différents, ajout au groupe communautaire supplémentaire, propagation de son état masqué uniquement à la fiche communautaire, entrée déjà membre grisée sur desktop/omise sur mobile, retrait depuis le bon groupe et absence d'effet sur la fiche de même identifiant dans l'autre fenêtre. Les menus sans appartenance sont vides et chaque action rafraîchit sa fenêtre.

Correctif A5 : choisir Groups ou GroupsComm pour l'énumération des menus Add to group / Remove from group. Le callback utilisait déjà la bonne collection d'appartenances ; le défaut ne démontrait pas de contamination des données entre fenêtres. Le retrait lisait déjà le bon nom, mais pouvait manquer les groupes supplémentaires. Ce changement ne concerne pas Install plugins in group, la sélection du filtre de groupe ni le recalcul de visibilité après retrait.

### Visibilité après retrait des groupes — A6

`yarn test:group-menus` couvre désormais huit parcours : quatre menus et quatre scénarios de visibilité (fenêtre installed/community × groupe initialement masqué/non masqué). Après vidage : tous les membres sans autre groupe masqué redeviennent visibles, les autres restent masqués, les fiches non membres et l'autre fenêtre sont inchangées. Le drapeau du groupe vidé est réinitialisé après traitement. Vérifie aussi retrait individuel avec/sans autre groupe masqué, puis retrait de toutes les appartenances.

Le recalcul ne répare pas rétroactivement toutes les anciennes fiches orphelines ; il s'applique aux retraits effectués avec cette version. La réduction du nombre de groupes dans les réglages reste un chemin distinct, non modifié ici.

### Disposition des groupes sur mobile

Vérification manuelle : plugins sans groupe, avec un groupe et avec six groupes ; pastilles sur la seconde ligne du nom, bouton ⋮ dans sa propre colonne sans chevauchement. Tester largeur étroite, zoom et nom long ; vérifier que le clic menu fonctionne toujours et que la disposition desktop ne change pas. Pas de validation CSS automatisée pour cette étape.

Régression mobile corrigée : le libellé du plugin est un input readonly. Il ne doit pas être exclu du double-tap avec les vrais contrôles de saisie. `test:mobile-actions` vérifie maintenant deux touchstart sur ce libellé, l'annulation du timer simple tap, le routage réel vers l'éditeur de délai et l'exclusion persistante des boutons/champs éditables. Confirmer le double-tap dans Obsidian en émulation tactile ; un double-clic de souris seul en mode mobile n'émet pas nécessairement ces événements.

Les tests mobile-actions rendent aussi les branches réelles des légendes mobiles : instructions double-tap et ⋮, absence de souris/raccourcis clavier/appui long dans leur texte. Vérifier dans Obsidian le retour à la ligne, la lisibilité et les infobulles de groupes/switches ; le desktop conserve ses indications de souris et clavier.

Le test mobile-actions couvre le bouton ⋮ des groupes : absent sur desktop, clic mobile vers le groupe et le cercle appropriés, propagation du clic arrêtée ; entrée Rename group ciblant le nom du bon groupe. Les tests de menus/visibilité des groupes restent verts. Le rendu des boutons et les opérations du menu dans l'application nécessitent une vérification manuelle.

### Renommage d'un groupe et défilement

Quatre scénarios supplémentaires dans `test:group-menus` : fenêtres installed/community × nom inchangé/modifié. Sans modification, le span original remplace l'input sans sauvegarde ni reconstruction de liste ; sinon, `reOpenModal` est appelé avec conservation du scroll. Enter puis blur ne déclenche qu'un seul traitement. À vérifier dans Obsidian desktop/mobile avec une liste défilée : entrer puis quitter le renommage sans toucher au texte, puis renommer réellement. Le test vérifie le paramètre de conservation, pas le scroll natif du navigateur/clavier virtuel.

## Résultats fiables des actions — A7/A8

`yarn test:action-errors` : douze scénarios sur les vraies fonctions avec dépendances simulées. Commandes : activation/désactivation réussies, rejet asynchrone et opération résolue sans changement d'état ; aucune notice avant la fin, pas de succès trompeur, invocation concurrente ignorée, intention persistante inchangée (sémantique runtime-only conservée). Lots : poursuite après échec de manifeste, installation, activation ou activation sans chargement ; plugins déjà installés ignorés, mode installation seule, bilan distinct installation/activation et rafraîchissement final.

Les lots produisent désormais une notice récapitulative plutôt que des notices par plugin. Ces correctifs ne définissent pas de nouvelle politique de gestion des états temporaires/délais pour les commandes. Essai Obsidian conseillé : lot avec un plugin qui échoue à démarrer, puis commande de palette sur ce plugin.


## Sélection indépendante des groupes — A11

`yarn test:group-menus` couvre désormais 24 scénarios, dont douze ajoutés pour A11 : valeur et callback du sélecteur dans chaque fenêtre, filtre communautaire effectif, vidage du groupe sélectionné, retrait du dernier membre, reconstruction avec sélection absente et réduction du nombre de groupes (sélection conservée ou supprimée). Les vérifications affirment que l'autre fenêtre garde sa sélection. Les fonctions réelles sont transpillées avec les composants Obsidian simulés ; cela ne constitue pas un essai DOM dans Obsidian.


## Import d'un autre vault — A13

`yarn test:vault-import` : dix scénarios sur la vraie fonction, dialogues simulés et dossiers temporaires réels : deux vaults de même nom, configurations standard/personnalisée, exclusion du vault courant et d'un alias symbolique, annulation de chacun des deux dialogues, refus d'un dossier extérieur/inaccessible, suggestion issue de `configDir`, garde mobile. La sélection d'un dossier personnalisé reste possible même si `.obsidian` existe. Vérifier manuellement les dialogues natifs Electron (notamment affichage des dossiers cachés) et les chemins Windows.

Le test couvre aussi le pré-remplissage des switches Enable (activé = source, désactivé = état local), la transmission du **délai de démarrage** lu dans le `data.json` QPS source lorsque « Sync enabled state » est activé (et non en mode désactivé, ni pour un plugin non sélectionné), et `readVaultDelayedPluginIds` (délais en secondes, y compris pour les plugins désactivés côté source).

### Choix parmi les vaults connus (desktop)

Il vérifie aussi le raccourci **Export only QPS** : une seule boîte de dialogue quel que soit l'état de la cible, case « exporter les données » cochée d'avance, **aucune liste de plugins ouverte** (ni après confirmation, ni après annulation), « avec données » ⇒ `data.json` source recopié, « sans données » ⇒ `data.json` cible conservé (ou absent pour une installation neuve), et la notice finale annonçant l'export. Il couvre aussi Échap / clic extérieur (la boîte se ferme = annulation, aucun export), l'avertissement « coffre cible ouvert » reporté sur son propre paragraphe, les trois messages de version (installation neuve, `ancienne → nouvelle`, `same version`) et le cas d'un dossier source sans `data.json` (case affichée mais indisponible, aucun `data.json` cible écrasé), et l'export de QPS avec un plugin différé vers un coffre **sans** QPS : le plugin différé reste hors `community-plugins.json` puisque QPS y est activé par le même passage (ce scénario échoue si la présence de QPS exporté n'est pas prise en compte). Il vérifie aussi `qpsRulesWillBeInTarget` (règles de démarrage appliquées seulement si QPS est présent **et** listé comme activé dans la cible) et un export bout en bout où un plugin différé reste une entrée normale quand QPS est installé mais désactivé dans la cible. Le même script vérifie la symétrie côté import : `hasSourceData` par candidat, cases Data amorcées avec les seuls dossiers source contenant un `data.json`, boîte grisée mais valeur conservée hors sélection, boîte figée pendant l'import, confirmation qui compte les `data.json` locaux remplacés et conservés, et ré-import mixte où seul le plugin coché côté Data écrase le `data.json` local. Le même script instancie le modal d'export avec un DOM simulé minimal et vérifie la case **Data** par plugin : une case par ligne et hors de la zone de sélection (cocher/décocher les données ne change pas la sélection de la ligne), cochée d'avance uniquement si le dossier source contient un `data.json`, désactivée avec une infobulle sinon, grisée tout en gardant sa valeur tant que la ligne n'est pas sélectionnée, compteur et libellé `Export (N, data for M)` recalculés sur l'intersection, et message de confirmation qui distingue les `data.json` remplacés des conservés. Le rendu réel (alignement de la colonne, contrastes, mobile) reste à vérifier dans Obsidian.

`yarn test:vault-import` vérifie aussi la lecture défensive du registre `obsidian.json`, les entrées absentes/invalides, les chemins périmés, les doublons et liens symboliques, l'exclusion du vault courant et la conservation de vaults homonymes. Le sélecteur affiche nom et chemin ; le choix manuel reste toujours disponible. Tests de recherche, sélection, annulation et fermeture avant callback avec `SuggestModal` simulé. Le chemin de configuration global provient d'Electron `app.getPath('userData')`, avec repli sur les emplacements Windows/macOS/Linux usuels. Toute erreur de lecture laisse l'import manuel disponible. Aucun registre n'est écrit. Dialogue natif et rendu à vérifier dans Obsidian desktop.

## Réglages installés anciens/invalides — A12

`yarn test:settings` vérifie normalisation sans mutation, types stricts (pas de conversion de la chaîne « false » en true), collections nulles, entrées installées incomplètes, appartenances dédupliquées, délais négatifs/non finis, cibles invalides, filtres, compteurs et préservation des champs inconnus. Normalisation idempotente. Exécution de la vraie méthode `loadSettings` : copie du texte original de data.json avant application, et abandon si écriture de sauvegarde impossible. Fichier de sauvegarde horodaté `data-before-repair-*.json` dans le dossier du plugin, sans Node. Les JSON syntaxiquement illisibles restent gérés par `loadData` d'Obsidian, hors de cette réparation structurelle. La normalisation du catalogue communautaire reste dans son gestionnaire existant. La réconciliation à chaud des commandes et délais après une modification externe des réglages n'est pas traitée par cette étape.

## Déchargement — fenêtres secondaires (A14)

`yarn test:modal-lifecycle` vérifie l'enregistrement des fenêtres secondaires, leur fermeture au déchargement, le retrait lors d'une fermeture normale et l'impossibilité de rouvrir une ancienne instance après rechargement. Les fenêtres de `secondary_modals.ts` étendent directement `Modal` et rejoignent le registre `activeModals` existant de QPS depuis `onOpen`, puis le quittent dans `onClose` ; leurs `onClose` existants libèrent README, suggesters et confirmations (résolution false). Les actions notes/commandes et plusieurs étapes GitHub vérifient l'état du propriétaire avant de poursuivre ; les rendus README obsolètes sont ignorés. Les opérations d'écriture déjà engagées ne sont pas annulées transactionnellement. Le sélecteur des vaults et les dialogues natifs Electron ne sont pas intégrés à ce registre dans cette étape. Tests simulés ; vérifier dans Obsidian : ouvrir note/README/confirmation, désactiver ou recharger QPS, vérifier fermeture sans sauvegarde automatique et absence de réouverture tardive.


### Simplification du nettoyage A14

Le second registre global, `WeakMap` et `ManagedModal` ont été supprimés. Un seul registre appartient à l'instance QPS. Les fenêtres secondaires utilisent directement `Modal`, `onOpen` et `onClose` ; les confirmations reçoivent explicitement le plugin via leurs options. Les gardes asynchrones appellent directement `plugin.isUnloading()`. `test:modal-lifecycle` exécute les vraies méthodes du registre et vérifie les branchements des fenêtres ; les tests notes, dépôts et développement couvrent leurs callbacks existants. La fermeture standard Obsidian n'est plus surchargée.

### Renforcement de la validation A14 après revue

Le propriétaire QPS est désormais obligatoire dans les confirmations et la fenêtre d'information sur les commandes : TypeScript refuse son omission. Le test de cycle de vie exécute le véritable callback enregistré par `onload` et la véritable classe `ConfirmModal` avec composants simulés : une fermeture qui lève n'empêche pas les suivantes, le registre est vidé, les temporisations annulées et le cache réinitialisé ; la confirmation fermée au déchargement répond `false` exactement une fois et libère son timer de focus. L'ouverture tentée pendant le déchargement est refusée avant construction de l'interface.

L'utilisateur indique avoir effectué des essais dans Obsidian au cours de cette session. Le détail des scénarios A14 effectivement parcourus n'étant pas précisé, cela ne vaut pas validation exhaustive du déchargement ou de toutes les plateformes. Le brouillon non sauvegardé d'une note reste abandonné lors du déchargement, conformément à l'absence de sauvegarde automatique ; aucun changement sur ce point.


### Ouverture centralisée des fenêtres

`trackModal` retourne désormais un booléen : `false` après fermeture si QPS se décharge, `true` après inscription sinon. Tous les `onOpen` s'arrêtent avec `if (!plugin.trackModal(this)) return;`. Les doubles vérifications synchrones ont été retirées, notamment dans ReadMeModal ; les contrôles après attente asynchrone sont conservés. Le test vérifie les deux valeurs de retour. Le callback de déchargement et ConfirmModal exécutés par le test sont extraits directement de leurs sources TypeScript, sans réécriture de leur logique ; l'environnement Obsidian reste simulé.

### Couverture CI après revue

Les neuf suites notes/startup/platform/mobile-load/mobile-actions/desktop-filter/repository-history/group-menus/action-errors ont été ajoutées à la CI, en complément des tests déjà déclarés. Toutes ont été relancées localement avec succès lors de cet ajout. Le test structurel des modales exige maintenant un `if (!…trackModal(this)) return;` comme première instruction, en plus des tests exécutables du déchargement réel et de ConfirmModal. Les gardes synchrones redondantes en tête des handlers de clic ont été retirées ; les contrôles des reprises asynchrones restent en place.

## Notes : espacement stable et tri alphabétique

Les écritures de notes passent par `formatNoteSections` (`src/community_notes.ts`) : sections H1 triées par nom (comparaison anglaise sans distinction de casse, nombres naturels), une ligne vide entre sections et après un titre avec contenu, une fin de ligne finale. Un titre vide reste présent. Seules les lignes blanches aux limites des sections sont normalisées ; paragraphes internes et préambule sont conservés. L'ajout d'une section, Save (même sans changement de texte) et les deux chemins Delete appliquent ce formatage ; l'ouverture seule d'une section existante ne le fait pas. Le fichier entier peut donc changer d'ordre lors d'une écriture. Pas de réparation des modifications concurrentes (A2 toujours différé).

`yarn test:notes` vérifie cinq cycles ajout/suppression entre voisins, ordre alphabétique, idempotence, LF/CRLF, préambule, lignes vides internes et titres dans les blocs de code. Build et lint réussis. Aucun essai graphique supplémentaire effectué.

### Création de note uniquement au Save

L'ouverture d'une note absente n'ajoute plus son titre au fichier. Création du dossier, du fichier et de la section différée jusqu'au Save explicite ; Cancel, croix et Échap ne déclenchent pas ces écritures. Save vide conserve/crée volontairement la section. Le test de notes vérifie qu'ouvrir puis annuler une section absente ne modifie ni contenu ni compteur d'écritures.

### Dossier des notes dans les réglages

Le champ ne sauvegarde plus chaque frappe : au blur, `commitNotesFolder` valide et normalise le chemin, crée le dossier absent via `vault.createFolder` (chemins imbriqués autorisés), puis enregistre le réglage. Notice seulement si création ; un fichier au même emplacement ou une erreur de création conserve le choix précédent. Sélection d'un dossier existant via les suggestions : valeur du champ mise à jour, engagement au blur. Champ vide = racine, sans création. Le fichier Markdown reste créé uniquement au Save d'une note. Les essais automatisés exécutent la vraie méthode avec adaptateur simulé ; vérifier le sélecteur et les dossiers imbriqués dans Obsidian.


## Titres de notes avec identifiant — vérification répétée, écriture conditionnelle

Format : `# Nom du plugin (id: identifiant-du-plugin)`. Recherche prioritaire par ID exact ; repli par nom exact sur les titres historiques sans ID. Tous les H1 hors blocs de code restent des limites de section. L'éditeur indique `Community plugins notes.md`, le dossier configurable (racine par défaut), le modèle générique et la règle H2 ou suivants.

Après affichage de la fenêtre communautaire, `updateNotes` est lancé en arrière-plan une fois par ouverture, lorsque le catalogue est disponible. Aucun traitement depuis la fenêtre installée. Aucun marqueur dans `data.json` : un ancien `notesIdMigrationDone` éventuel est ignoré. La vérification se répète à chaque nouvelle ouverture communautaire, pas à chaque recherche/filtre/reconstruction.

Seuls les anciens titres reconnus sans ambiguïté sont enrichis avec leur ID. Titres inconnus/répétés, conflits d'ID et exemples dans les blocs de code restent inchangés. Si aucune conversion n'est nécessaire, aucun fichier n'est écrit. Sinon `Vault.process` refuse une transformation calculée sur un contenu qui a changé depuis sa lecture. Aucun backup, aucune notice de succès, aucune sauvegarde de réglages liée à la conversion.

Une ligne explicative effaçable en tête du document présente le format après conversion ; elle n'est pas dupliquée si elle existe déjà. Si elle est effacée, elle ne revient qu'à l'occasion d'une nouvelle conversion effective. Les corps et fins de ligne sont conservés. Un fichier recréé, un changement de dossier ou de nouvelles sections anciennes peuvent ainsi être traités à l'ouverture suivante. Les anciens backups ne sont pas supprimés.

`test:notes` couvre les deux formats, priorité ID, renommage, sauvegarde/suppression, LF/CRLF, clôtures, ambiguïtés, absence de backup et d'écriture inutile, fichier recréé, ajout d'une ancienne section après conversion, absence de doublon explicatif et conflits/erreurs. Les essais tiret/accolades n'ont pas de compatibilité spécifique.

Essais Obsidian : ouvrir la fenêtre communautaire avec notes anciennes, vérifier les titres et la ligne effaçable sans notice ni nouveau backup. Rouvrir sans changement : pas de nouvelle écriture. Recréer le fichier avec un titre ancien puis rouvrir : nouvelle conversion. Vérifier With Note, aide de l'éditeur, Save et Delete. Tests simulés ; A2 reste différé pour les écritures ordinaires.


### Règle H1 de l'éditeur, alignée sur le fichier

Le message est “Stored in ‘Community plugins notes.md’. Do not use H1 headings.” Le contrôle Save ignore les H1 dans les blocs fermés avec au moins trois backticks ou tildes. Un backtick simple n'est pas une clôture. Les H1 extérieurs et les blocs non fermés sont refusés sans perdre le brouillon. Les tests notes exercent l'éditeur réel avec dépendances simulées ; vérifier également un collage de code dans Obsidian.


## Interactions tactiles et minuteurs de fenêtre (I3)

`test:mobile-actions` exerce l'ordonnanceur réel avec des minuteurs simulés : état tactile propre à chaque fenêtre, double tap local, annulation des tâches, gardes de connexion/déchargement et nettoyage lors de l'ouverture/reconstruction et fermeture. README mobile et délai individuel utilisent le même ordonnanceur. Les tâches en attente sont annulées ; les écritures déjà engagées ne sont pas interrompues. Tests physiques des gestes et fermetures rapides restant nécessaires.

## Diagnostic de démarrage QPS — M2

Pour une explication accessible du fonctionnement et des mesures, voir [Comprendre le démarrage de QPS](DEMARRAGE_QPS.md).

Diagnostic temporaire, désactivé par défaut et sans nouveau réglage ni écriture de fichier :

1. Ouvrir la console des outils de développement d'Obsidian desktop.
2. Exécuter `window.qpsDebugStartup = true`.
3. Désactiver puis réactiver QPS depuis les plugins communautaires des réglages **d'Obsidian**.
4. Relever le tableau `step` / `milliseconds` affiché après l'initialisation.
5. Désactiver le diagnostic avec `delete window.qpsDebugStartup`.

Étapes : chargement/validation des réglages, attente du layout, nettoyage des anciennes entrées, wrappers, synchronisation, sauvegarde incluse dans la synchronisation et préparation des délais. **Ne pas additionner les lignes imbriquées** : la sauvegarde est incluse dans la synchronisation. L'attente du layout n'est pas du temps CPU QPS ; la préparation des délais ne mesure pas l'attente volontaire ni les activations futures. Migration du catalogue et préchauffage exécutés en arrière-plan non inclus dans ce tableau.

Ce protocole mesure une réactivation dans une session existante, pas un véritable démarrage à froid. Le drapeau est en mémoire et ne survit pas à un redémarrage complet. Ne pas extrapoler ces résultats au coût à froid précédemment observé. Répéter plusieurs fois et relever séparément le premier essai et les suivants.

`test:startup` vérifie la collecte optionnelle, les résultats des fonctions et la propagation des erreurs ; `test:platform` vérifie les chemins de synchronisation avec l'instrumentation désactivée. Aucun gain de performance réel n'est établi par les tests simulés.


### M2 — vérifier la sauvegarde conditionnelle

Après installation, la première réactivation peut encore sauvegarder version/réglages réparés. Sur une réactivation suivante sans changement, la ligne `Save settings inside state synchronization` doit être absente : la synchronisation reste exécutée, sans écriture. Reprendre le protocole `window.qpsDebugStartup = true` ci-dessus ; comparer plusieurs essais séparément, pas une seule valeur, et ne pas extrapoler au démarrage Windows à froid.

Tests automatisés : `test:startup` exerce les méthodes réelles d'initialisation/nettoyage/synchronisation pour les cas inchangé, version, plugin supprimé, activation corrigée, réparation en attente et échec de sauvegarde (drapeau conservé). Vérifie aussi que les appels normaux à `syncEnabled()` sauvegardent toujours. `test:settings` contrôle les causes de persistance au chargement et l'absence d'effet de la clé `plugins` volontairement omise dans les réglages modernes. Les backups de réparation et les migrations restent en place.


## Échec de sauvegarde du dossier des notes — M5

`test:settings` exécute les vraies méthodes `persistSettings` et `commitNotesFolder` ensemble. Il vérifie l'erreur de sauvegarde pour un dossier créé, un dossier existant et le choix de la racine : ancien chemin conservé, pas de notice de réussite, puis nouvelle tentative possible. Le dossier éventuellement créé n'est pas supprimé ; aucun fichier de notes n'est créé par ce parcours. Les interrupteurs conservent une gestion sans rejet non capturé. Aucun essai de panne disque dans Obsidian réel.


## Import externe — manifests invalides (M6)

`test:vault-import` vérifie qu'un manifest JSON cassé, null, sans ID, à ID non sûr/numérique ou non lisible n'interrompt pas les dossiers suivants. Les dossiers invalides sont exclus des candidats à l'import et listés dans une notice ; les valides deviennent des candidats (la copie de dossiers est testée par les scénarios d'import, dialogues simulés). Une source entièrement invalide n'importe rien. Les tests utilisent de vrais dossiers temporaires mais des dialogues/installations simulés ; le manifest non lisible est représenté par un répertoire au lieu d'un fichier, pas une panne de permissions Windows.

## Fonctions de dépôt directement importables

`test:repository-history` importe les fonctions de `src/plugin_repository.ts` sans simuler Obsidian : normalisation des adresses GitHub, comptes, validation de manifests et classement/déduplication sans mutation. Le test du formulaire GitHub utilise également le vrai normaliseur. Les parcours d'installation et de mise à jour restent couverts par les suites existantes.
