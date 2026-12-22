//! Export de Notion (« Markdown et CSV » ou « HTML »).
//!
//! Chaque page est un fichier `Titre <identifiant de 32 caractères>.md`, ses sous-pages, images et
//! fichiers joints dans un dossier du même nom ; une base de données est un `.csv` (`…_all.csv` =
//! toutes les lignes, sans le filtre de la vue) avec une page par ligne dans son dossier.

use std::collections::{HashMap, HashSet};

use super::html::{self, Act, Dom, Hooks, Media};
use super::source::ext_of;
use super::*;
use crate::txt::{wiki_text, Align};

/// Lignes d'une base écrites dans le tableau de la note (l'éditeur deviendrait lent au-delà).
const MAX_ROWS: usize = 2000;

/// `Titre 0123…def` -> (`Titre`, identifiant).
fn strip_id(stem: &str) -> (&str, Option<String>) {
    let s = stem.strip_suffix("_all").unwrap_or(stem);
    let n = s.len();
    if n >= 32 && s.is_char_boundary(n - 32) {
        let (head, id) = s.split_at(n - 32);
        if id.bytes().all(|c| c.is_ascii_hexdigit()) && id.bytes().any(|c| c.is_ascii_digit()) && (head.is_empty() || head.ends_with([' ', '-', '_', '%'])) {
            return (head.trim_end_matches([' ', '-', '_']), Some(id.to_ascii_lowercase()));
        }
    }
    (s, None)
}

/// Comme `strip_id` pour un nom de fichier (extension retirée).
pub fn split_id(name: &str) -> (&str, Option<String>) {
    let stem = name.rsplit_once('.').map_or(name, |(s, _)| s);
    strip_id(stem)
}

/// Dernier identifiant de 32 caractères d'une adresse (`https://www.notion.so/Titre-0123…def?pvs=4`).
fn id_in(url: &str) -> Option<String> {
    let last = url.split(['?', '#']).next().unwrap_or("").rsplit('/').next().unwrap_or("");
    let last = last.rsplit_once('.').filter(|(_, e)| matches!(*e, "md" | "html" | "csv")).map_or(last, |(s, _)| s);
    strip_id(&last.replace('\u{2d}', " ")).1.or_else(|| {
        // identifiant écrit avec des tirets : 8-4-4-4-12
        let hex: String = last.chars().rev().take(36).collect::<Vec<_>>().into_iter().rev().filter(|c| *c != '-').collect();
        (hex.len() == 32 && hex.bytes().all(|c| c.is_ascii_hexdigit())).then(|| hex.to_ascii_lowercase())
    })
}

/// Dossiers ajoutés par l'export lui-même, sans intérêt dans le projet.
fn is_wrapper(name: &str) -> bool {
    let l = name.to_lowercase();
    let export = l.strip_prefix("export-").is_some_and(|r| r.len() >= 32);
    export || l.contains("exportblock-") || l.strip_prefix("part-").is_some_and(|n| n.bytes().all(|c| c.is_ascii_digit()))
}

#[derive(Debug, Default)]
struct Page {
    /// Page `.md` ou `.html`.
    main: Option<usize>,
    csv: Option<usize>,
    all: bool,
    title: String,
    /// Chemin d'origine sans extension (minuscules) : dossier de ses sous-pages.
    base: String,
    dir: String,
    stem: String,
    dest: String,
}

struct Book {
    pages: Vec<Page>,
    by_base: HashMap<String, usize>,
    by_id: HashMap<String, usize>,
    /// Dossier d'origine (minuscules) -> ses pages.
    by_dir: HashMap<String, Vec<usize>>,
    /// Pièces jointes (tout le reste).
    others: Vec<usize>,
}

fn base_of(path: &str) -> String {
    let p = path.rsplit_once('.').map_or(path, |(s, _)| s);
    p.strip_suffix("_all").unwrap_or(p).to_lowercase()
}

