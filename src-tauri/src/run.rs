//! Partie IDE : lancer le code d'une note (Python, C, C++, C#, Java, JavaScript…)
//! et installer les compilateurs / interpréteurs avec winget (Windows).
//!
//! La sortie du programme est envoyée à l'interface au fil de l'eau
//! (événements `run-output` puis `run-exit`).

use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde::{Deserialize, Serialize};

/// Étape d'exécution : programme et arguments.
pub type Step = (PathBuf, Vec<OsString>);

/// Dossier des outils téléchargés par Notes (Maven…), dans le dossier de l'appli.
static TOOLS_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

pub fn set_tools_dir(dir: PathBuf) {
    let _ = TOOLS_DIR.set(dir);
}

/// Dossiers `bin` des outils téléchargés (chaque outil note le sien dans `notes-bin.txt`).
fn downloaded_bins() -> Vec<PathBuf> {
    let Some(root) = TOOLS_DIR.get() else { return Vec::new() };
    let Ok(rd) = std::fs::read_dir(root) else { return Vec::new() };
    rd.filter_map(Result::ok)
        .filter_map(|e| {
            let rel = std::fs::read_to_string(e.path().join("notes-bin.txt")).ok()?;
            Some(e.path().join(rel.trim()))
        })
        .collect()
}

/// Un outil téléchargé (par une extension) est-il présent ?
pub fn downloaded(id: &str) -> bool {
    TOOLS_DIR.get().is_some_and(|d| d.join(id).join("notes-bin.txt").is_file())
}

/// Outil (compilateur ou interpréteur) que Notes sait installer.
pub struct Tool {
    pub id: &'static str,
    pub name: &'static str,
    /// Programmes cherchés (le premier trouvé est utilisé).
    pub exes: &'static [&'static str],
    /// Paquet winget.
    pub winget: &'static str,
    /// Langages (extensions) concernés, pour l'affichage.
    pub langs: &'static str,
}

pub const TOOLS: &[Tool] = &[
    Tool { id: "python", name: "Python", exes: &["python", "py"], winget: "Python.Python.3.13", langs: "Python (.py)" },
    Tool { id: "node", name: "Node.js", exes: &["node"], winget: "OpenJS.NodeJS.LTS", langs: "JavaScript, TypeScript (.js, .ts)" },
    Tool { id: "gcc", name: "GCC (MinGW)", exes: &["gcc", "g++"], winget: "BrechtSanders.WinLibs.POSIX.UCRT", langs: "C, C++ (.c, .cpp)" },
    Tool { id: "dotnet", name: ".NET SDK", exes: &["dotnet"], winget: "Microsoft.DotNet.SDK.10", langs: "C# (.cs)" },
    Tool { id: "java", name: "Java (JDK)", exes: &["java"], winget: "EclipseAdoptium.Temurin.21.JDK", langs: "Java (.java)" },
    Tool { id: "go", name: "Go", exes: &["go"], winget: "GoLang.Go", langs: "Go (.go)" },
    Tool { id: "rust", name: "Rust", exes: &["rustc"], winget: "Rustlang.Rustup", langs: "Rust (.rs)" },
    Tool { id: "git", name: "Git", exes: &["git"], winget: "Git.Git", langs: "Versions des projets, GitHub" },
];

/// Outil nécessaire pour lancer un fichier de cette extension.
pub fn tool_for(ext: &str) -> Option<&'static Tool> {
    let id = match ext {
        "py" | "pyw" => "python",
        "js" | "mjs" | "cjs" | "ts" | "mts" => "node",
        "c" | "cpp" | "cc" | "cxx" => "gcc",
        "cs" => "dotnet",
        "java" => "java",
        "go" => "go",
        "rs" => "rust",
        _ => return None,
    };
    TOOLS.iter().find(|t| t.id == id)
}

/* ------------------------- recherche des programmes ------------------------- */

/// PATH à jour : celui du registre (un outil installé pendant que Notes est ouverte
/// y est déjà), plus celui du processus et les dossiers d'installation courants.
pub fn fresh_path() -> OsString {
    let mut dirs: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        use winreg::RegKey;
        let keys = [
            (HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
            (HKEY_CURRENT_USER, "Environment"),
        ];
        for (root, sub) in keys {
            if let Ok(v) = RegKey::predef(root).open_subkey(sub).and_then(|k| k.get_value::<String, _>("Path")) {
                dirs.extend(std::env::split_paths(&expand_env(&v)));
            }
        }
        if let Some(local) = dirs::data_local_dir() {
            dirs.push(local.join(r"Microsoft\WinGet\Links"));
        }
    }
    if let Some(p) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&p));
    }
    dirs.extend(downloaded_bins());
    #[cfg(windows)]
    {
        let pf = std::env::var_os("ProgramFiles").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
        dirs.push(pf.join("nodejs"));
        dirs.push(pf.join("dotnet"));
        dirs.push(pf.join(r"Go\bin"));
        dirs.push(pf.join(r"Git\cmd"));
        for home in jdk_dirs() {
            dirs.push(home.join("bin"));
        }
        if let Some(local) = dirs::data_local_dir() {
            if let Ok(rd) = std::fs::read_dir(local.join(r"Programs\Python")) {
                for e in rd.filter_map(Result::ok) {
                    dirs.push(e.path());
                    dirs.push(e.path().join("Scripts"));
                }
            }
        }
        if let Some(home) = dirs::home_dir() {
            dirs.push(home.join(r".cargo\bin"));
        }
    }
    // le JDK le plus récent passe devant (un vieux Java 8 ou 17 dans le PATH ferait échouer
    // les projets qui demandent Java 21, comme les plugins Minecraft récents)
    let homes: Vec<PathBuf> = dirs.iter().filter_map(|d| d.parent().map(Path::to_path_buf)).chain(std::env::var_os("JAVA_HOME").map(PathBuf::from)).collect();
    if let Some(best) = best_jdk(homes) {
        dirs.insert(0, best.join("bin"));
    }
    let mut seen = std::collections::HashSet::new();
    dirs.retain(|d| !d.as_os_str().is_empty() && seen.insert(d.to_string_lossy().to_lowercase()));
    std::env::join_paths(dirs).unwrap_or_default()
}

/// Dossiers d'installation de JDK habituels sous Windows (Temurin, Oracle, Microsoft, Zulu…).
#[cfg(windows)]
fn jdk_dirs() -> Vec<PathBuf> {
    let pf = std::env::var_os("ProgramFiles").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
    ["Eclipse Adoptium", "Java", "Microsoft", "Zulu", "BellSoft", "Amazon Corretto", "Eclipse Foundation", "OpenJDK"]
        .iter()
        .filter_map(|v| std::fs::read_dir(pf.join(v)).ok())
        .flat_map(|rd| rd.filter_map(Result::ok).map(|e| e.path()))
        .filter(|p| p.join("release").is_file())
        .collect()
}

/// Version majeure d'un JDK (fichier `release` : JAVA_VERSION="21.0.5" ou "1.8.0_402").
fn jdk_version(home: &Path) -> Option<u32> {
    let text = std::fs::read_to_string(home.join("release")).ok()?;
    let v = text.lines().find_map(|l| l.strip_prefix("JAVA_VERSION="))?.trim().trim_matches('"').to_string();
    let mut parts = v.split(['.', '_', '-', '+']);
    let first: u32 = parts.next()?.parse().ok()?;
    if first == 1 { parts.next()?.parse().ok() } else { Some(first) }
}

/// Le JDK (avec javac) le plus récent parmi ces dossiers.
fn best_jdk(homes: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    let javac = if cfg!(windows) { "javac.exe" } else { "javac" };
    homes
        .into_iter()
        .filter(|h| h.join("bin").join(javac).is_file())
        .filter_map(|h| jdk_version(&h).map(|v| (v, h)))
        .max_by_key(|(v, _)| *v)
        .map(|(_, h)| h)
}

