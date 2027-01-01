//! La séance, sans réseau ni fichier : l'hôte range les modifications dans l'ordre et les renvoie à
//! chacun, un invité garde les siennes jusqu'à ce que l'hôte les ait vues, et l'éditeur de chaque côté
//! (`Desk`) reçoit seulement les lignes à refaire. Un invité coupé continue, tout se recolle au retour.

use std::collections::{BTreeMap, VecDeque};

use serde::{Deserialize, Serialize};

use super::doc::{lines_of, title_line, Doc, Key, Op};
use crate::txt::Block;

/// Taille d'une note écrite à deux.
pub const MAX_CHARS: usize = 4_000_000;
pub const MAX_LINES: usize = 200_000;
/// Invités en même temps.
pub const MAX_GUESTS: usize = 12;
/// Modifications gardées pour les invités qui reviennent.
const MAX_LOG: usize = 50_000;
const MAX_LOG_SIZE: usize = 64 << 20;
/// Couleurs des personnes (dans l'interface).
const COLORS: u8 = 8;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Person {
    pub id: u32,
    pub name: String,
    pub color: u8,
}

/// Messages entre deux ordinateurs. L'hôte est la personne 0.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "t")]
pub enum Msg {
    /// L'hôte se présente.
    Open { version: u32, session: String },
    /// Réponse de l'invité ; `back` : il revient après une coupure.
    Hello { version: u32, back: Option<Back> },
    /// La note, pour un nouvel invité.
    Welcome { session: String, you: u32, key: String, rev: u64, doc: Op, md: bool, ext: Option<String> },
    /// Retour accepté : `seen` = dernière modification de l'invité déjà reçue. La suite manquée arrive après.
    Again { seen: u64 },
    /// Modification faite d'après la version `rev` de l'hôte.
    Edit { rev: u64, seq: u64, op: Op, caret: Option<usize> },
    /// L'hôte a rangé la modification `seq` de l'invité.
    Ack { seq: u64 },
    /// Modification d'un autre, déjà rangée.
    Change { who: u32, op: Op, caret: Option<usize> },
    Caret { who: u32, rev: u64, at: Option<usize> },
    People { list: Vec<Person> },
    /// La note passe en Markdown, ou revient au format de Notes.
    Format { md: bool },
    /// Demande une image de la note.
    Want { key: String },
    /// Fin de la séance (`why` : mots simples, montrés à l'utilisateur).
    Bye { why: Option<String> },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Back {
    pub session: String,
    pub you: u32,
    pub key: String,
    pub rev: u64,
}

pub const VERSION: u32 = 1;

/// Nom reçu d'un autre ordinateur : court, sur une ligne.
pub fn clean_name(name: &str) -> String {
    let n: String = name.chars().filter(|c| !c.is_control() && !('\u{200B}'..='\u{200F}').contains(c) && !('\u{202A}'..='\u{202E}').contains(c)).take(40).collect();
    let n = n.trim();
    if n.is_empty() { "Quelqu'un".into() } else { n.into() }
}

/* ------------------------------ l'éditeur ------------------------------ */

/// Remplace `del` blocs à partir du bloc `at` (0 = première ligne sous le titre).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Splice {
    pub at: usize,
    pub del: usize,
    pub blocks: Vec<Block>,
}

/// Curseur dans l'éditeur : bloc (-1 = titre), cellule d'un tableau, position (unités UTF-16).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Spot {
    pub b: i64,
    #[serde(default)]
    pub r: usize,
    #[serde(default)]
    pub c: usize,
    pub o: usize,
}

/// Ce que l'éditeur envoie : ses changements depuis le dernier échange.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Push {
    /// Dernière réponse affichée (`Pull::batch`).
    pub ack: u64,
    pub title: Option<String>,
    pub edits: Vec<Splice>,
    /// Sélection : point de départ, puis curseur.
    pub caret: Option<[Spot; 2]>,
    /// « undo » ou « redo ».
    pub step: Option<String>,
}

/// Ce que l'éditeur doit afficher.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pull {
    pub batch: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub edits: Vec<Splice>,
    /// Sélection après ces changements (si elle a pu bouger).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caret: Option<[Spot; 2]>,
    /// Curseurs des autres.
    pub others: Vec<(u32, Spot)>,
}

