"use strict";

/* ================== Extensions (un peu comme VS Code) ==================
   Une extension est un dossier (manifest.json + extension.js) rangé dans le dossier
   « extensions » de Notes. Son code est lancé au démarrage avec un objet `notes` :
   commandes (palette Ctrl+Maj+P), modèles de projet, extraits de code, outils à
   télécharger, accès à la note ouverte, au projet et aux fichiers.
   Les extensions ont les mêmes droits que Notes : à n'installer que si on a confiance. */

const exts = {
  list: [], available: [], dir: "",
  /** Commandes de la palette : id -> { id, title, run, from } */
  commands: new Map(),
  /** Modèles de projet ajoutés par les extensions. */
  templates: [],
  listeners: { open: [], save: [], project: [] },
  /** Erreurs au chargement : id -> message */
  errors: new Map(),
  loaded: false,
};

function extError(ext, e) {
  const msg = e && e.message ? e.message : String(e);
  exts.errors.set(ext.id, msg);
  console.error(`[extension ${ext.id}]`, e);
}

/** Appelle une fonction d'extension sans faire planter Notes. */
async function safeCall(ext, fn, ...args) {
  try { return await fn(...args); } catch (e) {
    extError(ext, e);
    toast(`Extension « ${ext.name} » : ${e && e.message ? e.message : e}`, "error");
    return undefined;
  }
}

/** Objet `notes` donné à une extension. */
function makeApi(ext) {
  const storeKey = (k) => `notes.ext.${ext.id}.${k}`;
  const cur = () => active();
  const api = {
    version: state.version,
    extension: Object.freeze({ id: ext.id, name: ext.name, version: ext.version, path: ext.path }),
    toast: (text, kind = "info") => toast(String(text), kind),
    openUrl: (url) => invoke("open_url", { url }).catch((e) => toast(String(e), "error")),
    commands: {
      register(id, title, run) {
        if (typeof run !== "function") throw new Error("commands.register : il faut une fonction.");
        const full = `${ext.id}.${id}`;
        exts.commands.set(full, { id: full, title: String(title), run: () => safeCall(ext, run), from: ext.name });
      },
      run: (id) => runCommand(id),
    },
    snippets: {
      add(lang, map) {
        const all = NotesCode.SNIPPETS;
        all[lang] = { ...(all[lang] || {}), ...map };
      },
    },
    templates: {
      add(t) {
        if (!t || !t.id || !t.name || typeof t.files !== "function") throw new Error("templates.add : id, name et files(v) sont obligatoires.");
        exts.templates.push({ ...t, id: `${ext.id}.${t.id}`, from: ext.name, ext });
      },
    },
    tools: {
      add(t) {
        if (!t || !t.id || !t.url || !t.bin) throw new Error("tools.add : id, url et bin sont obligatoires.");
        extTools.set(t.id, { ...t, name: t.name || t.id, from: ext.name });
      },
    },
    editor: {
      note() {
        const n = cur();
        return n ? { id: n.id, title: n.title, path: n.path || null, ext: noteExt(n), code: isPlainNote(n) } : null;
      },
      getText() {
        const n = cur();
        if (!n) return "";
        return isPlainNote(n) ? code.getText() : blocksToText(domToBlocks(el.editor));
      },
      setText(text) {
        const n = cur();
        if (!n || !isPlainNote(n)) throw new Error("setText : seulement pour les fichiers de code et de texte brut.");
        code.setText(String(text));
        markDirty();
      },
      insert(text) {
        const n = cur();
        if (!n) return;
        if (isPlainNote(n)) code.insert(String(text));
        else {
          el.editor.focus();
          document.execCommand("insertText", false, String(text));
        }
        markDirty();
      },
    },
    project: {
      root: () => state.settings.project || null,
      async open(path) {
        const n = await invoke("open_path_cmd", { path });
        openNoteQuiet(n);
        return n;
      },
      refresh: () => { if (state.settings.project) loadTree(); },
      /** Lance une ligne de commande dans le projet ; renvoie le code de sortie. */
      run(line, opts = {}) {
        const cwd = opts.cwd || state.settings.project;
        if (!cwd) { toast("Ouvre d'abord un projet.", "info"); return Promise.resolve(null); }
        return runShellLine({ cwd, line: String(line), tools: opts.tools || [] });
      },
    },
    fs: {
      read: (path) => invoke("fs_read_text", { path }),
      write: async (path, text) => { await invoke("fs_write_text", { path, text: String(text) }); if (state.settings.project) loadTree(); },
      copy: (from, to) => invoke("fs_copy", { from, to }),
      exists: (path) => invoke("fs_exists", { path }),
      list: (path) => invoke("project_list", { path }),
    },
    ui: {
      async ask({ title = ext.name, text = "", fields = [] } = {}) {
        const res = await modal({
          html: `<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ""}${fields.map((f, i) => `<label class="field"><span>${esc(f.label || f.id)}</span><input data-f="${i}" type="text" value="${esc(f.value ?? "")}" placeholder="${esc(f.placeholder || "")}" autocomplete="off" spellcheck="false"></label>`).join("")}`,
          focus: "input",
          actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "OK", kind: "primary", value: true, primary: true }],
        });
        if (!res.value) return null;
        const out = {};
        fields.forEach((f, i) => { out[f.id] = res.dialog.querySelector(`[data-f="${i}"]`).value; });
        return out;
      },
      confirm: (text) => modal({ title: ext.name, text: String(text), actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "OK", kind: "primary", value: true, primary: true }] }).then((r) => !!r.value),
      pickFolder: (title = "Choisir un dossier") => invoke("pick_folder", { title }).catch(() => null),
    },
    storage: {
      get(key, def = null) { try { const v = localStorage.getItem(storeKey(key)); return v == null ? def : JSON.parse(v); } catch { return def; } },
      set(key, value) { localStorage.setItem(storeKey(key), JSON.stringify(value)); },
    },
    on(event, fn) {
      if (!exts.listeners[event]) throw new Error(`Événement inconnu : ${event} (open, save, project)`);
      exts.listeners[event].push({ ext, fn });
    },
  };
  return Object.freeze(api);
}

