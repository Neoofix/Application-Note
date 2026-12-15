"use strict";

/* ================== Partie IDE : exécuter le code ==================
   Bouton « Exécuter » (F5) : le Rust lance le programme (en compilant d'abord
   pour C, C++, Rust) et envoie sa sortie au fil de l'eau dans la console. */

const con = {
  box: $("console"), out: $("conOut"), input: $("conIn"), state: $("conState"), grip: $("conGrip"),
  running: false, installing: null, height: 230, wanted: false,
  /** Promesses qui attendent la fin du programme (commandes lancées par les extensions). */
  waiters: [],
  /** Dernière exécution : { id } (note), { ref } (commande de projet) ; `cwd`, `file`, `temp` pour les liens des erreurs. */
  last: null, cwd: null,
  /** Lignes tapées (↑ / ↓ pour les retrouver). */
  history: [], hIdx: -1, draft: "",
  /** Erreurs repérées dans la sortie : { file, line, col, text }. */
  problems: [],
};
/** Outils ajoutés par les extensions (téléchargés en .zip) : id -> { id, name, url, bin, exes, langs }. */
const extTools = new Map();
const extToolExes = () => Object.fromEntries([...extTools.values()].map((t) => [t.id, t.exes || []]));

/** Réglages de la partie IDE (dans ce navigateur : ils ne concernent pas les notes). */
const ide = (() => {
  let v = {};
  try { v = JSON.parse(localStorage.getItem("notes.ide") || "{}") || {}; } catch { v = {}; }
  return {
    get: (k, def) => (v[k] === undefined ? def : v[k]),
    set(k, val) { v[k] = val; try { localStorage.setItem("notes.ide", JSON.stringify(v)); } catch { /* plein */ } },
  };
})();

/** Langages que Notes sait lancer (ou ouvrir, pour le HTML). */
const RUNNABLE = new Set(["py", "pyw", "js", "mjs", "cjs", "ts", "mts", "c", "cpp", "cc", "cxx", "cs", "java", "go", "rs", "php", "rb", "lua", "dart", "sh", "bat", "cmd", "ps1", "html", "htm", "pl", "r", "jl", "zig", "groovy", "swift", "vbs"]);
const isRunnable = (n) => !!n && RUNNABLE.has(noteExt(n));

function showConsole(show = true) {
  con.wanted = show;
  con.box.hidden = !show;
  if (show) con.box.style.height = con.height + "px";
  requestAnimationFrame(() => { if (!el.codeHost.hidden) code.refresh(); });
}
/** La console n'est visible que sur une note de code qu'on peut lancer (ou pendant une installation). */
function syncConsole(runnable) {
  renderArgsBtn();
  const show = con.wanted && (runnable || con.running || !!con.installing);
  if (con.box.hidden === !show) return;
  con.box.hidden = !show;
  if (show) con.box.style.height = con.height + "px";
}

/* ---------- Sortie de la console ----------
   Couleurs ANSI (\x1b[31m…), retours chariot des barres de progression (\r), retour arrière,
   et liens « fichier:ligne » cliquables dans les erreurs. Chaque ligne est un <span class="cl">. */
