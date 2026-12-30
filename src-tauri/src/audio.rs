//! Sons rangés à côté des notes (`notes.audio` des extensions : « Enregistrer un cours »).
//!
//! Même rangement que les images (images.rs) : dossier `audio/` à la racine du projet, à côté du fichier
//! d'une note enregistrée, ou `images/<id>/audio/` du dossier de l'application pour une note sans fichier
//! (déplacé à côté du fichier au premier « Enregistrer » : `adopt`). Dans la note, un son n'est qu'un
//! lien `[[audio/cours.mp3]]`.
//!
//! Le son est ajouté au fichier toutes les deux secondes : rien n'est gardé en mémoire. À côté, une petite
//! table `cours.moments.json` (`{ m: [{ t, n, x }] }`) dit quand chaque ligne a été écrite : `t` = secondes,
//! `n` = rang de la ligne, `x` = son texte. Le texte en est retiré quand la note est verrouillée (`forget`).

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::txt::Block;
use crate::{images, lock, Db};

/// Taille maximale d'un son lu par Notes (l'interface le garde en mémoire pendant l'écoute).
const MAX_AUDIO: u64 = 300 * 1024 * 1024;
const MAX_TABLE: usize = 4 * 1024 * 1024;

pub fn is_audio(ext: &str) -> bool {
    ["mp3", "m4a", "ogg", "opus", "wav", "aac", "flac", "webm"].contains(&ext.to_ascii_lowercase().as_str())
}

/// `cours.mp3` -> `cours.moments.json`
fn table_path(audio: &Path) -> PathBuf {
    audio.with_extension("moments.json")
}

fn write_table(audio: &Path, table: &Value) -> Result<(), String> {
    let json = serde_json::to_vec(table).map_err(|e| e.to_string())?;
    if json.len() > MAX_TABLE {
        return Err("Trop de moments à retenir pour ce son.".into());
    }
    crate::store::write_atomic(&table_path(audio), &json).map_err(|e| format!("Impossible d'enregistrer les moments : {e}"))
}

/// Fichiers de son cités par une note (`[[audio/cours.mp3]]`).
fn links(blocks: &[Block]) -> Vec<String> {
    let cells = |b: &Block| b.rows.iter().flatten().flatten().filter_map(|r| r.link.clone()).collect::<Vec<_>>();
    let mut out: Vec<String> = blocks
        .iter()
        .flat_map(|b| b.runs.iter().filter_map(|r| r.link.clone()).chain(cells(b)))
        .filter_map(|l| l.strip_prefix("wiki:").map(str::to_string))
        .filter(|l| Path::new(l).extension().is_some_and(|e| is_audio(&e.to_string_lossy())))
        .collect();
    out.sort();
    out.dedup();
    out
}

fn resolve(src: &str, base: &Path, root: Option<&Path>) -> Option<PathBuf> {
    images::resolve_in(src, base, root, "audio", is_audio)
}

/// Chemin d'un son de la note. La note est relue à chaque fois : elle a pu être enregistrée ou déplacée.
fn find(store: &crate::Store, id: u64, src: &str, root: Option<&str>) -> Result<PathBuf, String> {
    let note = store.data.notes.iter().find(|n| n.id == id).ok_or("Cette note n'existe plus.")?;
    let base = match note.path.as_deref().and_then(|p| Path::new(p).parent()) {
        Some(d) => d.to_path_buf(),
        None => images::pending_dir(store.app_dir(), id),
    };
    resolve(src, &base, root.map(Path::new)).ok_or_else(|| format!("Son introuvable : {src}"))
}

/// Crée un fichier `.mp3` vide dans `dir` ; renvoie son chemin.
fn create(dir: &Path, name: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(dir).map_err(|e| format!("Impossible de créer le dossier « audio » : {e}"))?;
    let stem = images::clean_stem(&format!("{name}.mp3"));
    for n in 1..1000 {
        let p = dir.join(if n == 1 { format!("{stem}.mp3") } else { format!("{stem}-{n}.mp3") });
        match OpenOptions::new().write(true).create_new(true).open(&p) {
            Ok(_) => return Ok(p),
            Err(_) if p.exists() => continue,
            Err(e) => return Err(format!("Impossible de créer le fichier du son : {e}")),
        }
    }
    Err("Impossible de trouver un nom libre pour le son.".into())
}

