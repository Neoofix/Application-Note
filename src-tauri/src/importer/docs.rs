//! OneNote (pages exportées en Word ou en pages web) et fichiers Markdown, HTML, texte, Word, RTF.

use std::collections::HashMap;
use std::io::{Cursor, Read};

use roxmltree::Node;

use super::html::{self, Dom, Hooks, Media};
use super::notion::{parse_csv, up};
use super::source::ext_of;
use super::*;
use crate::office::{self, Format, Package};
use crate::txt::{self, wiki_text};

fn is_doc(ext: &str) -> bool {
    matches!(ext, "docx" | "docm" | "doc" | "rtf")
}

fn is_note(ext: &str) -> bool {
    is_doc(ext) || matches!(ext, "md" | "markdown" | "txt" | "html" | "htm")
}

/// Un .csv est une note s'il est choisi seul (sinon, pièce jointe d'une autre note).
fn notes(src: &Source) -> Vec<usize> {
    let all: Vec<usize> = (0..src.entries.len()).filter(|&i| is_note(&src.entries[i].ext())).collect();
    if all.is_empty() {
        return (0..src.entries.len()).filter(|&i| src.entries[i].ext() == "csv").collect();
    }
    all
}

pub fn scan(src: &mut Source, kind: App, paths: &[PathBuf]) -> Result<Preview, String> {
    let name = match paths {
        [p] if p.is_dir() || ext_of(&p.to_string_lossy()) == "zip" => p.file_stem().unwrap_or_default().to_string_lossy().into_owned(),
        _ if kind == App::Onenote => "OneNote".into(),
        _ => "Notes importées".into(),
    };
    let mut p = Preview::new(kind, &name);
    let list = notes(src);
    p.notes = list.len();
    let mut word = 0;
    for &i in &list {
        let e = &src.entries[i];
        word += usize::from(is_doc(&e.ext()));
        p.group(e.dir().split('/').next().filter(|d| !d.is_empty()).unwrap_or("À la racine"));
    }
    for (i, e) in src.entries.iter().enumerate() {
        if images::mime(&e.ext()).is_some() {
            p.images += 1;
        } else if !list.contains(&i) {
            p.files += 1;
        }
    }
    if word > 0 {
        p.lost.push("La mise en page de Word (couleurs, polices, colonnes, dessins, encre) : le texte, les titres, les listes, les tableaux et les images sont repris.".into());
    }
    let one = src.entries.iter().filter(|e| matches!(e.ext().as_str(), "one" | "onepkg" | "onetoc2")).count();
    if one > 0 {
        p.lost.push(format!("{one} fichier{} .one : exporte ces pages en Word depuis OneNote.", if one > 1 { "s" } else { "" }));
    }
    Ok(p)
}

struct Doc<'a, 'p> {
    src: &'a mut Source,
    out: &'a mut Out<'p>,
    /// Fichier d'origine (chemin sans extension, minuscules) -> nom de la note.
    stems: &'a HashMap<usize, String>,
    dir: String,
    dest: String,
    title: String,
    /// Images d'un document Word : identifiant de relation -> (nom, octets).
    inner: HashMap<String, (String, Vec<u8>)>,
}

impl Doc<'_, '_> {
    /// Fichier de la source cité par `target` : à côté de la note, sinon par son nom.
    fn find(&self, target: &str) -> Option<usize> {
        let path = markdown::resolve(&self.dir, target)?;
        self.src.find(&path).or_else(|| ["md", "html", "docx"].iter().find_map(|e| self.src.find(&format!("{path}.{e}"))))
    }

    fn image(&self, f: &str) -> String {
        format!("{}{IMAGES}/{f}", up(&self.dest))
    }

    fn data(&mut self, src: &str) -> Option<Stored> {
        let d = src.strip_prefix("data:image/")?.split_once(";base64,")?.1;
        let title = self.title.clone();
        self.out.store(&title, &images::decode_base64(d).ok()?, None).ok()
    }

    fn missing(&mut self, target: &str) {
        let t = self.title.clone();
        self.out.warn(format!("« {t} » : « {} » introuvable.", target.chars().take(120).collect::<String>()));
    }

