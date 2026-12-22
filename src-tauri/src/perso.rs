//! Personnalisation (interface : `src/perso.js`) : taille de l'interface et fichier de réglages.
//!
//! La taille de l'interface est le zoom de la webview (comme Ctrl + + dans un navigateur) et pas
//! un `zoom` CSS : toute la page le subit d'un bloc, donc les positions (menus, bulles, glisser,
//! tutoriel) restent justes sans rien changer ailleurs.

use std::path::Path;

/// Place à garder pour l'interface, en pixels CSS : en dessous, l'agrandissement est réduit
/// (petite fenêtre) pour que rien ne soit coupé.
const MIN_W: f64 = 760.0;
const MIN_H: f64 = 480.0;
/// Un fichier de réglages fait quelques Ko.
const MAX_PREFS: u64 = 512 * 1024;

/// Zoom à appliquer pour la taille voulue (0,8 à 1,4) dans une fenêtre de `w` × `h` pixels logiques.
pub fn fit_zoom(wanted: f64, w: f64, h: f64) -> f64 {
    let z = if wanted.is_finite() { wanted.clamp(0.8, 1.4) } else { 1.0 };
    let room = (w / MIN_W).min(h / MIN_H).max(1.0);
    (z.min(room) * 100.0).round() / 100.0
}

/// Vérifie que le texte est bien un objet JSON de taille raisonnable (le détail est contrôlé,
/// champ par champ, par l'interface).
pub fn check_prefs(text: &str) -> Result<(), String> {
    if text.len() as u64 > MAX_PREFS {
        return Err("Ce fichier est trop gros pour être un fichier de réglages de Notes.".into());
    }
    match serde_json::from_str::<serde_json::Value>(text) {
        Ok(serde_json::Value::Object(_)) => Ok(()),
        _ => Err("Ce n'est pas un fichier de réglages de Notes.".into()),
    }
}

/// Lit un fichier de réglages (UTF-8, avec ou sans BOM).
pub fn read_prefs(path: &Path) -> Result<String, String> {
    let size = std::fs::metadata(path).map_err(|e| format!("Impossible de lire le fichier : {e}"))?.len();
    if size > MAX_PREFS {
        return Err("Ce fichier est trop gros pour être un fichier de réglages de Notes.".into());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Impossible de lire le fichier : {e}"))?;
    let text = String::from_utf8(bytes).map_err(|_| "Ce n'est pas un fichier de réglages de Notes.".to_string())?;
    let text = text.trim_start_matches('\u{feff}').to_string();
    check_prefs(&text)?;
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zoom_garde_la_place() {
        assert_eq!(fit_zoom(1.0, 1220.0, 800.0), 1.0);
        assert_eq!(fit_zoom(1.4, 1220.0, 800.0), 1.4);
        assert_eq!(fit_zoom(0.8, 780.0, 500.0), 0.8);
        // petite fenêtre : agrandissement réduit, jamais en dessous de 100 %
        assert_eq!(fit_zoom(1.4, 912.0, 800.0), 1.2);
        assert_eq!(fit_zoom(1.4, 780.0, 500.0), 1.03);
        assert_eq!(fit_zoom(1.2, 300.0, 200.0), 1.0);
        // valeurs folles
        assert_eq!(fit_zoom(9.0, 3000.0, 2000.0), 1.4);
        assert_eq!(fit_zoom(-1.0, 3000.0, 2000.0), 0.8);
        assert_eq!(fit_zoom(f64::NAN, 3000.0, 2000.0), 1.0);
    }

    #[test]
    fn fichier_de_reglages() {
        assert!(check_prefs("{\"type\":\"reglages\"}").is_ok());
        assert!(check_prefs("[1]").is_err());
        assert!(check_prefs("pas du json").is_err());
        assert!(check_prefs(&format!("{{\"a\":\"{}\"}}", "x".repeat(600 * 1024))).is_err());
        let p = std::env::temp_dir().join(format!("notes-reglages-{}.json", std::process::id()));
        std::fs::write(&p, "\u{feff}{\"perso\":{}}").unwrap();
        assert_eq!(read_prefs(&p).unwrap(), "{\"perso\":{}}");
        std::fs::write(&p, [0xff, 0xfe, 0x00]).unwrap();
        assert!(read_prefs(&p).is_err());
        std::fs::remove_file(&p).unwrap();
        assert!(read_prefs(&p).is_err());
    }
}
