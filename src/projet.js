"use strict";

/* ================== Projets (un peu comme Obsidian) ==================
   Un projet est un dossier du disque. La barre latérale l'affiche en arbre :
   c'est aussi l'explorateur de fichiers de la partie IDE. Les notes se relient
   avec [[Nom]] ; le graphe montre ces liens, et chaque note affiche les notes
   qui parlent d'elle. */

const proj = {
  tree: $("tree"), head: $("projHead"), name: $("projName"), hits: $("projHits"), empty: $("projEmpty"),
  paneNotes: $("paneNotes"), panePro: $("paneProject"),
  open: new Set(JSON.parse(localStorage.getItem("notes.ouverts") || "[]")),
  graph: null, graphTimer: null, searchTimer: null, menu: null,
  /** Presse-papiers de l'arbre : { path, cut } (Ctrl+C / Ctrl+X puis Ctrl+V). */
  clip: null,
  /** Numéro du dernier chargement de l'arbre (un chargement dépassé est abandonné). */
  treeToken: 0,
  /** Dernier fichier révélé dans l'arbre (dossiers parents ouverts automatiquement). */
  revealed: "",
  /** Dossier visé pendant un glisser depuis l'Explorateur. */
  dropDir: null,
};
const BINARY_EXT = new Set(["png", "jpg", "jpeg", "gif", "bmp", "ico", "webp", "svgz", "tif", "tiff", "psd", "mp3", "wav", "ogg", "flac", "mp4", "mkv", "avi", "mov", "webm", "zip", "7z", "rar", "gz", "tar", "exe", "dll", "msi", "pdf", "ttf", "otf", "woff", "woff2", "iso", "db", "sqlite", "class", "jar", "pyc", "o", "obj", "lib", "pdb", "ppt"]);
const saveOpen = () => localStorage.setItem("notes.ouverts", JSON.stringify([...proj.open].slice(-300)));
const parentOf = (p) => p.replace(/[\\/][^\\/]+$/, "");
/** Message de réussite (coupé par le bouton cloche). */
const okToast = (text, action) => { if (state.settings.confirmations) toast(text, "ok", action); };
// icônes en plus pour le menu de l'arbre
Object.assign(ICONS, {
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
  files: '<path d="M15 2H9a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V7z"/><path d="M15 2v5h5M3 7.6v12.8A1.6 1.6 0 0 0 4.6 22h9.8"/>',
  collapse: '<path d="m7 20 5-5 5 5M7 4l5 5 5-5"/>',
  cog: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
});