const term = { line: null, segs: [], sgr: {}, pending: "", cr: false, count: 0 };
const MAX_LINES = 5000;
const ANSI_RE = /\x1b\[([0-9;:?<>=]*)([ -\/]*[@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()*+][0-9A-Za-z]|\x1b[@-Z\\-_]|\r\n|\r|\n|\x08|[\x00-\x07\x0b\x0c\x0e-\x1a\x1c-\x1f]/g;
const ANSI_PALETTE = ["#4b4b55", "#ff6b6b", "#5fd38d", "#ffcf3f", "#82aaff", "#c792ea", "#89ddff", "#d0d0d8"];
const ANSI_BRIGHT = ["#8a8a96", "#ff8f8f", "#8ce0aa", "#ffe07a", "#a8c4ff", "#dbb4f3", "#b2ecff", "#ffffff"];
function ansi256(n) {
  if (n < 8) return ANSI_PALETTE[n];
  if (n < 16) return ANSI_BRIGHT[n - 8];
  if (n >= 232) { const g = 8 + (n - 232) * 10; return `rgb(${g},${g},${g})`; }
  n -= 16;
  const c = (x) => (x ? 55 + x * 40 : 0);
  return `rgb(${c(Math.floor(n / 36))},${c(Math.floor(n / 6) % 6)},${c(n % 6)})`;
}
/** Applique un code SGR (couleur, gras…) ; les couleurs de fond sont ignorées. */
function applySgr(params) {
  const p = params === "" ? [0] : params.split(/[;:]/).map((x) => +x || 0);
  const s = { ...term.sgr };
  for (let i = 0; i < p.length; i++) {
    const n = p[i];
    if (n === 0) { for (const k of Object.keys(s)) delete s[k]; }
    else if (n === 1) s.b = true;
    else if (n === 2) s.dim = true;
    else if (n === 3) s.i = true;
    else if (n === 4) s.u = true;
    else if (n === 22) { delete s.b; delete s.dim; }
    else if (n === 23) delete s.i;
    else if (n === 24) delete s.u;
    else if (n >= 30 && n <= 37) s.fg = ANSI_PALETTE[n - 30];
    else if (n >= 90 && n <= 97) s.fg = ANSI_BRIGHT[n - 90];
    else if (n === 39) delete s.fg;
    else if (n === 38 || n === 48) {
      let col = null;
      if (p[i + 1] === 5) { col = ansi256(p[i + 2] || 0); i += 2; }
      else if (p[i + 1] === 2) { col = `rgb(${p[i + 2] || 0},${p[i + 3] || 0},${p[i + 4] || 0})`; i += 4; }
      if (n === 38 && col) s.fg = col;
    }
  }
  term.sgr = s;
}
const styleOf = (s) => (s.fg ? `color:${s.fg};` : "") + (s.b ? "font-weight:700;" : "") + (s.dim ? "opacity:.65;" : "") + (s.i ? "font-style:italic;" : "") + (s.u ? "text-decoration:underline;" : "");

/* Liens vers le code dans les erreurs. Chaque motif donne [fichier, ligne, colonne]. */
const CODE_EXT = "py|pyw|js|mjs|cjs|jsx|ts|mts|tsx|c|h|cc|cpp|cxx|hpp|hh|hxx|cs|vb|fs|java|kt|kts|scala|groovy|go|rs|php|rb|lua|dart|swift|zig|pl|pm|r|jl|sh|bat|cmd|ps1|psm1|html?|css|scss|vue|svelte|json|xml|ya?ml|toml|ini|sql|md|txt|csproj|gradle|mk|cmake";
const LINK_RES = [
  // Python : File "C:\x\main.py", line 12
  [/File "([^"]+)", line (\d+)/g, (m) => [m[1], m[2], 0]],
  // .NET : …\Program.cs(12,5): error CS1002   /  in C:\x\Program.cs:line 12
  [new RegExp(`((?:[A-Za-z]:)?[^\\s"'<>|*?():]*\\.(?:${CODE_EXT}))\\((\\d+),(\\d+)(?:,\\d+,\\d+)?\\)`, "gi"), (m) => [m[1], m[2], m[3]]],
  [new RegExp(` in ((?:[A-Za-z]:)?[^"<>|*?:]+\\.(?:${CODE_EXT})):line (\\d+)`, "gi"), (m) => [m[1], m[2], 0]],
  // Java : at fr.x.Main.main(Main.java:12)
  [/\(([\w$-]+\.(?:java|kt|scala|groovy)):(\d+)\)/g, (m) => [m[1], m[2], 0]],
  // GCC, rustc, Go, Node, javac… : chemin/fichier.ext:ligne(:colonne)
  [new RegExp(`((?:file:\\/\\/\\/?)?(?:[A-Za-z]:[\\\\/])?(?:[^\\s"'<>|*?:()\\[\\],;]+[\\\\/])*[^\\s"'<>|*?:()\\[\\],;\\\\/]+\\.(?:${CODE_EXT})):(\\d+)(?::(\\d+))?(?![\\w.])`, "gi"), (m) => [m[1], m[2], m[3]]],
];
function findLinks(text) {
  const out = [];
  for (const [re, get] of LINK_RES) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(text));) {
      const a = m.index, b = a + m[0].length;
      if (out.some((l) => a < l.b && b > l.a)) continue;
      const [file, line, col] = get(m);
      out.push({ a, b, file, line: +line, col: +col || 0 });
    }
  }
  return out.sort((x, y) => x.a - y.a);
}

