//! Mises à jour : lit la dernière release publiée sur GitHub,
//! télécharge l'installeur et le lance.

use std::fs;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};

/// Dépôt GitHub dont les releases (publiées, pas les brouillons) servent de mises à jour.
pub const REPO: &str = "Neoofix/Application-Note";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    pub available: bool,
    pub notes: String,
    pub date: Option<String>,
    pub page: String,
    pub url: Option<String>,
    pub size: u64,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    size: u64,
}

#[derive(Clone, Serialize)]
pub struct Progress {
    pub done: u64,
    pub total: u64,
}

/// `timeout` : durée maximale de toute la requête (None pour un téléchargement : on surveille
/// seulement la connexion et chaque lecture, une connexion lente n'est pas coupée).
fn agent(timeout: Option<u64>) -> ureq::Agent {
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    ureq::Agent::config_builder()
        // TLS de Windows (SChannel) et certificats du système
        .tls_config(TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build())
        .timeout_global(timeout.map(Duration::from_secs))
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_per_read(Some(Duration::from_secs(60)))
        .build()
        .into()
}

/// Message clair pour une erreur réseau.
fn net_error(e: &ureq::Error, quoi: &str) -> String {
    match e {
        ureq::Error::StatusCode(404) => format!("{quoi} : fichier introuvable sur GitHub (erreur 404)."),
        ureq::Error::StatusCode(403 | 429) => "GitHub limite le nombre de demandes : réessaie dans une heure.".into(),
        ureq::Error::StatusCode(c) if *c >= 500 => format!("GitHub ne répond pas correctement (erreur {c}) : réessaie plus tard."),
        ureq::Error::StatusCode(c) => format!("{quoi} : GitHub a répondu par l'erreur {c}."),
        ureq::Error::Timeout(_) => format!("{quoi} : GitHub met trop de temps à répondre. Vérifie ta connexion Internet."),
        ureq::Error::HostNotFound | ureq::Error::ConnectionFailed => {
            format!("{quoi} : pas de connexion à Internet (ou GitHub est inaccessible).")
        }
        ureq::Error::NativeTls(_) | ureq::Error::Tls(_) => {
            format!("{quoi} : la connexion sécurisée à GitHub a échoué (antivirus, proxy ou date du PC ?).")
        }
        ureq::Error::Io(io) => format!("{quoi} : connexion interrompue ({io})."),
        e => format!("{quoi} : {e}."),
    }
}

/// Taille annoncée par GitHub pour la dernière adresse trouvée par `check` (pour vérifier le téléchargement).
static EXPECTED: std::sync::Mutex<Option<(String, u64)>> = std::sync::Mutex::new(None);

/// "v1.2.3" -> (1, 2, 3)
pub fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let v = v.trim().trim_start_matches(['v', 'V']);
    let core = v.split(['-', '+']).next()?;
    let mut it = core.split('.');
    let mut num = || -> Option<u64> { it.next().map_or(Some(0), |x| x.trim().parse().ok()) };
    Some((num()?, num()?, num()?))
}

/// Installée « pour tout le PC » (MSI dans Program Files) ou pour le compte (installeur .exe) ?
pub fn per_machine() -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    let exe = exe.to_string_lossy().to_lowercase();
    ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"]
        .iter()
        .filter_map(|v| std::env::var(v).ok())
        .any(|dir| !dir.is_empty() && exe.starts_with(&dir.to_lowercase()))
}

