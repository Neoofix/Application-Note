"use strict";
/* ================== Lecteur : tout fichier s'ouvre dans Notes, avec un deuxième onglet ==================
   1. `openAny(chemin)` : l'éditeur d'abord ; ce qu'il ne sait pas ouvrir va au lecteur (`fileOpen`) : PDF,
      image, son, vidéo, police, archive, LibreOffice, epub, ancien PowerPoint, texte trop long, et pour tout
      le reste les octets du fichier. Rust (lecteur.rs) reconnaît le fichier à son contenu.
   2. Deuxième onglet, collé au premier : la mise en forme d'un côté, le texte seul de l'autre.
      - note mise en forme (Markdown, .txt, Word, Excel, PowerPoint, RTF) → « Texte », modifiable ;
      - page HTML, image SVG, tableau CSV (texte dans l'éditeur) → « Aperçu » / « Tableau » (modifiable) ;
      - fichier du lecteur → « Texte » (lecture seule : un PDF ne se réécrit pas).
      Changer l'un met l'autre à jour tout seul (`pairDirty`, `NotePair.push`), fichier changé ailleurs compris
      (`lectWatch`). « Côte à côte » montre les deux.
   La note reste la seule vérité : le deuxième onglet n'enregistre rien lui-même, il modifie l'éditeur.
   Jamais pour une note verrouillée. Fichiers ouverts : `notes.fichiers` ; réglage : `notes.onglets.paires`. */

/* ---------- calcul pur : lignes de texte <-> blocs d'un document (Word, Excel, PowerPoint, RTF) ---------- */

const pairText = (runs) => (runs || []).map((r) => r.text).join("");
/** Une ligne par paragraphe, une par rangée de tableau (cases séparées par une tabulation). */
function pairLines(blocks) {
  const out = [];
  (blocks || []).forEach((b, i) => {
    if (b.kind === "table") (b.rows || []).forEach((r, row) => out.push({ t: r.map((c) => pairText(c).replace(/[\n\t]/g, " ")).join("\t"), i, row }));
    else out.push({ t: pairText(b.runs).replace(/\n/g, " "), i, lock: !!b.lock || b.kind === "img" });
  });
  return out;
}
/** Nouveau texte d'une suite de morceaux : ce qui n'a pas changé garde sa mise en forme. */
function pairRuns(runs, text) {
  const old = pairText(runs), max = Math.min(old.length, text.length);
  let s = 0, e = 0;
  while (s < max && old[s] === text[s]) s++;
  while (e < max - s && old[old.length - 1 - e] === text[text.length - 1 - e]) e++;
  const cut = (a, b) => {
    const out = [];
    let at = 0;
    for (const r of runs || []) {
      const t = r.text.slice(Math.max(0, a - at), Math.max(0, b - at));
      if (t) out.push({ ...r, text: t });
      at += r.text.length;
    }
    return out;
  };
  const before = cut(0, s), after = cut(old.length - e, old.length), add = text.slice(s, text.length - e);
  if (add) {
    const last = before.at(-1), base = last || after[0] || (runs || [])[0];
    if (last) last.text += add;
    else before.push({ ...(base || {}), text: add });
  }
  return [...before, ...after];
}
/** Correspondance des lignes : [ancienne ou -1, nouvelle ou -1], dans l'ordre. */
function pairAlign(a, b) {
  let s = 0, e = 0;
  const max = Math.min(a.length, b.length);
  while (s < max && a[s] === b[s]) s++;
  while (e < max - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const out = [];
  for (let k = 0; k < s; k++) out.push([k, k]);
  const A = a.slice(s, a.length - e), B = b.slice(s, b.length - e), marks = [];
  if (A.length * B.length <= 4e6 && A.length && B.length) {
    // plus longue suite de lignes identiques
    const w = B.length + 1, L = new Uint32Array((A.length + 1) * w);
    for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    for (let i = 0, j = 0; i < A.length && j < B.length;) { if (A[i] === B[j]) marks.push([i++, j++]); else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++; else j++; }
  }
  marks.push([A.length, B.length]);
  let i = 0, j = 0;
  for (const [x, y] of marks) {
    while (i < x && j < y) out.push([s + i++, s + j++]); // modifiée
    while (i < x) out.push([s + i++, -1]);
    while (j < y) out.push([-1, s + j++]);
    if (x < A.length) out.push([s + i++, s + j++]);
  }
  for (let k = e; k > 0; k--) out.push([a.length - k, b.length - k]);
  return out;
}
/** Blocs d'un document après une modification de son texte. Ce qui ne s'écrit pas en texte (image, champ…) reste. */
function pairBlocks(blocks, text) {
  const old = pairLines(blocks), lines = text.split("\n"), copy = JSON.parse(JSON.stringify(blocks || []));
  const gone = new Set(), after = new Map(), rows = new Map();
  let last = null; // ligne d'avant, pour la place et la mise en forme d'une nouvelle ligne
  const put = (map, k, v) => { if (!map.has(k)) map.set(k, []); map.get(k).push(v); };
  const cells = (row, t) => {
    const parts = t.split("\t");
    if (parts.length > row.length) parts.splice(row.length - 1, Infinity, parts.slice(row.length - 1).join(" "));
    return row.map((c, k) => pairRuns(c, parts[k] ?? ""));
  };
  for (const [x, y] of pairAlign(old.map((l) => l.t), lines)) {
    const o = old[x], b = o && copy[o.i];
    if (o && y >= 0) {
      if (o.t !== lines[y] && !o.lock) { if (o.row != null) b.rows[o.row] = cells(b.rows[o.row], lines[y]); else b.runs = pairRuns(b.runs, lines[y]); }
      last = o;
    } else if (o) {
      if (o.row != null) b.rows[o.row] = b.rows[o.row].map(() => []); // une rangée se vide, elle ne disparaît pas
      else if (!o.lock) gone.add(o.i);
    } else if (last && last.row != null && lines[y].includes("\t")) {
      put(rows, `${last.i}:${last.row}`, lines[y]);
    } else {
      const near = last && copy[last.i], like = near && near.kind !== "table" && near.kind !== "img" && !near.lock ? near : null;
      const r = like && like.runs && like.runs.at(-1);
      put(after, last ? last.i : -1, { kind: like ? like.kind : "p", align: like ? like.align : "left", runs: lines[y] ? [{ ...(r || { b: false, i: false, u: false }), link: undefined, text: lines[y] }] : [] });
    }
  }
  const out = [...(after.get(-1) || [])];
  copy.forEach((b, i) => {
    if (b.kind === "table") b.rows = b.rows.flatMap((r, k) => [r, ...(rows.get(`${i}:${k}`) || []).map((t) => cells(r.map(() => []), t))]);
    if (!gone.has(i)) out.push(b);
    out.push(...(after.get(i) || []));
  });
  return out;
}
/** `mine` : ce que j'ai tapé à partir de `base` ; `now` : le texte actuel, qui a pu changer ailleurs. Les deux changements réunis. */
function pairMerge(base, mine, now) {
  if (now === base) return mine;
  if (mine === base || mine === now) return now;
  const edit = (a, b) => { let s = 0, e = 0; const m = Math.min(a.length, b.length); while (s < m && a[s] === b[s]) s++; while (e < m - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++; return { s, e: a.length - e, t: b.slice(s, b.length - e) }; };
  const x = edit(base, mine), y = edit(base, now);
  if (x.e <= y.s) return now.slice(0, x.s) + x.t + now.slice(x.e);
  if (x.s >= y.e) { const d = y.t.length - (y.e - y.s); return now.slice(0, x.s + d) + x.t + now.slice(x.e + d); }
  return mine; // au même endroit : ce qui est tapé ici
}
/** Tableau d'un fichier CSV : séparateur, et rangées de cases { t, s, e } (place dans le texte). */
function csvRead(text) {
  const first = text.slice(0, 20000);
  let sep = ",", best = 0;
  for (const c of [";", ",", "\t", "|"]) {
    let q = false, n = 0;
    for (const x of first) { if (x === '"') q = !q; else if (x === c && !q) n++; }
    if (n > best) { best = n; sep = c; }
  }
  const rows = [[]];
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (;;) {
    const s = i;
    let t = "";
    if (text[i] === '"') {
      for (i++; i < text.length; i++) { if (text[i] === '"') { if (text[i + 1] === '"') i++; else { i++; break; } } t += text[i]; }
      while (i < text.length && text[i] !== sep && text[i] !== "\n") t += text[i++];
    } else { while (i < text.length && text[i] !== sep && text[i] !== "\n") i++; t = text.slice(s, i); }
    rows.at(-1).push({ t, s, e: i });
    if (i >= text.length) break;
    if (text[i++] === "\n") { if (i >= text.length) break; rows.push([]); }
  }
  return { sep, rows };
}
const csvCell = (t, sep) => (/["\n\r]/.test(t) || t.includes(sep) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);
/* ---------- fin du calcul ---------- */

Object.assign(ICONS, {
  textOnly: '<path d="M4 6h16M4 10h16M4 14h16M4 18h9"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
});
const LECT_KEY = "notes.fichiers", PAIR_KEY = "notes.onglets.paires";
const lect = { files: [], pairs: new Map(), hidden: new Set(), self: 0, side: null, timer: 0 };
const pairsOn = () => localStorage.getItem(PAIR_KEY) !== "0";
const lectErr = (e) => String((e && e.message) || e);
const lectSize = (n) => humanSize(n);

/* ---------- le texte seul (comme dans le Bloc-notes) ---------- */

/** { el, ta, get, set } ; `actions` : [[icône, libellé, fonction]] ; `onInput` : sinon, lecture seule. */
function textPane({ label, onInput, actions = [] }) {
  const box = document.createElement("div");
  box.className = "lect-text";
  box.innerHTML = `<div class="lect-bar"><span class="lect-info"></span><span class="lect-sp"></span><input type="search" class="lect-find" placeholder="Rechercher…" aria-label="Rechercher dans le texte"></div><textarea class="lect-ta" spellcheck="false" aria-label="${esc(label)}"></textarea>`;
  const ta = box.querySelector("textarea"), info = box.querySelector(".lect-info"), find = box.querySelector(".lect-find"), bar = box.querySelector(".lect-bar");
  ta.readOnly = !onInput;
  const copy = ["copy", "Tout copier", () => navigator.clipboard.writeText(ta.value).then(() => toast("Texte copié", "ok")).catch(() => toast("Impossible de copier.", "error"))];
  for (const [icon, tip, fn] of [copy, ...actions]) bar.append(lectBtn(icon, tip, fn));
  if (onInput) ta.addEventListener("input", onInput);
  const next = (dir) => {
    const q = fold(find.value), t = fold(ta.value);
    if (!q) return;
    // « fold » peut changer la longueur d'un texte rare : la place vaut alors à peu près
    let at = dir > 0 ? t.indexOf(q, ta.selectionEnd) : t.lastIndexOf(q, ta.selectionStart - 1);
    if (at < 0) at = dir > 0 ? t.indexOf(q) : t.lastIndexOf(q);
    find.classList.toggle("none", at < 0);
    if (at < 0) return;
    ta.setSelectionRange(at, at + find.value.length);
    const line = ta.value.slice(0, at).split("\n").length, h = parseFloat(getComputedStyle(ta).lineHeight) || 20;
    ta.scrollTop = Math.max(0, line * h - ta.clientHeight / 2);
  };
  find.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); next(e.shiftKey ? -1 : 1); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); find.value = ""; ta.focus(); } });
  box.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") { e.preventDefault(); e.stopPropagation(); find.focus(); find.select(); } }, true);
  return {
    el: box, ta, info,
    get: () => ta.value,
    /** Remplace seulement ce qui change : curseur et défilement restent. */
    set(text) {
      const old = ta.value;
      if (old === text) return;
      const m = Math.min(old.length, text.length), top = ta.scrollTop;
      let s = 0, e = 0;
      while (s < m && old.charCodeAt(s) === text.charCodeAt(s)) s++;
      while (e < m - s && old.charCodeAt(old.length - 1 - e) === text.charCodeAt(text.length - 1 - e)) e++;
      ta.setRangeText(text.slice(s, text.length - e), s, old.length - e, "preserve");
      ta.scrollTop = top;
    },
  };
}
function lectBtn(icon, tip, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "mini-btn";
  b.dataset.tip = tip;
  b.setAttribute("aria-label", tip);
  b.innerHTML = svg(icon);
  b.addEventListener("click", fn);
  return b;
}
/** Nouvelle note à partir d'un contenu en lecture seule. */
async function lectToNote(title, blocks) {
  try {
    await flush();
    let n = await invoke("create_note", { ext: null });
    if (!n.md && blocks.some((b) => /^md:/.test(b.src || ""))) n = await invoke("set_note_md", { id: n.id, on: true });
    Object.assign(n, { title, blocks });
    await invoke("update_note", { id: n.id, title, blocks });
    upsert(n);
    if (state.settings.tab !== "notes") setTab("notes");
    el.search.value = "";
    renderList();
    await selectNote(n.id);
  } catch (e) { toast(lectErr(e), "error"); }
}

