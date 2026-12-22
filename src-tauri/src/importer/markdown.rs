//! Fichiers Markdown d'une autre application : liens et images réécrits à la façon de Notes.

use super::html;
use crate::images::percent_decode;

pub struct Link<'a> {
    pub image: bool,
    /// Dans un tableau : « | » doit y être échappé.
    pub table: bool,
    pub label: &'a str,
    /// Adresse décodée (`%20` -> espace), sans `<…>` ni titre.
    pub target: String,
}

// repères provisoires (zone privée d'Unicode) autour des images rangées dans le projet
const IN: char = '\u{e000}';
const OUT: char = '\u{e001}';

/// Réécrit chaque `[texte](adresse)`, `![texte](adresse)` et `<img src=…>` hors du code.
/// `f` renvoie le nouveau texte, ou None pour ne rien changer. Une image est ensuite isolée sur sa
/// ligne (Notes n'affiche que celles-là), sauf dans un tableau.
pub fn rewrite(text: &str, f: &mut dyn FnMut(Link) -> Option<String>) -> String {
    let text = text.replace([IN, OUT], "");
    let mut out: Vec<String> = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    for line in text.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        let t = line.trim_start();
        let mark = t.chars().next().filter(|c| matches!(c, '`' | '~'));
        let len = mark.map_or(0, |m| t.chars().take_while(|&c| c == m).count());
        match fence {
            Some((c, n)) => {
                if mark == Some(c) && len >= n && t.trim_end().len() == len {
                    fence = None;
                    out.push("```".into()); // Notes ne connaît que « ``` »
                } else {
                    out.push(line.into());
                }
                continue;
            }
            None if len >= 3 => {
                fence = mark.map(|m| (m, len));
                out.push(format!("```{}", t[len..].trim()));
                continue;
            }
            None => {}
        }
        let new = line_links(line, f, 0);
        if !new.contains(IN) {
            out.push(new);
        } else if t.starts_with('|') {
            out.push(new.replace([IN, OUT], ""));
        } else {
            split_images(&new, &mut out);
        }
    }
    out.join("\n")
}

fn split_images(line: &str, out: &mut Vec<String>) {
    for (k, part) in line.split(IN).enumerate() {
        let (img, text) = if k == 0 { ("", part) } else { part.split_once(OUT).unwrap_or(("", part)) };
        if !img.is_empty() {
            out.push(img.into());
        }
        // « - », « 1. » ou « > » resté seul devant l'image : inutile
        let t = text.trim();
        let marker = matches!(t, "-" | "*" | "+" | ">") || t.strip_suffix('.').is_some_and(|n| !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()));
        if !t.is_empty() && !marker {
            out.push(if k == 0 { text.trim_end().into() } else { text.trim().into() });
        }
    }
}

fn line_links(line: &str, f: &mut dyn FnMut(Link) -> Option<String>, depth: usize) -> String {
    let mut out = String::with_capacity(line.len());
    let b = line.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let rest = &line[i..];
        match b[i] {
            b'\\' => {
                // caractère échappé
                let n = 1 + rest[1..].chars().next().map_or(0, char::len_utf8);
                out.push_str(&rest[..n]);
                i += n;
                continue;
            }
            b'`' => {
                let ticks = rest.bytes().take_while(|&c| c == b'`').count();
                let end = rest[ticks..].find(&rest[..ticks]).map_or(ticks, |p| ticks + p + ticks);
                out.push_str(&rest[..end]);
                i += end;
                continue;
            }
            b'<' if rest.get(..5).is_some_and(|s| s.eq_ignore_ascii_case("<img ")) => {
                if let Some(end) = rest.find('>') {
                    let dom = html::parse(&rest[..end + 1], false);
                    let src = dom.find_tag(0, "img").and_then(|n| dom.attr(n, "src"));
                    if let Some(new) = src.and_then(|s| f(Link { image: true, table: line.trim_start().starts_with('|'), label: "", target: percent_decode(s) })) {
                        push_image(&mut out, &new);
                        i += end + 1;
                        continue;
                    }
                }
            }
            b'[' | b'!' => {
                let image = b[i] == b'!';
                if let Some((len, label, target)) = parse(&rest[usize::from(image)..]).filter(|_| depth < 3) {
                    // image cliquable : [![…](image)](adresse)
                    let inner = if !image && label.contains("](") { line_links(label, f, depth + 1) } else { label.to_string() };
                    if inner.contains(IN) {
                        out.push_str(&inner);
                        i += len;
                        continue;
                    }
                    if let Some(new) = f(Link { image, table: line.trim_start().starts_with('|'), label: &inner, target: clean_target(target) }) {
                        if image && new.starts_with("![") {
                            push_image(&mut out, &new);
                        } else {
                            out.push_str(&new);
                        }
                        i += len + usize::from(image);
                        continue;
                    }
                }
            }
            _ => {}
        }
        let n = rest.chars().next().map_or(1, char::len_utf8);
        out.push_str(&rest[..n]);
        i += n;
    }
    out
}

