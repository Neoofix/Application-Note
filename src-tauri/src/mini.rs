//! Petites fenêtres et raccourcis « partout » des extensions (`src/mini.js`, ex. « Note éclair »).
//!
//! **Petite fenêtre** : créée par `window.open("about:blank#mini-<extension>,largeur,hauteur")` comme les
//! zones à part (`fenetres.rs`) et remplie par la page principale, mais toujours au premier plan, sans
//! lien avec la fenêtre principale (elle s'affiche même si celle-ci est réduite ou cachée) et absente de
//! la barre des tâches. Elle est préparée cachée, puis montrée d'un coup sur l'écran de la souris.
//! En la cachant, le clavier revient au logiciel d'avant (`front`).
//!
//! **Raccourci partout** : `tauri-plugin-global-shortcut`, chargé au premier raccourci demandé et appelé
//! d'ici seulement (aucune permission pour l'interface). Rien n'est gardé dans le système : le raccourci
//! n'existe que pendant que Notes tourne.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use tauri::webview::{NewWindowFeatures, Url};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition, WebviewWindow, WindowEvent};
use tauri_plugin_global_shortcut::{Code, Error as KeyError, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::fenetres;

const PREFIX: &str = "mini-";

fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/* ------------------------------ petites fenêtres ------------------------------ */

/// Étiquette d'une petite fenêtre : `mini-` puis lettres, chiffres, « - » et « _ ».
pub fn is_mini(label: &str) -> bool {
    label.strip_prefix(PREFIX).is_some_and(|id| !id.is_empty() && id.len() <= 80 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
}

/// Lit `about:blank#mini-neoofix-eclair,460,150`.
pub fn parse(url: &Url) -> Option<(String, f64, f64)> {
    if url.scheme() != "about" || url.path() != "blank" {
        return None;
    }
    let mut it = url.fragment()?.split(',');
    let label = it.next().filter(|l| is_mini(l))?.to_string();
    let (w, h): (f64, f64) = (it.next()?.parse().ok()?, it.next()?.parse().ok()?);
    (it.next().is_none() && w.is_finite() && h.is_finite()).then(|| (label, limit(w), limit(h)))
}

fn limit(x: f64) -> f64 {
    if x.is_finite() { x.clamp(60.0, 1600.0) } else { 300.0 }
}

/// Crée la fenêtre, cachée : `mini_show` la montre.
pub fn open(app: &AppHandle, (label, w, h): &(String, f64, f64), features: NewWindowFeatures) -> tauri::Result<WebviewWindow> {
    if let Some(old) = app.get_webview_window(label) {
        // interface rechargée : l'ancienne ne sert plus
        let _ = old.destroy();
        return Err(tauri::Error::WindowLabelAlreadyExists(label.clone()));
    }
    fenetres::blank(app, label, features)
        .title("Notes : petite fenêtre")
        .inner_size(*w, *h)
        .always_on_top(true)
        .skip_taskbar(true)
        // sur tous les bureaux : l'ouvrir ne fait pas changer de bureau
        .visible_on_all_workspaces(true)
        .maximizable(false)
        .minimizable(false)
        // préparée sans prendre le clavier ; sous Linux, GTK la croirait ensuite toujours sans clavier
        .focused(cfg!(target_os = "linux"))
        .build()
}

pub fn close_all(app: &AppHandle) {
    app.webview_windows().values().filter(|w| is_mini(w.label())).for_each(|w| drop(w.destroy()));
}

/// Alt+F4 : l'interface cache la fenêtre, le texte est gardé.
pub fn on_event(window: &tauri::Window, event: &WindowEvent) {
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = window.emit_to("main", "mini-close", window.label());
        }
        // on est passé à un autre logiciel : c'est à lui qu'on reviendra
        WindowEvent::Focused(false) => front::remember(window.app_handle()),
        _ => {}
    }
}

fn find(app: &AppHandle, id: &str) -> Result<WebviewWindow, String> {
    Some(id).filter(|i| is_mini(i)).and_then(|i| app.get_webview_window(i)).ok_or_else(|| "Cette fenêtre est fermée.".to_string())
}

