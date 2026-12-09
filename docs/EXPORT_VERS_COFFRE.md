# Export de plugins vers un autre coffre (Desktop uniquement)

Fiche de référence pour **Export plugins to another Vault** / **Export only QPS to another Vault** (`src/vault_export.ts`) et le parcours symétrique **Import plugins from another Vault** (`src/community_sync.ts`), accessibles depuis **`⋮` → Import / export plugins** *(masqué sur mobile)*.

![Sous-menu Import / export plugins](../img/import_export_menu.png)

## Principes retenus

- **Copie complète du dossier de chaque plugin coché** (sous-dossiers, assets de plugins ZIP, fichiers HTML/CSS/JS/JSON internes). Les données sont choisies **plugin par plugin** : chaque ligne porte une case **Data** qui inclut `data.json` (racine du plugin). Décochée, tous les autres fichiers/sous-dossiers restent copiés mais `data.json` est ignoré (et un `data.json` déjà présent dans le coffre cible est conservé). La case est cochée d’avance quand le coffre source a un `data.json`, désactivée avec une infobulle sinon, et grisée (mais mémorisée) tant que la ligne n’est pas sélectionnée ; cliquer dessus ne coche pas la ligne elle-même.
- **Seules exclusions automatiques :**
  - `.git` (partout dans le dossier du plugin) ;
  - `community-catalog.json` et `data-before-repair-*.json` à la racine de QPS (cache recréé automatiquement et sauvegardes temporaires) ;
  - liens symboliques ignorés par sécurité.
- **État activé / désactivé (activé par défaut) :** un **toggle en haut de la fenêtre** (*Sync enabled state*, activé par défaut) synchronise l’état **enregistré** de chaque plugin exporté dans `community-plugins.json` (écriture atomique, sans toucher aux autres plugins déjà présents dans le coffre cible ; les plugins différés ou ciblés Desktop/Mobile restent hors `community-plugins.json` seulement si QPS est présent **et activé** dans la cible — `qpsRulesWillBeInTarget` —, puisque ces règles n’ont de sens que si QPS gère réellement le démarrage là-bas). Si désactivé, `community-plugins.json` n’est pas modifié.
- **Badge d’origine :** `Official` ou `Unofficial` affiché sur chaque ligne lorsque le catalogue communautaire est disponible *(masqué si hors ligne sans cache)*.
- **Copie sûre (`copyPluginDirectoryAtomic`) :** copie dans un dossier temporaire voisin, sauvegarde de l’ancien dossier si présent, renommage atomique et restauration en cas d’erreur disque.

## Parcours utilisateur

1. Choix du coffre cible via `obsidian.json` (`chooseKnownVault`, avec repère `(open)` si `"open": true`) ou navigateur de dossier (coffre courant refusé via `realpathSync`). Le dossier de configuration (`.obsidian`) est détecté automatiquement : s’il n’y en a qu’un, **aucune fenêtre d’explorateur supplémentaire** ne s’ouvre ; s’il y en a plusieurs (ex. `.obsidian` + `.obsidian-mobile`), un sélecteur Obsidian propose lequel choisir ; l’explorateur n’est ouvert qu’en repli si aucun dossier de config n’est trouvé.
2. **Export only QPS** est un raccourci : une seule boîte de dialogue, puis la copie, **sans jamais ouvrir la liste de plugins**. Elle s’affiche dans tous les cas — si QPS existe déjà, elle affiche les deux versions cible → source (`9.4.0 → 9.5.0`), dit simplement `same version` quand elles sont identiques, avertit explicitement d’un downgrade (`9.6.0 > 9.5.0`) ; sinon elle annonce l’installation avec la version exportée. L’avertissement « coffre cible ouvert » occupe son propre paragraphe. Sous ce texte, une case **Plugin data (groups, notes folder, startup rules)** est cochée d’avance : la décocher installe ou met à jour QPS **sans** toucher aux réglages présents dans la cible. Si le dossier source de QPS n’a pas de `data.json`, la case reste affichée mais grisée : rien n’est copié. Deux boutons (`Overwrite`/`Export` et `Cancel`) ; `Cancel` n’écrit rien. C’est l’équivalent d’une exportation où QPS seule serait cochée, avec sa case *Data*.
3. Ouverture de **`ExportToVaultModal`** (suivie par `trackModal` / `untrackModal`) :
   - bandeau d’avertissement affiché uniquement si le coffre cible est ouvert (`"open": true` dans `obsidian.json`) ;
   - toggle **Sync enabled state** (activé par défaut) et case **Data** par plugin (voir *Principes retenus*) ;
   - case maîtresse **Select all** + compteur de sélection, et case maîtresse **Data for all** (cochée / indéterminée / décochée selon les lignes, désactivée pendant l’export, sans effet sur les plugins sans `data.json`) ;
   - **QPS épinglé tout en haut**, suivi d’un séparateur, puis les autres plugins triés par nom ;
   - pré-cochage : **aucun plugin n’est coché d’avance**, sauf QPS elle-même quand elle n’existe pas encore dans la cible ; la modale d’import suit la même règle (rien de coché) ;
   - badges `Official` / `Unofficial` et version (`semver`) : `New`, `Installed (vX)`, `Installed · Update vA → vB`, `⚠ Target is newer (vB > vA)` ;
   - compteur et bouton résument la sélection effective : `Export (N, data for M)`.

![Fenêtre Export plugins to another vault](../img/export_vault_modal.png)

4. Au clic sur **Export**, si au moins un plugin coché existe déjà dans la cible, confirmation destructive listant les écrasements, la présence éventuelle de QPS et les éventuels downgrades, et le sort des `data.json` de la cible (nombre remplacé vs conservé ; QPS signalé séparément s’il perd ses réglages).
5. Notice finale concise (`Exported X plugin(s) to "Y".`, + `Restart the target vault.` uniquement si le coffre cible est ouvert).

## Import symétrique (`src/community_sync.ts`)

**Import plugins from another Vault** réutilise les mêmes helpers (auto-détection `.obsidian`, copie atomique, badges `Official` / `Unofficial`, toggle **Sync enabled state**) et la **même case Data par plugin**, et ajoute :

- la colonne **Source** (`●` vert = activé dans le coffre source, `○` gris = désactivé), incluant les plugins différés ou ciblés Desktop/Mobile lus dans le `data.json` de QPS du coffre source ;
- un switch **Enable** individuel par ligne (modifiable indépendamment du toggle global) ;
- le toggle **Sync enabled state** pré-remplit les switches : activé = reprend l’état d’activation du coffre **source** (et son **délai au démarrage**, s’il y en a un — la valeur `time` du `data.json` QPS source) ; désactivé = conserve l’état du coffre **local** (local activé ⇒ activé, local désactivé ⇒ désactivé, nouveaux plugins importés désactivés, aucun délai importé) ;
- le rechargement à chaud des manifests (`loadManifests()`) et une notice avec l’icône fusée (`rocket`) pour lancer la recherche de mises à jour, qui rappelle aussi de redémarrer Obsidian si un plugin importé n’apparaît pas.

La case **Data** est strictement la même qu’à l’export : une par ligne, cochée d’avance si le dossier source contient un `data.json`, désactivée et infobulle sinon, grisée mais mémorisée hors sélection, et elle ne coche jamais la ligne. Le message de confirmation compte les `data.json` locaux remplacés et ceux conservés. QPS n’est pas proposé à l’import.

![Fenêtre Import plugins from another vault](../img/import_vault_modal.png)
