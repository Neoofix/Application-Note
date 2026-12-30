"use strict";
/* ================== Zones dans une fenêtre à part ==================
   Chargé en premier. Une zone (barre latérale, console, panneau) peut quitter la fenêtre principale :
   `winOpen` ouvre une fenêtre vide (`src-tauri/src/fenetres.rs`) et y **déplace** les éléments de la
   zone, sans les recréer. Le code reste dans la fenêtre principale ; rien ne se charge dans l'autre.

   Pour que tous les modules continuent de marcher sans le savoir, la page fait comme s'il n'y avait
   qu'un seul document :
   - les écouteurs clavier et souris posés sur `document` ou `window` sont posés aussi dans les
     fenêtres à part (raccourcis, clic ailleurs qui ferme un menu, glisser…) ;
   - `getElementById`, `querySelector(All)`, `activeElement`, `elementFromPoint` cherchent partout ;
   - les menus et la bulle d'aide s'affichent dans la fenêtre où l'on vient de cliquer (`wins.last`),
     et `innerWidth` / `innerHeight` donnent alors sa taille.
   Les dialogues et les messages restent dans la fenêtre principale, qui passe devant.
   Sans fenêtre à part, tout cela ne change rien. */

const wins = {
  /** zone -> { zone, win, doc, node, mark } */
  open: new Map(),
  /** Document du dernier clic ou de la dernière touche. */
  last: document,
  /** Écouteurs à recopier : { win, type, fn, run, opts } */
  list: [],
  size: { w: Object.getOwnPropertyDescriptor(window, "innerWidth"), h: Object.getOwnPropertyDescriptor(window, "innerHeight") },
};
const WIN_EVENTS = /^(key|pointer|mouse|click|dblclick|auxclick|contextmenu|wheel|touch|focusin|focusout|copy|cut|paste|input|beforeinput|change|drag|drop|submit|scroll)/;
const winDocs = () => [...wins.open.values()].map((r) => r.doc).filter(Boolean);
const winOther = (d) => d !== document && winDocs().includes(d);

{
  const D = Document.prototype, add = EventTarget.prototype.addEventListener, remove = EventTarget.prototype.removeEventListener;
  const capture = (o) => (typeof o === "object" && o ? !!o.capture : !!o);
  for (const [target, isWin] of [[document, false], [window, true]]) {
    const same = (l, type, fn, opts) => l.win === isWin && l.type === type && l.fn === fn && capture(l.opts) === capture(opts);
    target.addEventListener = function (type, fn, opts) {
      if (!fn || !WIN_EVENTS.test(type)) return add.call(target, type, fn, opts);
      if (wins.list.some((l) => same(l, type, fn, opts))) return undefined;
      // « once » : une seule fois pour toutes les fenêtres
      const run = opts?.once ? function (e) { target.removeEventListener(type, fn, opts); return typeof fn === "function" ? fn.call(this, e) : fn.handleEvent(e); } : fn;
      wins.list.push({ win: isWin, type, fn, run, opts });
      for (const d of winDocs()) add.call(isWin ? d.defaultView : d, type, run, opts);
      return add.call(target, type, run, opts);
    };
    target.removeEventListener = function (type, fn, opts) {
      const i = wins.list.findIndex((l) => same(l, type, fn, opts));
      if (i < 0) return remove.call(target, type, fn, opts);
      const [{ run }] = wins.list.splice(i, 1);
      for (const d of winDocs()) remove.call(isWin ? d.defaultView : d, type, run, opts);
      return remove.call(target, type, run, opts);
    };
  }
  const first = (name) => function (a) {
    const x = D[name].call(document, a);
    if (x || !wins.open.size) return x;
    for (const d of winDocs()) { const y = D[name].call(d, a); if (y) return y; }
    return null;
  };
  document.getElementById = first("getElementById");
  document.querySelector = first("querySelector");
  document.querySelectorAll = function (s) {
    const l = D.querySelectorAll.call(document, s);
    return wins.open.size ? [...l, ...winDocs().flatMap((d) => [...D.querySelectorAll.call(d, s)])] : l;
  };
  const focused = D.hasFocus;
  document.hasFocus = () => focused.call(document) || winDocs().some((d) => focused.call(d));
  const act = Object.getOwnPropertyDescriptor(D, "activeElement") || Object.getOwnPropertyDescriptor(Element.prototype, "activeElement");
  if (act?.get) Object.defineProperty(document, "activeElement", { configurable: true, get() { const d = winDocs().find((x) => focused.call(x)); return act.get.call(d || document); } });
  document.elementFromPoint = (x, y) => D.elementFromPoint.call(winOther(wins.last) ? wins.last : document, x, y);
  // texte sélectionné dans une fenêtre à part (console…) ; sinon la sélection de la note
  const sel = window.getSelection.bind(window);
  window.getSelection = document.getSelection = () => {
    const d = winDocs().find((x) => focused.call(x)), s = d && d.defaultView.getSelection();
    return s && s.type === "Range" ? s : sel();
  };
  // un élément d'une autre fenêtre est un élément
  Object.defineProperty(Element, Symbol.hasInstance, { configurable: true, value(x) { return this === Element ? !!x && x.nodeType === 1 && typeof x.closest === "function" : Function.prototype[Symbol.hasInstance].call(this, x); } });
  for (const [name, key] of [["innerWidth", "w"], ["innerHeight", "h"]]) {
    const base = wins.size[key];
    if (base?.get) Object.defineProperty(window, name, { configurable: true, get: () => (winOther(wins.last) ? wins.last.defaultView[name] : base.get.call(window)), set: (v) => base.set?.call(window, v) });
  }
  for (const type of ["pointerdown", "pointerover", "keydown", "contextmenu"]) window.addEventListener(type, (e) => { const d = e.target?.ownerDocument || e.target; if (d?.defaultView) wins.last = d; }, true);
}
/** Taille de la fenêtre principale, même si l'on vient de cliquer dans une autre. */
const winMainSize = () => ({ w: document.documentElement.clientWidth, h: document.documentElement.clientHeight });
/** Où afficher un menu, une bulle ou un élément qu'on glisse. */
const winBody = () => (winOther(wins.last) ? wins.last.body : document.body);

