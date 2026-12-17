"use strict";

/* ================== Obsidian ==================
   1. Fenêtre « Importer depuis Obsidian » (`openObsidianImport`) : coffres trouvés dans les
      réglages d'Obsidian (`obsidian_vaults`) ou choisis à la main (`obsidian_inspect`), puis
      « Ouvrir comme projet » (le coffre reste où il est : Notes et Obsidian travaillent sur les
      mêmes fichiers) ou « Copier dans Projets Notes » (`obsidian_copy`, progression par
      l'évènement `obsidian-copy` ; l'original n'est jamais modifié). Accessible depuis
      Paramètres › Fichiers et le menu Projets ; proposée au premier lancement (`obsidianOffer`).
   2. Affichage des notes Markdown d'Obsidian (`obsidianDecorate`, appelée par `blocksToDom`) :
      en-tête YAML discret, rappels `> [!note]` encadrés, sous-listes en retrait, numéros des
      listes comme dans le fichier, #tags et %%commentaires%% colorés (couleur du texte seulement,
      jamais de fond : pas de surlignage), Ctrl+clic sur un #tag = recherche.
   3. Liens `[[Note#Titre]]`, `[[Note^bloc]]`, `[[#Titre]]` : la note s'ouvre au bon endroit
      (`wikiTarget`, `revealWikiAnchor`, utilisées par `openWiki`). */

Object.assign(ICONS, {
  obsidian: '<path d="M8.5 2.5 16 4l4 7-3 9.5-7.5 1-5-6.5L6 7z"/><path d="M8.5 2.5 10 12l-5.5 3.5M10 12l7 8.5M10 12l10-1M16 4l-6 8"/>',
});

const ob = { onProgress: null, copying: false };
listen("obsidian-copy", (e) => { if (ob.onProgress) ob.onProgress(e.payload); });

/* ---------- fenêtre « Importer depuis Obsidian » ---------- */