fn book(src: &mut Source) -> Result<Book, String> {
    let mut b = Book { pages: Vec::new(), by_base: HashMap::new(), by_id: HashMap::new(), by_dir: HashMap::new(), others: Vec::new() };
    let has_md = src.entries.iter().any(|e| e.ext() == "md");
    let dirs: HashSet<String> = src.entries.iter().flat_map(|e| {
        let d = e.dir().to_lowercase();
        // le dossier et tous ceux qui le contiennent
        d.char_indices().filter(|(_, c)| *c == '/').map(|(i, _)| d[..i].to_string()).chain([d.clone()]).collect::<Vec<_>>()
    }).collect();
    // les pages du haut d'abord : elles gardent leur nom sans numéro
    let mut order: Vec<usize> = (0..src.entries.len()).collect();
    order.sort_by_cached_key(|&i| (src.entries[i].path.matches('/').count(), src.entries[i].path.to_lowercase()));
    for i in order {
        let e = &src.entries[i];
        let (ext, base) = (e.ext(), base_of(&e.path));
        let (clean, id) = split_id(e.name());
        let all = ext == "csv" && e.name().to_lowercase().ends_with("_all.csv");
        let page = match ext.as_str() {
            "md" => true,
            // sommaire de l'export, ou page web jointe à une page
            "html" => id.is_some() || (!has_md && clean != "index"),
            "csv" => id.is_some() || all || dirs.contains(&base),
            _ => false,
        };
        if !page {
            if !(ext == "html" && clean == "index" && e.path.matches('/').count() <= 1) {
                b.others.push(i);
            }
            continue;
        }
        let k = match b.by_base.get(&base) {
            Some(&k) => k,
            None => {
                let k = b.pages.len();
                b.by_base.insert(base.clone(), k);
                b.by_dir.entry(e.dir().to_lowercase()).or_default().push(k);
                b.pages.push(Page { title: clean.trim().to_string(), base, dir: e.dir().to_string(), ..Default::default() });
                k
            }
        };
        let p = &mut b.pages[k];
        if let Some(id) = id {
            b.by_id.entry(id).or_insert(k);
        }
        if ext == "csv" {
            if p.csv.is_none() || all && !p.all {
                p.csv = Some(i);
                p.all = all;
            }
        } else {
            p.main = Some(i);
        }
    }
    // vrai titre : première ligne de la page (le nom du fichier est coupé et nettoyé par Notion)
    for p in &mut b.pages {
        if cancelled() {
            return Err(CANCELLED.into());
        }
        let Some(i) = p.main else { continue };
        let head = String::from_utf8_lossy(&src.head(i, 16_384)).into_owned();
        let title = if src.entries[i].ext() == "md" {
            head.trim_start_matches('\u{feff}').lines().next().and_then(|l| l.strip_prefix("# ")).map(md_plain)
        } else {
            head.find("<title>").map(|p| html::decode(head[p + 7..].split("</title>").next().unwrap_or("")))
        };
        if let Some(t) = title.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()) {
            p.title = t;
        }
    }
    Ok(b)
}

/// Titre Markdown sans ses marques.
fn md_plain(t: &str) -> String {
    md::parse_inline(t).iter().map(|r| r.text.as_str()).collect()
}

pub fn scan(src: &mut Source) -> Result<Preview, String> {
    let b = book(src)?;
    let mut p = Preview::new(App::Notion, "Notion");
    p.notes = b.pages.len();
    for &i in &b.others {
        if images::mime(&src.entries[i].ext()).is_some() { p.images += 1 } else { p.files += 1 }
    }
    for page in &b.pages {
        let top = page.dir.split('/').find(|d| !d.is_empty() && !is_wrapper(d));
        p.group(top.map_or("À la racine", |t| strip_id(t).0));
    }
    let bases = b.pages.iter().filter(|p| p.csv.is_some()).count();
    if bases > 0 {
        p.lost.push(format!("{bases} base{} de données : le tableau et la page de chaque ligne sont repris, pas les vues (Kanban, calendrier…), les filtres ni les formules.", if bases > 1 { "s" } else { "" }));
    }
    p.lost.push("Les commentaires, l'historique et les dates de création ne sont pas dans les exports de Notion.".into());
    Ok(p)
}

