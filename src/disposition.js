"use strict";
/* ================== Disposition de la fenêtre (comme dans Visual Studio) ==================
   Quatre zones : la barre latérale (Notes / Projets), l'éditeur, la console d'exécution et le
   panneau des extensions (#sidePanel, notes.panels).
   - Taille : on tire le bord d'une zone (poignée). Double-clic sur le bord : la zone se replie
     (la barre latérale se masque ; la console et le panneau gardent seulement leur en-tête).
   - Place : on fait glisser l'en-tête d'une zone (ou sa poignée ⠿) ; pendant le glissement, des
     repères montrent les places possibles et un aperçu montre où la zone ira :
     barre latérale à gauche / à droite, console en bas / à droite, panneau à gauche / à droite.
   - Tout est retenu dans localStorage (`notes.disposition`) ; la largeur du panneau reste dans
     `notes.panneau.largeur` (extensions.js). « Rétablir la disposition par défaut » remet tout.
   Raccourcis : Ctrl+Maj+B (barre latérale ; Ctrl+B = gras), Ctrl+J (console).
   La grille de `.app` est calculée ici (style en ligne) : les règles `.app.with-panel` de
   style.css ne servent plus que de secours. */

const LAY_KEY = "notes.disposition";
const LAY_DEFAULT = { side: "left", sideW: null, sideHidden: false, con: "bottom", conH: 230, conW: 440, conMin: false, panel: "right", panelMin: false };
const lay = (() => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LAY_KEY) || "{}") || {}; } catch { /* disposition abîmée : par défaut */ }
  const l = { ...LAY_DEFAULT, ...saved };
  if (!["left", "right"].includes(l.side)) l.side = "left";
  if (!["bottom", "right"].includes(l.con)) l.con = "bottom";
  if (!["left", "right"].includes(l.panel)) l.panel = "right";
  return l;
})();
const LAY_NAMES = { side: "Barre latérale", con: "Console", panel: "Panneau des extensions" };
const LAY_PLACES = { side: ["left", "right"], con: ["bottom", "right"], panel: ["left", "right"] };
const LAY_WHERE = { left: "À gauche", right: "À droite", bottom: "En bas" };

Object.assign(ICONS, {
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  sidebarRight: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  panelBottom: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/>',
  grip: '<circle cx="9" cy="6" r="1.3" fill="currentColor"/><circle cx="15" cy="6" r="1.3" fill="currentColor"/><circle cx="9" cy="12" r="1.3" fill="currentColor"/><circle cx="15" cy="12" r="1.3" fill="currentColor"/><circle cx="9" cy="18" r="1.3" fill="currentColor"/><circle cx="15" cy="18" r="1.3" fill="currentColor"/>',
  chevUp: '<path d="m7 15 5-5 5 5"/>',
  chevDown: '<path d="m7 9 5 5 5-5"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M9 13h12"/>',
});

const layEls = {
  app: document.querySelector(".app"),
  side: document.querySelector(".sidebar"),
  main: document.querySelector(".main"),
  work: null,
  sideGrip: null,
  sideBtn: null,
};
const layPanel = () => document.getElementById("sidePanel");
const layPanelShown = () => { const p = layPanel(); return !!p && !p.hidden; };
const layClamp = (v, a, b) => Math.round(Math.max(a, Math.min(b, v)));

function laySave() {
  if (typeof con !== "undefined") lay.conH = con.height;
  localStorage.setItem(LAY_KEY, JSON.stringify(lay));
}

/* ---------- tailles ---------- */
/** Largeur de la barre latérale : l'éditeur garde au moins ~520 px. */
function laySideWidth() {
  const def = innerWidth <= 900 ? 240 : 290;
  return layClamp(lay.sideW ?? def, 200, Math.max(200, Math.min(520, innerWidth - 580)));
}
/** Console affichée à droite : seulement s'il reste au moins 320 px à l'éditeur et 240 px à la
 *  console (sinon, dans une fenêtre étroite, elle repasse en bas sans changer le choix retenu). */
function layConRight() {
  if (lay.con !== "right" || !layEls.work) return false;
  return layEls.work.getBoundingClientRect().width >= 560;
}
/** Largeur de la console à droite : l'éditeur garde au moins ~320 px. */
function layConWidth() {
  const w = layEls.work ? layEls.work.getBoundingClientRect().width : innerWidth - 300;
  return layClamp(lay.conW, 240, Math.max(240, Math.min(900, w - 320)));
}

