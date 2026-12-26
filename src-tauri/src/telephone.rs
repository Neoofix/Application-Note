//! Photos, textes et notes entre l'ordinateur et un téléphone (iPhone, Android), par le réseau local.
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
//! - le téléphone n'a accès à rien : il envoie, et ne peut prendre que **la note que l'utilisateur a
//!   choisi de lui donner** (`offer`), chiffrée avec la même clé (`GET /note`), tant qu'elle est proposée.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};

use crate::txt::{self, Block, Kind, Run};

const PAGE: &str = include_str!("../telephone/page.html");
const CIPHER: &str = include_str!("../telephone/chiffre.js");
/// Plus gros envoi accepté.
const MAX_BODY: usize = 25 * 1024 * 1024;
const MAX_TEXT: usize = 1024 * 1024;
/// Note la plus lourde donnée au téléphone, images comprises.
const MAX_OFFER: usize = 40 * 1024 * 1024;
/// Fichiers d'une note reçue (texte et images).
const MAX_PARTS: usize = 80;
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
    /// `image`, `text`, `note` (à prendre avec `take_notes`) ou `got` (le téléphone a bien reçu la note).
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}
#[derive(Serialize, Clone, Debug)]
pub struct Address {
    pub ip: String,
    pub name: String,
    pub url: String,
    /// QR code : ses cases (« 1 » = noire), ligne par ligne, et leur nombre par côté. Dessiné par `telephone.js`.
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
    /// Notes reçues, déjà lues, en attendant que l'interface les prenne.
    notes: Mutex<HashMap<u64, PhoneNotes>>,
    /// Accepte les notes (sinon seulement photos et textes) ; dossier de travail pour les lire.
    work: Option<PathBuf>,
    /// Note proposée au téléphone : numéro, contenu chiffré.
    offer: Mutex<Option<(u64, Arc<Vec<u8>>)>>,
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

/// Cases d'un QR code. Correction « Q » : un quart des cases peut manquer, le logo du milieu en cache 5 %.
fn qr(text: &str) -> Result<(String, i32), String> {
    let q = qrcodegen::QrCode::encode_text(text, qrcodegen::QrCodeEcc::Quartile).map_err(|_| "Impossible de faire le QR code.".to_string())?;
    let n = q.size();
    Ok(((0..n * n).map(|i| if q.get_module(i % n, i / n) { '1' } else { '0' }).collect(), n))
}

/// Démarre le serveur (l'ancien s'arrête) ; `send` est appelée à chaque envoi reçu.
/// `work` : dossier où lire les notes reçues (None : photos et textes seulement).
pub fn start(work: Option<PathBuf>, send: impl Fn(Received) + Send + Sync + 'static) -> Result<Session, String> {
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
        notes: Mutex::new(HashMap::new()),
        work,
        offer: Mutex::new(None),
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

/// Image d'une note reçue.
#[derive(Serialize, Clone, Debug)]
pub struct PhoneImage {
    /// Chemin écrit dans les blocs.
    pub path: String,
    /// Adresse `data:`.
    pub data: String,
}
#[derive(Serialize, Clone, Debug)]
pub struct PhoneNote {
    pub title: String,
    pub blocks: Vec<Block>,
    pub images: Vec<PhoneImage>,
}
#[derive(Serialize, Clone, Debug)]
pub struct PhoneNotes {
    /// À ajouter à la note ouverte (sinon : nouvelle note).
    pub add: bool,
    pub notes: Vec<PhoneNote>,
}
/// Notes reçues (rendues une seule fois).
pub fn take_notes(session: u64, id: u64) -> Option<PhoneNotes> {
    let s = grab(&CURRENT).clone().filter(|s| s.session == session)?;
    let n = grab(&s.notes).remove(&id);
    n
}

/// Note proposée au téléphone, préparée par l'interface (`html` : propre, images comprises).
#[derive(Deserialize, Debug)]
pub struct Offer {
    pub title: String,
    pub html: String,
    pub blocks: Vec<Block>,
    /// Fichier de code ou de texte brut : son extension (seul format proposé en fichier).
    #[serde(default)]
    pub plain: Option<String>,
}
/// Ce que la page du téléphone reçoit : `docx` en base64, `md` / `txt` avec des fins de ligne simples.
fn offer_json(o: &Offer) -> Result<Vec<u8>, String> {
    let title = o.title.split_whitespace().collect::<Vec<_>>().join(" ");
    let title = if title.is_empty() { "Sans titre".to_string() } else { title };
    let mut v = serde_json::json!({
        "genre": "partage", "titre": title, "nom": crate::store::stem_for(&title, "md"), "html": o.html,
        "images": o.blocks.iter().filter(|b| b.kind == Kind::Img).count(),
    });
    if let Some(ext) = &o.plain {
        v["ext"] = ext.clone().into();
        v["txt"] = txt::to_plain(&o.blocks, "\n", true).into();
    } else {
        let blocks = for_phone(&o.blocks);
        let head = Block { runs: vec![Run { text: title.clone(), b: true, size: Some(crate::md::HEADINGS[0]), ..Default::default() }], ..Default::default() };
        let mut all = vec![head, Block::default()];
        all.extend(blocks.iter().cloned());
        v["md"] = crate::export::blocks_md(all.clone()).replace("\r\n", "\n").into();
        v["txt"] = format!("{title}\n\n{}", txt::to_plain(&txt::for_office(&blocks), "\n", true)).into();
        v["docx"] = base64::engine::general_purpose::STANDARD.encode(crate::export::office_bytes("docx", &all)?).into();
    }
    serde_json::to_vec(&v).map_err(|e| e.to_string())
}
/// Blocs pour un fichier lu ailleurs : les images n'y sont pas (elles le disent), pas de lien vers une autre note.
fn for_phone(blocks: &[Block]) -> Vec<Block> {
    let mut out: Vec<Block> = blocks
        .iter()
        .map(|b| {
            if b.kind != Kind::Img {
                return Block { src: b.src.clone().filter(|s| s.starts_with("md:")), lock: false, doing: false, ..b.clone() };
            }
            let alt = b.alt.as_deref().unwrap_or("").trim();
            Block { runs: vec![Run { text: if alt.is_empty() { "(image)".into() } else { format!("(image : {alt})") }, i: true, ..Default::default() }], ..Default::default() }
        })
        .collect();
    for r in out.iter_mut().flat_map(|b| b.runs.iter_mut().chain(b.rows.iter_mut().flatten().flatten())) {
        if r.link.as_ref().is_some_and(|l| l.starts_with("wiki:")) {
            r.link = None;
        }
    }
    out
}
/// Propose une note au téléphone (None : ne plus rien proposer).
pub fn offer(session: u64, note: Option<&Offer>) -> Result<(), String> {
    let gone = "Le QR code n'est plus affiché.";
    let sv = grab(&CURRENT).clone().filter(|s| s.session == session && !s.stop.load(Ordering::SeqCst)).ok_or(gone)?;
    let next = match note {
        None => None,
        Some(o) => {
            let clear = offer_json(o)?;
            if clear.len() > MAX_OFFER {
                return Err("Cette note est trop lourde pour le téléphone (40 Mo au plus) : enlève des images.".into());
            }
            let mut nonce = [0u8; 24];
            getrandom::getrandom(&mut nonce).map_err(|e| e.to_string())?;
            let mut out = nonce.to_vec();
            out.extend(sv.cipher.encrypt(XNonce::from_slice(&nonce), clear.as_slice()).map_err(|_| "Impossible de chiffrer la note.")?);
            Some((NEXT.fetch_add(1, Ordering::SeqCst), Arc::new(out)))
        }
    };
    *grab(&sv.offer) = next;
    *grab(&sv.last) = Instant::now();
    Ok(())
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
        // ce que la page peut montrer : numéro de la note proposée (0 : aucune), notes acceptées ou non
        ("GET", "/etat") => {
            let n = grab(&sv.offer).as_ref().map_or(0, |o| o.0);
            return reply(&mut s, "200 OK", "application/json", format!("{{\"note\":{n},\"notes\":{}}}", sv.work.is_some()).as_bytes());
        }
        // la note, chiffrée avec la clé du QR code : illisible pour les autres appareils du réseau
        ("GET", "/note") => {
            let offer = grab(&sv.offer).as_ref().map(|o| o.1.clone());
            return match offer {
                Some(o) => reply(&mut s, "200 OK", "application/octet-stream", &o),
                None => refuse(&mut s, "404 Not Found", "Aucune note n'est proposée."),
            };
        }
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
        return refuse(&mut s, "413 Payload Too Large", "Cet envoi est trop lourd (25 Mo au plus).");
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
        Err(Refus::Lecture(e)) => refuse(&mut s, "422 Unprocessable Content", &e),
        Err(Refus::Envoi(e)) => {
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
    /// `note` : fichiers mis bout à bout dans le contenu.
    #[serde(default)]
    fichiers: Vec<Part>,
    /// `note` : à ajouter à la note ouverte.
    #[serde(default)]
    ajout: bool,
    /// `note` collée ou écrite dans la page : pas de nom de fichier, le titre est la première ligne.
    #[serde(default)]
    colle: bool,
}
#[derive(Deserialize)]
struct Part {
    nom: String,
    taille: usize,
}
#[derive(Debug)]
enum Refus {
    /// Pas chiffré avec la bonne clé, ou mal formé : compté comme un essai refusé.
    Envoi(&'static str),
    /// Bien reçu, mais le fichier n'a pas pu être lu : message montré sur le téléphone.
    Lecture(String),
}
impl From<&'static str> for Refus {
    fn from(e: &'static str) -> Refus {
        Refus::Envoi(e)
    }
}
/// Déchiffre et vérifie un envoi : 24 octets de nonce, puis (taille, en-tête JSON, contenu) chiffrés.
fn accept(sv: &Server, body: &[u8]) -> Result<Received, Refus> {
    const WRONG: &str = "Ce lien n'est plus bon : scanne à nouveau le QR code affiché par Notes.";
    if body.len() < 24 + 16 + 4 {
        return Err(WRONG.into());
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
                return Err("Ce texte est trop long.".into());
            }
            let text: String = String::from_utf8_lossy(data).replace("\r\n", "\n").chars().filter(|c| *c == '\n' || *c == '\t' || !c.is_control()).collect();
            Ok(Received { session: sv.session, id, kind: "text", text: Some(text) })
        }
        "image" => {
            // la page envoie toujours du JPEG ; rien d'autre n'est accepté
            if !data.starts_with(&[0xFF, 0xD8, 0xFF]) {
                return Err("Ce n'est pas une photo.".into());
            }
            let mut images = grab(&sv.images);
            if images.len() >= MAX_WAITING {
                return Err("Notes n'a pas encore rangé les photos d'avant : réessaie dans un instant.".into());
            }
            images.insert(id, data.to_vec());
            Ok(Received { session: sv.session, id, kind: "image", text: None })
        }
        "recu" => Ok(Received { session: sv.session, id, kind: "got", text: None }),
        "note" => {
            let Some(work) = &sv.work else { return Err("Ici, Notes attend une photo ou un texte.".into()) };
            if grab(&sv.notes).len() >= MAX_WAITING {
                return Err("Notes n'a pas encore rangé les notes d'avant : réessaie dans un instant.".into());
            }
            let (mut files, mut rest) = (Vec::new(), data);
            for p in head.fichiers.iter().take(MAX_PARTS) {
                if p.taille > rest.len() {
                    return Err(bad.into());
                }
                let (a, b) = rest.split_at(p.taille);
                files.push((p.nom.clone(), a.to_vec()));
                rest = b;
            }
            if files.is_empty() {
                return Err(bad.into());
            }
            let read = crate::importer::read_files(&work.join(format!("envoi-{id}")), &files).map_err(Refus::Lecture)?;
            let notes = read
                .into_iter()
                .map(|n| {
                    let (title, blocks) = if head.colle { first_line(n.blocks, !head.ajout) } else { (n.title, n.blocks) };
                    let images = n
                        .images
                        .into_iter()
                        .map(|(path, b)| {
                            let mime = crate::images::sniff(&b).and_then(crate::images::mime).unwrap_or("application/octet-stream");
                            PhoneImage { path, data: format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(b)) }
                        })
                        .collect();
                    PhoneNote { title, blocks, images }
                })
                .collect();
            grab(&sv.notes).insert(id, PhoneNotes { add: head.ajout, notes });
            Ok(Received { session: sv.session, id, kind: "note", text: None })
        }
        _ => Err(bad.into()),
    }
}
/// Titre d'une note collée : sa première ligne, comme dans l'app Notes de l'iPhone. Elle n'est retirée du
/// contenu (`cut`) que si c'est une ligne simple, suivie d'autre chose.
fn first_line(mut blocks: Vec<Block>, cut: bool) -> (String, Vec<Block>) {
    let blank = |b: &Block| b.kind == Kind::P && b.runs.iter().all(|r| r.text.trim().is_empty());
    let Some(i) = blocks.iter().position(|b| matches!(b.kind, Kind::P | Kind::Ul | Kind::Ol | Kind::Task) && !blank(b)) else {
        return ("Note du téléphone".into(), blocks);
    };
    let b = &blocks[i];
    let line = b.runs.iter().map(|r| r.text.as_str()).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
    let simple = b.kind == Kind::P && b.src.is_none() && b.runs.iter().all(|r| r.link.is_none()) && line.chars().count() <= 80;
    let title = if line.chars().count() > 80 { format!("{}…", line.chars().take(79).collect::<String>().trim_end()) } else { line };
    if cut && simple && blocks[..i].iter().all(blank) && blocks[i + 1..].iter().any(|b| !blank(b)) {
        blocks.drain(..=i);
        let lead = blocks.iter().take_while(|b| blank(b)).count();
        blocks.drain(..lead);
    }
    (title, blocks)
}