/// Dossier d'arrivée de chaque dossier d'origine.
fn dest_dir(b: &Book, memo: &mut HashMap<String, String>, dir: &str) -> String {
    if dir.is_empty() {
        return String::new();
    }
    let key = dir.to_lowercase();
    if let Some(d) = memo.get(&key) {
        return d.clone();
    }
    let (parent, name) = dir.rsplit_once('/').unwrap_or(("", dir));
    let up = dest_dir(b, memo, parent);
    let clean = strip_id(name).0;
    // page qui porte ce nom : même chemin, ou (exports récents : dossier sans identifiant) seule page voisine de ce titre
    let page = b.by_base.get(&key).copied().or_else(|| {
        let clean = clean.to_lowercase();
        let near = b.by_dir.get(&parent.to_lowercase()).map(Vec::as_slice).unwrap_or(&[]);
        let mut same = near.iter().copied().filter(|&k| strip_id(b.pages[k].base.rsplit('/').next().unwrap_or("")).0 == clean);
        same.next().filter(|_| same.next().is_none())
    });
    let name = match page {
        _ if is_wrapper(name) => None,
        Some(k) => Some(b.pages[k].stem.clone()),
        None => Some(safe_stem(clean)),
    };
    let d = match name {
        None => up,
        Some(n) => {
            // chemin trop long pour Windows (260 caractères) : noms de dossiers raccourcis
            let n = if up.chars().count() > 90 { n.chars().take(24).collect::<String>().trim_end_matches([' ', '.']).to_string() } else { n };
            if up.is_empty() { n } else { format!("{up}/{n}") }
        }
    };
    memo.insert(key, d.clone());
    d
}

/// `../` autant de fois qu'il y a de dossiers.
pub fn up(dir: &str) -> String {
    "../".repeat(dir.split('/').filter(|p| !p.is_empty()).count())
}

struct Ctx<'c, 'o, 'p> {
    src: &'c mut Source,
    out: &'o mut Out<'p>,
    book: &'c Book,
    /// Dossier d'origine de la page, et dossier d'arrivée de la note.
    dir: String,
    dest: String,
    title: String,
}

enum Target {
    Page(String),
    Stored(Stored),
    Missing,
    Web,
}

