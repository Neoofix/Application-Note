//! Écrire à deux dans la même note, en direct. Le transport est dans `partage.rs` (`Channel`).

use crate::partage::Channel;
use tauri::AppHandle;

/// Quelqu'un vient d'ouvrir le lien « Écrire à deux » de la note `note_id` : il entre dans la séance.
#[allow(dead_code)]
pub fn host(_app: &AppHandle, _note_id: u64, _ch: Channel) {}

/// L'utilisateur a ouvert le lien « Écrire à deux » de quelqu'un.
#[allow(dead_code)]
pub fn join(_app: &AppHandle, _ch: Channel) {}

/// La note peut-elle s'écrire à deux ? L'erreur est montrée telle quelle.
pub fn check(_app: &AppHandle, _note_id: u64) -> Result<(), String> {
    Ok(())
}

/// La séance s'est coupée toute seule et l'utilisateur veut y revenir : `partage.rs` réessaie.
pub fn wants_back(_app: &AppHandle) -> bool {
    false
}
