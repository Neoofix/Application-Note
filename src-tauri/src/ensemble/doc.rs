//! Le texte partagé : une suite de caractères et de fins de ligne, chacun avec sa mise en forme,
//! et les modifications (`Op`) qu'on peut appliquer, enchaîner, annuler et croiser.
//!
//! La première ligne est le titre. Une cellule de tableau est une ligne `cell` (`Mark` : début de
//! tableau, début de rangée, suite), une image une ligne vide `img`. La toute dernière fin de ligne
//! n'est jamais effacée et rien n'est écrit après elle.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use similar::{capture_diff_slices_deadline, Algorithm, DiffTag};

use crate::txt::{Align, Block, Kind, Run};

/// Mise en forme d'un caractère (B à Link) ou d'une ligne (Kind à Head).
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Key {
    B,
    I,
    U,
    Color,
    Size,
    Font,
    Link,
    Kind,
    Align,
    Src,
    Lock,
    /// Tâche : « 1 » cochée, « / » en cours.
    State,
    Img,
    Width,
    Alt,
    /// Cellule : « t » ouvre un tableau, « r » une rangée ; rien : suite de la rangée.
    Mark,
    /// Première cellule d'un tableau dont la première rangée est un en-tête.
    Head,
}

impl Key {
    fn of_line(self) -> bool {
        self >= Key::Kind
    }
}

pub type Attrs = BTreeMap<Key, String>;
/// Changement de mise en forme : nouvelle valeur, ou `None` pour l'enlever.
pub type Patch = BTreeMap<Key, Option<String>>;

fn patched(a: &Attrs, p: &Patch, newline: bool) -> Attrs {
    let mut a = a.clone();
    for (k, v) in p.iter().filter(|(k, _)| k.of_line() == newline) {
        match v {
            Some(v) => a.insert(*k, v.clone()),
            None => a.remove(k),
        };
    }
    a
}

/// Ce qui change de `a` à `b`.
fn patch_between(a: &Attrs, b: &Attrs) -> Patch {
    let mut p: Patch = b.iter().filter(|(k, v)| a.get(k) != Some(v)).map(|(k, v)| (*k, Some(v.clone()))).collect();
    p.extend(a.keys().filter(|k| !b.contains_key(k)).map(|k| (*k, None)));
    p
}

fn chars(s: &str) -> usize {
    s.chars().count()
}

/// Coupe après `n` caractères.
fn cut(s: &str, n: usize) -> (&str, &str) {
    s.split_at(s.char_indices().nth(n).map_or(s.len(), |(i, _)| i))
}

