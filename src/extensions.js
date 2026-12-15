"use strict";

/* ================== Extensions (un peu comme VS Code) ==================
   Une extension est un dossier (manifest.json + extension.js) rangé dans le dossier
   « extensions » de Notes. Son code reçoit un objet `notes` : commandes (palette
   Ctrl+Maj+P, raccourcis), modèles de projet, extraits de code, outils à télécharger,
   barre d'état, boutons, réglages, évènements, accès à la note ouverte, au projet et
   aux fichiers. Le guide complet est dans src-tauri/extensions/GUIDE.md.

   Cycle de vie : tout ce qu'une extension enregistre est noté ; la désactiver (ou la
   désinstaller, la mettre à jour, la recharger) appelle sa fonction `deactivate`
   facultative puis annule tout, sans redémarrer Notes. Ses erreurs sont attrapées
   et affichées (message + ligne) dans Paramètres › Extensions : elle ne casse jamais Notes.
   Les extensions ont les mêmes droits que Notes : à n'installer que si on a confiance. */

const exts = {
  /** Extensions installées (renvoyées par le Rust). */
  list: [],
  /** Catalogue des extensions officielles livrées avec Notes. */
  catalog: [],
  dir: "",
  loaded: false,
  /** Commandes des extensions : id complet -> { id, title, run, from, extId, key } */
  commands: new Map(),
  /** Modèles de projet ajoutés par les extensions (lus par projet.js). */
  templates: [],
  /** Évènements : nom -> [{ ext, fn }] */
  listeners: { open: [], save: [], project: [], change: [], settings: [] },
  /** Erreurs : id -> { message, line, col, where } */
  errors: new Map(),
  /** Extensions lancées : id -> exécution (voir extActivate). */
  rt: new Map(),
  /** Réglages et données : id -> { settings: {}, storage: {} } */
  data: {},
  /** Raccourcis clavier : « ctrl+alt+p » -> id de commande */
  keys: new Map(),
  /** Page affichée dans Paramètres › Extensions. */
  view: { page: "list", id: null, q: "" },
  guide: null,
  /** Extensions officielles pas encore installées. */
  get available() { return this.catalog.filter((c) => !this.list.some((e) => e.id === c.id)); },
};

/* ---------- petits outils ---------- */
const EXT_PARAMS = ["notes", "setTimeout", "setInterval", "clearTimeout", "clearInterval"];
const ExtAsyncFunction = (async () => {}).constructor;
const extSrcName = (id) => `extension-${id}.js`;
const extWrap = (id, code) => `"use strict";\n${code}\n;return typeof deactivate === "function" ? deactivate : undefined;\n//# sourceURL=${extSrcName(id)}`;
const extEscRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const extSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const extIsOff = (id) => (state.settings.extensionsOff || []).includes(id);
const extSep = (p) => (String(p).includes("\\") ? "\\" : "/");
const extJoin = (dir, rel) => dir + extSep(dir) + String(rel).replace(/[\\/]+/g, extSep(dir));
const extPlural = (n, one, many = one + "s") => `${n} ${n > 1 ? many : one}`;
/** Attend le démarrage des extensions, sans bloquer Notes plus d'une seconde et demie. */
const extSettle = () => Promise.race([Promise.all([...exts.rt.values()].map((rt) => rt.ready)), extSleep(1500)]);

/** Lignes ajoutées avant le code de l'extension (pour donner le bon numéro de ligne). */
const EXT_LINE_SHIFT = (() => {
  try { new Function(...EXT_PARAMS, extWrap("calibrage", "throw new Error('x')"))(); } catch (e) {
    const m = String(e.stack || "").match(/extension-calibrage\.js:(\d+):/);
    if (m) return +m[1] - 1;
  }
  return 3;
})();

/** Icônes en plus de celles de Notes (barre d'état, boutons des extensions). */
const EXT_ICONS = {
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M10 2h4M12 2v3"/>',
  chart: '<path d="M3 3v18h18"/><path d="M8 17v-5M13 17V8M18 17v-9"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  arrowLeft: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5v14Z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z"/>',
  type: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>',
  flag: '<path d="M4 22V4a1 1 0 0 1 1-1h11l-2 4 2 4H5"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  coffee: '<path d="M17 8h1a4 4 0 0 1 0 8h-1M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4ZM6 2v2M10 2v2M14 2v2"/>',
};
const extSvg = (name) => (ICONS[name] ? svg(name) : EXT_ICONS[name] ? `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${EXT_ICONS[name]}</svg>` : "");
/** Icône d'une extension : son image, sinon ses initiales sur une couleur tirée de son nom. */
function extIconHtml(e, cls = "") {
  if (e.icon && /^data:image\//.test(e.icon)) return `<div class="ext-ic ${cls}"><img src="${esc(e.icon)}" alt=""></div>`;
  let h = 0;
  for (const c of e.id || e.name || "?") h = (h * 31 + c.charCodeAt(0)) % 360;
  const letters = (e.name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return `<div class="ext-ic mono ${cls}" style="--h:${h}">${esc(letters || "?")}</div>`;
}

/* ---------- erreurs (isolées : une extension ne casse jamais Notes) ---------- */
let extToastAt = new Map();
function extReport(ext, e, where = "", forcedLine = null) {
  const message = e && e.message ? e.message : String(e);
  let line = forcedLine, col = null;
  const m = String((e && e.stack) || "").match(new RegExp(extEscRe(extSrcName(ext.id)) + ":(\\d+):(\\d+)"));
  if (line == null && m) { line = Math.max(1, +m[1] - EXT_LINE_SHIFT); col = +m[2]; }
  exts.errors.set(ext.id, { message, line, col, where, name: (e && e.name) || "Error" });
  console.warn(`[extension ${ext.id}] ${where ? where + " : " : ""}${message}${line ? ` (ligne ${line})` : ""}`, e);
  const last = extToastAt.get(ext.id) || 0;
  if (Date.now() - last > 8000) {
    extToastAt.set(ext.id, Date.now());
    toast(`Extension « ${ext.name} » : ${message}${line ? ` (ligne ${line})` : ""}`, "error", { label: "Voir", fn: () => extShowDetails(ext.id) });
  }
  renderExtensions();
}

/** Ligne d'une erreur de syntaxe : le code est relu (sans être lancé) par le navigateur. */
function extSyntaxLine(ext) {
  let line = null;
  const onErr = (ev) => { line = ev.lineno; ev.preventDefault(); };
  window.addEventListener("error", onErr);
  try {
    const s = document.createElement("script");
    s.textContent = `(async function () { "use strict";\n${ext.code}\n});\n//# sourceURL=${extSrcName(ext.id)}`;
    document.head.appendChild(s);
    s.remove();
  } finally { window.removeEventListener("error", onErr); }
  return line ? Math.max(1, line - 1) : null;
}

/** Erreurs non attrapées venant du code d'une extension (minuteries, clics…). */
function extFromStack(stack) {
  const m = String(stack || "").match(/extension-(.+?)\.js:\d+:\d+/);
  return m ? exts.list.find((x) => x.id === m[1]) : null;
}
window.addEventListener("error", (ev) => {
  const ext = ev.error && extFromStack(ev.error.stack);
  if (ext) { ev.preventDefault(); extReport(ext, ev.error, "erreur non attrapée"); }
});
window.addEventListener("unhandledrejection", (ev) => {
  const ext = ev.reason && extFromStack(ev.reason.stack);
  if (ext) { ev.preventDefault(); extReport(ext, ev.reason, "promesse rejetée"); }
});

/* ---------- exécution d'une extension ---------- */
/** Enregistre une action à annuler quand l'extension s'arrête ; renvoie { dispose() }. */
function extTrack(rt, undo) {
  let done = false;
  const d = () => {
    if (done) return;
    done = true;
    const i = rt.disposers.indexOf(d);
    if (i >= 0) rt.disposers.splice(i, 1);
    try { undo(); } catch (e) { console.warn(e); }
  };
  rt.disposers.push(d);
  return Object.freeze({ dispose: d });
}
const EXT_NOOP = Object.freeze({ dispose() {} });

/** Appelle une fonction de l'extension en attrapant ses erreurs (même asynchrones). */
function extGuard(rt, fn, where) {
  return (...args) => {
    if (!rt.active) return undefined;
    try {
      const r = fn(...args);
      if (r && typeof r.then === "function") return r.then(undefined, (e) => { extReport(rt.ext, e, where); return undefined; });
      return r;
    } catch (e) {
      extReport(rt.ext, e, where);
      return undefined;
    }
  };
}

/** setTimeout / setInterval suivis : arrêtés avec l'extension, erreurs attrapées. */
function extTimers(rt) {
  const make = (native, repeat) => (fn, ms, ...args) => {
    if (typeof fn !== "function") throw new Error(`${repeat ? "setInterval" : "setTimeout"} : il faut une fonction.`);
    if (!rt.active) return 0;
    const g = extGuard(rt, fn, repeat ? "setInterval" : "setTimeout");
    const id = native(() => { if (!repeat) rt.timers.delete(id); g(...args); }, ms);
    rt.timers.add(id);
    return id;
  };
  const clear = (id) => { rt.timers.delete(id); clearTimeout(id); clearInterval(id); };
  return [make(setTimeout, false), make(setInterval, true), clear, clear];
}

function extData(id) {
  const d = exts.data[id] || (exts.data[id] = {});
  if (!d.settings || typeof d.settings !== "object") d.settings = {};
  if (!d.storage || typeof d.storage !== "object") d.storage = {};
  return d;
}
const extSaveTimers = new Map();
/** Enregistre les réglages et données d'une extension (dans le dossier des extensions). */
function extSaveData(id, now = false) {
  clearTimeout(extSaveTimers.get(id));
  const go = () => {
    extSaveTimers.delete(id);
    invoke("ext_data_set", { id, data: extData(id) }).catch((e) => toast(String(e), "error"));
  };
  if (now) go(); else extSaveTimers.set(id, setTimeout(go, 200));
}

/* ---------- réglages déclarés dans le manifeste (contributes.settings) ---------- */
function extSettingDecl(ext, key) { return (ext.settings || []).find((s) => s.id === key) || null; }
function extCoerce(decl, v) {
  if (!decl) return v;
  switch (decl.type) {
    case "boolean": return typeof v === "boolean" ? v : undefined;
    case "number": {
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v.replace(",", ".")) : NaN;
      if (!Number.isFinite(n)) return undefined;
      return Math.min(decl.max ?? Infinity, Math.max(decl.min ?? -Infinity, n));
    }
    case "choice": return (decl.options || []).some((o) => o.value === String(v)) ? String(v) : undefined;
    default: return typeof v === "string" ? v : v == null ? undefined : String(v);
  }
}
function extGetSetting(ext, key) {
  const decl = extSettingDecl(ext, key);
  const v = extData(ext.id).settings[key];
  if (!decl) return v;
  const c = extCoerce(decl, v);
  return c === undefined ? decl.default : c;
}
function extSetSetting(ext, key, value) {
  const decl = extSettingDecl(ext, key);
  const st = extData(ext.id).settings;
  const v = value === undefined ? undefined : extCoerce(decl, value);
  if (value !== undefined && v === undefined) throw new Error(`settings.set : valeur invalide pour « ${key} ».`);
  const before = extGetSetting(ext, key);
  if (v === undefined) delete st[key]; else st[key] = v;
  extSaveData(ext.id, true);
  const after = extGetSetting(ext, key);
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    for (const l of exts.listeners.settings) if (l.ext.id === ext.id) setTimeout(() => l.fn(key, after), 0);
  }
}

/* ---------- raccourcis clavier ---------- */
const EXT_RESERVED_KEYS = new Set(["ctrl+n", "ctrl+o", "ctrl+s", "ctrl+b", "ctrl+i", "ctrl+u", "ctrl+k", "ctrl+f", "ctrl+h", "ctrl+g", "ctrl+d",
  "ctrl+/", "ctrl+,", "ctrl+z", "ctrl+y", "ctrl+shift+z", "ctrl+c", "ctrl+v", "ctrl+x", "ctrl+a", "ctrl+p", "ctrl+w", "ctrl+r", "ctrl+t", "ctrl+q",
  "ctrl+shift+p", "ctrl+shift+f", "ctrl+ ", "ctrl+space", "f5", "f6", "shift+f5", "shift+f6", "f2", "f12", "ctrl+shift+i", "alt+arrowup", "alt+arrowdown", "alt+f4"]);
