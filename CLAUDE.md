# Notes — guide pour Claude Code

Application de notes pour **Windows**, écrite en **Rust avec Tauri 2**, par Neoofix.
L'utilisateur parle **français** : réponds, commente le code et écris les textes de l'interface en français.

## Structure

- `src-tauri/src/main.rs` : démarrage, commandes Tauri appelées par l'interface (`boot`, `create_note`, `get_note`, `update_note`, `delete_note`, `save_to_desktop`, `open_file_dialog`, `set_settings`, `show_in_folder`, `pick_save_dir`, `open_url`, `default_app_status`, `make_default_app`, `check_update`, `install_update`, `set_note_md`, `project_*`, `pick_folder`, `open_path_cmd`, `open_external`, `run_code`, `run_stop`, `run_input`, `code_tools`, `install_tool`, `project_create_from`, `project_commands`, `project_run`, `run_shell`, `install_zip_tool`, `tools_present`, `take_pending_tools`, `ext_*`, `fs_*`), instance unique, glisser-déposer, fichier passé au lancement.
- `src-tauri/src/store.rs` : stockage des notes (`data.json` dans le dossier de l'appli), lien note ↔ fichier `.txt`, enregistrement sur le Bureau (OneDrive compris, via `dirs::desktop_dir`), renommage du fichier quand le titre change, rechargement si le `.txt` a été modifié ailleurs.
- `src-tauri/src/md.rs` : Markdown ↔ blocs (`to_md`, `from_md`), nettoyage d'une note qui passe en Markdown (`clean`) et détection automatique (`detect` : nos marqueurs → format Notes, syntaxe Markdown → Markdown).
- `src-tauri/src/project.rs` : projets = dossiers (à la Obsidian). Liste paresseuse du dossier (dossiers puis fichiers, tri naturel, 5 000 éléments au plus), création de projet (`Documents/Projets Notes`, avec `Accueil.md`, ou depuis un modèle : `create_from_template`), commandes du projet (`.notes/projet.json`, sinon devinées : Cargo.toml, pom.xml, package.json… ; `ensure_config` crée le fichier), nouveaux fichiers de tout type (modèles « Bonjour ! » pour le code), renommer, déplacer (copie + suppression si autre disque), copier / dupliquer (« nom (copie).ext »), supprimer (Corbeille seulement, jamais définitif en douce), recherche dans tout le projet (la recherche dépassée s'arrête : `search_latest` ; `bin`/`obj`/`dist`/`build`… sautés dans un projet de code, ainsi que les `package-lock.json`…), graphe des liens `[[…]]`. Noms tapés dans l'arbre vérifiés par `check_name` (caractères interdits `\ / : * ? " < > |`, noms réservés CON, PRN, COM1…). Gestion des projets : `delete_project` / `rename_project` passent par le garde-fou `check_project_dir` (refuse la racine d'un disque, le dossier personnel, Documents, Bureau, `Projets Notes`, AppData, Windows, Program Files, le dossier de Notes… et tout dossier qui en contient un ; `Protected::system`), `project_info` (nombre de fichiers pour la confirmation).
- `src-tauri/src/ext.rs` : extensions (dossier `extensions/` de l'appli, un `manifest.json` + un fichier JS par extension) : liste, installation (dossier, .zip, officielle), création d'une extension d'exemple (`extensions/exemple.js`), désinstallation. Les extensions officielles sont livrées dans `src-tauri/extensions/` (ex. `minecraft/`) et mises à jour avec Notes (liste `OFFICIAL`).
- `src-tauri/src/run.rs` : exécution du code (bouton Exécuter / F5) : compile si besoin (C, C++, Rust) puis lance le programme, sortie envoyée par les évènements `run-output` / `run-exit`, entrée clavier vers le programme. `TOOLS` = compilateurs/interpréteurs installables avec winget ; les extensions ajoutent des outils téléchargés en .zip (`install_zip_tool`, rangés dans `outils/<id>/`, ajoutés au PATH). `shell_step` lance une ligne de commande (cmd /S /C) pour les commandes de projet. La console de Notes passe par des tuyaux : `Console.Clear`, `ReadKey`… y échouent, donc `start_in_window` lance aussi les étapes dans une vraie fenêtre de console (script `.cmd` écrit par `window_script`, Maj+F5 / Maj+F6, bouton de la console, et proposition automatique quand la sortie montre cette erreur : `NEEDS_WINDOW` dans `console.js`).
- `src-tauri/src/txt.rs` : conversion blocs ↔ texte `.txt` avec marqueurs (voir plus bas), et texte brut pour les autres fichiers.
- `src-tauri/src/windows.rs` : « Ouvrir avec Notes » (clés HKCU écrites au démarrage de la version installée), détection et choix de Notes comme appli par défaut des `.txt`, ouverture des liens. La liste `EXTENSIONS` doit rester identique à `src-tauri/windows/hooks.nsh` (nettoyage à la désinstallation). `hooks.nsh` (UTF-8 avec BOM) ajoute aussi, à la fin de l'installation `-setup.exe` (pas en MSI, ni en mise à jour passive/silencieuse), une page « Programmation » (`NSIS_HOOK_PREFINISHPAGE`, nsDialogs) : cases à cocher des langages (Python, Node.js, GCC, .NET, Java, Go, Plugins Minecraft). Les choix vont dans `HKCU\Software\Neoofix\Notes` : `OutilsAInstaller` (ids séparés par des virgules) et `Langages=fait` (la page ne revient plus). Au lancement, Notes lit et efface `OutilsAInstaller` (`take_pending_tools`) et installe les outils manquants un par un dans la console (`installPending` de `console.js`) ; « minecraft » = Java + extension officielle + Maven. La clé est supprimée à la désinstallation.
- `src-tauri/src/update.rs` : mises à jour depuis la dernière release **publiée** du dépôt GitHub (`REPO`), téléchargement puis lancement de l'installeur (`-setup.exe /P /R`, ou `.msi` si Notes est installée dans Program Files). Le dépôt doit être public pour que l'appli lise les releases.
- `src-tauri/src/office/` : documents Microsoft Office et RTF. `docx.rs` (Word), `xlsx.rs` (Excel), `pptx.rs` (PowerPoint), `rtf.rs`, `legacy.rs` (anciens `.doc` / `.xls`, lus seulement : « Enregistrer » crée un `.docx` / `.xlsx`), `mod.rs` (zip, XML, nombres et dates). Principe : chaque bloc garde l'adresse de l'élément d'origine (`src`), et ce qui n'a pas changé est recopié **tel quel** depuis la copie de l'original (`originaux/<id>/` dans le dossier de l'appli). Images, styles, formules, graphiques, animations sont ainsi conservés. Les `.ppt` ne sont pas pris en charge. Un nouveau `.pptx` part du modèle `office/vierge.pptx` (une diapositive) ; un nouveau `.xlsx`, d'une grille vide.
- `src/` : interface web sans framework ni build (`index.html`, `style.css`, `main.js`). `main.js` convertit l'éditeur `contenteditable` en blocs (`domToBlocks`) et l'inverse (`blocksToDom`).
- `src/types.js` : catalogue des types de fichiers et fenêtre « Nouvelle note » (recherche, les plus utilisés en haut, puis tous les types).
- `src/console.js` : console d'exécution (sortie, entrée, arrêt) et liste des outils dans Paramètres › Programmation.
- `src/modeles.js` : modèles de projet par langage (Python, Node.js, TypeScript, site web, C, C++, C#, Java, Rust, Go, PHP, PowerShell) : tous les fichiers pour compiler et `.notes/projet.json` avec les commandes. Testés pour de vrai (sauf C# et PowerShell).
- `src/extensions.js` : chargement des extensions (`new Function("notes", code)`), objet `notes` donné aux extensions (commands, snippets, templates, tools, editor, project, fs, ui, storage, on), palette de commandes (Ctrl+Maj+P) et onglet Paramètres › Extensions.
- `src/projet.js` : onglet Projets de la barre latérale (arborescence, menu clic droit, glisser pour déplacer — Ctrl pour copier —, couper / copier / coller / dupliquer, clavier : flèches, Entrée, F2, Suppr, Ctrl+C/X/V/D), fichiers glissés depuis l'Explorateur sur l'arbre = copiés dans le dossier visé (`project_drop_target` côté Rust, évènement `project-imported`) et dossier déposé ailleurs = ouvert comme projet, arbre actualisé au retour dans la fenêtre et après une commande (dossiers ouverts, sélection et défilement gardés), fichier ouvert révélé dans l'arbre. Menu du projet (nom en haut, ou clic droit sur un projet récent) : renommer, ouvrir dans l'Explorateur, copier le chemin, commandes du projet, fermer, « Supprimer le projet… » (fenêtre à deux choix : « Retirer de la liste » ou « Supprimer le dossier » → Corbeille). Projets récents avec × (retirer) et dossiers introuvables signalés. Recherche dans le projet, liens retour sous la note, graphe. Fenêtre « Nouveau projet » (choix du modèle) et bouton « Lancer le projet » (F6). Chargé en dernier : il appelle `start()`.
- `src/code.js` : éditeur de code (pas de compilateur) pour les fichiers autres que `.txt` et les notes de code : `<textarea>` transparent posé sur un `<pre>` coloré, numéros de ligne, indentation automatique, fermeture des parenthèses, Ctrl+/ (commenter), Alt+↑↓, Ctrl+D, Ctrl+F/H (rechercher/remplacer). Coloration par expressions régulières (`NotesCode.LANGS`), désactivée au-delà de 250 000 caractères. Suggestions pendant la frappe (mots-clés, modèles `SNIPPETS`, mots du fichier ; Ctrl+Espace), réglables dans les Paramètres.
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
- Les notes d'un projet (ouvert ou dans la liste des projets récents : `inAnyProject`) n'apparaissent pas dans l'onglet Notes, seulement dans l'onglet Projets. Retirer un projet de la liste fait oublier ses notes à Notes (les fichiers restent) ; fermer ou changer de projet ferme la note du projet affichée.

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