/* ------------------------------ modifications ------------------------------ */

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Part {
    /// Avance de n caractères (en changeant leur mise en forme).
    #[serde(rename = "k")]
    Keep(usize, #[serde(default, skip_serializing_if = "BTreeMap::is_empty")] Patch),
    #[serde(rename = "d")]
    Del(usize),
    /// Texte sans retour à la ligne, ou un seul « \n ».
    #[serde(rename = "a")]
    Add(String, Attrs),
}

impl Part {
    fn len(&self) -> usize {
        match self {
            Part::Keep(n, _) | Part::Del(n) => *n,
            Part::Add(t, _) => chars(t),
        }
    }
    fn split(self, n: usize) -> (Part, Option<Part>) {
        if n >= self.len() {
            return (self, None);
        }
        match self {
            Part::Keep(m, p) => (Part::Keep(n, p.clone()), Some(Part::Keep(m - n, p))),
            Part::Del(m) => (Part::Del(n), Some(Part::Del(m - n))),
            Part::Add(t, a) => {
                let (x, y) = cut(&t, n);
                (Part::Add(x.into(), a.clone()), Some(Part::Add(y.into(), a)))
            }
        }
    }
}

/// Une modification. Ce qui suit la dernière partie ne change pas.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Op(pub Vec<Part>);

impl Op {
    pub fn push(&mut self, p: Part) {
        if p.len() == 0 {
            return;
        }
        match (self.0.last_mut(), p) {
            (Some(Part::Keep(n, a)), Part::Keep(m, b)) if *a == b => *n += m,
            (Some(Part::Del(n)), Part::Del(m)) => *n += m,
            (Some(Part::Add(t, a)), Part::Add(u, b)) if *a == b && t != "\n" && u != "\n" => t.push_str(&u),
            (_, p) => self.0.push(p),
        }
    }
    pub fn keep(&mut self, n: usize) {
        self.push(Part::Keep(n, Patch::new()));
    }
    fn trim(mut self) -> Op {
        while matches!(self.0.last(), Some(Part::Keep(_, p)) if p.is_empty()) {
            self.0.pop();
        }
        self
    }
    pub fn is_empty(&self) -> bool {
        self.0.iter().all(|p| matches!(p, Part::Keep(_, a) if a.is_empty()))
    }

    /// Modification reçue d'ailleurs : valable pour ce texte ? Le titre et la dernière ligne gardent
    /// leur fin de ligne, rien n'est écrit après la fin.
    pub fn valid_for(&self, doc: &Doc) -> bool {
        let title = doc.lines[0].len;
        let mut pos = 0usize;
        for p in &self.0 {
            match p {
                Part::Add(t, a) => {
                    let newline = t.contains('\n');
                    if pos >= doc.len || t.is_empty() || (newline && t != "\n") || t.contains('\r') || a.iter().any(|(k, v)| k.of_line() != newline || v.len() > 4000) {
                        return false;
                    }
                }
                Part::Keep(0, _) | Part::Del(0) => return false,
                Part::Keep(n, a) => {
                    let Some(e) = pos.checked_add(*n).filter(|e| *e <= doc.len) else { return false };
                    if a.values().flatten().any(|v| v.len() > 4000) {
                        return false;
                    }
                    pos = e;
                }
                Part::Del(n) => {
                    let Some(e) = pos.checked_add(*n).filter(|e| *e < doc.len) else { return false };
                    if (pos..e).contains(&title) {
                        return false;
                    }
                    pos = e;
                }
            }
        }
        true
    }

    /// Une position suivie à travers cette modification ; un texte ajouté juste là passe après elle.
    pub fn map(&self, pos: usize) -> usize {
        let (mut old, mut new) = (0, 0);
        for p in &self.0 {
            match p {
                Part::Keep(n, _) => {
                    if pos < old + n {
                        break;
                    }
                    old += n;
                    new += n;
                }
                Part::Del(n) => {
                    if pos < old + n {
                        return new;
                    }
                    old += n;
                }
                Part::Add(..) if pos <= old => return new,
                Part::Add(t, _) => new += chars(t),
            }
        }
        new + (pos - old)
    }

    /// Premier endroit modifié.
    pub fn start(&self) -> usize {
        self.0.iter().map_while(|p| if let Part::Keep(n, a) = p { a.is_empty().then_some(*n) } else { None }).sum()
    }
    /// Fin du dernier endroit modifié (dans le texte d'après).
    pub fn end(&self) -> usize {
        let (mut new, mut last) = (0, 0);
        for p in &self.0 {
            match p {
                Part::Keep(n, a) => {
                    new += n;
                    if !a.is_empty() {
                        last = new;
                    }
                }
                Part::Del(_) => last = new,
                Part::Add(t, _) => {
                    new += chars(t);
                    last = new;
                }
            }
        }
        last
    }

    /// Caractères et lignes ajoutés.
    pub fn adds(&self) -> (usize, usize) {
        self.0.iter().fold((0, 0), |(n, l), p| match p {
            Part::Add(t, _) => (n + chars(t), l + usize::from(t == "\n")),
            _ => (n, l),
        })
    }
    /// Place prise en mémoire, à peu près.
    pub fn weight(&self) -> usize {
        self.0.iter().map(|p| 64 + if let Part::Add(t, _) = p { t.len() } else { 0 }).sum()
    }

    /// Images (clés) ajoutées par cette modification.
    pub fn images(&self) -> impl Iterator<Item = &String> {
        self.0.iter().filter_map(|p| match p {
            Part::Add(_, a) => a.get(&Key::Img),
            Part::Keep(_, a) => a.get(&Key::Img).and_then(Option::as_ref),
            Part::Del(_) => None,
        })
    }

    /// `self` puis `next`, en une seule modification.
    pub fn then(&self, next: &Op) -> Op {
        let mut out = Op::default();
        let (mut a, mut b) = (Feed::new(self), Feed::new(next));
        loop {
            if let Some(Part::Del(_)) = a.peek() {
                out.push(a.take(usize::MAX));
                continue;
            }
            if let Some(Part::Add(..)) = b.peek() {
                out.push(b.take(usize::MAX));
                continue;
            }
            let n = match (a.peek(), b.peek()) {
                (None, None) => return out.trim(),
                (Some(x), Some(y)) => x.len().min(y.len()),
                (Some(x), None) => x.len(),
                (None, Some(y)) => y.len(),
            };
            let x = a.take(n);
            match (x, b.take(n)) {
                (Part::Keep(..), Part::Del(n)) => out.push(Part::Del(n)),
                (Part::Add(..), Part::Del(_)) => {}
                (Part::Keep(n, mut p), Part::Keep(_, q)) => {
                    p.extend(q);
                    out.push(Part::Keep(n, p));
                }
                (Part::Add(t, at), Part::Keep(_, q)) => {
                    let at = patched(&at, &q, t == "\n");
                    out.push(Part::Add(t, at));
                }
                _ => unreachable!(),
            }
        }
    }

    /// Deux modifications du même texte : rend (a', b') tels que « a puis b' » = « b puis a' ».
    /// Au même endroit, ce que `a` ajoute passe avant ; même réglage changé des deux côtés : `b` gagne.
    pub fn cross(a: &Op, b: &Op) -> (Op, Op) {
        let (mut a2, mut b2) = (Op::default(), Op::default());
        let (mut a, mut b) = (Feed::new(a), Feed::new(b));
        loop {
            if let Some(Part::Add(..)) = a.peek() {
                let p = a.take(usize::MAX);
                b2.keep(p.len());
                a2.push(p);
                continue;
            }
            if let Some(Part::Add(..)) = b.peek() {
                let p = b.take(usize::MAX);
                a2.keep(p.len());
                b2.push(p);
                continue;
            }
            let n = match (a.peek(), b.peek()) {
                (None, None) => return (a2.trim(), b2.trim()),
                (Some(x), Some(y)) => x.len().min(y.len()),
                (Some(x), None) => x.len(),
                (None, Some(y)) => y.len(),
            };
            match (a.take(n), b.take(n)) {
                (Part::Keep(_, mut p), Part::Keep(_, q)) => {
                    p.retain(|k, _| !q.contains_key(k));
                    a2.push(Part::Keep(n, p));
                    b2.push(Part::Keep(n, q));
                }
                (Part::Del(_), Part::Keep(..)) => a2.push(Part::Del(n)),
                (Part::Keep(..), Part::Del(_)) => b2.push(Part::Del(n)),
                (Part::Del(_), Part::Del(_)) => {}
                _ => unreachable!(),
            }
        }
    }

    /// La modification qui remet `before` comme il était.
    pub fn inverse(&self, before: &Doc) -> Op {
        let mut out = Op::default();
        let mut walk = Walk::new(before);
        for p in &self.0 {
            match p {
                Part::Keep(n, a) if a.is_empty() => {
                    walk.skip(*n);
                    out.keep(*n);
                }
                Part::Keep(n, a) => walk.read(*n, |t, old| {
                    let line = t == "\n";
                    let back = a.keys().filter(|k| k.of_line() == line).map(|k| (*k, old.get(k).cloned())).collect();
                    out.push(Part::Keep(chars(t), back));
                }),
                Part::Del(n) => walk.read(*n, |t, old| out.push(Part::Add(t.into(), old.clone()))),
                Part::Add(t, _) => out.push(Part::Del(chars(t))),
            }
        }
        out.trim()
    }
}

/// Lit les parties d'une modification par morceaux ; une fois finie, elle « avance » sans fin.
struct Feed<'a> {
    rest: std::slice::Iter<'a, Part>,
    head: Option<Part>,
}

