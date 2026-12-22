"use strict";

/* ================== Sauvegardes automatiques ==================
   Désactivées par défaut. Paramètres › Fichiers (`renderBackup(box)`) : dossier (disque, NAS,
   dossier cloud), fréquence, nombre gardé, projets, « Sauvegarder maintenant » avec progression.
   Tout le travail est fait par sauvegarde.rs dans un fil à part ; l'interface appelle seulement
   `backup_tick` de temps en temps (au démarrage, puis toutes les 10 minutes) et reçoit
   `backup-progress` / `backup-done`. « Restaurer une sauvegarde » : `openRestore()`. */

Object.assign(ICONS, {
  archive: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"/>',
});

const bk = { config: null, running: null, box: null, onProgress: null, onDone: null, told: false, saving: Promise.resolve() };
const bkTz = () => new Date().getTimezoneOffset();
const bkName = (p) => String(p).replace(/[\\/]+$/, "").split(/[\\/]/).pop() || p;
const bkPlural = (n, one, many) => `${Number(n).toLocaleString("fr-FR")} ${n > 1 ? many : one}`;
function bkSize(bytes) {
  const u = ["o", "Ko", "Mo", "Go", "To"];
  let i = 0, v = bytes || 0;
  while (v >= 1000 && i < u.length - 1) { v /= 1024; i++; }
  return `${i && v < 10 ? v.toFixed(1).replace(".", ",") : Math.round(v)} ${u[i]}`;
}
/** « aujourd'hui à 14:05 », « hier à 9:00 », « mardi 1 décembre 2026 à 9:00 ». */
function bkDate(ms) {
  const d = new Date(ms), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const n = Math.round((day(new Date()) - day(d)) / 86400000);
  const h = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(d);
  const date = n === 0 ? "aujourd'hui" : n === 1 ? "hier" : new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);
  return `${date} à ${h}`;
}

/* ---------- progression ---------- */
const BK_PHASES = {
  scan: "Recherche des fichiers…", copy: "Copie", verify: "Vérification", clean: "Ménage des anciennes sauvegardes…",
  safety: "Sauvegarde de l'état actuel…", projects: "Restauration des projets", notes: "Restauration des notes…",
};
const bkProgressHtml = `<div class="bk-prog"><div class="bk-prog-top"><b></b><small></small><button class="btn ghost bk-stop">Annuler</button></div><div class="bk-bar"><i></i></div></div>`;
function bkFillProgress(box, p) {
  const el = box && box.querySelector(".bk-prog");
  if (!el || !p) return;
  const pct = p.total ? Math.min(100, Math.floor((p.done / p.total) * 100)) : null;
  el.querySelector("b").textContent = (BK_PHASES[p.phase] || "En cours…") + (pct !== null ? ` : ${pct} %` : "");
  el.querySelector("small").textContent = p.phase === "scan" && p.files ? bkPlural(p.files, "fichier", "fichiers") : p.name || "";
  const bar = el.querySelector(".bk-bar");
  bar.classList.toggle("wait", pct === null);
  bar.firstElementChild.style.width = pct === null ? "" : pct + "%";
}
function bkBindStop(box) {
  const b = box.querySelector(".bk-stop");
  b.addEventListener("click", () => { b.disabled = true; b.textContent = "Arrêt…"; invoke("backup_cancel"); });
}

listen("backup-progress", (e) => {
  if (bk.onProgress) { bk.onProgress(e.payload); return; }
  const first = !bk.running;
  bk.running = e.payload;
  if (first) bkRender(); else bkFillProgress(bk.box, e.payload);
});
listen("backup-done", async (e) => {
  const { manual, done, error } = e.payload;
  bk.running = null;
  await bkLoad();
  bkRender();
  const cancelled = error === "Annulé";
  if (done) {
    if (manual) {
      const n = done.warnings.length;
      toast(`Sauvegarde terminée et vérifiée (${bkSize(done.bytes)}).` + (n ? ` ${bkPlural(n, "élément laissé", "éléments laissés")} de côté : voir Paramètres › Fichiers.` : ""), n ? "info" : "ok",
        { label: "Voir", fn: () => invoke("show_in_folder", { path: done.file }).catch((x) => toast(String(x), "error")) });
    }
  } else if (manual) {
    toast(cancelled ? "Sauvegarde annulée." : error, cancelled ? "info" : "error");
  } else if (!cancelled && !bk.told) {
    // sauvegarde automatique : une seule fois par lancement, Notes réessaie toute seule
    bk.told = true;
    toast(`Pas de sauvegarde automatique pour l'instant. ${error} Notes réessaiera toute seule.`, "info", { label: "Réglages", fn: () => openSettings("files") });
  }
});

