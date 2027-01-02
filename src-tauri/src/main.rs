// Pas de console noire en version finale sous Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod bug;
mod chiffre;
mod cloud;
mod dictee;
mod export;
mod commun;
mod ensemble;
mod ext;
mod fenetres;
mod git;
mod historique;
mod images;
mod lecteur;
mod importer;
mod kanban;
mod md;
mod mini;
mod obsidian;
mod ocr;
mod office;
mod partage;
mod perso;
mod project;
mod rappels;
mod run;
mod sauvegarde;
mod store;
mod taches;
mod tags;
mod telephone;
mod textes;
mod txt;
mod update;
mod web;
mod windows;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, State, Theme, WebviewWindow, WindowEvent};
use tauri_plugin_dialog::DialogExt;

use store::{Note, Settings, Store};
use txt::Block;

type Db = Mutex<Store>;

#[derive(Default)]
struct Startup {
    /// Note ouverte via un fichier passé au lancement ("Ouvrir avec Notes").
    opened: Mutex<Option<u64>>,
    /// Ou fichier à montrer dans le lecteur (PDF, image…).
    file: Mutex<Option<String>>,
    welcome: Mutex<bool>,
    /// Visite guidée à montrer : "first" (tout premier lancement) ou "update" (nouvelle version).
    tour: Mutex<Option<&'static str>>,
    /// L'interface a appelé `boot` : un fichier ouvert depuis le Finder (macOS) peut lui être envoyé,
    /// et les rappels manqués pendant que Notes était fermée lui sont montrés.
    booted: Mutex<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Boot {
    notes: Vec<Note>,
    /// Notes dans la corbeille.
    trash: Vec<Note>,
    /// data.json était abîmé : les notes viennent de la copie de secours.
    recovered: bool,
    settings: Settings,
    welcome: bool,
    /// Visite guidée à montrer : "first" (tout premier lancement), "update" (nouvelle version) ou rien.
    tour: Option<&'static str>,
    opened: Option<u64>,
    file: Option<String>,
    version: String,
    /// Sous Windows : Notes ouvre-t-elle déjà les .txt ? (None ailleurs)
    default_app: Option<bool>,
    desktop: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DefaultApp {
    supported: bool,
    is_default: bool,
}

#[derive(Serialize)]
struct Saved {
    path: Option<String>,
    unlinked: bool,
    /// Le disque du fichier n'est pas branché : gardé dans Notes, écrit à son retour.
    offline: bool,
    /// Note relue après la création d'un document Office (à réafficher).
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<Note>,
    /// Le fichier avait été modifié ailleurs : copie de cette version (avant d'être réécrit).
    #[serde(skip_serializing_if = "Option::is_none")]
    conflict: Option<String>,
}

fn lock(db: &Db) -> std::sync::MutexGuard<'_, Store> {
    db.lock().unwrap_or_else(|e| e.into_inner())
}

fn persist(store: &Store) -> Result<(), String> {
    // une note verrouillée, supprimée ou oubliée n'est plus partagée
    partage::prune(store);
    store.save().map_err(|e| format!("Impossible d'enregistrer les notes : {e}"))
}

#[tauri::command]
fn boot(db: State<Db>, startup: State<Startup>) -> Boot {
    let store = lock(&db);
    *startup.booted.lock().unwrap() = true;
    Boot {
        notes: store.data.notes.clone(),
        trash: store.data.trash.clone(),
        recovered: store.recovered,
        settings: store.data.settings.clone(),
        welcome: std::mem::take(&mut *startup.welcome.lock().unwrap()),
        tour: startup.tour.lock().unwrap().take(),
        opened: startup.opened.lock().unwrap().take(),
        file: startup.file.lock().unwrap().take(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        default_app: cfg!(windows).then(windows::is_default),
        desktop: dirs::desktop_dir().map(|d| d.to_string_lossy().into_owned()),
    }
}

#[tauri::command]
fn app_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
fn create_note(db: State<Db>, ext: Option<String>) -> Result<Note, String> {
    let mut store = lock(&db);
    let mut note = store.create(ext.as_deref());
    // nouveau fichier de code : un petit programme « Bonjour ! » pour commencer
    if let Some(e) = note.ext.clone().filter(|e| office::Format::from_ext(e).is_none() && e != "md") {
        let code = project::starter_code(&e, "Main");
        if !code.is_empty() {
            note.blocks = txt::from_plain(&code);
            if let Some(n) = store.data.notes.iter_mut().find(|n| n.id == note.id) {
                n.blocks = note.blocks.clone();
            }
        }
    }
    persist(&store)?;
    Ok(note)
}

#[tauri::command]
fn set_note_md(db: State<Db>, id: u64, on: bool) -> Result<Note, String> {
    let mut store = lock(&db);
    let note = store.set_md(id, on)?;
    persist(&store)?;
    Ok(note)
}

/* ------------------------------ projets ------------------------------ */

fn ok_dir(p: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(p);
    if p.is_dir() { Ok(p) } else { Err("Ce dossier n'existe plus.".into()) }
}

// `command(async)` : hors du fil de la fenêtre. Un disque lent, un lecteur réseau absent ou une grosse
// sauvegarde ne doivent pas figer Notes pendant la frappe.
#[tauri::command(async)]
fn project_list(path: String) -> Result<Vec<project::Entry>, String> {
    project::list_dir(&ok_dir(&path)?)
}

#[tauri::command]
fn project_create(name: String, parent: Option<String>) -> Result<String, String> {
    project::create_project(parent.as_deref().map(Path::new), &name).map(|p| p.to_string_lossy().into_owned())
}

/// Coffres Obsidian de cet ordinateur (d'après les réglages d'Obsidian).
#[tauri::command]
async fn obsidian_vaults() -> Vec<obsidian::Vault> {
    tauri::async_runtime::spawn_blocking(obsidian::vaults).await.unwrap_or_default()
}

/// Dossier choisi à la main : coffre Obsidian ?
#[tauri::command]
async fn obsidian_inspect(path: String) -> Result<obsidian::Vault, String> {
    tauri::async_runtime::spawn_blocking(move || obsidian::inspect(Path::new(&path))).await.map_err(|e| e.to_string())?
}

/// Copie complète d'un coffre dans Documents › Projets Notes (progression : évènement `obsidian-copy`).
#[tauri::command]
async fn obsidian_copy(app: AppHandle, path: String) -> Result<obsidian::Copied, String> {
    tauri::async_runtime::spawn_blocking(move || obsidian::copy_vault(Path::new(&path), None, &mut |p| {
        let _ = app.emit("obsidian-copy", p);
    }))
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn obsidian_cancel() {
    obsidian::CANCEL.store(true, std::sync::atomic::Ordering::SeqCst);
}

/* ------------------------------ sauvegardes (voir sauvegarde.rs) ------------------------------ */

/// Réglages et état des sauvegardes.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BackupStatus {
    config: sauvegarde::Config,
    running: Option<sauvegarde::Progress>,
}

#[tauri::command]
fn backup_status(db: State<Db>) -> BackupStatus {
    BackupStatus { config: sauvegarde::load_config(lock(&db).app_dir()), running: sauvegarde::running() }
}

#[tauri::command]
fn backup_set(db: State<Db>, choices: sauvegarde::Choices) -> Result<sauvegarde::Config, String> {
    let dir = lock(&db).app_dir().to_path_buf();
    sauvegarde::set_choices(&dir, choices)
}

/// Fin d'une sauvegarde (évènement `backup-done`).
#[derive(Clone, Serialize)]
struct BackupDone {
    /// Demandée par « Sauvegarder maintenant ».
    manual: bool,
    done: Option<sauvegarde::Done>,
    error: Option<String>,
}

/// Lance une sauvegarde dans un fil à part ; faux si une autre est déjà en cours.
fn spawn_backup(app: AppHandle, tz: i64, manual: bool) -> bool {
    let Some(busy) = sauvegarde::Busy::take() else { return false };
    std::thread::spawn(move || {
        let res = sauvegarde::backup(
            &app.state::<Db>(),
            tz,
            &mut |p| {
                let _ = app.emit("backup-progress", p);
            },
            &sauvegarde::CANCEL,
        );
        drop(busy);
        let _ = app.emit("backup-done", BackupDone { manual, error: res.as_ref().err().cloned(), done: res.ok() });
    });
    true
}

/// « Sauvegarder maintenant ». `tz` = `Date.getTimezoneOffset()`.
#[tauri::command]
fn backup_now(app: AppHandle, tz: i64) -> Result<(), String> {
    if spawn_backup(app, tz, true) { Ok(()) } else { Err("Une sauvegarde ou une restauration est déjà en cours.".into()) }
}

/// Appelée de temps en temps par l'interface : sauvegarde si c'est l'heure.
#[tauri::command]
fn backup_tick(app: AppHandle, db: State<Db>, tz: i64) -> bool {
    let config = sauvegarde::load_config(lock(&db).app_dir());
    sauvegarde::due(&config, store::now_ms(), tz) && spawn_backup(app, tz, false)
}

#[tauri::command]
fn backup_cancel() {
    sauvegarde::CANCEL.store(true, std::sync::atomic::Ordering::SeqCst);
}

/// Sauvegardes trouvées dans `dir` (ou le dossier des réglages).
#[tauri::command]
async fn backup_list(app: AppHandle, dir: Option<String>) -> Result<Vec<sauvegarde::Found>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let app_dir = lock(&app.state::<Db>()).app_dir().to_path_buf();
        sauvegarde::list(&app_dir, dir.as_deref().map(Path::new))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn backup_preview(app: AppHandle, path: String) -> Result<sauvegarde::Preview, String> {
    tauri::async_runtime::spawn_blocking(move || sauvegarde::preview(&app.state::<Db>(), Path::new(&path))).await.map_err(|e| e.to_string())?
}

/// Restaure (progression : `backup-progress`). Après « tout remplacer », l'interface se recharge.
#[tauri::command]
async fn backup_restore(app: AppHandle, window: WebviewWindow, request: sauvegarde::Request, tz: i64) -> Result<sauvegarde::Restored, String> {
    let busy = sauvegarde::Busy::take().ok_or("Une sauvegarde est en cours : attends qu'elle se termine.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _busy = busy;
        let res = sauvegarde::restore(
            &app.state::<Db>(),
            &request,
            tz,
            &mut |p| {
                let _ = app.emit("backup-progress", p);
            },
            &sauvegarde::CANCEL,
        );
        if res.as_ref().is_ok_and(|r| r.replaced) {
            // réglages de la sauvegarde : ceux qui touchent la fenêtre s'appliquent tout de suite
            let settings = lock(&app.state::<Db>()).data.settings.clone();
            let _ = window.set_theme(Some(if settings.dark { Theme::Dark } else { Theme::Light }));
            #[cfg(any(windows, target_os = "macos"))]
            {
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || set_tray(&handle, settings.tray));
            }
        }
        res
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Dossiers cloud (OneDrive, Google Drive, Dropbox, iCloud, Synology Drive…) et lecteurs réseau trouvés.
#[tauri::command]
async fn cloud_places() -> Vec<cloud::Place> {
    cloud::places()
}

/// Connexion au dossier partagé d'un NAS (Synology, UGREEN…) : Windows demande le mot de passe.
#[tauri::command]
async fn cloud_connect_nas(window: WebviewWindow, address: String) -> Result<String, String> {
    #[cfg(windows)]
    let owner = window.hwnd().map(|h| h.0 as *mut core::ffi::c_void).unwrap_or(std::ptr::null_mut());
    #[cfg(not(windows))]
    let owner = {
        let _ = &window;
        std::ptr::null_mut()
    };
    cloud::connect_nas(owner, &address).map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
async fn pick_folder(app: AppHandle, title: String, start: Option<String>) -> Option<String> {
    let mut dialog = app.dialog().file().set_title(title);
    // dossier de départ (cloud, NAS…) : `\\nas` montre les dossiers partagés du NAS
    if let Some(dir) = start.filter(|d| !d.is_empty()) {
        dialog = dialog.set_directory(dir);
    }
    dialog
        .blocking_pick_folder()
        .and_then(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
}

/// Crée un fichier dans le projet et l'ouvre.
#[tauri::command]
fn project_new_file(app: AppHandle, dir: String, name: String, ext: String) -> Result<Note, String> {
    let path = project::create_file(&ok_dir(&dir)?, &name, &ext)?;
    open_path(&app, &path)
}

#[tauri::command]
fn project_new_folder(dir: String, name: String) -> Result<String, String> {
    project::create_folder(&ok_dir(&dir)?, &name).map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
fn project_rename(db: State<Db>, path: String, name: String) -> Result<String, String> {
    let from = PathBuf::from(&path);
    let to = project::rename(&from, &name)?;
    let mut store = lock(&db);
    store.moved(&from, &to);
    persist(&store)?;
    Ok(to.to_string_lossy().into_owned())
}

#[tauri::command]
fn project_move(db: State<Db>, path: String, dir: String) -> Result<String, String> {
    let from = PathBuf::from(&path);
    let to = project::move_into(&from, &ok_dir(&dir)?)?;
    let mut store = lock(&db);
    store.moved(&from, &to);
    persist(&store)?;
    Ok(to.to_string_lossy().into_owned())
}

#[tauri::command]
fn project_delete(app: AppHandle, db: State<Db>, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if p.is_dir() {
        project::check_project_dir(&p, &protected(&app))?;
    }
    project::delete(&p)?;
    let mut store = lock(&db);
    store.forget_under(&p, false);
    persist(&store)
}

#[tauri::command]
async fn project_search(root: String, query: String) -> Result<Vec<project::Hit>, String> {
    let root = ok_dir(&root)?;
    tauri::async_runtime::spawn_blocking(move || project::search_latest(&root, &query)).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn project_graph(root: String) -> Result<project::Graph, String> {
    let root = ok_dir(&root)?;
    tauri::async_runtime::spawn_blocking(move || project::graph(&root)).await.map_err(|e| e.to_string())
}

/// Lien `[[Nom]]` : ouvre la note du projet portant ce nom (None si elle n'existe pas).
#[tauri::command(async)]
fn project_find_note(app: AppHandle, root: String, name: String) -> Result<Option<Note>, String> {
    match project::find_note(&ok_dir(&root)?, &name) {
        Some(p) => open_path(&app, &p).map(Some),
        None => Ok(None),
    }
}

/* --- gestion des projets : supprimer, renommer, copier… --- */

/// Dossiers que Notes refuse de supprimer ou de renommer.
fn protected(app: &AppHandle) -> project::Protected {
    project::Protected::system(app.path().app_data_dir().ok().as_deref())
}

/// Taille d'un projet et garde-fou (fenêtre « Supprimer le projet »).
#[tauri::command]
async fn project_info(app: AppHandle, path: String) -> Result<project::ProjectInfo, String> {
    let prot = protected(&app);
    tauri::async_runtime::spawn_blocking(move || project::project_info(Path::new(&path), &prot)).await.map_err(|e| e.to_string())
}

/// Les dossiers des projets récents existent-ils encore ?
#[tauri::command(async)]
fn project_status(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|p| Path::new(p).is_dir()).collect()
}

/// Retire un projet de Notes ; avec `delete`, son dossier part à la Corbeille.
/// Les notes liées aux fichiers du projet sont oubliées (les fichiers restent sur le disque sinon).
#[tauri::command]
fn project_remove(app: AppHandle, db: State<Db>, path: String, delete: bool) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if delete {
        project::delete_project(&p, &protected(&app))?;
    }
    let mut store = lock(&db);
    store.forget_under(&p, !delete);
    persist(&store)?;
    drop(store);
    commun::root_moved(&p, None);
    Ok(())
}

/// Renomme le dossier d'un projet ; les notes ouvertes suivent.
#[tauri::command]
fn project_rename_root(app: AppHandle, db: State<Db>, path: String, name: String) -> Result<String, String> {
    let from = PathBuf::from(&path);
    let to = project::rename_project(&from, &name, &protected(&app))?;
    let mut store = lock(&db);
    store.moved(&from, &to);
    persist(&store)?;
    drop(store);
    commun::root_moved(&from, Some(&to));
    Ok(to.to_string_lossy().into_owned())
}

/// Copie un fichier ou un dossier dans `dir` (coller, dupliquer).
#[tauri::command]
async fn project_copy(path: String, dir: String) -> Result<String, String> {
    let dir = ok_dir(&dir)?;
    tauri::async_runtime::spawn_blocking(move || project::copy_into(Path::new(&path), &dir).map(|p| p.to_string_lossy().into_owned()))
        .await
        .map_err(|e| e.to_string())?
}

/// Chemin et titre de chaque note (après un renommage ou un déplacement).
#[tauri::command]
fn project_note_paths(db: State<Db>) -> Vec<(u64, Option<String>, String)> {
    lock(&db).data.notes.iter().map(|n| (n.id, n.path.clone(), n.title.clone())).collect()
}

/// `.notes/projet.json` du projet (créé avec les commandes devinées s'il manque).
#[tauri::command]
fn project_config(app: AppHandle, root: String) -> Result<Note, String> {
    let path = project::ensure_config(&ok_dir(&root)?)?;
    open_path(&app, &path)
}

/// Dossier de l'arbre survolé pendant un glisser depuis l'Explorateur : les fichiers
/// déposés y sont copiés au lieu d'être ouverts.
#[derive(Default)]
struct DropTarget(Mutex<Option<String>>);

#[tauri::command]
fn project_drop_target(target: State<DropTarget>, dir: Option<String>) {
    *target.0.lock().unwrap_or_else(|e| e.into_inner()) = dir;
}

#[derive(Serialize, Clone)]
struct Imported {
    dir: String,
    paths: Vec<String>,
    errors: Vec<String>,
}

/* ---------------------------- images et tâches ---------------------------- */

/// Dossier du fichier de la note (ou dossier d'attente si elle n'est pas enregistrée).
fn image_places(db: &Db, id: u64, root: Option<&str>) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let store = lock(db);
    let note = store.data.notes.iter().find(|n| n.id == id).ok_or("Cette note n'existe plus.")?;
    let pending = images::pending_dir(store.app_dir(), id);
    let (dir, base) = images::target(note.path.as_deref().map(Path::new), root.map(Path::new), &pending);
    Ok((dir, base, pending))
}

/// Ajoute une image à une note : `data` (image collée, en base64) ou `file` (fichier déposé ou choisi).
/// Renvoie le chemin à écrire dans le bloc (relatif au dossier de la note).
#[tauri::command]
async fn image_add(db: State<'_, Db>, id: u64, name: String, data: Option<String>, file: Option<String>, root: Option<String>) -> Result<String, String> {
    let bytes = match (data, file) {
        (Some(d), _) => images::decode_base64(&d)?,
        (None, Some(f)) => {
            let len = std::fs::metadata(&f).map_err(|e| format!("Impossible de lire l'image : {e}"))?.len();
            if len > images::MAX_IMAGE {
                return Err("Cette image est trop grande (20 Mo au plus).".into());
            }
            std::fs::read(&f).map_err(|e| format!("Impossible de lire l'image : {e}"))?
        }
        _ => return Err("Aucune image.".into()),
    };
    let (dir, base, _) = image_places(&db, id, root.as_deref())?;
    images::add(&dir, &base, &name, &bytes)
}

/// Image d'une note -> adresse `data:` affichée par l'éditeur.
#[tauri::command]
async fn image_data(db: State<'_, Db>, id: u64, src: String, root: Option<String>) -> Result<String, String> {
    let (_, base, _) = image_places(&db, id, root.as_deref())?;
    let path = images::resolve(&src, &base, root.as_deref().map(Path::new)).ok_or_else(|| format!("Image introuvable : {src}"))?;
    images::data_url(&path)
}

/// Fenêtre « Insérer une image ».
#[tauri::command]
async fn image_pick(app: AppHandle) -> Result<Vec<String>, String> {
    let files = app
        .dialog()
        .file()
        .set_title("Insérer une image")
        .add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp", "svg"])
        .blocking_pick_files()
        .unwrap_or_default();
    Ok(files.into_iter().filter_map(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect())
}

/// Tâches non faites des fichiers .md et .txt d'un projet.
#[tauri::command]
async fn tasks_scan(root: String) -> Result<Vec<taches::TaskHit>, String> {
    let root = PathBuf::from(root);
    if !root.is_dir() {
        return Err("Ce dossier n'existe plus.".into());
    }
    Ok(taches::scan(&root))
}

/// Coche (ou décoche) une tâche directement dans un fichier du projet.
#[tauri::command]
fn task_toggle(path: String, line: usize, raw: String, checked: bool) -> Result<(), String> {
    taches::toggle(Path::new(&path), line, &raw, checked)
}

/* ---------------------------- #tags ---------------------------- */

/// Tags des notes et, si `root` est donné, des fichiers .md / .txt du projet.
#[tauri::command]
async fn tags_scan(db: State<'_, Db>, root: Option<String>) -> Result<tags::TagScan, String> {
    Ok(tags::scan(&tags::note_tags(&db, None), root.as_deref().map(Path::new).filter(|r| r.is_dir())))
}

/// Extraits des tags choisis dans ces notes et ces fichiers.
#[tauri::command]
async fn tags_hits(db: State<'_, Db>, ids: Vec<u64>, paths: Vec<String>, keys: Vec<String>) -> Result<Vec<tags::TagHit>, String> {
    Ok(tags::hits(&tags::note_tags(&db, Some(&ids)), &paths, &keys))
}

/// Renomme, fusionne (`to`) ou supprime (`to` absent) des tags partout. `dry` : compte seulement.
#[tauri::command]
async fn tags_replace(db: State<'_, Db>, root: Option<String>, from: Vec<String>, to: Option<String>, subs: bool, keep_word: bool, dry: bool) -> Result<tags::Outcome, String> {
    let change = tags::Change::new(&from, to.as_deref(), subs, keep_word)?;
    let out = tags::replace(&db, root.as_deref().map(Path::new).filter(|r| r.is_dir()), &change, dry);
    if !dry {
        persist(&lock(&db))?;
    }
    Ok(out)
}

/// Annule le dernier `tags_replace`.
#[tauri::command]
async fn tags_undo(db: State<'_, Db>) -> Result<tags::Outcome, String> {
    let out = tags::undo(&db)?;
    persist(&lock(&db))?;
    Ok(out)
}

/// Tableau Kanban : toutes les tâches du projet `root` et des notes `files`.
#[tauri::command]
async fn kanban_scan(root: Option<String>, files: Vec<String>) -> Result<kanban::Board, String> {
    let root = root.map(PathBuf::from);
    if root.as_deref().is_some_and(|r| !r.is_dir()) {
        return Err("Ce dossier n'existe plus.".into());
    }
    let files: Vec<PathBuf> = files.into_iter().map(PathBuf::from).collect();
    tauri::async_runtime::spawn_blocking(move || kanban::board(root.as_deref(), &files)).await.map_err(|e| e.to_string())
}

/// Change l'état d'une tâche dans son fichier (sa ligne seulement, si elle n'a pas changé).
#[tauri::command]
fn kanban_set(path: String, line: usize, raw: String, state: taches::TaskState) -> Result<(), String> {
    kanban::set(Path::new(&path), line, &raw, state)
}

/// Change le texte d'une tâche dans son fichier ; renvoie le texte écrit.
#[tauri::command]
fn kanban_edit(path: String, line: usize, raw: String, text: String) -> Result<String, String> {
    kanban::edit(Path::new(&path), line, &raw, &text)
}

/// Ajoute une tâche dans une note .md / .txt ; renvoie sa ligne.
#[tauri::command]
fn kanban_add(path: String, text: String, state: taches::TaskState, md: Option<bool>) -> Result<usize, String> {
    kanban::add(Path::new(&path), &text, state, md)
}

/// Note « Tâches » du projet, créée si besoin.
#[tauri::command]
fn kanban_note(root: String) -> Result<String, String> {
    kanban::tasks_note(&ok_dir(&root)?).map(|p| p.to_string_lossy().into_owned())
}

/// Fichiers déposés sur l'arbre d'un projet : copiés dans le dossier visé.
fn import_dropped(app: &AppHandle, dir: &str, paths: &[PathBuf]) {
    let mut out = Imported { dir: dir.to_string(), paths: Vec::new(), errors: Vec::new() };
    for p in paths {
        match project::copy_into(p, Path::new(dir)) {
            Ok(dest) => out.paths.push(dest.to_string_lossy().into_owned()),
            Err(e) => out.errors.push(e),
        }
    }
    let _ = app.emit("project-imported", out);
}

/// Ouvre un fichier de l'arbre dans Notes.
#[tauri::command(async)]
fn open_path_cmd(app: AppHandle, path: String) -> Result<Note, String> {
    open_path(&app, Path::new(&path))
}

/// Ouvre un fichier avec l'application du système (image, PDF…).
#[tauri::command]
fn open_external(path: String) -> Result<(), String> {
    #[cfg(windows)]
    let r = std::process::Command::new("explorer").arg(&path).spawn();
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(&path).spawn();
    #[cfg(not(any(windows, target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(&path).spawn();
    r.map(|_| ()).map_err(|e| format!("Impossible d'ouvrir le fichier : {e}"))
}

/* ------------------------------ exécution ------------------------------ */

fn start_steps(app: &AppHandle, steps: Vec<(PathBuf, Vec<std::ffi::OsString>)>, cwd: PathBuf, path: std::ffi::OsString) {
    let (a, b) = (app.clone(), app.clone());
    app.state::<run::Runner>().start(
        steps,
        cwd,
        path,
        move |o| {
            let _ = a.emit("run-output", o);
        },
        move |e| {
            let _ = b.emit("run-exit", e);
        },
    );
}

/// Ce qui a été lancé : sert à l'interface pour ouvrir les fichiers cités dans les erreurs.
#[derive(Serialize)]
struct RunInfo {
    file: String,
    cwd: String,
    /// Fichier temporaire d'une note pas encore enregistrée.
    temp: bool,
}

/// Lance le code de la note. Une note pas encore enregistrée est lancée depuis un fichier temporaire.
/// `args` : arguments du programme, tapés comme dans une console (`a "b c"`).
/// Copie des notes de code sans fichier, le temps de les lancer (un dossier par note).
fn run_dir() -> PathBuf {
    std::env::temp_dir().join("notes-execution")
}

#[tauri::command]
fn run_code(app: AppHandle, db: State<Db>, id: u64, text: String, fenetre: Option<bool>, args: Option<String>) -> Result<RunInfo, String> {
    let (path, ext, title) = {
        let store = lock(&db);
        let n = store.data.notes.iter().find(|n| n.id == id).ok_or("Cette note n'existe plus.")?;
        if n.sealed.is_some() {
            return Err("Une note verrouillée ne peut pas être lancée : son code serait écrit en clair sur le disque. Retire d'abord le verrou.".into());
        }
        (n.path.clone(), n.ext.clone(), n.title.clone())
    };
    let work = run_dir();
    let (file, temp) = match path.map(PathBuf::from).filter(|p| p.exists()) {
        Some(p) => (p, false),
        None => {
            let ext = ext.unwrap_or_else(|| "txt".into());
            let dir = work.join(id.to_string());
            // un seul fichier dans le dossier (un ancien titre laisserait un 2e fichier, compilé avec)
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).map_err(|e| format!("Impossible de préparer l'exécution : {e}"))?;
            let stem = store::stem_for(&title, &ext);
            let f = dir.join(format!("{stem}.{ext}"));
            std::fs::write(&f, text).map_err(|e| format!("Impossible de préparer l'exécution : {e}"))?;
            (f, true)
        }
    };
    let ext = file.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    let cwd = file.parent().map(Path::to_path_buf).unwrap_or_else(|| work.clone());
    let info = RunInfo { file: file.to_string_lossy().into_owned(), cwd: cwd.to_string_lossy().into_owned(), temp };
    if matches!(ext.as_str(), "html" | "htm" | "svg") {
        return open_external(file.to_string_lossy().into_owned()).map(|_| info);
    }
    let build = work.join("compilation");
    let _ = std::fs::create_dir_all(&build);
    let sys_path = run::fresh_path();
    let mut steps = run::plan(&file, &build, &sys_path)?;
    run::add_program_args(&mut steps, run::split_args(args.as_deref().unwrap_or("")));
    if fenetre == Some(true) {
        let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        run::start_in_window(&steps, &cwd, &sys_path, &name)?;
        return Ok(info);
    }
    start_steps(&app, steps, cwd, sys_path);
    Ok(info)
}

/// Fichier cité dans une erreur de la console (chemin complet, ou None s'il n'existe pas).
#[tauri::command]
async fn run_resolve(cwd: String, file: String) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || run::resolve(Path::new(&cwd), &file).map(|p| p.to_string_lossy().into_owned()))
        .await
        .ok()
        .flatten()
}

/// Fin de l'entrée du programme (Ctrl+Z dans la console).
#[tauri::command]
fn run_eof(runner: State<run::Runner>) -> bool {
    runner.close_input()
}

/* ------------------------------ commandes de projet ------------------------------ */

/// Crée un projet à partir d'un modèle (fichiers déjà remplis par l'interface).
#[tauri::command]
fn project_create_from(name: String, parent: Option<String>, files: std::collections::BTreeMap<String, String>) -> Result<String, String> {
    project::create_from_template(parent.as_deref().map(Path::new), &name, &files).map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
fn project_commands(root: String) -> Result<Vec<project::ProjectCmd>, String> {
    Ok(project::project_commands(&ok_dir(&root)?))
}

/// Vérifie que les outils sont là ; sinon « MANQUE:<id>:… » (l'interface propose de l'installer).
/// `extra` : outils des extensions (identifiant → programmes).
fn check_tools(ids: &[String], extra: &std::collections::HashMap<String, Vec<String>>, path: &std::ffi::OsString) -> Result<(), String> {
    for id in ids {
        let ok = match run::TOOLS.iter().find(|t| t.id == id) {
            Some(t) => t.exes.iter().any(|e| run::which(e, path).is_some()),
            None => run::downloaded(id) || extra.get(id).is_some_and(|exes| exes.iter().any(|e| run::which(e, path).is_some())),
        };
        if !ok {
            let name = run::TOOLS.iter().find(|t| t.id == id).map(|t| t.name).unwrap_or(id);
            return Err(format!("MANQUE:{id}:{name} n'est pas installé."));
        }
    }
    Ok(())
}

/// Lance une commande du projet (numéro dans `project_commands`).
#[tauri::command]
fn project_run(app: AppHandle, root: String, index: usize, extra: std::collections::HashMap<String, Vec<String>>, fenetre: Option<bool>) -> Result<(), String> {
    let root = ok_dir(&root)?;
    let cmd = project::project_commands(&root).into_iter().nth(index).ok_or("Cette commande n'existe plus.")?;
    if let Some(f) = &cmd.ouvrir {
        return open_external(project::command_file(&root, f)?.to_string_lossy().into_owned());
    }
    let line = cmd.cmd.ok_or("Commande vide.")?;
    let path = run::fresh_path();
    check_tools(&cmd.outils, &extra, &path)?;
    if fenetre == Some(true) {
        return run::start_in_window(&[run::shell_step(&line)], &root, &path, &cmd.nom);
    }
    start_steps(&app, vec![run::shell_step(&line)], root, path);
    Ok(())
}

/// Ligne de commande lancée par une extension, dans un dossier (celui du projet en général).
#[tauri::command]
fn run_shell(app: AppHandle, cwd: String, line: String, tools: Vec<String>, extra: std::collections::HashMap<String, Vec<String>>) -> Result<(), String> {
    let cwd = ok_dir(&cwd)?;
    if line.trim().is_empty() {
        return Err("Commande vide.".into());
    }
    let path = run::fresh_path();
    check_tools(&tools, &extra, &path)?;
    start_steps(&app, vec![run::shell_step(&line)], cwd, path);
    Ok(())
}

/// Télécharge un outil d'extension (archive .zip) ; la progression s'affiche dans la console.
#[tauri::command]
fn install_zip_tool(app: AppHandle, tool: run::ZipTool) {
    std::thread::spawn(move || {
        let t0 = std::time::Instant::now();
        let a = app.clone();
        let log = move |text: String| {
            let _ = a.emit("run-output", run::Output { text, err: false, cmd: false });
        };
        let _ = app.emit("run-output", run::Output { text: format!("> Installation de {}\n", tool.name), err: false, cmd: true });
        let code = match run::install_zip_tool(&tool, log) {
            Ok(()) => Some(0),
            Err(e) => {
                let _ = app.emit("run-output", run::Output { text: format!("{e}\n"), err: true, cmd: false });
                Some(1)
            }
        };
        let _ = app.emit("run-exit", run::Exit { code, ms: t0.elapsed().as_millis() as u64, stopped: false });
    });
}

/// Langages cochés dans l'installeur, à installer maintenant (lus une seule fois).
#[tauri::command]
fn take_pending_tools() -> Vec<String> {
    run::take_pending()
}

/// Outils d'extensions présents (téléchargés par Notes ou trouvés dans le PATH).
#[tauri::command]
async fn tools_present(tools: std::collections::HashMap<String, Vec<String>>) -> Vec<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = run::fresh_path();
        tools.into_iter().filter(|(id, exes)| run::downloaded(id) || exes.iter().any(|e| run::which(e, &path).is_some())).map(|(id, _)| id).collect()
    })
    .await
    .unwrap_or_default()
}