impl<'a> Feed<'a> {
    fn new(op: &'a Op) -> Self {
        let mut rest = op.0.iter();
        let head = rest.next().cloned();
        Feed { rest, head }
    }
    fn peek(&self) -> Option<&Part> {
        self.head.as_ref()
    }
    fn take(&mut self, n: usize) -> Part {
        let Some(p) = self.head.take() else { return Part::Keep(n, Patch::new()) };
        let (x, rest) = p.split(n);
        self.head = rest.or_else(|| self.rest.next().cloned());
        x
    }
}

/* ------------------------------ texte ------------------------------ */

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Line {
    pub runs: Vec<(String, Attrs)>,
    /// Caractères de la ligne, sans sa fin.
    pub len: usize,
    pub end: Attrs,
}

impl Line {
    fn push(&mut self, t: &str, a: &Attrs) {
        if t.is_empty() {
            return;
        }
        self.len += chars(t);
        match self.runs.last_mut() {
            Some((u, b)) if b == a => u.push_str(t),
            _ => self.runs.push((t.into(), a.clone())),
        }
    }
    pub fn text(&self) -> String {
        self.runs.iter().map(|(t, _)| t.as_str()).collect()
    }
    fn is_cell(&self) -> bool {
        self.end.get(&Key::Kind).is_some_and(|k| k == "cell")
    }
    fn mark(&self, m: &str) -> bool {
        self.end.get(&Key::Mark).is_some_and(|x| x == m)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Doc {
    pub lines: Vec<Line>,
    /// Caractères, fins de ligne comprises.
    pub len: usize,
}

/// Parcourt un texte sans le modifier.
struct Walk<'a> {
    doc: &'a Doc,
    line: usize,
    run: usize,
    /// Caractères déjà lus dans la ligne, et octets dans le morceau.
    col: usize,
    byte: usize,
}

impl<'a> Walk<'a> {
    fn new(doc: &'a Doc) -> Self {
        Walk { doc, line: 0, run: 0, col: 0, byte: 0 }
    }
    fn next_line(&mut self) {
        (self.line, self.run, self.col, self.byte) = (self.line + 1, 0, 0, 0);
    }
    fn skip(&mut self, mut n: usize) {
        while n > 0 && self.line < self.doc.lines.len() {
            let left = self.doc.lines[self.line].len + 1 - self.col;
            if n >= left {
                n -= left;
                self.next_line();
            } else {
                return self.read(n, |_, _| {});
            }
        }
    }
    fn read(&mut self, mut n: usize, mut each: impl FnMut(&str, &Attrs)) {
        while n > 0 && self.line < self.doc.lines.len() {
            let line = &self.doc.lines[self.line];
            let Some((t, a)) = line.runs.get(self.run) else {
                each("\n", &line.end);
                n -= 1;
                self.next_line();
                continue;
            };
            let (piece, rest) = cut(&t[self.byte..], n);
            let k = chars(piece);
            each(piece, a);
            n -= k;
            self.col += k;
            self.byte += piece.len();
            if rest.is_empty() {
                (self.run, self.byte) = (self.run + 1, 0);
            }
        }
    }
}

impl Doc {
    pub fn new(lines: Vec<Line>) -> Doc {
        let len = lines.iter().map(|l| l.len + 1).sum();
        Doc { lines, len }
    }
    pub fn from_note(title: &str, blocks: &[Block]) -> Doc {
        let mut lines = vec![title_line(title)];
        lines.extend(lines_of(blocks));
        if lines.len() < 2 {
            lines.push(Line::default());
        }
        Doc::new(lines)
    }
    pub fn title(&self) -> String {
        self.lines[0].text()
    }
    pub fn blocks(&self) -> Vec<Block> {
        blocks_of(&self.lines[1..])
    }

