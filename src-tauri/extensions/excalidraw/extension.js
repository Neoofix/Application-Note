// Excalidraw — extension officielle de Notes (par Neoofix).
// Ouvre les fichiers .excalidraw dans un vrai tableau blanc Excalidraw : croquis, schémas à main levée,
// flèches, texte, images. Le dessin est enregistré au format Excalidraw (JSON), comme sur excalidraw.com.
// Exemple d'utilisation de l'API : notes.editors (éditeur pour un type de fichier), réglages, stockage,
// commandes, notes.fs, notes.project, notes.ui.addStyle.
//
// Comment c'est fait : Excalidraw est une bibliothèque React. Elle est chargée depuis le CDN esm.sh
// (versions figées ci-dessous) dans une <iframe> isolée (sandbox « allow-scripts », SANS « allow-same-origin ») :
// le code téléchargé ne peut ni lire Notes ni appeler ses commandes. Les deux côtés ne se parlent que
// par messages (postMessage), et Notes ne croit que les messages qui viennent de SON iframe.

if (!notes.editors) {
  throw new Error("Cette version de Notes ne sait pas encore ouvrir les dessins : mets Notes à jour (Paramètres › Mises à jour).");
}

/* ---------- versions figées et adresses ---------- */
const VERSION_EXCALIDRAW = "0.18.1";
const VERSION_REACT = "19.2.9";
const CDN = "https://esm.sh";
/** Dossier des fichiers d'Excalidraw (code, styles, polices). */
const PAQUET = `${CDN}/@excalidraw/excalidraw@${VERSION_EXCALIDRAW}/dist/prod/`;
/** Délai avant d'annoncer qu'Excalidraw n'a pas pu se charger. */
const DELAI_CHARGEMENT = 20000;
/** Champ « source » des fichiers enregistrés. */
const SOURCE = "Notes (Neoofix)";
/** Taille au-delà de laquelle la bibliothèque d'Excalidraw n'est plus gardée (stockage de l'extension). */
const BIBLIO_MAX = 2 * 1024 * 1024;

/** Dessin vide, au format Excalidraw. La grille n'est pas fixée : le réglage « grille » décide à l'ouverture. */
function sceneVide() {
  return JSON.stringify({ type: "excalidraw", version: 2, source: SOURCE, elements: [], appState: { viewBackgroundColor: "#ffffff" }, files: {} }, null, 2);
}

/** Lit le texte du fichier : { scene } (null si vide) ou { erreur } pour un fichier qui n'est pas un dessin. */
function lireFichier(texte) {
  const t = String(texte ?? "").replace(/^﻿/, "");
  if (!t.trim()) return { scene: null };
  let d;
  try {
    d = JSON.parse(t);
  } catch (e) {
    return { erreur: `le texte n'est pas du JSON valide (${e.message}).` };
  }
  if (d && typeof d === "object" && d.type === "excalidrawlib") return { erreur: "c'est une bibliothèque Excalidraw (.excalidrawlib), pas un dessin." };
  if (!d || typeof d !== "object" || !Array.isArray(d.elements)) return { erreur: "il ne contient pas de dessin Excalidraw (pas de liste « elements »)." };
  const objet = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  return { scene: { elements: d.elements, appState: objet(d.appState), files: objet(d.files) } };
}

/* ======================================================================
   Page de l'iframe. Cette fonction n'est PAS lancée dans Notes : son texte est recopié dans
   la page de l'iframe (voir pageHtml), où elle tourne isolée, avec Excalidraw.
   ====================================================================== */
