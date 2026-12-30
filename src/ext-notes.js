"use strict";

/* ================== Extensions : notes, fenêtres et modèles de note ==================
   Suite de extensions.js (makeApi y ajoute ce fichier) :
   - `notes.notes` : lire et créer des notes avec leur mise en forme (blocs), les ouvrir ;
   - `notes.ui.dialog` : une fenêtre remplie par l'extension ;
   - `notes.templates.addNote` : un modèle dans la fenêtre « Nouvelle note » (types.js).
   Une note verrouillée ne donne jamais son contenu à une extension par `notes.notes`. */

/** Marque de la place du curseur dans des blocs à insérer (caractère à usage privé, jamais enregistré). */
const EXT_CARET = "\uE0FF";
/** Modèles de note ajoutés par les extensions : [{ id, name, desc, words, icon, color, from, extId, create }] */
const extNoteTemplates = [];

const extClone = (x) => JSON.parse(JSON.stringify(x));
/** Blocs reçus d'une extension : seulement ce que l'éditeur connaît (le Rust nettoie encore à l'enregistrement). */
function extCleanBlocks(blocks) {
  if (!Array.isArray(blocks)) throw new Error("Il faut une liste de blocs (voir notes.notes.parse).");
  const run = (r) => {
    const out = { text: String((r && r.text) ?? "").replace(/[\r\n]+/g, " "), b: !!(r && r.b), i: !!(r && r.i), u: !!(r && r.u) };
    for (const k of OPT_KEYS) if (r && r[k] != null && r[k] !== "") out[k] = r[k];
    if (out.link && !SAFE_LINK.test(out.link)) delete out.link;
    return out;
  };
  const runs = (l) => (Array.isArray(l) ? l.map(run) : []);
  return blocks.filter((b) => b && typeof b === "object" && b.kind !== "img").map((b) => {
    const kind = ["p", "ul", "ol", "table", "task"].includes(b.kind) ? b.kind : "p";
    const out = { kind, align: ["center", "right"].includes(b.align) ? b.align : "left", runs: kind === "table" ? [] : runs(b.runs) };
    if (kind === "table") { out.rows = (b.rows || []).map((r) => (r || []).map(runs)); out.header = !!b.header; }
    if (kind === "task" && b.checked) out.checked = true;
    if (typeof b.src === "string" && b.src.startsWith("md:")) { out.src = b.src; if (b.lock) out.lock = true; }
    return out;
  });
}
/** Retire la marque du curseur ; renvoie sa place { i, row, cell, at } (ou null). */
function extTakeCaret(blocks) {
  let pos = null;
  const scan = (runs, where) => {
    let at = 0;
    for (const r of runs) {
      let k;
      while ((k = r.text.indexOf(EXT_CARET)) >= 0) {
        if (!pos) pos = { ...where, at: at + k };
        r.text = r.text.slice(0, k) + r.text.slice(k + 1);
      }
      at += r.text.length;
    }
  };
  blocks.forEach((b, i) => {
    scan(b.runs || [], { i });
    (b.rows || []).forEach((row, y) => row.forEach((c, x) => scan(c, { i, row: y, cell: x })));
  });
  return pos;
}
/** Place le curseur dans la note affichée (note à mise en forme). */
function extPlaceCaret(pos) {
  if (!pos || el.editor.hidden || el.editor.contentEditable === "false") return;
  const items = [...el.editor.children].flatMap((c) => (c.tagName === "UL" || c.tagName === "OL" ? [...c.children] : [c]));
  let host = items[pos.i];
  if (!host) return;
  if (host.tagName === "TABLE") host = host.rows[pos.row || 0]?.cells[pos.cell || 0] || host;
  el.editor.focus({ preventScroll: true });
  const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let left = pos.at, node = null, off = 0;
  for (let t = w.nextNode(); t; t = w.nextNode()) {
    node = t; off = Math.min(left, t.data.length);
    if (left <= t.data.length) break;
    left -= t.data.length;
  }
  const r = document.createRange();
  if (node) r.setStart(node, off); else r.setStart(host, 0);
  r.collapse(true);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  state.lastRange = r.cloneRange();
  (node ? node.parentElement : host).scrollIntoView({ block: "nearest" });
}
/** Après une insertion : enlève la marque du curseur dans l'éditeur et y met le curseur (annulable). */
function extSettleCaret() {
  const w = document.createTreeWalker(el.editor, NodeFilter.SHOW_TEXT);
  let first = null;
  const sel = getSelection();
  for (let t = w.nextNode(); t; t = w.nextNode()) if (t.data.includes(EXT_CARET)) { first = t; break; }
  if (!first) return;
  const r = document.createRange();
  const k = first.data.indexOf(EXT_CARET);
  r.setStart(first, k);
  r.setEnd(first, k + 1);
  sel.removeAllRanges();
  sel.addRange(r);
  document.execCommand("delete");
  const s = getSelection();
  if (s.rangeCount) { state.lastRange = s.getRangeAt(0).cloneRange(); elOf(s.anchorNode)?.scrollIntoView({ block: "nearest" }); }
}

