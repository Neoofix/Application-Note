"use strict";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
// raccourcis choisis par l'utilisateur (perso.js) : enregistré en premier pour passer avant tous les autres
window.addEventListener("keydown", (e) => { if (typeof persoKeydown === "function") persoKeydown(e); }, true);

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
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  checkSquare: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m8 12 3 3 5-6"/>',
  alert: '<path d="M12 8v4M12 16h.01"/><circle cx="12" cy="12" r="10"/>',
  info: '<path d="M12 16v-4M12 8h.01"/><circle cx="12" cy="12" r="10"/>',
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  unlink: '<path d="m18.84 12.25 1.72-1.71a5 5 0 0 0-7.07-7.07l-1.72 1.71M5.17 11.75l-1.71 1.71a5 5 0 0 0 7.07 7.07l1.71-1.71M8 2v3M2 8h3M16 22v-3M22 16h-3"/>',
  external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  copy: '<rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/>',
  edit: '<path d="M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  table: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  palette: '<circle cx="13.5" cy="6.5" r="1.2" fill="currentColor"/><circle cx="17.5" cy="10.5" r="1.2" fill="currentColor"/><circle cx="8.5" cy="7.5" r="1.2" fill="currentColor"/><circle cx="6.5" cy="12.5" r="1.2" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.13-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.55-2.5 5.55-5.55C21.97 6.01 17.46 2 12 2z"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  refresh: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
  sparkle: '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/>',
  keyboard: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M7 16h10"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5Z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  terminal: '<path d="m4 17 6-6-6-6M12 19h8"/>',
  graph: '<circle cx="5" cy="6" r="2.5"/><circle cx="19" cy="5" r="2.5"/><circle cx="12" cy="18" r="2.5"/><circle cx="18" cy="15" r="1.8"/><path d="M7.3 6.8 10.5 16M7.4 5.8l9.2-.6M17.8 7.3l-4.6 8.6M14.4 17.4l1.9-1.4"/>',
  folderPlus: '<path d="M12 10v6M9 13h6"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  filePlus: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M12 12v6M9 15h6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  notebook: '<path d="M2 6h4M2 10h4M2 14h4M2 18h4"/><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M16 2v20"/>',
  box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  more: '<circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/><circle cx="5" cy="12" r="1.4" fill="currentColor"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
  puzzle: '<path d="M15.39 4.39a1 1 0 0 0 1.68-.47 2.5 2.5 0 1 1 3.01 3.01 1 1 0 0 0-.47 1.68l1.56 1.56a2.4 2.4 0 0 1 0 3.4l-1.56 1.56a1 1 0 0 1-1.68-.47 2.5 2.5 0 1 0-3.01 3.01 1 1 0 0 1 .47 1.68l-1.56 1.56a2.4 2.4 0 0 1-3.4 0l-1.56-1.56a1 1 0 0 0-1.68.47 2.5 2.5 0 1 1-3.01-3.01 1 1 0 0 0 .47-1.68l-1.56-1.56a2.4 2.4 0 0 1 0-3.4l1.56-1.56a1 1 0 0 1 1.68.47 2.5 2.5 0 1 0 3.01-3.01 1 1 0 0 1-.47-1.68l1.56-1.56a2.4 2.4 0 0 1 3.4 0Z"/>',
  command: '<path d="M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2Z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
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
  codeHost: $("codeHost"), customHost: $("customHost"), codeStatus: $("codeStatus"), toolbarWrap: document.querySelector(".toolbar-wrap"), tableBar: $("tableBar"), tablePop: $("tablePop"), linkCard: $("linkCard"),
  docBar: $("docBar"), docText: $("docText"), docUnlock: $("docUnlock"), docOriginal: $("docOriginal"),
  btnRun: $("btnRun"), btnMd: $("btnMd"), heading: $("heading"), backlinks: $("backlinks"),
};

const state = {
  notes: [],
  activeId: null,
  settings: {
    dark: true, confirmations: true, accent: "", editorSize: 16, editorFont: "", pageWidth: "normal",
    spellcheck: false, saveDir: null, askSavePath: true, askDefault: true, autoUpdate: true,
    markdown: false, autocomplete: true, projects: [], project: null, tab: "notes",
  },
  version: "",
  desktop: null,
  dirty: false,
  timer: null,
  queue: Promise.resolve(),
  lastRange: null,
};
const active = () => state.notes.find((n) => n.id === state.activeId) || null;

/* ================== Utilitaires ================== */
const fileName = (p) => (p || "").split(/[\\/]/).pop();
const folderName = (p) => { const parts = (p || "").split(/[\\/]/); return parts[parts.length - 2] || ""; };
const runsText = (runs) => (runs || []).map((r) => r.text).join("");
const blockText = (b) => b.kind === "table"
  ? (b.rows || []).map((row) => row.map(runsText).join(" ")).join(" ")
  : runsText(b.runs);
const plain = (blocks) => (blocks || []).map(blockText).join(" ").replace(/​/g, "").replace(/\s+/g, " ").trim();
/** Début du texte (`plain` coupé), sans relire toute la note : une carte est remplie à chaque lettre du titre. */
function preview(blocks, max) {
  let text = "";
  for (let i = 0, n = 4; text.length <= max && i < (blocks || []).length; i = n, n *= 4) text = plain(blocks.slice(0, n));
  return text.slice(0, max);
}
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Documents ouverts dans l'éditeur avec mise en forme (Word, Excel, PowerPoint, RTF). */
const OFFICE = { docx: "Word", docm: "Word", xlsx: "Excel", xlsm: "Excel", pptx: "PowerPoint", pptm: "PowerPoint", rtf: "RTF" };
// note verrouillée : le type de son contenu (le fichier, lui, est un .notes-verrou)
const noteExt = (n) => (n.sealed ? n.ext || "txt" : n.path ? extOf(n.path) : n.ext || "txt");
const officeKind = (n) => (n ? OFFICE[noteExt(n)] || null : null);
const MD_EXTS = ["md", "markdown"];
/** Note écrite en Markdown (.md, ou .txt passé en Markdown). */
const isMdNote = (n) => !!n && (!!n.md || MD_EXTS.includes(noteExt(n)));
/** Fichier autre que .txt, Markdown et Office (ou note de code pas encore enregistrée) : éditeur de code, texte brut. */
const isPlainNote = (n) => !!n && noteExt(n) !== "txt" && !officeKind(n) && !MD_EXTS.includes(noteExt(n));
const noteLang = (n) => (n.path ? NotesCode.langFor(n.path) : NotesCode.byExt(n.ext));
const blocksText = (blocks) => (blocks || []).map((b) => (b.kind === "table"
  ? (b.rows || []).map((r) => r.map(runsText).join("\t")).join("\n") : runsText(b.runs))).join("\n");
const textToBlocks = (t) => (t === "" ? [] : t.split("\n").map((l) => ({
  kind: "p", align: "left", runs: l ? [{ text: l, b: false, i: false, u: false }] : [],
})));
const plainMode = () => isPlainNote(active());
/** Éditeur d'extension affiché pour la note active ({ id, label… }) ou null (voir extensions.js). */
const customEditorShown = () => (typeof extEditorShown === "function" ? extEditorShown() : null);
const extOf = (p) => { const m = fileName(p).match(/\.([^.]+)$/); return m ? m[1].toLowerCase() : ""; };

/** Adresse tapée par l'utilisateur -> lien utilisable (ou null). */
function normalizeUrl(raw) {
  let u = (raw || "").trim();
  if (!u || /\s/.test(u)) return null;
  if (/^(https?:\/\/|mailto:)/i.test(u)) return u.length > 8 ? u : null;
  if (/^www\./i.test(u)) return "https://" + u;
  if (/^[^@/\s]+@[^@/\s]+\.[a-z]{2,}$/i.test(u)) return "mailto:" + u;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(u)) return "https://" + u;
  return null;
}
const looksLikeUrl = (t) => /^(https?:\/\/|www\.)\S+$/i.test((t || "").trim());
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
    case "A": if (node.getAttribute("href")) g.link = node.getAttribute("href"); break;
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
const sameStyle = (a, b) => a.b === b.b && a.i === b.i && a.u === b.u && a.color === b.color && a.size === b.size && a.font === b.font && a.link === b.link;
const OPT_KEYS = ["color", "size", "font", "link"];

function domToBlocks(root) {
  const blocks = [];
  let cur = null;
  const ensure = (ctx) => {
    if (!cur) {
      cur = { kind: ctx.kind, align: ctx.align, runs: [] };
      if (ctx.kind === "task" && ctx.checked) cur.checked = true;
      if (ctx.kind === "task" && ctx.doing) cur.doing = true;
      if (ctx.src) cur.src = ctx.src;
      if (ctx.lock) cur.lock = true;
      blocks.push(cur);
    }
    return cur;
  };
  const push = (ctx, text, f) => {
    text = text.replace(/​/g, "").replace(/ /g, " ");
    if (!text) { ensure(ctx); return; }
    const b = ensure(ctx);
    const run = { text, b: !!f.b, i: !!f.i, u: !!f.u, color: f.color || null, size: f.size || null, font: f.font || null, link: f.link || null };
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
        else if (ch.classList.contains("img-block")) {
          // image (images.js)
          cur = null;
          const b = typeof imageBlockFromDom === "function" ? imageBlockFromDom(ch) : null;
          if (b) blocks.push(b);
        } else if (tag === "TABLE") {
          cur = null;
          const t = tableToBlock(ch);
          if (t) blocks.push(t);
          cur = null;
        } else if (tag === "UL" || tag === "OL") {
          cur = null;
          walk(ch, { kind: tag === "UL" ? "ul" : "ol", align: alignOf(ch) || ctx.align }, readFmt(ch, f));
          cur = null;
        } else if (BLOCK_TAGS.has(tag)) {
          cur = null;
          const before = blocks.length;
          const sub = { kind: ctx.kind, align: alignOf(ch) || ctx.align, src: ch.dataset.src || null, lock: ch.dataset.lock === "1" };
          // tâche (case à cocher, taches.js)
          if (ch.classList.contains("task")) { sub.kind = "task"; sub.checked = ch.dataset.task === "1"; sub.doing = ch.dataset.task === "/"; }
          walk(ch, sub, readFmt(ch, f));
          // bloc verrouillé vide (ligne de séparation) : on le garde
          if (sub.lock && blocks.length === before) ensure(sub);
          cur = null;
        } else if (tag !== "STYLE" && tag !== "SCRIPT") {
          walk(ch, ctx, readFmt(ch, f));
        }
      }
    }
  };
  walk(root, { kind: "p", align: "left" }, {});
  // le Rust attend des champs optionnels absents plutôt que null
  for (const b of blocks) for (const r of b.runs) for (const k of OPT_KEYS) if (r[k] == null) delete r[k];
  return blocks;
}

/** <table> -> bloc tableau (le texte de chaque cellule tient sur une ligne). */
function tableToBlock(table) {
  const rows = [...table.rows].map((tr) => [...tr.cells].map((cell) => {
    const runs = [];
    domToBlocks(cell).forEach((b) => {
      if (b.kind === "table") return;
      if (runs.length && b.runs.length) runs.push({ text: " ", b: false, i: false, u: false });
      for (const r of b.runs) {
        const last = runs[runs.length - 1];
        if (last && sameStyle(last, r)) last.text += r.text; else runs.push({ ...r });
      }
    });
    return runs;
  })).filter((r) => r.length);
  if (!rows.length) return null;
  const header = !!(table.rows[0] && table.rows[0].cells[0] && table.rows[0].cells[0].tagName === "TH");
  const b = { kind: "table", align: "left", runs: [], rows, header };
  if (table.dataset.src) b.src = table.dataset.src;
  return b;
}

function styledNode(r) {
  const t = document.createTextNode(r.text);
  if (!(r.b || r.i || r.u || r.color || r.size || r.font)) return t;
  const span = document.createElement("span");
  if (r.b) span.style.fontWeight = "bold";
  if (r.i) span.style.fontStyle = "italic";
  if (r.u) span.style.textDecoration = "underline";
  if (r.color) span.style.color = r.color;
  if (r.size) span.style.fontSize = r.size + "px";
  if (r.font) span.style.fontFamily = r.font;
  span.appendChild(t);
  return span;
}
/** Ajoute des morceaux de texte ; ceux qui partagent un lien vont dans le même <a>. */
function appendRuns(node, runs) {
  let a = null;
  for (const r of runs) {
    if (!r.text) continue;
    if (r.link) {
      if (!a || a.getAttribute("href") !== r.link) {
        a = document.createElement("a");
        a.setAttribute("href", r.link);
        node.appendChild(a);
      }
      a.appendChild(styledNode(r));
    } else {
      a = null;
      node.appendChild(styledNode(r));
    }
  }
}
const newCell = (tag) => { const c = document.createElement(tag); c.appendChild(document.createElement("br")); return c; };
function makeTable(rows, header) {
  const table = document.createElement("table");
  const body = document.createElement("tbody");
  table.appendChild(body);
  rows.forEach((row, ri) => {
    const tr = document.createElement("tr");
    for (const runs of row) {
      const tag = ri === 0 && header ? "th" : "td";
      if (runs && runs.some((r) => r.text)) {
        const c = document.createElement(tag);
        appendRuns(c, runs);
        tr.appendChild(c);
      } else tr.appendChild(newCell(tag));
    }
    body.appendChild(tr);
  });
  return table;
}
const NUM_CELL = /^[-+(]?\s?[\d\s\u202f.,]+\)?\s?(%|€|\$|£)?$|^[$€£]\s?[\d\s.,]+$/;
const emptyLine = () => { const d = document.createElement("div"); d.appendChild(document.createElement("br")); return d; };