#[cfg(windows)]
fn expand_env(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(a) = rest.find('%') {
        out.push_str(&rest[..a]);
        let after = &rest[a + 1..];
        match after.find('%') {
            Some(b) => {
                let name = &after[..b];
                match std::env::var(name) {
                    Ok(v) => out.push_str(&v),
                    Err(_) => out.push_str(&format!("%{name}%")),
                }
                rest = &after[b + 1..];
            }
            None => {
                out.push_str(&rest[a..]);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out
}

/// Chemin complet d'un programme, ou None s'il n'est pas installé.
pub fn which(exe: &str, path: &OsString) -> Option<PathBuf> {
    let exts: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat"] } else { &[""] };
    for dir in std::env::split_paths(path) {
        // « python.exe » de WindowsApps n'est qu'un raccourci vers le Microsoft Store
        if dir.to_string_lossy().to_lowercase().contains("windowsapps") && exe.starts_with("py") {
            continue;
        }
        for e in exts {
            let p = dir.join(format!("{exe}{e}"));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

#[derive(Serialize)]
pub struct ToolState {
    pub id: &'static str,
    pub name: &'static str,
    pub langs: &'static str,
    pub installed: bool,
    pub path: Option<String>,
}

pub fn tools_state() -> Vec<ToolState> {
    let path = fresh_path();
    TOOLS
        .iter()
        .map(|t| {
            let found = t.exes.iter().find_map(|e| which(e, &path));
            ToolState { id: t.id, name: t.name, langs: t.langs, installed: found.is_some(), path: found.map(|p| p.to_string_lossy().into_owned()) }
        })
        .collect()
}

/* ------------------------------ exécution ------------------------------ */

/// Nom affiché d'un programme qui n'est pas dans `TOOLS` (message « … n'est pas installé »).
fn exe_name(exe: &str) -> &str {
    match exe {
        "php" => "PHP",
        "ruby" => "Ruby",
        "lua" => "Lua",
        "dart" => "Dart",
        "bash" => "Bash (Git pour Windows)",
        "perl" => "Perl",
        "Rscript" => "R",
        "zig" => "Zig",
        "julia" => "Julia",
        "groovy" => "Groovy",
        "swift" => "Swift",
        "javac" => "Le compilateur Java (javac, fourni avec le JDK)",
        "cargo" => "Cargo (Rust)",
        _ => exe,
    }
}

/// Petit nombre tiré d'un chemin : un dossier de compilation par dossier de sources.
fn short_hash(p: &Path) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    p.to_string_lossy().to_lowercase().hash(&mut h);
    format!("{:08x}", h.finish() as u32)
}

/// Premier dossier parent (le dossier du fichier compris, 5 niveaux au plus) qui contient un fichier `pred`.
fn find_up(file: &Path, pred: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    let mut dir = file.parent();
    for _ in 0..5 {
        let d = dir?;
        // note pas encore enregistrée (dossier temporaire de Notes) : pas de projet autour
        if d.file_name().is_some_and(|n| n == "notes-execution") {
            return None;
        }
        if let Ok(rd) = std::fs::read_dir(d) {
            if let Some(p) = rd.flatten().map(|e| e.path()).filter(|p| p.is_file() && pred(p)).min() {
                return Some(p);
            }
        }
        dir = d.parent();
    }
    None
}

/// Autres fichiers du même dossier avec une de ces extensions (triés, 40 au plus).
fn siblings(file: &Path, exts: &[&str]) -> Vec<PathBuf> {
    let Some(dir) = file.parent() else { return Vec::new() };
    let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut v: Vec<PathBuf> = rd
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && p != file && p.extension().is_some_and(|e| exts.iter().any(|x| e.eq_ignore_ascii_case(x))))
        .collect();
    v.sort();
    v.truncate(40);
    v
}

/// Le fichier C / C++ définit-il `main` ?
fn has_main(text: &str) -> bool {
    text.lines().any(|l| {
        let l = l.trim_start();
        ["int main", "void main", "auto main", "signed main"].iter().any(|p| l.starts_with(p) && l[p.len()..].trim_start().starts_with('('))
    })
}

/// `package a.b;` d'un fichier Java.
fn java_package(text: &str) -> Option<String> {
    text.lines().map(str::trim).filter(|l| !l.starts_with("//") && !l.starts_with('*') && !l.starts_with("/*")).find_map(|l| {
        let rest = l.strip_prefix("package")?.trim_start();
        let name = rest.split(';').next()?.trim();
        (!name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '.')).then(|| name.to_string())
    })
}

/// Étapes pour lancer un fichier : (programme, arguments). Compiler puis exécuter pour C, C++, Rust, Java.
/// Un fichier qui fait partie d'un projet (Cargo.toml, go.mod, .csproj, autres fichiers du dossier)
/// est lancé avec le reste du projet.
pub fn plan(file: &Path, out_dir: &Path, path: &OsString) -> Result<Vec<Step>, String> {
    let ext = file.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    let f = file.as_os_str().to_os_string();
    let need = |exe: &str| -> Result<PathBuf, String> {
        which(exe, path).ok_or_else(|| match tool_for(&ext) {
            Some(t) => format!("MANQUE:{}:{} n'est pas installé.", t.id, if t.exes.contains(&exe) { t.name } else { exe_name(exe) }),
            None => format!("MANQUE::{} n'est pas installé (programme « {exe} » introuvable). Installe-le, puis relance Notes.", exe_name(exe)),
        })
    };
    let stem = file.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "programme".into());
    let dir = file.parent().unwrap_or(Path::new("."));
    // un dossier de compilation par dossier de sources (deux programmes du même nom ne s'écrasent pas)
    let build = out_dir.join(short_hash(dir));
    let exe_out = build.join(if cfg!(windows) { format!("{stem}.exe") } else { stem.clone() });
    let os = |s: &str| OsString::from(s);
    let read = |p: &Path| std::fs::read(p).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let compiled = |steps: Vec<Step>| {
        let _ = std::fs::create_dir_all(&build);
        steps
    };
    Ok(match ext.as_str() {
        "py" | "pyw" => match which("python", path).or_else(|| which("python3", path)) {
            Some(p) => vec![(p, vec![os("-u"), f])],
            None => vec![(need("py")?, vec![os("-3"), os("-u"), f])],
        },
        "js" | "mjs" | "cjs" => vec![(need("node")?, vec![f])],
        "ts" | "mts" => vec![(need("node")?, vec![os("--experimental-strip-types"), os("--no-warnings"), f])],
        "c" | "cpp" | "cc" | "cxx" => {
            let cpp = ext != "c";
            let mut args = vec![os("-fdiagnostics-color=always")];
            if cpp {
                args.push(os("-std=c++20"));
            }
            for inc in [dir.join("include"), dir.join("..").join("include")] {
                if inc.is_dir() {
                    args.push(os("-I"));
                    args.push(inc.into());
                }
            }
            args.push(f);
            // le fichier qui contient main est compilé avec les autres fichiers du dossier (projet en plusieurs fichiers)
            if has_main(&read(file)) {
                let exts: &[&str] = if cpp { &["cpp", "cc", "cxx", "c"] } else { &["c"] };
                args.extend(siblings(file, exts).into_iter().filter(|p| !has_main(&read(p))).map(OsString::from));
            }
            args.extend([os("-o"), exe_out.clone().into()]);
            compiled(vec![(need(if cpp { "g++" } else { "gcc" })?, args), (exe_out, vec![])])
        }
        "rs" => match find_up(file, |p| p.file_name().is_some_and(|n| n == "Cargo.toml")) {
            // projet Cargo : cargo run (avec ses dépendances)
            Some(toml) => {
                let mut args = vec![os("run"), os("--manifest-path"), toml.into_os_string()];
                if dir.file_name().is_some_and(|n| n == "bin") {
                    args.extend([os("--bin"), OsString::from(&stem)]);
                }
                vec![(need("cargo")?, args)]
            }
            None => compiled(vec![(need("rustc")?, vec![f, os("--color=always"), os("-o"), exe_out.clone().into()]), (exe_out, vec![])]),
        },
        "cs" => match find_up(file, |p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("csproj"))) {
            Some(proj) => vec![(need("dotnet")?, vec![os("run"), os("--project"), proj.into_os_string()])],
            // fichier .cs seul (.NET 10 ou plus)
            None => vec![(need("dotnet")?, vec![os("run"), f])],
        },
        "java" => {
            let pkg = java_package(&read(file));
            let others = !siblings(file, &["java"]).is_empty();
            match (pkg.is_some() || others).then(|| which("javac", path)).flatten() {
                // plusieurs classes ou un package : javac puis java (dossier des sources = racine du package)
                Some(javac) => {
                    let depth = pkg.as_ref().map_or(0, |p| p.split('.').count());
                    let mut root = dir.to_path_buf();
                    for _ in 0..depth {
                        root = root.parent().map(Path::to_path_buf).unwrap_or(root);
                    }
                    let out = out_dir.join(format!("java-{}", short_hash(&root)));
                    let _ = std::fs::create_dir_all(&out);
                    let class = pkg.map_or(stem.clone(), |p| format!("{p}.{stem}"));
                    vec![
                        (javac, vec![os("-encoding"), os("UTF-8"), os("-d"), out.clone().into(), os("-sourcepath"), root.into(), f]),
                        (need("java")?, vec![os("-Dstdout.encoding=UTF-8"), os("-Dstderr.encoding=UTF-8"), os("-cp"), out.into(), OsString::from(class)]),
                    ]
                }
                // un seul fichier : java le compile lui-même
                None => vec![(need("java")?, vec![os("-Dstdout.encoding=UTF-8"), os("-Dstderr.encoding=UTF-8"), f])],
            }
        }
        "go" => {
            let go = need("go")?;
            if find_up(file, |p| p.file_name().is_some_and(|n| n == "go.mod")).is_some() {
                vec![(go, vec![os("run"), os(".")])]
            } else {
                let mut args = vec![os("run"), f];
                args.extend(siblings(file, &["go"]).into_iter().filter(|p| !p.to_string_lossy().ends_with("_test.go")).map(OsString::from));
                vec![(go, args)]
            }
        }
        "php" => vec![(need("php")?, vec![f])],
        "rb" => vec![(need("ruby")?, vec![f])],
        "lua" => vec![(["lua", "lua54", "lua5.4"].iter().find_map(|e| which(e, path)).map_or_else(|| need("lua"), Ok)?, vec![f])],
        "dart" => vec![(need("dart")?, vec![os("run"), f])],
        "pl" => vec![(need("perl")?, vec![f])],
        "r" => vec![(need("Rscript")?, vec![f])],
        "jl" => vec![(need("julia")?, vec![f])],
        "zig" => vec![(need("zig")?, vec![os("run"), f])],
        "groovy" => vec![(need("groovy")?, vec![f])],
        "swift" => vec![(need("swift")?, vec![f])],
        "sh" => vec![(git_bash().map_or_else(|| need("bash"), Ok)?, vec![f])],
        "bat" | "cmd" if cfg!(windows) => vec![(PathBuf::from("cmd"), vec![os("/c"), f])],
        "vbs" if cfg!(windows) => vec![(PathBuf::from("cscript"), vec![os("//nologo"), f])],
        // PowerShell 7 s'il est là (il lit les scripts en UTF-8), sinon Windows PowerShell
        "ps1" if cfg!(windows) => vec![(
            which("pwsh", path).unwrap_or_else(|| PathBuf::from("powershell")),
            vec![os("-NoProfile"), os("-ExecutionPolicy"), os("Bypass"), os("-File"), f],
        )],
        _ => return Err("Notes ne sait pas lancer ce type de fichier.".into()),
    })
}

/// Bash de Git pour Windows (le `bash.exe` de System32 lance WSL, qui ne comprend pas les chemins Windows).
fn git_bash() -> Option<PathBuf> {
    if !cfg!(windows) {
        return None;
    }
    let pf = std::env::var_os("ProgramFiles").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
    let local = dirs::data_local_dir().map(|d| d.join(r"Programs\Git"));
    [Some(pf.join("Git")), local].into_iter().flatten().map(|d| d.join(r"bin\bash.exe")).find(|p| p.is_file())
}

/// Arguments tapés par l'utilisateur (« a "b c" d ») : séparés par des espaces, guillemets pour grouper.
pub fn split_args(s: &str) -> Vec<OsString> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let (mut quote, mut any) = (None, false);
    for c in s.chars() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (Some(_), c) => cur.push(c),
            (None, '"' | '\'') => {
                quote = Some(c);
                any = true;
            }
            (None, c) if c.is_whitespace() => {
                if any || !cur.is_empty() {
                    out.push(OsString::from(std::mem::take(&mut cur)));
                }
                any = false;
            }
            (None, c) => cur.push(c),
        }
    }
    if any || !cur.is_empty() {
        out.push(OsString::from(cur));
    }
    out
}

