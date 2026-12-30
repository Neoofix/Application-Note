//! Messages <-> paquets du canal (1 Mo au plus chacun). Les images passent par petits morceaux,
//! derrière les modifications du texte.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::async_runtime::{channel, Sender};

use super::moteur::Msg;

const PIECE: usize = 256 * 1024;
/// Au-delà, l'autre ne suit plus : la connexion est coupée (il pourra revenir).
const MAX_QUEUE: usize = 96 << 20;
/// Un message entier (une très longue note).
const MAX_MSG: usize = 64 << 20;

#[derive(Serialize, Deserialize)]
struct Head {
    key: String,
    at: usize,
    total: usize,
}

/// Ce qui arrive.
pub enum Got {
    Msg(Msg),
    Piece { key: String, at: usize, total: usize, bytes: Vec<u8> },
}

/// Recolle les morceaux d'un message.
#[derive(Default)]
pub struct Inbox(Vec<u8>);

impl Inbox {
    pub fn feed(&mut self, bytes: Vec<u8>) -> Result<Option<Got>, ()> {
        let (kind, rest) = bytes.split_first().ok_or(())?;
        match kind {
            0 | 1 => {
                if self.0.len() + rest.len() > MAX_MSG {
                    return Err(());
                }
                self.0.extend_from_slice(rest);
                if *kind == 1 {
                    return Ok(None);
                }
                let m = serde_json::from_slice(&std::mem::take(&mut self.0)).map_err(|_| ())?;
                Ok(Some(Got::Msg(m)))
            }
            2 => {
                let n = u16::from_be_bytes([*rest.first().ok_or(())?, *rest.get(1).ok_or(())?]) as usize;
                let head: Head = serde_json::from_slice(rest.get(2..2 + n).ok_or(())?).map_err(|_| ())?;
                Ok(Some(Got::Piece { key: head.key, at: head.at, total: head.total, bytes: rest[2 + n..].to_vec() }))
            }
            _ => Err(()),
        }
    }
}

#[derive(Default)]
struct Queue {
    text: VecDeque<Vec<u8>>,
    size: usize,
    images: VecDeque<(String, Arc<Vec<u8>>, usize)>,
    closing: bool,
}

impl Queue {
    fn next(&mut self) -> Option<Vec<u8>> {
        if let Some(f) = self.text.pop_front() {
            self.size -= f.len();
            return Some(f);
        }
        let (key, bytes, at) = self.images.front_mut()?;
        let end = (*at + PIECE).min(bytes.len());
        let head = serde_json::to_vec(&Head { key: key.clone(), at: *at, total: bytes.len() }).unwrap_or_default();
        let mut f = vec![2];
        f.extend((head.len() as u16).to_be_bytes());
        f.extend(head);
        f.extend(&bytes[*at..end]);
        *at = end;
        if end == bytes.len() {
            self.images.pop_front();
        }
        Some(f)
    }
}

/// Une connexion : ce qu'on y met part dans l'ordre, sans jamais faire attendre.
pub struct Conn {
    pub who: u32,
    /// Distingue deux connexions de la même personne (retour après une coupure).
    pub serial: u64,
    queue: Arc<Mutex<Queue>>,
    kick: Option<Sender<()>>,
}

impl Conn {
    pub fn new(tx: Sender<Vec<u8>>) -> Conn {
        static SERIAL: AtomicU64 = AtomicU64::new(1);
        let queue = Arc::new(Mutex::new(Queue::default()));
        let (kick, mut wait) = channel::<()>(1);
        let q = queue.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let next = {
                    let mut q = q.lock().unwrap_or_else(|e| e.into_inner());
                    let f = q.next();
                    if f.is_none() && q.closing {
                        return;
                    }
                    f
                };
                match next {
                    Some(f) => {
                        if tx.send(f).await.is_err() {
                            return;
                        }
                    }
                    None => {
                        // plus d'expéditeur : on repasse une dernière fois
                        if wait.recv().await.is_none() {
                            q.lock().unwrap_or_else(|e| e.into_inner()).closing = true;
                        }
                    }
                }
            }
        });
        Conn { who: 0, serial: SERIAL.fetch_add(1, Ordering::Relaxed), queue, kick: Some(kick) }
    }
    fn with(&self, f: impl FnOnce(&mut Queue)) {
        let mut q = self.queue.lock().unwrap_or_else(|e| e.into_inner());
        if !q.closing {
            f(&mut q);
        }
        drop(q);
        if let Some(k) = &self.kick {
            let _ = k.try_send(());
        }
    }
    pub fn send(&self, m: &Msg) {
        let bytes = serde_json::to_vec(m).unwrap_or_default();
        self.with(|q| {
            let mut left = &bytes[..];
            loop {
                let (piece, rest) = left.split_at(left.len().min(PIECE * 2));
                let mut f = Vec::with_capacity(piece.len() + 1);
                f.push(u8::from(!rest.is_empty()));
                f.extend_from_slice(piece);
                q.size += f.len();
                q.text.push_back(f);
                left = rest;
                if left.is_empty() {
                    break;
                }
            }
            if q.size > MAX_QUEUE {
                *q = Queue { closing: true, ..Default::default() };
            }
        });
    }
    pub fn send_image(&self, key: &str, bytes: Vec<u8>) {
        self.with(|q| {
            if !q.images.iter().any(|i| i.0 == key) && !bytes.is_empty() {
                q.images.push_back((key.into(), Arc::new(bytes), 0));
            }
        });
    }
    /// Ferme après l'envoi des derniers messages (sans attendre les images).
    pub fn close(&mut self) {
        self.with(|q| {
            q.images.clear();
            q.closing = true;
        });
        self.kick = None;
    }
}
