//! Ouvrir n'importe quel fichier : ce que l'éditeur ne sait pas modifier est montré par le lecteur
//! (`src/lecteur.js`) : PDF, images, sons, vidéos, archives, polices, documents LibreOffice, livres epub,
//! anciens PowerPoint, et, pour tout le reste, ses octets et le texte qu'il contient.
//! Ici : reconnaître le fichier (à son contenu d'abord) et le lire. Rien n'est jamais écrit.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use roxmltree::Node;
use serde::Serialize;

use crate::importer::html;
use crate::store;
use crate::txt::{Block, Kind, Run};

/// Morceau lu d'un coup par l'interface.
const MAX_PART: u64 = 16 << 20;
/// Document (odt, epub, ppt) ou fichier dont on relève le texte.
const MAX_DOC: u64 = 200 << 20;
const MAX_ENTRIES: usize = 5000;
const MAX_TEXT: usize = 4_000_000;

#[derive(Serialize, Debug, Clone)]
pub struct Info {
    pub path: String,
    pub name: String,
    pub ext: String,
    pub size: u64,
    /// Date de modification (ms) : le lecteur se met à jour quand elle change.
    pub modified: i64,
    /// `pdf`, `image`, `audio`, `video`, `font`, `archive`, `doc`, `text` (trop long pour l'éditeur) ou `binary`.
    pub kind: &'static str,
    pub mime: &'static str,
}

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// Fichiers que l'éditeur ne montre pas comme il faut : (sorte, type). `None` : à essayer comme note d'abord.
pub fn special(ext: &str, head: &[u8]) -> Option<(&'static str, &'static str)> {
    let at = |i: usize, m: &[u8]| head.len() >= i + m.len() && &head[i..i + m.len()] == m;
    let zip = at(0, b"PK\x03\x04") || at(0, b"PK\x05\x06");
    // le contenu d'abord : un PDF nommé « .txt » reste un PDF
    let found = if head.windows(5).take(1024).any(|w| w == b"%PDF-") && (ext == "pdf" || at(0, b"%PDF-")) {
        ("pdf", "application/pdf")
    } else if at(0, b"\x89PNG\r\n") {
        ("image", "image/png")
    } else if at(0, b"\xff\xd8\xff") {
        ("image", "image/jpeg")
    } else if at(0, b"GIF8") {
        ("image", "image/gif")
    } else if at(0, b"RIFF") && at(8, b"WEBP") {
        ("image", "image/webp")
    } else if at(0, b"BM") && ext == "bmp" {
        ("image", "image/bmp")
    } else if at(0, b"\0\0\x01\0") && ["ico", "cur"].contains(&ext) {
        ("image", "image/x-icon")
    } else if at(4, b"ftypavif") {
        ("image", "image/avif")
    } else if at(4, b"ftyphei") || at(4, b"ftypmif1") || at(4, b"ftyphev") {
        ("image", "image/heic")
    } else if at(0, b"II*\0") || at(0, b"MM\0*") {
        ("image", "image/tiff")
    } else if at(0, b"RIFF") && at(8, b"WAVE") {
        ("audio", "audio/wav")
    } else if at(0, b"ID3") || (ext == "mp3" && at(0, b"\xff")) {
        ("audio", "audio/mpeg")
    } else if at(0, b"fLaC") {
        ("audio", "audio/flac")
    } else if at(0, b"OggS") {
        if ext == "ogv" { ("video", "video/ogg") } else { ("audio", "audio/ogg") }
    } else if at(4, b"ftyp") {
        if ["m4a", "m4b", "aac"].contains(&ext) { ("audio", "audio/mp4") } else { ("video", "video/mp4") }
    } else if at(0, b"\x1a\x45\xdf\xa3") {
        if ["weba", "mka"].contains(&ext) { ("audio", "audio/webm") } else { ("video", "video/webm") }
    } else if at(0, b"RIFF") && at(8, b"AVI ") {
        ("video", "video/x-msvideo")
    } else if at(0, b"wOF2") {
        ("font", "font/woff2")
    } else if at(0, b"wOFF") {
        ("font", "font/woff")
    } else if at(0, b"\0\x01\0\0\0") || at(0, b"OTTO") {
        ("font", "font/otf")
    } else if zip && ["odt", "ott", "ods", "ots", "odp", "otp", "epub"].contains(&ext) {
        ("doc", "")
    } else if ext == "ppt" && at(0, b"\xd0\xcf\x11\xe0") {
        ("doc", "")
    } else if zip && crate::office::Format::from_ext(ext).is_none() {
        ("archive", "application/zip")
    } else if ext == "aac" && at(0, b"\xff") {
        ("audio", "audio/aac")
    } else {
        return None;
    };
    Some(found)
}

