//! Beaucoup de hasard : à la fin, tout le monde doit avoir exactement la même note.

use std::collections::VecDeque;

use super::doc::*;
use super::moteur::*;
use crate::txt::{sanitize_blocks, Align, Block, Kind, Run};

/// Petit hasard reproductible.
struct Rng(u64);
impl Rng {
    fn n(&mut self, max: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % max.max(1) as u64) as usize
    }
    fn one_in(&mut self, n: usize) -> bool {
        self.n(n) == 0
    }
}

fn p(t: &str) -> Block {
    Block { runs: if t.is_empty() { vec![] } else { vec![Run { text: t.into(), ..Default::default() }] }, ..Default::default() }
}
fn word(r: &mut Rng) -> String {
    ["a", "é", "bon", "jour ", " ", "😀", "x", "aa", "Ça va", "l'été "][r.n(10)].into()
}
fn runs(r: &mut Rng) -> Vec<Run> {
    let mut out: Vec<Run> = vec![];
    for _ in 0..r.n(4) {
        let run = Run {
            text: word(r),
            b: r.one_in(4),
            i: r.one_in(6),
            u: r.one_in(8),
            color: r.one_in(6).then(|| "#ff5d5d".into()),
            size: r.one_in(6).then_some(26),
            font: r.one_in(9).then(|| "Georgia".into()),
            link: r.one_in(9).then(|| "https://exemple.fr".into()),
        };
        match out.last_mut() {
            Some(l) if l.same_style(&run) => l.text.push_str(&run.text),
            _ => out.push(run),
        }
    }
    out
}
fn block(r: &mut Rng) -> Block {
    let mut b = Block { runs: runs(r), ..Default::default() };
    match r.n(12) {
        0 | 1 => b.kind = Kind::Ul,
        2 => b.kind = Kind::Ol,
        3 | 4 => {
            b.kind = Kind::Task;
            b.checked = r.one_in(2);
            b.doing = !b.checked && r.one_in(2);
        }
        5 => {
            let cols = 1 + r.n(3);
            b = Block { kind: Kind::Table, header: r.one_in(2), rows: (0..1 + r.n(3)).map(|_| (0..cols).map(|_| runs(r)).collect()).collect(), ..Default::default() };
        }
        6 => b = Block { kind: Kind::Img, img: Some(format!("photo-{}.png", r.n(4))), width: r.one_in(2).then_some(200), ..Default::default() },
        7 => b.align = Align::Center,
        8 => b.src = Some("md:quote".into()),
        _ => {}
    }
    b
}

