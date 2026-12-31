# Astuces et pièges de code — Obsidian / QPS

Mémo court des astuces utiles et pièges réels rencontrés en développant Quick Plugin Switcher (à enrichir au fil du temps).

---

## 1. Intercepter `Échap` (`Escape`) dans une `Modal` sans la fermer

**Piège :** dans Obsidian, le gestionnaire clavier global (`app.keymap`) capte `Escape` **avant** le gestionnaire `onkeydown` d’un `<input>` à l’intérieur d’une `Modal`. Un simple `event.preventDefault()` + `event.stopPropagation()` sur le champ ne suffit donc pas : la fenêtre se ferme quand même.

**Solution officielle (API `Scope`) :** empiler temporairement un `Scope` enfant au-dessus de `modal.scope` pendant l’édition inline, puis le retirer dès la fin de l’édition.

```ts
const editScope = new Scope(modal.scope);
editScope.register([], 'Escape', () => {
	cancelEdit();
	return false; // empêche le comportement par défaut et bloque le Escape de la Modal
});
modal.app.keymap.pushScope(editScope);

// À la sortie (annulation, validation, ou fermeture/déchargement de la Modal) :
modal.app.keymap.popScope(editScope);
```

**Points de vigilance :**
- **Toujours retirer le `Scope` (`popScope`)** sur *tous* les chemins de sortie : annulation (`Escape`), validation réussie (`Enter` / `blur`), et fermeture brutale de la fenêtre (`×`, clic extérieur, déchargement du plugin). Sinon `Échap` peut rester bloqué.
- Si l’utilisateur tape une valeur **invalide** et appuie sur `Entrée`, laisser le `Scope` actif pour qu’il puisse quand même annuler avec `Échap`.
- **Avant `input.replaceWith(...)`**, passer le drapeau `saved = true` / `finished = true` et vider `input.onblur = null` : retirer un champ qui a le focus peut déclencher `blur` immédiatement et sauvegarder par accident ce qu’on voulait annuler.
- **Champ de recherche :** ne pas bloquer `Échap` dedans, pour garder le réflexe Obsidian (*ouvrir → chercher → agir → `Échap` ferme en une fois*).

*Référence dans le dépôt :* `pushInlineEscapeScope()` et `clearModalInteractions()` dans `src/modal_components.ts`, utilisés par `openDelayEditor`, `addDelayToGroup` et `editGroupName`.

---

## 2. Ouvrir le pavé numérique sur mobile (`inputMode = 'decimal'`)

**Astuce :** sur un champ `<input type="text">` destiné à saisir un nombre (ex. un délai en secondes avec décimales comme `2.5`), ajouter :

```ts
input.inputMode = 'decimal';
```

- Sur **iOS et Android**, ça ouvre directement le **clavier numérique** (chiffres + séparateur décimal) au lieu du clavier lettres complet.
- Contrairement à `type="number"`, on garde un contrôle total sur la validation (messages clairs sur `abc`, `-1`, etc.) et on évite les flèches `▲▼` qui mangent de la place dans un petit champ inline.
- Pour un entier strict (sans virgule), utiliser `input.inputMode = 'numeric'`.
- Penser aussi à fixer une **largeur CSS explicite** (ex. `width: 3.5rem; min-width: 0;`) sur les champs inline : la largeur par défaut d’un `<input type="text">` (~170 px) pousse vite les autres éléments hors écran sur téléphone.

*Référence dans le dépôt :* `addDelayToGroup()` (`src/groups.ts`), `openDelayEditor()` (`src/modal_components.ts`), classe `.qps-group-delay-input` (`src/styles.css`).

---

## 3. `async` / `await` dans les menus Obsidian (`Menu`)

- **Construction du menu (`menu.addItem(...)`) → synchrone.** Obsidian n’attend pas une callback `async` : si on fait un `await` dedans, `menu.showAtMouseEvent(evt)` peut ouvrir un sous-menu encore vide. Faire tous les `await` nécessaires **avant** `new Menu()`.
- **Action au clic (`.onClick(async () => { ... })`) → asynchrone OK.** Le menu est déjà affiché ; une action lente (réseau, disque, installation) est normale ici, avec un `try/catch` si elle peut échouer.

*Référence dans le dépôt :* `contextMenuQPS()` et `pluginFeatureSubmenu()` dans `src/context_menus.ts`.

---

## 4. Comprendre les tests et les *mocks* (en bref)

- La commande `yarn test` exécute les fichiers `tests/*.test.ts` dans Node.js **sans lancer Obsidian** (via `tsx` et `node:assert`).
- Un **mock** n’est pas un Obsidian virtuel : c’est juste un petit objet JavaScript factice (quelques lignes) qui enregistre les appels (ex. un faux `Notice` qui range les textes dans un tableau) pour vérifier le résultat en quelques millisecondes.
- **Préférer les modules purs importés directement** plutôt que les tests `new Function()` qui injectent des faux symboles : injecter un faux `Notice` dans `tests/startup.test.ts` avait masqué l’oubli d’`import { Notice } from 'obsidian'` dans `src/main.ts`.

---

## 5. Ouvrir l’onglet *Raccourcis clavier* (`Hotkeys`) filtré sans casser sur les versions récentes

**Piège :** l’ancien pattern répandu dans les plugins Obsidian :

```ts
tab.searchComponent.inputEl.value = `${pluginName}:`;
tab.updateHotkeyVisibility(); // ❌ TypeError: updateHotkeyVisibility is not a function
```

dépend d’une méthode interne non publique (`HotkeysSettingTab.updateHotkeyVisibility`) qui peut être absente ou renommée selon la version d’Obsidian (y compris alors qu’elle figure encore dans d’anciens typings `obsidian-typings`).

**Solution défensive réutilisable :** récupérer l’onglet retourné par `openTabById('hotkeys')` (avec repli sur `activeTab`), privilégier `tab.setQuery(query)` (méthode interne utilisée par Obsidian lui-même), puis retomber sur `searchComponent.setValue()` + `updateHotkeyVisibility()` / `onChanged()` / événement `input`.

```ts
await app.setting.open();
const openedTab = await app.setting.openTabById('hotkeys');
const tab = (openedTab ?? app.setting.activeTab) as
	| (HotkeysSettingTab & {
			setQuery?: (query: string) => void;
			updateHotkeyVisibility?: () => void;
	  })
	| null;
if (!tab) return;

const query = `${pluginName}:`;
if (typeof tab.setQuery === 'function') {
	tab.setQuery(query);
} else if (tab.searchComponent) {
	tab.searchComponent.setValue(query);
	if (typeof tab.updateHotkeyVisibility === 'function') {
		tab.updateHotkeyVisibility();
	} else if (typeof tab.searchComponent.onChanged === 'function') {
		tab.searchComponent.onChanged();
	} else {
		tab.searchComponent.inputEl?.dispatchEvent(
			new Event('input', { bubbles: true })
		);
	}
}
tab.searchComponent?.inputEl?.blur();
```

**Points de vigilance :**
- Toujours garder ce code derrière des vérifications `typeof ... === 'function'` : `app.setting` et l’onglet `hotkeys` restent des API internes non documentées.
- `searchComponent.setValue(...)` seul modifie le texte sans déclencher `onChange` ; il faut appeler `onChanged()` (ou `updateHotkeyVisibility()` / événement `input`) pour rafraîchir la liste.
- Chercher `updateHotkeyVisibility` dans ses autres dépôts pour repérer rapidement les plugins touchés.

*Référence dans le dépôt :* `showHotkeysFor()` dans `src/modal_utils.ts` (commit `0269a4e`).
