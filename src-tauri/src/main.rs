// Pas de console noire en version finale sous Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod office;
mod store;
mod txt;
mod update;
mod windows;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, State, Theme, WebviewWindow, WindowEvent};
use tauri_plugin_dialog::DialogExt;

use store::{Note, Settings, Store};
use txt::Block;

type Db = Mutex<Store>;

#[derive(Default)]
struct Startup {
    /// Note ouverte via un fichier passé au lancement ("Ouvrir avec Notes").
    opened: Mutex<Option<u64>>,
    welcome: Mutex<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Boot {
    notes: Vec<Note>,
    settings: Settings,
    welcome: bool,
    opened: Option<u64>,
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
    /// Note relue après la création d'un document Office (à réafficher).
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<Note>,
}

fn lock(db: &Db) -> std::sync::MutexGuard<'_, Store> {
    db.lock().unwrap_or_else(|e| e.into_inner())
}

fn persist(store: &Store) -> Result<(), String> {
    store.save().map_err(|e| format!("Impossible d'enregistrer les notes : {e}"))
}

#[tauri::command]
fn boot(db: State<Db>, startup: State<Startup>) -> Boot {
    let store = lock(&db);
    Boot {
        notes: store.data.notes.clone(),
        settings: store.data.settings.clone(),
        welcome: std::mem::take(&mut *startup.welcome.lock().unwrap()),
        opened: startup.opened.lock().unwrap().take(),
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
fn create_note(db: State<Db>) -> Result<Note, String> {
    let mut store = lock(&db);
    let note = store.create();
    persist(&store)?;
    Ok(note)
}

#[tauri::command]
fn get_note(db: State<Db>, id: u64) -> Result<Note, String> {
    let mut store = lock(&db);
    let note = store.refresh_from_disk(id)?;
    persist(&store)?;
    Ok(note)
}

#[tauri::command]
fn update_note(db: State<Db>, id: u64, title: String, blocks: Vec<Block>) -> Result<Saved, String> {
    let mut store = lock(&db);
    let (path, unlinked) = store.update(id, title, blocks)?;
    persist(&store)?;
    Ok(Saved { path, unlinked, note: None })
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

#[tauri::command]
fn delete_note(db: State<Db>, id: u64) -> Result<(), String> {
    let mut store = lock(&db);
    store.delete(id);
    persist(&store)
}

#[tauri::command]
fn save_to_desktop(db: State<Db>, id: u64, title: String, blocks: Vec<Block>) -> Result<Saved, String> {
    let mut store = lock(&db);
    let had_path = store.data.notes.iter().any(|n| n.id == id && n.path.is_some());
    let path = store.save_to_desktop(id, title, blocks)?;
    persist(&store)?;
    let office = office::Format::of(std::path::Path::new(&path)).is_some();
    let note = (office && !had_path).then(|| store.data.notes.iter().find(|n| n.id == id).cloned()).flatten();
    Ok(Saved { path: Some(path), unlinked: false, note })
}

#[tauri::command]
async fn open_file_dialog(app: AppHandle) -> Result<Option<Note>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Ouvrir un fichier")
        .add_filter("Tous les fichiers", &["*"])
        .add_filter("Documents texte (*.txt)", &["txt"])
        .add_filter("Documents Microsoft Office", &["docx", "docm", "doc", "xlsx", "xlsm", "xls", "pptx", "pptm", "rtf"])
        .add_filter("Fichiers texte courants", windows::EXTENSIONS)
        .blocking_pick_file();
    let Some(file) = picked else { return Ok(None) };
    let path = file.into_path().map_err(|e| e.to_string())?;
    open_path(&app, &path).map(Some)
}

#[tauri::command]
fn set_settings(db: State<Db>, window: WebviewWindow, settings: Settings) -> Result<(), String> {
    let _ = window.set_theme(Some(if settings.dark { Theme::Dark } else { Theme::Light }));
    let mut store = lock(&db);
    store.data.settings = settings;
    persist(&store)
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
async fn check_update() -> Result<update::UpdateInfo, String> {
    tauri::async_runtime::spawn_blocking(|| update::check(env!("CARGO_PKG_VERSION")))
        .await
        .map_err(|e| e.to_string())?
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
    #[cfg(not(windows))]
    {
        let dir = Path::new(&path).parent().map(Path::to_path_buf).unwrap_or_default();
        std::process::Command::new("xdg-open").arg(dir).spawn().map(|_| ()).map_err(|e| e.to_string())
    }
}

fn open_path(app: &AppHandle, path: &Path) -> Result<Note, String> {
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
        Err(e) => {
            let _ = app.emit("app-error", e);
        }
    }
}

fn main() {
    tauri::Builder::default()
        // une seule fenêtre : un 2e lancement ouvre le fichier dans la fenêtre existante
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
            if let Some(p) = file_arg(&args, Path::new(&cwd)) {
                open_and_notify(app, &p);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
            let mut store = Store::load(dir);
            store.data.launches += 1;
            let launches = store.data.launches;
            let dark = store.data.settings.dark;

            let startup = Startup::default();
            *startup.welcome.lock().unwrap() = launches == 1 || launches % 10 == 0;
            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            if let Some(p) = file_arg(&args, &cwd).filter(|p| !windows::is_default_marker(p)) {
                if let Ok(note) = store.open_file(&p) {
                    *startup.opened.lock().unwrap() = Some(note.id);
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

            if let Some(w) = app.get_webview_window("main") {
                let _ = w.set_theme(Some(if dark { Theme::Dark } else { Theme::Light }));
                // filet de sécurité : la fenêtre s'affiche même si l'interface tarde
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_secs(3));
                    let _ = w.show();
                });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // glisser-déposer de fichiers .txt dans la fenêtre
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                for p in paths.iter().filter(|p| p.is_file()) {
                    open_and_notify(window.app_handle(), p);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            boot,
            app_ready,
            create_note,
            get_note,
            update_note,
            delete_note,
            unlock_note,
            set_note_ext,
            save_to_desktop,
            open_file_dialog,
            set_settings,
            show_in_folder,
            pick_save_dir,
            open_url,
            default_app_status,
            make_default_app,
            check_update,
            install_update
        ])
        .run(tauri::generate_context!())
        .expect("impossible de démarrer Notes");
}
