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
            "Bienvenue dans **mon espace**.\n\n> [!note] 💡 Une astuce avec `code`\n>\n> Deuxième ligne\n\n- [ ] À faire\n- [x] Fait\n- Liste\n    - Sous-liste\n\n[[Projet (v2) été|Projet (v2) : été]]\n\n[[Ta\u{302}ches|Tâches]]\n\n![](images/Untitled.png)\n\n[[cahier_des_charges.pdf]]\n\nVoir aussi [[Projet (v2) été|Projet]] et [le site](https://exemple.fr/a_b_c).\n\n```python\nprint(\"[x](y.md)\")\n```\n\n| Nom | Lien |\n| --- | --- |\n| a | [[Projet (v2) été\\|Projet]] |\n\n---\n\n[Page perdue](Rien%20{E}.md)\n"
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
        "Status : Fini\nLien : [[Enfant]]\n\nDu **gras** et [un lien](https://exemple.fr).\n\n- [x] Fait\n\n- [ ] À faire\n\n> [!note] 💡 Encadré\n\n![|528](images/photo.png)\n[[Enfant]]\n\n```javascript\nlet a = 1;\n// fin\n```\n"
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
    // bombe : 40 Mo de vide dans quelques Ko
    let p = lab.dir.join("bombe.zip");
    {
        let mut w = zip::ZipWriter::new(std::io::BufWriter::new(fs::File::create(&p).unwrap()));
        w.start_file("a.md", zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated)).unwrap();
        let zeros = vec![b' '; 8 * 1024 * 1024];
        for _ in 0..5 {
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

/* ----------------------------- Evernote ----------------------------- */

#[test]
fn evernote() {
    let lab = Lab::new("evernote");
    let (img, pdf) = (png(7), b"%PDF-1.7 facture".to_vec());
    let note = |title: &str, content: &str, extra: &str| {
        format!("<note><title>{title}</title><created>20210304T101500Z</created><updated>20220506T070809Z</updated>{extra}<content><![CDATA[<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"no\"?>\n<!DOCTYPE en-note SYSTEM \"http://xml.evernote.com/pub/enml2.dtd\"><en-note style=\"--en-richtext:true;\">{content}</en-note>]]></content>")
    };
    let head = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE en-export SYSTEM \"http://xml.evernote.com/pub/evernote-export4.dtd\" [<!ENTITY x SYSTEM \"file:///etc/passwd\">]>\n<en-export export-date=\"20240101T000000Z\" application=\"Evernote\" version=\"10.70.2\">\n";
    let a = note(
        "Réunion &amp; budget : &#233;t&#xE9;",
        &format!(
            "<div>Ligne&nbsp;1 avec <b>gras</b>, <i>italique</i>, <span style=\"color:rgb(255,0,0);\"><b>rouge</b></span> et <a href=\"https://exemple.fr/x\" rev=\"en_rl_none\">lien</a></div><div><br/></div><div><en-todo checked=\"true\"/>Fait</div><div><en-todo/>À faire</div><ul><li><div>Un</div></li><li><div>Deux</div><ul><li><div>Sous</div></li></ul></li></ul><ol><li><div>Premier</div></li><li><div>Second</div></li></ol><ul style=\"--en-todo:true;\"><li style=\"--en-checked:true;\"><div>Coché</div></li><li style=\"--en-checked:false;\"><div>Pas coché</div></li></ul><table style=\"border-collapse:collapse;\"><colgroup><col style=\"width:130px;\"/><col/></colgroup><tbody><tr><td><div>Poste</div></td><td><div>Montant</div></td></tr><tr><td><div>Loyer | eau</div></td><td><div>700&nbsp;€</div></td></tr></tbody></table><div><en-media type=\"image/png\" hash=\"{}\" width=\"320\"/></div><div>Facture : <en-media type=\"application/pdf\" hash=\"{}\"/></div><div style=\"box-sizing:border-box;-en-codeblock:true;\"><div>let x = 1;</div><div>  y()</div></div><h2>Titre 2</h2><hr/><div><en-crypt hint=\"x\" cipher=\"AES\" length=\"128\">RU5D</en-crypt></div><div><a href=\"evernote:///view/123/s1/abc/abc/\">Recette de crêpes</a></div><div style=\"--en-task-group:true; --en-id:g1;\"/><div>&x;fin</div>",
            hex(&img),
            hex(&pdf)
        ),
        "<tag>travail</tag><tag>à classer</tag><tag>2021</tag><note-attributes><author>Moi</author><source-url>https://exemple.fr/article</source-url><reminder-time>20250101T090000Z</reminder-time></note-attributes>",
    ) + &format!(
        "<task><title>Appeler &amp; payer</title><created>20210304T101500Z</created><taskStatus>open</taskStatus><taskGroupNoteLevelID>g1</taskGroupNoteLevelID><sortWeight>B</sortWeight><dueDate>20220601T120000Z</dueDate></task><task><title>Déjà fait</title><taskStatus>completed</taskStatus><taskGroupNoteLevelID>g1</taskGroupNoteLevelID><sortWeight>A</sortWeight></task>\
         <resource><data encoding=\"base64\">\n{}\n</data><mime>image/png</mime><width>640</width><height>480</height><resource-attributes><file-name>photo d'été.png</file-name></resource-attributes></resource>\
         <resource><data encoding=\"base64\">{}</data><mime>application/pdf</mime><resource-attributes><file-name>facture #3.pdf</file-name></resource-attributes></resource></note>",
        b64(&img),
        b64(&pdf)
    );
    let b = note("Recette de crêpes", "<div>4 œufs &lt;b&gt;</div>", "") + &format!("<resource><data encoding=\"base64\">{}</data><mime>image/png</mime></resource></note>", b64(&png(9)));
    let c = note("Recette de crêpes", "", "") + "</note>";
    let perso = lab.file("Perso.enex", format!("{head}{a}\n{b}</en-export>").as_bytes());
    let travail = lab.file("Travail.enex", format!("{head}{c}{}", note("Coupée", "<div>x</div>", "")).as_bytes());

    let p = lab.look(App::Evernote, &[perso.clone()]);
    assert_eq!((p.kind, p.name.as_str(), p.notes, p.images, p.files), (App::Evernote, "Perso", 2, 2, 1));
    assert!(p.lost.iter().any(|l| l.contains("chiffrés")) && p.lost.iter().any(|l| l.contains("rappels")), "{:?}", p.lost);

    let (r, proj) = lab.go(App::Evernote, &[perso, travail], "Evernote").unwrap();
    assert_eq!((r.notes, r.images, r.files), (3, 2, 1), "{:?}", r.warnings);
    // passage chiffré, carnet coupé
    assert_eq!(r.warning_count, 2, "{:?}", r.warnings);
    assert!(r.warnings[1].contains("Travail") && r.warnings[1].contains("incomplet"), "{:?}", r.warnings);
    assert_eq!(
        proj.files(),
        ["Perso/Recette de crêpes.md", "Perso/Réunion & budget été.md", "Travail/Recette de crêpes (2).md", "fichiers/facture 3.pdf", "images/Recette-de-crêpes.png", "images/photo-dété.png"]
    );
    assert_eq!(
        proj.read("Perso/Réunion & budget été.md"),
        "# Réunion & budget : été\n\n#travail #à-classer #_2021\n\nLigne 1 avec **gras**, *italique*, **rouge** et [lien](https://exemple.fr/x)\n\n- [x] Fait\n- [ ] À faire\n- Un\n- Deux\n\t- Sous\n1. Premier\n2. Second\n- [x] Coché\n- [ ] Pas coché\n\n| Poste | Montant |\n| --- | --- |\n| Loyer \\| eau | 700 € |\n\n![|320](../images/photo-dété.png)\nFacture : [[facture 3.pdf]]\n\n```\nlet x = 1;\n  y()\n```\n\n## Titre 2\n---\n[Passage chiffré par Evernote, non repris]\nRecette de crêpes\n- [x] Déjà fait\n- [ ] Appeler & payer 📅 2022-06-01\n&x;fin\n\nSource : <https://exemple.fr/article>\n"
    );
    assert_eq!(proj.read("Perso/Recette de crêpes.md"), "4 œufs <b>\n![](../images/Recette-de-crêpes.png)\n");
    assert_eq!(proj.read("Travail/Recette de crêpes (2).md"), "");
    assert_eq!(fs::read(proj.0.join("fichiers/facture 3.pdf")).unwrap(), pdf);
    assert_eq!(modified(&proj.0.join("Perso/Recette de crêpes.md")), (days_from_civil(2022, 5, 6) * 86_400 + 7 * 3600 + 8 * 60 + 9) * 1000);
}

/* ---------------------------- Google Keep ---------------------------- */

#[test]
fn google_keep() {
    let lab = Lab::new("keep");
    let j = |s: &str| s.as_bytes().to_vec();
    let z = lab.zip(
        "takeout-20240305T143000Z-001.zip",
        &[
            ("Takeout/archive_browser.html", b"<html></html>"),
            ("Takeout/Keep/Labels.txt", b"maison\n"),
            ("Takeout/Keep/Courses.json", &j(r#"{"color":"DEFAULT","isTrashed":false,"isPinned":true,"isArchived":false,"listContent":[{"textHtml":"<p>Lait</p>","text":"Lait","isChecked":true},{"text":"Pain *complet*","isChecked":false}],"title":"Courses","userEditedTimestampUsec":1650000000123000,"createdTimestampUsec":1600000000000000,"labels":[{"name":"maison"},{"name":"À acheter"}]}"#)),
            ("Takeout/Keep/Courses.html", b"<html></html>"),
            ("Takeout/Keep/2021-03-04T10_15_00.000+01_00.json", &j(r#"{"attachments":[{"filePath":"abc123.jpeg","mimetype":"image/jpeg"},{"filePath":"perdue.png","mimetype":"image/png"}],"color":"RED","isTrashed":false,"isPinned":false,"isArchived":true,"textContent":"Première ligne assez longue pour servir de titre à cette note\n#pas un titre\n\n1. liste https://exemple.fr/a_b","title":"","userEditedTimestampUsec":1614849300000000,"annotations":[{"description":"d","source":"WEBLINK","title":"Exemple","url":"https://exemple.fr/a_b"},{"source":"WEBLINK","title":"Autre","url":"https://autre.fr/"}]}"#)),
            ("Takeout/Keep/abc123.jpg", &[&[0xFF, 0xD8, 0xFF, 0xE0][..], b"jpeg"].concat()),
            ("Takeout/Keep/Jetée.json", &j(r#"{"isTrashed":true,"isPinned":false,"isArchived":false,"textContent":"x","title":"Jetée","userEditedTimestampUsec":1}"#)),
            ("Takeout/Keep/Riche.json", &j(r#"{"isTrashed":false,"isPinned":false,"isArchived":false,"textContent":"gras normal","textContentHtml":"<p dir=\"ltr\" style=\"line-height:1.38;\"><span style=\"font-size:7.2pt;font-weight:700;font-style:normal;\">gras</span><span style=\"font-weight:400;\"> normal</span></p>","title":"Riche","userEditedTimestampUsec":1650000000000000}"#)),
            ("Takeout/Keep/Vide.json", &j(r#"{"isTrashed":false,"isPinned":false,"isArchived":false,"textContent":"","title":"","userEditedTimestampUsec":1650000000000000}"#)),
        ],
    );
    let p = lab.look(App::Keep, &[z.clone()]);
    assert_eq!((p.kind, p.notes, p.images, p.files), (App::Keep, 4, 2, 0));
    assert_eq!(p.groups, [Group { name: "Archives".into(), notes: 1 }, Group { name: "Notes".into(), notes: 3 }]);
    let (r, proj) = lab.go(App::Fichiers, &[z], "Google Keep").unwrap();
    assert_eq!((r.kind, r.notes, r.images, r.warning_count), (App::Keep, 4, 1, 1), "{:?}", r.warnings);
    assert_eq!(proj.files(), ["Archives/Première ligne assez longue pour servir de titre à….md", "Courses.md", "Note du 2022-04-15.md", "Riche.md", "images/abc123.jpg"]);
    assert_eq!(proj.read("Courses.md"), "#maison #À-acheter #épinglée\n\n- [x] Lait\n- [ ] Pain \\*complet\\*\n");
    assert_eq!(
        proj.read("Archives/Première ligne assez longue pour servir de titre à….md"),
        "Première ligne assez longue pour servir de titre à cette note\n#pas un titre\n\n1\\. liste https://exemple.fr/a_b\n![](../images/abc123.jpg)\n[Autre](https://autre.fr/)\n"
    );
    assert_eq!(proj.read("Riche.md"), "**gras** normal\n");
    assert_eq!(proj.read("Note du 2022-04-15.md"), "");
    assert_eq!(modified(&proj.0.join("Courses.md")), 1_650_000_000_123);
}

/* ------------------------- OneNote et fichiers ------------------------- */

const W: &str = "xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\" xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"";

fn docx(body: &str, image: &[u8]) -> Vec<u8> {
    zip_of(&[
        ("[Content_Types].xml", b"<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"/>"),
        ("_rels/.rels", br#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#),
        ("word/_rels/document.xml.rels", br#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://exemple.fr/" TargetMode="External"/></Relationships>"#),
        ("word/styles.xml", format!("<w:styles {W}><w:style w:type=\"paragraph\" w:styleId=\"Titre1\"><w:name w:val=\"heading 1\"/></w:style></w:styles>").as_bytes()),
        ("word/numbering.xml", format!("<w:numbering {W}><w:abstractNum w:abstractNumId=\"0\"><w:lvl w:ilvl=\"0\"><w:numFmt w:val=\"bullet\"/></w:lvl><w:lvl w:ilvl=\"1\"><w:numFmt w:val=\"decimal\"/></w:lvl></w:abstractNum><w:num w:numId=\"1\"><w:abstractNumId w:val=\"0\"/></w:num></w:numbering>").as_bytes()),
        ("word/document.xml", format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?><w:document {W}><w:body>{body}<w:sectPr/></w:body></w:document>").as_bytes()),
        ("word/media/image1.png", image),
    ])
}

#[test]
fn onenote_en_word() {
    let lab = Lab::new("onenote");
    let t = |s: &str| format!("<w:r><w:t xml:space=\"preserve\">{s}</w:t></w:r>");
    let li = |l: u8, s: &str| format!("<w:p><w:pPr><w:numPr><w:ilvl w:val=\"{l}\"/><w:numId w:val=\"1\"/></w:numPr></w:pPr>{}</w:p>", t(s));
    let img = "<w:r><w:drawing><wp:inline><wp:docPr id=\"1\" name=\"Image 1\" descr=\"Un schéma\"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed=\"rId3\"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>";
    let body = format!(
        "<w:p>{}</w:p><w:p><w:pPr><w:pStyle w:val=\"Titre1\"/></w:pPr>{}</w:p><w:p>{}<w:r><w:rPr><w:b/><w:i w:val=\"0\"/></w:rPr><w:t>gras</w:t></w:r>{}<w:hyperlink r:id=\"rId4\">{}</w:hyperlink></w:p><w:p/>{}{}<w:p>{}{img}{}</w:p><w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val=\"2\"/></w:tcPr><w:p>{}</w:p></w:tc></w:tr><w:tr><w:tc><w:p>{}</w:p></w:tc><w:tc><w:p>{img}</w:p></w:tc></w:tr></w:tbl>",
        t("Cours du lundi"), t("Chapitre 1"), t("Du "), t(" et "), t("un lien"), li(0, "Puce"), li(1, "Numéro"), t("Avant"), t("après"), t("Fusion"), t("a")
    );
    let one = lab.file("sec/Cours du lundi.docx", &docx(&body, &png(5)));
    lab.file("sec/page web.html", b"<html><body><p>Bonjour</p><img src=\"data:image/png;base64,iVBORw0KGgo=\"></body></html>");
    lab.file("sec/abime.docx", b"PK\x03\x04 rien");
    let (r, proj) = lab.go(App::Onenote, &[one.parent().unwrap().to_path_buf()], "OneNote").unwrap();
    assert_eq!((r.kind, r.notes, r.images, r.warning_count), (App::Onenote, 2, 2, 1), "{:?}", r.warnings);
    assert_eq!(
        proj.read("Cours du lundi.md"),
        "Cours du lundi\n# Chapitre 1\nDu **gras** et [un lien](https://exemple.fr/)\n\n- Puce\n\t1. Numéro\nAvant\n![Un schéma](images/image1.png)\naprès\n\n| Fusion |  |\n| --- | --- |\n| a | ![](images/image1.png) |\n"
    );
    assert!(proj.read("page web.md").starts_with("Bonjour\n\n![](images/"));
}

#[test]
fn fichiers_et_dossiers() {
    let lab = Lab::new("fichiers");
    lab.file("Mes notes/Accueil.md", "---\r\ntags: [a]\r\n---\r\n# Bienvenue\r\nVoir [la suite](sous%20dossier/Suite.md#partie-2), [[Suite]] et [doc](doc%20#1.pdf).\r\n![Logo|120](img/logo.png)\r\n![web](https://exemple.fr/x.png)\r\n".as_bytes());
    lab.file("Mes notes/sous dossier/Suite.md", b"# Suite\n![[logo.png]]\n![](absente.png)\n");
    lab.file("Mes notes/sous dossier/Accueil.txt", "• Puce\r\n[CENTRE] **centré** [COULEUR:#ff0000]rouge[/COULEUR]\r\n".as_bytes());
    lab.file("Mes notes/latin.txt", b"D\xe9j\xe0 *vu*\r\n# pas un titre ?");
    lab.file("Mes notes/img/logo.png", &png(1));
    lab.file("Mes notes/doc #1.pdf", b"%PDF");
    lab.file("Mes notes/.git/config", b"x");
    let root = lab.dir.join("Mes notes");
    let p = lab.look(App::Fichiers, &[root.clone()]);
    assert_eq!((p.kind, p.name.as_str(), p.notes, p.images, p.files), (App::Fichiers, "Mes notes", 4, 1, 1));
    let (r, proj) = lab.go(App::Fichiers, &[root.clone()], "Mes notes").unwrap();
    assert_eq!((r.notes, r.images, r.files), (4, 1, 0), "{:?}", r.warnings);
    assert_eq!(
        proj.read("Accueil.md"),
        "---\ntags: [a]\n---\n# Bienvenue\nVoir [[Suite#partie 2|la suite]], [[Suite]] et [doc](doc%20#1.pdf).\n![Logo|120](images/logo.png)\n![web](https://exemple.fr/x.png)\n"
    );
    assert_eq!(proj.read("sous dossier/Suite.md"), "# Suite\n![](../images/logo.png)\n![](absente.png)\n");
    assert_eq!(proj.read("sous dossier/Accueil (2).md"), "- Puce\n**centré** rouge\n");
    assert_eq!(proj.read("latin.md"), "Déjà *vu*\n# pas un titre ?\n");
    // un coffre Obsidian a sa propre importation
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    assert!(lab.go(App::Fichiers, &[root], "x").err().unwrap().contains("Obsidian"));
    // l'original n'a pas bougé
    assert!(lab.dir.join("Mes notes/latin.txt").exists());
}

/// Gros volumes : `NOTES_IMPORT_MO=500 cargo test --release gros_volumes -- --ignored --nocapture`
#[test]
#[ignore]
fn gros_volumes() {
    let lab = Lab::new("gros");
    let mo: usize = std::env::var("NOTES_IMPORT_MO").ok().and_then(|v| v.parse().ok()).unwrap_or(100);
    let mem = || fs::read_to_string("/proc/self/status").unwrap_or_default().lines().find(|l| l.starts_with("VmHWM")).unwrap_or("").to_string();
    let p = lab.dir.join("Gros.enex");
    {
        let mut w = std::io::BufWriter::new(fs::File::create(&p).unwrap());
        w.write_all(b"<?xml version=\"1.0\"?><en-export>").unwrap();
        for i in 0..mo {
            let mut img = png((i % 251) as u8);
            img.extend((0..740_000u32).map(|k| (k.wrapping_mul(2_654_435_761).wrapping_add(i as u32) >> 24) as u8));
            write!(w, "<note><title>Note {i}</title><content><![CDATA[<en-note><div>Texte {i}</div><en-media type=\"image/png\" hash=\"{}\"/></en-note>]]></content><resource><data encoding=\"base64\">{}</data><mime>image/png</mime></resource></note>", hex(&img), b64(&img)).unwrap();
        }
        w.write_all(b"</en-export>").unwrap();
    }
    let t = Instant::now();
    lab.look(App::Evernote, &[p.clone()]);
    println!("enex {} Mo : aperçu {:?}, {}", fs::metadata(&p).unwrap().len() >> 20, t.elapsed(), mem());
    let t = Instant::now();
    let (r, _) = lab.go(App::Evernote, &[p], "Gros").unwrap();
    println!("import {:?}, {} notes, {} images, {}", t.elapsed(), r.notes, r.images, mem());
    let files: Vec<(String, Vec<u8>)> = (0..10_000)
        .map(|i| {
            let id = format!("{:032x}", 0x1234_5678_9abc_def0_0000u128 + i);
            let next = format!("{:032x}", 0x1234_5678_9abc_def0_0000u128 + (i + 1) % 10_000);
            (format!("Espace/Page {i}/Page {i} {id}.md"), format!("# Page {i}\n\n[suivante](../Page%20{}/Page%20{}%20{next}.md)\n\n{}", (i + 1) % 10_000, (i + 1) % 10_000, "Du texte *en italique* et **gras**.\n".repeat(40)).into_bytes())
        })
        .collect();
    let z = lab.zip("n.zip", &files.iter().map(|(n, b)| (n.as_str(), &b[..])).collect::<Vec<_>>());
    let t = Instant::now();
    let (r, proj) = lab.go(App::Notion, &[z], "Notion").unwrap();
    println!("notion 10 000 pages : {:?}, {} avertissements, {}", t.elapsed(), r.warning_count, mem());
    assert!(proj.read("Espace/Page 5/Page 5.md").starts_with("[[Page 6|suivante]]"));
}

/// Contenus tirés au hasard : jamais de plantage, et chaque note écrite est stable
/// (l'ouvrir puis l'enregistrer dans Notes ne la change pas).
#[test]
fn contenus_au_hasard() {
    const HTML: &[&str] = &[
        "<p>", "</p>", "<div>", "</div>", "<ul>", "<ol start=\"3\">", "<li>", "</li>", "</ul>", "</ol>", "<table>", "<tr>", "<td colspan=\"2\">", "<th>", "</td>", "</tr>", "</table>", "<b>", "</b>", "<i>", "</i>", "<a href=\"Page%20B.html\">", "<a href=\"https://a.fr/x_y\">", "</a>",
        "<img src=\"img.png\">", "<img src=\"data:image/png;base64,iVBORw0KGgo=\">", "<input type=\"checkbox\" checked>", "<en-todo checked=\"true\"/>", "<en-media hash=\"00\" type=\"x\"/>", "<pre><code>", "</code></pre>", "<blockquote>", "</blockquote>", "<h1>", "</h1>", "<hr>", "<br>", "<script>", "</script>", "<!--", "-->", "<details><summary>", "</summary>", "</details>",
        "é", "mot", " ", "\n", "*", "_", "|", "&amp;", "&#x41;", "&#0;", "&zz;", "<", ">", "\"", "[[", "]]", "1. ", "- ", "# ", "$", "%%", "`", "<div style=\"-en-codeblock:true\">", "<span style=\"font-weight:700", "\u{a0}", "🏠",
    ];
    const MD: &[&str] = &[
        "# ", "## ", "- ", "- [ ] ", "- [x] ", "    ", "\t", "1. ", "3) ", "> ", "\n", "\n\n", "```", "```rs\n", "| a | b |\n| --- | --- |\n", "|", "[b](Page%20B.md)", "[x](Base.csv)", "![](img.png)", "![é](img.png)", "[", "](", ")", "!", "<aside>\n", "\n</aside>", "**", "*", "__", "`", "$$", "%%", "---\n", "é", "mot", " ", "\\", "[[Page B]]", "https://a.fr/x_y", "<b>", "🏠", "%C3", "#tag",
    ];
    let lab = Lab::new("hasard");
    let mut seed = 0x2545_F491_4F6C_DD1Du64;
    let mut next = move || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed
    };
    let img = png(3);
    for round in 0..150 {
        let mut mix = |v: &[&str]| -> String { (0..5 + next() % 60).map(|_| v[(next() % v.len() as u64) as usize]).collect() };
        let (html, md_text, csv, title) = (mix(HTML), mix(MD), mix(&["a", ",", "\"", "\n", "é", "|", "Page B (Page%20B.md)", "img.png", " "]), mix(HTML).chars().take(40).collect::<String>());
        let title = title.replace(['/', '\\', '\0'], "");
        let z = lab.zip("e.zip", &[(&format!("{title}.md"), md_text.as_bytes()), ("Page B.md", mix(MD).as_bytes()), ("Page C.html", html.as_bytes()), ("Base.csv", csv.as_bytes()), ("img.png", &img), ("a.é7", b"x")]);
        let safe = html.replace("]]>", "");
        let enex = lab.file("c.enex", format!("<en-export><note><title>{}</title><tag>{}</tag><content><![CDATA[<en-note>{safe}</en-note>]]></content></note><note><title>x</title><content><![CDATA[<en-note>ok</en-note>]]></content></note></en-export>", txt_xml(&title), txt_xml(&csv)).as_bytes());
        let keep = lab.file("k.json", serde_json::json!({ "title": title, "textContent": md_text, "textContentHtml": html, "isTrashed": false, "isPinned": round % 2 == 0, "isArchived": round % 3 == 0, "userEditedTimestampUsec": 1 }).to_string().as_bytes());
        for (app, p) in [(App::Notion, &z), (App::Fichiers, &z), (App::Evernote, &enex), (App::Keep, &keep)] {
            match lab.go(app, &[p.clone()], "Hasard") {
                Ok((_, proj)) => {
                    for f in proj.files().iter().filter(|f| f.ends_with(".md")) {
                        proj.read(f);
                    }
                    let _ = fs::remove_dir_all(&proj.0);
                }
                Err(e) => panic!("{app:?} : {e}\n{title:?}\n{html}"),
            }
        }
    }
}

fn txt_xml(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}