/// Nom d'un programme sans dossier ni extension, en minuscules (`C:\\dotnet\\dotnet.exe` -> `dotnet`).
fn prog_stem(prog: &Path) -> String {
    let name = prog.to_string_lossy();
    let name = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let name = name.strip_suffix(".exe").or_else(|| name.strip_suffix(".EXE")).unwrap_or(name);
    name.to_ascii_lowercase()
}

/// Ajoute les arguments du programme à la dernière étape (après `--` pour `dotnet run`).
pub fn add_program_args(steps: &mut [Step], args: Vec<OsString>) {
    let Some((prog, a)) = steps.last_mut() else { return };
    if args.is_empty() {
        return;
    }
    let stem = prog_stem(prog);
    if (stem == "dotnet" || stem == "cargo") && a.first().is_some_and(|x| x == "run") {
        a.push(OsString::from("--"));
    }
    a.extend(args);
}

/// Étape qui passe une ligne de commande au shell (cmd sous Windows), pour les commandes de projet.
pub fn shell_step(line: &str) -> Step {
    if cfg!(windows) {
        (PathBuf::from("cmd"), vec![OsString::from(SHELL_MARK), OsString::from(line)])
    } else {
        (PathBuf::from("sh"), vec![OsString::from("-c"), OsString::from(line)])
    }
}
/// Marque d'une étape `shell_step` sous Windows (la ligne est passée telle quelle à cmd).
const SHELL_MARK: &str = "/S /C";

/// Ligne affichée dans la console avant une étape.
fn shown(prog: &Path, args: &[OsString]) -> String {
    if args.len() == 2 && (args[0] == SHELL_MARK || (args[0] == "-c" && prog == Path::new("sh"))) {
        return args[1].to_string_lossy().into_owned();
    }
    std::iter::once(prog.file_name().unwrap_or(prog.as_os_str()).to_string_lossy().into_owned())
        .chain(args.iter().map(|a| {
            let a = a.to_string_lossy();
            let a = Path::new(a.as_ref()).file_name().map(|n| n.to_string_lossy().into_owned()).filter(|_| a.contains(['/', '\\'])).unwrap_or(a.into_owned());
            if a.contains(' ') { format!("\"{a}\"") } else { a }
        }))
        .collect::<Vec<_>>()
        .join(" ")
}

/// JAVA_HOME déduit du `java` trouvé (Maven et Gradle en ont besoin).
fn java_home(path: &OsString) -> Option<PathBuf> {
    // le JDK le plus récent du PATH (fresh_path le met devant), même si JAVA_HOME pointe vers un vieux Java
    let homes: Vec<PathBuf> = std::env::split_paths(path).filter_map(|d| d.parent().map(Path::to_path_buf)).collect();
    if let Some(h) = best_jdk(homes) {
        return Some(h);
    }
    if let Some(h) = std::env::var_os("JAVA_HOME").filter(|h| !h.is_empty()).map(PathBuf::from).filter(|h| h.is_dir()) {
        return Some(h);
    }
    let java = which("java", path)?;
    let java = std::fs::canonicalize(&java).unwrap_or(java);
    let home = java.parent()?.parent()?;
    // pas le faux java de « Common Files\Oracle\Java\javapath »
    home.join("lib").is_dir().then(|| home.to_path_buf())
}

/// Programme en cours d'exécution.
#[derive(Default)]
pub struct Runner {
    inner: Arc<Mutex<RunState>>,
}

#[derive(Default)]
struct RunState {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    /// Numéro de l'exécution en cours (une nouvelle exécution arrête la précédente).
    gen: u64,
}

#[derive(Serialize, Clone)]
pub struct Output {
    pub text: String,
    /// Sortie d'erreur (affichée en rouge).
    pub err: bool,
    /// Ligne de commande affichée avant chaque étape.
    pub cmd: bool,
}

#[derive(Serialize, Clone)]
pub struct Exit {
    pub code: Option<i32>,
    pub ms: u64,
    pub stopped: bool,
}

#[cfg(windows)]
pub fn no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}
#[cfg(not(windows))]
pub fn no_window(_: &mut Command) {}

/// Texte reçu d'un programme : UTF-8, sinon Windows-1252 ; garde un caractère coupé pour la suite.
fn decode_chunk(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    match std::str::from_utf8(pending) {
        Ok(s) => {
            let s = s.to_string();
            pending.clear();
            s
        }
        Err(e) if e.error_len().is_none() => {
            let ok = e.valid_up_to();
            let s = String::from_utf8_lossy(&pending[..ok]).into_owned();
            pending.drain(..ok);
            s
        }
        Err(_) => {
            let s = encoding_rs::WINDOWS_1252.decode(pending).0.into_owned();
            pending.clear();
            s
        }
    }
}

