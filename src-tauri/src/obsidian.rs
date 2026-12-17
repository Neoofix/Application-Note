//! Import des coffres Obsidian.
//!
//! Les coffres sont retrouvés dans le fichier de réglages d'Obsidian (`obsidian.json` :
//! chemins, dernière ouverture), ou choisis à la main (un dossier qui contient `.obsidian/`).
//! Deux façons de les utiliser : les ouvrir comme projet (rien n'est copié, Notes et
//! Obsidian travaillent sur les mêmes fichiers) ou les copier dans Documents › Projets Notes
//! (copie complète, `.obsidian/` compris ; l'original n'est jamais modifié).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;

/// Au-delà, on arrête de compter (gros dossier choisi par erreur).
const MAX_FILES: usize = 200_000;

#[derive(Serialize, Clone, Debug, Default)]
pub struct Vault {
    pub name: String,
    pub path: String,
    /// Notes (.md) hors des dossiers cachés (`.obsidian`, `.trash`…).
    pub notes: usize,
    /// Tous les fichiers (copiés par « Copier dans Projets Notes »).
    pub files: usize,
    pub size: u64,
    /// Plus de fichiers que ce qu'on a compté.
    pub more: bool,
    /// Dernière ouverture dans Obsidian (ms depuis 1970).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opened: Option<u64>,
    pub exists: bool,
}

/// Emplacements possibles de `obsidian.json` (Windows, macOS, Linux, Flatpak, Snap).
pub fn config_files() -> Vec<PathBuf> {
    let mut out = Vec::new();
    // Windows : %APPDATA%\obsidian ; macOS : ~/Library/Application Support/obsidian ; Linux : ~/.config/obsidian
    if let Some(c) = dirs::config_dir() {
        out.push(c.join("obsidian").join("obsidian.json"));
    }
    #[cfg(target_os = "linux")]
    if let Some(h) = dirs::home_dir() {
        out.push(h.join(".var/app/md.obsidian.Obsidian/config/obsidian/obsidian.json"));
        out.push(h.join("snap/obsidian/current/.config/obsidian/obsidian.json"));
    }
    out
}

/// `obsidian.json` -> (chemin, dernière ouverture) de chaque coffre.
pub fn parse_config(text: &str) -> Vec<(String, Option<u64>)> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else { return Vec::new() };
    let Some(vaults) = v.get("vaults").and_then(|v| v.as_object()) else { return Vec::new() };
    vaults
        .values()
        .filter_map(|v| {
            let path = v.get("path")?.as_str()?.trim();
            (!path.is_empty()).then(|| (path.to_string(), v.get("ts").and_then(|t| t.as_u64())))
        })
        .collect()
}

fn is_hidden(name: &str) -> bool {
    name.starts_with('.')
}

/// (notes, fichiers, taille, trop de fichiers).
fn count(dir: &Path) -> (usize, usize, u64, bool) {
    let (mut notes, mut files, mut size) = (0, 0, 0u64);
    let mut stack = vec![(dir.to_path_buf(), false)];
    while let Some((d, hidden)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for e in rd.filter_map(Result::ok) {
            let Ok(ft) = e.file_type() else { continue };
            let name = e.file_name().to_string_lossy().into_owned();
            if ft.is_dir() {
                stack.push((e.path(), hidden || is_hidden(&name)));
            } else if ft.is_file() {
                files += 1;
                size += e.metadata().map(|m| m.len()).unwrap_or(0);
                if !hidden && name.to_lowercase().ends_with(".md") {
                    notes += 1;
                }
                if files >= MAX_FILES {
                    return (notes, files, size, true);
                }
            }
        }
    }
    (notes, files, size, false)
}

fn vault_at(path: &Path, opened: Option<u64>) -> Vault {
    let exists = path.join(".obsidian").is_dir();
    let (notes, files, size, more) = if exists { count(path) } else { (0, 0, 0, false) };
    Vault {
        name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string_lossy().into_owned()),
        path: path.to_string_lossy().into_owned(),
        notes,
        files,
        size,
        more,
        opened,
        exists,
    }
}

