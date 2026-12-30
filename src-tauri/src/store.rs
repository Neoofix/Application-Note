//! Stockage des notes (data.json dans le dossier de l'application)
//! et lien avec les fichiers .txt sur le disque.

use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::chiffre;
use crate::historique::History;
use crate::md;
use crate::office::{self, Format};
use crate::rappels::Reminder;
use crate::txt::{self, Block};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: u64,
    pub title: String,
    #[serde(default)]
    pub blocks: Vec<Block>,
    /// Fichier .txt lié : chaque modification y est enregistrée.
    #[serde(default)]
    pub path: Option<String>,
    /// Note de code pas encore enregistrée : extension du futur fichier (py, js…).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ext: Option<String>,
    /// Date de modification du fichier au dernier enregistrement (ms).
    #[serde(default)]
    pub synced: Option<i64>,
    /// Modifiée pendant que le disque du fichier était débranché : à écrire dans le fichier à son retour.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub offline: bool,
    #[serde(default)]
    pub updated: i64,
    /// Document ouvert en lecture seule (rien n'est écrit dans le fichier).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub readonly: bool,
    /// Message affiché au-dessus du document (Word, Excel…).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notice: Option<String>,
    /// Copie du document Office d'origine, gardée dans le dossier de l'application :
    /// ce qui n'a pas été modifié en est recopié tel quel.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original: Option<String>,
    /// Note écrite en Markdown (fichier .md, ou .txt en Markdown) au lieu du format de Notes.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub md: bool,
    /// Épinglée en haut de la liste.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pinned: bool,
    /// Dans la corbeille : date de la suppression (ms).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted: Option<i64>,
    /// Le fichier lié a été mis dans la Corbeille de l'ordinateur avec la note :
    /// « Restaurer » le remet à sa place.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub file_trashed: bool,
    /// Rappel : date et répétition (voir rappels.rs).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remind: Option<Reminder>,
    /// Note verrouillée par un mot de passe : contenu chiffré (base64, voir chiffre.rs).
    /// `blocks` reste alors toujours vide ici : rien en clair dans data.json.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sealed: Option<String>,
    /// Pour l'interface seulement : note verrouillée ouverte avec son mot de passe,
    /// contenu déchiffré dans `blocks` (jamais vrai dans data.json).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unlocked: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub dark: bool,
    pub confirmations: bool,
    /// Couleur d'accent (#rrggbb) ; vide = jaune d'origine.
    pub accent: String,
    pub editor_size: u32,
    /// Police par défaut de l'éditeur ; vide = police du système.
    pub editor_font: String,
    /// "normal", "large" ou "full"
    pub page_width: String,
    pub spellcheck: bool,
    /// Dossier où « Enregistrer » crée les fichiers ; None = Bureau.
    pub save_dir: Option<String>,
    /// Proposer de faire de Notes l'application par défaut des .txt.
    pub ask_default: bool,
    /// « Enregistrer » demande où créer le fichier d'une nouvelle note.
    pub ask_save_path: bool,
    /// Programme bêta : les préversions publiées sont proposées comme mises à jour.
    pub beta: bool,
    /// Chercher une mise à jour au démarrage.
    pub auto_update: bool,
    /// Les nouvelles notes .txt sont écrites en Markdown.
    pub markdown: bool,
    /// Proposer des mots pendant qu'on écrit du code.
    pub autocomplete: bool,
    /// Projets (dossiers) ouverts récemment, le plus récent en premier.
    pub projects: Vec<String>,
    /// Projet affiché dans la barre latérale.
    pub project: Option<String>,
    /// Onglet de la barre latérale : "notes" ou "projet".
    pub tab: String,
    /// Extensions désactivées (identifiants).
    pub extensions_off: Vec<String>,
    /// Tri de la liste des notes : "recent" (ajout), "modif" (modification) ou "titre".
    pub sort: String,
    /// Zoom du texte des notes, en % (100 = normal).
    pub zoom: u32,
    /// Une note verrouillée ouverte se reverrouille après ce nombre de minutes sans s'en servir.
    pub lock_minutes: u32,
    /// Fermer la fenêtre garde Notes dans la zone de notification (rappels) : Windows et macOS.
    pub tray: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            dark: true,
            confirmations: true,
            accent: String::new(),
            editor_size: 16,
            editor_font: String::new(),
            page_width: "normal".into(),
            spellcheck: false,
            save_dir: None,
            ask_default: true,
            ask_save_path: true,
            beta: false,
            auto_update: true,
            markdown: false,
            autocomplete: true,
            projects: Vec::new(),
            project: None,
            tab: "notes".into(),
            extensions_off: Vec::new(),
            sort: "recent".into(),
            zoom: 100,
            lock_minutes: 5,
            tray: false,
        }
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Data {
    pub notes: Vec<Note>,
    /// Notes supprimées (gardées 30 jours), la plus récente en premier.
    pub trash: Vec<Note>,
    pub settings: Settings,
    pub launches: u64,
    /// Version de Notes au lancement précédent (vide avant la 1.5.7) : sert à montrer la visite
    /// guidée après une mise à jour.
    pub seen_version: String,
    /// Taille et position de la fenêtre au dernier lancement.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window: Option<WindowState>,
}

/// Pourquoi montrer la visite guidée à ce lancement.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tour {
    /// Tout premier lancement de Notes.
    First,
    /// Notes a changé de version depuis le lancement précédent.
    Update,
}

impl Data {
    /// Compte un lancement de la version `current` et dit s'il faut montrer la visite guidée.
    pub fn launch(&mut self, current: &str) -> Option<Tour> {
        self.launches += 1;
        let tour = if self.launches == 1 {
            Some(Tour::First)
        } else if self.seen_version != current {
            Some(Tour::Update)
        } else {
            None
        };
        self.seen_version = current.to_string();
        tour
    }
}

/// Taille et position de la fenêtre (pixels de l'écran).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

/// Durée de vie d'une note dans la corbeille.
const TRASH_DAYS: i64 = 30;

pub struct Store {
    dir: PathBuf,
    pub data: Data,
    /// Vrai si `data.json` était abîmé et que la copie de secours a été utilisée.
    pub recovered: bool,
    /// Fichier modifié dans une autre application pendant qu'on l'écrivait ici :
    /// sa version a été gardée dans ce fichier (lu une fois par l'interface).
    pub conflict: Option<String>,
    /// Versions gardées de chaque note (voir historique.rs).
    pub history: History,
    /// Notes verrouillées ouvertes avec leur mot de passe pendant cette session :
    /// clé en mémoire seulement (jamais écrite, jamais envoyée à l'interface).
    keys: HashMap<u64, Unlocked>,
}

struct Unlocked {
    key: chiffre::Key,
    /// Dernière utilisation (ms) : reverrouillage après `lock_minutes` d'inactivité.
    last: i64,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Racine du disque, du partage réseau ou de la clé qui contient `path` (None : disque du système).
fn volume_root(path: &Path) -> Option<PathBuf> {
    let parts: Vec<Component> = path.components().collect();
    #[cfg(test)]
    if let Some(i) = parts.iter().position(|c| c.as_os_str() == "disque-essai") {
        return Some(parts.iter().take(i + 1).collect());
    }
    if let Some(Component::Prefix(_)) = parts.first() {
        return Some(parts.iter().take(2).collect());
    }
    let s = path.to_string_lossy();
    // dossiers où le système branche les disques et les partages
    let mut depth = [("/Volumes/", 3), ("/mnt/", 3), ("/media/", 4), ("/run/media/", 5)]
        .iter()
        .find(|(d, _)| s.starts_with(d))
        .map(|(_, n)| *n);
    if let Some(i) = parts.iter().position(|c| c.as_os_str() == "gvfs") {
        depth = Some(i + 2);
    }
    depth.filter(|n| parts.len() > *n).map(|n| parts.iter().take(n).collect())
}

/// Le disque de ce fichier n'est pas là (clé retirée, NAS éteint) : le fichier n'est pas supprimé pour autant.
pub(crate) fn disk_away(path: &Path) -> bool {
    volume_root(path).is_some_and(|r| !r.exists())
}

pub(crate) const AWAY_MSG: &str = "Le disque de ce fichier n'est pas branché : rebranche-le puis réessaie.";

pub(crate) fn mtime_ms(path: &Path) -> Option<i64> {
    let t = fs::metadata(path).ok()?.modified().ok()?;
    Some(t.duration_since(UNIX_EPOCH).ok()?.as_millis() as i64)
}

/// Nom de fichier valide sous Windows à partir du titre de la note.
pub fn file_stem_for(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { ' ' } else { c })
        .collect();
    let mut stem = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    stem = stem.trim_end_matches(['.', ' ']).to_string();
    if stem.chars().count() > 100 {
        stem = stem.chars().take(100).collect::<String>().trim_end().to_string();
    }
    if stem.is_empty() {
        stem = "Sans titre".into();
    }
    // noms réservés par Windows, même suivis d'une extension (« nul.backup »)
    let base = stem.find('.').unwrap_or(stem.len());
    let upper = stem[..base].trim_end().to_uppercase();
    let port = |p: &str| upper.strip_prefix(p).is_some_and(|n| n.chars().count() == 1 && n.starts_with(|c: char| c.is_ascii_digit() || "¹²³".contains(c)));
    if ["CON", "PRN", "AUX", "NUL"].contains(&upper.as_str()) || port("COM") || port("LPT") {
        stem.insert(base, '_');
    }
    stem
}

pub fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    } else {
        a == b
    }
}

/// Nom du fichier sans extension : « main.py » avec l'extension py donne « main ».
pub fn stem_for(title: &str, ext: &str) -> String {
    let t = title.trim();
    let suffix = format!(".{ext}");
    let cut = t.len().saturating_sub(suffix.len());
    let has_ext = !ext.is_empty() && cut > 0 && t.get(cut..).is_some_and(|e| e.eq_ignore_ascii_case(&suffix));
    file_stem_for(if has_ext { &t[..cut] } else { t })
}

/// Extension valide pour une note de code (lettres et chiffres, 10 au plus).
pub fn clean_ext(ext: &str) -> Option<String> {
    let e = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    (!e.is_empty() && e.len() <= 10 && e.chars().all(|c| c.is_ascii_alphanumeric()) && e != "txt").then_some(e)
}

/// `dossier/nom.txt`, ou `nom (2).txt`, `nom (3).txt`... si le nom est déjà pris.
fn unique_path(dir: &Path, stem: &str, ext: &str, current: Option<&Path>) -> PathBuf {
    let mut n = 1;
    loop {
        let name = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem} ({n}).{ext}") };
        let p = dir.join(name);
        if !p.exists() || current.is_some_and(|c| same_path(c, &p)) {
            return p;
        }
        n += 1;
    }
}

/// Taille maximale d'un fichier ouvert (au-delà, l'éditeur deviendrait trop lent).
const MAX_FILE: u64 = 20 * 1024 * 1024;

/// Seuls les .txt utilisent les marqueurs de mise en forme ; les autres fichiers
/// (.md, .json, .log, .py…) sont lus et écrits tels quels, comme dans le Bloc-notes.
pub fn is_rich(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("txt")) || is_md_path(path)
}

/// Fichier Markdown (.md, .markdown) : toujours écrit en Markdown.
pub fn is_md_path(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

/// Extension « Markdown » d'une note pas encore enregistrée.
fn is_md_ext(ext: &str) -> bool {
    ext == "md" || ext == "markdown"
}

/// Décode un fichier texte : UTF-8, UTF-16 (avec BOM) ou ANSI Windows.
/// Renvoie une erreur si le fichier ressemble à un fichier binaire (image, programme…).
pub fn decode_text(bytes: &[u8]) -> io::Result<String> {
    if let Some((enc, bom)) = encoding_rs::Encoding::for_bom(bytes) {
        if enc != encoding_rs::UTF_8 {
            return Ok(enc.decode_without_bom_handling(&bytes[bom..]).0.into_owned());
        }
    }
    let head = &bytes[..bytes.len().min(8192)];
    if head.contains(&0) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "ce n'est pas un fichier texte"));
    }
    Ok(match String::from_utf8(bytes.to_vec()) {
        Ok(t) => t,
        Err(e) => encoding_rs::WINDOWS_1252.decode(e.as_bytes()).0.into_owned(),
    })
}

/// Contenu lu dans un fichier.
pub struct Loaded {
    pub title: String,
    pub blocks: Vec<Block>,
    pub readonly: bool,
    pub notice: Option<String>,
    /// Écrit en Markdown.
    pub md: bool,
}

fn stem_of(path: &Path) -> String {
    path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "Sans titre".into())
}

/// Lit un fichier : document Office / RTF, .txt avec mise en forme, Markdown ou texte brut.
/// `md_hint` : un .txt dont on ne sait pas dire s'il est en Markdown est lu ainsi.
pub fn read_file(path: &Path, md_hint: bool) -> io::Result<Loaded> {
    if is_sealed_path(path) {
        return Err(io::Error::other("cette note est verrouillée"));
    }
    if let Some(fmt) = Format::of(path) {
        if fs::metadata(path)?.len() > office::MAX_OFFICE {
            return Err(io::Error::other("le document est trop gros"));
        }
        let o = office::read(fmt, &fs::read(path)?).map_err(io::Error::other)?;
        return Ok(Loaded { title: stem_of(path), blocks: o.blocks, readonly: o.readonly, notice: o.notice, md: false });
    }
    let (title, blocks, md) = read_txt(path, md_hint)?;
    Ok(Loaded { title, blocks, readonly: false, notice: None, md })
}

