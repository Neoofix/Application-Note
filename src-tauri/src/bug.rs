//! « Signaler un bug » (Paramètres) : le rapport (questionnaire, captures d'écran, infos
//! techniques, fin de `plantages.log`) part vers un salon Discord par un WEBHOOK.
//!
//! L'adresse du webhook n'est jamais dans le dépôt (public) : elle est lue à la compilation
//! (`NOTES_BUG_WEBHOOK`, secret GitHub passé par `release.yml`). Sans elle (compilation locale,
//! secret absent), l'interface propose de copier le rapport ou de l'enregistrer en .zip.
//! Un envoi par minute au plus ; les chemins du dossier personnel sont masqués dans le journal.

use std::io::Write;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;

/// Webhook Discord fixé à la compilation (`NOTES_BUG_WEBHOOK`), s'il est valide.
pub fn webhook() -> Option<&'static str> {
    option_env!("NOTES_BUG_WEBHOOK").map(str::trim).filter(|u| valid_webhook(u))
}

/// Seules les adresses de webhook Discord sont acceptées.
pub fn valid_webhook(url: &str) -> bool {
    let Some(rest) = ["https://discord.com/api/webhooks/", "https://discordapp.com/api/webhooks/"].iter().find_map(|p| url.strip_prefix(p)) else {
        return false;
    };
    let mut parts = rest.split('/');
    let (Some(id), Some(token), None) = (parts.next(), parts.next(), parts.next()) else { return false };
    !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()) && token.len() >= 20 && token.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[derive(Deserialize, Debug, Default, Clone)]
pub struct Image {
    /// Image en `data:image/…;base64,…` (préparée par l'interface).
    pub data: String,
}

#[derive(Deserialize, Debug, Default, Clone)]
#[serde(default)]
pub struct Report {
    /// "bug", "idee" ou "autre"
    pub kind: String,
    pub title: String,
    pub what: String,
    pub steps: String,
    pub expected: String,
    pub severity: String,
    pub contact: String,
    /// Infos techniques (version, écran, extensions…), si la case est cochée.
    pub tech: Option<String>,
    /// Joindre la fin de `plantages.log`.
    pub log: bool,
    pub images: Vec<Image>,
}

#[derive(Serialize)]
pub struct Status {
    /// Un webhook est intégré : « Envoyer » marche.
    pub webhook: bool,
    /// Fin de `plantages.log`, chemins personnels masqués (vide s'il n'y a rien).
    pub log: String,
}

/// Taille maximale des pièces jointes (Discord refuse au-delà de quelques Mo par message).
pub const MAX_BYTES: usize = 8 * 1024 * 1024;

/// Masque le dossier personnel et le nom d'utilisateur (C:\Users\Camille\… → C:\Users\<moi>\…).
pub fn mask_personal(text: &str, home: Option<&str>, user: Option<&str>) -> String {
    let mut out = text.to_string();
    if let Some(h) = home.map(|h| h.trim_end_matches(['\\', '/'])).filter(|h| h.len() > 3) {
        for variant in [h.to_string(), h.replace('\\', "/"), h.replace('/', "\\")] {
            out = replace_ci(&out, &variant, "~");
        }
    }
    if let Some(u) = user.map(str::trim).filter(|u| u.chars().count() >= 3) {
        out = replace_ci(&out, u, "<moi>");
    }
    out
}

fn replace_ci(text: &str, pat: &str, with: &str) -> String {
    if pat.is_empty() {
        return text.to_string();
    }
    let (lt, lp) = (text.to_lowercase(), pat.to_lowercase());
    // la mise en minuscules peut changer la longueur (rare) : on ne remplace alors rien
    if lt.len() != text.len() || lp.len() != pat.len() {
        return text.replace(pat, with);
    }
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for (i, _) in lt.match_indices(&lp) {
        if i < last {
            continue;
        }
        out.push_str(&text[last..i]);
        out.push_str(with);
        last = i + pat.len();
    }
    out.push_str(&text[last..]);
    out
}

/// Fin du journal des plantages (60 dernières lignes au plus), chemins personnels masqués.
pub fn log_tail(path: &std::path::Path) -> String {
    let Ok(bytes) = std::fs::read(path) else { return String::new() };
    let text = String::from_utf8_lossy(&bytes);
    let lines: Vec<&str> = text.lines().collect();
    let tail = lines[lines.len().saturating_sub(60)..].join("\n");
    let tail: String = tail.chars().rev().take(6000).collect::<Vec<_>>().into_iter().rev().collect();
    let home = dirs::home_dir().map(|h| h.to_string_lossy().into_owned());
    let user = std::env::var("USERNAME").or_else(|_| std::env::var("USER")).ok();
    mask_personal(tail.trim(), home.as_deref(), user.as_deref())
}

