"use strict";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

/* ================== Icônes ================== */
const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  folderOpen: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  download: '<path d="M12 15V3M7 10l5 5 5-5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
  trash: '<path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M10 11v6M14 11v6"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  bellOff: '<path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7M10.3 21a1.94 1.94 0 0 0 3.4 0M2 2l20 20"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  list: '<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4" cy="6" r="1.2" fill="currentColor"/><circle cx="4" cy="12" r="1.2" fill="currentColor"/><circle cx="4" cy="18" r="1.2" fill="currentColor"/>',
  listOrdered: '<path d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>',
  alignLeft: '<path d="M3 6h18M3 12h12M3 18h16"/>',
  alignCenter: '<path d="M3 6h18M6 12h12M5 18h14"/>',
  alignRight: '<path d="M3 6h18M9 12h12M5 18h16"/>',
  eraser: '<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21M22 21H7M5 11l9 9"/>',
  fileText: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M16 13H8M16 17H8M10 9H8"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  alert: '<path d="M12 8v4M12 16h.01"/><circle cx="12" cy="12" r="10"/>',
  info: '<path d="M12 16v-4M12 8h.01"/><circle cx="12" cy="12" r="10"/>',
};
const svg = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;
function injectIcons(root = document) {
  root.querySelectorAll("i[data-icon]").forEach((el) => {
    const t = document.createElement("template");
    t.innerHTML = svg(el.dataset.icon);
    const node = t.content.firstChild;
    if (el.className) node.classList.add(...el.className.split(" ").filter(Boolean));
    el.replaceWith(node);
  });
}

/* ================== Éléments ================== */
const $ = (id) => document.getElementById(id);
const el = {
  notes: $("notes"), count: $("count"), search: $("search"),
  title: $("title"), editor: $("editor"), meta: $("meta"), sheet: $("sheet"), empty: $("empty"), page: $("page"),
  chip: $("fileChip"), saveState: $("saveState"), toolbar: $("toolbar"),
  btnConfirm: $("btnConfirm"), btnTheme: $("btnTheme"), btnSave: $("btnSave"), btnDelete: $("btnDelete"),
  colorPop: $("colorPop"), colorBar: $("colorBar"), size: $("size"), font: $("font"),
  tooltip: $("tooltip"), toasts: $("toasts"), modalRoot: $("modalRoot"), drop: $("drop"),
};

const state = {
  notes: [],
  activeId: null,
  settings: { dark: true, confirmations: true },
  dirty: false,
  timer: null,
  queue: Promise.resolve(),
  lastRange: null,
};
const active = () => state.notes.find((n) => n.id === state.activeId) || null;

/* ================== Utilitaires ================== */
const fileName = (p) => (p || "").split(/[\\/]/).pop();
const folderName = (p) => { const parts = (p || "").split(/[\\/]/); return parts[parts.length - 2] || ""; };
const plain = (blocks) => (blocks || []).map((b) => b.runs.map((r) => r.text).join("")).join(" ").replace(/​/g, "").replace(/\s+/g, " ").trim();
const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const words = (blocks) => { const t = plain(blocks); return t ? t.split(" ").length : 0; };

function relTime(ms) {
  if (!ms) return "";
  const d = (Date.now() - ms) / 1000;
  if (d < 45) return "à l'instant";
  if (d < 3600) return `il y a ${Math.round(d / 60)} min`;
  if (d < 86400) return `il y a ${Math.round(d / 3600)} h`;
  if (d < 172800) return "hier";
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" }).format(new Date(ms));
}

