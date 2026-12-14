//! Extensions : des dossiers avec un `manifest.json` et un fichier JavaScript,
//! rangés dans `extensions/` du dossier de l'appli (un peu comme VS Code).
//!
//! Le Rust se contente de les lister, installer, créer et supprimer ;
//! le code de l'extension est exécuté par l'interface (`src/extensions.js`),
//! qui lui donne l'objet `notes` (commandes, modèles de projet, extraits de code…).

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Extensions officielles livrées avec Notes : (identifiant, fichiers).
pub const OFFICIAL: &[(&str, &[(&str, &str)])] = &[(
    "neoofix.minecraft",
    &[
        ("manifest.json", include_str!("../extensions/minecraft/manifest.json")),
        ("extension.js", include_str!("../extensions/minecraft/extension.js")),
        ("README.md", include_str!("../extensions/minecraft/README.md")),
    ],
)];

#[derive(Deserialize)]
struct Manifest {
    id: String,
    name: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    description: String,
    /// Fichier JavaScript lancé au démarrage (par défaut extension.js).
    #[serde(default)]
    main: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct Ext {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    pub path: String,
    /// Code JavaScript de l'extension.
    pub code: String,
    pub official: bool,
    /// Problème trouvé (manifeste illisible…) : l'extension n'est pas chargée.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Extension officielle pas encore installée (proposée dans les Paramètres).
#[derive(Serialize)]
pub struct Available {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && !id.starts_with('.')
}

fn read_manifest(dir: &Path) -> Result<Manifest, String> {
    let text = fs::read_to_string(dir.join("manifest.json")).map_err(|_| "manifest.json introuvable.".to_string())?;
    let m: Manifest = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| format!("manifest.json invalide : {e}"))?;
    if !valid_id(&m.id) {
        return Err("« id » invalide dans manifest.json (lettres, chiffres, - _ . seulement).".into());
    }
    if m.name.trim().is_empty() {
        return Err("« name » manque dans manifest.json.".into());
    }
    Ok(m)
}

fn main_file(m: &Manifest) -> Result<PathBuf, String> {
    let rel = m.main.clone().unwrap_or_else(|| "extension.js".into());
    let p = PathBuf::from(&rel);
    if p.is_absolute() || p.components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
        return Err("« main » doit être un fichier de l'extension.".into());
    }
    Ok(p)
}

fn load(dir: &Path) -> Ext {
    let folder = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut ext = Ext {
        id: folder.clone(),
        name: folder,
        version: String::new(),
        author: String::new(),
        description: String::new(),
        path: dir.to_string_lossy().into_owned(),
        code: String::new(),
        official: false,
        error: None,
    };
    match read_manifest(dir) {
        Ok(m) => {
            ext.official = OFFICIAL.iter().any(|(id, _)| *id == m.id);
            let code = main_file(&m).and_then(|rel| {
                let p = dir.join(rel);
                if p.is_file() { fs::read_to_string(&p).map_err(|e| format!("{} illisible : {e}", p.display())) } else { Ok(String::new()) }
            });
            match code {
                Ok(c) => ext.code = c,
                Err(e) => ext.error = Some(e),
            }
            ext.id = m.id;
            ext.name = m.name;
            ext.version = m.version;
            ext.author = m.author;
            ext.description = m.description;
        }
        Err(e) => ext.error = Some(e),
    }
    ext
}

/// Extensions installées, triées par nom. Les extensions officielles sont mises à jour avec Notes.
pub fn list(root: &Path) -> Vec<Ext> {
    let _ = fs::create_dir_all(root);
    refresh_official(root);
    let mut out: Vec<Ext> = fs::read_dir(root)
        .map(|rd| rd.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_dir() && !p.to_string_lossy().ends_with(".part")).map(|p| load(&p)).collect())
        .unwrap_or_default();
    out.sort_by_key(|e| (!e.official, e.name.to_lowercase()));
    out
}

/// Version d'une extension officielle livrée avec cette version de Notes.
fn official_manifest(files: &[(&str, &str)]) -> Option<Manifest> {
    files.iter().find(|(n, _)| *n == "manifest.json").and_then(|(_, t)| serde_json::from_str(t).ok())
}

