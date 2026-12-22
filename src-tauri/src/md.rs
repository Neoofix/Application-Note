//! Notes au format Markdown (.md, ou .txt écrit en Markdown).
//!
//! Moins de choix qu'avec le format de Notes : gras, italique, liens, listes, tableaux,
//! titres (`#`, d'après la taille du texte), code (`` `x` `` et blocs ```), citations.
//! Pas de couleurs, de polices, de tailles libres, de soulignement ni d'alignement.
//!
//! Les blocs propres au Markdown gardent leur rôle dans `Block.src` :
//! `md:code` / `md:code:python` (ligne d'un bloc de code), `md:quote` (citation),
//! `md:hr` (ligne de séparation).

use crate::txt::{self, Align, Block, Kind, Run};

/// Taille (px) des titres `#`, `##`, `###`, `####`.
pub const HEADINGS: [u32; 4] = [32, 26, 22, 18];
/// Police utilisée pour le `code` dans le texte.
pub const CODE_FONT: &str = "Consolas";

pub(crate) fn is_code_font(f: Option<&str>) -> bool {
    f.is_some_and(|f| {
        let f = f.to_ascii_lowercase();
        ["consolas", "courier new", "courier", "monospace", "cascadia code", "cascadia mono", "menlo", "monaco"].contains(&f.as_str())
    })
}

/// Niveau de titre (1 à 4) d'après la taille du texte.
fn heading_level(size: u32) -> Option<usize> {
    match size {
        s if s >= 29 => Some(1),
        s if s >= 24 => Some(2),
        s if s >= 20 => Some(3),
        _ => None,
    }
}

fn block_heading(b: &Block) -> Option<usize> {
    if b.kind != Kind::P || b.src.is_some() {
        return None;
    }
    let runs: Vec<&Run> = b.runs.iter().filter(|r| !r.text.trim().is_empty()).collect();
    if runs.is_empty() {
        return None;
    }
    let lvl = heading_level(runs[0].size?)?;
    runs.iter().all(|r| r.size.and_then(heading_level) == Some(lvl)).then_some(lvl)
}

fn clean_run(r: &mut Run, heading: Option<usize>) {
    r.u = false;
    r.color = None;
    r.font = is_code_font(r.font.as_deref()).then(|| CODE_FONT.to_string());
    r.size = heading.map(|l| HEADINGS[l - 1]);
    if heading.is_some() {
        r.b = true;
    }
}

fn merge(runs: &mut Vec<Run>) {
    let mut out: Vec<Run> = Vec::with_capacity(runs.len());
    for r in runs.drain(..) {
        match out.last_mut() {
            Some(l) if l.same_style(&r) => l.text.push_str(&r.text),
            _ => out.push(r),
        }
    }
    *runs = out;
}

/// Retire ce que le Markdown ne sait pas écrire (couleurs, polices, alignement…).
pub fn clean(blocks: &mut [Block]) {
    for b in blocks.iter_mut() {
        b.align = Align::Left;
        if b.src.as_deref().is_some_and(|s| !s.starts_with("md:")) {
            b.src = None;
        }
        b.lock = matches!(b.src.as_deref(), Some("md:hr" | "md:front"));
        let code = is_raw_src(b.src.as_deref());
        let h = block_heading(b);
        for r in &mut b.runs {
            clean_run(r, h);
            if code {
                *r = Run { text: std::mem::take(&mut r.text), ..Default::default() };
            }
        }
        merge(&mut b.runs);
        for row in &mut b.rows {
            for cell in row.iter_mut() {
                for r in cell.iter_mut() {
                    clean_run(r, None);
                }
                merge(cell);
            }
        }
    }
}

/* ------------------- Obsidian : passages gardés tels quels ------------------- */

/// Blocs écrits tels quels (texte brut d'une ligne) : bloc de code, en-tête YAML
/// d'Obsidian (`md:front`), formule `$$` sur plusieurs lignes (`md:math`),
/// commentaire `%%` sur plusieurs lignes (`md:comment`).
pub(crate) fn is_raw_src(src: Option<&str>) -> bool {
    src.is_some_and(|s| s.starts_with("md:code") || matches!(s, "md:front" | "md:math" | "md:comment"))
}

/// Longueur d'un passage à garder tel quel au début de `s` : formule `$…$` / `$$…$$`,
/// commentaire `%%…%%` d'Obsidian, adresse web `https://…` (sans la ponctuation finale).
/// Rien n'y est interprété (`\`, `*`, `_`…), à la lecture comme à l'écriture.
pub(crate) fn verbatim_len(s: &str) -> Option<usize> {
    if let Some(rest) = s.strip_prefix("$$") {
        return rest.find("$$").filter(|&p| p > 0).map(|p| p + 4);
    }
    if let Some(rest) = s.strip_prefix('$') {
        // « $x$ » : pas d'espace juste après « $ » ni juste avant le « $ » de fin,
        // et pas de chiffre juste après (« 5 $ et 6 $ » n'est pas une formule)
        if rest.chars().next().is_none_or(char::is_whitespace) {
            return None;
        }
        let mut prev = '$';
        for (i, c) in rest.char_indices() {
            if c == '$' && i > 0 && prev != '\\' && !prev.is_whitespace() && !rest[i + 1..].starts_with(|n: char| n.is_ascii_digit()) {
                return Some(i + 2);
            }
            prev = c;
        }
        return None;
    }
    if let Some(rest) = s.strip_prefix("%%") {
        return rest.find("%%").map(|p| p + 4);
    }
    let scheme = if s.starts_with("https://") { 8 } else if s.starts_with("http://") { 7 } else { return None };
    let end = s.find(|c: char| c.is_whitespace() || matches!(c, '<' | '>' | '[' | ']' | '|' | '\\' | '`' | '"')).unwrap_or(s.len());
    let mut url = &s[..end];
    // ponctuation finale (fin de phrase, marqueurs de gras…) et « ) » sans « ( »
    loop {
        let trimmed = url.trim_end_matches(['?', '!', '.', ',', ':', ';', '*', '_', '~', '\'']);
        let trimmed = if trimmed.ends_with(')') && trimmed.matches('(').count() < trimmed.matches(')').count() { &trimmed[..trimmed.len() - 1] } else { trimmed };
        if trimmed.len() == url.len() {
            break;
        }
        url = trimmed;
    }
    (url.len() > scheme).then_some(url.len())
}

/// `\$` et `\%` lus par `parse_inline_with`, en attendant de savoir si leur « \ » reste visible.
const ESC_DOLLAR: char = '\u{FDD0}';
const ESC_PERCENT: char = '\u{FDD1}';

/// Délimiteurs (`$`, `$$`, `%%`) des passages qui seraient une formule ou un commentaire si un
/// `\$` / `\%` de `seq` (`ESC_…`) n'y était pas : `true` pour chaque octet du texte sans « \ ».
///
/// « \$5 et 10\$ » : sans ses « \ », Obsidian y lirait une formule. Le texte affiché les garde
/// donc (comme `rdFind` de rendus.js, `\$` = un simple dollar) et ils sont réécrits tels quels.
/// Un « \$ » qui ne protège rien (« 5\$ ») devient un simple « $ ». Devant un délimiteur, un vrai
/// « \ » est montré comme il est écrit, en double (« \\$x$ » : un « \ » puis une formule).
fn guarded(seq: &str) -> Option<Vec<bool>> {
    if !seq.contains([ESC_DOLLAR, ESC_PERCENT]) && !["\\$", "\\%"].iter().any(|t| seq.contains(t)) {
        return None;
    }
    let mut plain = String::with_capacity(seq.len());
    let mut escaped = Vec::with_capacity(seq.len());
    for c in seq.chars() {
        plain.push(match c {
            ESC_DOLLAR => '$',
            ESC_PERCENT => '%',
            c => c,
        });
        escaped.resize(plain.len(), matches!(c, ESC_DOLLAR | ESC_PERCENT));
    }
    let mut out = vec![false; plain.len()];
    let mut i = 0;
    while let Some(p) = plain[i..].find(['$', '%', 'h']) {
        i += p;
        let mut step = 1;
        if let Some(n) = verbatim_len(&plain[i..]) {
            let d = if plain[i..].starts_with('h') { 0 } else if plain[i..].starts_with("$$") || plain[i..].starts_with("%%") { 2 } else { 1 };
            let marks: Vec<usize> = (i..i + d).chain(i + n - d..i + n).collect();
            let protected = marks.iter().any(|&m| escaped[m]);
            if protected || (d > 0 && plain[..i].ends_with('\\')) {
                marks.iter().for_each(|&m| out[m] = true);
            }
            if !protected {
                step = n; // vraie formule, vrai commentaire ou adresse
            }
        }
        i += step;
    }
    Some(out)
}

/// Remet les `\$` / `\%` d'un morceau lu : avec leur « \ » s'il protège quelque chose, sinon sans.
fn show_escapes(text: &mut String) {
    let Some(keep) = guarded(text) else { return };
    let mut out = String::with_capacity(text.len() + 4);
    let mut i = 0;
    for c in text.chars() {
        let plain = match c {
            ESC_DOLLAR => '$',
            ESC_PERCENT => '%',
            c => c,
        };
        if keep[i] {
            out.extend(std::iter::repeat_n('\\', out.len() - out.trim_end_matches('\\').len()));
            if plain != c {
                out.push('\\');
            }
        }
        out.push(plain);
        i += plain.len_utf8();
    }
    *text = out;
}

/// `verbatim_len`, sauf si le passage ne peut pas être écrit tel quel : dans un tableau, « | »
/// sépare les cellules ; dans un lien, « ] » le ferme.
fn raw_len(s: &str, in_cell: bool, in_link: bool) -> Option<usize> {
    verbatim_len(s).filter(|&n| !(in_cell && s[..n].contains('|')) && !(in_link && s[..n].contains(['[', ']'])))
}

