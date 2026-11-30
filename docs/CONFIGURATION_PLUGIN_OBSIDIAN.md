# Configuration dans un plugin Obsidian

Fiche de référence généraliste sur les fichiers de configuration courants d'un projet de plugin Obsidian (TypeScript).

---

## 1. Répartition des rôles : TypeScript, ESLint, Prettier

| Outil | Fichier | Rôle |
| --- | --- | --- |
| **TypeScript** (`tsc`) | `tsconfig.json` | Vérifie la validité des **types** et la compilation (ne corrige pas le code). |
| **ESLint** | `eslint.config.mts` | Vérifie la **qualité et les bonnes pratiques** (variables inutilisées, `===`, `const`, `any`, `import type`…), avec correction auto possible (`--fix`). |
| **Prettier** | `.prettierrc` | Gère uniquement le **formatage visuel** (indentation, guillemets, points-virgules, retours à la ligne). |

> **Remarque :** ESLint ne duplique pas les options de `tsconfig.json` (comme `noImplicitThis` ou `strictNullChecks`). Celles-ci sont déjà contrôlées par `tsc` et par l'éditeur. ESLint lit `tsconfig.json` uniquement pour connaître les types du projet.

---

## 2. `.gitattributes` (règles Git)

Définit comment Git traite les fichiers (au commit / checkout), indépendamment de la configuration locale de chaque machine.

- **Syntaxe :** `<motif> <attribut1> <attribut2>`
  - `* text=auto eol=lf` : pour tous les fichiers (`*`), Git détecte automatiquement texte vs binaire (`text=auto`) et force les fins de ligne en `LF` (`eol=lf`).
  - `*.ts text eol=lf` : force explicitement le mode texte + `LF` pour tous les `.ts`.
- **Utilité sous Windows :** évite que `core.autocrlf=true` ne convertisse en `CRLF` et ne crée de faux diffs.

---

## 3. `.editorconfig` (règles éditeur)

Impose les règles de formatage de base directement à l'éditeur lors de la saisie et de la sauvegarde (quel que soit l'IDE ou l'OS) :

- `charset = utf-8` : encodage UTF-8.
- `end_of_line = lf` : fins de ligne Unix (`LF`).
- `indent_style = space` / `indent_size = 2` : indentation par 2 espaces.
- `insert_final_newline = true` : ajoute une ligne vide en fin de fichier.
- `trim_trailing_whitespace = true` : supprime les espaces/tabulations inutiles en fin de ligne.

> **Différence clé :** `.editorconfig` agit dans **l'éditeur** ; `.gitattributes` agit dans **Git**.

---

## 4. `.gitignore`

Exclut du suivi Git les fichiers générés, locaux ou sensibles :

- **Builds et dépendances :** `node_modules`, `main.js`, `main.css`, `*.map`.
- **Secrets / chemins locaux :** `.env`.
- **Caches Obsidian :** `data.json`, `community-catalog.json` (utile par sécurité même si le dépôt est hors de `.obsidian/plugins/`).
- **Outils locaux / IDE :** ex. `.kilo/`, `.vscode/*` (en gardant éventuellement `settings.json` et `tasks.json`).

> **Remarque :** Ajouter un fichier/dossier à `.gitignore` suffit s'il n'a jamais été suivi par Git. S'il était déjà commité, il faut le retirer de l'index sans le supprimer localement avec `git rm -r --cached <chemin>` (`-r` = récursif pour un dossier).

---

## 5. `.npmrc`

Configure uniquement le comportement local de la commande `npm` dans le dossier (sans rapport avec la publication sur npmjs.com).

