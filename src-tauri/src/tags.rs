//! #tags des notes et des fichiers .md / .txt d'un projet : relevé (panneau « Tags »),
//! renommage, fusion et suppression partout, annulation.
//!
//! Un tag : `#` au début de la ligne ou après une espace ou `( , ; « “`, puis des lettres,
//! chiffres, `_`, `-`, `/` (sous-tags) ou émojis. Pas un nombre seul (`#123`), pas une couleur
//! (`#ff00aa`), pas un titre (`# Titre`), rien dans une adresse, un lien, du code, une formule
//! ou un commentaire. Plus les `tags:` de l'en-tête YAML d'une note Markdown.
//! Les MÊMES règles sont dans `src/tags.js` ; les deux sont vérifiées sur `tests/tags-exemples.json`.
//!
//! Le texte est lu avec les vrais analyseurs de Notes (`md::parse_inline`, `txt::parse_inline`) :
//! un `#` est remplacé par un caractère témoin, retrouvé ensuite dans le texte affiché.
//! Renommer ne touche qu'aux octets du tag ; le résultat est relu et vérifié avant d'être écrit.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Serialize;

use crate::md;
use crate::project;
use crate::store::{self, Note, Store};
use crate::txt::{self, Block, Kind, Run};

/// Fichiers plus gros : pas lus (comptés dans le compte rendu d'un renommage).
const MAX_TAG_FILE: u64 = 5 * 1024 * 1024;
/// Travail au plus par ligne (octets relus) : une seule ligne énorme pleine de `#` ne bloque pas.
const MAX_PER_LINE: usize = 8 * 1024 * 1024;
/// Caractère témoin mis à la place d'un `#` pour le retrouver dans le texte affiché.
const PROBE: char = '\u{F7A3}';
/// Remplace un lien ou du code dans le texte examiné : ni espace, ni lettre.
const OPAQUE: char = '\u{FFFC}';

/* ------------------------------ règles ------------------------------ */

/// Caractère d'un tag (mêmes plages que `TAG_CH` de tags.js).
pub fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric()
        || matches!(c, '_' | '-' | '/' | '\u{200D}' | '\u{FE0F}' | '\u{0300}'..='\u{036F}' | '\u{2600}'..='\u{27BF}' | '\u{1F000}'..='\u{1FAFF}')
}

/// Caractère qui peut précéder le `#` d'un tag.
fn is_before(c: char) -> bool {
    c.is_whitespace() || matches!(c, '(' | ',' | ';' | '«' | '“')
}

/// Nom complet et correct ? (`yaml` : dans l'en-tête, une couleur n'est pas à craindre)
fn valid_name(name: &str, yaml: bool) -> bool {
    if name.is_empty() || name.starts_with('/') || name.ends_with('/') || name.contains("//") || !name.chars().all(is_tag_char) {
        return false;
    }
    // au moins un caractère qui n'est ni un chiffre ni un simple signe
    let sign = |c: char| matches!(c, '_' | '-' | '/');
    if name.chars().all(char::is_numeric) || name.chars().all(sign) {
        return false;
    }
    yaml || !is_color(name)
}

/// `ff00aa`, `1e1e2e`, `fff`, `ffffff` : une couleur, pas un tag.
fn is_color(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n == "fff" || n == "ffffff" || (n.len() == 6 && n.bytes().all(|b| b.is_ascii_hexdigit()) && n.bytes().any(|b| b.is_ascii_digit()))
}

/// Nom du tag au début de `s` (après le `#`), ou None.
fn name_at(s: &str) -> Option<&str> {
    let end = s.find(|c: char| !is_tag_char(c)).unwrap_or(s.len());
    let name = s[..end].trim_end_matches('/');
    valid_name(name, false).then_some(name)
}

/// Clé d'un tag : comme Obsidian, sans tenir compte des majuscules.
pub fn key(name: &str) -> String {
    name.to_lowercase()
}

/// `k` est le tag `of` ou un de ses sous-tags.
fn is_or_under(k: &str, of: &str) -> bool {
    k == of || (k.starts_with(of) && k.as_bytes().get(of.len()) == Some(&b'/'))
}

/// Tags d'une ligne affichée, donnée en morceaux (texte, opaque) : (morceau, début du `#`, fin).
/// Un tag ne déborde pas de son morceau.
fn scan_segs(segs: &[(&str, bool)], markdown: bool) -> Vec<(usize, usize, usize)> {
    if !segs.iter().any(|(t, o)| !o && t.contains('#')) {
        return Vec::new();
    }
    let mut s = String::new();
    let mut starts = Vec::with_capacity(segs.len());
    for (t, opaque) in segs {
        starts.push(s.len());
        if *opaque {
            s.push(OPAQUE);
        } else {
            s.push_str(t);
        }
    }
    let mut out = Vec::new();
    let mut prev: Option<char> = None;
    let mut seg = 0;
    let mut i = 0;
    while i < s.len() {
        let rest = &s[i..];
        // adresse, formule, commentaire, `code` : rien dedans
        let skip = match rest.as_bytes()[0] {
            b'h' => md::verbatim_len(rest),
            b'$' | b'%' if markdown => md::verbatim_len(rest),
            // « \$ » : un simple dollar, pas le début d'une formule
            b'\\' if markdown => rest[1..].starts_with(['$', '%', '\\']).then_some(2),
            b'`' => {
                let n = rest.bytes().take_while(|&b| b == b'`').count();
                Some(rest[n..].find(&rest[..n]).map_or(n, |e| e + 2 * n))
            }
            _ => None,
        };
        if let Some(n) = skip.filter(|&n| n > 0) {
            prev = rest[..n].chars().next_back();
            i += n;
            continue;
        }
        let c = rest.chars().next().unwrap();
        if c == '#' && prev.is_none_or(is_before) {
            while seg + 1 < segs.len() && starts[seg + 1] <= i {
                seg += 1;
            }
            let end = starts.get(seg + 1).copied().unwrap_or(s.len());
            if let Some(name) = name_at(&s[i + 1..end]) {
                out.push((seg, i - starts[seg], i - starts[seg] + 1 + name.len()));
                prev = name.chars().next_back();
                i += 1 + name.len();
                continue;
            }
        }
        prev = Some(c);
        i += c.len_utf8();
    }
    out
}

fn is_opaque(r: &Run, markdown: bool) -> bool {
    r.link.is_some() || (markdown && md::is_code_font(r.font.as_deref()))
}

fn segs_of(runs: &[Run], markdown: bool) -> Vec<(&str, bool)> {
    runs.iter().filter(|r| !r.text.is_empty()).map(|r| (r.text.as_str(), is_opaque(r, markdown))).collect()
}

/* ------------------------- en-tête YAML ------------------------- */

#[derive(Clone, Debug, PartialEq)]
struct YamlTag {
    line: usize,
    /// Nom seul (sans guillemets ni `#`).
    start: usize,
    end: usize,
    /// Élément entier (guillemets et `#` compris).
    item: (usize, usize),
    /// Élément « - tag » d'une liste à puces : la ligne entière part avec lui.
    bullet: bool,
}