struct Step {
    op: Op,
    at: i64,
    /// Frappe courte : peut rejoindre la suivante, si elle continue au même endroit (`place`).
    typing: usize,
    place: usize,
}

/// Copie de ce que l'éditeur affiche, et de ce qui lui manque : `shown` + `offered` + `pending` = la note.
#[derive(Default)]
pub struct Desk {
    shown: Option<Doc>,
    offered: Option<Op>,
    pending: Op,
    batch: u64,
    undo: Vec<Step>,
    redo: Vec<Step>,
    /// Sélection de cet éditeur et curseurs des autres, dans la note.
    mine: Option<(usize, usize)>,
    others: BTreeMap<u32, usize>,
    /// Curseur d'ici déjà envoyé aux autres.
    told: Option<usize>,
    /// La sélection vient d'ailleurs que de l'éditeur (annulation).
    moved: bool,
}

const MAX_UNDO: usize = 400;

impl Desk {
    pub fn attached(&self) -> bool {
        self.shown.is_some()
    }
    /// L'éditeur affiche `base` (lu dans la page), la note est `doc`.
    pub fn attach(&mut self, base: Doc, doc: &Doc) {
        self.pending = if base == *doc { Op::default() } else { between(&base, doc) };
        self.shown = Some(base);
        self.offered = None;
        self.moved = false;
        self.mine = None;
    }
    pub fn detach(&mut self) {
        self.shown = None;
        self.offered = None;
        self.pending = Op::default();
        self.mine = None;
    }
    #[cfg(test)]
    pub fn waiting(&self) -> bool {
        self.attached() && (!self.pending.is_empty() || self.offered.as_ref().is_some_and(|o| !o.is_empty()))
    }

    /// Modification venue d'ailleurs, déjà appliquée à la note.
    fn remote(&mut self, op: &Op) {
        if self.attached() {
            self.pending = self.pending.then(op);
        }
        self.mine = self.mine.map(|(a, b)| (op.map(a), op.map(b)));
        self.told = self.told.map(|a| op.map(a));
        for p in self.others.values_mut() {
            *p = op.map(*p);
        }
        for stack in [&mut self.undo, &mut self.redo] {
            let mut r = op.clone();
            for s in stack.iter_mut().rev() {
                let (r2, mine) = Op::cross(&r, &s.op);
                (r, s.op, s.place) = (r2, mine, op.map(s.place));
            }
            stack.retain(|s| !s.op.is_empty());
        }
    }

    /// Changements de l'éditeur -> modification de la note (à appliquer tout de suite par l'appelant).
    fn push(&mut self, p: &Push) -> Op {
        let Some(shown) = self.shown.as_mut() else { return Op::default() };
        if let Some(o) = self.offered.take() {
            if p.ack == self.batch {
                shown.apply(&o);
            } else {
                self.pending = o.then(&self.pending);
            }
        }
        let caret = p.caret.map(|c| c[1]);
        let mut op = Op::default();
        // de la fin vers le début : les places restent justes
        for e in p.edits.iter().rev() {
            let (from, to) = shown.block_lines(e.at, e.del);
            let new = lines_of(&e.blocks);
            let at = caret.filter(|c| c.b >= e.at as i64 && c.b < (e.at + e.blocks.len()) as i64).map(|c| {
                let part = Doc::new(new.clone());
                part.pos(&Spot { b: c.b - e.at as i64, ..c }, 0)
            });
            let next = from + new.len();
            let opened = to < shown.lines.len() && shown.opens_block(to);
            let one = shown.replace(from, to, new, at);
            shown.apply(&one);
            op = op.then(&one);
            if opened && !shown.opens_block(next) {
                // ce qui séparait deux tableaux est parti : ils restent deux
                let one = shown.open_table(next);
                shown.apply(&one);
                op = op.then(&one);
            }
        }
        if let Some(t) = &p.title {
            let at = caret.filter(|c| c.b < 0).map(|c| chars16(t, c.o));
            let one = shown.replace(0, 1, vec![title_line(t)], at);
            shown.apply(&one);
            op = op.then(&one);
        }
        let caret = p.caret.map(|c| (shown.pos(&c[0], 1), shown.pos(&c[1], 1)));
        // au même endroit, la frappe d'ici reste collée à ce qui la précède (« 123 » et « xyz », pas « 1x2y3z »)
        let (op, pending) = Op::cross(&op, &self.pending);
        self.mine = caret.map(|(a, b)| (pending.map(a), pending.map(b)));
        self.pending = pending;
        op
    }

