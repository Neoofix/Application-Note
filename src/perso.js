"use strict";
/* ================== Personnalisation ==================
   Tout ce que l'utilisateur peut régler à son goût, en plus du thème, de la couleur, de la police et
   de la disposition (main.js, disposition.js, focus.js, extension Thèmes) :
   - interface : taille (zoom de la webview, commande `ui_zoom` : toute la page suit, donc menus,
     bulles, glisser et tutoriel restent justes), densité, arrondis, animations, couleur libre, police ;
   - texte des notes : interligne, espace entre paragraphes, largeur précise, police et taille du code,
     texte justifié (à l'affichage seulement : rien n'est écrit dans la note) ;
   - liste des notes : lignes d'aperçu, date, type, pied de page, forme de la date ;
   - boutons de la barre du haut et de la barre d'outils (visibles, ordre, séparateurs) ;
   - raccourcis clavier (redirection : voir « Raccourcis ») ;
   - démarrage ; exporter / importer mes réglages.
   Gardé dans localStorage : `notes.perso` (seulement ce qui diffère du réglage d'origine) et
   `notes.raccourcis`. Chaque valeur lue est vérifiée (PERSO_FIELDS) : une valeur abîmée est ignorée.
   Appliqué dès le chargement, avant que la fenêtre s'affiche.
   Secours : Ctrl+Alt+Maj+0 (fixe) rétablit l'apparence. */

const PERSO_KEY = "notes.perso";
const PK_KEY = "notes.raccourcis";
const PERSO_MAC = /Mac/i.test(navigator.platform || navigator.userAgent);

/* ---------- réglages : valeur d'origine et vérification ---------- */
const PERSO_FONT_OK = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u;
const pfNum = (def, min, max, int = false) => ({ def, ok: (v) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max && (!int || Number.isInteger(v)), min, max });
const pfOne = (def, list) => ({ def, ok: (v) => list.includes(v), list });
const pfBool = (def) => ({ def, ok: (v) => typeof v === "boolean" });
const pfFont = () => ({ def: "", ok: (v) => v === "" || (typeof v === "string" && PERSO_FONT_OK.test(v)) });
const persoBarOk = (v) => v === null || (typeof v === "object" && ["order", "off"].every((k) => Array.isArray(v[k]) && v[k].length <= 120
  && v[k].every((x) => typeof x === "string" && x.length <= 100)));
const PERSO_FIELDS = {
  taille: pfNum(100, 80, 140, true),
  densite: pfOne("normale", ["compacte", "normale", "aeree"]),
  arrondis: pfOne("ronds", ["droits", "legers", "ronds"]),
  animations: pfOne("normales", ["normales", "reduites", "aucune"]),
  police: pfFont(),
  interligne: pfNum(1.72, 1.2, 2.4),
  paragraphes: pfNum(0, 0, 24, true),
  /** 0 = largeur choisie au-dessus (Normale / Large / Pleine) */
  largeur: { def: 0, ok: (v) => v === 0 || (Number.isInteger(v) && v >= 480 && v <= 1800), min: 480, max: 1800 },
  policeCode: pfFont(),
  tailleCode: pfNum(88, 70, 120, true),
  justifie: pfBool(false),
  apercu: pfNum(2, 0, 3, true),
  date: pfBool(true),
  type: pfBool(true),
  pied: pfBool(true),
  formeDate: pfOne("relative", ["relative", "complete"]),
  barreHaut: { def: null, ok: persoBarOk },
  barreOutils: { def: null, ok: persoBarOk },
  demarrage: pfOne("derniere", ["derniere", "vide", "nouvelle"]),
  ongletDepart: pfOne("dernier", ["dernier", "notes", "projet"]),
};
/** Réglages de démarrage : pas touchés par « Rétablir l'apparence ». */
const PERSO_START = ["demarrage", "ongletDepart"];

function persoReadObject(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}
/** Garde seulement les réglages connus et valables ; `bad` reçoit les noms des autres. */
function persoClean(src, bad = []) {
  const out = {};
  for (const [k, v] of Object.entries(src || {})) {
    if (!Object.hasOwn(PERSO_FIELDS, k)) { bad.push(k); continue; }
    let good = false;
    try { good = PERSO_FIELDS[k].ok(v); } catch { good = false; }
    if (good) out[k] = v; else bad.push(k);
  }
  return out;
}
const persoDefaults = () => Object.fromEntries(Object.entries(PERSO_FIELDS).map(([k, f]) => [k, f.def]));
const perso = { ...persoDefaults(), ...persoClean(persoReadObject(PERSO_KEY)) };
const persoSame = (k) => JSON.stringify(perso[k]) === JSON.stringify(PERSO_FIELDS[k].def);

function persoStore() {
  const keep = Object.fromEntries(Object.keys(PERSO_FIELDS).filter((k) => !persoSame(k)).map((k) => [k, perso[k]]));
  try {
    if (Object.keys(keep).length) localStorage.setItem(PERSO_KEY, JSON.stringify(keep));
    else localStorage.removeItem(PERSO_KEY);
  } catch { /* stockage plein */ }
}
function persoSet(key, value) {
  if (!PERSO_FIELDS[key] || !PERSO_FIELDS[key].ok(value)) return;
  perso[key] = value;
  persoStore();
  persoApply(key);
}

// Listes gardées par d'autres fichiers et relues sans filet au démarrage : abîmées, elles sont oubliées.
for (const key of ["notes.ouverts", "notes.commandes"]) {
  try { if (!Array.isArray(JSON.parse(localStorage.getItem(key) || "[]"))) localStorage.removeItem(key); }
  catch { localStorage.removeItem(key); }
}

/* ================== Application ================== */
const persoRoot = document.documentElement;
const persoData = (name, value) => { if (value) persoRoot.dataset[name] = value; else delete persoRoot.dataset[name]; };
const persoVar = (name, value) => { if (value) persoRoot.style.setProperty(name, value); else persoRoot.style.removeProperty(name); };

/** Applique un réglage (ou tous). Une erreur ici ne doit jamais bloquer Notes. */
function persoApply(key) {
  const run = (k, f) => { if (!key || key === k) try { f(); } catch (e) { console.warn("Personnalisation :", k, e); } };
  run("taille", persoApplyZoom);
  run("densite", () => persoData("pDensite", perso.densite === "normale" ? "" : perso.densite));
  run("arrondis", persoApplyRound);
  run("animations", () => persoData("pAnim", perso.animations === "normales" ? "" : perso.animations));
  run("police", () => {
    persoData("pPolice", perso.police ? "1" : "");
    persoVar("--font", perso.police && `"${perso.police}", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif`);
    persoVar("--display", perso.police && `"${perso.police}", "Segoe UI Variable Display", "Segoe UI", system-ui, -apple-system, sans-serif`);
  });
  run("interligne", () => persoVar("--p-interligne", persoSame("interligne") ? "" : String(perso.interligne)));
  run("interligne", () => persoData("pInterligne", persoSame("interligne") ? "" : "1"));
  run("paragraphes", () => { persoVar("--p-paragraphes", perso.paragraphes ? perso.paragraphes + "px" : ""); persoData("pParagraphes", perso.paragraphes ? "1" : ""); });
  run("largeur", () => { persoVar("--p-largeur", perso.largeur ? perso.largeur + "px" : ""); persoData("pLargeur", perso.largeur ? "1" : ""); });
  run("policeCode", () => persoVar("--mono", perso.policeCode && `"${perso.policeCode}", "Cascadia Code", "Cascadia Mono", Consolas, "Courier New", monospace`));
  run("tailleCode", () => { persoVar("--p-code", persoSame("tailleCode") ? "" : perso.tailleCode / 100 + "em"); persoData("pCode", persoSame("tailleCode") ? "" : "1"); });
  run("justifie", () => { persoData("pJustifie", perso.justifie ? "1" : ""); });
  run("apercu", () => persoData("pApercu", persoSame("apercu") ? "" : String(perso.apercu)));
  run("date", () => persoData("pDate", perso.date ? "" : "non"));
  run("type", () => persoData("pType", perso.type ? "" : "non"));
  run("pied", () => persoData("pPied", perso.pied ? "" : "non"));
  run("barreHaut", () => persoBarApply("haut"));
  run("barreOutils", () => persoBarApply("outils"));
  // après le démarrage : ce qui dépend des mesures de la page ou des cartes affichées
  if (!key || !persoReady) return;
  if (["policeCode", "densite", "police", "taille"].includes(key) && !el.codeHost.hidden) requestAnimationFrame(() => code.refresh());
  if (["interligne", "paragraphes", "largeur", "justifie", "densite"].includes(key)) requestAnimationFrame(updateTableBar);
  if (key === "formeDate") { renderList(); markActiveCard(); renderMeta(); }
  if (key === "justifie") refreshToolbarSoon();
}
let persoReady = false;

/* ---------- taille de l'interface ---------- */
let persoZoomNow = 1, persoZoomTimer = null;
/** Taille vraiment appliquée (1 = normale) ; réduite par le Rust si la fenêtre est trop petite. */
const persoZoom = () => persoZoomNow;
/** Pixels de l'écran pour un pixel de la page. devicePixelRatio compte déjà le zoom dans Chromium
 *  (WebView2) et WebKitGTK récent, mais pas dans tous les WebKit : comparé à l'échelle de l'écran. */
