//! Documents RTF (WordPad, Word…).
//!
//! Lecture : texte, gras / italique / souligné, couleurs, tailles, polices, alignement,
//! listes, tableaux et liens. Écriture : le document est entièrement réécrit.
//! Un RTF qui contient des images ou des objets est ouvert en lecture seule
//! (ils seraient perdus à l'enregistrement).

use super::*;
use crate::txt::{normalize_link, Align, Block, Kind, Run};

#[derive(Clone, Default)]
struct Chr {
    b: bool,
    i: bool,
    u: bool,
    font: Option<i32>,
    size: Option<i32>,
    color: Option<usize>,
    link: Option<String>,
    /// groupe ignoré (destination inconnue, image…)
    skip: bool,
    /// texte capturé (instruction de champ, puce de liste)
    capture: Option<Capture>,
    uc: usize,
    fonttbl: bool,
    colortbl: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Capture {
    FieldInst,
    ListText,
}

struct Reader<'a> {
    src: &'a [u8],
    pos: usize,
    stack: Vec<Chr>,
    cur: Chr,
    fonts: Vec<(i32, String)>,
    font_name: String,
    deff: i32,
    colors: Vec<Option<String>>,
    color_parts: (u8, u8, u8, bool),
    encoding: &'static encoding_rs::Encoding,
    pending_bytes: Vec<u8>,
    skip_chars: usize,
    // paragraphe en cours
    align: Align,
    kind: Kind,
    intbl: bool,
    runs: Vec<Run>,
    blocks: Vec<Block>,
    // tableau en cours
    table: Vec<Vec<Vec<Run>>>,
    row: Vec<Vec<Run>>,
    cell: Vec<Run>,
    captured: String,
    field_inst: String,
    has_objects: bool,
}

const SKIP_DEST: &[&str] = &[
    "stylesheet", "info", "pict", "object", "header", "headerl", "headerr", "headerf", "footer", "footerl", "footerr",
    "footerf", "footnote", "listtable", "listoverridetable", "rsidtbl", "xmlnstbl", "themedata", "colorschememapping",
    "datastore", "latentstyles", "generator", "mmathPr", "revtbl", "filetbl", "pgdsctbl", "annotation", "atnid",
    "atnauthor", "shp", "shpinst", "nonshppict", "bkmkstart", "bkmkend", "xe", "tc", "pn",
];

fn codepage(n: i32) -> &'static encoding_rs::Encoding {
    use encoding_rs::*;
    match n {
        1250 => WINDOWS_1250,
        1251 => WINDOWS_1251,
        1253 => WINDOWS_1253,
        1254 => WINDOWS_1254,
        1255 => WINDOWS_1255,
        1256 => WINDOWS_1256,
        1257 => WINDOWS_1257,
        1258 => WINDOWS_1258,
        874 => WINDOWS_874,
        932 => SHIFT_JIS,
        936 => GBK,
        949 => EUC_KR,
        950 => BIG5,
        65001 => UTF_8,
        _ => WINDOWS_1252,
    }
}

impl<'a> Reader<'a> {
    fn new(src: &'a [u8]) -> Self {
        Reader {
            src,
            pos: 0,
            stack: Vec::new(),
            cur: Chr { uc: 1, ..Default::default() },
            fonts: Vec::new(),
            font_name: String::new(),
            deff: 0,
            colors: Vec::new(),
            color_parts: (0, 0, 0, false),
            encoding: encoding_rs::WINDOWS_1252,
            pending_bytes: Vec::new(),
            skip_chars: 0,
            align: Align::Left,
            kind: Kind::P,
            intbl: false,
            runs: Vec::new(),
            blocks: Vec::new(),
            table: Vec::new(),
            row: Vec::new(),
            cell: Vec::new(),
            captured: String::new(),
            field_inst: String::new(),
            has_objects: false,
        }
    }

    fn flush_bytes(&mut self) {
        if self.pending_bytes.is_empty() {
            return;
        }
        let bytes = std::mem::take(&mut self.pending_bytes);
        let text = self.encoding.decode_without_bom_handling(&bytes).0.into_owned();
        self.emit_text(&text);
    }

