//! Zones de Notes dans une fenêtre à part (barre latérale, console, panneau), comme dans Visual Studio.
//!
//! L'interface appelle `window.open("about:blank#side,x,y,largeur,hauteur")` (`src/fenetres.js`) : la
//! fenêtre créée ici partage le moteur de la fenêtre principale (`window_features`), qui y déplace
//! ses propres éléments. Rien d'autre ne s'y charge : toute autre adresse est refusée (un lien https
//! part dans le navigateur), et aucune capability ne vise ces fenêtres.
//!
//! Position en pixels de l'écran, ou `souris` ; taille en pixels « logiques ». Pas de barre de titre :
//! on prend l'en-tête de la zone (`zone_drag` suit la souris, même au-dessus de la fenêtre principale).

use std::sync::Mutex;

use serde::Serialize;
use tauri::webview::{NewWindowFeatures, NewWindowResponse, Url};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry};

/// Zones qui peuvent avoir leur fenêtre, et son titre.
const ZONES: [(&str, &str); 4] =
    [("side", "Notes : barre latérale"), ("con", "Notes : console"), ("panel", "Notes : panneau"), ("pres", "Notes : vue de l'orateur")];
const PREFIX: &str = "zone-";

/// Écart entre la souris et le coin de la fenêtre qu'on déplace.
static GRAB: Mutex<(f64, f64)> = Mutex::new((0.0, 0.0));
/// Zoom de l'interface (`ui_zoom`) : le même dans toutes les fenêtres.
static ZOOM: Mutex<f64> = Mutex::new(1.0);

/// Fenêtre demandée par l'interface.
#[derive(Debug, PartialEq)]
struct Ask {
    zone: &'static str,
    title: &'static str,
    /// `None` : sous la souris
    at: Option<(i32, i32)>,
    size: (f64, f64),
}

/// Lit `about:blank#side,souris,300,600` ou `about:blank#con,120,-40,600,240`.
fn parse(url: &Url) -> Option<Ask> {
    if url.scheme() != "about" || url.path() != "blank" {
        return None;
    }
    let mut it = url.fragment()?.split(',');
    let id = it.next()?;
    let &(zone, title) = ZONES.iter().find(|(z, _)| *z == id)?;
    let first = it.next()?;
    let at = if first == "souris" { None } else { Some((first.parse().ok()?, it.next()?.parse().ok()?)) };
    let (w, h): (f64, f64) = (it.next()?.parse().ok()?, it.next()?.parse().ok()?);
    if it.next().is_some() || !w.is_finite() || !h.is_finite() {
        return None;
    }
    Some(Ask { zone, title, at, size: (w.clamp(180.0, 4000.0), h.clamp(100.0, 4000.0)) })
}

/// Zone d'une fenêtre d'après son étiquette (`zone-side` → `side`).
pub fn zone_of(label: &str) -> Option<&'static str> {
    let id = label.strip_prefix(PREFIX)?;
    ZONES.iter().find(|(z, _)| *z == id).map(|(z, _)| *z)
}

fn windows(app: &AppHandle) -> impl Iterator<Item = WebviewWindow> + '_ {
    ZONES.iter().filter_map(|(z, _)| app.get_webview_window(&format!("{PREFIX}{z}")))
}

/// Le haut de la fenêtre est-il sur un des écrans branchés ? (`screens` : x, y, largeur, hauteur)
pub fn on_screen(x: i32, y: i32, width: u32, screens: &[(i32, i32, u32, u32)]) -> bool {
    screens.iter().any(|&(sx, sy, sw, sh)| x + 100 < sx + sw as i32 && x + width as i32 - 100 > sx && y >= sy - 10 && y + 40 < sy + sh as i32)
}

pub fn screens(w: &WebviewWindow) -> Vec<(i32, i32, u32, u32)> {
    let list = w.available_monitors().unwrap_or_default();
    list.iter().map(|m| (m.position().x, m.position().y, m.size().width, m.size().height)).collect()
}

