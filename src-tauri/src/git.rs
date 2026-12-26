//! Git dans les projets : état des fichiers, comparaison, versions (commits), envoi et réception,
//! branches, historique et retour à une ancienne version.
//!
//! Notes lance le programme `git` de l'ordinateur ; elle ne parle jamais elle-même à GitHub et ne
//! voit aucun mot de passe : la connexion est demandée par Git (Git Credential Manager sous Windows).
//!
//! Prudence :
//! - un dépôt venu d'ailleurs peut contenir des réglages ou des « hooks » qui lancent des programmes
//!   (`filter.*.clean` tourne même pour un simple `git status`). Rien n'est lancé dans un tel dépôt
//!   tant que l'utilisateur n'a pas accepté (`risks`, `trust`) ;
//! - « annuler les changements » et « revenir à cette version » mettent d'abord le fichier actuel
//!   dans la Corbeille ;
//! - les chemins sont toujours pris au mot (`GIT_LITERAL_PATHSPECS`) et passés après `--` ;
//! - une seule opération qui écrit à la fois (`WRITE`).


use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;

/// Fichiers listés au plus dans l'état du dépôt.
const MAX_FILES: usize = 3000;
/// Taille maximale d'une comparaison montrée (au-delà : coupée).
const MAX_DIFF: usize = 1_500_000;
const LOCAL: Duration = Duration::from_secs(60);
/// Envoi / réception : la fenêtre de connexion peut attendre l'utilisateur.
const NETWORK: Duration = Duration::from_secs(600);

static WRITE: Mutex<()> = Mutex::new(());
/// Opération réseau en cours : numéro du processus et demande d'arrêt.
static NET_PID: AtomicU32 = AtomicU32::new(0);
static NET_STOP: AtomicBool = AtomicBool::new(false);
static TRUST_FILE: OnceLock<PathBuf> = OnceLock::new();

/// Fichier où sont notés les dépôts acceptés (dossier de l'appli).
pub fn set_data_dir(dir: &Path) {
    let _ = TRUST_FILE.set(dir.join("git-confiance.json"));
}

/* ------------------------------ lancer git ------------------------------ */

/// Programme `git`, ou `None` s'il n'est pas installé.
fn git_exe() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        for base in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            if let Some(b) = std::env::var_os(base) {
                for rel in [r"Git\cmd\git.exe", r"Programs\Git\cmd\git.exe"] {
                    let p = Path::new(&b).join(rel);
                    if p.is_file() {
                        return Some(p);
                    }
                }
            }
        }
    }
    let p = crate::run::which("git", &crate::run::fresh_path())?;
    // macOS : /usr/bin/git n'est qu'un raccourci qui propose d'installer les outils d'Apple
    #[cfg(target_os = "macos")]
    if p == Path::new("/usr/bin/git") && !Command::new("xcode-select").arg("-p").output().is_ok_and(|o| o.status.success()) {
        return None;
    }
    Some(p)
}

struct Out {
    code: Option<i32>,
    out: Vec<u8>,
    err: String,
}
impl Out {
    fn ok(&self) -> bool {
        self.code == Some(0)
    }
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.out).into_owned()
    }
}

/// Lance git dans `cwd`. `input` : texte donné sur l'entrée. `max` : sortie gardée au plus.
fn git_full(cwd: &Path, args: &[&str], input: Option<&[u8]>, limit: Duration, net: bool, max: usize) -> Result<Out, String> {
    let exe = git_exe().ok_or(MISSING)?;
    let mut cmd = Command::new(exe);
    cmd.args(["-c", "core.quotepath=false", "-c", "color.ui=false", "-c", "core.fsmonitor=false", "-c", "core.pager=cat", "-c", "protocol.ext.allow=never"]);
    cmd.args(args).current_dir(cwd);
    // messages en anglais (lus par `french`), jamais de question dans une console invisible ni d'éditeur
    cmd.env("LC_ALL", "C").env("LANGUAGE", "C").env("GIT_TERMINAL_PROMPT", "0").env("GIT_LITERAL_PATHSPECS", "1");
    cmd.env("GIT_EDITOR", "true").env("GIT_MERGE_AUTOEDIT", "no").env("GIT_OPTIONAL_LOCKS", "0");
    // variables d'un git parent (Notes lancée depuis un hook…) : elles viseraient un autre dépôt
    for k in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY"] {
        cmd.env_remove(k);
    }
    cmd.env("PATH", crate::run::fresh_path());
    cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    crate::run::no_window(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| format!("Impossible de lancer Git : {e}"))?;
    let writer = input.map(|i| {
        let (mut stdin, i) = (child.stdin.take().unwrap(), i.to_vec());
        std::thread::spawn(move || {
            let _ = stdin.write_all(&i);
        })
    });
    let (mut so, mut se) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
    let read_out = std::thread::spawn(move || {
        let (mut v, mut buf) = (Vec::new(), [0u8; 65536]);
        while let Ok(n) = so.read(&mut buf) {
            if n == 0 {
                break;
            }
            if v.len() < max {
                v.extend_from_slice(&buf[..n.min(max - v.len())]);
            }
        }
        v
    });
    let read_err = std::thread::spawn(move || {
        let mut v = Vec::new();
        let _ = se.read_to_end(&mut v);
        String::from_utf8_lossy(&v).into_owned()
    });
    if net {
        NET_STOP.store(false, Ordering::SeqCst);
        NET_PID.store(child.id(), Ordering::SeqCst);
    }
    let start = Instant::now();
    let mut wait = 4;
    let code = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Ok(s.code()),
            Ok(None) => {}
            Err(e) => break Err(format!("Git s'est arrêté : {e}")),
        }
        if net && NET_STOP.load(Ordering::SeqCst) {
            crate::run::kill_tree(&mut child);
            break Err("Annulé.".into());
        }
        if start.elapsed() > limit {
            crate::run::kill_tree(&mut child);
            break Err("Git met trop de temps à répondre : opération arrêtée.".into());
        }
        std::thread::sleep(Duration::from_millis(wait));
        wait = (wait * 2).min(50);
    };
    if net {
        NET_PID.store(0, Ordering::SeqCst);
    }
    if let Some(w) = writer {
        let _ = w.join();
    }
    let code = code?;
    Ok(Out { code, out: read_out.join().unwrap_or_default(), err: read_err.join().unwrap_or_default() })
}
fn git(cwd: &Path, args: &[&str]) -> Result<Out, String> {
    git_full(cwd, args, None, LOCAL, false, 64 << 20)
}
/// Comme `git`, mais un code d'erreur devient un message en français.
fn git_ok(cwd: &Path, args: &[&str]) -> Result<Out, String> {
    let o = git(cwd, args)?;
    if o.ok() { Ok(o) } else { Err(french(&o)) }
}
/// Une ligne de réponse, ou `None` si la commande échoue ou ne répond rien.
fn line(cwd: &Path, args: &[&str]) -> Option<String> {
    let o = git(cwd, args).ok().filter(Out::ok)?;
    Some(o.text().trim().to_string()).filter(|s| !s.is_empty())
}
/// Arrête l'envoi, la réception ou la copie en cours.
pub fn cancel() -> bool {
    let on = NET_PID.load(Ordering::SeqCst) != 0;
    if on {
        NET_STOP.store(true, Ordering::SeqCst);
    }
    on
}

const MISSING: &str = "GIT_ABSENT";

