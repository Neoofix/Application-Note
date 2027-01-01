//! Séances complètes entre deux « applications » (dossiers séparés), reliées en mémoire ; et le banc
//! d'essai de l'interface (`essai_interface`, ignoré), où deux vraies pages parlent au vrai moteur.

use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use tauri::async_runtime::{Receiver, Sender};

use super::*;
use crate::partage::{pair, Channel};
use crate::txt::{Kind, Run};

const PNG: &[u8] = b"\x89PNG\r\n\x1a\n0000";

#[derive(Clone)]
struct Fake {
    store: Arc<Mutex<Store>>,
    events: Arc<Mutex<Vec<Value>>>,
}
impl Fake {
    fn new(name: &str) -> (Fake, Arc<Hub>, PathBuf) {
        static N: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!("notes-ensemble-{name}-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let f = Fake { store: Arc::new(Mutex::new(Store::load(dir.clone()))), events: Arc::default() };
        let hub = Hub::new(f.clone());
        (f, hub, dir)
    }
    fn s(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap()
    }
    fn first(&self) -> Option<Note> {
        self.s().data.notes.first().cloned()
    }
    fn saw(&self, kind: &str) -> Option<Value> {
        self.events.lock().unwrap().iter().rfind(|e| e["kind"] == kind).cloned()
    }
}
impl Place for Fake {
    fn store(&self, f: &mut dyn FnMut(&mut Store)) {
        f(&mut self.store.lock().unwrap())
    }
    fn say(&self, payload: Value) {
        self.events.lock().unwrap().push(payload)
    }
}

/// Deux bouts reliés par un câble qu'on peut couper, avec un délai.
fn cable(names: (&str, &str), cut: Arc<AtomicBool>, delay: Arc<AtomicU64>) -> (Channel, Channel) {
    let (mut a, ax) = pair();
    let (mut b, bx) = pair();
    a.peer = names.1.into();
    b.peer = names.0.into();
    for (mut rx, tx) in [(ax.rx, bx.tx), (bx.rx, ax.tx)] {
        let (cut, delay) = (cut.clone(), delay.clone());
        std::thread::spawn(move || relay(&mut rx, &tx, &cut, &delay));
    }
    (a, b)
}
fn relay(rx: &mut Receiver<Vec<u8>>, tx: &Sender<Vec<u8>>, cut: &AtomicBool, delay: &AtomicU64) {
    loop {
        if cut.load(Ordering::Relaxed) {
            return;
        }
        match rx.try_recv() {
            Ok(m) => {
                assert!(m.len() <= 1 << 20);
                std::thread::sleep(Duration::from_millis(delay.load(Ordering::Relaxed)));
                if cut.load(Ordering::Relaxed) || tx.blocking_send(m).is_err() {
                    return;
                }
            }
            Err(e) if format!("{e:?}") == "Empty" => std::thread::sleep(Duration::from_micros(300)),
            Err(_) => return,
        }
    }
}

fn until(what: &str, mut ok: impl FnMut() -> bool) {
    let t = Instant::now();
    while !ok() {
        assert!(t.elapsed() < Duration::from_secs(12), "jamais arrivé : {what}");
        std::thread::sleep(Duration::from_millis(10));
    }
}
fn p(t: &str) -> Block {
    Block { runs: vec![Run { text: t.into(), ..Default::default() }], ..Default::default() }
}
fn texts(n: &Note) -> Vec<String> {
    n.blocks.iter().map(|b| b.runs.iter().map(|r| r.text.as_str()).collect()).collect()
}

struct Duo {
    a: Fake,
    ha: Arc<Hub>,
    da: PathBuf,
    b: Fake,
    hb: Arc<Hub>,
    db: PathBuf,
    id: u64,
    cut: Arc<AtomicBool>,
}
impl Duo {
    fn new(blocks: Vec<Block>) -> Duo {
        let (a, ha, da) = Fake::new("hote");
        let (b, hb, db) = Fake::new("invite");
        let id = a.s().create(None).id;
        a.s().update(id, "Exposé".into(), blocks).unwrap();
        let mut d = Duo { a, ha, da, b, hb, db, id, cut: Arc::default() };
        d.plug();
        d
    }
    fn plug(&mut self) {
        self.cut = Arc::default();
        let (x, y) = cable(("Ordinateur de Léa", "Ordinateur de Tom"), self.cut.clone(), Arc::default());
        self.ha.host(self.id, x, false);
        self.hb.join(y, None);
    }
    fn both(&self, want: &[&str]) {
        until("la note arrive", || self.b.saw("joined").is_some());
        until(&format!("{want:?}"), || [self.a.s().data.notes.iter().find(|n| n.id == self.id).map(texts), self.b.first().as_ref().map(texts)].iter().all(|t| t.as_ref().is_some_and(|t| t == want)));
    }
}
impl Drop for Duo {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.da);
        let _ = std::fs::remove_dir_all(&self.db);
    }
}