/* ================== deuxième onglet d'une note ================== */

const PAIR_NAMES = { text: ["Texte", "textOnly", "Le même contenu en texte brut, comme dans le Bloc-notes"], html: ["Aperçu", "eye", "La page, avec sa mise en forme"], svg: ["Aperçu", "eye", "L'image"], table: ["Tableau", "table", "Le fichier en tableau"] };
/** Ce que montre le deuxième onglet de cette note, ou null. */
function pairKind(n) {
  if (!pairsOn() || !n || !n.path || n.sealed) return null;
  const e = noteExt(n);
  if (isPlainNote(n)) return extEditorFor(n) ? null : /^x?html?$/.test(e) ? "html" : e === "svg" ? "svg" : /^(csv|tsv)$/.test(e) ? "table" : null;
  if (officeKind(n) || isMdNote(n)) return "text";
  // un .txt tout simple est déjà du texte
  return (n.blocks || []).some((b) => b.kind !== "p" || (b.align && b.align !== "left") || (b.runs || []).some((r) => r.b || r.i || r.u || r.color || r.size || r.font || r.link)) ? "text" : null;
}

class NotePair {
  constructor(n, kind) {
    this.id = n.id;
    this.kind = kind;
    this.base = null; // texte au dernier échange avec l'éditeur
    this.seq = 0;
    const [name, icon] = PAIR_NAMES[kind];
    this.view = { title: name, icon, pair: this, open: true, render: () => {}, onShow: () => this.front(), onHide: () => {} };
  }
  get note() { return state.notes.find((n) => n.id === this.id); }
  /** L'éditeur montre cette note. */
  get live() { return state.activeId === this.id && !el.sheet.hidden; }
  get seen() { return extViews.shown === this.view || lect.side === this; }
  build() {
    if (this.pane) return this.pane;
    const side = ["columns", "Côte à côte avec la mise en forme", () => this.beside()];
    if (this.kind === "text") {
      const ro = !!this.note?.readonly;
      const p = this.text = textPane({ label: "Texte brut", onInput: ro ? null : () => { clearTimeout(this.timer); this.waiting = true; this.timer = setTimeout(() => this.push(), 260); }, actions: [side] });
      p.info.textContent = ro ? "Lecture seule" : "";
      p.ta.addEventListener("blur", () => { if (!this.waiting) this.pull(); });
      this.pane = p.el;
    } else {
      this.pane = document.createElement("div");
      this.pane.className = "lect-prev " + this.kind;
      this.pane.innerHTML = '<div class="lect-bar"><span class="lect-info"></span><span class="lect-sp"></span></div><div class="lect-page"></div>';
      const bar = this.pane.firstChild;
      if (this.kind === "html") bar.append(lectBtn("external", "Ouvrir la vraie page dans le navigateur", () => runCode()));
      bar.append(lectBtn(side[0], "Côte à côte avec le code", side[2]));
      this.page = this.pane.lastChild;
    }
    return this.pane;
  }
  /** À la place de l'éditeur. */
  front() {
    if (lect.side === this) duoClose();
    this.view.el.replaceChildren(this.build());
    this.pull();
    if (this.text) this.text.ta.focus({ preventScroll: true });
  }
  /** À côté de l'éditeur : les deux se suivent sous les yeux. */
  beside() {
    viewHide();
    duoOpen({ title: PAIR_NAMES[this.kind][0], icon: PAIR_NAMES[this.kind][1], el: this.build(), onClose: () => { if (lect.side === this) lect.side = null; tabsRender(); } });
    lect.side = this;
    this.pull();
    tabsRender();
  }
  async open() {
    if (!this.live) await selectNote(this.id);
    if (!this.live) return;
    lect.hidden.delete(this.id);
    viewShow(this.view);
  }
  close() {
    lect.hidden.add(this.id);
    if (extViews.shown === this.view) viewHide();
    if (lect.side === this) duoClose();
    tabsRender();
  }
  /** Texte d'une note : celui de l'éditeur s'il la montre. */
  async read() {
    const n = this.note;
    if (!n) return null;
    const blocks = this.live ? domToBlocks(el.editor) : n.blocks || [];
    if (officeKind(n)) return pairLines(blocks).map((l) => l.t).join("\n");
    return (await invoke("blocks_to_text", { blocks, md: isMdNote(n) })).replace(/\r\n/g, "\n");
  }
  /** L'éditeur a changé : ce côté suit. */
  async pull() {
    if (!this.pane || !this.seen) { this.stale = true; return; }
    this.stale = false;
    if (this.kind !== "text") { this.draw(); return; }
    if (this.waiting) return; // ce qui est tapé ici part d'abord
    const seq = ++this.seq, t = await this.read().catch((e) => { toast(lectErr(e), "error"); return null; });
    if (t == null || seq !== this.seq || this.waiting) return;
    this.base = t;
    this.text.set(t);
  }
  /** Ce qui a été tapé ici va dans l'éditeur, qui l'enregistre. */
  push() {
    clearTimeout(this.timer);
    if (!this.waiting) return this.pushing || null;
    return (this.pushing = (this.pushing || Promise.resolve()).then(() => this.pushNow()).finally(() => { this.pushing = null; }));
  }
  async pushNow() {
    const n = this.note;
    if (!n || !this.live || n.readonly || n.sealed) { this.waiting = false; return; }
    const mine = this.text.get(), base = this.base ?? mine;
    try {
      const now = await this.read(), text = pairMerge(base, mine, now);
      const blocks = officeKind(n) ? pairBlocks(domToBlocks(el.editor), text) : await invoke("text_to_blocks", { text, md: isMdNote(n) });
      // l'éditeur a encore changé pendant ce temps : on recommence
      if (!this.live) return;
      if (await this.read() !== now) { await this.pushNow(); return; }
      if (text !== now) pairApply(n, blocks);
      if (this.text.get() === mine) { this.waiting = false; this.text.set(text); } else { clearTimeout(this.timer); this.timer = setTimeout(() => this.push(), 200); }
      this.base = text;
    } catch (e) { this.waiting = false; toast(lectErr(e), "error"); }
  }
  /* ---------- aperçus ---------- */
  async draw() {
    const text = this.live && !el.codeHost.hidden ? code.getText() : blocksText(this.note?.blocks), info = this.pane.querySelector(".lect-info");
    if (this.kind === "svg") {
      const img = this.page.querySelector("img") || this.page.appendChild(document.createElement("img"));
      img.alt = "Aperçu de l'image";
      img.onerror = () => { info.textContent = "Ce code ne donne pas une image complète pour l'instant."; };
      img.onload = () => { info.textContent = ""; };
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
    } else if (this.kind === "html") {
      const seq = ++this.seq, doc = await pairHtml(text, parentOf(this.note?.path || ""));
      if (seq !== this.seq) return;
      const old = this.page.querySelector("iframe"), f = document.createElement("iframe");
      // ni script, ni réseau, ni accès à Notes ; `allow-same-origin` : pour garder le défilement (aucun script ne peut s'en servir)
      f.setAttribute("sandbox", "allow-same-origin");
      f.title = "Aperçu de la page";
      const y = old?.contentWindow?.scrollY || 0;
      f.addEventListener("load", () => { old?.remove(); f.classList.add("on"); try { f.contentWindow.scrollTo(0, y); f.contentDocument.addEventListener("click", (e) => { if (e.target.closest("a")) e.preventDefault(); }); } catch { /* pas grave */ } });
      f.srcdoc = doc;
      this.page.append(f);
      info.textContent = /<script/i.test(text) ? "Les scripts ne marchent que dans le navigateur" : "";
    } else this.table(text, info);
  }
  table(text, info) {
    const box = this.page, a = document.activeElement, focus = box.contains(a) && a.dataset.r ? [a.dataset.r, a.dataset.c] : null;
    if (focus && this.typing) { this.csv = csvRead(text); return; } // c'est ma case qui vient de changer le texte
    const d = this.csv = csvRead(text), max = this.max ||= 1000, w = Math.max(...d.rows.slice(0, max).map((r) => r.length)), ro = !!this.note?.readonly, top = box.scrollTop, left = box.scrollLeft;
    const t = document.createElement("table");
    d.rows.slice(0, max).forEach((r, i) => {
      const tr = t.insertRow();
      const num = document.createElement("th");
      num.textContent = i + 1;
      tr.append(num);
      for (let c = 0; c < w; c++) {
        const td = document.createElement(i ? "td" : "th");
        if (r[c]) { td.textContent = r[c].t; if (!ro) { td.contentEditable = "plaintext-only"; td.dataset.r = i; td.dataset.c = c; } }
        tr.append(td);
      }
    });
    box.replaceChildren(t);
    if (d.rows.length > max) { const b = document.createElement("button"); b.className = "btn"; b.textContent = `Voir la suite (${(d.rows.length - max).toLocaleString("fr-FR")} lignes)`; b.addEventListener("click", () => { this.max += 2000; this.draw(); }); box.append(b); }
    box.scrollTo(left, top);
    info.textContent = `${d.rows.length.toLocaleString("fr-FR")} ligne${d.rows.length > 1 ? "s" : ""}, ${w} colonne${w > 1 ? "s" : ""}`;
    if (focus) box.querySelector(`[data-r="${focus[0]}"][data-c="${focus[1]}"]`)?.focus();
    if (this.bound) return;
    this.bound = true;
    box.addEventListener("input", (e) => {
      const td = e.target.closest("[data-r]"), cell = td && this.csv.rows[+td.dataset.r]?.[+td.dataset.c];
      if (!cell || !this.live) return;
      const raw = csvCell(td.textContent.replace(/\u00a0/g, " "), this.csv.sep);
      this.typing = true;
      lect.self++;
      try { code.patch([{ s: cell.s, e: cell.e, t: raw }], null); markDirty(); } finally { lect.self--; }
      this.csv = csvRead(code.getText());
      this.typing = false;
    });
    box.addEventListener("keydown", (e) => {
      const td = e.target.closest("[data-r]");
      if (!td || e.key !== "Enter") return;
      e.preventDefault();
      box.querySelector(`[data-r="${+td.dataset.r + (e.shiftKey ? -1 : 1)}"][data-c="${td.dataset.c}"]`)?.focus();
    });
  }
}
/** Page HTML prête à montrer : ses feuilles de style et images d'à côté dedans, rien d'Internet, aucun script. */
async function pairHtml(text, dir) {
  const d = new DOMParser().parseFromString(text, "text/html"), sep = dir.includes("\\") ? "\\" : "/";
  const local = (u) => (u && !/^([a-z][a-z0-9+.-]*:|\/\/|#|\/)/i.test(u) ? dir + sep + decodeURIComponent(u.split(/[?#]/)[0]).replace(/\//g, sep) : null);
  d.querySelectorAll("script, base, meta[http-equiv], object, embed, iframe").forEach((x) => x.remove());
  const jobs = [];
  for (const l of d.querySelectorAll('link[rel~="stylesheet"]')) {
    const p = local(l.getAttribute("href"));
    if (p) jobs.push(invoke("fs_read_text", { path: p }).then((css) => { const s = d.createElement("style"); s.textContent = css; l.replaceWith(s); }).catch(() => {}));
  }
  for (const i of [...d.querySelectorAll("img[src]")].slice(0, 100)) {
    const p = local(i.getAttribute("src"));
    if (p) jobs.push(lectBlob(p, 8 << 20).then((b) => lectDataUrl(b)).then((u) => { i.src = u; }).catch(() => {}));
  }
  await Promise.all(jobs);
  const m = d.createElement("meta");
  m.httpEquiv = "Content-Security-Policy";
  m.content = "default-src 'none'; img-src data:; media-src data:; font-src data:; style-src 'unsafe-inline'";
  d.head.prepend(m);
  return "<!doctype html>" + d.documentElement.outerHTML;
}
/** Nouveau contenu dans l'éditeur, comme si on l'y avait tapé (enregistré, et envoyé si on écrit à deux). */
function pairApply(n, blocks) {
  lect.self++;
  try {
    if (typeof rdCloseAll === "function") rdCloseAll();
    if (typeof selectImage === "function") selectImage(null);
    el.editor.replaceChildren(blocksToDom(blocks));
    const last = el.editor.lastElementChild;
    if (!last || last.tagName === "TABLE" || last.classList.contains("img-block")) el.editor.appendChild(emptyLine());
    state.lastRange = null;
    checkEmpty();
    if (typeof rdChanged === "function") rdChanged();
    updateTableBar();
    markDirty();
  } finally { lect.self--; }
}
/** L'éditeur vient de changer (frappe, autre personne, fichier relu) : le deuxième onglet suit. */
function pairDirty() {
  if (lect.self) return;
  for (const p of [extViews.shown?.pair, lect.side]) {
    if (!p || p.timerPull) continue;
    p.timerPull = setTimeout(() => { p.timerPull = 0; p.pull(); }, 200);
  }
}
const pairOf = (n, kind) => { let p = lect.pairs.get(n.id); if (!p || p.kind !== kind) { p = new NotePair(n, kind); lect.pairs.set(n.id, p); } return p; };
tabsPair = (n) => {
  const kind = n && !lect.hidden.has(n.id) && pairKind(n);
  if (!kind) return null;
  const on = extViews.shown?.pair?.id === n.id, near = n.id === state.activeId && !el.sheet.hidden;
  const [name, icon, tip] = PAIR_NAMES[kind];
  return { name, icon, tip, cls: "tab-pair" + (near ? "" : " far"), on, open: () => pairOf(n, kind).open(), close: () => pairOf(n, kind).close() };
};
/** Tableau CSV : montré en tableau d'abord. */
function pairFirst(n) { if (pairKind(n) === "table") pairOf(n, "table").open(); }
/** Passe de la mise en forme au texte, et retour (Ctrl+Alt+T). */
function pairToggle() {
  const v = extViews.shown;
  if (v && v.pair) { viewLeave(); return; }
  if (v && v.file) { v.file.toggle(); return; }
  const n = active(), kind = !el.sheet.hidden && pairKind(n);
  if (!kind) { toast(pairsOn() ? "Cette note n'a qu'une façon de s'afficher." : "Le deuxième onglet est désactivé (Paramètres › Apparence).", "info"); return; }
  pairOf(n, kind).open();
}
{
  const dirty = markDirty, render = renderNote, save = flush, forget = forgetSealed;
  // eslint-disable-next-line no-func-assign
  markDirty = function (...a) { const r = dirty.apply(this, a); pairDirty(); return r; };
  // eslint-disable-next-line no-func-assign
  renderNote = function (n, ...a) {
    const r = render.call(this, n, ...a), s = lect.side;
    // le volet suit la note affichée
    if (s && s.id !== n.id) { const k = pairKind(n); if (k) { s.waiting = false; pairOf(n, k).beside(); } else duoClose(); }
    pairDirty();
    return r;
  };
  // ce qui vient d'être tapé dans le deuxième onglet part avant tout enregistrement
  // eslint-disable-next-line no-func-assign
  flush = function (...a) {
    const p = [extViews.shown?.pair, lect.side].find((x) => x && x.waiting);
    return p ? Promise.resolve(p.push()).then(() => save.apply(this, a)) : save.apply(this, a);
  };
  // eslint-disable-next-line no-func-assign
  forgetSealed = function (id) {
    const p = lect.pairs.get(id);
    if (p) { p.waiting = false; p.close(); p.pane?.replaceChildren(); lect.pairs.delete(id); lect.hidden.delete(id); }
    return forget.call(this, id);
  };
}
code.el.addEventListener("input", () => pairDirty());

/* ================== fichiers du lecteur ================== */

async function lectBlob(path, max = 1 << 30, mime = "", step = null) {
  const i = await invoke("file_info", { path });
  if (i.size > max) throw new Error(`Ce fichier est trop lourd pour être montré ici (${lectSize(i.size)}).`);
  const parts = [], N = 8 << 20;
  for (let at = 0; at < i.size; at += N) { parts.push(await invoke("file_part", { path, at, len: N })); if (step) step(Math.min(1, (at + N) / i.size)); }
  return new Blob(parts, { type: mime || i.mime });
}
const lectDataUrl = (b) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });
const LECT_ICONS = { pdf: "fileText", image: "image", audio: "play", video: "play", font: "textOnly", archive: "box", doc: "fileText", text: "textOnly", binary: "box" };