/// Coffres connus d'Obsidian sur cet ordinateur, du plus récemment ouvert au plus ancien.
pub fn vaults() -> Vec<Vault> {
    let mut found: Vec<(String, Option<u64>)> = Vec::new();
    for f in config_files() {
        let Ok(text) = fs::read_to_string(&f) else { continue };
        for (path, ts) in parse_config(&text) {
            let key = path.trim_end_matches(['/', '\\']).to_lowercase();
            match found.iter_mut().find(|(p, _)| p.trim_end_matches(['/', '\\']).to_lowercase() == key) {
                Some(existing) => existing.1 = existing.1.max(ts),
                None => found.push((path, ts)),
            }
        }
    }
    let mut out: Vec<Vault> = found.into_iter().map(|(p, ts)| vault_at(Path::new(&p), ts)).collect();
    out.sort_by(|a, b| b.exists.cmp(&a.exists).then(b.opened.cmp(&a.opened)));
    out
}

/// Dossier choisi à la main : doit être un coffre (contenir `.obsidian/`).
pub fn inspect(path: &Path) -> Result<Vault, String> {
    if !path.is_dir() {
        return Err("Ce dossier n'existe plus.".into());
    }
    if !path.join(".obsidian").is_dir() {
        return Err("Ce dossier n'est pas un coffre Obsidian : il ne contient pas de dossier « .obsidian ». Choisis le dossier du coffre lui-même.".into());
    }
    Ok(vault_at(path, None))
}

/// Demande d'arrêt de la copie en cours.
pub static CANCEL: AtomicBool = AtomicBool::new(false);
static COPYING: AtomicBool = AtomicBool::new(false);

#[derive(Serialize, Clone, Debug)]
pub struct Progress {
    pub done: usize,
    pub total: usize,
    pub file: String,
}

#[derive(Serialize, Debug)]
pub struct Copied {
    pub path: String,
    pub files: usize,
    /// Fichiers qui n'ont pas pu être copiés (les 20 premiers).
    pub failed: Vec<String>,
    pub failed_count: usize,
}

struct Busy;
impl Drop for Busy {
    fn drop(&mut self) {
        COPYING.store(false, Ordering::SeqCst);
    }
}

