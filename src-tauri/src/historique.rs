//! Historique de chaque note : des versions gardées toutes seules, sur l'ordinateur, sans Git.
//!
//! - Une version = le contenu **juste avant** un changement. Rien n'est donc écrit tant que la note ne
//!   change pas, et le contenu actuel (« maintenant ») n'est jamais dans l'historique.
//! - Quand : au plus une toutes les 5 minutes pendant qu'on écrit ; dès le premier changement quand on
//!   revient sur une note quittée ; tout de suite avant un grand changement (200 caractères effacés ou
//!   remplacés d'un coup), une restauration, un changement de format, un fichier relu ou écrasé.
//! - Espacement (`kept`) : tout pour aujourd'hui et hier, puis une par jour pendant 30 jours, puis une
//!   par semaine. Dans chaque groupe : la dernière, et la plus longue si elle l'est nettement plus
//!   (texte effacé par erreur). Les 3 dernières versions d'une note restent, tant qu'il y a la place.
//! - Fichiers : `<appli>/historique/<id>.hist`, une suite d'enregistrements compressés, chacun avec sa
//!   somme de contrôle : un morceau abîmé n'emporte que lui (`parse`).
//! - Notes verrouillées : jamais. Verrouiller efface tout (`forget`), même ce qui attend d'être écrit.
//! - Rien sur le fil de la fenêtre : compression et écriture dans un fil à part (`Inner::work`).

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::office::Format;
use crate::store::{is_under, mtime_ms, now_ms, write_atomic, Note};
use crate::txt::{self, Block, Kind};

const DAY: i64 = 86_400_000;
/// Pendant qu'on écrit : une version au plus toutes les 5 minutes.
const GAP: Duration = Duration::from_secs(5 * 60);
/// Note quittée puis reprise, fichier modifié ailleurs : pas deux versions dans la même minute.
const SHORT_GAP: Duration = Duration::from_secs(60);
/// Texte effacé ou remplacé d'un coup : « grand changement ».
const BIG: usize = 200;
/// Les dernières versions d'une note restent, même très vieilles.
const LAST: usize = 3;
/// Jours où l'on garde une version par jour (ensuite : une par semaine).
const DAILY: i64 = 30;
/// Document Office d'origine plus gros : pas gardé dans l'historique.
const MAX_ORIGINAL: u64 = 20 * 1024 * 1024;
/// Contenu d'une version (JSON) plus gros : refusé.
const MAX_RAW: u64 = 256 * 1024 * 1024;

const HEADER: &[u8] = b"NOTES-HISTORIQUE 1\n";
const MARK: &[u8] = b"\nVRS";

/* ------------------------------ réglages ------------------------------ */

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub on: bool,
    /// Durée de vie d'une version, en jours.
    pub days: i64,
    /// Place maximale de tout l'historique (Mo).
    pub max_mb: u64,
    /// Dernier ménage (ms).
    swept: i64,
}

impl Default for Config {
    fn default() -> Self {
        Config { on: true, days: 90, max_mb: 200, swept: 0 }
    }
}

/* ------------------------------ versions ------------------------------ */

/// Pourquoi cette version a été gardée.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Why {
    /// Pendant qu'on écrivait.
    Auto,
    /// Juste avant un grand changement (effacement, remplacement, changement de format).
    Big,
    /// Juste avant que Notes relise le fichier, modifié dans un autre programme.
    Reload,
    /// Version d'un autre programme, que Notes a écrasée.
    Elsewhere,
    /// Juste avant une restauration.
    Restore,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Head {
    v: u32,
    /// Date de ce contenu (ms).
    at: i64,
    why: Why,
    title: String,
    /// Longueur du texte.
    chars: usize,
    /// Somme et longueur du contenu avant compression (doublons).
    sum: u32,
    raw: u64,
    /// Document Office : empreinte de l'original dont les blocs donnent les adresses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    orig: Option<String>,
}

/// En-tête d'un enregistrement : une version, ou l'original d'un document Office.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged)]
enum Item {
    Version(Head),
    Original { original: String },
}

struct Rec {
    item: Item,
    data: Vec<u8>,
}

/// Contenu d'une version.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Content {
    pub blocks: Vec<Block>,
    #[serde(default)]
    pub md: bool,
    /// Extension du fichier (txt, md, py, docx…).
    pub ext: String,
}

fn deflate(raw: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    let _ = e.write_all(raw);
    e.finish().unwrap_or_default()
}

fn inflate(data: &[u8]) -> io::Result<Vec<u8>> {
    let mut out = Vec::new();
    flate2::read::DeflateDecoder::new(data).take(MAX_RAW).read_to_end(&mut out)?;
    Ok(out)
}

impl Rec {
    fn head(&self) -> Option<&Head> {
        if let Item::Version(h) = &self.item { Some(h) } else { None }
    }
    fn bytes(&self) -> Vec<u8> {
        let head = serde_json::to_vec(&self.item).unwrap_or_default();
        let mut sum = crc32fast::Hasher::new();
        sum.update(&head);
        sum.update(&self.data);
        let mut out = Vec::with_capacity(16 + head.len() + self.data.len());
        out.extend_from_slice(MARK);
        out.extend_from_slice(&(head.len() as u32).to_le_bytes());
        out.extend_from_slice(&(self.data.len() as u32).to_le_bytes());
        out.extend_from_slice(&sum.finalize().to_le_bytes());
        out.extend_from_slice(&head);
        out.extend_from_slice(&self.data);
        out
    }
}

/// Lit les enregistrements ; les morceaux abîmés sont sautés (`true` : le fichier était intact).
fn parse(bytes: &[u8]) -> (Vec<Rec>, bool) {
    fn one(b: &[u8]) -> Option<(Rec, usize)> {
        let num = |i: usize| b.get(i..i + 4).map(|x| u32::from_le_bytes([x[0], x[1], x[2], x[3]]));
        if !b.starts_with(MARK) {
            return None;
        }
        let (h, d, sum) = (num(4)? as usize, num(8)? as usize, num(12)?);
        let end = 16usize.checked_add(h)?.checked_add(d)?;
        let body = b.get(16..end)?;
        if crc32fast::hash(body) != sum {
            return None;
        }
        Some((Rec { item: serde_json::from_slice(&body[..h]).ok()?, data: body[h..].to_vec() }, end))
    }
    let mut clean = bytes.starts_with(HEADER);
    let mut pos = if clean { HEADER.len() } else { 0 };
    let mut out = Vec::new();
    while pos < bytes.len() {
        if let Some((r, len)) = one(&bytes[pos..]) {
            out.push(r);
            pos += len;
        } else {
            clean = false;
            let next = bytes[pos + 1..].windows(MARK.len()).position(|w| w == MARK);
            pos = next.map_or(bytes.len(), |n| pos + 1 + n);
        }
    }
    (out, clean)
}

fn write_all(file: &Path, recs: &[Rec]) -> io::Result<()> {
    if !recs.iter().any(|r| r.head().is_some()) {
        return match fs::remove_file(file) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        };
    }
    let mut out = HEADER.to_vec();
    for r in recs {
        out.extend(r.bytes());
    }
    write_atomic(file, &out)
}

/* ------------------------------ espacement ------------------------------ */

/// Versions à garder, dans l'ordre donné : (date, longueur du texte) de la plus ancienne à la plus récente.
/// `tz` = `Date.getTimezoneOffset()` ; `alive` : la note existe encore (ses dernières versions restent).
fn kept(list: &[(i64, usize)], now: i64, tz: i64, days: i64, alive: bool) -> Vec<bool> {
    let day = |at: i64| (at - tz * 60_000).div_euclid(DAY);
    let today = day(now);
    let mut keep = vec![false; list.len()];
    let mut order: Vec<usize> = (0..list.len()).collect();
    order.sort_by_key(|&i| (list[i].0, i));
    // groupe -> (la dernière, la plus longue)
    let mut groups: HashMap<(bool, i64), (usize, usize)> = HashMap::new();
    for (k, &i) in order.iter().enumerate() {
        let at = list[i].0;
        let d = day(at);
        // date dans le futur (horloge reculée depuis) : gardée
        if (alive && k + LAST >= order.len()) || d >= today - 1 {
            keep[i] = true;
        } else if now - at <= days * DAY {
            // semaines du lundi au dimanche (le 1er janvier 1970 était un jeudi)
            let g = if d >= today - DAILY { (true, d) } else { (false, (d + 3).div_euclid(7)) };
            let e = groups.entry(g).or_insert((i, i));
            e.0 = i;
            if list[i].1 >= list[e.1].1 {
                e.1 = i;
            }
        }
    }
    for (last, longest) in groups.into_values() {
        keep[last] = true;
        if list[longest].1 * 4 >= list[last].1 * 5 + BIG {
            keep[longest] = true;
        }
    }
    keep
}

/// Retire les versions en trop, puis les originaux Office qui ne servent plus. Vrai si quelque chose est parti.
fn thin(recs: &mut Vec<Rec>, now: i64, tz: i64, days: i64, cap: u64, alive: bool) -> bool {
    let before = recs.len();
    let list: Vec<(i64, usize)> = recs.iter().filter_map(Rec::head).map(|h| (h.at, h.chars)).collect();
    let mut keep = kept(&list, now, tz, days, alive).into_iter();
    recs.retain(|r| r.head().is_none() || keep.next().unwrap_or(true));
    drop_originals(recs);
    let size = |recs: &[Rec]| recs.iter().map(|r| r.data.len() as u64).sum::<u64>();
    if size(recs) > cap {
        // un peu en dessous de la limite : le fichier n'est pas réécrit à chaque version
        while size(recs) > cap / 4 * 3 && remove_oldest(recs) {}
    }
    recs.len() != before
}

