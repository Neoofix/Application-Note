//! Importer des notes d'une autre application (Paramètres › Importer) : Notion, Evernote,
//! Google Keep, OneNote (documents Word ou pages web), et fichiers Markdown / HTML / texte.
//!
//! Déroulé : `import_pick` (choisir) → `import_scan` (aperçu, rien n'est écrit) → `import_run`
//! (nouveau projet dans Documents › Projets Notes, progression par l'évènement `import-progress`,
//! annulable : la copie partielle est retirée). Les fichiers d'origine sont seulement lus, sans
//! réseau. Les notes sont écrites en Markdown exactement comme Notes les enregistre (`finish`),
//! les images dans `images/`, les autres pièces jointes dans `fichiers/`.
//!
//! Chaque nom de note est unique dans tout le projet : un lien `[[Nom]]` vise toujours la bonne.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tauri_plugin_dialog::DialogExt;

use crate::txt::{Block, Kind, Run};
use crate::{images, md, project, store};

mod docs;
mod enex;
#[cfg(test)]
mod essais;
pub(crate) mod html;
mod keep;
mod markdown;
mod notion;
mod source;

use source::{Entry, Source};

pub const CANCELLED: &str = "Import annulé.";
/// Taille maximale d'une note lue (Markdown, HTML, JSON…).
const MAX_TEXT: u64 = 20 * 1024 * 1024;
/// Avertissements gardés (les suivants sont seulement comptés).
const MAX_WARNINGS: usize = 200;
const IMAGES: &str = "images";
const FILES: &str = "fichiers";

/// Demande d'arrêt de la lecture ou de l'import en cours.
static CANCEL: AtomicBool = AtomicBool::new(false);
static BUSY: AtomicBool = AtomicBool::new(false);
/// L'onglet Importer attend un fichier : ce qui est déposé dans la fenêtre lui est envoyé.
static DROP: AtomicBool = AtomicBool::new(false);

pub(crate) fn cancelled() -> bool {
    CANCEL.load(Ordering::Relaxed)
}
pub fn drop_mode() -> bool {
    DROP.load(Ordering::Relaxed)
}

struct Busy;
impl Busy {
    fn take() -> Result<Busy, String> {
        if BUSY.swap(true, Ordering::SeqCst) {
            return Err("Un import est déjà en cours.".into());
        }
        CANCEL.store(false, Ordering::SeqCst);
        Ok(Busy)
    }
}
impl Drop for Busy {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::SeqCst);
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum App {
    Notion,
    Evernote,
    Keep,
    Onenote,
    Fichiers,
}

#[derive(Serialize, Clone, Debug)]
pub struct Progress {
    /// « lecture » ou « import ».
    pub phase: &'static str,
    pub done: u64,
    pub total: u64,
    pub file: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Group {
    pub name: String,
    pub notes: usize,
}

/// Ce qui sera importé (rien n'est encore écrit).
#[derive(Serialize, Debug)]
pub struct Preview {
    pub kind: App,
    /// Nom proposé pour le projet.
    pub name: String,
    pub notes: usize,
    pub images: usize,
    pub files: usize,
    pub size: u64,
    /// Carnets, dossiers…
    pub groups: Vec<Group>,
    /// Ce qui ne sera pas repris, trouvé dans ces fichiers.
    pub lost: Vec<String>,
    /// Chemins refusés (sortent de l'archive, illisibles).
    pub refused: usize,
}

impl Preview {
    fn new(kind: App, name: &str) -> Preview {
        Preview { kind, name: name.into(), notes: 0, images: 0, files: 0, size: 0, groups: Vec::new(), lost: Vec::new(), refused: 0 }
    }
    fn group(&mut self, name: &str) {
        match self.groups.iter_mut().find(|g| g.name == name) {
            Some(g) => g.notes += 1,
            None => self.groups.push(Group { name: name.into(), notes: 1 }),
        }
    }
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub kind: App,
    pub path: String,
    pub name: String,
    pub notes: usize,
    pub images: usize,
    pub files: usize,
    pub warnings: Vec<String>,
    pub warning_count: usize,
}

/* ------------------------------ projet écrit ------------------------------ */

/// Pièce jointe rangée dans le projet (nom du fichier).
#[derive(Clone, Debug, PartialEq)]
enum Stored {
    Image(String),
    File(String),
}

/// Projet en cours d'écriture.
struct Out<'a> {
    root: PathBuf,
    /// Noms de notes déjà pris (minuscules) -> dernier numéro essayé.
    names: HashMap<String, u32>,
    media_names: HashSet<String>,
    media_next: HashMap<String, u32>,
    by_hash: HashMap<[u8; 16], Stored>,
    by_entry: HashMap<usize, Option<Stored>>,
    notes: usize,
    images: usize,
    files: usize,
    warnings: Vec<String>,
    warning_count: usize,
    progress: &'a mut dyn FnMut(Progress),
    last: Instant,
    phase: &'static str,
    done: u64,
    total: u64,
}

