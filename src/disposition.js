"use strict";
/* ================== Disposition de la fenêtre (comme dans Visual Studio) ==================
   Cinq zones se déplacent : la barre latérale (Notes / Projets), la barre du haut, la barre d'outils,
   la console et le panneau des extensions (#sidePanel). Elles vont où l'on veut autour de l'éditeur :
   à gauche, à droite, en haut, en bas, les unes sous les autres ou côte à côte, ou à part.
   - `lay.tree` : l'arbre des places. Un groupe `{ d: "row" | "col", c: [...] }` met ses éléments côte à
     côte ou l'un sous l'autre ; une feuille est une zone, "tabs" (les onglets) ou "main" (l'éditeur,
     qui prend la place restante). `layCompute` en tire les rectangles ; les éléments ne changent pas
     de place dans la page, ils sont seulement posés (`position: absolute`).
   - Déplacer : glisser l'en-tête d'une zone (ou sa poignée ⠿). Au bord de la fenêtre, elle s'empile
     avec ce qui s'y trouve ; au-dessus d'une zone, elle se met du côté le plus proche ; ailleurs, elle
     part dans une fenêtre à part (`lay.float`). Les barres, elles, flottent dans Notes.
   - Une zone à part garde sa place dans l'arbre : « Remettre dans Notes », double-clic sur son en-tête
     ou fermer sa fenêtre l'y remet. La prendre et la glisser sur Notes montre de nouveau les places.
   - Taille : on tire le trait entre deux zones. Double-clic sur le trait : la zone se replie.
   - Tout est retenu dans localStorage (`notes.disposition`).
   Vraies fenêtres : fenetres.js et src-tauri/src/fenetres.rs (sinon la zone flotte dans Notes).
   Raccourcis : Ctrl+Maj+B (barre latérale ; Ctrl+B = gras), Ctrl+J (console). */

/* ================== Calcul (sans la page) ================== */
const LAY_STRIP = 46; // largeur d'une zone repliée
const layLeaf = (n) => typeof n === "string";
const layHas = (n, id) => n === id || (!layLeaf(n) && n.c.some((k) => layHas(k, id)));
const layLeaves = (n) => (layLeaf(n) ? [n] : n.c.flatMap(layLeaves));
const layCopy = (n) => (layLeaf(n) ? n : { d: n.d, c: n.c.map(layCopy) });
/** Range l'arbre : groupes vides ou d'un seul élément retirés, groupes du même sens réunis. */
function layTidy(n) {
  if (layLeaf(n)) return n;
  const c = n.c.map(layTidy).filter(Boolean).flatMap((k) => (!layLeaf(k) && k.d === n.d ? k.c : [k]));
  return c.length > 1 ? { d: n.d, c } : c[0] || null;
}
function layWithout(n, id) {
  const cut = (k) => (layLeaf(k) ? (k === id ? null : k) : { d: k.d, c: k.c.map(cut).filter(Boolean) });
  return layTidy(cut(n));
}
/** Met `id` à côté de `ref` (feuille ou groupe de cet arbre) : "left", "right", "top" ou "bottom". */
function layInsert(tree, id, ref, side) {
  const d = side === "left" || side === "right" ? "row" : "col", before = side === "left" || side === "top";
  const put = (n) => {
    if (n === ref) return { d, c: before ? [id, n] : [n, id] };
    return layLeaf(n) ? n : { d: n.d, c: n.c.map(put) };
  };
  return layTidy(put(tree));
}
/** Groupes traversés de la racine jusqu'à l'éditeur. */
function layPath(tree) {
  const out = [];
  for (let n = tree; !layLeaf(n); n = n.c.find((k) => layHas(k, "main"))) out.push(n);
  return out;
}
const LAY_BARS = ["top", "tabs", "tools"];
/** Place au bord `side` (`tree` sans la zone) : empilée avec les zones qui s'y trouvent déjà. */
function laySpot(tree, id, side) {
  const across = side === "left" || side === "right", axis = across ? "row" : "col", path = layPath(tree);
  if (id === "tools") return { ref: "main", side };
  const outer = path.find((g) => g.d === "col") || "main"; // la colonne de l'éditeur
  if (id === "top") return { ref: outer, side };
  for (const g of path) {
    if (g.d !== axis) continue;
    const m = g.c.findIndex((k) => layHas(k, "main"));
    const list = (side === "left" || side === "top" ? g.c.slice(0, m) : g.c.slice(m + 1).reverse()).filter((k) => layLeaves(k).some((z) => !LAY_BARS.includes(z)));
    if (list.length) return { ref: list[0], side: across ? "bottom" : "right" };
  }
  return { ref: across ? tree : outer, side };
}
/** De quel côté de l'éditeur est la zone ? */
function laySideOf(tree, id) {
  for (const g of layPath(tree)) {
    const i = g.c.findIndex((k) => layHas(k, id)), m = g.c.findIndex((k) => layHas(k, "main"));
    if (i !== m) return g.d === "row" ? (i < m ? "left" : "right") : i < m ? "top" : "bottom";
  }
  return null;
}
/** Arbre lu dans les réglages : chaque zone une fois, et une seule. */
function layValid(tree) {
  let n = 0;
  const ok = (k, deep) => (layLeaf(k) ? ++n < 40 : !!k && typeof k === "object" && deep < 12 && ["row", "col"].includes(k.d) && Array.isArray(k.c) && k.c.length > 0 && k.c.length < 20 && k.c.every((x) => ok(x, deep + 1)));
  return ok(tree, 0) && layLeaves(tree).sort().join() === "con,main,panel,side,tabs,tools,top";
}
/**
 * Rectangles des zones affichées et traits entre elles.
 * `info(id)` : { on, bar, min, w, h, minW, minH, auto(axe, travers) } (tailles voulues, en pixels).
 */