function blocksToDom(blocks) {
  const frag = document.createDocumentFragment();
  let list = null;
  for (const b of blocks.length ? blocks : [{ kind: "p", align: "left", runs: [] }]) {
    if (b.kind === "img") {
      // image (images.js)
      list = null;
      if (typeof imageEl === "function") frag.appendChild(imageEl(b));
      continue;
    }
    if (b.kind === "table") {
      list = null;
      const t = makeTable(b.rows || [], b.header);
      if (b.src) t.dataset.src = b.src;
      // Excel : les nombres sont alignés à droite, comme dans le tableur
      if (/^x:/.test(b.src || "")) t.querySelectorAll("td").forEach((c) => { if (NUM_CELL.test(c.textContent.trim())) c.classList.add("num"); });
      frag.appendChild(t);
      continue;
    }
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
      if (b.kind === "task") { node.className = "task"; node.dataset.task = b.checked ? "1" : b.doing ? "/" : "0"; }
    }
    if (b.align && b.align !== "left") node.style.textAlign = b.align;
    if (b.src) node.dataset.src = b.src;
    if (b.src === "md:hr") {
      // ligne de séparation Markdown (---)
      node.dataset.lock = "1";
      node.contentEditable = "false";
      node.className = "md-hr";
      node.appendChild(document.createElement("br"));
      continue;
    }
    if (b.lock) {
      // contenu gardé tel quel (image, champ, titre de feuille ou de diapositive…)
      node.dataset.lock = "1";
      node.contentEditable = "false";
      const sep = /:s$/.test(b.src || ""), head = /:t$/.test(b.src || "");
      node.className = sep ? "locked sep" : head ? "locked part" : "locked";
      if (!sep && !head) node.dataset.tip = "Contenu spécial gardé tel quel dans le document (non modifiable ici)";
    }
    const runs = (b.runs || []).filter((r) => r.text);
    if (!runs.length) { node.appendChild(document.createElement("br")); continue; }
    appendRuns(node, runs);
  }
  // toujours une ligne après un tableau ou une image, pour pouvoir écrire en dessous
  if (frag.lastChild && (frag.lastChild.tagName === "TABLE" || frag.lastChild.classList.contains("img-block"))) frag.appendChild(emptyLine());
  // notes d'Obsidian : en-tête YAML, rappels, sous-listes (obsidian.js)
  if (typeof obsidianDecorate === "function") obsidianDecorate(frag);
  return frag;
}

/* ================== Liste des notes ================== */
/** Date d'une note : « il y a 2 h » ou date complète (perso.js). */
const noteDate = (ms) => (typeof persoDate === "function" ? persoDate(ms) : relTime(ms));
function buildCard(n) {
  const li = document.createElement("li");
  li.className = "card";
  li.dataset.id = n.id;
  li.innerHTML = '<div class="c-title"></div><div class="c-prev"></div><div class="c-foot"><span class="c-date"></span></div>';
  fillCard(li, n);
  const id = n.id; // pas la note elle-même : son contenu resterait en mémoire après un verrouillage
  li.addEventListener("click", () => selectNote(id));
  return li;
}
function fillCard(li, n) {
  // seulement ce qui change : remettre le même texte ferait recalculer toute la liste
  const set = (sel, text) => { const x = li.querySelector(sel); if (x.textContent !== text) x.textContent = text; };
  set(".c-title", n.title.trim() || "Sans titre");
  // fichier ouvert par l'éditeur d'une extension (diagramme…) : son nom plutôt que le texte brut (XML…)
  const ed = isPlainNote(n) && typeof extEditorByExt === "function" ? extEditorByExt(noteExt(n)) : null;
  set(".c-prev", ed ? ed.label : preview(n.blocks, 240) || "Aucun contenu");
  set(".c-date", noteDate(n.updated));
  const foot = li.querySelector(".c-foot");
  let badge = foot.querySelector(".c-file");
  const ext = n.path ? extOf(n.path) || "fichier" : n.ext;
  if (ext && !badge) {
    badge = document.createElement("span");
    badge.className = "c-file";
    foot.appendChild(badge);
  } else if (!ext && badge) { badge.remove(); badge = null; }
  if (badge) {
    const icon = n.path || OFFICE[ext] ? "fileText" : "code", key = icon + ext;
    if (badge.dataset.k !== key) { badge.dataset.k = key; badge.innerHTML = svg(icon) + esc(ext.toUpperCase().slice(0, 5)); }
    badge.classList.toggle("unsaved", !n.path);
  }
  li.classList.toggle("active", n.id === state.activeId);
  decorateCard(li, n);
}
/** Fichier rangé dans un projet : il apparaît dans l'arbre du projet, pas dans la liste des notes. */
const normPath = (p) => (p || "").replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
const isUnder = (p, dir) => { const a = normPath(p), d = normPath(dir); return !!d && (a === d || a.startsWith(d + "\\")); };
const inProject = (n) => !!(n && n.path && state.settings.project && isUnder(n.path, state.settings.project));
/** Fichier d'un projet de la liste (ouvert ou non) : rangé dans l'onglet Projets, pas dans Notes. */
const inAnyProject = (n) => !!(n && n.path) && [state.settings.project, ...(state.settings.projects || [])].some((p) => p && isUnder(n.path, p));
function visibleNotes() {
  const list = sortNotes(state.notes.filter((n) => !inAnyProject(n)));
  const q = fold(state.settings.tab === "notes" ? el.search.value.trim() : "");
  if (!q) return list;
  // note verrouillée : seul son titre est cherché, jamais son contenu
  return list.filter((n) => fold(n.title + " " + (n.sealed ? "" : plain(n.blocks))).includes(q));
}
/** Cartes pas encore créées : une longue liste s'affiche tout de suite, la suite arrive par paquets. */
const LIST_STEP = 100;
const listRest = { notes: [], timer: null };
/** Ajoute les `n` cartes suivantes (toutes si `n` est absent). */
function listMore(n = listRest.notes.length) {
  clearTimeout(listRest.timer);
  if (!listRest.notes.length) return;
  el.notes.append(...listRest.notes.splice(0, n).map(buildCard));
  if (listRest.notes.length) listRest.timer = setTimeout(listMore, 30, LIST_STEP);
}
function renderList(animate = false) {
  const list = visibleNotes();
  clearTimeout(listRest.timer);
  listRest.notes = list.slice(LIST_STEP);
  if (listRest.notes.length) listRest.timer = setTimeout(listMore, 60, LIST_STEP);
  el.notes.replaceChildren(...list.slice(0, LIST_STEP).map((n, i) => {
    const li = buildCard(n);
    // 40 premières cartes : de quoi remplir l'écran (une animation par note coûtait cher au démarrage)
    if (animate && i < 40) { li.classList.add("enter"); li.style.setProperty("--i", Math.min(i, 14)); }
    return li;
  }));
  if (!list.length) {
    const p = document.createElement("li");
    p.className = "notes-empty";
    p.textContent = state.notes.some((n) => !inAnyProject(n)) ? "Aucune note ne correspond." : "Pas encore de notes.";
    el.notes.appendChild(p);
  }
  updateCount();
}
const cardOf = (id) => {
  if (listRest.notes.some((n) => n.id === id)) listMore();
  return el.notes.querySelector(`.card[data-id="${id}"]`);
};
function updateCard(id) {
  const n = state.notes.find((x) => x.id === id);
  const li = cardOf(id);
  if (n && li) fillCard(li, n);
}
function updateCount() {
  const c = state.notes.filter((n) => !inAnyProject(n)).length;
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
  $("btnMore").disabled = !show;
  noteShown(show);
  if (!show) {
    el.chip.hidden = true;
    setSave(null);
    if (typeof extEditorClose === "function") extEditorClose();
    el.codeHost.hidden = el.codeStatus.hidden = el.customHost.hidden = true;
    el.sheet.classList.remove("code", "custom");
    el.page.classList.remove("code");
  }
}
/** La note revient devant (le tableau Kanban ou la vue d'une extension la cache) : à appeler avant d'y écrire. */
function noteToFront() {
  if (typeof kbHide === "function") kbHide();
  if (typeof viewHide === "function") viewHide();
}
function renderMeta() {
  const n = active();
  if (!n) return;
  const custom = customEditorShown();
  if (custom) {
    el.meta.textContent = `Modifiée ${relTime(n.updated)} · ${custom.label}`;
    return;
  }
  if (isPlainNote(n)) {
    const lines = n.blocks.reduce((t, b) => t + (b.runs || []).map((r) => r.text).join("").split("\n").length, 0) || 1;
    el.meta.textContent = `Modifiée ${relTime(n.updated)} · ${noteLang(n).name} · ${lines} ligne${lines > 1 ? "s" : ""}`;
    return;
  }
  const w = words(n.blocks);
  el.meta.textContent = `Modifiée ${relTime(n.updated)} · ${w} mot${w > 1 ? "s" : ""}`;
}
const saveDest = () => (state.settings.saveDir ? `dans « ${fileName(state.settings.saveDir)} »` : "sur le Bureau");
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
    el.btnSave.dataset.tip = `Déjà enregistrée automatiquement dans ${fileName(n.path)}`;
  } else {
    const ext = noteExt(n);
    el.chip.className = "chip";
    el.chip.innerHTML = `${svg("fileText")}<span class="name">Pas encore de fichier .${esc(ext)}</span>`;
    el.chip.dataset.tip = `Clique sur « Enregistrer » pour créer le fichier .${ext} ${saveDest()}`;
    el.btnSave.dataset.tip = `Enregistrer en .${ext} ${saveDest()} (Ctrl+S)`;
  }
}
let saveHideTimer, saveKind = null;
function setSave(kind) {
  if (kind === "pending" && saveKind === kind) return; // à chaque touche : rien à redessiner
  saveKind = kind;
  const s = el.saveState;
  clearTimeout(saveHideTimer);
  s.className = "save-state" + (kind ? " show " + kind : "");
  const text = { pending: "Modifications…", saving: "Enregistrement…", saved: "Enregistré", error: "Erreur d'enregistrement" }[kind] || "";
  s.querySelector(".save-text").textContent = text;
  if (kind === "saved") saveHideTimer = setTimeout(() => s.classList.remove("show"), 1800);
}
function checkEmpty() {
  // s'arrête au premier texte trouvé : appelé à chaque touche, même dans une très longue note
  const w = document.createTreeWalker(el.editor, NodeFilter.SHOW_TEXT);
  let empty = true;
  for (let t = w.nextNode(); t && empty; t = w.nextNode()) empty = /^​*$/.test(t.data);
  el.editor.classList.toggle("is-empty", empty && !el.editor.querySelector("li, table, .img-block, .task"));
}
/** Note normale : éditeur avec mise en forme. Fichier de code ou texte brut : éditeur de code. */
function applyMode() {
  const n = active();
  const p = isPlainNote(n);
  // fichier ouvert dans l'éditeur d'une extension (notes.editors) : il prend toute la place
  const custom = p && !!customEditorShown();
  el.editor.hidden = p;
  el.codeHost.hidden = !p || custom;
  el.codeStatus.hidden = !p || custom;
  el.customHost.hidden = !custom;
  el.toolbarWrap.hidden = p;
  el.sheet.classList.toggle("code", p);
  el.sheet.classList.toggle("custom", custom);
  el.page.classList.toggle("code", p);
  // Markdown : moins d'options (pas de couleurs, tailles, polices, souligné ni alignement)
  const md = isMdNote(n);
  el.toolbar.classList.toggle("md", md);
  el.editor.classList.toggle("md", md);
  el.btnMd.classList.toggle("active", md);
  el.btnMd.hidden = !!officeKind(n);
  el.btnMd.dataset.tip = md
    ? (MD_EXTS.includes(noteExt(n)) ? "Fichier Markdown (.md)" : "Écrite en Markdown — clic pour revenir au format de Notes (couleurs, tailles, polices…)")
    : "Écrire cette note en Markdown (moins d'options : gras, italique, titres, listes, liens, tableaux, code)";
  const runnable = p && !custom && n && isRunnable(n);
  el.btnRun.hidden = !runnable;
  if (typeof syncConsole === "function") syncConsole(!!runnable);
  if (runnable) el.btnRun.dataset.tip = `Exécuter ${noteLang(n).name} (F5)`;
}
function renderNote(n, animate = true) {
  el.title.value = n.title;
  // éditeur d'une extension pour ce type de fichier (ex. .drawio) ? Sinon, il est fermé.
  const custom = typeof extEditorOpen === "function" && extEditorOpen(n, blocksText(n.blocks));
  applyMode();
  if (typeof emitExt === "function") emitExt("open", { id: n.id, title: n.title, path: n.path || null, ext: noteExt(n) });
  if (isPlainNote(n)) {
    el.editor.replaceChildren();
    if (!custom) code.setText(blocksText(n.blocks), noteLang(n));
  } else el.editor.replaceChildren(blocksToDom(n.blocks || []));
  el.editor.contentEditable = n.readonly ? "false" : "true";
  el.toolbarWrap.classList.toggle("disabled", !!n.readonly);
  renderDocBar(n);
  if (typeof renderBacklinks === "function") renderBacklinks(n);
  state.lastRange = null;
  checkEmpty();
  renderMeta();
  renderFileChip();
  showEditor(true);
  renderCodeStatus();
  hideLinkCard();
  updateTableBar();
  refreshToolbar();
  noteOpened(n);
  if (animate) {
    el.sheet.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" });
  }
}

/** Premier enregistrement : seuls le fichier et le titre changent. Le texte n'est pas refait : curseur, annulation et frappe en cours gardés. */
function noteSaved(n, before) {
  if (el.title.value === before) el.title.value = n.title;
  if (typeof emitExt === "function") emitExt("open", { id: n.id, title: n.title, path: n.path || null, ext: noteExt(n) });
  if (typeof renderBacklinks === "function") renderBacklinks(n);
  applyMode();
  renderMeta();
  showEditor(true);
  renderCodeStatus();
  noteOpened(n);
}

/** Bandeau des documents Office : type, message, lecture seule, copie de l'original. */
function renderDocBar(n) {
  const kind = officeKind(n);
  const show = !!(n && (kind || n.notice || n.readonly));
  el.docBar.hidden = !show;
  if (!show) return;
  el.docText.textContent = n.notice || `Document ${kind}`;
  el.docUnlock.hidden = !n.readonly;
  el.docOriginal.hidden = !n.original;
}
async function unlockNote() {
  const n = active();
  if (!n) return;
  if (state.settings.confirmations) {
    const res = await modal({
      title: "Modifier ce document ?",
      text: "Notes ne sait pas réécrire tout ce que contient ce document : ce qu'il ne gère pas (images d'un RTF…) peut être perdu à l'enregistrement. Une copie de l'original reste gardée par Notes.",
      actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Modifier quand même", kind: "primary", value: true, primary: true }],
    });
    if (!res.value) return;
  }
  try {
    const fresh = await invoke("unlock_note", { id: n.id });
    upsert(fresh);
    renderNote(fresh, false);
    el.editor.focus();
  } catch (e) { toast(String(e), "error"); }
}

