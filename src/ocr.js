"use strict";
/* ================== Images : ce que les extensions peuvent en faire ==================
   notes.ocr    : lire le texte d'une image (par Windows, sur l'ordinateur ; voir ocr.rs) ;
   notes.images : boutons dans la barre d'une image, liste des images, « montre-moi cette image ».
   Appelé par makeApi (extensions.js). L'extension officielle « Texte des images » s'en sert. */

EXT_ICONS.scan = '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8 9.5h8M12 9.5V16"/>';
EXT_ICONS.insertBelow = '<rect x="4" y="3" width="16" height="9" rx="2"/><path d="M4 17h16M4 21h10"/>';

const OCR_EXT = "neoofix.ocr";

/** Problème renvoyé par le Rust ({ code, message, page? }) -> erreur JavaScript. */
function ocrError(e) {
  if (e instanceof Error) return e;
  const err = new Error(String((e && e.message) || e));
  err.code = (e && e.code) || "other";
  err.page = (e && e.page) || null;
  return err;
}

/** Ce que l'extension veut lire -> source comprise par le Rust. */
async function ocrSource(x) {
  if (x === "clipboard") return { kind: "clipboard" };
  if (typeof x === "string") return /^data:/i.test(x) ? { kind: "data", data: x } : { kind: "file", path: x };
  if (x instanceof Blob) {
    if (x.size > IMG_MAX) throw new Error("Cette image est trop grande (20 Mo au plus).");
    return { kind: "data", data: await readAsDataUrl(x) };
  }
  if (x && x.noteId != null && x.src) {
    return /^data:/i.test(x.src) ? { kind: "data", data: x.src } : { kind: "note", id: x.noteId, src: x.src, root: state.settings.project || null };
  }
  throw new Error("ocr.read : donne une image de note, un chemin, un Blob, une adresse data: ou \"clipboard\".");
}

function extOcrApi() {
  return Object.freeze({
    /** { platform, supported, languages: [{ tag, name }], problem? } */
    info: () => invoke("ocr_info"),
    /** Lit une image ; renvoie { text, lang }. L'erreur a un `code` et parfois une `page` (« language »). */
    async read(image, o = {}) {
      try { return await invoke("ocr_read", { source: await ocrSource(image), lang: o.lang ? String(o.lang) : null }); } catch (e) { throw ocrError(e); }
    },
    /** Fenêtre « Choisir une image » : chemin, ou null. */
    pickFile: () => invoke("ocr_pick"),
    /** Page « Langue et région » des Paramètres de Windows. */
    openLanguageSettings: () => invoke("open_windows_settings", { page: "language" }),
  });
}

/* ---------- boutons d'extension dans la barre d'une image ---------- */

const imgActions = [];

/** Image choisie dans la note ouverte, telle que la voit une extension. */
function imageInfo(box) {
  const n = active();
  const noteId = n.id;
  return Object.freeze({
    noteId, src: box.dataset.img || "", alt: box.dataset.alt || "", readonly: !!n.readonly,
    /** Écrit un texte sous l'image (annulable). Renvoie false si l'image n'est plus là. */
    insertBelow(text) {
      if (state.activeId !== noteId || !box.isConnected || active()?.readonly) return false;
      imageInsertBelow(box, String(text));
      return true;
    },
  });
}

function imageInsertBelow(box, text) {
  selectImage(null);
  let line = box.nextElementSibling;
  const empty = line && line.tagName === "DIV" && !line.className && !line.dataset.src && !line.dataset.lock && line.textContent.replace(/\u200b/g, "") === "";
  if (!empty) { line = emptyLine(); box.after(line); }
  el.editor.focus({ preventScroll: true });
  placeCaret(line);
  text.replace(/\r/g, "").replace(/\s+$/, "").split("\n").forEach((part, i) => {
    if (i) document.execCommand("insertParagraph");
    if (part) document.execCommand("insertText", false, part);
  });
  checkEmpty();
  markDirty();
}

