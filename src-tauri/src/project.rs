//! Projets : un dossier du disque affiché en arbre dans la barre latérale
//! (explorateur de fichiers de l'IDE), avec liens entre notes `[[Nom]]`,
//! recherche dans tous les fichiers et graphe des liens (un peu comme Obsidian).

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::office::{self, Format};
use crate::store::{self, decode_text};

/// Dossiers jamais affichés ni parcourus.
const IGNORED: &[&str] = &[
    ".git", ".svn", ".hg", ".obsidian", ".vs", ".idea", ".vscode", "__pycache__", "node_modules", ".venv", "venv",
    "target", ".gradle", ".next", ".cache", "$RECYCLE.BIN", "System Volume Information",
];
const HIDDEN_FILES: &[&str] = &["desktop.ini", "Thumbs.db", ".DS_Store"];

#[derive(Serialize, Clone)]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub dir: bool,
    pub ext: String,
}

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}

fn is_ignored_dir(name: &str) -> bool {
    IGNORED.iter().any(|i| i.eq_ignore_ascii_case(name))
}

/// Contenu d'un dossier : sous-dossiers d'abord, puis fichiers, par ordre alphabétique.
pub fn list_dir(dir: &Path) -> Result<Vec<Entry>, String> {
    let rd = fs::read_dir(dir).map_err(|e| format!("Impossible de lire « {} » : {e}", dir.display()))?;
    let mut out: Vec<Entry> = rd
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let path = e.path();
            let dir = e.file_type().ok()?.is_dir() || path.is_dir();
            if (dir && (is_ignored_dir(&name) || name.starts_with('.'))) || HIDDEN_FILES.iter().any(|h| h.eq_ignore_ascii_case(&name)) {
                return None;
            }
            Some(Entry { ext: if dir { String::new() } else { ext_of(&path) }, path: path.to_string_lossy().into_owned(), name, dir })
        })
        .take(5000)
        .collect();
    out.sort_by(|a, b| b.dir.cmp(&a.dir).then_with(|| natural(&a.name, &b.name)));
    Ok(out)
}

/// Tri « naturel » : « note 2 » avant « note 10 ».
fn natural(a: &str, b: &str) -> std::cmp::Ordering {
    let key = |s: &str| -> Vec<(u8, u64, String)> {
        let mut parts = Vec::new();
        let mut num = String::new();
        let mut txt = String::new();
        for c in s.to_lowercase().chars() {
            if c.is_ascii_digit() {
                if !txt.is_empty() {
                    parts.push((1, 0, std::mem::take(&mut txt)));
                }
                num.push(c);
            } else {
                if !num.is_empty() {
                    parts.push((0, num.parse().unwrap_or(u64::MAX), String::new()));
                    num.clear();
                }
                txt.push(c);
            }
        }
        if !num.is_empty() {
            parts.push((0, num.parse().unwrap_or(u64::MAX), String::new()));
        }
        if !txt.is_empty() {
            parts.push((1, 0, txt));
        }
        parts
    };
    key(a).cmp(&key(b))
}

/// Nom de fichier ou de dossier valide sous Windows.
fn clean_name(name: &str) -> Result<String, String> {
    let n = store::file_stem_for(name);
    if name.trim().is_empty() {
        return Err("Donne un nom.".into());
    }
    Ok(n)
}