let persoScreen = 0;
function persoPxRatio() {
  const dpr = devicePixelRatio, z = persoZoomNow;
  if (!persoScreen || /Chrom(e|ium)\//.test(navigator.userAgent)) return dpr;
  return Math.abs(dpr - persoScreen * z) <= Math.abs(dpr - persoScreen) ? dpr : dpr * z;
}
function persoApplyZoom() {
  if (perso.taille === 100 && persoZoomNow === 1) return Promise.resolve();
  return invoke("ui_zoom", { scale: perso.taille / 100 }).then((z) => {
    persoZoomNow = typeof z === "number" && z > 0 ? z : perso.taille / 100;
    persoZoomNote();
    return Promise.resolve().then(() => window.__TAURI__.window.getCurrentWindow().scaleFactor()).then((s) => { persoScreen = s; }, () => {});
  }).catch(() => { persoZoomNow = 1; });
}
/** Petite fenêtre : la taille est moins grande que demandé, on le dit dans les Paramètres. */
function persoZoomNote() {
  const n = document.querySelector("#sPerso .perso-zoom-note");
  if (!n) return;
  const less = persoZoomNow * 100 < perso.taille - 0.5;
  n.hidden = !less;
  n.textContent = less ? `Fenêtre trop petite : ${Math.round(persoZoomNow * 100)} % pour l'instant. Agrandis-la pour avoir ${perso.taille} %.` : "";
}
addEventListener("resize", () => {
  if (perso.taille <= 100) return;
  clearTimeout(persoZoomTimer);
  persoZoomTimer = setTimeout(persoApplyZoom, 180);
});

/* ---------- arrondis ---------- */
/** Refait les `border-radius` en pixels de toutes les feuilles de style, avec les mêmes sélecteurs,
 *  dans une feuille ajoutée à la fin (rien n'est fait pour « ronds », le dessin d'origine). */
function persoApplyRound() {
  document.getElementById("persoArrondis")?.remove();
  persoData("pArrondis", perso.arrondis === "ronds" ? "" : perso.arrondis);
  if (perso.arrondis === "ronds") return;
  const k = perso.arrondis === "droits" ? 0 : 0.4;
  const scale = (v) => (/px/.test(v) && !/%|var\(|calc\(/.test(v) ? v.replace(/([\d.]+)px/g, (_, n) => `${Math.round(n * k)}px`) : null);
  const walk = (rules) => {
    let out = "";
    for (const r of rules) {
      if (r.selectorText && r.style) {
        const v = scale(r.style.getPropertyValue("border-radius") || "");
        if (v) out += `${r.selectorText}{border-radius:${v}}\n`;
      } else if (r.cssRules && !/^@(media print|keyframes|-webkit-keyframes)/.test(r.cssText)) {
        const inner = walk(r.cssRules);
        if (inner) out += `${r.cssText.slice(0, r.cssText.indexOf("{"))}{${inner}}\n`;
      }
    }
    return out;
  };
  let css = "";
  for (const s of document.styleSheets) { try { css += walk(s.cssRules); } catch { /* feuille illisible */ } }
  const st = document.createElement("style");
  st.id = "persoArrondis";
  st.textContent = css;
  document.head.appendChild(st);
}

/* ---------- animations ---------- */
/** Vrai si rien ne doit bouger : réglage « Aucune », ou « réduire les animations » du système. */
const persoStill = () => perso.animations === "aucune" || matchMedia("(prefers-reduced-motion: reduce)").matches;
{
  // animations lancées en JavaScript et défilements doux : ils suivent aussi le réglage
  const animate = Element.prototype.animate;
  if (animate) Element.prototype.animate = function (frames, opts) {
    if (persoStill()) opts = { ...(typeof opts === "number" ? {} : opts), duration: 0, delay: 0 };
    else if (perso.animations === "reduites" && frames) opts = { ...(typeof opts === "number" ? {} : opts), duration: 90 };
    return animate.call(this, frames, opts);
  };
  for (const name of ["scrollIntoView", "scrollTo", "scrollBy"]) {
    const f = Element.prototype[name];
    if (f) Element.prototype[name] = function (...a) {
      if (a[0] && typeof a[0] === "object" && a[0].behavior === "smooth" && (persoStill() || perso.animations === "reduites")) a[0] = { ...a[0], behavior: "auto" };
      return f.apply(this, a);
    };
  }
}

/* ---------- couleur principale libre : contrastes ---------- */
const PERSO_HEX = /^#[0-9a-f]{6}$/i;
const persoRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const persoHex = (rgb) => "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
/** Luminance et contraste (WCAG 2). */
function persoLum(rgb) {
  const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const persoContrast = (a, b) => { const x = persoLum(a), y = persoLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Couleur du texte posé sur la couleur principale (boutons) : la plus lisible des deux. */
inkFor = function (hex) {
  if (!PERSO_HEX.test(hex)) return "#1d1600";
  const c = persoRgb(hex);
  return persoContrast(c, [29, 22, 0]) >= persoContrast(c, [255, 255, 255]) ? "#1d1600" : "#ffffff";
};
/** Couleur CSS calculée -> [r, g, b] (rgb(…) ou color(srgb …)). */
function persoCssRgb(value) {
  const m = String(value).match(/-?[\d.]+(?:e-?\d+)?/gi);
  if (!m || m.length < 3) return null;
  const n = m.slice(0, 3).map(Number);
  return /^color\(/.test(value) ? n.map((v) => v * 255) : n;
}
/** Texte de la couleur principale (liens, icônes actives) : éclairci ou assombri juste ce qu'il faut
 *  pour rester lisible sur les fonds du thème (4,5:1). */
function persoAccentText() {
  const a = state.settings.accent;
  persoRoot.style.removeProperty("--accent-text");
  if (!PERSO_HEX.test(a || "")) return;
  const probe = document.createElement("i");
  probe.style.display = "none";
  persoRoot.appendChild(probe); // sur <html> : couleurs opaques même en fenêtre transparente
  const read = (v) => { probe.style.color = `var(${v})`; return persoCssRgb(getComputedStyle(probe).color); };
  const grounds = ["--surface", "--surface-2", "--side"].map(read).filter(Boolean);
  const now = read("--accent-text");
  probe.remove();
  if (!grounds.length) return;
  const worst = (c) => Math.min(...grounds.map((g) => persoContrast(c, g)));
  if (now && worst(now) >= 4.5) return;
  const to = persoLum(grounds[0]) < 0.18 ? 255 : 0, base = persoRgb(a);
  for (let t = 0; t <= 1; t += 0.05) {
    const c = base.map((v) => v + (to - v) * t);
    if (worst(c) >= 4.5 || t > 0.94) { persoRoot.style.setProperty("--accent-text", persoHex(c)); return; }
  }
}
{
  const settings = applySettings, theme = applyTheme;
  applySettings = function (...a) {
    if (state.settings.accent && !PERSO_HEX.test(state.settings.accent)) state.settings.accent = "";
    const r = settings.apply(this, a);
    persoAccentText();
    return r;
  };
  applyTheme = function (...a) { const r = theme.apply(this, a); persoAccentText(); return r; };
  addEventListener("notes-theme", persoAccentText);
}

/* ---------- dates de la liste ---------- */
const persoFullDate = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
function persoDate(ms) {
  if (perso.formeDate !== "complete") return relTime(ms);
  if (!ms) return "";
  try { return persoFullDate.format(new Date(ms)).replace(/,? à /, ", "); } catch { return relTime(ms); }
}

/* ---------- texte justifié : le bouton « Aligner à gauche » reste allumé ---------- */
{
  const refresh = refreshToolbar;
  refreshToolbar = function (...a) {
    const r = refresh.apply(this, a);
    if (!perso.justifie) return r;
    const b = el.toolbar.querySelector('.tb[data-cmd="justifyLeft"]');
    const sel = getSelection();
    if (b && sel.rangeCount && inEditor(sel.anchorNode)) {
      let full = false;
      try { full = document.queryCommandState("justifyFull"); } catch { /* ignoré */ }
      if (full) b.classList.add("active");
    }
    return r;
  };
}

/* ================== Barre du haut et barre d'outils ==================
   L'ordre est donné par `order` (CSS) : les boutons ne bougent pas dans la page, donc les modules
   et les extensions qui les cherchent ou en ajoutent continuent de marcher. Un bouton arrivé après
   le réglage (extension, nouvelle fonction) se place tout seul à côté de son voisin d'origine. */
const PERSO_BARS = {
  haut: { key: "barreHaut", name: "Barre du haut", host: () => document.querySelector(".topbar .actions") },
  outils: { key: "barreOutils", name: "Barre d'outils", host: () => el.toolbar },
};
/** Toujours visibles. */
const PERSO_BAR_LOCK = ["#btnSave", "#btnSettings"];
const PERSO_SEP = "|";
const PERSO_BAR_NAMES = {
  "#btnRun": "Exécuter (fichiers de code)", "#btnOpen": "Ouvrir un fichier", "#btnSave": "Enregistrer", "#btnDelete": "Supprimer la note",
  "#btnShare": "Partager", "#btnMore": "Plus d'actions", "#btnConfirm": "Confirmations et messages", "#btnTheme": "Mode sombre ou clair", "#btnExtMore": "Autres extensions", "#btnSettings": "Paramètres",
  "#heading": "Titre ou texte normal", "#btnColor": "Couleur du texte", "#size": "Taille du texte", "#font": "Police d'écriture", "#btnMd": "Markdown",
};

/** Boutons d'une barre, dans l'ordre d'origine : [{ key, node }] (séparateurs : key = "|"). */
function persoBarItems(which) {
  const host = PERSO_BARS[which].host();
  if (!host) return [];
  const seen = new Set(), out = [];
  const add = (node) => {
    let key = node.id ? "#" + node.id : node.dataset.cmd ? "cmd:" + node.dataset.cmd : "";
    if (!key) { const f = node.querySelector("select[id], input[id], button[id]"); if (f) key = "#" + f.id; }
    if (!key) {
      const label = fold(node.getAttribute("aria-label") || node.dataset.tip || node.textContent || "bouton").split(/[\n(:]/)[0].trim().replace(/[^a-z0-9]+/g, "-").slice(0, 60);
      key = (node.dataset.ext ? `ext:${node.dataset.ext}:` : "nom:") + label;
    }
    for (let i = 2, k = key; seen.has(key); i++) key = `${k}~${i}`;
    seen.add(key);
    out.push({ key, node });
  };
  for (const n of host.children) {
    if (n.classList.contains("perso-sep")) continue;
    if (n.classList.contains("vsep")) out.push({ key: PERSO_SEP, node: n });
    else if (n.classList.contains("group")) {
      if (out.length) out.push({ key: PERSO_SEP, node: null });
      for (const c of n.children) add(c);
    } else add(n);
  }
  return out;
}
const persoBarName = (it) => PERSO_BAR_NAMES[it.key]
  || (it.node.dataset.tip || it.node.getAttribute("aria-label") || it.node.textContent || "Bouton").split("\n")[0].replace(/\s*\((Ctrl|Alt|Maj|F\d)[^)]*\)/g, "").trim();

/** Ordre affiché : le choix de l'utilisateur, complété par les boutons qu'il ne connaît pas encore. */
function persoBarOrder(which) {
  const items = persoBarItems(which), conf = perso[PERSO_BARS[which].key];
  if (!conf) return items.map((it) => ({ ...it, off: false }));
  const by = new Map(items.filter((it) => it.key !== PERSO_SEP).map((it) => [it.key, it]));
  const off = new Set(conf.off.filter((k) => !PERSO_BAR_LOCK.includes(k)));
  const used = new Set(), out = [];
  for (const k of conf.order) {
    if (k === PERSO_SEP) out.push({ key: PERSO_SEP, node: null, off: false });
    else if (by.has(k) && !used.has(k)) { used.add(k); out.push({ ...by.get(k), off: off.has(k) }); }
  }
  let prev = null;
  for (const it of items) {
    if (it.key === PERSO_SEP) continue;
    if (!used.has(it.key)) {
      const i = prev ? out.findIndex((x) => x.key === prev) : -1;
      out.splice(i + 1, 0, { ...it, off: false });
      used.add(it.key);
    }
    prev = it.key;
  }
  return out;
}
function persoBarApply(which) {
  const host = PERSO_BARS[which].host();
  if (!host) return;
  const on = !!perso[PERSO_BARS[which].key];
  if (!on && !host.classList.contains("perso-bar")) return;
  host.classList.toggle("perso-bar", on);
  host.querySelectorAll(".perso-sep").forEach((s) => s.remove());
  for (const it of persoBarItems(which)) if (it.node) { it.node.style.order = ""; it.node.classList.remove("perso-off"); }
  if (!on) { if (which === "haut" && typeof extBarFold === "function") extBarFold(); return; }
  persoBarOrder(which).forEach((it, i) => {
    let n = it.node;
    if (it.key === PERSO_SEP) {
      n = document.createElement("span");
      n.className = which === "haut" ? "vsep perso-sep" : "perso-sep";
      host.appendChild(n);
    }
    n.style.order = String(i + 1);
    n.classList.toggle("perso-off", !!it.off);
  });
  if (which === "haut" && typeof extBarFold === "function") extBarFold();
  persoBarSeps(which);
}
/** Cache les séparateurs en double, au début ou à la fin (boutons cachés, note en Markdown…). */
function persoBarSeps(which) {
  const host = PERSO_BARS[which].host();
  if (!host || !host.classList.contains("perso-bar")) return;
  const list = [...host.querySelectorAll(".perso-sep"), ...persoBarItems(which).filter((it) => it.key !== PERSO_SEP).map((it) => it.node)]
    .sort((a, b) => a.style.order - b.style.order);
  const md = host.classList.contains("md");
  let sep = null, any = false;
  for (const n of list) {
    if (n.classList.contains("perso-sep")) {
      if (!n.hidden) n.hidden = true;
      if (any) sep = sep || n;
    } else if (!n.hidden && !n.classList.contains("perso-off") && !n.closest(md ? ".no-md" : ".only-md")) {
      if (sep) { sep.hidden = false; sep = null; }
      any = true;
    }
  }
}
for (const which of Object.keys(PERSO_BARS)) {
  const host = PERSO_BARS[which].host();
  if (!host) continue;
  let queued = false;
  const later = (f) => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; f(which); }); };
  const own = (n) => n.nodeType !== 1 || n.classList.contains("perso-sep");
  // bouton ajouté ou retiré (extension activée, nouvelle fonction)
  new MutationObserver((list) => {
    if (!perso[PERSO_BARS[which].key] || list.every((m) => [...m.addedNodes, ...m.removedNodes].every(own) || (m.target !== host && !m.target.classList.contains("group")))) return;
    later(persoBarApply);
  }).observe(host, { childList: true, subtree: true });
  // bouton caché ou montré (Exécuter), passage en Markdown : séparateurs à revoir
  const seps = new MutationObserver((list) => { if (host.classList.contains("perso-bar") && list.some((m) => !own(m.target))) later(persoBarSeps); });
  seps.observe(host, { attributes: true, attributeFilter: ["hidden"], subtree: true });
  seps.observe(host.parentElement, { attributes: true, attributeFilter: ["hidden"] });
  let md = host.classList.contains("md");
  new MutationObserver(() => { const m = host.classList.contains("md"); if (m !== md) { md = m; persoBarSeps(which); } }).observe(host, { attributes: true, attributeFilter: ["class"] });
}

/* ================== Raccourcis ==================
   Un seul écouteur, en capture sur window et enregistré avant tous les autres (haut de main.js),
   traduit la combinaison choisie vers la commande : il rejoue la combinaison d'origine au même
   endroit (évènement marqué `pkSynth`), donc chaque module garde sa logique (fenêtre ouverte, note
   de code, lecture seule…). Les commandes de la palette sont lancées directement. L'ancienne
   combinaison d'un raccourci changé ne fait plus rien. Sans réglage, l'écouteur sort tout de suite.
   Une combinaison s'écrit « ctrl+alt+shift+touche » (comme extensions.js), « plus » pour la touche +.
   AltGr (Ctrl+Alt sur certains claviers) écrit des caractères : il ne déclenche jamais rien. */

const PK_NAMED = { " ": "space", Spacebar: "space", Enter: "enter", Tab: "tab", Backspace: "backspace", Delete: "delete", Insert: "insert", Home: "home", End: "end",
  PageUp: "pageup", PageDown: "pagedown", ArrowUp: "arrowup", ArrowDown: "arrowdown", ArrowLeft: "arrowleft", ArrowRight: "arrowright", Escape: "escape", "+": "plus" };
const PK_KEYS = Object.fromEntries(Object.entries(PK_NAMED).map(([k, v]) => [v, k]).reverse());
PK_KEYS.space = " ";
const PK_LABELS = { ctrl: "Ctrl", alt: "Alt", shift: "Maj", space: "Espace", enter: "Entrée", tab: "Tab", backspace: "Retour arrière", delete: "Suppr", insert: "Inser", home: "Début", end: "Fin",
  pageup: "Pg préc", pagedown: "Pg suiv", arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", escape: "Échap", plus: "+", "-": "−" };
const PK_WORDS = { control: "ctrl", maj: "shift", espace: "space", "entrée": "enter", entree: "enter", suppr: "delete", "échap": "escape", "↑": "arrowup", "↓": "arrowdown", "←": "arrowleft", "→": "arrowright",
  "début": "home", fin: "end", "−": "-", pgsuiv: "pagedown", "pgpréc": "pageup", ...Object.fromEntries(Object.values(PK_NAMED).map((v) => [v, v])) };
const PK_CODES = { "/": "Slash", ",": "Comma", "-": "Minus", "=": "Equal", plus: "Equal", space: "Space" };

const pkJoin = (mods, key) => [...["ctrl", "alt", "shift"].filter((m) => mods.includes(m)), key].join("+");
/** « Ctrl + Maj + B », « ctrl+shift+b » -> « ctrl+shift+b » (null si ce n'est pas une combinaison). */
function pkParse(text) {
  let t = String(text || "").toLowerCase().trim();
  if (!t || t.length > 40) return null;
  const mods = [];
  for (let m; (m = t.match(/^(ctrl|control|alt|maj|shift)\s*\+\s*(?=\S)/)); t = t.slice(m[0].length)) mods.push(PK_WORDS[m[1]] || m[1]);
  t = t.trim();
  const key = t === "+" ? "plus" : PK_WORDS[t.replace(/\s/g, "")] || t;
  if (["ctrl", "alt", "shift"].includes(key)) return null;
  if (!(key.length === 1 || /^f([1-9]|1\d|2[0-4])$/.test(key) || PK_KEYS[key])) return null;
  return pkJoin(mods, key);
}
const pkSplit = (combo) => { const p = combo.split("+"); return { mods: p.slice(0, -1), key: p[p.length - 1] }; };
const pkLabel = (combo, sep = "+") => combo.split("+").map((p) => PK_LABELS[p] || p.toUpperCase()).join(sep);

/** Touche principale d'un évènement : [par son caractère, par sa place sur le clavier]. */
function pkKeysOf(e) {
  const out = [], digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code || ""), letter = /^Key([A-Z])$/.exec(e.code || "");
  if (PK_NAMED[e.key]) out.push(PK_NAMED[e.key]);
  else if (/^F\d{1,2}$/.test(e.key)) out.push(e.key.toLowerCase());
  else if (/^[a-z]$/i.test(e.key)) out.push(e.key.toLowerCase());
  else {
    // rangée des chiffres (« é », « & » en AZERTY) : le chiffre d'abord ; clavier non latin : la place
    if (digit) out.push(digit[1]);
    if (letter && !/^[\x20-\x7e]$/.test(e.key)) out.push(letter[1].toLowerCase());
    if (e.key && e.key.length === 1) out.push(e.key.toLowerCase());
  }
  return [...new Set(out)];
}
function pkCombos(e) {
  const mods = [];
  if (e.ctrlKey || (PERSO_MAC && e.metaKey)) mods.push("ctrl");
  if (e.altKey) mods.push("alt");
  if (e.shiftKey) mods.push("shift");
  return pkKeysOf(e).map((k) => pkJoin(mods, k));
}
const pkAltGr = (e) => !!(e.getModifierState && e.getModifierState("AltGraph"));

const PK_RESCUE = "ctrl+alt+shift+0";
const PK_EDIT = new Set(["ctrl+c", "ctrl+x", "ctrl+v", "ctrl+a", "ctrl+z", "ctrl+y", "ctrl+shift+z", "ctrl+shift+v", "shift+insert", "ctrl+insert", "shift+delete", "ctrl+enter"]);
const PK_SYSTEM = new Set(["alt+f4", "ctrl+f4", "alt+tab", "alt+shift+tab", "ctrl+alt+tab", "alt+space", "ctrl+alt+delete", "ctrl+alt+shift+delete", "shift+f10"]);
/** Pourquoi une combinaison ne peut pas servir de raccourci (null si elle convient). */
function pkForbidden(combo) {
  const { mods, key } = pkSplit(combo), ctrl = mods.includes("ctrl"), alt = mods.includes("alt");
  if (combo === PK_RESCUE) return "Ctrl+Alt+Maj+0 est la combinaison de secours de Notes (rétablir l'apparence).";
  if (PK_SYSTEM.has(combo) || key === "escape") return `${pkLabel(combo)} est réservé au système.`;
  if (PK_EDIT.has(combo) || (ctrl && !alt && /^(arrow|home|end|backspace|delete)/.test(key))) return `${pkLabel(combo)} sert à modifier du texte.`;
  if (!ctrl && !alt && !/^f\d/.test(key)) return "Il faut Ctrl ou Alt avec une touche, ou une touche F1 à F12.";
  if (["tab", "enter", "space", "backspace"].includes(key) && !ctrl && !(alt && key !== "tab")) return `${pkLabel(combo)} sert à écrire.`;
  if (ctrl && alt && !mods.includes("shift") && !PERSO_MAC && (/^\d$/.test(key) || key === "e" || (key.length === 1 && !/[a-z]/.test(key)))) return `${pkLabel(combo)} écrit un caractère (@, #, €…) sur un clavier AZERTY.`;
  if (PERSO_MAC && alt && !ctrl && key.length === 1) return `${pkLabel(combo)} écrit un caractère sur un Mac.`;
  return null;
}

/* ---------- actions ---------- */
const pkInCode = (e) => !!e.target?.closest?.("#codeHost");
const pkInEditor = (e) => !!e.target?.closest?.("#editor");
const pkExec = (cmd) => () => { if (!plainMode() && !(active() || {}).readonly) exec(cmd); };
/** [id, groupe, nom, combinaisons d'origine (la 1re est affichée), options]
 *  options : in = endroit où elle agit, run = action directe (touches gérées par la webview),
 *  cmd = la même commande dans la palette. */
const PK_ACTIONS = [
  ["nouvelle-note", "Notes", "Nouvelle note", ["ctrl+n", "ctrl+shift+n"], { cmd: "note" }],
  ["ouvrir", "Notes", "Ouvrir un fichier", ["ctrl+o", "ctrl+shift+o"]],
  ["enregistrer", "Notes", "Enregistrer", ["ctrl+s", "ctrl+shift+s"], { custom: true }],
  ["gras", "Notes", "Gras", ["ctrl+b"], { in: pkInEditor, run: pkExec("bold") }],
  ["italique", "Notes", "Italique", ["ctrl+i"], { in: pkInEditor, run: pkExec("italic") }],
  ["souligne", "Notes", "Souligné", ["ctrl+u"], { in: pkInEditor, run: () => { if (!isMdNote(active())) pkExec("underline")(); } }],
  ["lien", "Notes", "Insérer ou modifier un lien", ["ctrl+k"]],
  ["tache", "Notes", "Liste de tâches", ["ctrl+shift+9"]],
  ["chercher-note", "Notes", "Rechercher dans la note", ["ctrl+f"]],
  ["remplacer", "Notes", "Remplacer dans la note", ["ctrl+h"]],
  ["imprimer", "Notes", "Imprimer ou enregistrer en PDF", ["ctrl+p"]],
  ["zoom-plus", "Notes", "Agrandir le texte", ["ctrl+plus", "ctrl+="]],
  ["zoom-moins", "Notes", "Réduire le texte", ["ctrl+-"]],
  ["zoom-normal", "Notes", "Taille normale du texte", ["ctrl+0"]],
  ["rappel", "Notes", "Me rappeler la note", ["ctrl+alt+r"]],
  ["rappels", "Notes", "Rappels à venir", ["ctrl+alt+shift+r"]],
  ["verrou", "Notes", "Verrouiller la note / la refermer", ["ctrl+alt+l"]],
  ["recherche", "Fenêtre", "Recherche globale", ["ctrl+e"], { cmd: "recherche" }],
  ["palette", "Fenêtre", "Palette de commandes", ["ctrl+shift+p"]],
  ["parametres", "Fenêtre", "Paramètres", ["ctrl+,"], { cmd: "parametres" }],
  ["taches", "Fenêtre", "Panneau des tâches", ["ctrl+shift+l"]],
  ["focus", "Fenêtre", "Mode focus", ["f11"], { cmd: "focus" }],
  ["barre-laterale", "Fenêtre", "Afficher / masquer la barre latérale", ["ctrl+shift+b"], { cmd: "barre-laterale" }],
  ["console", "Fenêtre", "Replier / déplier la console", ["ctrl+j"], { cmd: "console-replier" }],
  ["onglet-suivant", "Fenêtre", "Onglet suivant", ["ctrl+tab", "ctrl+pagedown"]],
  ["onglet-precedent", "Fenêtre", "Onglet précédent", ["ctrl+shift+tab", "ctrl+pageup"]],
  ["onglet-fermer", "Fenêtre", "Fermer l'onglet", ["ctrl+w"], { cmd: "onglet-fermer" }],
  ["onglet-rouvrir", "Fenêtre", "Rouvrir l'onglet fermé", ["ctrl+shift+t"], { cmd: "onglet-rouvrir" }],
  ["aide", "Fenêtre", "Tous les raccourcis", ["f1"]],
  ["chercher-projet", "Projet et code", "Rechercher dans le projet", ["ctrl+shift+f"], { cmd: "chercher" }],
  ["lancer", "Projet et code", "Lancer le projet", ["f6"], { cmd: "lancer-projet" }],
  ["lancer-fenetre", "Projet et code", "Lancer le projet dans une fenêtre de console", ["shift+f6"], { cmd: "lancer-projet-fenetre" }],
  ["executer", "Projet et code", "Exécuter le fichier", ["f5"], { cmd: "executer" }],
  ["executer-fenetre", "Projet et code", "Exécuter le fichier dans une fenêtre de console", ["shift+f5"], { cmd: "executer-fenetre" }],
  ["ligne", "Projet et code", "Aller à la ligne (code)", ["ctrl+g"], { cmd: "ligne" }],
  ["commenter", "Projet et code", "Commenter les lignes (code)", ["ctrl+/", "ctrl+shift+/", "ctrl+:"], { in: pkInCode }],
  ["suggestions", "Projet et code", "Suggestions (code)", ["ctrl+space"], { in: pkInCode }],
  ["dupliquer-ligne", "Projet et code", "Dupliquer la ligne (code)", ["ctrl+d"], { in: pkInCode }],
  ["supprimer-ligne", "Projet et code", "Supprimer la ligne (code)", ["ctrl+shift+k"], { in: pkInCode }],
  ["choisir-ligne", "Projet et code", "Sélectionner la ligne (code)", ["ctrl+l"], { in: pkInCode }],
  ["monter-ligne", "Projet et code", "Monter la ligne (code)", ["alt+arrowup"], { in: pkInCode }],
  ["descendre-ligne", "Projet et code", "Descendre la ligne (code)", ["alt+arrowdown"], { in: pkInCode }],
  ["copier-ligne-haut", "Projet et code", "Copier la ligne au-dessus (code)", ["alt+shift+arrowup"], { in: pkInCode }],
  ["copier-ligne-bas", "Projet et code", "Copier la ligne en dessous (code)", ["alt+shift+arrowdown"], { in: pkInCode }],
  ["retour-ligne", "Projet et code", "Retour à la ligne automatique (code)", ["alt+z"], { in: pkInCode }],
].map(([id, group, label, defs, o]) => ({ id, group, label, defs, ...o }));
const PK_CMD_KNOWN = new Set(PK_ACTIONS.map((a) => a.cmd).filter(Boolean));
const PK_KNOWN = new Set(PK_ACTIONS.flatMap((a) => a.defs));

/** Combinaison citée dans un texte : « Fermer l'onglet (Ctrl+W) » -> ctrl+w. */
const PK_IN_TEXT = /(?:(?:Ctrl|Alt|Maj)\s?\+\s?)+(?:F\d{1,2}\b|Tab\b|Espace\b|Entrée|Suppr\b|[↑↓←→]|[^\s()«»·])|\bF\d{1,2}\b/g;
function pkTitle(title) {
  const m = String(title).match(/^(.*?)\s*\(([^()]+)\)\s*$/), combo = m && /Ctrl|Alt|Maj|^F\d/.test(m[2]) ? pkParse(m[2]) : null;
  return combo ? { label: m[1], combo } : { label: String(title), combo: null };
}
/** Toutes les actions : la liste ci-dessus, les commandes de la palette (extensions comprises) et les
 *  raccourcis annoncés dans l'aide par d'autres fichiers (repris tout seuls). */
function pkActions() {
  const out = [...PK_ACTIONS], known = new Set(PK_KNOWN);
  const direct = (run) => () => { if (!document.querySelector(".backdrop, .tour")) run(); };
  for (const [id, title, run] of BUILTIN_COMMANDS) {
    if (PK_CMD_KNOWN.has(id)) continue;
    const t = pkTitle(title);
    if (t.combo && known.has(t.combo)) continue;
    if (t.combo) known.add(t.combo);
    if (t.combo === PK_RESCUE) continue;
    out.push({ id: "cmd:notes." + id, group: "Autres commandes", label: t.label, defs: t.combo ? [t.combo] : [], run: direct(run) });
  }
  for (const c of exts.commands.values()) {
    const def = c.key ? pkParse(c.key) : null;
    if (def) known.add(def);
    out.push({ id: "cmd:" + c.id, group: "Extensions", label: c.from && !fold(c.title).startsWith(fold(c.from)) ? `${c.from} : ${c.title}` : c.title, defs: def ? [def] : [], run: direct(() => c.run()) });
  }
  for (const [k, desc] of SHORTCUTS) for (const combo of pkRowCombos(k)) {
    if (!combo || known.has(combo) || pkForbidden(combo)) continue;
    known.add(combo);
    out.push({ id: "auto:" + combo, group: "Autres commandes", label: desc, defs: [combo] });
  }
  return out;
}
/** Combinaison déjà prise par Notes (rappels, verrou, tags, dictée…) : une extension ne peut pas la reprendre. */
function pkBuiltinKey(key) {
  const combo = pkParse(key);
  return !!combo && (PK_KNOWN.has(combo) || BUILTIN_COMMANDS.some(([, title]) => pkTitle(title).combo === combo));
}
/** Ligne de l'aide : « Ctrl + B / I / U » -> [ctrl+b, ctrl+i, ctrl+u]. */
function pkRowCombos(text) {
  const parts = String(text).split(" / ");
  const mods = /^((?:(?:Ctrl|Alt|Maj)\s?\+\s?)+)/.exec(parts[0]);
  return parts.map((p, i) => pkParse(i && mods && !/^(Ctrl|Alt|Maj)\s?\+/.test(p) ? mods[1] + p : p));
}

/* ---------- choix de l'utilisateur ---------- */
/** { id: combinaison, ou "" = pas de raccourci } */
function pkClean(src, bad = []) {
  const out = {};
  for (const [id, v] of Object.entries(src || {})) {
    if (id.length > 160 || typeof v !== "string" || Object.keys(out).length > 400 || id === "__proto__") { bad.push(id); continue; }
    if (v === "") { out[id] = ""; continue; }
    const combo = pkParse(v);
    if (!combo || pkForbidden(combo)) bad.push(id); else out[id] = combo;
  }
  return out;
}
let pkMap = pkClean(persoReadObject(PK_KEY));
let pkOn = Object.keys(pkMap).length > 0;
function pkStore() {
  pkOn = Object.keys(pkMap).length > 0;
  try { if (pkOn) localStorage.setItem(PK_KEY, JSON.stringify(pkMap)); else localStorage.removeItem(PK_KEY); } catch { /* plein */ }
  pkEmptyKeys();
}
/** Raccourcis en service d'une action. */
const pkNow = (a) => (Object.hasOwn(pkMap, a.id) ? (pkMap[a.id] ? [pkMap[a.id]] : []) : a.defs);
const pkChanged = (a) => Object.hasOwn(pkMap, a.id);
/** `combo` : combinaison, "" (aucune) ou null (celle d'origine). */
function pkSet(a, combo) {
  if (combo === null || (combo === "" ? !a.defs.length : a.defs.includes(combo))) delete pkMap[a.id];
  else pkMap[a.id] = combo;
  pkStore();
}
/** Autres actions qui utilisent déjà cette combinaison (code et note mise en forme ne se gênent pas). */
function pkConflicts(a, combo) {
  return pkActions().filter((x) => x.id !== a.id && pkNow(x)[0] === combo
    && !((x.in === pkInCode && a.in === pkInEditor) || (x.in === pkInEditor && a.in === pkInCode)));
}

/* ---------- l'écouteur ---------- */
const pkSynth = new WeakSet();
/** Rejoue une combinaison d'origine à l'endroit où l'utilisateur a tapé. */
function pkReplay(combo, e) {
  const { mods, key } = pkSplit(combo);
  const ev = new KeyboardEvent("keydown", {
    key: PK_KEYS[key] || (/^f\d+$/.test(key) ? key.toUpperCase() : key),
    code: PK_CODES[key] || (/^[a-z]$/.test(key) ? "Key" + key.toUpperCase() : /^\d$/.test(key) ? "Digit" + key : PK_KEYS[key] || key.toUpperCase()),
    ctrlKey: mods.includes("ctrl"), altKey: mods.includes("alt"), shiftKey: mods.includes("shift"),
    repeat: e.repeat, bubbles: true, cancelable: true, composed: true,
  });
  pkSynth.add(ev);
  (e.target && e.target.isConnected !== false && e.target.dispatchEvent ? e.target : document.body).dispatchEvent(ev);
}
const pkEat = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
/** Appelé par le premier écouteur clavier de la page (haut de main.js). */
function persoKeydown(e) {
  if (pkSynth.has(e) || e.isComposing) return;
  if (pkRecorder) { pkRecorder(e); return; }
  if (persoDialogs.length && e.key === "Escape") { pkEat(e); persoDialogs[persoDialogs.length - 1].close(); return; }
  if (pkAltGr(e)) {
    // AltGr = Ctrl+Alt sur certains systèmes : le caractère s'écrit, aucun raccourci ne part
    if (e.ctrlKey && e.altKey) e.stopImmediatePropagation();
    return;
  }
  const fkey = /^F\d{1,2}$/.test(e.key);
  if (!e.ctrlKey && !e.altKey && !(PERSO_MAC && e.metaKey) && !fkey) return;
  if (["Control", "Alt", "Shift", "Meta"].includes(e.key) || (e.metaKey && !PERSO_MAC)) return;
  if (e.ctrlKey && e.altKey && e.shiftKey && /^(Digit|Numpad)0$/.test(e.code)) { pkEat(e); persoRescue(); return; }
  if (!pkOn) return;
  const combos = pkCombos(e);
  if (!combos.length) return;
  // Ctrl+Alt+touche qui écrit un signe (AltGr non signalé) : du texte
  if (e.ctrlKey && e.altKey && !PERSO_MAC && e.key.length === 1 && !/[a-z0-9 ]/i.test(e.key) && !e.shiftKey) return;
  // éditeur d'une extension : ses touches lui appartiennent, sauf « Enregistrer »
  const custom = !!e.target?.closest?.("#customHost");
  const list = pkActions().filter((a) => (!a.in || a.in(e)) && (!custom || a.custom));
  const hits = (get) => combos.map((c) => list.find((a) => get(a).includes(c))).find(Boolean);
  const chosen = hits((a) => (pkChanged(a) ? pkNow(a) : []));
  if (chosen) {
    pkEat(e);
    if (chosen.run) { if (!e.repeat) chosen.run(); } else pkReplay(chosen.defs[0], e);
    return;
  }
  if (hits((a) => (pkChanged(a) ? [] : a.defs))) return; // raccourci d'origine : comme d'habitude
  if (hits((a) => (pkChanged(a) ? a.defs : []))) pkEat(e); // ancienne combinaison d'un raccourci changé
}

/* ---------- vrais raccourcis dans l'aide, les bulles et les menus ---------- */
const pkByDefault = () => { const m = new Map(); for (const a of pkActions()) for (const d of a.defs) if (!m.has(d)) m.set(d, a); return m; };
/** Remplace, dans un texte de l'interface, les combinaisons d'origine par celles de l'utilisateur. */
function persoKeyText(text) {
  if (!pkOn || !text) return text;
  const by = pkByDefault();
  return String(text).replace(PK_IN_TEXT, (m) => {
    const a = by.get(pkParse(m));
    if (!a || !pkChanged(a)) return m;
    return pkNow(a).length ? pkLabel(pkNow(a)[0]) : "sans raccourci";
  });
}
/** Lignes de l'aide (F1, Paramètres › Général) avec les raccourcis réels. */
function persoShortcuts() {
  const rescue = [["Ctrl + Alt + Maj + 0", "Rétablir l'apparence d'origine (secours)"]];
  if (!pkOn) return [...SHORTCUTS, ...rescue];
  const by = pkByDefault(), shown = new Set();
  const rows = SHORTCUTS.map(([k, d]) => {
    const acts = pkRowCombos(k).map((c) => (c && by.get(c)) || null);
    acts.forEach((a) => a && shown.add(a.id));
    if (!acts.some((a) => a && pkChanged(a))) return [k, d];
    const parts = pkRowCombos(k).map((c, i) => (acts[i] ? (pkChanged(acts[i]) ? pkNow(acts[i])[0] : c) : c));
    return [parts.map((c) => (c ? pkLabel(c, " + ") : "aucun")).join(" / "), d];
  });
  for (const a of pkActions()) if (pkChanged(a) && !shown.has(a.id) && pkNow(a).length) rows.push([pkLabel(pkNow(a)[0], " + "), a.label]);
  return [...rows, ...rescue];
}
/** Palette de commandes : titres et touches réels. */
function persoCommands(list) {
  if (!pkOn) return list;
  const ids = new Map(pkActions().filter(pkChanged).map((a) => [a.cmd ? "notes." + a.cmd : a.id.replace(/^cmd:/, ""), a]));
  if (!ids.size) return list;
  return list.map((c) => {
    const a = ids.get(c.id);
    if (!a) return c;
    return { ...c, title: pkTitle(c.title).label, key: pkNow(a)[0] || undefined };
  });
}
/** Textes déjà affichés dans `root` (explications des Paramètres…). */
function persoKeyTexts(root) {
  if (!pkOn) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = w.nextNode(); t; t = w.nextNode()) {
    if (t.parentElement.closest(".keys, code, input, textarea, .cs-lang")) continue;
    const s = persoKeyText(t.data);
    if (s !== t.data) t.data = s;
  }
}
/** Écran « Aucune note » : Ctrl+N, Ctrl+O, F1 ; aide de la barre d'état du code. */
let pkHint = null;
function pkEmptyKeys() {
  const hint = document.querySelector("#codeStatus .cs-hint");
  if (hint) { pkHint ??= hint.textContent; hint.textContent = persoKeyText(pkHint); }
  const box = document.querySelector(".empty-keys");
  if (!box) return;
  const get = (id) => pkNow(PK_ACTIONS.find((a) => a.id === id))[0];
  box.innerHTML = [["nouvelle-note", "nouvelle note"], ["ouvrir", "ouvrir"], ["aide", "raccourcis"]].filter(([id]) => get(id))
    .map(([id, t]) => `${pkSplit(get(id)).mods.concat(pkSplit(get(id)).key).map((p) => `<kbd>${esc(PK_LABELS[p] || p.toUpperCase())}</kbd>`).join(" + ")} ${t}`).join(" · ");
}

/* ================== Fenêtres (par-dessus les Paramètres) ================== */
const persoDialogs = [];
/** Fenêtre avec sa propre pile : Échap ne ferme que celle du dessus, le focus y reste et revient ensuite. */
function persoDialog({ className = "", label, html, build, onClose }) {
  hideTip();
  const focusBack = keepFocus();
  const back = document.createElement("div");
  back.className = "backdrop perso-back";
  back.innerHTML = `<div class="dialog perso-dialog ${className}" role="dialog" aria-modal="true" aria-label="${esc(label)}" tabindex="-1">${html}</div>`;
  const d = back.firstElementChild;
  let gone = false;
  const me = { d, close(value) {
    if (gone) return;
    gone = true;
    pkRecorder = null;
    persoDialogs.splice(persoDialogs.indexOf(me), 1);
    back.classList.remove("open");
    setTimeout(() => back.remove(), 240);
    focusBack();
    onClose?.(value);
  } };
  back.addEventListener("mousedown", (e) => { if (e.target === back) me.close(); });
  d.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = [...d.querySelectorAll("button, input, select, [tabindex='0']")].filter((x) => !x.disabled && x.getClientRects().length);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1], cur = document.activeElement;
    if (e.shiftKey ? cur === first || cur === d : cur === last) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
  });
  d.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => me.close()));
  persoDialogs.push(me);
  build(d, me);
  el.modalRoot.appendChild(back);
  requestAnimationFrame(() => { back.classList.add("open"); (d.querySelector("[data-first]") || d).focus({ preventScroll: true }); });
  return me;
}
/** Bouton à confirmer d'un deuxième clic. */
function persoArm(btn, text, fn) {
  const html = btn.innerHTML;
  let timer = null;
  const off = () => { clearTimeout(timer); timer = null; btn.innerHTML = html; btn.classList.remove("danger-solid"); };
  btn.addEventListener("click", () => {
    if (timer) { off(); fn(); return; }
    btn.textContent = text;
    btn.classList.add("danger-solid");
    timer = setTimeout(off, 3500);
  });
}

