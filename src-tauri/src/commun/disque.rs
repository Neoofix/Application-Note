//! Le dossier d'un projet partagé : ce qui part, ce qui reste ici, et comment un changement venu
//! d'ailleurs est appliqué. Aucun chemin reçu n'est cru sur parole (`place`) ; rien n'est supprimé pour
//! de bon : un fichier enlevé va dans la Corbeille, un fichier remplacé reste dans l'historique de sa note.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use super::Home;
use crate::{project, store};

/// Un fichier, et tout le projet, au plus.
pub const MAX_FILE: u64 = 64 << 20;
pub const MAX_PROJECT: u64 = 500 << 20;
pub const MAX_FILES: usize = 5000;
/// Empreinte d'un dossier.
pub const DIR: &str = "d";
/// Programmes et raccourcis : jamais envoyés ni acceptés.
const PROGRAMS: &[&str] = &[
    "exe", "msi", "msix", "appx", "com", "scr", "pif", "cpl", "msc", "lnk", "url", "dll", "sys", "gadget", "application", "appref-ms", "app", "dmg",
    "pkg", "command", "appimage", "deb", "rpm", "desktop", "hta", "reg", "tmp", "part",
];
const MEDIA: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "mp3", "wav", "ogg", "m4a", "json"];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Item {
    pub hash: String,
    pub size: u64,
    stamp: i64,
}
pub type Tree = BTreeMap<String, Item>;

pub fn digest(bytes: &[u8]) -> String {
    blake3::hash(bytes).to_hex()[..32].to_string()
}
fn ext_of(rel: &str) -> String {
    rel.rsplit('/').next().and_then(|n| n.rsplit_once('.')).map(|(_, e)| e.to_lowercase()).unwrap_or_default()
}

/// Ce chemin peut-il voyager ? Nom valable partout (Windows compris), ni caché, ni programme, ni note verrouillée.
pub fn wanted(rel: &str, dir: bool) -> bool {
    if rel == project::PROJECT_FILE && !dir {
        return true;
    }
    let parts: Vec<&str> = rel.split('/').collect();
    let last = parts.len() - 1;
    rel.chars().count() <= 400
        && parts.len() <= 24
        && parts.iter().enumerate().all(|(i, c)| {
            project::check_name(c).is_ok_and(|n| n == *c)
                && (!c.starts_with('.') || (i == last && !dir && *c == ".gitignore"))
                && !project::is_ignored_dir(c)
                && !["desktop.ini", "thumbs.db"].contains(&c.to_lowercase().as_str())
        })
        && (dir || (!PROGRAMS.contains(&ext_of(rel).as_str()) && !store::is_sealed_path(Path::new(rel))))
}

/// Chemin sur ce disque, s'il reste bien dans le projet (aucun raccourci de dossier traversé).
pub fn place(root: &Path, rel: &str, dir: bool) -> Option<PathBuf> {
    if !wanted(rel, dir) {
        return None;
    }
    let mut p = root.to_path_buf();
    let parts: Vec<&str> = rel.split('/').collect();
    for (i, c) in parts.iter().enumerate() {
        p.push(c);
        match fs::symlink_metadata(&p) {
            Ok(m) if m.file_type().is_symlink() || (i + 1 < parts.len() && !m.is_dir()) => return None,
            _ => {}
        }
    }
    Some(p)
}

fn stamp(m: &fs::Metadata) -> i64 {
    m.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos() as i64)
}
/// Empreinte de ce qui est sur le disque maintenant (None : rien).
pub fn now(path: &Path) -> Option<Item> {
    let m = fs::symlink_metadata(path).ok()?;
    if m.is_dir() {
        return Some(Item { hash: DIR.into(), size: 0, stamp: 0 });
    }
    let b = fs::read(path).ok()?;
    Some(Item { hash: digest(&b), size: b.len() as u64, stamp: stamp(&m) })
}

/* ------------------------------ lire le dossier ------------------------------ */

