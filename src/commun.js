"use strict";
/* ================== Projet partagé : y travailler à deux, ou en recevoir une copie ==================
   Tout se passe côté Rust (src-tauri/src/commun.rs) : les fichiers, et les notes écrites en direct
   (ensemble.js s'en sert sans le savoir). Ici : dire ce qui est affiché (`commun_view`, un projet rejoint
   se connecte quand on l'ouvre), montrer qui est là (`.pj-team` sous le nom du projet, pastilles dans
   l'arbre), suivre les fichiers changés par les autres, et poser les questions. L'envoi et la réception du
   lien sont dans partage.js. `notes.commun` = { dossier: { who, ok } } : projets où quelqu'un d'autre écrit
   des fichiers ; avant d'y lancer un programme, on demande une fois. */

const commun = { list: [], sent: "", timer: 0, tree: 0, asking: false, set: new Set() };
const COMMUN_KEY = "notes.commun";
const communMe = { off: 1, wait: 1, sync: 1, ready: 1, away: 1 };
const communKnown = () => { try { return JSON.parse(localStorage.getItem(COMMUN_KEY) || "{}") || {}; } catch { return {}; } };
function communKnow(root, v) {
  const all = communKnown();
  if (v) all[normPath(root)] = v; else delete all[normPath(root)];
  try { localStorage.setItem(COMMUN_KEY, JSON.stringify(all)); } catch { /* pas grave */ }
}
/** État du projet partagé `root` (celui qui est ouvert, sinon). */
const communOf = (root = state.settings.project) => (root && commun.list.find((s) => normPath(s.root) === normPath(root))) || null;
/** Nom de la personne qui partage ce projet, si on l'a rejoint. */
const communOwner = (root = state.settings.project) => { const s = communOf(root); return s && s.role === "guest" && !s.copy ? s.who : null; };
const communPath = (root, rel) => joinPath(root, rel);

/* ---------- dire ce qui est affiché ---------- */
function communSoon() {
  clearTimeout(commun.timer);
  commun.timer = setTimeout(() => {
    const view = { root: state.settings.project || null, note: el.sheet.hidden ? null : state.activeId };
    const key = JSON.stringify(view);
    communStrip();
    if (key === commun.sent) return;
    commun.sent = key;
    invoke("commun_view", view).catch(() => { commun.sent = ""; });
  }, 120);
}
{
  const render = renderNote, show = showEditor;
  // eslint-disable-next-line no-func-assign
  renderNote = function (...a) { const r = render.apply(this, a); communSoon(); return r; };
  // eslint-disable-next-line no-func-assign
  showEditor = function (...a) { const r = show.apply(this, a); communSoon(); return r; };
}

