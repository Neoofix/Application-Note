//! Envoyer des photos et du texte depuis un téléphone (iPhone, Android), par le réseau local.
//!
//! Notes ouvre un petit serveur HTTP **seulement pendant que le QR code est affiché**. Le téléphone
//! ouvre la page (`telephone/page.html`) dans son navigateur : aucune application, aucun compte.
//!
//! Sécurité :
//! - la clé (32 octets au hasard, nouvelle à chaque fois) est dans la partie `#…` de l'adresse du QR
//!   code : un navigateur ne l'envoie jamais. La page chiffre chaque envoi (XChaCha20-Poly1305) ;
//!   ce qui n'est pas chiffré avec cette clé est refusé. Une page servie en `http://` n'a pas droit
//!   au chiffrement du navigateur (WebCrypto), d'où la petite bibliothèque `telephone/chiffre.js` ;
//! - seuls les appareils du réseau local sont écoutés, l'en-tête `Host` doit être l'adresse du
//!   serveur (site web piégé), tailles et délais limités, arrêt après trop d'essais refusés ;
//! - le téléphone ne peut qu'envoyer : aucune route ne donne quoi que ce soit de Notes.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};

const PAGE: &str = include_str!("../telephone/page.html");
const CIPHER: &str = include_str!("../telephone/chiffre.js");
/// Plus gros envoi accepté.
const MAX_BODY: usize = 25 * 1024 * 1024;
const MAX_TEXT: usize = 1024 * 1024;
/// Images gardées en mémoire en attendant que l'interface les prenne.
const MAX_WAITING: usize = 60;
const MAX_CONN: usize = 12;
const MAX_REFUSED: usize = 40;
/// Sans rien recevoir pendant ce temps, le serveur s'arrête.
const IDLE: Duration = Duration::from_secs(20 * 60);

/// Ce que l'interface reçoit (évènement `phone-received`).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Received {
    pub session: u64,
    pub id: u64,
    /// `image` ou `text`.
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}
#[derive(Serialize, Clone, Debug)]
pub struct Address {
    pub ip: String,
    pub name: String,
    pub url: String,
    /// QR code : dessin SVG (attribut `d`) et nombre de carrés par côté.
    pub qr: String,
    pub size: i32,
}
#[derive(Serialize, Clone, Debug)]
pub struct Session {
    pub session: u64,
    /// Adresses de l'ordinateur, la plus probable d'abord.
    pub addresses: Vec<Address>,
}

struct Server {
    session: u64,
    cipher: XChaCha20Poly1305,
    hosts: Vec<String>,
    stop: AtomicBool,
    refused: AtomicUsize,
    conns: AtomicUsize,
    last: Mutex<Instant>,
    images: Mutex<HashMap<u64, Vec<u8>>>,
    page: String,
    send: Box<dyn Fn(Received) + Send + Sync>,
}
static CURRENT: Mutex<Option<Arc<Server>>> = Mutex::new(None);
static NEXT: AtomicU64 = AtomicU64::new(1);

fn grab<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Adresse d'un réseau local (maison, école, partage de connexion d'un téléphone).
fn local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_private() || v.is_loopback() || v.is_link_local() || (v.octets()[0] == 100 && (64..128).contains(&v.octets()[1])),
        IpAddr::V6(v) => v.to_ipv4_mapped().is_some_and(|v| local(IpAddr::V4(v))) || v.is_loopback(),
    }
}

/// Adresses de l'ordinateur : celle de la connexion principale d'abord, les cartes virtuelles à la fin.
fn addresses() -> Vec<(Ipv4Addr, String)> {
    // aucune donnée n'est envoyée : le système dit seulement quelle carte il prendrait
    let main = UdpSocket::bind("0.0.0.0:0").and_then(|s| s.connect("192.0.2.1:9").and_then(|_| s.local_addr())).ok().map(|a| a.ip());
    let mut list: Vec<(Ipv4Addr, String)> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.ip() {
            IpAddr::V4(v) if !v.is_loopback() && !v.is_link_local() && local(IpAddr::V4(v)) => Some((v, i.name)),
            _ => None,
        })
        .collect();
    list.sort_by_key(|(ip, name)| rank(IpAddr::V4(*ip), name, main));
    list.dedup_by_key(|x| x.0);
    list.truncate(6);
    // essais sur une machine sans réseau local
    if cfg!(test) && list.is_empty() {
        list.push((Ipv4Addr::LOCALHOST, "essai".into()));
    }
    list
}
fn rank(ip: IpAddr, name: &str, main: Option<IpAddr>) -> u8 {
    let n = name.to_lowercase();
    let virt = ["vethernet", "virtual", "vmware", "vbox", "wsl", "docker", "br-", "veth", "tailscale", "zerotier", "tun", "tap", "wg", "vpn", "utun", "hyper-v"].iter().any(|v| n.contains(v));
    match (Some(ip) == main, virt) {
        (true, false) => 0,
        (false, false) => 1,
        (true, true) => 2,
        (false, true) => 3,
    }
}

