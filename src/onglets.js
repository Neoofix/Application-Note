"use strict";
/* ================== Onglets des notes ==================
   Une note ouverte = un onglet, au-dessus de l'éditeur (comme dans Visual Studio Code).
   - Ouvrir une note (liste, arbre du projet, lien [[…]], « Ouvrir »…) ajoute son onglet à droite
     de l'onglet actif ; l'onglet actif suit la note affichée.
   - Clic : afficher la note ; clic du milieu ou × : fermer ; glisser : changer l'ordre.
   - Clic droit : épingler (l'onglet reste à gauche et n'est pas fermé par « Fermer les autres »),
     fermer, fermer les autres, fermer les onglets à droite, fermer tout.
   - Clavier : Ctrl+Tab / Ctrl+Maj+Tab (et Ctrl+PgSuiv / PgPréc), Ctrl+W (fermer),
     Ctrl+Maj+T (rouvrir le dernier onglet fermé).
   - Une note supprimée, ou une note d'un projet fermé, perd son onglet.
   - Retenus dans localStorage (`notes.onglets`) et rouverts au lancement ; désactivables dans
     Paramètres › Apparence (`notes.onglets.actifs` = "0").
   Rien n'est changé dans main.js : on suit les fonctions qui affichent une note (renderNote,
   showEditor, renderList, markActiveCard, setSave) en les enveloppant. */

const TABS_KEY = "notes.onglets";
const TABS_ON_KEY = "notes.onglets.actifs";
const tabs = {
  /** [{ id, pinned }] dans l'ordre affiché (épinglés d'abord) */
  list: [],
  restored: false,
  /** dernier onglet actif (le nouvel onglet se place à sa droite) */
  last: null,
  /** onglets fermés (Ctrl+Maj+T) */
  closed: [],
  raf: 0,
  /** changement d'espace de travail en cours (espaces.js) : la barre n'est redessinée qu'à la fin */
  hold: false,
  bar: null,
  strip: null,
};
const tabsEnabled = () => localStorage.getItem(TABS_ON_KEY) !== "0";
function tabsSetEnabled(on) {
  localStorage.setItem(TABS_ON_KEY, on ? "1" : "0");
  tabsSync();
}
function tabsLoad() {
  try { return JSON.parse(localStorage.getItem(TABS_KEY) || "{}") || {}; } catch { return {}; }
}
function tabsSave() {
  if (!tabs.restored) return;
  localStorage.setItem(TABS_KEY, JSON.stringify({ list: tabs.list, active: state.activeId ?? null }));
}
/** Onglets du dernier lancement (une fois les notes chargées). */
function tabsRestore() {
  if (tabs.restored) return;
  tabs.restored = true;
  const d = tabsLoad(), seen = new Set();
  tabs.list = (Array.isArray(d.list) ? d.list : [])
    .filter((t) => t && state.notes.some((n) => n.id === t.id) && !seen.has(t.id) && seen.add(t.id))
    .map((t) => ({ id: t.id, pinned: !!t.pinned }));
  tabsSortPinned();
}
/** Note à afficher au démarrage (main.js, start) : celle de l'onglet actif au dernier lancement. */
function tabsStartNote() {
  tabsRestore();
  if (!tabsEnabled()) return null;
  const a = tabsLoad().active;
  const n = state.notes.find((x) => x.id === a);
  return n && tabs.list.some((t) => t.id === a) && !(inAnyProject(n) && !inProject(n)) ? a : null;
}
const tabsSortPinned = () => { tabs.list = [...tabs.list.filter((t) => t.pinned), ...tabs.list.filter((t) => !t.pinned)]; };
const tabsNote = (id) => state.notes.find((n) => n.id === id);
/** Note d'un projet qui n'est pas ouvert (projet fermé) : pas d'onglet. */
const tabsOrphan = (n) => inAnyProject(n) && !inProject(n);