const EXT_KEY_NAMES = { espace: "space", " ": "space", echap: "escape", esc: "escape", entree: "enter", "entrée": "enter", haut: "arrowup", bas: "arrowdown", gauche: "arrowleft", droite: "arrowright", up: "arrowup", down: "arrowdown", left: "arrowleft", right: "arrowright", suppr: "delete", del: "delete" };
/** « Ctrl+Alt+P » -> « ctrl+alt+p » (null si invalide). */
function extNormKey(k) {
  const parts = String(k || "").toLowerCase().split("+").map((p) => p.trim());
  if (parts.some((p) => !p) && !String(k).endsWith("++")) return null;
  const mods = new Set();
  let key = null;
  for (const p of parts) {
    if (["ctrl", "control", "ctl", "cmd", "meta"].includes(p)) mods.add("ctrl");
    else if (["alt", "option"].includes(p)) mods.add("alt");
    else if (["shift", "maj"].includes(p)) mods.add("shift");
    else if (key) return null;
    else key = EXT_KEY_NAMES[p] || p;
  }
  if (!key) return null;
  return [...["ctrl", "alt", "shift"].filter((m) => mods.has(m)), key].join("+");
}
function extEventKey(e) {
  if (["Control", "Alt", "Shift", "Meta", "AltGraph"].includes(e.key)) return null;
  let key = e.key === " " ? "space" : e.key.toLowerCase();
  return [e.ctrlKey || e.metaKey ? "ctrl" : "", e.altKey ? "alt" : "", e.shiftKey ? "shift" : "", key].filter(Boolean).join("+");
}
const extKeyLabel = (k) => k.split("+").map((p) => ({ ctrl: "Ctrl", alt: "Alt", shift: "Maj", space: "Espace", arrowup: "↑", arrowdown: "↓", arrowleft: "←", arrowright: "→", escape: "Échap", enter: "Entrée", delete: "Suppr", pageup: "Pg préc", pagedown: "Pg suiv" })[p] || (p.length === 1 ? p.toUpperCase() : p.toUpperCase())).join("+");
const extKbd = (k) => (k ? `<kbd class="ext-kbd">${esc(extKeyLabel(k))}</kbd>` : "");

/* ---------- barre d'état et boutons ---------- */
function extBar() {
  let b = document.getElementById("extStatus");
  if (!b) {
    b = document.createElement("div");
    b.id = "extStatus";
    b.className = "ext-statusbar";
    const host = document.querySelector(".topbar .status") || document.querySelector(".topbar");
    if (host) host.appendChild(b);
  }
  return b;
}

/* ---------- fenêtre transparente : notes.window ----------
   La transparence vient du CSS (fin de style.css) : la classe `notes-translucide` sur <html>
   et la variable `--notes-opacite` rendent les grands fonds en partie transparents, en gardant
   les couleurs du thème. La fenêtre de Tauri est créée transparente (tauri.conf.json) : tant que
   rien n'est demandé, le fond opaque du thème la couvre entièrement.
   Sous Windows, un effet (Mica, Acrylique, Flou) peut être mis derrière (commande `window_effect`).
   Un seul réglage pour toute la fenêtre : la dernière extension qui le change en devient
   « propriétaire » ; quand elle s'arrête, la fenêtre redevient opaque et sans effet. */
const EXT_WIN_EFFECTS = ["none", "mica", "acrylic", "blur"];
const EXT_WIN_MIN = 0.3;
const extWin = {
  owner: null,
  opacity: 1,
  effect: "none",
  /** Effet réellement appliqué par le Rust (« effet:thème »). */
  sent: "none:",
  /** Envois au Rust, un par un, dans l'ordre. */
  queue: Promise.resolve(),
  observer: null,
};
const extWinEffectsSupported = /Windows/i.test(navigator.userAgent);

function extWinPaint() {
  const root = document.documentElement;
  const on = extWin.opacity < 1;
  root.classList.toggle("notes-translucide", on);
  if (on) root.style.setProperty("--notes-opacite", String(extWin.opacity));
  else root.style.removeProperty("--notes-opacite");
}

/** Envoie l'effet voulu au Rust (s'il a changé). Mica suit le thème clair / sombre de Notes. */
function extWinSendEffect() {
  const run = async () => {
    const effect = extWin.effect;
    const dark = document.documentElement.classList.contains("dark");
    const key = `${effect}:${effect === "mica" ? dark : ""}`;
    if (key === extWin.sent) return;
    try {
      await invoke("window_effect", { effect, dark });
      extWin.sent = key;
    } catch (e) {
      // l'effet précédent a été retiré : il n'y en a plus
      extWin.sent = "none:";
      if (extWin.effect === effect) extWin.effect = "none";
      throw new Error(String((e && e.message) || e));
    }
  };
  const p = extWin.queue.then(run, run);
  extWin.queue = p.catch(() => {});
  if (!extWin.observer) {
    // passage clair <-> sombre : Mica change de teinte
    extWin.observer = new MutationObserver(() => { if (extWin.effect === "mica") extWinSendEffect().catch(() => {}); });
    extWin.observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  }
  return p;
}

/** Fenêtre opaque et sans effet. */
function extWinReset() {
  extWin.owner = null;
  extWin.opacity = 1;
  extWin.effect = "none";
  extWinPaint();
  return extWinSendEffect().catch((e) => console.warn(e));
}

/** `notes.window` pour une extension. */
function extWindowApi(rt, alive) {
  const ext = rt.ext;
  let tracked = false;
  /** L'extension devient propriétaire : à son arrêt, la fenêtre est remise comme avant. */
  const own = () => {
    extWin.owner = ext.id;
    if (tracked) return;
    tracked = true;
    extTrack(rt, () => { if (extWin.owner === ext.id) extWinReset(); });
  };
  const win = {
    /** true sous Windows (Mica, Acrylique, Flou possibles). */
    effectsSupported: extWinEffectsSupported,
    effects: Object.freeze([...EXT_WIN_EFFECTS]),
    /** Opacité des fonds : de 0.3 (très transparent) à 1 (opaque). 85 = 85 %. */
    setOpacity(value) {
      let v = Number(value);
      if (!Number.isFinite(v)) throw new Error("window.setOpacity : il faut un nombre entre 0.3 et 1 (ou un pourcentage).");
      if (v > 1) v /= 100;
      v = Math.round(Math.min(1, Math.max(EXT_WIN_MIN, v)) * 1000) / 1000;
      if (!alive()) return extWin.opacity;
      own();
      extWin.opacity = v;
      extWinPaint();
      return v;
    },
    getOpacity: () => extWin.opacity,
    /** Effet de fond sous Windows : "none", "mica", "acrylic" ou "blur". Renvoie une promesse. */
    async setEffect(name) {
      const effect = String(name || "none").toLowerCase();
      if (!EXT_WIN_EFFECTS.includes(effect)) throw new Error(`window.setEffect : effet inconnu « ${name} » (${EXT_WIN_EFFECTS.join(", ")}).`);
      if (!alive()) return;
      if (effect !== "none" && !extWinEffectsSupported) throw new Error("Les effets de fenêtre (Mica, Acrylique, Flou) n'existent que sous Windows.");
      own();
      extWin.effect = effect;
      await extWinSendEffect();
    },
    getEffect: () => extWin.effect,
    /** Tout remettre comme avant : fenêtre opaque, sans effet. */
    async reset() {
      if (!alive()) return;
      own();
      await extWinReset();
    },
    /** La fenêtre de Notes est-elle au premier plan ? */
    focused: () => document.hasFocus(),
    /** Appelle `fn(auPremierPlan)` quand Notes passe au premier plan ou à l'arrière-plan. */
    onFocusChange(fn) {
      if (typeof fn !== "function") throw new Error("window.onFocusChange : il faut une fonction.");
      if (!alive()) return EXT_NOOP;
      const g = extGuard(rt, fn, "window.onFocusChange");
      let last = document.hasFocus();
      const check = () => setTimeout(() => {
        const now = document.hasFocus();
        if (now !== last) { last = now; g(now); }
      }, 0);
      window.addEventListener("focus", check);
      window.addEventListener("blur", check);
      return extTrack(rt, () => { window.removeEventListener("focus", check); window.removeEventListener("blur", check); });
    },
  };
  return Object.freeze(win);
}

/* ---------- thèmes : couleurs de l'interface (notes.themes) ----------
   Un thème = des valeurs pour les variables CSS de couleur de style.css, pour le mode sombre
   (dark: true) ou pour le mode clair (dark: false). Notes garde un thème par mode : le bouton
   soleil / lune passe toujours de l'un à l'autre. Les valeurs vont dans une seule feuille
   <style id="notesTheme"> qui ne fait que redéfinir ces variables (aucun fond codé en dur) :
   ce qui s'appuie sur ces variables (la transparence de la fenêtre, par exemple) suit le thème.
   La couleur d'accent choisie dans Paramètres › Apparence passe devant celle du thème. */
const THEME_VARS = Object.freeze(["--bg", "--side", "--surface", "--surface-2", "--surface-3", "--line", "--line-2",
  "--text", "--muted", "--faint", "--accent", "--accent-ink", "--accent-soft", "--accent-text", "--danger", "--danger-soft",
  "--ok", "--shadow", "--sel", "--tip-bg", "--tip-ink", "--code-bg",
  "--t-kw", "--t-str", "--t-num", "--t-com", "--t-fn", "--t-type", "--t-lit", "--t-op", "--t-punc", "--t-tag", "--t-attr",
  "--t-key", "--t-meta", "--t-var", "--t-head", "--t-bi", "--t-err", "--t-warn"]);