/// Nouveau fichier de son de la note ; renvoie le chemin à écrire dans le lien.
#[tauri::command]
pub async fn audio_create(db: State<'_, Db>, id: u64, name: String, root: Option<String>) -> Result<String, String> {
    let store = lock(&db);
    let note = store.data.notes.iter().find(|n| n.id == id).ok_or("Cette note n'existe plus.")?;
    if note.sealed.is_some() {
        return Err("Une note verrouillée ne peut pas avoir de son : il resterait lisible à côté.".into());
    }
    if note.offline {
        return Err("Le disque de cette note n'est pas branché.".into());
    }
    let (images, base) = images::target(note.path.as_deref().map(Path::new), root.as_deref().map(Path::new), &images::pending_dir(store.app_dir(), id));
    let path = create(&images.with_file_name("audio"), &name)?;
    Ok(images::relative(&base, &path))
}

/// Ajoute un morceau (base64) à la fin du son. Le fichier n'est jamais recréé s'il a disparu.
#[tauri::command]
pub async fn audio_append(db: State<'_, Db>, id: u64, src: String, root: Option<String>, data: String) -> Result<u64, String> {
    let bytes = images::decode_base64(&data)?;
    // sous le verrou des données : la note ne peut pas être enregistrée ailleurs (`adopt`) au même moment
    let store = lock(&db);
    let path = find(&store, id, &src, root.as_deref())?;
    let fail = |e: std::io::Error| format!("Impossible d'écrire le son : {e}");
    let mut f = OpenOptions::new().append(true).open(&path).map_err(fail)?;
    let before = f.metadata().map_err(fail)?.len();
    if let Err(e) = f.write_all(&bytes) {
        // disque plein : le morceau, réessayé plus tard, ne sera pas en double
        let _ = f.set_len(before);
        return Err(fail(e));
    }
    Ok(before + bytes.len() as u64)
}

#[derive(Serialize)]
pub struct Sound {
    src: String,
    path: String,
    size: u64,
    table: Option<Value>,
}

/// Sons cités par une note : chemin, taille et table des moments (`null` : introuvable).
#[tauri::command]
pub async fn audio_info(db: State<'_, Db>, id: u64, srcs: Vec<String>, root: Option<String>) -> Result<Vec<Option<Sound>>, String> {
    let paths: Vec<Option<PathBuf>> = {
        let store = lock(&db);
        srcs.iter().map(|s| find(&store, id, s, root.as_deref()).ok()).collect()
    };
    let one = |(src, path): (String, Option<PathBuf>)| {
        let path = path?;
        let size = fs::metadata(&path).ok()?.len();
        let table = fs::read(table_path(&path)).ok().filter(|b| b.len() <= MAX_TABLE).and_then(|b| serde_json::from_slice(&b).ok());
        Some(Sound { src, path: path.to_string_lossy().into_owned(), size, table })
    };
    Ok(srcs.into_iter().zip(paths).map(one).collect())
}

/// Contenu d'un son, pour l'écouter.
#[tauri::command]
pub async fn audio_read(db: State<'_, Db>, id: u64, src: String, root: Option<String>) -> Result<tauri::ipc::Response, String> {
    let path = find(&lock(&db), id, &src, root.as_deref())?;
    let fail = |e: std::io::Error| format!("Impossible de lire le son : {e}");
    if fs::metadata(&path).map_err(fail)?.len() > MAX_AUDIO {
        return Err("Ce son est trop lourd pour Notes (300 Mo au plus) : ouvre-le avec une autre application.".into());
    }
    fs::read(&path).map(tauri::ipc::Response::new).map_err(fail)
}

