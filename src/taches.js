"use strict";
/* ================== Tâches (cases à cocher) et panneau « Tâches » ==================
   Bloc { kind: "task", checked, doing, runs } : <div class="task" data-task="0|/|1"> dans l'éditeur,
   case dessinée en CSS (::before), clic dessus = cocher, clic droit = à faire / en cours / faite.
   Fichiers : « - [ ] texte » / « - [/] texte » (en cours) / « - [x] texte » en Markdown,
   « ☐ texte » / « ◐ texte » / « ☑ texte » en .txt.
   Échéance facultative dans le texte : « 📅 2026-12-20 » (comme Obsidian Tasks) ou « @2026-12-20 ».
   Panneau « Tâches » (à droite, comme les panneaux des extensions) : tâches non faites des notes
   et des fichiers .md / .txt du projet ouvert (commande tasks_scan), triées par échéance. */

const TASK_DUE = /(?:📅\uFE0F?\s*|(?:^|\s)@)(\d{4}-\d{2}-\d{2})/u;
const dueOf = (text) => { const m = (text || "").match(TASK_DUE); return m ? m[1] : null; };
const taskToday = () => { const d = new Date(), z = (x) => String(x).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };

Object.assign(ICONS, { checkSquare: ICONS.checkSquare || '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m8 12 3 3 5-6"/>' });
if (typeof SHORTCUTS !== "undefined") {
  SHORTCUTS.push(["Ctrl + Maj + 9", "Liste de tâches (cases à cocher)"], ["[ ] puis espace", "Tâche"], ["Ctrl + Entrée", "Cocher / décocher la tâche"], ["Ctrl + Maj + Entrée", "Tâche en cours / à faire (ou clic droit sur la case)"], ["Ctrl + Maj + L", "Panneau des tâches"]);
}

const isTaskDiv = (node) => !!node && node.nodeType === 1 && node.classList.contains("task") && node.parentNode === el.editor;
const tasksAllowed = (n = active()) => !!n && !n.readonly && !isPlainNote(n) && !officeKind(n) && !customEditorShown();

/** Coche ou décoche une tâche de l'éditeur. */
function setTaskChecked(div, on) { setTaskMark(div, on ? "1" : "0"); }
/** État d'une tâche de l'éditeur : "0" à faire, "/" en cours, "1" faite. */
function setTaskMark(div, mark) {
  div.dataset.task = mark;
  markDirty();
  tasksPanelSoon();
}

/** Blocs de la sélection (lignes de l'éditeur). */
function taskSelBlocks() {
  const sel = getSelection();
  if (!sel.rangeCount || !inEditor(sel.anchorNode)) return [];
  const r = sel.getRangeAt(0);
  const a = blockOf(r.startContainer) || el.editor.firstElementChild, b = blockOf(r.endContainer) || a;
  const out = [];
  for (let n = a; n; n = n.nextElementSibling) { out.push(n); if (n === b) break; }
  return out;
}

/** Bouton / Ctrl+Maj+9 : les lignes choisies deviennent des tâches (ou redeviennent des lignes). */
function toggleTaskList() {
  const n = active();
  if (!tasksAllowed(n)) return;
  // sélection actuelle si elle est dans la note (raccourci), sinon la dernière connue (bouton)
  const cur = getSelection();
  if (!(cur.rangeCount && inEditor(cur.anchorNode))) restoreSelection();
  let blocks = taskSelBlocks();
  // une liste à puces ou numérotée : d'abord en lignes normales
  if (blocks.some((b) => b.tagName === "UL" || b.tagName === "OL")) {
    document.execCommand(blocks.find((b) => b.tagName === "OL") ? "insertOrderedList" : "insertUnorderedList");
    blocks = taskSelBlocks();
  }
  blocks = blocks.filter((b) => b.tagName === "DIV" && !b.classList.contains("img-block") && !b.dataset.lock && !(b.dataset.src || "").startsWith("md:code"));
  if (!blocks.length) return;
  const off = blocks.every((b) => b.classList.contains("task"));
  for (const b of blocks) {
    if (off) { b.classList.remove("task"); delete b.dataset.task; if (!b.className) b.removeAttribute("class"); }
    else { b.classList.add("task"); if (!b.dataset.task) b.dataset.task = "0"; if (b.dataset.src === "md:quote") delete b.dataset.src; }
  }
  if (typeof afterFormat === "function") afterFormat($("btnTask")); else markDirty();
  syncTaskButton();
  tasksPanelSoon();
}