/// Texte d'un morceau -> places des `$`, `%` et des « \ » devant eux à écrire sans rien ajouter (voir `guarded`).
fn written_as_is(text: &str, in_cell: bool, in_link: bool) -> Vec<bool> {
    let mut out = vec![false; text.len()];
    if !text.contains("\\$") && !text.contains("\\%") {
        return out;
    }
    let mut seq = String::with_capacity(text.len());
    // pour chaque octet de `seq` sans ses « \ » : sa place dans `text`, avec les « \ » devant lui
    let mut at = Vec::with_capacity(text.len());
    let mut i = 0;
    while i < text.len() {
        let rest = &text[i..];
        let slashes = rest.len() - rest.trim_start_matches('\\').len();
        let mark = rest[slashes..].chars().next().filter(|c| slashes > 0 && matches!(c, '$' | '%'));
        if let Some(c) = mark {
            for k in 0..slashes / 2 {
                seq.push('\\');
                at.push(i + k..i + k);
            }
            if slashes % 2 == 1 {
                seq.push(if c == '$' { ESC_DOLLAR } else { ESC_PERCENT });
                at.push(i..i + slashes + 1);
                i += slashes + 1;
            } else {
                // un vrai « $ » (ou une formule entière) après des « \ » en double
                let n = raw_len(&rest[slashes..], in_cell, in_link).unwrap_or(1);
                seq.push_str(&rest[slashes..slashes + n]);
                at.push(i..i + slashes + 1);
                at.extend((i + slashes + 1..i + slashes + n).map(|k| k..k + 1));
                i += slashes + n;
            }
            continue;
        }
        let n = raw_len(rest, in_cell, in_link).unwrap_or_else(|| rest.chars().next().map_or(1, char::len_utf8));
        seq.push_str(&rest[..n]);
        at.extend((i..i + n).map(|k| k..k + 1));
        i += n;
    }
    for (k, on) in guarded(&seq).unwrap_or_default().into_iter().enumerate() {
        if on {
            out[at[k].clone()].fill(true);
        }
    }
    out
}

/// Ligne qui ouvre un bloc selon les lignes suivantes (code, formule, commentaire) :
/// le texte écrit ne doit jamais commencer ainsi.
fn opens_block(line: &str) -> bool {
    let t = line.trim_start();
    t.starts_with("```") || t.starts_with("$$") || t.starts_with("%%")
}

/// Retire les « \\ » inutiles d'une ligne écrite (« 2 \\* 3 » -> « 2 * 3 ») : une note
/// d'Obsidian relue puis enregistrée reste ainsi identique. Un « \\ » n'est retiré que
/// si la ligne est relue exactement pareil sans lui, même sans n'importe quel autre
/// (« \\*vrai\\* » garde ses deux « \\ », qui vont ensemble).
fn minimize(line: String) -> String {
    let escapes: Vec<usize> = line.as_bytes().windows(2).enumerate().filter(|(_, w)| w[0] == b'\\' && w[1].is_ascii_punctuation()).map(|(i, _)| i).collect();
    // « \\\\ » : un seul échappement, pas deux
    let escapes: Vec<usize> = escapes.iter().copied().filter(|&p| p == 0 || !escapes.contains(&(p - 1)) || line.as_bytes()[p - 1] != b'\\').collect();
    if escapes.is_empty() || escapes.len() > 64 {
        return line;
    }
    let reference = from_md(&line);
    let without = |set: &[usize]| -> String {
        let mut out = String::with_capacity(line.len());
        for (i, c) in line.char_indices() {
            if !set.contains(&i) {
                out.push(c);
            }
        }
        out
    };
    let same = |cand: &str| !opens_block(cand) && from_md(cand) == reference;
    let alone: Vec<usize> = escapes.into_iter().filter(|&p| same(&without(&[p]))).collect();
    let free: Vec<usize> = if alone.len() > 12 {
        alone.clone()
    } else {
        alone.iter().copied().filter(|&p| alone.iter().all(|&q| q == p || same(&without(&[p, q])))).collect()
    };
    let all = without(&free);
    if same(&all) {
        return all;
    }
    // cas rares : on retire un par un ceux qui peuvent l'être
    let mut kept: Vec<usize> = Vec::new();
    for p in free {
        kept.push(p);
        if !same(&without(&kept)) {
            kept.pop();
        }
    }
    without(&kept)
}

/// Retrait d'un élément de liste (tabulations, espaces) <-> code de `Block.src`
/// (`md:li:tt`, `md:li:ssss:3` avec le numéro écrit quand il ne suit pas).
fn indent_code(indent: &str) -> String {
    indent.chars().map(|c| if c == '\t' { 't' } else { 's' }).collect()
}

fn list_src(src: Option<&str>) -> (String, Option<u32>) {
    let Some(rest) = src.and_then(|s| s.strip_prefix("md:li:")) else { return (String::new(), None) };
    let (code, num) = rest.split_once(':').unwrap_or((rest, ""));
    let indent = code.chars().filter_map(|c| match c {
        't' => Some('\t'),
        's' => Some(' '),
        _ => None,
    });
    (indent.collect(), num.parse().ok())
}

/// Numéros des listes numérotées, par niveau de retrait.
#[derive(Default, Clone)]
struct Numbers(Vec<(usize, u32)>);

impl Numbers {
    /// Numéro du prochain élément (`stored` : numéro d'origine, gardé s'il saute plus loin).
    fn next(&mut self, kind: Kind, indent: usize, stored: Option<u32>) -> u32 {
        self.0.retain(|&(d, _)| d <= indent);
        let cur = match self.0.last() {
            Some(&(d, n)) if d == indent => n,
            _ => {
                self.0.push((indent, 0));
                0
            }
        };
        let n = match kind {
            Kind::Ol => match stored {
                Some(k) if k > cur => k,
                _ => cur + 1,
            },
            _ => 0,
        };
        self.0.last_mut().expect("niveau").1 = n;
        n
    }
}

/// Tableau gardé tel qu'il a été écrit (colonnes alignées, `:---:`) : `md:table:` + lignes.
/// Recopié tel quel s'il n'a pas changé ; sinon, ses alignements sont repris.
fn table_lines(b: &Block, sep: Option<&str>) -> Vec<String> {
    let mut lines = Vec::new();
    for (ri, row) in b.rows.iter().enumerate() {
        lines.push(format!("| {} |", row.iter().map(|c| cell_text(c)).collect::<Vec<_>>().join(" | ")));
        if ri == 0 {
            match sep {
                Some(s) => lines.push(s.to_string()),
                None => lines.push(format!("|{}", " --- |".repeat(row.len()))),
            }
        }
    }
    lines
}

fn write_table(b: &Block, lines: &mut Vec<String>) {
    if let Some(raw) = b.src.as_deref().and_then(|s| s.strip_prefix("md:table:")) {
        let raw_lines: Vec<&str> = raw.split('\n').collect();
        let before = from_md(raw);
        if let [t] = before.as_slice() {
            if t.kind == Kind::Table && t.header == b.header && table_lines(t, None) == table_lines(b, None) {
                lines.extend(raw_lines.iter().map(|l| l.to_string()));
                return;
            }
        }
        // tableau modifié : les alignements (`:---:`) restent s'il a autant de colonnes
        let cols = b.rows.first().map_or(0, Vec::len);
        if let Some(sep) = raw_lines.get(1).filter(|l| txt::split_table_row(l).is_some_and(|c| c.len() == cols && txt::is_separator(&c))) {
            lines.extend(table_lines(b, Some(sep)));
            return;
        }
    }
    lines.extend(table_lines(b, None));
}

/* ------------------------------ écriture ------------------------------ */

/// Échappe ce qui serait lu comme de la mise en forme.
/// `in_link` : texte d'un lien `[…](…)`, où tous les crochets sont échappés.
/// Formules, commentaires `%%` et adresses web sont écrits tels quels (`verbatim_len`).
/// `strict` : voir `write_runs`.
fn escape(out: &mut String, text: &str, in_cell: bool, in_link: bool, strict: bool) {
    let as_is = written_as_is(text, in_cell, in_link);
    let mut i = 0;
    let mut prev: Option<char> = None;
    while i < text.len() {
        let rest = &text[i..];
        let c = rest.chars().next().expect("caractère");
        if let Some(n) = raw_len(rest, in_cell, in_link) {
            out.push_str(&rest[..n]);
            prev = rest[..n].chars().next_back();
            i += n;
            continue;
        }
        // « \$ » qui empêche une formule, ou le « $ » de l'autre bout : tels quels
        if as_is[i] && !(strict && c != '\\') {
            let slashes = rest.len() - rest.trim_start_matches('\\').len();
            let n = slashes + if slashes % 2 == 1 || slashes == 0 { 1 } else { 0 };
            out.push_str(&rest[..n]);
            prev = rest[..n].chars().next_back();
            i += n;
            continue;
        }
        let next = rest[c.len_utf8()..].chars().next();
        // image au milieu du texte « ![…](images/x.png) » : recopiée telle quelle
        if c == '!' && next == Some('[') && !in_link {
            let chars: Vec<char> = rest.chars().collect();
            if let Some(n) = raw_image(&chars, in_cell) {
                let bytes: usize = chars[..n].iter().map(|c| c.len_utf8()).sum();
                out.push_str(&rest[..bytes]);
                prev = chars.get(n - 1).copied();
                i += bytes;
                continue;
            }
        }
        match c {
            '*' | '`' | '\\' | '$' => {
                out.push('\\');
                out.push(c);
            }
            '%' if next == Some('%') => out.push_str("\\%"),
            '_' if !(prev.is_some_and(char::is_alphanumeric) && next.is_some_and(char::is_alphanumeric)) => out.push_str("\\_"),
            // « [ » en fin de morceau : le morceau suivant peut commencer par « [ » ou « ( »
            '[' if in_link || next.is_none() || next == Some('[') || rest[1..].contains(']') => out.push_str("\\["),
            ']' if in_link => out.push_str("\\]"),
            '<' if next.is_some_and(|n| n.is_ascii_alphabetic() || n == '/') => out.push_str("\\<"),
            '|' if in_cell => out.push_str("\\|"),
            _ => out.push(c),
        }
        prev = Some(c);
        i += c.len_utf8();
    }
}

