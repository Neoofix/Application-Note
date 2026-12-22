//! Tableau Kanban des tâches (`src/kanban.js`) : lecture de toutes les tâches (à faire, en cours,
//! faites) d'un projet et de notes choisies, puis petites écritures : chaque changement ne réécrit
//! que la ligne de la tâche (voir `taches::edit_line`), et seulement si elle n'a pas changé.

use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use serde::Serialize;

use crate::project;
use crate::store::mtime_ms;
use crate::taches::{edit_line, file_tasks, is_note_file, read_utf8, task_line, write_utf8, TaskHit, TaskState};

#[derive(Serialize, Debug)]
pub struct Card {
    #[serde(flatten)]
    pub hit: TaskHit,
    /// Rang de la tâche dans son fichier (pour la retrouver dans l'éditeur).
    pub idx: usize,
    /// Dernière modification du fichier (ms) : les tâches faites les plus récentes d'abord.
    pub mtime: i64,
}

#[derive(Serialize, Debug, Default)]
pub struct Board {
    pub tasks: Vec<Card>,
    /// Tâches faites trouvées (seules les `MAX_DONE` plus récentes sont renvoyées).
    pub done: usize,
    /// Trop de tâches à faire : la liste est coupée.
    pub more: bool,
    /// Notes demandées mais illisibles (déplacées, lecteur débranché…).
    pub unread: usize,
}

const MAX_OPEN: usize = 5000;
const MAX_DONE: usize = 1000;
const MAX_FILES: usize = 5000;
/// Attente au plus pour savoir si un disque répond (lecteur réseau débranché).
const DISK_WAIT: Duration = Duration::from_millis(1500);

/// Le disque d'un chemin (lecteur, partage réseau, ou début du chemin sous Mac et Linux).
fn disk_of(p: &Path) -> PathBuf {
    match p.components().next() {
        Some(c @ Component::Prefix(_)) => PathBuf::from(c.as_os_str()),
        _ => p.components().take(4).collect(),
    }
}

/// Le fichier existe-t-il ? `None` si le disque ne répond pas à temps.
fn answers(p: &Path) -> Option<bool> {
    let (tx, rx) = mpsc::channel();
    let p = p.to_path_buf();
    std::thread::spawn(move || {
        let _ = tx.send(p.is_file());
    });
    rx.recv_timeout(DISK_WAIT).ok()
}

/// Tâches des notes du projet `root` et des fichiers `extra` (.md / .txt).
pub fn board(root: Option<&Path>, extra: &[PathBuf]) -> Board {
    let mut files: Vec<PathBuf> = Vec::new();
    if let Some(r) = root {
        project::walk(r, 0, &mut files);
        files.retain(|p| is_note_file(p));
        files.sort();
        files.truncate(MAX_FILES);
    }
    let mut b = Board::default();
    let mut seen: HashSet<PathBuf> = files.iter().cloned().collect();
    // un disque qui ne répond pas n'est essayé qu'une fois
    let mut disks: HashMap<PathBuf, bool> = HashMap::new();
    for p in extra.iter().filter(|p| is_note_file(p)).take(MAX_FILES) {
        if !seen.insert(p.clone()) {
            continue;
        }
        let ok = match disks.get(&disk_of(p)) {
            Some(false) => false,
            Some(true) => p.is_file(),
            None => {
                let a = answers(p);
                disks.insert(disk_of(p), a.is_some());
                a == Some(true)
            }
        };
        if ok { files.push(p.clone()) } else { b.unread += 1 }
    }
    let mut done: Vec<Card> = Vec::new();
    for p in &files {
        let Some(text) = project::read_small(p) else { continue };
        let hits = file_tasks(p, &text);
        if hits.is_empty() {
            continue;
        }
        let mtime = mtime_ms(p).unwrap_or(0);
        for (idx, hit) in hits.into_iter().enumerate() {
            let card = Card { hit, idx, mtime };
            if card.hit.state == TaskState::Done {
                done.push(card);
            } else if b.tasks.len() < MAX_OPEN {
                b.tasks.push(card);
            } else {
                b.more = true;
            }
        }
    }
    b.done = done.len();
    done.sort_by_key(|c| std::cmp::Reverse(c.mtime));
    done.truncate(MAX_DONE);
    b.tasks.append(&mut done);
    b
}

fn one_line(text: &str) -> Result<String, String> {
    let t = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if t.is_empty() { Err("Écris d'abord le texte de la tâche.".into()) } else { Ok(t) }
}

fn check_note(path: &Path) -> Result<(), String> {
    if is_note_file(path) { Ok(()) } else { Err("Les tâches vont dans une note .md ou .txt.".into()) }
}