/// Message d'erreur de git, en français quand on le reconnaît.
fn french(o: &Out) -> String {
    let e = hide_passwords(if o.err.trim().is_empty() { std::str::from_utf8(&o.out).unwrap_or("") } else { &o.err });
    let has = |s: &str| e.contains(s);
    let msg = if has("Author identity unknown") || has("Please tell me who you are") || has("empty ident name") {
        "IDENTITE"
    } else if has("nothing to commit") || has("nothing added to commit") || has("no changes added to commit") {
        "Rien à enregistrer : aucun fichier choisi n'a changé."
    } else if has("terminal prompts disabled") || has("could not read Username") || has("could not read Password") || has("Authentication failed") || has("Invalid username or") {
        "CONNEXION"
    } else if has("Permission denied (publickey") || has("Host key verification failed") {
        "Le serveur a refusé ta clé SSH. Vérifie-la, ou utilise l'adresse du dépôt qui commence par https://."
    } else if has("[rejected]") || has("non-fast-forward") || has("fetch first") {
        "Il y a des changements en ligne que tu n'as pas encore. Reçois-les d'abord, puis envoie."
    } else if has("protected branch") || has("GH006") || has("GH013") {
        "Cette branche est protégée sur le serveur : envoie ton travail sur une autre branche."
    } else if has("exceeds GitHub's file size limit") || has("GH001") {
        "Un fichier de plus de 100 Mo est refusé par GitHub. Retire-le de tes versions, ou ajoute-le à .gitignore."
    } else if has("GH007") {
        "GitHub refuse d'envoyer ton adresse e-mail privée. Utilise ton adresse « noreply » de GitHub dans l'identité Git."
    } else if has("error: 403") || has("Write access to repository not granted") || has("Permission to") {
        "Le serveur a refusé : ce compte n'a pas le droit d'écrire dans ce dépôt."
    } else if has("Repository not found") || has("not found") && has("repository") || has("does not appear to be a git repository") {
        "Dépôt introuvable : vérifie son adresse, et que ton compte y a accès."
    } else if has("Could not resolve host") || has("unable to access") || has("Failed to connect") || has("Connection timed out") || has("Connection refused") {
        "Impossible de joindre le serveur. Vérifie ta connexion à Internet."
    } else if has("would be overwritten by") {
        "Tu as des changements pas encore enregistrés dans les mêmes fichiers. Enregistre d'abord une version, puis recommence."
    } else if has("CONFLICT") || has("Automatic merge failed") || has("fix conflicts") || has("unmerged files") || has("Exiting because of an unresolved conflict") {
        "CONFLIT"
    } else if has("have diverged") || has("divergent branches") {
        "Ta version et celle en ligne ont toutes les deux changé : reçois d'abord les changements."
    } else if has("refusing to merge unrelated histories") {
        "Le dépôt en ligne n'a rien en commun avec ce projet (il contient déjà d'autres fichiers). Utilise un dépôt vide."
    } else if has("already exists") && has("branch") {
        "Une branche porte déjà ce nom."
    } else if has("is not a valid branch name") {
        "Ce nom de branche n'est pas possible : ni espace, ni accent bizarre, ni « .. »."
    } else if has("already checked out") || has("already used by worktree") {
        "Cette branche est déjà ouverte dans un autre dossier."
    } else if has("index.lock") {
        "Git est déjà occupé dans ce dépôt (autre programme ?). S'il ne se passe plus rien, supprime le fichier « .git/index.lock »."
    } else if has("dubious ownership") {
        "Ce dossier appartient à un autre utilisateur de l'ordinateur : Git refuse d'y travailler."
    } else if has("already exists and is not an empty directory") {
        "Ce dossier existe déjà et n'est pas vide."
    } else if has("Please commit your changes or stash them") {
        "Enregistre d'abord une version de tes changements, puis recommence."
    } else {
        // une ligne qui dit quelque chose, sans « error: » ni « fatal: »
        let l = e.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("hint:"));
        let best = l.clone().find(|l| l.starts_with("fatal:") || l.starts_with("error:") || l.starts_with("remote: error")).or_else(|| l.last()).unwrap_or("");
        let best = best.trim_start_matches("fatal: ").trim_start_matches("error: ").trim_start_matches("remote: ");
        return if best.is_empty() { "Git a échoué sans donner de raison.".into() } else { format!("Git : {}", best.chars().take(300).collect::<String>()) };
    };
    msg.into()
}

/// `https://moi:motdepasse@serveur` -> `https://serveur` (messages et adresses affichées).
fn hide_passwords(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find("://") {
        let (head, tail) = rest.split_at(i + 3);
        out.push_str(head);
        let end = tail.find(|c: char| c == '/' || c.is_whitespace() || c == '\'' || c == '"').unwrap_or(tail.len());
        rest = match tail[..end].rfind('@') {
            Some(at) => &tail[at + 1..],
            None => tail,
        };
    }
    out.push_str(rest);
    out
}

/* ------------------------------ confiance ------------------------------ */

