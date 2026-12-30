"use strict";
/* ================== Espaces de travail ==================
   Plusieurs dispositions enregistrées (Écriture, Code, Cours… et les tiennes), changées en un clic :
   bouton de la barre du haut, Ctrl+F6 (espace suivant), palette et recherche (« Espace : Code »).
   Un espace (`notes.espaces`, localStorage) retient :
   - la disposition : zones, tailles, zones à part (`lay`, disposition.js), panneau ouvert, console montrée,
     côté Notes ou Projets de la barre latérale. Elle ne change que par « Mettre à jour » ;
   - son contenu (`data`), repris là où on l'a laissé : onglets, note affichée, projet ouvert. Chacun se
     décoche (`keepTabs`, `keepProject`). Seulement des numéros de notes et un dossier, jamais de texte.
   Une note ou un projet disparu est ignoré. Les réglages exportés (perso.js) contiennent les espaces,
   sans contenu ni zones à part : rien de propre à cet ordinateur. */

const ESP_KEY = "notes.espaces", ESP_MAX = 24;
Object.assign(ICONS, {
  spaces: '<rect x="3" y="8" width="14" height="12" rx="2"/><path d="M7 4h12a2 2 0 0 1 2 2v10"/><path d="M8 8v12"/>',
  school: '<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11.2V16c0 1.4 2.7 3 6 3s6-1.6 6-3v-4.8M22 9v6"/>',
});
const ESP_ICONS = ["layout", "edit", "code", "school", "notebook", "fileText", "checkSquare", "folder", "terminal", "table", "graph", "image", "palette", "rocket", "heart", "sun", "moon"];

/** Les trois espaces du premier lancement. */
const espFirst = () => [
  { id: "ecriture", name: "Écriture", icon: "edit", lay: { sideHidden: true }, con: false },
  { id: "code", name: "Code", icon: "code", lay: { h: { con: 250 } }, con: true, proj: true },
  { id: "cours", name: "Cours", icon: "school", lay: { tree: { d: "row", c: [{ d: "col", c: ["side", "panel"] }, { d: "col", c: ["top", "tabs", "tools", "main", "con"] }] }, w: { side: 290, panel: 290 }, h: { panel: 280 } }, con: true, panel: "notes.taches" },
].map((s) => ({ ...s, keepTabs: false, keepProject: false }));

/** Vérifie un espace lu (réglages, fichier importé) ; null s'il n'est pas utilisable. */
function espClean(s) {
  s = layObj(s);
  const name = typeof s.name === "string" ? s.name.replace(/\s+/g, " ").trim().slice(0, 40) : "", d = layObj(s.data);
  if (!name) return null;
  const { inside, ...l } = layRead(s.lay);
  const list = Array.isArray(d.list) ? d.list.filter((t) => t && Number.isInteger(t.id)).slice(0, 200).map((t) => ({ id: t.id, pinned: t.pinned === true })) : null;
  return {
    id: typeof s.id === "string" && /^[a-z0-9]{1,24}$/.test(s.id) ? s.id : espId(), name, icon: ESP_ICONS.includes(s.icon) ? s.icon : "layout",
    lay: l, panel: typeof s.panel === "string" && s.panel.length < 120 ? s.panel : null, con: s.con !== false, proj: typeof s.proj === "boolean" ? s.proj : null, // côté Projets de la barre latérale
    keepTabs: s.keepTabs !== false, keepProject: s.keepProject !== false,
    data: s.data ? { list, active: Number.isInteger(d.active) ? d.active : null, project: typeof d.project === "string" ? d.project : d.project === null ? null : undefined } : null,
  };
}
const espId = () => Math.random().toString(36).slice(2, 10) || "e";
/** Liste vérifiée : noms et identifiants uniques. */
function espList(l) {
  const out = [];
  for (const s of (Array.isArray(l) ? l : []).slice(0, ESP_MAX).map(espClean)) if (s && !out.some((x) => x.id === s.id || fold(x.name) === fold(s.name))) out.push(s);
  return out;
}
const esp = (() => {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(ESP_KEY)); } catch { /* abîmé : comme la première fois */ }
  const list = espList(v && Array.isArray(v.list) ? v.list : espFirst());
  return { list, cur: v && list.some((s) => s.id === v.cur) ? v.cur : null, busy: false, next: null };
})();
const espGet = (id) => esp.list.find((s) => s.id === id) || null;
function espStore() {
  try { localStorage.setItem(ESP_KEY, JSON.stringify({ list: esp.list, cur: esp.cur })); } catch { toast("Plus de place pour enregistrer les espaces de travail.", "error"); }
  espRefresh();
}