/** Réécrit la ligne en cours (morceaux colorés + liens). */
function drawLine() {
  const text = term.segs.map((s) => s.t).join("");
  const links = text.length < 2000 ? findLinks(text) : [];
  let html = "", pos = 0, li = 0;
  for (const s of term.segs) {
    let a = 0;
    while (a < s.t.length) {
      const abs = pos + a;
      while (li < links.length && links[li].b <= abs) li++;
      const l = links[li];
      let b = s.t.length;
      if (l && l.a > abs) b = Math.min(b, l.a - pos);
      else if (l) b = Math.min(b, l.b - pos);
      const part = esc(s.t.slice(a, b));
      const attrs = (s.cls ? ` class="${s.cls}"` : "") + (s.st ? ` style="${s.st}"` : "");
      const inner = attrs ? `<span${attrs}>${part}</span>` : part;
      html += l && l.a <= abs ? `<a class="c-link" data-file="${esc(l.file)}" data-line="${l.line}" data-col="${l.col}" data-tip="Ouvrir à la ligne ${l.line}">${inner}</a>` : inner;
      a = b;
    }
    pos += s.t.length;
  }
  term.line.innerHTML = html;
  return { text, links };
}
function newLine() {
  term.line = document.createElement("span");
  term.line.className = "cl";
  term.segs = [];
  con.out.appendChild(term.line);
  term.count++;
  if (term.count > MAX_LINES) {
    // on garde les dernières lignes
    let extra = term.count - MAX_LINES;
    while (extra-- > 0 && con.out.firstChild) con.out.firstChild.remove();
    term.count = MAX_LINES;
  }
}
/** Ligne terminée : on note les erreurs qui pointent vers un fichier. */
function endLine() {
  if (!term.line) newLine();
  const { text, links } = drawLine();
  term.line.appendChild(document.createTextNode("\n"));
  for (const l of links) if (con.problems.length < 500) con.problems.push({ ...l, text: text.trim() });
  if (/^\s*\w*(?:Error|Exception|Erreur)\b.*:/.test(text) && con.problems.length) {
    // Python, .NET : le message vient après la pile d'appels
    for (let i = con.problems.length - 1; i >= 0 && !con.problems[i].msg; i--) con.problems[i].msg = text.trim();
  }
  term.line = null;
  term.segs = [];
}
function addText(t, cls) {
  if (!t) return;
  if (!term.line) newLine();
  const st = styleOf(term.sgr);
  const last = term.segs[term.segs.length - 1];
  if (last && last.cls === cls && last.st === st) last.t += t;
  else term.segs.push({ t, cls, st });
}

function conWrite(text, cls = "") {
  const atBottom = con.out.scrollHeight - con.out.scrollTop - con.out.clientHeight < 40;
  text = term.pending + text;
  term.pending = "";
  // séquence coupée entre deux morceaux : gardée pour la suite
  const cut = text.match(/\x1b(?:\[[0-9;:?<>=]*[ -\/]*|\][^\x07\x1b]*)?$/);
  if (cut && text.length - cut.index < 200) { term.pending = cut[0]; text = text.slice(0, cut.index); }
  if (term.cr) {
    term.cr = false;
    if (text.startsWith("\n")) { endLine(); text = text.slice(1); }
    else if (text) { term.segs = []; }
  }
  let i = 0;
  ANSI_RE.lastIndex = 0;
  for (let m; (m = ANSI_RE.exec(text));) {
    addText(text.slice(i, m.index), cls);
    i = m.index + m[0].length;
    const t = m[0];
    if (t === "\n" || t === "\r\n") endLine();
    else if (t === "\r") {
      // retour chariot : la suite réécrit la ligne (barres de progression)
      if (i === text.length) term.cr = true;
      else term.segs = [];
    } else if (t === "\x08") {
      const last = term.segs[term.segs.length - 1];
      if (last) { last.t = last.t.slice(0, -1); if (!last.t) term.segs.pop(); }
    } else if (m[2] === "m") applySgr(m[1]);
    else if (m[2] === "J" && /^[23]?$/.test(m[1]) && m[1] !== "") { conClear(); }
  }
  addText(text.slice(i), cls);
  if (term.line) drawLine();
  if (atBottom) con.out.scrollTop = con.out.scrollHeight;
}
/** Vide la console. */
function conClear() {
  con.out.textContent = "";
  term.line = null;
  term.segs = [];
  term.sgr = {};
  term.pending = "";
  term.cr = false;
  term.count = 0;
}
/** Début d'une exécution : console vidée (sauf réglage contraire), erreurs oubliées. */
function conStart() {
  if (ide.get("clear", true)) conClear();
  else if (con.out.childNodes.length) { if (term.line) endLine(); conWrite("\n", "c-dim"); }
  term.sgr = {};
  con.problems = [];
  code.setErrors([]);
}
function conState(text, kind = "") {
  con.state.textContent = text;
  con.state.className = "con-state " + kind;
}
function setRunning(on) {
  con.running = on;
  $("conStop").disabled = !on;
  el.btnRun.classList.toggle("busy", on);
  el.btnRun.querySelector("span").textContent = on ? "En cours…" : "Exécuter";
}

