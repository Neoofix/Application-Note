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
//!   \*  \_  \[  \\            caractères littéraux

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
}

impl Run {
    fn same_style(&self, o: &Run) -> bool {
        self.b == o.b
            && self.i == o.i
            && self.u == o.u
            && self.color == o.color
            && self.size == o.size
            && self.font == o.font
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
}

/// Nettoie les valeurs venant de l'interface (couleurs, tailles, polices).
pub fn sanitize_blocks(blocks: &mut [Block]) {
    for b in blocks {
        for r in &mut b.runs {
            r.text = r.text.replace(['\r', '\n', '\u{200B}'], "");
            r.color = r.color.as_deref().and_then(normalize_color);
            r.size = r.size.filter(|s| (6..=200).contains(s));
            r.font = r
                .font
                .as_deref()
                .map(|f| f.replace(['[', ']', '"', '\''], "").trim().to_string())
                .filter(|f| !f.is_empty() && f.len() <= 60);
        }
        b.runs.retain(|r| !r.text.is_empty());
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

const TAGS: [&str; 10] = [
    "COULEUR:", "/COULEUR]", "TAILLE:", "/TAILLE]", "POLICE:", "/POLICE]", "CENTRE]", "DROITE]",
    "COLOR:", "/COLOR]",
];

fn escape_into(out: &mut String, text: &str) {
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
                if next.is_none() || matches!(next, Some('*' | '_' | '[' | '\\')) {
                    out.push_str("\\\\");
                } else {
                    out.push('\\');
                }
            }
            '[' => {
                let rest: String = chars[idx + 1..].iter().take(10).collect();
                if TAGS.iter().any(|t| rest.starts_with(t)) {
                    out.push_str("\\[");
                } else {
                    out.push('[');
                }
            }
            _ => out.push(c),
        }
    }
}

fn write_runs(out: &mut String, runs: &[Run]) {
    let mut cur = Run::default();
    for r in runs.iter().filter(|r| !r.text.is_empty()) {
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
        escape_into(out, &r.text);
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
        let mut line = String::new();
        match b.align {
            Align::Center => line.push_str("[CENTRE] "),
            Align::Right => line.push_str("[DROITE] "),
            Align::Left => {}
        }
        let mut body = String::new();
        write_runs(&mut body, &b.runs);
        match b.kind {
            Kind::Ul => {
                n = 0;
                line.push_str("• ");
            }
            Kind::Ol => {
                n += 1;
                line.push_str(&format!("{n}. "));
            }
            Kind::P => {
                n = 0;
                if body.starts_with("• ") || looks_like_number_prefix(&body).is_some() {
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
        "/BG" => Tag::Ignore,
        _ => {
            let (name, value) = inner.split_once(':')?;
            match name {
                "COULEUR" | "COLOR" => Tag::Color(Some(normalize_color(value)?)),
                "TAILLE" => Tag::Size(Some(value.trim().parse().ok().filter(|s| (6..=200).contains(s))?)),
                "POLICE" if !value.trim().is_empty() => Tag::Font(Some(value.trim().to_string())),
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
    Ignore,
}

fn parse_inline(s: &str) -> Vec<Run> {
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
            if let Some(n) = rest[1..].chars().next().filter(|n| matches!(n, '*' | '_' | '[' | '\\')) {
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
        } else if c == '[' {
            if let Some((len, tag)) = parse_tag(rest) {
                flush(&mut buf, &st, &mut runs);
                match tag {
                    Tag::Color(v) => st.color = v,
                    Tag::Size(v) => st.size = v,
                    Tag::Font(v) => st.font = v,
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
    lines
        .into_iter()
        .map(|line| {
            let mut rest = line;
            let mut align = Align::Left;
            for (tag, a) in [("[CENTRE]", Align::Center), ("[DROITE]", Align::Right)] {
                if let Some(r) = rest.strip_prefix(tag) {
                    rest = r.strip_prefix(' ').unwrap_or(r);
                    align = a;
                }
            }
            let mut kind = Kind::P;
            if let Some(r) = rest.strip_prefix("• ") {
                kind = Kind::Ul;
                rest = r;
            } else if let Some(n) = looks_like_number_prefix(rest) {
                kind = Kind::Ol;
                rest = &rest[n..];
            } else if let Some(r) = rest.strip_prefix('\\') {
                if r.starts_with('•') || r.starts_with(|c: char| c.is_ascii_digit()) {
                    rest = r;
                }
            }
            Block { kind, align, runs: parse_inline(rest) }
        })
        .collect()
}

/// Texte brut (aperçu, recherche).
#[cfg_attr(not(test), allow(dead_code))]
pub fn plain_text(blocks: &[Block]) -> String {
    blocks
        .iter()
        .map(|b| b.runs.iter().map(|r| r.text.as_str()).collect::<String>())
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
            Block { runs: vec![run("C:\\Users\\arthu\\ et \\* [COULEUR:#fff] [lien]")], ..Default::default() },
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

    #[test]
    fn fichier_bloc_notes() {
        let b = from_txt("ligne 1\r\nligne 2\r\n");
        assert_eq!(b.len(), 2);
        assert_eq!(plain_text(&b), "ligne 1\nligne 2");
        assert!(from_txt("").is_empty());
    }
}
