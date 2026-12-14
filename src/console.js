"use strict";

/* ================== Partie IDE : exécuter le code ==================
   Bouton « Exécuter » (F5) : le Rust lance le programme (en compilant d'abord
   pour C, C++, Rust) et envoie sa sortie au fil de l'eau dans la console. */

const con = {
  box: $("console"), out: $("conOut"), input: $("conIn"), state: $("conState"), grip: $("conGrip"),
  running: false, installing: null, height: 230, wanted: false,
  /** Promesses qui attendent la fin du programme (commandes lancées par les extensions). */
  waiters: [],
};
/** Outils ajoutés par les extensions (téléchargés en .zip) : id -> { id, name, url, bin, exes, langs }. */
const extTools = new Map();
const extToolExes = () => Object.fromEntries([...extTools.values()].map((t) => [t.id, t.exes || []]));

/** Langages que Notes sait lancer (ou ouvrir, pour le HTML). */
const RUNNABLE = new Set(["py", "pyw", "js", "mjs", "cjs", "ts", "mts", "c", "cpp", "cc", "cxx", "cs", "java", "go", "rs", "php", "rb", "lua", "dart", "sh", "bat", "cmd", "ps1", "html", "htm"]);
const isRunnable = (n) => !!n && RUNNABLE.has(noteExt(n));