/// Ce que l'interface affiche, et comment elle le change.
#[derive(Clone)]
struct Ed {
    title: String,
    blocks: Vec<Block>,
    seen: (String, Vec<Block>),
    ack: u64,
    spot: Option<[Spot; 2]>,
}
impl Ed {
    fn new(d: &Doc) -> Ed {
        let (title, blocks) = (d.title(), d.blocks());
        Ed { seen: (title.clone(), blocks.clone()), title, blocks, ack: 0, spot: None }
    }
    /// Une modification au hasard, comme quelqu'un qui écrit.
    fn edit(&mut self, r: &mut Rng) {
        let i = r.n(self.blocks.len());
        match r.n(16) {
            0 => self.title.push_str(&word(r)),
            1 => self.blocks.insert(i, block(r)),
            2 if self.blocks.len() > 1 => {
                self.blocks.remove(i);
            }
            3 => self.blocks[i] = block(r),
            4 if i + 1 < self.blocks.len() && self.blocks[i].kind != Kind::Table && self.blocks[i + 1].kind != Kind::Table && self.blocks[i].kind != Kind::Img && self.blocks[i + 1].kind != Kind::Img => {
                // deux lignes collées
                let b = self.blocks.remove(i + 1);
                self.blocks[i].runs.extend(b.runs);
            }
            5 if !matches!(self.blocks[i].kind, Kind::Table | Kind::Img) => {
                // Entrée
                let mut b = self.blocks[i].clone();
                b.runs = runs(r);
                self.blocks.insert(i + 1, b);
            }
            6 => {
                let b = block(r);
                if !matches!(self.blocks[i].kind, Kind::Table | Kind::Img) && !matches!(b.kind, Kind::Table | Kind::Img) {
                    self.blocks[i] = Block { runs: std::mem::take(&mut self.blocks[i].runs), ..b };
                }
            }
            7 => {
                let b = &mut self.blocks[i];
                if b.kind == Kind::Table {
                    let at = r.n(b.rows.len() + 1);
                    let cols = b.rows[0].len();
                    if r.one_in(2) || b.rows.len() < 2 { b.rows.insert(at, vec![runs(r); cols]) } else { b.rows.remove(at.min(b.rows.len() - 1)); }
                }
            }
            8 => {
                let b = &mut self.blocks[i];
                if b.kind == Kind::Table {
                    let add = r.one_in(2) || b.rows[0].len() < 2;
                    for row in &mut b.rows {
                        if add { row.push(runs(r)) } else { row.pop(); }
                    }
                    b.rows.retain(|x| !x.is_empty());
                    if b.rows.is_empty() { *b = p(""); }
                }
            }
            _ => {
                // frappe : une lettre ajoutée ou retirée quelque part dans la ligne
                let b = &mut self.blocks[i];
                let (mut cell, mut rc) = (None, (0, 0));
                if b.kind == Kind::Table {
                    rc = (r.n(b.rows.len()), 0);
                    rc.1 = r.n(b.rows[rc.0].len());
                    if !b.rows[rc.0].is_empty() { cell = Some(&mut b.rows[rc.0][rc.1]); }
                } else if b.kind != Kind::Img {
                    cell = Some(&mut b.runs);
                }
                let Some(cell) = cell else { return };
                if cell.is_empty() {
                    cell.push(Run { text: "z".into(), ..Default::default() });
                    return;
                }
                let k = r.n(cell.len());
                let n = cell[k].text.chars().count();
                let c = r.n(n + 1);
                let byte = |s: &str, c: usize| s.char_indices().nth(c).map_or(s.len(), |x| x.0);
                let at = byte(&cell[k].text, c);
                if r.one_in(3) && c > 0 {
                    let from = byte(&cell[k].text, c - 1);
                    cell[k].text.replace_range(from..at, "");
                } else {
                    cell[k].text.insert_str(at, &word(r));
                }
                cell.retain(|r| !r.text.is_empty());
                let s = Spot { b: i as i64, r: rc.0, c: rc.1, o: r.n(8) };
                self.spot = Some([s, s]);
            }
        }
    }
    fn push(&mut self) -> Push {
        let (a, b) = (&self.seen.1, &self.blocks);
        let max = a.len().min(b.len());
        let pre = (0..max).take_while(|&i| a[i] == b[i]).count();
        let suf = (0..max - pre).take_while(|&i| a[a.len() - 1 - i] == b[b.len() - 1 - i]).count();
        let mut out = Push { ack: self.ack, caret: self.spot, ..Default::default() };
        if a.len() != b.len() || pre < a.len() {
            out.edits.push(Splice { at: pre, del: a.len() - pre - suf, blocks: b[pre..b.len() - suf].to_vec() });
        }
        if self.seen.0 != self.title {
            out.title = Some(self.title.clone());
        }
        self.seen = (self.title.clone(), self.blocks.clone());
        out
    }
    fn pull(&mut self, pull: Pull) {
        assert!(self.seen == (self.title.clone(), self.blocks.clone()));
        for e in pull.edits.into_iter().rev() {
            self.blocks.splice(e.at..e.at + e.del, e.blocks);
        }
        self.title = pull.title.unwrap_or(std::mem::take(&mut self.title));
        self.seen = (self.title.clone(), self.blocks.clone());
        self.ack = pull.batch;
        if let Some([a, b]) = pull.caret {
            for s in [a, b] {
                assert!(s.b < self.blocks.len() as i64);
            }
            self.spot = Some([a, b]);
        }
    }
}

struct Net {
    host: Host,
    ed: Ed,
    guests: Vec<Side>,
    now: i64,
}
struct Side {
    id: u32,
    g: Guest,
    ed: Ed,
    up: VecDeque<String>,
    down: VecDeque<String>,
    on: bool,
}

fn wire(m: &Msg) -> String {
    serde_json::to_string(m).unwrap()
}
fn read(s: String) -> Msg {
    serde_json::from_str(&s).unwrap()
}

