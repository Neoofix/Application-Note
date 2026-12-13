//! Classeurs Excel (.xlsx).
//!
//! Chaque feuille visible devient un titre (son nom) et un tableau `x:N` avec les valeurs
//! affichées des cellules. À l'enregistrement, seules les cellules dont le texte a changé
//! sont réécrites : formules, mise en forme, graphiques et autres feuilles sont gardés.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::Range;

use roxmltree::Node;

use super::*;
use crate::txt::{Block, Kind, Run};

const S: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/// Au-delà, la feuille est affichée en partie et le classeur ouvert en lecture seule.
const MAX_ROWS: u32 = 3000;
const MAX_COLS: u32 = 100;
const MAX_CELLS: u32 = 50_000;

/* ------------------------------ adresses ------------------------------ */

pub(crate) fn col_name(mut col: u32) -> String {
    let mut s = Vec::new();
    while col > 0 {
        let r = (col - 1) % 26;
        s.push(b'A' + r as u8);
        col = (col - 1) / 26;
    }
    s.reverse();
    String::from_utf8(s).unwrap_or_default()
}

fn parse_ref(r: &str) -> Option<(u32, u32)> {
    let letters: String = r.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
    let digits = &r[letters.len()..];
    if letters.is_empty() || letters.len() > 3 {
        return None;
    }
    let col = letters.chars().fold(0u32, |acc, c| acc * 26 + (c.to_ascii_uppercase() as u32 - 'A' as u32 + 1));
    let row: u32 = digits.trim_start_matches('$').parse().ok()?;
    (row > 0 && col > 0).then_some((row, col))
}

fn parse_range(r: &str) -> Option<((u32, u32), (u32, u32))> {
    let r = r.replace('$', "");
    match r.split_once(':') {
        Some((a, b)) => Some((parse_ref(a)?, parse_ref(b)?)),
        None => {
            let a = parse_ref(&r)?;
            Some((a, a))
        }
    }
}

/* ------------------------------ classeur ------------------------------ */

struct SheetRef {
    name: String,
    part: String,
    visible: bool,
}

struct Book {
    workbook: String,
    sheets: Vec<SheetRef>,
    strings: Vec<String>,
    /// style de cellule (attribut s) -> affichage des nombres
    styles: Vec<NumKind>,
}

fn text_of(n: Node) -> String {
    // <si> / <is> : <t> direct ou morceaux <r><t> (sans la phonétique <rPh>)
    let mut s = String::new();
    for c in n.elements() {
        match c.local() {
            "t" => s.push_str(c.text().unwrap_or("")),
            "r" => {
                if let Some(t) = c.child("t") {
                    s.push_str(t.text().unwrap_or(""));
                }
            }
            _ => {}
        }
    }
    s
}

fn load_book(pkg: &mut Package) -> Result<Book, String> {
    let root_rels = pkg.rels("")?;
    let workbook = root_rels.by_type("officeDocument").map(|r| r.target.clone()).unwrap_or_else(|| "xl/workbook.xml".into());
    let rels = pkg.rels(&workbook)?;
    let xml = pkg.text(&workbook)?;
    let doc = parse(&xml)?;
    let mut sheets = Vec::new();
    if let Some(list) = doc.root_element().child("sheets") {
        for s in list.elements().filter(|s| s.local() == "sheet") {
            let rel = s.attr("id").and_then(|id| rels.by_id(id));
            let is_sheet = rel.is_some_and(|r| r.ty.ends_with("/worksheet"));
            sheets.push(SheetRef {
                name: s.attr("name").unwrap_or("Feuille").to_string(),
                part: rel.map(|r| r.target.clone()).unwrap_or_default(),
                visible: is_sheet && !matches!(s.attr("state"), Some("hidden" | "veryHidden")),
            });
        }
    }
    let mut strings = Vec::new();
    if let Some(r) = rels.by_type("sharedStrings") {
        if let Some(x) = pkg.opt_text(&r.target)? {
            let d = parse(&x)?;
            strings = d.root_element().elements().filter(|e| e.local() == "si").map(text_of).collect();
        }
    }
    let mut styles = Vec::new();
    if let Some(r) = rels.by_type("styles") {
        if let Some(x) = pkg.opt_text(&r.target)? {
            let d = parse(&x)?;
            let root = d.root_element();
            let mut codes = HashMap::new();
            if let Some(f) = root.child("numFmts") {
                for n in f.elements() {
                    if let (Some(id), Some(code)) = (n.attr("numFmtId").and_then(|v| v.parse::<u32>().ok()), n.attr("formatCode")) {
                        codes.insert(id, code.to_string());
                    }
                }
            }
            if let Some(xfs) = root.child("cellXfs") {
                for xf in xfs.elements().filter(|e| e.local() == "xf") {
                    let id = xf.attr("numFmtId").and_then(|v| v.parse().ok()).unwrap_or(0);
                    styles.push(num_kind(id, codes.get(&id).map(String::as_str)));
                }
            }
        }
    }
    Ok(Book { workbook, sheets, strings, styles })
}