/// `![texte](chemin local)` au début de `chars` qui serait relu tel quel : sa longueur.
fn raw_image(chars: &[char], in_cell: bool) -> Option<usize> {
    let rest: String = chars[1..].iter().collect();
    let (len, _, url) = parse_link(&rest)?;
    let n = rest[..len].chars().count() + 1;
    let piece = &chars[..n];
    let safe = txt::normalize_link(&url).is_none()
        && piece.iter().filter(|&&c| c == '[').count() == 1
        && piece.iter().filter(|&&c| c == ']').count() == 1
        && !piece.iter().any(|&c| matches!(c, '*' | '`' | '\\' | '<' | '_') || (in_cell && c == '|'));
    safe.then_some(n)
}

/// Marqueurs de mise en forme collés au texte (CommonMark refuse `** gras**`).
fn wrap(out: &mut String, text: &str, open: &str, close: &str) {
    let start = text.len() - text.trim_start().len();
    let end = text.trim_end().len();
    if start >= end {
        out.push_str(text);
        return;
    }
    out.push_str(&text[..start]);
    out.push_str(open);
    out.push_str(&text[start..end]);
    out.push_str(close);
    out.push_str(&text[end..]);
}

/// Texte d'un morceau sans les marqueurs de gras / italique (code, lien, texte échappé).
fn write_body(r: &Run, in_cell: bool, strict: bool) -> String {
    let mut body = String::new();
    if is_code_font(r.font.as_deref()) {
        // assez d'accents graves pour que ceux du code ne ferment pas le bloc
        let mut longest = 0;
        let mut cur = 0;
        for c in r.text.chars() {
            cur = if c == '`' { cur + 1 } else { 0 };
            longest = longest.max(cur);
        }
        let ticks = "`".repeat(longest + 1);
        let (open, close) = if longest > 0 { (format!("{ticks} "), format!(" {ticks}")) } else { (ticks.clone(), ticks) };
        let code = r.text.replace('\n', " ");
        // dans un tableau, « | » est échappé même dans du code (comme sur GitHub)
        let code = if in_cell { code.replace('|', "\\|") } else { code };
        wrap(&mut body, &code, &open, &close);
    } else if let Some(t) = txt::wiki_target(r.link.as_deref()) {
        body = txt::wiki_text(t, &r.text);
        if in_cell {
            // « | » sépare les cellules : écriture d'Obsidian
            body = body.replace('|', "\\|");
        }
    } else {
        escape(&mut body, &r.text, in_cell, r.link.is_some(), strict);
    }
    match r.link.as_deref().filter(|l| !l.starts_with("wiki:")) {
        // adresse affichée telle quelle : « <https://…> »
        Some(l) if !in_cell && r.text == l && !l.contains(['<', '>', ' ']) && txt::normalize_link(l).as_deref() == Some(l) => format!("<{l}>"),
        Some(l) => {
            let l = l.replace(' ', "%20").replace(')', "%29");
            let mut out = String::new();
            wrap(&mut out, &body, "[", &format!("]({l})"));
            out
        }
        None => body,
    }
}

fn write_runs(runs: &[Run], in_cell: bool, heading: bool) -> String {
    let out = write_runs_with(runs, in_cell, heading, false);
    // un « $ » écrit sans « \ » (« \$5 et 10$ ») pourrait former une formule avec le morceau suivant
    if runs.len() > 1 && runs.iter().any(|r| r.text.contains("\\$") || r.text.contains("\\%")) {
        let text = |runs: &[Run]| runs.iter().map(|r| r.text.as_str()).collect::<String>();
        let read = if in_cell { parse_inline(&out.replace("\\|", "|")) } else { parse_inline(&out) };
        if text(&read) != text(runs) {
            return write_runs_with(runs, in_cell, heading, true);
        }
    }
    out
}

fn write_runs_with(runs: &[Run], in_cell: bool, heading: bool, strict: bool) -> String {
    // morceaux voisins avec le même gras / italique : un seul couple de marqueurs
    // (« *voir `x` ici* » et non « *voir **`x`** ici* », lu comme du gras)
    let mut groups: Vec<(bool, bool, String)> = Vec::new();
    for r in runs.iter().filter(|r| !r.text.is_empty()) {
        let key = (r.b && !heading, r.i);
        let body = write_body(r, in_cell, strict);
        match groups.last_mut() {
            Some((b, i, text)) if (*b, *i) == key => text.push_str(&body),
            _ => groups.push((key.0, key.1, body)),
        }
    }
    let marks = |b: bool, i: bool| match (b, i) {
        (true, true) => "***",
        (true, false) => "**",
        (false, true) => "*",
        _ => "",
    };
    let marked: Vec<bool> = groups.iter().map(|(b, i, t)| !marks(*b, *i).is_empty() && !t.trim().is_empty()).collect();
    let ws = |c: Option<char>| c.is_none_or(char::is_whitespace);
    // deux groupes avec marqueurs collés (« *a***b** ») : l'un des deux prend « _ »
    let glued = |k: usize| k > 0 && marked[k - 1] && marked[k] && !ws(groups[k - 1].2.chars().last()) && !ws(groups[k].2.chars().next());
    let underscore_ok = |k: usize| {
        let t = &groups[k].2;
        let before = if t.starts_with(char::is_whitespace) || k == 0 || marked[k - 1] { None } else { groups[k - 1].2.chars().last() };
        let after = if t.ends_with(char::is_whitespace) || k + 1 == groups.len() || marked[k + 1] { None } else { groups[k + 1].2.chars().next() };
        !before.is_some_and(char::is_alphanumeric) && !after.is_some_and(char::is_alphanumeric)
    };
    let mut under = vec![false; groups.len()];
    for k in 1..groups.len() {
        if glued(k) && !under[k - 1] {
            if underscore_ok(k) {
                under[k] = true;
            } else if underscore_ok(k - 1) && !(glued(k - 1) && under[k - 2]) {
                under[k - 1] = true;
            }
        }
    }
    let mut out = String::new();
    for (k, (b, i, text)) in groups.iter().enumerate() {
        if !marked[k] {
            out.push_str(text);
        } else if under[k] {
            let m = marks(*b, *i).replace('*', "_");
            wrap(&mut out, text, &m, &m);
        } else {
            wrap(&mut out, text, marks(*b, *i), marks(*b, *i));
        }
    }
    out
}

fn starts_like_block(s: &str) -> bool {
    let t = s.trim_start();
    t.starts_with('#')
        || t.starts_with('>')
        || t.starts_with("- ")
        || t.starts_with("+ ")
        || t.starts_with("* ")
        || t.starts_with('|')
        || t.starts_with("```")
        || t.starts_with("---")
        || t.chars().take_while(char::is_ascii_digit).count().clamp(0, 9) > 0
            && t.trim_start_matches(|c: char| c.is_ascii_digit()).starts_with(". ")
}

fn cell_text(cell: &[Run]) -> String {
    let t = write_runs(cell, true, false);
    if t.trim().is_empty() {
        String::new()
    } else {
        t
    }
}

/// Blocs -> Markdown (lignes séparées par CRLF, comme les .txt).
pub fn to_md(blocks: &[Block]) -> String {
    let mut lines: Vec<String> = Vec::new();
    let mut nums = Numbers::default();
    let mut fence: Option<String> = None;
    for b in blocks {
        let src = b.src.as_deref().unwrap_or("");
        // blocs de code : lignes consécutives entre ```
        if let Some(lang) = src.strip_prefix("md:code") {
            let lang = lang.trim_start_matches(':').to_string();
            if fence.as_ref() != Some(&lang) {
                if fence.is_some() {
                    lines.push("```".into());
                }
                lines.push(format!("```{lang}"));
                fence = Some(lang);
            }
            let t: String = b.runs.iter().map(|r| r.text.as_str()).collect();
            lines.push(if t.trim().is_empty() { String::new() } else { t });
            continue;
        }
        if fence.take().is_some() {
            lines.push("```".into());
        }
        if !matches!(b.kind, Kind::Ul | Kind::Ol) {
            nums = Numbers::default();
        }
        // en-tête YAML, formules et commentaires d'Obsidian : lignes écrites telles quelles
        if is_raw_src(Some(src)) {
            lines.push(b.runs.iter().map(|r| r.text.as_str()).collect());
            continue;
        }
        if b.kind == Kind::Table {
            write_table(b, &mut lines);
            continue;
        }
        if src == "md:hr" {
            lines.push("---".into());
            continue;
        }
        if b.kind == Kind::Img {
            lines.push(image_md(b));
            continue;
        }
        let h = block_heading(b);
        let mut body = write_runs(&b.runs, false, h.is_some());
        let mut line = String::new();
        if src == "md:quote" {
            line.push_str(if body.is_empty() { ">" } else { "> " });
        }
        match b.kind {
            Kind::Ul | Kind::Ol => {
                let (indent, stored) = list_src(b.src.as_deref());
                let n = nums.next(b.kind, indent.len(), stored);
                line.push_str(&indent);
                if b.kind == Kind::Ul {
                    line.push_str("- ");
                } else {
                    line.push_str(&format!("{n}. "));
                }
                // case à cocher « [ ] » / « [/] » / « [x] » gardée telle quelle
                for t in ["\\[ ]", "\\[/]", "\\[x]", "\\[X]"] {
                    if let Some(rest) = body.strip_prefix(t) {
                        body = format!("{}{rest}", &t[1..]);
                    }
                }
            }
            Kind::Task => {
                line.push_str(if b.checked { "- [x]" } else if b.doing { "- [/]" } else { "- [ ]" });
                if !body.is_empty() {
                    line.push(' ');
                }
            }
            _ => {
                if let Some(l) = h {
                    line.push_str(&"#".repeat(l));
                    line.push(' ');
                    if body.ends_with('#') && !body.ends_with("\\#") {
                        // sinon lu comme la fin du titre (« ## Titre ## »)
                        body.insert(body.len() - 1, '\\');
                    }
                } else if starts_like_block(&body) {
                    let lead = body.len() - body.trim_start().len();
                    let digits = body[lead..].chars().take_while(char::is_ascii_digit).count();
                    // « 2. » -> « 2\. » ; « # », « - », « > »… -> « \# »…
                    body.insert(if digits > 0 { lead + digits } else { lead }, '\\');
                }
            }
        }
        line.push_str(&body);
        lines.push(minimize(line));
    }
    if fence.is_some() {
        lines.push("```".into());
    }
    let mut out = lines.join("\r\n");
    if !blocks.is_empty() {
        out.push_str("\r\n");
    }
    out
}

