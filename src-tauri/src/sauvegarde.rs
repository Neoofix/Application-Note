//! Sauvegardes automatiques (désactivées par défaut : Paramètres › Fichiers).
//!
//! Une sauvegarde = un .zip daté (`Notes - sauvegarde 2026-12-22 14h05m33.zip`) dans le dossier
//! choisi (disque, clé USB, NAS, dossier cloud) :
//! - `notes-sauvegarde.json` : fichier témoin (date, nombre de notes, projets, avertissements) ;
//! - `notes/data.json`, `notes/images/…`, `notes/originaux/…`, `notes/extensions.json` (sans les
//!   clés et mots de passe), `notes/images-liees/…` (images à côté des fichiers des notes) ;
//! - `projets/<nom>/…` : fichiers des projets cochés, sans les dossiers lourds.
//!
//! Le zip est écrit en `.part`, relu en entier (CRC de chaque fichier), puis renommé. Seuls les
//! zips qui ont à la fois ce nom, le fichier témoin et l'identifiant de cet ordinateur sont
//! supprimés quand il y en a trop. Une note verrouillée reste chiffrée (`sealed`).
//!
//! Restaurer : les notes absentes sont ajoutées, jamais d'écrasement ; « tout remplacer » fait
//! d'abord une sauvegarde de l'état actuel dans `<appli>/sauvegardes/`. Les projets vont toujours
//! dans un nouveau dossier.
//!
//! Le réglage est gardé dans `<appli>/sauvegarde.json`. C'est l'interface qui appelle
//! `backup_tick` de temps en temps ; tout le travail se fait dans un fil à part.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, DateTime, ZipArchive, ZipWriter};

use crate::store::{is_under, now_ms, Data, Note, Store};
use crate::txt::Kind;
use crate::{cloud, ext, images, project};

const CONFIG: &str = "sauvegarde.json";
const WITNESS: &str = "notes-sauvegarde.json";
const PREFIX: &str = "Notes - sauvegarde ";
const DATA: &str = "notes/data.json";
const EXTENSIONS: &str = "notes/extensions.json";
const LINKED: &str = "notes/images-liees.json";
/// Dossier de préparation d'une restauration, dans le dossier de l'appli.
const STAGE: &str = "restauration-";
const DAY: i64 = 86_400_000;
/// Après un échec (disque absent, NAS éteint), on attend avant de réessayer tout seul.
const RETRY: i64 = 30 * 60_000;
const MO: u64 = 1024 * 1024;
/// Limites à la restauration (archive piégée).
const MAX_ENTRIES: usize = 500_000;
const MAX_JSON: u64 = 1024 * MO;
const MAX_RATIO: u64 = 200;
/// Avertissements et dossiers sautés gardés dans le compte rendu.
const MAX_LIST: usize = 100;
/// Sauvegardes de sécurité (« tout remplacer ») gardées dans le dossier de l'appli.
const KEEP_SAFETY: usize = 3;

/// Début du message d'erreur quand l'utilisateur annule.
pub const CANCELLED: &str = "Annulé";
/// Début du message d'erreur quand le dossier de sauvegarde ne répond pas.
pub const ABSENT: &str = "Dossier de sauvegarde introuvable";

pub static CANCEL: AtomicBool = AtomicBool::new(false);
static BUSY: AtomicBool = AtomicBool::new(false);
static PROGRESS: Mutex<Option<Progress>> = Mutex::new(None);
static CONFIG_LOCK: Mutex<()> = Mutex::new(());

/// Dossiers sautés par défaut (réglable).
const SKIP: &[&str] = &[
    "node_modules", "target", ".git", ".svn", ".hg", ".venv", "venv", "__pycache__", ".gradle", ".next", ".cache", "bin", "obj", "dist", "build", "$RECYCLE.BIN",
    "System Volume Information",
];
/// Noms trop courants pour être sautés partout : seulement à côté d'un fichier de projet de code.
const ONLY_IN_CODE: &[&str] = &["target", "bin", "obj", "dist", "build", "out", "vendor", "packages"];

/* ------------------------------ réglages ------------------------------ */

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub enabled: bool,
    /// Dossier où ranger les sauvegardes ; vide = pas encore choisi.
    pub dir: String,
    /// "day" ou "week".
    pub freq: String,
    /// Nombre de sauvegardes gardées.
    pub keep: usize,
    /// Projets sauvegardés (dossiers).
    pub projects: Vec<String>,
    /// Noms de dossiers sautés dans les projets.
    pub skip: Vec<String>,
    /// Fichiers plus gros (Mo) laissés de côté ; 0 = pas de limite.
    pub max_mb: u64,
    /// Identifie cet ordinateur : on ne supprime que ses propres sauvegardes.
    pub origin: String,
    /// Dernière sauvegarde réussie (ms), son fichier et ce qui a été laissé de côté.
    pub last_ok: Option<i64>,
    pub last_file: Option<String>,
    pub last_bytes: u64,
    pub last_notes: usize,
    pub last_files: usize,
    pub last_warnings: Vec<String>,
    /// Dernier essai, et son erreur s'il a échoué.
    pub last_try: Option<i64>,
    pub last_error: Option<String>,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            enabled: false,
            dir: String::new(),
            freq: "day".into(),
            keep: 10,
            projects: Vec::new(),
            skip: SKIP.iter().map(|s| s.to_string()).collect(),
            max_mb: 200,
            origin: String::new(),
            last_ok: None,
            last_file: None,
            last_bytes: 0,
            last_notes: 0,
            last_files: 0,
            last_warnings: Vec::new(),
            last_try: None,
            last_error: None,
        }
    }
}

/// Ce que l'interface peut changer.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choices {
    pub enabled: bool,
    pub dir: String,
    pub freq: String,
    pub keep: usize,
    pub projects: Vec<String>,
    pub skip: Vec<String>,
    pub max_mb: u64,
}

pub fn load_config(app_dir: &Path) -> Config {
    read_config(app_dir).unwrap_or_default()
}

/// Erreur seulement si le fichier existe mais ne peut pas être lu (antivirus, disque…).
fn read_config(app_dir: &Path) -> io::Result<Config> {
    match fs::read(app_dir.join(CONFIG)) {
        Ok(b) => Ok(serde_json::from_slice(&b).unwrap_or_default()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Config::default()),
        Err(e) => Err(e),
    }
}

/// Relit, modifie et réécrit les réglages (une seule modification à la fois).
fn update_config(app_dir: &Path, f: impl FnOnce(&mut Config)) -> Result<Config, String> {
    let _guard = CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    // illisible : ne pas remplacer les réglages par ceux d'origine (sauvegardes arrêtées en silence)
    let mut c = read_config(app_dir).map_err(|e| format!("Impossible de lire les réglages de sauvegarde : {e}"))?;
    f(&mut c);
    if c.origin.is_empty() {
        c.origin = format!("{:x}-{:x}", now_ms(), std::process::id());
    }
    let file = app_dir.join(CONFIG);
    let tmp = app_dir.join(format!("{CONFIG}.tmp"));
    let json = serde_json::to_vec_pretty(&c).map_err(|e| e.to_string())?;
    fs::write(&tmp, json).and_then(|_| fs::rename(&tmp, &file)).map_err(|e| format!("Impossible d'enregistrer les réglages de sauvegarde : {e}"))?;
    Ok(c)
}

pub fn set_choices(app_dir: &Path, ch: Choices) -> Result<Config, String> {
    let dir = ch.dir.trim().to_string();
    if !dir.is_empty() {
        let p = Path::new(&dir);
        if !p.is_absolute() {
            return Err("Choisis un dossier avec son chemin complet.".into());
        }
        if is_under(p, app_dir) {
            return Err("Choisis un autre dossier : celui-ci appartient à Notes, il serait perdu en même temps que les notes.".into());
        }
    }
    let mut seen = HashSet::new();
    let skip: Vec<String> = ch
        .skip
        .iter()
        .map(|s| s.trim().trim_matches(['/', '\\']).to_string())
        .filter(|s| !s.is_empty() && !s.contains(['/', '\\']) && seen.insert(s.to_lowercase()))
        .take(200)
        .collect();
    update_config(app_dir, |c| {
        if c.dir != dir || (ch.enabled && !c.enabled) {
            // nouveau dossier : l'ancienne erreur ne compte plus, on essaie tout de suite
            c.last_error = None;
            c.last_try = None;
        }
        c.enabled = ch.enabled && !dir.is_empty();
        c.dir = dir;
        c.freq = if ch.freq == "week" { "week".into() } else { "day".into() };
        c.keep = ch.keep.clamp(1, 100);
        c.projects = ch.projects;
        c.skip = skip;
        c.max_mb = ch.max_mb;
    })
}

/// Une sauvegarde automatique est-elle à faire ? `tz` : décalage de l'heure locale en minutes,
/// comme `Date.getTimezoneOffset()` (-60 en France l'hiver).
pub fn due(c: &Config, now: i64, tz: i64) -> bool {
    if !c.enabled || c.dir.is_empty() {
        return false;
    }
    if c.last_error.is_some() && c.last_try.is_some_and(|t| (0..RETRY).contains(&(now - t))) {
        return false;
    }
    let day = |ms: i64| (ms - tz * 60_000).div_euclid(DAY);
    match c.last_ok {
        None => true,
        Some(t) => {
            let days = day(now) - day(t);
            // négatif : l'horloge a reculé
            days < 0 || days >= if c.freq == "week" { 7 } else { 1 }
        }
    }
}

/* ------------------------------ progression ------------------------------ */

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// "scan", "copy", "verify", "clean" (sauvegarde) ; "safety", "projects", "notes" (restauration)
    pub phase: String,
    pub done: u64,
    pub total: u64,
    pub files: usize,
    pub name: String,
}

pub fn running() -> Option<Progress> {
    BUSY.load(Ordering::SeqCst).then(|| PROGRESS.lock().unwrap_or_else(|e| e.into_inner()).clone().unwrap_or_default())
}

/// Une seule sauvegarde ou restauration à la fois.
pub struct Busy;
impl Busy {
    pub fn take() -> Option<Busy> {
        if BUSY.swap(true, Ordering::SeqCst) {
            return None;
        }
        CANCEL.store(false, Ordering::SeqCst);
        *PROGRESS.lock().unwrap_or_else(|e| e.into_inner()) = None;
        Some(Busy)
    }
}
impl Drop for Busy {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::SeqCst);
    }
}

/// Envoie la progression (toutes les 100 ms au plus) et vérifie l'annulation.
struct Ticker<'a> {
    send: &'a mut dyn FnMut(&Progress),
    cancel: &'a AtomicBool,
    p: Progress,
    last: Option<Instant>,
}

impl Ticker<'_> {
    fn check(&self) -> Result<(), String> {
        if self.cancel.load(Ordering::SeqCst) { Err(CANCELLED.into()) } else { Ok(()) }
    }
    fn phase(&mut self, phase: &str, total: u64) {
        self.p = Progress { phase: phase.into(), total, ..Default::default() };
        self.last = None;
        self.tick();
    }
    fn tick(&mut self) {
        if self.last.is_none_or(|l| l.elapsed() >= Duration::from_millis(100)) {
            self.last = Some(Instant::now());
            *PROGRESS.lock().unwrap_or_else(|e| e.into_inner()) = Some(self.p.clone());
            (self.send)(&self.p);
        }
    }
    fn add(&mut self, bytes: u64) -> Result<(), String> {
        self.p.done += bytes;
        self.tick();
        self.check()
    }
}

/* ------------------------------ dates ------------------------------ */

