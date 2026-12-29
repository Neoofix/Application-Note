// Devoirs et emploi du temps — extension officielle de Notes (par Neoofix).
// Tout est dans notes.storage (« donnees ») ; chaque changement passe par `changer` (annulable).

/* ================== dates et calculs (sans interface) ================== */
const p2 = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const deIso = (s) => { const [a, m, j] = s.split("-").map(Number); return new Date(a, m - 1, j, 12); }; // midi : aucun souci d'heure d'été
const plus = (s, n) => { const d = deIso(s); d.setDate(d.getDate() + n); return iso(d); };
const ecart = (a, b) => Math.round((deIso(b) - deIso(a)) / 86400000);
const jourSem = (s) => deIso(s).getDay() || 7; // 1 = lundi … 7 = dimanche
const lundi = (s) => plus(s, 1 - jourSem(s));
const estDate = (s) => typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s) && iso(deIso(s)) === s;
const estHeure = (s) => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const minutes = (h) => +h.slice(0, 2) * 60 + +h.slice(3);
const heure = (m) => `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
const plier = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
/** Semaine « A » ou « B » d'une date (ref : le lundi d'une semaine A). */
const semaineDe = (date, ref) => (((Math.round(ecart(ref, lundi(date)) / 7) % 2) + 2) % 2 ? "B" : "A");
/** Cours d'une date, dans l'ordre. */
const coursDu = (D, date) => D.cours.filter((c) => c.jour === jourSem(date) && (!c.sem || !D.ab || c.sem === semaineDe(date, D.ref))).sort((a, b) => a.debut.localeCompare(b.debut));
/** Prochain cours d'une matière après cette date, ou null. */
function prochain(D, matiere, date) {
  for (let i = 1; i <= 21; i++) { const j = plus(date, i), c = coursDu(D, j).find((x) => plier(x.matiere) === plier(matiere)); if (c) return { date: j, cours: c }; }
  return null;
}
/** Cours qui se chevauchent : chacun reçoit sa colonne { c, col, nb }. */
function ranger(l) {
  const out = []; let groupe = [], fin = -1;
  const clore = () => { const nb = Math.max(0, ...groupe.map((x) => x.col)) + 1; for (const x of groupe) x.nb = nb; out.push(...groupe); groupe = []; };
  for (const c of l) {
    const d = minutes(c.debut);
    if (d >= fin && groupe.length) clore();
    const pris = groupe.filter((x) => minutes(x.c.fin) > d).map((x) => x.col);
    let col = 0; while (pris.includes(col)) col++;
    groupe.push({ c, col });
    fin = Math.max(groupe.length > 1 ? fin : -1, minutes(c.fin));
  }
  if (groupe.length) clore();
  return out;
}
/** Données relues : tout ce qui est abîmé est laissé de côté. */
function nettoyer(d) {
  const o = d && typeof d === "object" ? d : {}, txt = (x, n) => (typeof x === "string" ? x.slice(0, n) : ""), l = (x) => (Array.isArray(x) ? x.filter((y) => y && typeof y === "object") : []);
  const ids = new Set(), id = (x) => { let i = typeof x === "string" && x && !ids.has(x) ? x.slice(0, 40) : nouvelId(); while (ids.has(i)) i = nouvelId(); ids.add(i); return i; };
  return {
    v: 1, ab: o.ab === true, ref: estDate(o.ref) ? lundi(o.ref) : lundi(iso(new Date())),
    cours: l(o.cours).filter((c) => txt(c.matiere, 80).trim() && Number.isInteger(c.jour) && c.jour >= 1 && c.jour <= 7 && estHeure(c.debut) && estHeure(c.fin) && c.debut < c.fin).slice(0, 400).map((c) => ({ id: id(c.id), matiere: txt(c.matiere, 80).trim(), jour: c.jour, debut: c.debut, fin: c.fin, salle: txt(c.salle, 60), prof: txt(c.prof, 80), sem: c.sem === "A" || c.sem === "B" ? c.sem : "" })),
    travaux: l(o.travaux).filter((t) => estDate(t.date) && (txt(t.titre, 200).trim() || txt(t.matiere, 80).trim())).slice(-3000).map((t) => ({ id: id(t.id), type: t.type === "examen" ? "examen" : "devoir", matiere: txt(t.matiere, 80).trim(), titre: txt(t.titre, 200).trim(), date: t.date, details: txt(t.details, 4000), coef: txt(t.coef, 12), fait: t.fait === true })),
    couleurs: Object.fromEntries(Object.entries(o.couleurs && typeof o.couleurs === "object" ? o.couleurs : {}).filter(([, c]) => Number.isInteger(c) && c >= 0 && c < 8)),
  };
}
const nouvelId = () => Math.random().toString(36).slice(2, 10);
/** Rappels à montrer maintenant : { quoi: "demain" | "aujourd'hui", travaux, bientot }, ou null. `vus` : { soir, matin } = derniers jours rappelés. */
function aRappeler(D, maintenant, vus, h, avant) {
  const auj = iso(maintenant), soir = `${p2(maintenant.getHours())}:${p2(maintenant.getMinutes())}` >= h;
  const pour = (j) => D.travaux.filter((t) => !t.fait && t.date === j);
  if (soir) {
    if (vus.soir === auj) return null;
    const travaux = pour(plus(auj, 1)), bientot = avant > 1 ? D.travaux.filter((t) => t.type === "examen" && !t.fait && t.date === plus(auj, avant)) : [];
    return { quoi: "demain", travaux, bientot, vus: { soir: auj, matin: auj } };
  }
  // le rappel d'hier soir n'a pas pu partir : ce qui est pour aujourd'hui
  if (vus.matin === auj || vus.soir === plus(auj, -1)) return null;
  return { quoi: "aujourd'hui", travaux: pour(auj), bientot: avant > 1 ? D.travaux.filter((t) => t.type === "examen" && !t.fait && t.date === plus(auj, avant - 1)) : [], vus: { soir: vus.soir, matin: auj } };
}
/* ================== fin des calculs ================== */

let D = nettoyer(notes.storage.get("donnees", null));
const historique = [];
/** Change les données : `texte` s'affiche avec « Annuler ». */
function changer(texte, fn) {
  const avant = JSON.stringify(D);
  fn();
  const apres = JSON.stringify(D);
  if (apres === avant) return true;
  if (apres.length > 900000) { D = nettoyer(JSON.parse(avant)); notes.toast("L'agenda est plein. Supprime d'anciens devoirs.", "error"); return false; }
  historique.push(avant);
  if (historique.length > 30) historique.shift();
  notes.storage.set("donnees", D);
  message = texte;
  dessinerBarre();
  prevenir();
  return true;
}
function annuler() {
  if (!historique.length) return;
  D = nettoyer(JSON.parse(historique.pop()));
  notes.storage.set("donnees", D);
  message = "Annulé.";
  dessinerBarre(); dessiner(); prevenir();
}
/** Le calendrier montre aussi ces données. */
const prevenir = () => dispatchEvent(new CustomEvent("notes-share", { detail: notes.extension.id }));

const ech = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const aujourdhui = () => iso(new Date());
const JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const maj = (s) => s[0].toUpperCase() + s.slice(1);
const enClair = (s, court = false) => deIso(s).toLocaleDateString("fr-FR", court ? { weekday: "short", day: "numeric", month: "short" } : { weekday: "long", day: "numeric", month: "long" });
function quand(s) { const n = ecart(aujourdhui(), s); return n === 0 ? "aujourd'hui" : n === 1 ? "demain" : n === -1 ? "hier" : n > 1 && n < 7 ? `${JOURS[jourSem(s) - 1]}` : enClair(s, true); }
const Moyennes = () => (notes.share && notes.share.get("neoofix.moyennes")) || null, Fiches = () => (notes.share && notes.share.get("neoofix.fiches")) || null;
const essayer = (fn, sinon) => { try { return fn() ?? sinon; } catch { return sinon; } };
/** Matières connues : celles de Moyennes, de l'emploi du temps et des devoirs. */
function matieres() {
  const m = new Map();
  for (const x of [...essayer(() => Moyennes()?.matieres().map((y) => y.nom), []), ...D.cours.map((c) => c.matiere), ...D.travaux.map((t) => t.matiere)]) if (x && !m.has(plier(x))) m.set(plier(x), x);
  return [...m.values()].sort((a, b) => a.localeCompare(b, "fr"));
}
/** Couleur d'une matière : celle choisie ici, sinon celle de Moyennes, sinon d'après son nom. */
function couleur(nom) {
  const k = plier(nom);
  if (k in D.couleurs) return D.couleurs[k];
  const m = essayer(() => Moyennes()?.matieres().find((x) => plier(x.nom) === k), null);
  if (m) return m.couleur % 8;
  let h = 0; for (const c of k) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 8;
}
const pastille = (nom) => (nom ? `<i class="agd-p agd-c${couleur(nom)}"></i>` : "");
/** Examen passé dont la note n'est pas encore dans Moyennes. */
const noteAttendue = (t) => t.type === "examen" && !t.fait && t.date < aujourdhui() && !essayer(() => Moyennes()?.dejaNotee(t), false);
/** Un examen passé n'est jamais « en retard » : il est fini, ou sa note est attendue. */
const fini = (t) => t.fait || (t.type === "examen" && t.date < aujourdhui() && !(Moyennes() && noteAttendue(t)));

/* ================== fenêtre ================== */
notes.ui.addStyle(`
.agd { display: flex; flex-direction: column; height: min(660px, calc(100vh - 176px)); min-height: 270px; font: 13.5px/1.5 var(--font); color: var(--text); } .agd h4 { margin: 0; font: 600 14px var(--display); } .agd p { margin: 0; } .agd-aide { color: var(--muted); font-size: 12.5px; }
.agd-c0 { --c: #257de0; } .agd-c1 { --c: #f47230; } .agd-c2 { --c: #00b894; } .agd-c3 { --c: #f2a600; } .agd-c4 { --c: #ee7fac; } .agd-c5 { --c: #008a17; } .agd-c6 { --c: #6a4ce2; } .agd-c7 { --c: #ec4647; }
html.dark .agd-c0 { --c: #338ced; } html.dark .agd-c1 { --c: #e76624; } html.dark .agd-c2 { --c: #00a888; } html.dark .agd-c3 { --c: #d28e05; } html.dark .agd-c4 { --c: #e24d8b; } html.dark .agd-c5 { --c: #0aac23; } html.dark .agd-c6 { --c: #9887ef; } html.dark .agd-c7 { --c: #eb6263; }
.agd-p { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: var(--c); flex: none; }
.agd-b { height: 34px; padding: 0 14px; border: 1px solid var(--line-2); border-radius: 9px; background: var(--surface-2); color: var(--text); font: 600 13px var(--font); cursor: pointer; white-space: nowrap; } .agd-b:hover { border-color: var(--accent); } .agd-b:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; } .agd-b:disabled { opacity: .4; pointer-events: none; }
.agd-b.pr { background: var(--accent); border-color: transparent; color: var(--accent-ink); } .agd-b.pr:hover { filter: brightness(1.07); } .agd-b.nu { height: 28px; padding: 0 8px; border-color: transparent; background: transparent; color: var(--muted); font-weight: 500; } .agd-b.nu:hover { background: var(--surface-3); color: var(--text); } .agd-b.nu.danger:hover { color: var(--danger); }
.agd-haut { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 6px 8px; flex: none; border-bottom: 1px solid var(--line-2); } .agd-haut > span { flex: 1; } .agd-haut .agd-b { margin-bottom: 7px; } .agd-ong button { padding: 8px 13px 9px; margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--muted); font: 600 13px var(--font); cursor: pointer; } .agd-ong button:hover, .agd-ong button.on { color: var(--text); } .agd-ong button.on { border-bottom-color: var(--accent); } .agd-ong button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.agd-corps { flex: 1; min-height: 0; overflow: auto; padding: 14px 2px 6px; }
.agd-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 10px; } .agd-nav h4 { margin-right: auto; } .agd-nav .agd-b { height: 30px; padding: 0 10px; } .agd-nav .agd-b.nu { height: 28px; }
.agd-sem { display: grid; grid-template-columns: 46px repeat(var(--n), minmax(96px, 1fr)); min-width: calc(46px + var(--n) * 96px); }
.agd-t { padding: 4px 6px 7px; text-align: center; color: var(--muted); font-size: 12.5px; border-bottom: 1px solid var(--line-2); position: sticky; top: -14px; z-index: 3; background: var(--surface); } .agd-t b { display: block; color: var(--text); font: 600 15px var(--display); } .agd-t.auj, .agd-t.auj b { color: var(--accent-text); }
.agd-w { padding: 5px 4px; border-left: 1px solid var(--line); border-bottom: 1px solid var(--line-2); display: flex; flex-direction: column; gap: 3px; min-width: 0; } .agd-w.h { border-left: 0; }
.agd-w button { display: flex; align-items: center; gap: 5px; width: 100%; padding: 3px 5px; border: 1px solid var(--line-2); border-radius: 6px; background: transparent; color: var(--text); font: 12px/1.35 var(--font); text-align: left; cursor: pointer; } .agd-w button span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .agd-w button.ex { border-color: var(--c); font-weight: 600; } .agd-w button.fait { opacity: .5; } .agd-w button.fait span { text-decoration: line-through; } .agd-w button:hover, .agd-w button:focus-visible { border-color: var(--accent); outline: none; }
.agd-g { position: relative; border-left: 1px solid var(--line); background-image: linear-gradient(var(--line) 1px, transparent 1px); background-size: 100% var(--h); cursor: pointer; } .agd-g.h { border-left: 0; background: none; cursor: default; color: var(--muted); font-size: 12px; } .agd-g.h span { position: absolute; right: 8px; transform: translateY(-1px); }
.agd-co { position: absolute; display: flex; flex-direction: column; justify-content: flex-start; padding: 2px 5px 2px 9px; border: 1px solid var(--line-2); border-radius: 7px; background: var(--surface-2); color: var(--text); font: 12px/1.25 var(--font); text-align: left; overflow: hidden; cursor: pointer; } .agd-co > * { width: 100%; flex: none; } .agd-co::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 4px; background: var(--c); } .agd-co b { display: block; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .agd-co small { display: block; font-size: 12px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .agd-co:hover, .agd-co:focus-visible { border-color: var(--accent); outline: none; z-index: 2; }
.agd-now { position: absolute; left: 0; right: 0; height: 2px; background: var(--danger); pointer-events: none; z-index: 1; }
.agd-l h5 { margin: 18px 0 4px; font: 600 13px var(--display); color: var(--muted); } .agd-l h5:first-child { margin-top: 0; } .agd-l h5.tard { color: var(--danger); }
.agd-r { display: flex; align-items: center; gap: 10px; padding: 7px 4px; border-bottom: 1px solid var(--line); } .agd-r input { width: 17px; height: 17px; margin: 0; accent-color: var(--accent); flex: none; cursor: pointer; } .agd-r .q { flex: 1; min-width: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere; } .agd-r .q:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 4px; } .agd-r .q b { font-weight: 600; } .agd-r .q small { display: block; font-size: 12.5px; color: var(--muted); white-space: pre-line; } .agd-r time { color: var(--muted); font-size: 12.5px; white-space: nowrap; } .agd-r.fait .q { opacity: .55; text-decoration: line-through; } .agd-ex { padding: 1px 6px; border: 1px solid var(--c); border-radius: 5px; font-size: 12px; font-weight: 600; }
.agd-vide { max-width: 520px; margin: 30px auto; text-align: center; } .agd-vide h4 { font-size: 17px; margin-bottom: 8px; } .agd-vide p { color: var(--muted); margin-bottom: 14px; }
.agd-f { max-width: 560px; display: grid; grid-template-columns: repeat(6, 1fr); gap: 12px; } .agd-f > * { grid-column: span 6; } .agd-f .c3 { grid-column: span 3; } .agd-f .c2 { grid-column: span 2; } .agd-f h4 { font-size: 16px; } .agd-f label, .agd-f .l { display: grid; gap: 4px; font-size: 12.5px; color: var(--muted); align-content: start; }
.agd-f :is(input, select, textarea) { width: 100%; box-sizing: border-box; height: 35px; padding: 0 10px; border: 1px solid var(--line-2); border-radius: 9px; background: var(--surface-2); color: var(--text); font: 13.5px var(--font); } .agd-f textarea { height: 74px; padding: 8px 10px; resize: vertical; } .agd-f :is(input, select, textarea):focus { outline: 2px solid var(--accent); outline-offset: -1px; } .agd-f .er { color: var(--danger); font-size: 13px; min-height: 20px; }
.agd-seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: 9px; background: var(--surface-2); justify-self: start; } .agd-seg button { padding: 5px 13px; border: 0; border-radius: 7px; background: transparent; color: var(--muted); font: 600 13px var(--font); cursor: pointer; } .agd-seg button.on { background: var(--surface); color: var(--text); box-shadow: 0 0 0 1px var(--line-2); } .agd-seg button:focus-visible, .agd-coul button:focus-visible { outline: 2px solid var(--accent); }
.agd-coul { display: flex; gap: 7px; height: 35px; align-items: center; } .agd-coul button { width: 22px; height: 22px; padding: 0; border: 0; border-radius: 50%; background: var(--c); cursor: pointer; } .agd-coul button.on { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--text); }
.agd-pied { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; } .agd-pied span { flex: 1; } .agd-dates { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
.agd-msg { display: flex; align-items: center; gap: 10px; flex: none; margin-top: 8px; padding: 5px 6px 5px 13px; border-radius: 9px; background: var(--surface-2); font-size: 13px; } .agd-msg span { flex: 1; }
@media (max-width: 640px) { .agd-f .c3, .agd-f .c2 { grid-column: span 6; } }
`);
let racine = null, fermerFenetre = null, message = "";
/** f : formulaire affiché à la place des onglets { quoi: "travail" | "cours", v, erreur, auto } */
const vue = { onglet: "semaine", lundi: lundi(aujourdhui()), f: null, faits: false };
const btn = (a, t, cls = "", plus_ = "") => `<button type="button" class="agd-b ${cls}" data-a="${a}" ${plus_}>${t}</button>`;
const PX = 52; // hauteur d'une heure

function pageSemaine() {
  const l0 = vue.lundi, auj = aujourdhui();
  if (!D.cours.length && !D.travaux.length) return `<div class="agd-vide"><h4>Ton emploi du temps</h4><p>Entre tes cours une seule fois : ils reviennent chaque semaine. Ensuite, clique sur une heure vide pour en ajouter un autre.</p>${btn("cours", "Ajouter un cours", "pr")} ${btn("travail", "Ajouter un devoir")}</div>`;
  const jours = Array.from({ length: 7 }, (_, i) => plus(l0, i)), aff = jours.filter((j, i) => i < 5 || coursDu(D, j).length || D.travaux.some((t) => t.date === j) || (j === auj && i > 4));
  const cs = D.cours, h0 = Math.floor(Math.min(8 * 60, ...cs.map((c) => minutes(c.debut))) / 60), h1 = Math.ceil(Math.max(16 * 60, ...cs.map((c) => minutes(c.fin))) / 60);
  const fin = plus(l0, 6), m = new Date().getHours() * 60 + new Date().getMinutes(), y = (x) => ((x - h0 * 60) / 60) * PX;
  const travaux = aff.map((j) => D.travaux.filter((t) => t.date === j).sort((a, b) => (a.type === b.type ? 0 : a.type === "examen" ? -1 : 1)));
  return `<div class="agd-nav"><h4>${deIso(l0).getMonth() === deIso(fin).getMonth() ? `${deIso(l0).getDate()} au ${deIso(fin).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}` : `${deIso(l0).toLocaleDateString("fr-FR", { day: "numeric", month: "long" })} au ${deIso(fin).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}`}${D.ab ? `, semaine ${semaineDe(l0, D.ref)}` : ""}</h4>
    ${D.ab ? btn("inverser", `C'est une semaine ${semaineDe(l0, D.ref) === "A" ? "B" : "A"} ?`, "nu") + btn("ab", "Ne plus utiliser A / B", "nu") : btn("ab", "J'ai des semaines A et B", "nu")}
    ${btn("sem", "‹", "", `data-n="-1" aria-label="Semaine d'avant"`)}${btn("sem", "Aujourd'hui", "", `data-n="0"`)}${btn("sem", "›", "", `data-n="1" aria-label="Semaine d'après"`)}</div>
    <div class="agd-sem" style="--n:${aff.length};--h:${PX}px"><div class="agd-t"></div>${aff.map((j) => `<div class="agd-t ${j === auj ? "auj" : ""}"${j === auj ? ` aria-current="date"` : ""}>${maj(JOURS[jourSem(j) - 1])}<b>${deIso(j).getDate()}</b></div>`).join("")}
    <div class="agd-w h"></div>${travaux.map((l) => `<div class="agd-w">${l.map((t) => `<button type="button" class="${t.type === "examen" ? "ex" : ""} ${fini(t) ? "fait" : ""} agd-c${couleur(t.matiere)}" data-a="travail" data-id="${t.id}" data-tip="${ech(`${t.type === "examen" ? "Examen" : "Devoir"} : ${[t.matiere, t.titre].filter(Boolean).join(", ")}`)}">${pastille(t.matiere)}<span>${ech(t.titre || t.matiere)}</span></button>`).join("")}</div>`).join("")}
    <div class="agd-g h" style="height:${(h1 - h0) * PX}px">${Array.from({ length: h1 - h0 }, (_, i) => `<span style="top:${i * PX}px">${h0 + i} h</span>`).join("")}</div>
    ${aff.map((j) => `<div class="agd-g" data-jour="${jourSem(j)}" data-h0="${h0}">${ranger(coursDu(D, j)).map(({ c, col, nb }) => {
      const h = y(minutes(c.fin)) - y(minutes(c.debut));
      return `<button type="button" class="agd-co agd-c${couleur(c.matiere)}" data-a="cours" data-id="${c.id}" style="top:${y(minutes(c.debut)) + 1}px;height:${Math.max(h - 2, 18)}px;left:calc(${(col / nb) * 100}% + 2px);width:calc(${100 / nb}% - 4px)" aria-label="${ech(`${c.matiere}, ${JOURS[c.jour - 1]} de ${c.debut} à ${c.fin}${c.salle ? `, salle ${c.salle}` : ""}`)}"><b>${ech(c.matiere)}</b>${h >= 38 ? `<small>${c.debut} – ${c.fin}</small>` : ""}${h >= 54 && (c.salle || c.prof) ? `<small>${ech([c.salle, c.prof].filter(Boolean).join(" · "))}</small>` : ""}</button>`;
    }).join("")}${j === auj && m > h0 * 60 && m < h1 * 60 ? `<div class="agd-now" style="top:${y(m)}px"></div>` : ""}</div>`).join("")}</div>`;
}

const parDate = (a, b) => a.date.localeCompare(b.date) || (a.type === b.type ? a.matiere.localeCompare(b.matiere, "fr") : a.type === "examen" ? -1 : 1);
function ligne(t) {
  const ex = t.type === "examen", att = noteAttendue(t) && Moyennes(), avenir = t.date >= aujourdhui();
  return `<div class="agd-r ${fini(t) ? "fait" : ""}">${ex ? "" : `<input type="checkbox" data-a="fait" data-id="${t.id}" ${t.fait ? "checked" : ""} aria-label="Fait : ${ech(t.titre || t.matiere)}">`}${pastille(t.matiere)}
    <button type="button" class="q" data-a="travail" data-id="${t.id}">${ex ? `<span class="agd-ex agd-c${couleur(t.matiere)}">Examen</span> ` : ""}${t.matiere ? `<b>${ech(t.matiere)}</b>${t.titre ? " : " : ""}` : ""}${ech(t.titre)}${t.details ? `<small>${ech(t.details.length > 200 ? `${t.details.slice(0, 200)}…` : t.details)}</small>` : ""}</button>
    ${att ? btn("note", "Entrer la note", "pr", `data-id="${t.id}"`) + btn("sansNote", "Pas de note", "nu", `data-id="${t.id}"`) : ""}${ex && avenir && Fiches() && t.matiere ? btn("reviser", "Réviser", "nu", `data-id="${t.id}" data-tip="Ouvrir les fiches de cette branche"`) : ""}<time datetime="${t.date}">${ech(quand(t.date))}</time></div>`;
}
function pageListe() {
  const auj = aujourdhui(), l = [...D.travaux].sort(parDate), aFaire = l.filter((t) => !fini(t)), faits = l.filter(fini).reverse();
  if (!l.length) return `<div class="agd-vide"><h4>Rien de prévu</h4><p>Ajoute tes devoirs et tes examens. Notes te prévient la veille.</p>${btn("travail", "Ajouter un devoir", "pr")}</div>`;
  const g = [["Notes à entrer", (t) => t.type === "examen" && t.date < auj], ["En retard", (t) => t.date < auj, "tard"], ["Aujourd'hui", (t) => t.date === auj], ["Demain", (t) => t.date === plus(auj, 1)], ["Dans les 7 jours", (t) => t.date <= plus(auj, 7)], ["Plus tard", () => true]];
  let reste = aFaire;
  const html = g.map(([titre, f, cls]) => { const x = reste.filter(f); reste = reste.filter((t) => !f(t)); return x.length ? `<h5 class="${cls || ""}">${titre}</h5>${x.map(ligne).join("")}` : ""; }).join("");
  return `<div class="agd-l">${html || `<div class="agd-vide"><h4>Tout est fait</h4><p>Plus aucun devoir en attente.</p></div>`}${faits.length ? `<h5>${btn("faits", `${vue.faits ? "▾" : "▸"} Terminés (${faits.length})`, "nu", `aria-expanded="${vue.faits}"`)}</h5>${vue.faits ? faits.slice(0, 100).map(ligne).join("") : ""}` : ""}</div>`;
}

const listeMat = () => `<datalist id="agdMat">${matieres().map((m) => `<option value="${ech(m)}">`).join("")}</datalist>`;
const seg = (nom, l, v) => `<div class="agd-seg" role="group">${l.map(([x, t]) => `<button type="button" data-a="seg" data-n="${nom}" data-v="${x}" class="${v === x ? "on" : ""}" aria-pressed="${v === x}">${t}</button>`).join("")}</div>`;
function pageForm() {
  const { quoi, v, erreur } = vue.f, champ = (n, t, type = "text", cls = "", plus_ = "") => `<label class="${cls}">${t}<input type="${type}" data-c="${n}" value="${ech(v[n])}" ${plus_}></label>`;
  const pied = `<div class="er" role="alert">${ech(erreur || "")}</div><div class="agd-pied">${v.id ? btn("supprimer", "Supprimer", "nu danger") : ""}<span></span>${btn("retour", "Annuler")}${quoi === "cours" && !v.id ? btn("encore", "Enregistrer et ajouter le suivant") : ""}${btn("ok", "Enregistrer", "pr")}</div>`;
  if (quoi === "travail") {
    const p = v.matiere.trim() && prochain(D, v.matiere, aujourdhui()), d = [["Demain", plus(aujourdhui(), 1)], ...(p ? [[`Prochain cours (${quand(p.date)})`, p.date]] : []), ["Dans une semaine", plus(aujourdhui(), 7)]];
    return `<div class="agd-f"><h4>${v.id ? "Modifier" : "Ajouter"}</h4>${seg("type", [["devoir", "Devoir"], ["examen", "Examen"]], v.type)}
      ${champ("matiere", "Matière", "text", "c3", `list="agdMat" maxlength="80" autocomplete="off"`)}${champ("titre", v.type === "examen" ? "Sujet" : "Quoi", "text", "c3", `maxlength="200" placeholder="${v.type === "examen" ? "Chapitre 3" : "Exercices 4 et 5"}"`)}
      <div class="l c3">${v.type === "examen" ? "Le" : "Pour le"}<input type="date" data-c="date" value="${ech(v.date)}" aria-label="Date"><div class="agd-dates">${d.map(([t, x]) => btn("date", t, "nu", `data-v="${x}"`)).join("")}</div></div>
      ${v.type === "examen" ? champ("coef", "Coefficient", "text", "c3", `maxlength="12" placeholder="1" inputmode="decimal"`) : `<div class="c3"></div>`}<label>Détails<textarea data-c="details" maxlength="4000">${ech(v.details)}</textarea></label>${pied}${listeMat()}</div>`;
  }
  return `<div class="agd-f"><h4>${v.id ? "Modifier le cours" : "Nouveau cours"}</h4>${champ("matiere", "Matière", "text", "c3", `list="agdMat" maxlength="80" autocomplete="off"`)}<div class="l c3">Couleur<div class="agd-coul">${Array.from({ length: 8 }, (_, i) => `<button type="button" class="agd-c${i} ${(v.couleur ?? couleur(v.matiere)) === i ? "on" : ""}" data-a="couleur" data-v="${i}" aria-label="Couleur ${i + 1}" aria-pressed="${(v.couleur ?? couleur(v.matiere)) === i}"></button>`).join("")}</div></div>
    <label class="c2">Jour<select data-c="jour">${JOURS.map((j, i) => `<option value="${i + 1}" ${+v.jour === i + 1 ? "selected" : ""}>${maj(j)}</option>`).join("")}</select></label>${champ("debut", "Début", "time", "c2")}${champ("fin", "Fin", "time", "c2")}
    ${champ("salle", "Salle", "text", "c3", `maxlength="60"`)}${champ("prof", "Prof", "text", "c3", `maxlength="80"`)}${D.ab ? `<div class="l">Semaines${seg("sem", [["", "Toutes"], ["A", "Semaines A"], ["B", "Semaines B"]], v.sem)}</div>` : ""}${pied}${listeMat()}</div>`;
}

function dessiner() {
  if (!racine || !racine.isConnected) return;
  const corps = racine.querySelector(".agd-corps"), haut = corps ? [corps.scrollTop, corps.dataset.q] : [0, ""], q = vue.f ? "f" : vue.onglet;
  const n = D.travaux.filter((t) => !fini(t)).length;
  racine.innerHTML = vue.f ? `<div class="agd-corps" data-q="f">${pageForm()}</div>` : `<div class="agd-haut"><div class="agd-ong" role="tablist">${[["semaine", "Semaine"], ["liste", `Devoirs et examens${n ? ` (${n})` : ""}`]].map(([id, t]) => `<button type="button" role="tab" data-a="onglet" data-id="${id}" class="${vue.onglet === id ? "on" : ""}" aria-selected="${vue.onglet === id}">${t}</button>`).join("")}</div><span></span>${btn("cours", "Ajouter un cours")}${btn("travail", "Ajouter un devoir", "pr")}</div><div class="agd-corps" data-q="${q}">${vue.onglet === "liste" ? pageListe() : pageSemaine()}</div>${message ? `<div class="agd-msg" role="status"><span>${ech(message)}</span>${historique.length && message !== "Annulé." ? btn("annuler", "Annuler", "nu") : ""}</div>` : ""}`;
  if (haut[1] === q) racine.querySelector(".agd-corps").scrollTop = haut[0];
}
const focus = (s) => racine?.querySelector(s)?.focus();
function ouvrirForm(quoi, v, viser = "matiere") { message = ""; vue.f = { quoi, v, erreur: "", auto: !v.id }; dessiner(); focus(`[data-c="${viser}"]`); }
function ouvrirTravail(t, x = {}) { ouvrirForm("travail", t ? { ...t } : { id: null, type: "devoir", matiere: "", titre: "", date: plus(aujourdhui(), 1), details: "", coef: "", fait: false, ...x }, t ? "titre" : "matiere"); if (t) vue.f.auto = false; }
function ouvrirCours(c, x = {}) {
  const der = D.cours[D.cours.length - 1], d = x.debut || (der ? der.fin : "08:00"), duree = der ? minutes(der.fin) - minutes(der.debut) : 45;
  ouvrirForm("cours", c ? { ...c } : { id: null, matiere: "", jour: der ? der.jour : 1, debut: d, fin: heure(Math.min(minutes(d) + duree, 23 * 60 + 59)), salle: "", prof: "", sem: D.ab && der ? der.sem : "", ...x });
}
/** Vrai si c'est enregistré. */
function enregistrer() {
  const { quoi, v } = vue.f, er = (t, c) => { vue.f.erreur = t; dessiner(); focus(`[data-c="${c}"]`); return false; };
  const mat = v.matiere.trim(), connue = matieres().find((m) => plier(m) === plier(mat)) || mat;
  if (quoi === "travail") {
    if (!mat && !v.titre.trim()) return er("Écris au moins la matière ou ce qu'il y a à faire.", "matiere");
    if (!estDate(v.date)) return er("Choisis une date.", "date");
    const t = { type: v.type, matiere: connue, titre: v.titre.trim(), date: v.date, details: v.details.trim(), coef: v.type === "examen" ? v.coef.trim() : "", fait: v.fait };
    return changer(v.id ? "Modifié." : `${t.type === "examen" ? "Examen ajouté" : "Devoir ajouté"} pour ${quand(t.date)}.`, () => { const a = D.travaux.find((x) => x.id === v.id); if (a) Object.assign(a, t); else D.travaux.push({ id: nouvelId(), ...t }); });
  }
  if (!mat) return er("Écris la matière.", "matiere");
  if (!estHeure(v.debut) || !estHeure(v.fin)) return er("Il manque une heure.", estHeure(v.debut) ? "fin" : "debut");
  if (v.debut >= v.fin) return er("La fin doit être après le début.", "fin");
  if (!v.id && D.cours.length >= 400) return er("Il y a déjà 400 cours.", "matiere");
  const c = { matiere: connue, jour: +v.jour, debut: v.debut, fin: v.fin, salle: v.salle.trim(), prof: v.prof.trim(), sem: v.sem };
  return changer(v.id ? "Cours modifié." : "Cours ajouté.", () => { const a = D.cours.find((x) => x.id === v.id); if (a) Object.assign(a, c); else D.cours.push({ id: nouvelId(), ...c }); if (v.couleur != null) D.couleurs[plier(connue)] = v.couleur; });
}
const travail = (b) => D.travaux.find((t) => t.id === b.dataset.id);
const ACTIONS = {
  onglet: (b) => { vue.onglet = b.dataset.id; message = ""; dessiner(); focus(".agd-ong .on"); },
  sem: (b) => { const n = +b.dataset.n; vue.lundi = n ? plus(vue.lundi, 7 * n) : lundi(aujourdhui()); dessiner(); focus(`[data-a=sem][data-n="${n}"]`); },
  ab: () => { changer(D.ab ? "Tous les cours reviennent chaque semaine." : "Semaines A et B activées : choisis la semaine dans chaque cours.", () => { D.ab = !D.ab; if (D.ab) D.ref = vue.lundi; }); dessiner(); },
  inverser: () => { changer("Semaines inversées.", () => { D.ref = plus(D.ref, 7); }); dessiner(); },
  cours: (b) => ouvrirCours(D.cours.find((c) => c.id === b.dataset.id)), travail: (b) => ouvrirTravail(travail(b)),
  seg: (b) => { vue.f.v[b.dataset.n] = b.dataset.v; dessiner(); focus(`[data-a=seg][data-n="${b.dataset.n}"].on`); },
  couleur: (b) => { vue.f.v.couleur = +b.dataset.v; dessiner(); focus(".agd-coul .on"); },
  date: (b) => { vue.f.v.date = b.dataset.v; vue.f.auto = false; dessiner(); focus('[data-c="date"]'); },
  retour: () => { vue.f = null; dessiner(); focus(".agd-ong .on"); },
  ok: () => { if (enregistrer()) ACTIONS.retour(); },
  encore: () => { const m = vue.f.v; if (enregistrer()) { ouvrirCours(null, { jour: +m.jour, sem: m.sem }); } },
  supprimer: () => { const { quoi, v } = vue.f; changer(quoi === "cours" ? `Cours supprimé : ${v.matiere}.` : "Supprimé.", () => { const k = quoi === "cours" ? "cours" : "travaux"; D[k] = D[k].filter((x) => x.id !== v.id); }); ACTIONS.retour(); },
  fait: (b) => { const t = travail(b), n = t.titre || t.matiere; changer(t.fait ? "Remis à faire." : `Fait : ${n}`, () => { t.fait = !t.fait; }); dessiner(); },
  sansNote: (b) => { const t = travail(b); changer("Examen classé sans note.", () => { t.fait = true; }); dessiner(); },
  note: (b) => { const t = travail(b), m = Moyennes(); fermerFenetre?.(null); setTimeout(() => m.ajouterNote({ matiere: t.matiere, titre: t.titre, date: t.date, coef: t.coef || "1", type: "Examen" }), 50); },
  reviser: (b) => { const t = travail(b), f = Fiches(); fermerFenetre?.(null); setTimeout(() => f.reviser(t.matiere), 50); },
  faits: () => { vue.faits = !vue.faits; dessiner(); focus("[data-a=faits]"); }, annuler,
};
function surTouche(e) {
  if (!racine || !racine.isConnected) return;
  const prendre = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (e.key === "Escape" && vue.f) { prendre(); ACTIONS.retour(); }
  else if (e.key === "Enter" && vue.f && !e.isComposing && e.target.matches?.("input, select")) { prendre(); ACTIONS.ok(); }
  else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !vue.f) { prendre(); annuler(); }
}
async function ouvrir({ onglet = "semaine", ajout = null, id = null, date = null } = {}) {
  vue.onglet = onglet; vue.f = null; vue.lundi = lundi(aujourdhui()); message = "";
  if (jourSem(aujourdhui()) > 5 && !coursDu(D, aujourdhui()).length) vue.lundi = plus(vue.lundi, 7); // le week-end : la semaine qui vient
  if (estDate(date)) vue.lundi = lundi(date);
  const montrer = () => { const t = id && D.travaux.find((x) => x.id === id); if (ajout) ouvrirTravail(null, ajout); else if (t) ouvrirTravail(t); };
  if (racine) { dessiner(); montrer(); return; }
  await notes.ui.dialog({
    title: "Agenda", width: 1000, actions: [{ label: "Fermer", value: null }],
    render(el, close) {
      racine = document.createElement("div");
      racine.className = "agd";
      el.appendChild(racine);
      fermerFenetre = close;
      racine.addEventListener("click", (e) => {
        const b = e.target.closest("[data-a]");
        if (b) { if (!b.disabled && ACTIONS[b.dataset.a]) ACTIONS[b.dataset.a](b); return; }
        const g = e.target.closest(".agd-g[data-jour]"); // une heure vide : nouveau cours
        if (g) { const m = Math.floor(((e.clientY - g.getBoundingClientRect().top) / PX) * 4) * 15 + +g.dataset.h0 * 60, avant = D.cours.filter((c) => c.jour === +g.dataset.jour && minutes(c.fin) <= m && m - minutes(c.fin) < 45).map((c) => c.fin).sort().pop(); ouvrirCours(null, { jour: +g.dataset.jour, debut: avant || heure(m) }); const v = vue.f.v, der = D.cours[D.cours.length - 1]; v.fin = heure(Math.min(minutes(v.debut) + (der ? minutes(der.fin) - minutes(der.debut) : 45), 1439)); dessiner(); focus('[data-c="matiere"]'); }
      });
      racine.addEventListener("input", (e) => { const c = e.target.dataset?.c; if (!c || !vue.f) return; vue.f.v[c] = e.target.value; if (c === "date") vue.f.auto = false; });
      racine.addEventListener("change", (e) => {
        if (e.target.dataset?.c !== "matiere" || !vue.f) return;
        const f = vue.f, v = f.v;
        if (f.quoi === "cours") { const d = !v.id && D.cours.find((c) => plier(c.matiere) === plier(v.matiere)); if (d) { v.salle ||= d.salle; v.prof ||= d.prof; } } // même salle et même prof que d'habitude
        else if (f.auto) { const p = v.matiere.trim() && prochain(D, v.matiere, aujourdhui()); if (p) v.date = p.date; }
        // redessiné après le clic ou la tabulation en cours
        setTimeout(() => { if (vue.f !== f || !racine) return; const a = document.activeElement, s = a && a.dataset?.c ? `[data-c="${a.dataset.c}"]` : ""; dessiner(); if (s) focus(s); }, 120);
      });
      window.addEventListener("keydown", surTouche, true);
      requestAnimationFrame(() => { dessiner(); focus(".agd-ong .on"); montrer(); });
    },
  });
  nettoyerFenetre();
}
function nettoyerFenetre() { window.removeEventListener("keydown", surTouche, true); racine = null; fermerFenetre = null; vue.f = null; }

/* ================== rappels, haut de la fenêtre, commandes ================== */
const enBref = (t) => `${t.type === "examen" ? "Examen" : ""}${t.type === "examen" && t.matiere ? " de " : ""}${[t.matiere, t.titre].filter(Boolean).join(" : ")}`.replace(/ de (?=[aeiouyhéèêàâîôû])/i, " d'");
function verifierRappels() {
  if (!notes.settings.get("rappel")) return;
  const h = String(notes.settings.get("heure")).trim().replace("h", ":").replace(/^(\d):/, "0$1:").replace(/:$/, ":00");
  const r = aRappeler(D, new Date(), { soir: "", matin: "", ...notes.storage.get("rappels", {}) }, estHeure(h) ? h : "18:00", Number(notes.settings.get("avant")));
  if (!r) return;
  notes.storage.set("rappels", r.vus);
  const dire = (titre, l) => { if (l.length && notes.notify) notes.notify(titre, l.slice(0, 5).map(enBref).join("\n") + (l.length > 5 ? `\net ${l.length - 5} de plus` : "")).catch(() => notes.toast(`${titre} : ${l.map(enBref).join(", ")}`, "info")); };
  dire(r.quoi === "demain" ? "Pour demain" : "Pour aujourd'hui", r.travaux);
  if (r.bientot.length) dire(r.bientot[0].date === plus(aujourdhui(), 7) ? "Dans une semaine" : `${maj(quand(r.bientot[0].date))}, commence à réviser`, r.bientot);
}
let barre = null, dernierJour = aujourdhui();
function dessinerBarre() {
  const l = notes.settings.get("barre") ? D.travaux.filter((t) => !t.fait && t.date === plus(aujourdhui(), 1)) : [];
  if (!l.length) { barre?.dispose(); barre = null; return; }
  const o = { text: `Demain : ${l.length === 1 ? (l[0].matiere || l[0].titre).slice(0, 24) : l.length}`, tooltip: l.map(enBref).join(", ").slice(0, 200) };
  if (barre) barre.update(o); else barre = notes.statusBar.add({ ...o, icon: "calendar", onClick: () => ouvrir({ onglet: "liste" }) });
}
setInterval(() => { verifierRappels(); if (dernierJour !== aujourdhui()) { dernierJour = aujourdhui(); dessinerBarre(); if (!vue.f) dessiner(); } }, 30000);
setTimeout(verifierRappels, 5000);
notes.settings.onChange(dessinerBarre);

notes.toolbar.add({ icon: "calendar", tooltip: "Agenda : devoirs et emploi du temps", onClick: () => ouvrir() });
notes.commands.register("ouvrir", "Agenda : emploi du temps", () => ouvrir(), { key: "Ctrl+Alt+W" });
notes.commands.register("liste", "Agenda : devoirs et examens", () => ouvrir({ onglet: "liste" }));
notes.commands.register("devoir", "Agenda : ajouter un devoir", () => ouvrir({ onglet: "liste", ajout: { type: "devoir" } }));
notes.commands.register("examen", "Agenda : ajouter un examen", () => ouvrir({ onglet: "liste", ajout: { type: "examen" } }));
if (notes.share) notes.share.provide({
  ajouter: (x = {}) => ouvrir({ onglet: "liste", ajout: { type: x.type === "examen" ? "examen" : "devoir", matiere: String(x.matiere || ""), titre: String(x.titre || ""), ...(estDate(x.date) ? { date: x.date } : {}) } }),
  /** Devoirs, examens et cours entre deux jours compris (AAAA-MM-JJ, 400 jours au plus) : ce que montre le calendrier. */
  entre(a, b, { cours = true } = {}) {
    if (!estDate(a) || !estDate(b)) return [];
    const l = D.travaux.filter((t) => t.date >= a && t.date <= b).map((t) => ({ type: t.type, id: t.id, matiere: t.matiere, titre: t.titre, date: t.date, fait: fini(t) }));
    if (cours) for (let i = 0, j = a; j <= b && i < 400; i++, j = plus(j, 1)) for (const c of coursDu(D, j)) l.push({ type: "cours", id: c.id, matiere: c.matiere, titre: "", date: j, debut: c.debut, fin: c.fin, salle: c.salle, fait: false });
    return l;
  },
  /** Coche ou décoche un devoir. */
  cocher(id) { const t = D.travaux.find((x) => x.id === id && x.type === "devoir"); if (!t) return false; changer(t.fait ? "Remis à faire." : "Fait.", () => { t.fait = !t.fait; }); dessiner(); return true; },
  /** Change la date d'un devoir ou d'un examen. */
  deplacer(id, date) { const t = D.travaux.find((x) => x.id === id); if (!t || !estDate(date)) return false; changer("Date changée.", () => { t.date = date; }); dessiner(); return true; },
  /** Ouvre l'agenda sur un devoir, un examen, ou la semaine d'un cours. */
  voir: (id, date) => ouvrir({ onglet: D.travaux.some((t) => t.id === id) ? "liste" : "semaine", id, date }),
});
dessinerBarre();

function deactivate() { if (fermerFenetre) fermerFenetre(null); nettoyerFenetre(); }