function layCompute(tree, W, H, info) {
  const rects = {}, seps = [];
  const on = (n) => (layLeaf(n) ? !!info(n).on : n.c.some(on));
  const folded = (n) => layLeaves(n).filter(on).every((z) => info(z).min);
  const stiff = (n, axis, cross) => layLeaf(n) && (info(n).bar || (info(n).min && !(axis === "col" && cross < 100)));
  const measure = (n, axis, cross, leaf) => {
    if (layLeaf(n)) return leaf(n, info(n));
    const l = n.c.filter(on).map((k) => measure(k, axis, cross, leaf));
    return n.d === axis ? l.reduce((a, b) => a + b, 0) : Math.max(0, ...l);
  };
  const fixed = (z, i, axis, cross) => (i.bar ? i.auto(axis, cross) : i.min ? (axis === "row" ? LAY_STRIP : 37) : null);
  const want = (n, axis, cross) => measure(n, axis, cross, (z, i) => (z === "main" ? 0 : fixed(z, i, axis, cross) ?? (axis === "row" ? i.w : i.h)));
  const least = (n, axis, cross) => measure(n, axis, cross, (z, i) => (z === "main" ? (axis === "row" ? 320 : 140) : fixed(z, i, axis, cross) ?? (axis === "row" ? i.minW : i.minH)));
  const place = (n, x, y, w, h) => {
    if (layLeaf(n)) { rects[n] = { x, y, w, h }; return; }
    const axis = n.d, all = axis === "row" ? w : h, cross = axis === "row" ? h : w, kids = n.c.filter(on);
    const flex = kids.findIndex((k) => layHas(k, "main"));
    const size = kids.map((k, i) => (i === flex ? 0 : want(k, axis, cross)));
    const low = kids.map((k) => least(k, axis, cross));
    const soft = kids.map((k, i) => i !== flex && !(layLeaf(k) ? stiff(k, axis, cross) : axis === "row" && folded(k)));
    const sum = () => size.reduce((a, b) => a + b, 0);
    const shrink = (over, floor) => {
      const room = size.map((s, i) => (soft[i] ? Math.max(0, s - floor(i)) : 0)), t = room.reduce((a, b) => a + b, 0);
      if (t > 0) room.forEach((q, i) => { size[i] -= (q / t) * Math.min(over, t); });
    };
    if (flex >= 0) {
      // l'éditeur garde sa place : les autres se serrent, d'abord jusqu'à leur minimum
      const free = all - low[flex];
      if (sum() > free) shrink(sum() - free, (i) => low[i]);
      if (sum() > free) shrink(sum() - free, () => 60);
      size[flex] = Math.max(0, all - sum());
    } else if (soft.some(Boolean)) {
      if (sum() > all) shrink(sum() - all, () => 0);
      else { const t = size.reduce((a, s, i) => a + (soft[i] ? Math.max(1, s) : 0), 0), more = all - sum(); size.forEach((s, i) => { if (soft[i]) size[i] += (more * Math.max(1, s)) / t; }); }
    } else size[size.length - 1] = Math.max(0, all - (sum() - size[size.length - 1]));
    const total = sum();
    if (total > all) size.forEach((q, i) => { size[i] = (q * all) / total; }); // plus de place du tout
    let at = 0;
    kids.forEach((k, i) => {
      const a = Math.round(at), b = i === kids.length - 1 ? all : Math.round(at + size[i]);
      if (i) seps.push({ axis, a: kids[i - 1], b: k, group: n, x: axis === "row" ? x + a : x, y: axis === "row" ? y : y + a, len: cross });
      if (axis === "row") place(k, x + a, y, Math.max(0, b - a), h); else place(k, x, y + a, w, Math.max(0, b - a));
      at += size[i];
    });
  };
  if (on(tree)) place(tree, 0, 0, W, H);
  return { rects, seps };
}

/* ================== Réglages ================== */
const LAY_KEY = "notes.disposition";
const layTree0 = () => ({ d: "row", c: ["side", { d: "col", c: ["top", "tabs", "tools", "main", "con"] }, "panel"] });
/** Zones qu'on déplace. `win` : peut avoir sa propre fenêtre. */
const LAY_ZONES = {
  side: { name: "Barre latérale", of: "de la barre latérale", the: "la barre latérale", icon: "sidebar", w: 290, h: 280, minW: 180, minH: 150, maxW: 700, win: true },
  top: { name: "Barre du haut", of: "de la barre du haut", the: "la barre du haut", icon: "barTop", bar: true, w: 420, side: 58 },
  tools: { name: "Barre d'outils", of: "de la barre d'outils", the: "la barre d'outils", icon: "palette", bar: true, w: 380, side: 124 },
  con: { name: "Console", of: "de la console", the: "la console", icon: "terminal", w: 440, h: 230, minW: 220, minH: 110, maxW: 1200, win: true },
  panel: { name: "Panneau des extensions", of: "du panneau", the: "le panneau", icon: "puzzle", w: 380, h: 300, minW: 240, minH: 140, maxW: 1000, win: true },
  tabs: { of: "des onglets", the: "les onglets", bar: true },
  main: { of: "de l'éditeur", the: "l'éditeur" },
};
const LAY_MOVE = Object.keys(LAY_ZONES).filter((z) => LAY_ZONES[z].name);
const LAY_WHERE = { left: "À gauche", right: "À droite", top: "En haut", bottom: "En bas" };
const LAY_WHERE_ICON = { left: "sidebar", right: "sidebarRight", top: "panelTop", bottom: "panelBottom" };
const layNum = (v, a, b) => Number.isFinite(v) && v >= a && v <= b;
const layObj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
/** Vérifie une disposition enregistrée ou importée ; celles d'avant (`side`, `con`, `panel`) sont comprises. */
function layRead(v) {
  v = layObj(v);
  const l = { tree: layTree0(), w: {}, h: {}, sideHidden: v.sideHidden === true, conMin: v.conMin === true, panelMin: v.panelMin === true, float: {}, inside: v.inside === true };
  if (layValid(v.tree)) l.tree = layTidy(layCopy(v.tree));
  else if (v.side || v.con || v.panel) {
    const mid = { d: "col", c: ["top", "tabs", "tools", ...(v.con === "right" ? [{ d: "row", c: ["main", "con"] }] : ["main", "con"])] };
    const [left, right] = [[], []];
    (v.side === "right" ? right : left).push("side");
    if (v.panel === "left") left.push("panel"); else right.unshift("panel");
    l.tree = { d: "row", c: [...left, mid, ...right] };
    if (layNum(v.sideW, 180, 700)) l.w.side = v.sideW;
    if (layNum(v.conW, 220, 1200)) l.w.con = v.conW;
    if (layNum(v.conH, 110, 2000)) l.h.con = v.conH;
  }
  for (const z of LAY_MOVE) {
    if (layNum(layObj(v.w)[z], 60, 3000)) l.w[z] = Math.round(v.w[z]);
    if (layNum(layObj(v.h)[z], 60, 3000)) l.h[z] = Math.round(v.h[z]);
    const f = layObj(v.float)[z];
    if (f && layNum(f.w, 100, 4000) && (LAY_ZONES[z].bar || layNum(f.h, 60, 4000))) l.float[z] = { ...(layNum(f.x, -1e5, 1e5) && layNum(f.y, -1e5, 1e5) ? { x: f.x, y: f.y } : {}), w: f.w, h: f.h, win: LAY_ZONES[z].win === true && f.win === true };
  }
  return l;
}
const lay = (() => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LAY_KEY) || "{}"); } catch { /* disposition abîmée : par défaut */ }
  const l = layRead(saved);
  const old = +localStorage.getItem("notes.panneau.largeur"); // largeur du panneau d'avant
  if (!l.w.panel && layNum(old, 240, 1000)) l.w.panel = Math.round(old);
  return l;
})();
/** Pour « Exporter mes réglages » : les zones à part restent propres à cet ordinateur. */
const layExport = () => ({ tree: layCopy(lay.tree), w: { ...lay.w }, h: { ...lay.h }, sideHidden: lay.sideHidden, conMin: lay.conMin, panelMin: lay.panelMin, inside: lay.inside });
function layImport(v) {
  layHome();
  Object.assign(lay, layRead(v));
  layApply();
  laySave();
}

/** Autre disposition (espaces.js), zones à part comprises : celles qui y restent ne sont pas refermées. */
function layUse(v) {
  const n = layRead(v), { w: W } = winMainSize();
  n.inside = lay.inside; // un réglage de cet ordinateur, pas une place
  for (const [z, f] of Object.entries(n.float)) {
    // pas de fenêtre à part ici : la zone flotte dans Notes
    if (f.win && (n.inside || (layState.ready && !layState.real))) Object.assign(f, { win: false, w: Math.round(f.w / layZoom()), h: Math.round(f.h / layZoom()), x: Math.round((W - f.w / layZoom()) / 2), y: 90 });
    const old = lay.float[z];
    if (old && old.win === f.win && f.win && layNum(f.x, -1e5, 1e5) && [f.x - old.x, f.y - old.y, f.w - old.w, f.h - old.h].some((d) => Math.abs(d) > 2)) invoke("zone_move", { zone: z, x: f.x, y: f.y, w: f.w, h: f.h }).catch(() => {});
  }
  for (const [z, f] of Object.entries(lay.float)) if (n.float[z]?.win !== f.win) layUnfloat(z);
  Object.assign(lay, n);
  layApply();
  laySave();
}

