//! Connexions cloud : les dossiers de OneDrive, Google Drive, Dropbox, iCloud, Synology Drive…
//! et les NAS (Synology, UGREEN…) du réseau.
//!
//! Notes ne se connecte pas lui-même aux comptes en ligne : chaque service a son application
//! officielle (Google Drive pour ordinateur, OneDrive, Synology Drive Client, application UGREEN…)
//! qui garde un dossier synchronisé sur l'ordinateur. Notes retrouve ces dossiers (`places`) et les
//! ouvre comme des projets : tout ce qui y est écrit part dans le cloud.
//! Un NAS se rejoint par le réseau local (partage SMB, `\\nom-du-nas\dossier`) : sous Windows,
//! c'est Windows qui demande l'identifiant et le mot de passe (`connect_nas`) ; Notes ne les voit
//! jamais et ne les garde pas.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use serde::Serialize;

/// Un dossier cloud ou réseau trouvé sur l'ordinateur.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Place {
    /// onedrive, gdrive, dropbox, icloud, synology, ugreen, box, nas
    pub kind: String,
    pub name: String,
    pub path: String,
    /// Précision affichée sous le nom (compte, adresse du NAS…).
    pub detail: String,
}

/// Service cloud d'après le nom d'un dossier ou d'un NAS.
pub fn kind_of(name: &str) -> Option<&'static str> {
    let n = name.to_lowercase();
    let n = n.trim();
    if n.starts_with("onedrive") {
        Some("onedrive")
    } else if n.starts_with("googledrive") || n.starts_with("google drive") || n == "mon drive" || n == "my drive" || n.starts_with("google-drive:") {
        Some("gdrive")
    } else if n.starts_with("dropbox") {
        Some("dropbox")
    } else if n.starts_with("icloud") || n == "com~apple~clouddocs" {
        Some("icloud")
    } else if n.starts_with("synology") {
        Some("synology")
    } else if n.starts_with("ugreen") {
        Some("ugreen")
    } else if n == "box" || n.starts_with("box-") {
        Some("box")
    } else {
        None
    }
}

/// Marque d'un NAS d'après son nom réseau (DS220+, DXP4800…) ; sinon simple « nas ».
pub fn nas_kind(host: &str) -> &'static str {
    let h = host.to_lowercase();
    if h.contains("synology") || h.contains("diskstation") || (h.starts_with("ds") && h[2..].starts_with(|c: char| c.is_ascii_digit())) {
        "synology"
    } else if h.contains("ugreen") || h.starts_with("dxp") || h.starts_with("dh2") || h.starts_with("dh4") {
        "ugreen"
    } else {
        "nas"
    }
}

const NAMES: &[(&str, &str)] = &[
    ("onedrive", "OneDrive"),
    ("gdrive", "Google Drive"),
    ("dropbox", "Dropbox"),
    ("icloud", "iCloud Drive"),
    ("synology", "Synology Drive"),
    ("ugreen", "UGREEN"),
    ("box", "Box"),
    ("nas", "NAS"),
];

fn label(kind: &str) -> &'static str {
    NAMES.iter().find(|(k, _)| *k == kind).map(|(_, l)| *l).unwrap_or("Cloud")
}