    fn emit_text(&mut self, text: &str) {
        if self.cur.fonttbl {
            self.font_name.push_str(text);
            return;
        }
        if self.cur.skip || self.cur.colortbl {
            return;
        }
        if let Some(_c) = self.cur.capture {
            self.captured.push_str(text);
            return;
        }
        let c = &self.cur;
        let font = c.font.filter(|f| *f != self.deff).and_then(|f| self.fonts.iter().find(|(n, _)| *n == f).map(|(_, s)| s.clone()));
        let size = c.size.map(|hp| ((hp as f64) * 2.0 / 3.0).round() as u32).filter(|px| *px != 16);
        let run = Run {
            text: text.to_string(),
            b: c.b,
            i: c.i,
            u: c.u,
            color: c.color.and_then(|i| self.colors.get(i).cloned().flatten()),
            size,
            font,
            link: c.link.clone(),
        };
        let target = if self.intbl { &mut self.cell } else { &mut self.runs };
        push_run(target, run);
    }

    fn end_paragraph(&mut self) {
        self.flush_bytes();
        if self.intbl {
            if !self.cell.is_empty() {
                push_run(&mut self.cell, plain_run(" "));
            }
            return;
        }
        self.finish_table();
        let runs = std::mem::take(&mut self.runs);
        self.blocks.push(Block { kind: self.kind, align: self.align, runs, ..Default::default() });
        // la puce d'un élément de liste est redonnée au début de chaque paragraphe
        self.kind = Kind::P;
    }

    fn finish_table(&mut self) {
        if !self.row.is_empty() {
            let row = std::mem::take(&mut self.row);
            self.table.push(row);
        }
        if !self.table.is_empty() {
            let rows = std::mem::take(&mut self.table);
            self.blocks.push(Block { kind: Kind::Table, rows, ..Default::default() });
        }
    }

    fn control(&mut self, word: &str, param: Option<i32>) {
        if self.cur.skip {
            // destination ignorée (en-tête, note, image…) : son contenu ne compte pas
            return;
        }
        let on = param != Some(0);
        match word {
            "ansicpg" => self.encoding = codepage(param.unwrap_or(1252)),
            "deff" => self.deff = param.unwrap_or(0),
            "uc" => self.cur.uc = param.unwrap_or(1).max(0) as usize,
            "fonttbl" => self.cur.fonttbl = true,
            "colortbl" => {
                self.cur.colortbl = true;
            }
            "red" => self.color_parts = (param.unwrap_or(0) as u8, self.color_parts.1, self.color_parts.2, true),
            "green" => self.color_parts.1 = param.unwrap_or(0) as u8,
            "blue" => self.color_parts.2 = param.unwrap_or(0) as u8,
            "f" if self.cur.fonttbl => {
                self.commit_font();
                self.fonts.push((param.unwrap_or(0), String::new()));
            }
            "f" => self.cur.font = param,
            "fs" => self.cur.size = param,
            "cf" => self.cur.color = param.map(|p| p.max(0) as usize).filter(|p| *p > 0),
            "b" => self.cur.b = on,
            "i" => self.cur.i = on,
            "ulnone" => self.cur.u = false,
            w if w.starts_with("ul") && !w.starts_with("ulc") => self.cur.u = on,
            "plain" => {
                let keep = (self.cur.link.clone(), self.cur.skip, self.cur.capture, self.cur.uc);
                self.cur = Chr { link: keep.0, skip: keep.1, capture: keep.2, uc: keep.3, ..Default::default() };
            }
            "pard" => {
                self.align = Align::Left;
                self.kind = Kind::P;
                self.intbl = false;
            }
            "qc" => self.align = Align::Center,
            "qr" => self.align = Align::Right,
            "ql" | "qj" => self.align = Align::Left,
            "intbl" => self.intbl = true,
            "par" => self.end_paragraph(),
            "line" => {
                self.flush_bytes();
                if self.intbl {
                    push_run(&mut self.cell, plain_run(" "));
                } else {
                    let runs = std::mem::take(&mut self.runs);
                    self.finish_table();
                    self.blocks.push(Block { kind: self.kind, align: self.align, runs, ..Default::default() });
                }
            }
            "cell" => {
                self.flush_bytes();
                let mut cell = std::mem::take(&mut self.cell);
                if cell.last().is_some_and(|r| r.text == " ") {
                    cell.pop();
                }
                self.row.push(cell);
            }
            "row" => {
                self.flush_bytes();
                let row = std::mem::take(&mut self.row);
                if !row.is_empty() {
                    self.table.push(row);
                }
            }
            "tab" => self.emit_text("\t"),
            "emdash" => self.emit_text("—"),
            "endash" => self.emit_text("–"),
            "bullet" => self.emit_text("•"),
            "lquote" => self.emit_text("‘"),
            "rquote" => self.emit_text("’"),
            "ldblquote" => self.emit_text("“"),
            "rdblquote" => self.emit_text("”"),
            "u" => {
                let n = param.unwrap_or(0);
                let n = if n < 0 { n + 65536 } else { n } as u32;
                self.flush_bytes();
                if let Some(c) = char::from_u32(n) {
                    self.emit_text(&c.to_string());
                }
                self.skip_chars = self.cur.uc;
            }
            "pntext" | "listtext" => {
                self.cur.capture = Some(Capture::ListText);
                self.captured.clear();
            }
            "fldinst" => {
                self.cur.capture = Some(Capture::FieldInst);
                self.captured.clear();
            }
            "fldrslt" => {
                let inst = self.field_inst.trim().to_string();
                if let Some(rest) = inst.strip_prefix("HYPERLINK") {
                    let url = rest.trim().trim_start_matches("\\l").trim().trim_matches('"');
                    self.cur.link = normalize_link(url);
                }
            }
            "pict" | "object" | "shp" => {
                self.has_objects = true;
                self.cur.skip = true;
            }
            w if SKIP_DEST.contains(&w) => self.cur.skip = true,
            _ => {}
        }
    }