/* ---------- fenêtre des raccourcis ---------- */
let pkRecorder = null;
function openShortcutEditor() {
  if (persoDialogs.some((x) => x.d.classList.contains("pk-dialog"))) return;
  let recId = null, msg = null, only = false;
  persoDialog({
    className: "pk-dialog", label: "Raccourcis clavier", onClose: () => { pkRecorder = null; persoKeysRefresh(); },
    html: `<div class="pd-head"><h3>${svg("keyboard")} Raccourcis clavier</h3><button class="icon-btn" data-close data-tip="Fermer (Échap)" aria-label="Fermer">${svg("x")}</button></div>
      <div class="pk-tools"><label class="search">${svg("search")}<input type="text" data-first placeholder="Rechercher une action ou une touche…" autocomplete="off" spellcheck="false" aria-label="Rechercher un raccourci"></label>
        <button class="btn pk-only" aria-pressed="false">Modifiés</button></div>
      <div class="pk-list"></div>
      <div class="d-actions"><button class="btn ghost pk-all">Tout rétablir</button><span class="cs-grow"></span><button class="btn primary" data-close>Terminé</button></div>`,
    build: (d) => {
      const box = d.querySelector(".pk-list"), q = d.querySelector(".pk-tools input");
      const find = (id) => pkActions().find((a) => a.id === id);
      const draw = () => {
        const words = fold(q.value).split(/\s+/).filter(Boolean);
        const all = pkActions().filter((a) => (!only || pkChanged(a)) && words.every((w) => fold(`${a.label} ${a.group} ${pkNow(a).slice(0, 1).map((c) => pkLabel(c)).join(" ")}`).includes(w)));
        const groups = [...new Set(["Notes", "Fenêtre", "Projet et code", "Autres commandes", "Extensions"])].map((g) => [g, all.filter((a) => a.group === g)]).filter(([, l]) => l.length);
        const top = box.scrollTop;
        box.innerHTML = groups.map(([g, l]) => `<div class="pk-group">${esc(g)}</div>${l.map((a) => {
          const now = pkNow(a)[0], rec = recId === a.id, def = a.defs[0];
          return `<div class="pk-row${pkChanged(a) ? " changed" : ""}${rec ? " rec" : ""}" data-id="${esc(a.id)}">
            <span class="pk-name">${esc(a.label)}${pkChanged(a) && def ? `<small>À l'origine : ${esc(pkLabel(def))}</small>` : ""}</span>
            <button class="pk-key" data-act="rec" data-tip="${rec ? "Échap pour annuler" : "Changer ce raccourci"}">${rec ? "Appuie sur la nouvelle combinaison…" : now ? `<kbd>${esc(pkLabel(now, " + "))}</kbd>` : `<span class="pk-none">Aucun</span>`}</button>
            <button class="mini-btn" data-act="none" data-tip="Retirer le raccourci" aria-label="Retirer le raccourci"${now ? "" : " disabled"}>${svg("x")}</button>
            <button class="mini-btn" data-act="reset" data-tip="Rétablir" aria-label="Rétablir"${pkChanged(a) ? "" : " disabled"}>${svg("undo")}</button>
            ${rec && msg ? `<div class="pk-msg">${msg.html}</div>` : ""}</div>`;
        }).join("")}`).join("") || `<div class="tp-none">${only ? "Tous les raccourcis sont ceux d'origine." : "Aucune action ne correspond."}</div>`;
        box.scrollTop = top;
        d.querySelector(".pk-all").disabled = !pkOn;
      };
      const stop = () => { recId = null; msg = null; pkRecorder = null; };
      const give = (a, combo) => {
        // une combinaison ne sert qu'à une action : les autres perdent la leur
        for (const x of pkConflicts(a, combo)) pkSet(x, "");
        pkSet(a, combo);
      };
      const focusRow = (id) => box.querySelector(`.pk-row[data-id="${CSS.escape(id)}"] .pk-key`)?.focus();
      const record = (id) => {
        recId = id;
        msg = null;
        pkRecorder = (e) => {
          if (e.key === "Tab" && !e.ctrlKey && !e.altKey) { stop(); draw(); return; }
          // « Prendre quand même » se choisit aussi au clavier
          if (msg && msg.combo && (e.key === "Enter" || e.key === " ") && !e.ctrlKey && !e.altKey && document.activeElement?.closest(".pk-msg")) return;
          pkEat(e);
          if (e.key === "Escape") { stop(); draw(); focusRow(id); return; }
          if (["Control", "Alt", "Shift", "Meta", "AltGraph", "CapsLock", "Dead", "Unidentified"].includes(e.key) && !pkAltGr(e)) return;
          if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key) || e.repeat) return;
          const a = find(id), combo = pkCombos(e)[0];
          if (!a || !combo) return;
          let why = null;
          if (pkAltGr(e)) why = "AltGr sert à écrire des caractères (@, #, €…) : utilise Ctrl, Alt ou Maj.";
          else if (e.metaKey && !PERSO_MAC) why = "La touche Windows est réservée au système.";
          else why = pkForbidden(combo);
          if (why) { msg = { html: `${svg("alert")}<span>${esc(why)}</span>` }; draw(); return; }
          const c = pkConflicts(a, combo);
          if (!c.length) { stop(); give(a, combo); draw(); focusRow(id); return; }
          msg = { combo, html: `${svg("alert")}<span><b>${esc(pkLabel(combo))}</b> sert déjà à « ${esc(c.map((x) => x.label).join(" », « "))} ».</span>
            <button class="btn" data-act="take">Prendre quand même</button><button class="btn ghost" data-act="cancel">Annuler</button>` };
          draw();
          box.querySelector('[data-act="take"]').focus();
        };
        draw();
        focusRow(id);
      };
      box.addEventListener("click", (e) => {
        const b = e.target.closest("[data-act]"), row = e.target.closest(".pk-row");
        if (!b || !row) return;
        const id = row.dataset.id, a = find(id);
        if (!a) return;
        const act = b.dataset.act;
        if (act === "rec") { if (recId === id) { stop(); draw(); focusRow(id); } else record(id); return; }
        const combo = msg && msg.combo;
        stop();
        if (act === "take" && combo) give(a, combo);
        if (act === "none") pkSet(a, "");
        if (act === "reset") {
          // la combinaison d'origine a pu être donnée à une autre action
          const taken = a.defs[0] ? pkConflicts(a, a.defs[0]) : [];
          pkSet(a, null);
          for (const x of taken) {
            // elle reprend la sienne si elle est libre, sinon elle n'en a plus
            const own = x.defs[0];
            pkSet(x, own && own !== a.defs[0] && !pkConflicts(x, own).length ? null : "");
          }
        }
        draw();
        focusRow(id);
      });
      q.addEventListener("focus", () => { if (recId) { stop(); draw(); } });
      q.addEventListener("input", draw);
      d.querySelector(".pk-only").addEventListener("click", (e) => { only = !only; stop(); e.currentTarget.classList.toggle("on", only); e.currentTarget.setAttribute("aria-pressed", String(only)); draw(); });
      persoArm(d.querySelector(".pk-all"), "Oui, tout rétablir", () => { stop(); pkMap = {}; pkStore(); draw(); });
      draw();
    },
  });
}
/** Raccourcis affichés dans Paramètres › Général : à jour après un changement. */
function persoKeysRefresh() {
  const k = settingsPanel && settingsPanel.dialog.querySelector('[data-panel="general"] .keys');
  if (k) k.innerHTML = shortcutRows().map(([a, b]) => `<div class="key-row"><kbd>${esc(a)}</kbd><span>${esc(b)}</span></div>`).join("");
}