/// `tags:` / `tag:` d'un en-tête (lignes entre les deux `---`, bornes comprises).
fn yaml_tags(lines: &[&str]) -> Vec<YamlTag> {
    let mut out = Vec::new();
    let mut i = 1;
    let last = lines.len().saturating_sub(1);
    while i < last {
        let l = lines[i];
        i += 1;
        let Some((k, v)) = l.split_once(':') else { continue };
        if !matches!(k.trim_end().to_ascii_lowercase().as_str(), "tags" | "tag") || !(v.is_empty() || v.starts_with(char::is_whitespace)) {
            continue;
        }
        let at = l.len() - v.trim_start().len();
        let val = &l[at..];
        if val.starts_with('[') {
            // [a, "b", c] sur une ou plusieurs lignes
            let mut n = i - 1;
            let mut from = at + 1;
            'flow: while n < last {
                let line = lines[n];
                let mut s = from;
                let mut quote: Option<char> = None;
                let mut prev = ' ';
                for (p, c) in line.char_indices().skip_while(|(p, _)| *p < from) {
                    if let Some(q) = quote {
                        if c == q {
                            quote = None;
                        }
                    } else if (c == '"' || c == '\'') && line[s..p].trim().is_empty() {
                        quote = Some(c);
                    } else if c == ',' || c == ']' {
                        yaml_item(line, n, s, p, false, &mut out);
                        s = p + 1;
                        if c == ']' {
                            i = n + 1;
                            break 'flow;
                        }
                    } else if c == '#' && prev.is_whitespace() {
                        yaml_item(line, n, s, p, false, &mut out);
                        s = line.len();
                        break;
                    }
                    prev = c;
                }
                yaml_item(line, n, s.min(line.len()), line.len(), false, &mut out);
                n += 1;
                i = n;
                from = 0;
            }
        } else if val.is_empty() || val.starts_with('#') {
            // - a
            while i < last {
                let line = lines[i];
                let t = line.trim_start();
                if t.is_empty() || t.starts_with('#') {
                    i += 1;
                    continue;
                }
                let Some(r) = t.strip_prefix('-').filter(|r| r.is_empty() || r.starts_with(char::is_whitespace)) else { break };
                yaml_item(line, i, line.len() - r.len(), yaml_end(line, line.len() - r.len()), true, &mut out);
                i += 1;
            }
        } else {
            // a, b  ou  a b
            let end = yaml_end(l, at);
            let mut s = at;
            for (p, c) in l[..end].char_indices().skip_while(|(p, _)| *p < at) {
                if c == ',' || c.is_whitespace() {
                    yaml_item(l, i - 1, s, p, false, &mut out);
                    s = p + c.len_utf8();
                }
            }
            yaml_item(l, i - 1, s, end, false, &mut out);
        }
    }
    out
}

/// Fin de la valeur d'une ligne YAML : avant un commentaire « # … » (hors guillemets).
fn yaml_end(line: &str, from: usize) -> usize {
    let body = line[from..].trim_start();
    let start = line.len() - body.len();
    if let Some(q) = body.chars().next().filter(|c| matches!(c, '"' | '\'')) {
        if let Some(e) = body[1..].find(q) {
            return start + e + 2;
        }
    }
    line[from..].match_indices('#').find(|(p, _)| line[..from + p].ends_with(char::is_whitespace)).map_or(line.len(), |(p, _)| from + p)
}

fn yaml_item(line: &str, n: usize, from: usize, to: usize, bullet: bool, out: &mut Vec<YamlTag>) {
    let raw = &line[from..to];
    let t = raw.trim();
    if t.is_empty() {
        return;
    }
    let a = from + (raw.len() - raw.trim_start().len());
    let item = (a, a + t.len());
    let mut s = a;
    let mut e = item.1;
    let q = t.chars().next().filter(|c| matches!(c, '"' | '\''));
    if let Some(q) = q {
        if t.len() < 2 || !t.ends_with(q) {
            return;
        }
        s += 1;
        e -= 1;
    }
    if line[s..e].starts_with('#') {
        s += 1;
    }
    if valid_name(&line[s..e], true) {
        out.push(YamlTag { line: n, start: s, end: e, item, bullet });
    }
}

/* ------------------------ texte d'un fichier ------------------------ */

/// Un tag trouvé dans un texte : positions en octets (sans le `#`).
#[derive(Clone, Debug, PartialEq)]
struct Found {
    start: usize,
    end: usize,
    name: String,
    line: usize,
}

/// Lignes d'un texte : (début, ligne sans son retour).
fn lines_of(text: &str) -> Vec<(usize, &str)> {
    let mut at = 0;
    let mut out = Vec::new();
    for l in text.split('\n') {
        out.push((at, l.strip_suffix('\r').unwrap_or(l)));
        at += l.len() + 1;
    }
    out
}

/// Nombre de lignes de l'en-tête YAML (bornes comprises), ou 0.
fn front_len(lines: &[&str]) -> usize {
    if lines.first().is_none_or(|l| l.trim_end() != "---") {
        return 0;
    }
    lines.iter().skip(1).position(|l| matches!(l.trim_end(), "---" | "...")).map_or(0, |e| e + 2)
}

/// Lignes de code (entre ```), et en Markdown formules `$$` et commentaires `%%` sur plusieurs lignes.
fn raw_lines(lines: &[&str], markdown: bool) -> Vec<bool> {
    let mut out = vec![false; lines.len()];
    let fence = |l: &str| l.trim_start().starts_with("```");
    let mut i = 0;
    while i < lines.len() {
        let t = lines[i].trim_start();
        let mut end = None;
        if fence(t) {
            let close = lines[i + 1..].iter().position(|l| fence(l)).map(|p| i + 1 + p);
            // un ``` jamais fermé court jusqu'à la fin en Markdown ; ailleurs, ce n'est que du texte
            end = close.or((markdown).then_some(lines.len() - 1));
        } else if markdown {
            for open in ["$$", "%%"] {
                if t.strip_prefix(open).is_some_and(|r| !r.contains(open)) {
                    end = end.or(lines[i + 1..].iter().position(|l| l.contains(open)).map(|p| i + 1 + p));
                }
            }
        }
        if let Some(e) = end {
            out[i..=e].fill(true);
            i = e + 1;
        } else {
            i += 1;
        }
    }
    out
}

/// Tous les tags d'un texte, dans l'ordre. `text` sans BOM.
fn scan_text(text: &str, markdown: bool) -> (Vec<Found>, Vec<YamlTag>) {
    let lines = lines_of(text);
    let plain: Vec<&str> = lines.iter().map(|(_, l)| *l).collect();
    let front = if markdown { front_len(&plain) } else { 0 };
    let yaml = if front > 0 { yaml_tags(&plain[..front]) } else { Vec::new() };
    let mut out = Vec::new();
    if text.contains('#') {
        let raw = raw_lines(&plain[front..], markdown);
        for (n, (at, line)) in lines.iter().enumerate().skip(front) {
            if !raw[n - front] && line.contains('#') {
                scan_line(line, markdown, &mut |s, e, name| out.push(Found { start: at + s, end: at + e, name, line: n }));
            }
        }
    }
    (out, yaml)
}

/// Tags d'une ligne de fichier : `found(début du nom, fin, nom)`.
fn scan_line(line: &str, markdown: bool, found: &mut dyn FnMut(usize, usize, String)) {
    let offset = |part: &str| part.as_ptr() as usize - line.as_ptr() as usize;
    if let Some(cells) = txt::split_table_row(line) {
        for c in cells {
            scan_inline(line, offset(c), offset(c) + c.len(), markdown, true, found);
        }
        return;
    }
    let mut t = line;
    if markdown {
        t = line.trim_start();
        if md::parse_image(t).is_some() {
            return;
        }
        if let Some(q) = t.strip_prefix('>') {
            t = q;
        }
    } else {
        for tag in ["[CENTRE]", "[DROITE]"] {
            t = t.strip_prefix(tag).unwrap_or(t);
        }
        if txt::parse_image_line(t.trim_start()).is_some() {
            return;
        }
    }
    scan_inline(line, offset(t), line.len(), markdown, false, found);
}