// les menus s'ouvrent là où l'on a cliqué ; un dialogue fait passer la fenêtre principale devant
winWatch();
function winWatch() {
  const body = document.body, put = Node.prototype.appendChild;
  body.appendChild = function (n) {
    return put.call(n.nodeType === 1 && n.matches(".popover, .tn-ghost") && !n.id ? winBody() : body, n);
  };
  const front = new MutationObserver((l) => {
    if (!wins.open.size || !winOther(wins.last)) return;
    if (l.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && n.matches(".backdrop, .tour")))) {
      wins.last = document;
      winInvoke("zone_focus_main");
    }
  });
  for (const n of [body, document.getElementById("modalRoot")]) if (n) front.observe(n, { childList: true });
  const copy = () => { for (const r of wins.open.values()) if (r.doc) winLook(r); };
  let t = 0;
  const later = () => { if (wins.open.size) { clearTimeout(t); t = setTimeout(copy, 40); } };
  new MutationObserver(later).observe(document.head, { childList: true, subtree: true, characterData: true, attributes: true });
  new MutationObserver(() => { for (const r of wins.open.values()) if (r.doc) winRoot(r); }).observe(document.documentElement, { attributes: true });
  new MutationObserver(() => { for (const r of wins.open.values()) if (r.doc) winRoot(r); }).observe(body, { attributes: true });
}
const winInvoke = (cmd, args) => Promise.resolve(window.__TAURI__?.core?.invoke(cmd, args)).catch(() => null);