/* ---------- lire et remettre l'état de la fenêtre ---------- */
/** Disposition actuelle. */
const espLook = () => ({
  lay: JSON.parse(JSON.stringify({ ...layExport(), float: lay.float })),
  panel: extPanels.shown ? extPanels.shown.id : null, con: !!con.wanted, proj: state.settings.tab === "projet",
});
/** Onglets, note affichée et projet. */
const espData = () => ({ list: tabs.list.map((t) => ({ ...t })), active: el.sheet.hidden ? null : state.activeId, project: state.settings.project || null });
function espPanel(id) {
  // panneaux de Notes : créés à la première ouverture
  const make = { "notes.taches": "tasksPanelObj", "notes.tags": "tagsPanelObj", "notes.git": "gitPanel" }[id];
  const p = !id ? null : (make && typeof window[make] === "function" && window[make]()) || extPanels.list.find((x) => x.id === id) || null;
  if (extPanels.shown !== p) extPanelShow(p);
}
/** Passe à cet état. Tout ce qui attend (lecture d'une note, dossier…) est fait avant ou après le changement, jamais au milieu. */
async function espApply(s) {
  const d = s.data || {};
  let root = s.keepProject ? d.project : undefined; // undefined : le projet ne change pas
  if (root && !isCurrent(root)) { const [there] = await invoke("project_status", { paths: [root] }).catch(() => [false]); if (!there) root = undefined; }
  const now = root === undefined ? state.settings.project : root;
  const seen = (id) => { const n = state.notes.find((x) => x.id === id); return !!n && (!inAnyProject(n) || (!!now && isUnder(n.path, now))); };
  const list = s.keepTabs && d.list ? d.list.filter((t) => seen(t.id)) : null;
  tabs.hold = true;
  try {
    if (list) {
      const a = seen(d.active) ? d.active : (list[0] || {}).id;
      noteToFront();
      if (a !== undefined) await selectNote(a, false); else if (!el.sheet.hidden) closeEditor();
    }
    layUse(s.lay);
    espPanel(s.panel);
    con.wanted = s.con || !!con.running; // un programme lancé reste visible
    const n = active();
    syncConsole(!!n && !el.sheet.hidden && isPlainNote(n) && !customEditorShown() && isRunnable(n));
    if (root && !isCurrent(root)) await openProject(root);
    else if (root === null && state.settings.project) await closeProject();
    const side = s.proj ? "projet" : "notes";
    if (s.proj !== null && state.settings.tab !== side) setTab(side);
    if (list) { tabs.list = list.map((t) => ({ ...t })); tabs.last = state.activeId; }
  } finally {
    tabs.hold = false;
    tabsSync();
  }
}

