//! Documents Word (.docx).
//!
//! Chaque élément du corps du document devient un ou plusieurs blocs :
//! - paragraphe -> bloc `d:i` (et `d:i.k` pour chaque ligne après un retour à la ligne) ;
//! - tableau simple -> bloc tableau `d:i` ;
//! - contenu spécial (image, champ, sommaire, suivi des modifications…) -> bloc verrouillé.
//!
//! Les mises en forme affichées (gras, taille, police, couleur) sont calculées à partir des
//! styles du document ; à l'écriture, seules les différences avec le style sont ajoutées.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use roxmltree::Node;

use super::*;
use crate::txt::{normalize_link, Align, Block, Kind, Run};

const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL_HYPERLINK: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink";
const REL_NUMBERING: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering";
const CT_NUMBERING: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml";

const PPR_ORDER: &[&str] = &[
    "pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl", "numPr",
    "suppressLineNumbers", "pBdr", "shd", "tabs", "suppressAutoHyphens", "kinsoku", "wordWrap",
    "overflowPunct", "topLinePunct", "autoSpaceDE", "autoSpaceDN", "bidi", "adjustRightInd",
    "snapToGrid", "spacing", "ind", "contextualSpacing", "mirrorIndents", "suppressOverlap", "jc",
    "textDirection", "textAlignment", "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr",
    "sectPr", "pPrChange",
];
const RPR_ORDER: &[&str] = &[
    "rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike", "dstrike", "outline",
    "shadow", "emboss", "imprint", "noProof", "snapToGrid", "vanish", "webHidden", "color", "spacing",
    "w", "kern", "position", "sz", "szCs", "highlight", "u", "effect", "bdr", "shd", "fitText",
    "vertAlign", "rtl", "cs", "em", "lang", "eastAsianLayout", "specVanish", "oMath",
];

/* ------------------------------- styles ------------------------------- */

#[derive(Clone, Default, Debug)]
struct RProps {
    b: Option<bool>,
    i: Option<bool>,
    u: Option<bool>,
    /// Some(None) = couleur automatique
    color: Option<Option<String>>,
    sz: Option<u32>,
    font: Option<String>,
}

impl RProps {
    fn apply(&mut self, o: &RProps) {
        if o.b.is_some() {
            self.b = o.b;
        }
        if o.i.is_some() {
            self.i = o.i;
        }
        if o.u.is_some() {
            self.u = o.u;
        }
        if o.color.is_some() {
            self.color = o.color.clone();
        }
        if o.sz.is_some() {
            self.sz = o.sz;
        }
        if o.font.is_some() {
            self.font = o.font.clone();
        }
    }
}

/// Mise en forme effective d'un morceau de texte.
#[derive(Clone, Debug, PartialEq)]
struct Eff {
    b: bool,
    i: bool,
    u: bool,
    color: Option<String>,
    /// demi-points
    sz: u32,
    font: String,
}

#[derive(Default, Debug)]
struct Style {
    based_on: Option<String>,
    rpr: RProps,
    jc: Option<Align>,
    /// (numId, niveau)
    num: Option<(String, u32)>,
    /// style du paragraphe suivant (Titre -> Normal)
    next: Option<String>,
}

#[derive(Default)]
struct Ctx {
    styles: HashMap<String, Style>,
    default_para: Option<String>,
    default_char: Option<String>,
    doc: RProps,
    major_font: String,
    minor_font: String,
    /// numId -> abstractNumId
    nums: Vec<(String, String)>,
    /// abstractNumId -> niveau -> format (bullet, decimal…)
    formats: HashMap<String, HashMap<u32, String>>,
    /// Id de relation -> adresse des liens
    links: HashMap<String, String>,
    def: Option<Eff>,
}

fn on_off(n: Node) -> bool {
    !matches!(n.attr("val"), Some("0" | "false" | "off"))
}

fn half_points_to_px(hp: u32) -> u32 {
    ((hp as f64) * 2.0 / 3.0).round() as u32
}

fn px_to_half_points(px: u32) -> u32 {
    ((px as f64) * 1.5).round() as u32
}

impl Ctx {
    fn rprops(&self, n: Option<Node>) -> RProps {
        let mut p = RProps::default();
        let Some(n) = n else { return p };
        for c in n.elements() {
            match c.local() {
                "b" => p.b = Some(on_off(c)),
                "i" => p.i = Some(on_off(c)),
                "u" => p.u = Some(c.attr("val") != Some("none")),
                "color" => {
                    p.color = Some(match c.attr("val") {
                        Some(v) if v.len() == 6 && v.chars().all(|c| c.is_ascii_hexdigit()) => {
                            Some(format!("#{}", v.to_ascii_lowercase()))
                        }
                        _ => None,
                    })
                }
                "sz" => p.sz = c.attr("val").and_then(|v| v.parse().ok()),
                "rFonts" => {
                    let theme = c.attr("asciiTheme").or(c.attr("hAnsiTheme"));
                    p.font = match theme {
                        Some(t) if t.starts_with("major") && !self.major_font.is_empty() => Some(self.major_font.clone()),
                        Some(t) if t.starts_with("minor") && !self.minor_font.is_empty() => Some(self.minor_font.clone()),
                        _ => c.attr("ascii").or(c.attr("hAnsi")).map(str::to_string),
                    }
                    .or(p.font.take());
                }
                _ => {}
            }
        }
        p
    }

    fn chain(&self, id: Option<&str>) -> Vec<&Style> {
        let mut out = Vec::new();
        let mut cur = id.map(str::to_string);
        while let Some(i) = cur {
            if out.len() > 20 {
                break;
            }
            let Some(s) = self.styles.get(&i) else { break };
            out.push(s);
            cur = s.based_on.clone();
        }
        out.reverse();
        out
    }

    fn para_style<'a>(&'a self, id: Option<&'a str>) -> Option<&'a str> {
        id.or(self.default_para.as_deref())
    }

    fn eff(&self, para_style: Option<&str>, rstyle: Option<&str>, direct: &RProps) -> Eff {
        let mut p = self.doc.clone();
        for s in self.chain(self.para_style(para_style)) {
            p.apply(&s.rpr);
        }
        for s in self.chain(rstyle.or(self.default_char.as_deref())) {
            p.apply(&s.rpr);
        }
        p.apply(direct);
        Eff {
            b: p.b.unwrap_or(false),
            i: p.i.unwrap_or(false),
            u: p.u.unwrap_or(false),
            color: p.color.flatten(),
            sz: p.sz.unwrap_or(20),
            font: p.font.unwrap_or_default(),
        }
    }

    fn def(&self) -> Eff {
        self.def.clone().unwrap_or_else(|| self.eff(None, None, &RProps::default()))
    }

    /// Mise en forme affichée par Notes : ce qui diffère du texte normal du document.
    fn display(&self, e: &Eff) -> Run {
        let d = self.def();
        Run {
            text: String::new(),
            b: e.b,
            i: e.i,
            u: e.u,
            color: if e.color != d.color { e.color.clone() } else { None },
            size: (half_points_to_px(e.sz) != half_points_to_px(d.sz)).then(|| half_points_to_px(e.sz)),
            font: (e.font != d.font && !e.font.is_empty()).then(|| e.font.clone()),
            link: None,
        }
    }

    fn style_align(&self, id: Option<&str>) -> Align {
        self.chain(self.para_style(id)).iter().rev().find_map(|s| s.jc).unwrap_or_default()
    }

