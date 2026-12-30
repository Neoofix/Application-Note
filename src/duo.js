"use strict";
/* ================== Volet à côté de l'éditeur (`notes.side` des extensions) ==================
   `.duo` entoure #page : l'éditeur et un volet, côte à côte, séparés par un bord à tirer.
   Dans le volet : ce qu'une extension y dessine (un PDF…), ou une autre note.

   Une autre note : Notes n'a qu'un éditeur. Le volet en montre donc une copie, qui ne se modifie
   pas ; cliquer dedans enregistre la note d'à côté, puis échange les rôles : l'éditeur vient de ce
   côté, au même endroit, curseur là où on a cliqué, et l'autre note devient la copie. À l'écran,
   chaque note reste à sa place.

   Notes verrouillées : la copie d'une note refermée est vidée aussitôt (`forgetSealed`). */

const DUO_KEY = "notes.cote";
const duo = {
  el: null, side: null, heads: {}, grip: null,
  view: null,        // { kind: "note" | "view", id?, el, title, icon, onClose, actions, scroll }
  flip: false,       // le volet est à gauche
  split: 50,         // largeur de la colonne de gauche (%)
  seq: 0,
};
try { const s = JSON.parse(localStorage.getItem(DUO_KEY) || "{}"); if (s.split >= 15 && s.split <= 85) duo.split = s.split; duo.flip = !!s.flip; } catch { /* par défaut */ }
const duoSave = () => localStorage.setItem(DUO_KEY, JSON.stringify({ split: Math.round(duo.split * 10) / 10, flip: duo.flip }));

ICONS.columns = '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>';
ICONS.swap = '<path d="M8 4 4 8l4 4M4 8h16M16 12l4 4-4 4M20 16H4"/>';

(function duoSetup() {
  const page = document.getElementById("page");
  const d = duo.el = document.createElement("div");
  d.className = "duo";
  page.before(d);
  const head = (who) => {
    const h = document.createElement("div");
    h.className = `duo-head duo-head-${who}`;
    h.innerHTML = `<span class="duo-ic"></span><span class="duo-title"></span><span class="duo-acts"></span>`;
    return (duo.heads[who] = h);
  };
  duo.side = document.createElement("section");
  duo.side.className = "duo-side";
  duo.side.setAttribute("aria-label", "Volet à côté de l'éditeur");
  duo.grip = document.createElement("div");
  duo.grip.className = "duo-grip";
  duo.grip.dataset.tip = "Tirer pour changer la largeur · double-clic : moitié-moitié";
  d.append(head("main"), head("side"), page, duo.side, duo.grip);
  const btn = (icon, tip, fn) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "mini-btn"; b.dataset.tip = tip; b.setAttribute("aria-label", tip); b.innerHTML = svg(icon);
    b.addEventListener("click", fn);
    return b;
  };
  duo.heads.side.append(btn("swap", "Changer de côté", () => { duo.flip = !duo.flip; duoSave(); duoLayout(); }), btn("x", "Fermer ce côté", () => duoClose()));
  duo.closeMain = btn("x", "Fermer ce côté", () => duoCloseMain());
  duo.heads.main.append(duo.closeMain);
  duo.heads.main.addEventListener("mousedown", (e) => { if (!e.target.closest("button")) { e.preventDefault(); duoFocusEditor(); } });
  duo.heads.side.addEventListener("click", (e) => { if (!e.target.closest("button")) duoFocusSide(); });

  let drag = false;
  duo.grip.addEventListener("pointerdown", (e) => { if (e.button) return; e.preventDefault(); drag = true; duo.grip.setPointerCapture(e.pointerId); document.body.classList.add("duo-resizing"); });
  duo.grip.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const r = duo.el.getBoundingClientRect(), min = Math.min(45, (240 / r.width) * 100);
    duo.split = Math.max(min, Math.min(100 - min, ((e.clientX - r.left) / r.width) * 100));
    duoLayout();
  });
  const end = () => { if (!drag) return; drag = false; document.body.classList.remove("duo-resizing"); duoSave(); dispatchEvent(new Event("resize")); };
  duo.grip.addEventListener("pointerup", end);
  duo.grip.addEventListener("pointercancel", end);
  duo.grip.addEventListener("dblclick", () => { duo.split = 50; duoSave(); duoLayout(); });
})();
const duoFocusEditor = () => { if (!el.codeHost.hidden) code.focus(); else if (!el.editor.hidden) el.editor.focus(); };

