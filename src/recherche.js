/* ================== Recherche globale (Ctrl+E) ==================
   Une seule fenêtre qui cherche en même temps : notes (titre + contenu), fichiers du projet ouvert
   (noms + contenu, par ligne), commandes (palette Ctrl+Maj+P, extensions comprises), réglages et
   projets récents. Préfixes : « > » commandes, « # » projet, « @ » réglages. Accents ignorés.
   Ctrl+K reste « insérer un lien » dans l'éditeur, d'où Ctrl+E (libre partout dans Notes). */

const gs = { open: false, seq: 0, timer: null };

/** Lignes des Paramètres : [onglet, titre (tel qu'écrit dans le <b> de la ligne), mots en plus]. */
const GS_SETTINGS = [
  ["general", "Découvrir Notes", "tutoriel visite guidée présentation"],
  ["general", "Confirmations et messages", "cloche notifications"],
  ["general", "Correcteur d'orthographe", "orthographe fautes"],
  ["general", "Nouvelles notes en Markdown", "md"],
  ["general", "Refermer les notes verrouillées", "verrou mot de passe chiffrement minutes"],
  ["general", "Garder Notes dans la zone de notification", "rappels icône barre des tâches tray"],
  ["look", "Bac à sable", "sable eau neige métal lave feu simulation jeu page d'accueil désactiver"],
  ["look", "Thème", "sombre clair mode nuit"],
  ["look", "Couleur principale", "accent couleur boutons"],
  ["look", "Taille du texte", "police taille"],
  ["look", "Police par défaut", "font"],
  ["look", "Largeur de la page", "page large pleine"],
  ["look", "Onglets des notes", "tabs ctrl+tab"],
  ["look", "Deuxième onglet : texte brut ou aperçu", "pdf word markdown html svg csv bloc-notes source"],
  ["look", "Barre latérale", "place disposition gauche droite haut bas masquer fenêtre à part"],
  ["look", "Barre du haut", "place disposition boutons ouvrir enregistrer"],
  ["look", "Barre d'outils", "place disposition mise en forme verticale flottante"],
  ["look", "Console", "place disposition terminal fenêtre à part"],
  ["look", "Panneau des extensions", "place disposition claude tâches tags fenêtre à part"],
  ["look", "Garder les zones à part dans Notes", "fenêtre flottante écran"],
  ["look", "Disposition par défaut", "zones barre latérale console panneau déplacer rétablir"],
  ["look", "Mode focus", "concentration plein écran f11"],
  ["look", "Passer en mode focus", "concentration f11 essayer"],
  ["look", "Plein écran", "mode focus"],
  ["look", "Atténuer les autres paragraphes", "mode focus phrase en cours surbrillance"],
  ["look", "Objectif de mots", "mode focus compteur"],
  ["look", "Minuteur", "mode focus pomodoro pause"],
  ["files", "Historique des notes", "versions revenir en arrière restaurer annuler"],
  ["files", "Garder les versions", "historique durée place taille"],
  ["files", "Place utilisée", "effacer l'historique versions"],
  ["files", "Demander où enregistrer", "enregistrer sous"],
  ["files", "Dossier d'enregistrement", "bureau dossier"],
  ["files", "Ouvrir les .txt avec Notes", "application par défaut"],
  ["import", "Importer depuis Obsidian", "coffre vault obsidian import"],
  ["cloud", "Cloud et NAS", "onedrive google drive dropbox synology ugreen nas"],
  ["code", "Suggestions pendant la frappe", "autocomplétion code"],
  ["code", "Git dans les projets", "github versions commit branche dépôt"],
  ["code", "Retour à la ligne automatique", "code"],
  ["code", "Taille du code", "zoom code"],
  ["code", "Installer tout seul les outils manquants", "compilateurs"],
  ["code", "Effacer la console à chaque exécution", "console"],
  ["code", "Compilateurs et interpréteurs", "outils python java gcc node"],
  ["ext", "Extensions", "modules plugins thèmes"],
  ["updates", "Rechercher au démarrage", "mises à jour version"],
  ["updates", "Programme bêta", "préversion testeur beta"],
  ["bug", "Signaler un bug", "report problème idée discord capture"],
  ["about", "À propos", "version discord"],
];
const GS_TABS = { general: "Général", look: "Apparence", files: "Fichiers", cloud: "Cloud et NAS", import: "Importer", code: "Programmation", ext: "Extensions", updates: "Mises à jour", bug: "Signaler un bug", about: "À propos" };
const GS_CACHE = "notes.recherche.reglages";

