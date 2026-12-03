# Contrôle des réglages QPS (A12) — fonctionnement et retrait

Cette fiche décrit le contrôle structurel ajouté lors de la PR #37, puis l'optimisation locale supprimant la double sérialisation JSON. Elle sert de carte du code pour une modification ou un retrait ultérieur. Les noms de fonctions sont les repères fiables ; les numéros de ligne peuvent changer.

## À quoi ça sert

Éviter qu'un `data.json` ancien ou structurellement incorrect bloque QPS : par exemple `installed: null`, une entrée sans informations de groupe, un délai négatif ou une valeur de filtre inconnue.

Ce n'est **pas** une migration certifiée de toutes les anciennes versions, ni une réparation de JSON syntaxiquement illisible. `loadData()` doit déjà avoir réussi à lire les données. Ce mécanisme ne modifie ni les notes Markdown ni les fichiers des autres plugins.

## Carte des fichiers

| Fichier | Éléments concernés |
| --- | --- |
| [`src/settings_normalization.ts`](../src/settings_normalization.ts) | Ensemble du nouveau normaliseur A12 : `normalizeSettingsData`, `sameSettingValue`, et les helpers `object`, `bool`, `delay`, `count`, `indices`. |
| [`src/main.ts`](../src/main.ts) | Import du normaliseur ; début de `loadSettings()` : appel, sauvegarde conditionnelle de l'original, récupération de `normalized.data`. |
| [`src/types/variables.ts`](../src/types/variables.ts) | `DEFAULT_SETTINGS`, `Filters`, `CommFilters`, `SortBy`, `TargetPlatform`. Sources de valeurs par défaut et de valeurs autorisées ; ne pas supprimer ces constantes pour retirer A12. |
| [`scripts/test-settings.ts`](../scripts/test-settings.ts) | Tests du normaliseur et de la vraie méthode `loadSettings()` extraite des sources avec dépendances simulées. |
| [`package.json`](../package.json) | Commande `test:settings`. |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) | Étape « Test - settings normalization and backup ». |

## Quand cela s'exécute

Dans `main.ts`, `onload()` attend `loadSettings()` avant d'enregistrer la suite de l'initialisation via `app.workspace.onLayoutReady()`.

`onExternalSettingsChange()` appelle également `loadSettings()` : le contrôle n'est donc pas limité au premier démarrage. Cela ne réconcilie pas entièrement les commandes et minuteurs déjà actifs après une modification externe ; ce sujet est différé.

Ordre dans `loadSettings()` :

1. `loadData()` lit les données QPS.
2. `normalizeSettingsData(raw)` construit la version normalisée en mémoire et indique s'il existe une différence.
3. Si `repaired` vaut `true`, copie du texte original de `data.json` dans un fichier de sauvegarde.
4. Fusion des données normalisées avec `DEFAULT_SETTINGS`.
5. Traitements distincts préexistants : historique des dépôts, catalogue communautaire, filtres et nombre de groupes.

Il n'y a ni réseau ni module Node dans le normaliseur ou dans cette copie : la lecture/écriture utilise l'adaptateur Obsidian.

## Bloc exact ajouté au début de `loadSettings()`

L'import concerné, en tête de `src/main.ts` :

```ts
import { normalizeSettingsData } from './settings_normalization.ts';
```

Le bloc qui appelle A12 et sauvegarde l'original :