function duoLayout() {
  const on = !!duo.view;
  duo.el.classList.toggle("on", on);
  duo.el.classList.toggle("flip", on && duo.flip);
  duo.el.style.setProperty("--duo", `${duo.split}%`);
  if (!on) return;
  const h = duo.heads.side, v = duo.view, n = active(), shown = n && !el.sheet.hidden;
  const title = v.kind === "note" ? (duoNote() || {}).title || "Sans titre" : v.title;
  h.querySelector(".duo-title").textContent = title;
  h.querySelector(".duo-ic").innerHTML = svg(v.icon || "fileText");
  duo.heads.main.querySelector(".duo-title").textContent = shown ? n.title || "Sans titre" : "Aucune note";
  duo.heads.main.querySelector(".duo-ic").innerHTML = svg(shown && isPlainNote(n) ? "code" : "fileText");
  duo.closeMain.hidden = v.kind !== "note";
}
const duoNote = () => (duo.view && duo.view.kind === "note" ? state.notes.find((x) => x.id === duo.view.id) || null : null);

/** Ferme le volet. */
function duoClose() {
  const v = duo.view;
  if (!v) return;
  duo.view = null;
  duo.seq++;
  duo.side.replaceChildren();
  duo.heads.side.querySelector(".duo-acts").replaceChildren();
  duoLayout();
  if (v.onClose) { try { v.onClose(); } catch (e) { console.error(e); } }
  dispatchEvent(new Event("resize"));
}
/** Ferme le côté de l'éditeur : l'autre note prend toute la place. */
async function duoCloseMain() {
  if (duo.view && duo.view.kind === "note" && await duoActivate(null)) duoClose();
}
function duoFocusSide() {
  if (!duo.view) return;
  if (duo.view.kind === "note") duoActivate(null); else { const f = duo.view.el.querySelector("[tabindex], button, input") || duo.view.el; f.focus({ preventScroll: true }); }
}

/** Montre un élément dans le volet : { title, icon, el, onClose, place: "left" | "right" }. */
function duoOpen(o) {
  duoClose();
  if (o.place) { duo.flip = o.place === "left"; duoSave(); }
  const v = duo.view = { kind: o.kind || "view", id: o.id, el: o.el, title: String(o.title || ""), icon: o.icon, onClose: o.onClose };
  duo.side.replaceChildren(v.el);
  duoLayout();
  dispatchEvent(new Event("resize"));
  return {
    get visible() { return duo.view === v; },
    setTitle(t) { v.title = String(t || ""); if (duo.view === v) duoLayout(); },
    close() { if (duo.view === v) duoClose(); },
  };
}

/* ---------- une autre note ---------- */

