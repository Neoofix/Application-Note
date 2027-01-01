//! Celui qui a rejoint le projet de quelqu'un : tous les fichiers sont aussi chez lui. Pour chaque fichier,
//! `base` retient le contenu qu'il avait des deux côtés la dernière fois que tout était pareil : ce qui a
//! bougé depuis, et de quel côté, s'en déduit (`plan`), même après des jours sans se voir.
//! Un fichier changé des deux côtés n'écrase rien : la version d'ici est gardée à côté.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::async_runtime::{channel, spawn, Receiver, Sender};

use super::disque::{self, Scanner, Tree, DIR, MAX_FILES, MAX_FILE};
use super::fil::{Frame, Incoming, Line, Msg, Person, Sheet, VERSION};
use super::{listen, notes_under, pace, rel_of, Ev, Home, Status};
use crate::ensemble::refusal;
use crate::partage::{Channel, Mode};

/// Empreintes chez l'hôte et ici, la dernière fois que les deux côtés étaient pareils.
pub type Base = BTreeMap<String, (String, String)>;
/// Chez l'hôte : empreinte et taille.
pub type Remote = BTreeMap<String, (String, u64)>;

/// Projet rejoint, gardé entre deux lancements (`projets-partages/<id>.json`).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Memo {
    pub id: String,
    /// Lien reçu, pour y revenir.
    pub lien: String,
    pub dossier: PathBuf,
    /// Nom de la personne qui partage.
    pub qui: String,
    pub mode: Mode,
    /// Le partage est fini : plus rien ne part ni n'arrive.
    #[serde(default)]
    pub fini: Option<String>,
    #[serde(default)]
    pub base: Base,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Act {
    /// Pareil des deux côtés : à retenir.
    Same,
    Pull,
    Push,
    /// Enlevé chez l'hôte : à enlever ici.
    DropHere,
    /// Enlevé ici : à enlever chez l'hôte.
    DropThere,
    Both,
}

/// Ce qu'il y a à faire, fichier par fichier. `skip` : notes écrites à deux en ce moment, transferts en cours.
pub fn plan(remote: &Remote, local: &Tree, base: &Base, skip: &dyn Fn(&str) -> bool) -> Vec<(String, Act)> {
    let all: BTreeSet<&String> = remote.keys().chain(local.keys()).chain(base.keys()).collect();
    all.into_iter()
        .filter(|p| !skip(p))
        .filter_map(|p| {
            let (h, l) = (remote.get(p).map(|x| &x.0), local.get(p).map(|x| &x.hash));
            let b = base.get(p);
            let act = if h == l {
                match (h, b) {
                    (Some(h), Some(b)) if b.0 == *h && b.1 == *h => return None,
                    _ => Act::Same,
                }
            } else {
                let (there, here) = (h != b.map(|b| &b.0), l != b.map(|b| &b.1));
                // les commandes du projet viennent toujours de l'hôte
                let own = p == crate::project::PROJECT_FILE;
                match (h, l) {
                    (Some(_), None) if !here || there || own => Act::Pull,
                    (Some(_), None) => Act::DropThere,
                    (None, Some(_)) if here && !own => Act::Push,
                    (None, Some(_)) => Act::DropHere,
                    (Some(_), Some(_)) if !here || own => Act::Pull,
                    (Some(_), Some(_)) if !there => Act::Push,
                    _ => Act::Both,
                }
            };
            Some((p.clone(), act))
        })
        .collect()
}

struct Live {
    id: u32,
    /// Place du fichier chez l'hôte, et ici.
    there: String,
    here: String,
    to: Option<Sender<Vec<u8>>>,
    /// Dernière fois que la note était affichée.
    seen: Instant,
    /// Finie par l'hôte à ce moment-là, alors qu'il avait tout reçu d'ici.
    sent: Option<Instant>,
}
/// Beaucoup de fichiers disparus d'un coup : on demande avant de suivre.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Hold {
    Here,
    There,
}