    fn markdown(&mut self, text: &str) -> Result<Vec<Block>, String> {
        let mut error = None;
        let new = markdown::rewrite(text.trim_start_matches('\u{feff}'), &mut |l| {
            let low = l.target.to_ascii_lowercase();
            if error.is_some() || l.target.is_empty() || l.target.starts_with('#') || low.contains("://") || low.starts_with("mailto:") {
                return None;
            }
            if l.image {
                if let Some(Stored::Image(f)) = self.data(&l.target) {
                    return Some(format!("![{}]({})", l.label, self.image(&f)));
                }
            }
            let Some(i) = self.find(&l.target) else {
                self.missing(&l.target);
                return None;
            };
            if let Some(stem) = self.stems.get(&i) {
                let anchor = l.target.split_once('#').map(|(_, a)| format!("#{}", a.replace('-', " "))).unwrap_or_default();
                let t = wiki_text(&format!("{stem}{anchor}"), l.label);
                return Some(if l.table { t.replace('|', "\\|") } else { t });
            }
            match self.out.store_entry(self.src, i) {
                Ok(Some(Stored::Image(f))) if l.image => {
                    let (alt, width) = l.label.rsplit_once('|').filter(|(_, w)| w.parse::<u32>().is_ok()).map_or((l.label, String::new()), |(a, w)| (a, format!("|{w}")));
                    let alt: String = alt.chars().filter(|c| !matches!(c, '[' | ']' | '|')).collect();
                    Some(format!("![{}{width}]({})", alt.trim(), self.image(&f)))
                }
                Ok(Some(Stored::Image(f) | Stored::File(f))) => Some(if l.label.trim().is_empty() { format!("[[{f}]]") } else { wiki_text(&f, l.label) }),
                Ok(None) => None,
                Err(e) => {
                    error = Some(e);
                    None
                }
            }
        });
        match error {
            Some(e) => Err(e),
            None => Ok(self.embeds(md::from_md(&new))),
        }
    }

    /// `![[photo.png]]` d'Obsidian et images des anciens .txt de Notes : rangées dans `images/`.
    fn embeds(&mut self, mut blocks: Vec<Block>) -> Vec<Block> {
        for b in blocks.iter_mut().filter(|b| b.kind == Kind::Img) {
            let Some(p) = b.img.clone().filter(|p| !p.starts_with(&self.image(""))) else { continue };
            // « IMG%201.jpeg » : nom écrit comme dans une adresse (export Markdown de l'iPhone)
            let name = images::percent_decode(p.rsplit('/').next().unwrap_or(&p)).to_lowercase();
            let found = self.find(&p).or_else(|| self.src.entries.iter().position(|e| e.name().to_lowercase() == name));
            match found.and_then(|i| self.out.store_entry(self.src, i).ok().flatten()) {
                Some(Stored::Image(f)) => {
                    b.img = Some(self.image(&f));
                    b.src = None;
                }
                _ => self.missing(&p),
            }
        }
        blocks
    }

    /// Document Word -> le même arbre qu'une page web (titres, listes, tableaux, images à leur place).
    fn word(&mut self, bytes: &[u8]) -> Result<Vec<Block>, String> {
        let mut pkg = Package::open(bytes)?;
        let part = pkg.rels("")?.by_type("officeDocument").map(|r| r.target.clone()).unwrap_or_else(|| "word/document.xml".into());
        let xml = pkg.text(&part)?;
        let rels = pkg.rels(&part)?;
        let mut ctx = Word::default();
        if let Some(s) = rels.by_type("styles").map(|r| r.target.clone()) {
            if let Some(x) = pkg.opt_text(&s)? {
                ctx.styles(&x);
            }
        }
        if let Some(s) = rels.by_type("numbering").map(|r| r.target.clone()) {
            if let Some(x) = pkg.opt_text(&s)? {
                ctx.numbering(&x);
            }
        }
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
        for r in &rels.list {
            if r.external {
                ctx.links.insert(r.id.clone(), r.target.clone());
            } else if r.ty.ends_with("/image") {
                if let Ok(f) = zip.by_name(&r.target) {
                    let mut b = Vec::new();
                    if f.size() <= 100 * 1024 * 1024 && f.take(100 * 1024 * 1024).read_to_end(&mut b).is_ok() {
                        self.inner.insert(r.id.clone(), (r.target.rsplit('/').next().unwrap_or("image").to_string(), b));
                    }
                }
            }
        }
        let doc = roxmltree::Document::parse(&xml).map_err(|_| "document Word illisible".to_string())?;
        let mut dom = Dom::default();
        if let Some(body) = child(doc.root_element(), "body") {
            ctx.blocks(body, &mut dom, 0, 0);
        }
        let blocks = html::convert(&dom, 0, self, false);
        self.inner.clear();
        Ok(blocks)
    }
}