let selectSeq = 0;
async function selectNote(id, animate = true) {
  const seq = ++selectSeq;
  if (id === state.activeId && !el.sheet.hidden) return;
  await flush();
  try {
    const fresh = await invoke("get_note", { id });
    if (seq !== selectSeq) return; // une autre note a été demandée entre-temps (disque lent, NAS)
    if (state.dirty) flushNow(); // tapé dans la note affichée pendant l'attente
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
  state.timer = setTimeout(() => flush({ editor: false }), 450);
}

function collect() {
  const n = active();
  if (!n) return null;
  n.title = el.title.value;
  const custom = typeof extEditorText === "function" ? extEditorText(n) : null;
  n.blocks = isPlainNote(n) ? textToBlocks(custom ?? code.getText()) : domToBlocks(el.editor);
  n.updated = Date.now();
  return n;
}

/**
 * Enregistre la note si elle a changé. L'éditeur d'une extension (notes.editors) peut d'abord
 * envoyer ses dernières modifications (sa fonction flush), sauf avec { editor: false }
 * (sauvegarde automatique, fenêtre qui perd le focus).
 */
function flush(opts) {
  const wait = !(opts && opts.editor === false) && typeof extEditorFlush === "function" ? extEditorFlush() : null;
  if (wait) return wait.then(() => flushNow());
  return flushNow();
}
function flushNow() {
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
      if (res.conflict) conflictToast(res.conflict);
      offlineToast(id, res.offline);
      if (changed) { updateCard(id); if (id === state.activeId) renderFileChip(); }
      resortIfNeeded();
      if (n.path && typeof projectSaved === "function") projectSaved(n, changed);
      if (typeof emitExt === "function") emitExt("save", { id, title, path: n.path || null });
      if (!state.dirty) setSave("saved");
    })
    .catch((e) => { setSave("error"); toast(String(e), "error"); });
  return state.queue;
}

/** Disque débranché, NAS éteint : dit une fois par note, puis quand le fichier est de nouveau à jour. */
const offlineNotes = new Set();
function offlineToast(id, off, always) {
  if (off) {
    if (!offlineNotes.has(id) || always) toast("Le disque de ce fichier n'est pas branché. Ta note est gardée dans Notes, le fichier sera mis à jour quand il reviendra.", "info");
    offlineNotes.add(id);
  } else if (offlineNotes.delete(id)) toast("Le disque est revenu : le fichier est à jour.", "ok");
}

/** Le fichier avait été modifié par un autre programme : sa version est gardée de côté. */
function conflictToast(path) {
  toast(`Le fichier avait aussi été modifié dans un autre programme. Cette version-là est gardée dans « ${fileName(path)} ».`, "info",
    { label: "Afficher", fn: () => invoke("show_in_folder", { path }) });
}

/* ================== Actions ================== */
/** Nouvelle note : on choisit d'abord le type (texte, Markdown, Word, Python…). */
async function newNote() {
  await flush();
  const t = await pickType({ title: "Nouvelle note" });
  if (!t) return;
  if (t.template) return void t.template.create({ name: t.name, dir: t.project ? t.dir : null });
  if (t.project) return projectNewFile(t);
  await createNote(t.ext === "txt" ? null : t.ext);
}
/** Nouveau fichier d'un type ajouté par une extension (notes.editors) : il reçoit son contenu de départ. */
async function applyStarter(n) {
  const text = typeof extEditorStarter === "function" ? extEditorStarter(noteExt(n)) : null;
  if (!text || blocksText(n.blocks).trim() !== "") return n;
  n.blocks = textToBlocks(text);
  await invoke("update_note", { id: n.id, title: n.title, blocks: n.blocks });
  return n;
}
async function createNote(ext) {
  try {
    const n = await invoke("create_note", { ext });
    await applyStarter(n);
    if (state.settings.tab !== "notes") setTab("notes");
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
      title: "Mettre cette note à la corbeille ?",
      text: n.path
        ? `« ${n.title.trim() || "Sans titre"} » sera gardée 30 jours dans la corbeille, et le fichier ${fileName(n.path)} ira dans la Corbeille de l'ordinateur. « Restaurer » remet les deux.`
        : `« ${n.title.trim() || "Sans titre"} » sera gardée 30 jours dans la corbeille : tu pourras la restaurer.`,
      check: "Ne plus demander de confirmation",
      actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Supprimer", kind: "danger-solid", value: true, primary: true }],
    });
    if (!res.value) return;
    if (res.checked) setConfirmations(false);
  }
  // les dernières modifications partent avec la note (on peut la restaurer)
  await flush();
  await state.queue;
  const idx = visibleNotes().findIndex((x) => x.id === n.id);
  const li = cardOf(n.id);
  let fileMoved = false;
  try {
    fileMoved = await invoke("delete_note", { id: n.id });
  } catch (e) { toast(String(e), "error"); return; }
  state.notes = state.notes.filter((x) => x.id !== n.id);
  state.trash.unshift({ ...n, deleted: Date.now(), fileTrashed: !!fileMoved });
  updateTrashCount();
  state.activeId = null;
  if (li) {
    li.style.maxHeight = li.offsetHeight + "px";
    requestAnimationFrame(() => { li.classList.add("leaving"); li.style.maxHeight = ""; });
    setTimeout(() => { li.remove(); updateCount(); if (!visibleNotes().length) renderList(); }, 260);
  }
  const rest = visibleNotes();
  const next = rest[Math.min(idx, rest.length - 1)];
  if (next) await selectNote(next.id);
  else showEditor(false);
  updateCount();
  if (n.path && !fileMoved) toast(`Note mise à la corbeille, mais le fichier ${fileName(n.path)} n'a pas pu aller dans la Corbeille de l'ordinateur (ouvert ailleurs ?) : il reste à sa place.`, "info", { label: "Annuler", fn: () => restoreNote(n.id) });
  else if (state.settings.confirmations) toast(fileMoved ? "Note et fichier mis à la corbeille" : "Note mise à la corbeille", "ok", { label: "Annuler", fn: () => restoreNote(n.id) });
}