/* ---------- Arguments du programme (par fichier) ---------- */
const argsKey = (n) => (n.path ? "p:" + n.path.toLowerCase() : "n:" + n.id);
function getArgs(n) {
  try { return (JSON.parse(localStorage.getItem("notes.arguments") || "{}") || {})[argsKey(n)] || ""; } catch { return ""; }
}
function setArgs(n, v) {
  let all = {};
  try { all = JSON.parse(localStorage.getItem("notes.arguments") || "{}") || {}; } catch { all = {}; }
  if (v) all[argsKey(n)] = v; else delete all[argsKey(n)];
  try { localStorage.setItem("notes.arguments", JSON.stringify(all)); } catch { /* plein */ }
  renderArgsBtn();
}
function renderArgsBtn() {
  const n = active(), b = $("conArgs");
  if (!b) return;
  const v = n ? getArgs(n) : "";
  b.classList.toggle("on", !!v);
  b.dataset.tip = v ? `Arguments : ${v}` : "Arguments du programme";
}
async function editArgs() {
  const n = active();
  if (!n || !isPlainNote(n)) return;
  const res = await modal({
    html: `<h3>Arguments du programme</h3>
      <p class="muted">Donnés au programme à chaque exécution de <b>${esc(n.path ? n.path.split(/[\\/]/).pop() : n.title || "cette note")}</b> (comme dans une console). Mets entre guillemets ce qui contient des espaces.</p>
      <label class="field"><span>Arguments</span><input id="argIn" type="text" spellcheck="false" autocomplete="off" placeholder='Ex. : 42 "Jean Dupont" --verbose'></label>`,
    focus: "#argIn",
    build: (d) => { d.querySelector("#argIn").value = getArgs(n); },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Enregistrer", kind: "primary", value: true, primary: true }],
  });
  if (res.value) setArgs(n, res.dialog.querySelector("#argIn").value.trim());
}

/** Retient ce qui vient d'être lancé (pour ouvrir les fichiers cités dans les erreurs). */
function remember(info) {
  if (!info || !con.last) return;
  con.cwd = info.cwd;
  con.last.file = info.file;
  con.last.temp = info.temp;
}

/** Lance la note active ; `fenetre` : dans une vraie fenêtre de console Windows. */
async function runCode(fenetre = false) {
  const n = active();
  if (!n || !isPlainNote(n) || el.sheet.hidden) return;
  if (!isRunnable(n)) { toast(`Notes ne sait pas lancer les fichiers ${noteLang(n).name}.`, "info"); return; }
  if (con.installing) { toast("Attends la fin de l'installation en cours.", "info"); return; }
  await flush();
  const args = getArgs(n);
  if (/^html?$/.test(noteExt(n))) {
    try { await invoke("run_code", { id: n.id, text: code.getText(), args }); toast("Page ouverte dans le navigateur", "ok"); }
    catch (e) { toast(String(e), "error"); }
    return;
  }
  if (con.running) await stopRun(true);
  con.last = { id: n.id };
  if (fenetre) {
    try { remember(await invoke("run_code", { id: n.id, text: code.getText(), fenetre: true, args })); toast("Programme lancé dans une fenêtre", "ok"); }
    catch (e) { showConsole(true); conStart(); runFailed(e); }
    return;
  }
  showConsole(true);
  conStart();
  conState("Démarrage…", "busy");
  setRunning(true);
  try {
    remember(await invoke("run_code", { id: n.id, text: code.getText(), args }));
    // un programme très court a déjà pu finir
    if (con.running) { conState("En cours…", "busy"); con.input.focus(); }
  } catch (e) { runFailed(e); }
}

/** Erreur de lancement : propose d'installer l'outil manquant (« MANQUE:id:message »). */
function runFailed(e) {
  setRunning(false);
  const msg = String(e);
  const missing = msg.match(/^MANQUE:([\w-]*):(.*)$/);
  if (missing) {
    conState("Outil manquant", "err");
    conWrite(missing[2] + "\n", "c-err");
    askInstall(missing[1], missing[2]);
  } else {
    conState("Erreur", "err");
    conWrite(msg + "\n", "c-err");
  }
}

/** Lance une ligne de commande dans un dossier ; la promesse donne le code de sortie (null si rien n'a été lancé). */
async function runShellLine({ cwd, line, tools = [], ref = null, fenetre = false }) {
  if (con.installing) { toast("Attends la fin de l'installation en cours.", "info"); return null; }
  if (fenetre && ref) {
    if (con.running) await stopRun();
    await flush();
    con.last = { ref };
    con.cwd = ref.root;
    try { await invoke("project_run", { root: ref.root, index: ref.index, extra: extToolExes(), fenetre: true }); toast("Commande lancée dans une fenêtre", "ok"); }
    catch (e) { showConsole(true); conStart(); runFailed(e); }
    return null;
  }
  if (con.running) { toast("Un programme tourne déjà : arrête-le d'abord.", "info"); return null; }
  await flush();
  con.last = ref ? { ref } : null;
  con.cwd = ref ? ref.root : cwd;
  showConsole(true);
  conStart();
  conState("Démarrage…", "busy");
  setRunning(true);
  const done = new Promise((resolve) => con.waiters.push(resolve));
  try {
    if (ref) await invoke("project_run", { root: ref.root, index: ref.index, extra: extToolExes() });
    else await invoke("run_shell", { cwd, line, tools, extra: extToolExes() });
    if (con.running) conState("En cours…", "busy");
  } catch (e) {
    runFailed(e);
    con.waiters.splice(0).forEach((f) => f(null));
    return null;
  }
  return done;
}