function showConsole(show = true) {
  con.wanted = show;
  con.box.hidden = !show;
  if (show) con.box.style.height = con.height + "px";
  requestAnimationFrame(() => { if (!el.codeHost.hidden) code.refresh(); });
}
/** La console n'est visible que sur une note de code qu'on peut lancer (ou pendant une installation). */
function syncConsole(runnable) {
  const show = con.wanted && (runnable || con.running || !!con.installing);
  if (con.box.hidden === !show) return;
  con.box.hidden = !show;
  if (show) con.box.style.height = con.height + "px";
}
function conWrite(text, cls = "") {
  const atBottom = con.out.scrollHeight - con.out.scrollTop - con.out.clientHeight < 40;
  const last = con.out.lastChild;
  if (last && last.className === cls && last.textContent.length < 20000) last.textContent += text;
  else {
    const span = document.createElement("span");
    if (cls) span.className = cls;
    span.textContent = text;
    con.out.appendChild(span);
  }
  // on garde les 4000 derniers morceaux
  while (con.out.childNodes.length > 4000) con.out.firstChild.remove();
  if (atBottom) con.out.scrollTop = con.out.scrollHeight;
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

/** Lance la note active ; `fenetre` : dans une vraie fenêtre de console Windows. */
async function runCode(fenetre = false) {
  const n = active();
  if (!n || !isPlainNote(n) || el.sheet.hidden) return;
  if (!isRunnable(n)) { toast(`Notes ne sait pas lancer les fichiers ${noteLang(n).name}.`, "info"); return; }
  await flush();
  const html = /^html?$/.test(noteExt(n));
  if (fenetre && !html) {
    if (con.running) await stopRun();
    con.last = { id: n.id };
    try { await invoke("run_code", { id: n.id, text: code.getText(), fenetre: true }); toast("Programme lancé dans une fenêtre", "ok"); }
    catch (e) { showConsole(true); con.out.textContent = ""; runFailed(e); }
    return;
  }
  if (!html) con.last = { id: n.id };
  if (!html) {
    showConsole(true);
    con.out.textContent = "";
    conState("Démarrage…", "busy");
    setRunning(true);
  }
  try {
    await invoke("run_code", { id: n.id, text: code.getText() });
    if (html) toast("Page ouverte dans le navigateur", "ok");
    else { conState("En cours…", "busy"); con.input.focus(); }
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
  if (fenetre && ref) {
    if (con.running) await stopRun();
    await flush();
    con.last = { ref };
    try { await invoke("project_run", { root: ref.root, index: ref.index, extra: extToolExes(), fenetre: true }); toast("Commande lancée dans une fenêtre", "ok"); }
    catch (e) { showConsole(true); con.out.textContent = ""; runFailed(e); }
    return null;
  }
  if (con.running) { toast("Un programme tourne déjà : arrête-le d'abord.", "info"); return null; }
  await flush();
  con.last = ref ? { ref } : null;
  showConsole(true);
  con.out.textContent = "";
  conState("Démarrage…", "busy");
  setRunning(true);
  const done = new Promise((resolve) => con.waiters.push(resolve));
  try {
    if (ref) await invoke("project_run", { root: ref.root, index: ref.index, extra: extToolExes() });
    else await invoke("run_shell", { cwd, line, tools, extra: extToolExes() });
    conState("En cours…", "busy");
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
  if (!keep) con.out.textContent = "";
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
  con.out.textContent = "";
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
  // winget affiche des barres de progression avec des retours chariot : on garde la dernière ligne
  const text = con.installing ? o.text.replace(/[^\n]*\r(?!\n)/g, "").replace(/[█▒]+/g, "") : o.text;
  if (text) conWrite(text, o.cmd ? "c-cmd" : o.err ? "c-err" : "");
});
listen("run-exit", (e) => {
  const x = e.payload;
  setRunning(false);
  const s = x.ms < 1000 ? `${x.ms} ms` : `${(x.ms / 1000).toFixed(1).replace(".", ",")} s`;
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
  if (x.code === 0) { conState(`Terminé · ${s}`, "ok"); conWrite(`\n— Terminé en ${s} —\n`, "c-dim"); }
  else {
    conState(`Erreur (code ${x.code ?? "?"}) · ${s}`, "err");
    conWrite(`\n— Le programme s'est arrêté avec le code ${x.code ?? "?"} —\n`, "c-dim");
    if (NEEDS_WINDOW.test(con.out.textContent)) windowHint();
  }
});

/* La console de Notes n'est pas une vraie console Windows (la sortie passe par des tuyaux) :
   effacer l'écran, lire une touche, déplacer le curseur… y échouent. */
const NEEDS_WINDOW = /ConsolePal|Console\.(Clear|ReadKey|SetCursorPosition|CursorLeft|CursorTop|WindowWidth|BufferWidth|KeyAvailable)|Cannot read keys|Impossible de lire les touches|handle is invalid|Descripteur non valide|_curses|redirection d.entrée n.est pas|Input redirection is not supported|not a tty|n'est pas un terminal/i;

function windowHint() {
  const box = document.createElement("div");
  box.className = "con-hint";
  box.innerHTML = `<span>Ce programme a besoin d'une vraie fenêtre de console (effacer l'écran, lire une touche…), ce que la console de Notes ne peut pas faire.</span>
    <button class="btn primary">${svg("external")}<span>Relancer dans une fenêtre</span></button>`;
  box.querySelector("button").addEventListener("click", relaunchInWindow);
  con.out.appendChild(box);
  con.out.scrollTop = con.out.scrollHeight;
}

/** Relance le dernier programme (ou la note active) dans une fenêtre de console. */
function relaunchInWindow() {
  if (con.last && con.last.ref) runShellLine({ ref: con.last.ref, fenetre: true });
  else runCode(true);
}

async function stopRun() {
  if (!con.running) return;
  await invoke("run_stop");
  setRunning(false);
  conState("Arrêté", "err");
  conWrite("\n— Arrêté —\n", "c-dim");
  con.installing = null;
  con.waiters.splice(0).forEach((f) => f(null));
}

con.input.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const text = con.input.value;
  con.input.value = "";
  conWrite(text + "\n", "c-in");
  invoke("run_input", { text: text + "\n" }).catch((err) => conWrite(String(err) + "\n", "c-err"));
});
el.btnRun.addEventListener("click", () => (con.running && !con.installing ? stopRun() : runCode()));
$("conRun").addEventListener("click", () => (con.last && con.last.ref ? runShellLine({ ref: con.last.ref }) : runCode()));
$("conStop").addEventListener("click", stopRun);
$("conWin").addEventListener("click", relaunchInWindow);
$("conClear").addEventListener("click", () => { con.out.textContent = ""; });
$("conClose").addEventListener("click", () => showConsole(false));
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