- `engine-strict=true` : force `npm` à respecter strictement le champ `"engines"` de `package.json` (permet par exemple de bloquer `npm install` et d'imposer `yarn`).

---

## 6. `.prettierrc` et `.prettierignore`

### Options courantes (`.prettierrc`)

- `useTabs` / `tabWidth` / `printWidth` / `endOfLine` : espaces vs tabulations, largeur max de ligne, `lf` (à garder cohérent avec `.editorconfig`).
- `trailingComma` : virgules finales (`"none"` ou `"all"`).
- `semi: true` : ajoute `;` en fin d'instruction.
- `singleQuote: true` : utilise `'` au lieu de `"` en TypeScript.
- `arrowParens: "always"` : met toujours des parenthèses autour du paramètre d'une fonction fléchée (`(x) => x`).

> **Guillemets et chaînes en JS/TS :**
> - `'` et `"` sont strictement équivalents en JS/TS (il n'y a pas de convention sémantique qui réserve l'un ou l'autre, contrairement à d'autres langages). Avec `singleQuote: true` (par défaut, Prettier utilise `"`), il convertit donc vers `'` sans casser de règle (sauf en JSON où `"` reste obligatoire, ou si la chaîne contient une apostrophe).
> - Les chaînes avec interpolation `${...}` ou multi-lignes utilisent les **backticks** (`` `...` ``), que Prettier conserve.
> - Les triples guillemets (`'''` / `"""`) n'existent pas en JS/TS ; les docstrings utilisent `/** ... */` (JSDoc/TSDoc).

### Exclusions (`.prettierignore`)

Exclut du formatage les fichiers générés ou externes (`dist/`, `main.js`, `node_modules/`), et éventuellement les dossiers d'outils ou caches locaux (`.kilo/`, `data.json`, `community-catalog.json`).

> **Lien avec `package.json` :** les scripts `prettier` / `prettier:fix` ciblent souvent un motif précis (ex. `'**/*.{ts,json}'`) ; dans ce cas, `.prettierignore` sert surtout pour les `.ts`/`.json` exclus ou si `prettier .` est lancé sans filtre (ou via l'extension IDE dans `.vscode/settings.json`).

---

## 7. `eslint.config.mts` (Flat Config)

Organisation type en deux blocs :

1. **Bloc `ignores` global** (ex. `ignores: ["eslint.config.mts", "scripts/**"]`) :
   - `scripts/**` : contient des `.ts` qui seraient autrement analysés par le bloc `**/*.ts`.
   - `eslint.config.mts` : sécurité si l'IDE ou une commande tente de linter le fichier de config lui-même (souvent absent de `tsconfig.json`).
2. **Bloc de règles `files: ["**/*.ts"]`** :
   - `languageOptions` avec `@typescript-eslint/parser` et `parserOptions.project: "./tsconfig.json"`.
   - `rules` : règles de base, de style et d'assouplissement (ex. désactivation de `no-unsafe-*` si `any` est toléré en warning).

### Gestion des imports (`eslint-plugin-import`)

TypeScript vérifie déjà que les imports existent et pointent vers les bons modules. `eslint-plugin-import` (à installer dans `devDependencies` de `package.json` avec `eslint-import-resolver-typescript`) complète ce contrôle avec des règles de structure, en lisant les alias `paths` et extensions `.ts` de `tsconfig.json` :

- **`settings["import/resolver"]`** : configure `typescript: { alwaysTryTypes: true, project: "./tsconfig.json" }`.
- **Règles utiles :**
  - `import/no-duplicates` : interdit les imports en double depuis un même module.
  - `import/no-self-import` : interdit à un fichier de s'importer lui-même.
  - `import/no-cycle` : détecte les dépendances circulaires entre fichiers.
  - `import/newline-after-import` : impose une ligne vide après le bloc d'imports.
  - `import/order` : impose un ordre cohérent entre imports (`builtin`, `external`, `internal`, `parent`, `sibling`, `index`) — *incompatible avec ESLint 10 dans `eslint-plugin-import@2.32.0`*.

> **Remarque :** Mettre un fichier `.js` (comme `main.js`) dans le `ignores` d'un bloc qui ne cible que `files: ["**/*.ts"]` est redondant (d'autant que `package.json` lance souvent `eslint . --ext .ts`). Si un `.js` doit être exclu d'un `eslint .` sans `--ext .ts`, il doit aller dans le `ignores` **global**.

---

## 8. `.vscode/settings.json` (extensions IDE vs CLI)

Des réglages comme `"editor.defaultFormatter": "yzhang.markdown-all-in-one"` ou `"esbenp.prettier-vscode"` avec `"editor.formatOnSave": true` pilotent des **extensions VS Code** à la sauvegarde.

- Ils ne vont pas dans `package.json` et n'ont pas de commande terminal.
- Pour contrôler ou formater le Markdown en CLI sur tout le dépôt, il faut passer par un outil dans `package.json` (ex. étendre Prettier aux `*.md` pour le formatage, ou utiliser `markdownlint-cli` pour les règles de style).

---

## 9. Lancer les vérifications (CLI & tâches IDE)

| Action | Commande (`package.json`) | Tâche VS Code (`.vscode/tasks.json`) |
| --- | --- | --- |
| Vérifier ESLint | `yarn lint` | `Lint` |
| Corriger ESLint auto | `yarn lint:fix` | `Lint: Fix` |
| Vérifier Prettier | `yarn prettier` | `Prettier: Check` |
| Formater avec Prettier | `yarn prettier:fix` | `Prettier: Fix` |
| Typecheck + build (`tsc` + `esbuild`) | `yarn build` | `Build` |
| Tout nettoyer + compiler | — | `Cleanup: Lint + Prettier + Build` |

> **Dans VS Code / Antigravity IDE :** `Ctrl + Shift + P` → `Tasks: Run Task` (ou `Ctrl + Shift + B` pour la tâche de build par défaut).

---

## 10. Déclarer les modules ES (`import` / `export`)

Pour que tout l'outillage sache que le projet utilise les modules ES (`import` / `export`) plutôt que CommonJS (`require` / `module.exports`), l'information est répartie à trois endroits :

- **`package.json`** : `"type": "module"` (indique à Node.js et aux scripts que le projet est en ESM).
- **`eslint.config.mts`** : `languageOptions.sourceType: "module"` (indique au parseur ESLint d'accepter `import` / `export`).
- **`tsconfig.json`** : `"compilerOptions.module": "NodeNext"` (ou `"ESNext"`, indique à TypeScript comment résoudre et émettre les modules).

### `module` vs `moduleResolution` (`tsconfig.json`)

- **`module`** : définit le **format des modules** (syntaxe `import`/`export` ou `require` attendue/émise).
- **`moduleResolution`** : définit **comment TypeScript cherche les fichiers** sur le disque (lecture de `"exports"` dans `package.json`, extensions `.ts`/`.mts`, `node_modules`).

**Quel couple choisir pour un plugin Obsidian (`esbuild`) ?**
- **`"module": "ESNext"` + `"moduleResolution": "bundler"`** : le plus fidèle pour du code compilé uniquement par un bundler comme `esbuild` (souple sur les extensions d'imports tout en lisant `"exports"`).
- **`"module": "NodeNext"` + `"moduleResolution": "NodeNext"`** : plus strict (règles Node.js), pertinent si `tsconfig.json` inclut aussi des scripts exécutés directement sous Node (ex. `scripts/**/*.ts` avec `tsx` et `"type": "module"`).

---

## 11. Compatibilité avec `obsidian-typings`

`obsidian-typings` fournit des déclarations de types étendues pour les API internes d'Obsidian, avec des points d'entrée CJS/ESM distincts (`.d.cts` / `.mjs`). Pour qu'il fonctionne sans erreur avec TypeScript et ESLint :

- **`tsconfig.json`** :
  - `"types": ["obsidian-typings"]` : charge automatiquement les types étendus d'Obsidian.
  - `"module"` et `"moduleResolution"` en `"NodeNext"` (ou `"ESNext"` + `"bundler"`) : permet de résoudre ses sous-chemins et déclarations modernes.
  - `"paths"` (si besoin pour `obsidian-typings/implementations`) : mappe vers `node_modules/obsidian-typings/dist/...`.
- **`package.json` (script `build`)** : `tsc -noEmit -skipLibCheck` évite de bloquer sur d'éventuelles incompatibilités internes dans les `.d.ts` de `node_modules`.
- **`eslint.config.mts`** : `settings["import/resolver"].typescript` avec `alwaysTryTypes: true` et `project: "./tsconfig.json"` permet à `eslint-plugin-import` de résoudre correctement les imports de types.

---

## 12. Options clés de `tsconfig.json` (avec `esbuild`)

En plus de `module` / `moduleResolution` (section 10), certaines options assurent la compatibilité avec `esbuild` et les règles ESLint :

- **`"noEmit": true`** : TypeScript ne génère pas de `.js` ; il ne fait que vérifier les types, laissant `esbuild` produire le bundle `main.js`.
- **`"allowImportingTsExtensions": true`** : autorise les imports avec extension `.ts` explicite (ex. `./utils.ts`) même en `"module": "NodeNext"`, possible grâce à `"noEmit": true`.
- **`"isolatedModules": true`** : garantit que chaque fichier peut être transpilé indépendamment (requis par `esbuild` et `tsx`).
- **`"verbatimModuleSyntax": true`** : impose `import type` pour les imports purement de typage (cohérent avec la règle ESLint `@typescript-eslint/consistent-type-imports`).
- **`"noImplicitAny": true`, `"noImplicitThis": true`, `"strictNullChecks": true`** : vérifications de sûreté de types gérées directement par `tsc` (sans duplication dans ESLint).