const colorCanvas = document.createElement("canvas").getContext("2d");
function normColor(c) {
  if (!c) return null;
  colorCanvas.fillStyle = "#000000";
  colorCanvas.fillStyle = c;
  const v = colorCanvas.fillStyle;
  if (v.startsWith("#")) return v.toLowerCase();
  const m = v.match(/\d+(\.\d+)?/g);
  if (!m) return null;
  return "#" + m.slice(0, 3).map((x) => Math.round(+x).toString(16).padStart(2, "0")).join("");
}
const KEYWORD_SIZES = { "xx-small": 9, "x-small": 10, small: 13, medium: 16, large: 18, "x-large": 24, "xx-large": 32, "xxx-large": 48 };
const FONT_TAG_SIZES = [null, 10, 13, 16, 18, 24, 32, 48];
function toPx(v) {
  if (!v) return null;
  if (KEYWORD_SIZES[v]) return KEYWORD_SIZES[v];
  const n = parseFloat(v);
  if (!n) return null;
  if (v.endsWith("pt")) return Math.round(n * 4 / 3);
  if (v.endsWith("em") || v.endsWith("rem")) return Math.round(n * 16);
  return Math.round(n);
}
const cleanFont = (f) => (f || "").split(",")[0].replace(/["']/g, "").trim() || null;

/* ================== Éditeur <-> blocs (format envoyé au Rust) ================== */
const BLOCK_TAGS = new Set(["DIV", "P", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "SECTION", "ARTICLE"]);

function readFmt(node, f) {
  const g = { ...f };
  switch (node.tagName) {
    case "B": case "STRONG": g.b = true; break;
    case "I": case "EM": g.i = true; break;
    case "U": g.u = true; break;
    case "FONT":
      if (node.getAttribute("color")) g.color = normColor(node.getAttribute("color"));
      if (node.getAttribute("size")) g.size = FONT_TAG_SIZES[+node.getAttribute("size")] || null;
      if (node.getAttribute("face")) g.font = cleanFont(node.getAttribute("face"));
      break;
  }
  const s = node.style;
  if (s) {
    if (s.fontWeight) g.b = s.fontWeight === "bold" || s.fontWeight === "bolder" || +s.fontWeight >= 600;
    if (s.fontStyle) g.i = s.fontStyle === "italic" || s.fontStyle === "oblique";
    const td = s.textDecorationLine || s.textDecoration;
    if (td && td.includes("underline")) g.u = true;
    if (s.color) g.color = normColor(s.color);
    if (s.fontSize) g.size = toPx(s.fontSize);
    if (s.fontFamily) g.font = cleanFont(s.fontFamily);
  }
  return g;
}
const alignOf = (node) => {
  const a = (node.style && node.style.textAlign) || node.getAttribute("align") || "";
  return a === "center" ? "center" : a === "right" || a === "end" ? "right" : a ? "left" : null;
};
const sameStyle = (a, b) => a.b === b.b && a.i === b.i && a.u === b.u && a.color === b.color && a.size === b.size && a.font === b.font;

function domToBlocks(root) {
  const blocks = [];
  let cur = null;
  const ensure = (ctx) => {
    if (!cur) { cur = { kind: ctx.kind, align: ctx.align, runs: [] }; blocks.push(cur); }
    return cur;
  };
  const push = (ctx, text, f) => {
    text = text.replace(/​/g, "").replace(/ /g, " ");
    if (!text) { ensure(ctx); return; }
    const b = ensure(ctx);
    const run = { text, b: !!f.b, i: !!f.i, u: !!f.u, color: f.color || null, size: f.size || null, font: f.font || null };
    const last = b.runs[b.runs.length - 1];
    if (last && sameStyle(last, run)) last.text += text;
    else b.runs.push(run);
  };
  const walk = (node, ctx, f) => {
    for (const ch of node.childNodes) {
      if (ch.nodeType === Node.TEXT_NODE) {
        ch.data.replace(/\r/g, "").split("\n").forEach((part, idx) => {
          if (idx > 0) { ensure(ctx); cur = null; }
          if (part) push(ctx, part, f);
        });
      } else if (ch.nodeType === Node.ELEMENT_NODE) {
        const tag = ch.tagName;
        if (tag === "BR") { ensure(ctx); cur = null; }
        else if (tag === "UL" || tag === "OL") {
          cur = null;
          walk(ch, { kind: tag === "UL" ? "ul" : "ol", align: alignOf(ch) || ctx.align }, readFmt(ch, f));
          cur = null;
        } else if (BLOCK_TAGS.has(tag)) {
          cur = null;
          walk(ch, { kind: ctx.kind, align: alignOf(ch) || ctx.align }, readFmt(ch, f));
          cur = null;
        } else if (tag !== "STYLE" && tag !== "SCRIPT") {
          walk(ch, ctx, readFmt(ch, f));
        }
      }
    }
  };
  walk(root, { kind: "p", align: "left" }, {});
  // le Rust attend des champs optionnels absents plutôt que null
  for (const b of blocks) for (const r of b.runs) for (const k of ["color", "size", "font"]) if (r[k] == null) delete r[k];
  return blocks;
}

function blocksToDom(blocks) {
  const frag = document.createDocumentFragment();
  let list = null;
  for (const b of blocks.length ? blocks : [{ kind: "p", align: "left", runs: [] }]) {
    let node;
    if (b.kind === "ul" || b.kind === "ol") {
      const tag = b.kind === "ul" ? "UL" : "OL";
      if (!list || list.tagName !== tag) { list = document.createElement(tag); frag.appendChild(list); }
      node = document.createElement("li");
      list.appendChild(node);
    } else {
      list = null;
      node = document.createElement("div");
      frag.appendChild(node);
    }
    if (b.align && b.align !== "left") node.style.textAlign = b.align;
    const runs = (b.runs || []).filter((r) => r.text);
    if (!runs.length) { node.appendChild(document.createElement("br")); continue; }
    for (const r of runs) {
      const t = document.createTextNode(r.text);
      if (!(r.b || r.i || r.u || r.color || r.size || r.font)) { node.appendChild(t); continue; }
      const span = document.createElement("span");
      if (r.b) span.style.fontWeight = "bold";
      if (r.i) span.style.fontStyle = "italic";
      if (r.u) span.style.textDecoration = "underline";
      if (r.color) span.style.color = r.color;
      if (r.size) span.style.fontSize = r.size + "px";
      if (r.font) span.style.fontFamily = r.font;
      span.appendChild(t);
      node.appendChild(span);
    }
  }
  return frag;
}

/* ================== Liste des notes ================== */
function buildCard(n) {
  const li = document.createElement("li");
  li.className = "card";
  li.dataset.id = n.id;
  li.innerHTML = '<div class="c-title"></div><div class="c-prev"></div><div class="c-foot"><span class="c-date"></span></div>';
  fillCard(li, n);
  li.addEventListener("click", () => selectNote(n.id));
  return li;
}
function fillCard(li, n) {
  li.querySelector(".c-title").textContent = n.title.trim() || "Sans titre";
  li.querySelector(".c-prev").textContent = plain(n.blocks).slice(0, 140) || "Aucun contenu";
  li.querySelector(".c-date").textContent = relTime(n.updated);
  const foot = li.querySelector(".c-foot");
  let badge = foot.querySelector(".c-file");
  if (n.path && !badge) {
    badge = document.createElement("span");
    badge.className = "c-file";
    badge.innerHTML = svg("fileText") + "TXT";
    foot.appendChild(badge);
  } else if (!n.path && badge) badge.remove();
  li.classList.toggle("active", n.id === state.activeId);
}
function visibleNotes() {
  const q = fold(el.search.value.trim());
  if (!q) return state.notes;
  return state.notes.filter((n) => fold(n.title + " " + plain(n.blocks)).includes(q));
}
function renderList(animate = false) {
  const list = visibleNotes();
  el.notes.replaceChildren(...list.map((n, i) => {
    const li = buildCard(n);
    if (animate) { li.classList.add("enter"); li.style.setProperty("--i", Math.min(i, 14)); }
    return li;
  }));
  if (!list.length) {
    const p = document.createElement("li");
    p.className = "notes-empty";
    p.textContent = state.notes.length ? "Aucune note ne correspond." : "Pas encore de notes.";
    el.notes.appendChild(p);
  }
  updateCount();
}
const cardOf = (id) => el.notes.querySelector(`.card[data-id="${id}"]`);
function updateCard(id) {
  const n = state.notes.find((x) => x.id === id);
  const li = cardOf(id);
  if (n && li) fillCard(li, n);
}
function updateCount() {
  const c = state.notes.length;
  el.count.textContent = c === 0 ? "Aucune note" : c === 1 ? "1 note" : `${c} notes`;
}
function markActiveCard() {
  el.notes.querySelectorAll(".card").forEach((li) => li.classList.toggle("active", +li.dataset.id === state.activeId));
  const li = cardOf(state.activeId);
  if (li) li.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

/* ================== Affichage d'une note ================== */
function showEditor(show) {
  el.sheet.hidden = !show;
  el.empty.hidden = show;
  el.toolbar.style.visibility = show ? "visible" : "hidden";
  el.btnSave.disabled = !show;
  el.btnDelete.disabled = !show;
  if (!show) { el.chip.hidden = true; setSave(null); }
}
function renderMeta() {
  const n = active();
  if (!n) return;
  const w = words(n.blocks);
  el.meta.textContent = `Modifiée ${relTime(n.updated)} · ${w} mot${w > 1 ? "s" : ""}`;
}
function renderFileChip() {
  const n = active();
  el.chip.hidden = !n;
  if (!n) return;
  if (n.path) {
    el.chip.className = "chip linked";
    el.chip.innerHTML = `${svg("fileText")}<span class="name"></span><span class="where"></span>`;
    el.chip.querySelector(".name").textContent = fileName(n.path);
    el.chip.querySelector(".where").textContent = "· " + folderName(n.path);
    el.chip.dataset.tip = `Enregistrement automatique dans :\n${n.path}\n(clic : afficher dans l'explorateur)`;
    el.btnSave.dataset.tip = "Déjà enregistrée automatiquement dans son fichier .txt";
  } else {
    el.chip.className = "chip";
    el.chip.innerHTML = `${svg("fileText")}<span class="name">Pas encore de fichier .txt</span>`;
    el.chip.dataset.tip = "Clique sur « Enregistrer » pour créer le fichier .txt sur le Bureau";
    el.btnSave.dataset.tip = "Enregistrer en .txt sur le Bureau (Ctrl+S)";
  }
}
let saveHideTimer;
function setSave(kind) {
  const s = el.saveState;
  clearTimeout(saveHideTimer);
  s.className = "save-state" + (kind ? " show " + kind : "");
  const text = { pending: "Modifications…", saving: "Enregistrement…", saved: "Enregistré", error: "Erreur d'enregistrement" }[kind] || "";
  s.querySelector(".save-text").textContent = text;
  if (kind === "saved") saveHideTimer = setTimeout(() => s.classList.remove("show"), 1800);
}
function checkEmpty() {
  const empty = el.editor.textContent.replace(/​/g, "") === "" && !el.editor.querySelector("li");
  el.editor.classList.toggle("is-empty", empty);
}
function renderNote(n, animate = true) {
  el.title.value = n.title;
  el.editor.replaceChildren(blocksToDom(n.blocks || []));
  state.lastRange = null;
  checkEmpty();
  renderMeta();
  renderFileChip();
  showEditor(true);
  refreshToolbar();
  if (animate) {
    el.sheet.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
  }
}

async function selectNote(id, animate = true) {
  if (id === state.activeId && !el.sheet.hidden) return;
  await flush();
  try {
    const fresh = await invoke("get_note", { id });
    upsert(fresh);
    state.activeId = id;
    renderNote(fresh, animate);
    updateCard(id);
    markActiveCard();
  } catch (e) { toast(String(e), "error"); }
}
function upsert(n) {
  const i = state.notes.findIndex((x) => x.id === n.id);
  if (i >= 0) state.notes[i] = n; else state.notes.unshift(n);
}

/* ================== Enregistrement ================== */
function markDirty() {
  if (!state.activeId) return;
  state.dirty = true;
  setSave("pending");
  clearTimeout(state.timer);
  state.timer = setTimeout(flush, 450);
}

function collect() {
  const n = active();
  if (!n) return null;
  n.title = el.title.value;
  n.blocks = domToBlocks(el.editor);
  n.updated = Date.now();
  return n;
}

function flush() {
  clearTimeout(state.timer);
  if (!state.dirty) return state.queue;
  state.dirty = false;
  const n = collect();
  if (!n) return state.queue;
  const { id, title, blocks } = n;
  updateCard(id);
  renderMeta();
  setSave("saving");
  state.queue = state.queue
    .then(() => invoke("update_note", { id, title, blocks }))
    .then((res) => {
      const changed = n.path !== res.path;
      n.path = res.path;
      if (res.unlinked) toast("Le fichier .txt a été déplacé ou supprimé : la note n'y est plus liée.", "info");
      if (changed) { updateCard(id); if (id === state.activeId) renderFileChip(); }
      if (!state.dirty) setSave("saved");
    })
    .catch((e) => { setSave("error"); toast(String(e), "error"); });
  return state.queue;
}

/* ================== Actions ================== */
async function newNote() {
  await flush();
  try {
    const n = await invoke("create_note");
    state.notes.unshift(n);
    el.search.value = "";
    renderList();
    const li = cardOf(n.id);
    if (li) li.classList.add("enter");
    await selectNote(n.id);
    el.title.focus();
    el.title.select();
  } catch (e) { toast(String(e), "error"); }
}

async function deleteNote() {
  const n = active();
  if (!n) return;
  if (state.settings.confirmations) {
    const res = await modal({
      title: "Supprimer cette note ?",
      text: n.path
        ? `« ${n.title.trim() || "Sans titre"} » sera retirée de l'application. Le fichier ${fileName(n.path)} reste sur ton ordinateur.`
        : `« ${n.title.trim() || "Sans titre"} » sera supprimée définitivement.`,
      check: "Ne plus demander de confirmation",
      actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Supprimer", kind: "danger-solid", value: true, primary: true }],
    });
    if (!res.value) return;
    if (res.checked) setConfirmations(false);
  }
  clearTimeout(state.timer);
  state.dirty = false;
  await state.queue;
  const idx = visibleNotes().findIndex((x) => x.id === n.id);
  const li = cardOf(n.id);
  try {
    await invoke("delete_note", { id: n.id });
  } catch (e) { toast(String(e), "error"); return; }
  state.notes = state.notes.filter((x) => x.id !== n.id);
  state.activeId = null;
  if (li) {
    li.style.maxHeight = li.offsetHeight + "px";
    requestAnimationFrame(() => { li.classList.add("leaving"); li.style.maxHeight = ""; });
    setTimeout(() => { li.remove(); updateCount(); if (!state.notes.length) renderList(); }, 260);
  }
  const rest = visibleNotes();
  const next = rest[Math.min(idx, rest.length - 1)] || state.notes[0];
  if (next) await selectNote(next.id);
  else showEditor(false);
  updateCount();
  if (state.settings.confirmations) toast("Note supprimée", "ok");
}

async function openFile() {
  await flush();
  try {
    const n = await invoke("open_file_dialog");
    if (n) receiveNote(n, true);
  } catch (e) { toast(String(e), "error"); }
}

async function receiveNote(n, fromDialog) {
  await flush();
  const existed = state.notes.some((x) => x.id === n.id);
  upsert(n);
  if (!existed) {
    el.search.value = "";
    renderList();
    const li = cardOf(n.id);
    if (li) li.classList.add("enter");
  }
  state.activeId = null; // force le rechargement depuis le disque
  await selectNote(n.id);
  if (state.settings.confirmations || !fromDialog) {
    toast(`« ${fileName(n.path)} » ouvert — tes modifications y sont enregistrées automatiquement.`, "ok");
  }
}

async function saveToDesktop() {
  const n = active();
  if (!n) return;
  clearTimeout(state.timer);
  state.dirty = false;
  collect();
  setSave("saving");
  const { id, title, blocks } = n;
  const wasLinked = !!n.path;
  state.queue = state.queue.then(() => invoke("save_to_desktop", { id, title, blocks }));
  try {
    const res = await state.queue;
    n.path = res.path;
    renderFileChip();
    updateCard(id);
    setSave("saved");
    if (state.settings.confirmations || !wasLinked) {
      toast(wasLinked ? `Enregistré dans ${fileName(res.path)}` : `Créé sur le Bureau : ${fileName(res.path)}`, "ok",
        { label: "Afficher", fn: () => invoke("show_in_folder", { path: res.path }) });
    }
  } catch (e) {
    setSave("error");
    toast(String(e), "error");
    state.queue = Promise.resolve();
  }
}

/* ================== Réglages ================== */
function applyTheme(animate) {
  const html = document.documentElement;
  if (animate) {
    html.classList.add("theming");
    setTimeout(() => html.classList.remove("theming"), 380);
  }
  html.classList.toggle("dark", state.settings.dark);
  html.classList.toggle("light", !state.settings.dark);
  const b = el.btnTheme;
  b.innerHTML = svg(state.settings.dark ? "sun" : "moon");
  b.dataset.tip = state.settings.dark ? "Passer en mode clair" : "Passer en mode sombre";
  refreshToolbar();
}
function renderConfirmBtn() {
  const on = state.settings.confirmations;
  el.btnConfirm.innerHTML = svg(on ? "bell" : "bellOff");
  el.btnConfirm.classList.toggle("off", !on);
  el.btnConfirm.dataset.tip = on
    ? "Confirmations et messages activés — clic pour les couper"
    : "Confirmations et messages coupés — clic pour les réactiver";
}
function saveSettings() {
  invoke("set_settings", { settings: state.settings }).catch((e) => toast(String(e), "error"));
}
function toggleTheme() {
  state.settings.dark = !state.settings.dark;
  el.btnTheme.classList.add("spin");
  setTimeout(() => { applyTheme(true); el.btnTheme.classList.remove("spin"); }, 140);
  saveSettings();
}
function setConfirmations(on) {
  state.settings.confirmations = on;
  renderConfirmBtn();
  saveSettings();
  toast(on ? "Confirmations réactivées" : "Plus de confirmations ni de messages", "info");
}

/* ================== Mise en forme ================== */
const STATE_CMDS = ["bold", "italic", "underline", "insertUnorderedList", "insertOrderedList", "justifyLeft", "justifyCenter", "justifyRight"];
const inEditor = (node) => node && el.editor.contains(node);

document.addEventListener("selectionchange", () => {
  const sel = getSelection();
  if (sel.rangeCount && inEditor(sel.anchorNode)) {
    state.lastRange = sel.getRangeAt(0).cloneRange();
    refreshToolbarSoon();
  }
});
function restoreSelection() {
  el.editor.focus({ preventScroll: true });
  const r = state.lastRange;
  if (r && inEditor(r.startContainer)) {
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }
}
let refreshQueued = false;
function refreshToolbarSoon() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => { refreshQueued = false; refreshToolbar(); });
}
function refreshToolbar() {
  const sel = getSelection();
  const inside = sel.rangeCount && inEditor(sel.anchorNode);
  el.toolbar.querySelectorAll(".tb[data-cmd]").forEach((b) => {
    const cmd = b.dataset.cmd;
    if (!STATE_CMDS.includes(cmd)) return;
    let on = false;
    if (inside) try { on = document.queryCommandState(cmd); } catch { /* ignoré */ }
    if (b.classList.contains("active") !== on) b.classList.toggle("active", on);
  });
  const textColor = getComputedStyle(el.editor).color;
  let cur = textColor;
  let node = inside ? sel.anchorNode : null;
  if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
  if (node && inEditor(node)) {
    cur = getComputedStyle(node).color;
    const cs = getComputedStyle(node);
    const px = Math.round(parseFloat(cs.fontSize));
    el.size.value = [...el.size.options].some((o) => o.value === String(px)) && px !== 16 ? String(px) : "";
    const fam = cleanFont(cs.fontFamily);
    const opt = [...el.font.options].find((o) => o.value && fam && o.value.toLowerCase() === fam.toLowerCase());
    el.font.value = opt ? opt.value : "";
  } else {
    el.size.value = "";
    el.font.value = "";
  }
  el.colorBar.style.background = cur;
  state.currentColor = normColor(cur) === normColor(textColor) ? null : normColor(cur);
}

function tidy(node) {
  if ((node.getAttribute("style") || "").trim() === "") node.removeAttribute("style");
  if ((node.tagName === "SPAN" || node.tagName === "FONT") && !node.attributes.length) node.replaceWith(...node.childNodes);
}
function afterFormat(btn) {
  if (btn) { btn.classList.remove("pop"); void btn.offsetWidth; btn.classList.add("pop"); }
  checkEmpty();
  markDirty();
  refreshToolbar();
}
function exec(cmd, value = null, btn = null) {
  if (!state.activeId) return;
  restoreSelection();
  document.execCommand("styleWithCSS", false, true);
  document.execCommand(cmd, false, value);
  afterFormat(btn);
}

/** Applique une propriété (taille, couleur, police) avec une valeur « témoin » puis la remplace. */
function applyStyle({ cmd, sentinel, selector, prop, value, caretStyle, attr }) {
  if (!state.activeId) return;
  restoreSelection();
  const sel = getSelection();
  if (!sel.rangeCount) return;
  if (sel.isCollapsed) {
    if (value == null) return;
    // curseur sans sélection : le prochain texte tapé prendra ce style
    const span = document.createElement("span");
    span.style[caretStyle] = value;
    span.textContent = "​";
    const r = sel.getRangeAt(0);
    r.insertNode(span);
    const nr = document.createRange();
    nr.setStart(span.firstChild, 1);
    nr.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nr);
  } else {
    document.execCommand("styleWithCSS", false, true);
    document.execCommand(cmd, false, sentinel);
    el.editor.querySelectorAll(selector).forEach((node) => {
      if (node.tagName === "FONT") node.removeAttribute(attr);
      node.style[prop] = value == null ? "" : value;
      tidy(node);
    });
  }
  afterFormat();
}
const applySize = (px) => applyStyle({
  cmd: "fontSize", sentinel: "7", selector: '[style*="xxx-large"], font[size="7"]',
  prop: "fontSize", caretStyle: "fontSize", attr: "size", value: px ? px + "px" : null,
});
const applyColor = (hex) => applyStyle({
  cmd: "foreColor", sentinel: "#010203", selector: '[style*="rgb(1, 2, 3)"], font[color="#010203"]',
  prop: "color", caretStyle: "color", attr: "color", value: hex,
});
const applyFont = (name) => applyStyle({
  cmd: "fontName", sentinel: "NotesTemoin", selector: '[style*="NotesTemoin"], font[face="NotesTemoin"]',
  prop: "fontFamily", caretStyle: "fontFamily", attr: "face", value: name || null,
});

