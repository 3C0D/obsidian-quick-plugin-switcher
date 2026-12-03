# Plateformes et synchronisation — contrat QPS

## Décisions utilisateur

Conserver le format des réglages (`enabled`, `target`, `isDesktopOnly`, délais). Ne pas ajouter de moteur de synchronisation. QPS adapte l'exécution locale à une configuration éventuellement partagée par un service tiers.

- `enabled` : intention persistante de l'utilisateur, pas l'état chargé sur cet appareil.
- `target` : Desktop, Mobile ou Both (Both par défaut). Choix unique, indépendant du switch.
- `isDesktopOnly` : contrainte de l'auteur prioritaire sur `target`. Aucun choix de plateforme QPS proposé pour ces plugins.
- Sur mobile, les plugins nativement desktop-only sont masqués de la liste installée, pas supprimés des réglages. Leur activation doit aussi être refusée par les actions indirectes.
- Un plugin compatible avec les deux appareils mais exclu ici par `target` reste visible, switch OFF et bloqué ; l'utilisateur peut changer sa cible.
- Une désactivation locale due à la plateforme ne modifie jamais `enabled`. Une désactivation volontaire sur un appareil compatible reste persistante.
- Le petit `ᴰ` indique la compatibilité native desktop-only ; expliquer ce signe dans la légende.

## Exemples

Activé + Desktop : ON sur desktop, OFF sur mobile, ON au retour sur desktop. Désactivé + Desktop : OFF partout. Activé + Mobile : inverse du premier cas. Both : suit le choix d'activation sur les deux appareils. Un ancien `target=Mobile` sur un plugin nativement desktop-only est ignoré : la compatibilité native prime.

## Synchronisation : limites importantes

Le service tiers doit partager les réglages de QPS et les fichiers nécessaires. QPS n'installe pas automatiquement les plugins absents et ne configure pas Obsidian Sync. Aucune garantie sur les options exactes du service ni sur l'ordre d'arrivée des fichiers. Obsidian peut charger ses plugins avant QPS : QPS peut arrêter un plugin exclu à son initialisation, mais ne garantit pas qu'aucun code du plugin n'a déjà été exécuté. Les changements externes de réglages pendant une session ne sont pas automatiquement réconciliés ; redémarrer/recharger QPS après synchronisation pour appliquer les changements. Les courses entre appareils et la persistance réelle de la liste native nécessitent des essais dans Obsidian.

## Mise en œuvre et validation

Centraliser la politique de compatibilité ; filtrer uniquement l'affichage installé sur mobile. Les changements de cible utilisent les opérations d'exécution sans sauvegarde de la liste native pour ne pas transformer une exclusion en désactivation persistante. Sauvegarder explicitement le réglage QPS. Le menu propose un choix coché unique : All devices, Desktop only, Mobile only (entrées directes sur mobile, sous-menu sur desktop).

Tester la matrice cible × plateforme × enabled × compatibilité native, les transitions de cible, l'absence de changement d'intention, les actions de groupe et les commandes. Tests simulés sans mobile physique : validation manuelle desktop/mobile et synchronisation réelle indispensable avant toute affirmation de compatibilité complète.

## Réalisation dans cette branche

- Politique commune dans `src/platform_policy.ts`, utilisée au démarrage, dans les commandes, les switches et les actions d'activation/restauration.
- Menu unifié et choix coché ; entrées directes sur mobile pour éviter un sous-menu supplémentaire. Pas de menu pour les plugins nativement desktop-only.
- Les opérations par lot ignorent les plugins exclus sur l'appareil, y compris la désactivation : leur intention persistante n'est pas recalée sur leur état OFF local.
- Retirer la restriction (All devices) rétablit la persistance normale via le gestionnaire Obsidian ; les restrictions utilisent les opérations d'exécution seules et les réglages QPS.
- Changer la cible annule le délai en attente et l'état temporaire de session du plugin ; l'intention persistante reprend la main immédiatement sur l'appareil compatible. Le délai configuré reste conservé pour le prochain démarrage.
- L'installation QPS refuse un manifeste nativement desktop-only sur mobile. Le catalogue communautaire n'est pas masqué par cette modification : seule la liste installée l'est.
- Le filtre Enabled/Disabled de la liste installée tient compte de l'exclusion locale.

`yarn test:platform` : 32 combinaisons cible/plateforme/activation/compatibilité native, incluant changements de cible successifs, wrappers réels, démarrage, synchronisation d'état locale et préservation de l'intention lors des lots sur un appareil exclu. Les méthodes réelles sont transpillées avec dépendances Obsidian simulées. Les menus et le masquage visuel restent à vérifier dans Obsidian. Les suites démarrage, notes, README, lots, ZIP, développement et catalogue passent aussi, ainsi que compilation/lint.

### Vérifications manuelles restantes

1. Desktop : activer un plugin compatible, choisir Mobile only ; vérifier OFF bloqué, préférence conservée. Revenir Desktop only puis All devices ; vérifier le retour ON et sa persistance au redémarrage.
2. Mobile : même parcours inversé. Vérifier qu'un plugin nativement desktop-only n'apparaît pas dans la liste installée et n'est pas activé via un groupe/restauration/commande.
3. Même configuration copiée sur deux appareils : plugin activé + cible Desktop, puis cible Mobile ; vérifier chaque démarrage, y compris le retour sur le premier appareil.
4. Désactivation volontaire sur la plateforme compatible : vérifier qu'elle reste désactivée au démarrage suivant.
5. Délai + cible et état temporaire + changement de cible : vérifier l'annulation de l'ancien timer et la reprise de l'intention persistante.
6. Synchronisation réelle : vérifier quels fichiers le service partage, son ordre de synchronisation et le contenu de la liste native Obsidian après une sauvegarde d'un autre plugin. Aucune promesse de synchronisation à chaud ni de blocage avant le chargement initial d'Obsidian.

