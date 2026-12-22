//! Imports complets d'échantillons fabriqués d'après le format réel de chaque application.

use std::io::Write;
use std::sync::{Mutex, MutexGuard};

use super::*;

static ONE: Mutex<()> = Mutex::new(());

/// Dossier d'essai ; un seul import à la fois (comme dans l'application).
struct Lab {
    dir: PathBuf,
    _one: MutexGuard<'static, ()>,
}
impl Lab {
    fn new(name: &str) -> Lab {
        let one = ONE.lock().unwrap_or_else(|e| e.into_inner());
        let dir = std::env::temp_dir().join(format!("notes-importer-{name}-{}-{}", std::process::id(), store::now_ms()));
        fs::create_dir_all(&dir).unwrap();
        Lab { dir, _one: one }
    }
    fn zip(&self, name: &str, files: &[(&str, &[u8])]) -> PathBuf {
        let p = self.dir.join(name);
        fs::write(&p, zip_of(files)).unwrap();
        p
    }
    fn file(&self, name: &str, bytes: &[u8]) -> PathBuf {
        let p = self.dir.join(name);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, bytes).unwrap();
        p
    }
    fn go(&self, app: App, paths: &[PathBuf], name: &str) -> Result<(Report, Proj), String> {
        let r = run(app, paths, name, Some(&self.dir.join("Projets")), &mut |_| {})?;
        let root = PathBuf::from(&r.path);
        Ok((r, Proj(root)))
    }
    fn look(&self, app: App, paths: &[PathBuf]) -> Preview {
        scan(app, paths, &mut |_| {}).unwrap()
    }
}
impl Drop for Lab {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

struct Proj(PathBuf);
impl Proj {
    fn read(&self, rel: &str) -> String {
        let t = fs::read_to_string(self.0.join(rel)).unwrap_or_else(|e| panic!("{rel} : {e}\n{:#?}", self.files()));
        // écrit exactement comme Notes l'enregistre
        assert_eq!(md::to_md(&md::from_md(&t)), t, "{rel}");
        assert!(t.is_empty() || t.ends_with("\r\n"));
        t.replace("\r\n", "\n")
    }
    fn files(&self) -> Vec<String> {
        let mut v = Vec::new();
        project::walk(&self.0, 0, &mut v);
        let mut v: Vec<String> = v.iter().map(|p| p.strip_prefix(&self.0).unwrap().to_string_lossy().replace('\\', "/")).collect();
        v.sort();
        v
    }
}

fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let t = zip::DateTime::from_date_and_time(2024, 3, 5, 14, 30, 0).unwrap();
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated).last_modified_time(t);
    for (n, b) in files {
        z.start_file(n.to_string(), opts).unwrap();
        z.write_all(b).unwrap();
    }
    z.finish().unwrap().into_inner()
}

fn png(n: u8) -> Vec<u8> {
    let mut b = b"\x89PNG\r\n\x1a\n".to_vec();
    b.extend([0, 0, 0, 13, b'I', b'H', b'D', b'R', n, n, n]);
    b
}

fn b64(b: &[u8]) -> String {
    use base64::Engine;
    // Evernote coupe les lignes
    let s = base64::engine::general_purpose::STANDARD.encode(b);
    s.as_bytes().chunks(76).map(|c| std::str::from_utf8(c).unwrap()).collect::<Vec<_>>().join("\n")
}

fn hex(b: &[u8]) -> String {
    md5(b).iter().map(|x| format!("{x:02x}")).collect()
}

fn modified(p: &Path) -> i64 {
    fs::metadata(p).unwrap().modified().unwrap().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}

const A: &str = "0123456789abcdef0123456789abcdef";
const B: &str = "1123456789abcdef0123456789abcdef";
const C: &str = "2123456789abcdef0123456789abcdef";
const D: &str = "3123456789abcdef0123456789abcdef";
const E: &str = "4123456789abcdef0123456789abcdef";

#[test]
fn outils() {
    assert_eq!(hex(b""), "d41d8cd98f00b204e9800998ecf8427e");
    assert_eq!(hex(b"The quick brown fox jumps over the lazy dog"), "9e107d9d372bb6826bd81d3542a419d6");
    assert_eq!(hex(&[b'a'; 119]), "8a7bd0732ed6a28ce75f6dabc90e1613");
    assert_eq!(days_from_civil(2000, 3, 1), 11017);
    assert_eq!(safe_stem("C# : a/b [x] | ^"), "C a b x");
    assert_eq!(safe_stem("..caché"), "caché");
    assert_eq!(safe_stem("CON"), "CON_");
    assert_eq!(safe_stem("node_modules"), "node_modules_");
    assert_eq!(safe_stem("liste.md"), "liste.md_");
    assert_eq!(safe_stem("  "), "Sans titre");
    assert_eq!(tag("à faire !").as_deref(), Some("#à-faire"));
    assert_eq!(tag("2024").as_deref(), Some("#_2024"));
    assert_eq!(tag("!!"), None);
}