/** Ouvre un fichier : dans l'éditeur si c'est une note, un document ou du texte, sinon dans le lecteur. */
async function openAny(path, fromDialog = false) {
  let n;
  try { n = await invoke("open_path_cmd", { path }); } catch (e) { return fileOpen(path, { why: String(e) }); }
  await receiveNote(n, fromDialog);
  pairFirst(n);
  return true;
}
/** Ouvre un fichier dans le lecteur. `why` : ce qui a empêché l'éditeur de l'ouvrir ; `page` d'un PDF. */
async function fileOpen(path, { page, why = "" } = {}) {
  let info;
  try { info = await invoke("file_info", { path }); } catch (e) { toast(lectErr(e), "error"); return false; }
  await flush();
  let f = lect.files.find((x) => normPath(x.path) === normPath(path));
  if (!f) { f = new FileTab(info, why); lect.files.push(f); f.enter(); lectSave(); }
  viewShow(f.view);
  if (page) f.goTo(page);
  return true;
}
function lectSave() { try { localStorage.setItem(LECT_KEY, JSON.stringify(lect.files.map((f) => f.path).slice(-30))); } catch { /* pas grave */ } }
/** Au lancement : onglets de la dernière fois, puis le fichier donné à Notes. */
async function lectRestore(file) {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(LECT_KEY) || "[]"); } catch { /* rien */ }
  for (const path of Array.isArray(list) ? list : []) {
    if (typeof path !== "string" || (inAnyProject({ path }) && !inProject({ path }))) continue;
    const info = await invoke("file_info", { path }).catch(() => null);
    if (info && !lect.files.some((x) => normPath(x.path) === normPath(path))) { const f = new FileTab(info, ""); lect.files.push(f); f.enter(); }
  }
  tabsRender();
  if (file) fileOpen(file);
}