/* ---------- fenêtre des barres ---------- */
function openBarEditor(which = "outils") {
  if (persoDialogs.some((x) => x.d.classList.contains("pb-dialog"))) return;
  persoDialog({
    className: "pb-dialog", label: "Boutons des barres",
    html: `<div class="pd-head"><h3>${svg("sliders")} Boutons des barres</h3><button class="icon-btn" data-close data-tip="Fermer (Échap)" aria-label="Fermer">${svg("x")}</button></div>
      <div class="seg pb-which" role="tablist">${Object.entries(PERSO_BARS).map(([k, b]) => `<button data-v="${k}" role="tab">${b.name}</button>`).join("")}</div>
      <div class="pb-view" aria-hidden="true"></div>
      <p class="pb-help">Fais glisser une ligne pour la déplacer (ou Alt + ↑ / ↓), coche pour montrer ou cacher (Espace). Le raccourci d'un bouton caché marche toujours.</p>
      <div class="pb-list" role="list"></div>
      <div class="d-actions"><button class="btn ghost pb-reset">${svg("undo")}<span>Rétablir</span></button><button class="btn ghost pb-sep">${svg("plus")}<span>Séparateur</span></button><span class="cs-grow"></span><button class="btn primary" data-close>Terminé</button></div>`,
    build: (d) => {
      const list = d.querySelector(".pb-list"), view = d.querySelector(".pb-view");
      let order = [], last = -1;
      const icon = (it) => {
        if (it.key === PERSO_SEP) return '<span class="pb-bar"></span>';
        const s = it.node.querySelector("svg.ic:not(.chev), .color-a, .md-mark, .ext-tb-txt, b, u, i");
        return it.node.matches(".select") || !s ? `<span class="pb-txt">${esc((it.node.querySelector("option")?.textContent || persoBarName(it)).slice(0, 8))}</span>` : `<span class="pb-ic">${s.outerHTML.replace(/ id="[^"]*"/g, "")}</span>`;
      };
      const save = () => {
        const keys = order.map((x) => x.key), off = order.filter((x) => x.off).map((x) => x.key);
        // boutons absents pour l'instant (extension arrêtée) : leur place et leur état sont gardés
        const old = perso[PERSO_BARS[which].key];
        (old ? old.order : []).forEach((k, i, all) => {
          if (k === PERSO_SEP || keys.includes(k)) return;
          const prev = all.slice(0, i).reverse().find((x) => x !== PERSO_SEP && keys.includes(x));
          keys.splice(prev ? keys.indexOf(prev) + 1 : 0, 0, k);
          if (old.off.includes(k)) off.push(k);
        });
        persoSet(PERSO_BARS[which].key, { order: keys.slice(0, 120), off });
      };
      const draw = (focus = -1) => {
        order = persoBarOrder(which);
        d.querySelectorAll(".pb-which button").forEach((b) => { b.classList.toggle("on", b.dataset.v === which); b.setAttribute("aria-selected", String(b.dataset.v === which)); });
        view.innerHTML = order.filter((x) => !x.off).map(icon).join("");
        list.innerHTML = order.map((it, i) => {
          const sep = it.key === PERSO_SEP, lock = PERSO_BAR_LOCK.includes(it.key), name = sep ? "Séparateur" : persoBarName(it);
          return `<div class="pb-row${it.off ? " off" : ""}${sep ? " sep" : ""}" role="listitem" tabindex="0" data-i="${i}" aria-label="${esc(name)}${it.off ? " (caché)" : ""}">
            <span class="pb-grip" data-tip="Glisser pour déplacer">${svg("grip")}</span>${icon(it)}<span class="pb-name">${esc(name)}</span>
            <button class="mini-btn" data-act="up" tabindex="-1" aria-label="Monter"${i ? "" : " disabled"}>${svg("chevUp")}</button><button class="mini-btn" data-act="down" tabindex="-1" aria-label="Descendre"${i < order.length - 1 ? "" : " disabled"}>${svg("chevDown")}</button>
            ${sep ? `<button class="mini-btn pb-del" data-act="del" tabindex="-1" aria-label="Retirer le séparateur">${svg("x")}</button>`
              : lock ? `<span class="pb-lock">Toujours visible</span>` : `<button class="switch${it.off ? "" : " on"}" role="switch" aria-checked="${!it.off}" data-act="eye" tabindex="-1" aria-label="Afficher ${esc(name)}"><span class="knob"></span></button>`}</div>`;
        }).join("");
        d.querySelector(".pb-reset").disabled = !perso[PERSO_BARS[which].key];
        if (focus >= 0) list.children[Math.min(focus, list.children.length - 1)]?.focus();
      };
      const move = (i, to) => {
        if (to < 0 || to >= order.length || to === i) return;
        order.splice(to, 0, order.splice(i, 1)[0]);
        save();
        draw(to);
      };
      const act = (what, i) => {
        if (what === "up") move(i, i - 1);
        else if (what === "down") move(i, i + 1);
        else if (what === "eye" && order[i].key !== PERSO_SEP && !PERSO_BAR_LOCK.includes(order[i].key)) { order[i].off = !order[i].off; save(); draw(i); }
        else if (what === "del" && order[i].key === PERSO_SEP) { order.splice(i, 1); save(); draw(i); }
      };
      list.addEventListener("click", (e) => {
        const b = e.target.closest("[data-act]");
        if (b) act(b.dataset.act, +b.closest(".pb-row").dataset.i);
      });
      list.addEventListener("focusin", (e) => { const r = e.target.closest(".pb-row"); if (r) last = +r.dataset.i; });
      list.addEventListener("keydown", (e) => {
        const row = e.target.closest(".pb-row");
        if (!row) return;
        const i = +row.dataset.i, dir = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
        if (dir) { e.preventDefault(); if (e.altKey) move(i, i + dir); else list.children[i + dir]?.focus(); }
        else if (e.key === " " && e.target === row) { e.preventDefault(); act(order[i].key === PERSO_SEP ? "" : "eye", i); }
        else if (e.key === "Delete" && e.target === row) act("del", i);
      });
      // glisser (évènements pointeur : le glisser-déposer HTML est pris par la fenêtre de Tauri)
      list.addEventListener("pointerdown", (e) => {
        const row = e.target.closest(".pb-row");
        if (!row || e.button !== 0 || e.target.closest("button")) return;
        const y0 = e.clientY, from = +row.dataset.i;
        let on = false;
        const step = (ev) => {
          if (!on && Math.abs(ev.clientY - y0) < 5) return;
          if (!on) { on = true; hideTip(); row.classList.add("drag"); document.body.classList.add("tabs-dragging"); }
          const others = [...list.children].filter((x) => x !== row);
          const next = others.find((x) => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
          if (next) { if (row.nextElementSibling !== next) list.insertBefore(row, next); } else if (list.lastElementChild !== row) list.appendChild(row);
          const r = list.getBoundingClientRect();
          if (ev.clientY < r.top + 26) list.scrollTop -= 10; else if (ev.clientY > r.bottom - 26) list.scrollTop += 10;
        };
        const end = (ev) => {
          document.removeEventListener("pointermove", step);
          document.removeEventListener("pointerup", end);
          document.removeEventListener("pointercancel", end);
          if (!on) return;
          document.body.classList.remove("tabs-dragging");
          const to = [...list.children].indexOf(row);
          if (ev.type === "pointerup" && to !== from) move(from, to); else draw(from);
        };
        document.addEventListener("pointermove", step);
        document.addEventListener("pointerup", end);
        document.addEventListener("pointercancel", end);
      });
      d.querySelector(".pb-which").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { which = b.dataset.v; last = -1; list.scrollTop = 0; draw(); } });
      d.querySelector(".pb-reset").addEventListener("click", () => { persoSet(PERSO_BARS[which].key, null); draw(); });
      d.querySelector(".pb-sep").addEventListener("click", () => {
        const i = last >= 0 && last < order.length ? last + 1 : order.length; // sous la dernière ligne choisie
        order.splice(i, 0, { key: PERSO_SEP, node: null, off: false });
        save();
        draw(i);
        list.children[i]?.scrollIntoView({ block: "nearest" });
      });
      draw();
    },
  });
}