el.toolbar.addEventListener("mousedown", (e) => {
  if (e.target.closest("button")) e.preventDefault(); // garde la sélection dans le texte
});
el.toolbar.querySelectorAll(".tb[data-cmd]").forEach((b) => {
  b.addEventListener("click", () => exec(b.dataset.cmd, null, b));
});
el.size.addEventListener("change", () => applySize(el.size.value ? +el.size.value : null));
el.font.addEventListener("change", () => applyFont(el.font.value));

/* --- Palette de couleurs --- */
const SWATCHES = [null, "#ff5d5d", "#ff9f43", "#ffcf3f", "#5fd38d", "#2ec4b6", "#4dabf7", "#7b6cff", "#f783ac", "#9aa0a6"];
const swatchBox = $("swatches");
SWATCHES.forEach((c) => {
  const b = document.createElement("button");
  b.className = "swatch" + (c ? "" : " none");
  if (c) b.style.background = c;
  b.dataset.color = c || "";
  b.dataset.tip = c ? c.toUpperCase() : "Couleur par défaut";
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", () => { closePopover(); applyColor(c); });
  swatchBox.appendChild(b);
});
$("customColor").addEventListener("change", (e) => { closePopover(); applyColor(e.target.value); });

$("btnColor").addEventListener("click", (e) => {
  e.stopPropagation();
  if (!el.colorPop.hidden) return closePopover();
  const r = e.currentTarget.getBoundingClientRect();
  el.colorPop.hidden = false;
  const w = el.colorPop.offsetWidth;
  el.colorPop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  el.colorPop.style.top = r.bottom + 8 + "px";
  swatchBox.querySelectorAll(".swatch").forEach((s) => s.classList.toggle("current", (s.dataset.color || null) === (state.currentColor || null)));
});
function closePopover() { el.colorPop.hidden = true; }
document.addEventListener("mousedown", (e) => {
  if (!el.colorPop.hidden && !el.colorPop.contains(e.target) && !e.target.closest("#btnColor")) closePopover();
});