    /// Nom de la police en cours de lecture dans la table des polices.
    fn commit_font(&mut self) {
        if !self.font_name.is_empty() {
            let name = self.font_name.trim().trim_end_matches(';').trim().to_string();
            if let Some(f) = self.fonts.last_mut() {
                if f.1.is_empty() {
                    f.1 = name;
                }
            }
            self.font_name.clear();
        }
    }

    fn close_group(&mut self) {
        self.flush_bytes();
        if self.cur.fonttbl {
            self.commit_font();
        }
        match self.cur.capture {
            Some(Capture::FieldInst) if self.stack.last().is_none_or(|s| s.capture != Some(Capture::FieldInst)) => {
                self.field_inst = std::mem::take(&mut self.captured);
            }
            Some(Capture::ListText) if self.stack.last().is_none_or(|s| s.capture != Some(Capture::ListText)) => {
                let t = std::mem::take(&mut self.captured);
                self.kind = if t.chars().any(|c| c.is_ascii_digit() || c.is_ascii_alphabetic()) { Kind::Ol } else { Kind::Ul };
            }
            _ => {}
        }
        self.cur = self.stack.pop().unwrap_or_default();
    }

    fn run(mut self) -> Opened {
        let src = self.src;
        while self.pos < src.len() {
            let c = src[self.pos];
            match c {
                b'{' => {
                    self.flush_bytes();
                    self.stack.push(self.cur.clone());
                    self.pos += 1;
                }
                b'}' => {
                    self.close_group();
                    self.pos += 1;
                }
                b'\\' => {
                    self.pos += 1;
                    let Some(&n) = src.get(self.pos) else { break };
                    if n.is_ascii_alphabetic() {
                        let start = self.pos;
                        while self.pos < src.len() && src[self.pos].is_ascii_alphabetic() {
                            self.pos += 1;
                        }
                        let word = std::str::from_utf8(&src[start..self.pos]).unwrap_or("").to_string();
                        let pstart = self.pos;
                        if self.pos < src.len() && src[self.pos] == b'-' {
                            self.pos += 1;
                        }
                        while self.pos < src.len() && src[self.pos].is_ascii_digit() {
                            self.pos += 1;
                        }
                        let param = std::str::from_utf8(&src[pstart..self.pos]).ok().and_then(|p| p.parse::<i32>().ok());
                        if self.pos < src.len() && src[self.pos] == b' ' {
                            self.pos += 1;
                        }
                        if word != "u" {
                            self.flush_bytes();
                        }
                        // le caractère de remplacement d'un \u n'est jamais un mot de contrôle
                        self.skip_chars = 0;
                        self.control(&word, param);
                    } else {
                        self.pos += 1;
                        if n != b'\'' {
                            self.flush_bytes();
                        }
                        match n {
                            b'\'' => {
                                let hex = src.get(self.pos..self.pos + 2).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok());
                                self.pos += 2;
                                if self.skip_chars > 0 {
                                    self.skip_chars -= 1;
                                } else if let Some(b) = hex {
                                    if self.cur.colortbl || self.cur.skip {
                                        continue;
                                    }
                                    self.pending_bytes.push(b);
                                }
                            }
                            b'*' => {
                                // destination facultative : ignorée sauf les champs (liens)
                                let rest = &src[self.pos..];
                                let rest = rest.strip_prefix(b" ").unwrap_or(rest);
                                if !rest.starts_with(b"\\fldinst") {
                                    self.cur.skip = true;
                                }
                            }
                            b'~' => self.emit_text(" "),
                            b'_' => self.emit_text("-"),
                            b'-' => {}
                            b'\\' | b'{' | b'}' => self.emit_text(&(n as char).to_string()),
                            b'\r' | b'\n' => self.end_paragraph(),
                            _ => {}
                        }
                    }
                }
                b'\r' | b'\n' => self.pos += 1,
                _ => {
                    // texte : jusqu'au prochain caractère spécial
                    let start = self.pos;
                    while self.pos < src.len() && !matches!(src[self.pos], b'{' | b'}' | b'\\' | b'\r' | b'\n') {
                        self.pos += 1;
                    }
                    let mut bytes = &src[start..self.pos];
                    if self.cur.colortbl {
                        for &b in bytes {
                            if b == b';' {
                                let (r, g, bl, set) = self.color_parts;
                                self.colors.push(set.then(|| format!("#{r:02x}{g:02x}{bl:02x}")));
                                self.color_parts = (0, 0, 0, false);
                            }
                        }
                        continue;
                    }
                    while self.skip_chars > 0 && !bytes.is_empty() {
                        bytes = &bytes[1..];
                        self.skip_chars -= 1;
                    }
                    self.pending_bytes.extend_from_slice(bytes);
                }
            }
        }
        self.flush_bytes();
        if !self.runs.is_empty() {
            self.end_paragraph();
        }
        self.finish_table();
        let readonly = self.has_objects;
        Opened {
            blocks: self.blocks,
            readonly,
            notice: readonly.then(|| {
                "Ce document RTF contient des images ou des objets que Notes ne sait pas réécrire : il est ouvert en lecture seule.".to_string()
            }),
        }
    }
}

