//! Carnets Evernote (`.enex`, un fichier par carnet).
//!
//! Le fichier peut faire des centaines de Mo (pièces jointes en base64) : il est lu au fil de l'eau,
//! une note à la fois. Le texte de chaque note est de l'ENML (du XHTML), les pièces jointes y sont
//! citées par leur empreinte MD5 (`<en-media hash="…"/>`). Les entités externes et le DTD ne sont
//! jamais chargés.

use std::collections::{HashMap, HashSet};
use std::io::BufRead;

use base64::Engine;
use quick_xml::events::Event;
use quick_xml::Reader;

use super::html::{self, Act, Dom, Hooks, Media};
use super::notion::up;
use super::*;

/// Pièces jointes d'une même note gardées en mémoire (Evernote : 200 Mo par note au plus).
const MAX_NOTE: usize = 400 * 1024 * 1024;

#[derive(Default)]
struct Resource {
    hash: String,
    data: Vec<u8>,
    mime: String,
    name: String,
}

/// Tâche d'Evernote 10 (gardée à côté du texte, placée par son groupe).
#[derive(Default, Clone)]
struct Task {
    title: String,
    group: String,
    done: bool,
    due: String,
    order: String,
}

#[derive(Default)]
struct ENote {
    title: String,
    content: String,
    created: Option<i64>,
    updated: Option<i64>,
    tags: Vec<String>,
    source: String,
    reminder: bool,
    resources: Vec<Resource>,
    /// Types des pièces jointes (seule information lue pour l'aperçu).
    mimes: Vec<String>,
    tasks: Vec<Task>,
    /// Pièces jointes trop grosses ou illisibles.
    lost: usize,
}

