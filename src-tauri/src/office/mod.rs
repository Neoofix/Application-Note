//! Documents Microsoft Office et RTF.
//!
//! Principe : un document Word, Excel ou PowerPoint est une archive zip de fichiers XML.
//! Notes n'affiche que ce qu'il sait modifier (texte, mise en forme simple, listes,
//! tableaux, cellules) et, à l'enregistrement, recopie **tel quel** tout le reste :
//! images, en-têtes, styles, formules, graphiques, animations…
//! Chaque bloc garde l'adresse de l'élément d'origine (`Block.src`) ; un élément dont le
//! contenu n'a pas changé est recopié octet pour octet depuis la copie de l'original.
//!
//! Les anciens formats (.doc, .xls) sont seulement lus : « Enregistrer » crée un .docx / .xlsx.

pub mod docx;
pub mod legacy;
pub mod pptx;
pub mod rtf;
pub mod xlsx;

use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read, Write};
use std::path::Path;

use crate::txt::{Block, Run};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Docx,
    Xlsx,
    Pptx,
    Rtf,
    Doc,
    Xls,
    Ppt,
}

impl Format {
    pub fn of(path: &Path) -> Option<Format> {
        let ext = path.extension()?.to_string_lossy().to_ascii_lowercase();
        Format::from_ext(&ext)
    }
    pub fn from_ext(ext: &str) -> Option<Format> {
        Some(match ext {
            "docx" | "docm" => Format::Docx,
            "xlsx" | "xlsm" => Format::Xlsx,
            "pptx" | "pptm" => Format::Pptx,
            "rtf" => Format::Rtf,
            "doc" => Format::Doc,
            "xls" => Format::Xls,
            "ppt" => Format::Ppt,
            _ => return None,
        })
    }
    /// Format moderne vers lequel un ancien fichier est converti.
    pub fn converted(self) -> Option<&'static str> {
        match self {
            Format::Doc => Some("docx"),
            Format::Xls => Some("xlsx"),
            _ => None,
        }
    }
}

/// Résultat de la lecture d'un document.
#[derive(Debug, Default)]
pub struct Opened {
    pub blocks: Vec<Block>,
    /// Ouvert en lecture seule (contenu que Notes ne sait pas réécrire sans risque).
    pub readonly: bool,
    /// Message affiché au-dessus du document.
    pub notice: Option<String>,
}

/// Présentation PowerPoint vierge servant de modèle aux nouvelles présentations.
const VIERGE_PPTX: &[u8] = include_bytes!("vierge.pptx");

/// Taille maximale d'un document Office ouvert.
pub const MAX_OFFICE: u64 = 200 * 1024 * 1024;

pub fn read(fmt: Format, bytes: &[u8]) -> Result<Opened, String> {
    if is_cfb(bytes) && matches!(fmt, Format::Docx | Format::Xlsx | Format::Pptx) {
        return Err("ce document est protégé par un mot de passe".into());
    }
    let mut opened = match fmt {
        Format::Docx => docx::read(bytes)?,
        Format::Xlsx => xlsx::read(bytes)?,
        Format::Pptx => pptx::read(bytes)?,
        Format::Rtf => rtf::read(bytes)?,
        Format::Doc => legacy::read_doc(bytes)?,
        Format::Xls => legacy::read_xls(bytes)?,
        Format::Ppt => {
            return Err("les présentations PowerPoint 97-2003 (.ppt) ne sont pas prises en charge : \
                        ouvre-la dans PowerPoint et enregistre-la en .pptx"
                .into())
        }
    };
    crate::txt::sanitize_blocks(&mut opened.blocks);
    Ok(opened)
}