/* ------------------------------- feuilles ------------------------------- */

struct CellInfo {
    row: u32,
    col: u32,
    range: Range<usize>,
    style: Option<String>,
    display: String,
    /// Cellule à ne pas réécrire (formule partagée d'origine, en-tête de tableau Excel).
    protected: bool,
}

struct RowInfo {
    r: u32,
    range: Range<usize>,
    open_tag: String,
    cells: Vec<usize>,
}

struct Sheet {
    xml: String,
    prefix: String,
    cells: Vec<CellInfo>,
    rows: Vec<RowInfo>,
    /// <sheetData> : plage de l'élément et position de sa balise fermante (None si vide `<sheetData/>`)
    data: Option<(Range<usize>, Option<usize>)>,
    dimension: Option<Range<usize>>,
    max_row: u32,
    max_col: u32,
}

impl Sheet {
    fn kind_of(&self, book: &Book, style: Option<&str>) -> NumKind {
        style.and_then(|s| s.parse::<usize>().ok()).and_then(|i| book.styles.get(i).copied()).unwrap_or_default()
    }
}

fn cell_display(book: &Book, c: Node, kind: NumKind) -> String {
    let v = c.child("v").and_then(|v| v.text()).unwrap_or("");
    let s = match c.attr("t") {
        Some("s") => v.trim().parse::<usize>().ok().and_then(|i| book.strings.get(i).cloned()).unwrap_or_default(),
        Some("inlineStr") => c.child("is").map(text_of).unwrap_or_default(),
        Some("b") => if v.trim() == "1" { "VRAI" } else { "FAUX" }.to_string(),
        Some("str") | Some("e") | Some("d") => v.to_string(),
        _ => match v.trim().parse::<f64>() {
            Ok(n) if !v.trim().is_empty() => fmt_value(n, kind),
            _ => v.to_string(),
        },
    };
    s.replace(['\r', '\n'], " ")
}