impl Hooks for Doc<'_, '_> {
    fn media(&mut self, dom: &Dom, node: usize, src: &str) -> Media {
        let stored = if let Some(id) = dom.attr(node, "data-word") {
            match self.inner.get(id) {
                Some((name, bytes)) => self.out.store(name, bytes, None).ok(),
                None => None,
            }
        } else if src.starts_with("data:") {
            self.data(src)
        } else if src.contains("://") || src.starts_with("//") {
            // image restée sur Internet : pas de réseau pendant l'import
            self.missing(src);
            None
        } else {
            match self.find(&images::percent_decode(src)) {
                Some(i) => self.out.store_entry(self.src, i).ok().flatten(),
                None => {
                    self.missing(src);
                    None
                }
            }
        };
        match stored {
            Some(Stored::Image(f)) => Media::Image(self.image(&f)),
            Some(Stored::File(f)) => Media::File(f),
            None => Media::None,
        }
    }

    fn link(&mut self, href: &str, _: &str) -> Option<String> {
        if let Some(l) = txt::normalize_link(href) {
            return Some(l);
        }
        let i = self.find(&images::percent_decode(href))?;
        if let Some(stem) = self.stems.get(&i) {
            return Some(format!("wiki:{stem}"));
        }
        match self.out.store_entry(self.src, i) {
            Ok(Some(Stored::Image(f) | Stored::File(f))) => Some(format!("wiki:{f}")),
            _ => None,
        }
    }
}

pub fn run(src: &mut Source, out: &mut Out) -> Result<(), String> {
    let mut list = notes(src);
    list.sort_by_cached_key(|&i| (src.entries[i].path.matches('/').count(), src.entries[i].path.to_lowercase()));
    out.total = list.len() as u64;
    let mut stems = HashMap::new();
    for &i in &list {
        let name = src.entries[i].name();
        let stem = out.name(name.rsplit_once('.').map_or(name, |(s, _)| s));
        stems.insert(i, stem);
    }
    for (k, &i) in list.iter().enumerate() {
        let (name, dir, ext, mtime) = (src.entries[i].name().to_string(), src.entries[i].dir().to_string(), src.entries[i].ext(), src.entries[i].mtime);
        out.step(k as u64, &name)?;
        let dest = dir.split('/').filter(|d| !d.is_empty()).map(safe_stem).collect::<Vec<_>>().join("/");
        let title = name.rsplit_once('.').map_or(name.as_str(), |(s, _)| s).trim().to_string();
        let mut d = Doc { src, out, stems: &stems, dir, dest: dest.clone(), title: title.clone(), inner: HashMap::new() };
        let blocks = match read(&mut d, i, &ext) {
            Ok(b) => b,
            Err(_) if cancelled() => return Err(CANCELLED.into()),
            Err(e) => {
                out.warn(format!("« {name} » n'a pas pu être lu : {e}"));
                continue;
            }
        };
        out.note(&dest, &stems[&i], &title, blocks, None, mtime)?;
    }
    Ok(())
}

fn read(d: &mut Doc, i: usize, ext: &str) -> Result<Vec<Block>, String> {
    if is_doc(ext) {
        let bytes = d.src.read(i, office::MAX_OFFICE)?;
        if matches!(ext, "docx" | "docm") && bytes.starts_with(b"PK") {
            return d.word(&bytes);
        }
        // .doc et .rtf : texte et mise en forme simple
        let o = office::read(Format::from_ext(ext).ok_or("format inconnu")?, &bytes)?;
        return Ok(o.blocks);
    }
    let text = d.src.text(i)?;
    match ext {
        "html" | "htm" => {
            let dom = html::parse(&text, false);
            let root = dom.find_tag(0, "body").unwrap_or(0);
            Ok(html::convert(&dom, root, d, true))
        }
        "md" | "markdown" => d.markdown(&text),
        "csv" => {
            let rows = parse_csv(&text);
            let cell = |c: &String| if c.trim().is_empty() { Vec::new() } else { vec![html::text_run(&c.split_whitespace().collect::<Vec<_>>().join(" "))] };
            Ok(vec![Block { kind: Kind::Table, header: true, rows: rows.iter().take(2001).map(|r| r.iter().map(cell).collect()).collect(), ..Default::default() }])
        }
        _ => match md::detect(&text) {
            Some(true) => d.markdown(&text),
            Some(false) => Ok(d.embeds(txt::from_txt(&text))),
            None => Ok(text.trim_start_matches('\u{feff}').replace("\r\n", "\n").split('\n').map(|l| para(l.trim_end())).collect()),
        },
    }
}