class FileTab {
  constructor(info, why) {
    this.info = info;
    this.path = info.path;
    this.why = why;
    const tip = info.path, icon = LECT_ICONS[info.kind];
    this.view = { file: this, title: info.name, icon, tooltip: tip, cls: "", open: true, render: (box) => this.build(box), onShow: () => this.shown(), onHide: () => {}, close: () => this.close() };
    this.hasText = ["pdf", "doc", "binary"].includes(info.kind) || (info.kind === "image" && isWin);
    if (this.hasText) this.text = { file: this, title: "Texte", icon: "textOnly", tooltip: `Le texte seul de ${info.name}`, get cls() { return "tab-pair" + (extViews.shown?.file === this.file ? "" : " far"); }, open: pairsOn(), render: (box) => { box.append(this.textPane().el); }, onShow: () => this.readText(), onHide: () => {}, close: () => viewClose(this.text) };
  }
  enter() { extViews.list.push(this.view, ...(this.text ? [this.text] : [])); this.view.cls = this.text ? "paired" : ""; tabsRender(); }
  toggle() {
    if (!this.text) { toast("Ce fichier n'a pas de texte.", "info"); return; }
    viewShow(extViews.shown === this.text ? this.view : this.text);
  }
  close() {
    const here = [this.view, this.text].includes(extViews.shown);
    this.view.open = false;
    if (this.text) this.text.open = false;
    if (here) viewHide();
    this.free();
    this.view.el?.remove();
    this.text?.el?.remove();
    extViews.list = extViews.list.filter((v) => v.file !== this);
    lect.files = lect.files.filter((f) => f !== this);
    lectSave();
    tabsRender();
  }
  free() {
    this.dead = true;
    this.pdf?.close();
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
  }
  /* ---------- la page ---------- */
  build(box) {
    box.classList.add("lect");
    box.innerHTML = `<div class="lect-bar"><span class="lect-own"></span><span class="lect-info"></span><span class="lect-sp"></span></div><div class="lect-split"><div class="lect-body" tabindex="0"></div></div>`;
    this.box = box;
    this.bar = box.querySelector(".lect-bar");
    this.own = box.querySelector(".lect-own");
    this.body = box.querySelector(".lect-body");
    this.note = box.querySelector(".lect-info");
    if (this.text) this.bar.append(lectBtn("columns", "Côte à côte avec le texte", () => this.beside()));
    this.bar.append(lectBtn("external", "Ouvrir avec l'application de l'ordinateur", () => this.outside()), lectBtn("folderOpen", "Afficher dans le dossier", () => invoke("show_in_folder", { path: this.path }).catch((e) => toast(lectErr(e), "error"))));
    this.fill();
  }
  say(t) { this.note.textContent = t; }
  message(t, more = null) {
    const d = document.createElement("div");
    d.className = "lect-msg";
    const p = document.createElement("p");
    p.textContent = t;
    d.append(p);
    if (more) d.append(more);
    this.body.replaceChildren(d);
  }
  outButton() { const b = document.createElement("button"); b.className = "btn"; b.textContent = "Ouvrir avec l'application de l'ordinateur"; b.addEventListener("click", () => this.outside()); return b; }
  async outside() {
    if (PROGRAM_EXT.test(this.info.ext)) {
      const r = await modal({ title: `Lancer « ${this.info.name} » ?`, text: "Ce fichier est un programme. Ne le lance que si tu sais d'où il vient.", actions: [{ label: "Annuler", kind: "ghost", value: false, primary: true }, { label: "Lancer", kind: "danger", value: true }] });
      if (!r.value) return;
    }
    invoke("open_external", { path: this.path }).catch((e) => toast(lectErr(e), "error"));
  }
  async fill() {
    const turn = (this.turn = (this.turn || 0) + 1), i = this.info, live = () => turn === this.turn && !this.dead;
    this.body.className = `lect-body k-${i.kind}`;
    this.own.replaceChildren();
    this.say(lectSize(i.size));
    try {
      if (i.kind === "pdf") { const p = await this.openPdf(); if (live()) { p.attach(this); this.say(lectSize(i.size)); } } else if (i.kind === "text") await this.text_(live); else await this[i.kind](live);
    } catch (e) { if (live()) { console.warn(e); this.message(/password/i.test(lectErr(e)) ? "Ce PDF est protégé par un mot de passe." : lectErr(e), this.outButton()); } }
  }
  shown() { this.body.focus({ preventScroll: true }); if (this.stale) this.reload(); if (this.pdf) this.pdf.fit(); }
  goTo(page) { this.page = page; this.pdf?.goTo(page); }
  /** Le fichier a changé (ou vient de changer de contenu) : tout est relu, à la même place. */
  reload(info = this.info) {
    this.info = info;
    this.textDone = null;
    if (!this.box) return;
    if (extViews.shown?.file !== this) { this.stale = true; return; }
    this.stale = false;
    this.fill();
    if (extViews.shown === this.text || this.split) this.readText();
  }

