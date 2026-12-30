//! Extensions : des dossiers avec un `manifest.json` et un fichier JavaScript,
//! rangés dans `extensions/` du dossier de l'appli (un peu comme VS Code).
//!
//! Le Rust liste, vérifie, installe, met à jour et supprime les extensions ;
//! le code de l'extension est exécuté par l'interface (`src/extensions.js`),
//! qui lui donne l'objet `notes` (commandes, modèles de projet, extraits de code…).
//!
//! Sécurité : le manifeste est vérifié (identifiant, nom, version, fichier principal
//! dans le dossier de l'extension), les archives .zip sont décompressées sans jamais
//! écrire hors du dossier prévu (« zip slip »), et les identifiants `neoofix.*` sont
//! réservés aux extensions officielles livrées avec Notes.

use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

/// Version de Notes, comparée à `engines.notes` du manifeste.
pub const NOTES_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Guide « Écrire une extension » (affiché dans Paramètres › Extensions).
pub const GUIDE: &str = include_str!("../extensions/GUIDE.md");

/// Fichiers d'une extension officielle : (nom, contenu).
type Files = &'static [(&'static str, &'static str)];

/// Extensions officielles livrées avec Notes : (identifiant, fichiers).
/// Elles sont mises à jour automatiquement quand Notes en livre une version plus récente.
pub const OFFICIAL: &[(&str, Files)] = &[
    (
        "neoofix.claude",
        &[
            ("manifest.json", include_str!("../extensions/claude/manifest.json")),
            ("extension.js", include_str!("../extensions/claude/extension.js")),
            ("README.md", include_str!("../extensions/claude/README.md")),
            ("icon.svg", include_str!("../extensions/claude/icon.svg")),
        ],
    ),
    (
        "neoofix.journal",
        &[
            ("manifest.json", include_str!("../extensions/journal/manifest.json")),
            ("extension.js", include_str!("../extensions/journal/extension.js")),
            ("README.md", include_str!("../extensions/journal/README.md")),
            ("icon.svg", include_str!("../extensions/journal/icon.svg")),
        ],
    ),
    (
        "neoofix.cotecote",
        &[
            ("manifest.json", include_str!("../extensions/cotecote/manifest.json")),
            ("extension.js", include_str!("../extensions/cotecote/extension.js")),
            ("README.md", include_str!("../extensions/cotecote/README.md")),
            ("icon.svg", include_str!("../extensions/cotecote/icon.svg")),
        ],
    ),
    (
        "neoofix.eclair",
        &[
            ("manifest.json", include_str!("../extensions/eclair/manifest.json")),
            ("extension.js", include_str!("../extensions/eclair/extension.js")),
            ("README.md", include_str!("../extensions/eclair/README.md")),
            ("icon.svg", include_str!("../extensions/eclair/icon.svg")),
        ],
    ),
    (
        "neoofix.calendrier",
        &[
            ("manifest.json", include_str!("../extensions/calendrier/manifest.json")),
            ("extension.js", include_str!("../extensions/calendrier/extension.js")),
            ("README.md", include_str!("../extensions/calendrier/README.md")),
            ("icon.svg", include_str!("../extensions/calendrier/icon.svg")),
        ],
    ),
    (
        "neoofix.cours",
        &[
            ("manifest.json", include_str!("../extensions/cours/manifest.json")),
            ("extension.js", include_str!("../extensions/cours/extension.js")),
            ("README.md", include_str!("../extensions/cours/README.md")),
            ("icon.svg", include_str!("../extensions/cours/icon.svg")),
        ],
    ),
    (
        "neoofix.sable",
        &[
            ("manifest.json", include_str!("../extensions/sable/manifest.json")),
            ("extension.js", include_str!("../extensions/sable/extension.js")),
            ("README.md", include_str!("../extensions/sable/README.md")),
            ("icon.svg", include_str!("../extensions/sable/icon.svg")),
        ],
    ),
    (
        "neoofix.fiches",
        &[
            ("manifest.json", include_str!("../extensions/fiches/manifest.json")),
            ("extension.js", include_str!("../extensions/fiches/extension.js")),
            ("README.md", include_str!("../extensions/fiches/README.md")),
            ("icon.svg", include_str!("../extensions/fiches/icon.svg")),
        ],
    ),
    (
        "neoofix.agenda",
        &[
            ("manifest.json", include_str!("../extensions/agenda/manifest.json")),
            ("extension.js", include_str!("../extensions/agenda/extension.js")),
            ("README.md", include_str!("../extensions/agenda/README.md")),
            ("icon.svg", include_str!("../extensions/agenda/icon.svg")),
        ],
    ),
    (
        "neoofix.moyennes",
        &[
            ("manifest.json", include_str!("../extensions/moyennes/manifest.json")),
            ("extension.js", include_str!("../extensions/moyennes/extension.js")),
            ("README.md", include_str!("../extensions/moyennes/README.md")),
            ("icon.svg", include_str!("../extensions/moyennes/icon.svg")),
        ],
    ),
    (
        "neoofix.excalidraw",
        &[
            ("manifest.json", include_str!("../extensions/excalidraw/manifest.json")),
            ("extension.js", include_str!("../extensions/excalidraw/extension.js")),
            ("README.md", include_str!("../extensions/excalidraw/README.md")),
            ("icon.svg", include_str!("../extensions/excalidraw/icon.svg")),
        ],
    ),
    (
        "neoofix.drawio",
        &[
            ("manifest.json", include_str!("../extensions/drawio/manifest.json")),
            ("extension.js", include_str!("../extensions/drawio/extension.js")),
            ("README.md", include_str!("../extensions/drawio/README.md")),
            ("icon.svg", include_str!("../extensions/drawio/icon.svg")),
        ],
    ),
    (
        "neoofix.minecraft",
        &[
            ("manifest.json", include_str!("../extensions/minecraft/manifest.json")),
            ("extension.js", include_str!("../extensions/minecraft/extension.js")),
            ("README.md", include_str!("../extensions/minecraft/README.md")),
            ("icon.svg", include_str!("../extensions/minecraft/icon.svg")),
        ],
    ),
    (
        "neoofix.ocr",
        &[
            ("manifest.json", include_str!("../extensions/ocr/manifest.json")),
            ("extension.js", include_str!("../extensions/ocr/extension.js")),
            ("README.md", include_str!("../extensions/ocr/README.md")),
            ("icon.svg", include_str!("../extensions/ocr/icon.svg")),
        ],
    ),
    (
        "neoofix.pomodoro",
        &[
            ("manifest.json", include_str!("../extensions/pomodoro/manifest.json")),
            ("extension.js", include_str!("../extensions/pomodoro/extension.js")),
            ("README.md", include_str!("../extensions/pomodoro/README.md")),
            ("icon.svg", include_str!("../extensions/pomodoro/icon.svg")),
        ],
    ),
    (
        "neoofix.statistiques",
        &[
            ("manifest.json", include_str!("../extensions/statistiques/manifest.json")),
            ("extension.js", include_str!("../extensions/statistiques/extension.js")),
            ("README.md", include_str!("../extensions/statistiques/README.md")),
            ("icon.svg", include_str!("../extensions/statistiques/icon.svg")),
        ],
    ),
    (
        "neoofix.themes",
        &[
            ("manifest.json", include_str!("../extensions/themes/manifest.json")),
            ("extension.js", include_str!("../extensions/themes/extension.js")),
            ("README.md", include_str!("../extensions/themes/README.md")),
            ("icon.svg", include_str!("../extensions/themes/icon.svg")),
        ],
    ),
    (
        "neoofix.web",
        &[
            ("manifest.json", include_str!("../extensions/web/manifest.json")),
            ("extension.js", include_str!("../extensions/web/extension.js")),
            ("README.md", include_str!("../extensions/web/README.md")),
            ("icon.svg", include_str!("../extensions/web/icon.svg")),
        ],
    ),
    (
        "neoofix.transparence",
        &[
            ("manifest.json", include_str!("../extensions/transparence/manifest.json")),
            ("extension.js", include_str!("../extensions/transparence/extension.js")),
            ("README.md", include_str!("../extensions/transparence/README.md")),
            ("icon.svg", include_str!("../extensions/transparence/icon.svg")),
        ],
    ),
];