async function askInstall(id, msg) {
  if (!id) return;
  const zip = extTools.get(id);
  const res = await modal({
    className: "ask-default",
    html: `<div class="ad-ic">${svg("box")}</div>
      <h3>${esc(zip ? `${zip.name} n'est pas installé.` : msg)}</h3>
      <p>${zip ? `Notes peut le télécharger pour toi (il sera rangé dans le dossier de Notes, sans installeur).`
        : `Notes peut l'installer pour toi avec winget (le gestionnaire d'applications de Windows).<br>Le téléchargement peut prendre quelques minutes ; Windows peut te demander l'autorisation.`}</p>`,
    actions: [{ label: "Plus tard", kind: "ghost", value: false }, { label: "Installer", kind: "primary", value: true, primary: true }],
  });
  if (res.value) installTool(id);
}

/** Installe un outil ; la promesse donne le code de sortie (0 = installé, null = pas lancé). */
async function installTool(id, keep = false) {
  if (con.running) { toast("Attends la fin du programme en cours.", "info"); return null; }
  showConsole(true);
  if (!keep) conClear();
  const zip = extTools.get(id);
  const done = new Promise((resolve) => con.waiters.push(resolve));
  conWrite(zip ? "Téléchargement… (ne ferme pas Notes)\n" : "Installation avec winget… (ne ferme pas Notes)\n", "c-cmd");
  conState("Installation…", "busy");
  con.installing = id;
  setRunning(true);
  renderTools();
  try {
    if (zip) await invoke("install_zip_tool", { tool: { id: zip.id, name: zip.name, url: zip.url, bin: zip.bin } });
    else await invoke("install_tool", { id });
  } catch (e) {
    con.installing = null;
    setRunning(false);
    conState("Erreur", "err");
    conWrite(String(e) + "\n", "c-err");
    renderTools();
    con.waiters.splice(0).forEach((f) => f(null));
  }
  return done;
}

/** Langages cochés pendant l'installation de Notes : installés un par un au premier lancement. */
async function installPending() {
  let ids = [];
  try { ids = await invoke("take_pending_tools"); } catch { return; }
  if (!ids.length) return;
  // plugins Minecraft : Java, l'extension officielle (qui ajoute Maven), puis Maven
  if (ids.includes("minecraft")) {
    ids = ids.filter((i) => i !== "minecraft");
    if (!ids.includes("java")) ids.push("java");
    if (!exts.list.some((e) => e.id === "neoofix.minecraft")) {
      try {
        const e = await invoke("ext_install_official", { id: "neoofix.minecraft" });
        exts.list.push(e);
        runExtension(e);
      } catch (e) { toast(String(e), "error"); }
    }
    if (extTools.has("maven")) ids.push("maven");
  }
  const tools = await invoke("code_tools").catch(() => []);
  const present = new Set(tools.filter((t) => t.installed).map((t) => t.id));
  if (extTools.size) (await invoke("tools_present", { tools: extToolExes() }).catch(() => [])).forEach((i) => present.add(i));
  const todo = ids.filter((i) => !present.has(i));
  if (!todo.length) return;
  const name = (id) => (tools.find((t) => t.id === id) || extTools.get(id) || { name: id }).name;
  con.batch = true;
  showConsole(true);
  conClear();
  conWrite(`Installation des langages choisis pendant l'installation de Notes : ${todo.map(name).join(", ")}\n\n`, "c-cmd");
  const failed = [];
  for (const id of todo) {
    conWrite(`\n▶ ${name(id)}\n`, "c-cmd");
    const code = await installTool(id, true);
    if (code !== 0) failed.push(name(id));
  }
  con.batch = false;
  conWrite(failed.length ? `\nPas installé : ${failed.join(", ")}. Réessaie dans Paramètres › Programmation.\n` : "\nTout est installé : tu peux lancer ton code !\n", failed.length ? "c-err" : "c-ok");
  conState(failed.length ? "Terminé avec des erreurs" : "Langages installés", failed.length ? "err" : "ok");
  toast(failed.length ? `Installation terminée, sauf : ${failed.join(", ")}` : "Langages installés : tu peux lancer ton code !", failed.length ? "error" : "ok");
}

listen("run-output", (e) => {
  const o = e.payload;
  // winget : on retire les caractères des barres de progression (la ligne se réécrit avec \r)
  const text = con.installing ? o.text.replace(/[█▒]+/g, "") : o.text;
  if (text) conWrite(text, o.cmd ? "c-cmd" : o.err ? "c-err" : "");
});
listen("run-exit", (e) => {
  const x = e.payload;
  setRunning(false);
  if (term.line) endLine();
  const s = x.ms < 1000 ? `${x.ms} ms` : x.ms < 60000 ? `${(x.ms / 1000).toFixed(1).replace(".", ",")} s` : `${Math.floor(x.ms / 60000)} min ${Math.round((x.ms % 60000) / 1000)} s`;
  if (con.installing) {
    const ok = x.code === 0;
    conWrite(ok ? "\nInstallation terminée.\n" : `\nL'installation a échoué (code ${x.code ?? "?"}).\n`, ok ? "c-ok" : "c-err");
    conState(ok ? "Installé" : "Échec", ok ? "ok" : "err");
    if (ok && !con.batch) toast("Outil installé : tu peux relancer !", "ok");
    con.installing = null;
    refreshTools();
    con.waiters.splice(0).forEach((f) => f(x.code));
    return;
  }
  con.waiters.splice(0).forEach((f) => f(x.code));
  applyProblems();
  if (x.code === 0) { conState(`Terminé · ${s}`, "ok"); conWrite(`\n— Terminé en ${s} —\n`, "c-dim"); return; }
  const why = exitReason(x.code);
  conState(`Erreur (code ${x.code ?? "?"}) · ${s}`, "err");
  conWrite(`\n— Le programme s'est arrêté avec le code ${x.code ?? "?"}${why ? " : " + why : ""} —\n`, "c-dim");
  const out = con.out.textContent;
  if (NEEDS_WINDOW.test(out)) windowHint();
  else if (/Couldn't find a project to run|Impossible de trouver un projet|Unrecognized command or argument '.*\.cs'/i.test(out)) {
    conHint("Pour lancer un fichier .cs tout seul, il faut le SDK .NET 10 (ou plus récent). Installe-le dans Paramètres › Programmation, ou crée un projet C# (Nouveau projet › C#).", "Programmation", () => openSettings("code"));
  } else if (con.last && con.last.id && !con.last.temp && /undefined reference to|référence indéfinie vers|cannot find symbol|undefined: \w|ModuleNotFoundError|Cannot find module/.test(out) && state.settings.project && typeof runProject === "function") {
    conHint("Ce fichier utilise peut-être d'autres fichiers ou bibliothèques du projet : essaie de lancer le projet entier.", "Lancer le projet (F6)", () => runProject());
  }
});

/** Explication d'un code de sortie (plantage sous Windows, signal sous Linux). */
function exitReason(code) {
  if (code == null) return "";
  const known = {
    0xC0000005: "accès mémoire invalide (pointeur nul, tableau dépassé…)", 0xC00000FD: "dépassement de pile (récursion sans fin ?)",
    0xC0000094: "division entière par zéro", 0xC000008E: "division par zéro", 0xC000013A: "programme interrompu (Ctrl+C)",
    0xC0000135: "une DLL nécessaire est introuvable", 0xC0000139: "une fonction d'une DLL est introuvable",
    0xC0000409: "erreur grave détectée (dépassement de tampon…)", 0xC000001D: "instruction invalide",
    0xC0000374: "mémoire du programme corrompue", 0xE0434352: "exception .NET non gérée", 0xC0000142: "le programme n'a pas pu démarrer",
  };
  const u = code >>> 0;
  if (known[u]) return known[u];
  if (code === 139) return "accès mémoire invalide (segmentation fault)";
  if (code === 134) return "programme interrompu (abort)";
  return "";
}

/* La console de Notes n'est pas une vraie console Windows (la sortie passe par des tuyaux) :
   effacer l'écran, lire une touche, déplacer le curseur… y échouent. */
const NEEDS_WINDOW = /ConsolePal|Console\.(Clear|ReadKey|SetCursorPosition|CursorLeft|CursorTop|WindowWidth|BufferWidth|KeyAvailable)|Cannot read keys|Impossible de lire les touches|handle is invalid|Descripteur non valide|_curses|redirection d.entrée n.est pas|Input redirection is not supported|not a tty|n'est pas un terminal/i;

/** Encadré d'aide sous la sortie, avec un bouton. */
function conHint(text, label, fn, icon = "external") {
  if (term.line) endLine();
  const box = document.createElement("div");
  box.className = "con-hint";
  box.innerHTML = `<span></span><button class="btn primary">${svg(icon)}<span></span></button>`;
  box.querySelector("span").textContent = text;
  box.querySelector(".btn span").textContent = label;
  box.querySelector("button").addEventListener("click", fn);
  con.out.appendChild(box);
  con.out.scrollTop = con.out.scrollHeight;
}
function windowHint() {
  conHint("Ce programme a besoin d'une vraie fenêtre de console (effacer l'écran, lire une touche…), ce que la console de Notes ne peut pas faire.", "Relancer dans une fenêtre", relaunchInWindow);
}

/** Relance le dernier programme (ou la note active) dans une fenêtre de console. */
function relaunchInWindow() {
  if (con.last && con.last.ref) runShellLine({ ref: con.last.ref, fenetre: true });
  else runCode(true);
}

/** Arrête le programme ; `quiet` : sans message (une autre exécution va commencer). */
async function stopRun(quiet = false) {
  if (!con.running) return;
  await invoke("run_stop");
  setRunning(false);
  if (!quiet) {
    if (term.line) endLine();
    conState("Arrêté", "err");
    conWrite("\n— Arrêté —\n", "c-dim");
  }
  con.installing = null;
  con.waiters.splice(0).forEach((f) => f(null));
}

/* ---------- Erreurs : liens vers le code et lignes marquées dans l'éditeur ---------- */
const conPath = (p) => {
  let f = String(p || "").replace(/^file:\/\/\/?/i, "");
  try { f = decodeURIComponent(f); } catch { /* garde tel quel */ }
  return f.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
};
/** Fichier de la note (ou le fichier temporaire d'une note pas encore enregistrée qu'on vient de lancer). */
const runFileOf = (n) => (n.path || (con.last && con.last.id === n.id && con.last.file) || "");
const sameRunFile = (full, cited) => { const a = conPath(full), b = conPath(cited); return !!a && !!b && (a === b || a.endsWith("/" + b)); };
/** Marque dans l'éditeur les lignes de la note active citées dans la sortie. */
function applyProblems() {
  const n = active();
  if (!n || !isPlainNote(n)) return;
  const file = runFileOf(n);
  const list = file ? con.problems.filter((p) => sameRunFile(file, p.file)).map((p) => ({ line: p.line, msg: p.msg && p.msg !== p.text ? `${p.text}\n${p.msg}` : p.text })) : [];
  code.setErrors(list);
}
/** Ouvre le fichier cité dans une erreur, à la bonne ligne. */
async function openLocation(file, line, col) {
  const go = () => setTimeout(() => { if (isPlainNote(active())) { code.gotoLine(line, col || 1); applyProblems(); } }, 30);
  // note pas encore enregistrée, lancée depuis un fichier temporaire : on revient à la note
  if (con.last && con.last.id && con.last.temp && sameRunFile(con.last.file, file)) {
    if (state.notes.some((n) => n.id === con.last.id)) { await selectNote(con.last.id); go(); }
    return;
  }
  const path = await invoke("run_resolve", { cwd: con.cwd || state.settings.project || "", file }).catch(() => null);
  if (!path) { toast(`Fichier introuvable : ${file}`, "info"); return; }
  const known = state.notes.find((n) => n.path && conPath(n.path) === conPath(path));
  try {
    if (known) await selectNote(known.id);
    else {
      await flush();
      const n = await invoke("open_path_cmd", { path });
      if (typeof openNoteQuiet === "function") await openNoteQuiet(n);
      else { upsert(n); await selectNote(n.id); }
    }
    go();
  } catch (e) { toast(String(e), "error"); }
}
con.out.addEventListener("click", (e) => {
  const a = e.target.closest(".c-link");
  if (!a || window.getSelection().toString()) return;
  e.preventDefault();
  openLocation(a.dataset.file, +a.dataset.line, +a.dataset.col);
});

/* ---------- Entrée du programme : historique (↑ ↓), fin de l'entrée (Ctrl+Z / Ctrl+D), Ctrl+C ---------- */
con.input.addEventListener("keydown", (e) => {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    if (!con.history.length) return;
    e.preventDefault();
    if (con.hIdx < 0) { con.draft = con.input.value; con.hIdx = con.history.length; }
    con.hIdx = Math.max(0, Math.min(con.history.length, con.hIdx + (e.key === "ArrowUp" ? -1 : 1)));
    con.input.value = con.hIdx === con.history.length ? con.draft : con.history[con.hIdx];
    con.input.setSelectionRange(con.input.value.length, con.input.value.length);
    return;
  }
  if (ctrl && !e.shiftKey && (e.key === "z" || e.key === "d") && !con.input.value) {
    e.preventDefault();
    invoke("run_eof").then((ok) => { if (ok) conWrite("^Z (fin de l'entrée)\n", "c-dim"); }).catch(() => {});
    return;
  }
  if (ctrl && e.key === "c" && con.input.selectionStart === con.input.selectionEnd && con.running && !con.installing) {
    e.preventDefault();
    stopRun();
    return;
  }
  if (e.key !== "Enter") return;
  e.preventDefault();
  const text = con.input.value;
  con.input.value = "";
  con.hIdx = -1;
  if (text && con.history[con.history.length - 1] !== text) { con.history.push(text); if (con.history.length > 100) con.history.shift(); }
  if (!con.running || con.installing) { toast("Aucun programme n'attend de texte : lance d'abord ton code (F5).", "info"); return; }
  conWrite(text + "\n", "c-in");
  invoke("run_input", { text: text + "\n" }).catch((err) => conWrite(String(err) + "\n", "c-err"));
});
el.btnRun.addEventListener("click", () => (con.running && !con.installing ? stopRun() : runCode()));
$("conRun").addEventListener("click", () => (con.last && con.last.ref ? runShellLine({ ref: con.last.ref }) : runCode()));
$("conStop").addEventListener("click", () => stopRun());
$("conWin").addEventListener("click", relaunchInWindow);
$("conClear").addEventListener("click", () => { conClear(); con.problems = []; code.setErrors([]); });
$("conClose").addEventListener("click", () => showConsole(false));
$("conArgs").addEventListener("click", editArgs);
$("conCopy").addEventListener("click", async () => {
  const text = [...con.out.querySelectorAll(".cl")].map((l) => l.textContent).join("").replace(/\n+$/, "\n");
  if (!text.trim()) { toast("La console est vide.", "info"); return; }
  try { await navigator.clipboard.writeText(text); toast("Sortie copiée", "ok"); } catch { toast("Impossible de copier la sortie.", "error"); }
});
$("conStop").disabled = true;

// hauteur de la console : on tire le bord du haut
con.grip.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  const y0 = e.clientY, h0 = con.box.offsetHeight;
  const move = (ev) => {
    con.height = Math.max(110, Math.min(innerHeight - 220, h0 + (y0 - ev.clientY)));
    con.box.style.height = con.height + "px";
  };
  const up = () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    if (!el.codeHost.hidden) code.refresh();
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
});

