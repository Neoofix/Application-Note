"use strict";
/* ================== Tableau Kanban des tâches (À faire / En cours / Fait) ==================
   Les mêmes tâches que le panneau « Tâches » (taches.js), en trois colonnes. Rien de plus n'est
   gardé : l'état est écrit dans la note (« - [ ] » / « - [/] » / « - [x] », « ☐ » / « ◐ » / « ☑ »).
   - Le tableau prend la place de l'éditeur (`.main.kanban-open`) et a son onglet « Tableau » ;
     ouvrir une note le cache, l'onglet y revient. Ctrl+Alt+K, panneau Tâches, menu du projet, palette.
   - Portée : projet ouvert, toutes les notes (sans les autres projets), note actuelle.
     Les notes verrouillées n'y sont jamais, même ouvertes.
   - Trois origines pour une carte (`src`) :
       dom  : note affichée → l'éditeur (caché derrière) est modifié puis enregistré ;
       file : fichier .md / .txt → commandes kanban_* : seule la ligne de la tâche est réécrite,
              si elle n'a pas changé entre-temps ;
       note : note sans fichier → update_note.
   - Affichage progressif : les cartes sont créées par paquets quand on fait défiler. */

Object.assign(ICONS, {
  clock: ICONS.clock || '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  columns: ICONS.columns || '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="9.5" y="4" width="5" height="11" rx="1.5"/><rect x="16" y="4" width="5" height="7" rx="1.5"/>',
});

const KB_KEY = "notes.kanban";
const KB_COLS = [["todo", "À faire", "0", " "], ["doing", "En cours", "/", "/"], ["done", "Fait", "1", "x"]];
const KB_LABEL = Object.fromEntries(KB_COLS.map(([k, l]) => [k, l]));
const KB_MARK = Object.fromEntries(KB_COLS.map(([k, , m]) => [k, m]));
const KB_CHAR = Object.fromEntries(KB_COLS.map(([k, , , c]) => [k, c]));
const KB_PAGE = 40, KB_DONE_PAGE = 30;
/** Élément de liste Markdown en retrait « [ ] texte » : aussi une tâche. */
const KB_LI = /^\[( |x|X|\/)\](?: |$)/;
const KB_CHANGED = "Cette tâche a changé entre-temps : le tableau est actualisé.";

const kb = {
  el: null, cols: {}, open: false, shown: false,
  items: [], lists: { todo: [], doing: [], done: [] }, info: null, nodes: new Map(),
  max: { todo: KB_PAGE, doing: KB_PAGE, done: KB_DONE_PAGE },
  seq: 0, queue: Promise.resolve(), timer: 0, stale: false, scroll: 0, root: undefined,
  q: "", due: "", note: "", focus: null, edit: null, add: null, dest: null, drag: null, noClick: false,
  prefs: { scope: "", fold: false },
};
try { Object.assign(kb.prefs, JSON.parse(localStorage.getItem(KB_KEY) || "{}")); } catch { /* ignoré */ }
const kbSavePrefs = () => localStorage.setItem(KB_KEY, JSON.stringify(kb.prefs));