const extThemes = {
  /** Thèmes enregistrés : id complet -> { id, name, description, dark, vars, from, extId } */
  reg: new Map(),
  /** Thème appliqué pour chaque mode : { id, by } (by = extension qui l'a appliqué) ou null (thème de Notes). */
  on: { dark: null, light: null },
  /** Fonctions prévenues d'un changement de thème ou de mode : [{ ext, fn }] */
  listeners: [],
  css: "",
  told: "",
};
const themeMode = () => (state.settings.dark === false ? "light" : "dark");
/** Vérifie les variables d'un thème : seulement celles de Notes, valeurs sans « ; { } » ni image. */
function themeVars(vars, where) {
  if (!vars || typeof vars !== "object") throw new Error(`${where} : « vars » doit être un objet { "--bg": "#…", … }.`);
  const out = {};
  for (const [k, v] of Object.entries(vars)) {
    if (!THEME_VARS.includes(k)) throw new Error(`${where} : variable inconnue « ${k} » (la liste est dans le guide, ou notes.themes.variables).`);
    const s = String(v ?? "").trim();
    if (!s || s.length > 300 || /[;{}<>\\]|\/\*|url\s*\(|image|expression\s*\(/i.test(s)) throw new Error(`${where} : valeur invalide pour ${k} (une couleur est attendue).`);
    out[k] = s;
  }
  return out;
}
/** Feuille de style des thèmes appliqués (vide = thèmes de Notes). */
function themeCss() {
  return ["dark", "light"].map((mode) => {
    const on = extThemes.on[mode];
    const t = on && extThemes.reg.get(on.id);
    if (!t || t.dark !== (mode === "dark")) return "";
    const lines = Object.entries(t.vars).map(([k, v]) => `  ${k}: ${v};`).join("\n");
    // :root.dark est plus précis que html.dark (style.css) : le thème passe devant
    return `/* ${t.name} (${t.from}) */\n:root.${mode} {\n${lines}\n}\n`;
  }).join("");
}
/** Écrit la feuille des thèmes (avec un fondu) et prévient les extensions. */
function themeRefresh(animate = true) {
  const css = themeCss();
  if (css !== extThemes.css) {
    extThemes.css = css;
    const html = document.documentElement;
    // pas de fondu au démarrage (la fenêtre s'affiche directement avec le bon thème)
    if (animate && exts.loaded) {
      html.classList.add("theming");
      clearTimeout(themeRefresh.t);
      themeRefresh.t = setTimeout(() => html.classList.remove("theming"), 380);
    }
    let st = document.getElementById("notesTheme");
    if (!st) {
      st = document.createElement("style");
      st.id = "notesTheme";
      document.head.appendChild(st);
    }
    st.textContent = css;
  }
  themeTell();
}
/** Mode sombre / clair de Notes (comme le bouton soleil / lune). */
function themeSetDark(dark) {
  if (state.settings.dark === dark) return;
  state.settings.dark = dark;
  applyTheme(true);
  saveSettings();
}
function themeInfo() {
  const mode = themeMode();
  const on = extThemes.on[mode];
  const t = on && extThemes.reg.get(on.id);
  return { dark: mode === "dark", id: t ? t.id : null, name: t ? t.name : null };
}
/** Prévient (une fois par changement) les fonctions de notes.themes.onChange et la page (évènement « notes-theme »). */
function themeTell() {
  const info = themeInfo();
  const key = `${info.dark}|${info.id}|${extThemes.css.length}`;
  if (key === extThemes.told) return;
  extThemes.told = key;
  try { window.dispatchEvent(new CustomEvent("notes-theme", { detail: info })); } catch { /* ignoré */ }
  for (const l of [...extThemes.listeners]) setTimeout(() => l.fn({ ...info }), 0);
}
// le bouton soleil / lune change la classe de <html> : on prévient aussi
new MutationObserver(() => themeTell()).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

/* ---------- panneaux latéraux (à droite de l'éditeur) ---------- */
/* Un seul panneau visible à la fois (comme la barre latérale secondaire de VS Code) ;
   largeur réglable en tirant le bord gauche, retrouvée au prochain lancement. */
const extPanels = { list: [], shown: null };
const EXT_PANEL_W = "notes.panneau.largeur";
const extPanelClamp = (w) => Math.round(Math.max(260, Math.min(w, 900, window.innerWidth - 790)));
function extPanelHost() {
  let h = document.getElementById("sidePanel");
  if (h) return h;
  h = document.createElement("aside");
  h.id = "sidePanel";
  h.className = "side-panel";
  h.hidden = true;
  h.innerHTML = `<div class="side-panel-grip" data-tip="Glisser pour changer la largeur"></div>
    <header class="side-panel-head"><span class="side-panel-ic"></span><span class="side-panel-title"></span>
    <button type="button" class="mini-btn side-panel-close" data-tip="Fermer le panneau">${svg("x")}</button></header>
    <div class="side-panel-bodies"></div>`;
  h.style.setProperty("--side-panel-w", extPanelClamp(+localStorage.getItem(EXT_PANEL_W) || 380) + "px");
  h.querySelector(".side-panel-close").addEventListener("click", () => extPanels.shown && extPanels.shown.hide());
  const grip = h.querySelector(".side-panel-grip");
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, w0 = h.getBoundingClientRect().width;
    grip.setPointerCapture(e.pointerId);
    h.classList.add("resizing");
    const move = (ev) => h.style.setProperty("--side-panel-w", extPanelClamp(w0 + x0 - ev.clientX) + "px");
    const up = () => {
      grip.removeEventListener("pointermove", move);
      h.classList.remove("resizing");
      localStorage.setItem(EXT_PANEL_W, String(Math.round(h.getBoundingClientRect().width)));
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up, { once: true });
    grip.addEventListener("pointercancel", up, { once: true });
  });
  grip.addEventListener("dblclick", () => { h.style.setProperty("--side-panel-w", "380px"); localStorage.removeItem(EXT_PANEL_W); });
  (document.querySelector(".app") || document.body).appendChild(h);
  return h;
}
/** Affiche le panneau `p` (ou rien si `p` est null). */
function extPanelShow(p) {
  const h = extPanelHost();
  const prev = extPanels.shown;
  extPanels.shown = p;
  for (const x of extPanels.list) {
    x.body.hidden = x !== p;
    x.button?.classList.toggle("on", x === p);
  }
  h.hidden = !p;
  document.querySelector(".app")?.classList.toggle("with-panel", !!p);
  if (p) {
    h.querySelector(".side-panel-ic").innerHTML = extSvg(p.icon) || extSvg("puzzle");
    h.querySelector(".side-panel-title").textContent = p.title;
    h.setAttribute("aria-label", p.title);
  }
  if (prev && prev !== p) prev.hidden();
  if (p && prev !== p) p.shown();
}