pub struct Guest {
    home: Arc<dyn Home>,
    memo: Memo,
    file: PathBuf,
    /// Prénom d'ici (nom de la version gardée à côté).
    name: String,
    me: Sender<Ev>,
    line: Option<Line>,
    /// Change à chaque connexion : ce qui arrive encore d'une ancienne est ignoré.
    serial: u32,
    you: u32,
    remote: Option<Remote>,
    local: Tree,
    scanner: Scanner,
    notes: HashMap<u64, String>,
    people: Vec<Person>,
    incoming: Option<Incoming>,
    /// Fichiers demandés (taille, et ce qu'il y avait ici à ce moment-là), envoyés (empreinte), ou qu'on attend de voir disparaître chez l'hôte.
    gets: HashMap<String, (u64, Option<String>)>,
    puts: HashMap<String, String>,
    dels: HashMap<String, Instant>,
    /// Impossible pour l'instant : pas de nouvel essai tant que rien ne change, ou avant un moment.
    stuck: HashMap<String, (Option<String>, Option<String>, Instant)>,
    lives: HashMap<u64, Live>,
    tried: HashMap<u64, Instant>,
    next: u32,
    shown: Option<u64>,
    told: Option<String>,
    last: Instant,
    pause: Duration,
    /// Renommages vus ici, et chez l'hôte.
    hints: [Vec<(String, String)>; 2],
    hold: Option<(Hold, usize)>,
    allowed: bool,
    /// Octets reçus, et attendus.
    got: (u64, u64),
    news: News,
    /// Tout a été reçu au moins une fois.
    whole: bool,
    dirty: bool,
    saved: Instant,
    away: bool,
    status: Option<Status>,
    idle: bool,
    /// Projet refermé : on finit ce qui est en cours, puis on s'en va.
    closing: Option<Instant>,
}

impl Guest {
    pub fn new(home: Arc<dyn Home>, memo: Memo, file: PathBuf, name: String, me: Sender<Ev>) -> Guest {
        let now = Instant::now();
        let whole = !memo.base.is_empty();
        Guest {
            home, memo, file, name, me, line: None, serial: 0, you: 0, remote: None, local: Tree::new(), scanner: Scanner::default(), notes: HashMap::new(), people: vec![], incoming: None,
            gets: HashMap::new(), puts: HashMap::new(), dels: HashMap::new(), stuck: HashMap::new(), lives: HashMap::new(), tried: HashMap::new(), next: 1, shown: None, told: None,
            last: now, pause: Duration::ZERO, hints: Default::default(), hold: None, allowed: false, got: (0, 0), news: News::default(), whole, dirty: true, saved: now - Duration::from_secs(60), away: false, status: None, idle: false, closing: None,
        }
    }
    pub fn run(mut self, mut rx: Receiver<Ev>) {
        self.rescan();
        self.tell();
        while let Some(ev) = rx.blocking_recv() {
            match ev {
                Ev::Enter { ch, .. } => self.enter(ch),
                Ev::Frame(n, f) => {
                    if n == self.serial {
                        let bad = match f {
                            Some(f) => self.got(f).is_err(),
                            None => true,
                        };
                        if bad {
                            self.cut();
                        }
                    }
                }
                Ev::View { note } => {
                    self.shown = note;
                    self.closing = None;
                    self.here();
                }
                Ev::Answer(yes) => self.answer(yes),
                Ev::Tick => self.tick(),
                // le projet n'est plus ouvert
                Ev::Cut => {
                    self.closing.get_or_insert_with(Instant::now);
                }
                Ev::Over(..) => {}
                Ev::Lost(why) => self.memo.fini = Some(why),
                Ev::Stop => break,
            }
            self.publish();
            if self.memo.fini.is_some() || self.closing.is_some_and(|t| t.elapsed() > Duration::from_secs(20) || self.line.is_none() || (self.calm() && t.elapsed() > Duration::from_secs(3))) {
                break;
            }
        }
        self.mark();
        for note in self.lives.keys() {
            self.home.ens().quit(*note);
        }
        if let Some(l) = self.line.take() {
            l.send(&Msg::Bye { why: None });
            l.close();
        }
        self.save();
        self.home.over(&self.memo.dossier, self.memo.fini.as_deref());
    }

    /* ---------- la connexion ---------- */

    fn enter(&mut self, ch: Channel) {
        self.cut();
        let Channel { tx, mut rx, .. } = ch;
        let line = Line::new(tx);
        line.send(&Msg::Hello { version: VERSION });
        self.line = Some(line);
        let (me, serial) = (self.me.clone(), self.serial);
        spawn(async move {
            listen(&mut rx, &me, serial).await;
            let _ = me.send(Ev::Frame(serial, None)).await;
        });
    }
    fn cut(&mut self) {
        self.serial += 1;
        if let Some(l) = self.line.take() {
            l.close();
        }
        (self.remote, self.incoming, self.told) = (None, None, None);
        self.gets.clear();
        self.puts.clear();
        self.dels.clear();
        self.people.clear();
        // les notes à deux attendent que la connexion revienne ; on continue d'y écrire
        for l in self.lives.values_mut() {
            l.to = None;
        }
    }
    fn send(&self, m: Msg) {
        if let Some(l) = &self.line {
            l.send(&m);
        }
    }
    fn here(&mut self) {
        let at = self.shown.and_then(|id| rel_of(&*self.home, &self.memo.dossier, id));
        if self.remote.is_some() && self.told != at {
            self.send(Msg::Here { at: at.clone() });
            self.told = at;
        }
    }

