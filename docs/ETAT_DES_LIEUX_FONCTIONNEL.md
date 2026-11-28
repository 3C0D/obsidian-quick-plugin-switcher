# État des lieux fonctionnel — Quick Plugin Switcher

> Référence auditée dans le code source : version `8.2.0` (manifest), le 17 novembre 2026.
>
> Ce document décrit le comportement actuellement implémenté. Il distingue les fonctions accessibles à l'utilisateur, les particularités mobile/desktop et les points qui demandent une fiabilisation. Ce n'est pas une promesse de fonctionnalités futures.

## 1. Objet et périmètre

Quick Plugin Switcher (QPS) est un gestionnaire de plugins Obsidian qui réunit deux écrans complémentaires :

1. La fenêtre **Plugins installés** (`QPSModal`) : gérer les plugins déjà présents dans le coffre.
2. La fenêtre **Plugins communautaires** (`CPModal`) : parcourir le catalogue officiel, installer, mettre à jour et organiser les plugins.

Le plugin est déclaré compatible desktop et mobile (`isDesktopOnly: false`) et nécessite au minimum Obsidian `0.15.0`.

Les groupes, les filtres, les délais de démarrage, les cibles de plateforme et les notes sont enregistrés dans les données du plugin. Les réglages sont donc propres au coffre courant.

## 2. Cycle de chargement et articulation des deux fenêtres

Le fonctionnement réel au démarrage est le suivant :

```text
Chargement du plugin
  └─ lecture des réglages sauvegardés
      └─ lorsque le layout Obsidian est prêt
          ├─ rapprochement de la liste des plugins installés et des manifests Obsidian
          ├─ installation de wrappers sur les activations/désactivations Obsidian
          ├─ synchronisation des états activé/désactivé
          └─ réinscription des commandes ajoutées + application des cibles et délais

Ruban ou commande « Open modal »
  └─ fenêtre Plugins installés
      ├─ recalcul de la liste installée
      ├─ ouverture immédiate de la fenêtre
      ├─ actualisation du catalogue communautaire si la dernière remonte à au moins 2 min
      └─ synchronisation différée des indicateurs de notes (700 ms)

Bouton catalogue communautaire
  └─ attente de l'actualisation éventuelle, puis ouverture de la seconde fenêtre
      └─ à sa fermeture : retour à la fenêtre Plugins installés et rapprochement de la liste
```

Donc, la seconde fenêtre n'est pas construite ni préchargée au lancement d'Obsidian. La liste des plugins installés est préparée au démarrage ; le catalogue communautaire est téléchargé à l'ouverture de QPS, puis au plus une fois toutes les deux minutes. Les données déjà sauvegardées restent disponibles entre-temps.

## 3. Points d'entrée

| Point d'entrée | Comportement |
| --- | --- |
| Icône de ruban `toggle-right` | Ouvre la fenêtre **Plugins installés**. |
| Commande Obsidian `Quick Plugin Switcher: Open modal` | Ouvre la même fenêtre ; peut recevoir un raccourci Obsidian. |
| Bouton « catalogue » dans la première fenêtre | Ouvre la fenêtre **Plugins communautaires**. |
| Commande générée pour un plugin | Bascule un plugin choisi depuis la palette de commandes ; elle doit avoir été ajoutée depuis son menu contextuel desktop. |

## 4. Fenêtre « Plugins installés »

### Inventaire et lecture de l'état

La fenêtre reconstruit son inventaire à partir des manifests connus d'Obsidian. Elle ajoute les nouveaux plugins aux réglages QPS, retire ceux qui n'existent plus, conserve les métadonnées QPS et calcule les compteurs total / activé / désactivé.

Chaque ligne affiche le bouton d'activation, le nom, la version, les groupes associés et des marqueurs visuels :

- un préfixe pour les plugins déclarés desktop-only ;
- le délai configuré en secondes ;
- la cible desktop ou mobile ;
- un signalement de mise à jour disponible ;
- le classement « most switched » ;
- un ou plusieurs indicateurs colorés de groupes.

Le plugin QPS lui-même ne peut pas être désactivé ni désinstallé depuis son interface.

### Recherche, filtres et ordre

