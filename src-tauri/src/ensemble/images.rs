//! Images d'une note écrite à deux. Dans la séance, une image porte un nom commun (`photo-1a2b3c4d.png`,
//! d'après son contenu) ; chaque ordinateur le range à sa place (dossier `images/` de sa note).
//! Aucun chemin reçu n'est utilisé : seulement des noms vérifiés.

use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

use super::Place;
use crate::images::{clean_stem, pending_dir, relative, resolve, sniff, target, MAX_IMAGE};
use crate::txt::{Block, Kind};

/// Images reçues pendant une séance (octets).
const MAX_TOTAL: usize = 500 << 20;
const MAX_COUNT: usize = 1000;

#[derive(Default)]
pub struct Images {
    /// Nom commun -> chemin écrit dans la note d'ici, et l'inverse.
    path: HashMap<String, String>,
    key: HashMap<String, String>,
    /// Images attendues : leur chemin a été choisi ici.
    asked: HashMap<String, Vec<u8>>,
    /// Images demandées par d'autres, pas encore là.
    waiting: HashMap<String, HashSet<u32>>,
    total: usize,
    /// Projet partagé : mêmes fichiers des deux côtés, les chemins passent tels quels (`commun.rs` envoie les images).
    mirror: bool,
}

fn web(p: &str) -> bool {
    let p = p.get(..8).unwrap_or(p).to_ascii_lowercase();
    p.starts_with("http://") || p.starts_with("https://")
}

fn hash(x: &[u8]) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    x.hash(&mut h);
    format!("{:08x}", h.finish() as u32)
}

/// Nom commun bien formé : lettres, chiffres et tirets, puis une extension d'image.
fn good(key: &str) -> bool {
    key.rsplit_once('.').is_some_and(|(stem, ext)| {
        ["png", "jpg", "gif", "webp", "svg"].contains(&ext) && stem.len() >= 8 && stem.chars().count() <= 80 && stem.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_') && stem.contains('-')
    })
}

/// (dossier des nouvelles images, dossier de référence des chemins, projet ouvert)
fn places(place: &dyn Place, note: u64) -> Option<(PathBuf, PathBuf, Option<PathBuf>)> {
    let mut out = None;
    place.store(&mut |s| {
        let root = s.data.settings.project.clone().map(PathBuf::from);
        let pending = pending_dir(s.app_dir(), note);
        out = s.data.notes.iter().find(|n| n.id == note).map(|n| {
            let (dir, base) = target(n.path.as_deref().map(Path::new), root.as_deref(), &pending);
            (dir, base, root.clone())
        });
    });
    out
}

impl Images {
    pub fn new(mirror: bool) -> Images {
        Images { mirror, ..Default::default() }
    }
    fn link(&mut self, key: &str, path: &str) {
        self.path.insert(key.into(), path.into());
        self.key.insert(path.into(), key.into());
    }

    /// Chemins d'ici -> noms communs.
    pub fn to_shared(&mut self, place: &dyn Place, note: u64, blocks: &mut [Block]) {
        if self.mirror {
            return;
        }
        for b in blocks.iter_mut().filter(|b| b.kind == Kind::Img) {
            let Some(p) = b.img.clone().filter(|p| !web(p)) else { continue };
            if !self.key.contains_key(&p) {
                let read = places(place, note).and_then(|(_, base, root)| {
                    let file = resolve(&p, &base, root.as_deref())?;
                    let small = std::fs::metadata(&file).is_ok_and(|m| m.len() <= MAX_IMAGE);
                    small.then(|| std::fs::read(&file).ok()).flatten()
                });
                let key = match read.as_ref().and_then(|x| sniff(x).map(|ext| (hash(x), ext))) {
                    Some((h, ext)) => {
                        let stem: String = clean_stem(&p).chars().take(48).collect();
                        let end = format!("-{h}");
                        if stem.ends_with(&end) { format!("{stem}.{ext}") } else { format!("{}{end}.{ext}", stem.trim_end_matches('-')) }
                    }
                    // introuvable ici : elle le sera aussi chez les autres
                    None => format!("introuvable-{}.png", hash(p.as_bytes())),
                };
                if self.path.contains_key(&key) {
                    // la même image à deux endroits : un seul nom
                    self.key.insert(p.clone(), key);
                } else {
                    self.link(&key, &p);
                }
            }
            b.img = self.key.get(&p).cloned();
        }
    }