/// Retire la plus ancienne version, sauf si c'est la seule.
fn remove_oldest(recs: &mut Vec<Rec>) -> bool {
    let mut v: Vec<(i64, usize)> = recs.iter().enumerate().filter_map(|(i, r)| r.head().map(|h| (h.at, i))).collect();
    v.sort_unstable();
    if v.len() < 2 {
        return false;
    }
    recs.remove(v[0].1);
    drop_originals(recs);
    true
}

/// Originaux que plus aucune version n'utilise, sauf le dernier (la note s'en sert encore).
fn drop_originals(recs: &mut Vec<Rec>) {
    let used: HashSet<String> = recs.iter().filter_map(|r| r.head()?.orig.clone()).collect();
    let last = recs.iter().rposition(|r| r.head().is_none());
    let mut i = 0;
    recs.retain(|r| {
        i += 1;
        !matches!(&r.item, Item::Original { original } if !used.contains(original) && Some(i - 1) != last)
    });
}

/* ------------------------------ comparer deux contenus ------------------------------ */

/// Rien à garder : ni texte, ni tableau, ni image.
fn blank(blocks: &[Block]) -> bool {
    blocks.iter().all(|b| b.img.is_none() && b.runs.iter().all(|r| r.text.trim().is_empty()) && b.rows.iter().flatten().flatten().all(|r| r.text.trim().is_empty()))
}

fn chars(blocks: &[Block]) -> usize {
    let one = |b: &Block| b.runs.iter().map(|r| r.text.chars().count()).sum::<usize>() + b.rows.iter().flatten().flatten().map(|r| r.text.chars().count()).sum::<usize>();
    blocks.iter().map(one).sum()
}

/// Longueur du texte de `old` effacé ou remplacé : ce qui reste entre le début et la fin communs.
fn removed(old: &[Block], new: &[Block]) -> usize {
    let start = old.iter().zip(new).take_while(|(a, b)| a == b).count();
    let (old, new) = (&old[start..], &new[start..]);
    let end = old.iter().rev().zip(new.iter().rev()).take_while(|(a, b)| a == b).count();
    let (a, b) = (txt::plain_text(&old[..old.len() - end]), txt::plain_text(&new[..new.len() - end]));
    let p = a.chars().zip(b.chars()).take_while(|(x, y)| x == y).count();
    let (la, lb) = (a.chars().count(), b.chars().count());
    let s = a.chars().rev().zip(b.chars().rev()).take_while(|(x, y)| x == y).count().min(la - p).min(lb - p);
    la - p - s
}

/* ------------------------------ l'historique ------------------------------ */

struct Job {
    id: u64,
    at: i64,
    why: Why,
    title: String,
    content: Content,
    orig: Option<Original>,
}

struct Original {
    key: String,
    /// Absent : déjà donné, ou trop gros.
    bytes: Option<Vec<u8>>,
}

/// Ce que l'on sait d'une note depuis le lancement.
struct Seen {
    last: Instant,
    /// Quittée depuis la dernière version.
    left: bool,
    /// Modifiée dans Notes depuis : un fichier relu ne doit pas emporter ce texte.
    typed: bool,
}

#[derive(Default)]
struct Live {
    config: Config,
    tz: i64,
    seen: HashMap<u64, Seen>,
    /// Originaux Office déjà donnés au fil d'écriture : note -> (fichier, date, empreinte).
    originals: HashMap<u64, (String, Option<i64>, String)>,
    /// Fichiers d'un projet retiré de la liste : chemin -> numéro de leur historique.
    detached: HashMap<String, u64>,
}

#[derive(Default)]
struct Queue {
    jobs: VecDeque<Job>,
    running: bool,
    /// Essais : pas de fil à part, `flush` fait le travail (les dossiers d'essai sont effacés aussitôt).
    #[cfg(test)]
    threaded: bool,
}

struct Inner {
    dir: PathBuf,
    /// Tenu pendant toute lecture ou écriture d'un `.hist` ; contient la taille totale une fois calculée.
    io: Mutex<Option<u64>>,
    queue: Mutex<Queue>,
    live: Mutex<Live>,
}

#[derive(Clone)]
pub struct History(Arc<Inner>);

fn grab<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

const CONFIG: &str = "reglages.json";
const DETACHED: &str = "detaches.json";

/// Chemin comparable (Windows : majuscules et sens des barres ignorés).
fn path_key(p: &str) -> String {
    if cfg!(windows) { p.to_lowercase().replace('/', "\\") } else { p.to_string() }
}

/// Extension du contenu de la note.
fn ext_of(n: &Note) -> String {
    let ext = match n.path.as_deref() {
        Some(p) => Path::new(p).extension().map(|e| e.to_string_lossy().to_ascii_lowercase()),
        None => n.ext.clone(),
    };
    ext.unwrap_or_else(|| "txt".into())
}

impl Inner {
    fn file(&self, id: u64) -> PathBuf {
        self.dir.join(format!("{id}.hist"))
    }

    fn save_json<T: Serialize>(&self, name: &str, v: &T) -> Result<(), String> {
        let err = |e: io::Error| format!("Impossible d'enregistrer les réglages de l'historique : {e}");
        fs::create_dir_all(&self.dir).map_err(err)?;
        write_atomic(&self.dir.join(name), &serde_json::to_vec(v).unwrap_or_default()).map_err(err)
    }

    /// Taille de tout l'historique.
    fn total(&self) -> (u64, usize) {
        let files = fs::read_dir(&self.dir).into_iter().flatten().flatten().filter(|e| e.path().extension().is_some_and(|x| x == "hist"));
        files.filter_map(|e| e.metadata().ok()).fold((0, 0), |(b, n), m| (b + m.len(), n + 1))
    }

    /// Lit l'historique d'une note (le fichier `io` doit être tenu).
    fn read(&self, id: u64) -> (Vec<Rec>, bool) {
        fs::read(self.file(id)).map(|b| parse(&b)).unwrap_or((Vec::new(), true))
    }

    /// Ajoute une version. Renvoie son numéro, ou celui de la même version déjà gardée.
    fn add(&self, total: &mut Option<u64>, job: Job) -> io::Result<u32> {
        let raw = serde_json::to_vec(&job.content).map_err(io::Error::other)?;
        if raw.len() as u64 >= MAX_RAW {
            return Err(io::Error::other("contenu trop gros"));
        }
        let (sum, len) = (crc32fast::hash(&raw), raw.len() as u64);
        let key = job.orig.as_ref().map(|o| o.key.clone());
        let (mut recs, clean) = self.read(job.id);
        let last = recs.iter().rposition(|r| r.head().is_some());
        // même contenu que la dernière version (ou qu'une version de la même date) : rien de neuf
        let same = recs.iter().enumerate().find(|(i, r)| {
            r.head().is_some_and(|h| (Some(*i) == last || h.at == job.at) && h.sum == sum && h.raw == len && h.orig == key) && inflate(&r.data).is_ok_and(|x| x == raw)
        });
        if let Some(h) = same.and_then(|(_, r)| r.head()) {
            return Ok(h.v);
        }
        let v = recs.iter().filter_map(|r| r.head()).map(|h| h.v).max().unwrap_or(0) + 1;
        let old = recs.len();
        if let Some(Original { key, bytes: Some(b) }) = &job.orig {
            if !recs.iter().any(|r| matches!(&r.item, Item::Original { original } if original == key)) {
                recs.push(Rec { item: Item::Original { original: key.clone() }, data: deflate(b) });
            }
        }
        let head = Head { v, at: job.at, why: job.why, title: job.title, chars: chars(&job.content.blocks), sum, raw: len, orig: key };
        recs.push(Rec { item: Item::Version(head), data: deflate(&raw) });
        let (config, tz) = {
            let l = grab(&self.live);
            (l.config.clone(), l.tz)
        };
        let max = config.max_mb * 1024 * 1024;
        let new: Vec<u8> = recs[old..].iter().flat_map(Rec::bytes).collect();
        let thinned = thin(&mut recs, now_ms(), tz, config.days, max / 5, true);
        fs::create_dir_all(&self.dir)?;
        let file = self.file(job.id);
        let size = |f: &Path| fs::metadata(f).map_or(0, |m| m.len());
        let before = total.unwrap_or_else(|| self.total().0).saturating_sub(size(&file));
        if thinned || !clean || old == 0 {
            write_all(&file, &recs)?;
        } else {
            let mut f = fs::OpenOptions::new().append(true).open(&file)?;
            f.write_all(&new)?;
            f.sync_data()?;
        }
        *total = Some(before + size(&file));
        if total.is_some_and(|t| t > max) {
            self.shrink(total, max);
        }
        Ok(v)
    }

    /// Trop de place en tout : les plus vieilles versions partent, toutes notes confondues ; la dernière
    /// de chaque note seulement s'il n'y a plus que ça.
    fn shrink(&self, total: &mut Option<u64>, max: u64) {
        // (dernière de sa note ?, date, note, version, taille)
        let (mut list, mut used) = (Vec::new(), 0);
        for id in self.ids() {
            let (recs, _) = self.read(id);
            let last = recs.iter().filter_map(Rec::head).map(|h| (h.at, h.v)).max();
            let originals: u64 = recs.iter().filter(|r| r.head().is_none()).map(|r| r.data.len() as u64).sum();
            for (h, size) in recs.iter().filter_map(|r| r.head().map(|h| (h, r.data.len() as u64))) {
                let is_last = Some((h.at, h.v)) == last;
                let size = if is_last { size + originals } else { size };
                used += size;
                list.push((is_last, h.at, id, h.v, size));
            }
        }
        list.sort_unstable();
        let mut out: HashMap<u64, HashSet<u32>> = HashMap::new();
        for (_, _, id, v, size) in list {
            if used <= max / 10 * 9 {
                break;
            }
            used -= size;
            out.entry(id).or_default().insert(v);
        }
        for (id, gone) in out {
            let (mut recs, _) = self.read(id);
            recs.retain(|r| r.head().is_none_or(|h| !gone.contains(&h.v)));
            drop_originals(&mut recs);
            let _ = write_all(&self.file(id), &recs);
        }
        *total = Some(self.total().0);
    }

