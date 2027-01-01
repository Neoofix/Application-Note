//! Partager une note ou un projet entier (`commun.rs`) par un lien, d'ordinateur à ordinateur (chiffré, sans compte).
//!
//! Transport : `iroh` (QUIC). Les deux ordinateurs se connectent directement quand c'est possible, sinon
//! par un relais public d'iroh, qui ne voit passer que du contenu chiffré. Le lien contient l'identité de
//! l'ordinateur qui partage (sa clé publique, vérifiée à la connexion) et un jeton propre à la note, après
//! le `#` : un navigateur ne l'envoie jamais, et la page visée (`docs/partage.svg`) ne contient aucun script.
//!
//! - Rien n'écoute sur le réseau tant qu'aucun lien n'existe (`sync`). Les liens et la clé sont dans
//!   `partage.json` (dossier de l'appli), jamais dans une sauvegarde ni un export de réglages.
//! - La note est relue au moment où l'ami ouvre le lien (`Home::pack`). Une note verrouillée, supprimée
//!   ou oubliée arrête son lien (`prune`, appelé à chaque enregistrement de data.json).
//! - Ce qui arrive n'est pas fiable : tailles limitées, blocs nettoyés, images reconnues à leurs octets,
//!   aucun chemin gardé (`Pack::read`). Tout reste en mémoire jusqu'à l'accord de l'utilisateur.
//!
//! Échange (un flux QUIC, messages précédés de leur taille) : `Hello` → `Answer` → la note puis ses images,
//! ou, pour « écrire à deux », `GO` puis les messages des deux côtés (`Channel`).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use base64::Engine;
use iroh::endpoint::{presets, Connection, RecvStream, SendStream};
use iroh::{address_lookup as lookup, Endpoint, EndpointAddr, EndpointId, RelayMode, SecretKey, Watcher};
use serde::{Deserialize, Serialize};
use tauri::async_runtime::{channel, spawn, spawn_blocking, Receiver, Sender};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{Notify, Semaphore};
use tokio::time::timeout;

use crate::office::Format;
use crate::store::{self, Store};
use crate::telephone::PhoneImage;
use crate::txt::{self, Block, Kind, Run};
use crate::{images, Db};

/// Page montrée à quelqu'un qui n'a pas Notes ; le reste du lien est après `#`.
const PAGE: &str = "https://raw.githubusercontent.com/Neoofix/Application-Note/main/docs/partage.svg#notes-";
const ALPN: &[u8] = b"neoofix-notes/partage/1";
/// Note et images, au plus.
const MAX_TOTAL: u64 = 40 * 1024 * 1024;
const MAX_NOTE: u64 = 12 * 1024 * 1024;
const MAX_IMAGES: usize = 300;
const MAX_CELLS: usize = 200_000;
/// Message d'« écrire à deux », au plus.
const MAX_MESSAGE: usize = 1024 * 1024;
const MAX_LINKS: usize = 50;
const MAX_GUESTS: usize = 16;
const GO: &[u8] = b"go";

/// Canal chiffré et ordonné avec un autre ordinateur : des messages entiers, dans l'ordre.
/// Fermé quand l'autre côté s'en va (`rx.recv()` rend `None`, `tx.send()` échoue).
/// Pour partir : lâcher `tx` et `rx` ; ce qui a déjà été donné à `tx` arrive quand même.
#[allow(dead_code)]
pub struct Channel {
    /// Nom montré à l'utilisateur (« Léa », ou « Quelqu'un »).
    pub peer: String,
    pub tx: Sender<Vec<u8>>,
    pub rx: Receiver<Vec<u8>>,
}

/// Deux canaux reliés dans la mémoire, pour les tests.
#[allow(dead_code)]
pub fn pair() -> (Channel, Channel) {
    let (a, ar) = channel(64);
    let (b, br) = channel(64);
    (Channel { peer: "A".into(), tx: a, rx: br }, Channel { peer: "B".into(), tx: b, rx: ar })
}

fn grab<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}
fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut b = [0u8; N];
    getrandom::getrandom(&mut b).map_err(|e| format!("Impossible de créer la clé : {e}"))?;
    Ok(b)
}

/* ------------------------------ le lien ------------------------------ */

type Token = [u8; 16];

/// Petit contrôle : un lien coupé ou mal recopié est reconnu tout de suite.
fn check(bytes: &[u8]) -> [u8; 4] {
    bytes.iter().fold(0x811c_9dc5u32, |h, b| (h ^ u32::from(*b)).wrapping_mul(0x0100_0193)).to_be_bytes()
}
/// Ce que dit un lien : à quel ordinateur parler, avec quel jeton, et s'il donne un projet entier.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Target {
    id: EndpointId,
    token: Token,
    project: bool,
}
/// Un projet a un autre numéro de version : une ancienne Notes dit « mets Notes à jour ».
fn make_link(id: EndpointId, token: &Token, project: bool) -> String {
    let mut b = vec![if project { 2u8 } else { 1 }];
    b.extend(id.as_bytes());
    b.extend(token);
    b.extend(check(&b));
    format!("{PAGE}{}", b64(&b))
}
const NOT_A_LINK: &str = "Ce n'est pas un lien de partage de Notes.";
const BROKEN: &str = "Ce lien est incomplet : recopie-le en entier.";
/// Lit un lien, même au milieu d'un message.
fn read_link(text: &str) -> Result<Target, String> {
    let mut out = Err(NOT_A_LINK.to_string());
    for (i, m) in text.match_indices("notes-") {
        let code: String = text[i + m.len()..].chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
        if !text[..i].ends_with('#') && code.len() < 60 {
            continue; // le mot « notes- » dans un message
        }
        out = Err(BROKEN.into());
        let Ok(b) = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(&code) else { continue };
        if b.len() < 5 || check(&b[..b.len() - 4]) != b[b.len() - 4..] {
            continue;
        }
        if ![1, 2].contains(&b[0]) || b.len() != 53 {
            return Err("Ce lien vient d'une version plus récente de Notes : mets Notes à jour (Paramètres › Mises à jour).".into());
        }
        let id = b[1..33].try_into().ok().and_then(|k| EndpointId::from_bytes(k).ok()).ok_or(BROKEN)?;
        return Ok(Target { id, token: b[33..49].try_into().map_err(|_| BROKEN)?, project: b[0] == 2 });
    }
    out
}

/* ------------------------------ réglages gardés ------------------------------ */

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    /// L'ami reçoit une copie de la note.
    Copie,
    /// On écrit à deux dans la même note.
    Ensemble,
}
#[derive(Serialize, Deserialize, Clone, Debug)]
struct Link {
    jeton: String,
    /// 0 : un projet.
    note: u64,
    /// Dossier d'un projet partagé en entier.
    #[serde(default)]
    projet: Option<PathBuf>,
    mode: Mode,
    cree: i64,
    #[serde(default)]
    ouvert: u32,
    #[serde(default)]
    dernier: Option<i64>,
}
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
struct Conf {
    /// Clé de cet ordinateur pour les partages : oubliée quand il n'y a plus de lien.
    cle: Option<String>,
    /// Nom montré à l'autre (facultatif).
    nom: String,
    liens: Vec<Link>,
}
impl Conf {
    fn key(&self) -> Option<SecretKey> {
        let b = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(self.cle.as_deref()?).ok()?;
        Some(SecretKey::from_bytes(&b.try_into().ok()?))
    }
}
/// Nom venu de l'autre ordinateur ou tapé ici : une ligne, 40 caractères, sans caractère invisible.
fn clean_name(s: &str) -> String {
    let s: String = s.chars().filter(|c| !c.is_control() && !matches!(*c, '\u{200B}'..='\u{200F}' | '\u{2028}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{FEFF}')).take(40).collect();
    s.trim().to_string()
}
pub(crate) fn who(s: &str) -> String {
    let s = clean_name(s);
    if s.is_empty() { "Quelqu'un".into() } else { s }
}

/* ------------------------------ la note qui voyage ------------------------------ */

/// Note prête à partir, ou note reçue.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Pack {
    pub title: String,
    pub md: bool,
    /// Fichier de code ou de texte brut : son extension.
    pub ext: Option<String>,
    pub blocks: Vec<Block>,
    /// (chemin écrit dans les blocs, octets)
    pub images: Vec<(String, Vec<u8>)>,
}
#[derive(Serialize, Deserialize)]
struct Body {
    md: bool,
    ext: Option<String>,
    blocs: Vec<Block>,
}
#[derive(Serialize, Deserialize, Clone)]
struct Piece {
    nom: String,
    taille: u64,
}
fn tidy(b: &mut Block, md: bool) {
    b.src = b.src.take().filter(|s| md && s.starts_with("md:"));
    b.lock = b.lock && b.src.is_some();
}
impl Pack {
    fn body(&self) -> Result<Vec<u8>, String> {
        let blocs = self.blocks.iter().cloned().map(|mut b| { tidy(&mut b, self.md); b }).collect();
        serde_json::to_vec(&Body { md: self.md, ext: self.ext.clone(), blocs }).map_err(|e| e.to_string())
    }
    /// Contenu reçu -> note propre. Rien de ce que l'autre a écrit n'est cru sur parole.
    fn read(title: &str, body: &[u8], pieces: &[Piece], mut data: &[u8]) -> Result<Pack, String> {
        const BAD: &str = "Ce qui a été reçu est illisible.";
        let Body { md, ext, mut blocs } = serde_json::from_slice(body).map_err(|_| BAD)?;
        let cells: usize = blocs.iter().map(|b| b.rows.len().saturating_mul(b.rows.iter().map(Vec::len).max().unwrap_or(0))).fold(0, usize::saturating_add);
        if cells > MAX_CELLS {
            return Err("Cette note contient un tableau trop grand.".into());
        }
        let ext = ext.as_deref().and_then(store::clean_ext);
        let mut images = Vec::new();
        let mut names = HashMap::new();
        for (i, p) in pieces.iter().enumerate() {
            let (bytes, rest) = data.split_at_checked(p.taille as usize).ok_or(BAD)?;
            data = rest;
            if let Some(kind) = images::sniff(bytes).filter(|_| ext.is_none() && bytes.len() as u64 <= images::MAX_IMAGE) {
                let path = format!("{i}/{}.{kind}", images::clean_stem(&p.nom.replace('\\', "/")));
                names.insert(p.nom.clone(), path.clone());
                images.push((path, bytes.to_vec()));
            }
        }
        for b in &mut blocs {
            tidy(b, md);
            if b.kind == Kind::Img {
                match b.img.as_ref().and_then(|p| names.get(p)) {
                    // une image `![[x.png]]` d'Obsidian : son nouveau chemin est toujours écrit en entier
                    Some(p) => (b.img, b.src) = (Some(p.clone()), None),
                    None => *b = Block { align: b.align, runs: vec![Run { text: "(image absente)".into(), i: true, ..Default::default() }], ..Default::default() },
                }
            }
        }
        txt::sanitize_blocks(&mut blocs);
        let title = title.split(|c: char| c.is_whitespace() || c.is_control()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
        Ok(Pack { title: if title.is_empty() { "Sans titre".into() } else { title.chars().take(200).collect() }, md: md && ext.is_none(), ext, blocks: blocs, images })
    }
}
/// Pourquoi un lien ne donne rien (code envoyé à l'ami, jamais de détail sur cet ordinateur).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum No {
    Arrete,
    Illisible,
    Lourde,
    /// Projet trop gros, ou dossier introuvable.
    Projet,
}
impl No {
    fn friend(self) -> &'static str {
        match self {
            No::Arrete => "Ce lien ne marche plus : la personne qui te l'a envoyé l'a arrêté.",
            No::Illisible => "L'ordinateur de ton ami n'arrive pas à lire cette note.",
            No::Lourde => "Cette note est trop lourde pour être envoyée (40 Mo au plus).",
            No::Projet => "Ce projet ne peut pas être envoyé pour l'instant : son dossier est introuvable ou trop gros.",
        }
    }
}

