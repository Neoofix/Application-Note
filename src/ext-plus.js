"use strict";
/* ================== Suite de l'API des extensions ==================
   notes.side     volet à côté de l'éditeur (duo.js) : autre note, ou ce que l'extension y dessine
   notes.viewers  lecteurs de fichiers d'une extension, avant celui de Notes (lecteur.js) ; `open` rend faux pour laisser la place
   notes.menus    lignes ajoutées au menu d'un onglet ou de l'arbre du projet
   notes.phone    photos, textes et notes échangés avec un téléphone (QR code, réseau local : telephone.js)
   notes.notify   notification du système
   notes.audio    sons rangés à côté des notes, micro réservé (audio.rs)
   notes.keepAwake / notes.window.onClosing : pas de mise en veille ; prévenir avant de fermer Notes
   notes.share    ce qu'une extension met à disposition des autres
   notes.views    vue à la place de l'éditeur, avec son onglet (comme le tableau des tâches)
   notes.tasks    tâches des notes et du projet ouvert ; notes.reminders : rappels des notes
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
  return v.open(String(path), o) !== false;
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

/** Nom d'une icône de Notes ou des extensions, utilisable par `svg` (sinon `other`). */
function extIconName(name, other) {
  if (!ICONS[name] && EXT_ICONS[name]) ICONS[name] = EXT_ICONS[name];
  return ICONS[name] ? name : other;
}
/* ---------- vues à la place de l'éditeur ---------- */
const extViews = { list: [], shown: null, back: null };
/** Une seule vue à la fois ; ouvrir une note la cache, son onglet y revient. */
function viewShow(v) {
  if (extViews.shown === v) return;
  noteToFront();
  extViews.back = editorCover();
  extViews.shown = v;
  v.open = true;
  if (!v.el) {
    v.el = document.createElement("section");
    v.el.className = "ext-view";
    v.el.setAttribute("aria-label", v.title);
    $("page").closest(".duo").before(v.el);
    v.render(v.el);
  }
  v.el.hidden = false;
  document.querySelector(".main").classList.add("view-open");
  tabsRender();
  v.onShow();
}
/** Retour à l'éditeur ; l'onglet de la vue reste. */
function viewHide() {
  const v = extViews.shown;
  if (!v) return;
  extViews.shown = null;
  v.el.hidden = true;
  document.querySelector(".main").classList.remove("view-open");
  extViews.back();
  tabsRender();
  v.onHide();
}
function viewClose(v) {
  v.open = false;
  if (extViews.shown === v) viewHide(); else tabsRender();
}
/** Ferme l'onglet d'une vue (un fichier du lecteur a sa façon de se fermer). */
const viewEnd = (v) => (v.close ? v.close() : viewClose(v));
/** Retour à la note, le curseur là où il était. */
function viewLeave() {
  viewHide();
  if (el.sheet.hidden || !active()) return;
  if (isPlainNote(active())) code.focus(); else restoreSelection();
}
tabsExtras.push(() => extViews.list.filter((v) => v.open).map((v) => ({ name: v.title, icon: v.icon, tip: v.tooltip, cls: v.cls, on: extViews.shown === v, open: () => viewShow(v), close: () => viewEnd(v) })));
window.addEventListener("keydown", (e) => {
  const v = extViews.shown, ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (!v || !ctrl || e.altKey || document.querySelector(".backdrop, .tour, .np-menu")) return;
  let act = null;
  if (e.key === "Tab") act = () => { if (tabsEnabled()) tabsCycle(e.shiftKey ? -1 : 1); else viewHide(); };
  else if (!e.shiftKey && k === "w") act = () => viewEnd(v);
  // l'éditeur est caché derrière : ses raccourcis ne doivent pas y écrire
  else if ((!e.shiftKey && ["f", "h", "k"].includes(k)) || (e.shiftKey && e.code === "Digit9")) act = () => {};
  if (!act) return;
  e.preventDefault();
  e.stopPropagation();
  act();
}, true);
// après la vue elle-même, qui peut garder ces touches pour elle (preventDefault)
window.addEventListener("keydown", (e) => {
  const v = extViews.shown;
  if (!v || e.defaultPrevented || !(v.el.contains(e.target) || e.target === document.body) || document.querySelector(".backdrop, .tour, .np-menu")) return;
  if (e.key === "Escape") { e.preventDefault(); viewLeave(); }
  // sinon la webview annulerait la dernière frappe de la note cachée
  else if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key) && !e.target.closest?.("input, textarea")) e.preventDefault();
});

