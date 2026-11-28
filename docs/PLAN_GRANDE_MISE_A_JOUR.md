# Plan de grande mise à jour (v9) — Quick Plugin Switcher

> Objectif : reconstruire progressivement Quick Plugin Switcher pour qu'il reste rapide et maintenable avec un catalogue de plus de 9 000 plugins, sans sacrifier les fonctions qui font sa valeur aujourd'hui.
>
> Ce plan est conçu pour un développement individuel : peu de dépendances, étapes petites, retours possibles et tests concrets sur Obsidian desktop et mobile.

## Décision recommandée

**Conserver TypeScript pur et l'API Obsidian. Ne pas introduire React, Svelte ou un autre framework au début.**

Obsidian construit officiellement les plugins avec TypeScript. L'interface peut être créée avec les composants et éléments HTML d'Obsidian ; un framework est possible, mais ce n'est pas une obligation. React est documenté officiellement, mais il implique une seconde manière de construire l'interface, un cycle de rendu à maîtriser et un bundle plus lourd. [Documentation Obsidian : plugins TypeScript](https://docs.obsidian.md/), [React dans un plugin](https://docs.obsidian.md/Plugins/Getting%20started/Use%20React%20in%20your%20plugin).

Un framework ne rendra pas automatiquement 9 000 cartes plus vite. Le problème actuel est principalement :

- trop de données téléchargées et transformées au mauvais moment ;
- trop de DOM créé et recréé ;
- une logique métier, des appels Obsidian et du rendu mélangés dans les mêmes fichiers ;
- peu de frontières pour tester les changements sans ouvrir Obsidian.

La stratégie conseillée est donc : **TypeScript strict + architecture par modules + liste virtualisée + cache local + tests**. Les outils de l'API Obsidian restent la base : `Plugin.loadData()` / `saveData()`, `requestUrl()`, `Vault`, `Modal`, `Setting` et les variables CSS natives. Obsidian recommande `requestUrl()` pour le réseau, les API Vault plutôt que l'adapter lorsque possible, et les variables CSS pour des interfaces compatibles avec les thèmes. [Checklist officielle](https://docs.obsidian.md/oo/plugin), [style avec les variables CSS](https://docs.obsidian.md/Reference/CSS%20variables/About%20styling).

Un framework pourra être réévalué plus tard, uniquement si l'interface devient réellement un produit complexe à base de nombreux composants réactifs. Ce sera alors une décision d'ergonomie de développement, pas une réponse au problème des 9 000 plugins.

## Ce qu'il ne faut pas faire

Ne pas renommer immédiatement `src` en `src-save`, puis recommencer un nouveau `src` sur la branche principale.

Cela donnerait deux bases de code concurrentes, multiplierait les imports et les réglages de build à maintenir, et rendrait les comparaisons difficiles. Git est déjà la sauvegarde fiable du code : un tag et une branche permettent de retrouver exactement la version actuelle sans la laisser en double dans le bundle.

Éviter aussi une réécriture intégrale livrée d'un seul coup. Les fonctions importantes — délais au démarrage, cibles mobile/desktop, notes, import entre coffres, commandes générées — comportent de nombreuses règles implicites. Les réécrire toutes avant de les tester rendrait le diagnostic des régressions beaucoup trop coûteux.

## Stratégie de dépôt et de transition

### 1. Figer une base de référence

Avant la première modification de fond :

1. Créer un tag, par exemple `v8.2.0-pre-v9`.
2. Créer une branche de travail, par exemple `refactor/v9`.
3. Garder `main` sur la version publiable actuelle jusqu'à ce que la v9 soit validée.
4. Conserver les documents d'état des lieux et noter les scénarios utilisateurs de référence.

Le tag est la « sauvegarde » du code ; il vaut mieux qu'un dossier `src-save`, car il garde aussi le build, les dépendances et l'historique correspondant.

### 2. Choisir entre migration progressive et laboratoire v2

Deux démarches sont possibles, mais une seule doit être active à la fois.

| Démarche | Quand l'employer | Recommandation |
| --- | --- | --- |
| Migration progressive dans `src/` | Quand on veut conserver les fonctions et les remplacer une à une. | **Choix recommandé.** Elle limite le code dupliqué et livre des améliorations au fil de l'eau. |
| Laboratoire dans `src-next/` sur `refactor/v9` | Quand on veut tester une nouvelle liste communautaire sans toucher à l'interface courante. | Utile seulement pour le premier prototype de liste virtualisée. Le build doit alors choisir explicitement une seule entrée (`src/main.ts` ou `src-next/main.ts`). |

Si `src-next/` est utilisé, il doit être temporaire, sur la branche de refonte, et ne doit jamais devenir un second produit maintenu durablement. Dès que le prototype a prouvé son intérêt, sa structure est intégrée dans `src/` par une série de commits lisibles.

### 3. Séparer les commits par intention

Chaque commit doit faire une seule chose :

- correction de compilation ;
- extraction d'un type ;
- ajout d'un test ;
- extraction d'un service sans changement de comportement ;
- remplacement d'une vue par la nouvelle ;
- ajout d'une fonction visible.

Un commit qui modifie à la fois l'architecture, le style et le comportement est difficile à relire et presque impossible à annuler proprement.

## Architecture cible

L'objectif n'est pas de créer une « usine à gaz ». Il s'agit de donner à chaque partie une responsabilité simple et testable.

```text
src/
  main.ts                         # point de composition : instancie les services et enregistre Obsidian
  domain/
    models.ts                     # types exportés : PluginState, groupes, délais, plateformes
    settings.ts                   # schéma, valeurs par défaut et migrations de données
    selectors.ts                  # filtre, tri, recherche : fonctions pures et testables
  application/
    installed-plugins-service.ts  # activer, désactiver, délai, cible, commande, mise à jour
    community-catalog-service.ts  # cache, rafraîchissement, index et requêtes catalogue
    groups-service.ts             # règles communes des groupes
    notes-service.ts              # lecture / écriture atomique des notes
  infrastructure/
    obsidian-plugin-gateway.ts    # seul endroit qui appelle app.plugins.*
    community-catalog-client.ts   # requestUrl, erreurs réseau, cache HTTP si possible
    settings-repository.ts        # loadData, saveData, sauvegarde et migrations
    platform-capabilities.ts      # desktop/mobile et accès Node/Electron isolés
  ui/
    installed/                    # fenêtre, lignes, menus des plugins installés
    community/                    # fenêtre, cartes, menus et README du catalogue
    shared/                       # recherche, groupes, confirmations, composants réutilisables
    virtual-list.ts               # rendu virtualisé réutilisable
  styles/
    qps.css                       # styles par composants, fondés sur les variables Obsidian
```

Les noms exacts peuvent évoluer ; les frontières sont plus importantes que l'arborescence.

### Règles de conception

1. **La vue ne change pas les réglages directement.** Elle appelle une action du service ; le service valide, modifie l'état, sauvegarde et notifie la vue.
2. **Les fonctions de filtre, tri, recherche et calcul de groupes sont pures.** Elles reçoivent des données et renvoient des résultats, sans `this`, DOM, réseau ni API Obsidian.
3. **Un seul adaptateur connaît `app.plugins`.** Les appels non documentés ou fragiles, comme les wrappers de gestionnaire de plugins, y sont confinés.
4. **Aucun `this` implicite dans une fonction autonome.** Soit la fonction reçoit `app` ou une dépendance explicite, soit elle devient une méthode d'une classe.
5. **Les types sont importés explicitement.** Les modèles ne doivent plus dépendre d'interfaces globales invisibles au compilateur.
6. **Chaque accès Node/Electron est derrière une capacité desktop.** Le code mobile ne doit jamais importer un module Node au chargement.
7. **Le rendu ne crée que ce qui est visible.** Le catalogue ne doit jamais créer 9 000 cartes DOM.

## Données et migrations : ne rien perdre

La v9 doit être capable de relire toutes les données de la v8 : groupes, délais, cibles de plateforme, notes, commandes générées, filtres et cache communautaire.

### Schéma de réglages versionné

Ajouter un champ explicite, par exemple :

```ts
interface SettingsV9 {
  schemaVersion: 9;
  user: UserPreferences;
  installed: Record<string, InstalledPluginState>;
  community: CommunityCatalogCache;
}
```

Au chargement :

1. Lire les données brutes avec `loadData()`.
2. Détecter la version ou l'absence de version.
3. Appliquer des migrations pures, une version après l'autre.
4. Valider et réparer les champs incomplets ou impossibles.
5. Conserver une copie de sauvegarde avant la première écriture v9.
6. N'écrire les données migrées qu'après succès complet.

La validation au chargement est importante : les réglages de versions anciennes peuvent être incomplets. Obsidian recommande également de revalider les données persistées lors de l'évolution des réglages. [Guide de migration des réglages](https://docs.obsidian.md/plugins/guides/migrate-declarative-settings).

Ne pas remplacer automatiquement les données anciennes par défaut en cas d'erreur : elles doivent être préservées et un message doit expliquer comment les restaurer.

### Réglages Obsidian

Le `PluginSettingTab` actuel reste valide. L'API de réglages déclaratifs est optionnelle et nécessite Obsidian `1.13.0` ou plus. Elle n'est intéressante que si le projet décide explicitement d'augmenter `minAppVersion`; sinon, conserver le panneau actuel, mais le simplifier et le tester, est préférable. [Compatibilité des réglages déclaratifs](https://docs.obsidian.md/plugins/guides/migrate-declarative-settings).

## Traitement du catalogue de plus de 9 000 plugins

Le catalogue est le premier chantier, car il résout le problème de performance visible sans mettre en danger les fonctions les plus délicates.

### Modèle de données en mémoire

Après téléchargement, transformer une seule fois les sources distantes en enregistrements normalisés :

```text
CommunityPluginRecord
  id, name, author, description, repo
  downloads, updatedAt
  searchTextNormalisé
  état local : installé, activé, groupes, note
```

Conserver deux structures :

- `byId: Map<string, CommunityPluginRecord>` pour retrouver immédiatement un plugin ;
- des index de recherche et de tri, par exemple des tableaux d'identifiants prétriés ou des clés pré-calculées.

La recherche ne doit pas reconstruire 9 000 objets ni toucher au DOM. Elle retourne seulement une liste d'identifiants. Le rendu demande ensuite les enregistrements nécessaires.

### Cache et réseau

Le premier affichage doit utiliser le dernier cache local immédiatement, puis faire un rafraîchissement en arrière-plan seulement si le cache est périmé ou si l'utilisateur demande « Actualiser ».

Politique de départ recommandée :

| Situation | Comportement |
| --- | --- |
| Aucun cache | Télécharger, afficher un état de chargement et conserver le résultat. |
| Cache récent | Afficher sans réseau. |
| Cache ancien | Afficher immédiatement le cache, actualiser en arrière-plan et mettre à jour la liste sans perdre la recherche ni la position. |
| Bouton Actualiser | Forcer une actualisation, avec annulation de la requête précédente si une autre est déjà en cours. |
| Erreur réseau | Garder le cache, afficher la date de sa dernière mise à jour et une erreur non bloquante. |

La durée de fraîcheur doit être une constante configurable, choisie après observation. Quelques heures ou une journée sont généralement plus raisonnables qu'une requête toutes les deux minutes pour un catalogue qui change peu ; le bouton d'actualisation reste la solution pour un besoin immédiat.

Utiliser `requestUrl()` pour les appels HTTP, comme le recommande Obsidian, et conserver les détails réseau dans `community-catalog-client.ts`. [Référence `requestUrl`](https://docs.obsidian.md/Reference/TypeScript%20API/requestUrl).

### Recherche et tri

Ordre recommandé d'optimisation :

1. Pré-calculer une chaîne de recherche en minuscules et normalisée pour chaque plugin.
2. Débouncer la saisie (environ 100 à 150 ms) et ignorer le résultat d'une recherche devenue obsolète.
3. Appliquer les filtres avant le tri lorsque cela réduit le jeu de résultats.
4. Mettre en cache les résultats de tri par critère et sens quand les données n'ont pas changé.
5. Ajouter une recherche floue seulement si la recherche simple ne satisfait pas les utilisateurs.
6. Déplacer la recherche dans un Web Worker uniquement après mesure d'un blocage réel sur mobile.

Un Web Worker est une optimisation possible, pas une fondation nécessaire : 9 000 chaînes pré-normalisées sont généralement gérables si l'on ne recrée pas les cartes à chaque frappe.

### Liste virtualisée

La vue ne rend qu'une petite fenêtre de résultats visibles — par exemple les cartes présentes à l'écran plus une marge de sécurité — et des espaces avant/après conservent la hauteur totale de défilement.

```text
résultats filtrés (9 000 identifiants)
        ↓
calcul de la plage visible selon scrollTop et hauteur estimée
        ↓
30 à 80 cartes DOM seulement + marge avant/après
```

Cela apporte le gain décisif. Un composant `VirtualList<T>` maison, petit et testé, est préférable au départ à une dépendance supplémentaire. Les cartes peuvent avoir une hauteur fixe ou presque fixe ; si leur hauteur varie, on pourra mesurer les hauteurs réelles dans une seconde itération.

### Mises à jour de plugins

La recherche de mises à jour ne doit pas lancer une suite illimitée de requêtes réseau dans le thread de l'interface.

- Utiliser une file d'attente avec concurrence limitée (par exemple 2 ou 3 requêtes desktop, 1 mobile).
- Afficher une progression et permettre l'annulation.
- Mettre en cache manifest et résultat de release pendant une session.
- Comparer les versions avec SemVer, jamais par comparaison lexicographique de chaînes.
- Réserver les appels GitHub uniquement aux plugins installés et publiés.

## Interface et CSS : améliorer sans recopier l'interface interne

La ressemblance avec Obsidian est une bonne direction, mais il ne faut pas dépendre de classes internes de l'application. Construire les éléments QPS avec les API et composants publics (`Setting`, `ButtonComponent`, `Menu`, `Modal`, etc.) et des classes QPS propres, par exemple `qps-community-card`.

Pour le CSS :

- découper les styles par zone (fenêtre, barre de recherche, carte, groupe, état mobile) ;
- utiliser les variables CSS d'Obsidian telles que `--background-secondary`, `--text-muted`, les variables de modal et de bordure ;
- éviter les couleurs codées en dur sauf pour les marqueurs de groupes ;
- conserver une spécificité faible et le préfixe `qps-` ;
- vérifier le thème clair, le thème sombre et au moins un thème communautaire ;
- prévoir des zones tactiles plus généreuses sur mobile.

Les variables CSS officielles sont faites précisément pour donner une apparence native tout en restant compatible avec les thèmes. [Guide officiel de style](https://docs.obsidian.md/Reference/CSS%20variables/About%20styling).

## Mobile et desktop : une frontière explicite

Créer une petite abstraction de capacités :

```ts
interface PlatformCapabilities {
  readonly isMobile: boolean;
  readonly canOpenExternalFolder: boolean;
  readonly canChooseExternalFile: boolean;
  readonly canReadAnotherVault: boolean;
}
```

Le code UI demande une capacité ; il ne teste pas directement `window.require`, `window.electron` ou `Platform` à plusieurs dizaines d'endroits. L'implémentation desktop peut alors utiliser Electron, tandis que l'implémentation mobile répond explicitement « non disponible ».

Cette séparation est essentielle : les API Node.js et Electron ne sont pas disponibles sur mobile, et un appel — ou une dépendance qui l'appelle — peut faire planter le plugin. La documentation officielle demande de déclarer un plugin desktop-only si ces API sont nécessaires sans alternative mobile. [Développement mobile](https://docs.obsidian.md/Plugins/Getting%20started/Mobile%20development), [exigences de soumission](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins).

Pour QPS, l'objectif est de rester mobile compatible. Les importations `fs`, `path` et Electron doivent donc être isolées dans des fichiers chargés uniquement sur desktop, ou remplacées par les API Obsidian pour les fichiers du coffre.

## Réparer la base avant de déplacer l'interface

Avant toute nouvelle fonctionnalité, mener un jalon de fiabilité sans changement visuel.

| Sujet | Travail à réaliser | Critère de sortie |
| --- | --- | --- |
| Compilation | Corriger les déclarations de types globales actuellement non vues par TypeScript ; exporter/importer les types métier explicitement. | `tsc --noEmit` passe sans erreur. |
| Appels `this` | Corriger les fonctions autonomes qui utilisent `this.app` ; elles doivent recevoir `app`, `modal` ou un service. | Les notes et toutes les opérations communautaires de groupe passent les scénarios manuels. |
| Cycle de vie | Enregistrer et nettoyer tous les listeners, timers et wrappers dans `onunload()`. | Désactiver/réactiver QPS ne laisse aucun listener actif. |
| Règles métier | Centraliser activation, délai, cible de plateforme et comptage de bascules. | Une même action donne le même état depuis bouton, raccourci, menu et commande. |
| Réseau | Normaliser les erreurs, le statut de chargement et les réponses invalides. | Une panne réseau conserve un catalogue utilisable en cache. |
| Versions | Employer SemVer pour les mises à jour. | Les versions `2.10.0` et `2.9.0` sont correctement ordonnées. |

Le chargement du plugin doit rester léger ; Obsidian recommande de ne pas faire de travail coûteux ou de téléchargement dans `onload()`. [Optimiser le temps de chargement](https://docs.obsidian.md/plugins/guides/load-time).

## Tests : le filet de sécurité indispensable

L'intelligence artificielle peut accélérer l'écriture du code, mais elle ne connaît pas les comportements réels de votre coffre. Le filet de sécurité doit donc être dans le dépôt, pas dans une confiance implicite dans la génération de code.

### Tests automatisés à introduire

Commencer par les fonctions pures : elles sont les plus rentables à tester et ne demandent pas de lancer Obsidian.

- migrations des réglages v8 vers v9 ;
- ajout/retrait/masquage de groupes ;
- filtres, tris et recherche ;
- calcul de la cible mobile/desktop et du délai ;
- comparaison SemVer ;
- index et plage visible de la liste virtualisée ;
- conversion de la liste d'identifiants importée.

Ensuite, créer des faux adaptateurs Obsidian pour tester les services : `FakePluginGateway`, `FakeCatalogClient` et `InMemorySettingsRepository`.

### Coffre de test manuel

Créer un coffre séparé, versionné ou reproductible, avec :

- quelques plugins activés et désactivés ;
- un plugin desktop-only ;
- des groupes qui se chevauchent ;
- un délai individuel et un délai de groupe ;
- des notes ;
- des données de catalogue synthétiques allant jusqu'à 9 000 entrées ;
- des simulations d'erreur réseau et de manifest invalide.

Tester mobile de deux façons : l'émulation desktop (`this.app.emulateMobile(true)`) pour itérer vite, puis un appareil Android réel et, lorsque possible, iOS. Obsidian documente ces parcours de débogage mobile. [Développement mobile](https://docs.obsidian.md/Plugins/Getting%20started/Mobile%20development).

### CI minimale

La publication ne doit être possible que si ces étapes réussissent :

```text
format / lint → tsc --noEmit → tests unitaires → build production
```

Le workflow GitHub actuel construit déjà le plugin pour une release. Il faut ajouter les vérifications de types et les tests avant le build de publication, puis traiter un échec comme bloquant.

## Feuille de route de migration

### Jalon 0 — Cadrage et référence (court)

- Créer le tag et la branche v9.
- Garder l'état des lieux fonctionnel comme contrat de compatibilité.
- Écrire une liste de scénarios d'acceptation, un par fonction visible.
- Décider si v9 conserve la compatibilité avec les très anciennes versions d'Obsidian.

**Livrable :** un dépôt figé et une liste testable de ce qui ne doit pas régresser.

### Jalon 1 — Compilation, données et socle de test (priorité maximale)

- Corriger le TypeScript sans modifier l'interface.
- Remplacer les types globaux par des exports/imports explicites.
- Introduire `schemaVersion` et les migrations non destructives.
- Extraire les sélecteurs purs de groupes, filtres et tris.
- Ajouter les premiers tests et les faire exécuter par CI.

**Livrable :** une v8 fonctionnellement identique, mais compilable, testée sur les règles centrales et prête à être déplacée sans risque.

### Jalon 2 — Nouveau moteur de catalogue communautaire (premier bénéfice utilisateur)

- Créer `CommunityCatalogService` et son cache local.
- Construire l'index de recherche et les index de tri.
- Implémenter le rafraîchissement « cache d'abord, réseau ensuite ».
- Créer `VirtualList`.
- Refaire une fenêtre communautaire v2 en lecture seule : recherche, filtre, tri, cartes, statistiques, README.
- Mesurer le temps d'ouverture, de recherche et de défilement avec des données de 9 000 plugins.

**Critère de sortie :** la vue v2 reste fluide et ne crée qu'un nombre borné de cartes DOM, quelle que soit la taille du catalogue.

### Jalon 3 — Actions communautaires et notes

- Réintroduire installation, activation, désactivation et désinstallation via le gateway Obsidian.
- Réintroduire les groupes communautaires et les actions de lot, avec progression et rapport d'erreurs.
- Reconstruire les notes autour d'identifiants stables et d'écritures atomiques (`Vault.process()` lorsque nécessaire).
- Ajouter les import/export, en distinguant clairement les capacités desktop et mobile.

**Critère de sortie :** parité fonctionnelle avec la fenêtre communautaire v8, plus cache fiable et liste virtualisée.

### Jalon 4 — Plugins installés, groupes et interface

- Extraire l'inventaire des plugins installés dans un service.
- Remplacer la première modal par des composants simples et réutilisables.
- Migrer groupes, masquage, recherche, filtres, compteurs et actions de lot.
- Réorganiser le CSS par composant, uniquement avec des APIs et variables publiques d'Obsidian.

**Critère de sortie :** même capacité de gestion quotidienne, code UI sans logique métier dupliquée.

### Jalon 5 — Fonctions à risque : délais, plateformes et commandes

- Écrire les tests de règles avant la migration.
- Isoler le wrapper éventuel du gestionnaire de plugins dans `ObsidianPluginGateway`.
- Formaliser l'état voulu (activé par l'utilisateur) et l'état d'exécution (chargé maintenant, différé, bloqué par plateforme).
- Migrer la création et suppression de commandes de bascule.
- Tester démarrage, bascule depuis les réglages Obsidian, desktop, Android et changement de cible.

**Critère de sortie :** aucun chemin différent ne contourne les mêmes règles d'activation.

### Jalon 6 — Beta, migration et publication v9

- Ajouter un journal de migration visible et une sauvegarde des réglages.
- Tester la mise à niveau depuis plusieurs jeux de données v8 réels.
- Publier une bêta volontairement limitée à quelques testeurs/coffres.
- Corriger les retours, mesurer les performances et seulement ensuite publier `9.0.0`.
- Mettre à jour `versions.json` si `minAppVersion` est relevé ; ce fichier sert à servir une version compatible aux anciennes applications lorsque la version minimale change. [Gestion des versions Obsidian](https://docs.obsidian.md/Reference/Versions).

## Définition de « terminé » pour la v9

La v9 est prête lorsque tous les points suivants sont vrais :

- `lint`, `tsc`, les tests et le build passent en CI ;
- les réglages v8 sont migrés sans perte et avec sauvegarde récupérable ;
- la première ouverture du catalogue utilise le cache local immédiatement ;
- le catalogue de 9 000 entrées reste fluide lors de la recherche et du défilement ;
- le DOM reste borné à la fenêtre visible de résultats ;
- toutes les actions communautaires affichent une progression ou une erreur exploitable ;
- les différences desktop/mobile sont définies dans un seul module ;
- les délais, cibles de plateforme et commandes de bascule disposent de tests et d'essais réels ;
- une désactivation/réactivation de QPS ne laisse ni listener ni timer actif ;
- les styles sont lisibles dans les thèmes clair/sombre et ne reposent pas sur des classes internes d'Obsidian.

## Première séance de travail proposée

Ne pas commencer par créer la nouvelle fenêtre. Commencer par une séance courte et vérifiable :

1. Créer le tag `v8.2.0-pre-v9` et la branche `refactor/v9`.
2. Corriger le socle TypeScript pour obtenir un `tsc --noEmit` vert.
3. Déplacer les types métier dans un module exporté, sans changer le comportement.
4. Ajouter des tests pour les groupes et le filtre/recherche actuels.
5. Concevoir et tester `VirtualList` avec 9 000 fausses entrées, sans Obsidian ni réseau.

À ce stade, on aura une preuve technique du gain principal et une base qui permet de reconstruire sereinement le catalogue. Ensuite seulement, la migration de la fenêtre communautaire peut commencer.

## Résumé de la décision

Votre code actuel n'est pas « mauvais parce qu'il est en TypeScript pur ». Il a atteint la limite naturelle d'une première architecture qui crée et reconnecte beaucoup d'interface au fil de l'ajout des fonctions. La réponse adaptée est une refonte guidée par des tests et des données mesurées : conserver TypeScript, structurer le code, isoler Obsidian et la plateforme, virtualiser le catalogue, mettre le cache avant le réseau et migrer fonction par fonction.

La branche v9 doit devenir un chantier méthodique, pas une seconde copie permanente du plugin. Git garde l'ancien ; la nouvelle architecture gagne progressivement le droit de remplacer l'ancienne.