```ts
const raw: unknown = await this.loadData();
const normalized = normalizeSettingsData(raw);
if (normalized.repaired) {
    // Abort loading if backup fails: never let startup overwrite the only copy.
    const dir = this.manifest.dir;
    if (!dir) throw new Error('Cannot back up invalid QPS settings: plugin directory unavailable');
    const source = normalizePath(`${dir}/data.json`);
    const backup = normalizePath(`${dir}/data-before-repair-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    await this.app.vault.adapter.write(backup, await this.app.vault.adapter.read(source));
    console.warn(`Quick Plugin Switcher repaired invalid settings; original saved to ${backup}`);
}
const saved = normalized.data;
```

La copie est attendue avant que les nouveaux réglages deviennent `this.settings`. Si elle échoue, `loadSettings()` lève une erreur : au démarrage, QPS n'achève pas son chargement plutôt que de continuer avec une réparation non sauvegardée. Lors d'un rechargement externe, l'affectation des nouveaux réglages n'est pas atteinte.

La copie conserve le texte relu sur disque, avec son formatage. Ce n'est pas un verrou ni une opération atomique avec `loadData()` : une modification concurrente peut survenir entre les lectures.

Le normaliseur ne sauvegarde pas immédiatement les réglages réparés dans `data.json`. Les sauvegardes ordinaires suivantes passent par `saveSettings()` et le gestionnaire de catalogue. Si la réparation n'a pas encore été enregistrée, un nouveau chargement peut créer une autre copie. Aucune rotation automatique des sauvegardes n'est implémentée.

## Ce que normalise `normalizeSettingsData()`

Fonction pure : elle ne modifie pas l'objet reçu et n'effectue aucune entrée/sortie. Les champs inconnus sont conservés par copie. Les champs racine absents sont généralement laissés absents pour que la fusion avec les valeurs par défaut les complète ensuite.

| Donnée | Traitement |
| --- | --- |
| Valeurs booléennes et chaînes racine définies dans `DEFAULT_SETTINGS` | Type strict ; sinon valeur par défaut. La chaîne `"false"` n'est pas convertie en booléen. |
| `numberOfGroups`, `numberOfGroupsComm` | Entier borné entre 1 et 6 ; sinon 4. |
| `lastFetchExe`, `catalogFormatVersion` | Nombre fini positif ou nul ; sinon 0. |
| `filters`, `filtersComm`, `sortBy` | Valeur connue ; sinon filtre global ou tri Downloads. |
| `selectedGroup`, `selectedGroupComm` | `SelectGroup` ou `Group1` à `Group6` ; sinon `SelectGroup`. Ne vérifie pas ici si le groupe est vide. |
| `wasEnabled`, `plugins` | Tableaux de chaînes non vides, sans doublons. |
| `unofficialPluginRepos`, `unofficialPluginZipMode` | Objets dont les valeurs sont respectivement des chaînes ou des booléens. Valeurs invalides retirées. |
| `groups`, `groupsComm` | Objets ; entrées complétées avec nom et visibilité. Pour les groupes installés : délai, temps et indicateur d'application également normalisés. |
| `installed` | Objet ; chaque entrée retrouve un ID issu de sa clé, un nom de secours, des booléens, un délai et `groupInfo`. Les entrées nulles sont complétées, pas supprimées. |
| `installed[*].groupInfo.groupIndices` | Indices entiers de 1 à 6, sans doublons. |
| `installed[*].target` | Si présent mais invalide : `TargetPlatform.Both`. |
| `commandified`, `toUpdate`, `isDesktopOnly` | Si présents dans une entrée installée : booléens stricts. |

Ce n'est pas une validation exhaustive de `PluginManifest`. Les métadonnées installées sont aussi réconciliées ailleurs avec les manifests réels d'Obsidian.

### Détection des différences et coût

À l'origine, la fin de la fonction contenait :

```ts
JSON.stringify(source) !== JSON.stringify(data)
```

Cela sérialisait tout l'objet deux fois, catalogue inclus, et était sensible à l'ordre des propriétés. Cette expression a été supprimée dans l'optimisation suivant les mesures utilisateur de démarrage à froid.

La fin actuelle est :

```ts
return { data: data as Partial<QPSSettings>, repaired: !sameSettingValue(raw, data) };
```

`sameSettingValue()` compare structurellement les objets et tableaux, indépendamment de l'ordre des clés d'objet. Sa première ligne est :

```ts
if (Object.is(before, after)) return true;
```

Les branches inchangées et partagées par référence (notamment `commPlugins`) sont donc ignorées, sans sérialisation ni parcours de leur contenu. Les branches reconstruites par le normaliseur sont encore parcourues pour les comparer : **ce n'est pas un simple drapeau posé pendant chaque réparation**, ni une suppression totale du coût de comparaison.

Le normaliseur fait toujours une copie superficielle racine et reconstruit certaines collections. La sauvegarde sur disque reste uniquement conditionnelle à `repaired`. Aucun gain chiffré sur les 800 ms à froid n'est établi par ces tests ; les mesurer dans Obsidian reste nécessaire.

## Autres contrôles à ne pas confondre avec A12

Ces éléments de `loadSettings()` restent indépendants du nouveau normaliseur :

```ts
this.settings.repositoryHistory = normalizeRepositoryHistory(this.settings.repositoryHistory);
this.catalog.applyLoadedSettings(saved, this.settings);
```

- `normalizeRepositoryHistory()` est dans `src/repository_history.ts` : nettoyage de l'historique des dépôts.
- `CommunityCatalogManager.applyLoadedSettings()` et `normalizeLoadedCommPlugins()` sont dans `src/catalog.ts` : données communautaires et intégration du cache/migration. Ne pas les supprimer pour désactiver seulement A12.

Les contrôles de filtres, tri et compteurs présents après l'intégration du catalogue sont également distincts :

```ts
if (!(Object.values(Filters) as string[]).includes(this.settings.filters)) {
    this.settings.filters = Filters.all;
}
if (!(Object.values(CommFilters) as string[]).includes(this.settings.filtersComm)) {
    this.settings.filtersComm = CommFilters.all;
}
if (!Object.hasOwn(SortBy, this.settings.sortBy)) {
    this.settings.sortBy = 'Downloads';
}