fn push_image(out: &mut String, img: &str) {
    out.push(IN);
    out.push_str(img);
    out.push(OUT);
}

/// `[texte](adresse)` au début de `s` -> (longueur, texte, adresse brute). Crochets et parenthèses imbriqués.
fn parse(s: &str) -> Option<(usize, &str, &str)> {
    let close = matching(s, '[', ']')?;
    let rest = &s[close + 1..];
    if rest.starts_with("(<") {
        let end = rest.find(">)")?;
        return Some((close + 1 + end + 2, &s[1..close], &rest[1..end + 1]));
    }
    let end = matching(rest, '(', ')')?;
    Some((close + 1 + end + 1, &s[1..close], &rest[1..end]))
}

pub fn matching(s: &str, open: char, close: char) -> Option<usize> {
    if !s.starts_with(open) {
        return None;
    }
    let (mut depth, mut skip) = (0, false);
    // un lien ne fait pas des milliers de caractères (sinon : lenteur sur un fichier piégé)
    for (i, c) in s.char_indices().take(4000) {
        if skip {
            skip = false;
        } else if c == '\\' {
            skip = true;
        } else if c == open {
            depth += 1;
        } else if c == close {
            depth -= 1;
            if depth == 0 {
                return Some(i);
            }
        }
    }
    None
}

fn clean_target(t: &str) -> String {
    let t = t.trim();
    if let Some(inner) = t.strip_prefix('<').and_then(|t| t.strip_suffix('>')) {
        return percent_decode(inner);
    }
    // titre facultatif : (adresse "titre")
    let t = match t.find([' ', '\t']) {
        Some(p) if t[p..].trim_start().starts_with(['"', '\'']) => &t[..p],
        _ => t,
    };
    percent_decode(t)
}

/// Chemin `target` vu depuis le dossier `dir` (relatif, avec des `/`) ; None s'il sort de la source.
pub fn resolve(dir: &str, target: &str) -> Option<String> {
    let target = target.split(['#', '?']).next().unwrap_or("").replace('\\', "/");
    if target.is_empty() || target.starts_with('/') || target.contains("://") {
        return None;
    }
    let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    for p in target.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            p => parts.push(p),
        }
    }
    Some(parts.join("/"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn liens_et_images() {
        let mut seen = Vec::new();
        let t = rewrite(
            "Voir [Page (1)](Dossier%20a/Page%20(1).md) et `[x](y.md)`.\n~~~js\n[a](b.md)\n~~~\n- texte ![](a.png) suite\n[![logo](b.png)](https://x.fr)\n| ![](c.png) | \\[non](z.md) |\n<img src=\"d%20e.png\" width=3>",
            &mut |l| {
                seen.push((l.image, l.target.clone()));
                Some(if l.image { format!("![](images/{})", l.target) } else { format!("[[{}]]", l.label) })
            },
        );
        assert_eq!(
            t,
            "Voir [[Page (1)]] et `[x](y.md)`.\n```js\n[a](b.md)\n```\n- texte\n![](images/a.png)\nsuite\n![](images/b.png)\n| ![](images/c.png) | \\[non](z.md) |\n![](images/d e.png)"
        );
        assert_eq!(seen[0], (false, "Dossier a/Page (1).md".into()));
    }

    #[test]
    fn chemins() {
        assert_eq!(resolve("a/b", "../c/d.md#titre").as_deref(), Some("a/c/d.md"));
        assert_eq!(resolve("", "x.md").as_deref(), Some("x.md"));
        assert_eq!(resolve("a", "../../etc/passwd"), None);
        assert_eq!(resolve("a", "/etc/passwd"), None);
        assert_eq!(resolve("a", "https://x.fr/y"), None);
    }
}