    fn ids(&self) -> Vec<u64> {
        let e = fs::read_dir(&self.dir).into_iter().flatten().flatten();
        e.filter_map(|e| e.file_name().to_str()?.strip_suffix(".hist")?.parse().ok()).collect()
    }

    /// Écrit ce qui attend, une version à la fois ; s'arrête quand il n'y a plus rien.
    fn work(&self, worker: bool) {
        loop {
            // `io` d'abord : une version sortie de la file ne peut pas échapper à `forget`
            let mut io = grab(&self.io);
            let job = {
                let mut q = grab(&self.queue);
                let job = q.jobs.pop_front();
                if job.is_none() && worker {
                    q.running = false;
                }
                job
            };
            let Some(job) = job else { return };
            // disque plein, fichier tenu… : la note, elle, est bien enregistrée
            let _ = self.add(&mut io, job);
        }
    }

    /// Efface un fichier d'historique pour de bon. Faux s'il est encore là.
    fn erase(&self, id: u64) -> bool {
        let file = self.file(id);
        let _ = fs::remove_file(self.dir.join(format!("{id}.hist.tmp")));
        for t in 0..10 {
            match fs::remove_file(&file) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => {
                    // tenu par un antivirus : au moins vidé, puis nouvel essai
                    let _ = fs::write(&file, b"");
                    std::thread::sleep(Duration::from_millis(20 * t));
                }
                _ => return true,
            }
        }
        fs::metadata(&file).map_or(true, |m| m.len() == 0)
    }
}

impl History {
    pub fn open(app_dir: &Path) -> History {
        let dir = app_dir.join("historique");
        fn json<T: serde::de::DeserializeOwned + Default>(f: PathBuf) -> T {
            fs::read(f).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
        }
        let live = Live { config: json(dir.join(CONFIG)), detached: json(dir.join(DETACHED)), ..Default::default() };
        History(Arc::new(Inner { dir, io: Mutex::new(None), queue: Mutex::default(), live: Mutex::new(live) }))
    }

    /* --- appelés par store.rs --- */

    /// Le contenu de la note vient de changer (`old` = celui d'avant) : une version est gardée si c'est le moment.
    /// `note` a déjà ses nouveaux blocs, mais encore son ancien titre, sa date et son format.
    pub fn changed(&self, note: &Note, old: Vec<Block>, reload: bool) {
        if note.sealed.is_some() || note.readonly {
            return;
        }
        if old == note.blocks {
            return;
        }
        let due = {
            let mut l = grab(&self.0.live);
            if !l.config.on {
                return;
            }
            l.seen.get_mut(&note.id).is_none_or(|s| {
                let t = s.last.elapsed();
                let typed = std::mem::replace(&mut s.typed, !reload);
                t >= GAP || (reload && typed) || ((s.left || reload) && t >= SHORT_GAP)
            })
        };
        let big = removed(&old, &note.blocks) >= BIG;
        if !due && !big {
            return;
        }
        let why = if reload { Why::Reload } else if big { Why::Big } else { Why::Auto };
        self.push(self.job(note, Some(old), why, None));
        if let Some(s) = grab(&self.0.live).seen.get_mut(&note.id) {
            s.typed = !reload;
        }
    }

    /// Garde le contenu actuel de la note, avant un changement qui ne passe pas par `changed`.
    pub fn keep(&self, note: &Note) {
        if note.sealed.is_none() && !note.readonly && grab(&self.0.live).config.on {
            self.push(self.job(note, None, Why::Big, None));
        }
    }

    /// Fichier modifié dans un autre programme, que Notes va écraser : sa version est gardée.
    pub fn overwritten(&self, note: &Note, path: &Path) {
        if note.sealed.is_some() || note.readonly || Format::of(path).is_some() || !grab(&self.0.live).config.on {
            return;
        }
        if let Ok(l) = crate::store::read_file(path, note.md) {
            let mut n = Note { blocks: Vec::new(), ..note.clone() };
            n.md = l.md;
            self.push(self.job(&n, Some(l.blocks), Why::Elsewhere, mtime_ms(path)));
        }
    }

    /// Garde tout de suite le contenu actuel (avant une restauration), même si l'historique est désactivé.
    pub fn keep_now(&self, note: &Note) -> Result<Option<u32>, String> {
        let Some(job) = self.job(note, None, Why::Restore, None) else { return Ok(None) };
        self.0.work(false);
        self.0.add(&mut grab(&self.0.io), job).map(Some).map_err(|e| format!("La version actuelle n'a pas pu être gardée d'abord : {e}. Rien n'a été changé."))
    }

    fn job(&self, note: &Note, blocks: Option<Vec<Block>>, why: Why, at: Option<i64>) -> Option<Job> {
        let blocks = blocks.unwrap_or_else(|| note.blocks.clone());
        {
            let mut l = grab(&self.0.live);
            l.seen.insert(note.id, Seen { last: Instant::now(), left: false, typed: false });
        }
        if blank(&blocks) {
            return None;
        }
        let at = at.unwrap_or_else(|| note.updated.max(note.synced.unwrap_or(0))).min(now_ms());
        let orig = note.original.as_deref().and_then(|o| self.original(note.id, o));
        Some(Job { id: note.id, at, why, title: note.title.clone(), content: Content { blocks, md: note.md, ext: ext_of(note) }, orig })
    }

    /// Original d'un document Office : lu une seule fois tant qu'il ne change pas. Lu tout de suite :
    /// il peut être remplacé juste après.
    fn original(&self, id: u64, file: &str) -> Option<Original> {
        let at = mtime_ms(Path::new(file));
        if let Some((f, t, key)) = grab(&self.0.live).originals.get(&id) {
            if f == file && *t == at {
                return Some(Original { key: key.clone(), bytes: None });
            }
        }
        let bytes = fs::read(file).ok()?;
        let key = format!("{:08x}-{}", crc32fast::hash(&bytes), bytes.len());
        grab(&self.0.live).originals.insert(id, (file.to_string(), at, key.clone()));
        Some(Original { key, bytes: (bytes.len() as u64 <= MAX_ORIGINAL).then_some(bytes) })
    }

    fn push(&self, job: Option<Job>) {
        let Some(job) = job else { return };
        let mut q = grab(&self.0.queue);
        q.jobs.push_back(job);
        #[cfg(test)]
        if !q.threaded {
            return;
        }
        if !q.running {
            let inner = self.0.clone();
            q.running = std::thread::Builder::new().name("historique".into()).spawn(move || inner.work(true)).is_ok();
        }
    }

    /// Une note est affichée : les autres sont quittées.
    pub fn shown(&self, id: u64) {
        for (_, s) in grab(&self.0.live).seen.iter_mut().filter(|(k, _)| **k != id) {
            s.left = true;
        }
    }

    /// Écrit tout ce qui attend (fermeture de Notes, avant de lire).
    pub fn flush(&self) {
        self.0.work(false);
    }

    /// Efface l'historique d'une note (verrouillée ou supprimée définitivement). Faux s'il en reste sur le disque.
    pub fn forget(&self, id: u64) -> bool {
        let mut io = grab(&self.0.io);
        grab(&self.0.queue).jobs.retain(|j| j.id != id);
        {
            let mut l = grab(&self.0.live);
            l.seen.remove(&id);
            l.originals.remove(&id);
        }
        *io = None;
        self.0.erase(id)
    }

    /// Efface tout l'historique.
    pub fn clear(&self) -> Result<(), String> {
        let mut io = grab(&self.0.io);
        grab(&self.0.queue).jobs.clear();
        {
            let mut l = grab(&self.0.live);
            l.seen.clear();
            l.originals.clear();
            l.detached.clear();
        }
        let _ = fs::remove_file(self.0.dir.join(DETACHED));
        *io = None;
        let left = self.0.ids().into_iter().filter(|&id| !self.0.erase(id)).count();
        if left == 0 { Ok(()) } else { Err("Une partie de l'historique n'a pas pu être effacée : réessaie dans un instant.".into()) }
    }

    /// Projet retiré de la liste : l'historique attend que le fichier soit rouvert.
    pub fn detach(&self, id: u64, path: &str) {
        let map = {
            let mut l = grab(&self.0.live);
            l.detached.insert(path_key(path), id);
            l.detached.clone()
        };
        let _ = self.0.save_json(DETACHED, &map);
    }

    /// Fichier ouvert dans une nouvelle note : elle reprend l'historique qu'il avait.
    pub fn attach(&self, path: &Path, id: u64) {
        let map = {
            let mut l = grab(&self.0.live);
            let Some(old) = l.detached.remove(&path_key(&path.to_string_lossy())) else { return };
            (old, l.detached.clone())
        };
        self.flush();
        let _io = grab(&self.0.io);
        let _ = fs::rename(self.0.file(map.0), self.0.file(id));
        let _ = self.0.save_json(DETACHED, &map.1);
    }

    /// Fichier ou dossier renommé (`to`) ou supprimé (`None`) : les historiques en attente suivent.
    pub fn moved(&self, from: &Path, to: Option<&Path>) {
        let (hit, map) = {
            let mut l = grab(&self.0.live);
            let hit: Vec<(String, u64)> = l.detached.iter().filter(|(p, _)| is_under(Path::new(p), from)).map(|(p, i)| (p.clone(), *i)).collect();
            if hit.is_empty() {
                return;
            }
            for (p, id) in &hit {
                l.detached.remove(p);
                if let Some(to) = to {
                    let rest: PathBuf = Path::new(p).components().skip(from.components().count()).collect();
                    let np = if rest.as_os_str().is_empty() { to.to_path_buf() } else { to.join(rest) };
                    l.detached.insert(path_key(&np.to_string_lossy()), *id);
                }
            }
            (hit, l.detached.clone())
        };
        if to.is_none() {
            for (_, id) in hit {
                self.forget(id);
            }
        }
        let _ = self.0.save_json(DETACHED, &map);
    }