    /// Noms communs -> chemins d'ici.
    pub fn to_local(&mut self, place: &dyn Place, note: u64, blocks: &mut [Block]) {
        if self.mirror {
            return;
        }
        for b in blocks.iter_mut().filter(|b| b.kind == Kind::Img) {
            let Some(k) = b.img.clone().filter(|p| !web(p)) else { continue };
            if !self.path.contains_key(&k) {
                let name = if good(&k) { k.clone() } else { format!("illisible-{}.png", hash(k.as_bytes())) };
                let p = places(place, note).map_or_else(|| format!("images/{name}"), |(dir, base, _)| relative(&base, &dir.join(&name)));
                self.link(&k, &p);
                if good(&k) && self.asked.len() < MAX_COUNT {
                    self.asked.insert(k.clone(), vec![]);
                }
            }
            b.img = self.path.get(&k).cloned();
        }
    }

    fn file(&self, place: &dyn Place, note: u64, key: &str) -> Option<PathBuf> {
        let p = self.path.get(key)?;
        let (_, base, root) = places(place, note)?;
        resolve(p, &base, root.as_deref())
    }
    pub fn bytes(&self, place: &dyn Place, note: u64, key: &str) -> Option<Vec<u8>> {
        let f = self.file(place, note, key)?;
        let small = std::fs::metadata(&f).is_ok_and(|m| m.len() <= MAX_IMAGE);
        small.then(|| std::fs::read(&f).ok()).flatten().filter(|b| sniff(b).is_some())
    }
    /// Images attendues qui ne sont pas encore ici (à demander).
    pub fn missing(&self, place: &dyn Place, note: u64) -> Vec<String> {
        self.asked.keys().filter(|k| self.file(place, note, k).is_none()).cloned().collect()
    }
    /// Images d'une modification reçue qu'on n'a pas encore : leur place est choisie, il reste à les demander.
    pub fn unknown<'a>(&mut self, place: &dyn Place, note: u64, keys: impl Iterator<Item = &'a String>) -> Vec<String> {
        let mut out = vec![];
        if self.mirror {
            return out;
        }
        for k in keys.filter(|k| good(k)) {
            if self.path.contains_key(k) {
                continue;
            }
            self.to_local(place, note, &mut [Block { kind: Kind::Img, img: Some(k.clone()), ..Default::default() }]);
            if self.asked.contains_key(k) && self.file(place, note, k).is_none() {
                out.push(k.clone());
            }
        }
        out
    }
    pub fn wait(&mut self, key: &str, who: u32) {
        if good(key) && self.path.contains_key(key) {
            self.waiting.entry(key.into()).or_default().insert(who);
        }
    }

    /// Morceau reçu. Image entière et valable : rangée ; rend son chemin et ceux qui l'attendaient.
    pub fn piece(&mut self, place: &dyn Place, note: u64, key: &str, at: usize, total: usize, bytes: Vec<u8>) -> Option<(String, Vec<u32>)> {
        let got = self.asked.get_mut(key)?;
        if at != got.len() || total as u64 > MAX_IMAGE || at + bytes.len() > total || self.total + bytes.len() > MAX_TOTAL {
            got.clear();
            return None;
        }
        self.total += bytes.len();
        got.extend(bytes);
        if got.len() < total {
            return None;
        }
        let data = self.asked.remove(key)?;
        let ext = key.rsplit_once('.')?.1;
        if sniff(&data) != Some(ext) {
            return None;
        }
        let path = self.path.get(key)?.clone();
        let (_, base, _) = places(place, note)?;
        let file = base.join(&path);
        std::fs::create_dir_all(file.parent()?).ok()?;
        if !file.exists() {
            std::fs::write(&file, &data).ok()?;
        }
        Some((path, self.waiting.remove(key).into_iter().flatten().collect()))
    }
}

#[cfg(test)]
mod tests {
    use super::good;
    #[test]
    fn noms_communs() {
        for k in ["photo-1a2b3c4d.png", "été-à-la-mer-00000000.jpg"] {
            assert!(good(k), "{k}");
        }
        for k in ["../photo-1a2b3c4d.png", r"\\piege\p-12345678.png", "a/b-12345678.png", "photo.png", "photo-1a2b3c4d.exe", "photo-1a2b3c4d.png.lnk", "C:x-12345678.png", ""] {
            assert!(!good(k), "{k}");
        }
    }
}