/* ================== Paramètres › Apparence ================== */
const PERSO_UI_FONTS = ["Segoe UI", "Aptos", "Arial", "Bahnschrift", "Calibri", "Candara", "Century Gothic", "Comic Sans MS", "Corbel", "Georgia", "Helvetica Neue", "Avenir Next", "Tahoma", "Trebuchet MS", "Verdana",
  "Inter", "Roboto", "Open Sans", "Noto Sans", "Lato", "Montserrat", "Ubuntu", "Cantarell", "DejaVu Sans", "Liberation Sans", "Atkinson Hyperlegible", "OpenDyslexic"];
const PERSO_CODE_FONTS = ["Cascadia Code", "Cascadia Mono", "Consolas", "Courier New", "Lucida Console", "JetBrains Mono", "Fira Code", "Source Code Pro", "Hack", "IBM Plex Mono", "Roboto Mono", "Ubuntu Mono", "DejaVu Sans Mono",
  "Liberation Mono", "Noto Sans Mono", "Menlo", "Monaco", "SF Mono"];
const persoFontSeen = new Map();
/** Police présente sur cet ordinateur (largeur d'un texte comparée à deux polices de base). */
function persoHasFont(name) {
  if (persoFontSeen.has(name)) return persoFontSeen.get(name);
  const c = colorCanvas, keep = c.font, w = (f) => { c.font = `60px ${f}`; return c.measureText("mmMWliI10@é").width; };
  const has = ["monospace", "serif"].some((b) => Math.abs(w(`"${name}", ${b}`) - w(b)) > 0.5);
  c.font = keep;
  persoFontSeen.set(name, has);
  return has;
}
const persoOpenSecs = new Set();