/// Écrit les blocs dans le format demandé. `base` est la copie du fichier d'origine :
/// ce qui n'a pas changé en est recopié. Sans `base`, un document neuf est créé.
pub fn write(fmt: Format, base: Option<&[u8]>, blocks: &[Block]) -> Result<Vec<u8>, String> {
    // tâches et images de Notes : écrites comme du texte
    let blocks = &crate::txt::for_office(blocks)[..];
    match fmt {
        Format::Docx => match base {
            Some(b) => docx::write(b, blocks),
            None => docx::create(blocks),
        },
        Format::Xlsx => match base {
            Some(b) => xlsx::write(b, blocks),
            None => xlsx::create(blocks),
        },
        Format::Pptx => match base {
            Some(b) => pptx::write(b, blocks),
            // présentation neuve : modèle vierge (une diapositive titre + sous-titre)
            None => pptx::write(VIERGE_PPTX, blocks),
        },
        Format::Rtf => Ok(rtf::write(blocks)),
        Format::Doc | Format::Xls | Format::Ppt => {
            Err("Notes ne sait pas écrire dans les anciens formats Office.".into())
        }
    }
}

fn is_cfb(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])
}

/* ---------------------------- archives zip ---------------------------- */

pub(crate) struct Package {
    zip: zip::ZipArchive<Cursor<Vec<u8>>>,
}

impl Package {
    pub fn open(bytes: &[u8]) -> Result<Package, String> {
        let zip = zip::ZipArchive::new(Cursor::new(bytes.to_vec()))
            .map_err(|_| "ce fichier est abîmé ou n'est pas un document Office".to_string())?;
        Ok(Package { zip })
    }

    pub fn has(&self, name: &str) -> bool {
        self.zip.index_for_name(name).is_some()
    }

    pub fn text(&mut self, name: &str) -> Result<String, String> {
        self.opt_text(name)?.ok_or_else(|| format!("partie « {name} » introuvable dans le document"))
    }

    pub fn opt_text(&mut self, name: &str) -> Result<Option<String>, String> {
        let mut f = match self.zip.by_name(name) {
            Ok(f) => f,
            Err(_) => return Ok(None),
        };
        if f.size() > 300 * 1024 * 1024 {
            return Err("le document est trop gros".into());
        }
        let mut buf = Vec::new();
        f.read_to_end(&mut buf).map_err(|e| format!("lecture impossible : {e}"))?;
        let text = match String::from_utf8(buf) {
            Ok(t) => t,
            Err(e) => {
                // quelques outils écrivent le XML en UTF-16
                let b = e.into_bytes();
                match encoding_rs::Encoding::for_bom(&b) {
                    Some((enc, bom)) => enc.decode_without_bom_handling(&b[bom..]).0.into_owned(),
                    None => return Err(format!("« {name} » n'est pas lisible")),
                }
            }
        };
        Ok(Some(text.trim_start_matches('\u{feff}').to_string()))
    }

    /// Relations d'une partie : Id -> (type, cible résolue, externe ?).
    pub fn rels(&mut self, part: &str) -> Result<Rels, String> {
        let (dir, file) = match part.rfind('/') {
            Some(i) => (&part[..i], &part[i + 1..]),
            None => ("", part),
        };
        let rels_name = if dir.is_empty() { format!("_rels/{file}.rels") } else { format!("{dir}/_rels/{file}.rels") };
        let mut rels = Rels { name: rels_name.clone(), list: Vec::new() };
        let Some(xml) = self.opt_text(&rels_name)? else { return Ok(rels) };
        let doc = parse(&xml)?;
        for r in doc.root_element().children().filter(|n| n.has_tag_name_local("Relationship")) {
            let id = r.attribute("Id").unwrap_or_default().to_string();
            let ty = r.attribute("Type").unwrap_or_default().to_string();
            let target = r.attribute("Target").unwrap_or_default().to_string();
            let external = r.attribute("TargetMode").is_some_and(|m| m.eq_ignore_ascii_case("External"));
            let resolved = if external { target.clone() } else { resolve(dir, &target) };
            rels.list.push(Rel { id, ty, target: resolved, external });
        }
        Ok(rels)
    }