Object.assign(ICONS, {
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  sidebarRight: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  panelBottom: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/>',
  panelTop: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18"/>',
  barTop: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M6 6.5h4"/>',
  floatOut: '<path d="M10 5H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5"/><rect x="12" y="3" width="9" height="8" rx="1.5"/>',
  dockIn: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M18 9l-4 3 4 3"/>',
  grip: '<circle cx="9" cy="6" r="1.3" fill="currentColor"/><circle cx="15" cy="6" r="1.3" fill="currentColor"/><circle cx="9" cy="12" r="1.3" fill="currentColor"/><circle cx="15" cy="12" r="1.3" fill="currentColor"/><circle cx="9" cy="18" r="1.3" fill="currentColor"/><circle cx="15" cy="18" r="1.3" fill="currentColor"/>',
  chevUp: '<path d="m7 15 5-5 5 5"/>',
  chevDown: '<path d="m7 9 5 5 5-5"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M9 13h12"/>',
});

const layEls = {
  app: document.querySelector(".app"), side: document.querySelector(".sidebar"), main: document.querySelector(".main"),
  top: document.querySelector(".topbar"), tools: document.querySelector(".toolbar-wrap"), con: document.getElementById("console"),
  sideBtn: null, seps: null,
  get tabs() { return document.getElementById("tabsBar"); },
  get panel() { return document.getElementById("sidePanel"); },
};
const LAY_IN_MAIN = new Set(["top", "tabs", "tools", "con"]); // posés par rapport à .main
const layState = { rects: {}, seps: [], ready: false, real: false, saveAt: 0 };
const layClamp = (v, a, b) => Math.round(Math.max(a, Math.min(b, v)));
function laySave() { localStorage.setItem(LAY_KEY, JSON.stringify(lay)); }
const laySaveSoon = () => { clearTimeout(layState.saveAt); layState.saveAt = setTimeout(laySave, 400); };

/* ---------- état d'une zone ---------- */
/** La zone a-t-elle quelque chose à montrer ? (mode code, Kanban et bac à sable cachent des barres) */
function layShown(z) {
  const n = layEls[z];
  if (z === "main") return true;
  if (!n || n.hidden || (z === "side" && lay.sideHidden)) return false;
  return n.ownerDocument !== document || n.classList.contains("lay-away") || getComputedStyle(n).display !== "none";
}
const layMin = (z) => (z === "con" ? lay.conMin : z === "panel" ? lay.panelMin : false);
function layInfo(z) {
  const d = LAY_ZONES[z];
  const def = z === "side" && innerWidth <= 900 ? 240 : d.w;
  return {
    on: !lay.float[z] && layShown(z), bar: !!d.bar, min: layMin(z), minW: d.minW, minH: d.minH, w: lay.w[z] ?? def, h: lay.h[z] ?? d.h,
    auto(axis, cross) {
      if (axis === "row") return d.side || 58;
      const n = layEls[z];
      if (n.style.width !== cross + "px") n.style.width = cross + "px";
      n.style.height = "auto";
      n.classList.remove("lay-v");
      n.classList.toggle("lay-low", laySideOf(lay.tree, z) === "bottom");
      return n.offsetHeight;
    },
  };
}

/* ---------- mise en place ---------- */
function laySetup() {
  const { app, side, main, top, tools, con: box } = layEls;
  if (!app || !side || !main) return;
  // barre latérale : poignée (glisser = déplacer, clic = menu), et tout l'en-tête se prend
  const brand = side.querySelector(".brand");
  brand.querySelector("#btnNew").before(layHandle("side"), layBackBtn("side"));
  layGrab(brand, "side");
  // bouton « barre latérale » au début de la barre du haut
  const b = document.createElement("button");
  b.className = "icon-btn lay-side-btn";
  b.id = "btnSide";
  b.type = "button";
  b.addEventListener("click", () => laySetSideHidden(!lay.sideHidden));
  top.prepend(layHandle("top"), b);
  layEls.sideBtn = b;
  layGrab(top, "top");
  tools.prepend(layHandle("tools"));
  layGrab(tools, "tools");
  // console : poignée, bouton replier, glisser l'en-tête
  const head = box.querySelector(".con-head");
  head.prepend(layHandle("con"));
  const fold = document.createElement("button");
  fold.className = "mini-btn lay-fold";
  fold.id = "conFold";
  fold.type = "button";
  fold.addEventListener("click", () => laySetConMin(!lay.conMin));
  head.querySelector("#conClose").before(fold, layBackBtn("con"));
  layGrab(head, "con");
  head.addEventListener("dblclick", (e) => { if (!lay.float.con && !e.target.closest("button")) laySetConMin(!lay.conMin); });
  // traits entre les zones
  const seps = document.createElement("div");
  seps.className = "lay-seps";
  app.appendChild(seps);
  layEls.seps = seps;
  // le panneau des extensions est créé plus tard (extensions.js) : on l'équipe quand il arrive
  const watch = new ResizeObserver(layLater), shown = new MutationObserver(layApply);
  const follow = () => {
    layDecoratePanel();
    for (const z of ["top", "tabs", "tools"]) if (layEls[z]) watch.observe(layEls[z]);
    for (const z of ["con", "panel", "tabs"]) if (layEls[z]) shown.observe(layEls[z], { attributes: true, attributeFilter: ["hidden"] });
  };
  new MutationObserver(() => { follow(); layApply(); }).observe(app, { childList: true });
  new MutationObserver((l) => { if (l.some((m) => [...m.addedNodes].some((n) => n.id === "tabsBar"))) { follow(); layApply(); } }).observe(main, { childList: true });
  new MutationObserver(layLater).observe(main, { attributes: true, attributeFilter: ["class"] });
  new MutationObserver(layApply).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-p-densite"] });
  follow();
  addEventListener("resize", layApply);
}
let layRaf = 0;
function layLater() { if (!layRaf) layRaf = requestAnimationFrame(() => { layRaf = 0; layApply(); }); }
function layGrab(head, zone) {
  head.addEventListener("pointerdown", (e) => layDragStart(e, zone));
  head.addEventListener("mousedown", (e) => { if (layDrag.armed) e.preventDefault(); }); // rien ne se sélectionne, la note garde sa sélection
  if (LAY_ZONES[zone].bar) return;
  head.addEventListener("dblclick", (e) => { if (lay.float[zone] && !e.target.closest("button, input")) layDockBack(zone); });
}
function layHandle(zone) {
  const h = document.createElement("button");
  h.type = "button";
  h.className = "mini-btn lay-handle";
  h.dataset.zone = zone;
  h.dataset.tip = `${LAY_ZONES[zone].name} : glisser pour la mettre où tu veux · clic pour les options`.replace("Panneau des extensions : glisser pour la", "Panneau des extensions : glisser pour le");
  h.innerHTML = svg("grip");
  h.addEventListener("click", (e) => { e.stopPropagation(); if (!h._dragged) layMenu(zone, h); h._dragged = false; });
  return h;
}
function layBackBtn(zone) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "mini-btn lay-back";
  b.dataset.tip = "Remettre dans Notes";
  b.innerHTML = svg("dockIn");
  b.addEventListener("click", (e) => { e.stopPropagation(); layDockBack(zone); });
  return b;
}
function layDecoratePanel() {
  const p = layEls.panel;
  if (!p || p.dataset.lay) return;
  p.dataset.lay = "1";
  const head = p.querySelector(".side-panel-head");
  head.prepend(layHandle("panel"));
  const fold = document.createElement("button");
  fold.type = "button";
  fold.className = "mini-btn lay-fold";
  fold.addEventListener("click", (e) => { e.stopPropagation(); laySetPanelMin(!lay.panelMin); });
  head.querySelector(".side-panel-close").before(fold, layBackBtn("panel"));
  layGrab(head, "panel");
  // panneau replié : un clic n'importe où le rouvre
  p.addEventListener("click", (e) => { if (lay.panelMin && !lay.float.panel && !e.target.closest(".lay-handle, .side-panel-close")) laySetPanelMin(false); });
}