    /* --- lecture --- */

    /// Versions d'une note, la plus récente en premier.
    fn list(&self, id: u64) -> Vec<Version> {
        self.flush();
        let _io = grab(&self.0.io);
        let recs = self.0.read(id).0;
        let originals: HashSet<&String> = recs.iter().filter_map(|r| if let Item::Original { original } = &r.item { Some(original) } else { None }).collect();
        let mut out: Vec<Version> = recs
            .iter()
            .filter_map(Rec::head)
            .map(|h| Version { v: h.v, at: h.at, why: h.why, title: h.title.clone(), chars: h.chars, whole: h.orig.as_ref().is_none_or(|o| originals.contains(o)) })
            .collect();
        out.sort_by_key(|v| std::cmp::Reverse((v.at, v.v)));
        out
    }

    /// Une version de cette note contient-elle ce texte ?
    #[cfg(test)]
    pub fn holds(&self, id: u64, text: &str) -> bool {
        self.list(id).iter().any(|v| self.get(id, v.v).is_ok_and(|c| txt::plain_text(&c.0.blocks).contains(text)))
    }
    /// Contenu d'une version, et l'original du document Office : `None` pour une note normale,
    /// `Some(None)` s'il n'a pas été gardé.
    #[allow(clippy::type_complexity)]
    pub fn get(&self, id: u64, v: u32) -> Result<(Content, Option<Option<Vec<u8>>>), String> {
        self.flush();
        let _io = grab(&self.0.io);
        let recs = self.0.read(id).0;
        let (rec, head) = recs.iter().find_map(|r| r.head().filter(|h| h.v == v).map(|h| (r, h))).ok_or("Cette version n'existe plus.")?;
        let mut c: Content = inflate(&rec.data).ok().and_then(|b| serde_json::from_slice(&b).ok()).ok_or("Cette version est abîmée : elle ne peut plus être lue.")?;
        txt::sanitize_blocks(&mut c.blocks);
        let orig = head.orig.as_ref().map(|k| recs.iter().find(|r| matches!(&r.item, Item::Original { original } if original == k)).and_then(|r| inflate(&r.data).ok()));
        Ok((c, orig))
    }

    /* --- réglages et ménage --- */

    fn status(&self) -> Status {
        self.flush();
        let _io = grab(&self.0.io);
        let (bytes, notes) = self.0.total();
        let c = grab(&self.0.live).config.clone();
        Status { on: c.on, days: c.days, max_mb: c.max_mb, bytes, notes }
    }

    fn set(&self, on: bool, days: i64, max_mb: u64) -> Result<(), String> {
        let c = {
            let mut l = grab(&self.0.live);
            let less = days < l.config.days || max_mb < l.config.max_mb;
            // plus court ou plus petit : le ménage passe tout de suite
            let swept = if less { 0 } else { l.config.swept };
            l.config = Config { on, days: days.clamp(7, 3650), max_mb: max_mb.clamp(20, 10_000), swept };
            l.config.clone()
        };
        self.0.save_json(CONFIG, &c)
    }

    /// Une fois par jour : vieilles versions, notes disparues, place totale. `alive` : notes qui existent encore.
    fn sweep(&self, tz: i64, alive: &HashSet<u64>, now: i64) {
        let config = {
            let mut l = grab(&self.0.live);
            l.tz = tz;
            if !l.config.on && l.config.swept == 0 && self.0.total().1 == 0 {
                return;
            }
            // (horloge reculée : `swept` dans le futur ne bloque pas le ménage)
            if (now - l.config.swept).abs() < 20 * 3_600_000 {
                return;
            }
            l.config.swept = now;
            l.config.clone()
        };
        for id in self.0.ids() {
            // un fichier à la fois : une version à écrire n'attend pas la fin du ménage
            let _io = grab(&self.0.io);
            let (mut recs, clean) = self.0.read(id);
            if thin(&mut recs, now, tz, config.days, config.max_mb * 1024 * 1024 / 5, alive.contains(&id)) || !clean {
                let _ = write_all(&self.0.file(id), &recs);
            }
        }
        {
            let mut io = grab(&self.0.io);
            let total = self.0.total().0;
            *io = Some(total);
            if total > config.max_mb * 1024 * 1024 {
                self.0.shrink(&mut io, config.max_mb * 1024 * 1024);
            }
        }
        // historiques en attente qui n'existent plus
        let map = {
            let mut l = grab(&self.0.live);
            let n = l.detached.len();
            l.detached.retain(|_, id| self.0.file(*id).exists());
            (l.detached.len() != n).then(|| l.detached.clone())
        };
        if let Some(m) = map {
            let _ = self.0.save_json(DETACHED, &m);
        }
        let _ = self.0.save_json(CONFIG, &config);
    }
}

/* ------------------------------ différences ------------------------------ */

/// Ligne affichée dans la fenêtre « Historique ».
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Row {
    /// " " pareille, "-" dans la version seulement, "+" maintenant seulement, "~" même texte mais
    /// autre mise en forme, "…" lignes pareilles non montrées (`n`).
    t: &'static str,
    #[serde(skip_serializing_if = "String::is_empty")]
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    n: Option<usize>,
}

/// Lignes lisibles d'un contenu, avec le bloc d'où elles viennent.
fn lines(blocks: &[Block]) -> Vec<(String, usize)> {
    let text = |runs: &[txt::Run]| runs.iter().map(|r| r.text.as_str()).collect::<String>();
    let mut out = Vec::new();
    for (i, b) in blocks.iter().enumerate() {
        let t = match b.kind {
            Kind::Table => {
                out.extend(b.rows.iter().map(|r| (r.iter().map(|c| text(c)).collect::<Vec<_>>().join(" | "), i)));
                continue;
            }
            Kind::Img => format!("[Image : {}]", b.img.as_deref().unwrap_or("")),
            Kind::Task => format!("{} {}", if b.checked { "☑" } else if b.doing { "◐" } else { "☐" }, text(&b.runs)),
            Kind::Ul => format!("• {}", text(&b.runs)),
            Kind::Ol => format!("– {}", text(&b.runs)),
            Kind::P => text(&b.runs),
        };
        // fichier de code : un seul bloc peut contenir plusieurs lignes
        out.extend(t.split('\n').map(|l| (l.trim_end_matches('\r').to_string(), i)));
    }
    out
}

/// Suite de paires (ligne de `a`, ligne de `b`) communes, dans l'ordre.
fn common(a: &[u32], b: &[u32]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut todo = vec![(0, a.len(), 0, b.len(), true)];
    while let Some((mut a0, mut a1, mut b0, mut b1, anchors)) = todo.pop() {
        while a0 < a1 && b0 < b1 && a[a0] == b[b0] {
            out.push((a0, b0));
            (a0, b0) = (a0 + 1, b0 + 1);
        }
        while a0 < a1 && b0 < b1 && a[a1 - 1] == b[b1 - 1] {
            (a1, b1) = (a1 - 1, b1 - 1);
            out.push((a1, b1));
        }
        if a0 == a1 || b0 == b1 {
            continue;
        }
        if let Some(m) = myers(&a[a0..a1], &b[b0..b1]) {
            out.extend(m.into_iter().map(|(x, y)| (x + a0, y + b0)));
        } else if anchors {
            // très différents : on s'accroche d'abord aux lignes uniques des deux côtés
            let (mut pa, mut pb) = (a0, b0);
            for (x, y) in unique(&a[a0..a1], &b[b0..b1]).into_iter().map(|(x, y)| (x + a0, y + b0)) {
                out.push((x, y));
                todo.push((pa, x, pb, y, false));
                (pa, pb) = (x + 1, y + 1);
            }
            todo.push((pa, a1, pb, b1, false));
        }
        // sinon : tout est remplacé
    }
    out.sort_unstable();
    out
}

/// Lignes présentes une seule fois de chaque côté, dans le même ordre (plus longue suite croissante).
fn unique(a: &[u32], b: &[u32]) -> Vec<(usize, usize)> {
    let once = |s: &[u32]| {
        let mut m: HashMap<u32, Option<usize>> = HashMap::new();
        for (i, &x) in s.iter().enumerate() {
            m.entry(x).and_modify(|e| *e = None).or_insert(Some(i));
        }
        m
    };
    let mb = once(b);
    let mut pairs: Vec<(usize, usize)> = once(a).into_iter().filter_map(|(x, i)| Some((i?, (*mb.get(&x)?)?))).collect();
    pairs.sort_unstable();
    let (mut tails, mut prev): (Vec<usize>, Vec<Option<usize>>) = (Vec::new(), vec![None; pairs.len()]);
    for i in 0..pairs.len() {
        let k = tails.partition_point(|&t| pairs[t].1 < pairs[i].1);
        prev[i] = k.checked_sub(1).map(|k| tails[k]);
        if k == tails.len() { tails.push(i) } else { tails[k] = i }
    }
    let mut out = Vec::new();
    let mut cur = tails.last().copied();
    while let Some(i) = cur {
        out.push(pairs[i]);
        cur = prev[i];
    }
    out.reverse();
    out
}