/// Lit un fichier texte et renvoie (titre, blocs, écrit en Markdown).
pub fn read_txt(path: &Path, md_hint: bool) -> io::Result<(String, Vec<Block>, bool)> {
    if fs::metadata(path)?.len() > MAX_FILE {
        return Err(io::Error::other("le fichier est trop gros (plus de 20 Mo)"));
    }
    let text = decode_text(&fs::read(path)?)?;
    let mut title = stem_of(path);
    if !is_rich(path) {
        return Ok((title, txt::from_plain(&text), false));
    }
    if is_md_path(path) || md::detect(&text).unwrap_or(md_hint) {
        return Ok((title, md::from_md(&text), true));
    }
    // Fichiers créés par l'ancienne version Python : "Titre\n=====\n\ncontenu"
    let lines: Vec<&str> = text.trim_start_matches('\u{feff}').splitn(4, '\n').collect();
    let body = if lines.len() >= 2 && {
        let sep = lines[1].trim_end_matches('\r');
        sep.len() >= 10 && sep.chars().all(|c| c == '=')
    } {
        title = lines[0].trim_end_matches('\r').trim().to_string();
        let rest = lines.get(3).copied().unwrap_or("");
        if lines.get(2).is_some_and(|l| !l.trim().is_empty()) {
            format!("{}\n{}", lines[2], rest)
        } else {
            rest.to_string()
        }
    } else {
        text
    };
    Ok((title, txt::from_txt(&body), false))
}

/// Garde une copie d'un document Office dans `originaux/<id>/` (remplace la précédente).
fn keep_original(dir: &Path, id: u64, file: &Path) -> Option<String> {
    let folder = dir.join("originaux").join(id.to_string());
    let _ = fs::remove_dir_all(&folder);
    fs::create_dir_all(&folder).ok()?;
    let dest = folder.join(file.file_name()?);
    fs::copy(file, &dest).ok()?;
    Some(dest.to_string_lossy().into_owned())
}

/// Garde la version d'un fichier modifié ailleurs avant de le réécrire :
/// `conflits/<nom> (modifié ailleurs le 2026-12-14).txt`. Les 20 plus récentes sont gardées.
fn keep_conflict(dir: &Path, file: &Path) -> Option<String> {
    let folder = dir.join("conflits");
    fs::create_dir_all(&folder).ok()?;
    let ext = file.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_else(|| "txt".into());
    let (y, m, d) = civil_from_days((now_ms() / 1000).div_euclid(86_400));
    let dest = unique_path(&folder, &format!("{} (modifié ailleurs le {y:04}-{m:02}-{d:02})", stem_of(file)), &ext, None);
    fs::copy(file, &dest).ok()?;
    let mut old: Vec<_> = fs::read_dir(&folder).ok()?.flatten().filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
    old.sort();
    for (_, p) in old.iter().rev().skip(20) {
        let _ = fs::remove_file(p);
    }
    Some(dest.to_string_lossy().into_owned())
}

