//! Google Keep (Google Takeout) : un fichier `.json` par note dans `Takeout/Keep/`, avec ses images à côté.

use serde_json::Value;

use super::html::{self, Dom, Hooks, Media};
use super::notion::up;
use super::source::ext_of;
use super::*;

const ARCHIVES: &str = "Archives";

pub fn in_keep(e: &Entry) -> bool {
    e.dir().rsplit('/').next().is_some_and(|d| d.eq_ignore_ascii_case("keep"))
}

/// Une note de Keep, et pas un autre .json de Takeout ?
pub fn looks_like(head: &[u8]) -> bool {
    let t = String::from_utf8_lossy(head);
    t.trim_start_matches('\u{feff}').trim_start().starts_with('{') && t.contains("\"isTrashed\"") && (t.contains("\"userEditedTimestampUsec\"") || t.contains("\"isArchived\""))
}

fn flag(v: &Value, k: &str) -> bool {
    v.get(k).and_then(Value::as_bool).unwrap_or(false)
}
fn text<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}
fn list<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}
/// Microsecondes -> ms.
fn time(v: &Value, k: &str) -> Option<i64> {
    v.get(k)?.as_i64().map(|t| t / 1000)
}

fn note(src: &mut Source, i: usize) -> Option<Value> {
    let bytes = src.read(i, MAX_TEXT).ok()?;
    if !looks_like(&bytes) {
        return None;
    }
    serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes)).ok()
}

fn files(src: &Source) -> Vec<usize> {
    let mut v: Vec<usize> = (0..src.entries.len()).filter(|&i| src.entries[i].ext() == "json").collect();
    v.sort_by_cached_key(|&i| src.entries[i].path.to_lowercase());
    v
}

pub fn scan(src: &mut Source) -> Result<Preview, String> {
    let mut p = Preview::new(App::Keep, "Google Keep");
    let (mut trashed, mut pinned) = (0, 0);
    for i in files(src) {
        if cancelled() {
            return Err(CANCELLED.into());
        }
        let Some(n) = note(src, i) else { continue };
        if flag(&n, "isTrashed") {
            trashed += 1;
            continue;
        }
        p.notes += 1;
        p.group(if flag(&n, "isArchived") { ARCHIVES } else { "Notes" });
        pinned += usize::from(flag(&n, "isPinned"));
        for a in list(&n, "attachments") {
            if text(a, "mimetype").starts_with("image/") { p.images += 1 } else { p.files += 1 }
        }
    }
    if trashed > 0 {
        p.lost.push(format!("{trashed} note{} de la corbeille de Keep.", if trashed > 1 { "s" } else { "" }));
    }
    if pinned > 0 {
        p.lost.push(format!("L'épingle de {pinned} note{} : elles reçoivent le tag #épinglée.", if pinned > 1 { "s" } else { "" }));
    }
    p.lost.push("Les couleurs, les rappels et le partage avec d'autres personnes.".into());
    Ok(p)
}

struct Plain;
impl Hooks for Plain {
    fn media(&mut self, _: &Dom, _: usize, _: &str) -> Media {
        Media::None
    }
    fn link(&mut self, href: &str, _: &str) -> Option<String> {
        crate::txt::normalize_link(href)
    }
}

/// Texte de la note : version avec mise en forme si elle en a vraiment (sinon le texte brut, plus fidèle).
fn body(plain: &str, rich: &str) -> Vec<Block> {
    let l = rich.to_lowercase();
    if ["font-weight:7", "font-weight:bold", "font-style:italic", "line-through", "<b>", "<i>", "<h1", "<h2", "<ul", "<ol"].iter().any(|m| l.replace(": ", ":").contains(m)) {
        let dom = html::parse(rich, false);
        let blocks = html::convert(&dom, 0, &mut Plain, false);
        if !blocks.is_empty() {
            return blocks;
        }
    }
    if plain.trim().is_empty() {
        return Vec::new();
    }
    plain.replace("\r\n", "\n").split('\n').map(|l| para(l.trim_end())).collect()
}

fn day(ms: i64) -> String {
    let z = (ms / 86_400_000) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    format!("{:04}-{m:02}-{d:02}", yoe + era * 400 + i64::from(m <= 2))
}