/// Extensions officielles devenues une fonction de base : retirées au lancement. Leurs réglages restent dans
/// `.donnees.json` jusqu'à ce que l'interface les ait repris (`neoofix.telephone` : partage.js).
const RETIRED: &[&str] = &["neoofix.telephone"];

/// Les identifiants qui commencent ainsi sont réservés aux extensions officielles.
const RESERVED_PREFIX: &str = "neoofix.";
/// Fichier (dans le dossier des extensions) où sont gardés les réglages et données des extensions.
const DATA_FILE: &str = ".donnees.json";

const MAX_MANIFEST: u64 = 256 * 1024;
const MAX_CODE: u64 = 4 * 1024 * 1024;
const MAX_README: u64 = 256 * 1024;
const MAX_ICON: u64 = 256 * 1024;
const MAX_DATA: usize = 1024 * 1024;
const MAX_SETTINGS: usize = 60;
/// Archives .zip : nombre de fichiers et taille décompressée maximum.
const ZIP_MAX_ENTRIES: usize = 4000;
const ZIP_MAX_FILE: u64 = 32 * 1024 * 1024;
const ZIP_MAX_TOTAL: u64 = 96 * 1024 * 1024;

/// Réglage déclaré dans `contributes.settings` (affiché dans la page de l'extension).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Setting {
    pub id: String,
    /// "boolean" (case à cocher), "string" (texte), "number" (nombre), "choice" (liste) ou "hotkey" (raccourci partout).
    #[serde(rename = "type")]
    pub kind: String,
    pub label: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub description: String,
    pub default: Value,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<Choice>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step: Option<f64>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub placeholder: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Choice {
    pub value: String,
    pub label: String,
}

/// Manifeste vérifié.
#[derive(Clone, Debug, Default)]
struct Manifest {
    id: String,
    name: String,
    version: String,
    author: String,
    description: String,
    main: String,
    icon: Option<String>,
    homepage: Option<String>,
    engine: Option<String>,
    settings: Vec<Setting>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Ext {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    /// Dossier de l'extension (vide pour une extension du catalogue pas encore installée).
    pub path: String,
    /// Fichier principal, relatif au dossier (extension.js par défaut).
    pub main: String,
    /// Code JavaScript de l'extension.
    pub code: String,
    pub official: bool,
    /// Problème trouvé (manifeste invalide, fichier manquant, Notes trop ancienne…) : l'extension n'est pas chargée.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// README.md (affiché dans la page de détails).
    pub readme: String,
    /// Icône en `data:` URL (fichier `icon` du manifeste).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub homepage: Option<String>,
    /// Version minimale de Notes demandée (`engines.notes`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engine: Option<String>,
    pub settings: Vec<Setting>,
    /// Ancienne version, si l'extension officielle vient d'être mise à jour.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_from: Option<String>,
    /// Extension du catalogue officiel déjà installée.
    pub installed: bool,
}

/* ------------------------------ vérifications ------------------------------ */

fn valid_id(id: &str) -> bool {
    const RESERVED: &[&str] = &["con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "lpt1", "lpt2", "lpt3"];
    !id.is_empty()
        && id.len() <= 80
        && id.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
        && !id.starts_with('.')
        && !id.ends_with('.')
        && !id.contains("..")
        && !RESERVED.contains(&id.to_ascii_lowercase().as_str())
}

fn valid_key(k: &str) -> bool {
    !k.is_empty() && k.len() <= 60 && k.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

/// « 1.2.3 », « 2 », « 1.0.0-beta.1 » → [1, 2, 3] (la partie après - ou + est ignorée).
pub fn parse_version(v: &str) -> Option<Vec<u64>> {
    let v = v.trim();
    let core = v.split(['-', '+']).next()?;
    let parts: Option<Vec<u64>> = core.split('.').map(|p| if p.is_empty() || p.len() > 9 { None } else { p.parse().ok() }).collect();
    let parts = parts?;
    if parts.is_empty() || parts.len() > 4 {
        return None;
    }
    let rest = &v[core.len()..];
    if !rest.is_empty() && !(rest.len() > 1 && rest[1..].chars().all(|c| c.is_ascii_alphanumeric() || ".-+".contains(c))) {
        return None;
    }
    Some(parts)
}

pub fn cmp_versions(a: &str, b: &str) -> std::cmp::Ordering {
    let (a, b) = (parse_version(a).unwrap_or_default(), parse_version(b).unwrap_or_default());
    let n = a.len().max(b.len());
    let get = |v: &Vec<u64>, i: usize| v.get(i).copied().unwrap_or(0);
    (0..n).map(|i| get(&a, i).cmp(&get(&b, i))).find(|o| o.is_ne()).unwrap_or(std::cmp::Ordering::Equal)
}

/// Découpe `engines.notes` : opérateur, version voulue.
fn split_engine(req: &str) -> Result<(&'static str, Vec<u64>, &str), String> {
    let r = req.trim();
    let (op, v) = if let Some(v) = r.strip_prefix(">=") {
        (">=", v)
    } else if let Some(v) = r.strip_prefix('^') {
        ("^", v)
    } else if let Some(v) = r.strip_prefix('>') {
        (">", v)
    } else if let Some(v) = r.strip_prefix('=') {
        ("=", v)
    } else {
        (">=", r)
    };
    let v = v.trim();
    let want = parse_version(v).ok_or_else(|| format!("« engines.notes » invalide : « {req} » (ex. : \">=1.5.0\")."))?;
    Ok((op, want, v))
}

/// `engines.notes` : « >=1.4.0 », « ^1.4 », « 1.4.0 » (= version minimale) ou « * ».
/// Renvoie Err(message) si cette version de Notes ne convient pas.
pub fn engine_ok(req: &str, current: &str) -> Result<(), String> {
    let r = req.trim();
    if r.is_empty() || r == "*" {
        return Ok(());
    }
    let (op, want, v) = split_engine(r)?;
    let ord = cmp_versions(current, v);
    let ok = match op {
        ">" => ord.is_gt(),
        "=" => ord.is_eq(),
        "^" => ord.is_ge() && parse_version(current).and_then(|c| c.first().copied()) == want.first().copied(),
        _ => ord.is_ge(),
    };
    if ok {
        Ok(())
    } else {
        Err(format!("Cette extension demande Notes {r} : tu as la version {current}. Mets Notes à jour (Paramètres › Mises à jour)."))
    }
}

/// Chemin relatif sûr, à l'intérieur du dossier de l'extension.
fn safe_rel(rel: &str, what: &str) -> Result<PathBuf, String> {
    let bad = || format!("« {what} » doit être un fichier dans le dossier de l'extension (reçu : « {rel} »).");
    let r = rel.trim();
    if r.is_empty() || r.contains(':') || r.contains('\0') || r.starts_with('/') || r.starts_with('\\') {
        return Err(bad());
    }
    let p = PathBuf::from(r.replace('\\', "/"));
    if p.is_absolute() || p.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(bad());
    }
    Ok(p)
}

/// Fichier `rel` dans `dir`, en vérifiant qu'il ne sort pas du dossier (liens symboliques compris).
fn file_inside(dir: &Path, rel: &str, what: &str) -> Result<Option<PathBuf>, String> {
    let p = dir.join(safe_rel(rel, what)?);
    if !p.exists() {
        return Ok(None);
    }
    let (Ok(cp), Ok(cd)) = (fs::canonicalize(&p), fs::canonicalize(dir)) else { return Ok(None) };
    if !cp.starts_with(&cd) {
        return Err(format!("« {what} » sort du dossier de l'extension."));
    }
    Ok(cp.is_file().then_some(p))
}

fn read_limited(p: &Path, max: u64, what: &str) -> Result<Vec<u8>, String> {
    let f = fs::File::open(p).map_err(|e| format!("{what} illisible : {e}"))?;
    let mut buf = Vec::new();
    f.take(max + 1).read_to_end(&mut buf).map_err(|e| format!("{what} illisible : {e}"))?;
    if buf.len() as u64 > max {
        return Err(format!("{what} est trop gros (plus de {} Ko).", max / 1024));
    }
    Ok(buf)
}

fn utf8(bytes: Vec<u8>, what: &str) -> Result<String, String> {
    let s = String::from_utf8(bytes).map_err(|_| format!("{what} doit être enregistré en UTF-8."))?;
    Ok(s.trim_start_matches('\u{feff}').to_string())
}

fn str_field(m: &serde_json::Map<String, Value>, k: &str) -> Result<String, String> {
    match m.get(k) {
        None | Some(Value::Null) => Ok(String::new()),
        Some(Value::String(s)) => Ok(s.trim().to_string()),
        Some(_) => Err(format!("« {k} » doit être du texte dans manifest.json.")),
    }
}

fn parse_setting(i: usize, v: &Value, seen: &mut Vec<String>) -> Result<Setting, String> {
    let at = |msg: String| format!("contributes.settings n°{} : {msg}", i + 1);
    let m = v.as_object().ok_or_else(|| at("un objet { id, type, label } est attendu.".into()))?;
    let id = str_field(m, "id").map_err(at)?;
    if !valid_key(&id) {
        return Err(at(format!("« id » invalide (« {id} ») : lettres, chiffres, - _ . seulement.")));
    }
    if seen.contains(&id) {
        return Err(at(format!("l'identifiant « {id} » est déjà utilisé.")));
    }
    seen.push(id.clone());
    let at = |msg: String| format!("réglage « {id} » : {msg}");
    let kind = str_field(m, "type").map_err(at)?;
    let label = str_field(m, "label").map_err(at)?;
    if label.is_empty() {
        return Err(at("« label » manque (texte affiché à côté du réglage).".into()));
    }
    let num = |k: &str| -> Result<Option<f64>, String> {
        match m.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Number(n)) => Ok(n.as_f64()),
            Some(_) => Err(at(format!("« {k} » doit être un nombre."))),
        }
    };
    let (min, max, step) = (num("min")?, num("max")?, num("step")?);
    let mut s = Setting {
        id: id.clone(),
        kind: kind.clone(),
        label,
        description: str_field(m, "description").map_err(at)?,
        default: m.get("default").cloned().unwrap_or(Value::Null),
        options: Vec::new(),
        min: None,
        max: None,
        step: None,
        placeholder: str_field(m, "placeholder").map_err(at)?,
    };
    match kind.as_str() {
        "boolean" => match s.default {
            Value::Null => s.default = Value::Bool(false),
            Value::Bool(_) => {}
            _ => return Err(at("« default » doit être true ou false.".into())),
        },
        "string" | "hotkey" => match &s.default {
            Value::Null => s.default = Value::String(String::new()),
            Value::String(_) => {}
            _ => return Err(at("« default » doit être du texte.".into())),
        },
        "number" => {
            if let (Some(a), Some(b)) = (min, max) {
                if a > b {
                    return Err(at("« min » est plus grand que « max ».".into()));
                }
            }
            let d = match &s.default {
                Value::Null => min.map_or(0.0f64, |a| a.max(0.0)).min(max.unwrap_or(f64::MAX)),
                Value::Number(n) => n.as_f64().unwrap_or(0.0),
                _ => return Err(at("« default » doit être un nombre.".into())),
            };
            if min.is_some_and(|a| d < a) || max.is_some_and(|b| d > b) {
                return Err(at("« default » n'est pas entre « min » et « max ».".into()));
            }
            if s.default.is_null() {
                s.default = serde_json::json!(d);
            }
            (s.min, s.max, s.step) = (min, max, step);
        }
        "choice" => {
            let opts = m.get("options").and_then(Value::as_array).ok_or_else(|| at("« options » (la liste des choix) manque.".into()))?;
            for o in opts {
                let c = match o {
                    Value::String(v) => Choice { value: v.clone(), label: v.clone() },
                    Value::Number(n) => Choice { value: n.to_string(), label: n.to_string() },
                    Value::Object(om) => {
                        let value = match om.get("value") {
                            Some(Value::String(v)) => v.clone(),
                            Some(Value::Number(n)) => n.to_string(),
                            _ => return Err(at("chaque choix doit avoir une « value ».".into())),
                        };
                        let label = om.get("label").and_then(Value::as_str).map(str::to_string).unwrap_or_else(|| value.clone());
                        Choice { value, label }
                    }
                    _ => return Err(at("chaque choix doit être du texte ou { value, label }.".into())),
                };
                s.options.push(c);
            }
            if s.options.is_empty() {
                return Err(at("« options » est vide.".into()));
            }
            match &s.default {
                Value::Null => s.default = Value::String(s.options[0].value.clone()),
                Value::String(d) if s.options.iter().any(|o| &o.value == d) => {}
                Value::Number(n) if s.options.iter().any(|o| o.value == n.to_string()) => s.default = Value::String(n.to_string()),
                _ => return Err(at("« default » doit être une des « options ».".into())),
            }
        }
        "" => return Err(at("« type » manque (boolean, string, number, choice ou hotkey).".into())),
        k => return Err(at(format!("type inconnu « {k} » (boolean, string, number, choice ou hotkey)."))),
    }
    Ok(s)
}