/* ------------------------------ extensions ------------------------------ */

fn ext_dir(app: &AppHandle) -> PathBuf {
    app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from(".")).join("extensions")
}

#[derive(Serialize)]
struct ExtList {
    installed: Vec<ext::Ext>,
    /// Catalogue des extensions officielles (installées ou non).
    catalog: Vec<ext::Ext>,
    /// Réglages et données des extensions : { id: { settings, storage } }.
    data: serde_json::Value,
    dir: String,
}

#[tauri::command]
async fn ext_list(app: AppHandle) -> ExtList {
    let dir = ext_dir(&app);
    tauri::async_runtime::spawn_blocking(move || ExtList { installed: ext::list(&dir), catalog: ext::catalog(&dir), data: ext::data_all(&dir), dir: dir.to_string_lossy().into_owned() })
        .await
        .unwrap_or(ExtList { installed: vec![], catalog: vec![], data: serde_json::Value::Null, dir: String::new() })
}

#[tauri::command]
fn ext_install_official(app: AppHandle, id: String) -> Result<ext::Ext, String> {
    ext::install_official(&ext_dir(&app), &id)
}

/// Choisit un dossier ou une archive .zip d'extension (rien n'est installé ici).
#[tauri::command]
async fn ext_pick(app: AppHandle, zip: bool) -> Option<String> {
    let dialog = app.dialog().file().set_title(if zip { "Choisir l'archive de l'extension" } else { "Choisir le dossier de l'extension" });
    let picked = if zip { dialog.add_filter("Extension Notes", &["zip"]).blocking_pick_file() } else { dialog.blocking_pick_folder() };
    picked.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

/// Lit et vérifie l'extension d'un dossier ou d'une archive, pour la montrer avant de l'installer.
#[tauri::command]
async fn ext_inspect(app: AppHandle, path: String) -> Result<ext::Inspect, String> {
    let dir = ext_dir(&app);
    tauri::async_runtime::spawn_blocking(move || ext::inspect(&dir, Path::new(&path))).await.map_err(|e| e.to_string())?
}

/// Installe (ou met à jour) une extension depuis un dossier ou une archive .zip.
#[tauri::command]
async fn ext_install(app: AppHandle, path: String) -> Result<ext::Ext, String> {
    let dir = ext_dir(&app);
    tauri::async_runtime::spawn_blocking(move || ext::install(&dir, Path::new(&path))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn ext_uninstall(app: AppHandle, id: String) -> Result<(), String> {
    ext::uninstall(&ext_dir(&app), &id)
}

#[tauri::command]
fn ext_create(app: AppHandle, name: String) -> Result<String, String> {
    ext::create(&ext_dir(&app), &name).map(|p| p.to_string_lossy().into_owned())
}

/// Enregistre les réglages et données d'une extension.
#[tauri::command]
fn ext_data_set(app: AppHandle, id: String, data: serde_json::Value) -> Result<(), String> {
    ext::data_set(&ext_dir(&app), &id, data)
}

/// Guide « Écrire une extension » (Markdown).
#[tauri::command]
fn ext_guide() -> &'static str {
    ext::GUIDE
}

/* ------------------------------ fichiers (pour les extensions) ------------------------------ */

#[tauri::command]
fn fs_read_text(path: String) -> Result<String, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("Impossible de lire {path} : {e}"))?;
    store::decode_text(&bytes).map_err(|e| format!("Impossible de lire {path} : {e}"))
}