/* ---------- suivre la note affichée ---------- */
function tabsSchedule() {
  if (tabs.raf || tabs.hold) return;
  tabs.raf = requestAnimationFrame(() => { tabs.raf = 0; tabsSync(); });
}
function tabsSync() {
  if (tabs.hold) return;
  const a = !el.sheet.hidden ? state.activeId : null;
  if (!tabs.restored) {
    if (a == null) { tabsRender(); return; }
    tabsRestore();
  }
  // notes supprimées, notes des projets fermés
  tabs.list = tabs.list.filter((t) => { const n = tabsNote(t.id); return n && (t.id === a || !tabsOrphan(n)); });
  if (a != null && !tabs.list.some((t) => t.id === a)) {
    const pinned = tabs.list.filter((t) => t.pinned).length;
    const i = tabs.list.findIndex((t) => t.id === tabs.last);
    tabs.list.splice(Math.max(pinned, i >= 0 ? i + 1 : tabs.list.length), 0, { id: a, pinned: false });
  }
  if (a != null) tabs.last = a;
  tabsRender();
  tabsSave();
}

/* ---------- affichage ---------- */
function tabsBarEl() {
  if (tabs.bar) return tabs.bar;
  const bar = document.createElement("div");
  bar.className = "tabs-bar";
  bar.id = "tabsBar";
  bar.setAttribute("role", "tablist");
  bar.setAttribute("aria-label", "Notes ouvertes");
  bar.hidden = true;
  bar.innerHTML = `<div class="tabs-strip"></div>`;
  document.querySelector(".main .topbar").after(bar);
  tabs.bar = bar;
  tabs.strip = bar.querySelector(".tabs-strip");
  tabsBind(bar);
  return bar;
}
function tabIconHtml(n) {
  const ext = noteExt(n);
  return typeof fileIcon === "function" ? fileIcon(ext) : `<span class="fi">${svg("fileText")}</span>`;
}
function tabDot(n) {
  if (n.id === state.activeId && state.dirty) return `<span class="tab-dot" data-tip="Modifications en cours d'enregistrement"></span>`;
  if (!n.path && !n.readonly) return `<span class="tab-dot ring" data-tip="Pas encore de fichier : « Enregistrer » le crée"></span>`;
  return "";
}
/** Onglets qui ne sont pas des notes (tableau, vue d'une extension), à droite des notes : fonctions qui
    renvoient [{ name, icon, tip, on, cls, open, close }]. `on` : elle est affichée à la place de l'éditeur. */
const tabsExtras = [];
/** Deuxième onglet d'une note (texte brut ou aperçu : lecteur.js), collé au sien : `(note) => { name, icon, tip, on, open, close }` ou rien. */
let tabsPair = null;
function tabsExtraEl(o) {
  const t = document.createElement("div");
  t.className = `tab ${o.cls || ""}${o.on ? " on" : ""}`;
  t.setAttribute("role", "tab");
  t.setAttribute("aria-selected", String(!!o.on));
  t.dataset.tip = o.tip || o.name;
  t.innerHTML = `<span class="tab-ic">${svg(o.icon)}</span><span class="tab-name">${esc(o.name)}</span><button type="button" class="tab-x" data-tip="Fermer (Ctrl+W)" aria-label="Fermer « ${esc(o.name)} »">${svg("x")}</button>`;
  // pas de glisser ni de menu des notes sur cet onglet
  t.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (e.button === 1) e.preventDefault(); });
  t.addEventListener("click", (e) => { e.stopPropagation(); if (e.target.closest(".tab-x")) o.close(); else o.open(); });
  t.addEventListener("auxclick", (e) => { e.stopPropagation(); if (e.button === 1) { e.preventDefault(); o.close(); } });
  t.addEventListener("contextmenu", (e) => { e.stopPropagation(); e.preventDefault(); });
  return t;
}
function tabsRender() {
  if (tabs.hold) return;
  const bar = tabsBarEl(), extras = tabsExtras.flatMap((f) => f());
  const show = tabsEnabled() && tabs.list.length + extras.length > 0;
  bar.hidden = !show;
  if (!show) return;
  const covered = typeof extViews !== "undefined" && extViews.shown;
  const a = !el.sheet.hidden && !covered && !extras.some((x) => x.on) ? state.activeId : null;
  tabs.strip.innerHTML = tabs.list.map((t) => {
    const n = tabsNote(t.id);
    if (!n) return "";
    const title = (n.title || "").trim() || "Sans titre";
    const tip = n.path || "Note sans fichier";
    return `<div class="tab${t.id === a ? " on" : ""}${t.pinned ? " pinned" : ""}" role="tab" aria-selected="${t.id === a}" data-id="${t.id}" data-tip="${esc(tip)}">`
      + `<span class="tab-ic">${tabIconHtml(n)}</span><span class="tab-name">${esc(title)}</span>${tabDot(n)}`
      + (t.pinned
        ? `<button type="button" class="tab-x pin" data-act="unpin" data-tip="Détacher l'onglet" aria-label="Détacher l'onglet">${svg("pin")}</button>`
        : `<button type="button" class="tab-x" data-act="close" data-tip="Fermer (Ctrl+W)" aria-label="Fermer l'onglet">${svg("x")}</button>`)
      + `</div>`;
  }).join("");
  if (tabsPair) for (const t of tabs.strip.querySelectorAll(".tab[data-id]")) {
    const p = tabsPair(tabsNote(+t.dataset.id));
    if (p) { t.classList.add("paired"); t.after(tabsExtraEl(p)); }
  }
  tabs.strip.append(...extras.map(tabsExtraEl));
  const on = tabs.strip.querySelector(".tab.on");
  if (on) {
    const s = tabs.strip, l = on.offsetLeft - s.offsetLeft, r = l + on.offsetWidth;
    if (l < s.scrollLeft) s.scrollLeft = l - 8;
    else if (r > s.scrollLeft + s.clientWidth) s.scrollLeft = r - s.clientWidth + 8;
  }
}
/** Point « modifié » de l'onglet actif (appelé à chaque changement d'état d'enregistrement). */
function tabsDotRefresh() {
  if (!tabs.strip || tabs.bar.hidden) return;
  const t = tabs.strip.querySelector(".tab.on");
  const n = t && tabsNote(+t.dataset.id);
  if (!n) return;
  const html = tabDot(n), cur = t.querySelector(".tab-dot");
  if ((cur ? cur.outerHTML : "") === html) return;
  cur?.remove();
  if (html) t.querySelector(".tab-name").insertAdjacentHTML("afterend", html);
}