impl Net {
    fn new(title: &str, blocks: &[Block], guests: usize) -> Net {
        let doc = Doc::from_note(title, blocks);
        let mut host = Host::new("s".into(), "Moi", doc, false, None);
        let ed = Ed::new(&host.doc);
        host.attach(Doc::from_note(&ed.title, &ed.blocks));
        let mut net = Net { host, ed, guests: vec![], now: 0 };
        for i in 0..guests {
            let (id, out) = net.host.enter(&format!("Invité {i}"), format!("k{i}"), VERSION, None).unwrap();
            let mut first = None;
            let mut down = VecDeque::new();
            for (to, m) in out {
                match m {
                    Msg::Welcome { .. } => first = Some(read(wire(&m))),
                    m if to == id => down.push_back(wire(&m)),
                    m => net.post(vec![(to, m)]),
                }
            }
            let mut g = Guest::new(first.unwrap()).unwrap();
            let ed = Ed::new(&g.doc);
            g.attach(Doc::from_note(&ed.title, &ed.blocks));
            net.guests.push(Side { id, g, ed, up: VecDeque::new(), down, on: true });
        }
        net
    }
    fn post(&mut self, out: Out) {
        for (to, m) in out {
            let s = self.guests.iter_mut().find(|s| s.id == to).unwrap();
            assert!(s.on, "message à quelqu'un de coupé");
            s.down.push_back(wire(&m));
        }
    }
    /// L'éditeur de `who` (0 = hôte) échange avec Notes ; `late` : il ignore la réponse (il a retapé entre-temps).
    fn sync(&mut self, who: usize, late: bool, step: Option<&str>) {
        self.now += 100;
        if who == 0 {
            let mut p = self.ed.push();
            p.step = step.map(Into::into);
            let (pull, out) = self.host.sync(&p, self.now);
            let was = self.ed.blocks.clone();
            let edits = pull.edits.clone();
            if !late { self.ed.pull(pull); same(&self.ed, &self.host.doc, &was, &edits); }
            self.post(out);
        } else {
            let s = &mut self.guests[who - 1];
            let mut p = s.ed.push();
            p.step = step.map(Into::into);
            let (pull, out) = s.g.sync(&p, self.now);
            let was = s.ed.blocks.clone();
            let edits = pull.edits.clone();
            if !late { s.ed.pull(pull); same(&s.ed, &s.g.doc, &was, &edits); }
            s.up.extend(out.iter().map(wire));
        }
    }
    fn up(&mut self, i: usize) {
        if let Some(m) = self.guests[i].up.pop_front() {
            let id = self.guests[i].id;
            let out = self.host.receive(id, read(m)).unwrap();
            self.post(out);
        }
    }
    fn down(&mut self, i: usize) {
        let s = &mut self.guests[i];
        if let Some(m) = s.down.pop_front() {
            let out = s.g.receive(read(m)).unwrap();
            s.up.extend(out.iter().map(wire));
        }
    }
    fn cut(&mut self, i: usize) {
        let s = &mut self.guests[i];
        if !s.on { return }
        (s.on, s.g.cut) = (false, true);
        s.up.clear();
        s.down.clear();
        let id = s.id;
        let out = self.host.leave(id, false);
        self.post(out);
    }
    fn back(&mut self, i: usize) {
        let s = &mut self.guests[i];
        if s.on { return }
        s.on = true;
        let back = s.g.back.clone();
        let (_, out) = self.host.enter("x", String::new(), VERSION, Some(back)).unwrap();
        self.post(out);
    }
    fn settle(&mut self) {
        for i in 0..self.guests.len() { self.back(i) }
        for _ in 0..200 {
            for i in 0..=self.guests.len() { self.sync(i, false, None) }
            while self.guests.iter().any(|s| !s.up.is_empty() || !s.down.is_empty()) {
                for i in 0..self.guests.len() {
                    self.up(i);
                    self.down(i);
                }
            }
            if self.guests.iter().all(|s| s.g.settled() && !s.g.desk.waiting()) && !self.host.desk.waiting() { break }
        }
        let doc = &self.host.doc;
        assert_eq!(doc.len, doc.lines.iter().map(|l| l.len + 1).sum::<usize>());
        same(&self.ed, doc, &[], &[]);
        for s in &self.guests {
            assert_eq!(&s.g.doc, doc);
            same(&s.ed, doc, &[], &[]);
        }
    }
}

