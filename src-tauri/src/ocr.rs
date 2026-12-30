//! Texte des images (extension officielle `neoofix.ocr`, API `notes.ocr` et `notes.images`).
//!
//! La lecture est faite par Windows (`Windows.Media.Ocr`), sur l'ordinateur : l'image n'est
//! envoyée nulle part et rien n'est écrit sur le disque. Ailleurs que sous Windows, `read`
//! répond par un message clair.
//!
//! La logique (taille à donner à Windows, transparence, ordre des lignes, image du
//! presse-papiers, images à lire) est séparée des appels à Windows (`imp`) : c'est elle qui est testée.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::dictee::{Info, Problem};
use crate::images;
use crate::txt::Kind;

/// Images lisibles par Windows (pas le SVG, qui est un dessin).
const EXTS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff"];
/// Fichier choisi par l'utilisateur (scan, photo).
const MAX_FILE: u64 = 50 * 1024 * 1024;
/// Image du presse-papiers : pas compressée (un écran 8K fait 133 Mo).
#[cfg_attr(not(windows), allow(dead_code))]
const MAX_CLIPBOARD: usize = 200 * 1024 * 1024;
/// Images proposées à la recherche, au plus.
const MAX_IMAGES: usize = 5000;

/// Image à lire, choisie par l'interface.
#[derive(Deserialize, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Source {
    /// Image d'une note : `src` est le chemin écrit dans le bloc.
    Note { id: u64, src: String, root: Option<String> },
    File { path: String },
    /// Base64 ou adresse `data:`.
    Data { data: String },
    /// Capture d'écran, image copiée.
    Clipboard,
}

pub enum Input {
    File(PathBuf),
    Bytes(Vec<u8>),
    Clipboard,
}

#[derive(Serialize, Debug, Default, PartialEq)]
pub struct Text {
    /// Tout le texte ; une ligne vide sépare les paragraphes.
    pub text: String,
    /// Langue utilisée (« fr-FR »).
    pub lang: String,
}

/* ------------------------------ messages ------------------------------ */

fn problem(code: &'static str, message: impl Into<String>, page: Option<&'static str>) -> Problem {
    Problem { code, message: message.into(), page }
}

#[cfg_attr(windows, allow(dead_code))]
fn no_windows() -> Problem {
    problem("platform", "La lecture du texte des images est faite par Windows : elle n'existe pas sur ce système.", None)
}

#[cfg_attr(not(windows), allow(dead_code))]
fn no_language() -> Problem {
    problem(
        "language",
        "Windows ne sait pas encore lire le texte des images dans ta langue. Dans les Paramètres de Windows (Heure et langue › Langue et région), ajoute la langue, ou ouvre ses options et installe « Reconnaissance optique de caractères ».",
        Some("language"),
    )
}

/// Erreur de Windows (HRESULT) -> message.
#[cfg_attr(not(windows), allow(dead_code))]
fn from_hresult(code: i32, message: &str) -> Problem {
    match code as u32 {
        // WINCODEC_ERR_COMPONENTNOTFOUND, WINCODEC_ERR_UNKNOWNIMAGEFORMAT
        0x8898_2F50 | 0x8898_2F07 => problem("format", "Windows ne sait pas lire ce type d'image.", None),
        // autres erreurs WINCODEC : image coupée, abîmée…
        c if c & 0xFFFF_F000 == 0x8898_2000 => problem("format", "Cette image est abîmée ou incomplète.", None),
        0x800705B4 => problem("timeout", "Windows met trop de temps à lire cette image.", None),
        0x8007_000E => problem("memory", "Il n'y a pas assez de mémoire pour lire cette image.", None),
        _ => {
            let m = message.trim();
            let detail = if m.is_empty() { format!("0x{:08X}", code as u32) } else { m.to_string() };
            problem("other", format!("Windows n'a pas pu lire cette image : {detail}"), None)
        }
    }
}

/* ------------------------------ image donnée à Windows ------------------------------ */

/// Taille à donner à Windows : jamais plus que sa limite (`max` par côté) ni que 25 millions de
/// pixels (mémoire) ; les petites images (captures) sont agrandies, le texte y est mieux lu.
#[cfg_attr(not(windows), allow(dead_code))]
fn fit(w: u32, h: u32, max: u32) -> (u32, u32) {
    const AREA: f64 = 25_000_000.0;
    let (fw, fh) = (w.max(1) as f64, h.max(1) as f64);
    let (long, short) = (fw.max(fh), fw.min(fh));
    let limit = (max.max(1) as f64 / long).min((AREA / (fw * fh)).sqrt());
    // jusqu'à 3 fois plus grand pour une petite image, davantage pour une bande très fine
    let wish = (2000.0 / long).clamp(1.0, 3.0).max((40.0 / short).min(8.0));
    let k = wish.min(limit);
    let side = |v: f64| ((v * k).round() as u32).clamp(1, max.max(1));
    (side(fw), side(fh))
}