    /// Une modification faite ici : elle déplace les curseurs des autres et s'annule avec Ctrl+Z.
    fn made(&mut self, op: &Op, before: &Doc, now: i64, typing: bool) {
        for p in self.others.values_mut() {
            *p = op.map(*p);
        }
        self.redo.clear();
        let undo = op.inverse(before);
        let short = typing && op.0.len() < 6 && op.adds().1 == 0;
        let (from, place) = (op.start(), op.end());
        match self.undo.last_mut() {
            // la frappe des dernières secondes s'annule d'un coup
            Some(s) if short && s.typing > 0 && s.typing < 30 && now - s.at < 900 && from + 1 >= s.place && from <= s.place => {
                s.op = undo.then(&s.op);
                (s.at, s.place) = (now, place);
                s.typing += 1;
            }
            _ => self.undo.push(Step { op: undo, at: now, typing: usize::from(short), place }),
        }
        if self.undo.len() > MAX_UNDO {
            self.undo.remove(0);
        }
    }

    /// Ctrl+Z / Ctrl+Y : la modification à appliquer à la note.
    fn step(&mut self, doc: &Doc, redo: bool) -> Option<Op> {
        let s = if redo { self.redo.pop() } else { self.undo.pop() }?;
        let back = Step { op: s.op.inverse(doc), at: 0, typing: 0, place: 0 };
        if redo { self.undo.push(back) } else { self.redo.push(back) }
        for p in self.others.values_mut() {
            *p = s.op.map(*p);
        }
        self.pending = self.pending.then(&s.op);
        let end = s.op.end();
        self.mine = Some((end, end));
        self.moved = true;
        Some(s.op)
    }

    /// Réponse à l'éditeur : les lignes à refaire pour qu'il montre `doc`.
    fn pull(&mut self, doc: &Doc) -> Pull {
        let mut out = Pull::default();
        let Some(shown) = self.shown.as_ref() else { return out };
        let op = std::mem::take(&mut self.pending);
        self.batch += 1;
        out.batch = self.batch;
        if !op.is_empty() {
            (out.title, out.edits) = splices(shown, doc, &op);
            out.caret = self.mine.map(|(a, b)| [doc.spot(a), doc.spot(b)]);
        }
        if std::mem::take(&mut self.moved) {
            out.caret = self.mine.map(|(a, b)| [doc.spot(a), doc.spot(b)]);
        }
        self.offered = Some(op);
        out.others = self.others.iter().map(|(who, p)| (*who, doc.spot(*p))).collect();
        out
    }
}

/// Modification qui mène de `a` à `b`.
pub fn between(a: &Doc, b: &Doc) -> Op {
    let body = a.replace(1, a.lines.len(), b.lines[1..].to_vec(), None);
    let title = a.replace(0, 1, vec![b.lines[0].clone()], None);
    body.then(&title)
}

fn chars16(s: &str, units: usize) -> usize {
    let mut n = 0;
    s.chars().take_while(|c| { n += c.len_utf16(); n <= units }).count()
}

