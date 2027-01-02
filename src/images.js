"use strict";
/* ================== Images dans les notes ==================
   Bloc { kind: "img", img: "images/x.png", width?, alt?, align, src? ("md:embed" = ![[x.png]]) }.
   L'image est copiée par le Rust (commande image_add) :
   - note d'un projet : dossier images/ à la racine du projet ;
   - autre note enregistrée : dossier images/ à côté du fichier ;
   - note pas encore enregistrée : dossier de l'application, rangé à côté du fichier au premier « Enregistrer ».
   Affichage : image_data renvoie une adresse data: (la page n'a pas accès aux fichiers). */

const IMG_TYPES = /^image\/(png|jpe?g|gif|webp|svg\+xml)$/i;
const IMG_EXT = /\.(png|jpe?g|gif|webp|svg)$/i;
const IMG_MAX = 20 * 1024 * 1024;
/** Adresses data: déjà lues : « id|chemin » -> adresse (60 au plus, ~150 Mo de texte au plus). */
const imgCache = new Map();
function cacheImage(key, url) {
  imgCache.delete(key);
  imgCache.set(key, url);
  let total = 0;
  for (const v of imgCache.values()) total += v.length;
  while (imgCache.size > 1 && (imgCache.size > 60 || total > 150e6)) {
    const [k, v] = imgCache.entries().next().value;
    imgCache.delete(k);
    total -= v.length;
  }
}

/** La note ouverte accepte des images (pas de code, de document Office ni de lecture seule). */
function imagesAllowed(n = active()) {
  return !!n && !n.readonly && !isPlainNote(n) && !officeKind(n) && !customEditorShown();
}

/** Bloc image -> élément de l'éditeur. */
function imageEl(b) {
  const box = document.createElement("div");
  box.className = "img-block";
  box.contentEditable = "false";
  box.dataset.img = b.img || "";
  if (b.width) box.dataset.width = String(b.width);
  if (b.alt) box.dataset.alt = b.alt;
  if (b.src) box.dataset.src = b.src;
  if (b.align && b.align !== "left") box.style.textAlign = b.align;
  box.innerHTML = `<span class="img-frame"><img alt="" draggable="false"><span class="img-grip" data-tip="Tirer pour changer la taille"></span></span>`;
  const img = box.querySelector("img");
  img.alt = b.alt || "";
  if (b.width) box.querySelector(".img-frame").style.width = b.width + "px";
  const cached = imgCache.get(`${state.activeId}|${b.img}`);
  if (cached) img.src = cached;
  return box;
}

/** Élément de l'éditeur -> bloc image. */
function imageBlockFromDom(box) {
  const img = (box.dataset.img || "").trim();
  if (!img) return null;
  const b = { kind: "img", align: alignOf(box) || "left", runs: [], img };
  const w = parseInt(box.dataset.width, 10);
  if (w >= 16 && w <= 4000) b.width = w;
  if (box.dataset.alt) b.alt = box.dataset.alt;
  if (box.dataset.src) b.src = box.dataset.src;
  return b;
}