fn load_sheet(pkg: &mut Package, book: &Book, part: &str) -> Result<Sheet, String> {
    let xml = pkg.text(part)?;
    let mut protected_ranges: Vec<((u32, u32), (u32, u32))> = Vec::new();
    // en-têtes des tableaux Excel (« Mettre sous forme de tableau ») : leur texte doit
    // rester identique à la définition du tableau
    let rels = pkg.rels(part)?;
    for r in rels.list.iter().filter(|r| r.ty.ends_with("/table")) {
        if let Some(t) = pkg.opt_text(&r.target)? {
            if let Ok(d) = parse(&t) {
                let root = d.root_element();
                let header = root.attr("headerRowCount").map(|v| v != "0").unwrap_or(true);
                if let (true, Some(((r1, c1), (_, c2)))) = (header, root.attr("ref").and_then(parse_range)) {
                    protected_ranges.push(((r1, c1), (r1, c2)));
                }
            }
        }
    }
    let mut sheet = Sheet {
        xml: String::new(),
        prefix: String::new(),
        cells: Vec::new(),
        rows: Vec::new(),
        data: None,
        dimension: None,
        max_row: 0,
        max_col: 0,
    };
    {
        let doc = parse(&xml)?;
        let root = doc.root_element();
        sheet.prefix = match root.lookup_prefix(S) {
            Some(p) if !p.is_empty() => format!("{p}:"),
            _ => String::new(),
        };
        if root.lookup_namespace_uri(sheet.prefix.strip_suffix(':')) != Some(S) {
            return Err("feuille de calcul inattendue".into());
        }
        sheet.dimension = root.child("dimension").map(|d| d.range());
        if let Some(sd) = root.child("sheetData") {
            let raw = sd.raw(&xml);
            let close = (!raw.ends_with("/>")).then(|| sd.range().start + raw.rfind("</").unwrap_or(0));
            sheet.data = Some((sd.range(), close));
            let mut next_row = 1;
            for row in sd.elements().filter(|e| e.local() == "row") {
                let r = row.attr("r").and_then(|v| v.parse().ok()).unwrap_or(next_row);
                next_row = r + 1;
                let mut info = RowInfo { r, range: row.range(), open_tag: start_tag(&row, &xml), cells: Vec::new() };
                let mut next_col = 1;
                for c in row.elements().filter(|e| e.local() == "c") {
                    let (rr, col) = c.attr("r").and_then(parse_ref).unwrap_or((r, next_col));
                    next_col = col + 1;
                    let style = c.attr("s").map(str::to_string);
                    let kind = sheet.kind_of(book, style.as_deref());
                    let display = cell_display(book, c, kind);
                    let f = c.child("f");
                    let shared_master = f.is_some_and(|f| f.attr("t") == Some("shared") && f.attr("ref").is_some());
                    let in_table = protected_ranges.iter().any(|((r1, c1), (r2, c2))| (*r1..=*r2).contains(&rr) && (*c1..=*c2).contains(&col));
                    if !display.is_empty() {
                        sheet.max_row = sheet.max_row.max(rr);
                        sheet.max_col = sheet.max_col.max(col);
                    }
                    info.cells.push(sheet.cells.len());
                    sheet.cells.push(CellInfo { row: rr, col, range: c.range(), style, display, protected: shared_master || in_table });
                }
                sheet.rows.push(info);
            }
        }
    }
    sheet.xml = xml;
    Ok(sheet)
}

/// Grille affichée (au plus `MAX_ROWS` × `MAX_COLS`) ; vrai si la feuille a été coupée.
fn grid(sheet: &Sheet) -> (Vec<Vec<String>>, bool) {
    let rows = sheet.max_row.min(MAX_ROWS);
    let mut cols = sheet.max_col.min(MAX_COLS);
    if rows * cols > MAX_CELLS {
        cols = (MAX_CELLS / rows.max(1)).max(1);
    }
    let cut = rows < sheet.max_row || cols < sheet.max_col;
    let (rows, cols) = (rows.max(1), cols.max(1));
    let mut g = vec![vec![String::new(); cols as usize]; rows as usize];
    for c in &sheet.cells {
        if c.row <= rows && c.col <= cols {
            g[(c.row - 1) as usize][(c.col - 1) as usize] = c.display.clone();
        }
    }
    (g, cut)
}

fn cell_runs(text: &str) -> Vec<Run> {
    let mut runs = Vec::new();
    push_run(&mut runs, plain_run(text));
    runs
}

pub fn read(bytes: &[u8]) -> Result<Opened, String> {
    let mut pkg = Package::open(bytes)?;
    let book = load_book(&mut pkg)?;
    let mut blocks = Vec::new();
    let mut cut = false;
    for (n, s) in book.sheets.iter().enumerate() {
        if !s.visible {
            continue;
        }
        let sheet = load_sheet(&mut pkg, &book, &s.part)?;
        let (g, c) = grid(&sheet);
        cut |= c;
        if !blocks.is_empty() {
            blocks.push(Block { src: Some(format!("x:{n}:s")), lock: true, ..Default::default() });
        }
        blocks.push(heading(&s.name, format!("x:{n}:t")));
        blocks.push(Block {
            kind: Kind::Table,
            rows: g.iter().map(|r| r.iter().map(|t| cell_runs(t)).collect()).collect(),
            src: Some(format!("x:{n}")),
            ..Default::default()
        });
    }
    if blocks.is_empty() {
        return Err("ce classeur ne contient aucune feuille lisible".into());
    }
    Ok(Opened {
        blocks,
        readonly: cut,
        notice: Some(if cut {
            "Ce classeur est trop grand pour être modifié dans Notes : seules les premières lignes sont affichées, en lecture seule.".into()
        } else {
            "Classeur Excel : tu peux modifier le texte et les nombres des cellules. Formules, mise en forme et graphiques sont gardés.".into()
        }),
    })
}

