//! Écrire à deux dans la même note, en direct. Le transport est dans `partage.rs` (`Channel`).
//!
//! Une séance (`Room`) = une note, chez l'hôte ou chez l'invité. Le moteur (`moteur.rs`) garde le texte
//! commun ; l'éditeur, s'il montre la note, envoie ses lignes changées (`ensemble_sync`) et reçoit celles
//! à refaire : c'est alors lui qui enregistre, comme d'habitude. Sinon Notes enregistre ici, et reporte
//! dans la séance ce qui change la note ailleurs (tableau Kanban, tags…).

mod doc;
#[cfg(test)]
mod essais;
#[cfg(test)]
mod essais_reels;
mod images;
mod moteur;
mod tuyau;

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::office::Format;
use crate::partage::Channel;
use crate::store::{now_ms, Note, Store};
use crate::txt::{sanitize_blocks, Block};
use doc::Doc;
use images::Images;
use moteur::{check_size, clean_name, Guest, Host, Msg, Person, Pull, Push, VERSION};
use tuyau::{Conn, Got, Inbox};

/// Sans personne au bout, la séance attend ce temps-là que quelqu'un revienne.
const PATIENCE: Duration = Duration::from_secs(600);
const GONE: &str = "Cette note n'est plus disponible.";
/// Éditeurs d'extension (dessins) : leur fichier ne se mélange pas ligne par ligne.
const DRAWINGS: [&str; 3] = ["drawio", "dio", "excalidraw"];

/// L'application vue d'ici (remplacée dans les essais).
pub trait Place: Send + Sync + 'static {
    fn store(&self, f: &mut dyn FnMut(&mut Store));
    fn say(&self, payload: Value);
}

struct App(AppHandle);
impl Place for App {
    fn store(&self, f: &mut dyn FnMut(&mut Store)) {
        f(&mut crate::lock(&self.0.state::<crate::Db>()));
    }
    fn say(&self, payload: Value) {
        let _ = self.0.emit_to("main", "ensemble", payload);
    }
}

/// Peut-on écrire à deux dans cette note ? Sinon, pourquoi.
pub fn refusal(n: &Note) -> Option<&'static str> {
    let ext = n.path.as_deref().map(Path::new).and_then(|p| p.extension()).map(|e| e.to_string_lossy().to_lowercase()).or(n.ext.clone()).unwrap_or_default();
    if n.sealed.is_some() {
        Some("Une note verrouillée ne se partage pas.")
    } else if Format::from_ext(&ext).is_some() {
        Some("On ne peut pas écrire à deux dans un document Word, Excel, PowerPoint ou RTF. Copie son texte dans une note.")
    } else if n.readonly {
        Some("Cette note est en lecture seule.")
    } else if DRAWINGS.contains(&ext.as_str()) {
        Some("On ne peut pas dessiner à deux dans ce fichier.")
    } else {
        None
    }
}

/// Type de la note donné à l'invité (`None` : note normale).
fn kind_of(n: &Note) -> Option<String> {
    let ext = n.path.as_deref().map(Path::new).and_then(|p| p.extension()).map(|e| e.to_string_lossy().to_lowercase()).or(n.ext.clone())?;
    (ext != "txt").then_some(ext)
}

#[allow(clippy::large_enum_variant)]
enum Side {
    Host(Host),
    Guest(Guest),
}

struct St {
    side: Side,
    conns: Vec<Conn>,
    imgs: Images,
    /// Titre et contenu de la note tels que Notes les a enregistrés (éditeur ailleurs).
    saved: (String, Vec<Block>),
    /// À enregistrer ici.
    unsaved: bool,
    /// Plus personne au bout depuis ce moment.
    alone: Option<Instant>,
    /// L'éditeur sait déjà qu'il a quelque chose à prendre.
    woke: bool,
    ended: Option<Instant>,
}

