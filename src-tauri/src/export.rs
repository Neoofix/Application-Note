//! Partage et export avancés : documents Word / RTF tout neufs à partir d'une note,
//! lecture de toutes les notes d'un projet (ordre de l'arbre) et écriture d'un petit
//! site web statique préparé par l'interface (`src/export.js`).

use crate::office::{self, Format};
use crate::project;
use crate::store;
use crate::txt::{self, Block, Run};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

/// Nombre maximum de notes lues pour exporter un projet.
pub const MAX_NOTES: usize = 2000;
/// Images copiées dans le site : taille maximale d'une image et du total.
const MAX_IMAGE: u64 = 25 * 1024 * 1024;
const MAX_IMAGES_TOTAL: u64 = 500 * 1024 * 1024;
/// Fichiers lus comme des notes dans un projet.
const NOTE_EXTS: &[&str] = &["md", "markdown", "txt", "docx", "docm", "rtf", "doc"];
/// Images recopiées à côté des pages du site.
const IMAGE_EXTS: &[&str] = &["png", "jpg", "jpeg", "gif", "svg", "webp", "bmp", "avif", "ico"];

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default()
}

/* ----------------------------- Word et RTF ----------------------------- */

/// Prépare les blocs d'une note pour un document Office neuf : plus d'adresses
/// d'origine, code Markdown en Consolas, séparateur visible, liens [[…]] en texte simple.
fn office_blocks(blocks: &[Block]) -> Vec<Block> {
    let fix_runs = |runs: &mut Vec<Run>, code: bool| {
        for r in runs.iter_mut() {
            if r.link.as_deref().is_some_and(|l| l.starts_with("wiki:")) {
                r.link = None;
            }
            if code && r.font.is_none() {
                r.font = Some("Consolas".into());
            }
        }
    };
    blocks
        .iter()
        .filter(|b| !b.lock)
        .map(|b| {
            let mut b = b.clone();
            let src = b.src.take().unwrap_or_default();
            if src == "md:hr" {
                b.runs = vec![Run { text: "―――――――――――――――".into(), ..Default::default() }];
                b.align = txt::Align::Center;
            }
            let code = src.starts_with("md:code");
            fix_runs(&mut b.runs, code);
            for row in b.rows.iter_mut() {
                for cell in row.iter_mut() {
                    fix_runs(cell, false);
                }
            }
            b
        })
        .collect()
}

/// Document Word (.docx) ou RTF tout neuf à partir des blocs d'une note.
pub fn office_bytes(format: &str, blocks: &[Block]) -> Result<Vec<u8>, String> {
    let fmt = match format {
        "docx" => Format::Docx,
        "rtf" => Format::Rtf,
        _ => return Err("Format d'export inconnu.".into()),
    };
    let mut blocks = office_blocks(blocks);
    if blocks.is_empty() {
        blocks.push(Block::default());
    }
    office::write(fmt, None, &blocks)
}

/* -------------------------- notes d'un projet -------------------------- */

#[derive(Serialize, Debug)]
pub struct ProjectNote {
    /// Chemin relatif au projet, avec des « / ».
    pub rel: String,
    pub title: String,
    pub blocks: Vec<Block>,
    pub md: bool,
}

#[derive(Serialize, Debug, Default)]
pub struct ProjectNotes {
    pub notes: Vec<ProjectNote>,
    /// Images du projet (chemins relatifs), recopiées dans le site.
    pub images: Vec<String>,
    /// Le projet a plus de notes que `MAX_NOTES` : la liste est coupée.
    pub cut: bool,
}

fn rel_of(root: &Path, p: &Path) -> String {
    p.strip_prefix(root).unwrap_or(p).components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/")
}