pub fn read(bytes: &[u8]) -> Result<Opened, String> {
    if !bytes.starts_with(b"{\\rtf") {
        return Err("ce n'est pas un document RTF".into());
    }
    Ok(Reader::new(bytes).run())
}

/* ------------------------------ écriture ------------------------------ */

fn esc_rtf(text: &str) -> String {
    let mut out = String::new();
    for c in text.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '{' => out.push_str("\\{"),
            '}' => out.push_str("\\}"),
            '\t' => out.push_str("\\tab "),
            c if (c as u32) < 0x20 => {}
            c if (c as u32) < 0x80 => out.push(c),
            c => {
                let mut buf = [0u16; 2];
                for u in c.encode_utf16(&mut buf) {
                    out.push_str(&format!("\\u{}?", *u as i16));
                }
            }
        }
    }
    out
}

struct Tables {
    fonts: Vec<String>,
    colors: Vec<String>,
}

impl Tables {
    fn font(&mut self, f: &str) -> usize {
        match self.fonts.iter().position(|x| x == f) {
            Some(i) => i,
            None => {
                self.fonts.push(f.to_string());
                self.fonts.len() - 1
            }
        }
    }
    fn color(&mut self, c: &str) -> usize {
        match self.colors.iter().position(|x| x == c) {
            Some(i) => i + 1,
            None => {
                self.colors.push(c.to_string());
                self.colors.len()
            }
        }
    }
}