    /// Le texte entier, comme une modification d'un texte vide (envoi à un invité).
    pub fn as_op(&self) -> Op {
        let mut op = Op::default();
        Walk::new(self).read(self.len, |t, a| op.push(Part::Add(t.into(), a.clone())));
        op
    }
    /// L'inverse de `as_op` ; `None` si ce qui est reçu n'est pas une note.
    pub fn from_op(op: &Op) -> Option<Doc> {
        let mut doc = Doc { lines: vec![], len: 0 };
        let mut line = Line::default();
        for p in &op.0 {
            let Part::Add(t, a) = p else { return None };
            let newline = t == "\n";
            if (t.contains('\n') && !newline) || a.iter().any(|(k, v)| k.of_line() != newline || v.len() > 4000) {
                return None;
            }
            if newline {
                line.end = a.clone();
                doc.lines.push(std::mem::take(&mut line));
            } else {
                line.push(t, a);
            }
        }
        doc.len = doc.lines.iter().map(|l| l.len + 1).sum();
        (doc.lines.len() >= 2 && line.len == 0).then_some(doc)
    }

    /// Applique une modification faite pour ce texte (voir `valid_for`).
    pub fn apply(&mut self, op: &Op) {
        let mut out: Vec<Line> = Vec::with_capacity(self.lines.len() + 4);
        let mut cur = Line::default();
        // ligne en train d'être lue, et ce qu'il en reste
        let mut lines = std::mem::take(&mut self.lines).into_iter().peekable();
        let mut left: Option<(std::vec::IntoIter<(String, Attrs)>, Option<(String, Attrs)>, Attrs)> = None;
        for p in &op.0 {
            if let Part::Add(t, a) = p {
                if t == "\n" {
                    cur.end = a.clone();
                    out.push(std::mem::take(&mut cur));
                } else {
                    cur.push(t, a);
                }
                continue;
            }
            let (mut n, patch) = match p {
                Part::Keep(n, a) => (*n, Some(a)),
                _ => (p.len(), None),
            };
            while n > 0 {
                if left.is_none() {
                    let Some(next) = lines.peek() else { break };
                    // lignes entières : reprises telles quelles
                    if n > next.len && cur.len == 0 && patch.is_none_or(|a| a.is_empty()) {
                        n -= next.len + 1;
                        let line = lines.next().unwrap();
                        if patch.is_some() {
                            out.push(line);
                        }
                        continue;
                    }
                    let line = lines.next().unwrap();
                    left = Some((line.runs.into_iter(), None, line.end));
                }
                let (runs, head, end) = left.as_mut().unwrap();
                match head.take().or_else(|| runs.next()) {
                    Some((t, a)) => {
                        let (x, y) = cut(&t, n);
                        n -= chars(x);
                        if let Some(p) = patch {
                            if p.is_empty() { cur.push(x, &a) } else { cur.push(x, &patched(&a, p, false)) }
                        }
                        if !y.is_empty() {
                            *head = Some((y.to_string(), a));
                        }
                    }
                    None => {
                        n -= 1;
                        if let Some(p) = patch {
                            cur.end = patched(end, p, true);
                            out.push(std::mem::take(&mut cur));
                        }
                        left = None;
                    }
                }
            }
        }
        if let Some((runs, head, end)) = left {
            for (t, a) in head.into_iter().chain(runs) {
                cur.push(&t, &a);
            }
            cur.end = end;
            out.push(cur);
        } else if cur.len > 0 {
            // fin de la ligne précédente effacée : la suivante s'y colle
            if let Some(line) = lines.next() {
                for (t, a) in &line.runs {
                    cur.push(t, a);
                }
                cur.end = line.end;
                out.push(cur);
            }
        }
        out.extend(lines);
        *self = Doc::new(out);
    }