fn head(path: &Path, n: u64) -> std::io::Result<Vec<u8>> {
    let mut b = Vec::new();
    File::open(path)?.take(n).read_to_end(&mut b)?;
    Ok(b)
}
/// Le lecteur ouvre ce fichier, pas l'éditeur.
pub fn is_special(path: &Path) -> bool {
    head(path, 2048).is_ok_and(|h| special(&ext_of(path), &h).is_some())
}

pub fn info(path: &Path) -> Result<Info, String> {
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let m = fs::metadata(path).map_err(|e| crate::project::io_msg(&format!("Impossible d'ouvrir « {name} »"), &e))?;
    if m.is_dir() {
        return Err(format!("« {name} » est un dossier."));
    }
    let h = head(path, 8192).map_err(|e| crate::project::io_msg(&format!("Impossible d'ouvrir « {name} »"), &e))?;
    let ext = ext_of(path);
    let (kind, mime) = special(&ext, &h).unwrap_or(if store::decode_text(&h).is_ok() && crate::office::Format::from_ext(&ext).is_none() && !store::is_sealed_path(path) { ("text", "text/plain") } else { ("binary", "") });
    Ok(Info { path: path.to_string_lossy().into_owned(), name, ext, size: m.len(), modified: store::mtime_ms(path).unwrap_or(0), kind, mime })
}

/// `len` octets à partir de `at`.
pub fn part(path: &Path, at: u64, len: u64) -> Result<Vec<u8>, String> {
    let read = || {
        let mut f = File::open(path)?;
        f.seek(SeekFrom::Start(at))?;
        let mut b = Vec::new();
        f.take(len.min(MAX_PART)).read_to_end(&mut b)?;
        Ok(b)
    };
    read().map_err(|e: std::io::Error| crate::project::io_msg("Impossible de lire ce fichier", &e))
}

/* ------------------------------ texte d'un fichier quelconque ------------------------------ */

#[derive(Serialize, Debug)]
pub struct Found {
    pub text: String,
    /// Il y en avait plus.
    pub cut: bool,
}

/// Le texte lisible d'un fichier qui n'en est pas un : suites de 5 caractères ou plus (8 et 16 bits).
pub fn strings(bytes: &[u8]) -> Found {
    let ok = |c: u32| (0x20..0x7f).contains(&c) || c == 9 || (0xa0..0x250).contains(&c);
    let mut out = String::new();
    let mut i = 0;
    while i < bytes.len() && out.len() < MAX_TEXT {
        // UTF-16 : une lettre puis un zéro
        let wide: String = bytes[i..].chunks_exact(2).map(|c| u32::from(u16::from_le_bytes([c[0], c[1]]))).take_while(|c| ok(*c)).take(20_000).filter_map(char::from_u32).collect();
        let n = wide.chars().count();
        if n >= 5 && bytes[i + 1] == 0 {
            out.push_str(wide.trim());
            out.push('\n');
            i += n * 2;
            continue;
        }
        let end = i + bytes[i..].iter().take(20_000).take_while(|b| (0x20..0x7f).contains(*b) || **b == 9 || **b >= 0x80).count();
        let good = match std::str::from_utf8(&bytes[i..end]) {
            Ok(s) => s,
            Err(e) => std::str::from_utf8(&bytes[i..i + e.valid_up_to()]).unwrap_or_default(),
        };
        if good.chars().count() >= 5 && good.chars().any(char::is_alphabetic) {
            out.push_str(good.trim());
            out.push('\n');
        }
        i += good.len().max(1);
    }
    Found { cut: i < bytes.len(), text: out }
}