async function bkLoad() {
  const s = await invoke("backup_status").catch(() => null);
  if (!s) return false;
  bk.config = s.config;
  bk.running = s.running;
  return true;
}
/** Change des réglages (l'un après l'autre, pour ne rien perdre). */
function bkSet(patch) {
  bk.saving = bk.saving.then(async () => {
    const { enabled, dir, freq, keep, projects, skip, maxMb } = { ...bk.config, ...patch };
    try { bk.config = await invoke("backup_set", { choices: { enabled, dir, freq, keep, projects, skip, maxMb } }); return true; }
    catch (e) { toast(String(e), "error"); return false; }
  });
  return bk.saving;
}
async function bkNow() {
  if (typeof flush === "function") await flush();
  if (!bk.config && !(await bkLoad())) return;
  if (!bk.config.dir) { openSettings("files"); toast("Choisis d'abord le dossier des sauvegardes.", "info"); return; }
  try {
    await invoke("backup_now", { tz: bkTz() });
    if (!bk.running) { bk.running = { phase: "scan", done: 0, total: 0, files: 0, name: "" }; bkRender(); }
    if (!bk.box || !bk.box.isConnected) toast("Sauvegarde en cours… Tu peux continuer à travailler.", "info");
  } catch (e) { toast(String(e), "error"); }
}

/* ---------- Paramètres › Fichiers ---------- */
async function renderBackup(box) {
  bk.box = box;
  box.classList.add("backup");
  if (!(await bkLoad())) { box.innerHTML = ""; return; }
  bkRender();
}

function bkState(c) {
  if (bk.running) return bkProgressHtml;
  const parts = [];
  if (c.lastOk) {
    parts.push(`<div class="bk-last ok">${svg("check")}<div><b>Dernière sauvegarde : ${esc(bkDate(c.lastOk))}</b>
      <small>${esc([bkPlural(c.lastNotes, "note", "notes"), c.lastFiles ? bkPlural(c.lastFiles, "fichier", "fichiers") : "", bkSize(c.lastBytes)].filter(Boolean).join(" · "))}</small></div>
      <button class="btn ghost bk-show">Voir le fichier</button></div>`);
  } else if (c.dir) parts.push(`<div class="bk-last">${svg("info")}<div><b>Aucune sauvegarde pour l'instant</b></div></div>`);
  if (c.lastError && c.lastError !== "Annulé") {
    parts.push(`<div class="bk-last bad">${svg("alert")}<div><b>Le dernier essai n'a pas marché${c.lastTry ? ` (${esc(bkDate(c.lastTry))})` : ""}</b><small>${esc(c.lastError)}${c.enabled ? " Notes réessaiera toute seule." : ""}</small></div></div>`);
  }
  if (c.lastWarnings.length) {
    parts.push(`<details class="bk-more"><summary>${c.lastWarnings.length > 1 ? c.lastWarnings.length + " éléments laissés" : "1 élément laissé"} de côté</summary><ul>${c.lastWarnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></details>`);
  }
  return parts.join("");
}

