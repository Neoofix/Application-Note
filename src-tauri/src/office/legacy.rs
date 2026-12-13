//! Anciens formats Office (97-2003) : lecture seule du contenu.
//! « Enregistrer » crée ensuite une copie moderne (.docx, .xlsx) ; l'ancien fichier n'est pas modifié.

use std::io::{Cursor, Read};

use super::*;
use crate::txt::{Block, Kind};

/* ------------------------------- .doc ------------------------------- */

fn u16_at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(i..i + 2)?.try_into().ok()?))
}

fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?))
}

/// Texte principal d'un document Word 97-2003 (table des morceaux du format binaire).
fn doc_text(bytes: &[u8]) -> Result<String, String> {
    let bad = || "ce document Word est abîmé ou dans un format trop ancien".to_string();
    let mut cf = cfb::CompoundFile::open(Cursor::new(bytes)).map_err(|_| bad())?;
    let mut word = Vec::new();
    cf.open_stream("/WordDocument").map_err(|_| bad())?.read_to_end(&mut word).map_err(|_| bad())?;
    if u16_at(&word, 0) != Some(0xA5EC) {
        return Err(bad());
    }
    let flags = u16_at(&word, 0x0A).ok_or_else(bad)?;
    if flags & 0x0100 != 0 {
        return Err("ce document est protégé par un mot de passe".into());
    }
    let table_name = if flags & 0x0200 != 0 { "/1Table" } else { "/0Table" };
    let mut table = Vec::new();
    cf.open_stream(table_name).map_err(|_| bad())?.read_to_end(&mut table).map_err(|_| bad())?;

    // FibBase (32 octets), puis fibRgW, fibRgLw et fibRgFcLcb de tailles variables
    let csw = u16_at(&word, 32).ok_or_else(bad)? as usize;
    let rg_lw = 34 + csw * 2 + 2;
    let cslw = u16_at(&word, 34 + csw * 2).ok_or_else(bad)? as usize;
    let ccp_text = u32_at(&word, rg_lw + 12).ok_or_else(bad)? as usize;
    let rg_fc = rg_lw + cslw * 4 + 2;
    let fc_clx = u32_at(&word, rg_fc + 33 * 8).ok_or_else(bad)? as usize;
    let lcb_clx = u32_at(&word, rg_fc + 33 * 8 + 4).ok_or_else(bad)? as usize;
    let clx = table.get(fc_clx..fc_clx + lcb_clx).ok_or_else(bad)?;

    let mut i = 0;
    let mut text = String::new();
    while i < clx.len() {
        match clx[i] {
            1 => {
                let cb = u16_at(clx, i + 1).ok_or_else(bad)? as usize;
                i += 3 + cb;
            }
            2 => {
                let lcb = u32_at(clx, i + 1).ok_or_else(bad)? as usize;
                let plc = clx.get(i + 5..i + 5 + lcb).ok_or_else(bad)?;
                let n = lcb.saturating_sub(4) / 12;
                for k in 0..n {
                    let cp_start = u32_at(plc, k * 4).ok_or_else(bad)? as usize;
                    let cp_end = u32_at(plc, (k + 1) * 4).ok_or_else(bad)? as usize;
                    let pcd = (n + 1) * 4 + k * 8;
                    let fc = u32_at(plc, pcd + 2).ok_or_else(bad)?;
                    let count = cp_end.saturating_sub(cp_start).min(ccp_text.saturating_sub(text.chars().count()));
                    if count == 0 {
                        continue;
                    }
                    if fc & 0x4000_0000 != 0 {
                        let off = ((fc & 0x3FFF_FFFF) / 2) as usize;
                        let raw = word.get(off..off + count).ok_or_else(bad)?;
                        text.push_str(&encoding_rs::WINDOWS_1252.decode_without_bom_handling(raw).0);
                    } else {
                        let off = fc as usize;
                        let raw = word.get(off..off + count * 2).ok_or_else(bad)?;
                        let units: Vec<u16> = raw.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                        text.push_str(&String::from_utf16_lossy(&units));
                    }
                }
                break;
            }
            _ => return Err(bad()),
        }
    }
    Ok(text)
}

