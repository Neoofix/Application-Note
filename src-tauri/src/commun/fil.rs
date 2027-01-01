//! Messages d'un projet partagé <-> paquets du canal (`partage::Channel`, 1 Mo au plus chacun).
//! Trois sortes de paquets : un message, un morceau de fichier, ou ce qui appartient à une note écrite
//! à deux. Les fichiers passent derrière tout le reste : la frappe n'attend jamais une grosse image.

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::async_runtime::{channel, spawn, spawn_blocking, Sender};

use super::disque::{digest, MAX_FILE};

pub const VERSION: u32 = 1;
const PART: usize = 512 * 1024;
const CHUNK: usize = 64 * 1024;
/// Un message entier (la liste de tous les fichiers).
const MAX_MSG: usize = 8 << 20;
/// Au-delà, l'autre ne suit plus : la connexion est coupée (elle revient toute seule).
const MAX_QUEUE: usize = 96 << 20;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Person {
    pub id: u32,
    pub name: String,
    pub color: u8,
    /// Fichier qu'elle regarde.
    pub at: Option<String>,
}
/// Un fichier du projet : chemin (« Cours/Maths.md »), empreinte du contenu (« d » : dossier), taille.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Sheet(pub String, pub String, pub u64);

/// L'hôte (personne 0) a la liste qui fait foi ; un invité demande, propose, et règle les différences chez lui.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "t")]
pub enum Msg {
    Hello { version: u32 },
    Me { you: u32 },
    People { list: Vec<Person> },
    Here { at: Option<String> },
    /// Tous les fichiers de l'hôte.
    All { list: Vec<Sheet> },
    /// Ce qui vient de changer chez l'hôte.
    Delta { moved: Vec<(String, String)>, set: Vec<Sheet>, gone: Vec<String> },
    Get { p: String },
    /// Un fichier arrive, en morceaux. `was` : ce que l'hôte doit encore avoir pour l'accepter d'un invité.
    File { p: String, h: String, n: u64, was: Option<String> },
    /// Fichier demandé, mais illisible ou parti.
    Missing { p: String },
    Mkdir { p: String },
    Del { list: Vec<(String, String)> },
    Move { list: Vec<(String, String)> },
    /// Réponse à `File`, `Mkdir` et `Del`.
    Done { p: String, ok: bool },
    /// « Je regarde cette note, écrivons-la à deux » ; `session` : reprise après une coupure.
    Live { id: u32, p: String, session: Option<String> },
    LiveEnd { id: u32 },
    /// Chez l'hôte, le fichier d'une note écrite à deux a changé de nom ou de place.
    LiveAt { id: u32, p: String },
    Bye { why: Option<String> },
}

pub enum Frame {
    Msg(Box<Msg>),
    Chunk(Vec<u8>),
    Live(u32, Vec<u8>),
}

/// Recolle les morceaux d'un message.
#[derive(Default)]
pub struct Inbox(Vec<u8>);
impl Inbox {
    pub fn feed(&mut self, mut bytes: Vec<u8>) -> Result<Option<Frame>, ()> {
        let kind = *bytes.first().ok_or(())?;
        match kind {
            0 | 1 => {
                if self.0.len() + bytes.len() > MAX_MSG {
                    return Err(());
                }
                self.0.extend_from_slice(&bytes[1..]);
                if kind == 1 {
                    return Ok(None);
                }
                let m = serde_json::from_slice(&std::mem::take(&mut self.0)).map_err(|_| ())?;
                Ok(Some(Frame::Msg(Box::new(m))))
            }
            2 => {
                bytes.remove(0);
                Ok(Some(Frame::Chunk(bytes)))
            }
            3 => {
                let id = u32::from_be_bytes(bytes.get(1..5).ok_or(())?.try_into().map_err(|_| ())?);
                Ok(Some(Frame::Live(id, bytes.split_off(5))))
            }
            _ => Err(()),
        }
    }
}

/// Fichier à envoyer, lu au moment où son tour arrive.
enum Load {
    Path { p: String, file: PathBuf },
    Bytes { p: String, h: String, was: Option<String>, bytes: Vec<u8> },
}

#[derive(Default)]
struct Queue {
    fast: VecDeque<Vec<u8>>,
    size: usize,
    slow: VecDeque<Load>,
    closing: bool,
}

/// Une connexion : ce qu'on y met part dans l'ordre, sans jamais faire attendre.
#[derive(Clone)]
pub struct Line {
    queue: Arc<Mutex<Queue>>,
    kick: Sender<()>,
}

fn frames(m: &Msg) -> Vec<Vec<u8>> {
    let bytes = serde_json::to_vec(m).unwrap_or_default();
    let n = bytes.chunks(PART).count();
    bytes.chunks(PART).enumerate().map(|(i, c)| [&[u8::from(i + 1 < n)], c].concat()).collect()
}