## Chargement mobile — correction après essai utilisateur

Le journal de l'émulation Obsidian a révélé un blocage avant même `onload` : l'entrée Node de `fflate` importait `module.createRequire` pour ses workers. Le build utilise `platform: node` ; importer `fflate` sélectionnait donc cette entrée, même si QPS n'utilise que `unzipSync`. `src/plugin_zip.ts` importe désormais explicitement `fflate/browser`, utilisable aussi sur desktop.

`yarn test:mobile-load` compile le plugin complet avec le résolveur Node puis évalue le bundle dans un contexte VM où seul `obsidian` est disponible et où toute demande de package Node échoue. Il vérifie aussi la sélection de l'entrée navigateur de fflate. Ce test couvre l'évaluation initiale du bundle, pas le cycle `onload`, le DOM ou un appareil réel. Les erreurs d'autres plugins (REST API, outils locaux…) ne sont pas corrigées par QPS.

## Boutons ⋮ et notes en émulation mobile

Retour utilisateur : le clic sur ⋮ ne répond pas en mode mobile émulé. Les fenêtres n'enregistraient `click` qu'en desktop ; mobile reposait sur `touchstart` et une position de pointeur mémorisée. Les clics sont désormais écoutés sur les deux plateformes et l'action est identifiée depuis `event.target.closest(...)`, sans dépendre d'un précédent mouvement de souris. Les boutons natifs sont exclus du compteur de taps afin que le click produit après un tap soit la seule ouverture. Le double tap sur le reste d'une carte conserve son comportement existant, sans refonte générale des gestes.

`yarn test:mobile-actions` : treize contrôles de routage et inscription des événements. À confirmer dans Obsidian émulé puis sur appareil physique : clic/tap ⋮ ouvre une seule fois le menu ; le bouton notes ouvre une seule fois l'éditeur ; défilement sans ouverture intempestive ; fonctionnement desktop conservé. Les autres problèmes d'affichage mobile ne sont pas traités par cette correction ciblée.

## Filtres de compatibilité native

La fenêtre installée propose Desktop only et Not desktop only. Ils portent sur le manifeste (`isDesktopOnly`), pas sur la restriction QPS `target`. Not desktop only n'est pas une certification de fonctionnement mobile : une déclaration absente ou erronée reste possible. Le masquage mobile des plugins nativement desktop-only reste prioritaire.

## Disposition mobile des pastilles de groupes

Les lignes installées reçoivent une classe mobile dédiée. Le bouton ⋮ n'est plus superposé en position absolue : il possède une colonne réservée, avec une cible de 40 × 44 px minimum en hauteur. Les pastilles restent de même taille et passent sur une deuxième ligne à l'intérieur du libellé, sans ajouter de ligne vide aux plugins sans groupe. Leur conteneur peut se replier si nécessaire. La disposition desktop reste inchangée. Couleurs personnalisables : idée discutée, non implémentée dans cette étape.

Validation : compilation/lint et tests de routage des boutons réussis. Rendu CSS à vérifier dans Obsidian sur largeur étroite et appareil réel ; les tests d'événements ne prouvent pas l'absence de chevauchement visuel.

Correction complémentaire aux boutons tactiles : l'exclusion des inputs était trop large et empêchait le double-tap sur le nom readonly d'un plugin installé. Ce libellé est de nouveau inclus dans le geste ouvrant le délai ; les champs réellement éditables et boutons restent exclus. Régression couverte par `test:mobile-actions`.

## Légendes tactiles

Les barres de groupes mobiles utilisent des lignes de texte dédiées, sans symbole de souris ni promesse d'appui long : double-tap du nom de groupe pour renommer ; dans la fenêtre installée, double-tap du cercle de groupe ou du nom de plugin pour modifier leur délai respectif ; dans la fenêtre communautaire, double-tap de la carte pour le README. ⋮ est présenté comme accès aux options du plugin, pas aux options du groupe. Les infobulles des noms/numéros de groupes et des switches n'annoncent plus H/Ctrl/Del sur mobile. Les actions temporaires restent accessibles via le menu existant. Cette étape ne réécrit pas tous les raccourcis affichés dans les menus contextuels partagés.

## Accès explicite aux menus de groupes

Ajout d'un bouton ⋮ par groupe sur mobile dans les deux fenêtres. Il ouvre le même menu que le clic contextuel, sans exiger un appui long. Rename group est maintenant une entrée des deux menus de groupes ; le délai commun reste proposé dans le menu installé. Les actions show/hide, activation/désactivation ou installation/désinstallation par groupe et vidage restent dans leurs menus existants. Le double-tap est un raccourci, pas le seul accès à rename/delay.

Couverture des actions principales : menu plugin pour délai, appartenance aux groupes, informations et état temporaire ; menu groupe pour rename, délai installé, show/hide et opérations collectives ; menu communautaire pour README et notes. Les fonctions intrinsèquement desktop (explorateur de fichiers) ne sont pas rendues disponibles sur mobile. Ceci n'est pas une certification de tous les gestes dans toutes les fenêtres secondaires. Vérifier dans Obsidian les nouveaux boutons de groupes, leur place, la fermeture du menu avant l'édition et l'absence de déclenchement simultané du double-tap.

Les rappels de gestes des groupes ont ensuite été déplacés de la légende mobile vers les entrées de menu : Rename group (dbl-tap name), Set group delay (dbl-tap color circle). Le desktop utilise dbl-click dans ces entrées. La légende mobile conserve uniquement le rappel relatif aux plugins.