impl Ctx<'_, '_, '_> {
    fn target(&mut self, url: &str) -> Result<Target, String> {
        let page = |k: usize| Target::Page(self.book.pages[k].stem.clone());
        let l = url.to_ascii_lowercase();
        if l.starts_with("http://") || l.starts_with("https://") || l.starts_with('/') {
            let notion = l.starts_with('/') || ["notion.so", "notion.site", "notion.com"].iter().any(|h| l.contains(h));
            return Ok(id_in(url).filter(|_| notion).and_then(|id| self.book.by_id.get(&id)).map_or(Target::Web, |&k| page(k)));
        }
        if l.starts_with("mailto:") || l.starts_with("tel:") || l.starts_with("data:") {
            return Ok(Target::Web);
        }
        if let Some(path) = markdown::resolve(&self.dir, url) {
            if matches!(ext_of(&path).as_str(), "md" | "html" | "csv") {
                if let Some(&k) = self.book.by_base.get(&base_of(&path)) {
                    return Ok(page(k));
                }
            }
            if let Some(i) = self.src.find(&path) {
                return Ok(self.out.store_entry(self.src, i)?.map_or(Target::Missing, Target::Stored));
            }
        }
        if let Some(&k) = id_in(url).and_then(|id| self.book.by_id.get(&id)) {
            return Ok(page(k));
        }
        Ok(Target::Missing)
    }

    fn image(&self, file: &str) -> String {
        format!("{}{IMAGES}/{file}", up(&self.dest))
    }

    fn missing(&mut self, url: &str) {
        let t = self.title.clone();
        self.out.warn(format!("« {t} » : « {} » n'est pas dans l'export.", url.chars().take(120).collect::<String>()));
    }

    /// Texte avec des pages liées : `Projet A (../Projets%20…/Projet%20A%200123.md), Projet B (https://www.notion.so/…)`.
    fn relations(&mut self, text: &str) -> Vec<Run> {
        let mut runs: Vec<Run> = Vec::new();
        let mut rest = text;
        let mut from = 0;
        while let Some(p) = rest[from..].find(" (").map(|p| from + p) {
            let Some(end) = markdown::matching(&rest[p + 1..], '(', ')').map(|e| p + 1 + e) else { break };
            let url = images::percent_decode(&rest[p + 2..end]);
            let k = id_in(&url).and_then(|id| self.book.by_id.get(&id)).copied();
            let Some(k) = k else {
                from = p + 2;
                continue;
            };
            let page = &self.book.pages[k];
            let before = &rest[..p];
            let start = if before.ends_with(page.title.as_str()) { before.len() - page.title.len() } else { before.rfind([',', ':']).map_or(0, |c| c + 1) };
            let lead = &before[..start];
            if !lead.is_empty() {
                runs.push(html::text_run(lead));
            }
            let name = before[start..].trim();
            runs.push(Run { text: if name.is_empty() { page.stem.clone() } else { name.to_string() }, link: Some(format!("wiki:{}", page.stem)), ..Default::default() });
            rest = &rest[end + 1..];
            from = 0;
        }
        if !rest.is_empty() {
            runs.push(html::text_run(rest));
        }
        runs
    }

    fn markdown(&mut self, text: &str) -> Result<Vec<Block>, String> {
        let text = text.trim_start_matches('\u{feff}').replace("\r\n", "\n");
        let mut lines: Vec<String> = text.split('\n').map(str::to_string).collect();
        if lines[0].starts_with("# ") {
            lines.remove(0);
        }
        while lines.first().is_some_and(|l| l.trim().is_empty()) {
            lines.remove(0);
        }
        // propriétés d'une ligne de base : « Nom: valeur », jusqu'à la première ligne vide
        for l in lines.iter_mut().take_while(|l| !l.trim().is_empty() && l.contains(": ")) {
            let runs = self.relations(l);
            if runs.iter().any(|r| r.link.is_some()) {
                *l = runs.iter().map(|r| match crate::txt::wiki_target(r.link.as_deref()) {
                    Some(t) => wiki_text(t, &r.text),
                    None => r.text.clone(),
                }).collect();
            }
        }
        // encadrés : <aside> … </aside> -> « > [!note] … »
        let mut out: Vec<String> = Vec::new();
        let mut aside: Option<Vec<String>> = None;
        for l in lines {
            // Notion met deux espaces après la case
            let l = l.replacen("- [ ]  ", "- [ ] ", 1).replacen("- [x]  ", "- [x] ", 1);
            let t = l.trim();
            if t == "<aside>" {
                aside = Some(Vec::new());
            } else if t == "</aside>" && aside.is_some() {
                let body = aside.take().unwrap_or_default();
                let mut body: Vec<&str> = body.iter().map(|l| l.trim()).skip_while(|l| l.is_empty()).collect();
                while body.last().is_some_and(|l| l.is_empty()) {
                    body.pop();
                }
                for (k, l) in body.iter().enumerate() {
                    out.push(if k == 0 { format!("> [!note] {l}") } else { format!("> {l}").trim_end().to_string() });
                }
            } else if let Some(a) = &mut aside {
                if !(t.starts_with("<img") && t.contains("notion.so/icons")) {
                    a.push(l);
                }
            } else {
                out.push(l);
            }
        }
        if let Some(a) = aside {
            out.push("<aside>".into());
            out.extend(a);
        }
        let mut error = None;
        let text = markdown::rewrite(&out.join("\n"), &mut |l| {
            if error.is_some() {
                return None;
            }
            match self.target(&l.target) {
                Err(e) => {
                    error = Some(e);
                    None
                }
                Ok(Target::Page(stem)) => {
                    let t = wiki_text(&stem, &md_plain(l.label));
                    Some(if l.table { t.replace('|', "\\|") } else { t })
                }
                Ok(Target::Stored(Stored::Image(f))) => {
                    let alt = l.label.trim();
                    // Notion met le nom du fichier (ou son chemin) comme description
                    let alt = if alt.contains(['/', '[', ']', '|', '\\', '%']) || !ext_of(alt).is_empty() || matches!(alt.to_lowercase().as_str(), "untitled" | "image") { "" } else { alt };
                    Some(format!("![{alt}]({})", self.image(&f)))
                }
                Ok(Target::Stored(Stored::File(f))) => Some(format!("[[{f}]]")),
                Ok(Target::Web) if l.image => {
                    let alt = md_plain(l.label);
                    let web = l.target.starts_with("http");
                    web.then(|| format!("[{}]({})", if alt.trim().is_empty() { "Image" } else { l.label }, l.target.replace(' ', "%20")))
                }
                Ok(Target::Web) => None,
                Ok(Target::Missing) => {
                    if !l.target.is_empty() && !l.target.starts_with('#') {
                        self.missing(&l.target);
                    }
                    None
                }
            }
        });
        match error {
            Some(e) => Err(e),
            None => Ok(md::from_md(&text)),
        }
    }

    fn page_html(&mut self, text: &str) -> Vec<Block> {
        let dom = html::parse(text, false);
        let root = dom.find_tag(0, "article").or_else(|| dom.find_tag(0, "body")).unwrap_or(0);
        html::convert(&dom, root, self, true)
    }

    fn table(&mut self, csv: usize, base: &str) -> Result<Vec<Block>, String> {
        let text = self.src.text(csv)?;
        let mut rows = parse_csv(&text);
        let cols = rows.iter().map(Vec::len).max().unwrap_or(0);
        if cols == 0 {
            return Ok(Vec::new());
        }
        let mut blocks = Vec::new();
        if rows.len() > MAX_ROWS + 1 {
            let total = rows.len() - 1;
            rows.truncate(MAX_ROWS + 1);
            if let Some(Stored::File(f)) = self.out.store_entry(self.src, csv)? {
                let title = self.title.clone();
                self.out.warn(format!("« {title} » : {total} lignes, les {MAX_ROWS} premières sont dans le tableau de la note ; le reste dans « {f} »."));
                blocks.push(Block { runs: vec![html::text_run(&format!("Base de {total} lignes, les {MAX_ROWS} premières ci-dessous. Tout est dans ")), Run { link: Some(format!("wiki:{f}")), text: f, ..Default::default() }], ..Default::default() });
                blocks.push(Block::default());
            }
        }
        // pages des lignes, retrouvées par leur titre (sauf si deux lignes ont le même)
        let mut pages: HashMap<&str, Option<&str>> = HashMap::new();
        let short = strip_dir_id(base);
        let dirs = if short == base { vec![base] } else { vec![base, short.as_str()] };
        for p in dirs.into_iter().filter_map(|d| self.book.by_dir.get(d)).flatten().map(|&k| &self.book.pages[k]) {
            pages.entry(p.title.as_str()).and_modify(|x| *x = None).or_insert(Some(&p.stem));
        }
        let pages: HashMap<String, Option<String>> = pages.into_iter().map(|(k, v)| (k.to_string(), v.map(str::to_string))).collect();
        let mut out = Vec::with_capacity(rows.len());
        for (ri, row) in rows.into_iter().enumerate() {
            let mut cells = Vec::with_capacity(cols);
            for (ci, cell) in row.into_iter().enumerate() {
                let cell = cell.split_whitespace().collect::<Vec<_>>().join(" ");
                let page = pages.get(cell.as_str()).cloned().flatten().filter(|_| ri > 0 && ci == 0);
                cells.push(match page {
                    Some(stem) => vec![Run { text: cell, link: Some(format!("wiki:{stem}")), ..Default::default() }],
                    None if cell.is_empty() => Vec::new(),
                    None if ri == 0 => vec![html::text_run(&cell)],
                    None => self.files_cell(&cell)?,
                });
            }
            cells.resize(cols, Vec::new());
            out.push(cells);
        }
        blocks.push(Block { kind: Kind::Table, align: Align::Left, rows: out, header: true, ..Default::default() });
        Ok(blocks)
    }

    /// Cellule : pages liées, fichiers joints (chemins de l'export), ou simple texte.
    fn files_cell(&mut self, cell: &str) -> Result<Vec<Run>, String> {
        if cell.contains("%20") || cell.contains('/') {
            let paths: Vec<&str> = cell.split(", ").collect();
            let found: Vec<Option<usize>> = paths.iter().map(|p| markdown::resolve(&self.dir, &images::percent_decode(p)).and_then(|p| self.src.find(&p))).collect();
            if found.iter().all(Option::is_some) {
                let mut runs = Vec::new();
                for i in found.into_iter().flatten() {
                    if !runs.is_empty() {
                        runs.push(html::text_run(", "));
                    }
                    match self.out.store_entry(self.src, i)? {
                        Some(Stored::Image(f)) | Some(Stored::File(f)) => runs.push(Run { link: Some(format!("wiki:{f}")), text: f, ..Default::default() }),
                        None => {}
                    }
                }
                return Ok(runs);
            }
        }
        Ok(self.relations(cell))
    }
}