fn same(ed: &Ed, doc: &Doc, was: &[Block], edits: &[Splice]) {
    assert_eq!(ed.title, doc.title());
    // morceaux voisins de même style réunis, comme quand l'interface relit la page
    let (b, ed) = (doc.blocks(), Ed::new(&Doc::from_note("", &ed.blocks)));
    if let Some(i) = (0..b.len().max(ed.blocks.len())).find(|&i| ed.blocks.get(i) != b.get(i)) {
        panic!("{} blocs affichés, {} dans la note ; premier différent : {i}\naffiché : {:?}\nnote : {:?}\navant : {was:?}\nchangements : {edits:?}", ed.blocks.len(), b.len(), ed.blocks.get(i), b.get(i));
    }
}

#[test]
fn hasard_meme_contenu() {
    let rounds = std::env::var("NOTES_ENSEMBLE_TOURS").ok().and_then(|v| v.parse().ok()).unwrap_or(400);
    for seed in 1..=rounds {
        let mut r = Rng(seed * 7919 + 13);
        let start: Vec<Block> = (0..1 + r.n(8)).map(|_| block(&mut r)).collect();
        let guests = 1 + r.n(3);
        let mut net = Net::new("Titre", &start, guests);
        for _ in 0..120 {
            let i = r.n(net.guests.len());
            match r.n(20) {
                0..=7 => {
                    let who = r.n(guests + 1);
                    if who == 0 { net.ed.edit(&mut r) } else { net.guests[who - 1].ed.edit(&mut r) }
                    let late = r.one_in(4);
                    net.sync(who, late, None);
                }
                8..=12 => net.up(i),
                13..=17 => net.down(i),
                18 => if r.one_in(3) { net.cut(i) } else { net.back(i) },
                _ => {
                    let who = r.n(guests + 1);
                    net.sync(who, false, Some(if r.one_in(3) { "redo" } else { "undo" }));
                }
            }
        }
        net.settle();
    }
}

#[test]
fn rien_de_perdu() {
    // chacun écrit ses mots dans les mêmes lignes : tous sont là, une seule fois, et ceux d'une même
    // frappe continue restent dans l'ordre
    for seed in 1..=150u64 {
        let mut r = Rng(seed * 104729 + 7);
        let start = [p("un deux trois"), Block { kind: Kind::Ul, ..p("quatre") }, Block { kind: Kind::Task, ..p("cinq") }];
        let mut net = Net::new("T", &start, 2);
        let mut words = vec![];
        for k in 0..60 {
            let who = r.n(3);
            let ed = if who == 0 { &mut net.ed } else { &mut net.guests[who - 1].ed };
            let w = format!("<{k}>");
            let i = r.n(ed.blocks.len());
            if r.one_in(5) {
                ed.blocks.insert(i, p(&w));
            } else {
                if ed.blocks[i].runs.is_empty() { ed.blocks[i].runs = p("·").runs }
                let t = &mut ed.blocks[i].runs[0].text;
                // jamais au milieu d'un autre mot
                let spots: Vec<usize> = std::iter::once(0).chain(t.match_indices('>').map(|x| x.0 + 1)).chain([t.len()]).collect();
                t.insert_str(spots[r.n(spots.len())], &w);
            }
            words.push(w);
            let late = r.one_in(3);
            net.sync(who, late, None);
            for _ in 0..r.n(4) {
                let i = r.n(2);
                match r.n(12) { 0 => net.cut(i), 1 | 2 => net.back(i), 3..=7 => net.up(i), _ => net.down(i) }
            }
        }
        net.settle();
        let text: String = net.host.doc.lines.iter().map(|l| l.text() + "\n").collect();
        for w in words.iter().map(String::as_str).chain(["un deux trois", "quatre", "cinq"]) {
            let n = text.matches(w).count();
            assert!(n == 1 || !w.starts_with('<') && n == 0 && seed > 0, "{w} : {n} fois dans {text}");
        }
        for l in ["un", "deux", "trois", "quatre", "cinq"] { assert!(text.contains(l), "{l}") }
    }
}

#[test]
fn annuler_seulement_le_sien() {
    let mut net = Net::new("T", &[p("bonjour")], 1);
    net.ed.blocks[0] = p("bonjour toi");
    net.now += 5000;
    net.sync(0, false, None);
    net.settle();
    net.guests[0].ed.blocks[0] = p("oh, bonjour toi");
    net.sync(1, false, None);
    net.settle();
    net.sync(0, false, Some("undo"));
    net.settle();
    assert_eq!(net.ed.blocks, [p("oh, bonjour")]);
    net.sync(0, false, Some("redo"));
    net.settle();
    assert_eq!(net.ed.blocks, [p("oh, bonjour toi")]);
    net.sync(1, false, Some("undo"));
    net.sync(1, false, Some("undo"));
    net.settle();
    assert_eq!(net.ed.blocks, [p("bonjour toi")]);
}