| Fonction | État actuel |
| --- | --- |
| Recherche | Recherche textuelle sur le nom, et aussi sur l'auteur si l'option `Author` est cochée. |
| Tous / activés / désactivés | Filtres directs, avec les compteurs de l'inventaire. |
| Activés d'abord | Place les activés avant les désactivés, puis trie chaque bloc par nom. |
| Most switched | Classe par nombre de bascules réalisées depuis QPS ; un bouton permet de remettre ce compteur à zéro après confirmation. |
| Par groupe | Filtre par groupe, avec un second sélecteur ne proposant que les groupes non vides. |
| Masqués | Affiche les plugins masqués via leurs groupes. |
| Persistance des filtres | Option de réglage : conserver les dernières valeurs des listes déroulantes, ou repartir sur les filtres généraux. |

### Actions sur un plugin installé

- Activer ou désactiver directement avec le commutateur.
- Ouvrir une courte fiche : nom, version, auteur, URL d'auteur et description.
- Ouvrir le dépôt GitHub associé au plugin quand il est connu dans le catalogue communautaire.
- Ouvrir l'onglet de réglages du plugin, s'il existe et si le plugin est activé.
- Ouvrir les réglages de raccourcis Obsidian, préfiltrés sur le plugin lorsqu'il expose des commandes.
- Ouvrir le dossier du plugin dans le gestionnaire de fichiers (**desktop seulement**).
- Désinstaller le plugin, sauf QPS.
- Rechercher puis installer une mise à jour pour un plugin communautaire publié ; les plugins de développement sont exclus sur desktop.
- Définir sa cible d'exécution : `Desktop`, `Mobile` ou `Both`.
- Ajouter ou retirer une commande QPS « switch [nom du plugin] » dans la palette de commandes (**desktop seulement**).
- Ajouter, retirer ou vider ses appartenances aux groupes.

Les actions sont proposées par clic droit sur desktop. Sur mobile, le bouton à trois points ouvre le menu adapté.

### Bascule globale et par groupe

Le bouton d'alimentation de la première fenêtre peut :

- désactiver tous les plugins activés, sauf QPS, en mémorisant la liste ;
- réactiver ultérieurement cette liste mémorisée ;
- annuler cette mémorisation sans réactivation ;
- désactiver tous les plugins activés d'un groupe puis les réactiver ;
- annuler la mémorisation de réactivation d'un groupe.

Ces opérations modifient l'état réel des plugins par les API Obsidian, puis mettent à jour les compteurs QPS.

## 5. Groupes des plugins installés

Les groupes servent à organiser et à agir en lot. Les groupes des plugins installés et ceux du catalogue communautaire sont deux ensembles séparés.

| Règle | Comportement |
| --- | --- |
| Nombre de groupes | Réglable de 1 à 6 pour les plugins installés. |
| Appartenance | Un plugin peut appartenir à 6 groupes au maximum. |
| Affectation rapide desktop | Survoler une ligne et presser `1` à `6` ajoute le groupe correspondant. `0`, `Suppr.` ou `Retour arrière` retire les groupes. |
| Nom | Double-clic sur le nom du groupe pour le renommer. |
| Masquage | Touche `h` au survol, ou menu du groupe. Un plugin reste masqué tant qu'il appartient à au moins un groupe masqué. |
| Filtrage | Le filtre « By Group » sélectionne un groupe précis ou tous les groupes. |
| Nettoyage | Le menu permet de vider un groupe, ou de retirer toutes les associations de tous les plugins après confirmation. |
| Actions de lot | Le menu du groupe propose l'activation ou désactivation de tous ses membres. |

Les indicateurs colorés affichent les premières associations par paires de couleurs ; plusieurs indicateurs sont créés lorsque le plugin appartient à plus de deux groupes.

## 6. Retardateur au démarrage

Le retardateur concerne les plugins installés et s'exprime en secondes entières.

### Retardateur individuel

- Double-clic sur le nom d'un plugin, puis saisie du nombre de secondes.
- Une valeur supérieure à zéro marque le plugin comme différé.
- Un nouveau double-clic retire le retardateur.
- Lorsqu'un délai est défini sur un plugin actuellement activé, QPS le désactive puis le réactive pour appliquer immédiatement la logique de délai.
- À l'initialisation de QPS, un plugin activé et différé est activé par `setTimeout` après le délai enregistré.

### Retardateur de groupe

- Double-clic sur l'icône colorée du groupe, ou entrée « Delay group » de son menu.
- La valeur saisie est appliquée à chaque membre du groupe ; leurs délais individuels sont donc écrasés par cette action.
- Les membres déjà activés sont désactivés puis réactivés afin de prendre en compte le délai.
- Si un plugin appartient à plusieurs groupes, la dernière application de délai de groupe détermine son délai sauvegardé.

