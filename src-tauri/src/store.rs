//! Stockage des notes (data.json dans le dossier de l'application)
//! et lien avec les fichiers .txt sur le disque.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::md;
use crate::office::{self, Format};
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
            auto_update: true,
            markdown: false,
            autocomplete: true,
            projects: Vec::new(),
            project: None,
            tab: "notes".into(),
            extensions_off: Vec::new(),
        }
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

/// Nom du fichier sans extension : « main.py » avec l'extension py donne « main ».
pub fn stem_for(title: &str, ext: &str) -> String {
    let t = title.trim();
    let suffix = format!(".{ext}");
    let t = if !ext.is_empty() && t.len() > suffix.len() && t.to_lowercase().ends_with(&suffix.to_lowercase()) {
        &t[..t.len() - suffix.len()]
    } else {
        t
    };
    file_stem_for(t)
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
            updated: now_ms(),
            readonly: false,
            notice: None,
            original: None,
            md,
        };
        self.data.notes.insert(0, note.clone());
        note
    }

    /// Note écrite en Markdown ou avec le format de Notes. Le fichier lié est réécrit.
    pub fn set_md(&mut self, id: u64, on: bool) -> Result<Note, String> {
        let note = self.find_mut(id)?;
        let path = note.path.clone().map(PathBuf::from);
        let ext_md = path.as_deref().map_or_else(|| note.ext.as_deref().is_some_and(is_md_ext), is_md_path);
        if ext_md && !on {
            return Err("Un fichier .md est toujours écrit en Markdown.".into());
        }
        let rich = path.as_deref().map_or_else(|| note.ext.is_none() || ext_md, is_rich);
        if !rich {
            return Err("Seules les notes (.txt) peuvent être écrites en Markdown.".into());
        }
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

    /// Fichiers supprimés (ou dossier supprimé) : les notes liées sont retirées.
    pub fn forget_under(&mut self, path: &Path) {
        let ids: Vec<u64> = self
            .data
            .notes
            .iter()
            .filter(|n| n.path.as_deref().is_some_and(|p| is_under(Path::new(p), path)))
            .map(|n| n.id)
            .collect();
        for id in ids {
            self.delete(id);
        }
    }

    /// Fichier ou dossier renommé / déplacé : les notes liées suivent.
    pub fn moved(&mut self, from: &Path, to: &Path) {
        for n in &mut self.data.notes {
            let Some(p) = n.path.as_deref().map(PathBuf::from) else { continue };
            if is_under(&p, from) {
                let rest = p.strip_prefix(from).map(Path::to_path_buf).unwrap_or_default();
                let np = if rest.as_os_str().is_empty() { to.to_path_buf() } else { to.join(rest) };
                n.synced = mtime_ms(&np);
                if Format::of(&np).is_none() {
                    n.title = stem_of(&np);
                }
                n.path = Some(np.to_string_lossy().into_owned());
            }
        }
    }

    pub fn delete(&mut self, id: u64) {
        self.data.notes.retain(|n| n.id != id);
        let _ = fs::remove_dir_all(self.dir.join("originaux").join(id.to_string()));
    }

    /// « Modifier quand même » : un document ouvert en lecture seule devient modifiable.
    pub fn unlock(&mut self, id: u64) -> Result<Note, String> {
        let note = self.find_mut(id)?;
        note.readonly = false;
        Ok(note.clone())
    }

    /// Recharge le contenu depuis le .txt s'il a été modifié ailleurs (ex. Bloc-notes).
    pub fn refresh_from_disk(&mut self, id: u64) -> Result<Note, String> {
        let dir = self.dir.clone();
        let note = self.find_mut(id)?;
        if let Some(p) = note.path.clone() {
            let path = PathBuf::from(&p);
            match mtime_ms(&path) {
                Some(m) if note.synced != Some(m) => {
                    if let Ok(l) = read_file(&path, note.md) {
                        note.blocks = l.blocks;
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
        if note.readonly {
            // rien n'est modifié dans un document ouvert en lecture seule
            return Ok((note.path.clone(), false));
        }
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
        let chosen = self.data.settings.save_dir.as_ref().map(PathBuf::from).filter(|d| d.is_dir());
        let dir = chosen
            .or_else(|| dirs::desktop_dir().filter(|d| d.is_dir()))
            .or_else(dirs::home_dir)
            .ok_or("Impossible de trouver le Bureau.")?;
        let data_dir = self.dir.clone();
        let note = self.find_mut(id)?;
        let ext = note.ext.clone().unwrap_or_else(|| "txt".into());
        let path = unique_path(&dir, &stem_for(&note.title, &ext), &ext, None);
        note.ext = None;
        write_note_file(note, &path)?;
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

    /// Transforme une note pas encore enregistrée en note de code (`Some("py")`)
    /// ou en note normale (`None`). Le contenu devient du texte sans mise en forme.
    pub fn set_ext(&mut self, id: u64, ext: Option<String>) -> Result<Note, String> {
        let ext = ext.as_deref().and_then(clean_ext);
        let md_default = self.data.settings.markdown;
        let note = self.find_mut(id)?;
        if note.path.is_some() {
            return Err("Ce fichier existe déjà : son type dépend de son extension.".into());
        }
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
        let l = read_file(&path, false).map_err(|e| format!("Impossible d'ouvrir « {name} » : {e}"))?;
        let id = self.new_id();
        let fmt = Format::of(&path);
        // ancien format (.doc, .xls) : note pas encore enregistrée, « Enregistrer » crée un .docx / .xlsx
        let converted = fmt.and_then(Format::converted);
        let note = Note {
            id,
            title: l.title,
            blocks: l.blocks,
            synced: if converted.is_some() { None } else { mtime_ms(&path) },
            path: if converted.is_some() { None } else { Some(path.to_string_lossy().into_owned()) },
            ext: converted.map(str::to_string),
            updated: now_ms(),
            readonly: l.readonly,
            notice: l.notice,
            original: if fmt.is_some() && converted.is_none() { keep_original(&self.dir, id, &path) } else { None },
            md: l.md,
        };
        self.data.notes.insert(0, note.clone());
        Ok(note)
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
    let ext = path.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let wanted = stem_for(&note.title, &ext);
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
    let name = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let content = if let Some(fmt) = Format::of(&target) {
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
        return Ok(());
    } else if is_md_path(&target) || (note.md && is_rich(&target)) {
        md::to_md(&note.blocks).into_bytes()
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
        let p = s.save_to_desktop(id, "Ma note".into(), vec![para("x", false)]).unwrap();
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
        let p = s.save_to_desktop(id, "main.py".into(), n.blocks.clone()).unwrap();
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
        let p = s.save_to_desktop(n.id, "Ventes".into(), vec![table]).unwrap();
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
        let p = s.save_to_desktop(id, "Journal".into(), vec![para("salut", true)]).unwrap();
        assert!(p.ends_with("Journal.md"));
        assert_eq!(fs::read_to_string(&p).unwrap(), "**salut**\r\n");

        // réglage « Markdown par défaut » : une nouvelle note .txt est en Markdown
        s.data.settings.markdown = true;
        let id = s.create(None).id;
        let p = s.save_to_desktop(id, "Brouillon".into(), vec![para("x", true)]).unwrap();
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
        let p = s.save_to_desktop(n.id, "Diapos".into(), blocks).unwrap();
        assert!(p.ends_with("Diapos.pptx"));
        let again = read_file(Path::new(&p), false).unwrap();
        assert!(txt::plain_text(&again.blocks).contains("Mon titre"));

        // Excel : une grille vide à remplir
        let n = s.create(Some("xlsx"));
        assert_eq!(n.blocks[0].kind, txt::Kind::Table);
        let mut blocks = n.blocks.clone();
        blocks[0].rows[0][0] = vec![Run { text: "Nom".into(), ..Default::default() }];
        blocks[0].rows[1][1] = vec![Run { text: "12".into(), ..Default::default() }];
        let p = s.save_to_desktop(n.id, "Tableau".into(), blocks).unwrap();
        let again = read_file(Path::new(&p), false).unwrap();
        let t = again.blocks.iter().find(|b| b.kind == txt::Kind::Table).unwrap();
        assert_eq!(txt::plain_text(std::slice::from_ref(t)), "Nom\t\n\t12");

        // Word, en changeant le type d'une note déjà écrite : la mise en forme est gardée
        let id = s.create(None).id;
        s.update(id, "Lettre".into(), vec![para("Madame,", true)]).unwrap();
        let n = s.set_ext(id, Some("docx".into())).unwrap();
        assert!(n.blocks[0].runs[0].b);
        let p = s.save_to_desktop(id, "Lettre".into(), n.blocks.clone()).unwrap();
        assert!(read_file(Path::new(&p), false).unwrap().blocks[0].runs[0].b);
        fs::remove_dir_all(&dir).unwrap();
    }
}
