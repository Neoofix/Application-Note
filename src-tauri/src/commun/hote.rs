//! Celui qui partage son dossier. Il a la liste qui fait foi : il annonce ce qui change chez lui, et
//! n'accepte un changement d'un invité que si le fichier est encore celui que l'invité connaît.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::json;
use tauri::async_runtime::{channel, spawn, Receiver, Sender};

use super::disque::{self, Item, Scanner, Stop, Tree, DIR, MAX_FILES, MAX_PROJECT};
use super::fil::{Frame, Incoming, Line, Msg, Person, Sheet, VERSION};
use super::{listen, notes_under, pace, rel_of, Ev, Home, Status};
use crate::partage::{Channel, Mode};

pub const MAX_GUESTS: usize = 12;
const COLORS: u32 = 8;

struct Guest {
    line: Line,
    name: String,
    color: u8,
    at: Option<String>,
    /// Il reçoit une copie : il ne change rien ici.
    copy: bool,
    hello: bool,
    incoming: Option<Incoming>,
    lives: HashMap<u32, Live>,
}
struct Live {
    note: u64,
    at: String,
    to: Sender<Vec<u8>>,
}

pub struct Host {
    home: Arc<dyn Home>,
    root: PathBuf,
    me: Sender<Ev>,
    scanner: Scanner,
    tree: Tree,
    notes: HashMap<u64, String>,
    guests: BTreeMap<u32, Guest>,
    next: u32,
    shown: Option<u64>,
    at: Option<String>,
    last: Instant,
    pause: Duration,
    alone: Instant,
    stop: Option<Stop>,
}

impl Host {
    pub fn new(home: Arc<dyn Home>, root: PathBuf, me: Sender<Ev>) -> Host {
        Host { home, root, me, scanner: Scanner::default(), tree: Tree::new(), notes: HashMap::new(), guests: BTreeMap::new(), next: 1, shown: None, at: None, last: Instant::now(), pause: Duration::ZERO, alone: Instant::now(), stop: None }
    }
    /// Jusqu'à ce que le partage s'arrête, ou que plus personne ne soit là.
    pub fn run(mut self, mut rx: Receiver<Ev>) {
        while let Some(ev) = rx.blocking_recv() {
            match ev {
                Ev::Enter { who, mode, ch } => self.enter(&who, mode, ch),
                Ev::Frame(id, Some(f)) => {
                    if self.got(id, f).is_err() {
                        self.leave(id);
                    }
                }
                Ev::Frame(id, None) => self.leave(id),
                Ev::Over(id, live) => {
                    if let Some(g) = self.guests.get_mut(&id) {
                        if g.lives.remove(&live).is_some() {
                            g.line.send(&Msg::LiveEnd { id: live });
                        }
                    }
                }
                Ev::View { note } => self.view(note),
                Ev::Tick => {
                    if self.guests.is_empty() && self.alone.elapsed() > Duration::from_secs(20) {
                        break;
                    }
                    self.tick();
                }
                Ev::Stop => break,
                Ev::Answer(_) | Ev::Cut | Ev::Lost(_) => {}
            }
        }
        for g in self.guests.values_mut() {
            g.line.send(&Msg::Bye { why: None });
            g.line.close();
        }
        self.guests.clear();
        self.home.over(&self.root, None);
    }