/** Charge l'image d'un bloc (adresse web : affichée telle quelle ; sinon lue par Notes). */
async function loadImage(box) {
  const img = box.querySelector("img");
  const src = box.dataset.img || "";
  if (!img || img.getAttribute("src") || box.dataset.loading) return;
  if (/^https?:\/\//i.test(src)) { img.src = src; return; }
  const id = state.activeId;
  const key = `${id}|${src}`;
  if (imgCache.has(key)) { img.src = imgCache.get(key); return; }
  box.dataset.loading = "1";
  try {
    const url = await invoke("image_data", { id, src, root: state.settings.project || null });
    cacheImage(key, url);
    if (box.isConnected && box.dataset.img === src) img.src = url;
    box.classList.remove("missing");
  } catch (e) {
    box.classList.add("missing");
    box.querySelector(".img-frame").dataset.missing = `Image introuvable : ${src}`;
  } finally { delete box.dataset.loading; }
}

/** Prépare les images ajoutées à l'éditeur (note ouverte, collage, annuler…). */
function hydrateImages(root = el.editor) {
  root.querySelectorAll(".img-block").forEach((box) => {
    if (box.contentEditable !== "false") box.contentEditable = "false";
    if (!box.querySelector(".img-frame")) {
      const fresh = imageEl(imageBlockFromDom(box) || { img: box.dataset.img });
      box.replaceChildren(...fresh.childNodes);
    }
    loadImage(box);
  });
}
new MutationObserver((list) => {
  if (list.some((m) => [...m.addedNodes].some((n) => n.nodeType === 1 && (n.classList.contains("img-block") || n.querySelector(".img-block"))))) hydrateImages();
}).observe(el.editor, { childList: true, subtree: true });

/* ---------- impression et export HTML ---------- */

/** Lit les images d'une note (impression, export HTML d'une note qui n'est pas ouverte). */
async function loadNoteImages(n) {
  for (const b of (n.blocks || []).filter((x) => x.kind === "img" && x.img)) {
    const key = `${n.id}|${b.img}`;
    if (imgCache.has(key) || /^https?:\/\//i.test(b.img)) continue;
    try { cacheImage(key, await invoke("image_data", { id: n.id, src: b.img, root: state.settings.project || null })); } catch { /* introuvable : chemin gardé */ }
  }
}
/** Copie HTML d'une note : chaque image devient un simple <img> (adresse data: si elle a été lue). */
function exportImages(box, n) {
  box.querySelectorAll(".img-block").forEach((x) => {
    const src = x.dataset.img || "";
    const d = document.createElement("div");
    d.className = "img";
    if (x.style.textAlign) d.style.textAlign = x.style.textAlign;
    const img = document.createElement("img");
    img.src = imgCache.get(`${n.id}|${src}`) || src;
    img.alt = x.dataset.alt || "";
    img.style.maxWidth = "100%";
    if (x.dataset.width) img.width = +x.dataset.width;
    d.appendChild(img);
    x.replaceWith(d);
  });
}

/* ---------- ajout ---------- */

const readAsDataUrl = (file) => new Promise((ok, ko) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result));
  r.onerror = () => ko(r.error);
  r.readAsDataURL(file);
});

/** Bloc de l'éditeur où insérer (ligne du curseur, sinon la fin). */
function insertionPoint() {
  const sel = getSelection();
  const node = sel.rangeCount && inEditor(sel.anchorNode) ? sel.anchorNode : state.lastRange && inEditor(state.lastRange.startContainer) ? state.lastRange.startContainer : null;
  return node ? blockOf(node) : null;
}