/// Pourquoi le dossier ne peut pas être suivi maintenant.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stop {
    /// Dossier absent ou illisible (clé retirée, NAS éteint…) : ce n'est pas une suppression.
    Away,
    TooMany,
    TooBig,
}
impl Stop {
    pub fn text(self) -> &'static str {
        match self {
            Stop::Away => "Le dossier de ce projet est introuvable.",
            Stop::TooMany => "Ce projet a trop de fichiers pour être partagé (5 000 au plus).",
            Stop::TooBig => "Ce projet est trop lourd pour être partagé (500 Mo au plus).",
        }
    }
}

#[derive(Default)]
pub struct Scanner {
    /// Images et sons qu'aucune note en clair ne montre, quand le projet contient une note verrouillée.
    hidden: HashSet<String>,
    seen: String,
}

impl Scanner {
    /// Les fichiers du projet. `old` : lecture d'avant (un fichier inchangé n'est pas relu) ; un fichier
    /// en train d'être écrit, ou qu'un autre programme tient, garde son état d'avant.
    pub fn read(&mut self, root: &Path, old: &Tree) -> Result<Tree, Stop> {
        let mut out = Tree::new();
        let mut total = 0;
        let (mut sealed, mut young) = (false, false);
        let fresh = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_nanos() as i64);
        let mut todo = vec![(root.to_path_buf(), String::new())];
        let mut names = HashSet::new();
        let mut take = |rel: String, path: &Path, m: &fs::Metadata, out: &mut Tree| {
            let (size, at) = (m.len(), stamp(m));
            let before = old.get(&rel);
            let item = match before {
                Some(i) if i.size == size && i.stamp == at => Some(i.clone()),
                _ if size > MAX_FILE => None,
                _ if !old.is_empty() && (0..700_000_000).contains(&(fresh - at)) => {
                    young |= before.is_none();
                    before.cloned()
                }
                _ => fs::read(path).ok().map(|b| Item { hash: digest(&b), size: b.len() as u64, stamp: at }).or(before.cloned()),
            };
            if let Some(i) = item {
                total += i.size;
                out.insert(rel, i);
            }
            if total > MAX_PROJECT { Err(Stop::TooBig) } else { Ok(()) }
        };
        while let Some((dir, base)) = todo.pop() {
            let built = project::has_build_marker(&dir);
            for e in fs::read_dir(&dir).map_err(|_| Stop::Away)? {
                let e = e.map_err(|_| Stop::Away)?;
                let Ok(name) = e.file_name().into_string() else { continue };
                let rel = if base.is_empty() { name.clone() } else { format!("{base}/{name}") };
                let Ok(ft) = e.file_type() else { continue };
                if ft.is_symlink() {
                    continue;
                }
                sealed |= ft.is_file() && store::is_sealed_path(Path::new(&name));
                if !wanted(&rel, ft.is_dir()) || (ft.is_dir() && built && project::BUILD_DIRS.iter().any(|b| b.eq_ignore_ascii_case(&name))) {
                    continue;
                }
                // « a.md » et « A.md » : un seul des deux existerait sous Windows
                if !names.insert(rel.to_lowercase()) {
                    continue;
                }
                if ft.is_dir() {
                    out.insert(rel.clone(), Item { hash: DIR.into(), size: 0, stamp: 0 });
                    todo.push((e.path(), rel));
                } else if let Ok(m) = e.metadata() {
                    take(rel, &e.path(), &m, &mut out)?;
                }
                if out.len() > MAX_FILES {
                    return Err(Stop::TooMany);
                }
            }
        }
        let cmd = root.join(project::PROJECT_FILE);
        if let Ok(m) = fs::symlink_metadata(&cmd) {
            if m.is_file() && place(root, project::PROJECT_FILE, false).is_some() {
                take(project::PROJECT_FILE.into(), &cmd, &m, &mut out)?;
            }
        }
        if young {
            // peut-être un fichier renommé : rien n'est donné pour disparu tant que tout n'est pas posé
            for (p, i) in old {
                out.entry(p.clone()).or_insert_with(|| i.clone());
            }
        }
        if sealed {
            self.hide(root, &out);
            out.retain(|p, _| !self.hidden.contains(p));
        }
        Ok(out)
    }

    /// Une note verrouillée ne dit pas quelles images elle contient : celles qu'aucune autre note ne cite restent ici.
    fn hide(&mut self, root: &Path, tree: &Tree) {
        let media = |p: &str| MEDIA.contains(&ext_of(p).as_str()) && (ext_of(p) != "json" || p.ends_with(".moments.json"));
        let notes: Vec<(&String, &Item)> = tree.iter().filter(|(p, i)| i.hash != DIR && ["md", "markdown", "txt"].contains(&ext_of(p).as_str())).collect();
        let list: Vec<&String> = tree.keys().filter(|p| media(p)).collect();
        let seen = digest(format!("{:?}{list:?}", notes.iter().map(|n| &n.1.hash).collect::<Vec<_>>()).as_bytes());
        if seen == self.seen {
            return;
        }
        let text: Vec<String> = notes.iter().filter_map(|(p, _)| project::read_small(&root.join(p))).map(|t| crate::images::percent_decode(&t).to_lowercase()).collect();
        self.hidden = list
            .into_iter()
            .filter(|p| {
                let name = p.rsplit('/').next().unwrap_or(p).to_lowercase();
                let name = name.strip_suffix(".moments.json").unwrap_or(&name);
                !text.iter().any(|t| t.contains(name))
            })
            .cloned()
            .collect();
        self.seen = seen;
    }
}