/// Crée un projet (dossier) avec une première note.
pub fn create_project(parent: Option<&Path>, name: &str) -> Result<PathBuf, String> {
    let parent = match parent {
        Some(p) => p.to_path_buf(),
        None => dirs::document_dir().or_else(dirs::home_dir).ok_or("Impossible de trouver le dossier Documents.")?.join("Projets Notes"),
    };
    let stem = clean_name(name)?;
    let mut dir = parent.join(&stem);
    let mut n = 2;
    while dir.exists() {
        dir = parent.join(format!("{stem} ({n})"));
        n += 1;
    }
    fs::create_dir_all(&dir).map_err(|e| format!("Impossible de créer le projet : {e}"))?;
    let welcome = format!(
        "# {stem}\r\n\r\nBienvenue dans ton projet ! Chaque fichier de ce dossier est une note.\r\n\r\n\
         - Crée des notes et des dossiers avec les boutons au-dessus de l'arbre.\r\n\
         - Relie tes notes en écrivant [[Idées]] : un clic sur le lien ouvre (ou crée) la note.\r\n\
         - Le graphe montre comment tes notes sont reliées.\r\n"
    );
    fs::write(dir.join("Accueil.md"), welcome).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn valid_ident(s: &str) -> bool {
    let mut c = s.chars();
    c.next().is_some_and(|f| f.is_ascii_alphabetic() || f == '_') && c.all(|x| x.is_ascii_alphanumeric() || x == '_')
}

/// Contenu de départ d'un fichier de code (« Bonjour ! »).
pub fn starter_code(ext: &str, stem: &str) -> String {
    let class = if valid_ident(stem) { stem.to_string() } else { "Main".into() };
    let s = match ext {
        "py" | "pyw" => "def main():\n    print(\"Bonjour !\")\n\n\nif __name__ == \"__main__\":\n    main()\n".to_string(),
        "js" | "mjs" | "cjs" => "console.log(\"Bonjour !\");\n".into(),
        "ts" => "const message: string = \"Bonjour !\";\nconsole.log(message);\n".into(),
        "c" => "#include <stdio.h>\n\nint main(void) {\n    printf(\"Bonjour !\\n\");\n    return 0;\n}\n".into(),
        "cpp" | "cc" | "cxx" => "#include <iostream>\n\nint main() {\n    std::cout << \"Bonjour !\" << std::endl;\n    return 0;\n}\n".into(),
        "cs" => "Console.WriteLine(\"Bonjour !\");\n".into(),
        "java" => format!("public class {class} {{\n    public static void main(String[] args) {{\n        System.out.println(\"Bonjour !\");\n    }}\n}}\n"),
        "kt" => "fun main() {\n    println(\"Bonjour !\")\n}\n".into(),
        "go" => "package main\n\nimport \"fmt\"\n\nfunc main() {\n\tfmt.Println(\"Bonjour !\")\n}\n".into(),
        "rs" => "fn main() {\n    println!(\"Bonjour !\");\n}\n".into(),
        "php" => "<?php\n\necho \"Bonjour !\\n\";\n".into(),
        "rb" => "puts \"Bonjour !\"\n".into(),
        "lua" => "print(\"Bonjour !\")\n".into(),
        "dart" => "void main() {\n  print('Bonjour !');\n}\n".into(),
        "swift" => "print(\"Bonjour !\")\n".into(),
        "html" | "htm" => format!(
            "<!DOCTYPE html>\n<html lang=\"fr\">\n<head>\n  <meta charset=\"utf-8\">\n  <title>{stem}</title>\n</head>\n<body>\n  <h1>Bonjour !</h1>\n</body>\n</html>\n"
        ),
        "bat" | "cmd" => "@echo off\necho Bonjour !\npause\n".into(),
        "ps1" => "Write-Host \"Bonjour !\"\n".into(),
        "sh" => "#!/bin/bash\necho \"Bonjour !\"\n".into(),
        _ => String::new(),
    };
    s
}

/// Crée un fichier vide (ou un document Office vierge) dans `dir`.
pub fn create_file(dir: &Path, name: &str, ext: &str) -> Result<PathBuf, String> {
    let ext = store::clean_ext(ext).unwrap_or_else(|| "txt".into());
    let stem = store::stem_for(name, &ext);
    clean_name(name)?;
    let path = dir.join(format!("{stem}.{ext}"));
    if path.exists() {
        return Err(format!("« {stem}.{ext} » existe déjà."));
    }
    let bytes = match Format::from_ext(&ext) {
        Some(fmt) => office::write(fmt, None, &store::starter_blocks(&ext))?,
        None if ext == "md" => format!("# {stem}\r\n\r\n").into_bytes(),
        None => {
            let code = starter_code(&ext, &stem);
            if cfg!(windows) { code.replace('\n', "\r\n") } else { code }.into_bytes()
        }
    };
    fs::write(&path, bytes).map_err(|e| format!("Impossible de créer « {stem}.{ext} » : {e}"))?;
    Ok(path)
}

pub fn create_folder(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let path = dir.join(clean_name(name)?);
    if path.exists() {
        return Err("Ce dossier existe déjà.".into());
    }
    fs::create_dir(&path).map_err(|e| format!("Impossible de créer le dossier : {e}"))?;
    Ok(path)
}

/// Renomme un fichier ou un dossier (l'extension est gardée si on ne la retape pas).
pub fn rename(path: &Path, new_name: &str) -> Result<PathBuf, String> {
    let mut name = clean_name(new_name)?;
    if path.is_file() && Path::new(&name).extension().is_none() {
        if let Some(e) = path.extension() {
            name = format!("{name}.{}", e.to_string_lossy());
        }
    }
    let dest = path.parent().ok_or("Impossible de renommer.")?.join(&name);
    if dest == path {
        return Ok(dest);
    }
    let same_ignoring_case = dest.to_string_lossy().to_lowercase() == path.to_string_lossy().to_lowercase();
    if dest.exists() && !same_ignoring_case {
        return Err(format!("« {name} » existe déjà."));
    }
    fs::rename(path, &dest).map_err(|e| format!("Impossible de renommer : {e}"))?;
    Ok(dest)
}

/// Déplace un fichier ou un dossier dans un autre dossier.
pub fn move_into(path: &Path, dir: &Path) -> Result<PathBuf, String> {
    let name = path.file_name().ok_or("Impossible de déplacer.")?;
    let dest = dir.join(name);
    if store::is_under(dir, path) {
        return Err("Impossible de déplacer un dossier dans lui-même.".into());
    }
    if dest.exists() {
        return Err(format!("« {} » existe déjà dans ce dossier.", name.to_string_lossy()));
    }
    fs::rename(path, &dest).map_err(|e| format!("Impossible de déplacer : {e}"))?;
    Ok(dest)
}

/// Met à la corbeille.
pub fn delete(path: &Path) -> Result<(), String> {
    trash::delete(path).or_else(|_| if path.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) }.map_err(|e| e.to_string()))
        .map_err(|e| format!("Impossible de supprimer : {e}"))
}

