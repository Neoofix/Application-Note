//! Conversion entre le contenu d'une note (blocs + morceaux de texte formatés)
//! et le format `.txt` lisible dans n'importe quel éditeur.
//!
//! Format d'une ligne :
//!   [CENTRE] / [DROITE]      alignement (en début de ligne)
//!   "• " / "1. "              liste à puces / liste numérotée
//!   **gras**  *italique*  __souligné__
//!   [COULEUR:#ff0000]texte[/COULEUR]
//!   [TAILLE:24]texte[/TAILLE]
//!   [POLICE:Georgia]texte[/POLICE]
//!   [LIEN:https://exemple.fr]texte[/LIEN]
//!   | a | b |                tableau (une ligne par rangée, `| --- |` sous l'en-tête)
//!   "☐ " / "◐ " / "☑ "       tâche à faire / en cours / faite (échéance dans le texte : `📅 2026-12-20`)
//!   [IMAGE:images/x.png|320] image seule sur sa ligne (chemin relatif au dossier de la note,
//!                            largeur en pixels facultative)
//!   \*  \_  \[  \|  \\        caractères littéraux

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Run {
    pub text: String,
    pub b: bool,
    pub i: bool,
    pub u: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub font: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
}

impl Run {
    pub fn same_style(&self, o: &Run) -> bool {
        self.b == o.b
            && self.i == o.i
            && self.u == o.u
            && self.color == o.color
            && self.size == o.size
            && self.font == o.font
            && self.link == o.link
    }
    fn style_only(&self) -> Run {
        Run { text: String::new(), ..self.clone() }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    P,
    Ul,
    Ol,
    Table,
    /// Tâche (case à cocher), voir `Block::checked`.
    Task,
    /// Image, voir `Block::img`.
    Img,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Block {
    pub kind: Kind,
    pub align: Align,
    pub runs: Vec<Run>,
    /// Tableau : rangées -> cellules -> morceaux de texte.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rows: Vec<Vec<Vec<Run>>>,
    /// Tableau : la première rangée est un en-tête.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub header: bool,
    /// Documents Office : élément d'origine (paragraphe, tableau, diapositive…)
    /// pour recopier tel quel ce qui n'a pas été modifié.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub src: Option<String>,
    /// Contenu spécial (image, champ, équation…) affiché mais non modifiable.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub lock: bool,
    /// Tâche : cochée.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub checked: bool,
    /// Tâche : en cours (`- [/]` en Markdown, `◐` en .txt) ; jamais en même temps que `checked`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub doing: bool,
    /// Image : chemin relatif au dossier du fichier de la note (séparateur `/`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub img: Option<String>,
    /// Image : largeur affichée en pixels (sinon taille naturelle, limitée à la page).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    /// Image : texte de remplacement (Markdown `![texte](…)`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alt: Option<String>,
}

impl Block {
    /// Même contenu visible (sans tenir compte de `src`).
    pub fn same_content(&self, o: &Block) -> bool {
        self.kind == o.kind
            && self.align == o.align
            && self.runs == o.runs
            && self.rows == o.rows
            && self.checked == o.checked
            && self.doing == o.doing
            && self.img == o.img
            && self.width == o.width
            && self.alt == o.alt
    }
}

/// Chemin d'image acceptable dans une note : pas de retour à la ligne ni de `]` / `|`
/// (ils casseraient `[IMAGE:…]` et `![[…]]`), 1 000 caractères au plus.
pub fn clean_image_path(p: &str) -> Option<String> {
    let p = p.trim();
    (!p.is_empty() && p.chars().count() <= 1000 && !p.chars().any(|c| c.is_control() || matches!(c, ']' | '[' | '|')))
        .then(|| p.to_string())
}

/// Largeur d'image acceptée (pixels).
pub fn clean_width(w: Option<u32>) -> Option<u32> {
    w.filter(|w| (16..=4000).contains(w))
}

fn clean_alt(a: &str) -> Option<String> {
    let a: String = a.chars().filter(|c| !c.is_control() && !matches!(c, '[' | ']' | '|')).take(200).collect();
    let a = a.trim();
    (!a.is_empty()).then(|| a.to_string())
}

/// Documents Office : les tâches deviennent des lignes « ☐ … » / « ◐ … » / « ☑ … »
/// et les images de Notes une ligne « [Image : chemin] » (Notes ne les insère pas dans le document).
pub fn for_office(blocks: &[Block]) -> Vec<Block> {
    blocks
        .iter()
        .map(|b| match b.kind {
            Kind::Task => {
                let mut runs = vec![Run { text: format!("{} ", task_mark(b)), ..Default::default() }];
                runs.extend(b.runs.iter().cloned());
                Block { kind: Kind::P, runs, checked: false, doing: false, ..b.clone() }
            }
            Kind::Img => Block {
                align: b.align,
                runs: vec![Run { text: format!("[Image : {}]", b.img.as_deref().unwrap_or("")), ..Default::default() }],
                ..Default::default()
            },
            _ => b.clone(),
        })
        .collect()
}

/// Nettoie les valeurs venant de l'interface (couleurs, tailles, polices).
pub fn sanitize_blocks(blocks: &mut [Block]) {
    for b in blocks.iter_mut() {
        b.src = b.src.take().filter(|s| s.len() <= 40 && s.chars().all(|c| c.is_ascii_alphanumeric() || ":.-".contains(c)));
        sanitize_runs(&mut b.runs);
        if b.kind != Kind::Task {
            b.checked = false;
            b.doing = false;
        }
        b.doing &= !b.checked;
        if b.kind == Kind::Img {
            b.img = b.img.as_deref().and_then(clean_image_path);
            b.width = clean_width(b.width);
            b.alt = b.alt.as_deref().and_then(clean_alt);
            b.runs.clear();
            b.rows.clear();
            b.header = false;
            b.lock = false;
            if b.img.is_none() {
                *b = Block::default();
            }
            continue;
        }
        b.img = None;
        b.width = None;
        b.alt = None;
        if b.kind == Kind::Table {
            b.runs.clear();
            for row in &mut b.rows {
                for cell in row.iter_mut() {
                    sanitize_runs(cell);
                    for r in cell.iter_mut() {
                        r.text = r.text.replace('\t', " ");
                    }
                }
            }
            b.rows.retain(|r| !r.is_empty());
            let cols = b.rows.iter().map(Vec::len).max().unwrap_or(0);
            for row in &mut b.rows {
                row.resize_with(cols, Vec::new);
            }
            if b.rows.is_empty() {
                *b = Block::default();
            }
        } else {
            b.rows.clear();
            b.header = false;
        }
    }
}

fn sanitize_runs(runs: &mut Vec<Run>) {
    for r in runs.iter_mut() {
        r.text = r.text.replace(['\r', '\n', '\u{200B}'], "");
        r.color = r.color.as_deref().and_then(normalize_color);
        r.size = r.size.filter(|s| (6..=200).contains(s));
        r.font = r
            .font
            .as_deref()
            .map(|f| f.replace(['[', ']', '"', '\'', '|'], "").trim().to_string())
            .filter(|f| !f.is_empty() && f.len() <= 60);
        r.link = r.link.as_deref().and_then(normalize_link);
    }
    runs.retain(|r| !r.text.is_empty());
}

/// Adresse de lien sûre : http(s), mailto ou « www.… » (complété en https://).
/// Les caractères qui gêneraient le format .txt sont encodés (%5D…).
pub fn normalize_link(url: &str) -> Option<String> {
    let url = url.trim();
    if let Some(name) = url.strip_prefix("wiki:") {
        return wiki_name(name).map(|n| format!("wiki:{n}"));
    }
    let lower = url.to_ascii_lowercase();
    let full = if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") {
        url.to_string()
    } else if lower.starts_with("www.") {
        format!("https://{url}")
    } else {
        return None;
    };
    let mut out = String::with_capacity(full.len());
    for c in full.chars() {
        match c {
            '[' => out.push_str("%5B"),
            ']' => out.push_str("%5D"),
            '|' => out.push_str("%7C"),
            ' ' => out.push_str("%20"),
            '"' => out.push_str("%22"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    let after_scheme = out.split_once(':').map(|(_, r)| r.trim_start_matches('/')).unwrap_or("");
    (out.len() <= 2048 && !after_scheme.is_empty()).then_some(out)
}

/// Nom d'une note visé par un lien interne `[[Nom]]` (sans `[`, `]`, `|` ni retour à la ligne).
pub fn wiki_name(name: &str) -> Option<String> {
    let n: String = name.chars().filter(|c| !c.is_control() && !matches!(c, '[' | ']' | '|')).collect();
    let n = n.trim();
    (!n.is_empty() && n.chars().count() <= 200).then(|| n.to_string())
}

/// Lien interne : `wiki:Nom` -> Some("Nom").
pub fn wiki_target(link: Option<&str>) -> Option<&str> {
    link.and_then(|l| l.strip_prefix("wiki:"))
}

/// `[[Nom]]` ou `[[Nom|texte affiché]]` au début de `rest` -> (longueur, run).
pub fn parse_wiki(rest: &str, style: &Run) -> Option<(usize, Run)> {
    let inner_end = rest.strip_prefix("[[")?.find("]]")?;
    let inner = &rest[2..2 + inner_end];
    if inner.contains('\n') || inner.contains('[') {
        return None;
    }
    let (target, alias) = match inner.split_once('|') {
        // « [[Note\\|texte]] » : écriture d'Obsidian dans un tableau
        Some((t, a)) => (t.strip_suffix('\\').unwrap_or(t), Some(a.trim())),
        None => (inner, None),
    };
    let name = wiki_name(target)?;
    let text = alias.filter(|a| !a.is_empty()).unwrap_or(&name).to_string();
    Some((inner_end + 4, Run { text, link: Some(format!("wiki:{name}")), ..style.clone() }))
}

/// Texte écrit pour un lien interne.
pub fn wiki_text(target: &str, text: &str) -> String {
    if text == target {
        format!("[[{target}]]")
    } else {
        format!("[[{target}|{}]]", text.replace(['[', ']', '|'], ""))
    }
}

fn normalize_color(c: &str) -> Option<String> {
    let c = c.trim().trim_start_matches('#');
    let full = match c.len() {
        3 => c.chars().flat_map(|ch| [ch, ch]).collect::<String>(),
        6 => c.to_string(),
        _ => return None,
    };
    full.chars()
        .all(|ch| ch.is_ascii_hexdigit())
        .then(|| format!("#{}", full.to_ascii_lowercase()))
}

const TAGS: [&str; 13] = [
    "COULEUR:", "/COULEUR]", "TAILLE:", "/TAILLE]", "POLICE:", "/POLICE]", "CENTRE]", "DROITE]",
    "COLOR:", "/COLOR]", "LIEN:", "/LIEN]", "IMAGE:",
];

const TASK_OPEN: char = '☐';
const TASK_DONE: char = '☑';
const TASK_DOING: char = '◐';

/// Case d'une tâche : `☐` à faire, `◐` en cours, `☑` faite.
fn task_mark(b: &Block) -> char {
    match (b.checked, b.doing) {
        (true, _) => TASK_DONE,
        (_, true) => TASK_DOING,
        _ => TASK_OPEN,
    }
}

/// `[IMAGE:chemin]` ou `[IMAGE:chemin|largeur]` (toute la ligne).
pub(crate) fn parse_image_line(s: &str) -> Option<(String, Option<u32>)> {
    let inner = s.trim_end().strip_prefix("[IMAGE:")?.strip_suffix(']')?;
    let (path, width) = match inner.split_once('|') {
        Some((p, w)) => (p, Some(clean_width(Some(w.trim().parse().ok()?))?)),
        None => (inner, None),
    };
    Some((clean_image_path(path)?, width))
}

/// `in_cell` : dans une cellule de tableau, « | » est échappé.
fn escape_into(out: &mut String, text: &str, in_cell: bool) {
    let chars: Vec<char> = text.chars().collect();
    for (idx, &c) in chars.iter().enumerate() {
        match c {
            '*' => out.push_str("\\*"),
            '_' => {
                let prev = idx.checked_sub(1).map(|p| chars[p]);
                let next = chars.get(idx + 1).copied();
                // un "_" seul au milieu d'un mot (nom_de_fichier) reste lisible
                if idx == 0 || next.is_none() || prev == Some('_') || next == Some('_') {
                    out.push_str("\\_");
                } else {
                    out.push('_');
                }
            }
            '\\' => {
                let next = chars.get(idx + 1).copied();
                if next.is_none() || matches!(next, Some('*' | '_' | '[' | '\\' | '|')) {
                    out.push_str("\\\\");
                } else {
                    out.push('\\');
                }
            }
            '[' => {
                let rest: String = chars[idx + 1..].iter().take(10).collect();
                // « [[ » serait lu comme un lien vers une note ; un « [ » en fin de morceau
                // peut être suivi d'un marqueur ([COULEUR:…]) ou d'un autre « [ »
                if rest.is_empty() || rest.starts_with('[') || TAGS.iter().any(|t| rest.starts_with(t)) {
                    out.push_str("\\[");
                } else {
                    out.push('[');
                }
            }
            '|' if in_cell => out.push_str("\\|"),
            _ => out.push(c),
        }
    }
}

fn write_runs(out: &mut String, runs: &[Run], in_cell: bool) {
    let mut cur = Run::default();
    for r in runs.iter().filter(|r| !r.text.is_empty()) {
        // lien interne [[Note]] : écrit tel quel, les autres liens avec [LIEN:…]
        let wiki = wiki_target(r.link.as_deref());
        let r = &Run { link: if wiki.is_some() { None } else { r.link.clone() }, ..r.clone() };
        if cur.link != r.link {
            if cur.link.is_some() {
                out.push_str("[/LIEN]");
            }
            if let Some(l) = &r.link {
                out.push_str(&format!("[LIEN:{l}]"));
            }
        }
        if cur.font != r.font {
            if cur.font.is_some() {
                out.push_str("[/POLICE]");
            }
            if let Some(f) = &r.font {
                out.push_str(&format!("[POLICE:{f}]"));
            }
        }
        if cur.size != r.size {
            if cur.size.is_some() {
                out.push_str("[/TAILLE]");
            }
            if let Some(s) = r.size {
                out.push_str(&format!("[TAILLE:{s}]"));
            }
        }
        if cur.color != r.color {
            if cur.color.is_some() {
                out.push_str("[/COULEUR]");
            }
            if let Some(c) = &r.color {
                out.push_str(&format!("[COULEUR:{c}]"));
            }
        }
        if cur.u != r.u {
            out.push_str("__");
        }
        if cur.b != r.b {
            out.push_str("**");
        }
        if cur.i != r.i {
            out.push('*');
        }
        match wiki {
            // dans un tableau : « [[Note\|texte]] », comme Obsidian
            Some(t) if in_cell => out.push_str(&wiki_text(t, &r.text).replace('|', "\\|")),
            Some(t) => out.push_str(&wiki_text(t, &r.text)),
            None => escape_into(out, &r.text, in_cell),
        }
        cur = r.style_only();
    }
    if cur.i {
        out.push('*');
    }
    if cur.b {
        out.push_str("**");
    }
    if cur.u {
        out.push_str("__");
    }
    if cur.color.is_some() {
        out.push_str("[/COULEUR]");
    }
    if cur.size.is_some() {
        out.push_str("[/TAILLE]");
    }
    if cur.font.is_some() {
        out.push_str("[/POLICE]");
    }
    if cur.link.is_some() {
        out.push_str("[/LIEN]");
    }
}

fn looks_like_number_prefix(s: &str) -> Option<usize> {
    let digits = s.chars().take_while(|c| c.is_ascii_digit()).count();
    (digits > 0 && digits <= 4 && s[digits..].starts_with(". ")).then_some(digits + 2)
}

/// Blocs -> texte du fichier (lignes séparées par CRLF pour le Bloc-notes Windows).
pub fn to_txt(blocks: &[Block]) -> String {
    let mut lines = Vec::with_capacity(blocks.len());
    let mut n = 0;
    for b in blocks {
        if b.kind == Kind::Table {
            n = 0;
            for (ri, row) in b.rows.iter().enumerate() {
                let mut line = String::from("|");
                for cell in row {
                    let mut body = String::new();
                    write_runs(&mut body, cell, true);
                    line.push(' ');
                    line.push_str(&body);
                    line.push_str(" |");
                }
                lines.push(line);
                if ri == 0 && b.header {
                    lines.push(format!("|{}", " --- |".repeat(row.len())));
                }
            }
            continue;
        }
        let mut line = String::new();
        match b.align {
            Align::Center => line.push_str("[CENTRE] "),
            Align::Right => line.push_str("[DROITE] "),
            Align::Left => {}
        }
        if b.kind == Kind::Img {
            n = 0;
            let path = b.img.as_deref().unwrap_or("");
            match b.width {
                Some(w) => line.push_str(&format!("[IMAGE:{path}|{w}]")),
                None => line.push_str(&format!("[IMAGE:{path}]")),
            }
            lines.push(line);
            continue;
        }
        let mut body = String::new();
        write_runs(&mut body, &b.runs, false);
        match b.kind {
            Kind::Task => {
                n = 0;
                line.push(task_mark(b));
                line.push(' ');
            }
            Kind::Img => {}
            Kind::Ul => {
                n = 0;
                line.push_str("• ");
            }
            Kind::Ol => {
                n += 1;
                line.push_str(&format!("{n}. "));
            }
            Kind::P | Kind::Table => {
                n = 0;
                // « \ » devant « • », une case ou un chiffre serait pris pour l'échappement d'une liste
                let backslash = body.strip_prefix('\\').is_some_and(|r| r.starts_with(['•', TASK_OPEN, TASK_DOING, TASK_DONE, '☒']) || r.starts_with(|c: char| c.is_ascii_digit()));
                if body.starts_with("• ")
                    || body.starts_with('|')
                    || body.starts_with([TASK_OPEN, TASK_DOING, TASK_DONE, '☒'])
                    || looks_like_number_prefix(&body).is_some()
                    || backslash
                {
                    line.push('\\');
                }
            }
        }
        line.push_str(&body);
        lines.push(line);
    }
    let mut out = lines.join("\r\n");
    if !blocks.is_empty() {
        out.push_str("\r\n");
    }
    out
}

fn parse_tag(rest: &str) -> Option<(usize, Tag)> {
    let end = rest.find(']')?;
    let inner = &rest[1..end];
    let len = end + 1;
    let tag = match inner {
        "/COULEUR" | "/COLOR" => Tag::Color(None),
        "/TAILLE" => Tag::Size(None),
        "/POLICE" => Tag::Font(None),
        "/LIEN" => Tag::Link(None),
        "/BG" => Tag::Ignore,
        _ => {
            let (name, value) = inner.split_once(':')?;
            match name {
                "COULEUR" | "COLOR" => Tag::Color(Some(normalize_color(value)?)),
                "TAILLE" => Tag::Size(Some(value.trim().parse().ok().filter(|s| (6..=200).contains(s))?)),
                "POLICE" if !value.trim().is_empty() => Tag::Font(Some(value.trim().to_string())),
                "LIEN" => Tag::Link(Some(normalize_link(value)?)),
                "BG" => Tag::Ignore,
                _ => return None,
            }
        }
    };
    Some((len, tag))
}

enum Tag {
    Color(Option<String>),
    Size(Option<u32>),
    Font(Option<String>),
    Link(Option<String>),
    Ignore,
}

pub(crate) fn parse_inline(s: &str) -> Vec<Run> {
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
        if c == '\\' {
            if let Some(n) = rest[1..].chars().next().filter(|n| matches!(n, '*' | '_' | '[' | '\\' | '|')) {
                buf.push(n);
                i += 1 + n.len_utf8();
                continue;
            }
        } else if rest.starts_with("**") {
            flush(&mut buf, &st, &mut runs);
            st.b = !st.b;
            i += 2;
            continue;
        } else if rest.starts_with("__") {
            flush(&mut buf, &st, &mut runs);
            st.u = !st.u;
            i += 2;
            continue;
        } else if c == '*' {
            flush(&mut buf, &st, &mut runs);
            st.i = !st.i;
            i += 1;
            continue;
        } else if c == '[' && rest.starts_with("[[") {
            if let Some((len, run)) = parse_wiki(rest, &st) {
                flush(&mut buf, &st, &mut runs);
                runs.push(run);
                i += len;
                continue;
            }
        } else if c == '[' {
            if let Some((len, tag)) = parse_tag(rest) {
                flush(&mut buf, &st, &mut runs);
                match tag {
                    Tag::Color(v) => st.color = v,
                    Tag::Size(v) => st.size = v,
                    Tag::Font(v) => st.font = v,
                    Tag::Link(v) => st.link = v,
                    Tag::Ignore => {}
                }
                i += len;
                continue;
            }
        }
        buf.push(c);
        i += c.len_utf8();
    }
    flush(&mut buf, &st, &mut runs);
    runs
}

/// Texte du fichier -> blocs.
pub fn from_txt(text: &str) -> Vec<Block> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if text.is_empty() {
        return Vec::new();
    }
    let mut lines: Vec<&str> = text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();
    if lines.len() > 1 && lines.last() == Some(&"") {
        lines.pop();
    }
    let mut blocks: Vec<Block> = Vec::new();
    let mut in_table = false;
    for line in lines {
        if let Some(cells) = split_table_row(line) {
            if in_table {
                let t = blocks.last_mut().expect("tableau en cours");
                if t.rows.len() == 1 && !t.header && is_separator(&cells) {
                    t.header = true;
                } else {
                    t.rows.push(cells.iter().map(|c| parse_inline(c)).collect());
                }
            } else {
                blocks.push(Block {
                    kind: Kind::Table,
                    rows: vec![cells.iter().map(|c| parse_inline(c)).collect()],
                    ..Default::default()
                });
                in_table = true;
            }
            continue;
        }
        if in_table {
            square(blocks.last_mut().expect("tableau en cours"));
            in_table = false;
        }
        let mut rest = line;
        let mut align = Align::Left;
        for (tag, a) in [("[CENTRE]", Align::Center), ("[DROITE]", Align::Right)] {
            if let Some(r) = rest.strip_prefix(tag) {
                rest = r.strip_prefix(' ').unwrap_or(r);
                align = a;
            }
        }
        if let Some((img, width)) = parse_image_line(rest) {
            blocks.push(Block { kind: Kind::Img, align, img: Some(img), width, ..Default::default() });
            continue;
        }
        let mut kind = Kind::P;
        let (mut checked, mut doing) = (false, false);
        if let Some(r) = rest.strip_prefix("• ") {
            kind = Kind::Ul;
            rest = r;
        } else if let Some(c) = rest.chars().next().filter(|c| matches!(*c, TASK_OPEN | TASK_DOING | TASK_DONE | '☒')) {
            let r = &rest[c.len_utf8()..];
            // « ☐ texte », ou « ☐ » seul (espace de fin retirée par un autre éditeur)
            if r.is_empty() || r.starts_with(' ') {
                kind = Kind::Task;
                checked = matches!(c, TASK_DONE | '☒');
                doing = c == TASK_DOING;
                rest = r.strip_prefix(' ').unwrap_or(r);
            }
        } else if let Some(n) = looks_like_number_prefix(rest) {
            kind = Kind::Ol;
            rest = &rest[n..];
        } else if let Some(r) = rest.strip_prefix('\\') {
            if r.starts_with(['•', TASK_OPEN, TASK_DOING, TASK_DONE, '☒']) || r.starts_with(|c: char| c.is_ascii_digit()) {
                rest = r;
            }
        }
        blocks.push(Block { kind, align, checked, doing, runs: parse_inline(rest), ..Default::default() });
    }
    if in_table {
        square(blocks.last_mut().expect("tableau en cours"));
    }
    blocks
}

/// Toutes les rangées d'un tableau ont le même nombre de cellules.
pub(crate) fn square(t: &mut Block) {
    let cols = t.rows.iter().map(Vec::len).max().unwrap_or(0);
    for row in &mut t.rows {
        row.resize_with(cols, Vec::new);
    }
}

/// `| a | b |` -> ["a", "b"] ; None si la ligne n'est pas une rangée de tableau.
pub(crate) fn split_table_row(line: &str) -> Option<Vec<&str>> {
    let line = line.trim_end();
    if !line.starts_with('|') || line.len() < 2 {
        return None;
    }
    let mut cells = Vec::new();
    let mut start = 1;
    let mut escaped = false;
    let mut ended_on_pipe = false;
    for (i, c) in line.char_indices().skip(1) {
        ended_on_pipe = false;
        if escaped {
            escaped = false;
        } else if c == '\\' {
            escaped = true;
        } else if c == '|' {
            cells.push(line[start..i].trim());
            start = i + 1;
            ended_on_pipe = true;
        }
    }
    (ended_on_pipe && !cells.is_empty()).then_some(cells)
}

pub(crate) fn is_separator(cells: &[&str]) -> bool {
    cells.iter().all(|c| {
        let d = c.trim_matches(':');
        d.len() >= 3 && d.chars().all(|ch| ch == '-')
    })
}

/// Fichier texte « brut » (autre qu'un .txt) : aucune mise en forme, une ligne = un bloc.
pub fn from_plain(text: &str) -> Vec<Block> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if text.is_empty() {
        return Vec::new();
    }
    let mut lines: Vec<&str> = text.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    if lines.len() > 1 && lines.last() == Some(&"") {
        lines.pop();
    }
    lines
        .into_iter()
        .map(|l| Block {
            runs: if l.is_empty() { vec![] } else { vec![Run { text: l.to_string(), ..Default::default() }] },
            ..Default::default()
        })
        .collect()
}

/// Blocs -> texte brut, avec la fin de ligne d'origine (`\r\n` ou `\n`).
pub fn to_plain(blocks: &[Block], eol: &str, final_newline: bool) -> String {
    // tâches « ☐ … » et images « [Image : …] » : du texte, comme dans un document Office
    let blocks = for_office(blocks);
    let lines: Vec<String> = blocks
        .iter()
        .flat_map(|b| {
            if b.kind == Kind::Table {
                b.rows
                    .iter()
                    .map(|row| row.iter().map(|c| c.iter().map(|r| r.text.as_str()).collect::<String>()).collect::<Vec<_>>().join("\t"))
                    .collect::<Vec<_>>()
            } else {
                vec![b.runs.iter().map(|r| r.text.as_str()).collect::<String>()]
            }
        })
        .collect();
    let mut out = lines.join(eol);
    if final_newline && !lines.is_empty() {
        out.push_str(eol);
    }
    out
}

/// Texte brut (aperçu, recherche).
#[cfg_attr(not(test), allow(dead_code))]
pub fn plain_text(blocks: &[Block]) -> String {
    blocks
        .iter()
        .map(|b| {
            if b.kind == Kind::Table {
                b.rows
                    .iter()
                    .map(|row| row.iter().map(|c| c.iter().map(|r| r.text.as_str()).collect::<String>()).collect::<Vec<_>>().join("\t"))
                    .collect::<Vec<_>>()
                    .join("\n")
            } else {
                b.runs.iter().map(|r| r.text.as_str()).collect::<String>()
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(text: &str) -> Run {
        Run { text: text.into(), ..Default::default() }
    }

    fn roundtrip(blocks: Vec<Block>) {
        let txt = to_txt(&blocks);
        assert_eq!(from_txt(&txt), blocks, "fichier:\n{txt}");
    }

    /// Blocs au hasard, pleins de marqueurs : relus tels qu'ils ont été écrits.
    #[test]
    fn blocs_au_hasard() {
        const PIECES: [&str; 34] = [
            "a", "é", "mot", " ", "*", "**", "_", "__", "\\", "[", "]", "[[", "]]", "|", "• ", "1. ", "12", "☐ ", "☐", "☑ ", "◐ ", "[CENTRE] ", "[DROITE]", "[COULEUR:#ff0000]", "[/COULEUR]",
            "[IMAGE:a.png]", "[LIEN:https://a.fr]", "---", "x_y", "#", "`", "- ", "[TAILLE:", "🙂",
        ];
        let mut seed = 0x9E37_79B9_7F4A_7C15_u64;
        let mut next = move |n: usize| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % n as u64) as usize
        };
        let mut fails = 0;
        for _ in 0..8000 {
            let mut runs = |cell: bool| {
                let mut out: Vec<Run> = Vec::new();
                for _ in 0..next(4) {
                    let mut text: String = (0..1 + next(5)).map(|_| PIECES[next(PIECES.len())]).collect();
                    if cell {
                        text = text.replace(' ', "."); // les espaces au bord d'une cellule ne sont pas gardées
                    }
                    let mut r = Run { b: next(3) == 0, i: next(3) == 0, u: next(4) == 0, ..run(&text) };
                    match next(8) {
                        0 => r.color = Some("#00ff00".into()),
                        1 => r.size = Some(24),
                        2 => r.font = Some("Georgia".into()),
                        3 => r.link = Some("https://a.fr/x".into()),
                        4 => (r.text, r.link) = (["Note", "le plan"][next(2)].into(), Some("wiki:Note".into())),
                        _ => {}
                    }
                    match out.last_mut() {
                        Some(l) if l.same_style(&r) && r.link.is_none() => l.text.push_str(&r.text),
                        Some(l) if l.same_style(&r) => {}
                        _ => out.push(r),
                    }
                }
                out
            };
            let first = runs(false);
            let table: Vec<Vec<Vec<Run>>> = (0..2).map(|_| (0..2).map(|_| runs(true)).collect()).collect();
            let last = runs(false);
            let kind = [Kind::P, Kind::Ul, Kind::Ol, Kind::Task][next(4)];
            let state = next(3);
            let align = [Align::Left, Align::Center, Align::Right][next(3)];
            let blocks = vec![
                Block { kind, align, runs: first, checked: kind == Kind::Task && state == 1, doing: kind == Kind::Task && state == 2, ..Default::default() },
                Block { kind: Kind::Table, header: next(2) == 0, rows: table, ..Default::default() },
                Block { runs: last, ..Default::default() },
            ];
            let file = to_txt(&blocks);
            if from_txt(&file) != blocks && fails < 10 {
                fails += 1;
                let back = from_txt(&file);
                let i = (0..blocks.len()).find(|&i| blocks.get(i) != back.get(i)).unwrap_or(0);
                eprintln!("ÉCHEC\n  fichier={file:?}\n  avant={:?}\n  lu   ={:?}", blocks.get(i), back.get(i));
            }
        }
        assert_eq!(fails, 0);
    }

    #[test]
    fn formats_simples() {
        let blocks = vec![Block {
            runs: vec![
                run("salut "),
                Run { b: true, ..run("toi") },
                run(" et "),
                Run { i: true, ..run("moi") },
                run(" "),
                Run { u: true, ..run("souligné") },
            ],
            ..Default::default()
        }];
        assert_eq!(to_txt(&blocks), "salut **toi** et *moi* __souligné__\r\n");
        roundtrip(blocks);
    }

    #[test]
    fn styles_combines_et_couleurs() {
        roundtrip(vec![
            Block {
                align: Align::Center,
                runs: vec![
                    Run { b: true, i: true, u: true, ..run("tout") },
                    Run { b: true, color: Some("#ff0000".into()), size: Some(24), ..run("rouge") },
                    Run { font: Some("Georgia".into()), ..run("police") },
                ],
                ..Default::default()
            },
            Block { kind: Kind::Ul, runs: vec![run("puce")], ..Default::default() },
            Block { kind: Kind::Ol, runs: vec![run("un")], ..Default::default() },
            Block { kind: Kind::Ol, align: Align::Right, runs: vec![run("deux")], ..Default::default() },
            Block::default(),
        ]);
    }

    #[test]
    fn caracteres_speciaux() {
        roundtrip(vec![
            Block { runs: vec![run("5 * 3 = 15, nom_de_fichier, __init__, a_")], ..Default::default() },
            Block { runs: vec![run("C:\\Users\\Moi\\ et \\* [COULEUR:#fff] [lien]")], ..Default::default() },
            Block { runs: vec![run("1. pas une liste")], ..Default::default() },
            Block { runs: vec![run("• pas une puce")], ..Default::default() },
            Block { runs: vec![Run { b: true, ..run("x_") }, run("_y")], ..Default::default() },
        ]);
        let t = to_txt(&[Block { runs: vec![run("nom_de_fichier C:\\Users")], ..Default::default() }]);
        assert_eq!(t, "nom_de_fichier C:\\Users\r\n");
    }

    #[test]
    fn ancien_format_python() {
        let b = from_txt("**gras** [COLOR:#ff0000]rouge[/COLOR] [BG:#000000]x[/BG]");
        assert_eq!(
            b[0].runs,
            vec![
                Run { b: true, ..run("gras") },
                run(" "),
                Run { color: Some("#ff0000".into()), ..run("rouge") },
                run(" x"),
            ]
        );
    }

    fn cell(t: &str) -> Vec<Run> {
        if t.is_empty() { vec![] } else { vec![run(t)] }
    }

    #[test]
    fn liens() {
        let blocks = vec![Block {
            runs: vec![
                run("voir "),
                Run { link: Some("https://exemple.fr/a?b=1".into()), ..run("ce site") },
                Run { link: Some("https://exemple.fr/a?b=1".into()), b: true, ..run(" génial") },
                run(" fin"),
            ],
            ..Default::default()
        }];
        let t = to_txt(&blocks);
        assert_eq!(t, "voir [LIEN:https://exemple.fr/a?b=1]ce site** génial[/LIEN]** fin\r\n");
        roundtrip(blocks);
        assert_eq!(normalize_link("www.a.fr/x]y z"), Some("https://www.a.fr/x%5Dy%20z".into()));
        assert_eq!(normalize_link("javascript:alert(1)"), None);
        assert_eq!(normalize_link("https://"), None);
        // un lien invalide dans le fichier reste du texte
        assert_eq!(plain_text(&from_txt("[LIEN:javascript:x]a[/LIEN]")), "[LIEN:javascript:x]a");
        roundtrip(vec![Block { runs: vec![run("[LIEN:texte] tel quel")], ..Default::default() }]);
    }

    #[test]
    fn tableaux() {
        let blocks = vec![
            Block { runs: vec![run("avant")], ..Default::default() },
            Block {
                kind: Kind::Table,
                header: true,
                rows: vec![
                    vec![vec![Run { b: true, ..run("Nom") }], cell("Prix")],
                    vec![cell("pain | beurre"), cell("2,50 €")],
                    vec![cell(""), vec![Run { link: Some("https://a.fr".into()), ..run("lien") }]],
                ],
                ..Default::default()
            },
            Block { runs: vec![run("| pas un tableau |")], ..Default::default() },
            Block { runs: vec![run("a \\| b")], ..Default::default() },
        ];
        let t = to_txt(&blocks);
        assert!(t.contains("| **Nom** | Prix |\r\n| --- | --- |\r\n| pain \\| beurre | 2,50 € |\r\n"), "{t}");
        assert!(t.contains("\\| pas un tableau |"), "{t}");
        roundtrip(blocks);

        // tableau écrit à la main (style Markdown), cellules manquantes complétées
        let b = from_txt("|a|b|\n|:---|---:|\n|c|\ntexte");
        assert_eq!(b.len(), 2);
        assert_eq!(b[0].kind, Kind::Table);
        assert!(b[0].header);
        assert_eq!(b[0].rows, vec![vec![cell("a"), cell("b")], vec![cell("c"), cell("")]]);
        assert_eq!(plain_text(&b), "a\tb\nc\t\ntexte");

        let mut bad = vec![Block { kind: Kind::Table, rows: vec![vec![], vec![cell("x")], vec![cell("y"), cell("z")]], ..Default::default() }];
        sanitize_blocks(&mut bad);
        assert_eq!(bad[0].rows, vec![vec![cell("x"), cell("")], vec![cell("y"), cell("z")]]);
    }

    #[test]
    fn texte_brut() {
        let b = from_plain("{\n  \"a\": \"**x** __y__ [COULEUR:#fff]\"\n}\n");
        assert_eq!(b.len(), 3);
        assert_eq!(b[1].runs[0].text, "  \"a\": \"**x** __y__ [COULEUR:#fff]\"");
        assert_eq!(to_plain(&b, "\n", true), "{\n  \"a\": \"**x** __y__ [COULEUR:#fff]\"\n}\n");
        assert_eq!(to_plain(&b, "\r\n", false), "{\r\n  \"a\": \"**x** __y__ [COULEUR:#fff]\"\r\n}");
        assert!(from_plain("").is_empty());
    }

    #[test]
    fn fichier_bloc_notes() {
        let b = from_txt("ligne 1\r\nligne 2\r\n");
        assert_eq!(b.len(), 2);
        assert_eq!(plain_text(&b), "ligne 1\nligne 2");
        assert!(from_txt("").is_empty());
    }

    #[test]
    fn crochet_en_fin_de_morceau() {
        // « a[ » puis un texte rouge : « [[COULEUR… » était lu comme un lien vers une note
        roundtrip(vec![Block {
            runs: vec![run("a["), Run { color: Some("#ff0000".into()), ..run("rouge") }],
            ..Default::default()
        }]);
        // « \\1. » en début de ligne n'est pas une liste échappée
        roundtrip(vec![Block { runs: vec![run("\\1. pas une liste")], ..Default::default() }]);
        // lien vers une note avec un autre texte, dans un tableau
        let t = vec![Block {
            kind: Kind::Table,
            rows: vec![vec![vec![Run { link: Some("wiki:Plan".into()), ..run("le plan") }], cell("b")]],
            ..Default::default()
        }];
        assert_eq!(to_txt(&t), "| [[Plan\\|le plan]] | b |\r\n");
        roundtrip(t);
    }

    #[test]
    fn liens_entre_notes() {
        let blocks = from_txt("Voir [[Idées]], [[Plan|le plan]] et \\[[pas un lien]].\r\n");
        let runs = &blocks[0].runs;
        assert_eq!(runs[1].link.as_deref(), Some("wiki:Idées"));
        assert_eq!(runs[1].text, "Idées");
        assert_eq!(runs[3].link.as_deref(), Some("wiki:Plan"));
        assert_eq!(runs[3].text, "le plan");
        assert!(plain_text(&blocks).ends_with("et [[pas un lien]]."));
        assert_eq!(to_txt(&blocks), "Voir [[Idées]], [[Plan|le plan]] et \\[[pas un lien]].\r\n");
        assert_eq!(normalize_link("wiki: a]b|c "), Some("wiki:abc".into()));
        assert_eq!(normalize_link("wiki:  "), None);
    }

    #[test]
    fn taches_et_images() {
        let blocks = vec![
            Block { kind: Kind::Task, runs: vec![run("Acheter du pain 📅 2026-12-20")], ..Default::default() },
            Block { kind: Kind::Task, checked: true, runs: vec![Run { b: true, ..run("fait") }], ..Default::default() },
            Block { kind: Kind::Task, ..Default::default() },
            Block { kind: Kind::Img, img: Some("images/chat 1.png".into()), ..Default::default() },
            Block { kind: Kind::Img, align: Align::Center, img: Some("../images/x.webp".into()), width: Some(320), ..Default::default() },
            Block { runs: vec![run("☐ pas une tâche")], ..Default::default() },
            Block { runs: vec![run("☑")], ..Default::default() },
            Block { runs: vec![run("[IMAGE:pas une image.png]")], ..Default::default() },
            Block { runs: vec![run("\\☐ barre")], ..Default::default() },
        ];
        let txt = to_txt(&blocks);
        assert_eq!(
            txt,
            "☐ Acheter du pain 📅 2026-12-20\r\n☑ **fait**\r\n☐ \r\n[IMAGE:images/chat 1.png]\r\n[CENTRE] [IMAGE:../images/x.webp|320]\r\n\\☐ pas une tâche\r\n\\☑\r\n\\[IMAGE:pas une image.png]\r\n\\\\☐ barre\r\n"
        );
        roundtrip(blocks);
        // « ☐ » seul (espace retirée ailleurs), « ☒ » lu comme cochée, image mal écrite = texte
        let b = from_txt("☐\r\n☒ x\r\n[IMAGE:a.png|abc]\r\n[IMAGE:a|b.png]\r\n☐x\r\n");
        assert_eq!((b[0].kind, b[0].checked), (Kind::Task, false));
        assert_eq!((b[1].kind, b[1].checked), (Kind::Task, true));
        assert_eq!(b[2].kind, Kind::P);
        assert_eq!(b[3].kind, Kind::P);
        assert_eq!(b[4].kind, Kind::P);
        // anciens fichiers : rien ne change
        let old = "• puce\r\n1. un\r\n[CENTRE] titre\r\n";
        assert_eq!(to_txt(&from_txt(old)), old);
    }

    #[test]
    fn taches_en_cours() {
        let blocks = vec![
            Block { kind: Kind::Task, doing: true, runs: vec![run("Rapport 📅 2026-12-20")], ..Default::default() },
            Block { kind: Kind::Task, doing: true, align: Align::Center, ..Default::default() },
            Block { runs: vec![run("◐ pas une tâche")], ..Default::default() },
            Block { runs: vec![run("\\◐ barre")], ..Default::default() },
            Block { runs: vec![run("au milieu ◐ du texte")], ..Default::default() },
        ];
        let txt = to_txt(&blocks);
        assert_eq!(txt, "◐ Rapport 📅 2026-12-20\r\n[CENTRE] ◐ \r\n\\◐ pas une tâche\r\n\\\\◐ barre\r\nau milieu ◐ du texte\r\n");
        roundtrip(blocks.clone());
        assert_eq!(from_txt("◐")[0], Block { kind: Kind::Task, doing: true, ..Default::default() });
        assert_eq!(from_txt("◐x")[0].kind, Kind::P);
        assert_eq!(plain_text(&for_office(&blocks[..1])), "◐ Rapport 📅 2026-12-20");
        // « faite » l'emporte, et une ligne normale n'est jamais « en cours »
        let mut b = vec![Block { kind: Kind::Task, checked: true, doing: true, ..Default::default() }, Block { doing: true, ..Default::default() }];
        sanitize_blocks(&mut b);
        assert!(b[0].checked && !b[0].doing && !b[1].doing);
        // rien de nouveau dans data.json pour les blocs d'avant
        assert!(!serde_json::to_string(&Block { kind: Kind::Task, ..Default::default() }).unwrap().contains("doing"));
    }

    #[test]
    fn nettoyage_images_et_taches() {
        let mut blocks = vec![
            Block { kind: Kind::Img, img: Some("a\nb.png".into()), ..Default::default() },
            Block { kind: Kind::Img, img: Some("ok.png".into()), width: Some(5), alt: Some("  [x] ".into()), runs: vec![run("t")], ..Default::default() },
            Block { kind: Kind::P, checked: true, img: Some("x.png".into()), width: Some(100), runs: vec![run("t")], ..Default::default() },
        ];
        sanitize_blocks(&mut blocks);
        assert_eq!(blocks[0], Block::default());
        assert_eq!((blocks[1].width, blocks[1].alt.as_deref(), blocks[1].runs.len()), (None, Some("x"), 0));
        assert!(!blocks[2].checked && blocks[2].img.is_none() && blocks[2].width.is_none());
        // documents Office et texte brut : des lignes de texte
        let o = for_office(&[Block { kind: Kind::Task, checked: true, runs: vec![run("a")], ..Default::default() }, Block { kind: Kind::Img, img: Some("i.png".into()), ..Default::default() }]);
        assert_eq!(plain_text(&o), "☑ a\n[Image : i.png]");
        assert_eq!(o[0].kind, Kind::P);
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
    const PIECES: [&str; 22] = ["a", "b", "mot", " ", "*", "_", "\\", "[", "]", "|", "• ", "1. ", "[[", "]]", "**", "__", "[COULEUR:#fff]", "[/LIEN]", "é", "x_y", "#", "\t"];
    fn text(r: &mut Rng) -> String { (0..1 + r.next() % 5).map(|_| r.pick(&PIECES)).collect() }
    fn runs(r: &mut Rng) -> Vec<Run> {
        let mut out: Vec<Run> = Vec::new();
        for _ in 0..r.next() % 4 {
            let run = Run {
                text: text(r), b: r.chance(3), i: r.chance(3), u: r.chance(4),
                color: r.chance(5).then(|| "#ff0000".to_string()), size: r.chance(6).then_some(24),
                font: r.chance(7).then(|| "Georgia".to_string()),
                link: if r.chance(6) { Some("https://a.fr/x".into()) } else if r.chance(8) { Some("wiki:Note".into()) } else { None },
            };
            let mut run = run;
            if run.link.as_deref() == Some("wiki:Note") { run.text = r.pick(&["Note", "le plan", "é x"]).to_string(); }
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
            let align = r.pick(&[Align::Left, Align::Left, Align::Center, Align::Right]);
            let mut blocks = vec![Block { kind, align, runs: runs(&mut r), ..Default::default() }];
            if r.chance(3) {
                let cols = 1 + r.next() % 3;
                let rows = (0..1 + r.next() % 3).map(|_| (0..cols).map(|_| { let mut c = runs(&mut r); for x in c.iter_mut() { x.text = x.text.replace(' ', "-"); } c }).collect()).collect();
                blocks.push(Block { kind: Kind::Table, header: r.chance(2), rows, ..Default::default() });
                blocks.push(Block { kind: Kind::P, runs: runs(&mut r), ..Default::default() });
            }
            // les espaces au bord d'une cellule ne sont pas gardés (« | a | »)
            for b in &mut blocks { for row in &mut b.rows { for c in row.iter_mut() { for x in c.iter_mut() { x.text = x.text.replace([' ', '\t'], "-"); } } } }
            sanitize_blocks(&mut blocks);
            let t = to_txt(&blocks);
            let back = from_txt(&t);
            if back != blocks && fails < 15 {
                fails += 1;
                eprintln!("ÉCHEC\n  {:?}\n  txt={:?}\n  lu={:?}", blocks, t, back);
            }
        }
        assert_eq!(fails, 0);
    }
}