/// Copie complète d'un coffre dans `parent` (par défaut Documents › Projets Notes),
/// dans un nouveau dossier du même nom (« Coffre (2) » s'il existe déjà).
/// L'original n'est que lu. Annulée par `CANCEL` : la copie partielle est retirée.
pub fn copy_vault(src: &Path, parent: Option<&Path>, progress: &mut dyn FnMut(Progress)) -> Result<Copied, String> {
    let v = inspect(src)?;
    if COPYING.swap(true, Ordering::SeqCst) {
        return Err("Une copie est déjà en cours.".into());
    }
    let _busy = Busy;
    CANCEL.store(false, Ordering::SeqCst);
    let parent = match parent {
        Some(p) => p.to_path_buf(),
        None => dirs::document_dir().or_else(dirs::home_dir).ok_or("Impossible de trouver le dossier Documents.")?.join("Projets Notes"),
    };
    // le dossier d'arrivée ne doit pas être dans le coffre (copie sans fin)
    let src_real = fs::canonicalize(src).map_err(|e| e.to_string())?;
    let mut probe = parent.clone();
    while !probe.exists() {
        match probe.parent() {
            Some(p) => probe = p.to_path_buf(),
            None => break,
        }
    }
    if fs::canonicalize(&probe).is_ok_and(|p| p.starts_with(&src_real)) {
        return Err(format!("Le dossier « {} » est dans ce coffre : ouvre plutôt le coffre comme projet.", parent.display()));
    }
    let dest = crate::project::new_project_dir(Some(&parent), &v.name)?;
    let total = v.files;
    let mut done = 0;
    let mut failed = Vec::new();
    let mut failed_count = 0;
    let mut last = Instant::now() - Duration::from_secs(1);
    let mut stack = vec![(src_real.clone(), dest.clone())];
    let result = (|| -> Result<(), String> {
        while let Some((from, to)) = stack.pop() {
            fs::create_dir_all(&to).map_err(|e| format!("Impossible de créer « {} » : {e}", to.display()))?;
            let Ok(rd) = fs::read_dir(&from) else {
                failed_count += 1;
                failed.push(from.to_string_lossy().into_owned());
                continue;
            };
            for e in rd.filter_map(Result::ok) {
                if CANCEL.load(Ordering::SeqCst) {
                    return Err("Copie annulée.".into());
                }
                let Ok(ft) = e.file_type() else { continue };
                let target = to.join(e.file_name());
                if ft.is_dir() {
                    stack.push((e.path(), target));
                } else if ft.is_file() {
                    done += 1;
                    let ok = fs::copy(e.path(), &target).is_ok();
                    if ok {
                        // dates de modification gardées (tri par date dans Obsidian)
                        if let Ok(m) = e.metadata().and_then(|m| m.modified()) {
                            let _ = fs::File::options().write(true).open(&target).and_then(|f| f.set_modified(m));
                        }
                    } else {
                        failed_count += 1;
                        if failed.len() < 20 {
                            failed.push(e.path().strip_prefix(&src_real).unwrap_or(&e.path()).to_string_lossy().into_owned());
                        }
                    }
                    if last.elapsed() >= Duration::from_millis(80) || done == total {
                        last = Instant::now();
                        let file = e.path().strip_prefix(&src_real).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
                        progress(Progress { done, total: total.max(done), file });
                    }
                }
                // liens symboliques : non suivis
            }
        }
        Ok(())
    })();
    if let Err(e) = result {
        // dossier que l'on vient de créer : la copie partielle n'a pas de valeur
        let _ = fs::remove_dir_all(&dest);
        return Err(e);
    }
    progress(Progress { done, total: total.max(done), file: String::new() });
    Ok(Copied { path: dest.to_string_lossy().into_owned(), files: done, failed, failed_count })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reglages_d_obsidian() {
        let json = r#"{"vaults":{"a1b2":{"path":"C:\\Users\\moi\\Coffre","ts":1734000000000,"open":true},"c3d4":{"path":"/home/moi/Notes","ts":1700000000000},"vide":{"path":""}},"frame":"hidden"}"#;
        let v = parse_config(json);
        assert_eq!(v.len(), 2);
        assert!(v.contains(&("C:\\Users\\moi\\Coffre".to_string(), Some(1734000000000))));
        assert!(v.contains(&("/home/moi/Notes".to_string(), Some(1700000000000))));
        assert!(parse_config("pas du json").is_empty());
        assert!(parse_config("{}").is_empty());
        assert!(config_files().iter().all(|p| p.ends_with("obsidian/obsidian.json")));
    }

    #[test]
    fn copie_d_un_coffre() {
        let base = std::env::temp_dir().join(format!("notes-obsidian-{}-{}", std::process::id(), crate::store::now_ms()));
        let coffre = base.join("Mon coffre");
        for (f, t) in [
            (".obsidian/app.json", "{}"),
            (".obsidian/plugins/dataview/main.js", "//"),
            ("Accueil.md", "---\ntags: [a]\n---\n# Accueil\n"),
            ("Dossier/Note.md", "[[Accueil#Titre]]"),
            ("Dossier/image.png", "png"),
            (".trash/vieux.md", "x"),
        ] {
            let p = coffre.join(f);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(&p, t).unwrap();
        }
        // un dossier sans .obsidian n'est pas un coffre
        assert!(inspect(&base).is_err());
        let v = inspect(&coffre).unwrap();
        assert_eq!((v.notes, v.files, v.exists), (2, 6, true));
        let dest_parent = base.join("Projets Notes");
        let mut seen = Vec::new();
        let c = copy_vault(&coffre, Some(&dest_parent), &mut |p| seen.push(p.done)).unwrap();
        assert_eq!(c.files, 6);
        assert_eq!(c.failed_count, 0);
        assert_eq!(seen.last(), Some(&6));
        let dest = PathBuf::from(&c.path);
        assert_eq!(dest, dest_parent.join("Mon coffre"));
        for f in [".obsidian/plugins/dataview/main.js", "Accueil.md", "Dossier/Note.md", "Dossier/image.png", ".trash/vieux.md"] {
            assert_eq!(fs::read(coffre.join(f)).unwrap(), fs::read(dest.join(f)).unwrap(), "{f}");
        }
        // deuxième copie : nouveau dossier, l'original intact
        let c2 = copy_vault(&coffre, Some(&dest_parent), &mut |_| {}).unwrap();
        assert_eq!(PathBuf::from(&c2.path), dest_parent.join("Mon coffre (2)"));
        assert_eq!(fs::read_to_string(coffre.join("Accueil.md")).unwrap(), "---\ntags: [a]\n---\n# Accueil\n");
        // copie dans le coffre lui-même : refusée
        assert!(copy_vault(&coffre, Some(&coffre.join("Projets Notes")), &mut |_| {}).is_err());
        assert!(!coffre.join("Projets Notes").exists());
        // annulation : la copie partielle est retirée
        let mut n = 0;
        let r = copy_vault(&coffre, Some(&dest_parent), &mut |_| {
            n += 1;
            CANCEL.store(true, Ordering::SeqCst);
        });
        if r.is_err() {
            assert!(!dest_parent.join("Mon coffre (3)").exists());
        }
        fs::remove_dir_all(&base).unwrap();
    }
}