    fn style_num(&self, id: Option<&str>) -> Option<(String, u32)> {
        self.chain(self.para_style(id)).iter().rev().find_map(|s| s.num.clone())
    }

    fn num_kind(&self, num: Option<&(String, u32)>) -> Kind {
        let Some((id, lvl)) = num else { return Kind::P };
        if id == "0" {
            return Kind::P;
        }
        let fmt = self
            .nums
            .iter()
            .find(|(n, _)| n == id)
            .and_then(|(_, a)| self.formats.get(a))
            .and_then(|lv| lv.get(lvl).or(lv.get(&0)))
            .map(String::as_str);
        match fmt {
            Some("bullet") => Kind::Ul,
            Some("none") | None => Kind::P,
            _ => Kind::Ol,
        }
    }

    fn load(pkg: &mut Package, rels: &Rels) -> Result<Ctx, String> {
        let mut ctx = Ctx::default();
        if let Some(t) = rels.by_type("theme") {
            if let Some(xml) = pkg.opt_text(&t.target)? {
                if let Ok(doc) = parse(&xml) {
                    for n in doc.descendants() {
                        let font = |n: Node| n.child("latin").and_then(|l| l.attr("typeface")).unwrap_or("").to_string();
                        if n.has_tag_name_local("majorFont") {
                            ctx.major_font = font(n);
                        } else if n.has_tag_name_local("minorFont") {
                            ctx.minor_font = font(n);
                        }
                    }
                }
            }
        }
        if let Some(s) = rels.by_type("styles") {
            if let Some(xml) = pkg.opt_text(&s.target)? {
                let doc = parse(&xml)?;
                let root = doc.root_element();
                if let Some(d) = root.child("docDefaults") {
                    ctx.doc = ctx.rprops(d.child("rPrDefault").and_then(|r| r.child("rPr")));
                }
                for st in root.elements().filter(|n| n.local() == "style") {
                    let Some(id) = st.attr("styleId") else { continue };
                    let ty = st.attr("type").unwrap_or("paragraph");
                    if st.attr("default").is_some_and(|v| v == "1" || v == "true") {
                        match ty {
                            "paragraph" => ctx.default_para = Some(id.to_string()),
                            "character" => ctx.default_char = Some(id.to_string()),
                            _ => {}
                        }
                    }
                    if ty != "paragraph" && ty != "character" {
                        continue;
                    }
                    let ppr = st.child("pPr");
                    let style = Style {
                        based_on: st.child("basedOn").and_then(|b| b.attr("val")).map(str::to_string),
                        rpr: ctx.rprops(st.child("rPr")),
                        jc: ppr.and_then(|p| p.child("jc")).and_then(|j| j.attr("val")).map(jc_align),
                        num: ppr.and_then(|p| p.child("numPr")).map(num_of),
                        next: st.child("next").and_then(|b| b.attr("val")).map(str::to_string),
                    };
                    ctx.styles.insert(id.to_string(), style);
                }
            }
        }
        if let Some(n) = rels.by_type("numbering") {
            if let Some(xml) = pkg.opt_text(&n.target)? {
                let doc = parse(&xml)?;
                for el in doc.root_element().elements() {
                    match el.local() {
                        "abstractNum" => {
                            let id = el.attr("abstractNumId").unwrap_or_default().to_string();
                            let mut lv = HashMap::new();
                            for l in el.elements().filter(|l| l.local() == "lvl") {
                                let ilvl = l.attr("ilvl").and_then(|v| v.parse().ok()).unwrap_or(0);
                                let fmt = l.child("numFmt").and_then(|f| f.attr("val")).unwrap_or("decimal");
                                lv.insert(ilvl, fmt.to_string());
                            }
                            ctx.formats.insert(id, lv);
                        }
                        "num" => {
                            let id = el.attr("numId").unwrap_or_default().to_string();
                            let a = el.child("abstractNumId").and_then(|a| a.attr("val")).unwrap_or_default().to_string();
                            ctx.nums.push((id, a));
                        }
                        _ => {}
                    }
                }
            }
        }
        for r in &rels.list {
            if r.external && r.ty == REL_HYPERLINK {
                if let Some(url) = normalize_link(&r.target) {
                    ctx.links.insert(r.id.clone(), url);
                }
            }
        }
        ctx.def = Some(ctx.eff(None, None, &RProps::default()));
        Ok(ctx)
    }
}

fn jc_align(v: &str) -> Align {
    match v {
        "center" => Align::Center,
        "right" | "end" => Align::Right,
        _ => Align::Left,
    }
}

fn num_of(n: Node) -> (String, u32) {
    let id = n.child("numId").and_then(|x| x.attr("val")).unwrap_or("0").to_string();
    let lvl = n.child("ilvl").and_then(|x| x.attr("val")).and_then(|v| v.parse().ok()).unwrap_or(0);
    (id, lvl)
}

/* ------------------------------ lecture ------------------------------ */

/// Modèle de morceau de texte d'origine : sa mise en forme affichée et son XML.
#[derive(Clone, Debug)]
struct RunTpl {
    style: Run,
    rpr: Option<String>,
    rstyle: Option<String>,
    children: Vec<(String, String)>,
}

#[derive(Debug, Default)]
struct PItem {
    style: Option<String>,
    ppr: Vec<(String, String)>,
    has_num: bool,
    kind: Kind,
    align: Align,
    lines: Vec<Vec<Run>>,
    tpl: Vec<RunTpl>,
    page_before: bool,
    page_after: bool,
    locked: bool,
}

#[derive(Debug)]
struct CItem {
    range: Range<usize>,
    tcpr: Option<String>,
    para: PItem,
    runs: Vec<Run>,
}

#[derive(Debug)]
struct RItem {
    range: Range<usize>,
    trpr: Option<String>,
    cells: Vec<CItem>,
}

#[derive(Debug)]
struct TItem {
    tblpr: Option<String>,
    grid: Vec<String>,
    rows: Vec<RItem>,
    header: bool,
}

#[derive(Debug)]
enum ItemKind {
    Para(PItem),
    Table(TItem),
    /// Affiché mais recopié tel quel.
    Locked(String),
    /// Non affiché (signets…), recopié après l'élément qui le précède.
    Hidden,
    Sect,
}

#[derive(Debug)]
struct Item {
    range: Range<usize>,
    kind: ItemKind,
}

struct Reader<'c> {
    ctx: &'c Ctx,
    src: &'c str,
}

const RUN_OK: &[&str] = &["rPr", "t", "tab", "br", "cr", "noBreakHyphen", "softHyphen", "lastRenderedPageBreak"];
const PARA_SKIP: &[&str] = &["pPr", "bookmarkStart", "bookmarkEnd", "proofErr", "permStart", "permEnd"];

impl<'c> Reader<'c> {
    fn para(&self, p: Node) -> PItem {
        let ppr = p.child("pPr");
        let style = ppr.and_then(|x| x.child("pStyle")).and_then(|x| x.attr("val")).map(str::to_string);
        let direct_num = ppr.and_then(|x| x.child("numPr")).map(num_of);
        let num = direct_num.clone().or_else(|| self.ctx.style_num(style.as_deref()));
        let align = match ppr.and_then(|x| x.child("jc")).and_then(|j| j.attr("val")) {
            Some(v) => jc_align(v),
            None => self.ctx.style_align(style.as_deref()),
        };
        let mut it = PItem {
            ppr: children_raw(ppr, self.src),
            has_num: direct_num.is_some(),
            kind: self.ctx.num_kind(num.as_ref()),
            align,
            lines: vec![Vec::new()],
            style,
            ..Default::default()
        };
        let mut seen_text = false;
        for c in p.elements() {
            match c.local() {
                n if PARA_SKIP.contains(&n) => {}
                "r" => self.run(c, None, &mut it, &mut seen_text),
                "hyperlink" => {
                    let link = c.attr("id").and_then(|id| self.ctx.links.get(id)).cloned();
                    for r in c.elements() {
                        match r.local() {
                            "r" => self.run(r, link.clone(), &mut it, &mut seen_text),
                            n if PARA_SKIP.contains(&n) => {}
                            _ => it.locked = true,
                        }
                    }
                }
                _ => it.locked = true,
            }
        }
        it
    }