/// Jours depuis le 1er janvier 1970 -> (année, mois, jour).
pub(crate) fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// Écrit d'abord dans un fichier temporaire, sur le disque pour de vrai, puis le renomme :
/// une coupure de courant ne laisse jamais un fichier à moitié écrit.
pub(crate) fn write_atomic(path: &Path, content: &[u8]) -> io::Result<()> {
    use std::io::Write;
    let tmp = path.with_file_name(format!("{}.tmp", path.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()));
    let mut f = fs::File::create(&tmp)?;
    f.write_all(content)?;
    f.sync_all()?;
    drop(f);
    fs::rename(&tmp, path).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

/// Écrit un fichier qui contient une clé : lisible seulement par l'utilisateur (sous Windows, le dossier l'est déjà).
pub fn write_private(path: &Path, content: &[u8]) -> io::Result<()> {
    write_atomic(path, content)?;
    #[cfg(unix)]
    fs::set_permissions(path, std::os::unix::fs::PermissionsExt::from_mode(0o600))?;
    Ok(())
}

/// Lit un fichier que l'antivirus ou OneDrive tient peut-être un instant : nouveaux essais pendant 2 s.
fn read_patiently(file: &Path) -> io::Result<Vec<u8>> {
    let mut tries = 0;
    loop {
        match fs::read(file) {
            Err(e) if e.kind() != io::ErrorKind::NotFound && tries < 10 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
            r => return r,
        }
    }
}

fn read_data(file: &Path) -> Option<Data> {
    serde_json::from_slice(&fs::read(file).ok()?).ok()
}

impl Store {
    pub fn load(dir: PathBuf) -> Store {
        let _ = fs::create_dir_all(&dir);
        let file = dir.join("data.json");
        let backup = dir.join("data.bak");
        let mut recovered = false;
        let mut data = match read_patiently(&file) {
            Ok(bytes) => match serde_json::from_slice::<Data>(&bytes) {
                Ok(d) => {
                    // copie de secours de la dernière version qui se lisait bien
                    let _ = write_atomic(&backup, &bytes);
                    d
                }
                Err(_) => {
                    // fichier abîmé : on le garde de côté au lieu de l'écraser, et on reprend la copie de secours
                    let _ = fs::copy(&file, dir.join(format!("data-abime-{}.json", now_ms())));
                    recovered = true;
                    read_data(&backup).unwrap_or_default()
                }
            },
            // data.json disparu (écriture interrompue…) : la copie de secours, si elle existe
            Err(e) => {
                if e.kind() != io::ErrorKind::NotFound {
                    // il existe mais ne peut pas être lu : gardé de côté, il ne sera pas écrasé
                    let _ = fs::rename(&file, dir.join(format!("data-abime-{}.json", now_ms())));
                    recovered = true;
                }
                read_data(&backup).inspect(|_| recovered = true).unwrap_or_default()
            }
        };
        // la corbeille se vide toute seule après 30 jours
        let limit = now_ms() - TRASH_DAYS * 86_400_000;
        let (old, keep): (Vec<Note>, Vec<Note>) = std::mem::take(&mut data.trash).into_iter().partition(|n| n.deleted.is_some_and(|d| d < limit));
        data.trash = keep;
        let history = History::open(&dir);
        for n in old {
            history.forget(n.id);
            let _ = fs::remove_dir_all(dir.join("originaux").join(n.id.to_string()));
            let _ = fs::remove_dir_all(crate::images::pending_dir(&dir, n.id));
        }
        // adresses réseau des versions d'avant (`\\?\UNC\nas\…`) : écrites comme celles des projets
        for n in data.notes.iter_mut().chain(&mut data.trash) {
            if let Some(p) = n.path.take() {
                n.path = Some(simplify_path(PathBuf::from(p)).to_string_lossy().into_owned());
            }
        }
        let store = Store { dir, data, recovered, conflict: None, history, keys: HashMap::new() };
        store.scrub_history();
        store
    }

    /// Une note verrouillée n'a jamais d'historique (verrouillage interrompu, sauvegarde restaurée…).
    pub fn scrub_history(&self) {
        for n in self.data.notes.iter().chain(&self.data.trash).filter(|n| n.sealed.is_some()) {
            self.history.forget(n.id);
        }
    }

    pub fn save(&self) -> io::Result<()> {
        let json = serde_json::to_vec(&self.data).map_err(io::Error::other)?;
        write_atomic(&self.dir.join("data.json"), &json)
    }

    fn new_id(&self) -> u64 {
        let max = self.data.notes.iter().chain(&self.data.trash).map(|n| n.id).max().unwrap_or(0);
        (now_ms() as u64).max(max + 1)
    }

    fn find_mut(&mut self, id: u64) -> Result<&mut Note, String> {
        self.data
            .notes
            .iter_mut()
            .find(|n| n.id == id)
            .ok_or_else(|| "Cette note n'existe plus.".to_string())
    }

    /// Nouvelle note. `ext` : type du futur fichier (py, docx, md…) ; None = .txt.
    pub fn create(&mut self, ext: Option<&str>) -> Note {
        let ext = ext.and_then(clean_ext);
        let md = ext.as_deref().map_or(self.data.settings.markdown, is_md_ext);
        let note = Note {
            id: self.new_id(),
            title: "Nouvelle note".into(),
            blocks: ext.as_deref().map(starter_blocks).unwrap_or_default(),
            path: None,
            ext,
            synced: None,
            offline: false,
            updated: now_ms(),
            readonly: false,
            notice: None,
            original: None,
            md,
            pinned: false,
            deleted: None,
            file_trashed: false,
            remind: None,
            sealed: None,
            unlocked: false,
        };
        self.data.notes.insert(0, note.clone());
        note
    }

    /// Note écrite en Markdown ou avec le format de Notes. Le fichier lié est réécrit.
    pub fn set_md(&mut self, id: u64, on: bool) -> Result<Note, String> {
        let history = self.history.clone();
        let note = self.find_mut(id)?;
        if note.sealed.is_some() {
            return Err(SEALED_MSG.into());
        }
        let path = note.path.clone().map(PathBuf::from);
        let ext_md = path.as_deref().map_or_else(|| note.ext.as_deref().is_some_and(is_md_ext), is_md_path);
        if ext_md && !on {
            return Err("Un fichier .md est toujours écrit en Markdown.".into());
        }
        let rich = path.as_deref().map_or_else(|| note.ext.is_none() || ext_md, is_rich);
        if !rich {
            return Err("Seules les notes (.txt) peuvent être écrites en Markdown.".into());
        }
        history.keep(note);
        if on {
            md::clean(&mut note.blocks);
        }
        note.md = on;
        note.updated = now_ms();
        if let Some(p) = path.filter(|p| p.exists()) {
            write_note_file(note, &p)?;
        }
        Ok(note.clone())
    }

    /// Fichiers supprimés (ou dossier supprimé) : les notes liées sont retirées. `files_stay` : le projet est
    /// seulement retiré de la liste ; l'historique attend que ses fichiers soient rouverts.
    pub fn forget_under(&mut self, path: &Path, files_stay: bool) {
        if !files_stay {
            self.history.moved(path, None);
        }
        let ids: Vec<(u64, Option<String>)> = self
            .data
            .notes
            .iter()
            .filter(|n| n.path.as_deref().is_some_and(|p| is_under(Path::new(p), path)))
            .map(|n| (n.id, n.path.clone().filter(|_| files_stay && n.sealed.is_none())))
            .collect();
        for (id, stays) in ids {
            match stays {
                Some(p) => {
                    self.history.detach(id, &p);
                    self.drop_note(id);
                }
                None => self.delete(id),
            }
        }
    }

    /// Fichier ou dossier renommé / déplacé : les notes liées suivent.
    pub fn moved(&mut self, from: &Path, to: &Path) {
        self.history.moved(from, Some(to));
        for n in &mut self.data.notes {
            let Some(p) = n.path.as_deref().map(PathBuf::from) else { continue };
            if is_under(&p, from) {
                // compté en morceaux : sous Windows, `from` peut avoir d'autres majuscules que `p`
                let rest: PathBuf = p.components().skip(from.components().count()).collect();
                let np = if rest.as_os_str().is_empty() { to.to_path_buf() } else { to.join(rest) };
                // `synced` ne change pas : si le fichier a été modifié ailleurs, il sera relu
                if np.extension() != p.extension() {
                    n.synced = None; // autre format : à relire
                }
                if np.file_name() != p.file_name() {
                    n.title = stem_of(&np);
                }
                n.path = Some(np.to_string_lossy().into_owned());
            }
        }
    }

    /// Supprime définitivement (la copie de l'original Office et l'historique aussi).
    pub fn delete(&mut self, id: u64) {
        self.history.forget(id);
        self.drop_note(id);
    }

    fn drop_note(&mut self, id: u64) {
        self.keys.remove(&id);
        self.data.notes.retain(|n| n.id != id);
        self.data.trash.retain(|n| n.id != id);
        let _ = fs::remove_dir_all(self.dir.join("originaux").join(id.to_string()));
        let _ = fs::remove_dir_all(crate::images::pending_dir(&self.dir, id));
    }

    /// Dossier de l'application (data.json, originaux/, images/…).
    pub fn app_dir(&self) -> &Path {
        &self.dir
    }

    /// Met la note dans la corbeille (le fichier lié, lui, n'est pas touché).
    pub fn trash(&mut self, id: u64) -> Result<bool, String> {
        let i = self.data.notes.iter().position(|n| n.id == id).ok_or("Cette note n'existe plus.")?;
        let mut note = self.data.notes.remove(i);
        self.keys.remove(&id);
        note.deleted = Some(now_ms());
        note.pinned = false;
        // le fichier lié part dans la Corbeille de l'ordinateur (jamais supprimé pour de bon)
        note.file_trashed = note.path.as_deref().map(Path::new).is_some_and(|p| p.is_file() && send_to_trash(p));
        let moved = note.file_trashed;
        self.data.trash.insert(0, note);
        Ok(moved)
    }

    /// Sort une note de la corbeille. Si son fichier a disparu ou est déjà ouvert
    /// dans une autre note, elle revient sans fichier lié.
    pub fn restore(&mut self, id: u64) -> Result<Note, String> {
        let i = self.data.trash.iter().position(|n| n.id == id).ok_or("Cette note n'est plus dans la corbeille.")?;
        let mut note = self.data.trash.remove(i);
        note.deleted = None;
        let file_trashed = std::mem::take(&mut note.file_trashed);
        if let Some(p) = note.path.clone() {
            let taken = self.data.notes.iter().any(|n| n.path.as_deref().is_some_and(|q| same_path(Path::new(q), Path::new(&p))));
            if !taken && file_trashed && !Path::new(&p).exists() {
                // le fichier était parti dans la Corbeille avec la note : on le remet à sa place,
                // sinon (Corbeille vidée…) on le réécrit avec le contenu de la note
                restore_from_trash(Path::new(&p));
                if !Path::new(&p).exists() && Path::new(&p).parent().is_some_and(|d| d.is_dir()) {
                    let _ = write_note_file(&mut note, Path::new(&p));
                }
            }
            if taken || !Path::new(&p).exists() {
                if let Some(ext) = Path::new(&p).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).filter(|e| e != "txt") {
                    note.ext = Some(ext);
                }
                note.path = None;
                note.synced = None;
            } else {
                // le fichier a pu changer pendant que la note était dans la corbeille
                note.synced = None;
            }
        }
        self.data.notes.insert(0, note);
        self.refresh_from_disk(id)
    }

    /// Vide la corbeille.
    pub fn empty_trash(&mut self) {
        for n in std::mem::take(&mut self.data.trash) {
            self.history.forget(n.id);
            let _ = fs::remove_dir_all(self.dir.join("originaux").join(n.id.to_string()));
            let _ = fs::remove_dir_all(crate::images::pending_dir(&self.dir, n.id));
        }
    }

    /// Épingle (ou désépingle) une note en haut de la liste.
    pub fn set_pinned(&mut self, id: u64, on: bool) -> Result<Note, String> {
        let note = self.find_mut(id)?;
        note.pinned = on;
        let note = note.clone();
        Ok(self.view(&note))
    }

    /// Copie d'une note, pas encore enregistrée : « Enregistrer » créera un nouveau fichier.
    /// Un document Office garde sa copie de l'original (images, styles… conservés).
    pub fn duplicate(&mut self, id: u64) -> Result<Note, String> {
        let src = self.data.notes.iter().find(|n| n.id == id).ok_or("Cette note n'existe plus.")?.clone();
        let new_id = self.new_id();
        if src.sealed.is_some() {
            // la copie est ouverte si l'originale l'est (même clé : même sel)
            if let Some(key) = self.keys.get(&id).map(|u| u.key.clone()) {
                self.keys.insert(new_id, Unlocked { key, last: now_ms() });
            }
        }
        let ext = match src.path.as_deref().map(Path::new) {
            Some(p) => p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).filter(|e| e != "txt"),
            None => src.ext.clone(),
        };
        let original = src.original.as_deref().and_then(|o| keep_original(&self.dir, new_id, Path::new(o)));
        let title = src.title.trim();
        // images : copiées dans le dossier d'attente de la copie (rangées au premier « Enregistrer »)
        let mut blocks = src.blocks;
        self.copy_images(id, src.path.as_deref(), &mut blocks, new_id);
        let note = Note {
            id: new_id,
            title: format!("{} (copie)", if title.is_empty() { "Sans titre" } else { title }),
            blocks,
            path: None,
            ext,
            synced: None,
            offline: false,
            updated: now_ms(),
            readonly: src.readonly,
            notice: src.notice,
            original,
            md: src.md,
            pinned: false,
            deleted: None,
            file_trashed: false,
            remind: None,
            // une note verrouillée reste verrouillée (même mot de passe)
            sealed: src.sealed.clone(),
            unlocked: false,
        };
        let pos = self.data.notes.iter().position(|n| n.id == id).map_or(0, |p| p + 1);
        self.data.notes.insert(pos, note.clone());
        Ok(self.view(&note))
    }

    /// Copie les images et les sons de `blocks` (note `id`, fichier `path`) dans le dossier d'attente de la note `new_id`.
    fn copy_images(&self, id: u64, path: Option<&str>, blocks: &mut [Block], new_id: u64) {
        let pending = crate::images::pending_dir(&self.dir, new_id);
        match path.and_then(|p| Path::new(p).parent()) {
            Some(base) => {
                for b in blocks.iter_mut().filter(|b| b.kind == txt::Kind::Img) {
                    let Some(file) = b.img.as_deref().and_then(|i| crate::images::resolve(i, base, None)) else { continue };
                    let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                    if let Ok(rel) = fs::read(&file).map_err(|e| e.to_string()).and_then(|bytes| crate::images::add(&pending.join("images"), &pending, &name, &bytes)) {
                        b.img = Some(rel);
                    }
                }
                crate::audio::copy(blocks, base, &pending);
            }
            None => {
                let from = crate::images::pending_dir(&self.dir, id);
                crate::images::copy_pending(&from, &pending);
                crate::audio::copy(blocks, &from, &pending);
            }
        }
    }

    /* ------------------------------ historique ------------------------------ */

    /// Garde le contenu actuel avant qu'un autre module (tags…) ne change ses blocs.
    pub fn keep_version(&self, id: u64) {
        if let Some(n) = self.data.notes.iter().find(|n| n.id == id) {
            self.history.keep(n);
        }
    }

    /// Remet le contenu de la version `v` (le titre et le fichier restent). Le contenu actuel est gardé
    /// d'abord : renvoie son numéro de version.
    pub fn restore_version(&mut self, id: u64, v: u32) -> Result<(Note, Option<u32>), String> {
        self.refresh_from_disk(id)?;
        let history = self.history.clone();
        let note = self.find_mut(id)?;
        if note.sealed.is_some() {
            return Err("Une note verrouillée n'a pas d'historique.".into());
        }
        if note.readonly {
            return Err("Ce document est ouvert en lecture seule : clique d'abord sur « Modifier quand même ».".into());
        }
        let (c, orig) = history.get(id, v)?;
        let office = |e: &str| Format::from_ext(e);
        let path = note.path.clone().map(PathBuf::from);
        let ext = path.as_deref().and_then(Path::extension).map(|e| e.to_string_lossy().to_ascii_lowercase());
        let now_office = office(ext.as_deref().or(note.ext.as_deref()).unwrap_or("txt"));
        if (path.is_some() && office(&c.ext) != now_office) || (path.is_none() && note.original.is_some() != orig.is_some()) {
            return Err("La note a changé de type depuis : ouvre plutôt cette version comme nouvelle note.".into());
        }
        // document Office : les blocs de cette version visent son original, remis lui aussi
        let original = match orig {
            Some(None) => return Err("Le document d'origine était trop gros pour être gardé : copie plutôt le texte de cette version.".into()),
            Some(Some(bytes)) => Some(bytes),
            None if now_office.is_some() && note.original.is_some() => return Err("Cette version date d'avant le premier enregistrement : ouvre-la plutôt comme nouvelle note.".into()),
            None => None,
        };
        let kept = history.keep_now(note)?;
        let before = note.clone();
        let old_original = note.original.as_ref().and_then(|o| fs::read(o).ok());
        if let (Some(bytes), Some(file)) = (&original, &note.original) {
            if old_original.as_ref() != Some(bytes) {
                write_atomic(Path::new(file), bytes).map_err(|e| format!("Impossible de restaurer le document : {e}"))?;
            }
        }
        note.blocks = c.blocks;
        match path.as_deref() {
            None => {
                note.md = c.md;
                note.ext = (c.ext != "txt").then_some(c.ext);
            }
            Some(p) if is_rich(p) => {
                note.md = c.md || is_md_path(p);
                if note.md && !c.md {
                    md::clean(&mut note.blocks);
                }
            }
            // fichier de code ou texte brut
            Some(_) if now_office.is_none() => note.blocks = txt::from_plain(&txt::to_plain(&note.blocks, "\n", false)),
            Some(_) => {}
        }
        note.updated = now_ms();
        if let Some(p) = &path {
            if p.exists() {
                if let Err(e) = write_note_file(note, p) {
                    // ouvert dans Word, disque plein… : tout reste comme avant
                    if let (Some(b), Some(o)) = (&old_original, &before.original) {
                        let _ = write_atomic(Path::new(o), b);
                    }
                    *note = before;
                    return Err(e);
                }
            } else if disk_away(p) {
                note.offline = true;
            }
        }
        Ok((note.clone(), kept))
    }

    /// Ouvre la version `v` dans une nouvelle note, pas encore enregistrée.
    pub fn open_version(&mut self, id: u64, v: u32, title: String) -> Result<Note, String> {
        let src = self.data.notes.iter().find(|n| n.id == id && n.sealed.is_none()).ok_or("Cette note n'existe plus.")?.clone();
        let (mut c, orig) = self.history.get(id, v)?;
        let new_id = self.new_id();
        let mut original = None;
        match orig {
            Some(Some(bytes)) => {
                let folder = self.dir.join("originaux").join(new_id.to_string());
                let name = src.original.as_deref().and_then(|o| Path::new(o).file_name()).map(|n| n.to_owned()).unwrap_or_else(|| format!("document.{}", c.ext).into());
                let file = folder.join(name);
                fs::create_dir_all(&folder).and_then(|_| fs::write(&file, bytes)).map_err(|e| format!("Impossible d'ouvrir cette version : {e}"))?;
                original = Some(file.to_string_lossy().into_owned());
            }
            Some(None) => return Err("Le document d'origine était trop gros pour être gardé : copie plutôt le texte de cette version.".into()),
            None => {}
        }
        self.copy_images(id, src.path.as_deref(), &mut c.blocks, new_id);
        let note = Note {
            id: new_id,
            title,
            blocks: c.blocks,
            path: None,
            ext: (c.ext != "txt").then_some(c.ext),
            synced: None,
            offline: false,
            updated: now_ms(),
            original,
            md: c.md,
            pinned: false,
            remind: None,
            ..src
        };
        self.data.notes.insert(0, note.clone());
        Ok(note)
    }

    /// Fichier modifié ailleurs depuis la dernière lecture : la note est rechargée et renvoyée.
    pub fn reload_if_changed(&mut self, id: u64) -> Result<Option<Note>, String> {
        let note = self.find_mut(id)?;
        let changed = note.path.as_deref().map(Path::new).is_some_and(|p| {
            let m = mtime_ms(p);
            (m != note.synced || note.offline) && (m.is_some() || !disk_away(p))
        });
        if changed { self.refresh_from_disk(id).map(Some) } else { Ok(None) }
    }

    /// Le fichier de la note attend le retour de son disque.
    pub fn is_offline(&self, id: u64) -> bool {
        self.data.notes.iter().any(|n| n.id == id && n.offline)
    }

    /// « Modifier quand même » : un document ouvert en lecture seule devient modifiable.
    pub fn unlock(&mut self, id: u64) -> Result<Note, String> {
        let note = self.find_mut(id)?;
        note.readonly = false;
        Ok(note.clone())
    }

    /// Fichier lié, date de sa dernière lecture, écriture en attente (disque absent) : l'un d'eux change
    /// dès que `refresh_from_disk` change la note.
    pub fn link_state(&self, id: u64) -> Option<(Option<String>, Option<i64>, bool)> {
        self.data.notes.iter().find(|n| n.id == id).map(|n| (n.path.clone(), n.synced, n.offline))
    }

    /// Recharge le contenu depuis le .txt s'il a été modifié ailleurs (ex. Bloc-notes).
    pub fn refresh_from_disk(&mut self, id: u64) -> Result<Note, String> {
        let dir = self.dir.clone();
        let mut recheck = false;
        let mut conflict = None;
        let history = self.history.clone();
        let note = self.find_mut(id)?;
        if let Some(p) = note.path.clone() {
            let path = PathBuf::from(&p);
            match mtime_ms(&path) {
                // disque rebranché : ce qui a été écrit entre-temps va dans le fichier
                Some(m) if note.offline => {
                    if note.synced != Some(m) {
                        history.overwritten(note, &path);
                        conflict = keep_conflict(&dir, &path);
                    }
                    let _ = write_note_file(note, &path);
                }
                Some(m) if note.synced != Some(m) && (note.sealed.is_some() || is_sealed_path(&path)) => {
                    // note verrouillée : on garde le chiffré relu, jamais de texte en clair
                    if let Some(bytes) = fs::read(&path).ok().filter(|b| chiffre::is_sealed(b)) {
                        let b64 = chiffre::to_b64(&bytes);
                        if note.sealed.as_deref() != Some(b64.as_str()) {
                            note.sealed = Some(b64);
                            note.blocks.clear();
                            recheck = true;
                        }
                        note.synced = Some(m);
                    }
                }
                Some(m) if note.synced != Some(m) => {
                    if let Ok(l) = read_file(&path, note.md) {
                        let old = std::mem::replace(&mut note.blocks, l.blocks);
                        history.changed(note, old, true);
                        note.readonly = l.readonly;
                        note.notice = l.notice;
                        note.md = l.md;
                        note.synced = Some(m);
                        if Format::of(&path).is_some() {
                            note.original = keep_original(&dir, id, &path);
                        }
                    }
                }
                Some(_) => {}
                None if disk_away(&path) => {}
                None => {
                    note.path = None;
                    note.synced = None;
                    note.offline = false;
                }
            }
        }
        if recheck {
            // fichier verrouillé remplacé ailleurs : la clé gardée ne l'ouvre peut-être plus
            let sealed = note.sealed.clone().unwrap_or_default();
            if let Some(u) = self.keys.get(&id) {
                if chiffre::from_b64(&sealed).and_then(|b| chiffre::open_with(&u.key, &b)).is_err() {
                    self.keys.remove(&id);
                }
            }
        }
        if conflict.is_some() {
            self.conflict = conflict;
        }
        let note = self.find_mut(id)?.clone();
        Ok(self.view(&note))
    }

    /// Enregistre titre + contenu ; met à jour (et renomme) le .txt lié.
    /// Renvoie (chemin du fichier, vrai si le fichier a disparu et que le lien a été retiré).
    pub fn update(&mut self, id: u64, title: String, mut blocks: Vec<Block>) -> Result<(Option<String>, bool), String> {
        txt::sanitize_blocks(&mut blocks);
        let dir = self.dir.clone();
        let key = self.keys.get_mut(&id).map(|u| {
            u.last = now_ms();
            u.key.clone()
        });
        let history = self.history.clone();
        let note = self.find_mut(id)?;
        if note.readonly {
            // rien n'est modifié dans un document ouvert en lecture seule
            return Ok((note.path.clone(), false));
        }
        if let Some(sealed) = note.sealed.clone() {
            // note verrouillée : rechiffrée à chaque enregistrement, rien en clair
            let key = key.ok_or(SEALED_MSG)?;
            let old = chiffre::open_with(&key, &chiffre::from_b64(&sealed)?)?;
            let bytes = chiffre::seal(&key, &chiffre::Content { blocks, md: old.md, ext: old.ext })?;
            note.sealed = Some(chiffre::to_b64(&bytes));
            note.blocks.clear();
        } else {
            let old = std::mem::replace(&mut note.blocks, blocks);
            history.changed(note, old, false);
        }
        note.title = title;
        note.updated = now_ms();
        let mut unlinked = false;
        let mut conflict = None;
        if let Some(p) = note.path.clone() {
            let path = PathBuf::from(&p);
            if path.exists() {
                // modifié dans une autre application depuis la dernière lecture : on en garde une copie
                if note.synced.is_some() && mtime_ms(&path) != note.synced {
                    history.overwritten(note, &path);
                    conflict = keep_conflict(&dir, &path);
                }
                write_note_file(note, &path)?;
            } else if disk_away(&path) {
                // clé retirée, NAS éteint : gardé dans Notes, écrit dans le fichier à son retour
                note.offline = true;
            } else {
                note.path = None;
                note.synced = None;
                note.offline = false;
                unlinked = true;
            }
        }
        let path = note.path.clone();
        if conflict.is_some() {
            self.conflict = conflict;
        }
        Ok((path, unlinked))
    }

    /// Crée le .txt sur le Bureau (ou réécrit le fichier déjà lié).
    pub fn save_to_desktop(&mut self, id: u64, title: String, blocks: Vec<Block>, chosen: Option<PathBuf>) -> Result<String, String> {
        let (path, _) = self.update(id, title, blocks)?;
        if let Some(p) = path {
            return Ok(p);
        }
        let data_dir = self.dir.clone();
        let ext = {
            let n = self.find_mut(id)?;
            if n.sealed.is_some() { chiffre::EXT.into() } else { n.ext.clone().unwrap_or_else(|| "txt".into()) }
        };
        let picked = chosen.is_some();
        let path = match chosen {
            // chemin choisi dans la fenêtre « Enregistrer sous »
            Some(p) => {
                let p = with_ext(p, &ext);
                if !p.parent().is_some_and(|d| d.is_dir()) {
                    return Err("Ce dossier n'existe pas.".into());
                }
                if self.data.notes.iter().any(|n| n.id != id && n.path.as_deref().is_some_and(|q| same_path(Path::new(q), &p))) {
                    return Err("Ce fichier est déjà ouvert dans une autre note : choisis un autre nom.".into());
                }
                if p.is_dir() {
                    return Err("Un dossier porte déjà ce nom : choisis un autre nom.".into());
                }
                if p.exists() {
                    // remplacement confirmé dans la fenêtre : l'ancien fichier part dans la Corbeille
                    if !send_to_trash(&p) {
                        fs::remove_file(&p).map_err(|e| format!("Impossible de remplacer « {} » : {e}", p.display()))?;
                    }
                }
                p
            }
            None => {
                let chosen = self.data.settings.save_dir.as_ref().map(PathBuf::from).filter(|d| d.is_dir());
                let dir = chosen
                    .or_else(|| dirs::desktop_dir().filter(|d| d.is_dir()))
                    .or_else(dirs::home_dir)
                    .ok_or("Impossible de trouver le Bureau.")?;
                let note = self.find_mut(id)?;
                unique_path(&dir, &stem_for(&note.title, &ext), &ext, None)
            }
        };
        let note = self.find_mut(id)?;
        // images collées et sons enregistrés avant le premier enregistrement : rangés à côté du fichier
        if let Some(dir) = path.parent() {
            let pending = crate::images::pending_dir(&data_dir, id);
            crate::audio::adopt(&pending, &mut note.blocks, dir);
            crate::images::adopt(&pending, &mut note.blocks, dir);
        }
        // le titre suit le nom choisi (sinon le fichier serait renommé à la modification suivante)
        let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        if picked && stem_for(&note.title, &ext) != stem && !stem.is_empty() {
            note.title = stem;
        }
        write_note_file(note, &path)?;
        note.ext = None;
        if Format::of(&path).is_some() {
            // document Office tout neuf : on le relit pour pouvoir le modifier élément par élément
            if let Ok(l) = read_file(&path, false) {
                note.blocks = l.blocks;
                note.readonly = l.readonly;
                note.notice = l.notice;
            }
            note.original = keep_original(&data_dir, id, &path);
        }
        Ok(path.to_string_lossy().into_owned())
    }

    /// Dossier et nom proposés dans la fenêtre « Enregistrer sous » d'une nouvelle note.
    pub fn save_suggestion(&self, id: u64, title: Option<&str>) -> Result<(PathBuf, String, String), String> {
        let note = self.data.notes.iter().find(|n| n.id == id).ok_or("Cette note n'existe plus.")?;
        let ext = if note.sealed.is_some() { chiffre::EXT.into() } else { note.ext.clone().unwrap_or_else(|| "txt".into()) };
        let dir = self
            .data
            .settings
            .save_dir
            .as_ref()
            .map(PathBuf::from)
            .filter(|d| d.is_dir())
            .or_else(|| dirs::desktop_dir().filter(|d| d.is_dir()))
            .or_else(dirs::home_dir)
            .unwrap_or_default();
        let name = format!("{}.{ext}", stem_for(title.unwrap_or(&note.title), &ext));
        Ok((dir, name, ext))
    }

    /// Transforme une note pas encore enregistrée en note de code (`Some("py")`)
    /// ou en note normale (`None`). Le contenu devient du texte sans mise en forme.
    pub fn set_ext(&mut self, id: u64, ext: Option<String>) -> Result<Note, String> {
        let ext = ext.as_deref().and_then(clean_ext);
        let md_default = self.data.settings.markdown;
        let history = self.history.clone();
        let note = self.find_mut(id)?;
        if note.sealed.is_some() {
            return Err(SEALED_MSG.into());
        }
        if note.path.is_some() {
            return Err("Ce fichier existe déjà : son type dépend de son extension.".into());
        }
        history.keep(note);
        let was_code = note.ext.as_deref().is_some_and(|e| !is_md_ext(e) && Format::from_ext(e).is_none());
        match ext.as_deref() {
            // document Office : la mise en forme est gardée
            Some(e) if Format::from_ext(e).is_some() => {
                if note.blocks.iter().all(|b| b.runs.iter().all(|r| r.text.trim().is_empty()) && b.rows.is_empty()) {
                    note.blocks = starter_blocks(e);
                }
                note.md = false;
            }
            Some(e) if is_md_ext(e) => {
                md::clean(&mut note.blocks);
                note.md = true;
            }
            Some(_) => {
                note.blocks = txt::from_plain(&txt::to_plain(&note.blocks, "\n", false));
                note.md = false;
            }
            None => {
                if note.md != md_default && md_default {
                    md::clean(&mut note.blocks);
                }
                note.md = md_default;
            }
        }
        if was_code && ext.as_deref().is_none_or(|e| Format::from_ext(e).is_none()) {
            // le code redevient du texte : les lignes restent telles quelles
            for b in &mut note.blocks {
                b.src = None;
            }
        }
        note.ext = ext;
        note.updated = now_ms();
        Ok(note.clone())
    }

    /// Ouvre un fichier : s'il est déjà lié à une note, la recharge ; sinon crée une note liée.
    pub fn open_file(&mut self, path: &Path) -> Result<Note, String> {
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let real = fs::canonicalize(path).map(simplify_path).unwrap_or_else(|_| path.to_path_buf());
        let path = kept_path(path, &real);
        if let Some(n) = self
            .data
            .notes
            .iter_mut()
            .find(|n| n.path.as_deref().map(Path::new).is_some_and(|p| same_path(p, &path) || same_path(p, &real)))
        {
            if path != real {
                n.path = Some(path.to_string_lossy().into_owned());
            }
            n.synced = None;
            let id = n.id;
            return self.refresh_from_disk(id);
        }
        if is_sealed_path(&path) {
            return self.open_sealed_file(&path, &name);
        }
        let l = read_file(&path, false).map_err(|e| format!("Impossible d'ouvrir « {name} » : {e}"))?;
        let id = self.new_id();
        self.history.attach(&path, id);
        let fmt = Format::of(&path);
        // ancien format (.doc, .xls) : note pas encore enregistrée, « Enregistrer » crée un .docx / .xlsx
        let converted = fmt.and_then(Format::converted);
        let note = Note {
            id,
            title: l.title,
            blocks: l.blocks,
            synced: if converted.is_some() { None } else { mtime_ms(&path) },
            offline: false,
            path: if converted.is_some() { None } else { Some(path.to_string_lossy().into_owned()) },
            ext: converted.map(str::to_string),
            updated: now_ms(),
            readonly: l.readonly,
            notice: l.notice,
            original: if fmt.is_some() && converted.is_none() { keep_original(&self.dir, id, &path) } else { None },
            md: l.md,
            pinned: false,
            deleted: None,
            file_trashed: false,
            remind: None,
            sealed: None,
            unlocked: false,
        };
        self.data.notes.insert(0, note.clone());
        Ok(note)
    }

    /* ------------------------------ rappels ------------------------------ */

    /// Met (ou retire, avec None) un rappel sur une note.
    pub fn set_reminder(&mut self, id: u64, remind: Option<Reminder>) -> Result<Note, String> {
        let note = self.find_mut(id)?;
        note.remind = remind;
        let note = note.clone();
        Ok(self.view(&note))
    }

    /* -------------------------- notes verrouillées -------------------------- */

    /// Note telle qu'envoyée à l'interface : une note verrouillée ouverte avec son mot de passe
    /// est déchiffrée ici, en mémoire seulement.
    pub fn view(&self, note: &Note) -> Note {
        let mut n = note.clone();
        n.blocks = if note.sealed.is_some() { Vec::new() } else { n.blocks };
        if let (Some(s), Some(u)) = (note.sealed.as_deref(), self.keys.get(&note.id)) {
            if let Ok(c) = chiffre::from_b64(s).and_then(|b| chiffre::open_with(&u.key, &b)) {
                n.blocks = c.blocks;
                n.md = c.md;
                // type du contenu (txt, md, py…) : l'interface choisit l'éditeur d'après lui
                n.ext = (c.ext != "txt").then_some(c.ext);
                n.unlocked = true;
            }
        }
        n
    }

    /// Une note peut-elle être verrouillée ?
    pub fn check_sealable(&self, id: u64) -> Result<(), String> {
        let note = self.data.notes.iter().find(|n| n.id == id).ok_or("Cette note n'existe plus.")?;
        if note.sealed.is_some() {
            return Err("Cette note est déjà verrouillée.".into());
        }
        let office = note.path.as_deref().is_some_and(|p| Format::of(Path::new(p)).is_some())
            || note.ext.as_deref().is_some_and(|e| Format::from_ext(e).is_some())
            || note.original.is_some();
        if office || note.readonly {
            return Err("Les documents Word, Excel, PowerPoint et ceux ouverts en lecture seule ne peuvent pas être verrouillés.".into());
        }
        Ok(())
    }

    /// Sons enregistrés cités par une note, avec leur table des moments (audio.rs).
    pub fn sounds(&self, id: u64) -> Vec<PathBuf> {
        let Some(n) = self.data.notes.iter().find(|n| n.id == id) else { return Vec::new() };
        let base = n.path.as_deref().and_then(|p| Path::new(p).parent().map(Path::to_path_buf)).unwrap_or_else(|| crate::images::pending_dir(&self.dir, id));
        crate::audio::tables(&n.blocks, &base, self.data.settings.project.as_deref().map(Path::new))
    }

    /// Verrouille la note avec la clé tirée du mot de passe. Le contenu est chiffré ; le fichier
    /// lié (`Nom.txt`) est remplacé par `Nom.notes-verrou` et l'ancien est supprimé pour de bon
    /// (pas dans la Corbeille, où il resterait lisible). La note reste fermée.
    /// Renvoie un avertissement si le fichier en clair n'a pas pu être supprimé.
    pub fn seal(&mut self, id: u64, key: &chiffre::Key) -> Result<(Note, Option<String>), String> {
        // fichier modifié ailleurs entre-temps : c'est cette version-là qui est chiffrée (l'ancien est supprimé)
        self.refresh_from_disk(id)?;
        self.check_sealable(id)?;
        let dir = self.dir.clone();
        let note = self.find_mut(id)?;
        if note.path.as_deref().is_some_and(|p| disk_away(Path::new(p))) {
            // le fichier en clair resterait sur le disque débranché
            return Err(AWAY_MSG.into());
        }
        let old = note.path.clone().map(PathBuf::from).filter(|p| p.is_file());
        let ext = match &old {
            Some(p) => p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_else(|| "txt".into()),
            None => note.ext.clone().unwrap_or_else(|| "txt".into()),
        };
        let content = chiffre::Content { blocks: note.blocks.clone(), md: note.md, ext };
        let bytes = chiffre::seal(key, &content)?;
        let mut warning = None;
        if let Some(old) = &old {
            let folder = old.parent().ok_or("Dossier du fichier introuvable.")?;
            let new = unique_path(folder, &stem_for(&note.title, chiffre::EXT), chiffre::EXT, None);
            fs::write(&new, &bytes).map_err(|e| {
                let _ = fs::remove_file(&new); // disque plein : pas de moitié de fichier
                format!("Impossible d'écrire « {} » : {e}", new.display())
            })?;
            if fs::remove_file(old).is_err() {
                warning = Some(format!("La note est verrouillée, mais « {} » n'a pas pu être supprimé : supprime-le toi-même.", old.display()));
            }
            // les copies « modifié ailleurs » de ce fichier contiennent aussi le texte en clair
            forget_conflicts(&dir, old);
            note.path = Some(new.to_string_lossy().into_owned());
            note.synced = mtime_ms(&new);
        }
        note.sealed = Some(chiffre::to_b64(&bytes));
        note.blocks.clear();
        note.ext = None;
        note.updated = now_ms();
        let note = note.clone();
        self.keys.remove(&id);
        // ses anciennes versions contiennent aussi le texte en clair
        if !self.history.forget(id) {
            warning.get_or_insert_with(|| "La note est verrouillée, mais son historique n'a pas pu être effacé : utilise « Effacer l'historique » dans Paramètres › Fichiers.".into());
        }
        Ok((self.view(&note), warning))
    }

    /// Contenu chiffré d'une note verrouillée (relu sur le disque s'il a changé).
    pub fn sealed_bytes(&mut self, id: u64) -> Result<Vec<u8>, String> {
        self.refresh_from_disk(id)?;
        let note = self.data.notes.iter().find(|n| n.id == id).ok_or("Cette note n'existe plus.")?;
        chiffre::from_b64(note.sealed.as_deref().ok_or("Cette note n'est pas verrouillée.")?)
    }

    /// Note ouverte avec le bon mot de passe : la clé est gardée en mémoire pour la session.
    pub fn open_sealed(&mut self, id: u64, key: chiffre::Key, content: &chiffre::Content) -> Result<Note, String> {
        let note = self.find_mut(id)?;
        note.md = content.md;
        let note = note.clone();
        self.keys.insert(id, Unlocked { key, last: now_ms() });
        Ok(self.view(&note))
    }

    /// Retire le verrou : la note et son fichier redeviennent lisibles (`Nom.notes-verrou` → `Nom.txt`).
    pub fn unseal(&mut self, id: u64, content: chiffre::Content) -> Result<Note, String> {
        self.keys.remove(&id);
        let note = self.find_mut(id)?;
        note.sealed = None;
        note.blocks = content.blocks;
        note.md = content.md;
        note.updated = now_ms();
        let ext = clean_ext(&content.ext).unwrap_or_else(|| "txt".into());
        match note.path.clone().map(PathBuf::from).filter(|p| p.is_file()) {
            Some(old) => {
                let folder = old.parent().ok_or("Dossier du fichier introuvable.")?;
                let new = unique_path(folder, &stem_for(&note.title, &ext), &ext, None);
                write_note_file(note, &new)?;
                let _ = fs::remove_file(&old);
            }
            None => {
                note.path = None;
                note.synced = None;
                note.ext = (ext != "txt").then_some(ext);
            }
        }
        Ok(note.clone())
    }

    /// Referme une note verrouillée (la clé est oubliée).
    pub fn relock(&mut self, id: u64) {
        self.keys.remove(&id);
    }

    /// Referme toutes les notes verrouillées ouvertes. Renvoie leurs numéros.
    pub fn relock_all(&mut self) -> Vec<u64> {
        self.keys.drain().map(|(id, _)| id).collect()
    }

    /// On se sert de la note ouverte : le délai de reverrouillage repart de zéro.
    pub fn touch(&mut self, id: u64) {
        if let Some(u) = self.keys.get_mut(&id) {
            u.last = now_ms();
        }
    }

    /// Referme les notes ouvertes depuis plus de `lock_minutes` sans s'en servir.
    pub fn relock_idle(&mut self, now: i64) -> Vec<u64> {
        let limit = i64::from(self.data.settings.lock_minutes.clamp(1, 24 * 60)) * 60_000;
        let ids: Vec<u64> = self.keys.iter().filter(|(_, u)| now - u.last >= limit).map(|(&id, _)| id).collect();
        for id in &ids {
            self.keys.remove(id);
        }
        ids
    }

    /// Réécrit la copie de secours `data.bak` avec les données actuelles
    /// (après un verrouillage : l'ancienne copie contenait la note en clair).
    pub fn save_backup(&self) -> io::Result<()> {
        let json = serde_json::to_vec(&self.data).map_err(io::Error::other)?;
        write_atomic(&self.dir.join("data.bak"), &json)
    }

    /// Ouvre un fichier `.notes-verrou` : la note est créée fermée.
    fn open_sealed_file(&mut self, path: &Path, name: &str) -> Result<Note, String> {
        let bytes = fs::read(path).map_err(|e| format!("Impossible d'ouvrir « {name} » : {e}"))?;
        if !chiffre::is_sealed(&bytes) {
            return Err(format!("« {name} » n'est pas une note verrouillée de Notes."));
        }
        let note = Note {
            id: self.new_id(),
            title: stem_of(path),
            blocks: Vec::new(),
            path: Some(path.to_string_lossy().into_owned()),
            ext: None,
            synced: mtime_ms(path),
            offline: false,
            updated: now_ms(),
            readonly: false,
            notice: None,
            original: None,
            md: false,
            pinned: false,
            deleted: None,
            file_trashed: false,
            remind: None,
            sealed: Some(chiffre::to_b64(&bytes)),
            unlocked: false,
        };
        self.data.notes.insert(0, note.clone());
        Ok(note)
    }
}