impl<'a> Out<'a> {
    fn new(root: PathBuf, progress: &'a mut dyn FnMut(Progress)) -> Out<'a> {
        Out {
            root,
            // dossiers des pièces jointes : pas de sous-pages dedans
            names: [IMAGES, FILES].iter().map(|n| (n.to_string(), 1)).collect(),
            media_names: HashSet::new(),
            media_next: HashMap::new(),
            by_hash: HashMap::new(),
            by_entry: HashMap::new(),
            notes: 0,
            images: 0,
            files: 0,
            warnings: Vec::new(),
            warning_count: 0,
            progress,
            last: Instant::now() - Duration::from_secs(1),
            phase: "import",
            done: 0,
            total: 0,
        }
    }

    fn warn(&mut self, text: impl Into<String>) {
        self.warning_count += 1;
        if self.warnings.len() < MAX_WARNINGS {
            self.warnings.push(text.into());
        }
    }

    /// Avance (et s'arrête si l'import est annulé).
    fn step(&mut self, done: u64, file: &str) -> Result<(), String> {
        if cancelled() {
            return Err(CANCELLED.into());
        }
        self.done = done;
        if self.last.elapsed() >= Duration::from_millis(80) || done == self.total {
            self.last = Instant::now();
            (self.progress)(Progress { phase: self.phase, done, total: self.total.max(done), file: file.into() });
        }
        Ok(())
    }

    /// Nom de fichier (sans extension) unique dans le projet pour une note de ce titre.
    fn name(&mut self, title: &str) -> String {
        let base = safe_stem(title);
        let key = base.to_lowercase();
        let n = self.names.get(&key).copied().unwrap_or(0);
        if n == 0 {
            self.names.insert(key, 1);
            return base;
        }
        let mut n = n;
        loop {
            n += 1;
            let cand = format!("{base} ({n})");
            let k = cand.to_lowercase();
            if !self.names.contains_key(&k) {
                self.names.insert(key, n);
                self.names.insert(k, 1);
                return cand;
            }
        }
    }

    /// Écrit la note `dir/stem.md` (`dir` relatif au projet, avec des `/`).
    fn note(&mut self, dir: &str, stem: &str, title: &str, blocks: Vec<Block>, created: Option<i64>, updated: Option<i64>) -> Result<(), String> {
        let mut blocks = blocks;
        // titre changé pour faire un nom de fichier (caractères interdits) : gardé en haut de la note
        let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
        if !title.is_empty() && title != safe_stem(&title) && heading_text(blocks.iter().find(|b| !b.runs.is_empty())).as_deref() != Some(&title) {
            blocks.splice(0..0, [heading(&title, 1), Block::default()]);
        }
        let text = finish(blocks);
        if text.len() as u64 > MAX_TEXT {
            self.warn(format!("« {stem} » dépasse 20 Mo : Notes ne pourra pas l'ouvrir."));
        }
        let folder = if dir.is_empty() { self.root.clone() } else { self.root.join(dir) };
        fs::create_dir_all(&folder).map_err(|e| project::io_msg(&format!("Impossible de créer « {dir} »"), &e))?;
        let path = folder.join(format!("{stem}.md"));
        fs::write(&path, text).map_err(|e| project::io_msg(&format!("Impossible d'écrire « {stem}.md »"), &e))?;
        set_times(&path, created, updated);
        self.notes += 1;
        Ok(())
    }

    /// Nom libre dans `images/` ou `fichiers/`.
    fn media_name(&mut self, stem: &str, ext: &str) -> String {
        let dot = if ext.is_empty() { String::new() } else { format!(".{ext}") };
        let base = format!("{stem}{dot}").to_lowercase();
        let mut n = self.media_next.get(&base).copied().unwrap_or(0);
        loop {
            n += 1;
            let name = if n == 1 { format!("{stem}{dot}") } else { format!("{stem}-{n}{dot}") };
            if self.media_names.insert(name.to_lowercase()) {
                self.media_next.insert(base, n);
                return name;
            }
        }
    }

    /// Range une pièce jointe : image affichable dans `images/`, le reste dans `fichiers/`.
    fn store(&mut self, name: &str, bytes: &[u8], mtime: Option<i64>) -> Result<Stored, String> {
        let hash = md5(bytes);
        if let Some(s) = self.by_hash.get(&hash) {
            return Ok(s.clone());
        }
        let kind = images::sniff(bytes).filter(|_| bytes.len() as u64 <= images::MAX_IMAGE);
        let (stored, path) = match kind {
            Some(ext) => {
                // pas de « _ » : il serait échappé dans un tableau
                let file = self.media_name(&images::clean_stem(name).replace('_', "-"), ext);
                self.images += 1;
                (Stored::Image(file.clone()), self.root.join(IMAGES).join(file))
            }
            None => {
                let file = self.file_name(name);
                self.files += 1;
                (Stored::File(file.clone()), self.root.join(FILES).join(file))
            }
        };
        write_file(&path, |f| std::io::Write::write_all(f, bytes))?;
        set_times(&path, None, mtime);
        self.by_hash.insert(hash, stored.clone());
        Ok(stored)
    }

    fn file_name(&mut self, name: &str) -> String {
        let ext = source::ext_of(name);
        let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(12).collect();
        let raw = name.rsplit_once('.').map(|(s, _)| s).filter(|_| !ext.is_empty()).unwrap_or(name);
        let stem = safe_stem(raw);
        // « [[liste.txt]] » vise aussi une note « liste » : nom de note réservé
        let stem = if matches!(ext.as_str(), "txt" | "md" | "markdown") { self.name(&stem) } else { stem };
        self.media_name(&stem, &ext)
    }

    /// Range un fichier de la source (une seule fois, même cité par plusieurs notes).
    fn store_entry(&mut self, src: &mut Source, i: usize) -> Result<Option<Stored>, String> {
        if let Some(s) = self.by_entry.get(&i) {
            return Ok(s.clone());
        }
        let (name, size, mtime) = (src.entries[i].name().to_string(), src.entries[i].size, src.entries[i].mtime);
        let done = if size <= images::MAX_IMAGE {
            src.read(i, images::MAX_IMAGE).and_then(|b| self.store(&name, &b, mtime))
        } else {
            // gros fichier (vidéo…) : copié au fil de l'eau
            let file = self.file_name(&name);
            let path = self.root.join(FILES).join(&file);
            self.files += 1;
            src.with_reader(i, |r| write_file(&path, |f| source::copy_some(r, f).map(|_| ()))).and_then(|r| r).map(|_| {
                set_times(&path, None, mtime);
                Stored::File(file)
            })
        };
        let done = match done {
            Ok(s) => Some(s),
            Err(_) if cancelled() => return Err(CANCELLED.into()),
            Err(e) => {
                self.warn(e);
                None
            }
        };
        self.by_entry.insert(i, done.clone());
        Ok(done)
    }
}

fn write_file(path: &Path, f: impl FnOnce(&mut fs::File) -> std::io::Result<()>) -> Result<(), String> {
    let what = || format!("Impossible d'enregistrer « {} »", path.file_name().unwrap_or_default().to_string_lossy());
    if let Some(d) = path.parent() {
        fs::create_dir_all(d).map_err(|e| project::io_msg(&what(), &e))?;
    }
    let mut file = fs::File::create(path).map_err(|e| project::io_msg(&what(), &e))?;
    f(&mut file).map_err(|e| if cancelled() { CANCELLED.to_string() } else { project::io_msg(&what(), &e) })
}

/// Dates d'origine (ms depuis 1970) remises sur le fichier ; date de création : Windows et macOS.
fn set_times(path: &Path, created: Option<i64>, updated: Option<i64>) {
    let at = |ms: Option<i64>| ms.filter(|&m| m > 0).map(|m| UNIX_EPOCH + Duration::from_millis(m as u64));
    let (created, updated) = (at(created), at(updated.or(created)));
    let mut t = fs::FileTimes::new();
    if let Some(u) = updated {
        t = t.set_modified(u);
    }
    if let Some(c) = created {
        #[cfg(windows)]
        {
            use std::os::windows::fs::FileTimesExt;
            t = t.set_created(c);
        }
        #[cfg(target_os = "macos")]
        {
            use std::os::macos::fs::FileTimesExt;
            t = t.set_created(c);
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        let _ = c;
    }
    if created.is_some() || updated.is_some() {
        let _ = fs::File::options().write(true).open(path).and_then(|f| f.set_times(t));
    }
}

/// Nom de fichier sûr partout, qui peut aussi servir de cible à un lien `[[…]]`
/// (sans `# ^ [ ] |`, que les liens internes utilisent). 80 caractères au plus.
fn safe_stem(title: &str) -> String {
    let t: String = title
        .chars()
        .filter(|c| !matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}'))
        .map(|c| if matches!(c, '#' | '^' | '[' | ']' | '|') { ' ' } else { c })
        .collect();
    let mut s = store::file_stem_for(t.trim().trim_start_matches('.'));
    if s.chars().count() > 80 {
        s = s.chars().take(80).collect::<String>().trim_end_matches([' ', '.']).to_string();
    }
    // noms réservés de Windows, « note.md » (lu comme « note » dans un lien), node_modules…
    let ext = source::ext_of(&s);
    if project::check_name(&s).is_err() || project::is_ignored_dir(&s) || matches!(ext.as_str(), "md" | "markdown" | "txt") {
        s.push('_');
    }
    s
}

/* ------------------------------- blocs ------------------------------- */

fn heading(t: &str, level: usize) -> Block {
    Block { runs: vec![Run { text: t.into(), b: true, size: Some(md::HEADINGS[level - 1]), ..Default::default() }], ..Default::default() }
}

fn is_blank(b: &Block) -> bool {
    b.kind == Kind::P && b.src.is_none() && b.runs.iter().all(|r| r.text.trim().is_empty())
}

/// Texte d'un titre `#` (premier bloc d'une note).
fn heading_text(b: Option<&Block>) -> Option<String> {
    let b = b?;
    let is = b.kind == Kind::P && b.src.is_none() && b.runs.first()?.size == Some(md::HEADINGS[0]);
    is.then(|| b.runs.iter().map(|r| r.text.as_str()).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" "))
}

fn para(t: &str) -> Block {
    Block { runs: if t.is_empty() { Vec::new() } else { vec![html::text_run(t)] }, ..Default::default() }
}

/// `#tag` lisible par Notes et Obsidian : ni espace ni ponctuation, pas seulement des chiffres.
fn tag(name: &str) -> Option<String> {
    let mut t = String::new();
    for c in name.trim().trim_start_matches('#').chars() {
        if c.is_alphanumeric() || matches!(c, '_' | '/' | '-') {
            t.push(c);
        } else if !t.ends_with('-') {
            t.push('-');
        }
    }
    let t = t.trim_matches('-').to_string();
    if t.is_empty() {
        return None;
    }
    Some(if t.chars().all(|c| c.is_numeric()) { format!("#_{t}") } else { format!("#{t}") })
}

/// Ajoute une ligne de `#tags` au début de la note.
fn with_tags(blocks: &mut Vec<Block>, tags: &[String]) {
    let mut seen = HashSet::new();
    let list: Vec<String> = tags.iter().filter_map(|t| tag(t)).filter(|t| seen.insert(t.to_lowercase())).collect();
    if !list.is_empty() {
        let lead = blocks.iter().take_while(|b| is_blank(b)).count();
        blocks.drain(..lead);
        blocks.splice(0..0, [para(&list.join(" ")), Block::default()]);
    }
}

/// Texte du fichier `.md`, tel que Notes l'enregistrerait après l'avoir ouvert.
fn finish(mut blocks: Vec<Block>) -> String {
    while blocks.last().is_some_and(is_blank) {
        blocks.pop();
    }
    // un trait sur la première ligne serait lu comme le début d'un en-tête YAML
    let lead = blocks.iter().take_while(|b| is_blank(b) || b.src.as_deref() == Some("md:hr")).count();
    blocks.drain(..lead);
    for b in blocks.iter_mut().filter(|b| is_blank(b)) {
        b.runs.clear();
    }
    md::clean(&mut blocks);
    let mut text = md::to_md(&blocks);
    for _ in 0..3 {
        let again = md::to_md(&md::from_md(&text));
        if again == text {
            break;
        }
        text = again;
    }
    text
}

/* ------------------------- notes venues du téléphone ------------------------- */

/// Note lue dans des fichiers reçus (telephone.rs).
pub struct ReadNote {
    /// Nom du fichier, ou titre écrit en haut de la note.
    pub title: String,
    pub blocks: Vec<Block>,
    /// Images de la note : chemin écrit dans les blocs, contenu.
    pub images: Vec<(String, Vec<u8>)>,
}

/// Dossier de travail, effacé quoi qu'il arrive.
struct Scratch(PathBuf);
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Lit des notes (Markdown, page web, Word, RTF, texte, .csv, ou .zip avec leurs images) sans rien garder
/// sur le disque : `work` est créé puis effacé.
pub fn read_files(work: &Path, files: &[(String, Vec<u8>)]) -> Result<Vec<ReadNote>, String> {
    const MAX_NOTES: usize = 50;
    const MAX_IMAGES: usize = 80 * 1024 * 1024;
    let _busy = Busy::take()?;
    let scratch = Scratch(work.to_path_buf());
    let from = scratch.0.join("recu");
    fs::create_dir_all(&from).map_err(|e| project::io_msg("Impossible de lire cette note", &e))?;
    let mut paths = Vec::new();
    for (name, bytes) in files {
        let name = name.replace('\\', "/");
        let name = name.rsplit('/').next().unwrap_or("");
        let ext: String = source::ext_of(name).chars().filter(char::is_ascii_alphanumeric).take(12).collect();
        let stem = safe_stem(name.rsplit_once('.').map_or(name, |(s, _)| s));
        let path = from.join(if ext.is_empty() { stem } else { format!("{stem}.{ext}") });
        fs::write(&path, bytes).map_err(|e| project::io_msg("Impossible de lire cette note", &e))?;
        paths.push(path);
    }
    let mut src = Source::open(&paths)?;
    let root = scratch.0.join("lu");
    let mut quiet = |_: Progress| {};
    let mut out = Out::new(root.clone(), &mut quiet);
    docs::run(&mut src, &mut out)?;
    if out.notes == 0 {
        return Err(out.warnings.into_iter().next().unwrap_or_else(|| "Aucune note dans ce fichier. Notes lit le Markdown, le texte, Word (.docx), le RTF et les pages web.".into()));
    }
    if out.notes > MAX_NOTES {
        return Err(format!("Il y a {} notes dans ce fichier : enregistre-le sur l'ordinateur, puis passe par Paramètres › Importer.", out.notes));
    }
    drop(src); // archives refermées avant d'effacer le dossier
    let attached: HashSet<String> = fs::read_dir(root.join(FILES)).map(|d| d.flatten().map(|e| format!("wiki:{}", e.file_name().to_string_lossy())).collect()).unwrap_or_default();
    let mut list = Vec::new();
    md_files(&root, &mut list);
    list.sort();
    let mut total = 0;
    let mut notes = Vec::new();
    for path in list {
        let text = fs::read_to_string(&path).map_err(|e| project::io_msg("Impossible de lire cette note", &e))?;
        let mut blocks = md::from_md(&text);
        let mut title = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
        // titre déjà écrit en haut de la note : une seule fois
        let first = blocks.iter().position(|b| !is_blank(b)).unwrap_or(0);
        if let Some(h) = heading_text(blocks.get(first)).filter(|h| !h.is_empty() && safe_stem(h).to_lowercase() == title.to_lowercase()) {
            title = h;
            blocks.drain(..=first);
            let lead = blocks.iter().take_while(|b| is_blank(b)).count();
            blocks.drain(..lead);
        }
        let mut found: Vec<(String, Vec<u8>)> = Vec::new();
        for b in blocks.iter_mut() {
            // pièce jointe qui n'est pas une image : son nom reste, sans lien vers un fichier absent
            for r in b.runs.iter_mut().chain(b.rows.iter_mut().flatten().flatten()) {
                if r.link.as_ref().is_some_and(|l| attached.contains(l)) {
                    r.link = None;
                }
            }
            let Some(img) = b.img.clone().filter(|p| !p.contains("://")) else { continue };
            let name = img.rsplit('/').next().unwrap_or(&img).to_string();
            let key = format!("{IMAGES}/{name}");
            if !found.iter().any(|(k, _)| *k == key) {
                let Ok(bytes) = fs::read(root.join(IMAGES).join(&name)) else { continue };
                total += bytes.len();
                if total > MAX_IMAGES {
                    return Err("Les images de cette note sont trop lourdes.".into());
                }
                found.push((key.clone(), bytes));
            }
            b.img = Some(key);
        }
        notes.push(ReadNote { title, blocks, images: found });
    }
    Ok(notes)
}
fn md_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() {
            md_files(&p, out);
        } else if p.extension().is_some_and(|x| x == "md") && !p.components().any(|c| c.as_os_str() == FILES) {
            out.push(p);
        }
    }
}