    fn run(&self, r: Node, link: Option<String>, it: &mut PItem, seen_text: &mut bool) {
        let rpr = r.child("rPr");
        let rstyle = rpr.and_then(|x| x.child("rStyle")).and_then(|x| x.attr("val")).map(str::to_string);
        let direct = self.ctx.rprops(rpr);
        let eff = self.ctx.eff(it.style.as_deref(), rstyle.as_deref(), &direct);
        let mut style = self.ctx.display(&eff);
        it.tpl.push(RunTpl {
            style: style.clone(),
            rpr: rpr.map(|x| x.raw(self.src).to_string()),
            rstyle,
            children: children_raw(rpr, self.src),
        });
        style.link = link;
        for c in r.elements() {
            let name = c.local();
            if !RUN_OK.contains(&name) {
                it.locked = true;
                continue;
            }
            let text = match name {
                "t" => c.text().unwrap_or("").to_string(),
                "tab" => "\t".into(),
                "noBreakHyphen" => "-".into(),
                "br" if matches!(c.attr("type"), Some("page" | "column")) => {
                    if *seen_text {
                        it.page_after = true;
                    } else {
                        it.page_before = true;
                    }
                    continue;
                }
                "br" | "cr" => {
                    it.lines.push(Vec::new());
                    continue;
                }
                _ => continue,
            };
            if text.is_empty() {
                continue;
            }
            if it.page_after {
                // texte après un saut de page au milieu du paragraphe
                it.locked = true;
            }
            *seen_text = true;
            let line = it.lines.last_mut().expect("au moins une ligne");
            push_run(line, Run { text, ..style.clone() });
        }
    }

    fn table(&self, t: Node) -> Option<TItem> {
        let mut item = TItem {
            tblpr: t.child("tblPr").map(|x| x.raw(self.src).to_string()),
            grid: t
                .child("tblGrid")
                .map(|g| g.elements().filter(|c| c.local() == "gridCol").map(|c| c.raw(self.src).to_string()).collect())
                .unwrap_or_default(),
            rows: Vec::new(),
            header: false,
        };
        for tr in t.elements() {
            match tr.local() {
                "tblPr" | "tblGrid" | "bookmarkStart" | "bookmarkEnd" | "proofErr" => {}
                "tr" => {
                    let mut row = RItem {
                        range: tr.range(),
                        trpr: tr.child("trPr").map(|x| x.raw(self.src).to_string()),
                        cells: Vec::new(),
                    };
                    if item.rows.is_empty() {
                        item.header = tr.child("trPr").and_then(|x| x.child("tblHeader")).is_some_and(on_off);
                    }
                    for tc in tr.elements() {
                        match tc.local() {
                            "trPr" | "bookmarkStart" | "bookmarkEnd" => {}
                            "tc" => row.cells.push(self.cell(tc)?),
                            _ => return None,
                        }
                    }
                    item.rows.push(row);
                }
                _ => return None,
            }
        }
        (!item.rows.is_empty()).then_some(item)
    }

    fn cell(&self, tc: Node) -> Option<CItem> {
        let tcpr = tc.child("tcPr");
        if let Some(p) = tcpr {
            if p.child("gridSpan").is_some_and(|g| g.attr("val") != Some("1")) || p.child("vMerge").is_some() || p.child("hMerge").is_some() {
                return None;
            }
        }
        let mut first: Option<PItem> = None;
        let mut runs = Vec::new();
        for c in tc.elements() {
            match c.local() {
                "tcPr" | "bookmarkStart" | "bookmarkEnd" => {}
                "p" => {
                    let p = self.para(c);
                    if p.locked {
                        return None;
                    }
                    for line in &p.lines {
                        if !runs.is_empty() && !line.is_empty() {
                            push_run(&mut runs, plain_run(" "));
                        }
                        for r in line {
                            push_run(&mut runs, r.clone());
                        }
                    }
                    first.get_or_insert(p);
                }
                _ => return None,
            }
        }
        Some(CItem { range: tc.range(), tcpr: tcpr.map(|x| x.raw(self.src).to_string()), para: first.unwrap_or_default(), runs })
    }
}

/// Texte d'un élément verrouillé, avec la nature du contenu spécial.
fn locked_text(n: Node) -> String {
    let mut text = String::new();
    let mut label: Option<&str> = None;
    for d in n.descendants() {
        match d.local() {
            "t" if d.parent().is_some_and(|p| p.local() == "r") => text.push_str(d.text().unwrap_or("")),
            "tab" if d.parent().is_some_and(|p| p.local() == "r") => text.push(' '),
            "drawing" | "pict" | "imagedata" => label = label.or(Some("Image")),
            "object" => label = label.or(Some("Objet")),
            "oMath" => label = label.or(Some("Équation")),
            "tbl" => label = label.or(Some("Tableau")),
            "fldChar" | "fldSimple" | "instrText" => label = label.or(Some("Champ")),
            "ins" | "del" => label = label.or(Some("Modification suivie")),
            "footnoteReference" | "endnoteReference" => label = label.or(Some("Note")),
            "commentReference" => label = label.or(Some("Commentaire")),
            "br" if d.attr("type") == Some("page") => label = label.or(Some("Saut de page")),
            _ => {}
        }
    }
    if n.local() == "sdt" && label.is_none() {
        label = Some("Contenu");
    }
    let mut text: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() > 300 {
        text = text.chars().take(300).collect::<String>() + "…";
    }
    match (label, text.is_empty()) {
        (Some(l), true) => format!("[{l}]"),
        (Some(l), false) => format!("[{l}] {text}"),
        (None, _) => text,
    }
}

struct Parsed {
    items: Vec<Item>,
    /// Plage du contenu de <w:body> (sans ses balises).
    inner: Range<usize>,
    /// `<w:body/>` vide : plage de l'élément entier.
    empty_body: Option<Range<usize>>,
    locked: bool,
}

fn parse_body(ctx: &Ctx, xml: &str, doc: &roxmltree::Document) -> Result<Parsed, String> {
    let body = doc.root_element().child("body").ok_or("document Word sans contenu")?;
    let reader = Reader { ctx, src: xml };
    let tag = start_tag(&body, xml);
    let raw = body.raw(xml);
    let empty_body = raw.ends_with("/>").then(|| body.range());
    let inner = if empty_body.is_some() {
        body.range().end..body.range().end
    } else {
        let end = body.range().start + raw.rfind("</").unwrap_or(raw.len());
        body.range().start + tag.len()..end
    };
    let mut items = Vec::new();
    let mut locked = false;
    for c in body.elements() {
        let kind = match c.local() {
            "p" => {
                let p = reader.para(c);
                if p.locked {
                    locked = true;
                    ItemKind::Locked(locked_text(c))
                } else {
                    ItemKind::Para(p)
                }
            }
            "tbl" => match reader.table(c) {
                Some(t) => ItemKind::Table(t),
                None => {
                    locked = true;
                    ItemKind::Locked(locked_text(c))
                }
            },
            "sectPr" => ItemKind::Sect,
            "bookmarkStart" | "bookmarkEnd" | "proofErr" | "permStart" | "permEnd" => ItemKind::Hidden,
            _ => {
                locked = true;
                ItemKind::Locked(locked_text(c))
            }
        };
        items.push(Item { range: c.range(), kind });
    }
    Ok(Parsed { items, inner, empty_body, locked })
}