async function pageExcalidraw(cfg) {
  const parent = window.parent;
  const envoyer = (m) => parent.postMessage(m, "*"); // l'iframe n'a pas d'origine : « * » obligatoire
  let charge = false;
  const panne = (e) => { if (!charge) envoyer({ type: "erreur", message: String((e && (e.message || e.reason)) || e) }); };
  window.addEventListener("error", (e) => panne(e.error || e.message));
  window.addEventListener("unhandledrejection", (e) => panne(e.reason));

  let React, creerRacine, X;
  try {
    const [r, rd, x] = await Promise.all([import("react"), import("react-dom/client"), import(cfg.module)]);
    React = r.default || r;
    creerRacine = (rd.default || rd).createRoot;
    X = x;
  } catch (e) {
    envoyer({ type: "erreur", message: String((e && e.message) || e) });
    return;
  }

  const h = React.createElement;
  let api = null;
  let lectureSeule = false;
  let touche = false; // l'utilisateur a-t-il fait un geste depuis l'ouverture ?
  let derniere = ""; // dernier JSON connu (envoyé à Notes, ou celui du fichier à l'ouverture)
  let derniereCle = "";
  let minuterie = 0;
  let changerProps = null;

  /** JSON du dessin s'il a changé depuis la dernière fois, sinon null. */
  function capture() {
    if (!api || lectureSeule) return null;
    const elements = api.getSceneElements();
    const etat = api.getAppState();
    const fichiers = api.getFiles();
    const cle = [X.hashElementsVersion(elements), Object.keys(fichiers).length, etat.viewBackgroundColor, etat.gridModeEnabled, etat.gridSize, etat.gridStep].join("|");
    if (cle === derniereCle) return null;
    derniereCle = cle;
    const json = X.serializeAsJSON(elements, etat, fichiers, "local");
    if (json === derniere) return null;
    derniere = json;
    // sans geste de l'utilisateur, ce n'est que la mise en place (polices…) : le fichier n'est pas touché
    return touche ? json : null;
  }
  function verifier() {
    clearTimeout(minuterie);
    minuterie = 0;
    const json = capture();
    if (json != null) envoyer({ type: "modif", json });
  }
  const plusTard = () => { clearTimeout(minuterie); minuterie = setTimeout(verifier, 350); };

  for (const ev of ["pointerdown", "keydown", "paste", "drop"]) window.addEventListener(ev, () => { touche = true; }, true);
  // fin d'un trait ou fenêtre quittée : envoyé tout de suite (rien ne se perd si on change de note)
  window.addEventListener("pointerup", () => setTimeout(verifier, 0), true);
  window.addEventListener("blur", verifier);

  // raccourcis de Notes (Ctrl+S, Ctrl+N, palette…) : renvoyés à Notes au lieu d'Excalidraw
  window.addEventListener("keydown", (e) => {
    if (e.getModifierState && e.getModifierState("AltGraph")) return; // AltGr (@, €, #…) sert à écrire
    const k = (e.key || "").toLowerCase();
    const ctrl = e.ctrlKey || e.metaKey;
    const champ = /^(input|textarea)$/i.test((e.target && e.target.tagName) || "");
    const pourNotes = /^f([1-9]|1[0-2])$/.test(k)
      || (ctrl && !e.altKey && !e.shiftKey && ["s", "n", "o", ","].includes(k))
      || (ctrl && e.shiftKey && !e.altKey && k === "p")
      || (ctrl && e.altKey && !champ && k.length === 1 && !["c", "v"].includes(k)); // Ctrl+Alt+C / V : styles d'Excalidraw
    if (!pourNotes) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    envoyer({ type: "touche", key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey });
  }, true);

  // liens (aide, éléments avec un lien) : ouverts par Notes dans le navigateur
  window.addEventListener("click", (e) => {
    const a = e.target && e.target.closest && e.target.closest("a[href]");
    if (a && /^https?:/i.test(a.href)) { e.preventDefault(); envoyer({ type: "lien", url: a.href }); }
  }, true);

  function App(p) {
    const [props, setProps] = React.useState(p.depart);
    changerProps = setProps;
    return h(X.Excalidraw, {
      excalidrawAPI: (a) => {
        if (api) return;
        api = a;
        charge = true;
        envoyer({ type: "charge" });
      },
      initialData: p.donnees,
      theme: props.theme,
      langCode: "fr-FR",
      viewModeEnabled: lectureSeule || undefined,
      UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: false, toggleTheme: false } },
      onChange: () => { if (!lectureSeule) plusTard(); },
      onLibraryChange: (items) => envoyer({ type: "bibliotheque", items }),
      onLinkOpen: (el, ev) => {
        if (/^https?:/i.test(el.link || "")) {
          ev.preventDefault();
          envoyer({ type: "lien", url: el.link });
        }
      },
    });
  }

  async function exporterSvg(id) {
    try {
      const elements = api ? api.getSceneElements() : [];
      if (!elements.length) { envoyer({ type: "svg", id, vide: true }); return; }
      const svg = await X.exportToSvg({
        elements,
        appState: { ...api.getAppState(), exportBackground: true, exportWithDarkMode: false, exportEmbedScene: false },
        files: api.getFiles(),
      });
      envoyer({ type: "svg", id, svg: new XMLSerializer().serializeToString(svg) });
    } catch (e) {
      envoyer({ type: "svg", id, erreur: String((e && e.message) || e) });
    }
  }

  function demarrer(m) {
    lectureSeule = !!m.lectureSeule;
    let scene = { elements: [], appState: {}, files: {} };
    if (m.scene) {
      try {
        scene = X.restore(m.scene, null, null);
      } catch (e) {
        envoyer({ type: "illisible", message: String((e && e.message) || e) });
      }
    }
    const etat = { ...(scene.appState || {}) };
    if (!m.scene || !("gridModeEnabled" in (m.scene.appState || {}))) etat.gridModeEnabled = !!m.grille;
    etat.zenModeEnabled = !!m.zen;
    if (m.nom) etat.name = m.nom;
    // point de départ : le dessin tel qu'Excalidraw l'enregistrerait (ouvrir ne modifie rien)
    try { derniere = X.serializeAsJSON(scene.elements || [], etat, scene.files || {}, "local"); } catch { derniere = ""; }
    const donnees = { elements: scene.elements, appState: etat, files: scene.files, libraryItems: m.bibliotheque || [], scrollToContent: true };
    creerRacine(document.getElementById("app")).render(h(App, { depart: { theme: m.theme }, donnees }));
  }

  window.addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data || {};
    if (m.type === "init" && !api && !changerProps) demarrer(m);
    else if (m.type === "theme") changerProps && changerProps((p) => ({ ...p, theme: m.theme }));
    else if (m.type === "zen") api && api.updateScene({ appState: { zenModeEnabled: !!m.zen } });
    else if (m.type === "vider") {
      clearTimeout(minuterie);
      minuterie = 0;
      envoyer({ type: "vide", id: m.id, json: capture() });
    }
    else if (m.type === "svg") exporterSvg(m.id);
  });
  envoyer({ type: "pret" });
}