fn scan_inline(line: &str, from: usize, to: usize, markdown: bool, cell: bool, found: &mut dyn FnMut(usize, usize, String)) {
    let part = &line[from..to];
    let bytes = part.as_bytes();
    let mut tried = 0;
    let mut p = 0;
    while let Some(h) = part[p..].find('#') {
        let at = p + h;
        p = at + 1;
        // tri rapide : le caractère d'avant et celui d'après
        let before = part[..at].chars().next_back();
        if !before.is_none_or(|c| is_before(c) || matches!(c, '*' | '_' | ']' | '>')) || !part[at + 1..].starts_with(is_tag_char) {
            continue;
        }
        tried += part.len();
        if tried > MAX_PER_LINE {
            return;
        }
        let mut probe = String::with_capacity(part.len() + 3);
        probe.push_str(&part[..at]);
        probe.push(PROBE);
        probe.push_str(&part[at + 1..]);
        if cell && markdown {
            probe = probe.replace("\\|", "|");
        }
        let mut runs = if markdown { md::parse_inline(&probe) } else { txt::parse_inline(&probe) };
        let Some((k, pos)) = runs.iter().filter(|r| !r.text.is_empty()).enumerate().find_map(|(k, r)| r.text.find(PROBE).map(|p| (k, p))) else { continue };
        for r in &mut runs {
            if r.text.contains(PROBE) {
                r.text = r.text.replace(PROBE, "#");
            }
        }
        let segs = segs_of(&runs, markdown);
        let Some(&(_, s, e)) = scan_segs(&segs, markdown).iter().find(|(seg, s, _)| *seg == k && *s == pos) else { continue };
        let name = &segs[k].0[s + 1..e];
        // fin du nom dans le fichier : « mon\_tag » s'écrit avec un « \ » de plus
        let mut end = at + 1;
        let mut ok = true;
        for c in name.chars() {
            if bytes.get(end) == Some(&b'\\') && part[end + 1..].starts_with(c) {
                end += 1;
            }
            if !part[end..].starts_with(c) {
                ok = false;
                break;
            }
            end += c.len_utf8();
        }
        if ok {
            found(from + at + 1, from + end, name.to_string());
            p = end;
        }
    }
}

/* ------------------------ blocs d'une note ------------------------ */

/// Un tag dans les blocs d'une note : positions dans `runs[run].text` (sans le `#`).
#[derive(Clone, Debug, PartialEq)]
struct InBlock {
    block: usize,
    cell: Option<(usize, usize)>,
    run: usize,
    start: usize,
    end: usize,
    name: String,
}

fn scan_blocks(blocks: &[Block], markdown: bool) -> (Vec<InBlock>, Vec<YamlTag>) {
    let texts: Vec<String> = blocks.iter().map(|b| b.runs.iter().map(|r| r.text.as_str()).collect()).collect();
    let fronts = blocks.iter().take_while(|b| b.src.as_deref() == Some("md:front")).count();
    let plain: Vec<&str> = texts.iter().map(String::as_str).collect();
    let yaml = if markdown && front_len(&plain[..fronts]) == fronts && fronts > 0 { yaml_tags(&plain[..fronts]) } else { Vec::new() };
    let mut out = Vec::new();
    // ``` écrits dans une note au format Notes (en Markdown, les blocs de code ont leur `src`)
    let code = if markdown { vec![false; blocks.len()] } else { raw_lines(&plain, false) };
    for (n, b) in blocks.iter().enumerate() {
        if code[n] || b.kind == Kind::Img || md::is_raw_src(b.src.as_deref()) {
            continue;
        }
        let mut one = |runs: &[Run], cell| {
            let kept: Vec<usize> = (0..runs.len()).filter(|&i| !runs[i].text.is_empty()).collect();
            for (seg, s, e) in scan_segs(&segs_of(runs, markdown), markdown) {
                out.push(InBlock { block: n, cell, run: kept[seg], start: s + 1, end: e, name: runs[kept[seg]].text[s + 1..e].to_string() });
            }
        };
        one(&b.runs, None);
        for (r, row) in b.rows.iter().enumerate() {
            for (c, cell) in row.iter().enumerate() {
                one(cell, Some((r, c)));
            }
        }
    }
    (out, yaml)
}

/* ------------------------ relevé pour l'interface ------------------------ */

/// Une occurrence, avec l'extrait affiché dans le panneau.
#[derive(Clone, Debug)]
struct Occ {
    name: String,
    text: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct TagDoc {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// Nom écrit -> nombre d'occurrences.
    pub tags: Vec<(String, usize)>,
}

#[derive(Serialize, Default, Debug)]
pub struct TagScan {
    pub notes: Vec<TagDoc>,
    /// Fichiers .md / .txt du projet (None : pas relus cette fois).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<Vec<TagDoc>>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct TagHit {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub tag: String,
    /// Rang de ce tag parmi tous ceux du document (pour l'ouvrir au bon endroit).
    pub nth: usize,
    pub text: String,
}

type Cached = (i64, u64, Option<bool>, Arc<Vec<Occ>>);
/// Tags des fichiers déjà lus (date de modification, taille, format) : seuls les fichiers changés sont relus.
static CACHE: Mutex<Option<HashMap<PathBuf, Cached>>> = Mutex::new(None);

fn grab<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Extrait lisible autour du tag (160 caractères au plus).
fn excerpt(line: &str, name: &str) -> String {
    let t = crate::taches::display_text(line);
    let t = t.trim_start_matches(|c: char| matches!(c, '>' | '•' | '-' | '+' | '☐' | '◐' | '☑' | '☒') || c.is_whitespace());
    let t = match t.find(|c| c != '#') {
        Some(n) if t[n..].starts_with(' ') => t[n..].trim_start(),
        _ => t,
    };
    let t = t.strip_prefix("[ ] ").or_else(|| t.strip_prefix("[x] ")).or_else(|| t.strip_prefix("[/] ")).unwrap_or(t);
    let chars: Vec<char> = t.chars().collect();
    if chars.len() <= 160 {
        return t.to_string();
    }
    let at = t.find(&format!("#{name}")).map_or(0, |p| t[..p].chars().count());
    let from = at.saturating_sub(60).min(chars.len() - 160);
    let mut out: String = chars[from..from + 160].iter().collect();
    if from > 0 {
        out.insert(0, '…');
    }
    if from + 160 < chars.len() {
        out.push('…');
    }
    out
}

fn occ_text(text: &str, markdown: bool) -> Vec<Occ> {
    let (body, yaml) = scan_text(text, markdown);
    let lines = lines_of(text);
    let yaml = yaml.into_iter().map(|y| (lines[y.line].1[y.start..y.end].to_string(), "Propriétés de la note".to_string()));
    yaml.chain(body.into_iter().map(|f| (f.name.clone(), excerpt(lines[f.line].1, &f.name)))).map(|(name, text)| Occ { name, text }).collect()
}

fn occ_blocks(blocks: &[Block], markdown: bool) -> Vec<Occ> {
    let (body, yaml) = scan_blocks(blocks, markdown);
    let join = |runs: &[Run]| runs.iter().map(|r| r.text.as_str()).collect::<String>();
    let mut out: Vec<Occ> = yaml.iter().map(|y| Occ { name: join(&blocks[y.line].runs)[y.start..y.end].to_string(), text: "Propriétés de la note".into() }).collect();
    for f in body {
        let b = &blocks[f.block];
        let line = f.cell.map_or_else(|| join(&b.runs), |(r, c)| join(&b.rows[r][c]));
        out.push(Occ { text: excerpt(&line.replace('\\', "\\\\"), &f.name), name: f.name });
    }
    out
}

/// Format d'un fichier : .md, note connue de Notes (`hint`), ou .txt détecté.
fn is_markdown(path: &Path, text: &str, hint: Option<bool>) -> bool {
    store::is_md_path(path) || hint.unwrap_or_else(|| md::detect(text).unwrap_or(false))
}

fn no_bom(t: &str) -> &str {
    t.strip_prefix('\u{feff}').unwrap_or(t)
}

/// Tags d'un fichier (depuis le cache s'il n'a pas changé) ; None s'il est illisible.
fn file_occ(path: &Path, hint: Option<bool>) -> Option<Arc<Vec<Occ>>> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_TAG_FILE {
        return None;
    }
    let when = store::mtime_ms(path)?;
    if let Some((m, l, h, o)) = grab(&CACHE).get_or_insert_with(HashMap::new).get(path) {
        if (*m, *l) == (when, meta.len()) && (hint.is_none() || *h == hint) {
            return Some(o.clone());
        }
    }
    let text = store::decode_text(&fs::read(path).ok()?).ok()?;
    let text = no_bom(&text);
    let occ = Arc::new(occ_text(text, is_markdown(path, text, hint)));
    grab(&CACHE).get_or_insert_with(HashMap::new).insert(path.to_path_buf(), (when, meta.len(), hint, occ.clone()));
    Some(occ)
}