// clic sur la case : cocher (le curseur ne bouge pas)
el.editor.addEventListener("mousedown", (e) => {
  const div = e.target;
  if (!isTaskDiv(div) || e.button !== 0) return;
  const r = div.getBoundingClientRect();
  if (e.clientX - r.left > 28) return;
  e.preventDefault();
  if (!tasksAllowed()) return;
  setTaskChecked(div, div.dataset.task !== "1");
}, true);

// clic droit sur la case : à faire, en cours, faite
el.editor.addEventListener("contextmenu", (e) => {
  const div = e.target;
  if (!isTaskDiv(div) || !tasksAllowed() || e.clientX - div.getBoundingClientRect().left > 28) return;
  e.preventDefault();
  openMenu([["0", "À faire"], ["/", "En cours"], ["1", "Faite"]].map(([k, label]) => (
    { label, check: (div.dataset.task || "0") === k, fn: () => { if (div.isConnected) setTaskMark(div, k); } })), { x: e.clientX, y: e.clientY });
});

el.editor.addEventListener("keydown", (e) => {
  if (!tasksAllowed()) return;
  const sel = getSelection();
  if (!sel.rangeCount) return;
  const block = blockOf(sel.anchorNode);
  // Ctrl+Entrée : cocher la tâche du curseur
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && isTaskDiv(block)) {
    e.preventDefault();
    if (e.shiftKey) setTaskMark(block, block.dataset.task === "/" ? "0" : "/"); // en cours
    else setTaskChecked(block, block.dataset.task !== "1");
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || !sel.isCollapsed) return;
  // « [ ] », « [/] » ou « [x] » + espace en début de ligne : tâche
  if (e.key === " " && block && (block.tagName === "DIV" || block.tagName === "UL") && !block.dataset.src && !block.classList.contains("task")) {
    const li = block.tagName === "UL" ? elOf(sel.anchorNode).closest("li") : null;
    const { range, text } = textBeforeCaret(li || block);
    const m = text.match(/^\[( |x|X|\/)?\]$/);
    if (!m) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("delete");
    if (li) document.execCommand("insertUnorderedList");
    const b = blockOf(getSelection().anchorNode);
    if (b && b.tagName === "DIV") { b.classList.add("task"); b.dataset.task = !m[1] || m[1] === " " ? "0" : m[1] === "/" ? "/" : "1"; }
    syncTaskButton();
    markDirty();
    tasksPanelSoon();
    return;
  }
  if (!isTaskDiv(block)) return;
  const text = block.textContent.replace(/\u200b/g, "");
  if (e.key === "Enter" && !e.shiftKey) {
    if (text.trim() === "") {
      // tâche vide + Entrée : on sort de la liste
      e.preventDefault();
      e.stopImmediatePropagation();
      block.classList.remove("task");
      delete block.dataset.task;
      if (!block.className) block.removeAttribute("class");
      markDirty();
      return;
    }
    if (textBeforeCaret(block).text === "") {
      // au début : nouvelle tâche au-dessus, le curseur reste sur celle-ci
      e.preventDefault();
      e.stopImmediatePropagation();
      const t = document.createElement("div");
      t.className = "task";
      t.dataset.task = "0";
      t.appendChild(document.createElement("br"));
      block.before(t);
      markDirty();
      return;
    }
    // ailleurs : la ligne coupée par le navigateur devient une tâche non cochée (évènement input)
    taskSplit = block;
    return;
  }
  if (e.key === "Backspace" && textBeforeCaret(block).text === "") {
    // retour arrière au début : redevient une ligne normale
    e.preventDefault();
    e.stopImmediatePropagation();
    block.classList.remove("task");
    delete block.dataset.task;
    if (!block.className) block.removeAttribute("class");
    markDirty();
    tasksPanelSoon();
  }
}, true);