/* ------------------------------ écriture ------------------------------ */

/// Nouvelle cellule `<c>` pour le texte saisi (None : la cellule disparaît).
fn new_cell(px: &str, r: &str, style: Option<&str>, kind: NumKind, text: &str) -> Option<String> {
    let s_attr = style.map(|s| format!(" s=\"{}\"", esc(s))).unwrap_or_default();
    let t = text.trim();
    if t.is_empty() {
        return style.map(|_| format!("<{px}c r=\"{r}\"{s_attr}/>"));
    }
    let num = |v: f64| Some(format!("<{px}c r=\"{r}\"{s_attr}><{px}v>{v}</{px}v></{px}c>"));
    match kind {
        NumKind::Date { .. } => {
            if let Some(v) = parse_date(t) {
                return num(v);
            }
        }
        NumKind::Time => {
            if let Some(v) = parse_time(t) {
                return num(v);
            }
        }
        NumKind::Percent(_) => {
            if let Some(v) = parse_number(t.trim_end_matches('%')) {
                return num(v / 100.0);
            }
        }
        _ => {}
    }
    if !matches!(kind, NumKind::Date { .. } | NumKind::Time) {
        if let Some(v) = parse_number(t) {
            return num(v);
        }
    }
    match t.to_uppercase().as_str() {
        "VRAI" | "TRUE" => return Some(format!("<{px}c r=\"{r}\"{s_attr} t=\"b\"><{px}v>1</{px}v></{px}c>")),
        "FAUX" | "FALSE" => return Some(format!("<{px}c r=\"{r}\"{s_attr} t=\"b\"><{px}v>0</{px}v></{px}c>")),
        _ => {}
    }
    Some(format!(
        "<{px}c r=\"{r}\"{s_attr} t=\"inlineStr\"><{px}is><{px}t xml:space=\"preserve\">{}</{px}t></{px}is></{px}c>",
        esc(text)
    ))
}

/// Retire l'attribut `spans` (indication facultative, fausse si on ajoute des cellules).
fn without_spans(tag: &str) -> String {
    match tag.find(" spans=\"") {
        Some(i) => {
            let rest = &tag[i + 8..];
            match rest.find('"') {
                Some(j) => format!("{}{}", &tag[..i], &rest[j + 1..]),
                None => tag.to_string(),
            }
        }
        None => tag.to_string(),
    }
}