/** Applique la disposition. */
function layApply() {
  const { app, seps } = layEls;
  if (!app || !seps) return;
  const set = (node, c, on) => { if (node && node.classList.contains(c) !== !!on) node.classList.toggle(c, !!on); };
  // mode focus : seulement l'éditeur, comme sans disposition (style.css)
  if (document.documentElement.classList.contains("notes-focus")) {
    set(app, "lay", false);
    for (const z of Object.keys(LAY_ZONES)) if (layEls[z] && layEls[z].ownerDocument === document) { Object.assign(layEls[z].style, { left: "", top: "", width: "", height: "" }); layEls[z].classList.remove("lay-v", "lay-strip", "lay-wide", "lay-float"); }
    seps.replaceChildren();
    return;
  }
  set(app, "lay", true);
  set(app, "side-hidden", lay.sideHidden); // avant de mesurer
  const r = layCompute(lay.tree, app.clientWidth, app.clientHeight, layInfo), m = r.rects.main;
  Object.assign(layState, r);
  for (const z of Object.keys(LAY_ZONES)) {
    const n = layEls[z], q = r.rects[z];
    if (!n || wins.open.get(z)?.doc) { if (n) { set(n, "lay-float", true); set(n, "lay-away", false); set(n, "lay-min", false); set(n, "lay-strip", false); set(n, "lay-v", false); layWide(z, n, n.clientWidth, n.clientHeight); } continue; }
    const f = lay.float[z], inside = !!f && !f.win && layShown(z);
    set(n, "lay-away", !!f && !inside); // en train de partir dans sa fenêtre
    set(n, "lay-float", inside);
    if (inside) { layFloatIn(z, n, f, m); continue; }
    if (!q) continue;
    const strip = layMin(z) && q.w < 100, bar = LAY_ZONES[z].bar;
    set(n, "lay-min", layMin(z));
    set(n, "lay-strip", strip);
    if (bar) set(n, "lay-v", q.w < 160 && q.h > q.w);
    layWide(z, n, q.w, q.h);
    const o = LAY_IN_MAIN.has(z) ? m : { x: 0, y: 0 }, s = n.style;
    const px = { left: q.x - o.x + "px", top: q.y - o.y + "px", width: q.w + "px", height: q.h + "px" };
    for (const k in px) if (s[k] !== px[k]) s[k] = px[k];
  }
  laySeps();
  layButtons(set);
  layWindows();
  if (typeof con !== "undefined" && r.rects.con) con.height = r.rects.con.h;
  // l'éditeur de code recalcule ses lignes visibles
  if (typeof code !== "undefined" && el.codeHost && !el.codeHost.hidden) requestAnimationFrame(() => code.refresh());
}
/** Barre latérale large et basse (en haut, en bas) : les recherches à gauche, la liste à droite. */
function layWide(z, n, w, h) { if (z === "side") { const on = w > 560 && w > h * 1.4; if (n.classList.contains("lay-wide") !== on) n.classList.toggle("lay-wide", on); } }

/** Boutons et bulles. */
function layButtons(set) {
  const sb = layEls.sideBtn, at = laySideOf(lay.tree, "side");
  if (sb) {
    sb.innerHTML = svg(LAY_WHERE_ICON[at] || "sidebar");
    sb.classList.toggle("on", !lay.sideHidden);
    sb.dataset.tip = (lay.sideHidden ? "Afficher" : "Masquer") + " la barre latérale (Ctrl+Maj+B)";
  }
  const cf = document.getElementById("conFold"), box = layEls.con;
  if (cf) {
    const strip = box.classList.contains("lay-strip"), flat = laySideOf(lay.tree, "con") === "bottom" || !strip;
    cf.innerHTML = svg(strip ? "chevronRight" : lay.conMin ? "chevUp" : "chevDown");
    cf.classList.toggle("flip", !flat && laySideOf(lay.tree, "con") === "right");
    cf.dataset.tip = lay.conMin ? "Déplier la console (Ctrl+J)" : "Replier la console (Ctrl+J)";
  }
  const p = layEls.panel, pf = p && p.querySelector(".lay-fold");
  if (pf) {
    const right = laySideOf(lay.tree, "panel") === "right";
    pf.innerHTML = svg(lay.panelMin && !p.classList.contains("lay-strip") ? "chevUp" : "chevronRight");
    pf.classList.toggle("flip", right === lay.panelMin);
    pf.dataset.tip = lay.panelMin ? "Déplier le panneau" : "Replier le panneau";
  }
}