/// QR code en un seul tracé SVG (carrés noirs).
fn qr(text: &str) -> Result<(String, i32), String> {
    let q = qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Medium).map_err(|_| "Impossible de faire le QR code.".to_string())?;
    let mut d = String::new();
    for y in 0..q.size() {
        let mut x = 0;
        while x < q.size() {
            let from = x;
            while x < q.size() && q.get_module(x, y) {
                x += 1;
            }
            if x > from {
                d.push_str(&format!("M{from} {y}h{}v1H{from}z", x - from));
            } else {
                x += 1;
            }
        }
    }
    Ok((d, q.size()))
}

/// Démarre le serveur (l'ancien s'arrête) ; `send` est appelée à chaque envoi reçu.
pub fn start(send: impl Fn(Received) + Send + Sync + 'static) -> Result<Session, String> {
    stop(None);
    let ips = addresses();
    if ips.is_empty() {
        return Err("Cet ordinateur n'est sur aucun réseau : connecte-le au Wi-Fi, ou au partage de connexion de ton téléphone.".into());
    }
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|e| format!("Impossible d'ouvrir la connexion : {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let mut key = [0u8; 32];
    getrandom::getrandom(&mut key).map_err(|e| format!("Impossible de créer la clé : {e}"))?;
    let frag = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(key);
    let session = NEXT.fetch_add(1, Ordering::SeqCst);
    let addresses = ips
        .iter()
        .map(|(ip, name)| {
            let url = format!("http://{ip}:{port}/#{frag}");
            qr(&url).map(|(qr, size)| Address { ip: ip.to_string(), name: name.clone(), url, qr, size })
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut hosts: Vec<String> = ips.iter().map(|(ip, _)| format!("{ip}:{port}")).collect();
    if cfg!(test) {
        hosts.push(format!("127.0.0.1:{port}"));
    }
    let server = Arc::new(Server {
        session,
        cipher: XChaCha20Poly1305::new((&key).into()),
        hosts,
        stop: AtomicBool::new(false),
        refused: AtomicUsize::new(0),
        conns: AtomicUsize::new(0),
        last: Mutex::new(Instant::now()),
        images: Mutex::new(HashMap::new()),
        page: PAGE.replace("/*CHIFFRE*/", CIPHER),
        send: Box::new(send),
    });
    *grab(&CURRENT) = Some(server.clone());
    std::thread::spawn(move || {
        while !server.stop.load(Ordering::SeqCst) && grab(&server.last).elapsed() < IDLE {
            match listener.accept() {
                Ok((s, peer)) => {
                    if !local(peer.ip()) || server.conns.load(Ordering::SeqCst) >= MAX_CONN {
                        continue;
                    }
                    server.conns.fetch_add(1, Ordering::SeqCst);
                    let sv = server.clone();
                    std::thread::spawn(move || {
                        let _ = serve(&sv, s, peer);
                        sv.conns.fetch_sub(1, Ordering::SeqCst);
                    });
                }
                Err(_) => std::thread::sleep(Duration::from_millis(40)),
            }
        }
        server.stop.store(true, Ordering::SeqCst);
    });
    Ok(Session { session, addresses })
}
/// Arrête le serveur (celui de `session` seulement, si elle est donnée).
pub fn stop(session: Option<u64>) {
    let mut cur = grab(&CURRENT);
    if cur.as_ref().is_some_and(|s| session.is_none_or(|x| x == s.session)) {
        if let Some(s) = cur.take() {
            s.stop.store(true, Ordering::SeqCst);
        }
    }
}
/// Le serveur tourne-t-il encore ?
pub fn running(session: u64) -> bool {
    grab(&CURRENT).as_ref().is_some_and(|s| s.session == session && !s.stop.load(Ordering::SeqCst))
}
/// Image reçue (rendue une seule fois).
pub fn take(session: u64, id: u64) -> Option<Vec<u8>> {
    let s = grab(&CURRENT).clone().filter(|s| s.session == session)?;
    let img = grab(&s.images).remove(&id);
    img
}

/* ------------------------------ HTTP ------------------------------ */

fn reply(s: &mut TcpStream, code: &str, kind: &str, body: &[u8]) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 {code}\r\nContent-Type: {kind}; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nContent-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n\r\n",
        body.len()
    );
    s.write_all(head.as_bytes())?;
    s.write_all(body)?;
    s.flush()?;
    // tout est parti avant de fermer : sinon le téléphone peut perdre la fin de la réponse
    let _ = s.shutdown(std::net::Shutdown::Write);
    Ok(())
}
fn refuse(s: &mut TcpStream, code: &str, text: &str) -> std::io::Result<()> {
    reply(s, code, "text/plain", text.as_bytes())
}

fn serve(sv: &Server, mut s: TcpStream, _peer: SocketAddr) -> std::io::Result<()> {
    s.set_nonblocking(false)?;
    s.set_read_timeout(Some(Duration::from_secs(20)))?;
    s.set_write_timeout(Some(Duration::from_secs(20)))?;
    // en-tête
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 16384];
    let end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        if buf.len() > 16384 {
            return refuse(&mut s, "431 Request Header Fields Too Large", "Demande refusée.");
        }
        let n = s.read(&mut chunk)?;
        if n == 0 {
            return Ok(()); // connexion ouverte d'avance par le navigateur, jamais utilisée
        }
        buf.extend_from_slice(&chunk[..n]);
    };
    let head = String::from_utf8_lossy(&buf[..end]).into_owned();
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or("").split(' ');
    let (method, path) = (first.next().unwrap_or(""), first.next().unwrap_or(""));
    let headers: HashMap<String, &str> = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim())).collect();
    let host = headers.get("host").copied().unwrap_or("");
    if !sv.hosts.iter().any(|h| h == host) {
        return refuse(&mut s, "421 Misdirected Request", "Demande refusée.");
    }
    if sv.stop.load(Ordering::SeqCst) {
        return refuse(&mut s, "410 Gone", "Le QR code n'est plus affiché : ouvre-le à nouveau dans Notes.");
    }
    match (method, path.split('?').next().unwrap_or("")) {
        ("GET", "/") => return reply(&mut s, "200 OK", "text/html", sv.page.as_bytes()),
        ("POST", "/envoi") => {}
        _ => return refuse(&mut s, "404 Not Found", "Rien ici."),
    }
    if headers.get("origin").is_some_and(|o| *o != format!("http://{host}")) {
        return refuse(&mut s, "403 Forbidden", "Demande refusée.");
    }
    let Some(len) = headers.get("content-length").and_then(|l| l.parse::<usize>().ok()) else {
        return refuse(&mut s, "411 Length Required", "Demande refusée.");
    };
    if len > MAX_BODY {
        return refuse(&mut s, "413 Payload Too Large", "Cette photo est trop lourde.");
    }
    if headers.get("expect").is_some_and(|e| e.eq_ignore_ascii_case("100-continue")) {
        s.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")?;
    }
    let mut body = buf.split_off(end + 4);
    let start = Instant::now();
    while body.len() < len {
        let n = s.read(&mut chunk)?;
        if n == 0 || start.elapsed() > Duration::from_secs(150) || sv.stop.load(Ordering::SeqCst) {
            return Ok(());
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(len);
    match accept(sv, &body) {
        Ok(r) => {
            *grab(&sv.last) = Instant::now();
            // la réponse d'abord : l'interface peut mettre du temps
            let done = reply(&mut s, "200 OK", "text/plain", b"ok");
            (sv.send)(r);
            done
        }
        Err(e) => {
            if sv.refused.fetch_add(1, Ordering::SeqCst) + 1 >= MAX_REFUSED {
                sv.stop.store(true, Ordering::SeqCst);
            }
            refuse(&mut s, "403 Forbidden", e)
        }
    }
}

#[derive(Deserialize)]
struct Head {
    genre: String,
}
/// Déchiffre et vérifie un envoi : 24 octets de nonce, puis (taille, en-tête JSON, contenu) chiffrés.
fn accept(sv: &Server, body: &[u8]) -> Result<Received, &'static str> {
    const WRONG: &str = "Ce lien n'est plus bon : scanne à nouveau le QR code affiché par Notes.";
    if body.len() < 24 + 16 + 4 {
        return Err(WRONG);
    }
    let clear = sv.cipher.decrypt(XNonce::from_slice(&body[..24]), &body[24..]).map_err(|_| WRONG)?;
    let bad = "Envoi illisible.";
    let n = u32::from_be_bytes(clear.get(..4).ok_or(bad)?.try_into().map_err(|_| bad)?) as usize;
    let head: Head = serde_json::from_slice(clear.get(4..4usize.saturating_add(n)).ok_or(bad)?).map_err(|_| bad)?;
    let data = &clear[4 + n..];
    let id = NEXT.fetch_add(1, Ordering::SeqCst);
    match head.genre.as_str() {
        "texte" => {
            if data.len() > MAX_TEXT {
                return Err("Ce texte est trop long.");
            }
            let text: String = String::from_utf8_lossy(data).replace("\r\n", "\n").chars().filter(|c| *c == '\n' || *c == '\t' || !c.is_control()).collect();
            Ok(Received { session: sv.session, id, kind: "text", text: Some(text) })
        }
        "image" => {
            // la page envoie toujours du JPEG ; rien d'autre n'est accepté
            if !data.starts_with(&[0xFF, 0xD8, 0xFF]) {
                return Err("Ce n'est pas une photo.");
            }
            let mut images = grab(&sv.images);
            if images.len() >= MAX_WAITING {
                return Err("Notes n'a pas encore rangé les photos d'avant : réessaie dans un instant.");
            }
            images.insert(id, data.to_vec());
            Ok(Received { session: sv.session, id, kind: "image", text: None })
        }
        _ => Err(bad),
    }
}

