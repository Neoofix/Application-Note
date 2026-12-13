# Notes — guide pour Claude Code

Application de notes pour **Windows**, écrite en **Rust avec Tauri 2**, par Neoofix.
L'utilisateur parle **français** : réponds, commente le code et écris les textes de l'interface en français.

## Structure

- `src-tauri/src/main.rs` : démarrage, commandes Tauri appelées par l'interface (`boot`, `create_note`, `get_note`, `update_note`, `delete_note`, `save_to_desktop`, `open_file_dialog`, `set_settings`, `show_in_folder`, `pick_save_dir`, `open_url`, `default_app_status`, `make_default_app`, `check_update`, `install_update`), instance unique, glisser-déposer, fichier passé au lancement.
- `src-tauri/src/store.rs` : stockage des notes (`data.json` dans le dossier de l'appli), lien note ↔ fichier `.txt`, enregistrement sur le Bureau (OneDrive compris, via `dirs::desktop_dir`), renommage du fichier quand le titre change, rechargement si le `.txt` a été modifié ailleurs.
- `src-tauri/src/txt.rs` : conversion blocs ↔ texte `.txt` avec marqueurs (voir plus bas), et texte brut pour les autres fichiers.
- `src-tauri/src/windows.rs` : « Ouvrir avec Notes » (clés HKCU écrites au démarrage de la version installée), détection et choix de Notes comme appli par défaut des `.txt`, ouverture des liens. La liste `EXTENSIONS` doit rester identique à `src-tauri/windows/hooks.nsh` (nettoyage à la désinstallation).
- `src-tauri/src/update.rs` : mises à jour depuis la dernière release **publiée** du dépôt GitHub (`REPO`), téléchargement puis lancement de l'installeur (`-setup.exe /P /R`, ou `.msi` si Notes est installée dans Program Files). Le dépôt doit être public pour que l'appli lise les releases.
- `src-tauri/src/office/` : documents Microsoft Office et RTF. `docx.rs` (Word), `xlsx.rs` (Excel), `pptx.rs` (PowerPoint), `rtf.rs`, `legacy.rs` (anciens `.doc` / `.xls`, lus seulement : « Enregistrer » crée un `.docx` / `.xlsx`), `mod.rs` (zip, XML, nombres et dates). Principe : chaque bloc garde l'adresse de l'élément d'origine (`src`), et ce qui n'a pas changé est recopié **tel quel** depuis la copie de l'original (`originaux/<id>/` dans le dossier de l'appli). Images, styles, formules, graphiques, animations sont ainsi conservés. Les `.ppt` ne sont pas pris en charge.
- `src/` : interface web sans framework ni build (`index.html`, `style.css`, `main.js`). `main.js` convertit l'éditeur `contenteditable` en blocs (`domToBlocks`) et l'inverse (`blocksToDom`).
- `src/code.js` : éditeur de code (pas de compilateur) pour les fichiers autres que `.txt` et les notes de code : `<textarea>` transparent posé sur un `<pre>` coloré, numéros de ligne, indentation automatique, fermeture des parenthèses, Ctrl+/ (commenter), Alt+↑↓, Ctrl+D, Ctrl+F/H (rechercher/remplacer). Coloration par expressions régulières (`NotesCode.LANGS`), désactivée au-delà de 250 000 caractères.
- `src-tauri/tauri.conf.json` : fenêtre, icônes, installeurs `msi` + `nsis` (en français).
- `.github/workflows/release.yml` : à chaque push sur `main`, compile sur Windows et met le `.msi` et le `-setup.exe` dans une release **brouillon**.

## Modèle de données

Une note contient `blocks` : chaque bloc a un `kind` (`p`, `ul`, `ol` ou `table`), un `align` (`left`, `center` ou `right`) et des `runs` (`text`, `b`, `i`, `u`, `color?`, `size?`, `font?`, `link?`). Un bloc `table` a `rows` (rangées → cellules → runs) et `header`. L'interface envoie des blocs, jamais du HTML.

Documents Office : un bloc a aussi `src` (`d:3`, `d:3.1` pour une ligne après un retour à la ligne, `x:0` tableau d'une feuille Excel, `p:1:2` paragraphe de diapositive, `…:t` titre, `…:s` séparateur) et `lock` (contenu spécial affiché mais non modifiable : image, champ, sommaire…). L'interface les garde dans `data-src` / `data-lock`. Une note a `readonly`, `notice` (bandeau) et `original` (copie de l'original).

Une note pas encore enregistrée peut devenir une note de code : `ext` (ex. `py`) donne l'extension du fichier créé par « Enregistrer » (commande `set_note_ext`).

Seuls les `.txt` utilisent les marqueurs. Les documents Word, Excel, PowerPoint et RTF s'ouvrent dans l'éditeur avec mise en forme. Les autres fichiers (`.md`, `.json`, `.log`…) sont ouverts en **texte brut** comme dans le Bloc-notes : pas de mise en forme, fins de ligne d'origine conservées, UTF-16 lu, fichiers binaires refusés.

## Format des .txt (à garder compatible)

`**gras**`, `*italique*`, `__souligné__`, `[COULEUR:#rrggbb]…[/COULEUR]`, `[TAILLE:24]…[/TAILLE]`, `[POLICE:Nom]…[/POLICE]`, `[LIEN:https://…]…[/LIEN]`, tableaux `| a | b |` (une ligne par rangée, `| --- | --- |` sous l'en-tête), `[CENTRE] ` / `[DROITE] ` en début de ligne, `• ` et `1. ` pour les listes, `\` pour échapper. Lignes en CRLF. L'ancien format Python (`[COLOR:…]`, titre + ligne de `=====`) est encore accepté en lecture.

## Choix voulus par l'utilisateur

- Le mode sombre est activé par défaut.
- Il n'y a **pas** de surlignage ni de couleur de fond : c'est retiré exprès, ne pas le remettre.
- Le message « Merci d'utiliser mon application… Discord Neoofix » s'affiche au 1er lancement puis tous les 10 lancements.
- Le bouton cloche coupe les confirmations et les messages.
- Les boutons de mise en forme s'allument quand ils sont actifs.
- Un fichier n'est créé sur le Bureau (ou le dossier choisi dans les Paramètres) que quand on clique sur « Enregistrer ». Changer de note ou taper du texte ne crée jamais de fichier.
- Paramètres (bouton engrenage, Ctrl+,) en onglets : Général, Apparence, Fichiers, Mises à jour, À propos.

## Commandes

```bash
npm install                        # installe la CLI Tauri
cd src-tauri && cargo test         # tests du format .txt et des fichiers
cargo build                        # sous Linux : libwebkit2gtk-4.1-dev et libgtk-3-dev nécessaires
npm run tauri dev                  # lancer l'appli
npm run tauri build                # créer les installeurs
```

Après chaque changement en Rust, lance `cargo test` et ajoute un test quand tu touches au format `.txt` ou aux documents Office.
Essai sur de vrais documents : `NOTES_OFFICE_DIR=dossier cargo test essai_reel -- --ignored --nocapture` (les fichiers modifiés vont dans `dossier/out`).

## Publier une version

Change `version` dans `src-tauri/tauri.conf.json` **et** `src-tauri/Cargo.toml`, puis pousse sur `main` : le workflow crée le brouillon `vX.Y.Z`. Ensuite, l'utilisateur le publie lui-même depuis l'onglet Releases.