/** Curseur sur une ligne vide au premier niveau de la note : celle en cours si elle est vide, sinon une nouvelle, dessous. */
function extNewLine() {
  let top = elOf(getSelection().anchorNode);
  while (top && top !== el.editor && top.parentElement !== el.editor) top = top.parentElement;
  if (!top || top === el.editor) { top = el.editor.lastElementChild; if (!top) return; }
  if (top.tagName === "DIV" && !top.className && !top.dataset.src && !top.textContent.replace(/\u200b/g, "").trim() && !top.querySelector("img")) { placeCaret(top); return; }
  const line = emptyLine();
  top.after(line);
  placeCaret(line);
}

/** Insère des blocs à la place du curseur dans la note affichée (extensions, téléphone). */
async function extInsertBlocks(blocks) {
  const n = active();
  const clean = extCleanBlocks(extClone(blocks));
  noteToFront();
  if (isPlainNote(n)) {
    if (extEditorText(n) != null) throw new Error("Ce fichier est ouvert dans l'éditeur d'une extension.");
    extTakeCaret(clean);
    const text = await invoke("blocks_to_text", { blocks: clean, md: true });
    code.insert(text.replace(/\r\n/g, "\n").replace(/\n$/, ""));
  } else {
    const sel = getSelection();
    if (!sel.rangeCount || !el.editor.contains(sel.anchorNode)) {
      el.editor.focus({ preventScroll: true });
      if (state.lastRange && el.editor.contains(state.lastRange.startContainer)) { sel.removeAllRanges(); sel.addRange(state.lastRange); } else placeCaret(el.editor, true);
    }
    const fit = fitBlocks(clean, isMdNote(n));
    if (currentCell()) document.execCommand("insertText", false, blocksText(fit).replace(/\s*[\n\t]+\s*/g, " ").trim());
    else {
      // une note vide reçoit les blocs tels quels ; sinon, comme un collage
      const empty = !domToBlocks(el.editor).some((b) => b.kind !== "p" || (b.runs || []).length);
      if (empty) { el.editor.replaceChildren(blocksToDom(fit)); checkEmpty(); markDirty(); } else {
        // plusieurs lignes : sur une nouvelle ligne, jamais à l'intérieur d'une liste, d'une tâche ou d'un titre
        if (fit.length > 1) extNewLine();
        insertBlocks(fit);
      }
    }
    extSettleCaret();
    refreshToolbarSoon();
  }
  markDirty();
  extTyping();
}