/// Applique les changements (ligne, colonne) -> texte à une feuille. Renvoie le nouveau XML.
fn apply(sheet: &Sheet, book: &Book, changes: &BTreeMap<(u32, u32), String>) -> Result<String, String> {
    let px = sheet.prefix.as_str();
    let xml = &sheet.xml;
    let Some((data_range, close)) = sheet.data.clone() else {
        return Err("feuille sans données".into());
    };
    // changements regroupés par ligne
    let mut by_row: BTreeMap<u32, Vec<(u32, &String)>> = BTreeMap::new();
    for ((r, c), t) in changes {
        by_row.entry(*r).or_default().push((*c, t));
    }
    let mut splices: Vec<(Range<usize>, String)> = Vec::new();
    let mut new_rows: BTreeMap<usize, String> = BTreeMap::new();
    let insert_at_end = close.unwrap_or(data_range.end);
    for (r, list) in &by_row {
        let row_cells = |row: &RowInfo| row.cells.iter().map(|&i| &sheet.cells[i]).collect::<Vec<_>>();
        match sheet.rows.iter().find(|row| row.r == *r) {
            Some(row) => {
                let mut cells: BTreeMap<u32, String> = BTreeMap::new();
                for c in row_cells(row) {
                    cells.insert(c.col, xml[c.range.clone()].to_string());
                }
                for (col, text) in list {
                    let old = row_cells(row).into_iter().find(|c| c.col == *col);
                    if old.is_some_and(|c| c.protected) {
                        continue;
                    }
                    let style = old.and_then(|c| c.style.clone());
                    let kind = sheet.kind_of(book, style.as_deref());
                    let rf = format!("{}{r}", col_name(*col));
                    match new_cell(px, &rf, style.as_deref(), kind, text) {
                        Some(x) => cells.insert(*col, x),
                        None => cells.remove(col),
                    };
                }
                let tag = without_spans(&row.open_tag);
                splices.push((row.range.clone(), format!("{tag}{}</{px}row>", cells.into_values().collect::<String>())));
            }
            None => {
                let cells: String = list
                    .iter()
                    .filter_map(|(col, text)| new_cell(px, &format!("{}{r}", col_name(*col)), None, NumKind::General, text))
                    .collect();
                if cells.is_empty() {
                    continue;
                }
                let at = sheet.rows.iter().find(|row| row.r > *r).map(|row| row.range.start).unwrap_or(insert_at_end);
                new_rows.entry(at).or_default().push_str(&format!("<{px}row r=\"{r}\">{cells}</{px}row>"));
            }
        }
    }
    if close.is_none() && !new_rows.is_empty() {
        // <sheetData/> : on le remplace par un élément complet
        let all: String = new_rows.into_values().collect();
        splices.push((data_range.clone(), format!("<{px}sheetData>{all}</{px}sheetData>")));
    } else {
        for (at, x) in new_rows {
            splices.push((at..at, x));
        }
    }
    // dimension
    if let Some(d) = &sheet.dimension {
        let max_r = changes.keys().map(|k| k.0).chain([sheet.max_row, 1]).max().unwrap_or(1);
        let max_c = changes.keys().map(|k| k.1).chain([sheet.max_col, 1]).max().unwrap_or(1);
        splices.push((d.clone(), format!("<{px}dimension ref=\"A1:{}{max_r}\"/>", col_name(max_c))));
    }
    splices.sort_by_key(|(r, _)| std::cmp::Reverse((r.start, r.end)));
    let mut out = xml.clone();
    for (r, s) in splices {
        out.replace_range(r, &s);
    }
    Ok(out)
}

/// Retire l'élément XML de `xml` dont le prédicat est vrai (premier niveau sous la racine).
fn remove_child(xml: &str, pred: impl Fn(Node) -> bool) -> String {
    let Ok(doc) = parse(xml) else { return xml.to_string() };
    let ranges: Vec<Range<usize>> = doc.root_element().elements().filter(|n| pred(*n)).map(|n| n.range()).collect();
    let mut out = xml.to_string();
    for r in ranges.into_iter().rev() {
        out.replace_range(r, "");
    }
    out
}

/// Demande à Excel de tout recalculer à l'ouverture.
fn full_calc(xml: &str) -> String {
    let Ok(doc) = parse(xml) else { return xml.to_string() };
    let root = doc.root_element();
    let px = match root.lookup_prefix(S) {
        Some(p) if !p.is_empty() => format!("{p}:"),
        _ => String::new(),
    };
    if let Some(c) = root.child("calcPr") {
        if c.attr("fullCalcOnLoad").is_some() {
            return xml.to_string();
        }
        let end = start_tag_end(&c, xml);
        let pos = if xml[..end].ends_with('/') { end - 1 } else { end };
        let mut out = xml.to_string();
        out.insert_str(pos, " fullCalcOnLoad=\"1\"");
        return out;
    }
    let after = ["definedNames", "externalReferences", "functionGroups", "sheets"]
        .iter()
        .find_map(|n| root.child(n))
        .map(|n| n.range().end);
    match after {
        Some(at) => {
            let mut out = xml.to_string();
            out.insert_str(at, &format!("<{px}calcPr fullCalcOnLoad=\"1\"/>"));
            out
        }
        None => xml.to_string(),
    }
}