/* ------------------------------ archives ------------------------------ */

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    pub name: String,
    pub size: u64,
    pub dir: bool,
}
#[derive(Serialize, Debug)]
pub struct Archive {
    pub files: Vec<Entry>,
    pub total: usize,
}
pub fn archive(path: &Path) -> Result<Archive, String> {
    let f = File::open(path).map_err(|e| e.to_string())?;
    let mut z = zip::ZipArchive::new(std::io::BufReader::new(f)).map_err(|_| "Cette archive est abîmée.")?;
    let total = z.len();
    let mut files = vec![];
    for i in 0..total.min(MAX_ENTRIES) {
        if let Ok(e) = z.by_index_raw(i) {
            files.push(Entry { name: e.name().map(|n| n.into_owned()).unwrap_or_else(|_| "(nom illisible)".into()), size: e.size(), dir: e.is_dir() });
        }
    }
    files.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(Archive { files, total })
}
fn zip_text(z: &mut zip::ZipArchive<File>, name: &str) -> Option<String> {
    let mut b = Vec::new();
    z.by_name(name).ok()?.take(64 << 20).read_to_end(&mut b).ok()?;
    Some(String::from_utf8_lossy(&b).into_owned())
}

/* ------------------------------ documents ------------------------------ */

/// Contenu d'un document que Notes montre sans pouvoir l'enregistrer.
pub fn document(path: &Path) -> Result<Vec<Block>, String> {
    if fs::metadata(path).map_err(|e| e.to_string())?.len() > MAX_DOC {
        return Err("Ce document est trop lourd (200 Mo au plus).".into());
    }
    let mut blocks = match ext_of(path).as_str() {
        "ppt" => ppt(path)?,
        "epub" => epub(path)?,
        _ => open_document(path)?,
    };
    if blocks.is_empty() {
        blocks.push(Block::default());
    }
    crate::txt::sanitize_blocks(&mut blocks);
    Ok(blocks)
}
fn heading(level: usize, text: &str) -> Block {
    let size = [32, 26, 22, 18][level.clamp(1, 4) - 1];
    Block { runs: vec![Run { text: text.into(), b: true, size: Some(size), ..Default::default() }], ..Default::default() }
}

/* --- OpenDocument (LibreOffice) --- */