/// `20240131T101500Z` -> ms depuis 1970.
fn date(s: &str) -> Option<i64> {
    let s = s.trim();
    let n = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    let (y, m, d) = (n(0, 4)?, n(4, 6)?, n(6, 8)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let time = if s.get(8..9) == Some("T") { n(9, 11)? * 3600 + n(11, 13)? * 60 + n(13, 15).unwrap_or(0) } else { 0 };
    Some((days_from_civil(y, m, d) * 86_400 + time) * 1000)
}

/// Lit le carnet et appelle `f` pour chaque note. `full` : avec le texte et les pièces jointes.
/// Renvoie un message si le fichier est abîmé (les notes déjà lues sont gardées).
fn read_notes(r: impl BufRead, full: bool, f: &mut dyn FnMut(ENote, u64) -> Result<(), String>) -> Result<Option<String>, String> {
    let mut x = Reader::from_reader(r);
    let c = x.config_mut();
    c.check_end_names = false;
    c.allow_unmatched_ends = true;
    c.allow_dangling_amp = true;
    let mut buf = Vec::new();
    let mut path: Vec<String> = Vec::new();
    let mut note: Option<ENote> = None;
    let mut res = Resource::default();
    let mut task = Task::default();
    let mut text = String::new();
    let mut held = 0usize;
    let mut count = 0;
    loop {
        if cancelled() {
            return Err(CANCELLED.into());
        }
        buf.clear();
        let ev = match x.read_event_into(&mut buf) {
            Ok(e) => e,
            Err(e) => return Ok(Some(format!("fichier abîmé après {count} note(s), la suite n'a pas pu être lue ({e})"))),
        };
        match ev {
            Event::Start(e) => {
                let name = e.local_name().as_ref().to_string();
                match name.as_str() {
                    "note" => {
                        note = Some(ENote::default());
                        held = 0;
                    }
                    "resource" => res = Resource::default(),
                    "task" => task = Task::default(),
                    _ => {}
                }
                text.clear();
                if path.len() < 64 {
                    path.push(name);
                }
            }
            Event::Text(t) => {
                // pièce jointe : pas la peine de la garder pour un simple aperçu
                if full || path.last().is_none_or(|p| p != "data") {
                    text.push_str(&t);
                }
            }
            Event::CData(t) => {
                if full || path.last().is_none_or(|p| p != "content") {
                    text.push_str(&t);
                } else {
                    // aperçu : seulement ce qui est chiffré dans la note
                    if t.contains("<en-crypt") {
                        text.push_str("<en-crypt");
                    }
                }
            }
            Event::GeneralRef(e) => text.push_str(&html::decode(&format!("&{};", &*e))),
            Event::End(e) => {
                let name = e.local_name().as_ref().to_string();
                if let Some(k) = path.iter().rposition(|p| *p == name) {
                    path.truncate(k);
                }
                let parent = path.last().map(String::as_str).unwrap_or("");
                let t = std::mem::take(&mut text);
                let Some(n) = note.as_mut() else { continue };
                match (parent, name.as_str()) {
                    ("note", "title") => n.title = t.trim().to_string(),
                    ("note", "content") => n.content = t,
                    ("note", "created") => n.created = date(&t),
                    ("note", "updated") => n.updated = date(&t),
                    ("note", "tag") => n.tags.push(t.trim().to_string()),
                    ("note-attributes", "source-url") => n.source = t.trim().to_string(),
                    ("note-attributes", "reminder-time" | "reminder-order") => n.reminder = true,
                    ("resource", "data") if full => {
                        let clean: Vec<u8> = t.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
                        if held + clean.len() / 4 * 3 > MAX_NOTE {
                            n.lost += 1;
                        } else {
                            match base64::engine::general_purpose::STANDARD.decode(&clean) {
                                Ok(d) => {
                                    held += d.len();
                                    res.hash = md5(&d).iter().map(|b| format!("{b:02x}")).collect();
                                    res.data = d;
                                }
                                Err(_) => n.lost += 1,
                            }
                        }
                    }
                    ("resource", "mime") => res.mime = t.trim().to_lowercase(),
                    ("resource-attributes", "file-name") => res.name = t.trim().to_string(),
                    ("note", "resource") => {
                        let r = std::mem::take(&mut res);
                        n.mimes.push(r.mime.clone());
                        if !r.hash.is_empty() {
                            n.resources.push(r);
                        }
                    }
                    ("task", "title") => task.title = t.trim().to_string(),
                    ("task", "taskStatus") => task.done = t.trim() == "completed",
                    ("task", "taskGroupNoteLevelID") => task.group = t.trim().to_string(),
                    ("task", "sortWeight") => task.order = t.trim().to_string(),
                    ("task", "dueDate") => task.due = t.trim().to_string(),
                    ("note", "task") => n.tasks.push(std::mem::take(&mut task)),
                    (_, "note") if !path.iter().any(|p| p == "note") => {
                        count += 1;
                        if let Some(n) = note.take() {
                            f(n, x.buffer_position())?;
                        }
                    }
                    _ => {}
                }
            }
            Event::Eof => {
                return Ok(note.is_some().then(|| format!("fichier incomplet (téléchargement coupé ?) : la {}e note n'est pas entière", count + 1)));
            }
            _ => {}
        }
    }
}

/// Carnets de la source, avec leur nom.
fn books(src: &Source) -> Vec<(usize, String)> {
    let mut list: Vec<(usize, String)> = src
        .entries
        .iter()
        .enumerate()
        .filter(|(_, e)| e.ext() == "enex")
        .map(|(i, e)| (i, e.name().rsplit_once('.').map_or(e.name(), |(s, _)| s).to_string()))
        .collect();
    list.sort_by_key(|(_, n)| n.to_lowercase());
    list
}

fn read_book(src: &mut Source, i: usize, full: bool, f: &mut dyn FnMut(ENote, u64) -> Result<(), String>) -> Result<Option<String>, String> {
    src.with_reader(i, |r| read_notes(std::io::BufReader::with_capacity(256 * 1024, r), full, f))?
}

pub fn scan(src: &mut Source, progress: &mut dyn FnMut(Progress)) -> Result<Preview, String> {
    let list = books(src);
    let mut p = Preview::new(App::Evernote, if list.len() == 1 { &list[0].1 } else { "Evernote" });
    let total: u64 = list.iter().map(|(i, _)| src.entries[*i].size).sum();
    let (mut before, mut crypt, mut reminders) = (0, 0, 0);
    let mut last = Instant::now();
    for (i, name) in list {
        let bad = read_book(src, i, false, &mut |n, at| {
            p.notes += 1;
            p.group(&name);
            for m in &n.mimes {
                if m.starts_with("image/") { p.images += 1 } else { p.files += 1 }
            }
            crypt += usize::from(n.content.contains("<en-crypt"));
            reminders += usize::from(n.reminder);
            if last.elapsed() > Duration::from_millis(100) {
                last = Instant::now();
                progress(Progress { phase: "lecture", done: before + at, total, file: name.clone() });
            }
            Ok(())
        })?;
        if let Some(b) = bad {
            p.lost.push(format!("« {name} » : {b}."));
        }
        before += src.entries[i].size;
    }
    if crypt > 0 {
        p.lost.push(format!("Les passages chiffrés par Evernote ({crypt} note{}) : déchiffre-les dans Evernote avant l'export.", if crypt > 1 { "s" } else { "" }));
    }
    if reminders > 0 {
        p.lost.push(format!("Les rappels d'Evernote ({reminders} note{}).", if reminders > 1 { "s" } else { "" }));
    }
    p.lost.push("Les couleurs, les polices et le surlignage (notes en Markdown).".into());
    Ok(p)
}

struct Note<'a, 'p> {
    out: &'a mut Out<'p>,
    n: ENote,
    dir: String,
    title: String,
    /// Titre d'une note (minuscules) -> nom du fichier, s'il n'y en a qu'une.
    titles: &'a HashMap<String, Option<String>>,
    used: HashSet<String>,
    crypt: bool,
}

impl Note<'_, '_> {
    fn put(&mut self, hash: &str) -> Media {
        let Some(k) = self.n.resources.iter().position(|r| r.hash.eq_ignore_ascii_case(hash)) else {
            self.out.warn(format!("« {} » : une pièce jointe manque dans l'export.", self.title));
            return Media::None;
        };
        self.used.insert(hash.to_ascii_lowercase());
        let r = &self.n.resources[k];
        let name = if r.name.is_empty() {
            let ext = match r.mime.as_str() {
                "application/pdf" => "pdf",
                "audio/wav" | "audio/x-wav" => "wav",
                "audio/mpeg" => "mp3",
                "audio/x-m4a" | "audio/mp4" => "m4a",
                "audio/amr" => "amr",
                "video/mp4" => "mp4",
                m => m.rsplit('/').next().unwrap_or("").trim_start_matches("x-"),
            };
            format!("{}.{ext}", safe_stem(&self.title))
        } else {
            r.name.clone()
        };
        match self.out.store(&name, &r.data, self.n.updated.or(self.n.created)) {
            Ok(Stored::Image(f)) => Media::Image(format!("{}{IMAGES}/{f}", up(&self.dir))),
            Ok(Stored::File(f)) => Media::File(f),
            Err(e) => {
                self.out.warn(e);
                Media::None
            }
        }
    }

    fn tasks(&self, group: Option<&str>) -> Vec<Block> {
        let mut list: Vec<&Task> = self.n.tasks.iter().filter(|t| group.is_none_or(|g| t.group == g)).collect();
        list.sort_by(|a, b| a.order.cmp(&b.order));
        list.into_iter()
            .map(|t| {
                let due = match (t.due.get(0..4), t.due.get(4..6), t.due.get(6..8)) {
                    (Some(y), Some(m), Some(d)) if date(&t.due).is_some() => format!(" 📅 {y}-{m}-{d}"),
                    _ => String::new(),
                };
                Block { kind: Kind::Task, checked: t.done, runs: vec![html::text_run(&format!("{}{due}", t.title))], ..Default::default() }
            })
            .collect()
    }
}

impl Hooks for Note<'_, '_> {
    fn media(&mut self, dom: &Dom, node: usize, src: &str) -> Media {
        if let Some(h) = dom.attr(node, "hash") {
            return self.put(&h.to_string());
        }
        if let Some((_, d)) = src.split_once(";base64,").filter(|_| src.starts_with("data:")) {
            let title = self.title.clone();
            if let Some(Stored::Image(f)) = images::decode_base64(d).ok().and_then(|b| self.out.store(&title, &b, self.n.updated).ok()) {
                return Media::Image(format!("{}{IMAGES}/{f}", up(&self.dir)));
            }
        }
        Media::None
    }

    fn link(&mut self, href: &str, text: &str) -> Option<String> {
        if href.starts_with("evernote:") || href.contains("evernote.com/shard/") {
            // l'export ne garde pas les identifiants des notes : retrouvée par son titre
            return self.titles.get(&text.trim().to_lowercase()).cloned().flatten().map(|s| format!("wiki:{s}")).or_else(|| crate::txt::normalize_link(href));
        }
        crate::txt::normalize_link(href)
    }

    fn custom(&mut self, out: &mut html::Out, dom: &Dom, node: usize) -> Act {
        match dom.nodes[node].tag.as_str() {
            "en-todo" => {
                out.checkbox(dom.attr(node, "checked") == Some("true"));
                Act::Done
            }
            "en-crypt" => {
                self.crypt = true;
                out.text("[Passage chiffré par Evernote, non repris]");
                Act::Done
            }
            _ => {
                let Some(style) = dom.attr(node, "style").filter(|s| s.contains("en-task-group")) else { return Act::Default };
                let id = style.split(';').find_map(|p| p.trim().strip_prefix("--en-id:").map(|v| v.trim().to_string()));
                for b in self.tasks(Some(id.as_deref().unwrap_or(""))) {
                    out.push(b);
                }
                self.n.tasks.retain(|t| Some(&t.group) != id.as_ref());
                Act::Done
            }
        }
    }
}

pub fn run(src: &mut Source, out: &mut Out) -> Result<(), String> {
    let list = books(src);
    let total: u64 = list.iter().map(|(i, _)| src.entries[*i].size).sum();
    // premier passage : noms des fichiers (les liens entre notes ne donnent que le titre)
    let mut stems: Vec<Vec<String>> = Vec::new();
    let mut titles: HashMap<String, Option<String>> = HashMap::new();
    out.phase = "lecture";
    out.total = total;
    let mut before = 0;
    for (i, name) in &list {
        let mut names = Vec::new();
        read_book(src, *i, false, &mut |n, at| {
            let stem = out.name(if n.title.is_empty() { "Sans titre" } else { &n.title });
            titles.entry(n.title.to_lowercase()).and_modify(|x| *x = None).or_insert(Some(stem.clone()));
            names.push(stem);
            out.step(before + at, name)
        })?;
        stems.push(names);
        before += src.entries[*i].size;
    }
    out.phase = "import";
    before = 0;
    let mut dirs = HashSet::new();
    for ((i, name), stems) in list.iter().zip(&stems) {
        // plusieurs carnets : un dossier chacun
        let dir = if list.len() < 2 {
            String::new()
        } else {
            let base = safe_stem(name);
            let mut d = base.clone();
            let mut k = 1;
            while [IMAGES, FILES].contains(&d.to_lowercase().as_str()) || !dirs.insert(d.to_lowercase()) {
                k += 1;
                d = format!("{base} ({k})");
            }
            d
        };
        let mut k = 0;
        let bad = read_book(src, *i, true, &mut |n, at| {
            let Some(stem) = stems.get(k) else { return Ok(()) };
            k += 1;
            out.step(before + at, stem)?;
            one(out, n, &dir, stem, &titles)
        })?;
        if let Some(b) = bad {
            out.warn(format!("« {name} » : {b}."));
        }
        before += src.entries[*i].size;
    }
    Ok(())
}

fn one(out: &mut Out, mut n: ENote, dir: &str, stem: &str, titles: &HashMap<String, Option<String>>) -> Result<(), String> {
    let title = if n.title.is_empty() { "Sans titre".to_string() } else { n.title.clone() };
    let (created, updated, lost) = (n.created, n.updated, n.lost);
    let tags = std::mem::take(&mut n.tags);
    let source = std::mem::take(&mut n.source);
    let content = std::mem::take(&mut n.content);
    let dom = html::parse(&content, true);
    drop(content);
    let root = dom.find_tag(0, "en-note").unwrap_or(0);
    let mut h = Note { out, n, dir: dir.into(), title: title.clone(), titles, used: HashSet::new(), crypt: false };
    let mut blocks = html::convert(&dom, root, &mut h, false);
    // tâches et pièces jointes que le texte ne cite pas : à la fin
    let rest = h.tasks(None);
    if !rest.is_empty() {
        blocks.push(Block::default());
        blocks.extend(rest);
    }
    let left: Vec<String> = h.n.resources.iter().map(|r| r.hash.clone()).filter(|x| !h.used.contains(x)).collect();
    for hash in left {
        match h.put(&hash) {
            Media::Image(p) => blocks.push(Block { kind: Kind::Img, img: Some(p), ..Default::default() }),
            Media::File(f) => blocks.push(Block { runs: vec![Run { link: Some(format!("wiki:{f}")), text: f, ..Default::default() }], ..Default::default() }),
            Media::None => {}
        }
    }
    let crypt = h.crypt;
    if let Some(url) = crate::txt::normalize_link(&source) {
        blocks.push(Block::default());
        blocks.push(Block { runs: vec![html::text_run("Source : "), Run { text: url.clone(), link: Some(url), ..Default::default() }], ..Default::default() });
    }
    with_tags(&mut blocks, &tags);
    if crypt {
        out.warn(format!("« {title} » : un passage chiffré par Evernote n'est pas repris."));
    }
    if lost > 0 {
        out.warn(format!("« {title} » : {lost} pièce{} jointe{} trop grosse{} ou illisible{}.", if lost > 1 { "s" } else { "" }, if lost > 1 { "s" } else { "" }, if lost > 1 { "s" } else { "" }, if lost > 1 { "s" } else { "" }));
    }
    out.note(dir, stem, &title, blocks, created, updated)
}