/* ---------- actions ---------- */
async function tabsOpen(id) {
  if (id === state.activeId && !el.sheet.hidden) return;
  await selectNote(id);
}
/** Ferme des onglets ; si l'onglet actif part, on affiche son voisin (droite, sinon gauche). */
async function tabsClose(ids) {
  ids = new Set(ids);
  if (!ids.size) return;
  const a = !el.sheet.hidden ? state.activeId : null;
  const old = tabs.list;
  for (const t of old) if (ids.has(t.id)) tabs.closed.push(t.id);
  tabs.closed = tabs.closed.slice(-20);
  tabs.list = old.filter((t) => !ids.has(t.id));
  if (a != null && ids.has(a)) {
    const i = old.findIndex((t) => t.id === a);
    const next = old.slice(i + 1).find((t) => !ids.has(t.id)) || old.slice(0, i).reverse().find((t) => !ids.has(t.id));
    tabs.last = next ? next.id : null;
    if (next) await selectNote(next.id);
    else {
      await flush();
      if (typeof closeEditor === "function") closeEditor(); else showEditor(false);
    }
  }
  tabsRender();
  tabsSave();
}
async function tabsReopen() {
  while (tabs.closed.length) {
    const id = tabs.closed.pop();
    if (tabsNote(id) && !tabs.list.some((t) => t.id === id)) { await selectNote(id); return; }
  }
  toast("Aucun onglet fermé à rouvrir.", "info");
}
function tabsPin(id, pinned) {
  const t = tabs.list.find((x) => x.id === id);
  if (!t) return;
  t.pinned = pinned;
  // épinglé : rejoint les autres épinglés ; détaché : premier des onglets normaux
  tabs.list = tabs.list.filter((x) => x !== t);
  const p = tabs.list.filter((x) => x.pinned).length;
  tabs.list.splice(p, 0, t);
  tabsRender();
  tabsSave();
}
function tabsCycle(dir) {
  // dans l'ordre affiché : notes, deuxièmes onglets, fichiers, tableau
  const all = tabs.strip ? [...tabs.strip.querySelectorAll(".tab")] : [];
  if (all.length < 2) return;
  const next = all[(all.findIndex((t) => t.classList.contains("on")) + dir + all.length) % all.length];
  if (next.dataset.id) tabsOpen(+next.dataset.id); else next.click();
}
function tabsMenu(id, at) {
  const i = tabs.list.findIndex((t) => t.id === id), t = tabs.list[i];
  if (!t) return;
  const n = tabsNote(id);
  const others = tabs.list.filter((x) => x.id !== id && !x.pinned).map((x) => x.id);
  const right = tabs.list.slice(i + 1).filter((x) => !x.pinned).map((x) => x.id);
  const items = [
    { label: "Fermer", icon: "x", key: "Ctrl+W", fn: () => tabsClose([id]) },
    { label: "Fermer les autres onglets", icon: "close", disabled: !others.length, fn: () => tabsClose(others) },
    { label: "Fermer les onglets à droite", icon: "chevronRight", disabled: !right.length, fn: () => tabsClose(right) },
    { label: "Fermer tous les onglets", icon: "close", fn: () => tabsClose(tabs.list.filter((x) => !x.pinned).map((x) => x.id)) },
    null,
    t.pinned ? { label: "Détacher l'onglet", icon: "pinOff", fn: () => tabsPin(id, false) } : { label: "Épingler l'onglet", icon: "pin", fn: () => tabsPin(id, true) },
    { label: "Rouvrir l'onglet fermé", icon: "undo", key: "Ctrl+Maj+T", disabled: !tabs.closed.length, fn: tabsReopen },
  ];
  if (n && typeof hiAction === "function") items.push(null, hiAction(n));
  if (n && n.path) items.push(null,
    { label: "Copier le chemin", icon: "copy", fn: () => navigator.clipboard.writeText(n.path).then(() => toast("Chemin copié", "ok")).catch(() => toast("Impossible de copier.", "error")) },
    { label: "Afficher dans le dossier", icon: "folderOpen", fn: () => invoke("show_in_folder", { path: n.path }).catch((e) => toast(String(e), "error")) });
  if (n && typeof extMenuItems === "function") {
    const more = [...shareItems(n), ...extMenuItems("tab", { id, title: n.title, path: n.path || null, locked: !!n.sealed })];
    if (more.length) items.push(null, ...more);
  }
  openMenu(items, at, "left");
}