#[test]
fn annuler_par_morceaux() {
    let mut net = Net::new("T", &[p("un"), p("deux")], 1);
    // « !! » au bout de la 1re ligne, puis « ? » au bout de la 2e, très vite : deux annulations
    for (i, t) in [(0, "un!"), (0, "un!!"), (1, "deux?")] {
        net.guests[0].ed.blocks[i] = p(t);
        net.sync(1, false, None);
    }
    net.sync(1, false, Some("undo"));
    net.settle();
    assert_eq!(net.ed.blocks, [p("un!!"), p("deux")]);
    net.sync(1, false, Some("undo"));
    net.settle();
    assert_eq!(net.ed.blocks, [p("un"), p("deux")]);
}

#[test]
fn curseur_et_lettre_double() {
    // « a » tapé au milieu de « aaaa » : c'est la place du curseur qui compte
    let d = Doc::from_note("T", &[p("aaaa")]);
    let op = d.replace(1, 2, lines_of(&[p("aaaaa")]), Some(2));
    assert_eq!(op.0, [Part::Keep(3, Patch::new()), Part::Add("a".into(), Attrs::new())]);
    // le curseur de l'autre suit son texte
    let mut net = Net::new("T", &[p("abc"), p("def")], 1);
    let s = Spot { b: 1, r: 0, c: 0, o: 2 };
    net.guests[0].ed.spot = Some([s, s]);
    net.settle();
    net.ed.blocks.insert(0, p("ligne"));
    net.sync(0, false, None);
    net.settle();
    assert_eq!(net.guests[0].ed.spot, Some([Spot { b: 2, r: 0, c: 0, o: 2 }; 2]));
    assert_eq!(net.host.desk_others(), vec![(1, Spot { b: 2, r: 0, c: 0, o: 2 })]);
}

#[test]
fn blocs_aller_retour() {
    let mut r = Rng(99);
    for _ in 0..500 {
        let blocks: Vec<Block> = (0..1 + r.n(12)).map(|_| block(&mut r)).collect();
        let d = Doc::from_note("Mon titre", &blocks);
        assert_eq!(d.title(), "Mon titre");
        assert_eq!(d.blocks(), blocks);
        assert_eq!(Doc::from_op(&serde_json::from_str(&serde_json::to_string(&d.as_op()).unwrap()).unwrap()).unwrap(), d);
        let mut clean = blocks.clone();
        sanitize_blocks(&mut clean);
        let clean = Doc::from_note("Autre", &clean);
        let op = between(&d, &clean);
        assert!(op.valid_for(&d));
        let mut e = d.clone();
        e.apply(&op);
        assert_eq!(e, clean);
        e.apply(&op.inverse(&d));
        assert_eq!(e, d);
    }
}