/// La note `id` telle qu'elle est maintenant. `full` : avec ses images.
fn pack_note(db: &Db, id: u64, full: bool) -> Result<Pack, No> {
    let mut st = crate::lock(db);
    let open = |s: &Store| s.data.notes.iter().any(|n| n.id == id && n.sealed.is_none());
    if !open(&st) {
        return Err(No::Arrete);
    }
    let before = st.link_state(id);
    let n = st.refresh_from_disk(id).map_err(|_| No::Illisible)?;
    if st.link_state(id) != before {
        let _ = crate::persist(&st);
    }
    if !open(&st) || n.sealed.is_some() {
        return Err(No::Arrete);
    }
    let path = n.path.as_deref().map(PathBuf::from);
    let root = path.as_deref().and_then(|p| st.data.settings.projects.iter().chain(&st.data.settings.project).map(PathBuf::from).find(|r| store::is_under(p, r)));
    let pending = images::pending_dir(st.app_dir(), id);
    drop(st);
    let ext = match &path {
        Some(p) => (!store::is_rich(p) && Format::of(p).is_none()).then(|| p.extension().map_or("txt".into(), |e| e.to_string_lossy().to_ascii_lowercase())),
        None => n.ext.clone().filter(|e| !n.md && e != "txt" && Format::from_ext(e).is_none()),
    };
    let mut p = Pack { title: n.title, md: n.md && ext.is_none(), ext, blocks: n.blocks, images: Vec::new() };
    if full && p.ext.is_none() {
        let (_, base) = images::target(path.as_deref(), root.as_deref(), &pending);
        let (mut seen, mut total) = (HashSet::new(), 0);
        for src in p.blocks.iter().filter_map(|b| b.img.clone()) {
            if !seen.insert(src.clone()) {
                continue;
            }
            // image absente ou trop grande : la note part sans elle
            let Some(file) = images::resolve(&src, &base, root.as_deref()) else { continue };
            let Some(len) = std::fs::metadata(&file).ok().map(|m| m.len()).filter(|l| *l <= images::MAX_IMAGE) else { continue };
            total += len;
            if total > MAX_TOTAL || p.images.len() >= MAX_IMAGES {
                return Err(No::Lourde);
            }
            if let Some(b) = std::fs::read(&file).ok().filter(|b| images::sniff(b).is_some()) {
                p.images.push((src, b));
            }
        }
    }
    Ok(p)
}

/* ------------------------------ messages ------------------------------ */

#[derive(Serialize, Deserialize)]
struct Hello {
    jeton: String,
    nom: String,
}
#[derive(Serialize, Deserialize, Default)]
struct Answer {
    #[serde(default)]
    non: Option<No>,
    #[serde(default)]
    mode: Option<Mode>,
    #[serde(default)]
    titre: String,
    #[serde(default)]
    nom: String,
    /// `copie` : taille de la note, puis ses images, dans l'ordre.
    #[serde(default)]
    note: u64,
    #[serde(default)]
    images: Vec<Piece>,
    /// Projet entier : nombre de fichiers et taille.
    #[serde(default)]
    projet: Option<(usize, u64)>,
}

async fn write_frame(s: &mut SendStream, data: &[u8]) -> Result<(), String> {
    s.write_all(&(data.len() as u32).to_be_bytes()).await.map_err(|e| e.to_string())?;
    s.write_all(data).await.map_err(|e| e.to_string())
}
/// Un message entier ; None : l'autre côté a fini.
async fn read_frame(r: &mut RecvStream, max: usize) -> Result<Option<Vec<u8>>, String> {
    let mut len = [0u8; 4];
    let mut at = 0;
    while at < 4 {
        match r.read(&mut len[at..]).await.map_err(|e| e.to_string())? {
            Some(n) => at += n,
            None if at == 0 => return Ok(None),
            None => return Err("message coupé".into()),
        }
    }
    let len = u32::from_be_bytes(len) as usize;
    if len > max {
        return Err("message trop gros".into());
    }
    let mut out = vec![0; len];
    r.read_exact(&mut out).await.map_err(|e| e.to_string())?;
    Ok(Some(out))
}
async fn read_json<T: serde::de::DeserializeOwned>(r: &mut RecvStream, max: usize) -> Result<T, String> {
    serde_json::from_slice(&read_frame(r, max).await?.ok_or("rien reçu")?).map_err(|e| e.to_string())
}
/// Laisse à l'autre le temps de tout lire (c'est lui qui raccroche), puis ferme.
async fn hang_up(conn: &Connection, wait: u64) {
    let _ = timeout(Duration::from_secs(wait), conn.closed()).await;
    conn.close(0u32.into(), b"");
}

/// Relie un flux à un `Channel`.
/// `depth` : messages en attente d'envoi (peu pour un projet, où la frappe doit doubler les fichiers).
fn bridge(conn: Connection, mut s: SendStream, mut r: RecvStream, peer: String, depth: usize) -> Channel {
    let (tx, mut out) = channel::<Vec<u8>>(depth);
    let (inn, rx) = channel::<Vec<u8>>(64);
    let over = Arc::new(Notify::new());
    let end = over.clone();
    spawn(async move {
        while let Ok(Some(m)) = read_frame(&mut r, MAX_MESSAGE).await {
            if inn.send(m).await.is_err() {
                return; // plus personne n'écoute ici : l'envoi, lui, finit tranquillement
            }
        }
        end.notify_one();
    });
    spawn(async move {
        let polite = loop {
            tokio::select! {
                m = out.recv() => match m {
                    Some(m) if m.len() <= MAX_MESSAGE => {
                        let sent = tokio::select! { r = write_frame(&mut s, &m) => r.is_ok(), _ = over.notified() => false };
                        if !sent { break false; }
                    }
                    Some(_) => break false,
                    None => break s.finish().is_ok(),
                },
                _ = over.notified() => break false,
            }
        };
        drop(out);
        if polite {
            tokio::select! { _ = hang_up(&conn, 10) => {}, _ = over.notified() => {} }
        }
        conn.close(0u32.into(), b"");
    });
    Channel { peer, tx, rx }
}

/* ------------------------------ le point de connexion ------------------------------ */

/// Ce dont le partage a besoin du reste de Notes (remplacé dans les tests).
trait Home: Send + Sync + 'static {
    /// Projet à partager : nom, fichiers, octets.
    fn weigh(&self, root: &Path) -> Result<(String, usize, u64), String>;
    /// Quelqu'un entre dans le projet.
    fn project_guest(&self, root: PathBuf, who: String, mode: Mode, ch: Channel);
    fn pack(&self, note: u64, full: bool) -> Result<Pack, No>;
    /// Quelqu'un entre dans une séance « écrire à deux ».
    fn guest(&self, note: u64, ch: Channel);
    fn join(&self, ch: Channel);
    /// La note peut-elle s'écrire à deux ? (phrase à montrer sinon)
    fn check(&self, note: u64) -> Result<(), String>;
    /// La séance rejointe s'est coupée toute seule : faut-il y revenir ?
    fn wants_back(&self) -> bool;
    /// Impossible d'y revenir : le lien ne marche plus.
    fn lost(&self, why: &str);
    /// Un lien vient de servir.
    fn opened(&self, note: u64, title: &str, who: &str, mode: Mode);
    fn changed(&self);
}

struct Hub {
    file: PathBuf,
    conf: Mutex<Conf>,
    /// Nombre de liens, pour savoir sans attendre s'il y a quelque chose à surveiller.
    count: AtomicUsize,
    home: Box<dyn Home>,
    end: Mutex<Option<Endpoint>>,
    gate: tokio::sync::Mutex<()>,
    live: Mutex<Vec<(String, Connection)>>,
    inbox: Mutex<Vec<(u64, Inbox)>>,
    cancel: Notify,
    /// Dernière séance rejointe : une nouvelle remplace les retours en attente.
    round: AtomicU64,
    /// Essais : tout reste sur cet ordinateur, les adresses sont échangées par ce dossier.
    local: Option<PathBuf>,
}
/// Reçu, en attente de l'accord de l'utilisateur.
enum Inbox {
    Note(Box<Pack>),
    Live(Box<Live>),
}
/// Séance « écrire à deux » dont on a reçu l'invitation.
struct Live {
    conn: Connection,
    s: SendStream,
    r: RecvStream,
    ep: Endpoint,
    who: String,
    /// Pour y revenir après une coupure.
    link: Target,
    title: String,
    mode: Mode,
}
/// Aperçu montré avant d'accepter.
#[derive(Serialize, Clone, Debug)]
pub struct Opened {
    id: u64,
    mode: Mode,
    title: String,
    who: String,
    size: u64,
    /// Projet entier : nombre de fichiers.
    files: Option<usize>,
    images: usize,
    /// Type de fichier d'une note de code.
    ext: Option<String>,
    excerpt: String,
}
static NEXT: AtomicU64 = AtomicU64::new(1);

impl Hub {
    fn load(dir: &Path, home: Box<dyn Home>, local: Option<PathBuf>) -> Arc<Hub> {
        let file = dir.join("partage.json");
        let conf: Conf = std::fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let count = AtomicUsize::new(conf.liens.len());
        Arc::new(Hub { file, conf: Mutex::new(conf), count, home, end: Mutex::default(), gate: Default::default(), live: Mutex::default(), inbox: Mutex::default(), cancel: Notify::new(), round: AtomicU64::new(0), local })
    }
    /// Change les réglages et les enregistre.
    fn edit<T>(&self, f: impl FnOnce(&mut Conf) -> T) -> Result<T, String> {
        let mut c = grab(&self.conf);
        let out = f(&mut c);
        if c.liens.is_empty() {
            c.cle = None;
        }
        self.count.store(c.liens.len(), Ordering::SeqCst);
        let json = serde_json::to_vec_pretty(&*c).map_err(|e| e.to_string())?;
        store::write_private(&self.file, &json).map_err(|e| format!("Impossible d'enregistrer le partage : {e}"))?;
        Ok(out)
    }