#[test]
fn seance_entiere() {
    let mut d = Duo::new(vec![p("un"), p("deux")]);
    d.both(&["un", "deux"]);
    until("séance", || d.hb.state().len() == 1);
    let g = d.b.first().unwrap();
    assert_eq!((g.title.as_str(), g.path.as_ref()), ("Exposé", None));
    until("noms", || d.ha.state().first().is_some_and(|i| i.people.len() == 1 && i.people[0].name == "Ordinateur de Tom"));
    assert_eq!(d.hb.state()[0].people[0].name, "Ordinateur de Léa");
    assert!(d.hb.check(g.id).is_err(), "la note de quelqu'un d'autre");
    // changée hors de l'éditeur, des deux côtés en même temps
    d.b.s().update(g.id, "Exposé".into(), vec![p("un"), p("deux"), p("trois")]).unwrap();
    d.a.s().update(d.id, "Exposé".into(), vec![p("zéro"), p("un"), p("deux")]).unwrap();
    d.both(&["zéro", "un", "deux", "trois"]);
    // coupure : chacun continue, tout se retrouve
    d.cut.store(true, Ordering::Relaxed);
    until("coupé", || d.hb.state()[0].cut && d.ha.state()[0].cut);
    d.b.s().update(g.id, "Exposé".into(), vec![p("zéro"), p("un seul"), p("deux"), p("trois")]).unwrap();
    d.a.s().update(d.id, "Exposé".into(), vec![p("zéro"), p("un"), p("deux !"), p("trois")]).unwrap();
    d.plug();
    d.both(&["zéro", "un seul", "deux !", "trois"]);
    until("revenu", || !d.hb.state()[0].cut && !d.ha.state()[0].cut);
    assert_eq!(d.b.s().data.notes.len(), 1, "la même note");
    // l'invité quitte : chacun garde la sienne
    d.hb.quit(g.id);
    until("fini", || d.a.saw("end").is_some() && d.ha.state().is_empty() && d.hb.state().is_empty());
    assert_eq!(d.a.saw("end").unwrap()["why"], "Ordinateur de Tom a quitté la note.");
    d.both(&["zéro", "un seul", "deux !", "trois"]);
}