/// Extensions des images affichées par Notes.
pub const IMAGE_EXTS: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"];

fn is_image_path(p: &str) -> bool {
    let p = p.split(['?', '#']).next().unwrap_or(p);
    p.rsplit_once('.').is_some_and(|(_, e)| IMAGE_EXTS.contains(&e.to_ascii_lowercase().as_str()))
}

/// Bloc image -> `![texte|largeur](chemin)`, ou `![[chemin|largeur]]` (intégration Obsidian).
fn image_md(b: &Block) -> String {
    let path = b.img.as_deref().unwrap_or("");
    let width = b.width.map(|w| format!("|{w}")).unwrap_or_default();
    if b.src.as_deref() == Some("md:embed") {
        return match (&b.alt, b.width) {
            (Some(a), None) => format!("![[{path}|{a}]]"),
            _ => format!("![[{path}{width}]]"),
        };
    }
    let alt = b.alt.as_deref().unwrap_or("");
    // chemin avec espaces ou parenthèses : entre < >
    let target = if path.contains([' ', '(', ')', '<', '>']) { format!("<{path}>") } else { path.to_string() };
    format!("![{alt}{width}]({target})")
}

/// « 320 » ou « 320x200 » -> largeur.
fn md_width(s: &str) -> Option<u32> {
    let w = s.trim().split_once('x').map(|(w, _)| w).unwrap_or(s.trim());
    (!w.is_empty() && w.chars().all(|c| c.is_ascii_digit())).then(|| w.parse().ok()).flatten()
}

/// Ligne faite d'une seule image : `![texte](chemin)`, `![texte|320](chemin)`, `![[image.png|320]]`.
pub fn parse_image(line: &str) -> Option<Block> {
    let s = line.trim();
    if let Some(inner) = s.strip_prefix("![[").and_then(|r| r.strip_suffix("]]")) {
        if inner.contains(['[', ']']) {
            return None;
        }
        let (path, spec) = match inner.split_once('|') {
            Some((p, sp)) => (p, Some(sp)),
            None => (inner, None),
        };
        if !is_image_path(path) {
            return None; // ![[Note]] : intégration d'une note, pas une image
        }
        let width = spec.and_then(md_width);
        let alt = if width.is_none() { spec.and_then(clean_alt) } else { None };
        // une largeur hors limites ne serait pas réécrite : la ligne reste du texte
        if spec.is_some() && width.is_none() && alt.is_none() || width.is_some() && txt::clean_width(width).is_none() {
            return None;
        }
        return Some(Block { kind: Kind::Img, img: Some(txt::clean_image_path(path)?), width, alt, src: Some("md:embed".into()), ..Default::default() });
    }
    let rest = s.strip_prefix("![")?;
    let close = rest.find("](")?;
    let label = &rest[..close];
    let target = rest[close + 2..].strip_suffix(')')?;
    let path = match target.strip_prefix('<') {
        Some(t) => t.strip_suffix('>')?,
        None => target,
    };
    if path.is_empty() || (!target.starts_with('<') && path.contains(char::is_whitespace)) || label.contains(['[', ']']) {
        return None;
    }
    let (alt, width) = match label.rsplit_once('|') {
        Some((a, w)) => (a, Some(md_width(w)?)),
        None => (label, None),
    };
    if width.is_some() && txt::clean_width(width).is_none() {
        return None;
    }
    let alt_clean = clean_alt(alt);
    // texte de remplacement qui ne serait pas réécrit à l'identique : ligne laissée en texte
    if alt_clean.as_deref().unwrap_or("") != alt {
        return None;
    }
    Some(Block { kind: Kind::Img, img: Some(txt::clean_image_path(path)?), width, alt: alt_clean, ..Default::default() })
}

fn clean_alt(a: &str) -> Option<String> {
    let ok = !a.is_empty() && a.chars().count() <= 200 && a.trim() == a && !a.chars().any(|c| c.is_control() || matches!(c, '[' | ']' | '|'));
    ok.then(|| a.to_string())
}

/// `[ ] texte` / `[/] texte` (en cours, comme Obsidian Tasks) / `[x] texte` au début
/// d'un élément de liste -> (case, texte).
fn task_item(rest: &str) -> Option<(char, &str)> {
    for (m, done) in [("[ ]", ' '), ("[/]", '/'), ("[x]", 'x'), ("[X]", 'x')] {
        if let Some(r) = rest.strip_prefix(m) {
            if r.is_empty() {
                return Some((done, r));
            }
            if let Some(r) = r.strip_prefix(' ') {
                return Some((done, r));
            }
        }
    }
    None
}

/// Comme `to_md`, avec les fins de ligne du fichier d'origine (`old`) : Unix (`\n`)
/// pour un coffre Obsidian, et pas de retour à la ligne final s'il n'y en avait pas.
pub fn to_md_like(blocks: &[Block], old: &str) -> String {
    let out = to_md(blocks);
    if old.is_empty() {
        return out;
    }
    let mut out = if old.contains("\r\n") || !old.contains('\n') { out } else { out.replace("\r\n", "\n") };
    if !old.ends_with('\n') {
        let trimmed = out.strip_suffix("\r\n").or_else(|| out.strip_suffix('\n')).map(str::len);
        if let Some(len) = trimmed {
            out.truncate(len);
        }
    }
    out
}

/* ------------------------------- lecture ------------------------------- */

fn closes_later(s: &str, delim: &str) -> bool {
    s.find(delim).is_some_and(|p| p > 0)
}

/// Texte d'une ligne Markdown -> morceaux de texte formatés.
/// Un `*` / `_` qui ouvre sans jamais fermer reste du texte (« _init » n'est pas en italique).
pub fn parse_inline(s: &str) -> Vec<Run> {
    let mut runs = parse_line(s);
    // code et [[liens]] : rien n'y est échappé
    for r in runs.iter_mut().filter(|r| r.font.is_none() && txt::wiki_target(r.link.as_deref()).is_none()) {
        show_escapes(&mut r.text);
    }
    runs
}

fn parse_line(s: &str) -> Vec<Run> {
    let mut literal: Vec<usize> = Vec::new();
    loop {
        let (runs, open) = parse_inline_with(s, &literal);
        match open {
            Some(p) if literal.len() < 32 && !literal.contains(&p) => literal.push(p),
            _ => return runs,
        }
    }
}

/// `literal` : positions des marqueurs `*` / `_` à lire comme du texte.
/// Renvoie aussi la position d'un marqueur resté ouvert.
fn parse_inline_with(s: &str, literal: &[usize]) -> (Vec<Run>, Option<usize>) {
    let mut open_b: Option<usize> = None;
    let mut open_i: Option<usize> = None;
    let mut runs: Vec<Run> = Vec::new();
    let mut st = Run::default();
    let mut buf = String::new();
    let flush = |buf: &mut String, st: &Run, runs: &mut Vec<Run>| {
        if buf.is_empty() {
            return;
        }
        let text = std::mem::take(buf);
        match runs.last_mut() {
            Some(last) if last.same_style(st) => last.text.push_str(&text),
            _ => runs.push(Run { text, ..st.clone() }),
        }
    };
    let mut i = 0;
    while i < s.len() {
        let rest = &s[i..];
        let c = rest.chars().next().unwrap();
        let prev = s[..i].chars().next_back();
        if c == '\\' {
            if let Some(n) = rest[1..].chars().next().filter(|n| n.is_ascii_punctuation()) {
                buf.push(match n {
                    '$' => ESC_DOLLAR,
                    '%' => ESC_PERCENT,
                    n => n,
                });
                i += 1 + n.len_utf8();
                continue;
            }
        } else if c == '`' {
            let ticks = rest.chars().take_while(|&c| c == '`').count();
            let delim = &rest[..ticks];
            if let Some(end) = rest[ticks..].find(delim) {
                flush(&mut buf, &st, &mut runs);
                let code = &rest[ticks..ticks + end];
                // « `` `x` `` » : une espace de chaque côté est retirée
                let code = match code.strip_prefix(' ').and_then(|c| c.strip_suffix(' ')) {
                    Some(inner) if !inner.is_empty() => inner,
                    _ => code,
                };
                runs.push(Run { text: code.to_string(), font: Some(CODE_FONT.into()), ..st.clone() });
                i += ticks * 2 + end;
                continue;
            }
        } else if let Some(n) = verbatim_len(rest) {
            // formule, commentaire %% d'Obsidian, adresse web : gardés tels quels
            buf.push_str(&rest[..n]);
            i += n;
            continue;
        } else if rest.starts_with("[[") && txt::parse_wiki(rest, &st).is_some() {
            if let Some((len, run)) = txt::parse_wiki(rest, &st) {
                flush(&mut buf, &st, &mut runs);
                runs.push(run);
                i += len;
                continue;
            }
        } else if c == '[' {
            // [texte](adresse)
            if let Some((len, text, url)) = parse_link(rest) {
                if let Some(link) = txt::normalize_link(&url) {
                    flush(&mut buf, &st, &mut runs);
                    for mut r in parse_line(&text) {
                        r.b |= st.b;
                        r.i |= st.i;
                        r.link = Some(link.clone());
                        runs.push(r);
                    }
                    i += len;
                    continue;
                }
            }
        } else if c == '<' {
            // <https://…> et <u>…</u> (ignoré : pas de soulignement en Markdown)
            if let Some(end) = rest.find('>') {
                let inner = &rest[1..end];
                if let Some(link) = (!inner.contains(' ')).then(|| txt::normalize_link(inner)).flatten() {
                    flush(&mut buf, &st, &mut runs);
                    runs.push(Run { text: inner.to_string(), link: Some(link), ..st.clone() });
                    i += end + 1;
                    continue;
                }
                if matches!(inner, "u" | "/u") {
                    i += end + 1;
                    continue;
                }
            }
        } else if c == '*' || c == '_' {
            let n = rest.chars().take_while(|&x| x == c).count().min(3);
            let delim = &rest[..n];
            let after = rest[n..].chars().next();
            let intraword = c == '_' && prev.is_some_and(char::is_alphanumeric) && after.is_some_and(char::is_alphanumeric);
            if !intraword && !literal.contains(&i) {
                let opening = after.is_some_and(|a| !a.is_whitespace());
                let closing = prev.is_some_and(|p| !p.is_whitespace());
                let (want_b, want_i) = (n >= 2, n % 2 == 1);
                let is_close = closing && ((want_b && st.b) || (want_i && st.i));
                let is_open = opening && closes_later(&rest[n..], delim);
                if is_close || is_open {
                    flush(&mut buf, &st, &mut runs);
                    if want_b {
                        st.b = !is_close;
                        open_b = (!is_close).then_some(i);
                    }
                    if want_i {
                        st.i = !is_close;
                        open_i = (!is_close).then_some(i);
                    }
                    i += n;
                    continue;
                }
            }
            buf.push_str(delim);
            i += n;
            continue;
        }
        buf.push(c);
        i += c.len_utf8();
    }
    flush(&mut buf, &st, &mut runs);
    (runs, open_b.max(open_i))
}