/* ------------------------------- outils ------------------------------- */

/// Date civile -> jours depuis le 1er janvier 1970.
pub(crate) fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

/// MD5 : Evernote désigne les pièces jointes d'une note par cette empreinte (rien à voir avec la sécurité).
pub(crate) fn md5(data: &[u8]) -> [u8; 16] {
    const S: [u32; 16] = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    let k: Vec<u32> = (0..64).map(|i| ((i as f64 + 1.0).sin().abs() * 4_294_967_296.0) as u32).collect();
    let mut h = [0x6745_2301u32, 0xefcd_ab89, 0x98ba_dcfe, 0x1032_5476];
    let mut tail = data[data.len() / 64 * 64..].to_vec();
    tail.push(0x80);
    while tail.len() % 64 != 56 {
        tail.push(0);
    }
    tail.extend((data.len() as u64).wrapping_mul(8).to_le_bytes());
    for chunk in data.chunks_exact(64).chain(tail.chunks_exact(64)) {
        let w: Vec<u32> = chunk.chunks_exact(4).map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
        let [mut a, mut b, mut c, mut d] = h;
        for i in 0..64 {
            let (f, g) = match i / 16 {
                0 => ((b & c) | (!b & d), i),
                1 => ((d & b) | (!d & c), (5 * i + 1) % 16),
                2 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | !d), (7 * i) % 16),
            };
            let x = a.wrapping_add(f).wrapping_add(k[i]).wrapping_add(w[g]);
            a = d;
            d = c;
            c = b;
            b = b.wrapping_add(x.rotate_left(S[i / 16 * 4 + i % 4]));
        }
        for (v, x) in h.iter_mut().zip([a, b, c, d]) {
            *v = v.wrapping_add(x);
        }
    }
    let mut out = [0; 16];
    for (o, v) in out.chunks_exact_mut(4).zip(h) {
        o.copy_from_slice(&v.to_le_bytes());
    }
    out
}

