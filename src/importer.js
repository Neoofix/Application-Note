"use strict";
/* ================== Paramètres › Importer ==================
   Une tuile par application. « Obsidian » affiche directement les coffres (`renderObsidian` de
   obsidian.js) ; Notion, Evernote, Google Keep, OneNote et « Fichiers » suivent le même chemin :
   comment exporter → choisir (ou déposer) → aperçu (`import_scan`, rien n'est écrit) → import dans un
   nouveau projet (`import_run`, évènement `import-progress`, annulable) → compte rendu.
   L'état est dans `imp`, pas dans la page : fermer les Paramètres n'arrête pas un import. */

const IMPORT_APPS = [
  { id: "obsidian", name: "Obsidian", icon: "obsidian", color: "#8b6cef" },
  {
    id: "notion", name: "Notion", icon: "notebook", color: "#8a8f98", file: "Choisir le .zip…", folder: true,
    steps: [
      "Dans Notion : Paramètres › Général › <b>Exporter tout le contenu de l'espace</b>. Pour une seule page : menu ••• › Exporter.",
      "Format <b>Markdown et CSV</b>, tout le contenu, avec <b>les sous-pages</b>. Le format HTML marche aussi.",
      "Choisis ici le fichier <b>.zip</b> reçu, sans le décompresser.",
    ],
    keeps: "Pages et sous-pages (en dossiers), liens entre pages, images, fichiers joints, encadrés, bases de données en tableaux.",
  },
  {
    id: "evernote", name: "Evernote", icon: "fileText", color: "#2dae5b", file: "Choisir les .enex…", folder: true,
    steps: [
      "Dans Evernote sur ordinateur : clic droit sur un carnet › <b>Exporter le carnet…</b>",
      "Format <b>ENEX (.enex)</b>. Refais-le pour chaque carnet.",
      "Choisis ici un ou plusieurs fichiers <b>.enex</b> : un dossier par carnet.",
    ],
    keeps: "Texte et mise en forme, tableaux, cases à cocher et tâches, #tags, images, pièces jointes, dates, adresse d'origine.",
  },
  {
    id: "keep", name: "Google Keep", icon: "checkSquare", color: "#e0a100", file: "Choisir le .zip…", folder: true, link: "https://takeout.google.com",
    steps: [
      "Ouvre <b>takeout.google.com</b>, clique sur « Tout désélectionner », puis coche seulement <b>Keep</b>.",
      "Crée l'export au format <b>.zip</b> et télécharge-le (Google t'envoie un e-mail).",
      "Choisis ici le fichier <b>.zip</b>, sans le décompresser.",
    ],
    keeps: "Textes, listes à cocher, libellés en #tags, images, dates. Les notes archivées vont dans un dossier « Archives », la corbeille est ignorée.",
  },
  {
    id: "onenote", name: "OneNote", icon: "columns", color: "#a45bcf", file: "Choisir les documents…", folder: true,
    steps: [
      "Notes ne lit pas les fichiers .one. Dans OneNote pour Windows : <b>Fichier › Exporter</b>.",
      "Choisis <b>Page</b> (une note par page) ou Section, puis le format <b>Document Word (.docx)</b>.",
      "Choisis ici tous les documents <b>.docx</b>, ou le dossier qui les contient.",
    ],
    keeps: "Titres, texte, listes, tableaux, liens et images. Les pages web (.html) marchent aussi. Une section exportée d'un coup donne une seule longue note.",
  },
  {
    id: "fichiers", name: "Fichiers", icon: "folder", color: "var(--accent-text)", file: "Choisir des fichiers…", folder: true,
    steps: [
      "Pour Bear, Joplin, Apple Notes, Google Docs… : exporte tes notes en <b>Markdown</b>, <b>HTML</b>, <b>Word</b> ou <b>texte</b>.",
      "Choisis ici les fichiers, un <b>.zip</b>, ou un dossier entier (ses sous-dossiers sont gardés).",
    ],
    keeps: "Tout est copié en notes Markdown dans un nouveau projet, avec les images et les liens entre les fichiers.",
  },
];
if (!ICONS.columns) ICONS.columns = '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M13 8h4M13 12h4"/>';