QPS intercepte les méthodes d'activation/désactivation persistantes d'Obsidian pour conserver la cohérence de l'état logique des plugins différés. Cette interception ne remplace pas le chargement initial d'Obsidian : elle applique le décalage après que le layout soit prêt.

## 7. Cibles desktop, mobile et commandes de bascule

Pour chaque plugin installé, QPS peut définir une cible `Desktop`, `Mobile` ou `Both`.

- Au démarrage, un plugin activé dont la cible ne correspond pas à l'appareil est désactivé pour la session.
- Si la cible correspond, il est activé immédiatement ou après son retardateur éventuel.
- Le sélecteur désactive un plugin desktop-only lorsqu'on tente de le cibler sur mobile.
- Le commutateur d'une ligne est désactivé lorsqu'un plugin est desktop-only sur mobile, ou que sa cible ne correspond pas à la plateforme courante.
- Une commande de bascule générée par QPS affiche une notification et ne bascule pas le plugin lorsque sa cible ne correspond pas à la plateforme.

Cette fonction permet de partager un même coffre tout en réservant certains plugins à un environnement. Elle ne modifie pas le manifest du plugin concerné : QPS mémorise la cible dans ses propres réglages.

## 8. Fenêtre « Plugins communautaires »

### Sources et inventaire

La fenêtre récupère et fusionne :

- le catalogue officiel `community-plugins.json` du dépôt `obsidian-releases` ;
- les statistiques `community-plugin-stats.json` du même dépôt.

Pour chaque entrée, elle conserve le nom, l'identifiant, l'auteur, la description, le dépôt, le nombre de téléchargements, la date de mise à jour, les groupes et l'état de note. L'affichage indique aussi si le plugin est installé et/ou activé dans le coffre.

Les cartes sont dessinées par lots de 50 pour éviter de bloquer l'interface lors d'un grand catalogue.

### Recherche, filtres, tri et statistiques

| Fonction | État actuel |
| --- | --- |
| Recherche | Recherche dans le nom, l'auteur et la description, avec surlignage des correspondances. |
| Filtres | Tous, installés, non installés, par groupe, masqués et avec note. |
| Tri | Téléchargements, ordre alphabétique, date de mise à jour ou ordre de publication du catalogue. |
| Inversion | La case `Inv` inverse l'ordre du tri communautaire. |
| Statistiques | Affichage du total de téléchargements et de l'ancienneté de mise à jour ; ouverture possible de la page Obsidian Stats externe. |

### Gestion individuelle

Le menu d'une carte prévoit les actions suivantes :

- installer un plugin du catalogue ;
- activer ou désactiver un plugin installé ;
- désinstaller un plugin ;
- ouvrir son dépôt GitHub ;
- ouvrir son README ;
- ajouter ou retirer des groupes ;
- supprimer toutes ses associations de groupes ;
- sur mobile, ouvrir la page de statistiques depuis le menu.

Le plugin QPS est protégé des actions d'installation, de désinstallation et de bascule depuis ces menus.

### Groupes communautaires et actions de lot

Les groupes communautaires suivent les mêmes principes de nom, masquage, filtre et limite de 1 à 6 groupes que les groupes des plugins installés. Ils permettent en plus de :

- installer tous les plugins d'un groupe ;
- installer et activer tous les plugins d'un groupe ;
- désinstaller les plugins installés d'un groupe ;
- vider un groupe ou toutes les associations de groupes après confirmation.

Le menu de groupe propose aussi le masquage de contenu sur mobile. Sur desktop, le raccourci `h` au survol remplit ce rôle.

## 9. README, notes et traduction

### README GitHub

Un double-clic desktop, un double-tap mobile, `Ctrl` / `Cmd` au survol, ou le menu contextuel ouvre le README du plugin communautaire.

La fenêtre README :

- essaie `README.md`, puis `README.org`, via l'API GitHub ;
- décode le contenu Base64 et le rend comme Markdown Obsidian ;
- réécrit les liens relatifs et les images GitHub pour qu'ils s'affichent hors de GitHub ;
- propose un accès au dépôt ;
- permet, selon l'état du plugin, d'installer, activer, désactiver, désinstaller, ouvrir les options ou les raccourcis ;
- propose l'accès aux notes ;
- propose de copier ou traduire une sélection.

### Notes communautaires

Chaque plugin communautaire peut posséder une note enregistrée dans un unique fichier Markdown nommé `Community plugins notes.md`.