function obSize(bytes) {
  if (!bytes) return "";
  const u = ["o", "Ko", "Mo", "Go"];
  let i = 0, v = bytes;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v < 10 && i ? v.toFixed(1).replace(".", ",") : Math.round(v)} ${u[i]}`;
}
const obPlural = (n, one, many) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;
function obDetail(v) {
  if (!v.exists) return "Dossier introuvable (déplacé ou supprimé)";
  const parts = [obPlural(v.notes, "note", "notes") + (v.more ? " ou plus" : "")];
  if (v.files > v.notes) parts.push(obPlural(v.files, "fichier", "fichiers") + (v.size ? ` (${obSize(v.size)})` : ""));
  if (v.opened) parts.push(`ouvert ${/^il y a|^à l|^hier/.test(relTime(v.opened)) ? relTime(v.opened) : "le " + relTime(v.opened)} dans Obsidian`);
  return parts.join(" · ");
}
const obKnown = (path) => (state.settings.projects || []).some((p) => normPath(p) === normPath(path));

/** Remplit `box` avec les coffres et leurs deux choix. `done()` ferme la fenêtre. */
async function renderObsidian(box, done = () => {}, preset = null) {
  box.classList.add("obsidian");
  box.innerHTML = `<div class="cl-loading muted">${svg("refresh")}<span>Recherche des coffres Obsidian…</span></div>`;
  const found = preset || (await invoke("obsidian_vaults").catch(() => [])) || [];
  if (!preset && !box.isConnected) return; // fenêtre fermée pendant la recherche
  const vaults = [...found];
  const draw = () => {
    box.innerHTML = `
      <p class="cl-intro">Tes notes Obsidian sont de simples fichiers Markdown : Notes les ouvre telles quelles, avec leurs liens <b>[[…]]</b>, leurs propriétés, leurs rappels et leurs #tags.</p>
      <div class="ob-choices">
        <div><b>${svg("folderOpen")}Ouvrir comme projet</b><small>Le coffre reste où il est. Notes et Obsidian travaillent sur les mêmes fichiers : ce que tu écris dans l'un apparaît dans l'autre.</small></div>
        <div><b>${svg("copy")}Copier dans Projets Notes</b><small>Copie complète (dossier .obsidian compris) dans Documents › Projets Notes. Rien n'est modifié dans l'original : les deux vivent ensuite chacun de leur côté.</small></div>
      </div>
      <div class="cl-sec">Coffres sur cet ordinateur</div>
      ${vaults.length ? `<div class="cl-list">${vaults.map((v, i) => `
        <div class="cl-item ob-item${v.exists ? "" : " off"}" data-i="${i}">
          <span class="cl-badge" style="--c:#8b6cef">${svg("obsidian")}</span>
          <div class="cl-text"><b></b><small class="ob-detail"></small><small class="ob-path"></small>
            <div class="ob-progress" hidden><div class="ob-bar"><span></span></div><small class="ob-file"></small></div></div>
          ${v.exists ? `<div class="ob-btns">
            <button class="btn primary ob-open">${svg("folderOpen")}<span>Ouvrir comme projet</span></button>
            <button class="btn ob-copy">${svg("copy")}<span>Copier dans Projets Notes</span></button>
            <button class="btn ghost ob-cancel" hidden>Annuler</button>
          </div>` : ""}
        </div>`).join("")}</div>`
        : `<div class="cl-none muted">Aucun coffre Obsidian trouvé dans les réglages d'Obsidian. Choisis le dossier de ton coffre (celui qui contient le dossier caché « .obsidian »).</div>`}
      <div class="cl-foot ob-foot"><button class="btn ob-pick">${svg("folderOpen")}<span>Choisir un dossier…</span></button>
        <button class="btn ghost ob-refresh">${svg("refresh")}<span>Actualiser</span></button></div>`;
    box.querySelectorAll(".ob-item").forEach((row) => {
      const v = vaults[+row.dataset.i];
      row.querySelector("b").textContent = v.name + (obKnown(v.path) ? " " : "");
      if (obKnown(v.path)) row.querySelector("b").insertAdjacentHTML("beforeend", '<span class="ob-known">déjà dans tes projets</span>');
      row.querySelector(".ob-detail").textContent = obDetail(v);
      row.querySelector(".ob-path").textContent = v.path;
      row.querySelector(".cl-text").dataset.tip = v.path;
      if (!v.exists) return;
      row.querySelector(".ob-open").addEventListener("click", async () => { if (ob.copying) return; await openProject(v.path); okToast(`Coffre « ${v.name} » ouvert comme projet.`); done(); });
      row.querySelector(".ob-copy").addEventListener("click", () => copyVault(v, row, done));
    });
    box.querySelector(".ob-pick").addEventListener("click", async () => {
      if (ob.copying) return;
      const dir = await invoke("pick_folder", { title: "Choisis le dossier de ton coffre Obsidian" }).catch((e) => { toast(String(e), "error"); return null; });
      if (!dir) return;
      try {
        const v = await invoke("obsidian_inspect", { path: dir });
        const i = vaults.findIndex((x) => normPath(x.path) === normPath(v.path));
        if (i >= 0) vaults.splice(i, 1);
        vaults.unshift(v);
        draw();
      } catch (e) { toast(String(e), "error"); }
    });
    box.querySelector(".ob-refresh").addEventListener("click", () => { if (!ob.copying) renderObsidian(box, done); });
    if (typeof syncAria === "function") box.querySelectorAll("[data-tip]").forEach((b) => syncAria(b));
  };
  draw();
}

/** Copie un coffre dans Projets Notes (barre de progression dans sa ligne), puis l'ouvre. */
async function copyVault(v, row, done) {
  if (ob.copying) return;
  ob.copying = true;
  const box = row.closest(".obsidian");
  box.classList.add("busy");
  const prog = row.querySelector(".ob-progress");
  const bar = row.querySelector(".ob-bar span");
  const file = row.querySelector(".ob-file");
  const cancel = row.querySelector(".ob-cancel");
  row.classList.add("copying");
  prog.hidden = false;
  cancel.hidden = false;
  bar.style.width = "0%";
  file.textContent = "Préparation de la copie…";
  cancel.onclick = () => { invoke("obsidian_cancel").catch(() => {}); file.textContent = "Annulation…"; };
  ob.onProgress = (p) => {
    const pct = p.total ? Math.min(100, Math.round((p.done / p.total) * 100)) : 100;
    bar.style.width = pct + "%";
    file.textContent = `${p.done.toLocaleString("fr-FR")} / ${p.total.toLocaleString("fr-FR")} fichiers${p.file ? " · " + p.file : ""}`;
  };
  try {
    const c = await invoke("obsidian_copy", { path: v.path });
    ob.onProgress = null;
    ob.copying = false;
    if (c.failed_count) toast(`${obPlural(c.failed_count, "fichier n'a", "fichiers n'ont")} pas pu être copiés : ${c.failed.slice(0, 3).join(", ")}${c.failed_count > 3 ? "…" : ""}`, "error");
    await openProject(c.path);
    okToast(`Coffre « ${v.name} » copié (${obPlural(c.files, "fichier", "fichiers")}) dans ${c.path}.`);
    done();
  } catch (e) {
    ob.onProgress = null;
    ob.copying = false;
    if (!row.isConnected) return;
    box.classList.remove("busy");
    row.classList.remove("copying");
    prog.hidden = true;
    cancel.hidden = true;
    toast(String(e), /annulée/.test(String(e)) ? "info" : "error");
  }
}

/** Fenêtre « Importer depuis Obsidian ». `vaults` : coffres déjà trouvés (premier lancement). */
async function openObsidianImport(vaults = null) {
  if (typeof flush === "function") await flush();
  hideTip();
  await modal({
    className: "cloud-dialog obsidian-dialog",
    html: `<h3>${svg("obsidian")}<span>Importer depuis Obsidian</span></h3><div class="cl-body"></div>`,
    build: (d) => {
      const close = () => { if (!ob.copying) d.querySelector(".d-actions .btn")?.click(); };
      renderObsidian(d.querySelector(".cl-body"), close, vaults);
    },
    validate: () => !ob.copying || (toast("Copie en cours : attends la fin ou clique sur « Annuler ».", "info"), false),
    actions: [{ label: "Fermer", kind: "ghost", value: false, primary: true }],
  });
}

/** Premier lancement : propose d'ouvrir les coffres Obsidian trouvés (une seule fois). */
async function obsidianOffer() {
  const KEY = "notes.obsidian.propose";
  if (localStorage.getItem(KEY)) return;
  if (typeof tour !== "undefined" && tour) return;
  const all = (await invoke("obsidian_vaults").catch(() => [])) || [];
  const vaults = all.filter((v) => v && v.exists && !obKnown(v.path));
  if (!vaults.length) return;
  localStorage.setItem(KEY, "1");
  const names = vaults.slice(0, 3).map((v) => `« ${v.name} »`).join(", ") + (vaults.length > 3 ? "…" : "");
  const res = await modal({
    className: "ob-offer",
    html: `<div class="dc-ic">${svg("obsidian")}</div><h3>Tu utilises Obsidian ?</h3>
      <p>Notes a trouvé ${vaults.length > 1 ? `${vaults.length} coffres` : "un coffre"} Obsidian sur cet ordinateur : ${esc(names)}.
      Tu peux ${vaults.length > 1 ? "les ouvrir" : "l'ouvrir"} ici comme projet, sans rien changer à tes fichiers, ou en faire une copie.</p>`,
    actions: [{ label: "Plus tard", kind: "ghost", value: false }, { label: "Voir mes coffres", kind: "primary", value: true, primary: true }],
  });
  if (res.value) { await new Promise((r) => setTimeout(r, 260)); await openObsidianImport(all); }
}

/* ---------- affichage des notes d'Obsidian ---------- */

/** Retrait d'un élément de liste d'après `md:li:<t|s…>[:n]` (comme `list_src` de md.rs). */
function obIndent(src) {
  const m = /^md:li:([ts]*)(?::(\d+))?$/.exec(src || "");
  if (!m) return { len: 0, depth: 0, num: null };
  const tabs = (m[1].match(/t/g) || []).length, spaces = m[1].length - tabs;
  return { len: m[1].length, depth: Math.min(8, tabs + Math.ceil(spaces / 4)), num: m[2] ? +m[2] : null };
}

/** Numéros des listes numérotées, par retrait (comme `Numbers` de md.rs). */
function obNumbers() {
  let levels = [];
  return (kind, indent, stored) => {
    levels = levels.filter(([d]) => d <= indent);
    let last = levels[levels.length - 1];
    if (!last || last[0] !== indent) { last = [indent, 0]; levels.push(last); }
    const n = kind === "ol" ? (stored != null && stored > last[1] ? stored : last[1] + 1) : 0;
    last[1] = n;
    return n;
  };
}

const OB_CALLOUT = /^\[!([\w-]+)\][+-]?/;

/** Décore les blocs Markdown d'Obsidian dans `root` (fragment ou éditeur). Rien n'est écrit dans la note. */
function obsidianDecorate(root) {
  if (!root || !root.querySelector || !root.querySelector('[data-src^="md:"]')) { obScheduleMarks(); return; }
  // listes : retrait et numéros d'origine (les listes voisines se suivent, comme dans le fichier)
  let next = null;
  let prev = null;
  for (const node of root.children) {
    const isList = node.tagName === "UL" || node.tagName === "OL";
    if (!isList) { next = null; prev = node; continue; }
    if (!next || !prev || (prev.tagName !== "UL" && prev.tagName !== "OL")) next = obNumbers();
    for (const li of node.children) {
      if (li.tagName !== "LI") continue;
      const { len, depth, num } = obIndent(li.dataset.src);
      if (depth) li.dataset.depth = depth; else delete li.dataset.depth;
      const n = next(node.tagName === "OL" ? "ol" : "ul", len, num);
      if (node.tagName === "OL") li.value = n;
    }
    prev = node;
  }
  // rappels « > [!note] Titre » : première ligne = titre, lignes suivantes = contenu
  let callout = null;
  for (const node of root.querySelectorAll('[data-src="md:quote"], [data-src="md:front"]')) {
    if (node.dataset.src === "md:front") {
      node.classList.add("ob-front");
      node.dataset.tip = "Propriétés (en-tête YAML) de la note : gardées telles quelles. Modifie-les dans Obsidian ou dans un éditeur de texte.";
      continue;
    }
    const m = OB_CALLOUT.exec(node.textContent.replace(/\u200b/g, ""));
    const prevQuote = node.previousElementSibling && node.previousElementSibling.dataset && node.previousElementSibling.dataset.src === "md:quote";
    if (m) callout = m[1].toLowerCase();
    else if (!prevQuote) callout = null;
    node.classList.toggle("ob-callout", !!m);
    node.classList.toggle("ob-callout-body", !m && !!callout);
    if (callout) node.dataset.callout = callout; else delete node.dataset.callout;
  }
  obScheduleMarks();
}

/* #tags, %%commentaires%% et formules $…$ colorés par la CSS Custom Highlight API (le texte de la note ne change pas). */
const obHL = typeof CSS !== "undefined" && CSS.highlights && typeof Highlight === "function";
let obMarksTimer = null;
function obScheduleMarks() {
  if (!obHL) return;
  clearTimeout(obMarksTimer);
  obMarksTimer = setTimeout(obMarks, 60);
}
const OB_TAG = /(^|[\s(,;])(#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;
const OB_INLINE = /%%.+?%%|\$\$.+?\$\$|\$[^\s$](?:[^$]*[^\s$])?\$(?!\d)/g;
function obMarks() {
  if (!obHL) return;
  const tags = [], dim = [];
  const n = typeof active === "function" ? active() : null;
  if (n && isMdNote(n) && !isPlainNote(n) && el.editor.isConnected) {
    const walker = document.createTreeWalker(el.editor, NodeFilter.SHOW_TEXT);
    let count = 0;
    for (let t = walker.nextNode(); t && count < 4000; t = walker.nextNode()) {
      const block = t.parentElement && t.parentElement.closest("[data-src]");
      const src = block ? block.dataset.src : "";
      if (/^md:(code|front)/.test(src) || (t.parentElement && t.parentElement.closest("a"))) continue;
      const s = t.data;
      if (src === "md:comment" || src === "md:math") { if (s) { const r = new Range(); r.setStart(t, 0); r.setEnd(t, s.length); dim.push(r); } continue; }
      for (const m of s.matchAll(OB_TAG)) {
        const at = m.index + m[1].length;
        const r = new Range(); r.setStart(t, at); r.setEnd(t, at + m[2].length); tags.push(r); count++;
      }
      for (const m of s.matchAll(OB_INLINE)) {
        const r = new Range(); r.setStart(t, m.index); r.setEnd(t, m.index + m[0].length); dim.push(r); count++;
      }
    }
  }
  if (tags.length) CSS.highlights.set("ob-tag", new Highlight(...tags)); else CSS.highlights.delete("ob-tag");
  if (dim.length) CSS.highlights.set("ob-dim", new Highlight(...dim)); else CSS.highlights.delete("ob-dim");
}
let obDecoTimer = null;
el.editor.addEventListener("input", () => {
  clearTimeout(obDecoTimer);
  obDecoTimer = setTimeout(() => { const n = active(); if (n && isMdNote(n)) obsidianDecorate(el.editor); }, 120);
});

/** Ctrl+clic sur un #tag d'une note Markdown : recherche du tag (projet ou liste des notes). */
el.editor.addEventListener("click", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.target.closest("a")) return;
  const n = active();
  if (!n || !isMdNote(n) || !document.caretRangeFromPoint) return;
  const r = document.caretRangeFromPoint(e.clientX, e.clientY);
  if (!r || r.startContainer.nodeType !== Node.TEXT_NODE) return;
  const s = r.startContainer.data, at = r.startOffset;
  for (const m of s.matchAll(OB_TAG)) {
    const from = m.index + m[1].length, to = from + m[2].length;
    if (at < from || at > to) continue;
    e.preventDefault();
    const tag = m[2];
    if (state.settings.project && inProject(n)) setTab("projet"); else setTab("notes");
    el.search.value = tag;
    el.search.dispatchEvent(new Event("input"));
    el.search.focus();
    return;
  }
});

/* ---------- liens [[Note#Titre]], [[Note^bloc]] ---------- */

/** `Note#Titre` -> { note: "Note", heading: "Titre" } ; `Note^bloc` -> { note, block } ; `#Titre` -> note vide. */
function wikiTarget(name) {
  const s = String(name || "").trim();
  const cut = s.search(/[#^]/);
  const note = (cut < 0 ? s : s.slice(0, cut)).replace(/\\$/, "").trim();
  const rest = cut < 0 ? "" : s.slice(cut);
  const out = { note, heading: "", block: "" };
  if (rest.startsWith("^")) out.block = rest.slice(1).trim();
  else if (rest.startsWith("#")) {
    // [[Note#Titre#Sous-titre]] : le dernier titre ; [[Note#^bloc]] : un bloc
    const parts = rest.split("#").map((x) => x.trim()).filter(Boolean);
    const last = parts[parts.length - 1] || "";
    if (last.startsWith("^")) out.block = last.slice(1); else out.heading = last;
  }
  return out;
}

/** Fait défiler la note affichée jusqu'au titre ou au bloc visé par un lien. */
function revealWikiAnchor(w) {
  if (!w || (!w.heading && !w.block)) return;
  setTimeout(() => {
    const clean = (t) => fold(t.replace(/\u200b/g, "").trim());
    const want = clean(w.heading || "");
    const nodes = [...el.editor.querySelectorAll("div, li")];
    const hit = w.block
      ? nodes.find((x) => new RegExp(`\\s\\^${w.block.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`).test(x.textContent))
      : nodes.find((x) => clean(x.textContent) === want);
    if (!hit) { toast(`« ${w.heading || "^" + w.block} » est introuvable dans cette note.`, "info"); return; }
    hit.scrollIntoView({ block: "center", behavior: "smooth" });
    hit.classList.remove("ob-flash");
    void hit.offsetWidth;
    hit.classList.add("ob-flash");
    setTimeout(() => hit.classList.remove("ob-flash"), 1600);
    try {
      const sel = getSelection(), r = document.createRange();
      r.selectNodeContents(hit); r.collapse(true);
      sel.removeAllRanges(); sel.addRange(r);
    } catch { /* ignoré */ }
  }, 80);
}