async function openFile() {
  await flush();
  try {
    const path = await invoke("open_file_dialog");
    if (path) await openAny(path, true);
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
  if (inProject(n)) setTab("projet");
  await selectNote(n.id);
  if (!n.path) {
    toast(`« ${n.title} » ouvert — clique sur « Enregistrer » pour en créer une copie .${n.ext}.`, "info");
  } else if (n.readonly) {
    toast(`« ${fileName(n.path)} » ouvert en lecture seule.`, "info");
  } else if (state.settings.confirmations || !fromDialog) {
    toast(`« ${fileName(n.path)} » ouvert — tes modifications y sont enregistrées automatiquement.`, "ok");
  }
}

async function saveToDesktop(opts) {
  let n = active();
  if (!n) return;
  // l'éditeur d'une extension envoie d'abord ses dernières modifications
  if (!(opts && opts.editorFlushed) && typeof extEditorFlush === "function") {
    const wait = extEditorFlush();
    if (wait) {
      await wait;
      if (state.activeId !== n.id) return;
      n = active();
    }
  }
  clearTimeout(state.timer);
  const wasDirty = state.dirty;
  state.dirty = false;
  collect();
  const { id, title, blocks } = n;
  const wasLinked = !!n.path;
  // première fois : la fenêtre « Enregistrer sous » demande où créer le fichier
  let path = null;
  if (!wasLinked && state.settings.askSavePath !== false) {
    path = await invoke("pick_save_path", { id, title }).catch((e) => { toast(String(e), "error"); return null; });
    if (!path) {
      // annulé : rien n'est créé, la note reste gardée dans Notes comme avant
      if (wasDirty && state.activeId === id) markDirty();
      return;
    }
  }
  setSave("saving");
  state.queue = state.queue.then(() => invoke("save_to_desktop", { id, title, blocks, path }));
  try {
    const res = await state.queue;
    n.path = res.path;
    if (res.conflict) conflictToast(res.conflict);
    offlineToast(id, res.offline, true);
    if (res.note) {
      const same = !officeKind(res.note) && !customEditorShown() && !!res.note.md === !!n.md && !blocks.some((b) => b.kind === "img");
      upsert(res.note);
      if (state.activeId === id) {
        if (same) noteSaved(res.note, title);
        // document Office tout neuf (relu pour garder le lien avec chaque élément), images rangées
        else renderNote(res.note, false);
      }
    }
    renderFileChip();
    updateCard(id);
    setSave("saved");
    if (inProject(n)) gitSoon(500);
    if (!res.offline && (state.settings.confirmations || !wasLinked)) {
      toast(wasLinked ? `Enregistré dans ${fileName(res.path)}` : path ? `Enregistré : ${fileName(res.path)}` : `Créé ${saveDest()} : ${fileName(res.path)}`, "ok",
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

/* ================== Markdown ================== */
const lostInMd = (blocks) => (blocks || []).some((b) => b.align !== "left"
  || [...(b.runs || []), ...(b.rows || []).flat(2)].some((r) => r.u || r.color || (r.font && !/consolas|courier|mono|cascadia/i.test(r.font))
    || (r.size && ![32, 26, 22, 18].includes(r.size))));
async function toggleMd() {
  const n = active();
  if (!n || officeKind(n)) return;
  if (MD_EXTS.includes(noteExt(n))) { toast("Un fichier .md est toujours écrit en Markdown.", "info"); return; }
  await flush();
  const on = !n.md;
  if (on && lostInMd(n.blocks) && state.settings.confirmations) {
    const res = await modal({
      title: "Passer en Markdown ?",
      text: "Le Markdown a moins d'options : les couleurs, polices, tailles (sauf les titres), le souligné et l'alignement seront retirés. Gras, italique, titres, listes, liens et tableaux sont gardés.",
      actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Passer en Markdown", kind: "primary", value: true, primary: true }],
    });
    if (!res.value) return;
  }
  try {
    const fresh = await invoke("set_note_md", { id: n.id, on });
    upsert(fresh);
    renderNote(fresh, false);
    updateCard(fresh.id);
    if (state.settings.confirmations) toast(on ? "Note écrite en Markdown" : "Note écrite avec le format de Notes", "ok");
  } catch (e) { toast(String(e), "error"); }
}
el.btnMd.addEventListener("click", toggleMd);

/** Titre (1 à 3) ou texte normal pour la ligne du curseur. */
const HEADING_PX = { 1: 32, 2: 26, 3: 22 };
function applyHeading(level) {
  if (!state.activeId || plainMode()) return;
  restoreSelection();
  const sel = getSelection();
  if (!sel.rangeCount) return;
  let block = blockOf(sel.anchorNode);
  if (!block || block.nodeType !== Node.ELEMENT_NODE) return;
  if (block.tagName === "UL" || block.tagName === "OL") block = elOf(sel.anchorNode).closest("li");
  if (!block || block.tagName === "TABLE" || block.dataset.lock === "1") return;
  block.querySelectorAll("[style]").forEach((n) => { n.style.fontSize = ""; n.style.fontWeight = ""; tidy(n); });
  block.querySelectorAll("b, strong").forEach((n) => n.replaceWith(...n.childNodes));
  if (level) {
    const span = document.createElement("span");
    span.style.fontSize = HEADING_PX[level] + "px";
    span.style.fontWeight = "bold";
    span.append(...block.childNodes);
    if (!span.textContent.replace(/\u200b/g, "")) {
      // le <br> d'une ligne vide resterait au-dessus du titre (ligne en trop, et Entrée garderait la taille)
      span.querySelectorAll("br").forEach((b) => b.remove());
      span.appendChild(document.createTextNode("\u200b"));
    }
    block.appendChild(span);
    placeCaret(span, true);
  } else placeCaret(block, true);
  afterFormat();
}
el.heading.addEventListener("change", () => { applyHeading(+el.heading.value || 0); el.editor.focus({ preventScroll: true }); });

/* ================== Mise en forme ================== */
const STATE_CMDS = ["bold", "italic", "underline", "insertUnorderedList", "insertOrderedList", "justifyLeft", "justifyCenter", "justifyRight"];
const inEditor = (node) => node && el.editor.contains(node);

document.addEventListener("selectionchange", () => {
  const sel = getSelection();
  if (sel.rangeCount && inEditor(sel.anchorNode)) {
    state.lastRange = sel.getRangeAt(0).cloneRange();
    refreshToolbarSoon();
  }
  updateTableBarSoon();
});
function restoreSelection() {
  // le curseur est encore dans la note : c'est lui qui compte (`lastRange` n'est mis à jour qu'un peu après)
  const cur = getSelection();
  if (cur.rangeCount && inEditor(cur.anchorNode)) state.lastRange = cur.getRangeAt(0).cloneRange();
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
    el.size.value = [...el.size.options].some((o) => o.value === String(px)) && px !== (state.settings.editorSize || 16) ? String(px) : "";
    const lvl = Object.entries(HEADING_PX).find(([, v]) => v === px && (+cs.fontWeight >= 600));
    el.heading.value = lvl ? lvl[0] : "";
    const fam = cleanFont(cs.fontFamily);
    const opt = [...el.font.options].find((o) => o.value && fam && o.value.toLowerCase() === fam.toLowerCase());
    el.font.value = opt ? opt.value : "";
  } else {
    el.size.value = "";
    el.font.value = "";
    el.heading.value = "";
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
const BLOCK_CMDS = ["insertUnorderedList", "insertOrderedList", "justifyLeft", "justifyCenter", "justifyRight"];
function exec(cmd, value = null, btn = null) {
  if (!state.activeId || plainMode()) return;
  restoreSelection();
  if (BLOCK_CMDS.includes(cmd) && currentCell()) {
    toast("Les listes et l'alignement ne vont pas dans un tableau.", "info");
    return;
  }
  document.execCommand("styleWithCSS", false, true);
  document.execCommand(cmd, false, value);
  afterFormat(btn);
}

/** Applique une propriété (taille, couleur, police) avec une valeur « témoin » puis la remplace. */
function applyStyle({ cmd, sentinel, selector, prop, value, caretStyle, attr }) {
  if (!state.activeId || plainMode()) return;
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
  checkWikiTyping();
  const last = el.editor.lastElementChild;
  if (last && last.tagName === "TABLE") el.editor.appendChild(emptyLine());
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
  updateTableBarSoon();
});
el.editor.addEventListener("paste", (e) => {
  // colle en texte brut (évite les couleurs bizarres venant d'ailleurs)
  e.preventDefault();
  const cd = e.clipboardData || window.clipboardData;
  let text = cd.getData("text/plain");
  if (!plainMode()) {
    const html = cd.getData("text/html");
    // tableau copié depuis Excel, Word ou une page web -> vrai tableau
    if (html && /<table/i.test(html) && !currentCell() && pasteTable(html)) return;
    // gras, titres, listes, liens… gardés (Ctrl+Maj+V : sans mise en forme)
    if (!looksLikeUrl(text) && richPaste(cd)) return;
    const sel = getSelection();
    const url = looksLikeUrl(text) ? normalizeUrl(text) : null;
    if (url && sel.rangeCount) {
      if (!sel.isCollapsed && !closestLink(sel.anchorNode)) document.execCommand("createLink", false, url);
      else document.execCommand("insertHTML", false, `<a href="${esc(url)}">${esc(text.trim())}</a>&#8203;`);
      checkEmpty();
      markDirty();
      return;
    }
  }
  if (currentCell()) text = text.replace(/\s*\r?\n\s*/g, " ");
  document.execCommand("insertText", false, text);
});
el.editor.addEventListener("beforeinput", (e) => {
  // taper juste après un lien ne doit pas allonger le lien
  if (e.inputType !== "insertText" || !e.data) return;
  const sel = getSelection();
  if (!sel.isCollapsed) return;
  const a = closestLink(sel.anchorNode);
  if (!a || !caretAtEnd(a)) return;
  e.preventDefault();
  insertTextAfter(a, e.data);
  checkEmpty();
  markDirty();
});
el.editor.addEventListener("keydown", onEditorKey);
el.editor.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== el.editor) hideWikiPop(); }, 100));
// une lettre tapée déplace le curseur : `selectionchange` s'en est déjà chargé
el.editor.addEventListener("keyup", (e) => { if (e.key.length > 1 || e.ctrlKey || e.metaKey || e.altKey) refreshToolbarSoon(); });
el.editor.addEventListener("mouseup", refreshToolbarSoon);
el.title.addEventListener("input", () => {
  const n = active();
  if (!n) return;
  n.title = el.title.value;
  updateCard(n.id);
  markDirty();
});
el.title.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && isPlainNote(active())) {
    e.preventDefault();
    code.focus();
  } else if (e.key === "Enter") {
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

/* ================== Outils de sélection ================== */
const elOf = (node) => (node && node.nodeType === Node.TEXT_NODE ? node.parentElement : node);
/** Enfant direct de l'éditeur qui contient `node` (une ligne, une liste ou un tableau). */
function blockOf(node) {
  if (!inEditor(node) || node === el.editor) return null;
  while (node.parentNode !== el.editor) node = node.parentNode;
  return node;
}
function closestLink(node) {
  const e = elOf(node);
  const a = e && e.closest ? e.closest("a") : null;
  return a && inEditor(a) ? a : null;
}
function currentCell() {
  const sel = getSelection();
  if (!sel.rangeCount) return null;
  const e = elOf(sel.anchorNode);
  const c = e && e.closest ? e.closest("td, th") : null;
  return c && inEditor(c) ? c : null;
}
function placeCaret(node, atEnd = false) {
  const r = document.createRange();
  r.selectNodeContents(node);
  r.collapse(!atEnd);
  const sel = getSelection();
  el.editor.focus({ preventScroll: true });
  sel.removeAllRanges();
  sel.addRange(r);
  state.lastRange = r.cloneRange();
}
/** Texte entre le début de `block` et le curseur. */
function textBeforeCaret(block) {
  const sel = getSelection();
  const r = document.createRange();
  r.selectNodeContents(block);
  r.setEnd(sel.anchorNode, sel.anchorOffset);
  return { range: r, text: r.toString().replace(/​/g, "") };
}
function caretAtEnd(node) {
  const sel = getSelection();
  const r = document.createRange();
  r.selectNodeContents(node);
  r.setStart(sel.anchorNode, sel.anchorOffset);
  return r.toString().replace(/​/g, "") === "";
}
/** Écrit du texte juste après un lien (en dehors du lien). */
function insertTextAfter(a, text) {
  let next = a.nextSibling;
  if (!next || next.nodeType !== Node.TEXT_NODE) {
    next = document.createTextNode("");
    a.after(next);
  }
  next.insertData(0, text);
  const r = document.createRange();
  r.setStart(next, text.length);
  r.collapse(true);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
}

/* ================== Saisie intelligente ================== */
function onEditorKey(e) {
  hideLinkCard();
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const cell = currentCell();
  if (e.key === "Tab") {
    e.preventDefault();
    if (cell) moveToCell(cell, e.shiftKey ? -1 : 1);
    else document.execCommand("insertText", false, "\t");
    return;
  }
  if (cell && e.key === "Enter") {
    // pas de retour à la ligne dans une cellule : on descend d'une ligne
    e.preventDefault();
    const table = cell.closest("table");
    const tr = cell.parentElement;
    const below = table.rows[tr.rowIndex + 1];
    placeCaret(below ? below.cells[Math.min(cell.cellIndex, below.cells.length - 1)] : addRow(cell).cells[cell.cellIndex], true);
    tableChanged();
    return;
  }
  if (cell && e.key === "ArrowUp" && cell.parentElement.rowIndex === 0) {
    // au-dessus d'un tableau placé tout en haut : on crée une ligne pour pouvoir écrire
    const table = cell.closest("table");
    if (!table.previousElementSibling) {
      e.preventDefault();
      const line = emptyLine();
      table.before(line);
      placeCaret(line);
      markDirty();
    }
    return;
  }
  const sel = getSelection();
  if (!sel.isCollapsed || !sel.rangeCount || cell) return;
  const block = blockOf(sel.anchorNode);
  if (!block) return;

  // Retour arrière au début d'une ligne placée sous un tableau : on remonte dans le tableau
  if (e.key === "Backspace" && block.previousElementSibling && block.previousElementSibling.tagName === "TABLE"
      && block.nodeType === Node.ELEMENT_NODE && block.tagName === "DIV" && textBeforeCaret(block).text === "") {
    e.preventDefault();
    const table = block.previousElementSibling;
    if (block.textContent.replace(/​/g, "") === "" && block.nextSibling) { block.remove(); markDirty(); }
    const lastRow = table.rows[table.rows.length - 1];
    placeCaret(lastRow.cells[lastRow.cells.length - 1], true);
    return;
  }
  if (e.key === "Delete" && block.nextElementSibling && block.nextElementSibling.tagName === "TABLE" && caretAtEnd(block)) {
    e.preventDefault();
    placeCaret(block.nextElementSibling.rows[0].cells[0]);
    return;
  }
  if (plainMode()) return;
  if (wikiPopKey(e)) return;

  if (e.key === " ") {
    if (listShortcut(block)) { e.preventDefault(); return; }
    if (blockShortcut(block)) { e.preventDefault(); return; }
    if (autoLink(true)) { e.preventDefault(); return; }
  } else if (e.key === "Enter") {
    if (!e.shiftKey && mdEnter(block)) { e.preventDefault(); return; }
    if (!e.shiftKey && headingEnter(block)) { e.preventDefault(); return; }
    autoLink(false);
  }
}

/** « # » + espace -> titre ; en Markdown, « > » + espace -> citation. */
function blockShortcut(block) {
  if (block.nodeType !== Node.ELEMENT_NODE || block.tagName !== "DIV" || block.dataset.src) return false;
  const { range, text } = textBeforeCaret(block);
  const h = /^#{1,3}$/.test(text) ? text.length : 0;
  const quote = text === ">" && isMdNote(active());
  if (!h && !quote) return false;
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document.execCommand("delete");
  if (quote) { block.dataset.src = "md:quote"; markDirty(); return true; }
  // tapé très vite : la dernière sélection retenue peut encore être celle de la ligne d'avant
  if (sel.rangeCount) state.lastRange = sel.getRangeAt(0).cloneRange();
  applyHeading(h);
  return true;
}

/** Entrée en Markdown : « ``` » ouvre un bloc de code, « --- » trace une ligne,
 *  une ligne vide termine un bloc de code ou une citation. */
function mdEnter(block) {
  if (!isMdNote(active()) || block.nodeType !== Node.ELEMENT_NODE || block.tagName !== "DIV") return false;
  const text = block.textContent.replace(/\u200b/g, "");
  const src = block.dataset.src || "";
  if (!src && caretAtEnd(block)) {
    const fence = text.match(/^```\s*([\w+#-]*)$/);
    if (fence) {
      const lang = fence[1].toLowerCase().replace(/\+\+/, "pp").replace("#", "sharp").replace(/[^a-z0-9]/g, "");
      block.dataset.src = lang ? `md:code:${lang}` : "md:code";
      block.replaceChildren(document.createElement("br"));
      placeCaret(block);
      markDirty();
      return true;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(text)) {
      const hr = document.createElement("div");
      hr.dataset.src = "md:hr"; hr.dataset.lock = "1"; hr.contentEditable = "false"; hr.className = "md-hr";
      hr.appendChild(document.createElement("br"));
      block.replaceWith(hr);
      const line = emptyLine();
      hr.after(line);
      placeCaret(line);
      markDirty();
      return true;
    }
  }
  if ((src.startsWith("md:code") || src === "md:quote") && text === "") {
    // ligne vide à la fin du bloc : on en sort
    const next = block.nextElementSibling;
    if (!next || (next.dataset.src || "") !== src) {
      delete block.dataset.src;
      markDirty();
      return true;
    }
  }
  return false;
}

/** « - » ou « * » + espace -> liste à puces ; « 1. » + espace -> liste numérotée. */
function listShortcut(block) {
  if (block.nodeType === Node.ELEMENT_NODE && block.tagName !== "DIV") return false;
  const { range, text } = textBeforeCaret(block);
  const cmd = /^[-*•]$/.test(text) ? "insertUnorderedList" : /^1[.)]$/.test(text) ? "insertOrderedList" : null;
  if (!cmd) return false;
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document.execCommand("delete");
  document.execCommand(cmd);
  afterFormat();
  return true;
}

/** Une adresse web tapée devient un lien dès qu'on tape espace ou Entrée. */
function autoLink(addSpace) {
  const sel = getSelection();
  const node = sel.anchorNode;
  if (!node || node.nodeType !== Node.TEXT_NODE || closestLink(node)) return false;
  const before = node.data.slice(0, sel.anchorOffset);
  const m = before.match(/(?:https?:\/\/|www\.)[^\s<>"]+$/i);
  if (!m) return false;
  const urlText = m[0].replace(/[.,;:!?)\]»"']+$/, "");
  const url = normalizeUrl(urlText);
  if (!url || urlText.length < 6) return false;
  const start = sel.anchorOffset - m[0].length;
  const r = document.createRange();
  r.setStart(node, start);
  r.setEnd(node, start + urlText.length);
  const a = document.createElement("a");
  a.setAttribute("href", url);
  r.surroundContents(a);
  const rest = m[0].length - urlText.length; // ponctuation laissée hors du lien
  const next = a.nextSibling && a.nextSibling.nodeType === Node.TEXT_NODE ? a.nextSibling : null;
  const caret = document.createRange();
  if (next) caret.setStart(next, rest); else caret.setStartAfter(a);
  caret.collapse(true);
  sel.removeAllRanges();
  sel.addRange(caret);
  if (addSpace) {
    if (next) { next.insertData(rest, " "); caret.setStart(next, rest + 1); caret.collapse(true); sel.removeAllRanges(); sel.addRange(caret); }
    else insertTextAfter(a, " ");
  }
  a.animate([{ backgroundColor: "var(--accent-soft)" }, { backgroundColor: "transparent" }], { duration: 700 });
  markDirty();
  return true;
}

/* ================== Liens ================== */
async function linkDialog(existing = null) {
  if (!state.activeId || plainMode()) return;
  if (!el.editor.isContentEditable) { toast("Cette note est en lecture seule.", "info"); return; }
  const sel = getSelection();
  if (!existing && !(sel.rangeCount && inEditor(sel.anchorNode))) restoreSelection();
  if (!sel.rangeCount || !inEditor(sel.anchorNode)) placeCaret(el.editor, true);
  const range = sel.getRangeAt(0).cloneRange();
  const anchor = existing || closestLink(range.startContainer);
  const selected = anchor ? anchor.textContent : range.toString();
  const startUrl = anchor ? anchor.getAttribute("href") : looksLikeUrl(selected) ? selected.trim() : "";
  hideLinkCard();
  const res = await modal({
    className: "link-dialog",
    html: `
      <div class="ld-head"><span class="ld-ic">${svg("link")}</span><h3>${anchor ? "Modifier le lien" : "Insérer un lien"}</h3></div>
      <label class="field"><span>Adresse</span><input id="ldUrl" type="text" placeholder="https://exemple.fr" spellcheck="false" autocomplete="off"></label>
      <label class="field"><span>Texte affiché <em>(facultatif)</em></span><input id="ldText" type="text" placeholder="Ex. : Mon site préféré" autocomplete="off"></label>
      <div class="ld-preview"><span class="ld-label">Aperçu</span><a class="ld-sample"></a></div>
      <div class="ld-error" hidden>Cette adresse ne ressemble pas à un lien (ex. : exemple.fr, https://…, nom@mail.fr).</div>`,
    focus: startUrl ? "#ldText" : "#ldUrl",
    build: (d) => {
      const u = d.querySelector("#ldUrl"), t = d.querySelector("#ldText"), sample = d.querySelector(".ld-sample");
      u.value = startUrl;
      t.value = selected;
      const upd = () => {
        const url = normalizeUrl(u.value);
        sample.textContent = t.value.trim() || u.value.trim() || "ton lien";
        sample.classList.toggle("bad", !!u.value.trim() && !url);
        d.querySelector(".ld-error").hidden = true;
      };
      u.addEventListener("input", upd);
      t.addEventListener("input", upd);
      upd();
    },
    validate: (d, value) => {
      if (value !== "ok") return true;
      const ok = !!normalizeUrl(d.querySelector("#ldUrl").value);
      d.querySelector(".ld-error").hidden = ok;
      if (!ok) d.querySelector("#ldUrl").focus();
      return ok;
    },
    actions: [
      { label: "Annuler", kind: "ghost", value: null },
      ...(anchor ? [{ label: "Retirer le lien", kind: "ghost danger-text", value: "remove" }] : []),
      { label: anchor ? "Enregistrer" : "Insérer", kind: "primary", value: "ok", primary: true },
    ],
  });
  el.editor.focus({ preventScroll: true });
  sel.removeAllRanges();
  sel.addRange(range);
  if (!res.value) return;
  if (res.value === "remove") { unlink(anchor); return; }
  const url = normalizeUrl(res.dialog.querySelector("#ldUrl").value);
  const text = res.dialog.querySelector("#ldText").value.trim() || selected.trim() || url.replace(/^mailto:/, "");
  if (anchor) {
    anchor.setAttribute("href", url);
    if (text !== anchor.textContent) anchor.textContent = text;
  } else if (!range.collapsed && text === selected.trim()) {
    document.execCommand("createLink", false, url);
  } else {
    document.execCommand("insertHTML", false, `<a href="${esc(url)}">${esc(text)}</a>&#8203;`);
  }
  checkEmpty();
  markDirty();
}
function unlink(a) {
  if (!a) return;
  const r = document.createRange();
  r.selectNodeContents(a);
  const sel = getSelection();
  el.editor.focus({ preventScroll: true });
  sel.removeAllRanges();
  sel.addRange(r);
  document.execCommand("unlink");
  sel.collapseToEnd();
  hideLinkCard();
  markDirty();
}
function openLink(url) {
  if (/^wiki:/.test(url)) { openWiki(url.slice(5)); return; }
  invoke("open_url", { url }).catch((e) => toast(String(e), "error"));
}

/* --- Carte affichée au survol d'un lien --- */
let cardLink = null, cardTimer = null, cardHideTimer = null;
const hostOf = (url) => {
  if (/^mailto:/i.test(url)) return url.slice(7);
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
};
function showLinkCard(a) {
  clearTimeout(cardHideTimer);
  cardLink = a;
  const url = a.getAttribute("href") || "";
  const wiki = /^wiki:/.test(url);
  const host = wiki ? "Note : " + url.slice(5) : hostOf(url);
  const card = el.linkCard;
  card.classList.toggle("wiki", wiki);
  let hash = 0;
  for (const c of host) hash = (hash * 31 + c.charCodeAt(0)) % 360;
  const tile = card.querySelector(".lc-tile");
  tile.textContent = (host.replace(/[^a-z0-9]/gi, "")[0] || "#").toUpperCase();
  tile.style.background = `linear-gradient(135deg, hsl(${hash} 75% 62%), hsl(${(hash + 40) % 360} 70% 48%))`;
  card.querySelector(".lc-host").textContent = host;
  card.querySelector(".lc-url").textContent = wiki ? "Lien vers une note · Ctrl + clic pour l'ouvrir" : url;
  card.hidden = false;
  const r = a.getClientRects()[0] || a.getBoundingClientRect();
  const w = card.offsetWidth, h = card.offsetHeight;
  let top = r.bottom + 8;
  if (top + h > innerHeight - 8) top = r.top - h - 8;
  card.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + "px";
  card.style.top = top + "px";
}
function hideLinkCard() {
  clearTimeout(cardTimer);
  clearTimeout(cardHideTimer);
  el.linkCard.hidden = true;
  cardLink = null;
}
el.editor.addEventListener("mouseover", (e) => {
  const a = e.target.closest("a");
  if (!a || !inEditor(a)) return;
  clearTimeout(cardHideTimer);
  if (a === cardLink) return;
  clearTimeout(cardTimer);
  cardTimer = setTimeout(() => showLinkCard(a), 280);
});
el.editor.addEventListener("mouseout", (e) => {
  const a = e.target.closest("a");
  if (!a) return;
  clearTimeout(cardTimer);
  cardHideTimer = setTimeout(hideLinkCard, 260);
});
el.linkCard.addEventListener("mouseenter", () => clearTimeout(cardHideTimer));
el.linkCard.addEventListener("mouseleave", () => { cardHideTimer = setTimeout(hideLinkCard, 200); });
el.linkCard.addEventListener("mousedown", (e) => e.preventDefault());
el.linkCard.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  const a = cardLink;
  if (!b || !a) return;
  const url = a.getAttribute("href");
  switch (b.dataset.act) {
    case "open": openLink(url); hideLinkCard(); break;
    case "copy":
      navigator.clipboard.writeText(/^wiki:/.test(url) ? `[[${url.slice(5)}]]` : url).then(() => toast("Adresse copiée", "ok")).catch(() => toast("Impossible de copier", "error"));
      hideLinkCard();
      break;
    case "edit": if (/^wiki:/.test(url)) unlink(a); else linkDialog(a); break;
    case "unlink": unlink(a); break;
  }
});
el.editor.addEventListener("click", (e) => {
  const a = e.target.closest("a");
  if (!a || !inEditor(a)) return;
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) openLink(a.getAttribute("href"));
});

