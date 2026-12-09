# Inventaire fonctionnel — Quick Plugin Switcher

> État vérifié le 4 décembre 2026 contre le code et le manifest `9.5.0`. `isDesktopOnly` vaut `false` et `minAppVersion` vaut `1.5.7`. Ce document décrit ce qui est implémenté, pas une feuille de route.

## Vue d’ensemble

QPS propose deux fenêtres qui partagent les réglages du coffre courant :

1. **Plugins installés** (`QPSModal`) pour gérer les plugins déjà installés.
2. **Plugins communautaires** (`CPModal`) pour parcourir le catalogue officiel, installer des plugins et organiser leurs groupes.

La fenêtre principale s’ouvre depuis l’icône de ruban ou la commande `Quick Plugin Switcher: Open modal`. À son ouverture, QPS synchronise son inventaire et tente d’actualiser en arrière-plan le catalogue communautaire et ses statistiques. Les données récupérées sont conservées dans le cache du catalogue (`community-catalog.json`) ; les appels simultanés sont regroupés et une actualisation réussie est limitée à une par période de deux minutes. Un échec ne met pas à jour cette échéance et peut être retenté.

## Plugins installés

### Recherche, filtres et affichage

- Recherche par nom ; la case **Author** ajoute l’auteur à la recherche.
- Filtres : **All**, **Enabled**, **Disabled**, **Enabled First**, **Official Plugins**, **Unofficial Plugins**, **By Group** et **Hidden**.
- La provenance officielle/non officielle dépend du catalogue chargé, de ses identifiants et, lorsque disponible, de la source GitHub connue. Sans identifiants de catalogue, QPS ne classe pas les plugins comme non officiels ; les deux filtres de provenance restent vides tant que le catalogue n’est pas disponible.
- Les lignes indiquent notamment le nom et la version, l’état activé, les groupes, un éventuel délai de démarrage, la cible de plateforme, les mises à jour disponibles et le marqueur desktop-only.

### Actions par plugin

Le menu contextuel desktop ou le bouton d’actions sur mobile donne accès aux actions applicables :

- activer ou désactiver le plugin ;
- utiliser **Temporary Switch** : un plugin activé propose **Disable temporarily**, un plugin désactivé propose **Enable temporarily**. La commande utilise uniquement l’activation ou la désactivation sans sauvegarde d’Obsidian : l’état courant change, mais l’état enregistré pour le prochain démarrage reste inchangé. Le fond rouge du commutateur signale les deux états temporaires ; **Clear temporary state** restaure immédiatement l’état enregistré, et le commutateur ordinaire quitte aussi le mode temporaire par une bascule classique ;
- ouvrir une fiche courte (nom, version, auteur, URL d’auteur et description), la page communautaire ou le dépôt GitHub connu ;
- ouvrir les réglages ou raccourcis Obsidian du plugin, lorsqu’ils existent ;
- ouvrir le dossier du plugin dans le gestionnaire de fichiers (desktop) ;
- définir la cible **Desktop**, **Mobile** ou **Both** ;
- définir ou retirer un délai de démarrage en secondes ;
- ajouter ou retirer des groupes ;
- ajouter ou retirer une commande QPS de bascule dans la palette Obsidian (desktop) ; la fenêtre de gestion liste les plugins installés dans un menu déroulant, avec `+` pour ajouter le plugin choisi et une corbeille pour retirer une commande existante ;
- mettre à jour ou désinstaller le plugin.

Les menus individuels protègent QPS lui-même des actions de désactivation et de désinstallation. Les plugins déclarés desktop-only restent visibles sur mobile, mais QPS y désactive leur commutateur et refuse de les activer.

### Temporary Switch — état de session

