//! Présentations PowerPoint (.pptx).
//!
//! Chaque diapositive devient un titre « Diapositive N » suivi des paragraphes de ses zones de
//! texte (`p:k:n`, et `p:k:n.m` pour les lignes après un retour à la ligne). Seul le texte est
//! modifiable : images, mise en page, animations et notes sont gardées telles quelles.

use std::collections::{HashMap, HashSet};
use std::ops::Range;

use roxmltree::Node;

use super::*;
use crate::txt::{Align, Block, Run};

const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";

struct Para {
    range: Range<usize>,
    /// numéro de la zone de texte (pour ne jamais la laisser sans paragraphe)
    body: usize,
    ppr: Option<String>,
    align: Align,
    /// modèle de mise en forme des morceaux (rPr d'origine)
    tpl: Option<String>,
    end: Option<String>,
    lines: Vec<Vec<Run>>,
    locked: bool,
}

struct Slide {
    part: String,
    xml: String,
    paras: Vec<Para>,
}

fn flag(v: Option<&str>) -> bool {
    matches!(v, Some("1" | "true"))
}

fn algn(v: Option<&str>) -> Align {
    match v {
        Some("ctr") => Align::Center,
        Some("r") => Align::Right,
        _ => Align::Left,
    }
}

fn parse_para(p: Node, src: &str, body: usize) -> Para {
    let ppr = p.child("pPr");
    let mut para = Para {
        range: p.range(),
        body,
        ppr: ppr.map(|x| x.raw(src).to_string()),
        align: algn(ppr.and_then(|x| x.attr("algn"))),
        tpl: None,
        end: p.child("endParaRPr").map(|x| x.raw(src).to_string()),
        lines: vec![Vec::new()],
        locked: false,
    };
    for c in p.elements() {
        match c.local() {
            "pPr" | "endParaRPr" => {}
            "br" => para.lines.push(Vec::new()),
            "r" => {
                let rpr = c.child("rPr");
                if para.tpl.is_none() {
                    para.tpl = rpr.map(|x| x.raw(src).to_string());
                }
                let run = Run {
                    text: c.child("t").and_then(|t| t.text()).unwrap_or("").to_string(),
                    b: flag(rpr.and_then(|r| r.attr("b"))),
                    i: flag(rpr.and_then(|r| r.attr("i"))),
                    u: rpr.and_then(|r| r.attr("u")).is_some_and(|u| u != "none"),
                    ..Default::default()
                };
                push_run(para.lines.last_mut().expect("ligne"), run);
            }
            "fld" => {
                // champ (numéro de diapositive, date…) : affiché, recopié tel quel
                para.locked = true;
                let text = c.child("t").and_then(|t| t.text()).unwrap_or("").to_string();
                push_run(para.lines.last_mut().expect("ligne"), plain_run(&text));
            }
            _ => para.locked = true,
        }
    }
    para
}

/// Identifiants r:id des diapositives (on lit l'attribut d'espace de noms « relationships »).
fn slide_rel_ids(xml: &str) -> Result<Vec<String>, String> {
    let doc = parse(xml)?;
    Ok(doc
        .root_element()
        .child("sldIdLst")
        .map(|l| {
            l.elements()
                .filter(|s| s.local() == "sldId")
                .filter_map(|s| s.attributes().find(|a| a.name() == "id" && a.namespace().is_some()).map(|a| a.value().to_string()))
                .collect()
        })
        .unwrap_or_default())
}