#[test]
fn images_et_longue_note() {
    let mut big: Vec<Block> = (0..20_000).map(|i| p(&format!("Ligne {i} assez longue pour dépasser un message d'un seul morceau"))).collect();
    let img = |s: &str| Block { kind: Kind::Img, img: Some(s.into()), ..Default::default() };
    big[1] = img("images/chat noir.png");
    big[2] = img("images/absente.png");
    let (a, ha, da) = Fake::new("hote-img");
    let (b, hb, db) = Fake::new("invite-img");
    let id = a.s().create(None).id;
    let dir = da.join("images").join(id.to_string()).join("images");
    std::fs::create_dir_all(&dir).unwrap();
    let mut data = PNG.to_vec();
    data.extend(vec![7u8; 700_000]);
    std::fs::write(dir.join("chat noir.png"), &data).unwrap();
    a.s().update(id, "Grande".into(), big).unwrap();
    let mut d = Duo { a, ha, da, b, hb, db, id, cut: Arc::default() };
    d.plug();
    until("arrivée", || d.b.first().is_some_and(|n| n.blocks.len() == 20_000));
    until("image", || d.b.saw("image").is_some());
    let g = d.b.first().unwrap();
    let base = d.db.join("images").join(g.id.to_string());
    assert_eq!(std::fs::read(base.join(g.blocks[1].img.as_ref().unwrap())).unwrap(), data);
    // une image de l'invité arrive chez l'hôte ; un chemin d'ailleurs n'est jamais repris tel quel
    let mut data2 = PNG.to_vec();
    data2.push(9);
    std::fs::write(base.join("images").join("dessin.png"), &data2).unwrap();
    let mut blocks = g.blocks.clone();
    blocks.insert(3, img("images/dessin.png"));
    blocks.push(img("//piege/partage/x.png"));
    d.b.s().update(g.id, g.title.clone(), blocks).unwrap();
    until("image chez l'hôte", || d.a.saw("image").is_some());
    until("enregistrée chez l'hôte", || d.a.first().is_some_and(|n| n.blocks.len() == 20_002));
    let h = d.a.first().unwrap();
    assert_eq!(std::fs::read(d.da.join("images").join(id.to_string()).join(h.blocks[3].img.as_ref().unwrap())).unwrap(), data2);
    assert_eq!(h.blocks[1].img.as_deref(), Some("images/chat noir.png"), "le chemin de l'hôte ne change pas");
    assert!(h.blocks.last().unwrap().img.as_ref().unwrap().starts_with("images/introuvable-"));
}

#[test]
fn note_supprimee_ou_refusee() {
    let d = Duo::new(vec![p("un")]);
    d.both(&["un"]);
    let id = d.id;
    d.a.s().trash(id).unwrap();
    until("arrêt", || d.b.saw("end").is_some() && d.a.saw("end").is_some());
    assert_eq!(d.b.saw("end").unwrap()["why"], GONE);
    assert_eq!(texts(&d.b.first().unwrap()), ["un"]);
    // document Word, note verrouillée : refusés avec une raison
    let (a, ha, da) = Fake::new("refus");
    let word = a.s().create(Some("docx")).id;
    assert!(ha.check(word).unwrap_err().contains("Word"));
    let locked = a.s().create(None).id;
    a.s().data.notes.iter_mut().find(|n| n.id == locked).unwrap().sealed = Some("x".into());
    assert!(ha.check(locked).unwrap_err().contains("verrouillée"));
    let (x, y) = pair();
    ha.host(locked, x, false);
    d.hb.join(y, None);
    until("refus", || d.b.saw("refused").is_some_and(|e| e["why"].as_str().unwrap().contains("verrouillée")));
    let _ = std::fs::remove_dir_all(da);
}

#[test]
fn verrouillee_en_cours() {
    let d = Duo::new(vec![p("un")]);
    d.both(&["un"]);
    let id = d.id;
    {
        let mut s = d.a.s();
        let n = s.data.notes.iter_mut().find(|n| n.id == id).unwrap();
        n.sealed = Some("x".into());
        n.blocks.clear();
    }
    let g = d.b.first().unwrap().id;
    d.b.s().update(g, "Exposé".into(), vec![p("un"), p("secret ?")]).ok();
    until("arrêt", || d.b.saw("end").is_some());
    assert!(d.a.first().unwrap().blocks.is_empty(), "rien en clair dans la note verrouillée");
    assert_eq!(texts(&d.b.first().unwrap())[0], "un");
}