/// Note dont les tags sont lus et réécrits : texte ou Markdown, jamais verrouillée.
fn note_ok(n: &Note) -> bool {
    let ext = n.path.as_deref().map_or_else(
        || n.ext.clone().unwrap_or_else(|| "txt".into()),
        |p| Path::new(p).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default(),
    );
    n.sealed.is_none() && ["txt", "md", "markdown"].contains(&ext.to_ascii_lowercase().as_str())
}

fn note_md(n: &Note) -> bool {
    n.md || n.path.as_deref().is_some_and(|p| store::is_md_path(Path::new(p))) || matches!(n.ext.as_deref(), Some("md" | "markdown"))
}

/// Tags d'une note de Notes.
pub struct NoteTags {
    id: u64,
    path: Option<PathBuf>,
    occ: Arc<Vec<Occ>>,
}

/// Tags des notes (`only` : seulement celles-ci). Une note liée à un fichier est lue dans son
/// fichier (depuis le cache), sans tenir le verrou ; les autres dans leurs blocs.
pub fn note_tags(db: &Mutex<Store>, only: Option<&[u64]>) -> Vec<NoteTags> {
    let of_blocks = |n: &Note| Arc::new(occ_blocks(&n.blocks, note_md(n)));
    let mut linked = Vec::new();
    let mut out: Vec<NoteTags> = Vec::new();
    {
        let store = grab(db);
        for n in store.data.notes.iter().filter(|n| note_ok(n) && only.is_none_or(|o| o.contains(&n.id))) {
            if let Some(p) = &n.path {
                linked.push((out.len(), note_md(n)));
                out.push(NoteTags { id: n.id, path: Some(p.into()), occ: Arc::default() });
            } else {
                out.push(NoteTags { id: n.id, path: None, occ: of_blocks(n) });
            }
        }
    }
    let mut lost = Vec::new();
    for (i, markdown) in linked {
        match out[i].path.as_deref().and_then(|p| file_occ(p, Some(markdown))) {
            Some(o) => out[i].occ = o,
            None => lost.push(i),
        }
    }
    if !lost.is_empty() {
        // fichier introuvable : ce que Notes en a gardé
        let store = grab(db);
        for i in lost {
            if let Some(n) = store.data.notes.iter().find(|n| n.id == out[i].id && note_ok(n)) {
                out[i].occ = of_blocks(n);
            }
        }
    }
    out
}

fn is_note_file(p: &Path) -> bool {
    p.extension().is_some_and(|e| ["md", "markdown", "txt"].contains(&e.to_string_lossy().to_ascii_lowercase().as_str()))
}

fn project_files(root: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    project::walk(root, 0, &mut files);
    files.retain(|p| is_note_file(p));
    files.sort();
    files
}

fn doc(id: Option<u64>, path: Option<&Path>, occ: &[Occ]) -> Option<TagDoc> {
    let mut tags: Vec<(String, usize)> = Vec::new();
    let mut at: HashMap<&str, usize> = HashMap::new();
    for o in occ {
        let i = *at.entry(&o.name).or_insert_with(|| {
            tags.push((o.name.clone(), 0));
            tags.len() - 1
        });
        tags[i].1 += 1;
    }
    (!tags.is_empty()).then(|| TagDoc { id, path: path.map(|p| p.to_string_lossy().into_owned()), tags })
}

/// Tags de toutes les notes et, si `root` est donné, des fichiers de ce projet.
pub fn scan(notes: &[NoteTags], root: Option<&Path>) -> TagScan {
    let notes = notes.iter().filter_map(|n| doc(Some(n.id), n.path.as_deref(), &n.occ)).collect();
    let files = root.map(|root| {
        let files = project_files(root);
        // fichiers disparus : oubliés
        let seen: HashSet<&PathBuf> = files.iter().collect();
        if let Some(c) = grab(&CACHE).as_mut() {
            c.retain(|p, _| seen.contains(p) || !store::is_under(p, root));
        }
        files.iter().filter_map(|p| doc(None, Some(p), &file_occ(p, None)?)).collect()
    });
    TagScan { notes, files }
}

/// Extraits des tags `keys` (et de leurs sous-tags) dans ces notes et les fichiers `paths`.
pub fn hits(notes: &[NoteTags], paths: &[String], keys: &[String]) -> Vec<TagHit> {
    let mut out = Vec::new();
    let mut add = |id: Option<u64>, path: Option<&Path>, occ: &[Occ]| {
        let mut n = 0;
        for (nth, o) in occ.iter().enumerate() {
            let k = key(&o.name);
            if n < 5 && keys.iter().any(|of| is_or_under(&k, of)) {
                n += 1;
                out.push(TagHit { id, path: path.map(|p| p.to_string_lossy().into_owned()), tag: o.name.clone(), nth, text: o.text.clone() });
            }
        }
    };
    for n in notes {
        add(Some(n.id), n.path.as_deref(), &n.occ);
    }
    for p in paths.iter().map(Path::new).filter(|p| is_note_file(p)) {
        if let Some(o) = file_occ(p, None) {
            add(None, Some(p), &o);
        }
    }
    out
}

/* ------------------------ renommer, fusionner, supprimer ------------------------ */

pub struct Change {
    /// Clés des tags touchés.
    from: Vec<String>,
    /// Nouveau nom ; None : supprimer.
    to: Option<String>,
    /// Suppression : toucher aussi les sous-tags (un renommage les emmène toujours).
    subs: bool,
    /// Suppression : garder le mot, sans son `#`.
    keep_word: bool,
}

impl Change {
    pub fn new(from: &[String], to: Option<&str>, subs: bool, keep_word: bool) -> Result<Change, String> {
        let from: Vec<String> = from.iter().map(|f| key(f.trim().trim_start_matches('#'))).filter(|f| !f.is_empty()).collect();
        if from.is_empty() {
            return Err("Aucun tag choisi.".into());
        }
        let to = to.map(|t| t.trim().trim_start_matches('#').to_string());
        if let Some(t) = &to {
            if !valid_name(t, false) || t.chars().count() > 100 {
                return Err(format!("« #{t} » n'est pas un nom de tag possible : lettres, chiffres, « - », « _ » et « / » seulement, sans espace, et pas seulement des chiffres."));
            }
        }
        Ok(Change { subs: subs || to.is_some(), from, to, keep_word })
    }

    /// Ce que devient ce tag : None = pas touché, Some(None) = supprimé, Some(Some(nom)) = renommé.
    fn apply(&self, name: &str) -> Option<Option<String>> {
        let k = key(name);
        // le tag visé le plus précis d'abord (« a/b » avant « a »)
        let of = self.from.iter().filter(|f| if self.subs { is_or_under(&k, f) } else { k == **f }).max_by_key(|f| f.len())?;
        let Some(to) = &self.to else { return Some(None) };
        // sous-tag : la suite « /x/y » est gardée telle qu'elle est écrite
        let depth = of.matches('/').count() + 1;
        let tail: Vec<&str> = name.split('/').skip(depth).collect();
        let new = if tail.is_empty() { to.clone() } else { format!("{to}/{}", tail.join("/")) };
        (new != name).then_some(Some(new))
    }
}