  /* ---------- le texte seul ---------- */
  textPane() {
    if (this.tp) return this.tp;
    this.tp = textPane({ label: `Texte de ${this.info.name}` });
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn"; b.textContent = "En faire une note";
    b.dataset.tip = "Une note avec ce texte, que tu peux modifier";
    b.addEventListener("click", async () => { await this.readText(); lectToNote(this.info.name.replace(/\.[^.]+$/, ""), this.blocks || textToBlocks(this.tp.get())); });
    this.tp.el.querySelector(".lect-bar").append(b);
    return this.tp;
  }
  beside() {
    this.split = !this.split;
    const s = this.box.querySelector(".lect-split");
    s.classList.toggle("two", this.split);
    if (this.split) { s.append(this.textPane().el); this.readText(); } else this.textBack();
    if (this.pdf) setTimeout(() => this.pdf.fit(), 30);
  }
  /** Le texte n'est qu'à un endroit à la fois : à côté, ou dans son onglet. */
  textBack() { if (this.text.el) this.text.el.append(this.textPane().el); else this.textPane().el.remove(); }
  readText() {
    const p = this.textPane();
    if (extViews.shown === this.text && p.el.parentNode !== this.text.el) { this.split = false; this.box?.querySelector(".lect-split").classList.remove("two"); this.text.el.append(p.el); }
    return (this.textDone ||= this.findText(p).catch((e) => { p.info.textContent = lectErr(e); this.textDone = null; }));
  }
  async findText(p) {
    const k = this.info.kind;
    p.info.textContent = "Lecture du texte…";
    let text = "", say = "Lecture seule";
    if (k === "pdf") {
      const pdf = await this.openPdf();
      text = await pdf.allText((t, n) => { p.set(t); p.info.textContent = `Lecture du texte… page ${n} sur ${pdf.doc.numPages}`; });
      if (text.replace(/—.*—|\s/g, "").length < 15 * Math.min(3, pdf.doc.numPages)) {
        // pages scannées : des images, sans texte dedans
        if (isWin) { text = await pdf.readPictures((t, n) => { p.set(t); p.info.textContent = `Lecture des images par Windows… page ${n} sur ${pdf.doc.numPages}`; }); say = "Texte lu dans les images : il peut y avoir des erreurs"; } else say = "Ce PDF est fait d'images : il n'y a pas de texte dedans";
      }
    } else if (k === "doc") { await this.loadDoc(); text = blocksText(this.blocks); } else if (k === "image") { const r = await invoke("ocr_read", { source: { kind: "file", path: this.path }, lang: null }); text = r.text; say = text.trim() ? "Texte lu dans l'image : il peut y avoir des erreurs" : "Aucun texte dans cette image"; } else { const r = await invoke("file_strings", { path: this.path }); text = r.text; say = r.cut ? "Le début du texte trouvé dans ce fichier" : "Le texte trouvé dans ce fichier"; }
    p.set(text);
    p.info.textContent = say;
  }

