//! Tâches (cases à cocher) des fichiers d'un projet, pour le panneau « Tâches ».
//!
//! Une tâche s'écrit `- [ ] texte` (Markdown) ou `☐ texte` (format .txt de Notes).
//! Échéance facultative dans le texte : `📅 2026-12-20` (comme le module Tasks d'Obsidian)
//! ou `@2026-12-20`.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Serialize, Debug, PartialEq)]
pub struct TaskHit {
    pub path: String,
    /// Ligne dans le fichier (0 = première).
    pub line: usize,
    /// Texte de la tâche tel qu'il est écrit (pour vérifier avant de cocher).
    pub raw: String,
    /// Texte affiché (sans les marqueurs de mise en forme).
    pub text: String,
    /// Échéance AAAA-MM-JJ.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub due: Option<String>,
}

/// Nombre maximal de tâches renvoyées.
const MAX_TASKS: usize = 5000;

/// Ligne de tâche -> (cochée, position du marqueur dans la ligne, texte).
pub fn task_line(line: &str) -> Option<(bool, usize, &str)> {
    let lead = line.len() - line.trim_start().len();
    let mut t = &line[lead..];
    let mut at = lead;
    // .txt : alignement facultatif devant la case
    for tag in ["[CENTRE] ", "[DROITE] "] {
        if let Some(r) = t.strip_prefix(tag) {
            t = r;
            at += tag.len();
        }
    }
    for (m, done) in [("☐", false), ("☑", true), ("☒", true)] {
        if let Some(r) = t.strip_prefix(m) {
            if r.is_empty() || r.starts_with(' ') {
                return Some((done, at, r.strip_prefix(' ').unwrap_or(r)));
            }
        }
    }
    for bullet in ["- ", "* ", "+ "] {
        if let Some(r) = t.strip_prefix(bullet) {
            for (m, done) in [("[ ]", false), ("[x]", true), ("[X]", true)] {
                if let Some(rest) = r.strip_prefix(m) {
                    if rest.is_empty() || rest.starts_with(' ') {
                        return Some((done, at + bullet.len(), rest.strip_prefix(' ').unwrap_or(rest)));
                    }
                }
            }
        }
    }
    None
}

/// Échéance écrite dans le texte : `📅 2026-12-20` ou `@2026-12-20`.
pub fn due_of(text: &str) -> Option<String> {
    let date_at = |s: &str| -> Option<String> {
        let d: String = s.chars().take(10).collect();
        let b = d.as_bytes();
        let ok = b.len() == 10
            && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() })
            && (1..=12).contains(&d[5..7].parse::<u32>().ok()?)
            && (1..=31).contains(&d[8..10].parse::<u32>().ok()?);
        ok.then_some(d)
    };
    for (i, _) in text.match_indices('📅') {
        let rest = text[i + '📅'.len_utf8()..].trim_start_matches(['\u{fe0f}', ' ']);
        if let Some(d) = date_at(rest) {
            return Some(d);
        }
    }
    for (i, _) in text.match_indices('@') {
        let before_ok = text[..i].chars().next_back().map_or(true, char::is_whitespace);
        if let Some(d) = date_at(&text[i + 1..]).filter(|_| before_ok) {
            return Some(d);
        }
    }
    None
}

/// Texte lisible : sans `**`, `__`, `[[…]]`, `[COULEUR:…]`… ni échappements.
pub fn display_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        let rest = &raw[i..];
        if rest.starts_with("**") || rest.starts_with("__") || rest.starts_with("[[") || rest.starts_with("]]") {
            i += 2;
            continue;
        }
        if rest.starts_with('[') {
            // [COULEUR:#…] [/TAILLE] [LIEN:…]… du format .txt
            if let Some(end) = rest.find(']') {
                let inner = &rest[1..end];
                let name = inner.trim_start_matches('/').split(':').next().unwrap_or("");
                if ["COULEUR", "TAILLE", "POLICE", "LIEN", "COLOR"].contains(&name) {
                    i += end + 1;
                    continue;
                }
            }
        }
        let c = rest.chars().next().unwrap();
        if c == '\\' {
            if let Some(n) = rest[1..].chars().next().filter(|n| n.is_ascii_punctuation()) {
                out.push(n);
                i += 1 + n.len_utf8();
                continue;
            }
        }
        out.push(c);
        i += c.len_utf8();
    }
    out.trim().to_string()
}

fn is_note_file(p: &Path) -> bool {
    p.extension().is_some_and(|e| ["md", "markdown", "txt"].contains(&e.to_string_lossy().to_ascii_lowercase().as_str()))
}

/// Tâches non faites des fichiers .md et .txt du projet.
pub fn scan(root: &Path) -> Vec<TaskHit> {
    let mut files: Vec<PathBuf> = Vec::new();
    crate::project::walk(root, 0, &mut files);
    files.retain(|p| is_note_file(p));
    files.sort();
    let mut out = Vec::new();
    for p in files.iter().take(5000) {
        let Some(text) = crate::project::read_small(p) else { continue };
        let mut fence = false;
        for (n, line) in text.strip_prefix('\u{feff}').unwrap_or(&text).lines().enumerate() {
            if line.trim_start().starts_with("```") {
                fence = !fence;
                continue;
            }
            if fence {
                continue;
            }
            if let Some((false, _, raw)) = task_line(line) {
                out.push(TaskHit { path: p.to_string_lossy().into_owned(), line: n, raw: raw.to_string(), text: display_text(raw), due: due_of(raw) });
                if out.len() >= MAX_TASKS {
                    return out;
                }
            }
        }
    }
    out
}