impl Doc {
    /// Curseur de l'éditeur -> position. `skip` : lignes avant le premier bloc (1 : le titre).
    fn pos(&self, s: &Spot, skip: usize) -> usize {
        let line = if s.b < 0 {
            0
        } else {
            let (from, to) = if skip == 0 {
                let mut i = (0..self.lines.len()).filter(|&i| i == 0 || self.opens_block_part(i)).skip(s.b as usize);
                let from = i.next().unwrap_or(self.lines.len() - 1);
                (from, i.next().unwrap_or(self.lines.len()))
            } else {
                self.block_lines(s.b as usize, 1)
            };
            if from >= self.lines.len() {
                return self.len - 1;
            }
            let mut line = from;
            // cellule (r, c)
            let mut row = 0;
            while row < s.r && line + 1 < to {
                line += 1;
                row += usize::from(self.lines[line].end.get(&Key::Mark).is_some());
            }
            for _ in 0..s.c {
                if line + 1 < to && self.lines[line + 1].end.get(&Key::Mark).is_none() {
                    line += 1;
                }
            }
            line
        };
        self.start_of(line) + chars16(&self.lines[line].text(), s.o)
    }
    fn opens_block_part(&self, i: usize) -> bool {
        let cell = |i: usize| self.lines[i].end.get(&Key::Kind).is_some_and(|k| k == "cell");
        !cell(i) || !cell(i - 1) || self.lines[i].end.get(&Key::Mark).is_some_and(|m| m == "t")
    }
    fn spot(&self, pos: usize) -> Spot {
        let (line, col) = self.at(pos);
        let o = self.lines[line].text().chars().take(col).map(char::len_utf16).sum();
        if line == 0 {
            return Spot { b: -1, o, ..Default::default() };
        }
        let (mut b, mut r, mut c) = (-1i64, 0, 0);
        for i in 1..=line {
            if self.opens_block(i) {
                (b, r, c) = (b + 1, 0, 0);
            } else if self.lines[i].end.contains_key(&Key::Mark) {
                (r, c) = (r + 1, 0);
            } else {
                c += 1;
            }
        }
        Spot { b, r, c, o }
    }
}

/// Lignes changées par `op` (de `old` à `new`), en blocs entiers.
fn splices(old: &Doc, new: &Doc, op: &Op) -> (Option<String>, Vec<Splice>) {
    use super::doc::Part;
    // intervalles de lignes touchées : [de, à[ avant, [de, à[ après
    let mut hits: Vec<[usize; 4]> = vec![];
    let (mut pos, mut line) = (0usize, 0usize);
    let mut start = 0; // position du début de `line`
    let mut now = 0; // ligne après
    let mut to_line = |pos: usize, line: &mut usize| {
        while *line + 1 < old.lines.len() && start + old.lines[*line].len < pos {
            start += old.lines[*line].len + 1;
            *line += 1;
        }
    };
    for p in &op.0 {
        let (l0, n0) = (line, now);
        let touched = match p {
            Part::Keep(n, a) => {
                pos += n;
                to_line(pos, &mut line);
                now += line - l0;
                !a.is_empty()
            }
            Part::Del(n) => {
                pos += n;
                to_line(pos, &mut line);
                true
            }
            Part::Add(t, _) => {
                now += usize::from(t == "\n");
                true
            }
        };
        if touched {
            hits.push([l0, line + 1, n0, now + 1]);
        }
    }
    let title = hits.first().is_some_and(|h| h[0] == 0).then(|| new.title());
    for h in &mut hits {
        // le titre n'est pas un bloc
        *h = [h[0].max(1), h[1].max(1), h[2].max(1), h[3].max(1)];
    }
    // jusqu'à des limites de blocs des deux côtés (un tableau est refait en entier) ; entre deux
    // endroits touchés, les lignes sont les mêmes : on avance du même pas avant et après
    let edge = |o: usize, n: usize| border(old, o) && border(new, n);
    let mut spans: Vec<[usize; 4]> = vec![];
    for mut h in hits {
        while let Some(s) = spans.last_mut() {
            while s[1] < h[0] && !edge(s[1], s[3]) {
                s[1] += 1;
                s[3] += 1;
            }
            let mut up = [h[0], h[2]];
            while up[0] > s[1] && !edge(up[0], up[1]) {
                up = [up[0] - 1, up[1] - 1];
            }
            if up[0] > s[1] {
                (h[0], h[2]) = (up[0], up[1]);
                break;
            }
            h = [s[0], h[1].max(s[1]), s[2], h[3].max(s[3])];
            spans.pop();
        }
        if spans.is_empty() {
            while h[0] > 1 && h[2] > 1 && !edge(h[0], h[2]) {
                h[0] -= 1;
                h[2] -= 1;
            }
        }
        spans.push(h);
    }
    if let Some(s) = spans.last_mut() {
        while s[1] < old.lines.len() && s[3] < new.lines.len() && !edge(s[1], s[3]) {
            s[1] += 1;
            s[3] += 1;
        }
    }
    let mut out = vec![];
    let (mut line, mut block) = (1, 0);
    for [a, b, c, d] in spans {
        while line < a {
            block += usize::from(old.opens_block(line));
            line += 1;
        }
        let at = block;
        while line < b {
            block += usize::from(old.opens_block(line));
            line += 1;
        }
        let blocks = super::doc::blocks_of(&new.lines[c..d]);
        if block > at || !blocks.is_empty() {
            out.push(Splice { at, del: block - at, blocks });
        }
    }
    (title, out)
}

