# Écrire une extension pour Notes

Une extension ajoute des fonctions à Notes : des **commandes** (palette **Ctrl+Maj+P**, raccourcis clavier),
des **modèles de projet**, des **extraits de code**, un élément dans la **barre du haut**, des **réglages**,
un **éditeur** pour un type de fichier (diagrammes…)…
Elle est écrite en **JavaScript**, un peu comme pour VS Code, mais en beaucoup plus simple.

> Une extension a les mêmes droits que Notes : elle peut lire et modifier tes fichiers et lancer des programmes.
> N'installe que des extensions en qui tu as confiance, et ne partage que du code que tu comprends.

## Démarrer en 1 minute

1. **Paramètres › Extensions › Créer** : donne un nom, par exemple « Mes outils ».
2. Notes crée le dossier de l'extension, l'ouvre comme projet et affiche `extension.js`.
3. Modifie le code, puis **enregistre (Ctrl+S)** : Notes recharge l'extension tout seul.
4. Essaie tes commandes avec **Ctrl+Maj+P**.

En cas d'erreur, un message s'affiche et la page de l'extension (Paramètres › Extensions) montre l'erreur,
la **ligne** concernée et un bouton **Voir dans le code**. Une extension en erreur ne casse jamais Notes.

## Le dossier d'une extension

Chaque extension est un dossier rangé dans le dossier `extensions` de Notes
(bouton **Ouvrir le dossier des extensions** dans les Paramètres).

```
moi.mes-outils/
  manifest.json     obligatoire : nom, version, réglages…
  extension.js      le code (nom choisi par « main »)
  README.md         facultatif : affiché dans la page de l'extension
  icon.svg          facultatif : l'icône (svg, png, jpg, webp)
```

## Le fichier manifest.json

```json
{
  "id": "pseudo.mes-outils",
  "name": "Mes outils",
  "version": "1.0.0",
  "author": "Pseudo",
  "description": "Ce que fait l'extension, en une phrase.",
  "main": "extension.js",
  "icon": "icon.svg",
  "homepage": "https://exemple.fr/mes-outils",
  "engines": { "notes": ">=1.5.0" },
  "contributes": {
    "settings": [
      { "id": "prenom", "type": "string", "label": "Ton prénom", "default": "" },
      { "id": "minutes", "type": "number", "label": "Durée (minutes)", "default": 25, "min": 1, "max": 120 },
      { "id": "son", "type": "boolean", "label": "Jouer un son", "default": true },
      { "id": "theme", "type": "choice", "label": "Thème", "options": ["clair", { "value": "sombre", "label": "Sombre" }], "default": "sombre" }
    ]
  }
}
```

| Champ | Obligatoire | Rôle |
| --- | --- | --- |
| `id` | oui | Identifiant unique : lettres, chiffres, `-`, `_` et `.` (ex. `pseudo.mes-outils`). Les identifiants `neoofix.…` sont réservés aux extensions officielles. |
| `name` | oui | Nom affiché (80 caractères au plus). |
| `version` | oui | Version, ex. `1.0.0`. Sert à proposer les mises à jour. |
| `author` | non | Ton nom ou pseudo. |
| `description` | non | Une phrase, affichée dans la liste. |
| `main` | non | Fichier JavaScript lancé (par défaut `extension.js`). Il doit être **dans** le dossier de l'extension. |
| `icon` | non | Image dans le dossier de l'extension (svg, png, jpg, webp ; 256 Ko au plus). |
| `homepage` | non | Adresse `https://` du site de l'extension. |
| `engines.notes` | non | Version minimale de Notes : `">=1.5.0"`, `"^1.5"` (même version majeure) ou `"*"`. Si Notes est plus ancienne, l'extension n'est pas lancée et un message explique pourquoi. |
| `contributes.settings` | non | Les réglages de l'extension (voir plus bas). |

Notes vérifie le manifeste à l'installation : s'il y a un problème, l'extension n'est pas installée
et le message dit exactement quoi corriger.

## Le code : extension.js