/* ---------- mise en place ---------- */
function laySetup() {
  const { app, side, main } = layEls;
  if (!app || !side || !main) return;
  app.classList.add("lay");
  // l'éditeur (#page) et la console côte à côte ou l'un sous l'autre
  const page = document.getElementById("page"), box = document.getElementById("console");
  const work = document.createElement("div");
  work.className = "lay-work";
  (page.closest(".duo") || page).before(work);
  // #page est dans `.duo`, qui peut montrer un volet à côté (duo.js)
  work.append(page.closest(".duo") || page, box);
  layEls.work = work;
  // bord de la barre latérale
  const g = document.createElement("div");
  g.className = "lay-grip lay-grip-side";
  g.dataset.tip = "Tirer pour changer la largeur · double-clic pour masquer (Ctrl+Maj+B)";
  side.appendChild(g);
  layEls.sideGrip = g;
  g.addEventListener("pointerdown", laySideResize);
  g.addEventListener("dblclick", () => laySetSideHidden(true));
  // poignée de la barre latérale (glisser = déplacer, clic = menu)
  const brand = side.querySelector(".brand");
  brand.querySelector("#btnNew").before(layHandle("side"));
  brand.addEventListener("pointerdown", (e) => layDragStart(e, "side"));
  // bouton « barre latérale » au début de la barre du haut
  const b = document.createElement("button");
  b.className = "icon-btn lay-side-btn";
  b.id = "btnSide";
  b.type = "button";
  b.addEventListener("click", () => laySetSideHidden(!lay.sideHidden));
  main.querySelector(".topbar").prepend(b);
  layEls.sideBtn = b;
  // console : poignée, bouton replier, glisser l'en-tête
  const head = box.querySelector(".con-head");
  head.prepend(layHandle("con"));
  const fold = document.createElement("button");
  fold.className = "mini-btn lay-fold";
  fold.id = "conFold";
  fold.type = "button";
  fold.addEventListener("click", () => laySetConMin(!lay.conMin));
  head.querySelector("#conClose").before(fold);
  head.addEventListener("pointerdown", (e) => layDragStart(e, "con"));
  head.addEventListener("dblclick", (e) => { if (!e.target.closest("button")) laySetConMin(!lay.conMin); });
  if (typeof con !== "undefined") con.height = layClamp(lay.conH || 230, 110, Math.max(110, innerHeight - 220));
  // le panneau des extensions est créé plus tard (extensions.js) : on l'équipe quand il arrive
  new MutationObserver(() => { layDecoratePanel(); layApply(); }).observe(app, { childList: true, attributes: true, attributeFilter: ["class"] });
  layDecoratePanel();
  addEventListener("resize", () => layApply());
}
function layHandle(zone) {
  const h = document.createElement("button");
  h.type = "button";
  h.className = "mini-btn lay-handle";
  h.dataset.zone = zone;
  h.dataset.tip = `${LAY_NAMES[zone]} : glisser pour déplacer · clic pour les options`;
  h.innerHTML = svg("grip");
  h.addEventListener("click", (e) => { e.stopPropagation(); if (!h._dragged) layMenu(zone, h); h._dragged = false; });
  return h;
}
function layDecoratePanel() {
  const p = layPanel();
  if (!p || p.dataset.lay) return;
  p.dataset.lay = "1";
  const head = p.querySelector(".side-panel-head");
  head.prepend(layHandle("panel"));
  const fold = document.createElement("button");
  fold.type = "button";
  fold.className = "mini-btn lay-fold";
  fold.addEventListener("click", (e) => { e.stopPropagation(); laySetPanelMin(!lay.panelMin); });
  head.querySelector(".side-panel-close").before(fold);
  head.addEventListener("pointerdown", (e) => layDragStart(e, "panel"));
  // panneau replié : un clic n'importe où le rouvre
  p.addEventListener("click", (e) => { if (lay.panelMin && !e.target.closest(".lay-handle, .side-panel-close")) laySetPanelMin(false); });
}

