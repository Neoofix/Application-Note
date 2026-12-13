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
fn escape(out: &mut String, text: &str, in_cell: bool) {
    let chars: Vec<char> = text.chars().collect();
    for (i, &c) in chars.iter().enumerate() {
        let prev = i.checked_sub(1).map(|p| chars[p]);
        let next = chars.get(i + 1).copied();
        match c {
            '*' | '`' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            '_' if !(prev.is_some_and(char::is_alphanumeric) && next.is_some_and(char::is_alphanumeric)) => out.push_str("\\_"),
            '[' if next == Some('[') || chars[i + 1..].contains(&']') => out.push_str("\\["),
            '<' if next.is_some_and(|n| n.is_ascii_alphabetic() || n == '/') => out.push_str("\\<"),
            '|' if in_cell => out.push_str("\\|"),
            _ => out.push(c),
        }
    }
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

fn write_runs(runs: &[Run], in_cell: bool, heading: bool) -> String {
    let mut out = String::new();
    for r in runs.iter().filter(|r| !r.text.is_empty()) {
        let mut body = String::new();
        if is_code_font(r.font.as_deref()) {
            let ticks = if r.text.contains('`') { "`` " } else { "`" };
            let close = if ticks.len() > 1 { " ``" } else { "`" };
            body.push_str(&r.text.replace('\n', " "));
            let mut wrapped = String::new();
            wrap(&mut wrapped, &body, ticks, close);
            body = wrapped;
        } else if let Some(t) = txt::wiki_target(r.link.as_deref()) {
            body = txt::wiki_text(t, &r.text);
        } else {
            escape(&mut body, &r.text, in_cell);
        }
        let marks = match (r.b && !heading, r.i) {
            (true, true) => "***",
            (true, false) => "**",
            (false, true) => "*",
            _ => "",
        };
        let mut styled = String::new();
        wrap(&mut styled, &body, marks, marks);
        match r.link.as_deref().filter(|l| !l.starts_with("wiki:")) {
            Some(l) => {
                let l = l.replace(' ', "%20").replace(')', "%29");
                out.push_str(&format!("[{}]({l})", styled.trim()));
            }
            None => out.push_str(&styled),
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
            _ => {
                n = 0;
                if let Some(l) = h {
                    line.push_str(&"#".repeat(l));
                    line.push(' ');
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
                let code = if ticks > 1 { code.trim() } else { code };
                runs.push(Run { text: code.to_string(), font: Some(CODE_FONT.into()), ..st.clone() });
                i += ticks * 2 + end;
                continue;
            }
        } else if rest.starts_with("[[") {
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
    for (i, c) in rest.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        match c {
            '\\' => escaped = true,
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
                    tb.rows.push(cells.iter().map(|c| parse_inline(c)).collect());
                }
            } else {
                blocks.push(Block { kind: Kind::Table, rows: vec![cells.iter().map(|c| parse_inline(c)).collect()], ..Default::default() });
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
            let mut runs = parse_inline(t[hashes..].trim().trim_end_matches(" #").trim_end_matches('#').trim_end());
            for r in &mut runs {
                r.size = Some(size);
                r.b = true;
            }
            blocks.push(Block { runs, ..Default::default() });
            continue;
        }
        if let Some(q) = t.strip_prefix('>') {
            let q = q.strip_prefix(' ').unwrap_or(q);
            blocks.push(Block { runs: parse_inline(q), src: Some("md:quote".into()), ..Default::default() });
            continue;
        }
        if let Some((kind, rest)) = list_item(t) {
            // case à cocher : texte « [ ] » gardé tel quel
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
        assert_eq!(txt::plain_text(&back), "# pas un titre * ni [ceci] _x_\n2. pas une liste\n[ ] tâche");
        assert_eq!(back[0].kind, Kind::P);
        assert_eq!(back[1].kind, Kind::P);
    }

    #[test]
    fn espaces_hors_des_marqueurs() {
        let blocks = vec![Block { runs: vec![r("a"), Run { text: " gras ".into(), b: true, ..Default::default() }, r("b")], ..Default::default() }];
        assert_eq!(to_md(&blocks), "a **gras** b\r\n");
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