/// Réglages du dépôt et « hooks » qui peuvent lancer un programme.
fn risks(cwd: &Path, git_dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    // --show-scope manque aux vieux git : on lit le fichier du dépôt (et celui de l'arbre de travail)
    for scope in ["--local", "--worktree"] {
        let Ok(o) = git(cwd, &["config", scope, "--includes", "-z", "--list"]) else { continue };
        for item in o.text().split('\0').filter(|s| !s.is_empty()) {
            let (key, value) = item.split_once('\n').unwrap_or((item, ""));
            let k = key.to_ascii_lowercase();
            let v = value.trim();
            let lfs = v.starts_with("git-lfs ");
            let bad = (k.starts_with("filter.") && (k.ends_with(".clean") || k.ends_with(".smudge") || k.ends_with(".process")) && !lfs)
                || (k.starts_with("diff.") && (k.ends_with(".command") || k.ends_with(".textconv")))
                || (k.starts_with("merge.") && k.ends_with(".driver"))
                || matches!(k.as_str(), "core.sshcommand" | "core.askpass" | "core.gitproxy" | "core.hookspath" | "core.editor" | "sequence.editor" | "gpg.program" | "diff.external" | "core.alternaterefscommand" | "ssh.variant")
                || (k.starts_with("gpg.") && k.ends_with(".program"))
                || (k.starts_with("credential.") && k.ends_with("helper"))
                || (k.starts_with("remote.") && (k.ends_with(".uploadpack") || k.ends_with(".receivepack") || k.ends_with(".vcs")))
                || k.starts_with("include.")
                || k.starts_with("includeif.");
            if bad && !v.is_empty() {
                let r = format!("{key} = {}", v.chars().take(160).collect::<String>());
                if !out.contains(&r) {
                    out.push(r);
                }
            }
        }
    }
    let common = line(cwd, &["rev-parse", "--git-common-dir"]).map(|d| cwd.join(d)).unwrap_or_else(|| git_dir.to_path_buf());
    if let Ok(rd) = std::fs::read_dir(common.join("hooks")) {
        let mut hooks: Vec<String> = rd
            .flatten()
            .filter(|e| e.path().is_file() && !e.file_name().to_string_lossy().ends_with(".sample"))
            // git n'exécute que ses propres noms (sans extension) ; ceux de Git LFS sont connus
            .filter(|e| !e.file_name().to_string_lossy().contains('.'))
            .filter(|e| !std::fs::read_to_string(e.path()).is_ok_and(|t| t.len() < 1000 && t.contains("git lfs ") && t.lines().count() <= 4))
            .map(|e| {
                use std::hash::{Hash, Hasher};
                let mut h = std::collections::hash_map::DefaultHasher::new();
                std::fs::read(e.path()).unwrap_or_default().hash(&mut h);
                format!("hooks/{} ({:08x})", e.file_name().to_string_lossy(), h.finish() as u32)
            })
            .collect();
        hooks.sort();
        out.extend(hooks);
    }
    out
}
fn trusted_list() -> serde_json::Map<String, serde_json::Value> {
    TRUST_FILE.get().and_then(|f| std::fs::read(f).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn is_trusted(top: &Path, risks: &[String]) -> bool {
    risks.is_empty() || trusted_list().get(&*top.to_string_lossy()).is_some_and(|v| *v == serde_json::json!(risks))
}
/// L'utilisateur accepte ce que ce dépôt peut lancer (tant que ça ne change pas).
pub fn trust(root: &Path) -> Result<(), String> {
    let r = repo(root)?.ok_or(NO_REPO)?;
    let mut list = trusted_list();
    list.insert(r.top.to_string_lossy().into_owned(), serde_json::json!(risks(&r.top, &r.git_dir)));
    let f = TRUST_FILE.get().ok_or("Dossier de Notes introuvable.")?;
    std::fs::write(f, serde_json::to_vec_pretty(&list).unwrap_or_default()).map_err(|e| format!("Impossible d'enregistrer ce choix : {e}"))
}

/* ------------------------------ dépôt ------------------------------ */

const NO_REPO: &str = "Ce projet n'utilise pas encore Git.";

struct Repo {
    /// Dossier du dépôt (le projet peut en être un sous-dossier).
    top: PathBuf,
    git_dir: PathBuf,
}

/// Dépôt qui contient ce dossier. Un dépôt plus haut que le projet est accepté, sauf s'il s'agit du dossier personnel.
fn repo(root: &Path) -> Result<Option<Repo>, String> {
    let o = git(root, &["rev-parse", "--show-toplevel", "--absolute-git-dir"])?;
    if !o.ok() {
        if o.err.contains("dubious ownership") {
            return Err(french(&o));
        }
        return Ok(None);
    }
    let t = o.text();
    let mut l = t.lines();
    let (Some(top), Some(gd)) = (l.next().filter(|s| !s.is_empty()), l.next()) else { return Ok(None) };
    let top = PathBuf::from(native(top));
    if dirs::home_dir().is_some_and(|h| crate::store::same_path(&h, &top)) && !crate::store::same_path(&top, root) {
        return Ok(None);
    }
    Ok(Some(Repo { top, git_dir: PathBuf::from(native(gd)) }))
}
/// Dépôt accepté : avant toute opération qui peut lancer ses hooks ou ses réglages.
fn ready(root: &Path) -> Result<Repo, String> {
    let r = repo(root)?.ok_or(NO_REPO)?;
    if !is_trusted(&r.top, &risks(&r.top, &r.git_dir)) {
        return Err("Ce dépôt peut lancer des programmes : accepte-le d'abord dans le panneau Git.".into());
    }
    Ok(r)
}
/// Chemins de git (`/`) -> chemins du système.
fn native(p: &str) -> String {
    if cfg!(windows) { p.replace('/', "\\") } else { p.to_string() }
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Entry {
    /// Chemin depuis le dossier du projet, avec `/`.
    pub rel: String,
    /// Chemin complet.
    pub path: String,
    /// Ancien chemin (fichier renommé).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from: Option<String>,
    /// `new`, `modified`, `deleted`, `renamed` ou `conflict`.
    pub kind: &'static str,
}

#[derive(Serialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Git est installé.
    pub installed: bool,
    /// Le projet est dans un dépôt.
    pub repo: bool,
    /// Dossier du dépôt, s'il est plus haut que le projet.
    pub top: Option<String>,
    /// Programmes que ce dépôt pourrait lancer : rien n'est fait avant l'accord de l'utilisateur.
    pub risks: Vec<String>,
    pub branch: Option<String>,
    /// Pas sur une branche (ancienne version affichée).
    pub detached: bool,
    /// Aucune version enregistrée pour l'instant.
    pub empty: bool,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<Entry>,
    /// Il y a plus de fichiers que la liste.
    pub more: bool,
    /// Fusion en cours (après un conflit).
    pub merging: bool,
    /// Autre opération commencée hors de Notes (rebase…).
    pub busy: Option<&'static str>,
    /// Adresse du dépôt en ligne (sans mot de passe).
    pub remote: Option<String>,
    pub name: Option<String>,
    pub email: Option<String>,
}

pub fn status(root: &Path) -> Result<Status, String> {
    let mut s = Status::default();
    if git_exe().is_none() {
        return Ok(s);
    }
    s.installed = true;
    let Some(r) = repo(root)? else { return Ok(s) };
    s.repo = true;
    if !crate::store::same_path(&r.top, root) {
        s.top = Some(r.top.to_string_lossy().into_owned());
    }
    let risks = risks(&r.top, &r.git_dir);
    if !is_trusted(&r.top, &risks) {
        s.risks = risks;
        return Ok(s);
    }
    let o = git_ok(root, &["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--", "."])?;
    let prefix = line(root, &["rev-parse", "--show-prefix"]).unwrap_or_default();
    parse_status(&o.text(), &prefix, root, &mut s);
    s.merging = r.git_dir.join("MERGE_HEAD").exists();
    s.busy = if r.git_dir.join("rebase-merge").exists() || r.git_dir.join("rebase-apply").exists() {
        Some("rebase")
    } else if r.git_dir.join("CHERRY_PICK_HEAD").exists() {
        Some("cherry-pick")
    } else if r.git_dir.join("REVERT_HEAD").exists() {
        Some("revert")
    } else {
        None
    };
    s.remote = remote(root).and_then(|n| line(root, &["remote", "get-url", &n])).map(|u| hide_passwords(&u));
    s.name = line(root, &["config", "user.name"]);
    s.email = line(root, &["config", "user.email"]);
    Ok(s)
}

/// Lit `git status --porcelain=v2 --branch -z`. Les chemins (depuis le dépôt) sont ramenés au projet (`prefix`).
fn parse_status(text: &str, prefix: &str, root: &Path, s: &mut Status) {
    let inside = |p: &str| p.strip_prefix(prefix).map(str::to_string);
    let mut it = text.split('\0');
    while let Some(l) = it.next() {
        if let Some(h) = l.strip_prefix("# branch.") {
            match h.split_once(' ') {
                Some(("oid", "(initial)")) => s.empty = true,
                Some(("head", "(detached)")) => s.detached = true,
                Some(("head", b)) => s.branch = Some(b.to_string()),
                Some(("upstream", u)) => s.upstream = Some(u.to_string()),
                Some(("ab", ab)) => {
                    for x in ab.split(' ') {
                        let n = x[1..].parse().unwrap_or(0);
                        if x.starts_with('+') { s.ahead = n } else { s.behind = n }
                    }
                }
                _ => {}
            }
            continue;
        }
        let mut from = None;
        let (kind, path) = match l.chars().next() {
            // 1 XY sub mH mI mW hH hI chemin
            Some('1') => {
                let mut p = l.splitn(9, ' ');
                let xy = p.nth(1).unwrap_or("..");
                let kind = if xy.contains('D') && !xy.starts_with('A') {
                    // supprimé, sauf s'il a été recréé
                    if xy.ends_with('D') || xy.ends_with('.') { "deleted" } else { "modified" }
                } else if xy.starts_with('A') {
                    if xy.ends_with('D') { continue } else { "new" }
                } else {
                    "modified"
                };
                (kind, p.last().unwrap_or(""))
            }
            // 2 XY sub mH mI mW hH hI score chemin \0 ancien chemin
            Some('2') => {
                let mut p = l.splitn(10, ' ');
                let xy = p.nth(1).unwrap_or("R.");
                let path = p.last().unwrap_or("");
                let old = it.next().unwrap_or("");
                if xy.starts_with('R') || xy.ends_with('R') {
                    from = Some(old.to_string());
                    ("renamed", path)
                } else {
                    ("new", path)
                }
            }
            // u XY sub m1 m2 m3 mW h1 h2 h3 chemin
            Some('u') => ("conflict", l.splitn(11, ' ').last().unwrap_or("")),
            Some('?') => ("new", l.get(2..).unwrap_or("")),
            _ => continue,
        };
        let Some(rel) = inside(path).filter(|p| !p.is_empty()) else { continue };
        if s.files.len() >= MAX_FILES {
            s.more = true;
            break;
        }
        s.files.push(Entry { path: root.join(native(&rel)).to_string_lossy().into_owned(), from: from.and_then(|f| inside(&f)), rel, kind });
    }
    s.files.sort_by(|a, b| (a.kind != "conflict").cmp(&(b.kind != "conflict")).then_with(|| a.rel.to_lowercase().cmp(&b.rel.to_lowercase())));
}

/// Dépôt en ligne utilisé : celui de la branche, sinon `origin`, sinon le premier.
fn remote(root: &Path) -> Option<String> {
    if let Some(b) = line(root, &["symbolic-ref", "--short", "-q", "HEAD"]) {
        if let Some(r) = line(root, &["config", &format!("branch.{b}.remote")]).filter(|r| r != ".") {
            return Some(r);
        }
    }
    let all = line(root, &["remote"])?;
    all.lines().find(|r| *r == "origin").or_else(|| all.lines().next()).map(str::to_string)
}

/* ------------------------------ comparer ------------------------------ */

#[derive(Serialize, Debug)]
pub struct Diff {
    /// Comparaison au format unifié de git (sans les lignes d'en-tête quand le fichier est nouveau).
    pub text: String,
    pub binary: bool,
    pub cut: bool,
}
fn diff_out(o: &Out) -> Diff {
    let text = o.text();
    let binary = text.lines().any(|l| l.starts_with("Binary files ") || l == "GIT binary patch");
    Diff { cut: o.out.len() >= MAX_DIFF, binary, text }
}
/// `rel` : chemin depuis le projet, jamais une option ni un chemin qui sort du dossier.
fn safe_rel(rel: &str) -> Result<&str, String> {
    let bad = rel.is_empty() || rel.starts_with('/') || rel.contains('\0') || rel.contains('\\') && cfg!(windows) || rel.contains(':') && cfg!(windows)
        || rel.split('/').any(|p| p == ".." || p.eq_ignore_ascii_case(".git"));
    if bad { Err("Chemin invalide.".into()) } else { Ok(rel) }
}
/// Numéro de version (commit) reçu de l'interface.
fn safe_rev(rev: &str) -> Result<&str, String> {
    if (4..=64).contains(&rev.len()) && rev.bytes().all(|b| b.is_ascii_hexdigit()) { Ok(rev) } else { Err("Version inconnue.".into()) }
}
const DIFF_OPTS: [&str; 5] = ["--no-ext-diff", "--no-textconv", "--no-color", "-M", "-U3"];

/// Changements d'un fichier depuis la dernière version.
pub fn diff(root: &Path, rel: &str, from: Option<&str>) -> Result<Diff, String> {
    ready(root)?;
    let rel = safe_rel(rel)?;
    let tracked = line(root, &["ls-files", "--", rel]).is_some();
    let empty = !git(root, &["rev-parse", "-q", "--verify", "HEAD"])?.ok();
    if tracked && !empty || root.join(rel).symlink_metadata().is_err() {
        let mut a = vec!["diff", "HEAD"];
        a.extend(DIFF_OPTS);
        a.extend(["--relative", "--", rel]);
        if let Some(f) = from {
            a.push(safe_rel(f)?);
        }
        let o = git_full(root, &a, None, LOCAL, false, MAX_DIFF)?;
        if !o.ok() {
            return Err(french(&o));
        }
        return Ok(diff_out(&o));
    }
    // nouveau fichier : tout est ajouté
    let mut a = vec!["diff", "--no-index"];
    a.extend(DIFF_OPTS);
    let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
    a.extend(["--", null, rel]);
    Ok(diff_out(&git_full(root, &a, None, LOCAL, false, MAX_DIFF)?))
}

/* ------------------------------ versions ------------------------------ */

/// Liste de chemins pour `--pathspec-from-file=-` (lue sur l'entrée : jamais trop longue).
fn paths_input(files: &[String]) -> Result<Vec<u8>, String> {
    let mut v = Vec::new();
    for f in files {
        v.extend_from_slice(safe_rel(f)?.as_bytes());
        v.push(0);
    }
    Ok(v)
}
const FROM_STDIN: [&str; 2] = ["--pathspec-from-file=-", "--pathspec-file-nul"];

/// Enregistre une version des fichiers choisis. Pendant une fusion : tous les fichiers.
pub fn commit(root: &Path, files: &[String], message: &str) -> Result<String, String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    let r = ready(root)?;
    let message = message.trim();
    if message.is_empty() {
        return Err("Écris un petit message qui dit ce que tu as changé.".into());
    }
    let merging = r.git_dir.join("MERGE_HEAD").exists();
    let o = if merging {
        if git(root, &["ls-files", "-u"])?.out.iter().any(|b| !b.is_ascii_whitespace()) {
            return Err("Il reste des conflits : choisis d'abord quoi garder dans chaque fichier.".into());
        }
        git_ok(&r.top, &["add", "-A"])?;
        git_full(root, &["commit", "-F", "-"], Some(message.as_bytes()), NETWORK, false, 1 << 20)?
    } else {
        if files.is_empty() {
            return Err("Choisis au moins un fichier.".into());
        }
        let input = paths_input(files)?;
        // `add` d'abord : `commit --only` ne connaît pas les nouveaux fichiers
        let mut a = vec!["add", "-A"];
        a.extend(FROM_STDIN);
        let add = git_full(root, &a, Some(&input), LOCAL, false, 1 << 20)?;
        // un fichier supprimé déjà retiré de l'index ne correspond plus à rien : sans importance
        if !add.ok() && !add.err.contains("did not match any files") {
            return Err(french(&add));
        }
        // le message passe par un fichier : l'entrée sert déjà à la liste des chemins
        let msg = std::env::temp_dir().join(format!("notes-git-{}-{}.txt", std::process::id(), r.top.to_string_lossy().len()));
        std::fs::write(&msg, message).map_err(|e| format!("Impossible de préparer la version : {e}"))?;
        let m = msg.to_string_lossy().into_owned();
        let mut a = vec!["commit", "--only", "-F", &m];
        a.extend(FROM_STDIN);
        let o = git_full(root, &a, Some(&input), NETWORK, false, 1 << 20);
        let _ = std::fs::remove_file(&msg);
        o?
    };
    if !o.ok() {
        return Err(french(&o));
    }
    line(root, &["rev-parse", "HEAD"]).ok_or_else(|| "La version n'a pas été trouvée après l'enregistrement.".into())
}

/// Annule la dernière version pas encore envoyée : ses changements restent dans les fichiers.
pub fn undo_commit(root: &Path) -> Result<(), String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    ready(root)?;
    if line(root, &["rev-parse", "-q", "--verify", "HEAD~1"]).is_none() {
        return Err("C'est la première version du projet : elle ne peut pas être annulée.".into());
    }
    if line(root, &["branch", "-r", "--contains", "HEAD"]).is_some() {
        return Err("Cette version est déjà envoyée en ligne : elle ne peut plus être annulée.".into());
    }
    if line(root, &["rev-parse", "-q", "--verify", "HEAD^2"]).is_some() {
        return Err("Cette version est une fusion : annule-la plutôt dans un autre outil Git.".into());
    }
    git_ok(root, &["reset", "--soft", "HEAD~1"]).map(|_| ())
}

