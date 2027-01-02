// Enregistrer un cours : le son est rangé à côté de la note, et chaque ligne écrite pendant ce temps
// retient son moment. Un clic dans la marge d'une ligne réécoute ce qui se disait à cet instant.
// Tout reste sur l'ordinateur.
//
// Dans la note, un enregistrement est un simple lien [[audio/cours-….mp3|Enregistrement du …]]. Les moments
// sont dans une petite table à côté du son : { v, duree, m: [{ t: secondes, n: rang de la ligne, x: son texte }] }.

/* ------------------------------ calcul pur : retrouver les lignes ------------------------------ */

const LONG_MAX = 160; // assez pour reconnaître une ligne
const propre = (s) => String(s || "").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim().slice(0, LONG_MAX);

/** Ressemblance de deux textes, de 0 à 1 (paires de lettres communes). */
function ressemblance(a, b) {
  a = a.toLowerCase(); b = b.toLowerCase();
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  // une ligne complétée depuis reste la même
  if (a.length >= 6 && b.length >= 6 && (a.startsWith(b) || b.startsWith(a))) return 0.98;
  const paires = new Map();
  for (let i = 0; i < a.length - 1; i++) { const p = a.slice(i, i + 2); paires.set(p, (paires.get(p) || 0) + 1); }
  let communes = 0;
  for (let i = 0; i < b.length - 1; i++) { const p = b.slice(i, i + 2), n = paires.get(p) || 0; if (n) { communes++; paires.set(p, n - 1); } }
  return (2 * communes) / (a.length + b.length - 2);
}

/**
 * Retrouve la ligne de chaque moment après des changements (lignes déplacées, corrigées, ajoutées, effacées).
 * `moments` : [{ t, n, x }] ; `textes` : lignes de la note ; `prises` : rangs déjà attribués.
 * Renvoie le rang de la ligne de chaque moment, ou -1.
 */
function retrouver(moments, textes, prises = new Set()) {
  const pris = new Set(prises), rangs = moments.map(() => -1);
  const donner = (k, i) => { rangs[k] = i; pris.add(i); };
  const ou = new Map();
  textes.forEach((x, i) => { if (x && !pris.has(i)) (ou.get(x) || ou.set(x, []).get(x)).push(i); });
  // 1. même texte ; s'il y en a plusieurs, la ligne qui suit la précédente, sinon la plus proche
  let avant = -1;
  moments.forEach((m, k) => {
    const l = m.x ? (ou.get(m.x) || []).filter((i) => !pris.has(i)) : [];
    if (!l.length) return;
    const vise = avant >= 0 ? avant + 1 : m.n ?? 0;
    const i = l.reduce((a, b) => (Math.abs(b - vise) < Math.abs(a - vise) ? b : a));
    donner(k, i);
    avant = i;
  });
  // 2. ligne corrigée : entre ses deux voisines, puis (ligne déplacée et corrigée) n'importe où
  const chercher = (k, de, a, seuil) => {
    let mieux = -1, note = seuil;
    for (let i = de; i <= a; i++) {
      if (pris.has(i) || !textes[i]) continue;
      const r = ressemblance(moments[k].x, textes[i]);
      if (r > note) { note = r; mieux = i; }
    }
    if (mieux >= 0) donner(k, mieux);
  };
  const reste = () => moments.map((m, k) => k).filter((k) => rangs[k] < 0 && moments[k].x);
  for (const k of reste()) {
    let a = k - 1, b = k + 1;
    while (a >= 0 && rangs[a] < 0) a--;
    while (b < moments.length && rangs[b] < 0) b++;
    const de = a >= 0 ? rangs[a] + 1 : 0, fin = b < moments.length ? rangs[b] - 1 : textes.length - 1;
    if (fin - de < 400) chercher(k, de, fin, 0.45);
  }
  if (textes.length < 5000) for (const k of reste().slice(0, 100)) chercher(k, 0, textes.length - 1, 0.65);
  // 3. pas de texte (note verrouillée depuis) : le rang seulement
  moments.forEach((m, k) => { if (rangs[k] < 0 && !m.x && m.n >= 0 && m.n < textes.length && !pris.has(m.n)) donner(k, m.n); });
  return rangs;
}

/** 3725 -> « 1:02:05 » */
function duree(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, z = (x) => String(x).padStart(2, "0");
  return h ? `${h}:${z(m)}:${z(s % 60)}` : `${m}:${z(s % 60)}`;
}
/* fin du calcul */

/* ------------------------------ la note affichée ------------------------------ */