  /* ---------- une sorte de fichier, une façon de le montrer ---------- */
  async openPdf() {
    if (this.pdf && !this.pdf.old(this.info)) return this.pdf.ready;
    const keep = this.pdf?.place();
    this.pdf?.close();
    const pdf = (this.pdf = new PdfPages(this.info, this.body));
    pdf.start = this.page || keep || 1;
    pdf.ready = pdf.load().then(() => pdf);
    return pdf.ready;
  }
  async image(live) {
    const url = await this.blobUrl(live);
    if (!url) return;
    const img = new Image();
    img.alt = this.info.name;
    img.onload = () => { if (live()) this.say(`${img.naturalWidth} × ${img.naturalHeight} · ${lectSize(this.info.size)}`); };
    img.onerror = () => { if (live()) this.message(`Ce format d'image (.${this.info.ext}) ne s'affiche pas sur cet ordinateur.`, this.outButton()); };
    // clic : taille réelle, puis de nouveau en entier
    img.addEventListener("click", () => this.body.classList.toggle("full"));
    img.src = url;
    this.body.replaceChildren(img);
  }
  async media(live, tag) {
    const url = await this.blobUrl(live);
    if (!url) return;
    const m = document.createElement(tag);
    m.controls = true;
    m.src = url;
    m.addEventListener("error", () => { if (live()) this.message(`Ce format (.${this.info.ext}) ne se lit pas dans Notes.`, this.outButton()); });
    this.body.replaceChildren(m);
  }
  audio(live) { return this.media(live, "audio"); }
  video(live) { return this.media(live, "video"); }
  async blobUrl(live) {
    this.message("Ouverture…");
    const b = await lectBlob(this.path, 700 << 20, this.info.mime, (x) => { if (live()) this.say(x < 1 ? `Ouverture… ${Math.round(x * 100)} %` : lectSize(this.info.size)); });
    if (!live()) return null;
    if (this.url) URL.revokeObjectURL(this.url);
    return (this.url = URL.createObjectURL(b));
  }
  async font(live) {
    const f = new FontFace("lecteur-police", await (await lectBlob(this.path, 50 << 20)).arrayBuffer());
    await f.load();
    if (!live()) return;
    document.fonts.add(f);
    this.body.innerHTML = `<div class="lect-font">${[64, 36, 24, 16].map((s) => `<p style="font-size:${s}px">Voix ambiguë d'un cœur qui préfère les jattes de kiwis</p>`).join("")}<p style="font-size:24px">ABCDEFGHIJKLMNOPQRSTUVWXYZ<br>abcdefghijklmnopqrstuvwxyz<br>0123456789 &amp; @ € ! ? ( ) « »</p></div>`;
  }
  async archive(live) {
    const a = await invoke("file_archive", { path: this.path });
    if (!live()) return;
    const files = a.files.filter((f) => !f.dir), t = document.createElement("table");
    t.className = "lect-list";
    for (const f of files) { const r = t.insertRow(); r.insertCell().textContent = f.name; r.insertCell().textContent = lectSize(f.size); }
    this.say(`${a.total.toLocaleString("fr-FR")} élément${a.total > 1 ? "s" : ""} · ${lectSize(this.info.size)}`);
    this.body.replaceChildren(t);
  }
  async loadDoc() { if (!this.blocks || this.docAt !== this.info.modified) { this.blocks = await invoke("file_document", { path: this.path }); this.docAt = this.info.modified; } }
  async doc(live) {
    this.message("Ouverture…");
    await this.loadDoc();
    if (!live()) return;
    const art = document.createElement("article"), ed = document.createElement("div");
    art.className = "sheet duo-note";
    ed.className = "editor";
    ed.append(blocksToDom(this.blocks));
    art.append(ed);
    this.body.replaceChildren(art);
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn"; b.textContent = "En faire une note";
    b.dataset.tip = "Une copie que tu peux modifier : Notes ne sait pas réécrire ce format";
    b.addEventListener("click", () => lectToNote(this.info.name.replace(/\.[^.]+$/, ""), this.blocks));
    this.own.replaceChildren(b);
  }
  /** Texte trop long pour l'éditeur : par morceaux, en lecture seule. */
  async text_(live) {
    const N = 2 << 20, pre = document.createElement("pre"), more = document.createElement("button");
    more.className = "btn";
    let at = 0, dec = new TextDecoder("utf-8", { fatal: true });
    const next = async () => {
      const b = await invoke("file_part", { path: this.path, at, len: N });
      if (!live()) return;
      let t;
      try { t = dec.decode(b, { stream: true }); } catch { dec = new TextDecoder("windows-1252"); t = dec.decode(b, { stream: true }); }
      pre.append(t);
      at += b.byteLength;
      more.hidden = !b.byteLength || at >= this.info.size;
      more.textContent = `Voir la suite (${Math.round((at / Math.max(1, this.info.size)) * 100)} % affiché)`;
    };
    more.addEventListener("click", () => next().catch((e) => toast(lectErr(e), "error")));
    this.body.replaceChildren(pre, more);
    await next();
    this.say(`${lectSize(this.info.size)} · trop long pour l'éditeur : lecture seule`);
  }
  /** Fichier inconnu : ses octets, comme dans un éditeur hexadécimal. */
  async binary(live) {
    const why = /pas un fichier texte|lecteur de Notes|^$/.test(this.why) ? "" : this.why, p = document.createElement("p"), pre = document.createElement("pre"), more = document.createElement("button");
    p.textContent = why ? `${why}. Voici ses octets ; l'onglet « Texte » montre le texte qu'il contient.` : "Notes ne connaît pas ce type de fichier. Voici ses octets ; l'onglet « Texte » montre le texte qu'il contient.";
    more.className = "btn";
    let at = 0;
    const next = async () => {
      const b = new Uint8Array(await invoke("file_part", { path: this.path, at, len: 32768 }));
      if (!live()) return;
      const lines = [];
      for (let i = 0; i < b.length; i += 16) {
        const r = b.subarray(i, i + 16);
        lines.push((at + i).toString(16).padStart(8, "0") + "  " + [...r].map((x) => x.toString(16).padStart(2, "0")).join(" ").padEnd(49) + [...r].map((x) => (x > 31 && x < 127 ? String.fromCharCode(x) : "·")).join(""));
      }
      pre.append(lines.join("\n") + "\n");
      at += b.length;
      more.hidden = at >= this.info.size;
      more.textContent = "Voir la suite";
    };
    more.addEventListener("click", () => next().catch((e) => toast(lectErr(e), "error")));
    this.body.replaceChildren(p, pre, more);
    await next();
  }
}
/* ---------- PDF (PDF.js, livré avec Notes) ---------- */