/// Annule les changements de fichiers : l'état de la dernière version revient.
/// Le contenu actuel part d'abord dans la Corbeille de l'ordinateur.
pub fn discard(root: &Path, files: &[Entry2]) -> Result<Vec<String>, String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    ready(root)?;
    let mut failed = Vec::new();
    for f in files {
        let rel = safe_rel(&f.rel)?;
        let abs = root.join(native(rel));
        if abs.is_file() && !crate::store::send_to_trash(&abs) {
            failed.push(format!("{rel} : impossible de le mettre dans la Corbeille, il n'a pas été touché."));
            continue;
        }
        let known = |p: &str| line(root, &["ls-tree", "HEAD", "--", p]).is_some();
        // nouveau fichier (ou nouveau nom) : il n'existe pas dans la dernière version
        let _ = git(root, &["rm", "--cached", "-q", "-f", "--ignore-unmatch", "--", rel]);
        for p in [Some(rel), f.from.as_deref()].into_iter().flatten() {
            safe_rel(p)?;
            if known(p) {
                let o = git(root, &["restore", "--source=HEAD", "--staged", "--worktree", "--", p])?;
                if !o.ok() {
                    failed.push(format!("{p} : {}", french(&o)));
                }
            }
        }
    }
    Ok(failed)
}
#[derive(serde::Deserialize)]
pub struct Entry2 {
    rel: String,
    from: Option<String>,
}

/* ------------------------------ historique ------------------------------ */

#[derive(Serialize, Debug, PartialEq)]
pub struct Commit {
    pub id: String,
    pub parents: usize,
    pub author: String,
    /// Secondes depuis 1970.
    pub at: i64,
    pub title: String,
    pub body: String,
    /// Branches et étiquettes posées sur cette version.
    pub refs: Vec<String>,
    /// Pas encore envoyée en ligne.
    pub local: bool,
    /// Chemin du fichier dans cette version (historique d'un fichier renommé).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

/// Versions du projet (ou d'un seul fichier), les plus récentes d'abord.
pub fn log(root: &Path, rel: Option<&str>, skip: usize, count: usize) -> Result<Vec<Commit>, String> {
    ready(root)?;
    if !git(root, &["rev-parse", "-q", "--verify", "HEAD"])?.ok() {
        return Ok(vec![]);
    }
    let n = format!("-n{}", count.clamp(1, 500));
    let sk = format!("--skip={skip}");
    let mut a = vec!["log", "--no-color", "--decorate=short", "--format=%x01%H%x00%P%x00%an%x00%at%x00%s%x00%b%x00%D%x00", &n, &sk];
    let tail = line(root, &["rev-parse", "--show-prefix"]).unwrap_or_default();
    if let Some(r) = rel {
        // --follow : suit le fichier quand il a changé de nom ; --name-only donne son nom d'alors
        a.extend(["--follow", "--name-only", "--relative", "--", safe_rel(r)?]);
    } else if !tail.is_empty() {
        a.extend(["--", "."]);
    }
    let o = git_ok(root, &a)?;
    // versions qu'aucun dépôt en ligne n'a encore
    let local: std::collections::HashSet<String> = if line(root, &["remote"]).is_some() {
        git(root, &["rev-list", "-n", "1000", "HEAD", "--not", "--remotes"]).map(|o| o.text().lines().map(str::to_string).collect()).unwrap_or_default()
    } else {
        Default::default()
    };
    Ok(parse_log(&o.text(), &local))
}
fn parse_log(text: &str, local: &std::collections::HashSet<String>) -> Vec<Commit> {
    text.split('\x01')
        .filter_map(|c| {
            let mut p = c.split('\0');
            let id = p.next()?.trim().to_string();
            if id.is_empty() {
                return None;
            }
            let parents = p.next()?.split_whitespace().count();
            let author = p.next()?.to_string();
            let at = p.next()?.parse().ok()?;
            let title = p.next()?.to_string();
            let body = p.next()?.trim().to_string();
            let refs = p.next()?.split(", ").map(|r| r.trim_start_matches("HEAD -> ").trim_start_matches("tag: ").to_string()).filter(|r| !r.is_empty() && r != "HEAD" && !r.ends_with("/HEAD")).collect();
            let path = p.next().map(str::trim).filter(|s| !s.is_empty()).and_then(|s| s.lines().last()).map(str::to_string);
            Some(Commit { local: local.contains(&id), id, parents, author, at, title, body, refs, path })
        })
        .collect()
}

/// Fichiers changés par une version.
pub fn show(root: &Path, rev: &str) -> Result<Vec<Entry>, String> {
    ready(root)?;
    let rev = safe_rev(rev)?;
    // fusion : comparée à sa première branche ; toute première version : tout est nouveau
    let o = git_ok(root, &["diff-tree", "--root", "-r", "-m", "--first-parent", "--no-commit-id", "-M", "--name-status", "-z", "--relative", rev])?;
    let t = o.text();
    let mut it = t.split('\0').filter(|s| !s.is_empty());
    let mut out = Vec::new();
    while let Some(st) = it.next() {
        let Some(a) = it.next() else { break };
        let (kind, rel, from) = match st.as_bytes()[0] {
            b'A' => ("new", a, None),
            b'D' => ("deleted", a, None),
            b'R' => ("renamed", it.next().unwrap_or(a), Some(a.to_string())),
            b'C' => ("new", it.next().unwrap_or(a), None),
            _ => ("modified", a, None),
        };
        out.push(Entry { rel: rel.into(), path: root.join(native(rel)).to_string_lossy().into_owned(), from, kind });
        if out.len() >= MAX_FILES {
            break;
        }
    }
    Ok(out)
}
/// Changements d'un fichier dans une version.
pub fn show_diff(root: &Path, rev: &str, rel: &str, from: Option<&str>) -> Result<Diff, String> {
    ready(root)?;
    let rev = safe_rev(rev)?;
    let mut a = vec!["show", "--format=", "-m", "--first-parent"];
    a.extend(DIFF_OPTS);
    a.extend(["--relative", rev, "--", safe_rel(rel)?]);
    if let Some(f) = from {
        a.push(safe_rel(f)?);
    }
    let o = git_full(root, &a, None, LOCAL, false, MAX_DIFF)?;
    if o.ok() { Ok(diff_out(&o)) } else { Err(french(&o)) }
}

/// Octets d'un fichier dans une version.
fn blob(root: &Path, rev: &str, rel: &str) -> Result<Vec<u8>, String> {
    let spec = format!("{}:./{}", safe_rev(rev)?, safe_rel(rel)?);
    // --filters : fins de ligne et réglages de l'arbre de travail, comme `git checkout`
    let o = git(root, &["cat-file", "--filters", &spec])?;
    if o.ok() { Ok(o.out) } else { Err("Ce fichier n'existe pas dans cette version.".into()) }
}
/// Remet un fichier comme il était dans une version. Le fichier actuel part dans la Corbeille.
/// `old` : son nom dans cette version, s'il a été renommé depuis.
pub fn restore(root: &Path, rev: &str, rel: &str, old: Option<&str>) -> Result<(), String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    ready(root)?;
    let bytes = blob(root, rev, old.unwrap_or(rel))?;
    let abs = root.join(native(safe_rel(rel)?));
    if abs.symlink_metadata().is_ok_and(|m| !m.is_file()) {
        return Err("Ce n'est pas un fichier normal : Notes n'y touche pas.".into());
    }
    if std::fs::read(&abs).is_ok_and(|b| b == bytes) {
        return Err("Le fichier est déjà identique à cette version.".into());
    }
    if let Some(d) = abs.parent() {
        std::fs::create_dir_all(d).map_err(|e| format!("Impossible de créer le dossier : {e}"))?;
    }
    if abs.is_file() && !crate::store::send_to_trash(&abs) {
        return Err("Impossible de mettre le fichier actuel dans la Corbeille : rien n'a été changé.".into());
    }
    std::fs::write(&abs, bytes).map_err(|e| format!("Impossible d'écrire le fichier : {e}. L'ancien est dans la Corbeille."))
}