/// `window.open` dans la fenêtre principale.
pub fn on_new_window(app: &AppHandle, url: Url, features: NewWindowFeatures) -> NewWindowResponse<Wry> {
    if let Some(ask) = crate::mini::parse(&url) {
        return crate::mini::open(app, &ask, features).map_or(NewWindowResponse::Deny, |window| NewWindowResponse::Create { window });
    }
    let Some(ask) = parse(&url) else {
        if url.scheme() == "https" || url.scheme() == "http" {
            let _ = crate::windows::open_url(url.as_str());
        }
        return NewWindowResponse::Deny;
    };
    match open(app, &ask, features) {
        Ok(window) => NewWindowResponse::Create { window },
        Err(e) => {
            eprintln!("fenêtre « {} » : {e}", ask.zone);
            NewWindowResponse::Deny
        }
    }
}

/// Fenêtre vide et cachée, sans barre de titre, remplie par la page principale (aussi `mini.rs`).
pub fn blank<'a>(app: &'a AppHandle, label: &str, features: NewWindowFeatures) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::External("about:blank".parse().expect("adresse fixe")))
        .window_features(features)
        // rien d'autre ne s'affiche jamais dans cette fenêtre
        .on_navigation(|u| u.scheme() == "about")
        .on_new_window(|u, _| {
            if u.scheme() == "https" || u.scheme() == "http" {
                let _ = crate::windows::open_url(u.as_str());
            }
            NewWindowResponse::Deny
        })
        .decorations(false)
        .visible(false)
}

fn open(app: &AppHandle, ask: &Ask, features: NewWindowFeatures) -> tauri::Result<WebviewWindow> {
    let label = format!("{PREFIX}{}", ask.zone);
    let main = app.get_webview_window("main").ok_or(tauri::Error::WindowNotFound)?;
    if app.get_webview_window(&label).is_some() {
        return Err(tauri::Error::WindowLabelAlreadyExists(label));
    }
    let b = blank(app, &label, features).title(ask.title).inner_size(ask.size.0, ask.size.1).min_inner_size(180.0, 100.0).resizable(true);
    // reste devant Notes et se réduit avec elle
    #[cfg(windows)]
    let b = b.owner(&main)?;
    #[cfg(target_os = "linux")]
    let b = b.transient_for(&main)?;
    let w = b.build()?;
    let scale = main.scale_factor().unwrap_or(1.0);
    let width = (ask.size.0 * scale) as u32;
    let at = ask.at.filter(|&(x, y)| on_screen(x, y, width, &screens(&main))).or_else(|| {
        let c = app.cursor_position().ok()?;
        Some(((c.x - 60.0 * scale) as i32, (c.y - 18.0 * scale) as i32))
    });
    if let Some((x, y)) = at {
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
    let _ = w.set_zoom(zoom());
    Ok(w)
}

pub fn zoom() -> f64 {
    *ZOOM.lock().unwrap_or_else(|e| e.into_inner())
}

/// Même zoom partout (`ui_zoom`).
pub fn zoom_all(app: &AppHandle, zoom: f64) {
    *ZOOM.lock().unwrap_or_else(|e| e.into_inner()) = zoom;
    windows(app).for_each(|w| drop(w.set_zoom(zoom)));
}

/// La fenêtre principale part dans la zone de notification, ou en revient.
pub fn show_all(app: &AppHandle, visible: bool) {
    windows(app).for_each(|w| drop(if visible { w.show() } else { w.hide() }));
}

pub fn close_all(app: &AppHandle) {
    windows(app).for_each(|w| drop(w.destroy()));
    crate::mini::close_all(app);
}

/// Place d'une fenêtre, retenue par l'interface (`zone-place`).
#[derive(Clone, Serialize)]
struct Place {
    zone: &'static str,
    x: i32,
    y: i32,
    w: f64,
    h: f64,
}

/// Évènements d'une fenêtre de zone. Fermée (Alt+F4…) : l'interface remet d'abord la zone dans Notes.
pub fn on_event(window: &tauri::Window, zone: &'static str, event: &WindowEvent) {
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = window.emit_to("main", "zone-close", zone);
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => tell_place(window, zone),
        _ => {}
    }
}

fn tell_place(window: &tauri::Window, zone: &'static str) {
    if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(false) {
        return;
    }
    if let (Ok(p), Ok(s)) = (window.outer_position(), window.inner_size()) {
        let s = s.to_logical::<f64>(window.scale_factor().unwrap_or(1.0));
        let _ = window.emit_to("main", "zone-place", Place { zone, x: p.x, y: p.y, w: s.width.round(), h: s.height.round() });
    }
}