let taskSplit = null;
el.editor.addEventListener("input", (e) => {
  const from = taskSplit;
  taskSplit = null;
  if (!from || e.inputType !== "insertParagraph") return;
  const nb = blockOf(getSelection().anchorNode);
  if (nb && nb !== from && nb.tagName === "DIV" && !nb.classList.contains("img-block")) { nb.classList.add("task"); nb.dataset.task = "0"; }
});

document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey) return;
  if (e.code === "Digit9" && !el.sheet.hidden && tasksAllowed() && !document.querySelector(".backdrop")) {
    e.preventDefault();
    toggleTaskList();
  } else if (e.code === "KeyL") {
    e.preventDefault();
    toggleTasksPanel();
  }
});
/** Le bouton de la barre d'outils s'allume quand le curseur est dans une tâche. */
function syncTaskButton() {
  const b = $("btnTask");
  if (!b) return;
  const sel = getSelection();
  const on = !!sel.rangeCount && inEditor(sel.anchorNode) && isTaskDiv(blockOf(sel.anchorNode));
  if (b.classList.contains("active") !== on) b.classList.toggle("active", on);
}
(function taskButton() {
  const b = $("btnTask");
  if (!b) return;
  b.addEventListener("click", () => toggleTaskList());
  document.addEventListener("selectionchange", syncTaskButton);
  el.editor.addEventListener("input", syncTaskButton);
})();

/** Copie HTML d'une note (impression, export) : « ☐ » / « ◐ » / « ☑ » devant chaque tâche. */
function exportTasks(box) {
  box.querySelectorAll(".task").forEach((d) => {
    const done = d.dataset.task === "1";
    d.insertBefore(document.createTextNode(done ? "☑ " : d.dataset.task === "/" ? "◐ " : "☐ "), d.firstChild);
    if (done) d.style.textDecoration = "line-through";
    d.removeAttribute("data-task");
  });
}

/* ---------------------------- panneau « Tâches » ---------------------------- */

const tasksPanel = { p: null, body: null, list: null, scan: [], timer: null, busy: false };

function tasksPanelObj() {
  if (tasksPanel.p) return tasksPanel.p;
  if (typeof extPanelHost !== "function") return null;
  extPanelHost();
  const body = document.createElement("div");
  body.className = "side-panel-body tasks-panel";
  body.hidden = true;
  body.innerHTML = `<div class="tk-head"><span class="tk-count"></span>
      <button type="button" class="mini-btn tk-board" data-tip="Tableau des tâches (Ctrl+Alt+K)">${svg("columns")}</button>
      <button type="button" class="mini-btn tk-refresh" data-tip="Actualiser">${svg("refresh")}</button></div>
    <div class="tk-list" role="list"></div>`;
  document.querySelector("#sidePanel .side-panel-bodies").appendChild(body);
  body.querySelector(".tk-board").addEventListener("click", () => openKanban());
  body.querySelector(".tk-refresh").addEventListener("click", () => refreshTasks(true));
  const p = {
    id: "notes.taches", title: "Tâches", icon: "checkSquare", body, button: null,
    shown() { refreshTasks(true); },
    hidden() {},
    hide() { if (extPanels.shown === p) extPanelShow(null); },
  };
  const b = document.createElement("button");
  b.type = "button";
  b.className = "icon-btn side-panel-btn tasks-btn";
  b.dataset.tip = "Tâches à faire (Ctrl+Maj+L)";
  b.setAttribute("aria-label", "Tâches à faire");
  b.innerHTML = svg("checkSquare");
  b.addEventListener("click", toggleTasksPanel);
  const actions = document.querySelector(".topbar .actions");
  if (actions) actions.insertBefore(b, actions.querySelector(".vsep") || null);
  p.button = b;
  extPanels.list.push(p);
  tasksPanel.p = p;
  tasksPanel.body = body;
  tasksPanel.list = body.querySelector(".tk-list");
  return p;
}
function toggleTasksPanel() {
  const p = tasksPanelObj();
  if (p) extPanelShow(extPanels.shown === p ? null : p);
}
const tasksVisible = () => !!tasksPanel.p && extPanels.shown === tasksPanel.p;
function tasksPanelSoon() {
  if (!tasksVisible()) return;
  clearTimeout(tasksPanel.timer);
  tasksPanel.timer = setTimeout(() => refreshTasks(false), 500);
}