fn load(pkg: &mut Package) -> Result<Vec<Slide>, String> {
    let root_rels = pkg.rels("")?;
    let pres = root_rels.by_type("officeDocument").map(|r| r.target.clone()).unwrap_or_else(|| "ppt/presentation.xml".into());
    let xml = pkg.text(&pres)?;
    let ids = slide_rel_ids(&xml)?;
    let rels = pkg.rels(&pres)?;
    let mut slides = Vec::new();
    for id in ids {
        let Some(rel) = rels.by_id(&id) else { continue };
        let part = rel.target.clone();
        let sx = pkg.text(&part)?;
        let paras = {
            let sd = parse(&sx)?;
            if sd.root_element().lookup_namespace_uri(Some("a")) != Some(A) {
                return Err("diapositive inattendue".into());
            }
            let mut paras = Vec::new();
            for (bi, body) in sd.descendants().filter(|n| n.local() == "txBody" && n.parent().is_some_and(|p| p.local() == "sp")).enumerate() {
                for p in body.elements().filter(|e| e.local() == "p") {
                    paras.push(parse_para(p, &sx, bi));
                }
            }
            paras
        };
        slides.push(Slide { part, xml: sx, paras });
    }
    Ok(slides)
}

fn para_blocks(k: usize, n: usize, p: &Para) -> Vec<Block> {
    if p.locked {
        let text: String = p.lines.iter().map(|l| runs_text(l)).collect::<Vec<_>>().join(" ");
        return vec![Block { runs: vec![plain_run(if text.is_empty() { "[Champ]" } else { &text })], src: Some(format!("p:{k}:{n}")), lock: true, ..Default::default() }];
    }
    p.lines
        .iter()
        .enumerate()
        .map(|(m, line)| Block {
            align: p.align,
            runs: line.clone(),
            src: Some(if m == 0 { format!("p:{k}:{n}") } else { format!("p:{k}:{n}.{m}") }),
            ..Default::default()
        })
        .collect()
}

pub fn read(bytes: &[u8]) -> Result<Opened, String> {
    let mut pkg = Package::open(bytes)?;
    let slides = load(&mut pkg)?;
    if slides.is_empty() {
        return Err("cette présentation ne contient aucune diapositive".into());
    }
    let mut blocks = Vec::new();
    for (k, s) in slides.iter().enumerate() {
        if k > 0 {
            // ligne vide de séparation (ignorée à l'enregistrement)
            blocks.push(Block { src: Some(format!("p:{k}:s")), lock: true, ..Default::default() });
        }
        blocks.push(heading(&format!("Diapositive {}", k + 1), format!("p:{k}:t")));
        for (n, p) in s.paras.iter().enumerate() {
            blocks.extend(para_blocks(k, n, p));
        }
    }
    Ok(Opened {
        blocks,
        readonly: false,
        notice: Some("Présentation PowerPoint : tu peux modifier le texte des diapositives. Images, mise en page et animations sont gardées.".into()),
    })
}

/* ------------------------------ écriture ------------------------------ */

/// Change des attributs d'une balise ouvrante brute (`<a:rPr lang="fr" b="1"/>`).
fn set_attrs(tag: &str, set: &[(&str, Option<&str>)]) -> String {
    let close = if tag.ends_with("/>") { "/>" } else { ">" };
    let inner = tag.trim_end_matches(close).trim_end();
    let name_end = inner.find(char::is_whitespace).unwrap_or(inner.len());
    let (name, mut rest) = inner.split_at(name_end);
    let mut attrs: Vec<(String, String)> = Vec::new();
    loop {
        rest = rest.trim_start();
        let Some(eq) = rest.find('=') else { break };
        let key = rest[..eq].trim().to_string();
        let after = rest[eq + 1..].trim_start();
        let Some(q) = after.chars().next() else { break };
        let Some(end) = after[1..].find(q) else { break };
        attrs.push((key, after[..end + 2].to_string()));
        rest = &after[end + 2..];
    }
    attrs.retain(|(k, _)| !set.iter().any(|(s, _)| s == k));
    let mut out = name.to_string();
    for (k, v) in &attrs {
        out.push_str(&format!(" {k}={v}"));
    }
    for (k, v) in set {
        if let Some(v) = v {
            out.push_str(&format!(" {k}=\"{}\"", esc(v)));
        }
    }
    out.push_str(close);
    out
}