/* ---------- l'objet `notes` donné à une extension ---------- */
function makeApi(rt) {
  const ext = rt.ext;
  const alive = () => rt.active;
  const fnOk = (f, where) => { if (typeof f !== "function") throw new Error(`${where} : il faut une fonction.`); };
  const cur = () => active();
  const codeTa = () => el.codeHost.querySelector("textarea");
  const changed = () => { markDirty(); extTyping(); };

  const commands = {
    register(id, title, run, opts = {}) {
      if (id && typeof id === "object") ({ id, title, run, ...opts } = id);
      if (!id || !/^[\w.-]+$/.test(String(id))) throw new Error("commands.register : identifiant invalide (lettres, chiffres, - _ .).");
      if (!title) throw new Error("commands.register : il faut un titre.");
      fnOk(run, "commands.register");
      if (!alive()) return EXT_NOOP;
      const full = `${ext.id}.${id}`;
      rt.cmdDisposers.get(full)?.dispose();
      let key = null;
      if (opts.key) {
        const k = extNormKey(opts.key);
        if (!k) rt.warnings.push(`Raccourci « ${opts.key} » illisible (ex. : Ctrl+Alt+P).`);
        else if (EXT_RESERVED_KEYS.has(k)) rt.warnings.push(`Raccourci ${extKeyLabel(k)} déjà utilisé par Notes : ignoré.`);
        else if (!/^(ctrl|alt)\+|^f([1-9]|1[0-2])$|^(ctrl|alt|shift)\+.*f([1-9]|1[0-2])$/.test(k)) rt.warnings.push(`Raccourci ${extKeyLabel(k)} ignoré : il faut Ctrl ou Alt (ou une touche F1…F12).`);
        else if (exts.keys.has(k)) rt.warnings.push(`Raccourci ${extKeyLabel(k)} déjà pris par une autre extension : ignoré.`);
        else key = k;
      }
      const cmd = { id: full, title: String(title), run: extGuard(rt, run, `commande « ${title} »`), from: ext.name, extId: ext.id, key };
      exts.commands.set(full, cmd);
      if (key) exts.keys.set(key, full);
      const d = extTrack(rt, () => {
        if (exts.commands.get(full) === cmd) exts.commands.delete(full);
        if (key && exts.keys.get(key) === full) exts.keys.delete(key);
        rt.cmdDisposers.delete(full);
      });
      rt.cmdDisposers.set(full, d);
      return d;
    },
    run: (id) => runCommand(exts.commands.has(`${ext.id}.${id}`) ? `${ext.id}.${id}` : id),
    list: () => allCommands().map((c) => ({ id: c.id, title: c.title })),
  };

  const snippets = {
    add(lang, map) {
      if (!lang || !map || typeof map !== "object") throw new Error("snippets.add(langage, { nom: \"texte\" })");
      if (!alive()) return EXT_NOOP;
      const all = NotesCode.SNIPPETS;
      const id = all[lang] ? lang : (NotesCode.LANGS[lang] ? lang : NotesCode.byExt(lang).id);
      if (!id || id === "text") throw new Error(`snippets.add : langage inconnu « ${lang} » (python, js, html, css, java…).`);
      const target = all[id] || (all[id] = {});
      const prev = [];
      for (const [k, v] of Object.entries(map)) {
        prev.push([k, Object.prototype.hasOwnProperty.call(target, k), target[k], String(v)]);
        target[k] = String(v);
        rt.snippets.push({ lang: id, name: k });
      }
      return extTrack(rt, () => {
        for (const [k, had, old, mine] of prev) {
          if (target[k] !== mine) continue;
          if (had) target[k] = old; else delete target[k];
        }
        rt.snippets = rt.snippets.filter((s) => !(s.lang === id && prev.some((p) => p[0] === s.name)));
      });
    },
  };

  const templates = {
    add(t) {
      if (!t || !t.id || !t.name || typeof t.files !== "function") throw new Error("templates.add : id, name et files(v) sont obligatoires.");
      if (!alive()) return EXT_NOOP;
      const wrapFn = (f, where, fallback) => (typeof f !== "function" ? f : (...a) => {
        try { return f(...a); } catch (e) { extReport(ext, e, where); if (fallback === "throw") throw e; return fallback; }
      });
      const fields = (t.fields || []).map((f) => ({ ...f, default: wrapFn(f.default, `modèle « ${t.name} »`, "") }));
      const tpl = { ...t, fields, files: wrapFn(t.files, `modèle « ${t.name} »`, "throw"), open: wrapFn(t.open, `modèle « ${t.name} »`, null), id: `${ext.id}.${t.id}`, from: ext.name, extId: ext.id, ext };
      exts.templates.push(tpl);
      return extTrack(rt, () => { const i = exts.templates.indexOf(tpl); if (i >= 0) exts.templates.splice(i, 1); });
    },
  };

  const tools = {
    add(t) {
      if (!t || !t.id || !t.url || !t.bin) throw new Error("tools.add : id, url et bin sont obligatoires.");
      if (!/^https:\/\//.test(t.url)) throw new Error("tools.add : l'adresse (url) doit commencer par https://");
      if (!alive()) return EXT_NOOP;
      const tool = { ...t, name: t.name || t.id, from: ext.name, extId: ext.id };
      extTools.set(t.id, tool);
      return extTrack(rt, () => { if (extTools.get(t.id) === tool) extTools.delete(t.id); });
    },
  };

  const editor = {
    note() {
      const n = cur();
      return n ? { id: n.id, title: n.title, path: n.path || null, ext: noteExt(n), code: isPlainNote(n), markdown: isMdNote(n) } : null;
    },
    getText() {
      const n = cur();
      if (!n) return "";
      if (isPlainNote(n)) return code.getText();
      return domToBlocks(el.editor).map((b) => (b.kind === "table" ? (b.rows || []).map((r) => r.map((c) => c.map((x) => x.text).join("")).join("\t")).join("\n") : (b.runs || []).map((r) => r.text).join(""))).join("\n").replace(/​/g, "");
    },
    setText(text) {
      const n = cur();
      if (!n || !isPlainNote(n)) throw new Error("editor.setText : seulement pour les fichiers de code et de texte brut.");
      code.setText(String(text));
      changed();
    },
    getSelection() {
      const n = cur();
      if (!n) return "";
      if (isPlainNote(n)) { const ta = codeTa(); return ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : ""; }
      const sel = window.getSelection();
      return sel && sel.rangeCount && el.editor.contains(sel.anchorNode) ? sel.toString() : "";
    },
    insert(text) {
      const n = cur();
      if (!n) return;
      if (n.readonly) throw new Error("editor.insert : cette note est en lecture seule.");
      if (isPlainNote(n)) code.insert(String(text));
      else {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount || !el.editor.contains(sel.anchorNode)) {
          el.editor.focus();
          const r = document.createRange();
          r.selectNodeContents(el.editor);
          r.collapse(false);
          sel.removeAllRanges();
          sel.addRange(r);
        }
        document.execCommand("insertText", false, String(text));
      }
      changed();
    },
    replaceSelection(text) { editor.insert(text); },
  };

  const project = {
    root: () => state.settings.project || null,
    async open(path) {
      const n = await invoke("open_path_cmd", { path });
      openNoteQuiet(n);
      return n ? { id: n.id, title: n.title, path: n.path || null } : null;
    },
    refresh: () => { if (state.settings.project) loadTree(); },
    /** Lance une ligne de commande (dans le projet) ; renvoie le code de sortie. */
    run(line, opts = {}) {
      const cwd = opts.cwd || state.settings.project;
      if (!cwd) { toast("Ouvre d'abord un projet.", "info"); return Promise.resolve(null); }
      return runShellLine({ cwd, line: String(line), tools: opts.tools || [] });
    },
  };

  const fs = {
    read: (path) => invoke("fs_read_text", { path }),
    write: async (path, text) => { await invoke("fs_write_text", { path, text: String(text) }); if (state.settings.project) loadTree(); },
    copy: (from, to) => invoke("fs_copy", { from, to }),
    exists: (path) => invoke("fs_exists", { path }),
    list: (path) => invoke("project_list", { path }),
    join: extJoin,
  };

  const ui = {
    toast: (text, kind = "info") => toast(String(text), ["ok", "error", "info"].includes(kind) ? kind : "info"),
    alert: (text, o = {}) => modal({ html: `<h3>${esc(o.title || ext.name)}</h3><p class="ext-pre">${esc(String(text))}</p>`, actions: [{ label: o.ok || "OK", kind: "primary", value: true, primary: true }] }).then(() => undefined),
    confirm: (text, o = {}) => modal({
      html: `<h3>${esc(o.title || ext.name)}</h3><p class="ext-pre">${esc(String(text))}</p>`,
      actions: [{ label: o.cancel || "Annuler", kind: "ghost", value: false }, { label: o.ok || "OK", kind: o.danger ? "danger-solid" : "primary", value: true, primary: true }],
    }).then((r) => !!r.value),
    async prompt(text, o = {}) {
      const res = await modal({
        html: `<h3>${esc(o.title || ext.name)}</h3>${text ? `<p class="ext-pre">${esc(String(text))}</p>` : ""}<label class="field"><input id="extPrompt" type="${o.type === "number" ? "number" : "text"}" autocomplete="off" spellcheck="false" placeholder="${esc(o.placeholder || "")}"></label>`,
        focus: "#extPrompt",
        build: (d) => { d.querySelector("#extPrompt").value = o.value ?? ""; },
        actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: o.ok || "OK", kind: "primary", value: true, primary: true }],
      });
      return res.value ? res.dialog.querySelector("#extPrompt").value : null;
    },
    pick(items, o = {}) {
      const list = (items || []).map((it) => (typeof it === "object" && it ? { label: String(it.label ?? it.value), description: it.description ? String(it.description) : "", value: "value" in it ? it.value : it } : { label: String(it), description: "", value: it }));
      // value : élément sélectionné au départ ; preview(valeur) : appelée quand la sélection bouge (aperçu)
      const start = "value" in o ? Math.max(0, list.findIndex((it) => it.value === o.value)) : 0;
      const preview = typeof o.preview === "function" ? extGuard(rt, o.preview, "aperçu de ui.pick") : null;
      return extQuickPick(list, { placeholder: o.placeholder || o.title || "Choisir…", start, onMove: preview && ((it) => preview(it.value)) }).then((it) => (it ? it.value : null));
    },
    /** Ajoute une feuille de style ; renvoie { update(css), dispose() } (retirée avec l'extension). */
    addStyle(css) {
      if (!alive()) return { update() {}, dispose() {} };
      const s = document.createElement("style");
      s.dataset.ext = ext.id;
      s.textContent = String(css ?? "");
      document.head.appendChild(s);
      const d = extTrack(rt, () => s.remove());
      return { update(c) { s.textContent = String(c ?? ""); }, dispose: d.dispose };
    },
    async ask({ title = ext.name, text = "", fields = [] } = {}) {
      const res = await modal({
        html: `<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ""}${fields.map((f, i) => `<label class="field"><span>${esc(f.label || f.id)}</span>${f.options
          ? `<span class="select boxed"><select data-f="${i}">${f.options.map((op) => { const v = typeof op === "object" ? op.value : op; return `<option value="${esc(v)}">${esc(typeof op === "object" ? op.label ?? v : op)}</option>`; }).join("")}</select>${svg("chevron")}</span>`
          : `<input data-f="${i}" type="text" placeholder="${esc(f.placeholder || "")}" autocomplete="off" spellcheck="false">`}</label>`).join("")}`,
        focus: "input, select",
        build: (d) => fields.forEach((f, i) => { if (f.value != null) d.querySelector(`[data-f="${i}"]`).value = f.value; }),
        actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "OK", kind: "primary", value: true, primary: true }],
      });
      if (!res.value) return null;
      const out = {};
      fields.forEach((f, i) => { out[f.id] = res.dialog.querySelector(`[data-f="${i}"]`).value; });
      return out;
    },
    pickFolder: (title = "Choisir un dossier") => invoke("pick_folder", { title }).catch(() => null),
  };

  const statusBar = {
    add(o = {}) {
      if (!alive()) return { update() {}, show() {}, hide() {}, dispose() {}, set text(v) {}, get text() { return ""; } };
      const b = document.createElement("button");
      b.type = "button";
      b.className = "ext-item";
      b.dataset.ext = ext.id;
      b.dataset.prio = String(+o.priority || 0);
      let st = { text: "", tooltip: "", icon: "", active: false, hidden: false };
      const draw = () => {
        b.innerHTML = `${st.icon ? extSvg(st.icon) : ""}<span></span>`;
        b.querySelector("span").textContent = st.text;
        b.dataset.tip = st.tooltip ? `${st.tooltip}\n— ${ext.name}` : ext.name;
        b.classList.toggle("on", !!st.active);
        b.hidden = st.hidden || (!st.text && !st.icon);
      };
      const onClick = o.onClick ? extGuard(rt, o.onClick, "barre d'état") : null;
      b.classList.toggle("click", !!onClick);
      b.addEventListener("click", () => onClick && onClick());
      const item = {
        update(p = {}) { st = { ...st, ...p }; draw(); return item; },
        show() { return item.update({ hidden: false }); },
        hide() { return item.update({ hidden: true }); },
        get text() { return st.text; },
        set text(v) { item.update({ text: String(v) }); },
        dispose: null,
      };
      item.update({ text: o.text != null ? String(o.text) : "", tooltip: o.tooltip || "", icon: o.icon || "", active: !!o.active });
      const bar = extBar();
      const prio = +o.priority || 0;
      const after = [...bar.children].find((c) => +c.dataset.prio < prio);
      bar.insertBefore(b, after || null);
      rt.items.push({ kind: "barre d'état", label: () => st.text });
      item.dispose = extTrack(rt, () => b.remove()).dispose;
      return item;
    },
  };

  const toolbar = {
    add(o = {}) {
      fnOk(o.onClick, "toolbar.add");
      if (!alive()) return { update() {}, dispose() {} };
      const b = document.createElement("button");
      b.type = "button";
      b.className = "icon-btn ext-tb";
      b.dataset.ext = ext.id;
      const draw = (p) => {
        b.innerHTML = extSvg(p.icon) || `<span class="ext-tb-txt">${esc(p.text || "?")}</span>`;
        b.dataset.tip = `${p.tooltip || p.text || ext.name}`;
      };
      let st = { icon: o.icon || "puzzle", text: o.text || "", tooltip: o.tooltip || "" };
      draw(st);
      const onClick = extGuard(rt, o.onClick, "bouton");
      b.addEventListener("click", () => onClick());
      const actions = document.querySelector(".topbar .actions");
      if (actions) actions.insertBefore(b, actions.querySelector(".vsep") || null);
      rt.items.push({ kind: "bouton", label: () => st.tooltip || st.text });
      const d = extTrack(rt, () => b.remove());
      return { update(p = {}) { st = { ...st, ...p }; draw(st); }, dispose: d.dispose };
    },
  };

  const panels = {
    /** Panneau à droite de l'éditeur, rempli par l'extension : render(el) est appelé à la 1re ouverture. */
    create(o = {}) {
      const id = String(o.id || "");
      if (!/^[\w.-]+$/.test(id)) throw new Error("panels.create : identifiant invalide (lettres, chiffres, - _ .).");
      if (!o.title) throw new Error("panels.create : il faut un titre.");
      if (o.render != null) fnOk(o.render, "panels.create (render)");
      const none = { show() {}, hide() {}, toggle() {}, dispose() {}, update() {}, get visible() { return false; }, el: null };
      if (!alive()) return none;
      const full = `${ext.id}.${id}`;
      extPanels.list.find((x) => x.id === full)?.handle.dispose();
      extPanelHost();
      const body = document.createElement("div");
      body.className = "side-panel-body";
      body.dataset.ext = ext.id;
      body.hidden = true;
      document.querySelector("#sidePanel .side-panel-bodies").appendChild(body);
      const render = o.render ? extGuard(rt, o.render, `panneau « ${o.title} »`) : null;
      const onShow = typeof o.onShow === "function" ? extGuard(rt, o.onShow, `panneau « ${o.title} »`) : null;
      const onHide = typeof o.onHide === "function" ? extGuard(rt, o.onHide, `panneau « ${o.title} »`) : null;
      let rendered = false;
      const p = {
        id: full, title: String(o.title), icon: o.icon || "puzzle", body, button: null, handle: null,
        shown() { if (!rendered) { rendered = true; if (render) render(body); } if (onShow) onShow(); },
        hidden() { if (onHide) onHide(); },
      };
      // bouton qui ouvre / ferme le panneau : en haut à droite (par défaut) ou dans la barre d'état
      const tip = o.tooltip || o.title;
      if (o.button !== false) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.ext = ext.id;
        b.dataset.tip = tip;
        b.setAttribute("aria-label", tip);
        b.addEventListener("click", () => p.handle.toggle());
        if (o.button === "statusBar") {
          b.className = "ext-item click";
          b.innerHTML = `${extSvg(p.icon)}<span></span>`;
          b.querySelector("span").textContent = o.text != null ? String(o.text) : p.title;
          extBar().appendChild(b);
        } else {
          b.className = "icon-btn ext-tb side-panel-btn";
          b.innerHTML = extSvg(p.icon) || `<span class="ext-tb-txt">${esc(p.title.slice(0, 2))}</span>`;
          const actions = document.querySelector(".topbar .actions");
          if (actions) actions.insertBefore(b, actions.querySelector(".vsep") || null);
        }
        p.button = b;
      }
      extPanels.list.push(p);
      rt.items.push({ kind: "panneau", label: () => p.title });
      const d = extTrack(rt, () => {
        if (extPanels.shown === p) extPanelShow(null);
        const i = extPanels.list.indexOf(p);
        if (i >= 0) extPanels.list.splice(i, 1);
        body.remove();
        p.button?.remove();
      });
      p.handle = {
        el: body,
        get visible() { return extPanels.shown === p; },
        show() { if (alive() && extPanels.list.includes(p)) extPanelShow(p); },
        hide() { if (extPanels.shown === p) extPanelShow(null); },
        toggle() { if (extPanels.shown === p) p.handle.hide(); else p.handle.show(); },
        update(u = {}) {
          if (u.title) p.title = String(u.title);
          if (u.icon) p.icon = u.icon;
          if (extPanels.shown === p) extPanelShow(p);
        },
        dispose: d.dispose,
      };
      return Object.freeze(p.handle);
    },
  };

  /** Fenêtre web séparée de Notes (aucun accès à Notes depuis la page affichée). */
  let browserOpened = false;
  const browser = {
    async open(url, o = {}) {
      url = String(url || "").trim();
      if (!/^https:\/\/[^\s/]+/i.test(url)) throw new Error("browser.open : adresse https:// seulement.");
      if (!alive()) return;
      await invoke("open_web_window", { url, title: o.title ? String(o.title) : null });
      if (!browserOpened) {
        browserOpened = true;
        extTrack(rt, () => { invoke("close_web_window").catch(() => {}); });
      }
    },
    close: () => invoke("close_web_window").catch(() => {}),
  };

  const settings = {
    get: (key) => extGetSetting(ext, key),
    set: (key, value) => extSetSetting(ext, key, value),
    all: () => Object.fromEntries((ext.settings || []).map((s) => [s.id, extGetSetting(ext, s.id)])),
    reset(key) { extSetSetting(ext, key, undefined); },
    onChange: (fn) => api.on("settings", fn),
  };

  const storageKey = (k) => `notes.ext.${ext.id}.${k}`;
  const storage = {
    get(key, def = null) {
      const st = extData(ext.id).storage;
      if (!(key in st)) {
        // ancien emplacement (versions précédentes de Notes)
        try {
          const old = localStorage.getItem(storageKey(key));
          if (old != null) { st[key] = JSON.parse(old); localStorage.removeItem(storageKey(key)); extSaveData(ext.id); }
        } catch { /* ignoré */ }
      }
      if (!(key in st)) return def;
      try { return JSON.parse(JSON.stringify(st[key])); } catch { return def; }
    },
    set(key, value) {
      const st = extData(ext.id).storage;
      if (value === undefined) delete st[key];
      else st[key] = JSON.parse(JSON.stringify(value));
      extSaveData(ext.id);
    },
    remove(key) { storage.set(key, undefined); },
    keys: () => Object.keys(extData(ext.id).storage),
  };

  const themeFind = (id) => extThemes.reg.get(`${ext.id}.${id}`) || extThemes.reg.get(String(id)) || null;
  const themeOut = (t) => ({ id: t.id, name: t.name, description: t.description, dark: t.dark, from: t.from, extension: t.extId });
  const themeModeArg = (mode, where) => {
    if (mode == null) return null;
    if (mode === "dark" || mode === true) return "dark";
    if (mode === "light" || mode === false) return "light";
    throw new Error(`${where} : mode « ${mode} » inconnu ("dark" ou "light").`);
  };
  const themes = {
    /** Noms des variables CSS qu'un thème peut changer. */
    variables: THEME_VARS,
    register(t) {
      if (!t || typeof t !== "object") throw new Error("themes.register({ id, name, dark, vars })");
      const id = String(t.id || "");
      if (!/^[\w.-]+$/.test(id)) throw new Error("themes.register : identifiant invalide (lettres, chiffres, - _ .).");
      if (!t.name) throw new Error("themes.register : il faut un nom (name).");
      if (typeof t.dark !== "boolean") throw new Error(`themes.register : « dark » doit valoir true (thème sombre) ou false (thème clair) pour « ${t.name} ».`);
      const vars = themeVars(t.vars, `thème « ${t.name} »`);
      if (!alive()) return EXT_NOOP;
      const full = `${ext.id}.${id}`;
      const theme = { id: full, name: String(t.name), description: t.description ? String(t.description) : "", dark: t.dark, vars, from: ext.name, extId: ext.id };
      extThemes.reg.set(full, theme);
      themeRefresh(); // déjà appliqué (enregistré à nouveau) : nouvelles couleurs
      return extTrack(rt, () => {
        if (extThemes.reg.get(full) !== theme) return;
        extThemes.reg.delete(full);
        for (const m of ["dark", "light"]) if (extThemes.on[m] && extThemes.on[m].id === full) extThemes.on[m] = null;
        themeRefresh();
      });
    },
    /** Applique un thème (au mode qui est le sien) ; Notes passe dans ce mode sauf { switchMode: false }. */
    apply(id, o = {}) {
      const t = themeFind(id);
      if (!t) throw new Error(`themes.apply : thème inconnu « ${id} ».`);
      if (!alive()) return EXT_NOOP;
      const mode = t.dark ? "dark" : "light";
      const entry = { id: t.id, by: ext.id };
      extThemes.on[mode] = entry;
      // défait à l'arrêt de l'extension (si personne n'a appliqué autre chose entre-temps)
      const applied = rt.themeApplied || (rt.themeApplied = {});
      applied[mode]?.dispose();
      const d = extTrack(rt, () => {
        if (extThemes.on[mode] !== entry) return;
        extThemes.on[mode] = null;
        themeRefresh();
      });
      applied[mode] = d;
      themeRefresh(o.animate !== false);
      if (o.switchMode !== false) themeSetDark(t.dark);
      return d;
    },
    /** Remet le thème de Notes : pour un mode ("dark" / "light"), ou pour les deux. */
    reset(mode) {
      const m = themeModeArg(mode, "themes.reset");
      if (!alive()) return;
      for (const k of m ? [m] : ["dark", "light"]) extThemes.on[k] = null;
      themeRefresh();
    },
    /** Thème appliqué (id complet) pour un mode, par défaut le mode actuel ; null = thème de Notes. */
    current(mode) {
      const m = themeModeArg(mode, "themes.current") || themeMode();
      const on = extThemes.on[m];
      return on && extThemes.reg.has(on.id) ? on.id : null;
    },
    get: (id) => { const t = themeFind(id); return t ? { ...themeOut(t), vars: { ...t.vars } } : null; },
    list: () => [...extThemes.reg.values()].map(themeOut),
    isDark: () => themeMode() === "dark",
    setDark(on) { if (alive()) themeSetDark(!!on); },
    /** fn({ dark, id, name }) : thème ou mode (soleil / lune) changé. */
    onChange(fn) {
      fnOk(fn, "themes.onChange");
      if (!alive()) return EXT_NOOP;
      const entry = { ext, fn: extGuard(rt, fn, "themes.onChange") };
      extThemes.listeners.push(entry);
      return extTrack(rt, () => { const i = extThemes.listeners.indexOf(entry); if (i >= 0) extThemes.listeners.splice(i, 1); });
    },
  };

  const api = {
    version: state.version,
    extension: Object.freeze({ id: ext.id, name: ext.name, version: ext.version, path: ext.path }),
    toast: ui.toast,
    openUrl: (url) => {
      if (!/^(https?:|mailto:)/i.test(String(url))) throw new Error("openUrl : adresse http(s) ou mailto seulement.");
      return invoke("open_url", { url: String(url) }).catch((e) => toast(String(e), "error"));
    },
    commands, snippets, templates, tools, editor, project, fs, ui, statusBar, toolbar, panels, browser, settings, storage, themes,
    on(event, fn) {
      if (!exts.listeners[event]) throw new Error(`Évènement inconnu : « ${event} » (open, save, project, change, settings).`);
      fnOk(fn, `on("${event}")`);
      if (!alive()) return EXT_NOOP;
      const entry = { ext, fn: extGuard(rt, fn, `évènement « ${event} »`) };
      exts.listeners[event].push(entry);
      return extTrack(rt, () => { const l = exts.listeners[event]; const i = l.indexOf(entry); if (i >= 0) l.splice(i, 1); });
    },
    onDeactivate(fn) {
      fnOk(fn, "onDeactivate");
      if (!alive()) return EXT_NOOP;
      rt.onStop.push(fn);
      return extTrack(rt, () => { const i = rt.onStop.indexOf(fn); if (i >= 0) rt.onStop.splice(i, 1); });
    },
  };
  api.window = extWindowApi(rt, alive);
  return Object.freeze(api);
}