const imp = { app: localStorage.getItem("notes.importer.app") || "obsidian", step: "pick", box: null, close: null, paths: [], preview: null, name: "", progress: null, report: null, error: "", notice: "" };
const impApp = (id) => IMPORT_APPS.find((a) => a.id === id) || IMPORT_APPS[0];
const impBusy = () => imp.step === "scan" || imp.step === "run";
const impVisible = () => !!(imp.box && imp.box.isConnected && !imp.box.closest("[hidden]"));
const impCount = (n, one, many) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;

/** Remplit l'onglet (rappelé à chaque affichage : l'étape en cours est gardée). */
function renderImport(box, close) {
  const same = imp.box === box && box.childElementCount;
  imp.box = box;
  imp.close = close;
  if (same && (impBusy() || (typeof ob !== "undefined" && ob.copying))) return;
  impDraw();
}

function impDraw() {
  const box = imp.box;
  if (!box || !box.isConnected && !settingsPanel && box.childElementCount) return;
  const app = impApp(imp.app);
  box.classList.add("importer");
  box.innerHTML = `
    <p class="cl-intro">Récupère tes notes d'une autre application. Tes fichiers d'origine sont seulement lus, et rien n'est envoyé sur Internet.</p>
    <div class="imp-apps" role="tablist" aria-label="Application d'où viennent les notes">${IMPORT_APPS.map((a) => `
      <button class="imp-app${a.id === app.id ? " on" : ""}" role="tab" aria-selected="${a.id === app.id}" data-app="${a.id}" style="--c:${a.color}"><span class="imp-ic">${svg(a.icon)}</span><span>${a.name}</span></button>`).join("")}</div>
    <div class="imp-body"></div>`;
  box.querySelectorAll(".imp-app").forEach((b) => b.addEventListener("click", () => impSelect(b.dataset.app)));
  const body = box.querySelector(".imp-body");
  if (app.id === "obsidian") impObsidian(body);
  else ({ pick: impPick, scan: impWait, run: impWait, preview: impPreview, done: impDone }[imp.step] || impPick)(body, app);
}

function impSelect(id) {
  if (impBusy() || ob.copying) { toast("Attends la fin de l'import en cours, ou annule-le.", "info"); return; }
  imp.app = id;
  localStorage.setItem("notes.importer.app", id);
  impReset();
}
function impReset(error = "") {
  Object.assign(imp, { step: "pick", paths: [], preview: null, report: null, progress: null, error, notice: "" });
  impDraw();
}

/* ---------- Obsidian : les coffres, directement dans l'onglet ---------- */
function impObsidian(body, preset = null) {
  body.innerHTML = `<div id="sObsidian"></div>`;
  const zone = body.firstElementChild;
  if (ob.copying) {
    // Paramètres rouverts pendant la copie d'un coffre
    zone.innerHTML = `<div class="cl-loading muted">${svg("refresh")}<span>Copie d'un coffre en cours…</span></div><button class="btn ghost">Annuler la copie</button>`;
    zone.querySelector("button").addEventListener("click", () => invoke("obsidian_cancel").catch(() => {}));
    const wait = setInterval(() => {
      if (!zone.isConnected) clearInterval(wait);
      else if (!ob.copying) { clearInterval(wait); impObsidian(body); }
    }, 400);
    return;
  }
  renderObsidian(zone, () => imp.close?.(), preset);
}

/* ---------- 1. comment exporter, choisir ---------- */
function impPick(body, app) {
  body.innerHTML = `
    ${imp.error ? `<div class="imp-error" role="alert">${svg("alert")}<span></span></div>` : ""}
    <div class="cl-sec">Comment exporter depuis ${app.id === "fichiers" ? "une autre application" : app.name}</div>
    <ol class="imp-steps">${app.steps.map((s) => `<li><span>${s}</span></li>`).join("")}</ol>
    ${app.link ? `<button class="btn ghost imp-link">${svg("external")}<span>Ouvrir ${app.link.replace("https://", "")}</span></button>` : ""}
    <div class="imp-drop">
      <span class="imp-drop-ic">${svg("download")}</span>
      <div class="imp-drop-text"><b>Glisse ton export ici</b><small>ou choisis-le sur ton ordinateur. Tu verras un aperçu avant que rien ne soit créé.</small></div>
      <div class="imp-btns"><button class="btn primary imp-file">${svg("fileText")}<span>${app.file}</span></button>
        ${app.folder ? `<button class="btn imp-folder">${svg("folderOpen")}<span>Un dossier…</span></button>` : ""}</div>
    </div>
    <p class="imp-keeps"><b>Repris :</b> ${app.keeps}</p>`;
  if (imp.error) body.querySelector(".imp-error span").textContent = imp.error;
  body.querySelector(".imp-link")?.addEventListener("click", () => openLink(app.link));
  const pick = async (folder) => {
    const paths = await invoke("import_pick", { kind: app.id, folder }).catch((e) => { toast(String(e), "error"); return []; });
    if (paths && paths.length) impScan(paths);
  };
  body.querySelector(".imp-file").addEventListener("click", () => pick(false));
  body.querySelector(".imp-folder")?.addEventListener("click", () => pick(true));
}