/** Appelée par openSettings (main.js) à chaque affichage de l'onglet Apparence. */
function renderPerso(box) {
  if (!box) return;
  persoAccentRow(box.closest("[data-panel]"));
  const row = (title, small, ctl, key, cls = "") => `<div class="s-row${cls}"><div><b>${title}</b>${small ? `<small>${small}</small>` : ""}</div><div class="perso-ctl">${ctl}<button class="mini-btn perso-undo" data-undo="${key}" data-tip="Rétablir" aria-label="Rétablir : ${title}">${svg("undo")}</button></div></div>`;
  const seg = (key, opts) => `<div class="seg" data-p="${key}">${opts.map(([v, t]) => `<button data-v="${v}">${t}</button>`).join("")}</div>`;
  const range = (key, step) => `<div class="range"><input type="range" data-p="${key}" min="${PERSO_FIELDS[key].min}" max="${PERSO_FIELDS[key].max}" step="${step}"><span></span></div>`;
  const sw = (key) => `<button class="switch perso-sw" role="switch" data-p="${key}"><span class="knob"></span></button>`;
  const fonts = (key, list, first) => {
    const have = list.filter(persoHasFont), cur = perso[key];
    if (cur && !have.includes(cur)) have.push(cur);
    return `<label class="select boxed"><select data-p="${key}"><option value="">${first}</option>${have.map((f) => `<option value="${esc(f)}">${esc(f)}${f === cur && !persoHasFont(f) ? " (absente ici)" : ""}</option>`).join("")}</select>${svg("chevron")}</label>`;
  };
  const sec = (id, icon, title, sub, body) => `<details class="perso-sec" data-sec="${id}"${persoOpenSecs.has(id) ? " open" : ""}><summary>${svg(icon)}<span><b>${title}</b><small>${sub}</small></span>${svg("chevron")}</summary><div class="perso-in">${body}</div></details>`;
  box.innerHTML = `
    <h4>${svg("sliders")} Personnalisation</h4>
    ${sec("interface", "layout", "Interface", "Taille, densité, arrondis, animations, police", `
      ${row("Taille de l'interface", "Agrandit ou réduit toute l'application, menus compris.", `<div class="ide-zoom perso-zoom"><button class="btn" data-zoom="-1" aria-label="Plus petit">${svg("minus")}</button><span></span><button class="btn" data-zoom="1" aria-label="Plus grand">${svg("plus")}</button></div>`, "taille")}
      <p class="perso-zoom-note" hidden></p>
      ${row("Densité", "Espace entre les lignes des listes, des menus et des barres.", seg("densite", [["compacte", "Compacte"], ["normale", "Normale"], ["aeree", "Aérée"]]), "densite")}
      ${row("Arrondis", "Coins des boutons, des cartes et des fenêtres.", seg("arrondis", [["droits", "Droits"], ["legers", "Légers"], ["ronds", "Ronds"]]), "arrondis")}
      ${row("Animations", matchMedia("(prefers-reduced-motion: reduce)").matches ? "Ton système demande de les réduire : elles sont déjà coupées." : "Si ton système demande de les réduire, Notes le fait aussi.", seg("animations", [["normales", "Normales"], ["reduites", "Réduites"], ["aucune", "Aucune"]]), "animations")}
      ${row("Police de l'interface", "Menus, listes et boutons (pas le texte des notes).", fonts("police", PERSO_UI_FONTS, "Police du système"), "police")}`)}
    ${sec("texte", "fileText", "Texte des notes", "Interligne, paragraphes, largeur, code, justifié", `
      <div class="perso-note" aria-hidden="true"><div>Aperçu : un paragraphe assez long pour voir l'interligne, la justification et la largeur du texte quand il passe à la ligne, comme dans une vraie note.</div><div>Un second paragraphe, avec un mot de <code>code</code> dedans.</div><div data-src="md:code">let total = prix * 3;</div></div>
      ${row("Interligne", "Espace entre les lignes d'un paragraphe.", range("interligne", 0.02), "interligne")}
      ${row("Espace entre paragraphes", "", range("paragraphes", 1), "paragraphes")}
      ${row("Largeur précise de la page", "Remplace « Largeur de la page » ci-dessus. Tout à gauche : pas de largeur précise.", `<div class="range"><input type="range" data-p="largeur" min="460" max="1800" step="20"><span></span></div>`, "largeur")}
      ${row("Texte justifié", "Bords droits des deux côtés, à l'écran seulement : rien n'est changé dans tes fichiers.", sw("justifie"), "justifie")}
      ${row("Police du code", "Éditeur de code, blocs de code des notes et console.", fonts("policeCode", PERSO_CODE_FONTS, "Police d'origine"), "policeCode")}
      ${row("Taille du code dans les notes", "Par rapport au texte autour. Pour l'éditeur de code : onglet Programmation.", range("tailleCode", 2), "tailleCode")}`)}
    ${sec("liste", "list", "Liste des notes", "Aperçu, date, type", `
      <div class="perso-card" aria-hidden="true"><div class="card active"><div class="c-title">Courses de la semaine</div><div class="c-prev">Lait, pain, œufs, tomates, pâtes, fromage, café et un gâteau pour samedi. Penser aussi aux piles, au papier cadeau et à rappeler Camille pour le dessert.</div><div class="c-foot"><span class="c-date"></span><span class="c-file">${svg("fileText")}TXT</span></div></div></div>
      ${row("Lignes d'aperçu", "Début du texte montré sous le titre.", seg("apercu", [[0, "0"], [1, "1"], [2, "2"], [3, "3"]]), "apercu")}
      ${row("Pied de page", "Ligne du bas de chaque note : date, type, épingle, rappel…", sw("pied"), "pied")}
      ${row("Date", "", sw("date"), "date")}
      ${row("Forme de la date", "", seg("formeDate", [["relative", "Il y a 2 h"], ["complete", "Date complète"]]), "formeDate")}
      ${row("Type du fichier", "Étiquette TXT, MD, DOCX…", sw("type"), "type")}`)}
    <div class="s-row"><div><b>Boutons des barres</b><small>Choisis les boutons de la barre du haut et de la barre d'outils, et leur ordre.</small></div><button class="btn" data-open="barres">${svg("sliders")}<span>Choisir…</span></button></div>
    <div class="s-row"><div><b>Raccourcis clavier</b><small>Change la combinaison de n'importe quelle action.</small></div><button class="btn" data-open="touches">${svg("keyboard")}<span>Personnaliser…</span></button></div>
    <div class="s-row"><div><b>Exporter ou importer mes réglages</b><small>Un fichier .json avec l'apparence, la disposition et les raccourcis, pour un autre ordinateur. Ni notes, ni dossiers, ni clés.</small></div>
      <div class="perso-two"><button class="btn" data-open="export">${svg("upload")}<span>Exporter…</span></button><button class="btn" data-open="import">${svg("download")}<span>Importer…</span></button></div></div>
    <div class="s-row"><div><b>Rétablir l'apparence d'origine</b><small>Couleur, polices, tailles, liste et barres (pas les raccourcis). Marche aussi partout avec Ctrl+Alt+Maj+0.</small></div><button class="btn" id="persoReset">${svg("undo")}<span>Tout rétablir</span></button></div>`;

  const shown = { taille: (v) => v + " %", interligne: (v) => v.toFixed(2).replace(".", ","), paragraphes: (v) => v + " px", largeur: (v) => (v ? v + " px" : "Non"), tailleCode: (v) => v + " %" };
  const render = () => {
    box.querySelectorAll(".seg[data-p]").forEach((s) => s.querySelectorAll("button").forEach((b) => { const on = b.dataset.v === String(perso[s.dataset.p]); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }));
    box.querySelectorAll(".perso-sw").forEach((b) => { b.classList.toggle("on", perso[b.dataset.p]); b.setAttribute("aria-checked", String(perso[b.dataset.p])); });
    box.querySelectorAll('input[type="range"]').forEach((i) => {
      const k = i.dataset.p, v = k === "largeur" ? perso.largeur || 460 : perso[k];
      if (+i.value !== v) i.value = v;
      i.nextElementSibling.textContent = shown[k](perso[k]);
    });
    box.querySelectorAll("select[data-p]").forEach((s) => { s.value = perso[s.dataset.p]; });
    box.querySelector(".perso-zoom span").textContent = shown.taille(perso.taille);
    box.querySelector('[data-zoom="-1"]').disabled = perso.taille <= 80;
    box.querySelector('[data-zoom="1"]').disabled = perso.taille >= 140;
    box.querySelectorAll("[data-undo]").forEach((b) => b.classList.toggle("can", !persoSame(b.dataset.undo)));
    for (const k of ["date", "type", "formeDate"]) box.querySelector(`[data-p="${k}"]`).closest(".s-row").classList.toggle("dim", !perso.pied || (k === "formeDate" && !perso.date));
    box.querySelector(".perso-card .c-date").textContent = persoDate(Date.now() - 7200000);
    persoZoomNote();
  };
  const set = (k, v) => { persoSet(k, v); render(); };
  box.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.undo) return set(b.dataset.undo, PERSO_FIELDS[b.dataset.undo].def);
    if (b.dataset.zoom) return set("taille", Math.max(80, Math.min(140, Math.round(perso.taille / 10) * 10 + 10 * b.dataset.zoom)));
    if (b.classList.contains("perso-sw")) return set(b.dataset.p, !perso[b.dataset.p]);
    const s = b.closest(".seg[data-p]");
    if (s) return set(s.dataset.p, s.dataset.p === "apercu" ? +b.dataset.v : b.dataset.v);
    const open = { barres: () => openBarEditor(), touches: openShortcutEditor, export: persoExport, import: persoImport }[b.dataset.open];
    if (open) open();
    return undefined;
  };
  box.oninput = (e) => {
    const k = e.target.dataset.p;
    if (e.target.type !== "range") return;
    set(k, k === "largeur" ? (+e.target.value < 480 ? 0 : +e.target.value) : k === "interligne" ? Math.round(e.target.value * 100) / 100 : +e.target.value);
  };
  box.onchange = (e) => { if (e.target.matches("select[data-p]")) set(e.target.dataset.p, e.target.value); };
  box.querySelectorAll("details").forEach((x) => x.addEventListener("toggle", () => { if (x.open) persoOpenSecs.add(x.dataset.sec); else persoOpenSecs.delete(x.dataset.sec); }));
  persoArm(box.querySelector("#persoReset"), "Oui, tout rétablir", () => persoResetLook());
  // réglage trouvé par la recherche (Ctrl+E) dans une section repliée : on l'ouvre
  if (!box.persoWatch) {
    box.persoWatch = new MutationObserver((list) => {
      const hit = list.map((m) => m.target).find((n) => n.classList && n.classList.contains("gs-flash"));
      const s = hit && hit.closest("details:not([open])");
      if (s) { s.open = true; hit.scrollIntoView({ block: "center" }); }
    });
    box.persoWatch.observe(box, { attributes: true, attributeFilter: ["class"], subtree: true });
    // « Normale / Large / Pleine » : la largeur précise s'efface
    box.closest("[data-panel]").querySelector('.seg[data-key="pageWidth"]').addEventListener("click", (e) => { if (e.target.closest("button") && perso.largeur) box.persoRender("largeur"); });
  }
  box.persoRender = (undo) => { if (undo) set(undo, PERSO_FIELDS[undo].def); else render(); };
  render();
}