    fn enter(&mut self, who: &str, mode: Mode, ch: Channel) {
        let Channel { tx, mut rx, .. } = ch;
        let line = Line::new(tx);
        let full = self.guests.len() >= MAX_GUESTS;
        if self.guests.is_empty() {
            // personne ne suivait : relecture complète
            self.stop = None;
            self.rescan(true);
        }
        let why = if full { Some("Il y a déjà trop de monde dans ce projet.") } else { self.stop.map(Stop::text) };
        if let Some(why) = why {
            line.send(&Msg::Bye { why: Some(why.into()) });
            line.close();
            self.alone = Instant::now();
            return;
        }
        let id = self.next;
        self.next += 1;
        let used: Vec<u8> = self.guests.values().map(|g| g.color).collect();
        let color = (1..COLORS as u8).find(|c| !used.contains(c)).unwrap_or((id % COLORS) as u8);
        self.guests.insert(id, Guest { line, name: who.into(), color, at: None, copy: mode == Mode::Copie, hello: false, incoming: None, lives: HashMap::new() });
        let me = self.me.clone();
        spawn(async move {
            listen(&mut rx, &me, id).await;
            let _ = me.send(Ev::Frame(id, None)).await;
        });
    }
    fn leave(&mut self, id: u32) {
        let Some(mut g) = self.guests.remove(&id) else { return };
        g.line.close();
        // les notes qu'il écrivait : coupées, il pourra les reprendre (lâcher `to` suffit)
        g.lives.clear();
        if self.guests.is_empty() {
            self.alone = Instant::now();
        }
        self.people();
    }
    fn sheets(tree: &Tree) -> Vec<Sheet> {
        tree.iter().map(|(p, i)| Sheet(p.clone(), i.hash.clone(), i.size)).collect()
    }
    fn all(&self, m: &Msg) {
        for g in self.guests.values().filter(|g| g.hello) {
            g.line.send(m);
        }
    }
    /// Qui est là, et devant quel fichier (ceux qui reçoivent une copie ne comptent pas).
    fn people(&self) {
        let mut list = vec![Person { id: 0, name: String::new(), color: 0, at: self.at.clone() }];
        list.extend(self.guests.iter().filter(|(_, g)| !g.copy && g.hello).map(|(id, g)| Person { id: *id, name: g.name.clone(), color: g.color, at: g.at.clone() }));
        self.all(&Msg::People { list });
        self.tell();
    }
    fn tell(&self) {
        let people = self.guests.iter().filter(|(_, g)| !g.copy && g.hello).map(|(id, g)| Person { id: *id, name: g.name.clone(), color: g.color, at: g.at.clone() }).collect::<Vec<_>>();
        let state = if people.is_empty() { "off" } else { "ready" };
        self.home.status(Status { root: self.root.to_string_lossy().into_owned(), role: "host", state, people, ..Default::default() });
    }
    fn view(&mut self, note: Option<u64>) {
        self.shown = note;
        let at = note.and_then(|id| rel_of(&*self.home, &self.root, id));
        if at != self.at {
            self.at = at;
            self.people();
        }
    }

    /* ---------- ce qui change ici ---------- */

    fn rescan(&mut self, whole: bool) {
        let t = Instant::now();
        let old = if whole { Tree::new() } else { std::mem::take(&mut self.tree) };
        match self.scanner.read(&self.root, &old) {
            Ok(new) => {
                let notes = notes_under(&*self.home, &self.root);
                if !whole {
                    let moved: Vec<(String, String)> = self.notes.iter().filter_map(|(id, a)| notes.get(id).filter(|b| *b != a).map(|b| (a.clone(), b.clone()))).collect();
                    let moved = disque::moves(&old, &new, &moved);
                    self.announce(&old, &new, moved);
                }
                (self.tree, self.notes, self.stop) = (new, notes, None);
            }
            // dossier parti, ou projet devenu trop gros : rien n'est annoncé, surtout pas des suppressions
            Err(why) => (self.tree, self.stop) = (old, Some(why)),
        }
        self.pause = pace(t.elapsed());
        self.last = Instant::now();
    }
    fn announce(&self, old: &Tree, new: &Tree, moved: Vec<(String, String)>) {
        let from = |p: &String| moved.iter().find(|(_, b)| b == p).map_or(p.clone(), |(a, _)| a.clone());
        let set: Vec<Sheet> = new.iter().filter(|(p, i)| old.get(&from(p)).is_none_or(|o| o.hash != i.hash)).map(|(p, i)| Sheet(p.clone(), i.hash.clone(), i.size)).collect();
        let gone: Vec<String> = old.keys().filter(|p| !new.contains_key(*p) && !moved.iter().any(|(a, _)| a == *p)).cloned().collect();
        if !(set.is_empty() && gone.is_empty() && moved.is_empty()) {
            self.all(&Msg::Delta { moved, set, gone });
        }
    }
    fn tick(&mut self) {
        if self.guests.is_empty() || self.last.elapsed() < self.pause {
            return;
        }
        self.rescan(false);
        let notes = &self.notes;
        for g in self.guests.values_mut() {
            for (id, l) in &mut g.lives {
                if let Some(at) = notes.get(&l.note).filter(|a| **a != l.at) {
                    l.at = at.clone();
                    g.line.send(&Msg::LiveAt { id: *id, p: at.clone() });
                }
            }
        }
        let at = self.shown.and_then(|id| self.notes.get(&id).cloned());
        if at != self.at {
            self.at = at;
            self.people();
        }
    }