/// Décode `data:image/…;base64,…` → (extension, octets).
pub fn decode_image(data: &str) -> Result<(&'static str, Vec<u8>), String> {
    let (head, b64) = data.split_once(',').ok_or("Image illisible.")?;
    let ext = match head {
        h if h.starts_with("data:image/jpeg;base64") => "jpg",
        h if h.starts_with("data:image/png;base64") => "png",
        h if h.starts_with("data:image/gif;base64") => "gif",
        h if h.starts_with("data:image/webp;base64") => "webp",
        _ => return Err("Seules les images (JPEG, PNG, GIF, WebP) peuvent être jointes.".into()),
    };
    Ok((ext, base64_decode(b64).ok_or("Image abîmée : retire-la et ajoute-la de nouveau.")?))
}

/// Le formulaire est affiché : les fichiers glissés dans la fenêtre sont des captures.
#[derive(Default)]
pub struct DropMode(std::sync::atomic::AtomicBool);

impl DropMode {
    pub fn on(&self) -> bool {
        self.0.load(std::sync::atomic::Ordering::Relaxed)
    }
    pub fn set(&self, on: bool) {
        self.0.store(on, std::sync::atomic::Ordering::Relaxed)
    }
}

/// Image glissée dans la fenêtre → `data:image/…;base64,…` (l'interface la réduit ensuite).
pub fn read_image(path: &std::path::Path) -> Result<String, String> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        _ => return Err("Seules les images (PNG, JPEG, GIF, WebP, BMP) peuvent être jointes.".into()),
    };
    let len = std::fs::metadata(path).map_err(|e| format!("Image introuvable : {e}"))?.len();
    if len > 40 * 1024 * 1024 {
        return Err("Cette image est trop lourde (40 Mo au plus).".into());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Image illisible : {e}"))?;
    Ok(format!("data:{mime};base64,{}", base64_encode(&bytes)))
}

fn base64_encode(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= c.len() {
                out.push(T[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn base64_decode(s: &str) -> Option<Vec<u8>> {
    let val = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return None,
        } as u32)
    };
    let clean: Vec<u8> = s.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=').collect();
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks(4) {
        if chunk.len() == 1 {
            return None;
        }
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            n |= val(c)? << (18 - 6 * i);
        }
        out.push((n >> 16) as u8);
        if chunk.len() > 2 {
            out.push((n >> 8) as u8);
        }
        if chunk.len() > 3 {
            out.push(n as u8);
        }
    }
    Some(out)
}

fn kind_label(kind: &str) -> (&'static str, u32) {
    match kind {
        "idee" => ("💡 Idée", 0xf5c542),
        "autre" => ("📝 Autre", 0x8a8f98),
        _ => ("🐞 Bug", 0xe5484d),
    }
}

/// Coupe un texte à `max` caractères (limites de Discord).
fn cut(s: &str, max: usize) -> String {
    let s = s.trim();
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut t: String = s.chars().take(max.saturating_sub(1)).collect();
    t.push('…');
    t
}

/// Texte complet du rapport (copier, .zip, pièce jointe quand c'est long).
pub fn report_text(r: &Report, version: &str) -> String {
    let (label, _) = kind_label(&r.kind);
    let mut t = format!("{label} — {}\n\n", r.title.trim());
    for (name, v) in [
        ("Que s'est-il passé ?", &r.what),
        ("Étapes pour reproduire", &r.steps),
        ("Ce qui était attendu", &r.expected),
        ("Gravité", &r.severity),
        ("Contact Discord", &r.contact),
    ] {
        if !v.trim().is_empty() {
            t.push_str(&format!("## {name}\n{}\n\n", v.trim()));
        }
    }
    t.push_str(&format!("## Infos techniques\nNotes {version} · {} {}\n", std::env::consts::OS, std::env::consts::ARCH));
    if let Some(tech) = r.tech.as_deref().filter(|x| !x.trim().is_empty()) {
        t.push_str(tech.trim());
        t.push('\n');
    }
    t
}