const page = document.getElementById("editor"), feuille = document.getElementById("sheet");
const SON = /^wiki:(.+\.(?:mp3|m4a|wav|ogg|opus|aac|flac))$/i;
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>';
const PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 5.5h3v13h-3zM13.5 5.5h3v13h-3z" fill="currentColor"/></svg>';
const STOP = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor"/></svg>';
const ROND = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4" fill="currentColor" stroke="none"/></svg>';
const saut = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${n > 0 ? ' style="transform:scaleX(-1)"' : ""}><path d="M4.5 12a7.5 7.5 0 1 0 2.6-5.7"/><path d="M7.5 2.8 6.8 6.7l3.9.6"/></svg><i>10</i>`;

/** Lignes de la note : un paragraphe, un élément de liste, une rangée de tableau. */
const lignes = () => [...page.children].flatMap((c) => (/^(UL|OL)$/.test(c.tagName) ? [...c.querySelectorAll("li")] : c.tagName === "TABLE" ? [...c.rows] : [c]));
function ligneDe(noeud) {
  const e = noeud && (noeud.nodeType === 1 ? noeud : noeud.parentElement);
  if (!e || !page.contains(e) || e === page) return null;
  const l = e.closest("li, tr");
  if (l && page.contains(l)) return l;
  let b = e;
  while (b.parentElement !== page) b = b.parentElement;
  return b;
}
const texteDe = (l) => propre(l.textContent);

/** Sons de la note affichée : src -> { src, info, duree, marques: [{ t, n, x, el }], change } */
let sons = new Map(), noteId = null, secret = false, enr = null;
const ici = () => { const n = notes.editor.note(); return n && !n.code ? n : null; };
const liensSon = () => (page.hidden ? [] : [...page.querySelectorAll('a[href^="wiki:"]')].map((a) => ({ a, src: (SON.exec(a.getAttribute("href")) || [])[1] })).filter((x) => x.src));

/** Relit les sons de la note, puis raccroche les moments à leurs lignes. */
async function actualiser() {
  const n = ici(), id = n ? n.id : null;
  if (id !== noteId) { garder(true); sons = new Map(); noteId = id; }
  secret = !!n && n.locked;
  const srcs = [...new Set(liensSon().map((l) => l.src))];
  const neufs = srcs.filter((s) => !sons.has(s));
  if (neufs.length) {
    const infos = await notes.audio.info(id, neufs).catch(() => neufs.map(() => null));
    if (id !== noteId) return;
    neufs.forEach((src, k) => {
      if (sons.has(src)) return;
      const info = infos[k], t = (info && info.table) || {};
      const marques = (Array.isArray(t.m) ? t.m : []).filter((m) => m && m.t >= 0).slice(0, 5000).map((m) => ({ t: +m.t, n: Number.isInteger(m.n) ? m.n : -1, x: typeof m.x === "string" ? propre(m.x) : "", el: null }));
      sons.set(src, enr && enr.noteId === id && enr.src === src ? enr.son : { src, info, duree: +t.duree || 0, debit: +t.debit || 0, marques, change: false });
    });
  }
  suivre();
  placer();
}

/** Chaque moment suit sa ligne : l'élément de la page tant qu'il existe, sinon son texte. */
function suivre() {
  if (!sons.size) return;
  const l = lignes(), textes = l.map(texteDe), rang = new Map(l.map((e, i) => [e, i]));
  for (const son of sons.values()) {
    const prises = new Set();
    const perdus = [];
    for (const m of son.marques) {
      const i = m.el ? rang.get(m.el) : undefined;
      // vidée puis remise par « annuler » : la ligne garde son ancien texte en attendant
      if (i === undefined) { m.el = null; perdus.push(m); } else { prises.add(i); if (textes[i] && !secret) m.x = textes[i]; m.n = i; }
    }
    if (perdus.length) retrouver(perdus, textes, prises).forEach((i, k) => { const m = perdus[k]; m.perdu = i < 0; if (i >= 0) { m.el = l[i]; m.n = i; if (!secret) m.x = textes[i]; } });
  }
}

/** Table à garder : une ligne effacée dans Notes perd son moment ; une ligne introuvable (fichier modifié ailleurs) le garde. */
function table(son) {
  const m = son.marques.filter((x) => !x.perdu || !son.edite).sort((a, b) => a.n - b.n || a.t - b.t).map(({ t, n: r, x }) => ({ t: Math.round(t * 10) / 10, n: r, ...(x && !secret ? { x } : {}) }));
  return { v: 1, duree: Math.round(son.duree * 10) / 10, debit: son.debit, m };
}
let tGarde = 0;
/** Écrit les tables qui ont changé. */
function garder(tout) {
  clearTimeout(tGarde);
  for (const son of sons.values()) {
    if (!son.edite || !son.info) continue;
    const t = JSON.stringify(table(son));
    if (t !== son.ecrit) { son.ecrit = t; notes.audio.saveTable({ noteId, src: son.src }, JSON.parse(t)).catch(() => { son.ecrit = null; }); }
  }
  if (tout) for (const son of sons.values()) for (const m of son.marques) m.el = null;
}

/* ------------------------------ la marge ------------------------------ */

notes.ui.addStyle(`
.crs-marge { position: absolute; inset: 0; pointer-events: none; z-index: 2; }
.crs-m { position: absolute; display: grid; place-items: center; width: 22px; padding: 0; border: 0; background: none; color: var(--faint); cursor: pointer; pointer-events: auto; }
.crs-m::before { content: ""; width: 4px; height: 4px; border-radius: 50%; background: currentColor; opacity: .75; }
.crs-m svg { display: none; width: 18px; height: 18px; }
.crs-m:hover, .crs-m:focus-visible { color: var(--accent-text); outline: none; }
.crs-m:hover::before, .crs-m:focus-visible::before { display: none; }
.crs-m:hover svg, .crs-m:focus-visible svg { display: block; }
.crs-m.crs-ici { color: var(--accent-text); }
.crs-m.crs-ici::before { width: 3px; height: calc(100% - 4px); border-radius: 2px; opacity: 1; }
.crs-son { position: absolute; display: flex; align-items: center; gap: 4px; pointer-events: auto; font-size: 13px; color: var(--muted); white-space: nowrap; }
.crs-son .crs-b { width: 28px; height: 28px; }
.crs-b { display: inline-grid; grid-auto-flow: column; place-items: center; min-width: 30px; height: 30px; padding: 0 4px; border: 0; border-radius: 8px; background: none; color: var(--text); font: inherit; cursor: pointer; }
.crs-b:hover:not(:disabled) { background: var(--surface-2); }
.crs-b:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.crs-b:disabled { opacity: .45; cursor: default; }
.crs-b svg { width: 19px; height: 19px; }
.crs-b i { font: 600 10px/1 var(--font); margin-left: 1px; }
.crs-fort { background: var(--surface-2); }
.crs-barre { flex: none; display: flex; align-items: center; gap: 6px; min-height: 42px; padding: 0 12px; border-top: 1px solid var(--line); background: var(--surface); color: var(--text); font-size: 13.5px; min-width: 0; }
.crs-barre[hidden] { display: none; }
.crs-nom { min-width: 0; flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 0; background: none; color: var(--muted); font: inherit; cursor: pointer; padding: 4px; }
.crs-nom:hover { color: var(--text); text-decoration: underline; }
.crs-t { font-variant-numeric: tabular-nums; white-space: nowrap; }
.crs-piste { flex: 1 1 90px; min-width: 60px; height: 20px; margin: 0 4px; appearance: none; -webkit-appearance: none; background: none; cursor: pointer; }
.crs-piste::-webkit-slider-runnable-track { height: 4px; border-radius: 2px; background: linear-gradient(90deg, var(--accent) var(--lu, 0%), var(--line-2) 0); }
.crs-piste::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px; margin-top: -5px; border-radius: 50%; background: var(--accent); }
.crs-point { flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--danger); }
.crs-pause .crs-point { background: none; box-shadow: inset 0 0 0 2px var(--muted); }
.crs-niveau { flex: none; width: 54px; height: 5px; border-radius: 3px; background: var(--surface-3); overflow: hidden; }
.crs-niveau i { display: block; height: 100%; width: 100%; background: var(--ok); transform: scaleX(0); transform-origin: 0 50%; transition: transform .1s linear; }
.crs-dit { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.crs-esp { flex: 1; }
@media print { .crs-marge, .crs-barre { display: none; } }
`);

const marge = document.createElement("div");
marge.className = "crs-marge";
feuille.append(marge);

let lecture = null; // { noteId, src, titre, url }
/** Marques à montrer : celles de l'enregistrement écouté d'abord, sinon du premier de la note. */
function marquesVisibles() {
  const par = new Map(), l = [...sons.values()].filter((s) => s.info);
  const actif = lecture && lecture.noteId === noteId ? lecture.src : null;
  l.sort((a, b) => (b.src === actif) - (a.src === actif));
  for (const son of l) if (!(enr && enr.son === son)) for (const m of son.marques) if (m.el && !par.has(m.el)) par.set(m.el, { son, m });
  return par;
}
let visibles = new Map(), courante = null;
function placer() {
  const liens = sons.size ? liensSon() : [];
  visibles = liens.length ? marquesVisibles() : new Map();
  if (!liens.length) { if (marge.firstChild) marge.replaceChildren(); return; }
  const o = feuille.getBoundingClientRect(), bord = page.getBoundingClientRect().left - o.left;
  const out = document.createDocumentFragment();
  for (const [el, { son, m }] of visibles) {
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    const b = document.createElement("button");
    b.type = "button"; b.tabIndex = -1; b.className = "crs-m"; b.innerHTML = PLAY;
    b.style.cssText = `left:${Math.max(0, bord - 24)}px;top:${r.top - o.top}px;height:${Math.max(18, r.height)}px`;
    b.dataset.tip = `Écouter à ${duree(m.t)}`;
    b.setAttribute("aria-label", b.dataset.tip);
    b.crs = { son, m };
    if (el === courante) b.classList.add("crs-ici");
    out.append(b);
  }
  const vus = new Set();
  for (const { a, src } of liens) {
    const son = sons.get(src);
    if (!son || vus.has(src)) continue;
    vus.add(src);
    const rs = a.getClientRects(), r = rs[rs.length - 1];
    if (!r) continue;
    const d = document.createElement("div");
    d.className = "crs-son"; d.crs = son;
    const enCours = enr && enr.son === son;
    if (enCours) d.innerHTML = '<span class="crs-point"></span> en cours';
    else if (!son.info) d.textContent = "(son introuvable)";
    else {
      const joue = lecture && lecture.src === src && lecture.noteId === noteId && !audio.paused;
      d.innerHTML = `<button type="button" class="crs-b crs-fort" data-a="jouer">${joue ? PAUSE : PLAY}</button><span class="crs-t"></span><button type="button" class="crs-b" data-a="plus">⋯</button>`;
      d.children[0].setAttribute("aria-label", joue ? "Pause" : "Écouter l'enregistrement"); d.children[0].dataset.tip = joue ? "Pause" : "Écouter";
      d.children[1].textContent = duree(longueur(son));
      d.children[2].setAttribute("aria-label", "Plus d'actions"); d.children[2].dataset.tip = "Plus d'actions";
    }
    out.append(d);
    d.style.top = `${r.top - o.top + r.height / 2 - 14}px`;
    d.style.height = "28px";
    d.style.left = `${r.right - o.left + 10}px`;
  }
  marge.replaceChildren(out);
  // peu de place à droite du lien : seulement le bouton d'écoute
  for (const d of marge.querySelectorAll(".crs-son")) {
    const trop = () => d.offsetLeft + d.offsetWidth - (o.width - 4);
    for (const q2 of [".crs-t", "[data-a=plus]"]) if (trop() > 0) d.querySelector(q2)?.remove();
    if (trop() > 0) { d.style.left = `${Math.max(0, d.offsetLeft - trop())}px`; d.style.background = "var(--surface)"; }
  }
}
/** Débit fixe : la taille donne la durée exacte, même si l'enregistrement a été coupé net. */
const longueur = (son) => (son.debit && son.info && son.info.size ? son.info.size / (son.debit * 125) : son.duree);

let tSuivi = 0;
const bientot = (ms = 180) => { clearTimeout(tSuivi); tSuivi = setTimeout(actualiser, ms); };
const vigie = new MutationObserver(() => { if (sons.size || page.querySelector('a[href^="wiki:"]')) bientot(); });
vigie.observe(page, { childList: true, subtree: true });
const tailles = new ResizeObserver(() => { if (sons.size) placer(); });
tailles.observe(page); tailles.observe(feuille);
const surFrappe = (e) => {
  if (enr && !enr.pause && noteId === enr.noteId) noter();
  if (!sons.size) return;
  for (const s of sons.values()) s.edite = true;
  bientot();
  clearTimeout(tGarde);
  tGarde = setTimeout(() => garder(), 2500);
};
page.addEventListener("input", surFrappe);
notes.on("open", () => bientot(0));

marge.addEventListener("mousedown", (e) => e.preventDefault()); // le curseur reste dans la note
marge.addEventListener("click", (e) => {
  const m = e.target.closest(".crs-m"), b = e.target.closest("[data-a]");
  if (m) ecouter(m.crs.son, reculer(m.crs.m.t));
  else if (b) {
    const son = b.closest(".crs-son").crs;
    if (b.dataset.a === "plus") menuSon(son, b);
    else if (lecture && lecture.src === son.src && lecture.noteId === noteId) basculer(); else ecouter(son, son.reprise || 0);
  }
});
const reculer = (t) => Math.max(0, t - notes.settings.get("avance"));

function menuSon(son, bouton) {
  openMenu([
    { icon: "external", label: "Ouvrir avec une autre application", fn: () => notes.fs.openExternal(son.info.path) },
    { icon: "trash", kind: "danger", label: "Supprimer l'enregistrement…", fn: () => supprimer(son) },
  ], bouton, "left");
}
async function supprimer(son) {
  const n = ici();
  if (!n || !await notes.ui.confirm("Le son ira dans la Corbeille de l'ordinateur. Tes notes ne changent pas.", { title: "Supprimer cet enregistrement ?", ok: "Supprimer", danger: true })) return;
  if (lecture && lecture.src === son.src) fermerLecture();
  try { await notes.audio.remove({ noteId: n.id, src: son.src }); } catch (e) { notes.ui.toast(String(e.message || e), "error"); return; }
  son.info = null;
  if (n.readonly || noteId !== n.id) { placer(); return; }
  // la ligne qui ne contenait que lui part aussi ; sinon le lien devient du texte
  for (const { a, src } of liensSon()) {
    if (src !== son.src) continue;
    const l = ligneDe(a);
    if (l && l.tagName === "DIV" && texteDe(l) === propre(a.textContent) && page.children.length > 1) l.remove(); else a.replaceWith(a.textContent);
  }
  sons.delete(son.src);
  page.dispatchEvent(new Event("input", { bubbles: true }));
  bientot(0);
}

/* ------------------------------ la barre du bas (enregistrer, écouter) ------------------------------ */

const barre = document.createElement("div");
barre.className = "crs-barre";
barre.hidden = true;
barre.setAttribute("role", "group");
{ const d = document.querySelector(".main > .duo") || document.getElementById("page"); d.after(barre); }
const q = (s) => barre.querySelector(s);
barre.addEventListener("click", (e) => { const b = e.target.closest("[data-a]"); if (b) gestes[b.dataset.a](b); });
barre.addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
const bouton = (a, contenu, tip, plus = "") => `<button type="button" class="crs-b ${plus}" data-a="${a}" data-tip="${tip}" aria-label="${tip}">${contenu}</button>`;

/* ---------- écouter ---------- */
const audio = new Audio();
audio.preload = "auto";
const VITESSES = [1, 1.25, 1.5, 2, 0.75];
let vitesse = notes.storage.get("vitesse", 1);
let tourLecture = 0;

/** Attend un des évènements du lecteur (ou un délai). */
const attendre = (evs, ms) => new Promise((ok) => {
  const f = () => { clearTimeout(d); evs.forEach((e) => audio.removeEventListener(e, f)); ok(); }, d = setTimeout(f, ms);
  evs.forEach((e) => audio.addEventListener(e, f));
});

async function ecouter(son, t) {
  if (enr) { notes.ui.toast("Arrête d'abord l'enregistrement en cours.", "info"); return; }
  if (!son.info) { notes.ui.toast("Le fichier de cet enregistrement est introuvable.", "error"); return; }
  if (!lecture || lecture.src !== son.src || lecture.noteId !== noteId) {
    fermerLecture();
    const tour = ++tourLecture, lien = liensSon().find((l) => l.src === son.src);
    const l = lecture = { noteId, src: son.src, son, titre: lien ? lien.a.textContent : "Enregistrement", url: null };
    dessinerLecture();
    try {
      const blob = await notes.audio.read(l);
      if (tour !== tourLecture) return;
      l.url = URL.createObjectURL(blob);
      audio.src = l.url;
      audio.playbackRate = audio.defaultPlaybackRate = vitesse;
    } catch (e) { if (tour === tourLecture) { fermerLecture(); notes.ui.toast(String(e.message || e), "error"); } return; }
  }
  if (audio.readyState < 3) await attendre(["canplay", "error"], 8000);
  if (!lecture || lecture.son !== son) return;
  audio.currentTime = t;
  suivreLecture();
  // WebKit oublie parfois un déplacement demandé trop tôt : vérifié une fois le son lancé
  attendre(["timeupdate"], 2000).then(() => { if (lecture && lecture.son === son && !audio.seeking && audio.currentTime < t - 1.5) audio.currentTime = t; });
  audio.play().catch((e) => { if (e.name !== "AbortError") notes.ui.toast("Ce son ne peut pas être lu ici. Ouvre-le avec une autre application (bouton ⋯).", "error"); });
}
function basculer() { if (!lecture) return; if (audio.paused) audio.play().catch(() => {}); else audio.pause(); }
function fermerLecture() {
  tourLecture++;
  if (!lecture) return;
  audio.pause();
  if (audio.src) { lecture.son.reprise = audio.ended ? 0 : audio.currentTime; audio.removeAttribute("src"); audio.load(); }
  if (lecture.url) URL.revokeObjectURL(lecture.url);
  lecture = null; courante = null;
  if (!enr) barre.hidden = true;
  placer();
}
const totalLu = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : lecture ? longueur(lecture.son) : 0);
function dessinerLecture() {
  barre.hidden = false;
  barre.className = "crs-barre";
  barre.setAttribute("aria-label", "Lecteur");
  barre.innerHTML = `${bouton("jouer", PAUSE, "Pause", "crs-fort")}${bouton("arriere", saut(-1), "Reculer de 10 secondes")}${bouton("avant", saut(1), "Avancer de 10 secondes")}
    <span class="crs-t crs-now">0:00</span><input class="crs-piste" type="range" min="0" max="1" step="0.1" value="0" aria-label="Position dans l'enregistrement"><span class="crs-t crs-tot"></span>
    ${bouton("vite", "", "Vitesse")}${bouton("fermer", "✕", "Fermer le lecteur")}`;
  const p = q(".crs-piste");
  p.addEventListener("input", () => { lecture.tire = true; p.style.setProperty("--lu", `${(p.value / p.max) * 100}%`); q(".crs-now").textContent = duree(+p.value); });
  p.addEventListener("change", () => { lecture.tire = false; audio.currentTime = +p.value; suivreLecture(); });
  montrerVitesse();
  suivreLecture();
}
function montrerVitesse() { const b = q("[data-a=vite]"); if (b) { b.textContent = `${String(vitesse).replace(".", ",")}×`; b.setAttribute("aria-label", `Vitesse : ${b.textContent}`); } }
/** Temps affiché et ligne du moment. */
function suivreLecture() {
  if (!lecture) return;
  const tot = totalLu(), p = q(".crs-piste"), t = audio.src ? audio.currentTime : 0;
  if (!p) return;
  p.max = Math.max(1, tot);
  if (!lecture.tire) { p.value = t; q(".crs-now").textContent = duree(t); }
  p.style.setProperty("--lu", `${(p.value / p.max) * 100}%`);
  p.setAttribute("aria-valuetext", duree(t));
  q(".crs-tot").textContent = duree(tot);
  let m = null;
  if (lecture.noteId === noteId) { const s = sons.get(lecture.src); if (s) for (const x of s.marques) if (x.el && x.t <= t + 0.3 + notes.settings.get("avance") && (!m || x.t >= m.t)) m = x; }
  const el = m ? m.el : null;
  if (el === courante) return;
  const vue = document.getElementById("page").getBoundingClientRect(), vu = (e) => { const r = e.getBoundingClientRect(); return r.bottom > vue.top && r.top < vue.bottom; };
  const suivait = !courante || !courante.isConnected || vu(courante);
  courante = el;
  for (const b of marge.querySelectorAll(".crs-m")) b.classList.toggle("crs-ici", b.crs.m === m);
  // on garde la ligne à l'écran, sauf si tu lis ailleurs
  if (el && suivait && !audio.paused && !vu(el)) el.scrollIntoView({ block: "center" });
}
audio.addEventListener("timeupdate", suivreLecture);
audio.addEventListener("loadedmetadata", suivreLecture);
for (const ev of ["play", "pause", "ended"]) audio.addEventListener(ev, () => {
  if (!lecture) return;
  const b = q("[data-a=jouer]"), tip = audio.paused ? "Écouter" : "Pause";
  if (b) { b.innerHTML = audio.paused ? PLAY : PAUSE; b.dataset.tip = tip; b.setAttribute("aria-label", tip); }
  placer();
});
audio.addEventListener("error", () => { if (lecture && audio.src && lecture.url) { fermerLecture(); notes.ui.toast("Ce son est illisible ici. Ouvre-le avec une autre application (bouton ⋯).", "error"); } });

/** Écoute à partir de la ligne du curseur (ou de la dernière qui a un moment avant elle). */
function ecouterIci() {
  if (enr) { notes.ui.toast("Arrête d'abord l'enregistrement en cours.", "info"); return; }
  const l = ligneDe(getSelection().anchorNode), tout = lignes(), i = l ? tout.indexOf(l) : -1;
  let mieux = null, rang = -1;
  for (const [el, v] of visibles) { const k = tout.indexOf(el); if (k <= i && k > rang) { rang = k; mieux = v; } }
  if (mieux) { ecouter(mieux.son, reculer(mieux.m.t)); return; }
  const son = [...sons.values()].find((s) => s.info);
  if (son) ecouter(son, 0); else notes.ui.toast("Cette note n'a pas d'enregistrement.", "info");
}

/* ------------------------------ enregistrer ------------------------------ */

const DEBITS = { normale: { bitrate: 48, rate: 24000 }, haute: { bitrate: 96, rate: 44100 } };

const ERREURS = {
  NotAllowedError: "Notes n'a pas le droit d'utiliser le micro. Autorise-le dans les réglages de l'ordinateur (Confidentialité › Microphone), puis réessaie.",
  NotFoundError: "Aucun micro trouvé. Branche un micro ou un casque, puis réessaie.",
  OverconstrainedError: "Aucun micro trouvé. Branche un micro ou un casque, puis réessaie.",
  NotReadableError: "Le micro est déjà pris par une autre application (Discord, Teams…). Ferme-la, puis réessaie.",
};
async function ouvrirMicro(choix) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error("Le micro n'est pas accessible sur ce système."), { name: "Absent" });
  const base = { echoCancellation: false, noiseSuppression: false, autoGainControl: true };
  const flux = await navigator.mediaDevices.getUserMedia({ audio: choix && choix.id ? { ...base, deviceId: { ideal: choix.id } } : base })
    .catch((e) => { if (e.name === "OverconstrainedError") return navigator.mediaDevices.getUserMedia({ audio: true }); throw e; });
  // le numéro d'un micro peut changer d'un lancement à l'autre : on se fie aussi à son nom
  const piste = flux.getAudioTracks()[0];
  if (choix && choix.nom && piste && piste.label !== choix.nom) {
    const bon = (await micros()).find((m) => m.nom === choix.nom);
    if (bon && bon.id !== choix.id) { const f2 = await navigator.mediaDevices.getUserMedia({ audio: { ...base, deviceId: { exact: bon.id } } }).catch(() => null); if (f2) { flux.getTracks().forEach((t) => t.stop()); return f2; } }
  }
  return flux;
}
const micros = async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId && !/^(default|communications)$/.test(d.deviceId)).map((d, i) => ({ id: d.deviceId, nom: d.label || `Micro ${i + 1}` }));
async function problemeMicro(e) {
  const texte = ERREURS[e && e.name] || `Le micro ne démarre pas : ${(e && e.message) || e}`;
  if (e && e.name === "NotAllowedError" && /Windows/.test(navigator.userAgent)) {
    if (await notes.ui.confirm(texte, { title: "Micro bloqué", ok: "Ouvrir les réglages", cancel: "Fermer" })) notes.audio.openSettings();
  } else await notes.ui.alert(texte, { title: "Impossible d'enregistrer" });
}

let demarre = false;
async function demarrer() {
  if (enr || demarre) return;
  const n = notes.editor.note();
  const non = !n ? "Ouvre d'abord une note : le son sera rangé avec elle."
    : n.locked ? "Pas dans une note verrouillée : le son resterait lisible à côté d'elle. Utilise une autre note."
      : n.readonly ? "Cette note est en lecture seule." : !notes.images.allowed() ? "Ce type de fichier ne peut pas recevoir d'enregistrement. Utilise une note." : "";
  if (non) { notes.ui.toast(non, "info"); return; }
  demarre = true;
  const defaire = [];
  try {
    if (!notes.storage.get("accord")) {
      if (!await notes.ui.confirm("Demande d'abord l'accord de ton professeur et préviens les autres : on n'enregistre pas quelqu'un sans le lui dire.\n\nLe son reste sur ton ordinateur, à côté de ta note. Rien n'est envoyé.", { title: "Avant d'enregistrer un cours", ok: "J'ai l'accord, enregistrer" })) return;
      notes.storage.set("accord", true);
    }
    const prise = notes.audio.microphone();
    if (!prise) { notes.ui.toast("Le micro sert déjà (dictée). Arrête-la d'abord.", "info"); return; }
    defaire.push(() => prise.dispose());
    let flux;
    try { flux = await ouvrirMicro(notes.storage.get("micro")); } catch (e) { await problemeMicro(e); return; }
    defaire.push(() => flux.getTracks().forEach((t) => t.stop()));
    const { url } = await notes.lib("mp3");
    const ctx = new AudioContext({ latencyHint: "playback" });
    defaire.push(() => ctx.close());
    if (ctx.state !== "running") await Promise.race([ctx.resume(), new Promise((ok) => setTimeout(ok, 1500))]);
    await ctx.audioWorklet.addModule(url);
    const ouvrier = new Worker(url);
    defaire.push(() => ouvrier.terminate());
    const debit = DEBITS[notes.settings.get("qualite")] || DEBITS.normale;
    const canal = new MessageChannel();
    await new Promise((ok, ko) => {
      const t = setTimeout(() => ko(new Error("L'enregistrement n'a pas démarré.")), 15000);
      ouvrier.onmessage = (e) => { clearTimeout(t); if (e.data.ready) ok(); else ko(new Error(e.data.error)); };
      ouvrier.onerror = (e) => { clearTimeout(t); ko(new Error(e.message || "encodeur")); };
      ouvrier.postMessage({ start: { port: canal.port1, sampleRate: ctx.sampleRate, ...debit } }, [canal.port1]);
    });
    const noeud = new AudioWorkletNode(ctx, "capture", { numberOfInputs: 1, numberOfOutputs: 1 });
    noeud.port.postMessage({ port: canal.port2 }, [canal.port2]);
    const muet = ctx.createGain();
    muet.gain.value = 0;
    noeud.connect(muet).connect(ctx.destination);

    if ((notes.editor.note() || {}).id !== n.id) return; // autre note pendant ce temps
    const d = new Date(), z = (x) => String(x).padStart(2, "0"), h = z(d.getHours()), mn = z(d.getMinutes());
    const f = await notes.audio.create(`cours-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${h}h${mn}`);
    const texte = `Enregistrement du ${d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}, ${h} h ${mn}`;
    const run = (text, plus) => ({ text, b: false, i: false, u: false, ...plus });
    await notes.notes.insert([{ kind: "p", align: "left", runs: [run(texte, { link: `wiki:${f.src}` })] }, { kind: "p", align: "left", runs: [run(notes.notes.CARET)] }]);
    fermerLecture();
    const son = { src: f.src, info: { size: 0, path: "" }, duree: 0, debit: debit.bitrate, marques: [], edite: true };
    ctx.onstatechange = () => { if (enr && ctx.state !== "running" && ctx.state !== "closed") ctx.resume().catch(() => {}); };
    enr = { ...f, son, titre: n.title || "Sans titre", ctx, noeud, ouvrier, defaire, t: 0, a: performance.now(), pause: false, file: [], ecrit: 0, flux: null, eveil: notes.keepAwake() };
    noteId = n.id;
    sons.set(f.src, son);
    brancher(flux);
    ouvrier.onmessage = (e) => recevoir(e.data);
    enr.veille = setInterval(() => { if (enr && !enr.pause && performance.now() - enr.a > 5000) { enr.silence = Infinity; montrerEnr(0); } }, 2500);
    dessinerEnr();
    btn.update({ icon: "record", tooltip: "Arrêter l'enregistrement" });
    document.querySelector(`.ext-tb[data-ext="${notes.extension.id}"]`)?.classList.add("crs-on");
    bientot(0);
  } catch (e) {
    notes.ui.toast(`Impossible d'enregistrer : ${(e && e.message) || e}`, "error");
  } finally {
    demarre = false;
    if (!enr) defaire.reverse().forEach((f) => { try { f(); } catch { /* déjà fermé */ } });
  }
}

