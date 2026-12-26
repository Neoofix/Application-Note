//! Texte des notes pour les extensions (`notes.notes.texts`) : notes de Notes et fichiers `.md` /
//! `.txt` du projet ouvert qui contiennent un des mots cherchés. **Jamais les notes verrouillées**,
//! même ouvertes ; rien n'est gardé en mémoire entre deux lectures.

use std::path::Path;

use serde::Serialize;

use crate::store::Note;

const MAX_DOCS: usize = 3000;
const MAX_TOTAL: usize = 40 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct Text {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub title: String,
    /// Le texte, en Markdown.
    pub text: String,
}

fn has(text: &str, needles: &[String]) -> bool {
    needles.is_empty() || needles.iter().any(|n| text.contains(n.as_str()))
}

/// Notes à lire : ni verrouillées, ni documents Office, ni code.
pub fn from_notes(notes: &[Note], needles: &[String]) -> Vec<Text> {
    let ext = |n: &Note| n.path.as_deref().and_then(|p| Path::new(p).extension().map(|e| e.to_string_lossy().to_lowercase())).or_else(|| n.ext.clone());
    notes
        .iter()
        .filter(|n| n.sealed.is_none() && ext(n).is_none_or(|e| ["txt", "md", "markdown"].contains(&e.as_str())))
        .filter_map(|n| {
            let text = crate::md::to_md(&n.blocks).replace("\r\n", "\n");
            has(&text, needles).then(|| Text { id: Some(n.id), path: n.path.clone(), title: n.title.clone(), text })
        })
        .collect()
}

/// Fichiers du projet que Notes ne connaît pas encore comme notes.
pub fn from_files(root: &Path, needles: &[String], known: &[String]) -> Vec<Text> {
    let mut files = Vec::new();
    crate::project::walk(root, 0, &mut files);
    files.retain(|p| crate::taches::is_note_file(p) && !known.iter().any(|k| crate::store::same_path(Path::new(k), p)));
    files.sort();
    let mut total = 0;
    let mut out = Vec::new();
    for p in files {
        let Some(raw) = crate::project::read_small(&p) else { continue };
        if !has(&raw, needles) {
            continue;
        }
        let md = p.extension().is_some_and(|e| !e.eq_ignore_ascii_case("txt")) || crate::md::detect(&raw) == Some(true);
        let text = if md { raw.replace("\r\n", "\n") } else { crate::md::to_md(&crate::export::text_blocks(&raw, false)).replace("\r\n", "\n") };
        total += text.len();
        out.push(Text { id: None, title: p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(), path: Some(p.to_string_lossy().into_owned()), text });
        if out.len() >= MAX_DOCS || total > MAX_TOTAL {
            break;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_et_fichiers() {
        let d = std::env::temp_dir().join(format!("notes-textes-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("Bio")).unwrap();
        std::fs::write(d.join("Bio/Cellule.md"), "# Cellule\r\nNoyau :: contient l'**ADN**\r\n").unwrap();
        std::fs::write(d.join("Vieux.txt"), "**Rome** :: 753 av. J.-C.\r\n").unwrap();
        std::fs::write(d.join("Rien.md"), "pas de fiche\n").unwrap();
        std::fs::write(d.join("Secret.notes-verrou"), "a :: b").unwrap();
        let n = vec!["::".to_string()];
        let t = from_files(&d, &n, &[]);
        assert_eq!(t.iter().map(|x| x.title.as_str()).collect::<Vec<_>>(), ["Cellule", "Vieux"]);
        assert_eq!(t[0].text, "# Cellule\nNoyau :: contient l'**ADN**\n");
        assert!(t[1].text.contains("**Rome** :: 753 av. J.-C."), "{}", t[1].text);
        let p = d.join("Vieux.txt").to_string_lossy().into_owned();
        assert_eq!(from_files(&d, &n, &[p]).len(), 1);

        let note = |id: u64, text: &str| -> Note { serde_json::from_value(serde_json::json!({ "id": id, "title": "T", "blocks": crate::export::text_blocks(text, false) })).unwrap() };
        let mut a = note(1, "q :: r");
        let b = note(2, "rien");
        assert_eq!(from_notes(&[a.clone(), b.clone()], &n).iter().map(|x| x.id).collect::<Vec<_>>(), [Some(1)]);
        a.sealed = Some("…".into());
        assert!(from_notes(&[a, b], &n).is_empty());
        let _ = std::fs::remove_dir_all(d);
    }
}