/** Réglages : liste ci-dessus + lignes vraiment vues dans les Paramètres (extensions, nouveaux réglages…). */
function gsSettingsIndex() {
  const out = GS_SETTINGS.map(([tab, title, extra]) => ({ tab, title, extra }));
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(GS_CACHE) || "[]") || []; } catch { seen = []; }
  for (const r of seen) if (r && r.tab && r.title && !out.some((o) => o.tab === r.tab && fold(o.title) === fold(r.title))) out.push(r);
  return out;
}
/** Relève les lignes des Paramètres quand la fenêtre s'ouvre (gardées pour les prochaines recherches). */
function gsScanSettings(d) {
  const rows = [];
  d.querySelectorAll("section[data-panel]").forEach((sec) => {
    sec.querySelectorAll(".s-row").forEach((r) => {
      const b = r.querySelector("b");
      const title = b && b.textContent.trim();
      if (!title || title.length > 60 || rows.some((x) => x.tab === sec.dataset.panel && x.title === title)) return;
      const small = r.querySelector("small");
      rows.push({ tab: sec.dataset.panel, title, extra: small ? small.textContent.trim().slice(0, 140) : "" });
    });
  });
  if (rows.length) localStorage.setItem(GS_CACHE, JSON.stringify(rows.slice(0, 300)));
}
new MutationObserver(() => {
  const d = el.modalRoot.querySelector(".dialog.settings");
  if (d && !d.dataset.gsScanned) { d.dataset.gsScanned = "1"; setTimeout(() => gsScanSettings(d), 400); }
}).observe(el.modalRoot, { childList: true });

/* ---------- correspondance sans accents ---------- */
const gsTerms = (q) => fold(q).split(/\s+/).filter(Boolean);
/** Texte replié caractère par caractère, avec la position d'origine de chaque caractère replié. */
function gsFoldMap(text) {
  let f = "";
  const at = [];
  let i = 0;
  for (const ch of text) {
    const g = fold(ch);
    for (let k = 0; k < g.length; k++) at.push(i);
    f += g;
    i += ch.length;
  }
  at.push(i);
  return { f, at };
}
/** Le texte, échappé, avec les mots cherchés en gras (pas de couleur de fond). */
function gsMark(text, terms) {
  text = String(text || "");
  terms = terms.filter(Boolean);
  if (!terms.length) return esc(text);
  const { f, at } = gsFoldMap(text);
  const marks = [];
  for (const t of terms) {
    let p = f.indexOf(t);
    while (p >= 0) { marks.push([at[p], at[p + t.length]]); p = f.indexOf(t, p + t.length); }
  }
  if (!marks.length) return esc(text);
  marks.sort((a, b) => a[0] - b[0]);
  let out = "", last = 0;
  for (const [a, b] of marks) {
    if (a < last) continue;
    out += esc(text.slice(last, a)) + `<b>${esc(text.slice(a, b))}</b>`;
    last = b;
  }
  return out + esc(text.slice(last));
}
/** Extrait du texte autour du premier mot trouvé. */
function gsSnippet(text, terms, len = 90) {
  const { f, at } = gsFoldMap(text);
  let p = -1;
  for (const t of terms) { const k = f.indexOf(t); if (k >= 0 && (p < 0 || k < p)) p = k; }
  if (p < 0) return "";
  const start = Math.max(0, at[p] - 30);
  let s = text.slice(start, start + len).trim();
  if (start > 0) s = "…" + s;
  if (start + len < text.length) s += "…";
  return s;
}
const gsHas = (text, terms) => { const f = fold(text || ""); return terms.every((t) => f.includes(t)); };