/// Nouvelle écriture de `text`, et nombre de tags touchés. None : rien à changer.
/// Err : le texte réécrit ne se relirait pas comme prévu (rien ne doit être écrit).
fn rewrite(text: &str, markdown: bool, ch: &Change) -> Result<Option<(String, usize)>, String> {
    let (body, yaml) = scan_text(text, markdown);
    let touched = body.iter().filter(|f| ch.apply(&f.name).is_some()).count();
    let front_lines = lines_of(text);
    let in_front = yaml.iter().filter(|y| ch.apply(&front_lines[y.line].1[y.start..y.end]).is_some()).count();
    if touched + in_front == 0 {
        return Ok(None);
    }
    let expected: Vec<String> = body
        .iter()
        .filter_map(|f| match ch.apply(&f.name) {
            None => Some(f.name.clone()),
            Some(new) => new,
        })
        .collect();
    // un « _ » au bord d'un mot peut devoir s'écrire « \_ » : seulement si la relecture le demande
    for escaped in [false, true] {
        let mut out = text.to_string();
        for f in body.iter().rev() {
            let Some(new) = ch.apply(&f.name) else { continue };
            match new {
                Some(n) => out.replace_range(f.start..f.end, &if escaped { n.replace('_', "\\_") } else { n }),
                None if ch.keep_word => out.replace_range(f.start - 1..f.start, ""),
                None => {
                    let line_end = out[f.end..].find(['\r', '\n']).map_or(out.len(), |p| f.end + p);
                    let line_start = out[..f.start - 1].rfind('\n').map_or(0, |p| p + 1);
                    let (a, b) = widen(&out[line_start..line_end], f.start - 1 - line_start, f.end - line_start);
                    out.replace_range(line_start + a..line_start + b, "");
                }
            }
        }
        if in_front > 0 {
            out = rewrite_front(&out, ch);
        }
        let (again, yaml) = scan_text(&out, markdown);
        let lines = lines_of(&out);
        let left = yaml.iter().any(|y| matches!(ch.apply(&lines[y.line].1[y.start..y.end]), Some(None)));
        if !left && again.len() == expected.len() && again.iter().zip(&expected).all(|(a, b)| a.name == *b) {
            return Ok(Some((out, touched + in_front)));
        }
    }
    Err("ce tag ne peut pas être changé ici sans abîmer la mise en forme".into())
}

/// Tag retiré : l'espace qui le séparait du reste part avec lui.
fn widen(line: &str, a: usize, b: usize) -> (usize, usize) {
    if line[b..].starts_with(' ') && (a == 0 || line[..a].ends_with(' ')) {
        (a, b + 1)
    } else if b == line.len() && line[..a].ends_with(' ') && line[..a].contains(char::is_alphabetic) {
        (a - 1, b)
    } else {
        (a, b)
    }
}

/// En-tête YAML : renommages d'abord (de la fin au début), puis suppressions et doublons, un à la fois.
fn rewrite_front(text: &str, ch: &Change) -> String {
    fn tags_in(text: &str) -> Vec<(usize, &str, YamlTag)> {
        let lines = lines_of(text);
        let plain: Vec<&str> = lines.iter().map(|(_, l)| *l).collect();
        yaml_tags(&plain[..front_len(&plain)]).into_iter().map(|y| (lines[y.line].0, plain[y.line], y)).collect()
    }
    let mut out = text.to_string();
    let mut renamed: HashSet<String> = HashSet::new();
    for (at, line, y) in tags_in(text).iter().rev() {
        if let Some(Some(new)) = ch.apply(&line[y.start..y.end]) {
            renamed.insert(key(&new));
            out.replace_range(at + y.start..at + y.end, &new);
        }
    }
    loop {
        // supprimé, ou deux fois dans la liste après une fusion : le second part
        let mut seen: HashSet<String> = HashSet::new();
        let gone = tags_in(&out).iter().find_map(|(at, line, y)| {
            let name = &line[y.start..y.end];
            let double = !seen.insert(key(name)) && renamed.contains(&key(name));
            (double || ch.apply(name) == Some(None)).then(|| front_remove(&out, *at, line, y))
        });
        match gone {
            Some((a, b)) => out.replace_range(a..b, ""),
            None => return out,
        }
    }
}

/// Octets à retirer pour enlever un élément de la liste des tags de l'en-tête.
fn front_remove(text: &str, at: usize, line: &str, y: &YamlTag) -> (usize, usize) {
    if y.bullet {
        let end = at + line.len();
        let end = text[end..].find('\n').map_or(text.len(), |p| end + p + 1);
        return (at, end);
    }
    let (a, b) = y.item;
    let after = &line[b..];
    let sep = after.len() - after.trim_start_matches([' ', ',']).len();
    let rest = &line[b + sep..];
    // (liste sur plusieurs lignes : la virgule de fin de ligne part aussi)
    if if rest.is_empty() { after[..sep].contains(',') } else { sep > 0 && !rest.starts_with([']', '#']) } {
        return (at + a, at + b + sep);
    }
    // dernier de la liste : la virgule d'avant part aussi
    let before = line[..a].trim_end_matches([' ', ',']);
    let keep = if before.ends_with(':') || before.ends_with('[') || before.is_empty() { a } else { before.len() };
    (at + keep, at + b)
}

/// Même chose dans les blocs d'une note sans fichier.
fn rewrite_blocks(blocks: &[Block], markdown: bool, ch: &Change) -> Option<(Vec<Block>, usize)> {
    let (body, yaml) = scan_blocks(blocks, markdown);
    let mut out = blocks.to_vec();
    let mut n = 0;
    for f in body.iter().rev() {
        let Some(new) = ch.apply(&f.name) else { continue };
        n += 1;
        let b = &mut out[f.block];
        let run = match f.cell {
            Some((r, c)) => &mut b.rows[r][c][f.run],
            None => &mut b.runs[f.run],
        };
        match new {
            Some(name) => run.text.replace_range(f.start..f.end, &name),
            None if ch.keep_word => run.text.replace_range(f.start - 1..f.start, ""),
            None => {
                let (a, e) = widen(&run.text, f.start - 1, f.end);
                run.text.replace_range(a..e, "");
            }
        }
    }
    for b in &mut out {
        b.runs.retain(|r| !r.text.is_empty());
        b.rows.iter_mut().flatten().for_each(|c| c.retain(|r| !r.text.is_empty()));
    }
    if !yaml.is_empty() {
        let fronts = out.iter().take_while(|b| b.src.as_deref() == Some("md:front")).count();
        let text: Vec<String> = out[..fronts].iter().map(|b| b.runs.iter().map(|r| r.text.as_str()).collect()).collect();
        n += yaml.iter().filter(|y| ch.apply(&text[y.line][y.start..y.end]).is_some()).count();
        let joined = text.join("\n");
        let new = rewrite_front(&joined, ch);
        if new != joined {
            let model = out[0].clone();
            let lines = new.split('\n').map(|l| Block {
                runs: if l.is_empty() { vec![] } else { vec![Run { text: l.to_string(), ..Default::default() }] },
                ..model.clone()
            });
            out.splice(..fronts, lines.collect::<Vec<_>>());
        }
    }
    (n > 0).then_some((out, n))
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Skipped {
    pub path: String,
    pub why: String,
}

#[derive(Serialize, Default, Debug)]
pub struct Outcome {
    /// Notes de Notes touchées (avec ou sans fichier).
    pub notes: usize,
    /// Autres fichiers du projet touchés.
    pub files: usize,
    /// Tags changés.
    pub tags: usize,
    pub skipped: Vec<Skipped>,
    /// Notes à réafficher.
    pub changed: Vec<Note>,
}

struct UndoFile {
    path: PathBuf,
    old: Vec<u8>,
    /// Empreinte de ce qui a été écrit : un fichier modifié depuis n'est pas écrasé.
    new: u64,
}
#[derive(Default)]
struct Undo {
    files: Vec<UndoFile>,
    notes: Vec<(u64, Vec<Block>, Vec<Block>)>,
}
/// Copie de tout ce que le dernier changement a réécrit. En mémoire seulement : une note
/// verrouillée ensuite ne laisse ainsi aucune copie en clair sur le disque.
static UNDO: Mutex<Option<Undo>> = Mutex::new(None);

/// Note qu'on vient de verrouiller : ni son texte (annulation) ni ses extraits ne restent en mémoire.
/// Son ancien fichier n'existe plus : les fichiers disparus, impossibles à remettre, sont oubliés.
pub fn forget_sealed(id: u64) {
    let mut undo = grab(&UNDO);
    if let Some(u) = undo.as_mut() {
        u.notes.retain(|n| n.0 != id);
        u.files.retain(|f| f.path.is_file());
    }
    if undo.as_ref().is_some_and(|u| u.notes.is_empty() && u.files.is_empty()) {
        *undo = None;
    }
    drop(undo);
    if let Some(c) = grab(&CACHE).as_mut() {
        c.retain(|p, _| p.is_file());
    }
}

fn digest(b: &[u8]) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    b.hash(&mut h);
    h.finish()
}

