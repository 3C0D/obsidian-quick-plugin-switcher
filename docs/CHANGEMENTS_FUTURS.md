# Changements futurs

Travaux prévus pour plus tard, à déclencher explicitement. Leur présence ici ne signifie pas qu'ils sont déjà appliqués.

## Formatage global puis contrôle Prettier en CI

**Quand :** après les corrections fonctionnelles en cours.

**Objectif :** uniformiser la présentation du code, puis conserver ce style automatiquement. Aucun problème concret d'incompatibilité entre formatage local et CI n'a été constaté.

### Ordre retenu

1. Lancer `yarn prettier:fix` : le script actuel formate les fichiers TypeScript et JSON visés dans le dépôt, pas uniquement le fichier ouvert.
2. Vérifier le résultat avec `yarn prettier`, puis la compilation, ESLint et toutes les suites de tests. Corriger les éventuels tests sensibles à la forme du source sans changer les comportements attendus.
3. Faire un **commit séparé consacré au formatage**, sans corrections métier mélangées, puis le pousser.
4. Ajouter ensuite `yarn prettier` au workflow GitHub Actions, dans un changement distinct. Cette commande vérifie le formatage sans modifier les fichiers et bloque le contrôle si le style n'est pas respecté.

Utiliser la même version de Prettier et la même configuration en local et en CI ; conserver le lockfile et l'installation verrouillée. Vérifier les tâches de l'éditeur si elles utilisent leur propre formateur.

**Pourquoi cet ordre ?** Activer le contrôle avant d'uniformiser les fichiers pourrait bloquer les PR pour du formatage ancien sans rapport avec leurs changements. Une fois le dépôt formaté, le contrôle empêche simplement les écarts de revenir.

**Pour l'instant :** ne pas lancer le formatage global ni ajouter de contrôle CI bloquant sans demande explicite. Aucun ajout du formatage Markdown ou CSS au périmètre n'est décidé ici.