/// rPr d'origine avec gras / italique / souligné du nouveau morceau.
fn rpr_for(tpl: Option<&str>, run: &Run) -> String {
    let base = tpl.unwrap_or("<a:rPr/>");
    let Some(end) = tag_end(base) else { return String::new() };
    let tag = &base[..=end];
    let rest = &base[end + 1..];
    let tag = set_attrs(
        tag,
        &[
            ("b", run.b.then_some("1")),
            ("i", run.i.then_some("1")),
            ("u", run.u.then_some("sng")),
        ],
    );
    format!("{tag}{rest}")
}

fn para_xml(p: Option<&Para>, lines: &[&Block]) -> String {
    let first = lines[0];
    let mut out = String::from("<a:p>");
    let ppr = p.and_then(|p| p.ppr.clone());
    let same_align = p.is_some_and(|p| p.align == first.align);
    match (ppr, same_align) {
        (Some(x), true) => out.push_str(&x),
        (ppr, _) => {
            let v = match first.align {
                Align::Left => "l",
                Align::Center => "ctr",
                Align::Right => "r",
            };
            match ppr.as_deref().and_then(|x| tag_end(x).map(|end| (x, end))) {
                Some((x, end)) => {
                    out.push_str(&set_attrs(&x[..=end], &[("algn", Some(v))]));
                    out.push_str(&x[end + 1..]);
                }
                None if first.align != Align::Left => out.push_str(&format!("<a:pPr algn=\"{v}\"/>")),
                None => {}
            }
        }
    }
    // modèle : premier morceau d'origine, sinon la fin de paragraphe
    let end_tpl = p.and_then(|p| p.end.clone()).map(|e| e.replacen("<a:endParaRPr", "<a:rPr", 1).replace("</a:endParaRPr>", "</a:rPr>"));
    let tpl = p.and_then(|p| p.tpl.clone()).or(end_tpl);
    for (m, line) in lines.iter().enumerate() {
        if m > 0 {
            out.push_str("<a:br/>");
        }
        for run in line.runs.iter().filter(|r| !r.text.is_empty()) {
            out.push_str(&format!("<a:r>{}<a:t>{}</a:t></a:r>", rpr_for(tpl.as_deref(), run), esc(&run.text)));
        }
    }
    if let Some(e) = p.and_then(|p| p.end.clone()) {
        out.push_str(&e);
    }
    out.push_str("</a:p>");
    out
}

fn src_of(src: Option<&str>) -> Option<(usize, Option<(usize, usize)>)> {
    let rest = src?.strip_prefix("p:")?;
    let (k, tail) = rest.split_once(':')?;
    let k = k.parse().ok()?;
    if tail == "t" {
        return Some((k, None));
    }
    let (n, m) = match tail.split_once('.') {
        Some((n, m)) => (n.parse().ok()?, m.parse().ok()?),
        None => (tail.parse().ok()?, 0),
    };
    Some((k, Some((n, m))))
}

#[derive(Default)]
struct SlideEdit<'b> {
    /// paragraphe d'origine -> lignes
    paras: HashMap<usize, Vec<&'b Block>>,
    /// nouveaux paragraphes à placer après le paragraphe n (None : avant le premier)
    after: HashMap<Option<usize>, Vec<&'b Block>>,
}