/* ================== Saisie ================== */
el.editor.addEventListener("input", () => {
  if (!el.editor.firstChild) {
    const frag = blocksToDom([]);
    const div = frag.firstChild;
    el.editor.appendChild(frag);
    const r = document.createRange();
    r.setStart(div, 0);
    r.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }
  checkEmpty();
  markDirty();
});
el.editor.addEventListener("paste", (e) => {
  // colle en texte brut (évite les couleurs bizarres venant d'ailleurs)
  e.preventDefault();
  const text = (e.clipboardData || window.clipboardData).getData("text/plain");
  document.execCommand("insertText", false, text);
});
el.editor.addEventListener("keyup", refreshToolbarSoon);
el.editor.addEventListener("mouseup", refreshToolbarSoon);
el.title.addEventListener("input", () => {
  const n = active();
  if (!n) return;
  n.title = el.title.value;
  updateCard(n.id);
  markDirty();
});
el.title.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    el.editor.focus();
    const r = document.createRange();
    r.setStart(el.editor, 0);
    r.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }
});
el.search.addEventListener("input", () => renderList());

/* ================== Infobulles ================== */
let tipTarget = null, tipTimer = null;
function hideTip() { clearTimeout(tipTimer); tipTarget = null; el.tooltip.classList.remove("show"); }
document.addEventListener("pointerover", (e) => {
  const t = e.target.closest("[data-tip]");
  if (t === tipTarget) return;
  hideTip();
  if (!t) return;
  tipTarget = t;
  tipTimer = setTimeout(() => {
    const tip = el.tooltip;
    tip.textContent = t.dataset.tip;
    tip.style.whiteSpace = "pre-line";
    const r = t.getBoundingClientRect();
    tip.style.left = "0px"; tip.style.top = "0px";
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let top = r.bottom + 8;
    if (top + th > innerHeight - 8) top = r.top - th - 8;
    tip.style.left = Math.max(8, Math.min(innerWidth - tw - 8, r.left + r.width / 2 - tw / 2)) + "px";
    tip.style.top = top + "px";
    tip.classList.add("show");
  }, 420);
});
document.addEventListener("pointerdown", hideTip, true);
document.addEventListener("pointerleave", hideTip);