fn item_blocks(i: usize, item: &Item) -> Vec<Block> {
    let src = |k: usize| Some(if k == 0 { format!("d:{i}") } else { format!("d:{i}.{k}") });
    match &item.kind {
        ItemKind::Para(p) => p
            .lines
            .iter()
            .enumerate()
            .map(|(k, line)| Block { kind: p.kind, align: p.align, runs: line.clone(), src: src(k), ..Default::default() })
            .collect(),
        ItemKind::Table(t) => vec![Block {
            kind: Kind::Table,
            rows: t.rows.iter().map(|r| r.cells.iter().map(|c| c.runs.clone()).collect()).collect(),
            header: t.header,
            src: src(0),
            ..Default::default()
        }],
        ItemKind::Locked(text) => vec![Block { runs: vec![plain_run(text)], src: src(0), lock: true, ..Default::default() }],
        ItemKind::Hidden | ItemKind::Sect => Vec::new(),
    }
}

fn main_part(pkg: &mut Package) -> Result<String, String> {
    let rels = pkg.rels("")?;
    Ok(rels.by_type("officeDocument").map(|r| r.target.clone()).unwrap_or_else(|| "word/document.xml".into()))
}

pub fn read(bytes: &[u8]) -> Result<Opened, String> {
    let mut pkg = Package::open(bytes)?;
    let part = main_part(&mut pkg)?;
    let xml = pkg.text(&part)?;
    let rels = pkg.rels(&part)?;
    let ctx = Ctx::load(&mut pkg, &rels)?;
    let doc = parse(&xml)?;
    let parsed = parse_body(&ctx, &xml, &doc)?;
    let mut blocks = Vec::new();
    for (i, item) in parsed.items.iter().enumerate() {
        blocks.extend(item_blocks(i, item));
    }
    let mut opened = Opened { blocks, ..Default::default() };
    if !prefix_ok(&doc, "w", W) {
        opened.readonly = true;
        opened.notice = Some("Ce document Word utilise une structure que Notes ne sait pas réécrire sans risque : il est ouvert en lecture seule.".into());
    } else if parsed.locked {
        opened.notice = Some("Les éléments grisés (images, champs, sommaire…) sont gardés tels quels dans le document.".into());
    }
    Ok(opened)
}

/* ------------------------------ écriture ------------------------------ */

struct Writer<'c> {
    ctx: &'c Ctx,
    links_ok: bool,
    /// adresse -> Id de relation
    link_ids: HashMap<String, String>,
    rels: &'c Rels,
    new_rels: Vec<(String, String, String, bool)>,
    /// (numId puces, numId numéros) créés par Notes
    new_nums: Option<(String, String)>,
    max_abstract: u64,
    max_num: u64,
}

fn src_index(src: Option<&str>) -> Option<(usize, usize)> {
    let rest = src?.strip_prefix("d:")?;
    let (i, k) = match rest.split_once('.') {
        Some((i, k)) => (i, k.parse().ok()?),
        None => (rest, 0),
    };
    Some((i.parse().ok()?, k))
}