/// `[texte](adresse)` -> (longueur, texte, adresse).
fn parse_link(rest: &str) -> Option<(usize, String, String)> {
    let mut depth = 0;
    let mut close = None;
    let mut escaped = false;
    let mut skip = 0;
    for (i, c) in rest.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if skip > 0 {
            skip -= c.len_utf8();
            continue;
        }
        match c {
            '\\' => escaped = true,
            // `code` dans le texte du lien : ses crochets ne comptent pas
            '`' => {
                let ticks = rest[i..].chars().take_while(|&t| t == '`').count();
                if let Some(end) = rest[i + ticks..].find(&rest[i..i + ticks]) {
                    skip = end + ticks * 2 - 1;
                }
            }
            '[' => depth += 1,
            ']' => {
                depth -= 1;
                if depth == 0 {
                    close = Some(i);
                    break;
                }
            }
            _ => {}
        }
    }
    let close = close?;
    let after = rest[close + 1..].strip_prefix('(')?;
    let end = after.find(')')?;
    let url = after[..end].split_whitespace().next().unwrap_or("").trim_matches(['<', '>']);
    Some((close + 2 + end + 1, rest[1..close].to_string(), url.to_string()))
}

fn list_item(line: &str) -> Option<(Kind, &str)> {
    for m in ["- ", "* ", "+ "] {
        if let Some(r) = line.strip_prefix(m) {
            return Some((Kind::Ul, r));
        }
    }
    let digits = line.chars().take_while(char::is_ascii_digit).count();
    if (1..=9).contains(&digits) {
        let r = &line[digits..];
        if let Some(r) = r.strip_prefix(". ").or_else(|| r.strip_prefix(") ")) {
            return Some((Kind::Ol, r));
        }
    }
    None
}

fn raw_block(line: &str, src: &str) -> Block {
    Block {
        runs: if line.is_empty() { vec![] } else { vec![Run { text: line.to_string(), ..Default::default() }] },
        src: Some(src.into()),
        lock: src == "md:front",
        ..Default::default()
    }
}

/// Fin d'un tableau : ses lignes d'origine sont gardées si Notes l'écrirait autrement.
fn end_table(blocks: &mut [Block], raw: &mut Vec<&str>) {
    let tb = blocks.last_mut().expect("tableau en cours");
    txt::square(tb);
    if table_lines(tb, None) != *raw {
        tb.src = Some(format!("md:table:{}", raw.join("\n")));
    }
    raw.clear();
}

/// Markdown -> blocs (une ligne = un bloc, comme dans l'éditeur).
pub fn from_md(text: &str) -> Vec<Block> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if text.is_empty() {
        return Vec::new();
    }
    let mut lines: Vec<&str> = text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    if lines.len() > 1 && lines.last() == Some(&"") {
        lines.pop();
    }
    let mut blocks: Vec<Block> = Vec::new();
    let mut fence: Option<String> = None;
    // bloc gardé tel quel (formule $$, commentaire %%) et ce qui le ferme
    let mut raw: Option<(&str, &str)> = None;
    let mut table_raw: Vec<&str> = Vec::new();
    let mut nums = Numbers::default();
    let mut i = 0;
    // en-tête YAML d'Obsidian (« --- » … « --- ») : gardé tel quel, non modifiable
    if lines[0].trim_end() == "---" {
        if let Some(end) = lines.iter().skip(1).position(|l| matches!(l.trim_end(), "---" | "...")) {
            for l in &lines[..end + 2] {
                blocks.push(raw_block(l, "md:front"));
            }
            i = end + 2;
        }
    }
    while i < lines.len() {
        let line = lines[i];
        i += 1;
        let t = line.trim_start();
        if let Some(lang) = &fence {
            if t.starts_with("```") {
                fence = None;
                continue;
            }
            let src = if lang.is_empty() { "md:code".to_string() } else { format!("md:code:{lang}") };
            blocks.push(raw_block(line, &src));
            continue;
        }
        if let Some((src, close)) = raw {
            blocks.push(raw_block(line, src));
            if line.contains(close) {
                raw = None;
            }
            continue;
        }
        let row = txt::split_table_row(line);
        if !table_raw.is_empty() && row.is_none() {
            end_table(&mut blocks, &mut table_raw);
        }
        if let Some(info) = t.strip_prefix("```") {
            let lang: String = info.trim().chars().take_while(|c| c.is_ascii_alphanumeric()).take(20).collect::<String>().to_ascii_lowercase();
            // un bloc ``` vide garde au moins une ligne
            if lines.get(i).is_some_and(|l| l.trim_start().starts_with("```")) {
                blocks.push(Block { src: Some(if lang.is_empty() { "md:code".into() } else { format!("md:code:{lang}") }), ..Default::default() });
            }
            fence = Some(lang);
            continue;
        }
        nums = if row.is_none() && list_item(t).is_some() { nums } else { Numbers::default() };
        // formule $$ et commentaire %% d'Obsidian sur plusieurs lignes : gardés tels quels
        for (open, src) in [("$$", "md:math"), ("%%", "md:comment")] {
            if t.strip_prefix(open).is_some_and(|r| !r.contains(open)) && lines[i..].iter().any(|l| l.contains(open)) {
                raw = Some((src, open));
            }
        }
        if let Some((src, _)) = raw {
            blocks.push(raw_block(line, src));
            continue;
        }
        if let Some(cells) = row {
            let cells: Vec<Vec<Run>> = cells.iter().map(|c| parse_inline(&c.replace("\\|", "|"))).collect();
            if !table_raw.is_empty() {
                let tb = blocks.last_mut().expect("tableau en cours");
                let sep = txt::split_table_row(line).is_some_and(|c| txt::is_separator(&c));
                if tb.rows.len() == 1 && !tb.header && sep {
                    tb.header = true;
                } else {
                    tb.rows.push(cells);
                }
            } else {
                blocks.push(Block { kind: Kind::Table, rows: vec![cells], ..Default::default() });
            }
            table_raw.push(line);
            continue;
        }
        let trimmed = line.trim();
        if trimmed.len() >= 3 && (trimmed.chars().all(|c| c == '-') || trimmed.chars().all(|c| c == '*') || trimmed.chars().all(|c| c == '_')) {
            blocks.push(Block { src: Some("md:hr".into()), lock: true, ..Default::default() });
            continue;
        }
        let hashes = t.chars().take_while(|&c| c == '#').count();
        if (1..=6).contains(&hashes) && (t.len() == hashes || t[hashes..].starts_with(' ')) {
            let size = HEADINGS[(hashes - 1).min(3)];
            // « ## Titre ## » : les # de fin ne comptent que s'ils suivent une espace
            let content = t[hashes..].trim();
            let without = content.trim_end_matches('#');
            let content = if without.is_empty() || without.ends_with(' ') { without.trim_end() } else { content };
            let mut runs = parse_inline(content);
            for r in &mut runs {
                r.size = Some(size);
                r.b = true;
            }
            blocks.push(Block { runs, ..Default::default() });
            continue;
        }
        if let Some(img) = parse_image(t) {
            blocks.push(img);
            continue;
        }
        if let Some(q) = t.strip_prefix('>') {
            let q = q.strip_prefix(' ').unwrap_or(q);
            blocks.push(Block { runs: parse_inline(q), src: Some("md:quote".into()), ..Default::default() });
            continue;
        }
        if let Some((kind, rest)) = list_item(t) {
            // case à cocher « - [ ] » / « - [/] » / « - [x] » sans retrait : tâche (une sous-liste garde le texte « [ ] »)
            if let Some((mark, text)) = (kind == Kind::Ul && line.len() == t.len()).then(|| task_item(rest)).flatten() {
                nums = Numbers::default();
                blocks.push(Block { kind: Kind::Task, checked: mark == 'x', doing: mark == '/', runs: parse_inline(text), ..Default::default() });
                continue;
            }
            // retrait (sous-liste) et numéro d'origine gardés dans `src`
            let indent = &line[..line.len() - t.len()];
            let number = (kind == Kind::Ol).then(|| t.chars().take_while(char::is_ascii_digit).collect::<String>().parse::<u32>().ok()).flatten();
            let expected = nums.clone().next(kind, indent.len(), None);
            nums.next(kind, indent.len(), number);
            let keep_num = number.filter(|&n| n != expected);
            let src = match keep_num {
                Some(n) => Some(format!("md:li:{}:{n}", indent_code(indent))),
                None if !indent.is_empty() => Some(format!("md:li:{}", indent_code(indent))),
                None => None,
            };
            // case à cocher : texte « [ ] » gardé tel quel
            blocks.push(Block { kind, runs: parse_inline(rest), src, ..Default::default() });
            continue;
        }
        blocks.push(Block { runs: parse_inline(line), ..Default::default() });
    }
    if !table_raw.is_empty() {
        end_table(&mut blocks, &mut table_raw);
    }
    blocks
}