/* ---------- traits entre les zones : changer les tailles ---------- */
function laySeps() {
  const flat = new Set([...LAY_BARS, "main"]), box = layEls.seps, list = [];
  for (const s of layState.seps) {
    if (s.axis === "col" && flat.has(s.a) && flat.has(s.b)) continue; // les barres ont déjà leur trait
    const m = s.group.c.findIndex((k) => layHas(k, "main")), i = s.group.c.indexOf(s.b);
    // la zone qui change de taille : celle du côté opposé à l'éditeur
    const t = m < 0 ? [s.a, s.b] : i <= m ? [s.a, null] : [null, s.b];
    const can = t.some((k) => k && layLeaves(k).some((z) => !LAY_ZONES[z].bar && layState.rects[z]));
    list.push({ ...s, target: t, can });
  }
  while (box.children.length > list.length) box.lastChild.remove();
  while (box.children.length < list.length) box.appendChild(document.createElement("div"));
  list.forEach((s, i) => {
    const n = box.children[i];
    n.className = `lay-sep lay-sep-${s.axis}${s.can ? " can" : ""}${n.classList.contains("active") ? " active" : ""}`;
    n.style.left = s.x + "px"; n.style.top = s.y + "px";
    n.style.width = s.axis === "row" ? "" : s.len + "px"; n.style.height = s.axis === "row" ? s.len + "px" : "";
    n._sep = s;
    n.dataset.zone = s.target.filter(Boolean).flatMap(layLeaves).find((z) => layState.rects[z]) || "";
    if (s.can) n.dataset.tip = "Tirer pour changer la taille · double-clic pour replier"; else delete n.dataset.tip;
  });
}
const layAxisSize = (axis, z) => (axis === "row" ? layState.rects[z].w : layState.rects[z].h);
/** Donne la taille `px` à une zone ou à un groupe. */
function laySize(n, axis, px) {
  const pref = axis === "row" ? lay.w : lay.h, list = layLeaves(n).filter((z) => layState.rects[z] && !LAY_ZONES[z].bar && z !== "main");
  if (!layLeaf(n) && n.d === axis) {
    const now = list.reduce((a, z) => a + layAxisSize(axis, z), 0) || 1;
    for (const z of list) pref[z] = Math.round((layAxisSize(axis, z) * px) / now);
  } else for (const z of list) pref[z] = Math.round(px);
}
const layExtent = (n, axis) => {
  const l = layLeaves(n).map((z) => layState.rects[z]).filter(Boolean), a = axis === "row" ? "x" : "y", s = axis === "row" ? "w" : "h";
  return Math.max(...l.map((q) => q[a] + q[s])) - Math.min(...l.map((q) => q[a]));
};
document.addEventListener("pointerdown", (e) => {
  const n = e.target instanceof Element && e.target.closest(".lay-sep.can");
  if (!n || e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  hideTip();
  const { axis, target: [a, b] } = n._sep, p0 = axis === "row" ? e.clientX : e.clientY;
  const sa = a && layExtent(a, axis), sb = b && layExtent(b, axis);
  const low = (k) => Math.max(...layLeaves(k).filter((z) => layState.rects[z] && !LAY_ZONES[z].bar).map((z) => LAY_ZONES[z][axis === "row" ? "minW" : "minH"]), 60);
  const high = axis === "row" ? Math.max(260, layEls.app.clientWidth - 340) : Math.max(160, layEls.app.clientHeight - 200);
  let moved = false;
  layPointer(e, n, axis === "row" ? "lay-resizing" : "lay-resizing-v", (ev) => {
    let d = (axis === "row" ? ev.clientX : ev.clientY) - p0;
    if (!moved && Math.abs(d) < 3) return;
    moved = true;
    for (const k of [a, b]) if (k === "con") lay.conMin = false; else if (k === "panel") lay.panelMin = false; // tirer déplie
    if (a && b) {
      d = Math.max(low(a) - sa, Math.min(sb - low(b), d));
      for (const k of n._sep.group.c) if (layLeaves(k).some((z) => layState.rects[z])) laySize(k, axis, layExtent(k, axis)); // fige les voisines
      laySize(a, axis, sa + d); laySize(b, axis, sb - d);
    } else if (a) laySize(a, axis, layClamp(sa + d, low(a), high)); else laySize(b, axis, layClamp(sb - d, low(b), high));
    layApply();
  }, laySave);
}, true);
// double-clic sur un trait : la zone se replie
document.addEventListener("dblclick", (e) => {
  const n = e.target instanceof Element && e.target.closest(".lay-sep.can");
  if (!n) return;
  e.stopPropagation();
  if (n.dataset.zone === "con") laySetConMin(!lay.conMin);
  else if (n.dataset.zone === "panel") laySetPanelMin(!lay.panelMin);
  else if (n.dataset.zone === "side") laySetSideHidden(true);
}, true);
/** Suit la souris jusqu'à ce qu'on relâche. */
function layPointer(e, node, cls, onMove, onEnd) {
  try { node.setPointerCapture(e.pointerId); } catch { /* ignoré */ }
  document.body.classList.add(cls);
  node.classList.add("active");
  const up = () => {
    for (const [t, f] of [["pointermove", onMove], ["pointerup", up], ["pointercancel", up]]) document.removeEventListener(t, f);
    document.body.classList.remove(cls);
    node.classList.remove("active");
    onEnd && onEnd();
  };
  for (const [t, f] of [["pointermove", onMove], ["pointerup", up], ["pointercancel", up]]) document.addEventListener(t, f);
}

/* ---------- replier, masquer ---------- */
function laySetSideHidden(hidden) { lay.sideHidden = !!hidden; layApply(); laySave(); }
function laySetConMin(min) { lay.conMin = !!min; layApply(); laySave(); }
function laySetPanelMin(min) { lay.panelMin = !!min; layApply(); laySave(); }
/** Ctrl+J : replie / déplie la console (ou l'affiche sur une note de code qu'on peut lancer). */
function layToggleConsole() {
  if (layEls.con.hidden) {
    if (el.btnRun && !el.btnRun.hidden && typeof showConsole === "function") { lay.conMin = false; showConsole(true); layApply(); laySave(); }
    else toast("La console s'affiche avec les fichiers de code qu'on peut exécuter (F5).", "info");
    return;
  }
  if (lay.float.con) { layDockBack("con"); return; }
  laySetConMin(!lay.conMin);
}

/* ---------- places ---------- */
/** Arbre avec la zone à sa nouvelle place, et la taille qu'elle y prend. `t` : { edge } ou { ref, side }. */
function layMoved(zone, t) {
  const tree = layWithout(lay.tree, zone), s = t.edge ? laySpot(tree, zone, t.edge) : t, size = { w: lay.w[zone], h: lay.h[zone] };
  // empilée : elle prend la largeur (ou la hauteur) de la pile, qui ne bouge pas
  const l = layLeaves(s.ref).filter((z) => layState.rects[z] && !LAY_ZONES[z].bar);
  if (l.length && !l.includes("main")) { if (s.side === "top" || s.side === "bottom") size.w = layExtent(s.ref, "row"); else size.h = layExtent(s.ref, "col"); }
  return { tree: layInsert(tree, zone, s.ref, s.side), size };
}
/** Ancre la zone (et la sort de sa fenêtre). */
function layDock(zone, t) {
  layUnfloat(zone);
  const { tree, size } = layMoved(zone, t);
  lay.tree = tree;
  if (!LAY_ZONES[zone].bar) { if (size.w) lay.w[zone] = size.w; if (size.h) lay.h[zone] = size.h; }
  if (zone === "side") lay.sideHidden = false;
  layApply();
  laySave();
}
/** « À gauche », « En bas »… : empilée avec ce qui s'y trouve. */
const layPlace = (zone, where) => layDock(zone, { edge: where });
function layUnfloat(zone) {
  delete lay.float[zone];
  winClose(zone);
  const n = layEls[zone];
  if (n) { n.classList.remove("lay-float", "lay-away"); n.style.zIndex = ""; n.querySelector(":scope > .lay-corner")?.remove(); }
}
/** Zone à part : revient là où elle était. */
function layDockBack(zone) {
  layUnfloat(zone);
  layApply();
  laySave();
}
/** Toutes les zones reviennent dans Notes. */
function layHome() { for (const z of Object.keys(lay.float)) layUnfloat(z); }
function layReset() {
  layHome();
  Object.assign(lay, layRead({}));
  localStorage.removeItem("notes.panneau.largeur");
  layApply();
  laySave();
}

/* ---------- zones à part ---------- */
/** Sort la zone : vraie fenêtre si possible, sinon elle flotte dans Notes. `at` : place de la souris. */
function layFloat(zone, at) {
  const d = LAY_ZONES[zone], q = layState.rects[zone], n = layEls[zone];
  const w = d.bar ? d.w : layClamp(lay.w[zone] ?? q?.w ?? d.w, d.minW, 900), h = d.bar ? 0 : layClamp(Math.max(lay.h[zone] ?? d.h, zone === "side" ? 560 : 300), d.minH, 900);
  const real = !!d.win && layState.real && !lay.inside;
  const { w: W, h: H } = winMainSize();
  layUnfloat(zone);
  lay.float[zone] = real ? { w: Math.round(w * layZoom()), h: Math.round(h * layZoom()), win: true } : { x: Math.round((at?.x ?? W / 2) - 60), y: Math.round((at?.y ?? H / 3) - 18), w, h, win: false };
  if (zone === "side") lay.sideHidden = false;
  if (zone === "con") lay.conMin = false;
  if (zone === "panel") lay.panelMin = false;
  if (!real) layFront(n);
  layApply();
  laySave();
}
const layZoom = () => (typeof persoZoom === "function" ? persoZoom() : 1);
let layZ = 40;
const layFront = (n) => { if (n) n.style.zIndex = String(++layZ); };
/** Pose une zone qui flotte dans Notes. */
function layFloatIn(z, n, f, m) {
  const { app } = layEls, bar = LAY_ZONES[z].bar;
  const w = Math.min(f.w, app.clientWidth - 16);
  n.classList.remove("lay-v", "lay-min", "lay-strip");
  n.style.width = w + "px";
  n.style.height = bar ? "auto" : Math.min(f.h, app.clientHeight - 16) + "px";
  const x = layClamp(f.x, 60 - w, app.clientWidth - 60), y = layClamp(f.y, 0, app.clientHeight - 40), o = LAY_IN_MAIN.has(z) ? m : { x: 0, y: 0 };
  n.style.left = x - o.x + "px";
  n.style.top = y - o.y + "px";
  if (!n.style.zIndex) layFront(n);
  layWide(z, n, w, f.h);
  if (n.querySelector(":scope > .lay-corner")) return;
  const c = document.createElement("div");
  c.className = "lay-corner";
  c.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const g = lay.float[z], x0 = e.clientX, y0 = e.clientY, w0 = n.offsetWidth, h0 = n.offsetHeight, d = LAY_ZONES[z];
    layPointer(e, c, "lay-resizing", (ev) => { g.w = layClamp(w0 + ev.clientX - x0, bar ? 120 : d.minW, 2000); if (!bar) g.h = layClamp(h0 + ev.clientY - y0, d.minH, 2000); layApply(); }, laySave);
  });
  n.appendChild(c);
}
document.addEventListener("pointerdown", (e) => { const n = e.target instanceof Element && e.target.closest(".lay-float"); if (n && n.ownerDocument === document) layFront(n); }, true);