pub fn write(base: &[u8], blocks: &[Block]) -> Result<Vec<u8>, String> {
    let mut pkg = Package::open(base)?;
    let slides = load(&mut pkg)?;
    let mut edits: HashMap<usize, SlideEdit> = HashMap::new();
    let mut cur: Option<(usize, Option<usize>)> = None;
    let mut seen: HashSet<(usize, usize, usize)> = HashSet::new();
    for b in blocks {
        match src_of(b.src.as_deref()) {
            Some((k, None)) if k < slides.len() => cur = Some((k, None)),
            Some((k, Some((n, m)))) if slides.get(k).is_some_and(|s| n < s.paras.len()) => {
                let e = edits.entry(k).or_default();
                if seen.insert((k, n, m)) && (m == 0 || cur == Some((k, Some(n)))) {
                    e.paras.entry(n).or_default().push(b);
                } else {
                    // ligne dupliquée (paragraphe coupé en deux) : nouveau paragraphe
                    e.after.entry(Some(n)).or_default().push(b);
                }
                cur = Some((k, Some(n)));
            }
            _ => {
                if let Some((k, n)) = cur {
                    if !b.lock && b.kind != crate::txt::Kind::Table {
                        edits.entry(k).or_default().after.entry(n).or_default().push(b);
                    }
                }
            }
        }
    }
    let mut replace = HashMap::new();
    for (k, slide) in slides.iter().enumerate() {
        let e = edits.remove(&k).unwrap_or_default();
        let mut splices: Vec<(Range<usize>, String)> = Vec::new();
        let mut changed = false;
        let mut kept_per_body: HashMap<usize, usize> = HashMap::new();
        for (n, p) in slide.paras.iter().enumerate() {
            let mut out = String::new();
            if n == 0 {
                for b in e.after.get(&None).into_iter().flatten() {
                    out.push_str(&para_xml(Some(p), &[b]));
                }
            }
            match e.paras.get(&n) {
                Some(lines) => {
                    let base_blocks = para_blocks(k, n, p);
                    let same = p.locked || (base_blocks.len() == lines.len() && base_blocks.iter().zip(lines).all(|(a, b)| a.same_content(b)));
                    if same {
                        out.push_str(&slide.xml[p.range.clone()]);
                    } else {
                        out.push_str(&para_xml(Some(p), lines));
                    }
                    *kept_per_body.entry(p.body).or_default() += 1;
                }
                None => {}
            }
            for b in e.after.get(&Some(n)).into_iter().flatten() {
                out.push_str(&para_xml(Some(p), &[b]));
                *kept_per_body.entry(p.body).or_default() += 1;
            }
            if n == 0 && e.after.contains_key(&None) {
                *kept_per_body.entry(p.body).or_default() += 1;
            }
            if out != slide.xml[p.range.clone()] {
                changed = true;
            }
            splices.push((p.range.clone(), out));
        }
        if !changed {
            continue;
        }
        // une zone de texte doit garder au moins un paragraphe
        let bodies: HashSet<usize> = slide.paras.iter().map(|p| p.body).collect();
        for b in bodies {
            if kept_per_body.get(&b).copied().unwrap_or(0) == 0 {
                if let Some(i) = slide.paras.iter().position(|p| p.body == b) {
                    splices[i].1 = match &slide.paras[i].end {
                        Some(end) => format!("<a:p>{end}</a:p>"),
                        None => "<a:p/>".into(),
                    };
                }
            }
        }
        let mut out = slide.xml.clone();
        for (r, s) in splices.into_iter().rev() {
            out.replace_range(r, &s);
        }
        replace.insert(slide.part.clone(), out.into_bytes());
    }
    if replace.is_empty() {
        return Ok(base.to_vec());
    }
    pkg.rewrite(&replace, &HashSet::new(), &[])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn deck(slides: &[&str]) -> Vec<u8> {
        let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>";
        let ns = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"";
        let mut parts = vec![
            ("[Content_Types].xml".to_string(), format!("{head}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/></Types>")),
            ("_rels/.rels".to_string(), format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"ppt/presentation.xml\"/></Relationships>")),
        ];
        let mut ids = String::new();
        let mut rels = String::new();
        for (i, body) in slides.iter().enumerate() {
            let n = i + 1;
            ids.push_str(&format!("<p:sldId id=\"{}\" r:id=\"rId{}\"/>", 255 + n, n + 10));
            rels.push_str(&format!("<Relationship Id=\"rId{}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide\" Target=\"slides/slide{n}.xml\"/>", n + 10));
            parts.push((format!("ppt/slides/slide{n}.xml"), format!("{head}<p:sld {ns}><p:cSld><p:spTree>{body}<p:pic><p:blipFill/></p:pic></p:spTree></p:cSld></p:sld>")));
        }
        parts.push(("ppt/presentation.xml".into(), format!("{head}<p:presentation {ns}><p:sldIdLst>{ids}</p:sldIdLst></p:presentation>")));
        parts.push(("ppt/_rels/presentation.xml.rels".into(), format!("{head}<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{rels}</Relationships>")));
        let refs: Vec<(&str, String)> = parts.iter().map(|(n, c)| (n.as_str(), c.clone())).collect();
        new_package(&refs).unwrap()
    }

    const S1: &str = r#"<p:sp><p:txBody><a:bodyPr/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="fr-FR" b="1" dirty="0"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>Bienvenue</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="fr-FR"/><a:t>Point un</a:t></a:r><a:br/><a:r><a:t>suite</a:t></a:r></a:p><a:p><a:fld type="slidenum"><a:t>1</a:t></a:fld></a:p><a:p><a:r><a:t>Point deux</a:t></a:r><a:endParaRPr lang="fr-FR"/></a:p></p:txBody></p:sp>"#;

    #[test]
    fn presentation() {
        let base = deck(&[S1, r#"<p:sp><p:txBody><a:p><a:r><a:t>Fin</a:t></a:r></a:p></p:txBody></p:sp>"#]);
        let o = read(&base).unwrap();
        let texts: Vec<String> = o.blocks.iter().map(|b| runs_text(&b.runs)).collect();
        assert_eq!(texts, vec!["Diapositive 1", "Bienvenue", "Point un", "suite", "1", "Point deux", "", "Diapositive 2", "Fin"]);
        assert_eq!(o.blocks[1].align, Align::Center);
        assert!(o.blocks[1].runs[0].b);
        assert!(o.blocks[4].lock);
        assert!(write(&base, &o.blocks).unwrap() == base, "rien ne change -> fichier identique");

        let mut blocks = o.blocks.clone();
        blocks[1].runs[0].text = "Bonjour".into();
        blocks[5].runs = vec![Run { text: "Point 2".into(), i: true, ..Default::default() }];
        blocks.insert(6, Block { runs: vec![plain_run("Point trois")], ..Default::default() });
        // on supprime la diapositive 2 entière : son texte disparaît, la zone garde un paragraphe vide
        blocks.retain(|b| runs_text(&b.runs) != "Fin");
        let out = write(&base, &blocks).unwrap();
        let mut pkg = Package::open(&out).unwrap();
        let x = pkg.text("ppt/slides/slide1.xml").unwrap();
        assert!(x.contains(r#"<a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="fr-FR" dirty="0" b="1"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>Bonjour</a:t></a:r></a:p>"#), "{x}");
        assert!(x.contains("<a:fld type=\"slidenum\">"));
        assert!(x.contains("<p:pic>"));
        assert!(x.contains(r#"<a:r><a:rPr lang="fr-FR" i="1"/><a:t>Point 2</a:t></a:r><a:endParaRPr lang="fr-FR"/></a:p><a:p><a:r><a:rPr lang="fr-FR"/><a:t>Point trois</a:t></a:r>"#), "{x}");
        let x2 = pkg.text("ppt/slides/slide2.xml").unwrap();
        assert!(x2.contains("<a:p/>") && !x2.contains("Fin"));
        let again = read(&out).unwrap();
        let texts: Vec<String> = again.blocks.iter().map(|b| runs_text(&b.runs)).collect();
        assert_eq!(texts, vec!["Diapositive 1", "Bonjour", "Point un", "suite", "1", "Point 2", "Point trois", "", "Diapositive 2", ""]);
        assert_eq!(set_attrs(r#"<a:pPr marL="0" algn="l">"#, &[("algn", Some("ctr"))]), r#"<a:pPr marL="0" algn="ctr">"#);
    }
}