/// Pixels BGRA (transparence non mélangée) -> gris, posés sur du blanc ; sur du noir si ce qui
/// est visible est clair (texte blanc sur fond transparent, qui disparaîtrait sinon).
#[cfg_attr(not(windows), allow(dead_code))]
fn flatten(bgra: &[u8]) -> Vec<u8> {
    let grey = |p: &[u8]| (p[0] as u32 * 29 + p[1] as u32 * 150 + p[2] as u32 * 77) >> 8;
    let (mut seen, mut light, mut clear) = (0u64, 0u64, 0u64);
    for p in bgra.chunks_exact(4) {
        let a = p[3] as u64;
        seen += a;
        light += grey(p) as u64 * a;
        clear += (a < 128) as u64;
    }
    let count = (bgra.len() / 4) as u64;
    let on_black = clear * 4 > count && seen > 0 && light / seen > 160;
    let back = if on_black { 0 } else { 255 };
    bgra.chunks_exact(4)
        .map(|p| {
            let a = p[3] as u32;
            ((grey(p) * a + back * (255 - a)) / 255) as u8
        })
        .collect()
}

/// Image du presse-papiers au format CF_DIB -> fichier .bmp complet (en-tête de 14 octets ajouté).
#[cfg_attr(not(windows), allow(dead_code))]
fn dib_to_bmp(dib: &[u8]) -> Option<Vec<u8>> {
    let u32_at = |i: usize| Some(u32::from_le_bytes(dib.get(i..i + 4)?.try_into().ok()?));
    let u16_at = |i: usize| Some(u16::from_le_bytes(dib.get(i..i + 2)?.try_into().ok()?));
    let header = u32_at(0)? as usize;
    if !(40..=1024).contains(&header) {
        return None;
    }
    let bits = u16_at(14)?;
    // masques de couleurs écrits après un en-tête de 40 octets
    let masks = match (header, u32_at(16)?) {
        (40, 3) => 12,
        (40, 6) => 16,
        _ => 0,
    };
    let used = u32_at(32)? as usize;
    let palette = match (used, bits) {
        (0, 1..=8) => 1usize << bits,
        (n, _) => n,
    };
    let offset = header.checked_add(masks)?.checked_add(palette.checked_mul(4)?)?;
    if offset >= dib.len() {
        return None;
    }
    let mut out = Vec::with_capacity(dib.len() + 14);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&u32::try_from(dib.len() + 14).ok()?.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&u32::try_from(offset + 14).ok()?.to_le_bytes());
    out.extend_from_slice(dib);
    Some(out)
}

/// Vérifie une image avant de la donner à Windows.
fn check(bytes: &[u8]) -> Result<(), Problem> {
    if bytes.is_empty() {
        return Err(problem("format", "Cette image est vide.", None));
    }
    if images::sniff(bytes) == Some("svg") {
        return Err(problem("format", "Une image SVG est un dessin : son texte ne peut pas être lu comme celui d'une photo.", None));
    }
    Ok(())
}

fn load(path: &Path) -> Result<Vec<u8>, Problem> {
    let err = |e: std::io::Error| problem("file", format!("Impossible de lire l'image : {e}"), None);
    if fs::metadata(path).map_err(err)?.len() > MAX_FILE {
        return Err(problem("size", "Cette image est trop grande (50 Mo au plus).", None));
    }
    fs::read(path).map_err(err)
}

/* ------------------------------ ordre des lignes ------------------------------ */

