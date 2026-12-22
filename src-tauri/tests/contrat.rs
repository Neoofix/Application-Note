//! Contrat entre l'interface (`src/*.js`) et Rust : chaque `invoke("commande", { … })` vise une
//! commande enregistrée, avec les bons noms d'arguments, et chaque évènement écouté est envoyé
//! (et inversement). Une erreur ici ne se verrait sinon qu'une fois l'appli lancée.
use std::collections::{BTreeMap, BTreeSet};
use std::{fs, path::Path};

fn files(dir: &Path, ext: &str, out: &mut Vec<(String, String)>) {
    for e in fs::read_dir(dir).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            if p.file_name().unwrap() != "vendor" {
                files(&p, ext, out);
            }
        } else if p.extension().is_some_and(|x| x == ext) {
            // « => » : le chevron ne ferme rien
            let text = fs::read_to_string(&p).unwrap().replace("=>", "= ");
            out.push((p.file_name().unwrap().to_string_lossy().into_owned(), text));
        }
    }
}

fn read(rel: &str, ext: &str) -> Vec<(String, String)> {
    let mut out = vec![];
    files(&Path::new(env!("CARGO_MANIFEST_DIR")).join(rel), ext, &mut out);
    out
}

/// Morceaux séparés par des virgules jusqu'à la parenthèse (ou accolade) fermante ; `s` commence après l'ouvrante.
fn split_args(s: &str) -> Vec<String> {
    let (mut depth, mut quote, mut cur, mut out) = (0i32, None, String::new(), vec![]);
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if let Some(q) = quote {
            cur.push(c);
            if c == '\\' {
                cur.extend(chars.next());
            } else if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            '"' | '\'' | '`' => quote = Some(c),
            '(' | '[' | '{' | '<' => depth += 1,
            ')' | ']' | '}' | '>' => {
                if depth == 0 {
                    break;
                }
                depth -= 1;
            }
            ',' if depth == 0 => {
                out.push(std::mem::take(&mut cur).trim().to_string());
                continue;
            }
            _ => {}
        }
        cur.push(c);
    }
    if !cur.trim().is_empty() {
        out.push(cur.trim().to_string());
    }
    out
}

fn literals(s: &str) -> Vec<String> {
    s.split('"').skip(1).step_by(2).map(str::to_string).collect()
}

fn camel(s: &str) -> String {
    let mut up = false;
    s.chars()
        .filter_map(|c| match c {
            '_' => { up = true; None }
            c if up => { up = false; Some(c.to_ascii_uppercase()) }
            c => Some(c),
        })
        .collect()
}

/// Texte qui suit chaque `name(` (mot entier).
fn calls<'a>(src: &'a str, name: &str) -> Vec<(usize, &'a str)> {
    src.match_indices(name)
        .filter(|(i, _)| !src[..*i].ends_with(|c: char| c.is_alphanumeric() || c == '_' || c == '.' && name == "listen("))
        .map(|(i, m)| (src[..i].lines().count(), &src[i + m.len()..]))
        .collect()
}

/// Commandes marquées `#[tauri::command]` : arguments (nom côté interface, facultatif ou non).
fn commands(rust: &[(String, String)]) -> BTreeMap<String, Vec<(String, bool)>> {
    let mut out = BTreeMap::new();
    for (_, src) in rust {
        let src = src.replace("'_", ""); // durée de vie, pas un guillemet
        for part in src.split("#[tauri::command").skip(1) {
            let at = part.find("fn ").unwrap() + 3;
            let open = at + part[at..].find('(').unwrap();
            let name = part[at..open].split('<').next().unwrap().trim().to_string();
            let args = split_args(&part[open + 1..])
                .iter()
                .filter_map(|a| {
                    let (n, t) = a.split_once(':')?;
                    let t = t.trim();
                    let injected = ["State<", "AppHandle", "WebviewWindow", "Window", "Webview"]
                        .iter()
                        .any(|k| t.trim_start_matches("tauri::").starts_with(k));
                    (!injected).then(|| (camel(n.trim().trim_start_matches("mut ")), t.starts_with("Option<")))
                })
                .collect();
            out.insert(name, args);
        }
    }
    out
}

#[test]
fn commandes_et_arguments() {
    let rust = read("src", "rs");
    let cmds = commands(&rust);
    let main = &rust.iter().find(|(n, _)| n == "main.rs").unwrap().1;
    let at = main.find("generate_handler![").unwrap() + "generate_handler![".len();
    let handled: BTreeSet<String> = split_args(&main[at..]).iter().map(|c| c.rsplit("::").next().unwrap().to_string()).collect();
    let mut bad = vec![];
    for name in cmds.keys().filter(|n| !handled.contains(*n)) {
        bad.push(format!("commande « {name} » absente de generate_handler!"));
    }
    let mut js = read("../src", "js");
    js.extend(read("extensions", "js"));
    let (mut seen, mut used) = (0, BTreeSet::new());
    for (file, src) in &js {
        for (line, rest) in calls(src, "invoke(") {
            let args = split_args(rest);
            for name in args.first().map(|a| literals(a)).unwrap_or_default() {
                seen += 1;
                used.insert(name.clone());
                let place = format!("{file}:{line} {name}");
                let Some(want) = cmds.get(&name).filter(|_| handled.contains(&name)) else {
                    bad.push(format!("{place} : commande inconnue"));
                    continue;
                };
                let body = match args.get(1) {
                    None => String::new(),
                    Some(o) if o.starts_with('{') => o[1..].to_string(),
                    Some(_) => continue, // objet construit ailleurs
                };
                let given = split_args(&body);
                let open = given.iter().any(|g| g.starts_with("..."));
                let keys: BTreeSet<String> = given
                    .iter()
                    .filter(|g| !g.starts_with("..."))
                    .map(|g| g.split(':').next().unwrap().trim().trim_matches('"').to_string())
                    .collect();
                for k in keys.iter().filter(|k| !want.iter().any(|(n, _)| n == *k)) {
                    bad.push(format!("{place} : argument « {k} » inconnu"));
                }
                for (n, _) in want.iter().filter(|(n, opt)| !opt && !open && !keys.contains(n)) {
                    bad.push(format!("{place} : argument « {n} » manquant"));
                }
            }
        }
    }
    assert!(seen > 200, "les appels ne sont plus reconnus ({seen})");
    println!("commandes jamais appelées en direct : {:?}", handled.difference(&used).collect::<Vec<_>>());
    assert!(bad.is_empty(), "{}", bad.join("\n"));
}

#[test]
fn evenements() {
    let names = |list: &[(String, String)], call: &str, nth: usize| -> BTreeSet<String> {
        list.iter()
            .flat_map(|(_, s)| calls(s, call).into_iter().filter_map(move |(_, r)| split_args(r).get(nth).map(|a| literals(a))))
            .flatten()
            .filter(|n| !n.contains(' ')) // `emit(Output { … })` de run.rs : une fonction, pas un évènement
            .collect()
    };
    let rust: Vec<_> = read("src", "rs").into_iter().map(|(n, s)| (n, s.replace(".emit", " emit"))).collect();
    let mut sent = names(&rust, "emit(", 0);
    sent.extend(names(&rust, "emit_to(", 1));
    let heard: BTreeSet<_> = names(&read("../src", "js"), "listen(", 0).into_iter().filter(|e| !e.starts_with("tauri://")).collect();
    assert!(heard.len() > 10, "les écoutes ne sont plus reconnues : {heard:?}");
    assert_eq!(sent, heard, "évènements envoyés par Rust / écoutés par l'interface");
}