#[derive(Default, Clone, Copy)]
struct Look {
    b: bool,
    i: bool,
    u: bool,
}
fn attr<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    n.attributes().find(|a| a.name() == name).map(|a| a.value())
}
struct Odf {
    looks: HashMap<String, Look>,
}
impl Odf {
    fn inline(&self, n: Node, look: Look, out: &mut Vec<Run>) {
        for c in n.children() {
            if let Some(t) = c.text().filter(|_| c.is_text()) {
                let t: String = t.split(['\n', '\r', '\t']).collect::<Vec<_>>().join(" ");
                push(out, &t, look);
                continue;
            }
            match c.tag_name().name() {
                "s" => push(out, &" ".repeat(attr(c, "c").and_then(|x| x.parse().ok()).unwrap_or(1usize).min(200)), look),
                "tab" => push(out, "\t", look),
                "line-break" => push(out, " ", look),
                "note" | "annotation" | "tracked-changes" => {}
                "span" | "a" => {
                    let l = attr(c, "style-name").and_then(|s| self.looks.get(s)).copied().unwrap_or_default();
                    self.inline(c, Look { b: look.b || l.b, i: look.i || l.i, u: look.u || l.u }, out);
                }
                _ => self.inline(c, look, out),
            }
        }
    }
    fn para(&self, n: Node) -> Vec<Run> {
        let mut r = vec![];
        let l = attr(n, "style-name").and_then(|s| self.looks.get(s)).copied().unwrap_or_default();
        self.inline(n, l, &mut r);
        r
    }
    fn walk(&self, n: Node, list: Option<Kind>, out: &mut Vec<Block>) {
        for c in n.children().filter(Node::is_element) {
            match c.tag_name().name() {
                "h" => {
                    let t: String = self.para(c).iter().map(|r| r.text.as_str()).collect();
                    out.push(heading(attr(c, "outline-level").and_then(|l| l.parse().ok()).unwrap_or(1), &t));
                }
                "p" => out.push(Block { kind: list.unwrap_or_default(), runs: self.para(c), ..Default::default() }),
                "list" => self.walk(c, Some(Kind::Ul), out),
                "table" => {
                    let b = self.table(c);
                    if !b.rows.is_empty() {
                        if let Some(name) = attr(c, "name").filter(|_| n.tag_name().name() == "spreadsheet") {
                            out.push(heading(2, name));
                        }
                        out.push(b);
                    }
                }
                "page" => {
                    out.push(heading(2, attr(c, "name").unwrap_or("Diapositive")));
                    self.walk(c, None, out);
                }
                // notes de bas de page, en-têtes, suivi des changements
                "notes" | "tracked-changes" | "forms" | "sequence-decls" | "table-of-content" => {}
                _ => self.walk(c, list, out),
            }
        }
    }
    fn table(&self, t: Node) -> Block {
        let mut rows: Vec<Vec<Vec<Run>>> = vec![];
        for r in t.descendants().filter(|x| x.tag_name().name() == "table-row") {
            let mut row = vec![];
            for c in r.children().filter(|x| x.tag_name().name().ends_with("table-cell")) {
                let mut runs = vec![];
                for (i, p) in c.children().filter(|x| ["p", "h"].contains(&x.tag_name().name())).enumerate() {
                    if i > 0 {
                        push(&mut runs, " ", Look::default());
                    }
                    runs.extend(self.para(p));
                }
                let n = attr(c, "number-columns-repeated").and_then(|x| x.parse().ok()).unwrap_or(1usize);
                // une feuille finit par des milliers de cases vides répétées
                for _ in 0..if runs.is_empty() && n > 50 { 0 } else { n.min(200) } {
                    row.push(runs.clone());
                }
            }
            while row.last().is_some_and(Vec::is_empty) {
                row.pop();
            }
            let n = attr(r, "number-rows-repeated").and_then(|x| x.parse().ok()).unwrap_or(1usize);
            for _ in 0..if row.is_empty() { n.min(1) } else { n.min(200) } {
                rows.push(row.clone());
            }
            if rows.len() > 5000 {
                break;
            }
        }
        while rows.last().is_some_and(Vec::is_empty) {
            rows.pop();
        }
        let w = rows.iter().map(Vec::len).max().unwrap_or(0);
        for r in &mut rows {
            r.resize(w, vec![]);
        }
        Block { kind: Kind::Table, rows, ..Default::default() }
    }
}
fn push(out: &mut Vec<Run>, t: &str, l: Look) {
    if t.is_empty() {
        return;
    }
    let r = Run { text: t.into(), b: l.b, i: l.i, u: l.u, ..Default::default() };
    match out.last_mut() {
        Some(x) if x.same_style(&r) => x.text.push_str(t),
        _ => out.push(r),
    }
}
fn open_document(path: &Path) -> Result<Vec<Block>, String> {
    const BAD: &str = "Ce document est abîmé ou protégé par un mot de passe.";
    let mut z = zip::ZipArchive::new(File::open(path).map_err(|e| e.to_string())?).map_err(|_| BAD)?;
    let xml = zip_text(&mut z, "content.xml").ok_or(BAD)?;
    let doc = roxmltree::Document::parse(&xml).map_err(|_| BAD)?;
    let mut looks = HashMap::new();
    for s in doc.descendants().filter(|n| n.tag_name().name() == "style") {
        let Some(name) = attr(s, "name") else { continue };
        let Some(p) = s.children().find(|c| c.tag_name().name() == "text-properties") else { continue };
        looks.insert(name.to_string(), Look { b: attr(p, "font-weight") == Some("bold"), i: attr(p, "font-style") == Some("italic"), u: attr(p, "text-underline-style").is_some_and(|u| u != "none") });
    }
    let body = doc.descendants().find(|n| n.tag_name().name() == "body").ok_or(BAD)?;
    let mut out = vec![];
    Odf { looks }.walk(body, None, &mut out);
    Ok(out)
}

/* --- livres (epub) --- */

