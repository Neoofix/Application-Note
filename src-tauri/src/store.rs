//! Stockage des notes (data.json dans le dossier de l'application)
//! et lien avec les fichiers .txt sur le disque.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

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
    /// Date de modification du fichier au dernier enregistrement (ms).
    #[serde(default)]
    pub synced: Option<i64>,
    #[serde(default)]
    pub updated: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub dark: bool,
    pub confirmations: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { dark: true, confirmations: true }
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Data {
    pub notes: Vec<Note>,
    pub settings: Settings,
    pub launches: u64,
}

pub struct Store {
    dir: PathBuf,
    pub data: Data,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn mtime_ms(path: &Path) -> Option<i64> {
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
    let upper = stem.to_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&upper.as_str())
        || ((upper.starts_with("COM") || upper.starts_with("LPT"))
            && upper.len() == 4
            && upper.as_bytes()[3].is_ascii_digit());
    if reserved {
        stem.push('_');
    }
    stem
}

fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    } else {
        a == b
    }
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

/// Lit un .txt (UTF-8, sinon ANSI Windows) et renvoie (titre, blocs).
pub fn read_txt(path: &Path) -> io::Result<(String, Vec<Block>)> {
    let bytes = fs::read(path)?;
    let text = match String::from_utf8(bytes) {
        Ok(t) => t,
        Err(e) => encoding_rs::WINDOWS_1252.decode(e.as_bytes()).0.into_owned(),
    };
    let mut title = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Sans titre".into());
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
    Ok((title, txt::from_txt(&body)))
}

fn write_atomic(path: &Path, content: &[u8]) -> io::Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, content)?;
    fs::rename(&tmp, path)
}