enum Unit<'b> {
    Base(usize, Vec<&'b Block>, Vec<usize>),
    New(&'b Block, Option<usize>),
}

impl<'c> Writer<'c> {
    fn link_id(&mut self, url: &str) -> Option<String> {
        if !self.links_ok {
            return None;
        }
        if let Some(id) = self.link_ids.get(url) {
            return Some(id.clone());
        }
        let id = self.rels.fresh_id(self.new_rels.len() + 1);
        let id = if self.new_rels.iter().any(|r| r.0 == id) { format!("{id}x{}", self.new_rels.len()) } else { id };
        self.new_rels.push((id.clone(), REL_HYPERLINK.into(), url.into(), true));
        self.link_ids.insert(url.into(), id.clone());
        Some(id)
    }

    fn num_for(&mut self, kind: Kind) -> String {
        let want_bullet = kind == Kind::Ul;
        let mut ids: Vec<&(String, String)> = self.ctx.nums.iter().collect();
        ids.sort_by_key(|(n, _)| n.parse::<u64>().unwrap_or(u64::MAX));
        for (num, abs) in ids {
            if num == "0" {
                continue;
            }
            if let Some(f) = self.ctx.formats.get(abs).and_then(|l| l.get(&0)) {
                if f != "none" && (f == "bullet") == want_bullet {
                    return num.clone();
                }
            }
        }
        if self.new_nums.is_none() {
            let b = self.max_num + 1;
            self.new_nums = Some(((b).to_string(), (b + 1).to_string()));
        }
        let (b, o) = self.new_nums.clone().unwrap();
        if want_bullet {
            b
        } else {
            o
        }
    }

    /// Modèle pour un paragraphe ajouté après `p` quand le style de `p` désigne un autre style suivant.
    fn next_style(&self, p: &PItem) -> Option<PItem> {
        let id = self.ctx.para_style(p.style.as_deref())?;
        let next = self.ctx.styles.get(id)?.next.clone()?;
        if next == id || !self.ctx.styles.contains_key(&next) {
            return None;
        }
        let is_default = self.ctx.default_para.as_deref() == Some(next.as_str());
        Some(PItem {
            ppr: if is_default { Vec::new() } else { vec![("pStyle".into(), format!("<w:pStyle w:val=\"{}\"/>", esc(&next)))] },
            style: (!is_default).then_some(next),
            kind: Kind::P,
            align: self.ctx.style_align(None),
            ..Default::default()
        })
    }

    fn rpr_for(&self, para_style: Option<&str>, tpls: &[RunTpl], run: &Run) -> String {
        let mut wanted = run.clone();
        wanted.text.clear();
        wanted.link = None;
        if let Some(t) = tpls.iter().find(|t| same_style(&t.style, &wanted)) {
            return t.rpr.clone().unwrap_or_default();
        }
        let base = tpls.first();
        let rstyle = base.and_then(|t| t.rstyle.as_deref());
        let modeled = ["rFonts", "b", "i", "u", "color", "sz", "szCs"];
        let kept: Vec<(String, String)> =
            base.map(|t| t.children.iter().filter(|(n, _)| !modeled.contains(&n.as_str())).cloned().collect()).unwrap_or_default();
        let eff = self.ctx.eff(para_style, rstyle, &RProps::default());
        let def = self.ctx.def();
        let mut set: Vec<(&str, Option<String>)> = Vec::new();
        let flag = |name: &str, on: bool| if on { format!("<w:{name}/>") } else { format!("<w:{name} w:val=\"0\"/>") };
        if run.b != eff.b {
            set.push(("b", Some(flag("b", run.b))));
        }
        if run.i != eff.i {
            set.push(("i", Some(flag("i", run.i))));
        }
        if run.u != eff.u {
            set.push(("u", Some(format!("<w:u w:val=\"{}\"/>", if run.u { "single" } else { "none" }))));
        }
        let color = run.color.clone().or(def.color.clone());
        if color != eff.color {
            let v = color.as_deref().map(|c| c.trim_start_matches('#').to_ascii_uppercase()).unwrap_or_else(|| "auto".into());
            set.push(("color", Some(format!("<w:color w:val=\"{v}\"/>"))));
        }
        let px = run.size.unwrap_or_else(|| half_points_to_px(def.sz));
        if px != half_points_to_px(eff.sz) {
            let hp = if run.size.is_none() { def.sz } else { px_to_half_points(px) };
            set.push(("sz", Some(format!("<w:sz w:val=\"{hp}\"/>"))));
            set.push(("szCs", Some(format!("<w:szCs w:val=\"{hp}\"/>"))));
        }
        let font = run.font.clone().unwrap_or_else(|| def.font.clone());
        if font != eff.font && !font.is_empty() {
            let f = esc(&font);
            set.push(("rFonts", Some(format!("<w:rFonts w:ascii=\"{f}\" w:hAnsi=\"{f}\" w:cs=\"{f}\"/>"))));
        }
        let children = patch_children(&kept, &set, RPR_ORDER);
        if children.is_empty() {
            String::new()
        } else {
            format!("<w:rPr>{}</w:rPr>", children.into_iter().map(|(_, x)| x).collect::<String>())
        }
    }

    fn runs_xml(&mut self, para_style: Option<&str>, tpls: &[RunTpl], runs: &[Run]) -> String {
        let mut out = String::new();
        let mut open_link: Option<String> = None;
        for run in runs.iter().filter(|r| !r.text.is_empty()) {
            let link = run.link.as_deref().and_then(|u| self.link_id(u));
            if open_link != link {
                if open_link.is_some() {
                    out.push_str("</w:hyperlink>");
                }
                if let Some(id) = &link {
                    out.push_str(&format!("<w:hyperlink r:id=\"{}\" w:history=\"1\">", esc(id)));
                }
                open_link = link;
            }
            let rpr = self.rpr_for(para_style, tpls, run);
            for (k, piece) in run.text.split('\t').enumerate() {
                if k > 0 {
                    out.push_str(&format!("<w:r>{rpr}<w:tab/></w:r>"));
                }
                if !piece.is_empty() {
                    out.push_str(&format!("<w:r>{rpr}<w:t xml:space=\"preserve\">{}</w:t></w:r>", esc(piece)));
                }
            }
        }
        if open_link.is_some() {
            out.push_str("</w:hyperlink>");
        }
        out
    }

    /// Propriétés de paragraphe pour `kind` / `align`, à partir de celles du modèle.
    fn ppr_for(&mut self, tpl: Option<&PItem>, same: bool, kind: Kind, align: Align) -> String {
        let empty = PItem::default();
        let t = tpl.unwrap_or(&empty);
        let mut children = t.ppr.clone();
        if !same {
            children.retain(|(n, _)| n != "sectPr" && n != "pPrChange");
        }
        if !(same && t.kind == kind && t.align == align) {
            let style = t.style.as_deref();
            let mut set: Vec<(&str, Option<String>)> = Vec::new();
            if align == self.ctx.style_align(style) {
                set.push(("jc", None));
            } else {
                let v = match align {
                    Align::Left => "left",
                    Align::Center => "center",
                    Align::Right => "right",
                };
                set.push(("jc", Some(format!("<w:jc w:val=\"{v}\"/>"))));
            }
            let style_kind = self.ctx.num_kind(self.ctx.style_num(style).as_ref());
            match kind {
                Kind::P | Kind::Table => {
                    if style_kind != Kind::P {
                        set.push(("numPr", Some("<w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"0\"/></w:numPr>".into())));
                    } else {
                        set.push(("numPr", None));
                    }
                }
                k => {
                    if !(t.kind == k && t.has_num) {
                        if style_kind == k {
                            set.push(("numPr", None));
                        } else {
                            let id = self.num_for(k);
                            set.push(("numPr", Some(format!("<w:numPr><w:ilvl w:val=\"0\"/><w:numId w:val=\"{id}\"/></w:numPr>"))));
                        }
                    }
                }
            }
            children = patch_children(&children, &set, PPR_ORDER);
        }
        if children.is_empty() {
            String::new()
        } else {
            format!("<w:pPr>{}</w:pPr>", children.into_iter().map(|(_, x)| x).collect::<String>())
        }
    }

    fn para_xml(&mut self, tpl: Option<&PItem>, same: bool, lines: &[&Block]) -> String {
        let first = lines[0];
        let kind = if first.kind == Kind::Table { Kind::P } else { first.kind };
        let ppr = self.ppr_for(tpl, same, kind, first.align);
        let style = tpl.and_then(|t| t.style.clone());
        let tpls = tpl.map(|t| t.tpl.clone()).unwrap_or_default();
        let mut out = format!("<w:p>{ppr}");
        if same && tpl.is_some_and(|t| t.page_before) {
            out.push_str("<w:r><w:br w:type=\"page\"/></w:r>");
        }
        for (k, line) in lines.iter().enumerate() {
            if k > 0 {
                out.push_str("<w:r><w:br/></w:r>");
            }
            out.push_str(&self.runs_xml(style.as_deref(), &tpls, &line.runs));
        }
        if same && tpl.is_some_and(|t| t.page_after) {
            out.push_str("<w:r><w:br w:type=\"page\"/></w:r>");
        }
        out.push_str("</w:p>");
        out
    }

    fn cell_xml(&mut self, tpl: Option<&CItem>, runs: &[Run], width: Option<u32>) -> String {
        let tcpr = match (tpl.and_then(|c| c.tcpr.clone()), width) {
            (Some(t), _) => t,
            (None, Some(w)) => format!("<w:tcPr><w:tcW w:w=\"{w}\" w:type=\"dxa\"/></w:tcPr>"),
            (None, None) => String::new(),
        };
        let para = tpl.map(|c| &c.para);
        let ppr = para.map(|p| p.ppr.iter().filter(|(n, _)| n != "sectPr").map(|(_, x)| x.as_str()).collect::<String>()).unwrap_or_default();
        let ppr = if ppr.is_empty() { String::new() } else { format!("<w:pPr>{ppr}</w:pPr>") };
        let style = para.and_then(|p| p.style.clone());
        let tpls = para.map(|p| p.tpl.clone()).unwrap_or_default();
        let body = self.runs_xml(style.as_deref(), &tpls, runs);
        format!("<w:tc>{tcpr}<w:p>{ppr}{body}</w:p></w:tc>")
    }

    fn table_xml(&mut self, src: &str, t: &TItem, b: &Block) -> String {
        let cols = b.rows.first().map(Vec::len).unwrap_or(0);
        let mut grid: Vec<String> = t.grid.iter().take(cols).cloned().collect();
        while grid.len() < cols {
            grid.push(grid.last().cloned().unwrap_or_else(|| format!("<w:gridCol w:w=\"{}\"/>", 9000 / cols.max(1))));
        }
        let mut out = format!("<w:tbl>{}<w:tblGrid>{}</w:tblGrid>", t.tblpr.clone().unwrap_or_default(), grid.concat());
        for (ri, row) in b.rows.iter().enumerate() {
            let base = t.rows.get(ri);
            if let Some(br) = base {
                if br.cells.len() == row.len() && br.cells.iter().zip(row).all(|(c, r)| &c.runs == r) {
                    out.push_str(&src[br.range.clone()]);
                    continue;
                }
            }
            let tpl_row = base.or(t.rows.last());
            out.push_str("<w:tr>");
            if let Some(trpr) = tpl_row.and_then(|r| r.trpr.as_deref()) {
                out.push_str(trpr);
            }
            for (ci, cell) in row.iter().enumerate() {
                let same = base.and_then(|br| br.cells.get(ci));
                if let Some(c) = same.filter(|c| &c.runs == cell) {
                    out.push_str(&src[c.range.clone()]);
                    continue;
                }
                let tpl = same.or_else(|| tpl_row.and_then(|r| r.cells.get(ci).or(r.cells.last())));
                out.push_str(&self.cell_xml(tpl, cell, None));
            }
            out.push_str("</w:tr>");
        }
        out.push_str("</w:tbl>");
        out
    }

    fn new_table_xml(&mut self, b: &Block) -> String {
        let cols = b.rows.first().map(Vec::len).unwrap_or(1).max(1);
        let w = (9000 / cols) as u32;
        let border = |n: &str| format!("<w:{n} w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"auto\"/>");
        let mut out = format!(
            "<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblBorders>{}{}{}{}{}{}</w:tblBorders><w:tblLook w:val=\"04A0\"/></w:tblPr><w:tblGrid>{}</w:tblGrid>",
            border("top"),
            border("left"),
            border("bottom"),
            border("right"),
            border("insideH"),
            border("insideV"),
            format!("<w:gridCol w:w=\"{w}\"/>").repeat(cols)
        );
        for (ri, row) in b.rows.iter().enumerate() {
            out.push_str("<w:tr>");
            if ri == 0 && b.header {
                out.push_str("<w:trPr><w:tblHeader/></w:trPr>");
            }
            for cell in row {
                let mut runs = cell.clone();
                if ri == 0 && b.header {
                    for r in &mut runs {
                        r.b = true;
                    }
                }
                out.push_str(&self.cell_xml(None, &runs, Some(w)));
            }
            out.push_str("</w:tr>");
        }
        out.push_str("</w:tbl>");
        out
    }
}

/// Regroupe les blocs par élément d'origine.
fn units<'b>(items: &[Item], blocks: &'b [Block]) -> Vec<Unit<'b>> {
    let mut out: Vec<Unit> = Vec::new();
    let mut used = HashSet::new();
    for b in blocks {
        let idx = src_index(b.src.as_deref()).filter(|(i, _)| items.get(*i).is_some_and(|it| !matches!(it.kind, ItemKind::Hidden | ItemKind::Sect)));
        let Some((i, k)) = idx else {
            out.push(Unit::New(b, None));
            continue;
        };
        if let Some(Unit::Base(j, lines, ks)) = out.last_mut() {
            if *j == i && matches!(items[i].kind, ItemKind::Para(_)) && b.kind != Kind::Table && !ks.contains(&k) {
                lines.push(b);
                ks.push(k);
                continue;
            }
        }
        if used.insert(i) {
            out.push(Unit::Base(i, vec![b], vec![k]));
        } else {
            out.push(Unit::New(b, Some(i)));
        }
    }
    out
}