pub fn write(base: &[u8], blocks: &[Block]) -> Result<Vec<u8>, String> {
    let mut pkg = Package::open(base)?;
    let book = load_book(&mut pkg)?;
    let mut replace: HashMap<String, Vec<u8>> = HashMap::new();
    let mut done = HashSet::new();
    for b in blocks.iter().filter(|b| b.kind == Kind::Table) {
        let Some(n) = b.src.as_deref().and_then(|s| s.strip_prefix("x:")).and_then(|s| s.parse::<usize>().ok()) else { continue };
        let Some(sref) = book.sheets.get(n).filter(|s| s.visible) else { continue };
        if !done.insert(n) {
            continue;
        }
        let sheet = load_sheet(&mut pkg, &book, &sref.part)?;
        let (g, cut) = grid(&sheet);
        if cut {
            continue;
        }
        let new: Vec<Vec<String>> = b.rows.iter().map(|r| r.iter().map(|c| runs_text(c)).collect()).collect();
        let mut changes = BTreeMap::new();
        let rows = g.len().max(new.len());
        for r in 0..rows {
            let cols = g.first().map(Vec::len).unwrap_or(0).max(new.get(r).map(Vec::len).unwrap_or(0));
            for c in 0..cols {
                let old = g.get(r).and_then(|row| row.get(c)).map(String::as_str).unwrap_or("");
                let now = new.get(r).and_then(|row| row.get(c)).map(String::as_str).unwrap_or("");
                if old != now {
                    changes.insert((r as u32 + 1, c as u32 + 1), now.to_string());
                }
            }
        }
        if changes.is_empty() {
            continue;
        }
        let out = apply(&sheet, &book, &changes)?;
        replace.insert(sref.part.clone(), out.into_bytes());
    }
    if replace.is_empty() {
        return Ok(base.to_vec());
    }
    // la chaîne de calcul peut désigner des formules remplacées : Excel la reconstruit
    let mut remove = HashSet::new();
    let wb_rels = pkg.rels(&book.workbook)?;
    if let Some(cc) = wb_rels.by_type("calcChain") {
        remove.insert(cc.target.clone());
        let id = cc.id.clone();
        if let Some(x) = pkg.opt_text(&wb_rels.name)? {
            replace.insert(wb_rels.name.clone(), remove_child(&x, |n| n.attr("Id") == Some(id.as_str())).into_bytes());
        }
        let ct = pkg.text("[Content_Types].xml")?;
        let part = format!("/{}", cc.target);
        replace.insert("[Content_Types].xml".into(), remove_child(&ct, |n| n.attr("PartName") == Some(part.as_str())).into_bytes());
    }
    let wb = pkg.text(&book.workbook)?;
    replace.insert(book.workbook.clone(), full_calc(&wb).into_bytes());
    pkg.rewrite(&replace, &remove, &[])
}

/* ------------------------- classeur neuf ------------------------- */

fn sheet_name(raw: &str, used: &mut HashSet<String>, n: usize) -> String {
    let mut name: String = raw.chars().filter(|c| !"[]:*?/\\".contains(*c)).collect::<String>().trim().trim_matches('\'').to_string();
    name = name.chars().take(31).collect();
    if name.is_empty() {
        name = format!("Feuille{n}");
    }
    let base = name.clone();
    let mut k = 2;
    while used.contains(&name.to_lowercase()) {
        let suffix = format!(" ({k})");
        name = base.chars().take(31 - suffix.chars().count()).collect::<String>() + &suffix;
        k += 1;
    }
    used.insert(name.to_lowercase());
    name
}

fn create_cell(r: &str, text: &str) -> Option<String> {
    let t = text.trim();
    if t.is_empty() {
        return None;
    }
    if t.contains('/') {
        if let Some(v) = parse_date(t) {
            return Some(format!("<c r=\"{r}\" s=\"1\"><v>{v}</v></c>"));
        }
    }
    new_cell("", r, None, NumKind::General, text)
}