    /// Position -> (ligne, colonne).
    pub fn at(&self, pos: usize) -> (usize, usize) {
        let mut left = pos.min(self.len - 1);
        for (i, l) in self.lines.iter().enumerate() {
            if left <= l.len {
                return (i, left);
            }
            left -= l.len + 1;
        }
        (self.lines.len() - 1, 0)
    }
    pub fn start_of(&self, line: usize) -> usize {
        self.lines[..line].iter().map(|l| l.len + 1).sum()
    }
    /// La ligne ouvre-t-elle un bloc (tout, sauf les cellules d'un tableau après la première) ?
    pub fn opens_block(&self, i: usize) -> bool {
        let l = &self.lines[i];
        i <= 1 || !l.is_cell() || l.mark("t") || !self.lines[i - 1].is_cell()
    }
    /// La cellule `i` devient la première d'un tableau.
    pub fn open_table(&self, i: usize) -> Op {
        let mut op = Op::default();
        op.keep(self.start_of(i) + self.lines[i].len);
        op.push(Part::Keep(1, Patch::from([(Key::Mark, Some("t".into()))])));
        op
    }
    /// Lignes [de, à[ des blocs [at, at + n[ (la première ligne est le titre).
    pub fn block_lines(&self, at: usize, n: usize) -> (usize, usize) {
        let mut starts = (1..self.lines.len()).filter(|&i| self.opens_block(i)).skip(at);
        let from = starts.next().unwrap_or(self.lines.len());
        let to = if n == 0 { from } else { starts.nth(n - 1).unwrap_or(self.lines.len()) };
        (from, to)
    }