fn border(d: &Doc, i: usize) -> bool {
    i >= d.lines.len() || d.opens_block(i)
}

/* ------------------------------ l'hôte ------------------------------ */

struct Entry {
    who: u32,
    seq: u64,
    op: Op,
}

struct Guest0 {
    person: Person,
    /// Secret donné à l'invité : lui seul peut reprendre sa place après une coupure.
    key: String,
    seen: u64,
    here: bool,
}

pub struct Host {
    pub doc: Doc,
    pub session: String,
    pub desk: Desk,
    pub md: bool,
    pub ext: Option<String>,
    me: String,
    /// Version de la note avant la première modification de `log`.
    base: u64,
    log: VecDeque<Entry>,
    guests: BTreeMap<u32, Guest0>,
    next: u32,
    /// Taille de `log` (octets, à peu près).
    weight: usize,
}

/// Messages à envoyer : (invité, message).
pub type Out = Vec<(u32, Msg)>;

impl Host {
    pub fn new(session: String, me: &str, doc: Doc, md: bool, ext: Option<String>) -> Host {
        Host { doc, session, desk: Desk::default(), md, ext, me: clean_name(me), base: 0, log: VecDeque::new(), guests: BTreeMap::new(), next: 1, weight: 0 }
    }
    fn rev(&self) -> u64 {
        self.base + self.log.len() as u64
    }
    pub fn people(&self) -> Vec<Person> {
        let mut all = vec![Person { id: 0, name: self.me.clone(), color: 0 }];
        all.extend(self.guests.values().filter(|g| g.here).map(|g| g.person.clone()));
        all
    }
    /// Les autres, pour l'interface de l'hôte.
    pub fn others(&self) -> Vec<Person> {
        self.people().split_off(1)
    }
    /// Quelqu'un est parti sans dire au revoir et peut encore revenir.
    pub fn cut(&self) -> usize {
        self.guests.values().filter(|g| !g.here).count()
    }
    fn all(&self, except: u32, m: &Msg) -> Out {
        self.guests.iter().filter(|(id, g)| g.here && **id != except).map(|(id, _)| (*id, m.clone())).collect()
    }
    fn tell_people(&self) -> Out {
        self.all(0, &Msg::People { list: self.people() })
    }

