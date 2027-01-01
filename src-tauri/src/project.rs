//! Projets : un dossier du disque affiché en arbre dans la barre latérale
//! (explorateur de fichiers de l'IDE), avec liens entre notes `[[Nom]]`,
//! recherche dans tous les fichiers et graphe des liens (un peu comme Obsidian).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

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

pub(crate) fn is_ignored_dir(name: &str) -> bool {
    IGNORED.iter().any(|i| i.eq_ignore_ascii_case(name))
}

/// Nombre maximum d'éléments affichés pour un dossier (les très gros dossiers sont coupés).
pub const MAX_LIST: usize = 5000;

/// Contenu d'un dossier : sous-dossiers d'abord, puis fichiers, par ordre « naturel ».
pub fn list_dir(dir: &Path) -> Result<Vec<Entry>, String> {
    let rd = fs::read_dir(dir).map_err(|e| io_msg(&format!("Impossible de lire « {} »", dir.display()), &e))?;
    let mut out: Vec<Entry> = rd
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let path = e.path();
            let ft = e.file_type().ok()?;
            // un seul accès disque de plus, et seulement pour les liens (jonctions…)
            let dir = ft.is_dir() || (ft.is_symlink() && path.is_dir());
            if (dir && (is_ignored_dir(&name) || name.starts_with('.'))) || HIDDEN_FILES.iter().any(|h| h.eq_ignore_ascii_case(&name)) {
                return None;
            }
            Some(Entry { ext: if dir { String::new() } else { ext_of(&path) }, path: path.to_string_lossy().into_owned(), name, dir })
        })
        .collect();
    out.sort_by_cached_key(|e| (!e.dir, natural_key(&e.name)));
    out.truncate(MAX_LIST);
    Ok(out)
}

/// Clé de tri « naturel » : « note 2 » avant « note 10 ».
fn natural_key(s: &str) -> Vec<(u8, u64, String)> {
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
}

#[cfg(test)]
fn natural(a: &str, b: &str) -> std::cmp::Ordering {
    natural_key(a).cmp(&natural_key(b))
}

/// Message d'erreur clair pour une opération sur le disque.
pub fn io_msg(what: &str, e: &std::io::Error) -> String {
    // 5 = accès refusé, 32 = fichier utilisé par un autre programme (Windows)
    if e.kind() == std::io::ErrorKind::PermissionDenied || matches!(e.raw_os_error(), Some(32) | Some(33)) {
        return format!("{what} : accès refusé. Un programme utilise peut-être ce fichier ou ce dossier (console, Explorateur, éditeur…).");
    }
    if e.kind() == std::io::ErrorKind::NotFound {
        return format!("{what} : le fichier ou le dossier n'existe plus.");
    }
    format!("{what} : {e}")
}

/// Nom donné par l'utilisateur dans l'arbre (nouveau fichier, dossier, renommage) :
/// refusé s'il n'est pas valide sous Windows, au lieu d'être changé en douce.
pub fn check_name(name: &str) -> Result<String, String> {
    // Windows ignore les points et espaces en fin de nom
    let n = name.trim().trim_end_matches(['.', ' ']).to_string();
    if n.is_empty() {
        return Err("Donne un nom.".into());
    }
    if let Some(c) = n.chars().find(|c| c.is_control() || r#"\/:*?"<>|"#.contains(*c)) {
        let c = if c.is_control() { "un caractère invisible".to_string() } else { format!("« {c} »") };
        return Err(format!("Un nom ne peut pas contenir {c} (interdits sous Windows : \\ / : * ? \" < > |)."));
    }
    let base = n.split('.').next().unwrap_or("").trim_end().to_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"].contains(&base.as_str())
        || ((base.starts_with("COM") || base.starts_with("LPT"))
            && base.chars().count() == 4
            && base.chars().nth(3).is_some_and(|c| c.is_ascii_digit() || "¹²³".contains(c)));
    if reserved {
        return Err(format!("« {base} » est un nom réservé par Windows : choisis-en un autre."));
    }
    if n.chars().count() > 200 {
        return Err("Ce nom est trop long (200 caractères au plus).".into());
    }
    Ok(n)
}

/// « md », « py », « docx »… : ressemble à une extension de fichier (pas « 2 notes » dans « v1.2 notes »).
fn looks_like_ext(e: &str) -> bool {
    !e.is_empty() && e.len() <= 12 && e.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') && e.chars().any(|c| c.is_ascii_alphabetic())
}

/// Nom libre dans `dir` : « nom (copie).ext », « nom (copie 2).ext »… si `name` est déjà pris.
pub fn free_name(dir: &Path, name: &str, copy: bool) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() && !copy {
        return first;
    }
    let p = Path::new(name);
    let (stem, ext) = match (p.file_stem(), p.extension()) {
        (Some(s), Some(e)) if !name.starts_with('.') || name.matches('.').count() > 1 => (s.to_string_lossy().into_owned(), format!(".{}", e.to_string_lossy())),
        _ => (name.to_string(), String::new()),
    };
    let mut n = 1;
    loop {
        let label = if copy { if n == 1 { " (copie)".to_string() } else { format!(" (copie {n})") } } else { format!(" ({})", n + 1) };
        let cand = dir.join(format!("{stem}{label}{ext}"));
        if !cand.exists() {
            return cand;
        }
        n += 1;
    }
}

/// Nom de fichier ou de dossier valide sous Windows.
fn clean_name(name: &str) -> Result<String, String> {
    let n = store::file_stem_for(name);
    if name.trim().is_empty() {
        return Err("Donne un nom.".into());
    }
    Ok(n)
}

/// Dossier des projets : Documents › Projets Notes.
pub(crate) fn projects_home() -> Result<PathBuf, String> {
    Ok(dirs::document_dir().or_else(dirs::home_dir).ok_or("Impossible de trouver le dossier Documents.")?.join("Projets Notes"))
}

/// Dossier (encore libre) d'un nouveau projet.
pub(crate) fn new_project_dir(parent: Option<&Path>, name: &str) -> Result<PathBuf, String> {
    let parent = match parent {
        Some(p) => p.to_path_buf(),
        None => projects_home()?,
    };
    let stem = clean_name(name)?;
    let mut dir = parent.join(&stem);
    let mut n = 2;
    while dir.exists() {
        dir = parent.join(format!("{stem} ({n})"));
        n += 1;
    }
    fs::create_dir_all(&dir).map_err(|e| format!("Impossible de créer le projet : {e}"))?;
    Ok(dir)
}

