//! Intégration à Windows : « Ouvrir avec Notes » pour les fichiers texte,
//! choix de Notes comme application par défaut des .txt
//! et effets de fond de la fenêtre (extension « Fenêtre transparente »).

use std::io;
use std::path::{Path, PathBuf};

/// Identifiant de type de fichier enregistré par l'application (dans HKCU, sans droits admin).
#[cfg_attr(not(windows), allow(dead_code))]
pub const PROGID: &str = "Neoofix.Notes";
/// Identifiant utilisé par les installeurs (`fileAssociations` dans tauri.conf.json).
#[cfg_attr(not(windows), allow(dead_code))]
pub const INSTALLER_PROGID: &str = "Notes.txt";

/// Extensions pour lesquelles Notes apparaît dans « Ouvrir avec ».
/// (Liste à garder identique à celle de `windows/hooks.nsh`.)
pub const EXTENSIONS: &[&str] = &[
    "txt", "text", "md", "markdown", "log", "json", "jsonc", "csv", "tsv", "ini", "cfg", "conf",
    "xml", "yml", "yaml", "toml", "js", "mjs", "cjs", "jsx", "ts", "tsx", "css", "scss", "less",
    "html", "htm", "vue", "svelte", "py", "rs", "java", "kt", "c", "cpp", "h", "hpp", "cs", "go",
    "php", "rb", "lua", "swift", "dart", "bat", "cmd", "ps1", "sh", "sql", "srt", "nfo",
    "properties", "env", "rtf", "docx", "docm", "doc", "xlsx", "xlsm", "xls", "pptx", "pptm",
    "notes-verrou", "pdf", "odt", "ods", "odp", "epub", "ppt", "svg",
];

/// Fichier temporaire ouvert pour afficher le choix de l'application par défaut :
/// quand Windows le renvoie à Notes, on ne crée pas de note avec.
pub fn default_marker() -> PathBuf {
    std::env::temp_dir().join("Notes - application par défaut.txt")
}

pub fn is_default_marker(path: &Path) -> bool {
    let m = default_marker();
    path.file_name() == m.file_name()
        && path.parent().map(|p| p.to_string_lossy().to_lowercase()) == m.parent().map(|p| p.to_string_lossy().to_lowercase())
}

/// Effet de fond de la fenêtre, visible derrière les zones rendues transparentes
/// par l'extension « Fenêtre transparente » (`notes.window.setEffect`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Effect {
    Aucun,
    /// Windows 11 : le fond d'écran, très flouté et teinté.
    Mica,
    /// Windows 10 (1809) et 11 : verre dépoli.
    Acrylique,
    /// Windows 10 (1809) et 11 : simple flou.
    Flou,
}

impl Effect {
    /// Nom donné par l'interface : `none`, `mica`, `acrylic` ou `blur` (les noms français marchent aussi).
    pub fn parse(nom: &str) -> Result<Self, String> {
        match nom.trim().to_lowercase().as_str() {
            "" | "none" | "aucun" => Ok(Effect::Aucun),
            "mica" => Ok(Effect::Mica),
            "acrylic" | "acrylique" => Ok(Effect::Acrylique),
            "blur" | "flou" => Ok(Effect::Flou),
            autre => Err(format!("Effet de fenêtre inconnu : « {autre} » (none, mica, acrylic ou blur).")),
        }
    }
}