    /// Recopie l'archive en remplaçant / ajoutant / retirant des parties.
    /// Les parties inchangées sont recopiées sans être décompressées.
    pub fn rewrite(
        mut self,
        replace: &HashMap<String, Vec<u8>>,
        remove: &HashSet<String>,
        add: &[(String, Vec<u8>)],
    ) -> Result<Vec<u8>, String> {
        let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let err = |e: zip::result::ZipError| format!("écriture du document impossible : {e}");
        for i in 0..self.zip.len() {
            let name = self.zip.by_index_raw(i).map_err(err)?.name().map_err(err)?.to_string();
            if remove.contains(&name) {
                continue;
            }
            if let Some(data) = replace.get(&name) {
                out.start_file(name.as_str(), opts).map_err(err)?;
                out.write_all(data).map_err(|e| e.to_string())?;
            } else {
                let f = self.zip.by_index_raw(i).map_err(err)?;
                out.raw_copy_file(f).map_err(err)?;
            }
        }
        for (name, data) in add {
            out.start_file(name.as_str(), opts).map_err(err)?;
            out.write_all(data).map_err(|e| e.to_string())?;
        }
        Ok(out.finish().map_err(err)?.into_inner())
    }
}

/// Crée une archive neuve à partir de (nom, contenu).
pub(crate) fn new_package(parts: &[(&str, String)]) -> Result<Vec<u8>, String> {
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    for (name, data) in parts {
        out.start_file(*name, opts).map_err(|e| e.to_string())?;
        out.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    }
    Ok(out.finish().map_err(|e| e.to_string())?.into_inner())
}

pub(crate) struct Rel {
    pub id: String,
    pub ty: String,
    pub target: String,
    pub external: bool,
}

pub(crate) struct Rels {
    pub name: String,
    pub list: Vec<Rel>,
}

impl Rels {
    pub fn by_id(&self, id: &str) -> Option<&Rel> {
        self.list.iter().find(|r| r.id == id)
    }
    /// Première relation dont le type finit par `/suffix`.
    pub fn by_type(&self, suffix: &str) -> Option<&Rel> {
        self.list.iter().find(|r| r.ty.rsplit('/').next() == Some(suffix))
    }
    pub fn fresh_id(&self, n: usize) -> String {
        let mut k = n;
        loop {
            let id = format!("rIdNotes{k}");
            if self.by_id(&id).is_none() {
                return id;
            }
            k += 1;
        }
    }
}

/// Chemin d'une partie à partir du dossier de la partie source et d'une cible relative.
pub(crate) fn resolve(dir: &str, target: &str) -> String {
    let mut parts: Vec<&str> = if target.starts_with('/') { Vec::new() } else { dir.split('/').filter(|p| !p.is_empty()).collect() };
    for seg in target.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

/// Ajoute des relations à un fichier .rels existant (ou en crée un).
pub(crate) fn add_rels(xml: Option<&str>, new: &[(String, String, String, bool)]) -> String {
    let mut items = String::new();
    for (id, ty, target, external) in new {
        items.push_str(&format!(
            r#"<Relationship Id="{}" Type="{}" Target="{}"{}/>"#,
            esc(id),
            esc(ty),
            esc(target),
            if *external { r#" TargetMode="External""# } else { "" }
        ));
    }
    match xml.and_then(|x| x.rfind("</Relationships>").map(|i| (x, i))) {
        Some((x, i)) => format!("{}{}{}", &x[..i], items, &x[i..]),
        None => format!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n\
             <Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{items}</Relationships>"
        ),
    }
}

/// Ajoute une déclaration de type de contenu pour une partie.
pub(crate) fn add_override(ct: &str, part: &str, content_type: &str) -> String {
    let item = format!(r#"<Override PartName="/{}" ContentType="{}"/>"#, esc(part), esc(content_type));
    match ct.rfind("</Types>") {
        Some(i) => format!("{}{}{}", &ct[..i], item, &ct[i..]),
        None => ct.to_string(),
    }
}

/* ------------------------------- XML ------------------------------- */

pub(crate) fn parse(xml: &str) -> Result<roxmltree::Document<'_>, String> {
    let opts = roxmltree::ParsingOptions { allow_dtd: false, nodes_limit: 50_000_000 };
    roxmltree::Document::parse_with_options(xml, opts).map_err(|e| format!("XML illisible : {e}"))
}

pub(crate) trait NodeExt<'a, 'i> {
    fn has_tag_name_local(&self, name: &str) -> bool;
    fn local(&self) -> &'a str;
    fn child(&self, name: &str) -> Option<roxmltree::Node<'a, 'i>>;
    fn elements(&self) -> Box<dyn Iterator<Item = roxmltree::Node<'a, 'i>> + 'a>;
    /// Attribut par nom local (quel que soit l'espace de noms).
    fn attr(&self, name: &str) -> Option<&'a str>;
    fn raw(&self, src: &'i str) -> &'i str;
}

impl<'a, 'i: 'a> NodeExt<'a, 'i> for roxmltree::Node<'a, 'i> {
    fn has_tag_name_local(&self, name: &str) -> bool {
        self.is_element() && self.tag_name().name() == name
    }
    fn local(&self) -> &'a str {
        if self.is_element() {
            self.tag_name().name()
        } else {
            ""
        }
    }
    fn child(&self, name: &str) -> Option<roxmltree::Node<'a, 'i>> {
        self.children().find(|c| c.has_tag_name_local(name))
    }
    fn elements(&self) -> Box<dyn Iterator<Item = roxmltree::Node<'a, 'i>> + 'a> {
        Box::new(self.children().filter(|c| c.is_element()))
    }
    fn attr(&self, name: &str) -> Option<&'a str> {
        self.attributes().find(|a| a.name() == name).map(|a| a.value())
    }
    fn raw(&self, src: &'i str) -> &'i str {
        &src[self.range()]
    }
}