    pub fn open(&self) -> Msg {
        Msg::Open { version: VERSION, session: self.session.clone() }
    }
    /// Nouvel invité, ou retour d'un invité coupé. `Err` : refusé, avec la raison.
    pub fn enter(&mut self, name: &str, key: String, version: u32, back: Option<Back>) -> Result<(u32, Out), &'static str> {
        if version != VERSION {
            return Err("Vous n'avez pas la même version de Notes : mettez-la à jour des deux côtés.");
        }
        if let Some(b) = back {
            let rev = self.rev();
            let ok = b.session == self.session && b.rev >= self.base && b.rev <= rev;
            let Some(g) = self.guests.get_mut(&b.you).filter(|g| ok && g.key == b.key) else {
                return Err("La séance est finie. Ta note reste chez toi.");
            };
            g.here = true;
            let mut out = vec![(b.you, Msg::Again { seen: g.seen })];
            for e in self.log.iter().skip((b.rev - self.base) as usize) {
                out.push((b.you, if e.who == b.you { Msg::Ack { seq: e.seq } } else { Msg::Change { who: e.who, op: e.op.clone(), caret: None } }));
            }
            out.push((b.you, Msg::Format { md: self.md }));
            out.extend(self.tell_people());
            return Ok((b.you, out));
        }
        if self.guests.values().filter(|g| g.here).count() >= MAX_GUESTS {
            return Err("Il y a déjà trop de monde dans cette note.");
        }
        let id = self.next;
        self.next += 1;
        let used: Vec<u8> = self.guests.values().filter(|g| g.here).map(|g| g.person.color).collect();
        let color = (1..COLORS).find(|c| !used.contains(c)).unwrap_or((id % u32::from(COLORS)) as u8);
        self.guests.insert(id, Guest0 { person: Person { id, name: clean_name(name), color }, key: key.clone(), seen: 0, here: true });
        let mut out = vec![(id, Msg::Welcome { session: self.session.clone(), you: id, key, rev: self.rev(), doc: self.doc.as_op(), md: self.md, ext: self.ext.clone() })];
        out.extend(self.tell_people());
        let carets = self.desk.others.iter().map(|(w, c)| (*w, *c)).chain(self.desk.mine.map(|c| (0, c.1)));
        out.extend(carets.map(|(who, c)| (id, Msg::Caret { who, rev: 0, at: Some(c) })));
        Ok((id, out))
    }

    /// Un invité est parti (`gone`) ou sa connexion est coupée.
    pub fn leave(&mut self, id: u32, gone: bool) -> Out {
        self.desk.others.remove(&id);
        if gone {
            self.guests.remove(&id);
        } else if let Some(g) = self.guests.get_mut(&id) {
            g.here = false;
        }
        let mut out = self.all(id, &Msg::Caret { who: id, rev: 0, at: None });
        out.extend(self.tell_people());
        out
    }

    fn log(&mut self, who: u32, seq: u64, op: Op, caret: Option<usize>) -> Out {
        let out = self.all(who, &Msg::Change { who, op: op.clone(), caret });
        self.weight += op.weight();
        self.log.push_back(Entry { who, seq, op });
        // personne ne reviendra chercher les anciennes modifications
        while !self.log.is_empty() && (self.guests.is_empty() || self.log.len() > MAX_LOG || self.weight > MAX_LOG_SIZE) {
            self.weight -= self.log.pop_front().map_or(0, |e| e.op.weight());
            self.base += 1;
        }
        out
    }

    /// Message d'un invité. `Err` : il n'est pas de Notes (ou la note deviendrait trop grande), on le quitte.
    pub fn receive(&mut self, from: u32, m: Msg) -> Result<Out, &'static str> {
        const BAD: &str = "La note n'a pas pu être suivie. Ta version reste chez toi.";
        match m {
            Msg::Edit { rev, seq, op, caret } => {
                let g = self.guests.get(&from).ok_or(BAD)?;
                if seq != g.seen + 1 || rev < self.base || rev > self.rev() {
                    return Err(BAD);
                }
                let (mut op, mut caret) = (op, caret);
                for e in self.log.iter().skip((rev - self.base) as usize) {
                    let (theirs, mine) = Op::cross(&e.op, &op);
                    caret = caret.map(|c| theirs.map(c));
                    op = mine;
                }
                if !op.valid_for(&self.doc) {
                    return Err(BAD);
                }
                let (len, lines) = op.adds();
                check_size(self.doc.len + len, self.doc.lines.len() + lines)?;
                self.doc.apply(&op);
                self.guests.get_mut(&from).unwrap().seen = seq;
                self.desk.remote(&op);
                self.set_caret(from, caret);
                let mut out = vec![(from, Msg::Ack { seq })];
                out.extend(self.log(from, seq, op, caret.map(|c| c.min(self.doc.len - 1))));
                Ok(out)
            }
            Msg::Caret { rev, mut at, .. } => {
                if rev < self.base || rev > self.rev() {
                    return Err(BAD);
                }
                for e in self.log.iter().skip((rev - self.base) as usize) {
                    at = at.map(|c| e.op.map(c));
                }
                self.set_caret(from, at);
                let at = at.map(|c| c.min(self.doc.len - 1));
                Ok(self.all(from, &Msg::Caret { who: from, rev: 0, at }))
            }
            _ => Ok(vec![]),
        }
    }
    fn set_caret(&mut self, who: u32, at: Option<usize>) {
        match at {
            Some(c) => self.desk.others.insert(who, c.min(self.doc.len - 1)),
            None => self.desk.others.remove(&who),
        };
    }

    /// Modification faite sur cet ordinateur (éditeur, ou note changée par une autre partie de Notes).
    fn local(&mut self, op: Op) -> Out {
        self.doc.apply(&op);
        self.desk.told = self.desk.mine.map(|c| c.1);
        self.log(0, 0, op, self.desk.told)
    }
    /// La note a été changée hors de l'éditeur : `from` -> `to`.
    pub fn outside(&mut self, from: &Doc, to: &Doc) -> Out {
        let Some(op) = rebased(from, to, &self.doc) else { return vec![] };
        self.desk.remote(&op);
        self.local(op)
    }

    /// L'éditeur de l'hôte affiche la note (`base` : ce qu'il montre, déjà enregistré).
    pub fn attach(&mut self, base: Doc) {
        self.desk.attach(base, &self.doc);
    }

    pub fn sync(&mut self, p: &Push, now: i64) -> (Pull, Out) {
        let mut out = vec![];
        let op = self.desk.push(p);
        if !op.is_empty() {
            self.desk.made(&op, &self.doc, now, is_typing(p));
            out.extend(self.local(op));
        }
        if let Some(op) = p.step.as_ref().and_then(|s| self.desk.step(&self.doc, s == "redo")) {
            out.extend(self.local(op));
        }
        let at = self.desk.mine.map(|c| c.1);
        if at != self.desk.told {
            self.desk.told = at;
            out.extend(self.all(0, &Msg::Caret { who: 0, rev: 0, at }));
        }
        (self.desk.pull(&self.doc), out)
    }
    pub fn set_md(&mut self, md: bool) -> Out {
        if self.md == md {
            return vec![];
        }
        self.md = md;
        self.all(0, &Msg::Format { md })
    }
}