impl Store {
    pub fn load(dir: PathBuf) -> Store {
        let _ = fs::create_dir_all(&dir);
        let file = dir.join("data.json");
        let data = match fs::read(&file) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|_| {
                // fichier abîmé : on le garde de côté au lieu de l'écraser
                let _ = fs::copy(&file, dir.join(format!("data-abime-{}.json", now_ms())));
                Data::default()
            }),
            Err(_) => Data::default(),
        };
        Store { dir, data }
    }

    pub fn save(&self) -> io::Result<()> {
        let json = serde_json::to_vec_pretty(&self.data).map_err(io::Error::other)?;
        write_atomic(&self.dir.join("data.json"), &json)
    }

    fn new_id(&self) -> u64 {
        let max = self.data.notes.iter().map(|n| n.id).max().unwrap_or(0);
        (now_ms() as u64).max(max + 1)
    }

    fn find_mut(&mut self, id: u64) -> Result<&mut Note, String> {
        self.data
            .notes
            .iter_mut()
            .find(|n| n.id == id)
            .ok_or_else(|| "Cette note n'existe plus.".to_string())
    }

    pub fn create(&mut self) -> Note {
        let note = Note {
            id: self.new_id(),
            title: "Nouvelle note".into(),
            blocks: Vec::new(),
            path: None,
            synced: None,
            updated: now_ms(),
        };
        self.data.notes.insert(0, note.clone());
        note
    }

    pub fn delete(&mut self, id: u64) {
        self.data.notes.retain(|n| n.id != id);
    }

    /// Recharge le contenu depuis le .txt s'il a été modifié ailleurs (ex. Bloc-notes).
    pub fn refresh_from_disk(&mut self, id: u64) -> Result<Note, String> {
        let note = self.find_mut(id)?;
        if let Some(p) = note.path.clone() {
            let path = PathBuf::from(&p);
            match mtime_ms(&path) {
                Some(m) if note.synced != Some(m) => {
                    if let Ok((_, blocks)) = read_txt(&path) {
                        note.blocks = blocks;
                        note.synced = Some(m);
                    }
                }
                Some(_) => {}
                None => {
                    note.path = None;
                    note.synced = None;
                }
            }
        }
        Ok(note.clone())
    }

    /// Enregistre titre + contenu ; met à jour (et renomme) le .txt lié.
    /// Renvoie (chemin du fichier, vrai si le fichier a disparu et que le lien a été retiré).
    pub fn update(&mut self, id: u64, title: String, mut blocks: Vec<Block>) -> Result<(Option<String>, bool), String> {
        txt::sanitize_blocks(&mut blocks);
        let note = self.find_mut(id)?;
        note.title = title;
        note.blocks = blocks;
        note.updated = now_ms();
        let mut unlinked = false;
        if let Some(p) = note.path.clone() {
            let path = PathBuf::from(&p);
            if path.exists() {
                write_note_file(note, &path)?;
            } else {
                note.path = None;
                note.synced = None;
                unlinked = true;
            }
        }
        Ok((note.path.clone(), unlinked))
    }

    /// Crée le .txt sur le Bureau (ou réécrit le fichier déjà lié).
    pub fn save_to_desktop(&mut self, id: u64, title: String, blocks: Vec<Block>) -> Result<String, String> {
        let (path, _) = self.update(id, title, blocks)?;
        if let Some(p) = path {
            return Ok(p);
        }
        let desktop = dirs::desktop_dir()
            .filter(|d| d.is_dir())
            .or_else(dirs::home_dir)
            .ok_or("Impossible de trouver le Bureau.")?;
        let note = self.find_mut(id)?;
        let path = unique_path(&desktop, &file_stem_for(&note.title), "txt", None);
        write_note_file(note, &path)?;
        Ok(path.to_string_lossy().into_owned())
    }

    /// Ouvre un fichier : s'il est déjà lié à une note, la recharge ; sinon crée une note liée.
    pub fn open_file(&mut self, path: &Path) -> Result<Note, String> {
        let path = fs::canonicalize(path).map(simplify_path).unwrap_or_else(|_| path.to_path_buf());
        if let Some(n) = self
            .data
            .notes
            .iter_mut()
            .find(|n| n.path.as_deref().is_some_and(|p| same_path(Path::new(p), &path)))
        {
            n.synced = None;
            let id = n.id;
            return self.refresh_from_disk(id);
        }
        let (title, blocks) = read_txt(&path).map_err(|e| format!("Impossible d'ouvrir le fichier : {e}"))?;
        let note = Note {
            id: self.new_id(),
            title,
            blocks,
            synced: mtime_ms(&path),
            path: Some(path.to_string_lossy().into_owned()),
            updated: now_ms(),
        };
        self.data.notes.insert(0, note.clone());
        Ok(note)
    }
}

/// `\\?\C:\...` (canonicalize sous Windows) -> `C:\...`
fn simplify_path(p: PathBuf) -> PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC") => PathBuf::from(rest),
        _ => p,
    }
}

/// Écrit la note dans `path`, en renommant le fichier si le titre a changé.
fn write_note_file(note: &mut Note, path: &Path) -> Result<(), String> {
    let mut target = path.to_path_buf();
    let wanted = file_stem_for(&note.title);
    let current = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    if path.exists() && wanted != current {
        if let Some(dir) = path.parent() {
            let ext = path.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_else(|| "txt".into());
            let new_path = unique_path(dir, &wanted, &ext, Some(path));
            // le renommage peut échouer (fichier ouvert ailleurs) : on garde alors l'ancien nom
            if fs::rename(path, &new_path).is_ok() {
                target = new_path;
            }
        }
    }
    fs::write(&target, txt::to_txt(&note.blocks))
        .map_err(|e| format!("Impossible d'enregistrer « {} » : {e}", target.display()))?;
    note.path = Some(target.to_string_lossy().into_owned());
    note.synced = mtime_ms(&target);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::txt::Run;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-test-{name}-{}-{}", std::process::id(), now_ms()));
        fs::create_dir_all(&d).unwrap();
        d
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
}
