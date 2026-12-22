//! Fichiers à importer, vus comme une seule arborescence : fichiers choisis, dossier, archive
//! .zip (même si elle contient d'autres .zip, comme les gros exports de Notion).
//!
//! Rien n'est décompressé d'après les noms de l'archive : chaque fichier est lu par son numéro,
//! et l'appelant choisit lui-même le nom écrit. Les chemins qui sortent de l'archive, les liens
//! symboliques et les « bombes » (quelques Ko qui en donnent des milliards) sont refusés.

use std::collections::HashMap;
use std::fs;
use std::io::{self, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use super::{cancelled, days_from_civil};

type Zip = zip::ZipArchive<BufReader<fs::File>>;

const MAX_ENTRIES: usize = 300_000;
/// Au-delà de cette taille, une archive qui se décompresse plus de `MAX_RATIO` fois est refusée.
const BOMB_FROM: u128 = if cfg!(test) { 8 } else { 512 } * 1024 * 1024;
const MAX_RATIO: u128 = 150;

enum Loc {
    Disk(PathBuf),
    Zip(usize, usize),
}

pub struct Entry {
    /// Chemin relatif, avec des `/`.
    pub path: String,
    pub size: u64,
    /// Date de modification (ms depuis 1970).
    pub mtime: Option<i64>,
    loc: Loc,
}

impl Entry {
    pub fn name(&self) -> &str {
        self.path.rsplit('/').next().unwrap_or(&self.path)
    }
    pub fn dir(&self) -> &str {
        self.path.rsplit_once('/').map(|(d, _)| d).unwrap_or("")
    }
    pub fn ext(&self) -> String {
        ext_of(self.name())
    }
}

pub fn ext_of(name: &str) -> String {
    match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() && !e.contains('/') => e.to_ascii_lowercase(),
        _ => String::new(),
    }
}

/// Dossier temporaire supprimé quand on n'en a plus besoin.
struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[derive(Default)]
pub struct Source {
    pub entries: Vec<Entry>,
    /// Chemins refusés (sortent de l'archive, liens symboliques, protégés par mot de passe…).
    pub refused: Vec<String>,
    /// Le dossier choisi est un coffre Obsidian.
    pub obsidian: bool,
    index: HashMap<String, usize>,
    // les archives (fichiers ouverts) sont fermées avant que le dossier temporaire soit supprimé
    zips: Vec<Zip>,
    temp: Option<Temp>,
}

/// Chemin relatif sûr : pas de `..`, de chemin absolu ni de lettre de lecteur.
pub fn safe_path(raw: &str) -> Option<String> {
    let p = raw.replace('\\', "/");
    if p.starts_with('/') || p.contains('\0') || p.as_bytes().get(1) == Some(&b':') {
        return None;
    }
    let mut out: Vec<&str> = Vec::new();
    for part in p.split('/') {
        match part {
            "" | "." => {}
            ".." => return None,
            _ => out.push(part),
        }
    }
    (!out.is_empty()).then(|| out.join("/"))
}

fn is_junk(path: &str) -> bool {
    path.split('/').any(|p| p == "__MACOSX" || p.starts_with('.')) || matches!(path.rsplit('/').next(), Some("Thumbs.db" | "desktop.ini"))
}

/// Archive dans l'archive : morceau d'un gros export (« …-Part-1.zip »), pas une pièce jointe.
fn is_part(path: &str) -> bool {
    let l = path.to_lowercase();
    l.ends_with(".zip") && !l.contains('/') && (l.contains("part-") || l.starts_with("export-") || l.starts_with("takeout-"))
}

impl Source {
    pub fn open(paths: &[PathBuf]) -> Result<Source, String> {
        let mut s = Source::default();
        let single = paths.len() == 1;
        for p in paths {
            let meta = fs::metadata(p).map_err(|e| crate::project::io_msg(&format!("Impossible de lire « {} »", p.display()), &e))?;
            let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if meta.is_dir() {
                s.obsidian |= p.join(".obsidian").is_dir();
                s.add_dir(p, if single { String::new() } else { format!("{name}/") }, 0)?;
            } else if ext_of(&name) == "zip" {
                s.add_zip(p, 0).map_err(|e| format!("« {name} » : {e}"))?;
            } else {
                s.push(name, meta.len(), mtime_of(&meta), Loc::Disk(p.clone()));
            }
        }
        Ok(s)
    }