fn is_typing(p: &Push) -> bool {
    p.title.is_some() || p.edits.iter().all(|e| e.del.max(e.blocks.len()) <= 1)
}

pub fn check_size(len: usize, lines: usize) -> Result<(), &'static str> {
    if len > MAX_CHARS || lines > MAX_LINES { Err("La note est devenue trop longue pour écrire à deux.") } else { Ok(()) }
}

/// `from` -> `to`, reporté sur `doc` (qui a aussi changé depuis `from`).
fn rebased(from: &Doc, to: &Doc, doc: &Doc) -> Option<Op> {
    let op = between(from, to);
    let op = if from == doc { op } else { Op::cross(&between(from, doc), &op).1 };
    (!op.is_empty()).then_some(op)
}

/* ------------------------------ l'invité ------------------------------ */

pub struct Guest {
    pub doc: Doc,
    pub desk: Desk,
    pub back: Back,
    pub md: bool,
    pub ext: Option<String>,
    pub people: Vec<Person>,
    /// Nom de l'hôte, connu ici seulement (il ne se nomme pas lui-même).
    pub host_name: String,
    /// Modification envoyée, pas encore rangée par l'hôte ; puis celles faites depuis.
    sent: Option<Op>,
    wait: Option<Op>,
    seq: u64,
    /// Coupé de l'hôte : rien ne part.
    pub cut: bool,
}