#[tauri::command]
fn fs_write_text(path: String, text: String) -> Result<(), String> {
    if let Some(p) = Path::new(&path).parent() {
        std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, text).map_err(|e| format!("Impossible d'écrire {path} : {e}"))
}

/// Fichier binaire (image exportée par une extension…) : notes.fs.writeBytes.
#[tauri::command]
fn fs_write_bytes(path: String, bytes: Vec<u8>) -> Result<(), String> {
    if let Some(p) = Path::new(&path).parent() {
        std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    std::fs::write(&path, bytes).map_err(|e| format!("Impossible d'écrire {path} : {e}"))
}

#[tauri::command]
fn fs_copy(from: String, to: String) -> Result<(), String> {
    if let Some(p) = Path::new(&to).parent() {
        std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    std::fs::copy(&from, &to).map(|_| ()).map_err(|e| format!("Copie impossible : {e}"))
}

#[tauri::command]
fn fs_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// Contenu d'un fichier binaire (PDF…), sans conversion : notes.fs.readBytes. 300 Mo au plus.
#[tauri::command]
async fn fs_read_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    let fail = |e: std::io::Error| format!("Impossible de lire {path} : {e}");
    if std::fs::metadata(&path).map_err(fail)?.len() > 300 * 1024 * 1024 {
        return Err("Ce fichier est trop lourd (300 Mo au plus).".into());
    }
    std::fs::read(&path).map(tauri::ipc::Response::new).map_err(fail)
}

/// Écrit un fichier (base64) en entier ou pas du tout ; celui qu'il remplace part dans la Corbeille : notes.fs.replaceBytes.
#[tauri::command]
async fn fs_replace_bytes(path: String, data: String) -> Result<(), String> {
    replace_file(Path::new(&path), &images::decode_base64(&data)?)
}

fn replace_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).ok_or("Nom de fichier absent.")?;
    if std::fs::metadata(path).is_ok_and(|m| m.permissions().readonly()) {
        return Err(format!("« {name} » est en lecture seule : enregistre dans une copie."));
    }
    // écrit à côté d'abord : disque plein ou débranché, l'original n'a pas bougé
    let tmp = path.with_file_name(format!("{name}.notes-tmp"));
    let written = std::fs::File::create(&tmp).and_then(|mut f| std::io::Write::write_all(&mut f, bytes).and_then(|_| f.sync_all()));
    let give_up = |m: String| {
        let _ = std::fs::remove_file(&tmp);
        Err(m)
    };
    if let Err(e) = written {
        return give_up(format!("Impossible d'écrire « {name} » : {e}"));
    }
    if path.exists() && !store::send_to_trash(path) {
        return give_up(format!("L'ancien « {name} » n'a pas pu aller dans la Corbeille (fichier ouvert ailleurs, ou disque sans Corbeille) : rien n'a été changé. Enregistre dans une copie."));
    }
    std::fs::rename(&tmp, path).map_err(|e| format!("Impossible de remplacer « {name} » : {e}. Le nouveau fichier est « {} ».", tmp.display()))
}

