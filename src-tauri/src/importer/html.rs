//! HTML (et ENML, le format des notes d'Evernote) -> blocs de Notes, sans dépendance.
//!
//! Le HTML vient de fichiers non fiables : il est seulement lu (jamais affiché), le résultat est du
//! texte mis en forme. Scripts, styles, formulaires et liens `javascript:` disparaissent.
//! L'arbre est rangé dans un tableau (`Dom`), profondeur limitée : un fichier fabriqué exprès ne
//! peut pas faire déborder la pile.

use super::is_blank;
use crate::md::{CODE_FONT, HEADINGS};
use crate::txt::{Block, Kind, Run};

/// Espace insécable en attente (remplacée par une espace, ou gardée devant « : ; ! ? »).
const HARD: char = '\u{2007}';
const MAX_NODES: usize = 3_000_000;
const MAX_DEPTH: usize = 120;

#[derive(Default, Debug)]
pub struct Node {
    /// Vide pour du texte.
    pub tag: String,
    pub text: String,
    pub attrs: Vec<(String, String)>,
    pub kids: Vec<usize>,
}

/// Arbre du document ; `nodes[0]` est la racine.
#[derive(Debug)]
pub struct Dom {
    pub nodes: Vec<Node>,
}

impl Default for Dom {
    fn default() -> Self {
        Dom { nodes: vec![Node { tag: "racine".into(), ..Default::default() }] }
    }
}

impl Dom {
    pub fn add(&mut self, parent: usize, node: Node) -> usize {
        let id = self.nodes.len();
        self.nodes.push(node);
        self.nodes[parent].kids.push(id);
        id
    }
    pub fn text(&mut self, parent: usize, t: &str) {
        if !t.is_empty() {
            self.add(parent, Node { text: t.into(), ..Default::default() });
        }
    }
    pub fn tag(&mut self, parent: usize, tag: &str, attrs: &[(&str, &str)]) -> usize {
        self.add(parent, Node { tag: tag.into(), attrs: attrs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), ..Default::default() })
    }
    pub fn attr(&self, id: usize, name: &str) -> Option<&str> {
        self.nodes[id].attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
    pub fn has_class(&self, id: usize, class: &str) -> bool {
        self.attr(id, "class").is_some_and(|c| c.split_whitespace().any(|x| x == class))
    }
    /// Premier descendant de `id` (dans l'ordre du document) qui passe `test`.
    pub fn find(&self, id: usize, test: &dyn Fn(&Dom, usize) -> bool) -> Option<usize> {
        let mut stack: Vec<usize> = self.nodes[id].kids.iter().rev().copied().collect();
        while let Some(n) = stack.pop() {
            if test(self, n) {
                return Some(n);
            }
            stack.extend(self.nodes[n].kids.iter().rev());
        }
        None
    }
    pub fn find_tag(&self, id: usize, tag: &str) -> Option<usize> {
        self.find(id, &|d, n| d.nodes[n].tag == tag)
    }
    /// Texte de `id`, espaces réduites.
    pub fn plain(&self, id: usize) -> String {
        let mut out = String::new();
        let mut stack = vec![id];
        while let Some(n) = stack.pop() {
            let x = &self.nodes[n];
            // icônes (Notion, polices d'icônes) : pas du texte
            if matches!(x.tag.as_str(), "script" | "style") || self.has_class(n, "icon") {
                continue;
            }
            if x.tag == "br" {
                out.push(' ');
            }
            out.push_str(&x.text);
            stack.extend(x.kids.iter().rev());
        }
        out.split_whitespace().collect::<Vec<_>>().join(" ")
    }
}

/* ------------------------------- lecture ------------------------------- */

const VOID: &[&str] = &["br", "hr", "img", "input", "meta", "link", "col", "source", "wbr", "area", "base", "embed", "param", "track"];
/// Balises qui ferment un `<p>` resté ouvert.
const BLOCK: &[&str] = &[
    "address", "article", "aside", "blockquote", "details", "div", "dl", "fieldset", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "nav", "ol", "p", "pre",
    "section", "table", "ul",
];