struct Room {
    note: u64,
    /// Note d'un projet partagé (`commun.rs`) : rien n'est annoncé, c'est le projet qui dit qui est là.
    team: bool,
    st: Mutex<St>,
}
impl Room {
    fn lock(&self) -> MutexGuard<'_, St> {
        self.st.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[derive(Clone, Serialize)]
pub struct Info {
    note: u64,
    /// « host » (ma note) ou « guest » (celle de quelqu'un).
    role: &'static str,
    people: Vec<Person>,
    /// Connexion coupée : on continue chacun de son côté.
    cut: bool,
    ended: bool,
    team: bool,
}

#[derive(Serialize)]
pub struct Reply {
    #[serde(flatten)]
    pull: Pull,
    #[serde(flatten)]
    info: Info,
}

impl St {
    fn doc(&self) -> &Doc {
        match &self.side {
            Side::Host(h) => &h.doc,
            Side::Guest(g) => &g.doc,
        }
    }
    fn desk(&self) -> &moteur::Desk {
        match &self.side {
            Side::Host(h) => &h.desk,
            Side::Guest(g) => &g.desk,
        }
    }
    fn info(&self, room: &Room) -> Info {
        let (role, people, cut) = match &self.side {
            Side::Host(h) => ("host", h.others(), h.others().is_empty() && h.cut() > 0),
            Side::Guest(g) => ("guest", g.others(), g.cut),
        };
        Info { note: room.note, role, people, cut, ended: self.ended.is_some(), team: room.team }
    }
    fn send(&self, who: u32, m: &Msg) {
        if let Some(c) = self.conns.iter().find(|c| c.who == who) {
            c.send(m);
        }
    }
    fn send_all(&self, out: Vec<(u32, Msg)>) {
        for (who, m) in out {
            self.send(who, &m);
        }
    }
    fn send_up(&self, out: Vec<Msg>) {
        for m in out {
            self.send(0, &m);
        }
    }
    fn close(&mut self, who: u32) {
        self.conns.retain_mut(|c| c.who != who || { c.close(); false });
    }
    /// La note telle que les blocs `b` la décrivent, avec les noms d'images de la séance.
    fn read(&mut self, place: &dyn Place, note: u64, title: &str, mut b: Vec<Block>) -> Doc {
        self.imgs.to_shared(place, note, &mut b);
        Doc::from_note(title, &b)
    }
    /// Changements faits hors de l'éditeur (Kanban, tags, fichier modifié ailleurs…).
    fn absorb(&mut self, place: &dyn Place, note: u64) {
        let Some(now) = stored(place, note) else { return };
        if now == self.saved {
            return;
        }
        let was = std::mem::replace(&mut self.saved, now);
        let from = self.read(place, note, &was.0, was.1);
        let to = self.read(place, note, &self.saved.0.clone(), self.saved.1.clone());
        match &mut self.side {
            Side::Host(h) => {
                let out = h.outside(&from, &to);
                self.send_all(out);
            }
            Side::Guest(g) => {
                let out = g.outside(&from, &to);
                self.send_up(out);
            }
        }
        self.unsaved = true;
    }
    /// Enregistre la note ici (l'éditeur montre autre chose).
    fn save(&mut self, place: &dyn Place, note: u64) {
        self.absorb(place, note);
        if !std::mem::take(&mut self.unsaved) {
            return;
        }
        let (title, mut blocks) = (self.doc().title(), self.doc().blocks());
        self.imgs.to_local(place, note, &mut blocks);
        sanitize_blocks(&mut blocks);
        if (&title, &blocks) == (&self.saved.0, &self.saved.1) {
            return;
        }
        let mut fresh = None;
        place.store(&mut |s| {
            if s.data.notes.iter().any(|n| n.id == note && n.sealed.is_none()) {
                let _ = s.update(note, title.clone(), blocks.clone());
                let _ = s.save();
                fresh = s.data.notes.iter().find(|n| n.id == note).cloned();
            }
        });
        if let Some(n) = fresh {
            self.saved = (n.title.clone(), n.blocks.clone());
            place.say(json!({ "kind": "saved", "note": n }));
        }
    }
}

fn stored(place: &dyn Place, note: u64) -> Option<(String, Vec<Block>)> {
    let mut out = None;
    place.store(&mut |s| out = s.data.notes.iter().find(|n| n.id == note && n.sealed.is_none()).map(|n| (n.title.clone(), n.blocks.clone())));
    out
}

pub struct Hub {
    place: Box<dyn Place>,
    rooms: Mutex<Vec<Arc<Room>>>,
}

impl Hub {
    pub fn new(place: impl Place) -> Arc<Hub> {
        let hub = Arc::new(Hub { place: Box::new(place), rooms: Mutex::default() });
        let weak = Arc::downgrade(&hub);
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_secs(1));
            let Some(hub) = weak.upgrade() else { return };
            hub.tick();
        });
        hub
    }
    fn rooms(&self) -> MutexGuard<'_, Vec<Arc<Room>>> {
        self.rooms.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn room(&self, note: u64) -> Option<Arc<Room>> {
        self.rooms().iter().find(|r| r.note == note).cloned()
    }
    fn note(&self, id: u64) -> Option<Note> {
        let mut out = None;
        self.place.store(&mut |s| out = s.data.notes.iter().find(|n| n.id == id).cloned());
        out
    }
    fn tell(&self, room: &Room, st: &St) {
        self.place.say(json!({ "kind": "state", "info": st.info(room) }));
    }
    /// L'éditeur a quelque chose à prendre.
    fn wake(&self, room: &Room, st: &mut St) {
        if st.desk().attached() {
            if !std::mem::replace(&mut st.woke, true) {
                self.place.say(json!({ "kind": "wake", "note": room.note }));
            }
        } else {
            st.unsaved = true;
        }
    }

    pub fn check(&self, id: u64) -> Result<(), String> {
        let note = self.note(id).ok_or("Cette note n'existe plus.")?;
        if let Some(why) = refusal(&note) {
            return Err(why.into());
        }
        if self.room(id).is_some_and(|r| matches!(r.lock().side, Side::Guest(_))) {
            return Err("Cette note est partagée par quelqu'un d'autre : c'est à cette personne d'inviter.".into());
        }
        let d = Doc::from_note(&note.title, &note.blocks);
        check_size(d.len, d.lines.len()).map_err(|_| "Cette note est trop longue pour écrire à deux.")?;
        Ok(())
    }

    /* ---------- l'hôte ---------- */

    pub fn host(self: &Arc<Self>, id: u64, ch: Channel, team: bool) {
        let hub = self.clone();
        tauri::async_runtime::spawn(async move {
            let Channel { peer, tx, mut rx } = ch;
            let mut conn = Conn::new(tx);
            let room = match hub.check(id).and_then(|()| hub.host_room(id, team)) {
                Ok(r) => r,
                Err(why) => {
                    conn.send(&Msg::Bye { why: Some(why) });
                    return conn.close();
                }
            };
            if let Side::Host(h) = &room.lock().side {
                conn.send(&h.open());
            }
            let mut inbox = Inbox::default();
            let (version, back) = loop {
                let Some(bytes) = rx.recv().await else { return };
                match inbox.feed(bytes) {
                    Ok(Some(Got::Msg(Msg::Hello { version, back }))) => break (version, back),
                    Ok(None) => {}
                    _ => return,
                }
            };
            let who = {
                let mut st = room.lock();
                let St { side: Side::Host(h), ended: None, .. } = &mut *st else { return conn.close() };
                match h.enter(&peer, random(), version, back) {
                    Ok((who, out)) => {
                        conn.who = who;
                        st.close(who);
                        let serial = conn.serial;
                        st.conns.push(conn);
                        st.alone = None;
                        st.send_all(out);
                        hub.tell(&room, &st);
                        (who, serial)
                    }
                    Err(why) => {
                        conn.send(&Msg::Bye { why: Some(why.into()) });
                        return conn.close();
                    }
                }
            };
            hub.listen(room, who, rx, inbox).await;
        });
    }

    /// La séance de cette note, créée au besoin.
    fn host_room(&self, id: u64, team: bool) -> Result<Arc<Room>, String> {
        let mut rooms = self.rooms();
        if let Some(r) = rooms.iter().find(|r| r.note == id) {
            if r.lock().ended.is_none() {
                // images nommées autrement dans un projet partagé : pas les deux à la fois
                return if r.team == team { Ok(r.clone()) } else { Err("Cette note est déjà écrite à deux d'une autre façon.".into()) };
            }
        }
        let note = self.note(id).ok_or(GONE)?;
        rooms.retain(|r| r.note != id);
        let mut imgs = Images::new(team);
        let mut blocks = note.blocks.clone();
        imgs.to_shared(&*self.place, id, &mut blocks);
        let host = Host::new(random(), "", Doc::from_note(&note.title, &blocks), note.md, kind_of(&note));
        let room = Arc::new(Room { note: id, team, st: Mutex::new(St::new(Side::Host(host), imgs, (note.title, note.blocks))) });
        rooms.push(room.clone());
        // l'éditeur se branche s'il montre cette note
        self.place.say(json!({ "kind": "start", "info": room.lock().info(&room) }));
        Ok(room)
    }

    /* ---------- l'invité ---------- */

    /// `team` : note d'un projet partagé, déjà ici, et son contenu la dernière fois que les deux côtés étaient
    /// pareils (rien : seulement reprendre une séance coupée).
    pub fn join(self: &Arc<Self>, ch: Channel, team: Option<(u64, Option<(String, Vec<Block>)>)>) {
        let hub = self.clone();
        tauri::async_runtime::spawn(async move {
            let Channel { peer, tx, mut rx } = ch;
            let mut conn = Conn::new(tx);
            let mut inbox = Inbox::default();
            let mut known: Option<Arc<Room>> = None;
            let own = team.as_ref().map(|t| t.0);
            let refused = |why: &str| if own.is_none() { hub.place.say(json!({ "kind": "refused", "why": why })) };
            loop {
                let got = match rx.recv().await {
                    Some(bytes) => inbox.feed(bytes),
                    None => return if known.is_none() { refused("La connexion a été coupée avant l'arrivée de la note.") },
                };
                match got {
                    Ok(None) => {}
                    Ok(Some(Got::Msg(Msg::Open { version, .. }))) if version != VERSION => {
                        conn.close();
                        return refused("Vous n'avez pas la même version de Notes : mettez-la à jour des deux côtés.");
                    }
                    Ok(Some(Got::Msg(Msg::Open { session, .. }))) => {
                        known = hub.rooms().iter().find(|r| own.is_none_or(|id| r.note == id) && matches!(&*r.lock(), St { side: Side::Guest(g), ended: None, .. } if g.back.session == session)).cloned();
                        let back = known.as_ref().and_then(|r| {
                            let mut st = r.lock();
                            st.close(0);
                            st.alone.get_or_insert_with(Instant::now);
                            let Side::Guest(g) = &mut st.side else { return None };
                            g.cut = true;
                            let back = g.back.clone();
                            hub.tell(r, &st);
                            Some(back)
                        });
                        conn.send(&Msg::Hello { version: VERSION, back });
                    }
                    Ok(Some(Got::Msg(m @ Msg::Again { .. }))) if known.is_some() => {
                        let room = known.unwrap();
                        let who = (0, conn.serial);
                        {
                            let mut st = room.lock();
                            st.conns.push(conn);
                            st.alone = None;
                        }
                        hub.got(&room, who, Got::Msg(m));
                        hub.tell(&room, &room.lock());
                        return hub.listen(room, who, rx, inbox).await;
                    }
                    Ok(Some(Got::Msg(m @ Msg::Welcome { .. }))) => {
                        let who = (0, conn.serial);
                        let made = match team {
                            Some((id, Some(start))) => hub.guest_team(m, &peer, conn, id, start),
                            Some(_) => return conn.close(),
                            None => hub.guest_room(m, &peer, conn),
                        };
                        match made {
                            Ok(room) => return hub.listen(room, who, rx, inbox).await,
                            Err(why) => return refused(&why),
                        }
                    }
                    Ok(Some(Got::Msg(Msg::Bye { why }))) => {
                        let why = clean_why(why);
                        match known {
                            Some(room) => hub.end(&room, &mut room.lock(), Some(&why), None),
                            None => refused(&why),
                        }
                        return conn.close();
                    }
                    _ => {
                        conn.close();
                        return refused("Cette note n'a pas pu être lue.");
                    }
                }
            }
        });
    }

    /// Même chose pour un fichier d'un projet partagé : la note est déjà ici, elle rejoint celle de l'hôte.
    fn guest_team(&self, m: Msg, peer: &str, mut conn: Conn, id: u64, start: (String, Vec<Block>)) -> Result<Arc<Room>, String> {
        let mut guest = match Guest::new(m) {
            Ok(g) if self.note(id).is_some_and(|n| refusal(&n).is_none()) => g,
            _ => {
                conn.close();
                return Err(GONE.into());
            }
        };
        guest.people = vec![Person { id: 0, name: clean_name(peer), color: 0 }];
        guest.host_name = clean_name(peer);
        conn.who = 0;
        // ce qui a été tapé ici depuis `start` sera reporté sur la note de l'hôte (`absorb`)
        let mut st = St::new(Side::Guest(guest), Images::new(true), start);
        (st.unsaved, st.alone) = (true, None);
        st.conns.push(conn);
        let room = Arc::new(Room { note: id, team: true, st: Mutex::new(st) });
        self.format(&room, &room.lock());
        let old = self.room(id);
        if let Some(old) = old {
            self.end(&old, &mut old.lock(), None, None);
            self.rooms().retain(|r| !Arc::ptr_eq(r, &old));
        }
        self.rooms().push(room.clone());
        self.place.say(json!({ "kind": "start", "info": room.lock().info(&room) }));
        Ok(room)
    }

    /// La note arrive : une nouvelle note à moi, gardée à la fin.
    fn guest_room(&self, m: Msg, peer: &str, mut conn: Conn) -> Result<Arc<Room>, String> {
        let mut guest = match Guest::new(m) {
            Ok(g) => g,
            Err(why) => {
                conn.close();
                return Err(why.into());
            }
        };
        let ext = guest.ext.take().filter(|e| Format::from_ext(e).is_none() && !DRAWINGS.contains(&e.as_str()));
        guest.people = vec![Person { id: 0, name: clean_name(peer), color: 0 }];
        guest.host_name = clean_name(peer);
        let (title, shared) = (guest.doc.title(), guest.doc.blocks());
        let mut imgs = Images::default();
        let mut id = 0;
        self.place.store(&mut |s| id = s.create(ext.as_deref()).id);
        let mut blocks = shared;
        imgs.to_local(&*self.place, id, &mut blocks);
        sanitize_blocks(&mut blocks);
        let mut note = None;
        self.place.store(&mut |s| {
            let Some(n) = s.data.notes.iter_mut().find(|n| n.id == id) else { return };
            (n.title, n.blocks) = (title.clone(), blocks.clone());
            if ext.is_none() {
                n.md = guest.md;
            }
            note = Some(n.clone());
            let _ = s.save();
        });
        let note = note.ok_or(GONE)?;
        let wanted = imgs.missing(&*self.place, id);
        conn.who = 0;
        let mut st = St::new(Side::Guest(guest), imgs, (note.title.clone(), note.blocks.clone()));
        st.conns.push(conn);
        st.alone = None;
        for key in wanted {
            st.send(0, &Msg::Want { key });
        }
        let room = Arc::new(Room { note: id, team: false, st: Mutex::new(st) });
        let info = room.lock().info(&room);
        self.rooms().push(room.clone());
        self.place.say(json!({ "kind": "joined", "note": note, "info": info }));
        Ok(room)
    }

    /* ---------- messages ---------- */

    async fn listen(&self, room: Arc<Room>, who: (u32, u64), mut rx: tauri::async_runtime::Receiver<Vec<u8>>, mut inbox: Inbox) {
        while let Some(bytes) = rx.recv().await {
            match inbox.feed(bytes) {
                Ok(Some(got)) => {
                    if !self.got(&room, who, got) {
                        return;
                    }
                }
                Ok(None) => {}
                Err(()) => break,
            }
        }
        // coupé : chacun continue de son côté
        let mut st = room.lock();
        if !st.conns.iter().any(|c| (c.who, c.serial) == who) || st.ended.is_some() {
            return;
        }
        st.close(who.0);
        match &mut st.side {
            Side::Host(h) => {
                let out = h.leave(who.0, false);
                st.send_all(out);
            }
            Side::Guest(g) => g.cut = true,
        }
        if st.conns.is_empty() {
            st.alone = Some(Instant::now());
        }
        self.tell(&room, &st);
        self.wake(&room, &mut st);
    }

    /// Un message ; faux : ne plus écouter.
    fn got(&self, room: &Arc<Room>, who: (u32, u64), got: Got) -> bool {
        let mut st = room.lock();
        if st.ended.is_some() || !st.conns.iter().any(|c| (c.who, c.serial) == who) {
            return false;
        }
        if !self.alive(room, &mut st) {
            return false;
        }
        let who = who.0;
        let m = match got {
            Got::Msg(m) => m,
            Got::Piece { key, at, total, bytes } => {
                if let Some((path, waiting)) = st.imgs.piece(&*self.place, room.note, &key, at, total, bytes) {
                    self.place.say(json!({ "kind": "image", "note": room.note, "path": path }));
                    for w in waiting {
                        self.give(room, &st, w, &key);
                    }
                }
                return true;
            }
        };
        let wanted = match &m {
            Msg::Edit { op, .. } | Msg::Change { op, .. } => st.imgs.unknown(&*self.place, room.note, op.images()),
            _ => vec![],
        };
        match m {
            Msg::Want { key } => {
                if !self.give(room, &st, who, &key) {
                    st.imgs.wait(&key, who);
                }
                return true;
            }
            Msg::Bye { why } => {
                let host = matches!(st.side, Side::Guest(_));
                st.close(who);
                if host {
                    self.end(room, &mut st, Some(&clean_why(why)), None);
                    return false;
                }
                let Side::Host(h) = &mut st.side else { return false };
                let name = h.others().into_iter().find(|p| p.id == who).map_or("Quelqu'un".into(), |p| p.name);
                let out = h.leave(who, true);
                let empty = h.others().is_empty() && h.cut() == 0;
                st.send_all(out);
                if empty {
                    self.end(room, &mut st, Some(&format!("{name} a quitté la note.")), None);
                } else {
                    self.place.say(json!({ "kind": "left", "note": room.note, "name": name, "team": room.team }));
                    self.tell(room, &st);
                    self.wake(room, &mut st);
                }
                return false;
            }
            m => {
                let format = matches!(m, Msg::Format { .. });
                let quiet = matches!(m, Msg::Ack { .. });
                let done = match &mut st.side {
                    Side::Host(h) => h.receive(who, m).map(|out| st.send_all(out)),
                    Side::Guest(g) => g.receive(m).map(|out| st.send_up(out)),
                };
                if let Err(why) = done {
                    st.send(who, &Msg::Bye { why: Some(why.into()) });
                    st.close(who);
                    match &mut st.side {
                        Side::Guest(_) => self.end(room, &mut st, Some(why), None),
                        Side::Host(h) => {
                            let out = h.leave(who, true);
                            st.send_all(out);
                            if st.conns.is_empty() {
                                st.alone = Some(Instant::now());
                            }
                            self.tell(room, &st);
                        }
                    }
                    return false;
                }
                for key in wanted {
                    st.send(who, &Msg::Want { key });
                }
                if format {
                    self.format(room, &st);
                }
                if !quiet {
                    self.wake(room, &mut st);
                }
            }
        }
        true
    }

    /// Envoie une image de la note. Faux si elle n'est pas (encore) ici.
    fn give(&self, room: &Room, st: &St, who: u32, key: &str) -> bool {
        let Some(bytes) = st.imgs.bytes(&*self.place, room.note, key) else { return false };
        if let Some(c) = st.conns.iter().find(|c| c.who == who) {
            c.send_image(key, bytes);
        }
        true
    }

    /// L'hôte a changé le format (Markdown ou Notes) : la note de l'invité suit.
    fn format(&self, room: &Room, st: &St) {
        let Side::Guest(g) = &st.side else { return };
        let mut changed = false;
        self.place.store(&mut |s| {
            if let Some(n) = s.data.notes.iter_mut().find(|n| n.id == room.note && (n.path.is_none() && n.ext.is_none() || room.team && kind_of(n).is_none()) && n.md != g.md) {
                n.md = g.md;
                changed = true;
            }
            if changed {
                let _ = s.save();
            }
        });
        if changed {
            self.place.say(json!({ "kind": "format", "note": room.note, "md": g.md }));
        }
    }

    /// Note supprimée, verrouillée ou passée en lecture seule : la séance s'arrête, plus rien ne part.
    fn alive(&self, room: &Room, st: &mut St) -> bool {
        let mut why = Some("La note a été supprimée.");
        self.place.store(&mut |s| {
            if let Some(n) = s.data.notes.iter().find(|n| n.id == room.note) {
                why = refusal(n).map(|_| if n.sealed.is_some() { "La note a été verrouillée." } else { "La note ne peut plus être modifiée." });
            }
        });
        let Some(why) = why else { return true };
        if st.ended.is_none() {
            self.end(room, st, Some(why), Some(GONE));
            st.detach(&*self.place, room.note);
        }
        false
    }

    /// Fin de la séance. `mine` : expliqué ici ; `theirs` : expliqué aux autres.
    fn end(&self, room: &Room, st: &mut St, mine: Option<&str>, theirs: Option<&str>) {
        let why = Some(theirs.unwrap_or("La séance est finie.").to_string());
        for c in &mut st.conns {
            c.send(&Msg::Bye { why: why.clone() });
            c.close();
        }
        st.conns.clear();
        st.ended = Some(Instant::now());
        if !st.desk().attached() {
            st.save(&*self.place, room.note);
        }
        self.place.say(json!({ "kind": "end", "info": st.info(room), "why": mine }));
    }

    fn tick(&self) {
        let rooms = self.rooms().clone();
        for room in rooms {
            let mut st = room.lock();
            if let Some(t) = st.ended {
                // l'éditeur avait encore des lignes à prendre : il l'a fait, ou il n'est plus là
                let left = t.elapsed() > Duration::from_secs(15);
                if left && st.desk().attached() {
                    st.detach(&*self.place, room.note);
                    st.save(&*self.place, room.note);
                }
                let done = left || !st.desk().attached();
                drop(st); // jamais la liste des séances pendant qu'on en tient une
                if done {
                    self.rooms().retain(|r| !Arc::ptr_eq(r, &room));
                }
                continue;
            }
            if !self.alive(&room, &mut st) {
                continue;
            }
            // personne n'est jamais entré, ou le dernier est parti pour de bon
            let nobody = matches!(&st.side, Side::Host(h) if h.others().is_empty() && h.cut() == 0);
            if nobody && st.alone.is_some_and(|t| t.elapsed() > Duration::from_secs(30)) {
                self.end(&room, &mut st, None, None);
            } else if st.alone.is_some_and(|t| t.elapsed() > PATIENCE) {
                self.end(&room, &mut st, Some("Personne n'est revenu : la séance est finie. Ta note reste chez toi."), None);
            } else if !st.desk().attached() {
                st.save(&*self.place, room.note);
            }
        }
    }

    /* ---------- l'interface ---------- */

    pub fn state(&self) -> Vec<Info> {
        let rooms = self.rooms().clone();
        rooms.iter().map(|r| r.lock().info(r)).filter(|i| !i.ended).collect()
    }
    pub fn wants_back(&self) -> bool {
        self.rooms().clone().iter().any(|r| !r.team && matches!(&*r.lock(), St { side: Side::Guest(g), ended: None, .. } if g.cut))
    }
    /// L'éditeur montre la note : `title` et `blocks` = ce qui est affiché, déjà enregistré.
    pub fn attach(&self, note: u64, title: &str, blocks: Vec<Block>) -> Option<Reply> {
        let room = self.room(note)?;
        let mut st = room.lock();
        if st.ended.is_some() || !self.alive(&room, &mut st) {
            return None;
        }
        st.absorb(&*self.place, note);
        let base = st.read(&*self.place, note, title, blocks);
        match &mut st.side {
            Side::Host(h) => h.attach(base),
            Side::Guest(g) => g.attach(base),
        }
        Some(self.exchange(&room, &mut st, &Push::default()))
    }
    pub fn sync(&self, note: u64, mut p: Push, md: Option<bool>, leave: bool) -> Option<Reply> {
        let room = self.room(note)?;
        let mut st = room.lock();
        if st.ended.is_none() && !self.alive(&room, &mut st) || !st.desk().attached() {
            return None;
        }
        for e in &mut p.edits {
            st.imgs.to_shared(&*self.place, note, &mut e.blocks);
        }
        if let (Some(md), Side::Host(h)) = (md, &mut st.side) {
            let out = h.set_md(md);
            st.send_all(out);
        }
        let reply = self.exchange(&room, &mut st, &p);
        if leave {
            st.detach(&*self.place, note);
            st.unsaved = true;
            st.save(&*self.place, note);
        }
        Some(reply)
    }
    fn exchange(&self, room: &Room, st: &mut St, p: &Push) -> Reply {
        st.woke = false;
        let mut pull = match &mut st.side {
            Side::Host(h) => {
                let (pull, out) = h.sync(p, now_ms());
                st.send_all(out);
                pull
            }
            Side::Guest(g) => {
                let (pull, out) = g.sync(p, now_ms());
                st.send_up(out);
                pull
            }
        };
        for e in &mut pull.edits {
            st.imgs.to_local(&*self.place, room.note, &mut e.blocks);
            sanitize_blocks(&mut e.blocks);
        }
        Reply { pull, info: st.info(room) }
    }
    pub fn quit(&self, note: u64) {
        if let Some(room) = self.room(note) {
            let mut st = room.lock();
            if st.ended.is_none() {
                self.end(&room, &mut st, None, None);
            }
        }
    }
    /// Numéro de la séance en cours dans cette note.
    pub fn session(&self, note: u64) -> Option<String> {
        let room = self.room(note)?;
        let st = room.lock();
        match &st.side {
            _ if st.ended.is_some() => None,
            Side::Host(h) => Some(h.session.clone()),
            Side::Guest(g) => Some(g.back.session.clone()),
        }
    }
    /// Invité : tout ce qui a été écrit ici est arrivé chez l'hôte (même si la séance vient de finir).
    pub fn all_sent(&self, note: u64) -> bool {
        self.room(note).is_some_and(|r| matches!(&r.lock().side, Side::Guest(g) if g.settled()))
    }
    /// Invité : tout ce qui est écrit ici est chez l'hôte, et le fichier d'ici contient toute la note commune.
    pub fn at_peace(&self, note: u64) -> bool {
        let Some(room) = self.room(note) else { return false };
        let mut st = room.lock();
        if st.ended.is_some() || !matches!(&st.side, Side::Guest(g) if g.settled()) {
            return false;
        }
        let Some(now) = stored(&*self.place, note) else { return false };
        let (title, blocks) = (st.doc().title(), now.1);
        let same = st.read(&*self.place, note, &title, blocks) == *st.doc();
        same && now.0 == title
    }
    /// L'interface vient de se recharger : plus aucun éditeur n'est branché.
    pub fn forget_views(&self) {
        for room in self.rooms().clone() {
            let mut st = room.lock();
            if st.desk().attached() {
                st.detach(&*self.place, room.note);
            }
        }
    }
}