/// Change l'état d'une tâche.
pub fn set(path: &Path, line: usize, raw: &str, state: TaskState) -> Result<(), String> {
    check_note(path)?;
    crate::taches::set_state(path, line, raw, state)
}

/// Remplace le texte d'une tâche ; renvoie le texte écrit.
pub fn edit(path: &Path, line: usize, raw: &str, text: &str) -> Result<String, String> {
    check_note(path)?;
    let text = one_line(text)?;
    edit_line(path, line, raw, |cur, _| {
        let head = &cur[..cur.len() - raw.len()];
        // « - [ ] » seul : l'espace après la case a pu être retirée
        format!("{head}{}{text}", if head.ends_with(' ') { "" } else { " " })
    })?;
    Ok(text)
}

/// Ajoute une tâche sous la dernière du fichier (sinon à la fin) ; renvoie sa ligne.
/// `md` : la note est en Markdown (sinon deviné pour un .txt).
pub fn add(path: &Path, text: &str, state: TaskState, md: Option<bool>) -> Result<usize, String> {
    check_note(path)?;
    let text = one_line(text)?;
    let (bom, old) = read_utf8(path)?;
    let md = crate::store::is_md_path(path) || md.unwrap_or_else(|| crate::md::detect(&old).unwrap_or(false));
    let mark = match (md, state) {
        (true, TaskState::Todo) => "- [ ]",
        (true, TaskState::Doing) => "- [/]",
        (true, TaskState::Done) => "- [x]",
        (false, TaskState::Todo) => "☐",
        (false, TaskState::Doing) => "◐",
        (false, TaskState::Done) => "☑",
    };
    let new = format!("{mark} {text}");
    let eol = if old.contains('\n') && !old.contains("\r\n") { "\n" } else { "\r\n" };
    let mut lines: Vec<&str> = old.split('\n').collect();
    // le texte finit par un retour à la ligne : pas de « dernière ligne » vide
    let ends = lines.last().is_some_and(|l| l.is_empty());
    if ends {
        lines.pop();
    }
    let mut fence = false;
    let mut last = None;
    for (i, l) in lines.iter().enumerate() {
        if l.trim_start().starts_with("```") {
            fence = !fence;
        } else if !fence && task_line(l.trim_end_matches('\r')).is_some() {
            last = Some(i);
        }
    }
    let indented = |l: &str| l.starts_with([' ', '\t']) && !l.trim().is_empty();
    let at = match last {
        Some(mut i) => {
            // après les lignes en retrait qui dépendent de la dernière tâche
            while lines.get(i + 1).is_some_and(|l| indented(l)) {
                i += 1;
            }
            i + 1
        }
        None => lines.len(),
    };
    let start: usize = lines[..at].iter().map(|l| l.len() + 1).sum::<usize>().min(old.len());
    let mut out = old[..start].to_string();
    if !out.is_empty() && !out.ends_with('\n') {
        out.push_str(eol);
    }
    let mut line = at;
    // Markdown : une ligne vide entre un texte et la liste
    if md && last.is_none() && lines.last().is_some_and(|l| !l.trim().is_empty()) {
        out.push_str(eol);
        line += 1;
    }
    out.push_str(&new);
    if start < old.len() || ends || old.is_empty() {
        out.push_str(eol);
    }
    out.push_str(&old[start..]);
    write_utf8(path, bom, &out)?;
    Ok(line)
}