/// Banc d'essai de l'interface : `NOTES_ENSEMBLE_PORT=0 cargo test essai_interface -- --ignored --nocapture`.
/// Une ligne JSON par demande `{ id, who, cmd, args }`, une réponse `{ id, ok | err }` ; évènements `{ who, event }`.
#[test]
#[ignore]
fn essai_interface() {
    let srv = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    println!("PORT {}", srv.local_addr().unwrap().port());
    let (conn, _) = srv.accept().unwrap();
    let out = Arc::new(Mutex::new(conn.try_clone().unwrap()));
    let apps: Vec<_> = (0..3).map(|i| Fake::new(&format!("banc{i}"))).collect();
    let delay = Arc::new(AtomicU64::new(0));
    let mut cuts: Vec<Arc<AtomicBool>> = vec![Arc::default(); 3];
    let events: Vec<_> = apps.iter().map(|a| a.0.events.clone()).collect();
    let o = out.clone();
    std::thread::spawn(move || loop {
        for (who, e) in events.iter().enumerate() {
            for v in std::mem::take(&mut *e.lock().unwrap()) {
                if writeln!(o.lock().unwrap(), "{}", json!({ "who": who, "event": v })).is_err() {
                    return;
                }
            }
        }
        std::thread::sleep(Duration::from_millis(1));
    });
    for line in BufReader::new(conn).lines().map_while(Result::ok) {
        let q: Value = serde_json::from_str(&line).unwrap();
        let (who, a) = (q["who"].as_u64().unwrap() as usize, &q["args"]);
        let (app, hub, dir) = &apps[who];
        let get = |k: &str| serde_json::from_value::<u64>(a[k].clone()).unwrap_or(0);
        let r: Result<Value, String> = match q["cmd"].as_str().unwrap() {
            "create_note" => {
                let n = app.s().create(a["ext"].as_str());
                Ok(json!(n))
            }
            "notes" => Ok(json!(app.s().data.notes)),
            "get_note" => app.s().data.notes.iter().find(|n| n.id == get("id")).map(|n| json!(n)).ok_or("Cette note n'existe plus.".into()),
            "update_note" => {
                let r = app.s().update(get("id"), a["title"].as_str().unwrap().into(), serde_json::from_value(a["blocks"].clone()).unwrap());
                r.map(|(path, unlinked)| json!({ "path": path, "unlinked": unlinked }))
            }
            "set_note_md" => app.s().set_md(get("id"), a["on"] == true).map(|n| json!(n)),
            "delete_note" => app.s().trash(get("id")).map(|b| json!(b)),
            "image_add" => {
                let d = dir.join("images").join(a["id"].to_string());
                crate::images::add(&d.join("images"), &d, a["name"].as_str().unwrap(), &crate::images::decode_base64(a["data"].as_str().unwrap()).unwrap()).map(|p| json!(p))
            }
            "image_data" => {
                let d = dir.join("images").join(a["id"].to_string());
                crate::images::resolve(a["src"].as_str().unwrap(), &d, None).ok_or("introuvable".to_string()).and_then(|p| crate::images::data_url(&p)).map(|u| json!(u))
            }
            "ensemble_check" => hub.check(get("id")).map(|()| Value::Null),
            "ensemble_state" => Ok(json!(hub.state())),
            "ensemble_attach" => Ok(json!(hub.attach(get("note"), a["title"].as_str().unwrap(), serde_json::from_value(a["blocks"].clone()).unwrap()))),
            "ensemble_sync" => Ok(json!(hub.sync(get("note"), serde_json::from_value(a["push"].clone()).unwrap(), a["md"].as_bool(), a["leave"] == true))),
            "ensemble_quit" => {
                hub.quit(get("note"));
                Ok(Value::Null)
            }
            // réglages du banc : relier `who` à la note de l'application 0, couper, délai
            "plug" => {
                cuts[who] = Arc::default();
                let (x, y) = cable(("Léa", ["", "Tom", "Zoé"][who]), cuts[who].clone(), delay.clone());
                apps[0].1.host(get("note"), x, false);
                hub.join(y, None);
                Ok(Value::Null)
            }
            "cut" => {
                cuts[who].store(true, Ordering::Relaxed);
                Ok(Value::Null)
            }
            "delay" => {
                delay.store(get("ms"), Ordering::Relaxed);
                Ok(Value::Null)
            }
            c => Err(format!("commande inconnue : {c}")),
        };
        let line = match r {
            Ok(v) => json!({ "id": q["id"], "ok": v }),
            Err(e) => json!({ "id": q["id"], "err": e }),
        };
        writeln!(out.lock().unwrap(), "{line}").unwrap();
    }
    for a in &apps {
        let _ = std::fs::remove_dir_all(&a.2);
    }
}