/** Tâches non faites des notes connues de Notes (la note ouverte : telle qu'à l'écran). */
function noteTasks() {
  const out = [];
  for (const n of state.notes) {
    if (n.sealed || isPlainNote(n) || officeKind(n)) continue; // note verrouillée : jamais, même ouverte
    const blocks = n.id === state.activeId && !el.sheet.hidden && !customEditorShown() ? domToBlocks(el.editor) : n.blocks || [];
    let idx = -1;
    for (const b of blocks) {
      if (b.kind !== "task") continue;
      idx++;
      if (b.checked) continue;
      const text = runsText(b.runs).replace(/\u200b/g, "").trim();
      out.push({ note: n.id, idx, doing: !!b.doing, text, due: dueOf(text), where: n.title.trim() || "Sans titre", path: n.path || null });
    }
  }
  return out;
}

async function refreshTasks(rescan) {
  const p = tasksPanelObj();
  if (!p) return;
  const root = state.settings.project || null;
  if (rescan && root && !tasksPanel.busy) {
    tasksPanel.busy = true;
    try { tasksPanel.scan = await invoke("tasks_scan", { root }); } catch { tasksPanel.scan = []; }
    tasksPanel.busy = false;
    tasksPanel.root = root;
  }
  if (tasksPanel.root !== root) tasksPanel.scan = [];
  const fromNotes = noteTasks();
  // fichiers ouverts dans Notes : leur version dans Notes (plus récente que le fichier)
  const known = new Set(state.notes.filter((n) => n.path).map((n) => normPath(n.path)));
  const fromFiles = (tasksPanel.scan || []).filter((t) => !known.has(normPath(t.path)))
    .map((t) => ({ file: t.path, line: t.line, raw: t.raw, text: t.text, doing: t.state === "doing", due: t.due || null, where: fileName(t.path).replace(/\.(md|markdown|txt)$/i, "") }));
  renderTasks([...fromNotes, ...fromFiles]);
}

/** Note verrouillée : le panneau, même caché, n'en garde rien. */
function tasksForget() {
  if (!tasksPanel.p) return;
  tasksPanel.scan = [];
  tasksPanel.list.replaceChildren();
  if (tasksVisible()) refreshTasks(true);
}

function dueLabel(due, today) {
  if (!due) return "";
  const d = new Date(due + "T00:00:00"), t = new Date(today + "T00:00:00");
  const days = Math.round((d - t) / 86400000);
  if (days === 0) return "aujourd'hui";
  if (days === 1) return "demain";
  if (days === -1) return "hier";
  if (days < 0) return `il y a ${-days} j`;
  if (days < 7) return new Intl.DateTimeFormat("fr-FR", { weekday: "long" }).format(d);
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: d.getFullYear() !== t.getFullYear() ? "numeric" : undefined }).format(d);
}