/// Lit et vérifie le texte d'un manifest.json.
fn parse_manifest(text: &str) -> Result<Manifest, String> {
    let v: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| format!("manifest.json invalide : {e}"))?;
    let m = v.as_object().ok_or("manifest.json doit contenir un objet { … }.")?;
    let id = str_field(m, "id")?;
    if id.is_empty() {
        return Err("« id » manque dans manifest.json (ex. : \"pseudo.mon-extension\").".into());
    }
    if !valid_id(&id) {
        return Err(format!("« id » invalide dans manifest.json (« {id} ») : lettres, chiffres, - _ . seulement."));
    }
    let name = str_field(m, "name")?;
    if name.is_empty() {
        return Err("« name » manque dans manifest.json.".into());
    }
    if name.chars().count() > 80 {
        return Err("« name » est trop long (80 caractères au plus).".into());
    }
    let version = str_field(m, "version")?;
    if version.is_empty() {
        return Err("« version » manque dans manifest.json (ex. : \"1.0.0\").".into());
    }
    if parse_version(&version).is_none() {
        return Err(format!("« version » invalide (« {version} ») : utilise des nombres séparés par des points, ex. \"1.0.0\"."));
    }
    let main = match str_field(m, "main")? {
        s if s.is_empty() => "extension.js".to_string(),
        s => s,
    };
    safe_rel(&main, "main")?;
    let icon = match str_field(m, "icon")? {
        s if s.is_empty() => None,
        s => {
            safe_rel(&s, "icon")?;
            Some(s)
        }
    };
    let homepage = Some(str_field(m, "homepage")?).filter(|h| h.starts_with("https://") || h.starts_with("http://"));
    let engine = match m.get("engines") {
        None | Some(Value::Null) => None,
        Some(Value::Object(e)) => Some(str_field(e, "notes")?).filter(|s| !s.is_empty()),
        Some(_) => return Err("« engines » doit être un objet, ex. { \"notes\": \">=1.5.0\" }.".into()),
    };
    if let Some(e) = engine.as_deref().filter(|e| *e != "*") {
        // format seulement : la version est comparée au chargement
        split_engine(e)?;
    }
    let mut settings = Vec::new();
    match m.get("contributes") {
        None | Some(Value::Null) => {}
        Some(Value::Object(c)) => match c.get("settings") {
            None | Some(Value::Null) => {}
            Some(Value::Array(list)) => {
                if list.len() > MAX_SETTINGS {
                    return Err(format!("Trop de réglages ({MAX_SETTINGS} au plus)."));
                }
                let mut seen = Vec::new();
                for (i, s) in list.iter().enumerate() {
                    settings.push(parse_setting(i, s, &mut seen)?);
                }
            }
            Some(_) => return Err("« contributes.settings » doit être une liste [ … ].".into()),
        },
        Some(_) => return Err("« contributes » doit être un objet.".into()),
    }
    Ok(Manifest {
        id,
        name,
        version,
        author: str_field(m, "author")?,
        description: str_field(m, "description")?,
        main,
        icon,
        homepage,
        engine,
        settings,
    })
}