/* ------------------------------ Word ------------------------------ */

fn child<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| c.is_element() && c.tag_name().name() == name)
}
fn attr<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    n.attributes().find(|a| a.name() == name).map(|a| a.value())
}
fn val<'a>(n: Node<'a, '_>, name: &str) -> Option<&'a str> {
    child(n, name).and_then(|c| attr(c, "val"))
}
/// `<w:b/>`, `<w:b w:val="0"/>`
fn on(n: Option<Node>, name: &str) -> bool {
    n.and_then(|p| child(p, name)).is_some_and(|c| !matches!(attr(c, "val"), Some("0" | "false" | "none")))
}

#[derive(Default)]
struct Word {
    /// Style -> niveau de titre.
    titles: HashMap<String, usize>,
    /// Liste (numId) -> niveaux numérotés (les autres sont à puces).
    ordered: HashMap<String, Vec<bool>>,
    list_styles: HashMap<String, (String, usize)>,
    links: HashMap<String, String>,
}

impl Word {
    fn styles(&mut self, xml: &str) {
        let Ok(doc) = roxmltree::Document::parse(xml) else { return };
        for s in doc.root_element().children().filter(|n| n.tag_name().name() == "style") {
            let Some(id) = attr(s, "styleId") else { continue };
            let name = val(s, "name").unwrap_or("").to_lowercase();
            let ppr = child(s, "pPr");
            let level = name.strip_prefix("heading ").and_then(|n| n.parse().ok()).or(match name.as_str() {
                "title" => Some(1),
                "subtitle" => Some(2),
                _ => ppr.and_then(|p| val(p, "outlineLvl")).and_then(|v| v.parse::<usize>().ok()).filter(|&l| l < 9).map(|l| l + 1),
            });
            if let Some(l) = level {
                self.titles.insert(id.into(), l);
            }
            if let Some(n) = ppr.and_then(|p| child(p, "numPr")) {
                self.list_styles.insert(id.into(), num(n));
            }
        }
    }

    fn numbering(&mut self, xml: &str) {
        let Ok(doc) = roxmltree::Document::parse(xml) else { return };
        let mut kinds: HashMap<&str, Vec<bool>> = HashMap::new();
        for a in doc.root_element().children().filter(|n| n.tag_name().name() == "abstractNum") {
            let levels = a.children().filter(|n| n.tag_name().name() == "lvl").map(|l| !matches!(val(l, "numFmt"), Some("bullet" | "none"))).collect();
            kinds.insert(attr(a, "abstractNumId").unwrap_or(""), levels);
        }
        for n in doc.root_element().children().filter(|n| n.tag_name().name() == "num") {
            if let (Some(id), Some(k)) = (attr(n, "numId"), val(n, "abstractNumId").and_then(|a| kinds.get(a))) {
                self.ordered.insert(id.into(), k.clone());
            }
        }
    }

    fn blocks(&self, parent: Node, dom: &mut Dom, at: usize, depth: usize) {
        if depth > 30 {
            return;
        }
        for n in parent.children().filter(Node::is_element) {
            match n.tag_name().name() {
                "p" => self.para(n, dom, at, depth),
                "tbl" => {
                    let t = dom.tag(at, "table", &[]);
                    for r in n.children().filter(|c| c.tag_name().name() == "tr") {
                        let tr = dom.tag(t, "tr", &[]);
                        for c in r.children().filter(|c| c.tag_name().name() == "tc") {
                            let ppr = child(c, "tcPr");
                            let span = ppr.and_then(|p| val(p, "gridSpan")).unwrap_or("1");
                            let td = dom.tag(tr, "td", &[("colspan", span)]);
                            self.blocks(c, dom, td, depth + 1);
                        }
                    }
                }
                "sdt" => {
                    if let Some(c) = child(n, "sdtContent") {
                        self.blocks(c, dom, at, depth + 1);
                    }
                }
                "ins" | "smartTag" | "customXml" => self.blocks(n, dom, at, depth + 1),
                _ => {}
            }
        }
    }