/* ------------------------------ détection ------------------------------ */

/// Un .txt écrit en Markdown ?
#[cfg_attr(not(test), allow(dead_code))]
pub fn looks_like_md(text: &str) -> bool {
    detect(text) == Some(true)
}

/// Some(true) : Markdown ; Some(false) : format de Notes ; None : on ne sait pas.
pub fn detect(text: &str) -> Option<bool> {
    let mut md = 0;
    for line in text.lines().take(400) {
        let t = line.trim_start();
        // marqueurs propres au format de Notes : c'est sûrement une note
        if t.starts_with("• ")
            || t.starts_with("[CENTRE]")
            || t.starts_with("☐ ")
            || t.starts_with("☑ ")
            || t.starts_with("◐ ")
            || t.starts_with("[IMAGE:")
            || t.starts_with("[DROITE]")
            || ["[COULEUR:", "[TAILLE:", "[POLICE:", "[LIEN:", "[COLOR:"].iter().any(|m| line.contains(m))
        {
            return Some(false);
        }
        let hashes = t.chars().take_while(|&c| c == '#').count();
        if (1..=6).contains(&hashes) && t[hashes..].starts_with(' ') {
            md += 2;
        }
        if t.starts_with("```") {
            md += 2;
        }
        if t.starts_with("- ") || t.starts_with("* ") || t.starts_with("> ") {
            md += 1;
        }
        if line.contains("](") && line.contains('[') {
            md += 2;
        }
    }
    (md >= 2).then_some(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(t: &str) -> Run {
        Run { text: t.into(), ..Default::default() }
    }

    #[test]
    fn aller_retour() {
        let src = "# Titre\r\n\r\nDu **gras**, de l'*italique* et ***les deux***.\r\nUn [lien](https://exemple.fr) et [[Autre note]] et [[Cible|alias]].\r\n- un\r\n- deux\r\n1. a\r\n2. b\r\n> citation\r\n---\r\n```python\r\nprint(1)\r\n\r\nx = 2\r\n```\r\n| a | b |\r\n| --- | --- |\r\n| `x` | y |\r\nDu `code` ici, nom_de_fichier.\r\n";
        let blocks = from_md(src);
        assert_eq!(blocks[0].runs[0].size, Some(32));
        assert!(blocks[0].runs[0].b);
        let p = &blocks[2].runs;
        assert!(p.iter().any(|x| x.b && !x.i && x.text == "gras"));
        assert!(p.iter().any(|x| x.i && !x.b && x.text == "italique"));
        assert!(p.iter().any(|x| x.i && x.b && x.text == "les deux"));
        let links = &blocks[3].runs;
        assert!(links.iter().any(|x| x.link.as_deref() == Some("https://exemple.fr") && x.text == "lien"));
        assert!(links.iter().any(|x| x.link.as_deref() == Some("wiki:Autre note") && x.text == "Autre note"));
        assert!(links.iter().any(|x| x.link.as_deref() == Some("wiki:Cible") && x.text == "alias"));
        assert_eq!(blocks[4].kind, Kind::Ul);
        assert_eq!(blocks[6].kind, Kind::Ol);
        assert_eq!(blocks[8].src.as_deref(), Some("md:quote"));
        assert_eq!(blocks[9].src.as_deref(), Some("md:hr"));
        assert_eq!(blocks[10].src.as_deref(), Some("md:code:python"));
        assert!(blocks[11].runs.is_empty());
        assert_eq!(blocks[13].kind, Kind::Table);
        assert!(blocks[13].header);
        assert_eq!(blocks[13].rows[1][0][0].font.as_deref(), Some(CODE_FONT));
        assert_eq!(to_md(&blocks), src);
    }

    #[test]
    fn echappements() {
        let blocks = vec![
            Block { runs: vec![r("# pas un titre * ni [ceci] _x_")], ..Default::default() },
            Block { runs: vec![r("2. pas une liste")], ..Default::default() },
            Block { kind: Kind::Ul, runs: vec![r("[ ] tâche")], ..Default::default() },
        ];
        let md = to_md(&blocks);
        // seuls les « \\ » utiles restent
        assert_eq!(md, "\\# pas un titre * ni [ceci] \\_x\\_\r\n2\\. pas une liste\r\n- [ ] tâche\r\n");
        let back = from_md(&md);
        assert_eq!(txt::plain_text(&back), "# pas un titre * ni [ceci] _x_\n2. pas une liste\ntâche");
        assert_eq!(back[2].kind, Kind::Task);
        assert_eq!(back[0].kind, Kind::P);
        assert_eq!(back[1].kind, Kind::P);
    }

    /// Schémas et formules (rendus.js) : le fichier relu puis réécrit est identique, octet pour octet.
    #[test]
    fn schemas_et_formules_identiques() {
        for src in [
            "```mermaid\nflowchart TD\n  A[\"Début\"] --> B{Ça marche ?}\n\n  B -->|Oui| C[*x* _y_ \\\\ $z$]\n  %% note\n```\n",
            "$$\n\\int_0^1 x_1 * x_2 \\, dx = \\frac{1}{3} \\\\\n$$\n",
            "$$\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}$$\n",
            "Soit $x_1 * y_2$, $\\{a\\}$ et $$\\sum_i x_i$$ fin.\n",
            "- item $a_1 * b_1$\n- [ ] tâche $\\alpha$\n> $\\beta_*$\n",
            "| $a_1$ | b |\n| --- | --- |\n| $\\pi * r^2$ | 2 |\n",
            "Prix : $5 et $10, 5 $ et 10 $\n",
            "```mermaid\n\n```\n",
        ] {
            for text in [src.to_string(), src.replace('\n', "\r\n")] {
                assert_eq!(to_md_like(&from_md(&text), &text), text);
            }
        }
    }

    #[test]
    fn espaces_hors_des_marqueurs() {
        let blocks = vec![Block { runs: vec![r("a"), Run { text: " gras ".into(), b: true, ..Default::default() }, r("b")], ..Default::default() }];
        assert_eq!(to_md(&blocks), "a **gras** b\r\n");
    }

    #[test]
    fn styles_voisins() {
        // italique puis gras collés : « *a***b** » était mal relu
        let blocks = vec![Block {
            runs: vec![Run { i: true, ..r("a") }, Run { b: true, ..r("b") }, r(" fin")],
            ..Default::default()
        }];
        let md = to_md(&blocks);
        assert_eq!(md, "*a*__b__ fin\r\n");
        assert_eq!(from_md(&md), blocks);
        // un lien dans du texte en italique : un seul couple de marqueurs
        let blocks = vec![Block {
            runs: vec![Run { i: true, ..r("voir ") }, Run { i: true, link: Some("https://a.fr".into()), ..r("ici") }, Run { i: true, ..r(" ou") }],
            ..Default::default()
        }];
        assert_eq!(to_md(&blocks), "*voir [ici](https://a.fr) ou*\r\n");
        assert_eq!(from_md(&to_md(&blocks)), blocks);
        // « ] » dans le texte d'un lien, accents graves dans du code
        let blocks = vec![Block {
            runs: vec![Run { link: Some("https://a.fr".into()), ..r("[1] note") }, r(" et "), Run { font: Some(CODE_FONT.into()), ..r("a``b") }],
            ..Default::default()
        }];
        assert_eq!(from_md(&to_md(&blocks)), blocks);
        // titre qui finit par « # »
        let blocks = vec![Block { runs: vec![Run { b: true, size: Some(26), ..r("C#") }], ..Default::default() }];
        assert_eq!(to_md(&blocks), "## C#\r\n");
        assert_eq!(from_md(&to_md(&blocks)), blocks);
        assert_eq!(from_md("## Titre ##")[0].runs[0].text, "Titre");
    }

    #[test]
    fn nettoyage() {
        let mut blocks = vec![Block {
            align: Align::Center,
            runs: vec![Run { text: "x".into(), u: true, color: Some("#ff0000".into()), size: Some(13), font: Some("Arial".into()), ..Default::default() }],
            ..Default::default()
        }];
        clean(&mut blocks);
        assert_eq!(blocks[0].align, Align::Left);
        assert_eq!(blocks[0].runs[0], r("x"));
    }

    #[test]
    fn detection() {
        assert!(looks_like_md("# Titre\nDu texte\n- a\n"));
        assert!(looks_like_md("Voir [ici](https://a.fr)"));
        assert!(!looks_like_md("**gras** et texte"));
        assert!(!looks_like_md("# Titre\n• puce\n"));
        assert!(!looks_like_md("[COULEUR:#ff0000]rouge[/COULEUR]\n# x"));
    }
}

#[cfg(test)]
/// Aller-retour au hasard : des milliers de notes pleines de caractères spéciaux
/// (`*`, `_`, `\\`, `[`, `|`, `[[`…) écrites puis relues doivent revenir identiques.
mod aller_retour_au_hasard {
    use super::*;
    struct Rng(u64);
    impl Rng {
        fn next(&mut self) -> u64 { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; self.0 }
        fn pick<T: Clone>(&mut self, v: &[T]) -> T { v[(self.next() % v.len() as u64) as usize].clone() }
        fn chance(&mut self, n: u64) -> bool { self.next() % n == 0 }
    }
    const PIECES: [&str; 32] = ["$", "\\$", "$x$", "%", "%%", "5", "$$", "\\%","a", "b", "mot", " ", "*", "_", "\\", "[", "]", "|", "- ", "1. ", "[[", "]]", "**", "`", "#", "> ", "<b>", "x_y", "é", "(", ")", "!"];
    fn text(r: &mut Rng) -> String { (0..1 + r.next() % 5).map(|_| r.pick(&PIECES)).collect() }
    fn runs(r: &mut Rng) -> Vec<Run> {
        let mut out: Vec<Run> = Vec::new();
        for _ in 0..r.next() % 4 {
            let mut run = Run {
                text: text(r), b: r.chance(3), i: r.chance(3),
                font: r.chance(6).then(|| CODE_FONT.to_string()),
                link: if r.chance(6) { Some("https://a.fr/x".into()) } else if r.chance(8) { Some("wiki:Note".into()) } else { None },
                ..Default::default()
            };
            if run.link.as_deref() == Some("wiki:Note") { run.text = r.pick(&["Note", "le plan"]).to_string(); }
            match out.last_mut() { Some(l) if l.same_style(&run) => l.text.push_str(&run.text), _ => out.push(run) }
        }
        out
    }
    #[test]
    fn textes_au_hasard() {
        let mut r = Rng(0x2545F4914F6CDD1D);
        let mut fails = 0;
        for _ in 0..5000 {
            let kind = r.pick(&[Kind::P, Kind::P, Kind::Ul, Kind::Ol]);
            let mut b = Block { kind, runs: runs(&mut r), ..Default::default() };
            if kind == Kind::P && r.chance(4) { b.src = Some("md:quote".into()); }
            let mut blocks = vec![b];
            if r.chance(3) {
                let cols = 1 + r.next() % 3;
                let rows = (0..1 + r.next() % 3).map(|_| (0..cols).map(|_| runs(&mut r)).collect()).collect();
                blocks.push(Block { kind: Kind::Table, header: true, rows, ..Default::default() });
                blocks.push(Block { runs: runs(&mut r), ..Default::default() });
            }
            if r.chance(5) {
                blocks.push(Block { runs: vec![Run { text: text(&mut r), b: true, size: Some(26), ..Default::default() }], ..Default::default() });
            }
            // les espaces au bord d'une cellule ou d'un titre ne sont pas gardés
            for b in &mut blocks {
                for row in &mut b.rows { for c in row.iter_mut() { for x in c.iter_mut() { x.text = x.text.replace(' ', "-"); } } }
                if b.runs.iter().any(|x| x.size.is_some()) { for x in &mut b.runs { x.text = x.text.replace(' ', "-"); } }
            }
            txt::sanitize_blocks(&mut blocks);
            clean(&mut blocks);
            let t = to_md(&blocks);
            let back = from_md(&t);
            // limite connue : `` ``code`` `` en début de ligne ressemble à un bloc ```
            if t.contains("```") || blocks.iter().flat_map(|b| b.rows.iter().flatten().flatten()).any(|x| x.font.is_some() && x.text.contains("\\|")) {
                continue;
            }
            // (« \\$ » tapé à la main peut gagner ou perdre un « \\ » s'il ne protège rien)
            let plain = |b: &[Block]| txt::plain_text(b).replace('\\', "");
            if (from_md(&to_md(&back)) != back || plain(&back) != plain(&blocks)) && fails < 12 {
                fails += 1;
                let i = (0..blocks.len().max(back.len())).find(|&i| blocks.get(i) != back.get(i)).unwrap_or(0);
                eprintln!("ÉCHEC\n  md={:?}\n  avant={:?}\n  lu=   {:?}", t, blocks.get(i), back.get(i));
            }
        }
        assert_eq!(fails, 0);
    }

    /// « \\$ » et « \\% » qui empêchent une formule ou un commentaire : gardés à l'octet près.
    #[test]
    fn dollars_echappes() {
        for line in [
            r"\$5 et 10\$", r"\$x\$", r"\$x$", r"$x\$ puis 5", r"Prix : \$5 et 10\$, formule $a_b$ et \$y\$ fin", r"\$a\$b\$", r"\$\$x\$\$", r"\%%caché ?%%",
            r"**\$5 et 10\$**", r"- [ ] payer \$5 ou 10\$", r"| \$5 et 10\$ | $x$ |", r"[\$5 et 10\$](https://a.fr)", r"$a\$b$", r"> \$x\$", r"5 $ et 6 $", r"$5 et $10", r"\\$x$",
        ] {
            let b = from_md(line);
            assert_eq!(to_md(&b).trim_end(), line, "{b:?}");
            assert_eq!(from_md(&to_md(&b)), b);
        }
        // un « \\ » qui ne protège rien disparaît, le texte reste le même
        assert_eq!(txt::plain_text(&from_md(r"5\$ et 6\%")), "5$ et 6%");
        assert_eq!(txt::plain_text(&from_md(r"\$x\$")), r"\$x\$");
        // texte tapé dans l'éditeur : relu pareil
        for t in ["coût 5$ et 10 $", r"\$x\$", r"C:\$x$", "$a", "50% et 10%%"] {
            let b = vec![Block { runs: vec![Run { text: t.into(), ..Default::default() }], ..Default::default() }];
            assert_eq!(from_md(&to_md(&b)), b, "{}", to_md(&b));
        }
    }

    #[test]
    fn taches_en_cours() {
        let src = "- [/] En cours 📅 2026-12-20\r\n- [/]\r\n- [ ] À faire\r\n\t- [/] sous-tâche\r\n- [/]collé\r\n- [-] annulée\r\n";
        let b = from_md(src);
        assert_eq!((b[0].kind, b[0].doing, b[0].checked), (Kind::Task, true, false));
        assert_eq!((b[1].kind, b[1].doing), (Kind::Task, true));
        assert_eq!((b[2].kind, b[2].doing), (Kind::Task, false));
        assert_eq!(b[3].kind, Kind::Ul);
        assert_eq!(b[4].kind, Kind::Ul);
        assert_eq!(b[5].kind, Kind::Ul);
        assert_eq!(to_md(&b), src);
        // `clean` (note qui passe en Markdown) garde l'état, et un .txt « ◐ » n'est pas pris pour du Markdown
        let mut c = b.clone();
        clean(&mut c);
        assert_eq!(c, b);
        assert_eq!(detect("◐ a\n- b\n- c\n"), Some(false));
    }

    #[test]
    fn taches_et_images() {
        let src = "- [ ] À faire 📅 2026-12-20\r\n- [x] **Fait**\r\n- [ ]\r\n- une puce\r\n![](images/chat.png)\r\n![Un chat|320](images/chat.png)\r\n![](<images/mon chat (2).png>)\r\n![[photo.jpg]]\r\n![[photo.jpg|200]]\r\n![[photo.jpg|Mon alt]]\r\n![[Autre note]]\r\nTexte ![](a.png) au milieu\r\n";
        let b = from_md(src);
        assert_eq!((b[0].kind, b[0].checked), (Kind::Task, false));
        assert_eq!(txt::plain_text(&b[..1]), "À faire 📅 2026-12-20");
        assert_eq!((b[1].kind, b[1].checked, b[1].runs[0].b), (Kind::Task, true, true));
        assert_eq!((b[2].kind, b[2].runs.len()), (Kind::Task, 0));
        assert_eq!(b[3].kind, Kind::Ul);
        assert_eq!((b[4].kind, b[4].img.as_deref()), (Kind::Img, Some("images/chat.png")));
        assert_eq!((b[5].width, b[5].alt.as_deref()), (Some(320), Some("Un chat")));
        assert_eq!(b[6].img.as_deref(), Some("images/mon chat (2).png"));
        assert_eq!((b[7].kind, b[7].src.as_deref()), (Kind::Img, Some("md:embed")));
        assert_eq!(b[8].width, Some(200));
        assert_eq!(b[9].alt.as_deref(), Some("Mon alt"));
        assert_eq!(b[10].kind, Kind::P, "![[Note]] n'est pas une image");
        assert_eq!(b[11].kind, Kind::P);
        assert_eq!(to_md(&b), src);
        // une image collée dans une note qui passe en Markdown
        let mut blocks = vec![Block { kind: Kind::Img, align: Align::Center, img: Some("images/x.png".into()), width: Some(100), ..Default::default() }];
        clean(&mut blocks);
        assert_eq!(to_md(&blocks), "![|100](images/x.png)\r\n");
        assert_eq!(from_md(&to_md(&blocks)), blocks);
    }
}

#[cfg(test)]
/// Un petit coffre Obsidian réaliste : chaque note relue puis réécrite doit rester
/// identique, octet pour octet (en-tête YAML, rappels, commentaires, #tags, ==texte==,
/// liens [[Note#Titre]], notes de bas de page, LaTeX, sous-listes, tableaux alignés, fins de ligne Unix).
mod coffre_obsidian {
    use super::*;

    pub const COFFRE: [(&str, &str); 10] = [
        (
            "Accueil.md",
            "---\ntags:\n  - accueil\n  - index\naliases: [Début, Sommaire]\ncreated: 2026-12-01T09:30\n---\n# Bienvenue dans le coffre\n\nCe coffre regroupe mes #notes et mes #projets/2026.\n\n> [!note] À lire d'abord\n> Les liens comme [[Projets/Plan de lancement|le plan]] ouvrent la bonne note.\n>\n> Voir aussi [[Méthode#Principes]] et [[Lectures^citation-1]].\n\n## Raccourcis\n\n- [[Journal/2026-12-16]]\n- [[Recettes/Pâte à crêpes]]\n\t- [[Recettes/Sauce tomate|sauce]]\n\t- Penser aux ==courses== du week-end\n- [[Mathématiques]]\n\n%% À faire : ranger les vieilles notes %%\n",
        ),
        (
            "Méthode.md",
            "---\ntype: méthode\nstatus: en cours\n---\n\n# Méthode\n\n## Principes\n\n1. Une idée par note.\n2. Relier plutôt que classer : [[Accueil]].\n3. Écrire avec ses mots[^1].\n\n> [!tip]- Astuce repliée\n> Tape `[[` pour chercher une note, et `#` pour un tag.\n\n> [!warning] Attention\n> Ne pas mettre de `|` dans un nom de note.\n\n[^1]: Voir *How to Take Smart Notes*, chapitre 2.\n",
        ),
        (
            "Mathématiques.md",
            "---\ncours: maths\n---\n# Mathématiques\n\nLa formule d'Euler $e^{i\\pi} + 1 = 0$ et l'aire $A = \\pi r^2$.\nUne somme : $\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$, et 3 $ à 5 $ ne sont pas des formules.\n\n$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$\n\n$$\n\\begin{aligned}\na &= b_1 + c_2 \\\\\n  &= \\{x \\mid x > 0\\}\n\\end{aligned}\n$$\n\nEn ligne : $$E = mc^2$$ aussi.\n\n%%\nCommentaire sur plusieurs lignes :\n*rien* ici n'est _affiché_ dans Obsidian.\n%%\n",
        ),
        (
            "Lectures.md",
            "# Lectures\n\n| Titre | Auteur | Note |\n|:------|:------:|-----:|\n| Dune | Herbert | 5 |\n| [[Fondation]] | Asimov | 4 |\n\n> « Il faut imaginer Sisyphe heureux. » ^citation-1\n\n- Liste de lecture #livres/à-lire\n    - *L'Étranger* (Camus)\n    - **La Peste**, à relire\n        - chapitre 1 \n- Fini : 12 livres en 2026",
        ),
        (
            "Journal/2026-12-16.md",
            "---\ndate: 2026-12-16\nhumeur: 😊\n---\n# Mercredi 16 décembre\n\n## Matin\n\nRéunion avec l'équipe à 9 h 30, voir [[Projets/Plan de lancement#Étapes]].\nCalcul rapide : 2 * 3 = 6 et 10 % de remise, snake_case et nom_de_fichier_v2_ restent tels quels.\n\n## Soir\n\n- Sport : 30 min\n- Lecture : [[Lectures#Lectures|mes lectures]]\n\nhttps://obsidian.md/help et https://fr.wikipedia.org/wiki/Markdown_(langage) à lire.\n",
        ),
        (
            "Projets/Plan de lancement.md",
            "---\nprojet: lancement\néchéance: 2027-01-15\nresponsables:\n  - Alice\n  - Bob\n---\n# Plan de lancement\n\n> [!info] Résumé\n> Lancer la version 2 avant la fin de janvier.\n> > Citation imbriquée\n\n## Étapes\n\n1. Préparer la maquette\n2. Tester avec 5 personnes\n    1. Recruter\n    2. Observer\n3. Publier\n\n## Suivi\n\n| Étape | État |\n| --- | --- |\n| Maquette | ✅ |\n| Tests | ⏳ |\n\n```dataview\nTABLE échéance FROM #projets\n```\n\nDernière mise à jour : 16/12. ^suivi\n",
        ),
        (
            "Recettes/Pâte à crêpes.md",
            "---\ntags: [recette, dessert]\nportions: 4\n---\n# Pâte à crêpes\n\n## Ingrédients\n\n- 250 g de farine\n- 4 œufs\n- 50 cl de lait\n\n## Préparation\n\n1. Mélanger la farine et les œufs.\n2. Ajouter le lait *petit à petit*.\n3. Laisser reposer 1 h.\n\n> [!quote] Grand-mère\n> « La première crêpe est toujours ratée. »\n\nAvec la [[Recettes/Sauce tomate]] ? Non ! ==Jamais== 😄",
        ),
        (
            "Recettes/Sauce tomate.md",
            "# Sauce tomate\n\n#recette #salé\n\n- 1 kg de tomates\n- 2 gousses d'ail\n- Huile d'olive (3 c. à s.)\n\n5. Commencer au numéro 5\n6. puis 6\n\n1. Nouvelle liste\n\n3. Liste lâche qui reprend à 3\n\nTemps : ~45 min. Coût : 4,50 €.\n",
        ),
        (
            "Brouillons/Idées.md",
            "%% brouillon %%\n# Idées en vrac\n\n- Une appli qui relie les notes [[Accueil|comme ici]]\n- Un \\*vrai\\* astérisque et un \\_tiret bas\\_ échappés\n- Un lien [Obsidian](https://obsidian.md) et <https://notes.example.org>\n- Le tag #idée/appli et l'ancre [[#Idées en vrac]]\n\n---\n\nTexte après la ligne. Footnote en ligne^[une note directe].\n",
        ),
        (
            "Fondation.md",
            "---\n---\n# Fondation\n\nNote presque vide, avec un en-tête YAML vide.\n\n> [!example]+ Exemple dépliable\n> Contenu\n",
        ),
    ];

    #[test]
    fn coffre_relu_et_reecrit_sans_difference() {
        assert!(COFFRE.len() >= 8);
        for (name, text) in COFFRE {
            let blocks = from_md(text);
            assert_eq!(to_md_like(&blocks, text), text, "{name} : réécrit différemment");
            // comme dans l'appli : blocs passés par l'interface (JSON), nettoyés, réécrits
            let mut again: Vec<Block> = serde_json::from_str(&serde_json::to_string(&blocks).unwrap()).unwrap();
            clean(&mut again);
            assert_eq!(to_md_like(&again, text), text, "{name} : après nettoyage");
            // et en CRLF, comme une note créée par Notes
            let crlf = text.replace('\n', "\r\n");
            assert_eq!(to_md_like(&from_md(&crlf), &crlf), crlf, "{name} : CRLF");
        }
    }

    #[test]
    fn elements_obsidian_reconnus() {
        let b = from_md(COFFRE[0].1);
        // en-tête YAML : lignes non modifiables, gardées telles quelles
        assert_eq!(b.iter().take_while(|b| b.src.as_deref() == Some("md:front")).count(), 7);
        assert!(b[0].lock && b[6].lock);
        // rappel : citation dont le texte commence par [!note]
        assert!(b.iter().any(|x| x.src.as_deref() == Some("md:quote") && txt::plain_text(std::slice::from_ref(x)) == "[!note] À lire d'abord"));
        // ==texte== : du texte, sans surlignage
        assert!(b.iter().any(|x| x.runs.iter().any(|r| r.text.contains("==courses==") && r.color.is_none())));
        // sous-liste : retrait gardé
        assert!(b.iter().any(|x| x.kind == Kind::Ul && x.src.as_deref() == Some("md:li:t")));
        // liens vers un titre, un bloc, un dossier
        let links: Vec<&str> = b.iter().flat_map(|x| x.runs.iter()).filter_map(|r| r.link.as_deref()).collect();
        for l in ["wiki:Projets/Plan de lancement", "wiki:Méthode#Principes", "wiki:Lectures^citation-1"] {
            assert!(links.contains(&l), "{l} absent de {links:?}");
        }
        // commentaire %% en ligne : texte gardé
        assert!(b.iter().any(|x| txt::plain_text(std::slice::from_ref(x)) == "%% À faire : ranger les vieilles notes %%"));
        // LaTeX : rien n'est interprété ($…$, $$ sur plusieurs lignes)
        let m = from_md(COFFRE[2].1);
        assert!(m.iter().any(|x| x.runs.iter().any(|r| r.text.contains("$\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$") && !r.i)));
        assert_eq!(m.iter().filter(|x| x.src.as_deref() == Some("md:math")).count(), 3 + 6);
        assert_eq!(m.iter().filter(|x| x.src.as_deref() == Some("md:comment")).count(), 4);
        // tableau aligné : lignes d'origine gardées
        let l = from_md(COFFRE[3].1);
        assert!(l.iter().any(|x| x.kind == Kind::Table && x.src.as_deref().is_some_and(|s| s.starts_with("md:table:"))));
    }

    /// Pour l'essai de l'interface : `NOTES_COFFRE_JSON=fichier.json cargo test coffre_vers_json -- --ignored`
    /// écrit `{ nom: { text, blocks } }` pour chaque note du coffre.
    #[test]
    #[ignore]
    fn coffre_vers_json() {
        let Ok(path) = std::env::var("NOTES_COFFRE_JSON") else { return };
        let map: serde_json::Map<String, serde_json::Value> =
            COFFRE.iter().map(|(n, t)| (n.to_string(), serde_json::json!({ "text": t, "blocks": from_md(t) }))).collect();
        std::fs::write(path, serde_json::to_string(&map).unwrap()).unwrap();
    }

    /// Blocs relus par l'interface (`domToBlocks` après affichage) : `NOTES_COFFRE_UI=fichier.json
    /// cargo test coffre_depuis_l_interface -- --ignored` ; chaque note doit être réécrite à l'identique.
    #[test]
    #[ignore]
    fn coffre_depuis_l_interface() {
        let Ok(path) = std::env::var("NOTES_COFFRE_UI") else { return };
        let ui: std::collections::HashMap<String, Vec<Block>> = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        assert_eq!(ui.len(), COFFRE.len());
        for (name, text) in COFFRE {
            let mut blocks = ui[name].clone();
            clean(&mut blocks);
            assert_eq!(to_md_like(&blocks, text), text, "{name} : différent après l'interface");
        }
    }

    #[test]
    fn modifier_une_note_obsidian() {
        // une ligne modifiée : le reste du fichier ne bouge pas
        let text = COFFRE[1].1;
        let mut b = from_md(text);
        let i = b.iter().position(|x| txt::plain_text(std::slice::from_ref(x)) == "Une idée par note.").unwrap();
        b[i].runs[0].text = "Une seule idée par note.".into();
        assert_eq!(to_md_like(&b, text), text.replace("1. Une idée par note.", "1. Une seule idée par note."));
        // tableau aligné modifié : alignements gardés
        let text = COFFRE[3].1;
        let mut b = from_md(text);
        let t = b.iter_mut().find(|x| x.kind == Kind::Table).unwrap();
        t.rows[1][2] = vec![Run { text: "4".into(), ..Default::default() }];
        let out = to_md_like(&b, text);
        assert!(out.contains("| Titre | Auteur | Note |\n|:------|:------:|-----:|\n| Dune | Herbert | 4 |\n"), "{out}");
        // nouvel élément de sous-liste (même retrait) : numérotation suivie
        let text = "1. a\n\t1. b\n2. c\n";
        let mut b = from_md(text);
        let mut extra = b[1].clone();
        extra.runs[0].text = "b2".into();
        b.insert(2, extra);
        assert_eq!(to_md_like(&b, text), "1. a\n\t1. b\n\t2. b2\n2. c\n");
    }
}