/* ------------------------------- déroulé ------------------------------- */

#[derive(Default, Debug)]
struct Counts {
    enex: usize,
    keep: usize,
    /// Fichiers nommés à la façon de Notion (identifiant de 32 caractères).
    notion: usize,
    docs: usize,
    html: usize,
    csv: usize,
    text: usize,
    one: usize,
}

fn count(src: &mut Source) -> Counts {
    let mut c = Counts::default();
    let mut json = Vec::new();
    for (i, e) in src.entries.iter().enumerate() {
        let ext = e.ext();
        match ext.as_str() {
            "enex" => c.enex += 1,
            "json" => json.push(i),
            "docx" | "docm" | "doc" | "rtf" => c.docs += 1,
            "html" | "htm" => c.html += 1,
            "csv" => c.csv += 1,
            "md" | "markdown" | "txt" => c.text += 1,
            "one" | "onepkg" | "onetoc2" => c.one += 1,
            _ => {}
        }
        if matches!(ext.as_str(), "md" | "html" | "csv") && notion::split_id(e.name()).1.is_some() {
            c.notion += 1;
        }
    }
    // Takeout contient d'autres .json : on regarde dans les fichiers de Keep, sinon dans les premiers
    json.sort_by_key(|&i| !keep::in_keep(&src.entries[i]));
    c.keep = json.into_iter().take(30).filter(|&i| keep::looks_like(&src.head(i, 200_000))).count();
    c
}