struct Plain;
impl html::Hooks for Plain {
    fn media(&mut self, _: &html::Dom, _: usize, _: &str) -> html::Media {
        html::Media::None
    }
    fn link(&mut self, _: &str, _: &str) -> Option<String> {
        None
    }
}
fn epub(path: &Path) -> Result<Vec<Block>, String> {
    const BAD: &str = "Ce livre est abîmé ou protégé.";
    let mut z = zip::ZipArchive::new(File::open(path).map_err(|e| e.to_string())?).map_err(|_| BAD)?;
    let container = zip_text(&mut z, "META-INF/container.xml").ok_or(BAD)?;
    let c = roxmltree::Document::parse(&container).map_err(|_| BAD)?;
    let opf = c.descendants().find(|n| n.tag_name().name() == "rootfile").and_then(|n| attr(n, "full-path")).ok_or(BAD)?.to_string();
    let base = opf.rsplit_once('/').map_or(String::new(), |(d, _)| format!("{d}/"));
    let text = zip_text(&mut z, &opf).ok_or(BAD)?;
    let o = roxmltree::Document::parse(&text).map_err(|_| BAD)?;
    let items: HashMap<&str, &str> = o.descendants().filter(|n| n.tag_name().name() == "item").filter_map(|n| Some((attr(n, "id")?, attr(n, "href")?))).collect();
    let mut out: Vec<Block> = vec![];
    for r in o.descendants().filter(|n| n.tag_name().name() == "itemref") {
        let Some(href) = attr(r, "idref").and_then(|i| items.get(i)) else { continue };
        let name = format!("{base}{}", crate::images::percent_decode(href));
        let Some(page) = zip_text(&mut z, &name) else { continue };
        let dom = html::parse(&page, false);
        let root = dom.find_tag(0, "body").unwrap_or(0);
        let blocks = html::convert(&dom, root, &mut Plain, true);
        if blocks.iter().any(|b| b.runs.iter().any(|r| !r.text.trim().is_empty()) || !b.rows.is_empty()) {
            if !out.is_empty() {
                out.push(Block::default());
            }
            out.extend(blocks);
        }
        if out.len() > 100_000 {
            break;
        }
    }
    Ok(out)
}

/* --- ancien PowerPoint (.ppt) : le texte de chaque diapositive --- */

fn ppt(path: &Path) -> Result<Vec<Block>, String> {
    const BAD: &str = "Cette présentation est abîmée ou protégée.";
    let mut f = cfb::open(path).map_err(|_| BAD)?;
    let mut b = Vec::new();
    f.open_stream("PowerPoint Document").map_err(|_| BAD)?.read_to_end(&mut b).map_err(|_| BAD)?;
    // (diapositive, textes)
    let mut slides: Vec<Vec<String>> = vec![];
    let mut loose = vec![];
    atoms(&b, 0, false, &mut slides, &mut loose);
    if slides.iter().all(Vec::is_empty) {
        slides = vec![loose];
    }
    let mut out = vec![];
    for (i, s) in slides.iter().enumerate() {
        out.push(heading(2, &format!("Diapositive {}", i + 1)));
        for t in s {
            out.extend(t.split(['\r', '\u{b}', '\n']).filter(|l| !l.trim().is_empty()).map(|l| Block { runs: vec![Run { text: l.trim().into(), ..Default::default() }], ..Default::default() }));
        }
        out.push(Block::default());
    }
    Ok(out)
}
fn atoms(b: &[u8], depth: usize, inside: bool, slides: &mut Vec<Vec<String>>, loose: &mut Vec<String>) {
    let mut i = 0;
    while let Some(h) = b.get(i..i + 8) {
        let (ver, kind) = (u16::from_le_bytes([h[0], h[1]]), u16::from_le_bytes([h[2], h[3]]));
        let len = u32::from_le_bytes([h[4], h[5], h[6], h[7]]) as usize;
        let data = &b[(i + 8).min(b.len())..(i + 8).saturating_add(len).min(b.len())];
        let text = match kind {
            0x0FA0 => Some(String::from_utf16_lossy(&data.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect::<Vec<_>>())),
            0x0FA8 => Some(data.iter().map(|c| *c as char).collect()),
            _ => None,
        };
        if kind == 0x03F3 && inside {
            slides.push(vec![]);
        }
        if let Some(t) = text {
            match slides.last_mut().filter(|_| inside) {
                Some(s) => s.push(t),
                None => loose.push(t),
            }
        } else if ver & 0xF == 0xF && depth < 12 {
            // liste des diapositives (pas celles du masque ni des notes)
            atoms(data, depth + 1, inside || (kind == 0x0FF0 && ver >> 4 == 0), slides, loose);
        }
        i = i.saturating_add(8).saturating_add(len);
    }
}

