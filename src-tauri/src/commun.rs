//! Projet partagé : tout un dossier, pour en donner une copie ou pour y travailler à deux.
//!
//! Chacun a tous les fichiers chez lui. Celui qui partage (`hote.rs`) a la liste qui fait foi ; celui qui a
//! rejoint (`invite.rs`) compare, fichier par fichier, et règle les différences. Une note affichée par un
//! invité est écrite à deux, en direct, par `ensemble.rs`, dans la même connexion (`fil.rs`). Le lien et la
//! connexion sont dans `partage.rs`. Rien n'est supprimé pour de bon (`disque.rs`).
//!
//! Chaque projet suivi a son fil (`Ev` = ce qui lui arrive) : aucune lecture de fichier dans la fenêtre.

mod disque;
#[cfg(test)]
mod essais;
mod fil;
mod hote;
mod invite;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::async_runtime::{channel, Receiver, Sender};
use tauri::{AppHandle, Emitter, Manager};

use crate::ensemble;
use crate::partage::{Channel, Mode};
use crate::store::{self, Store};
use fil::{Frame, Person};
pub use invite::Memo;

/// L'application vue d'ici (remplacée dans les essais).
pub trait Home: Send + Sync + 'static {
    fn store(&self, f: &mut dyn FnMut(&mut Store));
    fn say(&self, payload: Value);
    fn ens(&self) -> Arc<ensemble::Hub>;
    fn status(&self, s: Status);
    /// Ce projet n'est plus suivi ; `why` : le partage est fini pour de bon (« » : rien à dire).
    fn over(&self, root: &Path, why: Option<&str>);
    fn trash(&self, path: &Path) -> bool {
        store::send_to_trash(path)
    }
}

/// Ce qui arrive au fil d'un projet.
pub enum Ev {
    Tick,
    /// Quelqu'un entre (hôte), ou la connexion est là (invité).
    Enter { who: String, mode: Mode, ch: Channel },
    Frame(u32, Option<Frame>),
    /// La note à deux d'un invité est finie.
    Over(u32, u32),
    /// Note affichée ici.
    View { note: Option<u64> },
    /// Réponse à « beaucoup de fichiers ont disparu ».
    Answer(bool),
    /// Projet refermé dans Notes.
    Cut,
    /// Le lien ne marche plus.
    Lost(String),
    Stop,
}

/// État montré en haut de l'arbre.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Status {
    pub root: String,
    /// « host » ou « guest ».
    pub role: &'static str,
    /// Nom de celui qui partage (chez un invité).
    pub who: String,
    /// On reçoit une copie.
    pub copy: bool,
    /// `off` (personne), `wait` (l'autre n'est pas là), `sync`, `ready`, `away` (dossier introuvable).
    pub state: &'static str,
    pub people: Vec<Person>,
    pub percent: u32,
    /// Beaucoup de fichiers disparus : « here » (chez l'hôte, à enlever ici ?) ou « there », et combien.
    pub hold: Option<(&'static str, usize)>,
}

/// Temps entre deux lectures du dossier, d'après la durée d'une lecture.
fn pace(took: Duration) -> Duration {
    (took * 15).clamp(Duration::from_millis(1200), Duration::from_secs(20))
}
/// Chemin dans le projet, avec des « / ».
fn inside(root: &Path, path: &Path) -> Option<String> {
    if !store::is_under(path, root) {
        return None;
    }
    let parts: Option<Vec<String>> = path.components().skip(root.components().count()).map(|c| c.as_os_str().to_str().map(str::to_string)).collect();
    parts.map(|p| p.join("/")).filter(|p| !p.is_empty())
}
fn rel_of(home: &dyn Home, root: &Path, note: u64) -> Option<String> {
    let mut out = None;
    home.store(&mut |s| out = s.data.notes.iter().find(|n| n.id == note && n.sealed.is_none()).and_then(|n| n.path.as_deref()).and_then(|p| inside(root, Path::new(p))));
    out
}
/// Notes connues de Notes dans ce projet.
fn notes_under(home: &dyn Home, root: &Path) -> HashMap<u64, String> {
    let mut out = HashMap::new();
    home.store(&mut |s| out = s.data.notes.iter().filter_map(|n| Some((n.id, inside(root, Path::new(n.path.as_deref()?))?))).collect());
    out
}