    /// La modification qui remplace les lignes [de, à[ par `new`. `caret` : curseur dans `new`
    /// (en caractères) juste après la frappe, pour savoir quel « a » de « aaa » vient d'être tapé.
    pub fn replace(&self, from: usize, to: usize, mut new: Vec<Line>, caret: Option<usize>) -> Op {
        let (mut from, to) = (from.min(self.lines.len()), to.min(self.lines.len()));
        let mut shift = 0;
        // à la fin : la ligne d'avant est reprise, la dernière fin de ligne ne bouge jamais
        if to == self.lines.len() && (from == to || new.is_empty()) && from > 1 {
            from -= 1;
            shift = self.lines[from].len + 1;
            new.insert(0, self.lines[from].clone());
        } else if to == self.lines.len() && new.is_empty() {
            new.push(Line::default());
        }
        let mut op = Op::default();
        op.keep(self.start_of(from));
        diff(&self.lines[from..to], &new, caret.map(|c| c + shift), &mut op);
        op.trim()
    }
}

/* ------------------------------ différences ------------------------------ */

fn flat(lines: &[Line]) -> Vec<(char, &Attrs)> {
    lines.iter().flat_map(|l| l.runs.iter().flat_map(|(t, a)| t.chars().map(move |c| (c, a))).chain([('\n', &l.end)])).collect()
}

/// Mots, espaces et signes : on ne compare pas lettre à lettre deux textes sans rapport.
fn tokens<'a>(s: &[(char, &'a Attrs)]) -> Vec<(String, Option<&'a String>)> {
    let mut out: Vec<(String, Option<&String>)> = vec![];
    let mut word = false;
    for (c, a) in s {
        if c.is_alphanumeric() && word {
            out.last_mut().unwrap().0.push(*c);
        } else {
            out.push((c.to_string(), if *c == '\n' { a.get(&Key::Kind) } else { None }));
        }
        word = c.is_alphanumeric();
    }
    out
}