/** Pages d'un PDF dans `box` ; seules celles proches de l'écran sont dessinées. */
class PdfPages {
  constructor(info, box) { this.info = info; this.box = box; this.pages = []; this.zoom = 0; this.cur = 1; }
  old(i) { return i.modified !== this.info.modified || i.size !== this.info.size; }
  async load() {
    const [{ lib, options }, blob] = [await (extLibWait.pdfjs ||= extLibs.pdfjs()), await lectBlob(this.info.path, 300 << 20)];
    this.lib = lib;
    const t = (this.task = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), ...options }));
    t.onPassword = async (next, reason) => {
      const r = await modal({ title: this.info.name, html: `<h3>PDF protégé</h3><p>${reason === 2 ? "Ce n'est pas le bon mot de passe." : "Ce PDF demande un mot de passe."}</p><label class="field"><span>Mot de passe</span><input type="password" class="input" autocomplete="off"></label>`, focus: "input", actions: [{ label: "Annuler", kind: "ghost", value: null }, { label: "Ouvrir", kind: "primary", value: "ok", primary: true }], build: (d) => { this.pw = d.querySelector("input"); } });
      if (r.value) next(this.pw.value); else t.destroy();
    };
    try { this.doc = await t.promise; } catch (e) { throw new Error(t.destroyed || /destroy/i.test(lectErr(e)) ? "Ce PDF est protégé par un mot de passe." : "Ce PDF est abîmé : il ne peut pas être affiché."); }
    const v = (await this.doc.getPage(1)).getViewport({ scale: 1 });
    this.pages = Array.from({ length: this.doc.numPages }, (_, i) => ({ n: i + 1, w: v.width, h: v.height, el: Object.assign(document.createElement("div"), { className: "lect-pdf-page" }) }));
  }
  attach(file) {
    this.bar(file);
    this.box.replaceChildren(...this.pages.map((p) => p.el));
    if (this.ac) return this.fit();
    this.ac = new AbortController();
    const o = { signal: this.ac.signal, passive: true };
    this.box.addEventListener("scroll", () => { this.raf ||= requestAnimationFrame(() => { this.raf = 0; this.look(); }); }, o);
    this.box.addEventListener("wheel", (e) => { if (e.ctrlKey) { e.preventDefault(); e.stopPropagation(); this.scale(e.deltaY < 0 ? 1.1 : 1 / 1.1); } }, { signal: this.ac.signal });
    this.size = new ResizeObserver(() => { clearTimeout(this.tSize); this.tSize = setTimeout(() => this.fit(), 120); });
    this.size.observe(this.box);
    this.fit();
    this.goTo(this.start);
  }
  bar(file) {
    const num = document.createElement("input"), tot = document.createElement("span");
    num.className = "lect-num"; num.inputMode = "numeric"; num.setAttribute("aria-label", "Page");
    tot.className = "lect-info";
    tot.textContent = `sur ${this.doc.numPages}`;
    num.addEventListener("change", () => this.goTo(parseInt(num.value, 10) || this.cur));
    this.num = num;
    const find = Object.assign(document.createElement("input"), { type: "search", className: "lect-find", placeholder: "Rechercher…" });
    find.setAttribute("aria-label", "Rechercher dans le PDF");
    find.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); this.find(find, e.shiftKey ? -1 : 1); } });
    const annot = extViewers.some((x) => x.extensions.includes("pdf")) ? [lectBtn("edit", "Écrire dessus, entourer, signer (Côte à côte)", () => { viewHide(); extView(this.info.path, { page: this.cur }); })] : [];
    file.own.replaceChildren(lectBtn("chevronLeft", "Page d'avant", () => this.goTo(this.cur - 1)), num, tot, lectBtn("chevronRight", "Page suivante", () => this.goTo(this.cur + 1)),
      lectBtn("minus", "Réduire (Ctrl+molette)", () => this.scale(1 / 1.2)), lectBtn("plus", "Agrandir (Ctrl+molette)", () => this.scale(1.2)), lectBtn("columnsFit", "À la largeur", () => { this.zoom = 0; this.fit(); }), ...annot, find);
  }
  get ratio() { return this.zoom || Math.min(1.9, Math.max(0.2, (this.box.clientWidth - 40) / Math.max(1, this.pages[0]?.w || 600))); }
  place() { const p = this.pages[this.cur - 1]; return p && p.el.offsetHeight ? this.cur + Math.max(0, (this.box.scrollTop - p.el.offsetTop) / p.el.offsetHeight) : this.cur; }
  fit() {
    if (!this.pages.length || !this.box.clientWidth) return;
    const at = this.place(), e = this.ratio;
    for (const p of this.pages) Object.assign(p.el.style, { width: `${Math.floor(p.w * e)}px`, height: `${Math.floor(p.h * e)}px` });
    this.goTo(at);
  }
  scale(k) { this.zoom = Math.max(0.25, Math.min(5, this.ratio * k)); this.fit(); }
  /** `n` : page, avec sa partie décimale (3,5 = au milieu de la page 3). */
  goTo(n) {
    const p = this.pages[Math.max(1, Math.min(this.pages.length, Math.floor(n || 1))) - 1];
    if (!p) return;
    this.box.scrollTop = p.el.offsetTop - (n % 1 ? 0 : 12) + (n % 1) * p.el.offsetHeight;
    this.look();
  }
  look() {
    const y = this.box.scrollTop, h = this.box.clientHeight, near = [];
    if (!h || !this.pages.length) return;
    for (const p of this.pages) {
      const a = p.el.offsetTop, b = a + p.el.offsetHeight;
      if (a <= y + h * 0.4) this.cur = p.n;
      if (b > y - h && a < y + 2 * h) near.push(p); else if (p.seen) this.wipe(p);
    }
    if (this.num && document.activeElement !== this.num) this.num.value = this.cur;
    near.sort((a, b) => Math.abs(a.n - this.cur) - Math.abs(b.n - this.cur));
    this.paint(near);
  }
  wipe(p) { p.job?.cancel(); const c = p.el.querySelector("canvas"); if (c) c.width = c.height = 0; p.el.replaceChildren(); p.seen = p.job = null; }
  async paint(list) {
    const turn = (this.turn = (this.turn || 0) + 1);
    for (const p of list) {
      const key = this.ratio.toFixed(3);
      if (p.seen === key) continue;
      try { await this.draw(p, key); } catch (e) { if (!/Cancelled|Abort/.test(e?.name || "") && !this.dead) console.warn("PDF", p.n, e); }
      if (this.dead || turn !== this.turn) return;
    }
  }
  async draw(p, key) {
    p.seen = key;
    const page = (p.page ||= await this.doc.getPage(p.n)), one = page.getViewport({ scale: 1 });
    if (this.dead || p.seen !== key) return;
    if (Math.abs(one.width - p.w) > 1 || Math.abs(one.height - p.h) > 1) {
      const at = this.place();
      p.w = one.width; p.h = one.height;
      Object.assign(p.el.style, { width: `${Math.floor(p.w * this.ratio)}px`, height: `${Math.floor(p.h * this.ratio)}px` });
      if (p.n < this.cur) this.goTo(at);
    }
    const vp = page.getViewport({ scale: this.ratio }), dpr = Math.min(devicePixelRatio || 1, Math.sqrt(16e6 / Math.max(1, vp.width * vp.height))), c = document.createElement("canvas");
    c.width = Math.floor(vp.width * dpr); c.height = Math.floor(vp.height * dpr);
    p.job?.cancel();
    p.job = page.render({ canvas: c, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
    await p.job.promise;
    if (this.dead || p.seen !== key) { c.width = 0; return; }
    // texte par-dessus, transparent : on peut le sélectionner et le copier
    const t = document.createElement("div");
    t.className = "lect-pdf-text";
    t.style.setProperty("--total-scale-factor", this.ratio);
    t.style.setProperty("--scale-factor", this.ratio);
    await new this.lib.TextLayer({ textContentSource: await page.getTextContent(), container: t, viewport: vp }).render();
    if (this.dead || p.seen !== key) return;
    p.el.replaceChildren(c, t);
    this.links(p, page, vp).catch(() => {});
  }
  async links(p, page, vp) {
    for (const a of (await page.getAnnotations()).filter((x) => x.subtype === "Link" && (x.url || x.dest))) {
      const [x1, y1] = vp.convertToViewportPoint(a.rect[0], a.rect[1]), [x2, y2] = vp.convertToViewportPoint(a.rect[2], a.rect[3]), n = document.createElement("a");
      n.href = "#";
      n.dataset.tip = a.url || "Aller à la page";
      n.setAttribute("aria-label", n.dataset.tip);
      n.style.cssText = `left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.abs(x2 - x1)}px;height:${Math.abs(y2 - y1)}px`;
      n.addEventListener("click", async (e) => {
        e.preventDefault();
        if (a.url) { if (/^(https?|mailto):/i.test(a.url)) invoke("open_url", { url: a.url }).catch((x) => toast(lectErr(x), "error")); return; }
        const d = typeof a.dest === "string" ? await this.doc.getDestination(a.dest) : a.dest;
        if (d && d[0]) this.goTo((typeof d[0] === "object" ? await this.doc.getPageIndex(d[0]) : d[0]) + 1);
      });
      p.el.append(n);
    }
  }
  async pageText(n) {
    this.texts ||= new Map();
    if (!this.texts.has(n)) {
      let t = "";
      for (const i of (await (await this.doc.getPage(n)).getTextContent()).items) if (i.str !== undefined) t += i.str + (i.hasEOL ? "\n" : "");
      this.texts.set(n, t.replace(/[ \t]+\n/g, "\n").trimEnd());
    }
    return this.texts.get(n);
  }
  /** Tout le texte, page par page. */
  async allText(step) { return this.each((n) => this.pageText(n), step); }
  async each(get, step) {
    const N = this.doc.numPages, out = [];
    for (let n = 1; n <= N && !this.dead; n++) {
      out.push((N > 1 ? `—————  Page ${n}  —————\n` : "") + await get(n));
      if (n % 15 === 0) step(out.join("\n\n"), n);
    }
    return out.join("\n\n");
  }
  /** Pages scannées : lues par Windows (rien n'est envoyé). */
  async readPictures(step) {
    return this.each(async (n) => {
      const page = await this.doc.getPage(n), vp = page.getViewport({ scale: 2 }), c = document.createElement("canvas");
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvas: c, viewport: vp }).promise;
      const r = await invoke("ocr_read", { source: { kind: "data", data: c.toDataURL("image/png") }, lang: null });
      c.width = 0;
      return r.text;
    }, step);
  }
  /** Page suivante (ou d'avant) qui contient ces mots, puis les mots eux-mêmes sélectionnés. */
  async find(input, dir) {
    const q = fold(input.value.trim());
    if (!q) return;
    const N = this.doc.numPages, same = this.hit && this.hit.q === q;
    for (let k = 0; k <= N; k++) {
      const n = ((((same ? this.hit.n : this.cur) - 1 + dir * k) % N) + N) % N + 1, t = fold(await this.pageText(n));
      let at = -1;
      if (same && k === 0) at = dir > 0 ? t.indexOf(q, this.hit.at + 1) : this.hit.at ? t.lastIndexOf(q, this.hit.at - 1) : -1;
      else at = dir > 0 ? t.indexOf(q) : t.lastIndexOf(q);
      if (at < 0) continue;
      this.hit = { q, n, at };
      input.classList.remove("none");
      const order = t.slice(0, at).split(q).length - 1;
      if (this.cur !== n) this.goTo(n);
      for (let i = 0; i < 40 && !this.pages[n - 1].el.querySelector(".lect-pdf-text"); i++) await new Promise((r) => setTimeout(r, 50));
      this.mark(this.pages[n - 1].el, q, order);
      return;
    }
    input.classList.add("none");
  }
  mark(box, q, order) {
    const spans = [...box.querySelectorAll(".lect-pdf-text span")].filter((s) => s.firstChild?.nodeType === 3);
    let k = 0;
    for (const s of spans) {
      for (let at = fold(s.textContent).indexOf(q); at >= 0; at = fold(s.textContent).indexOf(q, at + 1)) {
        if (k++ !== order) continue;
        const r = document.createRange();
        r.setStart(s.firstChild, Math.min(at, s.firstChild.length));
        r.setEnd(s.firstChild, Math.min(at + q.length, s.firstChild.length));
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        const y = r.getBoundingClientRect().top - this.box.getBoundingClientRect().top;
        if (y < 40 || y > this.box.clientHeight - 60) this.box.scrollTop += y - this.box.clientHeight / 3;
        return;
      }
    }
  }
  close() {
    this.dead = true;
    this.ac?.abort();
    this.size?.disconnect();
    this.pages.forEach((p) => this.wipe(p));
    this.task?.destroy();
  }
}
ICONS.columnsFit ||= '<path d="M3 5v14M21 5v14M7 12h10M10 9l-3 3 3 3M14 9l3 3-3 3"/>';
ICONS.chevronLeft ||= '<path d="m15 6-6 6 6 6"/>';