/** Prévient les extensions : « open », « save », « project », « change », « settings ». */
function emitExt(event, payload) {
  if (event === "save") extDevReload(payload);
  const ls = exts.listeners[event] || [];
  // après l'affichage de la note (l'extension peut lire son texte)
  if (ls.length) setTimeout(() => [...ls].forEach(({ fn }) => fn(payload)), 0);
}

/* Frappe dans une note : évènement « change » (regroupé, 350 ms après la dernière touche). */
let extTypingTimer = null;
function extTyping() {
  if (!exts.listeners.change.length) return;
  clearTimeout(extTypingTimer);
  extTypingTimer = setTimeout(() => {
    const n = active();
    if (n) emitExt("change", { id: n.id, title: n.title, path: n.path || null, ext: noteExt(n) });
  }, 350);
}
el.editor.addEventListener("input", extTyping);
el.codeHost.addEventListener("input", extTyping, true);
el.title.addEventListener("input", extTyping);

/** Lance une extension (sans rien attendre : ses enregistrements du début sont faits au retour). */
function extActivate(ext) {
  if (!ext || ext.error || exts.rt.has(ext.id) || extIsOff(ext.id)) return false;
  const rt = { ext, active: true, disposers: [], timers: new Set(), onStop: [], deactivate: null, warnings: [], snippets: [], items: [], cmdDisposers: new Map(), ready: null };
  exts.rt.set(ext.id, rt);
  exts.errors.delete(ext.id);
  let fn;
  try {
    fn = new ExtAsyncFunction(...EXT_PARAMS, extWrap(ext.id, ext.code || ""));
  } catch (e) {
    exts.rt.delete(ext.id);
    rt.active = false;
    extReport(ext, e, "lecture du code", e instanceof SyntaxError ? extSyntaxLine(ext) : null);
    return false;
  }
  const fail = (e) => {
    extReport(ext, e, "démarrage");
    // l'extension n'a pas pu démarrer : on annule ce qu'elle a déjà enregistré
    if (exts.rt.get(ext.id) === rt) extStop(rt);
  };
  try {
    rt.ready = fn(makeApi(rt), ...extTimers(rt)).then((d) => { if (typeof d === "function") rt.deactivate = d; }, fail);
  } catch (e) { fail(e); }
  return true;
}
/** Ancien nom (utilisé par console.js). */
const runExtension = extActivate;

/** Arrête une extension : sa fonction deactivate, puis tout ce qu'elle a enregistré est annulé. */
async function extStop(rt) {
  if (exts.rt.get(rt.ext.id) === rt) exts.rt.delete(rt.ext.id);
  const stops = [...rt.onStop.splice(0), ...(rt.deactivate ? [rt.deactivate] : [])];
  for (const f of stops) {
    try { await Promise.race([Promise.resolve(f()), extSleep(2000)]); } catch (e) { extReport(rt.ext, e, "deactivate"); }
  }
  rt.active = false;
  for (const t of rt.timers) { clearTimeout(t); clearInterval(t); }
  rt.timers.clear();
  for (const d of [...rt.disposers].reverse()) d();
  rt.disposers.length = 0;
}
async function extDeactivate(id) {
  const rt = exts.rt.get(id);
  if (rt) await extStop(rt);
}

/** Lit la liste des extensions (le Rust met à jour les officielles au passage). */
async function extFetch() {
  const res = await invoke("ext_list");
  exts.list = res.installed || [];
  exts.catalog = res.catalog || [];
  exts.dir = res.dir || "";
  if (res.data && typeof res.data === "object") exts.data = res.data;
  for (const e of exts.list) {
    if (e.updatedFrom) toast(`Extension « ${e.name} » mise à jour : v${e.updatedFrom} → v${e.version}`, "ok", { label: "Voir", fn: () => extShowDetails(e.id) });
  }
}