/// Chemin relatif sûr (« src/main.py ») : pas de « .. », pas de chemin absolu.
fn safe_rel(rel: &str) -> Option<PathBuf> {
    let p = Path::new(rel.trim());
    let ok = !rel.trim().is_empty()
        && !p.is_absolute()
        && p.components().all(|c| matches!(c, std::path::Component::Normal(n) if !n.to_string_lossy().contains(':')));
    ok.then(|| p.to_path_buf())
}

/// Chemin complet d'un fichier du projet, écrit comme sur ce système.
pub(crate) fn join_rel(root: &Path, rel: &str) -> String {
    rel.split('/').fold(root.to_path_buf(), |p, c| p.join(c)).to_string_lossy().into_owned()
}

/// Crée un projet à partir d'un modèle : chemin relatif → contenu (« » = dossier vide si le chemin finit par /).
/// Sans fichiers, crée un projet de notes avec une page d'accueil.
pub fn create_from_template(parent: Option<&Path>, name: &str, files: &BTreeMap<String, String>) -> Result<PathBuf, String> {
    if files.is_empty() {
        return create_project(parent, name);
    }
    let rels = files
        .iter()
        .map(|(rel, text)| safe_rel(rel).map(|p| (p, rel.ends_with('/'), text)).ok_or_else(|| format!("Chemin refusé dans le modèle : {rel}")))
        .collect::<Result<Vec<_>, _>>()?;
    let dir = new_project_dir(parent, name)?;
    for (rel, is_dir, text) in rels {
        let path = dir.join(rel);
        if is_dir {
            fs::create_dir_all(&path).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(p) = path.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        fs::write(&path, text).map_err(|e| format!("Impossible d'écrire {} : {e}", path.display()))?;
    }
    Ok(dir)
}

/// Commande d'un projet (bouton « Lancer le projet »).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ProjectCmd {
    pub nom: String,
    /// Ligne de commande lancée dans le dossier du projet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cmd: Option<String>,
    /// Ou bien : fichier à ouvrir avec Windows (page web…).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ouvrir: Option<String>,
    /// Outils nécessaires (python, gcc, java, maven…).
    #[serde(default)]
    pub outils: Vec<String>,
}

#[derive(Deserialize)]
struct ProjectFile {
    #[serde(default)]
    commandes: Vec<ProjectCmd>,
}

/// Fichier de configuration d'un projet (écrit par les modèles).
pub const PROJECT_FILE: &str = ".notes/projet.json";

/// Commandes du projet : celles de `.notes/projet.json`, sinon devinées d'après ses fichiers.
pub fn project_commands(root: &Path) -> Vec<ProjectCmd> {
    if let Ok(text) = fs::read_to_string(root.join(PROJECT_FILE)) {
        if let Ok(f) = serde_json::from_str::<ProjectFile>(text.trim_start_matches('\u{feff}')) {
            if !f.commandes.is_empty() {
                return f.commandes;
            }
        }
    }
    let has = |n: &str| root.join(n).is_file();
    let any_ext = |ext: &str| fs::read_dir(root).map(|rd| rd.filter_map(Result::ok).any(|e| ext_of(&e.path()) == ext)).unwrap_or(false);
    let c = |nom: &str, cmd: &str, outils: &[&str]| ProjectCmd { nom: nom.into(), cmd: Some(cmd.into()), ouvrir: None, outils: outils.iter().map(|s| s.to_string()).collect() };
    let mut out = Vec::new();
    if has("Cargo.toml") {
        out.push(c("Lancer (cargo run)", "cargo run", &["rust"]));
        out.push(c("Compiler en version finale", "cargo build --release", &["rust"]));
    } else if has("pom.xml") {
        out.push(c("Compiler (Maven)", "mvn -B -ntp package", &["java", "maven"]));
    } else if has("build.gradle") || has("build.gradle.kts") {
        out.push(c("Compiler (Gradle)", if has("gradlew.bat") || has("gradlew") { "gradlew build" } else { "gradle build" }, &["java"]));
    } else if any_ext("csproj") || any_ext("sln") {
        out.push(c("Lancer (dotnet run)", "dotnet run", &["dotnet"]));
        out.push(c("Compiler (dotnet build)", "dotnet build", &["dotnet"]));
    } else if has("go.mod") {
        out.push(c("Lancer (go run)", "go run .", &["go"]));
    } else if has("package.json") {
        out.push(c("Lancer (npm start)", "npm start", &["node"]));
        out.push(c("Installer les dépendances (npm install)", "npm install", &["node"]));
    } else if has("Makefile") || has("makefile") {
        out.push(c("Compiler (make)", if cfg!(windows) { "mingw32-make" } else { "make" }, &["gcc"]));
    } else {
        for (f, cmd, tool) in [("main.py", "python -u main.py", "python"), ("app.py", "python -u app.py", "python"), ("index.js", "node index.js", "node"), ("main.js", "node main.js", "node")] {
            if has(f) {
                out.push(c(&format!("Lancer {f}"), cmd, &[tool]));
            }
        }
        if has("requirements.txt") {
            out.push(c("Installer les dépendances (pip)", "python -m pip install -r requirements.txt", &["python"]));
        }
    }
    if has("index.html") {
        out.push(ProjectCmd { nom: "Ouvrir index.html dans le navigateur".into(), cmd: None, ouvrir: Some("index.html".into()), outils: vec![] });
    }
    out
}

/// Fichier à ouvrir d'une commande, vérifié (dans le projet).
pub fn command_file(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let p = safe_rel(rel).map(|r| root.join(r)).ok_or("Fichier refusé.")?;
    if p.exists() { Ok(p) } else { Err(format!("« {rel} » n'existe pas dans le projet.")) }
}

/// Crée un projet (dossier) avec une première note.
pub fn create_project(parent: Option<&Path>, name: &str) -> Result<PathBuf, String> {
    let dir = new_project_dir(parent, name)?;
    let stem = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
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
/// Le nom est nettoyé en douce (lien `[[Notes : semaine 1]]` → « Notes semaine 1.md »).
pub fn create_file(dir: &Path, name: &str, ext: &str) -> Result<PathBuf, String> {
    let ext = store::clean_ext(ext).unwrap_or_else(|| "txt".into());
    clean_name(name)?;
    let stem = store::stem_for(name, &ext);
    let path = dir.join(format!("{stem}.{ext}"));
    if path.exists() {
        return Err(format!("« {stem}.{ext} » existe déjà dans ce dossier."));
    }
    let bytes = match Format::from_ext(&ext) {
        Some(fmt) => office::write(fmt, None, &store::starter_blocks(&ext))?,
        None if ext == "md" => format!("# {stem}\r\n\r\n").into_bytes(),
        None => {
            let code = starter_code(&ext, &stem);
            if cfg!(windows) { code.replace('\n', "\r\n") } else { code }.into_bytes()
        }
    };
    fs::write(&path, bytes).map_err(|e| io_msg(&format!("Impossible de créer « {stem}.{ext} »"), &e))?;
    Ok(path)
}

pub fn create_folder(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let name = check_name(name)?;
    let path = dir.join(&name);
    if path.exists() {
        return Err(format!("« {name} » existe déjà dans ce dossier."));
    }
    fs::create_dir(&path).map_err(|e| io_msg("Impossible de créer le dossier", &e))?;
    Ok(path)
}

/// Sous Windows et macOS, « note.txt » et « Note.txt » sont le même fichier (on peut juste changer
/// la casse) ; sous Linux, ce sont souvent deux fichiers, et renommer écraserait l'autre.
pub(crate) fn same_file(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        matches!((fs::symlink_metadata(a), fs::symlink_metadata(b)), (Ok(a), Ok(b)) if (a.dev(), a.ino()) == (b.dev(), b.ino()))
    }
    #[cfg(not(unix))]
    {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    }
}