/// Découpe le texte brut d'un .doc en paragraphes et tableaux.
fn doc_blocks(text: &str) -> Vec<Block> {
    let mut blocks = Vec::new();
    let mut para = String::new();
    // tableau : rangées terminées, cellules de la rangée en cours
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut cells: Vec<String> = Vec::new();
    let mut cols: Option<usize> = None;
    let mut prev_cell_mark = false;
    // champs : 0x13 début (instruction cachée), 0x14 résultat, 0x15 fin
    let mut fields: Vec<bool> = Vec::new();

    let flush_table = |rows: &mut Vec<Vec<String>>, blocks: &mut Vec<Block>| {
        if !rows.is_empty() {
            let rows = std::mem::take(rows);
            let n = rows.iter().map(Vec::len).max().unwrap_or(1);
            blocks.push(Block {
                kind: Kind::Table,
                rows: rows.into_iter().map(|mut r| {
                    r.resize(n, String::new());
                    r.into_iter().map(|c| if c.is_empty() { vec![] } else { vec![plain_run(c.trim())] }).collect()
                }).collect(),
                ..Default::default()
            });
        }
    };

    for c in text.chars() {
        match c {
            '\u{13}' => {
                fields.push(false);
                continue;
            }
            '\u{14}' => {
                if let Some(f) = fields.last_mut() {
                    *f = true;
                }
                continue;
            }
            '\u{15}' => {
                fields.pop();
                continue;
            }
            _ => {}
        }
        if fields.last() == Some(&false) {
            continue;
        }
        match c {
            '\u{7}' => {
                let row_end = para.is_empty()
                    && prev_cell_mark
                    && match cols {
                        None => true,
                        Some(n) => cells.len() >= n,
                    };
                if row_end {
                    cols.get_or_insert(cells.len());
                    rows.push(std::mem::take(&mut cells));
                } else {
                    cells.push(std::mem::take(&mut para));
                }
                prev_cell_mark = !row_end;
                continue;
            }
            '\r' | '\u{b}' | '\u{c}' | '\u{e}' => {
                if !cells.is_empty() {
                    // paragraphe à l'intérieur d'une cellule
                    if !para.is_empty() {
                        para.push(' ');
                    }
                } else {
                    flush_table(&mut rows, &mut blocks);
                    cols = None;
                    let t = std::mem::take(&mut para);
                    blocks.push(Block { runs: if t.is_empty() { vec![] } else { vec![plain_run(&t)] }, ..Default::default() });
                }
            }
            '\u{1e}' => para.push('-'),
            '\t' => para.push('\t'),
            c if (c as u32) < 0x20 => {}
            c => para.push(c),
        }
        prev_cell_mark = false;
    }
    flush_table(&mut rows, &mut blocks);
    if !para.is_empty() {
        blocks.push(Block { runs: vec![plain_run(&para)], ..Default::default() });
    }
    // dernière ligne vide ajoutée par Word
    while blocks.last().is_some_and(|b| b.kind != Kind::Table && b.runs.is_empty()) {
        blocks.pop();
    }
    blocks
}

pub fn read_doc(bytes: &[u8]) -> Result<Opened, String> {
    let text = doc_text(bytes)?;
    Ok(Opened {
        blocks: doc_blocks(&text),
        readonly: false,
        notice: Some(
            "Ancien document Word (.doc) : Notes en a récupéré le texte, sans la mise en forme ni les images. \
             « Enregistrer » crée une copie au format .docx ; le fichier .doc n'est pas modifié."
                .into(),
        ),
    })
}

/* ------------------------------- .xls ------------------------------- */

