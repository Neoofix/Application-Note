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
};
const BINARY_EXT = new Set(["png", "jpg", "jpeg", "gif", "bmp", "ico", "webp", "svgz", "tif", "tiff", "psd", "mp3", "wav", "ogg", "flac", "mp4", "mkv", "avi", "mov", "webm", "zip", "7z", "rar", "gz", "tar", "exe", "dll", "msi", "pdf", "ttf", "otf", "woff", "woff2", "iso", "db", "sqlite", "class", "jar", "pyc", "o", "obj", "lib", "pdb", "ppt"]);
const saveOpen = () => localStorage.setItem("notes.ouverts", JSON.stringify([...proj.open].slice(-300)));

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
}
$("sideTabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setTab(b.dataset.tab); });

/* ---------- ouvrir / fermer un projet ---------- */
function initProjects() {
  setTab(state.settings.tab === "projet" ? "projet" : "notes");
  if (state.settings.project) loadGraph();
}
async function openProject(path) {
  await flush();
  const list = (state.settings.projects || []).filter((p) => normPath(p) !== normPath(path));
  list.unshift(path);
  changeSetting("projects", list.slice(0, 12));
  changeSetting("project", path);
  proj.graph = null;
  setTab("projet");
  renderList();
  loadGraph();
  if (typeof emitExt === "function") emitExt("project", path);
}
function closeProject() {
  changeSetting("project", null);
  proj.graph = null;
  renderProject();
  renderList();
}
/** Tous les modèles : ceux de Notes puis ceux des extensions. */
function allTemplates() {
  return [...TEMPLATES, ...(typeof exts !== "undefined" ? exts.templates : [])];
}
const fieldDefault = (f, v) => (typeof f.default === "function" ? f.default(v) : f.default ?? (f.options ? (f.options[0].value ?? f.options[0]) : ""));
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
      <label class="search tp-search">${svg("search")}<input type="text" placeholder="Rechercher un modèle : python, c++, minecraft…" autocomplete="off" spellcheck="false"></label>
      <div class="tp-list np-list"></div>
      <div class="np-fields" id="npFields"></div>
      <div class="np-where"><span class="muted">Dans</span> <span class="path" id="npDir">Documents › Projets Notes</span>
        <button class="btn ghost" id="npPick">${svg("folderOpen")}<span>Changer…</span></button></div>`,
    focus: "#npName",
    build: (d) => {
      const name = d.querySelector("#npName"), q = d.querySelector(".tp-search input"), list = d.querySelector(".np-list"), fields = d.querySelector("#npFields");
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
      };
      const draw = () => {
        const words = fold(q.value.trim()).split(/\s+/).filter(Boolean);
        shown = tpls.filter((t) => words.every((w) => fold(`${t.name} ${t.description || ""} ${t.lang} ${t.from || ""}`).includes(w)));
        list.innerHTML = shown.length ? `<div class="tp-rows np-rows">${shown.map((t) => {
          const i = tpls.indexOf(t);
          const type = typeOf(t.lang) || { ext: t.lang, name: t.lang };
          return `<button class="tp-item${i === sel ? " on" : ""}" data-i="${i}">${typeBadge(type)}<span class="np-text"><span class="tp-name">${esc(t.name)}</span><span class="np-desc">${esc(t.description || "")}</span></span>${t.from ? `<span class="np-from">${svg("puzzle")}${esc(t.from)}</span>` : ""}</button>`;
        }).join("")}</div>` : `<div class="tp-none">Aucun modèle</div>`;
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
  } catch (e) { toast(String(e), "error"); }
}

/* ---------- lancer le projet (F6) ---------- */
async function runProject(fenetre = false) {
  const root = state.settings.project;
  if (!root) { toast("Ouvre d'abord un projet (onglet Projets).", "info"); return; }
  let cmds;
  try { cmds = await invoke("project_commands", { root }); } catch (e) { toast(String(e), "error"); return; }
  if (!cmds.length) {
    toast("Notes ne sait pas lancer ce projet. Crée-le depuis un modèle, ou ajoute .notes/projet.json.", "info");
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
  proj.tree.hidden = !root || !proj.hits.hidden;
  proj.empty.hidden = !!root;
  if (!root) { renderProjectEmpty(); return; }
  proj.name.querySelector("span").textContent = fileName(root) || root;
  proj.name.dataset.tip = `${root}\n(clic : changer de projet)`;
  loadTree();
}
function renderProjectEmpty() {
  const recents = (state.settings.projects || []).slice(0, 8);
  proj.empty.innerHTML = `
    <div class="pe-ic">${svg("folder")}</div>
    <b>Projets</b>
    <p>Regroupe des notes et du code dans un dossier, relie tes notes avec [[Nom]] et navigue dans tes fichiers.</p>
    <button class="btn primary" data-act="new">${svg("folderPlus")}<span>Nouveau projet</span></button>
    <button class="btn" data-act="open">${svg("folderOpen")}<span>Ouvrir un dossier</span></button>
    ${recents.length ? `<div class="pe-sec">Récents</div>${recents.map((p, i) => `<button class="pe-recent" data-i="${i}" data-tip="${esc(p)}">${svg("folder")}<span>${esc(fileName(p) || p)}</span></button>`).join("")}` : ""}`;
  proj.empty.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => (b.dataset.act === "new" ? newProject() : openFolder())));
  proj.empty.querySelectorAll(".pe-recent").forEach((b) => b.addEventListener("click", () => openProject(recents[+b.dataset.i])));
}

async function loadTree() {
  const root = state.settings.project;
  try {
    const entries = await invoke("project_list", { path: root });
    const frag = document.createDocumentFragment();
    await appendEntries(frag, entries, 0);
    proj.tree.replaceChildren(frag);
    if (!entries.length) proj.tree.innerHTML = `<div class="tree-empty">Dossier vide : crée ta première note avec ${svg("filePlus")}</div>`;
    markTree();
  } catch (e) {
    proj.tree.innerHTML = `<div class="tree-empty">${esc(String(e))}<br><button class="btn" id="treeClose">Fermer ce projet</button></div>`;
    $("treeClose").addEventListener("click", closeProject);
  }
}
async function appendEntries(parent, entries, depth) {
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
    parent.appendChild(row);
    if (e.dir) {
      const kids = document.createElement("div");
      kids.className = "tn-kids";
      kids.dataset.for = e.path;
      parent.appendChild(kids);
      if (proj.open.has(normPath(e.path))) {
        row.classList.add("open");
        try { await appendEntries(kids, await invoke("project_list", { path: e.path }), depth + 1); } catch { /* ignoré */ }
      } else kids.hidden = true;
    }
  }
}
function fileIcon(ext) {
  const t = typeOf(ext);
  if (BINARY_EXT.has(ext)) return `<span class="fi bin">${svg("box")}</span>`;
  if (!t && !NotesCode.byExt(ext).id) return `<span class="fi">${svg("fileText")}</span>`;
  if (t && (t.ext === "txt" || t.ext === "md")) return `<span class="fi note">${svg("fileText")}</span>`;
  return typeBadge(t || { ext, name: ext });
}
async function toggleDir(row) {
  const path = row.dataset.path;
  const kids = row.nextElementSibling;
  const open = !row.classList.contains("open");
  row.classList.toggle("open", open);
  if (open) {
    proj.open.add(normPath(path));
    if (!kids.childElementCount) {
      try { await appendEntries(kids, await invoke("project_list", { path }), +row.style.getPropertyValue("--d") + 1); } catch (e) { toast(String(e), "error"); }
    }
    kids.hidden = false;
    markTree();
  } else {
    proj.open.delete(normPath(path));
    kids.hidden = true;
  }
  saveOpen();
}
function markTree() {
  const n = active();
  const cur = n && n.path ? normPath(n.path) : "";
  proj.tree.querySelectorAll(".tn").forEach((r) => {
    const on = !!cur && normPath(r.dataset.path) === cur;
    r.classList.toggle("active", on);
    if (on && !proj.tree.hidden) r.scrollIntoView({ block: "nearest" });
  });
}

/** Ouvre un fichier du projet sans message (comme un clic dans l'explorateur de fichiers). */
async function openNoteQuiet(n) {
  upsert(n);
  state.activeId = null;
  await selectNote(n.id, false);
  markTree();
}
async function openTreeFile(path) {
  const ext = extOf(path);
  if (BINARY_EXT.has(ext)) { invoke("open_external", { path }).catch((e) => toast(String(e), "error")); return; }
  await flush();
  try { await openNoteQuiet(await invoke("open_path_cmd", { path })); } catch (e) {
    // fichier que Notes ne sait pas lire : on l'ouvre avec Windows
    if (/pas un fichier texte/.test(String(e))) invoke("open_external", { path }).catch(() => toast(String(e), "error"));
    else toast(String(e), "error");
  }
}

proj.tree.addEventListener("click", (e) => {
  const row = e.target.closest(".tn");
  if (!row || proj.dragged) return;
  proj.tree.querySelectorAll(".tn.sel").forEach((r) => r.classList.remove("sel"));
  row.classList.add("sel");
  if (row.dataset.dir) toggleDir(row); else openTreeFile(row.dataset.path);
});
proj.tree.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  const row = e.target.closest(".tn");
  treeMenu(e.clientX, e.clientY, row);
});
proj.tree.addEventListener("keydown", (e) => {
  const row = proj.tree.querySelector(".tn.sel") || proj.tree.querySelector(".tn.active");
  if (!row) return;
  if (e.key === "F2") { e.preventDefault(); renameEntry(row); }
  else if (e.key === "Delete") { e.preventDefault(); deleteEntry(row); }
});

/* --- glisser un fichier sur un dossier pour le déplacer --- */
proj.tree.addEventListener("pointerdown", (e) => {
  const row = e.target.closest(".tn");
  if (!row || e.button !== 0) return;
  const x0 = e.clientX, y0 = e.clientY;
  let ghost = null, target = null;
  proj.dragged = false;
  const move = (ev) => {
    if (!ghost && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
    if (!ghost) {
      ghost = document.createElement("div");
      ghost.className = "tn-ghost";
      ghost.textContent = row.querySelector(".tn-name").textContent;
      document.body.appendChild(ghost);
      proj.dragged = true;
    }
    ghost.style.left = ev.clientX + 12 + "px";
    ghost.style.top = ev.clientY + 6 + "px";
    const over = document.elementFromPoint(ev.clientX, ev.clientY);
    const t = over && over.closest(".tn[data-dir], .tree");
    proj.tree.querySelectorAll(".drop-on").forEach((r) => r.classList.remove("drop-on"));
    target = t && t !== row && !isUnder(t.dataset ? t.dataset.path || "" : "", row.dataset.path) ? t : null;
    if (target) target.classList.add("drop-on");
  };
  const up = async () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    proj.tree.querySelectorAll(".drop-on").forEach((r) => r.classList.remove("drop-on"));
    if (ghost) ghost.remove();
    setTimeout(() => { proj.dragged = false; }, 0);
    if (!ghost || !target) return;
    const dir = target.classList.contains("tree") ? state.settings.project : target.dataset.path;
    const parent = row.dataset.path.replace(/[\\/][^\\/]+$/, "");
    if (normPath(parent) === normPath(dir)) return;
    await flush();
    try {
      await invoke("project_move", { path: row.dataset.path, dir });
      proj.open.add(normPath(dir));
      await refreshNotesPaths();
      loadTree();
      loadGraph();
    } catch (err) { toast(String(err), "error"); }
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
});

/* --- menu clic droit --- */
function treeMenu(x, y, row) {
  closeTreeMenu();
  const isDir = !row || row.dataset.dir;
  const dir = !row ? state.settings.project : row.dataset.dir ? row.dataset.path : row.dataset.path.replace(/[\\/][^\\/]+$/, "");
  const items = [
    ["filePlus", "Nouvelle note ou fichier…", () => projectAsk(dir)],
    ["folderPlus", "Nouveau dossier…", () => newFolder(dir)],
    ...(row ? [null, ["edit", "Renommer (F2)", () => renameEntry(row)], ["copy", "Copier le chemin", () => navigator.clipboard.writeText(row.dataset.path)],
      ["folderOpen", "Afficher dans l'explorateur", () => invoke("show_in_folder", { path: row.dataset.path })],
      ...(!isDir ? [["external", "Ouvrir avec Windows", () => invoke("open_external", { path: row.dataset.path })]] : []),
      null, ["trash", "Supprimer (Suppr)", () => deleteEntry(row), "danger"]] : []),
  ];
  const m = document.createElement("div");
  m.className = "popover tree-menu";
  m.innerHTML = items.map((it, i) => (it ? `<button class="tm-item ${it[3] || ""}" data-i="${i}">${svg(it[0])}<span>${esc(it[1])}</span></button>` : `<div class="tm-sep"></div>`)).join("");
  document.body.appendChild(m);
  m.style.left = Math.min(x, innerWidth - m.offsetWidth - 8) + "px";
  m.style.top = Math.min(y, innerHeight - m.offsetHeight - 8) + "px";
  m.addEventListener("click", (e) => { const b = e.target.closest(".tm-item"); if (b) { closeTreeMenu(); items[+b.dataset.i][2](); } });
  proj.menu = m;
}
function closeTreeMenu() { if (proj.menu) { proj.menu.remove(); proj.menu = null; } }
document.addEventListener("mousedown", (e) => { if (proj.menu && !proj.menu.contains(e.target)) closeTreeMenu(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeTreeMenu(); });

/** Demande un nom (renommer, nouveau dossier). */
async function askName(title, value, label = "Nom") {
  const res = await modal({
    html: `<h3>${esc(title)}</h3><label class="field"><span>${esc(label)}</span><input id="anName" type="text" autocomplete="off" spellcheck="false"></label>`,
    focus: "#anName",
    build: (d) => { d.querySelector("#anName").value = value || ""; },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "OK", kind: "primary", value: true, primary: true }],
  });
  const v = res.value ? res.dialog.querySelector("#anName").value.trim() : "";
  return v || null;
}
async function newFolder(dir) {
  const name = await askName("Nouveau dossier", "", "Nom du dossier");
  if (!name) return;
  try {
    await invoke("project_new_folder", { dir, name });
    proj.open.add(normPath(dir));
    saveOpen();
    loadTree();
  } catch (e) { toast(String(e), "error"); }
}
async function renameEntry(row) {
  const old = fileName(row.dataset.path);
  const name = await askName(row.dataset.dir ? "Renommer le dossier" : "Renommer le fichier", old);
  if (!name || name === old) return;
  await flush();
  try {
    await invoke("project_rename", { path: row.dataset.path, name });
    await refreshNotesPaths();
    loadTree();
    loadGraph();
  } catch (e) { toast(String(e), "error"); }
}
async function deleteEntry(row) {
  const name = fileName(row.dataset.path);
  if (state.settings.confirmations) {
    const res = await modal({
      title: row.dataset.dir ? `Supprimer le dossier « ${name} » ?` : `Supprimer « ${name} » ?`,
      text: row.dataset.dir ? "Le dossier et tout ce qu'il contient vont dans la Corbeille de Windows." : "Le fichier va dans la Corbeille de Windows (tu pourras le récupérer).",
      actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Supprimer", kind: "danger-solid", value: true, primary: true }],
    });
    if (!res.value) return;
  }
  const n = active();
  const wasActive = n && n.path && isUnder(n.path, row.dataset.path);
  if (wasActive) { clearTimeout(state.timer); state.dirty = false; await state.queue; }
  try {
    await invoke("project_delete", { path: row.dataset.path });
    state.notes = state.notes.filter((x) => !(x.path && isUnder(x.path, row.dataset.path)));
    if (wasActive) { state.activeId = null; showEditor(false); }
    loadTree();
    loadGraph();
    renderList();
  } catch (e) { toast(String(e), "error"); }
}
/** Après un renommage ou un déplacement : relit les chemins des notes. */
async function refreshNotesPaths() {
  try {
    const boot = await invoke("boot");
    for (const fresh of boot.notes) {
      const n = state.notes.find((x) => x.id === fresh.id);
      if (n) { n.path = fresh.path; n.title = fresh.title; }
    }
    const a = active();
    if (a) { el.title.value = a.title; renderFileChip(); }
  } catch { /* ignoré */ }
}

/* --- nouvelle note / nouveau fichier dans le projet --- */
async function projectAsk(dir) {
  const t = await pickType({ title: "Nouvelle note dans le projet", dir });
  if (t) projectNewFile(t);
}
async function projectNewFile(t) {
  try {
    const dir = t.dir || state.settings.project;
    const n = await invoke("project_new_file", { dir, name: t.name, ext: t.ext });
    proj.open.add(normPath(dir));
    saveOpen();
    if (state.settings.tab !== "projet") setTab("projet");
    await loadTree();
    await openNoteQuiet(n);
    loadGraph();
    if (isPlainNote(n)) code.focus(); else el.editor.focus();
  } catch (e) { toast(String(e), "error"); }
}

/* --- en-tête : boutons et menu des projets --- */
$("projRun").addEventListener("click", runProject);
$("projNewFile").addEventListener("click", () => projectAsk(state.settings.project));
$("projNewFolder").addEventListener("click", () => newFolder(state.settings.project));
$("projRefresh").addEventListener("click", () => { loadTree(); loadGraph(); });
$("projGraph").addEventListener("click", showGraph);
proj.name.addEventListener("click", (e) => {
  closeTreeMenu();
  const r = proj.name.getBoundingClientRect();
  const recents = (state.settings.projects || []).filter((p) => normPath(p) !== normPath(state.settings.project)).slice(0, 8);
  const items = [
    ...recents.map((p) => ["folder", fileName(p) || p, () => openProject(p)]),
    ...(recents.length ? [null] : []),
    ["folderPlus", "Nouveau projet…", newProject],
    ["folderOpen", "Ouvrir un dossier…", openFolder],
    ["folderOpen", "Afficher dans l'explorateur", () => invoke("show_in_folder", { path: state.settings.project })],
    ["x", "Fermer le projet", closeProject],
  ];
  const m = document.createElement("div");
  m.className = "popover tree-menu";
  m.innerHTML = items.map((it, i) => (it ? `<button class="tm-item" data-i="${i}">${svg(it[0])}<span>${esc(it[1])}</span></button>` : `<div class="tm-sep"></div>`)).join("");
  document.body.appendChild(m);
  m.style.left = r.left + "px";
  m.style.top = r.bottom + 6 + "px";
  m.addEventListener("click", (ev) => { const b = ev.target.closest(".tm-item"); if (b) { closeTreeMenu(); items[+b.dataset.i][2](); } });
  proj.menu = m;
  e.stopPropagation();
});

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
  const mark = (t) => esc(t).replace(re, (m) => `<mark>${m}</mark>`);
  proj.hits.innerHTML = `<div class="hits-head">${hits.length >= 300 ? "300+" : hits.length} résultat${hits.length > 1 ? "s" : ""} dans ${groups.size} fichier${groups.size > 1 ? "s" : ""}</div>`
    + [...groups].map(([path, hs]) => `
      <div class="hit-file" data-path="${esc(path)}" data-line="0">${fileIcon(extOf(path))}<span>${mark(hs[0].name)}</span></div>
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
  const back = document.createElement("div");
  back.className = "backdrop";
  back.innerHTML = `<div class="dialog graph-dlg" role="dialog">
    <div class="gr-head">${svg("graph")}<b>Graphe de « ${esc(fileName(state.settings.project))} »</b><span class="muted gr-help">Clic : ouvrir · glisser : déplacer · molette : zoom</span>
    <button class="icon-btn gr-close" data-tip="Fermer (Échap)">${svg("x")}</button></div>
    <canvas class="gr-canvas"></canvas>
    <div class="gr-empty muted" hidden>Pas encore de liens : écris [[Nom d'une note]] dans une note pour les relier.</div></div>`;
  el.modalRoot.appendChild(back);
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
start();