#[test]
fn recu_de_travers() {
    // rien de tout cela ne doit planter ni changer la note
    let doc = Doc::from_note("Titre", &[p("abc"), p("def")]);
    let mut host = Host::new("s".into(), "Moi", doc.clone(), false, None);
    let (id, _) = host.enter("\u{202e}mechant\n", "k".into(), VERSION, None).unwrap();
    assert_eq!(host.others()[0].name, "mechant");
    let n = doc.len;
    let bad = [
        vec![Part::Del(n)],
        vec![Part::Del(6)],
        vec![Part::Keep(5, Patch::new()), Part::Del(1)],
        vec![Part::Keep(n, Patch::new()), Part::Add("x".into(), Attrs::new())],
        vec![Part::Keep(usize::MAX, Patch::new()), Part::Keep(usize::MAX, Patch::new())],
        vec![Part::Add("a\nb".into(), Attrs::new())],
        vec![Part::Add("x".into(), Attrs::from([(Key::Kind, "ul".into())]))],
        vec![Part::Add("x".into(), Attrs::from([(Key::Color, "z".repeat(9000))]))],
        vec![Part::Keep(0, Patch::new())],
        vec![Part::Add(String::new(), Attrs::new())],
    ];
    for op in bad {
        assert!(host.receive(id, Msg::Edit { rev: 0, seq: 1, op: Op(op), caret: Some(usize::MAX) }).is_err());
    }
    assert!(host.receive(id, Msg::Edit { rev: 9, seq: 1, op: Op::default(), caret: None }).is_err());
    assert!(host.receive(99, Msg::Edit { rev: 0, seq: 1, op: Op::default(), caret: None }).is_err());
    assert_eq!(host.doc, doc);
    // valeurs folles mais bien écrites : gardées comme du texte, nettoyées à l'affichage
    let odd = Op(vec![Part::Keep(7, Patch::from([(Key::Kind, Some("rien".into())), (Key::Size, Some("-1".into()))]))]);
    host.receive(id, Msg::Edit { rev: 0, seq: 1, op: odd, caret: Some(usize::MAX) }).unwrap();
    assert_eq!(host.doc.blocks()[0].kind, Kind::P);
    assert!(host.enter("x", "k".into(), 99, None).is_err());
    assert!(host.enter("x", "k".into(), VERSION, Some(Back { session: "s".into(), you: id, key: "faux".into(), rev: 0 })).is_err());
    assert!(serde_json::from_str::<Msg>(r#"{"t":"edit","rev":0,"seq":1,"op":[{"a":["x",{"onclick":"1"}]}]}"#).is_err());
}

#[test]
fn deux_personnes_vident_la_note() {
    let mut net = Net::new("T", &[p("x"), p("y")], 1);
    net.ed.blocks = vec![p("xy")];
    net.sync(0, false, None);
    net.guests[0].ed.blocks = vec![p("x")];
    net.sync(1, false, None);
    net.settle();
    assert!(!net.ed.blocks.is_empty());
    net.ed.blocks = vec![p("")];
    net.sync(0, false, None);
    net.guests[0].ed.blocks = vec![p("")];
    net.sync(1, false, None);
    net.settle();
    assert_eq!(net.ed.blocks, [p("")]);
}

/// `NOTES_ENSEMBLE_VITESSE=1 cargo test vitesse_ensemble -- --nocapture`
#[test]
fn vitesse_ensemble() {
    let mut r = Rng(5);
    let blocks: Vec<Block> = (0..3000).map(|i| p(&format!("Ligne {i} : du texte assez long pour ressembler à une vraie phrase de cours."))).collect();
    let mut net = Net::new("Grande note", &blocks, 1);
    let t = std::time::Instant::now();
    let n = 200;
    for _ in 0..n {
        let i = r.n(net.guests[0].ed.blocks.len());
        net.guests[0].ed.blocks[i].runs[0].text.push('z');
        net.guests[0].ed.spot = None;
        let s = &mut net.guests[0];
        // sans le temps de l'éditeur simulé
        let e = Splice { at: i, del: 1, blocks: vec![s.ed.blocks[i].clone()] };
        s.ed.seen.1[i] = s.ed.blocks[i].clone();
        let (pull, out) = s.g.sync(&Push { ack: s.ed.ack, edits: vec![e], ..Default::default() }, 0);
        s.ed.ack = pull.batch;
        s.up.extend(out.iter().map(wire));
        net.up(0);
        net.down(0);
    }
    if std::env::var_os("NOTES_ENSEMBLE_VITESSE").is_some() {
        println!("{:?} par frappe (les deux côtés, 3 000 lignes)", t.elapsed() / n);
    }
    net.settle();
}

#[test]
fn lignes_a_refaire() {
    // les seules lignes changées, remises dans l'éditeur, donnent la nouvelle note
    for seed in 1..=30000u64 {
        let mut r = Rng(seed * 31 + 5);
        let blocks: Vec<Block> = (0..1 + r.n(5)).map(|_| block(&mut r)).collect();
        let old = Doc::from_note("T", &blocks);
        let mut ed = Ed::new(&old);
        let mut new = old.clone();
        let mut op = Op::default();
        for _ in 0..1 + r.n(4) {
            let mut other = Ed::new(&new);
            other.edit(&mut r);
            let next = Doc::from_note(&other.title, &other.blocks);
            let one = between(&new, &next);
            new.apply(&one);
            assert_eq!(new, next, "graine {seed}");
            op = op.then(&one);
        }
        let mut desk = Desk::default();
        desk.attach(old.clone(), &old);
        ed.pull(desk.test_pull(op.clone(), &new));
        if ed.title != new.title() || ed.blocks != new.blocks() {
            panic!("graine {seed}\n{:?}\n-> {:?}\naffiché {:?}\n{op:?}", old.lines, new.lines, ed.blocks);
        }
    }
}