/// Zone utile d'un écran : x, y, largeur, hauteur (pixels de l'écran).
type Area = (i32, i32, u32, u32);

fn area(m: &Monitor) -> Area {
    let a = m.work_area();
    if a.size.width > 0 && a.size.height > 0 {
        (a.position.x, a.position.y, a.size.width, a.size.height)
    } else {
        (m.position().x, m.position().y, m.size().width, m.size().height)
    }
}

/// Coin de la fenêtre dans l'écran, sans jamais dépasser. `place` : part de la largeur et de la hauteur
/// de l'écran (0 à 1), retenue quand on déplace la fenêtre ; sinon au milieu, dans le haut de l'écran.
fn corner((ax, ay, aw, ah): Area, (w, h): (f64, f64), place: Option<(f64, f64)>) -> (i32, i32) {
    let (fw, fh) = (f64::from(aw), f64::from(ah));
    let (x, y) = match place {
        Some((x, y)) if x.is_finite() && y.is_finite() => (x * fw, y * fh),
        _ => ((fw - w) / 2.0, fh * 0.22),
    };
    let (x, y) = (x.clamp(0.0, (fw - w).max(0.0)), y.clamp(0.0, (fh - h).max(0.0)));
    (ax + x.round() as i32, ay + y.round() as i32)
}

/// Écran où se trouve ce point (sinon le premier).
fn screen_at(w: &WebviewWindow, x: f64, y: f64) -> Option<Monitor> {
    let mut list = w.available_monitors().ok()?;
    let inside = |m: &Monitor| {
        let (p, s) = (m.position(), m.size());
        x >= f64::from(p.x) && y >= f64::from(p.y) && x < f64::from(p.x) + f64::from(s.width) && y < f64::from(p.y) + f64::from(s.height)
    };
    let i = list.iter().position(inside).unwrap_or(0);
    (i < list.len()).then(|| list.swap_remove(i))
}

/// Montre la fenêtre sur l'écran de la souris, devant tout, prête à taper.
#[tauri::command]
pub fn mini_show(app: AppHandle, id: String, title: String, width: f64, height: f64, place: Option<(f64, f64)>) -> Result<(), String> {
    let w = find(&app, &id)?;
    if !w.is_visible().unwrap_or(false) {
        front::remember(&app);
        let zoom = fenetres::zoom();
        let _ = w.set_zoom(zoom);
        let _ = w.set_title(&title);
        let size = LogicalSize::new(limit(width) * zoom, limit(height) * zoom);
        let _ = w.set_size(size);
        let mouse = app.cursor_position().map(|c| (c.x, c.y)).unwrap_or_default();
        if let Some(m) = screen_at(&w, mouse.0, mouse.1) {
            let k = m.scale_factor();
            let (x, y) = corner(area(&m), (size.width * k, size.height * k), place);
            let _ = w.set_position(PhysicalPosition::new(x, y));
        }
        // écran d'une autre échelle : la taille a pu changer en route
        let _ = w.set_size(size);
        w.show().map_err(|e| e.to_string())?;
        let _ = w.set_always_on_top(true);
        let _ = w.set_skip_taskbar(true);
    }
    // Linux : `show` n'est fait qu'un peu plus tard, et `set_focus` ne vaut rien sur une fenêtre cachée
    #[cfg(target_os = "linux")]
    if let Ok(g) = w.gtk_window() {
        use gtk::prelude::{GtkWindowExt, WidgetExt};
        g.show_all();
        g.present();
    }
    let _ = w.set_focus();
    // le clavier va au texte, pas seulement au cadre de la fenêtre
    let _ = w.as_ref().set_focus();
    Ok(())
}