- Le dossier est configurable dans les réglages et bénéficie d'une autocomplétion des dossiers du coffre.
- Le dossier est créé s'il n'existe pas lors de la première note.
- Chaque note est délimitée par un titre H1 formé à partir du nom du plugin.
- Vider le contenu de la note supprime sa section.
- Les titres H1 sont refusés dans le contenu afin de préserver les séparateurs ; le contenu est copié dans le presse-papiers dans ce cas.
- Le bouton de note devient visuellement actif lorsqu'une note est détectée.

### Traduction optionnelle

La traduction d'une sélection est intégrée dans les menus de la fenêtre communautaire et du README. Elle nécessite le plugin externe `obsidian-translate` avec un traducteur valide. La langue cible est définie par les préférences de ce plugin externe (dernière langue, langue spécifique ou langue d'affichage).

## 10. Import, export et migration de listes

| Fonction | Desktop | Mobile / portable |
| --- | --- | --- |
| Exporter la liste des identifiants installés | Dialogue système, écriture d'un fichier JSON choisi par l'utilisateur. | Le code sait écrire `installed-plugins-AAAA-MM-JJ.json` à la racine du coffre. L'action n'est toutefois pas exposée par le menu mobile actuel. |
| Installer depuis une liste JSON | Dialogue de sélection de fichier, puis installation seule ou installation + activation. | Non disponible : accès à un fichier externe impossible. |
| Installer selon un autre coffre | Sélection du dossier du coffre, lecture de `.obsidian/plugins`, exclusion des plugins de développement, puis installation seule ou + activation des plugins publiés correspondants. | Non disponible : accès aux autres coffres désactivé. |

L'import depuis un autre coffre ne copie pas les dossiers de plugins. Il lit seulement leurs identifiants puis réinstalle les plugins communautaires équivalents depuis leur dépôt.

## 11. Spécificités d'interface et de plateforme

| Sujet | Desktop | Mobile / portable |
| --- | --- | --- |
| Déclencheur d'actions sur une ligne | Clic droit, double-clic et raccourcis au survol. | Bouton à trois points, tap et double-tap simulé dans une fenêtre de 300 ms. |
| Aide des raccourcis | Affichée si l'option est active. | Masquée ; les gestes et menus remplacent les raccourcis. |
| Menu d'un plugin installé | Sous-menus pour fonctionnalités et groupes. | Actions aplaties dans le menu à trois points. |
| Menu d'un plugin communautaire | Clic droit sur la carte. | Bouton à trois points ; inclut statistiques, dépôt, README et groupes. |
| Dossier du plugin | Ouverture dans le gestionnaire de fichiers. | Indisponible. |
| Ajout d'une commande de bascule | Disponible. | Non proposé. |
| Plugins déclarés `isDesktopOnly` | Gérés normalement. | Visibles mais non activables par QPS. |
| Cible de plateforme QPS | Sous-menu `run on …`. | Choix directs `run on …` dans le menu. |

Les raccourcis desktop au survol d'un plugin installé sont : `1` à `6` pour ajouter un groupe, `0` / `Suppr.` / `Retour arrière` pour les retirer, `f` pour le dossier, `g` pour GitHub, `s` pour les réglages, `h` pour les raccourcis, `Ctrl` / `Cmd` pour la fiche et double-clic pour le délai. Dans le catalogue, `g`, `n`, `s`, `t`, `1` à `6`, `0` / `Suppr.` et `Ctrl` / `Cmd` servent respectivement au dépôt, aux notes, aux statistiques, à la traduction, aux groupes et au README.

## 12. Réglages persistants

La page de réglages QPS expose actuellement :

- le nombre de groupes des plugins installés (1 à 6) ;
- le nombre de groupes communautaires (1 à 6) ;
- l'affichage de l'aide de raccourcis ;
- la conservation des dernières valeurs de listes déroulantes ;
- le dossier des notes communautaires.

Réduire le nombre de groupes demande confirmation puis retire les associations vers les groupes supprimés. D'autres données sont sauvegardées sans écran de réglage dédié : filtres, recherche, tri, groupes nommés, masquages, délais, cibles de plateforme, compteur de bascules, commandes générées, état de réactivation globale et cache du catalogue communautaire.

## 13. Performances, limites et ordre de priorité de fiabilisation

### Ce qui existe déjà pour les grands catalogues