/// Fenêtre « Ouvrir » pour une extension : notes.ui.pickFile.
#[tauri::command]
async fn pick_file(app: AppHandle, title: String, label: String, extensions: Vec<String>) -> Option<String> {
    let ext: Vec<&str> = extensions.iter().map(String::as_str).collect();
    let mut d = app.dialog().file().set_title(title);
    if !ext.is_empty() {
        d = d.add_filter(label, &ext);
    }
    d.blocking_pick_file().and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

/// Notification du système : notes.notify.
#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    use tauri_plugin_notification::NotificationExt;
    let cut = |s: String, n: usize| s.chars().take(n).collect::<String>();
    app.notification().builder().title(cut(title, 120)).body(cut(body, 400)).show().map_err(|e| e.to_string())
}

/// Texte (Markdown) des notes et des fichiers du projet qui contiennent un de ces mots : notes.notes.texts.
#[tauri::command]
async fn texts_scan(db: State<'_, Db>, root: Option<String>, needles: Vec<String>) -> Result<Vec<textes::Text>, String> {
    let (mut out, known) = {
        let store = lock(&db);
        (textes::from_notes(&store.data.notes, &needles), store.data.notes.iter().filter_map(|n| n.path.clone()).collect::<Vec<_>>())
    };
    if let Some(root) = root.as_deref().map(Path::new).filter(|r| r.is_dir()) {
        out.extend(textes::from_files(root, &needles, &known));
    }
    Ok(out)
}

#[tauri::command]
fn run_stop(runner: State<run::Runner>) -> bool {
    runner.stop()
}

#[tauri::command]
fn run_input(runner: State<run::Runner>, text: String) -> Result<(), String> {
    runner.input(&text)
}

#[tauri::command]
async fn code_tools() -> Vec<run::ToolState> {
    tauri::async_runtime::spawn_blocking(run::tools_state).await.unwrap_or_default()
}

/// Version portable (.zip) d'un outil, utilisée quand winget manque ou échoue.
#[tauri::command]
fn portable_tool(id: String) -> Option<run::ZipTool> {
    run::portable(&id)
}

/// Installe un compilateur / interpréteur avec winget (la progression s'affiche dans la console).
#[tauri::command]
fn install_tool(app: AppHandle, id: String) -> Result<(), String> {
    let path = run::fresh_path();
    let steps = run::install_steps(&id, &path)?;
    start_steps(&app, steps, std::env::temp_dir(), path);
    Ok(())
}

#[tauri::command(async)]
fn get_note(db: State<Db>, id: u64) -> Result<Note, String> {
    let mut store = lock(&db);
    let before = store.link_state(id);
    let note = store.refresh_from_disk(id)?;
    store.touch(id);
    store.history.shown(id);
    // rien de neuf dans son fichier : `data.json` n'est pas réécrit à chaque note ouverte
    if store.link_state(id) != before {
        persist(&store)?;
    }
    Ok(note)
}

/* ------------------------------ rappels ------------------------------ */

/// Met un rappel sur une note (`at` en ms ; None = retirer). `repeat` : "day" ou "week".
#[tauri::command]
fn set_reminder(db: State<Db>, id: u64, at: Option<i64>, repeat: Option<String>) -> Result<Note, String> {
    let remind = at.map(|at| rappels::Reminder::new(at, repeat)).transpose()?;
    let mut store = lock(&db);
    let note = store.set_reminder(id, remind)?;
    persist(&store)?;
    Ok(note)
}

/// La zone de notification est-elle prise en charge (Windows, macOS) ?
#[tauri::command]
fn tray_supported() -> bool {
    cfg!(any(windows, target_os = "macos"))
}

/// Toutes les 20 secondes : rappels arrivés à l'heure, notes verrouillées à refermer.
fn watch(app: AppHandle) {
    // on attend l'interface : un rappel manqué pendant que Notes était fermée lui est aussi montré
    for _ in 0..60 {
        if *app.state::<Startup>().booted.lock().unwrap_or_else(|e| e.into_inner()) {
            break;
        }
        std::thread::sleep(Duration::from_secs(1));
    }
    std::thread::sleep(Duration::from_secs(2));
    loop {
        let now = store::now_ms();
        let (fired, relocked) = {
            let db = app.state::<Db>();
            let mut store = lock(&db);
            let fired = rappels::due(&mut store.data.notes, now);
            if !fired.is_empty() {
                let _ = store.save();
            }
            (fired, store.relock_idle(now))
        };
        for id in relocked {
            let _ = app.emit_to("main", "note-relocked", id);
        }
        if !fired.is_empty() {
            remind(&app, &fired);
        }
        std::thread::sleep(Duration::from_secs(20));
    }
}

/// Notification du système + message dans Notes ; la fenêtre réduite clignote dans la barre des tâches.
fn remind(app: &AppHandle, fired: &[rappels::Fired]) {
    use tauri_plugin_notification::NotificationExt;
    for f in fired {
        let body = if f.missed { "Rappel manqué pendant que Notes était fermée." } else { "Rappel de Notes" };
        let _ = app.notification().builder().title(&f.title).body(body).show();
    }
    let _ = app.emit_to("main", "reminders", fired);
    if let Some(w) = app.get_webview_window("main") {
        if w.is_visible().unwrap_or(false) && (!w.is_focused().unwrap_or(false) || w.is_minimized().unwrap_or(false)) {
            let _ = w.request_user_attention(Some(tauri::UserAttentionType::Informational));
        }
    }
}

/// Fenêtre principale remise au premier plan (icône de la zone de notification…).
fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        fenetres::show_all(app, true);
        let _ = w.set_focus();
    }
}

