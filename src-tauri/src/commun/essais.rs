//! Deux (ou trois) ordinateurs reliés en mémoire, chacun avec son dossier, son Notes et sa Corbeille.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

use super::disque::{moves, place, wanted, Item, Scanner, Tree};
use super::fil::{Inbox, Line, Msg, VERSION};
use super::invite::{plan, Act, Base, Remote};
use super::*;
use crate::partage::pair;
use crate::txt::{Block, Run};

#[derive(Clone)]
struct Fake {
    dir: PathBuf,
    root: PathBuf,
    store: Arc<Mutex<Store>>,
    ens: Arc<OnceLock<Arc<ensemble::Hub>>>,
    says: Arc<Mutex<Vec<Value>>>,
    status: Arc<Mutex<Status>>,
    over: Arc<Mutex<Option<Option<String>>>>,
}
fn grab<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
impl Fake {
    fn new(name: &str) -> Fake {
        static N: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!("notes-commun-{name}-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
        let _ = std::fs::remove_dir_all(&dir);
        for d in ["appli", "projet", "corbeille"] {
            std::fs::create_dir_all(dir.join(d)).unwrap();
        }
        let dir = store::simplify_path(std::fs::canonicalize(&dir).unwrap());
        let f = Fake { root: dir.join("projet"), store: Arc::new(Mutex::new(Store::load(dir.join("appli")))), dir, ens: Arc::default(), says: Arc::default(), status: Arc::default(), over: Arc::default() };
        let _ = f.ens.set(ensemble::Hub::new(Room(f.store.clone())));
        f
    }
    fn write(&self, rel: &str, text: &str) {
        let p = self.root.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, text).unwrap();
    }
    fn read(&self, rel: &str) -> Option<String> {
        std::fs::read(self.root.join(rel)).ok().map(|b| String::from_utf8_lossy(&b).into_owned())
    }
    /// Tous les fichiers et leur contenu.
    fn files(&self) -> BTreeMap<String, String> {
        let mut out = vec![];
        crate::project::walk(&self.root, 0, &mut out);
        out.retain(|p| !p.file_name().unwrap().to_string_lossy().starts_with('.'));
        out.iter().filter_map(|p| Some((inside(&self.root, p)?, String::from_utf8_lossy(&std::fs::read(p).ok()?).into_owned()))).collect()
    }
    fn trashed(&self) -> Vec<String> {
        let mut out = vec![];
        crate::project::walk(&self.dir.join("corbeille"), 0, &mut out);
        out.iter().filter_map(|p| std::fs::read(p).ok()).map(|b| String::from_utf8_lossy(&b).into_owned()).collect()
    }
    fn open(&self, rel: &str) -> u64 {
        grab(&self.store).open_file(&self.root.join(rel)).unwrap().id
    }
    /// Comme l'éditeur : la note change, puis son fichier.
    fn type_in(&self, id: u64, f: impl FnOnce(&mut Vec<Block>)) {
        let mut s = grab(&self.store);
        let n = s.data.notes.iter().find(|n| n.id == id).cloned().unwrap();
        let mut b = n.blocks;
        f(&mut b);
        s.update(id, n.title, b).unwrap();
    }
    fn state(&self) -> &'static str {
        grab(&self.status).state
    }
    fn heard(&self, part: &str) -> bool {
        grab(&self.says).iter().any(|v| v["text"].as_str().is_some_and(|t| t.contains(part)))
    }
}
use std::collections::BTreeMap;
struct Room(Arc<Mutex<Store>>);
impl ensemble::Place for Room {
    fn store(&self, f: &mut dyn FnMut(&mut Store)) {
        f(&mut grab(&self.0))
    }
    fn say(&self, _: Value) {}
}
impl Home for Fake {
    fn store(&self, f: &mut dyn FnMut(&mut Store)) {
        f(&mut grab(&self.store))
    }
    fn say(&self, v: Value) {
        grab(&self.says).push(v)
    }
    fn ens(&self) -> Arc<ensemble::Hub> {
        self.ens.get().unwrap().clone()
    }
    fn status(&self, s: Status) {
        *grab(&self.status) = s
    }
    fn over(&self, _: &Path, why: Option<&str>) {
        *grab(&self.over) = Some(why.map(str::to_string))
    }
    fn trash(&self, path: &Path) -> bool {
        static N: AtomicU64 = AtomicU64::new(0);
        std::fs::rename(path, self.dir.join("corbeille").join(format!("{}-{}", N.fetch_add(1, Ordering::Relaxed), path.file_name().unwrap().to_string_lossy()))).is_ok()
    }
}