/// Réécrit un fichier ; s'il ne peut pas l'être en entier (disque plein…), l'original est remis.
fn write_over(path: &Path, old: &[u8], new: &[u8]) -> Result<(), String> {
    fs::write(path, new).map_err(|e| {
        if fs::read(path).is_ok_and(|now| now != old) {
            let _ = fs::write(path, old);
        }
        project::io_msg("Impossible d'écrire ce fichier", &e)
    })
}

/// Un fichier : Ok(None) = pas concerné, Ok(Some((avant, après, tags))) = à réécrire.
type Planned = Option<(Vec<u8>, Vec<u8>, usize)>;
fn plan_file(path: &Path, hint: Option<bool>, ch: &Change) -> Result<Planned, String> {
    // déjà relevé et sans ce tag : pas relu
    if let Some(o) = file_occ(path, hint) {
        if !o.iter().any(|o| ch.apply(&o.name).is_some()) {
            return Ok(None);
        }
    } else if fs::metadata(path).is_ok_and(|m| m.len() > MAX_TAG_FILE) {
        return Err("trop gros (plus de 5 Mo) : pas examiné".into());
    } else {
        return Ok(None);
    }
    let old = fs::read(path).map_err(|e| project::io_msg("Impossible de lire ce fichier", &e))?;
    let Ok(all) = std::str::from_utf8(&old) else {
        return Err("pas en UTF-8 : laissé tel quel".into());
    };
    let text = no_bom(all);
    let bom = all.len() - text.len();
    match rewrite(text, is_markdown(path, text, hint), ch)? {
        Some((new, n)) => Ok(Some((old.clone(), [&old[..bom], new.as_bytes()].concat(), n))),
        None => Ok(None),
    }
}

/// Change les tags partout : notes de Notes, puis fichiers du projet `root`.
/// `dry` : compte seulement, rien n'est écrit.
pub fn replace(db: &Mutex<Store>, root: Option<&Path>, ch: &Change, dry: bool) -> Outcome {
    let mut out = Outcome::default();
    let mut undo = Undo::default();
    let real = |p: &Path| fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    // notes concernées et fichiers liés, cherchés sans tenir le verrou (disque lent)
    let ids: Vec<u64> = note_tags(db, None).iter().filter(|n| n.occ.iter().any(|o| ch.apply(&o.name).is_some())).map(|n| n.id).collect();
    let linked: Vec<PathBuf> = grab(db).data.notes.iter().filter_map(|n| n.path.as_ref().map(PathBuf::from)).collect();
    let known: HashSet<PathBuf> = if root.is_some() { linked.iter().map(|p| real(p)).collect() } else { HashSet::new() };
    // les notes d'abord, sous le verrou : l'interface ne peut pas enregistrer l'ancien texte pendant ce temps
    {
        let mut store = grab(db);
        for id in ids {
            let Some(n) = store.data.notes.iter().find(|n| n.id == id && note_ok(n)) else { continue };
            let path = n.path.as_ref().map(PathBuf::from);
            let markdown = note_md(n);
            let label = path.as_ref().map_or_else(|| n.title.clone(), |p| p.to_string_lossy().into_owned());
            if let Some(p) = path.filter(|p| p.is_file()) {
                match plan_file(&p, Some(markdown), ch) {
                    Ok(None) => {}
                    Ok(Some((old, new, k))) => {
                        if !dry {
                            if let Err(why) = write_over(&p, &old, &new) {
                                out.skipped.push(Skipped { path: label, why });
                                continue;
                            }
                            undo.files.push(UndoFile { path: p, new: digest(&new), old });
                            out.changed.extend(reload(&mut store, id));
                        }
                        out.notes += 1;
                        out.tags += k;
                    }
                    Err(why) => out.skipped.push(Skipped { path: label, why }),
                }
            } else if let Some((blocks, k)) = rewrite_blocks(&n.blocks, markdown, ch) {
                if !dry {
                    store.keep_version(id);
                    if let Some(n) = store.data.notes.iter_mut().find(|n| n.id == id) {
                        let old = std::mem::replace(&mut n.blocks, blocks.clone());
                        undo.notes.push((id, old, blocks));
                        out.changed.push(n.clone());
                    }
                }
                out.notes += 1;
                out.tags += k;
            }
        }
    }
    for p in root.map(project_files).unwrap_or_default() {
        if known.contains(&real(&p)) {
            continue;
        }
        let r = plan_file(&p, None, ch).and_then(|plan| {
            let Some((old, new, k)) = plan else { return Ok(0) };
            if !dry {
                write_over(&p, &old, &new)?;
                undo.files.push(UndoFile { path: p.clone(), new: digest(&new), old });
            }
            Ok(k)
        });
        match r {
            Ok(0) => {}
            Ok(k) => {
                out.files += 1;
                out.tags += k;
            }
            Err(why) => out.skipped.push(Skipped { path: p.to_string_lossy().into_owned(), why }),
        }
    }
    if !dry && !(undo.files.is_empty() && undo.notes.is_empty()) {
        *grab(&UNDO) = Some(undo);
    }
    out
}

/// Note relue depuis son fichier, qui vient d'être réécrit.
fn reload(store: &mut Store, id: u64) -> Option<Note> {
    store.data.notes.iter_mut().find(|n| n.id == id)?.synced = None;
    store.refresh_from_disk(id).ok()
}