/// Message quand on veut modifier une note verrouillée fermée.
const SEALED_MSG: &str = "Cette note est verrouillée : ouvre-la avec son mot de passe.";

/// Fichier de note verrouillée (`.notes-verrou`).
pub fn is_sealed_path(path: &Path) -> bool {
    path.extension().is_some_and(|e| e.eq_ignore_ascii_case(chiffre::EXT))
}

/// Supprime les copies `conflits/<nom> (modifié ailleurs le …)` d'un fichier.
fn forget_conflicts(dir: &Path, file: &Path) {
    let prefix = format!("{} (modifié ailleurs le ", stem_of(file));
    let Ok(entries) = fs::read_dir(dir.join("conflits")) else { return };
    for e in entries.flatten() {
        if e.file_name().to_string_lossy().starts_with(&prefix) {
            let _ = fs::remove_file(e.path());
        }
    }
}

/// `path` est `dir` ou se trouve dedans.
pub fn is_under(path: &Path, dir: &Path) -> bool {
    if cfg!(windows) {
        let p = path.to_string_lossy().to_lowercase().replace('/', "\\");
        let d = dir.to_string_lossy().to_lowercase().replace('/', "\\");
        let d = d.trim_end_matches('\\');
        p == d || p.starts_with(&format!("{d}\\"))
    } else {
        path.starts_with(dir)
    }
}