/* ---------- onglets Notes / Projets ---------- */
function setTab(tab) {
  if (state.settings.tab !== tab) changeSetting("tab", tab);
  $("sideTabs").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  const p = tab === "projet";
  proj.paneNotes.hidden = p;
  proj.panePro.hidden = !p;
  el.search.placeholder = p ? (state.settings.project ? "Rechercher dans le projet…  (Ctrl+Maj+F)" : "Rechercher…") : "Rechercher une note…";
  el.search.value = "";
  showHits(false);
  if (p) renderProject(); else renderList();
  gitBar();
}
$("sideTabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setTab(b.dataset.tab); });

/* ---------- ouvrir / fermer un projet ---------- */
function initProjects() {
  setTab(state.settings.tab === "projet" ? "projet" : "notes");
  if (state.settings.project) loadGraph();
  // fichiers déposés depuis l'Explorateur de Windows sur l'arbre (copiés dans le dossier visé)
  listen("tauri://drag-enter", () => setDropDir(null, true));
  listen("tauri://drag-over", (e) => setDropDir(dropDirAt(e.payload && e.payload.position)));
  listen("tauri://drag-leave", () => setDropDir(null, true));
  listen("tauri://drag-drop", () => { proj.dropDir = null; showDropDir(null); });
  listen("project-imported", (e) => imported(e.payload));
  listen("project-open-folder", (e) => openProject(String(e.payload)));
  // après une commande (compilation…), de nouveaux fichiers ont pu apparaître
  listen("run-exit", () => { if (state.settings.project) setTimeout(refreshTree, 300); });
}
const isCurrent = (path) => !!state.settings.project && normPath(state.settings.project) === normPath(path);

async function openProject(path) {
  await flush();
  const [exists] = await invoke("project_status", { paths: [path] }).catch(() => [true]);
  if (!exists) { missingProject(path); return; }
  if (state.settings.project && !isCurrent(path)) await closeNotesUnder(state.settings.project);
  const list = (state.settings.projects || []).filter((p) => normPath(p) !== normPath(path));
  list.unshift(path);
  changeSetting("projects", list.slice(0, 12));
  changeSetting("project", path);
  proj.graph = null;
  proj.clip = null;
  proj.revealed = "";
  proj.tree.scrollTop = 0;
  setTab("projet");
  renderList();
  loadGraph();
  if (typeof emitExt === "function") emitExt("project", path);
}
/** Ferme la note affichée si son fichier est dans `dir` (projet fermé, supprimé…). */
async function closeNotesUnder(dir) {
  const n = active();
  if (!n || !n.path || !isUnder(n.path, dir)) return;
  await flush();
  closeEditor();
}
/** Plus de note affichée (son fichier a été supprimé, son projet fermé…). */
function closeEditor() {
  state.activeId = null;
  showEditor(false);
  el.backlinks.hidden = true;
  el.btnRun.hidden = true;
  if (typeof syncConsole === "function") syncConsole(false);
  markActiveCard();
}
async function closeProject() {
  const root = state.settings.project;
  if (!root) return;
  await closeNotesUnder(root);
  changeSetting("project", null);
  proj.graph = null;
  proj.clip = null;
  renderProject();
  renderList();
  if (typeof emitExt === "function") emitExt("project", null);
}
/** Retire un projet de la liste (et, si on le demande, met son dossier à la Corbeille). */
async function forgetProject(path, deleteFolder) {
  await closeNotesUnder(path);
  await state.queue;
  await invoke("project_remove", { path, delete: !!deleteFolder });
  state.notes = state.notes.filter((x) => !(x.path && isUnder(x.path, path)));
  changeSetting("projects", (state.settings.projects || []).filter((p) => normPath(p) !== normPath(path)));
  for (const k of [...proj.open]) if (isUnder(k, path)) proj.open.delete(k);
  saveOpen();
  if (isCurrent(path)) {
    changeSetting("project", null);
    proj.graph = null;
    proj.clip = null;
    if (typeof emitExt === "function") emitExt("project", null);
  }
  renderProject();
  renderList();
}
/** Fenêtre « Supprimer le projet » : retirer de la liste ou mettre le dossier à la Corbeille. */
async function removeProject(path = state.settings.project) {
  if (!path) return;
  const name = fileName(path) || path;
  const res = await modal({
    className: "proj-del",
    html: `<h3>Supprimer le projet « ${esc(name)} » ?</h3>
      <div class="pd-path" data-tip="Chemin du dossier">${svg("folder")}<span>${esc(path)}</span></div>
      <p class="pd-info">Calcul du contenu…</p>
      <ul class="pd-help">
        <li><b>Retirer de la liste</b> : le projet disparaît de Notes, le dossier et ses fichiers restent sur le disque.</li>
        <li><b>Supprimer le dossier</b> : le dossier et tout ce qu'il contient vont dans la Corbeille de Windows (tu pourras les récupérer).</li>
      </ul>`,
    build: (d) => {
      invoke("project_info", { path }).then((info) => {
        const p = d.querySelector(".pd-info"), del = d.querySelector(".d-actions .danger-solid");
        if (!info.exists) {
          p.textContent = "Ce dossier n'existe plus : il ne reste qu'à retirer le projet de la liste.";
          if (del) del.disabled = true;
          return;
        }
        const plural = (n, w) => `${n.toLocaleString("fr-FR")}${info.more ? "+" : ""} ${w}${n > 1 ? "s" : ""}`;
        p.textContent = `Contient ${plural(info.files, "fichier")} et ${plural(info.dirs, "dossier")} (${humanSize(info.bytes)}${info.more ? " ou plus" : ""}).`;
        if (info.danger) {
          p.textContent = info.danger;
          p.classList.add("bad");
          if (del) { del.disabled = true; del.dataset.tip = "Notes refuse de supprimer ce dossier"; }
        }
      }).catch(() => { d.querySelector(".pd-info").textContent = ""; });
    },
    actions: [
      { label: "Annuler", kind: "ghost", value: null },
      { label: "Supprimer le dossier", kind: "danger-solid", value: "delete" },
      { label: "Retirer de la liste", kind: "primary", value: "list", primary: true },
    ],
  });
  if (!res.value) return;
  const del = res.value === "delete";
  try {
    await forgetProject(path, del);
    okToast(del ? `« ${name} » est dans la Corbeille.` : `« ${name} » est retiré de la liste. Le dossier reste sur le disque.`);
  } catch (e) { toast(String(e), "error"); }
}
const humanSize = (b) => (b < 1024 ? `${b} o` : b < 1048576 ? `${(b / 1024).toFixed(0)} Ko` : b < 1073741824 ? `${(b / 1048576).toFixed(1).replace(".", ",")} Mo` : `${(b / 1073741824).toFixed(1).replace(".", ",")} Go`);

/** Projet dont le dossier a disparu (déplacé, renommé ou supprimé hors de Notes). */
async function missingProject(path) {
  const res = await modal({
    className: "proj-del",
    html: `<h3>Dossier introuvable</h3><p>Le dossier du projet « ${esc(fileName(path) || path)} » n'existe plus. Il a peut-être été déplacé, renommé ou supprimé.</p>
      <div class="pd-path">${svg("folder")}<span>${esc(path)}</span></div>`,
    actions: [{ label: "Annuler", kind: "ghost", value: null }, { label: "Chercher le dossier…", kind: "", value: "pick" }, { label: "Retirer de la liste", kind: "primary", value: "list", primary: true }],
  });
  if (res.value === "list") {
    try { await forgetProject(path, false); } catch (e) { toast(String(e), "error"); }
  } else if (res.value === "pick") {
    const dir = await invoke("pick_folder", { title: `Où est le projet « ${fileName(path)} » ?` }).catch(() => null);
    if (!dir) return;
    try { await forgetProject(path, false); } catch { /* ignoré */ }
    openProject(dir);
  }
}

/** Renomme le dossier du projet ; les notes ouvertes et la liste des projets suivent. */
async function renameProject(path = state.settings.project) {
  if (!path) return;
  const old = fileName(path);
  const name = await askName("Renommer le projet", old, "Nouveau nom du dossier", true);
  if (!name || name === old) return;
  await flush();
  try {
    const to = await invoke("project_rename_root", { path, name });
    const cur = isCurrent(path);
    changeSetting("projects", (state.settings.projects || []).map((p) => (normPath(p) === normPath(path) ? to : p)));
    if (cur) changeSetting("project", to);
    // les dossiers ouverts de l'arbre suivent
    const from = normPath(path);
    for (const k of [...proj.open]) if (isUnder(k, path)) { proj.open.delete(k); proj.open.add(normPath(to) + k.slice(from.length)); }
    saveOpen();
    await refreshNotesPaths();
    renderProject();
    if (cur) { loadGraph(); if (typeof emitExt === "function") emitExt("project", to); }
    okToast(`Projet renommé en « ${fileName(to)} ».`);
  } catch (e) { toast(String(e), "error"); }
}

/** Copie un texte (chemin…) dans le presse-papiers de Windows. */
function copyText(text, what = "Chemin copié") {
  navigator.clipboard.writeText(text).then(() => okToast(what), () => toast("Impossible de copier dans le presse-papiers.", "error"));
}
/** Commandes du projet (bouton ▶) : ouvre .notes/projet.json, créé avec les commandes devinées s'il manque. */
async function editProjectCommands() {
  const root = state.settings.project;
  if (!root) return;
  await flush();
  try {
    await openNoteQuiet(await invoke("project_config", { root }));
    okToast("Commandes du bouton ▶ : modifie « commandes » (nom, cmd, outils), puis F6.");
  } catch (e) { toast(String(e), "error"); }
}

/** Tous les modèles : ceux de Notes puis ceux des extensions. */
function allTemplates() {
  return [...TEMPLATES, ...(typeof exts !== "undefined" ? exts.templates : [])];
}
const fieldDefault = (f, v) => (typeof f.default === "function" ? f.default(v) : f.default ?? (f.options ? (f.options[0].value ?? f.options[0]) : ""));
/** Sections de la fenêtre « Nouveau projet » : notes d'abord, puis programmation (extensions comprises). */
const TPL_GROUPS = [["notes", "Notes et organisation"], ["code", "Programmation"]];
const tplGroup = (t) => (t.group === "notes" ? "notes" : "code");
/** Pastille d'un modèle : son icône (modèles de notes), sinon le badge du langage. */
function tplBadge(t) {
  if (t.icon && !t.from) return `<span class="ty-badge np-ic" style="--c:${esc(t.color || "var(--accent)")}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${t.icon}</svg></span>`;
  return typeBadge(typeOf(t.lang) || { ext: t.lang, name: t.lang });
}
/** Aperçu de ce que crée un modèle de notes : dossiers et notes du premier niveau. */
function tplPreview(t, v) {
  if (t.from || tplGroup(t) !== "notes") return "";
  let files;
  try { files = Object.keys(t.files(v) || {}); } catch { return ""; }
  const top = new Set(files.map((f) => (f.includes("/") ? f.slice(0, f.indexOf("/") + 1) : f)));
  const dirs = [...top].filter((k) => k.endsWith("/")).sort((a, b) => a.localeCompare(b, "fr", { numeric: true }));
  const notes = [...top].filter((k) => !k.endsWith("/")).sort((a, b) => (a === "Accueil.md" ? -1 : b === "Accueil.md" ? 1 : a.localeCompare(b, "fr")));
  const chip = (k) => k.endsWith("/")
    ? `<span class="np-chip dir">${svg("folder")}${esc(k.slice(0, -1))}</span>`
    : `<span class="np-chip">${svg("fileText")}${esc(k.replace(/\.md$/, ""))}</span>`;
  return `<div class="np-tree-title">Ce projet contiendra</div><div class="np-chips">${[...dirs, ...notes].map(chip).join("")}</div>`;
}
const joinPath = (root, rel) => root + (root.includes("\\") ? "\\" : "/") + rel.replace(/[\\/]+/g, root.includes("\\") ? "\\" : "/");

/** Nouveau projet : nom, modèle (langage, plugin Minecraft…), champs du modèle et emplacement. */
async function newProject(preset = null) {
  const tpls = allTemplates();
  let sel = Math.max(0, tpls.findIndex((t) => t.id === preset));
  let shown = tpls;
  const res = await modal({
    className: "type-pick new-project",
    html: `<div class="tp-head"><h3>Nouveau projet</h3></div>
      <label class="field"><span>Nom du projet</span><input id="npName" type="text" placeholder="Ex. : Cours de maths, Mon jeu, MonPlugin…" autocomplete="off" spellcheck="false"></label>
      <label class="search tp-search">${svg("search")}<input type="text" placeholder="Rechercher un modèle : cours, journal, python, minecraft…" autocomplete="off" spellcheck="false"></label>
      <div class="tp-list np-list"></div>
      <div class="np-fields" id="npFields"></div>
      <div class="np-tree" id="npTree" hidden></div>
      <div class="np-where"><span class="muted">Dans</span> <span class="path" id="npDir">Documents › Projets Notes</span>
        <button class="btn ghost" id="npPick">${svg("folderOpen")}<span>Changer…</span></button></div>`,
    focus: "#npName",
    build: (d) => {
      const name = d.querySelector("#npName"), q = d.querySelector(".tp-search input"), list = d.querySelector(".np-list"), fields = d.querySelector("#npFields"), tree = d.querySelector("#npTree");
      const vars = () => templateVars(name.value || "Projet");
      const drawFields = () => {
        const t = tpls[sel];
        const v = vars();
        fields.innerHTML = (t.fields || []).map((f, i) => {
          const val = fieldDefault(f, v);
          const input = f.options
            ? `<label class="select boxed"><select data-f="${i}">${f.options.map((o) => { const ov = o.value ?? o, ol = o.label ?? o; return `<option value="${esc(ov)}"${ov === val ? " selected" : ""}>${esc(ol)}</option>`; }).join("")}</select>${svg("chevron")}</label>`
            : `<input data-f="${i}" type="text" value="${esc(val)}" placeholder="${esc(f.placeholder || "")}" autocomplete="off" spellcheck="false">`;
          return `<label class="field"><span>${esc(f.label || f.id)}</span>${input}${f.hint ? `<small class="muted">${esc(f.hint)}</small>` : ""}</label>`;
        }).join("");
        fields.hidden = !(t.fields || []).length;
        fields.querySelectorAll("input[data-f]").forEach((inp) => inp.addEventListener("input", () => { inp.dataset.touched = "1"; inp.classList.remove("bad"); }));
        tree.innerHTML = tplPreview(t, v);
        tree.hidden = !tree.innerHTML;
      };
      const draw = () => {
        const words = fold(q.value.trim()).split(/\s+/).filter(Boolean);
        const label = (t) => TPL_GROUPS.find(([g]) => g === tplGroup(t))[1];
        const found = tpls.filter((t) => words.every((w) => fold(`${t.name} ${t.description || ""} ${t.lang} ${t.from || ""} ${label(t)}`).includes(w)));
        // rangés par section : les flèches suivent l'ordre affiché
        const sections = TPL_GROUPS.map(([g, title]) => [title, found.filter((t) => tplGroup(t) === g)]).filter(([, l]) => l.length);
        shown = sections.flatMap(([, l]) => l);
        list.innerHTML = shown.length ? sections.map(([title, l]) => `<div class="tp-sec">${esc(title)}</div><div class="tp-rows np-rows">${l.map((t) => {
          const i = tpls.indexOf(t);
          return `<button class="tp-item${i === sel ? " on" : ""}" data-i="${i}"${t.description ? ` data-tip="${esc(t.description)}"` : ""}>${tplBadge(t)}<span class="np-text"><span class="tp-name">${esc(t.name)}</span><span class="np-desc">${esc(t.description || "")}</span></span>${t.from ? `<span class="np-from">${svg("puzzle")}${esc(t.from)}</span>` : ""}</button>`;
        }).join("")}</div>`).join("") : `<div class="tp-none">Aucun modèle</div>`;
        list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
      };
      list.addEventListener("click", (e) => {
        const b = e.target.closest(".tp-item");
        if (!b) return;
        sel = +b.dataset.i;
        draw(); drawFields();
      });
      q.addEventListener("input", () => { draw(); if (shown.length && !shown.includes(tpls[sel])) { sel = tpls.indexOf(shown[0]); draw(); drawFields(); } });
      q.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const j = shown.indexOf(tpls[sel]);
        const next = shown[(j + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length];
        if (next) { sel = tpls.indexOf(next); draw(); drawFields(); }
      });
      // les champs non modifiés suivent le nom du projet (package Java…)
      name.addEventListener("input", () => {
        const t = tpls[sel], v = vars();
        fields.querySelectorAll("input[data-f]").forEach((inp) => { if (!inp.dataset.touched) inp.value = fieldDefault(t.fields[+inp.dataset.f], v); });
        name.classList.remove("bad");
      });
      d.querySelector("#npPick").addEventListener("click", async () => {
        const dir = await invoke("pick_folder", { title: "Où créer le projet ?" }).catch(() => null);
        if (dir) { d.dataset.dir = dir; d.querySelector("#npDir").textContent = dir; }
      });
      draw(); drawFields();
    },
    validate: (d, v) => {
      if (!v) return true;
      const name = d.querySelector("#npName");
      if (!name.value.trim()) { name.classList.add("bad"); name.focus(); return false; }
      const t = tpls[sel];
      for (const inp of d.querySelectorAll("#npFields [data-f]")) {
        const f = t.fields[+inp.dataset.f];
        if (f.check && !new RegExp(f.check).test(inp.value.trim())) { inp.classList.add("bad"); inp.focus(); toast(f.hint || `« ${f.label} » n'est pas valide.`, "info"); return false; }
      }
      return true;
    },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Créer le projet", kind: "primary", value: true, primary: true }],
  });
  if (!res.value) return;
  const d = res.dialog, t = tpls[sel];
  const name = d.querySelector("#npName").value.trim();
  const v = templateVars(name);
  d.querySelectorAll("#npFields [data-f]").forEach((inp) => { v[t.fields[+inp.dataset.f].id] = inp.value.trim(); });
  let files;
  try { files = t.files(v) || {}; } catch (e) { toast(`Modèle « ${t.name} » : ${e.message || e}`, "error"); return; }
  try {
    const path = await invoke("project_create_from", { name, parent: d.dataset.dir || null, files });
    await openProject(path);
    const rel = typeof t.open === "function" ? t.open(v) : t.open;
    const first = rel ? await invoke("open_path_cmd", { path: joinPath(path, rel) }).catch(() => null) : await invoke("project_find_note", { root: path, name: "Accueil" });
    if (first) openNoteQuiet(first);
    if (Object.keys(files).some((f) => f.startsWith(".notes/"))) toast("Projet créé ! Lance-le avec ▶ (F6).", "ok");
    else if (tplGroup(t) === "notes") toast("Projet créé ! Tout est rangé dans l'arbre, à gauche.", "ok");
  } catch (e) { toast(String(e), "error"); }
}

