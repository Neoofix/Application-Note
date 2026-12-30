/* Notes — notes verrouillées par un mot de passe (chargé avant cloud.js).
 *
 * Le chiffrement se fait dans Notes (Rust, chiffre.rs : Argon2id + AES-256-GCM) : l'interface
 * envoie le mot de passe une fois, ne reçoit jamais la clé, et une note fermée n'a ici que son
 * titre (`blocks` vide). Une note ouverte (`unlocked`) a son contenu en mémoire seulement ;
 * Notes la referme après `lockMinutes` minutes sans s'en servir et quand la fenêtre se ferme
 * (évènement « note-relocked »). La carte et la recherche ne montrent jamais son contenu.
 */

ICONS.lock = '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>';
ICONS.unlock = '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7"/>';

const isSealed = (n) => !!(n && n.sealed);
const isLockedNote = (n) => isSealed(n) && !n.unlocked;

/** Force d'un mot de passe : 0 (très faible) à 4 (très fort), d'après la longueur et la variété. */
function passwordStrength(pw) {
  const n = [...pw].length;
  const kinds = [/\p{Ll}/u, /\p{Lu}/u, /\d/, /[^\p{L}\d]/u].filter((r) => r.test(pw)).length;
  if (n < 6) return 0;
  if (n < 8) return 1;
  if (n < 12) return kinds <= 2 ? 1 : 2;
  if (n < 16) return kinds <= 1 ? 2 : 3;
  return kinds <= 1 ? 3 : 4;
}
const STRENGTH = ["Très faible", "Faible", "Moyen", "Fort", "Très fort"];

/* ================== Panneau d'une note fermée ================== */
const lockPanel = document.createElement("div");
lockPanel.className = "lock-panel";
lockPanel.id = "lockPanel";
lockPanel.hidden = true;
lockPanel.innerHTML = `
  <div class="lp-ic">${svg("lock")}</div>
  <h3>Note verrouillée</h3>
  <p>Son contenu est chiffré. Entre le mot de passe pour l'ouvrir.</p>
  <form class="lp-form">
    <input type="password" class="lp-pw" placeholder="Mot de passe" autocomplete="off" spellcheck="false" aria-label="Mot de passe de la note">
    <button class="btn primary lp-go" type="submit">${svg("unlock")}<span>Ouvrir</span></button>
  </form>
  <div class="lp-err" role="alert"></div>
  <small class="lp-help"></small>`;
const sealBar = document.createElement("div");
sealBar.className = "seal-bar";
sealBar.hidden = true;
sealBar.innerHTML = `${svg("unlock")}<span class="sb-text"></span><button class="db-btn ghost sb-close">Refermer</button>`;
el.title.insertAdjacentElement("afterend", sealBar);
el.sheet.querySelector("#meta").insertAdjacentElement("afterend", lockPanel);

function lockHelp() {
  const m = state.settings.lockMinutes || 5;
  return `Ouverte, elle se referme toute seule après ${m} minute${m > 1 ? "s" : ""} sans t'en servir et quand tu fermes Notes. Mot de passe oublié : il n'y a aucun moyen de le retrouver.`;
}

/** Affiche le panneau du mot de passe à la place de l'éditeur si la note est fermée. */
function applySeal(n) {
  const locked = isLockedNote(n);
  lockPanel.hidden = !locked;
  sealBar.hidden = !(isSealed(n) && n.unlocked);
  el.sheet.classList.toggle("sealed", locked);
  el.title.readOnly = locked;
  if (locked) {
    el.editor.hidden = true;
    el.codeHost.hidden = true;
    el.customHost.hidden = true;
    el.codeStatus.hidden = true;
    el.btnRun.hidden = true;
    el.toolbarWrap.classList.add("disabled");
    lockPanel.querySelector(".lp-err").textContent = "";
    lockPanel.querySelector(".lp-help").textContent = lockHelp();
    const pw = lockPanel.querySelector(".lp-pw");
    pw.value = "";
    requestAnimationFrame(() => { if (!lockPanel.hidden && !document.querySelector(".backdrop")) pw.focus(); });
  } else if (isSealed(n)) {
    sealBar.querySelector(".sb-text").textContent = "Note verrouillée, ouverte pour l'instant : rien n'est écrit en clair sur le disque.";
  }
}