/* ------------------------------ commandes ------------------------------ */

/// Affiche un nouveau QR code. `notes` : le téléphone peut aussi envoyer des notes et des documents.
#[tauri::command]
pub async fn phone_start(app: tauri::AppHandle, notes: bool) -> Result<Session, String> {
    use tauri::{Emitter, Manager};
    tauri::async_runtime::spawn_blocking(move || {
        let work = app.state::<Mutex<crate::store::Store>>();
        let work = work.lock().unwrap_or_else(|e| e.into_inner()).app_dir().join("telephone");
        // reste d'un arrêt brutal pendant une réception
        let _ = std::fs::remove_dir_all(&work);
        start(notes.then_some(work), move |r| {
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
/// Note proposée au téléphone (`null` : plus rien).
#[tauri::command]
pub async fn phone_offer(session: u64, note: Option<Offer>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || offer(session, note.as_ref())).await.map_err(|e| e.to_string())?
}
/// Notes reçues du téléphone : titre, blocs et images.
#[tauri::command]
pub async fn phone_take_notes(session: u64, id: u64) -> Result<PhoneNotes, String> {
    take_notes(session, id).ok_or_else(|| "Cette note n'est plus là.".into())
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
        paquet_tete(key, &format!("{{\"genre\":\"{genre}\"}}"), data)
    }
    fn paquet_tete(key: &[u8], head: &str, data: &[u8]) -> Vec<u8> {
        let mut clear = (head.len() as u32).to_be_bytes().to_vec();
        clear.extend_from_slice(head.as_bytes());
        clear.extend_from_slice(data);
        let nonce = [7u8; 24];
        let mut out = nonce.to_vec();
        out.extend(XChaCha20Poly1305::new_from_slice(key).unwrap().encrypt(XNonce::from_slice(&nonce), clear.as_slice()).unwrap());
        out
    }

    fn images_png() -> Vec<u8> {
        crate::images::decode_base64("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==").unwrap()
    }

    #[test]
    fn serveur_local() {
        let got = Arc::new(Mutex::new(Vec::new()));
        let g = got.clone();
        let work = std::env::temp_dir().join(format!("notes-tel-{}", std::process::id()));
        let ses = start(Some(work.clone()), move |r| grab(&g).push(r)).unwrap();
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
        assert!(page.starts_with("HTTP/1.1 200") && page.contains("Choisir une note ou un document") && !page.contains("/*CHIFFRE*/") && !page.contains(frag));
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
        // note avec son image, comme l'export Markdown de l'iPhone
        let png = images_png();
        let md = "# Courses\n\n- **lait**\n- [ ] pain\n\n![](Attachments/IMG%201.png)\n\n[plan](plan.pdf)\n";
        let envoi = |head: String, parts: &[&[u8]]| post(&addr, "", &paquet_tete(&key, &head, &parts.concat()));
        let head = format!(r#"{{"genre":"note","fichiers":[{{"nom":"Courses.md","taille":{}}},{{"nom":"../IMG 1.png","taille":{}}},{{"nom":"plan.pdf","taille":4}}]}}"#, md.len(), png.len());
        let r = envoi(head, &[md.as_bytes(), &png, b"%PDF"]);
        assert!(r.starts_with("HTTP/1.1 200"), "{r}");
        // collée : le titre est la première ligne
        let html = "<div>Idées</div><div><br></div><ul><li>un <b>gras</b></li></ul><img src=\"colle-1.png\"><script>alert(1)</script>";
        let head = |ajout: bool| format!(r#"{{"genre":"note","colle":true,"ajout":{ajout},"fichiers":[{{"nom":"note.html","taille":{}}},{{"nom":"colle-1.png","taille":{}}}]}}"#, html.len(), png.len());
        assert!(envoi(head(false), &[html.as_bytes(), &png]).starts_with("HTTP/1.1 200"));
        assert!(envoi(head(true), &[html.as_bytes(), &png]).starts_with("HTTP/1.1 200"));
        // illisible : dit au téléphone ; taille fausse : refusé
        let r = envoi(r#"{"genre":"note","fichiers":[{"nom":"x.pdf","taille":4}]}"#.into(), &[b"%PDF"]);
        assert!(r.starts_with("HTTP/1.1 422") && r.contains("Aucune note"), "{r}");
        assert!(envoi(r#"{"genre":"note","fichiers":[{"nom":"x.md","taille":9}]}"#.into(), &[b"abc"]).starts_with("HTTP/1.1 403"));
        for _ in 0..50 {
            if grab(&got).len() == 5 {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let ids: Vec<u64> = grab(&got).iter().filter(|r| r.kind == "note").map(|r| r.id).collect();
        assert_eq!(ids.len(), 3);
        let text = |b: &Block| b.runs.iter().map(|r| r.text.as_str()).collect::<String>();
        let a = take_notes(ses.session, ids[0]).unwrap();
        let n = &a.notes[0];
        assert!(!a.add && a.notes.len() == 1 && n.title == "Courses" && n.images.len() == 1 && n.images[0].data.starts_with("data:image/png;base64,"));
        assert_eq!((n.blocks[0].kind, text(&n.blocks[0]).as_str(), n.blocks[1].kind), (Kind::Ul, "lait", Kind::Task));
        assert!(n.blocks.iter().any(|b| b.img.as_ref() == Some(&n.images[0].path)));
        assert!(n.blocks.iter().flat_map(|b| &b.runs).all(|r| r.link.is_none()));
        assert!(take_notes(ses.session, ids[0]).is_none());
        let b = take_notes(ses.session, ids[1]).unwrap();
        assert!(b.notes[0].title == "Idées" && b.notes[0].blocks[0].kind == Kind::Ul && b.notes[0].images.len() == 1);
        let c = take_notes(ses.session, ids[2]).unwrap();
        assert!(c.add && text(&c.notes[0].blocks[0]) == "Idées");
        assert!(std::fs::read_dir(&work).map_or(0, |d| d.count()) == 0, "dossier de travail pas vidé");
        let _ = std::fs::remove_dir_all(&work);

        // note proposée au téléphone : rien avant, chiffrée ensuite, plus rien après
        let get = |p: &str| {
            let mut s = TcpStream::connect(&addr).unwrap();
            s.write_all(format!("GET {p} HTTP/1.1\r\nHost: {addr}\r\n\r\n").as_bytes()).unwrap();
            let mut out = Vec::new();
            let _ = s.read_to_end(&mut out);
            let i = out.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
            (String::from_utf8_lossy(&out[..i]).into_owned(), out[i + 4..].to_vec())
        };
        assert!(get("/note").0.starts_with("HTTP/1.1 404") && String::from_utf8(get("/etat").1).unwrap() == r#"{"note":0,"notes":true}"#);
        let o = Offer { title: "Ma note secrète".into(), html: "<p>Bonjour</p>".into(), blocks: txt::from_txt("**Bonjour**\r\n◐ en cours\r\n[[Autre]]\r\n[IMAGE:images/x.png]"), plain: None };
        offer(ses.session, Some(&o)).unwrap();
        let (h, body) = get("/note");
        assert!(h.starts_with("HTTP/1.1 200") && !body.windows(4).any(|w| w == b"note"));
        let clear = XChaCha20Poly1305::new_from_slice(&key).unwrap().decrypt(XNonce::from_slice(&body[..24]), &body[24..]).unwrap();
        let v: serde_json::Value = serde_json::from_slice(&clear).unwrap();
        assert_eq!(v["md"].as_str().unwrap(), "# Ma note secrète\n\n**Bonjour**\n- [ ] en cours\nAutre\n*(image)*\n");
        assert_eq!(v["txt"].as_str().unwrap().lines().next(), Some("Ma note secrète"));
        assert!(base64::engine::general_purpose::STANDARD.decode(v["docx"].as_str().unwrap()).unwrap().starts_with(b"PK"));
        // la note renvoyée telle quelle au serveur n'est pas un envoi
        assert!(post(&addr, "", &body).starts_with("HTTP/1.1 403"));
        assert!(offer(ses.session + 1, None).is_err());
        offer(ses.session, None).unwrap();
        assert!(get("/note").0.starts_with("HTTP/1.1 404"));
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
        assert!(n >= 21 && d.len() == (n * n) as usize && d.starts_with("11111110"));
    }

    /// Essai de la page dans un vrai navigateur : affiche l'adresse, puis ce qui arrive.
    #[test]
    #[ignore = "lancé par l'essai de l'interface"]
    fn essai_page() {
        let work = std::env::temp_dir().join(format!("notes-tel-essai-{}", std::process::id()));
        let ses = start(std::env::var("NOTES_PHOTOS").is_err().then_some(work), |r| println!("@@{}", serde_json::to_string(&r).unwrap())).unwrap();
        println!("@@{}", serde_json::to_string(&ses).unwrap());
        for l in std::io::stdin().lines() {
            let l = l.unwrap();
            if let Some(id) = l.strip_prefix("image ") {
                std::fs::write(std::env::var("NOTES_IMAGE").unwrap(), take(ses.session, id.parse().unwrap()).unwrap()).unwrap();
                println!("@@{{}}");
            } else if let Some(id) = l.strip_prefix("note ") {
                println!("@@{}", serde_json::json!({ "lue": take_notes(ses.session, id.parse().unwrap()) }));
            } else if let Some(o) = l.strip_prefix("offre ") {
                let o: Option<Offer> = serde_json::from_str(o).unwrap();
                println!("@@{}", serde_json::json!({ "offre": offer(ses.session, o.as_ref()).err() }));
            }
        }
    }
}