/// Lit du HTML mal fermé comme du XML (`xml` : ENML, où rien n'est fermé d'office).
pub fn parse(src: &str, xml: bool) -> Dom {
    let mut dom = Dom::default();
    // éléments ouverts : (balise, nœud)
    let mut open: Vec<(String, usize)> = vec![(String::new(), 0)];
    let b = src.as_bytes();
    let mut i = 0;
    let top = |open: &Vec<(String, usize)>| open.last().expect("racine").1;
    while i < b.len() && dom.nodes.len() < MAX_NODES {
        if b[i] != b'<' {
            let end = src[i..].find('<').map_or(b.len(), |p| i + p);
            let p = top(&open);
            dom.text(p, &decode(&src[i..end]));
            i = end;
            continue;
        }
        let rest = &src[i..];
        if rest.starts_with("<!--") {
            i = rest.find("-->").map_or(b.len(), |p| i + p + 3);
            continue;
        }
        if let Some(r) = rest.strip_prefix("<![CDATA[") {
            let end = r.find("]]>").unwrap_or(r.len());
            let p = top(&open);
            dom.text(p, &r[..end]);
            i = (i + 9 + end + 3).min(b.len());
            continue;
        }
        if rest.starts_with("<!") || rest.starts_with("<?") {
            // « <!DOCTYPE … [ … ]> » : les entités déclarées ne sont pas lues
            i = rest.find('>').map_or(b.len(), |p| i + p + 1);
            continue;
        }
        if let Some(r) = rest.strip_prefix("</") {
            let len = r.find('>').unwrap_or(r.len());
            let name = r[..len].trim().to_ascii_lowercase();
            i = (i + 2 + len + 1).min(b.len());
            // une cellule ouverte n'est pas fermée par un « </p> » ou « </div> » de trop
            for k in (1..open.len()).rev() {
                if open[k].0 == name {
                    open.truncate(k);
                    break;
                }
                if matches!(open[k].0.as_str(), "table") || (matches!(open[k].0.as_str(), "td" | "th") && !matches!(name.as_str(), "table" | "tr" | "tbody" | "thead" | "tfoot")) {
                    break;
                }
            }
            continue;
        }
        if !b.get(i + 1).is_some_and(u8::is_ascii_alphabetic) {
            let p = top(&open);
            dom.text(p, "<");
            i += 1;
            continue;
        }
        let (tag, attrs, closed, len) = start_tag(rest);
        i += len;
        if !xml {
            implied_ends(&mut open, &tag);
        }
        let parent = top(&open);
        let id = dom.add(parent, Node { tag: tag.clone(), attrs, ..Default::default() });
        if matches!(tag.as_str(), "script" | "style" | "textarea" | "title") && !closed {
            // texte brut jusqu'à la balise de fin
            let end = find_ci(&src[i..], &format!("</{tag}")).map_or(b.len(), |p| i + p);
            if tag == "title" {
                dom.text(id, &decode(&src[i..end]));
            }
            i = src[end..].find('>').map_or(b.len(), |p| end + p + 1);
            continue;
        }
        if closed || VOID.contains(&tag.as_str()) {
            continue;
        }
        if open.len() < MAX_DEPTH {
            open.push((tag, id));
        } else if open.len() < 1000 {
            // trop profond : le contenu est rangé dans le dernier élément accepté
            open.push((tag, parent));
        }
    }
    dom
}

/// Balises fermées d'office par une nouvelle balise (`<li>` après `<li>`, `<td>` après `<td>`…).
fn implied_ends(open: &mut Vec<(String, usize)>, tag: &str) {
    let close = |open: &mut Vec<(String, usize)>, targets: &[&str], stop: &[&str]| {
        for k in (1..open.len()).rev() {
            let n = open[k].0.as_str();
            if targets.contains(&n) {
                open.truncate(k);
                return;
            }
            if stop.contains(&n) {
                return;
            }
        }
    };
    match tag {
        "li" => close(open, &["li"], &["ul", "ol", "table"]),
        "td" | "th" => close(open, &["td", "th"], &["tr", "table"]),
        "tr" => close(open, &["tr"], &["table"]),
        "tbody" | "thead" | "tfoot" => close(open, &["tbody", "thead", "tfoot"], &["table"]),
        "dt" | "dd" => close(open, &["dt", "dd"], &["dl", "table"]),
        "option" => close(open, &["option"], &["select"]),
        _ => {}
    }
    if BLOCK.contains(&tag) {
        close(open, &["p"], &["table", "td", "th", "li", "div", "blockquote", "a", "button", "object"]);
    }
}

/// `<nom a="b" …>` -> (nom, attributs, « /> », longueur).
fn start_tag(s: &str) -> (String, Vec<(String, String)>, bool, usize) {
    let b = s.as_bytes();
    let mut i = 1;
    while i < b.len() && !b[i].is_ascii_whitespace() && b[i] != b'>' && b[i] != b'/' {
        i += 1;
    }
    let tag = s[1..i].to_ascii_lowercase();
    let mut attrs = Vec::new();
    let mut closed = false;
    while i < b.len() {
        match b[i] {
            b'>' => return (tag, attrs, closed, i + 1),
            b'/' => {
                closed = b.get(i + 1) == Some(&b'>');
                i += 1;
            }
            c if c.is_ascii_whitespace() => i += 1,
            _ => {
                let from = i;
                i += 1;
                while i < b.len() && !b[i].is_ascii_whitespace() && !matches!(b[i], b'=' | b'>' | b'/') {
                    i += 1;
                }
                let name = s[from..i].to_ascii_lowercase();
                let mut j = i;
                while j < b.len() && b[j].is_ascii_whitespace() {
                    j += 1;
                }
                let mut value = String::new();
                if b.get(j) == Some(&b'=') {
                    j += 1;
                    while j < b.len() && b[j].is_ascii_whitespace() {
                        j += 1;
                    }
                    match b.get(j) {
                        Some(&q @ (b'"' | b'\'')) => {
                            let end = s[j + 1..].find(q as char).map_or(b.len(), |p| j + 1 + p);
                            value = decode(&s[j + 1..end]);
                            i = (end + 1).min(b.len());
                        }
                        _ => {
                            let from = j;
                            while j < b.len() && !b[j].is_ascii_whitespace() && b[j] != b'>' {
                                j += 1;
                            }
                            value = decode(&s[from..j]);
                            i = j;
                        }
                    }
                }
                if attrs.len() < 60 {
                    attrs.push((name, value));
                }
            }
        }
    }
    (tag, attrs, closed, b.len())
}