/// (année, mois, jour, heure, minute, seconde) à l'heure locale.
fn local(ms: i64, tz: i64) -> (i64, u32, u32, u32, u32, u32) {
    let s = (ms - tz * 60_000).div_euclid(1000);
    let (y, m, d) = crate::store::civil_from_days(s.div_euclid(86_400));
    let r = s.rem_euclid(86_400) as u32;
    (y, m, d, r / 3600, r / 60 % 60, r % 60)
}

fn zip_date(ms: i64, tz: i64) -> DateTime {
    let (y, m, d, h, mi, s) = local(ms, tz);
    u16::try_from(y).ok().and_then(|y| DateTime::from_date_and_time(y, m as u8, d as u8, h as u8, mi as u8, s as u8).ok()).unwrap_or_default()
}

/// Date d'un fichier du zip (heure locale) → ms.
fn from_zip_date(d: DateTime, tz: i64) -> i64 {
    // jours depuis 1970 (calendrier grégorien)
    let (y, m) = (i64::from(d.year()) - i64::from(d.month() <= 2), i64::from(d.month()));
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + i64::from(d.day()) - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    let secs = days * 86_400 + i64::from(d.hour()) * 3600 + i64::from(d.minute()) * 60 + i64::from(d.second());
    secs * 1000 + tz * 60_000
}

fn mtime(m: &fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64)
}

/* ------------------------------ noms et témoin ------------------------------ */

fn file_name(ms: i64, tz: i64) -> String {
    let (y, m, d, h, mi, s) = local(ms, tz);
    format!("{PREFIX}{y:04}-{m:02}-{d:02} {h:02}h{mi:02}m{s:02}.zip")
}

/// Le nom est-il exactement celui d'une sauvegarde de Notes ?
fn is_backup_name(name: &str) -> bool {
    let Some(mid) = name.strip_prefix(PREFIX).and_then(|n| n.strip_suffix(".zip")) else { return false };
    let model = b"0000-00-00 00h00m00";
    mid.len() == model.len() && mid.bytes().zip(model).all(|(c, m)| if *m == b'0' { c.is_ascii_digit() } else { c == *m })
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedProject {
    pub name: String,
    /// Dossier d'origine.
    pub path: String,
    /// Dossier dans le zip : `projets/<dir>/`.
    pub dir: String,
    pub files: usize,
    pub bytes: u64,
}

/// Fichier témoin : prouve que le zip vient de Notes et décrit son contenu.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Witness {
    pub kind: String,
    pub format: u32,
    pub app: String,
    pub origin: String,
    pub date: i64,
    /// Faite juste avant un « tout remplacer ».
    pub safety: bool,
    pub notes: usize,
    pub trash: usize,
    pub sealed: usize,
    pub projects: Vec<SavedProject>,
    pub warnings: Vec<String>,
}

type Zip = ZipArchive<BufReader<fs::File>>;

fn open_zip(path: &Path) -> Result<Zip, String> {
    let f = fs::File::open(path).map_err(|e| project::io_msg("Impossible d'ouvrir la sauvegarde", &e))?;
    ZipArchive::new(BufReader::with_capacity(256 * 1024, f)).map_err(|_| "Ce fichier n'est pas une sauvegarde lisible (fichier abîmé ou incomplet).".to_string())
}

/// Lit une entrée en mémoire, `max` octets au plus. None si elle n'existe pas.
fn read_entry(zip: &mut Zip, name: &str, max: u64) -> Result<Option<Vec<u8>>, String> {
    let Some(i) = zip.index_for_name(name) else { return Ok(None) };
    let e = zip.by_index(i).map_err(|e| format!("Sauvegarde abîmée ({name}) : {e}"))?;
    let mut out = Vec::new();
    e.take(max + 1).read_to_end(&mut out).map_err(|e| format!("Sauvegarde abîmée ({name}) : {e}"))?;
    if out.len() as u64 > max {
        return Err(format!("Sauvegarde refusée : « {name} » est anormalement gros."));
    }
    Ok(Some(out))
}

fn witness(zip: &mut Zip) -> Result<Witness, String> {
    let bad = || "Ce .zip n'est pas une sauvegarde de Notes.".to_string();
    let w: Witness = serde_json::from_slice(&read_entry(zip, WITNESS, 16 * MO)?.ok_or_else(bad)?).map_err(|_| bad())?;
    if w.kind != "notes-sauvegarde" {
        return Err(bad());
    }
    if w.format > 1 {
        return Err("Cette sauvegarde vient d'une version plus récente de Notes : mets Notes à jour pour la restaurer.".into());
    }
    Ok(w)
}

/* ------------------------------ secrets des extensions ------------------------------ */

/// Un réglage d'extension qui ressemble à une clé, un jeton ou un mot de passe.
fn is_secret(key: &str, v: &Value) -> bool {
    let k: String = key.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect();
    let named = matches!(k.as_str(), "cle" | "clé" | "key" | "mdp" | "pass" | "auth" | "jeton" | "secret" | "cookie")
        || ["token", "secret", "password", "passwd", "motdepasse", "apikey", "cleapi", "cléapi", "jeton", "credential", "privatekey", "accesskey"].iter().any(|s| k.contains(s));
    let looks = v.as_str().is_some_and(|s| ["sk-", "ghp_", "github_pat_", "xoxb-", "Bearer "].iter().any(|p| s.starts_with(p)));
    // un nombre ou un oui / non n'est pas un secret (« maxTokens »)
    looks || (named && matches!(v, Value::String(_) | Value::Array(_) | Value::Object(_)))
}

/// Retire les secrets (clé API de l'extension Claude…). Vrai si quelque chose a été retiré.
fn strip_secrets(v: &mut Value) -> bool {
    let mut any = false;
    match v {
        Value::Object(m) => {
            let bad: Vec<String> = m.iter().filter(|(k, v)| is_secret(k, v)).map(|(k, _)| k.clone()).collect();
            any = !bad.is_empty();
            for k in bad {
                m.remove(&k);
            }
            for v in m.values_mut() {
                any |= strip_secrets(v);
            }
        }
        Value::Array(a) => {
            for v in a {
                any |= strip_secrets(v);
            }
        }
        _ => {}
    }
    any
}

/// Remet dans `new` les secrets de `cur` (la clé tapée sur cet ordinateur reste en place).
fn keep_secrets(new: &mut Value, cur: &Value) {
    let (Value::Object(n), Value::Object(c)) = (new, cur) else { return };
    for (k, v) in c {
        if is_secret(k, v) {
            n.insert(k.clone(), v.clone());
        } else if let Some(x) = n.get_mut(k) {
            keep_secrets(x, v);
        }
    }
}

/* ------------------------------ sauvegarder ------------------------------ */

/// Tout ce qu'il faut pour sauvegarder, sans garder le verrou sur les notes.
pub struct Job {
    app_dir: PathBuf,
    json: Vec<u8>,
    notes: usize,
    trash: usize,
    sealed: usize,
    /// Notes verrouillées (corbeille comprise) : numéro et titre.
    sealed_ids: Vec<(u64, String)>,
    /// (numéro de la note, chemin écrit dans la note, dossier du fichier, projet)
    linked: Vec<(u64, String, PathBuf, Option<PathBuf>)>,
    pub config: Config,
    safety: bool,
    /// Sauvegarde en cours de restauration : jamais supprimée par le ménage.
    protect: Option<PathBuf>,
    now: i64,
    tz: i64,
}

/// Photo des notes (rapide : le verrou est rendu tout de suite après).
pub fn prepare(store: &Store, config: Config, safety: bool, tz: i64) -> Result<Job, String> {
    let d = &store.data;
    // filet de sécurité : une note verrouillée ne part jamais avec du texte en clair
    let leak = |n: &Note| n.sealed.is_some() && (!n.blocks.is_empty() || n.unlocked);
    let json = if d.notes.iter().chain(&d.trash).any(leak) {
        let mut v = serde_json::to_value(d).map_err(|e| e.to_string())?;
        for list in ["notes", "trash"] {
            for n in v[list].as_array_mut().into_iter().flatten() {
                if n["sealed"].is_string() {
                    n["blocks"] = Value::Array(Vec::new());
                    n["unlocked"] = Value::Bool(false);
                }
            }
        }
        serde_json::to_vec(&v)
    } else {
        serde_json::to_vec(d)
    }
    .map_err(|e| e.to_string())?;
    let mut linked = Vec::new();
    for n in d.notes.iter().chain(&d.trash).filter(|n| n.sealed.is_none()) {
        let Some(path) = n.path.as_deref().map(Path::new) else { continue };
        let Some(parent) = path.parent() else { continue };
        // les images d'un projet sauvegardé y sont déjà
        if config.projects.iter().any(|p| is_under(path, Path::new(p))) {
            continue;
        }
        let root = d.settings.projects.iter().map(Path::new).find(|p| is_under(path, p)).map(Path::to_path_buf);
        for img in n.blocks.iter().filter(|b| b.kind == Kind::Img).filter_map(|b| b.img.clone()) {
            linked.push((n.id, img, parent.to_path_buf(), root.clone()));
        }
    }
    Ok(Job {
        app_dir: store.app_dir().to_path_buf(),
        json,
        notes: d.notes.len(),
        trash: d.trash.len(),
        sealed: d.notes.iter().filter(|n| n.sealed.is_some()).count(),
        sealed_ids: d.notes.iter().chain(&d.trash).filter(|n| n.sealed.is_some()).map(|n| (n.id, n.title.clone())).collect(),
        linked,
        config,
        safety,
        protect: None,
        now: now_ms(),
        tz,
    })
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Done {
    pub file: String,
    pub date: i64,
    pub bytes: u64,
    pub notes: usize,
    pub files: usize,
    pub warnings: Vec<String>,
    /// Anciennes sauvegardes supprimées.
    pub removed: usize,
}

/// Un fichier à mettre dans le zip.
struct Item {
    from: PathBuf,
    name: String,
    size: u64,
    time: i64,
}

#[derive(Default)]
struct Plan {
    items: Vec<Item>,
    dirs: Vec<String>,
    warnings: Vec<String>,
    more: usize,
}

impl Plan {
    fn warn(&mut self, msg: String) {
        if self.warnings.len() < MAX_LIST { self.warnings.push(msg) } else { self.more += 1 }
    }
}

/// Nom d'un fichier ou dossier dans le zip (le `\` est permis dans un nom sous Linux et Mac).
fn entry_part(name: &std::ffi::OsStr) -> String {
    name.to_string_lossy().replace(['\\', '/'], "_")
}

/// Un fichier de sauvegarde (terminé ou en cours) rangé dans `dest`.
fn is_own_backup(path: &Path, dest: &Path) -> bool {
    path.file_name().is_some_and(|n| {
        let n = n.to_string_lossy();
        is_backup_name(n.strip_suffix(".part").unwrap_or(&n))
    }) && path.parent().is_some_and(|p| same_dir(p, dest))
}

fn same_dir(a: &Path, b: &Path) -> bool {
    a == b || matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y)
}