    fn para(&self, p: Node, dom: &mut Dom, at: usize, depth: usize) {
        let ppr = child(p, "pPr");
        let style = ppr.and_then(|x| val(x, "pStyle")).unwrap_or("");
        let list = ppr.and_then(|x| child(x, "numPr")).map(num).or_else(|| self.list_styles.get(style).cloned()).filter(|(id, _)| id != "0" && !id.is_empty());
        let level = self.titles.get(style).copied().or_else(|| ppr.and_then(|x| val(x, "outlineLvl")).and_then(|v| v.parse::<usize>().ok()).filter(|&l| l < 9).map(|l| l + 1));
        let el = match (level, list) {
            (Some(l), _) => dom.tag(at, ["h1", "h2", "h3", "h4", "h5", "h6"][l.clamp(1, 6) - 1], &[]),
            (None, Some((id, lvl))) => {
                let level = lvl.to_string();
                let mut attrs = vec![("data-niveau", level.as_str())];
                if self.ordered.get(&id).is_some_and(|k| k.get(lvl).copied().unwrap_or(false)) {
                    attrs.push(("data-ordre", "1"));
                }
                dom.tag(at, "li", &attrs)
            }
            _ => dom.tag(at, "div", &[]),
        };
        let from = dom.nodes.len();
        self.runs(p, dom, el, depth);
        if dom.nodes.len() == from {
            dom.tag(el, "br", &[]); // ligne vide gardée
        }
    }

    fn runs(&self, parent: Node, dom: &mut Dom, at: usize, depth: usize) {
        if depth > 60 {
            return;
        }
        for n in parent.children().filter(Node::is_element) {
            match n.tag_name().name() {
                "r" => {
                    let rpr = child(n, "rPr");
                    let mut el = at;
                    for (prop, tag) in [("b", "b"), ("i", "i"), ("strike", "s")] {
                        if on(rpr, prop) {
                            el = dom.tag(el, tag, &[]);
                        }
                    }
                    if !on(rpr, "vanish") {
                        self.runs(n, dom, el, depth + 1);
                    }
                }
                "t" => dom.text(at, n.text().unwrap_or("")),
                "tab" => dom.text(at, " "),
                "br" | "cr" => {
                    dom.tag(at, "br", &[]);
                }
                "noBreakHyphen" => dom.text(at, "-"),
                "hyperlink" => {
                    let href = attr(n, "id").and_then(|id| self.links.get(id)).cloned().unwrap_or_default();
                    let a = dom.tag(at, "a", &[("href", &href)]);
                    self.runs(n, dom, a, depth + 1);
                }
                "ins" | "smartTag" | "sdtContent" | "fldSimple" | "dir" | "bdo" => self.runs(n, dom, at, depth + 1),
                "sdt" => self.runs(n, dom, at, depth + 1),
                // la première version seulement (la seconde est un doublon pour les vieux Word)
                "AlternateContent" => {
                    if let Some(c) = child(n, "Choice").or_else(|| child(n, "Fallback")) {
                        self.runs(c, dom, at, depth + 1);
                    }
                }
                "drawing" | "pict" | "object" => {
                    let alt = n.descendants().find(|d| d.tag_name().name() == "docPr").and_then(|d| attr(d, "descr")).unwrap_or("");
                    let id = n.descendants().find_map(|d| match d.tag_name().name() {
                        "blip" => attr(d, "embed"),
                        "imagedata" => attr(d, "id"),
                        _ => None,
                    });
                    match id {
                        Some(id) => {
                            dom.tag(at, "img", &[("data-word", id), ("alt", alt)]);
                        }
                        // zone de texte
                        None => {
                            for t in n.descendants().filter(|d| d.tag_name().name() == "txbxContent").take(1) {
                                self.blocks(t, dom, at, depth + 1);
                            }
                        }
                    }
                }
                "oMath" | "oMathPara" => {
                    let t: String = n.descendants().filter(|d| d.tag_name().name() == "t").filter_map(|d| d.text()).collect();
                    dom.text(at, &t);
                }
                _ => {}
            }
        }
    }
}

fn num(n: Node) -> (String, usize) {
    (val(n, "numId").unwrap_or("0").to_string(), val(n, "ilvl").and_then(|v| v.parse().ok()).unwrap_or(0))
}