/// Contenu de départ d'un nouveau document : une diapositive, une grille de cellules…
pub fn starter_blocks(ext: &str) -> Vec<Block> {
    match Format::from_ext(ext) {
        Some(Format::Pptx) => office::write(Format::Pptx, None, &[])
            .and_then(|b| office::read(Format::Pptx, &b))
            .map(|o| o.blocks)
            .unwrap_or_default(),
        Some(Format::Xlsx) => vec![Block {
            kind: txt::Kind::Table,
            rows: vec![vec![Vec::new(); 5]; 8],
            ..Default::default()
        }],
        _ => Vec::new(),
    }
}

/// `\\?\C:\...` (canonicalize sous Windows) -> `C:\...` ; `\\?\UNC\nas\notes` -> `\\nas\notes`
pub fn simplify_path(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    match s.strip_prefix(r"\\?\") {
        Some(rest) => PathBuf::from(rest),
        None => p,
    }
}

/// Adresse gardée pour un fichier : la vraie, sauf pour un lecteur réseau (`Z:\...`), dont la vraie
/// adresse (`\\nas\...`) ne serait plus dans le dossier du projet ouvert.
fn kept_path(given: &Path, real: &Path) -> PathBuf {
    let g = given.to_string_lossy();
    let drive = g.as_bytes().first().is_some_and(u8::is_ascii_alphabetic) && g.as_bytes().get(1) == Some(&b':');
    let plain = !g.split(['/', '\\']).any(|c| c == ".." || c == ".");
    if drive && plain && real.to_string_lossy().starts_with(r"\\") { given.to_path_buf() } else { real.to_path_buf() }
}

/// Écrit la note dans `path`, en renommant le fichier si le titre a changé.
/// Ajoute l'extension de la note si le nom choisi ne l'a pas déjà (`liste` → `liste.txt`).
fn with_ext(p: PathBuf, ext: &str) -> PathBuf {
    let ok = p.extension().is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case(ext));
    if ok {
        return p;
    }
    let mut s = p.into_os_string();
    s.push(format!(".{ext}"));
    PathBuf::from(s)
}

/// Met un fichier dans la Corbeille de l'ordinateur. Faux si c'est impossible.
#[cfg(not(test))]
pub fn send_to_trash(path: &Path) -> bool {
    trash::delete(path).is_ok() && !path.exists()
}

/// Pendant les tests, la « Corbeille » est un dossier temporaire (rien ne part dans la vraie).
#[cfg(test)]
pub fn send_to_trash(path: &Path) -> bool {
    let dir = std::env::temp_dir().join(format!("notes-test-corbeille-{}", std::process::id()));
    let _ = fs::create_dir_all(&dir);
    fs::rename(path, dir.join(format!("{}-{}", now_ms(), path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()))).is_ok()
}

/// Remet à sa place un fichier mis dans la Corbeille (Windows ; ailleurs, le fichier est réécrit).
fn restore_from_trash(path: &Path) {
    #[cfg(all(windows, not(test)))]
    {
        let Ok(items) = trash::os_limited::list() else { return };
        if let Some(item) = items.into_iter().filter(|i| same_path(&i.original_path(), path)).max_by_key(|i| i.time_deleted) {
            let _ = trash::os_limited::restore_all([item]);
        }
    }
    #[cfg(not(all(windows, not(test))))]
    let _ = path;
}