/// Fichiers renommés ou déplacés entre deux lectures : les notes connues de Notes (`notes` : chemin d'avant,
/// chemin d'après), puis ceux dont le contenu a disparu d'un côté pour apparaître de l'autre.
pub fn moves(old: &Tree, new: &Tree, notes: &[(String, String)]) -> Vec<(String, String)> {
    let gone = |p: &String| old.contains_key(p) && !new.contains_key(p);
    let fresh = |p: &String| new.contains_key(p) && !old.contains_key(p);
    let mut out: Vec<(String, String)> = notes.iter().filter(|(a, b)| gone(a) && fresh(b)).cloned().collect();
    let used: HashSet<String> = out.iter().flat_map(|(a, b)| [a.clone(), b.clone()]).collect();
    let mut by: HashMap<&str, (Vec<&String>, Vec<&String>)> = HashMap::new();
    for (p, i) in old.iter().filter(|(p, i)| i.hash != DIR && gone(p) && !used.contains(*p)) {
        by.entry(&i.hash).or_default().0.push(p);
    }
    for (p, i) in new.iter().filter(|(p, i)| i.hash != DIR && fresh(p) && !used.contains(*p)) {
        if let Some(x) = by.get_mut(i.hash.as_str()) {
            x.1.push(p);
        }
    }
    let name = |p: &str| p.rsplit('/').next().unwrap_or(p).to_string();
    for (a, mut b) in by.into_values() {
        let single = a.len() == 1 && b.len() == 1;
        for a in a {
            if let Some(i) = b.iter().position(|b| single || name(a) == name(b)) {
                out.push((a.clone(), b.remove(i).clone()));
            }
        }
    }
    out.sort();
    out
}

/* ------------------------------ changer le dossier ------------------------------ */

/// Écrit un fichier venu de l'autre. `shown` : la note affichée ici (c'est l'interface qui la relira, avec
/// ce qui est en train d'y être tapé).
pub fn write(home: &dyn Home, root: &Path, rel: &str, bytes: &[u8], shown: Option<u64>) -> Result<Item, String> {
    let path = place(root, rel, false).ok_or("Nom refusé.")?;
    let mut note = None;
    if path.exists() {
        if path.is_dir() {
            return Err("C'est un dossier.".into());
        }
        // ouverte d'abord : la version remplacée va dans l'historique de la note
        home.store(&mut |s| {
            if fs::metadata(&path).is_ok_and(|m| m.len() <= 5 << 20) {
                note = s.open_file(&path).ok().map(|n| n.id);
            }
        });
        if note.is_none() && !home.trash(&path) {
            return Err("La Corbeille ne répond pas.".into());
        }
    } else if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_file_name(format!(".{}.part", path.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()));
    fs::write(&tmp, bytes).and_then(|()| fs::rename(&tmp, &path)).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    home.store(&mut |s| {
        let id = note.or_else(|| s.data.notes.iter().find(|n| n.path.as_deref().is_some_and(|p| store::same_path(Path::new(p), &path))).map(|n| n.id));
        if let Some(id) = id.filter(|id| Some(*id) != shown) {
            let _ = s.refresh_from_disk(id);
        }
        if id.is_some() {
            let _ = s.save();
        }
    });
    let m = fs::metadata(&path).map_err(|e| e.to_string())?;
    Ok(Item { hash: digest(bytes), size: bytes.len() as u64, stamp: stamp(&m) })
}