/* --- [[ : suggestions de notes à relier --- */
const wikiPop = document.createElement("div");
wikiPop.className = "popover wiki-pop";
wikiPop.hidden = true;
document.body.appendChild(wikiPop);
let wikiItems = [], wikiIdx = 0, wikiCtx = null;
/** Noms des notes qu'on peut relier : fichiers du projet ouvert et titres des notes. */
function wikiNames() {
  const names = new Map();
  for (const n of (typeof projectNoteNames === "function" ? projectNoteNames() : [])) names.set(n.toLowerCase(), n);
  for (const n of state.notes) if (n.title.trim() && !names.has(n.title.trim().toLowerCase())) names.set(n.title.trim().toLowerCase(), n.title.trim());
  const self = active() && active().title.trim().toLowerCase();
  if (self) names.delete(self); // pas de lien vers la note elle-même
  return [...names.values()];
}
function checkWikiTyping() {
  const sel = getSelection();
  const node = sel.anchorNode;
  if (!sel.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE || closestLink(node) || !inEditor(node)) return hideWikiPop();
  const before = node.data.slice(0, sel.anchorOffset);
  // « [[nom]] » tapé en entier : devient un lien
  const done = before.match(/\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]+))?\]\]$/);
  if (done) { makeWiki(node, sel.anchorOffset - done[0].length, sel.anchorOffset, done[1].trim(), (done[2] || done[1]).trim()); return hideWikiPop(); }
  const m = before.match(/\[\[([^\[\]|\n]{0,60})$/);
  if (!m) return hideWikiPop();
  const q = fold(m[1]);
  const all = wikiNames();
  wikiItems = all.filter((n) => fold(n).includes(q)).sort((a, b) => fold(a).indexOf(q) - fold(b).indexOf(q)).slice(0, 8);
  if (m[1].trim() && !all.some((n) => fold(n) === q)) wikiItems.push({ create: m[1].trim() });
  if (!wikiItems.length) return hideWikiPop();
  wikiCtx = { node, start: sel.anchorOffset - m[0].length, end: sel.anchorOffset };
  wikiIdx = 0;
  wikiPop.innerHTML = `<div class="pop-title">Relier une note</div>` + wikiItems.map((it, i) => typeof it === "string"
    ? `<button class="wp-item" data-i="${i}">${svg("fileText")}<span>${esc(it)}</span></button>`
    : `<button class="wp-item new" data-i="${i}">${svg("plus")}<span>Nouvelle note « ${esc(it.create)} »</span></button>`).join("");
  wikiPop.hidden = false;
  const r = sel.getRangeAt(0).getBoundingClientRect();
  const w = wikiPop.offsetWidth, h = wikiPop.offsetHeight;
  wikiPop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + "px";
  wikiPop.style.top = (r.bottom + 6 + h > innerHeight ? r.top - h - 6 : r.bottom + 6) + "px";
  markWiki();
}
function markWiki() { wikiPop.querySelectorAll(".wp-item").forEach((b, i) => b.classList.toggle("on", i === wikiIdx)); }
function hideWikiPop() { wikiPop.hidden = true; wikiCtx = null; }
function makeWiki(node, start, end, target, text) {
  const r = document.createRange();
  r.setStart(node, start);
  r.setEnd(node, end);
  r.deleteContents();
  const a = document.createElement("a");
  a.setAttribute("href", "wiki:" + target);
  a.textContent = text;
  r.insertNode(a);
  insertTextAfter(a, "\u200b");
  checkEmpty();
  markDirty();
}
function chooseWiki(i) {
  const it = wikiItems[i];
  const ctx = wikiCtx;
  hideWikiPop();
  if (!it || !ctx || !ctx.node.isConnected) return;
  const name = typeof it === "string" ? it : it.create;
  makeWiki(ctx.node, ctx.start, Math.min(ctx.end, ctx.node.data.length), name, name);
}
function wikiPopKey(e) {
  if (wikiPop.hidden) return false;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    wikiIdx = (wikiIdx + (e.key === "ArrowDown" ? 1 : -1) + wikiItems.length) % wikiItems.length;
    markWiki();
    return true;
  }
  if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); chooseWiki(wikiIdx); return true; }
  if (e.key === "Escape") { e.preventDefault(); hideWikiPop(); return true; }
  return false;
}
wikiPop.addEventListener("mousedown", (e) => e.preventDefault());
wikiPop.addEventListener("click", (e) => { const b = e.target.closest(".wp-item"); if (b) chooseWiki(+b.dataset.i); });
document.addEventListener("mousedown", (e) => { if (!wikiPop.hidden && !wikiPop.contains(e.target)) hideWikiPop(); });

/** Ouvre la note visée par un lien [[Nom]] (et propose de la créer si elle n'existe pas). */
async function openWiki(name) {
  await flush();
  const root = state.settings.project;
  // liens d'Obsidian : [[Note#Titre]], [[Note^bloc]], [[dossier/Note]], [[#Titre]] (obsidian.js)
  const w = typeof wikiTarget === "function" ? wikiTarget(name) : { note: name };
  const reveal = () => { if (typeof revealWikiAnchor === "function") revealWikiAnchor(w); };
  if (!w.note) { reveal(); return; }
  name = w.note.split(/[\\/]/).pop();
  try {
    if (root) {
      const n = await invoke("project_find_note", { root, name: w.note });
      if (n) { await receiveNote(n, true); reveal(); return; }
    }
    const f = fold(name.trim());
    const found = state.notes.find((n) => fold(n.title.trim()) === f || (n.path && fold(fileName(n.path).replace(/\.[^.]+$/, "")) === f));
    if (found) { setTab(inProject(found) ? "projet" : "notes"); await selectNote(found.id); reveal(); return; }
    const res = await modal({
      title: `Créer la note « ${name} » ?`,
      text: root ? `Elle sera créée dans le projet « ${fileName(root)} » (fichier ${name}.md).` : "Cette note n'existe pas encore.",
      actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Créer", kind: "primary", value: true, primary: true }],
    });
    if (!res.value) return;
    if (root) { await projectNewFile({ ext: "md", name, dir: root }); return; }
    const n = await invoke("create_note", { ext: null });
    n.title = name;
    state.notes.unshift(n);
    renderList();
    await selectNote(n.id);
    el.title.value = name;
    markDirty();
  } catch (e) { toast(String(e), "error"); }
}
el.page.addEventListener("scroll", hideLinkCard, { passive: true });
$("btnLink").addEventListener("click", () => linkDialog());

/* ================== Tableaux ================== */
const isHeader = (table) => !!(table.rows[0] && table.rows[0].cells[0] && table.rows[0].cells[0].tagName === "TH");
function insertTable(rows) {
  if (!state.activeId || plainMode()) return;
  restoreSelection();
  const sel = getSelection();
  const block = sel.rangeCount ? blockOf(sel.anchorNode) : null;
  const header = rows.length > 1 && rows.header !== false;
  const table = makeTable(rows, header);
  if (!block) el.editor.appendChild(table);
  else if (block.nodeType === Node.ELEMENT_NODE && block.tagName === "DIV" && block.textContent.replace(/​/g, "") === "") block.replaceWith(table);
  else block.after(table);
  if (!table.nextElementSibling || table.nextElementSibling.tagName === "TABLE") table.after(emptyLine());
  placeCaret(table.rows[0].cells[0]);
  table.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" });
  tableChanged();
}
function addRow(cell) {
  const tr = cell.parentElement;
  const nr = document.createElement("tr");
  for (let i = 0; i < tr.cells.length; i++) nr.appendChild(newCell("td"));
  tr.after(nr);
  return nr;
}
function addCol(cell) {
  const table = cell.closest("table");
  const ci = cell.cellIndex;
  const header = isHeader(table);
  for (const row of table.rows) {
    const c = newCell(row.rowIndex === 0 && header ? "th" : "td");
    const ref = row.cells[Math.min(ci, row.cells.length - 1)];
    if (ref) ref.after(c); else row.appendChild(c);
  }
}
function moveToCell(cell, dir) {
  const table = cell.closest("table");
  const cells = [...table.querySelectorAll("th, td")];
  const i = cells.indexOf(cell) + dir;
  if (i >= 0 && i < cells.length) { placeCaret(cells[i], dir > 0 ? false : true); return; }
  if (dir > 0) {
    // Tab dans la dernière cellule : nouvelle ligne
    const lastRow = table.rows[table.rows.length - 1];
    placeCaret(addRow(lastRow.cells[0]).cells[0]);
    tableChanged();
  }
}
function deleteTable(table) {
  let next = table.nextElementSibling;
  table.remove();
  if (!next) { next = emptyLine(); el.editor.appendChild(next); }
  placeCaret(next);
  tableChanged();
}
function tableAction(act) {
  const cell = state.tableCell;
  if (!cell || !cell.isConnected) return;
  const table = cell.closest("table");
  const ri = cell.parentElement.rowIndex, ci = cell.cellIndex;
  switch (act) {
    case "row": placeCaret(addRow(cell).cells[ci]); break;
    case "col": addCol(cell); placeCaret(table.rows[ri].cells[ci + 1]); break;
    case "delRow":
      if (table.rows.length <= 1) return deleteTable(table);
      cell.parentElement.remove();
      placeCaret(table.rows[Math.min(ri, table.rows.length - 1)].cells[0]);
      break;
    case "delCol":
      if (table.rows[0].cells.length <= 1) return deleteTable(table);
      for (const row of [...table.rows]) if (row.cells[ci]) row.cells[ci].remove();
      placeCaret(table.rows[ri].cells[Math.max(0, ci - 1)]);
      break;
    case "header": {
      const tag = isHeader(table) ? "td" : "th";
      let target = null;
      for (const c of [...table.rows[0].cells]) {
        const n = document.createElement(tag);
        n.append(...c.childNodes);
        if (!n.firstChild) n.appendChild(document.createElement("br"));
        c.replaceWith(n);
        if (c === cell) target = n;
      }
      placeCaret(target || table.rows[ri].cells[ci]);
      break;
    }
    case "delTable": return deleteTable(table);
  }
  tableChanged();
}
function tableChanged() {
  checkEmpty();
  markDirty();
  updateTableBar();
}
let tableBarQueued = false;
function updateTableBarSoon() {
  if (tableBarQueued) return;
  tableBarQueued = true;
  requestAnimationFrame(() => { tableBarQueued = false; updateTableBar(); });
}
function updateTableBar() {
  const cell = el.sheet.hidden ? null : currentCell();
  if (state.tableCell && state.tableCell !== cell) state.tableCell.classList.remove("cur");
  state.tableCell = cell;
  const bar = el.tableBar;
  if (!cell) { bar.hidden = true; return; }
  cell.classList.add("cur");
  const table = cell.closest("table");
  bar.hidden = false;
  bar.querySelector('[data-act="header"]').classList.toggle("on", isHeader(table));
  const tr = table.getBoundingClientRect(), sr = el.sheet.getBoundingClientRect();
  bar.style.left = tr.left - sr.left + "px";
  bar.style.top = tr.top - sr.top - bar.offsetHeight - 8 + "px";
}
el.tableBar.addEventListener("mousedown", (e) => e.preventDefault());
el.tableBar.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (b) tableAction(b.dataset.act);
});