/** Page HTML de l'iframe (srcdoc). */
function pageHtml(fond) {
  const carte = {
    imports: {
      "react": `${CDN}/react@${VERSION_REACT}`,
      "react/jsx-runtime": `${CDN}/react@${VERSION_REACT}/jsx-runtime`,
      "react-dom": `${CDN}/react-dom@${VERSION_REACT}?external=react`,
      "react-dom/client": `${CDN}/react-dom@${VERSION_REACT}/client?external=react`,
    },
  };
  const cfg = { module: `${PAQUET}index.js?external=react,react-dom` };
  const json = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  const fondSur = /^[#\w(),.%\s-]+$/.test(fond || "") ? fond : "#ffffff";
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<style>html,body{margin:0;height:100%;overflow:hidden;background:${fondSur}}#app{position:fixed;inset:0}</style>
<link rel="stylesheet" href="${PAQUET}index.css">
<script>window.EXCALIDRAW_ASSET_PATH=${json(PAQUET)};window.EXCALIDRAW_EXPORT_SOURCE=${json(SOURCE)};</script>
<script type="importmap">${json(carte)}</script>
</head><body><div id="app"></div>
<script type="module">(${pageExcalidraw.toString()})(${json(cfg)});</script>
</body></html>`;
}

/* ======================================================================
   Côté Notes : l'éditeur de dessins
   ====================================================================== */
notes.ui.addStyle(`
.xd-root { position: relative; display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 320px; }
.xd-notice { display: flex; align-items: center; gap: 10px; padding: 8px 12px; font-size: 13px; color: var(--text);
  background: var(--surface-2); border-bottom: 1px solid var(--line); }
.xd-notice span { flex: 1; }
.xd-stage { position: relative; flex: 1; min-height: 0; }
.xd-frame { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: var(--bg); }
.xd-cover { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 12px; padding: 24px; text-align: center; color: var(--muted); background: var(--bg); }
.xd-cover h3 { margin: 0; color: var(--text); font-size: 17px; }
.xd-cover p { margin: 0; max-width: 520px; line-height: 1.5; }
.xd-cover code { font-size: 12px; color: var(--faint); max-width: 520px; overflow-wrap: anywhere; }
.xd-btns { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.xd-spin { width: 28px; height: 28px; border-radius: 50%; border: 3px solid var(--line); border-top-color: var(--accent);
  animation: xd-tour 0.9s linear infinite; }
@keyframes xd-tour { to { transform: rotate(360deg); } }
.xd-raw { position: absolute; inset: 0; display: flex; flex-direction: column; background: var(--bg); }
.xd-raw-head { display: flex; align-items: center; gap: 10px; padding: 8px 12px; color: var(--muted); font-size: 13px;
  border-bottom: 1px solid var(--line); }
.xd-raw-head span { flex: 1; }
.xd-raw textarea { flex: 1; resize: none; border: 0; outline: 0; padding: 12px 16px; background: var(--bg); color: var(--text);
  font: 13px/1.5 Consolas, "Cascadia Mono", monospace; white-space: pre; }
`);

/** Dessins ouverts (normalement un seul) ; le dernier ouvert est celui des commandes. */
const ouverts = new Set();
let courant = null;

const reglageTheme = () => notes.settings.get("theme");
let bibliotheque = notes.storage.get("bibliotheque", []);
let biblioTropGrosse = false;
function garderBibliotheque(items) {
  if (!Array.isArray(items)) return;
  const json = JSON.stringify(items);
  if (json === JSON.stringify(bibliotheque)) return;
  if (json.length > BIBLIO_MAX) {
    if (!biblioTropGrosse) notes.toast("Bibliothèque Excalidraw trop grosse pour être gardée (plus de 2 Mo) : retire des éléments.", "error");
    biblioTropGrosse = true;
    return;
  }
  biblioTropGrosse = false;
  bibliotheque = items;
  notes.storage.set("bibliotheque", items);
}

function bouton(texte, principal, action) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = principal ? "btn primary" : "btn";
  b.textContent = texte;
  b.addEventListener("click", action);
  return b;
}

/** Ouvre un dessin dans el. Renvoie { dispose, flush, exporterSvg }. */
function monter(el, doc) {
  const lu = lireFichier(doc.text);
  let sombre = !!doc.dark;
  let iframe = null;
  let attente = 0;
  let pret = false;
  let fini = false;
  let numero = 0;
  const reponses = new Map(); // id -> resolve (vider, svg)

  el.textContent = "";
  const racine = document.createElement("div");
  racine.className = "xd-root";
  const scene = document.createElement("div");
  scene.className = "xd-stage";

  // fichier qui n'est pas un dessin : page blanche + bandeau (le texte n'est remplacé que si on dessine)
  if (lu.erreur) {
    const bandeau = document.createElement("div");
    bandeau.className = "xd-notice";
    const s = document.createElement("span");
    s.textContent = `Ce fichier n'est pas un dessin Excalidraw valide : ${lu.erreur} Une page blanche est affichée ; le fichier n'est pas modifié tant que tu ne dessines pas.`;
    bandeau.append(s, bouton("Voir le texte", false, () => montrerTexte()));
    racine.appendChild(bandeau);
  }
  racine.appendChild(scene);
  el.appendChild(racine);

  const themeVoulu = () => {
    const r = reglageTheme();
    return r === "light" || r === "dark" ? r : (sombre ? "dark" : "light");
  };
  const fond = () => { try { return (doc.colors && doc.colors().bg) || ""; } catch { return ""; } };
  const envoyer = (m) => { if (iframe && iframe.contentWindow) iframe.contentWindow.postMessage(m, "*"); };

  /* ----- écrans par-dessus l'iframe ----- */
  let couverture = null;
  function couvrir(contenu) {
    if (couverture) couverture.remove();
    couverture = null;
    if (!contenu) return;
    couverture = document.createElement("div");
    couverture.className = "xd-cover";
    couverture.append(...contenu);
    scene.appendChild(couverture);
  }
  function elem(tag, texte) {
    const e = document.createElement(tag);
    e.textContent = texte;
    return e;
  }
  function ecranAttente() {
    const spin = document.createElement("div");
    spin.className = "xd-spin";
    couvrir([spin, elem("p", "Chargement d'Excalidraw…")]);
  }
  function ecranPanne(detail) {
    clearTimeout(attente);
    if (iframe) { iframe.remove(); iframe = null; }
    pret = false;
    for (const r of reponses.values()) r(null);
    reponses.clear();
    const btns = document.createElement("div");
    btns.className = "xd-btns";
    btns.append(bouton("Réessayer", true, () => charger()), bouton("Ouvrir en texte", false, () => montrerTexte()));
    const parts = [
      elem("h3", "Excalidraw n'a pas pu se charger"),
      elem("p", "La première ouverture d'un dessin a besoin d'Internet : Excalidraw est téléchargé depuis esm.sh, puis gardé en cache. Vérifie ta connexion, puis réessaie."),
      btns,
      elem("p", "Pour modifier ce fichier comme du texte, désactive l'extension Excalidraw (Paramètres › Extensions)."),
    ];
    if (detail) parts.splice(2, 0, elem("code", detail));
    couvrir(parts);
  }
  let brut = null;
  function montrerTexte() {
    if (brut) return;
    brut = document.createElement("div");
    brut.className = "xd-raw";
    const tete = document.createElement("div");
    tete.className = "xd-raw-head";
    tete.append(elem("span", `Texte de « ${doc.name || "dessin"} » (lecture seule)`), bouton("Fermer", false, () => { brut.remove(); brut = null; }));
    const zone = document.createElement("textarea");
    zone.readOnly = true;
    zone.spellcheck = false;
    zone.value = String(doc.text ?? "");
    brut.append(tete, zone);
    scene.appendChild(brut);
  }

  /* ----- l'iframe ----- */
  function charger() {
    if (fini) return;
    if (iframe) iframe.remove();
    pret = false;
    ecranAttente();
    iframe = document.createElement("iframe");
    iframe.className = "xd-frame";
    iframe.title = "Dessin Excalidraw";
    // pas de « allow-same-origin » : la page n'a aucun accès à Notes
    iframe.setAttribute("sandbox", "allow-scripts allow-downloads");
    iframe.setAttribute("allow", "clipboard-read; clipboard-write");
    iframe.srcdoc = pageHtml(fond());
    scene.insertBefore(iframe, scene.firstChild);
    clearTimeout(attente);
    attente = setTimeout(() => ecranPanne("Pas de réponse après 20 secondes."), DELAI_CHARGEMENT);
  }

  function surMessage(e) {
    if (!iframe || e.source !== iframe.contentWindow) return;
    const m = e.data;
    if (!m || typeof m !== "object") return;
    switch (m.type) {
      case "pret":
        envoyer({
          type: "init",
          scene: lu.scene,
          theme: themeVoulu(),
          grille: !!notes.settings.get("grille"),
          zen: !!notes.settings.get("zen"),
          lectureSeule: !!doc.readonly,
          nom: String(doc.name || "").replace(/\.excalidraw$/i, ""),
          bibliotheque,
        });
        break;
      case "charge":
        pret = true;
        clearTimeout(attente);
        couvrir(null);
        break;
      case "erreur":
        if (!pret) ecranPanne(String(m.message || ""));
        break;
      case "illisible":
        notes.toast(`Dessin en partie illisible : ${m.message}`, "error");
        break;
      case "modif":
        if (typeof m.json === "string" && !doc.readonly) doc.setText(m.json);
        break;
      case "vide":
      case "svg": {
        const r = reponses.get(m.id);
        reponses.delete(m.id);
        if (r) r(m);
        break;
      }
      case "bibliotheque":
        garderBibliotheque(m.items);
        break;
      case "lien":
        if (/^https?:\/\//i.test(String(m.url))) notes.openUrl(String(m.url));
        break;
      case "touche":
        // raccourci de Notes tapé dans le dessin : rejoué dans Notes
        el.dispatchEvent(new KeyboardEvent("keydown", { key: String(m.key), code: String(m.code), ctrlKey: !!m.ctrlKey, shiftKey: !!m.shiftKey, altKey: !!m.altKey, metaKey: !!m.metaKey, bubbles: true, cancelable: true }));
        break;
    }
  }
  window.addEventListener("message", surMessage);

  /** Envoie une demande à l'iframe et attend sa réponse (null si pas de réponse à temps). */
  function demander(type, delai) {
    if (!pret || !iframe) return Promise.resolve(null);
    const id = ++numero;
    return new Promise((resolve) => {
      const t = setTimeout(() => { reponses.delete(id); resolve(null); }, delai);
      reponses.set(id, (m) => { clearTimeout(t); resolve(m); });
      envoyer({ type, id });
    });
  }

  const arreterTheme = typeof doc.onTheme === "function" ? doc.onTheme((d) => { sombre = !!d; envoyer({ type: "theme", theme: themeVoulu() }); }) : null;

  const instance = {
    doc,
    appliquerReglage(cle) {
      if (cle === "theme") envoyer({ type: "theme", theme: themeVoulu() });
      else if (cle === "zen") envoyer({ type: "zen", zen: !!notes.settings.get("zen") });
    },
    async flush() {
      const m = await demander("vider", 3000);
      if (m && typeof m.json === "string" && !doc.readonly && !fini) doc.setText(m.json);
    },
    exporterSvg: () => demander("svg", 30000),
    dispose() {
      if (fini) return;
      fini = true;
      clearTimeout(attente);
      window.removeEventListener("message", surMessage);
      if (typeof arreterTheme === "function") arreterTheme();
      for (const r of reponses.values()) r(null);
      reponses.clear();
      if (iframe) { iframe.remove(); iframe = null; }
      racine.remove();
      ouverts.delete(instance);
      if (courant === instance) courant = [...ouverts].pop() || null;
    },
  };
  ouverts.add(instance);
  courant = instance;
  charger();
  return instance;
}

notes.editors.register({
  id: "excalidraw",
  label: "Dessin Excalidraw",
  extensions: ["excalidraw"],
  newFile: {
    name: "Dessin Excalidraw",
    ext: "excalidraw",
    description: "Croquis, schéma à main levée (.excalidraw)",
    icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17c2-3 4-3 6-1s4 2 6-1"/><path d="m14 4 6 6-8 8H6v-6z"/></svg>',
    content: sceneVide(),
  },
  mount(el, doc) {
    const i = monter(el, doc);
    return { dispose: () => i.dispose(), flush: () => i.flush() };
  },
});

notes.settings.onChange((cle) => { for (const i of ouverts) i.appliquerReglage(cle); });

/* ---------- commandes ---------- */
notes.commands.register("nouveau", "Excalidraw : nouveau dessin", async () => {
  let dossier = notes.project.root();
  if (!dossier) {
    dossier = await notes.ui.pickFolder("Où créer le dessin ?");
    if (!dossier) return;
  }
  const nom = await notes.ui.prompt("Nom du dessin :", { title: "Nouveau dessin Excalidraw", value: "Dessin", ok: "Créer" });
  if (nom == null) return;
  const base = nom.trim().replace(/\.excalidraw$/i, "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/[. ]+$/, "").trim() || "Dessin";
  let chemin = notes.fs.join(dossier, `${base}.excalidraw`);
  for (let n = 2; await notes.fs.exists(chemin); n++) chemin = notes.fs.join(dossier, `${base} ${n}.excalidraw`);
  await notes.fs.write(chemin, sceneVide());
  await notes.project.open(chemin);
});

notes.commands.register("svg", "Excalidraw : exporter en SVG", async () => {
  const i = courant;
  if (!i) {
    notes.toast("Ouvre d'abord un dessin Excalidraw.", "info");
    return;
  }
  const r = await i.exporterSvg();
  if (!r) { notes.toast("Le dessin n'est pas encore chargé.", "info"); return; }
  if (r.vide) { notes.toast("Le dessin est vide : rien à exporter.", "info"); return; }
  if (r.erreur || !r.svg) { notes.toast(`Export SVG impossible : ${r.erreur || "réponse vide"}`, "error"); return; }
  const chemin = i.doc.path;
  if (!chemin) {
    // dessin pas encore enregistré : pas de dossier où écrire, le SVG va dans le presse-papiers
    await navigator.clipboard.writeText(r.svg);
    notes.toast("Dessin pas encore enregistré : le SVG est copié dans le presse-papiers.", "ok");
    return;
  }
  const cible = /\.excalidraw$/i.test(chemin) ? chemin.replace(/\.excalidraw$/i, ".svg") : `${chemin}.svg`;
  const nom = cible.split(/[\\/]/).pop();
  if (await notes.fs.exists(cible) && !(await notes.ui.confirm(`« ${nom} » existe déjà. Le remplacer ?`, { title: "Exporter en SVG", ok: "Remplacer" }))) return;
  await notes.fs.write(cible, r.svg);
  notes.toast(`Exporté : ${nom}`, "ok");
});
