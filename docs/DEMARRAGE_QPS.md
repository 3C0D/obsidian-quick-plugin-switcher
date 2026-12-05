# Comprendre le démarrage de QPS

Cette fiche explique les étapes du démarrage, les sauvegardes et le diagnostic des durées. Elle distingue le chargement du plugin de l'ouverture de ses fenêtres.

## 1. Que fait QPS au démarrage ?

### Au chargement du plugin

QPS lit ses réglages dans `data.json`, vérifie leur structure et prépare ses commandes, sa page de réglages et le nettoyage à sa désactivation.

Si les réglages nécessitent une réparation structurelle, QPS conserve une copie exacte de l'original **avant** d'appliquer la réparation. Si cette copie échoue, il abandonne le chargement plutôt que risquer d'écraser le fichier.

Si un ancien `data.json` contient encore le catalogue communautaire complet, QPS lance sa migration en arrière-plan vers `community-catalog.json`. Les anciennes données ne sont retirées qu'après vérification du cache.

### Quand l'interface d'Obsidian est prête

QPS effectue dans cet ordre :

| Étape | À quoi sert-elle ? |
| --- | --- |
| Vérification de la version | Mémoriser la version actuelle de QPS. |
| Nettoyage | Retirer les entrées des plugins qui ne sont plus installés. |
| Installation des interceptions | Adapter certaines activations/désactivations d'Obsidian aux délais et restrictions de plateforme. |
| Synchronisation des états | Réconcilier les états activés de QPS avec Obsidian, en préservant les cas particuliers : délais, plateformes et bascules temporaires. |
| Sauvegarde conditionnelle | Écrire les réglages seulement si nécessaire. |
| Préparation des plugins différés | Rétablir leurs commandes, appliquer les restrictions de plateforme et programmer les activations différées. |
| Préchauffage du catalogue | Programmer son chargement local en arrière-plan. |

**Ce n'est pas uniquement une reprise d'anciennes versions.** Même avec des réglages récents, on peut avoir désinstallé ou désactivé un plugin directement dans Obsidian.

## 2. Quand les réglages sont-ils sauvegardés ?

Avant l'optimisation, la synchronisation sauvegardait systématiquement, même sans changement.

Au démarrage, la sauvegarde est désormais nécessaire si QPS a notamment :

- changé la version mémorisée ;
- supprimé une ancienne entrée de plugin ou corrigé un état d'activation ;
- réparé les réglages ou ajouté des valeurs par défaut manquantes ;
- normalisé l'historique des dépôts ou rencontré un ancien format de catalogue.

Sinon, **les vérifications sont exécutées mais l'écriture est évitée**. Il n'y a pas de comparaison par double sérialisation de tous les réglages ni du catalogue. Un indicateur en mémoire suit les changements ; il n'est pas enregistré dans `data.json` et n'est effacé qu'après sauvegarde réussie.

Les sauvegardes demandées par les actions normales restent en place. Cette optimisation ne désactive ni les protections ni les migrations.

## 3. Et quand on ouvre les fenêtres de QPS ?

C'est une autre phase : QPS actualise ses listes et construit leur affichage. Ces opérations ne font pas partie du tableau de démarrage décrit ci-dessous.

La lecture et la conversion éventuelle des titres de notes sont lancées **après affichage de la fenêtre communautaire**, en arrière-plan, une fois par ouverture. Elles ne sont pas déclenchées par la seule ouverture de la liste installée. La conversion réécrit le fichier uniquement si nécessaire, sans backup ni notice de succès ; une ligne effaçable dans le document explique le nouveau format.

Ne pas confondre l'absence de backup pour cette conversion de notes avec la **copie de sécurité conservée avant réparation des réglages**.

## 4. Mesurer le démarrage dans Obsidian desktop

1. Ouvrir les outils de développement, puis l'onglet **Console** (`Ctrl+Shift+I` sous Windows/Linux).
2. Saisir :

   ```js
   window.qpsDebugStartup = true
   ```

   La réponse `true` confirme l'affectation ; ce n'est pas une durée.