function renderTasks(items) {
  const today = taskToday();
  items.sort((a, b) => (a.due || "9999") .localeCompare(b.due || "9999") || a.where.localeCompare(b.where, "fr") || (a.idx ?? a.line) - (b.idx ?? b.line));
  const groups = [
    ["late", "En retard", (t) => t.due && t.due < today],
    ["today", "Aujourd'hui", (t) => t.due === today],
    ["soon", "À venir", (t) => t.due && t.due > today],
    ["none", "Sans échéance", (t) => !t.due],
  ];
  const list = tasksPanel.list;
  list.replaceChildren();
  tasksPanel.body.querySelector(".tk-count").textContent = items.length ? `${items.length} tâche${items.length > 1 ? "s" : ""} à faire` : "";
  if (!items.length) {
    const p = document.createElement("div");
    p.className = "tk-empty";
    p.innerHTML = `<b>Aucune tâche à faire.</b><span>Crée une liste de tâches avec le bouton ${svg("checkSquare")} de la barre d'outils, Ctrl+Maj+9 ou « [ ] » puis espace. Ajoute une échéance avec 📅 2026-12-20 ou @2026-12-20.</span>`;
    list.appendChild(p);
    return;
  }
  for (const [key, label, test] of groups) {
    const g = items.filter(test);
    if (!g.length) continue;
    const h = document.createElement("div");
    h.className = `tk-group ${key}`;
    h.textContent = `${label} · ${g.length}`;
    list.appendChild(h);
    for (const t of g) {
      const row = document.createElement("div");
      row.className = "tk-item";
      row.setAttribute("role", "listitem");
      row.innerHTML = `<button type="button" class="tk-box" role="checkbox" aria-checked="false" data-tip="Marquer comme faite"></button>
        <button type="button" class="tk-main"><span class="tk-text"></span><span class="tk-meta"><span class="tk-where"></span><span class="tk-due"></span></span></button>`;
      if (t.doing) { const box = row.querySelector(".tk-box"); box.classList.add("doing"); box.dataset.tip = "En cours — marquer comme faite"; }
      row.querySelector(".tk-text").textContent = t.text || "(tâche vide)";
      row.querySelector(".tk-where").textContent = t.where;
      const due = row.querySelector(".tk-due");
      due.textContent = dueLabel(t.due, today);
      if (t.due) { due.title = t.due; due.classList.toggle("late", t.due < today); }
      row.querySelector(".tk-box").addEventListener("click", () => checkTask(t, row));
      row.querySelector(".tk-main").addEventListener("click", () => goToTask(t));
      list.appendChild(row);
    }
  }
}

/** Cocher depuis le panneau. */
async function checkTask(t, row) {
  row.classList.add("done");
  row.querySelector(".tk-box").setAttribute("aria-checked", "true");
  try {
    if (t.note != null) {
      if (t.note === state.activeId && !el.sheet.hidden) {
        const div = [...el.editor.querySelectorAll(":scope > .task")][t.idx];
        if (!div) throw new Error("Cette tâche n'existe plus.");
        setTaskChecked(div, true);
        await flush();
      } else {
        const n = await invoke("get_note", { id: t.note });
        let k = -1;
        const blocks = (n.blocks || []).map((b) => (b.kind === "task" && ++k === t.idx ? { ...b, checked: true, doing: false } : b));
        if (k < t.idx) throw new Error("Cette tâche n'existe plus.");
        const res = await invoke("update_note", { id: n.id, title: n.title, blocks });
        upsert({ ...n, blocks, path: res && res.path !== undefined ? res.path : n.path });
      }
    } else {
      await invoke("task_toggle", { path: t.file, line: t.line, raw: t.raw, checked: true });
    }
    setTimeout(() => refreshTasks(t.note == null), 350);
    if (typeof kanbanChanged === "function") kanbanChanged();
  } catch (e) {
    row.classList.remove("done");
    toast(String(e.message || e), "error");
    refreshTasks(true);
  }
}

/** Ouvrir la note à la tâche. */
async function goToTask(t) {
  try {
    if (t.note != null) await selectNote(t.note, false);
    else {
      const known = state.notes.find((n) => n.path && normPath(n.path) === normPath(t.file));
      if (known) await selectNote(known.id, false);
      else if (typeof openTreeFile === "function") await openTreeFile(t.file);
      else { await flush(); const n = await invoke("open_path_cmd", { path: t.file }); upsert(n); await selectNote(n.id, false); }
    }
  } catch (e) { toast(String(e), "error"); return; }
  const tasks = [...el.editor.querySelectorAll(":scope > .task")];
  const div = t.idx != null ? tasks[t.idx] : tasks.find((d) => d.dataset.task !== "1" && d.textContent.replace(/\u200b/g, "").trim() === t.text) || tasks.find((d) => d.dataset.task !== "1");
  if (!div) return;
  div.scrollIntoView({ block: "center", behavior: "smooth" });
  placeCaret(div, true);
  div.classList.remove("tk-flash");
  void div.offsetWidth;
  div.classList.add("tk-flash");
  setTimeout(() => div.classList.remove("tk-flash"), 1600);
}

el.editor.addEventListener("input", tasksPanelSoon);
window.addEventListener("focus", () => { if (tasksVisible()) refreshTasks(true); });
// le bouton existe dès le démarrage (barre du haut), le panneau est créé à la demande
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tasksPanelObj); else setTimeout(tasksPanelObj, 0);