    fn got(&mut self, f: Frame) -> Result<(), ()> {
        let m = match f {
            Frame::Live(id, bytes) => {
                if let Some(to) = self.lives.values().find(|l| l.id == id).and_then(|l| l.to.as_ref()) {
                    let _ = to.blocking_send(bytes);
                }
                return Ok(());
            }
            Frame::Chunk(bytes) => {
                if self.incoming.as_mut().ok_or(())?.add(&bytes)? {
                    self.pulled();
                }
                return Ok(());
            }
            Frame::Msg(m) => *m,
        };
        match m {
            Msg::Me { you } => self.you = you,
            Msg::All { list } => {
                let first = self.remote.is_none();
                self.remote = Some(list.into_iter().filter(|x| good(x)).take(MAX_FILES + 1).map(|Sheet(p, h, n)| (p, (h, n))).collect());
                self.dels.clear();
                if first {
                    self.resume();
                    self.here();
                }
                self.settle();
            }
            Msg::Delta { moved, set, gone } => {
                let Some(remote) = self.remote.as_mut() else { return Err(()) };
                for (a, b) in moved {
                    if let Some(x) = remote.remove(&a).filter(|x| good(&Sheet(b.clone(), x.0.clone(), x.1))) {
                        remote.insert(b.clone(), x);
                        for l in self.lives.values_mut().filter(|l| l.there == a) {
                            l.there = b.clone();
                        }
                        self.hints[1].push((a, b));
                    }
                }
                for p in gone {
                    remote.remove(&p);
                    self.dels.remove(&p);
                }
                for x in set.into_iter().filter(good) {
                    if remote.len() <= MAX_FILES {
                        remote.insert(x.0, (x.1, x.2));
                    }
                }
                self.settle();
            }
            Msg::People { mut list } => {
                list.truncate(super::hote::MAX_GUESTS + 1);
                list.retain(|p| p.id != self.you);
                for p in &mut list {
                    p.name = if p.id == 0 { self.memo.qui.clone() } else { crate::partage::who(&p.name) };
                    p.color %= 8;
                    p.at = p.at.take().filter(|a| disque::wanted(a, false));
                }
                self.people = list;
            }
            Msg::File { p, h, n, .. } => {
                if self.incoming.is_some() || !self.gets.contains_key(&p) {
                    return Err(());
                }
                self.incoming = Some(Incoming::new(p, h, n, None).ok_or(())?);
                if self.incoming.as_ref().is_some_and(Incoming::full) {
                    self.pulled();
                }
            }
            Msg::Missing { p } => {
                self.gets.remove(&p);
                self.stick(&p, 10);
            }
            Msg::Done { p, ok } => {
                self.dels.remove(&p);
                if let Some(h) = self.puts.remove(&p) {
                    if ok {
                        let size = self.local.get(&p).map_or(0, |i| i.size);
                        if let Some(r) = self.remote.as_mut() {
                            r.insert(p.clone(), (h.clone(), size));
                        }
                        self.base(&p, Some((h.clone(), h)));
                        // la note vient d'arriver chez l'hôte : on peut l'écrire à deux sans attendre
                        self.begin();
                    }
                }
                if !ok {
                    self.stick(&p, 5);
                }
            }
            Msg::LiveAt { id, p } => {
                if let Some(l) = self.lives.values_mut().find(|l| l.id == id).filter(|_| disque::wanted(&p, false)) {
                    (l.there, l.seen) = (p, l.seen);
                }
            }
            Msg::LiveEnd { id } => {
                let Some((note, l)) = self.lives.iter_mut().find(|(_, l)| l.id == id) else { return Ok(()) };
                let note = *note;
                l.to = None;
                l.sent = self.home.ens().all_sent(note).then(Instant::now);
                self.tried.insert(note, Instant::now());
                // l'hôte ne connaît plus cette séance : ce qui a été écrit ici passe par le fichier
                self.home.ens().quit(note);
            }
            Msg::Bye { why } => {
                if let Some(why) = why {
                    let why: String = why.chars().filter(|c| !c.is_control()).take(160).collect();
                    self.home.say(json!({ "kind": "say", "root": self.memo.dossier, "text": why, "tone": "info" }));
                }
                return Err(());
            }
            _ => {}
        }
        Ok(())
    }