/* ---------- bibliothèques ---------- */
const extLibs = {
  /** PDF.js : { lib, options } ; `lib.getDocument({ data, ...options })`. */
  async pdfjs() {
    const base = new URL("vendor/pdfjs/", document.baseURI).href;
    const lib = await import(base + "pdf.min.mjs");
    lib.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
    return { lib, options: { standardFontDataUrl: base + "standard_fonts/", wasmUrl: base + "wasm/", isEvalSupported: false, enableXfa: false } };
  },
  /** Encodeur MP3 (LAME) : adresse du fichier à donner à `new Worker` et à `audioWorklet.addModule` (mp3-worker.js). */
  async mp3() { return { url: new URL("mp3-worker.js", document.baseURI).href }; },
};
const extLibWait = {};

/* ---------- avant de fermer Notes ---------- */
const extClosing = [];
// Notes qui reste dans la zone de notification ne ferme rien : pas de question
const extBeforeClose = beforeWindowClose;
beforeWindowClose = async function () {
  if (!(state.trayOk && state.settings.tray)) for (const fn of [...extClosing]) if ((await fn()) === false) return true;
  return extBeforeClose();
};

/** Extension qui se sert du micro (la dictée attend, et inversement : dictBlocked). */
let extMic = null;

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

  api.views = Object.freeze({
    /** Vue à la place de l'éditeur : { title, icon, tooltip, render(el), onShow, onHide }. */
    create(o = {}) {
      need(o.render, "views.create");
      if (!alive()) return null;
      const cb = (f, w) => (typeof f === "function" ? extGuard(rt, f, `views.${w}`) : () => {});
      const v = { title: String(o.title || ext.name), icon: extIconName(o.icon, "puzzle"), tooltip: String(o.tooltip || o.title || ext.name), el: null, open: false, render: extGuard(rt, o.render, "views.render"), onShow: cb(o.onShow, "onShow"), onHide: cb(o.onHide, "onHide") };
      extViews.list.push(v);
      const undo = extTrack(rt, () => { viewClose(v); v.el?.remove(); extViews.list = extViews.list.filter((x) => x !== v); });
      const show = () => { if (alive() && extViews.list.includes(v)) viewShow(v); }, hide = () => { if (extViews.shown === v) viewLeave(); };
      return Object.freeze({
        show,
        /** Retour à la note ; l'onglet reste. */
        hide,
        /** Retour à la note, sans l'onglet. */
        close: () => { if (extViews.shown === v) viewLeave(); viewClose(v); },
        toggle: () => (extViews.shown === v ? hide() : show()),
        update(x = {}) { if (x.title) v.title = String(x.title); if (x.tooltip) v.tooltip = String(x.tooltip); if (x.icon) v.icon = extIconName(x.icon, v.icon); tabsRender(); },
        get visible() { return extViews.shown === v; },
        get el() { return v.el; },
        dispose: undo.dispose,
      });
    },
  });

  // objet donné à l'extension -> tâche du tableau (kanban.js), qui sait où l'écrire
  const kbTask = new WeakMap(), task = (t) => { const i = kbTask.get(t); if (!i) throw new Error("tasks : cette tâche ne vient pas de tasks.list()."); return i; };
  api.tasks = Object.freeze({
    /** Tâches des notes et du projet ouvert : { tasks: [{ text, due, state, where, note, path, line }], error, more, unread }. Jamais les notes verrouillées. */
    async list() {
      const { items, res, error } = await kbCollect("all");
      return { error, more: !!res.more, unread: res.unread || 0, tasks: items.map((i) => { const t = Object.freeze({ text: i.text, due: i.due || null, state: i.state, where: i.where, note: i.note ?? null, path: i.path || null, line: i.src === "file" ? i.line : i.idx }); kbTask.set(t, i); return t; }) };
    },
    /** « todo », « doing » ou « done ». Seule la ligne de la tâche change. Renvoie `true` si c'est écrit. */
    setState(t, state) {
      if (!KB_LABEL[state]) throw new Error("tasks.setState : « todo », « doing » ou « done ».");
      return alive() ? kbWriteState(task(t), state) : Promise.resolve(false);
    },
    /** Change l'échéance (AAAA-MM-JJ, ou null pour l'enlever). */
    setDue(t, due) {
      if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error("tasks.setDue : une date AAAA-MM-JJ.");
      const i = task(t);
      return alive() ? kbRewrite(i, kbCompose(i.raw, kbSplitDue(i.raw).text, due || "")) : Promise.resolve(false);
    },
    /** Ouvre la note à la tâche. */
    open: (t) => kbGo(task(t)),
    /** Ajoute une tâche dans une note (`note` : son id), sinon dans la note « Tâches » (créée si besoin). */
    add(text, { due = "", note = null } = {}) {
      const n = note == null ? null : state.notes.find((x) => x.id === note);
      if (note != null && (!n || !kbRichNote(n))) return Promise.reject(new Error("tasks.add : cette note ne peut pas avoir de tâche."));
      if (!alive() || !kbOneLine(String(text))) return Promise.resolve(false);
      return kbRun(() => kbAddTask(n ? { kind: "note", id: n.id } : { kind: "tasks", root: state.settings.project || null }, "todo", kbCompose("", String(text), due)));
    },
    /** Cette note peut-elle avoir des tâches ? (ni verrouillée, ni de code, ni Office, ni en lecture seule) */
    allowed: (id) => { const n = state.notes.find((x) => x.id === id); return !!n && kbRichNote(n); },
  });
  api.reminders = Object.freeze({
    /** Rappels des notes : [{ note, title, at (ms), repeat: "" | "day" | "week" }]. */
    list: () => state.notes.filter((n) => n.remind).map((n) => ({ note: n.id, title: n.title.trim() || "Sans titre", at: n.remind.at, repeat: n.remind.repeat || "" })),
    /** Met (ou, avec `at` null, retire) le rappel d'une note. */
    set: (note, at, repeat = "") => (alive() ? setReminder(+note, at == null ? null : +at, repeat || null) : Promise.resolve(false)),
    /** Fenêtre « Me rappeler cette note », avec une date proposée. */
    edit: (note, { at = null } = {}) => (alive() ? reminderDialog(+note, at) : Promise.resolve()),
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

  const root = () => state.settings.project || null;
  const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); return btoa(s); };
  api.audio = Object.freeze({
    /** Fichier .mp3 vide rangé à côté de la note ouverte ; renvoie { noteId, src } (src : à mettre dans un lien `wiki:`). */
    async create(name) {
      const n = active();
      if (!n || !alive()) throw new Error("Ouvre d'abord une note.");
      return { noteId: n.id, src: await invoke("audio_create", { id: n.id, name: String(name), root: root() }) };
    },
    /** Ajoute des octets (Uint8Array) à la fin du son ; renvoie sa taille. */
    append: ({ noteId, src }, bytes) => invoke("audio_append", { id: noteId, src, root: root(), data: b64(bytes) }),
    /** Sons d'une note : [{ src, path, size, table }], null à la place d'un son introuvable. */
    info: (noteId, srcs) => invoke("audio_info", { id: noteId, srcs, root: root() }),
    /** Contenu d'un son (Blob). */
    async read({ noteId, src }) {
      const type = { mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", aac: "audio/aac", webm: "audio/webm" }[extOf(src)] || "";
      return new Blob([await invoke("audio_read", { id: noteId, src, root: root() })], { type });
    },
    /** Table des moments gardée à côté du son : { m: [{ t, n, x }] } (`x`, le texte, est effacé si la note est verrouillée). */
    saveTable: ({ noteId, src }, table) => invoke("audio_table", { id: noteId, src, root: root(), table }),
    /** Met le son dans la Corbeille. */
    remove: ({ noteId, src }) => invoke("audio_remove", { id: noteId, src, root: root() }),
    /** Réserve le micro : { dispose() }, ou null s'il sert déjà (dictée, autre extension). */
    microphone() {
      if (!alive() || extMic || (typeof dict !== "undefined" && (dict.state || dict.asking))) return null;
      extMic = ext.name;
      return extTrack(rt, () => { extMic = null; });
    },
    /** Page « Microphone » des Paramètres de Windows. */
    openSettings: () => invoke("open_windows_settings", { page: "microphone" }).catch((e) => toast(String(e), "error")),
  });

  /** L'ordinateur ne se met pas en veille tout seul jusqu'à dispose(). */
  api.keepAwake = () => {
    if (!alive()) return EXT_NOOP;
    invoke("keep_awake", { on: true }).catch(() => {});
    return extTrack(rt, () => { invoke("keep_awake", { on: false }).catch(() => {}); });
  };
  api.window = Object.freeze({
    ...api.window,
    /** Avant de fermer Notes : `fn` peut demander ; elle renvoie (ou promet) false pour rester. */
    onClosing(fn) {
      need(fn, "window.onClosing");
      if (!alive()) return EXT_NOOP;
      const f = extGuard(rt, fn, "window.onClosing");
      extClosing.push(f);
      return extTrack(rt, () => { const i = extClosing.indexOf(f); if (i >= 0) extClosing.splice(i, 1); });
    },
  });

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
    /** Écrit un fichier (Uint8Array) en entier ou pas du tout ; celui qu'il remplace part dans la Corbeille. */
    async replaceBytes(path, bytes) { await invoke("fs_replace_bytes", { path: String(path), data: b64(bytes) }); if (state.settings.project) loadTree(); },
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
    /** Menu à cet endroit ({ x, y } ou un élément) : [{ label, icon, key, check, disabled, run }], null = trait. */
    menu(items, at) {
      if (!alive()) return;
      openMenu(items.map((i) => (i ? { label: String(i.label), icon: extIconName(i.icon), key: i.key, check: i.check, disabled: !!i.disabled, kind: i.danger ? "danger" : "", fn: extGuard(rt, need(i.run, "ui.menu"), `menu « ${i.label} »`) } : null)), at, "left");
    },
    /** Fenêtre « Ouvrir » : chemin choisi, ou null. */
    pickFile: (o = {}) => invoke("pick_file", { title: String(o.title || "Choisir un fichier"), label: String(o.label || "Fichiers"), extensions: (o.extensions || []).map(String) }),
  });
}