/* ------------------------------ Notion ------------------------------ */

#[test]
fn notion_markdown() {
    let lab = Lab::new("notion");
    let accueil = format!(
        "# Accueil 🏠\n\nBienvenue dans **mon espace**.\n\n<aside>\n💡 Une astuce avec `code`\n\nDeuxième ligne\n\n</aside>\n\n- [ ]  À faire\n- [x]  Fait\n- Liste\n    - Sous-liste\n\n[Projet (v2) : été](Accueil%20{A}/Projet%20(v2)%20e%CC%81te%CC%81%20{B}.md)\n\n[Tâches](Accueil%20{A}/Ta%CC%82ches%20{C}.csv)\n\n![Untitled](Accueil%20{A}/Untitled.png)\n\n[cahier des charges.pdf](Accueil%20{A}/cahier_des_charges.pdf)\n\nVoir aussi [Projet](https://www.notion.so/Projet-v2-{B}?pvs=21) et [le site](https://exemple.fr/a_b_c).\n\n```python\nprint(\"[x](y.md)\")\n```\n\n| Nom | Lien |\n| --- | --- |\n| a | [Projet](Accueil%20{A}/Projet%20(v2)%20e%CC%81te%CC%81%20{B}.md) |\n\n---\n\n[Page perdue](Rien%20{E}.md)\n"
    );
    let projet = format!("# Projet (v2) : été\n\nRetour : [Accueil 🏠](../Accueil%20{A}.md)\n\n![Schéma](Projet%20(v2)%20e%CC%81te%CC%81%20{B}/Untitled.png)\n");
    let ligne = format!("# Écrire le plan\n\nStatus: En cours\nProjet: Projet (v2) : été (../Projet%20(v2)%20e%CC%81te%CC%81%20{B}.md)\nTags: a, b\n\nContenu de la ligne.\n");
    let csv_all = format!("\u{feff}Name,Status,Projet,Files\r\nÉcrire le plan,En cours,Projet (v2) : été (https://www.notion.so/Projet-{B}?pvs=21),Ta%CC%82ches%20{C}/plan.pdf\r\n\"Relire, corriger\",\"Fini \"\"oui\"\"\",,\r\n");
    let base = format!("Accueil {A}");
    let inner = zip_of(&[
        (&format!("Accueil {A}.md"), accueil.as_bytes()),
        (&format!("{base}/Projet (v2) e\u{301}te\u{301} {B}.md"), projet.as_bytes()),
        (&format!("{base}/Projet (v2) e\u{301}te\u{301} {B}/Untitled.png"), &png(2)),
        (&format!("{base}/Untitled.png"), &png(1)),
        (&format!("{base}/cahier_des_charges.pdf"), b"%PDF-1.4"),
        (&format!("{base}/Ta\u{302}ches {C}.csv"), b"Name,Status\nEcrire le plan,En cours\n"),
        (&format!("{base}/Ta\u{302}ches {C}_all.csv"), csv_all.as_bytes()),
        (&format!("{base}/Ta\u{302}ches {C}/E\u{301}crire le plan {D}.md"), ligne.as_bytes()),
        (&format!("{base}/Ta\u{302}ches {C}/plan.pdf"), b"%PDF-1.5"),
    ]);
    // gros export : une archive dans l'archive
    let z = lab.zip("Export-1234.zip", &[(&format!("Export-{A}-Part-1.zip"), &inner)]);
    let p = lab.look(App::Evernote, &[z.clone()]); // mauvaise carte : reconnu quand même
    assert_eq!((p.kind, p.notes, p.images, p.files), (App::Notion, 4, 2, 2));
    let (r, proj) = lab.go(App::Notion, &[z.clone()], "Notion").unwrap();
    assert_eq!((r.notes, r.images, r.files), (4, 2, 2), "{:?}", r.warnings);
    assert_eq!(r.warning_count, 1, "{:?}", r.warnings);
    assert!(r.warnings[0].contains("Rien"), "{:?}", r.warnings);
    assert_eq!(
        proj.files(),
        [
            "Accueil 🏠.md",
            "Accueil 🏠/Projet (v2) été.md",
            "Accueil 🏠/Ta\u{302}ches.md",
            "Accueil 🏠/Ta\u{302}ches/Écrire le plan.md",
            "fichiers/cahier_des_charges.pdf",
            "fichiers/plan.pdf",
            "images/Untitled-2.png",
            "images/Untitled.png"
        ]
    );
    assert_eq!(
        proj.read("Accueil 🏠.md"),
        format!(
            "Bienvenue dans **mon espace**.\n\n> [!note] 💡 Une astuce avec `code`\n>\n> Deuxième ligne\n\n- [ ]  À faire\n- [x]  Fait\n- Liste\n    - Sous-liste\n\n[[Projet (v2) été|Projet (v2) : été]]\n\n[[Ta\u{302}ches|Tâches]]\n\n![](images/Untitled.png)\n\n[[cahier_des_charges.pdf]]\n\nVoir aussi [[Projet (v2) été|Projet]] et [le site](https://exemple.fr/a_b_c).\n\n```python\nprint(\"[x](y.md)\")\n```\n\n| Nom | Lien |\n| --- | --- |\n| a | [[Projet (v2) été\\|Projet]] |\n\n---\n\n[Page perdue](Rien%20{E}.md)\n"
        )
    );
    assert_eq!(proj.read("Accueil 🏠/Projet (v2) été.md"), "# Projet (v2) : été\n\nRetour : [[Accueil 🏠]]\n\n![Schéma](../images/Untitled-2.png)\n");
    assert_eq!(proj.read("Accueil 🏠/Ta\u{302}ches/Écrire le plan.md"), "Status: En cours\nProjet: [[Projet (v2) été|Projet (v2) : été]]\nTags: a, b\n\nContenu de la ligne.\n");
    assert_eq!(
        proj.read("Accueil 🏠/Ta\u{302}ches.md"),
        "| Name | Status | Projet | Files |\n| --- | --- | --- | --- |\n| [[Écrire le plan]] | En cours | [[Projet (v2) été\\|Projet (v2) : été]] | [[plan.pdf]] |\n| Relire, corriger | Fini \"oui\" |  |  |\n"
    );
    // chaque lien interne vise une vraie note
    for f in proj.files().iter().filter(|f| f.ends_with(".md")) {
        for l in project::wiki_links(&proj.read(f)) {
            assert!(project::find_note(&proj.0, &l).is_some(), "{f} : [[{l}]]");
        }
    }
    assert_eq!(modified(&proj.0.join("Accueil 🏠.md")), (days_from_civil(2024, 3, 5) * 86_400 + 14 * 3600 + 30 * 60) * 1000);
    // jamais d'écrasement : nouveau dossier
    let (r2, _) = lab.go(App::Notion, &[z], "Notion").unwrap();
    assert_eq!(r2.name, "Notion (2)");
}