/* ---------- actions ---------- */
/** Retient le contenu de l'espace qu'on quitte. */
function espRemember() {
  const s = espGet(esp.cur);
  if (s && (s.keepTabs || s.keepProject)) s.data = espData();
}
/** La disposition actuelle se retrouve-t-elle quelque part (un espace, ou celle d'origine) ? */
function espKnown(l) {
  const key = (x) => { x = layRead(x); return JSON.stringify([x.tree, ...["w", "h"].map((k) => Object.entries(x[k]).sort()), Object.keys(x.float).sort()]); };
  const k = key(l);
  return [{}, ...esp.list.map((s) => s.lay)].some((x) => key(x) === k);
}
async function espUse(id, say = false) {
  if (!espGet(id)) return;
  if (esp.busy) { esp.next = [id, say]; return; }
  esp.busy = true;
  try {
    await flush();
    const s = espGet(id), back = { ...espLook(), data: espData(), keepTabs: s.keepTabs, keepProject: s.keepProject }, cur = esp.cur, known = espKnown(back.lay);
    espRemember();
    await espApply(s);
    esp.cur = id;
    espStore();
    // une disposition jamais enregistrée n'est pas perdue
    if (!known) toast(`Espace « ${s.name} »`, "info", { label: "Revenir comme avant", fn: () => espReturn(back, cur) });
    else if (say && state.settings.confirmations) toast(`Espace « ${s.name} »`, "info");
  } catch (e) { toast(String(e), "error"); }
  esp.busy = false;
  const n = esp.next;
  esp.next = null;
  if (n) await espUse(...n);
}
async function espReturn(back, cur) {
  if (esp.busy) return;
  esp.busy = true;
  try { await flush(); await espApply(back); esp.cur = cur; espStore(); } catch (e) { toast(String(e), "error"); }
  esp.busy = false;
}
function espNext() {
  if (!esp.list.length) { espSaveNew(); return; }
  const at = esp.next ? esp.next[0] : esp.cur;
  espUse(esp.list[(esp.list.findIndex((s) => s.id === at) + 1) % esp.list.length].id, true);
}
/** « Mettre à jour » : l'espace prend la disposition actuelle. */
function espUpdate(id) {
  const s = espGet(id);
  if (!s) return;
  Object.assign(s, espClean({ ...s, ...espLook(), data: espData() }));
  espStore();
  toast(`L'espace « ${s.name} » a pris la disposition actuelle.`, "ok");
}
const espIconPick = (now) => `<div class="esp-icons" role="radiogroup" aria-label="Icône">${ESP_ICONS.map((i) => `<button type="button" data-icon-name="${i}" role="radio" aria-checked="${i === now}" aria-label="Icône ${i}">${svg(i)}</button>`).join("")}</div>`;
async function espSaveNew() {
  if (esp.list.length >= ESP_MAX) { toast(`${ESP_MAX} espaces au plus : supprime-en un d'abord.`, "info"); return; }
  let icon = "layout";
  const res = await modal({
    className: "esp-dialog",
    html: `<h3>Enregistrer la disposition actuelle</h3><p>Un espace retient où sont les barres, la console et le panneau, et leur taille.</p>
      <label class="field"><span>Nom</span><input type="text" id="espName" maxlength="40" placeholder="Révisions, Projet de classe…" autocomplete="off" spellcheck="false"></label>
      ${espIconPick(icon)}
      <label class="d-check"><input type="checkbox" id="espTabs" checked><span>Garder ses propres onglets</span></label>
      <label class="d-check"><input type="checkbox" id="espProject" checked><span>Rouvrir son projet</span></label>
      <p class="esp-err" role="alert"></p>`,
    focus: "#espName",
    build: (d) => d.querySelector(".esp-icons").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      icon = b.dataset.iconName;
      d.querySelectorAll(".esp-icons button").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    }),
    validate: (d, ok) => {
      const name = d.querySelector("#espName").value.trim(), err = !ok ? "" : !name ? "Donne-lui un nom." : esp.list.some((s) => fold(s.name) === fold(name)) ? "Un espace porte déjà ce nom." : "";
      d.querySelector(".esp-err").textContent = err;
      if (err) d.querySelector("#espName").focus();
      return !err;
    },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Enregistrer", kind: "primary", value: true, primary: true }],
  });
  if (!res.value) return;
  const q = (s) => res.dialog.querySelector(s);
  if (!espGet(esp.cur)?.data) espRemember(); // sinon l'ancien garde ce qu'il avait : on était en train de préparer le nouveau
  const s = espClean({ ...espLook(), data: espData(), name: q("#espName").value, icon, keepTabs: q("#espTabs").checked, keepProject: q("#espProject").checked });
  esp.list.push(s);
  esp.cur = s.id;
  espStore();
  toast(`Espace « ${s.name} » enregistré`, "ok");
}
/** Renommer, icône, contenu gardé, mettre à jour, supprimer. */
function espManage() {
  const row = (s) => `<div class="esp-row" data-id="${s.id}">
      <button type="button" class="icon-btn esp-ic" data-act="icon" data-tip="Changer l'icône" aria-label="Changer l'icône">${svg(s.icon)}</button>
      <input type="text" class="esp-name" maxlength="40" value="${esc(s.name)}" aria-label="Nom de l'espace" autocomplete="off" spellcheck="false">
      <label class="d-check" data-tip="Ses onglets sont retrouvés comme tu les as laissés"><input type="checkbox" data-k="keepTabs"${s.keepTabs ? " checked" : ""}><span>Onglets</span></label>
      <label class="d-check" data-tip="Son projet est rouvert"><input type="checkbox" data-k="keepProject"${s.keepProject ? " checked" : ""}><span>Projet</span></label>
      <button type="button" class="mini-btn" data-act="update" data-tip="Lui donner la disposition actuelle" aria-label="Lui donner la disposition actuelle">${svg("refresh")}</button>
      <button type="button" class="mini-btn esp-del" data-tip="Supprimer cet espace" aria-label="Supprimer cet espace">${svg("trash")}</button></div>`;
  return modal({
    className: "esp-dialog esp-manage",
    html: `<h3>Espaces de travail</h3><p>Coche ce que chaque espace garde pour lui. Tes notes et tes fichiers ne changent jamais.</p><div class="esp-rows"></div>`,
    build: (d) => {
      const box = d.querySelector(".esp-rows");
      const draw = () => {
        box.innerHTML = esp.list.map(row).join("") || `<p class="esp-none">Aucun espace. Range Notes comme tu veux, puis « Enregistrer la disposition actuelle… ».</p>`;
        box.querySelectorAll(".esp-del").forEach((b) => persoArm(b, "Supprimer ?", () => {
          const id = b.closest(".esp-row").dataset.id;
          esp.list = esp.list.filter((s) => s.id !== id);
          if (esp.cur === id) esp.cur = null;
          espStore();
          draw();
        }));
      };
      const of = (e) => espGet(e.target.closest(".esp-row")?.dataset.id);
      box.addEventListener("input", (e) => {
        const s = of(e);
        if (!s) return;
        if (e.target.dataset.k) s[e.target.dataset.k] = e.target.checked;
        else {
          const name = e.target.value.replace(/\s+/g, " ").trim(), bad = !name || esp.list.some((x) => x !== s && fold(x.name) === fold(name));
          e.target.classList.toggle("bad", bad); // pas enregistré : vide ou déjà pris
          if (bad) return;
          s.name = name;
        }
        espStore();
      });
      box.addEventListener("click", (e) => {
        const s = of(e), b = e.target.closest("button"), r = b?.closest(".esp-row");
        if (!s || !b) return;
        if (b.dataset.act === "update") espUpdate(s.id);
        else if (b.dataset.act === "icon") { const open = r.querySelector(".esp-icons"); box.querySelectorAll(".esp-icons").forEach((x) => x.remove()); if (!open) r.insertAdjacentHTML("beforeend", espIconPick(s.icon)); }
        else if (b.dataset.iconName) { s.icon = b.dataset.iconName; r.querySelector(".esp-ic").innerHTML = svg(s.icon); r.querySelector(".esp-icons").remove(); espStore(); }
      });
      draw();
    },
    actions: [{ label: "Fermer", kind: "primary", value: false, primary: true }],
  });
}