/// Liste les fichiers de `dir`. `skip` : noms de dossiers sautés ; `max` : taille maximale (0 = aucune).
fn collect(dir: &Path, prefix: &str, skip: &HashSet<String>, max: u64, dest: &Path, plan: &mut Plan, t: &mut Ticker) -> Result<(usize, u64), String> {
    let mut stack = vec![(dir.to_path_buf(), prefix.to_string())];
    let (mut files, mut bytes) = (0, 0);
    while let Some((d, name)) = stack.pop() {
        t.p.files = plan.items.len();
        t.add(0)?;
        let rd = match fs::read_dir(&d) {
            Ok(rd) => rd,
            Err(e) => {
                plan.warn(project::io_msg(&format!("Dossier illisible « {} »", d.display()), &e));
                continue;
            }
        };
        let code = !skip.is_empty() && project::has_build_marker(&d);
        let mut empty = true;
        for e in rd.filter_map(Result::ok) {
            empty = false;
            let Ok(ft) = e.file_type() else { continue };
            // un lien peut sortir du dossier ou tourner en rond
            if ft.is_symlink() {
                plan.warn(format!("Lien laissé de côté : « {} »", e.path().display()));
                continue;
            }
            let part = entry_part(&e.file_name());
            let low = part.to_lowercase();
            if ft.is_dir() {
                if skip.contains(&low) && (code || !ONLY_IN_CODE.contains(&low.as_str())) {
                    continue;
                }
                stack.push((e.path(), format!("{name}/{part}")));
            } else if ft.is_file() {
                if is_own_backup(&e.path(), dest) {
                    continue;
                }
                let Ok(m) = e.metadata() else { continue };
                if max > 0 && m.len() > max {
                    plan.warn(format!("Trop gros ({} Mo) : « {} »", m.len() / MO, e.path().display()));
                    continue;
                }
                files += 1;
                bytes += m.len();
                plan.items.push(Item { from: e.path(), name: format!("{name}/{part}"), size: m.len(), time: mtime(&m) });
            }
        }
        if empty {
            plan.dirs.push(name);
        }
    }
    Ok((files, bytes))
}

/// Formats déjà compressés : rangés tels quels, c'est bien plus rapide.
fn packed(name: &str) -> bool {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "heic" | "zip" | "7z" | "rar" | "gz" | "xz" | "zst" | "jar" | "docx" | "xlsx" | "pptx" | "odt" | "mp3" | "ogg" | "m4a" | "flac" | "mp4" | "mkv" | "mov" | "webm" | "avi" | "woff2"
    )
}

fn full_disk(e: &io::Error) -> bool {
    e.kind() == io::ErrorKind::StorageFull
}

fn write_msg(e: impl Into<io::Error>) -> String {
    let e = e.into();
    if full_disk(&e) {
        "Plus de place dans le dossier de sauvegarde : libère de la place ou garde moins de sauvegardes.".into()
    } else {
        project::io_msg("Écriture impossible dans le dossier de sauvegarde", &e)
    }
}

/// Fait la sauvegarde. Ne touche à aucun fichier des notes ; `.part` supprimé si ça échoue.
pub fn run(job: &Job, dest: &Path, send: &mut dyn FnMut(&Progress), cancel: &AtomicBool) -> Result<Done, String> {
    let mut t = Ticker { send, cancel, p: Progress::default(), last: None };
    t.phase("scan", 0);
    if !cloud::exists_within(dest, Duration::from_secs(6)) {
        return Err(format!("{ABSENT} : « {} ». Le disque est peut-être débranché ou le NAS éteint.", dest.display()));
    }
    t.check()?;
    let mut when = job.now;
    while dest.join(file_name(when, job.tz)).exists() {
        when += 1000;
    }
    let target = dest.join(file_name(when, job.tz));
    let part = target.with_extension("zip.part");
    let res = write_zip(job, dest, &part, &mut t).and_then(|(files, warnings)| {
        t.check()?;
        fs::rename(&part, &target).map_err(write_msg)?;
        Ok((files, warnings))
    });
    let (files, mut warnings) = match res {
        Ok(r) => r,
        Err(e) => {
            let _ = fs::remove_file(&part);
            return Err(e);
        }
    };
    t.phase("clean", 0);
    let removed = prune(job, dest, &target).unwrap_or_else(|e| {
        warnings.push(e);
        0
    });
    Ok(Done {
        bytes: fs::metadata(&target).map(|m| m.len()).unwrap_or(0),
        file: target.to_string_lossy().into_owned(),
        date: job.now,
        notes: job.notes,
        files,
        warnings,
        removed,
    })
}

fn write_zip(job: &Job, dest: &Path, part: &Path, t: &mut Ticker) -> Result<(usize, Vec<String>), String> {
    let mut plan = Plan::default();
    // données de Notes : tout, sans limite de taille
    let none = HashSet::new();
    for folder in ["images", "originaux"] {
        let d = job.app_dir.join(folder);
        if d.is_dir() {
            collect(&d, &format!("notes/{folder}"), &none, 0, dest, &mut plan, t)?;
        }
    }
    // les images d'une note verrouillée ne sont pas chiffrées : elles ne partent pas en clair
    for (id, title) in &job.sealed_ids {
        let dir = format!("notes/images/{id}/");
        let before = plan.items.len();
        plan.items.retain(|i| !i.name.starts_with(&dir));
        if plan.items.len() < before {
            plan.warn(format!("Images de la note verrouillée « {title} » (elles ne sont pas chiffrées)"));
        }
    }
    // images rangées à côté des fichiers des notes (hors projets sauvegardés)
    let mut index: HashMap<u64, HashMap<String, String>> = HashMap::new();
    let mut seen: HashMap<PathBuf, String> = HashMap::new();
    for (id, src, base, root) in &job.linked {
        t.check()?;
        let Some(file) = images::resolve(src, base, root.as_deref()) else { continue };
        let name = match seen.get(&file) {
            Some(n) => n.clone(),
            None => {
                let Ok(m) = fs::metadata(&file) else { continue };
                if m.len() > images::MAX_IMAGE {
                    continue;
                }
                let n = format!("notes/images-liees/{}-{}", seen.len() + 1, entry_part(file.file_name().unwrap_or_default()));
                plan.items.push(Item { from: file.clone(), name: n.clone(), size: m.len(), time: mtime(&m) });
                seen.insert(file, n.clone());
                n
            }
        };
        index.entry(*id).or_default().insert(src.clone(), name);
    }
    // projets
    let skip: HashSet<String> = job.config.skip.iter().map(|s| s.to_lowercase()).collect();
    let mut projects: Vec<SavedProject> = Vec::new();
    for p in &job.config.projects {
        let dir = Path::new(p);
        if !cloud::exists_within(dir, Duration::from_secs(6)) {
            plan.warn(format!("Projet introuvable, pas sauvegardé cette fois : « {p} »"));
            continue;
        }
        let name = dir.file_name().map(entry_part).unwrap_or_else(|| "Projet".into());
        let mut folder = name.clone();
        let mut n = 2;
        while projects.iter().any(|q| q.dir.eq_ignore_ascii_case(&folder)) {
            folder = format!("{name} ({n})");
            n += 1;
        }
        let (files, bytes) = collect(dir, &format!("projets/{folder}"), &skip, job.config.max_mb * MO, dest, &mut plan, t)?;
        projects.push(SavedProject { name, path: p.clone(), dir: folder, files, bytes });
    }

    let total: u64 = plan.items.iter().map(|i| i.size).sum::<u64>() + job.json.len() as u64;
    t.phase("copy", total);
    let file = fs::File::create(part).map_err(write_msg)?;
    let mut zip = ZipWriter::new(BufWriter::with_capacity(256 * 1024, file));
    let opts = |time: i64| SimpleFileOptions::default().compression_method(CompressionMethod::Deflated).last_modified_time(zip_date(time, job.tz));
    let put = |zip: &mut ZipWriter<BufWriter<fs::File>>, name: &str, bytes: &[u8]| -> Result<(), String> {
        zip.start_file(name, opts(job.now).large_file(bytes.len() as u64 >= u64::from(u32::MAX))).map_err(write_msg)?;
        zip.write_all(bytes).map_err(write_msg)
    };
    put(&mut zip, DATA, &job.json)?;
    t.add(job.json.len() as u64)?;
    let mut exts = ext::data_all(&job.app_dir.join("extensions"));
    strip_secrets(&mut exts);
    put(&mut zip, EXTENSIONS, &serde_json::to_vec(&exts).map_err(|e| e.to_string())?)?;
    if !index.is_empty() {
        put(&mut zip, LINKED, &serde_json::to_vec(&index).map_err(|e| e.to_string())?)?;
    }
    for d in std::mem::take(&mut plan.dirs) {
        zip.add_directory(d, opts(job.now)).map_err(write_msg)?;
    }
    let items = std::mem::take(&mut plan.items);
    let mut buf = vec![0u8; 256 * 1024];
    let mut files = 0;
    for it in &items {
        t.p.name = it.name.rsplit('/').next().unwrap_or("").to_string();
        let before = t.p.done;
        let mut f = match fs::File::open(&it.from) {
            Ok(f) => f,
            Err(e) => {
                plan.warn(project::io_msg(&format!("Fichier laissé de côté « {} »", it.from.display()), &e));
                t.add(it.size)?;
                continue;
            }
        };
        let method = if packed(&it.name) { CompressionMethod::Stored } else { CompressionMethod::Deflated };
        // un fichier peut grossir pendant la copie : grande taille prévue dès 2 Go
        zip.start_file(it.name.as_str(), opts(it.time).compression_method(method).large_file(it.size >= 2 * 1024 * MO)).map_err(write_msg)?;
        // fichier qui grossit sans arrêt (journal) : on s'arrête un peu après sa taille du début
        let mut left = it.size.saturating_add(16 * MO);
        let mut bad = None;
        while left > 0 {
            let n = match f.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e) => {
                    bad = Some(e);
                    break;
                }
            };
            let n = n.min(usize::try_from(left).unwrap_or(n));
            zip.write_all(&buf[..n]).map_err(write_msg)?;
            left -= n as u64;
            t.add(n as u64)?;
        }
        t.p.done = before + it.size;
        match bad {
            // partie verrouillée par un autre programme : pas de moitié de fichier dans la sauvegarde
            Some(e) => {
                zip.abort_file().map_err(write_msg)?;
                plan.warn(project::io_msg(&format!("Fichier laissé de côté « {} »", it.from.display()), &e));
            }
            None => files += 1,
        }
        t.p.files = files;
    }
    let mut warnings = plan.warnings;
    if plan.more > 0 {
        warnings.push(format!("… et {} autres éléments laissés de côté.", plan.more));
    }
    let w = Witness {
        kind: "notes-sauvegarde".into(),
        format: 1,
        app: env!("CARGO_PKG_VERSION").into(),
        origin: job.config.origin.clone(),
        date: job.now,
        safety: job.safety,
        notes: job.notes,
        trash: job.trash,
        sealed: job.sealed,
        projects,
        warnings: warnings.clone(),
    };
    put(&mut zip, WITNESS, &serde_json::to_vec_pretty(&w).map_err(|e| e.to_string())?)?;
    let count = zip.finish().map_err(write_msg)?.into_inner().map_err(|e| write_msg(e.into_error())).and_then(|f| f.sync_all().map_err(write_msg));
    count?;
    verify(part, &job.json, t)?;
    Ok((files, warnings))
}

/// Relit tout le zip : chaque fichier est décompressé et son CRC vérifié.
fn verify(part: &Path, json: &[u8], t: &mut Ticker) -> Result<(), String> {
    let bad = |e: String| format!("La sauvegarde écrite est illisible ({e}) : elle a été supprimée. Vérifie le disque.");
    let mut zip = open_zip(part).map_err(bad)?;
    witness(&mut zip).map_err(bad)?;
    let total: u64 = zip.decompressed_size().and_then(|n| u64::try_from(n).ok()).unwrap_or(0);
    t.phase("verify", total);
    let mut buf = vec![0u8; 256 * 1024];
    for i in 0..zip.len() {
        let mut e = zip.by_index(i).map_err(|e| bad(e.to_string()))?;
        loop {
            let n = e.read(&mut buf).map_err(|e| bad(e.to_string()))?;
            if n == 0 {
                break;
            }
            t.add(n as u64)?;
        }
        t.p.files = i + 1;
    }
    match read_entry(&mut zip, DATA, MAX_JSON) {
        Ok(Some(b)) if b == json => Ok(()),
        _ => Err(bad("notes différentes".into())),
    }
}