/** Classes, thème et réglages de `<html>` et `<body>`. */
function winRoot(r) {
  const from = document.documentElement, to = r.doc.documentElement;
  for (const a of [...to.attributes]) if (!from.hasAttribute(a.name)) to.removeAttribute(a.name);
  for (const a of from.attributes) if (to.getAttribute(a.name) !== a.value) to.setAttribute(a.name, a.value);
  to.classList.add("zone-win");
  const cls = document.body.className;
  if (r.doc.body.className !== cls) r.doc.body.className = cls;
}
/** Feuilles de style : les mêmes, dans le même ordre (thèmes, personnalisation et extensions comprises). */
function winLook(r) {
  const want = [...document.head.querySelectorAll('link[rel="stylesheet"], style')], head = r.doc.head;
  const key = (s) => (s.tagName === "LINK" ? s.href : s.textContent);
  const have = [...head.querySelectorAll('link[rel="stylesheet"], style')];
  if (want.length === have.length && want.every((s, i) => key(s) === key(have[i]) && s.media === have[i].media && s.disabled === have[i].disabled)) return;
  const links = new Map(have.filter((s) => s.tagName === "LINK").map((s) => [s.href, s]));
  have.forEach((s) => { if (s.tagName !== "LINK") s.remove(); });
  for (const s of want) {
    let c = s.tagName === "LINK" && links.get(s.href);
    if (!c) {
      c = r.doc.createElement(s.tagName);
      for (const a of s.attributes) c.setAttribute(a.name, a.value);
      if (s.tagName === "LINK") c.href = s.href; else c.textContent = s.textContent;
    }
    head.appendChild(c);
    c.disabled = s.disabled;
  }
}
/** Remplit la page vide de la fenêtre avec la zone. */
function winFill(r) {
  const d = r.doc = r.win.document, w = r.win, add = EventTarget.prototype.addEventListener;
  d.title = "Notes";
  const scroll = winScrolls(r.node);
  winRoot(r);
  winLook(r);
  d.body.appendChild(r.node); // l'élément change de document, avec ses écouteurs
  winScrolls(r.node, scroll);
  for (const l of wins.list) add.call(l.win ? w : d, l.type, l.run, l.opts);
  add.call(d, "keydown", (e) => { if (e.altKey && e.key === "F4") { e.preventDefault(); r.gone?.(); } }); // Windows ne ferme pas seul une fenêtre sans barre de titre
  add.call(w, "pagehide", () => { if (r.doc === d) setTimeout(() => winCheck(r)); });
}
/** Défilements d'une zone : lus, puis remis après l'avoir déplacée. */
function winScrolls(node, back) {
  if (back) { for (const [n, x, y] of back) { n.scrollLeft = x; n.scrollTop = y; } return null; }
  return [node, ...node.querySelectorAll("*")].filter((n) => n.scrollTop || n.scrollLeft).map((n) => [n, n.scrollLeft, n.scrollTop]);
}
/** La page a été remplacée ou la fenêtre fermée de l'extérieur : rien n'est perdu. */
function winCheck(r) {
  if (wins.open.get(r.zone) !== r) return;
  let doc = null;
  try { doc = r.win.closed ? null : r.win.document; } catch { /* plus accessible */ }
  if (!doc) { r.gone?.(); return; }
  if (doc !== r.doc && doc.body) winFill(r);
}
/** Document de la fenêtre qu'on vient d'ouvrir, ou null. La page vide peut être rechargée une fois au départ : on attend qu'elle ne change plus. */
async function winReady(win) {
  const t0 = performance.now();
  let doc = null, since = 0;
  while (performance.now() - t0 < 4000) {
    let d = null;
    try { d = win.closed ? null : win.document; if (d && !(d.body && d.readyState === "complete")) d = null; } catch { /* pas accessible */ }
    if (d !== doc) { doc = d; since = performance.now(); }
    if (doc && performance.now() - since > 120) break;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  return doc;
}
let winTimer = 0;

/**
 * Ouvre une fenêtre pour `node`. `geo` : { x, y (pixels de l'écran) ou rien = sous la souris, w, h }.
 * `gone` est appelé si la fenêtre disparaît. Renvoie `false` si les fenêtres ne marchent pas ici.
 * À appeler tout de suite après un clic, sans attente : sinon le moteur peut la refuser.
 */
async function winOpen(zone, node, geo, gone, focus = true) {
  if (wins.open.has(zone)) return true;
  const w = Math.round(geo.w), h = Math.round(geo.h), at = Number.isFinite(geo.x) && Number.isFinite(geo.y) ? `${Math.round(geo.x)},${Math.round(geo.y)}` : "souris";
  let win = null;
  try { win = window.open(`about:blank#${zone},${at},${w},${h}`, `notes-${zone}`, `popup,width=${w},height=${h}`); } catch { /* refusée */ }
  if (!win) return false;
  const r = { zone, node, win, doc: null, mark: document.createComment(zone), gone };
  wins.open.set(zone, r);
  const doc = await winReady(win);
  if (wins.open.get(zone) !== r) { try { win.close(); } catch { /* déjà fermée */ } return true; } // rangée entre-temps
  if (!doc) { wins.open.delete(zone); try { win.close(); } catch { /* ignoré */ } winInvoke("zone_close", { zone }); return false; }
  node.before(r.mark);
  winFill(r);
  if (!winTimer) winTimer = setInterval(() => { for (const x of wins.open.values()) if (x.doc) winCheck(x); }, 700);
  winInvoke("zone_show", { zone, focus });
  return true;
}
/** Remet la zone à sa place dans la fenêtre principale et ferme l'autre. */
function winClose(zone) {
  const r = wins.open.get(zone);
  if (!r) return;
  wins.open.delete(zone);
  if (!wins.open.size) { clearInterval(winTimer); winTimer = 0; }
  if (r.doc) {
    const scroll = winScrolls(r.node);
    r.mark.replaceWith(r.node);
    winScrolls(r.node, scroll);
  }
  if (!winOther(wins.last)) wins.last = document;
  r.doc = null;
  try { r.win.close(); } catch { /* déjà fermée */ }
  winInvoke("zone_close", { zone });
}
// interface rechargée ou fermée : les fenêtres à part se ferment
window.addEventListener("pagehide", () => { for (const r of wins.open.values()) { try { r.win.close(); } catch { /* ignoré */ } } });