/// Adresse d'un NAS tapée par l'utilisateur → (machine, chemin du partage éventuel).
/// Accepte `nas`, `192.168.1.20`, `\\nas\home`, `//nas/home/Notes`, `smb://nas/home`, `nas.local:445/home`.
pub fn parse_nas(addr: &str) -> Option<(String, Vec<String>)> {
    let a = addr.trim();
    let a = a.strip_prefix("smb://").or_else(|| a.strip_prefix("SMB://")).or_else(|| a.strip_prefix("cifs://")).unwrap_or(a);
    let a = a.trim_start_matches(['\\', '/']);
    let mut parts = a.split(['\\', '/']).filter(|p| !p.trim().is_empty()).map(|p| p.trim().to_string());
    let host = parts.next()?;
    // port éventuel (nas:445) : SMB passe toujours par le port standard
    let host = match host.rsplit_once(':') {
        Some((h, port)) if !h.contains(':') && port.chars().all(|c| c.is_ascii_digit()) => h.to_string(),
        _ => host,
    };
    let ok = !host.is_empty()
        && host.len() <= 253
        && host.chars().all(|c| c.is_ascii_alphanumeric() || "-._[]:".contains(c))
        && !host.starts_with(['.', '-']);
    if !ok {
        return None;
    }
    let rest: Vec<String> = parts.collect();
    if rest.iter().any(|p| p == ".." || p.contains(|c: char| c.is_control() || r#":*?"<>|"#.contains(c))) {
        return None;
    }
    Some((host, rest))
}

#[cfg_attr(not(windows), allow(dead_code))]
/// Chemin réseau Windows (`\\nas\home\Notes`) d'une adresse analysée.
pub fn unc(host: &str, rest: &[String]) -> String {
    let mut s = format!(r"\\{host}");
    for p in rest {
        s.push('\\');
        s.push_str(p);
    }
    s
}

#[cfg_attr(all(unix, not(target_os = "macos")), allow(dead_code))]
/// `true` si le dossier existe, sans attendre plus de `max` (un lecteur réseau débranché
/// peut bloquer de longues secondes).
pub(crate) fn exists_within(path: &Path, max: Duration) -> bool {
    let (tx, rx) = mpsc::channel();
    let p = path.to_path_buf();
    std::thread::spawn(move || {
        let _ = tx.send(p.is_dir());
    });
    rx.recv_timeout(max).unwrap_or(false)
}

struct Found {
    list: Vec<Place>,
    seen: HashSet<String>,
}

impl Found {
    fn add(&mut self, kind: &str, name: String, path: &Path, detail: String) {
        let key = path.to_string_lossy().to_lowercase().trim_end_matches(['\\', '/']).to_string();
        if key.is_empty() || !self.seen.insert(key) {
            return;
        }
        self.list.push(Place { kind: kind.into(), name, path: path.to_string_lossy().into_owned(), detail });
    }

    /// Dossiers du dossier personnel : `OneDrive`, `OneDrive - Entreprise`, `Dropbox`, `SynologyDrive`…
    fn scan_home(&mut self, home: &Path) {
        let Ok(rd) = std::fs::read_dir(home) else { return };
        let mut entries: Vec<_> = rd.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().into_owned();
            let Some(kind) = kind_of(&name) else { continue };
            // « OneDrive - Entreprise » : le nom du compte suit le tiret
            let detail = name.split_once(" - ").map(|(_, c)| c.trim().to_string()).unwrap_or_default();
            let mut path = e.path();
            if kind == "gdrive" {
                path = google_root(&path);
            }
            self.add(kind, label(kind).to_string(), &path, detail);
        }
    }
}

/// Google Drive met les fichiers dans « Mon Drive » / « My Drive » : on ouvre directement celui-là.
fn google_root(dir: &Path) -> PathBuf {
    for sub in ["Mon Drive", "My Drive"] {
        let p = dir.join(sub);
        if p.is_dir() {
            return p;
        }
    }
    dir.to_path_buf()
}