/// Supprime les sauvegardes en trop : nom exact + fichier témoin + même ordinateur.
fn prune(job: &Job, dest: &Path, new: &Path) -> Result<usize, String> {
    // une sauvegarde sans aucune note ne chasse pas les précédentes
    if job.notes == 0 && !job.safety {
        return Ok(0);
    }
    let keep = if job.safety { KEEP_SAFETY } else { job.config.keep.max(1) };
    let Ok(rd) = fs::read_dir(dest) else { return Ok(0) };
    let mut old: Vec<(PathBuf, String)> = Vec::new();
    for e in rd.filter_map(Result::ok) {
        let name = e.file_name().to_string_lossy().into_owned();
        // reste d'une sauvegarde interrompue (Notes fermée pendant l'écriture)
        if name.strip_suffix(".part").is_some_and(is_backup_name) {
            if e.metadata().is_ok_and(|m| m.is_file() && now_ms() - mtime(&m) > DAY) {
                let _ = fs::remove_file(e.path());
            }
        } else if is_backup_name(&name) && e.path() != new && job.protect.as_deref() != Some(e.path().as_path()) && e.file_type().is_ok_and(|t| t.is_file()) {
            old.push((e.path(), name));
        }
    }
    if old.len() < keep {
        return Ok(0);
    }
    // le nom commence par la date : la plus récente d'abord
    old.sort_by(|a, b| b.1.cmp(&a.1));
    let read = |p: &Path| open_zip(p).and_then(|mut z| witness(&mut z)).ok();
    // projets absents cette fois (clé USB débranchée…) : leur dernière copie est gardée
    let here: HashSet<String> = read(new).map(|w| w.projects.into_iter().map(|p| p.path).collect()).unwrap_or_default();
    let mut wanted: HashSet<&String> = job.config.projects.iter().filter(|p| !here.contains(*p)).collect();
    let (mut kept, mut removed, mut failed) = (1, 0, 0);
    for (p, _) in old {
        let Some(w) = read(&p).filter(|w| w.origin == job.config.origin && w.safety == job.safety) else { continue };
        let last_copy = w.projects.iter().filter(|q| wanted.remove(&q.path)).count() > 0;
        if kept < keep {
            kept += 1;
        } else if !last_copy {
            if fs::remove_file(&p).is_ok() { removed += 1 } else { failed += 1 }
        }
    }
    if failed > 0 {
        return Err(format!("{failed} ancienne(s) sauvegarde(s) n'ont pas pu être supprimées."));
    }
    Ok(removed)
}

/// Sauvegarde complète dans le dossier des réglages, résultat noté dans `sauvegarde.json`.
pub fn backup(store: &Mutex<Store>, tz: i64, send: &mut dyn FnMut(&Progress), cancel: &AtomicBool) -> Result<Done, String> {
    let app_dir = store.lock().unwrap_or_else(|e| e.into_inner()).app_dir().to_path_buf();
    // crée l'identifiant de l'ordinateur au premier passage
    let config = update_config(&app_dir, |_| {})?;
    if config.dir.is_empty() {
        return Err("Choisis d'abord le dossier des sauvegardes.".into());
    }
    let dest = PathBuf::from(&config.dir);
    let job = prepare(&store.lock().unwrap_or_else(|e| e.into_inner()), config, false, tz)?;
    let res = run(&job, &dest, send, cancel);
    let _ = update_config(&app_dir, |c| {
        c.last_try = Some(now_ms());
        match &res {
            Ok(d) => {
                c.last_ok = Some(d.date);
                c.last_file = Some(d.file.clone());
                c.last_bytes = d.bytes;
                c.last_notes = d.notes;
                c.last_files = d.files;
                c.last_warnings = d.warnings.clone();
                c.last_error = None;
            }
            Err(e) => c.last_error = Some(e.clone()),
        }
    });
    res
}

/* ------------------------------ liste et aperçu ------------------------------ */

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub path: String,
    pub name: String,
    pub date: i64,
    pub bytes: u64,
    pub notes: usize,
    pub sealed: usize,
    pub projects: Vec<String>,
    pub safety: bool,
    /// Faite par un autre ordinateur (ou une autre installation de Notes).
    pub other: bool,
}

/// Sauvegardes trouvées : dans `dir` (ou le dossier des réglages) et les copies de sécurité de l'appli.
pub fn list(app_dir: &Path, dir: Option<&Path>) -> Result<Vec<Found>, String> {
    let config = load_config(app_dir);
    let mut dirs = vec![app_dir.join("sauvegardes")];
    if let Some(d) = dir.map(Path::to_path_buf).or_else(|| (!config.dir.is_empty()).then(|| PathBuf::from(&config.dir))) {
        if !cloud::exists_within(&d, Duration::from_secs(6)) {
            return Err(format!("{ABSENT} : « {} ». Le disque est peut-être débranché ou le NAS éteint.", d.display()));
        }
        dirs.push(d);
    }
    let mut out = Vec::new();
    for d in dirs {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        let zips = rd.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) && p.is_file());
        for p in zips.take(500) {
            let Ok(w) = open_zip(&p).and_then(|mut z| witness(&mut z)) else { continue };
            out.push(Found {
                name: p.file_name().unwrap_or_default().to_string_lossy().into_owned(),
                bytes: fs::metadata(&p).map(|m| m.len()).unwrap_or(0),
                path: p.to_string_lossy().into_owned(),
                date: w.date,
                notes: w.notes,
                sealed: w.sealed,
                projects: w.projects.into_iter().map(|p| p.name).collect(),
                safety: w.safety,
                other: w.origin != config.origin,
            });
        }
    }
    out.sort_by_key(|f| std::cmp::Reverse(f.date));
    Ok(out)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteInfo {
    pub title: String,
    pub updated: i64,
    pub sealed: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub name: String,
    pub path: String,
    pub dir: String,
    pub files: usize,
    pub bytes: u64,
    /// Le dossier d'origine existe encore.
    pub exists: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub path: String,
    pub date: i64,
    pub app: String,
    pub bytes: u64,
    pub notes: usize,
    pub trash: usize,
    /// Notes qui ne sont plus dans Notes.
    pub missing: Vec<NoteInfo>,
    /// Notes encore là, mais dont le contenu a changé depuis.
    pub changed: Vec<NoteInfo>,
    pub projects: Vec<ProjectInfo>,
    pub warnings: Vec<String>,
}

/// Limites contre les archives piégées, avant de lire quoi que ce soit d'autre que le témoin.
fn check_archive(zip: &mut Zip, path: &Path) -> Result<(), String> {
    if zip.len() > MAX_ENTRIES {
        return Err("Sauvegarde refusée : trop de fichiers.".into());
    }
    let size = fs::metadata(path).map(|m| m.len()).unwrap_or(0).max(1);
    let total = zip.decompressed_size().unwrap_or(u128::MAX);
    if total > u128::from(500 * MO) && total / u128::from(size) > u128::from(MAX_RATIO) {
        return Err("Sauvegarde refusée : elle deviendrait anormalement grosse une fois décompressée.".into());
    }
    if zip.has_overlapping_files().unwrap_or(true) {
        return Err("Sauvegarde refusée : fichier abîmé ou fabriqué.".into());
    }
    Ok(())
}

fn read_data(zip: &mut Zip) -> Result<Data, String> {
    let b = read_entry(zip, DATA, MAX_JSON)?.ok_or("Cette sauvegarde ne contient pas les notes.")?;
    serde_json::from_slice(&b).map_err(|_| "Les notes de cette sauvegarde sont illisibles.".into())
}

/// Le contenu de la note a-t-il changé ?
fn differs(a: &Note, b: &Note) -> bool {
    a.sealed != b.sealed || a.title != b.title || a.blocks.len() != b.blocks.len() || a.blocks.iter().zip(&b.blocks).any(|(x, y)| !x.same_content(y))
}

/// Notes de la sauvegarde à ajouter, et anciennes versions de notes modifiées.
/// Les notes d'un projet sauvegardé dont le fichier existe encore ne manquent pas, ni celles
/// de la corbeille (on les restaure de là).
/// `here` : fichiers de ces notes encore sur le disque (`on_disk`).
fn compare<'a>(saved: &'a Data, now: &Data, here: &HashSet<String>) -> (Vec<&'a Note>, Vec<&'a Note>) {
    let by_id: HashMap<u64, &Note> = now.notes.iter().map(|n| (n.id, n)).collect();
    let trash: HashSet<u64> = now.trash.iter().map(|n| n.id).collect();
    let paths: HashSet<&str> = now.notes.iter().filter_map(|n| n.path.as_deref()).collect();
    let (mut missing, mut changed) = (Vec::new(), Vec::new());
    for n in &saved.notes {
        if let Some(cur) = by_id.get(&n.id) {
            if differs(n, cur) && !(n.sealed.is_none() && n.blocks.is_empty()) {
                changed.push(n);
            }
            continue;
        }
        let linked = n.path.as_deref().is_some_and(|p| paths.contains(p) || here.contains(p));
        if !trash.contains(&n.id) && !linked {
            missing.push(n);
        }
    }
    (missing, changed)
}

/// Fichiers des notes de projets sauvegardés qui existent encore ; à chercher sans tenir le
/// verrou des notes (un lecteur réseau débranché met longtemps à répondre).
fn on_disk(saved: &Data, w: &Witness) -> HashSet<String> {
    let in_project = |p: &&String| w.projects.iter().any(|q| is_under(Path::new(p), Path::new(&q.path)));
    saved.notes.iter().filter_map(|n| n.path.as_ref()).filter(in_project).filter(|p| Path::new(p).exists()).cloned().collect()
}

pub fn preview(store: &Mutex<Store>, path: &Path) -> Result<Preview, String> {
    let mut zip = open_zip(path)?;
    let w = witness(&mut zip)?;
    check_archive(&mut zip, path)?;
    let saved = read_data(&mut zip)?;
    let here = on_disk(&saved, &w);
    let store = store.lock().unwrap_or_else(|e| e.into_inner());
    let (missing, changed) = compare(&saved, &store.data, &here);
    let info = |v: Vec<&Note>| v.into_iter().map(|n| NoteInfo { title: n.title.clone(), updated: n.updated, sealed: n.sealed.is_some() }).collect();
    Ok(Preview {
        path: path.to_string_lossy().into_owned(),
        date: w.date,
        app: w.app.clone(),
        bytes: fs::metadata(path).map(|m| m.len()).unwrap_or(0),
        notes: saved.notes.len(),
        trash: saved.trash.len(),
        missing: info(missing),
        changed: info(changed),
        projects: w
            .projects
            .iter()
            .map(|p| ProjectInfo { name: p.name.clone(), path: p.path.clone(), dir: p.dir.clone(), files: p.files, bytes: p.bytes, exists: Path::new(&p.path).is_dir() })
            .collect(),
        warnings: w.warnings,
    })
}

/* ------------------------------ restaurer ------------------------------ */

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub path: String,
    /// "add" (ajouter ce qui manque), "replace" (tout remplacer) ou "none" (projets seulement).
    pub notes: String,
    /// Avec "add" : ajouter aussi l'ancienne version des notes modifiées depuis, en copie.
    pub copies: bool,
    /// `dir` des projets à restaurer.
    pub projects: Vec<String>,
    /// Dossier où les ranger ; None = Documents › Projets Notes.
    pub parent: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    /// Notes ajoutées (pour la liste) ; vide avec "replace" : l'interface se recharge.
    pub notes: Vec<Note>,
    pub added: usize,
    pub copies: usize,
    pub replaced: bool,
    /// Dossiers des projets restaurés.
    pub projects: Vec<String>,
    /// Sauvegarde de l'état d'avant (« tout remplacer »).
    pub safety: Option<String>,
    pub warnings: Vec<String>,
}