/* ---------- lancer le projet (F6) ---------- */
async function runProject(fenetre = false) {
  const root = state.settings.project;
  if (!root) { toast("Ouvre d'abord un projet (onglet Projets).", "info"); return; }
  if (!(await communTrust(root))) return;
  let cmds;
  try { cmds = await invoke("project_commands", { root }); } catch (e) { toast(String(e), "error"); return; }
  if (!cmds.length) {
    toast("Rien à lancer : ce projet ne contient pas de programme. Pour en créer un, choisis un modèle de « Programmation », ou ajoute .notes/projet.json.", "info");
    return;
  }
  const go = (i) => {
    const c = cmds[i];
    if (c.ouvrir) {
      invoke("project_run", { root, index: i, extra: extToolExes() }).then(() => toast("Ouvert dans le navigateur", "ok")).catch((e) => toast(String(e), "error"));
      return;
    }
    runShellLine({ ref: { root, index: i }, fenetre });
  };
  if (cmds.length === 1) { go(0); return; }
  closeTreeMenu();
  const r = $("projRun").getBoundingClientRect();
  const m = document.createElement("div");
  m.className = "popover tree-menu run-menu";
  m.innerHTML = `<div class="pop-title">Lancer le projet</div>` + cmds.map((c, i) => `<button class="tm-item" data-i="${i}">${svg(c.ouvrir ? "external" : i === 0 ? "play" : "terminal")}<span>${esc(c.nom)}</span>${c.cmd ? `<small>${esc(c.cmd)}</small>` : ""}</button>`).join("");
  document.body.appendChild(m);
  m.style.left = Math.min(r.left, innerWidth - m.offsetWidth - 8) + "px";
  m.style.top = r.bottom + 6 + "px";
  m.addEventListener("click", (e) => { const b = e.target.closest(".tm-item"); if (b) { closeTreeMenu(); go(+b.dataset.i); } });
  proj.menu = m;
}

async function openFolder() {
  const dir = await invoke("pick_folder", { title: "Ouvrir un dossier comme projet" }).catch((e) => { toast(String(e), "error"); return null; });
  if (dir) openProject(dir);
}

/* ---------- arbre des fichiers ---------- */
function renderProject() {
  const root = state.settings.project;
  proj.head.hidden = !root;
  communSoon();
  proj.tree.hidden = !root || !proj.hits.hidden;
  proj.empty.hidden = !!root;
  gitProject();
  if (!root) { renderProjectEmpty(); return; }
  proj.name.querySelector("span").textContent = fileName(root) || root;
  proj.name.dataset.tip = `${root}\n(clic : menu du projet)`;
  loadTree();
}

/** Projets récents, avec ceux dont le dossier n'existe plus signalés. */
async function recentProjects(skipCurrent = false) {
  const list = (state.settings.projects || []).filter((p) => !(skipCurrent && isCurrent(p)));
  const ok = await invoke("project_status", { paths: list }).catch(() => list.map(() => true));
  return list.map((path, i) => ({ path, missing: ok[i] === false }));
}
async function renderProjectEmpty() {
  const recents = await recentProjects();
  if (state.settings.project) return;
  proj.empty.innerHTML = `
    <div class="pe-ic">${svg("folder")}</div>
    <b>Projets</b>
    <p>Regroupe des notes et du code dans un dossier, relie tes notes avec [[Nom]] et navigue dans tes fichiers.</p>
    <button class="btn primary" data-act="new">${svg("folderPlus")}<span>Nouveau projet</span></button>
    <button class="btn" data-act="open">${svg("folderOpen")}<span>Ouvrir un dossier</span></button>
    <button class="btn" data-act="cloud">${svg("cloud")}<span>Cloud et NAS</span></button>
    <button class="btn" data-act="obsidian">${svg("obsidian")}<span>Importer depuis Obsidian</span></button>
    <button class="btn" data-act="import">${svg("download")}<span>Importer…</span></button>
    ${recents.length ? `<div class="pe-sec">Récents</div>${recents.map((r, i) => `
      <div class="pe-row${r.missing ? " missing" : ""}" data-i="${i}">
        <button class="pe-recent" data-tip="${esc(r.path)}${r.missing ? "\n(dossier introuvable)" : ""}">${svg("folder")}<span class="pe-text"><span class="pe-name">${esc(fileName(r.path) || r.path)}</span><small>${r.missing ? "Introuvable · " : ""}${esc(parentOf(r.path))}</small></span></button>
        <button class="pe-x" data-tip="Retirer de la liste (le dossier reste sur le disque)">${svg("x")}</button>
      </div>`).join("")}` : ""}`;
  proj.empty.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => (b.dataset.act === "new" ? newProject() : b.dataset.act === "cloud" ? openCloud() : b.dataset.act === "obsidian" ? openObsidianImport() : b.dataset.act === "import" ? openImport() : openFolder())));
  proj.empty.querySelectorAll(".pe-row").forEach((row) => {
    const r = recents[+row.dataset.i];
    row.querySelector(".pe-recent").addEventListener("click", () => openProject(r.path));
    row.querySelector(".pe-x").addEventListener("click", async () => {
      try { await forgetProject(r.path, false); okToast(`« ${fileName(r.path)} » est retiré de la liste.`); } catch (e) { toast(String(e), "error"); }
    });
    row.addEventListener("contextmenu", (e) => { e.preventDefault(); projectMenu(e.clientX, e.clientY, r.path, r.missing); });
  });
}

