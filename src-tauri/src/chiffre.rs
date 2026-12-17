//! Notes verrouillées par un mot de passe.
//!
//! Le mot de passe donne une clé de 256 bits avec **Argon2id** (sel aléatoire de 16 octets),
//! et le contenu est chiffré avec **AES-256-GCM** (nonce aléatoire de 12 octets, nouveau à
//! chaque enregistrement). Le contenu en clair n'est jamais écrit sur le disque : la note garde
//! seulement le chiffré (`sealed`, en base64 dans data.json) et son fichier devient un fichier
//! chiffré `.notes-verrou` (mêmes octets).
//!
//! Format d'un fichier `.notes-verrou` :
//!
//! ```text
//! "NOTES-VERROU"      12 octets   marque reconnaissable
//! version             1 octet     1
//! m, t, p             3 × u32 LE  réglages d'Argon2id (mémoire en Kio, passes, fils)
//! sel                 16 octets
//! nonce               12 octets
//! chiffré + étiquette le reste    AES-256-GCM, l'en-tête (marque → sel) est authentifié
//! ```
//!
//! Le contenu chiffré est du JSON : `{ "blocks": [...], "md": bool, "ext": "txt" }`.
//! Le titre de la note (le nom du fichier) reste lisible.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::txt::Block;

/// Extension des fichiers verrouillés.
pub const EXT: &str = "notes-verrou";
const MAGIC: &[u8; 12] = b"NOTES-VERROU";
const VERSION: u8 = 1;
const SALT: usize = 16;
const NONCE: usize = 12;
/// Marque + version + réglages + sel : la partie authentifiée de l'en-tête.
const HEAD: usize = 12 + 1 + 12 + SALT;
const MIN_LEN: usize = HEAD + NONCE + 16;

/// Réglages d'Argon2id : mémoire (Kio), passes, fils.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cost {
    pub m: u32,
    pub t: u32,
    pub p: u32,
}

/// Réglages de l'application : 64 Mio, 3 passes (une demi-seconde environ).
pub const COST: Cost = Cost { m: 64 * 1024, t: 3, p: 1 };
/// Réglages réduits pour les tests.
#[cfg(test)]
pub const COST_TEST: Cost = Cost { m: 256, t: 1, p: 1 };

/// Clé tirée d'un mot de passe, gardée en mémoire seulement (effacée quand elle est libérée).
#[derive(Clone)]
pub struct Key {
    key: Zeroizing<[u8; 32]>,
    salt: [u8; SALT],
    cost: Cost,
}

/// Contenu d'une note verrouillée.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Content {
    pub blocks: Vec<Block>,
    pub md: bool,
    /// Extension du fichier d'origine (txt, md, py…), retrouvée quand on retire le verrou.
    pub ext: String,
}

fn random<const N: usize>() -> Result<[u8; N], String> {
    let mut b = [0u8; N];
    getrandom::getrandom(&mut b).map_err(|e| format!("Pas de hasard disponible : {e}"))?;
    Ok(b)
}

fn derive(password: &str, salt: &[u8; SALT], cost: Cost) -> Result<Key, String> {
    let params = Params::new(cost.m, cost.t, cost.p, Some(32)).map_err(|e| e.to_string())?;
    let mut key = Zeroizing::new([0u8; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, key.as_mut())
        .map_err(|e| e.to_string())?;
    Ok(Key { key, salt: *salt, cost })
}

/// Nouvelle clé (nouveau sel) pour verrouiller une note.
pub fn new_key(password: &str, cost: Cost) -> Result<Key, String> {
    if password.is_empty() {
        return Err("Choisis un mot de passe.".into());
    }
    derive(password, &random()?, cost)
}

fn header(key: &Key) -> Vec<u8> {
    let mut h = Vec::with_capacity(HEAD + NONCE);
    h.extend_from_slice(MAGIC);
    h.push(VERSION);
    for v in [key.cost.m, key.cost.t, key.cost.p] {
        h.extend_from_slice(&v.to_le_bytes());
    }
    h.extend_from_slice(&key.salt);
    h
}

/// Chiffre le contenu (nouveau nonce à chaque fois).
pub fn seal(key: &Key, content: &Content) -> Result<Vec<u8>, String> {
    let plain = Zeroizing::new(serde_json::to_vec(content).map_err(|e| e.to_string())?);
    let mut out = header(key);
    let nonce: [u8; NONCE] = random()?;
    let cipher = Aes256Gcm::new_from_slice(key.key.as_ref()).map_err(|e| e.to_string())?;
    let sealed = cipher
        .encrypt(Nonce::from_slice(&nonce), Payload { msg: &plain, aad: &out })
        .map_err(|_| "Impossible de chiffrer la note.".to_string())?;
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&sealed);
    Ok(out)
}

/// Les octets sont-ils un fichier verrouillé de Notes ?
pub fn is_sealed(bytes: &[u8]) -> bool {
    bytes.len() >= MIN_LEN && bytes.starts_with(MAGIC)
}

struct Parsed<'a> {
    cost: Cost,
    salt: [u8; SALT],
    aad: &'a [u8],
    nonce: &'a [u8],
    data: &'a [u8],
}