/// Message Discord (payload_json) : un embed propre, les captures en pièces jointes.
pub fn payload(r: &Report, version: &str, files: &[String]) -> serde_json::Value {
    let (label, color) = kind_label(&r.kind);
    let mut fields = Vec::new();
    for (name, v, inline) in [
        ("Étapes pour reproduire", &r.steps, false),
        ("Ce qui était attendu", &r.expected, false),
        ("Gravité", &r.severity, true),
        ("Contact Discord", &r.contact, true),
    ] {
        if !v.trim().is_empty() {
            fields.push(json!({ "name": name, "value": cut(v, 1000), "inline": inline }));
        }
    }
    let mut tech = format!("Notes {version} · {} {}", std::env::consts::OS, std::env::consts::ARCH);
    if let Some(x) = r.tech.as_deref().filter(|x| !x.trim().is_empty()) {
        tech.push('\n');
        tech.push_str(x.trim());
    }
    fields.push(json!({ "name": "Infos techniques", "value": cut(&tech, 1000), "inline": false }));
    let mut embed = json!({
        "title": cut(&format!("{label} : {}", r.title.trim()), 250),
        "description": cut(if r.what.trim().is_empty() { "(pas de description)" } else { &r.what }, 3500),
        "color": color,
        "fields": fields,
        "footer": { "text": format!("Notes {version} · Signaler un bug") },
    });
    if let Some(first) = files.iter().find(|f| !f.ends_with(".txt")) {
        embed["image"] = json!({ "url": format!("attachment://{first}") });
    }
    json!({
        "username": "Notes · rapports",
        "allowed_mentions": { "parse": [] },
        "embeds": [embed],
        "attachments": files.iter().enumerate().map(|(i, f)| json!({ "id": i, "filename": f })).collect::<Vec<_>>(),
    })
}