const baseRenderNote = renderNote;
renderNote = function (n, animate) {
  baseRenderNote(n, animate);
  applySeal(n);
};

lockPanel.querySelector(".lp-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const n = active();
  const pw = lockPanel.querySelector(".lp-pw");
  const err = lockPanel.querySelector(".lp-err");
  if (!n || !pw.value) { pw.focus(); return; }
  const go = lockPanel.querySelector(".lp-go");
  go.disabled = true;
  err.textContent = "";
  try {
    const fresh = await invoke("open_sealed_note", { id: n.id, password: pw.value });
    pw.value = "";
    upsert(fresh);
    renderNote(fresh, false);
    updateCard(fresh.id);
    if (!isPlainNote(fresh)) el.editor.focus();
  } catch (x) {
    err.textContent = String(x);
    pw.select();
    lockPanel.querySelector(".lp-form").animate([{ transform: "translateX(-6px)" }, { transform: "translateX(6px)" }, { transform: "none" }], { duration: 220 });
  } finally { go.disabled = false; }
});
sealBar.querySelector(".sb-close").addEventListener("click", () => relockNote(state.activeId));

/** Une note verrouillée remplace sa version précédente : celle-ci ne garde rien de son contenu. */
const baseUpsert = upsert;
upsert = function (n) {
  const old = isSealed(n) && state.notes.find((x) => x.id === n.id);
  baseUpsert(n);
  if (old && old !== n) old.blocks = [];
};
/** Panneaux, tableau et filtre ne montrent plus rien d'une note verrouillée ou refermée. */
function sealForget() {
  if (el.codeHost.hidden) code.setText("", noteLang(active() || {})); // l'éditeur de code caché garderait le dernier texte
  if (typeof tagsForget === "function") tagsForget();
  if (typeof tasksForget === "function") tasksForget();
  if (typeof kanbanForget === "function") kanbanForget();
}
/** Note refermée (à la demande, après inactivité ou fenêtre fermée) : son contenu est oublié ici. */
function forgetSealed(id) {
  const n = state.notes.find((x) => x.id === id);
  if (!n || !isSealed(n)) return;
  n.blocks = [];
  n.unlocked = false;
  n.ext = null;
  updateCard(id);
  if (id === state.activeId && !el.sheet.hidden) {
    state.dirty = false;
    clearTimeout(state.timer);
    renderNote(n, false);
    // une fenêtre ouverte sur la note (aperçu de l'export, schéma agrandi…) la montrerait encore : comme Échap
    if (document.querySelector(".ex-dialog, .discord-dialog, .rd-zoom, .rd-formula")) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
  }
  sealForget();
}
async function relockNote(id) {
  if (id == null) return;
  if (id === state.activeId) await flush();
  try { (await invoke("close_sealed_note", { id })).forEach(forgetSealed); }
  catch (e) { toast(String(e), "error"); }
}
listen("note-relocked", (e) => forgetSealed(e.payload));
/** Referme toutes les notes verrouillées ouvertes (fenêtre fermée), après le dernier enregistrement. */
async function relockAll() {
  await flush({ editor: false });
  try { (await invoke("close_sealed_note", { id: null })).forEach(forgetSealed); } catch { /* ignoré */ }
}

// On lit ou on écrit dans une note ouverte : le reverrouillage automatique est repoussé.
let lastTouch = 0;
function touchSealed() {
  const n = active();
  if (!n || !n.unlocked || Date.now() - lastTouch < 30000) return;
  lastTouch = Date.now();
  invoke("touch_note", { id: n.id }).catch(() => {});
}
for (const ev of ["keydown", "pointerdown", "wheel"]) document.addEventListener(ev, touchSealed, { passive: true, capture: true });