async function loadExtensions() {
  try { await extFetch(); } catch (e) { console.error(e); return; }
  for (const ext of exts.list) extActivate(ext);
  exts.loaded = true;
  await extSettle();
  const bad = exts.list.filter((e) => !extIsOff(e.id) && (e.error || exts.errors.has(e.id)));
  if (bad.length) toast(`${bad.length > 1 ? `${bad.length} extensions ont` : `L'extension « ${bad[0].name} » a`} une erreur : voir Paramètres › Extensions.`, "error", { label: "Voir", fn: () => openSettings("ext") });
  renderExtensions();
}

/** Recharge toutes les extensions, sans redémarrer Notes. */
async function reloadExtensions(quiet = false) {
  await Promise.all([...exts.rt.values()].map(extStop));
  exts.errors.clear();
  try { await extFetch(); } catch (e) { toast(String(e), "error"); }
  for (const ext of exts.list) extActivate(ext);
  await extSettle();
  renderExtensions();
  if (!quiet) toast(`Extensions rechargées (${extPlural(exts.rt.size, "active")}).`, "ok");
}

/** Recharge une seule extension (après une modification de son code). */
async function extReloadOne(id) {
  await extDeactivate(id);
  exts.errors.delete(id);
  try { await extFetch(); } catch (e) { toast(String(e), "error"); return; }
  const ext = exts.list.find((x) => x.id === id);
  if (ext) { extActivate(ext); await Promise.race([exts.rt.get(id)?.ready, extSleep(1500)]); }
  renderExtensions();
}

/** Une extension enregistrée dans Notes (fichier de son dossier) est rechargée toute seule. */
function extDevReload(p) {
  const path = p && p.path;
  if (!path) return;
  const low = String(path).toLowerCase();
  const ext = exts.list.find((e) => !e.official && e.path && low.startsWith(String(e.path).toLowerCase() + extSep(e.path)));
  if (!ext || extIsOff(ext.id)) return;
  setTimeout(async () => {
    await extReloadOne(ext.id);
    if (!exts.errors.has(ext.id) && !(exts.list.find((x) => x.id === ext.id) || {}).error) toast(`Extension « ${ext.name} » rechargée.`, "ok");
  }, 150);
}

/** Active / désactive sans redémarrer. */
async function extSetEnabled(id, on) {
  const off = new Set(state.settings.extensionsOff || []);
  if (on) off.delete(id); else off.add(id);
  changeSetting("extensionsOff", [...off]);
  if (on) {
    const ext = exts.list.find((x) => x.id === id);
    exts.errors.delete(id);
    if (ext) { extActivate(ext); await Promise.race([exts.rt.get(id)?.ready, extSleep(1500)]); }
  } else await extDeactivate(id);
  renderExtensions();
}

/* ---------- commandes de Notes (palette) ---------- */
const BUILTIN_COMMANDS = [
  ["note", "Nouvelle note…", () => newNote()],
  ["projet", "Nouveau projet…", () => newProject()],
  ["dossier", "Ouvrir un dossier comme projet…", () => openFolder()],
  ["lancer-projet", "Lancer le projet", () => runProject()],
  ["lancer-projet-fenetre", "Lancer le projet dans une fenêtre de console (Maj+F6)", () => runProject(true)],
  ["executer", "Exécuter le fichier (F5)", () => runCode()],
  ["executer-fenetre", "Exécuter le fichier dans une fenêtre de console (Maj+F5)", () => runCode(true)],
  ["graphe", "Graphe des liens du projet", () => state.settings.project ? showGraph() : toast("Ouvre d'abord un projet.", "info")],
  ["chercher", "Rechercher dans le projet", () => focusProjectSearch()],
  ["markdown", "Passer la note en Markdown / format Notes", () => toggleMd()],
  ["ligne", "Aller à la ligne… (code)", () => goToLine()],
  ["theme", "Changer de thème (clair / sombre)", () => $("btnTheme").click()],
  ["parametres", "Paramètres", () => openSettings()],
  ["extensions", "Extensions", () => { exts.view = { page: "list", id: null, q: "" }; openSettings("ext"); }],
  ["outils", "Compilateurs et interpréteurs", () => openSettings("code")],
  ["recharger", "Recharger les extensions", () => reloadExtensions()],
  ["guide-extensions", "Écrire une extension (guide)", () => extShowGuide()],
];

function allCommands() {
  const base = BUILTIN_COMMANDS.map(([id, title, run]) => ({ id: "notes." + id, title, run, from: "" }));
  return [...base, ...exts.commands.values()];
}
function runCommand(id) {
  const c = allCommands().find((x) => x.id === id);
  if (!c) { toast(`Commande inconnue : ${id}`, "error"); return undefined; }
  return c.run();
}

/** Liste avec recherche (palette, notes.ui.pick) : renvoie l'élément choisi ou null. */
let paletteOpen = false;
async function extQuickPick(items, { placeholder = "Rechercher…", icon = "search", render, empty = "Aucun résultat", sort, start = 0, onMove } = {}) {
  let list = [], idx = start, moved;
  const res = await modal({
    className: "palette",
    html: `<label class="search pal-search">${extSvg(icon)}<input type="text" placeholder="${esc(placeholder)}" autocomplete="off" spellcheck="false"></label><div class="pal-list"></div>`,
    focus: ".pal-search input",
    build: (d) => {
      const input = d.querySelector("input"), box = d.querySelector(".pal-list");
      const draw = () => {
        const q = fold(input.value.trim());
        list = items.filter((c) => !q || q.split(/\s+/).every((w) => fold(`${c.label} ${c.description || ""} ${c.from || ""}`).includes(w)));
        if (sort) list.sort(sort);
        idx = Math.min(idx, Math.max(0, list.length - 1));
        box.innerHTML = list.length
          ? list.map((c, i) => `<button class="pal-item${i === idx ? " on" : ""}" data-i="${i}">${render ? render(c) : `<span>${esc(c.label)}</span>${c.description ? `<small>${esc(c.description)}</small>` : ""}`}</button>`).join("")
          : `<div class="tp-none">${esc(empty)}</div>`;
        box.querySelector(".on")?.scrollIntoView({ block: "nearest" });
        // aperçu (notes.ui.pick avec preview) : seulement quand l'élément sélectionné change
        if (onMove && list[idx] && list[idx] !== moved) { moved = list[idx]; onMove(moved); }
      };
      input.addEventListener("input", () => { idx = 0; draw(); });
      input.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          idx = (idx + (e.key === "ArrowDown" ? 1 : -1) + list.length) % Math.max(1, list.length);
          draw();
        }
      });
      box.addEventListener("click", (e) => {
        const b = e.target.closest(".pal-item");
        if (b) { idx = +b.dataset.i; d.querySelector(".btn.primary")?.click(); }
      });
      draw();
    },
    actions: [{ label: "Fermer", kind: "ghost", value: false }, { label: "OK", kind: "primary", value: true, primary: true }],
  });
  return (res.value && list[idx]) || null;
}