/* ---------- sources ---------- */
function gsNotes(terms, limit) {
  const notes = state.notes.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0));
  if (!terms.length) return notes.slice(0, limit).map((n) => gsNoteItem(n, terms, ""));
  const hits = [];
  for (const n of notes) {
    const title = n.title.trim() || "Sans titre";
    const body = n.sealed ? "" : plain(n.blocks); // note verrouillée : jamais son contenu
    if (!gsHas(title + " " + body + " " + (n.path ? fileName(n.path) : ""), terms)) continue;
    const inTitle = gsHas(title, terms);
    hits.push({ n, score: (fold(title).startsWith(terms[0]) ? 0 : inTitle ? 1 : 2), body: inTitle ? "" : body });
  }
  hits.sort((a, b) => a.score - b.score);
  return hits.slice(0, limit).map((h) => gsNoteItem(h.n, terms, h.body ? gsSnippet(h.body, terms) : ""));
}
function gsNoteItem(n, terms, snip) {
  const title = n.title.trim() || "Sans titre";
  const where = n.path ? fileName(n.path) : "note non enregistrée";
  return {
    key: "n:" + n.id, icon: n.path && typeof fileIcon === "function" ? fileIcon(extOf(n.path)) : svg("fileText"),
    label: gsMark(title, terms), sub: snip ? gsMark(snip, terms) : esc(where),
    run: () => gsOpenNote(n.id, terms),
  };
}
function gsCommands(terms, limit, all = false) {
  const recent = JSON.parse(localStorage.getItem("notes.commandes") || "[]");
  const rank = (c) => { const r = recent.indexOf(c.id); return r < 0 ? 99 : r; };
  let list = allCommands().filter((c) => c.id !== "notes.recherche");
  if (terms.length) list = list.filter((c) => gsHas(`${c.title} ${c.from || ""}`, terms));
  else if (!all) list = list.filter((c) => recent.includes(c.id));
  list.sort((a, b) => rank(a) - rank(b));
  return list.slice(0, limit).map((c) => ({
    key: "c:" + c.id, icon: svg(c.from ? "puzzle" : "command"),
    label: gsMark(c.title, terms), sub: c.from ? esc(c.from) : "", kbd: c.key ? extKbd(c.key) : "",
    run: () => gsRunCommand(c, recent),
  }));
}
function gsSettings(terms, limit) {
  if (!terms.length) return [];
  return gsSettingsIndex().filter((r) => gsHas(`${r.title} ${GS_TABS[r.tab] || ""} ${r.extra || ""}`, terms))
    .sort((a, b) => (gsHas(a.title, terms) ? 0 : 1) - (gsHas(b.title, terms) ? 0 : 1))
    .slice(0, limit).map((r) => ({
      key: "r:" + r.tab + ":" + r.title, icon: svg("gear"),
      label: gsMark(r.title, terms), sub: esc(`Paramètres › ${GS_TABS[r.tab] || r.tab}`),
      run: () => gsOpenSetting(r.tab, r.title),
    }));
}
function gsProjects(terms, limit) {
  const list = [...new Set([state.settings.project, ...(state.settings.projects || [])].filter(Boolean))];
  return list.filter((p) => !terms.length || gsHas(p, terms)).slice(0, limit).map((p) => ({
    key: "p:" + p, icon: svg("folder"),
    label: gsMark(fileName(p) || p, terms) + (p === state.settings.project ? " <small class=\"gs-tag\">ouvert</small>" : ""), sub: esc(p),
    run: () => { setTab("projet"); if (p !== state.settings.project) return openProject(p); },
  }));
}
function gsFileItems(hits, terms, limit) {
  return hits.slice(0, limit).map((h) => ({
    key: `f:${h.path}:${h.line}`, icon: typeof fileIcon === "function" ? fileIcon(extOf(h.path)) : svg("fileText"),
    label: h.line ? `${gsMark(h.text.trim() || " ", terms)}` : gsMark(h.name, terms),
    sub: h.line ? `${esc(h.name)} · ligne ${h.line}${h.dir ? " · " + esc(h.dir) : ""}` : esc(h.dir || "racine du projet"),
    run: () => gsOpenFile(h.path, h.line, terms),
  }));
}

/* ---------- ouvrir un résultat ---------- */
function gsRunCommand(c, recent) {
  localStorage.setItem("notes.commandes", JSON.stringify([c.id, ...recent.filter((x) => x !== c.id)].slice(0, 8)));
  return c.run();
}
async function gsOpenNote(id, terms) {
  const n = state.notes.find((x) => x.id === id);
  if (!n) return;
  setTab(inAnyProject(n) ? "projet" : "notes");
  if (state.activeId !== id) await selectNote(id);
  setTimeout(() => gsReveal(terms), 60);
}
async function gsOpenFile(path, line, terms) {
  setTab("projet");
  await openTreeFile(path);
  const n = active();
  if (line && isPlainNote(n)) setTimeout(() => code.gotoLine(line), 30);
  else setTimeout(() => gsReveal(terms), 60);
}
/** Va au premier mot trouvé dans la note affichée (sélectionné, comme Ctrl+F, sans rien écrire). */
function gsReveal(terms) {
  const n = active();
  if (!n || !terms.length || el.sheet.hidden) return;
  if (isPlainNote(n)) {
    if (typeof customEditorShown === "function" && customEditorShown()) return;
    const lines = code.getText().split("\n");
    const i = lines.findIndex((l) => fold(l).includes(terms[0]));
    if (i >= 0) code.gotoLine(i + 1);
    return;
  }
  const walker = document.createTreeWalker(el.editor, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const { f, at } = gsFoldMap(node.data);
    const p = f.indexOf(terms[0]);
    if (p < 0) continue;
    const r = document.createRange();
    r.setStart(node, at[p]);
    r.setEnd(node, at[p + terms[0].length]);
    el.editor.focus({ preventScroll: true });
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
    node.parentElement.scrollIntoView({ block: "center", behavior: "smooth" });
    return;
  }
}
/** Ouvre l'onglet des Paramètres et entoure la ligne du réglage. */
function gsOpenSetting(tab, title) {
  openSettings(tab);
  const want = fold(title);
  let tries = 0;
  const find = () => {
    const d = settingsPanel && settingsPanel.dialog;
    if (!d) return;
    const panel = d.querySelector(`[data-panel="${tab}"]`);
    const rows = panel ? [...panel.querySelectorAll(".s-row, h2, h3, h4")] : [];
    const row = rows.find((r) => { const b = r.matches(".s-row") ? r.querySelector("b") : r; return b && fold(b.textContent.trim()) === want; });
    if (!row) { if (++tries < 12) setTimeout(find, 120); return; }
    d.querySelectorAll(".gs-flash").forEach((x) => x.classList.remove("gs-flash"));
    row.classList.add("gs-flash");
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    setTimeout(() => row.classList.remove("gs-flash"), 2600);
  };
  setTimeout(find, 80);
}