/* ================== Verrouiller / retirer le verrou ================== */
async function lockNoteDialog(id = state.activeId) {
  const n = state.notes.find((x) => x.id === id);
  if (!n) return;
  if (isSealed(n)) { toast("Cette note est déjà verrouillée.", "info"); return; }
  if (officeKind(n) || n.readonly) { toast("Les documents Word, Excel, PowerPoint et ceux en lecture seule ne peuvent pas être verrouillés.", "info"); return; }
  if (id !== state.activeId) await selectNote(id, false);
  await flush();
  // ce que le verrou ne protège pas : dit avant, pas après
  const saved = await invoke("backup_status").then((s) => !!(s && s.config && s.config.lastOk), () => false);
  const limits = [
    "Son historique est effacé : tu ne pourras plus revenir à ses anciennes versions.",
    ...((state.notes.find((x) => x.id === id) || n).blocks.some((b) => b.kind === "img") ? ["<b>Ses images ne sont pas chiffrées</b> : elles restent lisibles dans leur dossier."] : []),
    ...((state.notes.find((x) => x.id === id) || n).blocks.some((b) => (b.runs || []).some((r) => /^wiki:.*\.(mp3|m4a|wav|ogg)$/i.test(r.link || ""))) ? ["<b>Ses enregistrements ne sont pas chiffrés</b> : on peut encore les écouter dans leur dossier."] : []),
    ...(saved ? ["Les sauvegardes déjà faites gardent la note telle qu'elle était, lisible."] : []),
  ];
  const res = await modal({
    className: "lock-dialog",
    html: `<div class="ld-head"><span class="ld-ic">${svg("lock")}</span><h3>Verrouiller la note</h3></div>
      <p class="lk-intro">Le contenu de « ${esc(n.title.trim() || "Sans titre")} » sera chiffré avec ce mot de passe (AES-256). Le titre reste visible.</p>
      <label class="field">Mot de passe<input type="password" class="lk-pw" autocomplete="new-password" spellcheck="false"></label>
      <div class="lk-meter" data-level="-1"><span></span><span></span><span></span><span></span><em class="lk-label">Choisis un mot de passe</em></div>
      <label class="field">Confirme le mot de passe<input type="password" class="lk-pw2" autocomplete="new-password" spellcheck="false"></label>
      <div class="lk-warn">${svg("alert")}<span><b>Mot de passe perdu = note perdue.</b> Notes ne le garde nulle part et ne peut pas le retrouver.${n.path ? " Le fichier devient « .notes-verrou » : le fichier en clair est supprimé." : ""}</span></div>
      ${limits.length ? `<div class="lk-warn lk-limits">${svg("info")}<span>${limits.join("<br>")}</span></div>` : ""}
      <div class="lk-err" role="alert"></div>`,
    focus: ".lk-pw",
    build(d) {
      const pw = d.querySelector(".lk-pw"), meter = d.querySelector(".lk-meter");
      pw.addEventListener("input", () => {
        const s = pw.value ? passwordStrength(pw.value) : -1;
        meter.dataset.level = s;
        meter.querySelector(".lk-label").textContent = s < 0 ? "Choisis un mot de passe" : `Force : ${STRENGTH[s].toLowerCase()}`;
      });
    },
    validate(d, v) {
      if (!v) return true;
      const pw = d.querySelector(".lk-pw").value, pw2 = d.querySelector(".lk-pw2").value;
      const err = d.querySelector(".lk-err");
      if ([...pw].length < 6) { err.textContent = "Au moins 6 caractères."; d.querySelector(".lk-pw").focus(); return false; }
      if (pw !== pw2) { err.textContent = "Les deux mots de passe ne sont pas pareils."; d.querySelector(".lk-pw2").focus(); return false; }
      return true;
    },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Verrouiller", kind: "primary", value: true, primary: true }],
  });
  const password = res.value ? res.dialog.querySelector(".lk-pw").value : "";
  res.dialog.querySelectorAll("input").forEach((i) => (i.value = ""));
  if (!password) return;
  setSave("saving");
  try {
    const out = await invoke("seal_note", { id, password });
    upsert(out.note);
    emitExt("lock", { id, title: out.note.title, path: out.note.path || null });
    ocrForget();
    forgetSealed(id); // affichage, caches et panneaux : plus rien du contenu
    setSave("saved");
    toast("Note verrouillée", "ok");
    if (out.warning) toast(out.warning, "error");
    if (out.note.path && typeof projectSaved === "function") projectSaved(out.note, true);
  } catch (e) { setSave("error"); toast(String(e), "error"); }
}

