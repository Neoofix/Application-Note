//! Partager une note par un lien, d'ordinateur à ordinateur (chiffré, sans compte).

use tauri::async_runtime::{channel, Receiver, Sender};

/// Canal chiffré et ordonné avec un autre ordinateur : des messages entiers, dans l'ordre.
/// Fermé quand l'autre côté s'en va (`rx.recv()` rend `None`, `tx.send()` échoue).
pub struct Channel {
    /// Nom montré à l'utilisateur (« Ordinateur de Léa »).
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