pub fn check(current: &str) -> Result<UpdateInfo, String> {
    let url = format!("https://api.github.com/repos/{REPO}/releases/latest");
    let mut res = match agent(Some(20))
        .get(&url)
        .header("User-Agent", "Notes-app")
        .header("Accept", "application/vnd.github+json")
        .call()
    {
        Ok(r) => r,
        // dépôt privé, ou aucune release publiée (les brouillons ne comptent pas)
        Err(ureq::Error::StatusCode(404)) => {
            return Err("Aucune version publiée n'a été trouvée sur GitHub (le dépôt doit être public, avec une release publiée).".into())
        }
        Err(e) => return Err(net_error(&e, "Impossible de vérifier les mises à jour")),
    };
    let body = res.body_mut().read_to_string().map_err(|e| format!("Réponse de GitHub incomplète ({e}) : réessaie."))?;
    let rel: Release = serde_json::from_str(&body).map_err(|e| format!("Réponse de GitHub illisible : {e}"))?;

    // installation automatique sous Windows seulement : ailleurs (macOS, Linux), l'interface
    // propose « Télécharger sur GitHub » (page de la release)
    let wanted = if per_machine() { ".msi" } else { "-setup.exe" };
    let asset = rel
        .assets
        .iter()
        .filter(|_| cfg!(windows))
        .find(|a| a.name.to_lowercase().ends_with(wanted))
        .or_else(|| rel.assets.iter().filter(|_| cfg!(windows)).find(|a| a.name.to_lowercase().ends_with("-setup.exe")));

    let available = match (parse_version(&rel.tag_name), parse_version(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    };
    if let Some(a) = asset {
        *EXPECTED.lock().unwrap_or_else(|e| e.into_inner()) = Some((a.browser_download_url.clone(), a.size));
    }
    Ok(UpdateInfo {
        current: current.to_string(),
        latest: rel.tag_name.trim_start_matches(['v', 'V']).to_string(),
        available,
        notes: rel.body.unwrap_or_default(),
        date: rel.published_at,
        page: rel.html_url,
        url: asset.map(|a| a.browser_download_url.clone()),
        size: asset.map_or(0, |a| a.size),
    })
}

/// Télécharge l'installeur dans le dossier temporaire ; `progress` reçoit (fait, total).
pub fn download(url: &str, mut progress: impl FnMut(Progress)) -> Result<PathBuf, String> {
    let prefix = format!("https://github.com/{REPO}/releases/download/");
    if !url.starts_with(&prefix) {
        return Err("Adresse de mise à jour refusée.".into());
    }
    let name: String = url
        .rsplit('/')
        .next()
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || "._-".contains(*c))
        .collect();
    let lower = name.to_lowercase();
    if !(lower.ends_with(".exe") || lower.ends_with(".msi")) {
        return Err("Le fichier de mise à jour n'est pas un installeur.".into());
    }
    let expected = EXPECTED.lock().unwrap_or_else(|e| e.into_inner()).clone().filter(|(u, _)| u == url).map(|(_, n)| n);
    let dir = std::env::temp_dir().join("notes-mise-a-jour");
    fs::create_dir_all(&dir).map_err(|e| format!("Impossible de préparer le téléchargement : {e}"))?;
    let path = dir.join(&name);
    save_to(url, &path, 500, expected, |done, total| progress(Progress { done, total }))?;
    Ok(path)
}

/// Télécharge `url` dans `path` : d'abord dans `path.part`, renommé seulement si tout est arrivé
/// (un téléchargement interrompu ne laisse pas de fichier incomplet). `expected` : taille attendue.
fn save_to(url: &str, path: &std::path::Path, max_mo: u64, expected: Option<u64>, mut progress: impl FnMut(u64, u64)) -> Result<(), String> {
    let mut res = agent(None).get(url).header("User-Agent", "Notes-app").call().map_err(|e| net_error(&e, "Téléchargement impossible"))?;
    let total: u64 = res.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).or(expected).unwrap_or(0);
    let part = path.with_extension(format!("{}part", path.extension().map(|e| format!("{}.", e.to_string_lossy())).unwrap_or_default()));
    let result = (|| {
        let mut file = fs::File::create(&part).map_err(|e| format!("Impossible d'écrire le fichier téléchargé : {e}"))?;
        let mut reader = res.body_mut().with_config().limit(max_mo * 1024 * 1024).reader();
        let mut buf = vec![0u8; 64 * 1024];
        let (mut done, mut last) = (0u64, 0u64);
        loop {
            let n = reader.read(&mut buf).map_err(|e| format!("Téléchargement interrompu ({e}) : vérifie ta connexion, puis réessaie."))?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n]).map_err(|e| format!("Impossible d'écrire le fichier téléchargé (disque plein ?) : {e}"))?;
            done += n as u64;
            if done - last >= 256 * 1024 {
                last = done;
                progress(done, total);
            }
        }
        file.flush().map_err(|e| e.to_string())?;
        drop(file);
        check_size(done, total, expected)?;
        progress(done, total.max(done));
        let _ = fs::remove_file(path);
        fs::rename(&part, path).map_err(|e| format!("Impossible d'enregistrer le fichier téléchargé : {e}"))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&part);
    }
    result
}