async function removeLockDialog(id = state.activeId) {
  const n = state.notes.find((x) => x.id === id);
  if (!isSealed(n)) return;
  if (id !== state.activeId) await selectNote(id, false);
  await flush();
  const res = await modal({
    className: "lock-dialog",
    html: `<div class="ld-head"><span class="ld-ic">${svg("unlock")}</span><h3>Retirer le verrou</h3></div>
      <p class="lk-intro">La note redevient lisible par tout le monde${n.path ? " : son fichier redevient un fichier texte normal" : ""}.</p>
      <label class="field">Mot de passe<input type="password" class="lk-pw" autocomplete="off" spellcheck="false"></label>
      <div class="lk-err" role="alert"></div>`,
    focus: ".lk-pw",
    validate(d, v) {
      if (v && !d.querySelector(".lk-pw").value) { d.querySelector(".lk-pw").focus(); return false; }
      return true;
    },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Retirer le verrou", kind: "primary", value: true, primary: true }],
  });
  const password = res.value ? res.dialog.querySelector(".lk-pw").value : "";
  res.dialog.querySelector(".lk-pw").value = "";
  if (!password) return;
  try {
    const fresh = await invoke("unseal_note", { id, password });
    upsert(fresh);
    if (id === state.activeId) renderNote(fresh, false);
    updateCard(id);
    toast("Verrou retiré", "ok");
    if (fresh.path && typeof projectSaved === "function") projectSaved(fresh, true);
  } catch (e) { toast(String(e), "error"); }
}

/* ================== Carte, menus, raccourcis ================== */
const baseDecorateCard = decorateCard;
decorateCard = function (li, n) {
  baseDecorateCard(li, n);
  li.classList.toggle("sealed", isSealed(n));
  if (isSealed(n)) li.querySelector(".c-prev").textContent = n.unlocked ? "Note verrouillée (ouverte)" : "Note verrouillée";
  const foot = li.querySelector(".c-foot");
  let ic = foot.querySelector(".c-lock");
  if (isSealed(n) && !ic) {
    ic = document.createElement("span");
    ic.className = "c-lock";
    ic.title = "Note verrouillée";
    foot.prepend(ic);
  } else if (!isSealed(n) && ic) { ic.remove(); ic = null; }
  if (ic) ic.innerHTML = svg(n.unlocked ? "unlock" : "lock");
};

function sealActions(n) {
  if (!isSealed(n)) return [{ icon: "lock", label: "Verrouiller avec un mot de passe…", key: "Ctrl+Alt+L", disabled: !!officeKind(n) || !!n.readonly, fn: () => lockNoteDialog(n.id) }];
  return [
    ...(n.unlocked ? [{ icon: "lock", label: "Refermer maintenant", key: "Ctrl+Alt+L", fn: () => relockNote(n.id) }] : []),
    { icon: "unlock", label: "Retirer le verrou…", fn: () => removeLockDialog(n.id) },
  ];
}
const baseNoteActions = noteActions;
noteActions = function (n, fromCard) {
  const list = baseNoteActions(n, fromCard);
  const i = list.findIndex((a) => a && a.label === "Dupliquer");
  list.splice(i < 0 ? list.length : i + 1, 0, ...sealActions(n));
  // note fermée : rien à exporter ni à imprimer
  if (isLockedNote(n)) for (const a of list) if (a && /^(Exporter|Imprimer)/.test(a.label)) a.disabled = true;
  return list;
};

document.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey || e.code !== "KeyL") return;
  if (document.querySelector(".backdrop")) return;
  const n = active();
  if (!n || el.sheet.hidden) return;
  e.preventDefault();
  if (!isSealed(n)) lockNoteDialog(n.id);
  else if (n.unlocked) relockNote(n.id);
  else lockPanel.querySelector(".lp-pw").focus();
});
SHORTCUTS.push(["Ctrl + Alt + L", "Verrouiller la note / la refermer"]);