/* ---------- souris : clic, clic du milieu, glisser, clic droit, molette ---------- */
function tabsBind(bar) {
  const strip = bar.querySelector(".tabs-strip");
  let drag = null;
  strip.addEventListener("pointerdown", (e) => {
    const tab = e.target.closest(".tab[data-id]");
    if (!tab) return;
    if (e.button === 1) { e.preventDefault(); return; } // pas de défilement automatique
    if (e.button !== 0 || e.target.closest(".tab-x")) return;
    drag = { tab, id: +tab.dataset.id, x0: e.clientX, y0: e.clientY, on: false, pointer: e.pointerId };
  });
  document.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.on) {
      if (Math.abs(e.clientX - drag.x0) < 6 && Math.abs(e.clientY - drag.y0) < 12) return;
      drag.on = true;
      hideTip();
      try { drag.tab.setPointerCapture(drag.pointer); } catch { /* ignoré */ }
      drag.tab.classList.add("dragging");
      document.body.classList.add("tabs-dragging");
    }
    if (typeof duoTabOver === "function" && duoTabOver(e)) return; // déposé à côté de l'éditeur (duo.js)
    // l'onglet passe devant / derrière ses voisins du même groupe (épinglés ou non)
    const pinned = drag.tab.classList.contains("pinned");
    const same = [...strip.querySelectorAll(".tab[data-id]")].filter((t) => t !== drag.tab && t.classList.contains("pinned") === pinned);
    const after = same.find((t) => { const r = t.getBoundingClientRect(); return e.clientX < r.left + r.width / 2; });
    if (after) { if (drag.tab.nextElementSibling !== after) strip.insertBefore(drag.tab, after); }
    else if (same.length) { const last = same[same.length - 1]; if (last.nextElementSibling !== drag.tab) last.after(drag.tab); }
    // défilement au bord
    const r = strip.getBoundingClientRect();
    if (e.clientX < r.left + 24) strip.scrollLeft -= 12;
    else if (e.clientX > r.right - 24) strip.scrollLeft += 12;
  });
  const end = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.on) {
      if (typeof duoTabDrop === "function") { if (e.type === "pointerup") duoTabDrop(e, d.id); else duoTabOver(null); }
      d.tab.classList.remove("dragging");
      document.body.classList.remove("tabs-dragging");
      const order = [...strip.querySelectorAll(".tab[data-id]")].map((t) => +t.dataset.id);
      tabs.list.sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id));
      tabsRender();
      tabsSave();
    } else if (e.type === "pointerup") tabsOpen(d.id);
  };
  document.addEventListener("pointerup", end);
  document.addEventListener("pointercancel", end);
  strip.addEventListener("click", (e) => {
    const x = e.target.closest(".tab-x");
    if (!x) return;
    e.stopPropagation();
    const id = +x.closest(".tab").dataset.id;
    if (x.dataset.act === "unpin") tabsPin(id, false); else tabsClose([id]);
  });
  strip.addEventListener("auxclick", (e) => {
    const tab = e.target.closest(".tab");
    if (e.button !== 1 || !tab) return;
    e.preventDefault();
    if (!tab.classList.contains("pinned")) tabsClose([+tab.dataset.id]);
  });
  strip.addEventListener("contextmenu", (e) => {
    const tab = e.target.closest(".tab");
    if (!tab) return;
    e.preventDefault();
    tabsMenu(+tab.dataset.id, { x: e.clientX, y: e.clientY });
  });
  // molette verticale = défilement horizontal des onglets
  strip.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.preventDefault();
    strip.scrollLeft += e.deltaY;
  }, { passive: false });
}