/// Échappe le texte pour le XML (contenu et attributs).
pub(crate) fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            // caractères interdits en XML 1.0
            c if (c as u32) < 0x20 && !matches!(c, '\t' | '\n' | '\r') => {}
            '\u{FFFE}' | '\u{FFFF}' => {}
            c => out.push(c),
        }
    }
    out
}

/// Position du `>` qui ferme la première balise de `s` (en ignorant les `>` entre guillemets).
pub(crate) fn tag_end(s: &str) -> Option<usize> {
    let mut quote: Option<char> = None;
    for (i, c) in s.char_indices() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (None, '"' | '\'') => quote = Some(c),
            (None, '>') => return Some(i),
            _ => {}
        }
    }
    None
}

/// Position (absolue) du `>` qui ferme la balise ouvrante d'un élément.
pub(crate) fn start_tag_end(node: &roxmltree::Node, src: &str) -> usize {
    match tag_end(&src[node.range()]) {
        Some(i) => node.range().start + i,
        None => node.range().end - 1,
    }
}

/// Balise ouvrante d'un élément (`<w:tr w:rsidR="…">`), sans le `/` d'un élément vide.
pub(crate) fn start_tag(node: &roxmltree::Node, src: &str) -> String {
    let end = start_tag_end(node, src);
    let tag = &src[node.range().start..=end];
    match tag.strip_suffix("/>") {
        Some(t) => format!("{}>", t.trim_end()),
        None => tag.to_string(),
    }
}

/// Remplace des enfants d'un élément de propriétés (pPr, rPr…) en respectant l'ordre
/// imposé par le format. `set` : nom local -> nouveau XML (None = retirer).
pub(crate) fn patch_children(
    existing: &[(String, String)],
    set: &[(&str, Option<String>)],
    order: &[&str],
) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> =
        existing.iter().filter(|(n, _)| !set.iter().any(|(s, _)| s == n)).cloned().collect();
    let rank = |n: &str| order.iter().position(|o| *o == n).unwrap_or(usize::MAX);
    for (name, xml) in set {
        let Some(xml) = xml else { continue };
        let r = rank(name);
        let pos = out.iter().position(|(n, _)| rank(n) > r).unwrap_or(out.len());
        out.insert(pos, (name.to_string(), xml.clone()));
    }
    out
}

pub(crate) fn children_raw(node: Option<roxmltree::Node>, src: &str) -> Vec<(String, String)> {
    node.map(|n| n.elements().map(|c| (c.local().to_string(), c.raw(src).to_string())).collect())
        .unwrap_or_default()
}

/// Vérifie que le préfixe `prefix` désigne bien l'espace de noms `ns` à la racine
/// (nécessaire pour insérer du XML écrit avec ce préfixe).
pub(crate) fn prefix_ok(doc: &roxmltree::Document, prefix: &str, ns: &str) -> bool {
    doc.root_element().lookup_namespace_uri(Some(prefix)) == Some(ns)
}