/* ------------------------------ en ligne ------------------------------ */

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Synced {
    /// Versions reçues.
    pub received: u32,
    /// Versions envoyées.
    pub sent: u32,
}

fn net(root: &Path, args: &[&str]) -> Result<Out, String> {
    let o = git_full(root, args, None, NETWORK, true, 1 << 20)?;
    if o.ok() { Ok(o) } else { Err(french(&o)) }
}
fn count(root: &Path, range: &str) -> u32 {
    line(root, &["rev-list", "--count", range]).and_then(|n| n.parse().ok()).unwrap_or(0)
}
/// Regarde s'il y a du nouveau en ligne (rien n'est changé dans les fichiers).
pub fn fetch(root: &Path) -> Result<(), String> {
    ready(root)?;
    let r = remote(root).ok_or("Ce projet n'a pas encore d'adresse en ligne.")?;
    net(root, &["fetch", "--no-recurse-submodules", &r]).map(|_| ())
}
/// Reçoit puis, si `push`, envoie. Un conflit laisse la fusion en cours : l'interface aide à choisir.
pub fn sync(root: &Path, pull: bool, push: bool) -> Result<Synced, String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    let r = ready(root)?;
    let name = remote(root).ok_or("Ce projet n'a pas encore d'adresse en ligne.")?;
    let branch = line(root, &["symbolic-ref", "--short", "-q", "HEAD"]).ok_or("Tu regardes une ancienne version : choisis d'abord une branche.")?;
    if r.git_dir.join("MERGE_HEAD").exists() {
        return Err("Une fusion est en cours : termine-la d'abord.".into());
    }
    if line(root, &["rev-parse", "-q", "--verify", "HEAD"]).is_none() && push {
        return Err("Enregistre d'abord une première version, puis envoie-la.".into());
    }
    net(root, &["fetch", "--no-recurse-submodules", &name])?;
    let mut done = Synced::default();
    let up = || line(root, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
    let mut upstream = up();
    if upstream.is_none() {
        // la branche existe déjà en ligne (dépôt créé avec un README…) : on s'y relie
        let there = format!("{name}/{branch}");
        if line(root, &["rev-parse", "-q", "--verify", &format!("refs/remotes/{there}")]).is_some() {
            git_ok(root, &["branch", &format!("--set-upstream-to={there}")])?;
            upstream = up();
        }
    }
    if let (true, Some(u)) = (pull, &upstream) {
        let n = count(root, &format!("HEAD..{u}"));
        if n > 0 {
            git_ok(root, &["merge", "--no-edit", u])?;
            done.received = n;
        }
    }
    if push {
        let n = match &upstream {
            Some(u) => count(root, &format!("{u}..HEAD")),
            None => count(root, "HEAD"),
        };
        if n > 0 || upstream.is_none() {
            let dest = upstream.as_deref().and_then(|u| u.strip_prefix(&format!("{name}/"))).unwrap_or(&branch);
            net(root, &["push", "-u", &name, &format!("HEAD:refs/heads/{dest}")])?;
            done.sent = n;
        }
    }
    Ok(done)
}

/// Adresse acceptée pour un dépôt en ligne : https, ssh, `git@serveur:…`, ou un dossier existant (NAS, clé).
pub fn valid_url(url: &str) -> Result<String, String> {
    let u = url.trim();
    let clean = !u.starts_with('-') && !u.contains(char::is_control) && !u.contains(char::is_whitespace);
    let web = u.strip_prefix("https://").or_else(|| u.strip_prefix("ssh://")).is_some_and(|r| r.contains('/') && !r.starts_with(['/', '-']));
    let scp = u.split_once(':').is_some_and(|(h, p)| {
        h.len() > 1 && h.contains('@') && !p.starts_with(['/', '-', ':']) && !p.is_empty() && h.bytes().all(|b| b.is_ascii_alphanumeric() || b"@._-".contains(&b))
    });
    if clean && (web || scp) {
        return Ok(u.to_string());
    }
    let p = Path::new(u);
    if p.is_absolute() && !u.contains("::") && (p.join("HEAD").is_file() || p.join(".git").exists()) {
        return Ok(u.to_string());
    }
    Err("Colle l'adresse du dépôt : elle commence par https:// (ou git@).".into())
}
/// Relie le projet à un dépôt en ligne.
pub fn set_remote(root: &Path, url: &str) -> Result<(), String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    ready(root)?;
    let url = valid_url(url)?;
    match remote(root) {
        Some(r) => git_ok(root, &["remote", "set-url", &r, &url]),
        None => git_ok(root, &["remote", "add", "origin", &url]),
    }
    .map(|_| ())
}

/// Copie un dépôt en ligne dans `parent` ; renvoie le nouveau dossier.
pub fn clone(url: &str, parent: &Path) -> Result<PathBuf, String> {
    let url = valid_url(url)?;
    let name = url.trim_end_matches(['/', '\\']).rsplit(['/', '\\', ':']).next().unwrap_or("").trim_end_matches(".git");
    let name = crate::project::check_name(name).map_err(|_| "Je ne trouve pas le nom du dépôt dans cette adresse.".to_string())?;
    std::fs::create_dir_all(parent).map_err(|e| format!("Impossible de créer le dossier : {e}"))?;
    let dest = parent.join(&name);
    if dest.exists() {
        return Err(format!("Le dossier « {name} » existe déjà à cet endroit."));
    }
    let d = dest.to_string_lossy().into_owned();
    let r = net(parent, &["clone", "--no-recurse-submodules", "--", &url, &d]);
    if let Err(e) = r {
        // git nettoie derrière lui, sauf quand on l'arrête ; le dossier n'existait pas avant
        let _ = std::fs::remove_dir_all(&dest);
        return Err(e);
    }
    Ok(dest)
}

/* ------------------------------ branches, fusion, départ ------------------------------ */