/** `notes.notes` pour une extension. */
function extNotesApi(rt, alive) {
  const out = (n) => ({ id: n.id, title: n.title, path: n.path || null, markdown: isMdNote(n), locked: !!n.sealed, project: inAnyProject(n), updated: n.updated || 0 });
  const format = (f) => {
    if (f === "md" || f === "markdown") return true;
    if (f === "txt") return false;
    throw new Error("Format inconnu : « md » ou « txt ».");
  };
  const known = () => active() && !el.sheet.hidden;
  return Object.freeze({
    /** Place du curseur après l'insertion : à mettre dans le texte d'un bloc. */
    CARET: EXT_CARET,
    /** Notes gardées par Notes (sans la corbeille) ; jamais leur contenu. */
    list: () => state.notes.map(out),
    async open(id) {
      const n = state.notes.find((x) => x.id === id);
      if (!n) throw new Error("notes.open : note introuvable.");
      if (!alive()) return null;
      setTab(inAnyProject(n) && inProject(n) ? "projet" : "notes");
      await selectNote(id);
      return out(active() || n);
    },
    /** Va au premier endroit de la note affichée qui contient ce texte (sélectionné). */
    reveal(text) {
      const t = fold(String(text || "").trim());
      if (t && alive()) setTimeout(() => gsReveal([t]), 60);
    },
    /** Nouvelle note de Notes (hors projet) : aucun fichier n'est créé avant « Enregistrer ». */
    async create({ title = "", blocks = [], markdown = null, focus = true } = {}) {
      if (!alive()) return null;
      const clean = extCleanBlocks(extClone(blocks));
      await flush();
      let n = await invoke("create_note", { ext: null });
      if (markdown != null && !!n.md !== !!markdown) n = await invoke("set_note_md", { id: n.id, on: !!markdown });
      const caret = extTakeCaret(clean);
      n.title = String(title || "").trim() || n.title;
      n.blocks = fitBlocks(clean, isMdNote(n));
      await invoke("update_note", { id: n.id, title: n.title, blocks: n.blocks });
      upsert(n);
      if (state.settings.tab !== "notes") setTab("notes");
      el.search.value = "";
      renderList();
      await selectNote(n.id);
      if (focus) { if (caret) extPlaceCaret(caret); else el.editor.focus({ preventScroll: true }); }
      return out(n);
    },
    /** Nouveau fichier .md ou .txt (refusé s'il existe déjà), ouvert dans Notes. */
    async createFile(path, { blocks = [], eol = "crlf", focus = true } = {}) {
      path = String(path || "");
      const ext = extOf(path);
      if (ext !== "md" && ext !== "txt") throw new Error("notes.createFile : un fichier .md ou .txt.");
      if (!alive()) return null;
      if (await invoke("fs_exists", { path })) throw new Error(`« ${fileName(path)} » existe déjà.`);
      const md = ext === "md";
      const clean = extCleanBlocks(extClone(blocks));
      const caret = extTakeCaret(clean);
      let text = await invoke("blocks_to_text", { blocks: fitBlocks(clean, md), md });
      if (eol === "lf") text = text.replace(/\r\n/g, "\n");
      await flush();
      await invoke("fs_write_text", { path, text });
      const n = await invoke("open_path_cmd", { path });
      if (inProject(n) && state.settings.tab !== "projet") setTab("projet");
      if (state.settings.project) { proj.revealed = ""; await loadTree(); }
      await openNoteQuiet(n);
      if (inProject(n)) loadGraph();
      if (focus) { if (caret) extPlaceCaret(caret); else el.editor.focus({ preventScroll: true }); }
      return out(n);
    },
    /** Blocs de la note ouverte, ou de la sélection (null : fichier de code, rien de sélectionné). Refusé pour une note verrouillée. */
    blocks({ selection = false } = {}) {
      const n = active();
      if (!known() || isPlainNote(n)) return null;
      if (n.sealed) throw new Error("Cette note est verrouillée : son contenu reste privé.");
      return selection ? selectionBlocks() : domToBlocks(el.editor);
    },
    /** Insère des blocs là où est le curseur, avec leur mise en forme (ce que le type de note permet). */
    async insert(blocks) {
      const n = active();
      if (!known() || !alive()) throw new Error("Ouvre d'abord une note.");
      if (n.readonly) throw new Error("Cette note est en lecture seule.");
      await extInsertBlocks(blocks);
    },
    /** Ajoute des blocs à la fin de la note ouverte (annulable par Ctrl+Z). */
    async append(blocks) {
      const n = active();
      if (!known() || !alive()) throw new Error("Ouvre d'abord une note.");
      if (n.readonly) throw new Error("Cette note est en lecture seule.");
      if (isPlainNote(n)) throw new Error("notes.append : pas dans un fichier de code.");
      noteToFront();
      if (el.editor.lastElementChild) placeCaret(el.editor.lastElementChild, true);
      await extInsertBlocks(blocks);
    },
    /** Texte Markdown (« md ») ou texte de Notes avec ses marqueurs (« txt ») -> blocs. */
    parse: (text, f = "md") => invoke("text_to_blocks", { text: String(text ?? ""), md: format(f) }),
    /** Blocs -> texte Markdown (« md ») ou texte de Notes (« txt »). */
    format: (blocks, f = "md") => invoke("blocks_to_text", { blocks: fitBlocks(extCleanBlocks(extClone(blocks)), format(f)), md: format(f) }).then((t) => t.replace(/\r\n/g, "\n")),
    /** Aperçu : remplit `box` avec les blocs, comme dans l'éditeur (sans pouvoir les modifier). */
    preview(box, blocks, { math = false } = {}) {
      const clean = extCleanBlocks(extClone(blocks));
      extTakeCaret(clean);
      box.classList.add("editor");
      box.style.minHeight = "0";
      box.style.pointerEvents = "none";
      box.setAttribute("inert", "");
      box.innerHTML = blocksHtml(clean);
      // formules et schémas dessinés, comme dans une note en Markdown
      if (math && typeof rdStatic === "function") return rdStatic(box, { md: true, blocks: clean }, () => box.isConnected && alive());
    },
  });
}