pub fn read_xls(bytes: &[u8]) -> Result<Opened, String> {
    use calamine::{Data, Reader, SheetVisible};
    let mut wb = calamine::open_workbook_auto_from_rs(Cursor::new(bytes.to_vec()))
        .map_err(|e| format!("classeur illisible : {e}"))?;
    let sheets: Vec<String> = wb
        .sheets_metadata()
        .iter()
        .filter(|s| s.visible == SheetVisible::Visible && s.typ == calamine::SheetType::WorkSheet)
        .map(|s| s.name.clone())
        .collect();
    let mut blocks = Vec::new();
    for name in sheets {
        let Ok(range) = wb.worksheet_range(&name) else { continue };
        let (r0, c0) = range.start().unwrap_or((0, 0));
        let (r1, c1) = range.end().unwrap_or((0, 0));
        let rows = (r1 + 1).min(3000) as usize;
        let cols = (c1 + 1).min(100) as usize;
        let mut grid = vec![vec![String::new(); cols]; rows];
        for (r, row) in range.rows().enumerate() {
            for (c, v) in row.iter().enumerate() {
                let (ar, ac) = (r0 as usize + r, c0 as usize + c);
                if ar >= rows || ac >= cols {
                    continue;
                }
                grid[ar][ac] = match v {
                    Data::Empty => String::new(),
                    Data::String(s) => s.replace(['\r', '\n'], " "),
                    Data::Int(i) => i.to_string(),
                    Data::Float(f) => fmt_number(*f),
                    Data::Bool(b) => if *b { "VRAI" } else { "FAUX" }.into(),
                    Data::DateTime(d) => {
                        let v = d.as_f64();
                        if d.is_datetime() {
                            fmt_value(v, NumKind::Date { time: v.fract() > 0.0 })
                        } else {
                            fmt_value(v, NumKind::Time)
                        }
                    }
                    Data::DateTimeIso(s) | Data::DurationIso(s) => s.clone(),
                    Data::Error(e) => format!("{e}"),
                };
            }
        }
        if !blocks.is_empty() {
            blocks.push(Block::default());
        }
        blocks.push(Block { runs: vec![crate::txt::Run { text: name.clone(), b: true, size: Some(20), ..Default::default() }], ..Default::default() });
        blocks.push(Block {
            kind: Kind::Table,
            rows: grid.into_iter().map(|r| r.into_iter().map(|t| if t.is_empty() { vec![] } else { vec![plain_run(&t)] }).collect()).collect(),
            ..Default::default()
        });
    }
    if blocks.is_empty() {
        return Err("ce classeur ne contient aucune feuille lisible".into());
    }
    Ok(Opened {
        blocks,
        readonly: false,
        notice: Some(
            "Ancien classeur Excel (.xls) : Notes en a récupéré les valeurs, sans les formules ni la mise en forme. \
             « Enregistrer » crée une copie au format .xlsx ; le fichier .xls n'est pas modifié."
                .into(),
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::txt::Kind;

    #[test]
    fn texte_doc() {
        let t = "Titre\r\u{13} HYPERLINK \"x\" \u{14}lien\u{15} ici\r\u{1}\ra\u{7}b\u{7}\u{7}c\u{7}\u{7}\u{7}fin\r\r";
        let b = doc_blocks(t);
        let texts: Vec<String> = b.iter().map(|b| runs_text(&b.runs)).collect();
        assert_eq!(texts[0], "Titre");
        assert_eq!(texts[1], "lien ici");
        assert_eq!(texts[2], "");
        assert_eq!(b[3].kind, Kind::Table);
        assert_eq!(b[3].rows.len(), 2);
        assert_eq!(runs_text(&b[3].rows[0][1]), "b");
        assert_eq!(runs_text(&b[3].rows[1][0]), "c");
        assert!(b[3].rows[1][1].is_empty());
        assert_eq!(texts[4], "fin");
        assert_eq!(b.len(), 5);
    }
}