/* ================== Notifications ================== */
function toast(text, kind = "ok", action = null) {
  const t = document.createElement("div");
  t.className = "toast " + kind;
  t.innerHTML = `<span class="t-ic">${svg(kind === "ok" ? "check" : kind === "error" ? "alert" : "info")}</span><span class="t-text"></span>`;
  t.querySelector(".t-text").textContent = text;
  if (action) {
    const b = document.createElement("button");
    b.className = "t-act";
    b.textContent = action.label;
    b.addEventListener("click", () => { action.fn(); close(); });
    t.appendChild(b);
  }
  el.toasts.appendChild(t);
  let gone = false;
  const close = () => {
    if (gone) return;
    gone = true;
    t.classList.add("out");
    setTimeout(() => t.remove(), 260);
  };
  let timer = setTimeout(close, kind === "error" ? 6000 : 3600);
  t.addEventListener("mouseenter", () => clearTimeout(timer));
  t.addEventListener("mouseleave", () => { timer = setTimeout(close, 1800); });
  while (el.toasts.children.length > 4) el.toasts.firstChild.remove();
}

/* ================== Fenêtres modales ================== */
function modal({ title, text, html, check, actions, className = "" }) {
  return new Promise((resolve) => {
    const back = document.createElement("div");
    back.className = "backdrop";
    const d = document.createElement("div");
    d.className = "dialog " + className;
    d.setAttribute("role", "dialog");
    if (html) d.innerHTML = html;
    else {
      const h = document.createElement("h3"); h.textContent = title; d.appendChild(h);
      const p = document.createElement("p"); p.textContent = text; d.appendChild(p);
    }
    let box = null;
    if (check) {
      const lab = document.createElement("label");
      lab.className = "d-check";
      lab.innerHTML = '<input type="checkbox"><span></span>';
      lab.querySelector("span").textContent = check;
      box = lab.querySelector("input");
      d.appendChild(lab);
    }
    const row = document.createElement("div");
    row.className = "d-actions";
    let primary = null;
    const done = (value) => {
      document.removeEventListener("keydown", onKey, true);
      back.classList.remove("open");
      setTimeout(() => back.remove(), 240);
      resolve({ value, checked: box ? box.checked : false });
    };
    for (const a of actions) {
      const b = document.createElement("button");
      b.className = "btn " + (a.kind || "");
      b.textContent = a.label;
      b.addEventListener("click", () => done(a.value));
      row.appendChild(b);
      if (a.primary) primary = b;
    }
    d.appendChild(row);
    back.appendChild(d);
    back.addEventListener("mousedown", (e) => { if (e.target === back) done(actions[0].value); });
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(actions[0].value); }
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); (primary || row.lastChild).click(); }
    };
    document.addEventListener("keydown", onKey, true);
    el.modalRoot.appendChild(back);
    requestAnimationFrame(() => { back.classList.add("open"); (primary || row.lastChild).focus(); });
  });
}

