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

fn agent(timeout: u64) -> ureq::Agent {
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    ureq::Agent::config_builder()
        // TLS de Windows (SChannel) et certificats du système
        .tls_config(TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build())
        .timeout_global(Some(Duration::from_secs(timeout)))
        .build()
        .into()
}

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
    let mut res = match agent(20)
        .get(&url)
        .header("User-Agent", "Notes-app")
        .header("Accept", "application/vnd.github+json")
        .call()
    {
        Ok(r) => r,
        Err(ureq::Error::StatusCode(404)) => {
            return Err("Aucune version publiée n'a été trouvée sur GitHub.".into())
        }
        Err(ureq::Error::StatusCode(403 | 429)) => {
            return Err("GitHub limite les vérifications : réessaie dans une heure.".into())
        }
        Err(e) => return Err(format!("Impossible de joindre GitHub ({e}). Vérifie ta connexion Internet.")),
    };
    let body = res.body_mut().read_to_string().map_err(|e| e.to_string())?;
    let rel: Release = serde_json::from_str(&body).map_err(|e| format!("Réponse de GitHub illisible : {e}"))?;

    let wanted = if per_machine() { ".msi" } else { "-setup.exe" };
    let asset = rel
        .assets
        .iter()
        .find(|a| a.name.to_lowercase().ends_with(wanted))
        .or_else(|| rel.assets.iter().find(|a| a.name.to_lowercase().ends_with("-setup.exe")));

    let available = match (parse_version(&rel.tag_name), parse_version(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    };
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
    let mut res = agent(600)
        .get(url)
        .header("User-Agent", "Notes-app")
        .call()
        .map_err(|e| format!("Téléchargement impossible : {e}"))?;
    let total = res
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let path = std::env::temp_dir().join(&name);
    let mut file = fs::File::create(&path).map_err(|e| e.to_string())?;
    let mut reader = res.body_mut().with_config().limit(500 * 1024 * 1024).reader();
    let mut buf = vec![0u8; 64 * 1024];
    let mut done = 0u64;
    let mut last = 0u64;
    loop {
        let n = reader.read(&mut buf).map_err(|e| format!("Téléchargement interrompu : {e}"))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        if done - last > 256 * 1024 {
            last = done;
            progress(Progress { done, total });
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    if done == 0 || (total > 0 && done != total) {
        let _ = fs::remove_file(&path);
        return Err("Le téléchargement est incomplet, réessaie.".into());
    }
    progress(Progress { done, total: total.max(done) });
    Ok(path)
}

/// Télécharge un fichier (https) dans le dossier temporaire ; `progress` reçoit (fait, total).
/// Sert aux outils des extensions (Maven…).
pub fn fetch_to_temp(url: &str, name: &str, mut progress: impl FnMut(u64, u64)) -> Result<PathBuf, String> {
    if !url.starts_with("https://") {
        return Err("Adresse refusée (https seulement).".into());
    }
    let mut res = agent(1800)
        .get(url)
        .header("User-Agent", "Notes-app")
        .call()
        .map_err(|e| format!("Téléchargement impossible : {e}"))?;
    let total: u64 = res.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).unwrap_or(0);
    let path = std::env::temp_dir().join(name);
    let mut file = fs::File::create(&path).map_err(|e| e.to_string())?;
    let mut reader = res.body_mut().with_config().limit(1024 * 1024 * 1024).reader();
    let mut buf = vec![0u8; 64 * 1024];
    let mut done = 0u64;
    loop {
        let n = reader.read(&mut buf).map_err(|e| format!("Téléchargement interrompu : {e}"))?;
        if n == 0 {
            break;
        }
        file.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        progress(done, total);
    }
    file.flush().map_err(|e| e.to_string())?;
    if done == 0 || (total > 0 && done != total) {
        let _ = fs::remove_file(&path);
        return Err("Le téléchargement est incomplet, réessaie.".into());
    }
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
}