fn walk(root: &Path, dir: &Path, depth: usize, out: &mut ProjectNotes, files: &mut Vec<PathBuf>) {
    if depth > 12 || files.len() >= MAX_NOTES {
        if files.len() >= MAX_NOTES {
            out.cut = true;
        }
        return;
    }
    let Ok(entries) = project::list_dir(dir) else { return };
    let code = project::has_build_marker(dir);
    for e in entries {
        let p = PathBuf::from(&e.path);
        if e.dir {
            if code && project::BUILD_DIRS.iter().any(|b| b.eq_ignore_ascii_case(&e.name)) {
                continue;
            }
            walk(root, &p, depth + 1, out, files);
        } else if NOTE_EXTS.contains(&e.ext.as_str()) {
            if files.len() >= MAX_NOTES {
                out.cut = true;
                return;
            }
            files.push(p);
        } else if IMAGE_EXTS.contains(&e.ext.as_str()) && out.images.len() < 5000 {
            out.images.push(rel_of(root, &p));
        }
    }
}

/// Toutes les notes d'un projet, dans l'ordre de l'arbre (dossiers d'abord, tri naturel).
/// Les fichiers illisibles sont sautés.
pub fn project_notes(root: &Path) -> Result<ProjectNotes, String> {
    if !root.is_dir() {
        return Err(format!("Le dossier « {} » est introuvable.", root.display()));
    }
    let mut out = ProjectNotes::default();
    let mut files = Vec::new();
    walk(root, root, 0, &mut out, &mut files);
    for p in files {
        let Ok(l) = store::read_file(&p, false) else { continue };
        out.notes.push(ProjectNote { rel: rel_of(root, &p), title: l.title, blocks: l.blocks, md: l.md });
    }
    Ok(out)
}

/* ------------------------------ site web ------------------------------ */

#[derive(Deserialize, Debug)]
pub struct SiteFile {
    /// Chemin relatif dans le site (« Cours/Maths.html »).
    pub path: String,
    pub content: String,
}