/* ---------- fenêtre ---------- */
const GS_LIMITS = { notes: 6, files: 12, commands: 5, settings: 5, projects: 4 };

async function openGlobalSearch(initial = "") {
  if (gs.open) { const i = document.querySelector(".gsearch input"); if (i) { i.focus(); i.select(); } return; }
  gs.open = true;
  hideTip();
  const range = typeof extSaveSel === "function" ? extSaveSel() : null;
  let items = [], idx = 0, files = { q: null, hits: [], busy: false }, chosen = null;
  try {
    const res = await modal({
      className: "palette gsearch",
      html: `<label class="search pal-search">${svg("search")}<input type="text" placeholder="Rechercher partout : notes, fichiers, commandes, réglages…" autocomplete="off" spellcheck="false"></label>
        <div class="pal-list gs-list" role="listbox"></div>
        <div class="gs-foot"><span><kbd>></kbd> commandes</span><span><kbd>#</kbd> projet</span><span><kbd>@</kbd> réglages</span><span class="cs-grow"></span><span><kbd>↑</kbd><kbd>↓</kbd> choisir · <kbd>Entrée</kbd> ouvrir · <kbd>Échap</kbd> fermer</span></div>`,
      focus: ".pal-search input",
      build: (d) => {
        const input = d.querySelector("input"), box = d.querySelector(".gs-list");
        input.value = initial;
        const parse = () => {
          const raw = input.value.trim();
          const p = raw[0];
          if (p === ">" || p === "#" || p === "@") return { only: p, q: raw.slice(1).trim() };
          return { only: "", q: raw };
        };
        const draw = (keep) => {
          const { only, q } = parse();
          const terms = gsTerms(q);
          const project = state.settings.project;
          const groups = [];
          const add = (title, list, note) => { if (list.length || note) groups.push({ title, list, note }); };
          if (!only) {
            add(terms.length ? "Notes" : "Notes récentes", gsNotes(terms, GS_LIMITS.notes));
            if (project && terms.length) add(`Fichiers du projet « ${fileName(project)} »`, gsFileItems(files.q === q ? files.hits : [], terms, GS_LIMITS.files), files.busy || files.q !== q ? "Recherche dans le projet…" : "");
            add(terms.length ? "Commandes" : "Commandes récentes", gsCommands(terms, GS_LIMITS.commands));
            add("Réglages", gsSettings(terms, GS_LIMITS.settings));
            add("Projets récents", gsProjects(terms, GS_LIMITS.projects));
          } else if (only === ">") add("Commandes", gsCommands(terms, 60, true));
          else if (only === "@") add("Réglages", terms.length ? gsSettings(terms, 40) : gsSettingsIndex().map((r) => ({ key: "r:" + r.tab + ":" + r.title, icon: svg("gear"), label: esc(r.title), sub: esc(`Paramètres › ${GS_TABS[r.tab] || r.tab}`), run: () => gsOpenSetting(r.tab, r.title) })));
          else if (!project) add("Fichiers du projet", [], "Ouvre d'abord un projet (onglet Projets).");
          else if (!terms.length) add(`Fichiers du projet « ${fileName(project)} »`, [], "Tape ce que tu cherches dans le projet.");
          else add(`Fichiers du projet « ${fileName(project)} »`, gsFileItems(files.q === q ? files.hits : [], terms, 60), files.busy || files.q !== q ? "Recherche dans le projet…" : files.hits.length ? "" : `Rien trouvé pour « ${q} ».`);
          const before = keep && items[idx] ? items[idx].key : null;
          items = groups.flatMap((g) => g.list);
          const again = before ? items.findIndex((x) => x.key === before) : -1;
          idx = again >= 0 ? again : Math.min(keep ? idx : 0, Math.max(0, items.length - 1));
          let i = 0;
          box.innerHTML = groups.length ? groups.map((g) => `<div class="gs-group">${esc(g.title)}</div>`
            + g.list.map((x) => `<button class="pal-item gs-item${i === idx ? " on" : ""}" data-i="${i++}" role="option"><span class="gs-ic">${x.icon}</span><span class="gs-text"><span class="gs-label">${x.label}</span>${x.sub ? `<small class="gs-sub">${x.sub}</small>` : ""}</span>${x.kbd || ""}</button>`).join("")
            + (g.note ? `<div class="gs-note">${esc(g.note)}</div>` : "")).join("")
            : `<div class="tp-none">${terms.length ? `Rien trouvé pour « ${esc(q)} ».` : "Tape pour chercher."}</div>`;
          box.querySelector(".on")?.scrollIntoView({ block: "nearest" });
        };
        // recherche dans les fichiers du projet : après une courte pause, la plus récente seulement
        const searchFiles = () => {
          clearTimeout(gs.timer);
          const { only, q } = parse();
          const root = state.settings.project;
          if (!root || !q || (only && only !== "#")) return;
          if (files.q === q && !files.busy) return;
          files.busy = true;
          const seq = ++gs.seq;
          gs.timer = setTimeout(async () => {
            let hits = [];
            try { hits = await invoke("project_search", { root, query: q }); } catch { hits = []; }
            if (seq !== gs.seq || !gs.open) return; // recherche dépassée : on oublie ce résultat
            files = { q, hits, busy: false };
            draw(true);
          }, 200);
        };
        input.addEventListener("input", () => { idx = 0; files.busy = false; draw(false); searchFiles(); });
        input.addEventListener("keydown", (e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!items.length) return;
            idx = (idx + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
            box.querySelectorAll(".gs-item").forEach((b) => b.classList.toggle("on", +b.dataset.i === idx));
            box.querySelector(".on")?.scrollIntoView({ block: "nearest" });
          } else if (e.key === "PageDown" || e.key === "PageUp") {
            e.preventDefault();
            idx = Math.max(0, Math.min(items.length - 1, idx + (e.key === "PageDown" ? 6 : -6)));
            draw(true);
          }
        });
        box.addEventListener("click", (e) => {
          const b = e.target.closest(".gs-item");
          if (b) { idx = +b.dataset.i; d.querySelector(".btn.primary")?.click(); }
        });
        // le bouton principal (caché) garde l'élément choisi au moment d'Entrée
        d.addEventListener("click", (e) => { if (e.target.closest(".btn.primary")) chosen = items[idx] || null; }, true);
        draw(false);
        searchFiles();
      },
      actions: [{ label: "Fermer", kind: "ghost", value: false }, { label: "Ouvrir", kind: "primary", value: true, primary: true }],
    });
    if (!res.value || !chosen) { if (range) extRestoreSel(range); return; }
    if (range && chosen.key.startsWith("c:")) extRestoreSel(range); // une commande travaille sur la sélection de la note
    await chosen.run();
  } catch (e) { toast(String(e), "error"); }
  finally { gs.open = false; gs.seq++; clearTimeout(gs.timer); }
}

/* ---------- raccourci, loupe de la barre latérale, palette, aide ---------- */
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.repeat || e.key.toLowerCase() !== "e") return;
  if (document.querySelector(".backdrop .dialog:not(.gsearch)")) return; // une autre fenêtre est ouverte
  e.preventDefault();
  openGlobalSearch();
});
(function gsLoupe() {
  const lab = document.querySelector(".sidebar label.search");
  const ic = lab && lab.querySelector("svg.ic, i[data-icon]");
  if (!ic) return;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "gs-loupe";
  b.dataset.tip = "Recherche globale : notes, fichiers, commandes, réglages (Ctrl+E)";
  b.setAttribute("aria-label", "Recherche globale (Ctrl+E)");
  ic.replaceWith(b);
  b.appendChild(ic);
  b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); openGlobalSearch(); });
})();
BUILTIN_COMMANDS.unshift(["recherche", "Recherche globale (notes, fichiers, commandes, réglages)", () => openGlobalSearch()]);
SHORTCUTS.push(["Ctrl + E", "Recherche globale (> commandes, # projet, @ réglages)"]);