    /* ---------- ce que demandent les invités ---------- */

    /// Changement déjà fait sur le disque, à la demande de `who`.
    fn changed(&mut self, set: Vec<(String, Item)>, gone: Vec<String>, moved: Vec<(String, String)>, who: u32) {
        for (a, b) in &moved {
            if let Some(i) = self.tree.remove(a) {
                self.tree.insert(b.clone(), i);
            }
            for p in self.notes.values_mut().filter(|p| *p == a) {
                *p = b.clone();
            }
        }
        for p in &gone {
            self.tree.remove(p);
        }
        for (p, i) in &set {
            self.tree.insert(p.clone(), i.clone());
        }
        let abs = |l: &[String]| l.iter().map(|p| crate::project::join_rel(&self.root, p)).collect::<Vec<_>>();
        let paths: Vec<String> = set.iter().map(|x| x.0.clone()).collect();
        let name = self.guests.get(&who).map_or(String::new(), |g| g.name.clone());
        self.home.say(json!({ "kind": "files", "root": self.root, "set": abs(&paths), "gone": abs(&gone), "moved": !moved.is_empty(), "who": name }));
        self.all(&Msg::Delta { moved, set: set.into_iter().map(|(p, i)| Sheet(p, i.hash, i.size)).collect(), gone });
    }

    fn got(&mut self, id: u32, f: Frame) -> Result<(), ()> {
        let Some(g) = self.guests.get_mut(&id) else { return Ok(()) };
        let m = match f {
            Frame::Live(n, bytes) => {
                if let Some(l) = g.lives.get(&n) {
                    let _ = l.to.blocking_send(bytes);
                }
                return Ok(());
            }
            Frame::Chunk(bytes) => {
                if g.incoming.as_mut().ok_or(())?.add(&bytes)? {
                    self.received(id);
                }
                return Ok(());
            }
            Frame::Msg(m) => *m,
        };
        if !g.hello {
            let Msg::Hello { version } = m else { return Err(()) };
            if version != VERSION {
                g.line.send(&Msg::Bye { why: Some("Vous n'avez pas la même version de Notes : mettez-la à jour des deux côtés.".into()) });
                return Err(());
            }
            g.hello = true;
            g.line.send(&Msg::Me { you: id });
            g.line.send(&Msg::All { list: Self::sheets(&self.tree) });
            self.people();
            return Ok(());
        }
        match m {
            Msg::Get { p } => match self.tree.get(&p).filter(|i| i.hash != DIR).and_then(|_| disque::place(&self.root, &p, false)) {
                Some(file) => g.line.give(&p, file),
                None => g.line.send(&Msg::Missing { p }),
            },
            Msg::Here { at } => {
                g.at = at.filter(|p| self.tree.contains_key(p));
                self.people();
            }
            Msg::Bye { .. } => return Err(()),
            Msg::LiveEnd { id: n } => {
                g.lives.remove(&n);
            }
            Msg::Live { id: n, p, session } => self.live(id, n, p, session),
            // une copie ne change rien ici
            _ if g.copy => return Err(()),
            Msg::File { p, h, n, was } => {
                if g.incoming.is_some() {
                    return Err(());
                }
                g.incoming = Some(Incoming::new(p, h, n, was).ok_or(())?);
                if g.incoming.as_ref().is_some_and(Incoming::full) {
                    self.received(id);
                }
            }
            Msg::Mkdir { p } => {
                let made = Self::may(&p, true) && disque::place(&self.root, &p, true).is_some_and(|d| std::fs::create_dir_all(d).is_ok());
                g.line.send(&Msg::Done { p: p.clone(), ok: made });
                if made && !self.tree.contains_key(&p) {
                    if let Some(i) = disque::now(&self.root.join(&p)) {
                        self.changed(vec![(p, i)], vec![], vec![], id);
                    }
                }
            }
            Msg::Del { list } => {
                let live: Vec<&String> = self.guests.iter().filter(|(x, _)| **x != id).flat_map(|(_, g)| g.lives.values().map(|l| &l.at)).collect();
                let ok: Vec<String> = list
                    .iter()
                    .filter(|(p, was)| Self::may(p, was == DIR) && self.tree.contains_key(p) && !live.contains(&p))
                    .filter(|(p, was)| disque::place(&self.root, p, was == DIR).and_then(|f| disque::now(&f)).is_none_or(|i| i.hash == *was))
                    .map(|(p, _)| p.clone())
                    .collect();
                let gone = disque::remove(&*self.home, &self.root, &ok);
                for (p, _) in list {
                    if !gone.contains(&p) {
                        self.guests[&id].line.send(&Msg::Done { p, ok: false });
                    }
                }
                if !gone.is_empty() {
                    self.changed(vec![], gone, vec![], id);
                }
            }
            Msg::Move { list } => {
                let n = list.len();
                let done: Vec<(String, String)> = list
                    .into_iter()
                    .filter(|(a, b)| Self::may(a, false) && Self::may(b, false) && self.tree.contains_key(a) && disque::rename(&*self.home, &self.root, a, b))
                    .collect();
                let bad = done.len() < n;
                if !done.is_empty() {
                    self.changed(vec![], vec![], done, id);
                }
                if bad {
                    // son idée de ce qu'il y a ici n'était plus bonne : la liste entière
                    self.guests[&id].line.send(&Msg::All { list: Self::sheets(&self.tree) });
                }
            }
            _ => {}
        }
        Ok(())
    }
    /// Un invité peut-il toucher à ce fichier ? Pas aux commandes du projet (F6), lancées sur cet ordinateur.
    fn may(p: &str, dir: bool) -> bool {
        p != crate::project::PROJECT_FILE && disque::wanted(p, dir)
    }