/** Ouvre ou ferme les vraies fenêtres selon ce qui est affiché. */
function layWindows() {
  if (!layState.ready) return;
  for (const z of LAY_MOVE) {
    const f = lay.float[z], want = !!f?.win && layShown(z);
    if (!want) { if (wins.open.has(z)) winClose(z); continue; }
    if (wins.open.has(z)) continue;
    const gone = () => { if (lay.float[z]) layDockBack(z); };
    const fail = () => { // pas de fenêtre à part ici : la zone flotte dans Notes
      if (lay.float[z] !== f) return;
      f.win = false; f.w = Math.round(f.w / layZoom()); f.h = Math.round(f.h / layZoom()); f.x = Math.round(winMainSize().w / 2 - f.w / 2); f.y = 90;
      layApply();
    };
    if (!layState.real) { fail(); continue; }
    winOpen(z, layEls[z], f, gone, !f.boot).then((ok) => { if (!ok) fail(); else if (lay.float[z]?.win) layApply(); else winClose(z); });
    delete f.boot;
  }
}

/* ---------- déplacer une zone : glisser son en-tête ---------- */
const layDrag = { zone: null, on: false };
function layDragStart(e, zone) {
  if (e.button !== 0) return;
  const handle = e.target.closest(".lay-handle");
  // les boutons et champs de l'en-tête gardent leur rôle (sauf la poignée)
  if (!handle && e.target.closest("button, input, select, a, label, img, .toolbar, .status > *, .ext-item, .lay-corner")) return;
  if (zone === "panel" && lay.panelMin && !handle) return;
  if (document.querySelector(".tour") || document.documentElement.classList.contains("notes-focus")) return;
  const r = layEls[zone].getBoundingClientRect();
  Object.assign(layDrag, { zone, x0: e.clientX, y0: e.clientY, on: false, target: null, key: "", handle, dock: null, dx: e.clientX - r.left, dy: e.clientY - r.top, win: !!wins.open.get(zone)?.doc, busy: false, armed: true });
  if (handle) handle._dragged = false;
  if (layDrag.win) { try { (handle || e.currentTarget).setPointerCapture(e.pointerId); } catch { /* ignoré */ } invoke("zone_drag", { zone, start: true }).catch(() => {}); }
  document.addEventListener("pointermove", layDragMove);
  document.addEventListener("pointerup", layDragEnd);
  document.addEventListener("pointercancel", layDragCancel);
  document.addEventListener("keydown", layDragKey, true);
}
/** Place visée à cet endroit de la fenêtre : { edge }, { ref, side }, ou null (fenêtre à part). */
function layHit(zone, x, y) {
  const { w: W, h: H } = winMainSize();
  if (x < 0 || y < 0 || x > W || y > H) return null;
  const E = 22;
  if (x <= E) return { edge: "left" };
  if (x >= W - E) return { edge: "right" };
  if (y >= H - E) return { edge: "bottom" };
  if (y <= 8) return { edge: "top" };
  const hit = Object.entries(layState.rects).find(([, q]) => x >= q.x && x < q.x + q.w && y >= q.y && y < q.y + q.h);
  if (!hit) return null;
  const [ref, q] = hit, fx = (x - q.x) / q.w, fy = (y - q.y) / q.h;
  if (ref === zone) return lay.float[zone] ? null : { same: true };
  if (LAY_ZONES[ref].bar) return { ref, side: q.w > q.h ? (fy < 0.5 ? "top" : "bottom") : fx < 0.5 ? "left" : "right" };
  const near = [["left", fx * q.w], ["right", (1 - fx) * q.w], ["top", fy * q.h], ["bottom", (1 - fy) * q.h]];
  if (ref === "main") {
    // au milieu de l'éditeur : fenêtre à part
    const band = { left: Math.min(150, q.w * 0.26), right: Math.min(150, q.w * 0.26), top: Math.min(100, q.h * 0.24), bottom: Math.min(120, q.h * 0.26) };
    const l = near.map(([s, d]) => [s, d / band[s]]).filter(([, d]) => d <= 1).sort((a, b) => a[1] - b[1]);
    return l.length ? { ref, side: l[0][0] } : null;
  }
  const scale = { left: q.w, right: q.w, top: q.h, bottom: q.h };
  return { ref, side: near.sort((a, b) => a[1] / scale[a[0]] - b[1] / scale[b[0]])[0][0] };
}
/** Rectangle que la zone aurait à cette place. */
function layPreview(zone, t) {
  const { w: W, h: H } = winMainSize();
  if (t.same) return layState.rects[zone];
  const d = LAY_ZONES[zone], { tree, size } = layMoved(zone, t);
  return layCompute(tree, W, H, (z) => {
    const i = layInfo(z), n = layState.rects[z];
    if (i.bar) i.auto = (axis) => (axis === "row" ? LAY_ZONES[z].side || 58 : z === zone || !n || n.h > 200 ? (z === "tabs" ? 38 : 56) : n.h);
    return z === zone ? { ...i, on: true, min: false, w: size.w ?? d.w, h: size.h ?? d.h } : i;
  }).rects[zone];
}
function layWords(t) {
  if (!t) return "à part";
  if (t.same) return "à sa place";
  if (t.edge) return { left: "au bord gauche", right: "au bord droit", top: "tout en haut", bottom: "tout en bas" }[t.edge];
  const { of, the } = LAY_ZONES[t.ref];
  return { left: `à gauche ${of}`, right: `à droite ${of}`, top: `au-dessus ${of}`, bottom: `sous ${the}` }[t.side];
}
function layDragOpen() {
  const d = layDrag, m = layState.rects.main;
  d.on = true;
  if (d.handle) d.handle._dragged = true;
  hideTip();
  if (typeof closeMenu === "function") closeMenu();
  document.body.classList.add("lay-dragging");
  const dock = document.createElement("div");
  dock.className = "lay-dock";
  const pos = { left: [m.x + 62, m.y + m.h / 2], right: [m.x + m.w - 62, m.y + m.h / 2], top: [m.x + m.w / 2, m.y + 26], bottom: [m.x + m.w / 2, m.y + m.h - 28], out: [m.x + m.w / 2, m.y + m.h / 2] };
  dock.innerHTML = `<div class="lay-preview" hidden></div>${Object.entries(pos).map(([k, [x, y]]) => `<div class="lay-hint" data-where="${k}" style="left:${x}px;top:${y}px">${svg(k === "out" ? "floatOut" : LAY_WHERE_ICON[k])}<span>${k === "out" ? (LAY_ZONES[d.zone].win && layState.real && !lay.inside ? "Fenêtre à part" : "Flottante") : LAY_WHERE[k]}</span></div>`).join("")}
    <div class="lay-ghost">${svg("grip")}<span></span></div>`;
  document.body.append(dock);
  d.dock = dock;
}
function layDragMove(e) {
  const d = layDrag;
  if (!d.on) {
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
    layDragOpen();
  }
  if (d.win) { layDragWin(); return; }
  layDragShow(e.clientX, e.clientY);
}
/** Zone dans sa fenêtre : Rust la déplace avec la souris et dit où elle est dans Notes. */
async function layDragWin() {
  const d = layDrag, { zone } = d;
  if (d.busy) { d.again = true; return; }
  d.busy = true;
  try {
    const p = await invoke("zone_drag", { zone, start: false });
    if (layDrag.zone === zone && layDrag.on && layDrag.dock) { const z = layZoom(); if (p.inside) layDragShow(p.x / z, p.y / z); else layDragShow(-1, -1); }
  } catch { /* fenêtre fermée */ }
  d.busy = false;
  if (d.again && layDrag.on) { d.again = false; layDragWin(); }
}
function layDragShow(x, y) {
  const d = layDrag, t = layHit(d.zone, x, y), out = x < 0;
  d.x = x; d.y = y; d.target = t;
  d.dock.classList.toggle("out", out);
  const g = d.dock.querySelector(".lay-ghost"), { w: W, h: H } = winMainSize();
  g.style.left = Math.min(x + 14, W - 300) + "px";
  g.style.top = Math.min(y + 14, H - 40) + "px";
  const key = JSON.stringify(t && { ...t });
  if (key === d.key) return;
  d.key = key;
  g.querySelector("span").textContent = `${LAY_ZONES[d.zone].name} : ${layWords(t)}`;
  d.dock.querySelectorAll(".lay-hint").forEach((h) => h.classList.toggle("on", t ? t.ref === "main" && t.side === h.dataset.where : h.dataset.where === "out"));
  const pv = d.dock.querySelector(".lay-preview"), q = t && layPreview(d.zone, t);
  pv.hidden = !q;
  if (q) Object.assign(pv.style, { left: q.x + "px", top: q.y + "px", width: q.w + "px", height: q.h + "px" });
}
function layDragStop() {
  document.removeEventListener("pointermove", layDragMove);
  document.removeEventListener("pointerup", layDragEnd);
  document.removeEventListener("pointercancel", layDragCancel);
  document.removeEventListener("keydown", layDragKey, true);
  document.body.classList.remove("lay-dragging");
  layDrag.dock?.remove();
  layDrag.dock = null;
  layDrag.armed = false;
}
function layDragEnd() {
  const { on, target: t, zone, x, y, win, dx, dy } = layDrag;
  layDragStop();
  layDrag.on = false;
  if (!on) return;
  if (t?.same) return;
  if (t) { layDock(zone, t); return; }
  if (win) return; // la fenêtre reste où on l'a posée
  const f = lay.float[zone];
  if (f) { Object.assign(f, { x: Math.round(x - dx), y: Math.round(y - dy) }); layApply(); laySave(); } // elle flotte déjà
  else layFloat(zone, { x, y });
}
function layDragCancel() { layDragStop(); layDrag.on = false; }
function layDragKey(e) {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  layDragCancel();
}