/// Le téléchargement est-il complet ? (taille annoncée par le serveur et par GitHub)
fn check_size(done: u64, total: u64, expected: Option<u64>) -> Result<(), String> {
    if done == 0 || (total > 0 && done != total) || expected.is_some_and(|n| n > 0 && n != done) {
        return Err("Le téléchargement est incomplet : réessaie.".into());
    }
    Ok(())
}

/// Télécharge un fichier (https) dans le dossier temporaire ; `progress` reçoit (fait, total).
/// Sert aux outils des extensions (Maven…).
pub fn fetch_to_temp(url: &str, name: &str, progress: impl FnMut(u64, u64)) -> Result<PathBuf, String> {
    if !url.starts_with("https://") {
        return Err("Adresse refusée (https seulement).".into());
    }
    let path = std::env::temp_dir().join(name);
    save_to(url, &path, 1024, None, progress)?;
    Ok(path)
}

/// Lance l'installeur (l'application doit se fermer juste après).
pub fn launch_installer(path: &std::path::Path) -> Result<(), String> {
    if !cfg!(windows) {
        return Err("Les mises à jour automatiques fonctionnent seulement sous Windows.".into());
    }
    let is_msi = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("msi"));
    let mut cmd = if is_msi {
        let mut c = std::process::Command::new("msiexec");
        c.arg("/i").arg(path).arg("/passive");
        c
    } else {
        // /P : installation sans questions avec barre de progression ; /R : relance Notes ensuite
        let mut c = std::process::Command::new(path);
        c.args(["/P", "/R"]);
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| format!("Impossible de lancer l'installeur : {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        assert_eq!(parse_version("v1.2.3"), Some((1, 2, 3)));
        assert_eq!(parse_version("2.0"), Some((2, 0, 0)));
        assert_eq!(parse_version("1.10.0-beta"), Some((1, 10, 0)));
        assert!(parse_version("v1.10.0") > parse_version("1.9.9"));
        assert_eq!(parse_version("abc"), None);
    }

    #[test]
    fn adresse_refusee() {
        assert!(download("https://exemple.fr/virus.exe", |_| {}).is_err());
        let url = format!("https://github.com/{REPO}/releases/download/v1/notes.zip");
        assert!(download(&url, |_| {}).unwrap_err().contains("installeur"));
    }

    #[test]
    fn taille_verifiee() {
        assert!(check_size(10, 10, Some(10)).is_ok());
        assert!(check_size(10, 0, None).is_ok());
        assert!(check_size(0, 0, None).is_err());
        assert!(check_size(9, 10, None).is_err());
        assert!(check_size(10, 10, Some(12)).is_err());
    }

    #[test]
    fn telechargement_interrompu() {
        // serveur qui annonce 1000 octets et coupe après 10 : pas de fichier laissé
        let srv = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = srv.local_addr().unwrap().port();
        std::thread::spawn(move || {
            if let Ok((mut c, _)) = srv.accept() {
                let mut b = [0u8; 2048];
                let _ = c.read(&mut b);
                let _ = c.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1000\r\n\r\n0123456789");
            }
        });
        let path = std::env::temp_dir().join(format!("notes-maj-essai-{}.exe", std::process::id()));
        let err = save_to(&format!("http://127.0.0.1:{port}/x.exe"), &path, 1, None, |_, _| {}).unwrap_err();
        assert!(err.contains("interrompu") || err.contains("incomplet"), "{err}");
        assert!(!path.exists());
        assert!(!path.with_extension("exe.part").exists());
    }

    #[test]
    fn erreurs_reseau_claires() {
        assert!(net_error(&ureq::Error::HostNotFound, "X").contains("pas de connexion"));
        assert!(net_error(&ureq::Error::StatusCode(503), "X").contains("503"));
        assert!(net_error(&ureq::Error::StatusCode(429), "X").contains("une heure"));
    }
}