fn find(app: &AppHandle, zone: &str) -> Result<WebviewWindow, String> {
    // `zone_drag` déplace aussi une petite fenêtre (`mini.rs`)
    let label = if crate::mini::is_mini(zone) { zone.to_string() } else { format!("{PREFIX}{zone}") };
    app.get_webview_window(&label).filter(|w| zone_of(w.label()).is_some() || crate::mini::is_mini(w.label())).ok_or_else(|| "Cette fenêtre est fermée.".to_string())
}

/// Les vraies fenêtres sont-elles possibles ? Pas sous Wayland, qui ne laisse ni placer une fenêtre
/// ni suivre la souris : la zone flotte alors dans Notes.
#[tauri::command]
pub fn zone_ready() -> bool {
    !cfg!(target_os = "linux") || std::env::var_os("WAYLAND_DISPLAY").is_none() || std::env::var("GDK_BACKEND").is_ok_and(|b| b == "x11")
}

/// Affiche la fenêtre, une fois la zone déplacée dedans.
#[tauri::command]
pub fn zone_show(app: AppHandle, zone: String, focus: bool) -> Result<(), String> {
    let w = find(&app, &zone)?;
    w.show().map_err(|e| e.to_string())?;
    if focus {
        let _ = w.set_focus();
    }
    if let Some(z) = zone_of(w.label()) {
        tell_place(&w.as_ref().window(), z); // retenue même si on ne la bouge pas
    }
    Ok(())
}

#[tauri::command]
pub fn zone_close(app: AppHandle, zone: String) {
    if let Ok(w) = find(&app, &zone) {
        let _ = w.destroy();
    }
}