#[cfg(any(windows, target_os = "macos"))]
const TRAY: &str = "notes";

/// Cache la fenêtre principale si Notes doit rester dans la zone de notification.
#[cfg(any(windows, target_os = "macos"))]
fn hide_to_tray(app: &AppHandle) -> bool {
    let on = app.try_state::<Db>().is_some_and(|db| lock(&db).data.settings.tray);
    if !on || app.tray_by_id(TRAY).is_none() {
        return false;
    }
    // plus de fenêtre : plus d'écoute
    dictee::stop(true);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
        fenetres::show_all(app, false);
    }
    true
}

/// Fenêtre cachée dans la zone de notification : les notes verrouillées ouvertes se referment
/// (l'interface le fait elle-même après avoir enregistré ; ceci au cas où elle ne répondrait pas).
#[cfg(any(windows, target_os = "macos"))]
fn relock_later(app: AppHandle) {
    let _ = std::thread::Builder::new().name("reverrouillage".into()).spawn(move || {
        std::thread::sleep(Duration::from_secs(5));
        let Some(db) = app.try_state::<Db>() else { return };
        let ids = lock(&db).relock_all();
        for id in ids {
            let _ = app.emit_to("main", "note-relocked", id);
        }
    });
}

/// Fermeture de la fenêtre demandée par l'interface (après avoir enregistré) : vrai = Notes reste
/// ouverte dans la zone de notification (fenêtre cachée), l'interface annule alors la fermeture.
#[tauri::command]
fn close_to_tray(app: AppHandle) -> bool {
    #[cfg(any(windows, target_os = "macos"))]
    return hide_to_tray(&app);
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = app;
        false
    }
}

/// Icône de Notes dans la zone de notification (réglage « Garder Notes dans la zone de
/// notification ») : clic = ouvrir, menu = Ouvrir / Quitter. Windows et macOS seulement.
#[cfg(any(windows, target_os = "macos"))]
fn set_tray(app: &AppHandle, on: bool) {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    if !on {
        let _ = app.remove_tray_by_id(TRAY);
        return;
    }
    if app.tray_by_id(TRAY).is_some() {
        return;
    }
    let (Ok(open), Ok(quit)) = (
        MenuItem::with_id(app, "ouvrir", "Ouvrir Notes", true, None::<&str>),
        MenuItem::with_id(app, "quitter", "Quitter Notes", true, None::<&str>),
    ) else {
        return;
    };
    let Ok(menu) = Menu::with_items(app, &[&open, &quit]) else { return };
    let mut b = TrayIconBuilder::with_id(TRAY)
        .tooltip("Notes")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "ouvrir" => show_main(app),
            "quitter" => {
                let _ = lock(&app.state::<Db>()).save();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        b = b.icon(icon.clone());
    }
    let _ = b.build(app);
}

/* -------------------------- notes verrouillées -------------------------- */

#[derive(Serialize)]
struct Sealed {
    note: Note,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
}

/// Verrouille une note avec un mot de passe (Argon2id + AES-256-GCM, voir chiffre.rs).
/// La clé est tirée hors du verrou des données (une demi-seconde environ).
#[tauri::command]
async fn seal_note(app: AppHandle, id: u64, password: String) -> Result<Sealed, String> {
    let db = app.state::<Db>();
    lock(&db).check_sealable(id)?;
    let path = lock(&db).data.notes.iter().find(|n| n.id == id).and_then(|n| n.path.clone());
    if let Some(who) = path.and_then(|p| commun::owner(Path::new(&p))) {
        return Err(format!("Cette note est dans le projet de {who} : la verrouiller la ferait disparaître chez tout le monde. Copie-la ailleurs d'abord."));
    }
    let key = chiffre::new_key(&password, chiffre::COST)?;
    let mut store = lock(&db);
    let sounds = store.sounds(id);
    let (note, warning) = store.seal(id, &key)?;
    // le texte des lignes gardé à côté des sons enregistrés
    audio::forget(&sounds);
    persist(&store)?;
    // l'ancienne copie de secours contenait la note en clair
    store.save_backup().map_err(|e| format!("Impossible de réécrire la copie de secours : {e}"))?;
    drop(store);
    // le reste de ce qui la gardait en clair : annulation des tags, copie lancée (code sans fichier)
    tags::forget_sealed(id);
    let _ = std::fs::remove_dir_all(run_dir().join(id.to_string()));
    Ok(Sealed { note, warning })
}

/// Ouvre une note verrouillée pour cette session (la clé reste en mémoire, dans Notes).
#[tauri::command]
async fn open_sealed_note(app: AppHandle, id: u64, password: String) -> Result<Note, String> {
    let db = app.state::<Db>();
    let bytes = lock(&db).sealed_bytes(id)?;
    let (key, content) = chiffre::open(&password, &bytes)?;
    let mut store = lock(&db);
    let note = store.open_sealed(id, key, &content)?;
    persist(&store)?;
    Ok(note)
}

/// Referme une note verrouillée ouverte (ou toutes, sans `id`).
#[tauri::command]
fn close_sealed_note(db: State<Db>, id: Option<u64>) -> Vec<u64> {
    let mut store = lock(&db);
    match id {
        Some(id) => {
            store.relock(id);
            vec![id]
        }
        None => store.relock_all(),
    }
}

/// On se sert de la note ouverte : le reverrouillage automatique est repoussé.
#[tauri::command]
fn touch_note(db: State<Db>, id: u64) {
    lock(&db).touch(id);
}

/// Retire le verrou (mot de passe demandé) : la note et son fichier redeviennent lisibles.
#[tauri::command]
async fn unseal_note(app: AppHandle, id: u64, password: String) -> Result<Note, String> {
    let db = app.state::<Db>();
    let bytes = lock(&db).sealed_bytes(id)?;
    let (_, content) = chiffre::open(&password, &bytes)?;
    let mut store = lock(&db);
    let note = store.unseal(id, content)?;
    persist(&store)?;
    Ok(note)
}

#[tauri::command(async)]
fn update_note(db: State<Db>, id: u64, title: String, blocks: Vec<Block>) -> Result<Saved, String> {
    let mut store = lock(&db);
    let (path, unlinked) = store.update(id, title, blocks)?;
    persist(&store)?;
    Ok(Saved { path, unlinked, offline: store.is_offline(id), note: None, conflict: store.conflict.take() })
}

#[tauri::command]
fn set_note_ext(db: State<Db>, id: u64, ext: Option<String>) -> Result<Note, String> {
    let mut store = lock(&db);
    let note = store.set_ext(id, ext)?;
    persist(&store)?;
    Ok(note)
}

#[tauri::command]
fn unlock_note(db: State<Db>, id: u64) -> Result<Note, String> {
    let mut store = lock(&db);
    let note = store.unlock(id)?;
    persist(&store)?;
    Ok(note)
}

/// Met la note dans la corbeille (restaurable pendant 30 jours).
#[tauri::command]
/// Met la note dans la corbeille de Notes et son fichier dans la Corbeille de l'ordinateur.
/// Vrai si le fichier y est parti.
fn delete_note(db: State<Db>, id: u64) -> Result<bool, String> {
    let mut store = lock(&db);
    let moved = store.trash(id)?;
    persist(&store)?;
    Ok(moved)
}

#[tauri::command]
fn restore_note(db: State<Db>, id: u64) -> Result<Note, String> {
    let mut store = lock(&db);
    let note = store.restore(id)?;
    persist(&store)?;
    Ok(note)
}

/// Supprime définitivement une note de la corbeille.
#[tauri::command]
fn purge_note(db: State<Db>, id: u64) -> Result<(), String> {
    let mut store = lock(&db);
    store.delete(id);
    persist(&store)
}

#[tauri::command]
fn empty_trash(db: State<Db>) -> Result<(), String> {
    let mut store = lock(&db);
    store.empty_trash();
    persist(&store)
}

#[tauri::command]
fn set_note_pin(db: State<Db>, id: u64, on: bool) -> Result<Note, String> {
    let mut store = lock(&db);
    let note = store.set_pinned(id, on)?;
    persist(&store)?;
    Ok(note)
}

#[tauri::command]
fn duplicate_note(db: State<Db>, id: u64) -> Result<Note, String> {
    let mut store = lock(&db);
    let note = store.duplicate(id)?;
    persist(&store)?;
    Ok(note)
}

/// Le fichier de la note a-t-il été modifié ailleurs ? Si oui, la note rechargée.
#[tauri::command(async)]
fn check_note(db: State<Db>, id: u64) -> Result<Option<Note>, String> {
    let mut store = lock(&db);
    let note = store.reload_if_changed(id)?;
    if note.is_some() {
        persist(&store)?;
    }
    Ok(note)
}