    /* ---------- les fichiers ---------- */

    fn base(&mut self, p: &str, v: Option<(String, String)>) {
        let same = self.memo.base.get(p) == v.as_ref();
        match v {
            _ if same => return,
            Some(v) => self.memo.base.insert(p.into(), v),
            None => self.memo.base.remove(p),
        };
        self.dirty = true;
    }
    /// Empreintes de ce fichier des deux côtés, maintenant.
    fn both(&self, p: &str) -> (Option<String>, Option<String>) {
        (self.remote.as_ref().and_then(|r| r.get(p)).map(|x| x.0.clone()), self.local.get(p).map(|i| i.hash.clone()))
    }
    fn stick(&mut self, p: &str, secs: u64) {
        let (h, l) = self.both(p);
        self.stuck.insert(p.into(), (h, l, Instant::now() + Duration::from_secs(secs)));
    }

    fn rescan(&mut self) -> bool {
        let t = Instant::now();
        let root = self.memo.dossier.clone();
        let old = std::mem::take(&mut self.local);
        let ok = match self.scanner.read(&root, &old) {
            Ok(new) => {
                let notes = notes_under(&*self.home, &root);
                let moved: Vec<(String, String)> = self.notes.iter().filter_map(|(id, a)| notes.get(id).filter(|b| *b != a).map(|b| (a.clone(), b.clone()))).collect();
                for (a, b) in disque::moves(&old, &new, &moved) {
                    self.hints[0].push((a, b));
                }
                for (note, l) in &mut self.lives {
                    if let Some(at) = notes.get(note).filter(|a| **a != l.here) {
                        // déplacée dans un autre dossier : la séance ne transmet que le titre
                        let folder = |p: &str| p.rsplit_once('/').map_or(String::new(), |x| format!("{}/", x.0));
                        if folder(at) != folder(&l.here) {
                            let name = l.there.rsplit('/').next().unwrap_or(&l.there).to_string();
                            if let Some(line) = &self.line {
                                line.send(&Msg::Move { list: vec![(l.there.clone(), format!("{}{name}", folder(at)))] });
                            }
                        }
                        if let Some(b) = self.memo.base.remove(&l.here) {
                            self.memo.base.insert(at.clone(), b);
                        }
                        l.here = at.clone();
                    }
                }
                (self.local, self.notes, self.away) = (new, notes, false);
                true
            }
            Err(why) => {
                // dossier parti ou illisible : rien n'est supprimé chez l'autre
                (self.local, self.away) = (old, why == disque::Stop::Away);
                false
            }
        };
        self.pause = pace(t.elapsed());
        self.last = Instant::now();
        ok
    }

    fn tick(&mut self) {
        if self.last.elapsed() < self.pause {
            return;
        }
        if !self.rescan() {
            return;
        }
        self.mark();
        self.tend();
        self.here();
        self.settle();
        self.begin();
        if self.dirty && self.saved.elapsed() > Duration::from_secs(3) {
            self.save();
        }
    }

