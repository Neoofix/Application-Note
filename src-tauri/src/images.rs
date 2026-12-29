//! Images dans les notes (bloc `img`).
//!
//! Où vont les images collées ou déposées :
//! - note enregistrée dans un projet : dossier `images/` à la racine du projet
//!   (un seul dossier, comme les pièces jointes d'Obsidian) ;
//! - autre note enregistrée : dossier `images/` à côté du fichier de la note ;
//! - note pas encore enregistrée : `images/<id>/images/` dans le dossier de l'application,
//!   recopié à côté du fichier au premier « Enregistrer » (`adopt`).
//!
//! Le bloc garde un chemin relatif au dossier du fichier de la note (séparateur `/`),
//! lisible par les autres éditeurs Markdown. L'interface affiche l'image grâce à
//! `data_url` (aucun accès direct de la page aux fichiers de l'ordinateur).

use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::txt::{Block, Kind};

/// Taille maximale d'une image ajoutée ou affichée.
pub const MAX_IMAGE: u64 = 20 * 1024 * 1024;

/// Dossier des images d'une note pas encore enregistrée.
pub fn pending_dir(app_dir: &Path, id: u64) -> PathBuf {
    app_dir.join("images").join(id.to_string())
}

/// Type réel d'une image d'après ses premiers octets (png, jpg, gif, webp, svg).
pub fn sniff(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else {
        // SVG : du texte qui contient une balise <svg
        let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).to_ascii_lowercase();
        let t = head.trim_start_matches('\u{feff}').trim_start();
        (t.starts_with('<') && head.contains("<svg")).then_some("svg")
    }
}

pub fn mime(ext: &str) -> Option<&'static str> {
    Some(match ext.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        _ => return None,
    })
}

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}

/// Nom de fichier propre : lettres, chiffres, `-` et `_` (espaces -> `-`), 60 caractères au plus.
pub(crate) fn clean_stem(name: &str) -> String {
    let stem = Path::new(name).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let mut out = String::new();
    for c in stem.chars() {
        if c.is_alphanumeric() || c == '-' || c == '_' {
            out.push(c);
        } else if (c.is_whitespace() || c == '.') && !out.ends_with('-') {
            out.push('-');
        }
        if out.chars().count() >= 60 {
            break;
        }
    }
    let out = out.trim_matches('-').to_string();
    if out.is_empty() { "image".into() } else { out }
}

/// Dossier où ranger une nouvelle image, et dossier de référence des chemins relatifs.
pub fn target(note_path: Option<&Path>, root: Option<&Path>, pending: &Path) -> (PathBuf, PathBuf) {
    match note_path.and_then(|p| p.parent()) {
        Some(base) => {
            let in_root = root.filter(|r| r.is_dir() && note_path.is_some_and(|p| p.starts_with(r)));
            let dir = match in_root {
                Some(r) => r.join("images"),
                None => base.join("images"),
            };
            (dir, base.to_path_buf())
        }
        None => (pending.join("images"), pending.to_path_buf()),
    }
}

/// Chemin de `target` vu depuis le dossier `base`, avec des `/` (`../images/x.png`).
pub fn relative(base: &Path, target: &Path) -> String {
    let b: Vec<Component> = base.components().collect();
    let t: Vec<Component> = target.components().collect();
    let same = b.iter().zip(&t).take_while(|(x, y)| x == y).count();
    if same == 0 {
        // autre disque : chemin complet
        return target.to_string_lossy().replace('\\', "/");
    }
    let mut parts: Vec<String> = vec!["..".into(); b.len() - same];
    parts.extend(t[same..].iter().map(|c| c.as_os_str().to_string_lossy().into_owned()));
    parts.join("/")
}