/** Couleur libre, à la suite des couleurs proposées : sélecteur et code #rrggbb. */
function persoAccentRow(panel) {
  const host = panel && panel.querySelector(".accents");
  if (!host) return;
  if (!host.querySelector(".perso-pick")) {
    host.insertAdjacentHTML("beforeend", `<label class="perso-pick" data-tip="Choisir une autre couleur"><span class="rainbow"></span><input type="color" aria-label="Autre couleur principale"></label>
      <input type="text" class="perso-hex" maxlength="7" placeholder="#rrggbb" spellcheck="false" autocomplete="off" aria-label="Code de la couleur principale">`);
    const pick = host.querySelector(".perso-pick input"), hex = host.querySelector(".perso-hex");
    const set = (v) => { changeSetting("accent", v.toLowerCase()); show(hex !== document.activeElement); };
    const show = (text = true) => {
      const a = state.settings.accent || "", known = ACCENTS.some((x) => x.c === a);
      host.querySelectorAll("[data-accent]").forEach((b) => b.classList.toggle("current", b.dataset.accent === a));
      host.querySelector(".perso-pick").classList.toggle("current", !known);
      host.querySelector(".perso-pick .rainbow").style.background = known ? "" : a;
      pick.value = a || "#ffcf3f";
      if (text) { hex.value = a || "#ffcf3f"; hex.classList.remove("bad"); }
    };
    pick.addEventListener("input", () => { set(pick.value); hex.value = pick.value; });
    hex.addEventListener("input", () => {
      const t = hex.value.trim(), m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(t);
      hex.classList.toggle("bad", !m && t.length > 0);
      if (m && (m[1].length === 6)) set("#" + m[1]);
    });
    hex.addEventListener("change", () => {
      const m = /^#?([0-9a-f]{3})$/i.exec(hex.value.trim());
      if (m) changeSetting("accent", "#" + [...m[1].toLowerCase()].map((c) => c + c).join(""));
      show();
    });
    hex.addEventListener("keydown", (e) => { if (e.key === "Enter") hex.blur(); });
    host.addEventListener("click", (e) => { if (e.target.closest("[data-accent]")) show(); });
    host.persoShow = show;
  }
  host.persoShow();
}

/* ---------- rétablir l'apparence ---------- */
const PERSO_MAIN_DEF = { accent: "", editorSize: 16, editorFont: "", pageWidth: "normal", zoom: 100 };
function persoResetLook() {
  const before = { perso: { ...perso }, main: Object.fromEntries(Object.keys(PERSO_MAIN_DEF).map((k) => [k, state.settings[k]])) };
  persoWrite(Object.fromEntries(Object.entries(PERSO_FIELDS).map(([k, f]) => [k, PERSO_START.includes(k) ? perso[k] : f.def])), PERSO_MAIN_DEF);
  return before;
}
/** Remplace les réglages d'apparence d'un coup et met tout à jour. */
function persoWrite(values, main) {
  Object.assign(perso, values);
  persoStore();
  for (const [k, v] of Object.entries(main || {})) state.settings[k] = v;
  if (main) { applySettings(); applyTheme(false); applyZoom(); saveSettings(); }
  persoApply();
  if (!persoReady) return;
  renderList();
  markActiveCard();
  renderMeta();
  updateTableBar();
  if (!el.codeHost.hidden) requestAnimationFrame(() => code.refresh());
  // Paramètres ouverts : contrôles à jour
  const d = settingsPanel && settingsPanel.dialog;
  if (!d) return;
  const s = state.settings;
  const size = d.querySelector("#sSize"), font = d.querySelector("#sFont");
  if (size) { size.value = s.editorSize || 16; d.querySelector("#sSizeVal").textContent = size.value + " px"; }
  if (font) font.value = s.editorFont || "";
  d.querySelectorAll('.seg[data-key="pageWidth"] button, .seg[data-key="dark"] button').forEach((b) => b.classList.toggle("on", b.dataset.v === String(s[b.parentElement.dataset.key])));
  if (!d.querySelector('[data-panel="look"]').hidden) { renderPerso(d.querySelector("#sPerso")); renderLayoutSettings(d.querySelector("#sLayout")); }
}
/** Ctrl+Alt+Maj+0 : si un réglage rend Notes difficile à utiliser. */
function persoRescue() {
  if (!persoReady) return;
  const before = persoResetLook();
  toast("Apparence d'origine rétablie", "info", { label: "Annuler", fn: () => persoWrite(before.perso, before.main) });
}