/** Actualise l'arbre sans perdre les dossiers ouverts, la sélection ni le défilement. */
function refreshTree() {
  if (state.settings.project && !proj.panePro.hidden && proj.hits.hidden) loadTree();
}
async function loadTree() {
  const root = state.settings.project;
  if (!root) return;
  const token = ++proj.treeToken;
  const scroll = proj.tree.scrollTop;
  const sel = proj.tree.querySelector(".tn.sel");
  const selPath = sel ? sel.dataset.path : null;
  try {
    const entries = await invoke("project_list", { path: root });
    const frag = document.createDocumentFragment();
    await appendEntries(frag, entries, 0);
    if (token !== proj.treeToken || state.settings.project !== root) return; // une actualisation plus récente a gagné
    proj.tree.replaceChildren(frag);
    if (!entries.length) proj.tree.innerHTML = `<div class="tree-empty">Dossier vide : crée ta première note avec ${svg("filePlus")}<br><small>ou glisse des fichiers ici depuis l'Explorateur.</small></div>`;
    if (selPath) selectRow(rowOf(selPath), false);
    proj.tree.scrollTop = scroll;
    markClip();
    markTree();
    gitMark();
    communMark();
    gitSoon(700); // des fichiers ont pu changer
  } catch (e) {
    if (token !== proj.treeToken) return;
    const [exists] = await invoke("project_status", { paths: [root] }).catch(() => [true]);
    proj.tree.innerHTML = `<div class="tree-empty">${esc(exists ? String(e) : "Le dossier de ce projet n'existe plus (déplacé, renommé ou supprimé ?).")}
      <br><button class="btn" data-a="close">Fermer ce projet</button>${exists ? "" : ` <button class="btn" data-a="forget">Retirer de la liste</button>`}</div>`;
    proj.tree.querySelector('[data-a="close"]').addEventListener("click", closeProject);
    proj.tree.querySelector('[data-a="forget"]')?.addEventListener("click", () => forgetProject(root, false).catch((err) => toast(String(err), "error")));
  }
}
/** Ajoute les lignes d'un dossier ; les sous-dossiers ouverts sont lus en parallèle. */
async function appendEntries(parent, entries, depth) {
  const pending = [];
  for (const e of entries) {
    const row = document.createElement("div");
    row.className = "tn" + (e.dir ? " dir" : "");
    row.dataset.path = e.path;
    if (e.dir) row.dataset.dir = "1";
    row.style.setProperty("--d", depth);
    const t = typeOf(e.ext);
    row.innerHTML = e.dir
      ? `<span class="tn-chev">${svg("chevronRight")}</span>${svg("folder")}<span class="tn-name"></span>`
      : `<span class="tn-chev"></span><span class="tn-ic">${fileIcon(e.ext)}</span><span class="tn-name"></span>`;
    row.querySelector(".tn-name").textContent = e.dir || !t || t.kind === "code" ? e.name : e.name.replace(/\.(md|txt)$/i, "");
    if (!e.dir && e.name !== row.querySelector(".tn-name").textContent) row.dataset.tip = e.name;
    parent.appendChild(row);
    if (e.dir) {
      const kids = document.createElement("div");
      kids.className = "tn-kids";
      kids.dataset.for = e.path;
      parent.appendChild(kids);
      if (proj.open.has(normPath(e.path))) {
        row.classList.add("open");
        pending.push(invoke("project_list", { path: e.path })
          .then((list) => appendEntries(kids, list, depth + 1))
          .catch(() => { proj.open.delete(normPath(e.path)); row.classList.remove("open"); kids.hidden = true; }));
      } else kids.hidden = true;
    }
  }
  if (entries.length >= 5000) {
    const more = document.createElement("div");
    more.className = "tn tn-more";
    more.style.setProperty("--d", depth);
    more.textContent = "Dossier très grand : seuls les 5 000 premiers éléments sont affichés.";
    parent.appendChild(more);
  }
  await Promise.all(pending);
}
function fileIcon(ext) {
  const t = typeOf(ext) || (typeof extEditorType === "function" ? extEditorType(ext) : null);
  if (BINARY_EXT.has(ext)) return `<span class="fi bin">${svg("box")}</span>`;
  if (!t && !NotesCode.byExt(ext).id) return `<span class="fi">${svg("fileText")}</span>`;
  if (t && (t.ext === "txt" || t.ext === "md")) return `<span class="fi note">${svg("fileText")}</span>`;
  return typeBadge(t || { ext, name: ext });
}
const rowOf = (path) => [...proj.tree.querySelectorAll(".tn[data-path]")].find((r) => normPath(r.dataset.path) === normPath(path)) || null;
const depthOf = (row) => +row.style.getPropertyValue("--d") || 0;
async function toggleDir(row, open = !row.classList.contains("open")) {
  const path = row.dataset.path;
  const kids = row.nextElementSibling;
  row.classList.toggle("open", open);
  if (open) {
    proj.open.add(normPath(path));
    if (!kids.childElementCount) {
      try { await appendEntries(kids, await invoke("project_list", { path }), depthOf(row) + 1); } catch (e) { toast(String(e), "error"); }
    }
    kids.hidden = false;
    markClip();
    markTree();
    gitMark();
    communMark();
  } else {
    proj.open.delete(normPath(path));
    kids.hidden = true;
    communMark();
  }
  saveOpen();
}
/** Replie tous les dossiers. */
function collapseAll() {
  proj.open.clear();
  saveOpen();
  proj.tree.querySelectorAll(".tn.open").forEach((r) => { r.classList.remove("open"); r.nextElementSibling.hidden = true; });
}
function markTree() {
  const n = active();
  const cur = n && n.path ? normPath(n.path) : "";
  let found = false;
  proj.tree.querySelectorAll(".tn").forEach((r) => {
    const on = !!cur && normPath(r.dataset.path) === cur;
    r.classList.toggle("active", on);
    if (on) { found = true; if (!proj.tree.hidden) r.scrollIntoView({ block: "nearest" }); }
  });
  // fichier du projet dans un dossier fermé : on ouvre ses dossiers parents (une seule fois par fichier)
  const root = state.settings.project;
  if (!found && cur && root && inProject(n) && proj.revealed !== cur && proj.tree.childElementCount) {
    proj.revealed = cur;
    let dir = parentOf(n.path);
    while (dir && isUnder(dir, root) && normPath(dir) !== normPath(root)) { proj.open.add(normPath(dir)); dir = parentOf(dir); }
    saveOpen();
    loadTree();
  }
}
/** Sélectionne une ligne de l'arbre (clavier, après un collage…). */
function selectRow(row, scroll = true) {
  proj.tree.querySelectorAll(".tn.sel").forEach((r) => r.classList.remove("sel"));
  if (!row) return;
  row.classList.add("sel");
  if (scroll) row.scrollIntoView({ block: "nearest" });
}
/** Dossier où créer / coller : le dossier sélectionné, celui du fichier sélectionné (ou ouvert), sinon la racine. */
function targetDir(row = proj.tree.querySelector(".tn.sel") || proj.tree.querySelector(".tn.active")) {
  if (!row || !row.dataset.path) return state.settings.project;
  return row.dataset.dir ? row.dataset.path : parentOf(row.dataset.path);
}
const visibleRows = () => [...proj.tree.querySelectorAll(".tn[data-path]")].filter((r) => r.offsetParent !== null);

/** Ouvre un fichier du projet sans message (comme un clic dans l'explorateur de fichiers). */
async function openNoteQuiet(n) {
  upsert(n);
  state.activeId = null;
  await selectNote(n.id, false);
  markTree();
}
/** Fichiers que Windows, macOS ou Linux lancent au lieu de les ouvrir : jamais d'un simple clic dans l'arbre. */
const PROGRAM_EXT = /^(exe|msi|msix|appx|com|scr|pif|cpl|msc|lnk|url|jar|gadget|application|appref-ms|app|dmg|pkg|command|appimage|deb|rpm|desktop)$/i;
async function openTreeFile(path) {
  const ext = extOf(path);
  if (PROGRAM_EXT.test(ext)) {
    const res = await modal({
      title: `Lancer « ${fileName(path)} » ?`,
      text: "Ce fichier est un programme (ou un raccourci), pas une note. Ne le lance que si tu sais d'où il vient.",
      actions: [{ label: "Annuler", kind: "ghost", value: false, primary: true }, { label: "Lancer", kind: "danger", value: true }],
    });
    if (res.value) invoke("open_external", { path }).catch((e) => toast(String(e), "error"));
    return;
  }
  if (typeof extView === "function" && extView(path)) return; // lecteur d'une extension (PDF…)
  if (BINARY_EXT.has(ext)) { invoke("open_external", { path }).catch((e) => toast(String(e), "error")); return; }
  await flush();
  try { await openNoteQuiet(await invoke("open_path_cmd", { path })); } catch (e) {
    // fichier que Notes ne sait pas lire : on l'ouvre avec Windows
    if (/pas un fichier texte/.test(String(e))) invoke("open_external", { path }).catch(() => toast(String(e), "error"));
    else toast(String(e), "error");
  }
}