/// Met des fichiers et des dossiers à la Corbeille ; un dossier entier y va d'un coup. Rend ce qui est parti.
pub fn remove(home: &dyn Home, root: &Path, rels: &[String]) -> Vec<String> {
    let all: BTreeSet<&str> = rels.iter().map(String::as_str).collect();
    let mut done = vec![];
    // parents d'abord (ordre alphabétique) : ce qui est dans un dossier déjà parti n'existe plus
    for rel in &all {
        let Some(path) = place(root, rel, true).or_else(|| place(root, rel, false)) else { continue };
        let ok = match fs::symlink_metadata(&path) {
            Err(_) => true,
            Ok(m) if m.is_dir() => whole(&path, rel, &all) && home.trash(&path),
            Ok(_) => home.trash(&path),
        };
        if ok {
            home.store(&mut |s| {
                s.forget_under(&path, false);
                let _ = s.save();
            });
            done.push(rel.to_string());
        }
    }
    done
}
/// Tout ce que contient ce dossier doit partir aussi.
fn whole(dir: &Path, rel: &str, all: &BTreeSet<&str>) -> bool {
    let Ok(rd) = fs::read_dir(dir) else { return false };
    rd.into_iter().all(|e| {
        let Ok(e) = e else { return false };
        let r = format!("{rel}/{}", e.file_name().to_string_lossy());
        let junk = [".ds_store", "desktop.ini", "thumbs.db"].contains(&e.file_name().to_string_lossy().to_lowercase().as_str());
        junk || (all.contains(r.as_str()) && (!e.file_type().is_ok_and(|t| t.is_dir()) || whole(&e.path(), &r, all)))
    })
}

/// Renomme ou déplace un fichier ; sa note suit. Faux si la place est prise ou s'il n'y a rien à déplacer.
pub fn rename(home: &dyn Home, root: &Path, a: &str, b: &str) -> bool {
    let (Some(from), Some(to)) = (place(root, a, false), place(root, b, false)) else { return false };
    if !from.is_file() || (to.exists() && !project::same_file(&from, &to)) {
        return false;
    }
    if let Some(d) = to.parent() {
        let _ = fs::create_dir_all(d);
    }
    if fs::rename(&from, &to).is_err() {
        return false;
    }
    home.store(&mut |s| {
        s.moved(&from, &to);
        let _ = s.save();
    });
    true
}

/// Nom libre pour la version d'ici quand le fichier a changé des deux côtés : « Cours (version de Tom).md ».
pub fn other_name(root: &Path, rel: &str, me: &str) -> String {
    let (dir, name) = rel.rsplit_once('/').map_or(("", rel), |(d, n)| (d, n));
    let (stem, ext) = name.rsplit_once('.').filter(|(s, _)| !s.is_empty()).map_or((name, String::new()), |(s, e)| (s, format!(".{e}")));
    let me: String = store::file_stem_for(me).chars().take(30).collect();
    let label = if me.trim().is_empty() || me == store::file_stem_for("") { "autre version".to_string() } else { format!("version de {}", me.trim()) };
    (1..)
        .map(|i| {
            let n = if i == 1 { format!("{stem} ({label}){ext}") } else { format!("{stem} ({label} {i}){ext}") };
            if dir.is_empty() { n } else { format!("{dir}/{n}") }
        })
        .find(|r| !root.join(r).exists())
        .unwrap_or_default()
}