/// Corps multipart/form-data : `payload_json` puis `files[i]`.
pub fn multipart(boundary: &str, payload: &serde_json::Value, files: &[(String, &'static str, Vec<u8>)]) -> Vec<u8> {
    let mut b = Vec::new();
    let _ = write!(b, "--{boundary}\r\nContent-Disposition: form-data; name=\"payload_json\"\r\nContent-Type: application/json\r\n\r\n{payload}\r\n");
    for (i, (name, mime, bytes)) in files.iter().enumerate() {
        let safe: String = name.chars().filter(|c| c.is_ascii_alphanumeric() || "._-".contains(*c)).collect();
        let _ = write!(b, "--{boundary}\r\nContent-Disposition: form-data; name=\"files[{i}]\"; filename=\"{safe}\"\r\nContent-Type: {mime}\r\n\r\n");
        b.extend_from_slice(bytes);
        b.extend_from_slice(b"\r\n");
    }
    let _ = write!(b, "--{boundary}--\r\n");
    b
}

/// Pièces jointes du rapport : captures, journal, texte complet si trop long pour l'embed.
pub fn attachments(r: &Report, version: &str, log: &str) -> Result<Vec<(String, &'static str, Vec<u8>)>, String> {
    let mut files = Vec::new();
    let mut total = 0;
    for (i, img) in r.images.iter().take(4).enumerate() {
        let (ext, bytes) = decode_image(&img.data)?;
        total += bytes.len();
        let mime = match ext {
            "jpg" => "image/jpeg",
            "png" => "image/png",
            "gif" => "image/gif",
            _ => "image/webp",
        };
        files.push((format!("capture{}.{ext}", i + 1), mime, bytes));
    }
    if r.log && !log.trim().is_empty() {
        total += log.len();
        files.push(("plantages.txt".into(), "text/plain; charset=utf-8", log.as_bytes().to_vec()));
    }
    let long = [&r.what, &r.steps, &r.expected].iter().any(|t| t.chars().count() > 1000) || r.what.chars().count() > 3500;
    if long {
        let t = report_text(r, version);
        total += t.len();
        files.push(("rapport.txt".into(), "text/plain; charset=utf-8", t.into_bytes()));
    }
    if total > MAX_BYTES {
        return Err("Les captures sont trop lourdes (8 Mo au plus) : retire une image.".into());
    }
    Ok(files)
}

fn check_fields(r: &Report) -> Result<(), String> {
    if r.title.trim().is_empty() {
        return Err("Donne un titre à ton rapport.".into());
    }
    if r.what.trim().is_empty() {
        return Err("Explique ce qui s'est passé (ou ton idée).".into());
    }
    if r.images.len() > 4 {
        return Err("4 captures au plus.".into());
    }
    Ok(())
}

static LAST_SENT: Mutex<Option<Instant>> = Mutex::new(None);

/// Envoie le rapport au salon Discord.
pub fn send(r: &Report, version: &str, log: &str) -> Result<(), String> {
    let url = webhook().ok_or("L'envoi n'est pas disponible dans cette version de Notes : copie le rapport ou enregistre-le, puis envoie-le sur Discord.")?;
    check_fields(r)?;
    {
        let last = LAST_SENT.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(t) = *last {
            let left = Duration::from_secs(60).saturating_sub(t.elapsed());
            if !left.is_zero() {
                return Err(format!("Un rapport vient d'être envoyé : attends encore {} s.", left.as_secs().max(1)));
            }
        }
    }
    let files = attachments(r, version, log)?;
    let names: Vec<String> = files.iter().map(|f| f.0.clone()).collect();
    let boundary = format!("----NotesRapport{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    let body = multipart(&boundary, &payload(r, version, &names), &files);
    let res = crate::update::agent(Some(60))
        .post(url)
        .header("User-Agent", "Notes-app")
        .header("Content-Type", &format!("multipart/form-data; boundary={boundary}"))
        .send(&body[..]);
    match res {
        Ok(_) => {
            *LAST_SENT.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
            Ok(())
        }
        Err(ureq::Error::StatusCode(429)) => Err("Trop de rapports envoyés en peu de temps : réessaie dans quelques minutes.".into()),
        Err(ureq::Error::StatusCode(413)) => Err("Le rapport est trop lourd : retire une capture.".into()),
        Err(ureq::Error::StatusCode(401 | 403 | 404)) => {
            Err("Le salon des rapports n'est plus disponible : copie le rapport et envoie-le sur le Discord Neoofix.".into())
        }
        Err(ureq::Error::StatusCode(c)) => Err(format!("Discord a refusé le rapport (erreur {c}).")),
        Err(ureq::Error::Timeout(_)) => Err("Discord met trop de temps à répondre : vérifie ta connexion et réessaie.".into()),
        Err(ureq::Error::HostNotFound | ureq::Error::ConnectionFailed) => Err("Pas de connexion à Internet (ou Discord est inaccessible).".into()),
        Err(e) => Err(format!("Envoi impossible : {e}.")),
    }
}

/// Rapport enregistré en .zip (texte + captures + journal).
pub fn save_zip(path: &std::path::Path, r: &Report, version: &str, log: &str) -> Result<(), String> {
    use zip::write::SimpleFileOptions;
    let file = std::fs::File::create(path).map_err(|e| format!("Impossible de créer le fichier : {e}"))?;
    let mut z = zip::ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut add = |name: &str, bytes: &[u8]| -> Result<(), String> {
        z.start_file(name, opts).map_err(|e| e.to_string())?;
        z.write_all(bytes).map_err(|e| e.to_string())
    };
    add("rapport.txt", report_text(r, version).as_bytes())?;
    for (i, img) in r.images.iter().take(4).enumerate() {
        let (ext, bytes) = decode_image(&img.data)?;
        add(&format!("capture{}.{ext}", i + 1), &bytes)?;
    }
    if r.log && !log.trim().is_empty() {
        add("plantages.txt", log.as_bytes())?;
    }
    z.finish().map_err(|e| format!("Impossible d'écrire le .zip : {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresse_du_webhook() {
        let tok = "abcDEF123_-abcDEF123_-abcDEF123";
        assert!(valid_webhook(&format!("https://discord.com/api/webhooks/123456/{tok}")));
        assert!(valid_webhook(&format!("https://discordapp.com/api/webhooks/123456/{tok}")));
        assert!(!valid_webhook(&format!("http://discord.com/api/webhooks/123456/{tok}")));
        assert!(!valid_webhook(&format!("https://evil.com/api/webhooks/123456/{tok}")));
        assert!(!valid_webhook(&format!("https://discord.com.evil.com/api/webhooks/123456/{tok}")));
        assert!(!valid_webhook(&format!("https://discord.com/api/webhooks/12a/{tok}")));
        assert!(!valid_webhook("https://discord.com/api/webhooks/123456/court"));
        assert!(!valid_webhook(&format!("https://discord.com/api/webhooks/123456/{tok}/github")));
        assert!(!valid_webhook(""));
    }

    #[test]
    fn base64_et_images() {
        assert_eq!(base64_decode("Qm9uam91ciAh").unwrap(), b"Bonjour !");
        assert_eq!(base64_decode("YQ==").unwrap(), b"a");
        assert_eq!(base64_decode("YWI=").unwrap(), b"ab");
        assert!(base64_decode("Y").is_none());
        assert!(base64_decode("@@@@").is_none());
        for s in ["", "a", "ab", "abc", "abcd", "Bonjour ! é"] {
            assert_eq!(base64_decode(&base64_encode(s.as_bytes())).unwrap(), s.as_bytes());
        }
        assert_eq!(base64_encode(b"ab"), "YWI=");
        let (ext, b) = decode_image("data:image/png;base64,iVBORw0KGgo=").unwrap();
        assert_eq!((ext, &b[..4]), ("png", &[0x89, b'P', b'N', b'G'][..]));
        assert!(decode_image("data:text/html;base64,PGI+").is_err());
        assert!(decode_image("pas une image").is_err());
    }

    #[test]
    fn chemins_personnels_masques() {
        let log = r"panic à C:\Users\Camille\AppData\Roaming\com.neoofix.notes\data.json (utilisateur camille) ; C:/Users/Camille/Bureau";
        let m = mask_personal(log, Some(r"C:\Users\Camille"), Some("Camille"));
        assert!(!m.to_lowercase().contains("camille"), "{m}");
        assert!(m.contains(r"~\AppData") && m.contains("~/Bureau") && m.contains("<moi>"));
        assert_eq!(mask_personal("rien", None, Some("ab")), "rien");
    }

    fn sample() -> Report {
        Report {
            kind: "bug".into(),
            title: "La note disparaît".into(),
            what: "J'écris, puis plus rien.".into(),
            steps: "1. Ouvrir\n2. Écrire".into(),
            severity: "Bloquant".into(),
            tech: Some("Écran : 1920×1080".into()),
            log: true,
            images: vec![Image { data: "data:image/png;base64,iVBORw0KGgo=".into() }],
            ..Default::default()
        }
    }

    #[test]
    fn message_discord_et_multipart() {
        let r = sample();
        let files = attachments(&r, "1.6.0", "erreur ligne 3").unwrap();
        let names: Vec<String> = files.iter().map(|f| f.0.clone()).collect();
        assert_eq!(names, vec!["capture1.png", "plantages.txt"]);
        let p = payload(&r, "1.6.0", &names);
        let e = &p["embeds"][0];
        assert_eq!(e["title"], "🐞 Bug : La note disparaît");
        assert_eq!(e["image"]["url"], "attachment://capture1.png");
        assert_eq!(p["attachments"][1]["filename"], "plantages.txt");
        assert_eq!(p["allowed_mentions"]["parse"].as_array().unwrap().len(), 0);
        assert!(e["fields"].as_array().unwrap().iter().any(|f| f["name"] == "Gravité" && f["value"] == "Bloquant"));

        let body = multipart("XYZ", &p, &files);
        let text = String::from_utf8_lossy(&body);
        assert!(text.starts_with("--XYZ\r\nContent-Disposition: form-data; name=\"payload_json\"\r\nContent-Type: application/json\r\n\r\n{"));
        assert!(text.contains("name=\"files[0]\"; filename=\"capture1.png\"\r\nContent-Type: image/png\r\n\r\n"));
        assert!(text.contains("name=\"files[1]\"; filename=\"plantages.txt\""));
        assert!(text.ends_with("\r\n--XYZ--\r\n"));
        assert!(body.windows(4).any(|w| w == [0x89, b'P', b'N', b'G']));
    }

    #[test]
    fn limites_du_rapport() {
        let mut r = sample();
        r.title = " ".into();
        assert!(check_fields(&r).is_err());
        let mut r = sample();
        r.what = "x".repeat(5000);
        let p = payload(&r, "1", &[]);
        assert!(p["embeds"][0]["description"].as_str().unwrap().chars().count() <= 3500);
        let names: Vec<String> = attachments(&r, "1", "").unwrap().into_iter().map(|f| f.0).collect();
        assert!(names.contains(&"rapport.txt".to_string()));
        // trop lourd
        let big = format!("data:image/jpeg;base64,{}", "A".repeat(12 * 1024 * 1024));
        r.images = vec![Image { data: big }];
        assert!(attachments(&r, "1", "").unwrap_err().contains("8 Mo"));
        // sans webhook à la compilation des tests : l'envoi est refusé proprement
        if webhook().is_none() {
            assert!(send(&sample(), "1", "").unwrap_err().contains("copie le rapport"));
        }
    }

    #[test]
    fn rapport_en_zip() {
        let dir = std::env::temp_dir().join(format!("notes-bug-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("rapport.zip");
        save_zip(&p, &sample(), "1.6.0", "journal").unwrap();
        let mut z = zip::ZipArchive::new(std::fs::File::open(&p).unwrap()).unwrap();
        let names: Vec<String> = (0..z.len()).map(|i| z.by_index(i).unwrap().name().unwrap().to_string()).collect();
        assert_eq!(names, vec!["rapport.txt", "capture1.png", "plantages.txt"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
