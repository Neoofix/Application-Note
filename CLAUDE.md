# Notes — guide pour Claude Code

Application de notes pour **Windows**, écrite en **Rust avec Tauri 2**, par Neoofix.
L'utilisateur parle **français** : réponds, commente le code et écris les textes de l'interface en français.

## Structure

- `src-tauri/src/main.rs` : démarrage, commandes Tauri appelées par l'interface (`boot`, `create_note`, `get_note`, `update_note`, `delete_note`, `save_to_desktop`, `open_file_dialog`, `set_settings`, `show_in_folder`), instance unique, glisser-déposer, fichier passé au lancement.
- `src-tauri/src/store.rs` : stockage des notes (`data.json` dans le dossier de l'appli), lien note ↔ fichier `.txt`, enregistrement sur le Bureau (OneDrive compris, via `dirs::desktop_dir`), renommage du fichier quand le titre change, rechargement si le `.txt` a été modifié ailleurs.
- `src-tauri/src/txt.rs` : conversion blocs ↔ texte `.txt` avec marqueurs (voir plus bas).
- `src/` : interface web sans framework ni build (`index.html`, `style.css`, `main.js`). `main.js` convertit l'éditeur `contenteditable` en blocs (`domToBlocks`) et l'inverse (`blocksToDom`).
- `src-tauri/tauri.conf.json` : fenêtre, icônes, installeurs `msi` + `nsis` (en français).
- `.github/workflows/release.yml` : à chaque push sur `main`, compile sur Windows et met le `.msi` et le `-setup.exe` dans une release **brouillon**.

## Modèle de données

Une note contient `blocks` : chaque bloc a un `kind` (`p`, `ul` ou `ol`), un `align` (`left`, `center` ou `right`) et des `runs` (`text`, `b`, `i`, `u`, `color?`, `size?`, `font?`). L'interface envoie des blocs, jamais du HTML.

## Format des .txt (à garder compatible)

`**gras**`, `*italique*`, `__souligné__`, `[COULEUR:#rrggbb]…[/COULEUR]`, `[TAILLE:24]…[/TAILLE]`, `[POLICE:Nom]…[/POLICE]`, `[CENTRE] ` / `[DROITE] ` en début de ligne, `• ` et `1. ` pour les listes, `\` pour échapper. Lignes en CRLF. L'ancien format Python (`[COLOR:…]`, titre + ligne de `=====`) est encore accepté en lecture.

## Choix voulus par l'utilisateur

- Le mode sombre est activé par défaut.
- Il n'y a **pas** de surlignage ni de couleur de fond : c'est retiré exprès, ne pas le remettre.
- Le message « Merci d'utiliser mon application… Discord Neoofix » s'affiche au 1er lancement puis tous les 10 lancements.
- Le bouton cloche coupe les confirmations et les messages.
- Les boutons de mise en forme s'allument quand ils sont actifs.
- Un fichier n'est créé sur le Bureau que quand on clique sur « Enregistrer ». Changer de note ou taper du texte ne crée jamais de fichier.

## Commandes

```bash
npm install                        # installe la CLI Tauri
cd src-tauri && cargo test         # tests du format .txt et des fichiers
cargo build                        # sous Linux : libwebkit2gtk-4.1-dev et libgtk-3-dev nécessaires
npm run tauri dev                  # lancer l'appli
npm run tauri build                # créer les installeurs
```

Après chaque changement en Rust, lance `cargo test` et ajoute un test quand tu touches au format `.txt`.

## Publier une version

Change `version` dans `src-tauri/tauri.conf.json` **et** `src-tauri/Cargo.toml`, puis pousse sur `main` : le workflow crée le brouillon `vX.Y.Z`. Ensuite, l'utilisateur le publie lui-même depuis l'onglet Releases.