/** Ajoute des images (chemins de fichiers ou fichiers du presse-papiers) à la note ouverte. */
async function addImages(items, at = insertionPoint()) {
  const n = active();
  if (!imagesAllowed(n)) {
    toast(n ? "On ne peut pas mettre d'image dans ce type de fichier." : "Ouvre une note pour y mettre une image.", "info");
    return;
  }
  const paths = [];
  for (const it of items) {
    try {
      const args = { id: n.id, root: state.settings.project || null };
      if (typeof it === "string") Object.assign(args, { name: fileName(it), file: it });
      else {
        if (it.size > IMG_MAX) throw new Error("Cette image est trop grande (20 Mo au plus).");
        const ext = (it.type.split("/")[1] || "png").replace("svg+xml", "svg").replace("jpeg", "jpg");
        Object.assign(args, { name: it.name && it.name !== "image.png" ? it.name : `image-collee-${imgStamp()}.${ext}`, data: await readAsDataUrl(it) });
      }
      paths.push(await invoke("image_add", args));
    } catch (e) { toast(String(e.message || e), "error"); }
  }
  if (!paths.length || state.activeId !== n.id) return;
  let after = at && at.parentNode === el.editor ? at : el.editor.lastElementChild;
  // ligne vide : remplacée par l'image
  const emptyAt = after && after.tagName === "DIV" && !after.classList.contains("img-block") && !after.dataset.src && after.textContent.replace(/\u200b/g, "") === "";
  let first = true;
  for (const p of paths) {
    const box = imageEl({ kind: "img", img: p, align: "left" });
    if (first && emptyAt) after.replaceWith(box);
    else if (after) after.after(box);
    else el.editor.appendChild(box);
    after = box;
    first = false;
  }
  // une ligne pour continuer à écrire sous l'image
  let next = after.nextElementSibling;
  if (!next || next.classList.contains("img-block") || next.tagName === "TABLE") { next = emptyLine(); after.after(next); }
  placeCaret(next);
  checkEmpty();
  markDirty();
}
const imgStamp = () => { const d = new Date(), z = (x) => String(x).padStart(2, "0"); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`; };

/** Bouton de la barre d'outils : choisir des images. */
async function pickImages() {
  if (!imagesAllowed()) { addImages([]); return; }
  const at = insertionPoint();
  const files = await invoke("image_pick").catch((e) => { toast(String(e), "error"); return []; });
  if (files && files.length) addImages(files, at);
}

// Coller une image (capture d'écran…) : seulement si le presse-papiers ne contient pas de texte,
// sinon un tableau copié depuis Excel (qui met aussi une image) serait collé en image.
document.addEventListener("paste", (e) => {
  if (!inEditor(e.target) && e.target !== el.editor) return;
  const cd = e.clipboardData;
  if (!cd || !imagesAllowed()) return;
  const files = [...cd.files].filter((f) => IMG_TYPES.test(f.type));
  if (!files.length) return;
  const html = cd.getData("text/html");
  const text = cd.getData("text/plain");
  if (text.trim() || (html && html.replace(/<img[^>]*>/gi, "").replace(/<[^>]+>/g, "").trim())) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  addImages(files);
}, true);

// Fichiers d'images déposés dans la fenêtre (le Rust ne les ouvre pas comme des notes)
listen("images-dropped", (e) => {
  const { paths = [], x, y } = e.payload || {};
  let at = null;
  const z = typeof persoZoom === "function" ? persoZoom() : 1; // taille de l'interface
  const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(x / z, y / z) : null;
  if (r && inEditor(r.startContainer)) at = blockOf(r.startContainer);
  // pas de note où les mettre : ouvertes dans le lecteur
  const n = active();
  if (!n || el.sheet.hidden || n.readonly || isPlainNote(n) || extViews.shown) { paths.forEach((p) => fileOpen(p)); return; }
  addImages(paths, at);
});

/* ---------- sélection, taille, alignement, suppression ---------- */

let imgBar = null;
let imgSel = null;
function imageBar() {
  if (imgBar) return imgBar;
  imgBar = document.createElement("div");
  imgBar.className = "img-bar";
  imgBar.hidden = true;
  imgBar.innerHTML = `
    <button type="button" class="mini-btn no-md" data-a="left" data-tip="Aligner à gauche">${svg("alignLeft")}</button>
    <button type="button" class="mini-btn no-md" data-a="center" data-tip="Centrer">${svg("alignCenter")}</button>
    <button type="button" class="mini-btn no-md" data-a="right" data-tip="Aligner à droite">${svg("alignRight")}</button>
    <button type="button" class="mini-btn" data-a="full" data-tip="Taille d'origine">1:1</button>
    <button type="button" class="mini-btn" data-a="alt" data-tip="Texte de remplacement (lu par les lecteurs d'écran)">Alt</button>
    <button type="button" class="mini-btn danger" data-a="del" data-tip="Supprimer l'image (Suppr)">${svg("trash")}</button>`;
  imgBar.addEventListener("mousedown", (e) => e.preventDefault());
  imgBar.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b && imgSel) imageAction(imgSel, b.dataset.a);
  });
  document.body.appendChild(imgBar);
  return imgBar;
}
function placeImageBar() {
  if (!imgSel || !imgSel.isConnected) { selectImage(null); return; }
  const bar = imageBar();
  const r = imgSel.querySelector(".img-frame").getBoundingClientRect();
  bar.hidden = false;
  bar.classList.toggle("md", isMdNote(active()));
  const w = bar.offsetWidth;
  bar.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  bar.style.top = Math.max(8, r.top - bar.offsetHeight - 8) + "px";
}
function selectImage(box) {
  if (imgSel && imgSel !== box) imgSel.classList.remove("selected");
  imgSel = box;
  if (box) { box.classList.add("selected"); placeImageBar(); }
  else if (imgBar) imgBar.hidden = true;
}
async function imageAction(box, a) {
  if (!box.isConnected || active()?.readonly) return;
  const frame = box.querySelector(".img-frame");
  if (a === "del") {
    const next = box.nextElementSibling || box.previousElementSibling;
    selectImage(null);
    box.remove();
    if (!el.editor.firstElementChild) el.editor.appendChild(emptyLine());
    if (next) placeCaret(next, next === box.previousElementSibling);
    checkEmpty();
  } else if (a === "full") {
    delete box.dataset.width;
    frame.style.width = "";
  } else if (a === "alt") {
    const res = await modal({
      html: `<h3>Texte de remplacement</h3><p>Décrit l'image pour les lecteurs d'écran (et s'affiche si elle est introuvable).</p>
        <input class="input img-alt" type="text" maxlength="200" spellcheck="false" placeholder="Ex. : schéma du cycle de l'eau">`,
      build: (d) => { d.querySelector(".img-alt").value = box.dataset.alt || ""; },
      focus: ".img-alt",
      actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "OK", kind: "primary", value: true, primary: true }],
    });
    if (!res || !res.value) return;
    const v = res.dialog.querySelector(".img-alt").value.replace(/[[\]|\n]/g, "").trim().slice(0, 200);
    if (v) box.dataset.alt = v; else delete box.dataset.alt;
    box.querySelector("img").alt = v;
  } else {
    box.style.textAlign = a === "left" ? "" : a;
  }
  markDirty();
  if (imgSel) requestAnimationFrame(placeImageBar);
}

el.editor.addEventListener("mousedown", (e) => {
  const box = e.target.closest && e.target.closest(".img-block");
  if (!box || !inEditor(box)) { selectImage(null); return; }
  e.preventDefault();
  selectImage(box);
  if (!e.target.classList.contains("img-grip") || active()?.readonly) return;
  // poignée : largeur en tirant
  const frame = box.querySelector(".img-frame");
  const x0 = e.clientX, w0 = frame.getBoundingClientRect().width;
  const max = el.editor.clientWidth;
  const right = box.style.textAlign === "right" ? -1 : box.style.textAlign === "center" ? 2 : 1;
  box.classList.add("resizing");
  const move = (ev) => {
    const w = Math.round(Math.max(32, Math.min(max, w0 + (ev.clientX - x0) * right)));
    frame.style.width = w + "px";
    box.dataset.width = String(w);
    placeImageBar();
  };
  const up = () => {
    document.removeEventListener("mousemove", move);
    box.classList.remove("resizing");
    markDirty();
  };
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up, { once: true });
});
document.addEventListener("mousedown", (e) => {
  if (imgSel && !e.target.closest(".img-bar") && !el.editor.contains(e.target)) selectImage(null);
});
el.editor.addEventListener("keydown", (e) => {
  if (imgSel && (e.key === "Delete" || e.key === "Backspace")) {
    e.preventDefault();
    imageAction(imgSel, "del");
    return;
  }
  if (imgSel && e.key !== "Shift") selectImage(null);
  if (e.key !== "Backspace" || e.ctrlKey || e.altKey) return;
  // Retour arrière juste sous une image : elle est d'abord sélectionnée (pas effacée d'un coup)
  const sel = getSelection();
  if (!sel.isCollapsed || !sel.rangeCount) return;
  const block = blockOf(sel.anchorNode);
  const prev = block && block.previousElementSibling;
  if (prev && prev.classList.contains("img-block") && textBeforeCaret(block).text === "") {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (block.textContent.replace(/\u200b/g, "") === "" && block.nextElementSibling) { block.remove(); markDirty(); }
    selectImage(prev);
  }
}, true);
el.page.addEventListener("scroll", () => { if (imgSel) placeImageBar(); }, { passive: true });
window.addEventListener("resize", () => { if (imgSel) placeImageBar(); });
// note changée : plus d'image choisie
document.addEventListener("selectionchange", () => { if (imgSel && !imgSel.isConnected) selectImage(null); });

// une ligne reste toujours sous la dernière image
el.editor.addEventListener("input", () => {
  const last = el.editor.lastElementChild;
  if (last && last.classList.contains("img-block")) el.editor.appendChild(emptyLine());
});

/* ---------- bouton de la barre d'outils ---------- */
(function imageButton() {
  const btn = $("btnImage");
  if (btn) btn.addEventListener("click", pickImages);
})();