/* ---------- lecture et import : progression ---------- */
function impWait(body) {
  const run = imp.step === "run";
  body.innerHTML = `
    <div class="imp-wait" role="status">
      <b>${run ? "Import en cours…" : "Lecture de tes fichiers…"}</b>
      <div class="ob-bar"><span></span></div>
      <small class="imp-file-name"></small>
      <div class="imp-btns"><button class="btn ghost imp-cancel">Annuler</button></div>
    </div>`;
  body.querySelector(".imp-cancel").addEventListener("click", (e) => {
    e.currentTarget.disabled = true;
    body.querySelector(".imp-file-name").textContent = "Annulation…";
    invoke("import_cancel").catch(() => {});
  });
  impPaintProgress();
}
function impPaintProgress() {
  const zone = imp.box && imp.box.querySelector(".imp-wait");
  const p = imp.progress;
  if (!zone) return;
  zone.classList.toggle("unknown", !p || !p.total);
  if (!p || zone.querySelector(".imp-cancel").disabled) return;
  // l'import d'Evernote lit le fichier deux fois : la première compte pour un cinquième
  const part = p.total ? Math.min(1, p.done / p.total) : 0;
  const pct = imp.step !== "run" ? part : p.phase === "lecture" ? part * 0.2 : imp.twice ? 0.2 + part * 0.8 : part;
  zone.querySelector(".ob-bar span").style.width = Math.round(pct * 100) + "%";
  zone.querySelector(".imp-file-name").textContent = p.file || "";
}
listen("import-progress", (e) => {
  if (!impBusy()) return;
  if (e.payload.phase === "lecture" && imp.step === "run") imp.twice = true;
  imp.progress = e.payload;
  impPaintProgress();
});

/* ---------- 2. aperçu ---------- */
async function impScan(paths) {
  if (impBusy()) return;
  const wanted = imp.app === "obsidian" ? "fichiers" : imp.app;
  Object.assign(imp, { step: "scan", paths, error: "", notice: "", progress: null, twice: false, report: null });
  if (imp.app === "obsidian") imp.app = "fichiers";
  impDraw();
  try {
    const p = await invoke("import_scan", { kind: wanted, paths });
    if (p.kind !== wanted) imp.notice = `Ces fichiers viennent de ${impApp(p.kind).id === "fichiers" ? "plusieurs formats" : impApp(p.kind).name} : ils seront importés comme tels.`;
    imp.app = p.kind;
    imp.preview = p;
    imp.name = p.name;
    imp.step = "preview";
  } catch (e) {
    imp.step = "pick";
    imp.error = /annulé/i.test(String(e)) ? "" : String(e);
  }
  impDraw();
}