/** `notes.ui.dialog` : fenêtre remplie par `render(el, close)`. Renvoie la valeur du bouton, ou null (fermée). */
function extDialog(rt, { title = rt.ext.name, width = 460, render, actions, focus, validate } = {}) {
  if (typeof render !== "function") throw new Error("ui.dialog : il faut une fonction render(el, close).");
  if (!rt.active) return Promise.resolve(null);
  const list = (actions && actions.length ? actions : [{ label: "Fermer", value: null }]).map((a, i, all) => ({
    label: String(a.label), value: a.value === undefined ? String(a.label) : a.value,
    kind: a.danger ? "danger-solid" : a.primary ? "primary" : "ghost", primary: !!a.primary || (all.length === 1 && i === 0),
  }));
  // Échap et le clic à côté ferment sans rien faire
  if (list[0].value !== null) list.unshift({ label: "Annuler", value: null, kind: "ghost" });
  let forced;
  return modal({
    className: "ext-dialog",
    html: `<h3>${esc(title)}</h3><div class="ext-dialog-body"></div>`,
    focus,
    build: (d) => {
      d.style.width = `min(${Math.max(280, Math.min(1100, +width || 460))}px, 100%)`;
      const close = (value = null) => { forced = { value }; d.querySelector(".d-actions .btn").click(); };
      extGuard(rt, render, `fenêtre « ${title} »`)(d.querySelector(".ext-dialog-body"), close);
    },
    validate: (d, value) => forced || value === null || !validate || extGuard(rt, validate, `fenêtre « ${title} »`)(value) !== false,
    actions: list,
  }).then((res) => (forced ? forced.value : res.value));
}

/** `notes.templates.addNote` : un modèle de note dans la fenêtre « Nouvelle note ». */
function extAddNoteTemplate(rt, t) {
  if (!t || !t.id || !t.name || typeof t.create !== "function") throw new Error("templates.addNote : id, name et create({ name, dir }) sont obligatoires.");
  if (!rt.active) return EXT_NOOP;
  const id = `${rt.ext.id}.${t.id}`;
  const tpl = {
    id, name: String(t.name), desc: t.description ? String(t.description) : "Modèle de note", kind: "model", ext: id,
    icon: t.icon ? String(t.icon) : "fileText", color: t.color && /^#[0-9a-f]{3,8}$/i.test(t.color) ? t.color : "var(--accent)",
    words: `modèle ${t.words || ""}`, from: rt.ext.name, extId: rt.ext.id, create: extGuard(rt, t.create, `modèle « ${t.name} »`),
  };
  const old = extNoteTemplates.findIndex((x) => x.id === id);
  if (old >= 0) extNoteTemplates.splice(old, 1, tpl); else extNoteTemplates.push(tpl);
  return extTrack(rt, () => { const i = extNoteTemplates.indexOf(tpl); if (i >= 0) extNoteTemplates.splice(i, 1); });
}
