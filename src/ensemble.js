"use strict";
/* ================== Écrire à deux dans la même note, en direct ==================
   Le texte commun est tenu par Rust (src-tauri/src/ensemble.rs). Ici, quand la note affichée est écrite à
   deux, on lui envoie les lignes qui ont changé dans l'éditeur (`ensSync`, quelle que soit la façon dont
   elles ont changé : tout passe par un MutationObserver) et on refait seulement les lignes qu'il renvoie
   (`ensTake`), sans toucher au curseur, à la sélection ni au défilement.

   `ens.sent` = ce que Rust sait de la page : une chaîne JSON par bloc (ou le texte, éditeur de code).
   Une réponse n'est affichée que si rien n'a été tapé entre-temps ; sinon elle est oubliée et Rust
   recalcule la suivante (`ack`). Ctrl+Z est tenu par Rust aussi : il n'annule que ce qu'on a écrit soi-même.
   Les curseurs des autres sont dessinés à part (`.ens-caret`), jamais dans la note. */

Object.assign(ICONS, {
  duo: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8"/>',
});

const ens = {
  list: new Map(),       // séances en cours : note -> { role, people, cut }
  note: null,            // note affichée et branchée
  plain: false,          // éditeur de code
  sent: [], title: "",   // dernier état envoyé
  units: [],             // [{ node, n }] : enfants de l'éditeur et leur nombre de blocs
  of: new WeakMap(),     // élément -> ses blocs (JSON), tant qu'il n'a pas changé
  ack: 0, caret: "", woken: false,
  busy: null, again: false, steps: [],
  composing: false, mouse: 0, // sélection à la souris commencée à
  others: [],            // [personne, place du curseur]
  timer: 0, at: 0, dirtySince: 0,
};
const ENS_EMPTY = JSON.stringify({ kind: "p", align: "left", runs: [] });
const ENS_COLORS = ["#e8a33d", "#4dabf7", "#f06595", "#51cf66", "#9775fa", "#ff8787", "#22b8cf", "#a9a34f"];

/* ---------- lire la page ---------- */

