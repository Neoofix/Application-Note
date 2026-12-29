"use strict";
/* ================== Suite de l'API des extensions ==================
   notes.side     volet à côté de l'éditeur (duo.js) : autre note, ou ce que l'extension y dessine
   notes.viewers  lecteurs de fichiers que Notes n'ouvre pas (PDF…), depuis l'arbre et les [[liens]]
   notes.menus    lignes ajoutées au menu d'un onglet ou de l'arbre du projet
   notes.phone    photos, textes et notes échangés avec un téléphone (QR code, réseau local : telephone.js)
   notes.notify   notification du système
   notes.share    ce qu'une extension met à disposition des autres
   notes.mini     petite fenêtre au premier plan, même si Notes est réduite (mini.js)
   notes.hotkeys  raccourcis qui marchent dans tout l'ordinateur (mini.js)
   notes.sandbox  matières, outils et effets du bac à sable (sable.js)
   notes.lib      bibliothèques livrées avec Notes (src/vendor), chargées à la demande
   Guide : src-tauri/extensions/GUIDE.md. */

const extViewers = [];
const extMenus = [];
const extShared = new Map();

/** Ouvre un fichier avec le lecteur d'une extension ; faux si aucune ne sait le faire. */
function extView(path, o = {}) {
  const e = extOf(path), v = extViewers.find((x) => x.extensions.includes(e));
  if (!v) return false;
  v.open(String(path), o);
  return true;
}
/** Lignes de menu des extensions, au format d'`openMenu`. */
function extMenuItems(where, ctx) {
  const out = [];
  for (const m of extMenus.filter((x) => x.where === where)) {
    const items = m.items(Object.freeze({ ...ctx }));
    for (const it of Array.isArray(items) ? items : items ? [items] : []) {
      if (!it || !it.label || typeof it.run !== "function") continue;
      out.push({ label: String(it.label), icon: ICONS[it.icon] ? it.icon : "puzzle", fn: extGuard(m.rt, it.run, `menu « ${it.label} »`) });
    }
  }
  return out;
}

/* ---------- bibliothèques ---------- */
const extLibs = {
  /** PDF.js : { lib, options } ; `lib.getDocument({ data, ...options })`. */
  async pdfjs() {
    const base = new URL("vendor/pdfjs/", document.baseURI).href;
    const lib = await import(base + "pdf.min.mjs");
    lib.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
    return { lib, options: { standardFontDataUrl: base + "standard_fonts/", wasmUrl: base + "wasm/", isEvalSupported: false, enableXfa: false } };
  },
};
const extLibWait = {};