/** Garde la sélection de la note pendant la palette (les commandes travaillent dessus). */
function extSaveSel() {
  const s = window.getSelection();
  return s && s.rangeCount && el.editor.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null;
}
function extRestoreSel(r) {
  if (!r) return;
  el.editor.focus({ preventScroll: true });
  const s = window.getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

async function openPalette() {
  if (paletteOpen) return;
  paletteOpen = true;
  hideTip();
  const range = extSaveSel();
  const recent = JSON.parse(localStorage.getItem("notes.commandes") || "[]");
  const rank = (c) => { const r = recent.indexOf(c.id); return r < 0 ? 99 : r; };
  let c = null;
  try {
    c = await extQuickPick(allCommands().map((x) => ({ ...x, label: x.title })), {
      placeholder: "Taper une commande…", icon: "command", empty: "Aucune commande",
      sort: (a, b) => rank(a) - rank(b),
      render: (x) => `<span>${esc(x.title)}</span>${x.key ? extKbd(x.key) : ""}${x.from ? `<small>${svg("puzzle")}${esc(x.from)}</small>` : recent.includes(x.id) ? "<small>récent</small>" : ""}`,
    });
  } finally { paletteOpen = false; }
  if (!c) { extRestoreSel(range); return; }
  localStorage.setItem("notes.commandes", JSON.stringify([c.id, ...recent.filter((x) => x !== c.id)].slice(0, 8)));
  extRestoreSel(range);
  c.run();
}

document.addEventListener("keydown", (e) => {
  if (e.repeat || (e.getModifierState && e.getModifierState("AltGraph"))) return;
  const k = extEventKey(e);
  if (!k) return;
  if (k === "ctrl+shift+p") { e.preventDefault(); e.stopPropagation(); openPalette(); return; }
  const id = exts.keys.get(k);
  if (!id || el.modalRoot.children.length) return;
  const c = exts.commands.get(id);
  if (!c) return;
  e.preventDefault();
  e.stopPropagation();
  c.run();
}, true);

/* ================== Paramètres › Extensions ================== */
function extensionsPanelHtml() {
  return `<div id="extPanel" class="ext-panel"></div>`;
}
const extPanel = () => (settingsPanel && settingsPanel.dialog.querySelector("#extPanel")) || null;

/** Ce qu'une extension lancée a ajouté à Notes. */
function extContribs(id) {
  const rt = exts.rt.get(id);
  const snip = {};
  for (const s of rt ? rt.snippets : []) (snip[s.lang] ||= []).push(s.name);
  return {
    commands: [...exts.commands.values()].filter((c) => c.extId === id),
    templates: exts.templates.filter((t) => t.extId === id),
    snippets: snip,
    nbSnippets: rt ? rt.snippets.length : 0,
    tools: [...extTools.values()].filter((t) => t.extId === id),
    items: rt ? rt.items : [],
    themes: [...extThemes.reg.values()].filter((t) => t.extId === id),
    events: Object.entries(exts.listeners).filter(([, l]) => l.some((x) => x.ext.id === id)).map(([k]) => k),
    warnings: rt ? rt.warnings : [],
  };
}
function extStats(id) {
  const c = extContribs(id);
  return [c.commands.length && extPlural(c.commands.length, "commande"), c.templates.length && extPlural(c.templates.length, "modèle"),
    c.nbSnippets && extPlural(c.nbSnippets, "extrait"), c.tools.length && extPlural(c.tools.length, "outil"), c.themes.length && extPlural(c.themes.length, "thème")].filter(Boolean).join(" · ");
}

function extCardHtml(e) {
  const off = extIsOff(e.id);
  const err = e.error || (exts.errors.get(e.id) || {}).message;
  const stats = !off && !err ? extStats(e.id) : "";
  return `<div class="ext-card${off ? " off" : ""}${err ? " bad" : ""}" data-open="${esc(e.id)}" tabindex="0">
    ${extIconHtml(e)}
    <div class="ext-text">
      <div class="ext-title"><b>${esc(e.name)}</b><span class="ext-v">v${esc(e.version)}</span>${e.official ? `<span class="ext-badge">Officielle</span>` : ""}${err ? `<span class="ext-badge bad">Erreur</span>` : off ? `<span class="ext-badge dim">Désactivée</span>` : ""}</div>
      <small class="ext-desc">${esc(e.description || "")}</small>
      <small class="ext-meta">${esc(e.author ? "par " + e.author : e.id)}${stats ? " · " + esc(stats) : ""}</small>
    </div>
    ${e.error ? "" : `<button class="switch ext-sw${off ? "" : " on"}" role="switch" aria-checked="${!off}" data-act="toggle" data-id="${esc(e.id)}" data-tip="${off ? "Activer" : "Désactiver"}"><span class="knob"></span></button>`}
  </div>`;
}
function extAvailableHtml(a) {
  return `<div class="ext-card available" data-open="${esc(a.id)}" tabindex="0">
    ${extIconHtml(a)}
    <div class="ext-text">
      <div class="ext-title"><b>${esc(a.name)}</b><span class="ext-v">v${esc(a.version)}</span><span class="ext-badge">Officielle</span></div>
      <small class="ext-desc">${esc(a.description)}</small>
      <small class="ext-meta">par ${esc(a.author)}</small>
    </div>
    <button class="btn primary ext-install" data-act="install-official" data-id="${esc(a.id)}">${svg("download")}<span>Installer</span></button>
  </div>`;
}

function extMatches(e, q) {
  if (!q) return true;
  const hay = fold(`${e.name} ${e.description} ${e.author} ${e.id}`);
  return fold(q).split(/\s+/).every((w) => hay.includes(w));
}
function extListHtml() {
  const q = exts.view.q.trim();
  const inst = exts.list.filter((e) => extMatches(e, q));
  const avail = exts.available.filter((e) => extMatches(e, q));
  return `
    <h4>${svg("puzzle")} Installées <span class="ext-count">${exts.list.length}</span></h4>
    ${inst.length ? inst.map(extCardHtml).join("") : `<div class="ext-empty">${q ? "Aucune extension installée ne correspond." : "Aucune extension installée : choisis-en une ci-dessous, ou crée la tienne."}</div>`}
    ${avail.length || (!q && exts.catalog.length) ? `<h4>${svg("sparkle")} Disponibles <span class="ext-count">${exts.available.length}</span></h4>
    ${avail.length ? avail.map(extAvailableHtml).join("") : `<div class="ext-empty">Toutes les extensions officielles sont installées.</div>`}` : ""}`;
}
function extListPage() {
  return `
    <h2>Extensions</h2>
    <p class="muted s-lead">Les extensions ajoutent des fonctions à Notes : commandes (Ctrl+Maj+P), modèles de projet, extraits de code, minuteur, statistiques… Elles s'activent et se désactivent sans redémarrer.</p>
    <div class="ext-tools">
      <label class="search ext-search">${svg("search")}<input id="extQ" type="text" placeholder="Rechercher une extension…" autocomplete="off" spellcheck="false" value="${esc(exts.view.q)}"></label>
      <button class="btn" data-act="create">${svg("plus")}<span>Créer</span></button>
      <span class="ext-menu-host">
        <button class="btn" data-act="install-menu">${svg("download")}<span>Installer</span>${svg("chevron")}</button>
        <div class="ext-menu" hidden>
          <button class="tm-item" data-act="install-folder">${svg("folderOpen")}<span>Depuis un dossier…</span></button>
          <button class="tm-item" data-act="install-zip">${svg("box")}<span>Depuis une archive .zip…</span></button>
        </div>
      </span>
      <button class="icon-btn" data-act="open-dir" data-tip="Ouvrir le dossier des extensions">${svg("folder")}</button>
      <button class="icon-btn" data-act="reload" data-tip="Recharger les extensions">${svg("refresh")}</button>
    </div>
    <div id="extResults" class="ext-list">${extListHtml()}</div>
    <div class="ext-foot">
      <button class="ext-link" data-act="guide">${extSvg("book")}<span>Écrire une extension</span></button>
      <span class="ext-foot-warn">${extSvg("shield")}Une extension peut lire et modifier tes fichiers et lancer des programmes : n'installe que celles en qui tu as confiance.</span>
    </div>`;
}

function extSettingRow(e, s) {
  const v = extGetSetting(e, s.id);
  const lab = `<div><b>${esc(s.label)}</b>${s.description ? `<small>${esc(s.description)}</small>` : ""}</div>`;
  let ctl;
  if (s.type === "boolean") ctl = `<button class="switch ext-sw${v ? " on" : ""}" role="switch" aria-checked="${!!v}" data-set="${esc(s.id)}"><span class="knob"></span></button>`;
  else if (s.type === "choice") ctl = `<label class="select boxed"><select data-set="${esc(s.id)}">${s.options.map((o) => `<option value="${esc(o.value)}"${o.value === v ? " selected" : ""}>${esc(o.label)}</option>`).join("")}</select>${svg("chevron")}</label>`;
  else if (s.type === "number") ctl = `<input class="ext-input num" type="number" data-set="${esc(s.id)}" value="${esc(v)}"${s.min != null ? ` min="${s.min}"` : ""}${s.max != null ? ` max="${s.max}"` : ""}${s.step != null ? ` step="${s.step}"` : ""}>`;
  else ctl = `<input class="ext-input" type="text" data-set="${esc(s.id)}" value="${esc(v)}" placeholder="${esc(s.placeholder || "")}" spellcheck="false" autocomplete="off">`;
  return `<div class="s-row">${lab}${ctl}</div>`;
}

function extContribHtml(e, installed) {
  const off = extIsOff(e.id);
  if (!installed) return "";
  if (e.error) return "";
  if (off) return `<div class="ext-empty">Active l'extension pour voir ce qu'elle ajoute.</div>`;
  const c = extContribs(e.id);
  const groups = [];
  if (c.commands.length) groups.push([svg("command"), "Commandes", c.commands.map((x) => `<li><span>${esc(x.title)}</span>${extKbd(x.key)}</li>`).join(""), "Palette Ctrl+Maj+P"]);
  if (c.templates.length) groups.push([svg("folderPlus"), "Modèles de projet", c.templates.map((t) => `<li><span>${esc(t.name)}</span>${t.description ? `<small>${esc(t.description)}</small>` : ""}</li>`).join(""), "Nouveau projet"]);
  const sn = Object.entries(c.snippets);
  if (sn.length) groups.push([svg("code"), "Extraits de code", sn.map(([lang, names]) => `<li><span>${esc((NotesCode.LANGS[lang] || { name: lang }).name)}</span><small class="ext-mono">${names.map(esc).join(" · ")}</small></li>`).join(""), "Tape le nom dans un fichier"]);
  if (c.tools.length) groups.push([svg("box"), "Outils", c.tools.map((t) => `<li><span>${esc(t.name)}</span>${t.langs ? `<small>${esc(t.langs)}</small>` : ""}</li>`).join(""), "Paramètres › Programmation"]);
  if (c.themes.length) groups.push([svg("palette"), "Thèmes", c.themes.map((t) => `<li><span>${esc(t.name)}</span><small>${t.dark ? "sombre" : "clair"}</small></li>`).join(""), "Bouton soleil / lune"]);
  if (c.items.length) groups.push([svg("sliders"), "Interface", c.items.map((i) => `<li><span>${esc(i.kind === "bouton" ? "Bouton en haut à droite" : "Barre d'état (en haut)")}</span>${i.label() ? `<small>${esc(i.label())}</small>` : ""}</li>`).join(""), ""]);
  if (c.events.length) groups.push([extSvg("zap"), "Réagit à", `<li><span>${c.events.map((k) => ({ open: "note ouverte", save: "note enregistrée", project: "projet ouvert", change: "frappe", settings: "réglages" })[k] || k).join(", ")}</span></li>`, ""]);
  const warn = c.warnings.length ? `<div class="ext-warnbox">${svg("info")}<div>${c.warnings.map((w) => `<div>${esc(w)}</div>`).join("")}</div></div>` : "";
  if (!groups.length) return warn + `<div class="ext-empty">Cette extension n'ajoute rien de visible pour l'instant.</div>`;
  return warn + `<div class="ext-contrib">${groups.map(([ic, title, items, hint]) => `<div class="ext-group"><div class="ext-group-h">${ic}<b>${title}</b>${hint ? `<small>${esc(hint)}</small>` : ""}</div><ul>${items}</ul></div>`).join("")}</div>`;
}

function extDetailPage(id) {
  const inst = exts.list.find((x) => x.id === id);
  const e = inst || exts.catalog.find((x) => x.id === id);
  if (!e) { exts.view = { ...exts.view, page: "list", id: null }; return extListPage(); }
  const off = inst && extIsOff(id);
  const err = inst && (e.error ? { message: e.error } : exts.errors.get(id));
  const running = exts.rt.has(id);
  const btns = inst ? `
      ${e.error ? "" : `<button class="switch ext-sw${off ? "" : " on"}" role="switch" aria-checked="${!off}" data-act="toggle" data-id="${esc(id)}"><span class="knob"></span></button><span class="ext-sw-label">${off ? "Désactivée" : "Activée"}</span>`}
      <span class="cs-grow"></span>
      ${!e.official ? `<button class="btn" data-act="edit">${svg("code")}<span>Modifier le code</span></button>` : ""}
      <button class="icon-btn" data-act="reload-one" data-tip="Recharger l'extension">${svg("refresh")}</button>
      <button class="icon-btn" data-act="open-ext-dir" data-tip="Ouvrir son dossier">${svg("folder")}</button>
      ${e.homepage ? `<button class="icon-btn" data-act="homepage" data-tip="Site de l'extension">${svg("external")}</button>` : ""}
      <button class="btn danger-text" data-act="uninstall">${svg("trash")}<span>Désinstaller</span></button>`
    : `<button class="btn primary" data-act="install-official" data-id="${esc(id)}">${svg("download")}<span>Installer</span></button>`;
  const settings = (e.settings || []);
  return `
    <button class="ext-back" data-act="back">${extSvg("arrowLeft")}<span>Extensions</span></button>
    <div class="ext-hero">
      ${extIconHtml(e, "big")}
      <div class="ext-hero-text">
        <div class="ext-title"><h2>${esc(e.name)}</h2><span class="ext-v">v${esc(e.version)}</span>${e.official ? `<span class="ext-badge">Officielle</span>` : `<span class="ext-badge dim">Non officielle</span>`}</div>
        <div class="ext-sub">${esc(e.author ? "par " + e.author : "")}${e.author ? " · " : ""}<span class="ext-mono">${esc(id)}</span>${e.engine ? ` · Notes ${esc(e.engine)}` : ""}</div>
        <p>${esc(e.description || "")}</p>
      </div>
    </div>
    <div class="ext-hero-btns">${btns}</div>
    ${err ? `<div class="ext-errbox">${svg("alert")}<div><b>${off ? "Dernière erreur" : running ? "Erreur" : "L'extension n'a pas pu démarrer"}${err.where ? ` (${esc(err.where)})` : ""}</b><code>${esc(err.message)}</code>${err.line ? `<span class="ext-errline">Ligne ${err.line}${err.col ? `, colonne ${err.col}` : ""} de ${esc(e.main || "extension.js")}${!e.official ? ` · <button class="ext-link" data-act="goto-line" data-line="${err.line}">Voir dans le code</button>` : ""}</span>` : ""}</div></div>` : ""}
    ${e.updatedFrom ? `<div class="s-info">${svg("sparkle")}<span>Mise à jour avec Notes : v${esc(e.updatedFrom)} → v${esc(e.version)}.</span></div>` : ""}
    ${settings.length ? `<h4>${svg("sliders")} Réglages${inst ? `<span class="cs-grow"></span><button class="ext-link" data-act="reset-settings">Valeurs par défaut</button>` : ""}</h4><div class="ext-settings${inst ? "" : " disabled"}">${settings.map((s) => extSettingRow(e, s)).join("")}</div>` : ""}
    ${inst && !e.error ? `<h4>${svg("puzzle")} Ce qu'elle ajoute</h4>${extContribHtml(e, true)}` : ""}
    ${e.readme ? `<h4>${svg("fileText")} À propos</h4><div class="ext-md">${extMarkdown(e.readme)}</div>` : ""}
    ${!e.official && inst ? `<div class="ext-foot"><span class="ext-foot-warn">${extSvg("shield")}Extension non officielle : son code a les mêmes droits que Notes.</span></div>` : ""}`;
}

function extGuidePage() {
  return `
    <button class="ext-back" data-act="back">${extSvg("arrowLeft")}<span>Extensions</span></button>
    <div class="ext-guide-head">
      <div class="ext-ic big guide">${extSvg("book")}</div>
      <div><h2>Écrire une extension</h2><p class="muted">Tout ce qu'il faut pour ajouter tes propres fonctions à Notes, en JavaScript.</p></div>
      <button class="btn primary" data-act="create">${svg("plus")}<span>Créer une extension</span></button>
    </div>
    <div class="ext-md">${exts.guide == null ? `<p class="muted">Chargement…</p>` : extMarkdown(exts.guide)}</div>`;
}

function renderExtensions() {
  const box = extPanel();
  if (!box) return;
  const v = exts.view;
  const scroller = box.closest(".s-body");
  const keep = scroller ? scroller.scrollTop : 0;
  const same = box.dataset.page === `${v.page}:${v.id || ""}`;
  // la recherche garde le focus : seule la liste est redessinée
  const q = box.querySelector("#extQ");
  if (v.page === "list" && same && q && document.activeElement === q) {
    box.querySelector("#extResults").innerHTML = extListHtml();
    return;
  }
  box.innerHTML = v.page === "detail" ? extDetailPage(v.id) : v.page === "guide" ? extGuidePage() : extListPage();
  box.dataset.page = `${exts.view.page}:${exts.view.id || ""}`;
  if (scroller) scroller.scrollTop = same ? keep : 0;
}

function extGo(page, id = null) {
  exts.view = { ...exts.view, page, id };
  renderExtensions();
}
function extShowDetails(id) {
  exts.view = { ...exts.view, page: "detail", id };
  if (settingsPanel) { settingsPanel.showTab("ext"); renderExtensions(); } else openSettings("ext");
}
async function extShowGuide() {
  exts.view = { ...exts.view, page: "guide", id: null };
  if (settingsPanel) { settingsPanel.showTab("ext"); renderExtensions(); } else openSettings("ext");
  if (exts.guide == null) {
    try { exts.guide = await invoke("ext_guide"); } catch (e) { exts.guide = `Guide introuvable : ${e}`; }
    if (exts.view.page === "guide") renderExtensions();
  }
}

/* ---------- installation, désinstallation, création ---------- */
async function extInstallOfficial(id) {
  try {
    const ext = await invoke("ext_install_official", { id });
    await extAfterInstall(ext, null);
  } catch (e) { toast(String(e), "error"); }
}

async function extAfterInstall(ext, previous) {
  await extDeactivate(ext.id);
  exts.list = [...exts.list.filter((x) => x.id !== ext.id), ext].sort((a, b) => (b.official - a.official) || a.name.localeCompare(b.name, "fr"));
  if (extIsOff(ext.id)) changeSetting("extensionsOff", (state.settings.extensionsOff || []).filter((x) => x !== ext.id));
  exts.errors.delete(ext.id);
  if (ext.error) toast(`« ${ext.name} » : ${ext.error}`, "error");
  else {
    extActivate(ext);
    await Promise.race([exts.rt.get(ext.id)?.ready, extSleep(1500)]);
  }
  if (settingsPanel) extShowDetails(ext.id);
  if (!exts.errors.has(ext.id) && !ext.error) toast(previous ? `« ${ext.name} » mise à jour : v${previous} → v${ext.version}` : `Extension « ${ext.name} » installée et activée.`, "ok");
}

/** Installer depuis un dossier ou un .zip : on montre l'extension et un avertissement avant. */
async function extInstallFrom(zip) {
  const path = await invoke("ext_pick", { zip }).catch((e) => { toast(String(e), "error"); return null; });
  if (!path) return;
  let info;
  try { info = await invoke("ext_inspect", { path }); } catch (e) {
    await modal({ html: `<h3>Impossible d'installer cette extension</h3><p class="ext-pre">${esc(String(e))}</p>`, actions: [{ label: "OK", kind: "primary", value: true, primary: true }] });
    return;
  }
  const e = info.ext;
  const same = info.installed && info.installed === e.version;
  const res = await modal({
    className: "ext-confirm",
    html: `<div class="ext-confirm-head">${extIconHtml(e, "big")}<div><h3>${info.installed && !same ? "Mettre à jour" : "Installer"} « ${esc(e.name)} » ?</h3>
      <div class="ext-sub">v${esc(e.version)}${e.author ? ` · par ${esc(e.author)}` : ""} · <span class="ext-mono">${esc(e.id)}</span></div></div></div>
      ${e.description ? `<p>${esc(e.description)}</p>` : ""}
      ${info.installed ? `<div class="s-info">${svg("info")}<span>${same ? `La version ${esc(info.installed)} est déjà installée : elle sera réinstallée.` : `Elle remplacera la version ${esc(info.installed)} installée.`} Ses réglages sont gardés.</span></div>` : ""}
      <div class="ext-warnbox strong">${extSvg("shield")}<div><b>Extension non officielle</b>Son code s'exécutera dans Notes avec les mêmes droits que Notes : lire et modifier tes fichiers, lancer des programmes, accéder à Internet. N'installe que des extensions dont tu connais l'auteur et en qui tu as confiance.</div></div>`,
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: info.installed && !same ? "Mettre à jour" : "Installer", kind: "primary", value: true, primary: true }],
  });
  if (!res.value) return;
  try {
    const ext = await invoke("ext_install", { path });
    await extAfterInstall(ext, info.installed && !same ? info.installed : null);
  } catch (err) { toast(String(err), "error"); }
}