/// Dossiers cloud et réseau trouvés sur cet ordinateur.
pub fn places() -> Vec<Place> {
    let mut f = Found { list: Vec::new(), seen: HashSet::new() };
    let home = dirs::home_dir().unwrap_or_default();

    // OneDrive : variables posées par l'application OneDrive (perso et travail)
    for var in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
        if let Some(p) = std::env::var_os(var).map(PathBuf::from).filter(|p| p.is_dir()) {
            let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let detail = name.split_once(" - ").map(|(_, c)| c.trim().to_string()).unwrap_or_default();
            f.add("onedrive", "OneDrive".into(), &p, detail);
        }
    }
    // Dropbox : son fichier info.json donne les dossiers (perso et équipe)
    for base in [dirs::data_local_dir(), dirs::data_dir(), Some(home.join(".dropbox"))].into_iter().flatten() {
        let Ok(text) = std::fs::read_to_string(base.join("Dropbox").join("info.json")).or_else(|_| std::fs::read_to_string(base.join("info.json"))) else {
            continue;
        };
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) {
            for (key, what) in [("personal", ""), ("business", "Équipe")] {
                if let Some(p) = v.get(key).and_then(|x| x.get("path")).and_then(|x| x.as_str()).map(PathBuf::from).filter(|p| p.is_dir()) {
                    f.add("dropbox", "Dropbox".into(), &p, what.into());
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    mac(&mut f, &home);
    #[cfg(windows)]
    win(&mut f);
    #[cfg(all(unix, not(target_os = "macos")))]
    linux(&mut f);

    f.scan_home(&home);
    // iCloud Drive pour Windows
    let icloud = home.join("iCloudDrive");
    if icloud.is_dir() {
        f.add("icloud", "iCloud Drive".into(), &icloud, String::new());
    }
    f.list
}

#[cfg(target_os = "macos")]
fn mac(f: &mut Found, home: &Path) {
    // dossiers des applications cloud (OneDrive-Personnel, GoogleDrive-adresse, Dropbox, SynologyDrive-…)
    if let Ok(rd) = std::fs::read_dir(home.join("Library").join("CloudStorage")) {
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().into_owned();
            let kind = kind_of(&name).unwrap_or("nas");
            let detail = name.split_once('-').map(|(_, c)| c.to_string()).unwrap_or_default();
            let path = if kind == "gdrive" { google_root(&e.path()) } else { e.path() };
            let title = if kind == "nas" { name.clone() } else { label(kind).to_string() };
            f.add(kind, title, &path, detail);
        }
    }
    let icloud = home.join("Library").join("Mobile Documents").join("com~apple~CloudDocs");
    if icloud.is_dir() {
        f.add("icloud", "iCloud Drive".into(), &icloud, String::new());
    }
    // partages réseau montés par le Finder (NAS…) ; le disque du Mac est un lien vers /
    if let Ok(rd) = std::fs::read_dir("/Volumes") {
        for e in rd.flatten() {
            if e.file_type().is_ok_and(|t| t.is_symlink()) {
                continue;
            }
            let name = e.file_name().to_string_lossy().into_owned();
            if !exists_within(&e.path(), Duration::from_secs(2)) {
                continue;
            }
            f.add(nas_kind(&name), name.clone(), &e.path(), "Volume connecté".into());
        }
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
fn linux(f: &mut Found) {
    // comptes en ligne de GNOME (Google Drive) et partages SMB montés par le gestionnaire de fichiers
    let Some(run) = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from) else { return };
    let Ok(rd) = std::fs::read_dir(run.join("gvfs")) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let field = |k: &str| name.split([':', ',']).find_map(|p| p.strip_prefix(k)).unwrap_or("").to_string();
        if name.starts_with("google-drive:") {
            f.add("gdrive", "Google Drive".into(), &e.path(), format!("{}@{}", field("user="), field("host=")));
        } else if name.starts_with("smb-share:") {
            let (server, share) = (field("server="), field("share="));
            f.add(nas_kind(&server), format!("{share} sur {server}"), &e.path(), format!("smb://{server}/{share}"));
        }
    }
}

#[cfg(windows)]
fn win(f: &mut Found) {
    use windows_sys::Win32::NetworkManagement::WNet::WNetGetConnectionW;
    use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives};
    use windows_sys::Win32::System::WindowsProgramming::{DRIVE_FIXED, DRIVE_REMOTE};

    use std::time::Instant;
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let mask = unsafe { GetLogicalDrives() };
    let start = Instant::now();
    for i in 3..26u32 {
        if mask & (1 << i) == 0 || start.elapsed() > Duration::from_secs(8) {
            continue;
        }
        let letter = char::from(b'A' + i as u8);
        let root = format!("{letter}:\\");
        let kind = unsafe { GetDriveTypeW(wide(&root).as_ptr()) };
        if kind == DRIVE_REMOTE {
            // lecteur réseau (NAS…) : son adresse \\machine\partage
            let mut buf = vec![0u16; 1024];
            let mut len = buf.len() as u32;
            let name = wide(&format!("{letter}:"));
            let remote = if unsafe { WNetGetConnectionW(name.as_ptr(), buf.as_mut_ptr(), &mut len) } == 0 {
                String::from_utf16_lossy(&buf[..buf.iter().position(|&c| c == 0).unwrap_or(0)])
            } else {
                String::new()
            };
            let host = parse_nas(&remote).map(|(h, _)| h).unwrap_or_default();
            let share = remote.rsplit('\\').next().unwrap_or("").to_string();
            let title = if share.is_empty() { format!("Lecteur réseau {letter}:") } else { format!("{share} ({letter}:)") };
            f.add(nas_kind(&host), title, Path::new(&root), remote);
        } else if kind == DRIVE_FIXED && letter != 'C' {
            // Google Drive pour ordinateur crée un lecteur (G:) avec « Mon Drive »
            let p = Path::new(&root);
            let g = google_root(p);
            if g != p {
                f.add("gdrive", "Google Drive".into(), &g, format!("Lecteur {letter}:"));
            }
        }
    }
}