/// Nouvelle hauteur (le texte s'allonge) ; la fenêtre remonte si elle dépassait de l'écran.
#[tauri::command]
pub fn mini_size(app: AppHandle, id: String, width: f64, height: f64) -> Result<(), String> {
    let w = find(&app, &id)?;
    let zoom = fenetres::zoom();
    let size = LogicalSize::new(limit(width) * zoom, limit(height) * zoom);
    w.set_size(size).map_err(|e| e.to_string())?;
    if let (Ok(p), Ok(k)) = (w.outer_position(), w.scale_factor()) {
        if let Some(m) = screen_at(&w, f64::from(p.x), f64::from(p.y)) {
            let (_, ay, _, ah) = area(&m);
            let top = (ay + ah as i32 - (size.height * k).round() as i32).max(ay);
            if p.y > top {
                let _ = w.set_position(PhysicalPosition::new(p.x, top));
            }
        }
    }
    Ok(())
}

/// Place de la fenêtre sur son écran, en parts de sa largeur et de sa hauteur (voir `corner`).
#[tauri::command]
pub fn mini_place(app: AppHandle, id: String) -> Option<(f64, f64)> {
    let w = find(&app, &id).ok()?;
    let (p, s) = (w.outer_position().ok()?, w.outer_size().ok()?);
    let (ax, ay, aw, ah) = area(&screen_at(&w, f64::from(p.x) + f64::from(s.width) / 2.0, f64::from(p.y) + 10.0)?);
    let part = |v: i32, len: u32| (f64::from(v) / f64::from(len.max(1))).clamp(0.0, 1.0);
    Some((part(p.x - ax, aw), part(p.y - ay, ah)))
}

/// Cache la fenêtre et rend le clavier au logiciel d'avant.
#[tauri::command]
pub fn mini_hide(app: AppHandle, id: String) {
    if let Ok(w) = find(&app, &id) {
        if w.is_visible().unwrap_or(false) {
            front::give_back(&w);
            let _ = w.hide();
        }
    }
}

#[tauri::command]
pub fn mini_close(app: AppHandle, id: String) {
    mini_hide(app.clone(), id.clone());
    if let Ok(w) = find(&app, &id) {
        let _ = w.destroy();
    }
}

/// Le logiciel qui avait le clavier avant la petite fenêtre : `remember` le note, `give_back` y
/// revient. Sous Linux, le gestionnaire de fenêtres le fait tout seul.
mod front {
    #[cfg(any(windows, target_os = "macos"))]
    use super::held;
    #[cfg(windows)]
    use tauri::Manager;
    use tauri::{AppHandle, WebviewWindow};

    #[cfg(any(windows, target_os = "macos"))]
    static BEFORE: std::sync::Mutex<isize> = std::sync::Mutex::new(0);

    #[cfg(windows)]
    pub fn remember(app: &AppHandle) {
        use windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
        // SAFETY : simple lecture
        let h = unsafe { GetForegroundWindow() } as isize;
        let mini = |w: &WebviewWindow| super::is_mini(w.label()) && w.hwnd().is_ok_and(|x| x.0 as isize == h);
        if h != 0 && !app.webview_windows().values().any(mini) {
            *held(&BEFORE) = h;
        }
    }
    #[cfg(windows)]
    pub fn give_back(w: &WebviewWindow) {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, IsIconic, IsWindowVisible, SetForegroundWindow};
        let h = std::mem::take(&mut *held(&BEFORE)) as windows_sys::Win32::Foundation::HWND;
        // SAFETY : une fenêtre fermée entre-temps donne zéro partout
        unsafe {
            let here = w.hwnd().is_ok_and(|x| x.0 as isize == GetForegroundWindow() as isize);
            if here && IsWindowVisible(h) != 0 && IsIconic(h) == 0 {
                SetForegroundWindow(h);
            }
        }
    }

    #[cfg(target_os = "macos")]
    pub fn remember(_: &AppHandle) {
        let front = objc2_app_kit::NSWorkspace::sharedWorkspace().frontmostApplication();
        if let Some(pid) = front.map(|a| a.processIdentifier()) {
            // Notes elle-même : rien à faire en fermant
            *held(&BEFORE) = if pid == std::process::id() as i32 { 0 } else { pid as isize };
        }
    }
    #[cfg(target_os = "macos")]
    pub fn give_back(w: &WebviewWindow) {
        use objc2_app_kit::{NSApplicationActivationOptions, NSRunningApplication};
        let pid = std::mem::take(&mut *held(&BEFORE)) as i32;
        if pid > 0 && w.is_focused().unwrap_or(true) {
            if let Some(a) = NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
                a.activateWithOptions(NSApplicationActivationOptions::empty());
            }
        }
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    pub fn remember(_: &AppHandle) {}
    #[cfg(not(any(windows, target_os = "macos")))]
    pub fn give_back(_: &WebviewWindow) {}
}