3. Dans les réglages des plugins communautaires **d'Obsidian**, désactiver puis réactiver QPS, sans recharger Obsidian entier.
4. Relever le tableau avec les colonnes `step` et `milliseconds`.
5. Répéter une ou deux fois sans changer les réglages. Le premier essai peut encore enregistrer une version ou une réparation.
6. Désactiver le diagnostic quand il n'est plus utile :

   ```js
   delete window.qpsDebugStartup
   ```

Le diagnostic est désactivé par défaut. Il affiche des mesures en console, sans ajouter de fichier ni de réglage persistant.

### Où se trouve cette variable ?

**`window` n'est pas Windows.** C'est l'objet JavaScript global de la fenêtre Obsidian, comme dans un navigateur.

La commande ajoute une propriété temporaire à cet objet. Au chargement, QPS lit `globalThis.qpsDebugStartup` et active les mesures uniquement si sa valeur est `true`. Dans la fenêtre principale d'Obsidian, `globalThis` et `window` désignent le même objet.

Ce n'est pas `this.qpsDebugStartup` : `this` désignerait l'instance du plugin, un autre objet.

| Action | La variable reste-t-elle ? |
| --- | --- |
| Effacer le contenu de la console | Oui. |
| Désactiver/réactiver seulement QPS | Oui. |
| Recharger Obsidian ou fermer complètement l'application | Non. |

QPS lit l'interrupteur au chargement : le définir après le démarrage ne mesure pas rétroactivement ce qui s'est déjà passé.

## 5. Lire les résultats sans se tromper

- Les durées sont des **millisecondes écoulées**, pas uniquement du temps de calcul : une étape peut attendre le disque ou une opération Obsidian.
- L'attente du layout est une attente de l'interface, pas du temps CPU consommé par QPS.
- La sauvegarde, lorsqu'elle apparaît, est **incluse dans la synchronisation** : ne pas additionner les deux.
- Si la ligne de sauvegarde disparaît, cela signifie que cette écriture a été évitée, pas que la synchronisation a été supprimée.
- « Prepare delayed plugins » mesure la préparation et les opérations immédiates, **pas le compte à rebours volontaire ni les activations futures**.
- La migration/préchauffage du catalogue en arrière-plan ne sont pas inclus. Le tableau n'est pas une mesure exhaustive du démarrage d'Obsidian.
- Les messages `[Violation]` indiquent une opération longue dans l'interface. Sans analyse supplémentaire, ils ne prouvent pas que QPS en est responsable ; ne pas les ajouter au tableau.

### Résultats observés pendant les essais

Sur trois réactivations avant optimisation, la sauvegarde prenait environ **32 à 55 ms**. Après optimisation, sur deux réactivations sans changement :

- la ligne de sauvegarde avait disparu ;
- la synchronisation prenait environ **0,2 ms** ;
- le total des étapes mesurées était d'environ **42,5 ms**, puis **11,3 ms**.

Ce sont des mesures utilisateur dans une session existante, **pas des performances garanties**. La préparation des délais variait fortement entre essais ; la cause n'a pas été établie.

## 6. Réactivation, rechargement et démarrage à froid

- **Réactivation de QPS** : Obsidian est déjà ouvert ; beaucoup de ressources peuvent être en cache.
- **Rechargement d'Obsidian** : son environnement JavaScript est recréé, mais Windows et ses caches ne repartent pas forcément de zéro.
- **Démarrage après redémarrage de Windows** : contexte différent, susceptible d'inclure davantage d'attentes disque et de concurrence avec d'autres logiciels. Ce n'est pas une cause démontrée du ralentissement observé.

Le diagnostic temporaire présenté ici ne survit pas au rechargement complet. Il ne permet donc pas, à lui seul, de mesurer le premier chargement après redémarrage de Windows.

**Le ralentissement à froid précédemment observé autour de 865 ms n'est pas déclaré résolu.** Les mesures à chaud ont confirmé l'intérêt d'éviter une sauvegarde inutile, pas l'explication de tout le démarrage à froid.

## Repères dans le code

- `src/main.ts` : `onload`, `initializePlugin`, `loadSettings`, `syncEnabled`, `measureStartupStep`.
- `src/settings_normalization.ts` : validation structurelle des réglages.
- `src/catalog.ts` : cache, migration et sauvegarde des données.
- [Tests et protocoles techniques](TESTS.md) ; [détails des protections A12](CONTROLE_SETTINGS_A12.md).