/** Applique la disposition : ordre et largeur des colonnes, classes. */
function layApply() {
  const { app, side, main, work } = layEls;
  if (!app || !work) return;
  const panel = layPanel(), shown = layPanelShown();
  const sideOn = !lay.sideHidden;
  const order = [];
  if (sideOn && lay.side === "left") order.push(["side", side]);
  if (shown && lay.panel === "left") order.push(["panel", panel]);
  order.push(["main", main]);
  if (shown && lay.panel === "right") order.push(["panel", panel]);
  if (sideOn && lay.side === "right") order.push(["side", side]);
  const cols = order.map(([k, node], i) => {
    node.style.order = String(i);
    return k === "side" ? laySideWidth() + "px" : k === "panel" ? "auto" : "minmax(0, 1fr)";
  });
  if (panel && !shown) panel.style.order = "";
  const tpl = cols.join(" ");
  if (app.style.gridTemplateColumns !== tpl) app.style.gridTemplateColumns = tpl;
  const set = (node, c, on) => { if (node && node.classList.contains(c) !== !!on) node.classList.toggle(c, !!on); };
  set(app, "side-right", lay.side === "right");
  set(app, "side-hidden", lay.sideHidden);
  set(app, "panel-left", lay.panel === "left");
  const conRight = layConRight();
  set(work, "con-right", conRight);
  work.style.setProperty("--lay-con-w", layConWidth() + "px");
  const box = document.getElementById("console");
  set(box, "lay-min", lay.conMin);
  if (panel) set(panel, "lay-min", lay.panelMin);
  // boutons et bulles
  const sb = layEls.sideBtn;
  if (sb) {
    sb.innerHTML = svg(lay.side === "right" ? "sidebarRight" : "sidebar");
    sb.classList.toggle("on", !lay.sideHidden);
    sb.dataset.tip = (lay.sideHidden ? "Afficher" : "Masquer") + " la barre latérale (Ctrl+Maj+B)";
  }
  const cf = document.getElementById("conFold");
  if (cf) {
    // en bas : ˅ replie, ˄ déplie ; à droite : › replie, ‹ déplie
    cf.innerHTML = svg(conRight ? "chevronRight" : lay.conMin ? "chevUp" : "chevDown");
    cf.classList.toggle("flip", conRight && lay.conMin);
    cf.dataset.tip = lay.conMin ? "Déplier la console (Ctrl+J)" : "Replier la console (Ctrl+J)";
  }
  const pf = panel && panel.querySelector(".lay-fold");
  if (pf) {
    pf.innerHTML = svg("chevronRight");
    pf.classList.toggle("flip", (lay.panel === "right") === lay.panelMin);
    pf.dataset.tip = lay.panelMin ? "Déplier le panneau" : "Replier le panneau";
  }
  // l'éditeur de code recalcule ses lignes visibles
  if (typeof code !== "undefined" && el.codeHost && !el.codeHost.hidden) requestAnimationFrame(() => code.refresh());
}

/* ---------- replier / déplier ---------- */
function laySetSideHidden(hidden) {
  lay.sideHidden = !!hidden;
  layApply();
  laySave();
}
function laySetConMin(min) {
  lay.conMin = !!min;
  layApply();
  laySave();
}
function laySetPanelMin(min) {
  lay.panelMin = !!min;
  layApply();
  laySave();
}
/** Ctrl+J : replie / déplie la console (ou l'affiche sur une note de code qu'on peut lancer). */
function layToggleConsole() {
  const box = document.getElementById("console");
  if (box.hidden) {
    if (el.btnRun && !el.btnRun.hidden && typeof showConsole === "function") { lay.conMin = false; showConsole(true); layApply(); laySave(); }
    else toast("La console s'affiche avec les fichiers de code qu'on peut exécuter (F5).", "info");
    return;
  }
  laySetConMin(!lay.conMin);
}
function layPlace(zone, where) {
  if (!LAY_PLACES[zone].includes(where)) return;
  lay[zone] = where;
  if (zone === "side") lay.sideHidden = false;
  layApply();
  laySave();
}
function layReset() {
  Object.assign(lay, LAY_DEFAULT);
  if (typeof con !== "undefined") { con.height = 230; if (!con.box.hidden) con.box.style.height = "230px"; }
  localStorage.removeItem("notes.panneau.largeur");
  layPanel()?.style.setProperty("--side-panel-w", "380px");
  layApply();
  laySave();
}