/// Nom d'une entrée → morceaux de chemin sûrs (jamais « .. », ni chemin absolu, ni disque).
fn safe_parts(rel: &str) -> Option<Vec<String>> {
    let mut out = Vec::new();
    for part in rel.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." || part.contains(['\0', '\\']) {
            return None;
        }
        out.push(if cfg!(windows) { windows_name(part) } else { part.to_string() });
    }
    (!out.is_empty()).then_some(out)
}

/// Nom accepté par Windows (une sauvegarde faite sur Mac ou Linux peut contenir `:` ou `?`).
fn windows_name(part: &str) -> String {
    let n: String = part.chars().map(|c| if c.is_control() || r#":*?"<>|"#.contains(c) { '_' } else { c }).collect();
    let n = n.trim_end_matches(['.', ' ']).to_string();
    if project::check_name(&n).is_ok() { n } else { format!("_{n}") }
}

/// Décompresse les entrées `prefix…` dans `dest`. Un nom déjà pris n'est jamais écrasé.
fn extract(zip: &mut Zip, entries: &[(usize, String)], dest: &Path, tz: i64, t: &mut Ticker) -> Result<usize, String> {
    let refused = |name: &str| format!("Sauvegarde refusée : le chemin « {name} » sort du dossier.");
    let fail = |e: io::Error| if full_disk(&e) { "Plus de place sur le disque.".to_string() } else { project::io_msg("Restauration impossible", &e) };
    let mut buf = vec![0u8; 256 * 1024];
    let mut files = 0;
    for (i, rel) in entries {
        t.check()?;
        let mut e = zip.by_index(*i).map_err(|e| format!("Sauvegarde abîmée ({rel}) : {e}"))?;
        if e.is_symlink() {
            return Err(refused(rel));
        }
        let Some(parts) = safe_parts(rel) else {
            if rel.is_empty() || rel == "/" {
                continue;
            }
            return Err(refused(rel));
        };
        let mut out = dest.to_path_buf();
        out.extend(&parts);
        if e.is_dir() {
            fs::create_dir_all(&out).map_err(fail)?;
            continue;
        }
        if let Some(p) = out.parent() {
            fs::create_dir_all(p).map_err(fail)?;
        }
        // noms qui ne diffèrent que par la casse, ou rendus identiques par Windows
        let mut n = 2;
        while out.exists() {
            let base = Path::new(parts.last().map(String::as_str).unwrap_or(""));
            let stem = base.file_stem().unwrap_or_default().to_string_lossy();
            let ext = base.extension().map(|x| format!(".{}", x.to_string_lossy())).unwrap_or_default();
            out.set_file_name(format!("{stem} ({n}){ext}"));
            n += 1;
        }
        t.p.name = parts.last().cloned().unwrap_or_default();
        let declared = e.size();
        let time = e.last_modified();
        let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&out).map_err(fail)?;
        let mut got = 0u64;
        loop {
            let n = e.read(&mut buf).map_err(|e| format!("Sauvegarde abîmée ({rel}) : {e}"))?;
            if n == 0 {
                break;
            }
            got += n as u64;
            if got > declared {
                return Err("Sauvegarde refusée : fichier abîmé ou fabriqué.".into());
            }
            f.write_all(&buf[..n]).map_err(fail)?;
            t.add(n as u64)?;
        }
        if let Some(d) = time {
            let ms = from_zip_date(d, tz);
            if ms > 0 {
                let _ = f.set_modified(UNIX_EPOCH + Duration::from_millis(ms as u64));
            }
        }
        files += 1;
        t.p.files = files;
    }
    Ok(files)
}

/// Dossiers créés par la restauration, effacés si elle n'aboutit pas.
struct Cleanup(Vec<PathBuf>);
impl Drop for Cleanup {
    fn drop(&mut self) {
        for d in &self.0 {
            let _ = fs::remove_dir_all(d);
        }
    }
}

pub fn restore(store: &Mutex<Store>, req: &Request, tz: i64, send: &mut dyn FnMut(&Progress), cancel: &AtomicBool) -> Result<Restored, String> {
    let lock = || store.lock().unwrap_or_else(|e| e.into_inner());
    let path = Path::new(&req.path);
    let app_dir = lock().app_dir().to_path_buf();
    // reste d'une restauration coupée (Notes fermée pendant ce temps)
    for e in fs::read_dir(&app_dir).into_iter().flatten().filter_map(Result::ok) {
        if e.file_name().to_string_lossy().starts_with(STAGE) && e.path().is_dir() {
            let _ = fs::remove_dir_all(e.path());
        }
    }
    let mut zip = open_zip(path)?;
    let w = witness(&mut zip)?;
    check_archive(&mut zip, path)?;
    let replace = req.notes == "replace";
    let saved = if req.notes == "none" { None } else { Some(read_data(&mut zip)?) };
    let mut report = Restored { notes: Vec::new(), added: 0, copies: 0, replaced: replace, projects: Vec::new(), safety: None, warnings: Vec::new() };

    // 1. état actuel mis de côté
    if replace {
        send(&Progress { phase: "safety".into(), ..Default::default() });
        let folder = app_dir.join("sauvegardes");
        fs::create_dir_all(&folder).map_err(write_msg)?;
        let config = Config { projects: Vec::new(), ..update_config(&app_dir, |_| {})? };
        let mut job = prepare(&lock(), config, true, tz)?;
        job.protect = Some(path.to_path_buf());
        let mut quiet = |p: &Progress| send(&Progress { phase: "safety".into(), ..p.clone() });
        let done = run(&job, &folder, &mut quiet, cancel).map_err(|e| if e == CANCELLED { e } else { format!("Rien n'a été remplacé : l'état actuel n'a pas pu être sauvegardé ({e})") })?;
        report.safety = Some(done.file);
    }

    let names: Vec<String> = (0..zip.len()).map(|i| zip.name_for_index(i).and_then(|n| n.ok()).map(|n| n.into_owned()).unwrap_or_default()).collect();
    let under = |prefix: &str| -> Vec<(usize, String)> { names.iter().enumerate().filter_map(|(i, n)| n.strip_prefix(prefix).map(|r| (i, r.to_string()))).collect() };
    let mut t = Ticker { send, cancel, p: Progress::default(), last: None };

    // 2. projets, chacun dans un nouveau dossier
    let mut cleanup = Cleanup(Vec::new());
    // (dossier d'origine qui n'existe plus, nouveau dossier)
    let mut moved: Vec<(PathBuf, PathBuf)> = Vec::new();
    let chosen: Vec<&SavedProject> = w.projects.iter().filter(|p| req.projects.contains(&p.dir)).collect();
    t.phase("projects", chosen.iter().map(|p| p.bytes).sum());
    for p in chosen {
        let from = PathBuf::from(&p.path);
        let gone = !from.exists();
        let dir = project::new_project_dir(req.parent.as_deref().filter(|d| !d.is_empty()).map(Path::new), &p.name)?;
        cleanup.0.push(dir.clone());
        extract(&mut zip, &under(&format!("projets/{}/", p.dir)), &dir, tz, &mut t)?;
        report.projects.push(dir.to_string_lossy().into_owned());
        if gone {
            moved.push((from, dir));
        }
    }
    // un projet dont le dossier d'origine n'existe plus : ses notes suivent le nouveau dossier
    let new_place = |p: &str| -> Option<PathBuf> {
        let p = Path::new(p);
        let (from, to) = moved.iter().find(|(from, _)| is_under(p, from))?;
        let rel = p.components().skip(from.components().count());
        Some(to.join(rel.collect::<PathBuf>())).filter(|n| n.exists())
    };

    // 3. notes : préparées dans un dossier à part, puis mises en place d'un coup
    if let Some(mut saved) = saved {
        let (mut picked, copies): (Vec<(u64, Note)>, usize) = if replace {
            (saved.notes.iter().chain(&saved.trash).map(|n| (n.id, n.clone())).collect(), 0)
        } else {
            let here = on_disk(&saved, &w);
            let store = lock();
            let (missing, changed) = compare(&saved, &store.data, &here);
            // les notes d'un projet qu'on vient de restaurer sont déjà dans son dossier
            let mut v: Vec<(u64, Note)> =
                missing.into_iter().filter(|n| n.path.as_deref().is_none_or(|p| new_place(p).is_none())).map(|n| (n.id, n.clone())).collect();
            let mut copies = 0;
            if req.copies {
                // numéros du passé : une note créée pendant ce temps ne peut pas tomber dessus
                let taken: HashSet<u64> = store.data.notes.iter().chain(&store.data.trash).map(|n| n.id).chain(v.iter().map(|x| x.0)).collect();
                let mut id = now_ms() as u64 - 60_000;
                let (y, m, d, ..) = local(w.date, tz);
                for n in changed {
                    while taken.contains(&id) {
                        id -= 1;
                    }
                    let mut c = n.clone();
                    c.id = id;
                    c.title = format!("{} (sauvegarde du {d:02}-{m:02}-{y:04})", if n.title.trim().is_empty() { "Sans titre" } else { n.title.trim() });
                    c.pinned = false;
                    c.remind = None;
                    id -= 1;
                    copies += 1;
                    v.push((n.id, c));
                }
            }
            (v, copies)
        };
        let stage = app_dir.join(format!("{STAGE}{}", now_ms()));
        cleanup.0.push(stage.clone());
        let index: HashMap<String, HashMap<String, String>> =
            read_entry(&mut zip, LINKED, 64 * MO)?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        // fichiers de chaque note : une seule lecture de la liste
        let mut groups: HashMap<(&str, u64), Vec<(usize, String)>> = HashMap::new();
        for (i, n) in names.iter().enumerate() {
            for kind in ["images", "originaux"] {
                let Some((id, rel)) = n.strip_prefix("notes/").and_then(|r| r.strip_prefix(kind)).and_then(|r| r.strip_prefix('/')).and_then(|r| r.split_once('/')) else { continue };
                if let Ok(id) = id.parse() {
                    groups.entry((kind, id)).or_default().push((i, rel.to_string()));
                }
            }
        }
        t.phase("notes", 0);
        for (old, n) in &mut picked {
            t.add(0)?;
            for kind in ["images", "originaux"] {
                if let Some(g) = groups.get(&(kind, *old)) {
                    extract(&mut zip, g, &stage.join(kind).join(n.id.to_string()), tz, &mut t)?;
                }
            }
            place_note(n, *old, &app_dir, &stage, &new_place, &mut zip, &index, &w)?;
        }
        t.check()?;
        let exts: Value = read_entry(&mut zip, EXTENSIONS, 64 * MO)?.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
        let mut store = lock();
        if replace {
            store.relock_all();
            let count = saved.notes.len();
            let mut notes: Vec<Note> = picked.into_iter().map(|(_, n)| n).collect();
            let trash = notes.split_off(count);
            report.added = notes.len();
            for p in saved.settings.projects.iter_mut().chain(saved.settings.project.as_mut()) {
                if let Some(n) = moved.iter().find(|(from, _)| is_under(Path::new(p), from)) {
                    *p = n.1.to_string_lossy().into_owned();
                }
            }
            let old = Data {
                notes: std::mem::replace(&mut store.data.notes, notes),
                trash: std::mem::replace(&mut store.data.trash, trash),
                settings: std::mem::replace(&mut store.data.settings, saved.settings),
                ..Default::default()
            };
            if let Err(e) = store.save() {
                store.data.notes = old.notes;
                store.data.trash = old.trash;
                store.data.settings = old.settings;
                return Err(write_msg(e));
            }
            for kind in ["images", "originaux"] {
                let (cur, new) = (app_dir.join(kind), stage.join(kind));
                let _ = fs::remove_dir_all(&cur);
                if new.is_dir() && fs::rename(&new, &cur).is_err() {
                    report.warnings.push(format!("Certaines images ou documents n'ont pas pu être remis en place ({kind})."));
                }
            }
        } else {
            // une note revenue entre-temps (rouverte, sortie de la corbeille) n'est pas ajoutée deux fois
            let here: HashSet<u64> = store.data.notes.iter().chain(&store.data.trash).map(|n| n.id).collect();
            let notes: Vec<Note> = picked.into_iter().map(|(_, n)| n).filter(|n| !here.contains(&n.id)).collect();
            for n in &notes {
                for kind in ["images", "originaux"] {
                    let (from, to) = (stage.join(kind).join(n.id.to_string()), app_dir.join(kind).join(n.id.to_string()));
                    if from.is_dir() {
                        let _ = fs::remove_dir_all(&to);
                        let _ = fs::create_dir_all(app_dir.join(kind));
                        if fs::rename(&from, &to).is_err() {
                            report.warnings.push(format!("Images ou document d'origine perdus pour « {} ».", n.title));
                        }
                    }
                }
            }
            report.notes = notes.iter().map(|n| store.view(n)).collect();
            report.copies = copies;
            report.added = notes.len() - copies.min(notes.len());
            let len = notes.len();
            store.data.notes.splice(0..0, notes);
            if let Err(e) = store.save() {
                store.data.notes.drain(..len);
                return Err(write_msg(e));
            }
        }
        store.scrub_history();
        drop(store);
        restore_extensions(&app_dir.join("extensions"), exts, replace);
        // le dossier de préparation est effacé, pas les projets
        cleanup.0 = vec![stage];
    } else {
        cleanup.0.clear();
    }
    Ok(report)
}