impl Runner {
    /// Lance les étapes l'une après l'autre ; `emit` reçoit la sortie, `done` la fin.
    pub fn start(
        &self,
        steps: Vec<Step>,
        cwd: PathBuf,
        path: OsString,
        emit: impl Fn(Output) + Send + Sync + 'static,
        done: impl Fn(Exit) + Send + 'static,
    ) {
        self.stop();
        let state = self.inner.clone();
        let gen = {
            let mut s = state.lock().unwrap_or_else(|e| e.into_inner());
            s.gen += 1;
            s.gen
        };
        let emit = Arc::new(emit);
        let java_home = java_home(&path);
        std::thread::spawn(move || {
            let t0 = Instant::now();
            let mut code = Some(0);
            for (prog, args) in steps {
                emit(Output { text: format!("> {}\n", shown(&prog, &args)), err: false, cmd: true });
                let mut cmd = command_for(&prog, &args);
                if let Some(h) = &java_home {
                    cmd.env("JAVA_HOME", h);
                }
                cmd.current_dir(&cwd)
                    .env("PATH", &path)
                    .env("PYTHONIOENCODING", "utf-8")
                    .env("PYTHONUTF8", "1")
                    .env("DOTNET_CLI_TELEMETRY_OPTOUT", "1")
                    .env("DOTNET_NOLOGO", "1")
                    // couleurs des compilateurs (la console de Notes les affiche)
                    .env("CARGO_TERM_COLOR", "always")
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped());
                no_window(&mut cmd);
                let mut child = match cmd.spawn() {
                    Ok(c) => c,
                    Err(e) => {
                        emit(Output { text: format!("Impossible de lancer {} : {e}\n", prog.display()), err: true, cmd: false });
                        code = None;
                        break;
                    }
                };
                // lecture des sorties ; un programme lancé en arrière-plan peut garder les tuyaux ouverts :
                // les lecteurs préviennent quand ils ont fini, et se taisent dès qu'une autre exécution commence
                let (fin_tx, fin_rx) = std::sync::mpsc::channel::<()>();
                let mut readers = 0;
                for (err, r) in [(false, child.stdout.take().map(|o| Box::new(o) as Box<dyn Read + Send>)), (true, child.stderr.take().map(|o| Box::new(o) as Box<dyn Read + Send>))] {
                    let Some(mut r) = r else { continue };
                    readers += 1;
                    let (emit, state, fin_tx) = (emit.clone(), state.clone(), fin_tx.clone());
                    std::thread::spawn(move || {
                        let mut buf = [0u8; 4096];
                        let mut pending = Vec::new();
                        while let Ok(n) = r.read(&mut buf) {
                            if n == 0 {
                                break;
                            }
                            let text = decode_chunk(&mut pending, &buf[..n]);
                            if !text.is_empty() && state.lock().unwrap_or_else(|e| e.into_inner()).gen == gen {
                                emit(Output { text, err, cmd: false });
                            }
                        }
                        let _ = fin_tx.send(());
                    });
                }
                drop(fin_tx);
                {
                    let mut s = state.lock().unwrap_or_else(|e| e.into_inner());
                    if s.gen != gen {
                        let _ = child.kill();
                        return;
                    }
                    s.stdin = child.stdin.take();
                    s.child = Some(child);
                }
                // attend la fin sans garder le verrou (pour pouvoir arrêter le programme)
                let status = loop {
                    {
                        let mut s = state.lock().unwrap_or_else(|e| e.into_inner());
                        if s.gen != gen {
                            return;
                        }
                        match s.child.as_mut().map(Child::try_wait) {
                            Some(Ok(Some(st))) => break Some(st),
                            Some(Ok(None)) => {}
                            _ => break None,
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(30));
                };
                // le programme est fini : on attend la fin de sa sortie (2 s au plus si un autre programme garde les tuyaux)
                let deadline = Instant::now() + std::time::Duration::from_secs(2);
                for _ in 0..readers {
                    if fin_rx.recv_timeout(deadline.saturating_duration_since(Instant::now())).is_err() {
                        break;
                    }
                }
                {
                    let mut s = state.lock().unwrap_or_else(|e| e.into_inner());
                    s.child = None;
                    s.stdin = None;
                }
                code = status.and_then(|s| s.code());
                if code != Some(0) {
                    break;
                }
            }
            let s = state.lock().unwrap_or_else(|e| e.into_inner());
            if s.gen == gen {
                drop(s);
                done(Exit { code, ms: t0.elapsed().as_millis() as u64, stopped: false });
            }
        });
    }

    /// Arrête le programme en cours. Renvoie vrai s'il y en avait un.
    pub fn stop(&self) -> bool {
        let mut s = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        s.gen += 1;
        s.stdin = None;
        match s.child.take() {
            Some(mut c) => {
                kill_tree(&mut c);
                true
            }
            None => false,
        }
    }

    /// Fin de l'entrée (Ctrl+Z / Ctrl+D) : le programme qui lit jusqu'au bout s'arrête de lire.
    pub fn close_input(&self) -> bool {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).stdin.take().is_some()
    }

    /// Texte tapé dans la console, envoyé au programme (`input()` en Python…).
    pub fn input(&self, text: &str) -> Result<(), String> {
        let mut s = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let stdin = s.stdin.as_mut().ok_or("Aucun programme n'attend de texte.")?;
        stdin.write_all(text.as_bytes()).and_then(|_| stdin.flush()).map_err(|e| e.to_string())
    }
}

/// Commande d'une étape. Sous Windows, les programmes qui écrivent dans la page de code de la console
/// (cmd, .NET, PowerShell, winget…) passent par `cmd /S /C "chcp 65001 & …"` : leurs accents arrivent en UTF-8,
/// et ce qu'on tape dans la console leur parvient correctement.
fn command_for(prog: &Path, args: &[OsString]) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if let Some(line) = utf8_line(prog, args) {
            let mut cmd = Command::new("cmd");
            cmd.raw_arg(format!("/S /C \"{line}\""));
            return cmd;
        }
    }
    let mut cmd = Command::new(prog);
    cmd.args(args);
    cmd
}

/// Programmes lancés par `utf8_line` (ils écrivent dans la page de code de la console, pas en UTF-8).
#[cfg_attr(not(windows), allow(dead_code))]
const CONSOLE_CP: &[&str] = &["cmd", "dotnet", "powershell", "pwsh", "winget", "cscript"];

/// Ligne passée à `cmd /S /C` pour une étape (None : programme lancé directement).
#[cfg_attr(not(windows), allow(dead_code))]
fn utf8_line(prog: &Path, args: &[OsString]) -> Option<String> {
    const CHCP: &str = "chcp 65001 >nul & ";
    if args.len() == 2 && args[0] == SHELL_MARK {
        return Some(format!("{CHCP}{}", args[1].to_string_lossy()));
    }
    let stem = prog_stem(prog);
    if !CONSOLE_CP.contains(&stem.as_str()) {
        return None;
    }
    let mut parts: Vec<String> = Vec::new();
    match args.first() {
        // script .bat : cmd /c "fichier" arguments
        Some(a) if stem == "cmd" && a.eq_ignore_ascii_case("/c") => {}
        _ => parts.push(cmd_quote(&prog.to_string_lossy())),
    }
    let skip = usize::from(stem == "cmd" && args.first().is_some_and(|a| a.eq_ignore_ascii_case("/c")));
    parts.extend(args.iter().skip(skip).map(|a| cmd_quote(&a.to_string_lossy())));
    Some(format!("{CHCP}{}", parts.join(" ")))
}

/// Argument pour une ligne de cmd : entre guillemets s'il contient un espace ou un caractère spécial de cmd.
#[cfg_attr(not(windows), allow(dead_code))]
fn cmd_quote(a: &str) -> String {
    if !a.is_empty() && !a.contains([' ', '\t', '"', '&', '|', '<', '>', '^', '(', ')', '%', '!', ',', ';', '=']) {
        return a.to_string();
    }
    // règles de Windows : les \ avant un " sont doublés, le " est échappé
    let mut out = String::from("\"");
    let mut bs = 0;
    for c in a.chars() {
        match c {
            '\\' => bs += 1,
            '"' => {
                out.push_str(&"\\".repeat(bs * 2 + 1));
                out.push('"');
                bs = 0;
            }
            c => {
                out.push_str(&"\\".repeat(bs));
                out.push(c);
                bs = 0;
            }
        }
    }
    out.push_str(&"\\".repeat(bs * 2));
    out.push('"');
    out
}