    async fn bind(&self, key: Option<SecretKey>) -> Result<Endpoint, String> {
        let host = key.is_some();
        let mut b = Endpoint::builder(presets::Minimal);
        if let Some(k) = key {
            b = b.secret_key(k).alpns(vec![ALPN.to_vec()]);
        }
        if self.local.is_some() {
            b = b.relay_mode(RelayMode::Disabled).clear_ip_transports().bind_addr("127.0.0.1:0").map_err(|e| e.to_string())?;
        } else {
            // certificats du système : un antivirus qui filtre le HTTPS ne bloque pas les relais
            b = b.relay_mode(RelayMode::Default).ca_tls_config(iroh::tls::CaTlsConfig::system()).proxy_from_env();
            b = if host {
                b.address_lookup(lookup::PkarrPublisher::n0_dns())
            } else {
                b.address_lookup(lookup::PkarrResolver::n0_dns()).address_lookup(lookup::DnsAddressLookup::n0_dns())
            };
        }
        let ep = b.bind().await.map_err(|e| format!("Impossible d'ouvrir la connexion : {e}"))?;
        if let (Some(dir), true) = (&self.local, host) {
            let at = ep.bound_sockets().first().map(|a| a.to_string()).unwrap_or_default();
            std::fs::create_dir_all(dir).and_then(|()| std::fs::write(dir.join(ep.id().to_string()), at)).map_err(|e| e.to_string())?;
        }
        Ok(ep)
    }
    fn address(&self, id: EndpointId) -> EndpointAddr {
        let at = self.local.as_ref().and_then(|d| std::fs::read_to_string(d.join(id.to_string())).ok()).and_then(|a| a.parse().ok());
        match at {
            Some(a) => EndpointAddr::new(id).with_ip_addr(a),
            None => EndpointAddr::new(id),
        }
    }
    /// Écoute seulement s'il y a un lien, avec la bonne clé ; s'arrête sinon.
    async fn sync(self: &Arc<Self>) -> Result<(), String> {
        let _one = self.gate.lock().await;
        let key = { let c = grab(&self.conf); (!c.liens.is_empty()).then(|| c.key()).flatten() };
        let cur = grab(&self.end).clone();
        if let Some(ep) = cur {
            if key.as_ref().is_some_and(|k| k.public() == ep.id()) {
                return Ok(());
            }
            *grab(&self.end) = None;
            ep.close().await;
        }
        if let Some(k) = key {
            let ep = self.bind(Some(k)).await?;
            *grab(&self.end) = Some(ep.clone());
            spawn(self.clone().serve(ep));
        }
        Ok(())
    }
    /// `sync` plus tard, sans attendre.
    fn sync_later(self: &Arc<Self>) {
        let me = self.clone();
        spawn(async move {
            let _ = me.sync().await;
            me.home.changed();
        });
    }

    /* ---------- celui qui partage ---------- */

    async fn create_project(self: &Arc<Self>, root: PathBuf, mode: Mode) -> Result<String, String> {
        let (me, dir) = (self.clone(), root.clone());
        spawn_blocking(move || me.home.weigh(&dir)).await.map_err(|e| e.to_string())??;
        self.link(0, Some(root), mode).await
    }
    async fn create(self: &Arc<Self>, note: u64, mode: Mode) -> Result<String, String> {
        if mode == Mode::Ensemble {
            self.home.check(note)?;
        }
        let me = self.clone();
        // la note doit pouvoir partir : sinon, autant le dire tout de suite
        spawn_blocking(move || me.home.pack(note, true)).await.map_err(|e| e.to_string())?.map_err(|e| match e {
            No::Arrete => "Cette note est verrouillée ou n'existe plus : elle ne peut pas être partagée.",
            No::Illisible => "Impossible de lire cette note.",
            No::Lourde => "Cette note est trop lourde pour être partagée (40 Mo au plus) : enlève des images.",
            No::Projet => No::Projet.friend(),
        })?;
        self.link(note, None, mode).await
    }
    /// Lien de cette note ou de ce projet, créé au besoin.
    async fn link(self: &Arc<Self>, note: u64, projet: Option<PathBuf>, mode: Mode) -> Result<String, String> {
        let (new, key) = (b64(&random::<16>()?), b64(&random::<32>()?));
        let jeton = self.edit(|c| {
            if let Some(l) = c.liens.iter().find(|l| l.note == note && l.projet == projet && l.mode == mode) {
                return Ok(l.jeton.clone());
            }
            if c.liens.len() >= MAX_LINKS {
                return Err("Tu as déjà beaucoup de liens : arrête ceux qui ne servent plus.".to_string());
            }
            if c.key().is_none() {
                c.cle = Some(key);
            }
            c.liens.push(Link { jeton: new.clone(), note, projet, mode, cree: store::now_ms(), ouvert: 0, dernier: None });
            Ok(new)
        })??;
        self.sync().await?;
        self.home.changed();
        Ok(jeton)
    }
    fn link_of(&self, l: &Link) -> Option<String> {
        let id = grab(&self.conf).key()?.public();
        let t = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(&l.jeton).ok()?.try_into().ok()?;
        Some(make_link(id, &t, l.projet.is_some()))
    }
    /// Retire des liens et raccroche ceux qui s'en servent.
    fn remove(self: &Arc<Self>, gone: impl Fn(&Link) -> bool) -> Result<bool, String> {
        if self.count.load(Ordering::SeqCst) == 0 || !grab(&self.conf).liens.iter().any(&gone) {
            return Ok(false);
        }
        let out: Vec<String> = grab(&self.conf).liens.iter().filter(|l| gone(l)).map(|l| l.jeton.clone()).collect();
        // oubliés en mémoire même si le disque refuse d'écrire
        let done = self.edit(|c| c.liens.retain(|l| !out.contains(&l.jeton)));
        for (_, c) in grab(&self.live).iter().filter(|(t, _)| out.contains(t)) {
            c.close(1u32.into(), b"arrete");
        }
        self.sync_later();
        done.map(|()| true)
    }
    /// Notes verrouillées, supprimées ou oubliées : leur lien s'arrête.
    fn prune(self: &Arc<Self>, st: &Store) {
        if self.count.load(Ordering::SeqCst) == 0 {
            return;
        }
        let _ = self.remove(|l| l.projet.is_none() && !st.data.notes.iter().any(|n| n.id == l.note && n.sealed.is_none()));
    }

    async fn serve(self: Arc<Self>, ep: Endpoint) {
        let slots = Arc::new(Semaphore::new(MAX_GUESTS));
        while let Some(inc) = ep.accept().await {
            let Ok(slot) = slots.clone().try_acquire_owned() else {
                inc.refuse();
                continue;
            };
            let me = self.clone();
            spawn(async move {
                let _slot = slot;
                if let Ok(Ok(conn)) = timeout(Duration::from_secs(10), async { inc.await }).await {
                    let id = conn.stable_id();
                    let _ = me.guest(conn).await;
                    grab(&me.live).retain(|(_, c)| c.stable_id() != id);
                }
            });
        }
    }
    async fn guest(self: &Arc<Self>, conn: Connection) -> Result<(), String> {
        let first = async {
            let (s, mut r) = conn.accept_bi().await.map_err(|e| e.to_string())?;
            let h: Hello = read_json(&mut r, 4096).await?;
            Ok::<_, String>((s, r, h))
        };
        let (mut s, mut r, hello) = timeout(Duration::from_secs(10), first).await.map_err(|_| "trop lent")??;
        let find = || grab(&self.conf).liens.iter().find(|l| l.jeton == hello.jeton).cloned();
        let link = find();
        // inscrit avant de lire la note : « Arrêter » coupe aussi un envoi en cours
        grab(&self.live).push((hello.jeton.clone(), conn.clone()));
        if let Some((l, root)) = link.as_ref().and_then(|l| l.projet.clone().map(|r| (l.clone(), r))) {
            return self.project(conn, s, r, &hello, l, root).await;
        }
        let pack = match &link {
            None => Err(No::Arrete),
            Some(l) => {
                let (me, note, full) = (self.clone(), l.note, l.mode == Mode::Copie);
                spawn_blocking(move || {
                    let p = me.home.pack(note, full)?;
                    let body = p.body().map_err(|_| No::Illisible)?;
                    let total = body.len() as u64 + p.images.iter().map(|i| i.1.len() as u64).sum::<u64>();
                    if full && (body.len() as u64 > MAX_NOTE || total > MAX_TOTAL) { Err(No::Lourde) } else { Ok((p, body)) }
                })
                .await
                .map_err(|e| e.to_string())?
            }
        };
        let (link, (pack, body)) = match (find(), pack) {
            (Some(l), Ok(p)) => (l, p),
            (l, p) => {
                let e = p.err().filter(|_| l.is_some()).unwrap_or(No::Arrete);
                return self.refuse(&conn, &mut s, e).await;
            }
        };
        let guest = who(&hello.nom);
        let copy = link.mode == Mode::Copie;
        let answer = Answer {
            non: None,
            mode: Some(link.mode),
            titre: pack.title.clone(),
            nom: grab(&self.conf).nom.clone(),
            note: if copy { body.len() as u64 } else { 0 },
            images: pack.images.iter().map(|(n, b)| Piece { nom: n.clone(), taille: b.len() as u64 }).collect(),
            projet: None,
        };
        write_frame(&mut s, &serde_json::to_vec(&answer).map_err(|e| e.to_string())?).await?;
        if copy {
            let send = async {
                for part in std::iter::once(&body).chain(pack.images.iter().map(|i| &i.1)) {
                    s.write_all(part).await.map_err(|e| e.to_string())?;
                }
                s.finish().map_err(|e| e.to_string())
            };
            timeout(Duration::from_secs(20 * 60), send).await.map_err(|_| "trop lent")??;
            // l'ami raccroche quand il a tout
            let _ = timeout(Duration::from_secs(120), conn.closed()).await;
            self.used(&link, &pack.title, &guest);
            conn.close(0u32.into(), b"");
            return Ok(());
        }
        // écrire à deux : il a d'abord vu l'invitation, puis il accepte (ou s'en va)
        let go = timeout(Duration::from_secs(15 * 60), read_frame(&mut r, 16)).await.map_err(|_| "trop lent")??;
        if go.as_deref() != Some(GO) || find().is_none() {
            conn.close(0u32.into(), b"");
            return Ok(());
        }
        self.used(&link, &pack.title, &guest);
        self.home.guest(link.note, bridge(conn.clone(), s, r, guest, 64));
        conn.closed().await;
        Ok(())
    }
    async fn refuse(&self, conn: &Connection, s: &mut SendStream, why: No) -> Result<(), String> {
        let a = Answer { non: Some(why), ..Default::default() };
        write_frame(s, &serde_json::to_vec(&a).map_err(|e| e.to_string())?).await?;
        let _ = s.finish();
        hang_up(conn, 5).await;
        Ok(())
    }
    /// Tout un projet : l'ami voit d'abord son nom et sa taille, puis il accepte (ou s'en va).
    async fn project(self: &Arc<Self>, conn: Connection, mut s: SendStream, mut r: RecvStream, hello: &Hello, link: Link, root: PathBuf) -> Result<(), String> {
        let (me, dir) = (self.clone(), root.clone());
        let Ok((title, files, size)) = spawn_blocking(move || me.home.weigh(&dir)).await.map_err(|e| e.to_string())? else {
            return self.refuse(&conn, &mut s, No::Projet).await;
        };
        let answer = Answer { mode: Some(link.mode), titre: title.clone(), nom: grab(&self.conf).nom.clone(), projet: Some((files, size)), ..Default::default() };
        write_frame(&mut s, &serde_json::to_vec(&answer).map_err(|e| e.to_string())?).await?;
        let go = timeout(Duration::from_secs(15 * 60), read_frame(&mut r, 16)).await.map_err(|_| "trop lent")??;
        if go.as_deref() != Some(GO) || !grab(&self.conf).liens.iter().any(|l| l.jeton == link.jeton) {
            conn.close(0u32.into(), b"");
            return Ok(());
        }
        let guest = who(&hello.nom);
        self.used(&link, &title, &guest);
        self.home.project_guest(root, guest.clone(), link.mode, bridge(conn.clone(), s, r, guest, 2));
        conn.closed().await;
        Ok(())
    }
    fn used(&self, link: &Link, title: &str, guest: &str) {
        let _ = self.edit(|c| {
            if let Some(l) = c.liens.iter_mut().find(|l| l.jeton == link.jeton) {
                l.ouvert = l.ouvert.saturating_add(1);
                l.dernier = Some(store::now_ms());
            }
        });
        self.home.opened(link.note, title, guest, link.mode);
        self.home.changed();
    }