/// Remet tout comme avant le dernier changement. Un fichier ou une note modifiés depuis sont laissés.
pub fn undo(db: &Mutex<Store>) -> Result<Outcome, String> {
    let u = grab(&UNDO).take().ok_or("Il n'y a plus rien à annuler.")?;
    let mut out = Outcome::default();
    const CHANGED: &str = "modifié depuis : laissé tel quel";
    let mut store = grab(db);
    for f in u.files {
        let id = store.data.notes.iter().find(|n| n.path.as_deref().is_some_and(|p| Path::new(p) == f.path)).map(|n| n.id);
        let why = match fs::read(&f.path) {
            Err(_) => Some("introuvable (déplacé, renommé ou supprimé)".to_string()),
            Ok(now) if digest(&now) != f.new => Some(CHANGED.into()),
            Ok(now) => write_over(&f.path, &now, &f.old).err(),
        };
        match (why, id) {
            (Some(why), _) => out.skipped.push(Skipped { path: f.path.to_string_lossy().into_owned(), why }),
            (None, Some(id)) => {
                out.notes += 1;
                out.changed.extend(reload(&mut store, id));
            }
            (None, None) => out.files += 1,
        }
    }
    for (id, old, new) in u.notes {
        // note supprimée ou verrouillée entre-temps : on n'y touche pas
        let Some(n) = store.data.notes.iter_mut().find(|n| n.id == id && n.sealed.is_none()) else { continue };
        if n.blocks != new {
            out.skipped.push(Skipped { path: n.title.clone(), why: CHANGED.into() });
            continue;
        }
        n.blocks = old;
        // enregistrée dans un fichier depuis : le fichier suit
        if n.path.is_some() {
            let (title, blocks) = (n.title.clone(), n.blocks.clone());
            if let Err(why) = store.update(id, title.clone(), blocks) {
                out.skipped.push(Skipped { path: title, why });
            }
        }
        out.changed.extend(store.data.notes.iter().find(|n| n.id == id).cloned());
        out.notes += 1;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    struct Example {
        md: bool,
        texte: String,
        tags: Vec<String>,
    }

    fn examples() -> Vec<Example> {
        serde_json::from_str(include_str!("../tests/tags-exemples.json")).unwrap()
    }

    fn blocks_of(t: &str, markdown: bool) -> Vec<Block> {
        if markdown { md::from_md(t) } else { txt::from_txt(t) }
    }

    /// Mêmes exemples que l'interface : lus dans le fichier brut ET dans les blocs.
    /// `NOTES_TAGS_JSON=fichier` : écrit les blocs, pour vérifier tags.js.
    #[test]
    fn exemples_communs() {
        let mut dump = Vec::new();
        for e in examples() {
            let raw: Vec<String> = occ_text(&e.texte, e.md).into_iter().map(|o| o.name).collect();
            assert_eq!(raw, e.tags, "fichier : {:?}", e.texte);
            let blocks = blocks_of(&e.texte, e.md);
            let got: Vec<String> = occ_blocks(&blocks, e.md).into_iter().map(|o| o.name).collect();
            assert_eq!(got, e.tags, "blocs : {:?}", e.texte);
            dump.push(serde_json::json!({ "md": e.md, "texte": e.texte, "tags": e.tags, "blocks": blocks }));
        }
        if let Ok(f) = std::env::var("NOTES_TAGS_JSON") {
            fs::write(f, serde_json::to_string(&dump).unwrap()).unwrap();
        }
    }

    fn ch(from: &[&str], to: Option<&str>) -> Change {
        Change::new(&from.iter().map(|s| s.to_string()).collect::<Vec<_>>(), to, true, false).unwrap()
    }
    fn rw(text: &str, markdown: bool, c: &Change) -> String {
        rewrite(text, markdown, c).unwrap().map_or_else(|| text.to_string(), |(t, _)| t)
    }

    /// Renommer puis renommer en arrière redonne exactement le même texte, pour tous les exemples.
    #[test]
    fn renommer_ne_touche_que_les_tags() {
        for e in examples() {
            for name in &e.tags {
                let there = ch(&[name], Some("zz-provisoire"));
                // majuscules différentes du même tag : le retour ne peut pas les retrouver
                if e.tags.iter().any(|t| t != name && is_or_under(&key(t), &key(name)) && !t.starts_with(name.as_str())) {
                    continue;
                }
                let new = rw(&e.texte, e.md, &there);
                assert_ne!(new, e.texte);
                if e.tags.iter().filter(|t| key(t) == key(name)).count() == 1 && valid_name(name, false) {
                    // (un doublon de l'en-tête est retiré par la fusion)
                    let back = rw(&new, e.md, &ch(&["zz-provisoire"], Some(name)));
                    assert_eq!(back.replace("\\_", "_"), e.texte.replace("\\_", "_"), "{name}");
                }
                // les blocs donnent la même chose que le fichier
                let (b, _) = rewrite_blocks(&blocks_of(&e.texte, e.md), e.md, &there).unwrap();
                let names = |v: Vec<Occ>| v.into_iter().map(|o| o.name).collect::<Vec<_>>();
                assert_eq!(names(occ_blocks(&b, e.md)), names(occ_text(&new, e.md)));
            }
        }
    }

    #[test]
    fn renommer_fusionner_supprimer() {
        let t = "---\ntags: [courses, \"Maison/Cuisine\", travail] # ici\nautre: courses\n---\n# courses\n#Courses et #courses/pain, pas #coursesbio.\r\n`#courses` [#courses](https://x.fr/#courses)\n**#courses**";
        let r = rw(t, true, &ch(&["courses"], Some("achats")));
        assert_eq!(r, "---\ntags: [achats, \"Maison/Cuisine\", travail] # ici\nautre: courses\n---\n# courses\n#achats et #achats/pain, pas #coursesbio.\r\n`#courses` [#courses](https://x.fr/#courses)\n**#achats**");
        // fusion : pas de doublon dans l'en-tête
        let r = rw(t, true, &ch(&["travail", "maison/cuisine"], Some("courses")));
        assert!(r.starts_with("---\ntags: [courses] # ici\n"), "{r}");
        // vers son propre sous-tag
        assert_eq!(rw("#a #a/b\n", true, &ch(&["a"], Some("a/c"))), "#a/c #a/c/b\n");
        assert_eq!(rw("---\ntags: [a, a/b, x]\n---\n", true, &ch(&["a"], Some("a/c"))), "---\ntags: [a/c, a/c/b, x]\n---\n");
        // majuscules seulement
        assert_eq!(rw("#projet #Projet\n", true, &ch(&["projet"], Some("Projet"))), "#Projet #Projet\n");
        // suppression : avec le mot, ou seulement le « # »
        let del = ch(&["courses"], None);
        assert_eq!(rw("Lait #courses demain\r\nPain #courses\r\n#courses/bio œufs\r\n- #courses\r\n(#courses)\r\n", true, &del), "Lait demain\r\nPain\r\nœufs\r\n- \r\n()\r\n");
        let keep = Change::new(&["courses".into()], None, false, true).unwrap();
        assert_eq!(rw("Faire les #courses et #courses/bio\n", true, &keep), "Faire les courses et #courses/bio\n");
        assert_eq!(rw("---\ntags:\n  - courses\n  - \"#courses/bio\"\n  - b\n---\nx\n", true, &del), "---\ntags:\n  - b\n---\nx\n");
        assert_eq!(rw("---\ntags: b, courses\n---\n", true, &del), "---\ntags: b\n---\n");
        assert_eq!(rw("---\ntags: [\n  courses,\n  b\n]\n---\n", true, &del), "---\ntags: [\n  \n  b\n]\n---\n");
        // souligné dans un .txt : le « __ » de fin n'est pas dans le nom
        assert_eq!(rw("__#a__ [COULEUR:#ff0000]#a[/COULEUR]\r\n", false, &ch(&["a"], Some("b_"))), "__#b\\___ [COULEUR:#ff0000]#b\\_[/COULEUR]\r\n");
        // noms refusés
        for bad in ["", "#", "a b", "12", "a//b", "/a", "a/", "ff00aa", "a.b"] {
            assert!(Change::new(&["x".into()], Some(bad), true, false).is_err(), "{bad}");
        }
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-tags-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn partout_puis_annuler() {
        let d = tmp("partout");
        let root = d.join("projet");
        fs::create_dir_all(root.join("Sous dossier")).unwrap();
        fs::create_dir_all(root.join("node_modules")).unwrap();
        fs::write(root.join("été #1.md"), "\u{feff}Un #tag\nDeux  \n").unwrap();
        fs::write(root.join("Sous dossier/b.txt"), "[CENTRE] #tag/x\r\n").unwrap();
        fs::write(root.join("ansi.md"), b"caf\xe9 #tag\n").unwrap();
        fs::write(root.join("node_modules/c.md"), "#tag\n").unwrap();
        fs::write(root.join("code.py"), "# #tag\n").unwrap();
        fs::write(root.join("liee.md"), "* puce #tag\n\n\n1) un\n").unwrap();
        let mut store = Store::load(d.join("appli"));
        let free = store.create(None).id;
        store.update(free, "Libre".into(), txt::from_txt("Un **#Tag** libre\r\n")).unwrap();
        let linked = store.open_file(&root.join("liee.md")).unwrap().id;
        let sealed = store.create(None).id;
        store.update(sealed, "Secret".into(), txt::from_txt("#tag secret\r\n")).unwrap();
        let k = crate::chiffre::new_key("mot de passe", crate::chiffre::COST_TEST).unwrap();
        store.seal(sealed, &k).unwrap();
        let db = Mutex::new(store);

        let s = scan(&note_tags(&db, None), Some(&root));
        assert_eq!(s.notes.len(), 2, "{s:?}");
        assert!(s.notes.iter().all(|n| n.id != Some(sealed)));
        assert_eq!(s.files.as_ref().unwrap().len(), 4);
        let h = hits(&note_tags(&db, Some(&[free])), &[root.join("Sous dossier/b.txt").to_string_lossy().into()], &["tag".into()]);
        assert_eq!(h.iter().map(|h| (h.tag.as_str(), h.text.as_str())).collect::<Vec<_>>(), [("Tag", "Un #Tag libre"), ("tag/x", "[CENTRE] #tag/x")]);

        let c = ch(&["tag"], Some("neuf"));
        let dry = replace(&db, Some(&root), &c, true);
        assert_eq!((dry.notes, dry.files, dry.tags, dry.skipped.len()), (2, 2, 4, 1));
        assert_eq!(fs::read_to_string(root.join("liee.md")).unwrap(), "* puce #tag\n\n\n1) un\n");
        let done = replace(&db, Some(&root), &c, false);
        assert_eq!((done.notes, done.files, done.tags, done.changed.len()), (2, 2, 4, 2));
        assert_eq!(fs::read_to_string(root.join("été #1.md")).unwrap(), "\u{feff}Un #neuf\nDeux  \n");
        assert_eq!(fs::read_to_string(root.join("Sous dossier/b.txt")).unwrap(), "[CENTRE] #neuf/x\r\n");
        assert_eq!(fs::read(root.join("ansi.md")).unwrap(), b"caf\xe9 #tag\n");
        assert_eq!(fs::read_to_string(root.join("node_modules/c.md")).unwrap(), "#tag\n");
        assert_eq!(fs::read_to_string(root.join("liee.md")).unwrap(), "* puce #neuf\n\n\n1) un\n");
        let text = |id: u64| txt::plain_text(&grab(&db).data.notes.iter().find(|n| n.id == id).unwrap().blocks);
        assert!(text(free).contains("#neuf") && text(linked).contains("#neuf"));
        // aucun conflit : la note liée connaît la nouvelle version de son fichier
        assert!(grab(&db).reload_if_changed(linked).unwrap().is_none());

        // un fichier modifié entre-temps n'est pas écrasé
        fs::write(root.join("Sous dossier/b.txt"), "autre chose\r\n").unwrap();
        let back = undo(&db).unwrap();
        assert_eq!((back.notes, back.files, back.skipped.len()), (2, 1, 1), "{back:?}");
        assert_eq!(fs::read(root.join("été #1.md")).unwrap(), "\u{feff}Un #tag\nDeux  \n".as_bytes());
        assert_eq!(fs::read_to_string(root.join("liee.md")).unwrap(), "* puce #tag\n\n\n1) un\n");
        assert_eq!(fs::read_to_string(root.join("Sous dossier/b.txt")).unwrap(), "autre chose\r\n");
        assert!(text(free).contains("#Tag") && text(linked).contains("#tag"));
        assert!(undo(&db).is_err());

        // note verrouillée après un changement : l'annulation n'en garde rien, le reste s'annule encore
        replace(&db, Some(&root), &c, false);
        for id in [free, linked] {
            grab(&db).seal(id, &k).unwrap();
            forget_sealed(id);
        }
        {
            let u = grab(&UNDO);
            let u = u.as_ref().unwrap();
            assert!(u.notes.is_empty() && u.files.len() == 1, "seulement l'autre fichier du projet");
            assert!(!grab(&CACHE).as_ref().unwrap().keys().any(|p| p.ends_with("liee.md")));
        }
        let back = undo(&db).unwrap();
        assert_eq!((back.notes, back.files), (0, 1), "{back:?}");
        assert!(grab(&db).data.notes.iter().all(|n| n.sealed.is_none() || n.blocks.is_empty()));
        let _ = fs::remove_dir_all(&d);
    }

    /// Textes au hasard : renommer puis revenir redonne le même fichier ; supprimer ne touche rien d'autre.
    #[test]
    fn textes_au_hasard() {
        const PIECES: [&str; 40] = [
            "#tag", "#tag", "#TAG", "#tag/x", "#autre", " ", " ", " ", "é", "mot", "**", "*", "_", "`", "\\", "$", "\\$", "%%", "[", "]", "(", ")", "| ", " |", "\n", "\n", "\r\n", "- ", "> ", "# ",
            "[[Note]]", "https://a.fr/#tag", "```\n", "🙂", ",", ".", "$x$", "☐ ", "[COULEUR:#ff0000]", "[/COULEUR]",
        ];
        let mut seed = 0xD1B5_4A32_D192_ED03_u64;
        let mut next = move |n: usize| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % n as u64) as usize
        };
        let (mut done, mut refused) = (0, 0);
        for _ in 0..6000 {
            let head = if next(4) == 0 { ["---\ntags: [tag, autre]\n---\n", "---\r\ntags:\r\n  - tag\r\n  - \"été\"\r\n---\r\n", "---\ntag: tag, autre # tag\n---\n"][next(3)] } else { "" };
            let text = head.to_string() + &(0..1 + next(14)).map(|_| PIECES[next(PIECES.len())]).collect::<String>();
            let markdown = next(2) == 0;
            match rewrite(&text, markdown, &ch(&["tag"], Some("zz-neuf"))) {
                Err(_) => refused += 1,
                Ok(None) => {}
                Ok(Some((new, n))) => {
                    done += 1;
                    // le nom seul a changé, autant de fois que compté
                    assert_eq!(new.matches("zz-neuf").count(), n, "{text:?} -> {new:?}");
                    let low = |t: &str| t.to_lowercase().replace('\\', ""); // « \\- » dans un sous-tag s'écrit « - »
                    assert_eq!(low(&new.replace("zz-neuf", "tag")), low(&text), "{new:?}");
                    let (back, _) = rewrite(&new, markdown, &ch(&["zz-neuf"], Some("tag"))).unwrap().unwrap();
                    assert_eq!(low(&back), low(&text));
                }
            }
            if let Ok(Some((new, _))) = rewrite(&text, markdown, &Change::new(&["tag".into()], None, true, false).unwrap()) {
                assert!(occ_text(&new, markdown).iter().all(|o| !is_or_under(&key(&o.name), "tag")), "{text:?} -> {new:?}");
                let words = |t: &str| t.matches(['[', '`', '$', '%']).count();
                assert_eq!(words(new.trim_start_matches("---")), words(text.trim_start_matches("---")), "{text:?} -> {new:?}");
            }
        }
        assert!(done > 2000 && refused < done / 10, "{done} changés, {refused} refusés");
    }

    /// Des fichiers lents à lire (lecteur réseau) ne figent pas l'appli : le verrou n'est tenu que
    /// pour les notes à réécrire.
    #[test]
    fn renommer_ne_bloque_pas_les_notes() {
        let d = tmp("verrou");
        fs::write(d.join("a.md"), "sans tag\n").unwrap();
        let mut store = Store::load(d.join("appli"));
        store.open_file(&d.join("a.md")).unwrap();
        let db = Mutex::new(store);
        std::thread::scope(|s| {
            // la lecture d'un fichier attend ce verrou : elle dure tant qu'il est pris
            let slow = grab(&CACHE);
            s.spawn(|| replace(&db, None, &ch(&["tag"], Some("neuf")), false));
            std::thread::sleep(std::time::Duration::from_millis(300));
            assert!(db.try_lock().is_ok());
            drop(slow);
        });
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn rapide_sur_beaucoup_de_fichiers() {
        let d = tmp("rapide");
        for i in 0..1000 {
            fs::write(d.join(format!("n{i}.md")), format!("# Note {i}\n\n{}\nFin #t{} #commun/a\n", "Du texte ordinaire, *en italique*.\n".repeat(40), i % 50)).unwrap();
        }
        let first = scan(&[], Some(&d)).files.unwrap();
        assert_eq!(first.len(), 1000);
        let t = std::time::Instant::now();
        assert_eq!(scan(&[], Some(&d)).files.unwrap(), first);
        assert!(t.elapsed().as_secs() < 5);
        // une ligne énorme pleine de « # » ne bloque pas
        let t = std::time::Instant::now();
        scan_text(&" #a".repeat(200_000), true);
        assert!(t.elapsed().as_secs() < 20, "{:?}", t.elapsed());
        let _ = fs::remove_dir_all(&d);
    }
}