/* ---------- fichier changé par un autre programme ---------- */
async function lectWatch() {
  const f = extViews.shown?.file;
  if (!f || document.hidden || f.busy || f.dead) return;
  f.busy = true;
  try {
    const i = await invoke("file_info", { path: f.path });
    if (f.away) { f.away = false; f.reload(i); } else if (i.modified !== f.info.modified || i.size !== f.info.size) f.reload(i);
  } catch { if (!f.away && f.box) { f.away = true; f.say("Ce fichier n'est plus là (déplacé, renommé ou supprimé)"); } } finally { f.busy = false; }
}
setInterval(lectWatch, 2000);
// projet fermé : ses fichiers aussi
{
  const sync = tabsSync;
  // eslint-disable-next-line no-func-assign
  tabsSync = function (...a) {
    for (const f of [...lect.files]) if (inAnyProject({ path: f.path }) && !inProject({ path: f.path })) f.close();
    return sync.apply(this, a);
  };
}

/* ---------- clavier, palette, réglage ---------- */
window.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey || e.repeat || e.code !== "KeyT" || e.getModifierState?.("AltGraph") || document.querySelector(".backdrop, .tour")) return;
  e.preventDefault();
  e.stopPropagation();
  pairToggle();
}, true);
SHORTCUTS.push(["Ctrl + Alt + T", "Passer de la mise en forme au texte brut"]);
BUILTIN_COMMANDS.push(["texte-brut", "Passer de la mise en forme au texte brut (Ctrl+Alt+T)", pairToggle], ["ouvrir-fichier", "Ouvrir un fichier (PDF, image, Word, tout…)", () => openFile()]);
function pairsSetEnabled(on) {
  localStorage.setItem(PAIR_KEY, on ? "1" : "0");
  lect.hidden.clear();
  if (!on) { if (extViews.shown?.pair) viewHide(); if (lect.side) duoClose(); }
  for (const f of lect.files) if (f.text) { f.text.open = on; if (!on && extViews.shown === f.text) viewShow(f.view); }
  tabsRender();
}