function impPreview(body, app) {
  const p = imp.preview;
  const facts = [["fileText", impCount(p.notes, "note", "notes")], ["image", impCount(p.images, "image", "images")], ["link", impCount(p.files, "fichier joint", "fichiers joints")]].filter(([, t]) => !t.startsWith("0 "));
  const groups = p.groups.slice(0, 6);
  body.innerHTML = `
    ${imp.notice ? `<div class="imp-notice">${svg("info")}<span></span></div>` : ""}
    <div class="cl-sec">Aperçu · ${app.name}</div>
    <div class="imp-facts">${facts.map(([i, t]) => `<span>${svg(i)}<b>${t}</b></span>`).join("")}${p.size ? `<span class="muted">${obSize(p.size)}</span>` : ""}</div>
    ${p.lost.length || p.refused ? `<div class="imp-lost"><b>Ce qui ne sera pas repris</b><ul>${p.lost.map(() => "<li></li>").join("")}${p.refused ? `<li>${impCount(p.refused, "fichier illisible ou refusé", "fichiers illisibles ou refusés")}.</li>` : ""}</ul></div>` : ""}
    <label class="imp-name"><span>Nom du projet</span><input type="text" maxlength="80" spellcheck="false" autocomplete="off"></label>
    <small>Nouveau dossier dans Documents › Projets Notes. S'il existe déjà, un numéro est ajouté : rien n'est jamais écrasé.</small>
    <div class="imp-btns"><button class="btn primary imp-go">${svg("download")}<span>Importer ${impCount(p.notes, "note", "notes")}</span></button><button class="btn ghost imp-back">Choisir autre chose</button></div>
    ${p.groups.length > 1 ? `<ul class="imp-groups">${groups.map(() => "<li><span></span><small></small></li>").join("")}${p.groups.length > groups.length ? `<li class="muted">et ${p.groups.length - groups.length} de plus…</li>` : ""}</ul>` : ""}`;
  if (imp.notice) body.querySelector(".imp-notice span").textContent = imp.notice;
  body.querySelectorAll(".imp-groups li:not(.muted)").forEach((li, i) => {
    li.children[0].textContent = groups[i].name;
    li.children[1].textContent = impCount(groups[i].notes, "note", "notes");
  });
  body.querySelectorAll(".imp-lost li").forEach((li, i) => { if (p.lost[i]) li.textContent = p.lost[i]; });
  const input = body.querySelector("input");
  input.value = imp.name;
  input.addEventListener("input", () => { imp.name = input.value; });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); impRun(); } });
  body.querySelector(".imp-go").addEventListener("click", impRun);
  body.querySelector(".imp-back").addEventListener("click", () => impReset());
}

/* ---------- 3. import, compte rendu ---------- */
async function impRun() {
  if (impBusy() || !imp.preview) return;
  Object.assign(imp, { step: "run", progress: null, twice: false, error: "" });
  impDraw();
  try {
    imp.report = await invoke("import_run", { kind: imp.preview.kind, paths: imp.paths, name: imp.name.trim() || imp.preview.name });
    imp.step = "done";
  } catch (e) {
    imp.step = "preview";
    const stopped = /annulé/i.test(String(e));
    toast(stopped ? "Import annulé : rien n'a été gardé." : String(e), stopped ? "info" : "error");
  }
  if (impVisible()) impDraw();
  else if (imp.step === "done") {
    const r = imp.report;
    toast(`Import terminé : ${impCount(r.notes, "note", "notes")} dans « ${r.name} ».`, "ok", { label: "Ouvrir le projet", fn: () => impOpen(r) });
  }
}
async function impOpen(r) {
  imp.close?.();
  impReset();
  await openProject(r.path);
}

function impDone(body) {
  const r = imp.report;
  const got = [impCount(r.notes, "note importée", "notes importées"), r.images && impCount(r.images, "image", "images"), r.files && impCount(r.files, "fichier joint", "fichiers joints")].filter(Boolean).join(" · ");
  body.innerHTML = `
    <div class="imp-done"><span class="imp-ok">${svg("check")}</span><div><b></b><small></small><small class="imp-path"></small></div></div>
    <div class="imp-btns"><button class="btn primary imp-open">${svg("folderOpen")}<span>Ouvrir le projet</span></button><button class="btn ghost imp-again">Importer autre chose</button></div>
    ${r.warningCount ? `<details class="imp-warn"${r.warningCount <= 8 ? " open" : ""}><summary>${impCount(r.warningCount, "avertissement", "avertissements")}</summary><ul>${r.warnings.map(() => "<li></li>").join("")}${r.warningCount > r.warnings.length ? `<li class="muted">et ${r.warningCount - r.warnings.length} de plus…</li>` : ""}</ul>
      <button class="btn ghost imp-copy">${svg("copy")}<span>Copier la liste</span></button></details>` : ""}`;
  body.querySelector(".imp-done b").textContent = `« ${r.name} »`;
  body.querySelector(".imp-done small").textContent = got;
  body.querySelector(".imp-path").textContent = r.path;
  body.querySelectorAll(".imp-warn li").forEach((li, i) => { if (r.warnings[i]) li.textContent = r.warnings[i]; });
  body.querySelector(".imp-open").addEventListener("click", () => impOpen(r));
  body.querySelector(".imp-again").addEventListener("click", () => impReset());
  body.querySelector(".imp-copy")?.addEventListener("click", () => copyText(r.warnings.join("\n")));
}