/// Chemin relatif sûr : pas de chemin absolu, de lecteur, de « .. » ni de nom interdit.
fn safe_rel(rel: &str) -> Option<PathBuf> {
    if rel.is_empty() || rel.len() > 400 || rel.contains('\\') || rel.contains(':') {
        return None;
    }
    let p = Path::new(rel);
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(s) => {
                let s = s.to_string_lossy();
                if s.starts_with('.') || s.chars().any(|c| c.is_control() || "*?\"<>|".contains(c)) || s.ends_with(' ') {
                    return None;
                }
                out.push(&*s);
            }
            _ => return None,
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

/// Dossier qui n'existe pas encore : « nom », sinon « nom 2 », « nom 3 »…
fn unique_dir(parent: &Path, name: &str) -> PathBuf {
    let clean: String = name.chars().map(|c| if c.is_control() || "\\/:*?\"<>|".contains(c) { '_' } else { c }).collect();
    let clean = clean.trim().trim_end_matches('.');
    let clean = if clean.is_empty() { "Site" } else { clean };
    let first = parent.join(clean);
    if !first.exists() {
        return first;
    }
    (2..1000).map(|i| parent.join(format!("{clean} {i}"))).find(|p| !p.exists()).unwrap_or(first)
}

/// Écrit le site dans un nouveau dossier de `parent` et y recopie les images du projet
/// (`root`). Renvoie le chemin de la page d'accueil.
pub fn write_site(parent: &Path, name: &str, files: &[SiteFile], root: Option<&Path>, images: &[String]) -> Result<PathBuf, String> {
    let checked: Vec<(PathBuf, &str)> = files
        .iter()
        .map(|f| match safe_rel(&f.path) {
            Some(p) if matches!(ext_of(&p).as_str(), "html" | "css" | "js") => Ok((p, f.content.as_str())),
            _ => Err(format!("Nom de page refusé : « {} »", f.path)),
        })
        .collect::<Result<_, _>>()?;
    if !checked.iter().any(|(p, _)| p == Path::new("index.html")) {
        return Err("La page d'accueil du site manque.".into());
    }
    let dir = unique_dir(parent, name);
    let io = |what: &str, e: std::io::Error| project::io_msg(what, &e);
    fs::create_dir_all(&dir).map_err(|e| io("Impossible de créer le dossier du site", e))?;
    for (rel, content) in &checked {
        let path = dir.join(rel);
        if let Some(p) = path.parent() {
            fs::create_dir_all(p).map_err(|e| io("Impossible de créer un dossier du site", e))?;
        }
        fs::write(&path, content).map_err(|e| io(&format!("Impossible d'écrire « {} »", rel.display()), e))?;
    }
    if let Some(root) = root {
        let mut total = 0u64;
        for rel in images {
            let Some(r) = safe_rel(rel) else { continue };
            if !IMAGE_EXTS.contains(&ext_of(&r).as_str()) {
                continue;
            }
            let from = root.join(&r);
            let Ok(meta) = fs::metadata(&from) else { continue };
            if !meta.is_file() || meta.len() > MAX_IMAGE || total + meta.len() > MAX_IMAGES_TOTAL {
                continue;
            }
            let to = dir.join(&r);
            if to.exists() {
                continue; // une page porte déjà ce nom : la page gagne
            }
            if let Some(p) = to.parent() {
                let _ = fs::create_dir_all(p);
            }
            if fs::copy(&from, &to).is_ok() {
                total += meta.len();
            }
        }
    }
    Ok(dir.join("index.html"))
}

/// Markdown d'une note (bouton « Copier en Markdown »).
pub fn blocks_md(mut blocks: Vec<Block>) -> String {
    txt::sanitize_blocks(&mut blocks);
    crate::md::clean(&mut blocks);
    crate::md::to_md(&blocks)
}

/// Blocs -> texte d'un fichier `.md` ou `.txt` (`notes.notes` des extensions).
pub fn blocks_text(mut blocks: Vec<Block>, md: bool) -> String {
    if md {
        return blocks_md(blocks);
    }
    txt::sanitize_blocks(&mut blocks);
    txt::to_txt(&blocks)
}

/// Texte d'un fichier `.md` ou `.txt` -> blocs.
pub fn text_blocks(text: &str, md: bool) -> Vec<Block> {
    if md { crate::md::from_md(text) } else { txt::from_txt(text) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::txt::{Kind, Run};
    use std::io::Read;

    fn run(t: &str) -> Run {
        Run { text: t.into(), ..Default::default() }
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-export-{name}-{}-{}", std::process::id(), store::now_ms()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn document_xml(bytes: &[u8]) -> String {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes.to_vec())).unwrap();
        let mut s = String::new();
        zip.by_name("word/document.xml").unwrap().read_to_string(&mut s).unwrap();
        s
    }

    #[test]
    fn note_exportee_en_word() {
        let blocks = vec![
            Block { runs: vec![Run { text: "Mon titre".into(), b: true, size: Some(32), ..Default::default() }], ..Default::default() },
            Block {
                runs: vec![
                    run("Du texte "),
                    Run { text: "gras".into(), b: true, ..Default::default() },
                    run(", "),
                    Run { text: "en rouge".into(), color: Some("#c00000".into()), ..Default::default() },
                    run(" et "),
                    Run { text: "un lien".into(), link: Some("https://exemple.fr/".into()), ..Default::default() },
                    run(" vers "),
                    Run { text: "Autre note".into(), link: Some("wiki:Autre note".into()), ..Default::default() },
                ],
                ..Default::default()
            },
            Block { kind: Kind::Ul, runs: vec![run("premier point")], ..Default::default() },
            Block { kind: Kind::Ol, runs: vec![run("étape un")], ..Default::default() },
            Block {
                kind: Kind::Table,
                header: true,
                rows: vec![vec![vec![run("Nom")], vec![run("Âge")]], vec![vec![run("Léa")], vec![run("12")]]],
                ..Default::default()
            },
            Block { runs: vec![run("let x = 1;")], src: Some("md:code:rust".into()), ..Default::default() },
            Block { runs: vec![run("image")], lock: true, src: Some("d:4".into()), ..Default::default() },
        ];
        let bytes = office_bytes("docx", &blocks).unwrap();
        let xml = document_xml(&bytes);
        for t in ["Mon titre", "gras", "en rouge", "un lien", "Autre note", "premier point", "étape un", "Léa", "let x = 1;"] {
            assert!(xml.contains(t), "{t} manque dans le document");
        }
        assert!(xml.contains("<w:b/>"), "gras perdu");
        assert!(xml.contains("C00000") || xml.contains("c00000"), "couleur perdue");
        assert!(xml.contains("<w:hyperlink"), "lien perdu");
        assert_eq!(xml.matches("<w:hyperlink").count(), 1, "un lien [[…]] ne doit pas devenir un lien web");
        assert!(xml.contains("<w:tbl>") || xml.contains("<w:tbl "), "tableau perdu");
        assert!(xml.contains("<w:numPr>"), "listes perdues");
        assert!(xml.contains("Consolas"), "code Markdown sans police à chasse fixe");
        assert!(!xml.contains(">image<"), "contenu verrouillé recopié");
        // relu par Notes
        let back = office::read(Format::Docx, &bytes).unwrap();
        assert!(back.blocks.iter().any(|b| b.kind == Kind::Table));
        // note vide : document valide quand même
        assert!(office::read(Format::Docx, &office_bytes("docx", &[]).unwrap()).is_ok());
        // RTF
        let rtf = String::from_utf8(office_bytes("rtf", &blocks).unwrap()).unwrap();
        assert!(rtf.starts_with("{\\rtf1") && rtf.contains("gras"));
        assert!(office_bytes("odt", &blocks).is_err());
    }

    #[test]
    fn notes_du_projet_dans_l_ordre_de_l_arbre() {
        let root = tmp("projet");
        fs::create_dir_all(root.join("Cours/Chapitre 10")).unwrap();
        fs::create_dir_all(root.join("Cours/Chapitre 2")).unwrap();
        fs::create_dir_all(root.join(".notes")).unwrap();
        fs::create_dir_all(root.join("node_modules/x")).unwrap();
        fs::write(root.join("Accueil.md"), "# Accueil\r\n\r\nVoir [[Maths]].\r\n").unwrap();
        fs::write(root.join("Cours/Maths.md"), "**Maths**\r\n").unwrap();
        fs::write(root.join("Cours/Chapitre 10/b.txt"), "dix").unwrap();
        fs::write(root.join("Cours/Chapitre 2/a.txt"), "deux").unwrap();
        fs::write(root.join("Cours/photo.png"), [137, 80, 78, 71]).unwrap();
        fs::write(root.join(".notes/projet.json"), "{}").unwrap();
        fs::write(root.join("node_modules/x/lisez.md"), "non").unwrap();
        fs::write(root.join("code.py"), "print(1)").unwrap();
        let got = project_notes(&root).unwrap();
        let rels: Vec<&str> = got.notes.iter().map(|n| n.rel.as_str()).collect();
        assert_eq!(rels, ["Cours/Chapitre 2/a.txt", "Cours/Chapitre 10/b.txt", "Cours/Maths.md", "Accueil.md"]);
        assert_eq!(got.images, ["Cours/photo.png"]);
        assert!(got.notes[3].md && got.notes[3].title == "Accueil");
        assert!(!got.cut);
        assert!(project_notes(&root.join("absent")).is_err());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn site_ecrit_sans_sortir_du_dossier() {
        let root = tmp("site-src");
        fs::create_dir_all(root.join("img")).unwrap();
        fs::write(root.join("img/logo.png"), [1, 2, 3]).unwrap();
        fs::write(root.join("secret.txt"), "non").unwrap();
        let out = tmp("site-out");
        let page = |p: &str| SiteFile { path: p.into(), content: format!("<p>{p}</p>") };
        let files = vec![page("index.html"), page("style.css"), page("Cours/Maths.html")];
        let images = vec!["img/logo.png".to_string(), "../secret.txt".to_string(), "secret.txt".to_string()];
        let index = write_site(&out, "Démo (site)", &files, Some(&root), &images).unwrap();
        let dir = out.join("Démo (site)");
        assert_eq!(index, dir.join("index.html"));
        assert!(dir.join("Cours/Maths.html").is_file());
        assert_eq!(fs::read(dir.join("img/logo.png")).unwrap(), [1, 2, 3]);
        assert!(!dir.join("secret.txt").exists(), "seules les images sont copiées");
        // deuxième export : nouveau dossier, rien d'écrasé
        let again = write_site(&out, "Démo (site)", &files, Some(&root), &[]).unwrap();
        assert_eq!(again, out.join("Démo (site) 2").join("index.html"));
        // chemins dangereux refusés
        for bad in ["../x.html", "/etc/x.html", "C:/x.html", "a\\..\\x.html", ".cache/x.html", "a/page.exe"] {
            let files = vec![page("index.html"), page(bad)];
            assert!(write_site(&out, "Mauvais", &files, None, &[]).is_err(), "{bad} accepté");
        }
        assert!(!out.join("Mauvais").exists());
        assert!(write_site(&out, "Sans accueil", &[page("a.html")], None, &[]).is_err());
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&out);
    }

    #[test]
    fn markdown_d_une_note() {
        let blocks = vec![
            Block { runs: vec![Run { text: "Titre".into(), b: true, size: Some(32), ..Default::default() }], ..Default::default() },
            Block { kind: Kind::Ul, runs: vec![run("un"), Run { text: " gras".into(), b: true, ..Default::default() }], ..Default::default() },
        ];
        let md = blocks_md(blocks);
        assert!(md.starts_with("# Titre"), "{md}");
        assert!(md.contains("- un **gras**") || md.contains("- un **gras**"), "{md}");
    }

    /// Blocs <-> texte pour les extensions (`notes.notes.parse` / `format`), en Markdown et en `.txt`.
    #[test]
    fn texte_et_blocs_des_extensions() {
        let md = "# {{titre}}\n\n**Sujet :** {{question:Sujet}}\n\n- [ ] {{curseur}}\n- [ ]\n\n| a | b |\n| --- | --- |\n|  |  |\n\n[[{{hier}}]]";
        let blocks = text_blocks(md, true);
        assert_eq!(blocks_text(blocks.clone(), true).replace("\r\n", "\n").trim_end(), md.trim_end());
        assert!(blocks.iter().any(|b| b.runs.iter().any(|r| r.link.as_deref() == Some("wiki:{{hier}}"))));
        let color = vec![Block { runs: vec![Run { text: "Rouge {{date}}".into(), color: Some("#ff0000".into()), ..Default::default() }], ..Default::default() }];
        let txt = blocks_text(color.clone(), false);
        assert!(txt.contains("[COULEUR:#ff0000]Rouge {{date}}[/COULEUR]"), "{txt}");
        assert_eq!(text_blocks(&txt, false), color);
    }

    /// Essai de l'interface avec les vraies conversions : `NOTES_TEXTE_JSON=fichier` contient
    /// `{ "text", "md" }` ou `{ "blocks", "md" }` ; le résultat va dans `fichier.out`.
    #[test]
    #[ignore]
    fn essai_texte_blocs() {
        let Ok(path) = std::env::var("NOTES_TEXTE_JSON") else { return };
        let v: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        let md = v["md"].as_bool().unwrap();
        let out = match v["text"].as_str() {
            Some(t) => serde_json::to_string(&text_blocks(t, md)).unwrap(),
            None => serde_json::to_string(&blocks_text(serde_json::from_value(v["blocks"].clone()).unwrap(), md)).unwrap(),
        };
        fs::write(format!("{path}.out"), out).unwrap();
    }
}
