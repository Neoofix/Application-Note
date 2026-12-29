"use strict";
/* ================== Rendus : schémas Mermaid et formules LaTeX (notes Markdown) ==================
   Les blocs ```mermaid s'affichent en schéma, $…$ et $$…$$ en formule, sans Internet : KaTeX et
   Mermaid sont livrés dans vendor/ et chargés à la première note qui en contient.

   Le texte de la note reste la seule vérité : le rendu est un <span class="rd-view"> non modifiable
   ajouté à la fin de la ligne d'origine, dont le contenu est dans un « shadow DOM » (invisible pour
   domToBlocks, la recherche, la copie, le compteur de mots…). Le texte d'origine reste dans la page,
   caché par rendus.css (`rd-on`, `rd-hide`), sans être déplacé ni coupé : Ctrl+Z, sélection et
   enregistrement marchent comme sans rendu. Dès que le curseur entre dans une ligne (clic, flèches,
   recherche), son rendu est retiré et le texte réapparaît, avec un aperçu en direct (`#rdLive`).

   Texte non fiable : KaTeX sans `trust`, Mermaid en « stricter » dans un worker sans réseau, arrêté
   après RD_TIMEOUT, et le SVG reçu est refait élément par élément (`rdCleanSvg`). */

Object.assign(ICONS, {
  sigma: '<path d="M18 7V4H6l6 8-6 8h12v-3"/>',
  diagram: '<rect x="8.5" y="2.5" width="7" height="5" rx="1"/><rect x="2.5" y="16.5" width="7" height="5" rx="1"/><rect x="14.5" y="16.5" width="7" height="5" rx="1"/><path d="M12 7.5V12M6 16.5V12h12v4.5"/>',
  expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
});

const RD_MAX_SCHEMA = 20000; // caractères d'un schéma
const RD_MAX_TEX = 4000;     // caractères d'une formule
const RD_TIMEOUT = 6000;     // ms pour dessiner un schéma
const RD_MAX_UNITS = 3000;   // lignes rendues par note
const RD_KEY = "notes.rendus";

const rdPrefs = (() => {
  try { return { math: true, mermaid: true, ...JSON.parse(localStorage.getItem(RD_KEY) || "{}") }; } catch { return { math: true, mermaid: true }; }
})();
function rdSetPref(key, on) {
  rdPrefs[key] = on;
  localStorage.setItem(RD_KEY, JSON.stringify(rdPrefs));
  rdCloseAll();
  rd.dirty = true;
  rdPass();
}

const rd = {
  dirty: true,           // le texte a changé : relire les lignes
  units: [],             // lignes et blocs à rendre (rdScan)
  of: new WeakMap(),     // élément -> unité
  shown: new Map(),      // premier élément -> { host, unit }
  near: new WeakSet(),   // premiers éléments proches de l'écran
  mouse: false,          // bouton de la souris enfoncé : rien ne bouge sous le pointeur
  raf: 0, timer: 0,
};

/* ---------- repérage des formules dans un texte ---------- */

/**
 * Formules d'une ligne : [{ i, n, tex, display }]. Mêmes règles que md.rs (et Obsidian, Pandoc) :
 * pas d'espace juste après le « $ » d'ouverture ni avant celui de fermeture, pas de chiffre juste
 * après, « \$ » = un simple dollar. « 5 $ et 10 $ », « $5 et $10 » restent du texte.
 */