/* ------------------------------ commandes ------------------------------ */

#[tauri::command]
pub async fn phone_start(app: tauri::AppHandle) -> Result<Session, String> {
    use tauri::Emitter;
    tauri::async_runtime::spawn_blocking(move || {
        start(move |r| {
            let _ = app.emit_to("main", "phone-received", r);
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn phone_stop(session: u64) {
    stop(Some(session));
}
#[tauri::command]
pub fn phone_running(session: u64) -> bool {
    running(session)
}
/// Octets d'une photo reçue (JPEG).
#[tauri::command]
pub async fn phone_take(session: u64, id: u64) -> Result<tauri::ipc::Response, String> {
    take(session, id).map(tauri::ipc::Response::new).ok_or_else(|| "Cette photo n'est plus là.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn http(addr: &str, req: &[u8]) -> String {
        let mut s = TcpStream::connect(addr).unwrap();
        s.write_all(req).unwrap();
        let mut out = Vec::new();
        let _ = s.read_to_end(&mut out);
        String::from_utf8_lossy(&out).into_owned()
    }
    fn paquet(key: &[u8], genre: &str, data: &[u8]) -> Vec<u8> {
        let head = format!("{{\"genre\":\"{genre}\"}}");
        let mut clear = (head.len() as u32).to_be_bytes().to_vec();
        clear.extend_from_slice(head.as_bytes());
        clear.extend_from_slice(data);
        let nonce = [7u8; 24];
        let mut out = nonce.to_vec();
        out.extend(XChaCha20Poly1305::new_from_slice(key).unwrap().encrypt(XNonce::from_slice(&nonce), clear.as_slice()).unwrap());
        out
    }

    #[test]
    fn serveur_local() {
        let got = Arc::new(Mutex::new(Vec::new()));
        let g = got.clone();
        let ses = start(move |r| grab(&g).push(r)).unwrap();
        let url = &ses.addresses[0].url;
        let (base, frag) = url.split_once("/#").unwrap();
        let port = base.rsplit(':').next().unwrap();
        let key = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(frag).unwrap();
        let addr = format!("127.0.0.1:{port}");
        let post = |host: &str, extra: &str, body: &[u8]| {
            let mut r = format!("POST /envoi HTTP/1.1\r\nHost: {host}\r\nContent-Length: {}\r\n{extra}\r\n", body.len()).into_bytes();
            r.extend_from_slice(body);
            http(&addr, &r)
        };
        let page = http(&addr, format!("GET / HTTP/1.1\r\nHost: {addr}\r\n\r\n").as_bytes());
        assert!(page.starts_with("HTTP/1.1 200") && page.contains("Envoyer à Notes") && !page.contains("/*CHIFFRE*/") && !page.contains(frag));
        // autre nom d'hôte (site piégé), autre page, autre origine
        assert!(http(&addr, b"GET / HTTP/1.1\r\nHost: exemple.fr\r\n\r\n").starts_with("HTTP/1.1 421"));
        assert!(http(&addr, format!("GET /data.json HTTP/1.1\r\nHost: {addr}\r\n\r\n").as_bytes()).starts_with("HTTP/1.1 404"));
        let ok = paquet(&key, "texte", "Salut\r\nà toi\u{7}".as_bytes());
        assert!(post(&addr, "Origin: http://exemple.fr\r\n", &ok).starts_with("HTTP/1.1 403"));
        assert!(post(&addr, &format!("Origin: http://{addr}\r\n"), &ok).starts_with("HTTP/1.1 200"));
        // mauvaise clé, envoi abîmé, faux JPEG, trop gros
        assert!(post(&addr, "", &paquet(&[1; 32], "texte", b"x")).starts_with("HTTP/1.1 403"));
        assert!(post(&addr, "", b"court").starts_with("HTTP/1.1 403"));
        assert!(post(&addr, "", &paquet(&key, "image", b"<svg>")).contains("pas une photo"));
        assert!(http(&addr, format!("POST /envoi HTTP/1.1\r\nHost: {addr}\r\nContent-Length: 99999999\r\n\r\n").as_bytes()).starts_with("HTTP/1.1 413"));
        let jpg = [&[0xFF, 0xD8, 0xFF, 0xE0][..], &[5u8; 200_000]].concat();
        assert!(post(&addr, "", &paquet(&key, "image", &jpg)).starts_with("HTTP/1.1 200"));
        for _ in 0..50 {
            if grab(&got).len() == 2 {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let r = grab(&got).clone();
        assert_eq!((r.len(), r[0].kind, r[0].text.as_deref(), r[1].kind), (2, "text", Some("Salut\nà toi"), "image"));
        assert_eq!(take(ses.session, r[1].id).unwrap(), jpg);
        assert!(take(ses.session, r[1].id).is_none());
        // arrêté : plus personne ne répond
        stop(Some(ses.session + 1));
        assert!(running(ses.session));
        stop(Some(ses.session));
        assert!(!running(ses.session));
        std::thread::sleep(Duration::from_millis(150));
        assert!(TcpStream::connect(&addr).is_err());
    }

    #[test]
    fn reseau_local_seulement() {
        let ip = |s: &str| local(s.parse().unwrap());
        assert!(ip("192.168.1.20") && ip("172.20.10.2") && ip("10.0.0.1") && ip("::ffff:192.168.1.4"));
        assert!(!ip("8.8.8.8") && !ip("172.32.0.1") && !ip("2001:db8::1"));
        let m = Some("10.0.0.5".parse().unwrap());
        assert!(rank("10.0.0.5".parse().unwrap(), "Wi-Fi", m) < rank("192.168.56.1".parse().unwrap(), "Ethernet 2", m));
        assert!(rank("172.18.0.1".parse().unwrap(), "vEthernet (WSL)", m) > rank("192.168.1.3".parse().unwrap(), "Ethernet", m));
        let (d, n) = qr("http://192.168.1.20:50000/#abc").unwrap();
        assert!(n >= 21 && d.starts_with("M0 0h7v1H0z"));
    }

    /// Essai de la page dans un vrai navigateur : affiche l'adresse, puis ce qui arrive.
    #[test]
    #[ignore = "lancé par l'essai de l'interface"]
    fn essai_page() {
        let ses = start(|r| println!("@@{}", serde_json::to_string(&r).unwrap())).unwrap();
        println!("@@{}", serde_json::to_string(&ses).unwrap());
        for l in std::io::stdin().lines() {
            let l = l.unwrap();
            if let Some(id) = l.strip_prefix("image ") {
                std::fs::write(std::env::var("NOTES_IMAGE").unwrap(), take(ses.session, id.parse().unwrap()).unwrap()).unwrap();
                println!("@@{{}}");
            }
        }
    }
}