fn diff(old: &[Line], new: &[Line], caret: Option<usize>, op: &mut Op) {
    let (o, n) = (flat(old), flat(new));
    let max = o.len().min(n.len());
    let same = |i: usize, j: usize| o[i].0 == n[j].0;
    let tail = |from: usize, to: usize| (from..to).take_while(|k| same(o.len() - 1 - k, n.len() - 1 - k)).count() + from;
    // d'abord ce qui suit le curseur, puis le début, puis le reste de la fin
    let end = caret.map_or(1, |c| n.len().saturating_sub(c).max(1)).min(max);
    let mut suffix = tail(0, end);
    let prefix = (0..max - suffix).take_while(|&k| same(k, k)).count();
    if suffix == end {
        suffix = tail(suffix, max - prefix);
    }
    let kept = |op: &mut Op, i: usize, j: usize, len: usize| {
        for k in 0..len {
            let (a, b) = (o[i + k].1, n[j + k].1);
            op.push(Part::Keep(1, if std::ptr::eq(a, b) || a == b { Patch::new() } else { patch_between(a, b) }));
        }
    };
    let added = |op: &mut Op, j: usize, len: usize| {
        for (c, a) in &n[j..j + len] {
            op.push(Part::Add(c.to_string(), (*a).clone()));
        }
    };
    kept(op, 0, 0, prefix);
    let (mo, mn) = (&o[prefix..o.len() - suffix], &n[prefix..n.len() - suffix]);
    if mo.is_empty() || mn.is_empty() {
        added(op, prefix, mn.len());
        op.push(Part::Del(mo.len()));
    } else {
        let (to, tn) = (tokens(mo), tokens(mn));
        let limit = std::time::Instant::now() + std::time::Duration::from_millis(150);
        let (mut i, mut j) = (prefix, prefix);
        for d in capture_diff_slices_deadline(Algorithm::Myers, &to, &tn, Some(limit)) {
            let count = |t: &[(String, Option<&String>)]| t.iter().map(|x| chars(&x.0)).sum::<usize>();
            let (lo, ln) = (count(&to[d.old_range()]), count(&tn[d.new_range()]));
            if d.tag() == DiffTag::Equal {
                kept(op, i, j, lo);
            } else {
                added(op, j, ln);
                op.push(Part::Del(lo));
            }
            i += lo;
            j += ln;
        }
    }
    kept(op, o.len() - suffix, n.len() - suffix, suffix);
}

/* ------------------------------ blocs <-> lignes ------------------------------ */

pub fn title_line(title: &str) -> Line {
    let mut l = Line::default();
    l.push(&title.replace(['\r', '\n'], " "), &Attrs::new());
    l
}

fn put_runs(line: &mut Line, runs: &[Run]) {
    for r in runs {
        let mut a = Attrs::new();
        for (k, on) in [(Key::B, r.b), (Key::I, r.i), (Key::U, r.u)] {
            if on {
                a.insert(k, "1".into());
            }
        }
        a.extend(r.color.clone().map(|v| (Key::Color, v)));
        a.extend(r.size.map(|v| (Key::Size, v.to_string())));
        a.extend(r.font.clone().map(|v| (Key::Font, v)));
        a.extend(r.link.clone().map(|v| (Key::Link, v)));
        if r.text.contains(['\r', '\n']) {
            line.push(&r.text.replace("\r\n", " ").replace(['\r', '\n'], " "), &a);
        } else {
            line.push(&r.text, &a);
        }
    }
}