/// Garde la table des moments d'un son.
#[tauri::command]
pub async fn audio_table(db: State<'_, Db>, id: u64, src: String, root: Option<String>, table: Value) -> Result<(), String> {
    let store = lock(&db);
    let path = find(&store, id, &src, root.as_deref())?;
    let sealed = store.data.notes.iter().any(|n| n.id == id && n.sealed.is_some());
    let mut table = table;
    if sealed {
        strip(&mut table);
    }
    write_table(&path, &table)
}

/// Met un son et sa table dans la Corbeille de l'ordinateur.
#[tauri::command]
pub async fn audio_remove(db: State<'_, Db>, id: u64, src: String, root: Option<String>) -> Result<(), String> {
    let path = find(&lock(&db), id, &src, root.as_deref())?;
    if !crate::store::send_to_trash(&path) {
        return Err("Impossible de mettre le son dans la Corbeille : supprime le fichier toi-même.".into());
    }
    let _ = fs::remove_file(table_path(&path));
    Ok(())
}

/* ------------------------------ vie d'une note (store.rs) ------------------------------ */

fn strip(table: &mut Value) {
    if let Some(list) = table.get_mut("m").and_then(Value::as_array_mut) {
        for m in list.iter_mut().filter_map(Value::as_object_mut) {
            m.remove("x");
        }
    }
}

/// Tables des sons d'une note, avant de la verrouiller.
pub fn tables(blocks: &[Block], base: &Path, root: Option<&Path>) -> Vec<PathBuf> {
    links(blocks).iter().filter_map(|l| resolve(l, base, root)).filter(|p| table_path(p).is_file()).collect()
}

/// Note verrouillée : le texte de ses lignes ne reste pas en clair dans les tables (les moments restent).
pub fn forget(audio: &[PathBuf]) {
    for p in audio {
        let t = table_path(p);
        let done = fs::read(&t).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()).is_some_and(|mut v| {
            strip(&mut v);
            write_table(p, &v).is_ok()
        });
        if !done {
            let _ = fs::remove_file(&t);
        }
    }
}

/// Fichiers d'une note rangés dans `from` et cités par un chemin simple (`audio/cours.mp3`).
fn inside(blocks: &[Block]) -> impl Iterator<Item = String> {
    links(blocks).into_iter().filter(|l| Path::new(l).components().all(|c| matches!(c, Component::Normal(_))))
}

fn copy_or_move(from: &Path, to: &Path, keep: bool) -> bool {
    (!keep && fs::rename(from, to).is_ok()) || fs::copy(from, to).is_ok()
}

fn relink(blocks: &mut [Block], old: &str, new: &str) {
    let (old, new) = (format!("wiki:{old}"), format!("wiki:{new}"));
    for r in blocks.iter_mut().flat_map(|b| b.runs.iter_mut()).filter(|r| r.link.as_deref() == Some(&old)) {
        r.link = Some(new.clone());
    }
}

/// Premier « Enregistrer » : les sons quittent le dossier de l'application pour celui du fichier.
/// À appeler avant `images::adopt`, qui supprime le dossier d'attente.
pub fn adopt(pending: &Path, blocks: &mut [Block], note_dir: &Path) {
    if !pending.join("audio").is_dir() {
        return;
    }
    for l in inside(blocks).collect::<Vec<_>>() {
        let from = pending.join(&l);
        if !from.is_file() {
            continue;
        }
        let stem = from.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let Ok(to) = create(&note_dir.join("audio"), &stem) else { continue };
        if !copy_or_move(&from, &to, false) {
            continue;
        }
        let _ = copy_or_move(&table_path(&from), &table_path(&to), false);
        relink(blocks, &l, &images::relative(note_dir, &to));
    }
}