/// Exporte la note dans un fichier choisi : Markdown, .txt (format de Notes), texte brut,
/// page HTML (préparée par l'interface), Word (.docx) ou RTF tout neufs.
/// Renvoie le chemin, ou None si annulé.
#[tauri::command]
async fn export_note(app: AppHandle, title: String, mut blocks: Vec<Block>, format: String, html: Option<String>) -> Result<Option<String>, String> {
    txt::sanitize_blocks(&mut blocks);
    let (ext, filter, content) = match format.as_str() {
        "md" => {
            md::clean(&mut blocks);
            ("md", "Markdown", md::to_md(&blocks))
        }
        "txt" => ("txt", "Texte avec la mise en forme de Notes", txt::to_txt(&blocks)),
        "brut" => ("txt", "Texte brut", txt::to_plain(&blocks, "\r\n", true)),
        "html" => ("html", "Page web", html.ok_or("Page HTML manquante.")?),
        "docx" => ("docx", "Document Word", String::new()),
        "rtf" => ("rtf", "Texte enrichi (RTF)", String::new()),
        _ => return Err("Format d'export inconnu.".into()),
    };
    let content: Vec<u8> = match format.as_str() {
        "docx" | "rtf" => export::office_bytes(&format, &blocks)?,
        _ => content.into_bytes(),
    };
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Exporter")
        .set_file_name(format!("{}.{ext}", store::stem_for(&title, ext)))
        .add_filter(filter, &[ext]);
    if let Some(d) = dirs::desktop_dir() {
        dialog = dialog.set_directory(d);
    }
    let Some(file) = dialog.blocking_save_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, content).map_err(|e| format!("Impossible d'exporter : {e}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Schéma d'une note (rendus.js) ou photo de la neige (noel.js) enregistré en image PNG ou SVG, là où l'utilisateur le choisit.
#[tauri::command]
async fn save_drawing(app: AppHandle, title: String, ext: String, bytes: Vec<u8>) -> Result<Option<String>, String> {
    let label = match ext.as_str() {
        "png" => "Image PNG",
        "svg" => "Image SVG",
        _ => return Err("Format d'image inconnu.".into()),
    };
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Enregistrer l'image")
        .set_file_name(format!("{}.{ext}", store::stem_for(&title, &ext)))
        .add_filter(label, &[ext.as_str()]);
    if let Some(d) = dirs::desktop_dir() {
        dialog = dialog.set_directory(d);
    }
    let Some(file) = dialog.blocking_save_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| format!("Impossible d'enregistrer l'image : {e}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Toutes les notes d'un projet (ordre de l'arbre), pour l'exporter en un document ou en site.
#[tauri::command]
async fn project_export_notes(root: String) -> Result<export::ProjectNotes, String> {
    tauri::async_runtime::spawn_blocking(move || export::project_notes(std::path::Path::new(&root)))
        .await
        .map_err(|e| e.to_string())?
}

/// Écrit un site web statique (pages préparées par l'interface) dans un dossier choisi,
/// avec les images du projet. Renvoie le chemin de la page d'accueil, ou None si annulé.
#[tauri::command]
async fn export_site(app: AppHandle, name: String, files: Vec<export::SiteFile>, root: Option<String>, images: Vec<String>) -> Result<Option<String>, String> {
    let mut dialog = app.dialog().file().set_title("Dossier où créer le site");
    if let Some(d) = dirs::desktop_dir() {
        dialog = dialog.set_directory(d);
    }
    let Some(parent) = dialog.blocking_pick_folder().and_then(|f| f.into_path().ok()) else { return Ok(None) };
    let index = export::write_site(&parent, &name, &files, root.as_deref().map(std::path::Path::new), &images)?;
    Ok(Some(index.to_string_lossy().into_owned()))
}

/// Markdown d'une note (« Copier en Markdown »).
#[tauri::command]
fn blocks_to_md(blocks: Vec<Block>) -> String {
    export::blocks_md(blocks)
}

/// Blocs -> texte `.md` ou `.txt` (extensions : `notes.notes`).
#[tauri::command]
fn blocks_to_text(blocks: Vec<Block>, md: bool) -> String {
    export::blocks_text(blocks, md)
}

/// Texte `.md` ou `.txt` -> blocs (extensions : `notes.notes`).
#[tauri::command]
fn text_to_blocks(text: String, md: bool) -> Vec<Block> {
    export::text_blocks(&text, md)
}

#[tauri::command]
fn save_to_desktop(db: State<Db>, id: u64, title: String, blocks: Vec<Block>, path: Option<String>) -> Result<Saved, String> {
    let mut store = lock(&db);
    let had_path = store.data.notes.iter().any(|n| n.id == id && n.path.is_some());
    // images collées avant le premier enregistrement : leur chemin peut changer (`images::adopt`)
    let images = blocks.iter().any(|b| b.kind == txt::Kind::Img);
    let chosen = path.is_some();
    let path = store.save_to_desktop(id, title, blocks, path.map(std::path::PathBuf::from))?;
    persist(&store)?;
    let office = office::Format::of(std::path::Path::new(&path)).is_some();
    // relue par l'interface : document Office tout neuf, titre changé par le nom choisi, images rangées
    let note = ((office || chosen || images) && !had_path).then(|| store.data.notes.iter().find(|n| n.id == id).map(|n| store.view(n))).flatten();
    Ok(Saved { path: Some(path), unlinked: false, offline: store.is_offline(id), note, conflict: store.conflict.take() })
}

#[tauri::command]
async fn open_file_dialog(app: AppHandle) -> Result<Option<PathBuf>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Ouvrir un fichier")
        .add_filter("Tous les fichiers", &["*"])
        .add_filter("Documents texte (*.txt)", &["txt"])
        .add_filter("Documents Microsoft Office", &["docx", "docm", "doc", "xlsx", "xlsm", "xls", "pptx", "pptm", "rtf"])
        .add_filter("Fichiers texte courants", windows::EXTENSIONS)
        .blocking_pick_file();
    picked.map(|f| f.into_path().map_err(|e| e.to_string())).transpose()
}

#[tauri::command]
fn set_settings(db: State<Db>, window: WebviewWindow, settings: Settings) -> Result<(), String> {
    let _ = window.set_theme(Some(if settings.dark { Theme::Dark } else { Theme::Light }));
    #[cfg(any(windows, target_os = "macos"))]
    set_tray(window.app_handle(), settings.tray);
    let mut store = lock(&db);
    store.data.settings = settings;
    persist(&store)
}

/// Fenêtre « Enregistrer sous » pour le premier enregistrement d'une note.
/// None si l'utilisateur annule.
#[tauri::command]
async fn pick_save_path(app: AppHandle, db: State<'_, Db>, id: u64, title: Option<String>) -> Result<Option<String>, String> {
    let (dir, name, ext) = lock(&db).save_suggestion(id, title.as_deref())?;
    let label = match ext.as_str() {
        "txt" => "Document texte".to_string(),
        "md" => "Markdown".to_string(),
        "docx" | "docm" => "Document Word".to_string(),
        "xlsx" | "xlsm" => "Classeur Excel".to_string(),
        "pptx" | "pptm" => "Présentation PowerPoint".to_string(),
        "notes-verrou" => "Note verrouillée".to_string(),
        e => format!("Fichier .{e}"),
    };
    let mut dialog = app.dialog().file().set_title("Enregistrer la note").set_file_name(&name).add_filter(format!("{label} (*.{ext})"), &[ext.as_str()]);
    if dir.is_dir() {
        dialog = dialog.set_directory(&dir);
    }
    let Some(file) = dialog.blocking_save_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn pick_save_dir(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .set_title("Dossier où enregistrer les notes")
        .blocking_pick_folder()
        .and_then(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let url = txt::normalize_link(&url).ok_or("Ce lien n'est pas valide.")?;
    windows::open_url(&url).map_err(|e| format!("Impossible d'ouvrir le lien : {e}"))
}

/// Dictée vocale : système, langues installées (rien n'est écouté).
#[tauri::command]
async fn dictation_info() -> dictee::Info {
    tauri::async_runtime::spawn_blocking(dictee::info).await.unwrap_or_default()
}

/// Commence à écouter ; la suite arrive par l'évènement `dictation` (voir `dictee.rs`).
#[tauri::command]
fn dictation_start(app: AppHandle, session: u64, lang: Option<String>) -> Result<(), String> {
    dictee::start(app, session, lang)
}

/// Arrête d'écouter ; `cancel` : sans attendre la fin de la phrase en cours.
#[tauri::command]
fn dictation_stop(cancel: bool) {
    dictee::stop(cancel);
}

/// Lecture du texte des images : langues installées, ou pourquoi elle n'est pas possible.
#[tauri::command]
async fn ocr_info() -> dictee::Info {
    tauri::async_runtime::spawn_blocking(ocr::info).await.unwrap_or_default()
}

/// Lit le texte d'une image (note, fichier, données ou presse-papiers). Rien n'est gardé.
#[tauri::command]
async fn ocr_read(db: State<'_, Db>, source: ocr::Source, lang: Option<String>) -> Result<ocr::Text, dictee::Problem> {
    let fail = |message: String| dictee::Problem { code: "file", message, page: None };
    let input = match source {
        ocr::Source::Note { id, src, root } => {
            if src.starts_with("http://") || src.starts_with("https://") {
                return Err(fail("Cette image est sur Internet, pas dans tes fichiers : copie-la, puis lis l'image du presse-papiers.".into()));
            }
            let (_, base, _) = image_places(&db, id, root.as_deref()).map_err(fail)?;
            let path = images::resolve(&src, &base, root.as_deref().map(Path::new)).ok_or_else(|| fail(format!("Image introuvable : {src}")))?;
            ocr::Input::File(path)
        }
        ocr::Source::File { path } => ocr::Input::File(path.into()),
        ocr::Source::Data { data } => ocr::Input::Bytes(images::decode_base64(&data).map_err(fail)?),
        ocr::Source::Clipboard => ocr::Input::Clipboard,
    };
    tauri::async_runtime::spawn_blocking(move || ocr::read(input, lang.as_deref()))
        .await
        .unwrap_or_else(|_| Err(fail("La lecture de l'image s'est arrêtée.".into())))
}

/// Images des notes et du projet ouvert, pour « Rechercher dans les images ». Jamais celles des notes verrouillées.
#[tauri::command]
async fn ocr_images(db: State<'_, Db>, root: Option<String>) -> Result<ocr::Images, String> {
    let known: Vec<ocr::Known> = {
        let store = lock(&db);
        let clear = store.data.notes.iter().filter(|n| n.sealed.is_none());
        clear
            .filter_map(|n| {
                let images: Vec<String> = n.blocks.iter().filter(|b| b.kind == txt::Kind::Img).filter_map(|b| b.img.clone()).collect();
                let path = n.path.as_ref().map(PathBuf::from);
                let (_, base) = images::target(path.as_deref(), None, &images::pending_dir(store.app_dir(), n.id));
                (!images.is_empty()).then(|| ocr::Known { id: n.id, path, title: n.title.clone(), base, images })
            })
            .collect()
    };
    tauri::async_runtime::spawn_blocking(move || ocr::list(&known, root.as_deref().map(Path::new))).await.map_err(|e| e.to_string())
}

/// Fenêtre « Choisir une image » (texte des images).
#[tauri::command]
async fn ocr_pick(app: AppHandle) -> Option<String> {
    let types = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff"];
    let file = app.dialog().file().set_title("Lire le texte d'une image").add_filter("Images", types).blocking_pick_file()?;
    Some(file.into_path().ok()?.to_string_lossy().into_owned())
}

/// Ouvre une page des Paramètres de Windows : « microphone », « speech » ou « language », rien d'autre.
#[tauri::command]
fn open_windows_settings(page: String) -> Result<(), String> {
    if !cfg!(windows) {
        return Err("Cette page n'existe que sous Windows.".into());
    }
    let uri = dictee::settings_uri(&page).ok_or("Page de réglages inconnue.")?;
    windows::open_url(uri).map_err(|e| format!("Impossible d'ouvrir les Paramètres de Windows : {e}"))
}

/// Effet de fond de la fenêtre (`notes.window.setEffect`) : "none", "mica", "acrylic" ou "blur".
/// Sans `async` : lancée sur le fil principal, comme l'exigent les fonctions de fenêtre.
#[tauri::command]
fn window_effect(window: tauri::WebviewWindow, effect: String, dark: Option<bool>) -> Result<(), String> {
    windows::set_effect(&window, windows::Effect::parse(&effect)?, dark.unwrap_or(true))
}

/// Taille de l'interface (zoom de la webview, `perso.js`) ; renvoie le zoom vraiment appliqué,
/// réduit si la fenêtre est trop petite.
#[tauri::command]
fn ui_zoom(window: WebviewWindow, scale: f64) -> Result<f64, String> {
    let size = window.inner_size().map_err(|e| e.to_string())?;
    if size.width == 0 || size.height == 0 {
        return Ok(scale); // fenêtre réduite : rien à changer
    }
    let dpi = window.scale_factor().unwrap_or(1.0);
    let zoom = perso::fit_zoom(scale, f64::from(size.width) / dpi, f64::from(size.height) / dpi);
    window.set_zoom(zoom).map_err(|e| e.to_string())?;
    fenetres::zoom_all(window.app_handle(), zoom);
    Ok(zoom)
}

/// Enregistre « mes réglages » (JSON préparé par l'interface) dans un fichier choisi.
#[tauri::command]
async fn prefs_export(app: AppHandle, text: String) -> Result<Option<String>, String> {
    perso::check_prefs(&text)?;
    let mut dialog = app.dialog().file().set_title("Exporter mes réglages").set_file_name("Réglages de Notes.json").add_filter("Réglages de Notes", &["json"]);
    if let Some(d) = dirs::desktop_dir() {
        dialog = dialog.set_directory(d);
    }
    let Some(file) = dialog.blocking_save_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| format!("Impossible d'enregistrer les réglages : {e}"))?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// Fait choisir un fichier de réglages et renvoie son texte (None si annulé).
#[tauri::command]
async fn prefs_import(app: AppHandle) -> Result<Option<String>, String> {
    let dialog = app.dialog().file().set_title("Importer des réglages").add_filter("Réglages de Notes", &["json"]);
    let Some(file) = dialog.blocking_pick_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    perso::read_prefs(&path).map(Some)
}

/// Plein écran de la fenêtre principale (mode focus, F11 ; présentation, Ctrl+F5).
#[tauri::command]
fn set_fullscreen(window: tauri::WebviewWindow, on: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Seule la fenêtre principale peut passer en plein écran.".into());
    }
    if on {
        fenetres::remember_place(&window);
    }
    window.set_fullscreen(on).map_err(|e| e.to_string())
}

/// Fenêtre web séparée (`notes.browser.open` des extensions, ex. claude.ai) : https seulement,
/// sans aucun accès aux commandes de Notes (voir `web.rs`). Asynchrone : créer une fenêtre
/// depuis une commande synchrone bloque sous Windows.
#[tauri::command]
async fn open_web_window(app: AppHandle, url: String, title: Option<String>) -> Result<(), String> {
    web::open(&app, &url, title.as_deref())
}

#[tauri::command]
async fn close_web_window(app: AppHandle) {
    web::close(&app);
}

#[tauri::command]
fn default_app_status() -> DefaultApp {
    DefaultApp { supported: cfg!(windows), is_default: windows::is_default() }
}

#[tauri::command]
fn make_default_app() -> Result<(), String> {
    let _ = windows::register();
    windows::choose_default().map_err(|e| format!("Impossible d'ouvrir le choix de l'application : {e}"))
}

#[tauri::command]
async fn check_update(db: State<'_, Db>, beta: Option<bool>) -> Result<update::UpdateInfo, String> {
    // l'interface donne le réglage tout de suite (il est enregistré un peu après)
    let beta = beta.unwrap_or_else(|| lock(&db).data.settings.beta);
    tauri::async_runtime::spawn_blocking(move || update::check(env!("CARGO_PKG_VERSION"), beta))
        .await
        .map_err(|e| e.to_string())?
}

fn crash_log(app: &AppHandle) -> String {
    let dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    bug::log_tail(&dir.join("plantages.log"))
}

/// « Signaler un bug » : envoi possible ? + fin du journal des plantages (chemins masqués).
#[tauri::command]
fn bug_report_status(app: AppHandle) -> bug::Status {
    bug::Status { webhook: bug::webhook().is_some(), log: crash_log(&app) }
}

/// Le formulaire « Signaler un bug » est visible : les fichiers déposés lui sont envoyés.
#[tauri::command]
fn bug_drop_mode(mode: State<bug::DropMode>, on: bool) {
    mode.set(on);
}

/// Capture d'écran déposée sur le formulaire : lue en `data:image/…;base64,…`.
#[tauri::command]
fn bug_read_image(path: String) -> Result<String, String> {
    bug::read_image(Path::new(&path))
}

/// Texte complet du rapport (bouton « Copier le rapport »).
#[tauri::command]
fn bug_report_text(report: bug::Report) -> String {
    bug::report_text(&report, env!("CARGO_PKG_VERSION"))
}

#[tauri::command]
async fn send_bug_report(app: AppHandle, report: bug::Report) -> Result<(), String> {
    let log = if report.log { crash_log(&app) } else { String::new() };
    tauri::async_runtime::spawn_blocking(move || bug::send(&report, env!("CARGO_PKG_VERSION"), &log))
        .await
        .map_err(|e| e.to_string())?
}

/// Enregistre le rapport en .zip (texte, captures, journal) là où l'utilisateur le choisit.
#[tauri::command]
async fn save_bug_report(app: AppHandle, report: bug::Report) -> Result<Option<String>, String> {
    let log = if report.log { crash_log(&app) } else { String::new() };
    let mut dialog = app.dialog().file().set_title("Enregistrer le rapport").set_file_name("Rapport Notes.zip").add_filter("Archive .zip", &["zip"]);
    if let Some(d) = dirs::desktop_dir() {
        dialog = dialog.set_directory(d);
    }
    let Some(file) = dialog.blocking_save_file() else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    bug::save_zip(&path, &report, env!("CARGO_PKG_VERSION"), &log)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn install_update(app: AppHandle, url: String) -> Result<(), String> {
    let handle = app.clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        update::download(&url, |p| {
            let _ = handle.emit("update-progress", p);
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    update::launch_installer(&path)?;
    // laisse l'interface afficher « Installation… » puis ferme Notes pour que l'installeur la remplace
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(800));
        app.exit(0);
    });
    Ok(())
}

#[tauri::command]
fn show_in_folder(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{path}"))
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    // macOS : le Finder s'ouvre avec le fichier sélectionné
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg("-R").arg(&path).spawn().map(|_| ()).map_err(|e| e.to_string())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let dir = Path::new(&path).parent().map(Path::to_path_buf).unwrap_or_default();
        std::process::Command::new("xdg-open").arg(dir).spawn().map(|_| ()).map_err(|e| e.to_string())
    }
}

fn open_path(app: &AppHandle, path: &Path) -> Result<Note, String> {
    if lecteur::is_special(path) {
        // l'interface l'ouvre avec le lecteur (`file_info`)
        return Err(format!("« {} » s'ouvre dans le lecteur de Notes.", path.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()));
    }
    let db = app.state::<Db>();
    let mut store = lock(&db);
    let note = store.open_file(path)?;
    persist(&store)?;
    Ok(note)
}

/// Fichier passé en argument (double-clic, "Ouvrir avec", glisser sur l'icône).
fn file_arg(args: &[String], cwd: &Path) -> Option<PathBuf> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| {
            let p = PathBuf::from(a);
            if p.is_absolute() { p } else { cwd.join(p) }
        })
        .find(|p| p.is_file())
}

fn open_and_notify(app: &AppHandle, path: &Path) {
    if windows::is_default_marker(path) {
        // Notes vient d'être choisie dans « Ouvrir avec » : pas de note à créer
        let _ = std::fs::remove_file(path);
        let _ = app.emit("default-app-chosen", windows::is_default());
        return;
    }
    match open_path(app, path) {
        Ok(note) => {
            let _ = app.emit("open-note", note);
        }
        // pas une note : le lecteur de Notes sait ouvrir tout le reste
        Err(e) => {
            let _ = app.emit("open-file", serde_json::json!({ "path": path, "why": e }));
        }
    }
}

/// Note la taille et la position de la fenêtre (enregistrées à la fermeture).
fn remember_window(window: &tauri::Window, save: bool) {
    // en plein écran (mode focus), on garde la taille d'avant
    if window.label() != "main" || window.is_minimized().unwrap_or(true) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let Some(db) = window.try_state::<Db>() else { return };
    let mut store = lock(&db);
    let maximized = window.is_maximized().unwrap_or(false);
    let mut st = store.data.window.unwrap_or_default();
    st.maximized = maximized;
    if !maximized {
        if let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) {
            if size.width >= 200 && size.height >= 150 {
                st = store::WindowState { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized };
            }
        }
    }
    store.data.window = Some(st);
    if save {
        let _ = store.save();
    }
}