impl Guest {
    /// Premier message de l'hôte.
    pub fn new(m: Msg) -> Result<Guest, &'static str> {
        const BAD: &str = "Cette note n'a pas pu être lue.";
        let Msg::Welcome { session, you, key, rev, doc, md, ext } = m else { return Err(BAD) };
        let doc = Doc::from_op(&doc).ok_or(BAD)?;
        check_size(doc.len, doc.lines.len()).map_err(|_| "Cette note est trop longue pour écrire à deux.")?;
        if session.len() > 80 || key.len() > 80 {
            return Err(BAD);
        }
        Ok(Guest { doc, desk: Desk::default(), back: Back { session, you, key, rev }, md, ext, people: vec![], host_name: String::new(), sent: None, wait: None, seq: 0, cut: false })
    }
    /// Les autres, pour l'interface.
    pub fn others(&self) -> Vec<Person> {
        self.people.iter().filter(|p| p.id != self.back.you).cloned().collect()
    }

    pub fn receive(&mut self, m: Msg) -> Result<Vec<Msg>, &'static str> {
        const BAD: &str = "La connexion a été perdue. Ta note reste chez toi.";
        match m {
            Msg::Again { seen } => {
                self.cut = false;
                // pas encore rangée par l'hôte : renvoyée, d'après la version d'avant la coupure
                Ok(match &self.sent {
                    Some(op) if self.seq > seen => vec![Msg::Edit { rev: self.back.rev, seq: self.seq, op: op.clone(), caret: None }],
                    Some(_) => vec![], // rangée : l'accusé arrive, la suite partira avec lui
                    None => self.send(),
                })
            }
            Msg::Ack { seq } => {
                if self.sent.is_none() || seq != self.seq {
                    return Err(BAD);
                }
                self.sent = None;
                self.back.rev += 1;
                Ok(self.send())
            }
            Msg::Change { who, op, caret } => {
                let (mut op, mut caret) = (op, caret);
                for mine in [&mut self.sent, &mut self.wait].into_iter().flatten() {
                    let (theirs, ours) = Op::cross(&op, mine);
                    caret = caret.map(|c| ours.map(c));
                    (op, *mine) = (theirs, ours);
                }
                if !op.valid_for(&self.doc) {
                    return Err(BAD);
                }
                let (len, lines) = op.adds();
                check_size(self.doc.len + len, self.doc.lines.len() + lines)?;
                self.doc.apply(&op);
                self.back.rev += 1;
                self.desk.remote(&op);
                if caret.is_some() {
                    self.set_caret(who, caret);
                }
                Ok(vec![])
            }
            Msg::Caret { who, at, .. } => {
                let at = at.map(|c| [&self.sent, &self.wait].into_iter().flatten().fold(c, |c, op| op.map(c)));
                self.set_caret(who, at);
                Ok(vec![])
            }
            Msg::People { mut list } => {
                list.truncate(MAX_GUESTS + 1);
                for p in &mut list {
                    p.name = if p.id == 0 { self.host_name.clone() } else { clean_name(&p.name) };
                    p.color %= COLORS;
                }
                self.desk.others.retain(|id, _| list.iter().any(|p| p.id == *id));
                self.people = list;
                Ok(vec![])
            }
            Msg::Format { md } => {
                self.md = md;
                Ok(vec![])
            }
            _ => Ok(vec![]),
        }
    }
    fn set_caret(&mut self, who: u32, at: Option<usize>) {
        match at.filter(|_| who != self.back.you && self.desk.others.len() <= MAX_GUESTS) {
            Some(c) => self.desk.others.insert(who, c.min(self.doc.len - 1)),
            None => self.desk.others.remove(&who),
        };
    }

    /// Ce qui attend part dès que l'hôte a répondu à l'envoi d'avant.
    fn send(&mut self) -> Vec<Msg> {
        if self.cut || self.sent.is_some() {
            return vec![];
        }
        let at = self.desk.mine.map(|c| c.1);
        let rev = self.back.rev;
        if let Some(op) = self.wait.take() {
            self.seq += 1;
            self.desk.told = at;
            self.sent = Some(op.clone());
            return vec![Msg::Edit { rev, seq: self.seq, op, caret: at }];
        }
        if at == self.desk.told {
            return vec![];
        }
        self.desk.told = at;
        vec![Msg::Caret { who: self.back.you, rev, at }]
    }
    fn local(&mut self, op: Op) {
        self.doc.apply(&op);
        self.wait = Some(match self.wait.take() {
            Some(w) => w.then(&op),
            None => op,
        });
    }
    pub fn outside(&mut self, from: &Doc, to: &Doc) -> Vec<Msg> {
        let Some(op) = rebased(from, to, &self.doc) else { return vec![] };
        self.desk.remote(&op);
        self.local(op);
        self.send()
    }
    pub fn attach(&mut self, base: Doc) {
        self.desk.attach(base, &self.doc);
    }
    pub fn sync(&mut self, p: &Push, now: i64) -> (Pull, Vec<Msg>) {
        let op = self.desk.push(p);
        if !op.is_empty() {
            self.desk.made(&op, &self.doc, now, is_typing(p));
            self.local(op);
        }
        if let Some(op) = p.step.as_ref().and_then(|s| self.desk.step(&self.doc, s == "redo")) {
            self.local(op);
        }
        let out = self.send();
        (self.desk.pull(&self.doc), out)
    }
    /// Tout ce qui a été écrit ici est chez l'hôte.
    pub fn settled(&self) -> bool {
        self.sent.is_none() && self.wait.is_none()
    }
}

#[cfg(test)]
impl Host {
    pub fn desk_others(&self) -> Vec<(u32, Spot)> {
        self.desk.others.iter().map(|(w, p)| (*w, self.doc.spot(*p))).collect()
    }
}

#[cfg(test)]
impl Desk {
    pub fn test_pull(&mut self, op: Op, doc: &Doc) -> Pull {
        self.pending = op;
        self.pull(doc)
    }
}