impl Line {
    pub fn new(tx: Sender<Vec<u8>>) -> Line {
        let queue = Arc::new(Mutex::new(Queue::default()));
        let (kick, mut wait) = channel::<()>(1);
        let q = queue.clone();
        let next = move |current| q.lock().unwrap_or_else(|e| e.into_inner()).next(current);
        spawn(async move {
            let mut cur: Option<(Vec<u8>, usize)> = None;
            loop {
                let out = match next(cur.is_some()) {
                    Next::Fast(f) => vec![f],
                    Next::Current => {
                        let (bytes, at) = cur.as_mut().unwrap();
                        let end = (*at + CHUNK).min(bytes.len());
                        let f = [&[2u8], &bytes[*at..end]].concat();
                        *at = end;
                        if end == bytes.len() {
                            cur = None;
                        }
                        vec![f]
                    }
                    Next::Load(l) => {
                        let (head, bytes) = spawn_blocking(move || read(l)).await.unwrap_or((Msg::Bye { why: None }, vec![]));
                        cur = (!bytes.is_empty()).then_some((bytes, 0));
                        frames(&head)
                    }
                    Next::Over => return,
                    Next::Wait => {
                        if wait.recv().await.is_none() {
                            return;
                        }
                        continue;
                    }
                };
                for f in out {
                    if tx.send(f).await.is_err() {
                        return;
                    }
                }
            }
        });
        Line { queue, kick }
    }
    fn with(&self, f: impl FnOnce(&mut Queue)) {
        let mut q = self.queue.lock().unwrap_or_else(|e| e.into_inner());
        if !q.closing {
            f(&mut q);
            if q.size > MAX_QUEUE {
                *q = Queue { closing: true, ..Default::default() };
            }
        }
        drop(q);
        let _ = self.kick.try_send(());
    }
    fn fast(&self, list: Vec<Vec<u8>>) {
        self.with(|q| {
            for f in list {
                q.size += f.len();
                q.fast.push_back(f);
            }
        });
    }
    pub fn send(&self, m: &Msg) {
        self.fast(frames(m));
    }
    pub fn live(&self, id: u32, bytes: &[u8]) {
        self.fast(vec![[&[3u8], &id.to_be_bytes()[..], bytes].concat()]);
    }
    /// Le fichier `p` (ou `Missing` s'il ne peut pas être lu).
    pub fn give(&self, p: &str, file: PathBuf) {
        self.with(|q| q.slow.push_back(Load::Path { p: p.into(), file }));
    }
    pub fn put(&self, p: &str, h: &str, was: Option<String>, bytes: Vec<u8>) {
        self.with(|q| q.slow.push_back(Load::Bytes { p: p.into(), h: h.into(), was, bytes }));
    }
    /// Ferme après les derniers messages (sans attendre les fichiers).
    pub fn close(&self) {
        self.with(|q| {
            q.slow.clear();
            q.closing = true;
        });
    }
}

enum Next {
    Fast(Vec<u8>),
    Current,
    Load(Load),
    Over,
    Wait,
}
impl Queue {
    fn next(&mut self, current: bool) -> Next {
        if let Some(f) = self.fast.pop_front() {
            self.size -= f.len().min(self.size);
            return Next::Fast(f);
        }
        if self.closing {
            return Next::Over;
        }
        if current {
            return Next::Current;
        }
        self.slow.pop_front().map_or(Next::Wait, Next::Load)
    }
}
fn read(l: Load) -> (Msg, Vec<u8>) {
    match l {
        Load::Bytes { p, h, was, bytes } => (Msg::File { p, h, n: bytes.len() as u64, was }, bytes),
        Load::Path { p, file } => {
            let small = std::fs::metadata(&file).is_ok_and(|m| m.is_file() && m.len() <= MAX_FILE);
            match small.then(|| std::fs::read(&file).ok()).flatten() {
                Some(b) => (Msg::File { p, h: digest(&b), n: b.len() as u64, was: None }, b),
                None => (Msg::Missing { p }, vec![]),
            }
        }
    }
}

/// Fichier qui arrive.
pub struct Incoming {
    pub p: String,
    pub h: String,
    pub was: Option<String>,
    n: usize,
    buf: Vec<u8>,
}
impl Incoming {
    pub fn new(p: String, h: String, n: u64, was: Option<String>) -> Option<Incoming> {
        (n <= MAX_FILE).then(|| Incoming { p, h, was, n: n as usize, buf: vec![] })
    }
    /// Vrai quand tout est là.
    pub fn add(&mut self, bytes: &[u8]) -> Result<bool, ()> {
        if self.buf.len() + bytes.len() > self.n {
            return Err(());
        }
        self.buf.extend_from_slice(bytes);
        Ok(self.full())
    }
    pub fn full(&self) -> bool {
        self.buf.len() == self.n
    }
    /// Le contenu, s'il est bien celui annoncé.
    pub fn take(self) -> Option<Vec<u8>> {
        (self.full() && digest(&self.buf) == self.h).then_some(self.buf)
    }
}