    /// Suite à donner à chaque fichier qui n'est pas pareil des deux côtés.
    fn settle(&mut self) {
        let (Some(remote), Some(line), false) = (self.remote.clone(), self.line.clone(), self.away) else { return };
        let live: HashSet<&String> = self.lives.values().flat_map(|l| [&l.there, &l.here]).collect();
        let now = Instant::now();
        self.stuck.retain(|_, s| s.2 > now);
        self.dels.retain(|_, t| t.elapsed() < Duration::from_secs(30));
        let busy = |p: &str| {
            let p = p.to_string();
            live.contains(&p) || self.gets.contains_key(&p) || self.puts.contains_key(&p) || self.dels.contains_key(&p)
        };
        let mut acts = plan(&remote, &self.local, &self.memo.base, &busy);
        let copy = self.memo.mode == Mode::Copie;
        acts.retain(|(p, a)| (!copy || matches!(a, Act::Pull | Act::Same)) && self.stuck.get(p).is_none_or(|s| (&s.0, &s.1) != (&self.both(p).0, &self.both(p).1)));
        let hints = std::mem::take(&mut self.hints);
        if !copy {
            self.renames(&mut acts, hints, &line);
            if self.held(&acts) {
                acts.retain(|(_, a)| !matches!(a, Act::DropHere | Act::DropThere));
            }
        }
        self.idle = acts.iter().all(|a| a.1 == Act::Same);
        let waiting: u64 = acts.iter().filter(|a| a.1 == Act::Pull).map(|a| remote.get(&a.0).map_or(0, |x| x.1)).sum();
        self.got.1 = self.got.0 + waiting + self.gets.values().map(|g| g.0).sum::<u64>();
        let (mut drop_here, mut drop_there) = (vec![], vec![]);
        for (p, act) in acts {
            let (h, l) = (remote.get(&p), self.local.get(&p).cloned());
            match act {
                Act::Same => self.base(&p, h.map(|h| (h.0.clone(), h.0.clone()))),
                Act::Pull => {
                    let Some((h, n)) = h else { continue };
                    if h == DIR {
                        let made = disque::place(&self.memo.dossier, &p, true).filter(|d| std::fs::create_dir_all(d).is_ok());
                        match made.and_then(|d| disque::now(&d)) {
                            Some(i) if i.hash == DIR => {
                                self.local.insert(p.clone(), i);
                                self.base(&p, Some((DIR.into(), DIR.into())));
                                self.news.set.push(p);
                            }
                            _ => self.stick(&p, 30),
                        }
                    } else if l.as_ref().is_some_and(|l| l.hash == DIR) {
                        self.stick(&p, 30);
                    } else if self.gets.len() < 64 && self.gets.values().map(|g| g.0).sum::<u64>() < 8 << 20 {
                        self.gets.insert(p.clone(), (*n, l.map(|l| l.hash)));
                        line.send(&Msg::Get { p });
                    }
                }
                Act::Push => {
                    let Some(l) = l else { continue };
                    if l.hash == DIR {
                        line.send(&Msg::Mkdir { p: p.clone() });
                        self.puts.insert(p, DIR.into());
                    } else if self.puts.len() < 32 {
                        // relu : le contenu envoyé est bien celui annoncé
                        match disque::place(&self.memo.dossier, &p, false).and_then(|f| std::fs::read(f).ok()).filter(|b| disque::digest(b) == l.hash) {
                            Some(b) => {
                                line.put(&p, &l.hash, h.map(|h| h.0.clone()), b);
                                self.puts.insert(p, l.hash);
                            }
                            None => self.stick(&p, 2),
                        }
                    }
                }
                Act::DropHere => drop_here.push(p),
                Act::DropThere => drop_there.push((p.clone(), h.map_or(String::new(), |h| h.0.clone()))),
                Act::Both => self.keep_mine(&p),
            }
        }
        if !drop_there.is_empty() {
            self.dels.extend(drop_there.iter().map(|d| (d.0.clone(), now)));
            line.send(&Msg::Del { list: drop_there });
        }
        if !drop_here.is_empty() {
            // changé entre-temps : pas celui-là
            drop_here.retain(|p| disque::place(&self.memo.dossier, p, self.local.get(p).is_some_and(|i| i.hash == DIR)).and_then(|f| disque::now(&f)).is_none_or(|i| Some(&i.hash) == self.local.get(p).map(|l| &l.hash)));
            let gone = disque::remove(&*self.home, &self.memo.dossier, &drop_here);
            for p in &drop_here {
                if gone.contains(p) {
                    self.local.remove(p);
                    self.base(p, None);
                } else {
                    self.stick(p, 30);
                }
            }
            self.news.gone.extend(gone);
        }
        if self.idle && self.gets.is_empty() && !self.whole {
            self.whole = true;
            self.got = (0, 0);
        }
        if copy && self.idle && self.gets.is_empty() {
            let n = remote.values().filter(|x| x.0 != DIR).count();
            self.home.say(json!({ "kind": "say", "root": self.memo.dossier, "text": format!("Projet reçu en entier : {n} fichier{}", if n > 1 { "s" } else { "" }), "tone": "ok" }));
            self.memo.fini = Some(String::new());
        }
    }