/* ---------- texte et échéance ---------- */
const kbClean = (t) => (t || "").replace(/\u200b/g, "").replace(/\u00a0/g, " ");
const kbOneLine = (t) => (t || "").replace(/\s*[\r\n]+\s*/g, " ").trim();
/** « Rapport 📅 2026-12-20 » → texte sans l'échéance, date, écriture « @ » ou « 📅 ». */
function kbSplitDue(raw) {
  const m = raw.match(TASK_DUE);
  if (!m || isNaN(Date.parse(m[1]))) return { text: raw.trim(), due: null, at: false };
  return { text: kbOneLine(raw.slice(0, m.index) + " " + raw.slice(m.index + m[0].length)).replace(/ {2,}/g, " "), due: m[1], at: !m[0].startsWith("📅") };
}
/** Nouveau texte complet, en touchant le moins possible à l'ancien. */
function kbCompose(raw, text, due) {
  const old = kbSplitDue(raw);
  text = kbOneLine(text);
  if (text === old.text) {
    if ((due || null) === old.due) return raw;
    if (due && old.due) return raw.replace(TASK_DUE, (m) => m.slice(0, -10) + due);
    if (!due) return old.text;
  }
  // une échéance tapée dans le texte compte aussi
  const typed = kbSplitDue(text);
  if (typed.due) {
    if (!due || due === old.due) return text;
    text = typed.text;
  }
  return text + (due ? (old.at ? " @" : " 📅 ") + due : "");
}
/** Texte affiché sur la carte : sans la mise en forme Markdown qui reste. */
const kbShown = (t) => t
  .replace(/!?\[\[[^\]|]+\|([^\]]+)\]\]/g, "$1").replace(/!?\[\[([^\]]+)\]\]/g, "$1")
  .replace(/!?\[([^\]]*)\]\((?:<[^>]*>|[^)\s]*)\)/g, "$1")
  .replace(/~~(.+?)~~/g, "$1").replace(/`([^`]+)`/g, "$1")
  .replace(/(^|[^\p{L}\p{N}*\\])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\p{L}\p{N}*])/gu, "$1$2");
const kbNorm = (t) => fold(t).replace(/[^\p{L}\p{N}]+/gu, "");
const kbDay = (d) => { const z = (x) => String(x).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
/** Lundi et dimanche de cette semaine. */
function kbWeek() {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const a = kbDay(d);
  d.setDate(d.getDate() + 6);
  return [a, kbDay(d)];
}

/* ---------- la note affichée ---------- */
/** Note de l'éditeur, si elle peut avoir des tâches (jamais une note verrouillée). */
function kbActive() {
  const n = active();
  return n && !el.sheet.hidden && !n.sealed && tasksAllowed(n) ? n : null;
}
/** Tâches de l'éditeur, dans l'ordre : lignes `.task` et sous-listes Markdown « [ ] ». */
function kbEls() {
  const md = isMdNote(active()), out = [];
  for (const b of el.editor.children) {
    if (b.classList.contains("task")) out.push(b);
    else if (md && b.tagName === "UL") for (const li of b.children) if (KB_LI.test(kbClean(li.textContent))) out.push(li);
  }
  return out;
}
const kbMarkState = (c) => (c === "/" ? "doing" : c === "1" || c === "x" || c === "X" ? "done" : "todo");
function kbElInfo(e) {
  const t = kbClean(e.textContent);
  if (e.classList.contains("task")) return { state: kbMarkState(e.dataset.task), raw: t };
  const m = t.match(KB_LI);
  return m ? { state: kbMarkState(m[1]), raw: t.slice(m[0].length) } : { state: null, raw: t };
}
/** La tâche de l'éditeur qui correspond à une carte (erreur si elle a changé). */
function kbElOf(item) {
  const n = kbActive();
  if (!n || n.id !== item.note) throw new Error(KB_CHANGED);
  const els = kbEls(), at = els[item.idx];
  if (at && kbElInfo(at).raw === item.raw) return at;
  const same = els.filter((e) => kbElInfo(e).raw === item.raw);
  if (same.length !== 1) throw new Error(KB_CHANGED);
  return same[0];
}
function kbSetElState(e, to) {
  if (e.classList.contains("task")) { e.dataset.task = KB_MARK[to]; return; }
  const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  for (let t = w.nextNode(); t; t = w.nextNode()) {
    const i = t.data.indexOf("[");
    if (i < 0) continue;
    t.data = t.data.slice(0, i + 1) + KB_CHAR[to] + t.data.slice(i + 2);
    return;
  }
}
/** Remplace le texte en gardant la mise en forme de ce qui n'a pas changé. */
function kbSplice(runs, text) {
  const old = runsText(runs);
  let p = 0, s = 0;
  while (p < old.length && p < text.length && old[p] === text[p]) p++;
  while (s < old.length - p && s < text.length - p && old[old.length - 1 - s] === text[text.length - 1 - s]) s++;
  // jamais au milieu d'un emoji
  const low = (c) => c >= 0xdc00 && c <= 0xdfff;
  if (p && (low(old.charCodeAt(p)) || low(text.charCodeAt(p)))) p--;
  if (s && low(old.charCodeAt(old.length - s))) s--;
  const cut = (a, b) => {
    const out = [];
    let at = 0;
    for (const r of runs) {
      const t = r.text.slice(Math.max(0, a - at), Math.max(0, b - at));
      if (t) out.push({ ...r, text: t });
      at += r.text.length;
    }
    return out;
  };
  const head = cut(0, p), tail = cut(old.length - s, old.length);
  const mid = text.slice(p, text.length - s);
  if (mid) {
    const near = head[head.length - 1] || tail[0] || { b: false, i: false, u: false };
    const style = { ...near, text: mid };
    // au bord d'un lien, le nouveau texte n'en fait pas partie
    if (style.link && !(tail[0] && head.length && tail[0].link === style.link)) delete style.link;
    head.push(style);
  }
  const out = [];
  for (const r of [...head, ...tail]) {
    const last = out[out.length - 1];
    if (last && sameStyle(last, r)) last.text += r.text; else out.push(r);
  }
  return out;
}
function kbSetElText(e, text) {
  const li = e.tagName === "LI", box = document.createElement("div");
  if (li) { const u = document.createElement("ul"); u.appendChild(e.cloneNode(true)); box.appendChild(u); } else box.appendChild(e.cloneNode(true));
  // les retours à la ligne (Maj+Entrée) d'une tâche deviennent des espaces
  const runs = domToBlocks(box).flatMap((b, i) => (i ? [{ text: " ", b: false, i: false, u: false }] : []).concat(b.runs || []));
  const head = li ? (runsText(runs).match(KB_LI) || [""])[0] : "";
  e.replaceChildren();
  appendRuns(e, kbSplice(runs, head + text));
  if (!e.firstChild) e.appendChild(document.createElement("br"));
}

/* ---------- blocs d'une note sans fichier ---------- */
/** État et texte d'un bloc de tâche (sinon null). */
function kbBlockInfo(b, md) {
  const t = kbClean(runsText(b.runs));
  if (b.kind === "task") return { state: b.checked ? "done" : b.doing ? "doing" : "todo", raw: t, head: "" };
  const m = md && b.kind === "ul" && t.match(KB_LI);
  return m ? { state: kbMarkState(m[1]), raw: t.slice(m[0].length), head: m[0] } : null;
}
/** Modifie le bloc d'une carte dans une note sans fichier (`f` renvoie le nouveau bloc). */
async function kbNoteBlock(item, f) {
  const n = await invoke("get_note", { id: item.note });
  if (!n || n.sealed || n.readonly) throw new Error(KB_CHANGED);
  const md = isMdNote(n), found = [];
  (n.blocks || []).forEach((b, i) => { const x = kbBlockInfo(b, md); if (x) found.push({ i, ...x }); });
  let hit = found[item.idx];
  if (!hit || hit.raw !== item.raw) {
    const same = found.filter((x) => x.raw === item.raw);
    if (same.length !== 1) throw new Error(KB_CHANGED);
    hit = same[0];
  }
  await kbSaveBlocks(n, n.blocks.map((b, i) => (i === hit.i ? f(b, hit) : b)));
}
async function kbSaveBlocks(n, blocks, title = n.title) {
  const res = await invoke("update_note", { id: n.id, title, blocks });
  const cur = state.notes.find((x) => x.id === n.id) || n;
  upsert({ ...cur, title, blocks, updated: Date.now(), path: res && res.path !== undefined ? res.path : cur.path });
  updateCard(n.id);
}

/* ---------- lecture des tâches ---------- */
const kbKnown = (path) => { const p = normPath(path); return state.notes.find((n) => n.path && normPath(n.path) === p) || null; };
const kbStem = (p) => fileName(p).replace(/\.(md|markdown|txt)$/i, "");
const kbRichNote = (n) => !n.sealed && !n.readonly && !isPlainNote(n) && !officeKind(n) && !(inAnyProject(n) && !inProject(n));
function kbScope() {
  const s = kb.prefs.scope || "project";
  return s === "project" && !state.settings.project ? "all" : s;
}
const kbNoteName = (n) => n.title.trim() || "Sans titre";

function kbItem(o) {
  const { text, due } = kbSplitDue(o.show ?? o.raw);
  o.text = kbShown(text);
  if (o.due === undefined) o.due = due;
  o.find = fold(o.text + " " + o.where);
  const d = o.raw.match(/✅\uFE0F?\s*(\d{4}-\d{2}-\d{2})/u);
  o.when = d ? Date.parse(d[1] + "T12:00:00") || o.mtime : o.mtime;
  return o;
}
/** Relit toutes les tâches de la portée choisie. */
async function kbLoad() {
  if (!kb.shown) return;
  clearTimeout(kb.timer);
  if (kb.drag || kb.edit) { kb.stale = true; return; }
  kb.stale = false;
  const seq = ++kb.seq;
  kb.el.classList.add("busy");
  try { await flush(); await kb.queue; } catch { /* déjà signalé */ }
  const scope = kbScope(), root = state.settings.project || null;
  const shown = kbActive(), items = [];
  let res = { tasks: [], done: 0, more: false, unread: 0 }, error = "";
  if (scope !== "note") {
    const files = scope === "all" ? state.notes.filter((n) => n.path && kbRichNote(n) && !inProject(n)).map((n) => n.path) : [];
    try { res = (await invoke("kanban_scan", { root, files })) || res; } catch (e) { error = String(e.message || e); }
  }
  if (seq !== kb.seq || !kb.shown) return;
  if (kb.drag || kb.edit) { kb.stale = true; kb.el.classList.remove("busy"); return; }
  const cur = active(), curPath = cur && cur.path ? normPath(cur.path) : "";
  // la note affichée : telle qu'elle est à l'écran
  if (shown && (scope !== "project" || inProject(shown))) {
    kbEls().forEach((e, idx) => {
      const x = kbElInfo(e);
      items.push(kbItem({ key: `dom|${shown.id}|${idx}`, src: "dom", note: shown.id, noteKey: "n" + shown.id, idx, raw: x.raw, state: x.state, where: kbNoteName(shown), mtime: shown.updated }));
    });
  }
  const byPath = new Map(state.notes.filter((n) => n.path).map((n) => [normPath(n.path), n]));
  const norm = new Map(); // un fichier a souvent beaucoup de tâches
  for (const t of res.tasks) {
    let p = norm.get(t.path);
    if (p === undefined) norm.set(t.path, (p = normPath(t.path)));
    if (p === curPath) continue;
    const n = byPath.get(p);
    if (n && n.sealed) continue;
    items.push(kbItem({ key: `file|${p}|${t.line}`, src: "file", path: t.path, line: t.line, note: n ? n.id : null, noteKey: p, idx: t.idx, raw: t.raw, show: t.text, due: t.due || null, state: t.state, where: n ? kbNoteName(n) : kbStem(t.path), mtime: t.mtime }));
  }
  if (scope === "all") for (const n of state.notes) {
    if (n.path || !kbRichNote(n) || (shown && n.id === shown.id)) continue;
    const md = isMdNote(n);
    let idx = 0;
    for (const b of n.blocks || []) {
      const x = kbBlockInfo(b, md);
      if (x) items.push(kbItem({ key: `note|${n.id}|${idx}`, src: "note", note: n.id, noteKey: "n" + n.id, idx: idx++, raw: x.raw, state: x.state, where: kbNoteName(n), mtime: n.updated }));
    }
  }
  // une carte déplacée à l'instant reste en haut de « Fait »
  const moved = new Map(kb.items.filter((i) => i.at).map((i) => [i.key + "|" + i.raw, i.at]));
  for (const i of items) { const at = moved.get(i.key + "|" + i.raw); if (at) i.at = at; }
  kb.items = items;
  const keys = new Set(items.map((i) => i.key));
  for (const k of kb.nodes.keys()) if (!keys.has(k)) kb.nodes.delete(k);
  kb.info = { scope, error, unread: res.unread, more: res.more, cut: Math.max(0, res.done - res.tasks.filter((t) => t.state === "done").length), locked: scope === "note" && !!cur && !!cur.sealed, none: scope === "note" && !shown };
  kb.el.classList.remove("busy");
  kbNoteOptions();
  kbRender();
}
function kbLoadSoon(ms = 250) { clearTimeout(kb.timer); kb.timer = setTimeout(kbLoad, ms); }
/** Appelée quand des tâches changent ailleurs (panneau « Tâches »). */
function kanbanChanged() { if (kb.shown) kbLoadSoon(); }

/** Note verrouillée : le tableau, même caché, n'en garde rien (il est relu à l'ouverture). */
function kanbanForget() {
  if (!kb.el) return;
  kb.items = [];
  kb.nodes.clear();
  kb.edit = null;
  kbRender();
  kbSay("");
  if (kb.shown) kbLoad();
}

/* ---------- affichage ---------- */
function kbBuild() {
  if (kb.el) return;
  const s = document.createElement("section");
  s.id = "kanban";
  s.className = "kanban";
  s.hidden = true;
  s.setAttribute("aria-label", "Tableau des tâches");
  s.innerHTML = `<div class="kb-head">
      <b class="kb-title">${svg("columns")}<span>Tableau des tâches</span></b>
      <div class="seg kb-scope" role="radiogroup" aria-label="Tâches affichées">
        <button type="button" role="radio" data-scope="project" data-tip="Notes du projet ouvert">Projet</button>
        <button type="button" role="radio" data-scope="all" data-tip="Toutes les notes, et le projet ouvert">Toutes les notes</button>
        <button type="button" role="radio" data-scope="note" data-tip="Seulement la note ouverte">Cette note</button>
      </div>
      <span class="kb-grow"></span>
      <button type="button" class="icon-btn kb-refresh" data-tip="Actualiser" aria-label="Actualiser">${svg("refresh")}</button>
      <button type="button" class="icon-btn kb-close" data-tip="Fermer le tableau (Ctrl+W)" aria-label="Fermer le tableau">${svg("x")}</button>
    </div>
    <div class="kb-filters">
      <label class="search kb-search">${svg("search")}<input type="text" placeholder="Filtrer les tâches…" aria-label="Filtrer les tâches" autocomplete="off" spellcheck="false"></label>
      <label class="select boxed"><select class="kb-note" aria-label="Note"></select>${svg("chevron")}</label>
      <label class="select boxed"><select class="kb-due" aria-label="Échéance"><option value="">Toutes les échéances</option><option value="late">En retard</option><option value="week">Cette semaine</option><option value="none">Sans échéance</option></select>${svg("chevron")}</label>
      <span class="kb-info"></span>
    </div>
    <div class="kb-cols">${KB_COLS.map(([k, label]) => `<section class="kb-col" data-s="${k}" aria-label="${label}">
      <header class="kb-col-head"><span class="kb-dot"></span><b>${label}</b><span class="kb-n"></span><span class="kb-grow"></span>
        ${k === "done" ? `<button type="button" class="mini-btn kb-fold">${svg("chevronRight")}</button>` : ""}
        <button type="button" class="mini-btn kb-plus" data-tip="Ajouter une tâche dans « ${label} »" aria-label="Ajouter une tâche dans « ${label} »">${svg("plus")}</button></header>
      <div class="kb-body"><div class="kb-slot"></div><div class="kb-list" role="list" aria-label="${label}"></div><div class="kb-more"></div></div>
    </section>`).join("")}</div>
    <div class="kb-say" aria-live="polite"></div>`;
  $("page").closest(".duo").before(s);
  kb.el = s;
  for (const c of s.querySelectorAll(".kb-col")) {
    kb.cols[c.dataset.s] = { el: c, n: c.querySelector(".kb-n"), body: c.querySelector(".kb-body"), slot: c.querySelector(".kb-slot"), list: c.querySelector(".kb-list"), more: c.querySelector(".kb-more") };
  }
  kbBind(s);
}
function kbPrefsToView() {
  const scope = kbScope();
  for (const b of kb.el.querySelectorAll("[data-scope]")) {
    const on = b.dataset.scope === scope;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", String(on));
    if (b.dataset.scope === "project") b.hidden = !state.settings.project;
  }
  kb.cols.done.el.classList.toggle("folded", !!kb.prefs.fold);
  const f = kb.el.querySelector(".kb-fold");
  f.dataset.tip = kb.prefs.fold ? "Déplier « Fait »" : "Replier « Fait »";
  f.setAttribute("aria-expanded", String(!kb.prefs.fold));
}
function kbNoteOptions() {
  const sel = kb.el.querySelector(".kb-note"), names = new Map();
  for (const i of kb.items) if (!names.has(i.noteKey)) names.set(i.noteKey, i.where);
  // la note affichée change d'identifiant (fichier → éditeur) : le filtre suit
  if (kb.note && !names.has(kb.note)) {
    const n = state.notes.find((x) => "n" + x.id === kb.note || (x.path && normPath(x.path) === kb.note));
    const alt = n && ["n" + n.id, n.path && normPath(n.path)].find((k) => k && names.has(k));
    kb.note = alt || "";
  }
  const opts = [...names].sort((a, b) => a[1].localeCompare(b[1], "fr"));
  sel.replaceChildren(new Option("Toutes les notes", ""), ...opts.map(([k, l]) => new Option(l, k)));
  sel.value = kb.note;
  sel.parentElement.hidden = kbScope() === "note";
}
const kbFiltered = () => !!(kb.q.trim() || kb.due || (kb.note && kbScope() !== "note"));
function kbFilter() {
  const words = fold(kb.q).split(/\s+/).filter(Boolean), today = taskToday(), [mon, sun] = kbWeek();
  const note = kbScope() === "note" ? "" : kb.note;
  const ok = (i) => (!note || i.noteKey === note) && words.every((w) => i.find.includes(w))
    && (!kb.due || (kb.due === "none" ? !i.due : !!i.due && (kb.due === "week" ? i.due >= mon && i.due <= sun : i.due < today && i.state !== "done")));
  const lists = { todo: [], doing: [], done: [] };
  for (const i of kb.items) if (ok(i)) lists[i.state].push(i);
  const col = new Intl.Collator("fr", { numeric: true });
  const byDue = (a, b) => (a.due || "9999").localeCompare(b.due || "9999") || col.compare(a.where, b.where) || a.idx - b.idx;
  lists.todo.sort(byDue);
  lists.doing.sort(byDue);
  lists.done.sort((a, b) => (b.at || b.when || 0) - (a.at || a.when || 0) || col.compare(a.where, b.where) || a.idx - b.idx);
  kb.lists = lists;
}
/** Carte d'une tâche ; celle déjà affichée est réutilisée si rien n'a changé. */
function kbCard(i) {
  if (kb.edit && kb.edit.item.key === i.key) return kb.edit.form;
  const today = taskToday(), scope = kbScope(), sig = [i.text, i.where, i.due, i.state === "done", scope === "note", today].join("\u0001");
  const old = kb.nodes.get(i.key);
  if (old && old.sig === sig) { old.tabIndex = -1; return old; }
  const c = document.createElement("div");
  c.sig = sig;
  kb.nodes.set(i.key, c);
  c.className = "kb-card";
  c.dataset.k = i.key;
  c.tabIndex = -1;
  c.setAttribute("role", "listitem");
  c.innerHTML = `<div class="kb-text"></div><div class="kb-meta"><span class="kb-where"></span><span class="kb-date"></span></div>
    <button type="button" class="mini-btn kb-edit" tabindex="-1" data-tip="Modifier (F2)" aria-label="Modifier">${svg("edit")}</button>`;
  c.querySelector(".kb-text").textContent = i.text || "(tâche vide)";
  c.querySelector(".kb-where").textContent = scope === "note" ? "" : i.where;
  if (i.due) {
    const d = c.querySelector(".kb-date"), open = i.state !== "done";
    d.innerHTML = svg("clock");
    d.append(dueLabel(i.due, today));
    d.title = i.due;
    d.classList.toggle("late", open && i.due < today);
    d.classList.toggle("today", open && i.due === today);
  }
  return c;
}
const kbSeen = new IntersectionObserver((list) => {
  for (const e of list) if (e.isIntersecting) kbMore(e.target.closest(".kb-col").dataset.s);
}, { rootMargin: "400px 0px" });
/** Paquet suivant d'une colonne (défilement, ou bouton de « Fait »). */
function kbMore(s) {
  const c = kb.cols[s], list = kb.lists[s], from = c.list.childElementCount;
  if (kb.drag || from >= list.length) return;
  kb.max[s] = from + (s === "done" ? KB_DONE_PAGE : KB_PAGE);
  c.list.append(...list.slice(from, kb.max[s]).map(kbCard));
  kbFoot(s);
}
function kbFoot(s) {
  const c = kb.cols[s], left = kb.lists[s].length - c.list.childElementCount;
  kbSeen.unobserve(c.more);
  c.more.replaceChildren();
  if (left > 0 && s === "done") {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn ghost kb-next";
    b.textContent = `Afficher les suivantes (${left})`;
    c.more.appendChild(b);
  } else if (left > 0) kbSeen.observe(c.more);
  else if (!kb.lists[s].length) {
    c.more.innerHTML = `<div class="kb-empty"></div>`;
    c.more.firstChild.textContent = kbFiltered() ? "Aucune tâche ne correspond." : s === "todo" && !kb.items.length
      ? "Aucune tâche pour l'instant. Ajoute-en une avec « + », ou écris « [ ] » puis espace dans une note." : "Glisse une tâche ici.";
  } else if (s === "done" && kb.info && kb.info.cut) {
    c.more.innerHTML = `<div class="kb-empty"></div>`;
    c.more.firstChild.textContent = `${kb.info.cut} tâches plus anciennes ne sont pas affichées.`;
  }
}
function kbRender(top = false) {
  if (!kb.el) return;
  kbPrefsToView();
  kbFilter();
  for (const [s] of KB_COLS) {
    const c = kb.cols[s], y = c.body.scrollTop, list = kb.lists[s];
    if (top) kb.max[s] = s === "done" ? KB_DONE_PAGE : KB_PAGE;
    // la carte qui a le focus reste affichée
    const f = kb.focus ? list.findIndex((i) => i.key === kb.focus) : -1;
    if (f >= kb.max[s]) kb.max[s] = f + 10;
    c.n.textContent = list.length;
    c.list.replaceChildren(...list.slice(0, kb.max[s]).map(kbCard));
    c.body.scrollTop = top ? 0 : y;
    kbFoot(s);
  }
  // carte en cours de modification cachée par un filtre : modification abandonnée
  if (kb.edit && !kb.edit.form.isConnected) kb.edit = null;
  const i = kb.info || {}, info = kb.el.querySelector(".kb-info");
  info.textContent = i.error || (i.locked ? "Une note verrouillée n'est jamais affichée ici." : i.none ? "Ouvre d'abord une note (texte ou Markdown)."
    : i.unread ? `${i.unread} note${i.unread > 1 ? "s" : ""} illisible${i.unread > 1 ? "s" : ""} (fichier déplacé ou disque non connecté)`
      : i.more ? "Trop de tâches : seules les 5 000 premières sont affichées." : "");
  info.classList.toggle("bad", !!i.error);
  // une seule carte dans l'ordre de tabulation
  const cur = kbCardEl(kb.focus) || kb.el.querySelector(".kb-card");
  if (cur) cur.tabIndex = 0;
}
const kbCardEl = (key) => (key ? [...kb.el.querySelectorAll(".kb-card")].find((c) => c.dataset.k === key) || null : null);
const kbItemOf = (node) => { const c = node && node.closest && node.closest(".kb-card"); return c ? kb.items.find((i) => i.key === c.dataset.k) || null : null; };
function kbFocusCard(c) {
  if (!c) return;
  kb.el.querySelectorAll('.kb-card[tabindex="0"]').forEach((x) => { x.tabIndex = -1; });
  c.tabIndex = 0;
  kb.focus = c.dataset.k;
  c.focus({ preventScroll: true });
  c.scrollIntoView({ block: "nearest" });
}
const kbSay = (t) => { kb.el.querySelector(".kb-say").textContent = t; };

/* ---------- ouvrir, cacher, fermer ---------- */
function kbShow() {
  kbBuild();
  if (kb.shown) return;
  hideLinkCard();
  // la dictée écrirait dans la note cachée
  if (typeof dictStop === "function") dictStop(true);
  if (typeof closeFind === "function") closeFind(false);
  if (el.editor.contains(document.activeElement)) document.activeElement.blur();
  kb.scroll = el.page.scrollTop;
  kb.open = kb.shown = true;
  kb.el.hidden = false;
  document.querySelector(".main").classList.add("kanban-open");
  kbTabs();
}
/** Retour à l'éditeur ; l'onglet « Tableau » reste. */
function kbHide() {
  if (!kb.shown) return;
  kbEndForms();
  if (kb.drag) kbDragEnd(false);
  kb.shown = false;
  kb.seq++;
  clearTimeout(kb.timer);
  kb.el.hidden = true;
  document.querySelector(".main").classList.remove("kanban-open");
  el.page.scrollTop = kb.scroll;
  if (!el.codeHost.hidden) code.refresh();
  kbTabs();
}
function closeKanban() { kb.open = false; kbHide(); kbTabs(); }
/** Ouvre le tableau. `scope` : "project", "all" ou "note" (sinon la dernière portée choisie). */
async function openKanban(scope) {
  if (scope) { kb.prefs.scope = scope; kbSavePrefs(); }
  if (kb.shown && !scope) return;
  kbShow();
  kb.root = state.settings.project || null;
  kbPrefsToView();
  await kbLoad();
  if (kb.shown && !kb.el.contains(document.activeElement) && !document.querySelector(".backdrop")) {
    const c = kb.el.querySelector(".kb-card");
    if (c) kbFocusCard(c); else kb.el.querySelector(".kb-search input").focus();
  }
}
const toggleKanban = () => (kb.shown ? kbHide() : openKanban());

/* onglet « Tableau » (onglets.js), à droite des notes */
function kbTabs() { if (typeof tabsRender === "function") tabsRender(); }
function kbTabRender() {
  if (!kb.open || !tabsEnabled()) return;
  const bar = tabsBarEl(), strip = tabs.strip;
  if (!tabs.list.length) strip.replaceChildren();
  bar.hidden = false;
  const t = document.createElement("div");
  t.className = "tab kb-tab" + (kb.shown ? " on" : "");
  t.setAttribute("role", "tab");
  t.setAttribute("aria-selected", String(kb.shown));
  t.dataset.tip = "Tableau des tâches (Ctrl+Alt+K)";
  t.innerHTML = `<span class="tab-ic">${svg("columns")}</span><span class="tab-name">Tableau</span><button type="button" class="tab-x" data-tip="Fermer (Ctrl+W)" aria-label="Fermer le tableau">${svg("x")}</button>`;
  // pas de glisser ni de menu des notes sur cet onglet
  t.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (e.button === 1) e.preventDefault(); });
  t.addEventListener("click", (e) => { e.stopPropagation(); if (e.target.closest(".tab-x")) closeKanban(); else openKanban(); });
  t.addEventListener("auxclick", (e) => { e.stopPropagation(); if (e.button === 1) { e.preventDefault(); closeKanban(); } });
  t.addEventListener("contextmenu", (e) => { e.stopPropagation(); e.preventDefault(); });
  if (kb.shown) strip.querySelectorAll(".tab.on").forEach((x) => { x.classList.remove("on"); x.setAttribute("aria-selected", "false"); });
  strip.appendChild(t);
  if (kb.shown) strip.scrollLeft = strip.scrollWidth;
}
if (typeof tabsRender === "function") {
  const base = tabsRender;
  window.tabsRender = function (...a) { const r = base.apply(this, a); kbTabRender(); return r; };
}
// ouvrir une note (liste, arbre, onglet, lien, recherche…) revient à l'éditeur
for (const name of ["selectNote", "tabsOpen"]) {
  const f = window[name];
  if (typeof f === "function") window[name] = function (...a) { kbHide(); return f.apply(this, a); };
}

/* ---------- actions ---------- */
/** Une écriture après l'autre ; en cas d'erreur, tout est relu. */
function kbRun(fn) {
  kb.queue = kb.queue.then(fn).then(() => {
    if (typeof tasksVisible === "function" && tasksVisible()) refreshTasks(true);
    return true;
  }).catch((e) => { toast(String((e && e.message) || e), "error"); kbLoadSoon(0); return false; });
  return kb.queue;
}
/** Une note connue de Notes dont le fichier vient de changer est relue. */
async function kbFresh(path) {
  const n = kbKnown(path);
  if (!n) return;
  const fresh = await invoke("get_note", { id: n.id });
  if (fresh) { upsert(fresh); updateCard(fresh.id); }
}
function kbMove(item, to) {
  if (!item || item.state === to) return;
  item.state = to;
  item.at = Date.now();
  kb.focus = item.key;
  kbRender();
  kbSay(`« ${item.text} » : ${KB_LABEL[to]}`);
  return kbRun(async () => {
    if (item.src === "dom") { kbSetElState(kbElOf(item), to); markDirty(); await flush(); }
    else if (item.src === "file") { await invoke("kanban_set", { path: item.path, line: item.line, raw: item.raw, state: to }); await kbFresh(item.path); }
    else await kbNoteBlock(item, (b, x) => (b.kind === "task" ? { ...b, checked: to === "done", doing: to === "doing" }
      : { ...b, runs: kbSplice(b.runs, `[${KB_CHAR[to]}] ` + x.raw) }));
  });
}
function kbRewrite(item, text) {
  const card = item;
  item = { ...item };
  return kbRun(async () => {
    item.raw = card.raw;
    if (item.src === "dom") { kbSetElText(kbElOf(item), text); markDirty(); await flush(); }
    else if (item.src === "file") { text = (await invoke("kanban_edit", { path: item.path, line: item.line, raw: item.raw, text })) || text; await kbFresh(item.path); }
    else await kbNoteBlock(item, (b, x) => ({ ...b, runs: kbSplice(b.runs, x.head + text) }));
    card.raw = text;
  });
}
/** Ouvre la note à la tâche. */
async function kbGo(item) {
  kbHide();
  const known = item.src === "file" ? kbKnown(item.path) : null;
  if (item.src !== "file") await selectNote(item.note, false);
  else if (known) await selectNote(known.id, false);
  else await openTreeFile(item.path);
  const n = active();
  if (!n || el.sheet.hidden || isPlainNote(n) || (item.src === "file" ? !n.path || normPath(n.path) !== normPath(item.path) : n.id !== item.note)) return;
  const els = kbEls(), want = kbNorm(item.text), text = (e) => kbNorm(kbShown(kbSplitDue(kbElInfo(e).raw).text));
  const at = els[item.idx], e = at && text(at) === want ? at : els.find((x) => text(x) === want) || at;
  if (!e) return;
  e.scrollIntoView({ block: "center", behavior: "smooth" });
  placeCaret(e, true);
  e.classList.remove("tk-flash");
  void e.offsetWidth;
  e.classList.add("tk-flash");
  setTimeout(() => { e.classList.remove("tk-flash"); if (!e.className) e.removeAttribute("class"); }, 1600);
}
function kbMenu(item, at) {
  openMenu([
    { icon: "external", label: "Ouvrir la note", key: "Entrée", fn: () => kbGo(item) },
    { icon: "edit", label: "Modifier…", key: "F2", fn: () => kbEdit(item) },
    null,
    ...KB_COLS.map(([k, label]) => ({ label, check: item.state === k, fn: () => kbMove(item, k) })),
    null,
    { icon: "copy", label: "Copier le texte", fn: () => copyText(item.text, "Texte copié") },
  ], at);
}

/* ---------- modifier, ajouter ---------- */
function kbForm({ text = "", due = "", ok, dest }) {
  const f = document.createElement("form");
  f.className = "kb-form";
  f.noValidate = true;
  f.innerHTML = `<textarea rows="2" maxlength="2000" placeholder="Texte de la tâche" aria-label="Texte de la tâche"></textarea>
    <label class="kb-due-field"><span>Échéance</span><input type="date" min="1900-01-01" max="9999-12-31" aria-label="Échéance"></label>
    ${dest ? `<button type="button" class="kb-dest" data-tip="Choisir la note où écrire la tâche">${svg("fileText")}<span></span></button>` : ""}
    <div class="kb-form-actions"><button type="button" class="btn ghost kb-cancel">Annuler</button><button type="submit" class="btn primary">${ok}</button></div>`;
  const ta = f.querySelector("textarea"), fit = () => { ta.style.height = "auto"; ta.style.height = Math.min(200, ta.scrollHeight + 2) + "px"; };
  ta.value = text;
  f.querySelector("input").value = due || "";
  ta.addEventListener("input", fit);
  f.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing && !e.target.closest("button")) { e.preventDefault(); f.requestSubmit(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); f.querySelector(".kb-cancel").click(); }
  });
  f.fit = fit;
  f.values = () => ({ text: kbOneLine(ta.value), due: f.querySelector("input").value || "" });
  return f;
}
function kbEdit(item) {
  kbEndForms();
  const old = kbSplitDue(item.raw), f = kbForm({ text: old.text, due: old.due, ok: "Enregistrer" });
  kb.edit = { item, form: f };
  kb.focus = item.key;
  const card = kbCardEl(item.key);
  if (card) card.replaceWith(f); else kbRender();
  f.fit();
  const ta = f.querySelector("textarea");
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  const done = () => {
    kb.edit = null;
    kbRender();
    kbFocusCard(kbCardEl(item.key));
    if (kb.stale) kbLoadSoon(0);
  };
  f.querySelector(".kb-cancel").addEventListener("click", done);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = f.values();
    if (!v.text) { toast("Écris d'abord le texte de la tâche.", "info"); ta.focus(); return; }
    const text = kbCompose(item.raw, v.text, v.due);
    if (text === item.raw) { done(); return; }
    // affiché tout de suite ; le texte exact est relu après l'écriture
    const x = kbSplitDue(text);
    item.text = kbShown(x.text);
    item.due = x.due;
    done();
    await kbRewrite(item, text);
    kbLoadSoon(0);
  });
}
function kbEndForms() {
  if (kb.edit) { kb.edit = null; if (kb.shown) kbRender(); }
  if (kb.add) { kb.add.form.remove(); kb.add = null; }
}

/** Note où écrire une nouvelle tâche : celle choisie, sinon la note ouverte, sinon « Tâches ». */
function kbDest() {
  const n = kbActive(), root = state.settings.project || null, scope = kbScope();
  if (scope === "note") return n ? { kind: "note", id: n.id, label: kbNoteName(n) } : null;
  const d = kb.dest;
  if (d && (d.kind === "note" ? state.notes.some((x) => x.id === d.id && kbRichNote(x)) : (d.root || null) === root)) return d;
  if (n && (scope !== "project" || inProject(n))) return { kind: "note", id: n.id, label: kbNoteName(n) };
  return { kind: "tasks", root, label: "Tâches" };
}
async function kbPickDest() {
  const root = state.settings.project || null, n = kbActive(), out = [], seen = new Set();
  const add = (d, hint) => {
    const k = d.kind === "note" ? "n" + d.id : d.kind === "file" ? normPath(d.path) : "t";
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ ...d, hint });
  };
  if (n) add({ kind: "note", id: n.id, label: kbNoteName(n) }, "note ouverte");
  add({ kind: "tasks", root, label: "Tâches" }, root ? "note du projet, créée si besoin" : "créée si besoin");
  for (const x of state.notes) if (kbRichNote(x) && (kbScope() !== "project" || inProject(x))) {
    if (x.path) seen.add(normPath(x.path));
    add({ kind: "note", id: x.id, label: kbNoteName(x) }, x.path ? folderName(x.path) : "");
  }
  if (root && proj.graph) for (const g of proj.graph.nodes) if (g.path && /\.(md|markdown|txt)$/i.test(g.path)) add({ kind: "file", root, path: g.path, label: kbStem(g.path) }, folderName(g.path));
  return extQuickPick(out, { placeholder: "Écrire la tâche dans…", icon: "fileText", empty: "Aucune note", render: (x) => `<span>${esc(x.label)}</span>${x.hint ? `<small>${esc(x.hint)}</small>` : ""}` });
}
function kbAddForm(s) {
  if (kb.add && kb.add.state === s) { kb.add.form.querySelector("textarea").focus(); return; }
  kbEndForms();
  if (s === "done" && kb.prefs.fold) { kb.prefs.fold = false; kbSavePrefs(); kbPrefsToView(); }
  const f = kbForm({ ok: "Ajouter", dest: true });
  const db = f.querySelector(".kb-dest"), showDest = () => { const d = kbDest(); db.querySelector("span").textContent = d ? `Dans « ${d.label} »` : "Ouvre d'abord une note"; db.disabled = !d || kbScope() === "note"; };
  kb.add = { state: s, form: f, showDest };
  kb.cols[s].slot.appendChild(f);
  kb.cols[s].body.scrollTop = 0;
  showDest();
  const ta = f.querySelector("textarea");
  ta.focus();
  f.querySelector(".kb-cancel").addEventListener("click", () => { kbEndForms(); kb.cols[s].el.querySelector(".kb-plus").focus(); });
  db.addEventListener("click", async () => {
    const d = await kbPickDest();
    if (d) kb.dest = d;
    showDest();
    if (f.isConnected) ta.focus();
  });
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = f.values(), dest = kbDest();
    if (!v.text || !dest) { toast(dest ? "Écris d'abord le texte de la tâche." : "Ouvre d'abord une note.", "info"); ta.focus(); return; }
    // le formulaire reste ouvert, prêt pour la tâche suivante
    ta.value = "";
    f.querySelector("input").value = "";
    f.fit();
    ta.focus();
    const ok = await kbRun(() => kbAddTask(dest, s, kbCompose("", v.text, v.due)));
    if (!ok) { if (f.isConnected && !ta.value) { ta.value = v.text; f.querySelector("input").value = v.due; f.fit(); } return; }
    kbSay(`Tâche ajoutée dans « ${dest.label} »`);
    if (kbFiltered()) okToast(`Tâche ajoutée dans « ${dest.label} »`);
    if (f.isConnected) showDest();
    await kbLoad();
  });
}
/** Ajoute une tâche à la fin des tâches d'une note (note ouverte : dans l'éditeur). */
async function kbAddTask(dest, s, text) {
  let path = dest.path || null, n = dest.kind === "note" ? state.notes.find((x) => x.id === dest.id) : null, made = false;
  if (dest.kind === "tasks") {
    if (dest.root) { path = await invoke("kanban_note", { root: dest.root }); made = true; } else {
      n = state.notes.find((x) => kbRichNote(x) && !inAnyProject(x) && fold(x.title.trim()) === "taches");
      if (!n) {
        const c = await invoke("create_note", { ext: null });
        const block = { kind: "task", align: "left", runs: [{ text, b: false, i: false, u: false }], checked: s === "done", doing: s === "doing" };
        await kbSaveBlocks(c, [block], "Tâches");
        renderList();
        return;
      }
    }
  }
  if (path) n = kbKnown(path);
  const cur = kbActive();
  if (n && cur && cur.id === n.id) {
    const t = document.createElement("div"), last = [...el.editor.children].filter((x) => x.classList.contains("task")).pop(), end = el.editor.lastElementChild;
    t.className = "task";
    t.dataset.task = KB_MARK[s];
    t.textContent = text;
    if (last) last.after(t);
    else if (end && end.tagName === "DIV" && !end.className && !end.dataset.src && !kbClean(end.textContent)) end.before(t);
    else el.editor.appendChild(t);
    checkEmpty();
    markDirty();
    await flush();
    return;
  }
  if (n && n.sealed) throw new Error("Cette note est verrouillée.");
  if (n && !path) path = n.path;
  if (path) {
    await invoke("kanban_add", { path, text, state: s, md: n ? !!n.md : null });
    await kbFresh(path);
    if (made && inProject({ path }) && !rowOf(path)) { refreshTree(); loadGraph(); }
    return;
  }
  if (!n) throw new Error("Cette note n'existe plus.");
  const c = await invoke("get_note", { id: n.id });
  const block = { kind: "task", align: "left", runs: [{ text, b: false, i: false, u: false }], checked: s === "done", doing: s === "doing" };
  const blocks = [...(c.blocks || [])];
  let at = blocks.map((b) => b.kind).lastIndexOf("task") + 1;
  if (!at) { at = blocks.length; if (at && blocks[at - 1].kind === "p" && !kbClean(runsText(blocks[at - 1].runs)).trim()) at--; }
  blocks.splice(at, 0, block);
  await kbSaveBlocks(c, blocks);
}

/* ---------- souris ---------- */
const kbColAt = (x, y) => {
  for (const [s] of KB_COLS) {
    const r = kb.cols[s].el.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top - 40 && y <= r.bottom + 40) return s;
  }
  return null;
};
function kbDragMove(e) {
  const d = kb.drag;
  if (!d || e.pointerId !== d.pointer) return;
  if (!d.ghost) {
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
    const r = d.card.getBoundingClientRect();
    d.ox = d.x - r.left;
    d.oy = d.y - r.top;
    d.ghost = d.card.cloneNode(true);
    d.ghost.classList.add("kb-ghost");
    d.ghost.removeAttribute("tabindex");
    d.ghost.style.width = r.width + "px";
    document.body.appendChild(d.ghost);
    d.card.classList.add("dragging");
    document.body.classList.add("kb-dragging");
    hideTip();
  }
  e.preventDefault();
  d.ghost.style.transform = `translate(${e.clientX - d.ox}px, ${e.clientY - d.oy}px) rotate(1.5deg)`;
  const to = kbColAt(e.clientX, e.clientY);
  if (to !== d.to) {
    d.to = to;
    for (const [s] of KB_COLS) kb.cols[s].el.classList.toggle("kb-over", s === to && s !== d.item.state);
  }
}
function kbDragEnd(drop) {
  const d = kb.drag;
  if (!d) return;
  kb.drag = null;
  window.removeEventListener("pointermove", kbDragMove);
  window.removeEventListener("pointerup", kbDragUp);
  window.removeEventListener("pointercancel", kbDragCancel);
  window.removeEventListener("blur", kbDragCancel);
  if (d.ghost) {
    d.ghost.remove();
    d.card.classList.remove("dragging");
    document.body.classList.remove("kb-dragging");
    for (const [s] of KB_COLS) kb.cols[s].el.classList.remove("kb-over");
    kb.noClick = true;
    setTimeout(() => { kb.noClick = false; }, 0);
    if (drop && d.to && d.to !== d.item.state) kbMove(d.item, d.to);
  }
  if (kb.stale) kbLoadSoon(0);
}
const kbDragUp = (e) => { if (kb.drag && e.pointerId === kb.drag.pointer) kbDragEnd(true); };
const kbDragCancel = () => kbDragEnd(false);

function kbBind(s) {
  s.querySelector(".kb-close").addEventListener("click", closeKanban);
  s.querySelector(".kb-refresh").addEventListener("click", () => kbLoad());
  s.querySelector(".kb-scope").addEventListener("click", (e) => {
    const b = e.target.closest("[data-scope]");
    if (!b) return;
    kb.prefs.scope = b.dataset.scope;
    kbSavePrefs();
    kbEndForms();
    kb.focus = null;
    kbPrefsToView();
    kbLoad();
  });
  const q = s.querySelector(".kb-search input");
  let t = 0;
  q.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { kb.q = q.value; kb.focus = null; kbRender(true); }, 120); });
  q.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && q.value) { e.preventDefault(); e.stopPropagation(); q.value = kb.q = ""; kbRender(true); }
    else if (e.key === "ArrowDown") { e.preventDefault(); kbFocusCard(s.querySelector(".kb-card")); }
  });
  s.querySelector(".kb-note").addEventListener("change", (e) => { kb.note = e.target.value; kbRender(true); });
  s.querySelector(".kb-due").addEventListener("change", (e) => { kb.due = e.target.value; kbRender(true); });
  const cols = s.querySelector(".kb-cols");
  cols.addEventListener("click", (e) => {
    const colEl = e.target.closest(".kb-col");
    if (kb.noClick || !colEl) return;
    const col = colEl.dataset.s;
    if (e.target.closest(".kb-plus")) return kbAddForm(col);
    if (e.target.closest(".kb-fold") || (col === "done" && kb.prefs.fold)) {
      kb.prefs.fold = !kb.prefs.fold;
      kbSavePrefs();
      kbPrefsToView();
      return;
    }
    if (e.target.closest(".kb-next")) return kbMore(col);
    const i = kbItemOf(e.target);
    if (!i) return;
    if (e.target.closest(".kb-edit")) kbEdit(i); else kbGo(i);
  });
  cols.addEventListener("contextmenu", (e) => {
    const i = kbItemOf(e.target);
    if (!i) return;
    e.preventDefault();
    const c = e.target.closest(".kb-card");
    kbFocusCard(c);
    // touche Menu : sous la carte
    const r = c.getBoundingClientRect(), inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    kbMenu(i, inside ? { x: e.clientX, y: e.clientY } : { x: r.left + 20, y: r.bottom });
  });
  cols.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || e.pointerType === "touch" || kb.drag || e.target.closest("button")) return;
    const item = kbItemOf(e.target);
    if (!item) return;
    kb.drag = { item, card: e.target.closest(".kb-card"), x: e.clientX, y: e.clientY, pointer: e.pointerId, ghost: null, to: null };
    window.addEventListener("pointermove", kbDragMove);
    window.addEventListener("pointerup", kbDragUp);
    window.addEventListener("pointercancel", kbDragCancel);
    window.addEventListener("blur", kbDragCancel);
  });
  cols.addEventListener("focusin", (e) => { const c = e.target.closest(".kb-card"); if (c) kb.focus = c.dataset.k; });

  /* clavier : flèches = passer d'une carte à l'autre, Ctrl ou Maj + ← → = changer de colonne */
  cols.addEventListener("keydown", (e) => {
    const c = e.target.classList && e.target.classList.contains("kb-card") ? e.target : null, i = c && kbItemOf(c);
    if (!i || e.altKey || e.metaKey) return;
    const order = KB_COLS.map(([k]) => k), at = order.indexOf(i.state), k = e.key;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === "ArrowLeft" || k === "ArrowRight") {
      stop();
      const dir = k === "ArrowLeft" ? -1 : 1;
      if (e.ctrlKey || e.shiftKey) {
        const to = order[at + dir];
        if (to) { kbMove(i, to); kbFocusCard(kbCardEl(i.key)); }
        return;
      }
      const row = [...c.parentElement.children].indexOf(c);
      for (let j = at + dir; order[j]; j += dir) {
        const cards = order[j] === "done" && kb.prefs.fold ? [] : [...kb.cols[order[j]].list.querySelectorAll(".kb-card")];
        if (cards.length) return kbFocusCard(cards[Math.min(row, cards.length - 1)]);
      }
      return;
    }
    if (e.ctrlKey || e.shiftKey) return;
    if (k === "ArrowDown") {
      stop();
      if (!c.nextElementSibling) kbMore(i.state);
      if (c.nextElementSibling) kbFocusCard(c.nextElementSibling);
    } else if (k === "ArrowUp") { stop(); if (c.previousElementSibling) kbFocusCard(c.previousElementSibling); else kb.el.querySelector(".kb-search input").focus(); }
    else if (k === "Home") { stop(); kbFocusCard(c.parentElement.firstElementChild); }
    else if (k === "End") { stop(); kbFocusCard(c.parentElement.lastElementChild); }
    else if (k === "Enter") { stop(); kbGo(i); }
    else if (k === "F2") { stop(); kbEdit(i); }
    else if (k === " ") { stop(); kbMove(i, i.state === "done" ? "todo" : "done"); kbFocusCard(kbCardEl(i.key)); }
  });
}

/* ---------- raccourcis ---------- */
window.addEventListener("keydown", (e) => {
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.altKey && !e.shiftKey && e.code === "KeyK" && !e.repeat) {
    if (document.querySelector(".backdrop, .tour")) return;
    e.preventDefault();
    e.stopPropagation();
    toggleKanban();
    return;
  }
  if (!kb.shown || document.querySelector(".backdrop, .tour, .np-menu")) return;
  const k = e.key.toLowerCase();
  let act = null;
  if (kb.drag) act = () => { if (e.key === "Escape") kbDragEnd(false); }; // rien d'autre pendant un glisser
  else if (e.key === "Escape" && !ctrl && !kb.edit && !kb.add && !(e.target.closest && e.target.closest(".kb-search") && kb.el.querySelector(".kb-search input").value)) act = () => {
    kbHide();
    if (el.sheet.hidden || !active()) return;
    if (isPlainNote(active())) code.focus(); else restoreSelection(); // on reprend la note où on en était
  };
  else if (!ctrl || e.altKey) return;
  else if (e.key === "Tab") act = kbHide;
  else if (!e.shiftKey && k === "w") act = closeKanban;
  else if (!e.shiftKey && k === "f") act = () => { const q = kb.el.querySelector(".kb-search input"); q.focus(); q.select(); };
  // l'éditeur est caché derrière : ses raccourcis ne doivent pas y écrire
  else if ((!e.shiftKey && ["h", "k"].includes(k)) || (e.shiftKey && e.code === "Digit9")) act = () => {};
  if (!act) return;
  if (e.key === "Escape" && !kb.el.contains(document.activeElement) && document.activeElement !== document.body) return;
  e.preventDefault();
  e.stopPropagation();
  act();
}, true);

// retour dans la fenêtre : des fichiers ont pu changer ailleurs
window.addEventListener("focus", () => { if (kb.shown) kbLoadSoon(400); });
// projet ouvert ou fermé pendant que le tableau est affiché
window.addEventListener("load", () => {
  const f = window.renderProject;
  if (typeof f !== "function") return;
  window.renderProject = function (...a) {
    const r = f.apply(this, a), root = state.settings.project || null;
    if (kb.shown && kb.root !== root) { kb.root = root; kb.note = ""; kb.dest = null; kbEndForms(); kbPrefsToView(); kbLoadSoon(50); }
    return r;
  };
});

if (typeof EXT_RESERVED_KEYS !== "undefined") EXT_RESERVED_KEYS.add("ctrl+alt+k");
if (typeof BUILTIN_COMMANDS !== "undefined") BUILTIN_COMMANDS.push(
  ["kanban", "Tableau des tâches (Kanban) (Ctrl+Alt+K)", () => openKanban()],
  ["kanban-projet", "Tableau des tâches du projet", () => (state.settings.project ? openKanban("project") : toast("Ouvre d'abord un projet.", "info"))],
  ["kanban-note", "Tableau des tâches de la note", () => openKanban("note")],
);
if (typeof SHORTCUTS !== "undefined") SHORTCUTS.push(
  ["Ctrl + Alt + K", "Tableau des tâches (Kanban)"], ["Ctrl + ← / →", "Tableau : changer la carte de colonne"], ["F2", "Tableau : modifier la tâche"],
);