/// Range l'image `bytes` dans `dir` (nom tiré de `name`) et renvoie son chemin vu depuis `base`.
/// Une image identique déjà présente sous ce nom est réutilisée.
pub fn add(dir: &Path, base: &Path, name: &str, bytes: &[u8]) -> Result<String, String> {
    if bytes.len() as u64 > MAX_IMAGE {
        return Err("Cette image est trop grande (20 Mo au plus).".into());
    }
    let kind = sniff(bytes).ok_or("Ce fichier n'est pas une image PNG, JPEG, GIF, WebP ou SVG.")?;
    let given = ext_of(Path::new(name));
    let ext = if kind == "jpg" && given == "jpeg" { "jpeg" } else { kind };
    let stem = clean_stem(name);
    fs::create_dir_all(dir).map_err(|e| format!("Impossible de créer le dossier des images : {e}"))?;
    let mut n = 1;
    let path = loop {
        let file = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") };
        let p = dir.join(file);
        match fs::read(&p) {
            Ok(old) if old == bytes => return Ok(relative(base, &p)),
            Ok(_) => n += 1,
            Err(_) if p.exists() => n += 1,
            Err(_) => break p,
        }
        if n > 999 {
            return Err("Impossible de trouver un nom libre pour l'image.".into());
        }
    };
    fs::write(&path, bytes).map_err(|e| format!("Impossible d'enregistrer l'image : {e}"))?;
    Ok(relative(base, &path))
}

/// Décode le texte d'un chemin écrit dans un lien Markdown (`mon%20chat.png`).
pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16);
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

/// Serveur d'un chemin réseau (`\\\\serveur\\partage`, `//serveur/partage`, `\\\\?\\UNC\\serveur`), en minuscules.
fn server(path: &str) -> Option<String> {
    let p = path.trim_start().replace('\\', "/").to_lowercase();
    let rest = p.strip_prefix("//")?.trim_start_matches('/');
    let rest = rest.strip_prefix("?/unc/").or_else(|| rest.strip_prefix("./unc/")).unwrap_or(rest);
    let name = rest.split('/').next().unwrap_or("");
    // `\\?\C:\…` : un disque de cet ordinateur
    if name == "?" && rest.get(2..).is_some_and(|r| r.as_bytes().get(1) == Some(&b':')) {
        return None;
    }
    Some(name.to_string())
}

/// Fichier d'image désigné par `src` : à côté de la note, puis (projet) à la racine,
/// dans `images/` ou `attachments/`, puis n'importe où dans le projet (`![[photo.png]]` d'Obsidian).
pub fn resolve(src: &str, base: &Path, root: Option<&Path>) -> Option<PathBuf> {
    resolve_in(src, base, root, "images", |e| mime(e).is_some())
}

/// Comme `resolve`, pour un autre genre de fichiers rangés dans `folder` (sons : audio.rs).
pub fn resolve_in(src: &str, base: &Path, root: Option<&Path>, folder: &str, wanted: fn(&str) -> bool) -> Option<PathBuf> {
    let lower = src.to_ascii_lowercase();
    if lower.starts_with("http:") || lower.starts_with("https:") || lower.starts_with("data:") {
        return None;
    }
    let raw = src.strip_prefix("file:///").unwrap_or(src);
    let mut variants = vec![raw.to_string()];
    let decoded = percent_decode(raw);
    if decoded != raw {
        variants.push(decoded);
    }
    // une note reçue d'ailleurs ne doit pas faire contacter un serveur à Windows, qui y enverrait
    // l'identifiant de la session : seul le serveur où se trouve déjà la note est accepté
    let home = server(&base.to_string_lossy());
    variants.retain(|v| server(v).is_none_or(|s| Some(s) == home));
    let ok = |p: &Path| p.is_file() && wanted(&ext_of(p));
    for v in &variants {
        let p = base.join(v);
        if ok(&p) {
            return Some(p);
        }
    }
    let root = root.filter(|r| r.is_dir() && base.starts_with(r))?;
    for v in &variants {
        let name = Path::new(v).file_name()?;
        for p in [root.join(v), root.join(folder).join(name), root.join("attachments").join(name)] {
            if ok(&p) {
                return Some(p);
            }
        }
    }
    let name = Path::new(variants.last()?).file_name()?.to_string_lossy().to_lowercase();
    let mut seen = 0;
    find_by_name(root, &name, 0, &mut seen)
}

fn find_by_name(dir: &Path, name: &str, depth: usize, seen: &mut usize) -> Option<PathBuf> {
    if depth > 10 || *seen > 20000 {
        return None;
    }
    let mut subdirs = Vec::new();
    for e in fs::read_dir(dir).ok()?.filter_map(Result::ok) {
        *seen += 1;
        let file = e.file_name().to_string_lossy().into_owned();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            if !file.starts_with('.') && !["node_modules", "target", "$RECYCLE.BIN"].contains(&file.as_str()) {
                subdirs.push(e.path());
            }
        } else if ft.is_file() && file.to_lowercase() == name {
            return Some(e.path());
        }
    }
    subdirs.into_iter().find_map(|d| find_by_name(&d, name, depth + 1, seen))
}