function rdFind(s) {
  if (!s.includes("$")) return [];
  // commentaires %%…%% d'Obsidian et adresses web : jamais de formule dedans
  s = s.replace(/%%.+?%%|https?:\/\/[^\s<>"`|]+/g, (m) => " ".repeat(m.length));
  const out = [];
  let i = 0;
  while ((i = s.indexOf("$", i)) >= 0) {
    let k = i;
    while (k > 0 && s[k - 1] === "\\") k--;
    if ((i - k) % 2) { i++; continue; }
    if (s[i + 1] === "$") {
      const e = s.indexOf("$$", i + 2);
      if (e > i + 2 && s.slice(i + 2, e).trim()) { out.push({ i, n: e + 2 - i, tex: s.slice(i + 2, e), display: true }); i = e + 2; } else i += 2;
      continue;
    }
    let end = -1;
    if (i + 1 < s.length && !/\s/.test(s[i + 1])) {
      for (let j = i + 2; j < s.length; j++) {
        if (s[j] === "$" && s[j - 1] !== "\\" && !/\s/.test(s[j - 1]) && !/\d/.test(s[j + 1] || "")) { end = j; break; }
      }
    }
    if (end < 0) { i++; continue; }
    const tex = s.slice(i + 1, end);
    // « $5 et $10, puis 5$ », « 5$/mois et 10$/an » : des prix, pas une formule
    if (/(^|[^\\])\$/.test(tex) || (/\d/.test((s[i - 1] || "") + tex[0]) && /\s/.test(tex) && !/[\\^_={}+*<>]/.test(tex))) { i++; continue; }
    out.push({ i, n: end + 1 - i, tex, display: false });
    i = end + 1;
  }
  return out;
}

/* ---------- bibliothèques (à la demande) ---------- */

const rdUrl = (p) => new URL("vendor/" + p, document.baseURI).href;
let rdKatexWait = null, rdKatexSheet = null, rdKatexCss = "";
/** Charge KaTeX (script + feuille de style). La promesse est refusée si un fichier manque. */
function rdLoadKatex() {
  if (rdKatexWait) return rdKatexWait;
  rdKatexWait = (async () => {
    // dans la page : polices (@font-face) et impression
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = rdUrl("katex/katex.min.css");
    const css = new Promise((ok) => { link.onload = link.onerror = ok; });
    document.head.appendChild(link);
    try {
      // pour les rendus (shadow DOM) : la même feuille, partagée
      rdKatexCss = await (await fetch(link.href)).text();
      rdKatexSheet = new CSSStyleSheet();
      rdKatexSheet.replaceSync(rdKatexCss.replace(/@font-face\s*\{[^}]*\}/g, ""));
    } catch { rdKatexSheet = null; /* repli : un <link> dans chaque rendu */ }
    await css;
    await new Promise((ok, ko) => {
      const s = document.createElement("script");
      s.src = rdUrl("katex/katex.min.js");
      s.onload = ok;
      s.onerror = () => ko(new Error("Le moteur des formules (KaTeX) est introuvable."));
      document.head.appendChild(s);
    });
  })();
  rdKatexWait.catch(() => { setTimeout(() => { rdKatexWait = null; }, 10000); });
  return rdKatexWait;
}
const rdKatexReady = () => typeof katex !== "undefined";

const rdTexCache = new Map();
/** LaTeX -> { html } ou { error }. KaTeX doit être chargé. */
function rdTex(tex, display) {
  const key = (display ? "D" : "I") + tex;
  let r = rdTexCache.get(key);
  if (r) return r;
  if (tex.length > RD_MAX_TEX) r = { error: `Formule trop longue (${RD_MAX_TEX.toLocaleString("fr-FR")} caractères au plus).` };
  else {
    try {
      r = { html: katex.renderToString(tex, { displayMode: display, throwOnError: true, trust: false, strict: "ignore", maxExpand: 300, maxSize: 10, errorColor: "#e5484d", output: "html", macros: {} }) };
      if (r.html.length > 600000) r = { error: "Formule trop grande." };
    } catch (e) { r = { error: rdTexError(e) }; }
  }
  if (rdTexCache.size > 800) rdTexCache.delete(rdTexCache.keys().next().value);
  rdTexCache.set(key, r);
  return r;
}
function rdTexError(e) {
  const m = String((e && e.message) || e).replace(/^KaTeX parse error:\s*/, "");
  let x;
  if ((x = /Undefined control sequence: (\\\S+)/.exec(m))) return `Commande inconnue : ${x[1]}`;
  if (/Expected '}'|Expected group|Unexpected end of input|Expected 'EOF', got '}'/.test(m)) return "Formule incomplète : il manque une accolade ou un élément.";
  if (/Too many expansions/.test(m)) return "Formule refusée : trop de macros imbriquées.";
  if ((x = /got '([^']+)'/.exec(m))) return `Formule mal écrite près de « ${x[1].slice(0, 20)} ».`;
  return "Formule mal écrite.";
}

/* Mermaid : un seul worker, un schéma à la fois. */
let rdWorker = null, rdWorkerDead = null, rdJob = 0, rdQueue = Promise.resolve();
const rdSvgCache = new Map(); // « thème|texte » -> { svg, width, height } ou { error }
const rdSvgWait = new Map();

/** Démarre le worker ; repli dans la page s'il est refusé par la WebView (sources file://, vieux WebKit). */
function rdStartWorker() {
  if (rdWorker) return rdWorker;
  rdWorker = new Promise((ok, ko) => {
    let w;
    try { w = new Worker(new URL("rendus-worker.js", document.baseURI)); } catch (e) { ko(e); return; }
    const t = setTimeout(() => { w.terminate(); ko(new Error("délai")); }, 15000);
    w.onmessage = (e) => { if (e.data && e.data.ready) { clearTimeout(t); ok(w); } };
    w.onerror = (e) => { clearTimeout(t); e.preventDefault(); w.terminate(); ko(new Error(e.message || "worker")); };
  }).catch(async (e) => {
    console.warn("Schémas : worker indisponible,", e && e.message);
    await new Promise((ok, ko) => {
      const s = document.createElement("script");
      s.charset = "utf-8";
      s.src = rdUrl("mermaid/mermaid.min.js");
      s.onload = ok;
      s.onerror = () => ko(new Error("Le moteur des schémas (Mermaid) est introuvable."));
      document.head.appendChild(s);
    });
    return null;
  });
  rdWorker.catch(() => { rdWorker = null; });
  return rdWorker;
}
function rdMermaidConfig(dark) {
  return {
    startOnLoad: false, securityLevel: "stricter", theme: dark ? "dark" : "default", logLevel: "fatal",
    maxTextSize: RD_MAX_SCHEMA, maxEdges: 500, imageLabels: false, suppressErrorRendering: true,
    fontFamily: '"Segoe UI", system-ui, sans-serif',
    gantt: { useWidth: 760 },
  };
}
async function rdDraw(text, dark) {
  const w = await rdStartWorker();
  const id = "rd" + ++rdJob;
  const config = rdMermaidConfig(dark);
  if (!w) {
    try {
      mermaid.initialize(config);
      const r = await mermaid.render(id, text);
      return { svg: r.svg, width: r.width, height: r.height };
    } catch (e) { return { error: String(e.message || e), code: e.code, line: e.line }; }
  }
  const job = rdJob;
  return new Promise((ok) => {
    const stop = (error) => { clearTimeout(t); w.terminate(); rdWorker = null; ok({ error, code: "LIMIT" }); };
    const t = setTimeout(() => stop("délai"), RD_TIMEOUT);
    w.onmessage = (e) => { if (e.data && e.data.job === job) { clearTimeout(t); ok(e.data); } };
    w.onerror = (e) => { e.preventDefault(); stop("erreur"); };
    w.postMessage({ job, id, text, config });
  });
}
function rdSchemaError(r) {
  if (r.code === "UNSUPPORTED_DIAGRAM") return "Type de schéma inconnu : la première ligne doit dire lequel (flowchart TD, sequenceDiagram, gantt, timeline, pie, mindmap…).";
  if (r.code === "LIMIT") return "Schéma trop grand ou trop long à dessiner.";
  if (r.code === "SYNTAX" || /line (\d+)/.test(r.error || "")) {
    const line = r.line || (/line (\d+)/.exec(r.error) || [])[1];
    const got = /got (`[^`]*`|the end of the text)/.exec(r.error || "");
    const near = got ? (got[1][0] === "`" ? `, près de « ${got[1].slice(1, -1).slice(0, 30)} »` : ", il manque la suite") : "";
    return `Erreur de syntaxe${line ? ` à la ligne ${line}` : ""}${near}.`;
  }
  return /introuvable/.test(r.error || "") ? r.error : "Ce schéma n'a pas pu être dessiné.";
}
const rdIsDark = () => document.documentElement.classList.contains("dark");
/** Schéma -> { svg (texte nettoyé), width, height } ou { error }, gardé en mémoire. */
function rdSchema(text, dark = rdIsDark()) {
  const key = (dark ? "d|" : "l|") + text;
  if (rdSvgCache.has(key)) return Promise.resolve(rdSvgCache.get(key));
  if (rdSvgWait.has(key)) return rdSvgWait.get(key);
  const p = (async () => {
    let r;
    if (!text.trim()) r = { error: "Schéma vide : choisis un modèle ou écris le tien.", empty: true };
    else if (text.length > RD_MAX_SCHEMA) r = { error: `Schéma trop long (${RD_MAX_SCHEMA.toLocaleString("fr-FR")} caractères au plus).` };
    else {
      const turn = rdQueue.then(() => rdDraw(text, dark)).catch((e) => ({ error: String((e && e.message) || e), again: true }));
      rdQueue = turn;
      r = await turn;
      const svg = r.svg ? rdCleanSvg(r.svg) : null;
      r = svg ? { svg, width: Math.max(1, +r.width || 300), height: Math.max(1, +r.height || 150) } : { error: r.svg ? "Ce schéma n'a pas pu être dessiné." : rdSchemaError(r), again: r.again };
    }
    if (rdSvgCache.size > 120) rdSvgCache.delete(rdSvgCache.keys().next().value);
    rdSvgCache.set(key, r);
    if (r.again) setTimeout(() => rdSvgCache.delete(key), 8000); // moteur absent ou en panne : nouvel essai plus tard
    rdSvgWait.delete(key);
    return r;
  })();
  rdSvgWait.set(key, p);
  return p;
}

/* ---------- SVG reçu de Mermaid : seulement des formes et du texte ---------- */

const RD_SVG_NS = "http://www.w3.org/2000/svg";
const RD_SVG_TAGS = new Set(("svg g path rect circle ellipse line polyline polygon text tspan textPath title desc defs marker symbol use image "
  + "linearGradient radialGradient stop clipPath mask pattern filter feGaussianBlur feOffset feMerge feMergeNode feBlend feFlood feComposite feColorMatrix feDropShadow style").split(" "));
/** Adresse externe dans une valeur CSS ou un attribut : url(…) autre que « #… », @import, javascript:… */
const rdBadCss = (v) => {
  const s = String(v).replace(/\/\*[\s\S]*?\*\//g, "").replace(/\\([0-9a-f]{1,6})\s?/gi, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16) || 32, 0x10ffff))).replace(/\\/g, "");
  return /@import|expression\s*\(|javascript:|image-set|src\s*\(/i.test(s) || /url\s*\(\s*(?!["']?\s*#)/i.test(s);
};
/** Refait le SVG avec les seuls éléments et attributs permis. Renvoie le texte, ou null s'il est illisible. */
function rdCleanSvg(svg) {
  if (svg.length > 5e6) return null;
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.localName !== "svg" || root.namespaceURI !== RD_SVG_NS || doc.querySelector("parsererror")) return null;
  const copy = (from, to) => {
    for (const a of from.attributes) {
      const name = a.name.toLowerCase();
      if (/^on/.test(name) || name === "xml:base" || name === "src") continue;
      if (a.localName.toLowerCase() === "href") {
        const v = a.value.trim();
        const raster = from.localName === "image" && /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=\s]*$/i.test(v);
        if (!raster && !/^#[\w.:-]+$/.test(v)) continue;
        to.setAttribute("href", v);
        continue;
      }
      if (rdBadCss(a.value) && !/^(aria-|data-)/.test(name)) continue;
      if (/^(xmlns|xlink)/.test(name)) continue;
      try { to.setAttributeNS(a.namespaceURI, a.name, a.value); } catch { /* nom refusé */ }
    }
    for (const c of from.childNodes) {
      if (c.nodeType === Node.TEXT_NODE || c.nodeType === Node.CDATA_SECTION_NODE) { to.appendChild(document.createTextNode(c.data)); continue; }
      if (c.nodeType !== Node.ELEMENT_NODE || c.namespaceURI !== RD_SVG_NS) continue;
      const link = c.localName === "a"; // lien : gardé comme simple groupe
      if (!link && !RD_SVG_TAGS.has(c.localName)) continue;
      if (c.localName === "style" && rdBadCss(c.textContent)) continue;
      const n = document.createElementNS(RD_SVG_NS, link ? "g" : c.localName);
      copy(c, n);
      to.appendChild(n);
    }
  };
  const out = document.createElementNS(RD_SVG_NS, "svg");
  copy(root, out);
  return new XMLSerializer().serializeToString(out);
}
/** Texte SVG (déjà nettoyé) -> élément de la page. */
function rdSvgNode(svg) {
  return document.importNode(new DOMParser().parseFromString(svg, "image/svg+xml").documentElement, true);
}

/* ---------- lignes et blocs à rendre ---------- */

const rdMono = (node) => /consolas|monospace|courier/i.test((node.style && node.style.fontFamily) || "") || node.tagName === "CODE";
/** Ligne avec au moins une formule : { type: "line", els: [ligne] }. Null si rien à rendre. */
function rdLineUnit(node) {
  if (!node.textContent.includes("$")) return null;
  if (node.querySelector("div, ul, ol, table, p")) return null;
  // retour à la ligne au milieu : laissée en texte
  for (const br of node.querySelectorAll("br")) if (br.nextSibling && !br.nextSibling.classList?.contains("rd-view")) return null;
  const clone = rdClean(node);
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
  let at = 0, found = 0;
  const parts = [];
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    let skip = false;
    for (let p = t.parentElement; p && p !== clone; p = p.parentElement) if (p.tagName === "A" || rdMono(p)) { skip = true; break; }
    const list = skip ? [] : rdFind(t.data);
    found += list.length;
    parts.push({ at, list });
    at += t.data.length;
  }
  if (!found) return null;
  return { type: "line", els: [node], text: node.textContent, html: clone.innerHTML, parts };
}
/** Copie d'une ligne sans son rendu, morceaux de texte voisins réunis. */
function rdClean(node) {
  const c = node.cloneNode(true);
  c.querySelectorAll(".rd-view").forEach((x) => x.remove());
  c.normalize();
  return c;
}
/** Texte d'une ligne d'un bloc (sans le caractère invisible de l'éditeur). */
const rdText = (node) => node.textContent.replace(/\u200b/g, "").replace(/\u00a0/g, " ");

/** Relit l'éditeur : schémas, formules sur plusieurs lignes et lignes avec des formules. */
function rdScan() {
  const units = [];
  const add = (u) => { if (u && units.length < RD_MAX_UNITS) units.push(u); };
  const kids = el.editor.children;
  for (let i = 0; i < kids.length; i++) {
    const node = kids[i];
    const src = node.dataset.src || "";
    if (src === "md:code:mermaid") {
      const els = [node];
      while (kids[i + 1] && kids[i + 1].dataset.src === src) els.push(kids[++i]);
      if (rdPrefs.mermaid) add({ type: "mermaid", els, text: els.map(rdText).join("\n") });
    } else if (src === "md:math") {
      // de « $$ » à la ligne qui contient le « $$ » suivant (comme from_md)
      const first = rdText(node).trimStart();
      if (!first.startsWith("$$") || first.indexOf("$$", 2) >= 0) continue;
      const els = [node];
      let closed = false;
      while (!closed && kids[i + 1] && kids[i + 1].dataset.src === src) { els.push(kids[++i]); closed = rdText(kids[i]).includes("$$"); }
      if (!closed) continue;
      const text = els.map(rdText).join("\n");
      const a = text.indexOf("$$") + 2, b = text.indexOf("$$", a);
      if (rdPrefs.math) add({ type: "math", els, text, tex: text.slice(a, b), tail: text.slice(b + 2).trim() });
    } else if (!rdPrefs.math || /^md:(code|front|comment|hr)/.test(src) || node.dataset.lock === "1" || node.classList.contains("img-block")) continue;
    else if (node.tagName === "UL" || node.tagName === "OL") { if (node.textContent.includes("$")) node.querySelectorAll("li").forEach((li) => add(rdLineUnit(li))); }
    else if (node.tagName === "TABLE") { if (node.textContent.includes("$")) node.querySelectorAll("td, th").forEach((c) => add(rdLineUnit(c))); }
    else if (node.tagName === "DIV") add(rdLineUnit(node));
  }
  rd.of = new WeakMap();
  for (const u of units) for (const x of u.els) rd.of.set(x, u);
  rd.units = units;
}

/* ---------- affichage d'un rendu ---------- */

const RD_VIEW_CSS = `
:host { --mermaid-mainBkg: var(--surface-2); --mermaid-nodeBorder: var(--accent-text); --mermaid-nodeTextColor: var(--text); --mermaid-textColor: var(--text);
  --mermaid-titleColor: var(--text); --mermaid-lineColor: var(--muted); --mermaid-edgeLabelBackground: var(--surface); --mermaid-dropShadow: none; --mermaid-strokeWidth: 1.6px;
  --mermaid-actorBkg: var(--surface-2); --mermaid-headingTextColor: var(--text); --mermaid-canvasTextColor: var(--text); --mermaid-canvasLineColor: var(--muted);
  --mermaid-noteBkgColor: var(--surface-3); --mermaid-noteTextColor: var(--text); --mermaid-noteBorderColor: var(--line-2); --mermaid-canvasNodeBkg: var(--surface-2);
  --mermaid-clusterBkg: transparent; --mermaid-clusterBorder: var(--line-2); }
.line { flex: 1 1 100%; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.f { white-space: nowrap; }
.f.d { display: block; text-align: center; margin: .35em 0; overflow-x: auto; overflow-y: hidden; }
.f .katex { font-size: 1.12em; }
.f.d .katex-display, .block .katex-display { margin: 0; }
.bad { font-family: var(--mono); font-size: .9em; text-decoration: underline wavy var(--danger); text-underline-offset: 3px; }
a { color: var(--accent-text); text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
a[href^="wiki:"] { text-decoration-style: dashed; }
.mono { font-family: var(--mono) !important; font-size: .9em; }
.tag { color: var(--accent-text); } .dim { color: var(--faint); }
.block { flex: 1 1 100%; min-width: 0; font-family: var(--editor-font, var(--font)); font-size: var(--editor-size, 16px); color: var(--text); white-space: normal; }
.math { text-align: center; overflow-x: auto; overflow-y: hidden; padding: 2px 0; }
.math .katex { font-size: 1.2em; }
.schema { position: relative; padding: 4px 0; text-align: center; line-height: 1.3; }
.schema svg.dessin { display: inline-block; max-width: 100%; height: auto; vertical-align: top; user-select: none; -webkit-user-select: none; }
.bar { position: absolute; top: 2px; right: 0; display: flex; gap: 2px; padding: 3px; border-radius: 9px; background: var(--o-surface-2, var(--surface-2)); border: 1px solid var(--line-2); opacity: 0; transition: opacity .12s; }
.schema:hover .bar, .bar:focus-within { opacity: 1; }
.bar button { display: grid; place-items: center; width: 26px; height: 24px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--muted); cursor: pointer; }
.bar button:hover, .bar button:focus-visible { background: var(--accent-soft); color: var(--accent-text); outline: 0; }
.bar svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.err { flex: 1 1 100%; display: flex; gap: 6px; align-items: baseline; font-family: var(--font); font-size: 12.5px; line-height: 1.5; font-style: normal; color: var(--danger); white-space: normal; padding: 2px 0; user-select: none; -webkit-user-select: none; }
@media print { .bar { display: none; } }`;
let rdViewSheet = null;
/** Feuilles de style d'un rendu (partagées quand la WebView le permet). */
function rdStyle(root, math) {
  try {
    if (!rdViewSheet) { rdViewSheet = new CSSStyleSheet(); rdViewSheet.replaceSync(RD_VIEW_CSS); }
    if (math && !rdKatexSheet) throw new Error("lien");
    root.adoptedStyleSheets = math ? [rdKatexSheet, rdViewSheet] : [rdViewSheet];
  } catch {
    if (math) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = rdUrl("katex/katex.min.css"); root.appendChild(l); }
    const s = document.createElement("style");
    s.textContent = RD_VIEW_CSS;
    root.appendChild(s);
  }
}
function rdHost(math) {
  const host = document.createElement("span");
  host.className = "rd-view";
  host.contentEditable = "false";
  const root = host.attachShadow({ mode: "open" });
  rdStyle(root, math);
  return host;
}
/** <span> d'une formule ; mal écrite : son texte, souligné, avec l'explication au survol. */
function rdFormulaNode(tex, display, raw) {
  const r = rdTex(tex, display);
  const s = document.createElement("span");
  if (r.error) { s.className = "bad"; s.textContent = raw; s.title = r.error; return s; }
  s.className = display ? "f d" : "f";
  s.innerHTML = r.html; // produit par KaTeX (texte échappé, sans lien ni image : trust = false)
  s.setAttribute("role", "math");
  s.setAttribute("aria-label", tex);
  return s;
}
/** Ligne de texte avec ses formules rendues. Chaque morceau garde sa position dans le texte (`rdAt`). */
function rdLineNode(unit) {
  const box = document.createElement("div");
  box.className = "line";
  const src = document.createElement("template");
  src.innerHTML = unit.html;
  box.appendChild(src.content);
  box.querySelectorAll("*").forEach((x) => { if (rdMono(x)) x.classList.add("mono"); });
  const texts = [];
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) texts.push(t);
  const md = /(^|[\s(,;])(#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)|%%.+?%%/gu;
  texts.forEach((t, k) => {
    const { at, list } = unit.parts[k];
    const frag = document.createDocumentFragment();
    const plain = (from, to) => {
      // #tags et %%commentaires%% : même couleur que dans l'éditeur
      const s = t.data.slice(from, to);
      let last = 0;
      const piece = (a, b, cls) => {
        if (a >= b) return;
        const span = document.createElement("span");
        if (cls) span.className = cls;
        span.textContent = s.slice(a, b).replace(/\\\$/g, "\\$");
        span.rdAt = at + from + a;
        frag.appendChild(span);
      };
      if (!t.parentElement.closest("a, .mono")) {
        for (const m of s.matchAll(md)) {
          const a = m.index + (m[1] ? m[1].length : 0), b = m.index + m[0].length;
          piece(last, a);
          piece(a, b, m[2] ? "tag" : "dim");
          last = b;
        }
      }
      piece(last, s.length);
    };
    let pos = 0;
    for (const f of list) {
      plain(pos, f.i);
      const node = rdFormulaNode(f.tex, f.display, t.data.slice(f.i, f.i + f.n));
      node.rdAt = at + f.i;
      node.rdLen = f.n;
      node.rdTex = f.tex;
      frag.appendChild(node);
      pos = f.i + f.n;
    }
    plain(pos, t.data.length);
    t.replaceWith(frag);
  });
  return box;
}
function rdErrorNode(text) {
  const d = document.createElement("div");
  d.className = "err";
  d.textContent = text;
  return d;
}
const RD_BAR = [["zoom", "expand", "Agrandir"], ["edit", "edit", "Modifier le texte du schéma"], ["more", "more", "Copier en image, enregistrer…"]];
function rdSchemaNode(r, bar = true) {
  const box = document.createElement("div");
  box.className = "block schema";
  const node = rdSvgNode(r.svg);
  node.classList.add("dessin");
  node.setAttribute("width", Math.round(r.width));
  node.setAttribute("height", Math.round(r.height));
  node.style.maxWidth = "100%";
  box.appendChild(node);
  if (bar) {
    const b = document.createElement("div");
    b.className = "bar";
    b.innerHTML = RD_BAR.map(([a, icon, label]) => `<button type="button" data-a="${a}" title="${label}" aria-label="${label}">${svg(ICONS[icon] ? icon : "sliders")}</button>`).join("");
    box.appendChild(b);
  }
  return box;
}

/** Pose un rendu sur une unité (`error` : message sous le texte, qui reste visible). */
function rdPut(unit, host, error = false) {
  const first = unit.els[0], last = unit.els[unit.els.length - 1];
  rdClose(first);
  if (error) last.appendChild(host);
  else {
    first.appendChild(host);
    first.classList.add("rd-on");
    for (const x of unit.els.slice(1)) x.classList.add("rd-hide");
  }
  rd.shown.set(first, { host, unit, error });
}
/** Retire le rendu d'une unité : la page redevient exactement ce qu'elle était. */
function rdClose(first) {
  const s = rd.shown.get(first);
  if (!s) return;
  rd.shown.delete(first);
  s.host.remove();
  for (const x of s.unit.els) {
    if (x.classList.contains("rd-on") || x.classList.contains("rd-hide")) {
      x.classList.remove("rd-on", "rd-hide");
      if (!x.className) x.removeAttribute("class");
    }
  }
}
function rdCloseAll() { for (const first of [...rd.shown.keys()]) rdClose(first); }

/** Rend une unité si son contenu est prêt ; sinon lance ce qu'il faut et repasse après. */
function rdRender(unit) {
  const first = unit.els[0];
  const dark = rdIsDark();
  if (unit.type === "mermaid") {
    const r = rdSvgCache.get((dark ? "d|" : "l|") + unit.text);
    if (!r) { rdSchema(unit.text).then(() => rdSoon()); return; }
    if (unit.view && unit.dark === dark) { rdPut(unit, unit.view, unit.bad); return; }
    const host = rdHost(false);
    host.shadowRoot.appendChild(r.error ? rdErrorNode(r.error) : rdSchemaNode(r));
    if (!r.error) { host.setAttribute("role", "img"); host.setAttribute("aria-label", "Schéma : " + unit.text.split("\n")[0].trim()); }
    Object.assign(unit, { view: host, dark, bad: !!r.error });
    rdPut(unit, host, unit.bad);
    return;
  }
  if (!rdKatexReady()) { rdLoadKatex().then(() => rdSoon(), (e) => rdWarnOnce(e)); return; }
  if (!unit.view) {
    unit.view = rdHost(true);
    if (unit.type === "math") {
      const r = rdTex(unit.tex, true);
      unit.bad = !!r.error;
      if (r.error) unit.view.shadowRoot.appendChild(rdErrorNode(r.error));
      else {
        const box = document.createElement("div");
        box.className = "block math";
        const f = rdFormulaNode(unit.tex, true, unit.tex);
        f.rdTex = unit.tex.trim();
        box.appendChild(f);
        if (unit.tail) { const t = document.createElement("div"); t.textContent = unit.tail; box.appendChild(t); }
        unit.view.shadowRoot.appendChild(box);
      }
    } else unit.view.shadowRoot.appendChild(rdLineNode(unit));
  }
  if (first.isConnected) rdPut(unit, unit.view, unit.bad);
}
let rdWarned = false;
function rdWarnOnce(e) { if (!rdWarned) { rdWarned = true; toast(String(e.message || e), "error"); } }

/* ---------- quand afficher le texte, quand afficher le rendu ---------- */

/** Note Markdown affichée dans l'éditeur ? */
function rdOn() {
  const n = active();
  return !!n && isMdNote(n) && !isPlainNote(n) && !officeKind(n) && !el.sheet.hidden && !customEditorShown();
}
const rdLeaf = (node) => { const e = elOf(node); return e && inEditor(e) ? e.closest("li, td, th") || blockOf(e) : null; };
/** L'éditeur est en cours d'utilisation : curseur dedans, ou barre d'outils / menu / fenêtre ouverts depuis lui. */
function rdEditing() {
  const a = document.activeElement;
  if (a === el.editor || el.editor.contains(a)) return true;
  if (!document.hasFocus()) return rd.wasEditing;
  return !!(rd.wasEditing && a && a.closest && a.closest(".toolbar-wrap, .toolbar, .popover, .backdrop, .rd-live"));
}
/** Unités où se trouve une extrémité de la sélection. */
function rdTouched() {
  const out = new Set();
  if (!(rd.wasEditing = rdEditing())) return out;
  const sel = getSelection();
  let ends = [];
  if (sel.rangeCount && inEditor(sel.anchorNode)) ends = [[sel.anchorNode, sel.anchorOffset], [sel.focusNode, sel.focusOffset]];
  else if (state.lastRange && inEditor(state.lastRange.startContainer)) ends = [[state.lastRange.startContainer, state.lastRange.startOffset]];
  for (let [node, off] of ends) {
    if (node === el.editor) node = el.editor.childNodes[Math.min(off, el.editor.childNodes.length - 1)];
    const u = node && rd.of.get(rdLeaf(node));
    if (u) out.add(u);
  }
  return out;
}
/** Lignes à laisser en texte : résultats de Ctrl+F. */
function rdPinned() {
  const out = new Set();
  if (!findBar.hidden) for (const r of find.matches) { const u = rd.of.get(rdLeaf(r.startContainer)); if (u) out.add(u); }
  return out;
}

const rdIO = typeof IntersectionObserver === "function" ? new IntersectionObserver((list) => {
  let some = false;
  for (const x of list) if (x.isIntersecting) { rdIO.unobserve(x.target); rd.near.add(x.target); some = true; }
  if (some) rdSoon();
}, { root: el.page, rootMargin: "900px 0px" }) : null;

/** Met la page en accord avec le texte et le curseur. */
function rdPass() {
  cancelAnimationFrame(rd.raf);
  rd.raf = 0;
  if (!rdOn() || (!rdPrefs.math && !rdPrefs.mermaid)) { rdCloseAll(); rd.units = []; rd.dirty = true; rdLive(null); return; }
  if (rd.mouse) return; // glisser en cours : au relâchement
  if (rd.dirty) {
    rd.dirty = false;
    const old = rd.of;
    rdScan();
    // rendus déjà faits : gardés si le texte n'a pas changé
    for (const u of rd.units) {
      const o = old.get(u.els[0]);
      if (o && o.type === u.type && o.text === u.text && o.html === u.html) { u.view = o.view; u.dark = o.dark; u.bad = o.bad; }
    }
    for (const [first, s] of [...rd.shown]) {
      const u = rd.of.get(first);
      if (!u || u.view !== s.host || u.els.length !== s.unit.els.length || u.els.some((x, i) => x !== s.unit.els[i])) rdClose(first);
      else s.unit = u;
    }
    rdSweep();
  }
  if (!rd.units.length) { rdLive(null); return; }
  const touched = rdTouched(), pinned = rdPinned();
  const dark = rdIsDark();
  let opened = null;
  for (const u of rd.units) {
    const first = u.els[0];
    const s = rd.shown.get(first);
    if (!first.isConnected) { if (s) rdClose(first); continue; } // ligne supprimée, relue bientôt
    if (touched.has(u) || pinned.has(u)) { if (s) { rdClose(first); if (touched.has(u)) opened = u; } continue; }
    if (s && (u.type !== "mermaid" || u.dark === dark)) continue;
    if (!rdIO || rd.near.has(first)) rdRender(u); else rdIO.observe(first);
  }
  if (opened) rdReveal();
  rdLive(touched);
}
/** Restes de rendus recopiés ou déplacés avec leur ligne (tâches, copier-coller…). */
function rdSweep() {
  el.editor.querySelectorAll(".rd-view").forEach((h) => { const s = rd.shown.get(h.parentElement) || [...rd.shown.values()].find((x) => x.host === h); if (!s || s.host !== h) h.remove(); });
  el.editor.querySelectorAll(".rd-on, .rd-hide").forEach((x) => {
    const u = rd.of.get(x);
    const s = u && rd.shown.get(u.els[0]);
    if (s && !s.error) return;
    x.classList.remove("rd-on", "rd-hide");
    if (!x.className) x.removeAttribute("class");
  });
}
/** Le texte vient de réapparaître : le curseur doit rester visible. */
function rdReveal() {
  const sel = getSelection();
  if (!sel.rangeCount || !inEditor(sel.focusNode) || document.activeElement !== el.editor) return;
  const r = document.createRange();
  r.setStart(sel.focusNode, sel.focusOffset);
  const box = r.getClientRects()[0] || (elOf(sel.focusNode) || el.editor).getBoundingClientRect();
  const page = el.page.getBoundingClientRect();
  if (box.top < page.top || box.bottom > page.bottom) el.page.scrollTop += box.top - page.top - page.height / 3;
}
function rdSoon() { if (!rd.raf) rd.raf = requestAnimationFrame(rdPass); }
/** Le texte a changé : relu un peu plus tard (pas à chaque frappe). */
function rdChanged(wait = 160) {
  clearTimeout(rd.timer);
  rd.timer = setTimeout(() => { rd.dirty = true; rdPass(); }, wait);
}

/* ---------- avant une modification : le texte d'origine revient ---------- */

/** Unités touchées par la sélection (entière). */
function rdOpenSelection() {
  const sel = getSelection();
  if (!rd.shown.size || !sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  if (!inEditor(r.commonAncestorContainer) && r.commonAncestorContainer !== el.editor) return;
  for (const [first, s] of [...rd.shown]) if (s.unit.els.some((x) => r.intersectsNode(x))) rdClose(first);
}
/** Commande de l'éditeur (frappe ou bouton) sur le point de s'exécuter. */
function rdBeforeEdit(kind) {
  if (!rd.shown.size) return;
  if (/^(history|undo|redo)/i.test(kind)) rdCloseAll(); // annuler peut toucher n'importe quelle ligne
  else rdOpenSelection();
  rdSoon();
}
/** Voisine de la ligne `leaf` dans le sens de la touche (dernière ligne d'une liste, cellules d'un tableau…). */
function rdNeighbours(leaf, dir) {
  const next = dir > 0 ? "nextElementSibling" : "previousElementSibling";
  if (leaf.tagName === "LI" && leaf[next]) return [leaf[next]];
  const top = blockOf(leaf);
  const out = /^T[DH]$/.test(leaf.tagName) ? [...top.querySelectorAll("td, th")] : [];
  const n = top && top[next];
  if (!n) return out;
  if (n.tagName === "UL" || n.tagName === "OL") out.push(dir > 0 ? n.firstElementChild : n.lastElementChild);
  else if (n.tagName === "TABLE") out.push(...(n.rows[dir > 0 ? 0 : n.rows.length - 1] || { cells: [] }).cells);
  else out.push(n);
  return out.filter(Boolean);
}
/** Flèches, Suppr et Retour arrière au bord d'une ligne : la voisine rendue montre d'abord son texte,
 *  la touche agit ensuite normalement (le rendu revient juste après si le curseur n'y est pas entré). */
function rdKey(e) {
  if (e.isComposing) return;
  const key = e.key;
  if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(key)) { rdCloseAll(); rdSoon(); return; }
  if (rdMathEnter(e)) return;
  if (!rd.shown.size) return;
  if ((e.ctrlKey || e.metaKey) && (key === "Home" || key === "End")) { const u = rd.units[key === "Home" ? 0 : rd.units.length - 1]; if (u) { rdClose(u.els[0]); rdSoon(); } return; }
  const dir = { ArrowDown: 1, ArrowRight: 1, Delete: 1, ArrowUp: -1, ArrowLeft: -1, Backspace: -1 }[key];
  if (!dir) return;
  const sel = getSelection();
  if (!sel.rangeCount || !inEditor(sel.focusNode)) return;
  const leaf = rdLeaf(sel.focusNode);
  if (!leaf) return;
  const vertical = key === "ArrowDown" || key === "ArrowUp";
  if (!rdAtEdge(leaf, sel, dir, vertical)) return;
  let hit = null;
  for (const x of rdNeighbours(leaf, dir)) {
    const u = rd.of.get(x);
    if (u && rd.shown.has(u.els[0])) { hit = u; rdClose(u.els[0]); }
  }
  if (!hit) return;
  rdSoon();
  // Suppr / Retour arrière contre un bloc : on y entre au lieu de coller deux lignes ensemble
  if ((key === "Delete" || key === "Backspace") && sel.isCollapsed && hit.type !== "line" && rdText(leaf) !== "") {
    e.preventDefault();
    e.stopImmediatePropagation();
    placeCaret(hit.els[dir > 0 ? 0 : hit.els.length - 1], dir < 0);
  }
}
function rdAtEdge(leaf, sel, dir, vertical) {
  const r = document.createRange();
  if (vertical) {
    r.setStart(sel.focusNode, sel.focusOffset);
    const c = r.getClientRects()[0];
    if (!c) return true; // ligne vide
    const b = leaf.getBoundingClientRect();
    return dir > 0 ? b.bottom - c.bottom < c.height * 0.9 : c.top - b.top < c.height * 0.9;
  }
  r.selectNodeContents(leaf);
  if (dir > 0) r.setStart(sel.focusNode, sel.focusOffset); else r.setEnd(sel.focusNode, sel.focusOffset);
  return r.toString().replace(/\u200b/g, "") === "";
}
/** Entrée après « $$ » : ouvre une formule sur plusieurs lignes ; à la fin du « $$ » qui la ferme : en sort. */
function rdMathEnter(e) {
  if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !rdOn()) return false;
  const sel = getSelection();
  if (!sel.isCollapsed || !inEditor(sel.anchorNode)) return false;
  const block = blockOf(sel.anchorNode);
  if (!block || block.tagName !== "DIV" || block.classList.contains("task") || !caretAtEnd(block)) return false;
  const text = rdText(block).trim();
  if (!block.dataset.src && text === "$$") {
    block.dataset.src = "md:math";
    const line = emptyLine(), end = document.createElement("div");
    line.dataset.src = end.dataset.src = "md:math";
    end.textContent = "$$";
    block.after(line, end);
    if (!end.nextElementSibling) end.after(emptyLine());
    placeCaret(line);
  } else if (block.dataset.src === "md:math" && text.endsWith("$$") && rd.of.get(block) && rd.of.get(block).els.at(-1) === block) {
    const line = emptyLine();
    block.after(line);
    placeCaret(line);
  } else return false;
  e.preventDefault();
  e.stopImmediatePropagation();
  markDirty();
  rdChanged(0);
  return true;
}

const rdExec = document.execCommand.bind(document);
document.execCommand = (cmd, ...rest) => {
  if (!/^(copy|styleWithCSS|defaultParagraphSeparator)$/i.test(cmd)) rdBeforeEdit(cmd);
  return rdExec(cmd, ...rest);
};
el.editor.addEventListener("beforeinput", (e) => rdBeforeEdit(e.inputType || ""), true);
el.editor.addEventListener("keydown", rdKey, true);
el.editor.addEventListener("input", () => { rdSoon(); rdChanged(); });
for (const ev of ["copy", "cut", "dragstart"]) document.addEventListener(ev, () => { if (rd.shown.size) { rdOpenSelection(); rdSoon(); } }, true);
document.addEventListener("selectionchange", () => { if (rd.units.length || rd.dirty) rdSoon(); });
document.addEventListener("focusin", rdSoon);
document.addEventListener("focusout", rdSoon);
// lignes ajoutées ou retirées sans passer par la frappe (image, tâche, extension…)
new MutationObserver(() => { rdSoon(); rdChanged(); }).observe(el.editor, { childList: true });
// thème clair / sombre : les schémas sont redessinés avec l'autre palette
{
  let dark = rdIsDark();
  new MutationObserver(() => { if (rdIsDark() !== dark) { dark = rdIsDark(); rdSoon(); } }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
}
window.addEventListener("notes-theme", rdSoon);
window.addEventListener("resize", rdSoon);
// zoom, image chargée au-dessus, panneau ouvert : l'aperçu suit son bloc
if (typeof ResizeObserver === "function") new ResizeObserver(() => { if (rdL.unit) rdSoon(); }).observe(el.editor);
// note verrouillée refermée : rien de son contenu ne reste en mémoire (caches, aperçu, export)
const rdBaseForgetSealed = forgetSealed;
forgetSealed = function (...args) {
  const r = rdBaseForgetSealed.apply(this, args);
  rdTexCache.clear();
  rdSvgCache.clear();
  rdx.svg.clear();
  if (rdLiveBox.hidden) rdL.body.replaceChildren();
  // le moteur des schémas garde les derniers textes lus : il est relancé au besoin
  if (rdWorker) rdWorker.then((w) => { if (w && !rdSvgWait.size) { w.terminate(); rdWorker = null; } }, () => {});
  rd.dirty = true;
  rdSoon();
  return r;
};

// note affichée : rendus tout de suite, sans attendre l'image suivante
const rdBaseRenderNote = renderNote;
renderNote = function (...args) {
  rdCloseAll();
  const r = rdBaseRenderNote.apply(this, args);
  rd.dirty = true;
  rd.wasEditing = false;
  // premières lignes : visibles sans attendre l'observateur
  if (rdOn()) { rdScan(); rd.dirty = false; for (const u of rd.units.slice(0, 40)) { const b = u.els[0].getBoundingClientRect(); if (b.top < innerHeight + 300) rd.near.add(u.els[0]); } }
  rdPass();
  return r;
};
// Ctrl+F : les lignes trouvées montrent leur texte avant le défilement
const rdBaseShowMatches = showMatches;
showMatches = function (...args) {
  if (rd.shown.size) for (const u of rdPinned()) rdClose(u.els[0]);
  const r = rdBaseShowMatches.apply(this, args);
  if (rd.units.length) rdSoon();
  return r;
};

/* ---------- souris ---------- */

/** Position dans le texte d'une ligne -> [nœud, décalage]. */
function rdPoint(node, at) {
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let last = null;
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (at <= t.data.length) return [t, at];
    at -= t.data.length;
    last = t;
  }
  return last ? [last, last.data.length] : [node, 0];
}
/** Endroit cliqué dans un rendu -> position dans le texte de la note. */
function rdClickPoint(unit, e) {
  const target = e.composedPath()[0];
  const up = (n, f) => { for (; n && n.nodeType !== Node.DOCUMENT_FRAGMENT_NODE; n = n.parentNode) if (f(n)) return n; return null; };
  if (unit.type === "mermaid") {
    // clic sur un texte du schéma : la ligne qui le contient
    const t = up(target, (n) => n.localName === "text" || (n.classList && n.classList.contains("node")));
    const word = t && t.textContent.replace(/\s+/g, " ").trim();
    const line = word && unit.els.find((x) => rdText(x).includes(word));
    const el1 = line || unit.els[Math.min(1, unit.els.length - 1)];
    const at = line ? rdText(line).indexOf(word) + word.length : rdText(el1).length;
    return rdPoint(el1, at);
  }
  if (unit.type === "math") return rdPoint(unit.els[Math.max(0, unit.els.length - 2)], 1e9);
  const node = unit.els[0];
  const f = up(target, (n) => n.rdLen);
  if (f) {
    const n = f.rdTex.length, x = (e.clientX - f.getBoundingClientRect().left) / Math.max(1, f.getBoundingClientRect().width);
    const open = Math.round((f.rdLen - n) / 2);
    return rdPoint(node, f.rdAt + open + (x < 0.15 ? 0 : n));
  }
  const root = target.getRootNode();
  let hit = null;
  if (document.caretPositionFromPoint) {
    try { hit = document.caretPositionFromPoint(e.clientX, e.clientY, { shadowRoots: [root] }); } catch { hit = null; }
  }
  if (hit && hit.offsetNode && root.contains(hit.offsetNode)) {
    const s = up(hit.offsetNode, (n) => n.rdAt != null);
    if (s) return rdPoint(node, s.rdAt + (s.rdLen ? s.rdLen : hit.offset));
  }
  const s = up(target, (n) => n.rdAt != null);
  return rdPoint(node, s ? s.rdAt + s.textContent.length : 1e9);
}
const rdUnitAt = (e) => { const h = e.target.closest && e.target.closest(".rd-view"); if (!h) return null; for (const s of rd.shown.values()) if (s.host === h) return s.unit; return null; };

el.editor.addEventListener("mousedown", (e) => {
  if (e.button === 0) rd.mouse = true;
  const unit = rdUnitAt(e);
  if (!unit) return;
  const path = e.composedPath();
  const act = path.find((n) => n.dataset && n.dataset.a);
  if (act || e.button !== 0) { e.preventDefault(); return; }
  rd.mouse = false;
  const link = path.find((n) => n.tagName === "A");
  if ((e.ctrlKey || e.metaKey) && link) { e.preventDefault(); openLink(link.getAttribute("href")); return; }
  if (!el.editor.isContentEditable) return;
  // case d'une tâche (à gauche du texte) : taches.js s'en occupe
  e.preventDefault();
  const s = rd.shown.get(unit.els[0]);
  if (s && s.error) { placeCaret(unit.els.at(-1), true); return; }
  const [node, at] = rdClickPoint(unit, e);
  rdClose(unit.els[0]);
  el.editor.focus({ preventScroll: true });
  const sel = getSelection();
  sel.collapse(node, at);
  rdPass();
  // continuer à glisser : la sélection s'étend dans le texte
  const x0 = e.clientX, y0 = e.clientY;
  const move = (ev) => {
    if (!document.caretRangeFromPoint || Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
    const r = document.caretRangeFromPoint(ev.clientX, ev.clientY);
    if (r && inEditor(r.startContainer) && node.isConnected) sel.setBaseAndExtent(node, at, r.startContainer, r.startOffset);
  };
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", () => document.removeEventListener("mousemove", move), { once: true });
}, true);
document.addEventListener("mouseup", () => { if (rd.mouse) { rd.mouse = false; rdSoon(); } }, true);
window.addEventListener("blur", () => { rd.mouse = false; });
el.editor.addEventListener("click", (e) => {
  const unit = rdUnitAt(e);
  const act = unit && e.composedPath().find((n) => n.dataset && n.dataset.a);
  if (!act) return;
  if (act.dataset.a === "zoom") rdZoom(unit.text);
  else if (act.dataset.a === "edit") rdEdit(unit);
  else openMenu(rdSchemaMenu(unit), act);
});
el.editor.addEventListener("contextmenu", (e) => {
  const unit = rdUnitAt(e);
  if (!unit || rd.shown.get(unit.els[0])?.error) return;
  if (unit.type === "mermaid") { e.preventDefault(); openMenu(rdSchemaMenu(unit), { x: e.clientX, y: e.clientY }); return; }
  const f = e.composedPath().find((n) => n.rdTex);
  if (!f) return;
  e.preventDefault();
  openMenu(rdFormulaMenu(unit, f), { x: e.clientX, y: e.clientY });
});
/** Passe au texte d'une unité, curseur à la fin. */
function rdEdit(unit) {
  if (!el.editor.isContentEditable) return;
  rdClose(unit.els[0]);
  placeCaret(unit.els[unit.type === "math" ? Math.max(0, unit.els.length - 2) : unit.els.length - 1], true);
  rdSoon();
}

/* ---------- aperçu en direct pendant la modification ---------- */

const rdLiveBox = document.createElement("div");
rdLiveBox.id = "rdLive";
rdLiveBox.className = "rd-live";
rdLiveBox.hidden = true;
rdLiveBox.innerHTML = `<div class="rd-live-body"></div><div class="rd-live-foot"><span class="rd-live-msg" aria-live="polite"></span><button type="button" class="btn ghost" data-l="models">Modèles</button><button type="button" class="btn ghost" data-l="done">Terminé</button></div>`;
el.sheet.appendChild(rdLiveBox);
const rdSpace = document.createElement("style"); // place réservée sous le bloc (sans toucher à la note)
document.head.appendChild(rdSpace);
const rdL = { unit: null, key: "", timer: 0, seq: 0, body: null };
{
  const b = rdLiveBox.querySelector(".rd-live-body");
  rdL.body = b.attachShadow({ mode: "open" });
}
rdLiveBox.addEventListener("mousedown", (e) => e.preventDefault());
rdLiveBox.addEventListener("click", (e) => {
  const b = e.target.closest("[data-l]");
  const u = rdL.unit;
  if (!b || !u) return;
  if (b.dataset.l === "models") { openMenu(rdModelMenu((text) => rdFill(u, text)), b, "left"); return; }
  // terminé : le curseur passe sous le bloc
  const last = u.els.at(-1);
  if (!last.nextElementSibling || last.nextElementSibling.dataset.lock === "1") { last.after(emptyLine()); markDirty(); }
  placeCaret(last.nextElementSibling);
  rdSoon();
});
/** Remplace le texte d'un schéma par un modèle. */
function rdFill(unit, text) {
  const live = unit.els.filter((x) => x.isConnected);
  if (!live.length) return;
  const lines = text.split("\n").map((l) => { const d = emptyLine(); d.dataset.src = "md:code:mermaid"; if (l) d.textContent = l; return d; });
  live[0].before(...lines);
  live.forEach((x) => x.remove());
  placeCaret(lines.at(-1), true);
  markDirty();
  rdChanged(0);
}
/** Formule où se trouve le curseur dans une ligne. */
function rdFormulaAt(unit) {
  const sel = getSelection();
  const node = unit.els[0];
  if (!sel.isCollapsed || !sel.rangeCount || !node.contains(sel.anchorNode)) return null;
  const r = document.createRange();
  r.selectNodeContents(node);
  r.setEnd(sel.anchorNode, sel.anchorOffset);
  const pos = r.toString().length;
  const text = node.textContent;
  for (const f of rdFind(text)) if (pos > f.i && pos < f.i + f.n) return { ...f, node };
  return null;
}
function rdLive(touched) {
  let unit = null, f = null;
  if (touched) for (const u of touched) {
    if (!getSelection().isCollapsed) break;
    if (u.type !== "line") { unit = u; break; }
    if ((f = rdFormulaAt(u))) { unit = u; break; }
  }
  if (!unit || document.activeElement !== el.editor) {
    if (!rdLiveBox.hidden && !rdLiveBox.contains(document.activeElement)) { rdLiveBox.hidden = true; rdSpace.textContent = ""; rdL.unit = null; rdL.key = ""; rdL.seq++; }
    if (!unit) return;
  }
  rdL.unit = unit;
  // texte actuel (l'unité peut dater d'avant la frappe)
  const now = unit.type === "line" ? null : unit.els.map(rdText).join("\n");
  const key = f ? `f|${f.display}|${f.tex}` : `${unit.type}|${rdIsDark()}|${now}`;
  if (key === rdL.key && !rdLiveBox.hidden) { rdPlace(f); return; }
  rdL.key = key;
  const seq = ++rdL.seq;
  clearTimeout(rdL.timer);
  if (f || unit.type === "math") {
    let tex = f ? f.tex : null;
    if (tex == null) { const a = now.indexOf("$$") + 2, b = now.indexOf("$$", a); tex = b < 0 ? now.slice(a) : now.slice(a, b); }
    const draw = () => {
      if (seq !== rdL.seq) return;
      const r = tex.trim() ? rdTex(tex, !f || f.display) : { error: "Formule vide." };
      let node = null;
      if (!r.error) { node = document.createElement("div"); node.className = f ? "line" : "block math"; node.appendChild(rdFormulaNode(tex, !f || f.display, tex)); }
      rdShowLive(node, r.error, true, f);
    };
    if (rdKatexReady()) draw(); else rdLoadKatex().then(draw, rdWarnOnce);
  } else {
    rdL.timer = setTimeout(async () => {
      const r = await rdSchema(now);
      if (seq !== rdL.seq) return;
      rdShowLive(r.error ? null : rdSchemaNode(r, false), r.error, false, null);
    }, rdLiveBox.hidden ? 0 : 250);
  }
}
/** Contenu de l'aperçu ; en cas d'erreur, le dernier rendu correct reste, estompé, avec le message. */
function rdShowLive(node, error, math, f) {
  const fresh = rdLiveBox.hidden || rdL.mode !== (f ? "f" : math ? "m" : "s") || rdL.shownFor !== rdL.unit.els[0];
  rdL.mode = f ? "f" : math ? "m" : "s";
  rdL.shownFor = rdL.unit.els[0];
  if (node || fresh) {
    rdL.body.replaceChildren();
    rdStyle(rdL.body, math);
    if (node) rdL.body.appendChild(node);
  }
  rdLiveBox.classList.toggle("stale", !!error);
  rdLiveBox.classList.toggle("inline", !!f);
  rdLiveBox.classList.toggle("empty", !rdL.body.querySelector(".block, .line"));
  rdLiveBox.querySelector(".rd-live-msg").textContent = error || "";
  rdLiveBox.querySelector('[data-l="models"]').hidden = math;
  rdLiveBox.hidden = false;
  rdPlace(f);
}
/** Place l'aperçu : sous le bloc (place réservée), ou sous la formule de la ligne. */
function rdPlace(f) {
  const unit = rdL.unit;
  if (!unit || rdLiveBox.hidden) return;
  const last = [...unit.els].reverse().find((x) => x.isConnected);
  if (!last) { rdLiveBox.hidden = true; rdSpace.textContent = ""; return; }
  const sheet = el.sheet.getBoundingClientRect();
  let box = last.getBoundingClientRect(), left = el.editor.getBoundingClientRect().left - sheet.left, width = "";
  if (f) {
    rdSpace.textContent = "";
    const r = document.createRange();
    r.setStart(...rdPoint(f.node, f.i));
    r.setEnd(...rdPoint(f.node, f.i + f.n));
    const rects = r.getClientRects();
    box = rects[rects.length - 1] || box;
    left = Math.max(8, Math.min(box.left - sheet.left, sheet.width - rdLiveBox.offsetWidth - 8));
  } else width = el.editor.getBoundingClientRect().width + "px";
  rdLiveBox.style.width = width;
  rdLiveBox.style.left = left + "px";
  rdLiveBox.style.top = Math.round(box.bottom - sheet.top + 6) + "px";
  if (!f) {
    const zoom = (+state.settings.zoom || 100) / 100;
    const k = [...el.editor.children].indexOf(last) + 1;
    const css = `#editor > :nth-child(${k}) { margin-bottom: ${Math.ceil((rdLiveBox.offsetHeight + 16) / zoom)}px !important; }`;
    if (rdSpace.textContent !== css) rdSpace.textContent = css;
  }
}

/* ---------- agrandir, copier, enregistrer ---------- */

/** color-mix(…) -> #rrggbb ou rgba(…), calculé par le navigateur : inconnu des autres logiciels. */
let rdPixel = null;
function rdPlainColors(v) {
  for (let i = v.indexOf("color-mix("); i >= 0; i = v.indexOf("color-mix(", i + 1)) {
    let d = 0, j = i;
    for (; j < v.length; j++) { if (v[j] === "(") d++; else if (v[j] === ")" && !--d) { j++; break; } }
    if (!rdPixel) { const c = document.createElement("canvas"); c.width = c.height = 1; rdPixel = c.getContext("2d", { willReadFrequently: true }); }
    rdPixel.clearRect(0, 0, 1, 1);
    rdPixel.fillStyle = "#888888";
    rdPixel.fillStyle = v.slice(i, j);
    rdPixel.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = rdPixel.getImageData(0, 0, 1, 1).data;
    const plain = a === 255 ? "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("") : `rgba(${r},${g},${b},${(a / 255).toFixed(3)})`;
    v = v.slice(0, i) + plain + v.slice(j);
  }
  return v;
}
/** Remplace var(--…) par sa valeur : les autres logiciels (Inkscape, Word) ne lisent pas les variables CSS. */
function rdFlatSvg(text, r) {
  const vars = {};
  const root = rdSvgNode(r.svg);
  for (const m of (root.getAttribute("style") || "").matchAll(/(--_[\w-]+)\s*:\s*((?:[^;"()]|"[^"]*"|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*)/g)) vars[m[1]] = m[2].trim();
  const flat = (v, depth = 0) => {
    if (depth > 12) return v;
    let out = "", i = 0;
    for (;;) {
      const k = v.indexOf("var(", i);
      if (k < 0) return out + v.slice(i);
      out += v.slice(i, k);
      let d = 1, j = k + 4;
      while (j < v.length && d) { if (v[j] === "(") d++; else if (v[j] === ")") d--; j++; }
      const inner = v.slice(k + 4, j - 1), c = inner.indexOf(",");
      const name = (c < 0 ? inner : inner.slice(0, c)).trim();
      out += flat(name in vars ? vars[name] : c < 0 ? "inherit" : inner.slice(c + 1).trim(), depth + 1);
      i = j;
    }
  };
  const all = (v) => rdPlainColors(flat(v));
  const todo = /var\(|color-mix\(/;
  for (const n of [root, ...root.querySelectorAll("*")]) {
    for (const a of [...n.attributes]) if (todo.test(a.value) && !/^(aria-|data-)/.test(a.name)) n.setAttribute(a.name, all(a.value));
    if (n.localName === "style" && todo.test(n.textContent)) n.textContent = all(n.textContent);
  }
  root.setAttribute("width", Math.round(r.width));
  root.setAttribute("height", Math.round(r.height));
  root.style.maxWidth = "";
  for (const k of [...root.style]) if (k.startsWith("--")) root.style.removeProperty(k);
  root.setAttribute("xmlns", RD_SVG_NS);
  return new XMLSerializer().serializeToString(root);
}
/** Schéma pour l'extérieur : couleurs claires, sur fond blanc (PNG). */
async function rdOutside(text) {
  const r = await rdSchema(text, false);
  if (r.error) throw new Error(r.error);
  return { ...r, flat: rdFlatSvg(text, r) };
}
async function rdPng(text) {
  const r = await rdOutside(text);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([r.flat], { type: "image/svg+xml" }));
  try {
    await new Promise((ok, ko) => { img.onload = ok; img.onerror = () => ko(new Error("Ce schéma n'a pas pu être changé en image.")); img.src = url; });
    const scale = Math.min(2, 8000 / Math.max(r.width, r.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round((r.width + 24) * scale));
    c.height = Math.max(1, Math.round((r.height + 24) * scale));
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 12 * scale, 12 * scale, r.width * scale, r.height * scale);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
    if (!blob) throw new Error("Ce schéma est trop grand pour une image.");
    return blob;
  } finally { URL.revokeObjectURL(url); }
}
async function rdCopyImage(text) {
  try {
    const png = await rdPng(text);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    toast("Schéma copié en image", "ok");
  } catch (e) { toast(e.name === "NotAllowedError" || e instanceof TypeError ? "Impossible de copier l'image : utilise « Enregistrer en PNG »." : String(e.message || e), "error"); }
}
async function rdSave(text, ext) {
  try {
    const bytes = ext === "svg" ? new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8"?>\n' + (await rdOutside(text)).flat) : new Uint8Array(await (await rdPng(text)).arrayBuffer());
    const title = (active() && active().title.trim()) || "Schéma";
    const path = await invoke("save_drawing", { title: `${title} - schéma`, ext, bytes: [...bytes] });
    if (path) toast(`Enregistré : ${fileName(path)}`, "ok", { label: "Afficher", fn: () => invoke("show_in_folder", { path }) });
  } catch (e) { toast(String(e.message || e), "error"); }
}
const rdSchemaMenu = (unit) => [
  { icon: "expand", label: "Agrandir", fn: () => rdZoom(unit.text) },
  { icon: "edit", label: "Modifier le texte du schéma", disabled: !el.editor.isContentEditable, fn: () => rdEdit(unit) },
  null,
  { icon: "copy", label: "Copier en image", fn: () => rdCopyImage(unit.text) },
  { icon: "image", label: "Enregistrer en PNG…", fn: () => rdSave(unit.text, "png") },
  { icon: "download", label: "Enregistrer en SVG…", fn: () => rdSave(unit.text, "svg") },
];
const rdFormulaMenu = (unit, f) => [
  { icon: "edit", label: "Modifier la formule", disabled: !el.editor.isContentEditable, fn: () => {
    if (unit.type === "math") { rdEdit(unit); return; }
    rdClose(unit.els[0]);
    el.editor.focus({ preventScroll: true });
    getSelection().collapse(...rdPoint(unit.els[0], f.rdAt + f.rdLen - (f.rdLen - f.rdTex.length) / 2));
    rdSoon();
  } },
  null,
  { icon: "copy", label: "Copier le LaTeX", fn: () => copyPlain(f.rdTex, "LaTeX copié") },
  { icon: "copy", label: "Copier pour Word (MathML)", fn: () => {
    try {
      const h = katex.renderToString(f.rdTex, { displayMode: unit.type === "math", output: "mathml", trust: false, strict: "ignore", maxExpand: 300, macros: {} });
      const t = document.createElement("template");
      t.innerHTML = h;
      t.content.querySelectorAll("annotation").forEach((x) => x.remove());
      copyPlain(new XMLSerializer().serializeToString(t.content.querySelector("math")), "Formule copiée : colle-la dans Word (Ctrl+Maj+V)");
    } catch { toast("Cette formule n'a pas pu être copiée.", "error"); }
  } },
];

/** Schéma en grand : molette ou boutons pour zoomer, glisser pour se déplacer. */
async function rdZoom(text) {
  const r = await rdSchema(text);
  if (r.error) { toast(r.error, "error"); return; }
  const back = document.createElement("div");
  back.className = "backdrop rd-zoom";
  back.innerHTML = `<div class="dialog rd-zoom-box" role="dialog" aria-label="Schéma agrandi">
    <div class="rd-zoom-bar"><button class="btn" data-z="copy">${svg("copy")}<span>Copier en image</span></button><button class="btn" data-z="png">PNG…</button><button class="btn" data-z="svg">SVG…</button>
      <span class="cs-grow"></span><button class="mini-btn" data-z="out" data-tip="Dézoomer (−)">${svg("minus")}</button><button class="mini-btn rd-zoom-val" data-z="fit" data-tip="Ajuster à la fenêtre (0)"></button><button class="mini-btn" data-z="in" data-tip="Zoomer (+)">${svg("plus")}</button><button class="mini-btn" data-z="close" data-tip="Fermer (Échap)">${svg("x")}</button></div>
    <div class="rd-zoom-view" tabindex="0"></div></div>`;
  const view = back.querySelector(".rd-zoom-view");
  const host = rdHost(false);
  const box = rdSchemaNode(r, false);
  host.shadowRoot.appendChild(box);
  view.appendChild(host);
  const node = box.querySelector("svg.dessin");
  node.style.maxWidth = "none";
  let z = 1;
  const fit = () => Math.max(0.1, Math.min(3, (view.clientWidth - 32) / r.width, (view.clientHeight - 32) / r.height));
  const set = (v, x = view.clientWidth / 2, y = view.clientHeight / 2) => {
    v = Math.max(0.1, Math.min(8, v));
    const cx = (view.scrollLeft + x) / z, cy = (view.scrollTop + y) / z;
    z = v;
    node.setAttribute("width", r.width * z);
    node.setAttribute("height", r.height * z);
    view.scrollLeft = cx * z - x;
    view.scrollTop = cy * z - y;
    back.querySelector(".rd-zoom-val").textContent = `${Math.round(z * 100)} %`;
  };
  const focusBack = keepFocus();
  const close = () => { document.removeEventListener("keydown", onKey, true); back.classList.remove("open"); setTimeout(() => back.remove(), 240); focusBack(); };
  const act = { copy: () => rdCopyImage(text), png: () => rdSave(text, "png"), svg: () => rdSave(text, "svg"), out: () => set(z / 1.25), in: () => set(z * 1.25), fit: () => set(fit()), close };
  const onKey = (e) => {
    const k = { Escape: "close", "+": "in", "=": "in", "-": "out", 0: "fit", à: "fit" }[e.key];
    if (!k) return;
    e.preventDefault();
    e.stopPropagation();
    act[k]();
  };
  back.addEventListener("click", (e) => { const b = e.target.closest("[data-z]"); if (b) act[b.dataset.z](); });
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  view.addEventListener("wheel", (e) => { e.preventDefault(); const b = view.getBoundingClientRect(); set(z * Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) / 500), e.clientX - b.left, e.clientY - b.top); }, { passive: false });
  view.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    view.setPointerCapture(e.pointerId);
    let x = e.clientX, y = e.clientY;
    const move = (ev) => { view.scrollLeft -= ev.clientX - x; view.scrollTop -= ev.clientY - y; x = ev.clientX; y = ev.clientY; };
    view.addEventListener("pointermove", move);
    view.addEventListener("lostpointercapture", () => view.removeEventListener("pointermove", move), { once: true });
  });
  document.addEventListener("keydown", onKey, true);
  hideTip();
  el.modalRoot.appendChild(back);
  requestAnimationFrame(() => { back.classList.add("open"); set(fit()); view.focus({ preventScroll: true }); });
}

/* ---------- insertion : modèles de schémas, fenêtre « Formule » ---------- */

const RD_MODELS = [
  ["Organigramme", "flowchart TD\n  A[Début] --> B{Ça marche ?}\n  B -->|Oui| C[Bravo !]\n  B -->|Non| D(Corriger le problème)\n  D --> B\n  C --> E([Fin])"],
  ["Séquence (échanges)", "sequenceDiagram\n  participant A as Alice\n  participant B as Bob\n  A->>B: Bonjour, tu viens demain ?\n  B-->>A: Oui, à 14 h !\n  Note over A,B: Rendez-vous pris"],
  ["Gantt (planning)", () => {
    const d = new Date();
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return `gantt\n  title Planning du projet\n  dateFormat YYYY-MM-DD\n  axisFormat %d/%m\n  section Préparation\n  Cahier des charges :a1, ${iso}, 7d\n  Maquette :a2, after a1, 5d\n  section Réalisation\n  Développement :b1, after a2, 14d\n  Tests :after b1, 5d`;
  }],
  ["Frise chronologique", "timeline\n  title Histoire du projet\n  2024 : Première idée\n  2025 : Prototype : Premiers essais\n  2026 : Version 1.0"],
  ["Camembert", "pie title Mon budget\n  \"Loyer\" : 45\n  \"Courses\" : 25\n  \"Loisirs\" : 30"],
  ["Carte mentale", "mindmap\n  root((Mon sujet))\n    Idée 1\n      Détail\n    Idée 2\n    Idée 3"],
];
const rdModelMenu = (fn) => [{ head: "Schéma" }, ...RD_MODELS.map(([label, text]) => ({ icon: "diagram", label, fn: () => fn(typeof text === "function" ? text() : text) }))];

/** La note ouverte peut-elle recevoir un schéma ou une formule ? Sinon, dit quoi faire. */
function rdCanInsert() {
  const n = active();
  if (!n || !editorOpen() || n.readonly || isPlainNote(n) || officeKind(n) || customEditorShown()) { toast(n ? "Les schémas et les formules vont dans les notes Markdown." : "Ouvre d'abord une note.", "info"); return false; }
  if (!isMdNote(n)) { toast("Les schémas et les formules vont dans les notes Markdown.", "info", { label: "Passer en Markdown", fn: () => toggleMd() }); return false; }
  noteToFront();
  return true;
}
const rdBlock = (src, text) => ({ kind: "p", align: "left", src, runs: text ? [{ text, b: false, i: false, u: false }] : [] });
/** Insère des lignes (schéma, formule) après la ligne du curseur, ou à sa place si elle est vide. */
function rdInsertBlocks(blocks) {
  restoreSelection();
  const sel = getSelection();
  let top = sel.rangeCount && inEditor(sel.anchorNode) ? blockOf(sel.anchorNode) : null;
  if (!top) top = el.editor.lastElementChild;
  // jamais au milieu d'un bloc de code, d'une formule, d'une liste ou d'un tableau : après
  const u = top && rd.of.get(top);
  if (u && u.type !== "line") top = u.els.at(-1);
  else if (top && top.dataset.src && /^md:(code|math|comment|front|quote)/.test(top.dataset.src)) {
    while (top.nextElementSibling && top.nextElementSibling.dataset.src === top.dataset.src) top = top.nextElementSibling;
  }
  let empty = top && top.tagName === "DIV" && !top.dataset.src && !top.className && rdText(top) === "";
  // ligne déjà écrite : une ligne vide dessous reçoit les blocs, pour que Ctrl+Z les enlève aussi
  if (top && !empty) {
    const line = emptyLine();
    top.after(line);
    // après un bloc du même genre : une ligne les sépare, sinon ils n'en feraient plus qu'un
    if (top.dataset.src === blocks[0].src) line.after(emptyLine());
    top = top.dataset.src === blocks[0].src ? line.nextElementSibling : line;
    empty = true;
  }
  if (empty && !top.nextElementSibling) top.after(emptyLine());
  let nodes;
  if (empty) {
    // ligne vide : par une commande de l'éditeur, que Ctrl+Z annule
    const mark = new Set(el.editor.children);
    insertOnEmptyLine(top, blocksHtml(blocks));
    nodes = [...el.editor.children].filter((x) => (x.dataset.src || "") === blocks[0].src && (!mark.has(x) || x === top));
  }
  if (!nodes || nodes.length !== blocks.length) {
    if (nodes && nodes.length) document.execCommand("undo");
    nodes = [...blocksToDom(blocks).childNodes].filter((x) => x.dataset && x.dataset.src === blocks[0].src);
    if (empty && top.isConnected) top.replaceWith(...nodes);
    else if (top && top.isConnected) top.after(...nodes);
    else el.editor.append(...nodes);
  }
  const last = nodes.at(-1);
  if (!last.nextElementSibling || last.nextElementSibling.dataset.lock === "1" || last.nextElementSibling.dataset.src === last.dataset.src) last.after(emptyLine());
  checkEmpty();
  markDirty();
  rd.dirty = true;
  return nodes;
}
function rdInsertSchema(text) {
  if (!rdCanInsert()) return;
  const nodes = rdInsertBlocks(text.split("\n").map((l) => rdBlock("md:code:mermaid", l)));
  placeCaret(nodes.at(-1), true);
  rdPass();
  nodes[0].scrollIntoView({ block: "nearest" });
}

// [ce qui s'écrit, étiquette du bouton] ; « ▢ » = là où va le curseur
const RD_SYMBOLS = [
  ["Structures", [["\\frac{▢}{}", "a⁄b", "Fraction"], ["\\sqrt{▢}", "√x", "Racine"], ["\\sqrt[3]{▢}", "∛x", "Racine n-ième"], ["^{▢}", "xⁿ", "Exposant"], ["_{▢}", "xₙ", "Indice"], ["\\sum_{k=1}^{n} ▢", "∑", "Somme"], ["\\prod_{k=1}^{n} ▢", "∏", "Produit"],
    ["\\int_{a}^{b} ▢ \\,dx", "∫", "Intégrale"], ["\\lim_{x \\to 0} ▢", "lim", "Limite"], ["\\vec{▢}", "x→", "Vecteur"], ["\\overline{▢}", "x̄", "Barre"], ["\\left( ▢ \\right)", "( )", "Parenthèses à la bonne taille"],
    ["\\begin{pmatrix} ▢ & b \\\\ c & d \\end{pmatrix}", "[⋮⋮]", "Matrice"], ["\\begin{cases} ▢ & \\text{si } x > 0 \\\\ 0 & \\text{sinon} \\end{cases}", "{ :", "Cas"], ["\\text{▢}", "Abc", "Texte normal"]]],
  ["Symboles", "\\times × \\div ÷ \\pm ± \\cdot · \\leq ≤ \\geq ≥ \\neq ≠ \\approx ≈ \\equiv ≡ \\sim ∼ \\infty ∞ \\partial ∂ \\nabla ∇ \\in ∈ \\notin ∉ \\subset ⊂ \\cup ∪ \\cap ∩ \\emptyset ∅ \\forall ∀ \\exists ∃ \\mathbb{N} ℕ \\mathbb{Z} ℤ \\mathbb{Q} ℚ \\mathbb{R} ℝ \\mathbb{C} ℂ \\to → \\Rightarrow ⇒ \\Leftrightarrow ⇔ \\mapsto ↦ \\degree °"],
  ["Grec", "\\alpha α \\beta β \\gamma γ \\delta δ \\varepsilon ε \\zeta ζ \\eta η \\theta θ \\lambda λ \\mu μ \\nu ν \\xi ξ \\pi π \\rho ρ \\sigma σ \\tau τ \\varphi φ \\chi χ \\psi ψ \\omega ω \\Gamma Γ \\Delta Δ \\Theta Θ \\Lambda Λ \\Pi Π \\Sigma Σ \\Phi Φ \\Psi Ψ \\Omega Ω"],
];
/** Fenêtre « Formule » : champ LaTeX, aperçu, symboles courants. */
async function rdInsertFormula() {
  if (!rdCanInsert()) return;
  rdLoadKatex().catch(rdWarnOnce);
  const range = state.lastRange && inEditor(state.lastRange.startContainer) ? state.lastRange.cloneRange() : null;
  const inBlock = localStorage.getItem("notes.rendus.bloc") === "1";
  const res = await modal({
    className: "rd-formula",
    html: `<h3>${svg("sigma")}<span>Formule</span></h3>
      <div class="rd-prev"><div class="rd-prev-in"></div></div><p class="rd-msg" aria-live="polite"></p>
      <textarea class="rd-tex" rows="2" spellcheck="false" autocomplete="off" aria-label="Formule en LaTeX" placeholder="Ex. : \\frac{a}{b} = \\sqrt{x^2 + 1}"></textarea>
      <div class="rd-syms">${RD_SYMBOLS.map(([title, list]) => {
        const items = Array.isArray(list) ? list : list.split(" ").reduce((a, x, i, all) => (i % 2 ? a : [...a, [x + " ", all[i + 1], x]]), []);
        return `<div class="rd-sym-t">${title}</div><div class="rd-sym-row">${items.map(([tex, label, tip]) => `<button type="button" data-tex="${esc(tex)}" data-tip="${esc(tip)}">${esc(label)}</button>`).join("")}</div>`;
      }).join("")}</div>
      <div class="seg rd-place"><button type="button" data-v="0">Dans le texte</button><button type="button" data-v="1">Centrée, sur sa ligne</button></div>`,
    focus: ".rd-tex",
    build: (d) => {
      const input = d.querySelector(".rd-tex"), msg = d.querySelector(".rd-msg"), seg = d.querySelector(".rd-place");
      const root = d.querySelector(".rd-prev-in").attachShadow({ mode: "open" });
      let block = inBlock;
      const draw = () => {
        const tex = input.value.trim();
        const go = d.querySelector(".d-actions .btn.primary");
        if (go) go.disabled = !tex;
        if (!tex || !rdKatexReady()) { if (!tex) { root.replaceChildren(); msg.textContent = ""; } return; }
        const r = rdTex(tex, block);
        msg.textContent = r.error || "";
        if (r.error) return; // le dernier aperçu correct reste
        root.replaceChildren();
        rdStyle(root, true);
        const box = document.createElement("div");
        box.className = "block math";
        box.appendChild(rdFormulaNode(tex, block, tex));
        root.appendChild(box);
      };
      const mark = () => { seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === (block ? "1" : "0"))); d.dataset.block = block ? "1" : ""; draw(); };
      seg.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { block = b.dataset.v === "1"; mark(); input.focus(); } });
      input.addEventListener("input", draw);
      d.querySelector(".rd-syms").addEventListener("mousedown", (e) => e.preventDefault());
      d.querySelector(".rd-syms").addEventListener("click", (e) => {
        const b = e.target.closest("[data-tex]");
        if (!b) return;
        const a = input.selectionStart, z = input.selectionEnd, sel = input.value.slice(a, z);
        const tex = b.dataset.tex, hole = tex.indexOf("▢");
        const text = hole < 0 ? tex : tex.replace("▢", sel);
        input.setRangeText(text, a, z, "end");
        if (hole >= 0) input.setSelectionRange(a + hole + sel.length, a + hole + sel.length);
        input.focus();
        draw();
      });
      setTimeout(mark, 0);
      rdLoadKatex().then(draw, () => { msg.textContent = "Le moteur des formules est introuvable."; });
    },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Insérer", kind: "primary", value: true, primary: true }],
  });
  if (!res.value) return;
  const tex = res.dialog.querySelector(".rd-tex").value.replace(/\s*\n\s*/g, " ").trim().replace(/^\$+|\$+$/g, "").trim();
  if (!tex || !rdCanInsert()) return;
  const block = res.dialog.dataset.block === "1";
  localStorage.setItem("notes.rendus.bloc", block ? "1" : "0");
  if (range && inEditor(range.startContainer)) { getSelection().removeAllRanges(); state.lastRange = range; }
  restoreSelection();
  const cell = currentCell();
  const top = getSelection().rangeCount ? blockOf(getSelection().anchorNode) : null;
  if (block && !cell) {
    const nodes = rdInsertBlocks(["$$", tex, "$$"].map((l) => rdBlock("md:math", l)));
    placeCaret(nodes.at(-1).nextElementSibling);
  } else {
    if (top && /^md:(code|math|comment|front)/.test(top.dataset?.src || "")) { toast("Place d'abord le curseur dans une ligne de texte.", "info"); return; }
    getSelection().collapseToEnd?.();
    document.execCommand("insertText", false, block ? `$$${tex}$$` : `$${tex}$`);
    markDirty();
  }
  rdChanged(0);
}

/* Collage d'un texte Markdown avec un bloc ```mermaid ou une formule $$ sur plusieurs lignes : vrais blocs. */
el.editor.addEventListener("paste", (e) => {
  const cd = e.clipboardData;
  if (!cd || !rdOn() || currentCell()) return;
  const text = cd.getData("text/plain").replace(/\r\n?/g, "\n");
  if (/data-notes-blocks=/.test(cd.getData("text/html"))) return; // copié depuis Notes : blocs exacts
  if (!/^[ \t]*```[ \t]*mermaid\b[^\n]*\n[\s\S]*?\n[ \t]*```/m.test(text) && !/^[ \t]*\$\$[^$\n]*\n(?:[^$]|\\\$)*\$\$/m.test(text)) return;
  const top = getSelection().rangeCount ? blockOf(getSelection().anchorNode) : null;
  if (top && /^md:(code|math|comment|front)/.test(top.dataset?.src || "")) return; // dans un bloc : texte simple
  e.preventDefault();
  e.stopImmediatePropagation();
  rdBeforeEdit("paste");
  insertBlocks(rdTextBlocks(text));
  rdChanged(0);
}, true);
/** Texte Markdown -> blocs : code entre ```, formules $$, le reste en lignes simples. */
function rdTextBlocks(text) {
  const out = [];
  const lines = text.replace(/\n$/, "").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const fence = /^\s*```\s*([\w+#-]*)/.exec(l);
    if (fence) {
      const end = lines.findIndex((x, k) => k > i && /^\s*```\s*$/.test(x));
      if (end > 0) {
        const lang = fence[1].toLowerCase().replace(/[^a-z0-9]/g, "");
        for (const x of end > i + 1 ? lines.slice(i + 1, end) : [""]) out.push(rdBlock(lang ? `md:code:${lang}` : "md:code", x));
        i = end;
        continue;
      }
    }
    const t = l.trimStart();
    if (t.startsWith("$$") && !t.slice(2).includes("$$")) {
      const end = lines.findIndex((x, k) => k > i && x.includes("$$"));
      if (end > 0) { for (; i <= end; i++) out.push(rdBlock("md:math", lines[i])); i--; continue; }
    }
    const b = rdBlock("", l);
    delete b.src;
    out.push(b);
  }
  return out;
}