/* ------------------------------ icônes ------------------------------ */

pub(crate) fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

fn icon_url(name: &str, bytes: &[u8]) -> Option<String> {
    let ext = name.rsplit('.').next()?.to_ascii_lowercase();
    let mime = match ext.as_str() {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => return None,
    };
    Some(format!("data:{mime};base64,{}", base64(bytes)))
}

/* ------------------------------ chargement ------------------------------ */

fn from_manifest(m: &Manifest) -> Ext {
    Ext {
        id: m.id.clone(),
        name: m.name.clone(),
        version: m.version.clone(),
        author: m.author.clone(),
        description: m.description.clone(),
        main: m.main.clone(),
        official: OFFICIAL.iter().any(|(id, _)| *id == m.id),
        homepage: m.homepage.clone(),
        engine: m.engine.clone(),
        settings: m.settings.clone(),
        ..Default::default()
    }
}

/// Fichier README.md (ou readme.md…) du dossier.
fn find_readme(dir: &Path) -> Option<PathBuf> {
    fs::read_dir(dir).ok()?.filter_map(Result::ok).map(|e| e.path()).find(|p| p.is_file() && p.file_name().is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case("readme.md")))
}

/// Charge une extension installée ; `error` est rempli si elle ne peut pas être lancée.
pub fn load(dir: &Path) -> Ext {
    let folder = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut ext = Ext { id: folder.clone(), name: folder, path: dir.to_string_lossy().into_owned(), ..Default::default() };
    let res = (|| -> Result<(), String> {
        let mp = dir.join("manifest.json");
        if !mp.is_file() {
            return Err("manifest.json introuvable.".into());
        }
        let m = parse_manifest(&utf8(read_limited(&mp, MAX_MANIFEST, "manifest.json")?, "manifest.json")?)?;
        let path = std::mem::take(&mut ext.path);
        ext = Ext { path, ..from_manifest(&m) };
        if let Some(readme) = find_readme(dir) {
            ext.readme = read_limited(&readme, MAX_README, "README.md").and_then(|b| utf8(b, "README.md")).unwrap_or_default();
        }
        if let Some(icon) = &m.icon {
            if let Some(p) = file_inside(dir, icon, "icon")? {
                ext.icon = read_limited(&p, MAX_ICON, "L'icône").ok().and_then(|b| icon_url(icon, &b));
            }
        }
        let main = file_inside(dir, &m.main, "main")?.ok_or_else(|| format!("Fichier principal introuvable : {}", m.main))?;
        ext.code = utf8(read_limited(&main, MAX_CODE, &m.main)?, &m.main)?;
        if let Some(e) = &m.engine {
            engine_ok(e, NOTES_VERSION)?;
        }
        Ok(())
    })();
    if let Err(e) = res {
        ext.error = Some(e);
    }
    ext
}

/// Dossier d'une extension installée : `root/<id>`, sinon le dossier dont le manifeste a cet identifiant.
fn find_dir(root: &Path, id: &str) -> Option<PathBuf> {
    if !valid_id(id) {
        return None;
    }
    let direct = root.join(id);
    if direct.is_dir() {
        return Some(direct);
    }
    installed_dirs(root).into_iter().find(|d| load(d).id == id)
}

fn installed_dirs(root: &Path) -> Vec<PathBuf> {
    fs::read_dir(root)
        .map(|rd| {
            rd.filter_map(Result::ok)
                .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
                .map(|e| e.path())
                .filter(|p| p.file_name().is_some_and(|n| { let n = n.to_string_lossy(); !n.starts_with('.') && !n.ends_with(".part") }))
                .collect()
        })
        .unwrap_or_default()
}

/// Extensions installées, les officielles d'abord, puis par nom.
/// Les extensions officielles sont d'abord mises à jour si Notes en livre une version plus récente.
pub fn list(root: &Path) -> Vec<Ext> {
    let _ = fs::create_dir_all(root);
    for id in RETIRED {
        while find_dir(root, id).is_some_and(|d| fs::remove_dir_all(d).is_ok()) {}
    }
    let updated = refresh_official(root);
    let mut out: Vec<Ext> = installed_dirs(root).iter().map(|p| load(p)).filter(|e| !RETIRED.contains(&e.id.as_str())).collect();
    out.sort_by_key(|e| (!e.official, e.name.to_lowercase(), e.path.clone()));
    // deux dossiers avec le même identifiant : seul le premier est chargé
    let mut seen: Vec<String> = Vec::new();
    for e in &mut out {
        if seen.contains(&e.id) {
            e.error.get_or_insert_with(|| format!("Une autre extension installée a déjà l'identifiant « {} ».", e.id));
            e.code.clear();
        } else {
            seen.push(e.id.clone());
        }
        if let Some((_, old)) = updated.iter().find(|(id, _)| *id == e.id) {
            e.updated_from = Some(old.clone());
        }
    }
    out
}

/// Manifeste d'une extension officielle livrée avec cette version de Notes.
fn official_manifest(files: &[(&str, &str)]) -> Option<Manifest> {
    files.iter().find(|(n, _)| *n == "manifest.json").and_then(|(_, t)| parse_manifest(t).ok())
}

/// Version écrite dans un manifest.json (même s'il est invalide par ailleurs).
fn raw_version(dir: &Path) -> Option<String> {
    let t = fs::read_to_string(dir.join("manifest.json")).ok()?;
    let v: Value = serde_json::from_str(t.trim_start_matches('\u{feff}')).ok()?;
    v.get("version")?.as_str().map(str::to_string)
}

/// Met à jour les extensions officielles installées : version plus récente livrée avec Notes,
/// ou fichiers modifiés à la main (même version). Renvoie (identifiant, ancienne version).
fn refresh_official(root: &Path) -> Vec<(String, String)> {
    let mut updated = Vec::new();
    for (id, files) in OFFICIAL {
        let dir = root.join(id);
        let Some(installed) = raw_version(&dir) else { continue };
        let Some(embedded) = official_manifest(files) else { continue };
        match cmp_versions(&installed, &embedded.version) {
            std::cmp::Ordering::Less => {
                if replace_files(&dir, files).is_ok() {
                    updated.push((id.to_string(), installed));
                }
            }
            std::cmp::Ordering::Equal => {
                let changed = files.iter().any(|(n, t)| fs::read_to_string(dir.join(n)).map_or(true, |cur| cur != *t));
                if changed {
                    let _ = replace_files(&dir, files);
                }
            }
            std::cmp::Ordering::Greater => {}
        }
    }
    updated
}