/// Application d'où viennent les fichiers : celle de la carte choisie si c'est possible, sinon la bonne.
fn choose(wanted: App, c: &Counts) -> Result<App, String> {
    let pages = c.text + c.html + c.csv;
    let ok = match wanted {
        App::Notion => pages > 0 && c.keep == 0 && c.enex == 0,
        App::Evernote => c.enex > 0,
        App::Keep => c.keep > 0,
        App::Onenote => (c.docs > 0 || c.html > 0) && c.notion == 0 && c.keep == 0,
        App::Fichiers => c.docs + pages > 0 && c.notion == 0 && c.keep == 0 && c.enex == 0,
    };
    if ok {
        return Ok(wanted);
    }
    Ok(match () {
        _ if c.enex > 0 => App::Evernote,
        _ if c.keep > 0 => App::Keep,
        _ if c.notion > 0 => App::Notion,
        _ if c.docs > 0 && pages == 0 => App::Onenote,
        _ if c.docs + pages > 0 => App::Fichiers,
        _ if c.one > 0 => return Err("Notes ne sait pas lire les fichiers .one / .onepkg de OneNote : exporte tes pages en Word (.docx), puis choisis ces documents.".into()),
        _ => return Err("Rien à importer ici : aucun fichier de notes reconnu (Notion, Evernote .enex, Google Keep, Word, Markdown, HTML ou texte).".into()),
    })
}