function bkRender() {
  const box = bk.box, c = bk.config;
  if (!box || !c) return;
  // le menu ouvert reste ouvert quand la sauvegarde se termine
  const open = !!box.querySelector(".bk-adv[open]"), focus = box.contains(document.activeElement) && document.activeElement.dataset.f;
  const known = [...new Map([...(state.settings.projects || []), ...c.projects].map((p) => [normPath(p), p])).values()];
  const on = (p) => c.projects.some((q) => normPath(q) === normPath(p));
  const opt = (v, cur, label) => `<option value="${v}"${+v === +cur ? " selected" : ""}>${label}</option>`;
  const withCur = (list, cur) => (list.includes(cur) ? list : [...list, cur].sort((a, b) => a - b));
  box.innerHTML = `
    <h4>${svg("archive")}Sauvegardes</h4>
    <div class="s-row"><div><b>Sauvegardes automatiques</b><small>Une copie datée (.zip) de toutes tes notes et des projets choisis, faite en arrière-plan. En retard ? Elle se fait au prochain lancement.</small></div>
      <button class="switch${c.enabled ? " on" : ""}" role="switch" aria-checked="${c.enabled}" aria-label="Sauvegardes automatiques" data-f="on"><span class="knob"></span></button></div>
    <div class="bk-now">
    <div class="bk-state" aria-live="polite">${bkState(c)}</div>
    <div class="bk-actions">
      ${c.dir ? `<button class="btn primary" data-f="now"${bk.running ? " disabled" : ""}>${svg("archive")}<span>Sauvegarder maintenant</span></button>` : ""}
      <button class="btn" data-f="restore"${bk.running ? " disabled" : ""}>${svg("refresh")}<span>Restaurer une sauvegarde…</span></button></div>
    </div>
    <div class="s-row col"><div><b>Dossier des sauvegardes</b><small>De préférence ailleurs que sur ce disque : clé USB, NAS, dossier OneDrive ou Google Drive…</small></div>
      <div class="path-row"><span class="path${c.dir ? "" : " none"}" data-tip="${esc(c.dir)}">${esc(c.dir || "Pas encore choisi")}</span>
        <button class="btn" data-f="dir">${svg("folderOpen")}<span>${c.dir ? "Changer…" : "Choisir…"}</span></button></div>
      <div class="bk-places"></div></div>
    ${c.dir ? `
    <div class="s-row"><div><b>Fréquence des sauvegardes</b></div>
      <div class="seg" data-f="freq"><button data-v="day" class="${c.freq === "week" ? "" : "on"}">Chaque jour</button><button data-v="week" class="${c.freq === "week" ? "on" : ""}">Chaque semaine</button></div></div>
    <div class="s-row"><div><b>Sauvegardes gardées</b><small>Les plus anciennes faites par cet ordinateur sont supprimées, jamais un autre fichier.</small></div>
      <div class="select boxed"><select data-f="keep" aria-label="Sauvegardes gardées">${withCur([3, 5, 10, 20, 30, 60], c.keep).map((v) => opt(v, c.keep, v)).join("")}</select>${svg("chevron")}</div></div>
    <div class="s-row col"><div><b>Projets sauvegardés</b><small>${known.length ? "Coche les projets à copier avec tes notes." : "Aucun projet ouvert récemment."}</small></div>
      <div class="bk-projects">${known.map((p, i) => `<label class="bk-proj" data-tip="${esc(p)}"><input type="checkbox" data-i="${i}"${on(p) ? " checked" : ""}><span><b>${esc(bkName(p))}</b><small>${esc(p)}</small></span></label>`).join("")}
        <button class="btn ghost" data-f="add">${svg("plus")}<span>Ajouter un dossier…</span></button></div></div>
    <details class="bk-adv"${open ? " open" : ""}><summary>Réglages avancés</summary>
      <div class="s-row"><div><b>Taille maximale d'un fichier</b><small>Dans les projets, les fichiers plus gros sont laissés de côté et signalés.</small></div>
        <div class="select boxed"><select data-f="max" aria-label="Taille maximale d'un fichier">${withCur([50, 200, 1000, 0], c.maxMb).map((v) => opt(v, c.maxMb, v ? (v >= 1000 ? v / 1000 + " Go" : v + " Mo") : "Pas de limite")).join("")}</select>${svg("chevron")}</div></div>
      <div class="s-row col"><div><b>Dossiers sautés</b><small>Noms séparés par des virgules. « bin », « build », « target »… ne sont sautés que dans un projet de code.</small></div>
        <div class="path-row"><input class="input" type="text" spellcheck="false" data-f="skip" aria-label="Dossiers sautés" value="${esc(c.skip.join(", "))}"></div></div>
    </details>` : ""}
    <div class="s-info">${svg("info")}<div>Une note verrouillée reste chiffrée dans la sauvegarde ; une copie faite <b>avant</b> son verrouillage, elle, reste lisible. Le reste du .zip n'est pas chiffré.
      La clé API de l'extension Claude, les jetons et les mots de passe des extensions ne sont pas sauvegardés : garde-les ailleurs.</div></div>`;

  const f = (k) => box.querySelector(`[data-f="${k}"]`);
  if (bk.running) { bkFillProgress(box, bk.running); bkBindStop(box); }
  if (focus && f(focus)) f(focus).focus();
  const change = async (patch) => { await bkSet(patch); bkRender(); };
  f("on").addEventListener("click", async () => {
    if (!c.enabled && !c.dir) { await pickDir(true); return; }
    await change({ enabled: !c.enabled });
    if (bk.config.enabled) bkTick();
  });
  const useDir = async (dir, enable) => {
    // première fois : tous les projets récents sont cochés
    const projects = !c.dir && !c.projects.length ? [...(state.settings.projects || [])] : c.projects;
    if (!(await bkSet({ dir, projects, enabled: enable || c.enabled }))) return;
    bkRender();
    if (bk.config.enabled) bkTick();
  };
  const pickDir = async (enable) => {
    const dir = await invoke("pick_folder", { title: "Choisis le dossier des sauvegardes", start: c.dir || null }).catch((e) => { toast(String(e), "error"); return null; });
    if (dir) await useDir(dir, enable);
  };
  f("dir").addEventListener("click", () => pickDir(false));
  if (!c.dir) bkPlaces(box, useDir);
  f("restore").addEventListener("click", () => { settingsPanel?.close?.(); setTimeout(openRestore, 250); });
  box.querySelector(".bk-show")?.addEventListener("click", () => invoke("show_in_folder", { path: c.lastFile }).catch((e) => toast(String(e), "error")));
  if (!c.dir) return;
  f("now").addEventListener("click", bkNow);
  f("freq").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) change({ freq: b.dataset.v }); });
  f("keep").addEventListener("change", () => change({ keep: +f("keep").value }));
  f("max").addEventListener("change", () => change({ maxMb: +f("max").value }));
  f("skip").addEventListener("change", () => change({ skip: f("skip").value.split(",") }));
  box.querySelectorAll(".bk-proj input").forEach((i) => i.addEventListener("change", () => {
    const p = known[+i.dataset.i];
    bkSet({ projects: i.checked ? [...bk.config.projects, p] : bk.config.projects.filter((q) => normPath(q) !== normPath(p)) });
  }));
  f("add").addEventListener("click", async () => {
    const dir = await invoke("pick_folder", { title: "Choisis un dossier à sauvegarder", start: null }).catch(() => null);
    if (dir && !bk.config.projects.some((q) => normPath(q) === normPath(dir))) change({ projects: [...bk.config.projects, dir] });
  });
}