/// Ligne lue par Windows, avec sa place dans l'image.
#[derive(Clone, Debug, PartialEq)]
struct Line {
    text: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

fn median(mut v: Vec<f64>) -> f64 {
    v.sort_by(f64::total_cmp);
    v.get(v.len() / 2).copied().unwrap_or(0.0)
}

/// Deux colonnes de texte côte à côte -> (gauche, droite). Un tableau (cellules courtes) n'est
/// pas coupé : il se lit rangée par rangée.
fn columns(lines: &[Line], h: f64) -> Option<(Vec<Line>, Vec<Line>)> {
    let mut l = lines.to_vec();
    l.sort_by(|a, b| a.x.total_cmp(&b.x));
    let mut right = f64::MIN;
    let mut best: Option<(f64, usize)> = None;
    for i in 1..l.len() {
        right = right.max(l[i - 1].x + l[i - 1].w);
        let gap = l[i].x - right;
        if gap >= h && best.map_or(true, |(g, _)| gap > g) {
            let (a, b) = l.split_at(i);
            let wide = |s: &[Line]| s.len() >= 3 && median(s.iter().map(|x| x.w).collect()) >= 10.0 * h;
            let span = |s: &[Line]| (s.iter().map(|x| x.y).fold(f64::MAX, f64::min), s.iter().map(|x| x.y + x.h).fold(f64::MIN, f64::max));
            if wide(a) && wide(b) {
                let ((a0, a1), (b0, b1)) = (span(a), span(b));
                if a1.min(b1) - a0.max(b0) >= 0.5 * (a1 - a0).min(b1 - b0) {
                    best = Some((gap, i));
                }
            }
        }
    }
    let (_, i) = best?;
    let r = l.split_off(i);
    Some((l, r))
}

/// Lignes d'un même rang (bouts séparés par Windows) réunies, de haut en bas.
fn rows(lines: &[Line]) -> Vec<Line> {
    let mut l = lines.to_vec();
    l.sort_by(|a, b| (a.y + a.h / 2.0).total_cmp(&(b.y + b.h / 2.0)));
    let mut out: Vec<Vec<Line>> = Vec::new();
    for x in l {
        let same = out.last().is_some_and(|r| {
            let f = &r[0];
            (f.y + f.h).min(x.y + x.h) - f.y.max(x.y) >= 0.5 * f.h.min(x.h)
        });
        match out.last_mut() {
            Some(r) if same => r.push(x),
            _ => out.push(vec![x]),
        }
    }
    out.into_iter()
        .map(|mut r| {
            r.sort_by(|a, b| a.x.total_cmp(&b.x));
            let (x, y) = (r[0].x, r.iter().map(|l| l.y).fold(f64::MAX, f64::min));
            let right = r.iter().map(|l| l.x + l.w).fold(f64::MIN, f64::max);
            let bottom = r.iter().map(|l| l.y + l.h).fold(f64::MIN, f64::max);
            Line { text: r.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join(" "), x, y, w: right - x, h: bottom - y }
        })
        .collect()
}

/// Blocs de lignes dans l'ordre de lecture : titre, colonne de gauche, colonne de droite, bas de page.
fn blocks(lines: Vec<Line>, h: f64, depth: usize) -> Vec<Vec<Line>> {
    if lines.len() < 6 || depth > 6 {
        return vec![rows(&lines)];
    }
    let join = |parts: Vec<Vec<Line>>| parts.into_iter().filter(|p| !p.is_empty()).flat_map(|p| blocks(p, h, depth + 1)).collect();
    if let Some((left, right)) = columns(&lines, h) {
        return join(vec![left, right]);
    }
    // un titre ou un bas de page sur toute la largeur cache les colonnes : on les met à part
    let mut l = lines;
    l.sort_by(|a, b| a.y.total_cmp(&b.y));
    let mut bottom = f64::MIN;
    let mut cuts = vec![0];
    for i in 1..l.len() {
        bottom = bottom.max(l[i - 1].y + l[i - 1].h);
        if l[i].y >= bottom {
            cuts.push(i);
        }
    }
    let ends: Vec<usize> = std::iter::once(l.len()).chain(cuts.iter().rev().take(6).copied()).collect();
    for &from in cuts.iter().take(12) {
        for &to in ends.iter().filter(|&&to| to >= from + 6) {
            if columns(&l[from..to], h).is_some() {
                let below = l.split_off(to);
                let middle = l.split_off(from);
                return join(vec![l, middle, below]);
            }
        }
    }
    vec![rows(&l)]
}

/// Chinois et japonais : Windows met une espace entre chaque caractère.
fn tidy(text: &str) -> String {
    let cjk = |c: char| matches!(c, '\u{3000}'..='\u{30FF}' | '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}' | '\u{FF00}'..='\u{FFEF}');
    let c: Vec<char> = text.trim().chars().collect();
    let keep = |i: usize| !(c[i] == ' ' && i > 0 && i + 1 < c.len() && cjk(c[i - 1]) && cjk(c[i + 1]));
    (0..c.len()).filter(|&i| keep(i)).map(|i| c[i]).collect()
}

/// Lignes de Windows -> texte : bon ordre, une ligne vide entre les paragraphes.
/// `straight` : faux si le texte est penché (les rectangles ne disent plus l'ordre, on garde celui de Windows).
#[cfg_attr(not(windows), allow(dead_code))]
fn arrange(lines: Vec<Line>, straight: bool) -> String {
    let lines: Vec<Line> = lines.into_iter().map(|l| Line { text: tidy(&l.text), ..l }).filter(|l| !l.text.is_empty()).collect();
    if !straight || lines.len() > 5000 {
        return lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join("\n");
    }
    let h = median(lines.iter().map(|l| l.h).collect()).max(1.0);
    let mut out = String::new();
    for block in blocks(lines, h, 0) {
        let mut bottom: Option<f64> = None;
        for l in block {
            if !out.is_empty() {
                out.push('\n');
                if bottom.map_or(true, |b| l.y - b > 1.3 * h) {
                    out.push('\n');
                }
            }
            out.push_str(&l.text);
            bottom = Some(l.y + l.h);
        }
    }
    out
}

/* ------------------------------ images à chercher ------------------------------ */

/// Note qui montre l'image.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ImageNote {
    /// Note connue de Notes ; sinon un fichier du projet (`path`).
    pub id: Option<u64>,
    pub path: Option<String>,
    pub title: String,
    /// Chemin écrit dans le bloc.
    pub src: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Image {
    pub path: String,
    pub name: String,
    /// Date de modification (ms) : une image changée doit être relue.
    pub stamp: u64,
    pub size: u64,
    pub note: Option<ImageNote>,
}

#[derive(Serialize, Debug, Default)]
pub struct Images {
    pub images: Vec<Image>,
    /// Images laissées de côté : elles sont peut-être à une note verrouillée du projet.
    pub locked: usize,
    /// Il y en a plus que la limite.
    pub cut: bool,
}

/// Note en clair de Notes (jamais une note verrouillée : `main.rs` les saute).
pub struct Known {
    pub id: u64,
    pub path: Option<PathBuf>,
    pub title: String,
    /// Dossier de référence des chemins d'images.
    pub base: PathBuf,
    pub images: Vec<String>,
}

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}