/// Dossier « Base 0123… » des lignes, sans identifiant (exports récents).
fn strip_dir_id(base: &str) -> String {
    match base.rsplit_once('/') {
        Some((d, n)) => format!("{d}/{}", strip_id(n).0),
        None => strip_id(base).0.to_string(),
    }
}

impl Hooks for Ctx<'_, '_, '_> {
    fn media(&mut self, _dom: &Dom, _node: usize, src: &str) -> Media {
        match self.target(&images::percent_decode(src)) {
            Ok(Target::Stored(Stored::Image(f))) => Media::Image(self.image(&f)),
            Ok(Target::Stored(Stored::File(f))) => Media::File(f),
            Ok(Target::Missing) => {
                self.missing(src);
                Media::None
            }
            _ => Media::None,
        }
    }
    fn link(&mut self, href: &str, _text: &str) -> Option<String> {
        match self.target(&images::percent_decode(href)) {
            Ok(Target::Page(stem)) => Some(format!("wiki:{stem}")),
            Ok(Target::Stored(Stored::Image(f) | Stored::File(f))) => Some(format!("wiki:{f}")),
            Ok(Target::Missing) => {
                self.missing(href);
                None
            }
            _ => crate::txt::normalize_link(href),
        }
    }
    fn custom(&mut self, out: &mut html::Out, dom: &Dom, node: usize) -> Act {
        let tag = dom.nodes[node].tag.as_str();
        // titre et icône de la page : le titre est celui de la note
        if tag == "h1" && dom.has_class(node, "page-title") || tag == "nav" || dom.has_class(node, "page-header-icon") || dom.has_class(node, "page-cover-image") || dom.has_class(node, "sans") && tag == "footer" {
            return Act::Done;
        }
        if dom.has_class(node, "checkbox") {
            out.checkbox(dom.has_class(node, "checkbox-on"));
            return Act::Done;
        }
        if tag == "figure" && dom.has_class(node, "callout") {
            return Act::Quote("[!note] ");
        }
        // propriétés d'une page de base : « Nom : valeur »
        if tag == "table" && dom.has_class(node, "properties") {
            let mut stack = vec![node];
            while let Some(n) = stack.pop() {
                if dom.nodes[n].tag != "tr" {
                    stack.extend(dom.nodes[n].kids.iter().rev());
                    continue;
                }
                let (Some(th), Some(td)) = (dom.find_tag(n, "th"), dom.find_tag(n, "td")) else { continue };
                let mut runs = vec![html::text_run(&format!("{} : ", dom.plain(th)))];
                if dom.find(td, &|d, k| d.has_class(k, "checkbox-on")).is_some() {
                    runs.push(html::text_run("☑"));
                }
                let mut links = Vec::new();
                let mut inner = vec![td];
                while let Some(k) = inner.pop() {
                    if dom.nodes[k].tag == "a" {
                        links.push(k);
                    }
                    inner.extend(dom.nodes[k].kids.iter().rev());
                }
                if links.is_empty() {
                    runs.push(html::text_run(&dom.plain(td)));
                }
                for (i, a) in links.into_iter().enumerate() {
                    if i > 0 {
                        runs.push(html::text_run(", "));
                    }
                    let text = dom.plain(a);
                    let link = self.link(dom.attr(a, "href").unwrap_or(""), &text);
                    runs.push(Run { text, link, ..Default::default() });
                }
                out.push(Block { runs, ..Default::default() });
            }
            out.blank();
            return Act::Done;
        }
        Act::Default
    }
}