/// Fichier cité dans une erreur (`main.c:3:5`, `File "x.py", line 2`…) : chemin absolu,
/// relatif au dossier de l'exécution, ou cherché dans ce dossier (Java ne donne que le nom).
pub fn resolve(cwd: &Path, file: &str) -> Option<PathBuf> {
    let mut f = file.trim().trim_matches('"').to_string();
    if let Some(rest) = f.strip_prefix("file://") {
        f = percent_decode(rest.trim_start_matches('/'));
        if !cfg!(windows) {
            f.insert(0, '/');
        }
    }
    if cfg!(windows) {
        f = strip_drive_slash(&f).to_string();
    }
    if f.is_empty() {
        return None;
    }
    let p = PathBuf::from(&f);
    if p.is_absolute() {
        return p.is_file().then_some(p);
    }
    let direct = cwd.join(&p);
    if direct.is_file() {
        return Some(direct);
    }
    // recherche dans le dossier (5 niveaux, sans les dossiers de compilation)
    let want: Vec<String> = f.split(['/', '\\']).filter(|s| !s.is_empty() && *s != ".").map(str::to_lowercase).collect();
    let name = want.last()?.clone();
    let mut stack = vec![(cwd.to_path_buf(), 0)];
    let mut seen = 0;
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > 20_000 {
                return None;
            }
            let path = e.path();
            let fname = e.file_name().to_string_lossy().to_lowercase();
            if path.is_dir() {
                if depth < 5 && !fname.starts_with('.') && !["node_modules", "target", "bin", "obj", "build", "dist", "__pycache__", "venv"].contains(&fname.as_str()) {
                    stack.push((path, depth + 1));
                }
            } else if fname == name {
                let comps: Vec<String> = path.components().map(|c| c.as_os_str().to_string_lossy().to_lowercase()).collect();
                if comps.ends_with(&want) {
                    return Some(path);
                }
            }
        }
    }
    None
}

/// Maven écrit les chemins Windows « /C:/Users/… » : on retire la barre avant la lettre du disque.
fn strip_drive_slash(f: &str) -> &str {
    let b = f.as_bytes();
    if b.len() >= 3 && (b[0] == b'/' || b[0] == b'\\') && b[1].is_ascii_alphabetic() && b[2] == b':' {
        &f[1..]
    } else {
        f
    }
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Arrête le programme et ceux qu'il a lancés (dotnet run, go run…).
pub fn kill_tree(c: &mut Child) {
    #[cfg(windows)]
    {
        let mut k = Command::new("taskkill");
        k.args(["/PID", &c.id().to_string(), "/T", "/F"]).stdout(Stdio::null()).stderr(Stdio::null());
        no_window(&mut k);
        if k.status().is_ok_and(|s| s.success()) {
            let _ = c.wait();
            return;
        }
    }
    let _ = c.kill();
    let _ = c.wait();
}

/* ------------------------ exécuter dans une fenêtre ------------------------ */

/// Argument écrit dans un fichier .cmd : entre guillemets s'il le faut, `%` doublés.
#[cfg_attr(not(windows), allow(dead_code))]
fn bat_arg(a: &str) -> String {
    let a = a.replace('%', "%%");
    if a.is_empty() || a.contains([' ', '\t', '&', '|', '<', '>', '^', '(', ')', ',', ';', '=', '"']) {
        format!("\"{}\"", a.replace('"', "\"\""))
    } else {
        a
    }
}

/// Script .cmd qui lance les étapes dans une vraie fenêtre de console, puis attend une touche.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn window_script(steps: &[Step], cwd: &Path, title: &str) -> String {
    let title: String = title.chars().filter(|c| !"&|<>^%\"".contains(*c) && !c.is_control()).collect();
    let mut s = String::from("@echo off\r\nchcp 65001 >nul\r\n");
    s += &format!("title Notes - {title}\r\ncd /d {}\r\n", bat_arg(&cwd.to_string_lossy()));
    for (i, (prog, args)) in steps.iter().enumerate() {
        if i > 0 {
            s += "if errorlevel 1 goto fin\r\n";
        }
        let line = if args.len() == 2 && (args[0] == SHELL_MARK || args[0] == "-c") {
            args[1].to_string_lossy().into_owned()
        } else {
            std::iter::once(bat_arg(&prog.to_string_lossy())).chain(args.iter().map(|a| bat_arg(&a.to_string_lossy()))).collect::<Vec<_>>().join(" ")
        };
        s += &format!("echo ^> {}\r\n{line}\r\n", line.replace('^', "^^").replace(['&', '|', '<', '>', '(', ')'], "").replace('%', "%%"));
    }
    s += ":fin\r\necho.\r\necho --- Programme termine (code %errorlevel%). Appuie sur une touche pour fermer. ---\r\npause >nul\r\n";
    s
}

/// Lance les étapes dans une nouvelle fenêtre de console (Console.Clear, ReadKey, couleurs… y marchent).
pub fn start_in_window(steps: &[Step], cwd: &Path, path: &OsString, title: &str) -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        // rangés dans le dossier de Notes plutôt que dans %TEMP% : un script .cmd écrit puis lancé
        // depuis %TEMP% fait partie des comportements que les antivirus jugent suspects
        let dir = TOOLS_DIR
            .get()
            .and_then(|d| d.parent())
            .map(|d| d.join("fenetres"))
            .unwrap_or_else(|| std::env::temp_dir().join("notes-execution").join("fenetres"));
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // anciens scripts (une fenêtre lit le sien pendant qu'elle tourne : on ne réécrit jamais le même)
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.flatten() {
                if e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|d| d.as_secs() > 86_400)) {
                    let _ = std::fs::remove_file(e.path());
                }
            }
        }
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let script = dir.join(format!("lancer-{stamp}.cmd"));
        std::fs::write(&script, window_script(steps, cwd, title)).map_err(|e| e.to_string())?;
        let mut cmd = Command::new("cmd");
        cmd.raw_arg(format!("/S /C \"\"{}\"\"", script.display()));
        if let Some(h) = java_home(path) {
            cmd.env("JAVA_HOME", h);
        }
        cmd.current_dir(cwd)
            .env("PATH", path)
            .env("DOTNET_CLI_TELEMETRY_OPTOUT", "1")
            .env("DOTNET_NOLOGO", "1")
            .creation_flags(CREATE_NEW_CONSOLE)
            .spawn()
            .map_err(|e| format!("Impossible d'ouvrir la fenêtre : {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (steps, cwd, path, title);
        Err("L'exécution dans une fenêtre n'existe que sous Windows.".into())
    }
}

/// Commande winget qui installe un outil.
pub fn install_steps(id: &str, path: &OsString) -> Result<Vec<Step>, String> {
    if !cfg!(windows) {
        return Err("L'installation automatique n'est disponible que sous Windows.".into());
    }
    let tool = TOOLS.iter().find(|t| t.id == id).ok_or("Outil inconnu.")?;
    let winget = which("winget", path).ok_or(
        "winget n'est pas disponible sur ce PC : installe « Programme d'installation d'application » depuis le Microsoft Store, puis réessaie.",
    )?;
    let args = [
        "install", "--id", tool.winget, "-e", "--silent", "--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity",
    ];
    Ok(vec![(winget, args.iter().map(OsString::from).collect())])
}

/// Langages cochés dans l'installeur (`HKCU\Software\Neoofix\Notes\OutilsAInstaller`),
/// effacés après lecture : Notes les installe à son lancement.
pub fn take_pending() -> Vec<String> {
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
        use winreg::RegKey;
        if let Ok(k) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(r"Software\Neoofix\Notes", KEY_READ | KEY_WRITE) {
            if let Ok(v) = k.get_value::<String, _>("OutilsAInstaller") {
                let _ = k.delete_value("OutilsAInstaller");
                return parse_pending(&v);
            }
        }
    }
    Vec::new()
}

