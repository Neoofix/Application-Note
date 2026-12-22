"use strict";

/* ================== Types de fichiers ==================
   Fenêtre « Nouvelle note » : on choisit le type (texte, Markdown, Word, Python…)
   avec une barre de recherche. Les plus utilisés sont en haut. Les extensions peuvent ajouter
   des types (notes.editors : newFile), rangés juste après les plus utilisés. */

const TYPES = [
  // ext, nom, description, mots pour la recherche
  { ext: "txt", name: "Note", desc: "Texte avec mise en forme (.txt)", top: true, kind: "note", words: "texte note bloc-notes txt" },
  { ext: "md", name: "Markdown", desc: "Note en Markdown (.md)", top: true, kind: "note", words: "markdown md obsidian notes" },
  { ext: "docx", name: "Word", desc: "Document Word (.docx)", top: true, kind: "office", words: "word document lettre docx microsoft" },
  { ext: "xlsx", name: "Excel", desc: "Classeur Excel (.xlsx)", top: true, kind: "office", words: "excel tableur classeur tableau calcul xlsx microsoft" },
  { ext: "pptx", name: "PowerPoint", desc: "Présentation (.pptx)", top: true, kind: "office", words: "powerpoint présentation diaporama diapositive pptx microsoft" },
  { ext: "py", name: "Python", desc: "Script Python (.py)", top: true, kind: "code", words: "python py" },
  { ext: "cs", name: "C#", desc: "Programme C# (.cs)", top: true, kind: "code", words: "c# csharp c sharp dotnet .net cs" },
  { ext: "cpp", name: "C++", desc: "Programme C++ (.cpp)", top: true, kind: "code", words: "c++ cpp cplusplus" },
  { ext: "java", name: "Java", desc: "Programme Java (.java)", top: true, kind: "code", words: "java jdk" },
  { ext: "js", name: "JavaScript", desc: "Script JavaScript (.js)", top: true, kind: "code", words: "javascript js node" },
  { ext: "html", name: "HTML", desc: "Page web (.html)", top: true, kind: "code", words: "html page web site" },
  { ext: "c", name: "C", desc: "Programme C (.c)", kind: "code", words: "c langage c" },
  { ext: "ts", name: "TypeScript", desc: ".ts", kind: "code", words: "typescript ts" },
  { ext: "css", name: "CSS", desc: "Styles (.css)", kind: "code", words: "css style" },
  { ext: "json", name: "JSON", desc: "Données (.json)", kind: "code", words: "json données" },
  { ext: "rs", name: "Rust", desc: ".rs", kind: "code", words: "rust rs" },
  { ext: "go", name: "Go", desc: ".go", kind: "code", words: "go golang" },
  { ext: "php", name: "PHP", desc: ".php", kind: "code", words: "php" },
  { ext: "kt", name: "Kotlin", desc: ".kt", kind: "code", words: "kotlin kt android" },
  { ext: "swift", name: "Swift", desc: ".swift", kind: "code", words: "swift apple" },
  { ext: "dart", name: "Dart", desc: ".dart", kind: "code", words: "dart flutter" },
  { ext: "lua", name: "Lua", desc: ".lua", kind: "code", words: "lua roblox" },
  { ext: "rb", name: "Ruby", desc: ".rb", kind: "code", words: "ruby rb" },
  { ext: "sql", name: "SQL", desc: "Requêtes (.sql)", kind: "code", words: "sql base de données requête" },
  { ext: "sh", name: "Bash", desc: "Script shell (.sh)", kind: "code", words: "bash shell sh linux" },
  { ext: "ps1", name: "PowerShell", desc: ".ps1", kind: "code", words: "powershell ps1 windows" },
  { ext: "bat", name: "Batch", desc: "Script Windows (.bat)", kind: "code", words: "batch bat cmd windows" },
  { ext: "yaml", name: "YAML", desc: ".yaml", kind: "code", words: "yaml yml configuration" },
  { ext: "toml", name: "TOML", desc: ".toml", kind: "code", words: "toml configuration" },
  { ext: "xml", name: "XML", desc: ".xml", kind: "code", words: "xml" },
  { ext: "ini", name: "INI", desc: "Configuration (.ini)", kind: "code", words: "ini configuration cfg" },
  { ext: "csv", name: "CSV", desc: "Tableau texte (.csv)", kind: "code", words: "csv tableau données" },
  { ext: "rtf", name: "RTF", desc: "Texte enrichi (.rtf)", kind: "office", words: "rtf wordpad texte enrichi" },
  { ext: "log", name: "Journal", desc: ".log", kind: "code", words: "log journal" },
];
const typeOf = (ext) => TYPES.find((t) => t.ext === ext);