/* ---------- menu d'une zone (clic sur la poignée) ---------- */
function layMenu(zone, at) {
  const f = lay.float[zone], now = f ? "out" : laySideOf(lay.tree, zone), items = [{ head: LAY_ZONES[zone].name }];
  for (const w of ["left", "right", "top", "bottom"]) items.push({ label: LAY_WHERE[w], check: now === w, fn: () => layPlace(zone, w) });
  items.push({ label: LAY_ZONES[zone].win && layState.real && !lay.inside ? "Dans une fenêtre à part" : "Flottante", check: !!f, fn: () => (f ? layDockBack(zone) : layFloat(zone)) });
  items.push(null);
  if (f) items.push({ label: "Remettre dans Notes", icon: "dockIn", fn: () => layDockBack(zone) });
  if (zone === "side") items.push({ label: "Masquer la barre latérale", icon: "sidebar", key: "Ctrl+Maj+B", fn: () => laySetSideHidden(true) });
  if (zone === "con" && !f) items.push({ label: lay.conMin ? "Déplier la console" : "Replier la console", icon: lay.conMin ? "chevUp" : "chevDown", key: "Ctrl+J", fn: () => laySetConMin(!lay.conMin) });
  if (zone === "panel" && !f) items.push({ label: lay.panelMin ? "Déplier le panneau" : "Replier le panneau", icon: "chevronRight", fn: () => laySetPanelMin(!lay.panelMin) });
  items.push({ label: "Rétablir la disposition par défaut", icon: "refresh", fn: layReset });
  openMenu(items, at, "left");
}

/* ---------- raccourcis ---------- */
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.repeat) return;
  if (document.querySelector(".tour, .backdrop")) return; // visite guidée ou fenêtre ouverte
  const k = e.key.toLowerCase();
  if (e.shiftKey && (k === "b" || e.code === "KeyB")) { e.preventDefault(); e.stopPropagation(); laySetSideHidden(!lay.sideHidden); }
  else if (!e.shiftKey && (k === "j" || e.code === "KeyJ")) {
    if (e.target && e.target.closest && e.target.closest("#customHost")) return;
    e.preventDefault(); e.stopPropagation(); layToggleConsole();
  }
}, true);