/// Image -> adresse `data:` pour l'afficher dans l'éditeur.
pub fn data_url(path: &Path) -> Result<String, String> {
    let mime = mime(&ext_of(path)).ok_or("Ce type d'image n'est pas pris en charge.")?;
    let len = fs::metadata(path).map_err(|e| e.to_string())?.len();
    if len > MAX_IMAGE {
        return Err("Image trop grande pour être affichée (20 Mo au plus).".into());
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    Ok(format!("data:{mime};base64,{}", crate::ext::base64(&bytes)))
}

/// Texte base64 (envoyé par l'interface) -> octets.
pub fn decode_base64(s: &str) -> Result<Vec<u8>, String> {
    let s = s.split_once(";base64,").map(|(_, d)| d).unwrap_or(s);
    let mut out = Vec::with_capacity(s.len() / 4 * 3);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b'\r' | b'\n' | b' ' => continue,
            _ => return Err("Données d'image illisibles.".into()),
        } as u32;
        acc = acc << 6 | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Ok(out)
}

/// Premier enregistrement d'une note : ses images en attente (dossier de l'application)
/// sont recopiées à côté du fichier, et les chemins des blocs mis à jour si un nom était pris.
pub fn adopt(pending: &Path, blocks: &mut [Block], note_dir: &Path) {
    if !pending.is_dir() {
        return;
    }
    for b in blocks.iter_mut().filter(|b| b.kind == Kind::Img) {
        let Some(img) = b.img.clone() else { continue };
        let rel = Path::new(&img);
        if rel.is_absolute() || rel.components().any(|c| !matches!(c, Component::Normal(_))) {
            continue;
        }
        let from = pending.join(rel);
        let Ok(bytes) = fs::read(&from) else { continue };
        let dir = note_dir.join(rel.parent().unwrap_or(Path::new("")));
        let name = rel.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        if let Ok(p) = add(&dir, note_dir, &name, &bytes) {
            b.img = Some(p);
        }
    }
    let _ = fs::remove_dir_all(pending);
}