#[derive(Serialize, Debug, PartialEq)]
pub struct Branch {
    pub name: String,
    pub current: bool,
    /// Seulement en ligne : la choisir la crée ici.
    pub online: bool,
}
pub fn branches(root: &Path) -> Result<Vec<Branch>, String> {
    ready(root)?;
    let o = git_ok(root, &["for-each-ref", "--sort=-committerdate", "--format=%(HEAD)%00%(refname)", "refs/heads", "refs/remotes"])?;
    let mut out: Vec<Branch> = Vec::new();
    for l in o.text().lines() {
        let Some((head, full)) = l.split_once('\0') else { continue };
        if let Some(n) = full.strip_prefix("refs/heads/") {
            out.push(Branch { name: n.into(), current: head == "*", online: false });
        } else if let Some((_, n)) = full.strip_prefix("refs/remotes/").and_then(|n| n.split_once('/')) {
            if n != "HEAD" {
                out.push(Branch { name: n.into(), current: false, online: true });
            }
        }
    }
    // une branche en ligne qui existe déjà ici n'est montrée qu'une fois
    let here: std::collections::HashSet<String> = out.iter().filter(|b| !b.online).map(|b| b.name.clone()).collect();
    let mut seen = std::collections::HashSet::new();
    out.retain(|b| !b.online || (!here.contains(&b.name) && seen.insert(b.name.clone())));
    out.sort_by_key(|b| (!b.current, b.online));
    Ok(out)
}
fn branch_name(name: &str) -> Result<&str, String> {
    let n = name.trim();
    if n.is_empty() || n.starts_with('-') || n.contains(char::is_control) || n == "HEAD" { Err("Donne un nom à la branche (lettres, chiffres, - et /).".into()) } else { Ok(n) }
}
/// Change de branche (`create` : la crée depuis l'état actuel).
pub fn switch(root: &Path, name: &str, create: bool) -> Result<(), String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    ready(root)?;
    let n = branch_name(name)?;
    let args: &[&str] = if create { &["switch", "-c", n] } else { &["switch", n] };
    git_ok(root, args).map(|_| ())
}
/// Fusionne une branche dans la branche actuelle.
pub fn merge(root: &Path, name: &str) -> Result<(), String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    ready(root)?;
    git_ok(root, &["merge", "--no-edit", branch_name(name)?]).map(|_| ())
}
/// Conflit : garde ma version, celle reçue, ou le fichier tel qu'il est (`done`).
pub fn resolve(root: &Path, rel: &str, keep: &str) -> Result<(), String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    ready(root)?;
    let rel = safe_rel(rel)?;
    let side = match keep {
        "mine" => Some("--ours"),
        "theirs" => Some("--theirs"),
        "done" => None,
        _ => return Err("Choix inconnu.".into()),
    };
    if let Some(side) = side {
        let o = git(root, &["checkout", side, "--", rel])?;
        if !o.ok() {
            // ce côté-là avait supprimé le fichier
            if !o.err.contains("does not have our version") && !o.err.contains("does not have their version") {
                return Err(french(&o));
            }
            return git_ok(root, &["rm", "-q", "-f", "--", rel]).map(|_| ());
        }
    } else if std::fs::read(root.join(native(rel))).is_ok_and(|b| has_markers(&b)) {
        return Err("Il reste des marques de conflit (<<<<<<< et >>>>>>>) dans ce fichier : garde ce que tu veux et efface-les.".into());
    }
    git_ok(root, &["add", "-A", "--", rel]).map(|_| ())
}
fn has_markers(b: &[u8]) -> bool {
    let t = String::from_utf8_lossy(b);
    t.lines().any(|l| l.starts_with("<<<<<<< ")) && t.lines().any(|l| l.starts_with(">>>>>>> "))
}
/// Abandonne la fusion : tout redevient comme avant.
pub fn merge_abort(root: &Path) -> Result<(), String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    ready(root)?;
    git_ok(root, &["merge", "--abort"]).map(|_| ())
}

/// Nom et adresse e-mail écrits dans les versions (`global` : pour tous les projets de l'ordinateur).
pub fn set_identity(root: &Path, name: &str, email: &str, global: bool) -> Result<(), String> {
    let (n, e) = (name.trim(), email.trim());
    if n.is_empty() || n.contains(['<', '>', '\n', '\r']) {
        return Err("Donne un nom ou un pseudo.".into());
    }
    if !e.contains('@') || e.contains(char::is_whitespace) || e.contains(['<', '>']) {
        return Err("Donne une adresse e-mail (celle de ton compte GitHub, ou une adresse « noreply »).".into());
    }
    let scope = if global { "--global" } else { "--local" };
    git_ok(root, &["config", scope, "user.name", n])?;
    git_ok(root, &["config", scope, "user.email", e]).map(|_| ())
}

/// Commence à suivre le projet avec Git, avec un `.gitignore` adapté s'il n'y en a pas.
pub fn init(root: &Path) -> Result<(), String> {
    let _l = WRITE.lock().unwrap_or_else(|e| e.into_inner());
    if repo(root)?.is_some() {
        return Err("Ce projet utilise déjà Git.".into());
    }
    let o = git(root, &["init", "-q", "-b", "main"])?;
    if !o.ok() {
        // git d'avant 2.28 : pas de -b
        git_ok(root, &["init", "-q"])?;
        git_ok(root, &["symbolic-ref", "HEAD", "refs/heads/main"])?;
    }
    let f = root.join(".gitignore");
    if !f.exists() {
        std::fs::write(&f, ignore_for(root)).map_err(|e| format!("Impossible de créer .gitignore : {e}"))?;
    }
    Ok(())
}
/// `.gitignore` de départ : fichiers du système, secrets, et ce que la compilation refait toute seule.
fn ignore_for(root: &Path) -> String {
    let has = |n: &str| root.join(n).exists();
    let ext = |e: &str| std::fs::read_dir(root).is_ok_and(|rd| rd.flatten().any(|f| f.path().extension().is_some_and(|x| x.eq_ignore_ascii_case(e))));
    let mut s = String::from("# Fichiers que Git ne suit pas\n\n# Système\nThumbs.db\ndesktop.ini\n.DS_Store\n\n# Mots de passe et clés : à ne jamais envoyer en ligne\n.env\n.env.*\n!.env.example\n*.pem\n*.key\n");
    let mut add = |t: &str| s.push_str(t);
    if has("package.json") {
        add("\n# Node.js\nnode_modules/\ndist/\n");
    }
    if has("Cargo.toml") {
        add("\n# Rust\ntarget/\n");
    }
    if has("requirements.txt") || has("pyproject.toml") || ext("py") {
        add("\n# Python\n__pycache__/\n*.pyc\n.venv/\nvenv/\n");
    }
    if ext("csproj") || ext("sln") {
        add("\n# .NET\nbin/\nobj/\n.vs/\n");
    }
    if has("pom.xml") || has("build.gradle") || has("build.gradle.kts") || ext("java") {
        add("\n# Java\ntarget/\nbuild/\n.gradle/\n*.class\n");
    }
    if ext("c") || ext("cpp") || has("CMakeLists.txt") || has("Makefile") {
        add("\n# C / C++\n*.o\n*.obj\n*.exe\n");
    }
    if has(".obsidian") {
        add("\n# Obsidian\n.obsidian/workspace*.json\n.trash/\n");
    }
    s
}

/* ------------------------------ commandes ------------------------------ */

type R<T> = Result<T, String>;
async fn task<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}
fn dir(root: &str) -> R<PathBuf> {
    let p = PathBuf::from(root);
    if p.is_dir() { Ok(p) } else { Err("Ce dossier n'existe plus.".into()) }
}

#[tauri::command]
pub async fn git_status(root: String) -> R<Status> {
    task(move || status(&dir(&root)?)).await
}
#[tauri::command]
pub async fn git_trust(root: String) -> R<()> {
    task(move || trust(&dir(&root)?)).await
}
#[tauri::command]
pub async fn git_init(root: String) -> R<()> {
    task(move || init(&dir(&root)?)).await
}
#[tauri::command]
pub async fn git_diff(root: String, rel: String, from: Option<String>, rev: Option<String>) -> R<Diff> {
    task(move || {
        let d = dir(&root)?;
        match rev {
            Some(r) => show_diff(&d, &r, &rel, from.as_deref()),
            None => diff(&d, &rel, from.as_deref()),
        }
    })
    .await
}
#[tauri::command]
pub async fn git_commit(root: String, files: Vec<String>, message: String) -> R<String> {
    task(move || commit(&dir(&root)?, &files, &message)).await
}
#[tauri::command]
pub async fn git_undo_commit(root: String) -> R<()> {
    task(move || undo_commit(&dir(&root)?)).await
}
#[tauri::command]
pub async fn git_discard(root: String, files: Vec<Entry2>) -> R<Vec<String>> {
    task(move || discard(&dir(&root)?, &files)).await
}
#[tauri::command]
pub async fn git_log(root: String, rel: Option<String>, skip: usize, count: usize) -> R<Vec<Commit>> {
    task(move || log(&dir(&root)?, rel.as_deref(), skip, count)).await
}
#[tauri::command]
pub async fn git_show(root: String, rev: String) -> R<Vec<Entry>> {
    task(move || show(&dir(&root)?, &rev)).await
}
#[tauri::command]
pub async fn git_restore(root: String, rev: String, rel: String, old: Option<String>) -> R<()> {
    task(move || restore(&dir(&root)?, &rev, &rel, old.as_deref())).await
}
#[tauri::command]
pub async fn git_fetch(root: String) -> R<()> {
    task(move || fetch(&dir(&root)?)).await
}
#[tauri::command]
pub async fn git_sync(root: String, pull: bool, push: bool) -> R<Synced> {
    task(move || sync(&dir(&root)?, pull, push)).await
}
#[tauri::command]
pub async fn git_set_remote(root: String, url: String) -> R<()> {
    task(move || set_remote(&dir(&root)?, &url)).await
}
/// `parent` absent : Documents › Projets Notes.
#[tauri::command]
pub async fn git_clone(url: String, parent: Option<String>) -> R<String> {
    task(move || {
        let p = match parent {
            Some(p) => dir(&p)?,
            None => crate::project::projects_home()?,
        };
        clone(&url, &p).map(|p| p.to_string_lossy().into_owned())
    })
    .await
}
#[tauri::command]
pub async fn git_branches(root: String) -> R<Vec<Branch>> {
    task(move || branches(&dir(&root)?)).await
}
#[tauri::command]
pub async fn git_switch(root: String, name: String, create: bool) -> R<()> {
    task(move || switch(&dir(&root)?, &name, create)).await
}
#[tauri::command]
pub async fn git_merge(root: String, name: String) -> R<()> {
    task(move || merge(&dir(&root)?, &name)).await
}
#[tauri::command]
pub async fn git_resolve(root: String, rel: String, keep: String) -> R<()> {
    task(move || resolve(&dir(&root)?, &rel, &keep)).await
}
#[tauri::command]
pub async fn git_merge_abort(root: String) -> R<()> {
    task(move || merge_abort(&dir(&root)?)).await
}
#[tauri::command]
pub async fn git_identity(root: String, name: String, email: String, global: bool) -> R<()> {
    task(move || set_identity(&dir(&root)?, &name, &email, global)).await
}
#[tauri::command]
pub fn git_cancel() -> bool {
    cancel()
}