async function extUninstall(id) {
  const e = exts.list.find((x) => x.id === id);
  if (!e) return;
  const r = await modal({
    title: `Désinstaller « ${e.name} » ?`,
    text: "Ses fichiers et ses réglages seront supprimés. Tu pourras la réinstaller plus tard" + (e.official ? " depuis la liste des extensions disponibles." : "."),
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Désinstaller", kind: "danger-solid", value: true, primary: true }],
  });
  if (!r.value) return;
  await extDeactivate(id);
  try {
    await invoke("ext_uninstall", { id });
    exts.list = exts.list.filter((x) => x.id !== id);
    delete exts.data[id];
    exts.errors.delete(id);
    if (extIsOff(id)) changeSetting("extensionsOff", (state.settings.extensionsOff || []).filter((x) => x !== id));
    extGo("list");
    toast(`« ${e.name} » désinstallée.`, "ok");
  } catch (err) {
    toast(String(err), "error");
    extActivate(e);
    renderExtensions();
  }
}

/** Ouvre le dossier de l'extension comme projet, puis son fichier principal (à la ligne voulue). */
async function extEditCode(e, line = null) {
  settingsPanel?.close?.();
  await openProject(e.path);
  try {
    const n = await invoke("open_path_cmd", { path: extJoin(e.path, e.main || "extension.js") });
    await openNoteQuiet(n);
    if (line) setTimeout(() => code.gotoLine(line), 60);
  } catch (err) { toast(String(err), "error"); }
}

async function extCreate() {
  const name = await askName("Créer une extension", "Mes outils", "Nom de l'extension");
  if (!name) return;
  try {
    const dir = await invoke("ext_create", { name });
    await extFetch();
    const ext = exts.list.find((x) => x.path === dir) || exts.list.find((x) => x.name === name);
    if (ext) { extActivate(ext); await Promise.race([exts.rt.get(ext.id)?.ready, extSleep(1500)]); }
    await extEditCode(ext || { path: dir, main: "extension.js" });
    toast("Extension créée et activée : modifie extension.js puis enregistre (Ctrl+S), elle se recharge toute seule.", "ok");
  } catch (e) { toast(String(e), "error"); }
}

function bindExtensionsPanel(d) {
  const box = d.querySelector("#extPanel");
  if (!box) return;
  const menu = () => box.querySelector(".ext-menu");
  const closeMenu = () => { const m = menu(); if (m) m.hidden = true; };
  d.addEventListener("mousedown", (ev) => { if (!ev.target.closest(".ext-menu-host")) closeMenu(); });
  box.addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.id === "extQ") { exts.view.q = t.value; renderExtensions(); return; }
    if (t.dataset.set && t.tagName === "INPUT" && t.type === "text") {
      const e = exts.list.find((x) => x.id === exts.view.id);
      if (e) extSetSetting(e, t.dataset.set, t.value);
    }
  });
  box.addEventListener("change", (ev) => {
    const t = ev.target;
    if (!t.dataset.set) return;
    const e = exts.list.find((x) => x.id === exts.view.id);
    if (!e || (t.tagName === "INPUT" && t.type === "text")) return;
    if (t.type === "number" && t.value.trim() === "") { extSetSetting(e, t.dataset.set, undefined); t.value = extGetSetting(e, t.dataset.set); return; }
    try { extSetSetting(e, t.dataset.set, t.value); } catch (err) { toast(err.message, "error"); }
    t.value = extGetSetting(e, t.dataset.set);
  });
  box.addEventListener("keydown", (ev) => {
    if ((ev.key === "Enter" || ev.key === " ") && ev.target.matches(".ext-card")) { ev.preventDefault(); extGo("detail", ev.target.dataset.open); }
  });
  box.addEventListener("click", async (ev) => {
    const a = ev.target.closest("[data-act], [data-set], [data-open], .ext-md a[data-href]");
    if (!a || !box.contains(a)) return;
    if (a.matches(".ext-md a[data-href]")) { ev.preventDefault(); invoke("open_url", { url: a.dataset.href }).catch((e) => toast(String(e), "error")); return; }
    const act = a.dataset.act;
    const cur = exts.list.find((x) => x.id === (a.dataset.id || exts.view.id));
    if (a.dataset.set && a.matches(".switch")) {
      const e = exts.list.find((x) => x.id === exts.view.id);
      if (!e) return;
      extSetSetting(e, a.dataset.set, !extGetSetting(e, a.dataset.set));
      a.classList.toggle("on", !!extGetSetting(e, a.dataset.set));
      return;
    }
    if (!act && a.dataset.open) { extGo("detail", a.dataset.open); return; }
    switch (act) {
      case "toggle": ev.stopPropagation(); if (cur) await extSetEnabled(cur.id, extIsOff(cur.id)); break;
      case "install-official": ev.stopPropagation(); a.disabled = true; await extInstallOfficial(a.dataset.id); break;
      case "install-menu": { const m = menu(); if (m) m.hidden = !m.hidden; break; }
      case "install-folder": closeMenu(); await extInstallFrom(false); break;
      case "install-zip": closeMenu(); await extInstallFrom(true); break;
      case "create": await extCreate(); break;
      case "open-dir": if (exts.dir) invoke("open_external", { path: exts.dir }).catch((e) => toast(String(e), "error")); break;
      case "reload": await reloadExtensions(); break;
      case "guide": await extShowGuide(); break;
      case "back": extGo("list"); break;
      case "reload-one": if (cur) { await extReloadOne(cur.id); if (!exts.errors.has(cur.id)) toast(`« ${cur.name} » rechargée.`, "ok"); } break;
      case "open-ext-dir": if (cur) invoke("open_external", { path: cur.path }).catch((e) => toast(String(e), "error")); break;
      case "homepage": if (cur && cur.homepage) invoke("open_url", { url: cur.homepage }).catch((e) => toast(String(e), "error")); break;
      case "edit": if (cur) await extEditCode(cur); break;
      case "goto-line": if (cur) await extEditCode(cur, +a.dataset.line); break;
      case "uninstall": if (cur) await extUninstall(cur.id); break;
      case "reset-settings":
        if (cur) { for (const s of cur.settings || []) extSetSetting(cur, s.id, undefined); renderExtensions(); toast("Réglages remis par défaut.", "ok"); }
        break;
    }
  });
  if (exts.view.page !== "list" && !exts.list.some((x) => x.id === exts.view.id) && !exts.catalog.some((x) => x.id === exts.view.id) && exts.view.page !== "guide") exts.view.page = "list";
  renderExtensions();
}

/* ---------- Markdown simple (README, guide) : tout est échappé ---------- */
function extInlineMd(t) {
  const codes = [];
  let s = esc(t).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, txt, url) => `<a data-href="${url}" href="#">${txt}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, "$1<i>$2</i>")
    .replace(/(^|[^_\w])_([^_\s][^_]*)_(?!\w)/g, "$1<i>$2</i>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`);
}
function extMarkdown(src) {
  const lines = String(src || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  const isTable = (l) => /^\s*\|.*\|\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
  while (i < lines.length) {
    const l = lines[i];
    const fence = l.match(/^\s*```\s*([\w+-]*)/);
    if (fence) {
      const body = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++;
      const lang = fence[1] ? NotesCode.byExt(fence[1]) : null;
      const html = lang && lang.id !== "text" ? NotesCode.highlight(body.join("\n"), lang) : esc(body.join("\n"));
      out.push(`<pre class="ext-code">${html}</pre>`);
      continue;
    }
    const h = l.match(/^(#{1,4})\s+(.*)$/);
    if (h) { const n = Math.min(4, h[1].length + 1); out.push(`<h${n}>${extInlineMd(h[2])}</h${n}>`); i++; continue; }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(l)) { out.push("<hr>"); i++; continue; }
    if (isTable(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = cells(l);
      i += 2;
      const rows = [];
      while (i < lines.length && isTable(lines[i])) rows.push(cells(lines[i++]));
      out.push(`<div class="ext-table"><table><thead><tr>${head.map((c) => `<th>${extInlineMd(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${extInlineMd(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^\s*>/.test(l)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(`<blockquote>${extInlineMd(body.join(" "))}</blockquote>`);
      continue;
    }
    const li = l.match(/^(\s*)([-*•]|\d+[.)])\s+(.*)$/);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*•]|\d+[.)])\s+(.*)$/);
        if (m && /\d/.test(m[2]) === ordered) { items.push([m[1].length >= 2, m[3]]); i++; }
        else if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && items.length) { items[items.length - 1][1] += " " + lines[i].trim(); i++; }
        else break;
      }
      const tag = ordered ? "ol" : "ul";
      out.push(`<${tag}>${items.map(([sub, t]) => `<li${sub ? ' class="sub"' : ""}>${extInlineMd(t)}</li>`).join("")}</${tag}>`);
      continue;
    }
    if (!l.trim()) { i++; continue; }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*```|\s*>|\s*([-*•]|\d+[.)])\s|\s*\|)/.test(lines[i])) para.push(lines[i++].trim());
    if (!para.length) para.push(lines[i++].trim());
    out.push(`<p>${extInlineMd(para.join(" "))}</p>`);
  }
  return out.join("");
}