fn runs_rtf(t: &mut Tables, runs: &[Run]) -> String {
    let mut out = String::new();
    let mut i = 0;
    while i < runs.len() {
        let r = &runs[i];
        if let Some(link) = &r.link {
            let mut j = i;
            while j < runs.len() && runs[j].link.as_ref() == Some(link) {
                j += 1;
            }
            let inner = runs[i..j].iter().map(|r| Run { link: None, ..r.clone() }).collect::<Vec<_>>();
            out.push_str(&format!(
                "{{\\field{{\\*\\fldinst{{HYPERLINK \"{}\"}}}}{{\\fldrslt{{{}}}}}}}",
                esc_rtf(link),
                runs_rtf(t, &inner)
            ));
            i = j;
            continue;
        }
        let mut props = String::new();
        if r.b {
            props.push_str("\\b");
        }
        if r.i {
            props.push_str("\\i");
        }
        if r.u {
            props.push_str("\\ul");
        }
        if let Some(c) = &r.color {
            props.push_str(&format!("\\cf{}", t.color(c)));
        }
        if let Some(s) = r.size {
            props.push_str(&format!("\\fs{}", ((s as f64) * 1.5).round() as u32));
        }
        if let Some(f) = &r.font {
            props.push_str(&format!("\\f{}", t.font(f)));
        }
        if props.is_empty() {
            out.push_str(&esc_rtf(&r.text));
        } else {
            out.push_str(&format!("{{{props} {}}}", esc_rtf(&r.text)));
        }
        i += 1;
    }
    out
}