/* ---------- tailles : tirer les bords ---------- */
function layResize(e, onMove, onEnd) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  // la poignée tirée (l'écouteur peut être sur document : on ne prend pas currentTarget)
  const t = e.target.closest(".lay-grip, #conGrip, .side-panel-grip") || e.target;
  try { t.setPointerCapture(e.pointerId); } catch { /* ignoré */ }
  document.body.classList.add("lay-resizing");
  t.classList.add("active");
  const move = (ev) => onMove(ev);
  const up = () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", up);
    document.body.classList.remove("lay-resizing");
    t.classList.remove("active");
    onEnd && onEnd();
    laySave();
    if (typeof code !== "undefined" && el.codeHost && !el.codeHost.hidden) code.refresh();
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", up);
}
function laySideResize(e) {
  const x0 = e.clientX, w0 = layEls.side.getBoundingClientRect().width;
  layResize(e, (ev) => {
    const dx = ev.clientX - x0;
    lay.sideW = layClamp(w0 + (lay.side === "right" ? -dx : dx), 200, 520);
    layApply();
  });
}
// La console (console.js) et le panneau (extensions.js) ont déjà leur poignée : on la reprend
// seulement quand ils sont placés autrement (console à droite, panneau à gauche) ou repliés.
document.addEventListener("pointerdown", (e) => {
  const t = e.target;
  if (!(t instanceof Element) || e.button !== 0) return;
  if (t.id === "conGrip") {
    if (lay.conMin) { lay.conMin = false; layApply(); } // tirer le bord d'une console repliée la déplie
    if (layConRight()) {
      const x0 = e.clientX, w0 = con.box.getBoundingClientRect().width;
      layResize(e, (ev) => { lay.conW = layClamp(w0 + x0 - ev.clientX, 240, 900); layApply(); });
    } else document.addEventListener("pointerup", () => setTimeout(laySave), { once: true });
  } else if (t.classList.contains("side-panel-grip")) {
    const p = layPanel();
    if (lay.panelMin) { lay.panelMin = false; layApply(); }
    if (p && lay.panel === "left") {
      const x0 = e.clientX, w0 = p.getBoundingClientRect().width;
      p.classList.add("resizing");
      layResize(e, (ev) => p.style.setProperty("--side-panel-w", extPanelClamp(w0 + ev.clientX - x0) + "px"), () => {
        p.classList.remove("resizing");
        localStorage.setItem("notes.panneau.largeur", String(Math.round(p.getBoundingClientRect().width)));
      });
    }
  }
}, true);
// double-clic sur un bord : la zone se replie
document.addEventListener("dblclick", (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (t.id === "conGrip") { e.stopPropagation(); laySetConMin(!lay.conMin); }
  else if (t.classList.contains("side-panel-grip")) { e.stopPropagation(); laySetPanelMin(!lay.panelMin); }
}, true);