#[cfg(windows)]
mod imp {
    use super::*;
    use winreg::enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER};
    use winreg::RegKey;

    /// Écrit une valeur seulement si elle a changé : Notes ne réécrit pas ses clés à chaque
    /// démarrage (réécrire sans cesse des associations de fichiers est un comportement que
    /// Windows Defender peut prendre pour celui d'un logiciel malveillant).
    fn set_if(key: &RegKey, name: &str, value: &str) -> io::Result<()> {
        if key.get_value::<String, _>(name).is_ok_and(|v| v == value) {
            return Ok(());
        }
        key.set_value(name, &value)
    }

    /// Ouvre une clé, ou la crée si elle n'existe pas encore.
    fn key(parent: &RegKey, path: &str) -> io::Result<RegKey> {
        use winreg::enums::KEY_ALL_ACCESS;
        match parent.open_subkey_with_flags(path, KEY_ALL_ACCESS) {
            Ok(k) => Ok(k),
            Err(_) => parent.create_subkey(path).map(|(k, _)| k),
        }
    }

    pub fn register() -> io::Result<()> {
        let exe = std::env::current_exe()?;
        let exe = exe.to_string_lossy();
        let command = format!("\"{exe}\" \"%1\"");
        let classes = key(&RegKey::predef(HKEY_CURRENT_USER), r"Software\Classes")?;

        let prog = key(&classes, PROGID)?;
        set_if(&prog, "", "Document texte")?;
        set_if(&key(&prog, "DefaultIcon")?, "", &format!("\"{exe}\",0"))?;
        set_if(&key(&prog, r"shell\open\command")?, "", &command)?;

        let app = key(&classes, r"Applications\Notes.exe")?;
        set_if(&app, "FriendlyAppName", "Notes")?;
        set_if(&key(&app, r"shell\open\command")?, "", &command)?;
        let types = key(&app, "SupportedTypes")?;
        for ext in EXTENSIONS {
            set_if(&types, &format!(".{ext}"), "")?;
            set_if(&key(&classes, &format!(r".{ext}\OpenWithProgids"))?, PROGID, "")?;
        }
        Ok(())
    }

    fn ours(progid: &str) -> bool {
        let p = progid.to_ascii_lowercase();
        p == PROGID.to_ascii_lowercase()
            || p == INSTALLER_PROGID.to_ascii_lowercase()
            || p == r"applications\notes.exe"
    }

    /// Notes est-elle l'application qui ouvre les .txt ?
    pub fn is_default() -> bool {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let base = r"Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.txt";
        for sub in ["UserChoiceLatest", r"UserChoiceLatest\ProgId", "UserChoice"] {
            if let Ok(k) = hkcu.open_subkey(format!(r"{base}\{sub}")) {
                if let Ok(p) = k.get_value::<String, _>("ProgId") {
                    return ours(&p);
                }
            }
        }
        // aucun choix enregistré par l'utilisateur : association « classique »
        RegKey::predef(HKEY_CLASSES_ROOT)
            .open_subkey(".txt")
            .and_then(|k| k.get_value::<String, _>(""))
            .is_ok_and(|p| ours(&p))
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Ouvre la fenêtre Windows « Comment voulez-vous ouvrir ce fichier ? ».
    /// (Fonction SHOpenWithDialog de Windows, et non `rundll32` : lancer des DLL système avec
    /// rundll32 est une technique de logiciel malveillant que les antivirus surveillent.)
    pub fn choose_default() -> io::Result<()> {
        use windows_sys::Win32::UI::Shell::{SHOpenWithDialog, OAIF_ALLOW_REGISTRATION, OAIF_EXEC, OAIF_REGISTER_EXT, OPENASINFO};
        let marker = default_marker();
        std::fs::write(
            &marker,
            "Ce fichier sert seulement à choisir l'application qui ouvre les fichiers .txt.\r\n",
        )?;
        // la fenêtre est modale : elle attend dans son propre fil
        std::thread::spawn(move || {
            let file = wide(&marker.to_string_lossy());
            let info = OPENASINFO {
                pcszFile: file.as_ptr(),
                pcszClass: std::ptr::null(),
                oaifInFlags: OAIF_ALLOW_REGISTRATION | OAIF_REGISTER_EXT | OAIF_EXEC,
            };
            // SAFETY : `file` (terminé par un zéro) vit jusqu'au retour de l'appel
            unsafe {
                com_init();
                SHOpenWithDialog(std::ptr::null_mut(), &info);
            }
        });
        Ok(())
    }

    /// COM doit être prêt dans le fil qui appelle le Shell.
    unsafe fn com_init() {
        use windows_sys::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE};
        CoInitializeEx(std::ptr::null(), (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32);
    }

    /// Ouvre un lien dans le navigateur par défaut (ShellExecute, comme un double-clic).
    pub fn open_url(url: &str) -> io::Result<()> {
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let (verb, target) = (wide("open"), wide(url));
        // SAFETY : chaînes terminées par un zéro, vivantes pendant l'appel
        let r = unsafe {
            com_init();
            ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL)
        };
        // ShellExecute renvoie une valeur > 32 quand tout va bien
        if r as isize > 32 {
            Ok(())
        } else {
            Err(io::Error::other(format!("code {}", r as isize)))
        }
    }

    /// Effet en place (pour ne retirer que celui-là, et ne rien faire s'il ne change pas).
    static EFFET: std::sync::Mutex<Effect> = std::sync::Mutex::new(Effect::Aucun);

    /// Applique l'effet de fond de la fenêtre avec les fonctions de Windows (DWM) prévues pour ça,
    /// par la même bibliothèque que Tauri. Mica suit le thème clair / sombre de Notes (`dark`).
    pub fn set_effect(window: &tauri::WebviewWindow, effect: Effect, dark: bool) -> Result<(), String> {
        use window_vibrancy as wv;
        let mut en_place = EFFET.lock().unwrap_or_else(|e| e.into_inner());
        if *en_place == effect && effect != Effect::Mica {
            return Ok(());
        }
        // on retire d'abord l'effet précédent
        let _ = match *en_place {
            Effect::Aucun => Ok(()),
            Effect::Mica => wv::clear_mica(window),
            Effect::Acrylique => wv::clear_acrylic(window),
            Effect::Flou => wv::clear_blur(window),
        };
        if *en_place == Effect::Mica && effect != Effect::Mica {
            // barre de titre : de nouveau comme Windows
            let _ = window.set_theme(None);
        }
        *en_place = Effect::Aucun;
        let r = match effect {
            Effect::Aucun => return Ok(()),
            Effect::Mica => {
                // la teinte de Mica dépend du thème de la fenêtre
                let _ = window.set_theme(Some(if dark { tauri::Theme::Dark } else { tauri::Theme::Light }));
                wv::apply_mica(window, None)
            }
            Effect::Acrylique => wv::apply_acrylic(window, None),
            Effect::Flou => wv::apply_blur(window, None),
        };
        match r {
            Ok(()) => {
                *en_place = effect;
                Ok(())
            }
            Err(e) => {
                if effect == Effect::Mica {
                    let _ = window.set_theme(None);
                }
                Err(match e {
                    wv::Error::UnsupportedPlatformVersion(_) if effect == Effect::Mica => "L'effet Mica demande Windows 11.".to_string(),
                    wv::Error::UnsupportedPlatformVersion(_) => "Cet effet demande Windows 10 (version 1809) ou plus récent.".to_string(),
                    autre => format!("Impossible d'appliquer l'effet à la fenêtre : {autre}"),
                })
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub fn register() -> io::Result<()> {
        Ok(())
    }
    pub fn is_default() -> bool {
        false
    }
    pub fn choose_default() -> io::Result<()> {
        Err(io::Error::other("disponible seulement sous Windows"))
    }
    pub fn open_url(url: &str) -> io::Result<()> {
        let opener = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        std::process::Command::new(opener).arg(url).spawn().map(|_| ())
    }
    /// Pas d'effets de fenêtre hors de Windows : « aucun » est accepté (rien à retirer).
    pub fn set_effect(_window: &tauri::WebviewWindow, effect: Effect, _dark: bool) -> Result<(), String> {
        match effect {
            Effect::Aucun => Ok(()),
            _ => Err("Les effets de fenêtre (Mica, Acrylique, Flou) n'existent que sous Windows.".to_string()),
        }
    }
}

pub use imp::{choose_default, is_default, open_url, register, set_effect};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noms_des_effets() {
        assert_eq!(Effect::parse("none"), Ok(Effect::Aucun));
        assert_eq!(Effect::parse(""), Ok(Effect::Aucun));
        assert_eq!(Effect::parse("Mica"), Ok(Effect::Mica));
        assert_eq!(Effect::parse("acrylic"), Ok(Effect::Acrylique));
        assert_eq!(Effect::parse("acrylique"), Ok(Effect::Acrylique));
        assert_eq!(Effect::parse(" blur "), Ok(Effect::Flou));
        assert_eq!(Effect::parse("flou"), Ok(Effect::Flou));
        assert!(Effect::parse("arc-en-ciel").unwrap_err().contains("arc-en-ciel"));
    }

    /// La désinstallation (`windows/hooks.nsh`) doit nettoyer exactement les extensions enregistrées.
    #[test]
    fn hooks_nsh_a_jour() {
        let brut = std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/windows/hooks.nsh")).unwrap();
        assert!(brut.starts_with(&[0xEF, 0xBB, 0xBF]), "hooks.nsh doit rester en UTF-8 avec BOM");
        let texte = String::from_utf8(brut).unwrap();
        let nettoyees: Vec<&str> = texte
            .lines()
            .filter_map(|l| l.trim().strip_prefix(r#"DeleteRegValue HKCU "Software\Classes\."#))
            .filter_map(|l| l.split('\\').next())
            .collect();
        assert_eq!(nettoyees, EXTENSIONS, "liste EXTENSIONS différente de windows/hooks.nsh");
    }
}