/* ---------- bouton, menu, palette ---------- */
function espMenu(at) {
  const cur = espGet(esp.cur);
  openMenu([
    { head: "Espaces de travail" },
    ...esp.list.map((s) => ({ label: s.name, icon: s.icon, check: s === cur, key: s === cur ? "✓" : "", fn: () => espUse(s.id) })),
    null,
    { label: "Enregistrer la disposition actuelle…", icon: "plus", fn: espSaveNew },
    ...(cur ? [{ label: `Mettre à jour « ${cur.name} »`, icon: "refresh", fn: () => espUpdate(cur.id) }] : []),
    ...(esp.list.length ? [{ label: "Gérer les espaces…", icon: "sliders", fn: espManage }] : []),
  ], at);
}
const espBtn = document.createElement("button");
espBtn.type = "button";
espBtn.className = "icon-btn";
espBtn.id = "btnSpaces";
espBtn.innerHTML = svg("spaces");
espBtn.setAttribute("aria-haspopup", "menu");
espBtn.addEventListener("click", () => { if (menuEl && menuAnchor === espBtn) closeMenu(); else espMenu(espBtn); });
$("btnConfirm").before(espBtn);
PERSO_BAR_NAMES["#btnSpaces"] = "Espaces de travail";

BUILTIN_COMMANDS.push(["espace-suivant", "Espace de travail suivant (Ctrl+F6)", espNext], ["espace-enregistrer", "Espaces de travail : enregistrer la disposition actuelle…", espSaveNew], ["espaces", "Espaces de travail : gérer…", espManage]);
SHORTCUTS.push(["Ctrl + F6", "Espace de travail suivant"]);
GS_SETTINGS.push(["look", "Espaces de travail", "disposition écriture code cours enregistrer changer bureau"]);
/** Une commande par espace (palette, recherche, raccourci au choix) et la bulle du bouton. */
function espRefresh() {
  for (let i = BUILTIN_COMMANDS.length - 1; i >= 0; i--) if (BUILTIN_COMMANDS[i][0].startsWith("espace:")) BUILTIN_COMMANDS.splice(i, 1);
  BUILTIN_COMMANDS.push(...esp.list.map((s) => ["espace:" + s.id, `Espace de travail : ${s.name.replace(/[()]/g, " ")}`, () => espUse(s.id)]));
  const cur = espGet(esp.cur);
  espBtn.dataset.tip = `Espaces de travail${cur ? ` : ${cur.name}` : ""}\nChanger de disposition en un clic (Ctrl+F6 : suivant)`;
  espBtn.setAttribute("aria-label", "Espaces de travail");
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "F6" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat && !document.querySelector(".tour, .backdrop")) espNext();
}, true);