/// Note « Tâches » du projet (où qu'elle soit), créée à la racine si elle n'existe pas.
pub fn tasks_note(root: &Path) -> Result<PathBuf, String> {
    match project::find_note(root, "Tâches").filter(|p| is_note_file(p)) {
        Some(p) => Ok(p),
        None => project::create_file(root, "Tâches", "md"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use TaskState::{Doing, Done, Todo};

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-kanban-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn tableau_d_un_projet() {
        let d = dir("lire");
        let ailleurs = dir("ailleurs");
        fs::write(d.join("Été #1.md"), "# Titre\n- [ ] Un 📅 2026-12-20\n- [/] Deux\n\t- [x] Sous-tâche\n```\n- [ ] code\n```\n").unwrap();
        fs::write(d.join("b.txt"), "☐ A\r\n◐ B\r\n☑ C\r\n").unwrap();
        fs::write(d.join("secret.notes-verrou"), "- [ ] jamais lu\n").unwrap();
        fs::write(ailleurs.join("autre.md"), "- [/] Ailleurs\n").unwrap();
        let extra = [ailleurs.join("autre.md"), ailleurs.join("autre.md"), ailleurs.join("absent.md"), ailleurs.join("x.py"), d.join("b.txt")];
        let b = board(Some(&d), &extra);
        let by = |s| b.tasks.iter().filter(|c| c.hit.state == s).map(|c| c.hit.text.as_str()).collect::<HashSet<_>>();
        assert_eq!(by(Todo), HashSet::from(["Un 📅 2026-12-20", "A"]));
        assert_eq!(by(Doing), HashSet::from(["Deux", "B", "Ailleurs"]));
        assert_eq!(by(Done), HashSet::from(["Sous-tâche", "C"]));
        assert_eq!((b.done, b.unread, b.more), (2, 1, false));
        let sub = b.tasks.iter().find(|c| c.hit.text == "Sous-tâche").unwrap();
        assert_eq!((sub.idx, sub.hit.line), (2, 3));
        // forme envoyée à l'interface
        let j = serde_json::to_value(sub).unwrap();
        assert_eq!((j["state"].as_str(), j["raw"].as_str(), j["idx"].as_u64()), (Some("done"), Some("Sous-tâche"), Some(2)));
        assert!(j["mtime"].as_i64().unwrap() > 0 && j["path"].is_string());
        let _ = fs::remove_dir_all(&d);
        let _ = fs::remove_dir_all(&ailleurs);
    }

    /// Fichiers au hasard : seule la ligne de la tâche change, à l'octet près.
    #[test]
    fn fichiers_au_hasard() {
        const LINES: [&str; 22] = [
            "", "texte", "# Titre é", "- [ ] à faire", "- [/] en cours 📅 2026-12-20", "- [x] faite", "- [X] FAITE", "\t* [ ] sous-tâche", "  + [ ] plus", "3. [ ] numérotée", "☐ une", "◐ deux", "☑", "☒ trois",
            "[CENTRE] ☐ centrée", "- [ ]", "- [ ] ", "```", "\tsuite", "| a | b |", "- [-] annulée", "- [ ] 🙂 `code` \\* [[Note]]",
        ];
        let d = dir("hasard");
        let mut seed = 0x1234_5678_9ABC_DEF1_u64;
        let mut next = move |n: usize| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % n as u64) as usize
        };
        for _ in 0..1500 {
            let eol = ["\n", "\r\n"][next(2)];
            let lines: Vec<&str> = (0..next(9)).map(|_| LINES[next(LINES.len())]).collect();
            let text = format!("{}{}{}", ["", "\u{feff}"][next(2)], lines.join(eol), if lines.is_empty() { "" } else { ["", eol][next(2)] });
            let p = d.join(["n.md", "n.txt"][next(2)]);
            fs::write(&p, &text).unwrap();
            let split = |t: &str| t.split('\n').map(str::to_string).collect::<Vec<_>>();
            let before = split(&text);
            for c in board(None, std::slice::from_ref(&p)).tasks {
                let state = [Todo, Doing, Done][next(3)];
                set(&p, c.hit.line, &c.hit.raw, state).unwrap();
                let now = split(&fs::read_to_string(&p).unwrap());
                assert_eq!(now.len(), before.len());
                assert!((0..now.len()).all(|i| i == c.hit.line || now[i] == before[i]), "{text:?}");
                assert_eq!(task_line(now[c.hit.line].trim_start_matches('\u{feff}').trim_end_matches('\r')).unwrap(), (state, task_line(before[c.hit.line].trim_start_matches('\u{feff}').trim_end_matches('\r')).unwrap().1, c.hit.raw.as_str()));
                // remis comme avant (« [X] » et « ☒ » deviennent « [x] » et « ☑ »)
                set(&p, c.hit.line, &c.hit.raw, c.hit.state).unwrap();
                assert_eq!(fs::read_to_string(&p).unwrap()[..].replace("[X]", "[x]").replace('☒', "☑"), text.replace("[X]", "[x]").replace('☒', "☑"));
                assert_eq!(edit(&p, c.hit.line, &c.hit.raw, " neuf 🙂 ").unwrap(), "neuf 🙂");
                assert!(edit(&p, c.hit.line, "ancien texte", "x").is_err());
                fs::write(&p, &text).unwrap();
            }
            // ajout : une ligne de plus (deux avec la ligne vide avant une liste), le reste intact
            let at = add(&p, "ajoutée", Doing, None).unwrap();
            let after = fs::read_to_string(&p).unwrap();
            let mut now = split(&after);
            assert_eq!(task_line(now[at].trim_start_matches('\u{feff}').trim_end_matches('\r')).unwrap().2, "ajoutée", "{text:?} -> {after:?}");
            if at == 0 {
                now[0] = now[0].starts_with('\u{feff}').then(|| "\u{feff}".to_string()).unwrap_or_default();
            } else {
                now.remove(at);
            }
            let clean = |v: &[String]| v.concat().replace('\r', "");
            assert_eq!(clean(&now), clean(&before), "{text:?} -> {after:?}");
        }
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn une_seule_ligne_reecrite() {
        let d = dir("ecrire");
        let p = d.join("n.md");
        // mise en forme que Notes écrirait autrement : le reste du fichier ne bouge pas
        let src = "Titre\n=====\n* [ ] un  \r\n+ [x]   deux\n\n  - [/] trois *ital*";
        fs::write(&p, format!("\u{feff}{src}")).unwrap();
        set(&p, 2, "un  ", Doing).unwrap();
        set(&p, 3, "  deux", Todo).unwrap();
        set(&p, 5, "trois *ital*", Done).unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "\u{feff}Titre\n=====\n* [/] un  \r\n+ [ ]   deux\n\n  - [x] trois *ital*");
        assert_eq!(edit(&p, 5, "trois *ital*", " Trois\n bis 📅 2027-01-02 ").unwrap(), "Trois bis 📅 2027-01-02");
        assert_eq!(edit(&p, 2, "un  ", "Un").unwrap(), "Un");
        assert_eq!(fs::read_to_string(&p).unwrap(), "\u{feff}Titre\n=====\n* [/] Un\r\n+ [ ]   deux\n\n  - [x] Trois bis 📅 2027-01-02");
        // changée entre-temps, plus là, vide, autre type de fichier : rien n'est écrit
        let before = fs::read(&p).unwrap();
        assert!(set(&p, 2, "un", Done).is_err());
        assert!(set(&p, 0, "Titre", Done).is_err());
        assert!(set(&p, 99, "x", Done).is_err());
        assert!(edit(&p, 2, "Un", "  ").is_err());
        assert_eq!(fs::read(&p).unwrap(), before);
        fs::write(d.join("a.py"), "- [ ] x").unwrap();
        assert!(set(&d.join("a.py"), 0, "x", Done).is_err());
        // .txt : case seule, alignement
        let t = d.join("t.txt");
        fs::write(&t, "☐\r\n[CENTRE] ◐ milieu\r\n").unwrap();
        edit(&t, 0, "", "rempli").unwrap();
        set(&t, 1, "milieu", Done).unwrap();
        assert_eq!(fs::read_to_string(&t).unwrap(), "☐ rempli\r\n[CENTRE] ☑ milieu\r\n");
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn ajouter_une_tache() {
        let d = dir("ajouter");
        let p = d.join("n.md");
        let check = |src: &str, state, md, want: &str, line: usize| {
            fs::write(&p, src).unwrap();
            assert_eq!(add(&p, "neuf", state, md).unwrap(), line, "{src:?}");
            assert_eq!(fs::read_to_string(&p).unwrap(), want);
            assert!(task_line(want.lines().nth(line).unwrap()).is_some(), "{want:?}");
        };
        check("", Todo, None, "- [ ] neuf\r\n", 0);
        check("# T\r\n\r\n", Todo, None, "# T\r\n\r\n- [ ] neuf\r\n", 2);
        check("Texte", Doing, None, "Texte\r\n\r\n- [/] neuf", 2);
        check("- [ ] a\n\t- détail\n\nFin\n", Done, None, "- [ ] a\n\t- détail\n- [x] neuf\n\nFin\n", 2);
        check("- [ ] a", Todo, None, "- [ ] a\r\n- [ ] neuf", 1);
        check("- [ ] a\n```\n- [ ] code\n```\n", Todo, None, "- [ ] a\n- [ ] neuf\n```\n- [ ] code\n```\n", 1);
        let t = d.join("t.txt");
        fs::write(&t, "Bonjour\r\n").unwrap();
        add(&t, "un\ndeux", Doing, None).unwrap();
        assert_eq!(fs::read_to_string(&t).unwrap(), "Bonjour\r\n◐ un deux\r\n");
        fs::write(&t, "# T\r\n- a\r\n").unwrap();
        add(&t, "md", Todo, None).unwrap();
        assert_eq!(fs::read_to_string(&t).unwrap(), "# T\r\n- a\r\n\r\n- [ ] md\r\n");
        assert!(add(&t, " ", Todo, None).is_err());
        // note « Tâches » : créée une fois, puis retrouvée
        let n = tasks_note(&d).unwrap();
        assert_eq!(n.file_name().unwrap().to_string_lossy(), "Tâches.md");
        add(&n, "x", Todo, None).unwrap();
        assert_eq!(fs::canonicalize(tasks_note(&d).unwrap()).unwrap(), fs::canonicalize(&n).unwrap());
        assert_eq!(fs::read_to_string(&n).unwrap(), "# Tâches\r\n\r\n- [ ] x\r\n");
        let _ = fs::remove_dir_all(&d);
    }
}