pub fn write(base: &[u8], blocks: &[Block]) -> Result<Vec<u8>, String> {
    let mut pkg = Package::open(base)?;
    let part = main_part(&mut pkg)?;
    let xml = pkg.text(&part)?;
    let rels = pkg.rels(&part)?;
    let ctx = Ctx::load(&mut pkg, &rels)?;
    let doc = parse(&xml)?;
    if !prefix_ok(&doc, "w", W) {
        return Err("Ce document Word ne peut pas être modifié par Notes.".into());
    }
    let parsed = parse_body(&ctx, &xml, &doc)?;
    let items = &parsed.items;

    let mut w = Writer {
        ctx: &ctx,
        links_ok: prefix_ok(&doc, "r", R),
        link_ids: HashMap::new(),
        rels: &rels,
        new_rels: Vec::new(),
        new_nums: None,
        max_abstract: 0,
        max_num: 0,
    };
    for r in &rels.list {
        if r.external && r.ty == REL_HYPERLINK {
            if let Some(u) = normalize_link(&r.target) {
                w.link_ids.entry(u).or_insert_with(|| r.id.clone());
            }
        }
    }
    w.max_num = ctx.nums.iter().filter_map(|(n, _)| n.parse().ok()).max().unwrap_or(0).max(9100);
    w.max_abstract = ctx.formats.keys().filter_map(|n| n.parse().ok()).max().unwrap_or(0).max(9100);

    let mut body = String::new();
    // éléments cachés placés avant le premier élément affiché
    let mut lead = 0;
    while lead < items.len() && matches!(items[lead].kind, ItemKind::Hidden) {
        body.push_str(&xml[items[lead].range.clone()]);
        lead += 1;
    }
    let mut last_para: Option<usize> = None;
    let mut last_is_table = false;
    for unit in units(items, blocks) {
        match unit {
            Unit::Base(i, lines, _) => {
                let item = &items[i];
                match &item.kind {
                    ItemKind::Para(p) => {
                        let base_blocks = item_blocks(i, item);
                        let same = base_blocks.len() == lines.len() && base_blocks.iter().zip(&lines).all(|(a, b)| a.same_content(b));
                        if same {
                            body.push_str(&xml[item.range.clone()]);
                        } else {
                            body.push_str(&w.para_xml(Some(p), true, &lines));
                        }
                        last_para = Some(i);
                        last_is_table = false;
                    }
                    ItemKind::Table(t) => {
                        let b = lines[0];
                        if b.kind == Kind::Table {
                            let base_rows: Vec<Vec<Vec<Run>>> = t.rows.iter().map(|r| r.cells.iter().map(|c| c.runs.clone()).collect()).collect();
                            if base_rows == b.rows {
                                body.push_str(&xml[item.range.clone()]);
                            } else {
                                body.push_str(&w.table_xml(&xml, t, b));
                            }
                            last_is_table = true;
                        } else {
                            let tpl = last_para.and_then(|j| match &items[j].kind {
                                ItemKind::Para(p) => Some(p),
                                _ => None,
                            });
                            body.push_str(&w.para_xml(tpl, false, &lines));
                            last_is_table = false;
                        }
                    }
                    _ => {
                        body.push_str(&xml[item.range.clone()]);
                        last_is_table = false;
                    }
                }
                // signets et autres éléments cachés qui suivaient cet élément
                let mut j = i + 1;
                while j < items.len() && matches!(items[j].kind, ItemKind::Hidden) && j >= lead {
                    body.push_str(&xml[items[j].range.clone()]);
                    j += 1;
                }
            }
            Unit::New(b, tpl) => {
                if b.lock {
                    continue;
                }
                if b.kind == Kind::Table {
                    if !b.rows.is_empty() {
                        body.push_str(&w.new_table_xml(b));
                        last_is_table = true;
                    }
                    continue;
                }
                let t = tpl.or(last_para).and_then(|j| match &items[j].kind {
                    ItemKind::Para(p) => Some(p),
                    _ => None,
                });
                // sous un titre, un nouveau paragraphe prend le style suivant (comme dans Word)
                let next = if tpl.is_none() { t.and_then(|p| w.next_style(p)) } else { None };
                body.push_str(&w.para_xml(next.as_ref().or(t), false, &[b]));
                last_is_table = false;
            }
        }
    }
    if last_is_table || body.is_empty() {
        body.push_str("<w:p/>");
    }
    for it in items.iter().filter(|it| matches!(it.kind, ItemKind::Sect)) {
        body.push_str(&xml[it.range.clone()]);
    }

    let new_xml = match &parsed.empty_body {
        Some(r) => format!("{}<w:body>{body}</w:body>{}", &xml[..r.start], &xml[r.end..]),
        None => format!("{}{}{}", &xml[..parsed.inner.start], body, &xml[parsed.inner.end..]),
    };

    if new_xml == xml && w.new_rels.is_empty() && w.new_nums.is_none() {
        // rien n'a changé : le document d'origine est rendu tel quel
        return Ok(base.to_vec());
    }
    let mut replace = HashMap::new();
    let mut add = Vec::new();
    replace.insert(part.clone(), new_xml.into_bytes());

    let mut new_rels = w.new_rels.clone();
    if let Some((bullet, decimal)) = w.new_nums.clone() {
        let a1 = w.max_abstract + 1;
        let a2 = w.max_abstract + 2;
        let lvl = |fmt: &str, text: &str| {
            format!(
                "<w:lvl w:ilvl=\"0\"><w:start w:val=\"1\"/><w:numFmt w:val=\"{fmt}\"/><w:lvlText w:val=\"{text}\"/><w:lvlJc w:val=\"left\"/><w:pPr><w:ind w:left=\"720\" w:hanging=\"360\"/></w:pPr></w:lvl>"
            )
        };
        let abstracts = format!(
            "<w:abstractNum w:abstractNumId=\"{a1}\"><w:multiLevelType w:val=\"hybridMultilevel\"/>{}</w:abstractNum><w:abstractNum w:abstractNumId=\"{a2}\"><w:multiLevelType w:val=\"hybridMultilevel\"/>{}</w:abstractNum>",
            lvl("bullet", "•"),
            lvl("decimal", "%1.")
        );
        let nums = format!(
            "<w:num w:numId=\"{bullet}\"><w:abstractNumId w:val=\"{a1}\"/></w:num><w:num w:numId=\"{decimal}\"><w:abstractNumId w:val=\"{a2}\"/></w:num>"
        );
        match rels.by_type("numbering").map(|r| r.target.clone()) {
            Some(target) if pkg.has(&target) => {
                let nx = pkg.text(&target)?;
                let nd = parse(&nx)?;
                if !prefix_ok(&nd, "w", W) {
                    return Err("Les listes de ce document ne peuvent pas être modifiées.".into());
                }
                let root = nd.root_element();
                let end = root.range().start + root.raw(&nx).rfind("</").unwrap_or(0);
                let first_num = root.elements().find(|e| e.local() == "num" || e.local() == "numIdMacAtCleanup").map(|e| e.range().start).unwrap_or(end);
                let cleanup = root.elements().find(|e| e.local() == "numIdMacAtCleanup").map(|e| e.range().start).unwrap_or(end);
                let out = format!("{}{}{}{}{}", &nx[..first_num], abstracts, &nx[first_num..cleanup], nums, &nx[cleanup..]);
                replace.insert(target, out.into_bytes());
            }
            _ => {
                let dir = part.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
                let target = if dir.is_empty() { "numbering.xml".to_string() } else { format!("{dir}/numbering.xml") };
                let content = format!(
                    "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n<w:numbering xmlns:w=\"{W}\">{abstracts}{nums}</w:numbering>"
                );
                add.push((target.clone(), content.into_bytes()));
                let ct = pkg.text("[Content_Types].xml")?;
                replace.insert("[Content_Types].xml".into(), add_override(&ct, &target, CT_NUMBERING).into_bytes());
                new_rels.push((rels.fresh_id(new_rels.len() + 100), REL_NUMBERING.into(), "numbering.xml".into(), false));
            }
        }
    }
    if !new_rels.is_empty() {
        let old = pkg.opt_text(&rels.name)?;
        replace.insert(rels.name.clone(), add_rels(old.as_deref(), &new_rels).into_bytes());
    }
    pkg.rewrite(&replace, &HashSet::new(), &add)
}