fn open_source(paths: &[PathBuf]) -> Result<Source, String> {
    if paths.is_empty() {
        return Err("Aucun fichier choisi.".into());
    }
    let src = Source::open(paths)?;
    if src.obsidian {
        return Err("C'est un coffre Obsidian : utilise la partie « Obsidian » de cet onglet pour l'ouvrir ou le copier tel quel.".into());
    }
    Ok(src)
}

fn scan(wanted: App, paths: &[PathBuf], progress: &mut dyn FnMut(Progress)) -> Result<Preview, String> {
    let _busy = Busy::take()?;
    let mut src = open_source(paths)?;
    let kind = choose(wanted, &count(&mut src))?;
    let mut p = match kind {
        App::Notion => notion::scan(&mut src)?,
        App::Evernote => enex::scan(&mut src, progress)?,
        App::Keep => keep::scan(&mut src)?,
        App::Onenote | App::Fichiers => docs::scan(&mut src, kind, paths)?,
    };
    if p.notes == 0 {
        return Err("Aucune note trouvée dans ces fichiers.".into());
    }
    p.size = src.entries.iter().map(|e| e.size).sum();
    p.refused = src.refused.len();
    Ok(p)
}

/// Importe dans un nouveau dossier de `parent` (par défaut Documents › Projets Notes).
fn run(wanted: App, paths: &[PathBuf], name: &str, parent: Option<&Path>, progress: &mut dyn FnMut(Progress)) -> Result<Report, String> {
    let _busy = Busy::take()?;
    let mut src = open_source(paths)?;
    let kind = choose(wanted, &count(&mut src))?;
    let dest = project::new_project_dir(parent, if name.trim().is_empty() { "Import" } else { name })?;
    let mut out = Out::new(dest.clone(), progress);
    for r in std::mem::take(&mut src.refused) {
        out.warn(format!("Fichier ignoré (chemin refusé ou illisible) : {r}"));
    }
    let done = match kind {
        App::Notion => notion::run(&mut src, &mut out),
        App::Evernote => enex::run(&mut src, &mut out),
        App::Keep => keep::run(&mut src, &mut out),
        App::Onenote | App::Fichiers => docs::run(&mut src, &mut out),
    }
    .and_then(|_| if out.notes == 0 { Err("Aucune note n'a pu être importée.".into()) } else { Ok(()) });
    let (notes, images, files, warnings, warning_count) = (out.notes, out.images, out.files, out.warnings, out.warning_count);
    if let Err(e) = done {
        // dossier que l'on vient de créer : un import partiel n'a pas de valeur
        let _ = fs::remove_dir_all(&dest);
        return Err(e);
    }
    Ok(Report {
        kind,
        name: dest.file_name().unwrap_or_default().to_string_lossy().into_owned(),
        path: dest.to_string_lossy().into_owned(),
        notes,
        images,
        files,
        warnings,
        warning_count,
    })
}