/* ---------- clavier ---------- */
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !tabsEnabled()) return;
  if (document.querySelector(".tour, .backdrop")) return; // visite guidée ou fenêtre ouverte
  if (e.target && e.target.closest && e.target.closest("#customHost")) return;
  const k = e.key.toLowerCase();
  let act = null;
  if (e.key === "Tab") act = () => tabsCycle(e.shiftKey ? -1 : 1);
  else if (!e.shiftKey && (e.key === "PageDown" || e.key === "PageUp")) act = () => tabsCycle(e.key === "PageDown" ? 1 : -1);
  else if (!e.shiftKey && (k === "w" || e.code === "KeyW")) act = () => { const a = !el.sheet.hidden ? state.activeId : null; if (a != null) tabsClose([a]); };
  else if (e.shiftKey && (k === "t" || e.code === "KeyT")) act = tabsReopen;
  if (!act) return;
  e.preventDefault();
  e.stopPropagation();
  act();
}, true);

/* ---------- suivre main.js sans le modifier ---------- */
for (const name of ["renderNote", "showEditor", "renderList", "markActiveCard"]) {
  const f = window[name];
  if (typeof f === "function") window[name] = function (...a) { const r = f.apply(this, a); tabsSchedule(); return r; };
}
{
  const f = window.setSave;
  if (typeof f === "function") window.setSave = function (...a) { const r = f.apply(this, a); tabsDotRefresh(); return r; };
}
// le titre change pendant la frappe : nom de l'onglet à jour
el.title.addEventListener("input", () => {
  const t = tabs.strip && tabs.strip.querySelector(".tab.on .tab-name");
  if (t) t.textContent = el.title.value.trim() || "Sans titre";
});

if (typeof BUILTIN_COMMANDS !== "undefined") BUILTIN_COMMANDS.push(
  ["onglet-fermer", "Fermer l'onglet (Ctrl+W)", () => { const a = !el.sheet.hidden ? state.activeId : null; if (a != null) tabsClose([a]); }],
  ["onglet-rouvrir", "Rouvrir l'onglet fermé (Ctrl+Maj+T)", () => tabsReopen()],
  ["onglets-autres", "Fermer les autres onglets", () => tabsClose(tabs.list.filter((x) => x.id !== state.activeId && !x.pinned).map((x) => x.id))],
  ["onglet-epingler", "Épingler / détacher l'onglet", () => { const t = tabs.list.find((x) => x.id === state.activeId); if (t) tabsPin(t.id, !t.pinned); }],
  ["onglets", "Afficher / masquer les onglets", () => tabsSetEnabled(!tabsEnabled())],
);
if (typeof SHORTCUTS !== "undefined") SHORTCUTS.push(
  ["Ctrl + Tab", "Onglet suivant (Maj : précédent)"], ["Ctrl + W", "Fermer l'onglet"], ["Ctrl + Maj + T", "Rouvrir l'onglet fermé"],
);

tabsBarEl();