Le fichier est lancé au démarrage de Notes (ou quand on active l'extension). Il reçoit un objet `notes` :

```js
notes.commands.register("bonjour", "Mes outils : dire bonjour", () => {
  notes.ui.toast("Bonjour !");
}, { key: "Ctrl+Alt+B" });
```

Tu peux utiliser `await` directement dans le fichier. Les `setTimeout` et `setInterval` sont arrêtés
tout seuls quand l'extension est désactivée.

### Cycle de vie

- **Activer** : le fichier est lancé.
- **Désactiver, désinstaller, mettre à jour, recharger** : Notes appelle ta fonction `deactivate` si elle existe,
  puis retire **tout ce que l'extension a ajouté** (commandes, raccourcis, extraits, modèles, outils,
  barre d'état, boutons, évènements, minuteries, feuilles de style, thèmes, éditeurs de fichiers). Rien à redémarrer.

```js
function deactivate() {
  // facultatif : enregistrer un état, fermer une connexion…
}
```

Chaque fonction qui ajoute quelque chose renvoie un objet avec `dispose()` pour le retirer plus tôt :

```js
const cmd = notes.commands.register("temp", "Commande temporaire", () => {});
cmd.dispose(); // la commande disparaît de la palette
```

## Toute l'API

### Informations

| Nom | Rôle |
| --- | --- |
| `notes.version` | Version de Notes, ex. `"1.5.0"`. |
| `notes.extension` | `{ id, name, version, path }` de ton extension (`path` = son dossier). |
| `notes.toast(texte, type)` | Petit message en bas à droite ; `type` : `"info"`, `"ok"` ou `"error"`. |
| `notes.openUrl(adresse)` | Ouvre une adresse `https://` (ou `mailto:`) dans le navigateur. |

### Commandes et raccourcis : notes.commands

| Fonction | Rôle |
| --- | --- |
| `register(id, titre, fonction, { key })` | Ajoute une commande à la palette (Ctrl+Maj+P). `key` : raccourci facultatif, ex. `"Ctrl+Alt+P"`, `"Ctrl+Maj+K"`, `"F7"`. |
| `run(id)` | Lance une commande : les tiennes par leur `id` court, celles de Notes par `notes.…` (ex. `notes.theme`). |
| `list()` | Toutes les commandes : `[{ id, title }]`. |

Un raccourci doit utiliser **Ctrl** ou **Alt** (ou une touche **F1 à F12**). Ceux de Notes (Ctrl+S, Ctrl+N, F5…)
et ceux déjà pris par une autre extension sont ignorés, avec un avertissement dans la page de l'extension.
Les raccourcis ne marchent pas quand une fenêtre (Paramètres…) est ouverte.

### Barre d'état : notes.statusBar

Un élément dans la barre du haut, à côté de l'état d'enregistrement :

```js
const item = notes.statusBar.add({
  text: "25:00",
  icon: "timer",            // facultatif
  tooltip: "Mon minuteur",  // facultatif
  priority: 10,             // les plus grands à gauche
  onClick: () => notes.ui.toast("Clic !"),
});
item.update({ text: "24:59", active: true });  // active : s'allume en couleur
item.hide(); item.show(); item.dispose();
```

Icônes : `calendar`, `calendarDays`, `calendarCheck`, `cards`, `record`, `timer`, `clock`, `pause`, `coffee`, `chart`, `target`, `globe`, `book`, `zap`, `type`, `flag`, `shield`, et celles de Notes :
`check`, `info`, `alert`, `play`, `stop`, `code`, `terminal`, `folder`, `fileText`, `sparkle`, `heart`, `puzzle`,
`rocket`, `scan`, `insertBelow`, `bell`, `sun`, `moon`, `keyboard`, `link`, `graph`, `box`, `sliders`, `gear`, `search`, `refresh`…

### Bouton en haut à droite : notes.toolbar

```js
notes.toolbar.add({ icon: "rocket", tooltip: "Lancer ma fusée", onClick: () => notes.ui.toast("Décollage !") });
```

`add` renvoie `{ update({ icon, tooltip }), dispose() }`.

### Panneau à droite de la note : notes.panels

Un panneau latéral, à droite de l'éditeur, que ton extension remplit comme elle veut (HTML, boutons,
champs…). Un bouton (en haut à droite, ou dans la barre d'état) l'ouvre et le ferme ; on change sa taille
en tirant son bord (double-clic : replié). Un seul panneau est visible à la fois.

```js
const panneau = notes.panels.create({
  id: "aide",
  title: "Mon aide",
  icon: "book",                 // icône du titre et du bouton
  tooltip: "Ouvrir mon aide",   // facultatif (sinon le titre)
  button: "toolbar",            // "toolbar" (défaut), "statusBar", ou false : pas de bouton
  render(el) {                  // appelé à la 1re ouverture : remplis `el`
    el.innerHTML = `<style>.mon-aide { padding: 14px; color: var(--muted); }</style>
      <div class="mon-aide">Bonjour !</div>`;
  },
  onShow() {},                  // facultatif : à chaque ouverture
  onHide() {},                  // facultatif : à chaque fermeture
});
panneau.show(); panneau.hide(); panneau.toggle();
panneau.visible;                // true / false
panneau.update({ title: "Autre titre" });
panneau.el;                     // l'élément rempli par render
panneau.dispose();              // retire le panneau et son bouton
```

Pour le style, utilise les variables de Notes (elles suivent le thème clair / sombre) : `--surface`,
`--surface-2`, `--side`, `--line`, `--line-2`, `--text`, `--muted`, `--faint`, `--accent`, `--accent-soft`,
`--accent-text`, `--accent-ink`, `--danger`, `--code-bg`, `--font`, `--mono`. Mets une `<style>` dans le
panneau (elle disparaît avec lui) et préfixe tes classes (`.mon-aide-…`) pour ne rien casser ailleurs.

Les attributs `onclick="…"`, `onerror="…"`… écrits dans du HTML sont **ignorés** (sécurité) : utilise
`el.querySelector("button").addEventListener("click", …)`.

L'utilisateur met ce panneau où il veut, y compris **dans une fenêtre à part**. Ton code n'a rien à faire : `document.querySelector`,
`document.addEventListener("keydown" / "pointerdown"…)`, `innerWidth` et les menus marchent dans toutes les fenêtres. Deux conseils :
garde tes éléments dans des variables plutôt que de les chercher, et prévois une largeur de 240 px comme de 900 px. Une `<iframe>` du
panneau est rechargée quand il change de fenêtre.

### Fenêtre web : notes.browser

```js
await notes.browser.open("https://claude.ai/", { title: "Claude" });
notes.browser.close();
```

Ouvre un site dans une **fenêtre séparée** de Notes (une seule, réutilisée), comme un petit navigateur :
on peut s'y connecter à un compte, la connexion est retenue. Adresses `https://` seulement (pas de
`localhost` ni d'adresse IP). Le site n'a **aucun accès** à Notes (ni commandes, ni fichiers) et Notes ne
lit rien dedans ; les liens qui ouvrent une nouvelle fenêtre partent dans le navigateur de l'utilisateur.
Certains sites refusent la connexion dans une fenêtre intégrée (Google, par exemple) : propose aussi
`notes.openUrl(adresse)`, qui ouvre le navigateur habituel. La fenêtre se ferme quand l'extension est
désactivée.

### Réglages : notes.settings

Les réglages sont **déclarés** dans `manifest.json` (`contributes.settings`) : Notes les affiche dans la page
de l'extension, avec la bonne case (interrupteur, texte, nombre ou liste).

| Type | Case affichée | Champs en plus |
| --- | --- | --- |
| `boolean` | interrupteur | `default` : `true` ou `false` |
| `string` | champ de texte | `default`, `placeholder` |
| `number` | nombre | `default`, `min`, `max`, `step` |
| `choice` | liste | `options` : `["a", "b"]` ou `[{ "value": "a", "label": "A" }]`, `default` |
| `hotkey` | touche à choisir | `default` : ex. `"alt+shift+n"` (voir `notes.hotkeys`) |

Chaque réglage a aussi `id`, `label` (obligatoire) et `description` (facultatif).

| Fonction | Rôle |
| --- | --- |
| `get(id)` | Valeur du réglage (ou sa valeur par défaut). |
| `set(id, valeur)` | Change le réglage (la valeur est vérifiée : un nombre est ramené entre `min` et `max`). |
| `reset(id)` | Revient à la valeur par défaut. |
| `all()` | Tous les réglages : `{ id: valeur }`. |
| `onChange(fonction)` | Appelée avec `(id, valeur)` quand un réglage change (dans la page ou par `set`). |

### Données : notes.storage

Pour garder des données d'un lancement à l'autre (compteurs, dernier dossier choisi…).
Les valeurs doivent pouvoir s'écrire en JSON (textes, nombres, listes, objets). 1 Mo au plus par extension.

| Fonction | Rôle |
| --- | --- |
| `get(clé, défaut)` | Valeur gardée, ou `défaut`. |
| `set(clé, valeur)` | Garde une valeur. |
| `remove(clé)` | Efface une valeur. |
| `keys()` | Toutes les clés. |

Les réglages et les données sont effacés quand on désinstalle l'extension, mais **gardés** lors d'une mise à jour.

### Évènements : notes.on

```js
notes.on("open", (note) => { /* note.id, note.title, note.path, note.ext */ });
```

| Évènement | Quand | Reçoit |
| --- | --- | --- |
| `open` | une note est ouverte | `{ id, title, path, ext }` |
| `save` | une note est enregistrée | `{ id, title, path }` |
| `change` | on tape dans la note (regroupé : 350 ms après la dernière touche) | `{ id, title, path, ext }` |
| `project` | un projet (dossier) est ouvert | le chemin du dossier |
| `settings` | un réglage de l'extension change | `(id, valeur)` |
| `lock` | une note vient d'être verrouillée (efface ce que tu avais gardé d'elle) | `{ id, title, path }` |
| `start` | Notes vient de démarrer et sa première note est affichée (une seule fois, jamais quand on active l'extension) | `{ opened, first }` : un fichier a été ouvert avec Notes ; premier lancement de cette version |

`notes.on` renvoie `{ dispose() }`. `notes.onDeactivate(fonction)` est une autre façon d'écrire `deactivate`.

### La note ouverte : notes.editor

| Fonction | Rôle |
| --- | --- |
| `note()` | `{ id, title, path, ext, code, markdown, locked, readonly }` ou `null`. `code` : fichier de code / texte brut ; `locked` : note verrouillée par un mot de passe ; `readonly` : lecture seule. |
| `getText()` | Tout le texte de la note (sans la mise en forme). |
| `getSelection()` | Le texte sélectionné (`""` si rien). |
| `insert(texte)` | Écrit à la place du curseur (ou de la sélection). |
| `replaceSelection(texte)` | Remplace la sélection. |
| `setText(texte)` | Remplace tout le texte (fichiers de code et texte brut seulement). |
| `focus()` | Remet le curseur dans la note. |

Les commandes lancées depuis la palette travaillent sur la sélection d'avant l'ouverture de la palette.
Pour un fichier ouvert dans l'éditeur d'une extension (`notes.editors`), `getText` / `setText` lisent et
remplacent le texte du fichier (l'éditeur est rouvert avec le nouveau texte) ; `insert` est refusé.

### Les notes et leur mise en forme : notes.notes

Pour créer, ouvrir ou remplir des notes **avec leur mise en forme**. Le contenu d'une note est une liste de
**blocs** : `{ kind: "p" | "ul" | "ol" | "task" | "table", align, runs, checked, rows, header }`, où `runs` sont des
morceaux de texte `{ text, b, i, u, color, size, font, link }`. Le plus simple est de partir de Markdown :

```js
const blocs = await notes.notes.parse(`# Courses\n\n- [ ] Lait${notes.notes.CARET}\n- [ ] Pain`);
await notes.notes.create({ title: "Courses", blocks: blocs });   // le curseur est placé après « Lait »
```

| Fonction | Rôle |
| --- | --- |
| `list()` | Les notes de Notes : `[{ id, title, path, markdown, locked, project, updated }]` (`project` : elle fait partie d'un projet). Jamais leur contenu. |
| `open(id)` | Affiche une note. |
| `create({ title, blocks, markdown, focus })` | Nouvelle note hors projet, affichée. Aucun fichier n'est créé avant « Enregistrer ». `markdown` : `true` / `false` (sinon le réglage de l'utilisateur). |
| `createFile(chemin, { blocks, eol, focus })` | Crée un fichier `.md` ou `.txt` (et ses dossiers) et l'ouvre. Refusé s'il existe déjà. `eol` : `"crlf"` (défaut) ou `"lf"` (coffre Obsidian). |
| `blocks()` | Blocs de la note ouverte (`null` : fichier de code). Refusé pour une note verrouillée. |
| `insert(blocs)` | Insère des blocs à la place du curseur (dans une note vide : ils la remplissent). |
| `parse(texte, format)` | Texte → blocs. `format` : `"md"` (défaut) ou `"txt"` (format de Notes avec ses marqueurs, qui garde aussi les couleurs, tailles et alignements). |
| `format(blocs, format)` | Blocs → texte, dans l'autre sens. |
| `preview(élément, blocs, { math })` | Affiche des blocs dans un élément de ta fenêtre ou de ton panneau, comme dans l'éditeur. `math: true` : formules et schémas dessinés. |
| `texts(mots)` | Texte, en Markdown, des notes et des fichiers `.md` / `.txt` du projet ouvert qui contiennent un de ces morceaux : `[{ id, path, title, text }]`. **Jamais les notes verrouillées.** |
| `reveal(texte)` | Va au premier endroit de la note affichée qui contient ce texte (après `open`). |
| `CARET` | Caractère à mettre dans le texte d'un bloc : le curseur ira là. Il n'est jamais enregistré. |
| `append(id ou chemin, blocs)` | Ajoute des blocs à la fin d'une note, sans l'ouvrir. Refusé si `writable` est faux dans `list()` (verrouillée, lecture seule, code, Office). `append(blocs)` : à la fin de la note ouverte (Ctrl+Z annule). |
| `blocks({ selection: true })` | Blocs de la sélection. |

Dans une note en Markdown, ce que le Markdown ne sait pas garder (couleurs, alignement…) est retiré. Les images
ne sont pas insérées. Toutes ces fonctions sont asynchrones, sauf `list`, `blocks` et `preview`.

### Éditeur de fichiers : notes.editors

Ouvre certains types de fichiers (par exemple `.drawio`) dans **ton interface** à la place de l'éditeur de
code : tu reçois toute la zone de la note, sous le titre. Le contenu de la note reste **le texte du fichier** :
Notes l'enregistre comme n'importe quel fichier texte (sauvegarde automatique d'un fichier déjà enregistré,
Ctrl+S, bouton « Enregistrer », titre = nom du fichier). Ça marche partout où l'on ouvre un fichier : arbre du
projet, « Ouvrir », glisser-déposer, « Nouvelle note ».

```js
const ed = notes.editors.register({
  id: "schema",                        // unique dans ton extension
  label: "Mon schéma",                 // affiché par Notes (sous le titre, paramètres…)
  extensions: ["schema", "sch"],       // types de fichiers ouverts par cet éditeur (sans point)
  newFile: {                           // facultatif : un type en plus dans « Nouvelle note »
    name: "Schéma", ext: "schema", description: "Un joli schéma",
    icon: "<svg viewBox='0 0 24 24'>…</svg>",   // <svg…> ou nom d'icône de Notes ; color: "#f08705" facultatif
    content: "{}",                     // contenu d'un nouveau fichier
  },
  mount(el, doc) {                     // el : zone vide qui remplit la note ; doc : voir plus bas
    const zone = document.createElement("textarea");
    zone.value = doc.text;
    zone.oninput = () => doc.setText(zone.value);   // la note devient « modifiée », Notes l'enregistre
    el.appendChild(zone);
    const stop = doc.onTheme((sombre) => { zone.style.background = doc.colors().surface; });
    return {
      dispose() { stop(); },           // note fermée ou changée, extension arrêtée : défais tout ici
      flush() {},                      // facultatif (peut renvoyer une promesse) : attendu avant d'enregistrer
    };
  },
});
ed.dispose();                          // retire l'éditeur (fait tout seul quand l'extension s'arrête)
```

`doc` :

| Propriété | Rôle |
| --- | --- |
| `path` / `name` / `ext` | Chemin du fichier (`null` : note pas encore enregistrée), nom du fichier (ou celui qu'il aura), type. |
| `text` | Le texte du fichier à l'ouverture (fichier vide : `""`). `getText()` : le texte actuel. |
| `setText(texte)` | Remplace le contenu : la note est « modifiée » et enregistrée comme un fichier texte. |
| `save()` | Comme « Enregistrer » (Ctrl+S) ; renvoie une promesse. |
| `dark` / `readonly` | Notes est en mode sombre / la note est en lecture seule (`setText` ne fait rien). |
| `onTheme(fn)` | `fn(sombre)` quand le mode sombre / clair ou le thème change ; renvoie une fonction pour arrêter. |
| `colors()` | Couleurs actuelles du thème : `{ dark, bg, side, surface, surface2, surface3, line, line2, text, muted, faint, accent, accentInk, accentSoft, accentText, danger, ok, sel, codeBg, font, mono }`. |
| `openAsText()` | Montre le fichier en texte brut (éditeur de code) jusqu'à ce que la note soit fermée ; un bouton « Ouvrir avec … » en bas permet de revenir. |

- **Le premier éditeur enregistré** pour un type de fichier gagne. Les `.txt`, `.md` et documents Office ont
  déjà leur éditeur : ils sont refusés.
- `mount` peut être `async`. S'il plante (erreur ou promesse rejetée), l'erreur est affichée et le fichier
  s'ouvre en texte brut, sans rien perdre. Pareil quand l'extension s'arrête pendant qu'un fichier est ouvert.
- Les touches tapées dans ta zone ne déclenchent pas les raccourcis de Notes, **sauf Ctrl+S** (enregistrer).
  Dans une `<iframe>`, les touches restent dans le cadre : transmets toi-même Ctrl+S (`doc.save()`).
- Une `<iframe>` vers un site `https://` est possible (exemple : l'extension draw.io). Vérifie toujours
  `event.origin` **et** `event.source === iframe.contentWindow` avant de lire un message (`postMessage`).
- `notes.editors.create(type)` crée un nouveau fichier de ce type, comme « Nouvelle note » (dans le projet
  ouvert, le nom est demandé). `notes.editors.list()` : les éditeurs enregistrés.

### Fenêtres : notes.ui

| Fonction | Renvoie |
| --- | --- |
| `toast(texte, type)` | rien (comme `notes.toast`) |
| `alert(texte, { title })` | une promesse, quand on ferme |
| `confirm(texte, { title, ok, danger })` | `true` / `false` |
| `prompt(texte, { title, value, placeholder, type })` | le texte tapé, ou `null` (Annuler). `type: "password"` cache ce qu'on tape. |
| `pick(liste, { placeholder, value, preview })` | l'élément choisi, ou `null`. Liste de textes, ou d'objets `{ label, description, value }` (renvoie `value`). `value` : élément sélectionné à l'ouverture ; `preview(valeur)` : appelée chaque fois que la sélection change (↑ ↓, recherche), pour un aperçu en direct. |
| `ask({ title, text, fields })` | plusieurs champs d'un coup : `fields` = `[{ id, label, value, placeholder, options }]` ; renvoie `{ id: valeur }` ou `null` |
| `dialog({ title, width, render, actions, focus, validate })` | une fenêtre que tu remplis : `render(el, fermer)`. `actions` = `[{ label, value, primary, danger }]` (les boutons du bas) ; renvoie la `value` du bouton cliqué, celle de `fermer(value)`, ou `null` (Annuler, Échap). `focus` : sélecteur CSS du champ actif au départ ; `validate(value)` : `false` empêche de fermer. Une fenêtre à la fois : attends sa réponse avant d'en ouvrir une autre. |
| `pickFolder(titre)` | le chemin d'un dossier, ou `null` |
| `pickFile({ title, label, extensions })` | le chemin d'un fichier choisi, ou `null`. Exemple : `{ label: "PDF", extensions: ["pdf"] }` |
| `addStyle(css)` | ajoute une feuille de style à Notes ; renvoie `{ update(css), dispose() }`. Retirée toute seule quand l'extension s'arrête. |
| `menu([{ label, icon, key, check, disabled, danger, run }, null], endroit)` | Menu sous un élément ou à `{ x, y }` (`null` = trait). |

```js
const couleur = await notes.ui.pick(["Rouge", "Vert", "Bleu"], { placeholder: "Quelle couleur ?" });
if (couleur) notes.editor.insert(couleur);
```

### Thèmes (couleurs de Notes) : notes.themes

Un thème donne des valeurs aux **variables CSS de couleur** de Notes, pour le mode **sombre** (`dark: true`)
ou pour le mode **clair** (`dark: false`). Notes garde un thème par mode : le bouton soleil / lune passe
toujours de l'un à l'autre. Un thème ne change **que ces variables** (pas d'image, pas de fond posé sur
les éléments) : ce qui s'appuie dessus, comme une fenêtre transparente, suit le thème.

```js
notes.themes.register({
  id: "nuit", name: "Ma nuit", dark: true,
  vars: { "--bg": "#10131a", "--side": "#141822", "--surface": "#191e2a", "--text": "#e8ecf4", "--accent": "#7aa2ff" },
});
notes.themes.apply("nuit"); // Notes passe en mode sombre avec ces couleurs
```

| Fonction | Rôle |
| --- | --- |
| `register({ id, name, dark, vars, description })` | Ajoute un thème. Les variables absentes gardent la valeur de Notes. Renvoie `{ dispose() }`. |
| `apply(id, { switchMode, animate })` | Applique un thème (le tien : son `id` court ; celui d'une autre extension : son id complet). Notes passe dans le mode du thème, sauf avec `switchMode: false` (au démarrage, par exemple). `animate: false` : sans fondu. |
| `reset(mode)` | Remet les couleurs de Notes : `"dark"`, `"light"`, ou les deux sans argument. |
| `current(mode)` | Id complet du thème utilisé (mode actuel par défaut), ou `null` = couleurs de Notes. |
| `list()` / `get(id)` | Les thèmes enregistrés : `{ id, name, description, dark, from, extension }` (`get` ajoute `vars`). |
| `isDark()` / `setDark(oui)` | Mode actuel de Notes / passer en mode sombre ou clair (comme le bouton soleil / lune). |
| `onChange(fn)` | `fn({ dark, id, name })` à chaque changement de thème ou de mode. Renvoie `{ dispose() }`. |
| `variables` | Noms des variables qu'un thème peut changer (liste ci-dessous). |

Variables : fonds `--bg` (fenêtre), `--side` (barre latérale), `--surface`, `--surface-2`, `--surface-3`
(cartes, champs, survols), `--code-bg` (éditeur de code et console) ; traits `--line`, `--line-2` ;
textes `--text`, `--muted` (secondaire), `--faint` (indications) ; accent `--accent`, `--accent-ink`
(texte posé sur l'accent), `--accent-text` (texte couleur d'accent), `--accent-soft`, `--sel` (sélection) ;
`--danger`, `--danger-soft`, `--ok`, `--shadow`, `--tip-bg`, `--tip-ink` (bulles d'aide) ; coloration du code
`--t-kw` (mots-clés), `--t-str` (textes), `--t-num`, `--t-com` (commentaires), `--t-fn`, `--t-type`, `--t-lit`,
`--t-op`, `--t-punc`, `--t-tag`, `--t-attr`, `--t-key`, `--t-meta`, `--t-var`, `--t-head`, `--t-bi`, `--t-err`, `--t-warn`.

Les valeurs sont des couleurs CSS (`#rrggbb`, `rgba(…)`, `color-mix(…)`…) ; une variable inconnue ou une
valeur avec `;`, `{`, `}` ou `url(` est refusée. Vise un contraste d'au moins 4,5:1 entre le texte (et chaque
couleur de code) et son fond. La couleur d'accent choisie dans Paramètres › Apparence passe devant celle du thème.
Quand l'extension s'arrête, ses thèmes et ceux qu'elle a appliqués sont retirés : les couleurs d'avant reviennent.
Le code de la page peut aussi écouter l'évènement `notes-theme` de `window` (`detail` = `{ dark, id, name }`).

### Projets : notes.project

| Fonction | Rôle |
| --- | --- |
| `root()` | Dossier du projet ouvert, ou `null`. |
| `shown()` | Pareil, mais `null` si l'onglet Projets n'est pas affiché (là où « Nouvelle note » créerait un fichier). |
| `open(chemin)` | Ouvre un fichier dans Notes. |
| `refresh()` | Actualise l'arborescence du projet. |
| `run(ligne, { cwd, tools })` | Lance une ligne de commande dans la console de Notes (dans le projet). Renvoie le code de sortie (`0` = réussi). `tools` : outils nécessaires, ex. `["java", "maven"]`. |

### Fichiers : notes.fs

| Fonction | Rôle |
| --- | --- |
| `read(chemin)` | Texte d'un fichier. |
| `write(chemin, texte)` | Écrit un fichier (crée les dossiers). |
| `writeBytes(chemin, données)` | Écrit un fichier binaire (image…) : `Uint8Array`, `ArrayBuffer`, tableau d'octets, base64 ou adresse `data:…;base64,…`. |
| `readBytes(chemin)` | Contenu d'un fichier binaire (`Uint8Array`). |
| `openExternal(chemin)` | Ouvre un fichier avec l'application de l'ordinateur. |
| `copy(de, vers)` | Copie un fichier. |
| `exists(chemin)` | `true` / `false`. |
| `list(dossier)` | `[{ name, path, dir, ext }]`. |
| `join(dossier, nom)` | Assemble un chemin avec le bon séparateur. |
| `replaceBytes(chemin, octets)` | Écrit un fichier binaire en entier ou pas du tout ; celui qu'il remplace va dans la Corbeille. |

Toutes ces fonctions sont asynchrones (sauf `join`) : utilise `await`.

### Images des notes : notes.images

```js
notes.images.addAction({
  id: "decrire",
  label: "Décrire",               // texte du bouton (facultatif si tooltip)
  tooltip: "Décrire cette image", // facultatif
  icon: "sparkle",
  edits: true,                    // écrit dans la note : caché en lecture seule
  async run(image) {              // image : { noteId, src, alt, readonly, insertBelow(texte) }
    image.insertBelow("Un chat sur un toit");  // false si l'image ou la note n'est plus là
  },
});
```

| Fonction | Rôle |
| --- | --- |
| `insert(images)` | Ajoute des images (`File` ou chemins) dans la note ouverte, à la place du curseur. |
| `allowed()` | La note ouverte accepte-t-elle des images ? |
| `addAction({ … })` | Ajoute un bouton à la barre affichée quand on clique sur une image. Il est grisé pendant que `run` travaille. |
| `await list({ root })` | Images des notes et du projet ouvert (`root` : un autre projet, ou `null` pour aucun) : `{ images, locked, cut }`. Chaque image : `{ path, name, stamp, size, note }`, où `stamp` est sa date de modification et `note` = `{ id, path, title, src }`, ou `null`. |
| `await reveal(image)` | Ouvre la note à cette image (une image de `list`), ou montre le fichier dans son dossier. |

`list` ne donne **jamais** les images des notes verrouillées. Dans un projet qui a une note verrouillée, les images
qu'aucune note en clair ne montre sont laissées de côté (`locked` = leur nombre). Si tu gardes quelque chose sur
les images, écoute l'évènement `lock` et oublie celles qui ne sont plus dans la liste.

### Texte d'une image : notes.ocr

```js
const { text, lang } = await notes.ocr.read("clipboard");
```

| Fonction | Rôle |
| --- | --- |
| `await info()` | `{ platform, supported, languages, problem }`. `supported` : `true` sous Windows seulement ; `languages` : langues installées, `[{ tag, name }]` ; `problem` : `{ code, message, page }` si la lecture n'est pas possible. |
| `await read(image, { lang })` | Lit une image : celle donnée par `images.addAction`, un chemin de fichier, un `Blob`, une adresse `data:` ou `"clipboard"`. Renvoie `{ text, lang }` (`text` vide : aucun texte trouvé). `lang` : ex. `"fr-FR"`, sinon la langue de Windows. |
| `await pickFile()` | Fenêtre « Choisir une image » : le chemin, ou `null`. |
| `openLanguageSettings()` | Ouvre la page des langues dans les Paramètres de Windows. |

Windows lit l'image sur l'ordinateur : rien n'est envoyé. Si `read` échoue, l'erreur a un `message` à montrer et un
`code` : `platform` (pas sous Windows), `language` (langue pas installée), `empty` (pas d'image dans le
presse-papiers), `format`, `size`, `file`, `timeout`, `memory`…

### À côté de l'éditeur : notes.side

Un volet partage l'écran avec l'éditeur. Tu y mets une autre note, ou ce que tu veux.

```js
await notes.side.openNote(id, { place: "right" });        // une autre note (un clic dedans permet d'y écrire)
const volet = notes.side.open({
  title: "Mon volet", icon: "book", el: monElement, place: "left",
  actions: [{ icon: "x", label: "Vider", run() {} }], onClose() {},
});
volet.setTitle("Page 2"); volet.close();
```

`side.current()` dit ce qui est à côté (`{ kind: "note", id, place }`, `{ kind: "view" }` ou `null`), `side.close()` le ferme,
`side.onTabDrop((id, "left" | "right") => …)` réagit à un onglet glissé sur l'éditeur.

### À la place de l'éditeur : notes.views

```js
const vue = notes.views.create({
  title: "Mon tableau", icon: "chart",
  render(el) { el.innerHTML = "<p>Bonjour</p>"; },   // une seule fois, à la première ouverture
  onShow() {}, onHide() {},
});
vue.show(); vue.hide(); vue.toggle(); vue.close();   // hide : l'onglet reste ; close : l'onglet part
```

La vue prend la place de la note et a son onglet. Ouvrir une note la cache. Échap (si tu ne fais pas `preventDefault`) et
Ctrl+W marchent tout seuls. Aussi : `vue.visible`, `vue.el`, `vue.update({ title, icon, tooltip })`, `vue.dispose()`.

### Tâches et rappels : notes.tasks, notes.reminders

| Fonction | Rôle |
| --- | --- |
| `await tasks.list()` | Tâches des notes et du projet ouvert : `{ tasks, error, more, unread }`. Chaque tâche : `{ text, due, state, where, note, path, line }` (`state` : `"todo"`, `"doing"`, `"done"`). **Jamais les notes verrouillées.** |
| `await tasks.setState(tâche, état)` / `setDue(tâche, date)` | Coche, ou change l'échéance (`"2026-12-20"`, ou `null`). Seule la ligne de la tâche change. `true` si c'est écrit ; relis ensuite la liste. |
| `await tasks.add(texte, { due, note })` | Ajoute une tâche dans une note (son `id`), sinon dans la note « Tâches ». |
| `tasks.open(tâche)` / `tasks.allowed(id)` | Ouvre la note à la tâche / cette note peut-elle avoir des tâches ? |
| `reminders.list()` | `[{ note, title, at, repeat }]` (`at` en millisecondes, `repeat` : `""`, `"day"`, `"week"`). |
| `await reminders.set(note, at, repeat)` | Met un rappel ; `at` à `null` le retire. |
| `await reminders.edit(note, { at })` | Fenêtre « Me rappeler cette note ». |

### Lecteurs de fichiers et menus : notes.viewers, notes.menus

```js
// un type de fichier cliqué dans l'arbre ou dans un [[lien]] ; `open` qui rend `false` laisse faire le lecteur de Notes.
// Les PDF s'ouvrent dans le lecteur de Notes, qui propose le tien par un bouton.
notes.viewers.register({ extensions: ["pdf"], open(chemin, { page }) { /* … */ } });
// lignes ajoutées au clic droit : « note » (menu d'une note : { id, title, path, locked }), « tab » (onglet : pareil) ou « tree » (arbre du projet : { path, dir })
notes.menus.add("tree", (c) => (c.dir ? [] : [{ label: "Compter les mots", icon: "type", run() {} }]));
```

`await notes.lib("pdfjs")` charge PDF.js, livré avec Notes : `{ lib, options }`, puis `lib.getDocument({ data, ...options })`.

### Depuis un téléphone : notes.phone

```js
const nb = await notes.phone.receive({
  title: "Photographie ton ticket", once: true,             // once : se ferme après le premier envoi
  async onReceive(x) { if (x.kind === "image") await notes.images.insert(x.file); else notes.editor.insert(x.text); },
});
```

Affiche un QR code ; le téléphone (iPhone ou Android) envoie des photos ou du texte par le Wi-Fi, chiffrés. Renvoie le nombre
d'envois. Si `onReceive` renvoie `false`, l'envoi n'est pas compté.

Avec `notes: true`, le téléphone peut aussi envoyer des notes et des documents, et prendre la note ouverte (`send: id` propose
tout de suite cette note ; une note verrouillée est refusée). `onReceive` reçoit alors aussi
`{ kind: "note", title, blocks, add, create(), insert() }` : `create()` en fait une nouvelle note, `insert()` la met à la place
du curseur (images comprises), `add` est vrai si l'utilisateur a choisi « Ajouter à la note ouverte ».

### Notification : notes.notify

`notes.notify("Titre", "Texte")` montre une notification de l'ordinateur, même si Notes est réduit.

### Petite fenêtre : notes.mini

```js
const fen = notes.mini({
  title: "Ma fenêtre", width: 420, height: 140,
  render(el) { el.innerHTML = `<textarea style="flex:1"></textarea>`; },   // appelé une seule fois
  onShow() {}, onHide() {},
});
await fen.show();   // faux si elle ne peut pas s'ouvrir ici
fen.resize(200); fen.hide(); fen.toggle(); fen.visible; fen.dispose();
```

Une petite fenêtre au premier plan, sans barre de titre, qui s'ouvre même si Notes est réduite ou cachée. Elle est
préparée d'avance, s'ouvre sur l'écran de la souris, et le premier champ reçoit le clavier. **Échap** la cache et le
clavier revient au logiciel d'avant. On la déplace en la prenant hors des champs et des boutons ; sa place est retenue. Les couleurs de
Notes (`--surface`, `--text`…) y marchent. Garde tes éléments dans des variables (`document.querySelector` n'y
cherche pas) et évite les minuteries courtes : elles sont ralenties quand Notes est cachée.

### Raccourci dans tout l'ordinateur : notes.hotkeys

```js
// manifest.json : { "id": "touches", "type": "hotkey", "label": "Raccourci", "default": "alt+shift+k" }
notes.hotkeys.bind("touches", () => fen.toggle(), { changed: (texte) => {} });   // texte : « Alt+Maj+K », ou ""
```

Marche dans n'importe quel logiciel tant que Notes est ouverte. L'utilisateur le change dans la page de l'extension ; s'il
est déjà pris, Notes le dit. Il est rendu à l'ordinateur quand l'extension s'arrête. Impossible sous Linux avec Wayland :
propose aussi un bouton ou une commande.

### Avant de fermer, et sans mise en veille

`notes.window.onClosing(async () => false)` : appelée avant que Notes se ferme ; `false` = rester ouvert (demande d'abord à l'utilisateur).
`const eveil = notes.keepAwake(); … eveil.dispose();` : l'ordinateur ne se met pas en veille tout seul entre-temps.

### Sons à côté d'une note : notes.audio

| Fonction | Rôle |
| --- | --- |
| `create(nom)` | Fichier `.mp3` vide dans `audio/`, à côté de la note ouverte : `{ noteId, src }` (`src` va dans un lien `wiki:`). Refusé pour une note verrouillée. |
| `append(son, octets)` | Ajoute un `Uint8Array` à la fin ; renvoie la taille. |
| `info(noteId, [src])` | `[{ src, path, size, table }]`, `null` si le son est introuvable. |
| `read(son)` | Le son, en `Blob`. |
| `saveTable(son, table)` | Petite table gardée à côté : `{ m: [{ t, n, x }] }` ; `x` (du texte) est effacé si la note est verrouillée. |
| `remove(son)` | Met le son dans la Corbeille. |
| `microphone()` | Réserve le micro : `{ dispose() }`, ou `null` s'il sert déjà (dictée…). |
| `openSettings()` | Réglages du micro de Windows. |

`await notes.lib("mp3")` → `{ url }` : fichier à donner à `new Worker` et à `audioWorklet.addModule` (messages décrits en haut de `src/mp3-worker.js`). Nouvelle icône : `record`.

### Bac à sable : notes.sandbox

Ajoute des matières, des outils et des effets au bac à sable de la page d'accueil. Tout se range dans des onglets
(`group`) et disparaît quand l'extension s'arrête.

```js
const bac = notes.sandbox;
const { M } = bac;                                   // matières de Notes : M.SABLE, M.EAU, M.LAVE…

const { code: miel } = bac.material({
  id: "miel", label: "Miel", colors: ["#d99a2b", "#c98a1c"],   // thème sombre, thème clair (« #rrggbb »)
  kind: "liquid",                                    // "powder", "liquid", "gas" ou "solid"
  density: 14, slow: true,                           // eau 10, sable 20, lave 25 ; `steep` : tas plus raide
  step(i, w) { return false; },                      // à chaque pas ; `true` = ne pas la faire tomber cette fois
  heat(i, force, w) { w.put(i, M.EAU); return true; },         // touchée par du feu ou de la lave
});

bac.tool({ id: "pousser", label: "Pousser", icon: "wind", hold(p, w) {        // aussi : down, move, up, ghost
  const i = p.y * w.WW + p.x;                        // p = { x, y, dx, dy, size, material }
  if (w.loose(w.cell[i])) w.push(i, 2, -1);          // la case s'envole
} });
bac.effect({ id: "bruine", label: "Bruine", icon: "rain", step(w) { /* à chaque pas, tant qu'il est allumé */ } });
bac.action({ id: "tourner", label: "Retourner", icon: "flip", undo: true, run: (w) => w.flip() });
bac.onHeat("SABLE", (i, force, w) => false);         // une matière de Notes réagit autrement à la chaleur
```

Le monde `w` : `w.cell[i]` = la matière de la case `i`, `i + 1` celle d'à côté, `i + w.WW` celle du dessous ; `w.wall[i]` =
hors du bac ; `w.aux[i]` = un nombre à toi (0 à 255) par case. Change une case avec `w.put(i, matière, aux)` ou
`w.swap(i, j)`, jamais directement. Aussi : `w.wake(i)` (à recalculer au pas suivant), `w.push`, `w.blast(x, y, rayon)`,
`w.heat(i, force)`, `w.flame(i)`, `w.rnd()`, `w.tick`. Et `bac.view()`, `bac.open()`, `bac.time({ pause, speed })`,
`bac.picture()` (PNG), `bac.savePicture(titre)`.

Le bac ne calcule plus rien quand tout est immobile : une matière qui doit continuer à agir appelle `w.wake(i)`, et
seulement tant qu'il lui reste quelque chose à faire. 12 matières d'extension au plus, toutes extensions comprises.

### Entre extensions : notes.share

```js
notes.share.provide({ matieres: () => ["Maths"] });        // ce que ton extension met à disposition
const m = notes.share.get("neoofix.moyennes");             // null si elle n'est pas là : vérifie toujours
if (m) m.ajouterNote({ matiere: "Maths", titre: "Chapitre 3", date: "2026-12-20", coef: "2" });
```

| Extension | Ce qu'elle partage |
| --- | --- |
| `neoofix.moyennes` | `matieres()`, `annee()`, `ajouterNote({ matiere, titre, date, coef, type })`, `dejaNotee({ matiere, titre, date })` |
| `neoofix.agenda` | `ajouter({ type: "devoir" ou "examen", matiere, titre, date })` |
| `neoofix.fiches` | `branches()` (à faire aujourd'hui et total), `reviser(branche)` |
| `neoofix.claude` | `pret()`, `requete(corps, { nom, signal, beta })` : une demande à l'API avec la clé de l'utilisateur, **après son accord**. La clé n'est jamais donnée. |
| `neoofix.agenda` (suite) | `entre(du, au, { cours })`, `cocher(id)`, `deplacer(id, date)`, `voir(id, date)` |
| `neoofix.journal` | `jours([dates])` (celles qui ont leur note), `ouvrir(date)`, `ajouter(blocs)` : à la fin de la note d'aujourd'hui, créée s'il le faut |
| `neoofix.calendrier` | `ajouter({ titre, date, heure, a, fin, texte })`, `ouvrir(date)` |

Ne partage jamais une clé ou un mot de passe : toutes les extensions peuvent lire ce que tu mets ici.

### Extraits de code : notes.snippets

```js
notes.snippets.add("python", {
  lire: "with open(\"$0\", encoding=\"utf-8\") as f:\n\ttexte = f.read()",
});
```

Le langage : `python`, `js`, `ts`, `html`, `css`, `java`, `c`, `cpp`, `cs`, `go`, `rust`, `php`… (ou l'extension
d'un fichier, comme `py`). `$0` est la place du curseur, `\t` une indentation, `\n` un retour à la ligne.
L'extrait apparaît dans les suggestions quand on tape son nom.

### Modèles de projet : notes.templates

```js
notes.templates.add({
  id: "script",
  name: "Mon script Python",
  lang: "py",
  description: "Un script prêt à lancer",
  fields: [
    { id: "auteur", label: "Auteur", default: "Moi" },
    { id: "version", label: "Python", options: ["3.13", "3.12"], default: "3.13" },
  ],
  files: (v) => ({
    "main.py": `# par ${v.auteur}\nprint("Bonjour depuis ${v.nom} !")\n`,
    ".notes/projet.json": JSON.stringify({ commandes: [{ nom: "Lancer", cmd: "python -u main.py", outils: ["python"] }] }),
  }),
  open: "main.py",
});
```

`files(v)` reçoit les champs remplis, plus `v.nom` (nom du projet), `v.ident` (nom utilisable en code)
et `v.paquet`. Il renvoie `{ "chemin/du/fichier": "contenu" }`. `open` : fichier ouvert après la création.
`.notes/projet.json` donne les commandes du bouton **Lancer le projet** (F6).
Un modèle sans code (des notes et des dossiers) peut ajouter `group: "notes"` : il est alors rangé dans la
section « Notes et organisation » de la fenêtre « Nouveau projet » (sinon : « Programmation »).

**Modèle de note** : `addNote` ajoute une ligne à la fenêtre « Nouvelle note » (section « Modèles de note »).

```js
notes.templates.addNote({
  id: "courses", name: "Liste de courses", description: "Par rayon", icon: "fileText", color: "#e0607e",
  async create({ name, dir }) {   // dir : dossier du projet (et name : le nom tapé), ou null hors projet
    const blocks = await notes.notes.parse("- [ ] ");
    if (dir) await notes.notes.createFile(notes.fs.join(dir, `${name}.md`), { blocks });
    else await notes.notes.create({ title: "Courses", blocks });
  },
});
```

### Outils à télécharger : notes.tools

Pour un compilateur ou un programme livré en archive .zip (Notes le télécharge, le range dans son dossier
et l'ajoute au PATH des commandes) :

```js
notes.tools.add({
  id: "maven",
  name: "Maven",
  langs: "Projets Java",
  url: "https://archive.apache.org/dist/maven/maven-3/3.9.9/binaries/apache-maven-3.9.9-bin.zip",
  bin: "apache-maven-3.9.9/bin",   // dossier des programmes dans l'archive
  exes: ["mvn"],                    // programmes (pour savoir s'il est déjà installé)
});
```

L'outil apparaît dans **Paramètres › Programmation** et est proposé quand une commande en a besoin.

### Fenêtre transparente : notes.window

Rend les fonds de la fenêtre de Notes en partie transparents (on voit le bureau derrière) et, sous Windows,
met un effet derrière la fenêtre. Tous les fonds de l'appli (barre latérale, zone de la note, barres d'outils,
boutons, onglets, éditeur de code, console…) deviennent transparents, avec les couleurs du thème : le texte,
les menus, les bulles et les fenêtres de Notes restent opaques. Ça marche avec tous les thèmes : les variables
`--bg`, `--side`, `--surface`, `--surface-2`, `--surface-3` et `--code-bg` deviennent transparentes dans
`<body>` ; leurs valeurs opaques restent dans `--o-bg`, `--o-side`… (pratique pour un panneau d'extension
qui doit rester opaque).

```js
notes.window.setOpacity(0.85);          // ou 85 (pourcentage) ; de 0.3 à 1 (1 = opaque)
await notes.window.setEffect("mica");   // "none", "mica", "acrylic" ou "blur"
notes.window.onFocusChange((auPremierPlan) => { /* … */ });
```

| Nom | Rôle |
| --- | --- |
| `setOpacity(valeur)` | Opacité des fonds : de `0.3` (très transparent) à `1` (opaque, comme sans extension). `85` est compris comme 85 %. Renvoie la valeur retenue. |
| `getOpacity()` | Opacité actuelle. |
| `setEffect(nom)` | Effet de Windows derrière la fenêtre : `"none"`, `"mica"` (Windows 11), `"acrylic"` ou `"blur"` (Windows 10 version 1809 et plus). Renvoie une promesse, **rejetée** avec un message clair si Windows ne le permet pas (ex. Mica sous Windows 10). Visible seulement quand l'opacité est sous `1`. |
| `getEffect()` | Effet actuel. |
| `effectsSupported` | `true` sous Windows (les effets sont possibles). |
| `effects` | La liste des effets : `["none", "mica", "acrylic", "blur"]`. |
| `reset()` | Fenêtre opaque et sans effet. |
| `focused()` | `true` si la fenêtre de Notes est au premier plan. |
| `onFocusChange(fonction)` | Appelée avec `true` / `false` quand Notes passe au premier plan ou à l'arrière-plan. Renvoie `{ dispose() }`. |

Il n'y a qu'une fenêtre : si deux extensions changent la transparence, la dernière gagne. Quand l'extension
qui l'a changée en dernier est désactivée, la fenêtre redevient **opaque et sans effet**, toute seule.

## Exemple complet : un compteur de caractères

`manifest.json` :

```json
{
  "id": "moi.compteur",
  "name": "Compteur",
  "version": "1.0.0",
  "author": "Moi",
  "description": "Le nombre de caractères de la note, en haut.",
  "contributes": {
    "settings": [
      { "id": "espaces", "type": "boolean", "label": "Compter les espaces", "default": true }
    ]
  }
}
```

`extension.js` :

```js
const item = notes.statusBar.add({ icon: "type", tooltip: "Caractères" });

function compter() {
  if (!notes.editor.note()) return item.hide();
  let texte = notes.editor.getText();
  if (!notes.settings.get("espaces")) texte = texte.replace(/\s/g, "");
  item.update({ text: `${texte.length} car.`, hidden: false });
}

notes.on("open", compter);
notes.on("change", compter);
notes.settings.onChange(compter);
compter();
```

## Les extensions officielles : de bons exemples

Les extensions livrées avec Notes sont écrites avec cette même API. Installe-les, puis ouvre leur dossier
(bouton dossier dans leur page) pour lire leur code :

- **Pomodoro** : barre d'état, minuteries, réglages, stockage, raccourci clavier, `deactivate`.
- **Statistiques d'écriture** : évènements `open` / `change`, texte de la note, `ui.alert` et `ui.prompt`.
- **Outils Web** : extraits de code, sélection, `ui.pick`, `openUrl`.
- **Thèmes** : `notes.themes`, réglages « choice », `ui.pick` avec aperçu en direct (`preview`).
- **Plugins Minecraft** : modèle de projet, outil téléchargé, commandes qui compilent, fichiers.
- **Fenêtre transparente** : `notes.window`, réglages en liste, raccourcis, indicateur de barre d'état passager.
- **Claude** : panneau (`notes.panels`), fenêtre web (`notes.browser`), appel d'une API en direct
  (`fetch` + flux), sélection et insertion dans la note, stockage d'une clé, `deactivate`.
- **Excalidraw** : éditeur pour un type de fichier (`notes.editors`), bibliothèque chargée depuis un CDN
  dans une `<iframe>` isolée qui parle avec l'extension par `postMessage`, commandes, `notes.fs`.
- **Texte des images (OCR)** : boutons sur les images (`notes.images`), lecture du texte (`notes.ocr`), travail de
  fond annulable, index gardé dans `notes.storage` sans dépasser sa limite, évènement `lock`.
- **Note du jour et modèles** : notes et blocs (`notes.notes`), fenêtres (`notes.ui.dialog`), modèles dans
  « Nouvelle note » (`notes.templates.addNote`), panneau, évènement `start`, fichiers du projet.
- **Moyennes (notes scolaires)** : grande fenêtre à onglets (`notes.ui.dialog`), données complètes dans `notes.storage`
  avec annulation, graphiques SVG, panneau, création d'une note avec des tableaux, export et reprise d'un fichier.
- **Côte à côte** : volet (`notes.side`), lecteur de PDF (`notes.viewers`, `notes.lib`), menus (`notes.menus`).
- **Fiches de révision** : lecture des notes (`notes.notes.texts`), affichage d'un morceau de note avec ses formules (`preview`),
  clavier dans une fenêtre, statistiques, partage avec une autre extension.
- **Devoirs et emploi du temps** : formulaires, notifications à heure fixe (`notes.notify`), lien avec Moyennes et Fiches (`notes.share`).
- **Calendrier** : vue à la place de l'éditeur (`notes.views`), tâches et rappels, glisser, fichiers `.ics`.
- **Note éclair** : `notes.mini`, `notes.hotkeys`, `notes.notes.append`.
- **Enregistrer un cours** : `notes.audio`, `notes.keepAwake`, `notes.window.onClosing`.
- **Bac à sable +** : matières, outils et effets du bac à sable (`notes.sandbox`), réglages lus en direct.
- **draw.io** : éditeur de fichiers (`notes.editors`) dans une `<iframe>` avec `postMessage`, thème suivi,
  message hors connexion, export d'images (`notes.fs.writeBytes`).

Elles sont mises à jour avec Notes : ne modifie pas leurs fichiers (ils seraient remis d'origine),
copie plutôt le dossier sous un autre `id`.

## Partager une extension

1. Mets le dossier de l'extension dans une archive **.zip** (le dossier lui-même, ou son contenu).
2. Envoie l'archive. La personne l'installe avec **Paramètres › Extensions › Installer › Depuis une archive .zip**.

Notes vérifie l'archive (manifeste, fichier principal, chemins qui sortiraient du dossier) et montre un
avertissement avant d'installer une extension qui n'est pas officielle. Pour une **mise à jour**, augmente
`version` : Notes indique la version remplacée et garde les réglages.

## Bonnes habitudes

- Commence le titre de tes commandes par le nom de l'extension (« Mes outils : … ») pour les retrouver dans la palette.
- Écris les textes en français, courts et clairs.
- Vérifie qu'une note est ouverte (`notes.editor.note()`) avant de lire ou d'écrire dedans.
- Utilise `await` avec les fonctions qui renvoient une promesse (fenêtres, fichiers, projet).
- Pas besoin de tout nettoyer : Notes retire tout seul ce que l'extension a ajouté.