this.settings.numberOfGroups = this.normalizeGroupCount(this.settings.numberOfGroups);
this.settings.numberOfGroupsComm = this.normalizeGroupCount(this.settings.numberOfGroupsComm);
```

Méthode correspondante dans `main.ts` :

```ts
private normalizeGroupCount(value: number): number {
    return Number.isInteger(value)
        ? Math.min(6, Math.max(1, value))
        : DEFAULT_SETTINGS.numberOfGroups;
}
```

Ces contrôles recoupent partiellement A12 mais sont à conserver pour un retrait ciblé. La fusion de `DEFAULT_SETTINGS` et les collections vides de `loadSettings()` sont aussi indispensables au chargement normal.

## Retirer uniquement A12 : procédure ciblée

Faire d'abord une copie manuelle de `data.json` et conserver les sauvegardes existantes. Un retrait ne restaure pas les anciennes valeurs déjà remplacées dans des sauvegardes ordinaires.

1. Dans `src/main.ts`, supprimer uniquement l'import de `normalizeSettingsData`.
2. Dans `loadSettings()`, remplacer le bloc reproduit plus haut (de `const raw` jusqu'à `const saved = normalized.data;`) par :

   ```ts
   const saved = (await this.loadData()) as Partial<QPSSettings> | null;
   ```

   Attention : ce cast n'effectue aucune validation à l'exécution. C'est le retour volontaire à un chargement non protégé par A12.
3. Conserver la fusion qui suit, les normalisations historiques, `catalog.applyLoadedSettings`, `onExternalSettingsChange()` et `saveSettings()`.
4. Supprimer `src/settings_normalization.ts` s'il n'a plus d'appelant. Chercher `normalizeSettingsData` et `sameSettingValue` avant suppression.
5. Adapter ou retirer `scripts/test-settings.ts` : il importe ce module et vérifie explicitement les réparations et la sauvegarde. Si retiré, supprimer aussi le script `test:settings` de `package.json` et son étape dans `.github/workflows/ci.yml`.
6. Actualiser cette fiche et les mentions A12 dans `docs/TESTS.md` et `docs/AUDIT_PLUGIN_2026-12-02.md` ; ne pas présenter comme actives les protections retirées.
7. Exécuter build, lint et tests de catalogue/démarrage/plateformes, puis essayer un démarrage Obsidian avec des réglages valides.

**Conséquence du retrait :** une structure comme `installed: null` ou une entrée sans `groupInfo.groupIndices` peut de nouveau provoquer une erreur. Retirer la sauvegarde seule n'allège pas la normalisation et supprime une protection contre la perte des valeurs d'origine : ce n'est pas l'option conseillée.

Pour un essai temporaire de performance, appliquer seulement les étapes 1–2, sans supprimer les fichiers et tests ; les tests spécifiques de réparation ne doivent alors pas être attendus au vert. Revenir au code normal après mesure. Ne pas masquer leur échec dans la CI.

## Tests et repères de recherche

```sh
rg -n 'normalizeSettingsData|sameSettingValue|data-before-repair' src scripts
rg -n 'loadSettings|onExternalSettingsChange|normalizeGroupCount' src/main.ts
rg -n 'test:settings' package.json .github/workflows/ci.yml
yarn build
yarn lint
yarn test:settings
yarn test:catalog
yarn test:startup
yarn test:platform
```

`test:settings` couvre notamment : immutabilité, valeurs invalides, préservation des champs inconnus, idempotence, copie exacte avant application, abandon si la copie échoue, absence de parcours/sérialisation d'un catalogue inchangé et absence de fausse réparation due à l'ordre des propriétés.
