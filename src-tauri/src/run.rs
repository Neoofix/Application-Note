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
        for parent in [pf.join("Eclipse Adoptium"), pf.join("Java")] {
            if let Ok(rd) = std::fs::read_dir(parent) {
                dirs.extend(rd.filter_map(Result::ok).map(|e| e.path().join("bin")));
            }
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
    let mut seen = std::collections::HashSet::new();
    dirs.retain(|d| !d.as_os_str().is_empty() && seen.insert(d.to_string_lossy().to_lowercase()));
    std::env::join_paths(dirs).unwrap_or_default()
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

/// Étapes pour lancer un fichier : (programme, arguments). Compiler puis exécuter pour C, C++, Rust.
pub fn plan(file: &Path, out_dir: &Path, path: &OsString) -> Result<Vec<Step>, String> {
    let ext = file.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    let f = file.as_os_str().to_os_string();
    let need = |exe: &str| -> Result<PathBuf, String> {
        which(exe, path).ok_or_else(|| {
            let t = tool_for(&ext).map(|t| t.name).unwrap_or(exe);
            format!("MANQUE:{}:{t} n'est pas installé.", tool_for(&ext).map(|t| t.id).unwrap_or(""))
        })
    };
    let stem = file.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "programme".into());
    let exe_out = out_dir.join(if cfg!(windows) { format!("{stem}.exe") } else { stem });
    let os = |s: &str| OsString::from(s);
    Ok(match ext.as_str() {
        "py" | "pyw" => match which("python", path) {
            Some(p) => vec![(p, vec![os("-u"), f])],
            None => vec![(need("py")?, vec![os("-3"), os("-u"), f])],
        },
        "js" | "mjs" | "cjs" => vec![(need("node")?, vec![f])],
        "ts" | "mts" => vec![(need("node")?, vec![os("--experimental-strip-types"), os("--no-warnings"), f])],
        "c" => vec![(need("gcc")?, vec![f, os("-o"), exe_out.clone().into()]), (exe_out, vec![])],
        "cpp" | "cc" | "cxx" => vec![(need("g++")?, vec![f, os("-std=c++20"), os("-o"), exe_out.clone().into()]), (exe_out, vec![])],
        "rs" => vec![(need("rustc")?, vec![f, os("-o"), exe_out.clone().into()]), (exe_out, vec![])],
        "cs" => vec![(need("dotnet")?, vec![os("run"), f])],
        "java" => vec![(need("java")?, vec![f])],
        "go" => vec![(need("go")?, vec![os("run"), f])],
        "php" => vec![(need("php")?, vec![f])],
        "rb" => vec![(need("ruby")?, vec![f])],
        "lua" => vec![(need("lua")?, vec![f])],
        "dart" => vec![(need("dart")?, vec![os("run"), f])],
        "sh" => vec![(need("bash")?, vec![f])],
        "bat" | "cmd" if cfg!(windows) => vec![(PathBuf::from("cmd"), vec![os("/c"), f])],
        "ps1" if cfg!(windows) => vec![(PathBuf::from("powershell"), vec![os("-NoProfile"), os("-ExecutionPolicy"), os("Bypass"), os("-File"), f])],
        _ => return Err("Notes ne sait pas lancer ce type de fichier.".into()),
    })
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
    if let Some(h) = std::env::var_os("JAVA_HOME").filter(|h| !h.is_empty()) {
        return Some(PathBuf::from(h));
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
fn no_window(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}
#[cfg(not(windows))]
fn no_window(_: &mut Command) {}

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
                let mut cmd = Command::new(&prog);
                add_args(&mut cmd, &args);
                if let Some(h) = &java_home {
                    cmd.env("JAVA_HOME", h);
                }
                cmd.current_dir(&cwd)
                    .env("PATH", &path)
                    .env("PYTHONIOENCODING", "utf-8")
                    .env("PYTHONUTF8", "1")
                    .env("DOTNET_CLI_TELEMETRY_OPTOUT", "1")
                    .env("DOTNET_NOLOGO", "1")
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
                let readers: Vec<_> = [child.stdout.take().map(|o| Box::new(o) as Box<dyn Read + Send>), child.stderr.take().map(|o| Box::new(o) as Box<dyn Read + Send>)]
                    .into_iter()
                    .enumerate()
                    .filter_map(|(i, r)| r.map(|r| (i == 1, r)))
                    .map(|(err, mut r)| {
                        let emit = emit.clone();
                        std::thread::spawn(move || {
                            let mut buf = [0u8; 4096];
                            let mut pending = Vec::new();
                            while let Ok(n) = r.read(&mut buf) {
                                if n == 0 {
                                    break;
                                }
                                let text = decode_chunk(&mut pending, &buf[..n]);
                                if !text.is_empty() {
                                    emit(Output { text, err, cmd: false });
                                }
                            }
                        })
                    })
                    .collect();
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
                for r in readers {
                    let _ = r.join();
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

    /// Texte tapé dans la console, envoyé au programme (`input()` en Python…).
    pub fn input(&self, text: &str) -> Result<(), String> {
        let mut s = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let stdin = s.stdin.as_mut().ok_or("Aucun programme n'attend de texte.")?;
        stdin.write_all(text.as_bytes()).and_then(|_| stdin.flush()).map_err(|e| e.to_string())
    }
}

/// Arguments d'une étape ; une ligne de `shell_step` est passée à cmd sans être retouchée.
fn add_args(cmd: &mut Command, args: &[OsString]) {
    #[cfg(windows)]
    if args.len() == 2 && args[0] == SHELL_MARK {
        use std::os::windows::process::CommandExt;
        cmd.raw_arg(format!("{SHELL_MARK} \"{}\"", args[1].to_string_lossy()));
        return;
    }
    cmd.args(args);
}

/// Arrête le programme et ceux qu'il a lancés (dotnet run, go run…).
fn kill_tree(c: &mut Child) {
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
fn bat_arg(a: &str) -> String {
    let a = a.replace('%', "%%");
    if a.is_empty() || a.contains([' ', '\t', '&', '|', '<', '>', '^', '(', ')', ',', ';', '=', '"']) {
        format!("\"{}\"", a.replace('"', "\"\""))
    } else {
        a
    }
}

/// Script .cmd qui lance les étapes dans une vraie fenêtre de console, puis attend une touche.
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
        let dir = std::env::temp_dir().join("notes-execution").join("fenetres");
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
#[derive(Deserialize, Clone)]
pub struct ZipTool {
    pub id: String,
    pub name: String,
    /// Adresse https de l'archive.
    pub url: String,
    /// Dossier des programmes dans l'archive (ex. « apache-maven-3.9.9/bin »).
    pub bin: String,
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
        if !tmp.join(bin).is_dir() {
            return Err(format!("Le dossier « {} » n'est pas dans l'archive.", tool.bin));
        }
        std::fs::write(tmp.join("notes-bin.txt"), &tool.bin).map_err(|e| e.to_string())?;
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
}