pub fn run(src: &mut Source, out: &mut Out) -> Result<(), String> {
    let mut b = book(src)?;
    for p in &mut b.pages {
        let t = if p.title.is_empty() { "Sans titre" } else { &p.title };
        p.stem = out.name(t);
    }
    let mut memo = HashMap::new();
    let dests: Vec<String> = b.pages.iter().map(|p| dest_dir(&b, &mut memo, &p.dir)).collect();
    for (p, d) in b.pages.iter_mut().zip(dests) {
        p.dest = d;
    }
    out.total = b.pages.len() as u64;
    for k in 0..b.pages.len() {
        let p = &b.pages[k];
        out.step(k as u64, &p.title)?;
        let mut ctx = Ctx { src, out, book: &b, dir: p.dir.clone(), dest: p.dest.clone(), title: p.title.clone() };
        let mut blocks = Vec::new();
        let mut mtime = None;
        if let Some(i) = p.main {
            mtime = ctx.src.entries[i].mtime;
            match ctx.src.text(i) {
                Ok(t) if ctx.src.entries[i].ext() == "md" => blocks = ctx.markdown(&t)?,
                Ok(t) => blocks = ctx.page_html(&t),
                Err(e) => ctx.out.warn(e),
            }
        }
        // la version HTML d'une base contient déjà son tableau
        if let Some(c) = p.csv.filter(|_| !p.main.is_some_and(|i| ctx.src.entries[i].ext() == "html")) {
            mtime = mtime.or(ctx.src.entries[c].mtime);
            match ctx.table(c, &p.base) {
                Ok(t) => {
                    if !blocks.is_empty() {
                        blocks.push(Block::default());
                    }
                    blocks.extend(t);
                }
                Err(_) if cancelled() => return Err(CANCELLED.into()),
                Err(e) => ctx.out.warn(e),
            }
        }
        out.note(&p.dest, &p.stem, &p.title, blocks, None, mtime)?;
    }
    // pièces jointes que rien ne cite : copiées quand même
    let left: Vec<usize> = b.others.iter().copied().filter(|i| !out.by_entry.contains_key(i)).collect();
    let mut copied = 0;
    for i in left {
        out.step(out.total, src.entries[i].name())?;
        copied += usize::from(out.store_entry(src, i)?.is_some());
    }
    if copied > 0 {
        out.warn(format!("{copied} fichier{} de l'export {} cité{} dans aucune page : copié{} dans « {IMAGES} » ou « {FILES} ».", s(copied), if copied > 1 { "ne sont" } else { "n'est" }, s(copied), s(copied)));
    }
    Ok(())
}

fn s(n: usize) -> &'static str {
    if n > 1 { "s" } else { "" }
}

/// CSV (RFC 4180) : guillemets doublés, retours à la ligne dans les cellules.
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut it = text.trim_start_matches('\u{feff}').chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if quoted && it.peek() == Some(&'"') => {
                it.next();
                cell.push('"');
            }
            '"' if quoted => quoted = false,
            '"' if cell.is_empty() => quoted = true,
            ',' if !quoted => row.push(std::mem::take(&mut cell)),
            '\r' if !quoted => {}
            '\n' if !quoted => {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            c => cell.push(c),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows.retain(|r: &Vec<String>| r.iter().any(|c| !c.trim().is_empty()));
    rows
}