/* ---------- déplacer une zone : glisser son en-tête ---------- */
const layDrag = { zone: null, x0: 0, y0: 0, on: false, target: null, dock: null, handle: null };
function layDragStart(e, zone) {
  if (e.button !== 0) return;
  const handle = e.target.closest(".lay-handle");
  // les boutons et champs de l'en-tête gardent leur rôle (sauf la poignée)
  if (!handle && e.target.closest("button, input, select, a, label, img")) return;
  if (zone === "panel" && lay.panelMin && !handle) return;
  if (document.querySelector(".tour")) return; // pas pendant la visite guidée
  Object.assign(layDrag, { zone, x0: e.clientX, y0: e.clientY, on: false, target: null, handle });
  if (handle) handle._dragged = false;
  document.addEventListener("pointermove", layDragMove);
  document.addEventListener("pointerup", layDragEnd);
  document.addEventListener("pointercancel", layDragCancel);
  document.addEventListener("keydown", layDragKey, true);
}
/** Places possibles de la zone : rectangle d'aperçu + repère. */
function layTargets(zone) {
  const W = innerWidth, H = innerHeight;
  if (zone === "side") {
    const w = laySideWidth();
    return [
      { where: "left", rect: { x: 0, y: 0, w, h: H } },
      { where: "right", rect: { x: W - w, y: 0, w, h: H } },
    ];
  }
  if (zone === "panel") {
    const p = layPanel(), m = layEls.main.getBoundingClientRect(), pr = p.getBoundingClientRect();
    const L = Math.min(m.left, pr.left), R = Math.max(m.right, pr.right), w = pr.width;
    return [
      { where: "left", rect: { x: L, y: 0, w, h: H } },
      { where: "right", rect: { x: R - w, y: 0, w, h: H } },
    ];
  }
  const r = layEls.work.getBoundingClientRect();
  const h = Math.min(con.height, r.height - 120), w = Math.min(layClamp(lay.conW, 240, 900), r.width - 320);
  return [
    { where: "bottom", rect: { x: r.left, y: r.bottom - h, w: r.width, h } },
    { where: "right", rect: { x: r.right - w, y: r.top, w, h: r.height } },
  ];
}
function layPick(zone, x, y, targets) {
  if (zone === "con") {
    const r = layEls.work.getBoundingClientRect();
    const dx = (r.right - x) / Math.max(1, r.width), dy = (r.bottom - y) / Math.max(1, r.height);
    return targets.find((t) => t.where === (dx < dy ? "right" : "bottom"));
  }
  const [a, b] = targets;
  const mid = (a.rect.x + a.rect.w / 2 + b.rect.x + b.rect.w / 2) / 2;
  return x < mid ? a : b;
}
function layDragMove(e) {
  const d = layDrag;
  if (!d.on) {
    if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 6) return;
    d.on = true;
    if (d.handle) d.handle._dragged = true;
    hideTip();
    if (typeof closeMenu === "function") closeMenu();
    document.body.classList.add("lay-dragging");
    const dock = document.createElement("div");
    dock.className = "lay-dock";
    d.targets = layTargets(d.zone);
    dock.innerHTML = `<div class="lay-preview"></div>${d.targets.map((t) => {
      const cx = t.rect.x + t.rect.w / 2, cy = t.rect.y + t.rect.h / 2;
      const ic = t.where === "bottom" ? "panelBottom" : t.where === "right" ? "sidebarRight" : "sidebar";
      return `<div class="lay-hint" data-where="${t.where}" style="left:${cx}px;top:${cy}px">${svg(ic)}<span>${LAY_WHERE[t.where]}</span></div>`;
    }).join("")}<div class="lay-ghost">${svg("grip")}<span>${esc(LAY_NAMES[d.zone])}</span></div>`;
    document.body.appendChild(dock);
    d.dock = dock;
  }
  const t = layPick(d.zone, e.clientX, e.clientY, d.targets);
  d.target = t;
  const pv = d.dock.querySelector(".lay-preview");
  Object.assign(pv.style, { left: t.rect.x + "px", top: t.rect.y + "px", width: t.rect.w + "px", height: t.rect.h + "px" });
  d.dock.querySelectorAll(".lay-hint").forEach((h) => h.classList.toggle("on", h.dataset.where === t.where));
  const g = d.dock.querySelector(".lay-ghost");
  g.style.left = e.clientX + 14 + "px";
  g.style.top = e.clientY + 14 + "px";
}
function layDragStop() {
  document.removeEventListener("pointermove", layDragMove);
  document.removeEventListener("pointerup", layDragEnd);
  document.removeEventListener("pointercancel", layDragCancel);
  document.removeEventListener("keydown", layDragKey, true);
  document.body.classList.remove("lay-dragging");
  layDrag.dock?.remove();
  layDrag.dock = null;
}
function layDragEnd() {
  const { on, target, zone } = layDrag;
  layDragStop();
  if (on && target) layPlace(zone, target.where);
}
function layDragCancel() { layDrag.target = null; layDragStop(); }
function layDragKey(e) {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  layDragCancel();
}