/// Adapte une note à cet ordinateur : fichier lié retrouvé (sinon note sans fichier, avec ses images).
#[allow(clippy::too_many_arguments)]
fn place_note(
    n: &mut Note,
    old: u64,
    app_dir: &Path,
    stage: &Path,
    new_place: &dyn Fn(&str) -> Option<PathBuf>,
    zip: &mut Zip,
    index: &HashMap<String, HashMap<String, String>>,
    w: &Witness,
) -> Result<(), String> {
    let copy = n.id != old;
    n.unlocked = false;
    if n.sealed.is_some() {
        n.blocks.clear();
    }
    // comme à chaque enregistrement : pas de lien javascript: venu d'une sauvegarde fabriquée
    crate::txt::sanitize_blocks(&mut n.blocks);
    // copie du document d'origine : toujours dans le dossier de Notes de cet ordinateur
    n.original = n.original.as_deref().and_then(|o| o.rsplit(['/', '\\']).next()).and_then(|name| {
        let name = safe_parts(name)?.pop()?;
        stage.join("originaux").join(n.id.to_string()).join(&name).is_file().then(|| app_dir.join("originaux").join(n.id.to_string()).join(&name).to_string_lossy().into_owned())
    });
    if n.remind.as_ref().is_some_and(|r| r.repeat.is_none() && r.at < now_ms()) {
        n.remind = None;
    }
    let Some(p) = n.path.clone() else { return Ok(()) };
    if n.deleted.is_some() && n.file_trashed {
        // son fichier est dans la Corbeille de l'ordinateur : « Restaurer » s'en occupe
        return Ok(());
    }
    if !copy {
        if let Some(q) = new_place(&p) {
            n.path = Some(q.to_string_lossy().into_owned());
            n.synced = None;
            return Ok(());
        }
        if Path::new(&p).is_file() {
            // le fichier sur le disque fait foi : relu à l'ouverture
            n.synced = None;
            return Ok(());
        }
    }
    // plus de fichier : la note garde son contenu, « Enregistrer » en créera un nouveau
    if n.sealed.is_none() {
        let name = p.rsplit(['/', '\\']).next().unwrap_or("");
        if let Some((_, ext)) = name.rsplit_once('.').filter(|(_, e)| !e.is_empty() && !e.eq_ignore_ascii_case("txt")) {
            n.ext = Some(ext.to_ascii_lowercase());
        }
    }
    n.path = None;
    n.synced = None;
    // ses images : à part dans le zip, ou avec les fichiers du projet
    let map = index.get(&old.to_string());
    let pending = stage.join("images").join(n.id.to_string());
    for b in n.blocks.iter_mut().filter(|b| b.kind == Kind::Img) {
        let Some(img) = b.img.as_deref() else { continue };
        let Some((entry, name)) = map
            .and_then(|m| m.get(img))
            .filter(|e| e.starts_with("notes/images-liees/"))
            .and_then(|e| Some((e.clone(), e.rsplit('/').next()?.split_once('-')?.1.to_string())))
            .or_else(|| project_image(&p, img, w))
        else {
            continue;
        };
        let Some(bytes) = read_entry(zip, &entry, images::MAX_IMAGE).unwrap_or(None) else { continue };
        if let Ok(rel) = images::add(&pending.join("images"), &pending, &name, &bytes) {
            b.img = Some(rel);
        }
    }
    Ok(())
}

/// Image d'une note rangée dans un projet sauvegardé : (entrée du zip, nom du fichier).
fn project_image(note: &str, img: &str, w: &Witness) -> Option<(String, String)> {
    let p = w.projects.iter().find(|p| is_under(Path::new(note), Path::new(&p.path)))?;
    let rel = note.get(p.path.trim_end_matches(['/', '\\']).len()..)?.replace('\\', "/");
    let mut parts: Vec<&str> = rel.split('/').filter(|s| !s.is_empty()).collect();
    parts.pop();
    for s in img.split(['/', '\\']) {
        match s {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            s => parts.push(s),
        }
    }
    Some((format!("projets/{}/{}", p.dir, parts.join("/")), parts.last()?.to_string()))
}