/// Remplace les fichiers d'une extension officielle installée si Notes en livre une autre version.
fn refresh_official(root: &Path) {
    for (id, files) in OFFICIAL {
        let dir = root.join(id);
        let Ok(installed) = read_manifest(&dir) else { continue };
        if official_manifest(files).is_some_and(|m| m.version != installed.version) {
            let _ = write_files(&dir, files);
        }
    }
}

fn write_files(dir: &Path, files: &[(&str, &str)]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    for (name, text) in files {
        fs::write(dir.join(name), text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Extensions officielles pas encore installées.
pub fn available(root: &Path) -> Vec<Available> {
    OFFICIAL
        .iter()
        .filter(|(id, _)| !root.join(id).join("manifest.json").is_file())
        .filter_map(|(_, files)| official_manifest(files))
        .map(|m| Available { id: m.id, name: m.name, version: m.version, author: m.author, description: m.description })
        .collect()
}

pub fn install_official(root: &Path, id: &str) -> Result<Ext, String> {
    let (_, files) = OFFICIAL.iter().find(|(i, _)| *i == id).ok_or("Extension officielle inconnue.")?;
    let dir = root.join(id);
    write_files(&dir, files)?;
    Ok(load(&dir))
}

fn copy_dir(from: &Path, to: &Path, depth: usize) -> Result<(), String> {
    if depth > 12 {
        return Err("Dossier trop profond.".into());
    }
    fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for e in fs::read_dir(from).map_err(|e| e.to_string())?.filter_map(Result::ok) {
        let name = e.file_name();
        let n = name.to_string_lossy();
        if n == ".git" || n == "node_modules" {
            continue;
        }
        let src = e.path();
        let ft = e.file_type().map_err(|e| e.to_string())?;
        if ft.is_dir() {
            copy_dir(&src, &to.join(&name), depth + 1)?;
        } else if ft.is_file() {
            fs::copy(&src, to.join(&name)).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Dossier qui contient manifest.json : `dir` lui-même ou son unique sous-dossier (archive .zip).
fn find_root(dir: &Path) -> Option<PathBuf> {
    if dir.join("manifest.json").is_file() {
        return Some(dir.to_path_buf());
    }
    let subs: Vec<PathBuf> = fs::read_dir(dir).ok()?.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_dir()).collect();
    match subs.as_slice() {
        [one] if one.join("manifest.json").is_file() => Some(one.clone()),
        _ => None,
    }
}

/// Installe (ou met à jour) une extension depuis un dossier.
pub fn install_dir(root: &Path, from: &Path) -> Result<Ext, String> {
    let src = find_root(from).ok_or("Ce dossier ne contient pas d'extension Notes (manifest.json).")?;
    let m = read_manifest(&src)?;
    let dest = root.join(&m.id);
    if fs::canonicalize(&src).ok() == fs::canonicalize(&dest).ok() && dest.exists() {
        return Ok(load(&dest));
    }
    let tmp = root.join(format!("{}.part", m.id));
    let _ = fs::remove_dir_all(&tmp);
    copy_dir(&src, &tmp, 0).inspect_err(|_| {
        let _ = fs::remove_dir_all(&tmp);
    })?;
    let _ = fs::remove_dir_all(&dest);
    fs::rename(&tmp, &dest).map_err(|e| e.to_string())?;
    Ok(load(&dest))
}

/// Installe une extension depuis une archive .zip.
pub fn install_zip(root: &Path, zip_path: &Path) -> Result<Ext, String> {
    let tmp = std::env::temp_dir().join(format!("notes-extension-{}", crate::store::now_ms()));
    let res = (|| {
        let f = fs::File::open(zip_path).map_err(|e| e.to_string())?;
        let mut zip = zip::ZipArchive::new(f).map_err(|e| format!("Archive illisible : {e}"))?;
        zip.extract(&tmp).map_err(|e| format!("Décompression impossible : {e}"))?;
        install_dir(root, &tmp)
    })();
    let _ = fs::remove_dir_all(&tmp);
    res
}

pub fn uninstall(root: &Path, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err("Extension inconnue.".into());
    }
    let dir = root.join(id);
    if !dir.is_dir() {
        return Err("Extension introuvable.".into());
    }
    fs::remove_dir_all(&dir).map_err(|e| format!("Impossible de supprimer l'extension : {e}"))
}

/// « Été » -> « Ete » (pour les identifiants).
fn fold_ascii(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            'à' | 'â' | 'ä' | 'á' | 'ã' => 'a',
            'À' | 'Â' | 'Ä' | 'Á' => 'A',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'É' | 'È' | 'Ê' | 'Ë' => 'E',
            'î' | 'ï' | 'í' => 'i',
            'Î' | 'Ï' => 'I',
            'ô' | 'ö' | 'ó' | 'õ' => 'o',
            'Ô' | 'Ö' => 'O',
            'ù' | 'û' | 'ü' | 'ú' => 'u',
            'Ù' | 'Û' | 'Ü' => 'U',
            'ç' => 'c',
            'Ç' => 'C',
            'ñ' => 'n',
            c => c,
        })
        .collect()
}

/// Crée une extension d'exemple à compléter ; renvoie son dossier.
pub fn create(root: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Donne un nom à l'extension.".into());
    }
    let slug: String = fold_ascii(name)
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let slug = if slug.is_empty() { "extension".to_string() } else { slug };
    let mut id = format!("moi.{slug}");
    let mut n = 2;
    while root.join(&id).exists() {
        id = format!("moi.{slug}-{n}");
        n += 1;
    }
    let dir = root.join(&id);
    let manifest = serde_json::json!({
        "id": id,
        "name": name,
        "version": "1.0.0",
        "author": "Moi",
        "description": "Ma première extension pour Notes.",
        "main": "extension.js"
    });
    let js = include_str!("../extensions/exemple.js").replace("{{NOM}}", &name.replace(['"', '\\', '`'], ""));
    write_files(&dir, &[("manifest.json", &serde_json::to_string_pretty(&manifest).unwrap_or_default()), ("extension.js", &js)])?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extensions() {
        let root = std::env::temp_dir().join(format!("notes-ext-{}-{}", std::process::id(), crate::store::now_ms()));
        // l'extension officielle est proposée, puis installée
        assert_eq!(available(&root).len(), OFFICIAL.len());
        let mc = install_official(&root, "neoofix.minecraft").unwrap();
        assert!(mc.official && mc.error.is_none() && mc.code.contains("notes.templates.add"), "{:?}", mc.error);
        assert!(available(&root).is_empty());

        // une extension créée par l'utilisateur
        let dir = create(&root, "Mes outils é").unwrap();
        assert!(dir.ends_with("moi.mes-outils-e"));
        let all = list(&root);
        assert_eq!(all.len(), 2);
        assert!(all[0].official);
        let mine = all.iter().find(|e| e.id == "moi.mes-outils-e").unwrap();
        assert!(mine.code.contains("Mes outils é") && mine.error.is_none());

        // installer depuis un dossier (copie), puis depuis lui-même (rien à faire)
        let src = root.with_extension("src");
        write_files(&src.join("ext"), &[("manifest.json", r#"{"id":"a.b","name":"AB","version":"2"}"#), ("extension.js", "notes.toast('ab')")]).unwrap();
        let ab = install_dir(&root, &src).unwrap();
        assert_eq!((ab.id.as_str(), ab.version.as_str()), ("a.b", "2"));
        assert!(install_dir(&root, &root.join("a.b")).is_ok());

        // manifeste invalide : signalé, pas chargé
        write_files(&root.join("casse"), &[("manifest.json", r#"{"id":"../x","name":"X"}"#)]).unwrap();
        assert!(list(&root).iter().any(|e| e.id == "casse" && e.error.is_some()));
        write_files(&src.join("ext"), &[("manifest.json", r#"{"id":"c","name":"C","main":"../../x.js"}"#)]).unwrap();
        assert!(install_dir(&root, &src).unwrap().error.is_some());

        uninstall(&root, "a.b").unwrap();
        assert!(uninstall(&root, "../a").is_err());
        assert!(!root.join("a.b").exists());
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&src).unwrap();
    }
}