/// Copie les images en attente d'une note dupliquée.
pub fn copy_pending(from: &Path, to: &Path) {
    let Ok(rd) = fs::read_dir(from.join("images")) else { return };
    let _ = fs::create_dir_all(to.join("images"));
    for e in rd.filter_map(Result::ok) {
        let _ = fs::copy(e.path(), to.join("images").join(e.file_name()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n0000";

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-images-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn pas_de_serveur_inconnu() {
        assert_eq!(server(r"\\piege\p\x.png").as_deref(), Some("piege"));
        assert_eq!(server(r"//PIEGE/p/x.png").as_deref(), Some("piege"));
        assert_eq!(server(r"\/piege\p").as_deref(), Some("piege"));
        assert_eq!(server(r"\\?\UNC\piege\p").as_deref(), Some("piege"));
        assert_eq!(server(r"\\.\UNC\piege\p").as_deref(), Some("piege"));
        assert_eq!(server(r"\\?\C:\Notes"), None);
        assert_eq!(server("images/x.png"), None);
        assert_eq!(server(r"C:\Notes\x.png"), None);
        // sous Linux, « //dossier/x.png » est un vrai chemin : refusé lui aussi, le même fichier par son chemin normal, non
        let d = tmp("serveur");
        fs::write(d.join("x.png"), PNG).unwrap();
        let abs = d.join("x.png").to_string_lossy().replace('\\', "/");
        assert!(resolve(&abs, &d, Some(&d)).is_some());
        for piege in ["//piege/p/absent.png", "%2F%2Fpiege/p/absent.png", r"\\piege\p\absent.png", "%5C%5Cpiege%5Cabsent.png"] {
            assert_eq!(resolve(piege, &d, Some(&d)), None, "{piege}");
        }
        if cfg!(unix) {
            assert_eq!(resolve(&format!("/{abs}"), &d, None), None);
        }
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn types_et_noms() {
        assert_eq!(sniff(PNG), Some("png"));
        assert_eq!(sniff(b"\xFF\xD8\xFF\xE0"), Some("jpg"));
        assert_eq!(sniff(b"RIFF0000WEBPVP8 "), Some("webp"));
        assert_eq!(sniff(b"<?xml version=\"1.0\"?><svg xmlns=\"\"/>"), Some("svg"));
        assert_eq!(sniff(b"MZ\x90\x00"), None);
        assert_eq!(clean_stem("Mon chat (2).PNG"), "Mon-chat-2");
        assert_eq!(clean_stem("../../x"), "x");
        assert_eq!(clean_stem(""), "image");
        assert_eq!(relative(Path::new("/a/b/c"), Path::new("/a/images/x.png")), "../../images/x.png");
        assert_eq!(relative(Path::new("/a"), Path::new("/a/images/x.png")), "images/x.png");
        assert_eq!(decode_base64("data:image/png;base64,aGVsbG8=").unwrap(), b"hello");
        assert_eq!(crate::ext::base64(&decode_base64("AAEC/w==").unwrap()), "AAEC/w==");
        assert_eq!(percent_decode("mon%20chat.png"), "mon chat.png");
    }

    #[test]
    fn ranger_retrouver_adopter() {
        let d = tmp("ranger");
        let proj = d.join("Projet");
        fs::create_dir_all(proj.join("Cours")).unwrap();
        let note = proj.join("Cours").join("n.md");
        // note d'un projet : images/ à la racine du projet
        let (dir, base) = target(Some(&note), Some(&proj), &d.join("attente"));
        assert_eq!(dir, proj.join("images"));
        let rel = add(&dir, &base, "Photo de vacances.png", PNG).unwrap();
        assert_eq!(rel, "../images/Photo-de-vacances.png");
        // la même image n'est pas copiée deux fois, une autre prend un nouveau nom
        assert_eq!(add(&dir, &base, "Photo de vacances.png", PNG).unwrap(), rel);
        assert_eq!(add(&dir, &base, "Photo de vacances.png", b"\x89PNG\r\n\x1a\n1111").unwrap(), "../images/Photo-de-vacances-2.png");
        assert!(add(&dir, &base, "virus.png", b"MZ").is_err());
        assert_eq!(resolve(&rel, &base, Some(&proj)), Some(base.join(&rel)));
        // ![[Photo-de-vacances.png]] d'Obsidian : cherché dans le projet
        assert_eq!(resolve("Photo-de-vacances.png", &base, Some(&proj)), Some(proj.join("images/Photo-de-vacances.png")));
        fs::create_dir_all(proj.join("Annexes/Pièces")).unwrap();
        fs::write(proj.join("Annexes/Pièces/schéma.png"), PNG).unwrap();
        assert_eq!(resolve("schéma.png", &base, Some(&proj)), Some(proj.join("Annexes/Pièces/schéma.png")));
        assert_eq!(resolve("absente.png", &base, Some(&proj)), None);
        assert_eq!(resolve("https://exemple.fr/x.png", &base, Some(&proj)), None);
        assert!(data_url(&proj.join("images/Photo-de-vacances.png")).unwrap().starts_with("data:image/png;base64,iVBOR"));

        // note pas encore enregistrée : dossier de l'application, puis à côté du fichier
        let pending = pending_dir(&d.join("appli"), 7);
        let (dir, base) = target(None, None, &pending);
        let rel = add(&dir, &base, "collé.png", PNG).unwrap();
        assert_eq!(rel, "images/collé.png");
        let dest = d.join("Bureau");
        fs::create_dir_all(dest.join("images")).unwrap();
        fs::write(dest.join("images/collé.png"), b"\x89PNG\r\n\x1a\nautre").unwrap();
        let mut blocks = vec![Block { kind: Kind::Img, img: Some(rel), ..Default::default() }];
        adopt(&pending, &mut blocks, &dest);
        assert_eq!(blocks[0].img.as_deref(), Some("images/collé-2.png"));
        assert_eq!(fs::read(dest.join("images/collé-2.png")).unwrap(), PNG);
        assert!(!pending.exists());
        let _ = fs::remove_dir_all(&d);
    }
}