proj.tree.addEventListener("click", (e) => {
  const row = e.target.closest(".tn[data-path]");
  if (!row || proj.dragged) return;
  selectRow(row, false);
  if (row.dataset.dir) toggleDir(row); else openTreeFile(row.dataset.path);
});
proj.tree.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const row = e.target.closest(".tn[data-path]");
  if (row) selectRow(row, false);
  treeMenu(e.clientX, e.clientY, row);
});
/* --- clavier : flèches, Entrée, F2, Suppr, Ctrl+C / X / V / D --- */
proj.tree.addEventListener("keydown", (e) => {
  const rows = visibleRows();
  const row = proj.tree.querySelector(".tn.sel") || proj.tree.querySelector(".tn.active");
  const i = row ? rows.indexOf(row) : -1;
  const k = e.key, ctrl = e.ctrlKey || e.metaKey;
  const go = (r) => { e.preventDefault(); if (r) selectRow(r); };
  if (k === "ArrowDown") return go(rows[Math.min(rows.length - 1, i + 1)]);
  if (k === "ArrowUp") return go(rows[Math.max(0, i - 1)] || rows[0]);
  if (k === "Home") return go(rows[0]);
  if (k === "End") return go(rows[rows.length - 1]);
  if (k === "Escape" && proj.clip) { proj.clip = null; markClip(); return; }
  if (ctrl && !e.shiftKey && !e.altKey && k.toLowerCase() === "v") { e.preventDefault(); pasteInto(targetDir(row)); return; }
  if (!row) return;
  if (k === "ArrowRight") {
    e.preventDefault();
    if (row.dataset.dir && !row.classList.contains("open")) toggleDir(row, true);
    else if (row.dataset.dir) selectRow(rows[i + 1] && depthOf(rows[i + 1]) > depthOf(row) ? rows[i + 1] : row);
  } else if (k === "ArrowLeft") {
    e.preventDefault();
    if (row.dataset.dir && row.classList.contains("open")) toggleDir(row, false);
    else selectRow(rows.slice(0, i).reverse().find((r) => depthOf(r) < depthOf(row)) || row);
  } else if (k === "Enter") { e.preventDefault(); if (row.dataset.dir) toggleDir(row); else openTreeFile(row.dataset.path); }
  else if (k === "F2") { e.preventDefault(); renameEntry(row); }
  else if (k === "Delete") { e.preventDefault(); deleteEntry(row); }
  else if (ctrl && !e.shiftKey && !e.altKey) {
    const c = k.toLowerCase();
    if (c === "c" || c === "x") { e.preventDefault(); setClip(row.dataset.path, c === "x"); }
    else if (c === "d") { e.preventDefault(); duplicateEntry(row); }
  }
});

/* --- copier / couper / coller / dupliquer --- */
function setClip(path, cut) {
  proj.clip = { path, cut };
  markClip();
  okToast(cut ? `« ${fileName(path)} » coupé : Ctrl+V dans un dossier pour le déplacer.` : `« ${fileName(path)} » copié : Ctrl+V dans un dossier pour le coller.`);
}
function markClip() {
  const c = proj.clip && proj.clip.cut ? normPath(proj.clip.path) : "";
  proj.tree.querySelectorAll(".tn[data-path]").forEach((r) => r.classList.toggle("cut", !!c && normPath(r.dataset.path) === c));
}
/** Après une création, un collage… : actualise l'arbre et sélectionne le nouvel élément. */
async function showNew(path, dir) {
  if (dir) { proj.open.add(normPath(dir)); saveOpen(); }
  await loadTree();
  selectRow(rowOf(path));
  proj.tree.focus({ preventScroll: true });
}
async function pasteInto(dir) {
  const c = proj.clip;
  if (!c || !dir) return;
  await flush();
  try {
    let dest;
    if (c.cut) {
      if (normPath(parentOf(c.path)) === normPath(dir)) { proj.clip = null; markClip(); return; }
      dest = await invoke("project_move", { path: c.path, dir });
      proj.clip = null;
      await refreshNotesPaths();
    } else dest = await invoke("project_copy", { path: c.path, dir });
    await showNew(dest, dir);
    loadGraph();
  } catch (e) { toast(String(e), "error"); }
}
async function duplicateEntry(row) {
  try {
    const dest = await invoke("project_copy", { path: row.dataset.path, dir: parentOf(row.dataset.path) });
    await showNew(dest);
    loadGraph();
  } catch (e) { toast(String(e), "error"); }
}

/* --- glisser un fichier sur un dossier pour le déplacer (Ctrl : copier) --- */
proj.tree.addEventListener("pointerdown", (e) => {
  const row = e.target.closest(".tn[data-path]");
  if (!row || e.button !== 0) return;
  const x0 = e.clientX, y0 = e.clientY;
  let ghost = null, target = null, copy = false;
  proj.dragged = false;
  const move = (ev) => {
    if (!ghost && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
    if (!ghost) {
      ghost = document.createElement("div");
      ghost.className = "tn-ghost";
      document.body.appendChild(ghost);
      proj.dragged = true;
    }
    copy = ev.ctrlKey;
    ghost.textContent = (copy ? "Copier « " : "") + row.querySelector(".tn-name").textContent + (copy ? " »" : "");
    ghost.style.left = ev.clientX + 12 + "px";
    ghost.style.top = ev.clientY + 6 + "px";
    const over = document.elementFromPoint(ev.clientX, ev.clientY);
    const t = over && over.closest(".tn[data-dir], .tree");
    proj.tree.querySelectorAll(".drop-on").forEach((r) => r.classList.remove("drop-on"));
    proj.tree.classList.remove("drop-on");
    target = t && t !== row && !isUnder(t.dataset ? t.dataset.path || "" : "", row.dataset.path) ? t : null;
    if (target) target.classList.add("drop-on");
  };
  const up = async () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    proj.tree.querySelectorAll(".drop-on").forEach((r) => r.classList.remove("drop-on"));
    proj.tree.classList.remove("drop-on");
    if (ghost) ghost.remove();
    setTimeout(() => { proj.dragged = false; }, 0);
    if (!ghost || !target) return;
    const dir = target.classList.contains("tree") ? state.settings.project : target.dataset.path;
    if (!copy && normPath(parentOf(row.dataset.path)) === normPath(dir)) return;
    await flush();
    try {
      const dest = await invoke(copy ? "project_copy" : "project_move", { path: row.dataset.path, dir });
      if (!copy) await refreshNotesPaths();
      await showNew(dest, dir);
      loadGraph();
    } catch (err) { toast(String(err), "error"); }
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
});

/* --- fichiers glissés depuis l'Explorateur de Windows --- */
/** Dossier de l'arbre sous le pointeur (position en pixels physiques), ou null hors de l'arbre. */
function dropDirAt(pos) {
  const root = state.settings.project;
  if (!root || !pos || proj.panePro.hidden || proj.tree.hidden) return null;
  const dpr = typeof persoPxRatio === "function" ? persoPxRatio() : devicePixelRatio; // taille de l'interface comprise
  const x = pos.x / dpr, y = pos.y / dpr;
  const r = proj.tree.getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  const row = document.elementsFromPoint(x, y).map((n) => n.closest && n.closest(".tn[data-path]")).find(Boolean);
  return row ? targetDir(row) : root;
}
function setDropDir(dir, force = false) {
  if (!force && (dir || null) === proj.dropDir) return;
  proj.dropDir = dir || null;
  invoke("project_drop_target", { dir: proj.dropDir }).catch(() => {});
  showDropDir(proj.dropDir);
}
function showDropDir(dir) {
  proj.tree.querySelectorAll(".drop-on").forEach((r) => r.classList.remove("drop-on"));
  proj.tree.classList.toggle("drop-on", !!dir && isCurrent(dir));
  const row = dir && !isCurrent(dir) ? rowOf(dir) : null;
  if (row) row.classList.add("drop-on");
  el.drop.classList.toggle("to-tree", !!dir);
}
async function imported({ dir, paths, errors }) {
  for (const e of errors || []) toast(String(e), "error");
  if (!paths || !paths.length) return;
  await showNew(paths[0], isCurrent(dir) ? null : dir);
  loadGraph();
  okToast(paths.length > 1 ? `${paths.length} éléments copiés dans « ${fileName(dir)} ».` : `« ${fileName(paths[0])} » copié dans « ${fileName(dir)} ».`);
}

/* --- menu clic droit --- */
/** Affiche un menu : items = [icône, texte, action, classe?, raccourci?] ou null (séparateur). */
function popMenu(x, y, items, title = "") {
  closeTreeMenu();
  const m = document.createElement("div");
  m.className = "popover tree-menu";
  m.innerHTML = (title ? `<div class="pop-title">${esc(title)}</div>` : "") + items.map((it, i) => (it
    ? `<button class="tm-item ${it[3] || ""}" data-i="${i}">${svg(it[0])}<span>${esc(it[1])}</span>${it[4] ? `<small class="tm-key">${esc(it[4])}</small>` : ""}</button>`
    : `<div class="tm-sep"></div>`)).join("");
  document.body.appendChild(m);
  m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + "px";
  m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8)) + "px";
  m.addEventListener("click", (e) => { const b = e.target.closest(".tm-item"); if (b) { closeTreeMenu(); items[+b.dataset.i][2](); } });
  proj.menu = m;
  return m;
}
function treeMenu(x, y, row) {
  const isDir = !row || !!row.dataset.dir;
  const path = row ? row.dataset.path : state.settings.project;
  const dir = targetDir(row);
  const clip = proj.clip;
  const items = [
    ["filePlus", "Nouvelle note ou fichier…", () => projectAsk(dir)],
    ["folderPlus", "Nouveau dossier…", () => newFolder(dir)],
    ...(clip ? [["clipboard", `Coller « ${fileName(clip.path)} »`, () => pasteInto(dir), "", "Ctrl+V"]] : []),
  ];
  if (row) {
    const versions = [...historyTreeItems(path, isDir), ...gitTreeItems(path, isDir)];
    if (versions.length) items.push(null, ...versions);
    const more = typeof extMenuItems === "function" ? extMenuItems("tree", { path, dir: isDir, name: fileName(path), ext: isDir ? "" : extOf(path) }) : [];
    if (shareable(path, isDir)) more.unshift({ icon: "share", label: "Partager…", fn: () => sharePath(path) });
    if (more.length) items.push(null, ...more.map((m) => [m.icon, m.label, m.fn]));
    items.push(null,
      ...(!isDir ? [["external", "Ouvrir avec Windows", () => invoke("open_external", { path }).catch((e) => toast(String(e), "error"))]] : []),
      ["scissors", "Couper", () => setClip(path, true), "", "Ctrl+X"],
      ["copy", "Copier", () => setClip(path, false), "", "Ctrl+C"],
      ["files", "Dupliquer", () => duplicateEntry(row), "", "Ctrl+D"],
      null,
      ["edit", "Renommer…", () => renameEntry(row), "", "F2"],
      ["link", "Copier le chemin", () => copyText(path)],
      ["link", "Copier le chemin relatif", () => copyText(path.slice(state.settings.project.length).replace(/^[\\/]+/, ""), "Chemin relatif copié")],
      isDir ? ["folderOpen", "Ouvrir dans l'Explorateur", () => invoke("open_external", { path }).catch((e) => toast(String(e), "error"))]
        : ["folderOpen", "Afficher dans l'Explorateur", () => invoke("show_in_folder", { path }).catch((e) => toast(String(e), "error"))],
      null,
      ["trash", "Supprimer", () => deleteEntry(row), "danger", "Suppr"]);
  } else {
    items.push(null,
      ["collapse", "Tout replier", collapseAll],
      ["refresh", "Actualiser", () => { loadTree(); loadGraph(); }],
      ["folderOpen", "Ouvrir dans l'Explorateur", () => invoke("open_external", { path }).catch((e) => toast(String(e), "error"))]);
  }
  popMenu(x, y, items);
}
function closeTreeMenu() { if (proj.menu) { proj.menu.remove(); proj.menu = null; } }
document.addEventListener("mousedown", (e) => { if (proj.menu && !proj.menu.contains(e.target)) closeTreeMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeTreeMenu(); });