fn write_note_file(note: &mut Note, path: &Path) -> Result<(), String> {
    let mut target = path.to_path_buf();
    let ext = path.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let wanted = stem_for(&note.title, &ext);
    let current = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    if path.exists() && wanted != current {
        if let Some(dir) = path.parent() {
            let ext = path.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_else(|| "txt".into());
            let new_path = unique_path(dir, &wanted, &ext, Some(path));
            // le renommage peut échouer (fichier ouvert ailleurs) : on garde alors l'ancien nom
            if fs::rename(path, &new_path).is_ok() {
                // noté tout de suite : l'écriture qui suit peut échouer
                note.path = Some(new_path.to_string_lossy().into_owned());
                target = new_path;
            }
        }
    }
    let name = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let content = if let Some(sealed) = note.sealed.as_deref() {
        // note verrouillée : le fichier ne contient que le chiffré
        chiffre::from_b64(sealed)?
    } else if let Some(fmt) = Format::of(&target) {
        // document Office : ce qui n'a pas changé est recopié depuis l'original
        let base = note
            .original
            .as_ref()
            .and_then(|o| fs::read(o).ok())
            .or_else(|| fs::read(&target).ok().filter(|b| !b.is_empty()));
        let bytes = office::write(fmt, base.as_deref(), &note.blocks).map_err(|e| format!("Impossible d'enregistrer « {name} » : {e}"))?;
        let tmp = target.with_extension("notes-tmp");
        fs::write(&tmp, &bytes).and_then(|_| fs::rename(&tmp, &target)).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            if e.kind() == io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(32) {
                format!("« {name} » est ouvert dans une autre application (Word, Excel…) : ferme-le puis réessaie.")
            } else {
                format!("Impossible d'enregistrer « {name} » : {e}")
            }
        })?;
        note.path = Some(target.to_string_lossy().into_owned());
        note.synced = mtime_ms(&target);
        note.offline = false;
        return Ok(());
    } else if is_md_path(&target) || (note.md && is_rich(&target)) {
        // fins de ligne du fichier gardées (Unix dans un coffre Obsidian)
        let old = fs::read(&target).ok().and_then(|b| decode_text(&b).ok()).unwrap_or_default();
        md::to_md_like(&note.blocks, &old).into_bytes()
    } else if is_rich(&target) {
        txt::to_txt(&note.blocks).into_bytes()
    } else {
        // fichier brut : on garde ses fins de ligne (Windows ou Unix)
        let old = fs::read(&target).ok().and_then(|b| decode_text(&b).ok()).unwrap_or_default();
        let eol = if old.contains("\r\n") || !old.contains('\n') { "\r\n" } else { "\n" };
        let final_newline = old.is_empty() || old.ends_with('\n');
        txt::to_plain(&note.blocks, eol, final_newline).into_bytes()
    };
    fs::write(&target, content)
        .map_err(|e| format!("Impossible d'enregistrer « {} » : {e}", target.display()))?;
    note.path = Some(target.to_string_lossy().into_owned());
    note.synced = mtime_ms(&target);
    note.offline = false;
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn visite_au_premier_lancement_et_apres_une_mise_a_jour() {
        let mut d = Data::default();
        assert_eq!(d.launch("1.5.7"), Some(Tour::First));
        assert_eq!(d.launch("1.5.7"), None);
        assert_eq!(d.launch("1.5.7"), None);
        assert_eq!(d.launch("1.5.8"), Some(Tour::Update));
        assert_eq!(d.launch("1.5.8"), None);
        // data.json d'une version qui ne notait pas la version (1.5.6 et avant) : visite une fois
        let mut old: Data = serde_json::from_str(r#"{"launches": 12}"#).unwrap();
        assert_eq!(old.launch("1.5.7"), Some(Tour::Update));
        assert_eq!(old.launch("1.5.7"), None);
        assert_eq!(old.launches, 14);
    }

    use super::*;
    use crate::txt::Run;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-test-{name}-{}-{}", std::process::id(), now_ms()));
        fs::create_dir_all(&d).unwrap();
        // sous Windows, le dossier temporaire peut être donné en nom court (RUNNER~1)
        fs::canonicalize(&d).map(simplify_path).unwrap()
    }

    fn para(t: &str, b: bool) -> Block {
        Block { runs: vec![Run { text: t.into(), b, ..Default::default() }], ..Default::default() }
    }

    #[test]
    fn noms_de_fichiers() {
        assert_eq!(file_stem_for("Ma liste: courses?"), "Ma liste courses");
        assert_eq!(file_stem_for("   "), "Sans titre");
        assert_eq!(file_stem_for("con"), "con_");
        assert_eq!(file_stem_for("fin..."), "fin");
        // noms réservés avec une extension ou un petit chiffre ; signe « K » (Kelvin) de 3 octets
        assert_eq!(file_stem_for("nul.backup"), "nul_.backup");
        assert_eq!(file_stem_for("COM¹"), "COM¹_");
        assert_eq!(file_stem_for("Conseils.v2"), "Conseils.v2");
        assert_eq!(stem_for("é\u{212A}.mk", "mk"), "é\u{212A}");
        assert_eq!(stem_for("é.m\u{212A}", "mk"), "é.m\u{212A}");
        assert_eq!(stem_for("Main.PY", "py"), "Main");
    }

    #[test]
    fn lien_renommage_et_rechargement() {
        let dir = tmp("lien");
        let mut s = Store::load(dir.join("data"));
        let file = dir.join("Courses.txt");
        fs::write(&file, "Ancien\n==================================================\n\n**lait**\r\npain\r\n").unwrap();

        let note = s.open_file(&file).unwrap();
        assert_eq!(note.title, "Ancien");
        assert_eq!(txt::plain_text(&note.blocks), "lait\npain");
        assert!(note.blocks[0].runs[0].b);

        // ouvrir le même fichier ne crée pas une deuxième note
        assert_eq!(s.open_file(&file).unwrap().id, note.id);
        assert_eq!(s.data.notes.len(), 1);

        // changer le titre renomme le fichier, sans en créer un autre
        let (p, unlinked) = s.update(note.id, "Liste: semaine".into(), vec![para("œufs", true)]).unwrap();
        assert!(!unlinked);
        let p = PathBuf::from(p.unwrap());
        assert_eq!(p.file_name().unwrap(), "Liste semaine.txt");
        assert!(!file.exists());
        assert_eq!(fs::read_to_string(&p).unwrap(), "**œufs**\r\n");
        let txt_files = fs::read_dir(&dir).unwrap().filter(|e| e.as_ref().unwrap().path().extension().is_some_and(|x| x == "txt")).count();
        assert_eq!(txt_files, 1);

        // modification extérieure -> rechargée
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(&p, "modifié à la main\r\n").unwrap();
        s.data.notes[0].synced = Some(0);
        let n = s.refresh_from_disk(note.id).unwrap();
        assert_eq!(txt::plain_text(&n.blocks), "modifié à la main");

        // fichier supprimé -> le lien est retiré
        fs::remove_file(&p).unwrap();
        let (p2, unlinked) = s.update(note.id, "x".into(), vec![]).unwrap();
        assert!(p2.is_none() && unlinked);

        // persistance
        s.save().unwrap();
        let s2 = Store::load(dir.join("data"));
        assert_eq!(s2.data.notes.len(), 1);
        assert!(s2.data.settings.dark);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn fichiers_bruts() {
        let dir = tmp("brut");
        let mut s = Store::load(dir.join("data"));
        let json = dir.join("config.json");
        fs::write(&json, "{\n  \"__init__\": \"**a**\"\n}").unwrap();
        let note = s.open_file(&json).unwrap();
        assert_eq!(note.title, "config");
        assert_eq!(txt::plain_text(&note.blocks), "{\n  \"__init__\": \"**a**\"\n}");
        assert!(!note.blocks[1].runs[0].b);
        // la mise en forme n'est jamais écrite dans un fichier brut, et les fins de ligne sont gardées
        let mut blocks = note.blocks.clone();
        blocks[1].runs[0].b = true;
        s.update(note.id, "config".into(), blocks).unwrap();
        assert_eq!(fs::read_to_string(&json).unwrap(), "{\n  \"__init__\": \"**a**\"\n}");

        // UTF-16 (ex. fichiers .reg ou certains .log Windows)
        let f16 = dir.join("utf16.log");
        let mut bytes = vec![0xFF, 0xFE];
        for u in "héllo\r\nmonde".encode_utf16() {
            bytes.extend_from_slice(&u.to_le_bytes());
        }
        fs::write(&f16, bytes).unwrap();
        assert_eq!(txt::plain_text(&s.open_file(&f16).unwrap().blocks), "héllo\nmonde");

        // fichier binaire refusé
        let bin = dir.join("image.png");
        fs::write(&bin, [0x89, b'P', b'N', b'G', 0, 0, 1]).unwrap();
        assert!(s.open_file(&bin).unwrap_err().contains("pas un fichier texte"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn dossier_d_enregistrement() {
        let dir = tmp("dossier");
        let mut s = Store::load(dir.join("data"));
        s.data.settings.save_dir = Some(dir.to_string_lossy().into_owned());
        let id = s.create(None).id;
        let p = s.save_to_desktop(id, "Ma note".into(), vec![para("x", false)], None).unwrap();
        assert_eq!(PathBuf::from(p), dir.join("Ma note.txt"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn notes_de_code() {
        let dir = tmp("code");
        let mut s = Store::load(dir.join("data"));
        s.data.settings.save_dir = Some(dir.to_string_lossy().into_owned());
        let id = s.create(None).id;
        s.update(id, "x".into(), vec![para("print('**salut**')", true)]).unwrap();
        let n = s.set_ext(id, Some(".PY".into())).unwrap();
        assert_eq!(n.ext.as_deref(), Some("py"));
        assert!(!n.blocks[0].runs[0].b, "la mise en forme est retirée");
        // « main.py » comme titre ne donne pas « main.py.py »
        let p = s.save_to_desktop(id, "main.py".into(), n.blocks.clone(), None).unwrap();
        assert_eq!(PathBuf::from(&p), dir.join("main.py"));
        assert_eq!(fs::read_to_string(&p).unwrap(), "print('**salut**')\r\n");
        assert!(s.data.notes[0].ext.is_none());
        // une fois enregistrée, le titre « main.py » ne renomme pas le fichier
        let (p2, _) = s.update(id, "main.py".into(), n.blocks.clone()).unwrap();
        assert_eq!(p2.unwrap(), p);
        assert!(s.set_ext(id, None).is_err());
        assert_eq!(clean_ext("txt"), None);
        assert_eq!(clean_ext("a/b"), None);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn deux_notes_meme_titre() {
        let dir = tmp("titre");
        let mut s = Store::load(dir.join("data"));
        let fa = dir.join("a.txt");
        let fb = dir.join("b.txt");
        fs::write(&fa, "").unwrap();
        fs::write(&fb, "").unwrap();
        let a = s.open_file(&fa).unwrap().id;
        let b2 = s.open_file(&fb).unwrap().id;
        s.update(a, "Même".into(), vec![]).unwrap();
        let (pb, _) = s.update(b2, "Même".into(), vec![]).unwrap();
        assert!(pb.unwrap().ends_with("Même (2).txt"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn documents_office() {
        use crate::txt::Kind;
        let dir = tmp("office");
        let mut s = Store::load(dir.join("data"));
        s.data.settings.save_dir = Some(dir.to_string_lossy().into_owned());

        // un document Word existant
        let docx = dir.join("Rapport.docx");
        let blocks = vec![para("Bonjour", true), para("suite", false)];
        fs::write(&docx, office::write(Format::Docx, None, &blocks).unwrap()).unwrap();
        let note = s.open_file(&docx).unwrap();
        assert_eq!(note.title, "Rapport");
        assert_eq!(note.blocks[0].src.as_deref(), Some("d:0"));
        let original = PathBuf::from(note.original.clone().unwrap());
        assert!(original.exists(), "copie de l'original gardée");

        // modification : seul le 2e paragraphe change, le fichier reste un .docx
        let mut b = note.blocks.clone();
        b[1].runs[0].text = "modifié".into();
        s.update(note.id, "Rapport".into(), b).unwrap();
        let again = read_file(&docx, false).unwrap();
        assert_eq!(txt::plain_text(&again.blocks), "Bonjour\nmodifié");
        assert!(again.blocks[0].runs[0].b);

        // lecture seule : rien n'est écrit tant qu'on ne déverrouille pas
        s.find_mut(note.id).unwrap().readonly = true;
        s.update(note.id, "Rapport".into(), vec![para("perdu", false)]).unwrap();
        assert_eq!(txt::plain_text(&read_file(&docx, false).unwrap().blocks), "Bonjour\nmodifié");
        s.unlock(note.id).unwrap();

        // supprimer la note supprime la copie de l'original, pas le document
        s.delete(note.id);
        assert!(!original.exists() && docx.exists());

        // un « ancien » classeur converti : pas de fichier tant qu'on n'enregistre pas
        let n = s.create(None);
        s.find_mut(n.id).unwrap().ext = Some("xlsx".into());
        let table = Block { kind: Kind::Table, rows: vec![vec![vec![txt::Run { text: "a".into(), ..Default::default() }]]], ..Default::default() };
        let p = s.save_to_desktop(n.id, "Ventes".into(), vec![table], None).unwrap();
        assert!(p.ends_with("Ventes.xlsx"));
        let saved = s.data.notes.iter().find(|x| x.id == n.id).unwrap();
        assert!(saved.blocks.iter().any(|b| b.src.as_deref() == Some("x:0")), "relu avec les adresses des cellules");
        assert!(saved.original.is_some());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn notes_markdown() {
        let dir = tmp("md");
        let mut s = Store::load(dir.join("data"));
        s.data.settings.save_dir = Some(dir.to_string_lossy().into_owned());

        // un .txt écrit en Markdown est reconnu tout seul
        let f = dir.join("Liste.txt");
        fs::write(&f, "# Courses\n- lait\n- **pain**\n").unwrap();
        let n = s.open_file(&f).unwrap();
        assert!(n.md);
        assert_eq!(n.blocks[0].runs[0].size, Some(32));
        // passer au format de Notes réécrit le fichier
        let n = s.set_md(n.id, false).unwrap();
        assert!(!n.md);
        assert_eq!(fs::read_to_string(&f).unwrap(), "[TAILLE:32]**Courses**[/TAILLE]\r\n• lait\r\n• **pain**\r\n");
        // et revenir en Markdown (la couleur est retirée)
        let mut b = n.blocks.clone();
        b[1].runs[0].color = Some("#ff0000".into());
        s.update(n.id, "Liste".into(), b).unwrap();
        let n = s.set_md(n.id, true).unwrap();
        assert!(n.blocks[1].runs[0].color.is_none());
        assert_eq!(fs::read_to_string(&f).unwrap(), "# Courses\r\n- lait\r\n- **pain**\r\n");

        // un .md reste en Markdown
        let m = dir.join("Lisez-moi.md");
        fs::write(&m, "Du *texte*\n").unwrap();
        let n = s.open_file(&m).unwrap();
        assert!(n.md && n.blocks[0].runs[1].i);
        assert!(s.set_md(n.id, false).is_err());

        // nouvelle note Markdown : « Enregistrer » crée un .md
        let id = s.create(Some("md")).id;
        let p = s.save_to_desktop(id, "Journal".into(), vec![para("salut", true)], None).unwrap();
        assert!(p.ends_with("Journal.md"));
        assert_eq!(fs::read_to_string(&p).unwrap(), "**salut**\r\n");

        // réglage « Markdown par défaut » : une nouvelle note .txt est en Markdown
        s.data.settings.markdown = true;
        let id = s.create(None).id;
        let p = s.save_to_desktop(id, "Brouillon".into(), vec![para("x", true)], None).unwrap();
        assert!(p.ends_with("Brouillon.txt"));
        assert_eq!(fs::read_to_string(&p).unwrap(), "**x**\r\n");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn nouveaux_documents() {
        let dir = tmp("neufs");
        let mut s = Store::load(dir.join("data"));
        s.data.settings.save_dir = Some(dir.to_string_lossy().into_owned());
        // PowerPoint : une diapositive vierge, déjà reliée au modèle
        let n = s.create(Some("pptx"));
        assert!(n.blocks.iter().any(|b| b.src.is_some()));
        let mut blocks = n.blocks.clone();
        let i = blocks.iter().position(|b| !b.lock && b.src.as_deref().is_some_and(|x| !x.ends_with(":t") && !x.ends_with(":s"))).unwrap();
        blocks[i].runs = vec![Run { text: "Mon titre".into(), ..Default::default() }];
        let p = s.save_to_desktop(n.id, "Diapos".into(), blocks, None).unwrap();
        assert!(p.ends_with("Diapos.pptx"));
        let again = read_file(Path::new(&p), false).unwrap();
        assert!(txt::plain_text(&again.blocks).contains("Mon titre"));

        // Excel : une grille vide à remplir
        let n = s.create(Some("xlsx"));
        assert_eq!(n.blocks[0].kind, txt::Kind::Table);
        let mut blocks = n.blocks.clone();
        blocks[0].rows[0][0] = vec![Run { text: "Nom".into(), ..Default::default() }];
        blocks[0].rows[1][1] = vec![Run { text: "12".into(), ..Default::default() }];
        let p = s.save_to_desktop(n.id, "Tableau".into(), blocks, None).unwrap();
        let again = read_file(Path::new(&p), false).unwrap();
        let t = again.blocks.iter().find(|b| b.kind == txt::Kind::Table).unwrap();
        assert_eq!(txt::plain_text(std::slice::from_ref(t)), "Nom\t\n\t12");

        // Word, en changeant le type d'une note déjà écrite : la mise en forme est gardée
        let id = s.create(None).id;
        s.update(id, "Lettre".into(), vec![para("Madame,", true)]).unwrap();
        let n = s.set_ext(id, Some("docx".into())).unwrap();
        assert!(n.blocks[0].runs[0].b);
        let p = s.save_to_desktop(id, "Lettre".into(), n.blocks.clone(), None).unwrap();
        assert!(read_file(Path::new(&p), false).unwrap().blocks[0].runs[0].b);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn corbeille() {
        let dir = tmp("corbeille");
        let mut s = Store::load(dir.join("data"));
        let file = dir.join("Liée.txt");
        fs::write(&file, "texte\r\n").unwrap();
        let a = s.open_file(&file).unwrap().id;
        let b = s.create(None).id;
        s.update(b, "Brouillon".into(), vec![para("idée", false)]).unwrap();
        s.set_pinned(b, true).unwrap();

        // supprimer : la note va dans la corbeille, son fichier dans la Corbeille de l'ordinateur
        assert!(s.trash(a).unwrap());
        assert!(!s.trash(b).unwrap());
        assert!(s.data.notes.is_empty());
        assert_eq!(s.data.trash.len(), 2);
        assert!(s.data.trash[0].deleted.is_some() && !s.data.trash[0].pinned);
        assert!(!file.exists());
        assert!(s.data.trash[1].file_trashed);

        // restaurer : la note revient avec son contenu et son fichier (remis à sa place)
        let n = s.restore(a).unwrap();
        assert_eq!(n.path.as_deref().map(PathBuf::from), Some(fs::canonicalize(&file).map(simplify_path).unwrap()));
        assert!(n.deleted.is_none() && !n.file_trashed);
        assert_eq!(fs::read_to_string(&file).unwrap(), "texte\r\n");
        let n = s.restore(b).unwrap();
        assert_eq!(txt::plain_text(&n.blocks), "idée");
        assert!(s.restore(b).is_err());

        // fichier recréé et rouvert entre-temps : la note restaurée n'y est plus liée (pas de doublon)
        s.trash(a).unwrap();
        fs::write(&file, "autre\r\n").unwrap();
        let again = s.open_file(&file).unwrap();
        assert_ne!(again.id, a);
        let n = s.restore(a).unwrap();
        assert!(n.path.is_none());
        assert_eq!(fs::read_to_string(&file).unwrap(), "autre\r\n");

        // vider la corbeille / supprimer définitivement
        s.trash(a).unwrap();
        s.trash(b).unwrap();
        s.delete(b);
        assert_eq!(s.data.trash.len(), 1);
        s.empty_trash();
        assert!(s.data.trash.is_empty());

        // après 30 jours, les notes de la corbeille disparaissent toutes seules
        let c = s.create(None).id;
        s.trash(c).unwrap();
        s.data.trash[0].deleted = Some(now_ms() - 31 * 86_400_000);
        let d = s.create(None).id;
        s.trash(d).unwrap();
        s.save().unwrap();
        let s2 = Store::load(dir.join("data"));
        assert_eq!(s2.data.trash.iter().map(|n| n.id).collect::<Vec<_>>(), vec![d]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn enregistrer_sous_un_nom_choisi() {
        let dir = tmp("enregistrer-sous");
        let mut s = Store::load(dir.join("data"));
        let id = s.create(None).id;
        // dossier et nom proposés
        s.update(id, "Courses".into(), vec![para("pain", false)]).unwrap();
        s.data.settings.save_dir = Some(dir.to_string_lossy().into_owned());
        let (d, name, ext) = s.save_suggestion(id, None).unwrap();
        assert_eq!((d, name.as_str(), ext.as_str()), (dir.clone(), "Courses.txt", "txt"));

        // nom tapé sans extension : « .txt » ajouté, le titre suit le nom choisi
        let p = s.save_to_desktop(id, "Courses".into(), vec![para("pain", false)], Some(dir.join("Liste"))).unwrap();
        assert!(p.ends_with("Liste.txt"));
        assert_eq!(fs::read_to_string(&p).unwrap(), "pain\r\n");
        assert_eq!(s.data.notes[0].title, "Liste");
        // la modification suivante garde le nom choisi
        s.update(id, "Liste".into(), vec![para("lait", false)]).unwrap();
        assert_eq!(fs::read_to_string(dir.join("Liste.txt")).unwrap(), "lait\r\n");

        // remplacer un fichier existant (confirmé dans la fenêtre) : l'ancien part à la corbeille
        let old = dir.join("Vieux.txt");
        fs::write(&old, "ancien").unwrap();
        let id2 = s.create(None).id;
        let p = s.save_to_desktop(id2, "Vieux".into(), vec![para("neuf", false)], Some(old.clone())).unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "neuf\r\n");
        // déjà lié à une autre note : refusé
        let id3 = s.create(None).id;
        assert!(s.save_to_desktop(id3, "x".into(), vec![para("x", false)], Some(dir.join("Liste.txt"))).is_err());
        // dossier introuvable : refusé
        assert!(s.save_to_desktop(id3, "x".into(), vec![para("x", false)], Some(dir.join("nulle part").join("x.txt"))).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn dupliquer() {
        let dir = tmp("copie");
        let mut s = Store::load(dir.join("data"));
        s.data.settings.save_dir = Some(dir.to_string_lossy().into_owned());
        let f = dir.join("Plan.md");
        fs::write(&f, "# Plan\n- a\n").unwrap();
        let n = s.open_file(&f).unwrap();
        let c = s.duplicate(n.id).unwrap();
        assert_eq!(c.title, "Plan (copie)");
        assert!(c.path.is_none() && c.md);
        assert_eq!(c.ext.as_deref(), Some("md"));
        assert_eq!(c.blocks, n.blocks);
        // la copie est rangée juste après l'originale, et « Enregistrer » crée un nouveau fichier
        assert_eq!(s.data.notes[1].id, c.id);
        let p = s.save_to_desktop(c.id, c.title.clone(), c.blocks.clone(), None).unwrap();
        assert!(p.ends_with("Plan (copie).md"));
        assert_eq!(fs::read_to_string(&f).unwrap(), "# Plan\n- a\n", "l'original n'est pas touché");

        // document Word : la copie garde sa propre copie de l'original
        let docx = dir.join("Lettre.docx");
        fs::write(&docx, office::write(Format::Docx, None, &[para("Madame,", true)]).unwrap()).unwrap();
        let n = s.open_file(&docx).unwrap();
        let c = s.duplicate(n.id).unwrap();
        assert_eq!(c.ext.as_deref(), Some("docx"));
        let orig = PathBuf::from(c.original.clone().unwrap());
        assert!(orig.exists() && orig.starts_with(dir.join("data").join("originaux").join(c.id.to_string())));
        let p = s.save_to_desktop(c.id, "Lettre 2".into(), c.blocks.clone(), None).unwrap();
        assert!(read_file(Path::new(&p), false).unwrap().blocks[0].runs[0].b);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn fichier_modifie_ailleurs() {
        let dir = tmp("conflit");
        let mut s = Store::load(dir.join("data"));
        let f = dir.join("Journal.txt");
        fs::write(&f, "début\r\n").unwrap();
        let n = s.open_file(&f).unwrap();
        assert!(s.reload_if_changed(n.id).unwrap().is_none());

        // modifié dans le Bloc-notes : rechargé
        std::thread::sleep(std::time::Duration::from_millis(30));
        fs::write(&f, "écrit ailleurs\r\n").unwrap();
        s.data.notes[0].synced = Some(1);
        let fresh = s.reload_if_changed(n.id).unwrap().unwrap();
        assert_eq!(txt::plain_text(&fresh.blocks), "écrit ailleurs");

        // modifié ailleurs pendant qu'on écrit ici : l'autre version est gardée de côté
        std::thread::sleep(std::time::Duration::from_millis(30));
        fs::write(&f, "autre version\r\n").unwrap();
        s.data.notes[0].synced = Some(1);
        s.update(n.id, "Journal".into(), vec![para("ma version", false)]).unwrap();
        let copy = s.conflict.take().unwrap();
        assert!(copy.contains("modifié ailleurs le"), "{copy}");
        assert_eq!(fs::read_to_string(&copy).unwrap(), "autre version\r\n");
        assert_eq!(fs::read_to_string(&f).unwrap(), "ma version\r\n");
        // écriture normale : pas de copie
        s.update(n.id, "Journal".into(), vec![para("suite", false)]).unwrap();
        assert!(s.conflict.is_none());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn copie_de_secours() {
        let dir = tmp("secours");
        let data = dir.join("data");
        let mut s = Store::load(data.clone());
        let id = s.create(None).id;
        s.update(id, "Précieuse".into(), vec![para("à garder", false)]).unwrap();
        s.data.window = Some(WindowState { x: 10, y: 20, width: 900, height: 700, maximized: false });
        s.save().unwrap();
        // au lancement suivant, une copie de secours est faite
        let s = Store::load(data.clone());
        assert!(!s.recovered);
        assert_eq!(s.data.window.unwrap().width, 900);
        assert!(data.join("data.bak").exists());
        // data.json abîmé (coupure de courant…) : les notes reviennent depuis la copie
        fs::write(data.join("data.json"), "{\"notes\": [{\"id\": 1, ").unwrap();
        let s = Store::load(data.clone());
        assert!(s.recovered);
        assert_eq!(s.data.notes[0].title, "Précieuse");
        assert!(fs::read_dir(&data).unwrap().flatten().any(|e| e.file_name().to_string_lossy().starts_with("data-abime-")));
        // data.json disparu : pareil
        fs::remove_file(data.join("data.json")).unwrap();
        let s = Store::load(data.clone());
        assert!(s.recovered && s.data.notes.len() == 1);
        // tout premier lancement : rien à récupérer
        let s = Store::load(dir.join("neuf"));
        assert!(!s.recovered && s.data.notes.is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }

    /// Dossier renommé alors qu'un fichier avait été modifié ailleurs : la version d'ailleurs est relue.
    #[test]
    fn fichier_renomme_apres_une_modification_ailleurs() {
        let dir = tmp("renomme");
        let mut s = Store::load(dir.join("data"));
        fs::create_dir_all(dir.join("Cours")).unwrap();
        let f = dir.join("Cours").join("Plan.md");
        fs::write(&f, "début\n").unwrap();
        let id = s.open_file(&f).unwrap().id;
        std::thread::sleep(std::time::Duration::from_millis(30));
        fs::write(&f, "écrit ailleurs\n").unwrap();
        fs::rename(dir.join("Cours"), dir.join("Leçons")).unwrap();
        s.moved(&dir.join("Cours"), &dir.join("Leçons"));
        assert_eq!(txt::plain_text(&s.refresh_from_disk(id).unwrap().blocks), "écrit ailleurs");

        // titre qui n'est pas un nom de fichier : gardé si le nom ne change pas
        s.update(id, "Plan : la suite ?".into(), vec![para("écrit ailleurs", false)]).unwrap();
        fs::rename(dir.join("Leçons"), dir.join("Cours")).unwrap();
        s.moved(&dir.join("Leçons"), &dir.join("Cours"));
        assert_eq!(s.data.notes[0].title, "Plan : la suite ?");

        // un .txt renommé en .py : son texte brut est relu, les marqueurs ne sont pas perdus
        let f = dir.join("Script.txt");
        fs::write(&f, "a **b**\r\n").unwrap();
        let id = s.open_file(&f).unwrap().id;
        let py = dir.join("Script.py");
        fs::rename(&f, &py).unwrap();
        s.moved(&f, &py);
        assert_eq!(txt::plain_text(&s.refresh_from_disk(id).unwrap().blocks), "a **b**");

        // document Office renommé dans l'arbre : l'enregistrement suivant garde le nouveau nom
        let (a, b) = (dir.join("Rapport.docx"), dir.join("Bilan.docx"));
        fs::write(&a, office::write(Format::Docx, None, &[para("texte", false)]).unwrap()).unwrap();
        let n = s.open_file(&a).unwrap();
        fs::rename(&a, &b).unwrap();
        s.moved(&a, &b);
        let title = s.data.notes.iter().find(|x| x.id == n.id).unwrap().title.clone();
        s.update(n.id, title, n.blocks).unwrap();
        assert!(b.exists() && !a.exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    /// data.json présent mais illisible (antivirus, disque…) : jamais écrasé sans copie.
    #[test]
    fn data_json_illisible() {
        let dir = tmp("illisible");
        // un dossier à la place du fichier : la lecture échoue, mais pas parce qu'il n'existe pas
        fs::create_dir_all(dir.join("data.json")).unwrap();
        fs::write(dir.join("data.json").join("temoin"), "notes").unwrap();
        fs::write(dir.join("data.bak"), "{}").unwrap();
        let s = Store::load(dir.clone());
        assert!(s.recovered);
        s.save().unwrap();
        let aside = fs::read_dir(&dir).unwrap().flatten().find(|e| e.file_name().to_string_lossy().starts_with("data-abime-")).expect("gardé de côté");
        assert!(aside.path().join("temoin").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    /// Le fichier est renommé d'après le titre, puis l'écriture échoue : la note suit son fichier.
    #[test]
    fn renomme_puis_ecriture_impossible() {
        let dir = tmp("ecriture");
        let mut s = Store::load(dir.join("data"));
        let f = dir.join("Avant.txt");
        fs::write(&f, "texte\r\n").unwrap();
        let id = s.open_file(&f).unwrap().id;
        let n = s.find_mut(id).unwrap();
        n.title = "Après".into();
        n.sealed = Some("pas du base64 !".into());
        assert!(write_note_file(n, &f).is_err());
        assert!(Path::new(n.path.as_deref().unwrap()).exists(), "{:?}", n.path);

        // premier « Enregistrer » impossible : la note reste une note Python
        let id = s.create(Some("py")).id;
        s.find_mut(id).unwrap().sealed = None;
        let blocked = dir.join("bloqué.py");
        #[cfg(unix)]
        {
            // lien vers un dossier absent : l'écriture échoue
            std::os::unix::fs::symlink(dir.join("absent").join("x.py"), &blocked).unwrap();
            assert!(s.save_to_desktop(id, "bloqué".into(), vec![para("print(1)", false)], Some(blocked)).is_err());
            assert_eq!(s.find_mut(id).unwrap().ext.as_deref(), Some("py"));
        }
        #[cfg(not(unix))]
        let _ = blocked;
        fs::remove_dir_all(&dir).unwrap();
    }

    /// Aucun morceau du texte secret dans les octets.
    fn no_secret(bytes: &[u8]) {
        for w in [&b"Mot de passe du coffre"[..], b"coffre", b"1234-ABCD"] {
            assert!(!bytes.windows(w.len()).any(|x| x == w), "texte en clair trouvé : {}", String::from_utf8_lossy(w));
        }
    }

    /// Fichiers d'un NAS : même adresse que le projet ouvert, par `\\nas` ou par un lecteur `Z:`.
    #[test]
    fn adresses_reseau() {
        let s = |p: &str| simplify_path(PathBuf::from(p)).to_string_lossy().into_owned();
        assert_eq!(s(r"\\?\C:\Notes\a.md"), r"C:\Notes\a.md");
        assert_eq!(s(r"\\?\UNC\nas\notes\a.md"), r"\\nas\notes\a.md");
        assert_eq!(s(r"\\nas\notes\a.md"), r"\\nas\notes\a.md");
        let k = |g: &str, r: &str| kept_path(Path::new(g), Path::new(r)).to_string_lossy().into_owned();
        assert_eq!(k(r"Z:\Notes\a.md", r"\\nas\notes\Notes\a.md"), r"Z:\Notes\a.md");
        assert_eq!(k(r"\\nas\notes\a.md", r"\\nas\notes\a.md"), r"\\nas\notes\a.md");
        assert_eq!(k(r"C:\PROGRA~1\a.md", r"C:\Program Files\a.md"), r"C:\Program Files\a.md");
        assert_eq!(k(r"Z:\Notes\..\a.md", r"\\nas\notes\a.md"), r"\\nas\notes\a.md");

        // notes d'une version d'avant : l'adresse est remise au propre au lancement
        let dir = tmp("reseau");
        let mut st = Store::load(dir.join("data"));
        let id = st.create(None).id;
        st.find_mut(id).unwrap().path = Some(r"\\?\UNC\nas\notes\a.md".into());
        st.save().unwrap();
        let st = Store::load(dir.join("data"));
        assert_eq!(st.data.notes[0].path.as_deref(), Some(r"\\nas\notes\a.md"));
        let _ = fs::remove_dir_all(&dir);
    }

    /// Clé retirée ou NAS éteint : la note garde son fichier, et l'écrit quand le disque revient.
    #[test]
    fn disque_debranche() {
        let dir = tmp("debranche");
        let (disk, away) = (dir.join("disque-essai"), dir.join("range"));
        fs::create_dir_all(disk.join("sous")).unwrap();
        let file = disk.join("sous").join("Courses.txt");
        fs::write(&file, "lait\r\n").unwrap();
        let mut s = Store::load(dir.join("data"));
        let id = s.open_file(&file).unwrap().id;
        let path = s.data.notes[0].path.clone();

        fs::rename(&disk, &away).unwrap();
        let (p, unlinked) = s.update(id, "Courses".into(), txt::from_txt("lait et pain")).unwrap();
        assert!(p == path && !unlinked && s.is_offline(id));
        let n = s.refresh_from_disk(id).unwrap();
        assert!(n.path == path && n.blocks[0].runs[0].text == "lait et pain");
        assert!(s.reload_if_changed(id).unwrap().is_none(), "rien à relire tant que le disque est absent");
        // verrouiller laisserait le texte en clair sur le disque absent
        assert!(s.seal(id, &chiffre::new_key("motdepasse", chiffre::COST_TEST).unwrap()).is_err());
        s.save().unwrap();

        // de retour après un redémarrage de Notes : le fichier est mis à jour
        fs::rename(&away, &disk).unwrap();
        let mut s = Store::load(dir.join("data"));
        assert!(s.reload_if_changed(id).unwrap().is_some());
        assert!(!s.is_offline(id));
        assert_eq!(fs::read_to_string(&file).unwrap().trim_end(), "lait et pain");
        assert!(s.conflict.is_none());

        // modifié des deux côtés : la version du disque est gardée de côté
        fs::rename(&disk, &away).unwrap();
        s.update(id, "Courses".into(), txt::from_txt("ma version")).unwrap();
        fs::rename(&away, &disk).unwrap();
        fs::write(&file, "autre version").unwrap();
        fs::File::options().write(true).open(&file).unwrap().set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(5)).unwrap();
        s.refresh_from_disk(id).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap().trim_end(), "ma version");
        let kept = s.conflict.take().expect("copie de l'autre version");
        assert_eq!(fs::read_to_string(kept).unwrap(), "autre version");

        // fichier vraiment supprimé, disque présent : la note n'y est plus liée
        fs::remove_file(&file).unwrap();
        let (p, unlinked) = s.update(id, "Courses".into(), txt::from_txt("seule")).unwrap();
        assert!(p.is_none() && unlinked && !s.is_offline(id));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn notes_verrouillees() {
        let dir = tmp("verrou");
        let data = dir.join("data");
        let mut s = Store::load(data.clone());
        let file = dir.join("Secrets.txt");
        fs::write(&file, "Mot de passe du coffre : 1234-ABCD\r\n").unwrap();
        let note = s.open_file(&file).unwrap();
        s.save().unwrap();
        // data.bak d'un lancement suivant : contient encore la note en clair
        let mut s = Store::load(data.clone());
        assert!(fs::read(data.join("data.bak")).unwrap().windows(6).any(|w| w == b"coffre"));

        // modifié dans une autre application juste avant : rien n'est perdu
        let key = chiffre::new_key("bon mot de passe", chiffre::COST_TEST).unwrap();
        let autre = dir.join("Autre.txt");
        fs::write(&autre, "avant\r\n").unwrap();
        let a = s.open_file(&autre).unwrap();
        fs::write(&autre, "ajout du Bloc-notes\r\n").unwrap();
        s.data.notes.iter_mut().find(|n| n.id == a.id).unwrap().synced = Some(1);
        s.seal(a.id, &key).unwrap();
        let (_, c) = chiffre::open("bon mot de passe", &s.sealed_bytes(a.id).unwrap()).unwrap();
        assert_eq!(txt::plain_text(&c.blocks), "ajout du Bloc-notes");
        s.data.notes.retain(|n| n.id != a.id);

        // verrouiller
        let (n, warning) = s.seal(note.id, &key).unwrap();
        assert!(warning.is_none());
        assert!(n.sealed.is_some() && n.blocks.is_empty() && !n.unlocked);
        assert!(!file.exists(), "le .txt en clair doit disparaître");
        let locked = dir.join("Secrets.notes-verrou");
        // même fichier (sous Windows, le dossier temporaire peut s'écrire en nom court « RUNNER~1 »)
        let got = PathBuf::from(n.path.as_deref().unwrap());
        assert_eq!(fs::canonicalize(&got).unwrap(), fs::canonicalize(&locked).unwrap());
        assert!(chiffre::is_sealed(&fs::read(&locked).unwrap()));
        no_secret(&fs::read(&locked).unwrap());
        s.save().unwrap();
        s.save_backup().unwrap();
        no_secret(&fs::read(data.join("data.json")).unwrap());
        no_secret(&fs::read(data.join("data.bak")).unwrap());
        assert!(s.seal(note.id, &key).is_err(), "déjà verrouillée");

        // fermée : ni modification, ni changement de format
        assert!(s.update(note.id, "Secrets".into(), vec![para("effacé", false)]).is_err());
        assert!(s.set_md(note.id, true).is_err());
        assert!(s.refresh_from_disk(note.id).unwrap().blocks.is_empty());

        // mauvais mot de passe refusé, bon accepté
        let bytes = s.sealed_bytes(note.id).unwrap();
        assert!(chiffre::open("mauvais", &bytes).is_err());
        let (k, content) = chiffre::open("bon mot de passe", &bytes).unwrap();
        let n = s.open_sealed(note.id, k, &content).unwrap();
        assert!(n.unlocked);
        assert_eq!(txt::plain_text(&n.blocks), "Mot de passe du coffre : 1234-ABCD");
        assert_eq!(txt::plain_text(&s.refresh_from_disk(note.id).unwrap().blocks), "Mot de passe du coffre : 1234-ABCD");

        // modifiée ouverte : rechiffrée à chaque enregistrement, renommée avec le titre
        let (p, _) = s.update(note.id, "Coffre".into(), vec![para("Mot de passe du coffre : 1234-ABCD (nouveau)", true)]).unwrap();
        let p = PathBuf::from(p.unwrap());
        assert_eq!(p.file_name().unwrap(), "Coffre.notes-verrou");
        no_secret(&fs::read(&p).unwrap());
        s.save().unwrap();
        no_secret(&fs::read(data.join("data.json")).unwrap());
        assert!(s.data.notes[0].blocks.is_empty());
        let copy = s.duplicate(note.id).unwrap();
        assert!(copy.sealed.is_some() && copy.unlocked, "la copie reste verrouillée, ouverte avec la même clé");

        // fichier .notes-verrou modifié à la main : refusé à l'ouverture
        let mut bad = fs::read(&p).unwrap();
        let last = bad.len() - 1;
        bad[last] ^= 1;
        assert!(chiffre::open("bon mot de passe", &bad).is_err());

        // reverrouillage après inactivité, puis à la demande
        s.data.settings.lock_minutes = 1;
        assert!(s.relock_idle(now_ms()).is_empty());
        let closed = s.relock_idle(now_ms() + 61_000);
        assert!(closed.contains(&note.id));
        assert!(!s.refresh_from_disk(note.id).unwrap().unlocked);
        assert!(s.update(note.id, "Coffre".into(), vec![]).is_err());

        // ouvrir un .notes-verrou depuis le disque : note fermée
        let mut s2 = Store::load(dir.join("autre"));
        let other = s2.open_file(&p).unwrap();
        assert!(other.sealed.is_some() && other.blocks.is_empty());

        // retirer le verrou : redevient un .txt lisible
        let (_, content) = chiffre::open("bon mot de passe", &s.sealed_bytes(note.id).unwrap()).unwrap();
        let n = s.unseal(note.id, content).unwrap();
        assert!(n.sealed.is_none());
        let back = PathBuf::from(n.path.unwrap());
        assert_eq!(back.file_name().unwrap(), "Coffre.txt");
        assert_eq!(fs::read_to_string(&back).unwrap(), "**Mot de passe du coffre : 1234-ABCD (nouveau)**\r\n");
        assert!(!p.exists());

        // documents Office : pas de verrou
        let office = s.create(Some("docx"));
        assert!(s.check_sealable(office.id).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rappel_garde_dans_data_json() {
        let dir = tmp("rappel");
        let mut s = Store::load(dir.clone());
        let n = s.create(None);
        let r = Reminder::new(1_800_000_000_000, Some("day".into())).unwrap();
        assert_eq!(s.set_reminder(n.id, Some(r.clone())).unwrap().remind, Some(r.clone()));
        s.save().unwrap();
        let s2 = Store::load(dir.clone());
        assert_eq!(s2.data.notes[0].remind, Some(r));
        fs::remove_dir_all(&dir).unwrap();
    }

    /// `get_note` ne réécrit `data.json` que si `link_state` a changé : tout ce que relit `refresh_from_disk` doit s'y voir.
    #[test]
    fn note_relue_seulement_si_le_fichier_change() {
        let dir = std::env::temp_dir().join(format!("notes-lien-{}-{}", std::process::id(), now_ms()));
        fs::create_dir_all(&dir).unwrap();
        let mut s = Store::load(dir.join("appli"));
        let id = s.create(None).id;
        let file = dir.join("a.txt");
        s.save_to_desktop(id, "a".into(), txt::from_txt("un"), Some(file.clone())).unwrap();
        let before = s.link_state(id);
        s.refresh_from_disk(id).unwrap();
        assert_eq!(s.link_state(id), before);
        // modifié ailleurs
        fs::write(&file, "deux").unwrap();
        fs::File::options().write(true).open(&file).unwrap().set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(5)).unwrap();
        assert_eq!(txt::to_txt(&s.refresh_from_disk(id).unwrap().blocks).trim(), "deux");
        let after = s.link_state(id);
        assert_ne!(after, before);
        // supprimé ailleurs
        fs::remove_file(&file).unwrap();
        s.refresh_from_disk(id).unwrap();
        assert_ne!(s.link_state(id), after);
        fs::remove_dir_all(&dir).unwrap();
    }
}