/* ------------------------- parcours du projet ------------------------- */

/// Fichiers lus pour la recherche et le graphe (pas les images, programmes…).
fn is_text_like(p: &Path) -> bool {
    const BINARY: &[&str] = &[
        "png", "jpg", "jpeg", "gif", "bmp", "ico", "webp", "tif", "tiff", "psd", "mp3", "wav", "ogg", "flac", "mp4", "mkv", "avi", "mov",
        "webm", "zip", "7z", "rar", "gz", "tar", "exe", "dll", "so", "dylib", "bin", "obj", "o", "a", "lib", "pdb", "class", "jar", "pyc",
        "pdf", "ttf", "otf", "woff", "woff2", "iso", "msi", "db", "sqlite", "doc", "xls", "ppt", "pptx", "docx", "xlsx", "docm", "xlsm",
        "pptm", "rtf", "lock",
    ];
    !BINARY.contains(&ext_of(p).as_str())
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 12 || out.len() >= 20000 {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.filter_map(Result::ok) {
        let name = e.file_name().to_string_lossy().into_owned();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            if !is_ignored_dir(&name) && !name.starts_with('.') {
                walk(&e.path(), depth + 1, out);
            }
        } else if ft.is_file() {
            out.push(e.path());
        }
    }
}

fn read_small(p: &Path) -> Option<String> {
    if fs::metadata(p).ok()?.len() > 2 * 1024 * 1024 {
        return None;
    }
    decode_text(&fs::read(p).ok()?).ok()
}

#[derive(Serialize)]
pub struct Hit {
    pub path: String,
    pub name: String,
    /// Numéro de ligne (à partir de 1) ; 0 = le nom du fichier correspond.
    pub line: usize,
    pub text: String,
}

/// Recherche dans les noms et le contenu des fichiers du projet.
pub fn search(root: &Path, query: &str) -> Vec<Hit> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }
    let mut files = Vec::new();
    walk(root, 0, &mut files);
    let mut hits = Vec::new();
    for p in files {
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let path = p.to_string_lossy().into_owned();
        if name.to_lowercase().contains(&q) {
            hits.push(Hit { path: path.clone(), name: name.clone(), line: 0, text: String::new() });
        }
        if !is_text_like(&p) {
            continue;
        }
        let Some(text) = read_small(&p) else { continue };
        let mut found = 0;
        for (i, l) in text.lines().enumerate() {
            if l.to_lowercase().contains(&q) {
                let t: String = l.trim().chars().take(160).collect();
                hits.push(Hit { path: path.clone(), name: name.clone(), line: i + 1, text: t });
                found += 1;
                if found >= 5 {
                    break;
                }
            }
        }
        if hits.len() >= 300 {
            break;
        }
    }
    hits
}

/// Cibles des liens `[[Nom]]` / `[[Nom|texte]]` / `[[Nom#titre]]` d'un texte.
pub fn wiki_links(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else { break };
        let inner = &after[..end];
        if !inner.contains('\n') && !inner.contains('[') {
            let target = inner.split(['|', '#']).next().unwrap_or("").trim();
            if !target.is_empty() {
                out.push(target.to_string());
            }
        }
        rest = &after[end + 2..];
    }
    out
}

#[derive(Serialize)]
pub struct Node {
    pub name: String,
    /// Vide pour une note qui n'existe pas encore (lien vers une note à créer).
    pub path: String,
    pub ext: String,
}

#[derive(Serialize)]
pub struct Graph {
    pub nodes: Vec<Node>,
    pub links: Vec<(usize, usize)>,
}