/// Algorithme de Myers ; None s'il faut plus de 1 000 changements.
fn myers(a: &[u32], b: &[u32]) -> Option<Vec<(usize, usize)>> {
    const MAX: usize = 1000;
    let (n, m) = (a.len() as isize, b.len() as isize);
    let max = (a.len() + b.len()).min(MAX);
    let off = max as isize + 1;
    let mut v = vec![0isize; 2 * max + 3];
    let mut trace: Vec<Vec<isize>> = Vec::new();
    for d in 0..=max as isize {
        trace.push(v[(off - d - 1) as usize..=(off + d + 1) as usize].to_vec());
        for k in (-d..=d).step_by(2) {
            let at = |k: isize| v[(off + k) as usize];
            let mut x = if k == -d || (k != d && at(k - 1) < at(k + 1)) { at(k + 1) } else { at(k - 1) + 1 };
            while x < n && x - k < m && x >= 0 && x - k >= 0 && a[x as usize] == b[(x - k) as usize] {
                x += 1;
            }
            v[(off + k) as usize] = x;
            if x >= n && x - k >= m {
                // chemin retrouvé en remontant
                let mut out = Vec::new();
                let (mut x, mut y) = (n, m);
                for d in (0..=d).rev() {
                    let t = &trace[d as usize];
                    let at = |k: isize| t[(k + d + 1) as usize];
                    let k = x - y;
                    let pk = if k == -d || (k != d && at(k - 1) < at(k + 1)) { k + 1 } else { k - 1 };
                    let (px, py) = if d == 0 { (0, 0) } else { (at(pk), at(pk) - pk) };
                    while x > px && y > py {
                        (x, y) = (x - 1, y - 1);
                        out.push((x as usize, y as usize));
                    }
                    (x, y) = (px, py);
                }
                return Some(out);
            }
        }
    }
    None
}

/// Différences entre une version et le contenu actuel. `full` : toutes les lignes, sinon seulement
/// ce qui change avec un peu de texte autour. Le nombre de lignes renvoyées est limité (`cut`).
fn diff(old: &[Block], new: &[Block], full: bool) -> Diff {
    const AROUND: usize = 3;
    const MAX_ROWS: usize = 6000;
    let (a, b) = (lines(old), lines(new));
    let mut ids: HashMap<&str, u32> = HashMap::new();
    let mut nums: Vec<u32> = Vec::with_capacity(a.len() + b.len());
    for (l, _) in a.iter().chain(&b) {
        let next = ids.len() as u32;
        nums.push(*ids.entry(l).or_insert(next));
    }
    let nb = nums.split_off(a.len());
    let na = nums;
    let mut rows: Vec<Row> = Vec::new();
    let row = |t: &'static str, text: &str| Row { t, text: text.to_string(), n: None };
    let (mut i, mut j) = (0, 0);
    let (mut added, mut gone, mut styled) = (0, 0, 0);
    for (x, y) in common(&na, &nb).into_iter().chain([(a.len(), b.len())]) {
        rows.extend(a[i..x].iter().map(|l| row("-", &l.0)));
        rows.extend(b[j..y].iter().map(|l| row("+", &l.0)));
        gone += x - i;
        added += y - j;
        if x < a.len() {
            let same = old[a[x].1].same_content(&new[b[y].1]) || old[a[x].1].kind == Kind::Table;
            styled += usize::from(!same);
            rows.push(row(if same { " " } else { "~" }, &a[x].0));
        }
        (i, j) = (x + 1, y + 1);
    }
    if !full {
        let near: Vec<bool> = {
            let mut near = vec![false; rows.len()];
            for (i, _) in rows.iter().enumerate().filter(|(_, r)| r.t != " ") {
                near[i.saturating_sub(AROUND)..(i + AROUND + 1).min(rows.len())].fill(true);
            }
            near
        };
        let mut out: Vec<Row> = Vec::new();
        let mut i = 0;
        while i < rows.len() {
            let n = near[i..].iter().take_while(|x| !**x).count();
            // une ou deux lignes cachées prendraient autant de place
            if n > 2 {
                out.push(Row { t: "…", text: String::new(), n: Some(n) });
                i += n;
            } else {
                out.push(rows[i].clone());
                i += 1;
            }
        }
        rows = out;
    }
    let cut = rows.len() > MAX_ROWS;
    rows.truncate(MAX_ROWS);
    Diff { rows, added, removed: gone, styled, cut }
}

/* ------------------------------ commandes ------------------------------ */

#[derive(Clone, Debug, Serialize)]
struct Version {
    v: u32,
    at: i64,
    why: Why,
    title: String,
    chars: usize,
    /// Faux : original du document Office trop gros pour être gardé, on ne peut que lire et copier.
    whole: bool,
}

#[derive(Serialize)]
pub struct Diff {
    rows: Vec<Row>,
    added: usize,
    removed: usize,
    /// Lignes dont seule la mise en forme change.
    styled: usize,
    cut: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    on: bool,
    days: i64,
    max_mb: u64,
    bytes: u64,
    notes: usize,
}

#[derive(Serialize)]
pub struct Listed {
    on: bool,
    versions: Vec<Version>,
}

#[derive(Serialize)]
pub struct Restored {
    note: Note,
    /// Version qui garde ce qu'il y avait juste avant (« Annuler »).
    kept: Option<u32>,
}

async fn task<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

fn handle(app: &AppHandle) -> History {
    crate::lock(&app.state::<crate::Db>()).history.clone()
}

/// Versions d'une note, la plus récente en premier.
#[tauri::command]
pub async fn history_list(app: AppHandle, id: u64) -> Result<Listed, String> {
    task(move || {
        let h = handle(&app);
        let versions = h.list(id);
        let on = grab(&h.0.live).config.on;
        Ok(Listed { on, versions })
    })
    .await
}

/// Ce qui a changé entre une version et maintenant.
#[tauri::command]
pub async fn history_diff(app: AppHandle, id: u64, v: u32, full: bool) -> Result<Diff, String> {
    task(move || {
        let (h, now) = {
            let db = app.state::<crate::Db>();
            let store = crate::lock(&db);
            let n = store.data.notes.iter().find(|n| n.id == id && n.sealed.is_none()).ok_or("Cette note n'existe plus.")?;
            (store.history.clone(), n.blocks.clone())
        };
        Ok(diff(&h.get(id, v)?.0.blocks, &now, full))
    })
    .await
}

/// Contenu d'une version (« Copier »).
#[tauri::command]
pub async fn history_get(app: AppHandle, id: u64, v: u32) -> Result<Content, String> {
    task(move || handle(&app).get(id, v).map(|x| x.0)).await
}

/// Remet la note comme dans cette version ; le contenu actuel est gardé d'abord.
#[tauri::command]
pub async fn history_restore(app: AppHandle, id: u64, v: u32) -> Result<Restored, String> {
    task(move || {
        let db = app.state::<crate::Db>();
        let mut store = crate::lock(&db);
        let (note, kept) = store.restore_version(id, v)?;
        crate::persist(&store)?;
        Ok(Restored { note, kept })
    })
    .await
}

/// Ouvre une version dans une nouvelle note, sans fichier.
#[tauri::command]
pub async fn history_open(app: AppHandle, id: u64, v: u32, title: String) -> Result<Note, String> {
    task(move || {
        let db = app.state::<crate::Db>();
        let mut store = crate::lock(&db);
        let note = store.open_version(id, v, title)?;
        crate::persist(&store)?;
        Ok(note)
    })
    .await
}

#[tauri::command]
pub async fn history_status(app: AppHandle) -> Result<Status, String> {
    task(move || Ok(handle(&app).status())).await
}

#[tauri::command]
pub async fn history_set(app: AppHandle, on: bool, days: i64, max_mb: u64) -> Result<Status, String> {
    task(move || {
        let h = handle(&app);
        h.set(on, days, max_mb)?;
        let tz = grab(&h.0.live).tz;
        sweep(&app, tz);
        Ok(h.status())
    })
    .await
}

/// Efface tout l'historique.
#[tauri::command]
pub async fn history_clear(app: AppHandle) -> Result<Status, String> {
    task(move || {
        let h = handle(&app);
        h.clear()?;
        Ok(h.status())
    })
    .await
}

fn sweep(app: &AppHandle, tz: i64) {
    let (h, alive) = {
        let db = app.state::<crate::Db>();
        let store = crate::lock(&db);
        (store.history.clone(), store.data.notes.iter().chain(&store.data.trash).map(|n| n.id).collect())
    };
    h.sweep(tz, &alive, now_ms());
}