/// Note dupliquée : ses sons sont copiés dans le dossier d'attente de la copie (rangés au premier « Enregistrer »).
pub fn copy(blocks: &mut [Block], base: &Path, pending: &Path) {
    for l in links(blocks) {
        let Some(from) = resolve(&l, base, None) else { continue };
        let Some(name) = from.file_name() else { continue };
        let to = pending.join("audio").join(name);
        if to.exists() || fs::create_dir_all(pending.join("audio")).is_err() || !copy_or_move(&from, &to, true) {
            continue;
        }
        let _ = copy_or_move(&table_path(&from), &table_path(&to), true);
        relink(blocks, &l, &images::relative(pending, &to));
    }
}

/* ------------------------------ ordinateur éveillé ------------------------------ */

/// Tant qu'elle existe, l'ordinateur ne se met pas en veille tout seul (l'écran peut s'éteindre).
struct Awake {
    #[cfg(windows)]
    _stop: std::sync::mpsc::Sender<()>,
    #[cfg(not(windows))]
    child: Option<std::process::Child>,
}

impl Awake {
    #[cfg(windows)]
    fn new() -> Self {
        use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
        let (stop, wait) = std::sync::mpsc::channel::<()>();
        // la demande appartient au fil qui la fait : il attend la fin (`stop` abandonné)
        let _ = std::thread::Builder::new().name("eveil".into()).spawn(move || {
            // SAFETY : appels sans pointeur
            unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
            let _ = wait.recv();
            unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
        });
        Self { _stop: stop }
    }

    /// Outil du système, qui s'arrête aussi tout seul si Notes disparaît.
    #[cfg(not(windows))]
    fn new() -> Self {
        let pid = std::process::id().to_string();
        let mut c = if cfg!(target_os = "macos") {
            let mut c = std::process::Command::new("caffeinate");
            c.args(["-i", "-w", &pid]);
            c
        } else {
            let mut c = std::process::Command::new("systemd-inhibit");
            c.args(["--what=idle:sleep", "--who=Notes", "--why=Enregistrement en cours", "tail", "-f", "/dev/null", &format!("--pid={pid}")]);
            c
        };
        let none = std::process::Stdio::null;
        Self { child: c.stdin(none()).stdout(none()).stderr(none()).spawn().ok() }
    }
}