fn find_ci(s: &str, needle: &str) -> Option<usize> {
    let (b, n) = (s.as_bytes(), needle.as_bytes());
    (0..b.len().saturating_sub(n.len() - 1)).find(|&i| b[i..i + n.len()].eq_ignore_ascii_case(n))
}

/// Lettres accentuées d'ISO-8859-1, dans l'ordre à partir de U+00A0.
const LATIN: &str = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest \
Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig \
agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml";
const OTHERS: &[(&str, &str)] = &[
    ("amp", "&"), ("lt", "<"), ("gt", ">"), ("quot", "\""), ("apos", "'"), ("hellip", "…"), ("ndash", "–"), ("mdash", "—"), ("lsquo", "‘"), ("rsquo", "’"), ("sbquo", "‚"), ("ldquo", "“"),
    ("rdquo", "”"), ("bdquo", "„"), ("bull", "•"), ("euro", "€"), ("trade", "™"), ("oelig", "œ"), ("OElig", "Œ"), ("rarr", "→"), ("larr", "←"), ("uarr", "↑"), ("darr", "↓"), ("rArr", "⇒"),
    ("harr", "↔"), ("ensp", " "), ("emsp", " "), ("thinsp", " "), ("zwnj", ""), ("zwj", "\u{200d}"), ("lrm", ""), ("rlm", ""), ("check", "✓"), ("infin", "∞"), ("ne", "≠"), ("le", "≤"), ("ge", "≥"),
    ("asymp", "≈"), ("minus", "−"), ("prime", "′"), ("permil", "‰"), ("lsaquo", "‹"), ("rsaquo", "›"), ("sum", "∑"), ("radic", "√"), ("alpha", "α"), ("beta", "β"), ("gamma", "γ"), ("delta", "δ"),
    ("Delta", "Δ"), ("epsilon", "ε"), ("theta", "θ"), ("lambda", "λ"), ("mu", "μ"), ("pi", "π"), ("sigma", "σ"), ("Sigma", "Σ"), ("phi", "φ"), ("omega", "ω"), ("Omega", "Ω"),
];