/** Problème d'un nom sous Windows (vérifié aussi côté Rust), ou "" s'il est bon. */
function nameProblem(name) {
  const n = name.trim().replace(/[. ]+$/, "");
  if (!n) return "Donne un nom.";
  const bad = n.match(/[\\/:*?"<>|\x00-\x1f]/);
  if (bad) return `Un nom ne peut pas contenir ${bad[0] < " " ? "de caractère invisible" : `« ${bad[0]} »`} (interdits : \\ / : * ? " < > |).`;
  const base = n.split(".")[0].trim().toUpperCase();
  if (/^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])$/.test(base)) return `« ${base} » est un nom réservé par Windows : choisis-en un autre.`;
  if (n.length > 200) return "Ce nom est trop long (200 caractères au plus).";
  return "";
}
/** Demande un nom (renommer, nouveau dossier). `whole` : tout sélectionner, sinon le nom sans l'extension. */
async function askName(title, value, label = "Nom", whole = false) {
  const res = await modal({
    html: `<h3>${esc(title)}</h3><label class="field"><span>${esc(label)}</span><input id="anName" type="text" autocomplete="off" spellcheck="false"></label><small class="an-err" hidden></small>`,
    focus: "#anName",
    build: (d) => {
      const inp = d.querySelector("#anName"), err = d.querySelector(".an-err");
      inp.value = value || "";
      inp.addEventListener("input", () => { inp.classList.remove("bad"); err.hidden = true; });
      const dot = (value || "").lastIndexOf(".");
      // comme l'Explorateur : seul le nom est sélectionné, pas l'extension
      if (!whole && dot > 0) requestAnimationFrame(() => requestAnimationFrame(() => inp.setSelectionRange(0, dot)));
    },
    validate: (d, v) => {
      if (!v) return true;
      const inp = d.querySelector("#anName"), err = d.querySelector(".an-err");
      const problem = nameProblem(inp.value);
      if (!problem) return true;
      err.textContent = problem;
      err.hidden = false;
      inp.classList.add("bad");
      inp.focus();
      return false;
    },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "OK", kind: "primary", value: true, primary: true }],
  });
  const v = res.value ? res.dialog.querySelector("#anName").value.trim() : "";
  return v || null;
}
async function newFolder(dir) {
  const name = await askName("Nouveau dossier", "", "Nom du dossier");
  if (!name) return;
  try {
    const path = await invoke("project_new_folder", { dir, name });
    await showNew(path, dir);
  } catch (e) { toast(String(e), "error"); }
}
async function renameEntry(row) {
  const old = fileName(row.dataset.path);
  const name = await askName(row.dataset.dir ? "Renommer le dossier" : "Renommer le fichier", old, "Nouveau nom", !!row.dataset.dir);
  if (!name || name === old) return;
  await flush();
  try {
    const to = await invoke("project_rename", { path: row.dataset.path, name });
    // les dossiers ouverts à l'intérieur restent ouverts
    const from = normPath(row.dataset.path);
    for (const k of [...proj.open]) if (isUnder(k, row.dataset.path)) { proj.open.delete(k); proj.open.add(normPath(to) + k.slice(from.length)); }
    saveOpen();
    if (proj.clip && isUnder(proj.clip.path, row.dataset.path)) proj.clip = null;
    await refreshNotesPaths();
    await showNew(to);
    loadGraph();
  } catch (e) { toast(String(e), "error"); }
}
async function deleteEntry(row) {
  const path = row.dataset.path;
  const name = fileName(path);
  if (state.settings.confirmations) {
    const res = await modal({
      title: row.dataset.dir ? `Supprimer le dossier « ${name} » ?` : `Supprimer « ${name} » ?`,
      text: (row.dataset.dir ? "Le dossier et tout ce qu'il contient vont dans la Corbeille de Windows (tu pourras les récupérer)." : "Le fichier va dans la Corbeille de Windows (tu pourras le récupérer).") + communGone(),
      actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Supprimer", kind: "danger-solid", value: true, primary: true }],
    });
    if (!res.value) return;
  }
  const n = active();
  const wasActive = n && n.path && isUnder(n.path, path);
  if (wasActive) { clearTimeout(state.timer); state.dirty = false; await state.queue; }
  // la ligne suivante sera sélectionnée
  const rows = visibleRows();
  const next = rows.slice(rows.indexOf(row) + 1).find((r) => !isUnder(r.dataset.path, path)) || rows.slice(0, rows.indexOf(row)).reverse()[0];
  try {
    await invoke("project_delete", { path });
    state.notes = state.notes.filter((x) => !(x.path && isUnder(x.path, path)));
    if (wasActive) closeEditor();
    if (proj.clip && isUnder(proj.clip.path, path)) proj.clip = null;
    for (const k of [...proj.open]) if (isUnder(k, path)) proj.open.delete(k);
    saveOpen();
    await loadTree();
    if (next) selectRow(rowOf(next.dataset.path));
    loadGraph();
    renderList();
  } catch (e) { toast(String(e), "error"); }
}
/** Après un renommage ou un déplacement : relit les chemins des notes. */
async function refreshNotesPaths() {
  const ext = (p) => (/\.[^.\\/]*$/.exec(p || "") || [""])[0];
  try {
    const cur = active(), before = cur && ext(cur.path);
    for (const [id, path, title] of await invoke("project_note_paths")) {
      const n = state.notes.find((x) => x.id === id);
      if (n) { n.path = path; n.title = title; }
    }
    const a = active();
    if (a) { el.title.value = a.title; renderFileChip(); }
    // type changé (« note.txt » → « note.py ») : la note affichée est relue dans son nouveau format
    if (a && a === cur && ext(a.path) !== before) {
      const fresh = await invoke("check_note", { id: a.id });
      if (fresh && state.activeId === a.id && !state.dirty) { upsert(fresh); renderNote(fresh, false); }
    }
  } catch { /* ignoré */ }
}