/// Remet la fenêtre comme au dernier lancement, si elle tient sur un des écrans branchés.
fn restore_window(w: &WebviewWindow, st: Option<store::WindowState>) {
    let Some(st) = st.filter(|s| s.width >= 200 && s.height >= 150) else { return };
    // au moins le haut de la fenêtre (barre de titre) doit être sur l'écran
    let visible = fenetres::on_screen(st.x, st.y, st.width, &fenetres::screens(w));
    if !visible {
        return;
    }
    let _ = w.set_size(tauri::PhysicalSize::new(st.width, st.height));
    let _ = w.set_position(tauri::PhysicalPosition::new(st.x, st.y));
    if st.maximized {
        let _ = w.maximize();
    }
}

/// Note les erreurs internes dans `plantages.log` (dossier de Notes) au lieu de les perdre :
/// si Notes se ferme toute seule, la cause y est écrite.
fn log_panics(file: PathBuf) {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        use std::io::Write;
        // fichier gardé petit : repart de zéro au-delà de 256 Ko
        let trop = std::fs::metadata(&file).is_ok_and(|m| m.len() > 256 * 1024);
        let f = std::fs::OpenOptions::new().create(true).append(!trop).write(true).truncate(trop).open(&file);
        if let Ok(mut f) = f {
            let quand = store::now_ms();
            let fil = std::thread::current().name().unwrap_or("?").to_string();
            let _ = writeln!(f, "[{quand}] Notes {} (fil {fil}) : {info}", env!("CARGO_PKG_VERSION"));
        }
        default(info);
    }));
}