const ensObs = new MutationObserver((list) => { ensStale(list); ensSoon(); });
/** Lignes changées : leurs blocs seront relus. */
function ensStale(list) {
  for (const m of list) {
    let x = m.target;
    if (x === el.editor) continue;
    if (/^[UO]L$/.test(x.tagName || "") && m.type === "attributes") for (const li of x.children) ens.of.delete(li);
    for (; x && x !== el.editor; x = x.parentNode) ens.of.delete(x);
  }
}
/** Blocs d'un enfant de l'éditeur (`nodes` : lui seul, ou une suite de morceaux de texte sans ligne à eux). */
const ensBlocks = (nodes) => domToBlocks({ childNodes: nodes }).map((b) => JSON.stringify(b));
/** Une liste, élément par élément : dans une longue liste, seul celui qui change est relu. */
function ensListBlocks(list) {
  const kids = [...list.childNodes];
  if (kids.some((k) => k.tagName !== "LI")) return ensBlocks([list]);
  const shell = { nodeType: 1, tagName: list.tagName, classList: list.classList, style: list.style, getAttribute: (a) => list.getAttribute(a), childNodes: null };
  return kids.flatMap((li) => {
    let b = ens.of.get(li);
    if (!b) { shell.childNodes = [li]; b = ensBlocks([shell]); ens.of.set(li, b); }
    return b;
  });
}
/** Tous les blocs de l'éditeur. */
function ensRead() {
  ensStale(ensObs.takeRecords());
  const out = [], units = [];
  const alone = (n) => n.nodeType === 1 && (BLOCK_TAGS.has(n.tagName) || /^(UL|OL|TABLE)$/.test(n.tagName) || n.classList.contains("img-block"));
  for (let n = el.editor.firstChild; n; n = n.nextSibling) {
    let b;
    if (alone(n)) {
      b = ens.of.get(n);
      if (!b) { b = /^[UO]L$/.test(n.tagName) ? ensListBlocks(n) : ensBlocks([n]); ens.of.set(n, b); }
      units.push({ node: n, n: b.length });
    } else {
      const run = [n];
      while (n.nextSibling && !alone(n.nextSibling)) run.push(n = n.nextSibling);
      b = ensBlocks(run);
      units.push({ node: run[0], last: n, n: b.length });
    }
    for (const x of b) out.push(x);
  }
  ens.units = units;
  return out.length ? out : [ENS_EMPTY];
}
const ensNow = () => (ens.plain ? code.getText() : ensRead());
/** Même contenu ? */
function ensSame(a, b) {
  if (typeof a === "string" || typeof b === "string") return a === b;
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
/** De `a` à `b` : { at, del, blocks } en blocs, ou null. */
function ensDiff(a, b) {
  if (ensSame(a, b)) return null;
  if (typeof b === "string") {
    const max = Math.min(a.length, b.length);
    let s = 0, e = 0;
    while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
    while (e < max - s && a.charCodeAt(a.length - 1 - e) === b.charCodeAt(b.length - 1 - e)) e++;
    // lignes entières
    const from = s ? b.lastIndexOf("\n", s - 1) + 1 : 0, count = (t) => t.split("\n").length;
    const stop = (t) => { const i = t.indexOf("\n", t.length - e); return i < 0 ? t.length : i; };
    return { at: count(b.slice(0, from)) - 1, del: count(a.slice(from, stop(a))), blocks: b.slice(from, stop(b)).split("\n").map((t) => ({ kind: "p", align: "left", runs: t ? [{ text: t, b: false, i: false, u: false }] : [] })) };
  }
  const max = Math.min(a.length, b.length);
  let s = 0, e = 0;
  while (s < max && a[s] === b[s]) s++;
  while (e < max - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { at: s, del: a.length - s - e, blocks: b.slice(s, b.length - e).map((x) => JSON.parse(x)) };
}

/* ---------- places dans le texte ---------- */

const ensClean = (t) => t.replace(/\u200b/g, "");
/** Point de l'éditeur -> { b (bloc), r, c (cellule), o (caractère) }. */
function ensSpot(node, off) {
  if (node === el.editor) {
    const kid = node.childNodes[Math.min(off, node.childNodes.length - 1)];
    if (!kid) return { b: 0, o: 0 };
    [node, off] = off >= node.childNodes.length ? [kid, kid.nodeType === 3 ? kid.data.length : kid.childNodes.length] : [kid, 0];
  }
  let top = node;
  while (top.parentNode !== el.editor) top = top.parentNode;
  let b = 0, unit = null;
  for (const u of ens.units) {
    if (u.node === top || (u.last && u.node.compareDocumentPosition(top) & 4 && !(u.last.compareDocumentPosition(top) & 4))) { unit = u; break; }
    b += u.n;
  }
  if (!unit) return { b: 0, o: 0 };
  const e = elOf(node), cell = top.tagName === "TABLE" ? e.closest("td, th") : null, li = /^[UO]L$/.test(top.tagName) ? e.closest("li") : null;
  let leaf = cell || li || top;
  if (li) for (const x of top.children) { if (x === li) break; b += (ens.of.get(x) || [0]).length; }
  const r = document.createRange();
  if (unit.last) r.setStartBefore(unit.node); else r.setStart(leaf, 0);
  try { r.setEnd(node, off); } catch { return { b, o: 0 }; }
  if (cell) return { b, r: cell.parentElement.rowIndex, c: cell.cellIndex, o: ensClean(r.toString()).length };
  if (unit.n < 2 || li) return { b, o: ensClean(r.toString()).length };
  // plusieurs lignes dans un même élément
  const box = document.createElement("div");
  box.append(r.cloneContents());
  box.querySelectorAll("br").forEach((x) => x.replaceWith("\n"));
  const parts = ensClean(box.textContent).split("\n");
  return { b: b + parts.length - 1, o: parts.at(-1).length };
}
/** L'inverse : [nœud, décalage, ligne], ou null. */
function ensPlace(s) {
  let b = s.b, unit = null;
  for (const u of ens.units) { if (b < u.n) { unit = u; break; } b -= u.n; }
  if (!unit) return null;
  let leaf = unit.node, skip = b;
  if (leaf.tagName === "TABLE") { const row = leaf.rows[s.r || 0]; leaf = (row && row.cells[s.c || 0]) || leaf; skip = 0; }
  else if (/^[UO]L$/.test(leaf.tagName)) {
    for (const li of leaf.children) { const n = (ens.of.get(li) || [0]).length; if (skip < n) { leaf = li; break; } skip -= n; }
  } else if (leaf.nodeType === 1 && leaf.classList.contains("img-block")) return [el.editor, [...el.editor.childNodes].indexOf(leaf), leaf];
  const walk = document.createTreeWalker(unit.last ? el.editor : leaf, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  if (unit.last) walk.currentNode = unit.node;
  let left = s.o, last = null;
  for (let t = unit.last || leaf.nodeType === 3 ? unit.node : walk.nextNode(); t; t = walk.nextNode()) {
    if (t.tagName === "BR") { if (skip-- <= 0) break; continue; }
    if (t.nodeType !== 3 || skip > 0) continue;
    for (let i = 0; i <= t.data.length; i++) {
      if (left === 0 && t.data[i] !== "\u200b") return [t, i, leaf];
      if (i < t.data.length && t.data[i] !== "\u200b") left--;
    }
    last = [t, t.data.length, leaf];
  }
  return last || [leaf, 0, leaf];
}
/** Sélection de l'utilisateur : [départ, curseur], ou null. */
function ensCaret() {
  const a = document.activeElement;
  if (a === el.title) { const x = [a.selectionStart, a.selectionEnd]; if (a.selectionDirection === "backward") x.reverse(); return x.map((o) => ({ b: -1, o })); }
  if (ens.plain) {
    if (a !== code.el) return null;
    const v = code.getText(), at = (p) => { const l = v.lastIndexOf("\n", p - 1) + 1; let b = 0; for (let i = v.indexOf("\n"); i >= 0 && i < p; i = v.indexOf("\n", i + 1)) b++; return { b, o: p - l }; };
    const x = [a.selectionStart, a.selectionEnd];
    if (a.selectionDirection === "backward") x.reverse();
    return x.map(at);
  }
  const s = getSelection();
  if (!s.rangeCount || !el.editor.contains(s.anchorNode) || !el.editor.contains(s.focusNode)) return null;
  return [ensSpot(s.anchorNode, s.anchorOffset), ensSpot(s.focusNode, s.focusOffset)];
}

/* ---------- refaire des lignes ---------- */

/** Remplace `del` blocs à partir de `at` par `blocks`, en ne refaisant que les éléments touchés. */
function ensPatch({ at, del, blocks }) {
  const U = ens.units, tag = (u) => (u && /^[UO]L$/.test(u.node.tagName || "") ? u.node.tagName : null);
  const kind = blocks.length && blocks.every((b) => b.kind === blocks[0].kind) && /^[uo]l$/.test(blocks[0].kind) ? blocks[0].kind.toUpperCase() : null;
  let i = 0, pos = 0;
  while (i < U.length && pos + U[i].n <= at) pos += U[i++].n;
  if (!del && at === pos && kind && tag(U[i - 1]) === kind) pos -= U[--i].n; // à la suite d'une liste
  let j = i, end = pos;
  while (j < U.length && end < at + del) end += U[j++].n;
  if (!del && i === j && i < U.length && (at > pos || (kind && tag(U[i]) === kind))) end += U[j++].n;
  // dans une seule liste : ses éléments
  const list = U[i] && U[i].node;
  if (j === i + 1 && tag(U[i]) && (tag(U[i]) === kind || !blocks.length) && U[i].n - del + blocks.length > 0 && list.childNodes.length === U[i].n) {
    const old = [...list.children].slice(at - pos, at - pos + del), next = list.children[at - pos + del] || null;
    old.forEach(ensGone);
    if (blocks.length) for (const li of [...ensFrag(blocks).firstChild.children]) list.insertBefore(li, next);
    return;
  }
  const back = (a, b) => ens.sent.slice(a, b).map((x) => JSON.parse(x));
  let all = [...back(pos, at), ...blocks, ...back(at + del, end)];
  // listes voisines du même genre : réunies, comme à l'ouverture de la note
  const same = (b, u) => b && u && tag(u) && b.kind.toUpperCase() === tag(u);
  if (all.length ? same(all[0], U[i - 1]) : tag(U[i - 1]) && tag(U[i - 1]) === tag(U[j])) { i--; all = [...back(pos - U[i].n, pos), ...all]; }
  if (same(all.at(-1), U[j])) { all = [...all, ...back(end, end + U[j].n)]; j++; }
  const next = U[j] ? U[j].node : null;
  for (const u of U.slice(i, j)) {
    if (!u.last) { ensGone(u.node); continue; }
    for (let x = u.node, stop = u.last; x;) { const n = x.nextSibling; x.remove(); if (x === stop) break; x = n; }
  }
  if (all.length) el.editor.insertBefore(ensFrag(all, !next), next);
}
function ensFrag(blocks, atEnd) {
  const f = blocksToDom(blocks);
  if (!atEnd && /^(table|img)$/.test(blocks.at(-1).kind) && f.lastChild !== f.firstChild) f.lastChild.remove(); // ligne ajoutée seulement à la fin d'une note
  return f;
}
function ensGone(node) {
  // schéma ou formule affiché à cette place (rendus.js)
  if (typeof rdClose === "function") for (const x of [node, ...(node.querySelectorAll ? node.querySelectorAll("li, td, th") : [])]) { const u = rd.of.get(x); if (u) rdClose(u.els[0]); }
  if (typeof imgSel !== "undefined" && imgSel === node) selectImage(null);
  node.remove();
}

/** Première ligne visible (ou celle du curseur) : elle ne bougera pas à l'écran. */
function ensAnchor() {
  const page = el.page.getBoundingClientRect(), sel = getSelection();
  const cur = sel.rangeCount && inEditor(sel.focusNode) && document.activeElement === el.editor ? blockOf(sel.focusNode) : null;
  const seen = (x) => { const r = x.getBoundingClientRect(); return r.bottom > page.top && r.top < page.bottom ? r.top : null; };
  if (cur && cur.nodeType === 1 && seen(cur) != null) return cur;
  if (el.page.scrollTop < 4) return null;
  // recherche par moitiés : les lignes sont dans l'ordre
  const kids = el.editor.children;
  let a = 0, b = kids.length - 1;
  while (a < b) { const m = (a + b) >> 1; if (kids[m].getBoundingClientRect().bottom > page.top) b = m; else a = m + 1; }
  return kids[a] || null;
}

/** Affiche une réponse de Rust. */
function ensApply(r) {
  const n = active();
  if (r.title != null && r.title !== el.title.value) {
    el.title.value = ens.title = r.title;
    if (document.activeElement === el.title && r.caret && r.caret[1].b < 0) el.title.setSelectionRange(Math.min(r.caret[0].o, r.caret[1].o), Math.max(r.caret[0].o, r.caret[1].o));
    n.title = r.title;
    updateCard(n.id);
    if (typeof tabsSchedule === "function") tabsSchedule();
  }
  const spots = r.caret && r.caret[1].b >= 0 && r.caret[0].b >= 0 ? r.caret : null;
  if (ens.plain) {
    if (!r.edits.length && !r.step) return;
    const v = ens.sent, starts = [0];
    for (let i = v.indexOf("\n"); i >= 0; i = v.indexOf("\n", i + 1)) starts.push(i + 1);
    const list = r.edits.map(({ at, del, blocks }) => {
      // lignes entières, avec le retour à la ligne d'après (ou d'avant, à la fin)
      let s = starts[at] ?? v.length, e = at + del < starts.length ? starts[at + del] : v.length, t = blocks.map((b) => runsText(b.runs)).join("\n");
      if (at + del < starts.length) { if (blocks.length) t += "\n"; } else if (at > 0) { if (at >= starts.length) t = "\n" + t; else if (!blocks.length) s--; }
      return { s, e, t };
    }).reverse();
    const next = list.reduce((x, { s, e, t }) => x.slice(0, s) + t + x.slice(e), v);
    let sel = null;
    if (spots) { const lines = [0]; for (let i = next.indexOf("\n"); i >= 0; i = next.indexOf("\n", i + 1)) lines.push(i + 1); const p = spots.map((s) => (lines[s.b] ?? next.length) + s.o); sel = [Math.min(...p), Math.max(...p), p[1] < p[0] ? "backward" : "forward"]; }
    code.patch(list, sel);
    ens.sent = code.getText();
    renderMeta();
    return;
  }
  if (r.edits.length) {
    const sel = getSelection(), had = sel.rangeCount && inEditor(sel.anchorNode);
    const hold = ensAnchor(), y = hold ? hold.getBoundingClientRect().top : 0;
    const ends = had ? [sel.anchorNode, sel.focusNode] : [], range = state.lastRange;
    if (r.edits.length > 200) {
      const all = ens.sent.map((x) => JSON.parse(x));
      for (const { at, del, blocks } of [...r.edits].reverse()) all.splice(at, del, ...blocks);
      if (typeof rdCloseAll === "function") rdCloseAll();
      el.editor.replaceChildren(blocksToDom(all));
      ens.sent = all.map((b) => JSON.stringify(b));
    } else {
      for (const p of [...r.edits].reverse()) {
        ensPatch(p);
        ens.sent.splice(p.at, p.del, ...p.blocks.map((b) => JSON.stringify(b)));
        ensRead();
      }
    }
    const last = el.editor.lastElementChild;
    if (!last || last.tagName === "TABLE" || last.classList.contains("img-block")) el.editor.appendChild(emptyLine());
    // ce que la page en a fait (couleurs, espaces…) : pas à renvoyer. Nombre de blocs différent : la suite le dira.
    const now = ensRead();
    if (now.length === ens.sent.length) ens.sent = now;
    if (hold && hold.isConnected) el.page.scrollTop += hold.getBoundingClientRect().top - y;
    if (spots && (r.step || ends.some((x) => !x.isConnected))) ensSelect(spots, had || r.step);
    else if (range && !range.startContainer.isConnected) state.lastRange = null;
    ensAfter();
  } else if (r.step && spots) ensSelect(spots, true);
}
/** Remet la sélection (`focus` : elle était dans la note). */
function ensSelect(spots, focus) {
  const [a, b] = spots.map(ensPlace);
  if (!a || !b) return;
  if (focus) {
    if (document.activeElement !== el.editor) el.editor.focus({ preventScroll: true });
    getSelection().setBaseAndExtent(a[0], a[1], b[0], b[1]);
  }
  const r = document.createRange();
  r.setStart(b[0], b[1]);
  r.collapse(true);
  state.lastRange = r;
}
let ensAfterTimer = 0;
/** Ce que la frappe déclenche d'habitude (décor d'Obsidian, schémas, tags, recherche…). */
function ensAfter() {
  checkEmpty();
  if (typeof rdChanged === "function") rdChanged();
  clearTimeout(ensAfterTimer);
  ensAfterTimer = setTimeout(() => {
    const n = active();
    if (!n || ens.note !== n.id) return;
    if (isMdNote(n)) obsidianDecorate(el.editor); else obScheduleMarks();
    updateTableBar();
    renderStatus();
    if (!findBar.hidden) computeMatches(false);
    tasksPanelSoon();
    extTyping();
  }, 200);
}

/* ---------- échanges ---------- */

/** Échange bientôt (tout de suite si le dernier est assez vieux). */
function ensSoon(wait = 25) {
  if (ens.note == null || ens.timer) return;
  ens.timer = setTimeout(() => { ens.timer = 0; ensSync(); }, Math.max(0, wait - (Date.now() - ens.at)));
}
/** Changements de la page depuis le dernier envoi. */
function ensPush() {
  const now = ensNow(), d = ensDiff(ens.sent, now), title = el.title.value;
  const push = { ack: ens.ack, edits: d ? [d] : [], caret: ensCaret() };
  if (title !== ens.title) push.title = title;
  ens.sent = now;
  ens.title = title;
  return push;
}
async function ensSync() {
  if (ens.note == null) return;
  if (ens.busy) { ens.again = true; return; }
  if (ens.composing) return; // accent ou écriture en cours : après
  const note = ens.note, info = ens.list.get(note), n = active();
  if (!n || n.id !== note) return;
  if (customEditorShown()) { ensQuit(note); return; }
  const push = ensPush(), caret = JSON.stringify(push.caret), md = info && info.role === "host" ? !!n.md : null;
  if (ens.steps.length) push.step = ens.steps.shift();
  if (!push.edits.length && push.title == null && !push.step && !ens.woken && caret === ens.caret && md === ens.md) return;
  Object.assign(ens, { woken: false, caret, md, at: Date.now() });
  const run = ens.busy = invoke("ensemble_sync", { note, push, md, leave: false });
  let r = null, bad = false;
  try { r = await run; } catch (e) { console.error(e); bad = true; }
  if (ens.busy === run) ens.busy = null;
  if (ens.note !== note) return;
  if (bad) { ens.note = null; setTimeout(() => ensAttach(note), 800); return; }
  ensTake(r && Object.assign(r, { step: !!push.step }));
}
function ensTake(r) {
  if (!r) { ensDrop(); return; }
  ensInfo(r);
  if (ens.composing || Date.now() - ens.mouse < 8000 || el.title.value !== ens.title || !ensSame(ensNow(), ens.sent)
    || ((r.edits.length || r.step) && ens.caret && JSON.stringify(ensCaret()) !== ens.caret)) {
    // tapé ou curseur déplacé entre-temps : Rust refera sa réponse (une vieille sélection remise ferait effacer du texte)
    ens.woken = ens.again = true;
  } else {
    ens.ack = r.batch;
    const changed = r.edits.length > 0 || r.title != null;
    if (changed || r.step) {
      ensApply(r);
      if (changed) ensSave();
      ens.caret = JSON.stringify(ensCaret());
      if (!ens.plain && ens.sent.length !== ensNow().length) ens.again = true;
    }
    ens.others = r.others || [];
    ensDraw();
  }
  if (ens.again || ens.steps.length) { ens.again = false; ensSoon(ens.composing || ens.mouse ? 200 : 25); }
}
/** Lignes des autres : enregistrées comme la frappe, sans attendre une pause qui ne viendrait pas. */
function ensSave() {
  if (!state.dirty) { ens.dirtySince = Date.now(); markDirty(); }
  else if (Date.now() - ens.dirtySince > 4000) { ens.dirtySince = Date.now(); flush({ editor: false }); }
}

/** La note affichée est écrite à deux : on se branche. */
async function ensAttach(id) {
  if (ens.note === id) return;
  const ready = () => state.activeId === id && ens.note == null && ens.list.has(id) && !el.sheet.hidden;
  for (let i = 0; i < 6; i++) {
    if (!ready()) return;
    await flush();
    await ens.busy?.catch(() => {});
    if (!state.dirty) break;
  }
  const n = active();
  if (!ready()) return;
  if (customEditorShown()) { ensQuit(id); return; }
  // d'ici à la fin de cette fonction, ce qui est affiché est ce qui est enregistré
  Object.assign(ens, { note: id, plain: isPlainNote(n), title: el.title.value, ack: 0, caret: "", md: undefined, steps: [], again: false, woken: false, others: [], of: new WeakMap() });
  el.page.classList.add("ens-on");
  ensObs.takeRecords();
  if (!ens.plain) ensObs.observe(el.editor, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["style", "class", "href", "align", "color", "size", "face", "data-src", "data-lock", "data-task", "data-img", "data-width", "data-alt"] });
  ens.sent = ensNow();
  const blocks = ens.plain ? textToBlocks(ens.sent) : ens.sent.map((x) => JSON.parse(x));
  const run = ens.busy = invoke("ensemble_attach", { note: id, title: ens.title, blocks }).catch(() => null);
  const r = await run;
  if (ens.busy === run) ens.busy = null;
  if (ens.note === id) ensTake(r);
}
/** Plus de séance, ou note refermée : plus rien du contenu ici. */
function ensDrop() {
  ensObs.disconnect();
  el.page.classList.remove("ens-on");
  clearTimeout(ens.timer);
  Object.assign(ens, { note: null, sent: [], title: "", units: [], others: [], of: new WeakMap(), timer: 0, steps: [] });
  ensDraw();
  ensChip();
}
/** L'éditeur va montrer autre chose : les derniers changements partent, Rust prend la suite. */
function ensLeave() {
  const note = ens.note, push = ensPush(), before = ens.busy;
  delete push.caret;
  ensDrop();
  // après le dernier enregistrement de la note, avant toute relecture
  state.queue = state.queue.then(() => before).catch(() => {}).then(() => invoke("ensemble_sync", { note, push, md: null, leave: true })).catch(() => {});
}

const ensBaseRender = renderNote;
renderNote = function (n, ...rest) {
  const same = ens.note === n.id;
  if (ens.note != null && !same) ensLeave();
  const r = ensBaseRender.call(this, n, ...rest);
  if (same && ens.plain === isPlainNote(n)) { ens.of = new WeakMap(); ensSoon(0); } // relue (fichier changé ailleurs, format…) : ce sont des changements comme les autres
  else if (same) { ensDrop(); ensQuit(n.id); }
  else if (ens.list.has(n.id)) ensAttach(n.id);
  ensChip();
  return r;
};
const ensBaseShow = showEditor;
showEditor = function (show) {
  if (!show && ens.note != null) ensLeave();
  const r = ensBaseShow.call(this, show);
  ensChip();
  return r;
};
const ensBaseForget = forgetSealed;
forgetSealed = function (id) {
  if (ens.note === id) ensDrop();
  return ensBaseForget.call(this, id);
};
const ensBaseMd = toggleMd;
toggleMd = async function (...a) {
  const n = active(), i = n && ens.list.get(n.id);
  if (i && i.role === "guest") { toast(`C'est ${i.people[0] ? i.people[0].name : "l'autre personne"} qui choisit le format de cette note.`, "info"); return; }
  return ensBaseMd.apply(this, a);
};
el.btnMd.removeEventListener("click", ensBaseMd);
el.btnMd.addEventListener("click", () => toggleMd());

/* ---------- évènements de l'éditeur ---------- */

for (const x of [el.editor, code.el, el.title]) {
  x.addEventListener("compositionstart", () => { ens.composing = true; });
  x.addEventListener("compositionend", () => { ens.composing = false; ensSoon(); });
  x.addEventListener("input", () => ensSoon());
}
el.editor.addEventListener("pointerdown", () => { ens.mouse = Date.now(); });
window.addEventListener("pointerup", () => { if (ens.mouse) { ens.mouse = 0; ensSoon(); } }, true);
window.addEventListener("pointercancel", () => { ens.mouse = 0; }, true);
document.addEventListener("selectionchange", () => ensSoon(90));
/** Annuler / rétablir : seulement ce qu'on a écrit soi-même. */
function ensStep(kind) {
  ens.steps.push(kind);
  ensSoon(0);
}
window.addEventListener("keydown", (e) => {
  if (ens.note == null || !(e.ctrlKey || e.metaKey) || e.altKey || ![el.editor, code.el, el.title].includes(document.activeElement)) return;
  const k = e.key.toLowerCase();
  if (k !== "z" && k !== "y") return;
  e.preventDefault();
  e.stopPropagation();
  ensStep(k === "y" || e.shiftKey ? "redo" : "undo");
}, true);
document.addEventListener("beforeinput", (e) => {
  if (ens.note == null || !/^history/.test(e.inputType) || ![el.editor, code.el, el.title].includes(e.target)) return;
  e.preventDefault();
  ensStep(e.inputType === "historyRedo" ? "redo" : "undo");
}, true);

/* ---------- curseurs des autres ---------- */

const ensLayer = document.createElement("div");
ensLayer.className = "ens-layer";
ensLayer.setAttribute("aria-hidden", "true");
let ensRaf = 0;
function ensDraw() { if (!ensRaf) ensRaf = requestAnimationFrame(() => { ensRaf = 0; ensPaint(); }); }
/** Place d'un curseur à l'écran : { x, y, h } dans son calque, ou null. */
function ensBox(s) {
  if (s.b < 0) {
    const t = el.title, cs = getComputedStyle(t), box = t.getBoundingClientRect(), pen = ensPen;
    pen.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const h = parseFloat(cs.fontSize) * 1.2;
    return { x: Math.min(box.right, box.left + parseFloat(cs.paddingLeft) + pen.measureText(t.value.slice(0, s.o)).width - t.scrollLeft), y: box.top + (box.height - h) / 2, h };
  }
  const p = ensPlace(s);
  if (!p) return null;
  const r = document.createRange();
  r.setStart(p[0], p[1]);
  const on = p[2].closest && p[2].closest(".rd-on, .rd-hide, .img-block");
  const box = on ? null : r.getClientRects()[0];
  if (box) return { x: box.left, y: box.top, h: box.height };
  const line = (p[2].nodeType === 1 ? p[2] : el.editor).getBoundingClientRect(), cs = getComputedStyle(elOf(p[2]));
  return line.height ? { x: line.left + (parseFloat(cs.paddingLeft) || 0), y: line.top + (parseFloat(cs.paddingTop) || 0), h: Math.min(line.height, parseFloat(cs.lineHeight) || 22) } : null;
}
const ensPen = document.createElement("canvas").getContext("2d");
function ensPaint() {
  const info = ens.note != null ? ens.list.get(ens.note) : null, seen = new Set();
  const people = new Map((info ? info.people : []).map((p) => [p.id, p]));
  if (info && ens.others.length) {
    const v = ens.plain ? ens.sent : null;
    for (const [who, s] of ens.others) {
      const p = people.get(who);
      if (!p) continue;
      let host = ensLayer, box;
      if (ens.plain && s.b >= 0) {
        let pos = 0;
        for (let i = 0; i < s.b; i++) { const k = v.indexOf("\n", pos); if (k < 0) break; pos = k + 1; }
        box = code.at(Math.min(v.length, pos + s.o));
        host = code.layer;
      } else {
        box = ensBox(s);
        if (ensLayer.parentNode !== el.page) el.page.appendChild(ensLayer);
        const at = ensLayer.getBoundingClientRect();
        if (box) { box.x -= at.left; box.y -= at.top; }
      }
      if (!box) continue;
      seen.add(who);
      let c = ens.carets.get(who);
      if (!c) {
        c = document.createElement("div");
        c.className = "ens-caret";
        c.append(document.createElement("span"));
        ens.carets.set(who, c);
      }
      if (c.parentNode !== host) host.appendChild(c);
      if (c.firstChild.textContent !== p.name) c.firstChild.textContent = p.name;
      c.style.setProperty("--ens", ENS_COLORS[p.color % ENS_COLORS.length]);
      const place = `${s.b},${s.r},${s.c},${s.o}`;
      Object.assign(c.style, { left: `${Math.round(box.x) - 1}px`, top: `${Math.round(box.y)}px`, height: `${Math.round(box.h)}px` });
      c.classList.toggle("low", box.y < 20); // pas de place au-dessus : le nom passe dessous
      // le nom se montre quand la personne bouge, puis s'efface
      if (c.dataset.at !== place) {
        c.dataset.at = place;
        c.classList.add("live");
        clearTimeout(c.ensTimer);
        c.ensTimer = setTimeout(() => c.classList.remove("live"), 2500);
      }
    }
  }
  for (const [who, c] of ens.carets) if (!seen.has(who)) { c.remove(); ens.carets.delete(who); }
}
ens.carets = new Map();
if (typeof ResizeObserver === "function") { const o = new ResizeObserver(() => { if (ens.others.length) ensDraw(); }); o.observe(el.editor); o.observe(code.layer); o.observe(el.page); }

/* ---------- pastille ---------- */

const ensChipEl = document.createElement("span");
ensChipEl.className = "chip ens-chip";
ensChipEl.hidden = true;
ensChipEl.innerHTML = '<button type="button" class="ens-who" aria-haspopup="menu"></button><button type="button" class="ens-quit" data-tip="Quitter : chacun garde sa note" aria-label="Quitter">' + svg("x") + '</button>';
document.querySelector(".topbar .status").appendChild(ensChipEl);
const ensNames = (list) => list.map((p) => p.name).join(", ").replace(/, ([^,]*)$/, " et $1");
function ensChip() {
  const id = !el.sheet.hidden ? state.activeId : null, i = id != null ? ens.list.get(id) : null;
  // dans un projet partagé : ceux qui regardent cette note (commun.js)
  const people = i && i.team ? communHere(id) : i ? i.people : [], cut = !!i && !i.team && i.cut;
  const show = people.length > 0 || cut;
  ensChipEl.hidden = !show;
  if (!show) return;
  const who = ensChipEl.querySelector(".ens-who"), b = document.createElement("b");
  ensChipEl.classList.toggle("cut", cut);
  ensChipEl.classList.toggle("team", !!i.team);
  b.textContent = cut ? "Coupé" : ensNames(people);
  who.replaceChildren(...(cut ? [] : people.map((p) => { const d = document.createElement("i"); d.style.background = ENS_COLORS[p.color % ENS_COLORS.length]; return d; })), b);
  who.dataset.tip = cut ? "Continue d'écrire : tout se remettra ensemble au retour de la connexion" : `Vous écrivez ensemble : ${ensNames(people)}`;
}
ensChipEl.querySelector(".ens-quit").addEventListener("click", () => ensQuit(state.activeId));
ensChipEl.querySelector(".ens-who").addEventListener("click", (e) => {
  const id = state.activeId, i = ens.list.get(id);
  if (!i) return;
  if (i.team) { openMenu([{ head: `Avec ${ensNames(communHere(id))}` }, { icon: "duo", label: "Projet partagé…", fn: () => { setTab("projet"); setTimeout(() => communStripEl.click(), 80); } }], e.currentTarget, "left"); return; }
  openMenu([{ head: i.cut ? "Connexion coupée" : `Avec ${ensNames(i.people)}` },
    ...(i.role === "host" ? [{ icon: "plus", label: "Inviter quelqu'un…", fn: () => ensInvite() }] : []),
    { icon: "x", label: "Quitter", fn: () => ensQuit(id) }], e.currentTarget, "left");
});

/** Invite quelqu'un dans la note affichée (fenêtre du lien : partage.js). */
async function ensInvite() {
  const n = active();
  if (!n) { toast("Ouvre d'abord la note à écrire à deux.", "info"); return; }
  if (customEditorShown()) { toast("On ne peut pas dessiner à deux dans ce fichier.", "info"); return; }
  await flush();
  try { await invoke("ensemble_check", { id: n.id }); } catch (e) { toast(String(e), "info"); return; }
  if (typeof partageOpen === "function") partageOpen(n.id, { mode: "ensemble" });
}
function ensQuit(id) { if (ens.list.has(id)) invoke("ensemble_quit", { note: id }).catch(() => {}); }

/** Personnes et état d'une séance. */
function ensInfo(i) {
  const old = ens.list.get(i.note);
  if (i.ended) return;
  ens.list.set(i.note, { role: i.role, people: i.people, cut: i.cut, team: i.team });
  const come = i.role === "host" && !i.team ? i.people.filter((p) => !old || !old.people.some((q) => q.id === p.id)) : [];
  if (come.length) {
    const n = state.notes.find((x) => x.id === i.note), here = state.activeId === i.note;
    toast(`${ensNames(come)} ${come.length > 1 ? "écrivent" : "écrit"} avec toi dans « ${(n && n.title.trim()) || "Sans titre"} ».`, "ok", here ? null : { label: "Ouvrir", fn: () => selectNote(i.note) });
  }
  ensChip();
  ensDraw();
}

listen("ensemble", async ({ payload: e }) => {
  switch (e.kind) {
    case "start": ensInfo(e.info); if (state.activeId === e.info.note) ensAttach(e.info.note); break;
    case "state": ensInfo(e.info); break;
    case "wake": if (ens.note === e.note) { ens.woken = true; ensSoon(); } break;
    case "joined": {
      ensInfo(e.info);
      noteToFront();
      upsert(e.note);
      if (state.settings.tab !== "notes") setTab("notes");
      el.search.value = "";
      renderList();
      await selectNote(e.note.id);
      toast(`Tu écris avec ${ensNames(e.info.people)}. Cette note est aussi à toi : tu la gardes à la fin.`, "ok");
      break;
    }
    case "saved": {
      // enregistrée par Rust pendant qu'une autre note est affichée
      const n = state.notes.find((x) => x.id === e.note.id);
      if (!n || n.id === ens.note || (n.id === state.activeId && !el.sheet.hidden)) break;
      upsert(e.note);
      updateCard(e.note.id);
      break;
    }
    case "image":
      if (e.note === state.activeId) for (const wait of [0, 700]) setTimeout(() => el.editor.querySelectorAll(".img-block").forEach((b) => { if (b.dataset.img === e.path) { b.classList.remove("missing"); loadImage(b); } }), wait);
      break;
    case "format": {
      const n = state.notes.find((x) => x.id === e.note);
      if (!n) break;
      n.md = e.md;
      if (n.id === state.activeId && !el.sheet.hidden) { applyMode(); ensAfter(); }
      break;
    }
    case "left": if (!e.team) toast(`${e.name} a quitté la note.`, "info"); break;
    case "refused": toast(e.why, "error"); break;
    case "end": {
      const id = e.info.note, seen = state.notes.some((n) => n.id === id);
      if (ens.note === id) {
        // dernières lignes des autres
        for (let i = 0; i < 8 && ens.note === id; i++) { ens.woken = true; await ensSync(); await ens.busy?.catch(() => {}); if (!ens.again && !ens.timer && !ens.woken) break; await new Promise((ok) => setTimeout(ok, 40)); }
        if (ens.note === id) ensLeave();
      }
      ens.list.delete(id);
      ensChip();
      if (seen && !e.info.team) toast(e.why || "Séance finie. La note reste chez toi.", "info");
    }
  }
});
// interface rechargée : les séances continuent côté Rust
invoke("ensemble_state", { fresh: true }).then((list) => {
  for (const i of list || []) { ens.list.set(i.note, { role: i.role, people: i.people, cut: i.cut, team: i.team }); if (state.activeId === i.note) ensAttach(i.note); }
  ensChip();
}).catch(() => {});

BUILTIN_COMMANDS.push(["ensemble", "Écrire à deux dans cette note…", () => ensInvite()], ["ensemble-quitter", "Écrire à deux : quitter", () => ensQuit(state.activeId)]);