/* --- nouvelle note / nouveau fichier dans le projet --- */
async function projectAsk(dir) {
  const t = await pickType({ title: "Nouvelle note dans le projet", dir });
  if (t && t.template) t.template.create({ name: t.name, dir: t.dir });
  else if (t) projectNewFile(t);
}
async function projectNewFile(t) {
  try {
    const dir = t.dir || state.settings.project;
    const n = await invoke("project_new_file", { dir, name: t.name, ext: t.ext });
    await applyStarter(n);
    proj.open.add(normPath(dir));
    saveOpen();
    if (state.settings.tab !== "projet") setTab("projet");
    await loadTree();
    await openNoteQuiet(n);
    selectRow(rowOf(n.path));
    loadGraph();
    if (customEditorShown()) return;
    if (isPlainNote(n)) code.focus(); else el.editor.focus();
  } catch (e) { toast(String(e), "error"); }
}

/* --- en-tête : boutons et menu du projet --- */
$("projRun").addEventListener("click", () => runProject());
$("projNewFile").addEventListener("click", () => projectAsk(targetDir()));
$("projNewFolder").addEventListener("click", () => newFolder(targetDir()));
$("projRefresh").addEventListener("click", () => { loadTree(); loadGraph(); });
$("projGraph").addEventListener("click", showGraph);
/** Menu d'un projet : celui ouvert (nom en haut de l'onglet) ou un projet récent (clic droit). */
async function projectMenu(x, y, path, missing = false) {
  const cur = isCurrent(path);
  const items = missing
    ? [["x", "Retirer de la liste", () => forgetProject(path, false).catch((e) => toast(String(e), "error"))]]
    : [
      ...(cur ? [] : [["folderOpen", "Ouvrir", () => openProject(path)]]),
      ["edit", "Renommer le projet…", () => renameProject(path)],
      ["folderOpen", "Ouvrir dans l'Explorateur", () => invoke("open_external", { path }).catch((e) => toast(String(e), "error"))],
      ["link", "Copier le chemin", () => copyText(path)],
      ...(cur ? [["cog", "Commandes du projet (▶)…", editProjectCommands], ["collapse", "Tout replier", collapseAll]] : []),
      ...(cur ? [["columns", "Tableau des tâches (Kanban)", () => openKanban("project")]] : []),
      ["share", "Partager le projet…", () => partageProject(path)],
      ["upload", "Exporter le projet (site, PDF…)…", () => exportProject(path)],
      null,
      ...(cur ? [["x", "Fermer le projet", closeProject]] : [["x", "Retirer de la liste", () => forgetProject(path, false).catch((e) => toast(String(e), "error"))]]),
      ["trash", "Supprimer le projet…", () => removeProject(path), "danger"],
    ];
  popMenu(x, y, items, fileName(path) || path);
}
proj.name.addEventListener("click", async (e) => {
  e.stopPropagation();
  const r = proj.name.getBoundingClientRect();
  const root = state.settings.project;
  const recents = (await recentProjects(true)).slice(0, 8);
  const items = [
    ...recents.map((p) => [p.missing ? "alert" : "folder", (fileName(p.path) || p.path) + (p.missing ? " (introuvable)" : ""), () => openProject(p.path), p.missing ? "missing" : ""]),
    ...(recents.length ? [null] : []),
    ["folderPlus", "Nouveau projet…", () => newProject()],
    ["folderOpen", "Ouvrir un dossier…", openFolder],
    ["cloud", "Cloud et NAS…", openCloud],
    ["obsidian", "Importer depuis Obsidian…", () => openObsidianImport()],
    ["download", "Importer d'une autre appli…", () => openImport()],
    ["branch", "Copier un dépôt en ligne (Git)…", () => gitClone()],
    null,
    ["edit", "Renommer le projet…", () => renameProject(root)],
    ["folderOpen", "Ouvrir dans l'Explorateur", () => invoke("open_external", { path: root }).catch((er) => toast(String(er), "error"))],
    ["link", "Copier le chemin", () => copyText(root)],
    ["cog", "Commandes du projet (▶)…", editProjectCommands],
    ["columns", "Tableau des tâches (Kanban)", () => openKanban("project")],
    ["branch", "Versions du projet (Git)", () => gitOpenPanel()],
    ["share", "Partager le projet…", () => partageProject(root)],
    ["upload", "Exporter le projet (site, PDF…)…", () => exportProject(root)],
    null,
    ["x", "Fermer le projet", closeProject],
    ["trash", "Supprimer le projet…", () => removeProject(root), "danger"],
  ];
  const m = popMenu(r.left, r.bottom + 6, items, recents.length ? "Projets récents" : "");
  m.classList.add("proj-menu");
});
// retour dans Notes (après l'Explorateur, une compilation…) : l'arbre suit les changements du disque
window.addEventListener("focus", () => setTimeout(refreshTree, 120));

/* ---------- recherche dans le projet ---------- */
function focusProjectSearch() {
  if (!state.settings.project) return;
  setTab("projet");
  el.search.focus();
}
el.search.addEventListener("input", () => {
  if (state.settings.tab !== "projet" || !state.settings.project) return;
  clearTimeout(proj.searchTimer);
  const q = el.search.value.trim();
  if (!q) { showHits(false); return; }
  proj.searchTimer = setTimeout(async () => {
    let hits = [];
    try { hits = await invoke("project_search", { root: state.settings.project, query: q }); } catch (e) { toast(String(e), "error"); }
    if (el.search.value.trim() !== q) return;
    renderHits(hits, q);
  }, 220);
});
el.search.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.settings.tab === "projet") { el.search.value = ""; showHits(false); } });
function showHits(on) {
  proj.hits.hidden = !on;
  proj.tree.hidden = on || !state.settings.project;
  if (proj.head) proj.head.hidden = !state.settings.project;
}
function renderHits(hits, q) {
  showHits(true);
  if (!hits.length) { proj.hits.innerHTML = `<div class="tree-empty">Rien trouvé pour « ${esc(q)} ».</div>`; return; }
  const groups = new Map();
  for (const h of hits) { if (!groups.has(h.path)) groups.set(h.path, []); groups.get(h.path).push(h); }
  const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  // le mot trouvé en gras (sur le texte brut, puis échappé morceau par morceau)
  const mark = (t) => { let out = "", last = 0; for (const m of t.matchAll(re)) { out += esc(t.slice(last, m.index)) + `<mark>${esc(m[0])}</mark>`; last = m.index + m[0].length; } return out + esc(t.slice(last)); };
  proj.hits.innerHTML = `<div class="hits-head">${hits.length >= 300 ? "300+" : hits.length} résultat${hits.length > 1 ? "s" : ""} dans ${groups.size} fichier${groups.size > 1 ? "s" : ""}</div>`
    + [...groups].map(([path, hs]) => `
      <div class="hit-file" data-path="${esc(path)}" data-line="0" data-tip="${esc(path)}">${fileIcon(extOf(path))}<span>${mark(hs[0].name)}</span>${hs[0].dir ? `<small class="hit-dir">${esc(hs[0].dir)}</small>` : ""}</div>
      ${hs.filter((h) => h.line).map((h) => `<div class="hit-line" data-path="${esc(path)}" data-line="${h.line}"><small>${h.line}</small><span>${mark(h.text)}</span></div>`).join("")}`).join("");
}
proj.hits.addEventListener("click", async (e) => {
  const r = e.target.closest("[data-path]");
  if (!r) return;
  await openTreeFile(r.dataset.path);
  const line = +r.dataset.line;
  if (line && isPlainNote(active())) setTimeout(() => code.gotoLine(line), 30);
});

/* ---------- liens entre notes ---------- */
function loadGraph() {
  clearTimeout(proj.graphTimer);
  const root = state.settings.project;
  if (!root) return;
  invoke("project_graph", { root }).then((g) => {
    if (state.settings.project !== root) return;
    proj.graph = g;
    renderBacklinks(active());
    if (proj.graphView) proj.graphView.update(g);
  }).catch(() => { proj.graph = null; });
}
function projectNoteNames() {
  return proj.graph ? proj.graph.nodes.filter((n) => n.path).map((n) => n.name) : [];
}
/** Appelé après chaque enregistrement d'un fichier. */
function projectSaved(n, renamed) {
  if (!inProject(n)) return;
  gitSoon(700);
  if (renamed) loadTree();
  if (/\.(md|markdown|txt)$/i.test(n.path)) {
    clearTimeout(proj.graphTimer);
    proj.graphTimer = setTimeout(loadGraph, 1500);
  }
}
/** « Liens vers cette note » sous le texte. */
function renderBacklinks(n) {
  markTree();
  const box = el.backlinks;
  const g = proj.graph;
  if (!n || !n.path || !inProject(n) || !g || isPlainNote(n)) { box.hidden = true; return; }
  const me = g.nodes.findIndex((x) => x.path && normPath(x.path) === normPath(n.path));
  const from = me < 0 ? [] : [...new Set(g.links.filter(([, j]) => j === me).map(([i]) => i))].map((i) => g.nodes[i]);
  const to = me < 0 ? [] : [...new Set(g.links.filter(([i]) => i === me).map(([, j]) => j))].map((j) => g.nodes[j]);
  if (!from.length && !to.length) { box.hidden = true; return; }
  const chip = (x) => `<button class="bl-chip${x.path ? "" : " ghost"}" data-name="${esc(x.name)}">${svg(x.path ? "fileText" : "plus")}<span>${esc(x.name)}</span></button>`;
  box.innerHTML = (from.length ? `<div class="bl-sec"><span class="bl-title">${svg("link")}Liens vers cette note</span>${from.map(chip).join("")}</div>` : "")
    + (to.length ? `<div class="bl-sec"><span class="bl-title">${svg("external")}Cette note renvoie vers</span>${to.map(chip).join("")}</div>` : "");
  box.hidden = false;
}
el.backlinks.addEventListener("click", (e) => { const b = e.target.closest(".bl-chip"); if (b) openWiki(b.dataset.name); });