/// Ce qu'un ami voit avant d'accepter : (fichiers, octets).
pub fn weigh(root: &Path) -> Result<(usize, u64), &'static str> {
    let t = disque::Scanner::default().read(root, &disque::Tree::new()).map_err(disque::Stop::text)?;
    Ok((t.values().filter(|i| i.hash != disque::DIR).count(), t.values().map(|i| i.size).sum()))
}

/// Donne au fil du projet tout ce qui arrive par cette connexion.
async fn listen(rx: &mut Receiver<Vec<u8>>, me: &Sender<Ev>, id: u32) {
    let mut inbox = fil::Inbox::default();
    while let Some(b) = rx.recv().await {
        let Ok(f) = inbox.feed(b) else { return };
        if let Some(f) = f {
            if me.send(Ev::Frame(id, Some(f))).await.is_err() {
                return;
            }
        }
    }
}
/// Un évènement toutes les 300 ms tant que le fil écoute.
fn beat(tx: Sender<Ev>) {
    std::thread::spawn(move || {
        while tx.blocking_send(Ev::Tick).is_ok() {
            std::thread::sleep(Duration::from_millis(300));
        }
    });
}
fn start_host(home: Arc<dyn Home>, root: PathBuf) -> Sender<Ev> {
    let (tx, rx) = channel(256);
    let h = hote::Host::new(home, root, tx.clone());
    std::thread::spawn(move || h.run(rx));
    beat(tx.clone());
    tx
}
fn start_guest(home: Arc<dyn Home>, memo: Memo, file: PathBuf, name: String) -> Sender<Ev> {
    let (tx, rx) = channel(256);
    let g = invite::Guest::new(home, memo, file, name, tx.clone());
    std::thread::spawn(move || g.run(rx));
    beat(tx.clone());
    tx
}

/* ------------------------------ application ------------------------------ */

struct App(AppHandle);
impl Home for App {
    fn store(&self, f: &mut dyn FnMut(&mut Store)) {
        f(&mut crate::lock(&self.0.state::<crate::Db>()));
    }
    fn say(&self, payload: Value) {
        let _ = self.0.emit_to("main", "commun", payload);
    }
    fn ens(&self) -> Arc<ensemble::Hub> {
        ensemble::hub(&self.0).clone()
    }
    fn status(&self, s: Status) {
        self.say(json!({ "kind": "state", "status": s }));
        let mut t = teams();
        t.status.retain(|x| (&x.root, x.role) != (&s.root, s.role));
        t.status.push(s);
    }
    fn over(&self, root: &Path, why: Option<&str>) {
        {
            let mut t = teams();
            t.status.retain(|x| Path::new(&x.root) != root);
            if why.is_some() {
                t.memos.retain(|m| m.dossier != root);
            }
        }
        self.say(json!({ "kind": "over", "root": root, "why": why }));
    }
}

#[derive(Default)]
struct Teams {
    /// Dossier de l'appli.
    dir: PathBuf,
    /// Projets rejoints (sans leurs empreintes, relues au besoin).
    memos: Vec<Memo>,
    hosts: Vec<(PathBuf, Sender<Ev>)>,
    guests: Vec<(String, Sender<Ev>)>,
    status: Vec<Status>,
    note: Option<u64>,
}
static TEAMS: OnceLock<Mutex<Teams>> = OnceLock::new();
fn teams() -> MutexGuard<'static, Teams> {
    TEAMS.get_or_init(Default::default).lock().unwrap_or_else(|e| e.into_inner())
}
impl Teams {
    fn file(&self, id: &str) -> PathBuf {
        self.dir.join("projets-partages").join(format!("{id}.json"))
    }
    fn guest(&self, id: &str) -> Option<Sender<Ev>> {
        self.guests.iter().find(|(x, tx)| x == id && !tx.is_closed()).map(|x| x.1.clone())
    }
    fn start(&mut self, app: &AppHandle, memo: Memo) -> Sender<Ev> {
        let tx = start_guest(Arc::new(App(app.clone())), memo.clone(), self.file(&memo.id), crate::partage::my_name());
        self.guests.retain(|(x, t)| *x != memo.id && !t.is_closed());
        self.guests.push((memo.id, tx.clone()));
        tx
    }
}
fn read_memo(file: &Path) -> Option<Memo> {
    serde_json::from_slice(&std::fs::read(file).ok()?).ok()
}

