//! Mises à jour : lit la dernière release publiée sur GitHub,
//! télécharge l'installeur et le lance.
//! Programme bêta (réglage `beta`) : les préversions publiées (« pre-release ») comptent aussi.
//! Les brouillons ne sont jamais lisibles par l'appli (il faudrait un jeton GitHub, qui ne doit
//! jamais être mis dans Notes).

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
    /// La version proposée est une préversion (programme bêta).
    pub prerelease: bool,
    /// La version installée est plus récente que la dernière version proposée
    /// (préversion installée puis sortie du programme bêta) : on propose seulement de revenir.
    pub newer_installed: bool,
}

#[derive(Deserialize, Clone, Debug)]
struct Release {
    tag_name: String,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Deserialize, Clone, Debug)]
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
pub(crate) fn agent(timeout: Option<u64>) -> ureq::Agent {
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

/// Clé de tri d'une version : numéros, puis une version finale passe devant une préversion
/// du même numéro (1.7.0 > 1.7.0-beta.2 > 1.7.0-beta.1).
fn version_key(tag: &str) -> Option<((u64, u64, u64), bool, Vec<u64>)> {
    let core = parse_version(tag)?;
    let t = tag.trim().trim_start_matches(['v', 'V']);
    let suffix = t.split_once('-').map(|(_, s)| s.split('+').next().unwrap_or("")).unwrap_or("");
    let nums = suffix.split(|c: char| !c.is_ascii_digit()).filter(|x| !x.is_empty()).filter_map(|x| x.parse().ok()).collect();
    Some((core, suffix.is_empty(), nums))
}

/// Release à proposer : la plus haute version publiée (jamais un brouillon), préversions
/// comprises seulement pour le programme bêta. Les tags illisibles sont ignorés.
fn pick(releases: &[Release], beta: bool) -> Option<&Release> {
    releases
        .iter()
        .filter(|r| !r.draft && (beta || !r.prerelease))
        .filter_map(|r| version_key(&r.tag_name).map(|k| (k, r)))
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, r)| r)
}

fn get_json(url: &str) -> Result<String, String> {
    let mut res = match agent(Some(20))
        .get(url)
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
    res.body_mut().read_to_string().map_err(|e| format!("Réponse de GitHub incomplète ({e}) : réessaie."))
}

/// Vérifie s'il y a une nouvelle version (`beta` : préversions comprises).
pub fn check(current: &str, beta: bool) -> Result<UpdateInfo, String> {
    let rel = if beta {
        let body = get_json(&format!("https://api.github.com/repos/{REPO}/releases?per_page=20"))?;
        let list: Vec<Release> = serde_json::from_str(&body).map_err(|e| format!("Réponse de GitHub illisible : {e}"))?;
        pick(&list, true).cloned().ok_or("Aucune version publiée n'a été trouvée sur GitHub (ni version finale, ni préversion).")?
    } else {
        let body = get_json(&format!("https://api.github.com/repos/{REPO}/releases/latest"))?;
        serde_json::from_str::<Release>(&body).map_err(|e| format!("Réponse de GitHub illisible : {e}"))?
    };
    Ok(info_for(rel, current))
}

fn info_for(rel: Release, current: &str) -> UpdateInfo {
    // installation automatique sous Windows seulement : ailleurs (macOS, Linux), l'interface
    // propose « Télécharger sur GitHub » (page de la release)
    let wanted = if per_machine() { ".msi" } else { "-setup.exe" };
    let asset = rel
        .assets
        .iter()
        .filter(|_| cfg!(windows))
        .find(|a| a.name.to_lowercase().ends_with(wanted))
        .or_else(|| rel.assets.iter().filter(|_| cfg!(windows)).find(|a| a.name.to_lowercase().ends_with("-setup.exe")));

    let (latest, installed) = (version_key(&rel.tag_name), version_key(current));
    let available = matches!((&latest, &installed), (Some(l), Some(c)) if l > c);
    let newer_installed = matches!((&latest, &installed), (Some(l), Some(c)) if l < c);
    if let Some(a) = asset {
        *EXPECTED.lock().unwrap_or_else(|e| e.into_inner()) = Some((a.browser_download_url.clone(), a.size));
    }
    UpdateInfo {
        current: current.to_string(),
        latest: rel.tag_name.trim_start_matches(['v', 'V']).to_string(),
        available,
        prerelease: rel.prerelease,
        newer_installed,
        url: asset.map(|a| a.browser_download_url.clone()),
        size: asset.map_or(0, |a| a.size),
        notes: rel.body.unwrap_or_default(),
        date: rel.published_at,
        page: rel.html_url,
    }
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

    fn rel(tag: &str, prerelease: bool, draft: bool) -> Release {
        Release { tag_name: tag.into(), prerelease, draft, body: None, html_url: String::new(), published_at: None, assets: Vec::new() }
    }

    #[test]
    fn choix_de_la_version() {
        let list = vec![
            rel("v1.6.0", false, false),
            rel("v1.7.0-beta.1", true, false),
            rel("v1.7.0-beta.2", true, false),
            rel("v1.8.0", false, true), // brouillon : jamais
            rel("nimporte", false, false),
            rel("v1.5.9", false, false),
        ];
        assert_eq!(pick(&list, false).unwrap().tag_name, "v1.6.0");
        assert_eq!(pick(&list, true).unwrap().tag_name, "v1.7.0-beta.2");
        // la version finale passe devant ses préversions
        let mut l2 = list.clone();
        l2.push(rel("v1.7.0", false, false));
        assert_eq!(pick(&l2, true).unwrap().tag_name, "v1.7.0");
        assert_eq!(pick(&l2, false).unwrap().tag_name, "v1.7.0");
        assert!(pick(&[rel("abc", false, false), rel("v2.0.0", true, true)], true).is_none());
        // ordre des clés
        assert!(version_key("1.7.0-beta.10") > version_key("1.7.0-beta.9"));
        assert!(version_key("1.7.0") > version_key("1.7.0-rc.1"));
        // préversions numériques (seules acceptées par l'installeur MSI)
        assert!(version_key("1.7.0-2") > version_key("1.7.0-1"));
        assert!(version_key("1.7.0") > version_key("1.7.0-2"));
        assert!(version_key("1.7.0-1") > version_key("1.6.9"));
        assert!(version_key("v1.10.0") > version_key("1.9.9"));
    }

    #[test]
    fn preversion_installee_puis_sortie_du_programme() {
        // installée : préversion 1.7.0-beta.2 ; dernière stable : 1.6.0 → rien à installer, mais on le signale
        let i = info_for(rel("v1.6.0", false, false), "1.7.0-beta.2");
        assert!(!i.available && i.newer_installed && !i.prerelease);
        let i = info_for(rel("v1.7.0-beta.2", true, false), "1.6.0");
        assert!(i.available && !i.newer_installed && i.prerelease);
        assert_eq!(i.latest, "1.7.0-beta.2");
        let i = info_for(rel("v1.7.0", false, false), "1.7.0-beta.2");
        assert!(i.available);
        let i = info_for(rel("v1.6.0", false, false), "1.6.0");
        assert!(!i.available && !i.newer_installed);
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