/* ---------- Paramètres › Apparence › Disposition ---------- */
const espBaseSettings = renderLayoutSettings;
renderLayoutSettings = function (box) {
  espBaseSettings(box);
  if (!box) return;
  const row = document.createElement("div");
  row.className = "s-row";
  row.innerHTML = `<div><b>Espaces de travail</b><small>Enregistre plusieurs dispositions (Écriture, Code, Cours…) et passe de l'une à l'autre avec le bouton de la barre du haut ou Ctrl+F6.</small></div>
    <div class="esp-btns"><button class="btn" data-a="new">${svg("plus")}<span>Enregistrer celle-ci…</span></button><button class="btn" data-a="all"><span>Gérer…</span></button></div>`;
  row.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    settingsPanel?.close?.();
    setTimeout(b.dataset.a === "new" ? espSaveNew : espManage, 260);
  });
  (box.querySelector("#sLayReset")?.closest(".s-row") || box.lastElementChild).before(row);
};

/* ---------- exporter / importer mes réglages (perso.js) ---------- */
/** Sans contenu (notes, dossier) ni zones à part : rien de propre à cet ordinateur. */
const espExport = () => esp.list.map(({ data, lay: { float, ...l }, ...s }) => ({ ...s, lay: l }));
/** Espaces d'un fichier de réglages, vérifiés. */
function espRead(v, bad) {
  if (!Array.isArray(v)) { bad.push("espaces"); return null; }
  const l = espList(v.map((s) => ({ ...layObj(s), data: null, lay: { ...layObj(layObj(s).lay), float: {} } })));
  if (l.length < v.length) bad.push("espaces");
  return l;
}
/** Même nom : seulement la disposition change ; sinon l'espace est ajouté. */
function espImport(l) {
  for (const s of l) {
    const old = esp.list.find((x) => fold(x.name) === fold(s.name));
    if (old) Object.assign(old, { icon: s.icon, lay: s.lay, panel: s.panel, con: s.con, proj: s.proj });
    else if (esp.list.length < ESP_MAX) esp.list.push(espGet(s.id) ? { ...s, id: espId() } : s);
  }
  espStore();
}
const espAll = () => JSON.stringify({ list: esp.list, cur: esp.cur });
function espBack(text) { const v = JSON.parse(text); esp.list = espList(v.list); esp.cur = v.cur; espStore(); }

espRefresh();