/// Renomme un fichier ou un dossier (l'extension est gardée si on ne la retape pas).
pub fn rename(path: &Path, new_name: &str) -> Result<PathBuf, String> {
    let mut name = check_name(new_name)?;
    if path.is_file() && !Path::new(&name).extension().is_some_and(|e| looks_like_ext(&e.to_string_lossy())) {
        if let Some(e) = path.extension() {
            name = format!("{name}.{}", e.to_string_lossy());
        }
    }
    let dest = path.parent().ok_or("Impossible de renommer.")?.join(&name);
    if dest == path {
        return Ok(dest);
    }
    if dest.exists() && !same_file(&dest, path) {
        return Err(format!("« {name} » existe déjà dans ce dossier."));
    }
    fs::rename(path, &dest).map_err(|e| io_msg("Impossible de renommer", &e))?;
    Ok(dest)
}

/// Copie un fichier ou un dossier entier (sans suivre les liens).
fn copy_all(from: &Path, to: &Path) -> std::io::Result<()> {
    let meta = fs::symlink_metadata(from)?;
    if meta.is_dir() {
        fs::create_dir(to)?;
        for e in fs::read_dir(from)? {
            let e = e?;
            copy_all(&e.path(), &to.join(e.file_name()))?;
        }
        Ok(())
    } else if meta.file_type().is_symlink() {
        Ok(())
    } else {
        fs::copy(from, to).map(|_| ())
    }
}

/// Déplace un fichier ou un dossier dans un autre dossier.
pub fn move_into(path: &Path, dir: &Path) -> Result<PathBuf, String> {
    let name = path.file_name().ok_or("Impossible de déplacer.")?;
    let dest = dir.join(name);
    if store::is_under(dir, path) {
        return Err("Impossible de déplacer un dossier dans lui-même.".into());
    }
    if path.parent().is_some_and(|p| p == dir) {
        return Ok(path.to_path_buf());
    }
    if dest.exists() {
        return Err(format!("« {} » existe déjà dans ce dossier.", name.to_string_lossy()));
    }
    if let Err(e) = fs::rename(path, &dest) {
        // autre disque (17 sous Windows, 18 sous Linux) : copie puis suppression
        if !matches!(e.raw_os_error(), Some(17) | Some(18)) {
            return Err(io_msg("Impossible de déplacer", &e));
        }
        copy_all(path, &dest).map_err(|e| {
            let _ = if dest.is_dir() { fs::remove_dir_all(&dest) } else { fs::remove_file(&dest) };
            io_msg("Impossible de déplacer", &e)
        })?;
        let _ = if path.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) };
    }
    Ok(dest)
}

/// Copie (coller, dupliquer, glisser avec Ctrl, fichiers déposés depuis l'Explorateur).
/// Si le nom est pris, la copie s'appelle « nom (copie).ext ».
pub fn copy_into(path: &Path, dir: &Path) -> Result<PathBuf, String> {
    let name = path.file_name().ok_or("Impossible de copier.")?.to_string_lossy().into_owned();
    if !path.exists() {
        return Err(format!("« {name} » n'existe plus."));
    }
    if path.is_dir() && store::is_under(dir, path) {
        return Err("Impossible de copier un dossier dans lui-même.".into());
    }
    let dest = free_name(dir, &name, dir.join(&name).exists());
    copy_all(path, &dest).map_err(|e| {
        let _ = if dest.is_dir() { fs::remove_dir_all(&dest) } else { fs::remove_file(&dest) };
        io_msg(&format!("Impossible de copier « {name} »"), &e)
    })?;
    Ok(dest)
}

/// Met à la Corbeille. Jamais de suppression définitive en douce : si la Corbeille
/// n'est pas disponible, on le dit.
pub fn delete(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Ok(());
    }
    trash::delete(path).map_err(|e| format!("Impossible de mettre « {} » à la Corbeille : {e}", path.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()))
}

/* ------------------------- gestion des projets ------------------------- */

