# Export de plugins vers un autre coffre (Desktop uniquement)

Fiche de référence pour la fonctionnalité **Export plugins to another Vault** / **Export only QPS to another Vault** (`src/vault_export.ts`), accessible depuis **`⋮` → Import / export plugins** *(masquée sur mobile)*. Le parcours symétrique **Import plugins from another Vault** (`src/community_sync.ts`) réutilise les mêmes helpers (auto-détection `.obsidian`, copie atomique, badges `Official`/`Unofficial`, option *Copy plugin data*, toggle *Sync enabled state* + switch individuel **Enabled**).

## Principes retenus

- **Copie complète du dossier de chaque plugin coché** (sous-dossiers, assets de plugins ZIP, fichiers HTML/CSS/JS/JSON internes). Un toggle **Copy plugin data** (activé par défaut) inclut `data.json` ; désactivé, tous les autres fichiers/sous-dossiers restent copiés mais `data.json` à la racine du plugin est ignoré (et un `data.json` déjà présent dans le coffre cible est conservé).
- **Seules exclusions automatiques :**
  - `.git` (partout dans le dossier du plugin) ;
  - `community-catalog.json` et `data-before-repair-*.json` à la racine de QPS (cache recréé automatiquement et sauvegardes temporaires) ;
  - liens symboliques ignorés par sécurité.
- **État activé / désactivé (activé par défaut) :** un **toggle en haut de la fenêtre** (*Sync enabled state*, activé par défaut) synchronise l’état **enregistré** de chaque plugin exporté dans `community-plugins.json` (écriture atomique, sans toucher aux autres plugins déjà présents dans le coffre cible ; les plugins différés ou ciblés Desktop/Mobile restent hors `community-plugins.json` si QPS est exporté ou déjà présent dans la cible). Si désactivé, `community-plugins.json` n’est pas modifié.
- **Badge d’origine :** `Official` ou `Unofficial` affiché sur chaque ligne lorsque le catalogue communautaire est disponible *(masqué si hors ligne sans cache)*.
- **Copie sûre (`copyPluginDirectoryAtomic`) :** copie dans un dossier temporaire voisin, sauvegarde de l’ancien dossier si présent, renommage atomique et restauration en cas d’erreur disque.

## Parcours utilisateur

1. Choix du coffre cible via `obsidian.json` (`chooseKnownVault`, avec repère `(open)` si `"open": true`) ou navigateur de dossier (coffre courant refusé via `realpathSync`). Le dossier de configuration (`.obsidian`) est détecté automatiquement : s’il n’y en a qu’un, **aucune fenêtre d’explorateur supplémentaire** ne s’ouvre ; s’il y en a plusieurs (ex. `.obsidian` + `.obsidian-mobile`), un sélecteur Obsidian propose lequel choisir ; l’explorateur n’est ouvert qu’en repli si aucun dossier de config n’est trouvé.
2. Si le mode **Export only QPS** est lancé et que **QPS existe déjà** dans le coffre cible, une confirmation destructive signale sa version (et un éventuel downgrade) et demande si l’on veut continuer.
3. Ouverture de **`ExportToVaultModal`** (suivie par `trackModal` / `untrackModal`) :
   - bandeau d’avertissement adapté selon `"open": true` dans `obsidian.json` (fermer le coffre avant ou le redémarrer après + vérifier le mode restreint) ;
   - case maîtresse **Select all** + compteur de sélection ;
   - **QPS épinglé tout en haut**, suivi d’un séparateur, puis les autres plugins triés par nom ;
   - pré-cochage : **Export plugins** coche uniquement les plugins *absents* du coffre cible (les existants sont décochés) ; **Export only QPS** coche uniquement QPS (les autres restent cochables) ;
   - badges de version (`semver`) : `New`, `Installed (vX)`, `Installed · Update vA → vB`, `⚠ Target is newer (vB > vA)`.
4. Au clic sur **Export**, si au moins un plugin coché existe déjà dans la cible *(hors QPS seul déjà confirmé à l’ouverture)*, confirmation destructive listant les écrasements, la présence éventuelle de QPS et les éventuels downgrades.
5. Notice finale rappelant d’ouvrir/redémarrer le coffre cible, de vérifier que le **mode restreint** est désactivé et d’activer les plugins.

## Points à valider en conditions réelles (Obsidian)

- Comportement exact après désactivation du mode restreint dans un coffre neuf (chargement immédiat ou redémarrage requis).
- Cohérence du drapeau `"open": true` de `obsidian.json` sur Windows/macOS/Linux (utilisé uniquement comme avertissement souple, jamais en blocage strict).
- Export d’un plugin ZIP complexe (ex. `obsidian-code-files-modif` avec sous-dossiers `formatters`, `monaco-themes`, `vs`).