/** Texte simple des blocs (pour editor.getText sur une note mise en forme). */
function blocksToText(blocks) {
  return blocks.map((b) => (b.kind === "table" ? (b.rows || []).map((r) => r.map((c) => c.map((x) => x.text).join("")).join("\t")).join("\n") : (b.runs || []).map((r) => r.text).join(""))).join("\n");
}

/** Prévient les extensions (« open », « save », « project »). */
function emitExt(event, payload) {
  const ls = exts.listeners[event] || [];
  // après l'affichage de la note (l'extension peut lire son texte)
  if (ls.length) setTimeout(() => ls.forEach(({ ext, fn }) => safeCall(ext, fn, payload)), 0);
}

/** Lance le code d'une extension (il reçoit seulement `notes`). */
function runExtension(ext) {
  if (ext.error || !ext.code) return;
  try {
    new Function("notes", `"use strict";\n${ext.code}\n//# sourceURL=extension-${ext.id}.js`)(makeApi(ext));
  } catch (e) { extError(ext, e); }
}

async function loadExtensions() {
  let res;
  try { res = await invoke("ext_list"); } catch (e) { console.error(e); return; }
  exts.list = res.installed || [];
  exts.available = res.available || [];
  exts.dir = res.dir || "";
  const off = new Set(state.settings.extensionsOff || []);
  for (const ext of exts.list) if (!off.has(ext.id)) runExtension(ext);
  exts.loaded = true;
  if (exts.errors.size) toast(`${exts.errors.size} extension${exts.errors.size > 1 ? "s ont" : " a"} une erreur : voir Paramètres › Extensions.`, "error");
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
  ["extensions", "Extensions", () => openSettings("ext")],
  ["outils", "Compilateurs et interpréteurs", () => openSettings("code")],
  ["recharger", "Recharger les extensions", () => reloadApp()],
];

function allCommands() {
  const base = BUILTIN_COMMANDS.map(([id, title, run]) => ({ id: "notes." + id, title, run, from: "" }));
  return [...base, ...exts.commands.values()];
}
function runCommand(id) {
  const c = allCommands().find((x) => x.id === id);
  if (!c) { toast(`Commande inconnue : ${id}`, "error"); return; }
  return c.run();
}

