# Notes — guide pour Claude Code

Application de notes pour **Windows**, écrite en **Rust avec Tauri 2**, par Neoofix.
L'utilisateur parle **français** : réponds, commente le code et écris les textes de l'interface en français.

## Structure

- `src-tauri/src/main.rs` : démarrage, commandes Tauri appelées par l'interface (`boot`, `create_note`, `get_note`, `update_note`, `delete_note`, `save_to_desktop`, `open_file_dialog`, `set_settings`, `show_in_folder`, `pick_save_dir`, `open_url`, `default_app_status`, `make_default_app`, `check_update`, `install_update`, `set_note_md`, `project_*`, `pick_folder`, `open_path_cmd`, `open_external`, `run_code`, `run_stop`, `run_input`, `run_eof`, `run_resolve`, `code_tools`, `install_tool`, `project_create_from`, `project_commands`, `project_run`, `run_shell`, `install_zip_tool`, `tools_present`, `take_pending_tools`, `ext_*`, `fs_*`), instance unique, glisser-déposer, fichier passé au lancement.
- `src-tauri/src/store.rs` : stockage des notes (`data.json` dans le dossier de l'appli), lien note ↔ fichier `.txt`, enregistrement sur le Bureau (OneDrive compris, via `dirs::desktop_dir`), renommage du fichier quand le titre change, rechargement si le `.txt` a été modifié ailleurs.
- `src-tauri/src/md.rs` : Markdown ↔ blocs (`to_md`, `from_md`), nettoyage d'une note qui passe en Markdown (`clean`) et détection automatique (`detect` : nos marqueurs → format Notes, syntaxe Markdown → Markdown).
- `src-tauri/src/project.rs` : projets = dossiers (à la Obsidian). Liste paresseuse du dossier, création de projet (`Documents/Projets Notes`, avec `Accueil.md`, ou depuis un modèle : `create_from_template`), commandes du projet (`.notes/projet.json`, sinon devinées : Cargo.toml, pom.xml, package.json…), nouveaux fichiers de tout type (modèles « Bonjour ! » pour le code), renommer, déplacer, supprimer (corbeille), recherche dans tout le projet, graphe des liens `[[…]]`.
- `src-tauri/src/ext.rs` : extensions (dossier `extensions/` de l'appli, un `manifest.json` + un fichier JS par extension) : liste, installation (dossier, .zip, officielle), création d'une extension d'exemple (`extensions/exemple.js`), désinstallation. Les extensions officielles sont livrées dans `src-tauri/extensions/` (ex. `minecraft/`) et mises à jour avec Notes (liste `OFFICIAL`).
- `src-tauri/src/run.rs` : exécution du code (bouton Exécuter / F5) : `plan` choisit les étapes selon l'extension et le dossier (C/C++ avec les autres `.c`/`.cpp` sans `main` et `include/`, Cargo.toml → `cargo run`, `.csproj` → `dotnet run --project`, Java avec `package` ou plusieurs classes → `javac -d` puis `java -cp`, go.mod → `go run .`, sinon le fichier seul), arguments du programme (`split_args` / `add_program_args`), programme absent → message `MANQUE:` clair ; sous Windows, `cmd`, `dotnet`, PowerShell… sont lancés après `chcp 65001` (sortie en UTF-8) ; `resolve` retrouve un fichier cité dans une erreur (liens `fichier:ligne` de la console) ; `close_input` (Ctrl+Z dans la console) ferme l'entrée du programme. Compile si besoin puis lance le programme, sortie envoyée par les évènements `run-output` / `run-exit`, entrée clavier vers le programme. `TOOLS` = compilateurs/interpréteurs installables avec winget ; les extensions ajoutent des outils téléchargés en .zip (`install_zip_tool`, rangés dans `outils/<id>/`, ajoutés au PATH). `shell_step` lance une ligne de commande (cmd /S /C) pour les commandes de projet. La console de Notes passe par des tuyaux : `Console.Clear`, `ReadKey`… y échouent, donc `start_in_window` lance aussi les étapes dans une vraie fenêtre de console (script `.cmd` écrit par `window_script`, Maj+F5 / Maj+F6, bouton de la console, et proposition automatique quand la sortie montre cette erreur : `NEEDS_WINDOW` dans `console.js`).
- `src-tauri/src/txt.rs` : conversion blocs ↔ texte `.txt` avec marqueurs (voir plus bas), et texte brut pour les autres fichiers.
- `src-tauri/src/windows.rs` : « Ouvrir avec Notes » (clés HKCU écrites au démarrage de la version installée), détection et choix de Notes comme appli par défaut des `.txt`, ouverture des liens. La liste `EXTENSIONS` doit rester identique à `src-tauri/windows/hooks.nsh` (nettoyage à la désinstallation). `hooks.nsh` (UTF-8 avec BOM) ajoute aussi, à la fin de l'installation `-setup.exe` (pas en MSI, ni en mise à jour passive/silencieuse), une page « Programmation » (`NSIS_HOOK_PREFINISHPAGE`, nsDialogs) : cases à cocher des langages (Python, Node.js, GCC, .NET, Java, Go, Plugins Minecraft). Les choix vont dans `HKCU\Software\Neoofix\Notes` : `OutilsAInstaller` (ids séparés par des virgules) et `Langages=fait` (la page ne revient plus). Au lancement, Notes lit et efface `OutilsAInstaller` (`take_pending_tools`) et installe les outils manquants un par un dans la console (`installPending` de `console.js`) ; « minecraft » = Java + extension officielle + Maven. La clé est supprimée à la désinstallation.
- `src-tauri/src/update.rs` : mises à jour depuis la dernière release **publiée** du dépôt GitHub (`REPO`), téléchargement (fichier `.part` dans `%TEMP%\notes-mise-a-jour`, renommé seulement si complet et de la bonne taille, supprimé si coupé ; délais d'attente ; erreurs réseau en français : `net_error`) puis lancement de l'installeur (`-setup.exe /P /R`, ou `.msi` si Notes est installée dans Program Files). Le dépôt doit être public pour que l'appli lise les releases.
- `src-tauri/src/office/` : documents Microsoft Office et RTF. `docx.rs` (Word), `xlsx.rs` (Excel), `pptx.rs` (PowerPoint), `rtf.rs`, `legacy.rs` (anciens `.doc` / `.xls`, lus seulement : « Enregistrer » crée un `.docx` / `.xlsx`), `mod.rs` (zip, XML, nombres et dates). Principe : chaque bloc garde l'adresse de l'élément d'origine (`src`), et ce qui n'a pas changé est recopié **tel quel** depuis la copie de l'original (`originaux/<id>/` dans le dossier de l'appli). Images, styles, formules, graphiques, animations sont ainsi conservés. Les `.ppt` ne sont pas pris en charge. Un nouveau `.pptx` part du modèle `office/vierge.pptx` (une diapositive) ; un nouveau `.xlsx`, d'une grille vide.
- `src/` : interface web sans framework ni build (`index.html`, `style.css`, `main.js`). `main.js` convertit l'éditeur `contenteditable` en blocs (`domToBlocks`) et l'inverse (`blocksToDom`).
- `src/types.js` : catalogue des types de fichiers et fenêtre « Nouvelle note » (recherche, les plus utilisés en haut, puis tous les types).
- `src/console.js` : console d'exécution : couleurs ANSI (fond ignoré), `\r` (barres de progression), liens cliquables `fichier:ligne` (Python, Node, GCC, rustc, dotnet, Java, Go… → `openLocation`) et erreurs marquées dans la marge de l'éditeur (`code.setErrors`), durée et raison de fin (code NTSTATUS), historique ↑/↓ de l'entrée, Ctrl+Z (fin de l'entrée), Ctrl+C (arrêt), arguments par fichier (bouton réglages, `notes.arguments`), copier la sortie. Réglages IDE (`notes.ide` : effacer la console à chaque lancement ; `notes.code` : retour à la ligne, zoom) et liste des outils dans Paramètres › Programmation.
- `src/modeles.js` : modèles de projet par langage (Python, Node.js, TypeScript, site web, C, C++, C#, Java, Rust, Go, PHP, PowerShell) : tous les fichiers pour compiler et `.notes/projet.json` avec les commandes. Testés pour de vrai (sauf C# et PowerShell).
- `src/extensions.js` : chargement des extensions (`new Function("notes", code)`), objet `notes` donné aux extensions (commands, snippets, templates, tools, editor, project, fs, ui, storage, on), palette de commandes (Ctrl+Maj+P) et onglet Paramètres › Extensions.
- `src/projet.js` : onglet Projets de la barre latérale (arborescence, menu clic droit, glisser pour déplacer, F2, Suppr), recherche dans le projet, liens retour sous la note, graphe. Fenêtre « Nouveau projet » (choix du modèle) et bouton « Lancer le projet » (F6). Chargé en dernier : il appelle `start()`.
- `src/code.js` : éditeur de code (pas de compilateur) pour les fichiers autres que `.txt` et les notes de code : `<textarea>` transparent posé sur un `<pre>` coloré, numéros de ligne, indentation automatique, fermeture des parenthèses, Ctrl+/ (commenter), Alt+↑↓, Ctrl+D, Ctrl+F/H (rechercher/remplacer). Coloration par expressions régulières (`NotesCode.LANGS`, `scan`), incrémentale (seules les lignes changées sont recolorées) et virtualisée (seules les lignes visibles sont dans le `<pre>`), désactivée au-delà de 1 000 000 caractères. Retour à la ligne (Alt+Z), zoom (Ctrl+molette, Ctrl+= / Ctrl+- / Ctrl+0), Ctrl+G (aller à la ligne), Ctrl+L, Ctrl+Entrée, Alt+Maj+↑↓ (copier la ligne), erreurs dans la marge (`setErrors`). Suggestions pendant la frappe (mots-clés, modèles `SNIPPETS`, mots du fichier ; Ctrl+Espace), réglables dans les Paramètres.
- `src-tauri/tauri.conf.json` : fenêtre, icônes, installeurs `msi` + `nsis` (en français).
- `.github/workflows/release.yml` : à chaque push sur `main`, compile sur Windows et met le `.msi` et le `-setup.exe` dans une release **brouillon**.

## Modèle de données

Une note contient `blocks` : chaque bloc a un `kind` (`p`, `ul`, `ol` ou `table`), un `align` (`left`, `center` ou `right`) et des `runs` (`text`, `b`, `i`, `u`, `color?`, `size?`, `font?`, `link?`). Un bloc `table` a `rows` (rangées → cellules → runs) et `header`. L'interface envoie des blocs, jamais du HTML.

Documents Office : un bloc a aussi `src` (`d:3`, `d:3.1` pour une ligne après un retour à la ligne, `x:0` tableau d'une feuille Excel, `p:1:2` paragraphe de diapositive, `…:t` titre, `…:s` séparateur) et `lock` (contenu spécial affiché mais non modifiable : image, champ, sommaire…). L'interface les garde dans `data-src` / `data-lock`. Une note a `readonly`, `notice` (bandeau) et `original` (copie de l'original).

Markdown : une note a `md` (bouton M↓ de la barre d'outils, ou réglage « Nouvelles notes en Markdown »). Les `.md` sont toujours en Markdown ; un `.txt` est détecté à l'ouverture. En Markdown, moins d'options : titres = `size` 32/26/22/18 + gras, code en ligne = police `Consolas`, blocs `src` `md:code[:langage]`, `md:quote`, `md:hr`. Pas de couleur, taille libre, police, souligné ni alignement.

Liens entre notes : `[[Nom]]` / `[[Nom|texte]]`, run `link` = `wiki:Nom`, dans les deux formats. Taper `[[` propose les notes ; la note cherchée est d'abord dans le projet ouvert.

Une note pas encore enregistrée peut devenir une note de code : `ext` (ex. `py`) donne l'extension du fichier créé par « Enregistrer » (commande `set_note_ext`).

Seuls les `.txt` utilisent les marqueurs. Les documents Word, Excel, PowerPoint et RTF s'ouvrent dans l'éditeur avec mise en forme. Les autres fichiers (`.md`, `.json`, `.log`…) sont ouverts en **texte brut** comme dans le Bloc-notes : pas de mise en forme, fins de ligne d'origine conservées, UTF-16 lu, fichiers binaires refusés.

## Format des .txt (à garder compatible)

`**gras**`, `*italique*`, `__souligné__`, `[COULEUR:#rrggbb]…[/COULEUR]`, `[TAILLE:24]…[/TAILLE]`, `[POLICE:Nom]…[/POLICE]`, `[LIEN:https://…]…[/LIEN]`, `[[Note]]`, tableaux `| a | b |` (une ligne par rangée, `| --- | --- |` sous l'en-tête), `[CENTRE] ` / `[DROITE] ` en début de ligne, `• ` et `1. ` pour les listes, `\` pour échapper. Lignes en CRLF. L'ancien format Python (`[COLOR:…]`, titre + ligne de `=====`) est encore accepté en lecture.

## Choix voulus par l'utilisateur

- Le mode sombre est activé par défaut.
- Il n'y a **pas** de surlignage ni de couleur de fond : c'est retiré exprès, ne pas le remettre.
- Le message « Merci d'utiliser mon application… Discord Neoofix » s'affiche au 1er lancement puis tous les 10 lancements.
- Le bouton cloche coupe les confirmations et les messages.
- Les boutons de mise en forme s'allument quand ils sont actifs.
- Un fichier n'est créé sur le Bureau (ou le dossier choisi dans les Paramètres) que quand on clique sur « Enregistrer ». Changer de note ou taper du texte ne crée jamais de fichier.
- Paramètres (bouton engrenage, Ctrl+,) en onglets : Général, Apparence, Fichiers, Programmation, Extensions, Mises à jour, À propos.
- Extension officielle « Plugins Minecraft » (`neoofix.minecraft`) : modèle Paper/Spigot (Maven), Maven téléchargé par Notes, compilation et copie du .jar dans le dossier plugins du serveur. À installer depuis Paramètres › Extensions.
- « Nouvelle note » ouvre toujours le choix du type (barre de recherche, types courants en haut). Dans un projet, le fichier est créé tout de suite dans le dossier du projet (action voulue) ; hors projet, rien n'est créé avant « Enregistrer ».
- Les notes d'un projet ouvert n'apparaissent pas dans l'onglet Notes, seulement dans l'onglet Projets.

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