/* --- Paramètres › Programmation : outils installés --- */
let toolsCache = null;
async function refreshTools() {
  ideSettings();
  try { toolsCache = await invoke("code_tools"); } catch { toolsCache = []; }
  if (extTools.size) {
    const present = new Set(await invoke("tools_present", { tools: extToolExes() }).catch(() => []));
    for (const t of extTools.values()) toolsCache.push({ id: t.id, name: t.name, langs: t.langs || "", installed: present.has(t.id), ext: t.from });
  }
  renderTools();
}
function renderTools() {
  const box = settingsPanel && settingsPanel.dialog.querySelector("#sTools");
  if (!box || !toolsCache) return;
  box.innerHTML = toolsCache.map((t) => `
    <div class="tool">
      <span class="tool-dot ${t.installed ? "on" : ""}"></span>
      <div class="tool-text"><b>${esc(t.name)}</b><small>${t.ext ? `<span class="tool-ext">${svg("puzzle")}${esc(t.ext)}</span> · ` : ""}${esc(t.langs)}${t.installed && t.path ? ` · <span class="tool-path" data-tip="${esc(t.path)}">installé</span>` : ""}</small></div>
      ${t.installed ? `<span class="ok-pill">${svg("check")}Installé</span>`
        : con.installing === t.id ? `<span class="muted">Installation…</span>`
        : `<button class="btn" data-install="${t.id}">${svg("download")}<span>Installer</span></button>`}
    </div>`).join("");
  box.querySelectorAll("[data-install]").forEach((b) => b.addEventListener("click", () => installTool(b.dataset.install)));
}