#[test]
fn notion_html_et_dossiers_sans_identifiant() {
    let lab = Lab::new("notion-html");
    let html = format!(
        r#"<html><head><meta http-equiv="Content-Type" content="text/html; charset=utf-8"/><title>Page &amp; co</title><style>body{{}}</style></head><body><article id="x" class="page sans"><header><div class="page-header-icon"><span class="icon">📄</span></div><h1 class="page-title">Page &amp; co</h1><p class="page-description"></p><table class="properties"><tbody><tr class="property-row property-row-status"><th><span class="icon property-icon"></span>Status</th><td><span class="status-value">Fini</span></td></tr><tr><th>Lien</th><td><a href="Page%20co%20{A}/Enfant%20{B}.html">Enfant</a></td></tr></tbody></table></header><div class="page-body"><p>Du <strong>gras</strong> et <a href="https://exemple.fr">un lien</a>.</p><ul class="to-do-list"><li><div class="checkbox checkbox-on"></div><span class="to-do-children-checked">Fait<div class="indented"></div></span></li></ul><ul class="to-do-list"><li><div class="checkbox checkbox-off"></div><span class="to-do-children-unchecked">À faire</span></li></ul><figure class="block-color-gray_background callout" style="white-space:pre-wrap;display:flex"><div style="font-size:1.5em"><span class="icon">💡</span></div><div style="width:100%">Encadré</div></figure><figure id="i" class="image"><a href="Page%20co%20{A}/photo.png"><img style="width:528px" src="Page%20co%20{A}/photo.png"/></a></figure><figure class="link-to-page"><a href="Page%20co%20{A}/Enfant%20{B}.html"><span class="icon">📄</span>Enfant</a></figure><pre class="code"><code class="language-JavaScript">let a = 1;
// fin</code></pre><script>alert(1)</script></div></article></body></html>"#
    );
    let enfant = "<html><head><title>Enfant</title></head><body><article><header><h1 class=\"page-title\">Enfant</h1></header><div class=\"page-body\"><p>Texte</p></div></article></body></html>";
    let z = lab.zip(
        "export.zip",
        &[
            ("index.html", b"<html><body>sommaire</body></html>"),
            (&format!("Page co {A}.html"), html.as_bytes()),
            (&format!("Page co {A}/Enfant {B}.html"), enfant.as_bytes()),
            (&format!("Page co {A}/photo.png"), &png(3)),
        ],
    );
    let (r, proj) = lab.go(App::Notion, &[z], "").unwrap();
    assert_eq!((r.name.as_str(), r.notes, r.images, r.warning_count), ("Import", 2, 1, 0), "{:?}", r.warnings);
    assert_eq!(
        proj.read("Page & co.md"),
        "Status : Fini\nLien : [[Enfant]]\n\nDu **gras** et [un lien](https://exemple.fr).\n\n- [x] Fait\n\n- [ ] À faire\n\n> [!note] 💡\n> Encadré\n\n![|528](images/photo.png)\n[[Enfant|📄Enfant]]\n\n```javascript\nlet a = 1;\n// fin\n```\n"
    );
    assert_eq!(proj.read("Page & co/Enfant.md"), "Texte\n");
    // exports récents : le dossier des sous-pages n'a plus d'identifiant
    let z = lab.zip(
        "recent.zip",
        &[
            (&format!("Private & Shared/Journal {A}.md"), format!("# Journal\n\n[Lundi](Journal/Lundi%20{B}.md)\n").as_bytes()),
            (&format!("Private & Shared/Journal/Lundi {B}.md"), b"# Lundi\n\nrien\n"),
        ],
    );
    let (_, proj) = lab.go(App::Notion, &[z], "Récent").unwrap();
    assert_eq!(proj.files(), ["Private & Shared/Journal.md", "Private & Shared/Journal/Lundi.md"]);
    assert_eq!(proj.read("Private & Shared/Journal.md"), "[[Lundi]]\n");
}