function showWelcome() {
  modal({
    className: "welcome",
    html: `
      <img class="w-logo" src="assets/logo.png" alt="">
      <h3>Merci d'utiliser mon application !</h3>
      <p>Notes est encore en développement et continue de s'améliorer.<br>Si tu trouves un bug, signale-le-moi sur Discord :</p>
      <div class="discord">Discord · Neoofix</div>
      <div class="sign">— Neoofix</div>`,
    actions: [{ label: "Avec plaisir !", kind: "primary", value: true, primary: true }],
  });
}

/* ================== Raccourcis & boutons ================== */
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "n") { e.preventDefault(); newNote(); }
  else if (k === "o") { e.preventDefault(); openFile(); }
  else if (k === "s") { e.preventDefault(); saveToDesktop(); }
  else if (["b", "i", "u"].includes(k) && inEditor(document.activeElement) === false && document.activeElement !== el.editor) {
    e.preventDefault(); // pas de mise en forme dans le titre ou la recherche
  }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePopover(); });

$("btnNew").addEventListener("click", newNote);
$("emptyNew").addEventListener("click", newNote);
$("btnOpen").addEventListener("click", openFile);
$("emptyOpen").addEventListener("click", openFile);
el.btnSave.addEventListener("click", saveToDesktop);
el.btnDelete.addEventListener("click", deleteNote);
el.btnTheme.addEventListener("click", toggleTheme);
el.btnConfirm.addEventListener("click", () => setConfirmations(!state.settings.confirmations));
el.chip.addEventListener("click", () => {
  const n = active();
  if (n && n.path) invoke("show_in_folder", { path: n.path }).catch((e) => toast(String(e), "error"));
});
window.addEventListener("blur", () => flush());
setInterval(() => {
  // rafraîchit les « il y a 5 min »
  el.notes.querySelectorAll(".card").forEach((li) => {
    const n = state.notes.find((x) => x.id === +li.dataset.id);
    if (n) li.querySelector(".c-date").textContent = relTime(n.updated);
  });
  renderMeta();
}, 30000);

/* ================== Démarrage ================== */
async function start() {
  injectIcons();
  let boot;
  try {
    boot = await invoke("boot");
  } catch (e) {
    boot = { notes: [], settings: state.settings, welcome: false, opened: null };
    toast(String(e), "error");
  }
  state.notes = boot.notes;
  state.settings = boot.settings;
  applyTheme(false);
  renderConfirmBtn();
  renderList(true);
  const first = boot.opened ?? (state.notes[0] && state.notes[0].id);
  if (first) await selectNote(first, false);
  else showEditor(false);
  invoke("app_ready");
  if (boot.welcome) setTimeout(showWelcome, 450);

  listen("open-note", (e) => receiveNote(e.payload, false));
  listen("app-error", (e) => toast(String(e.payload), "error"));
  listen("tauri://drag-enter", () => el.drop.classList.add("show"));
  listen("tauri://drag-leave", () => el.drop.classList.remove("show"));
  listen("tauri://drag-drop", () => el.drop.classList.remove("show"));
  try {
    window.__TAURI__.window.getCurrentWindow().onCloseRequested(async () => { await flush(); });
  } catch { /* ignoré */ }
}

start();