    /// Un fichier qui disparaît d'un côté et réapparaît sous un autre nom est renommé, pas envoyé à nouveau.
    fn renames(&mut self, acts: &mut Vec<(String, Act)>, hints: [Vec<(String, String)>; 2], line: &Line) {
        let Some(mut remote) = self.remote.take() else { return };
        let mut done: HashSet<String> = HashSet::new();
        let mut out = vec![];
        for (gone, fresh, side) in [(Act::DropThere, Act::Push, 0), (Act::DropHere, Act::Pull, 1)] {
            let news: Vec<String> = acts.iter().filter(|a| a.1 == fresh && !(if side == 0 { remote.contains_key(&a.0) } else { self.local.contains_key(&a.0) })).map(|a| a.0.clone()).collect();
            for (a, _) in acts.iter().filter(|a| a.1 == gone) {
                let Some(was) = self.memo.base.get(a).filter(|b| b.0 != DIR).cloned() else { continue };
                let hash = |p: &String| if side == 0 { self.local.get(p).map(|i| i.hash.clone()) } else { remote.get(p).map(|x| x.0.clone()) };
                let like = if side == 0 { &was.1 } else { &was.0 };
                let free = |b: &&String| !done.contains(*b);
                let b = hints[side].iter().filter(|(x, _)| x == a).map(|(_, b)| b).filter(|b| news.contains(b)).find(free).or_else(|| news.iter().filter(free).find(|b| hash(b).as_ref() == Some(like)));
                let Some(b) = b.cloned() else { continue };
                if side == 0 {
                    out.push((a.clone(), b.clone()));
                    if let Some(x) = remote.remove(a) {
                        remote.insert(b.clone(), x);
                    }
                } else {
                    if !disque::rename(&*self.home, &self.memo.dossier, a, &b) {
                        continue;
                    }
                    if let Some(x) = self.local.remove(a) {
                        self.local.insert(b.clone(), x);
                    }
                    for p in self.notes.values_mut().filter(|p| *p == a) {
                        *p = b.clone();
                    }
                    self.news.moved = true;
                }
                self.memo.base.remove(a);
                self.memo.base.insert(b.clone(), was);
                self.dirty = true;
                done.extend([a.clone(), b]);
            }
        }
        if !out.is_empty() {
            line.send(&Msg::Move { list: out });
        }
        self.remote = Some(remote);
        // le contenu a pu changer en plus du nom : prochaine fois
        acts.retain(|a| !done.contains(&a.0));
    }

    /// Une grande partie du projet a disparu d'un côté : peut-être une erreur, on demande.
    fn held(&mut self, acts: &[(String, Act)]) -> bool {
        let files = self.memo.base.values().filter(|b| b.0 != DIR).count();
        let count = |x: Act| acts.iter().filter(|a| a.1 == x && self.memo.base.get(&a.0).is_some_and(|b| b.0 != DIR)).count();
        let (here, there) = (count(Act::DropHere), count(Act::DropThere));
        let many = |n: usize| (n > 20 && n * 2 > files) || (n >= 5 && n == files);
        if here + there == 0 {
            self.allowed = false;
        }
        self.hold = match (many(here), many(there)) {
            _ if self.allowed => None,
            (true, _) => Some((Hold::Here, here)),
            (_, true) => Some((Hold::There, there)),
            _ => None,
        };
        self.hold.is_some()
    }
    fn answer(&mut self, yes: bool) {
        let Some((side, _)) = self.hold.take() else { return };
        if yes {
            self.allowed = true;
        } else if let Some(remote) = self.remote.clone() {
            let act = if side == Hold::Here { Act::DropHere } else { Act::DropThere };
            for (p, _) in plan(&remote, &self.local, &self.memo.base, &|_| false).into_iter().filter(|a| a.1 == act) {
                self.base(&p, None);
            }
        }
        self.settle();
    }

    /// Changé des deux côtés : ma version est gardée à côté, celle de l'hôte prend la place.
    fn keep_mine(&mut self, p: &str) {
        let root = self.memo.dossier.clone();
        let Some(l) = self.local.get(p).filter(|l| l.hash != DIR).cloned() else { return self.stick(p, 30) };
        let other = disque::other_name(&root, p, &self.name);
        let kept = disque::place(&root, p, false).and_then(|f| std::fs::read(f).ok()).filter(|b| disque::digest(b) == l.hash).and_then(|b| disque::write(&*self.home, &root, &other, &b, None).ok());
        let Some(item) = kept else { return self.stick(p, 5) };
        self.local.insert(other.clone(), item);
        self.base(p, Some((String::new(), l.hash)));
        let name = |p: &str| p.rsplit('/').next().unwrap_or(p).to_string();
        self.home.say(json!({ "kind": "say", "root": root, "text": format!("« {} » a changé des deux côtés : ta version est gardée dans « {} ».", name(p), name(&other)), "tone": "info" }));
        self.news.set.push(other);
    }