/** Relie un micro à l'enregistrement en cours (au départ, ou en changeant de micro). */
function brancher(flux) {
  const ancien = enr.flux, source = enr.ctx.createMediaStreamSource(flux);
  if (enr.source) enr.source.disconnect();
  source.connect(enr.noeud);
  enr.source = source;
  enr.flux = flux;
  enr.defaire.push(() => flux.getTracks().forEach((t) => t.stop()));
  if (ancien) ancien.getTracks().forEach((t) => t.stop());
  const piste = flux.getAudioTracks()[0];
  piste.addEventListener("ended", () => {
    if (!enr || enr.flux !== flux) return;
    pauser(true);
    notes.ui.toast("Le micro a été débranché : enregistrement en pause. Rebranche-le, puis choisis-le avec « Micro ».", "error");
  });
}

function recevoir(m) {
  if (!enr) return;
  if (m.error) { notes.ui.toast(`L'enregistrement s'est arrêté : ${m.error}`, "error"); finir(); return; }
  if (m.t != null) { enr.t = m.t; enr.a = performance.now(); enr.son.duree = m.t; }
  if (m.data && m.data.length) { enr.file.push(m.data); ecrire(); }
  if (m.end) { enr.fini = true; if (enr.surFin) enr.surFin(); }
  if (m.level != null) { enr.silence = m.level > 0.002 ? 0 : (enr.silence || 0) + 1; if (!document.hidden) montrerEnr(m.level); }
}
/** Ajoute au fichier ce qui attend. Le disque ne répond pas : rien n'est perdu, nouvel essai toutes les 3 s. */
function ecrire() {
  const e = enr;
  if (!e || e.ecriture) return;
  e.ecriture = (async () => {
    while (e.file.length && !e.perdu) {
      try {
        const n = await notes.audio.append(e, e.file[0]);
        e.file.shift();
        e.son.info.size = n;
        e.souci = "";
      } catch (err) {
        const texte = String((err && err.message) || err);
        if (!e.souci) notes.ui.toast(`${texte}. Le son attend en mémoire, nouvel essai dans un instant.`, "error");
        e.souci = "Le disque ne répond pas, nouvel essai…";
        if (/n'existe plus/.test(texte)) { e.perdu = true; break; } // note supprimée pour de bon
        await new Promise((ok) => setTimeout(ok, 3000));
      }
    }
    if (performance.now() - (e.tTable || 0) > 10000 || e.fini) { e.tTable = performance.now(); await sauverMoments(e); }
  })().finally(() => { e.ecriture = null; if (e.surEcrit) e.surEcrit(); });
}
async function sauverMoments(e) {
  if (noteId === e.noteId) suivre();
  await notes.audio.saveTable(e, table(e.son)).catch(() => {});
}
const maintenant = () => enr.t + (enr.pause ? 0 : Math.min(1, (performance.now() - enr.a) / 1000));

/** On vient d'écrire : la ligne du curseur retient ce moment (le premier seulement). */
function noter() {
  const l = ligneDe(getSelection().anchorNode);
  if (!l || !texteDe(l)) return;
  const m = enr.son.marques.find((x) => x.el === l);
  if (m) return;
  if (l.querySelector(`a[href="wiki:${CSS.escape(enr.src)}"]`)) return;
  // le même texte qu'un moment dont la ligne vient d'être refaite (liste, titre…) : c'est elle
  suivre();
  if (enr.son.marques.some((x) => x.el === l)) return;
  enr.son.marques.push({ t: maintenant(), n: lignes().indexOf(l), x: texteDe(l), el: l });
}

function pauser(v) {
  if (!enr || enr.pause === v) return;
  enr.pause = v;
  enr.t = enr.son.duree;
  enr.a = performance.now();
  enr.ouvrier.postMessage({ pause: v });
  dessinerEnr();
}
function dessinerEnr() {
  barre.hidden = false;
  barre.className = `crs-barre${enr.pause ? " crs-pause" : ""}`;
  barre.setAttribute("aria-label", "Enregistrement");
  barre.innerHTML = `<span class="crs-point"></span><span class="crs-t crs-now"></span><span class="crs-niveau" data-tip="Niveau du micro"><i></i></span>
    ${bouton("pause", enr.pause ? ROND : PAUSE, enr.pause ? "Reprendre" : "Mettre en pause")}${bouton("arreter", STOP, "Arrêter et garder l'enregistrement", "crs-fort")}
    <span class="crs-dit" role="status"></span><span class="crs-esp"></span><button type="button" class="crs-nom" data-a="aller" data-tip="Revenir à la note"></button>${bouton("micro", "Micro", "Choisir le micro")}`;
  q(".crs-nom").textContent = enr.titre;
  montrerEnr(0);
}
function montrerEnr(niveau) {
  const now = q(".crs-now"), dit = q(".crs-dit");
  if (!now || lecture) return;
  const t = duree(enr.t);
  if (now.textContent !== t) now.textContent = t;
  q(".crs-niveau i").style.transform = `scaleX(${enr.pause ? 0 : Math.min(1, Math.sqrt(niveau)).toFixed(2)})`;
  // ~11 niveaux par seconde : 4 s sans aucun son
  const d = enr.souci || (enr.pause ? "En pause" : enr.silence > 45 ? "Le micro n'entend rien" : "");
  if (dit.textContent !== d) dit.textContent = d;
  q(".crs-nom").hidden = noteId === enr.noteId;
}

/** Arrête, écrit la fin et la table. `vite` : Notes se ferme, on n'attend pas un disque absent. */
async function terminer(vite = false) {
  const e = enr;
  if (!e || e.arret) return e ? e.arret : undefined;
  e.arret = (async () => {
    barre.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    await new Promise((ok) => { e.surFin = ok; e.ouvrier.postMessage({ end: true }); setTimeout(ok, 4000); });
    const limite = performance.now() + (vite ? 4000 : 60000);
    while ((e.file.length || e.ecriture) && !e.perdu && performance.now() < limite) { ecrire(); await Promise.race([e.ecriture, new Promise((ok) => setTimeout(ok, 500))]); }
    await sauverMoments(e);
    finir();
    if (e.file.length) notes.ui.toast("Les dernières secondes n'ont pas pu être écrites : le disque ne répond pas.", "error");
    else if (!vite) notes.ui.toast(`Cours enregistré (${duree(e.son.duree)}). Clique dans la marge d'une ligne pour réécouter ce moment.`, "ok");
  })();
  return e.arret;
}
function finir() {
  const e = enr;
  if (!e) return;
  enr = null;
  clearInterval(e.veille);
  e.defaire.reverse().forEach((f) => { try { f(); } catch { /* déjà fermé */ } });
  e.eveil.dispose();
  barre.hidden = true;
  btn.update({ icon: "record", tooltip: "Enregistrer le cours (son)" });
  document.querySelector(`.ext-tb[data-ext="${notes.extension.id}"]`)?.classList.remove("crs-on");
  // relu depuis le disque : chemin et taille
  if (sons.get(e.src) === e.son) notes.audio.info(e.noteId, [e.src]).then(([i]) => { e.son.info = i; placer(); }).catch(() => {});
}
async function changerMicro() {
  const l = await micros().catch(() => []);
  if (!l.length) { notes.ui.toast("Aucun autre micro trouvé.", "info"); return; }
  const actuel = enr && enr.flux.getAudioTracks()[0].label;
  const c = await notes.ui.pick(l.map((m) => ({ label: m.nom, description: m.nom === actuel ? "utilisé en ce moment" : "", value: m })), { placeholder: "Quel micro ?" });
  if (!c) return;
  notes.storage.set("micro", c);
  if (!enr) { notes.ui.toast(`Micro choisi : ${c.nom}`, "ok"); return; }
  try { const f = await ouvrirMicro(c); if (enr) brancher(f); else f.getTracks().forEach((t) => t.stop()); } catch (e) { problemeMicro(e); }
}

const gestes = {
  jouer: basculer,
  arriere: () => { audio.currentTime = Math.max(0, audio.currentTime - 10); suivreLecture(); },
  avant: () => { audio.currentTime = Math.min(totalLu(), audio.currentTime + 10); suivreLecture(); },
  vite: () => { vitesse = VITESSES[(VITESSES.indexOf(vitesse) + 1) % VITESSES.length]; audio.playbackRate = audio.defaultPlaybackRate = vitesse; notes.storage.set("vitesse", vitesse); montrerVitesse(); },
  fermer: fermerLecture,
  pause: () => pauser(!enr.pause),
  arreter: () => terminer(),
  aller: () => { if (enr) notes.notes.open(enr.noteId).catch(() => {}); },
  micro: changerMicro,
};

async function basculerEnr() {
  if (!enr) { demarrer(); return; }
  if (await notes.ui.confirm(`Durée : ${duree(enr.t)}.`, { title: "Arrêter l'enregistrement ?", ok: "Arrêter et garder", cancel: "Continuer" })) terminer();
}

// Ctrl+clic sur le lien : lu ici s'il est dans la note, sinon par l'application de l'ordinateur
notes.viewers.register({ extensions: ["mp3", "m4a", "wav", "ogg", "opus", "aac", "flac"], open(chemin) {
  const nom = (p) => String(p).split(/[\\/]/).pop(), son = [...sons.values()].find((s) => s.info && nom(s.info.path) === nom(chemin));
  if (son && !(enr && enr.son === son)) ecouter(son, son.reprise || 0); else if (!son) return false; // le lecteur de Notes
} });

notes.ui.addStyle(".ext-tb.crs-on { color: var(--danger); }");
const btn = notes.toolbar.add({ icon: "record", tooltip: "Enregistrer le cours (son)", onClick: basculerEnr });
notes.commands.register("enregistrer", "Cours : enregistrer le son / arrêter", basculerEnr, { key: "Ctrl+Alt+Maj+E" });
notes.commands.register("pause", "Cours : mettre l'enregistrement en pause / reprendre", () => (enr ? pauser(!enr.pause) : notes.ui.toast("Aucun enregistrement en cours.", "info")));
notes.commands.register("ecouter", "Cours : écouter à partir de la ligne du curseur / pause", () => (lecture ? basculer() : ecouterIci()), { key: "Ctrl+Alt+Maj+P" });
notes.commands.register("ligne", "Cours : aller au moment de la ligne du curseur", ecouterIci);
notes.commands.register("micro", "Cours : choisir le micro", async () => {
  if (!enr) { try { (await ouvrirMicro()).getTracks().forEach((t) => t.stop()); } catch (e) { problemeMicro(e); return; } } // les noms ne sont donnés qu'après l'autorisation
  changerMicro();
});

// note verrouillée : on arrête, et le texte des lignes est oublié (Notes l'a déjà retiré du fichier)
notes.on("lock", (n) => {
  if (noteId === n.id) secret = true;
  if (enr && enr.noteId === n.id) { enr.son.marques.forEach((m) => { m.x = ""; }); terminer(); }
  if (noteId === n.id) for (const s of sons.values()) s.marques.forEach((m) => { m.x = ""; });
  bientot(0);
});
notes.window.onClosing(async () => {
  if (!enr) { garder(); return true; }
  if (!await notes.ui.confirm("Le cours est encore en train d'être enregistré.", { title: "Fermer Notes ?", ok: "Arrêter, garder et fermer", cancel: "Continuer d'enregistrer" })) return false;
  await terminer(true);
  return true;
});

function deactivate() {
  if (enr) terminer(true); // la fin est écrite par des commandes déjà lancées
  garder();
  fermerLecture();
  vigie.disconnect(); tailles.disconnect();
  clearTimeout(tSuivi); clearTimeout(tGarde);
  page.removeEventListener("input", surFrappe);
  marge.remove(); barre.remove();
}

bientot(300);