/// Une ligne par bloc ; un tableau en donne une par cellule.
pub fn lines_of(blocks: &[Block]) -> Vec<Line> {
    let mut out = Vec::with_capacity(blocks.len());
    for b in blocks {
        let mut end = Attrs::new();
        let mut set = |k: Key, v: Option<String>| {
            if let Some(v) = v.filter(|v| !v.is_empty()) {
                end.insert(k, v);
            }
        };
        set(Key::Kind, match b.kind {
            Kind::P => None,
            Kind::Ul => Some("ul".into()),
            Kind::Ol => Some("ol".into()),
            Kind::Task => Some("task".into()),
            Kind::Img => Some("img".into()),
            Kind::Table => Some("cell".into()),
        });
        set(Key::Align, match b.align {
            Align::Left => None,
            Align::Center => Some("center".into()),
            Align::Right => Some("right".into()),
        });
        set(Key::Src, b.src.clone());
        set(Key::Lock, b.lock.then(|| "1".into()));
        set(Key::State, if b.checked { Some("1".into()) } else { b.doing.then(|| "/".into()) });
        set(Key::Img, b.img.clone());
        set(Key::Width, b.width.map(|w| w.to_string()));
        set(Key::Alt, b.alt.clone());
        if b.kind == Kind::Table && b.rows.iter().any(|r| !r.is_empty()) {
            for (ri, row) in b.rows.iter().filter(|r| !r.is_empty()).enumerate() {
                for (ci, cell) in row.iter().enumerate() {
                    let mut l = Line::default();
                    put_runs(&mut l, cell);
                    if ri + ci == 0 {
                        l.end = end.clone();
                        l.end.insert(Key::Mark, "t".into());
                        if b.header {
                            l.end.insert(Key::Head, "1".into());
                        }
                    } else {
                        l.end.insert(Key::Kind, "cell".into());
                        if ci == 0 {
                            l.end.insert(Key::Mark, "r".into());
                        }
                    }
                    out.push(l);
                }
            }
            continue;
        }
        if b.kind == Kind::Table {
            end.clear();
        }
        let mut l = Line { end, ..Default::default() };
        put_runs(&mut l, &b.runs);
        out.push(l);
    }
    out
}

fn runs_of(l: &Line) -> Vec<Run> {
    l.runs
        .iter()
        .map(|(t, a)| Run {
            text: t.clone(),
            b: a.contains_key(&Key::B),
            i: a.contains_key(&Key::I),
            u: a.contains_key(&Key::U),
            color: a.get(&Key::Color).cloned(),
            size: a.get(&Key::Size).and_then(|v| v.parse().ok()),
            font: a.get(&Key::Font).cloned(),
            link: a.get(&Key::Link).cloned(),
        })
        .collect()
}

/// L'inverse de `lines_of`. Une ligne donne un bloc, des cellules qui se suivent un tableau.
pub fn blocks_of(lines: &[Line]) -> Vec<Block> {
    let mut out: Vec<Block> = Vec::with_capacity(lines.len());
    let mut in_table = false;
    for l in lines {
        let get = |k: Key| l.end.get(&k).cloned();
        let mut b = Block { runs: runs_of(l), src: get(Key::Src), ..Default::default() };
        b.align = match get(Key::Align).as_deref() {
            Some("center") => Align::Center,
            Some("right") => Align::Right,
            _ => Align::Left,
        };
        if l.is_cell() {
            if !in_table || l.mark("t") {
                out.push(Block { kind: Kind::Table, rows: vec![vec![std::mem::take(&mut b.runs)]], header: l.end.contains_key(&Key::Head), ..b });
            } else {
                let rows = &mut out.last_mut().unwrap().rows;
                if l.mark("r") {
                    rows.push(vec![b.runs]);
                } else {
                    rows.last_mut().unwrap().push(b.runs);
                }
            }
            in_table = true;
            continue;
        }
        in_table = false;
        b.lock = l.end.contains_key(&Key::Lock);
        match get(Key::Kind).as_deref() {
            Some("ul") => b.kind = Kind::Ul,
            Some("ol") => b.kind = Kind::Ol,
            Some("task") => {
                b.kind = Kind::Task;
                let state = get(Key::State);
                b.checked = state.as_deref() == Some("1");
                b.doing = state.as_deref() == Some("/");
            }
            // du texte arrivé sur la ligne d'une image : c'est lui qu'on garde
            Some("img") if l.len == 0 => {
                b.kind = Kind::Img;
                b.img = get(Key::Img);
                b.width = get(Key::Width).and_then(|v| v.parse().ok());
                b.alt = get(Key::Alt);
            }
            Some("img") => b.src = None,
            _ => {}
        }
        if l.len > 0 && b.src.as_deref() == Some("md:hr") {
            b.src = None;
            b.lock = false;
        }
        out.push(b);
    }
    out
}