/* --------------------------- texte et blocs --------------------------- */

/// Ajoute un morceau en le fusionnant avec le précédent s'il a la même mise en forme
/// (comme le fait l'interface).
pub(crate) fn push_run(runs: &mut Vec<Run>, mut run: Run) {
    run.text = run.text.replace('\u{a0}', " ").replace(['\r', '\n', '\u{200B}'], "");
    if run.text.is_empty() {
        return;
    }
    if let Some(f) = run.font.take() {
        run.font = f.split(',').next().map(|s| s.replace(['"', '\''], "").trim().to_string()).filter(|s| !s.is_empty());
    }
    match runs.last_mut() {
        Some(last) if same_style(last, &run) => last.text.push_str(&run.text),
        _ => runs.push(run),
    }
}

pub(crate) fn same_style(a: &Run, b: &Run) -> bool {
    a.b == b.b && a.i == b.i && a.u == b.u && a.color == b.color && a.size == b.size && a.font == b.font && a.link == b.link
}

pub(crate) fn plain_run(text: &str) -> Run {
    Run { text: text.to_string(), ..Default::default() }
}

/// Texte d'une cellule / d'un bloc.
pub(crate) fn runs_text(runs: &[Run]) -> String {
    runs.iter().map(|r| r.text.as_str()).collect()
}

/// Titre en gras (nom de feuille, numéro de diapositive), non modifiable.
pub(crate) fn heading(text: &str, src: String) -> Block {
    Block {
        runs: vec![Run { text: text.to_string(), b: true, size: Some(20), ..Default::default() }],
        src: Some(src),
        lock: true,
        ..Default::default()
    }
}

/* ------------------------- nombres et dates ------------------------- */

/// Date Excel (nombre de jours depuis 1899-12-30) -> (année, mois, jour).
pub(crate) fn serial_to_date(serial: f64) -> Option<(i64, u32, u32)> {
    if !(1.0..2_958_466.0).contains(&serial) {
        return None;
    }
    let mut days = serial.floor() as i64;
    if days < 61 {
        // Excel compte un 29/02/1900 qui n'existe pas
        days += 1;
    }
    // algorithme de Howard Hinnant (jours depuis 1970-01-01)
    let z = days - 25569 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    Some((if m <= 2 { y + 1 } else { y }, m, d))
}

pub(crate) fn date_to_serial(y: i64, m: u32, d: u32) -> Option<f64> {
    if !(1900..=9999).contains(&y) || !(1..=12).contains(&m) || d == 0 || d > days_in_month(y, m) {
        return None;
    }
    let (y2, m2) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 as i64 + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468 + 25569;
    Some(if days < 61 { days - 1 } else { days } as f64)
}

fn days_in_month(y: i64, m: u32) -> u32 {
    match m {
        2 if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Façon dont une valeur numérique est affichée.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub(crate) enum NumKind {
    #[default]
    General,
    Date { time: bool },
    Time,
    Percent(u8),
    Fixed(u8),
}

/// Devine l'affichage à partir d'un code de format Excel (« 0.00 % », « dd/mm/yyyy »…).
pub(crate) fn num_kind(id: u32, code: Option<&str>) -> NumKind {
    match id {
        14..=17 | 27..=36 | 50..=58 => return NumKind::Date { time: false },
        22 => return NumKind::Date { time: true },
        18..=21 | 45..=47 => return NumKind::Time,
        9 => return NumKind::Percent(0),
        10 => return NumKind::Percent(2),
        2 | 4 | 39 | 40 | 43 => return NumKind::Fixed(2),
        1 | 3 | 37 | 38 => return NumKind::Fixed(0),
        _ => {}
    }
    let Some(code) = code else { return NumKind::General };
    // on ignore le texte entre guillemets, les couleurs [Red] et les caractères échappés
    let mut clean = String::new();
    let mut chars = code.split(';').next().unwrap_or("").chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                for d in chars.by_ref() {
                    if d == '"' {
                        break;
                    }
                }
            }
            '[' => {
                let mut inner = String::new();
                for d in chars.by_ref() {
                    if d == ']' {
                        break;
                    }
                    inner.push(d);
                }
                if inner.starts_with('h') || inner.starts_with('m') || inner.starts_with('s') {
                    clean.push('h');
                }
            }
            '\\' | '_' | '*' => {
                chars.next();
            }
            c => clean.push(c.to_ascii_lowercase()),
        }
    }
    let decimals = |s: &str| s.split_once('.').map(|(_, d)| d.chars().take_while(|c| *c == '0' || *c == '#').count() as u8).unwrap_or(0);
    if clean.contains('y') || clean.contains('d') {
        return NumKind::Date { time: clean.contains('h') };
    }
    if clean.contains('h') || clean.contains('s') {
        return NumKind::Time;
    }
    if clean.contains('%') {
        return NumKind::Percent(decimals(&clean));
    }
    if clean.contains('0') || clean.contains('#') {
        return NumKind::Fixed(decimals(&clean).min(10));
    }
    NumKind::General
}