/* ------------------------- document neuf ------------------------- */

fn empty_package() -> Result<Vec<u8>, String> {
    let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n";
    new_package(&[
        (
            "[Content_Types].xml",
            format!("{head}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/><Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/></Types>"),
        ),
        (
            "_rels/.rels",
            format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>"),
        ),
        (
            "word/_rels/document.xml.rels",
            format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>"),
        ),
        (
            "word/styles.xml",
            format!("{head}<w:styles xmlns:w=\"{W}\"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:eastAsia=\"Calibri\" w:cs=\"Calibri\"/><w:sz w:val=\"22\"/><w:szCs w:val=\"22\"/><w:lang w:val=\"fr-FR\"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after=\"160\" w:line=\"259\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/></w:style></w:styles>"),
        ),
        (
            "word/document.xml",
            format!("{head}<w:document xmlns:w=\"{W}\" xmlns:r=\"{R}\"><w:body><w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1417\" w:right=\"1417\" w:bottom=\"1417\" w:left=\"1417\" w:header=\"708\" w:footer=\"708\" w:gutter=\"0\"/></w:sectPr></w:body></w:document>"),
        ),
    ])
}

/// Crée un document Word neuf.
pub fn create(blocks: &[Block]) -> Result<Vec<u8>, String> {
    let fresh: Vec<Block> = blocks.iter().filter(|b| !b.lock).map(|b| Block { src: None, ..b.clone() }).collect();
    write(&empty_package()?, &fresh)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::txt::Run;

    fn run(t: &str) -> Run {
        plain_run(t)
    }

    fn doc_with(body: &str, extra: &[(&str, String)]) -> Vec<u8> {
        let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";
        let mut parts = vec![
            ("[Content_Types].xml", format!("{head}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>")),
            ("_rels/.rels", format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>")),
            ("word/_rels/document.xml.rels", format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/><Relationship Id=\"rId5\" Type=\"{REL_HYPERLINK}\" Target=\"https://exemple.fr/\" TargetMode=\"External\"/></Relationships>")),
            ("word/styles.xml", format!("{head}<w:styles xmlns:w=\"{W}\"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val=\"22\"/><w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/></w:style><w:style w:type=\"paragraph\" w:styleId=\"Titre1\"><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:pPr><w:jc w:val=\"center\"/></w:pPr><w:rPr><w:b/><w:color w:val=\"2F5496\"/><w:sz w:val=\"32\"/></w:rPr></w:style></w:styles>")),
            ("word/document.xml", format!("{head}<w:document xmlns:w=\"{W}\" xmlns:r=\"{R}\" xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\"><w:body>{body}<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/></w:sectPr></w:body></w:document>")),
        ];
        for (n, c) in extra {
            parts.push((n, c.clone()));
        }
        new_package(&parts).unwrap()
    }

    fn doc_xml(bytes: &[u8]) -> String {
        Package::open(bytes).unwrap().text("word/document.xml").unwrap()
    }

    #[test]
    fn lecture_styles_listes_liens() {
        let body = r#"<w:p><w:pPr><w:pStyle w:val="Titre1"/></w:pPr><w:r><w:t>Mon titre</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Texte </w:t></w:r><w:r><w:rPr><w:i/><w:sz w:val="22"/></w:rPr><w:t>penché</w:t></w:r><w:hyperlink r:id="rId5"><w:r><w:t>lien</w:t></w:r></w:hyperlink><w:r><w:br/><w:t>ligne 2</w:t></w:r></w:p><w:p><w:r><w:drawing><wp:inline/></w:drawing></w:r></w:p>"#;
        let bytes = doc_with(body, &[]);
        let o = read(&bytes).unwrap();
        let b = &o.blocks;
        assert_eq!(b.len(), 4);
        assert_eq!(b[0].align, Align::Center);
        assert_eq!(b[0].runs, vec![Run { text: "Mon titre".into(), b: true, color: Some("#2f5496".into()), size: Some(21), ..Default::default() }]);
        assert_eq!(b[1].runs[0], run("Texte "));
        assert_eq!(b[1].runs[1], Run { text: "penché".into(), i: true, ..Default::default() });
        assert_eq!(b[1].runs[2].link.as_deref(), Some("https://exemple.fr/"));
        assert_eq!(b[1].src.as_deref(), Some("d:1"));
        assert_eq!(b[2].src.as_deref(), Some("d:1.1"));
        assert_eq!(b[2].runs, vec![run("ligne 2")]);
        assert!(b[3].lock);
        assert_eq!(b[3].runs[0].text, "[Image]");
        assert!(o.notice.is_some() && !o.readonly);
    }

    #[test]
    fn ecriture_garde_l_inchange() {
        let body = r#"<w:p w:rsidR="00AB"><w:pPr><w:pStyle w:val="Titre1"/></w:pPr><w:r><w:t>Titre</w:t></w:r></w:p><w:p><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>Bonjour</w:t></w:r></w:p><w:p><w:r><w:drawing><wp:inline/></w:drawing></w:r></w:p><w:p><w:r><w:t>Fin</w:t></w:r></w:p>"#;
        let bytes = doc_with(body, &[]);
        let o = read(&bytes).unwrap();

        // rien ne change -> document identique
        let same = write(&bytes, &o.blocks).unwrap();
        assert_eq!(doc_xml(&same), doc_xml(&bytes));

        // on modifie un paragraphe, on en ajoute un et on supprime « Fin »
        let mut blocks = o.blocks.clone();
        blocks[1].runs = vec![run("Bonjour "), Run { text: "à tous".into(), b: true, ..Default::default() }];
        blocks.pop();
        blocks.insert(2, Block { kind: Kind::Ul, runs: vec![run("point")], ..Default::default() });
        let out = write(&bytes, &blocks).unwrap();
        let x = doc_xml(&out);
        assert!(x.contains(r#"<w:p w:rsidR="00AB"><w:pPr><w:pStyle w:val="Titre1"/></w:pPr>"#), "titre recopié tel quel");
        assert!(x.contains("<wp:inline/>"), "image gardée");
        assert!(!x.contains(">Fin<"));
        // la mise en forme non gérée (surlignage d'origine) est gardée sur le texte modifié
        assert!(x.contains(r#"<w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t xml:space="preserve">Bonjour </w:t></w:r>"#), "{x}");
        assert!(x.contains(r#"<w:rPr><w:b/><w:highlight w:val="yellow"/></w:rPr><w:t xml:space="preserve">à tous</w:t>"#), "{x}");
        assert!(x.contains("<w:numId w:val="), "liste créée");
        let n = Package::open(&out).unwrap().text("word/numbering.xml").unwrap();
        assert!(n.contains("bullet"));

        // relu : même contenu
        let again = read(&out).unwrap();
        let texts: Vec<String> = again.blocks.iter().map(|b| runs_text(&b.runs)).collect();
        assert_eq!(texts, vec!["Titre", "Bonjour à tous", "point", "[Image]"]);
        assert_eq!(again.blocks[2].kind, Kind::Ul);
        assert!(again.blocks[1].runs[1].b);
    }

    #[test]
    fn titres_et_mise_en_forme() {
        let bytes = doc_with(r#"<w:p><w:pPr><w:pStyle w:val="Titre1"/></w:pPr><w:r><w:t>T</w:t></w:r></w:p>"#, &[]);
        let o = read(&bytes).unwrap();
        // texte ajouté sous le titre, sans gras ni couleur : le style est compensé
        let mut blocks = o.blocks.clone();
        blocks.push(Block { runs: vec![run("normal")], ..Default::default() });
        blocks.push(Block { align: Align::Right, runs: vec![Run { text: "grand".into(), size: Some(32), font: Some("Arial".into()), color: Some("#ff0000".into()), ..Default::default() }], ..Default::default() });
        let out = write(&bytes, &blocks).unwrap();
        let x = doc_xml(&out);
        assert_eq!(x.matches("Titre1").count(), 1, "le paragraphe ajouté sous le titre est en style Normal : {x}");
        assert!(x.contains(r#"<w:p><w:r><w:t xml:space="preserve">normal</w:t></w:r></w:p>"#), "{x}");
        let again = read(&out).unwrap();
        assert_eq!(again.blocks[1].runs, vec![run("normal")]);
        assert_eq!(again.blocks[1].align, Align::Left);
        assert_eq!(again.blocks[2].runs[0].size, Some(32));
        assert_eq!(again.blocks[2].runs[0].font.as_deref(), Some("Arial"));
        assert_eq!(again.blocks[2].runs[0].color.as_deref(), Some("#ff0000"));
        assert_eq!(again.blocks[2].align, Align::Right);
    }

    #[test]
    fn tableaux_word() {
        let cell = |t: &str| format!(r#"<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr><w:p><w:r><w:t>{t}</w:t></w:r></w:p></w:tc>"#);
        let body = format!(
            r#"<w:tbl><w:tblPr><w:tblStyle w:val="Grille"/></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid><w:tr>{}{}</w:tr><w:tr>{}{}</w:tr></w:tbl>"#,
            cell("a"),
            cell("b"),
            cell("c"),
            cell("d")
        );
        let bytes = doc_with(&body, &[]);
        let o = read(&bytes).unwrap();
        assert_eq!(o.blocks[0].kind, Kind::Table);
        let mut blocks = o.blocks.clone();
        blocks[0].rows[1][1] = vec![run("D")];
        blocks[0].rows.push(vec![vec![run("e")], vec![run("f")]]);
        blocks.push(Block { kind: Kind::Table, rows: vec![vec![vec![run("x")], vec![run("y")]]], ..Default::default() });
        let out = write(&bytes, &blocks).unwrap();
        let x = doc_xml(&out);
        assert!(x.contains(&cell("c")), "cellule inchangée recopiée");
        assert!(x.contains("Grille"));
        let again = read(&out).unwrap();
        let t = &again.blocks[0];
        assert_eq!(t.rows.len(), 3);
        assert_eq!(runs_text(&t.rows[1][1]), "D");
        assert_eq!(runs_text(&t.rows[2][0]), "e");
        assert_eq!(again.blocks.iter().filter(|b| b.kind == Kind::Table).count(), 2);
    }

    #[test]
    fn document_neuf() {
        let blocks = vec![
            Block { runs: vec![Run { text: "Titre".into(), b: true, size: Some(24), ..Default::default() }], ..Default::default() },
            Block { kind: Kind::Ol, runs: vec![run("un")], ..Default::default() },
            Block { kind: Kind::Ol, runs: vec![run("deux"), Run { text: " site".into(), link: Some("https://exemple.fr/".into()), ..Default::default() }], ..Default::default() },
            Block { runs: vec![run("a\tb & <c>")], ..Default::default() },
        ];
        let out = create(&blocks).unwrap();
        let again = read(&out).unwrap();
        assert_eq!(again.blocks.len(), 4);
        for (a, b) in again.blocks.iter().zip(&blocks) {
            assert!(a.same_content(b), "{a:?} != {b:?}");
        }
    }
}