/// Réglages des extensions. Sans « tout remplacer », seules celles qui n'en ont pas en reçoivent.
/// Les clés tapées sur cet ordinateur restent en place.
fn restore_extensions(root: &Path, saved: Value, replace: bool) {
    let Value::Object(saved) = saved else { return };
    let cur = ext::data_all(root);
    for (id, mut v) in saved {
        strip_secrets(&mut v);
        match cur.get(&id) {
            Some(_) if !replace => continue,
            Some(c) => keep_secrets(&mut v, c),
            None => {}
        }
        let _ = ext::data_set(root, &id, v);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::txt::{Block, Run};

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n0000";

    struct Tmp(PathBuf);
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn tmp(name: &str) -> Tmp {
        let d = std::env::temp_dir().join(format!("notes-sauvegarde-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        // nom long sous Windows, sans le préfixe `\\?\` (où « / » ne sépare plus les dossiers)
        let long = fs::canonicalize(d).unwrap().to_string_lossy().into_owned();
        Tmp(PathBuf::from(long.strip_prefix(r"\\?\").unwrap_or(&long)))
    }
    fn write(p: &Path, bytes: &[u8]) {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, bytes).unwrap();
    }
    fn text(t: &str) -> Block {
        Block { runs: vec![Run { text: t.into(), ..Default::default() }], ..Default::default() }
    }
    fn img(p: &str) -> Block {
        Block { kind: Kind::Img, img: Some(p.into()), ..Default::default() }
    }
    fn plain(n: &Note) -> String {
        n.blocks.iter().flat_map(|b| &b.runs).map(|r| r.text.as_str()).collect()
    }
    fn names(p: &Path) -> Vec<String> {
        let z = open_zip(p).unwrap();
        let v = z.file_names().map(|n| n.unwrap().into_owned()).collect();
        v
    }
    fn go(store: &Mutex<Store>) -> Result<Done, String> {
        backup(store, -60, &mut |_| {}, &AtomicBool::new(false))
    }
    fn ask(path: &str, notes: &str) -> Request {
        Request { path: path.into(), notes: notes.into(), copies: false, projects: Vec::new(), parent: None }
    }
    fn back(store: &Mutex<Store>, r: &Request) -> Result<Restored, String> {
        restore(store, r, -60, &mut |_| {}, &AtomicBool::new(false))
    }

    /// Notes de toutes sortes + un projet. Renvoie (magasin, dossier de sauvegarde, projet).
    fn sample(root: &Path) -> (Mutex<Store>, PathBuf, PathBuf) {
        let (app, dest, projet) = (root.join("appli"), root.join("sauvegardes été"), root.join("Projet n°1 #été"));
        fs::create_dir_all(&dest).unwrap();
        let mut s = Store::load(app.clone());
        // 1. note sans fichier, avec une image en attente
        let a = s.create(None).id;
        write(&images::pending_dir(&app, a).join("images/chat.png"), PNG);
        s.update(a, "Sans fichier".into(), vec![text("bonjour"), img("images/chat.png")]).unwrap();
        // 2. note liée à un fichier hors projet, avec une image à côté
        write(&root.join("Bureau/Courses.txt"), "lait".as_bytes());
        write(&root.join("Bureau/images/lait.png"), PNG);
        let b = s.open_file(&root.join("Bureau/Courses.txt")).unwrap().id;
        s.data.notes.iter_mut().find(|n| n.id == b).unwrap().blocks.push(img("images/lait.png"));
        // 3. note verrouillée (chiffré factice)
        let c = s.create(None).id;
        let n = s.data.notes.iter_mut().find(|n| n.id == c).unwrap();
        n.title = "Coffre".into();
        n.sealed = Some("Q0hJRkZSRQ==".into());
        // jamais dans la vraie vie : la sauvegarde ne doit pas laisser partir ce texte
        n.blocks = vec![text("TRES-SECRET")];
        write(&images::pending_dir(&app, c).join("images/secret.png"), PNG);
        // 4. note du projet, 5. document avec copie de l'original, 6. corbeille
        write(&projet.join("Idées.md"), "# Idées\r\n\r\n![](images/plan.png)\r\n".as_bytes());
        write(&projet.join("images/plan.png"), PNG);
        s.open_file(&projet.join("Idées.md")).unwrap();
        let o = s.create(Some("docx")).id;
        let orig = app.join("originaux").join(o.to_string()).join("Lettre.docx");
        write(&orig, b"docx");
        let n = s.data.notes.iter_mut().find(|n| n.id == o).unwrap();
        n.title = "Lettre".into();
        n.original = Some(orig.to_string_lossy().into_owned());
        let t = s.create(None).id;
        s.trash(t).unwrap();
        s.save().unwrap();
        // reste du projet
        write(&projet.join("src/main.rs"), b"fn main() {}");
        write(&projet.join("Cargo.toml"), b"[package]");
        write(&projet.join("target/gros.bin"), b"x");
        write(&projet.join("web/node_modules/a.js"), b"x");
        write(&projet.join("Cours/target/cible.md"), b"a garder");
        write(&projet.join("film.bin"), &vec![7u8; 2 * MO as usize]);
        fs::create_dir_all(projet.join("vide")).unwrap();
        ext::data_set(&app.join("extensions"), "neoofix.claude", serde_json::json!({ "settings": { "modele": "opus", "maxTokens": 4000 }, "storage": { "cle": "sk-ant-SECRET", "fil": [{ "apiKey": "abc" }, "salut"] } })).unwrap();
        set_choices(
            &app,
            Choices {
                enabled: true,
                dir: dest.to_string_lossy().into_owned(),
                freq: "day".into(),
                keep: 2,
                projects: vec![projet.to_string_lossy().into_owned(), root.join("absent").to_string_lossy().into_owned()],
                skip: SKIP.iter().map(|s| s.to_string()).collect(),
                max_mb: 1,
            },
        )
        .unwrap();
        (Mutex::new(s), dest, projet)
    }

    #[test]
    fn quand_sauvegarder() {
        let mut c = Config::default();
        assert!(!c.enabled, "désactivé par défaut");
        // 22 décembre 2026, 0 h 30 à Paris (23 h 30 la veille en UTC)
        let now = 1_797_895_800_000;
        assert!(!due(&c, now, -60));
        c.enabled = true;
        assert!(!due(&c, now, -60), "pas de dossier");
        c.dir = "/sauvegardes".into();
        assert!(due(&c, now, -60), "jamais faite");
        c.last_ok = Some(now - 45 * 60_000);
        assert!(due(&c, now, -60), "un autre jour, à l'heure locale");
        assert!(!due(&c, now, 0), "même jour en UTC");
        c.last_ok = Some(now);
        assert!(!due(&c, now + 3_600_000, -60));
        c.freq = "week".into();
        assert!(!due(&c, now + 6 * DAY, -60));
        assert!(due(&c, now + 30 * DAY, -60), "en retard");
        assert!(due(&c, now - 3 * DAY, -60), "horloge reculée");
        // après un échec : on attend un peu
        c.last_try = Some(now + 30 * DAY);
        c.last_error = Some("x".into());
        assert!(!due(&c, now + 30 * DAY + 60_000, -60));
        assert!(due(&c, now + 30 * DAY + RETRY, -60));
    }

    #[test]
    fn noms_dates_et_chemins() {
        let ms = 1_797_895_813_000;
        let n = file_name(ms, -60);
        assert_eq!(n, "Notes - sauvegarde 2026-12-22 00h30m13.zip");
        assert!(is_backup_name(&n));
        for bad in ["Notes - sauvegarde 2026-12-22 00h30m13 (1).zip", "Notes - sauvegarde .zip", "Notes - sauvegarde 2026-12-22.zip", "photos.zip", "Notes - sauvegarde 2026-12-é2 00h30m1.zip"] {
            assert!(!is_backup_name(bad), "{bad}");
        }
        // aller-retour des dates (à 2 s près dans un zip)
        for t in [ms, 951_782_400_000, 1_709_164_800_000, 1_735_689_598_000] {
            assert!((from_zip_date(zip_date(t, -60), -60) - t).abs() < 2000, "{t}");
        }
        assert_eq!(safe_parts("a/./b//c.md").unwrap(), ["a", "b", "c.md"]);
        for bad in ["../x", "a/../../x", "a\\..\\x", ""] {
            assert!(safe_parts(bad).is_none(), "{bad}");
        }
        assert_eq!(safe_parts("/etc/x").unwrap(), ["etc", "x"], "toujours sous le dossier choisi");
        assert_eq!(windows_name("12:30 ?.md"), "12_30 _.md");
        assert_eq!(windows_name("CON"), "_CON");
        assert_eq!(windows_name("C:"), "C_");
        assert_eq!(windows_name("..."), "_");
    }

    #[test]
    fn secrets_retires() {
        let mut v = serde_json::json!({ "a.b": { "settings": { "keyboard": "azerty", "maxTokens": 5, "motDePasse": "x", "cle": true }, "storage": { "cle": "k", "note": "sk-abc", "l": [{ "access_token": "t", "ok": 1 }] } } });
        let cur = v.clone();
        assert!(strip_secrets(&mut v));
        let t = v.to_string();
        assert!(!t.contains("sk-abc") && !t.contains("\"k\"") && !t.contains("access") && !t.contains("motDePasse"), "{t}");
        assert!(t.contains("azerty") && t.contains("maxTokens") && t.contains("\"ok\":1") && t.contains("\"cle\":true"));
        assert!(!strip_secrets(&mut v));
        keep_secrets(&mut v, &cur);
        assert_eq!(v["a.b"]["storage"]["cle"], "k");
    }

    #[test]
    fn contenu_de_la_sauvegarde() {
        let t = tmp("contenu");
        let (store, dest, _) = sample(&t.0);
        let mut phases = Vec::new();
        let d = backup(&store, -60, &mut |p| if phases.last() != Some(&p.phase) { phases.push(p.phase.clone()) }, &AtomicBool::new(false)).unwrap();
        assert_eq!(phases, ["scan", "copy", "verify", "clean"]);
        assert_eq!(d.notes, 5);
        let all = names(Path::new(&d.file));
        let p = "projets/Projet n°1 #été";
        for want in [WITNESS, DATA, EXTENSIONS, LINKED, &format!("{p}/Idées.md"), &format!("{p}/src/main.rs"), &format!("{p}/images/plan.png"), &format!("{p}/Cours/target/cible.md"), &format!("{p}/vide/")] {
            assert!(all.iter().any(|n| n == want), "{want} manque dans {all:?}");
        }
        assert!(all.iter().any(|n| n.starts_with("notes/images/") && n.ends_with("chat.png")));
        assert!(all.iter().any(|n| n.starts_with("notes/originaux/") && n.ends_with("Lettre.docx")));
        assert!(all.iter().any(|n| n == "notes/images-liees/1-lait.png"));
        for no in ["target/gros.bin", "node_modules", "film.bin", "secret.png", ".donnees.json", "sauvegarde.json/"] {
            assert!(!all.iter().any(|n| n.contains(no)), "{no}");
        }
        assert!(d.warnings.iter().any(|w| w.contains("film.bin")) && d.warnings.iter().any(|w| w.contains("absent")), "{:?}", d.warnings);
        let mut z = open_zip(Path::new(&d.file)).unwrap();
        let ext = String::from_utf8(read_entry(&mut z, EXTENSIONS, MO).unwrap().unwrap()).unwrap();
        assert!(!ext.contains("SECRET") && !ext.contains("abc") && ext.contains("salut") && ext.contains("opus"));
        let json = String::from_utf8(read_entry(&mut z, DATA, MO).unwrap().unwrap()).unwrap();
        assert!(!json.contains("TRES-SECRET") && json.contains("Q0hJRkZSRQ=="), "note verrouillée : chiffrée seulement");
        let c = load_config(&t.0.join("appli"));
        assert!(c.last_ok.is_some() && c.last_error.is_none() && c.last_bytes > 0 && !due(&c, now_ms(), -60));
        assert_eq!(list(&t.0.join("appli"), None).unwrap().len(), 1);
        assert!(!fs::read_dir(&dest).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().ends_with(".part")));
    }

    #[test]
    fn dossier_dans_le_projet_et_menage() {
        let t = tmp("menage");
        let (store, _, projet) = sample(&t.0);
        let app = t.0.join("appli");
        let dest = projet.join("Mes documents");
        write(&dest.join("important.md"), b"x");
        // un vrai zip au bon nom mais qui n'est pas de Notes, et une sauvegarde d'un autre ordinateur
        let faux = dest.join("Notes - sauvegarde 2001-01-01 00h00m00.zip");
        let mut z = ZipWriter::new(fs::File::create(&faux).unwrap());
        z.start_file("vacances.txt", SimpleFileOptions::default()).unwrap();
        z.finish().unwrap();
        update_config(&app, |c| c.dir = dest.to_string_lossy().into_owned()).unwrap();
        let first = go(&store).unwrap();
        assert_eq!(names(Path::new(&first.file)).iter().filter(|n| n.contains("Mes documents")).count(), 1, "les sauvegardes ne se sauvegardent pas elles-mêmes");
        let real = load_config(&app).origin;
        update_config(&app, |c| c.origin = "autre-pc".into()).unwrap();
        let other = go(&store).unwrap();
        update_config(&app, |c| c.origin = real).unwrap();
        // une seconde entre deux : le nom d'une sauvegarde supprimée serait repris
        let slow = |_| {
            std::thread::sleep(Duration::from_millis(1100));
            go(&store).unwrap()
        };
        let files: Vec<Done> = (0..3).map(slow).collect();
        assert_eq!(files.iter().map(|d| d.removed).collect::<Vec<_>>(), [0, 1, 1]);
        assert!(!Path::new(&first.file).exists() && !Path::new(&files[0].file).exists());
        assert!(Path::new(&files[1].file).exists() && Path::new(&files[2].file).exists());
        assert!(faux.exists() && Path::new(&other.file).exists() && dest.join("important.md").exists());
        // projet débranché : la dernière sauvegarde qui le contient n'est pas supprimée
        let ailleurs = t.0.join("debranche");
        update_config(&app, |c| c.dir = t.0.join("sauvegardes été").to_string_lossy().into_owned()).unwrap();
        let avec = go(&store).unwrap();
        fs::rename(&projet, &ailleurs).unwrap();
        (0..3).map(slow).for_each(drop);
        assert!(Path::new(&avec.file).exists());
        assert_eq!(list(&app, None).unwrap().len(), 3);
    }

    #[test]
    fn annuler_ou_echouer_ne_laisse_rien() {
        let t = tmp("annuler");
        let (store, dest, _) = sample(&t.0);
        for phase in ["scan", "copy", "verify"] {
            let stop = AtomicBool::new(false);
            let e = backup(&store, 0, &mut |p| if p.phase == phase { stop.store(true, Ordering::SeqCst) }, &stop).unwrap_err();
            assert_eq!(e, CANCELLED, "{phase}");
            assert_eq!(fs::read_dir(&dest).unwrap().count(), 0, "{phase}");
        }
        fs::remove_dir_all(&dest).unwrap();
        let e = go(&store).unwrap_err();
        assert!(e.starts_with(ABSENT), "{e}");
        assert!(!dest.exists(), "le dossier absent n'est pas créé");
        let c = load_config(&t.0.join("appli"));
        assert_eq!(c.last_error, Some(e));
        assert!(!due(&c, now_ms(), 0));
        // choisir le dossier de Notes est refusé
        let ch = Choices { enabled: true, dir: t.0.join("appli/images").to_string_lossy().into_owned(), freq: "day".into(), keep: 5, projects: vec![], skip: vec![], max_mb: 0 };
        assert!(set_choices(&t.0.join("appli"), ch).is_err());
    }

    #[test]
    fn restaurer_ce_qui_manque() {
        let t = tmp("ajouter");
        let (store, _, projet) = sample(&t.0);
        let app = t.0.join("appli");
        // sauvegarde fabriquée : lien qui lancerait du code
        store.lock().unwrap().data.notes.iter_mut().find(|n| n.title == "Sans fichier").unwrap().blocks[0].runs[0].link = Some("javascript:alert(1)".into());
        let d = go(&store).unwrap();
        // rien ne manque
        let p = preview(&store, Path::new(&d.file)).unwrap();
        assert_eq!((p.notes, p.trash, p.missing.len(), p.changed.len(), p.projects.len()), (5, 1, 0, 1, 1), "le seul changement : le texte factice de la note verrouillée");
        store.lock().unwrap().data.notes.iter_mut().find(|n| n.title == "Coffre").unwrap().blocks.clear();
        // « Sans fichier » modifiée, « Lettre » et « Courses » supprimées pour de bon (fichier compris)
        let ids: HashMap<String, u64> = store.lock().unwrap().data.notes.iter().map(|n| (n.title.clone(), n.id)).collect();
        {
            let mut s = store.lock().unwrap();
            s.update(ids["Sans fichier"], "Sans fichier".into(), vec![text("changé")]).unwrap();
            s.delete(ids["Lettre"]);
            s.delete(ids["Courses"]);
            // la note du projet est oubliée, mais son fichier est toujours là
            s.delete(ids["Idées"]);
            fs::remove_dir_all(t.0.join("Bureau")).unwrap();
        }
        let p = preview(&store, Path::new(&d.file)).unwrap();
        let titles = |v: &[NoteInfo]| v.iter().map(|n| n.title.clone()).collect::<Vec<_>>();
        assert_eq!(titles(&p.missing), ["Lettre", "Courses"]);
        assert_eq!(titles(&p.changed), ["Sans fichier"]);
        let r = back(&store, &Request { copies: true, ..ask(&d.file, "add") }).unwrap();
        assert_eq!((r.added, r.copies, r.notes.len(), r.replaced), (2, 1, 3, false));
        {
            let s = store.lock().unwrap();
            let get = |t: &str| s.data.notes.iter().find(|n| n.title.starts_with(t)).unwrap();
            let courses = get("Courses");
            assert!(courses.path.is_none() && plain(courses).contains("lait"));
            let pic = courses.blocks.iter().find_map(|b| b.img.clone()).unwrap();
            assert_eq!(fs::read(images::pending_dir(&app, courses.id).join(pic)).unwrap(), PNG);
            assert_eq!(fs::read(get("Lettre").original.as_deref().unwrap()).unwrap(), b"docx");
            // la note actuelle n'a pas bougé, l'ancienne version est à côté
            assert_eq!(plain(s.data.notes.iter().find(|n| n.id == ids["Sans fichier"]).unwrap()), "changé");
            let copy = get("Sans fichier (sauvegarde du ");
            assert_eq!(plain(copy), "bonjour");
            assert!(copy.blocks.iter().all(|b| b.runs.iter().all(|r| r.link.is_none())));
            assert_ne!(copy.id, ids["Sans fichier"]);
            assert_eq!(fs::read(images::pending_dir(&app, copy.id).join("images/chat.png")).unwrap(), PNG);
            let set: HashSet<u64> = s.data.notes.iter().map(|n| n.id).collect();
            assert_eq!(set.len(), s.data.notes.len());
        }
        // une deuxième fois : plus rien à ajouter
        let r = back(&store, &ask(&d.file, "add")).unwrap();
        assert_eq!((r.added, r.copies), (0, 0));
        // projet : toujours dans un nouveau dossier
        let r = back(&store, &Request { projects: vec!["Projet n°1 #été".into()], parent: Some(t.0.to_string_lossy().into_owned()), ..ask(&d.file, "none") }).unwrap();
        let new = PathBuf::from(&r.projects[0]);
        assert_ne!(new, projet);
        assert_eq!(fs::read(new.join("src/main.rs")).unwrap(), b"fn main() {}");
        assert!(new.join("vide").is_dir() && projet.join("film.bin").exists());
        let (a, b) = (fs::metadata(new.join("Idées.md")).unwrap(), fs::metadata(projet.join("Idées.md")).unwrap());
        assert!((mtime(&a) - mtime(&b)).abs() < 2500, "date du fichier gardée");
        assert!(!fs::read_dir(&app).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().starts_with(STAGE)));
    }

    #[test]
    #[cfg(unix)]
    fn reglages_illisibles() {
        let t = tmp("reglages");
        update_config(&t.0, |c| c.dir = "/dossier".into()).unwrap();
        // fichier présent mais illisible (antivirus, disque…) : ses réglages ne sont pas remplacés
        let f = t.0.join(CONFIG);
        fs::remove_file(&f).unwrap();
        std::os::unix::fs::symlink(&f, &f).unwrap();
        assert!(update_config(&t.0, |c| c.enabled = true).is_err());
        assert!(fs::symlink_metadata(&f).unwrap().file_type().is_symlink());
    }

    #[test]
    fn nouvel_ordinateur_tout_remplacer() {
        let t = tmp("nouveau");
        let (store, _, projet) = sample(&t.0);
        store.lock().unwrap().data.settings.projects = vec![projet.to_string_lossy().into_owned()];
        store.lock().unwrap().data.settings.accent = "#123456".into();
        let d = go(&store).unwrap();
        drop(store);
        // autre dossier d'appli, avec déjà une note et une clé
        let app = t.0.join("appli 2");
        let mut s = Store::load(app.clone());
        let mine = s.create(None).id;
        s.data.notes[0].title = "Déjà là".into();
        write(&images::pending_dir(&app, mine).join("images/x.png"), PNG);
        s.save().unwrap();
        ext::data_set(&app.join("extensions"), "neoofix.claude", serde_json::json!({ "storage": { "cle": "sk-ICI" } })).unwrap();
        fs::remove_dir_all(&projet).unwrap();
        let store = Mutex::new(s);
        // annuler : rien ne change
        for phase in ["safety", "projects"] {
            let stop = AtomicBool::new(false);
            let mut r = ask(&d.file, "replace");
            r.projects = vec!["Projet n°1 #été".into()];
            r.parent = Some(t.0.join("Restaurés").to_string_lossy().into_owned());
            let e = restore(&store, &r, -60, &mut |p| if p.phase == phase { stop.store(true, Ordering::SeqCst) }, &stop);
            assert_eq!(e.unwrap_err(), CANCELLED);
            assert_eq!(store.lock().unwrap().data.notes.len(), 1);
            assert_eq!(fs::read_dir(t.0.join("Restaurés")).map(|d| d.count()).unwrap_or(0), 0, "{phase}");
        }
        let mut r = ask(&d.file, "replace");
        r.projects = vec!["Projet n°1 #été".into()];
        r.parent = Some(t.0.join("Restaurés 2").to_string_lossy().into_owned());
        let r = back(&store, &r).unwrap();
        assert!(r.replaced && r.added == 5);
        let s = store.lock().unwrap();
        assert_eq!((s.data.notes.len(), s.data.trash.len()), (5, 1));
        assert_eq!(s.data.settings.accent, "#123456");
        // le projet a déménagé : réglage et note suivent
        assert_eq!(s.data.settings.projects, r.projects);
        let idees = s.data.notes.iter().find(|n| n.title == "Idées").unwrap();
        assert!(Path::new(idees.path.as_deref().unwrap()).starts_with(&r.projects[0]));
        assert!(s.data.notes.iter().any(|n| n.sealed.is_some() && n.blocks.is_empty()));
        let first = s.data.notes.iter().find(|n| n.title == "Sans fichier").unwrap();
        assert!(images::pending_dir(&app, first.id).join("images/chat.png").is_file());
        assert!(!images::pending_dir(&app, mine).exists());
        let all = ext::data_all(&app.join("extensions"));
        assert_eq!(all["neoofix.claude"]["storage"]["cle"], "sk-ICI");
        assert_eq!(all["neoofix.claude"]["settings"]["modele"], "opus");
        drop(s);
        // l'état d'avant est dans la copie de sécurité, qu'on peut restaurer
        let safety = r.safety.unwrap();
        let l = list(&app, None).unwrap();
        assert!(l.iter().any(|f| f.safety && f.path == safety));
        let r = back(&store, &ask(&safety, "add")).unwrap();
        assert_eq!(r.notes.iter().map(|n| n.title.as_str()).collect::<Vec<_>>(), ["Déjà là"]);
        // revenir plusieurs fois en arrière : la sauvegarde qu'on restaure n'est jamais effacée
        for _ in 0..4 {
            std::thread::sleep(Duration::from_millis(1100));
            back(&store, &ask(&safety, "replace")).unwrap();
        }
        assert!(Path::new(&safety).exists());
        assert_eq!(list(&app, None).unwrap().iter().filter(|f| f.safety).count(), KEEP_SAFETY + 1);
        // relu depuis le disque
        assert_eq!(Store::load(app).data.notes.len(), 1);
    }

    #[test]
    fn archives_piegees() {
        let t = tmp("piege");
        let app = t.0.join("appli");
        let store = Mutex::new(Store::load(app));
        let w = serde_json::json!({ "kind": "notes-sauvegarde", "format": 1, "projects": [{ "name": "P", "path": "/x/P", "dir": "P", "files": 1, "bytes": 1 }] });
        let make = |name: &str, entries: &[(&str, &[u8])], w: Option<&Value>| {
            let p = t.0.join(name);
            let mut z = ZipWriter::new(fs::File::create(&p).unwrap());
            if let Some(w) = w {
                z.start_file(WITNESS, SimpleFileOptions::default()).unwrap();
                z.write_all(w.to_string().as_bytes()).unwrap();
            }
            for (n, b) in entries {
                z.start_file(*n, SimpleFileOptions::default()).unwrap();
                z.write_all(b).unwrap();
            }
            z.finish().unwrap();
            p.to_string_lossy().into_owned()
        };
        let parent = t.0.join("ici");
        let req = |p: &str| Request { projects: vec!["P".into()], parent: Some(parent.to_string_lossy().into_owned()), ..ask(p, "none") };
        let slip = make("slip.zip", &[("projets/P/ok.md", b"ok"), ("projets/P/../../../evil.md", b"x")], Some(&w));
        let e = back(&store, &req(&slip)).unwrap_err();
        assert!(e.contains("refusée"), "{e}");
        assert!(!t.0.join("evil.md").exists() && !t.0.join("ici/P").exists(), "rien ne reste");
        // pas une sauvegarde, version trop récente, fichier coupé
        let other = make("autre.zip", &[("a.txt", b"a")], None);
        assert!(preview(&store, Path::new(&other)).unwrap_err().contains("n'est pas une sauvegarde"));
        let newer = make("futur.zip", &[], Some(&serde_json::json!({ "kind": "notes-sauvegarde", "format": 9 })));
        assert!(preview(&store, Path::new(&newer)).unwrap_err().contains("plus récente"));
        let bytes = fs::read(&slip).unwrap();
        fs::write(t.0.join("coupe.zip"), &bytes[..bytes.len() / 2]).unwrap();
        assert!(preview(&store, &t.0.join("coupe.zip")).is_err());
        // bombe : 600 Mo de zéros
        let bomb = make("bombe.zip", &[("projets/P/zeros", &vec![0u8; 600 * MO as usize])], Some(&w));
        assert!(back(&store, &req(&bomb)).unwrap_err().contains("anormalement"));
        // noms qui ne diffèrent que par la casse : jamais d'écrasement
        let twin = make("twin.zip", &[("projets/P/a.md", b"1"), ("projets/P/./a.md", b"2")], Some(&w));
        let r = back(&store, &req(&twin)).unwrap();
        assert_eq!(fs::read(Path::new(&r.projects[0]).join("a (2).md")).unwrap(), b"2");
    }

    /// Mesure sur un vrai dossier : `NOTES_SAUVEGARDE_DIR=dossier cargo test --release sauvegarde_reelle -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn sauvegarde_reelle() {
        let Ok(dir) = std::env::var("NOTES_SAUVEGARDE_DIR") else { return };
        let t = tmp("reelle");
        let (store, _, _) = sample(&t.0);
        update_config(&t.0.join("appli"), |c| c.projects = vec![dir]).unwrap();
        let start = Instant::now();
        let d = go(&store).unwrap();
        println!("{} fichiers, {} Mo en {:?}, avertissements : {:?}", d.files, d.bytes / MO, start.elapsed(), d.warnings);
        let r = Request { projects: list(&t.0.join("appli"), None).unwrap()[0].projects.clone(), parent: Some(t.0.join("r").to_string_lossy().into_owned()), ..ask(&d.file, "none") };
        println!("restauré : {:?}", back(&store, &r).unwrap().projects);
    }
}