/* ================== Exporter / importer mes réglages ================== */
/** Disposition : vérifiée pour de bon par `layRead` (disposition.js). Avant la 1.9 : side, con, panel. */
const PERSO_LAY_OK = {
  tree: (v) => layValid(v), w: (v) => persoSizes(v), h: (v) => persoSizes(v), sideHidden: (v) => typeof v === "boolean", conMin: (v) => typeof v === "boolean", panelMin: (v) => typeof v === "boolean", inside: (v) => typeof v === "boolean",
  side: (v) => ["left", "right"].includes(v), sideW: (v) => v === null || (Number.isFinite(v) && v >= 200 && v <= 520),
  con: (v) => ["bottom", "right"].includes(v), conH: (v) => Number.isFinite(v) && v >= 110 && v <= 2000, conW: (v) => Number.isFinite(v) && v >= 240 && v <= 900, panel: (v) => ["left", "right"].includes(v),
};
const persoSizes = (v) => !!v && typeof v === "object" && !Array.isArray(v) && Object.entries(v).every(([k, n]) => LAY_MOVE.includes(k) && Number.isFinite(n) && n >= 60 && n <= 3000);
const PERSO_FOCUS_OK = { fullscreen: (v) => typeof v === "boolean", dim: (v) => typeof v === "boolean", goal: (v) => Number.isInteger(v) && v >= 0 && v <= 100000, timer: (v) => ["off", "25", "50"].includes(v) };
const PERSO_MAIN_OK = {
  dark: (v) => typeof v === "boolean", accent: (v) => v === "" || PERSO_HEX.test(v), editorSize: (v) => Number.isInteger(v) && v >= 12 && v <= 24, editorFont: (v) => v === "" || (typeof v === "string" && PERSO_FONT_OK.test(v)),
  pageWidth: (v) => ["normal", "large", "full"].includes(v), zoom: (v) => Number.isInteger(v) && v >= 50 && v <= 200, sort: (v) => Object.hasOwn(SORTS, v),
};
const PERSO_CODE_OK = { zoom: (v) => Number.isFinite(v) && v >= 0.5 && v <= 3, wrap: (v) => typeof v === "boolean" };
function persoPick(src, rules, bad, name) {
  const out = {};
  if (src === undefined) return out;
  if (!src || typeof src !== "object" || Array.isArray(src)) { bad.push(name); return out; }
  for (const [k, v] of Object.entries(src)) {
    let good = false;
    try { good = Object.hasOwn(rules, k) && rules[k](v); } catch { good = false; }
    if (good) out[k] = v; else bad.push(`${name} › ${k}`);
  }
  return out;
}
/** Réglages à emporter : liste fermée (jamais de dossier, de note, de projet ni de clé). */
function persoBundle() {
  const only = (src, rules) => persoPick(Object.fromEntries(Object.keys(rules).filter((k) => src[k] !== undefined).map((k) => [k, src[k]])), rules, [], "");
  return {
    application: "Notes", type: "reglages", version: 1,
    apparence: only(state.settings, PERSO_MAIN_OK),
    personnalisation: Object.fromEntries(Object.keys(PERSO_FIELDS).filter((k) => !persoSame(k)).map((k) => [k, perso[k]])),
    raccourcis: { ...pkMap },
    disposition: only(layExport(), PERSO_LAY_OK),
    onglets: tabsEnabled(),
    focus: only(focusPrefs, PERSO_FOCUS_OK),
    code: { zoom: code.zoomLevel, wrap: !!code.wrap },
    ...(typeof espExport === "function" ? { espaces: espExport() } : {}), // espaces.js
  };
}
async function persoExport() {
  try {
    const path = await invoke("prefs_export", { text: JSON.stringify(persoBundle(), null, 2) + "\n" });
    if (path) toast("Réglages exportés", "ok", { label: "Afficher", fn: () => invoke("show_in_folder", { path }).catch((e) => toast(String(e), "error")) });
  } catch (e) { toast(String(e), "error"); }
}
/** Lit un fichier de réglages : chaque champ est vérifié, le reste est ignoré (`bad`). */
function persoRead(text) {
  let j = null;
  try { j = JSON.parse(text); } catch { /* pas du JSON */ }
  if (!j || typeof j !== "object" || j.type !== "reglages" || j.application !== "Notes") throw "Ce n'est pas un fichier de réglages de Notes.";
  if (!(Number.isInteger(j.version) && j.version >= 1)) throw "Ce fichier de réglages est abîmé.";
  const bad = [], obj = (v, name) => { if (v === undefined) return null; if (v && typeof v === "object" && !Array.isArray(v)) return v; bad.push(name); return null; };
  const p = obj(j.personnalisation, "personnalisation"), r = obj(j.raccourcis, "raccourcis"), pBad = [], rBad = [];
  const out = {
    main: persoPick(j.apparence, PERSO_MAIN_OK, bad, "apparence"), perso: p && persoClean(p, pBad), keys: r && pkClean(r, rBad),
    lay: persoPick(j.disposition, PERSO_LAY_OK, bad, "disposition"), focus: persoPick(j.focus, PERSO_FOCUS_OK, bad, "focus"), code: persoPick(j.code, PERSO_CODE_OK, bad, "code"),
    tabs: typeof j.onglets === "boolean" ? j.onglets : null,
    spaces: j.espaces !== undefined && typeof espRead === "function" ? espRead(j.espaces, bad) : null,
  };
  bad.push(...pBad.map((k) => `personnalisation › ${k}`), ...rBad.map((k) => `raccourcis › ${k}`));
  return { ...out, bad, newer: j.version > 1 };
}
function persoUse(x) {
  if (x.keys) { pkMap = x.keys; pkStore(); }
  if (Object.keys(x.lay).length) layImport(x.lay.side || x.lay.con || x.lay.panel ? x.lay : { ...layExport(), ...x.lay });
  if (x.tabs !== null) tabsSetEnabled(x.tabs);
  if (x.spacesBefore) espBack(x.spacesBefore); else if (x.spaces) espImport(x.spaces);
  for (const [k, v] of Object.entries(x.focus)) focusSet(k, v);
  if (x.code.wrap !== undefined && x.code.wrap !== !!code.wrap) code.setWrap(x.code.wrap);
  if (x.code.zoom) for (let n = Math.round((x.code.zoom - code.zoomLevel) * 10), i = 0; i < Math.abs(n) && i < 30; i++) code.zoom(Math.sign(n));
  persoWrite(x.perso ? { ...persoDefaults(), ...x.perso } : {}, x.main);
  renderSortBtn();
  persoKeysRefresh();
}
async function persoImport() {
  let x;
  try {
    const text = await invoke("prefs_import");
    if (!text) return;
    x = persoRead(text);
  } catch (e) { toast(String(e), "error"); return; }
  const n = (o) => Object.keys(o || {}).length, s = (k, one, many) => `${k} ${k > 1 ? many : one}`;
  const look = n(x.main) + n(x.perso) + n(x.focus) + n(x.code), place = n(x.lay) + (x.tabs !== null ? 1 : 0);
  persoDialog({
    label: "Importer mes réglages",
    html: `<h3>Importer ces réglages ?</h3><p>Ils remplacent ton apparence, ta disposition et tes raccourcis actuels. Tes notes et tes projets ne changent pas.</p>
      <ul class="perso-sum"><li>${s(look, "réglage d'apparence", "réglages d'apparence")}</li><li>${place ? "Disposition de la fenêtre et onglets" : "Pas de disposition"}</li>${x.spaces && x.spaces.length ? `<li>${s(x.spaces.length, "espace de travail, ajouté aux tiens", "espaces de travail, ajoutés aux tiens")}</li>` : ""}<li>${n(x.keys) ? s(n(x.keys), "raccourci modifié", "raccourcis modifiés") : "Raccourcis d'origine"}</li></ul>
      ${x.newer ? '<p class="perso-warn">Ce fichier vient d\'une version plus récente de Notes : certains réglages peuvent manquer.</p>' : ""}
      ${x.bad.length ? `<p class="perso-warn">${s(x.bad.length, "réglage inconnu ou abîmé, ignoré", "réglages inconnus ou abîmés, ignorés")} : ${esc(x.bad.slice(0, 5).map((b) => b.slice(0, 60)).join(", "))}${x.bad.length > 5 ? "…" : ""}</p>` : ""}
      <div class="d-actions"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" data-first data-act="ok">Importer</button></div>`,
    build: (d, me) => d.querySelector('[data-act="ok"]').addEventListener("click", () => {
      const old = persoRead(JSON.stringify(persoBundle()));
      if (typeof espAll === "function") old.spacesBefore = espAll();
      me.close();
      persoUse(x);
      toast("Réglages importés", "ok", { label: "Annuler", fn: () => persoUse(old) });
    }),
  });
}

/* ================== Démarrage ================== */
/** Appelé par start() (main.js) juste après la lecture des réglages. */
function persoStart() {
  if (perso.ongletDepart !== "dernier") state.settings.tab = perso.ongletDepart;
}
/** Note à afficher au lancement (id, ou null pour un écran vide). */
async function persoStartNote(auto, boot) {
  try {
    if (perso.demarrage === "vide") return null;
    if (perso.demarrage !== "nouvelle" || boot.welcome || boot.tour) return auto;
    // une note vide pas encore enregistrée est reprise, pour ne pas en ajouter une à chaque lancement
    const blank = (n) => !n.path && !n.sealed && !n.ext && !n.pinned && !n.remind && ["", "Nouvelle note"].includes(n.title.trim()) && (n.blocks || []).every((b) => b.kind === "p" && !runsText(b.runs).trim());
    let n = state.notes.find(blank);
    if (!n) {
      n = await invoke("create_note", { ext: null });
      state.notes.unshift(n);
      renderList(true);
    }
    setTimeout(() => { if (state.activeId === n.id && !document.querySelector(".backdrop, .tour")) el.editor.focus({ preventScroll: true }); }, 80);
    return n.id;
  } catch (e) { console.warn(e); return auto; }
}
{
  // Paramètres › Général : démarrage, et bouton à côté des raccourcis
  const base = openSettings;
  openSettings = function (...a) {
    base.apply(this, a);
    const g = settingsPanel && settingsPanel.dialog.querySelector('section[data-panel="general"]'), head = g && g.querySelector(".keys")?.previousElementSibling;
    if (!head || g.querySelector("#sDemarrage")) return;
    const sel = (key, opts) => `<label class="select boxed"><select data-p="${key}" id="${key === "demarrage" ? "sDemarrage" : "sOngletDepart"}">${opts.map(([v, t]) => `<option value="${v}"${perso[key] === v ? " selected" : ""}>${t}</option>`).join("")}</select>${svg("chevron")}</label>`;
    head.insertAdjacentHTML("beforebegin", `
      <div class="s-row"><div><b>Au démarrage</b><small>Ce que Notes affiche en s'ouvrant (sauf si tu l'ouvres avec un fichier).</small></div>${sel("demarrage", [["derniere", "Rouvrir la dernière note"], ["vide", "Écran vide"], ["nouvelle", "Nouvelle note"]])}</div>
      <div class="s-row"><div><b>Onglet au démarrage</b><small>Côté Notes ou côté Projets de la barre latérale.</small></div>${sel("ongletDepart", [["dernier", "Le dernier utilisé"], ["notes", "Notes"], ["projet", "Projets"]])}</div>`);
    g.querySelectorAll("select[data-p]").forEach((s) => s.addEventListener("change", () => persoSet(s.dataset.p, s.value)));
    head.classList.add("perso-keys-head");
    head.insertAdjacentHTML("beforeend", `<button class="btn">${svg("edit")}<span>Personnaliser…</span></button>`);
    head.querySelector(".btn").addEventListener("click", openShortcutEditor);
    persoKeyTexts(settingsPanel.dialog);
  };
}

/* ---------- palette, recherche de réglages ---------- */
Object.assign(ICONS, { undo: ICONS.undo || '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>' });
BUILTIN_COMMANDS.push(
  ["raccourcis", "Personnaliser les raccourcis clavier…", () => openShortcutEditor()],
  ["barres", "Choisir les boutons des barres…", () => openBarEditor()],
  ["interface-plus", "Interface : plus grande", () => persoSet("taille", Math.min(140, perso.taille + 10))],
  ["interface-moins", "Interface : plus petite", () => persoSet("taille", Math.max(80, perso.taille - 10))],
  ["reglages-exporter", "Exporter mes réglages…", () => persoExport()],
  ["reglages-importer", "Importer des réglages…", () => persoImport()],
  ["apparence-origine", "Rétablir l'apparence d'origine (Ctrl+Alt+Maj+0)", () => persoRescue()],
);
GS_SETTINGS.push(
  ["general", "Au démarrage", "lancement ouvrir dernière note vide nouvelle"],
  ["general", "Onglet au démarrage", "lancement notes projets"],
  ["look", "Taille de l'interface", "zoom échelle agrandir dpi grand petit"],
  ["look", "Densité", "compacte aérée espace interface"],
  ["look", "Arrondis", "coins droits ronds bords"],
  ["look", "Animations", "mouvement réduire effets"],
  ["look", "Police de l'interface", "font menus"],
  ["look", "Interligne", "hauteur de ligne espace texte"],
  ["look", "Espace entre paragraphes", "marge texte"],
  ["look", "Largeur précise de la page", "pixels page"],
  ["look", "Texte justifié", "alignement justifier"],
  ["look", "Police du code", "font monospace cascadia consolas"],
  ["look", "Taille du code dans les notes", "bloc de code markdown"],
  ["look", "Lignes d'aperçu", "liste des notes extrait"],
  ["look", "Pied de page", "liste des notes carte"],
  ["look", "Date", "liste des notes"],
  ["look", "Forme de la date", "liste des notes heure"],
  ["look", "Type du fichier", "liste des notes étiquette extension"],
  ["look", "Boutons des barres", "barre d'outils barre du haut ordre cacher icônes"],
  ["look", "Raccourcis clavier", "touches combinaison personnaliser"],
  ["look", "Exporter ou importer mes réglages", "sauvegarde json transférer ordinateur"],
  ["look", "Rétablir l'apparence d'origine", "réinitialiser défaut secours"],
);

/* ---------- au chargement ---------- */
persoApply();
if (pkOn) pkEmptyKeys();
persoReady = true;