pub fn write(blocks: &[Block]) -> Vec<u8> {
    let mut t = Tables { fonts: vec!["Calibri".into()], colors: Vec::new() };
    let mut body = String::new();
    let mut number = 0;
    for b in blocks.iter().filter(|b| !b.lock) {
        let align = match b.align {
            Align::Left => "",
            Align::Center => "\\qc",
            Align::Right => "\\qr",
        };
        match b.kind {
            Kind::Table => {
                let cols = b.rows.first().map(Vec::len).unwrap_or(1).max(1);
                let w = 9000 / cols;
                for row in &b.rows {
                    body.push_str("\\trowd\\trgaph108");
                    for c in 0..cols {
                        body.push_str(&format!("\\clbrdrt\\brdrs\\brdrw10\\clbrdrl\\brdrs\\brdrw10\\clbrdrb\\brdrs\\brdrw10\\clbrdrr\\brdrs\\brdrw10\\cellx{}", w * (c + 1)));
                    }
                    body.push('\n');
                    for cell in row {
                        body.push_str(&format!("\\pard\\intbl {}\\cell\n", runs_rtf(&mut t, cell)));
                    }
                    body.push_str("\\row\n");
                }
                body.push_str("\\pard\n");
                number = 0;
            }
            Kind::Ul => {
                body.push_str(&format!(
                    "\\pard{align}\\fi-360\\li720\\sa60{{\\pntext\\f0 \\bullet\\tab}}{{\\*\\pn\\pnlvlblt\\pnf0\\pnindent360{{\\pntxtb\\bullet}}}}{}\\par\n",
                    runs_rtf(&mut t, &b.runs)
                ));
                number = 0;
            }
            Kind::Ol => {
                number += 1;
                body.push_str(&format!(
                    "\\pard{align}\\fi-360\\li720\\sa60{{\\pntext\\f0 {number}.\\tab}}{{\\*\\pn\\pnlvlbody\\pnf0\\pnindent360\\pnstart1\\pndec{{\\pntxta.}}}}{}\\par\n",
                    runs_rtf(&mut t, &b.runs)
                ));
            }
            // tâches et images : déjà changées en lignes de texte par `txt::for_office`
            Kind::P | Kind::Task | Kind::Img => {
                body.push_str(&format!("\\pard{align}\\sa120 {}\\par\n", runs_rtf(&mut t, &b.runs)));
                number = 0;
            }
        }
    }
    let fonts: String = t.fonts.iter().enumerate().map(|(i, f)| format!("{{\\f{i}\\fnil {};}}", esc_rtf(f))).collect();
    let colors: String = t
        .colors
        .iter()
        .map(|c| {
            let v = u32::from_str_radix(c.trim_start_matches('#'), 16).unwrap_or(0);
            format!("\\red{}\\green{}\\blue{};", v >> 16 & 255, v >> 8 & 255, v & 255)
        })
        .collect();
    format!("{{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1{{\\fonttbl{fonts}}}\n{{\\colortbl ;{colors}}}\n\\viewkind4\\fs24\n{body}}}\n").into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lecture_wordpad() {
        let rtf = br#"{\rtf1\ansi\ansicpg1252\deff0\nouicompat{\fonttbl{\f0\fnil\fcharset0 Calibri;}{\f1\fnil Arial;}}
{\colortbl ;\red255\green0\blue0;}
{\*\generator Riched20 10.0.19041}\viewkind4\uc1
\pard\sa200\sl276\slmult1\qc\b\f0\fs44\lang12 Titre\b0\par
\pard\fs24 Caf\'e9 \i pench\'e9\i0  et \cf1 rouge\cf0  \u8364?uro {\f1 arial}\par
{\pntext\f0 1.\tab}{\*\pn\pnlvlbody\pnf0\pnindent0\pnstart1\pndec{\pntxta.}}
\fi-360\li720 premier\par
{\field{\*\fldinst{HYPERLINK "https://exemple.fr"}}{\fldrslt{\ul\cf1 le site}}}\par
\trowd\cellx1000\cellx2000 \pard\intbl a\cell b\cell\row
\pard fin\par
}"#;
        let o = read(rtf).unwrap();
        let b = &o.blocks;
        assert_eq!(b[0].align, Align::Center);
        assert_eq!(b[0].runs[0], Run { text: "Titre".into(), b: true, size: Some(29), ..Default::default() });
        assert_eq!(runs_text(&b[1].runs), "Café penché et rouge €uro arial");
        assert!(b[1].runs[1].i);
        assert_eq!(b[1].runs[3].color.as_deref(), Some("#ff0000"));
        assert_eq!(b[1].runs.last().unwrap().font.as_deref(), Some("Arial"));
        assert_eq!(b[2].kind, Kind::Ol);
        assert_eq!(b[3].runs[0].link.as_deref(), Some("https://exemple.fr"));
        assert_eq!(b[4].kind, Kind::Table);
        assert_eq!(b[4].rows.len(), 1);
        assert_eq!(runs_text(&b[4].rows[0][1]), "b");
        assert_eq!(runs_text(&b[5].runs), "fin");
        assert!(!o.readonly);
    }

    #[test]
    fn aller_retour_rtf() {
        let blocks = vec![
            Block { align: Align::Right, runs: vec![Run { text: "Gras {x} \\ é€".into(), b: true, size: Some(24), font: Some("Georgia".into()), color: Some("#123456".into()), ..Default::default() }], ..Default::default() },
            Block { kind: Kind::Ul, runs: vec![plain_run("puce")], ..Default::default() },
            Block { kind: Kind::Ol, runs: vec![plain_run("un"), Run { text: " lien".into(), link: Some("https://exemple.fr/".into()), ..Default::default() }], ..Default::default() },
            Block { kind: Kind::Table, rows: vec![vec![vec![plain_run("a")], vec![plain_run("b")]], vec![vec![], vec![plain_run("d")]]], ..Default::default() },
            Block { runs: vec![plain_run("a\tb")], ..Default::default() },
        ];
        let out = write(&blocks);
        let again = read(&out).unwrap();
        assert_eq!(again.blocks.len(), blocks.len());
        assert_eq!(again.blocks[0], blocks[0]);
        assert_eq!(again.blocks[1].kind, Kind::Ul);
        assert_eq!(again.blocks[2].kind, Kind::Ol);
        assert_eq!(again.blocks[2].runs[1].link.as_deref(), Some("https://exemple.fr/"));
        assert_eq!(again.blocks[3].rows, blocks[3].rows);
        assert_eq!(again.blocks[4], blocks[4]);
    }
}