/* --- Paramètres › Programmation : réglages de l'éditeur de code et de la console --- */
function ideSettings() {
  const panel = settingsPanel && settingsPanel.dialog.querySelector('[data-panel="code"]');
  if (!panel || panel.querySelector("#sIde")) return;
  const box = document.createElement("div");
  box.id = "sIde";
  const sw = (k) => `<button class="switch" role="switch" data-ide="${k}"><span class="knob"></span></button>`;
  box.innerHTML = `
    <div class="s-row"><div><b>Retour à la ligne automatique</b><small>Les longues lignes de code passent à la ligne au lieu de dépasser (Alt + Z).</small></div>${sw("wrap")}</div>
    <div class="s-row"><div><b>Taille du code</b><small>Aussi avec Ctrl + molette, Ctrl + + et Ctrl + − dans l'éditeur.</small></div>
      <div class="ide-zoom"><button class="btn" data-zoom="-1" data-tip="Plus petit">${svg("minus")}</button><span id="sZoom"></span><button class="btn" data-zoom="1" data-tip="Plus grand">${svg("plus")}</button><button class="btn ghost" data-zoom="0" data-tip="Taille normale">${svg("refresh")}</button></div></div>
    <div class="s-row"><div><b>Effacer la console à chaque exécution</b><small>Sinon, la sortie des exécutions précédentes reste au-dessus.</small></div>${sw("clear")}</div>`;
  const rows = panel.querySelectorAll(".s-row");
  const after = rows[rows.length - 1];
  if (after) after.after(box); else panel.querySelector("h2").after(box);
  const val = { wrap: () => code.wrap, clear: () => ide.get("clear", true) };
  const render = () => {
    box.querySelectorAll("[data-ide]").forEach((b) => b.classList.toggle("on", !!val[b.dataset.ide]()));
    box.querySelector("#sZoom").textContent = Math.round(code.zoomLevel * 100) + " %";
  };
  box.querySelectorAll("[data-ide]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.ide === "wrap") code.setWrap(!code.wrap);
    else ide.set("clear", !ide.get("clear", true));
    render();
  }));
  box.querySelectorAll("[data-zoom]").forEach((b) => b.addEventListener("click", () => { code.zoom(+b.dataset.zoom); render(); }));
  render();
}