/// Titre d'une note qui n'en a pas : ses premiers mots, sinon sa date.
fn make_title(n: &Value, updated: Option<i64>) -> String {
    let first = text(n, "textContent").lines().map(str::trim).find(|l| !l.is_empty());
    let first = first.or_else(|| list(n, "listContent").iter().map(|x| text(x, "text").trim()).find(|t| !t.is_empty())).unwrap_or("");
    let mut t = String::new();
    for w in first.split_whitespace() {
        if t.chars().count() + w.chars().count() > 50 {
            if t.is_empty() {
                t = w.chars().take(50).collect();
            }
            t.push('…');
            break;
        }
        if !t.is_empty() {
            t.push(' ');
        }
        t.push_str(w);
    }
    if !t.is_empty() {
        t
    } else if let Some(u) = updated {
        format!("Note du {}", day(u))
    } else {
        "Sans titre".into()
    }
}

pub fn run(src: &mut Source, out: &mut Out) -> Result<(), String> {
    let files = files(src);
    out.total = files.len() as u64;
    for (k, i) in files.into_iter().enumerate() {
        let file = src.entries[i].name().to_string();
        out.step(k as u64, &file)?;
        let Some(n) = note(src, i) else {
            // un autre .json de Takeout n'est pas une erreur
            if in_keep(&src.entries[i]) {
                out.warn(format!("« {file} » n'est pas une note lisible de Keep."));
            }
            continue;
        };
        if flag(&n, "isTrashed") {
            continue;
        }
        let updated = time(&n, "userEditedTimestampUsec").or(src.entries[i].mtime);
        let created = time(&n, "createdTimestampUsec");
        let given = text(&n, "title").trim();
        let title = if given.is_empty() { make_title(&n, updated.or(created)) } else { given.to_string() };
        let dir = if flag(&n, "isArchived") { ARCHIVES } else { "" };
        let stem = out.name(&title);
        let mut blocks = body(text(&n, "textContent"), text(&n, "textContentHtml"));
        for x in list(&n, "listContent") {
            blocks.push(Block { kind: Kind::Task, checked: flag(x, "isChecked"), runs: para(text(x, "text").split_whitespace().collect::<Vec<_>>().join(" ").as_str()).runs, ..Default::default() });
        }
        for a in list(&n, "attachments") {
            let name = text(a, "filePath");
            let Some(found) = attachment(src, i, name) else {
                out.warn(format!("« {title} » : l'image « {name} » n'est pas dans l'archive."));
                continue;
            };
            blocks.push(match out.store_entry(src, found)? {
                Some(Stored::Image(f)) => Block { kind: Kind::Img, img: Some(format!("{}{IMAGES}/{f}", up(dir))), ..Default::default() },
                Some(Stored::File(f)) => Block { runs: vec![Run { link: Some(format!("wiki:{f}")), text: f, ..Default::default() }], ..Default::default() },
                None => continue,
            });
        }
        // liens enregistrés par Keep, s'ils ne sont pas déjà dans le texte
        for a in list(&n, "annotations") {
            let url = text(a, "url");
            if let Some(link) = crate::txt::normalize_link(url).filter(|_| !text(&n, "textContent").contains(url)) {
                let label = text(a, "title").trim();
                blocks.push(Block { runs: vec![Run { text: if label.is_empty() { link.clone() } else { label.into() }, link: Some(link), ..Default::default() }], ..Default::default() });
            }
        }
        let mut tags: Vec<String> = list(&n, "labels").iter().map(|l| text(l, "name").to_string()).collect();
        if flag(&n, "isPinned") {
            tags.push("épinglée".into());
        }
        with_tags(&mut blocks, &tags);
        // titre tiré du texte : pas répété au-dessus
        let shown = if given.is_empty() { stem.clone() } else { title };
        out.note(dir, &stem, &shown, blocks, created, updated)?;
    }
    Ok(())
}

/// Image d'une note : à côté du .json, parfois avec une autre extension (`.jpeg` annoncé, `.jpg` dans l'archive).
fn attachment(src: &Source, json: usize, name: &str) -> Option<usize> {
    let name = name.rsplit(['/', '\\']).next().filter(|n| !n.is_empty())?;
    let dir = src.entries[json].dir();
    let path = if dir.is_empty() { name.to_string() } else { format!("{dir}/{name}") };
    if let Some(i) = src.find(&path) {
        return Some(i);
    }
    let base = path.strip_suffix(&format!(".{}", ext_of(name))).unwrap_or(&path);
    ["jpg", "jpeg", "png", "gif", "webp", "3gp", "amr", "aac", "m4a"].iter().find_map(|e| src.find(&format!("{base}.{e}")))
}