    fn push(&mut self, path: String, size: u64, mtime: Option<i64>, loc: Loc) {
        let key = path.to_lowercase();
        // même fichier dans deux morceaux d'un export : une seule fois
        if let (Some(&i), Loc::Zip(..)) = (self.index.get(&key), &loc) {
            if self.entries[i].size == size && self.entries[i].path == path {
                return;
            }
        }
        self.index.insert(key, self.entries.len());
        self.entries.push(Entry { path, size, mtime, loc });
    }

    fn add_dir(&mut self, dir: &Path, prefix: String, depth: usize) -> Result<(), String> {
        if depth > 40 {
            return Ok(());
        }
        let mut list: Vec<_> = match fs::read_dir(dir) {
            Ok(rd) => rd.filter_map(Result::ok).collect(),
            Err(e) if depth == 0 => return Err(crate::project::io_msg(&format!("Impossible de lire « {} »", dir.display()), &e)),
            Err(_) => {
                self.refused.push(prefix);
                return Ok(());
            }
        };
        list.sort_by_key(|e| e.file_name());
        for e in list {
            if cancelled() {
                return Err(super::CANCELLED.into());
            }
            let Ok(ft) = e.file_type() else { continue };
            let name = e.file_name().to_string_lossy().into_owned();
            if is_junk(&name) {
                continue;
            }
            let path = format!("{prefix}{name}");
            if ft.is_dir() {
                self.add_dir(&e.path(), path + "/", depth + 1)?;
            } else if ft.is_file() {
                if depth == 0 && is_part(&path) {
                    self.add_zip(&e.path(), 0).map_err(|m| format!("« {name} » : {m}"))?;
                    continue;
                }
                let Ok(meta) = e.metadata() else { continue };
                self.push(path, meta.len(), mtime_of(&meta), Loc::Disk(e.path()));
            }
            if self.entries.len() > MAX_ENTRIES {
                return Err("Il y a trop de fichiers dans ce dossier (300 000 au plus) : choisis un dossier plus précis.".into());
            }
        }
        Ok(())
    }

    fn add_zip(&mut self, file: &Path, depth: usize) -> Result<(), String> {
        let f = fs::File::open(file).map_err(|e| crate::project::io_msg("Archive illisible", &e))?;
        let packed = f.metadata().map(|m| m.len()).unwrap_or(0) as u128;
        let mut zip = zip::ZipArchive::new(BufReader::new(f)).map_err(|_| "archive abîmée ou téléchargée en partie : télécharge-la de nouveau.".to_string())?;
        if zip.len() + self.entries.len() > MAX_ENTRIES {
            return Err("archive refusée : trop de fichiers (300 000 au plus).".into());
        }
        let id = self.zips.len();
        let mut total = 0u128;
        let mut parts = Vec::new();
        let mut found = Vec::new();
        for i in 0..zip.len() {
            if cancelled() {
                return Err(super::CANCELLED.into());
            }
            let Ok(e) = zip.by_index_data(i) else { continue };
            // noms en UTF-8, même quand l'archive oublie de le dire
            let raw = match std::str::from_utf8(e.name_raw()) {
                Ok(n) => n.to_string(),
                Err(_) => e.name().map(|n| n.into_owned()).unwrap_or_default(),
            };
            // dossiers (avec des « \\ » dans les archives faites par certains outils de Windows)
            if e.is_dir() || raw.ends_with('\\') {
                continue;
            }
            let Some(path) = safe_path(&raw).filter(|_| !e.is_symlink()) else {
                self.refused.push(raw);
                continue;
            };
            if is_junk(&path) {
                continue;
            }
            if e.encrypted() {
                return Err("archive protégée par un mot de passe : enlève le mot de passe puis réessaie.".into());
            }
            total += e.size() as u128;
            if total > BOMB_FROM && total > packed.saturating_mul(MAX_RATIO) {
                return Err("archive refusée : son contenu décompressé est anormalement gros (« bombe zip »).".into());
            }
            if depth < 2 && is_part(&path) {
                parts.push((i, e.size()));
                continue;
            }
            found.push((path, e.size(), e.last_modified().map(zip_time), i));
        }
        for (path, size, mtime, i) in found {
            self.push(path, size, mtime, Loc::Zip(id, i));
        }
        // archives dans l'archive : décompressées dans un dossier temporaire (il faut pouvoir s'y déplacer)
        let mut extracted = Vec::new();
        for (i, size) in parts {
            let dir = match &self.temp {
                Some(t) => t.0.clone(),
                None => {
                    let d = std::env::temp_dir().join(format!("notes-import-{}-{}", std::process::id(), crate::store::now_ms()));
                    fs::create_dir_all(&d).map_err(|e| format!("impossible de créer un dossier temporaire : {e}"))?;
                    self.temp = Some(Temp(d.clone()));
                    d
                }
            };
            let to = dir.join(format!("{}-{id}-{i}.zip", extracted.len()));
            let z = zip.by_index(i).map_err(|e| format!("archive illisible : {e}"))?;
            let mut w = fs::File::create(&to).map_err(|e| e.to_string())?;
            copy_some(&mut z.take(size), &mut w).map_err(|e| format!("décompression impossible : {e}"))?;
            extracted.push(to);
        }
        self.zips.push(zip);
        for f in extracted {
            self.add_zip(&f, depth + 1)?;
        }
        Ok(())
    }