fn stem_lower(p: &Path) -> String {
    p.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// Notes du projet (.md, .txt) et liens entre elles.
pub fn graph(root: &Path) -> Graph {
    let mut files = Vec::new();
    walk(root, 0, &mut files);
    files.retain(|p| matches!(ext_of(p).as_str(), "md" | "markdown" | "txt"));
    files.truncate(3000);
    let mut nodes: Vec<Node> = files
        .iter()
        .map(|p| Node {
            name: p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
            path: p.to_string_lossy().into_owned(),
            ext: ext_of(p),
        })
        .collect();
    let mut by_name: HashMap<String, usize> = HashMap::new();
    for (i, p) in files.iter().enumerate() {
        by_name.entry(stem_lower(p)).or_insert(i);
    }
    let mut links = Vec::new();
    for (i, p) in files.iter().enumerate() {
        let Some(text) = read_small(p) else { continue };
        for target in wiki_links(&text) {
            let key = Path::new(&target).file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
            let j = match by_name.get(&key) {
                Some(&j) => j,
                None => {
                    nodes.push(Node { name: target.clone(), path: String::new(), ext: String::new() });
                    by_name.insert(key, nodes.len() - 1);
                    nodes.len() - 1
                }
            };
            if i != j && !links.contains(&(i, j)) {
                links.push((i, j));
            }
        }
    }
    Graph { nodes, links }
}

/// Fichier d'une note `[[Nom]]` dans le projet (même nom, sans tenir compte des majuscules).
pub fn find_note(root: &Path, name: &str) -> Option<PathBuf> {
    let key = Path::new(name).file_stem().map(|s| s.to_string_lossy().to_lowercase())?;
    let mut files = Vec::new();
    walk(root, 0, &mut files);
    let mut found: Vec<PathBuf> = files.into_iter().filter(|p| stem_lower(p) == key).collect();
    // les notes d'abord, puis le reste (code, documents…)
    found.sort_by_key(|p| match ext_of(p).as_str() {
        "md" | "markdown" => 0,
        "txt" => 1,
        _ => 2,
    });
    found.into_iter().next()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projet_complet() {
        let base = std::env::temp_dir().join(format!("notes-projet-{}-{}", std::process::id(), store::now_ms()));
        fs::create_dir_all(&base).unwrap();
        let root = create_project(Some(&base), "Mon: projet").unwrap();
        assert_eq!(root.file_name().unwrap(), "Mon projet");
        assert!(root.join("Accueil.md").exists());

        let idees = create_file(&root, "Idées", "md").unwrap();
        fs::write(&idees, "Voir [[accueil]] et [[Plus tard|bientôt]].\n").unwrap();
        let sub = create_folder(&root, "Code").unwrap();
        let py = create_file(&sub, "main.py", "py").unwrap();
        assert_eq!(py.file_name().unwrap(), "main.py");
        assert!(fs::read_to_string(&py).unwrap().contains("Bonjour"));
        assert!(create_file(&sub, "main", "py").is_err(), "existe déjà");
        let doc = create_file(&root, "Rapport", "docx").unwrap();
        assert!(fs::read(&doc).unwrap().starts_with(b"PK"));
        let ppt = create_file(&root, "Diapos", "pptx").unwrap();
        assert!(office::read(Format::Pptx, &fs::read(&ppt).unwrap()).is_ok());
        fs::create_dir(root.join(".git")).unwrap();

        let list = list_dir(&root).unwrap();
        let names: Vec<&str> = list.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["Code", "Accueil.md", "Diapos.pptx", "Idées.md", "Rapport.docx"]);

        // liens et graphe
        let g = graph(&root);
        let i = g.nodes.iter().position(|n| n.name == "Idées").unwrap();
        let a = g.nodes.iter().position(|n| n.name == "Accueil").unwrap();
        assert!(g.links.contains(&(i, a)));
        assert!(g.nodes.iter().any(|n| n.name == "Plus tard" && n.path.is_empty()));
        assert_eq!(find_note(&root, "IDÉES").unwrap(), idees);
        assert!(find_note(&root, "absent").is_none());

        // recherche
        let hits = search(&root, "bonjour");
        assert!(hits.iter().any(|h| h.path.ends_with("main.py") && h.line > 0));

        // renommer, déplacer, supprimer
        let renamed = rename(&py, "app").unwrap();
        assert_eq!(renamed.file_name().unwrap(), "app.py");
        let moved = move_into(&renamed, &root).unwrap();
        assert!(moved.exists() && !renamed.exists());
        assert!(move_into(&sub, &sub).is_err());
        delete(&sub).unwrap();
        assert!(!sub.exists());
        assert_eq!(natural("note 2", "note 10"), std::cmp::Ordering::Less);
        fs::remove_dir_all(&base).unwrap();
    }
}