fn until(what: &str, mut ok: impl FnMut() -> bool) {
    let t = Instant::now();
    while !ok() {
        assert!(t.elapsed() < Duration::from_secs(25), "jamais arrivé : {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}
fn text(b: &[Block]) -> String {
    b.iter().map(|b| b.runs.iter().map(|r| r.text.as_str()).collect::<String>()).collect::<Vec<_>>().join("\n")
}
fn add(b: &mut [Block], i: usize, t: &str) {
    match b[i].runs.last_mut() {
        Some(r) => r.text.push_str(t),
        None => b[i].runs.push(Run { text: t.into(), ..Default::default() }),
    }
}

/// Un hôte, et des invités qu'on relie et coupe à volonté.
struct Team {
    a: Fake,
    host: Sender<Ev>,
}
struct Mate {
    f: Fake,
    tx: Sender<Ev>,
    file: PathBuf,
    cable: Option<Vec<tauri::async_runtime::JoinHandle<()>>>,
}
impl Team {
    fn new() -> Team {
        let a = Fake::new("hote");
        let host = start_host(Arc::new(a.clone()), a.root.clone());
        Team { a, host }
    }
    fn mate(&self, name: &str, mode: Mode) -> Mate {
        let f = Fake::new(name);
        let memo = Memo { id: "1".into(), lien: String::new(), dossier: f.root.clone(), qui: "Léa".into(), mode, fini: None, base: Base::new() };
        let file = f.dir.join("memo.json");
        let tx = start_guest(Arc::new(f.clone()), memo, file.clone(), name.into());
        let mut m = Mate { f, tx, file, cable: None };
        self.plug(&mut m, mode);
        m
    }
    fn plug(&self, m: &mut Mate, mode: Mode) {
        m.unplug();
        let (x, y) = pair();
        let (x2, y2) = pair();
        // x <-> y, x2 <-> y2 ; l'hôte parle dans x, l'invité dans y2, et le câble relie y à x2
        let mut list = vec![];
        for (mut rx, tx) in [(y.rx, x2.tx), (x2.rx, y.tx)] {
            list.push(tauri::async_runtime::spawn(async move {
                while let Some(b) = rx.recv().await {
                    assert!(b.len() <= 1 << 20);
                    if tx.send(b).await.is_err() {
                        break;
                    }
                }
            }));
        }
        m.cable = Some(list);
        self.host.blocking_send(Ev::Enter { who: "Tom".into(), mode, ch: x }).ok().unwrap();
        m.tx.blocking_send(Ev::Enter { who: "Léa".into(), mode, ch: y2 }).ok().unwrap();
    }
}
impl Mate {
    fn unplug(&mut self) {
        for c in self.cable.take().into_iter().flatten() {
            c.abort();
        }
    }
    /// Notes se ferme puis se rouvre, sans connexion.
    fn restart(&mut self) {
        self.unplug();
        self.tx.blocking_send(Ev::Stop).ok();
        until("arrêt", || self.tx.is_closed());
        let memo = read_memo(&self.file).unwrap();
        self.tx = start_guest(Arc::new(self.f.clone()), memo, self.file.clone(), "Tom".into());
    }
}
fn same(t: &Team, m: &Mate, what: &str) {
    until(what, || t.a.files() == m.f.files());
}
/// Les deux dossiers sont pareils et plus rien ne bouge.
fn quiet(t: &Team, m: &Mate) {
    until("état prêt", || m.f.state() == "ready");
    same(t, m, "dossiers pareils");
    std::thread::sleep(Duration::from_millis(2600));
    same(t, m, "dossiers pareils");
}

#[test]
fn chemins_qui_voyagent() {
    for p in ["a.md", "Cours/Maths/Été.md", "src/main.py", ".gitignore", "images/photo 1.png", ".notes/projet.json", "a/gradlew.bat"] {
        assert!(wanted(p, false), "{p}");
    }
    for p in [
        "", "/a.md", "../a.md", "a/../b.md", "a//b.md", "a/", r"a\b.md", "C:/x.md", "C:x.md", "a.md:flux", "CON", "aux.txt", "a/NUL.md", "x. ", "x.", " x.md", ".env", ".git/config",
        "a/.ssh/id", "node_modules/x.js", "jeu.exe", "a/lien.LNK", "x.url", "secret.notes-verrou", "Thumbs.db", ".notes/autre.json", "a\0b", "a?b.md", ".Notes/projet.json",
    ] {
        assert!(!wanted(p, false), "{p}");
    }
    assert!(!wanted(".notes", true) && !wanted("..", true) && wanted("Cours", true));
    #[cfg(unix)]
    {
        let f = Fake::new("liens");
        std::os::unix::fs::symlink(&f.dir, f.root.join("dehors")).unwrap();
        assert!(place(&f.root, "dehors/x.md", false).is_none(), "aucun raccourci traversé");
        f.write("a.md", "a");
        assert!(place(&f.root, "a.md/b.md", false).is_none());
        let t = Scanner::default().read(&f.root, &Tree::new()).unwrap();
        assert_eq!(t.keys().collect::<Vec<_>>(), ["a.md"]);
    }
}

#[test]
fn que_faire_de_chaque_fichier() {
    let go = |h: Option<&str>, l: Option<&str>, b: Option<(&str, &str)>, p: &str| {
        let remote: Remote = h.map(|h| (p.to_string(), (h.to_string(), 1))).into_iter().collect();
        let f = Fake::new("plan");
        let mut local = Tree::new();
        if let Some(l) = l {
            f.write("x", l);
            let mut i: Item = disque::now(&f.root.join("x")).unwrap();
            i.hash = l.into();
            local.insert(p.into(), i);
        }
        let base: Base = b.map(|b| (p.to_string(), (b.0.to_string(), b.1.to_string()))).into_iter().collect();
        plan(&remote, &local, &base, &|_| false).pop().map(|a| a.1)
    };
    let (n, a, b, c) = (None, Some("a"), Some("b"), Some("c"));
    for (h, l, base, want) in [
        (a, a, Some(("a", "a")), None),
        (a, a, None, Some(Act::Same)),
        (n, n, Some(("a", "a")), Some(Act::Same)),
        (a, n, None, Some(Act::Pull)),
        (n, a, None, Some(Act::Push)),
        (b, a, Some(("a", "a")), Some(Act::Pull)),
        (a, b, Some(("a", "a")), Some(Act::Push)),
        (b, c, Some(("a", "a")), Some(Act::Both)),
        (b, c, None, Some(Act::Both)),
        (n, a, Some(("a", "a")), Some(Act::DropHere)),
        (a, n, Some(("a", "a")), Some(Act::DropThere)),
        // enlevé d'un côté, changé de l'autre : le changement gagne
        (n, b, Some(("a", "a")), Some(Act::Push)),
        (b, n, Some(("a", "a")), Some(Act::Pull)),
    ] {
        assert_eq!(go(h, l, base, "x.md"), want, "{h:?} {l:?} {base:?}");
    }
    // les commandes du projet ne changent que chez l'hôte
    for (h, l, base, want) in [(a, b, Some(("a", "a")), Act::Pull), (b, c, None, Act::Pull), (a, n, Some(("a", "a")), Act::Pull), (n, b, Some(("a", "a")), Act::DropHere)] {
        assert_eq!(go(h, l, base, crate::project::PROJECT_FILE), Some(want));
    }
}

#[test]
fn renommages_reconnus() {
    let f = Fake::new("moves");
    for (p, t) in [("a.md", "un"), ("b.md", "deux"), ("d/x.md", "pareil"), ("e/x.md", "pareil"), ("d/y.md", "pareil")] {
        f.write(p, t);
    }
    let old = Scanner::default().read(&f.root, &Tree::new()).unwrap();
    std::fs::rename(f.root.join("a.md"), f.root.join("A2.md")).unwrap();
    std::fs::rename(f.root.join("d"), f.root.join("f")).unwrap();
    std::fs::remove_file(f.root.join("b.md")).unwrap();
    f.write("c.md", "deux, changé");
    let new = Scanner::default().read(&f.root, &Tree::new()).unwrap();
    let s = |a: &str, b: &str| (a.to_string(), b.to_string());
    assert_eq!(moves(&old, &new, &[]), [s("a.md", "A2.md"), s("d/x.md", "f/x.md"), s("d/y.md", "f/y.md")]);
    assert!(moves(&old, &new, &[s("b.md", "c.md")]).contains(&s("b.md", "c.md")), "note renommée par Notes");
}

/// Les images d'une note verrouillée restent ici ; celles des autres notes partent.
#[test]
fn notes_verrouillees_et_secrets() {
    let f = Fake::new("verrou");
    for (p, t) in [("a.md", "![](images/vue.png)\n![[Ma photo.png]]"), ("images/vue.png", "1"), ("images/Ma photo.png", "2"), ("images/secret.png", "3"), ("audio/cours-1.mp3", "4"), ("audio/cours-1.moments.json", "5"), (".env", "clé"), ("data.json", "{}")] {
        f.write(p, t);
    }
    let all = Scanner::default().read(&f.root, &Tree::new()).unwrap();
    assert!(all.contains_key("images/secret.png") && !all.contains_key(".env"));
    f.write("Journal.notes-verrou", "x");
    let some = Scanner::default().read(&f.root, &all).unwrap();
    let files: Vec<&str> = some.iter().filter(|x| x.1.hash != disque::DIR).map(|x| x.0.as_str()).collect();
    assert_eq!(files, ["a.md", "data.json", "images/Ma photo.png", "images/vue.png"]);
}

#[test]
fn projet_suivi_des_deux_cotes() {
    let t = Team::new();
    for (p, x) in [("Accueil.md", "# Salut\r\n\r\nBonjour\r\n"), ("Cours/Maths.md", "un"), ("Cours/Vide.txt", ""), ("images/v.png", "\u{89}PNG"), (".notes/projet.json", "{\"commandes\":[]}"), (".env", "secret")] {
        t.a.write(p, x);
    }
    std::fs::create_dir_all(t.a.root.join("Dossier vide")).unwrap();
    std::fs::write(t.a.root.join("gros.bin"), vec![7u8; 3_000_000]).unwrap();
    let mut m = t.mate("Tom", Mode::Ensemble);
    quiet(&t, &m);
    assert!(m.f.root.join("Dossier vide").is_dir() && m.f.read(".env").is_none() && m.f.read(".notes/projet.json").is_some());
    assert_eq!(grab(&m.f.status).people.len(), 1);

    // chacun ajoute, change, range
    t.a.write("De Léa.md", "léa");
    m.f.write("Nouveau/De Tom.md", "tom");
    m.f.write("Cours/Maths.md", "un, et deux");
    until("ajouts", || t.a.read("Nouveau/De Tom.md").is_some() && m.f.read("De Léa.md").is_some() && t.a.read("Cours/Maths.md").as_deref() == Some("un, et deux"));
    let id = t.a.open("Accueil.md");
    std::fs::rename(m.f.root.join("Accueil.md"), m.f.root.join("Cours/Début.md")).unwrap();
    until("renommé", || t.a.read("Cours/Début.md").is_some());
    assert!(grab(&t.a.store).data.notes.iter().any(|n| n.id == id && n.path.as_deref().is_some_and(|p| p.ends_with("Début.md"))), "la note de l'hôte suit");
    std::fs::rename(t.a.root.join("Nouveau"), t.a.root.join("Rangé")).unwrap();
    quiet(&t, &m);
    assert!(m.f.read("Rangé/De Tom.md").is_some() && m.f.trashed().is_empty() && t.a.trashed().is_empty(), "rien à la Corbeille pour un renommage");

    // supprimer : à la Corbeille de l'autre côté
    std::fs::remove_file(m.f.root.join("De Léa.md")).unwrap();
    std::fs::remove_dir_all(t.a.root.join("Rangé")).unwrap();
    quiet(&t, &m);
    assert!(!m.f.root.join("Rangé").exists() && !t.a.root.join("De Léa.md").exists());
    assert!(t.a.trashed().contains(&"léa".into()) && m.f.trashed().contains(&"tom".into()));

    // les commandes du projet (F6) viennent de l'hôte seulement
    m.f.write(".notes/projet.json", "{\"commandes\":[{\"nom\":\"x\",\"cmd\":\"méchant\"}]}");
    until("commandes remises", || m.f.read(".notes/projet.json").as_deref() == Some("{\"commandes\":[]}"));
    assert_eq!(t.a.read(".notes/projet.json").as_deref(), Some("{\"commandes\":[]}"));

    // coupés, Notes fermée, chacun continue
    m.restart();
    until("seul", || m.f.state() == "wait");
    t.a.write("Cours/Maths.md", "version de Léa");
    m.f.write("Cours/Maths.md", "version de Tom");
    m.f.write("Cours/Vide.txt", "rempli par Tom");
    t.a.write("Cours/Début.md", "changé par Léa");
    std::fs::rename(m.f.root.join("gros.bin"), m.f.root.join("énorme.bin")).unwrap();
    std::fs::remove_file(m.f.root.join("images/v.png")).unwrap();
    std::thread::sleep(Duration::from_millis(1500));
    t.plug(&mut m, Mode::Ensemble);
    quiet(&t, &m);
    let f = t.a.files();
    assert_eq!(f["Cours/Maths.md"], "version de Léa");
    assert_eq!(f["Cours/Maths (version de Tom).md"], "version de Tom", "rien n'est perdu : {:?}", f.keys());
    assert_eq!(f["Cours/Vide.txt"], "rempli par Tom");
    assert_eq!(f["Cours/Début.md"], "changé par Léa");
    assert!(f.contains_key("énorme.bin") && !f.contains_key("gros.bin") && !f.contains_key("images/v.png"));
    assert!(m.f.heard("des deux côtés"));
}

/// La note affichée par l'invité s'écrit à deux ; une coupure ne perd rien ; le fichier reste le même des deux côtés.
#[test]
fn note_en_direct_dans_le_projet() {
    let t = Team::new();
    t.a.write("Exposé.md", "# Plan\n\nPremière ligne\n\nDeuxième ligne\n");
    t.a.write("Code.py", "a = 1\nb = 2\n");
    let mut m = t.mate("Tom", Mode::Ensemble);
    quiet(&t, &m);
    let (x, y) = (t.a.open("Exposé.md"), m.f.open("Exposé.md"));
    m.tx.blocking_send(Ev::View { note: Some(y) }).ok().unwrap();
    until("séance", || t.a.ens().session(x).is_some() && m.f.ens().session(y) == t.a.ens().session(x));
    until("présence", || grab(&t.a.status).people.first().is_some_and(|p| p.at.as_deref() == Some("Exposé.md")));
    // en même temps, deux lignes différentes
    t.a.type_in(x, |b| { let n = b.len() - 1; add(b, n, " de Léa") });
    m.f.type_in(y, |b| add(b, 0, " de Tom"));
    until("les deux", || t.a.files()["Exposé.md"].contains("Plan de Tom") && t.a.files()["Exposé.md"].contains("ligne de Léa") && t.a.files() == m.f.files());
    // coupure : chacun continue, tout se remet ensemble
    m.unplug();
    until("coupé", || m.f.state() == "wait");
    m.f.type_in(y, |b| add(b, 0, ", coupé"));
    t.a.type_in(x, |b| { let n = b.len() - 1; add(b, n, ", ailleurs") });
    std::thread::sleep(Duration::from_millis(1500));
    t.plug(&mut m, Mode::Ensemble);
    until("recollé", || t.a.files()["Exposé.md"].contains("de Tom, coupé") && t.a.files()["Exposé.md"].contains("de Léa, ailleurs") && t.a.files() == m.f.files());
    assert_eq!(t.a.files().len(), 2, "aucune copie : {:?}", t.a.files().keys());
    // titre changé : le fichier change de nom des deux côtés, et seulement de nom
    {
        let mut s = grab(&t.a.store);
        let n = s.data.notes.iter().find(|n| n.id == x).cloned().unwrap();
        s.update(x, "Exposé final".into(), n.blocks).unwrap();
    }
    until("titre", || m.f.read("Exposé final.md").is_some() && m.f.read("Exposé.md").is_none());
    std::thread::sleep(Duration::from_millis(2500));
    assert_eq!(t.a.files(), m.f.files());
    assert_eq!(t.a.files().len(), 2);
    // déplacée dans un dossier par l'invité pendant la séance
    std::fs::create_dir_all(m.f.root.join("Oral")).unwrap();
    std::fs::rename(m.f.root.join("Exposé final.md"), m.f.root.join("Oral/Exposé final.md")).unwrap();
    grab(&m.f.store).moved(&m.f.root.join("Exposé final.md"), &m.f.root.join("Oral/Exposé final.md"));
    until("déplacée", || t.a.read("Oral/Exposé final.md").is_some() && t.a.read("Exposé final.md").is_none());
    m.f.type_in(y, |b| add(b, 0, " !"));
    until("toujours en direct", || t.a.files()["Oral/Exposé final.md"].contains("coupé !"));
    // une autre note, du code
    let (x2, y2) = (t.a.open("Code.py"), m.f.open("Code.py"));
    m.tx.blocking_send(Ev::View { note: Some(y2) }).ok().unwrap();
    until("code", || m.f.ens().session(y2).is_some() && t.a.ens().session(x2).is_some());
    m.f.type_in(y2, |b| add(b, 0, " + 1"));
    until("code reçu", || t.a.read("Code.py").is_some_and(|c| c.starts_with("a = 1 + 1")));
    // supprimée chez l'hôte pendant que l'invité l'écrit : à la Corbeille chez l'invité aussi
    std::thread::sleep(Duration::from_millis(2600));
    std::fs::copy(t.a.root.join("Code.py"), t.a.root.join("Autre.py")).unwrap();
    until("copie", || m.f.read("Autre.py").is_some());
    let (x3, y3) = (t.a.open("Autre.py"), m.f.open("Autre.py"));
    m.tx.blocking_send(Ev::View { note: Some(y3) }).ok().unwrap();
    until("direct", || m.f.ens().session(y3).is_some() && t.a.ens().session(x3).is_some());
    m.f.type_in(y3, |b| add(b, 0, " + 3"));
    until("reçu", || t.a.read("Autre.py").is_some_and(|c| c.contains("+ 3")));
    t.a.trash(&t.a.root.join("Autre.py"));
    grab(&t.a.store).forget_under(&t.a.root.join("Autre.py"), false);
    until("supprimée", || m.f.read("Autre.py").is_none());
    std::thread::sleep(Duration::from_millis(2600));
    assert!(t.a.read("Autre.py").is_none() && m.f.trashed().len() == 1);
    m.tx.blocking_send(Ev::View { note: Some(y2) }).ok().unwrap();
    // Notes fermée chez l'invité, qui continue le lendemain sans connexion : ses ajouts arrivent, sans copie
    std::thread::sleep(Duration::from_millis(3000));
    m.restart();
    let y = m.f.open("Code.py");
    m.f.type_in(y, |b| add(b, 1, "0"));
    std::thread::sleep(Duration::from_millis(1000));
    t.plug(&mut m, Mode::Ensemble);
    until("suite", || t.a.read("Code.py").is_some_and(|c| c.contains("b = 20")));
    quiet(&t, &m);
    assert_eq!(t.a.files().len(), 2, "aucune copie : {:?}", t.a.files().keys());
    assert!(text(&grab(&t.a.store).data.notes.iter().find(|n| n.id == x2).unwrap().blocks).contains("b = 20"), "la note de l'hôte suit");
}

/// Une copie : tout arrive, puis c'est fini ; rien de ce qu'elle change ne revient.
#[test]
fn copie_du_projet() {
    let t = Team::new();
    for i in 0..120 {
        t.a.write(&format!("Dossier {}/Note {i}.md", i % 7), &format!("contenu {i}"));
    }
    let m = t.mate("Tom", Mode::Copie);
    until("fini", || grab(&m.f.over).is_some());
    assert_eq!(t.a.files(), m.f.files());
    assert_eq!(*grab(&m.f.over), Some(Some(String::new())));
    assert!(m.f.heard("120 fichiers") && !m.file.exists());
}

/// Un invité malveillant : mauvais chemins, commandes, copie qui voudrait changer quelque chose, fichier menteur.
#[test]
fn invite_malveillant() {
    let t = Team::new();
    t.a.write("a.md", "original");
    t.a.write(".notes/projet.json", "{}");
    let talk = |mode: Mode, list: Vec<Msg>, chunk: &[u8]| {
        let (x, mut y) = pair();
        t.host.blocking_send(Ev::Enter { who: "?".into(), mode, ch: x }).ok().unwrap();
        let l = Line::new(y.tx.clone());
        l.send(&Msg::Hello { version: VERSION });
        for m in list {
            match m {
                Msg::File { p, h, was, .. } => l.put(&p, &h, was, chunk.to_vec()),
                m => l.send(&m),
            }
        }
        std::thread::sleep(Duration::from_millis(100));
        l.send(&Msg::Get { p: "../appli/data.json".into() });
        let mut inbox = Inbox::default();
        let mut got = vec![];
        let end = Instant::now() + Duration::from_millis(900);
        while Instant::now() < end {
            match y.rx.try_recv() {
                Ok(b) => if let Ok(Some(Frame::Msg(m))) = inbox.feed(b) { got.push(*m) },
                Err(_) => std::thread::sleep(Duration::from_millis(5)),
            }
        }
        got
    };
    let h = disque::digest(b"pirate");
    let put = |p: &str, was: Option<String>| Msg::File { p: p.into(), h: h.clone(), n: 6, was };
    let was = Some(disque::digest(b"original"));
    let got = talk(Mode::Ensemble, vec![put("../dehors.md", None)], b"pirate");
    assert!(got.contains(&Msg::Done { p: "../dehors.md".into(), ok: false }) && got.contains(&Msg::Missing { p: "../appli/data.json".into() }));
    talk(Mode::Ensemble, vec![put(".notes/projet.json", Some(disque::digest(b"{}")))], b"pirate");
    talk(Mode::Ensemble, vec![put("virus.exe", None)], b"pirate");
    talk(Mode::Ensemble, vec![put("a.md", None)], b"pirate"); // ne sait pas ce qu'il remplace
    talk(Mode::Ensemble, vec![put("b.md", None)], b"menteu"); // pas le contenu annoncé
    talk(Mode::Copie, vec![put("a.md", was.clone())], b"pirate");
    talk(Mode::Copie, vec![Msg::Del { list: vec![("a.md".into(), was.clone().unwrap())] }], b"");
    talk(Mode::Ensemble, vec![Msg::Del { list: vec![("../appli".into(), "d".into()), (".notes/projet.json".into(), disque::digest(b"{}")), ("a.md".into(), "autre".into())] }], b"");
    talk(Mode::Ensemble, vec![Msg::Move { list: vec![("a.md".into(), "../x.md".into()), ("a.md".into(), ".git/hooks/x".into()), ("a.md".into(), "x.exe".into())] }, Msg::Mkdir { p: "../y".into() }], b"");
    assert_eq!(t.a.read("a.md").as_deref(), Some("original"));
    assert_eq!(t.a.read(".notes/projet.json").as_deref(), Some("{}"));
    assert_eq!(std::fs::read_dir(&t.a.root).unwrap().count(), 2);
    assert_eq!(std::fs::read_dir(&t.a.dir).unwrap().count(), 3);
    // et la demande correcte passe
    talk(Mode::Ensemble, vec![put("a.md", was)], b"pirate");
    assert_eq!(t.a.read("a.md").as_deref(), Some("pirate"));
}

/// Presque tout disparaît d'un coup : on demande, et on peut tout remettre.
#[test]
fn beaucoup_de_fichiers_disparus() {
    let t = Team::new();
    for i in 0..30 {
        t.a.write(&format!("n{i}.md"), &format!("contenu {i}"));
    }
    let m = t.mate("Tom", Mode::Ensemble);
    quiet(&t, &m);
    let clear = |f: &Fake| (0..30).for_each(|i| { let _ = std::fs::remove_file(f.root.join(format!("n{i}.md"))); });
    clear(&m.f);
    until("question", || grab(&m.f.status).hold == Some(("there", 30)));
    assert_eq!(t.a.files().len(), 30);
    m.tx.blocking_send(Ev::Answer(false)).ok().unwrap();
    until("remis", || m.f.files().len() == 30);
    quiet(&t, &m);
    clear(&t.a);
    until("question", || grab(&m.f.status).hold == Some(("here", 30)));
    m.tx.blocking_send(Ev::Answer(true)).ok().unwrap();
    until("enlevés", || m.f.files().is_empty());
    assert_eq!(m.f.trashed().len(), 30);
    // dossier de l'hôte introuvable (clé retirée) : rien n'est supprimé chez l'invité
    t.a.write("seul.md", "x");
    quiet(&t, &m);
    std::fs::rename(&t.a.root, t.a.dir.join("parti")).unwrap();
    std::thread::sleep(Duration::from_millis(2500));
    assert_eq!(m.f.files().len(), 1);
}

/// Au hasard : trois personnes changent tout en même temps, avec des coupures. À la fin, tout le monde a
/// les mêmes fichiers, et chaque contenu écrit existe encore quelque part.
#[test]
fn au_hasard() {
    let turns: usize = std::env::var("NOTES_COMMUN_TOURS").ok().and_then(|x| x.parse().ok()).unwrap_or(40);
    let mut r: u64 = std::env::var("NOTES_COMMUN_GRAINE").ok().and_then(|x| x.parse().ok()).unwrap_or(0x9E37_79B9_7F4A_7C15);
    let mut n = move |max: usize| {
        r ^= r << 13;
        r ^= r >> 7;
        r ^= r << 17;
        (r % max as u64) as usize
    };
    let t = Team::new();
    for i in 0..6 {
        t.a.write(&format!("f{i}.md"), &format!("départ {i}"));
    }
    let mut mates = [t.mate("Tom", Mode::Ensemble), t.mate("Zoé", Mode::Ensemble)];
    let mut written: Vec<String> = vec![];
    for turn in 0..turns {
        let f = match n(3) { 0 => &t.a, i => &mates[i - 1].f };
        let list: Vec<String> = f.files().into_keys().collect();
        let name = |k: usize| ["a", "b", "Dossier/c", "Dossier/Sous/d", "é", "f0", "f1"][k % 7].to_string() + ".md";
        match n(10) {
            0..=4 => {
                let p = if list.is_empty() || n(3) == 0 { name(n(7)) } else { list[n(list.len())].clone() };
                let text = format!("contenu {turn} de {p}");
                // remplacé exprès, par quelqu'un qui le voyait
                let was = f.read(&p);
                written.retain(|w| Some(w) != was.as_ref());
                f.write(&p, &text);
                written.push(text);
            }
            5 | 6 if !list.is_empty() => {
                let (a, b) = (list[n(list.len())].clone(), name(n(7)));
                if !f.root.join(&b).exists() {
                    std::fs::create_dir_all(f.root.join(&b).parent().unwrap()).unwrap();
                    let _ = std::fs::rename(f.root.join(a), f.root.join(b));
                }
            }
            7 if !list.is_empty() => {
                let p = f.root.join(&list[n(list.len())]);
                written.retain(|w| std::fs::read_to_string(&p).map_or(true, |x| x != *w));
                let _ = std::fs::remove_file(p);
            }
            8 => mates[n(2)].unplug(),
            9 => { let i = n(2); t.plug(&mut mates[i], Mode::Ensemble) }
            _ => {}
        }
        std::thread::sleep(Duration::from_millis(n(400) as u64));
    }
    for m in &mut mates {
        t.plug(m, Mode::Ensemble);
    }
    let end = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(3000));
        for m in &mates {
            if grab(&m.f.status).hold.is_some() {
                m.tx.blocking_send(Ev::Answer(false)).ok().unwrap();
            }
        }
        if mates.iter().all(|m| m.f.files() == t.a.files() && m.f.state() == "ready") {
            break;
        }
        assert!(end.elapsed() < Duration::from_secs(40), "hôte {:#?}\nTom {:#?}\nZoé {:#?}", t.a.files(), mates[0].f.files(), mates[1].f.files());
    }
    // rien ne s'est perdu en route : ni remplacé ni supprimé exprès, donc encore quelque part
    let all: Vec<String> = [&t.a, &mates[0].f, &mates[1].f].iter().flat_map(|f| f.files().into_values().chain(f.trashed())).collect();
    for w in &written {
        let kept = all.contains(w) || [&t.a, &mates[0].f, &mates[1].f].iter().any(|f| { let s = grab(&f.store); s.data.notes.iter().any(|n| s.history.holds(n.id, w)) });
        assert!(kept, "perdu : {w}\n{:#?}", t.a.files());
    }
}

/// Mesures sur un gros projet : `cargo test --release mesures_projet -- --ignored --nocapture`.
#[test]
#[ignore]
fn mesures_projet() {
    let t = Team::new();
    for i in 0..4500 {
        t.a.write(&format!("Dossier {}/Note {i}.md", i % 60), &format!("# Note {i}\n\n{}", "du texte ".repeat(400)));
    }
    std::fs::write(t.a.root.join("film.bin"), vec![3u8; 50 << 20]).unwrap();
    let at = Instant::now();
    let tree = Scanner::default().read(&t.a.root, &Tree::new()).unwrap();
    println!("première lecture : {:?}", at.elapsed());
    let at = Instant::now();
    Scanner::default().read(&t.a.root, &tree).unwrap();
    println!("lecture suivante : {:?}", at.elapsed());
    let at = Instant::now();
    let m = t.mate("Tom", Mode::Ensemble);
    while m.f.state() != "ready" {
        std::thread::sleep(Duration::from_millis(20));
        assert!(at.elapsed() < Duration::from_secs(100));
    }
    println!("tout reçu : {:?}", at.elapsed());
    for _ in 0..3 {
        let at = Instant::now();
        m.f.write("Dossier 1/Note 1.md", &format!("{:?}", Instant::now()));
        while t.a.read("Dossier 1/Note 1.md") != m.f.read("Dossier 1/Note 1.md") {
            std::thread::sleep(Duration::from_millis(5));
        }
        println!("un changement arrive en {:?}", at.elapsed());
    }
}