/// Pose la fenêtre à cette place, si l'écran est toujours branché (changement d'espace de travail).
#[tauri::command]
pub fn zone_move(app: AppHandle, zone: String, x: i32, y: i32, w: f64, h: f64) -> Result<(), String> {
    let win = find(&app, &zone)?;
    if !w.is_finite() || !h.is_finite() {
        return Err("Taille de fenêtre invalide.".into());
    }
    let size = tauri::LogicalSize::new(w.clamp(180.0, 4000.0), h.clamp(100.0, 4000.0));
    win.set_size(size).map_err(|e| e.to_string())?;
    if on_screen(x, y, (size.width * win.scale_factor().unwrap_or(1.0)) as u32, &screens(&win)) {
        win.set_position(PhysicalPosition::new(x, y)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Ferme les fenêtres restées ouvertes (interface rechargée).
#[tauri::command]
pub fn zone_close_all(app: AppHandle) {
    close_all(&app);
}

/// Une fenêtre de dialogue s'ouvre dans la fenêtre principale : elle passe devant.
#[tauri::command]
pub fn zone_focus_main(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Souris par rapport à la fenêtre principale (pixels « logiques »).
#[derive(Serialize)]
pub struct Pointer {
    x: f64,
    y: f64,
    inside: bool,
}

/// Déplace la fenêtre avec la souris ; `start` : on vient de la prendre. Dit où est la souris dans
/// la fenêtre principale, pour montrer les places possibles.
#[tauri::command]
pub fn zone_drag(app: AppHandle, zone: String, start: bool) -> Result<Pointer, String> {
    let err = |e: tauri::Error| e.to_string();
    let w = find(&app, &zone)?;
    let c = app.cursor_position().map_err(err)?;
    let mut grab = GRAB.lock().unwrap_or_else(|e| e.into_inner());
    if start {
        let p = w.outer_position().map_err(err)?;
        *grab = (c.x - f64::from(p.x), c.y - f64::from(p.y));
    } else {
        let _ = w.set_position(PhysicalPosition::new((c.x - grab.0).round() as i32, (c.y - grab.1).round() as i32));
    }
    let main = app.get_webview_window("main").ok_or("fenêtre principale fermée")?;
    let (o, s) = (main.inner_position().map_err(err)?, main.inner_size().map_err(err)?);
    let scale = main.scale_factor().unwrap_or(1.0);
    let (x, y) = (c.x - f64::from(o.x), c.y - f64::from(o.y));
    let seen = main.is_visible().unwrap_or(true) && !main.is_minimized().unwrap_or(false);
    let inside = seen && x >= 0.0 && y >= 0.0 && x < f64::from(s.width) && y < f64::from(s.height);
    Ok(Pointer { x: x / scale, y: y / scale, inside })
}

/* ---------- présentation (src/presentation.js) ---------- */

/// Place de la fenêtre principale (et agrandie ou non) avant le plein écran, pour `zone_unswap`.
static BEFORE: Mutex<Option<(PhysicalPosition<i32>, bool)>> = Mutex::new(None);

/// Appelé juste avant de passer en plein écran.
pub fn remember_place(main: &WebviewWindow) {
    if !main.is_fullscreen().unwrap_or(false) {
        *BEFORE.lock().unwrap_or_else(|e| e.into_inner()) = main.outer_position().ok().map(|p| (p, main.is_maximized().unwrap_or(false)));
    }
}

/// Échange les écrans : les diapositives (fenêtre principale, plein écran) vont sur l'écran de la
/// fenêtre `zone` (ou sur un autre), et elle prend leur place.
#[tauri::command(async)]
pub fn zone_swap(app: AppHandle, zone: String) -> Result<(), String> {
    let err = |e: tauri::Error| e.to_string();
    let w = find(&app, &zone)?;
    let main = app.get_webview_window("main").ok_or("fenêtre principale fermée")?;
    let here = *main.current_monitor().map_err(err)?.ok_or("Écran introuvable.")?.position();
    let at = w.current_monitor().map_err(err)?.map(|m| *m.position());
    let others = main.available_monitors().map_err(err)?.into_iter().map(|m| *m.position());
    let there = at.into_iter().chain(others).find(|p| *p != here).ok_or("Un seul écran est branché.")?;
    main.set_fullscreen(false).map_err(err)?;
    // agrandie : elle ne changerait pas d'écran
    if BEFORE.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert((here, false)).1 {
        let _ = main.unmaximize();
    }
    main.set_position(PhysicalPosition::new(there.x + 40, there.y + 40)).map_err(err)?;
    main.set_fullscreen(true).map_err(err)?;
    w.set_position(PhysicalPosition::new(here.x + 60, here.y + 60)).map_err(err)
}

/// Fin de la présentation : la fenêtre principale revient où elle était avant `zone_swap`.
#[tauri::command(async)]
pub fn zone_unswap(app: AppHandle) {
    let before = BEFORE.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let (Some((place, big)), Some(main)) = (before, app.get_webview_window("main")) {
        let _ = main.set_fullscreen(false);
        let _ = main.set_position(place);
        if big {
            let _ = main.maximize();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresse_d_une_zone() {
        let p = |u: &str| parse(&Url::parse(u).unwrap());
        let a = p("about:blank#side,120,-40,300,600").unwrap();
        assert_eq!((a.zone, a.at, a.size), ("side", Some((120, -40)), (300.0, 600.0)));
        assert_eq!(p("about:blank#con,souris,600,240").unwrap().at, None);
        // taille ramenée dans les limites
        assert_eq!(p("about:blank#panel,souris,1,99999").unwrap().size, (180.0, 4000.0));
        for non in [
            "about:blank",
            "about:blank#main,souris,300,300",
            "about:blank#side",
            "about:blank#side,1,2,3",
            "about:blank#side,1,2,3,4,5",
            "about:blank#side,souris,NaN,300",
            "about:blank#side,souris,inf,300",
            "about:srcdoc#side,souris,300,300",
            "https://exemple.fr/#side,souris,300,300",
        ] {
            assert!(p(non).is_none(), "{non}");
        }
        assert_eq!(p("about:blank#pres,1980,60,1100,700").unwrap().zone, "pres");
        assert_eq!(zone_of("zone-con"), Some("con"));
        assert_eq!(zone_of("zone-main"), None);
        assert_eq!(zone_of("main"), None);
    }

    #[test]
    fn fenetre_sur_un_ecran_branche() {
        let ecrans = [(0, 0, 1920, 1080), (1920, 0, 2560, 1440)];
        assert!(on_screen(100, 100, 300, &ecrans));
        assert!(on_screen(2500, 900, 300, &ecrans));
        assert!(!on_screen(2500, 900, 300, &ecrans[..1])); // deuxième écran débranché
        assert!(!on_screen(-900, 100, 300, &ecrans));
        assert!(!on_screen(100, 1070, 300, &ecrans));
    }
}