/* ------------------------------ sécurité ------------------------------ */

#[test]
fn archives_piegees_et_annulation() {
    let lab = Lab::new("pieges");
    let z = lab.zip("mal.zip", &[("../../evasion.md", b"x"), ("/abs.md", b"x"), ("C:\\Windows\\x.md", b"x"), ("ok.md", b"[a](../../../etc/passwd) ![](/etc/passwd)")]);
    let (r, proj) = lab.go(App::Fichiers, &[z], "Mal").unwrap();
    assert_eq!((r.notes, proj.files().len()), (1, 1));
    assert_eq!(r.warnings.iter().filter(|w| w.contains("chemin refusé")).count(), 3, "{:?}", r.warnings);
    assert!(!lab.dir.join("evasion.md").exists());
    // bombe : 600 Mo de zéros
    let p = lab.dir.join("bombe.zip");
    {
        let mut w = zip::ZipWriter::new(std::io::BufWriter::new(fs::File::create(&p).unwrap()));
        w.start_file("a.md", zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated)).unwrap();
        let zeros = vec![b' '; 8 * 1024 * 1024];
        for _ in 0..75 {
            w.write_all(&zeros).unwrap();
        }
        w.finish().unwrap();
    }
    assert!(lab.go(App::Fichiers, &[p], "Bombe").err().unwrap().contains("bombe zip"));
    assert!(lab.go(App::Fichiers, &[lab.file("vide.zip", b"PK pas une archive")], "x").err().unwrap().contains("abîmée"));
    assert!(lab.go(App::Onenote, &[lab.file("Section.one", b"\xe4\x52\x5c\x7b")], "x").err().unwrap().contains(".docx"));
    // annulation : le dossier créé est retiré
    let many: Vec<(String, Vec<u8>)> = (0..50).map(|i| (format!("n{i}.md"), b"x".to_vec())).collect();
    let z = lab.zip("many.zip", &many.iter().map(|(n, b)| (n.as_str(), &b[..])).collect::<Vec<_>>());
    let r = run(App::Fichiers, &[z], "Annulé", Some(&lab.dir.join("Projets")), &mut |_| CANCEL.store(true, Ordering::SeqCst));
    assert_eq!(r.err().as_deref(), Some(CANCELLED));
    assert!(!lab.dir.join("Projets").join("Annulé").exists());
    assert!(!BUSY.load(Ordering::SeqCst));
}