/* ---------- glisser-déposer sur l'onglet ---------- */
// le Rust n'envoie les fichiers ici que si l'onglet est visible (sinon ils s'ouvrent comme d'habitude)
listen("tauri://drag-enter", () => {
  const on = impVisible();
  const label = el.drop.querySelector("span");
  if (on !== !!imp.dropOn && label) label.textContent = on ? "Dépose ton export pour l'importer" : "Dépose un fichier pour l'ouvrir";
  if (on || imp.dropOn) invoke("import_drop_mode", { on }).catch(() => {});
  imp.dropOn = on;
});
listen("import-dropped", async (e) => {
  const paths = e.payload || [];
  if (!paths.length || !impVisible()) return;
  if (impBusy() || ob.copying) { toast("Attends la fin de l'import en cours, ou annule-le.", "info"); return; }
  if (paths.length === 1) {
    // coffre Obsidian déposé, quelle que soit la tuile affichée
    const vault = await invoke("obsidian_inspect", { path: paths[0] }).catch(() => null);
    if (vault && vault.exists) {
      const found = (await invoke("obsidian_vaults").catch(() => [])) || [];
      imp.app = "obsidian";
      impDraw();
      impObsidian(imp.box.querySelector(".imp-body"), [vault, ...found.filter((v) => normPath(v.path) !== normPath(vault.path))]);
      return;
    }
  }
  impScan(paths);
});

/* ---------- pièces jointes citées par [[rapport.pdf]] ---------- */
// l'éditeur ne sait pas les afficher : ouvertes dans le lecteur de Notes (lecteur.js)
const IMP_FILE = /\.(pdf|zip|pptx?|odt|ods|odp|epub|mp3|m4a|wav|ogg|amr|aac|flac|mp4|m4v|mov|webm|mkv|avi|3gp|heic|heif|tiff?|bmp|png|jpe?g|gif|webp)$/i;
const impOpenWiki = openWiki;
openWiki = async function (name) {
  const root = state.settings.project;
  // [[cours.pdf#page=3]] : à la bonne page
  const [, file, anchor] = /^([^#]*)(?:#(.*))?$/s.exec(String(name).trim()) || [];
  if (file && IMP_FILE.test(file)) {
    let path = root ? await invoke("import_find_file", { root, name: file }).catch(() => null) : null;
    // son rangé à côté de la note, hors projet (audio.rs)
    if (!path && active()) path = ((await invoke("audio_info", { id: active().id, srcs: [file], root: root || null }).catch(() => null)) || [])[0]?.path;
    const page = +(/page=(\d+)/.exec(anchor || "") || [])[1] || undefined;
    // déjà à côté de la note (extension « Côte à côte ») : la page y change
    if (path && extOf(path) === "pdf" && duo.view && duo.view.kind === "view" && duo.view.title === fileName(path) && extView(path, { page })) return;
    if (path && (extOf(path) === "pdf" ? fileOpen(path, { page }) : extView(path) || fileOpen(path))) return;
  }
  return impOpenWiki(name);
};

/* ---------- palette (Ctrl+Maj+P) et recherche (Ctrl+E) ---------- */
function openImport(app) {
  if (app && !impBusy() && !ob.copying) { imp.app = app; imp.step = "pick"; imp.error = ""; }
  openSettings("import");
}
BUILTIN_COMMANDS.push(["importer", "Importer des notes (Obsidian, Notion, Evernote, Keep, OneNote…)", () => openImport()]);
for (const a of IMPORT_APPS) if (a.id !== "obsidian") GS_SETTINGS.push(["import", a.id === "fichiers" ? "Importer des fichiers Markdown, HTML ou Word" : `Importer depuis ${a.name}`, { notion: "export zip markdown csv page base", evernote: "enex carnet", keep: "google takeout zip", onenote: "docx word page section one", fichiers: "bear joplin apple notes dossier texte" }[a.id]]);