/// Se connecte au partage d'un NAS. Sous Windows, Windows demande lui-même l'identifiant et le
/// mot de passe (case « Mémoriser » comprise) ; renvoie le dossier à ouvrir (`\\nas\partage`,
/// ou `\\nas` pour choisir le partage dans la fenêtre suivante).
#[cfg(windows)]
pub fn connect_nas(owner: *mut core::ffi::c_void, addr: &str) -> Result<PathBuf, String> {
    use windows_sys::Win32::NetworkManagement::WNet::{WNetAddConnection3W, CONNECT_INTERACTIVE, NETRESOURCEW, RESOURCETYPE_DISK};
    let (host, rest) = parse_nas(addr).ok_or("Adresse non valide. Exemples : nas, 192.168.1.20, \\\\nas\\home")?;
    let target = PathBuf::from(unc(&host, &rest));
    if !rest.is_empty() && exists_within(&target, Duration::from_secs(4)) {
        return Ok(target);
    }
    // sans dossier partagé : on se connecte à la machine (IPC$), puis on choisit le partage
    let remote = if rest.is_empty() { unc(&host, &["IPC$".to_string()]) } else { unc(&host, &rest[..1]) };
    let mut remote_w: Vec<u16> = remote.encode_utf16().chain(Some(0)).collect();
    let res = NETRESOURCEW { dwType: RESOURCETYPE_DISK, lpRemoteName: remote_w.as_mut_ptr(), ..Default::default() };
    let code = unsafe { WNetAddConnection3W(owner as _, &res, std::ptr::null(), std::ptr::null(), CONNECT_INTERACTIVE) };
    match code {
        // 1219 : déjà connecté avec un autre identifiant (la connexion existante sert)
        0 | 1219 => Ok(target),
        1223 => Err("Connexion annulée.".into()),
        53 | 1231 | 1232 | 64 => Err(format!(
            "NAS introuvable : « {host} » ne répond pas. Vérifie le nom ou l'adresse IP (dans l'application du NAS), que le NAS est allumé et que l'ordinateur est sur le même réseau."
        )),
        67 => Err("Ce dossier partagé n'existe pas sur le NAS : vérifie son nom (ou laisse seulement le nom du NAS pour choisir le dossier).".into()),
        86 | 1326 | 1907 | 1909 => Err("Identifiant ou mot de passe refusé par le NAS.".into()),
        5 => Err("Accès refusé : ce compte n'a pas le droit d'ouvrir ce dossier partagé.".into()),
        1208 | 1200 => Err("Le partage de fichiers Windows (SMB) n'est pas activé sur le NAS : active-le dans ses réglages (Synology : Panneau de configuration › Services de fichiers ; UGREEN : Services de fichiers › SMB).".into()),
        c => Err(format!("Connexion au NAS impossible (erreur Windows {c}).")),
    }
}