impl St {
    fn new(side: Side, imgs: Images, saved: (String, Vec<Block>)) -> St {
        St { side, conns: vec![], imgs, saved, unsaved: false, alone: Some(Instant::now()), woke: false, ended: None }
    }
    /// L'éditeur montre autre chose : ce qu'il a enregistré en dernier sert de point de départ.
    fn detach(&mut self, place: &dyn Place, note: u64) {
        match &mut self.side {
            Side::Host(h) => h.desk.detach(),
            Side::Guest(g) => g.desk.detach(),
        }
        if let Some(s) = stored(place, note) {
            self.saved = s;
        }
        self.unsaved = true;
    }
}

/// Raison reçue d'un autre ordinateur : courte.
fn clean_why(why: Option<String>) -> String {
    let w: String = why.unwrap_or_default().chars().filter(|c| !c.is_control()).take(160).collect();
    if w.trim().is_empty() { "La séance est finie.".into() } else { w }
}

fn random() -> String {
    let mut b = [0u8; 16];
    let _ = getrandom::getrandom(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/* ------------------------------ application ------------------------------ */

static HUB: OnceLock<Arc<Hub>> = OnceLock::new();
pub fn hub(app: &AppHandle) -> &'static Arc<Hub> {
    HUB.get_or_init(|| Hub::new(App(app.clone())))
}

/// Quelqu'un vient d'ouvrir le lien « Écrire à deux » de la note `note_id` : il entre dans la séance.
/// Un invité coupé repasse par ici quand la connexion revient.
pub fn host(app: &AppHandle, note_id: u64, ch: Channel) {
    hub(app).host(note_id, ch, false);
}

/// L'utilisateur a ouvert le lien « Écrire à deux » de quelqu'un, ou la connexion est revenue :
/// une séance coupée reprend dans la même note.
pub fn join(app: &AppHandle, ch: Channel) {
    hub(app).join(ch, None);
}

/// Une séance d'invité est coupée et attend que la connexion revienne (rappeler `join`).
pub fn wants_back(app: &AppHandle) -> bool {
    hub(app).wants_back()
}

/// Peut-on écrire à deux dans cette note ? Sinon, la raison en mots simples.
pub fn check(app: &AppHandle, note_id: u64) -> Result<(), String> {
    hub(app).check(note_id)
}
#[tauri::command(async)]
pub fn ensemble_check(app: AppHandle, id: u64) -> Result<(), String> {
    hub(&app).check(id)
}

/// Séances en cours ; `fresh` : l'interface vient de démarrer.
#[tauri::command(async)]
pub fn ensemble_state(app: AppHandle, fresh: bool) -> Vec<Info> {
    let Some(hub) = HUB.get() else { return vec![] };
    let _ = app;
    if fresh {
        hub.forget_views();
    }
    hub.state()
}

#[tauri::command(async)]
pub fn ensemble_attach(app: AppHandle, note: u64, title: String, blocks: Vec<Block>) -> Option<Reply> {
    hub(&app).attach(note, &title, blocks)
}

#[tauri::command(async)]
pub fn ensemble_sync(app: AppHandle, note: u64, push: Push, md: Option<bool>, leave: bool) -> Option<Reply> {
    hub(&app).sync(note, push, md, leave)
}

/// Quitter la séance (chacun garde sa note).
#[tauri::command(async)]
pub fn ensemble_quit(app: AppHandle, note: u64) {
    hub(&app).quit(note);
}