    /// Un fichier demandé est arrivé en entier.
    fn pulled(&mut self) {
        let Some(f) = self.incoming.take() else { return };
        let (p, h) = (f.p.clone(), f.h.clone());
        let Some((size, was)) = self.gets.remove(&p) else { return };
        self.got.0 += size;
        let here = disque::place(&self.memo.dossier, &p, false).and_then(|x| disque::now(&x)).map(|i| i.hash);
        // modifié ici depuis la demande : tout sera revu à la prochaine lecture
        if here == was {
            let done = f.take().and_then(|b| disque::write(&*self.home, &self.memo.dossier, &p, &b, self.shown).ok());
            match done {
                Some(i) => {
                    self.local.insert(p.clone(), i);
                    self.base(&p, Some((h.clone(), h)));
                    self.news.set.push(p);
                }
                None => self.stick(&p, 10),
            }
        }
        if self.gets.len() < 16 {
            self.settle();
        }
    }

    /* ---------- les notes écrites à deux ---------- */

    /// Note à deux dont tout est arrivé des deux côtés : son fichier d'ici est celui de l'hôte.
    fn mark(&mut self) {
        let ens = self.home.ens();
        let calm: Vec<String> = self.lives.iter().filter(|(n, l)| l.here == l.there && ens.at_peace(**n)).map(|(_, l)| l.here.clone()).collect();
        for p in calm {
            if let Some(h) = self.local.get(&p).map(|i| i.hash.clone()) {
                self.base(&p, Some((h.clone(), h)));
            }
        }
    }
    fn tend(&mut self) {
        let ens = self.home.ens();
        let mut over = vec![];
        for (note, l) in &mut self.lives {
            if Some(*note) == self.shown && self.closing.is_none() {
                l.seen = Instant::now();
            }
            let left = l.seen.elapsed() > Duration::from_secs(if self.closing.is_some() { 1 } else { 20 });
            // personne ne l'affiche plus ici et tout est passé : la suite se fera par le fichier
            if left && l.to.is_some() && ens.at_peace(*note) {
                ens.quit(*note);
            }
            // l'éditeur a le temps d'enregistrer ce qu'il montrait
            if ens.session(*note).is_none() && (l.to.is_none() || left) && l.sent.is_none_or(|t| t.elapsed() > Duration::from_secs(3)) {
                over.push(*note);
            }
        }
        for note in over {
            let Some(l) = self.lives.remove(&note) else { continue };
            self.send(Msg::LiveEnd { id: l.id });
            // l'hôte a tout : ce fichier n'a rien de neuf à lui rendre, même s'il vient de l'y supprimer
            if let Some(h) = self.local.get(&l.here).filter(|_| l.sent.is_some()).map(|i| i.hash.clone()) {
                self.base(&l.here, Some((h.clone(), h)));
            }
            // pas le même nom des deux côtés (titre retouché à la fin) : celui de l'hôte
            if l.here != l.there && disque::rename(&*self.home, &self.memo.dossier, &l.here, &l.there) {
                if let Some(x) = self.local.remove(&l.here) {
                    self.local.insert(l.there.clone(), x);
                }
                if let Some(b) = self.memo.base.remove(&l.here) {
                    self.memo.base.insert(l.there.clone(), b);
                }
                self.notes.insert(note, l.there);
                self.news.moved = true;
                self.dirty = true;
            }
        }
    }
    /// La note affichée, si elle est pareille des deux côtés, s'écrit maintenant à deux.
    fn begin(&mut self) {
        let Some(note) = self.shown.filter(|n| !self.lives.contains_key(n) && self.closing.is_none()) else { return };
        let Some(remote) = self.remote.as_ref().filter(|_| self.memo.mode == Mode::Ensemble) else { return };
        if self.tried.get(&note).is_some_and(|t| t.elapsed() < Duration::from_secs(10)) {
            return;
        }
        let root = &self.memo.dossier;
        let Some(p) = rel_of(&*self.home, root, note).filter(|p| remote.contains_key(p) && !self.gets.contains_key(p) && !self.puts.contains_key(p)) else { return };
        let here = disque::place(root, &p, false).and_then(|f| disque::now(&f)).map(|i| i.hash);
        if here.is_none() || here.as_ref() != self.memo.base.get(&p).map(|b| &b.1) {
            return;
        }
        let Some(start) = self.start(note) else { return };
        self.join(note, p, Some(start), None);
    }
    /// Contenu de la note, si Notes a bien lu son fichier tel qu'il est maintenant.
    fn start(&self, note: u64) -> Option<(String, Vec<crate::txt::Block>)> {
        let mut out = None;
        self.home.store(&mut |s| {
            out = s.data.notes.iter().find(|n| n.id == note && refusal(n).is_none()).filter(|n| n.synced.is_some() && n.synced == n.path.as_deref().and_then(|p| crate::store::mtime_ms(p.as_ref()))).map(|n| (n.title.clone(), n.blocks.clone()));
        });
        out
    }
    fn join(&mut self, note: u64, p: String, start: Option<(String, Vec<crate::txt::Block>)>, session: Option<String>) {
        let Some(line) = self.line.clone() else { return };
        let id = self.next;
        self.next += 1;
        line.send(&Msg::Live { id, p: p.clone(), session });
        let (to, rx) = channel(256);
        let (tx, mut out) = channel::<Vec<u8>>(256);
        let here = self.lives.get(&note).map_or(p.clone(), |l| l.here.clone());
        self.lives.insert(note, Live { id, there: p, here, to: Some(to), seen: Instant::now(), sent: None });
        self.home.ens().join(Channel { peer: self.memo.qui.clone(), tx, rx }, Some((note, start)));
        spawn(async move {
            while let Some(b) = out.recv().await {
                line.live(id, &b);
            }
        });
    }
    /// La connexion est revenue : les notes écrites pendant la coupure reprennent là où elles en étaient.
    fn resume(&mut self) {
        let ens = self.home.ens();
        for (note, p) in self.lives.iter().map(|(n, l)| (*n, l.there.clone())).collect::<Vec<_>>() {
            if let Some(session) = ens.session(note) {
                self.join(note, p, None, Some(session));
            }
        }
    }