/* ------------------------------ raccourcis partout ------------------------------ */

/// Raccourcis enregistrés dans le système : nom donné par l'interface -> combinaison.
static KEYS: Mutex<Option<HashMap<String, Shortcut>>> = Mutex::new(None);

/// « alt+shift+n » (écrit par `pkParse`) -> combinaison du système.
fn shortcut(combo: &str) -> Option<Shortcut> {
    let mut mods = Modifiers::empty();
    let mut parts: Vec<&str> = combo.split('+').collect();
    let key = parts.pop()?;
    for m in parts {
        mods |= match m {
            // « Ctrl » de Notes = Cmd sur un Mac
            "ctrl" if cfg!(target_os = "macos") => Modifiers::SUPER,
            "ctrl" => Modifiers::CONTROL,
            "alt" => Modifiers::ALT,
            "shift" => Modifiers::SHIFT,
            _ => return None,
        };
    }
    // lettres et chiffres : le caractère (et non la place) sous Windows et Linux, donc bon en AZERTY
    let name = match key {
        "space" => "Space".to_string(),
        "insert" | "delete" | "home" | "end" => key[..1].to_uppercase() + &key[1..],
        "pageup" => "PageUp".into(),
        "pagedown" => "PageDown".into(),
        "arrowup" => "ArrowUp".into(),
        "arrowdown" => "ArrowDown".into(),
        "arrowleft" => "ArrowLeft".into(),
        "arrowright" => "ArrowRight".into(),
        k if k.len() == 1 && k.as_bytes()[0].is_ascii_lowercase() => format!("Key{}", k.to_uppercase()),
        k if k.len() == 1 && k.as_bytes()[0].is_ascii_digit() => format!("Digit{k}"),
        k if k.strip_prefix('f').and_then(|n| n.parse::<u8>().ok()).is_some_and(|n| (1..=24).contains(&n)) => k.to_uppercase(),
        _ => return None,
    };
    let code: Code = name.parse().ok()?;
    (!mods.is_empty()).then(|| Shortcut::new(Some(mods), code))
}

/// Pourquoi le raccourci est refusé, en mots simples.
fn refused(e: &KeyError) -> String {
    let t = e.to_string();
    // Windows : 1409 = déjà pris ; X11 : « already registered »
    if t.contains("already registered") || t.contains("1409") {
        "Ce raccourci est déjà pris par un autre logiciel : choisis-en un autre.".into()
    } else {
        format!("L'ordinateur a refusé ce raccourci : choisis-en un autre. ({t})")
    }
}

/// Les raccourcis partout sont-ils possibles ? Pas sous Wayland, qui les interdit aux applications.
fn possible() -> bool {
    !cfg!(target_os = "linux") || (fenetres::zone_ready() && std::env::var_os("DISPLAY").is_some())
}

fn release(app: &AppHandle, key: Shortcut) {
    let _ = app.global_shortcut().unregister(key);
    // X11 : la bibliothèque garde sa demande de côté, elle ne part qu'avec la suivante
    #[cfg(target_os = "linux")]
    let _ = app.global_shortcut().unregister(key);
}