/// « a/b/../images/x.png » -> « a/images/x.png », sans toucher au disque.
fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir if matches!(out.components().next_back(), Some(Component::Normal(_))) => {
                out.pop();
            }
            c => out.push(c),
        }
    }
    out
}

/// Clé pour comparer deux chemins (sous Windows, sans tenir compte des majuscules).
fn key(p: &Path) -> String {
    let s = normalize(p).to_string_lossy().into_owned();
    if cfg!(windows) { s.to_lowercase() } else { s }
}

/// Images des notes (`known`) et du projet ouvert (`root`), chacune une fois.
///
/// Une note verrouillée ne dit pas quelles images elle contient : s'il y en a une dans le projet,
/// les images qu'aucune note en clair ne montre sont laissées de côté (`locked`).
pub fn list(known: &[Known], root: Option<&Path>) -> Images {
    let mut out = Images::default();
    let root = root.filter(|r| r.is_dir()).map(normalize);
    let mut files = Vec::new();
    if let Some(r) = &root {
        crate::project::walk(r, 0, &mut files);
        files.sort();
    }
    // nom -> fichier : pour les « ![[photo.png]] » d'Obsidian, rangées n'importe où dans le projet
    let mut by_name: HashMap<String, PathBuf> = HashMap::new();
    for p in files.iter().filter(|p| EXTS.contains(&ext_of(p).as_str())) {
        let name = p.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
        by_name.entry(name).or_insert_with(|| p.clone());
    }
    let find = |src: &str, base: &Path| -> Option<PathBuf> {
        let in_root = root.as_deref().filter(|r| base.starts_with(r));
        // à côté de la note d'abord ; dans le projet, d'après les fichiers déjà listés (rapide)
        let p = images::resolve(src, base, None).or_else(|| {
            in_root?;
            let decoded = images::percent_decode(src);
            by_name.get(&Path::new(&decoded).file_name()?.to_string_lossy().to_lowercase()).cloned()
        })?;
        EXTS.contains(&ext_of(&p).as_str()).then(|| normalize(&p))
    };
    let mut seen = HashSet::new();
    let mut add = |out: &mut Images, p: &Path, note: Option<ImageNote>| {
        if seen.contains(&key(p)) {
            return;
        }
        let Ok(m) = fs::metadata(p) else { return };
        if !m.is_file() || m.len() == 0 || m.len() > MAX_FILE {
            return;
        }
        if out.images.len() >= MAX_IMAGES {
            out.cut = true;
            return;
        }
        seen.insert(key(p));
        out.images.push(Image {
            path: p.to_string_lossy().into_owned(),
            name: p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            stamp: m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0),
            size: m.len(),
            note,
        });
    };
    for n in known {
        for src in &n.images {
            if let Some(p) = find(src, &n.base) {
                let path = n.path.as_ref().map(|p| p.to_string_lossy().into_owned());
                add(&mut out, &p, Some(ImageNote { id: Some(n.id), path, title: n.title.clone(), src: src.clone() }));
            }
        }
    }
    // notes du projet jamais ouvertes dans Notes
    let opened: HashSet<String> = known.iter().filter_map(|n| n.path.as_deref()).map(key).collect();
    for p in files.iter().filter(|p| ["md", "markdown", "txt"].contains(&ext_of(p).as_str())).take(5000) {
        if opened.contains(&key(p)) || !crate::project::read_small(p).is_some_and(|t| t.contains("![") || t.contains("[IMAGE:")) {
            continue;
        }
        let Ok(l) = crate::store::read_file(p, false) else { continue };
        let Some(base) = p.parent() else { continue };
        for src in l.blocks.iter().filter(|b| b.kind == Kind::Img).filter_map(|b| b.img.as_ref()) {
            if let Some(img) = find(src, base) {
                let note = ImageNote { id: None, path: Some(p.to_string_lossy().into_owned()), title: l.title.clone(), src: src.clone() };
                add(&mut out, &img, Some(note));
            }
        }
    }
    // images du projet qu'aucune note ne montre
    let sealed = files.iter().any(|p| crate::store::is_sealed_path(p));
    let listed: HashSet<String> = out.images.iter().map(|i| key(Path::new(&i.path))).collect();
    for p in files.iter().filter(|p| EXTS.contains(&ext_of(p).as_str())) {
        if !sealed {
            add(&mut out, p, None);
        } else if !listed.contains(&key(p)) {
            out.locked += 1;
        }
    }
    out
}

/* ------------------------------ Windows ------------------------------ */

pub fn info() -> Info {
    imp::info()
}

/// Lit le texte d'une image. Peut durer quelques secondes : à appeler hors du fil de la fenêtre.
pub fn read(input: Input, lang: Option<&str>) -> Result<Text, Problem> {
    let bytes = match input {
        Input::File(p) => load(&p)?,
        Input::Bytes(b) => b,
        Input::Clipboard => imp::clipboard()?.ok_or_else(|| {
            problem("empty", "Il n'y a pas d'image dans le presse-papiers. Fais d'abord une capture d'écran avec Win + Maj + S.", None)
        })?,
    };
    check(&bytes)?;
    imp::read(bytes, lang)
}