/// Nombre affiché à la française : virgule décimale, pas de zéros inutiles.
pub(crate) fn fmt_number(v: f64) -> String {
    if !v.is_finite() {
        return "#NOMBRE!".into();
    }
    if v == v.trunc() && v.abs() < 1e15 {
        return format!("{}", v as i64);
    }
    // 15 chiffres significatifs au plus, comme Excel
    let mag = v.abs().log10().floor() as i32;
    let decimals = (14 - mag).clamp(0, 15) as usize;
    let s = format!("{v:.decimals$}");
    let s = if s.contains('.') { s.trim_end_matches('0').trim_end_matches('.').to_string() } else { s };
    s.replace('.', ",")
}

pub(crate) fn fmt_value(v: f64, kind: NumKind) -> String {
    match kind {
        NumKind::General => fmt_number(v),
        NumKind::Fixed(d) => format!("{v:.prec$}", prec = d as usize).replace('.', ","),
        NumKind::Percent(d) => format!("{:.prec$} %", v * 100.0, prec = d as usize).replace('.', ","),
        NumKind::Date { time } => match serial_to_date(v) {
            Some((y, m, d)) => {
                let mut s = format!("{d:02}/{m:02}/{y:04}");
                if time && v.fract() > 0.0 {
                    s.push(' ');
                    s.push_str(&fmt_time(v));
                }
                s
            }
            None => fmt_number(v),
        },
        NumKind::Time => fmt_time(v),
    }
}

fn fmt_time(v: f64) -> String {
    let secs = (v.fract().abs() * 86400.0).round() as u64;
    let (h, m, s) = (secs / 3600 % 24, secs / 60 % 60, secs % 60);
    if s == 0 {
        format!("{h:02}:{m:02}")
    } else {
        format!("{h:02}:{m:02}:{s:02}")
    }
}

/// Lit un nombre écrit à la française (« 1 234,5 ») ou à l'anglaise (« 1234.5 »).
pub(crate) fn parse_number(s: &str) -> Option<f64> {
    let t: String = s.trim().chars().filter(|c| !matches!(c, ' ' | '\u{a0}' | '\u{202f}')).collect();
    if t.is_empty() || t.len() > 40 {
        return None;
    }
    let t = if t.contains(',') && !t.contains('.') { t.replace(',', ".") } else { t };
    let ok = t.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | 'e' | 'E'))
        && t.chars().any(|c| c.is_ascii_digit())
        && !t.starts_with(['e', 'E']);
    if !ok {
        return None;
    }
    t.parse::<f64>().ok().filter(|v| v.is_finite())
}

/// « 25/12/2024 » (ou « 25/12/2024 14:30 ») -> date Excel.
pub(crate) fn parse_date(s: &str) -> Option<f64> {
    let s = s.trim();
    let (date, time) = match s.split_once(' ') {
        Some((d, t)) => (d, Some(t.trim())),
        None => (s, None),
    };
    let p: Vec<&str> = date.split(['/', '-', '.']).collect();
    if p.len() != 3 {
        return None;
    }
    let (d, m, y) = if p[0].len() == 4 { (p[2], p[1], p[0]) } else { (p[0], p[1], p[2]) };
    let mut y: i64 = y.parse().ok()?;
    if y < 100 {
        y += if y < 30 { 2000 } else { 1900 };
    }
    let mut serial = date_to_serial(y, m.parse().ok()?, d.parse().ok()?)?;
    if let Some(t) = time {
        serial += parse_time(t)?;
    }
    Some(serial)
}