/// Crée un classeur : chaque tableau devient une feuille (nommée d'après le titre qui le précède).
pub fn create(blocks: &[Block]) -> Result<Vec<u8>, String> {
    let mut sheets: Vec<(String, Vec<Vec<String>>)> = Vec::new();
    let mut last_title = String::new();
    let mut loose: Vec<Vec<String>> = Vec::new();
    for b in blocks {
        if b.kind == Kind::Table {
            sheets.push((std::mem::take(&mut last_title), b.rows.iter().map(|r| r.iter().map(|c| runs_text(c)).collect()).collect()));
        } else {
            let t = runs_text(&b.runs);
            if !t.trim().is_empty() {
                last_title = t.clone();
                loose.push(vec![t]);
            }
        }
    }
    if sheets.is_empty() {
        sheets.push((String::new(), loose));
    }
    let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\r\n";
    let mut used = HashSet::new();
    let mut ct_sheets = String::new();
    let mut wb_sheets = String::new();
    let mut wb_rels = String::new();
    let mut parts: Vec<(String, String)> = Vec::new();
    for (i, (title, rows)) in sheets.iter().enumerate() {
        let n = i + 1;
        let name = sheet_name(title, &mut used, n);
        ct_sheets.push_str(&format!("<Override PartName=\"/xl/worksheets/sheet{n}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>"));
        wb_sheets.push_str(&format!("<sheet name=\"{}\" sheetId=\"{n}\" r:id=\"rId{n}\"/>", esc(&name)));
        wb_rels.push_str(&format!("<Relationship Id=\"rId{n}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{n}.xml\"/>"));
        let mut data = String::new();
        for (ri, row) in rows.iter().enumerate() {
            let cells: String = row.iter().enumerate().filter_map(|(ci, t)| create_cell(&format!("{}{}", col_name(ci as u32 + 1), ri + 1), t)).collect();
            if !cells.is_empty() {
                data.push_str(&format!("<row r=\"{}\">{cells}</row>", ri + 1));
            }
        }
        parts.push((format!("xl/worksheets/sheet{n}.xml"), format!("{head}<worksheet xmlns=\"{S}\" xmlns:r=\"{R}\"><sheetData>{data}</sheetData></worksheet>")));
    }
    let k = sheets.len() + 1;
    let mut all: Vec<(String, String)> = vec![
        ("[Content_Types].xml".into(), format!("{head}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>{ct_sheets}</Types>")),
        ("_rels/.rels".into(), format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>")),
        ("xl/workbook.xml".into(), format!("{head}<workbook xmlns=\"{S}\" xmlns:r=\"{R}\"><sheets>{wb_sheets}</sheets></workbook>")),
        ("xl/_rels/workbook.xml.rels".into(), format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{wb_rels}<Relationship Id=\"rId{k}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>")),
        ("xl/styles.xml".into(), format!("{head}<styleSheet xmlns=\"{S}\"><fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Calibri\"/><family val=\"2\"/></font></fonts><fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills><borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs><cellXfs count=\"2\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/><xf numFmtId=\"14\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyNumberFormat=\"1\"/></cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>")),
    ];
    all.extend(parts);
    let refs: Vec<(&str, String)> = all.iter().map(|(n, c)| (n.as_str(), c.clone())).collect();
    new_package(&refs)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(sheet: &str, extra: &[(&str, String)]) -> Vec<u8> {
        let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";
        let mut parts = vec![
            ("[Content_Types].xml", format!("{head}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/calcChain.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml\"/></Types>")),
            ("_rels/.rels", format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>")),
            ("xl/workbook.xml", format!("{head}<workbook xmlns=\"{S}\" xmlns:r=\"{R}\"><sheets><sheet name=\"Budget\" sheetId=\"1\" r:id=\"rId1\"/><sheet name=\"Cachée\" sheetId=\"2\" state=\"hidden\" r:id=\"rId1\"/></sheets><calcPr calcId=\"191029\"/></workbook>")),
            ("xl/_rels/workbook.xml.rels", format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings\" Target=\"sharedStrings.xml\"/><Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/><Relationship Id=\"rId4\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain\" Target=\"calcChain.xml\"/></Relationships>")),
            ("xl/sharedStrings.xml", format!("{head}<sst xmlns=\"{S}\"><si><t>Article</t></si><si><t>Prix</t></si><si><r><t>Pa</t></r><r><t>in</t></r></si></sst>")),
            ("xl/styles.xml", format!("{head}<styleSheet xmlns=\"{S}\"><numFmts count=\"1\"><numFmt numFmtId=\"164\" formatCode=\"dd/mm/yyyy\"/></numFmts><cellXfs count=\"3\"><xf numFmtId=\"0\"/><xf numFmtId=\"164\"/><xf numFmtId=\"10\"/></cellXfs></styleSheet>")),
            ("xl/calcChain.xml", format!("{head}<calcChain xmlns=\"{S}\"><c r=\"B3\" i=\"1\"/></calcChain>")),
            ("xl/worksheets/sheet1.xml", format!("{head}<worksheet xmlns=\"{S}\"><dimension ref=\"A1:C3\"/>{sheet}</worksheet>")),
        ];
        for (n, c) in extra {
            parts.push((n, c.clone()));
        }
        new_package(&parts).unwrap()
    }

    const DATA: &str = r#"<sheetData><row r="1" spans="1:3"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" s="1"><v>45651</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>1.5</v></c><c r="C2" s="2"><v>0.2</v></c></row><row r="3"><c r="B3"><f>SUM(B2:B2)</f><v>1.5</v></c></row></sheetData>"#;

    fn texts(b: &Block) -> Vec<Vec<String>> {
        b.rows.iter().map(|r| r.iter().map(|c| runs_text(c)).collect()).collect()
    }

    #[test]
    fn lecture_classeur() {
        let o = read(&book(DATA, &[])).unwrap();
        assert_eq!(o.blocks.len(), 2, "la feuille cachée n'est pas affichée");
        assert_eq!(runs_text(&o.blocks[0].runs), "Budget");
        assert!(o.blocks[0].lock);
        assert_eq!(texts(&o.blocks[1]), vec![vec!["Article", "Prix", "25/12/2024"], vec!["Pain", "1,5", "20,00 %"], vec!["", "1,5", ""]]);
        assert!(!o.readonly);
    }

    #[test]
    fn ecriture_classeur() {
        let base = book(DATA, &[]);
        let o = read(&base).unwrap();
        // rien ne change -> fichier identique
        assert!(write(&base, &o.blocks).unwrap() == base);

        let mut blocks = o.blocks.clone();
        let t = &mut blocks[1];
        t.rows[1][1] = cell_runs("2,5");
        t.rows[0][2] = cell_runs("01/01/2025");
        t.rows[1][2] = cell_runs("50 %");
        t.rows[1][0] = cell_runs("Pain & beurre");
        t.rows.push(vec![cell_runs("Total"), cell_runs("oui"), cell_runs("")]);
        let out = write(&base, &blocks).unwrap();
        let mut pkg = Package::open(&out).unwrap();
        let x = pkg.text("xl/worksheets/sheet1.xml").unwrap();
        assert!(x.contains(r#"<c r="B3"><f>SUM(B2:B2)</f><v>1.5</v></c>"#), "formule gardée : {x}");
        assert!(x.contains(r#"<c r="B2"><v>2.5</v></c>"#), "{x}");
        assert!(x.contains(r#"<c r="C1" s="1"><v>45658</v></c>"#), "{x}");
        assert!(x.contains(r#"<c r="C2" s="2"><v>0.5</v></c>"#), "{x}");
        assert!(x.contains("Pain &amp; beurre"));
        assert!(x.contains(r#"<row r="4">"#));
        assert!(!x.contains("spans="));
        assert!(x.contains(r#"<dimension ref="A1:C4"/>"#));
        assert!(!pkg.has("xl/calcChain.xml"));
        let wb = pkg.text("xl/workbook.xml").unwrap();
        assert!(wb.contains(r#"<calcPr calcId="191029" fullCalcOnLoad="1"/>"#), "{wb}");
        assert!(!pkg.text("[Content_Types].xml").unwrap().contains("calcChain"));
        assert!(!pkg.text("xl/_rels/workbook.xml.rels").unwrap().contains("calcChain"));

        let again = read(&out).unwrap();
        assert_eq!(texts(&again.blocks[1])[1], vec!["Pain & beurre", "2,5", "50,00 %"]);
        assert_eq!(texts(&again.blocks[1])[3], vec!["Total", "oui", ""]);
    }

    #[test]
    fn classeur_neuf() {
        let blocks = vec![
            Block { runs: vec![plain_run("Dépenses")], ..Default::default() },
            Block { kind: Kind::Table, rows: vec![vec![cell_runs("Date"), cell_runs("Montant")], vec![cell_runs("25/12/2024"), cell_runs("12,5")]], ..Default::default() },
        ];
        let out = create(&blocks).unwrap();
        let o = read(&out).unwrap();
        assert_eq!(runs_text(&o.blocks[0].runs), "Dépenses");
        assert_eq!(texts(&o.blocks[1]), vec![vec!["Date", "Montant"], vec!["25/12/2024", "12,5"]]);
        assert_eq!(col_name(28), "AB");
        assert_eq!(parse_ref("AB12"), Some((12, 28)));
    }
}