/* ------------------------------ commandes ------------------------------ */

/// Fenêtre « Ouvrir » : fichiers (plusieurs à la fois) ou dossier à importer.
#[tauri::command]
pub async fn import_pick(app: AppHandle, kind: App, folder: bool) -> Vec<String> {
    let (title, exts): (&str, &[&str]) = match kind {
        App::Notion => ("Choisis l'export de Notion (.zip)", &["zip", "md", "html", "csv"]),
        App::Evernote => ("Choisis un ou plusieurs carnets Evernote (.enex)", &["enex", "zip"]),
        App::Keep => ("Choisis l'archive de Google Takeout (.zip)", &["zip", "json"]),
        App::Onenote => ("Choisis les documents exportés de OneNote", &["docx", "docm", "doc", "rtf", "html", "htm", "zip"]),
        App::Fichiers => ("Choisis les fichiers à importer", &["md", "markdown", "html", "htm", "txt", "docx", "docm", "doc", "rtf", "csv", "zip"]),
    };
    let d = app.dialog().file().set_title(title);
    let picked = if folder { d.blocking_pick_folders() } else { d.add_filter("Notes à importer", exts).add_filter("Tous les fichiers", &["*"]).blocking_pick_files() };
    picked.unwrap_or_default().into_iter().filter_map(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect()
}

#[tauri::command]
pub async fn import_scan(app: AppHandle, kind: App, paths: Vec<String>) -> Result<Preview, String> {
    let paths: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    tauri::async_runtime::spawn_blocking(move || {
        scan(kind, &paths, &mut |p| {
            let _ = app.emit("import-progress", p);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn import_run(app: AppHandle, kind: App, paths: Vec<String>, name: String) -> Result<Report, String> {
    let paths: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    tauri::async_runtime::spawn_blocking(move || {
        run(kind, &paths, &name, None, &mut |p| {
            let _ = app.emit("import-progress", p);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn import_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

/// L'onglet Importer est affiché : les fichiers déposés lui sont envoyés (`import-dropped`).
#[tauri::command]
pub fn import_drop_mode(on: bool) {
    DROP.store(on, Ordering::Relaxed);
}

/// Pièce jointe citée par `[[rapport.pdf]]` dans le projet (l'interface l'ouvre avec son application).
#[tauri::command]
pub fn import_find_file(root: String, name: String) -> Option<String> {
    let root = PathBuf::from(root);
    let path = project::find_note(&root, &name)?;
    let same = path.file_name()?.to_string_lossy().to_lowercase() == name.to_lowercase();
    same.then(|| path.to_string_lossy().into_owned())
}