/// Chemin du programme (pour les tests).
#[cfg(test)]
fn available() -> bool {
    git_exe().is_some()
}



#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-git-{nom}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::canonicalize(&d).map(|p| crate::store::simplify_path(p)).unwrap()
    }
    fn projet(nom: &str) -> PathBuf {
        let d = tmp(nom);
        init(&d).unwrap();
        // rien de l'ordinateur qui lance les tests (signature, fins de ligne…)
        for (k, v) in [("user.name", "Test"), ("user.email", "test@exemple.fr"), ("commit.gpgsign", "false"), ("core.autocrlf", "false")] {
            git_ok(&d, &["config", k, v]).unwrap();
        }
        d
    }
    fn ecrire(d: &Path, rel: &str, t: &str) {
        let p = d.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, t).unwrap();
    }
    fn lire(d: &Path, rel: &str) -> String {
        std::fs::read_to_string(d.join(rel)).unwrap()
    }
    fn etat(d: &Path) -> Vec<(String, &'static str)> {
        status(d).unwrap().files.into_iter().map(|e| (e.rel, e.kind)).collect()
    }
    fn tous(d: &Path) -> Vec<String> {
        status(d).unwrap().files.into_iter().flat_map(|e| std::iter::once(e.rel).chain(e.from)).collect()
    }
    fn annuler(d: &Path) -> Vec<String> {
        let l: Vec<Entry2> = status(d).unwrap().files.into_iter().map(|e| Entry2 { rel: e.rel, from: e.from }).collect();
        discard(d, &l).unwrap()
    }

    #[test]
    fn versions_et_historique() {
        if !available() {
            return;
        }
        let d = projet("versions");
        let s = status(&d).unwrap();
        assert!(s.installed && s.repo && s.empty && s.risks.is_empty() && s.branch.as_deref() == Some("main"), "{s:?}");
        assert!(lire(&d, ".gitignore").contains(".env"));
        ecrire(&d, "Accueil.md", "un\ndeux\n");
        ecrire(&d, "dossier été/a b [x].txt", "é\n");
        ecrire(&d, "-option.txt", "o\n");
        ecrire(&d, ".env", "SECRET=1");
        let k: Vec<String> = etat(&d).into_iter().map(|e| e.0).collect();
        assert_eq!(k, ["-option.txt", ".gitignore", "Accueil.md", "dossier été/a b [x].txt"]);
        assert!(diff(&d, "Accueil.md", None).unwrap().text.contains("+deux"));

        // seulement les fichiers choisis
        let v1 = commit(&d, &["Accueil.md".into(), "-option.txt".into()], "Première « version »\n\nDétail").unwrap();
        assert_eq!(etat(&d).len(), 2);
        assert_eq!(commit(&d, &[], "x").unwrap_err(), "Choisis au moins un fichier.");
        assert!(commit(&d, &["Accueil.md".into()], "  ").is_err());
        assert!(commit(&d, &["../dehors".into()], "x").is_err());
        commit(&d, &tous(&d), "Deuxième").unwrap();
        assert_eq!(etat(&d), []);
        assert_eq!(commit(&d, &["Accueil.md".into()], "x").unwrap_err(), "Rien à enregistrer : aucun fichier choisi n'a changé.");

        // modifié, supprimé, renommé
        ecrire(&d, "Accueil.md", "un\nDEUX\n");
        std::fs::remove_file(d.join("-option.txt")).unwrap();
        assert_eq!(etat(&d), [("-option.txt".into(), "deleted"), ("Accueil.md".into(), "modified")]);
        let t = diff(&d, "Accueil.md", None).unwrap();
        assert!(t.text.contains("-deux\n+DEUX") && !t.binary && !t.cut, "{}", t.text);
        assert!(diff(&d, "-option.txt", None).unwrap().text.contains("-o"));
        commit(&d, &tous(&d), "Troisième").unwrap();
        std::fs::rename(d.join("Accueil.md"), d.join("Départ.md")).unwrap();
        commit(&d, &tous(&d), "Renommé").unwrap();
        assert_eq!(etat(&d), []);

        let l = log(&d, None, 0, 50).unwrap();
        assert_eq!(l.iter().map(|c| c.title.as_str()).collect::<Vec<_>>(), ["Renommé", "Troisième", "Deuxième", "Première « version »"]);
        assert_eq!((l[3].body.as_str(), l[3].id.as_str(), l[0].refs[0].as_str()), ("Détail", v1.as_str(), "main"));
        assert_eq!(log(&d, None, 1, 2).unwrap().len(), 2);
        let ch = show(&d, &l[0].id).unwrap();
        assert_eq!((ch[0].kind, ch[0].from.as_deref(), ch.len()), ("renamed", Some("Accueil.md"), 1));
        assert_eq!(show(&d, &v1).unwrap().len(), 2); // toute première version

        // historique d'un fichier à travers son changement de nom, puis retour en arrière
        let f = log(&d, Some("Départ.md"), 0, 50).unwrap();
        assert_eq!(f.iter().map(|c| c.path.as_deref().unwrap()).collect::<Vec<_>>(), ["Départ.md", "Accueil.md", "Accueil.md"]);
        restore(&d, &v1, "Départ.md", Some("Accueil.md")).unwrap();
        assert_eq!(lire(&d, "Départ.md"), "un\ndeux\n");
        assert!(restore(&d, &v1, "Départ.md", Some("Accueil.md")).unwrap_err().contains("déjà identique"));
        assert!(restore(&d, "HEAD; rm", "Départ.md", None).is_err());

        // annuler les changements : fichier modifié, nouveau, supprimé
        ecrire(&d, "nouveau.txt", "n");
        std::fs::remove_file(d.join("dossier été/a b [x].txt")).unwrap();
        assert_eq!(annuler(&d), Vec::<String>::new());
        assert_eq!((etat(&d), lire(&d, "Départ.md").as_str(), lire(&d, "dossier été/a b [x].txt").as_str()), (vec![], "un\nDEUX\n", "é\n"));
        assert!(!d.join("nouveau.txt").exists());

        undo_commit(&d).unwrap();
        assert_eq!(etat(&d), [("Départ.md".into(), "renamed")]);
        assert_eq!(annuler(&d), Vec::<String>::new());
        assert!(d.join("Accueil.md").exists() && !d.join("Départ.md").exists() && etat(&d).is_empty());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn sous_dossier_d_un_depot() {
        if !available() {
            return;
        }
        let d = projet("sous");
        ecrire(&d, "racine.txt", "r");
        ecrire(&d, "app/a.txt", "a");
        let p = d.join("app");
        let s = status(&p).unwrap();
        assert_eq!((s.files.len(), s.files[0].rel.as_str()), (1, "a.txt"));
        assert!(s.top.is_some());
        let v = commit(&p, &["a.txt".into()], "App").unwrap();
        assert_eq!(log(&p, None, 0, 9).unwrap().len(), 1);
        assert_eq!(show(&p, &v).unwrap()[0].rel, "a.txt");
        assert!(etat(&d).iter().any(|e| e.0 == "racine.txt"));
        ecrire(&p, "a.txt", "b");
        assert!(diff(&p, "a.txt", None).unwrap().text.contains("+b"));
        restore(&p, &v, "a.txt", None).unwrap();
        assert_eq!(lire(&p, "a.txt"), "a");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn en_ligne_et_conflits() {
        if !available() {
            return;
        }
        let serveur = tmp("serveur").join("projet.git");
        git_ok(serveur.parent().unwrap(), &["init", "-q", "--bare", "-b", "main", "projet.git"]).unwrap();
        let url = serveur.to_string_lossy().into_owned();
        let a = projet("ici");
        assert!(sync(&a, true, true).unwrap_err().contains("pas encore d'adresse"));
        set_remote(&a, &url).unwrap();
        assert!(sync(&a, true, true).unwrap_err().contains("première version"));
        ecrire(&a, "note.md", "un\n");
        commit(&a, &["note.md".into()], "Début").unwrap();
        assert!(log(&a, None, 0, 9).unwrap()[0].local);
        assert_eq!(sync(&a, true, true).unwrap(), Synced { received: 0, sent: 1 });
        assert!(!log(&a, None, 0, 9).unwrap()[0].local);
        assert!(undo_commit(&a).is_err());
        assert_eq!(sync(&a, true, true).unwrap(), Synced::default());

        let b = clone(&url, &tmp("ailleurs")).unwrap();
        assert!(b.ends_with("projet"));
        assert!(clone(&url, b.parent().unwrap()).unwrap_err().contains("existe déjà"));
        for (k, v) in [("user.name", "Autre"), ("user.email", "autre@exemple.fr"), ("commit.gpgsign", "false"), ("core.autocrlf", "false")] {
            git_ok(&b, &["config", k, v]).unwrap();
        }
        ecrire(&b, "note.md", "deux\n");
        commit(&b, &["note.md".into()], "Ailleurs").unwrap();
        sync(&b, true, true).unwrap();
        fetch(&a).unwrap();
        assert_eq!(status(&a).unwrap().behind, 1);

        // pas encore enregistré : rien n'est écrasé
        ecrire(&a, "note.md", "trois\n");
        assert!(sync(&a, true, false).unwrap_err().contains("pas encore enregistrés"));
        assert_eq!(lire(&a, "note.md"), "trois\n");
        commit(&a, &["note.md".into()], "Ici").unwrap();
        assert_eq!(sync(&a, true, true).unwrap_err(), "CONFLIT");
        let s = status(&a).unwrap();
        assert!(s.merging && s.files[0].kind == "conflict", "{s:?}");
        assert!(resolve(&a, "note.md", "done").unwrap_err().contains("marques de conflit"));
        assert!(commit(&a, &[], "x").unwrap_err().contains("conflits"));
        merge_abort(&a).unwrap();
        assert_eq!(lire(&a, "note.md"), "trois\n");
        assert_eq!(sync(&a, true, true).unwrap_err(), "CONFLIT");
        resolve(&a, "note.md", "theirs").unwrap();
        assert_eq!(lire(&a, "note.md"), "deux\n");
        commit(&a, &[], "Fusion").unwrap();
        assert!(!status(&a).unwrap().merging);
        assert_eq!(sync(&a, true, true).unwrap().sent, 2);

        // branches
        switch(&a, "essai/idée", true).unwrap();
        ecrire(&a, "idee.md", "i\n");
        commit(&a, &["idee.md".into()], "Idée").unwrap();
        assert_eq!(sync(&a, true, true).unwrap().sent, 4 + 1);
        switch(&a, "main", false).unwrap();
        assert!(!a.join("idee.md").exists());
        fetch(&b).unwrap();
        let l = branches(&b).unwrap();
        assert_eq!(l, [Branch { name: "main".into(), current: true, online: false }, Branch { name: "essai/idée".into(), current: false, online: true }]);
        switch(&b, "essai/idée", false).unwrap();
        assert!(b.join("idee.md").exists());
        merge(&a, "essai/idée").unwrap();
        assert!(a.join("idee.md").exists());
        assert!(switch(&a, "main", true).unwrap_err().contains("porte déjà"));
        assert!(switch(&a, "--orphan", false).is_err() && switch(&a, "a b", true).is_err());
        for d in [a, b.parent().unwrap().to_path_buf(), serveur.parent().unwrap().to_path_buf()] {
            let _ = std::fs::remove_dir_all(d);
        }
    }

    /// Un dépôt reçu d'ailleurs ne doit rien lancer tout seul, même quand on l'ouvre.
    #[test]
    #[cfg(unix)]
    fn depot_piege() {
        if !available() {
            return;
        }
        let d = projet("piege");
        let vu = d.with_extension("vu");
        let _ = std::fs::remove_file(&vu);
        ecrire(&d, "a.txt", "a\n");
        commit(&d, &["a.txt".into()], "a").unwrap();
        let cmd = format!("sh -c 'touch {}; cat'", vu.display());
        git_ok(&d, &["config", "core.fsmonitor", &cmd]).unwrap();
        git_ok(&d, &["config", "filter.x.clean", &cmd]).unwrap();
        git_ok(&d, &["config", "diff.x.textconv", &cmd]).unwrap();
        ecrire(&d, ".gitattributes", "*.txt filter=x diff=x\n");
        ecrire(&d, "a.txt", "b\n");
        let s = status(&d).unwrap();
        assert_eq!((s.risks.len(), s.files.len()), (2, 0), "{:?}", s.risks);
        assert!(diff(&d, "a.txt", None).is_err() && commit(&d, &["a.txt".into()], "b").is_err() && log(&d, None, 0, 5).is_err());
        assert!(!vu.exists(), "un programme du dépôt a été lancé");
        // hook
        git_ok(&d, &["config", "--unset", "filter.x.clean"]).unwrap();
        git_ok(&d, &["config", "--unset", "diff.x.textconv"]).unwrap();
        assert!(status(&d).unwrap().risks.is_empty());
        ecrire(&d, ".git/hooks/pre-commit", "#!/bin/sh\nexit 0\n");
        ecrire(&d, ".git/hooks/pre-push", "#!/bin/sh\ncommand -v git-lfs >/dev/null 2>&1 || exit 2\ngit lfs pre-push \"$@\"\n");
        assert_eq!(status(&d).unwrap().risks.len(), 1);
        assert!(!vu.exists());
        let _ = std::fs::remove_dir_all(d);
    }

    /// Essai de l'interface avec les vraies commandes : une demande JSON par ligne, une réponse par ligne.
    #[test]
    #[ignore = "lancé par l'essai de l'interface"]
    fn essai_interface() {
        use std::io::BufRead;
        fn rep<T: Serialize>(r: R<T>) -> serde_json::Value {
            r.map(|v| serde_json::json!({ "ok": v })).unwrap_or_else(|e| serde_json::json!({ "err": e }))
        }
        set_data_dir(&std::env::temp_dir());
        for l in std::io::stdin().lock().lines() {
            let v: serde_json::Value = serde_json::from_str(&l.unwrap()).unwrap();
            let s = |k: &str| v[k].as_str().map(str::to_string);
            let (d, rel, b) = (PathBuf::from(s("root").unwrap_or_default()), s("rel").unwrap_or_default(), |k: &str| v[k].as_bool().unwrap_or(false));
            let r = match v["cmd"].as_str().unwrap() {
                "git_status" => rep(status(&d)),
                "git_trust" => rep(trust(&d)),
                "git_init" => rep(init(&d)),
                "git_diff" => rep(match s("rev") { Some(r) => show_diff(&d, &r, &rel, s("from").as_deref()), None => diff(&d, &rel, s("from").as_deref()) }),
                "git_commit" => rep(commit(&d, &serde_json::from_value::<Vec<String>>(v["files"].clone()).unwrap(), &s("message").unwrap())),
                "git_undo_commit" => rep(undo_commit(&d)),
                "git_discard" => rep(discard(&d, &serde_json::from_value::<Vec<Entry2>>(v["files"].clone()).unwrap())),
                "git_log" => rep(log(&d, s("rel").as_deref(), v["skip"].as_u64().unwrap() as usize, v["count"].as_u64().unwrap() as usize)),
                "git_show" => rep(show(&d, &s("rev").unwrap())),
                "git_restore" => rep(restore(&d, &s("rev").unwrap(), &rel, s("old").as_deref())),
                "git_fetch" => rep(fetch(&d)),
                "git_sync" => rep(sync(&d, b("pull"), b("push"))),
                "git_set_remote" => rep(set_remote(&d, &s("url").unwrap())),
                "git_clone" => rep(clone(&s("url").unwrap(), Path::new(&s("parent").unwrap()))),
                "git_branches" => rep(branches(&d)),
                "git_switch" => rep(switch(&d, &s("name").unwrap(), b("create"))),
                "git_merge" => rep(merge(&d, &s("name").unwrap())),
                "git_resolve" => rep(resolve(&d, &rel, &s("keep").unwrap())),
                "git_merge_abort" => rep(merge_abort(&d)),
                "git_identity" => rep(set_identity(&d, &s("name").unwrap(), &s("email").unwrap(), b("global"))),
                "git_cancel" => rep(Ok(cancel())),
                c => serde_json::json!({ "err": format!("commande inconnue : {c}") }),
            };
            println!("@@{r}");
        }
    }

    #[test]
    fn adresses_et_messages() {
        for ok in ["https://github.com/moi/projet.git", "https://github.com/moi/projet", "git@github.com:moi/projet.git", "ssh://git@nas.local:22/volume1/p.git"] {
            assert!(valid_url(ok).is_ok(), "{ok}");
        }
        for non in ["", "ext::sh -c touch", "--upload-pack=x", "http://x/y", "file:///etc", "https://", "https://-x/y", "git@h:-x", "C:\\rien", "https://a b/c", "-oProxy=x@h:p"] {
            assert!(valid_url(non).is_err(), "{non}");
        }
        assert_eq!(hide_passwords("fatal: 'https://moi:mdp@github.com/a/b' et https://x.fr/@y"), "fatal: 'https://github.com/a/b' et https://x.fr/@y");
        let m = |e: &str| french(&Out { code: Some(1), out: vec![], err: e.into() });
        assert_eq!(m("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), "CONNEXION");
        assert_eq!(m("hint: x\nfatal: bizarre\n"), "Git : bizarre");
        assert!(m(" ! [rejected] main -> main (fetch first)").contains("Reçois-les"));
        assert!(safe_rel("a/../b").is_err() && safe_rel(".git/config").is_err() && safe_rel("a/.gitignore").is_ok());
    }
}