/** Pastille colorée d'un type (comme les langages dans l'éditeur de code). */
function typeBadge(t) {
  const colors = { docx: "#2b7cd3", xlsx: "#21a366", pptx: "#d35230", rtf: "#6a7bd8", txt: "var(--accent)", md: "#9aa0a6" };
  const c = colors[t.ext] || t.color || `hsl(${langHue(NotesCode.byExt(t.ext).name)} 70% 60%)`;
  // type ajouté par une extension (notes.editors) : son icône (<svg…> ou nom d'icône de Notes)
  if (t.icon) {
    const ic = /^\s*<svg[\s>]/i.test(t.icon) ? t.icon : typeof extSvg === "function" ? extSvg(t.icon) : "";
    if (ic) return `<span class="ty-badge ty-ic" style="--c:${c}">${ic}</span>`;
  }
  const label = { docx: "W", xlsx: "X", pptx: "P", rtf: "R", txt: "T", md: "M↓" }[t.ext] || t.ext.slice(0, 3).toUpperCase();
  return `<span class="ty-badge" style="--c:${c}">${esc(label)}</span>`;
}

/**
 * Fenêtre de choix du type. Dans l'onglet Projets, on donne aussi le nom du fichier
 * (il est créé tout de suite dans le dossier du projet).
 * Renvoie { ext, project, name, dir } ou null.
 */
function pickType({ title = "Nouvelle note", current = null, dir = null } = {}) {
  const inProj = !current && (dir || (state.settings.tab === "projet" && state.settings.project));
  const folder = dir || state.settings.project;
  let items = [], idx = 0;
  return modal({
    className: "type-pick",
    html: `
      <div class="tp-head"><h3>${esc(title)}</h3>${inProj ? `<span class="tp-where">${svg("folder")}${esc(fileName(folder))}</span>` : ""}</div>
      ${inProj ? `<label class="field"><span>Nom</span><input id="tpName" type="text" placeholder="Ex. : Idées, main, Rapport…" autocomplete="off" spellcheck="false"></label>` : ""}
      <label class="search tp-search">${svg("search")}<input id="tpQ" type="text" placeholder="Rechercher un type : python, word, c#, tableur…" autocomplete="off" spellcheck="false"></label>
      <div class="tp-list" id="tpList"></div>`,
    focus: inProj ? "#tpName" : "#tpQ",
    build: (d) => {
      const q = d.querySelector("#tpQ"), list = d.querySelector("#tpList");
      const render = () => {
        const f = fold(q.value.trim().replace(/^\./, ""));
        const match = (t) => !f || fold(`${t.name} ${t.ext} ${t.words} ${t.desc}`).includes(f);
        const top = f ? [] : TYPES.filter((t) => t.top);
        const rest = TYPES.filter((t) => (f ? match(t) : !t.top));
        // modèles de note des extensions (notes.templates.addNote)
        const models = current || typeof extNoteTemplates === "undefined" ? [] : extNoteTemplates.filter((t) => !f || fold(`${t.name} ${t.words} ${t.desc}`).includes(f));
        // extension inconnue tapée (ex. « .vue ») : on la propose quand même
        const typed = f.match(/^[a-z0-9]{1,10}$/) && !TYPES.some((t) => t.ext === f) ? [{ ext: f, name: `.${f}`, desc: "Fichier texte", kind: "code" }] : [];
        items = f ? [...rest, ...models, ...typed] : [...top, ...models, ...rest];
        idx = Math.max(0, items.findIndex((t) => t.ext === current));
        if (f) idx = 0;
        const row = (t, i) => `<button class="tp-item${t.ext === current ? " current" : ""}" data-i="${i}">${typeBadge(t)}<span class="tp-name">${esc(t.name)}</span><span class="tp-desc">${esc(t.desc)}</span></button>`;
        list.innerHTML = (top.length ? `<div class="tp-sec">Les plus utilisés</div><div class="tp-grid">${top.map(row).join("")}</div>${models.length ? `<div class="tp-sec">Modèles de note</div><div class="tp-rows" style="grid-template-columns: repeat(2, minmax(0, 1fr))">${models.map((t) => row(t, items.indexOf(t))).join("")}</div>` : ""}<div class="tp-sec">Tous les types</div>` : "")
          + `<div class="tp-rows">${(top.length ? rest : items).map((t) => row(t, items.indexOf(t))).join("")}</div>`
          + (items.length ? "" : `<div class="tp-none">Aucun type ne correspond.</div>`);
        mark();
      };
      const mark = () => list.querySelectorAll(".tp-item").forEach((b) => {
        const on = +b.dataset.i === idx;
        b.classList.toggle("on", on);
        if (on) b.scrollIntoView({ block: "nearest" });
      });
      q.addEventListener("input", render);
      d.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        idx = (idx + (e.key === "ArrowDown" ? 1 : -1) + items.length) % Math.max(1, items.length);
        mark();
      });
      list.addEventListener("click", (e) => {
        const b = e.target.closest(".tp-item");
        if (!b) return;
        idx = +b.dataset.i;
        mark();
        d.querySelector(".btn.primary").click();
      });
      d.pick = () => items[idx];
      render();
    },
    validate: (d, value) => {
      if (!value) return true;
      if (!d.pick()) return false;
      const name = d.querySelector("#tpName");
      if (name && !name.value.trim()) { name.focus(); name.classList.add("bad"); return false; }
      return true;
    },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: current ? "Changer" : "Créer", kind: "primary", value: true, primary: true }],
  }).then((res) => {
    if (!res.value) return null;
    const t = res.dialog.pick();
    const name = res.dialog.querySelector("#tpName");
    return { ext: t.ext, template: t.create ? t : null, project: !!inProj, name: name ? name.value.trim() : "", dir: folder };
  });
}