/* ------------------------------ commandes ------------------------------ */

async fn off<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}
/// Ce qu'est un fichier, et sa date (relue régulièrement : il a pu changer).
#[tauri::command]
pub async fn file_info(path: String) -> Result<Info, String> {
    off(move || info(Path::new(&path))).await
}
#[tauri::command]
pub async fn file_part(path: String, at: u64, len: u64) -> Result<tauri::ipc::Response, String> {
    off(move || part(Path::new(&path), at, len).map(tauri::ipc::Response::new)).await
}
#[tauri::command]
pub async fn file_strings(path: String) -> Result<Found, String> {
    off(move || {
        let b = head(Path::new(&path), 64 << 20).map_err(|e| e.to_string())?;
        Ok(strings(&b))
    })
    .await
}
#[tauri::command]
pub async fn file_archive(path: String) -> Result<Archive, String> {
    off(move || archive(Path::new(&path))).await
}
#[tauri::command]
pub async fn file_document(path: String) -> Result<Vec<Block>, String> {
    off(move || document(Path::new(&path))).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::path::PathBuf;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-lecteur-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        d.join(name)
    }
    fn zip(name: &str, files: &[(&str, &str)]) -> PathBuf {
        let p = tmp(name);
        let mut z = zip::ZipWriter::new(File::create(&p).unwrap());
        for (n, t) in files {
            z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(t.as_bytes()).unwrap();
        }
        z.finish().unwrap();
        p
    }
    fn lines(b: &[Block]) -> Vec<String> {
        b.iter().map(|b| if b.kind == Kind::Table { b.rows.iter().map(|r| r.iter().map(|c| c.iter().map(|r| r.text.as_str()).collect::<String>()).collect::<Vec<_>>().join("|")).collect::<Vec<_>>().join("/") } else { b.runs.iter().map(|r| r.text.as_str()).collect() }).collect()
    }

    #[test]
    fn sortes_de_fichiers() {
        for (name, bytes, kind) in [
            ("a.pdf", &b"%PDF-1.7\n%abc sans zero"[..], "pdf"),
            ("b.txt", b"%PDF-1.4 renomme", "pdf"),
            ("c.png", b"\x89PNG\r\n\x1a\n0", "image"),
            ("d.mp4", b"\0\0\0\x20ftypisom", "video"),
            ("e.m4a", b"\0\0\0\x20ftypM4A ", "audio"),
            ("f.mp3", b"ID3\x04", "audio"),
            ("g.zip", b"PK\x03\x04rien", "archive"),
            ("h.odt", b"PK\x03\x04rien", "doc"),
            ("i.exe", b"MZ\x90\0\x03\0", "binary"),
            ("j.log", b"bonjour", "text"),
            ("k.dat", b"", "text"),
            ("l.docx", b"pas un vrai docx", "binary"),
            ("m.notes-verrou", b"NOTES-VERROU", "binary"),
        ] {
            let p = tmp(name);
            fs::write(&p, bytes).unwrap();
            assert_eq!(info(&p).unwrap().kind, kind, "{name}");
        }
        // un texte qui parle de PDF n'en est pas un
        let p = tmp("note.md");
        fs::write(&p, "Un fichier commence par %PDF-1.7").unwrap();
        assert!(!is_special(&p));
        assert!(info(&tmp("absent.pdf")).unwrap_err().contains("n'existe plus") && info(&tmp("")).unwrap_err().contains("dossier"));
    }

    #[test]
    fn texte_dans_un_programme() {
        let mut b = b"MZ\x00\x01\x02Bonjour le monde\x00ab\x00\xff\xfe".to_vec();
        b.extend("Une fenêtre".encode_utf16().flat_map(u16::to_le_bytes));
        b.extend([0, 0, 1]);
        b.extend("déjà vu".as_bytes());
        assert_eq!(strings(&b).text, "Bonjour le monde\nUne fenêtre\ndéjà vu\n");
        // n'importe quels octets : jamais de panne
        let noise: Vec<u8> = (0..50_000u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8).collect();
        for cut in 0..40 {
            strings(&noise[cut..cut + 3000]);
            atoms(&noise[cut..], 0, false, &mut vec![], &mut vec![]);
        }
    }

    #[test]
    fn documents_libreoffice_et_livres() {
        const NS: &str = r#"xmlns:office="o" xmlns:text="t" xmlns:table="b" xmlns:style="s" xmlns:fo="f" xmlns:draw="d""#;
        let p = zip("x.odt", &[("content.xml", &format!(r#"<office:document-content {NS}><office:automatic-styles><style:style style:name="T1"><style:text-properties fo:font-weight="bold"/></style:style></office:automatic-styles><office:body><office:text><text:h text:outline-level="2">Plan</text:h><text:p>Un <text:span text:style-name="T1">mot</text:span><text:s text:c="2"/>fort</text:p><text:list><text:list-item><text:p>a</text:p></text:list-item></text:list><table:table table:name="T"><table:table-row><table:table-cell><text:p>x</text:p></table:table-cell><table:table-cell table:number-columns-repeated="2"><text:p>y</text:p></table:table-cell></table:table-row></table:table></office:text></office:body></office:document-content>"#))]);
        let b = document(&p).unwrap();
        assert_eq!(lines(&b), ["Plan", "Un mot  fort", "a", "x|y|y"]);
        assert!(b[0].runs[0].size == Some(26) && b[1].runs[1].b && b[2].kind == Kind::Ul);
        let p = zip("x.ods", &[("content.xml", &format!(r#"<office:document-content {NS}><office:body><office:spreadsheet><table:table table:name="Notes"><table:table-row><table:table-cell><text:p>5</text:p></table:table-cell><table:table-cell table:number-columns-repeated="16000"/></table:table-row><table:table-row table:number-rows-repeated="1000000"><table:table-cell table:number-columns-repeated="16000"/></table:table-row></table:table></office:spreadsheet></office:body></office:document-content>"#))]);
        assert_eq!(lines(&document(&p).unwrap()), ["Notes", "5"]);
        let p = zip("x.epub", &[("META-INF/container.xml", r#"<container><rootfiles><rootfile full-path="OEBPS/c.opf"/></rootfiles></container>"#), ("OEBPS/c.opf", r#"<package><manifest><item id="a" href="un%20un.xhtml"/><item id="b" href="2.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>"#), ("OEBPS/un un.xhtml", "<html><body><h1>Chapitre 1</h1><p>Il <b>faisait</b> nuit.</p><script>alert(1)</script></body></html>"), ("OEBPS/2.xhtml", "<html><body><p>Fin</p></body></html>")]);
        let t = lines(&document(&p).unwrap()).join("\n");
        assert!(t.contains("Chapitre 1") && t.contains("Il faisait nuit.") && t.contains("Fin") && !t.contains("alert"), "{t}");
        assert!(document(&zip("vide.odt", &[("a", "b")])).is_err());
        let z = archive(&zip("z.zip", &[("b/2.txt", "deux"), ("a.txt", "un")])).unwrap();
        assert_eq!(z.files[0], Entry { name: "a.txt".into(), size: 2, dir: false });
    }

    #[test]
    fn ancien_powerpoint() {
        let atom = |ver: u16, kind: u16, d: &[u8]| [&ver.to_le_bytes()[..], &kind.to_le_bytes(), &(d.len() as u32).to_le_bytes(), d].concat();
        let u = |t: &str| t.encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>();
        let list = [atom(0, 0x03F3, &[0; 20]), atom(0, 0x0FA0, &u("Été\rà la mer")), atom(0, 0x03F3, &[0; 20]), atom(0, 0x0FA8, b"Fin")].concat();
        let master = atom(0x1F, 0x0FF0, &[atom(0, 0x03F3, &[0; 20]), atom(0, 0x0FA8, b"Cliquez pour modifier")].concat());
        let stream = atom(0xF, 0x03E8, &[master, atom(0xF, 0x0FF0, &list)].concat());
        let p = tmp("x.ppt");
        let mut c = cfb::create(&p).unwrap();
        c.create_stream("PowerPoint Document").unwrap().write_all(&stream).unwrap();
        c.flush().unwrap();
        drop(c);
        assert_eq!(info(&p).unwrap().kind, "doc");
        assert_eq!(lines(&document(&p).unwrap()), ["Diapositive 1", "Été", "à la mer", "", "Diapositive 2", "Fin", ""]);
    }
}
