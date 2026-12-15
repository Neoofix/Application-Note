//! Intégration à Windows : « Ouvrir avec Notes » pour les fichiers texte
//! et choix de Notes comme application par défaut des .txt.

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

#[cfg(windows)]
mod imp {
    use super::*;
    use winreg::enums::{HKEY_CLASSES_ROOT, HKEY_CURRENT_USER};
    use winreg::RegKey;

    pub fn register() -> io::Result<()> {
        let exe = std::env::current_exe()?;
        let exe = exe.to_string_lossy();
        let command = format!("\"{exe}\" \"%1\"");
        let classes = RegKey::predef(HKEY_CURRENT_USER).create_subkey(r"Software\Classes")?.0;

        let (prog, _) = classes.create_subkey(PROGID)?;
        prog.set_value("", &"Document texte")?;
        prog.create_subkey("DefaultIcon")?.0.set_value("", &format!("\"{exe}\",0"))?;
        prog.create_subkey(r"shell\open\command")?.0.set_value("", &command)?;

        let (app, _) = classes.create_subkey(r"Applications\Notes.exe")?;
        app.set_value("FriendlyAppName", &"Notes")?;
        app.create_subkey(r"shell\open\command")?.0.set_value("", &command)?;
        let (types, _) = app.create_subkey("SupportedTypes")?;
        for ext in EXTENSIONS {
            types.set_value(format!(".{ext}"), &"")?;
            classes
                .create_subkey(format!(r".{ext}\OpenWithProgids"))?
                .0
                .set_value(PROGID, &"")?;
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

    /// Ouvre la fenêtre Windows « Comment voulez-vous ouvrir ce fichier ? ».
    pub fn choose_default() -> io::Result<()> {
        let marker = default_marker();
        std::fs::write(
            &marker,
            "Ce fichier sert seulement à choisir l'application qui ouvre les fichiers .txt.\r\n",
        )?;
        std::process::Command::new("rundll32.exe")
            .arg(format!("shell32.dll,OpenAs_RunDLL {}", marker.display()))
            .spawn()
            .map(|_| ())
    }

    /// Ouvre un lien dans le navigateur par défaut.
    pub fn open_url(url: &str) -> io::Result<()> {
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
            .map(|_| ())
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
}

pub use imp::{choose_default, is_default, open_url, register};

#[cfg(test)]
mod tests {
    use super::*;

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