    /* ---------- celui qui ouvre un lien ---------- */

    /// Lit un lien et ce qu'il donne. Rien n'est gardé ailleurs qu'en mémoire (`inbox`).
    async fn open(self: &Arc<Self>, text: &str, progress: impl Fn(u64, u64)) -> Result<Opened, String> {
        let link = read_link(text)?;
        if grab(&self.conf).key().is_some_and(|k| k.public() == link.id) {
            return Err("C'est ton propre lien : envoie-le à la personne qui doit recevoir la note.".into());
        }
        let ep = self.bind(None).await?;
        let res = tokio::select! {
            r = self.fetch(&ep, &link, progress) => r,
            _ = self.cancel.notified() => Err("Annulé.".into()),
        };
        let (opened, item) = match res {
            // une invitation garde sa connexion jusqu'à la réponse ; sinon, tout est déjà là
            Ok((o, Got::Live(conn, s, r))) => {
                let (who, title, mode) = (o.who.clone(), o.title.clone(), o.mode);
                (o, Inbox::Live(Box::new(Live { conn, s, r, ep, who, link, title, mode })))
            }
            r => {
                spawn(async move { ep.close().await });
                match r? {
                    (o, Got::Note(p)) => (o, Inbox::Note(p)),
                    _ => return Err("Ce qui a été reçu est illisible.".into()),
                }
            }
        };
        let old = {
            let mut b = grab(&self.inbox);
            b.push((opened.id, item));
            // réponses jamais données : les plus anciennes sont oubliées
            (b.len() > 3).then(|| b.remove(0).1)
        };
        drop_item(old);
        Ok(opened)
    }
    async fn fetch(&self, ep: &Endpoint, link: &Target, progress: impl Fn(u64, u64)) -> Result<(Opened, Got), String> {
        let conn = match timeout(Duration::from_secs(35), ep.connect(self.address(link.id), ALPN)).await {
            Ok(Ok(c)) => c,
            Ok(Err(e)) if format!("{e:?}").contains("application protocol") => {
                return Err("Vous n'avez pas la même version de Notes, ton ami et toi : mettez Notes à jour tous les deux.".into());
            }
            _ => {
                let online = self.local.is_some() || ep.home_relay_status().get().iter().any(|r| r.is_connected());
                return Err(if online {
                    "L'ordinateur de ton ami ne répond pas : il doit être allumé, avec Notes ouvert. Réessaie quand c'est le cas."
                } else {
                    "Impossible de se connecter : vérifie ta connexion à Internet. Au Wi-Fi d'une école ou d'une entreprise, ce genre de lien peut être bloqué."
                }
                .into());
            }
        };
        let lost = |_| "La connexion s'est coupée. Réessaie : ton ami doit garder Notes ouvert.".to_string();
        let slow = |_| "L'ordinateur de ton ami met trop de temps à répondre. Réessaie.".to_string();
        let (mut s, mut r) = conn.open_bi().await.map_err(|e| lost(e.to_string()))?;
        let hello = Hello { jeton: b64(&link.token), nom: grab(&self.conf).nom.clone() };
        write_frame(&mut s, &serde_json::to_vec(&hello).map_err(|e| e.to_string())?).await.map_err(lost)?;
        let a: Answer = timeout(Duration::from_secs(60), read_json(&mut r, 1024 * 1024)).await.map_err(slow)?.map_err(lost)?;
        if let Some(no) = a.non {
            conn.close(0u32.into(), b"");
            return Err(no.friend().into());
        }
        let mut o = Opened { id: NEXT.fetch_add(1, Ordering::SeqCst), mode: a.mode.ok_or("Ce lien vient d'une autre version de Notes.")?, title: a.titre, who: who(&a.nom), size: 0, files: None, images: 0, ext: None, excerpt: String::new() };
        if link.project != a.projet.is_some() {
            conn.close(0u32.into(), b"");
            return Err("Ce qui a été reçu est illisible.".into());
        }
        if o.mode == Mode::Ensemble || link.project {
            (o.files, o.size) = (a.projet.map(|p| p.0), a.projet.map_or(0, |p| p.1));
            o.title = Pack::read(&o.title, br#"{"md":false,"ext":null,"blocs":[]}"#, &[], &[])?.title;
            return Ok((o, Got::Live(conn, s, r)));
        }
        let total = a.images.iter().fold(a.note, |n, p| n.saturating_add(p.taille));
        if a.note > MAX_NOTE || total > MAX_TOTAL || a.images.len() > MAX_IMAGES {
            conn.close(0u32.into(), b"");
            return Err(No::Lourde.friend().into());
        }
        let mut data = Vec::new();
        let mut buf = vec![0u8; 64 * 1024];
        while (data.len() as u64) < total {
            let left = (total - data.len() as u64).min(buf.len() as u64) as usize;
            match timeout(Duration::from_secs(45), r.read(&mut buf[..left])).await.map_err(slow)?.map_err(|e| lost(e.to_string()))? {
                Some(n) => data.extend_from_slice(&buf[..n]),
                None => return Err(lost(String::new())),
            }
            progress(data.len() as u64, total);
        }
        conn.close(0u32.into(), b"");
        let (body, rest) = data.split_at(a.note as usize);
        let p = Pack::read(&o.title, body, &a.images, rest)?;
        let text = txt::to_plain(&txt::for_office(&p.blocks.iter().filter(|b| b.kind != Kind::Img).take(60).cloned().collect::<Vec<_>>()), "\n", true);
        o.excerpt = text.trim().chars().take(400).collect();
        (o.title, o.size, o.images, o.ext) = (p.title.clone(), total, p.images.len(), p.ext.clone());
        Ok((o, Got::Note(Box::new(p))))
    }
    fn take(&self, id: u64) -> Option<Inbox> {
        let mut b = grab(&self.inbox);
        let i = b.iter().position(|x| x.0 == id)?;
        Some(b.remove(i).1)
    }
    /// Accepte une invitation à écrire à deux, et y revient tout seul après une coupure.
    /// Pour un projet, rend son nouveau dossier (`make` le crée et commence à le remplir).
    async fn join<F>(self: &Arc<Self>, id: u64, make: impl FnOnce(String, String, String, Mode, Channel) -> F) -> Result<Option<PathBuf>, String>
    where
        F: std::future::Future<Output = Result<(String, PathBuf), String>>,
    {
        let Some(Inbox::Live(l)) = self.take(id) else { return Err("Cette invitation n'est plus là : colle le lien à nouveau.".into()) };
        let Live { conn, mut s, r, ep, who, link, title, mode } = *l;
        if conn.close_reason().is_some() || write_frame(&mut s, GO).await.is_err() {
            ep.close().await;
            return Err("La connexion s'est coupée : colle le lien à nouveau. Ton ami doit garder Notes ouvert.".into());
        }
        if link.project {
            let ch = bridge(conn.clone(), s, r, who.clone(), 2);
            let (id, dir) = match make(title, who, make_link(link.id, &link.token, true), mode, ch).await {
                Ok(x) => x,
                Err(e) => {
                    conn.close(0u32.into(), b"");
                    ep.close().await;
                    return Err(e);
                }
            };
            dial(id, String::new(), Some((ep, conn, link)));
            return Ok(Some(dir));
        }
        let round = self.round.fetch_add(1, Ordering::SeqCst) + 1;
        self.home.join(bridge(conn.clone(), s, r, who, 64));
        let me = self.clone();
        spawn(async move {
            me.stay(&ep, conn, link, round).await;
            ep.close().await;
        });
        Ok(None)
    }
    async fn stay(&self, ep: &Endpoint, mut conn: Connection, link: Target, round: u64) {
        loop {
            conn.closed().await;
            // « écrire à deux » a le temps de voir la fin et de dire s'il veut revenir
            let mut wait = if self.local.is_some() { 300 } else { 1500 };
            conn = loop {
                tokio::time::sleep(Duration::from_millis(wait)).await;
                if !self.home.wants_back() || self.round.load(Ordering::SeqCst) != round {
                    return;
                }
                wait = (wait * 2).clamp(3000, 10_000);
                match self.fetch(ep, &link, |_, _| {}).await {
                    Ok((o, Got::Live(c, mut s, r))) => {
                        if self.home.wants_back() && self.round.load(Ordering::SeqCst) == round && write_frame(&mut s, GO).await.is_ok() {
                            self.home.join(bridge(c.clone(), s, r, o.who, 64));
                            break c;
                        }
                        c.close(0u32.into(), b"");
                    }
                    Err(e) if e == No::Arrete.friend() => return self.home.lost(&e),
                    _ => {}
                }
            };
        }
    }
    /// Rend pourquoi il ne faut plus essayer.
    async fn keep(&self, id: &str, text: &str, first: Option<(Endpoint, Connection, Target)>) -> Option<String> {
        let wanted = || crate::commun::wanted(id);
        // attend la fin de la connexion, ou que le projet soit refermé ici
        let over = |conn: Connection| async move {
            while timeout(Duration::from_secs(2), conn.closed()).await.is_err() {
                if !wanted() {
                    hang_up(&conn, 3).await;
                }
            }
        };
        let (mut ep, link) = match first {
            Some((ep, conn, link)) => {
                over(conn).await;
                (Some(ep), link)
            }
            None => (None, read_link(text).ok()?),
        };
        let mut wait = if self.local.is_some() { 300 } else { 1500 };
        let mut why = None;
        while wanted() {
            if ep.is_none() {
                ep = self.bind(None).await.ok();
            }
            let Some(e) = &ep else {
                tokio::time::sleep(Duration::from_secs(20)).await;
                continue;
            };
            match self.fetch(e, &link, |_, _| {}).await {
                Ok((_, Got::Live(c, mut s, r))) => {
                    if wanted() && write_frame(&mut s, GO).await.is_ok() {
                        crate::commun::again(id, bridge(c.clone(), s, r, String::new(), 2)).await;
                        over(c).await;
                        wait = 1500;
                    } else {
                        c.close(0u32.into(), b"");
                    }
                }
                Err(e) if e == No::Arrete.friend() => {
                    why = Some("Le partage de ce projet est arrêté. Le dossier et ses fichiers restent chez toi.".into());
                    break;
                }
                _ => {}
            }
            for _ in 0..wait / 250 {
                if !wanted() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            wait = (wait * 2).clamp(3000, 45_000);
        }
        if let Some(e) = ep {
            e.close().await;
        }
        why
    }
    /// Notes se ferme : les autres le savent tout de suite.
    async fn close(&self) {
        let ep = grab(&self.end).take();
        let _ = timeout(Duration::from_millis(1200), async {
            if let Some(ep) = ep {
                ep.close().await;
            }
        })
        .await;
    }
}
enum Got {
    Note(Box<Pack>),
    Live(Connection, SendStream, RecvStream),
}
fn drop_item(item: Option<Inbox>) {
    if let Some(Inbox::Live(l)) = item {
        spawn(async move {
            l.conn.close(0u32.into(), b"");
            l.ep.close().await;
        });
    }
}

/* ------------------------------ Notes ------------------------------ */

static HUB: OnceLock<Arc<Hub>> = OnceLock::new();

struct AppHome(AppHandle);
impl Home for AppHome {
    fn weigh(&self, root: &Path) -> Result<(String, usize, u64), String> {
        let (files, size) = crate::commun::weigh(root)?;
        Ok((root.file_name().map_or("Projet".into(), |n| n.to_string_lossy().into_owned()), files, size))
    }
    fn project_guest(&self, root: PathBuf, who: String, mode: Mode, ch: Channel) {
        let app = self.0.clone();
        spawn(async move { crate::commun::host(&app, &root, who, mode, ch).await });
    }
    fn pack(&self, note: u64, full: bool) -> Result<Pack, No> {
        pack_note(&self.0.state::<Db>(), note, full)
    }
    fn guest(&self, note: u64, ch: Channel) {
        crate::ensemble::host(&self.0, note, ch);
    }
    fn join(&self, ch: Channel) {
        crate::ensemble::join(&self.0, ch);
    }
    fn check(&self, note: u64) -> Result<(), String> {
        crate::ensemble::check(&self.0, note)
    }
    fn wants_back(&self) -> bool {
        crate::ensemble::wants_back(&self.0)
    }
    fn lost(&self, why: &str) {
        let _ = self.0.emit("share-lost", why);
    }
    fn opened(&self, note: u64, title: &str, who: &str, mode: Mode) {
        let _ = self.0.emit("share-opened", serde_json::json!({ "note": note, "title": title, "who": who, "mode": mode }));
    }
    fn changed(&self) {
        let _ = self.0.emit("share-changed", ());
    }
}

/// Au lancement : les liens gardés remarchent. Sans lien, rien ne s'ouvre sur le réseau.
pub fn init(app: &AppHandle, dir: &Path) {
    // moyen d'essai, jamais dans la version installée
    let local = if cfg!(debug_assertions) { std::env::var_os("NOTES_PARTAGE_LOCAL").map(PathBuf::from) } else { None };
    let hub = Hub::load(dir, Box::new(AppHome(app.clone())), local);
    if HUB.set(hub.clone()).is_ok() && hub.count.load(Ordering::SeqCst) > 0 {
        spawn(async move {
            // la fenêtre d'abord
            tokio::time::sleep(Duration::from_secs(2)).await;
            hub.sync_later();
        });
    }
}
/// À chaque enregistrement de data.json : une note verrouillée, supprimée ou oubliée n'est plus partagée.
pub fn prune(st: &Store) {
    if let Some(h) = HUB.get() {
        h.prune(st);
    }
}
pub fn close_all() {
    crate::commun::close_all();
    if let Some(h) = HUB.get().filter(|h| grab(&h.end).is_some()) {
        tauri::async_runtime::block_on(h.close());
    }
}
/// Nom montré à l'autre, tel qu'il est réglé ici.
pub fn my_name() -> String {
    HUB.get().map_or(String::new(), |h| grab(&h.conf).nom.clone())
}
/// Dossier d'un projet renommé, ou projet retiré de Notes (`None`) : son lien suit, ou s'arrête.
pub fn project_moved(from: &Path, to: Option<&Path>) {
    let Some(h) = HUB.get() else { return };
    let here = |l: &Link| l.projet.as_deref() == Some(from);
    match to {
        None => {
            let _ = h.remove(here);
        }
        Some(to) if grab(&h.conf).liens.iter().any(here) => {
            let _ = h.edit(|c| c.liens.iter_mut().filter(|l| here(l)).for_each(|l| l.projet = Some(to.into())));
        }
        _ => {}
    }
}
/// Reste relié à un projet rejoint tant qu'il est ouvert ici (`commun::wanted`), et y revient après une
/// coupure, même des jours plus tard. `first` : la connexion qu'on a déjà.
pub(crate) fn dial(id: String, link: String, first: Option<(Endpoint, Connection, Target)>) {
    static BUSY: Mutex<Vec<String>> = Mutex::new(Vec::new());
    let Some(hub) = HUB.get().cloned() else { return };
    {
        let mut b = grab(&BUSY);
        if b.contains(&id) {
            return; // déjà en train d'essayer
        }
        b.push(id.clone());
    }
    spawn(async move {
        let lost = hub.keep(&id, &link, first).await;
        grab(&BUSY).retain(|x| *x != id);
        if let Some(why) = lost {
            crate::commun::lost(&id, &why).await;
        }
    });
}
fn hub() -> Result<&'static Arc<Hub>, String> {
    HUB.get().ok_or_else(|| "Le partage n'est pas prêt : réessaie dans un instant.".into())
}

#[derive(Serialize, Debug)]
pub struct ShareLink {
    id: String,
    note: u64,
    /// Dossier, pour un projet entier.
    project: Option<PathBuf>,
    title: String,
    mode: Mode,
    url: String,
    created: i64,
    opened: u32,
    last: Option<i64>,
}
#[derive(Serialize, Debug)]
pub struct Shares {
    name: String,
    /// `off` (aucun lien), `wait` (connexion en cours, ou pas d'Internet) ou `ready`.
    state: &'static str,
    links: Vec<ShareLink>,
}
/// Mes liens et leur état.
#[tauri::command]
pub fn share_status(db: State<Db>) -> Result<Shares, String> {
    let h = hub()?;
    let st = crate::lock(&db);
    h.prune(&st);
    let conf = grab(&h.conf).clone();
    let links: Vec<ShareLink> = conf
        .liens
        .iter()
        .rev()
        .filter_map(|l| {
            let title = match &l.projet {
                Some(p) => p.file_name().map_or("Projet".into(), |n| n.to_string_lossy().into_owned()),
                None => st.data.notes.iter().find(|n| n.id == l.note)?.title.clone(),
            };
            Some(ShareLink { id: l.jeton.clone(), note: l.note, project: l.projet.clone(), title, mode: l.mode, url: h.link_of(l)?, created: l.cree, opened: l.ouvert, last: l.dernier })
        })
        .collect();
    if !links.is_empty() && grab(&h.end).is_none() {
        // la connexion n'avait pas pu s'ouvrir : nouvel essai
        let h = h.clone();
        spawn(async move { h.sync().await });
    }
    let ready = grab(&h.end).as_ref().is_some_and(|ep| h.local.is_some() || ep.home_relay_status().get().iter().any(|r| r.is_connected()));
    Ok(Shares { name: conf.nom, state: if links.is_empty() { "off" } else if ready { "ready" } else { "wait" }, links })
}
/// Crée le lien d'une note (ou rend celui qui existe déjà) ; renvoie son identifiant.
#[tauri::command]
pub async fn share_create(id: u64, mode: Mode) -> Result<String, String> {
    hub()?.create(id, mode).await
}
/// Même chose pour un projet entier.
#[tauri::command]
pub async fn share_project(root: String, mode: Mode) -> Result<String, String> {
    hub()?.create_project(PathBuf::from(root), mode).await
}
#[tauri::command]
pub async fn share_stop(id: String) -> Result<(), String> {
    hub()?.remove(|l| l.jeton == id).map(|_| ())
}
/// Nom montré à l'autre personne.
#[tauri::command]
pub async fn share_name(name: String) -> Result<(), String> {
    hub()?.edit(|c| c.nom = clean_name(&name))
}
/// Ouvre un lien reçu (progression : `share-progress`). Rien n'est enregistré.
#[tauri::command]
pub async fn share_open(app: AppHandle, link: String) -> Result<Opened, String> {
    let last = Mutex::new(std::time::Instant::now());
    hub()?
        .open(&link, move |got, total| {
            let mut t = grab(&last);
            if t.elapsed() > Duration::from_millis(150) || got == total {
                *t = std::time::Instant::now();
                let _ = app.emit("share-progress", serde_json::json!({ "got": got, "total": total }));
            }
        })
        .await
}
#[tauri::command]
pub async fn share_cancel() -> Result<(), String> {
    hub()?.cancel.notify_waiters();
    Ok(())
}
#[derive(Serialize, Debug)]
pub struct Received {
    title: String,
    md: bool,
    ext: Option<String>,
    blocks: Vec<Block>,
    images: Vec<PhoneImage>,
}
/// La note reçue, donnée une seule fois à l'interface, qui l'ajoute aux notes.
#[tauri::command]
pub async fn share_take(id: u64) -> Result<Received, String> {
    let Some(Inbox::Note(p)) = hub()?.take(id) else { return Err("Cette note n'est plus là : colle le lien à nouveau.".into()) };
    let images = p
        .images
        .iter()
        .map(|(path, b)| {
            let mime = images::sniff(b).and_then(images::mime).unwrap_or("image/png");
            PhoneImage { path: path.clone(), data: format!("data:{mime};base64,{}", crate::ext::base64(b)) }
        })
        .collect();
    Ok(Received { title: p.title, md: p.md, ext: p.ext, blocks: p.blocks, images })
}
/// Accepte d'écrire à deux, ou de recevoir un projet : rend alors son nouveau dossier.
#[tauri::command]
pub async fn share_join(app: AppHandle, id: u64) -> Result<Option<PathBuf>, String> {
    hub()?.join(id, |title, who, link, mode, ch| async move { crate::commun::join(&app, &title, &who, link, mode, ch).await }).await
}
/// L'utilisateur n'en veut pas.
#[tauri::command]
pub async fn share_drop(id: u64) -> Result<(), String> {
    drop_item(hub()?.take(id));
    Ok(())
}
/// Lien de partage copié dans le presse-papiers ; rien d'autre n'en sort.
#[tauri::command]
pub async fn share_clipboard(app: AppHandle) -> Option<String> {
    let text = spawn_blocking(move || clipboard_text(&app)).await.ok()??;
    let l = read_link(&text).ok()?;
    // pas le sien : on vient de le copier pour l'envoyer
    let mine = hub().ok().is_some_and(|h| grab(&h.conf).key().is_some_and(|k| k.public() == l.id));
    (!mine).then(|| make_link(l.id, &l.token, l.project))
}
#[cfg(windows)]
fn clipboard_text(_app: &AppHandle) -> Option<String> {
    crate::ocr::clipboard_text()
}
#[cfg(target_os = "macos")]
fn clipboard_text(_app: &AppHandle) -> Option<String> {
    let out = std::process::Command::new("/usr/bin/pbpaste").env("LC_CTYPE", "UTF-8").output().ok()?;
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}
#[cfg(not(any(windows, target_os = "macos")))]
fn clipboard_text(app: &AppHandle) -> Option<String> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD).request_text(move |_, t| {
            let _ = tx.send(t.map(str::to_string));
        });
    })
    .ok()?;
    rx.recv_timeout(Duration::from_secs(1)).ok()?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;
    use tauri::async_runtime::block_on;

    type Packs = Arc<Mutex<HashMap<u64, Result<Pack, No>>>>;
    #[derive(Clone, Default)]
    struct Fake {
        packs: Packs,
        guests: Arc<Mutex<Vec<(u64, Channel)>>>,
        joined: Arc<Mutex<Vec<Channel>>>,
        opened: Arc<Mutex<Vec<(String, Mode)>>>,
        back: Arc<Mutex<bool>>,
        lost: Arc<Mutex<Vec<String>>>,
        projects: Arc<Mutex<Vec<(PathBuf, String, Channel)>>>,
    }
    /// Rejoint une note (aucun projet ici : `commun::essais`).
    async fn enter(h: &Arc<Hub>, id: u64) -> Result<Option<PathBuf>, String> {
        h.join(id, |_, _, _, _, ch| async move {
            // le temps que l'accord arrive chez l'autre
            tokio::time::sleep(Duration::from_millis(800)).await;
            drop(ch);
            Err("pas un projet".into())
        })
        .await
    }
    impl Home for Fake {
        fn weigh(&self, root: &Path) -> Result<(String, usize, u64), String> {
            root.ends_with("Mon projet").then(|| ("Mon projet".into(), 12, 3456)).ok_or("introuvable".into())
        }
        fn project_guest(&self, root: PathBuf, who: String, _: Mode, ch: Channel) {
            grab(&self.projects).push((root, who, ch));
        }
        fn pack(&self, note: u64, _full: bool) -> Result<Pack, No> {
            grab(&self.packs).get(&note).cloned().unwrap_or(Err(No::Arrete))
        }
        fn guest(&self, note: u64, ch: Channel) {
            grab(&self.guests).push((note, ch));
        }
        fn join(&self, ch: Channel) {
            grab(&self.joined).push(ch);
        }
        fn check(&self, note: u64) -> Result<(), String> {
            if note == 99 { Err("Pas celle-ci.".into()) } else { Ok(()) }
        }
        fn wants_back(&self) -> bool {
            *grab(&self.back)
        }
        fn lost(&self, why: &str) {
            grab(&self.lost).push(why.into());
        }
        fn opened(&self, _: u64, _: &str, who: &str, mode: Mode) {
            grab(&self.opened).push((who.into(), mode));
        }
        fn changed(&self) {}
    }
    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-partage-{tag}-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::SeqCst)));
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    /// Deux « ordinateurs » dans le même processus, reliés en direct sur 127.0.0.1.
    struct Duo {
        a: Arc<Hub>,
        fa: Fake,
        b: Arc<Hub>,
        fb: Fake,
        dir: PathBuf,
    }
    fn duo(tag: &str) -> Duo {
        let dir = tmp(tag);
        let (fa, fb) = (Fake::default(), Fake::default());
        for x in ["a", "b", "local"] {
            std::fs::create_dir_all(dir.join(x)).unwrap();
        }
        let (a, b) = (Hub::load(&dir.join("a"), Box::new(fa.clone()), Some(dir.join("local"))), Hub::load(&dir.join("b"), Box::new(fb.clone()), Some(dir.join("local"))));
        Duo { a, fa, b, fb, dir }
    }
    fn png(n: usize) -> Vec<u8> {
        let mut v = b"\x89PNG\r\n\x1a\n".to_vec();
        v.extend((0..n).map(|i| (i * 31 % 251) as u8));
        v
    }
    fn note(title: &str, text: &str) -> Pack {
        Pack { title: title.into(), blocks: txt::from_txt(text), ..Default::default() }
    }
    fn wait(what: &str, f: impl Fn() -> bool) {
        let t = Instant::now();
        while !f() {
            assert!(t.elapsed() < Duration::from_secs(12), "trop long : {what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }
    async fn link(h: &Arc<Hub>, id: u64, mode: Mode) -> String {
        let t = h.create(id, mode).await.unwrap();
        let l = grab(&h.conf).liens.iter().find(|l| l.jeton == t).cloned().unwrap();
        h.link_of(&l).unwrap()
    }

    /// Par le vrai Internet : recherche de l'ordinateur par sa clé, relais public, puis la note et son image.
    /// Lancé par `.github/workflows/essai-fenetres.yml` ; pas à chaque `cargo test` (il faut un réseau ouvert).
    #[test]
    #[ignore]
    fn par_internet() {
        let dir = tmp("internet");
        let (fa, fb) = (Fake::default(), Fake::default());
        for x in ["a", "b"] {
            std::fs::create_dir_all(dir.join(x)).unwrap();
        }
        let (a, b) = (Hub::load(&dir.join("a"), Box::new(fa.clone()), None), Hub::load(&dir.join("b"), Box::new(fb), None));
        let mut p = note("Essai", "Bonjour d'un ordinateur à l'autre");
        p.images = vec![("photo.png".into(), png(700_000))];
        grab(&fa.packs).insert(5, Ok(p));
        block_on(async {
            let l = link(&a, 5, Mode::Copie).await;
            // le temps que le relais et l'annuaire connaissent cet ordinateur
            let t = Instant::now();
            let got = loop {
                match b.open(&l, |_, _| {}).await {
                    Ok(o) => break o,
                    Err(e) => assert!(t.elapsed() < Duration::from_secs(90), "{e}"),
                }
                tokio::time::sleep(Duration::from_secs(3)).await;
            };
            println!("reçu en {:?} : {got:?}", t.elapsed());
            assert_eq!((got.title.as_str(), got.images), ("Essai", 1));
        });
        wait("l'hôte sait que c'est reçu", || grab(&fa.opened).len() == 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn liens() {
        let (id, token) = (SecretKey::from_bytes(&[7; 32]).public(), [9u8; 16]);
        let l = make_link(id, &token, false);
        assert!(l.starts_with("https://raw.githubusercontent.com/Neoofix/Application-Note/main/docs/partage.svg#notes-") && l.len() < 200, "{l}");
        assert_eq!(read_link(&l), Ok(Target { id, token, project: false }));
        let code = l.split_once('#').unwrap().1;
        for t in [format!("Salut ! tiens : <{l}> dis-moi"), format!("  {code}\n"), format!("voir mes notes-de-cours puis {l}."), format!("https://exemple.fr/#{code}")] {
            assert_eq!(read_link(&t), Ok(Target { id, token, project: false }), "{t}");
        }
        // coupé, une lettre changée, vide, autre chose
        for t in [&l[..l.len() - 5], &l.replace("#notes-Ae", "#notes-Af"), "https://x.fr/#notes-", &format!("{l}abcd")] {
            assert_eq!(read_link(t), Err(BROKEN.into()), "{t}");
        }
        for t in ["", "bonjour", "mes notes-de-cours", "https://discord.com"] {
            assert_eq!(read_link(t), Err(NOT_A_LINK.into()), "{t}");
        }
        // version suivante du format
        let mut b = vec![2u8; 60];
        b.extend(check(&b));
        assert!(read_link(&format!("#notes-{}", b64(&b))).unwrap_err().contains("plus récente"));
        assert_eq!(clean_name("  Lé\u{202E}a\n "), "Léa");
        assert_eq!((who(""), clean_name(&"x".repeat(90)).len()), ("Quelqu'un".into(), 40));
    }

    #[test]
    fn copie_avec_images() {
        let d = duo("copie");
        let text = "**Gras** et [COULEUR:#ff0000]rouge[/COULEUR]\r\n☑ fait\r\n◐ en cours\r\n| a | b |\r\n| --- | --- |\r\n| 1 | 2 |\r\n[IMAGE:../images/été 1.png|320]\r\n[IMAGE:absente.png]\r\n[[Autre note]]";
        let mut p = note("Cours : la cellule", text);
        p.images = vec![("../images/été 1.png".into(), png(5000))];
        grab(&d.fa.packs).insert(1, Ok(p.clone()));
        block_on(async {
            assert!(grab(&d.a.end).is_none(), "rien n'écoute sans lien");
            d.a.edit(|c| c.nom = "Léa".into()).unwrap();
            d.b.edit(|c| c.nom = "Tom".into()).unwrap();
            let l = link(&d.a, 1, Mode::Copie).await;
            assert_eq!(link(&d.a, 1, Mode::Copie).await, l, "un seul lien par note");
            assert!(d.a.open(&l, |_, _| {}).await.unwrap_err().contains("propre lien"));
            let seen = Arc::new(Mutex::new((0, 0)));
            let s2 = seen.clone();
            let o = d.b.open(&format!("tiens {l}"), move |g, t| *grab(&s2) = (g, t)).await.unwrap();
            assert_eq!((o.title.as_str(), o.who.as_str(), o.images, o.mode), ("Cours : la cellule", "Léa", 1, Mode::Copie));
            assert!(o.size > 5000 && *grab(&seen) == (o.size, o.size) && o.excerpt.starts_with("Gras et rouge"), "{o:?}");
            let Some(Inbox::Note(r)) = d.b.take(o.id) else { panic!() };
            assert!(d.b.take(o.id).is_none(), "donnée une seule fois");
            assert_eq!(r.images, vec![("0/été-1.png".to_string(), png(5000))]);
            let img: Vec<_> = r.blocks.iter().filter(|b| b.kind == Kind::Img).collect();
            assert!(img.len() == 1 && img[0].img.as_deref() == Some("0/été-1.png") && img[0].width == Some(320));
            assert!(r.blocks.iter().any(|b| b.runs.first().is_some_and(|r| r.text == "(image absente)")));
            // le reste est identique
            let same = |v: &[Block]| v.iter().filter(|b| b.kind != Kind::Img && !b.runs.first().is_some_and(|r| r.text == "(image absente)")).cloned().collect::<Vec<_>>();
            assert_eq!(same(&r.blocks), same(&p.blocks));
            // la version du moment
            grab(&d.fa.packs).insert(1, Ok(note("Autre titre", "x")));
            assert_eq!(d.b.open(&l, |_, _| {}).await.unwrap().title, "Autre titre");
        });
        wait("compteur", || grab(&d.a.conf).liens[0].ouvert == 2);
        assert_eq!(*grab(&d.fa.opened), vec![("Tom".to_string(), Mode::Copie); 2]);
        // la clé reste entre deux lancements, dans un fichier que les autres comptes ne lisent pas
        let file = d.dir.join("a/partage.json");
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&file).unwrap().permissions()) & 0o777, 0o600);
        let l = block_on(link(&d.a, 1, Mode::Copie));
        block_on(d.a.close());
        let again = Hub::load(&d.dir.join("a"), Box::new(d.fa.clone()), Some(d.dir.join("local")));
        block_on(async {
            again.sync().await.unwrap();
            assert_eq!(d.b.open(&l, |_, _| {}).await.unwrap().title, "Autre titre");
        });
    }

    /// Projet entier : l'ami voit son nom et sa taille, puis entre ; son lien suit un dossier renommé et s'arrête avec lui.
    #[test]
    fn projet_entier() {
        let d = duo("projet");
        block_on(async {
            assert!(d.a.create_project("/ailleurs".into(), Mode::Ensemble).await.is_err());
            let made = d.a.create_project("/x/Mon projet".into(), Mode::Ensemble).await.unwrap();
            let l = grab(&d.a.conf).liens.iter().find(|l| l.jeton == made).cloned().unwrap();
            let url = d.a.link_of(&l).unwrap();
            assert!(read_link(&url).unwrap().project);
            d.a.prune(&Store::load(tmp("vide")));
            let o = d.b.open(&url, |_, _| {}).await.unwrap();
            assert_eq!((o.title.as_str(), o.files, o.size, o.mode), ("Mon projet", Some(12), 3456, Mode::Ensemble));
            assert!(grab(&d.fa.projects).is_empty(), "rien avant d'avoir accepté");
            assert_eq!(enter(&d.b, o.id).await.unwrap_err(), "pas un projet");
            wait("entré", || grab(&d.fa.projects).len() == 1);
            d.a.edit(|c| c.liens[0].projet = Some("/x/parti".into())).unwrap();
            assert_eq!(d.b.open(&url, |_, _| {}).await.unwrap_err(), No::Projet.friend());
            d.a.remove(|l| l.projet.is_some()).unwrap();
            assert!(d.b.open(&url, |_, _| {}).await.is_err());
        });
    }
    #[test]
    fn lien_arrete() {
        let d = duo("arret");
        grab(&d.fa.packs).insert(1, Ok(note("Une", "x")));
        grab(&d.fa.packs).insert(2, Ok(note("Deux", "y")));
        block_on(async {
            let (l1, l2) = (link(&d.a, 1, Mode::Copie).await, link(&d.a, 2, Mode::Copie).await);
            assert_ne!(l1, l2);
            assert_eq!(d.b.open(&l1, |_, _| {}).await.unwrap().title, "Une");
            assert!(d.a.remove(|l| l.note == 1).unwrap());
            assert_eq!(d.b.open(&l1, |_, _| {}).await.unwrap_err(), No::Arrete.friend());
            assert_eq!(d.b.open(&l2, |_, _| {}).await.unwrap().title, "Deux");
            // jeton inventé avec la bonne adresse
            let id = grab(&d.a.conf).key().unwrap().public();
            assert_eq!(d.b.open(&make_link(id, &[0; 16], false), |_, _| {}).await.unwrap_err(), No::Arrete.friend());
            // verrouillée entre-temps, trop lourde
            grab(&d.fa.packs).insert(2, Err(No::Arrete));
            assert_eq!(d.b.open(&l2, |_, _| {}).await.unwrap_err(), No::Arrete.friend());
            assert!(d.a.create(2, Mode::Copie).await.unwrap_err().contains("verrouillée"));
            grab(&d.fa.packs).insert(2, Err(No::Lourde));
            assert_eq!(d.b.open(&l2, |_, _| {}).await.unwrap_err(), No::Lourde.friend());
            // dernier lien arrêté : plus rien n'écoute, la clé est oubliée
            d.a.remove(|_| true).unwrap();
            d.a.sync().await.unwrap();
            assert!(grab(&d.a.end).is_none() && grab(&d.a.conf).cle.is_none());
            // un nouveau lien : autre clé
            grab(&d.fa.packs).insert(2, Ok(note("Deux", "y")));
            let l3 = link(&d.a, 2, Mode::Copie).await;
            assert_ne!(read_link(&l3).unwrap().id, id);
            assert_eq!(d.b.open(&l3, |_, _| {}).await.unwrap().title, "Deux");
        });
    }

    #[test]
    fn note_verrouillee_ou_supprimee() {
        let d = duo("verrou");
        let mut st = Store::load(d.dir.join("notes"));
        let ids: Vec<u64> = (0..4).map(|_| st.create(None).id).collect();
        for id in &ids {
            grab(&d.fa.packs).insert(*id, Ok(note("N", "x")));
        }
        block_on(async {
            for id in &ids {
                link(&d.a, *id, Mode::Copie).await;
            }
        });
        let left = || grab(&d.a.conf).liens.iter().map(|l| l.note).collect::<Vec<_>>();
        d.a.prune(&st);
        assert_eq!(left().len(), 4);
        st.seal(ids[0], &crate::chiffre::new_key("secret", crate::chiffre::COST_TEST).unwrap()).unwrap();
        st.trash(ids[1]).unwrap();
        st.delete(ids[2]);
        d.a.prune(&st);
        assert_eq!(left(), vec![ids[3]]);
        // et, même sans ce passage, une note verrouillée ne part jamais
        let db: Db = Mutex::new(st);
        assert!(matches!(pack_note(&db, ids[0], true), Err(No::Arrete)));
        assert!(matches!(pack_note(&db, ids[1], true), Err(No::Arrete)));
        assert!(pack_note(&db, ids[3], true).is_ok());
    }

    #[test]
    fn vraie_note_prete_a_partir() {
        let dir = tmp("vraie");
        let proj = dir.join("Projet");
        std::fs::create_dir_all(proj.join("images")).unwrap();
        std::fs::create_dir_all(proj.join("Cours")).unwrap();
        std::fs::write(proj.join("images/a.png"), png(10)).unwrap();
        std::fs::write(proj.join("images/faux.png"), b"mot de passe").unwrap();
        std::fs::write(proj.join("Cours/Bio.md"), "# Bio\n\n- [ ] lire\n\n![](../images/a.png)\n![](../images/faux.png)\n").unwrap();
        std::fs::write(proj.join("script.py"), "print('é')\n").unwrap();
        let mut st = Store::load(dir.join("app"));
        st.data.settings.projects = vec![proj.to_string_lossy().into_owned()];
        let bio = st.open_file(&proj.join("Cours/Bio.md")).unwrap().id;
        let py = st.open_file(&proj.join("script.py")).unwrap().id;
        let neuf = st.create(Some("docx")).id;
        let db: Db = Mutex::new(st);
        let p = pack_note(&db, bio, true).unwrap();
        assert!(p.md && p.ext.is_none() && p.images == vec![("../images/a.png".to_string(), png(10))]);
        assert!(pack_note(&db, bio, false).unwrap().images.is_empty());
        let c = pack_note(&db, py, true).unwrap();
        assert!(!c.md && c.ext.as_deref() == Some("py"));
        let r = Pack::read(&c.title, &c.body().unwrap(), &[], &[]).unwrap();
        assert_eq!((r.ext.as_deref(), txt::to_plain(&r.blocks, "\n", true).trim_end()), (Some("py"), "print('é')"));
        assert_eq!(pack_note(&db, neuf, true).unwrap().ext, None);
        // le fichier modifié ailleurs est relu
        std::thread::sleep(Duration::from_millis(30));
        std::fs::write(proj.join("script.py"), "print('neuf')\n").unwrap();
        assert!(txt::to_plain(&pack_note(&db, py, true).unwrap().blocks, "\n", true).contains("neuf"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn contenu_pas_fiable() {
        let body = r##"{"md":false,"ext":null,"blocs":[
            {"kind":"p","runs":[{"text":"a\nb","link":"javascript:alert(1)","color":"url(x)"}],"src":"d:3","lock":true},
            {"kind":"img","img":"C:/Windows/x.png"},{"kind":"img","img":"../../secret.png"},{"kind":"img","img":"b.png"}]}"##;
        let pieces = [Piece { nom: "../../secret.png".into(), taille: 18 }, Piece { nom: "b.png".into(), taille: 4 }];
        let mut data = png(10);
        data.extend(b"rien");
        let p = Pack::read("Un\r\ntitre \u{7}", body.as_bytes(), &pieces, &data).unwrap();
        assert_eq!(p.title, "Un titre");
        assert!(p.blocks[0].src.is_none() && !p.blocks[0].lock && p.blocks[0].runs[0].link.is_none() && p.blocks[0].runs[0].color.is_none() && p.blocks[0].runs[0].text == "ab");
        assert_eq!(p.images.iter().map(|i| i.0.as_str()).collect::<Vec<_>>(), ["0/secret.png"]);
        assert_eq!(p.blocks.iter().filter_map(|b| b.img.as_deref()).collect::<Vec<_>>(), ["0/secret.png"]);
        assert!(p.blocks[1].kind == Kind::P && p.blocks[3].kind == Kind::P);
        // tailles fausses, tableau qui remplirait la mémoire, texte qui n'en est pas
        assert!(Pack::read("x", body.as_bytes(), &pieces, &data[..12]).is_err());
        let rows = format!("[{}[{}[]]]", "[[]],".repeat(3000), "[],".repeat(3000));
        assert!(Pack::read("x", format!(r#"{{"md":false,"ext":null,"blocs":[{{"kind":"table","rows":{rows}}}]}}"#).as_bytes(), &[], &[]).unwrap_err().contains("tableau"));
        assert!(Pack::read("x", b"\xff", &[], &[]).is_err());
        let p = Pack::read("", br#"{"md":true,"ext":"../py","blocs":[{"kind":"p","src":"md:quote","runs":[{"text":"c"}]}]}"#, &[], &[]).unwrap();
        assert!(p.title == "Sans titre" && (p.md || p.ext.as_deref() == Some("py")));
    }

    #[test]
    fn gros_contenu() {
        let d = duo("gros");
        let mut p = note("Gros", &"une ligne de texte assez longue pour peser\r\n".repeat(20_000));
        p.images = vec![("a.png".into(), png(18 * 1024 * 1024))];
        p.blocks.push(Block { kind: Kind::Img, img: Some("a.png".into()), ..Default::default() });
        grab(&d.fa.packs).insert(1, Ok(p.clone()));
        block_on(async {
            let l = link(&d.a, 1, Mode::Copie).await;
            let o = d.b.open(&l, |_, _| {}).await.unwrap();
            let Some(Inbox::Note(r)) = d.b.take(o.id) else { panic!() };
            assert!(r.images[0].1 == p.images[0].1 && r.blocks.len() == p.blocks.len());
            // plus de 40 Mo : refusé avant l'envoi
            p.images = (0..3).map(|i| (format!("{i}.png"), png(15 * 1024 * 1024))).collect();
            grab(&d.fa.packs).insert(1, Ok(p));
            assert_eq!(d.b.open(&l, |_, _| {}).await.unwrap_err(), No::Lourde.friend());
        });
    }

    #[test]
    fn coupure_et_annulation() {
        let d = duo("coupure");
        let mut p = note("Coupée", "x");
        p.images = vec![("a.png".into(), png(19 * 1024 * 1024))];
        grab(&d.fa.packs).insert(1, Ok(p));
        block_on(async {
            let l = link(&d.a, 1, Mode::Copie).await;
            // arrêté pendant l'envoi
            let (a, once) = (d.a.clone(), AtomicUsize::new(0));
            let e = d.b.open(&l, |_, _| {
                if once.fetch_add(1, Ordering::SeqCst) == 2 {
                    a.remove(|_| true).unwrap();
                }
            });
            assert!(e.await.unwrap_err().contains("s'est coupée"));
            assert!(grab(&d.b.inbox).is_empty());
            // annulé par celui qui reçoit
            let l = link(&d.a, 1, Mode::Copie).await;
            let b = d.b.clone();
            let e = d.b.open(&l, move |_, _| b.cancel.notify_waiters()).await;
            assert_eq!(e.unwrap_err(), "Annulé.");
        });
        wait("raccroché", || grab(&d.a.live).is_empty());
    }

    #[test]
    fn ordinateur_eteint() {
        let d = duo("eteint");
        grab(&d.fa.packs).insert(1, Ok(note("N", "x")));
        block_on(async {
            let l = link(&d.a, 1, Mode::Copie).await;
            d.a.close().await;
            let t = Instant::now();
            let e = d.b.open(&l, |_, _| {}).await.unwrap_err();
            assert!(e.contains("Notes ouvert"), "{e}");
            assert!(t.elapsed() < Duration::from_secs(40));
        });
    }

    #[test]
    fn canal_ensemble() {
        let d = duo("ensemble");
        grab(&d.fa.packs).insert(7, Ok(note("À deux", "x")));
        block_on(async {
            d.a.edit(|c| c.nom = "Léa".into()).unwrap();
            let l = link(&d.a, 7, Mode::Ensemble).await;
            // invitation refusée : personne n'entre
            let o = d.b.open(&l, |_, _| {}).await.unwrap();
            assert!(o.mode == Mode::Ensemble && o.title == "À deux" && o.who == "Léa" && o.excerpt.is_empty());
            drop_item(d.b.take(o.id));
            assert!(enter(&d.b, o.id).await.is_err());
            // acceptée
            let o = d.b.open(&l, |_, _| {}).await.unwrap();
            enter(&d.b, o.id).await.unwrap();
        });
        wait("entrée", || !grab(&d.fa.guests).is_empty());
        let (id, mut a) = grab(&d.fa.guests).pop().unwrap();
        let mut b = grab(&d.fb.joined).pop().unwrap();
        assert_eq!((id, a.peer.as_str(), b.peer.as_str()), (7, "Quelqu'un", "Léa"));
        block_on(async {
            // dans l'ordre, dans les deux sens, du vide au plus gros
            let sizes = [0usize, 1, 5, 70_000, MAX_MESSAGE, 3];
            for (i, n) in sizes.iter().enumerate() {
                a.tx.send(vec![i as u8; *n]).await.unwrap();
                b.tx.send(vec![100 + i as u8; *n]).await.unwrap();
            }
            for (i, n) in sizes.iter().enumerate() {
                assert_eq!(b.rx.recv().await.unwrap(), vec![i as u8; *n]);
                assert_eq!(a.rx.recv().await.unwrap(), vec![100 + i as u8; *n]);
            }
            // il part juste après avoir écrit : ses derniers messages arrivent, puis le canal se ferme
            for i in 0..50u8 {
                b.tx.send(vec![i; 3000]).await.unwrap();
            }
            drop(b);
            for i in 0..50u8 {
                assert_eq!(a.rx.recv().await.unwrap(), vec![i; 3000]);
            }
            assert!(a.rx.recv().await.is_none());
            let t = Instant::now();
            while a.tx.send(vec![1]).await.is_ok() {
                assert!(t.elapsed() < Duration::from_secs(5));
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        });
        wait("place rendue", || grab(&d.a.live).is_empty());
        // « Arrêter » coupe la séance des deux côtés
        block_on(async {
            let l = grab(&d.a.conf).liens[0].clone();
            let o = d.b.open(&d.a.link_of(&l).unwrap(), |_, _| {}).await.unwrap();
            enter(&d.b, o.id).await.unwrap();
        });
        wait("entrée", || !grab(&d.fa.guests).is_empty());
        let (_, mut a) = grab(&d.fa.guests).pop().unwrap();
        let mut b = grab(&d.fb.joined).pop().unwrap();
        d.a.remove(|_| true).unwrap();
        block_on(async {
            assert!(timeout(Duration::from_secs(5), a.rx.recv()).await.unwrap().is_none());
            assert!(timeout(Duration::from_secs(5), b.rx.recv()).await.unwrap().is_none());
        });
    }

    #[test]
    fn retour_apres_une_coupure() {
        let d = duo("retour");
        grab(&d.fa.packs).insert(1, Ok(note("N", "x")));
        grab(&d.fa.packs).insert(99, Ok(note("N", "x")));
        block_on(async {
            assert_eq!(d.a.create(99, Mode::Ensemble).await.unwrap_err(), "Pas celle-ci.");
            let l = link(&d.a, 1, Mode::Ensemble).await;
            let o = d.b.open(&l, |_, _| {}).await.unwrap();
            enter(&d.b, o.id).await.unwrap();
        });
        wait("entrée", || grab(&d.fa.guests).len() == 1);
        *grab(&d.fb.back) = true;
        // coupure : la connexion tombe sans prévenir
        grab(&d.a.live)[0].1.close(9u32.into(), b"");
        wait("revenu", || grab(&d.fa.guests).len() == 2 && grab(&d.fb.joined).len() == 2);
        let (_, mut a) = grab(&d.fa.guests).pop().unwrap();
        let mut b = grab(&d.fb.joined).pop().unwrap();
        block_on(async {
            // l'hôte parle en premier, le canal marche dans les deux sens
            a.tx.send(b"bonjour".to_vec()).await.unwrap();
            assert_eq!(b.rx.recv().await.unwrap(), b"bonjour");
            b.tx.send(b"re".to_vec()).await.unwrap();
            assert_eq!(a.rx.recv().await.unwrap(), b"re");
        });
        // lien arrêté : inutile d'insister
        d.a.remove(|_| true).unwrap();
        block_on(async {
            grab(&d.fa.packs).insert(2, Ok(note("Autre", "x")));
            assert!(b.rx.recv().await.is_none());
        });
        std::thread::sleep(Duration::from_millis(300));
        assert_eq!(grab(&d.fb.joined).len(), 1);
        *grab(&d.fb.back) = false;
    }

    /// Le lien d'une séance est arrêté alors que d'autres liens gardent la connexion ouverte.
    #[test]
    fn seance_arretee() {
        let d = duo("fini");
        grab(&d.fa.packs).insert(1, Ok(note("N", "x")));
        grab(&d.fa.packs).insert(2, Ok(note("M", "x")));
        *grab(&d.fb.back) = true;
        block_on(async {
            link(&d.a, 2, Mode::Copie).await;
            let l = link(&d.a, 1, Mode::Ensemble).await;
            let o = d.b.open(&l, |_, _| {}).await.unwrap();
            enter(&d.b, o.id).await.unwrap();
        });
        wait("entrée", || grab(&d.fa.guests).len() == 1);
        d.a.remove(|l| l.note == 1).unwrap();
        wait("prévenu", || !grab(&d.fb.lost).is_empty());
        assert_eq!((grab(&d.fb.lost)[0].as_str(), grab(&d.fb.joined).len()), (No::Arrete.friend(), 1));
    }

    #[test]
    fn message_trop_gros() {
        let d = duo("trop");
        grab(&d.fa.packs).insert(1, Ok(note("N", "x")));
        block_on(async {
            let l = link(&d.a, 1, Mode::Ensemble).await;
            let o = d.b.open(&l, |_, _| {}).await.unwrap();
            enter(&d.b, o.id).await.unwrap();
        });
        wait("entrée", || !grab(&d.fa.guests).is_empty());
        let (_, mut a) = grab(&d.fa.guests).pop().unwrap();
        let mut b = grab(&d.fb.joined).pop().unwrap();
        block_on(async {
            b.tx.send(vec![0; MAX_MESSAGE + 1]).await.unwrap();
            assert!(timeout(Duration::from_secs(5), a.rx.recv()).await.unwrap().is_none());
            assert!(timeout(Duration::from_secs(5), b.rx.recv()).await.unwrap().is_none());
        });
    }
}