/* ---------- menu d'une zone (clic sur la poignée) ---------- */
function layMenu(zone, at) {
  const items = [{ head: LAY_NAMES[zone] }];
  for (const w of LAY_PLACES[zone]) items.push({ label: LAY_WHERE[w], check: lay[zone] === w, fn: () => layPlace(zone, w) });
  items.push(null);
  if (zone === "side") items.push({ label: "Masquer la barre latérale", icon: "sidebar", key: "Ctrl+Maj+B", fn: () => laySetSideHidden(true) });
  if (zone === "con") items.push({ label: lay.conMin ? "Déplier la console" : "Replier la console", icon: lay.conMin ? "chevUp" : "chevDown", key: "Ctrl+J", fn: () => laySetConMin(!lay.conMin) });
  if (zone === "panel") items.push({ label: lay.panelMin ? "Déplier le panneau" : "Replier le panneau", icon: "chevronRight", fn: () => laySetPanelMin(!lay.panelMin) });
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
function renderLayoutSettings(box) {
  if (!box) return;
  const seg = (key, opts) => `<div class="seg lay-seg" data-lay="${key}">${opts.map(([v, label, ic]) => `<button data-v="${v}">${ic ? svg(ic) : ""}${label}</button>`).join("")}</div>`;
  box.innerHTML = `
    <h4>${svg("layout")} Onglets et disposition</h4>
    <div class="s-row"><div><b>Onglets des notes</b><small>Chaque note ouverte a son onglet au-dessus de l'éditeur. Ctrl+Tab pour passer de l'une à l'autre, Ctrl+W pour fermer, clic droit pour épingler.</small></div>
      <button class="switch lay-switch" role="switch" data-lay-switch="tabs"><span class="knob"></span></button></div>
    <div class="s-row"><div><b>Barre latérale</b><small>Notes et Projets. Ctrl+Maj+B pour la masquer ou l'afficher.</small></div>
      ${seg("side", [["left", "À gauche", "sidebar"], ["right", "À droite", "sidebarRight"], ["hidden", "Masquée", ""]])}</div>
    <div class="s-row"><div><b>Console</b><small>Sortie des programmes (F5). Ctrl+J pour la replier.</small></div>
      ${seg("con", [["bottom", "En bas", "panelBottom"], ["right", "À droite", "sidebarRight"]])}</div>
    <div class="s-row"><div><b>Panneau des extensions</b><small>Claude, statistiques… quand une extension en ouvre un.</small></div>
      ${seg("panel", [["left", "À gauche", "sidebar"], ["right", "À droite", "sidebarRight"]])}</div>
    <div class="s-info">${svg("info")}<span>Tire le bord d'une zone pour changer sa taille, double-clique dessus pour la replier. Pour déplacer une zone, fais glisser son en-tête (ou sa poignée ${svg("grip")}) : des repères montrent où elle peut aller.</span></div>
    <div class="s-row"><div><b>Disposition par défaut</b><small>Remet les zones à leur place et à leur taille d'origine.</small></div>
      <button class="btn" id="sLayReset">${svg("refresh")}<span>Rétablir la disposition par défaut</span></button></div>`;
  const render = () => {
    box.querySelectorAll(".lay-seg").forEach((s) => {
      const key = s.dataset.lay;
      const cur = key === "side" && lay.sideHidden ? "hidden" : lay[key];
      s.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === cur));
    });
    const sw = box.querySelector('[data-lay-switch="tabs"]');
    const on = typeof tabsEnabled === "function" ? tabsEnabled() : false;
    sw.classList.toggle("on", on);
    sw.setAttribute("aria-checked", String(on));
  };
  box.querySelectorAll(".lay-seg").forEach((s) => s.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (s.dataset.lay === "side" && b.dataset.v === "hidden") laySetSideHidden(true);
    else layPlace(s.dataset.lay, b.dataset.v);
    render();
  }));
  box.querySelector('[data-lay-switch="tabs"]').addEventListener("click", () => {
    if (typeof tabsSetEnabled === "function") tabsSetEnabled(!tabsEnabled());
    render();
  });
  box.querySelector("#sLayReset").addEventListener("click", () => { layReset(); render(); toast("Disposition par défaut rétablie", "ok"); });
  render();
}

/* ---------- palette de commandes et aide des raccourcis ---------- */
if (typeof BUILTIN_COMMANDS !== "undefined") BUILTIN_COMMANDS.push(
  ["barre-laterale", "Afficher / masquer la barre latérale (Ctrl+Maj+B)", () => laySetSideHidden(!lay.sideHidden)],
  ["barre-laterale-cote", "Barre latérale : changer de côté", () => layPlace("side", lay.side === "left" ? "right" : "left")],
  ["console-replier", "Replier / déplier la console (Ctrl+J)", () => layToggleConsole()],
  ["console-place", "Console : en bas / à droite", () => layPlace("con", lay.con === "bottom" ? "right" : "bottom")],
  ["panneau-cote", "Panneau des extensions : changer de côté", () => layPlace("panel", lay.panel === "left" ? "right" : "left")],
  ["disposition-defaut", "Rétablir la disposition par défaut", () => { layReset(); toast("Disposition par défaut rétablie", "ok"); }],
  ["disposition", "Disposition de la fenêtre (Paramètres)", () => openSettings("look")],
);
if (typeof SHORTCUTS !== "undefined") SHORTCUTS.push(
  ["Ctrl + Maj + B", "Afficher / masquer la barre latérale"], ["Ctrl + J", "Replier / déplier la console"],
);

// la visite guidée montre la barre latérale : on la réaffiche si elle est masquée
for (const name of ["startTutorial", "startTour"]) {
  const f = window[name];
  if (typeof f === "function") window[name] = function (...a) { if (lay.sideHidden) laySetSideHidden(false); return f.apply(this, a); };
}

laySetup();
layApply();
