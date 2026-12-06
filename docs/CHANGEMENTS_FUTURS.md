# Changements futurs

Travaux prévus pour plus tard, à déclencher explicitement. Leur présence ici ne signifie pas qu'ils sont déjà appliqués.

## Garde-fou contre la commande intégrée `yarn version`

**À prévoir :** ajouter un script `preversion` qui refuse la commande intégrée de Yarn 1 et affiche : « Utilisez yarn v ou yarn update-version. »

**Pourquoi :** `yarn version` ne connaît pas les fichiers propres à Obsidian. Elle peut changer `package.json` sans synchroniser `manifest.json` et `versions.json`, et crée par défaut un commit et un tag Git. Nos commandes `yarn v` et `yarn update-version` exécutent le script personnalisé qui coordonne les fichiers du plugin.

Exemple à intégrer plus tard dans les scripts de `package.json` :

```json
"preversion": "node -e \"console.error('Utilisez yarn v ou yarn update-version.'); process.exit(1)\""
```

Avant application, tester dans un dossier temporaire avec Yarn 1 : refus avant modification du fichier, absence de commit/tag, et absence d'appel à ce hook par nos commandes personnalisées. Ne pas exécuter une vraie montée de version dans le dépôt pour ce test. C'est un garde-fou contre une erreur, pas une protection impossible à contourner.

**Statut :** proposition documentée uniquement ; aucun hook ajouté actuellement.

## Session finale de maintenance : dépendances, formatage et vérifications

**Quand :** une fois le travail de fond sur le code terminé, avant de préparer la prochaine publication. Ne pas mélanger cette session aux corrections fonctionnelles en cours.

**Objectif :** actualiser les outils et bibliothèques, traiter les incompatibilités éventuelles, puis uniformiser la présentation du code. On conserve les indications de versions actuelles (`latest`, `*`, plages) selon le choix du mainteneur ; pas d'épinglage général prévu.

### Comprendre install et upgrade

Avec Yarn 1, utilisé par ce projet :

- `yarn install` installe les dépendances prévues par `package.json`, en réutilisant les versions de `yarn.lock` lorsqu'elles conviennent. C'est utile pour retrouver un environnement reproductible, mais ce n'est pas une actualisation systématique.
- `yarn upgrade` recherche les versions autorisées par les indications de `package.json`, puis actualise le lockfile. Avec `*` ou `latest`, cela permet de récupérer les versions les plus récentes disponibles.
- `yarn upgrade obsidian` ne cible que les définitions de l'API Obsidian ; cela ne met pas à jour l'application Obsidian.
- `yarn upgrade --latest` peut dépasser les plages déclarées et modifier `package.json` : ce n'est pas la commande retenue par défaut pour cette session.

Injecter une configuration récente puis lancer `install` ne suffit donc pas nécessairement à actualiser les versions déjà verrouillées. Le lockfile n'a pas de numéro de version croissant : il enregistre les versions précises des paquets retenus.

Une mise à jour peut révéler des API dépréciées ou des incompatibilités, mais ne garantit pas leur disparition à l'avenir ; elle peut aussi en introduire. Faire d'abord les corrections avec les versions connues permet de distinguer un problème du plugin d'un changement d'outil. Aucun upgrade n'était nécessaire pour justifier les corrections déjà effectuées.

### 1. Établir le point de départ

- Partir d'un état propre et sauvegardé dans Git.
- Exécuter `yarn build`, `yarn lint` et chaque suite `test:*` de `package.json` pour disposer d'un résultat de référence. `yarn test:*` n'est pas une commande générique garantissant l'exécution de toutes les suites.
- Vérifier les versions de Node/Yarn utilisées localement et en CI.

### 2. Actualiser les dépendances

1. Lancer `yarn upgrade`, sans supprimer arbitrairement le lockfile.
2. Examiner les changements de `package.json` et `yarn.lock`, les avertissements et les notes de version pertinentes, surtout pour les mises à jour majeures.
3. Relancer la compilation, ESLint et toutes les suites de tests.
4. Corriger les incompatibilités observées, sans désactiver des contrôles simplement pour obtenir un résultat vert. Si une mise à jour exige un chantier trop large, l'isoler ou la reporter explicitement.
5. Pour une nouvelle API Obsidian utilisée dans le code, vérifier sa compatibilité avec `minAppVersion` : des types plus récents ne rendent pas cette API disponible sur les anciennes applications.
6. Faire un **commit consacré aux dépendances et aux adaptations nécessaires**, puis le pousser.

### 3. Formater globalement

1. Lancer `yarn prettier:fix` : le script actuel formate les fichiers TypeScript et JSON visés dans le dépôt, pas uniquement le fichier ouvert.
2. Vérifier avec `yarn prettier`, puis compilation, ESLint et toutes les suites de tests. Certains tests extraient du code source : adapter seulement leur dépendance à la forme si nécessaire, sans affaiblir les comportements vérifiés.
3. Examiner le diff et faire un **commit séparé consacré au formatage**, sans corrections métier mélangées, puis le pousser.

Aucun ajout du formatage Markdown ou CSS au périmètre n'est décidé ici.

### 4. Ajouter le contrôle Prettier en CI

Après le formatage global, ajouter `yarn prettier` au workflow GitHub Actions, dans un changement distinct. Cette commande vérifie le formatage sans modifier les fichiers et bloque le contrôle si le style n'est pas respecté.