fn main() {
    tauri::Builder::default()
        // une seule fenêtre : un 2e lancement ouvre le fichier dans la fenêtre existante
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            show_main(app);
            if let Some(p) = file_arg(&args, Path::new(&cwd)) {
                open_and_notify(app, &p);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        // rappels : notifications envoyées depuis Rust (aucune permission donnée à l'interface)
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
            run::set_tools_dir(dir.join("outils"));
            git::set_data_dir(&dir);
            log_panics(dir.join("plantages.log"));
            commun::init(&dir);
            partage::init(app.handle(), &dir);
            let mut store = Store::load(dir);
            let tour = store.data.launch(env!("CARGO_PKG_VERSION"));
            let launches = store.data.launches;
            let dark = store.data.settings.dark;
            let saved_window = store.data.window;
            #[cfg(any(windows, target_os = "macos"))]
            let tray = store.data.settings.tray;

            let startup = Startup::default();
            *startup.welcome.lock().unwrap() = launches == 1 || launches % 10 == 0;
            *startup.tour.lock().unwrap() = tour.map(|t| match t {
                store::Tour::First => "first",
                store::Tour::Update => "update",
            });
            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            if let Some(p) = file_arg(&args, &cwd).filter(|p| !windows::is_default_marker(p)) {
                match if lecteur::is_special(&p) { Err(String::new()) } else { store.open_file(&p) } {
                    Ok(note) => *startup.opened.lock().unwrap() = Some(note.id),
                    Err(_) => *startup.file.lock().unwrap() = Some(p.to_string_lossy().into_owned()),
                }
            }
            let _ = store.save();
            app.manage(Mutex::new(store));
            // « Ouvrir avec Notes » pour les fichiers texte (version installée seulement)
            if cfg!(not(debug_assertions)) {
                std::thread::spawn(|| {
                    let _ = windows::register();
                });
            }
            app.manage(startup);
            app.manage(run::Runner::default());
            app.manage(DropTarget::default());
            app.manage(bug::DropMode::default());
            #[cfg(any(windows, target_os = "macos"))]
            set_tray(app.handle(), tray);
            // rappels et reverrouillage automatique des notes verrouillées
            let handle = app.handle().clone();
            let _ = std::thread::Builder::new().name("rappels".into()).spawn(move || watch(handle));

            // fenêtre principale (réglages dans tauri.conf.json, `create: false`) : créée ici pour décider
            // de ce que `window.open` a le droit d'ouvrir (zones dans une fenêtre à part)
            let config = app.config().app.windows.iter().find(|w| w.label == "main").cloned().ok_or("fenêtre principale absente")?;
            let handle = app.handle().clone();
            let main = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?
                .on_new_window(move |url, f| fenetres::on_new_window(&handle, url, f))
                // le micro sert seulement aux enregistrements demandés d'un clic (« Enregistrer un cours ») ;
                // macOS et Windows ont en plus leur propre réglage d'accès au micro
                .on_permission_request(|_, kind| match kind {
                    PermissionKind::Microphone => PermissionResponse::Allow,
                    PermissionKind::Camera | PermissionKind::DisplayCapture | PermissionKind::Geolocation => PermissionResponse::Deny,
                    _ => PermissionResponse::Default,
                })
                .build()?;
            // Linux : une zone à part se rouvre au lancement, sans clic ; micro
            #[cfg(target_os = "linux")]
            let _ = main.with_webview(|w| {
                use webkit2gtk::{SettingsExt, WebViewExt};
                if let Some(s) = w.inner().settings() {
                    s.set_javascript_can_open_windows_automatically(true);
                    s.set_enable_media_stream(true);
                }
            });
            {
                let w = main;
                let _ = w.set_theme(Some(if dark { Theme::Dark } else { Theme::Light }));
                restore_window(&w, saved_window);
                // filet de sécurité : la fenêtre s'affiche même si l'interface tarde
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(3));
                    let _ = w.show();
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // taille et position retrouvées au prochain lancement
            if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::CloseRequested { .. }) {
                remember_window(window, matches!(event, WindowEvent::CloseRequested { .. }));
            }
            if let Some(zone) = fenetres::zone_of(window.label()) {
                fenetres::on_event(window, zone, event);
            }
            if mini::is_mini(window.label()) {
                mini::on_event(window, event);
            }
            if window.label() != "main" {
                return;
            }
            // réglage « zone de notification » : Notes reste ouverte, cachée (rappels). L'interface
            // enregistre d'abord la note, referme les notes verrouillées et annule aussi la fermeture
            // (`close_to_tray`) ; ici, la même chose au cas où l'interface ne répondrait pas.
            #[cfg(any(windows, target_os = "macos"))]
            if let WindowEvent::CloseRequested { api, .. } = event {
                if hide_to_tray(window.app_handle()) {
                    api.prevent_close();
                    relock_later(window.app_handle().clone());
                    return;
                }
            }
            // la fenêtre principale fermée : la fenêtre web (claude.ai…) se ferme aussi,
            // et les clés des notes verrouillées ouvertes sont oubliées
            if matches!(event, WindowEvent::Destroyed) {
                web::close(window.app_handle());
                fenetres::close_all(window.app_handle());
                if let Some(db) = window.try_state::<Db>() {
                    let mut store = lock(&db);
                    store.relock_all();
                    store.history.flush();
                }
            }
            // glisser-déposer de fichiers .txt dans la fenêtre
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, position }) = event {
                // formulaire « Signaler un bug » affiché : les images déposées vont aux captures
                if window.app_handle().try_state::<bug::DropMode>().is_some_and(|m| m.on()) {
                    let list: Vec<String> = paths.iter().map(|p| p.to_string_lossy().into_owned()).collect();
                    let _ = window.app_handle().emit("bug-dropped", list);
                    return;
                }
                // onglet « Importer » des Paramètres : fichiers à importer
                if importer::drop_mode() {
                    let list: Vec<String> = paths.iter().map(|p| p.to_string_lossy().into_owned()).collect();
                    let _ = window.app_handle().emit("import-dropped", list);
                    return;
                }
                // déposés sur l'arbre d'un projet : copiés dans le dossier visé
                let target = window.app_handle().try_state::<DropTarget>().and_then(|t| t.0.lock().ok()?.take());
                if let Some(dir) = target.filter(|d| Path::new(d).is_dir()) {
                    let (app, paths) = (window.app_handle().clone(), paths.clone());
                    std::thread::spawn(move || import_dropped(&app, &dir, &paths));
                    return;
                }
                // seulement des images : insérées dans la note ouverte (l'interface décide)
                let is_image = |p: &PathBuf| p.is_file() && p.extension().is_some_and(|e| images::mime(&e.to_string_lossy()).is_some());
                if !paths.is_empty() && paths.iter().all(is_image) {
                    let scale = window.scale_factor().unwrap_or(1.0);
                    let list: Vec<String> = paths.iter().map(|p| p.to_string_lossy().into_owned()).collect();
                    let _ = window.app_handle().emit("images-dropped", serde_json::json!({ "paths": list, "x": position.x / scale, "y": position.y / scale }));
                    return;
                }
                for p in paths.iter().filter(|p| p.is_file()) {
                    open_and_notify(window.app_handle(), p);
                }
                // un dossier déposé ailleurs que sur l'arbre : ouvert comme projet
                if let Some(d) = paths.iter().find(|p| p.is_dir()) {
                    let _ = window.app_handle().emit("project-open-folder", d.to_string_lossy());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            boot,
            app_ready,
            create_note,
            set_note_md,
            project_list,
            project_create,
            pick_folder,
            project_new_file,
            project_new_folder,
            project_rename,
            project_move,
            project_delete,
            project_search,
            project_graph,
            project_find_note,
            obsidian_vaults,
            obsidian_inspect,
            obsidian_copy,
            obsidian_cancel,
            importer::import_pick,
            importer::import_scan,
            importer::import_run,
            importer::import_cancel,
            importer::import_drop_mode,
            importer::import_find_file,
            project_info,
            project_status,
            git::git_status,
            git::git_trust,
            git::git_init,
            git::git_diff,
            git::git_commit,
            git::git_undo_commit,
            git::git_discard,
            git::git_log,
            git::git_show,
            git::git_restore,
            historique::history_list,
            historique::history_diff,
            historique::history_get,
            historique::history_restore,
            historique::history_open,
            historique::history_status,
            historique::history_set,
            historique::history_clear,
            historique::history_tick,
            git::git_fetch,
            git::git_sync,
            git::git_set_remote,
            git::git_clone,
            git::git_branches,
            git::git_switch,
            git::git_merge,
            git::git_resolve,
            git::git_merge_abort,
            git::git_identity,
            git::git_cancel,
            project_remove,
            project_rename_root,
            project_copy,
            project_note_paths,
            project_config,
            project_drop_target,
            open_path_cmd,
            lecteur::file_info,
            lecteur::file_part,
            lecteur::file_strings,
            lecteur::file_archive,
            lecteur::file_document,
            open_external,
            run_code,
            run_stop,
            run_input,
            run_eof,
            run_resolve,
            project_create_from,
            project_commands,
            project_run,
            run_shell,
            install_zip_tool,
            tools_present,
            take_pending_tools,
            ext_list,
            ext_install_official,
            ext_pick,
            ext_inspect,
            ext_install,
            ext_uninstall,
            ext_create,
            ext_data_set,
            ext_guide,
            fs_read_text,
            fs_write_text,
            fs_write_bytes,
            fs_copy,
            fs_exists,
            fs_read_bytes,
            fs_replace_bytes,
            audio::audio_create,
            audio::audio_append,
            audio::audio_info,
            audio::audio_read,
            audio::audio_table,
            audio::audio_remove,
            audio::keep_awake,
            pick_file,
            notify,
            texts_scan,
            telephone::phone_start,
            telephone::phone_stop,
            telephone::phone_running,
            telephone::phone_take,
            telephone::phone_take_notes,
            telephone::phone_offer,
            ensemble::ensemble_check,
            ensemble::ensemble_state,
            ensemble::ensemble_attach,
            ensemble::ensemble_sync,
            ensemble::ensemble_quit,
            partage::share_status,
            partage::share_create,
            partage::share_project,
            partage::share_stop,
            partage::share_name,
            partage::share_open,
            partage::share_cancel,
            partage::share_take,
            partage::share_join,
            partage::share_drop,
            partage::share_clipboard,
            commun::commun_status,
            commun::commun_view,
            commun::commun_answer,
            commun::commun_leave,
            code_tools,
            install_tool,
            portable_tool,
            get_note,
            set_reminder,
            tray_supported,
            close_to_tray,
            seal_note,
            open_sealed_note,
            close_sealed_note,
            touch_note,
            unseal_note,
            update_note,
            delete_note,
            restore_note,
            purge_note,
            empty_trash,
            set_note_pin,
            duplicate_note,
            check_note,
            export_note,
            save_drawing,
            project_export_notes,
            export_site,
            blocks_to_md,
            blocks_to_text,
            text_to_blocks,
            unlock_note,
            set_note_ext,
            save_to_desktop,
            open_file_dialog,
            set_settings,
            show_in_folder,
            pick_save_dir,
            pick_save_path,
            backup_status,
            backup_set,
            backup_now,
            backup_tick,
            backup_cancel,
            backup_list,
            backup_preview,
            backup_restore,
            cloud_places,
            cloud_connect_nas,
            image_add,
            image_data,
            image_pick,
            tasks_scan,
            task_toggle,
            tags_scan,
            tags_hits,
            tags_replace,
            tags_undo,
            kanban_scan,
            kanban_set,
            kanban_edit,
            kanban_add,
            kanban_note,
            open_url,
            dictation_info,
            dictation_start,
            dictation_stop,
            ocr_info,
            ocr_read,
            ocr_images,
            ocr_pick,
            open_windows_settings,
            window_effect,
            ui_zoom,
            fenetres::zone_ready,
            fenetres::zone_show,
            fenetres::zone_close,
            fenetres::zone_move,
            fenetres::zone_close_all,
            fenetres::zone_focus_main,
            fenetres::zone_drag,
            fenetres::zone_swap,
            fenetres::zone_unswap,
            mini::mini_show,
            mini::mini_size,
            mini::mini_place,
            mini::mini_hide,
            mini::mini_close,
            mini::hotkey_set,
            mini::hotkey_clear,
            prefs_export,
            prefs_import,
            set_fullscreen,
            open_web_window,
            close_web_window,
            default_app_status,
            make_default_app,
            check_update,
            bug_report_status,
            bug_report_text,
            bug_drop_mode,
            bug_read_image,
            send_bug_report,
            save_bug_report,
            install_update
        ])
        .build(tauri::generate_context!())
        .expect("impossible de démarrer Notes")
        .run(|app, event| {
            // liens de partage : ceux qui sont connectés savent tout de suite que Notes se ferme
            if matches!(event, tauri::RunEvent::Exit) {
                partage::close_all();
            }
            // macOS : un fichier ouvert depuis le Finder (double-clic, « Ouvrir avec ») arrive ici,
            // pas en argument de la ligne de commande comme sous Windows
            #[cfg(target_os = "macos")]
            match event {
                tauri::RunEvent::Opened { urls } => {
                    for path in urls.iter().filter_map(|u| u.to_file_path().ok()) {
                        open_from_finder(app, &path);
                    }
                }
                // clic sur l'icône du Dock quand la fenêtre est cachée (zone de notification)
                tauri::RunEvent::Reopen { .. } => show_main(app),
                _ => {}
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

/// macOS : ouvre un fichier reçu du Finder. Avant que l'interface soit prête, la note est gardée
/// pour `boot` (comme un fichier passé au lancement sous Windows).
#[cfg(target_os = "macos")]
fn open_from_finder(app: &AppHandle, path: &Path) {
    let startup = app.state::<Startup>();
    if *startup.booted.lock().unwrap() {
        open_and_notify(app, path);
    } else {
        match open_path(app, path) {
            Ok(note) => *startup.opened.lock().unwrap() = Some(note.id),
            Err(_) => *startup.file.lock().unwrap() = Some(path.to_string_lossy().into_owned()),
        }
    }
}