    fn received(&mut self, id: u32) {
        let Some(f) = self.guests.get_mut(&id).and_then(|g| g.incoming.take()) else { return };
        let (p, h, was) = (f.p.clone(), f.h.clone(), f.was.clone());
        let mut done = None;
        if let (true, Some(bytes), Some(path)) = (Self::may(&p, false), f.take(), disque::place(&self.root, &p, false)) {
            let here = disque::now(&path).map(|i| i.hash);
            let total: u64 = self.tree.values().map(|i| i.size).sum();
            let room = total + bytes.len() as u64 <= MAX_PROJECT && self.tree.len() < MAX_FILES;
            if here.as_deref() == Some(&h) {
                done = disque::now(&path);
            } else if here == was && room && (here.is_none() || self.tree.contains_key(&p)) {
                done = disque::write(&*self.home, &self.root, &p, &bytes, self.shown).ok();
            }
        }
        self.guests[&id].line.send(&Msg::Done { p: p.clone(), ok: done.is_some() });
        match done {
            Some(i) => self.changed(vec![(p, i)], vec![], vec![], id),
            // ce que l'invité croyait n'est plus vrai : il le saura à la prochaine lecture
            None => self.pause = Duration::ZERO,
        }
    }

    /// Un invité regarde une note : il l'écrit avec nous, en direct.
    fn live(&mut self, id: u32, n: u32, p: String, session: Option<String>) {
        let ens = self.home.ens();
        let path = Some(&p).filter(|p| self.tree.contains_key(*p)).and_then(|p| disque::place(&self.root, p, false)).filter(|f| f.is_file());
        let mut note = None;
        if let Some(path) = path {
            self.home.store(&mut |s| {
                note = s.open_file(&path).ok().map(|n| n.id);
                let _ = s.save();
            });
        }
        let note = note.filter(|n| ens.check(*n).is_ok() && session.as_ref().is_none_or(|s| ens.session(*n).as_ref() == Some(s)));
        let Some(g) = self.guests.get_mut(&id) else { return };
        let Some(note) = note.filter(|_| !g.copy && g.lives.len() < 200) else { return g.line.send(&Msg::LiveEnd { id: n }) };
        self.notes.insert(note, p.clone());
        let (to, rx) = channel(256);
        let (tx, mut out) = channel::<Vec<u8>>(256);
        g.lives.insert(n, Live { note, at: p, to });
        ens.host(note, Channel { peer: g.name.clone(), tx, rx }, true);
        let me = self.me.clone();
        let line = g.line.clone();
        spawn(async move {
            while let Some(b) = out.recv().await {
                line.live(n, &b);
            }
            let _ = me.send(Ev::Over(id, n)).await;
        });
    }
}