/* ---------- qui est là ---------- */
const communStripEl = document.createElement("button");
communStripEl.type = "button";
communStripEl.className = "pj-team";
communStripEl.hidden = true;
communStripEl.setAttribute("aria-haspopup", "menu");
$("projHead").after(communStripEl);
const communDot = (p) => { const i = document.createElement("i"); i.style.background = ENS_COLORS[p.color % ENS_COLORS.length]; return i; };
function communStrip() {
  const s = communOf(), b = communStripEl;
  const show = !!s && communMe[s.state] && (s.role === "guest" || s.people.length > 0);
  b.hidden = !show;
  communMark();
  if (!show) return;
  const text = document.createElement("span");
  const names = ensNames(s.people);
  const [say, tip] = s.state === "away" ? ["Dossier introuvable", "Rien n'est envoyé ni supprimé tant que le dossier n'est pas revenu"]
    : s.state === "wait" ? [`${s.who} n'est pas là`, s.copy ? "La copie reprendra quand son Notes sera ouvert" : "Continue : tout se mettra ensemble à son retour"]
      : s.state === "sync" ? [`Réception… ${s.percent} %`, `Les fichiers de ${s.who} arrivent`]
        : [`Avec ${names || s.who}`, "Vous travaillez dans le même projet"];
  text.textContent = say;
  b.dataset.tip = tip;
  b.classList.toggle("off", s.state === "wait" || s.state === "away");
  b.replaceChildren(...(s.state === "ready" ? s.people.map(communDot) : []), text);
}
/** Personnes devant la note affichée (pastille de la barre du haut, ensemble.js). */
function communHere(note) {
  const s = communOf(), n = state.notes.find((x) => x.id === note);
  if (!s || !n || !n.path || s.state !== "ready") return [];
  return s.people.filter((p) => p.at && normPath(communPath(s.root, p.at)) === normPath(n.path));
}
/** Pastilles dans l'arbre : qui regarde quel fichier. */
function communMark() {
  if (typeof proj === "undefined") return;
  proj.tree.querySelectorAll(".pj-at").forEach((x) => x.remove());
  const s = communOf();
  if (!s || s.state !== "ready") return;
  for (const p of s.people.filter((q) => q.at)) {
    // dossier fermé : sur le premier dossier visible
    let path = communPath(s.root, p.at), row = rowOf(path);
    while ((!row || row.offsetParent === null) && isUnder(path, s.root) && normPath(path) !== normPath(s.root)) { path = parentOf(path); row = rowOf(path); }
    if (!row) continue;
    const i = communDot(p);
    i.className = "pj-at";
    i.dataset.tip = `${p.name} regarde ${fileName(p.at)}`;
    row.appendChild(i);
  }
}
communStripEl.addEventListener("click", () => {
  const s = communOf();
  if (!s) return;
  const root = s.root;
  openMenu([
    { head: s.role === "host" ? "Projet partagé" : s.copy ? `Copie du projet de ${s.who}` : `Projet de ${s.who}` },
    ...s.people.map((p) => ({ icon: p.at ? "fileText" : "duo", label: p.at ? `${p.name} : ${fileName(p.at)}` : p.name, fn: () => { if (p.at) openTreeFile(communPath(root, p.at)); } })),
    ...(s.role === "host" ? [{ icon: "share", label: "Inviter ou arrêter…", fn: () => partageProject(root) }]
      : [{ icon: "x", label: s.copy ? "Arrêter la réception" : "Ne plus suivre ce projet…", fn: () => communLeave(root) }]),
  ], communStripEl, "left");
});
async function communLeave(root) {
  const s = communOf(root);
  if (!s) return;
  const res = await modal({
    title: s.copy ? "Arrêter la réception ?" : `Ne plus suivre le projet de ${s.who} ?`,
    text: s.copy ? "Les fichiers déjà reçus restent dans le dossier." : "Le dossier et ses fichiers restent chez toi, mais les changements ne passeront plus, dans aucun sens. Pour revenir, il faudra ouvrir le lien à nouveau.",
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Arrêter", kind: "primary", value: true, primary: true }],
  });
  if (res.value) invoke("commun_leave", { root }).catch((e) => toast(String(e), "error"));
}

/** Une grande partie des fichiers a disparu d'un côté : suivre, ou tout remettre ? */
async function communAsk(s) {
  if (commun.asking || document.querySelector(".backdrop")) return;
  commun.asking = true;
  const [side, n] = s.hold, here = side === "here";
  const res = await modal({
    title: `${n} fichiers ont disparu ${here ? `chez ${s.who}` : "ici"}`,
    text: here ? `Les enlever aussi de ton dossier (ils iront dans la Corbeille), ou les remettre chez ${s.who} ?` : `Les enlever aussi chez ${s.who} (ils iront dans sa Corbeille), ou les remettre ici ?`,
    actions: [{ label: "Plus tard", kind: "ghost", value: null }, { label: "Les enlever", kind: "danger", value: "yes" }, { label: "Les remettre", kind: "primary", value: "no", primary: true }],
  });
  commun.asking = false;
  if (res.value) { s.hold = null; invoke("commun_answer", { root: s.root, yes: res.value === "yes" }).catch((e) => toast(String(e), "error")); }
}

/** Fin de la question « Supprimer ? » dans un projet où d'autres travaillent. */
function communGone() {
  const s = communOf();
  const who = s && !s.copy ? s.who || ensNames(s.people) : "";
  return who ? ` Supprimé aussi chez ${who}.` : "";
}