/// Mac et Linux : le Finder / le gestionnaire de fichiers monte le partage (et demande le mot
/// de passe) ; le dossier apparaît ensuite dans /Volumes (Mac) ou les montages gvfs (Linux).
#[cfg(not(windows))]
pub fn connect_nas(_owner: *mut core::ffi::c_void, addr: &str) -> Result<PathBuf, String> {
    let (host, rest) = parse_nas(addr).ok_or("Adresse non valide. Exemples : nas.local, 192.168.1.20, smb://nas/home")?;
    let url = format!("smb://{host}/{}", rest.join("/"));
    let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
    std::process::Command::new(opener).arg(&url).spawn().map_err(|e| format!("Impossible d'ouvrir {url} : {e}"))?;
    let dir = if cfg!(target_os = "macos") {
        PathBuf::from("/Volumes")
    } else {
        std::env::var_os("XDG_RUNTIME_DIR").map(|r| PathBuf::from(r).join("gvfs")).unwrap_or_else(|| PathBuf::from("/"))
    };
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresses_de_nas() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(parse_nas("nas"), Some(("nas".into(), vec![])));
        assert_eq!(parse_nas(" 192.168.1.20 "), Some(("192.168.1.20".into(), vec![])));
        assert_eq!(parse_nas(r"\\DS220\home\Notes"), Some(("DS220".into(), s(&["home", "Notes"]))));
        assert_eq!(parse_nas("//nas/home/"), Some(("nas".into(), s(&["home"]))));
        assert_eq!(parse_nas("smb://ugreen-nas.local/Partage"), Some(("ugreen-nas.local".into(), s(&["Partage"]))));
        assert_eq!(parse_nas("nas.local:445/home"), Some(("nas.local".into(), s(&["home"]))));
        assert_eq!(parse_nas(""), None);
        assert_eq!(parse_nas(r"\\nas\..\c$"), None);
        assert_eq!(parse_nas("na s"), None);
        assert_eq!(parse_nas("-nas"), None);
        assert_eq!(unc("nas", &s(&["home", "Notes"])), r"\\nas\home\Notes");
    }

    #[test]
    fn services_reconnus() {
        assert_eq!(kind_of("OneDrive - Contoso"), Some("onedrive"));
        assert_eq!(kind_of("GoogleDrive-moi@gmail.com"), Some("gdrive"));
        assert_eq!(kind_of("Mon Drive"), Some("gdrive"));
        assert_eq!(kind_of("SynologyDrive"), Some("synology"));
        assert_eq!(kind_of("Dropbox (Équipe)"), Some("dropbox"));
        assert_eq!(kind_of("iCloudDrive"), Some("icloud"));
        assert_eq!(kind_of("Documents"), None);
        assert_eq!(nas_kind("DS220plus"), "synology");
        assert_eq!(nas_kind("DXP4800"), "ugreen");
        assert_eq!(nas_kind("UGREEN-NAS"), "ugreen");
        assert_eq!(nas_kind("serveur"), "nas");
    }

    #[test]
    fn dossiers_du_dossier_personnel() {
        let home = std::env::temp_dir().join(format!("notes-cloud-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        for d in ["OneDrive - Contoso", "Google Drive/Mon Drive", "SynologyDrive", "Documents", "UGREEN NAS"] {
            std::fs::create_dir_all(home.join(d)).unwrap();
        }
        let mut f = Found { list: Vec::new(), seen: HashSet::new() };
        f.scan_home(&home);
        f.scan_home(&home); // pas de doublons
        let got: Vec<(String, String)> = f.list.iter().map(|p| (p.kind.clone(), Path::new(&p.path).file_name().unwrap().to_string_lossy().into_owned())).collect();
        assert_eq!(
            got,
            vec![
                ("gdrive".into(), "Mon Drive".into()),
                ("onedrive".into(), "OneDrive - Contoso".into()),
                ("synology".into(), "SynologyDrive".into()),
                ("ugreen".into(), "UGREEN NAS".into()),
            ]
        );
        assert_eq!(f.list[1].detail, "Contoso");
        std::fs::remove_dir_all(&home).unwrap();
    }
}