#[cfg(windows)]
pub use imp::clipboard_text;

#[cfg(windows)]
mod imp {
    use std::sync::Mutex;

    use ::windows::core::{w, HSTRING};
    use ::windows::Globalization::Language;
    use ::windows::Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapInterpolationMode, BitmapPixelFormat, BitmapTransform, ColorManagementMode, ExifOrientationMode, SoftwareBitmap,
    };
    use ::windows::Media::Ocr::OcrEngine;
    use ::windows::Storage::Streams::{DataWriter, IBuffer, InMemoryRandomAccessStream};
    use ::windows::Win32::Foundation::HGLOBAL;
    use ::windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard, RegisterClipboardFormatW};
    use ::windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    use super::{arrange, dib_to_bmp, fit, flatten, from_hresult, no_language, problem, Info, Line, Problem, Text, MAX_CLIPBOARD};
    use crate::dictee::{keep_mta, pick_language, wait_winrt, Lang};

    /// Une image à la fois : la mémoire reste raisonnable.
    static BUSY: Mutex<()> = Mutex::new(());

    /// Erreur de Windows, ou problème déjà expliqué.
    struct Fail(Problem);
    impl From<::windows::core::Error> for Fail {
        fn from(e: ::windows::core::Error) -> Fail {
            Fail(from_hresult(e.code().0, &e.message()))
        }
    }

    /// Fait `f` dans un fil neuf : ceux de Tauri peuvent être réservés à l'interface (STA).
    fn in_thread<T: Send + 'static>(f: impl FnOnce() -> Result<T, Fail> + Send + 'static) -> Result<T, Problem> {
        std::thread::spawn(move || {
            keep_mta();
            f().map_err(|e| e.0)
        })
        .join()
        .unwrap_or_else(|_| Err(from_hresult(0x8000_FFFF_u32 as i32, "erreur interne")))
    }

    fn languages() -> ::windows::core::Result<Vec<Lang>> {
        let list = OcrEngine::AvailableRecognizerLanguages()?;
        let mut out = Vec::new();
        for i in 0..list.Size()? {
            let l = list.GetAt(i)?;
            out.push(Lang { tag: l.LanguageTag()?.to_string(), name: l.DisplayName()?.to_string() });
        }
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(out)
    }

    pub fn info() -> Info {
        let (languages, problem) = match in_thread(|| Ok(languages()?)) {
            Ok(l) if l.is_empty() => (l, Some(no_language())),
            Ok(l) => (l, None),
            Err(p) => (Vec::new(), Some(p)),
        };
        Info { platform: "windows", supported: true, languages, problem }
    }

    /// Moteur de lecture : la langue demandée, sinon celles du compte Windows, sinon la première installée.
    fn engine(lang: Option<&str>) -> Result<OcrEngine, Fail> {
        let available = languages()?;
        if available.is_empty() {
            return Err(Fail(no_language()));
        }
        let create = |tag: &str| OcrEngine::TryCreateFromLanguage(&Language::CreateLanguage(&HSTRING::from(tag))?);
        if let Some(wanted) = lang.map(str::trim).filter(|l| !l.is_empty()) {
            let tag = pick_language(Some(wanted), &available).ok_or_else(|| Fail(no_language()))?;
            return create(&tag).map_err(|_| Fail(no_language()));
        }
        // `Err` ici : aucune langue du compte n'a la lecture de texte
        if let Ok(e) = OcrEngine::TryCreateFromUserProfileLanguages() {
            return Ok(e);
        }
        let tag = pick_language(None, &available).unwrap_or_else(|| available[0].tag.clone());
        create(&tag).map_err(|_| Fail(no_language()))
    }

    fn buffer(bytes: &[u8]) -> ::windows::core::Result<IBuffer> {
        let w = DataWriter::new()?;
        w.WriteBytes(bytes)?;
        w.DetachBuffer()
    }

    /// Décode l'image à la bonne taille, sans transparence, en niveaux de gris.
    fn bitmap(bytes: Vec<u8>, max: u32) -> Result<SoftwareBitmap, Fail> {
        let stream = InMemoryRandomAccessStream::new()?;
        let data = buffer(&bytes)?;
        drop(bytes);
        wait_winrt!(stream.WriteAsync(&data)?, 20)?;
        drop(data);
        stream.Seek(0)?;
        let decoder = wait_winrt!(BitmapDecoder::CreateAsync(&stream)?, 20)?;
        let (w, h) = (decoder.PixelWidth()?, decoder.PixelHeight()?);
        if w == 0 || h == 0 {
            return Err(Fail(problem("format", "Cette image est vide.", None)));
        }
        if w as u64 * h as u64 > 400_000_000 {
            return Err(Fail(problem("size", "Cette image a trop de pixels pour être lue.", None)));
        }
        let (sw, sh) = fit(w, h, max);
        let transform = BitmapTransform::new()?;
        transform.SetScaledWidth(sw)?;
        transform.SetScaledHeight(sh)?;
        // « Fant » pour réduire sans perdre de traits, « Cubic » pour agrandir
        transform.SetInterpolationMode(if sw > w { BitmapInterpolationMode::Cubic } else { BitmapInterpolationMode::Fant })?;
        let pixels = wait_winrt!(
            decoder.GetPixelDataTransformedAsync(
                BitmapPixelFormat::Bgra8,
                BitmapAlphaMode::Straight,
                &transform,
                ExifOrientationMode::RespectExifOrientation,
                ColorManagementMode::DoNotColorManage,
            )?,
            60
        )?;
        // photo tournée (Exif) : la taille est donnée avant de tourner, les pixels arrivent après
        let turned = decoder.OrientedPixelWidth()? != w;
        let (ow, oh) = if turned { (sh, sw) } else { (sw, sh) };
        let raw = pixels.DetachPixelData()?;
        if raw.len() as u64 != ow as u64 * oh as u64 * 4 {
            return Err(Fail(problem("format", "Windows a mal décodé cette image.", None)));
        }
        let grey = flatten(&raw);
        drop(raw);
        Ok(SoftwareBitmap::CreateCopyFromBuffer(&buffer(&grey)?, BitmapPixelFormat::Gray8, ow as i32, oh as i32)?)
    }

    fn recognize(bytes: Vec<u8>, lang: Option<&str>) -> Result<Text, Fail> {
        let engine = engine(lang)?;
        let image = bitmap(bytes, OcrEngine::MaxImageDimension()?)?;
        let result = wait_winrt!(engine.RecognizeAsync(&image)?, 60)?;
        // angle absent (null, donc `Err`) : texte droit
        let angle = result.TextAngle().and_then(|a| a.Value()).unwrap_or(0.0);
        let mut lines = Vec::new();
        for l in result.Lines()? {
            let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
            for w in l.Words()? {
                let r = w.BoundingRect()?;
                x0 = x0.min(r.X as f64);
                y0 = y0.min(r.Y as f64);
                x1 = x1.max((r.X + r.Width) as f64);
                y1 = y1.max((r.Y + r.Height) as f64);
            }
            if x1 > x0 {
                lines.push(Line { text: l.Text()?.to_string(), x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
            }
        }
        let lang = engine.RecognizerLanguage()?.LanguageTag()?.to_string();
        Ok(Text { text: arrange(lines, angle.abs() < 5.0), lang })
    }

    pub fn read(bytes: Vec<u8>, lang: Option<&str>) -> Result<Text, Problem> {
        let lang = lang.map(str::to_string);
        let _one = BUSY.lock().unwrap_or_else(|e| e.into_inner());
        in_thread(move || recognize(bytes, lang.as_deref()))
    }

    /// Ferme le presse-papiers quoi qu'il arrive : les autres applications en ont besoin.
    struct Opened;
    impl Drop for Opened {
        fn drop(&mut self) {
            // SAFETY : ouvert par ce fil (voir `clipboard`)
            let _ = unsafe { CloseClipboard() };
        }
    }

    /// Octets d'un format du presse-papiers (None s'il n'y est pas).
    fn clipboard_bytes(format: u32) -> Option<Vec<u8>> {
        // SAFETY : le presse-papiers est ouvert par ce fil pendant tout l'appel ; le bloc de
        // mémoire reste à Windows, il est seulement recopié tant qu'il est verrouillé.
        unsafe {
            let mem = HGLOBAL(GetClipboardData(format).ok()?.0);
            let len = GlobalSize(mem);
            if len == 0 || len > MAX_CLIPBOARD {
                return None;
            }
            let ptr = GlobalLock(mem) as *const u8;
            if ptr.is_null() {
                return None;
            }
            let out = std::slice::from_raw_parts(ptr, len).to_vec();
            let _ = GlobalUnlock(mem);
            Some(out)
        }
    }

    /// Ouvre le presse-papiers ; une autre application peut l'avoir ouvert un instant.
    fn open_clipboard() -> Option<Opened> {
        for _ in 0..10 {
            // SAFETY : pas de fenêtre propriétaire ; fermé par `Opened`
            if unsafe { OpenClipboard(None) }.is_ok() {
                return Some(Opened);
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        None
    }

    /// Texte du presse-papiers (lien de partage).
    pub fn clipboard_text() -> Option<String> {
        const CF_UNICODETEXT: u32 = 13;
        let _opened = open_clipboard()?;
        let bytes = clipboard_bytes(CF_UNICODETEXT)?;
        let wide: Vec<u16> = bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|c| *c != 0).take(20_000).collect();
        Some(String::from_utf16_lossy(&wide))
    }

    /// Image du presse-papiers (fichier PNG ou BMP complet). Tout se fait dans le fil appelant.
    pub fn clipboard() -> Result<Option<Vec<u8>>, Problem> {
        const CF_DIB: u32 = 8;
        let Some(_opened) = open_clipboard() else {
            return Err(problem("clipboard", "Le presse-papiers est occupé par une autre application : réessaie.", None));
        };
        // SAFETY : chaîne constante terminée par un zéro
        let png = unsafe { RegisterClipboardFormatW(w!("PNG")) };
        if let Some(b) = Some(png).filter(|f| *f != 0).and_then(clipboard_bytes).filter(|b| b.starts_with(b"\x89PNG")) {
            return Ok(Some(b));
        }
        Ok(clipboard_bytes(CF_DIB).and_then(|d| dib_to_bmp(&d)))
    }
}

#[cfg(not(windows))]
mod imp {
    use super::{no_windows, Info, Problem, Text};

    pub fn info() -> Info {
        Info { platform: if cfg!(target_os = "macos") { "macos" } else { "linux" }, supported: false, languages: Vec::new(), problem: Some(no_windows()) }
    }

    pub fn read(_: Vec<u8>, _: Option<&str>) -> Result<Text, Problem> {
        Err(no_windows())
    }

    pub fn clipboard() -> Result<Option<Vec<u8>>, Problem> {
        Err(no_windows())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n0000";

    fn l(text: &str, x: f64, y: f64, w: f64) -> Line {
        Line { text: text.into(), x, y, w, h: 20.0 }
    }

    #[test]
    fn taille_pour_windows() {
        assert_eq!(fit(800, 600, 10_000), (2000, 1500)); // capture agrandie
        assert_eq!(fit(300, 100, 10_000), (900, 300)); // jamais plus de 3 fois
        assert_eq!(fit(2400, 1200, 10_000), (2400, 1200)); // assez grande : telle quelle
        assert_eq!(fit(4000, 1000, 2600), (2600, 650)); // limite de Windows
        let (w, h) = fit(12_000, 9000, 10_000);
        assert!(w as u64 * h as u64 <= 25_100_000 && w > 5000);
        assert_eq!(fit(600, 12, 10_000), (2000, 40)); // bande très fine
        let (w, h) = fit(50_000, 1, 10_000);
        assert_eq!((w, h), (10_000, 1));
        assert_eq!(fit(0, 0, 0), (1, 1));
    }

    #[test]
    fn transparence() {
        // noir sur transparent : posé sur du blanc
        assert_eq!(flatten(&[0, 0, 0, 255, 0, 0, 0, 0]), [0, 255]);
        // blanc sur transparent : posé sur du noir
        assert_eq!(flatten(&[255, 255, 255, 255, 0, 0, 0, 0, 0, 0, 0, 0]), [255, 0, 0]);
        // image opaque claire : rien ne change
        assert_eq!(flatten(&[255, 255, 255, 255, 10, 10, 10, 255]), [255, 10]);
        assert!(flatten(&[]).is_empty());
    }

    #[test]
    fn presse_papiers() {
        let dib = |header: u32, bits: u16, compression: u32, used: u32, more: usize| {
            let mut d = vec![0u8; header as usize + more];
            d[0..4].copy_from_slice(&header.to_le_bytes());
            d[14..16].copy_from_slice(&bits.to_le_bytes());
            d[16..20].copy_from_slice(&compression.to_le_bytes());
            d[32..36].copy_from_slice(&used.to_le_bytes());
            d
        };
        let offset = |d: &[u8]| dib_to_bmp(d).map(|b| u32::from_le_bytes(b[10..14].try_into().unwrap()));
        assert_eq!(offset(&dib(40, 32, 0, 0, 16)), Some(54));
        assert_eq!(offset(&dib(40, 32, 3, 0, 28)), Some(66)); // masques de couleurs
        assert_eq!(offset(&dib(40, 8, 0, 0, 1100)), Some(54 + 1024)); // palette complète
        assert_eq!(offset(&dib(40, 8, 0, 2, 20)), Some(54 + 8));
        assert_eq!(offset(&dib(124, 32, 3, 0, 16)), Some(138));
        let b = dib_to_bmp(&dib(40, 32, 0, 0, 16)).unwrap();
        assert_eq!((&b[..2], b.len(), u32::from_le_bytes(b[2..6].try_into().unwrap())), (&b"BM"[..], 70, 70));
        // abîmé : refusé, jamais de plantage
        assert_eq!(dib_to_bmp(&[]), None);
        assert_eq!(dib_to_bmp(&dib(40, 32, 0, 0, 0)), None);
        assert_eq!(dib_to_bmp(&dib(40, 32, 0, u32::MAX, 16)), None);
        assert_eq!(dib_to_bmp(&[12, 0, 0, 0, 1, 1]), None);
    }

    #[test]
    fn lignes_dans_l_ordre() {
        // bouts d'une même ligne réunis, paragraphes séparés
        let t = arrange(vec![l("euros", 300.0, 11.0, 60.0), l("Deuxième ligne", 10.0, 36.0, 200.0), l("Total : 12", 10.0, 10.0, 150.0), l("Autre paragraphe", 10.0, 110.0, 200.0)], true);
        assert_eq!(t, "Total : 12 euros\nDeuxième ligne\n\nAutre paragraphe");
        // texte penché : ordre de Windows gardé
        assert_eq!(arrange(vec![l("b", 0.0, 50.0, 9.0), l("a", 0.0, 0.0, 9.0)], false), "b\na");
        assert_eq!(arrange(vec![], true), "");
        assert_eq!(arrange(vec![l("  ", 0.0, 0.0, 9.0)], true), "");
        assert_eq!(tidy("日 本 語 OK là"), "日本語 OK là");
    }

    #[test]
    fn colonnes_et_tableaux() {
        // titre sur toute la largeur, puis deux colonnes : la gauche en entier, puis la droite
        let mut v = vec![l("Grand titre de la page", 10.0, 0.0, 600.0)];
        for i in 0..4 {
            let y = 40.0 + 25.0 * i as f64;
            v.push(l(&format!("droite {i}"), 340.0, y, 270.0));
            v.push(l(&format!("gauche {i}"), 10.0, y, 280.0));
        }
        v.push(l("Bas de page", 10.0, 160.0, 600.0));
        let t = arrange(v, true).replace("\n\n", "\n");
        assert_eq!(t, "Grand titre de la page\ngauche 0\ngauche 1\ngauche 2\ngauche 3\ndroite 0\ndroite 1\ndroite 2\ndroite 3\nBas de page");
        // tableau (cellules courtes) : rangée par rangée
        let mut v = Vec::new();
        for i in 0..4 {
            v.push(l(&format!("{i} €"), 400.0, 25.0 * i as f64, 60.0));
            v.push(l(&format!("Article {i}"), 10.0, 25.0 * i as f64, 90.0));
        }
        assert_eq!(arrange(v, true), "Article 0 0 €\nArticle 1 1 €\nArticle 2 2 €\nArticle 3 3 €");
        // beaucoup de lignes : reste rapide
        let v: Vec<Line> = (0..3000).map(|i| l("x", (i % 7) as f64 * 100.0, (i / 7) as f64 * 25.0, 50.0)).collect();
        let t0 = std::time::Instant::now();
        assert_eq!(arrange(v, true).lines().count(), 429);
        assert!(t0.elapsed().as_secs() < 5);
    }

    #[test]
    fn messages() {
        assert_eq!(from_hresult(0x8898_2F50_u32 as i32, "").code, "format");
        assert_eq!(from_hresult(0x8898_2F60_u32 as i32, "").message, "Cette image est abîmée ou incomplète.");
        assert!(from_hresult(0x8000_4005_u32 as i32, "").message.contains("0x80004005"));
        assert_eq!(no_language().page, Some("language"));
        assert!(check(b"<svg xmlns=\"\"/>").is_err() && check(b"").is_err() && check(PNG).is_ok());
        let s: Source = serde_json::from_str(r#"{"kind":"note","id":3,"src":"images/x.png","root":null}"#).unwrap();
        assert!(matches!(s, Source::Note { id: 3, .. }));
        assert!(matches!(serde_json::from_str(r#"{"kind":"clipboard"}"#).unwrap(), Source::Clipboard));
        #[cfg(not(windows))]
        assert_eq!(read(Input::Bytes(PNG.to_vec()), None).unwrap_err().code, "platform");
    }

    #[test]
    fn images_a_lire() {
        let d = std::env::temp_dir().join(format!("notes-ocr-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        let proj = d.join("Projet n° 1");
        for s in ["Cours", "images", "Pièces jointes"] {
            fs::create_dir_all(proj.join(s)).unwrap();
        }
        for f in ["images/ouverte.png", "Pièces jointes/schéma été.png", "images/seule.jpg", "images/dessin.svg"] {
            fs::write(proj.join(f), PNG).unwrap();
        }
        fs::write(proj.join("images/vide.png"), b"").unwrap();
        fs::write(proj.join("Cours/fichier.md"), "# Cours\n\n![[schéma été.png]]\n\n![x](https://exemple.fr/a.png)\n").unwrap();
        fs::write(proj.join("Cours/ouverte.md"), "![](../images/ouverte.png)\n").unwrap();
        let known = [Known {
            id: 7,
            path: Some(proj.join("Cours/ouverte.md")),
            title: "Ouverte".into(),
            base: proj.join("Cours"),
            images: vec!["../images/ouverte.png".into(), "absente.png".into()],
        }];
        let r = list(&known, Some(&proj));
        let names: Vec<&str> = r.images.iter().map(|i| i.name.as_str()).collect();
        assert_eq!(names, ["ouverte.png", "schéma été.png", "seule.jpg"]);
        assert_eq!(r.images[0].note.as_ref().map(|n| (n.id, n.src.as_str())), Some((Some(7), "../images/ouverte.png")));
        assert_eq!(r.images[1].note.as_ref().map(|n| (n.id, n.title.as_str())), Some((None, "fichier")));
        assert!(r.images[2].note.is_none() && r.images.iter().all(|i| i.stamp > 0 && !i.path.contains("..")));
        assert_eq!((r.locked, r.cut), (0, false));
        // une note verrouillée dans le projet : les images sans note connue sont laissées de côté
        fs::write(proj.join(format!("Secret.{}", crate::chiffre::EXT)), b"NOTES-VERROU").unwrap();
        let r = list(&known, Some(&proj));
        assert_eq!(r.images.len(), 2);
        assert!(r.images.iter().all(|i| i.name != "seule.jpg"));
        assert_eq!(r.locked, 2); // seule.jpg et vide.png
        // sans projet : seulement les images des notes
        assert_eq!(list(&known, None).images.len(), 1);
        assert_eq!(list(&[], Some(&d.join("absent"))).images.len(), 0);
        fs::remove_dir_all(&d).unwrap();
    }
}