fn parse(bytes: &[u8]) -> Result<Parsed<'_>, String> {
    if !is_sealed(bytes) {
        return Err("Ce n'est pas une note verrouillée de Notes.".into());
    }
    if bytes[12] != VERSION {
        return Err("Cette note a été verrouillée par une version plus récente de Notes.".into());
    }
    let u = |i: usize| u32::from_le_bytes(bytes[i..i + 4].try_into().unwrap());
    let cost = Cost { m: u(13), t: u(17), p: u(21) };
    // réglages absurdes (fichier abîmé ou piégé) : refusés avant de réserver de la mémoire
    if cost.m < 8 || cost.m > 1 << 20 || cost.t == 0 || cost.t > 20 || cost.p == 0 || cost.p > 16 {
        return Err("Ce fichier verrouillé est abîmé.".into());
    }
    let mut salt = [0u8; SALT];
    salt.copy_from_slice(&bytes[25..HEAD]);
    Ok(Parsed { cost, salt, aad: &bytes[..HEAD], nonce: &bytes[HEAD..HEAD + NONCE], data: &bytes[HEAD + NONCE..] })
}

fn decrypt(key: &Key, p: &Parsed) -> Result<Content, String> {
    let cipher = Aes256Gcm::new_from_slice(key.key.as_ref()).map_err(|e| e.to_string())?;
    let plain = Zeroizing::new(
        cipher
            .decrypt(Nonce::from_slice(p.nonce), Payload { msg: p.data, aad: p.aad })
            .map_err(|_| "Mot de passe incorrect (ou fichier modifié).".to_string())?,
    );
    serde_json::from_slice(&plain).map_err(|_| "Ce fichier verrouillé est abîmé.".to_string())
}

/// Ouvre avec le mot de passe : renvoie la clé (pour réenregistrer) et le contenu.
pub fn open(password: &str, bytes: &[u8]) -> Result<(Key, Content), String> {
    let p = parse(bytes)?;
    let key = derive(password, &p.salt, p.cost)?;
    let content = decrypt(&key, &p)?;
    Ok((key, content))
}

/// Ouvre avec une clé déjà tirée du mot de passe (note déverrouillée pendant la session).
pub fn open_with(key: &Key, bytes: &[u8]) -> Result<Content, String> {
    let p = parse(bytes)?;
    if p.salt != key.salt || p.cost != key.cost {
        return Err("Le fichier verrouillé a été remplacé : déverrouille-le à nouveau.".into());
    }
    decrypt(key, &p)
}

pub fn to_b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub fn from_b64(s: &str) -> Result<Vec<u8>, String> {
    base64::engine::general_purpose::STANDARD.decode(s).map_err(|_| "Note verrouillée abîmée.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::txt::Run;

    fn content(text: &str) -> Content {
        Content {
            blocks: vec![Block { runs: vec![Run { text: text.into(), ..Default::default() }], ..Default::default() }],
            md: false,
            ext: "txt".into(),
        }
    }

    #[test]
    fn chiffrer_puis_dechiffrer() {
        let key = new_key("cheval correct agrafe", COST_TEST).unwrap();
        let c = content("Mon secret très secret");
        let bytes = seal(&key, &c).unwrap();
        assert!(is_sealed(&bytes));
        // rien du texte en clair dans le fichier
        assert!(!bytes.windows(6).any(|w| w == b"secret"));
        let (k2, back) = open("cheval correct agrafe", &bytes).unwrap();
        assert_eq!(back, c);
        // la clé gardée en mémoire suffit pour relire et réenregistrer
        assert_eq!(open_with(&k2, &bytes).unwrap(), c);
        let again = seal(&k2, &content("modifié")).unwrap();
        assert_eq!(open_with(&key, &again).unwrap(), content("modifié"));
        // nouveau nonce à chaque enregistrement
        assert_ne!(seal(&key, &c).unwrap(), bytes);
    }

    #[test]
    fn mauvais_mot_de_passe_refuse() {
        let key = new_key("bon", COST_TEST).unwrap();
        let bytes = seal(&key, &content("x")).unwrap();
        assert!(open("mauvais", &bytes).is_err());
        assert!(open("", &bytes).is_err());
        let other = new_key("bon", COST_TEST).unwrap();
        // même mot de passe, autre sel : la clé ne correspond pas à ce fichier
        assert!(open_with(&other, &bytes).is_err());
    }

    #[test]
    fn fichier_altere_refuse() {
        let key = new_key("motdepasse", COST_TEST).unwrap();
        let bytes = seal(&key, &content("contenu")).unwrap();
        for i in [0, 12, 14, 30, HEAD + 2, bytes.len() - 1, bytes.len() - 20] {
            let mut b = bytes.clone();
            b[i] ^= 1;
            assert!(open("motdepasse", &b).is_err(), "octet {i} modifié");
        }
        assert!(open("motdepasse", &bytes[..bytes.len() - 1]).is_err());
        assert!(open("motdepasse", &bytes[..10]).is_err());
        // réglages d'Argon2 absurdes : refusés sans essayer
        let mut b = bytes.clone();
        b[13..17].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(open("motdepasse", &b).is_err());
        assert!(new_key("", COST_TEST).is_err());
    }

    #[test]
    fn base64_aller_retour() {
        let b = vec![0u8, 1, 2, 250, 255];
        assert_eq!(from_b64(&to_b64(&b)).unwrap(), b);
        assert!(from_b64("pas du base64 !").is_err());
    }
}