- Les cartes communautaires sont rendues par lots de 50.
- Les téléchargements du catalogue et des statistiques sont limités à une tentative toutes les deux minutes.
- Les données reçues sont sauvegardées et fusionnées en préservant groupes et notes.

### Limites observées dans le code actuel

| Priorité | Constat | Effet à surveiller / amélioration attendue |
| --- | --- | --- |
| Haute | Les listes sont encore recherchées, filtrées, triées puis entièrement recréées à chaque rafraîchissement de fenêtre. | Avec beaucoup de plugins, privilégier une liste virtualisée ou un rendu incrémental aussi pour les plugins installés ; mémoriser les résultats de recherche. |
| Haute | La recherche de mises à jour interroge les plugins un par un (manifest, puis release). | Très coûteux avec de nombreux plugins : limiter la concurrence, mettre en cache, comparer les versions avec SemVer et afficher une progression. |
| Haute | Plusieurs chemins communautaires utilisent `this.app` dans des fonctions autonomes au lieu de `modal.app` / `plugin.app`. | Les notes différées, les opérations de groupe et certains éléments des menus communautaires doivent être corrigés et testés avant d'être considérés fiables. |
| Haute | `yarn.cmd tsc --noEmit --skipLibCheck` échoue actuellement. | Les définitions globales de types ne sont pas visibles du compilateur ; rétablir une compilation propre avant toute évolution fonctionnelle importante. |
| Moyenne | La détection de version compare des chaînes et ne valide pas explicitement le code HTTP de la page de release. | Peut signaler à tort une mise à jour ou rater une version ; utiliser une comparaison SemVer et une réponse HTTP contrôlée. |
| Moyenne | Les notes sont identifiées par le nom affiché du plugin dans des H1. | Deux plugins portant le même nom peuvent entrer en collision ; préférer l'identifiant stable dans un frontmatter ou une ancre dédiée. |
| Moyenne | Le fichier source d'interface importe statiquement le module Node `path`. | Cela est contraire à la stratégie portable décrite dans la documentation existante ; revalider le bundle et les parcours mobiles réels. |
| Basse | L'export mobile est codé mais n'est pas atteignable depuis le bouton d'options actuel, réservé à `Platform.isDesktopApp`. | Exposer une action mobile explicite si l'export dans le coffre est souhaité. |

### Parcours à tester en priorité

1. Démarrage avec un grand nombre de plugins, incluant délais, cibles desktop/mobile et commandes générées.
2. Ouverture et recherche dans un catalogue communautaire frais puis mis en cache.
3. Installation, activation et désinstallation individuelle et par groupe, sur desktop et mobile.
4. Création, modification, suppression et redétection des notes après redémarrage.
5. Import/export desktop et comportement de refus explicite sur mobile.
6. Mise à jour de plusieurs plugins, dont un plugin de développement et une version `10.x`.

## 14. Traçabilité du code

| Domaine | Fichiers principaux |
| --- | --- |
| Cycle de vie, données et délais | `src/main.ts`, `src/types/variables.ts` |
| Fenêtre des plugins installés | `src/main_modal.ts`, `src/modal_utils.ts` |
| Fenêtre des plugins communautaires, réseau, notes et import/export | `src/community-plugins_modal.ts` |
| Menus, gestes, mises à jour et commandes | `src/modal_components.ts` |
| Groupes et opérations de lot | `src/groups.ts` |
| Réglages | `src/settings.ts`, `src/suggester.ts` |
| Fenêtres secondaires, README et notes | `src/secondary_modals.ts` |
| Traduction facultative | `src/translate.ts` |
| Compatibilité portable historique | `OBSIDIAN_PORTABLE_COMPATIBILITY.md` et `docs/OBSIDIAN_PORTABLE_COMPATIBILITY.md` |

## 15. Conclusion fonctionnelle

Le projet couvre déjà un périmètre large : inventaire et bascule rapide des plugins, groupes, retards de démarrage, séparation desktop/mobile, commandes de bascule, catalogue communautaire, installation/désinstallation, mises à jour, README, notes, statistiques et migration desktop entre listes ou coffres.

La prochaine étape raisonnable n'est pas d'ajouter des actions, mais de fiabiliser et mesurer les parcours existants — surtout les actions communautaires, les notes, la compilation TypeScript et la montée en charge. Une fois ces bases stabilisées, une virtualisation des listes et une stratégie de cache / mise à jour plus robuste rendront l'interface beaucoup plus confortable avec un grand nombre de plugins.