Utiliser la même version de Prettier et la même configuration en local et en CI ; conserver le lockfile et l'installation verrouillée. Vérifier les tâches de l'éditeur si elles utilisent leur propre formateur.

**Pourquoi cet ordre ?** Activer le contrôle avant d'uniformiser les fichiers pourrait bloquer les PR pour du formatage ancien sans rapport avec leurs changements. Une fois le dépôt formaté, le contrôle empêche simplement les écarts de revenir. Aucun problème concret d'incompatibilité entre formatage local et CI n'a été constaté.

### 5. Valider dans Obsidian avant publication

- Vérifier les fonctions principales dans Obsidian : ouverture des fenêtres, activation/désactivation, délais, groupes, notes et parcours d'installation/mise à jour avec des plugins de test.
- Distinguer les résultats automatisés des essais réels ; noter les limites Windows/mobile et du démarrage à froid.
- Vérifier la CI et consigner les versions et validations finales. Préparer ensuite la publication selon le processus habituel, sans fusion ni release automatique implicite.

**Pour l'instant :** planifier uniquement. Aucun upgrade, formatage global ou nouveau contrôle CI n'est lancé par la rédaction de ce document.

## Export : transmission éventuelle du délai de démarrage vers l'autre coffre

**Statut :** proposition documentée uniquement ; rien n'est implémenté, aucune décision n'est prise.

### Constat

L'import depuis un autre coffre reprend désormais le délai au démarrage du plugin source lorsque le toggle **Sync enabled state** est activé : `readVaultDelayedPluginIds` (`src/vault_export.ts`) lit le `data.json` QPS source et retourne `Map<id, délai en secondes>` ; après la copie et le re-cloisonnement (`installedUpdate()`), l'import écrit `delayed`/`time` sur les entrées locales et sauvegarde.

L'export, lui, ne transmet pas ce délai vers le coffre cible : c'est une réduction volontaire de l'information.

### Pourquoi l'export ne peut pas faire la même chose aussi simplement

- À l'import, QPS écrit dans **son propre** `data.json`, via son mécanisme interne (`saveSettings()`), avec types et normalisation — le délai y est donc installable sans risque.
- À l'export, le délai devrait atterrir dans `plugins/quick-plugin-switcher/data.json` **du coffre cible** — un fichier qui appartient à une autre instance de QPS, potentiellement en cours d'exécution (d'où le bandeau d'avertissement « coffre cible ouvert »). QPS de l'autre côté peut écraser ce qu'on y écrit à son prochain `saveSettings()`.
- Le flux d'export ne touche aujourd'hui que `community-plugins.json` du coffre cible : un tableau plat d'ids, fusionné atomiquement (fichier temporaire + renommage), uniquement pour l'état activé/désactivé — et les plugins retardés ou ciblés Desktop/Mobile en sont exclus, QPS les gérant.

### Ce qu'il faudrait pour le transmettre (si décidé un jour)

1. Lire le `data.json` du coffre cible (tolérer absent/illisible) ;
2. parcourir les plugins exportés qui ont un `delayed`/`time` côté source ;
3. fusionner `installed[id].delayed`/`time` dans le `data.json` cible **en préservant tous les autres champs** ; décider explicitement du cas d'une entrée `installed[id]` absente (créer un complément complet vs. ignorer) ;
4. écriture atomique (tmp + rename), comme pour `community-plugins.json` ;
5. décider du comportement si le coffre cible est ouvert (avertir et écrire malgré tout ? refuser ? l'écriture peut être écrasée par l'instance QPS cible) — deux options à trancher (voir ci-dessous) ;
6. décider quoi faire si QPS est absent du coffre cible ;
7. vérifier que la normalisation au chargement de QPS côté cible préserve bien `delayed`/`time` ;
8. traiter de la même façon le mode *Export only QPS* si cela a un sens.

### Si le coffre cible est ouvert : deux options à trancher

- **Option A — exiger la fermeture du coffre cible avant de continuer.** Si le vault cible est détecté ouvert, interrompre l'export (au minimum la partie « délai », au pire l'export entier) et prévenir l'utilisateur de le fermer puis relancer. Avantage : aucune écriture QPS tant qu'une autre instance tourne, zéro risque d'écrasement. Inconvénient : bloque l'utilisateur même s'il veut juste les plugins.
- **Option B — prévenir, mais ne pas transmettre les délais.** Continuer l'export normal (copie des dossiers + `community-plugins.json`), et simplement ne pas écrire les `delayed`/`time` côté cible ; l'utilisateur voit une notice « coffre cible ouvert, délais de démarrage non transmis ». Avantage : l'export garde son comportement actuel et l'information perdue est explicite. Inconvénient : résultat silencieusement (mais clairement annoncé) sans délais.

Constat sur la détection actuelle : `isKnownVaultOpen()` (`src/vault_chooser.ts`) s'appuie sur le registre `obsidian.json` d'Obsidian (`open: true`) — c'est une estimation *best-effort* qui ne vaut que pour les vaults connus d'Obsidian ; un dossier **parcouru manuellement** ne peut pas être détecté ouvert. L'export actuel ne refuse jamais : il affiche le bandeau « ⚠ Target vault is open… » et ajoute « Restart the target vault. » à la notice finale. Si l'Option A est retenue, décider aussi de ce que faire pour un cible parcourue à la main (ex. exiger une confirmation explicite « je confirme que le coffre cible est fermé »).

`readVaultDelayedPluginIds()` existe déjà côté source ; tout le reste est à concevoir. Ce chantier n'est pas commencé et n'est pas planifié.