/* ---------- graphe ---------- */
function showGraph() {
  if (!state.settings.project) return;
  const focusBack = keepFocus();
  const back = document.createElement("div");
  back.className = "backdrop";
  back.innerHTML = `<div class="dialog graph-dlg" role="dialog" aria-label="Graphe du projet" tabindex="-1">
    <div class="gr-head">${svg("graph")}<b>Graphe de « ${esc(fileName(state.settings.project))} »</b><span class="muted gr-help">Clic : ouvrir · glisser : déplacer · molette : zoom</span>
    <button class="icon-btn gr-close" data-tip="Fermer (Échap)">${svg("x")}</button></div>
    <canvas class="gr-canvas"></canvas>
    <div class="gr-empty muted" hidden>Pas encore de liens : écris [[Nom d'une note]] dans une note pour les relier.</div></div>`;
  el.modalRoot.appendChild(back);
  back.firstElementChild.focus({ preventScroll: true });
  requestAnimationFrame(() => back.classList.add("open"));
  const canvas = back.querySelector("canvas");
  const view = graphView(canvas, back.querySelector(".gr-empty"));
  proj.graphView = view;
  if (proj.graph) view.update(proj.graph);
  loadGraph();
  const close = () => {
    view.stop();
    proj.graphView = null;
    document.removeEventListener("keydown", onKey, true);
    back.classList.remove("open");
    setTimeout(() => back.remove(), 240);
    focusBack();
  };
  const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onKey, true);
  back.addEventListener("mousedown", (e) => { if (e.target === back) close(); });
  back.querySelector(".gr-close").addEventListener("click", close);
  view.onOpen = (node) => { close(); openWiki(node.name); };
}

/** Graphe dessiné sur un canvas, avec une petite simulation de ressorts. */
function graphView(canvas, emptyEl) {
  const ctx = canvas.getContext("2d");
  let nodes = [], links = [], raf = 0, alive = true, heat = 1;
  let zoom = 1, panX = 0, panY = 0, hover = null, drag = null, userView = false;
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const size = () => {
    const r = canvas.getBoundingClientRect();
    canvas.width = r.width * devicePixelRatio;
    canvas.height = r.height * devicePixelRatio;
  };
  const toWorld = (x, y) => {
    const r = canvas.getBoundingClientRect();
    return { x: (x - r.left - r.width / 2 - panX) / zoom, y: (y - r.top - r.height / 2 - panY) / zoom };
  };
  const pick = (x, y) => {
    const p = toWorld(x, y);
    return nodes.find((n) => Math.hypot(n.x - p.x, n.y - p.y) < n.r + 4 / zoom) || null;
  };
  function update(g) {
    const old = new Map(nodes.map((n) => [n.key, n]));
    nodes = g.nodes.map((n, i) => {
      const key = (n.path || "fantome:" + n.name).toLowerCase();
      const o = old.get(key);
      const a = (i / Math.max(1, g.nodes.length)) * Math.PI * 2;
      return { ...n, key, x: o ? o.x : Math.cos(a) * 160 + Math.random() * 20, y: o ? o.y : Math.sin(a) * 160 + Math.random() * 20, vx: 0, vy: 0, deg: 0 };
    });
    links = g.links.map(([a, b]) => [nodes[a], nodes[b]]).filter(([a, b]) => a && b);
    for (const [a, b] of links) { a.deg++; b.deg++; }
    for (const n of nodes) n.r = 6 + Math.min(12, Math.sqrt(n.deg) * 3.5);
    emptyEl.hidden = !!links.length || nodes.length > 1;
    heat = 1;
  }
  function step() {
    const k = 0.06 * heat;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = a.x - b.x, dy = a.y - b.y;
        let d2 = dx * dx + dy * dy || 0.01;
        if (d2 > 250000) continue;
        const f = 4200 / d2;
        const d = Math.sqrt(d2);
        dx /= d; dy /= d;
        a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      }
    }
    for (const [a, b] of links) {
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      const f = (d - 120) * 0.04;
      a.vx += (dx / d) * f; a.vy += (dy / d) * f; b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
    }
    for (const n of nodes) {
      n.vx -= n.x * 0.004; n.vy -= n.y * 0.004;
      if (n === drag) { n.vx = n.vy = 0; continue; }
      n.x += Math.max(-20, Math.min(20, n.vx * k * 10));
      n.y += Math.max(-20, Math.min(20, n.vy * k * 10));
      n.vx *= 0.6; n.vy *= 0.6;
    }
    heat = Math.max(0.02, heat * 0.992);
  }
  /** Tant qu'on n'a ni zoomé ni déplacé la vue, le graphe se cadre tout seul. */
  function fit(w, h, dpr) {
    if (userView || !nodes.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
    const bw = Math.max(160, x1 - x0 + 120), bh = Math.max(160, y1 - y0 + 120);
    const target = Math.max(0.3, Math.min(2.2, Math.min(w / dpr / bw, h / dpr / bh) * 0.85));
    zoom += (target - zoom) * 0.12;
    panX += (-(x0 + x1) / 2 * zoom - panX) * 0.12;
    panY += (-(y0 + y1) / 2 * zoom - panY) * 0.12;
  }
  function draw() {
    const w = canvas.width, h = canvas.height, dpr = devicePixelRatio;
    fit(w, h, dpr);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, w / 2 + panX * dpr, h / 2 + panY * dpr);
    const cur = active();
    const curPath = cur && cur.path ? normPath(cur.path) : "";
    const near = new Set();
    if (hover) for (const [a, b] of links) { if (a === hover) near.add(b); if (b === hover) near.add(a); }
    ctx.lineWidth = 1 / zoom;
    for (const [a, b] of links) {
      ctx.strokeStyle = hover && (a === hover || b === hover) ? css("--accent") : css("--line-2");
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.font = `${12 / Math.max(0.6, zoom)}px ${css("--font")}`;
    ctx.textAlign = "center";
    for (const n of nodes) {
      const isCur = n.path && normPath(n.path) === curPath;
      const dim = hover && n !== hover && !near.has(n);
      ctx.globalAlpha = dim ? 0.3 : 1;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fillStyle = isCur || n === hover ? css("--accent") : n.path ? css("--accent-text") : css("--surface-3");
      if (n.path && !isCur && n !== hover) {
        // fond plein d'abord, pour que les traits ne se voient pas à travers le rond
        const c = ctx.fillStyle; ctx.fillStyle = css("--surface"); ctx.fill(); ctx.fillStyle = c;
        ctx.globalAlpha *= 0.6;
      }
      ctx.fill();
      ctx.globalAlpha = dim ? 0.3 : 1;
      if (!n.path) { ctx.strokeStyle = css("--faint"); ctx.setLineDash([3, 3]); ctx.stroke(); ctx.setLineDash([]); }
      if (zoom > 0.55 || n === hover || isCur || n.deg > 3) {
        ctx.fillStyle = n.path ? css("--text") : css("--faint");
        ctx.fillText(n.name, n.x, n.y + n.r + 14 / Math.max(0.6, zoom));
      }
    }
    ctx.globalAlpha = 1;
  }
  function loop() {
    if (!alive) return;
    if (heat > 0.03 || drag) step();
    draw();
    raf = requestAnimationFrame(loop);
  }
  size();
  new ResizeObserver(size).observe(canvas);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    userView = true;
    const f = Math.exp(-e.deltaY * 0.0015);
    zoom = Math.max(0.2, Math.min(4, zoom * f));
  }, { passive: false });
  let panning = null, moved = false;
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    moved = false;
    drag = pick(e.clientX, e.clientY);
    if (!drag) panning = { x: e.clientX - panX, y: e.clientY - panY };
    heat = Math.max(heat, 0.3);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (drag) { const p = toWorld(e.clientX, e.clientY); drag.x = p.x; drag.y = p.y; moved = true; heat = Math.max(heat, 0.3); return; }
    if (panning) { panX = e.clientX - panning.x; panY = e.clientY - panning.y; moved = userView = true; return; }
    hover = pick(e.clientX, e.clientY);
    canvas.style.cursor = hover ? "pointer" : "grab";
  });
  canvas.addEventListener("pointerup", () => {
    if (drag && !moved && api.onOpen) api.onOpen(drag);
    drag = null; panning = null;
  });
  raf = requestAnimationFrame(loop);
  const api = { update, stop() { alive = false; cancelAnimationFrame(raf); }, onOpen: null };
  return api;
}

/* ================== Démarrage ================== */
gitStart();
start();