    /* ---------- dire où on en est ---------- */

    fn calm(&self) -> bool {
        self.idle && self.gets.is_empty() && self.puts.is_empty() && self.dels.is_empty() && self.lives.is_empty()
    }
    fn publish(&mut self) {
        let n = std::mem::take(&mut self.news);
        if !(n.set.is_empty() && n.gone.is_empty() && !n.moved) {
            let abs = |l: Vec<String>| l.iter().map(|p| crate::project::join_rel(&self.memo.dossier, p)).collect::<Vec<_>>();
            self.home.say(json!({ "kind": "files", "root": self.memo.dossier, "set": abs(n.set), "gone": abs(n.gone), "moved": n.moved, "who": self.memo.qui }));
        }
        self.tell();
    }
    fn tell(&mut self) {
        let state = match () {
            _ if self.away => "away",
            _ if self.remote.is_none() => "wait",
            _ if !self.whole || self.got.0 < self.got.1 => "sync",
            _ => "ready",
        };
        if state == "ready" {
            self.got = (0, 0);
        }
        // par pas de 1 % : pas un évènement par fichier
        let pct = if self.got.1 > 0 { (self.got.0 * 100 / self.got.1) as u32 } else { 0 };
        let s = Status {
            root: self.memo.dossier.to_string_lossy().into_owned(),
            role: "guest",
            who: self.memo.qui.clone(),
            copy: self.memo.mode == Mode::Copie,
            state,
            people: self.people.clone(),
            percent: pct,
            hold: self.hold.map(|(h, n)| (if h == Hold::Here { "here" } else { "there" }, n)),
        };
        if self.status.as_ref() != Some(&s) {
            self.status = Some(s.clone());
            self.home.status(s);
        }
    }
    fn save(&mut self) {
        (self.dirty, self.saved) = (false, Instant::now());
        if self.memo.fini.is_some() {
            let _ = std::fs::remove_file(&self.file);
            return;
        }
        if let Ok(json) = serde_json::to_vec(&self.memo) {
            if crate::store::write_private(&self.file, &json).is_err() {
                self.dirty = true;
            }
        }
    }
}

/// Ce qui a changé ici à cause de l'autre, pour l'interface.
#[derive(Default)]
struct News {
    set: Vec<String>,
    gone: Vec<String>,
    moved: bool,
}

fn good(x: &Sheet) -> bool {
    x.1.len() <= 64 && x.2 <= MAX_FILE && disque::wanted(&x.0, x.1 == DIR)
}