/* ---------- Paramètres › Apparence › Disposition ---------- */
const LAY_HELP = {
  side: "Notes et Projets. Ctrl+Maj+B pour la masquer ou l'afficher.", top: "Ouvrir, Enregistrer, Paramètres…", tools: "Titres, gras, listes, images…",
  con: "Sortie des programmes (F5). Ctrl+J pour la replier.", panel: "Claude, tâches, tags, statistiques…",
};
function renderLayoutSettings(box) {
  if (!box) return;
  const out = (z) => (LAY_ZONES[z].win && layState.real && !lay.inside ? "Dans une fenêtre à part" : "Flottante dans Notes");
  const seg = (z) => `<div class="seg lay-seg" data-lay="${z}">${["left", "right", "top", "bottom"].map((w) => `<button data-v="${w}" data-tip="${LAY_WHERE[w]}" aria-label="${LAY_WHERE[w]}">${svg(LAY_WHERE_ICON[w])}</button>`).join("")}<button data-v="out" data-tip="${out(z)}" aria-label="${out(z)}">${svg("floatOut")}</button>${z === "side" ? '<button data-v="hidden">Masquée</button>' : ""}</div>`;
  const row = (key, title, text) => `<div class="s-row"><div><b>${title}</b><small>${text}</small></div><button class="switch lay-switch" role="switch" data-lay-switch="${key}"><span class="knob"></span></button></div>`;
  box.innerHTML = `
    <h4>${svg("layout")} Onglets et disposition</h4>
    ${row("tabs", "Onglets des notes", "Chaque note ouverte a son onglet au-dessus de l'éditeur. Ctrl+Tab pour passer de l'une à l'autre, Ctrl+W pour fermer, clic droit pour épingler.")}
    ${row("pairs", "Deuxième onglet : texte brut ou aperçu", "À côté d'un fichier mis en forme, un onglet avec son texte seul (Word, Markdown, PDF…), ou l'aperçu d'une page web, d'un SVG ou d'un CSV. Changer l'un change l'autre. Ctrl+Alt+T pour passer de l'un à l'autre.")}
    <div class="lay-map" id="sLayMap"></div>
    ${LAY_MOVE.map((z) => `<div class="s-row"><div><b>${LAY_ZONES[z].name}</b><small>${LAY_HELP[z]}</small></div>${seg(z)}</div>`).join("")}
    <div class="s-info">${svg("info")}<span>Le plus simple : prends une zone par sa poignée ${svg("grip")} et pose-la où tu veux. Au bord de la fenêtre, elle s'empile avec ce qui s'y trouve ; au milieu de l'éditeur ou hors de Notes, elle part à part. Tire le trait entre deux zones pour changer leur taille.</span></div>
    ${layState.real ? row("inside", "Garder les zones à part dans Notes", "Elles flottent au-dessus de l'éditeur, au lieu d'avoir leur propre fenêtre sur l'écran.") : ""}
    <div class="s-row"><div><b>Disposition par défaut</b><small>Remet les zones à leur place et à leur taille d'origine.</small></div>
      <button class="btn" id="sLayReset">${svg("refresh")}<span>Rétablir la disposition par défaut</span></button></div>`;
  const render = () => {
    box.querySelectorAll(".lay-seg").forEach((s) => {
      const z = s.dataset.lay, cur = z === "side" && lay.sideHidden ? "hidden" : lay.float[z] ? "out" : laySideOf(lay.tree, z);
      s.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.v === cur); b.setAttribute("aria-pressed", String(b.dataset.v === cur)); });
    });
    for (const [k, on] of [["tabs", typeof tabsEnabled === "function" && tabsEnabled()], ["pairs", typeof pairsOn === "function" && pairsOn()], ["inside", lay.inside]]) {
      const sw = box.querySelector(`[data-lay-switch="${k}"]`);
      if (sw) { sw.classList.toggle("on", on); sw.setAttribute("aria-checked", String(on)); }
    }
    // petit plan de la fenêtre, toutes zones comprises
    const W = 1200, H = 760, k = 100 / W, v = 100 / H, bars = { top: 60, tabs: 38, tools: 56 };
    const { rects } = layCompute(lay.tree, W, H, (z) => ({ ...layInfo(z), on: !lay.float[z] && !(z === "side" && lay.sideHidden), min: false, w: lay.w[z] ?? LAY_ZONES[z].w, h: lay.h[z] ?? LAY_ZONES[z].h, auto: (axis) => (axis === "row" ? LAY_ZONES[z].side || 58 : bars[z]) }));
    box.querySelector("#sLayMap").innerHTML = Object.entries(rects).map(([z, q]) => `<div class="lm-${z}" style="left:${q.x * k}%;top:${q.y * v}%;width:${q.w * k}%;height:${q.h * v}%">${z === "tabs" || z === "top" || z === "tools" ? (q.h > q.w ? "" : z === "tabs" ? "" : `<span>${LAY_ZONES[z].name}</span>`) : `<span>${z === "main" ? "Éditeur" : LAY_ZONES[z].name.replace(" des extensions", "")}</span>`}</div>`).join("")
      + (Object.keys(lay.float).length ? `<p>À part : ${Object.keys(lay.float).map((z) => LAY_ZONES[z].name.toLowerCase()).join(", ")}</p>` : "");
  };
  box.querySelectorAll(".lay-seg").forEach((s) => s.addEventListener("click", (e) => {
    const b = e.target.closest("button"), z = s.dataset.lay;
    if (!b) return;
    if (b.dataset.v === "hidden") laySetSideHidden(true);
    else if (b.dataset.v === "out") { if (!lay.float[z]) layFloat(z); }
    else layPlace(z, b.dataset.v);
    render();
  }));
  box.querySelector('[data-lay-switch="tabs"]').addEventListener("click", () => {
    if (typeof tabsSetEnabled === "function") tabsSetEnabled(!tabsEnabled());
    render();
  });
  box.querySelector('[data-lay-switch="pairs"]').addEventListener("click", () => { pairsSetEnabled(!pairsOn()); render(); });
  box.querySelector('[data-lay-switch="inside"]')?.addEventListener("click", () => {
    lay.inside = !lay.inside;
    const moved = Object.keys(lay.float).filter((z) => LAY_ZONES[z].win); // celles qui sont déjà à part changent aussi
    moved.forEach((z) => layFloat(z));
    laySave();
    renderLayoutSettings(box);
  });
  box.querySelector("#sLayReset").addEventListener("click", () => { layReset(); render(); toast("Disposition par défaut rétablie", "ok"); });
  render();
}

/* ---------- palette de commandes et aide des raccourcis ---------- */
if (typeof BUILTIN_COMMANDS !== "undefined") BUILTIN_COMMANDS.push(
  ["barre-laterale", "Afficher / masquer la barre latérale (Ctrl+Maj+B)", () => laySetSideHidden(!lay.sideHidden)],
  ["barre-laterale-cote", "Barre latérale : changer de côté", () => layPlace("side", laySideOf(lay.tree, "side") === "left" ? "right" : "left")],
  ["console-replier", "Replier / déplier la console (Ctrl+J)", () => layToggleConsole()],
  ["console-place", "Console : en bas / à droite", () => layPlace("con", laySideOf(lay.tree, "con") === "bottom" ? "right" : "bottom")],
  ["panneau-cote", "Panneau des extensions : changer de côté", () => layPlace("panel", laySideOf(lay.tree, "panel") === "left" ? "right" : "left")],
  ...LAY_MOVE.map((z) => [`${z}-a-part`, `${LAY_ZONES[z].name} : à part / remettre dans Notes`, () => (lay.float[z] ? layDockBack(z) : layFloat(z))]),
  ["tout-ranger", "Remettre toutes les zones dans Notes", () => { layHome(); layApply(); laySave(); }],
  ["disposition-defaut", "Rétablir la disposition par défaut", () => { layReset(); toast("Disposition par défaut rétablie", "ok"); }],
  ["disposition", "Disposition de la fenêtre (Paramètres)", () => openSettings("look")],
);
if (typeof SHORTCUTS !== "undefined") SHORTCUTS.push(
  ["Ctrl + Maj + B", "Afficher / masquer la barre latérale"], ["Ctrl + J", "Replier / déplier la console"],
);

// la visite guidée montre les zones dans la fenêtre : on les y remet
for (const name of ["startTutorial", "startTour"]) {
  const f = window[name];
  if (typeof f === "function") window[name] = function (...a) { layHome(); lay.sideHidden = false; layApply(); laySave(); return f.apply(this, a); };
}

laySetup();
layApply();
// vraies fenêtres : ouvertes une fois l'interface prête (celles d'avant un rechargement sont fermées)
{
  const { listen } = window.__TAURI__.event;
  listen("zone-close", ({ payload: z }) => { if (lay.float[z]) layDockBack(z); else winClose(z); });
  listen("zone-place", ({ payload: p }) => { const f = lay.float[p.zone]; if (f?.win && wins.open.get(p.zone)?.doc) { Object.assign(f, { x: p.x, y: p.y, w: p.w, h: p.h }); laySaveSoon(); } });
  Promise.all([invoke("zone_ready").catch(() => false), invoke("zone_close_all").catch(() => {})]).then(([ok]) => {
    layState.real = ok === true;
    layState.ready = true;
    for (const f of Object.values(lay.float)) if (f.win) f.boot = true; // sans prendre le clavier
    layApply();
  });
}