#[cfg(not(windows))]
impl Drop for Awake {
    fn drop(&mut self) {
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
}

static AWAKE: Mutex<Option<Awake>> = Mutex::new(None);

/// Empêche la mise en veille (ou la permet de nouveau).
#[tauri::command]
pub async fn keep_awake(on: bool) {
    let mut a = AWAKE.lock().unwrap_or_else(|e| e.into_inner());
    if !on {
        *a = None;
    } else if a.is_none() {
        *a = Some(Awake::new());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::txt::Run;
    use serde_json::json;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-audio-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }
    fn link(to: &str) -> Block {
        Block { runs: vec![Run { text: "Cours".into(), link: Some(format!("wiki:{to}")), ..Default::default() }], ..Default::default() }
    }

    #[test]
    fn noms_et_liens() {
        let d = tmp("noms");
        let a = create(&d.join("audio"), "cours-2026-12-29-14h05").unwrap();
        let b = create(&d.join("audio"), "cours-2026-12-29-14h05").unwrap();
        assert_eq!(images::relative(&d, &a), "audio/cours-2026-12-29-14h05.mp3");
        assert_eq!(images::relative(&d, &b), "audio/cours-2026-12-29-14h05-2.mp3");
        assert_eq!(images::relative(&d, &create(&d.join("audio"), "../../é: x").unwrap()), "audio/é-x.mp3");
        assert!(table_path(&a).ends_with("audio/cours-2026-12-29-14h05.moments.json"));
        assert_eq!(links(&[link("audio/a.mp3"), link("Maths"), link("rapport.pdf"), link("audio/a.mp3")]), ["audio/a.mp3"]);
        // jamais un fichier d'un autre genre
        fs::write(d.join("note.txt"), "x").unwrap();
        assert!(resolve("note.txt", &d, None).is_none());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn premier_enregistrement_et_copie() {
        let d = tmp("adopter");
        let pending = images::pending_dir(&d.join("appli"), 7);
        let a = create(&pending.join("audio"), "cours").unwrap();
        fs::write(&a, b"son").unwrap();
        write_table(&a, &json!({ "m": [{ "t": 3, "n": 0, "x": "Bonjour" }] })).unwrap();
        let mut blocks = vec![link("audio/cours.mp3"), link("../ailleurs.mp3")];

        // la copie d'une note a ses propres sons
        let twin = images::pending_dir(&d.join("appli"), 8);
        copy(&mut blocks.clone(), &pending, &twin);
        assert_eq!(fs::read(twin.join("audio/cours.mp3")).unwrap(), b"son");
        assert!(twin.join("audio/cours.moments.json").is_file());

        // copie d'une note d'un sous-dossier de projet : le son était dans « ../audio »
        let sub = d.join("projet/Histoire");
        fs::create_dir_all(&sub).unwrap();
        fs::write(create(&d.join("projet/audio"), "x").unwrap(), b"projet").unwrap();
        let (mut b, twin) = (vec![link("../audio/x.mp3")], images::pending_dir(&d.join("appli"), 9));
        copy(&mut b, &sub, &twin);
        assert_eq!(links(&b), ["audio/x.mp3"]);
        assert_eq!(fs::read(twin.join("audio/x.mp3")).unwrap(), b"projet");

        // un autre « cours.mp3 » est déjà là : nouveau nom, lien corrigé
        let desk = d.join("Bureau");
        fs::create_dir_all(desk.join("audio")).unwrap();
        fs::write(desk.join("audio/cours.mp3"), b"autre").unwrap();
        adopt(&pending, &mut blocks, &desk);
        images::adopt(&pending, &mut blocks, &desk);
        assert_eq!(links(&blocks), ["../ailleurs.mp3", "audio/cours-2.mp3"]);
        assert_eq!(fs::read(desk.join("audio/cours-2.mp3")).unwrap(), b"son");
        assert_eq!(fs::read(desk.join("audio/cours.mp3")).unwrap(), b"autre");
        assert!(desk.join("audio/cours-2.moments.json").is_file());
        assert!(!pending.exists());
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn remplacer_un_fichier() {
        let d = tmp("remplacer");
        let p = d.join("cours (annoté).pdf");
        crate::replace_file(&p, b"un").unwrap();
        crate::replace_file(&p, b"deux").unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"deux");
        assert_eq!(fs::read_dir(&d).unwrap().count(), 1); // pas de reste
        let mut perm = fs::metadata(&p).unwrap().permissions();
        perm.set_readonly(true);
        fs::set_permissions(&p, perm.clone()).unwrap();
        assert!(crate::replace_file(&p, b"trois").unwrap_err().contains("lecture seule"));
        assert_eq!(fs::read(&p).unwrap(), b"deux");
        #[allow(clippy::permissions_set_readonly_false)]
        perm.set_readonly(false);
        fs::set_permissions(&p, perm).unwrap();
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn verrouiller_efface_le_texte() {
        let d = tmp("verrou");
        let a = create(&d.join("audio"), "cours").unwrap();
        write_table(&a, &json!({ "duree": 9, "m": [{ "t": 3, "n": 0, "x": "Secret" }] })).unwrap();
        let list = tables(&[link("audio/cours.mp3"), link("audio/absent.mp3")], &d, None);
        assert_eq!(list.len(), 1);
        forget(&list);
        let left = fs::read_to_string(table_path(&a)).unwrap();
        assert!(!left.contains("Secret"));
        assert_eq!(serde_json::from_str::<Value>(&left).unwrap(), json!({ "duree": 9, "m": [{ "t": 3, "n": 0 }] }));
        // table abîmée : effacée plutôt que laissée
        fs::write(table_path(&a), "Secret").unwrap();
        forget(&list);
        assert!(!table_path(&a).exists());
        let _ = fs::remove_dir_all(&d);
    }
}