/** Place d'un point du texte : bloc de l'éditeur (rang) et nombre de caractères avant lui. */
function duoPoint(host, node, offset) {
  let b = node;
  while (b && b.parentNode !== host) b = b.parentNode;
  if (!b || b.nodeType !== Node.ELEMENT_NODE) return null;
  const r = document.createRange();
  r.selectNodeContents(b);
  try { r.setEnd(node, offset); } catch { return null; }
  // un schéma ou une formule remplace plusieurs lignes : on se place à la première
  const prev = b.previousElementSibling;
  const i = b.dataset.duo != null ? +b.dataset.duo : prev && prev.dataset.duo != null ? +prev.dataset.duo + 1 : 0;
  return { i, at: r.toString().length };
}
function duoSetCaret(p) {
  const b = el.editor.children[p.i];
  if (!b) return;
  const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
  let at = p.at, last = null;
  while (w.nextNode()) {
    last = w.currentNode;
    if (at <= last.data.length) break;
    at -= last.data.length;
  }
  const r = document.createRange();
  if (last) r.setStart(last, Math.min(at, last.data.length)); else r.setStart(b, 0);
  r.collapse(true);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

/** Copie affichée d'une note. */
function duoSheet(n) {
  const art = document.createElement("article");
  art.className = "sheet duo-note";
  const t = document.createElement("input");
  t.className = "title"; t.readOnly = true; t.tabIndex = -1; t.value = n.title; t.placeholder = "Titre"; t.setAttribute("aria-label", "Titre");
  const meta = document.createElement("div");
  meta.className = "meta";
  art.append(t, meta);
  const say = (icon, text) => { const p = document.createElement("div"); p.className = "duo-msg"; p.innerHTML = svg(icon); const s = document.createElement("span"); s.textContent = text; p.append(s); art.append(p); };
  if (typeof isSealed === "function" && isSealed(n) && !n.unlocked) {
    meta.textContent = "Note verrouillée";
    say("lock", "Clique pour l'ouvrir avec son mot de passe.");
    return art;
  }
  if (typeof extEditorFor === "function" && extEditorFor(n)) {
    meta.textContent = `Modifiée ${relTime(n.updated)}`;
    say("edit", "Clique pour l'ouvrir dans son éditeur.");
    return art;
  }
  if (isPlainNote(n)) {
    const text = blocksText(n.blocks || []), lang = noteLang(n), lines = text.split("\n").length;
    meta.textContent = `Modifiée ${relTime(n.updated)} · ${lang.name} · ${lines} ligne${lines > 1 ? "s" : ""}`;
    const box = document.createElement("div");
    box.className = "duo-code";
    const nums = document.createElement("pre"), pre = document.createElement("pre");
    nums.className = "duo-nums"; nums.setAttribute("aria-hidden", "true");
    nums.textContent = Array.from({ length: Math.min(lines, 20000) }, (_, i) => i + 1).join("\n");
    if (text.length < 200000) pre.innerHTML = NotesCode.highlight(text, lang); else pre.textContent = text;
    box.append(nums, pre);
    art.append(box);
    return art;
  }
  const w = words(n.blocks || []);
  meta.textContent = `Modifiée ${relTime(n.updated)} · ${w} mot${w > 1 ? "s" : ""}`;
  const ed = document.createElement("div");
  ed.className = "editor";
  ed.append(blocksToDom(n.blocks || []));
  [...ed.children].forEach((c, i) => { c.dataset.duo = i; });
  // images : `imageEl` cherche celles de la note ouverte
  ed.querySelectorAll(".img-block").forEach((x) => { const u = imgCache.get(`${n.id}|${x.dataset.img}`), img = x.querySelector("img"); if (u) img.src = u; else img.removeAttribute("src"); x.querySelector(".img-grip")?.remove(); });
  art.append(ed);
  return art;
}

/** (Re)dessine la note du volet ; images, formules et schémas arrivent ensuite. */
async function duoRender(keep = true) {
  const v = duo.view;
  if (!v || v.kind !== "note") return;
  const n = duoNote();
  if (!n) { duoClose(); return; }
  const seq = ++duo.seq, box = v.el;
  const top = keep ? box.scrollTop : v.scroll || 0;
  box.classList.toggle("code", isPlainNote(n));
  const put = (art) => { box.replaceChildren(art); box.scrollTop = top; };
  const art = duoSheet(n);
  put(art);
  duoLayout();
  const ed = art.querySelector(".editor");
  if (!ed) return;
  const here = () => duo.view === v && duo.seq === seq;
  if (ed.querySelector(".img-block")) {
    await loadNoteImages(n);
    if (!here()) return;
    ed.querySelectorAll(".img-block").forEach((x) => { const u = imgCache.get(`${n.id}|${x.dataset.img}`) || (/^https?:\/\//i.test(x.dataset.img) ? x.dataset.img : ""); if (u) x.querySelector("img").src = u; });
    box.scrollTop = top;
  }
  if (typeof rdStatic === "function" && isMdNote(n)) {
    await rdStatic(ed, n, here);
    if (here() && Math.abs(box.scrollTop - top) < 2) box.scrollTop = top;
  }
}

/** Met la note `id` dans le volet. */
async function duoOpenNote(id, o = {}) {
  if (id === state.activeId && !el.sheet.hidden) {
    // déjà dans l'éditeur : elle passe à côté, une autre note déjà ouverte prend sa place
    const other = typeof tabs !== "undefined" ? tabs.list.map((t) => t.id).filter((x) => x !== id && state.notes.some((n) => n.id === x)).pop() : null;
    if (other == null) { toast("Cette note est déjà ouverte. Ouvre-en une autre pour les mettre côte à côte.", "info"); return null; }
    if (duo.view) duoClose();
    await selectNote(other, false);
    if (state.activeId !== other) return null;
  }
  try { upsert(await invoke("get_note", { id })); } catch (e) { toast(String(e), "error"); return null; }
  const box = document.createElement("div");
  box.className = "page duo-page";
  box.tabIndex = 0;
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", "Autre note : Entrée ou clic pour y écrire");
  const h = duoOpen({ kind: "note", id, el: box, icon: "fileText", onClose: o.onClose, place: o.place });
  duo.view.scroll = o.scroll || 0;
  await duoRender(false);
  return h;
}

/** Échange les rôles : la note du volet passe dans l'éditeur, au même endroit de l'écran. */
let duoBusy = false;
async function duoActivate(point) {
  const v = duo.view, to = duoNote();
  if (!v || !to || duoBusy) return false;
  duoBusy = true;
  try {
    const from = state.activeId != null && !el.sheet.hidden ? state.activeId : null;
    const page = document.getElementById("page");
    const scroll = v.el.scrollTop, mine = page.scrollTop;
    await flush();
    v.id = from;
    await duoSelect(to.id, false);
    if (state.activeId !== to.id) { v.id = to.id; return false; }
    if (typeof tabsSchedule === "function") tabsSchedule();
    duo.flip = !duo.flip;
    duoSave();
    if (from == null) duoClose();
    else { v.scroll = mine; duoLayout(); duoRender(false); }
    page.scrollTop = scroll;
    if (!to.readonly) duoFocusEditor();
    if (point && !el.editor.hidden) duoSetCaret(point);
    page.scrollTop = scroll;
    dispatchEvent(new Event("resize"));
    return true;
  } finally { duoBusy = false; }
}
duo.side.addEventListener("click", (e) => {
  if (!duo.view || duo.view.kind !== "note" || e.button) return;
  if (!getSelection().isCollapsed) return; // du texte vient d'être sélectionné : pour le copier
  e.preventDefault();
  const host = duo.side.querySelector(".duo-note > .editor");
  let p = null;
  if (host && host.contains(e.target)) {
    const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
    p = r && host.contains(r.startContainer) ? duoPoint(host, r.startContainer, r.startOffset) : null;
  }
  duoActivate(p);
});
duo.side.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === duo.view?.el && duo.view.kind === "note") { e.preventDefault(); duoActivate(null); } });

/* ---------- suivre ce qui change ailleurs ---------- */
// ouvrir la note déjà affichée dans le volet : on y va, au lieu de l'avoir deux fois
const duoSelect = selectNote;
selectNote = async function (id, animate) {
  if (duo.view && duo.view.kind === "note" && duo.view.id === id && !duoBusy) { await flush(); if (await duoActivate(null)) return; }
  return duoSelect(id, animate);
};
let duoTimer = null;
const duoSoon = () => { clearTimeout(duoTimer); duoTimer = setTimeout(() => { if (duo.view && duo.view.kind === "note" && !duoBusy) duoRender(); }, 60); };
const duoUpsert = upsert;
upsert = function (n) { duoUpsert(n); if (duo.view && duo.view.id === n.id && duo.view.kind === "note" && !duoBusy) duoSoon(); };
const duoShow = showEditor;
showEditor = function (on) { duoShow(on); if (duo.view) duoLayout(); };
el.title.addEventListener("input", () => { if (duo.view) duo.heads.main.querySelector(".duo-title").textContent = el.title.value || "Sans titre"; });
const duoList = renderList;
renderList = function (...a) { const r = duoList(...a); if (duo.view && duo.view.kind === "note" && !duoBusy && !duoNote()) duoClose(); return r; };
// une note verrouillée se referme : sa copie est vidée tout de suite
const duoForget = forgetSealed;
forgetSealed = function (id) {
  if (duo.view && duo.view.kind === "note" && duo.view.id === id) duo.side.querySelector(".duo-page").replaceChildren();
  duoForget(id);
  if (duo.view && duo.view.id === id) duoRender(false);
};
// fichier modifié ailleurs pendant qu'on était dans une autre fenêtre
addEventListener("focus", async () => {
  const n = duoNote();
  if (!n || duoBusy) return;
  const fresh = await invoke("get_note", { id: n.id }).catch(() => null);
  if (fresh && duo.view && duo.view.id === n.id && !duoBusy && JSON.stringify(fresh.blocks) !== JSON.stringify(n.blocks)) upsert(fresh);
});

/* ---------- onglet glissé à côté (une extension l'accepte : notes.side.onTabDrop) ---------- */
let duoDropFn = null, duoZone = null;
/** Pendant le glissement d'un onglet : montre le côté visé ; renvoie vrai si on est au-dessus. */
function duoTabOver(e) {
  if (!duoDropFn || document.querySelector(".main:is(.kanban-open, .view-open)")) return false;
  const r = duo.el.getBoundingClientRect();
  const on = e && e.clientX > r.left && e.clientX < r.right && e.clientY > r.top + 8 && e.clientY < r.bottom;
  if (!on) { if (duoZone) { duoZone.remove(); duoZone = null; } return false; }
  if (!duoZone) { duoZone = document.createElement("div"); duoZone.className = "duo-zone"; duo.el.append(duoZone); }
  duoZone.dataset.place = e.clientX < r.left + r.width / 2 ? "left" : "right";
  return true;
}
function duoTabDrop(e, id) {
  const ok = duoTabOver(e), place = duoZone && duoZone.dataset.place;
  duoTabOver(null);
  if (ok && duoDropFn) duoDropFn(id, place);
  return ok;
}