/** Colle un tableau venant d'Excel, Word ou d'une page web. */
function pasteTable(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const t = doc.querySelector("table");
  if (!t) return false;
  const rows = [...t.rows].slice(0, 300).map((tr) => [...tr.cells].slice(0, 30).map((c) => {
    const text = c.textContent.replace(/\s+/g, " ").trim();
    return text ? [{ text, b: false, i: false, u: false }] : [];
  })).filter((r) => r.length);
  if (!rows.length) return false;
  const cols = Math.max(...rows.map((r) => r.length));
  rows.forEach((r) => { while (r.length < cols) r.push([]); });
  rows.header = !!t.querySelector("th");
  insertTable(rows);
  toast("Tableau collé", "ok");
  return true;
}

/* --- Choix de la taille d'un nouveau tableau --- */
const GRID_COLS = 8, GRID_ROWS = 6;
const gridPick = $("gridPick");
for (let r = 1; r <= GRID_ROWS; r++) for (let c = 1; c <= GRID_COLS; c++) {
  const b = document.createElement("button");
  b.className = "gp";
  b.dataset.r = r;
  b.dataset.c = c;
  gridPick.appendChild(b);
}
function highlightGrid(r, c) {
  gridPick.querySelectorAll(".gp").forEach((b) => b.classList.toggle("on", +b.dataset.r <= r && +b.dataset.c <= c));
  $("tableLabel").textContent = r && c ? `Tableau ${c} × ${r}` : "Tableau";
}
gridPick.addEventListener("mouseover", (e) => { const b = e.target.closest(".gp"); if (b) highlightGrid(+b.dataset.r, +b.dataset.c); });
gridPick.addEventListener("mousedown", (e) => e.preventDefault());
gridPick.addEventListener("click", (e) => {
  const b = e.target.closest(".gp");
  if (!b) return;
  closeTablePop();
  insertTable(Array.from({ length: +b.dataset.r }, () => Array.from({ length: +b.dataset.c }, () => [])));
});
$("btnTable").addEventListener("click", (e) => {
  e.stopPropagation();
  if (!el.tablePop.hidden) return closeTablePop();
  if (currentCell()) { toast("Place le curseur en dehors du tableau pour en ajouter un autre.", "info"); return; }
  closePopover();
  highlightGrid(3, 3);
  const r = e.currentTarget.getBoundingClientRect();
  el.tablePop.hidden = false;
  const w = el.tablePop.offsetWidth;
  el.tablePop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  el.tablePop.style.top = r.bottom + 8 + "px";
});
function closeTablePop() { el.tablePop.hidden = true; }
document.addEventListener("mousedown", (e) => {
  if (!el.tablePop.hidden && !el.tablePop.contains(e.target) && !e.target.closest("#btnTable")) closeTablePop();
});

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
    if (tip.parentNode !== winBody()) winBody().appendChild(tip); // zone dans une fenêtre à part
    tip.textContent = typeof persoKeyText === "function" ? persoKeyText(t.dataset.tip) : t.dataset.tip;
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
  t.querySelector(".t-text").textContent = typeof persoKeyText === "function" ? persoKeyText(String(text)) : text;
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
/**
 * À l'ouverture d'une fenêtre : retient où on en était. La fonction rendue y revient à la fermeture
 * (dans la note : curseur ou sélection à la même place), sauf si une autre fenêtre ou un autre champ a pris la suite.
 */
function keepFocus() {
  const from = document.activeElement;
  return () => {
    const cur = document.activeElement;
    if (cur && cur !== document.body && !cur.closest(".backdrop, .find")) return;
    if (!from || from === document.body || !from.isConnected || !from.getClientRects().length) return;
    if (from === el.editor) restoreSelection(); else from.focus({ preventScroll: true });
  };
}
function modal({ title, text, html, check, actions, className = "", build, focus, validate }) {
  return new Promise((resolve) => {
    const focusBack = keepFocus();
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
    if (build) build(d);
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
      if (validate && !validate(d, value)) return;
      document.removeEventListener("keydown", onKey, true);
      back.classList.remove("open");
      setTimeout(() => back.remove(), 240);
      focusBack();
      resolve({ value, checked: box ? box.checked : false, dialog: d });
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
      // une autre fenêtre est ouverte par-dessus : le clavier est à elle
      for (let x = back.nextElementSibling; x; x = x.nextElementSibling) if (x.matches(".backdrop.open")) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(actions[0].value); }
      // une zone de texte garde son retour à la ligne, un bouton d'une fenêtre d'extension son clic
      if (e.key === "Enter" && !(e.target.closest && e.target.closest("textarea, .ext-dialog-body button, .bk-r button, .bk-r label, .history button, .pt-body :is(button, input, select, summary, label)"))) { e.preventDefault(); e.stopPropagation(); (primary || row.lastChild).click(); }
    };
    document.addEventListener("keydown", onKey, true);
    el.modalRoot.appendChild(back);
    requestAnimationFrame(() => {
      back.classList.add("open");
      const f = focus && d.querySelector(focus);
      if (f) { f.focus(); if (f.select) f.select(); } else (primary || row.lastChild).focus();
    });
  });
}