/** Dossiers cloud et NAS trouvés, proposés tant qu'aucun dossier n'est choisi. */
async function bkPlaces(box, use) {
  const places = await invoke("cloud_places").catch(() => []);
  const host = box.querySelector(".bk-places");
  if (!host || !places.length) return;
  for (const p of places.slice(0, 6)) {
    const b = document.createElement("button");
    b.className = "chip bk-place";
    b.innerHTML = `${svg(["nas", "synology", "ugreen"].includes(p.kind) ? "server" : "cloud")}<span></span>`;
    b.querySelector("span").textContent = p.name;
    b.dataset.tip = `Choisir un dossier dans ${p.path}`;
    b.addEventListener("click", async () => {
      const dir = await invoke("pick_folder", { title: "Choisis le dossier des sauvegardes", start: p.path }).catch((e) => { toast(String(e), "error"); return null; });
      if (dir) use(dir, false);
    });
    host.appendChild(b);
  }
}

/* ---------- restaurer ---------- */

/** Fenêtre « Restaurer une sauvegarde » : liste → aperçu → restauration. */
async function openRestore() {
  if (typeof flush === "function") await flush();
  hideTip();
  if (!bk.config) await bkLoad();
  let busy = false, dlg = null;
  const body = () => dlg.querySelector(".bk-r");
  /** Le bouton « Restaurer » n'est là que pendant l'aperçu. */
  const noGo = () => dlg.querySelector(".bk-go")?.remove();
  const quit = () => { busy = false; dlg.querySelector(".d-actions .btn").click(); };

  const list = async (dir) => {
    noGo();
    body().innerHTML = `<div class="cl-loading muted">${svg("refresh")}<span>Recherche des sauvegardes…</span></div>`;
    let found = [], error = "";
    try { found = await invoke("backup_list", { dir: dir || null }); } catch (e) { error = String(e); }
    if (!dlg.isConnected) return;
    const where = dir || (bk.config && bk.config.dir) || "";
    body().innerHTML = `
      ${where ? `<p class="bk-where muted">Dans <b>${esc(where)}</b></p>` : ""}
      ${error ? `<div class="bk-last bad">${svg("alert")}<div><b>${esc(error)}</b><small>Branche le disque ou allume le NAS, puis réessaie.</small></div></div>` : ""}
      ${found.length ? `<div class="bk-list">${found.map((b, i) => `<button class="bk-item" data-i="${i}">${svg("archive")}<span><b>${esc(bkDate(b.date))}</b>
        <small>${esc([bkPlural(b.notes, "note", "notes"), b.projects.length ? b.projects.join(", ") : "", bkSize(b.bytes)].filter(Boolean).join(" · "))}</small></span>
        ${b.safety ? `<em>Avant une restauration</em>` : b.other ? `<em>Autre ordinateur</em>` : ""}</button>`).join("")}</div>`
        : error ? "" : `<p class="bk-none muted">Aucune sauvegarde de Notes trouvée${where ? " dans ce dossier" : ""}.</p>`}
      <div class="bk-foot"><button class="btn" data-a="dir">${svg("folderOpen")}<span>Chercher dans un autre dossier…</span></button>${error ? `<button class="btn ghost" data-a="again">Réessayer</button>` : ""}</div>`;
    body().querySelectorAll(".bk-item").forEach((b) => b.addEventListener("click", () => show(found[+b.dataset.i], dir)));
    body().querySelector('[data-a="dir"]').addEventListener("click", async () => {
      const d = await invoke("pick_folder", { title: "Choisis le dossier qui contient les sauvegardes", start: where || null }).catch(() => null);
      if (d) list(d);
    });
    body().querySelector('[data-a="again"]')?.addEventListener("click", () => list(dir));
    (body().querySelector(".bk-item") || body().querySelector(".btn")).focus();
  };

  const names = (v) => `<ul>${v.slice(0, 200).map((n) => `<li>${n.sealed ? svg("lock") : ""}${esc(n.title || "Sans titre")}<small>${esc(relTime(n.updated))}</small></li>`).join("")}${v.length > 200 ? `<li>… et ${v.length - 200} autres</li>` : ""}</ul>`;
  const show = async (b, dir) => {
    noGo();
    body().innerHTML = `<div class="cl-loading muted">${svg("refresh")}<span>Lecture de la sauvegarde…</span></div>`;
    let p;
    try { p = await invoke("backup_preview", { path: b.path }); } catch (e) { if (dlg.isConnected) { toast(String(e), "error"); list(dir); } return; }
    if (!dlg.isConnected) return;
    const mine = state.notes.length;
    body().innerHTML = `
      <button class="btn ghost bk-back">${svg("chevron")}<span>Toutes les sauvegardes</span></button>
      <div class="bk-head"><b>Sauvegarde : ${esc(bkDate(p.date))}</b><small>${esc([bkPlural(p.notes, "note", "notes"), p.trash ? `${p.trash} dans la corbeille` : "", bkSize(p.bytes), "Notes " + p.app].filter(Boolean).join(" · "))}</small></div>
      <div class="bk-sec">Notes</div>
      <label class="bk-opt"><input type="radio" name="bkNotes" value="add"${p.missing.length || p.changed.length ? " checked" : ""}><span><b>Ajouter ce qui manque</b>
        <small>${p.missing.length ? `${bkPlural(p.missing.length, "note qui n'est plus", "notes qui ne sont plus")} dans Notes.` : "Aucune note ne manque."} Rien n'est écrasé.</small></span></label>
      ${p.missing.length ? `<details class="bk-more in"><summary>Voir ${p.missing.length > 1 ? "les notes" : "la note"}</summary>${names(p.missing)}</details>` : ""}
      ${p.changed.length ? `<label class="bk-opt sub"><input type="checkbox" name="bkCopies"${p.missing.length ? "" : " checked"}><span><b>Remettre aussi l'ancienne version des notes modifiées depuis</b><small>${bkPlural(p.changed.length, "note", "notes")}, ajoutée${p.changed.length > 1 ? "s" : ""} à côté en copie datée.</small></span></label>
        <details class="bk-more in"><summary>Voir ${p.changed.length > 1 ? "les notes" : "la note"}</summary>${names(p.changed)}</details>` : ""}
      <label class="bk-opt"><input type="radio" name="bkNotes" value="replace"><span><b>Tout remplacer</b><small>Notes, corbeille et réglages reviennent comme dans la sauvegarde. Les fichiers (.txt, .md…) déjà sur l'ordinateur ne sont pas touchés.</small></span></label>
      <label class="bk-opt sub bk-sure" hidden><input type="checkbox" name="bkSure"><span><b>Oui, remplacer ${mine > 1 ? `mes ${mine} notes actuelles` : mine ? "ma note actuelle" : "tout"}</b><small>L'état actuel est d'abord sauvegardé : tu pourras y revenir.</small></span></label>
      <label class="bk-opt"><input type="radio" name="bkNotes" value="none"${p.missing.length || p.changed.length ? "" : " checked"}><span><b>Ne pas toucher aux notes</b></span></label>
      ${p.projects.length ? `<div class="bk-sec">Projets</div>${p.projects.map((q, i) => `<label class="bk-opt"><input type="checkbox" name="bkProj" data-i="${i}"${q.exists ? "" : " checked"}><span><b>${esc(q.name)}</b><small>${esc(`${bkPlural(q.files, "fichier", "fichiers")} · ${bkSize(q.bytes)} · ${q.exists ? "toujours sur l'ordinateur" : "dossier d'origine introuvable"}`)}</small></span></label>`).join("")}
        <div class="bk-parent muted">Dans un nouveau dossier, rangé dans <b>Documents › Projets Notes</b> <button class="btn ghost" data-a="parent">Changer…</button></div>` : ""}
      ${p.warnings.length ? `<details class="bk-more"><summary>Ce qui n'est pas dans cette sauvegarde (${p.warnings.length})</summary><ul>${p.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></details>` : ""}
`;
    const go = document.createElement("button");
    dlg.querySelector(".d-actions").appendChild(go);
    const q = (s) => body().querySelector(s), all = (s) => [...body().querySelectorAll(s)];
    let parent = null;
    const mode = () => q('[name="bkNotes"]:checked').value;
    const sync = () => {
      const m = mode(), copies = q('[name="bkCopies"]');
      q(".bk-sure").hidden = m !== "replace";
      if (copies) { copies.disabled = m !== "add"; copies.closest("label").classList.toggle("off", m !== "add"); }
      const nothing = all('[name="bkProj"]:checked').length === 0 && (m === "none" || (m === "add" && !p.missing.length && !(copies && copies.checked)));
      go.disabled = nothing || (m === "replace" && !q('[name="bkSure"]').checked);
      go.className = "btn bk-go " + (m === "replace" ? "danger-solid" : "primary");
      go.textContent = m === "replace" ? "Tout remplacer" : "Restaurer";
    };
    body().onchange = sync;
    sync();
    q(".bk-back").addEventListener("click", () => list(dir));
    q('[data-a="parent"]')?.addEventListener("click", async () => {
      const d = await invoke("pick_folder", { title: "Où ranger les projets restaurés ?", start: null }).catch(() => null);
      if (d) { parent = d; q(".bk-parent b").textContent = d; }
    });
    go.addEventListener("click", () => run({
      path: p.path, notes: mode(), copies: !!(q('[name="bkCopies"]') || {}).checked && mode() === "add",
      projects: all('[name="bkProj"]:checked').map((x) => p.projects[+x.dataset.i].dir), parent,
    }, () => show(b, dir)));
  };

  const run = async (request, again) => {
    busy = true;
    noGo();
    body().onchange = null;
    body().innerHTML = bkProgressHtml;
    bkFillProgress(body(), { phase: request.notes === "replace" ? "safety" : "projects", total: 0 });
    bkBindStop(body());
    bk.onProgress = (p) => bkFillProgress(body(), p);
    let r;
    try {
      if (typeof flush === "function") await flush();
      r = await invoke("backup_restore", { request, tz: bkTz() });
    } catch (e) {
      const cancelled = String(e) === "Annulé";
      toast(cancelled ? "Restauration annulée : rien n'a changé." : String(e), cancelled ? "info" : "error");
      busy = false;
      again();
      return;
    } finally { bk.onProgress = null; }
    if (r.replaced) {
      // tout a changé (notes, réglages, projets) : l'interface repart de zéro
      sessionStorage.setItem("notes.restauration", JSON.stringify({ added: r.added, warnings: r.warnings }));
      location.reload();
      return;
    }
    busy = false;
    const n = r.added + r.copies;
    if (r.notes.length) { state.notes.unshift(...r.notes); renderList(); }
    body().innerHTML = `<div class="bk-last ok">${svg("check")}<div><b>${n || !r.projects.length ? esc(`${bkPlural(n, "note ajoutée", "notes ajoutées")}.`) : "C'est restauré."}</b>
        ${r.projects.length ? `<small>${r.projects.length > 1 ? "Projets restaurés dans de nouveaux dossiers." : "Projet restauré dans un nouveau dossier."}</small>` : ""}</div></div>
      ${r.projects.map((p, i) => `<div class="bk-done"><span class="path" data-tip="${esc(p)}">${esc(p)}</span><button class="btn" data-i="${i}">Ouvrir le projet</button></div>`).join("")}
      ${r.warnings.length ? `<details class="bk-more" open><summary>À vérifier</summary><ul>${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></details>` : ""}`;
    body().querySelectorAll(".bk-done .btn").forEach((b) => b.addEventListener("click", () => { quit(); openProject(r.projects[+b.dataset.i]); }));
  };

  await modal({
    className: "backup-dialog",
    html: `<h3>${svg("archive")}<span>Restaurer une sauvegarde</span></h3><div class="bk-r"></div>`,
    // (Entrée sur un bouton de `.bk-r` ne ferme pas la fenêtre : voir `modal`)
    build: (d) => {
      dlg = d;
      setTimeout(() => list(null), 0);
    },
    validate: () => { if (busy) toast("Restauration en cours : clique sur « Annuler » pour l'arrêter.", "info"); return !busy; },
    actions: [{ label: "Fermer", kind: "ghost", value: false }],
  });
}

/* ---------- en arrière-plan ---------- */
function bkTick() { invoke("backup_tick", { tz: bkTz() }).catch(() => {}); }
setTimeout(bkTick, 40000);
setInterval(bkTick, 600000);
// message après « Tout remplacer » (la page a été rechargée)
setTimeout(() => {
  try {
    const r = JSON.parse(sessionStorage.getItem("notes.restauration") || "null");
    if (!r) return;
    sessionStorage.removeItem("notes.restauration");
    toast(`Sauvegarde restaurée : ${bkPlural(r.added, "note", "notes")}. L'état d'avant est gardé dans « Restaurer une sauvegarde ».`, "ok");
    r.warnings.forEach((w) => toast(w, "error"));
  } catch { /* ignoré */ }
}, 900);

if (typeof BUILTIN_COMMANDS !== "undefined") BUILTIN_COMMANDS.push(
  ["sauvegarder", "Sauvegarder maintenant (copie .zip)", () => bkNow()],
  ["restaurer-sauvegarde", "Restaurer une sauvegarde…", () => openRestore()],
);
if (typeof GS_SETTINGS !== "undefined") GS_SETTINGS.push(
  ["files", "Sauvegardes automatiques", "backup copie zip restaurer sécurité nas"],
  ["files", "Dossier des sauvegardes", "backup copie zip nas cloud clé usb"],
  ["files", "Projets sauvegardés", "backup copie zip"],
);