    /// Numéro du fichier à ce chemin (sans tenir compte des majuscules).
    pub fn find(&self, path: &str) -> Option<usize> {
        self.index.get(&path.to_lowercase()).copied()
    }

    /// Lit un fichier au fil de l'eau (jamais plus que la taille annoncée).
    pub fn with_reader<T>(&mut self, i: usize, f: impl FnOnce(&mut dyn Read) -> T) -> Result<T, String> {
        let e = &self.entries[i];
        match &e.loc {
            Loc::Disk(p) => {
                let file = fs::File::open(p).map_err(|er| crate::project::io_msg(&format!("Impossible de lire « {} »", e.path), &er))?;
                Ok(f(&mut BufReader::with_capacity(256 * 1024, file)))
            }
            Loc::Zip(z, n) => {
                let r = self.zips[*z].by_index(*n).map_err(|er| format!("« {} » est illisible dans l'archive : {er}", e.path))?;
                Ok(f(&mut r.take(e.size)))
            }
        }
    }

    /// Contenu entier d'un fichier, refusé au-delà de `max` octets.
    pub fn read(&mut self, i: usize, max: u64) -> Result<Vec<u8>, String> {
        let (path, size) = (self.entries[i].path.clone(), self.entries[i].size);
        if size > max {
            return Err(format!("« {path} » est trop gros ({} Mo au plus).", max / 1024 / 1024));
        }
        let mut buf = Vec::with_capacity(size.min(16 * 1024 * 1024) as usize);
        self.with_reader(i, |r| r.take(max).read_to_end(&mut buf))?.map_err(|e| format!("« {path} » est illisible : {e}"))?;
        Ok(buf)
    }

    /// Début d'un fichier (pour reconnaître son type ou lire son titre).
    pub fn head(&mut self, i: usize, max: u64) -> Vec<u8> {
        let mut buf = Vec::new();
        let _ = self.with_reader(i, |r| r.take(max).read_to_end(&mut buf));
        buf
    }

    pub fn text(&mut self, i: usize) -> Result<String, String> {
        let bytes = self.read(i, super::MAX_TEXT)?;
        crate::store::decode_text(&bytes).map_err(|e| format!("« {} » : {e}", self.entries[i].path))
    }
}

/// `io::copy`, arrêté par l'annulation.
pub fn copy_some(r: &mut dyn Read, w: &mut dyn Write) -> io::Result<u64> {
    let mut buf = vec![0; 256 * 1024];
    let mut n = 0;
    loop {
        if cancelled() {
            return Err(io::Error::other(super::CANCELLED));
        }
        let k = r.read(&mut buf)?;
        if k == 0 {
            return Ok(n);
        }
        w.write_all(&buf[..k])?;
        n += k as u64;
    }
}

fn mtime_of(m: &fs::Metadata) -> Option<i64> {
    m.modified().ok()?.duration_since(UNIX_EPOCH).ok().map(|d| d.as_millis() as i64)
}

fn zip_time(t: zip::DateTime) -> i64 {
    (days_from_civil(t.year() as i64, t.month() as i64, t.day() as i64) * 86_400 + t.hour() as i64 * 3600 + t.minute() as i64 * 60 + t.second() as i64) * 1000
}