/* ---------- lancer un programme venu de quelqu'un d'autre ---------- */
/** Faux : ne pas lancer. Demandé une seule fois par projet. */
async function communTrust(path) {
  if (!path) return true;
  const all = communKnown(), key = Object.keys(all).find((k) => normPath(path) === k || isUnder(path, k));
  if (!key || all[key].ok) return true;
  const res = await modal({
    title: "Lancer ce programme ?",
    text: `${all[key].who || "Quelqu'un d'autre"} peut écrire dans ce projet, et un programme peut tout faire sur ton ordinateur. Lance-le seulement si tu lui fais confiance.`,
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Lancer", kind: "primary", value: true, primary: true }],
  });
  if (res.value) communKnow(key, { ...all[key], ok: true });
  return !!res.value;
}

/* ---------- fichiers changés par les autres ---------- */
function communFiles(e) {
  const gone = (p) => e.gone.some((g) => normPath(g) === normPath(p) || isUnder(p, g));
  const n = active();
  if (e.gone.length) {
    state.notes = state.notes.filter((x) => !(x.path && gone(x.path)));
    if (n && n.path && gone(n.path)) {
      clearTimeout(state.timer);
      state.dirty = false;
      closeEditor();
      toast(`${e.who || "L'autre personne"} a supprimé « ${fileName(n.path)} » : il est dans ta Corbeille.`, "info");
    }
    renderList();
  }
  for (const p of e.set) commun.set.add(normPath(p));
  if (e.moved) refreshNotesPaths().then(() => { if (typeof tabsSchedule === "function") tabsSchedule(); });
  clearTimeout(commun.tree);
  commun.tree = setTimeout(async () => {
    const set = commun.set;
    commun.set = new Set();
    if (isCurrent(e.root)) { refreshTree(); loadGraph(); }
    const cur = active();
    if (!cur || el.sheet.hidden) return;
    if (cur.path && set.has(normPath(cur.path)) && !ens.list.has(cur.id)) await communReload(cur.id);
    // une image de la note vient d'arriver
    el.editor.querySelectorAll(".img-block.missing").forEach((b) => { b.classList.remove("missing"); loadImage(b); });
  }, 250);
}
/** La note affichée a changé chez l'autre : relue, sauf si on est en train d'y écrire. */
async function communReload(id) {
  if (state.dirty) return;
  await state.queue;
  const fresh = await invoke("check_note", { id }).catch(() => null);
  if (!fresh || state.activeId !== id || state.dirty) return;
  const top = el.page.scrollTop;
  upsert(fresh);
  renderNote(fresh, false);
  el.page.scrollTop = top;
  updateCard(id);
}

listen("commun", ({ payload: e }) => {
  if (e.kind === "files") communFiles(e);
  else if (e.kind === "say") toast(e.text, e.tone);
  else if (e.kind === "over") {
    commun.list = commun.list.filter((s) => normPath(s.root) !== normPath(e.root));
    if (e.why) toast(e.why, "info");
    communStrip();
    if (typeof ensChip === "function") ensChip();
  } else if (e.kind === "state") {
    const s = e.status, old = communOf(s.root);
    commun.list = [...commun.list.filter((x) => normPath(x.root) !== normPath(s.root)), s];
    if (s.role === "host") {
      const come = s.people.filter((p) => !old || !old.people.some((q) => q.id === p.id));
      if (come.length) {
        toast(`${ensNames(come)} ${come.length > 1 ? "sont entrés" : "est entré"} dans le projet « ${fileName(s.root)} ».`, "ok", isCurrent(s.root) ? null : { label: "Ouvrir", fn: () => openProject(s.root) });
        if (!communKnown()[normPath(s.root)]) communKnow(s.root, { who: come[0].name });
      }
    }
    communStrip();
    ensChip();
    if (s.hold && isCurrent(s.root)) communAsk(s);
  }
});
invoke("commun_status").then((x) => { commun.list = (x && x.status) || []; communStrip(); }).catch(() => {});
SHORTCUTS.push(["Menu du projet", "Partager tout le projet : copie, ou travailler à deux"]);
BUILTIN_COMMANDS.push(["partager-projet", "Partager tout le projet : copie, ou y travailler à deux", () => (state.settings.project ? partageProject() : toast("Ouvre d'abord un projet (onglet Projets).", "info"))]);