pub(crate) fn parse_time(s: &str) -> Option<f64> {
    let p: Vec<&str> = s.trim().split(':').collect();
    if !(2..=3).contains(&p.len()) {
        return None;
    }
    let h: u32 = p[0].parse().ok()?;
    let m: u32 = p[1].parse().ok()?;
    let sec: u32 = p.get(2).map(|x| x.parse().ok()).unwrap_or(Some(0))?;
    (h < 24 && m < 60 && sec < 60).then(|| (h * 3600 + m * 60 + sec) as f64 / 86400.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_et_nombres() {
        assert_eq!(serial_to_date(45651.0), Some((2024, 12, 25)));
        assert_eq!(serial_to_date(1.0), Some((1900, 1, 1)));
        assert_eq!(serial_to_date(61.0), Some((1900, 3, 1)));
        assert_eq!(date_to_serial(2024, 12, 25), Some(45651.0));
        assert_eq!(parse_date("25/12/2024"), Some(45651.0));
        assert_eq!(parse_date("31/02/2024"), None);
        assert_eq!(fmt_value(45651.5, NumKind::Date { time: true }), "25/12/2024 12:00");
        assert_eq!(fmt_number(3.5), "3,5");
        assert_eq!(fmt_number(0.1 + 0.2), "0,3");
        assert_eq!(fmt_number(-42.0), "-42");
        assert_eq!(fmt_value(0.125, NumKind::Percent(1)), "12,5 %");
        assert_eq!(fmt_value(2.0, NumKind::Fixed(2)), "2,00");
        assert_eq!(parse_number("1 234,5"), Some(1234.5));
        assert_eq!(parse_number("12.5"), Some(12.5));
        assert_eq!(parse_number("abc"), None);
        assert_eq!(parse_number("e5"), None);
        assert_eq!(num_kind(164, Some("dd/mm/yyyy;@")), NumKind::Date { time: false });
        assert_eq!(num_kind(165, Some("0.00%")), NumKind::Percent(2));
        assert_eq!(num_kind(166, Some("#,##0.00\\ \"€\"")), NumKind::Fixed(2));
        assert_eq!(num_kind(167, Some("[$-F400]h:mm:ss AM/PM")), NumKind::Time);
        assert_eq!(resolve("word", "../customXml/item1.xml"), "customXml/item1.xml");
        assert_eq!(resolve("ppt/slides", "/ppt/media/a.png"), "ppt/media/a.png");
    }

    #[test]
    fn balise_ouvrante() {
        let xml = r#"<a><b x="1>2" y='z'/><c k="v">t</c></a>"#;
        let doc = parse(xml).unwrap();
        let mut it = doc.root_element().elements();
        assert_eq!(start_tag(&it.next().unwrap(), xml), r#"<b x="1>2" y='z'>"#);
        assert_eq!(start_tag(&it.next().unwrap(), xml), r#"<c k="v">"#);
    }
}

/// Essai sur de vrais documents : `NOTES_OFFICE_DIR=… cargo test essai_reel -- --ignored --nocapture`
#[cfg(test)]
mod essai {
    use super::*;
    use crate::txt::Kind;

    #[test]
    #[ignore]
    fn essai_reel() {
        let dir = std::path::PathBuf::from(std::env::var("NOTES_OFFICE_DIR").expect("NOTES_OFFICE_DIR"));
        let out = dir.join("out");
        std::fs::create_dir_all(&out).unwrap();
        let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.is_file()).collect();
        names.sort();
        for path in names {
            let Some(fmt) = Format::of(&path) else { continue };
            let name = path.file_name().unwrap().to_string_lossy().to_string();
            let bytes = std::fs::read(&path).unwrap();
            let o = match read(fmt, &bytes) {
                Ok(o) => o,
                Err(e) => {
                    println!("=== {name} : ERREUR {e}");
                    continue;
                }
            };
            println!("=== {name} : {} blocs, lecture seule {}, {:?}", o.blocks.len(), o.readonly, o.notice);
            let json = serde_json::json!({ "blocks": o.blocks, "readonly": o.readonly, "notice": o.notice });
            std::fs::write(out.join(format!("{name}.json")), json.to_string()).unwrap();
            for b in o.blocks.iter().take(40) {
                if b.kind == Kind::Table {
                    let rows: Vec<Vec<String>> = b.rows.iter().map(|r| r.iter().map(|c| runs_text(c)).collect()).collect();
                    println!("  [table {:?}] {:?}", b.src, rows);
                } else {
                    let fmt_runs: Vec<String> = b.runs.iter().map(|r| {
                        let mut f = String::new();
                        if r.b { f.push('B') } if r.i { f.push('I') } if r.u { f.push('U') }
                        if let Some(c) = &r.color { f.push_str(c) } if let Some(s) = r.size { f.push_str(&format!("{s}px")) }
                        if let Some(x) = &r.font { f.push_str(x) } if let Some(l) = &r.link { f.push_str(&format!("→{l}")) }
                        if f.is_empty() { r.text.clone() } else { format!("{}⟨{f}⟩", r.text) }
                    }).collect();
                    println!("  [{:?} {:?} {:?}{}] {}", b.kind, b.align, b.src, if b.lock { " VERROU" } else { "" }, fmt_runs.join(""));
                }
            }
            if let Some(ext) = fmt.converted() {
                let f = Format::from_ext(ext).unwrap();
                let w = write(f, None, &o.blocks).unwrap();
                std::fs::write(out.join(format!("{name}.{ext}")), &w).unwrap();
                continue;
            }
            if fmt == Format::Ppt {
                continue;
            }
            let base = (fmt != Format::Rtf).then_some(bytes.as_slice());
            let same = write(fmt, base, &o.blocks).unwrap();
            if fmt != Format::Rtf {
                let again = read(fmt, &same).unwrap();
                println!("  inchangé : octets identiques {}, contenu identique {}", same == bytes, again.blocks == o.blocks);
            }
            // modifications : premier paragraphe modifiable, une cellule, un nouveau paragraphe et une liste
            let mut blocks = o.blocks.clone();
            if let Some(b) = blocks.iter_mut().find(|b| b.kind != Kind::Table && !b.lock && !b.runs.is_empty()) {
                b.runs.push(crate::txt::Run { text: " MODIFIÉ".into(), b: true, ..Default::default() });
            }
            if let Some(b) = blocks.iter_mut().find(|b| b.kind == Kind::Table) {
                b.rows[0][0] = vec![plain_run("CELLULE")];
                if b.rows.len() > 1 && b.rows[1].len() > 1 {
                    b.rows[1][1] = vec![plain_run("12,5")];
                }
            }
            let pos = blocks.iter().position(|b| b.kind != Kind::Table && !b.lock && !b.runs.is_empty()).map(|i| i + 1).unwrap_or(0);
            blocks.insert(pos, Block { runs: vec![plain_run("Nouveau paragraphe")], ..Default::default() });
            blocks.insert(pos + 1, Block { kind: Kind::Ul, runs: vec![plain_run("Nouvelle puce")], ..Default::default() });
            let w = write(fmt, base, &blocks).unwrap();
            let again = read(fmt, &w).unwrap();
            let t: Vec<String> = again.blocks.iter().take(12).map(|b| if b.kind == Kind::Table { format!("{:?}", b.rows.iter().map(|r| r.iter().map(|c| runs_text(c)).collect::<Vec<_>>()).collect::<Vec<_>>()) } else { runs_text(&b.runs) }).collect();
            println!("  après modification : {t:?}");
            let ext = path.extension().unwrap().to_string_lossy().to_string();
            std::fs::write(out.join(format!("{}.modif.{ext}", path.file_stem().unwrap().to_string_lossy())), &w).unwrap();
        }
    }
}
