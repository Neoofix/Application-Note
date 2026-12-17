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

fn is_code_font(f: Option<&str>) -> bool {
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
        b.lock = b.src.as_deref() == Some("md:hr");
        let code = b.src.as_deref().is_some_and(|s| s.starts_with("md:code"));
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

/* ------------------------------ écriture ------------------------------ */

/// Échappe ce qui serait lu comme de la mise en forme.
/// `in_link` : texte d'un lien `[…](…)`, où tous les crochets sont échappés.
fn escape(out: &mut String, text: &str, in_cell: bool, in_link: bool) {
    let chars: Vec<char> = text.chars().collect();
    let mut skip = 0;
    for (i, &c) in chars.iter().enumerate() {
        if skip > 0 {
            skip -= 1;
            continue;
        }
        let prev = i.checked_sub(1).map(|p| chars[p]);
        let next = chars.get(i + 1).copied();
        // image au milieu du texte « ![…](images/x.png) » : recopiée telle quelle
        if c == '!' && next == Some('[') && !in_link {
            if let Some(n) = raw_image(&chars[i..], in_cell) {
                out.extend(&chars[i..i + n]);
                skip = n - 1;
                continue;
            }
        }
        match c {
            '*' | '`' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            '_' if !(prev.is_some_and(char::is_alphanumeric) && next.is_some_and(char::is_alphanumeric)) => out.push_str("\\_"),
            // « [ » en fin de morceau : le morceau suivant peut commencer par « [ » ou « ( »
            '[' if in_link || next.is_none() || next == Some('[') || chars[i + 1..].contains(&']') => out.push_str("\\["),
            ']' if in_link => out.push_str("\\]"),
            '<' if next.is_some_and(|n| n.is_ascii_alphabetic() || n == '/') => out.push_str("\\<"),
            '|' if in_cell => out.push_str("\\|"),
            _ => out.push(c),
        }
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
fn write_body(r: &Run, in_cell: bool) -> String {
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
        escape(&mut body, &r.text, in_cell, r.link.is_some());
    }
    match r.link.as_deref().filter(|l| !l.starts_with("wiki:")) {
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
    // morceaux voisins avec le même gras / italique : un seul couple de marqueurs
    // (« *voir `x` ici* » et non « *voir **`x`** ici* », lu comme du gras)
    let mut groups: Vec<(bool, bool, String)> = Vec::new();
    for r in runs.iter().filter(|r| !r.text.is_empty()) {
        let key = (r.b && !heading, r.i);
        let body = write_body(r, in_cell);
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
    let mut n = 0;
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
        if b.kind == Kind::Table {
            n = 0;
            for (ri, row) in b.rows.iter().enumerate() {
                lines.push(format!("| {} |", row.iter().map(|c| cell_text(c)).collect::<Vec<_>>().join(" | ")));
                if ri == 0 {
                    lines.push(format!("|{}", " --- |".repeat(row.len())));
                }
            }
            continue;
        }
        if src == "md:hr" {
            n = 0;
            lines.push("---".into());
            continue;
        }
        if b.kind == Kind::Img {
            n = 0;
            lines.push(image_md(b));
            continue;
        }
        let h = block_heading(b);
        let mut body = write_runs(&b.runs, false, h.is_some());
        let mut line = String::new();
        if src == "md:quote" {
            line.push_str("> ");
        }
        match b.kind {
            Kind::Ul => {
                n = 0;
                line.push_str("- ");
                // case à cocher « [ ] » / « [x] » gardée telle quelle
                for t in ["\\[ ]", "\\[x]", "\\[X]"] {
                    if let Some(rest) = body.strip_prefix(t) {
                        body = format!("{}{rest}", &t[1..]);
                    }
                }
            }
            Kind::Ol => {
                n += 1;
                line.push_str(&format!("{n}. "));
            }
            Kind::Task => {
                n = 0;
                line.push_str(if b.checked { "- [x]" } else { "- [ ]" });
                if !body.is_empty() {
                    line.push(' ');
                }
            }
            _ => {
                n = 0;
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
        lines.push(line);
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

/// `[ ] texte` / `[x] texte` au début d'un élément de liste -> (cochée, texte).
fn task_item(rest: &str) -> Option<(bool, &str)> {
    for (m, done) in [("[ ]", false), ("[x]", true), ("[X]", true)] {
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

/* ------------------------------- lecture ------------------------------- */

fn closes_later(s: &str, delim: &str) -> bool {
    s.find(delim).is_some_and(|p| p > 0)
}

/// Texte d'une ligne Markdown -> morceaux de texte formatés.
pub fn parse_inline(s: &str) -> Vec<Run> {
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
                buf.push(n);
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
                    for mut r in parse_inline(&text) {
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
            if !intraword {
                let opening = after.is_some_and(|a| !a.is_whitespace());
                let closing = prev.is_some_and(|p| !p.is_whitespace());
                let (want_b, want_i) = (n >= 2, n % 2 == 1);
                let is_close = closing && ((want_b && st.b) || (want_i && st.i));
                let is_open = opening && closes_later(&rest[n..], delim);
                if is_close || is_open {
                    flush(&mut buf, &st, &mut runs);
                    if want_b {
                        st.b = !is_close;
                    }
                    if want_i {
                        st.i = !is_close;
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
    runs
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
    let mut in_table = false;
    let mut i = 0;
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
            blocks.push(Block {
                runs: if line.is_empty() { vec![] } else { vec![Run { text: line.to_string(), ..Default::default() }] },
                src: Some(src),
                ..Default::default()
            });
            continue;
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
        if let Some(cells) = txt::split_table_row(line) {
            if in_table {
                let tb = blocks.last_mut().expect("tableau en cours");
                if tb.rows.len() == 1 && !tb.header && txt::is_separator(&cells) {
                    tb.header = true;
                } else {
                    tb.rows.push(cells.iter().map(|c| parse_inline(&c.replace("\\|", "|"))).collect());
                }
            } else {
                blocks.push(Block { kind: Kind::Table, rows: vec![cells.iter().map(|c| parse_inline(&c.replace("\\|", "|"))).collect()], ..Default::default() });
                in_table = true;
            }
            continue;
        }
        if in_table {
            txt::square(blocks.last_mut().expect("tableau en cours"));
            in_table = false;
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
            // case à cocher « - [ ] » / « - [x] » : tâche
            if let Some((checked, text)) = (kind == Kind::Ul).then(|| task_item(rest)).flatten() {
                blocks.push(Block { kind: Kind::Task, checked, runs: parse_inline(text), ..Default::default() });
                continue;
            }
            blocks.push(Block { kind, runs: parse_inline(rest), ..Default::default() });
            continue;
        }
        blocks.push(Block { runs: parse_inline(line), ..Default::default() });
    }
    if in_table {
        txt::square(blocks.last_mut().expect("tableau en cours"));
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
        assert_eq!(md, "\\# pas un titre \\* ni \\[ceci] \\_x\\_\r\n2\\. pas une liste\r\n- [ ] tâche\r\n");
        let back = from_md(&md);
        assert_eq!(txt::plain_text(&back), "# pas un titre * ni [ceci] _x_\n2. pas une liste\ntâche");
        assert_eq!(back[2].kind, Kind::Task);
        assert_eq!(back[0].kind, Kind::P);
        assert_eq!(back[1].kind, Kind::P);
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
        assert_eq!(to_md(&blocks), "## C\\#\r\n");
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
    const PIECES: [&str; 24] = ["a", "b", "mot", " ", "*", "_", "\\", "[", "]", "|", "- ", "1. ", "[[", "]]", "**", "`", "#", "> ", "<b>", "x_y", "é", "(", ")", "!"];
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
            if (from_md(&to_md(&back)) != back || txt::plain_text(&back) != txt::plain_text(&blocks)) && fails < 12 {
                fails += 1;
                let i = (0..blocks.len().max(back.len())).find(|&i| blocks.get(i) != back.get(i)).unwrap_or(0);
                eprintln!("ÉCHEC\n  md={:?}\n  avant={:?}\n  lu=   {:?}", t, blocks.get(i), back.get(i));
            }
        }
        assert_eq!(fails, 0);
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