/* ---------- impression et export (export.js) ---------- */

const rdx = { svg: new Map(), css: "" };
const RD_EXPORT_CSS = `.rd-f{white-space:nowrap}.rd-d{display:block;text-align:center;margin:.6em 0;overflow-x:auto;overflow-y:hidden}
.rd-math{text-align:center;margin:.6em 0;white-space:normal!important;overflow-x:auto;overflow-y:hidden}.rd-svg{text-align:center;margin:.8em 0;white-space:normal!important;break-inside:avoid}
.rd-svg svg{max-width:100%;height:auto}.rd-math .katex-display{margin:0}`;
const rdHas = (blocks, type) => (blocks || []).some((b) => (type === "mermaid" ? b.src === "md:code:mermaid"
  : b.src === "md:math" || [...(b.runs || []), ...(b.rows || []).flat(2)].some((r) => r.text && r.text.includes("$") && rdFind(r.text).length)));
/** Suites de lignes ```mermaid d'une note -> textes des schémas. */
function rdSchemasOf(blocks) {
  const out = [];
  let cur = null;
  for (const b of blocks || []) {
    if (b.src !== "md:code:mermaid") { cur = null; continue; }
    if (!cur) out.push((cur = []));
    cur.push(runsText(b.runs));
  }
  return out.map((l) => l.join("\n"));
}
/** À attendre avant d'exporter ou d'imprimer : dessine les schémas (couleurs claires), charge KaTeX et ses polices. */
async function prepareRendus(notes) {
  notes = notes.filter((n) => n && (n.md || isMdNote(n)));
  rdx.svg.clear();
  rdx.css = "";
  rdx.math = false;
  try {
    if (rdPrefs.mermaid) {
      for (const n of notes) for (const text of rdSchemasOf(n.blocks)) if (!rdx.svg.has(text) && rdx.svg.size < 400) {
        const r = await rdSchema(text, false);
        if (!r.error) rdx.svg.set(text, r);
      }
    }
    if (rdPrefs.math && notes.some((n) => rdHas(n.blocks, "math"))) {
      await rdLoadKatex();
      rdx.math = true;
      await rdFonts(notes);
    }
  } catch (e) { rdWarnOnce(e); }
}
/** Polices de KaTeX utiles à ces notes : prêtes pour l'impression, et recopiées dans la page exportée. */
async function rdFonts(notes) {
  // rendu hors écran : le navigateur charge exactement les polices employées
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;left:-99999px;top:0;visibility:hidden";
  let html = "";
  for (const n of notes) {
    for (const b of n.blocks || []) {
      if (html.length > 3e6) break;
      if (b.src === "md:math") continue;
      for (const r of [...(b.runs || []), ...(b.rows || []).flat(2)]) for (const f of rdFind(r.text || "")) html += rdTex(f.tex, f.display).html || "";
    }
    for (const f of rdMathOf(n.blocks)) html += rdTex(f, true).html || "";
  }
  probe.innerHTML = html;
  document.body.appendChild(probe);
  const used = new Set(["KaTeX_Main"]);
  probe.querySelectorAll(".katex-html span").forEach((s) => { if (s.firstChild && s.firstChild.nodeType === Node.TEXT_NODE) { const c = getComputedStyle(s); used.add(c.fontFamily.split(",")[0].replace(/["']/g, "").trim() + (+c.fontWeight >= 600 ? " bold" : "") + (c.fontStyle === "italic" ? " italic" : "")); } });
  await Promise.race([document.fonts.ready, new Promise((ok) => setTimeout(ok, 4000))]);
  probe.remove();
  const faces = (rdKatexCss.match(/@font-face\s*\{[^}]*\}/g) || []).filter((f) => {
    const fam = (/font-family:\s*["']?([\w-]+)/.exec(f) || [])[1];
    const bold = /font-weight:\s*(700|bold)/.test(f), it = /font-style:\s*italic/.test(f);
    return used.has(fam + (bold ? " bold" : "") + (it ? " italic" : "")) || (fam === "KaTeX_Main" && !bold && !it);
  });
  let css = rdKatexCss.replace(/@font-face\s*\{[^}]*\}/g, "");
  for (const f of faces) {
    const file = (/url\(["']?(fonts\/[\w-]+\.woff2)/.exec(f) || [])[1];
    if (!file) continue;
    try {
      const buf = new Uint8Array(await (await fetch(rdUrl("katex/" + file))).arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode(...buf.subarray(i, i + 8192));
      css += f.replace(/src:[^;}]*/, `src:url(data:font/woff2;base64,${btoa(bin)}) format("woff2")`);
    } catch { /* police absente : police de secours */ }
  }
  rdx.css = css;
}
/** Formules $$ sur plusieurs lignes d'une note. */
function rdMathOf(blocks) {
  const out = [];
  let cur = null;
  for (const b of blocks || []) {
    if (b.src !== "md:math") { cur = null; continue; }
    const t = runsText(b.runs);
    if (cur == null) { cur = t.trimStart().startsWith("$$") ? t.trimStart().slice(2) : null; continue; }
    const k = t.indexOf("$$");
    if (k < 0) cur += "\n" + t; else { out.push(cur + "\n" + t.slice(0, k)); cur = null; }
  }
  return out;
}
/** Styles à ajouter à une page exportée (polices comprises : la page se lit sans Internet). */
const rdExportCss = (html) => (/class="rd-/.test(html) ? RD_EXPORT_CSS : "") + (/class="katex/.test(html) ? rdx.css : "");
/** Corps HTML d'une note : schémas en SVG et formules mises en forme (préparés par prepareRendus). */
function exportRendus(box) {
  const group = (src, end) => {
    for (const first of [...box.querySelectorAll(`[data-src="${src}"]`)]) {
      if (!first.isConnected && !box.contains(first)) continue;
      const els = [first];
      while (els.at(-1).nextElementSibling && els.at(-1).nextElementSibling.getAttribute("data-src") === src && !(end && els.length > 1 && els.at(-1).textContent.includes("$$"))) els.push(els.at(-1).nextElementSibling);
      const text = els.map((x) => x.textContent).join("\n");
      const node = src === "md:math" ? mathNode(text) : schemaNode(text);
      if (!node) continue;
      first.before(node);
      els.forEach((x) => x.remove());
    }
  };
  const schemaNode = (text) => {
    const r = rdx.svg.get(text);
    if (!r) return null;
    const d = document.createElement("div");
    d.className = "rd-svg";
    const s = rdSvgNode(r.svg);
    s.setAttribute("width", Math.round(r.width));
    s.setAttribute("height", Math.round(r.height));
    d.appendChild(s);
    return d;
  };
  const mathNode = (text) => {
    const a = text.indexOf("$$"), b = text.indexOf("$$", a + 2);
    if (a < 0 || b < 0) return null;
    const r = rdTex(text.slice(a + 2, b), true);
    if (r.error) return null;
    const d = document.createElement("div");
    d.className = "rd-math";
    d.innerHTML = r.html;
    d.firstElementChild.setAttribute("role", "math");
    d.firstElementChild.setAttribute("aria-label", text.slice(a + 2, b).trim());
    if (text.slice(b + 2).trim()) d.append(text.slice(b + 2).trim());
    return d;
  };
  if (rdx.svg.size) group("md:code:mermaid", false);
  if (!rdx.math) return;
  group("md:math", true);
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const todo = [];
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.data.includes("$")) continue;
    const p = t.parentElement;
    if (p.closest('a, svg, .katex, pre, code, [style*="onsolas"]') || /^md:(code|front|comment)/.test(p.closest("[data-src]")?.getAttribute("data-src") || "")) continue;
    if (rdFind(t.data).length) todo.push(t);
  }
  for (const t of todo) {
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const f of rdFind(t.data)) {
      const r = rdTex(f.tex, f.display);
      if (r.error) continue;
      frag.append(t.data.slice(pos, f.i));
      const s = document.createElement("span");
      s.className = f.display ? "rd-d" : "rd-f";
      s.innerHTML = r.html;
      s.setAttribute("role", "math");
      s.setAttribute("aria-label", f.tex);
      frag.append(s);
      pos = f.i + f.n;
    }
    frag.append(t.data.slice(pos));
    t.replaceWith(frag);
  }
}

/** Schémas (couleurs du thème demandé) et formules d'une note, prêts à être posés : { svg, math }. `alive()` : encore utile ? */
async function rdReady(n, dark, alive = () => true, max = 50) {
  const r = { svg: new Map(), math: false };
  if (!n.md && !isMdNote(n)) return r;
  try {
    if (rdPrefs.mermaid) for (const text of rdSchemasOf(n.blocks)) if (!r.svg.has(text) && r.svg.size < max) {
      const x = await rdSchema(text, dark);
      if (!alive()) return r;
      if (!x.error) r.svg.set(text, x);
    }
    if (rdPrefs.math && rdHas(n.blocks, "math")) { await rdLoadKatex(); r.math = true; }
  } catch (e) { rdWarnOnce(e); }
  return r;
}
/** Les mêmes remplacements qu'à l'export avec ces rendus-là, sans toucher à un export en cours. */
function rdWith(r, fn) {
  const old = { svg: rdx.svg, math: rdx.math };
  try { rdx.svg = r.svg; rdx.math = r.math; return fn(); } finally { rdx.svg = old.svg; rdx.math = old.math; }
}
/** Copie d'une note affichée à côté de l'éditeur (duo.js) : schémas et formules mis dans `box`. `alive()` : toujours affichée ? */
async function rdStatic(box, n, alive) {
  const r = await rdReady(n, document.documentElement.classList.contains("dark"), alive);
  if (!alive() || (!r.svg.size && !r.math)) return;
  rdWith(r, () => exportRendus(box));
  for (const x of box.querySelectorAll(".rd-math, .rd-d, .rd-f")) {
    const root = x.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [rdKatexSheet];
    root.append(...x.childNodes);
  }
}

/* ---------- barre d'outils, palette, aide, réglages ---------- */
{
  const g = document.createElement("div");
  g.className = "group only-md";
  g.innerHTML = `<button class="tb" id="btnSchema" aria-haspopup="menu" data-tip="Insérer un schéma : organigramme, planning, carte mentale…"><i data-icon="diagram"></i></button><button class="tb" id="btnFormula" data-tip="Insérer une formule mathématique"><i data-icon="sigma"></i></button>`;
  $("btnImage").closest(".group").after(g);
  injectIcons(g);
  $("btnSchema").addEventListener("click", () => {
    if (menuEl && menuAnchor === $("btnSchema")) { closeMenu(); return; }
    if (rdCanInsert()) openMenu(rdModelMenu(rdInsertSchema), $("btnSchema"), "left");
  });
  $("btnFormula").addEventListener("click", rdInsertFormula);
}
BUILTIN_COMMANDS.push(
  ["formule", "Insérer une formule (LaTeX)…", () => rdInsertFormula()],
  ...RD_MODELS.map(([label, text], i) => ["schema-" + i, `Insérer un schéma : ${label}`, () => rdInsertSchema(typeof text === "function" ? text() : text)]),
  ["rendus", "Afficher / masquer les schémas et les formules", () => { const on = !(rdPrefs.math && rdPrefs.mermaid); rdSetPref("math", on); rdSetPref("mermaid", on); toast(on ? "Schémas et formules affichés" : "Schémas et formules affichés en texte", "ok"); }],
);
SHORTCUTS.push(["$$ puis Entrée", "Formule sur plusieurs lignes (Markdown)"], ["```mermaid puis Entrée", "Schéma (Markdown)"]);
GS_SETTINGS.push(["look", "Afficher les formules", "latex katex maths mathématiques équation dollar"], ["look", "Afficher les schémas", "mermaid diagramme organigramme gantt camembert carte mentale"]);

function rdSettings(d) {
  const panel = d.querySelector('[data-panel="look"]');
  if (!panel || panel.querySelector("#sRendus")) return;
  const box = document.createElement("div");
  box.id = "sRendus";
  const sw = (k) => `<button class="switch" role="switch" data-rendu="${k}"><span class="knob"></span></button>`;
  box.innerHTML = `<h4>${svg("sigma")} Schémas et formules (Markdown)</h4>
    <div class="s-row"><div><b>Afficher les formules</b><small>$…$ et $$…$$ s'affichent comme de vraies formules. Clique sur une formule pour la modifier.</small></div>${sw("math")}</div>
    <div class="s-row"><div><b>Afficher les schémas</b><small>Les blocs \`\`\`mermaid s'affichent en schéma (organigramme, planning, carte mentale…). Sans Internet, le fichier ne change pas.</small></div>${sw("mermaid")}</div>`;
  const preview = panel.querySelector("#sFocus") || panel.querySelector(".s-preview");
  if (preview) preview.after(box); else panel.appendChild(box);
  const render = () => box.querySelectorAll("[data-rendu]").forEach((b) => { const on = !!rdPrefs[b.dataset.rendu]; b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
  box.addEventListener("click", (e) => { const b = e.target.closest("[data-rendu]"); if (b) { rdSetPref(b.dataset.rendu, !rdPrefs[b.dataset.rendu]); render(); } });
  render();
}
const rdBaseOpenSettings = openSettings;
openSettings = function (...args) {
  const r = rdBaseOpenSettings.apply(this, args);
  if (settingsPanel && settingsPanel.dialog) rdSettings(settingsPanel.dialog);
  return r;
};