/// Enregistre (ou change) le raccourci `id`. L'ancien n'est retiré que si le nouveau est accepté.
/// Quand on l'utilise : évènement `hotkey`, avec cet `id`. Dans le fil de la fenêtre : c'est lui qui
/// reçoit les raccourcis de Windows et de macOS.
#[tauri::command]
pub fn hotkey_set(app: AppHandle, id: String, combo: String) -> Result<(), String> {
    let new = shortcut(&combo).ok_or("Cette combinaison ne peut pas servir partout : prends Ctrl, Alt ou Maj avec une lettre, un chiffre ou une touche F1 à F12.")?;
    if !possible() {
        return Err("Linux avec Wayland ne permet pas les raccourcis partout. Utilise le bouton ou la palette de Notes, ou une session « X11 ».".into());
    }
    let mut keys = held(&KEYS);
    if keys.is_none() {
        // premier raccourci demandé : rien ne tourne avant
        app.plugin(tauri_plugin_global_shortcut::Builder::new().build()).map_err(|e| e.to_string())?;
    }
    let keys = keys.get_or_insert_with(HashMap::new);
    if keys.get(&id) == Some(&new) {
        return Ok(());
    }
    if keys.values().any(|k| *k == new) {
        return Err("Ce raccourci sert déjà à une autre extension : choisis-en un autre.".into());
    }
    let name = id.clone();
    app.global_shortcut()
        .on_shortcut(new, move |app, _, e| {
            if e.state == ShortcutState::Pressed {
                let _ = app.emit_to("main", "hotkey", &name);
            }
        })
        .map_err(|e| refused(&e))?;
    if let Some(old) = keys.insert(id, new) {
        release(&app, old);
    }
    Ok(())
}

/// Rend le raccourci au système.
#[tauri::command]
pub fn hotkey_clear(app: AppHandle, id: String) {
    if let Some(old) = held(&KEYS).as_mut().and_then(|k| k.remove(&id)) {
        release(&app, old);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresse_d_une_petite_fenetre() {
        let p = |u: &str| parse(&Url::parse(u).unwrap());
        assert_eq!(p("about:blank#mini-neoofix-eclair,460,150"), Some(("mini-neoofix-eclair".into(), 460.0, 150.0)));
        assert_eq!(p("about:blank#mini-a,1,99999"), Some(("mini-a".into(), 60.0, 1600.0)));
        for non in ["about:blank", "about:blank#mini-,1,2", "about:blank#main,300,300", "about:blank#mini-a,300", "about:blank#mini-a,300,300,1", "about:blank#mini-a,NaN,300", "about:blank#mini-a.b,300,300", "https://exemple.fr/#mini-a,300,300"] {
            assert!(p(non).is_none(), "{non}");
        }
        assert!(!is_mini("main") && !is_mini("zone-side") && is_mini("mini-x_1"));
    }

    #[test]
    fn place_dans_l_ecran() {
        let ecran = (1920, 0, 1000, 800); // deuxième écran, à droite
        assert_eq!(corner(ecran, (400.0, 100.0), None), (2220, 176));
        assert_eq!(corner(ecran, (400.0, 100.0), Some((0.5, 0.5))), (2420, 400));
        // jamais coupée, même retenue sur un écran plus grand ou avec une valeur abîmée
        assert_eq!(corner(ecran, (400.0, 100.0), Some((0.99, 0.99))), (2520, 700));
        assert_eq!(corner(ecran, (400.0, 100.0), Some((-3.0, f64::NAN))), (2220, 176));
        assert_eq!(corner((0, 0, 300, 90), (400.0, 100.0), Some((0.5, 0.5))), (0, 0));
    }

    #[test]
    fn combinaisons() {
        let s = |c| shortcut(c).map(|s| (s.mods, s.key));
        assert_eq!(s("alt+shift+n"), Some((Modifiers::ALT | Modifiers::SHIFT, Code::KeyN)));
        assert_eq!(s("alt+shift+1").unwrap().1, Code::Digit1);
        assert_eq!(s("alt+f12").unwrap().1, Code::F12);
        assert_eq!(s("alt+space").unwrap().1, Code::Space);
        assert_eq!(s("alt+pagedown").unwrap().1, Code::PageDown);
        assert_eq!(s("alt+delete").unwrap().1, Code::Delete);
        if !cfg!(target_os = "macos") {
            assert_eq!(s("ctrl+alt+a").unwrap().0, Modifiers::CONTROL | Modifiers::ALT);
        }
        for non in ["", "n", "f5", "alt", "alt+", "alt+é", "alt+plus", "alt+f25", "alt+f", "alt+escape", "win+n", "alt+/"] {
            assert_eq!(s(non).map(|x| x.1), if non == "alt+f" { Some(Code::KeyF) } else { None }, "{non}");
        }
    }
}