function showWelcome() {
  return modal({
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

/* ================== Éditeur de code ================== */
const code = NotesCode.create(el.codeHost, {
  onInput: () => markDirty(),
  onStatus: (st) => {
    $("csPos").textContent = `Ligne ${st.line}, colonne ${st.col}`;
    $("csSel").textContent = st.sel ? `${st.sel} caractère${st.sel > 1 ? "s" : ""} sélectionné${st.sel > 1 ? "s" : ""}` : "";
    $("csIndent").textContent = st.indent;
  },
});
code.onReplaced = (n) => toast(`${n} remplacement${n > 1 ? "s" : ""}`, "ok");
const langHue = (name) => { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
function renderCodeStatus() {
  const n = active();
  if (!n || !isPlainNote(n)) return;
  const lang = noteLang(n);
  $("csLang").querySelector(".cs-name").textContent = lang.name;
  $("csLang").querySelector(".cs-dot").style.background = `hsl(${langHue(lang.name)} 70% 60%)`;
  $("csLang").dataset.tip = n.path ? "Le langage dépend de l'extension du fichier" : "Changer de langage";
  $("csFile").textContent = n.path ? `.${extOf(n.path) || "sans extension"} · texte brut` : `.${n.ext} · pas encore enregistré`;
  // fichier montré en texte alors qu'une extension sait l'ouvrir (ex. diagramme) : bouton pour y revenir
  const ed = typeof extEditorAvailable === "function" ? extEditorAvailable(n) : null;
  const b = $("csCustom");
  b.hidden = !ed;
  if (ed) {
    b.innerHTML = `${svg("external")}<span></span>`;
    b.querySelector("span").textContent = `Ouvrir avec « ${ed.label} »`;
    b.dataset.tip = `Ouvrir ce fichier dans l'éditeur de l'extension « ${ed.ext.name} »`;
  }
}
$("csCustom").addEventListener("click", () => { if (typeof extEditorReopen === "function") extEditorReopen(); });

/* --- Changer le type d'une note pas encore enregistrée (texte, Markdown, Word, Python…) --- */
const hasFormatting = (blocks) => (blocks || []).some((b) => b.kind !== "p" || b.align !== "left"
  || (b.runs || []).some((r) => r.b || r.i || r.u || r.color || r.size || r.font || r.link));
async function changeNoteType() {
  const n = active();
  if (!n) return;
  if (n.path) {
    toast(`Le type dépend de l'extension du fichier (.${noteExt(n)}). Crée une nouvelle note pour un autre type.`, "info");
    return;
  }
  const t = await pickType({ title: "Changer le type de la note", current: noteExt(n) });
  if (t) await setNoteType(t.ext === "txt" ? null : t.ext);
}
async function setNoteType(ext) {
  const n = active();
  if (!n || n.path || (n.ext || null) === ext) return;
  await flush();
  const toCode = ext && !OFFICE[ext] && !MD_EXTS.includes(ext);
  if (toCode && !isPlainNote(n) && hasFormatting(n.blocks) && state.settings.confirmations) {
    const res = await modal({
      title: "Transformer en code ?",
      text: "Le texte est gardé, mais la mise en forme (gras, couleurs, listes, tableaux, liens) sera retirée : un fichier de code ne contient que du texte.",
      actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Transformer", kind: "primary", value: true, primary: true }],
    });
    if (!res.value) return;
  }
  try {
    const fresh = await invoke("set_note_ext", { id: n.id, ext });
    await applyStarter(fresh);
    upsert(fresh);
    renderNote(fresh);
    updateCard(fresh.id);
    if (isPlainNote(fresh)) code.focus(); else el.editor.focus();
    if (ext && state.settings.confirmations) toast(`« Enregistrer » créera un fichier .${ext}`, "ok");
  } catch (e) { toast(String(e), "error"); }
}
$("btnCode").addEventListener("click", changeNoteType);
$("csLang").addEventListener("click", changeNoteType);

/* ================== Paramètres ================== */
const ACCENTS = [
  { name: "Jaune", c: "" }, { name: "Orange", c: "#ff9f43" }, { name: "Rouge", c: "#ff6b6b" }, { name: "Rose", c: "#f783ac" },
  { name: "Violet", c: "#9775fa" }, { name: "Bleu", c: "#4dabf7" }, { name: "Turquoise", c: "#2ec4b6" }, { name: "Vert", c: "#5fd38d" },
];
function inkFor(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.55 ? "#1d1600" : "#ffffff";
}
function applySettings() {
  const s = state.settings;
  const root = document.documentElement.style;
  if (s.accent) { root.setProperty("--accent", s.accent); root.setProperty("--accent-ink", inkFor(s.accent)); }
  else { root.removeProperty("--accent"); root.removeProperty("--accent-ink"); }
  root.setProperty("--editor-size", (s.editorSize || 16) + "px");
  if (s.editorFont) root.setProperty("--editor-font", `"${s.editorFont}", var(--font)`);
  else root.removeProperty("--editor-font");
  document.documentElement.dataset.width = s.pageWidth || "normal";
  el.editor.spellcheck = !!s.spellcheck;
  if (!el.codeHost.hidden) requestAnimationFrame(() => code.refresh());
}
let settingsTimer = null;
function changeSetting(key, value) {
  state.settings[key] = value;
  applySettings();
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(saveSettings, 250);
}

const SHORTCUTS = [
  ["Ctrl + N", "Nouvelle note (choix du type)"], ["Ctrl + O", "Ouvrir un fichier"], ["Ctrl + S", "Enregistrer (crée le fichier)"],
  ["Ctrl + B / I / U", "Gras, italique, souligné"], ["Ctrl + K", "Insérer ou modifier un lien"],
  ["Ctrl + clic", "Ouvrir un lien"], ["- puis espace", "Liste à puces"], ["1. puis espace", "Liste numérotée"],
  ["Tab", "Cellule suivante (tableau)"], ["Entrée", "Ligne du dessous (tableau)"], ["Ctrl + ,", "Paramètres"],
  ["Ctrl + Z / Y", "Annuler / rétablir"], ["Ctrl + Maj + V", "Coller sans la mise en forme"],
  ["Ctrl + F / H", "Rechercher / remplacer dans la note"], ["Ctrl + P", "Imprimer ou enregistrer en PDF"],
  ["Ctrl + molette", "Zoom de la note (Ctrl + + / − / 0)"], ["Suppr", "Note de la liste à la corbeille"],
  ["Menu ou Maj + F10", "Actions de la note (liste)"], ["F1", "Tous les raccourcis"], ["Ctrl + /", "Commenter les lignes (code)"],
  ["Alt + ↑ / ↓", "Déplacer les lignes (code)"], ["Ctrl + D", "Dupliquer la ligne (code)"],
  ["F5", "Exécuter le code"], ["Ctrl + G", "Aller à la ligne (code)"], ["Ctrl + Espace", "Suggestions (code)"],
  ["# puis espace", "Titre"], ["[[", "Relier une autre note"], ["Ctrl + Maj + F", "Rechercher dans le projet"], ["Ctrl + Maj + P", "Palette de commandes"], ["F6", "Lancer le projet"], ["Maj + F5 / F6", "Lancer dans une fenêtre de console"],
];

/** Raccourcis à afficher : ceux choisis par l'utilisateur à la place de ceux d'origine (perso.js). */
const shortcutRows = () => (typeof persoShortcuts === "function" ? persoShortcuts() : SHORTCUTS);

let settingsPanel = null;
function switchHtml(key) {
  return `<button class="switch" role="switch" data-key="${key}"><span class="knob"></span></button>`;
}
function openSettings(tab = "general") {
  if (settingsPanel) { settingsPanel.showTab(tab); return; }
  hideTip();
  const focusBack = keepFocus();
  const s = state.settings;
  const fonts = [...el.font.options].filter((o) => o.value).map((o) => o.value);
  const back = document.createElement("div");
  back.className = "backdrop";
  back.innerHTML = `
  <div class="dialog settings" role="dialog" aria-label="Paramètres" tabindex="-1">
    <nav class="s-nav">
      <div class="s-head">${svg("gear")}<span>Paramètres</span></div>
      <button class="s-tab" data-tab="general">${svg("sliders")}<span>Général</span></button>
      <button class="s-tab" data-tab="look">${svg("palette")}<span>Apparence</span></button>
      <button class="s-tab" data-tab="files">${svg("folder")}<span>Fichiers</span></button>
      <button class="s-tab" data-tab="cloud">${svg("cloud")}<span>Cloud et NAS</span></button>
      <button class="s-tab" data-tab="import">${svg("download")}<span>Importer</span></button>
      <button class="s-tab" data-tab="code">${svg("code")}<span>Programmation</span></button>
      <button class="s-tab" data-tab="ext">${svg("puzzle")}<span>Extensions</span></button>
      <button class="s-tab" data-tab="updates">${svg("refresh")}<span>Mises à jour</span><span class="s-dot" hidden></span></button>
      <button class="s-tab" data-tab="bug">${svg("bug")}<span>Signaler un bug</span></button>
      <button class="s-tab" data-tab="about">${svg("heart")}<span>À propos</span></button>
      <div class="s-version">Notes v${esc(state.version)}</div>
    </nav>
    <div class="s-body">
      <button class="icon-btn s-close" data-tip="Fermer (Échap)">${svg("x")}</button>

      <section data-panel="general">
        <h2>Général</h2>
        <div class="s-row" id="sDiscover"><div><b>Découvrir Notes</b><small>Le tutoriel interactif crée un projet de démo et te fait tout essayer ; la visite rapide montre les boutons en une minute.</small></div>
          <div class="s-discover"><button class="btn primary" data-discover="tuto">${svg("sparkle")}<span>Tutoriel</span></button><button class="btn" data-discover="tour">${svg("play")}<span>Visite rapide</span></button></div></div>
        <div class="s-row"><div><b>Confirmations et messages</b><small>Demander avant de supprimer et afficher les petites notifications.</small></div>${switchHtml("confirmations")}</div>
        <div class="s-row"><div><b>Correcteur d'orthographe</b><small>Souligne les fautes pendant que tu écris.</small></div>${switchHtml("spellcheck")}</div>
        <div class="s-row"><div><b>Nouvelles notes en Markdown</b><small>Les notes .txt sont écrites en Markdown (# titre, **gras**, - liste…) au lieu du format de Notes. Moins d'options, mais lisible partout. Chaque note peut changer avec le bouton M↓.</small></div>${switchHtml("markdown")}</div>
        <h4>${svg("keyboard")} Raccourcis</h4>
        <div class="keys">${shortcutRows().map(([k, d]) => `<div class="key-row"><kbd>${esc(k)}</kbd><span>${esc(d)}</span></div>`).join("")}</div>
      </section>

      <section data-panel="look">
        <h2>Apparence</h2>
        <div class="s-row"><div><b>Thème</b></div>
          <div class="seg" data-key="dark"><button data-v="true">${svg("moon")}Sombre</button><button data-v="false">${svg("sun")}Clair</button></div></div>
        <div class="s-row col"><div><b>Couleur principale</b><small>Boutons, liens, sélection…</small></div>
          <div class="accents">${ACCENTS.map((a) => `<button class="swatch" data-accent="${a.c}" data-tip="${a.name}" style="background:${a.c || "#ffcf3f"}"></button>`).join("")}</div></div>
        <div class="s-row"><div><b>Taille du texte</b><small>Taille par défaut dans les notes.</small></div>
          <div class="range"><input type="range" min="12" max="24" step="1" id="sSize"><span id="sSizeVal"></span></div></div>
        <div class="s-row"><div><b>Police par défaut</b></div>
          <label class="select boxed"><select id="sFont"><option value="">Police du système</option>${fonts.map((f) => `<option>${esc(f)}</option>`).join("")}</select>${svg("chevron")}</label></div>
        <div class="s-row"><div><b>Largeur de la page</b></div>
          <div class="seg" data-key="pageWidth"><button data-v="normal">Normale</button><button data-v="large">Large</button><button data-v="full">Pleine</button></div></div>
        <div class="s-preview" id="sPreview"><b>Aperçu</b> — Voici à quoi ressemble ton texte, avec <a>un lien</a>.</div>
        <div id="sPerso"></div>
        <div id="sLayout"></div>
      </section>

      <section data-panel="files">
        <h2>Fichiers</h2>
        <div class="s-row"><div><b>Demander où enregistrer</b><small>Au premier « Enregistrer » d'une note, une fenêtre propose le dossier et le nom du fichier. Désactivé : le fichier est créé tout seul dans le dossier ci-dessous.</small></div>${switchHtml("askSavePath")}</div>
        <div class="s-row col"><div><b>Dossier d'enregistrement</b><small>Dossier proposé (ou utilisé directement) quand « Enregistrer » crée le fichier d'une nouvelle note.</small></div>
          <div class="path-row"><span class="path" id="sDir"></span>
            <button class="btn" id="sDirPick">${svg("folderOpen")}<span>Changer…</span></button>
            <button class="btn ghost" id="sDirReset" data-tip="Revenir au Bureau">Bureau</button></div></div>
        <div class="s-row col"><div><b>Ouvrir les .txt avec Notes</b><small>Un double-clic sur un fichier .txt l'ouvrira directement dans Notes.</small></div>
          <div class="default-box" id="sDefault"></div></div>
        <div id="sHistory"></div>
        <div id="sBackup"></div>
        <div class="s-info">${svg("info")}<span>Notes ouvre <b>tous les fichiers texte</b>, comme le Bloc-notes : .txt, .md, .json, .log, .csv, .ini, .py… Glisse-les dans la fenêtre, utilise « Ouvrir » ou fais clic droit › Ouvrir avec › Notes. Seuls les .txt gardent la mise en forme ; les autres fichiers restent du texte brut.</span></div>
      </section>

      <section data-panel="cloud">
        <h2>Cloud et NAS</h2>
        <div id="sCloud"></div>
      </section>

      <section data-panel="import">
        <h2>Importer</h2>
        <div id="sImport"></div>
      </section>

      <section data-panel="code">
        <h2>Programmation</h2>
        <div class="s-row"><div><b>Suggestions pendant la frappe</b><small>Propose les mots-clés, les noms déjà écrits et des modèles (for, if, def…). Tab ou Entrée pour accepter.</small></div>${switchHtml("autocomplete")}</div>
        <h4>${svg("box")} Compilateurs et interpréteurs</h4>
        <p class="muted s-lead">Pour lancer ton code avec le bouton <b>Exécuter</b> (F5), il faut l'outil du langage. Notes peut les installer pour toi avec winget (le gestionnaire de Windows).</p>
        <div class="tools" id="sTools"><span class="muted">Recherche des outils installés…</span></div>
        <div class="s-info">${svg("info")}<span>Sans rien installer, tu peux déjà lancer les scripts Batch (.bat) et PowerShell (.ps1), et ouvrir les pages HTML dans le navigateur.</span></div>
      </section>

      <section data-panel="ext">${typeof extensionsPanelHtml === "function" ? extensionsPanelHtml() : ""}</section>

      <section data-panel="updates">
        <h2>Mises à jour</h2>
        <div class="upd" id="sUpd"></div>
        <div class="s-row"><div><b>Rechercher au démarrage</b><small>Te prévient quand une nouvelle version est disponible.</small></div>${switchHtml("autoUpdate")}</div>
        <div class="s-row"><div><b>Programme bêta</b><small>Reçois aussi les préversions publiées pour les testeurs : les nouveautés plus tôt, mais parfois des bugs. Signale-les dans « Signaler un bug » ! Quitter le programme ne réinstalle rien : Notes te proposera la version stable quand elle sortira.</small></div>${switchHtml("beta")}</div>
      </section>

      <section data-panel="bug"><div id="sBug"></div></section>

      <section data-panel="about">
        <div class="about">
          <img src="assets/logo.png" alt="" class="about-logo">
          <h2>Notes</h2>
          <div class="about-v">Version ${esc(state.version)}</div>
          <p>Une application de notes simple et jolie, par <b>Neoofix</b>.</p>
          <div class="discord">Discord · Neoofix</div>
          <p class="about-small">Un bug, une idée ? Écris-moi sur Discord.</p>
          <button class="btn about-tour" data-bug-tab>${svg("bug")}<span>Signaler un bug</span></button>
          <button class="btn about-tour" data-discover="tuto">${svg("sparkle")}<span>Tutoriel interactif</span></button>
        </div>
      </section>
    </div>
  </div>`;
  const d = back.querySelector(".dialog");

  const showTab = (t) => {
    d.querySelectorAll(".s-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === t));
    d.querySelectorAll("[data-panel]").forEach((p) => { p.hidden = p.dataset.panel !== t; });
    if (t === "updates" && upd.status === "idle") checkUpdate(true);
    if (t === "files") refreshDefaultBox();
    if (t === "look" && typeof renderLayoutSettings === "function") renderLayoutSettings(d.querySelector("#sLayout"));
    if (t === "look" && typeof renderPerso === "function") renderPerso(d.querySelector("#sPerso"));
    if (t === "files" && typeof renderBackup === "function") renderBackup(d.querySelector("#sBackup"));
    if (t === "files" && typeof renderHistorySettings === "function") renderHistorySettings(d.querySelector("#sHistory"));
    if (t === "import" && typeof renderImport === "function") renderImport(d.querySelector("#sImport"), () => close());
    if (t === "cloud" && typeof renderCloud === "function") renderCloud(d.querySelector("#sCloud"), () => close());
    if (t === "code" && typeof refreshTools === "function") refreshTools();
    if (t === "ext" && typeof renderExtensions === "function") renderExtensions();
    if (t === "bug" && typeof renderBugForm === "function") renderBugForm(d.querySelector("#sBug"));
  };
  d.querySelectorAll(".s-tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));
  d.querySelector("[data-bug-tab]")?.addEventListener("click", () => showTab("bug"));
  d.querySelectorAll("[data-discover]").forEach((b) => b.addEventListener("click", () => {
    settingsPanel?.close?.();
    setTimeout(b.dataset.discover === "tuto" ? startTutorial : startTour, 250);
  }));

  // interrupteurs
  d.querySelectorAll(".switch").forEach((sw) => {
    const key = sw.dataset.key;
    const render = () => sw.classList.toggle("on", !!state.settings[key]);
    render();
    sw.addEventListener("click", () => {
      if (key === "confirmations") { setConfirmations(!state.settings.confirmations); }
      else changeSetting(key, !state.settings[key]);
      if (key === "autocomplete") code.setAutocomplete(state.settings.autocomplete);
      if (key === "beta") { upd.status = "idle"; checkUpdate(true); }
      render();
    });
  });
  // choix segmentés
  d.querySelectorAll(".seg").forEach((seg) => {
    const key = seg.dataset.key;
    const render = () => seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === String(state.settings[key])));
    render();
    seg.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (key === "dark") { if ((b.dataset.v === "true") !== state.settings.dark) toggleTheme(); }
      else changeSetting(key, b.dataset.v);
      setTimeout(render, key === "dark" ? 160 : 0);
    });
  });
  // couleur
  const renderAccent = () => d.querySelectorAll("[data-accent]").forEach((b) => b.classList.toggle("current", b.dataset.accent === (state.settings.accent || "")));
  renderAccent();
  d.querySelector(".accents").addEventListener("click", (e) => {
    const b = e.target.closest("[data-accent]");
    if (!b) return;
    changeSetting("accent", b.dataset.accent);
    renderAccent();
  });
  // taille + police
  const size = d.querySelector("#sSize"), sizeVal = d.querySelector("#sSizeVal"), font = d.querySelector("#sFont");
  size.value = s.editorSize || 16;
  sizeVal.textContent = size.value + " px";
  size.addEventListener("input", () => { sizeVal.textContent = size.value + " px"; changeSetting("editorSize", +size.value); });
  font.value = s.editorFont || "";
  font.addEventListener("change", () => changeSetting("editorFont", font.value));
  // dossier
  const renderDir = () => {
    const dir = state.settings.saveDir;
    d.querySelector("#sDir").textContent = dir || (state.desktop ? `Bureau (${state.desktop})` : "Bureau");
    d.querySelector("#sDir").dataset.tip = dir || state.desktop || "";
    d.querySelector("#sDirReset").hidden = !dir;
  };
  renderDir();
  d.querySelector("#sDirPick").addEventListener("click", async () => {
    const dir = await invoke("pick_save_dir").catch((e) => { toast(String(e), "error"); return null; });
    if (dir) { changeSetting("saveDir", dir); renderDir(); renderFileChip(); }
  });
  d.querySelector("#sDirReset").addEventListener("click", () => { changeSetting("saveDir", null); renderDir(); renderFileChip(); });

  const close = () => {
    document.removeEventListener("keydown", onKey, true);
    back.classList.remove("open");
    setTimeout(() => back.remove(), 240);
    settingsPanel = null;
    updBox = null;
    focusBack();
  };
  const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onKey, true);
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  d.querySelector(".s-close").addEventListener("click", close);

  updBox = d.querySelector("#sUpd");
  settingsPanel = { showTab, close, dialog: d };
  if (typeof bindExtensionsPanel === "function") bindExtensionsPanel(d);
  if (typeof focusSettings === "function") focusSettings(d);
  renderUpdate();
  showTab(tab);
  el.modalRoot.appendChild(back);
  d.focus({ preventScroll: true }); // sinon on continuerait à taper dans la note, derrière
  requestAnimationFrame(() => back.classList.add("open"));
}

/* --- Application par défaut pour les .txt --- */
async function refreshDefaultBox() {
  const box = settingsPanel && settingsPanel.dialog.querySelector("#sDefault");
  if (!box) return;
  let st = { supported: false, isDefault: false };
  try { st = await invoke("default_app_status"); } catch { /* ignoré */ }
  if (!st.supported) {
    box.innerHTML = `<span class="muted">Disponible seulement sous Windows.</span>`;
  } else if (st.isDefault) {
    box.innerHTML = `<span class="ok-pill">${svg("check")}Notes ouvre déjà les fichiers .txt</span>`;
  } else {
    box.innerHTML = `<button class="btn primary" id="sMakeDefault">${svg("fileText")}<span>Ouvrir les .txt avec Notes</span></button>
      <span class="muted">Windows va te demander de choisir : sélectionne <b>Notes</b> puis <b>Toujours</b>.</span>`;
    box.querySelector("#sMakeDefault").addEventListener("click", makeDefaultApp);
  }
}
function makeDefaultApp() {
  invoke("make_default_app")
    .then(() => toast("Dans la fenêtre de Windows, choisis « Notes » puis « Toujours ».", "info"))
    .catch((e) => toast(String(e), "error"));
}
async function askDefaultApp() {
  const res = await modal({
    className: "ask-default",
    html: `<div class="ad-ic">${svg("fileText")}</div>
      <h3>Ouvrir les fichiers .txt avec Notes ?</h3>
      <p>Un double-clic sur un fichier .txt l'ouvrira directement ici.<br>Windows va afficher la liste des applications : choisis <b>Notes</b> puis <b>Toujours</b>.</p>
      <p class="about-small">Tu pourras aussi le faire plus tard dans Paramètres › Fichiers.</p>`,
    actions: [{ label: "Plus tard", kind: "ghost", value: false }, { label: "Oui, utiliser Notes", kind: "primary", value: true, primary: true }],
  });
  changeSetting("askDefault", false);
  if (res.value) makeDefaultApp();
}

/* ================== Mises à jour ================== */
const upd = { status: "idle", info: null, error: "", progress: null };
let updBox = null;
const mo = (n) => (n / 1048576).toFixed(1).replace(".", ",") + " Mo";
async function checkUpdate(manual) {
  if (upd.status === "checking" || upd.status === "downloading" || upd.status === "installing") return;
  upd.status = "checking";
  renderUpdate();
  try {
    const info = await invoke("check_update", { beta: !!state.settings.beta });
    upd.info = info;
    upd.status = info.available ? "available" : "uptodate";
    if (!manual && info.available) {
      toast(`Nouvelle version ${info.latest} disponible !`, "info", { label: "Voir", fn: () => openSettings("updates") });
    }
  } catch (e) {
    upd.status = manual ? "error" : "idle";
    upd.error = String(e);
  }
  renderUpdate();
}
async function installUpdate() {
  const info = upd.info;
  if (!info) return;
  if (!info.url) { openLink(info.page); return; }
  await flush();
  upd.status = "downloading";
  upd.progress = { done: 0, total: info.size };
  renderUpdate();
  try {
    await invoke("install_update", { url: info.url });
    upd.status = "installing";
  } catch (e) {
    upd.status = "error";
    upd.error = String(e);
  }
  renderUpdate();
}
function renderUpdate() {
  if (settingsPanel) settingsPanel.dialog.querySelector(".s-dot").hidden = upd.status !== "available";
  const box = updBox;
  if (!box) return;
  const i = upd.info;
  const cur = `<div class="upd-cur">Version installée : <b>${esc(state.version)}</b></div>`;
  let html = "";
  switch (upd.status) {
    case "idle":
      html = `<div class="upd-card"><span class="upd-ic">${svg("refresh")}</span><div><b>Mises à jour</b><small>Vérifie si une nouvelle version de Notes est sortie.</small></div></div>
        <button class="btn primary" data-act="check">${svg("refresh")}<span>Rechercher les mises à jour</span></button>`;
      break;
    case "checking":
      html = `<div class="upd-card"><span class="upd-ic spin">${svg("refresh")}</span><div><b>Recherche en cours…</b><small>Connexion à GitHub.</small></div></div>`;
      break;
    case "uptodate":
      html = i.newerInstalled
        // préversion installée, programme bêta quitté : rien n'est rétrogradé tout seul
        ? `<div class="upd-card ok"><span class="upd-ic">${svg("check")}</span><div><b>Tu as une préversion</b><small>La version ${esc(state.version)} est plus récente que la dernière version stable (${esc(i.latest)}). Notes passera à la version stable suivante dès sa sortie.</small></div></div>
        <div class="upd-actions"><button class="btn" data-act="check">${svg("refresh")}<span>Vérifier à nouveau</span></button>
        <button class="btn ghost" data-act="install">${svg("download")}<span>Revenir à la ${esc(i.latest)}</span></button></div>`
        : `<div class="upd-card ok"><span class="upd-ic">${svg("check")}</span><div><b>Notes est à jour</b><small>Tu as la dernière version${state.settings.beta ? " (préversions comprises)" : ""} (${esc(i.latest || state.version)}).</small></div></div>
        <button class="btn" data-act="check">${svg("refresh")}<span>Vérifier à nouveau</span></button>`;
      break;
    case "available": {
      const date = i.date ? new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(new Date(i.date)) : "";
      const notes = (i.notes || "").trim();
      html = `<div class="upd-card new"><span class="upd-ic">${svg("sparkle")}</span><div><b>Version ${esc(i.latest)} disponible${i.prerelease ? ` <span class="upd-pre" data-tip="Version de test du programme bêta">Préversion</span>` : ""}</b><small>${date ? "Publiée le " + esc(date) : ""}${i.size ? " · " + mo(i.size) : ""}</small></div></div>
        ${notes ? `<div class="upd-notes">${esc(notes.length > 1500 ? notes.slice(0, 1500) + "…" : notes)}</div>` : ""}
        <div class="upd-actions"><button class="btn primary" data-act="install">${svg("download")}<span>${i.url ? "Installer la mise à jour" : "Télécharger sur GitHub"}</span></button>
        <button class="btn ghost" data-act="page">${svg("external")}<span>Voir sur GitHub</span></button></div>
        <p class="about-small">Notes va se fermer, s'installer puis se rouvrir. Tes notes sont conservées.</p>`;
      break;
    }
    case "downloading": {
      const p = upd.progress || { done: 0, total: 0 };
      const pct = p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 0;
      html = `<div class="upd-card"><span class="upd-ic spin">${svg("download")}</span><div><b>Téléchargement… ${pct} %</b><small>${mo(p.done)}${p.total ? " sur " + mo(p.total) : ""}</small></div></div>
        <div class="bar"><span style="width:${pct}%"></span></div>`;
      break;
    }
    case "installing":
      html = `<div class="upd-card new"><span class="upd-ic spin">${svg("refresh")}</span><div><b>Installation…</b><small>Notes va se fermer puis se rouvrir toute seule.</small></div></div>`;
      break;
    case "error":
      html = `<div class="upd-card err"><span class="upd-ic">${svg("alert")}</span><div><b>Impossible de vérifier</b><small>${esc(upd.error)}</small></div></div>
        <button class="btn" data-act="check">${svg("refresh")}<span>Réessayer</span></button>`;
      break;
  }
  box.innerHTML = cur + html;
  box.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.act === "check") checkUpdate(true);
    else if (b.dataset.act === "install") {
      if (i.newerInstalled) modal({
        title: "Revenir à la version stable ?",
        text: `La version ${i.latest} est plus ancienne que ta préversion ${state.version}. Tes notes sont conservées.`,
        actions: [{ label: "Annuler", value: false }, { label: "Installer la " + i.latest, value: true, kind: "primary", primary: true }],
      }).then((r) => r.value && installUpdate());
      else installUpdate();
    }
    else if (b.dataset.act === "page") openLink(i.page);
  }));
}