/// Au lancement : les projets déjà rejoints. Aucun ne se connecte avant d'être ouvert (`commun_view`).
pub fn init(dir: &Path) {
    let mut t = teams();
    t.dir = dir.to_path_buf();
    let Ok(rd) = std::fs::read_dir(dir.join("projets-partages")) else { return };
    t.memos = rd.flatten().filter_map(|e| read_memo(&e.path())).map(|m| Memo { base: Default::default(), ..m }).collect();
}

/// Quelqu'un vient d'ouvrir le lien du projet `root`.
pub async fn host(app: &AppHandle, root: &Path, who: String, mode: Mode, ch: Channel) {
    let (tx, note) = {
        let mut t = teams();
        t.hosts.retain(|h| !h.1.is_closed());
        let tx = match t.hosts.iter().find(|h| h.0 == root) {
            Some(h) => h.1.clone(),
            None => {
                let tx = start_host(Arc::new(App(app.clone())), root.to_path_buf());
                t.hosts.push((root.to_path_buf(), tx.clone()));
                tx
            }
        };
        (tx, t.note)
    };
    let _ = tx.send(Ev::Enter { who, mode, ch }).await;
    let _ = tx.send(Ev::View { note }).await;
}

/// L'utilisateur accepte le projet de quelqu'un : un nouveau dossier dans « Projets Notes », qui se remplit.
pub async fn join(app: &AppHandle, title: &str, qui: &str, lien: String, mode: Mode, ch: Channel) -> Result<(String, PathBuf), String> {
    let dossier = store::simplify_path(crate::project::new_project_dir(None, title)?);
    let mut b = [0u8; 8];
    getrandom::getrandom(&mut b).map_err(|e| e.to_string())?;
    let memo = Memo { id: b.iter().map(|x| format!("{x:02x}")).collect(), lien, dossier: dossier.clone(), qui: qui.into(), mode, fini: None, base: Default::default() };
    let tx = {
        let mut t = teams();
        std::fs::create_dir_all(t.dir.join("projets-partages")).map_err(|e| e.to_string())?;
        store::write_private(&t.file(&memo.id), &serde_json::to_vec(&memo).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        t.memos.push(memo.clone());
        t.start(app, memo.clone())
    };
    let _ = tx.send(Ev::Enter { who: qui.into(), mode, ch }).await;
    Ok((memo.id, dossier))
}
/// La connexion est revenue.
pub async fn again(id: &str, ch: Channel) {
    let tx = teams().guest(id);
    if let Some(tx) = tx {
        let _ = tx.send(Ev::Enter { who: String::new(), mode: Mode::Ensemble, ch }).await;
    }
}
/// Ce projet est-il encore ouvert ici (faut-il s'y reconnecter) ?
pub fn wanted(id: &str) -> bool {
    teams().guest(id).is_some()
}
pub async fn lost(id: &str, why: &str) {
    let tx = teams().guest(id);
    if let Some(tx) = tx {
        let _ = tx.send(Ev::Lost(why.into())).await;
    }
}
/// Le dossier d'un projet a changé de nom, ou le projet n'est plus dans Notes (`None`).
pub fn root_moved(from: &Path, to: Option<&Path>) {
    crate::partage::project_moved(from, to);
    let mut t = teams();
    let ids: Vec<String> = t.memos.iter().filter(|m| m.dossier == from).map(|m| m.id.clone()).collect();
    for (_, tx) in t.guests.iter().filter(|g| ids.contains(&g.0)) {
        let _ = tx.try_send(Ev::Stop);
    }
    for id in ids {
        let file = t.file(&id);
        t.guests.retain(|g| g.0 != id);
        match to {
            Some(to) => {
                // le fil d'avant vient peut-être d'écrire ses empreintes
                std::thread::sleep(Duration::from_millis(300));
                if let Some(m) = read_memo(&file) {
                    let _ = serde_json::to_vec(&Memo { dossier: to.into(), ..m }).map(|j| store::write_private(&file, &j));
                }
                for m in t.memos.iter_mut().filter(|m| m.id == id) {
                    m.dossier = to.into();
                }
            }
            None => {
                let _ = std::fs::remove_file(&file);
                t.memos.retain(|m| m.id != id);
            }
        }
    }
}
/// Le projet partagé par quelqu'un qui contient ce fichier : nom de cette personne.
pub fn owner(path: &Path) -> Option<String> {
    teams().memos.iter().find(|m| m.mode == Mode::Ensemble && store::is_under(path, &m.dossier)).map(|m| m.qui.clone())
}
/// Notes se ferme.
pub fn close_all() {
    let list: Vec<Sender<Ev>> = { let t = teams(); t.hosts.iter().map(|h| h.1.clone()).chain(t.guests.iter().map(|g| g.1.clone())).filter(|x| !x.is_closed()).collect() };
    for tx in &list {
        let _ = tx.try_send(Ev::Stop);
    }
    for _ in 0..16 {
        if list.iter().all(|x| x.is_closed()) {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// Projets partagés suivis en ce moment, et ceux rejoints autrefois (`qui` les partage).
#[tauri::command]
pub async fn commun_status() -> Value {
    let t = teams();
    json!({ "status": t.status, "joined": t.memos.iter().map(|m| json!({ "root": m.dossier, "who": m.qui })).collect::<Vec<_>>() })
}
/// Ce qui est affiché ici : projet ouvert et note. Un projet rejoint se connecte quand on l'ouvre.
#[tauri::command]
pub async fn commun_view(app: AppHandle, root: Option<String>, note: Option<u64>) {
    let root = root.map(PathBuf::from);
    let mut out = vec![];
    {
        let mut t = teams();
        t.note = note;
        out.extend(t.hosts.iter().map(|h| (h.1.clone(), Ev::View { note })));
        let memos: Vec<Memo> = t.memos.clone();
        for m in memos {
            let open = root.as_ref().is_some_and(|r| store::same_path(r, &m.dossier));
            match (t.guest(&m.id), open) {
                (Some(tx), true) => out.push((tx, Ev::View { note })),
                (Some(tx), false) => out.push((tx, Ev::Cut)),
                (None, true) => {
                    let Some(memo) = read_memo(&t.file(&m.id)).filter(|m| m.fini.is_none()) else { continue };
                    let lien = memo.lien.clone();
                    let tx = t.start(&app, memo);
                    out.push((tx, Ev::View { note }));
                    crate::partage::dial(m.id.clone(), lien, None);
                }
                _ => {}
            }
        }
    }
    for (tx, ev) in out {
        let _ = tx.send(ev).await;
    }
}
fn by_root(root: &str) -> Option<(Memo, Option<Sender<Ev>>)> {
    let t = teams();
    let m = t.memos.iter().find(|m| store::same_path(&m.dossier, Path::new(root)))?;
    Some((m.clone(), t.guest(&m.id)))
}
/// Beaucoup de fichiers ont disparu d'un côté : les enlever aussi de l'autre, ou les remettre.
#[tauri::command]
pub async fn commun_answer(root: String, yes: bool) {
    if let Some((_, Some(tx))) = by_root(&root) {
        let _ = tx.send(Ev::Answer(yes)).await;
    }
}
/// Ne plus suivre ce projet : le dossier et ses fichiers restent ici.
#[tauri::command]
pub async fn commun_leave(root: String) {
    let Some((m, tx)) = by_root(&root) else { return };
    match tx {
        Some(tx) => {
            let _ = tx.send(Ev::Lost(String::new())).await;
        }
        None => {
            let mut t = teams();
            let _ = std::fs::remove_file(t.file(&m.id));
            t.memos.retain(|x| x.id != m.id);
        }
    }
}