/// `&eacute;`, `&#233;`, `&#xE9;` -> caractère. Une entité inconnue reste telle quelle.
pub fn decode(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(p) = rest.find('&') {
        out.push_str(&rest[..p]);
        rest = &rest[p..];
        let end = rest.bytes().take(12).position(|c| c == b';');
        let found = end.and_then(|e| entity(&rest[1..e]).map(|t| (t, e + 1)));
        match found {
            Some((t, n)) => {
                out.push_str(&t);
                rest = &rest[n..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn entity(name: &str) -> Option<String> {
    if let Some(n) = name.strip_prefix('#') {
        let code = match n.strip_prefix(['x', 'X']) {
            Some(h) => u32::from_str_radix(h, 16).ok()?,
            None => n.parse().ok()?,
        };
        return char::from_u32(code).filter(|c| !c.is_control() || matches!(c, '\n' | '\t')).map(String::from);
    }
    if let Some((_, v)) = OTHERS.iter().find(|(k, _)| *k == name) {
        return Some(v.to_string());
    }
    LATIN.split_whitespace().position(|n| n == name).and_then(|i| char::from_u32(0xA0 + i as u32)).map(String::from)
}

/// Valeur d'une propriété dans un attribut `style`.
fn css<'a>(style: &'a str, prop: &str) -> Option<&'a str> {
    style.split(';').filter_map(|d| d.split_once(':')).rfind(|(k, _)| k.trim().eq_ignore_ascii_case(prop)).map(|(_, v)| v.trim())
}

/* ------------------------------ conversion ------------------------------ */

pub enum Media {
    None,
    /// Chemin de l'image vu depuis la note.
    Image(String),
    /// Nom d'une pièce jointe, ouverte par `[[nom]]`.
    File(String),
}

/// Ce qui dépend de l'application d'où vient la note.
pub trait Hooks {
    fn media(&mut self, dom: &Dom, node: usize, src: &str) -> Media;
    /// Lien prêt pour `Run::link` (`https://…`, `wiki:Note`), ou None pour ne garder que le texte.
    fn link(&mut self, href: &str, text: &str) -> Option<String>;
    /// Élément propre à l'application.
    fn custom(&mut self, _out: &mut Out, _dom: &Dom, _node: usize) -> Act {
        Act::Default
    }
}

pub enum Act {
    /// Élément ordinaire.
    Default,
    /// Déjà traité (ou à ignorer).
    Done,
    /// Encadré : citation dont la première ligne commence par ce texte.
    Quote(&'static str),
}

/// Blocs en construction (accessible aux éléments propres à une application).
#[derive(Default)]
pub struct Out {
    pub blocks: Vec<Block>,
    runs: Vec<Run>,
    style: Run,
    /// listes ouvertes : (numérotée, numéro de départ)
    lists: Vec<(bool, u32)>,
    /// élément de liste dont la première ligne n'est pas encore écrite : (numérotée, niveau, départ)
    item: Option<(bool, usize, u32)>,
    task: Option<bool>,
    quote: usize,
    heading: Option<usize>,
    in_cell: bool,
    /// Ligne vide entre deux paragraphes `<p>` (pages web) ; pas pour ENML ni Keep, une ligne = un `<div>`.
    gap: bool,
}

pub struct Conv<'a, H: Hooks> {
    pub dom: &'a Dom,
    pub hooks: &'a mut H,
    pub out: Out,
}

pub fn text_run(t: &str) -> Run {
    Run { text: t.into(), ..Default::default() }
}

/// Convertit tout le contenu de `root` en blocs.
pub fn convert<H: Hooks>(dom: &Dom, root: usize, hooks: &mut H, gap: bool) -> Vec<Block> {
    let mut c = Conv { dom, hooks, out: Out { gap, ..Default::default() } };
    c.kids(root);
    c.out.flush();
    c.out.blocks
}

impl Out {
    /// Ligne vide, sauf au début et après une autre ligne vide.
    pub fn blank(&mut self) {
        if self.lists.is_empty() && self.quote == 0 && !self.in_cell && self.blocks.last().is_some_and(|b| !is_blank(b)) {
            self.blocks.push(Block::default());
        }
    }

    pub fn push(&mut self, b: Block) {
        self.flush();
        self.blocks.push(b);
    }

    /// Texte ordinaire : espaces et retours à la ligne réduits à une espace.
    pub fn text(&mut self, t: &str) {
        for c in t.chars() {
            let last = self.runs.last().and_then(|r| r.text.chars().last());
            let c = match c {
                // espace insécable : gardée à la française (« : ; ! ? » et guillemets), sinon espace simple
                '\u{a0}' | '\u{202f}' if last == Some('«') => '\u{a0}',
                '\u{a0}' | '\u{202f}' => HARD,
                '\u{200b}' | '\u{feff}' | '\u{ad}' => continue,
                c if c.is_whitespace() => {
                    if last.is_none_or(char::is_whitespace) {
                        continue;
                    }
                    ' '
                }
                c if c.is_control() => continue,
                c => c,
            };
            if last == Some(HARD) && matches!(c, ':' | ';' | '!' | '?' | '»') {
                if let Some(r) = self.runs.last_mut() {
                    r.text.pop();
                    r.text.push('\u{a0}');
                }
            }
            match self.runs.last_mut() {
                Some(l) if l.same_style(&self.style) => l.text.push(c),
                _ => self.runs.push(Run { text: c.into(), ..self.style.clone() }),
            }
        }
    }

    /// Morceaux de la ligne en cours, sans espaces au début et à la fin.
    fn take_runs(&mut self) -> Vec<Run> {
        let mut runs = std::mem::take(&mut self.runs);
        for r in &mut runs {
            if r.text.contains(HARD) {
                r.text = r.text.replace(HARD, " ");
            }
        }
        while let Some(f) = runs.first_mut() {
            f.text = f.text.trim_start().to_string();
            if !f.text.is_empty() {
                break;
            }
            runs.remove(0);
        }
        while let Some(l) = runs.last_mut() {
            l.text = l.text.trim_end().to_string();
            if !l.text.is_empty() {
                break;
            }
            runs.pop();
        }
        runs
    }

    /// Termine la ligne en cours (rien si elle est vide).
    pub fn flush(&mut self) {
        let runs = self.take_runs();
        if !runs.is_empty() {
            self.line(runs);
        }
    }

    fn line(&mut self, mut runs: Vec<Run>) {
        if let Some(l) = self.heading {
            for r in &mut runs {
                r.b = true;
                r.size = Some(HEADINGS[l.clamp(1, 4) - 1]);
            }
        }
        let task = self.task.take();
        let mut b = Block { runs, ..Default::default() };
        if self.quote > 0 {
            if self.item.take().is_some() {
                b.runs.insert(0, text_run("• "));
            }
            if let Some(done) = task {
                b.runs.insert(0, text_run(if done { "☑ " } else { "☐ " }));
            }
            b.src = Some("md:quote".into());
        } else if let Some((ordered, depth, start)) = self.item.take() {
            match task {
                Some(done) if depth == 0 => {
                    b.kind = Kind::Task;
                    b.checked = done;
                }
                Some(done) => {
                    b.kind = Kind::Ul;
                    b.runs.insert(0, text_run(if done { "[x] " } else { "[ ] " }));
                }
                None => b.kind = if ordered { Kind::Ol } else { Kind::Ul },
            }
            let indent = "t".repeat(depth);
            if start > 1 && b.kind == Kind::Ol {
                b.src = Some(format!("md:li:{indent}:{start}"));
            } else if depth > 0 {
                b.src = Some(format!("md:li:{indent}"));
            }
        } else if let Some(done) = task {
            b.kind = Kind::Task;
            b.checked = done;
        }
        self.blocks.push(b);
    }

    fn line_break(&mut self) {
        if self.in_cell || self.heading.is_some() {
            self.text(" ");
        } else if !self.runs.is_empty() {
            self.flush();
        } else if self.item.is_none() && self.task.is_none() && !(self.blocks.len() > 1 && self.blocks.iter().rev().take(2).all(is_blank)) {
            // ligne vide (deux de suite au plus)
            self.blocks.push(Block { src: (self.quote > 0).then(|| "md:quote".into()), ..Default::default() });
        }
    }

    /// Case à cocher au début de la ligne (au milieu d'une ligne : simple caractère).
    pub fn checkbox(&mut self, done: bool) {
        if self.runs.iter().all(|r| r.text.trim().is_empty()) && !self.in_cell && self.task.is_none() {
            self.runs.clear();
            self.task = Some(done);
        } else {
            self.text(if done { " ☑ " } else { " ☐ " });
        }
    }

    pub fn code(&mut self, text: &str, lang: &str) {
        self.flush();
        let src = if lang.is_empty() { "md:code".to_string() } else { format!("md:code:{lang}") };
        for l in text.trim_end().trim_start_matches(['\n', '\r']).lines() {
            // « ``` » dans le code fermerait le bloc
            let l = if l.trim_start().starts_with("```") { l.replacen("```", "'''", 1) } else { l.to_string() };
            self.blocks.push(Block { runs: vec![text_run(&l)], src: Some(src.clone()), ..Default::default() });
        }
    }

    fn media(&mut self, m: Media, alt: &str, width: Option<u32>) {
        match m {
            Media::None => {}
            Media::File(name) => {
                let link = crate::txt::wiki_name(&name).map(|n| format!("wiki:{n}"));
                self.runs.push(Run { text: name, link, ..Default::default() });
            }
            Media::Image(path) if self.in_cell => self.runs.push(text_run(&format!("![]({path})"))),
            Media::Image(path) => {
                self.flush();
                let alt: String = alt.chars().filter(|c| !c.is_control() && !matches!(c, '[' | ']' | '|')).take(200).collect();
                let alt = Some(alt.trim().to_string()).filter(|a| !a.is_empty() && crate::importer::source::ext_of(a).is_empty());
                self.blocks.push(Block { kind: Kind::Img, img: Some(path), alt, width: crate::txt::clean_width(width), ..Default::default() });
            }
        }
    }
}

impl<H: Hooks> Conv<'_, H> {
    pub fn kids(&mut self, id: usize) {
        let dom = self.dom;
        for &k in &dom.nodes[id].kids {
            self.node(k);
        }
    }

    fn styled(&mut self, id: usize, f: impl FnOnce(&mut Run)) {
        let old = self.out.style.clone();
        f(&mut self.out.style);
        self.apply_css(id);
        self.kids(id);
        self.out.style = old;
    }

    fn apply_css(&mut self, id: usize) {
        let Some(style) = self.dom.attr(id, "style") else { return };
        if let Some(w) = css(style, "font-weight") {
            self.out.style.b = w.parse::<u32>().map_or(w.starts_with("bold"), |n| n >= 600);
        }
        if let Some(s) = css(style, "font-style") {
            self.out.style.i = s.starts_with("italic") || s.starts_with("oblique");
        }
    }

    fn block(&mut self, id: usize) {
        self.out.flush();
        let old = self.out.style.clone();
        let waiting = self.out.task.is_some();
        self.apply_css(id);
        self.kids(id);
        self.out.style = old;
        self.out.flush();
        if self.out.task.is_some() && !waiting {
            self.out.line(Vec::new()); // case à cocher sans texte
        }
    }

    fn node(&mut self, id: usize) {
        let dom = self.dom;
        let n = &dom.nodes[id];
        if n.tag.is_empty() {
            self.out.text(&n.text);
            return;
        }
        let style = dom.attr(id, "style").unwrap_or("");
        if css(style, "display") == Some("none") || dom.attr(id, "hidden").is_some() {
            return;
        }
        match self.hooks.custom(&mut self.out, dom, id) {
            Act::Default => {}
            Act::Done => return,
            Act::Quote(p) => return self.quote(id, Some(p)),
        }
        // bloc de code d'Evernote : <div style="-en-codeblock:true;">, une ligne par <div>
        if style.contains("en-codeblock:") && style.contains("true") {
            let t = self.pre_text(id);
            self.out.blank();
            self.out.code(&t, "");
            self.out.blank();
            return;
        }
        match n.tag.as_str() {
            "head" | "script" | "style" | "noscript" | "template" | "iframe" | "svg" | "canvas" | "select" | "button" | "title" | "textarea" | "map" => {}
            "audio" | "video" | "object" => self.player(id),
            "br" => self.out.line_break(),
            "hr" => {
                if !self.out.in_cell {
                    self.out.push(Block { src: Some("md:hr".into()), lock: true, ..Default::default() });
                }
            }
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" if !self.out.in_cell => {
                self.out.flush();
                if self.out.gap {
                    self.out.blank();
                }
                self.out.heading = n.tag[1..].parse().ok();
                self.kids(id);
                self.out.flush();
                self.out.heading = None;
            }
            "p" | "address" => {
                self.out.flush();
                if self.out.gap {
                    self.out.blank();
                }
                self.block(id);
                if self.out.gap {
                    self.out.blank();
                }
            }
            "ul" | "ol" | "menu" => {
                self.out.flush();
                let start = dom.attr(id, "start").and_then(|s| s.parse().ok()).unwrap_or(1);
                self.out.lists.push((n.tag == "ol", start));
                self.kids(id);
                self.out.flush();
                self.out.lists.pop();
                if self.out.gap {
                    self.out.blank();
                }
            }
            "li" => self.item(id),
            "dt" => {
                self.out.flush();
                self.styled(id, |r| r.b = true);
                self.out.flush();
            }
            "table" if !self.out.in_cell => self.table(id),
            "blockquote" => self.quote(id, None),
            "aside" => self.quote(id, Some("[!note] ")),
            "pre" => {
                let code = dom.find(id, &|d, k| d.attr(k, "class").is_some_and(|c| c.contains("language-")));
                let lang = [Some(id), code]
                    .into_iter()
                    .flatten()
                    .filter_map(|k| dom.attr(k, "class"))
                    .flat_map(str::split_whitespace)
                    .find_map(|c| c.strip_prefix("language-").or(c.strip_prefix("lang-")))
                    .map(|l| l.chars().filter(char::is_ascii_alphanumeric).take(20).collect::<String>().to_lowercase())
                    .unwrap_or_default();
                let t = self.pre_text(id);
                if self.out.in_cell {
                    self.out.text(&t);
                } else {
                    self.out.blank();
                    self.out.code(&t, &lang);
                    self.out.blank();
                }
            }
            "code" | "kbd" | "samp" | "tt" => self.styled(id, |r| r.font = Some(CODE_FONT.into())),
            "b" | "strong" => self.styled(id, |r| r.b = true),
            "i" | "em" | "cite" | "dfn" | "var" => self.styled(id, |r| r.i = true),
            "s" | "strike" | "del" => self.struck(id),
            "span" | "font" if css(style, "text-decoration").is_some_and(|t| t.contains("line-through")) => self.struck(id),
            "summary" => {
                self.out.flush();
                self.styled(id, |r| r.b = true);
                self.out.flush();
            }
            "a" => self.link(id),
            "img" | "embed" | "en-media" => {
                let src = dom.attr(id, "src").or(dom.attr(id, "data-src")).unwrap_or("").to_string();
                self.media(id, &src);
            }
            "input" => {
                if dom.attr(id, "type").is_some_and(|t| t.eq_ignore_ascii_case("checkbox")) {
                    self.out.checkbox(dom.attr(id, "checked").is_some());
                }
            }
            "div" | "section" | "article" | "main" | "header" | "footer" | "nav" | "figure" | "figcaption" | "dl" | "dd" | "details" | "form" | "fieldset" | "center" | "body" | "html" | "tr" => {
                self.block(id)
            }
            "td" | "th" => {
                self.kids(id);
                self.out.text(" ");
            }
            // formule KaTeX / MathML : le code LaTeX d'origine est dans <annotation>
            "math" => {
                if let Some(a) = dom.find_tag(id, "annotation") {
                    let t = dom.plain(a);
                    self.out.runs.push(text_run(&format!("${}$", t.trim())));
                } else {
                    let t = dom.plain(id);
                    self.out.text(&t);
                }
            }
            _ if dom.has_class(id, "katex-html") => {}
            _ => self.styled(id, |_| {}),
        }
    }

    fn struck(&mut self, id: usize) {
        if self.dom.plain(id).is_empty() {
            return self.kids(id);
        }
        // Obsidian et les autres lisent « ~~barré~~ »
        self.out.text("~~");
        self.styled(id, |_| {});
        self.out.text("~~");
    }

    /// Son ou vidéo : le fichier devient une pièce jointe.
    fn player(&mut self, id: usize) {
        let dom = self.dom;
        let src = dom.attr(id, "src").or(dom.attr(id, "data")).or_else(|| dom.find_tag(id, "source").and_then(|s| dom.attr(s, "src")));
        if let Some(s) = src {
            let s = s.to_string();
            self.media(id, &s);
        }
    }

    fn media(&mut self, id: usize, src: &str) {
        let m = self.hooks.media(self.dom, id, src);
        let alt = self.dom.attr(id, "alt").unwrap_or("").to_string();
        let width = self
            .dom
            .attr(id, "width")
            .or_else(|| self.dom.attr(id, "style").and_then(|s| css(s, "width")).filter(|w| w.ends_with("px")))
            .and_then(|w| w.trim_end_matches("px").parse::<f64>().ok())
            .map(|w| w.round() as u32)
            .filter(|&w| w < 1200);
        self.out.media(m, &alt, width);
    }

    fn quote(&mut self, id: usize, prefix: Option<&str>) {
        if self.out.in_cell {
            return self.kids(id);
        }
        self.out.flush();
        self.out.blank();
        let lists = std::mem::take(&mut self.out.lists);
        self.out.quote += 1;
        let from = self.out.blocks.len();
        self.kids(id);
        self.out.flush();
        self.out.quote -= 1;
        self.out.lists = lists;
        // lignes vides à la fin de la citation
        while self.out.blocks.len() > from && self.out.blocks.last().is_some_and(|b| b.src.as_deref() == Some("md:quote") && b.runs.is_empty()) {
            self.out.blocks.pop();
        }
        // icône de l'encadré (« 💡 » seul sur sa ligne) : devant le texte
        let lone = |b: &Block| b.runs.iter().map(|r| r.text.chars().count()).sum::<usize>() <= 3;
        if prefix.is_some() && self.out.blocks.len() > from + 1 && lone(&self.out.blocks[from]) && self.out.blocks[from + 1].src.as_deref() == Some("md:quote") {
            let icon = self.out.blocks.remove(from);
            self.out.blocks[from].runs.insert(0, text_run(" "));
            self.out.blocks[from].runs.splice(0..0, icon.runs);
        }
        if let (Some(p), Some(b)) = (prefix, self.out.blocks.get_mut(from)) {
            if b.src.as_deref() == Some("md:quote") {
                b.runs.insert(0, text_run(p));
            }
        }
        self.out.blank();
    }

    fn item(&mut self, id: usize) {
        let dom = self.dom;
        self.out.flush();
        // niveau donné par l'attribut (documents Word) ou par les listes ouvertes
        let level = dom.attr(id, "data-niveau").and_then(|l| l.parse::<usize>().ok());
        let (ordered, start) = match self.out.lists.last_mut() {
            Some(l) => {
                let r = *l;
                l.1 = 1;
                r
            }
            None => (dom.attr(id, "data-ordre").is_some(), 1),
        };
        let depth = level.unwrap_or(self.out.lists.len().saturating_sub(1)).min(8);
        let outer = self.out.item.replace((ordered, depth, start));
        let style = dom.attr(id, "style").unwrap_or("");
        let state = dom.attr(id, "data-checked").or(css(style, "--en-checked"));
        if let Some(s) = state {
            self.out.checkbox(s == "true");
        }
        if self.out.in_cell {
            self.out.item = None;
            self.out.text(" • ");
        }
        let had = self.out.task.is_some();
        self.block(id);
        if had && self.out.task.is_some() {
            self.out.line(Vec::new());
        }
        self.out.item = outer;
    }

    fn link(&mut self, id: usize) {
        let dom = self.dom;
        let href = dom.attr(id, "href").unwrap_or("").trim().to_string();
        let rich = dom.find(id, &|d, n| matches!(d.nodes[n].tag.as_str(), "img" | "en-media" | "div" | "p" | "table" | "ul" | "ol" | "h1" | "h2" | "h3" | "h4")).is_some();
        let text = dom.plain(id);
        if href.is_empty() || href.starts_with('#') || (rich && text.is_empty()) {
            return self.styled(id, |_| {});
        }
        let link = self.hooks.link(&href, &text);
        if rich {
            // carte cliquable : son contenu, et le lien sur tout le texte
            return self.styled(id, |r| r.link = link);
        }
        let Some(link) = link else { return self.styled(id, |_| {}) };
        // un lien = un seul morceau (mise en forme de l'extérieur gardée)
        let text = if text.is_empty() { link.strip_prefix("wiki:").unwrap_or(&link).to_string() } else { text };
        let inner = dom.nodes[id].kids.first().map(|&k| dom.nodes[k].tag.clone()).unwrap_or_default();
        let mut run = Run { text, link: Some(link), ..self.out.style.clone() };
        run.b |= matches!(inner.as_str(), "b" | "strong");
        run.i |= matches!(inner.as_str(), "i" | "em");
        run.font = None;
        self.out.runs.push(run);
    }

    /// Texte d'un bloc de code (retours à la ligne et espaces gardés).
    fn pre_text(&self, id: usize) -> String {
        fn walk(dom: &Dom, id: usize, out: &mut String) {
            let n = &dom.nodes[id];
            if n.tag.is_empty() {
                out.push_str(&n.text.replace('\u{a0}', " "));
                return;
            }
            let block = matches!(n.tag.as_str(), "div" | "p" | "li" | "tr");
            if n.tag == "br" {
                out.push('\n');
                return;
            }
            if block && !out.is_empty() && !out.ends_with('\n') {
                out.push('\n');
            }
            for &k in &n.kids {
                walk(dom, k, out);
            }
            if block && !out.ends_with('\n') {
                out.push('\n');
            }
        }
        let mut out = String::new();
        for &k in &self.dom.nodes[id].kids {
            walk(self.dom, k, &mut out);
        }
        out.replace("\r\n", "\n").replace('\r', "\n")
    }

    fn table(&mut self, id: usize) {
        let dom = self.dom;
        // rangées de ce tableau (pas celles d'un tableau à l'intérieur)
        let mut rows = Vec::new();
        let mut nested = false;
        let mut stack: Vec<usize> = dom.nodes[id].kids.iter().rev().copied().collect();
        while let Some(n) = stack.pop() {
            match dom.nodes[n].tag.as_str() {
                "tr" => {
                    nested |= dom.find_tag(n, "table").is_some();
                    rows.push(n);
                }
                "tbody" | "thead" | "tfoot" => stack.extend(dom.nodes[n].kids.iter().rev()),
                "caption" => self.block(n),
                _ => {}
            }
        }
        let cells = |r: usize| dom.nodes[r].kids.iter().copied().filter(|&c| matches!(dom.nodes[c].tag.as_str(), "td" | "th")).collect::<Vec<_>>();
        let cols = rows.iter().map(|&r| cells(r).len()).max().unwrap_or(0);
        self.out.flush();
        self.out.blank();
        if cols <= 1 || nested {
            // tableau de mise en page : son contenu, l'un sous l'autre
            for r in rows {
                for c in cells(r) {
                    self.block(c);
                }
            }
            return;
        }
        let num = |c: usize, a: &str| dom.attr(c, a).and_then(|v| v.parse::<usize>().ok()).unwrap_or(1).clamp(1, 60);
        let mut out_rows: Vec<Vec<Vec<Run>>> = Vec::new();
        let mut spans: Vec<usize> = Vec::new();
        for r in rows {
            let mut row: Vec<Vec<Run>> = Vec::new();
            for c in cells(r) {
                while spans.get(row.len()).is_some_and(|&s| s > 0) {
                    spans[row.len()] -= 1;
                    row.push(Vec::new());
                }
                let runs = self.cell(c);
                let down = num(c, "rowspan");
                for k in 0..num(c, "colspan") {
                    if spans.len() <= row.len() {
                        spans.resize(row.len() + 1, 0);
                    }
                    spans[row.len()] = down - 1;
                    row.push(if k == 0 { runs.clone() } else { Vec::new() });
                }
            }
            while spans.get(row.len()).is_some_and(|&s| s > 0) {
                spans[row.len()] -= 1;
                row.push(Vec::new());
            }
            if !row.is_empty() {
                out_rows.push(row);
            }
        }
        self.out.blocks.push(Block { kind: Kind::Table, rows: out_rows, header: true, ..Default::default() });
        self.out.blank();
    }

    /// Contenu d'une cellule sur une seule ligne.
    fn cell(&mut self, id: usize) -> Vec<Run> {
        let gap = self.out.gap;
        let saved = std::mem::replace(&mut self.out, Out { in_cell: true, gap, ..Default::default() });
        self.block(id);
        let done = std::mem::replace(&mut self.out, saved);
        let mut runs: Vec<Run> = Vec::new();
        for b in done.blocks {
            if b.runs.is_empty() {
                continue;
            }
            if !runs.is_empty() {
                runs.push(text_run(" "));
            }
            runs.extend(b.runs);
        }
        runs
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Plain;
    impl Hooks for Plain {
        fn media(&mut self, _: &Dom, _: usize, src: &str) -> Media {
            if src.is_empty() { Media::None } else { Media::Image(format!("images/{src}")) }
        }
        fn link(&mut self, href: &str, _: &str) -> Option<String> {
            crate::txt::normalize_link(href)
        }
    }

    fn md(html: &str, gap: bool) -> String {
        let dom = parse(html, false);
        let blocks = convert(&dom, 0, &mut Plain, gap);
        crate::importer::finish(blocks).replace("\r\n", "\n")
    }

    #[test]
    fn page_web() {
        let t = md(
            "<!DOCTYPE html><html><head><title>x</title><style>p{}</style></head><body><h1>Été &amp; hiver</h1>\n<p>Un <b>mot</b> et <em>deux</em>,\n   <a href=\"https://exemple.fr/a?b=1&amp;c=2\">lien</a>.<p>Suite<script>alert('</p>')</script> ici</p>\
             <ul><li>un<li>deux<ul><li>sous</li></ul></li></ul><ol start=3><li>trois</ol><hr><pre><code class=\"language-rust\">fn main() {\n    println!(\"*\");\n}</code></pre><a href=\"javascript:alert(1)\">piège</a></body></html>",
            true,
        );
        assert_eq!(
            t,
            "# Été & hiver\n\nUn **mot** et *deux*, [lien](https://exemple.fr/a?b=1&c=2).\n\nSuite ici\n\n- un\n- deux\n\t- sous\n\n3. trois\n\n---\n\n```rust\nfn main() {\n    println!(\"*\");\n}\n```\n\npiège\n"
        );
    }

    #[test]
    fn tableaux_et_cases() {
        let t = md(
            "<table><tr><th>A</th><th>B</th></tr><tr><td colspan=2>x | y</td></tr><tr><td><p>1</p><p>2</p></td><td><ul><li>a</li><li>b</li></ul></td></tr></table>\
             <ul><li><input type=checkbox checked> fait</li><li><input type=\"checkbox\">à faire<ul><li><input type=checkbox>sous</li></ul></li></ul><blockquote>cité<br>encore</blockquote>",
            false,
        );
        assert_eq!(t, "| A | B |\n| --- | --- |\n| x \\| y |  |\n| 1 2 | • a • b |\n\n- [x] fait\n- [ ] à faire\n\t- [ ] sous\n\n> cité\n> encore\n");
    }

    #[test]
    fn html_abime_ou_piege() {
        // très profond, jamais fermé, balises de trop : pas de débordement ni de lenteur
        let deep = "<div><b>".repeat(50_000) + "fond" + &"</i>".repeat(50_000);
        assert_eq!(md(&deep, true).trim(), "**fond**");
        assert_eq!(md("a < b & c &inconnu; <3 <", true).trim(), "a < b & c &inconnu; <3 <");
        assert_eq!(md("<p title=\"pas fermé", true).trim(), "");
        assert_eq!(md("Prix&nbsp;: 10&nbsp;000&nbsp;€ «&nbsp;oui&nbsp;»", true).trim(), "Prix\u{a0}: 10 000 € «\u{a0}oui\u{a0}»");
        assert_eq!(decode("&#233;&#xE9;&eacute;&Yuml;&yuml;&nbsp;"), "éé\u{e9}&Yuml;ÿ\u{a0}");
    }
}