/* ================== Raccourcis & boutons ================== */
document.addEventListener("keydown", (e) => {
  if (e.key === "F5") { e.preventDefault(); if (typeof runCode === "function") runCode(e.shiftKey); return; }
  if (e.key === "F6") { e.preventDefault(); if (typeof runProject === "function") runProject(e.shiftKey); return; }
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (e.shiftKey && k === "f" && typeof focusProjectSearch === "function") { e.preventDefault(); focusProjectSearch(); return; }
  if (k === "g" && isPlainNote(active()) && !customEditorShown() && !el.sheet.hidden) { e.preventDefault(); goToLine(); return; }
  if (k === "n") { e.preventDefault(); newNote(); }
  else if (k === "o") { e.preventDefault(); openFile(); }
  else if (k === "s") { e.preventDefault(); saveToDesktop(); }
  else if (k === "k") { e.preventDefault(); if (state.activeId && !el.sheet.hidden) linkDialog(); }
  else if (k === ",") { e.preventDefault(); openSettings(); }
  else if ((k === "f" || k === "h") && isPlainNote(active()) && !customEditorShown() && !el.sheet.hidden && !e.defaultPrevented) { e.preventDefault(); code.openFind(k === "h"); }
  else if (["b", "i", "u"].includes(k) && (document.activeElement !== el.editor || plainMode() || (k === "u" && isMdNote(active())))) {
    e.preventDefault(); // pas de mise en forme dans le titre, la recherche ou un fichier brut
  }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closePopover(); closeTablePop(); hideLinkCard(); hideWikiPop(); } });

async function goToLine() {
  const res = await modal({
    title: "Aller à la ligne",
    html: `<h3>Aller à la ligne</h3><label class="field"><span>Numéro de ligne</span><input id="glLine" type="number" min="1" autocomplete="off"></label>`,
    focus: "#glLine",
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Aller", kind: "primary", value: true, primary: true }],
  });
  const n = res.value ? parseInt(res.dialog.querySelector("#glLine").value, 10) : NaN;
  if (n > 0) code.gotoLine(n); else code.focus();
}

$("btnNew").addEventListener("click", newNote);
$("emptyNew").addEventListener("click", newNote);
$("btnOpen").addEventListener("click", openFile);
$("emptyOpen").addEventListener("click", openFile);
el.btnSave.addEventListener("click", saveToDesktop);
el.docUnlock.addEventListener("click", unlockNote);
el.docOriginal.addEventListener("click", () => {
  const n = active();
  if (n && n.original) invoke("show_in_folder", { path: n.original }).catch((e) => toast(String(e), "error"));
});
el.btnDelete.addEventListener("click", deleteNote);
el.btnTheme.addEventListener("click", toggleTheme);
$("btnSettings").addEventListener("click", () => openSettings());
el.btnConfirm.addEventListener("click", () => setConfirmations(!state.settings.confirmations));
el.chip.addEventListener("click", () => {
  const n = active();
  if (n && n.path) invoke("show_in_folder", { path: n.path }).catch((e) => toast(String(e), "error"));
});
window.addEventListener("blur", () => flush({ editor: false }));
function refreshDates() {
  // rafraîchit les « il y a 5 min »
  if (document.hidden) return; // refait au retour (visibilitychange)
  const byId = new Map(state.notes.map((n) => [n.id, n]));
  el.notes.querySelectorAll(".card").forEach((li) => {
    const n = byId.get(+li.dataset.id);
    if (!n) return;
    const d = li.querySelector(".c-date"), text = noteDate(n.updated);
    if (d.textContent !== text) d.textContent = text;
  });
  renderMeta();
}
setInterval(refreshDates, 30000);
document.addEventListener("visibilitychange", refreshDates);

/* ================== Démarrage ================== */
async function start() {
  injectIcons();
  let boot;
  try {
    boot = await invoke("boot");
  } catch (e) {
    boot = { notes: [], trash: [], settings: state.settings, welcome: false, opened: null, version: "", defaultApp: null };
    toast(String(e), "error");
  }
  state.notes = boot.notes;
  state.settings = { ...state.settings, ...boot.settings };
  state.version = boot.version || "";
  state.desktop = boot.desktop || null;
  if (typeof persoStart === "function") persoStart();
  applySettings();
  applyTheme(false);
  renderConfirmBtn();
  notesPlusStart(boot);
  code.setAutocomplete(state.settings.autocomplete !== false);
  if (typeof loadExtensions === "function") await loadExtensions();
  if (typeof initProjects === "function") initProjects();
  renderList(true);
  // sans fichier passé au lancement : la note de l'onglet actif au dernier lancement (onglets.js)
  const auto = (typeof tabsStartNote === "function" && tabsStartNote()) || (state.notes.find((n) => !inAnyProject(n)) || state.notes[0] || {}).id;
  // réglage « Au démarrage » (perso.js) : dernière note, écran vide ou nouvelle note
  const first = boot.opened ?? (typeof persoStartNote === "function" ? await persoStartNote(auto, boot) : auto);
  if (first) await selectNote(first, false);
  else showEditor(false);
  lectRestore(boot.file);
  invoke("app_ready");
  // les extensions peuvent agir une fois Notes prête (ex. ouvrir la note du jour) ; opened : un fichier a été ouvert avec Notes
  if (typeof emitExt === "function") emitExt("start", { opened: !!(boot.opened || boot.file), first: !!boot.tour });
  (async () => {
    await new Promise((r) => setTimeout(r, 450));
    if (boot.welcome) await showWelcome();
    // visite guidée : tout premier lancement, ou première ouverture d'une nouvelle version
    if (boot.tour && typeof startDiscovery === "function") await startDiscovery({ update: boot.tour === "update" });
    // premier lancement : coffres Obsidian trouvés -> proposer de les ouvrir (obsidian.js)
    if (boot.tour === "first" && typeof obsidianOffer === "function") await obsidianOffer();
    if (boot.defaultApp === false && state.settings.askDefault) await askDefaultApp();
  })();
  if (state.settings.autoUpdate) setTimeout(() => checkUpdate(false), 5000);
  // langages cochés dans l'installeur
  if (typeof installPending === "function") setTimeout(installPending, 1200);

  listen("open-note", (e) => receiveNote(e.payload, false));
  listen("open-file", (e) => fileOpen(e.payload.path, { why: e.payload.why }));
  listen("app-error", (e) => toast(String(e.payload), "error"));
  listen("update-progress", (e) => { upd.progress = e.payload; renderUpdate(); });
  listen("default-app-chosen", (e) => {
    toast(e.payload ? "C'est fait : les fichiers .txt s'ouvrent maintenant avec Notes." : "Choix enregistré.", "ok");
    refreshDefaultBox();
  });
  window.addEventListener("resize", () => { hideLinkCard(); updateTableBar(); });
  listen("tauri://drag-enter", () => el.drop.classList.add("show"));
  listen("tauri://drag-leave", () => el.drop.classList.remove("show"));
  listen("tauri://drag-drop", () => el.drop.classList.remove("show"));
  try {
    // beforeWindowClose (rappels.js) : notes verrouillées refermées, et vrai = Notes reste dans la zone de notification
    window.__TAURI__.window.getCurrentWindow().onCloseRequested(async (e) => {
      await flush();
      if (typeof beforeWindowClose === "function" && (await beforeWindowClose())) e.preventDefault();
    });
  } catch { /* ignoré */ }
}

/* start() est appelé à la fin du dernier script (projet.js) */