/// Appelée un peu après le lancement, puis de temps en temps : ménage une fois par jour.
/// `tz` = `Date.getTimezoneOffset()`.
#[tauri::command]
pub async fn history_tick(app: AppHandle, tz: i64) -> Result<(), String> {
    task(move || {
        sweep(&app, tz);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;
    use crate::txt::Run;

    const H: i64 = 3_600_000;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-histo-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        // nom complet : le dossier temporaire de Windows peut être en nom court (RUNNER~1)
        crate::store::simplify_path(fs::canonicalize(&d).unwrap())
    }
    fn b(t: &str) -> Block {
        Block { runs: vec![Run { text: t.into(), ..Default::default() }], ..Default::default() }
    }
    fn bs(t: &str) -> Vec<Block> {
        t.split('\n').map(b).collect()
    }
    fn write(s: &mut Store, id: u64, t: &str) {
        std::thread::sleep(Duration::from_millis(2)); // deux dates différentes
        let title = s.data.notes.iter().find(|n| n.id == id).unwrap().title.clone();
        s.update(id, title, bs(t)).unwrap();
    }
    /// 5 minutes ont passé.
    fn later(s: &Store, id: u64) {
        grab(&s.history.0.live).seen.remove(&id);
    }
    fn texts(s: &Store, id: u64) -> Vec<String> {
        s.history.list(id).iter().map(|v| txt::plain_text(&s.history.get(id, v.v).unwrap().0.blocks)).collect()
    }
    /// Aucun fichier du dossier (décompressé si c'est un historique) ne contient `secret`.
    fn nowhere(dir: &Path, secret: &str) {
        for e in fs::read_dir(dir).unwrap().flatten() {
            if e.path().is_dir() {
                nowhere(&e.path(), secret);
                continue;
            }
            let bytes = fs::read(e.path()).unwrap();
            let mut all = bytes.clone();
            for r in parse(&bytes).0 {
                all.extend(inflate(&r.data).unwrap());
            }
            assert!(!String::from_utf8_lossy(&all).contains(secret), "{} contient le secret", e.path().display());
        }
    }

    #[test]
    fn versions_pendant_la_frappe() {
        let d = tmp("frappe");
        let mut s = Store::load(d.clone());
        grab(&s.history.0.queue).threaded = true;
        let id = s.create(None).id;
        write(&mut s, id, "a");
        assert!(texts(&s, id).is_empty(), "une note vide n'est pas une version");
        for t in ["ab", "abc", "abcd"] {
            write(&mut s, id, t);
        }
        assert!(texts(&s, id).is_empty(), "rien à chaque frappe");
        later(&s, id);
        write(&mut s, id, "abcde");
        write(&mut s, id, "abcdef");
        assert_eq!(texts(&s, id), ["abcd"]);
        // même contenu réenregistré : rien ; contenu revenu au même : pas de doublon
        later(&s, id);
        write(&mut s, id, "abcdef");
        assert_eq!(texts(&s, id).len(), 1);
        write(&mut s, id, "abcdefg");
        later(&s, id);
        write(&mut s, id, "abcdef");
        later(&s, id);
        write(&mut s, id, "autre");
        assert_eq!(texts(&s, id), ["abcdef", "abcdefg", "abcdef", "abcd"]);
        // note quittée puis reprise : pas dans la minute, puis tout de suite
        write(&mut s, id, "autre chose");
        s.history.shown(1);
        write(&mut s, id, "autre chose encore");
        assert_eq!(texts(&s, id).len(), 4);
        {
            let mut l = grab(&s.history.0.live);
            let e = l.seen.get_mut(&id).unwrap();
            assert!(e.left);
            e.last = e.last.checked_sub(SHORT_GAP).unwrap();
        }
        write(&mut s, id, "fin");
        assert_eq!(texts(&s, id)[0], "autre chose encore");
        // relu après un redémarrage
        s.save().unwrap();
        let s = Store::load(d);
        assert_eq!(texts(&s, id).len(), 5);
        assert_eq!(s.history.list(id)[0].why, Why::Auto);
    }

    #[test]
    fn grand_changement_garde_tout_de_suite() {
        let d = tmp("grand");
        let mut s = Store::load(d);
        let id = s.create(None).id;
        let long = "phrase importante ".repeat(20);
        write(&mut s, id, "x");
        write(&mut s, id, &long);
        write(&mut s, id, &format!("{long} et la suite"));
        assert!(texts(&s, id).is_empty());
        // tout effacé d'un coup
        write(&mut s, id, "");
        assert_eq!(texts(&s, id), [format!("{long} et la suite")]);
        assert_eq!(s.history.list(id)[0].why, Why::Big);
        // « Remplacer tout » : du début à la fin
        write(&mut s, id, &long);
        write(&mut s, id, &long.replace("importante", "urgente"));
        assert_eq!(texts(&s, id)[0], long);
        // longueur retirée : seul le milieu compte
        assert_eq!(removed(&bs("un\ndeux\ntrois"), &bs("un\nDEUX\ntrois")), 4);
        assert_eq!(removed(&bs("aaa"), &bs("aaaa")), 0);
        assert_eq!(removed(&bs("aaaa"), &bs("aa")), 2);
        assert_eq!(removed(&bs("été\nhiver"), &[]), 9);
        assert_eq!(removed(&[], &bs("été")), 0);
    }

    #[test]
    fn espacement() {
        // 25 h après le début d'un jour, en UTC
        let now = 20_000 * DAY + 15 * H;
        let run = |ages: &[i64], days| -> Vec<i64> {
            let list: Vec<(i64, usize)> = ages.iter().rev().map(|h| (now - h * H, 100)).collect();
            let k = kept(&list, now, 0, days, true);
            ages.iter().rev().zip(k).filter(|(_, k)| *k).map(|(a, _)| *a).rev().collect()
        };
        // aujourd'hui et hier : tout ; avant : la dernière de chaque jour
        assert_eq!(run(&[0, 1, 2, 14, 16, 30, 38, 40, 45, 60, 64, 70], 90), [0, 1, 2, 14, 16, 30, 38, 40, 64]);
        // une par jour pendant 30 jours, puis une par semaine, puis plus rien
        let daily: Vec<i64> = (0..200).map(|d| d * 24).collect();
        let k = run(&daily, 90);
        assert_eq!(k[..31], daily[..31]);
        assert_eq!(k.len(), 31 + 10, "{k:?}");
        assert!(k[32..].windows(2).all(|w| w[1] - w[0] == 7 * 24));
        assert!(*k.last().unwrap() <= 90 * 24);
        // refait le lendemain ou deux fois de suite : stable
        let list: Vec<(i64, usize)> = k.iter().rev().map(|h| (now - h * H, 100)).collect();
        assert!(kept(&list, now, 0, 90, true).iter().all(|x| *x));
        // les 3 dernières restent, sauf si la note n'existe plus
        let old = [(now - 900 * DAY, 5), (now - 800 * DAY, 5), (now - 700 * DAY, 5), (now - 600 * DAY, 5)];
        assert_eq!(kept(&old, now, 0, 90, true), [false, true, true, true]);
        assert_eq!(kept(&old, now, 0, 90, false), [false; 4]);
        // vidée par erreur puis un peu de texte : la version longue du jour reste aussi
        let day = now - 5 * DAY;
        let wiped = [(day, 50), (day + H, 9000), (day + 2 * H, 10), (now - 3, 1), (now - 2, 1), (now - 1, 1)];
        assert_eq!(kept(&wiped, now, 0, 90, true), [false, true, true, true, true, true]);
        // horloge reculée : les versions « du futur » ne sont pas effacées
        assert_eq!(kept(&[(now + 400 * DAY, 5), (now - 3, 5), (now - 2, 5), (now - 1, 5), (now, 5)], now, 0, 90, true), [true; 5]);
        // fuseau : 23 h et 1 h du matin à Paris ne sont pas le même jour
        let paris = -60;
        let eve = 19_990 * DAY - 2 * H;
        let two = [(eve, 5), (eve + 2 * H, 5), (now - 2, 5), (now - 1, 5), (now, 5)];
        assert_eq!(kept(&two, now, paris, 90, true)[..2], [true, true]);
        assert_eq!(kept(&[], now, 0, 90, true), Vec::<bool>::new());
    }

    #[test]
    fn restaurer_et_revenir() {
        let d = tmp("restaurer");
        let mut s = Store::load(d.clone());
        let id = s.create(None).id;
        write(&mut s, id, "un");
        let file = d.join("Liste.txt");
        s.save_to_desktop(id, "Liste".into(), bs("un"), Some(file.clone())).unwrap();
        later(&s, id);
        write(&mut s, id, "deux");
        let v = s.history.list(id)[0].v;
        s.history.set(false, 90, 200).unwrap();
        let (n, kept) = s.restore_version(id, v).unwrap();
        assert_eq!(txt::plain_text(&n.blocks), "un");
        assert_eq!(fs::read_to_string(&file).unwrap().trim_end(), "un");
        // la version d'avant est gardée, même avec l'historique désactivé : on revient
        let (n, _) = s.restore_version(id, kept.unwrap()).unwrap();
        assert_eq!(txt::plain_text(&n.blocks), "deux");
        assert_eq!(fs::read_to_string(&file).unwrap().trim_end(), "deux");
        assert!(s.restore_version(id, 99).is_err());
        // comme nouvelle note, sans fichier
        let n = s.open_version(id, v, "Liste (version)".into()).unwrap();
        assert!(n.path.is_none() && n.id != id);
        assert_eq!(txt::plain_text(&n.blocks), "un");
        // désactivé : plus rien n'est gardé
        let before = texts(&s, id).len();
        later(&s, id);
        write(&mut s, id, "trois");
        assert_eq!(texts(&s, id).len(), before);
    }

    #[test]
    fn markdown_code_et_formats() {
        let d = tmp("formats");
        let mut s = Store::load(d.clone());
        // .md : les fins de ligne et le Markdown du fichier sont gardés
        let md = d.join("Idée.md");
        fs::write(&md, "# Titre\n\n- [ ] tâche\n").unwrap();
        let id = s.open_file(&md).unwrap().id;
        s.update(id, "Idée".into(), bs("tout changé")).unwrap();
        let v = s.history.list(id)[0].v;
        s.restore_version(id, v).unwrap();
        assert_eq!(fs::read_to_string(&md).unwrap(), "# Titre\n\n- [ ] tâche\n");
        // code
        let py = d.join("a.py");
        fs::write(&py, "a = 1\nif a:\n    print(a)\n").unwrap();
        let id = s.open_file(&py).unwrap().id;
        s.update(id, "a".into(), bs("rien")).unwrap();
        let v = s.history.list(id)[0].v;
        s.restore_version(id, v).unwrap();
        assert_eq!(fs::read_to_string(&py).unwrap(), "a = 1\nif a:\n    print(a)\n");
        // passage en Markdown (perd les couleurs) : gardé d'abord, et on y revient
        let id = s.create(None).id;
        let mut red = b("rouge");
        red.runs[0].color = Some("#ff0000".into());
        s.update(id, "Couleurs".into(), vec![red.clone()]).unwrap();
        s.set_md(id, true).unwrap();
        let v = s.history.list(id)[0].v;
        let (n, _) = s.restore_version(id, v).unwrap();
        assert!(!n.md);
        assert_eq!(n.blocks, vec![red]);
        // devenue une note de code, puis restaurée : redevient une note
        s.set_ext(id, Some("py".into())).unwrap();
        let v = s.history.list(id)[0].v;
        let (n, _) = s.restore_version(id, v).unwrap();
        assert_eq!(n.ext, None);
    }

    #[test]
    fn fichier_modifie_ailleurs() {
        let d = tmp("ailleurs");
        let f = d.join("Note.txt");
        fs::write(&f, "ici").unwrap();
        let mut s = Store::load(d.clone());
        let id = s.open_file(&f).unwrap().id;
        std::thread::sleep(Duration::from_millis(20));
        fs::write(&f, "ailleurs").unwrap();
        s.refresh_from_disk(id).unwrap();
        assert_eq!(texts(&s, id), ["ici"]);
        assert_eq!(s.history.list(id)[0].why, Why::Reload);
        // relu encore, dans la même minute : rien, sauf si on a écrit entre-temps dans Notes
        let ext = |s: &mut Store, t: &str| {
            std::thread::sleep(Duration::from_millis(20));
            fs::write(&f, t).unwrap();
            s.refresh_from_disk(id).unwrap();
        };
        ext(&mut s, "ailleurs 2");
        assert_eq!(texts(&s, id).len(), 1);
        s.update(id, "Note".into(), bs("à moi")).unwrap();
        assert_eq!(texts(&s, id).len(), 1);
        ext(&mut s, "ailleurs");
        assert_eq!(texts(&s, id), ["à moi", "ici"]);
        // modifié ailleurs puis écrasé par Notes : cette version-là aussi
        std::thread::sleep(Duration::from_millis(20));
        fs::write(&f, "encore ailleurs").unwrap();
        later(&s, id);
        s.update(id, "Note".into(), bs("chez moi")).unwrap();
        let mut t = texts(&s, id);
        t.sort();
        assert_eq!(t, ["ailleurs", "encore ailleurs", "ici", "à moi"]);
        assert!(s.history.list(id).iter().any(|v| v.why == Why::Elsewhere));
    }

    #[test]
    fn verrouillage() {
        let d = tmp("verrou");
        let mut s = Store::load(d.clone());
        grab(&s.history.0.queue).threaded = true;
        let id = s.create(None).id;
        write(&mut s, id, "MON-SECRET un");
        later(&s, id);
        write(&mut s, id, "MON-SECRET deux");
        assert_eq!(texts(&s, id).len(), 1);
        // une version attend encore d'être écrite au moment du verrouillage
        for i in 0..20 {
            later(&s, id);
            write(&mut s, id, &format!("MON-SECRET {i}"));
        }
        let key = crate::chiffre::new_key("motdepasse", crate::chiffre::COST_TEST).unwrap();
        s.seal(id, &key).unwrap();
        s.save().unwrap();
        s.save_backup().unwrap();
        s.history.flush();
        std::thread::sleep(Duration::from_millis(100));
        assert!(!s.history.0.file(id).exists());
        nowhere(&d, "MON-SECRET");
        // ouverte avec son mot de passe et modifiée : toujours rien
        let bytes = s.sealed_bytes(id).unwrap();
        let (key, content) = crate::chiffre::open("motdepasse", &bytes).unwrap();
        s.open_sealed(id, key, &content).unwrap();
        s.update(id, "Coffre".into(), bs("MON-SECRET ouvert")).unwrap();
        later(&s, id);
        s.update(id, "Coffre".into(), bs("rien")).unwrap();
        s.keep_version(id);
        assert!(s.history.list(id).is_empty());
        assert!(s.restore_version(id, 1).is_err() && s.open_version(id, 1, "x".into()).is_err());
        s.save().unwrap();
        nowhere(&d, "MON-SECRET");
        // un reste d'historique (coupure pendant le verrouillage) est effacé au lancement
        fs::write(s.history.0.file(id), b"reste").unwrap();
        let s = Store::load(d);
        assert!(!s.history.0.file(id).exists());
    }

    #[test]
    fn supprimer_renommer_retirer() {
        let d = tmp("projet");
        let dir = d.join("Projet");
        fs::create_dir_all(dir.join("sous")).unwrap();
        let f = dir.join("sous/Cours.md");
        fs::write(&f, "avant").unwrap();
        let mut s = Store::load(d.join("appli"));
        let id = s.open_file(&f).unwrap().id;
        s.update(id, "Cours".into(), bs("après")).unwrap();
        // renommée par son titre, puis son dossier déplacé
        s.update(id, "Leçon".into(), bs("après")).unwrap();
        let to = d.join("Ailleurs");
        fs::rename(&dir, &to).unwrap();
        s.moved(&dir, &to);
        assert_eq!(texts(&s, id), ["avant"]);
        // projet retiré de la liste, renommé pendant ce temps, puis rouvert : l'historique revient
        s.history.flush();
        s.forget_under(&to, true);
        let end = d.join("Fin");
        fs::rename(&to, &end).unwrap();
        s.moved(&to, &end);
        s.save().unwrap();
        let mut s = Store::load(d.join("appli"));
        let new = s.open_file(&end.join("sous/Leçon.md")).unwrap().id;
        assert_ne!(new, id);
        assert_eq!(texts(&s, new), ["avant"]);
        assert!(!s.history.0.file(id).exists());
        // supprimé pour de bon
        s.forget_under(&end, false);
        assert!(!s.history.0.file(new).exists());
        // corbeille de Notes : gardé, puis effacé avec elle
        let a = s.create(None).id;
        write(&mut s, a, "un");
        later(&s, a);
        write(&mut s, a, "deux");
        s.history.flush();
        s.trash(a).unwrap();
        s.restore(a).unwrap();
        assert_eq!(texts(&s, a), ["un"]);
        s.trash(a).unwrap();
        s.empty_trash();
        assert!(!s.history.0.file(a).exists());
        // projet retiré puis dossier supprimé : ce qui attendait part aussi
        let g = d.join("Autre/x.txt");
        fs::create_dir_all(g.parent().unwrap()).unwrap();
        fs::write(&g, "un").unwrap();
        let x = s.open_file(&g).unwrap().id;
        s.update(x, "x".into(), bs("deux")).unwrap();
        s.history.flush();
        s.forget_under(g.parent().unwrap(), true);
        assert!(s.history.0.file(x).exists());
        s.forget_under(g.parent().unwrap(), false);
        assert!(!s.history.0.file(x).exists());
        assert!(grab(&s.history.0.live).detached.is_empty());
    }

    #[test]
    fn fichier_abime() {
        let d = tmp("abime");
        let mut s = Store::load(d);
        let id = s.create(None).id;
        for i in 0..6 {
            write(&mut s, id, &format!("version {i}"));
            later(&s, id);
        }
        assert_eq!(texts(&s, id).len(), 5);
        let f = s.history.0.file(id);
        let good = fs::read(&f).unwrap();
        // un octet changé au milieu, fin coupée, début perdu, du vide, n'importe quoi : jamais de panne
        let mut bad = good.clone();
        let mid = bad.len() / 2;
        bad[mid] ^= 0xff;
        fs::write(&f, &bad).unwrap();
        assert_eq!(texts(&s, id).len(), 4);
        fs::write(&f, &good[..good.len() - 3]).unwrap();
        assert_eq!(texts(&s, id).len(), 4);
        // la version suivante répare le fichier
        later(&s, id);
        write(&mut s, id, "nouvelle");
        assert_eq!(texts(&s, id).len(), 5);
        assert!(parse(&fs::read(&f).unwrap()).1);
        fs::write(&f, &good[40..]).unwrap();
        assert_eq!(texts(&s, id).len(), 4);
        let mut huge = HEADER.to_vec();
        huge.extend_from_slice(MARK);
        huge.extend_from_slice(&[0xff; 12]);
        for junk in [&b""[..], b"\n", b"\nVRS", &huge, &good[..25]] {
            fs::write(&f, junk).unwrap();
            assert!(texts(&s, id).is_empty());
        }
        later(&s, id);
        write(&mut s, id, "encore");
        assert_eq!(texts(&s, id), ["nouvelle"]);
        // réglages illisibles : ceux d'origine
        fs::write(s.history.0.dir.join(CONFIG), b"{oups").unwrap();
        assert!(grab(&History::open(s.app_dir()).0.live).config.on);
    }

    /// Texte qui se compresse mal.
    fn noise(seed: u64, len: usize) -> String {
        let mut x = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        let mut next = || {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            char::from(b'0' + (x % 74) as u8)
        };
        (0..len).map(|_| next()).collect()
    }

    #[test]
    fn place_limitee() {
        let d = tmp("place");
        let mut s = Store::load(d);
        grab(&s.history.0.live).config.max_mb = 1; // 200 Ko au plus par note
        let mut ids = Vec::new();
        for n in 0..8 {
            let id = s.create(None).id;
            ids.push(id);
            for i in 0..12 {
                later(&s, id);
                write(&mut s, id, &noise(n * 100 + i + 1, 40_000));
            }
            s.history.flush();
            let size = fs::metadata(s.history.0.file(id)).map_or(0, |m| m.len());
            assert!(size <= 1024 * 1024 / 5 + 40_000, "{size}");
        }
        let (total, files) = s.history.0.total();
        assert!(total <= 1024 * 1024, "{total}");
        assert_eq!(files, 8, "la dernière version de chaque note reste");
        // les plus anciennes sont parties, les plus récentes sont là
        assert!(s.history.list(ids[0]).len() < s.history.list(ids[7]).len());
        assert_eq!(texts(&s, ids[7])[0], noise(700 + 11, 40_000));
        // la taille retenue en mémoire est la vraie
        assert_eq!(grab(&s.history.0.io).unwrap_or(total), total);
    }

    #[test]
    fn menage() {
        let d = tmp("menage");
        let mut s = Store::load(d);
        let id = s.create(None).id;
        let gone = 42;
        let now = now_ms();
        for (id, days) in [(id, 5), (id, 100), (id, 200), (id, 300), (id, 400), (gone, 10), (gone, 200)] {
            let job = Job { id, at: now - days * DAY, why: Why::Auto, title: "t".into(), content: Content { blocks: bs(&format!("{days}")), md: false, ext: "txt".into() }, orig: None };
            // sans ménage à l'ajout : écrits directement
            let raw = serde_json::to_vec(&job.content).unwrap();
            let (mut recs, _) = s.history.0.read(id);
            let v = recs.len() as u32 + 1;
            recs.push(Rec { item: Item::Version(Head { v, at: job.at, why: job.why, title: job.title, chars: 1, sum: crc32fast::hash(&raw), raw: raw.len() as u64, orig: None }), data: deflate(&raw) });
            fs::create_dir_all(&s.history.0.dir).unwrap();
            write_all(&s.history.0.file(id), &recs).unwrap();
        }
        let alive = HashSet::from([id]);
        s.history.sweep(-60, &alive, now);
        assert_eq!(texts(&s, id), ["5", "100", "200"]);
        assert_eq!(texts(&s, gone), ["10"]);
        // pas deux fois le même jour, sauf si la durée diminue ; horloge reculée : pas bloqué
        s.history.sweep(-60, &HashSet::new(), now + H);
        assert_eq!(texts(&s, id).len(), 3);
        s.history.sweep(-60, &alive, now - 40 * DAY);
        assert!(grab(&s.history.0.live).config.swept < now);
        s.history.set(true, 7, 200).unwrap();
        s.history.sweep(-60, &alive, now);
        assert!(!s.history.0.file(gone).exists());
        s.history.clear().unwrap();
        assert_eq!(s.history.0.total(), (0, 0));
        assert!(s.history.status().on && s.history.status().days == 7);
    }

    #[test]
    fn document_office() {
        let d = tmp("office");
        let f = d.join("Lettre.docx");
        fs::write(&f, crate::export::office_bytes("docx", &bs("Bonjour\nà tous")).unwrap()).unwrap();
        let mut s = Store::load(d.join("appli"));
        let n = s.open_file(&f).unwrap();
        let id = n.id;
        let first = n.blocks.clone();
        let mut two = first.clone();
        two[0].runs[0].text = "Salut".into();
        s.update(id, n.title.clone(), two).unwrap();
        // remplacé ailleurs par un tout autre document : l'original change
        std::thread::sleep(Duration::from_millis(20));
        fs::write(&f, crate::export::office_bytes("docx", &bs("Un\nautre\ndocument\nplus long")).unwrap()).unwrap();
        later(&s, id);
        s.refresh_from_disk(id).unwrap();
        assert_eq!(texts(&s, id), ["Salut\nà tous", "Bonjour\nà tous"]);
        let read = |f: &Path| txt::plain_text(&crate::store::read_file(f, false).unwrap().blocks);
        let v = s.history.list(id)[0].v;
        let (_, kept) = s.restore_version(id, v).unwrap();
        assert_eq!(read(&f), "Salut\nà tous");
        s.restore_version(id, kept.unwrap()).unwrap();
        assert_eq!(read(&f), "Un\nautre\ndocument\nplus long");
        // nouvelle note : avec sa propre copie de l'original
        let n = s.open_version(id, v, "Lettre (version)".into()).unwrap();
        assert_eq!(n.ext.as_deref(), Some("docx"));
        assert!(Path::new(n.original.as_deref().unwrap()).is_file());
        let out = d.join("copie.docx");
        s.save_to_desktop(n.id, n.title.clone(), n.blocks.clone(), Some(out.clone())).unwrap();
        assert_eq!(read(&out), "Salut\nà tous");
        // l'original n'est gardé qu'une fois
        let recs = parse(&fs::read(s.history.0.file(id)).unwrap()).0;
        assert_eq!(recs.iter().filter(|r| r.head().is_none()).count(), 2);
    }

    fn show(d: &Diff) -> Vec<String> {
        d.rows.iter().map(|r| format!("{}{}", r.t, r.n.map_or(r.text.clone(), |n| n.to_string()))).collect()
    }

    #[test]
    fn differences() {
        let d = diff(&bs("a\nb\nc\nd\ne\nf\ng\nh\nk"), &bs("a\nb\nc\nd\ne\nf\nG\nh\nk\nl"), false);
        assert_eq!(show(&d), ["…3", " d", " e", " f", "-g", "+G", " h", " k", "+l"]);
        assert_eq!((d.added, d.removed, d.styled, d.cut), (2, 1, 0, false));
        assert_eq!(show(&diff(&bs("a\nb\nc\nd"), &bs("a\nb\nc\nd"), false)), ["…4"]);
        assert_eq!(show(&diff(&bs("a\nb\nc\nd"), &bs("a\nb\nc\nd"), true)), [" a", " b", " c", " d"]);
        assert_eq!(show(&diff(&[], &bs("a"), false)), ["+a"]);
        assert_eq!(show(&diff(&bs("a"), &[], false)), ["-a"]);
        assert!(diff(&[], &[], true).rows.is_empty());
        // mise en forme seulement ; tâche cochée ; tableau
        let mut g = b("gras");
        g.runs[0].b = true;
        assert_eq!(show(&diff(&bs("gras"), &[g], false)), ["~gras"]);
        let task = |checked| Block { kind: Kind::Task, checked, ..b("lait") };
        assert_eq!(show(&diff(&[task(false)], &[task(true)], false)), ["-☐ lait", "+☑ lait"]);
        let table = Block { kind: Kind::Table, rows: vec![vec![b("x").runs, b("y").runs], vec![b("1").runs, b("2").runs]], ..Default::default() };
        assert_eq!(show(&diff(&[table], &[], false)), ["-x | y", "-1 | 2"]);
    }

    /// Le résultat de `common` est juste, même pour des textes très différents : suite croissante de lignes égales.
    #[test]
    fn differences_au_hasard() {
        let mut x = 7u64;
        let mut rnd = |n: u64| {
            x = x.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (x >> 33) % n
        };
        let lcs = |a: &[u32], b: &[u32]| {
            let mut t = vec![vec![0; b.len() + 1]; a.len() + 1];
            for i in 0..a.len() {
                for j in 0..b.len() {
                    t[i + 1][j + 1] = if a[i] == b[j] { t[i][j] + 1 } else { t[i][j + 1].max(t[i + 1][j]) };
                }
            }
            t[a.len()][b.len()]
        };
        for k in 0..400 {
            let a: Vec<u32> = (0..rnd(30)).map(|_| rnd(6) as u32).collect();
            let b: Vec<u32> = (0..rnd(30)).map(|_| rnd(6) as u32).collect();
            let c = common(&a, &b);
            assert!(c.windows(2).all(|w| w[0].0 < w[1].0 && w[0].1 < w[1].1), "{k}");
            assert!(c.iter().all(|&(i, j)| a[i] == b[j]));
            assert_eq!(c.len(), lcs(&a, &b), "{a:?} {b:?}");
        }
        // très gros et très différent : pas trop lent, toujours juste
        let a: Vec<u32> = (0..30_000).collect();
        let b: Vec<u32> = (0..30_000).map(|i| if i % 3 == 0 { 100_000 + i } else { i }).collect();
        let c = common(&a, &b);
        assert_eq!(c.len(), 20_000);
        let c = common(&a, &(50_000..80_000).collect::<Vec<_>>());
        assert!(c.is_empty());
    }

    /// Mesures : `cargo test --release mesures_historique -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn mesures_historique() {
        let d = tmp("mesures");
        let mut s = Store::load(d.clone());
        // note de 2 Mo : 20 000 lignes de 100 caractères
        let lines: Vec<String> = (0..20_000).map(|i| format!("Ligne {i} : {}", noise(i + 1, 40) + &"du texte ordinaire et répété ".repeat(2))).collect();
        let big = |k: usize| {
            let mut l = lines.clone();
            l[k].push_str(" modifiée");
            l.iter().map(|x| b(x)).collect::<Vec<_>>()
        };
        let id = s.create(None).id;
        let mut n = s.data.notes[0].clone();
        n.blocks = big(1);
        s.data.notes[0].blocks = big(1);
        let time = |name: &str, f: &mut dyn FnMut()| {
            let t = Instant::now();
            f();
            println!("{name} : {:.1} ms", t.elapsed().as_secs_f64() * 1000.0);
        };
        let new = big(10_000);
        let mut cur = Note { blocks: new.clone(), ..n.clone() };
        let old = big(1);
        time("2 Mo, frappe avec version à garder (avant le fil à part)", &mut || s.history.changed(&cur, old.clone(), false));
        time("2 Mo, écriture dans le fil à part", &mut || s.history.flush());
        cur.blocks = big(11_000);
        time("2 Mo, frappe ordinaire (comparaison seulement)", &mut || s.history.changed(&cur, new.clone(), false));
        s.data.notes[0].blocks = cur.blocks.clone();
        println!("taille d'une version : {} Ko", s.history.0.total().0 / 1024);
        for i in 0..10 {
            later(&s, id);
            let old = std::mem::replace(&mut cur.blocks, big(i));
            s.history.changed(&cur, old, false);
        }
        time("10 autres versions de 2 Mo", &mut || s.history.flush());
        time("liste", &mut || assert_eq!(s.history.list(id).len(), 11));
        let c = s.history.get(id, 1).unwrap().0;
        time("comparaison", &mut || assert!(diff(&c.blocks, &cur.blocks, false).added > 0));
        // 3 000 notes
        for i in 0..3000u64 {
            let mut n = n.clone();
            n.id = i + 1;
            n.blocks = bs(&noise(i + 1, 2000));
            s.history.changed(&n, bs(&noise(i + 9000, 2000)), false);
        }
        time("3 000 versions de 2 Ko", &mut || s.history.flush());
        time("place utilisée", &mut || drop(s.history.status()));
        let alive: HashSet<u64> = (1..=3000).collect();
        time("ménage du jour", &mut || s.history.sweep(0, &alive, now_ms()));
        time("ouvrir l'historique au lancement", &mut || drop(History::open(&d)));
        println!("total : {} Mo", s.history.0.total().0 / 1024 / 1024);
        let _ = fs::remove_dir_all(d);
    }
}