function extPlusApi(rt, alive, api) {
  const { ext } = rt;
  const need = (fn, what) => { if (typeof fn !== "function") throw new Error(`${what} : il faut une fonction.`); return fn; };
  const place = (p) => (p === "left" || p === "right" ? p : undefined);

  api.side = Object.freeze({
    /** Montre un élément à côté de l'éditeur : { title, icon, el, actions, place, onClose }. */
    open(o = {}) {
      if (!alive()) return null;
      if (!(o.el instanceof Element)) throw new Error("side.open : il faut un élément (el).");
      let undo = null;
      const h = duoOpen({ title: o.title || ext.name, icon: ICONS[o.icon] ? o.icon : "puzzle", el: o.el, place: place(o.place), onClose: () => { if (undo) undo.dispose(); if (o.onClose) extGuard(rt, o.onClose, "side.onClose")(); } });
      const acts = duo.heads.side.querySelector(".duo-acts");
      for (const a of o.actions || []) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "mini-btn"; b.dataset.tip = String(a.label); b.setAttribute("aria-label", String(a.label));
        b.innerHTML = svg(ICONS[a.icon] ? a.icon : "puzzle");
        b.addEventListener("click", extGuard(rt, need(a.run, "side.open, actions"), `bouton « ${a.label} »`));
        acts.append(b);
      }
      undo = extTrack(rt, () => h.close());
      return h;
    },
    /** Met une autre note à côté ; un clic dedans permet d'y écrire. */
    async openNote(id, o = {}) {
      if (!alive()) return null;
      let undo = null;
      const h = await duoOpenNote(+id, { place: place(o.place), scroll: +o.scroll || 0, onClose: () => { if (undo) undo.dispose(); if (o.onClose) extGuard(rt, o.onClose, "side.onClose")(); } });
      if (h) undo = extTrack(rt, () => h.close());
      return h;
    },
    close: () => duoClose(),
    /** Ce qui est à côté : { kind: "note", id } ou { kind: "view" }, sinon null. */
    current: () => (duo.view ? { kind: duo.view.kind, id: duo.view.kind === "note" ? duo.view.id : null, place: duo.flip ? "left" : "right" } : null),
    /** Un onglet glissé sur l'éditeur : fn(id de la note, "left" | "right"). */
    onTabDrop(fn) {
      need(fn, "side.onTabDrop");
      if (!alive()) return EXT_NOOP;
      const f = duoDropFn = extGuard(rt, fn, "side.onTabDrop");
      return extTrack(rt, () => { if (duoDropFn === f) duoDropFn = null; });
    },
  });

  api.viewers = Object.freeze({
    /** Lecteur de fichiers : { id, extensions: ["pdf"], open(chemin, { page }) }. */
    register(o = {}) {
      const list = (o.extensions || []).map((x) => String(x).toLowerCase().replace(/^\./, "")).filter(Boolean);
      if (!list.length) throw new Error("viewers.register : il faut des extensions de fichier.");
      need(o.open, "viewers.register");
      if (!alive()) return EXT_NOOP;
      const v = { extensions: list, open: extGuard(rt, o.open, "viewers.open") };
      extViewers.unshift(v);
      return extTrack(rt, () => { const i = extViewers.indexOf(v); if (i >= 0) extViewers.splice(i, 1); });
    },
  });

  api.menus = Object.freeze({
    /** Lignes de menu : add("tab" | "tree" | "note", (contexte) => [{ label, icon, run }]). */
    add(where, items) {
      if (!["tab", "tree", "note"].includes(where)) throw new Error("menus.add : « tab » (onglet), « tree » (arbre du projet) ou « note » (menu d'une note).");
      need(items, "menus.add");
      if (!alive()) return EXT_NOOP;
      const m = { rt, where, items: extGuard(rt, items, "menus.add") };
      extMenus.push(m);
      return extTrack(rt, () => { const i = extMenus.indexOf(m); if (i >= 0) extMenus.splice(i, 1); });
    },
  });

  api.phone = Object.freeze({
    /**
     * Affiche le QR code ; onReceive({ kind: "image", file }, { kind: "text", text } ou, avec `notes: true`,
     * { kind: "note", title, blocks, add, create(), insert() }). Renvoie le nombre d'envois.
     */
    receive(o = {}) {
      const fn = extGuard(rt, need(o.onReceive, "phone.receive"), "phone.onReceive");
      return alive() ? phoneDialog({ title: o.title, text: o.text, once: !!o.once, notes: !!o.notes, send: o.send != null ? +o.send : null, onReceive: async (item) => (alive() ? fn(item) : false) }) : Promise.resolve(0);
    },
  });

  api.notify = (title, body = "") => invoke("notify", { title: String(title), body: String(body) });

  api.share = Object.freeze({
    /** Met un objet à disposition des autres extensions, sous l'identifiant de celle-ci. */
    provide(o) {
      if (!alive()) return EXT_NOOP;
      extShared.set(ext.id, o);
      dispatchEvent(new CustomEvent("notes-share", { detail: ext.id }));
      return extTrack(rt, () => { if (extShared.get(ext.id) === o) { extShared.delete(ext.id); dispatchEvent(new CustomEvent("notes-share", { detail: ext.id })); } });
    },
    /** Objet donné par l'extension `id`, ou null si elle n'est pas là. */
    get: (id) => extShared.get(String(id)) || null,
  });

  api.mini = miniApi(rt, alive); // mini.js
  api.hotkeys = hotkeysApi(rt, alive);
  api.sandbox = bacApi(rt, alive); // bac à sable (sable.js)

  api.lib = (name) => {
    if (!Object.hasOwn(extLibs, name)) return Promise.reject(new Error(`Bibliothèque inconnue : « ${name} » (${Object.keys(extLibs).join(", ")}).`));
    return (extLibWait[name] ??= extLibs[name]().catch((e) => { delete extLibWait[name]; throw e; }));
  };

  api.notes = Object.freeze({
    ...api.notes,
    /** Texte (Markdown) des notes et du projet ouvert qui contiennent un de ces morceaux. Jamais les notes verrouillées. */
    texts: (needles = []) => invoke("texts_scan", { root: state.settings.project || null, needles: (Array.isArray(needles) ? needles : [needles]).map(String) }),
  });
  api.fs = Object.freeze({
    ...api.fs,
    /** Ouvre un fichier avec l'application de l'ordinateur. */
    openExternal: (path) => invoke("open_external", { path: String(path) }).catch((e) => toast(String(e), "error")),
  });
  // le curseur revient dans la note
  api.editor = Object.freeze({ ...api.editor, focus: () => duoFocusEditor() });
  api.images = Object.freeze({
    ...api.images,
    /** Ajoute des images (File ou chemins) dans la note ouverte, à la place du curseur. */
    async insert(items) {
      if (typeof noteToFront === "function") noteToFront();
      await addImages(Array.isArray(items) ? items : [items]);
    },
    allowed: () => imagesAllowed(active()) && !el.sheet.hidden,
  });
  api.ui = Object.freeze({
    ...api.ui,
    /** Fenêtre « Ouvrir » : chemin choisi, ou null. */
    pickFile: (o = {}) => invoke("pick_file", { title: String(o.title || "Choisir un fichier"), label: String(o.label || "Fichiers"), extensions: (o.extensions || []).map(String) }),
  });
}
