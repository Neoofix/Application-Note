//! Fenêtre web séparée, ouverte par les extensions (`notes.browser.open`), par exemple claude.ai.
//!
//! Elle affiche un site comme un navigateur : on s'y connecte à son compte, Notes ne lit rien
//! dedans. Sécurité :
//! - adresses `https://` seulement, jamais `localhost` ni une adresse IP (donc jamais l'interface
//!   de Notes elle-même, servie en local) : vérifié à l'ouverture **et** à chaque navigation ;
//! - aucune commande de Notes n'est accessible depuis cette fenêtre : la capability par défaut
//!   (`capabilities/default.json`) ne vise que la fenêtre `main`, et Tauri refuse toujours les
//!   commandes venant d'une page distante sans capability `remote` ;
//! - les fenêtres que le site veut ouvrir (`window.open`, liens `target="_blank"`) partent dans le
//!   navigateur de l'utilisateur ;
//! - les fichiers glissés sur la fenêtre vont au site, pas à Notes.
//!
//! Une seule fenêtre, réutilisée : rouvrir change simplement l'adresse affichée.

use tauri::webview::{NewWindowResponse, Url};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// Étiquette de la fenêtre web (la fenêtre principale est `main`).
pub const LABEL: &str = "web";

/// Adresse autorisée dans la fenêtre web : https, un vrai nom de domaine (pas d'adresse IP),
/// ni `localhost` ni `*.localhost` (l'interface de Notes est servie sur `tauri.localhost`).
pub fn allowed(url: &Url) -> bool {
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(host) = url.domain() else { return false };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    host.contains('.') && host != "localhost" && !host.ends_with(".localhost")
}

/// Vérifie l'adresse donnée par une extension.
pub fn parse(url: &str) -> Result<Url, String> {
    let url = Url::parse(url.trim()).map_err(|_| "Cette adresse n'est pas valide.".to_string())?;
    if allowed(&url) {
        Ok(url)
    } else {
        Err("Seules les adresses https:// d'un site internet peuvent s'ouvrir dans une fenêtre.".into())
    }
}

/// Titre de la fenêtre : celui demandé (nettoyé, 80 caractères au plus), sinon le nom du site.
pub fn title(asked: Option<&str>, url: &Url) -> String {
    let t: String = asked.unwrap_or("").chars().filter(|c| !c.is_control()).take(80).collect();
    let t = t.trim();
    if t.is_empty() {
        url.domain().unwrap_or("Web").to_string()
    } else {
        t.to_string()
    }
}

/// Ouvre (ou réutilise) la fenêtre web sur `url`.
pub fn open(app: &AppHandle, url: &str, asked_title: Option<&str>) -> Result<(), String> {
    let url = parse(url)?;
    let title = title(asked_title, &url);
    if let Some(w) = app.get_webview_window(LABEL) {
        w.navigate(url).map_err(|e| format!("Impossible d'ouvrir la page : {e}"))?;
        let _ = w.set_title(&title);
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(url))
        .title(title)
        .inner_size(1100.0, 820.0)
        .min_inner_size(420.0, 360.0)
        .center()
        // les fichiers déposés vont au site (ex. joindre un fichier sur claude.ai)
        .disable_drag_drop_handler()
        // jamais d'autre adresse que https (about:blank : page vide inoffensive)
        .on_navigation(|u| allowed(u) || u.as_str() == "about:blank")
        // nouvelles fenêtres du site : dans le navigateur de l'utilisateur
        .on_new_window(|u, _| {
            if allowed(&u) {
                let _ = crate::windows::open_url(u.as_str());
            }
            NewWindowResponse::Deny
        })
        .build()
        .map(|_| ())
        .map_err(|e| format!("Impossible d'ouvrir la fenêtre : {e}"))
}

/// Ferme la fenêtre web si elle est ouverte.
pub fn close(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresses_autorisees() {
        for ok in ["https://claude.ai", "https://claude.ai/new?q=1#x", "https://accounts.google.com/o/oauth2", "https://CLAUDE.AI./"] {
            assert!(parse(ok).is_ok(), "{ok}");
        }
        for non in [
            "http://claude.ai",
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "https://tauri.localhost/",
            "https://localhost:1420",
            "https://Mon.LocalHost/",
            "https://127.0.0.1/",
            "https://[::1]/",
            "https://192.168.1.10/admin",
            "https://intranet/",
            "file:///C:/Windows/win.ini",
            "javascript:alert(1)",
            "data:text/html,<b>x</b>",
            "https://moi:secret@claude.ai/",
            "claude.ai",
            "",
        ] {
            assert!(parse(non).is_err(), "{non} devrait être refusée");
        }
        assert!(!allowed(&Url::parse("about:blank").unwrap()));
    }

    #[test]
    fn titre_de_la_fenetre() {
        let u = parse("https://claude.ai/new").unwrap();
        assert_eq!(title(None, &u), "claude.ai");
        assert_eq!(title(Some("  "), &u), "claude.ai");
        assert_eq!(title(Some("Claude\n— claude.ai"), &u), "Claude— claude.ai");
        assert_eq!(title(Some(&"x".repeat(200)), &u).chars().count(), 80);
    }
}