let paletteOpen = false;
async function openPalette() {
  if (paletteOpen) return;
  paletteOpen = true;
  hideTip();
  const cmds = allCommands();
  const recent = JSON.parse(localStorage.getItem("notes.commandes") || "[]");
  let list = [], idx = 0;
  const res = await modal({
    className: "palette",
    html: `<label class="search pal-search">${svg("command")}<input type="text" placeholder="Taper une commande…" autocomplete="off" spellcheck="false"></label><div class="pal-list"></div>`,
    focus: ".pal-search input",
    build: (d) => {
      const input = d.querySelector("input"), box = d.querySelector(".pal-list");
      const draw = () => {
        const q = fold(input.value.trim());
        list = cmds.filter((c) => !q || q.split(/\s+/).every((w) => fold(c.title + " " + c.from).includes(w)));
        list.sort((a, b) => {
          const ra = recent.indexOf(a.id), rb = recent.indexOf(b.id);
          return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb);
        });
        idx = Math.min(idx, Math.max(0, list.length - 1));
        box.innerHTML = list.length
          ? list.map((c, i) => `<button class="pal-item${i === idx ? " on" : ""}" data-i="${i}"><span>${esc(c.title)}</span>${c.from ? `<small>${svg("puzzle")}${esc(c.from)}</small>` : recent.includes(c.id) ? "<small>récent</small>" : ""}</button>`).join("")
          : `<div class="tp-none">Aucune commande</div>`;
        box.querySelector(".on")?.scrollIntoView({ block: "nearest" });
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
    actions: [{ label: "Fermer", kind: "ghost", value: false }, { label: "Lancer", kind: "primary", value: true, primary: true }],
  });
  paletteOpen = false;
  const c = res.value && list[idx];
  if (!c) return;
  localStorage.setItem("notes.commandes", JSON.stringify([c.id, ...recent.filter((x) => x !== c.id)].slice(0, 8)));
  c.run();
}

/* ---------- Paramètres › Extensions ---------- */
async function reloadApp() {
  await flush();
  location.reload();
}

function extensionsPanelHtml() {
  return `
    <h2>Extensions</h2>
    <p class="muted s-lead">Les extensions ajoutent des fonctions à Notes : modèles de projet, commandes (Ctrl+Maj+P), extraits de code, outils… Elles sont écrites en JavaScript, comme pour VS Code.</p>
    <div class="ext-actions">
      <button class="btn" id="extZip">${svg("download")}<span>Installer un .zip…</span></button>
      <button class="btn" id="extFolder">${svg("folderOpen")}<span>Installer un dossier…</span></button>
      <button class="btn" id="extCreate">${svg("plus")}<span>Créer une extension</span></button>
      <span class="cs-grow"></span>
      <button class="icon-btn" id="extOpenDir" data-tip="Ouvrir le dossier des extensions">${svg("folder")}</button>
      <button class="icon-btn" id="extReload" data-tip="Recharger les extensions">${svg("refresh")}</button>
    </div>
    <div id="extList" class="ext-list"></div>
    <div class="s-info warn">${svg("info")}<span>Une extension peut lire et modifier tes fichiers et lancer des programmes, comme Notes. N'installe que des extensions en qui tu as confiance.</span></div>`;
}

function extCard(e) {
  const off = (state.settings.extensionsOff || []).includes(e.id);
  const err = e.error || exts.errors.get(e.id);
  const n = [...exts.commands.values()].filter((c) => c.from === e.name).length;
  const t = exts.templates.filter((x) => x.from === e.name).length;
  const stats = [n && `${n} commande${n > 1 ? "s" : ""}`, t && `${t} modèle${t > 1 ? "s" : ""} de projet`].filter(Boolean).join(" · ");
  return `<div class="ext${off ? " off" : ""}${err ? " bad" : ""}" data-id="${esc(e.id)}">
    <div class="ext-ic${e.official ? " official" : ""}">${svg(e.official ? "box" : "puzzle")}</div>
    <div class="ext-text">
      <div class="ext-title"><b>${esc(e.name)}</b>${e.version ? `<span class="ext-v">v${esc(e.version)}</span>` : ""}${e.official ? `<span class="ext-badge">Officielle</span>` : ""}</div>
      <small>${esc(e.description || "")}</small>
      <small class="ext-meta">${esc(e.author ? "par " + e.author : e.id)}${stats && !off ? " · " + stats : ""}${off ? " · désactivée" : ""}</small>
      ${err ? `<small class="ext-err">${svg("info")}${esc(err)}</small>` : ""}
    </div>
    <div class="ext-btns">
      ${!e.official ? `<button class="icon-btn" data-act="edit" data-tip="Modifier le code (ouvre le dossier comme projet)">${svg("code")}</button>` : ""}
      <button class="icon-btn" data-act="remove" data-tip="Désinstaller">${svg("trash")}</button>
      <button class="switch${off ? "" : " on"}" role="switch" data-act="toggle" data-tip="${off ? "Activer" : "Désactiver"}"><span class="knob"></span></button>
    </div>
  </div>`;
}

function renderExtensions() {
  const box = settingsPanel && settingsPanel.dialog.querySelector("#extList");
  if (!box) return;
  box.innerHTML = (exts.list.length ? exts.list.map(extCard).join("") : `<div class="ext-empty muted">Aucune extension installée.</div>`)
    + (exts.available.length ? `<h4>${svg("sparkle")} Extensions officielles</h4>` + exts.available.map((a) => `
      <div class="ext available">
        <div class="ext-ic official">${svg("box")}</div>
        <div class="ext-text">
          <div class="ext-title"><b>${esc(a.name)}</b><span class="ext-v">v${esc(a.version)}</span><span class="ext-badge">Officielle</span></div>
          <small>${esc(a.description)}</small>
          <small class="ext-meta">par ${esc(a.author)}</small>
        </div>
        <div class="ext-btns"><button class="btn primary" data-official="${esc(a.id)}">${svg("download")}<span>Installer</span></button></div>
      </div>`).join("") : "");
}

function bindExtensionsPanel(d) {
  const after = async (p) => {
    try { if (await p) await reloadApp(); } catch (e) { toast(String(e), "error"); }
  };
  d.querySelector("#extZip").addEventListener("click", () => after(invoke("ext_install_pick", { zip: true })));
  d.querySelector("#extFolder").addEventListener("click", () => after(invoke("ext_install_pick", { zip: false })));
  d.querySelector("#extReload").addEventListener("click", reloadApp);
  d.querySelector("#extOpenDir").addEventListener("click", () => exts.dir && invoke("open_external", { path: exts.dir }).catch((e) => toast(String(e), "error")));
  d.querySelector("#extCreate").addEventListener("click", async () => {
    const name = await askName("Créer une extension", "Mes outils", "Nom de l'extension");
    if (!name) return;
    try {
      const dir = await invoke("ext_create", { name });
      settingsPanel?.close?.();
      await openProject(dir);
      const n = await invoke("open_path_cmd", { path: `${dir}\\extension.js` }).catch(() => invoke("open_path_cmd", { path: `${dir}/extension.js` }));
      openNoteQuiet(n);
      toast("Extension créée : modifie extension.js, puis Paramètres › Extensions › Recharger.", "ok");
    } catch (e) { toast(String(e), "error"); }
  });
  d.querySelector("#extList").addEventListener("click", async (ev) => {
    const off = ev.target.closest("[data-official]");
    if (off) { off.disabled = true; return after(invoke("ext_install_official", { id: off.dataset.official })); }
    const btn = ev.target.closest("[data-act]");
    const card = ev.target.closest(".ext");
    if (!btn || !card) return;
    const e = exts.list.find((x) => x.id === card.dataset.id);
    if (!e) return;
    if (btn.dataset.act === "toggle") {
      const list = new Set(state.settings.extensionsOff || []);
      if (list.has(e.id)) list.delete(e.id); else list.add(e.id);
      changeSetting("extensionsOff", [...list]);
      return after(true);
    }
    if (btn.dataset.act === "edit") {
      settingsPanel?.close?.();
      await openProject(e.path);
      return;
    }
    if (btn.dataset.act === "remove") {
      if (!(await confirmAction(`Désinstaller « ${e.name} » ?`, "Ses fichiers seront supprimés du dossier des extensions."))) return;
      return after(invoke("ext_uninstall", { id: e.id }).then(() => true));
    }
  });
  renderExtensions();
}

/** Demande de confirmation simple (même si les confirmations sont coupées : c'est une suppression). */
async function confirmAction(title, text) {
  const r = await modal({ title, text, actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Désinstaller", kind: "danger-solid", value: true, primary: true }] });
  return !!r.value;
}

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") { e.preventDefault(); openPalette(); }
});