/** Remet les boutons des extensions dans la barre (seulement s'ils ont changé). */
function imageBarExt(bar) {
  const n = active();
  const list = imgActions.filter((a) => !(a.edits && n && n.readonly));
  const want = list.map((a) => a.key).join(" ");
  if (bar.dataset.ext === want) return;
  bar.dataset.ext = want;
  bar.querySelectorAll("[data-ext-action]").forEach((x) => x.remove());
  if (!list.length) return;
  const last = bar.querySelector('[data-a="del"]');
  for (const a of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mini-btn";
    b.dataset.extAction = a.key;
    b.dataset.tip = a.tooltip;
    b.setAttribute("aria-label", a.tooltip);
    b.innerHTML = `${extSvg(a.icon)}${a.label ? `<span>${esc(a.label)}</span>` : ""}`;
    bar.insertBefore(b, last);
  }
}
{
  const base = imageBar;
  // eslint-disable-next-line no-func-assign
  imageBar = function () {
    const fresh = !imgBar;
    const bar = base();
    if (fresh) {
      bar.addEventListener("click", async (e) => {
        const b = e.target.closest("[data-ext-action]");
        if (!b) return;
        e.stopImmediatePropagation(); // pas une action de Notes
        const a = imgActions.find((x) => x.key === b.dataset.extAction);
        if (!a || !imgSel || b.disabled) return;
        b.disabled = true;
        try { await a.run(imageInfo(imgSel)); } finally { b.disabled = false; }
      }, true);
    }
    imageBarExt(bar);
    return bar;
  };
}

/** Ouvre la note qui montre l'image et la sélectionne ; sans note : l'image dans son dossier. */
async function revealImage(image) {
  const at = image && image.note;
  if (!at) {
    if (image && image.path) await invoke("show_in_folder", { path: image.path });
    return;
  }
  if (at.id != null && state.notes.some((n) => n.id === at.id)) await selectNote(at.id);
  else {
    await flush();
    await openNoteQuiet(await invoke("open_path_cmd", { path: at.path }));
  }
  const box = [...el.editor.querySelectorAll(".img-block")].find((b) => b.dataset.img === at.src);
  if (!box) return;
  const go = () => { if (box.isConnected) { box.scrollIntoView({ block: "center" }); selectImage(box); } };
  const img = box.querySelector("img");
  if (img && img.complete && img.naturalWidth) go();
  else { box.scrollIntoView({ block: "center" }); if (img) img.addEventListener("load", go, { once: true }); }
}

function extImagesApi(rt, alive) {
  return Object.freeze({
    /** Bouton dans la barre affichée quand on clique sur une image. */
    addAction(o = {}) {
      if (!o.id || !/^[\w.-]+$/.test(String(o.id))) throw new Error("images.addAction : identifiant invalide (lettres, chiffres, - _ .).");
      if (typeof o.run !== "function") throw new Error("images.addAction : il faut une fonction (run).");
      if (!o.label && !o.tooltip) throw new Error("images.addAction : il faut un nom (label ou tooltip).");
      if (!alive()) return EXT_NOOP;
      const key = `${rt.ext.id}.${o.id}`;
      const a = { key, label: o.label ? String(o.label) : "", tooltip: String(o.tooltip || o.label), icon: String(o.icon || "image"), edits: !!o.edits, run: extGuard(rt, o.run, `bouton « ${o.label || o.tooltip} »`) };
      const old = imgActions.findIndex((x) => x.key === key);
      if (old >= 0) imgActions.splice(old, 1, a); else imgActions.push(a);
      const redraw = () => { if (imgBar) { delete imgBar.dataset.ext; if (imgSel) placeImageBar(); else imageBarExt(imgBar); } };
      redraw();
      return extTrack(rt, () => { const i = imgActions.indexOf(a); if (i >= 0) imgActions.splice(i, 1); redraw(); });
    },
    /** Images des notes et du projet, jamais celles des notes verrouillées : { images, locked, cut }. */
    list: (o = {}) => invoke("ocr_images", { root: "root" in o ? o.root || null : state.settings.project || null }),
    reveal: (image) => revealImage(image),
  });
}

/* Note qu'on vient de verrouiller : le texte de ses images ne doit rester nulle part.
   L'extension active trie elle-même son index (évènement « lock ») ; arrêtée, tout l'index est effacé. */
function ocrForget() {
  if (exts.rt.has(OCR_EXT)) return;
  const st = exts.data[OCR_EXT] && exts.data[OCR_EXT].storage;
  if (!st || !("index" in st)) return;
  delete st.index;
  extSaveData(OCR_EXT, true);
}