Les [captures annotées du README](../README.md#temporary-switch-session-only) montrent le menu avant et après une activation temporaire :

- [Plugin désactivé : Enable temporarily](../img/temporary_switch_enable.png) — le plugin est activé pour la session, sans changer sa préférence de démarrage.
- [État temporaire actif](../img/temporary_switch_active.png) — repère **1** : commutateur rouge ; **2** : commande opposée à l’état courant ; **3** : **Clear temporary state**.

Le rouge signale un écart avec l’état enregistré, pas une erreur : la position du commutateur indique toujours l’état courant. Le rouge s’applique aussi à une désactivation temporaire. Clear restaure l’état enregistré et retire le marqueur ; revenir à cet état avec la commande temporaire opposée retire également le marqueur. Dans l’exemple Smart Print, initialement désactivé, **Disable temporarily** et **Clear temporary state** ont donc le même résultat.

Le commutateur ordinaire quitte le mode temporaire et effectue une bascule sauvegardée. Les actions de lot effacent les marqueurs des plugins concernés. **Ctrl + clic sur le switch** bascule temporairement. **Suppr / Delete au survol du switch** restaure l’état enregistré, comme Clear (sans marqueur temporaire, cette touche ne fait rien sur le switch) ; au survol du nom, la touche garde son rôle de retrait des groupes. Échap garde son rôle de fermeture. L’état effectif est utilisé pour l’affichage, les filtres et les compteurs ; le marqueur reste uniquement en mémoire.

Les commandes de la palette (`⇔ switch …`, liables à un raccourci Obsidian) font **exactement** le même Temporary Switch : l’état de départ affiché dans QPS pour le plugin ne varie pas — l’interrupteur ne passe au rouge que si le temporaire diffère de l’état enregistré — et **l’état enregistré sur le disque ne change pas** : au prochain démarrage d’Obsidian, c’est lui qui est appliqué. Relancer la commande rétablit l’état enregistré tout de suite. Sans marqueur, rien à signaler : la notice annonce simplement « Plugin enabled » / « Plugin disabled ».

La persistance après une sauvegarde ultérieure d’un autre plugin doit être contrôlée dans Obsidian selon la [procédure manuelle](TESTS.md#vérification-manuelle-dans-obsidian) : les tests simulés ne valident pas la sérialisation réelle d’Obsidian.

### Groupes, délais et bascules globales

- Les groupes installés et les groupes communautaires sont deux ensembles distincts. Chacun peut compter de 1 à 6 groupes (4 par défaut).
- Un plugin peut appartenir à plusieurs groupes. Les groupes peuvent être renommés, masqués, filtrés et vidés ; leurs menus proposent aussi des actions de lot.
- Sur desktop, les touches `1`–`6` ajoutent un plugin au groupe correspondant ; `0`, `Delete` ou `Backspace` retirent un ou plusieurs groupes. Les menus tactiles exposent les mêmes opérations sur mobile. Le raccourci `h` masque ou affiche le contenu du groupe ciblé.
- Un double-clic (double-tap sur mobile) sur le nom d’un plugin ouvre l’éditeur de délai ; un double-clic sur la pastille d’un groupe ou l’action **Set group delay (dbl-click color circle)** (**Set group delay (dbl-tap color circle)** sur mobile) définit un délai commun à ses membres. Ce dernier écrase leur délai individuel. Le délai de QPS lui-même ne peut pas être modifié.
- Le menu d’alimentation peut désactiver les plugins activés sauf QPS et mémoriser lesquels réactiver ensuite ; il peut aussi activer/désactiver les membres d’un groupe et annuler une mémorisation de réactivation.
- Raccourcis sur une ligne installée : `1`–`6` ajouter au groupe, `0`/`Delete`/`Backspace` retirer un ou plusieurs groupes, `c` page communautaire, `f` dossier (desktop app), `g` dépôt GitHub, `s` réglages, `h` raccourcis Obsidian, `i` fiche courte sur toute la ligne ; Ctrl ne déclenche plus cette fiche.

### Cibles de plateforme et commandes

La cible **Desktop**, **Mobile** ou **Both** est enregistrée dans les réglages QPS et ne modifie pas le manifest du plugin ciblé. Au démarrage, QPS désactive pour la session un plugin dont la cible ne correspond pas à l’appareil ; si elle correspond, il l’active immédiatement ou après le délai configuré. Une commande de bascule créée par QPS affiche une notification et ne bascule pas le plugin sur une plateforme incompatible.

### Barre d’actions et mises à jour

- **More plugin actions** : ouvrir la gestion des commandes de bascule dans la palette Obsidian, ou installer un plugin non officiel depuis un dépôt GitHub public.
- Dans la fenêtre de gestion des commandes, la liste déroulante contient les plugins installés ; le bouton `+` ajoute le plugin choisi à la palette et la corbeille retire une commande existante. L’ajout est aussi disponible depuis le menu contextuel de chaque plugin installé.
- **Alimentation** : désactivation/réactivation groupée.
- **Catalogue communautaire** : ouvrir la seconde fenêtre.
- **Mises à jour** : rechercher, annuler ou appliquer les mises à jour officielles et non officielles. Les plugins de développement sont ignorés par les vérifications desktop. Une réponse GitHub `403`/`429` arrête le scan concerné ; les mises à jour trouvées pendant ce scan restent marquées.

## Plugins communautaires

### Catalogue, recherche et tri

- Le catalogue officiel `community-plugins.json` et les statistiques `community-plugin-stats.json` sont récupérés depuis le dépôt `obsidian-releases` et mis en cache dans `community-catalog.json`, à côté des réglages QPS. Le cache existant reste disponible si un rafraîchissement échoue.
- La recherche couvre le nom, l’auteur et la description ; les correspondances sont surlignées.
- Les cartes sont rendues progressivement, par lots de 50, au fur et à mesure du défilement.
- Filtres : **All**, **Enabled**, **Installed**, **Not Installed**, **By Group**, **Hidden** et **With Note**. Le sélecteur de groupe ne propose que les groupes non vides. Le compteur **Not Installed** est affiché sur desktop, pas sur mobile.
- Tris : téléchargements, ordre alphabétique, mise à jour récente et ordre du catalogue ; **Inv** inverse le sens du tri.
- Une carte affiche le nom, l’auteur, la description, les états installé/activé, les téléchargements, la date relative de mise à jour, les groupes et l’état de sa note.

### Actions par plugin et par groupe

Selon l’état du plugin, les menus permettent de l’installer avec activation (**Install & enable plugin**, proposé en premier) ou sans activation (**Install plugin**), de le désinstaller, d’ouvrir la page communautaire, le dépôt GitHub ou le README, de modifier les groupes et de gérer la note. L’activation et la désactivation des plugins déjà installés se font dans la fenêtre principale. Une sélection de texte dans le menu communautaire peut être copiée ou envoyée à la fonction de traduction.

Raccourcis sur une carte communautaire : `1`–`6` ajouter au groupe, `0`/`Delete`/`Backspace` retirer un ou plusieurs groupes, `g` dépôt GitHub, `n` note, `i` page communautaire, `t` traduction du texte sélectionné, `Ctrl`/`Cmd` ou double-clic pour le README. Sur mobile, le double-tap et les menus tactiles sont les parcours mis en avant.

Les menus individuels comme les actions par lot de groupe (`installAllPluginsInGroup` / `uninstallAllPluginsInGroup`) excluent QPS (`quick-plugin-switcher`) de l’installation et de la désinstallation. La désinstallation d’un groupe demande une confirmation, et les entrées de menus de groupe sans action applicable (groupe vide, rien à installer/désinstaller, aucun groupe rempli pour *Clear group(s)*) sont grisées.

Les groupes communautaires proposent l’affectation et le retrait de groupes, le masquage, l’installation en lot, l’installation avec activation, la désinstallation des plugins installés du groupe et le nettoyage des associations.

### Import, export et migration

Le sous-menu **Import / export plugins** (dans le menu `⋮` de la fenêtre principale, desktop uniquement) propose : installer les plugins d’un autre coffre (avec ou sans activation) ; exporter des plugins ou uniquement QPS vers un autre coffre ; sauvegarder la liste installée en JSON ; installer depuis une liste JSON (avec ou sans activation).

- L’import depuis un autre coffre (`src/community_sync.ts`, entrée unique *Import plugins from another Vault*) fonctionne de façon symétrique à l’export : auto-détection de `.obsidian`, copie atomique des dossiers sélectionnés (officiels et non officiels, utilisable hors ligne), badges `Official` / `Unofficial` et statut `semver`, case *Data* par plugin (cochée d’avance quand le coffre source a un `data.json`, désactivée sinon, grisée hors sélection ; décochée lors d’un écrasement, le `data.json` local est conservé), toggle *Sync enabled state* (activé : reprend l’état source et son délai au démarrage éventuel ; désactivé : conserve l’état local du coffre, nouveaux plugins importés désactivés) + switch **Enabled** individuel par ligne, rechargement des manifests à chaud et notice finale avec icône fusée pour les mises à jour, qui rappelle de redémarrer Obsidian si un plugin importé n’apparaît pas ; la case *Data* y est identique à celle de l’export (par plugin, cochée d’avance si un `data.json` source existe).
- L’export vers un autre coffre (`src/vault_export.ts`, voir `docs/EXPORT_VERS_COFFRE.md`) copie le dossier complet de chaque plugin coché (sous-dossiers/assets inclus, hors `.git` et cache/sauvegardes QPS) via dossier temporaire atomique. Chaque ligne affiche son badge `Official` / `Unofficial` (si le catalogue est chargé) et son statut de version (`semver`), QPS est épinglé en haut, aucun plugin n’est coché d’avance (seule QPS l’est si elle manque dans la cible), une case *Data* par plugin et une case maîtresse *Data for all* dans la barre d’outils (cochée d’avance si un `data.json` source existe ; `data.json` racine uniquement ; conserve l’existant si décochée) pilotent les données et un toggle activé par défaut contrôle *Sync enabled state* (`community-plugins.json`). Tout écrasement demande confirmation ; *Export only QPS* n’ouvre pas la liste : une seule boîte de confirmation avec case données, puis la copie.
- L’import d’une liste JSON attend un **tableau d’identifiants** et n’installe que ceux présents dans le catalogue communautaire courant.
- L’export sérialise lui aussi un **tableau d’identifiants de plugins installés** (`app.plugins.manifests`) : ce fichier est au format accepté par l’import. Les plugins non présents dans le catalogue courant restent ignorés lors de l’installation depuis cette liste.
- L’import depuis un autre coffre lit les manifests de `.obsidian/plugins`, ignore les dossiers de développement et **copie les dossiers des plugins sélectionnés** (officiels comme non officiels, utilisable hors ligne, sans passer par le catalogue) ; les dossiers au manifest illisible/invalide sont exclus du scan et listés dans une notice.
- **Réservé au desktop :** l’ensemble du sous-menu **Import / export plugins** (export JSON, import JSON et import/export entre coffres) est masqué sur mobile et bloqué hors desktop par une notice. Avant un import, QPS charge le catalogue communautaire (`ensureCatalog()`) et affiche une notice s’il n’est pas disponible. En cas d’erreur d’écriture lors de l’export desktop, une notice d’erreur est affichée.

### README, notes et traduction

- Le README est chargé depuis GitHub (QPS essaie `README.md`, `readme.md`, puis `README.org`/`readme.org`, via `raw.githubusercontent.com`), rendu dans une fenêtre Obsidian et ses liens relatifs sont adaptés à l’affichage hors de GitHub. La fenêtre donne également accès au dépôt et, selon l’état du plugin, à **Install & enable**, **Install**, à la désinstallation, aux réglages et aux raccourcis Obsidian. Une sélection de texte peut être copiée ou traduite.
- Les notes sont enregistrées dans un seul fichier Markdown `Community plugins notes.md`, à la racine du coffre ou dans le dossier configuré. Les titres H1 au format `# Nom du plugin (id: plugin-id)` servent de séparateurs (les anciens titres sans `(id: ...)` restent pris en charge et migrés automatiquement) ; un titre H1 dans le texte d’une note n’est autorisé qu’à l’intérieur d’un bloc de code fermé.
- La traduction d’un texte sélectionné requiert le plugin externe `obsidian-translate` avec un traducteur valide ; QPS lui transmet une langue source anglaise et laisse le plugin externe déterminer la langue cible.

## Plugins GitHub et archives ZIP

Depuis **More plugin actions** de la fenêtre principale, **Add plugin from GitHub** accepte l’URL d’un dépôt public ou un propriétaire et un nom de dépôt. Le mode avancé peut installer la ZIP de la dernière release et enregistrer cette préférence pour les mises à jour suivantes ; le manifeste de release reste la source de version.

Avant extraction, QPS vérifie le manifeste, l’identifiant du plugin, les chemins de l’archive, un maximum de 100 Mo compressés, 256 Mo décompressés et 10 000 entrées. Chaque fichier existant que l'archive va écraser est sauvegardé avant l'écriture et restauré si une écriture échoue ; les fichiers créés par l'archive sont alors supprimés. Ce mode exécute du code fourni par le dépôt : ne l’utiliser qu’avec des sources de confiance.

## Réglages persistants

La page de réglages expose :

- le nombre de groupes installés et communautaires (1–6) ; réduire ce nombre demande confirmation et retire les associations aux groupes supprimés ;
- l’affichage de la ligne d’aide des raccourcis ;
- la conservation de la dernière valeur des menus déroulants ;
- le dossier du fichier de notes communautaires, avec suggestion de dossiers du coffre.

L’inventaire, les filtres, groupes, délais, cibles de plateforme, compteurs, commandes QPS et sources GitHub sont conservés par `loadData()` / `saveData()` dans le coffre courant ; le cache communautaire vit dans `community-catalog.json`. Une action temporaire ne modifie pas `installed[id].enabled` : cette valeur conserve l’état enregistré pour le prochain démarrage, tandis que le marqueur visuel temporaire reste strictement en mémoire.

## Différences desktop / mobile

| Capacité | Desktop | Mobile / non desktop |
| --- | --- | --- |
| Actions d’une ligne | Menu contextuel, gestes souris et raccourcis clavier. | Bouton d’actions et gestes tactiles ; les doubles-taps remplacent certains doubles-clics. |
| Ligne d’aide des raccourcis | Affichée si le réglage est activé. | Masquée ; les parcours mis en avant sont les menus tactiles, les boutons et les infobulles. |
| Ouvrir le dossier d’un plugin | Disponible dans l’interface desktop. | Non proposé. |
| Importer / exporter une liste JSON ou entre coffres | Sous-menu **Import / export plugins** (dialogues système). | Masqué et indisponible (notice desktop-only). |
| Ajouter une commande QPS dans la palette | Disponible. | Non proposé. |
| Plugin desktop-only ou cible incompatible | Peut être ciblé séparément. | Visible, mais QPS empêche son activation quand la plateforme ne convient pas. |

## Repères dans le code

| Domaine | Fichiers |
| --- | --- |
| Cycle de vie, synchronisation et délais | [`src/main.ts`](../src/main.ts) |
| Fenêtre des plugins installés | [`src/main_modal.ts`](../src/main_modal.ts) |
| Catalogue, cartes, notes et import/export | [`src/community-plugins_modal.ts`](../src/community-plugins_modal.ts) |
| Menus, recherche, actions et raccourcis | [`src/modal_components.ts`](../src/modal_components.ts) |
| Règles transversales, installation et état de provenance | [`src/modal_utils.ts`](../src/modal_utils.ts) |
| États temporaires de session | [`src/temporary_switch.ts`](../src/temporary_switch.ts) |
| Groupes | [`src/groups.ts`](../src/groups.ts) |
| Réglages et autocomplétion des dossiers | [`src/settings.ts`](../src/settings.ts), [`src/suggester.ts`](../src/suggester.ts) |
| README, notes, installation GitHub | [`src/secondary_modals.ts`](../src/secondary_modals.ts) |
| Traduction | [`src/translate.ts`](../src/translate.ts) |
| Validation et extraction ZIP | [`src/plugin_id.ts`](../src/plugin_id.ts), [`src/plugin_zip.ts`](../src/plugin_zip.ts) |