/// « python,gcc,,minecraft,inconnu » -> ["python", "gcc", "minecraft"]
#[cfg_attr(not(windows), allow(dead_code))]
fn parse_pending(v: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in v.split(',').map(|s| s.trim().to_ascii_lowercase()) {
        if (id == "minecraft" || TOOLS.iter().any(|t| t.id == id)) && !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

/// Outil qu'une extension fait télécharger (archive .zip, sans installeur), comme Maven.
#[derive(Deserialize, Serialize, Clone)]
pub struct ZipTool {
    pub id: String,
    pub name: String,
    /// Adresse https de l'archive.
    pub url: String,
    /// Dossier des programmes dans l'archive (ex. « apache-maven-3.9.9/bin ») ;
    /// `*` remplace un nom de dossier qui change avec la version (ex. « */bin »).
    pub bin: String,
}

/// Version portable (archive .zip, sans installeur ni droits administrateur) d'un outil de `TOOLS` :
/// utilisée quand winget manque ou échoue.
pub fn portable(id: &str) -> Option<ZipTool> {
    let (name, url, bin) = match id {
        // Temurin 21 (le même JDK que le paquet winget) ; l'adresse renvoie vers la dernière version
        "java" => ("Java (JDK 21)", "https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse", "*/bin"),
        _ => return None,
    };
    Some(ZipTool { id: id.into(), name: name.into(), url: url.into(), bin: bin.into() })
}

/// Dossier `bin` réel : chaque `*` est remplacé par le premier dossier présent (ordre alphabétique).
fn resolve_bin(root: &Path, bin: &str) -> Option<PathBuf> {
    let mut rel = PathBuf::new();
    for part in bin.split(['/', '\\']).filter(|p| !p.is_empty()) {
        if part == "*" {
            let mut dirs: Vec<_> = std::fs::read_dir(root.join(&rel)).ok()?.filter_map(Result::ok).filter(|e| e.path().is_dir()).map(|e| e.file_name()).collect();
            dirs.sort();
            rel.push(dirs.into_iter().next()?);
        } else {
            rel.push(part);
        }
    }
    root.join(&rel).is_dir().then_some(rel)
}


fn valid_tool_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Télécharge et décompresse un outil dans le dossier des outils de Notes.
pub fn install_zip_tool(tool: &ZipTool, mut log: impl FnMut(String)) -> Result<(), String> {
    let root = TOOLS_DIR.get().ok_or("Dossier des outils introuvable.")?;
    if !valid_tool_id(&tool.id) {
        return Err("Identifiant d'outil invalide.".into());
    }
    if !tool.url.starts_with("https://") {
        return Err("L'outil doit être téléchargé en https.".into());
    }
    let bin = Path::new(&tool.bin);
    if bin.is_absolute() || bin.components().any(|c| !matches!(c, std::path::Component::Normal(_))) {
        return Err("Dossier « bin » invalide.".into());
    }
    if tool.bin.split(['/', '\\']).any(|p| p.contains('*') && p != "*") {
        return Err("Dossier « bin » invalide.".into());
    }
    log(format!("Téléchargement de {}…\n", tool.name));
    let mut last = 0u64;
    let file = crate::update::fetch_to_temp(&tool.url, &format!("notes-outil-{}.zip", tool.id), |done, total| {
        if done - last >= 4 * 1024 * 1024 || (total > 0 && done == total) {
            last = done;
            log(if total > 0 { format!("  {} / {} Mo\n", done >> 20, total >> 20) } else { format!("  {} Mo\n", done >> 20) });
        }
    })?;
    log("Décompression…\n".into());
    let dest = root.join(&tool.id);
    let tmp = root.join(format!("{}.part", tool.id));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let res = (|| {
        let f = std::fs::File::open(&file).map_err(|e| e.to_string())?;
        let mut zip = zip::ZipArchive::new(f).map_err(|e| format!("Archive illisible : {e}"))?;
        zip.extract(&tmp).map_err(|e| format!("Décompression impossible : {e}"))?;
        let real = resolve_bin(&tmp, &tool.bin).ok_or_else(|| format!("Le dossier « {} » n'est pas dans l'archive.", tool.bin))?;
        std::fs::write(tmp.join("notes-bin.txt"), real.to_string_lossy().replace('\\', "/")).map_err(|e| e.to_string())?;
        let _ = std::fs::remove_dir_all(&dest);
        std::fs::rename(&tmp, &dest).map_err(|e| e.to_string())
    })();
    let _ = std::fs::remove_file(&file);
    if res.is_err() {
        let _ = std::fs::remove_dir_all(&tmp);
    }
    res?;
    log(format!("{} est installé.\n", tool.name));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jdk_le_plus_recent() {
        let d = std::env::temp_dir().join(format!("notes-jdk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let javac = if cfg!(windows) { "javac.exe" } else { "javac" };
        for (name, v) in [("jdk8", "1.8.0_402"), ("jdk21", "21.0.5"), ("jdk17", "17.0.12"), ("jre25", "25")] {
            let h = d.join(name);
            std::fs::create_dir_all(h.join("bin")).unwrap();
            std::fs::write(h.join("release"), format!("IMPLEMENTOR=\"x\"\nJAVA_VERSION=\"{v}\"\n")).unwrap();
            if !name.starts_with("jre") {
                std::fs::write(h.join("bin").join(javac), "").unwrap();
            }
        }
        assert_eq!(jdk_version(&d.join("jdk8")), Some(8));
        assert_eq!(jdk_version(&d.join("jdk21")), Some(21));
        // le JRE 25 n'a pas javac : c'est le JDK 21 qui gagne
        assert_eq!(best_jdk(["jdk8", "jdk17", "jdk21", "jre25", "absent"].map(|n| d.join(n))), Some(d.join("jdk21")));
        let path = std::env::join_paths([d.join("jdk8").join("bin"), d.join("jdk21").join("bin")]).unwrap();
        assert_eq!(java_home(&path), Some(d.join("jdk21")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn outils_portables() {
        let d = std::env::temp_dir().join(format!("notes-bin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("jdk-21.0.5+11").join("bin")).unwrap();
        std::fs::write(d.join("LISEZMOI.txt"), "x").unwrap();
        assert_eq!(resolve_bin(&d, "*/bin"), Some(PathBuf::from("jdk-21.0.5+11").join("bin")));
        assert_eq!(resolve_bin(&d, "jdk-21.0.5+11/bin"), Some(PathBuf::from("jdk-21.0.5+11").join("bin")));
        assert_eq!(resolve_bin(&d, "*/lib"), None);
        let _ = std::fs::remove_dir_all(&d);
        let j = portable("java").unwrap();
        assert!(j.url.starts_with("https://") && j.bin == "*/bin");
        assert!(portable("python").is_none());
    }

    #[test]
    fn script_de_fenetre() {
        let steps = vec![
            (PathBuf::from(r"C:\Program Files\gcc\g++.exe"), vec![OsString::from(r"C:\Mes 100% projets\main.cpp"), OsString::from("-o"), OsString::from(r"C:\t\main.exe")]),
            (PathBuf::from(r"C:\t\main.exe"), vec![]),
        ];
        let s = window_script(&steps, Path::new(r"C:\Mes projets"), "main.cpp & co");
        assert!(s.starts_with("@echo off\r\nchcp 65001 >nul\r\ntitle Notes - main.cpp  co\r\ncd /d \"C:\\Mes projets\"\r\n"), "{s}");
        assert!(s.contains("\r\n\"C:\\Program Files\\gcc\\g++.exe\" \"C:\\Mes 100%% projets\\main.cpp\" -o C:\\t\\main.exe\r\nif errorlevel 1 goto fin\r\n"), "{s}");
        assert!(s.contains("\r\nC:\\t\\main.exe\r\n:fin\r\n"), "{s}");
        assert!(s.ends_with("pause >nul\r\n"));
        // commande de projet : la ligne est gardée telle quelle
        let s = window_script(&[shell_step("dotnet run && echo ok")], Path::new("C:\\p"), "test");
        assert!(s.contains("echo ^> dotnet run  echo ok\r\ndotnet run && echo ok\r\n"), "{s}");
    }

    #[test]
    fn langages_de_l_installeur() {
        assert_eq!(parse_pending("python,gcc,,minecraft,inconnu,python,"), vec!["python", "gcc", "minecraft"]);
        assert!(parse_pending("").is_empty());
    }

    #[test]
    fn ligne_affichee() {
        let (p, a) = shell_step("mvn -B package");
        assert_eq!(shown(&p, &a), "mvn -B package");
        assert_eq!(shown(Path::new("/usr/bin/gcc"), &[OsString::from("/tmp/a b/mon fichier.c")]), "gcc \"mon fichier.c\"");
    }

    #[test]
    #[cfg(unix)]
    fn commande_de_projet() {
        let dir = std::env::temp_dir().join(format!("notes-shell-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let r = Runner::default();
        let out = Arc::new(Mutex::new(String::new()));
        let (tx, rx) = std::sync::mpsc::channel();
        let o = out.clone();
        r.start(vec![shell_step("echo un && echo \"deux trois\"")], dir.clone(), fresh_path(), move |x| o.lock().unwrap().push_str(&x.text), move |e| tx.send(e.code).unwrap());
        assert_eq!(rx.recv_timeout(std::time::Duration::from_secs(10)).unwrap(), Some(0));
        let text = out.lock().unwrap().clone();
        assert!(text.contains("> echo un") && text.contains("deux trois"), "{text}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn decodage_des_sorties() {
        let mut p = Vec::new();
        let e = "é".as_bytes();
        assert_eq!(decode_chunk(&mut p, &[b'a', e[0]]), "a");
        assert_eq!(decode_chunk(&mut p, &[e[1], b'b']), "éb");
        assert_eq!(decode_chunk(&mut p, &[0xE9, b'!']), "é!");
    }

    #[test]
    fn plan_d_execution() {
        let path = std::env::var_os("PATH").unwrap_or_default();
        assert!(plan(Path::new("x.inconnu"), Path::new("."), &path).is_err());
        assert_eq!(tool_for("cpp").unwrap().id, "gcc");
        // un outil absent est signalé avec son identifiant (pour proposer de l'installer)
        let empty = OsString::new();
        let err = plan(Path::new("a.java"), Path::new("."), &empty).unwrap_err();
        assert!(err.starts_with("MANQUE:java:"), "{err}");
    }

    #[test]
    #[cfg(unix)]
    fn lancer_un_script() {
        let dir = std::env::temp_dir().join(format!("notes-run-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("t.sh");
        std::fs::write(&f, "read x\necho \"lu: $x\"\necho erreur >&2\nexit 3\n").unwrap();
        let path = fresh_path();
        let steps = plan(&f, &dir, &path).unwrap();
        let r = Runner::default();
        let out = Arc::new(Mutex::new(String::new()));
        let (tx, rx) = std::sync::mpsc::channel();
        let o = out.clone();
        r.start(steps, dir.clone(), path, move |x| o.lock().unwrap().push_str(&x.text), move |e| tx.send(e.code).unwrap());
        // attend que le programme soit prêt à lire
        for _ in 0..100 {
            if r.input("salut\n").is_ok() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        let code = rx.recv_timeout(std::time::Duration::from_secs(10)).unwrap();
        assert_eq!(code, Some(3));
        let text = out.lock().unwrap().clone();
        assert!(text.contains("lu: salut") && text.contains("erreur"), "{text}");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

#[cfg(test)]
mod tests_ide {
    use super::*;

    fn tmp(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("notes-ide-{nom}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// Lance des étapes et renvoie (code, sortie).
    /// `entree` : (texte attendu dans la sortie, texte tapé ensuite, puis fin de l'entrée).
    #[cfg_attr(not(unix), allow(dead_code))]
    fn lancer(steps: Vec<Step>, cwd: &Path, entree: Option<(&str, &str)>) -> (Option<i32>, String) {
        let r = Runner::default();
        let out = Arc::new(Mutex::new(String::new()));
        let (tx, rx) = std::sync::mpsc::channel();
        let o = out.clone();
        r.start(steps, cwd.to_path_buf(), fresh_path(), move |x| o.lock().unwrap().push_str(&x.text), move |e| tx.send(e.code).unwrap());
        if let Some((attendu, t)) = entree {
            for _ in 0..3000 {
                if out.lock().unwrap().contains(attendu) && r.input(t).is_ok() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            r.close_input();
        }
        let code = rx.recv_timeout(std::time::Duration::from_secs(120)).expect("le programme ne s'est pas terminé");
        let text = out.lock().unwrap().clone();
        (code, text)
    }

    #[test]
    fn arguments_du_programme() {
        let v = |s: &str| split_args(s).into_iter().map(|a| a.into_string().unwrap()).collect::<Vec<_>>();
        assert_eq!(v(r#"un "deux trois"  'quatre cinq' C:\Mes\x.txt """#), vec!["un", "deux trois", "quatre cinq", r"C:\Mes\x.txt", ""]);
        assert!(v("   ").is_empty());
        assert_eq!(v(r#"--nom="Jean Dupont" é"#), vec!["--nom=Jean Dupont", "é"]);
        // dotnet run / cargo run : les arguments du programme vont après « -- »
        let mut steps = vec![(PathBuf::from(r"C:\dotnet\dotnet.exe"), vec![OsString::from("run"), OsString::from("a.cs")])];
        add_program_args(&mut steps, split_args("x y"));
        assert_eq!(steps[0].1, ["run", "a.cs", "--", "x", "y"].map(OsString::from));
        let mut steps = vec![(PathBuf::from("gcc"), vec![]), (PathBuf::from("prog"), vec![])];
        add_program_args(&mut steps, split_args("1 2"));
        assert!(steps[0].1.is_empty() && steps[1].1 == ["1", "2"].map(OsString::from));
    }

    #[test]
    fn console_en_utf8_sous_windows() {
        let o = |s: &str| OsString::from(s);
        // commande de projet : la ligne est gardée telle quelle
        let (p, a) = (PathBuf::from("cmd"), vec![o(SHELL_MARK), o("mvn -B package && echo ok")]);
        assert_eq!(utf8_line(&p, &a).unwrap(), "chcp 65001 >nul & mvn -B package && echo ok");
        // .NET, PowerShell : programme et arguments entre guillemets si besoin
        let l = utf8_line(Path::new(r"C:\Program Files\dotnet\dotnet.exe"), &[o("run"), o(r"C:\Mes projets & co\Program.cs")]).unwrap();
        assert_eq!(l, r#"chcp 65001 >nul & "C:\Program Files\dotnet\dotnet.exe" run "C:\Mes projets & co\Program.cs""#);
        // script .bat
        let l = utf8_line(Path::new("cmd"), &[o("/c"), o(r"C:\a b\x.bat"), o("1")]).unwrap();
        assert_eq!(l, r#"chcp 65001 >nul & "C:\a b\x.bat" 1"#);
        // les autres programmes sont lancés directement
        assert!(utf8_line(Path::new(r"C:\Python\python.exe"), &[o("-u"), o("x.py")]).is_none());
        assert_eq!(cmd_quote(r"C:\dossier\"), r"C:\dossier\");
        assert_eq!(cmd_quote(r"C:\mon dossier\"), r#""C:\mon dossier\\""#);
        assert_eq!(cmd_quote(r#"dit "oui""#), r#""dit \"oui\"""#);
        assert_eq!(cmd_quote(""), r#""""#);
    }

    #[test]
    fn fichiers_cites_dans_les_erreurs() {
        let d = tmp("resolve");
        std::fs::create_dir_all(d.join("src/com/exemple")).unwrap();
        std::fs::create_dir_all(d.join("target")).unwrap();
        std::fs::write(d.join("src/com/exemple/Main.java"), "").unwrap();
        std::fs::write(d.join("target/Main.java"), "").unwrap();
        std::fs::write(d.join("main.go"), "").unwrap();
        std::fs::create_dir_all(d.join("mon dossier")).unwrap();
        std::fs::write(d.join("mon dossier/a.js"), "").unwrap();
        assert_eq!(resolve(&d, "./main.go"), Some(d.join("./main.go")));
        // Java ne donne que le nom de la classe : on cherche (pas dans target/)
        assert_eq!(resolve(&d, "Main.java"), Some(d.join("src/com/exemple/Main.java")));
        assert_eq!(resolve(&d, r"exemple\Main.java"), Some(d.join("src/com/exemple/Main.java")));
        let abs = d.join("mon dossier/a.js");
        assert_eq!(resolve(Path::new("/"), &abs.to_string_lossy()), Some(abs.clone()));
        // Node : file:///…/mon%20dossier/a.js
        let url = format!("file:///{}", abs.to_string_lossy().trim_start_matches('/').replace(' ', "%20"));
        assert_eq!(resolve(Path::new("/"), &url), Some(abs));
        assert_eq!(resolve(&d, "absent.py"), None);
        assert_eq!(resolve(&d, ""), None);
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn projets_reconnus() {
        assert!(has_main("#include <stdio.h>\n\nint main(void) {\n") && has_main("  int main (int argc, char** argv)"));
        assert!(!has_main("int additionner(int a, int b);\n// int mainly\n"));
        assert_eq!(java_package("// package faux;\n/* x */\npackage com.exemple.jeu;\n\npublic class A {}").as_deref(), Some("com.exemple.jeu"));
        assert_eq!(java_package("public class Main {}"), None);
        let d = tmp("plan");
        let path = fresh_path();
        // Go avec go.mod : go run . (tous les fichiers du module)
        std::fs::write(d.join("go.mod"), "module x\n").unwrap();
        std::fs::write(d.join("main.go"), "package main\n").unwrap();
        if which("go", &path).is_some() {
            let s = plan(&d.join("main.go"), &d.join("out"), &path).unwrap();
            assert_eq!(s[0].1, ["run", "."].map(OsString::from));
        }
        // Rust dans un projet Cargo : cargo run
        std::fs::create_dir_all(d.join("r/src/bin")).unwrap();
        std::fs::write(d.join("r/Cargo.toml"), "[package]\n").unwrap();
        if which("cargo", &path).is_some() {
            let s = plan(&d.join("r/src/main.rs"), &d.join("out"), &path).unwrap();
            assert!(s.len() == 1 && s[0].1[0] == "run" && s[0].1[2] == d.join("r/Cargo.toml"));
            let s = plan(&d.join("r/src/bin/outil.rs"), &d.join("out"), &path).unwrap();
            assert!(s[0].1.ends_with(&["--bin", "outil"].map(OsString::from)));
        }
        // un outil absent : message clair, sans proposition d'installation s'il n'est pas dans TOOLS
        let err = plan(Path::new("x.lua"), Path::new("."), &OsString::new()).unwrap_err();
        assert!(err.starts_with("MANQUE::Lua n'est pas installé"), "{err}");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn c_en_plusieurs_fichiers() {
        let path = fresh_path();
        if which("gcc", &path).is_none() {
            return;
        }
        let d = tmp("c");
        std::fs::create_dir_all(d.join("mon projet/src")).unwrap();
        std::fs::create_dir_all(d.join("mon projet/include")).unwrap();
        std::fs::write(d.join("mon projet/include/outils.h"), "int additionner(int a, int b);\n").unwrap();
        std::fs::write(d.join("mon projet/src/outils.c"), "#include \"outils.h\"\nint additionner(int a, int b) { return a + b; }\n").unwrap();
        std::fs::write(d.join("mon projet/src/autre.c"), "int main(void) { return 9; }\n").unwrap();
        let main = d.join("mon projet/src/main.c");
        std::fs::write(&main, "#include <stdio.h>\n#include \"outils.h\"\n\nint main(void) {\n    char nom[50];\n    scanf(\"%49s\", nom);\n    printf(\"%d — bonjour %s\\n\", additionner(2, 3), nom);\n    return 0;\n}\n").unwrap();
        let steps = plan(&main, &d.join("out"), &path).unwrap();
        let (code, text) = lancer(steps, main.parent().unwrap(), Some(("> main", "Zoé\n")));
        assert_eq!(code, Some(0), "{text}");
        assert!(text.contains("5 — bonjour Zoé"), "{text}");
        // erreur de compilation : en couleur, avec fichier:ligne:colonne
        std::fs::write(&main, "int main(void) {\n    return x;\n}\n").unwrap();
        let (code, text) = lancer(plan(&main, &d.join("out"), &path).unwrap(), main.parent().unwrap(), None);
        assert_ne!(code, Some(0));
        assert!(text.contains("main.c:2:12") && text.contains("\x1b["), "{text}");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn java_avec_un_package() {
        let path = fresh_path();
        if which("javac", &path).is_none() {
            return;
        }
        let d = tmp("java");
        let pk = d.join("src/fr/notes");
        std::fs::create_dir_all(&pk).unwrap();
        std::fs::write(pk.join("Salut.java"), "package fr.notes;\npublic class Salut {\n  public static String message(String n) { return \"Bonjour \" + n + \" !\"; }\n}\n").unwrap();
        let main = pk.join("Main.java");
        std::fs::write(&main, "package fr.notes;\npublic class Main {\n  public static void main(String[] a) {\n    System.out.println(Salut.message(a[0]));\n    System.out.println(Salut.message(\"Éloïse\"));\n  }\n}\n").unwrap();
        let mut steps = plan(&main, &d.join("out"), &path).unwrap();
        assert_eq!(steps.len(), 2);
        add_program_args(&mut steps, split_args("\"Zoe Lemaitre\""));
        let (code, text) = lancer(steps, &pk, None);
        assert_eq!(code, Some(0), "{text}");
        assert!(text.contains("Bonjour Zoe Lemaitre !") && text.contains("Bonjour Éloïse !"), "{text}");
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn python_et_node() {
        let path = fresh_path();
        let d = tmp("py");
        if which("python3", &path).is_some() || which("python", &path).is_some() {
            let f = d.join("bonjour.py");
            std::fs::write(&f, "import sys\nnom = input('Nom ? ')\nprint(f'Bonjour {nom} ! {sys.argv[1:]}')\nraise ValueError('oups')\n").unwrap();
            let mut steps = plan(&f, &d, &path).unwrap();
            add_program_args(&mut steps, split_args("a 'b c'"));
            let (code, text) = lancer(steps, &d, Some(("> ", "Zoé\n")));
            assert_eq!(code, Some(1));
            assert!(text.contains("Bonjour Zoé ! ['a', 'b c']") && text.contains("bonjour.py\", line 4") && text.contains("ValueError: oups"), "{text}");
        }
        if which("node", &path).is_some() {
            let f = d.join("a.js");
            std::fs::write(&f, "console.log('é' + process.argv.slice(2).join('|'));\n").unwrap();
            let mut steps = plan(&f, &d, &path).unwrap();
            add_program_args(&mut steps, split_args("x \"y z\""));
            let (code, text) = lancer(steps, &d, None);
            assert_eq!(code, Some(0));
            assert!(text.contains("éx|y z"), "{text}");
        }
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn programme_en_arriere_plan() {
        // un programme lancé en arrière-plan garde les tuyaux ouverts : la fin est quand même signalée
        let d = tmp("bg");
        let t0 = Instant::now();
        let (code, text) = lancer(vec![shell_step("sleep 20 & echo fini")], &d, None);
        assert_eq!(code, Some(0));
        assert!(text.contains("fini"), "{text}");
        assert!(t0.elapsed().as_secs() < 10, "{:?}", t0.elapsed());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn fin_de_l_entree() {
        let d = tmp("eof");
        let (code, text) = lancer(vec![shell_step("n=0; while read l; do n=$((n+1)); done; echo \"lignes: $n\"")], &d, Some(("> ", "a\nb\nc\n")));
        assert_eq!(code, Some(0));
        assert!(text.contains("lignes: 3"), "{text}");
        std::fs::remove_dir_all(&d).unwrap();
    }
}

#[cfg(test)]
mod essai_zip {
    #[test]
    #[ignore]
    fn telecharger_maven() {
        let dir = std::env::temp_dir().join("notes-outils-essai");
        let _ = std::fs::remove_dir_all(&dir);
        super::set_tools_dir(dir.clone());
        let t = super::ZipTool { id: "maven".into(), name: "Maven".into(), url: "https://archive.apache.org/dist/maven/maven-3/3.9.9/binaries/apache-maven-3.9.9-bin.zip".into(), bin: "apache-maven-3.9.9/bin".into() };
        super::install_zip_tool(&t, |m| print!("{m}")).unwrap();
        assert!(super::downloaded("maven"));
        assert!(dir.join("maven/apache-maven-3.9.9/bin/mvn.cmd").is_file());
        // le dossier bin est ajouté au PATH (après celui du système)
        let p = super::fresh_path();
        assert!(std::env::split_paths(&p).any(|d| d == dir.join("maven/apache-maven-3.9.9/bin")));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn chemin_maven_windows() {
        assert_eq!(super::strip_drive_slash("/C:/Users/A/Projets Notes/Test/src/Test.java"), "C:/Users/A/Projets Notes/Test/src/Test.java");
        assert_eq!(super::strip_drive_slash("src/Test.java"), "src/Test.java");
        assert_eq!(super::strip_drive_slash("/home/a/Test.java"), "/home/a/Test.java");
    }
}