/// Coche (ou décoche) la tâche de la ligne `line`, si elle a toujours le texte `raw`.
pub fn toggle(path: &Path, line: usize, raw: &str, checked: bool) -> Result<(), String> {
    let bytes = fs::read(path).map_err(|e| format!("Impossible de lire « {} » : {e}", path.display()))?;
    let (bom, body) = match bytes.strip_prefix(b"\xEF\xBB\xBF") {
        Some(b) => (true, b),
        None => (false, &bytes[..]),
    };
    let text = std::str::from_utf8(body).map_err(|_| "Ce fichier n'est pas en UTF-8 : ouvre la note pour cocher la tâche.".to_string())?;
    let mut lines: Vec<String> = text.split('\n').map(String::from).collect();
    let cur = lines.get(line).ok_or("Cette tâche n'existe plus : le fichier a changé.")?;
    let cur_trim = cur.strip_suffix('\r').unwrap_or(cur);
    let (_, at, now) = task_line(cur_trim).ok_or("Cette tâche n'existe plus : le fichier a changé.")?;
    if now != raw {
        return Err("Cette tâche a changé dans le fichier : actualise la liste.".into());
    }
    let after = &cur[at..];
    let new = if after.starts_with('[') {
        format!("{}{}{}", &cur[..at], if checked { "[x]" } else { "[ ]" }, &after[3..])
    } else {
        let mark = after.chars().next().unwrap_or('☐');
        format!("{}{}{}", &cur[..at], if checked { '☑' } else { '☐' }, &after[mark.len_utf8()..])
    };
    lines[line] = new;
    let mut out = Vec::with_capacity(bytes.len());
    if bom {
        out.extend_from_slice(b"\xEF\xBB\xBF");
    }
    out.extend_from_slice(lines.join("\n").as_bytes());
    fs::write(path, out).map_err(|e| format!("Impossible d'écrire « {} » : {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lignes_et_echeances() {
        assert_eq!(task_line("- [ ] lait"), Some((false, 2, "lait")));
        assert_eq!(task_line("  * [x] fait"), Some((true, 4, "fait")));
        assert_eq!(task_line("[CENTRE] ☐ centré"), Some((false, 9, "centré")));
        assert_eq!(task_line("☑"), Some((true, 0, "")));
        assert_eq!(task_line("- [ ]x"), None);
        assert_eq!(task_line("☐x"), None);
        assert_eq!(task_line("- puce"), None);
        assert_eq!(due_of("Rendre le devoir 📅 2026-12-20"), Some("2026-12-20".into()));
        assert_eq!(due_of("Appeler @2027-01-05 matin"), Some("2027-01-05".into()));
        assert_eq!(due_of("mail@2027-01-05"), None);
        assert_eq!(due_of("📅 2026-13-01"), None);
        assert_eq!(display_text("**Gras** et [[Note]] [COULEUR:#ff0000]rouge[/COULEUR] \\*"), "Gras et Note rouge *");
    }

    #[test]
    fn projet_scan_et_cocher() {
        let d = std::env::temp_dir().join(format!("notes-taches-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("Sous")).unwrap();
        fs::write(d.join("a.md"), "# Titre\r\n- [ ] Un 📅 2026-12-20\r\n- [x] Deux\r\n```\r\n- [ ] dans du code\r\n```\r\n").unwrap();
        fs::write(d.join("Sous/b.txt"), "\u{feff}☐ **Trois**\n☑ Quatre\n").unwrap();
        fs::write(d.join("c.py"), "# - [ ] pas une note\n").unwrap();
        let mut hits = scan(&d);
        hits.sort_by_key(|h| h.path.ends_with(".txt"));
        assert_eq!(hits.len(), 2, "{hits:?}");
        assert_eq!((hits[0].line, hits[0].due.as_deref()), (1, Some("2026-12-20")));
        assert_eq!((hits[1].line, hits[1].text.as_str()), (0, "Trois"));
        toggle(Path::new(&hits[0].path), 1, "Un 📅 2026-12-20", true).unwrap();
        assert_eq!(fs::read_to_string(d.join("a.md")).unwrap(), "# Titre\r\n- [x] Un 📅 2026-12-20\r\n- [x] Deux\r\n```\r\n- [ ] dans du code\r\n```\r\n");
        toggle(Path::new(&hits[1].path), 0, "**Trois**", true).unwrap();
        assert_eq!(fs::read(d.join("Sous/b.txt")).unwrap(), "\u{feff}☑ **Trois**\n☑ Quatre\n".as_bytes());
        // texte changé entre-temps : rien n'est écrit
        assert!(toggle(Path::new(&hits[1].path), 1, "Autre", false).is_err());
        assert!(scan(&d).is_empty());
        let _ = fs::remove_dir_all(&d);
    }
}