/// Comparaison de chemins sans tenir compte de `\\?\`, des / et (sous Windows) des majuscules.
fn path_key(p: &Path) -> String {
    let s = p.to_string_lossy();
    let s = s.strip_prefix(r"\\?\").unwrap_or(&s);
    let mut s = if cfg!(windows) { s.replace('/', "\\").to_lowercase() } else { s.to_string() };
    while s.len() > 1 && (s.ends_with('\\') || s.ends_with('/')) && !s.ends_with(":\\") {
        s.pop();
    }
    s
}

fn key_under(p: &str, dir: &str) -> bool {
    let sep = if cfg!(windows) { '\\' } else { '/' };
    p == dir || (p.starts_with(dir) && (dir.ends_with(sep) || p[dir.len()..].starts_with(sep)))
}

/// Dossiers à protéger : un projet ne peut être ni l'un d'eux, ni un dossier qui en contient un.
pub struct Protected {
    /// Interdits, ainsi que tout dossier qui les contient (Documents, Bureau, dossier personnel…).
    pub roots: Vec<PathBuf>,
    /// Interdits, ainsi que tout ce qu'ils contiennent (Windows, Program Files, dossier de Notes…).
    pub inside: Vec<PathBuf>,
}

impl Protected {
    /// Dossiers de Windows et de l'utilisateur. `app_dir` : dossier des données de Notes.
    pub fn system(app_dir: Option<&Path>) -> Protected {
        let mut roots: Vec<PathBuf> = [
            dirs::home_dir(),
            dirs::document_dir(),
            dirs::desktop_dir(),
            dirs::download_dir(),
            dirs::picture_dir(),
            dirs::audio_dir(),
            dirs::video_dir(),
            dirs::public_dir(),
            dirs::config_dir(),
            dirs::data_local_dir(),
            dirs::document_dir().map(|d| d.join("Projets Notes")),
            Some(std::env::temp_dir()),
        ]
        .into_iter()
        .flatten()
        .collect();
        for v in ["USERPROFILE", "OneDrive", "OneDriveConsumer", "OneDriveCommercial", "PUBLIC"] {
            if let Some(p) = std::env::var_os(v) {
                roots.push(PathBuf::from(p));
            }
        }
        let mut inside: Vec<PathBuf> = ["SystemRoot", "windir", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "ProgramData"]
            .iter()
            .filter_map(std::env::var_os)
            .map(PathBuf::from)
            .collect();
        inside.extend(app_dir.map(Path::to_path_buf));
        if let Some(exe_dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
            inside.push(exe_dir);
        }
        Protected { roots, inside }
    }
}

/// Garde-fou avant de supprimer ou renommer le dossier d'un projet.
pub fn check_project_dir(path: &Path, protected: &Protected) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("Chemin du projet invalide.".into());
    }
    let real = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let has_name = |p: &Path| p.components().any(|c| matches!(c, std::path::Component::Normal(_)));
    if !has_name(path) || !has_name(&real) {
        return Err("Notes refuse de toucher à la racine d'un disque.".into());
    }
    for p in [path, real.as_path()] {
        let k = path_key(p);
        for r in &protected.roots {
            let rk = path_key(r);
            let rk_real = fs::canonicalize(r).map(|c| path_key(&c)).unwrap_or_else(|_| rk.clone());
            if key_under(&rk, &k) || key_under(&rk_real, &k) {
                return Err(format!("Notes refuse de toucher à « {} » : c'est un dossier important de Windows ou il en contient un.", path.display()));
            }
        }
        for d in &protected.inside {
            let dk = path_key(d);
            let dk_real = fs::canonicalize(d).map(|c| path_key(&c)).unwrap_or_else(|_| dk.clone());
            if key_under(&k, &dk) || key_under(&k, &dk_real) || key_under(&dk, &k) || key_under(&dk_real, &k) {
                return Err(format!("Notes refuse de toucher à « {} » : ce dossier appartient à Windows ou à une application.", path.display()));
            }
        }
    }
    Ok(())
}

/// Supprime le dossier d'un projet : vérifié, puis envoyé à la Corbeille (jamais définitivement).
pub fn delete_project(path: &Path, protected: &Protected) -> Result<(), String> {
    if !path.is_dir() {
        return Err("Ce dossier n'existe plus.".into());
    }
    check_project_dir(path, protected)?;
    trash::delete(path).map_err(|e| format!("Impossible de mettre le dossier à la Corbeille : {e}\nRien n'a été supprimé. Ferme les programmes qui l'utilisent, ou supprime-le depuis l'Explorateur."))
}

/// Renomme le dossier d'un projet.
pub fn rename_project(path: &Path, name: &str, protected: &Protected) -> Result<PathBuf, String> {
    if !path.is_dir() {
        return Err("Ce dossier n'existe plus.".into());
    }
    check_project_dir(path, protected)?;
    rename(path, name)
}

/// Taille d'un projet (pour la confirmation de suppression), comptée rapidement.
#[derive(Serialize, Default, Debug)]
pub struct ProjectInfo {
    pub exists: bool,
    pub files: u64,
    pub dirs: u64,
    pub bytes: u64,
    /// Comptage arrêté avant la fin (très gros dossier).
    pub more: bool,
    /// Raison pour laquelle le dossier ne peut pas être supprimé (garde-fou).
    pub danger: Option<String>,
}