/* ---------- beaucoup de boutons d'extensions : les suivants derrière un seul bouton ---------- */
const EXT_BAR_MAX = 4;
const extMore = document.createElement("button");
extMore.type = "button";
extMore.id = "btnExtMore";
extMore.className = "icon-btn";
extMore.dataset.tip = "Autres extensions";
extMore.setAttribute("aria-haspopup", "menu");
extMore.innerHTML = svg("puzzle");
/** Au-delà de quatre : les trois premiers restent (dans l'ordre choisi par l'utilisateur), les autres vont dans le menu. */
function extBarFold() {
  const host = document.querySelector(".topbar .actions");
  if (!host) return;
  const all = [...host.querySelectorAll(".ext-tb:not(.perso-off)")].sort((a, b) => a.style.order - b.style.order);
  const from = all.length > EXT_BAR_MAX ? EXT_BAR_MAX - 1 : all.length;
  all.forEach((b, i) => { if (b.classList.contains("ext-folded") !== i >= from) b.classList.toggle("ext-folded", i >= from); });
  if (from === all.length) { extMore.remove(); return; }
  const last = all[all.length - 1];
  if (extMore.previousElementSibling !== last && !host.classList.contains("perso-bar")) last.after(extMore);
  else if (!extMore.isConnected) last.after(extMore);
}
extMore.addEventListener("click", () => {
  const list = [...document.querySelectorAll(".topbar .actions .ext-folded")];
  const split = (t) => t.split("\n")[0].match(/^(.*?)\s*(?:\(((?:Ctrl|Alt|Maj|F\d)[^)]*)\))?$/);
  openMenu(list.map((b) => { const [, label, key] = split(b.dataset.tip || b.getAttribute("aria-label") || "Extension"); return { label, key, icon: "puzzle", check: b.classList.contains("on") || undefined, fn: () => b.click() }; }), extMore);
  // la vraie icône de chaque bouton
  winBody().querySelectorAll(".np-menu .tm-item").forEach((m, i) => { const ic = list[i]?.querySelector("svg"); if (ic) m.querySelector("svg")?.replaceWith(ic.cloneNode(true)); });
});
{
  const host = document.querySelector(".topbar .actions");
  if (host) new MutationObserver((l) => { if (l.some((m) => [...m.addedNodes, ...m.removedNodes].some((n) => n.classList?.contains("ext-tb")))) extBarFold(); }).observe(host, { childList: true });
}