fn write_files(dir: &Path, files: &[(&str, &str)]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    for (name, text) in files {
        let p = dir.join(safe_rel(name, "fichier")?);
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::write(p, text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Remplace tout le dossier `dir` par ces fichiers (écrits d'abord à côté, puis échangés).
fn replace_files(dir: &Path, files: &[(&str, &str)]) -> Result<(), String> {
    let tmp = part_dir(dir);
    let _ = fs::remove_dir_all(&tmp);
    write_files(&tmp, files).inspect_err(|_| {
        let _ = fs::remove_dir_all(&tmp);
    })?;
    swap_in(&tmp, dir)
}

fn part_dir(dir: &Path) -> PathBuf {
    let mut name = dir.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".part");
    dir.with_file_name(name)
}

/// Met `tmp` à la place de `dest`.
fn swap_in(tmp: &Path, dest: &Path) -> Result<(), String> {
    if dest.exists() {
        fs::remove_dir_all(dest).map_err(|e| {
            let _ = fs::remove_dir_all(tmp);
            format!("Impossible de remplacer l'ancienne version (un fichier est-il ouvert ?) : {e}")
        })?;
    }
    fs::rename(tmp, dest).map_err(|e| e.to_string())
}

/// Catalogue des extensions officielles livrées avec Notes (installées ou non).
pub fn catalog(root: &Path) -> Vec<Ext> {
    OFFICIAL
        .iter()
        .filter_map(|(id, files)| {
            let m = official_manifest(files)?;
            let mut e = from_manifest(&m);
            e.readme = files.iter().find(|(n, _)| n.eq_ignore_ascii_case("readme.md")).map(|(_, t)| t.to_string()).unwrap_or_default();
            e.icon = m.icon.as_ref().and_then(|i| files.iter().find(|(n, _)| n == i).and_then(|(n, t)| icon_url(n, t.as_bytes())));
            e.installed = root.join(id).join("manifest.json").is_file();
            Some(e)
        })
        .collect()
}

pub fn install_official(root: &Path, id: &str) -> Result<Ext, String> {
    let (_, files) = OFFICIAL.iter().find(|(i, _)| *i == id).ok_or("Extension officielle inconnue.")?;
    let dir = root.join(id);
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    replace_files(&dir, files)?;
    Ok(load(&dir))
}

/* ------------------------------ installation ------------------------------ */

fn copy_dir(from: &Path, to: &Path, depth: usize) -> Result<(), String> {
    if depth > 12 {
        return Err("Dossier trop profond.".into());
    }
    fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for e in fs::read_dir(from).map_err(|e| e.to_string())?.filter_map(Result::ok) {
        let name = e.file_name();
        let n = name.to_string_lossy();
        if n == ".git" || n == "node_modules" {
            continue;
        }
        let src = e.path();
        // file_type ne suit pas les liens symboliques : ils sont ignorés
        let ft = e.file_type().map_err(|e| e.to_string())?;
        if ft.is_dir() {
            copy_dir(&src, &to.join(&name), depth + 1)?;
        } else if ft.is_file() {
            fs::copy(&src, to.join(&name)).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Dossier qui contient manifest.json : `dir` lui-même ou son unique sous-dossier (archive .zip).
fn find_root(dir: &Path) -> Option<PathBuf> {
    if dir.join("manifest.json").is_file() {
        return Some(dir.to_path_buf());
    }
    let subs: Vec<PathBuf> = fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.path())
        .filter(|p| p.file_name().is_some_and(|n| n != "__MACOSX"))
        .collect();
    match subs.as_slice() {
        [one] if one.join("manifest.json").is_file() => Some(one.clone()),
        _ => None,
    }
}

/// Chemin d'une entrée d'archive, refusé s'il pourrait sortir du dossier (« zip slip »).
fn zip_entry_path(name: &str) -> Option<PathBuf> {
    let n = name.replace('\\', "/");
    if n.starts_with('/') || n.contains(':') || n.contains('\0') {
        return None;
    }
    let mut p = PathBuf::new();
    for part in n.split('/') {
        match part {
            "" | "." => {}
            ".." => return None,
            s => p.push(s),
        }
    }
    Some(p)
}

/// Décompresse une archive dans `dest` sans jamais écrire ailleurs, avec des limites de taille.
pub fn extract_zip(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let f = fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(f).map_err(|e| format!("Archive illisible : {e}"))?;
    if zip.len() > ZIP_MAX_ENTRIES {
        return Err(format!("Archive refusée : trop de fichiers ({} au plus).", ZIP_MAX_ENTRIES));
    }
    fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let mut total = 0u64;
    for i in 0..zip.len() {
        let entry = zip.by_index(i).map_err(|e| format!("Archive illisible : {e}"))?;
        let name = entry.name().map(|n| n.into_owned()).unwrap_or_default();
        let rel = zip_entry_path(&name).ok_or_else(|| format!("Archive refusée : le chemin « {name} » sort du dossier de l'extension."))?;
        if entry.is_symlink() {
            return Err(format!("Archive refusée : « {name} » est un lien symbolique."));
        }
        if rel.as_os_str().is_empty() {
            continue;
        }
        let out = dest.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(p) = out.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        let mut w = fs::File::create(&out).map_err(|e| format!("Décompression impossible : {e}"))?;
        let n = std::io::copy(&mut entry.take(ZIP_MAX_FILE + 1), &mut w).map_err(|e| format!("Décompression impossible : {e}"))?;
        if n > ZIP_MAX_FILE {
            return Err(format!("Archive refusée : « {name} » est trop gros."));
        }
        total += n;
        if total > ZIP_MAX_TOTAL {
            return Err("Archive refusée : trop grosse une fois décompressée.".into());
        }
    }
    Ok(())
}

fn is_zip(p: &Path) -> bool {
    p.is_file() && p.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip"))
}

/// Dossier temporaire pour décompresser une archive.
fn temp_dir() -> PathBuf {
    std::env::temp_dir().join(format!("notes-extension-{}-{}", std::process::id(), crate::store::now_ms()))
}

/// Extension contenue dans un dossier ou une archive (vérifiée), pour la montrer avant de l'installer.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Inspect {
    pub ext: Ext,
    /// Version déjà installée (mise à jour ou réinstallation).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed: Option<String>,
}

/// Ouvre la source (dossier ou .zip) et appelle `f` sur le dossier qui contient manifest.json.
fn with_source<T>(from: &Path, f: impl FnOnce(&Path) -> Result<T, String>) -> Result<T, String> {
    let not_ext = "Ce dossier ne contient pas d'extension Notes (manifest.json).";
    if is_zip(from) {
        let tmp = temp_dir();
        let res = extract_zip(from, &tmp).and_then(|_| {
            let src = find_root(&tmp).ok_or("Cette archive ne contient pas d'extension Notes (manifest.json).")?;
            f(&src)
        });
        let _ = fs::remove_dir_all(&tmp);
        res
    } else if from.is_dir() {
        f(&find_root(from).ok_or(not_ext)?)
    } else {
        Err("Choisis un dossier ou une archive .zip.".into())
    }
}

/// Vérifie une extension avant de l'installer (même contrôles que l'installation).
fn check_source(src: &Path) -> Result<Ext, String> {
    let ext = load(src);
    if let Some(e) = &ext.error {
        return Err(format!("Extension invalide : {e}"));
    }
    if ext.id.starts_with(RESERVED_PREFIX) || OFFICIAL.iter().any(|(id, _)| *id == ext.id) {
        return Err(format!("L'identifiant « {} » est réservé aux extensions officielles de Notes : choisis-en un autre dans manifest.json.", ext.id));
    }
    Ok(ext)
}

pub fn inspect(root: &Path, from: &Path) -> Result<Inspect, String> {
    with_source(from, |src| {
        let mut ext = check_source(src)?;
        let installed = find_dir(root, &ext.id).and_then(|d| raw_version(&d));
        ext.code.clear();
        ext.path = from.to_string_lossy().into_owned();
        Ok(Inspect { ext, installed })
    })
}

/// Installe (ou met à jour) une extension depuis un dossier ou une archive .zip.
pub fn install(root: &Path, from: &Path) -> Result<Ext, String> {
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    with_source(from, |src| {
        let ext = check_source(src)?;
        let dest = root.join(&ext.id);
        if fs::canonicalize(src).ok() == fs::canonicalize(&dest).ok() && dest.exists() {
            return Ok(load(&dest));
        }
        let tmp = part_dir(&dest);
        let _ = fs::remove_dir_all(&tmp);
        copy_dir(src, &tmp, 0).inspect_err(|_| {
            let _ = fs::remove_dir_all(&tmp);
        })?;
        // ancienne copie rangée sous un autre nom de dossier
        if let Some(old) = find_dir(root, &ext.id).filter(|d| *d != dest) {
            let _ = fs::remove_dir_all(old);
        }
        swap_in(&tmp, &dest)?;
        Ok(load(&dest))
    })
}

pub fn uninstall(root: &Path, id: &str) -> Result<(), String> {
    let dir = find_dir(root, id).ok_or("Extension introuvable.")?;
    fs::remove_dir_all(&dir).map_err(|e| format!("Impossible de supprimer l'extension : {e}"))?;
    let _ = data_set(root, id, Value::Null);
    Ok(())
}

/* ------------------------------ réglages et données ------------------------------ */

/// Réglages et données de toutes les extensions : { id: { settings: {…}, storage: {…} } }.
pub fn data_all(root: &Path) -> Value {
    fs::read_to_string(root.join(DATA_FILE))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| Value::Object(Default::default()))
}

/// Enregistre les données d'une extension (`Null` les efface).
pub fn data_set(root: &Path, id: &str, value: Value) -> Result<(), String> {
    if !valid_id(id) {
        return Err("Extension inconnue.".into());
    }
    let size = serde_json::to_string(&value).map(|s| s.len()).unwrap_or(usize::MAX);
    if size > MAX_DATA {
        return Err("Les données de l'extension sont trop grosses (1 Mo au plus).".into());
    }
    let mut all = data_all(root);
    let map = all.as_object_mut().expect("objet");
    if value.is_null() {
        if map.remove(id).is_none() {
            return Ok(());
        }
    } else {
        map.insert(id.to_string(), value);
    }
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let tmp = root.join(format!("{DATA_FILE}.tmp"));
    fs::write(&tmp, serde_json::to_string_pretty(&all).unwrap_or_default()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, root.join(DATA_FILE)).map_err(|e| e.to_string())
}

/* ------------------------------ création ------------------------------ */

/// « Été » -> « Ete » (pour les identifiants).
fn fold_ascii(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            'à' | 'â' | 'ä' | 'á' | 'ã' => 'a',
            'À' | 'Â' | 'Ä' | 'Á' => 'A',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'É' | 'È' | 'Ê' | 'Ë' => 'E',
            'î' | 'ï' | 'í' => 'i',
            'Î' | 'Ï' => 'I',
            'ô' | 'ö' | 'ó' | 'õ' => 'o',
            'Ô' | 'Ö' => 'O',
            'ù' | 'û' | 'ü' | 'ú' => 'u',
            'Ù' | 'Û' | 'Ü' => 'U',
            'ç' => 'c',
            'Ç' => 'C',
            'ñ' => 'n',
            c => c,
        })
        .collect()
}

/// Crée une extension d'exemple à compléter ; renvoie son dossier.
pub fn create(root: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Donne un nom à l'extension.".into());
    }
    if name.chars().count() > 80 {
        return Err("Nom trop long (80 caractères au plus).".into());
    }
    let slug: String = fold_ascii(name)
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let slug = if slug.is_empty() { "extension".to_string() } else { slug.chars().take(50).collect() };
    let mut id = format!("moi.{slug}");
    let mut n = 2;
    while root.join(&id).exists() {
        id = format!("moi.{slug}-{n}");
        n += 1;
    }
    let dir = root.join(&id);
    let manifest = serde_json::json!({
        "id": id,
        "name": name,
        "version": "1.0.0",
        "author": "Moi",
        "description": "Ma première extension pour Notes.",
        "main": "extension.js",
        "engines": { "notes": format!(">={NOTES_VERSION}") },
        "contributes": {
            "settings": [
                { "id": "prenom", "type": "string", "label": "Ton prénom", "description": "Utilisé par la commande « dire bonjour ».", "default": "", "placeholder": "Camille" },
                { "id": "majuscules", "type": "boolean", "label": "Crier (en MAJUSCULES)", "default": false }
            ]
        }
    });
    let clean = name.replace(['"', '\\', '`', '$', '\n', '\r'], "");
    let js = include_str!("../extensions/exemple.js").replace("{{NOM}}", &clean);
    let readme = format!(
        "# {clean}\n\nMa première extension pour Notes.\n\n- **Palette (Ctrl+Maj+P) › {clean} : dire bonjour** (aussi avec **Ctrl+Alt+B**)\n- **{clean} : insérer la date du jour**\n- Un compteur de caractères dans la barre du haut.\n\nPour la modifier : change `extension.js`, enregistre (Ctrl+S) : Notes la recharge tout seul.\nLe guide complet est dans **Paramètres › Extensions › Écrire une extension**.\n"
    );
    write_files(&dir, &[("manifest.json", &serde_json::to_string_pretty(&manifest).unwrap_or_default()), ("extension.js", &js), ("README.md", &readme)])?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn tmp_root(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!("notes-ext-{tag}-{}-{}", std::process::id(), crate::store::now_ms()))
    }

    /// « Téléphone » fait partie de Notes : l'ancienne extension s'en va sans bruit, ses réglages attendent l'interface.
    #[test]
    fn extension_devenue_de_base() {
        let root = tmp_root("retiree");
        let man = r#"{"id":"neoofix.telephone","name":"Téléphone","version":"1.1.0","author":"Neoofix","description":"x","main":"extension.js"}"#;
        write_files(&root.join("neoofix.telephone"), &[("manifest.json", man), ("extension.js", "1")]).unwrap();
        write_files(&root.join("ancien-dossier"), &[("manifest.json", man), ("extension.js", "1")]).unwrap();
        data_set(&root, "neoofix.telephone", serde_json::json!({ "settings": { "ou": "nouvelle", "texte": true } })).unwrap();
        assert!(list(&root).is_empty() && installed_dirs(&root).is_empty());
        assert!(catalog(&root).iter().all(|e| e.id != "neoofix.telephone"));
        assert_eq!(data_all(&root)["neoofix.telephone"]["settings"]["ou"], "nouvelle");
        assert!(list(&root).is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn extensions() {
        let root = tmp_root("base");
        // le catalogue propose toutes les extensions officielles, valides
        let cat = catalog(&root);
        assert_eq!(cat.len(), OFFICIAL.len());
        assert!(cat.iter().all(|e| e.official && !e.installed && e.icon.as_deref().is_some_and(|i| i.starts_with("data:image/svg+xml;base64,")) && !e.readme.is_empty()));
        let mc = install_official(&root, "neoofix.minecraft").unwrap();
        assert!(mc.official && mc.error.is_none() && mc.code.contains("notes.templates.add"), "{:?}", mc.error);
        assert!(catalog(&root).iter().find(|e| e.id == "neoofix.minecraft").unwrap().installed);
        // « Fenêtre transparente » : valide, avec ses trois réglages
        let tr = install_official(&root, "neoofix.transparence").unwrap();
        assert!(tr.official && tr.error.is_none() && tr.code.contains("notes.window.setOpacity"), "{:?}", tr.error);
        assert_eq!(tr.settings.len(), 3);
        uninstall(&root, "neoofix.transparence").unwrap();
        // Thèmes : un réglage « choice » par mode (sombre / clair), d'origine par défaut
        let th_root = tmp_root("themes");
        let th = install_official(&th_root, "neoofix.themes").unwrap();
        let _ = fs::remove_dir_all(&th_root);
        assert!(th.error.is_none() && th.code.contains("notes.themes.register"), "{:?}", th.error);
        assert_eq!(th.settings.iter().map(|s| (s.id.as_str(), s.kind.as_str(), s.default.as_str().unwrap_or(""))).collect::<Vec<_>>(), [("sombre", "choice", "notes"), ("clair", "choice", "notes")]);
        // Claude : panneau, fenêtre web, réglages (modèle par défaut parmi les choix proposés)
        let cl = install_official(&root, "neoofix.claude").unwrap();
        assert!(cl.official && cl.error.is_none(), "{:?}", cl.error);
        assert!(cl.code.contains("notes.panels.create") && cl.code.contains("notes.browser.open"));
        let modele = cl.settings.iter().find(|s| s.id == "modele").unwrap();
        assert!(modele.options.iter().any(|o| Some(o.value.as_str()) == modele.default.as_str()));
        uninstall(&root, "neoofix.claude").unwrap();
        // Excalidraw : éditeur des .excalidraw (notes.editors, Notes 1.5.5 au moins), trois réglages
        let ex = install_official(&root, "neoofix.excalidraw").unwrap();
        assert!(ex.official && ex.code.contains("notes.editors.register") && ex.code.contains("allow-scripts"));
        // une version de Notes trop ancienne la refuse proprement (message clair, rien de lancé)
        assert_eq!(ex.error.is_none(), engine_ok(">=1.5.5", NOTES_VERSION).is_ok(), "{:?}", ex.error);
        assert_eq!(ex.settings.iter().map(|s| (s.id.as_str(), s.kind.as_str())).collect::<Vec<_>>(), [("theme", "choice"), ("grille", "boolean"), ("zen", "boolean")]);
        let theme = &ex.settings[0];
        assert!(theme.options.iter().any(|o| Some(o.value.as_str()) == theme.default.as_str()));
        uninstall(&root, "neoofix.excalidraw").unwrap();
        // draw.io : éditeur de fichiers .drawio (notes.editors), deux réglages « choice »
        let dio_root = tmp_root("drawio");
        let dio = install_official(&dio_root, "neoofix.drawio").unwrap();
        let _ = fs::remove_dir_all(&dio_root);
        assert!(dio.official && dio.code.contains("notes.editors.register") && dio.code.contains("https://embed.diagrams.net"));
        assert_eq!(dio.settings.iter().map(|s| (s.id.as_str(), s.default.as_str().unwrap_or(""))).collect::<Vec<_>>(), [("theme", "auto"), ("interface", "kennedy")]);
        assert_eq!(dio.engine.as_deref(), Some(">=1.5.5"));
        // demande Notes 1.5.5 : valide dès que Notes a cette version
        if engine_ok(">=1.5.5", NOTES_VERSION).is_ok() {
            assert!(dio.error.is_none(), "{:?}", dio.error);
        } else {
            assert!(dio.error.as_deref().is_some_and(|e| e.contains(">=1.5.5")), "{:?}", dio.error);
        }

        // une extension créée par l'utilisateur : valide, avec ses réglages
        let dir = create(&root, "Mes outils é").unwrap();
        assert!(dir.ends_with("moi.mes-outils-e"));
        let all = list(&root);
        assert_eq!(all.len(), 2);
        assert!(all[0].official);
        let mine = all.iter().find(|e| e.id == "moi.mes-outils-e").unwrap();
        assert!(mine.code.contains("Mes outils é") && mine.error.is_none(), "{:?}", mine.error);
        assert_eq!(mine.settings.len(), 2);
        assert!(mine.readme.contains("Mes outils é"));

        // installer depuis un dossier (copie), puis depuis lui-même (rien à faire)
        let src = root.with_extension("src");
        write_files(&src.join("ext"), &[("manifest.json", r#"{"id":"a.b","name":"AB","version":"2"}"#), ("extension.js", "notes.toast('ab')")]).unwrap();
        let info = inspect(&root, &src).unwrap();
        assert_eq!((info.ext.id.as_str(), info.installed.as_deref()), ("a.b", None));
        let ab = install(&root, &src).unwrap();
        assert_eq!((ab.id.as_str(), ab.version.as_str()), ("a.b", "2"));
        assert!(install(&root, &root.join("a.b")).is_ok());
        // mise à jour : la version installée est signalée
        write_files(&src.join("ext"), &[("manifest.json", r#"{"id":"a.b","name":"AB","version":"3"}"#)]).unwrap();
        assert_eq!(inspect(&root, &src).unwrap().installed.as_deref(), Some("2"));
        assert_eq!(install(&root, &src).unwrap().version, "3");

        // manifeste invalide : signalé, pas chargé
        write_files(&root.join("casse"), &[("manifest.json", r#"{"id":"../x","name":"X","version":"1"}"#)]).unwrap();
        assert!(list(&root).iter().any(|e| e.id == "casse" && e.error.is_some()));
        // « main » qui sort du dossier : refusé à l'installation
        write_files(&src.join("ext"), &[("manifest.json", r#"{"id":"c","name":"C","version":"1","main":"../../x.js"}"#)]).unwrap();
        assert!(install(&root, &src).unwrap_err().contains("main"));
        // fichier principal manquant
        write_files(&src.join("ext"), &[("manifest.json", r#"{"id":"c","name":"C","version":"1","main":"rien.js"}"#)]).unwrap();
        assert!(install(&root, &src).unwrap_err().contains("introuvable"));
        // identifiant réservé aux extensions officielles
        write_files(&src.join("ext"), &[("manifest.json", r#"{"id":"neoofix.faux","name":"F","version":"1"}"#), ("extension.js", "")]).unwrap();
        assert!(install(&root, &src).unwrap_err().contains("réservé"));

        // données des extensions
        data_set(&root, "a.b", serde_json::json!({ "settings": { "x": 1 } })).unwrap();
        assert_eq!(data_all(&root)["a.b"]["settings"]["x"], 1);
        assert!(data_set(&root, "../x", Value::Null).is_err());

        uninstall(&root, "a.b").unwrap();
        assert!(data_all(&root).get("a.b").is_none());
        assert!(uninstall(&root, "../a").is_err());
        assert!(!root.join("a.b").exists());
        // le fichier de données n'est pas pris pour une extension
        assert!(list(&root).iter().all(|e| !e.id.starts_with('.')));
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&src).unwrap();
    }

    #[test]
    fn manifeste() {
        let ok = |t: &str| parse_manifest(t);
        assert!(ok(r#"{"id":"a.b","name":"A","version":"1.0.0"}"#).is_ok());
        assert!(ok(r#"{"id":"a.b","name":"A"}"#).unwrap_err().contains("version"));
        assert!(ok(r#"{"id":"a.b","name":"A","version":"un"}"#).unwrap_err().contains("version"));
        assert!(ok(r#"{"name":"A","version":"1"}"#).unwrap_err().contains("id"));
        assert!(ok(r#"{"id":"a b","name":"A","version":"1"}"#).is_err());
        assert!(ok(r#"{"id":"con","name":"A","version":"1"}"#).is_err());
        assert!(ok(r#"{"id":"a.","name":"A","version":"1"}"#).is_err());
        assert!(ok(r#"{"id":"a.b","name":"","version":"1"}"#).unwrap_err().contains("name"));
        assert!(ok(r#"{"id":"a.b","name":"A","version":"1","main":"C:/x.js"}"#).is_err());
        assert!(ok(r#"{"id":"a.b","name":"A","version":"1","main":"/x.js"}"#).is_err());
        assert!(ok(r#"{"id":"a.b","name":"A","version":"1","icon":"../i.png"}"#).is_err());
        assert!(ok(r#"{"id":"a.b","name":"A","version":"1","engines":{"notes":"bientôt"}}"#).unwrap_err().contains("engines"));
        assert_eq!(ok(r#"{"id":"a.b","name":"A","version":"1","main":"src/main.js"}"#).unwrap().main, "src/main.js");
        assert_eq!(ok(r#"{"id":"a.b","name":"A","version":"1","homepage":"javascript:alert(1)"}"#).unwrap().homepage, None);

        // réglages
        let m = ok(r#"{"id":"a.b","name":"A","version":"1","contributes":{"settings":[
            {"id":"on","type":"boolean","label":"Actif"},
            {"id":"n","type":"number","label":"Minutes","default":25,"min":1,"max":90},
            {"id":"t","type":"string","label":"Nom"},
            {"id":"c","type":"choice","label":"Mode","options":["clair",{"value":"sombre","label":"Sombre"}],"default":"sombre"}
        ]}}"#)
        .unwrap();
        let s: Vec<_> = m.settings.iter().map(|s| (s.id.as_str(), s.default.clone())).collect();
        assert_eq!(s, vec![("on", Value::Bool(false)), ("n", serde_json::json!(25)), ("t", Value::String(String::new())), ("c", Value::String("sombre".into()))]);
        assert_eq!(m.settings[3].options[0], Choice { value: "clair".into(), label: "clair".into() });
        let bad = |s: &str| ok(&format!(r#"{{"id":"a.b","name":"A","version":"1","contributes":{{"settings":[{s}]}}}}"#)).unwrap_err();
        assert!(bad(r#"{"id":"x","type":"bool","label":"X"}"#).contains("type inconnu"));
        // le raccourci de « Note éclair » : réglage lu, combinaison possible
        let eclair = parse_manifest(include_str!("../extensions/eclair/manifest.json")).unwrap();
        assert_eq!((eclair.settings[0].kind.as_str(), eclair.settings[0].default.as_str()), ("hotkey", Some("alt+shift+n")));
        assert!(bad(r#"{"id":"x","type":"boolean"}"#).contains("label"));
        assert!(bad(r#"{"id":"x","type":"number","label":"X","default":200,"max":90}"#).contains("max"));
        assert!(bad(r#"{"id":"x","type":"choice","label":"X"}"#).contains("options"));
        assert!(bad(r#"{"id":"x","type":"choice","label":"X","options":["a"],"default":"b"}"#).contains("options"));
        assert!(bad(r#"{"id":"x","type":"string","label":"X"},{"id":"x","type":"string","label":"Y"}"#).contains("déjà"));
        assert!(bad(r#"{"id":"x y","type":"string","label":"X"}"#).contains("id"));
    }

    #[test]
    fn versions() {
        use std::cmp::Ordering::*;
        assert_eq!(cmp_versions("1.10.0", "1.9.3"), Greater);
        assert_eq!(cmp_versions("1.4", "1.4.0"), Equal);
        assert_eq!(cmp_versions("1.0.0-beta", "1.0.1"), Less);
        assert!(parse_version("1.2.3.4.5").is_none() && parse_version("1..2").is_none() && parse_version("1.0-").is_none());
        assert!(engine_ok(">=1.4.0", "1.4.1").is_ok());
        assert!(engine_ok("1.5.0", "1.4.1").unwrap_err().contains("1.4.1"));
        assert!(engine_ok("^1.2", "2.0.0").is_err());
        assert!(engine_ok("^1.2", "1.9.0").is_ok());
        assert!(engine_ok("*", "0.1.0").is_ok());
        assert!(engine_ok(">1.4.1", "1.4.1").is_err());
        // une extension qui demande une version future de Notes n'est pas chargée
        let root = tmp_root("engine");
        write_files(&root.join("x.y"), &[("manifest.json", r#"{"id":"x.y","name":"X","version":"1","engines":{"notes":">=99.0.0"}}"#), ("extension.js", "")]).unwrap();
        assert!(load(&root.join("x.y")).error.unwrap().contains(">=99.0.0"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn mise_a_jour_officielle() {
        let root = tmp_root("officielle");
        install_official(&root, "neoofix.pomodoro").unwrap();
        // ancienne version installée, avec un fichier en trop
        let dir = root.join("neoofix.pomodoro");
        fs::write(dir.join("manifest.json"), r#"{"id":"neoofix.pomodoro","name":"Pomodoro","version":"0.1.0"}"#).unwrap();
        fs::write(dir.join("vieux.js"), "x").unwrap();
        let l = list(&root);
        let p = l.iter().find(|e| e.id == "neoofix.pomodoro").unwrap();
        assert_eq!(p.updated_from.as_deref(), Some("0.1.0"));
        assert!(p.error.is_none() && p.official && p.icon.is_some());
        assert!(!dir.join("vieux.js").exists());
        // fichier modifié à la main (même version) : remis d'origine, sans message
        fs::write(dir.join("extension.js"), "alert(1)").unwrap();
        let l = list(&root);
        assert!(l[0].updated_from.is_none() && l[0].code.contains("notes.statusBar"));
        // plus récente que celle de Notes (Notes plus ancienne) : gardée
        fs::write(dir.join("manifest.json"), r#"{"id":"neoofix.pomodoro","name":"Pomodoro","version":"99.0.0"}"#).unwrap();
        assert_eq!(list(&root)[0].version, "99.0.0");
        fs::remove_dir_all(&root).unwrap();
    }

    fn make_zip(path: &Path, entries: &[(&str, &str)]) {
        let mut z = zip::ZipWriter::new(fs::File::create(path).unwrap());
        let opts = zip::write::SimpleFileOptions::default();
        for (name, text) in entries {
            if name.ends_with('/') {
                z.add_directory(*name, opts).unwrap();
            } else {
                z.start_file(*name, opts).unwrap();
                z.write_all(text.as_bytes()).unwrap();
            }
        }
        z.finish().unwrap();
    }

    #[test]
    fn archives_zip() {
        let root = tmp_root("zip");
        let work = root.with_extension("travail");
        fs::create_dir_all(&work).unwrap();
        // archive normale, rangée dans un sous-dossier
        let good = work.join("bonne.zip");
        make_zip(&good, &[("mon-ext/", ""), ("mon-ext/manifest.json", r#"{"id":"z.ok","name":"Z","version":"1.2.0","icon":"i.svg"}"#), ("mon-ext/extension.js", "notes.toast('z')"), ("mon-ext/i.svg", "<svg/>"), ("mon-ext/README.md", "# Z")]);
        let info = inspect(&root, &good).unwrap();
        assert_eq!((info.ext.name.as_str(), info.ext.version.as_str()), ("Z", "1.2.0"));
        assert!(info.ext.code.is_empty() && info.ext.readme == "# Z");
        let z = install(&root, &good).unwrap();
        assert!(z.error.is_none() && z.code == "notes.toast('z')" && z.icon.is_some());

        // zip slip : un chemin qui remonte, un chemin absolu, un lecteur Windows
        for evil in ["../evil.js", "a/../../evil.js", "/tmp/evil.js", "C:/evil.js", "..\\evil.js"] {
            let p = work.join("mechante.zip");
            make_zip(&p, &[("manifest.json", r#"{"id":"z.bad","name":"B","version":"1"}"#), ("extension.js", ""), (evil, "pwned")]);
            let err = install(&root, &p).unwrap_err();
            assert!(err.contains("sort du dossier"), "{evil} : {err}");
            assert!(!root.join("z.bad").exists());
        }
        assert!(!root.parent().unwrap().join("evil.js").exists());
        assert!(zip_entry_path("a/./b.js").unwrap() == Path::new("a").join("b.js"));
        // archive sans manifeste
        let none = work.join("vide.zip");
        make_zip(&none, &[("a.txt", "x")]);
        assert!(install(&root, &none).unwrap_err().contains("manifest.json"));
        // pas une archive
        let fake = work.join("faux.zip");
        fs::write(&fake, "pas un zip").unwrap();
        assert!(install(&root, &fake).unwrap_err().contains("illisible"));
        fs::remove_dir_all(&root).unwrap();
        fs::remove_dir_all(&work).unwrap();
    }

    #[test]
    fn base64_icones() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
        assert!(icon_url("x.exe", b"x").is_none());
    }
}