pub fn project_info(path: &Path, protected: &Protected) -> ProjectInfo {
    let mut info = ProjectInfo { exists: path.is_dir(), ..Default::default() };
    if !info.exists {
        return info;
    }
    info.danger = check_project_dir(path, protected).err();
    let start = std::time::Instant::now();
    let mut stack = vec![path.to_path_buf()];
    while let Some(d) = stack.pop() {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for e in rd.filter_map(Result::ok) {
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                info.dirs += 1;
                stack.push(e.path());
            } else {
                info.files += 1;
                info.bytes += e.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
        if info.files + info.dirs > 200_000 || start.elapsed() > std::time::Duration::from_millis(1500) {
            info.more = !stack.is_empty();
            break;
        }
    }
    info
}

/// Fichier de configuration du projet, créé avec les commandes devinées s'il n'existe pas.
pub fn ensure_config(root: &Path) -> Result<PathBuf, String> {
    let path = root.join(PROJECT_FILE);
    if path.is_file() {
        return Ok(path);
    }
    #[derive(Serialize)]
    struct Out {
        commandes: Vec<ProjectCmd>,
    }
    let mut cmds = project_commands(root);
    if cmds.is_empty() {
        cmds.push(ProjectCmd { nom: "Ma commande".into(), cmd: Some("echo Bonjour !".into()), ouvrir: None, outils: vec![] });
    }
    let json = serde_json::to_string_pretty(&Out { commandes: cmds }).map_err(|e| e.to_string())?;
    if let Some(p) = path.parent() {
        fs::create_dir_all(p).map_err(|e| io_msg("Impossible de créer .notes", &e))?;
    }
    fs::write(&path, json + "\n").map_err(|e| io_msg("Impossible de créer projet.json", &e))?;
    Ok(path)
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

/// Dossiers de compilation, sautés par la recherche et le graphe (mais affichés dans l'arbre).
pub(crate) const BUILD_DIRS: &[&str] = &["bin", "obj", "dist", "build", "out", "packages", "bower_components", "vendor"];
/// Fichiers générés, très longs et sans intérêt pour la recherche.
const SKIPPED_FILES: &[&str] = &["package-lock.json", "yarn.lock", "pnpm-lock.yaml", "Cargo.lock", "composer.lock", "poetry.lock"];

pub(crate) fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 12 || out.len() >= 20000 {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.filter_map(Result::ok) {
        let name = e.file_name().to_string_lossy().into_owned();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            let build = BUILD_DIRS.iter().any(|b| b.eq_ignore_ascii_case(&name)) && has_build_marker(dir);
            if !is_ignored_dir(&name) && !name.starts_with('.') && !build {
                walk(&e.path(), depth + 1, out);
            }
        } else if ft.is_file() && !SKIPPED_FILES.iter().any(|f| f.eq_ignore_ascii_case(&name)) {
            out.push(e.path());
        }
    }
}

/// Le dossier est celui d'un projet de code (les dossiers bin, obj, dist… y sont générés).
pub(crate) fn has_build_marker(dir: &Path) -> bool {
    ["package.json", "Cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts", "go.mod", "composer.json", "Makefile", "CMakeLists.txt"]
        .iter()
        .any(|f| dir.join(f).is_file())
        || fs::read_dir(dir).map(|rd| rd.filter_map(Result::ok).any(|e| matches!(ext_of(&e.path()).as_str(), "csproj" | "sln" | "fsproj" | "vbproj"))).unwrap_or(false)
}

pub(crate) fn read_small(p: &Path) -> Option<String> {
    if fs::metadata(p).ok()?.len() > 2 * 1024 * 1024 {
        return None;
    }
    decode_text(&fs::read(p).ok()?).ok()
}

#[derive(Serialize)]
pub struct Hit {
    pub path: String,
    pub name: String,
    /// Dossier du fichier, relatif au projet (vide à la racine).
    pub dir: String,
    /// Numéro de ligne (à partir de 1) ; 0 = le nom du fichier correspond.
    pub line: usize,
    pub text: String,
}

/// Numéro de la dernière recherche lancée : une recherche dépassée s'arrête d'elle-même.
static SEARCH_GEN: AtomicU64 = AtomicU64::new(0);

/// Recherche dans les noms et le contenu des fichiers du projet. Si une autre recherche
/// est lancée entre-temps (l'utilisateur tape encore), celle-ci s'arrête tout de suite.
pub fn search_latest(root: &Path, query: &str) -> Vec<Hit> {
    let gen = SEARCH_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    search_with(root, query, &|| SEARCH_GEN.load(Ordering::SeqCst) != gen)
}

#[cfg(test)]
pub fn search(root: &Path, query: &str) -> Vec<Hit> {
    search_with(root, query, &|| false)
}

fn search_with(root: &Path, query: &str, stale: &dyn Fn() -> bool) -> Vec<Hit> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }
    let mut files = Vec::new();
    walk(root, 0, &mut files);
    // les notes et le code d'abord, plus près de la racine d'abord
    files.sort_by_cached_key(|p| (p.components().count(), natural_key(&p.to_string_lossy())));
    let mut hits = Vec::new();
    for p in files {
        if stale() {
            return Vec::new();
        }
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let path = p.to_string_lossy().into_owned();
        let dir = p.parent().and_then(|d| d.strip_prefix(root).ok()).map(|d| d.to_string_lossy().into_owned()).unwrap_or_default();
        if name.to_lowercase().contains(&q) {
            hits.push(Hit { path: path.clone(), name: name.clone(), dir: dir.clone(), line: 0, text: String::new() });
        }
        if !is_text_like(&p) {
            continue;
        }
        let Some(text) = read_small(&p) else { continue };
        // tri rapide : la plupart des fichiers ne contiennent pas le mot cherché
        let lower = text.to_lowercase();
        if !lower.contains(&q) {
            continue;
        }
        let mut found = 0;
        for (i, l) in text.lines().enumerate() {
            if l.to_lowercase().contains(&q) {
                let t: String = l.trim().chars().take(160).collect();
                hits.push(Hit { path: path.clone(), name: name.clone(), dir: dir.clone(), line: i + 1, text: t });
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

/// Note visée par un lien interne : `Note#Titre`, `Note^bloc`, `Note\\` (tableau) -> `Note`.
/// Peut garder un chemin (`dossier/Note`).
pub fn wiki_note(target: &str) -> &str {
    target.split(['#', '^']).next().unwrap_or("").trim().trim_end_matches('\\').trim()
}

/// Nom (en minuscules, sans `.md`) de la note visée par un lien, et ses dossiers éventuels.
fn wiki_key(target: &str) -> (String, Vec<String>) {
    let target = wiki_note(target).replace('\\', "/");
    let mut parts: Vec<String> = target.split('/').filter(|p| !p.is_empty() && *p != ".").map(str::to_lowercase).collect();
    let last = parts.pop().unwrap_or_default();
    let name = ["md", "markdown", "txt"]
        .iter()
        .find_map(|e| last.strip_suffix(&format!(".{e}")))
        .unwrap_or(&last)
        .to_string();
    (name, parts)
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
            let target = wiki_note(inner.split('|').next().unwrap_or(""));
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

/// Liens déjà lus : fichier -> (date, taille, cibles). Le graphe est refait après chaque enregistrement :
/// seuls les fichiers changés sont relus. Ne garde que le dernier projet affiché.
type LinkCache = HashMap<PathBuf, (i64, u64, Arc<Vec<String>>)>;
static LINKS: Mutex<Option<LinkCache>> = Mutex::new(None);

fn links_of(p: &Path, old: &LinkCache, new: &mut LinkCache) -> Arc<Vec<String>> {
    let stamp = fs::metadata(p).ok().and_then(|m| {
        let t = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
        Some((t.as_millis() as i64, m.len()))
    });
    let known = stamp.and_then(|(t, len)| old.get(p).filter(|c| (c.0, c.1) == (t, len)).map(|c| c.2.clone()));
    let links = known.unwrap_or_else(|| Arc::new(read_small(p).map(|t| wiki_links(&t)).unwrap_or_default()));
    if let Some((t, len)) = stamp {
        new.insert(p.to_path_buf(), (t, len, links.clone()));
    }
    links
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
    let mut seen = HashSet::new();
    let old = LINKS.lock().unwrap_or_else(|e| e.into_inner()).take().unwrap_or_default();
    let mut read = LinkCache::new();
    for (i, p) in files.iter().enumerate() {
        for target in links_of(p, &old, &mut read).iter() {
            let key = wiki_key(target).0;
            let j = match by_name.get(&key) {
                Some(&j) => j,
                None => {
                    nodes.push(Node { name: target.clone(), path: String::new(), ext: String::new() });
                    by_name.insert(key, nodes.len() - 1);
                    nodes.len() - 1
                }
            };
            if i != j && seen.insert((i, j)) {
                links.push((i, j));
            }
        }
    }
    *LINKS.lock().unwrap_or_else(|e| e.into_inner()) = Some(read);
    Graph { nodes, links }
}

/// Fichier d'une note `[[Nom]]` dans le projet (même nom, sans tenir compte des majuscules).
/// Liens d'Obsidian : `[[Note#Titre]]`, `[[Note^bloc]]`, `[[dossier/Note]]`, `[[image.png]]`.
pub fn find_note(root: &Path, name: &str) -> Option<PathBuf> {
    let (key, dirs) = wiki_key(name);
    if key.is_empty() {
        return None;
    }
    let mut files = Vec::new();
    walk(root, 0, &mut files);
    let file_lower = |p: &Path| p.file_name().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    let mut found: Vec<PathBuf> = files.into_iter().filter(|p| stem_lower(p) == key || file_lower(p) == key).collect();
    // « dossier/Note » : d'abord la note rangée dans ce dossier
    if !dirs.is_empty() {
        let in_dirs = |p: &PathBuf| {
            let rel = p.parent().and_then(|d| d.strip_prefix(root).ok()).map(|d| d.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect::<Vec<_>>()).unwrap_or_default();
            rel.ends_with(&dirs)
        };
        if found.iter().any(in_dirs) {
            found.retain(in_dirs);
        }
    }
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
    fn projet_depuis_un_modele() {
        let base = std::env::temp_dir().join(format!("notes-modele-{}-{}", std::process::id(), store::now_ms()));
        fs::create_dir_all(&base).unwrap();
        let mut files = BTreeMap::new();
        files.insert("src/main.py".to_string(), "print('ok')\n".to_string());
        files.insert("donnees/".to_string(), String::new());
        files.insert(PROJECT_FILE.to_string(), r#"{"commandes":[{"nom":"Lancer","cmd":"python -u src/main.py","outils":["python"]}]}"#.to_string());
        let root = create_from_template(Some(&base), "Jeu", &files).unwrap();
        assert!(root.join("src/main.py").is_file() && root.join("donnees").is_dir());
        let cmds = project_commands(&root);
        assert_eq!(cmds.len(), 1);
        assert_eq!(cmds[0].cmd.as_deref(), Some("python -u src/main.py"));
        assert_eq!(cmds[0].outils, vec!["python"]);
        // chemins dangereux refusés, rien n'est créé
        for bad in ["../x.txt", "/etc/x", "a/../../b", "C:\\x.txt", ""] {
            let mut f = BTreeMap::new();
            f.insert(bad.to_string(), "x".to_string());
            assert!(create_from_template(Some(&base), "Mauvais", &f).is_err(), "{bad}");
        }
        assert!(!base.join("Mauvais").exists());
        // sans fichier de projet : commandes devinées
        let rs = create_from_template(Some(&base), "Rouille", &BTreeMap::from([("Cargo.toml".to_string(), String::new()), ("index.html".to_string(), String::new())])).unwrap();
        let cmds = project_commands(&rs);
        assert_eq!(cmds[0].cmd.as_deref(), Some("cargo run"));
        assert_eq!(cmds.last().unwrap().ouvrir.as_deref(), Some("index.html"));
        assert!(command_file(&rs, "../x").is_err());
        fs::remove_dir_all(&base).unwrap();
    }

    /// Crée un projet depuis un modèle de notes et vérifie : fichiers et dossiers vides créés à leur place,
    /// contenu intact, Markdown lisible, rien à lancer, et chaque lien [[…]] mène à une note du projet.
    fn verifie_modele_notes(base: &Path, nom: &str, files: &BTreeMap<String, String>) -> PathBuf {
        let root = create_from_template(Some(base), nom, files).unwrap();
        for (rel, text) in files {
            let p = root.join(rel.trim_end_matches('/'));
            assert!(p.starts_with(&root) && p != root, "{nom} : {rel}");
            if rel.ends_with('/') {
                assert!(p.is_dir() && fs::read_dir(&p).unwrap().next().is_none(), "{nom} : dossier vide {rel}");
            } else {
                assert!(p.is_file(), "{nom} : {rel}");
                assert_eq!(&fs::read_to_string(&p).unwrap(), text, "{nom} : {rel}");
                // ouverte puis enregistrée par Notes, la note ne change pas
                assert_eq!(&crate::md::to_md(&crate::md::from_md(text)), text, "{nom} : {rel}");
            }
        }
        assert!(project_commands(&root).is_empty(), "{nom} : un projet de notes n'a rien à lancer");
        let g = graph(&root);
        let absentes: Vec<_> = g.nodes.iter().filter(|n| n.path.is_empty()).map(|n| n.name.clone()).collect();
        assert!(absentes.is_empty(), "{nom} : liens vers des notes absentes {absentes:?}");
        assert!(!g.links.is_empty() && find_note(&root, "Accueil").is_some(), "{nom}");
        root
    }

    #[test]
    fn liens_obsidian() {
        let root = std::env::temp_dir().join(format!("notes-liens-obsidian-{}-{}", std::process::id(), store::now_ms()));
        for f in ["Accueil.md", "Projets/Plan.md", "Archives/Plan.md", "Notes/Version 1.2.md", "images/photo.png"] {
            let p = root.join(f);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, "x").unwrap();
        }
        assert_eq!(find_note(&root, "Accueil#Titre").unwrap(), root.join("Accueil.md"));
        assert_eq!(find_note(&root, "accueil^bloc-1").unwrap(), root.join("Accueil.md"));
        assert_eq!(find_note(&root, "Archives/Plan").unwrap(), root.join("Archives/Plan.md"));
        assert_eq!(find_note(&root, "Projets/Plan.md#Étapes").unwrap(), root.join("Projets/Plan.md"));
        assert_eq!(find_note(&root, "Version 1.2").unwrap(), root.join("Notes/Version 1.2.md"));
        assert_eq!(find_note(&root, "photo.png").unwrap(), root.join("images/photo.png"));
        assert!(find_note(&root, "#Titre").is_none());
        assert_eq!(wiki_links("[[A#t]] [[B^x|y]] [[C\\|z]] [[#local]] [[d/E]]"), vec!["A", "B", "C", "d/E"]);
        fs::write(root.join("Accueil.md"), "[[Projets/Plan#Étapes]] [[Version 1.2^b]]").unwrap();
        let g = graph(&root);
        let names: Vec<&str> = g.links.iter().map(|&(_, j)| g.nodes[j].name.as_str()).collect();
        assert!(names.contains(&"Plan") && names.contains(&"Version 1.2"), "{names:?}");
        assert!(g.nodes.iter().all(|n| !n.path.is_empty()));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn projet_de_notes_depuis_un_modele() {
        let base = std::env::temp_dir().join(format!("notes-modele-notes-{}-{}", std::process::id(), store::now_ms()));
        fs::create_dir_all(&base).unwrap();
        // extrait des modèles de src/modeles-notes.js : sous-dossiers, accents, dossiers vides, note datée
        let files: BTreeMap<String, String> = [
            ("Accueil.md", "# Cours\r\n\r\n- [[Mathématiques]]\r\n- [[Méthode de travail|la méthode]]\r\n- Aujourd'hui : [[2026-12-16]]\r\n"),
            ("Méthode de travail.md", "# Méthode\r\n\r\nÉcris `[[Accueil]]` pour relier.\r\n\r\n> Retour à l'[[Accueil]].\r\n"),
            ("Matières/Mathématiques/Mathématiques.md", "# Mathématiques\r\n\r\n1. Les fonctions : [[Maths - Chapitre 1|cours]]\r\n"),
            ("Matières/Mathématiques/Cours/Maths - Chapitre 1.md", "# Chapitre 1\r\n\r\n- [ ] Exercice 1\r\n- [x] Lire le cours\r\n\r\n| Date | Matière |\r\n| --- | --- |\r\n| 16/12 | [[Mathématiques]] |\r\n"),
            ("Matières/Français/Cours/", ""),
            ("40 Archives/", ""),
            ("Journal/2026/12 - Décembre/2026-12-16.md", "# Mercredi 16 décembre 2026\r\n\r\n[[Accueil]]\r\n"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        let root = verifie_modele_notes(&base, "Mes cours", &files);
        assert_eq!(find_note(&root, "maths - chapitre 1").unwrap(), root.join("Matières/Mathématiques/Cours/Maths - Chapitre 1.md"));
        // la case à cocher « - [ ] » devient une tâche
        let blocks = crate::md::from_md(&files["Matières/Mathématiques/Cours/Maths - Chapitre 1.md"]);
        assert!(blocks.iter().any(|b| b.kind == crate::txt::Kind::Task && !b.checked && b.runs.iter().map(|r| r.text.as_str()).collect::<String>() == "Exercice 1"));
        // un lien vers une note absente est bien repéré par la vérification
        let mut casse = files.clone();
        casse.insert("Accueil.md".into(), "[[Note absente]]\r\n".into());
        let b2 = base.clone();
        assert!(std::panic::catch_unwind(move || { verifie_modele_notes(&b2, "Cassé", &casse); }).is_err());
        fs::remove_dir_all(&base).unwrap();
    }

    /// Tous les modèles de notes, produits par l'interface :
    /// `NOTES_MODELES_JSON=modeles.json cargo test modeles_notes_reels -- --ignored --nocapture`
    /// (fichier JSON : { "id du modèle": { "chemin": "contenu" } }).
    #[test]
    #[ignore]
    fn modeles_notes_reels() {
        let path = std::env::var("NOTES_MODELES_JSON").expect("NOTES_MODELES_JSON");
        let all: BTreeMap<String, BTreeMap<String, String>> = serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap();
        let base = std::env::temp_dir().join(format!("notes-modeles-reels-{}-{}", std::process::id(), store::now_ms()));
        fs::create_dir_all(&base).unwrap();
        for (id, files) in &all {
            let root = verifie_modele_notes(&base, id, files);
            let g = graph(&root);
            println!("{id} : {} fichiers, {} notes, {} liens", files.len(), g.nodes.len(), g.links.len());
        }
        fs::remove_dir_all(&base).unwrap();
    }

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
        // changer seulement la casse, sans jamais écraser un autre fichier (disques qui distinguent la casse)
        let upper = rename(&renamed, "App.py").unwrap();
        assert_eq!(upper.file_name().unwrap(), "App.py");
        fs::write(&renamed, "autre").unwrap();
        if fs::read_dir(&sub).unwrap().count() > 1 {
            assert!(rename(&renamed, "App.py").is_err());
            assert_eq!(fs::read_to_string(&renamed).unwrap(), "autre");
            fs::remove_file(&upper).unwrap();
        }
        let moved = move_into(&renamed, &root).unwrap();
        assert!(moved.exists() && !renamed.exists());
        assert!(move_into(&sub, &sub).is_err());
        delete(&sub).unwrap();
        assert!(!sub.exists());
        assert!(delete(&sub).is_ok(), "déjà supprimé : rien à faire");
        assert_eq!(natural("note 2", "note 10"), std::cmp::Ordering::Less);
        fs::remove_dir_all(&base).unwrap();
    }

    fn base(nom: &str) -> PathBuf {
        let b = std::env::temp_dir().join(format!("notes-{nom}-{}-{}", std::process::id(), store::now_ms()));
        fs::create_dir_all(&b).unwrap();
        b
    }

    #[test]
    fn noms_windows() {
        assert_eq!(check_name("  Idées  ").unwrap(), "Idées");
        assert_eq!(check_name("rapport. ").unwrap(), "rapport");
        assert_eq!(check_name("été 2025 (v2)").unwrap(), "été 2025 (v2)");
        assert_eq!(check_name(".gitignore").unwrap(), ".gitignore");
        for bad in ["", "  ", "...", "a:b", "a/b", "a\\b", "quoi?", "x*y", "<x>", "\"guillemets\"", "pipe|", "tab\tici"] {
            assert!(check_name(bad).is_err(), "{bad:?}");
        }
        for bad in ["CON", "con.txt", "Prn", "aux.tar.gz", "NUL ", "com1", "LPT9.md", "conin$"] {
            assert!(check_name(bad).unwrap_err().contains("réservé"), "{bad:?}");
        }
        for ok in ["console", "COM10", "lpt", "contrat.txt", "nullement"] {
            assert!(check_name(ok).is_ok(), "{ok:?}");
        }
        assert!(check_name(&"a".repeat(201)).is_err());
        assert!(looks_like_ext("md") && looks_like_ext("7z") && !looks_like_ext("2 notes") && !looks_like_ext("5"));
    }

    #[test]
    fn renommer_copier_coller() {
        let root = base("arbre");
        let a = create_file(&root, "Chapitre", "md").unwrap();
        // un point dans le nom ne fait pas perdre l'extension
        let v = rename(&a, "v1.2 notes").unwrap();
        assert_eq!(v.file_name().unwrap(), "v1.2 notes.md");
        // changer seulement les majuscules
        let maj = rename(&v, "V1.2 Notes").unwrap();
        assert_eq!(maj.file_name().unwrap(), "V1.2 Notes.md");
        assert!(rename(&maj, "CON").is_err() && rename(&maj, "a:b").is_err());
        let autre = create_file(&root, "Autre", "md").unwrap();
        assert!(rename(&autre, "V1.2 Notes").unwrap_err().contains("existe déjà"));
        assert!(create_folder(&root, "aux").is_err());
        assert_eq!(create_file(&root, "nul", "txt").unwrap().file_name().unwrap(), "nul_.txt");
        assert_eq!(create_file(&root, "Notes : semaine 1", "md").unwrap().file_name().unwrap(), "Notes semaine 1.md");

        // dupliquer (copie dans le même dossier) : « (copie) », puis « (copie 2) »
        let c1 = copy_into(&autre, &root).unwrap();
        let c2 = copy_into(&autre, &root).unwrap();
        assert_eq!(c1.file_name().unwrap(), "Autre (copie).md");
        assert_eq!(c2.file_name().unwrap(), "Autre (copie 2).md");
        assert_eq!(fs::read(&c1).unwrap(), fs::read(&autre).unwrap());

        // copier un dossier entier, dans un autre dossier puis dans lui-même (refusé)
        let d = create_folder(&root, "Dossier é").unwrap();
        fs::write(d.join("x.txt"), "x").unwrap();
        create_folder(&d, "sous").unwrap();
        let cible = create_folder(&root, "Cible").unwrap();
        let cd = copy_into(&d, &cible).unwrap();
        assert!(cd.join("x.txt").is_file() && cd.join("sous").is_dir());
        assert!(copy_into(&d, &d.join("sous")).is_err());
        let cd2 = copy_into(&d, &root).unwrap();
        assert_eq!(cd2.file_name().unwrap(), "Dossier é (copie)");

        // couper / coller : déplacer, collision, même dossier
        let moved = move_into(&c2, &cible).unwrap();
        assert!(moved.exists() && !c2.exists());
        assert_eq!(move_into(&moved, &cible).unwrap(), moved, "déjà dans ce dossier");
        fs::write(root.join("Autre (copie 2).md"), "y").unwrap();
        assert!(move_into(&root.join("Autre (copie 2).md"), &cible).unwrap_err().contains("existe déjà"));
        assert_eq!(free_name(&root, "neuf.txt", false), root.join("neuf.txt"));
        assert_eq!(free_name(&root, "Autre.md", false), root.join("Autre (2).md"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn garde_fous_des_projets() {
        let b = base("garde");
        let maison = b.join("Utilisateur");
        let docs = maison.join("Documents");
        let appli = b.join("AppData").join("Notes");
        let projet = docs.join("Projets Notes").join("Mon projet");
        fs::create_dir_all(&projet).unwrap();
        fs::create_dir_all(&appli).unwrap();
        fs::write(projet.join("a.md"), "a").unwrap();
        let prot = Protected { roots: vec![maison.clone(), docs.clone(), docs.join("Projets Notes")], inside: vec![appli.clone()] };
        assert!(check_project_dir(&projet, &prot).is_ok());
        // dossiers importants, ou qui en contiennent un
        for bad in [&maison, &docs, &docs.join("Projets Notes"), &b, &appli, &appli.join("extensions"), &b.join("AppData")] {
            fs::create_dir_all(bad).unwrap();
            assert!(check_project_dir(bad, &prot).is_err(), "{}", bad.display());
        }
        // même écrit autrement (« .. »)
        assert!(check_project_dir(&projet.join("..").join(".."), &prot).is_err());
        // racine du disque, chemin relatif
        let racine = if cfg!(windows) { PathBuf::from("C:\\") } else { PathBuf::from("/") };
        assert!(check_project_dir(&racine, &prot).is_err());
        assert!(check_project_dir(Path::new("relatif"), &prot).is_err());
        // les vrais dossiers du système sont protégés
        let sys = Protected::system(Some(&appli));
        if let Some(h) = dirs::home_dir() {
            assert!(check_project_dir(&h, &sys).is_err());
        }
        assert!(check_project_dir(&std::env::temp_dir(), &sys).is_err());
        assert!(delete_project(&docs, &prot).is_err() && docs.exists());

        // informations et renommage
        let info = project_info(&projet, &prot);
        assert!(info.exists && info.files == 1 && info.danger.is_none());
        assert!(project_info(&docs, &prot).danger.is_some());
        assert!(!project_info(&b.join("absent"), &prot).exists);
        let renomme = rename_project(&projet, "Projet renommé", &prot).unwrap();
        assert!(renomme.join("a.md").is_file() && !projet.exists());
        assert!(rename_project(&docs, "Docs", &prot).is_err() && docs.exists());
        assert!(rename_project(&renomme, "PRN", &prot).is_err());

        // configuration des commandes
        let cfg = ensure_config(&renomme).unwrap();
        assert!(cfg.ends_with(PROJECT_FILE));
        assert_eq!(project_commands(&renomme)[0].nom, "Ma commande");
        fs::remove_dir_all(&b).unwrap();
    }

    #[test]
    fn recherche_ignore_les_dossiers_generes() {
        let root = base("recherche");
        fs::write(root.join("package.json"), "{}").unwrap();
        fs::create_dir_all(root.join("dist")).unwrap();
        fs::write(root.join("dist").join("app.js"), "const aiguille = 1;").unwrap();
        fs::write(root.join("package-lock.json"), "aiguille").unwrap();
        fs::create_dir_all(root.join("src").join("Sous dossier")).unwrap();
        fs::write(root.join("src").join("Sous dossier").join("main.js"), "// AIGUILLE ici\n").unwrap();
        let hits = search(&root, "aiguille");
        assert_eq!(hits.len(), 1, "{:?}", hits.iter().map(|h| &h.path).collect::<Vec<_>>());
        assert_eq!(hits[0].line, 1);
        assert_eq!(Path::new(&hits[0].dir), Path::new("src").join("Sous dossier"));
        // sans package.json, « dist » est un dossier comme un autre
        fs::remove_file(root.join("package.json")).unwrap();
        assert_eq!(search(&root, "aiguille").len(), 2);
        // une recherche dépassée s'arrête
        assert!(search_with(&root, "aiguille", &|| true).is_empty());
        fs::remove_dir_all(&root).unwrap();
    }

    /// Le graphe garde les liens des fichiers qui n'ont pas changé, et relit les autres.
    #[test]
    fn graphe_a_jour() {
        let root = std::env::temp_dir().join(format!("notes-graphe-{}-{}", std::process::id(), store::now_ms()));
        fs::create_dir_all(&root).unwrap();
        for (n, t) in [("a.md", "[[b]] [[b]] et [[c]]"), ("b.md", "[[a]]"), ("c.md", "rien")] {
            fs::write(root.join(n), t).unwrap();
        }
        let liens = || {
            let g = graph(&root);
            let mut v: Vec<String> = g.links.iter().map(|&(i, j)| format!("{}>{}", g.nodes[i].name, g.nodes[j].name)).collect();
            v.sort();
            v.join(" ")
        };
        assert_eq!(liens(), "a>b a>c b>a");
        assert_eq!(liens(), "a>b a>c b>a");
        fs::write(root.join("c.md"), "vers [[a]] et [[Nouvelle]]").unwrap();
        assert_eq!(liens(), "a>b a>c b>a c>Nouvelle c>a");
        fs::remove_file(root.join("b.md")).unwrap();
        assert_eq!(liens(), "a>b a>c c>Nouvelle c>a");
        fs::remove_dir_all(&root).unwrap();
    }
}
