// Moyennes : notes scolaires avec coefficients, matières (« branches »), périodes, moyennes et récapitulatif.
// Tout est gardé dans notes.storage (« donnees »). Une année = { bareme, periodes, matieres, notes }.

/* ================== calcul (fonctions pures) ================== */
const EPS = 1e-9;
/** « 15,5 » → 15.5 ; null si ce n'est pas un nombre. */
function nombre(s) {
  const t = String(s ?? "").trim().replace(/\s/g, "").replace(",", ".");
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}
/** Coefficient : « 0,5 », « .5 », « 05 » (= 0,5), « 1/2 », « 50 % », « x2 ». null si invalide. */
function lireCoef(s) {
  let t = String(s ?? "").trim().toLowerCase().replace(/\s/g, "").replace(/^(coefficient|coeff?|x|×)\.?/, "");
  if (/^0\d+$/.test(t)) t = `0.${t.slice(1)}`;
  const f = /^([\d.,]+)\/([\d.,]+)$/.exec(t), pc = /^([\d.,]+)%$/.exec(t);
  let v;
  if (f) { const a = nombre(f[1]), b = nombre(f[2]); v = a == null || !b ? null : a / b; }
  else if (pc) { v = nombre(pc[1]); if (v != null) v /= 100; }
  else v = nombre(t);
  return v == null || v > 1000 ? null : Math.round(v * 1e6) / 1e6;
}
/** Note tapée : « 15 », « 15,5 », « 7/10 » → { v, sur } (sur null = barème de l'année). null si invalide. */
function lireNote(s) {
  const t = String(s ?? "").trim().replace(/\s/g, "");
  const i = t.indexOf("/");
  const v = nombre(i < 0 ? t : t.slice(0, i)), sur = i < 0 ? null : nombre(t.slice(i + 1));
  return v == null || (i >= 0 && !sur) ? null : { v, sur };
}
/** Arrondi au pas donné (0,5, 0,1…), au plus proche, le milieu vers le haut ; pas 0 = pas d'arrondi. */
function arrondir(x, pas) {
  return x == null || !pas ? x : Number((Math.floor(x / pas + 0.5 + EPS) * pas).toFixed(6));
}
/** Note ramenée au barème de l'année. Avec un minimum (Suisse : 1 à 6), 20 points sur 40 = 1 + 5 × 20/40 ; « 5/6 » reste 5. */
function convertir(a, n) {
  return n.sur == null || n.sur === a.sur ? n.v : a.min + (a.sur - a.min) * n.v / n.sur;
}
/** Moyenne pondérée de [valeur, coefficient] ; null si rien ne compte. */
function ponderer(l) {
  let s = 0, c = 0;
  for (const [v, k] of l) if (v != null && k > 0) { s += v * k; c += k; }
  return c > 0 ? s / c : null;
}
const compte = (n) => n.etat === "ok" && n.v != null;

/**
 * Toutes les moyennes d'une année.
 * m[matière][période ou "annee"] = { brut, aff } (aff : arrondi officiel), g[période ou "annee"] pareil pour la générale,
 * gr[groupe][…] pour chaque groupe de matières.
 */
function calculer(a, liste = a.notes) {
  const cles = [...a.periodes.map((p) => p.id), "annee"];
  const tas = new Map();
  for (const n of liste) {
    if (!compte(n)) continue;
    const k = `${n.m}|${n.p}`;
    if (!tas.has(k)) tas.set(k, []);
    tas.get(k).push([convertir(a, n), n.c]);
  }
  const mettre = (x, pas) => (x == null ? null : { brut: x, aff: arrondir(x, pas) });
  const utile = (r) => (r ? (a.surArrondi ? r.aff : r.brut) : null);
  const m = {};
  for (const x of a.matieres) {
    const o = (m[x.id] = {});
    for (const p of a.periodes) o[p.id] = mettre(ponderer(tas.get(`${x.id}|${p.id}`) || []), a.arrondi);
    o.annee = mettre(a.annuelle === "notes"
      ? ponderer(a.periodes.flatMap((p) => tas.get(`${x.id}|${p.id}`) || []))
      : ponderer(a.periodes.map((p) => [utile(o[p.id]), p.coef])), a.arrondi);
  }
  /** Moyenne de matières ; une option facultative n'ajoute que ses points au-dessus de la moyenne. */
  const ensemble = (mats, k) => {
    let s = 0, c = 0, plus = 0;
    for (const x of mats) {
      const v = utile(m[x.id][k]);
      if (v == null || !(x.coef > 0)) continue;
      if (x.option) plus += Math.max(0, v - a.seuil) * x.coef; else { s += v * x.coef; c += x.coef; }
    }
    return c > 0 ? mettre(Math.min(a.sur, (s + plus) / c), a.arrondiG) : null;
  };
  const g = {}, gr = {};
  for (const k of cles) g[k] = ensemble(a.matieres, k);
  for (const nom of groupes(a)) {
    gr[nom] = {};
    for (const k of cles) gr[nom][k] = ensemble(a.matieres.filter((x) => x.groupe === nom).map((x) => ({ ...x, option: false })), k);
  }
  return { m, g, gr };
}
const groupes = (a) => [...new Set(a.matieres.map((x) => x.groupe).filter(Boolean))];

/** Moyenne après chaque date où il y a une note : [{ d, v }]. mat : une matière, ou null = générale. */
function evolution(a, k, mat = null) {
  const l = a.notes.filter((n) => compte(n) && n.c > 0 && (k === "annee" || n.p === k) && (!mat || n.m === mat));
  const jours = [...new Set(l.map((n) => n.d))].sort();
  const out = [];
  for (const d of jours) {
    const r = calculer(a, l.filter((n) => n.d <= d));
    const v = mat ? r.m[mat][k] : r.g[k];
    if (v) out.push({ d, v: v.brut });
  }
  return out;
}

/** Plus petite note (au dixième, ou au point sur 100) qui atteint la cible. vise : "matiere" ou "generale". */
function noteNecessaire(a, { m, p, coef, cible, vise, k }) {
  if (!(coef > 0)) return { erreur: "Avec un coefficient 0, la note ne change rien." };
  const pas = a.sur - a.min > 40 ? 1 : 0.1, nb = Math.round((a.sur - a.min) / pas);
  const val = (i) => Math.min(a.sur, Number((a.min + i * pas).toFixed(4)));
  const res = (i) => {
    const r = calculer(a, [...a.notes, { id: "?", m, p, v: val(i), sur: null, c: coef, d: "9999", etat: "ok" }]);
    const x = vise === "generale" ? r.g[k] : r.m[m][k];
    return x ? x.aff : null;
  };
  const ok = (i) => { const x = res(i); return x != null && x + EPS >= cible; };
  if (!ok(nb)) return { impossible: true, max: res(nb) };
  if (ok(0)) return { deja: true, min: res(0) };
  let bas = 0, haut = nb;
  while (haut - bas > 1) { const mi = (bas + haut) >> 1; if (ok(mi)) haut = mi; else bas = mi; }
  return { note: val(haut), donne: res(haut) };
}

/** Meilleure, plus basse, médiane… des notes qui comptent. */
function statistiques(a, l) {
  const v = l.filter(compte).map((n) => convertir(a, n)).sort((x, y) => x - y);
  if (!v.length) return null;
  const mi = v.length >> 1;
  return { nb: v.length, min: v[0], max: v[v.length - 1], mediane: v.length % 2 ? v[mi] : (v[mi - 1] + v[mi]) / 2, sous: v.filter((x) => x + EPS < a.seuil).length };
}
/** Nombre de notes par tranche du barème : [{ de, a, nb }]. */
function repartition(a, l) {
  const nb = a.sur === 20 && !a.min ? 4 : 5, large = (a.sur - a.min) / nb;
  const t = Array.from({ length: nb }, (_, i) => ({ de: a.min + i * large, a: a.min + (i + 1) * large, nb: 0 }));
  for (const n of l) if (compte(n)) t[Math.max(0, Math.min(nb - 1, Math.floor((convertir(a, n) - a.min) / large + EPS)))].nb++;
  return t;
}
/* ================== fin du calcul ================== */

/* ================== données ================== */
const BAREMES = {
  vingt: { nom: "Sur 20", detail: "France, Belgique, Maghreb…", sur: 20, min: 0, seuil: 10, arrondi: 0, arrondiG: 0, surArrondi: false, mot: "matiere" },
  suisse: { nom: "De 1 à 6", detail: "Suisse : 4 est suffisant, branches arrondies au demi-point", sur: 6, min: 1, seuil: 4, arrondi: 0.5, arrondiG: 0.1, surArrondi: true, mot: "branche" },
  dix: { nom: "Sur 10", detail: "5 est la moyenne", sur: 10, min: 0, seuil: 5, arrondi: 0, arrondiG: 0, surArrondi: false, mot: "matiere" },
  cent: { nom: "Sur 100", detail: "En pour cent, 50 est la moyenne", sur: 100, min: 0, seuil: 50, arrondi: 0, arrondiG: 0, surArrondi: false, mot: "matiere" },
};
const DECOUPAGES = { 1: "Année", 2: "Semestre", 3: "Trimestre", 4: "Période" };
const CATALOGUE = [
  ["Langues", ["Français", "Allemand", "Anglais", "Italien", "Espagnol", "Portugais", "Arabe", "Chinois", "Latin", "Grec", "Littérature"]],
  ["Maths et sciences", ["Mathématiques", "Géométrie", "Statistiques", "Sciences", "Physique", "Chimie", "Physique-chimie", "Biologie", "SVT", "Sciences de l'ingénieur", "Technologie", "Informatique", "NSI", "SNT"]],
  ["Sciences humaines", ["Histoire", "Géographie", "Histoire-géographie", "Citoyenneté", "EMC", "Philosophie", "Psychologie", "Sociologie", "Éthique et religions", "Culture générale"]],
  ["Économie et droit", ["Économie", "SES", "Droit", "Économie et droit", "Comptabilité", "Gestion", "Management", "Marketing", "Communication"]],
  ["Arts et sport", ["Arts visuels", "Arts plastiques", "Musique", "Théâtre", "Éducation physique", "EPS", "Activités créatrices", "Dessin technique"]],
  ["Formation et options", ["Connaissances professionnelles", "Travaux pratiques", "Atelier", "Stage", "Projet", "Option spécifique", "Option complémentaire", "Travail de maturité", "Grand oral", "Comportement"]],
];
const TYPES = ["Contrôle", "Interrogation", "Devoir maison", "Oral", "Exposé", "Travail pratique", "Projet", "Examen", "Participation"];
const ETATS = { ok: "Compte dans la moyenne", non: "Ne compte pas", avenir: "À venir (pas encore de note)", abs: "Absent ou dispensé" };
const PAS = [[0, "Aucun"], [0.01, "Au centième (0,01)"], [0.05, "Au vingtième (0,05)"], [0.1, "Au dixième (0,1)"], [0.25, "Au quart (0,25)"], [0.5, "Au demi (0,5)"], [1, "À l'entier"]];
const TAILLE_MAX = 900000; // notes.storage : 1 Mo au plus

let compteurId = 0;
const nouvelId = () => `${Date.now().toString(36)}${(compteurId++ % 1296).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const plier = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const deux = (n) => String(n).padStart(2, "0");
const isoJour = (d = new Date()) => `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
const nomAnnee = () => { const d = new Date(), y = d.getFullYear() - (d.getMonth() < 6 ? 1 : 0); return `${y}-${y + 1}`; };

/** Données lues (stockage ou fichier) remises en ordre : tout ce qui est abîmé est corrigé ou laissé de côté. */
function nettoyer(d) {
  const txt = (v, def = "", max = 200) => (typeof v === "string" ? v.slice(0, max) : def);
  const nb = (v, def, min = 0, max = 1000) => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : def);
  const id = (v) => (typeof v === "string" && /^[\w-]{1,40}$/.test(v) && v !== "annee" ? v : nouvelId());
  const uniques = (l) => { const vus = new Set(); return l.filter((x) => !vus.has(x.id) && vus.add(x.id)); };
  const annees = (Array.isArray(d && d.annees) ? d.annees : []).filter((a) => a && typeof a === "object").map((a) => {
    const sur = nb(a.sur, 20, 1), min = nb(a.min, 0, 0, sur - 0.5);
    let periodes = uniques((Array.isArray(a.periodes) ? a.periodes : []).filter(Boolean).map((p) => ({ id: id(p.id), nom: txt(p.nom, "Période", 40), coef: nb(p.coef, 1) })));
    if (!periodes.length) periodes = [{ id: nouvelId(), nom: "Année", coef: 1 }];
    const matieres = uniques((Array.isArray(a.matieres) ? a.matieres : []).filter(Boolean).map((m, i) => ({
      id: id(m.id), nom: txt(m.nom, "", 80).trim() || "Sans nom", coef: nb(m.coef, 1), couleur: Math.floor(nb(m.couleur, i % 8, 0, 7)), groupe: txt(m.groupe, "", 60).trim(), option: m.option === true, objectif: nb(m.objectif, null, 0, sur),
    })));
    const ms = new Set(matieres.map((m) => m.id)), ps = new Set(periodes.map((p) => p.id));
    const notesA = uniques((Array.isArray(a.notes) ? a.notes : []).filter((n) => n && ms.has(n.m) && ps.has(n.p)).map((n) => {
      const v = nb(n.v, null), etat = n.etat in ETATS ? n.etat : "ok";
      return { id: id(n.id), m: n.m, p: n.p, v, sur: nb(n.sur, null, 0.01), c: nb(n.c, 1), d: /^\d{4}-\d\d-\d\d$/.test(n.d) ? n.d : isoJour(), etat: v == null && (etat === "ok" || etat === "non") ? "avenir" : etat, t: txt(n.t), type: txt(n.type, "", 40), com: txt(n.com, "", 1000) };
    }));
    return {
      id: id(a.id), nom: txt(a.nom, nomAnnee(), 60).trim() || nomAnnee(), sur, min, seuil: nb(a.seuil, sur / 2, min, sur),
      arrondi: nb(a.arrondi, 0, 0, 10), arrondiG: nb(a.arrondiG, 0, 0, 10), surArrondi: a.surArrondi === true, annuelle: a.annuelle === "notes" ? "notes" : "periodes",
      mot: a.mot === "branche" ? "branche" : "matiere", objectif: nb(a.objectif, null, 0, sur), vue: ps.has(a.vue) || a.vue === "annee" ? a.vue : periodes[0].id,
      periodes, matieres, notes: notesA,
    };
  });
  const l = uniques(annees);
  return { v: 1, actuelle: l.some((a) => a.id === (d && d.actuelle)) ? d.actuelle : l.length ? l[l.length - 1].id : null, annees: l };
}

let D = nettoyer(notes.storage.get("donnees", null));
const passe = []; // états précédents, pour « Annuler » (en mémoire seulement)
const An = () => D.annees.find((a) => a.id === D.actuelle) || null;
const matiere = (a, id) => a.matieres.find((m) => m.id === id) || null;
const periode = (a, id) => a.periodes.find((p) => p.id === id) || null;
const mot = (a) => (a && a.mot === "branche" ? { un: "branche", Un: "Branche", pl: "branches", Pl: "Branches" } : { un: "matière", Un: "Matière", pl: "matières", Pl: "Matières" });

function ecrire() {
  notes.storage.set("donnees", D);
  memo = null;
  tout();
}
/** Change les données (annulable). Renvoie false si elles deviendraient trop grosses. */
function changer(fn, message = "") {
  const avant = JSON.stringify(D);
  fn(D);
  if (JSON.stringify(D).length > TAILLE_MAX) {
    D = JSON.parse(avant);
    notes.toast("Il y a trop de données : exporte puis supprime une ancienne année.", "error");
    tout();
    return false;
  }
  passe.push(avant);
  if (passe.length > 40) passe.shift();
  vue.annuler = message;
  ecrire();
  return true;
}
function annuler() {
  if (!passe.length) { notes.toast("Rien à annuler.", "info"); return; }
  D = JSON.parse(passe.pop());
  vue.annuler = "";
  vue.sf = null;
  ecrire();
}
/** Moyennes de l'année affichée, calculées une seule fois par changement. */
let memo = null;
function R() {
  const a = An();
  if (!memo || memo.a !== a) memo = { a, r: calculer(a) };
  return memo.r;
}

/* ================== affichage : petits outils ================== */
const ech = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const jourFr = (d, an) => { const [y, m, j] = d.split("-").map(Number); return `${j} ${MOIS[m - 1] || ""}${an ? ` ${y}` : ""}`; };
/** Nombre sans zéros inutiles : 15,5. */
const court = (x, dec = 3) => (x == null ? "—" : String(Number(x.toFixed(dec))).replace(".", ","));
const decPas = (pas) => (pas ? (String(pas).split(".")[1] || "").length : null);
/** Moyenne affichée : l'arrondi officiel, sinon le nombre de décimales choisi. */
function moy(x, pas) {
  if (x == null) return "—";
  const v = typeof x === "object" ? x.aff : x, d = decPas(pas);
  return v.toFixed(d ?? Number(notes.settings.get("decimales"))).replace(".", ",");
}
const moyM = (a, r) => moy(r, a.arrondi), moyG = (a, r) => moy(r, a.arrondiG);
const sousMoy = (a, r) => r != null && r.aff + EPS < a.seuil;
const pluriel = (n, un, pl = `${un}s`) => `${n} ${n > 1 ? pl : un}`;
const pastille = (m) => `<i class="mo-p mo-c${m.couleur}"></i>`;
const noteTexte = (a, n) => (n.v == null ? (n.etat === "avenir" ? "À venir" : "Abs.") : n.sur != null && n.sur !== a.sur ? `${court(n.v)}/${court(n.sur)}` : court(n.v));
/** Moyenne avec le repère « sous la moyenne ». */
const chiffre = (a, r, pas) => (r == null ? `<span class="mo-vide">—</span>` : `<span class="mo-n${sousMoy(a, r) ? " bas" : ""}" data-tip="${sousMoy(a, r) ? `Sous ${court(a.seuil)}. ` : ""}Valeur exacte : ${court(r.brut)}">${sousMoy(a, r) ? `<b class="mo-bas" aria-label="sous la moyenne">▼</b>` : ""}${moy(r, pas)}</span>`);
const btn = (action, texte, cls = "", plus = "") => `<button type="button" class="mo-b ${cls}" data-a="${action}" ${plus}>${texte}</button>`;
const options = (l, v) => l.map(([x, t]) => `<option value="${ech(x)}"${String(x) === String(v ?? "") ? " selected" : ""}>${ech(t)}</option>`).join("");
/** Bouton qui demande un 2e clic avant de supprimer. */
const supprimer = (cle, action, question, plus = "", texte = "Supprimer") => (vue.sur === cle ? btn(action, ech(question), "danger", plus) : btn("sur", texte, "suppr", `data-v="${ech(cle)}" ${plus}`));

const vue = { onglet: "recap", mat: null, sf: null, sur: null, annuler: "", filtre: { m: "", q: "", tri: "date" }, simu: { l: [], m: "", c: "1", cible: "", vise: "matiere" } };
/** Période affichée : un id, ou « annee ». */
const per = (a) => (a.periodes.length === 1 ? a.periodes[0].id : a.vue === "annee" || periode(a, a.vue) ? a.vue : a.periodes[0].id);
const nomPer = (a, k) => (k === "annee" ? "Année" : periode(a, k).nom);
/** Colonnes du récapitulatif. */
const colonnes = (a) => [...a.periodes.map((p) => [p.id, p.nom]), ...(a.periodes.length > 1 ? [["annee", "Année"]] : [])];
/** Période d'une nouvelle note : celle affichée, sinon la dernière qui a des notes. */
function perAjout(a) {
  const k = per(a);
  if (k !== "annee") return k;
  return [...a.periodes].reverse().find((p) => a.notes.some((n) => n.p === p.id))?.id || a.periodes[0].id;
}

notes.ui.addStyle(`
.mo { position: relative; display: flex; flex-direction: column; height: min(700px, calc(100vh - 176px)); min-height: 280px; font: 13.5px/1.45 var(--font); color: var(--text); user-select: text; }
.mo-p { display: inline-block; width: 10px; height: 10px; flex: none; border-radius: 50%; background: var(--mo-c); }
.mo-c0 { --mo-c: #257de0; } .mo-c1 { --mo-c: #f47230; } .mo-c2 { --mo-c: #00b894; } .mo-c3 { --mo-c: #f2a600; } .mo-c4 { --mo-c: #ee7fac; } .mo-c5 { --mo-c: #008a17; } .mo-c6 { --mo-c: #6a4ce2; } .mo-c7 { --mo-c: #ec4647; }
html.dark .mo-c0 { --mo-c: #338ced; } html.dark .mo-c1 { --mo-c: #e76624; } html.dark .mo-c2 { --mo-c: #00a888; } html.dark .mo-c3 { --mo-c: #d28e05; } html.dark .mo-c4 { --mo-c: #e24d8b; } html.dark .mo-c5 { --mo-c: #0aac23; } html.dark .mo-c6 { --mo-c: #9887ef; } html.dark .mo-c7 { --mo-c: #eb6263; }
.mo-tete { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-bottom: 10px; }
.mo-tete .mo-esp { flex: 1; }
.mo input:not([type=checkbox]):not([type=radio]), .mo select, .mo textarea { box-sizing: border-box; height: 34px; padding: 0 10px; border: 1px solid var(--line-2); border-radius: 9px; background: var(--surface-2); color: var(--text); font: 13.5px var(--font); outline: 0; min-width: 0; }
.mo textarea { height: 54px; padding: 7px 10px; resize: none; } .mo input:focus, .mo select:focus, .mo textarea:focus { border-color: var(--accent); }
.mo input.mo-faux { border-color: var(--danger) !important; } .mo input[type=checkbox], .mo input[type=radio] { accent-color: var(--accent); width: 15px; height: 15px; margin: 0; flex: none; }
.mo-b { height: 34px; padding: 0 13px; border: 1px solid var(--line-2); border-radius: 9px; background: var(--surface-2); color: var(--text); font: 600 13px var(--font); cursor: pointer; white-space: nowrap; }
.mo-b:hover { border-color: var(--accent); } .mo-b:focus-visible, .mo-lien:focus-visible, .mo-ong button:focus-visible, .mo-seg button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.mo-b:disabled { opacity: .35; pointer-events: none; }
.mo-b.pr { background: var(--accent); border-color: transparent; color: var(--accent-ink); } .mo-b.pr:hover { filter: brightness(1.07); }
.mo-b.nu { height: 28px; padding: 0 8px; border-color: transparent; background: transparent; color: var(--muted); font-weight: 500; } .mo-b.nu:hover { background: var(--surface-3); color: var(--text); }
.mo-b.suppr { height: 28px; padding: 0 8px; border-color: transparent; background: transparent; color: var(--muted); font-weight: 500; } .mo-b.suppr:hover { color: var(--danger); }
.mo-b.danger { height: 28px; padding: 0 10px; border-color: transparent; background: var(--danger); color: #fff; } html.dark .mo-b.danger { color: #2a0505; }
.mo-seg { display: flex; flex-wrap: wrap; gap: 2px; padding: 3px; border-radius: 10px; background: var(--surface-2); } .mo-seg button { height: 28px; padding: 0 11px; border: 0; border-radius: 7px; background: transparent; color: var(--muted); font: 600 12.5px var(--font); cursor: pointer; }
.mo-seg button:hover { color: var(--text); } .mo-seg button.on { background: var(--surface); color: var(--text); box-shadow: 0 0 0 1px var(--line-2); }
.mo-ong { display: flex; gap: 2px; border-bottom: 1px solid var(--line-2); overflow-x: auto; flex: none; } .mo-ong button { padding: 8px 13px 9px; border: 0; border-bottom: 2px solid transparent; margin-bottom: -1px; background: transparent; color: var(--muted); font: 600 13px var(--font); cursor: pointer; white-space: nowrap; }
.mo-ong button:hover { color: var(--text); } .mo-ong button.on { color: var(--text); border-bottom-color: var(--accent); }
.mo-corps { flex: 1; min-height: 0; overflow: auto; padding: 16px 2px 6px; }
.mo-annul { flex: none; display: flex; align-items: center; gap: 10px; margin-top: 8px; padding: 5px 6px 5px 13px; border-radius: 10px; background: var(--surface-2); font-size: 13px; } .mo-annul span { flex: 1; }
.mo h4 { margin: 0 0 9px; font: 600 14px var(--display); } .mo .mo-aide, .mo-pan .mo-aide { margin: 0; color: var(--muted); font-size: 12.5px; line-height: 1.5; }
.mo-haut { display: grid; grid-template-columns: auto 1fr; gap: 8px 32px; align-items: end; margin-bottom: 18px; }
.mo-gen { font: 700 46px/1 var(--display); letter-spacing: -.02em; } .mo-gen small { font: 500 17px var(--font); color: var(--muted); letter-spacing: 0; margin-left: 4px; } .mo-gen b { font-size: 20px; vertical-align: 9px; margin-right: 5px; }
.mo-sg { color: var(--muted); font-size: 12.5px; margin-bottom: 5px; }
.mo-tuiles { display: flex; flex-wrap: wrap; gap: 6px 26px; } .mo-tuiles div { min-width: 0; } .mo-tuiles span { display: block; color: var(--muted); font-size: 12px; } .mo-tuiles b { font-weight: 600; font-size: 15px; }
.mo-tab { width: 100%; border-collapse: collapse; font-size: 13.5px; } .mo-tab th { padding: 6px 10px; text-align: right; font: 600 12px var(--font); color: var(--muted); border-bottom: 1px solid var(--line-2); white-space: nowrap; } .mo-tab td { padding: 7px 10px; text-align: right; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; }
.mo-tab .g { text-align: left; } .mo-tab td.n { width: 1%; white-space: nowrap; } .mo-tab .cour { font-weight: 700; } .mo-tab th.cour { color: var(--text); } .mo-tab tr.gr td { color: var(--muted); font-weight: 600; font-size: 12.5px; padding-top: 12px; } .mo-tab tr.tot td { border-bottom: 0; border-top: 1px solid var(--line-2); font-weight: 700; padding-top: 10px; }
.mo-tab tbody tr:hover td { background: color-mix(in srgb, var(--surface-2) 60%, transparent); } .mo-tab tr.off td { color: var(--muted); }
.mo-defile { overflow-x: auto; margin-bottom: 22px; }
.mo-lien { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--text); font: 600 13.5px var(--font); text-align: left; cursor: pointer; } .mo-lien:hover { color: var(--accent-text); }
.mo-lien span { overflow-wrap: anywhere; } .mo-vide { color: var(--muted); } .mo-bas { color: var(--danger); font-size: 9px; margin-right: 4px; vertical-align: 1px; } .mo-exact { color: var(--muted); font-weight: 400; font-size: 12px; margin-left: 5px; }
.mo-jauge { position: relative; display: block; width: 120px; height: 8px; border-radius: 0 4px 4px 0; background: var(--surface-3); } .mo-jauge i { position: absolute; inset: 0 auto 0 0; border-radius: 0 4px 4px 0; background: var(--accent-text); } .mo-jauge i.bas { background: var(--danger); } .mo-jauge u { position: absolute; top: -3px; bottom: -3px; width: 1.5px; background: var(--muted); }
.mo-graphes { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: 28px; margin-bottom: 22px; } .mo-graphes.un { grid-template-columns: 1fr; }
.mo-gr { position: relative; height: 176px; } .mo-gr svg { display: block; width: 100%; height: 100%; overflow: visible; } .mo-gr text { font: 11.5px var(--font); fill: var(--muted); font-variant-numeric: tabular-nums; } .mo-gr text.f { fill: var(--text); font-weight: 600; }
.mo-gr .axe { stroke: var(--line-2); } .mo-gr .grille { stroke: var(--line); } .mo-gr .seuil { stroke: var(--muted); stroke-width: 1.5; stroke-dasharray: 6 4; } .mo-gr .ligne { fill: none; stroke: var(--accent-text); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
.mo-gr .pt { fill: var(--accent-text); stroke: var(--surface); stroke-width: 2; } .mo-gr .nt { fill: var(--muted); stroke: var(--surface); stroke-width: 2; } .mo-gr .col { fill: var(--accent-text); } .mo-gr .col:hover { opacity: .8; } .mo-gr .rep { stroke: var(--muted); visibility: hidden; }
.mo-bulle { position: absolute; z-index: 2; pointer-events: none; padding: 5px 9px; border-radius: 8px; background: var(--tip-bg); color: var(--tip-ink); font-size: 12px; line-height: 1.4; white-space: nowrap; } .mo-bulle[hidden] { display: none; } .mo-bulle b { display: block; font-size: 13px; }
.mo-leg { display: flex; gap: 16px; color: var(--muted); font-size: 12px; margin-top: 4px; } .mo-leg span { display: flex; align-items: center; gap: 6px; } .mo-leg i { width: 14px; height: 2px; background: var(--accent-text); } .mo-leg i.r { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.mo-lib { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 14px; } .mo-lib .mo-esp { flex: 1; } .mo-lib input[type=search] { width: 190px; }
.mo-sec { max-width: 640px; margin-bottom: 26px; } .mo-ligne { display: grid; grid-template-columns: minmax(0, 1fr) 220px; gap: 6px 18px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--line); } .mo-ligne small { display: block; color: var(--muted); font-size: 12px; } .mo-ligne select, .mo-ligne input:not([type=checkbox]) { width: 100%; } .mo-ligne input[type=checkbox] { justify-self: end; }
.mo-pers { display: grid; grid-template-columns: 1fr 110px auto; gap: 8px; align-items: center; margin-bottom: 7px; }
.mo-rien { padding: 34px 10px; text-align: center; color: var(--muted); } .mo-rien h4 { color: var(--text); font-size: 17px; margin-bottom: 5px; } .mo-rien .mo-b { margin-top: 14px; }
.mo-voile { position: absolute; inset: 0 -4px -4px; z-index: 5; display: grid; place-items: start center; overflow: auto; padding: 8px; border-radius: 12px; background: color-mix(in srgb, var(--surface) 78%, transparent); }
.mo-sf { width: min(560px, 100%); box-sizing: border-box; padding: 18px 20px; border: 1px solid var(--line-2); border-radius: 14px; background: var(--surface); box-shadow: var(--shadow); } .mo-sf.large { width: min(760px, 100%); } .mo-sf h4 { font-size: 16px; margin-bottom: 13px; }
.mo-ch { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 11px 12px; } .mo-ch label, .mo-ch .l { grid-column: span 3; display: block; min-width: 0; } .mo-ch .c2 { grid-column: span 2; } .mo-ch .c6 { grid-column: 1 / -1; } .mo-ch label > span, .mo-ch .l > span { display: block; margin-bottom: 4px; color: var(--muted); font-size: 12px; } .mo-ch input:not([type=checkbox]):not([type=radio]), .mo-ch select, .mo-ch textarea { width: 100%; }
.mo-ch label.k { display: flex; align-items: flex-start; gap: 9px; } .mo-ch label.k span { margin: -2px 0 0; color: var(--text); font-size: 13px; } .mo-ch label.k small { display: block; color: var(--muted); font-size: 12px; }
.mo-puces { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; } .mo-puces button, .mo-choix button { height: 26px; padding: 0 10px; border: 1px solid var(--line-2); border-radius: 13px; background: transparent; color: var(--text); font: 12.5px var(--font); cursor: pointer; } .mo-puces button:hover, .mo-choix button:hover { border-color: var(--accent); } .mo-puces button.on, .mo-choix button.on { background: var(--accent); border-color: transparent; color: var(--accent-ink); font-weight: 600; }
.mo-effet { min-height: 20px; margin: 13px 0 0 !important; font-size: 13px; color: var(--muted); } .mo-effet b { color: var(--text); font-weight: 600; } .mo-effet.err { color: var(--danger); }
.mo-pied { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 16px; } .mo-pied .mo-esp { flex: 1; }
.mo-choix { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 13px; } .mo-choix button { height: 30px; border-radius: 15px; padding: 0 13px; } .mo-choix button:disabled { opacity: .45; cursor: default; } .mo-choix-l { max-height: min(330px, calc(100vh - 470px)); min-height: 110px; overflow: auto; margin-top: 13px; } .mo-choix-l h5 { margin: 0 0 6px; font: 600 12px var(--font); color: var(--muted); }
.mo-coul { display: flex; gap: 7px; height: 34px; align-items: center; } .mo-coul button { width: 24px; height: 24px; padding: 0; border: 2px solid transparent; border-radius: 50%; background: var(--mo-c); background-clip: content-box; padding: 2px; cursor: pointer; } .mo-coul button.on { border-color: var(--text); }
.mo-bars { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; } .mo-bars button { padding: 10px 13px; border: 1px solid var(--line-2); border-radius: 11px; background: var(--surface-2); color: var(--text); text-align: left; font: 13px var(--font); cursor: pointer; } .mo-bars button:hover { border-color: var(--accent); } .mo-bars button.on { border-color: var(--accent); background: var(--accent-soft); } .mo-bars b { display: block; font-size: 15px; } .mo-bars small { color: var(--muted); font-size: 12px; }
.mo-sim { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 32px; align-items: start; } .mo-sl { display: grid; grid-template-columns: minmax(0, 1fr) 82px 74px 30px; gap: 7px; margin-bottom: 7px; } .mo-sl span { color: var(--muted); font-size: 12px; } .mo-sl .mo-b { padding: 0; height: 34px; }
.mo-rep { margin: 14px 0 0 !important; font-size: 15px; line-height: 1.5; color: var(--text) !important; } .mo-rep strong { font: 700 30px/1.2 var(--display); display: block; }
.mo-pan { padding: 14px; display: flex; flex-direction: column; gap: 12px; font: 13px var(--font); } .mo-pan .mo-gen { font-size: 36px; } .mo-pan .mo-gen b { font-size: 16px; vertical-align: 7px; } .mo-pan .mo-gen small { font-size: 14px; }
.mo-pl { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 32px; padding: 4px 9px; border: 0; border-radius: 8px; background: transparent; color: var(--text); font: 13px var(--font); text-align: left; cursor: pointer; } .mo-pl:hover { background: var(--surface-2); } .mo-pl > span:nth-of-type(1) { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .mo-pl small { color: var(--muted); } .mo-pl .mo-n, .mo-pl b { font-weight: 600; font-variant-numeric: tabular-nums; }
.mo-pan h5 { margin: 2px 9px 3px; font: 600 12px var(--font); color: var(--muted); } .mo-pan .mo-b.pr { width: 100%; }
@media (max-width: 860px) { .mo-graphes, .mo-sim, .mo-haut { grid-template-columns: minmax(0, 1fr); } .mo-ligne { grid-template-columns: minmax(0, 1fr) 150px; } .mo-jauge { width: 70px; } }
`);

/* ================== onglets de la fenêtre ================== */
const tableau = (tete, lignes, pied = "") => `<div class="mo-defile"><table class="mo-tab"><thead><tr>${tete}</tr></thead><tbody>${lignes}</tbody>${pied}</table></div>`;
const jauge = (a, r) => (r == null ? "" : `<span class="mo-jauge" data-tip="${moyM(a, r)} sur ${court(a.sur)} (repère : ${court(a.seuil)})"><i class="${sousMoy(a, r) ? "bas" : ""}" style="width:${Math.max(0, Math.min(100, ((r.aff - a.min) / (a.sur - a.min)) * 100)).toFixed(1)}%"></i><u style="left:${(((a.seuil - a.min) / (a.sur - a.min)) * 100).toFixed(1)}%"></u></span>`);
const vide = (titre, texte, bouton = "") => `<div class="mo-rien"><h4>${titre}</h4>${texte}<br>${bouton}</div>`;
const grosse = (a, r, pas) => `<div class="mo-gen">${r != null && sousMoy(a, r) ? `<b class="mo-bas" aria-label="sous la moyenne">▼</b>` : ""}${moy(r, pas)}<small>/ ${court(a.sur)}</small></div>`;
/** Écart à un objectif, en mots. */
const ecart = (r, cible) => { if (!r) return `objectif ${court(cible)}`; const e = r.aff - cible; return e > -EPS ? `objectif ${court(cible)} atteint` : `objectif ${court(cible)}, il manque ${court(-e, 2)}`; };

function pageRecap(a) {
  const w = mot(a), k = per(a), r = R(), g = r.g[k];
  if (!a.matieres.length) return vide(`Choisis tes ${w.pl}`, `Coche-les dans la liste, ou crée les tiennes.`, btn("choix", `Ajouter des ${w.pl}`, "pr"));
  const liste = a.notes.filter((n) => k === "annee" || n.p === k);
  if (!a.notes.length) return vide("Ajoute ta première note", "Les moyennes se calculent toutes seules.", btn("note", "Ajouter une note", "pr"));
  const st = statistiques(a, liste);
  const eval_ = a.matieres.filter((m) => r.m[m.id][k]);
  const tri = [...eval_].sort((x, y) => r.m[y.id][k].brut - r.m[x.id][k].brut);
  const bas = eval_.filter((m) => sousMoy(a, r.m[m.id][k]));
  const tuiles = [];
  if (st) tuiles.push(["Notes comptées", st.nb]);
  if (tri.length > 1) tuiles.push([`${w.Un} la plus haute`, `${ech(tri[0].nom)} (${moyM(a, r.m[tri[0].id][k])})`], [`${w.Un} la plus basse`, `${ech(tri[tri.length - 1].nom)} (${moyM(a, r.m[tri[tri.length - 1].id][k])})`]);
  tuiles.push([`${w.Pl} sous ${court(a.seuil)}`, bas.length || "Aucune"]);
  if (a.sur === 6 && a.min === 1 && eval_.length) {
    const e = eval_.map((m) => r.m[m.id][k].aff - a.seuil);
    tuiles.push(["Points en plus / en moins", `+${court(e.filter((x) => x > 0).reduce((x, y) => x + y, 0), 2)} / −${court(-e.filter((x) => x < 0).reduce((x, y) => x + y, 0), 2)}`]);
  }
  const cols = colonnes(a), th = cols.map(([id, n]) => `<th class="${id === k ? "cour" : ""}">${ech(n)}</th>`).join("");
  const ligneM = (m) => `<tr><td class="g"><button type="button" class="mo-lien" data-a="mat" data-id="${m.id}">${pastille(m)}<span>${ech(m.nom)}</span></button>${m.option ? ` <span class="mo-exact">option</span>` : ""}</td><td>${court(m.coef)}</td>${cols.map(([id]) => `<td class="${id === k ? "cour" : ""}">${chiffre(a, r.m[m.id][id], a.arrondi)}</td>`).join("")}<td class="n">${jauge(a, r.m[m.id][k])}</td></tr>`;
  const gs = groupes(a);
  const lignes = gs.length
    ? [...gs, ""].map((nom) => {
      const l = a.matieres.filter((m) => m.groupe === nom);
      return l.length ? `<tr class="gr"><td class="g" colspan="2">${ech(nom || "Sans groupe")}</td>${cols.map(([id]) => `<td>${nom ? chiffre(a, r.gr[nom][id], a.arrondiG) : ""}</td>`).join("")}<td></td></tr>${l.map(ligneM).join("")}` : "";
    }).join("")
    : a.matieres.map(ligneM).join("");
  const pied = `<tfoot><tr class="tot"><td class="g" colspan="2">Moyenne générale</td>${cols.map(([id]) => `<td>${chiffre(a, r.g[id], a.arrondiG)}</td>`).join("")}<td class="n">${jauge(a, g)}</td></tr></tfoot>`;
  const venir = liste.filter((n) => n.etat === "avenir").sort((x, y) => x.d.localeCompare(y.d));
  return `<div class="mo-haut"><div><div class="mo-sg">Moyenne générale, ${ech(nomPer(a, k).toLowerCase())}</div>${grosse(a, g, a.arrondiG)}${a.objectif != null ? `<div class="mo-sg" style="margin:6px 0 0">${ecart(g, a.objectif)}</div>` : ""}</div>
      <div class="mo-tuiles">${tuiles.map(([t, v]) => `<div><span>${t}</span><b>${v}</b></div>`).join("")}</div></div>
    ${tableau(`<th class="g">${w.Un}</th><th>Coef.</th>${th}<th class="g">${ech(nomPer(a, k))} sur ${court(a.sur)}</th>`, lignes, pied)}
    ${st ? `<div class="mo-graphes"><div><h4>Évolution de la moyenne générale</h4><div class="mo-gr" data-g="courbe"></div></div><div><h4>Répartition des notes</h4><div class="mo-gr" data-g="colonnes"></div></div></div>` : `<p class="mo-aide" style="margin-bottom:18px">Aucune note pour cette période.</p>`}
    ${venir.length ? `<h4>À venir</h4>${tableau(`<th class="g">Date</th><th class="g">${w.Un}</th><th class="g">Évaluation</th><th>Coef.</th><th></th>`, venir.map((n) => { const m = matiere(a, n.m); return `<tr><td class="g n">${jourFr(n.d)}</td><td class="g">${pastille(m)} ${ech(m.nom)}</td><td class="g">${ech(n.t || n.type || "")}</td><td>${court(n.c)}</td><td class="n">${btn("combien", "Combien il me faut ?", "nu", `data-id="${n.id}"`)}${btn("modifNote", "Saisir la note", "nu", `data-id="${n.id}"`)}</td></tr>`; }).join(""))}` : ""}
    <div class="mo-lib">${btn("bulletin", "Créer un bulletin dans Notes")}${btn("csv", "Exporter pour Excel (.csv)")}</div>`;
}

/** Tableau de notes. avecMat : montre la matière. */
function tableNotes(a, l, avecMat) {
  const w = mot(a), plusieurs = a.periodes.length > 1 && per(a) === "annee";
  return tableau(`<th class="g">Date</th>${avecMat ? `<th class="g">${w.Un}</th>` : ""}<th class="g">Évaluation</th>${plusieurs ? `<th class="g">Période</th>` : ""}<th>Note</th><th>Coef.</th><th></th>`, l.map((n) => {
    const m = matiere(a, n.m), c = convertir(a, n), autre = n.v != null && Math.abs(c - n.v) > EPS;
    return `<tr class="${compte(n) ? "" : "off"}"><td class="g n">${jourFr(n.d)}</td>${avecMat ? `<td class="g"><button type="button" class="mo-lien" data-a="mat" data-id="${m.id}">${pastille(m)}<span>${ech(m.nom)}</span></button></td>` : ""}
      <td class="g">${ech(n.t || n.type || "")}${n.t && n.type ? `<span class="mo-exact">${ech(n.type)}</span>` : ""}${n.com ? `<span class="mo-exact" data-tip="${ech(n.com)}">${ech(n.com.length > 40 ? `${n.com.slice(0, 40)}…` : n.com)}</span>` : ""}${n.etat === "non" ? `<span class="mo-exact">ne compte pas</span>` : ""}</td>
      ${plusieurs ? `<td class="g">${ech(periode(a, n.p).nom)}</td>` : ""}<td class="cour">${compte(n) && c + EPS < a.seuil ? `<b class="mo-bas" aria-label="sous la moyenne">▼</b>` : ""}${noteTexte(a, n)}${autre ? `<span class="mo-exact">= ${court(c, 2)}</span>` : ""}</td><td>${court(n.c)}</td>
      <td class="n">${btn("modifNote", "Modifier", "nu", `data-id="${n.id}"`)}${btn("supprNote", "Supprimer", "suppr", `data-id="${n.id}"`)}</td></tr>`;
  }).join(""));
}
const TRIS = { date: (a) => (x, y) => y.d.localeCompare(x.d), ancien: (a) => (x, y) => x.d.localeCompare(y.d), haute: (a) => (x, y) => (y.v == null ? -1 : convertir(a, y)) - (x.v == null ? -1 : convertir(a, x)), basse: (a) => (x, y) => (x.v == null ? 1e9 : convertir(a, x)) - (y.v == null ? 1e9 : convertir(a, y)), coef: () => (x, y) => y.c - x.c };
function lignesNotes(a) {
  const k = per(a), f = vue.filtre, q = plier(f.q);
  // à date égale, la dernière saisie d'abord
  return a.notes.map((n, i) => ({ n, i })).filter(({ n }) => (k === "annee" || n.p === k) && (!f.m || n.m === f.m) && (!q || plier(`${matiere(a, n.m).nom} ${n.t} ${n.type} ${n.com}`).includes(q)))
    .sort((x, y) => TRIS[f.tri](a)(x.n, y.n) || y.i - x.i).map((x) => x.n);
}
function pageNotes(a) {
  const w = mot(a);
  if (!a.matieres.length) return pageRecap(a);
  if (!a.notes.length) return vide("Aucune note", "Ajoute ta première note : elle apparaîtra ici.", btn("note", "Ajouter une note", "pr"));
  if (vue.filtre.m && !matiere(a, vue.filtre.m)) vue.filtre.m = "";
  return `<div class="mo-lib"><input type="search" data-f="q" placeholder="Rechercher…" aria-label="Rechercher dans les notes" value="${ech(vue.filtre.q)}"><select data-f="m" aria-label="${w.Un}">${options([["", `Toutes les ${w.pl}`], ...a.matieres.map((m) => [m.id, m.nom])], vue.filtre.m)}</select><select data-f="tri" aria-label="Trier">${options([["date", "Les plus récentes"], ["ancien", "Les plus anciennes"], ["haute", "Les plus hautes"], ["basse", "Les plus basses"], ["coef", "Plus gros coefficients"]], vue.filtre.tri)}</select><span class="mo-esp"></span><span class="mo-aide" data-z="nb"></span></div><div data-z="notes"></div>`;
}
function remplirNotes() {
  const z = racine && racine.querySelector("[data-z=notes]");
  if (!z) return;
  const a = An(), l = lignesNotes(a);
  z.innerHTML = l.length ? tableNotes(a, l, true) : `<div class="mo-rien">Aucune note ne correspond.</div>`;
  racine.querySelector("[data-z=nb]").textContent = pluriel(l.length, "note");
}

function pageMatieres(a) {
  const w = mot(a), r = R(), k = per(a), m = vue.mat && matiere(a, vue.mat);
  if (m) return pageMatiere(a, m);
  if (!a.matieres.length) return pageRecap(a);
  const lignes = a.matieres.map((x, i) => {
    const nb = a.notes.filter((n) => n.m === x.id).length;
    return `<tr><td class="g"><button type="button" class="mo-lien" data-a="mat" data-id="${x.id}">${pastille(x)}<span>${ech(x.nom)}</span></button>${x.option ? ` <span class="mo-exact">option</span>` : ""}</td><td class="g">${ech(x.groupe)}</td>
      <td><input data-coefm="${x.id}" data-k="cm${x.id}" inputmode="decimal" autocomplete="off" style="width:64px;text-align:right" aria-label="Coefficient de ${ech(x.nom)}" value="${court(x.coef, 6)}"></td><td>${nb}</td><td class="cour">${chiffre(a, r.m[x.id][k], a.arrondi)}</td>
      <td class="n">${btn("monter", "↑", "nu", `data-id="${x.id}" aria-label="Monter ${ech(x.nom)}" ${i ? "" : "disabled"}`)}${btn("descendre", "↓", "nu", `data-id="${x.id}" aria-label="Descendre ${ech(x.nom)}" ${i < a.matieres.length - 1 ? "" : "disabled"}`)}${btn("modifMat", "Modifier", "nu", `data-id="${x.id}"`)}${nb ? supprimer(`m${x.id}`, "supprMat", `Supprimer avec ${nb > 1 ? `ses ${nb} notes` : "sa note"} ?`, `data-id="${x.id}"`) : btn("supprMat", "Supprimer", "suppr", `data-id="${x.id}"`)}</td></tr>`;
  }).join("");
  return `<div class="mo-lib">${btn("choix", `Ajouter des ${w.pl}`, "pr")}${btn("nouvMat", `Créer une ${w.un}`)}<span class="mo-esp"></span><p class="mo-aide">Un coefficient 0 retire la ${w.un} de la moyenne générale.</p></div>
    ${tableau(`<th class="g">${w.Un}</th><th class="g">Groupe</th><th>Coef.</th><th>Notes</th><th>${ech(nomPer(a, k))}</th><th></th>`, lignes)}`;
}
function pageMatiere(a, m) {
  const k = per(a), r = R(), x = r.m[m.id], w = mot(a);
  const l = a.notes.filter((n) => n.m === m.id && (k === "annee" || n.p === k)).sort((p, q) => q.d.localeCompare(p.d));
  const st = statistiques(a, l), t = [["Coefficient", court(m.coef)]];
  if (st) t.push(["Notes comptées", st.nb], ["Plus haute", court(st.max, 2)], ["Plus basse", court(st.min, 2)], ["Médiane", court(st.mediane, 2)]);
  for (const [id, n] of colonnes(a)) if (id !== k && x[id]) t.push([ech(n), moyM(a, x[id])]);
  if (m.groupe) t.push(["Groupe", ech(m.groupe)]);
  return `<div class="mo-lib">${btn("retourMat", `← Toutes les ${w.pl}`, "nu")}<span class="mo-esp"></span>${btn("modifMat", "Modifier", "", `data-id="${m.id}"`)}${btn("note", "Ajouter une note", "", `data-m="${m.id}"`)}</div>
    <div class="mo-haut"><div><div class="mo-sg">${pastille(m)} ${ech(m.nom)}, ${ech(nomPer(a, k).toLowerCase())}</div>${grosse(a, x[k], a.arrondi)}${x[k] && a.arrondi ? `<div class="mo-sg" style="margin:6px 0 0">avant arrondi : ${court(x[k].brut)}</div>` : ""}${m.objectif != null ? `<div class="mo-sg" style="margin:6px 0 0">${ecart(x[k], m.objectif)}</div>` : ""}</div><div class="mo-tuiles">${t.map(([y, v]) => `<div><span>${y}</span><b>${v}</b></div>`).join("")}</div></div>
    ${st ? `<div class="mo-graphes un"><div><h4>Évolution</h4><div class="mo-gr" data-g="courbe" data-m="${m.id}"></div><div class="mo-leg"><span><i></i>Moyenne</span><span><i class="r"></i>Notes</span></div></div></div>` : ""}
    ${l.length ? tableNotes(a, l, false) : `<div class="mo-rien">Aucune note pour cette période.</div>`}`;
}

/* ---------- simulation ---------- */
function pageSimu(a) {
  const w = mot(a), s = vue.simu;
  if (!a.matieres.length) return pageRecap(a);
  if (!matiere(a, s.m)) s.m = a.matieres[0].id;
  s.l = s.l.filter((x) => matiere(a, x.m));
  if (!s.l.length) s.l.push({ m: s.m, v: "", c: "1" });
  if (!s.cible) { const m = matiere(a, s.m); s.cible = court(s.vise === "generale" ? a.objectif ?? a.seuil : m.objectif ?? a.seuil); }
  const mats = a.matieres.map((m) => [m.id, m.nom]), k = per(a);
  return `<p class="mo-aide" style="margin-bottom:16px">Rien n'est enregistré ici. Calcul pour : ${ech(k === "annee" ? `l'année (notes ajoutées en ${periode(a, perAjout(a)).nom})` : nomPer(a, k))}.</p><div class="mo-sim">
    <section><h4>Et si j'avais…</h4><div class="mo-sl"><span>${w.Un}</span><span>Note</span><span>Coef.</span><span></span></div>
      ${s.l.map((x, i) => `<div class="mo-sl"><select data-sl="${i}" data-c="m" aria-label="${w.Un}">${options(mats, x.m)}</select><input data-sl="${i}" data-c="v" data-k="sv${i}" inputmode="decimal" autocomplete="off" aria-label="Note" placeholder="${court((a.sur + a.seuil) / 2, 1)}" value="${ech(x.v)}"><input data-sl="${i}" data-c="c" data-k="sc${i}" inputmode="decimal" autocomplete="off" aria-label="Coefficient" value="${ech(x.c)}">${btn("simuMoins", "×", "nu", `data-i="${i}" aria-label="Retirer cette ligne"`)}</div>`).join("")}
      <div class="mo-lib" style="margin-top:9px">${btn("simuPlus", "Ajouter une ligne", "nu")}${a.notes.some((n) => n.etat === "avenir") ? btn("simuVenir", "Reprendre mes évaluations à venir", "nu") : ""}</div><div data-z="simu"></div></section>
    <section><h4>Quelle note il me faut ?</h4><div class="mo-ch">
      <label><span>${w.Un}</span><select data-s="m">${options(mats, s.m)}</select></label><label><span>Coefficient de la note</span><input data-s="c" data-k="s-c" inputmode="decimal" autocomplete="off" value="${ech(s.c)}"></label>
      <label><span>Pour atteindre</span><input data-s="cible" data-k="s-cible" inputmode="decimal" autocomplete="off" value="${ech(s.cible)}"></label><label><span>De moyenne</span><select data-s="vise">${options([["matiere", `Dans cette ${w.un}`], ["generale", "Générale"]], s.vise)}</select></label></div><div data-z="faut"></div></section></div>`;
}
function remplirSimu() {
  const z = racine && racine.querySelector("[data-z=simu]");
  if (!z) return;
  const a = An(), s = vue.simu, k = per(a), p = perAjout(a), r = R();
  const plus = [];
  let faux = false;
  racine.querySelectorAll("[data-sl][data-c=v], [data-sl][data-c=c]").forEach((i) => {
    const x = s.l[+i.dataset.sl], mal = i.dataset.c === "v" ? !!x.v.trim() && !noteValide(a, x.v).ok : lireCoef(x.c) == null;
    i.classList.toggle("mo-faux", mal);
    faux = faux || mal;
  });
  s.l.forEach((x, i) => { const v = noteValide(a, x.v), c = lireCoef(x.c); if (v.ok && c != null) plus.push({ id: `s${i}`, m: x.m, p, v: v.v, sur: v.sur, c, d: "9999-12-31", etat: "ok" }); });
  if (!plus.length) z.innerHTML = `<p class="mo-aide">${faux ? `Une note va de ${court(a.min)} à ${court(a.sur)} (ou « 7/10 »), un coefficient peut être 0,5.` : "Tape une note pour voir ce qu'elle change."}</p>`;
  else {
    const n = calculer(a, [...a.notes, ...plus]);
    const l = (nom, x, y, pas) => { const d = x && y ? y.aff - x.aff : 0; return `<tr><td class="g">${nom}</td><td>${moy(x, pas)}</td><td class="cour">${chiffre(a, y, pas)}</td><td>${x && y ? (Math.abs(d) < 0.0005 ? "=" : `${d > 0 ? "+" : "−"}${court(Math.abs(d), 2) === "0" ? "0,01" : court(Math.abs(d), 2)}`) : ""}</td></tr>`; };
    z.innerHTML = tableau(`<th class="g"></th><th>Avant</th><th>Après</th><th>Écart</th>`, [...new Set(plus.map((x) => x.m))].map((id) => l(`${pastille(matiere(a, id))} ${ech(matiere(a, id).nom)}`, r.m[id][k], n.m[id][k], a.arrondi)).join("") + l("<b>Moyenne générale</b>", r.g[k], n.g[k], a.arrondiG));
  }
  const f = racine.querySelector("[data-z=faut]"), coef = lireCoef(s.c), cible = nombre(s.cible);
  const mal = coef == null || cible == null || cible > a.sur || cible < a.min;
  racine.querySelector("[data-s=c]").classList.toggle("mo-faux", coef == null);
  racine.querySelector("[data-s=cible]").classList.toggle("mo-faux", cible == null || cible > a.sur || cible < a.min);
  if (mal) { f.innerHTML = `<p class="mo-rep mo-vide">Vérifie le coefficient et la moyenne visée (de ${court(a.min)} à ${court(a.sur)}).</p>`; return; }
  const x = noteNecessaire(a, { m: s.m, p, coef, cible, vise: s.vise, k }), quoi = s.vise === "generale" ? "ta moyenne générale" : `ta moyenne (${matiere(a, s.m).nom})`;
  f.innerHTML = `<p class="mo-rep">${x.erreur ? ech(x.erreur) : x.impossible ? (x.max == null ? "Cette note ne compte pas dans la moyenne visée." : `<strong>Pas avec une seule note</strong>Même avec ${court(a.sur)}, ${ech(quoi)} serait de ${court(x.max, 2)}.`) : x.deja ? `<strong>N'importe laquelle</strong>Même avec ${court(a.min)}, ${ech(quoi)} resterait à ${court(x.min, 2)}.` : `<strong>${court(x.note)} / ${court(a.sur)}</strong>Avec cette note, coefficient ${court(coef)}, ${ech(quoi)} passe à ${court(x.donne, 2)}.`}</p>`;
}

/* ---------- réglages de l'année ---------- */
function pageReglages(a) {
  const w = mot(a);
  const ligne = (nom, aide, champ) => `<div class="mo-ligne"><div>${nom}${aide ? `<small>${aide}</small>` : ""}</div>${champ}</div>`;
  const inp = (c, v, plus = "") => `<input data-r="${c}" data-k="r${c}" autocomplete="off" value="${ech(v)}" ${plus}>`;
  const pas = (c) => `<select data-r="${c}" data-k="r${c}">${options(PAS.some(([x]) => x === a[c]) ? PAS : [...PAS, [a[c], court(a[c])]], a[c])}</select>`;
  return `<div class="mo-sec"><h4>Année</h4>${ligne("Nom", "", inp("nom", a.nom, 'maxlength="60"'))}${ligne("Objectif de moyenne générale", "Laisse vide pour ne pas en avoir.", inp("objectif", a.objectif == null ? "" : court(a.objectif), 'inputmode="decimal"'))}${ligne("Mot utilisé", "", `<select data-r="mot" data-k="rmot">${options([["matiere", "Matière"], ["branche", "Branche"]], a.mot)}</select>`)}</div>
    <div class="mo-sec"><h4>Barème</h4>${ligne("Notes", a.notes.length ? "On te demandera quoi faire des notes déjà saisies." : "", btn("bareme", `De ${court(a.min)} à ${court(a.sur)}, moyenne à ${court(a.seuil)}`))}${ligne(`Arrondi des moyennes de ${w.un}`, "", pas("arrondi"))}${ligne("Arrondi de la moyenne générale", "", pas("arrondiG"))}${ligne(`Calculer la générale avec les moyennes arrondies`, "Comme sur la plupart des bulletins suisses.", `<input type="checkbox" data-r="surArrondi" data-k="rsurArrondi"${a.surArrondi ? " checked" : ""}>`)}</div>
    <div class="mo-sec"><h4>Périodes</h4><div class="mo-pers"><span class="mo-aide">Nom</span><span class="mo-aide">Coefficient</span><span></span>${a.periodes.map((p) => { const nb = a.notes.filter((n) => n.p === p.id).length; return `<input data-pn="${p.id}" data-k="pn${p.id}" maxlength="40" autocomplete="off" aria-label="Nom de la période" value="${ech(p.nom)}"><input data-pc="${p.id}" data-k="pc${p.id}" inputmode="decimal" autocomplete="off" aria-label="Coefficient de ${ech(p.nom)}" value="${court(p.coef, 6)}"><span>${a.periodes.length > 1 ? (nb ? supprimer(`p${p.id}`, "supprPer", `Supprimer avec ${pluriel(nb, "note")} ?`, `data-id="${p.id}"`) : btn("supprPer", "Supprimer", "suppr", `data-id="${p.id}"`)) : ""}</span>`; }).join("")}</div>${btn("plusPer", "Ajouter une période")}
      ${a.periodes.length > 1 ? `<div style="margin-top:10px">${ligne("Moyenne de l'année", "", `<select data-r="annuelle" data-k="rannuelle">${options([["periodes", "Moyenne des périodes"], ["notes", "Toutes les notes ensemble"]], a.annuelle)}</select>`)}</div>` : ""}</div>
    <div class="mo-sec"><h4>Tes années</h4>${D.annees.map((x) => ligne(ech(x.nom), `${pluriel(x.notes.length, "note")}, ${pluriel(x.matieres.length, mot(x).un)}`, `<span style="text-align:right">${x.id === a.id ? "" : btn("annee", "Ouvrir", "nu", `data-id="${x.id}"`)}${supprimer(`a${x.id}`, "supprAnnee", "Tout supprimer ?", `data-id="${x.id}"`)}</span>`)).join("")}<div class="mo-lib" style="margin-top:12px">${btn("nouvAnnee", "Nouvelle année")}</div></div>
    <div class="mo-sec"><h4>Copie de tes données</h4><p class="mo-aide" style="margin-bottom:10px">Tes notes restent sur cet ordinateur. Un fichier permet de les garder ailleurs ou de les reprendre sur un autre ordinateur ; les années reprises s'ajoutent aux tiennes.</p><div class="mo-lib">${btn("export", "Enregistrer dans un fichier…")}${btn("import", "Reprendre un fichier…")}<input type="file" accept=".json,application/json" data-z="fichier" hidden></div></div>`;
}

/* ================== graphiques ================== */
/** Graduations rondes entre min et max (5 au plus). */
function graduations(min, max) {
  const pas = [0.1, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200].find((p) => Math.ceil(max / p - EPS) - Math.floor(min / p + EPS) <= 5) || 500;
  const l = [];
  for (let i = Math.floor(min / pas + EPS); i <= Math.ceil(max / pas - EPS); i++) l.push(Number((i * pas).toFixed(4)));
  return l;
}
function dessinerGraphes() {
  if (!racine) return;
  const a = An();
  if (!a) return;
  racine.querySelectorAll("[data-g=courbe]").forEach((el) => courbe(a, el, el.dataset.m || null));
  racine.querySelectorAll("[data-g=colonnes]").forEach((el) => {
    const k = per(a), t = repartition(a, a.notes.filter((n) => k === "annee" || n.p === k)), W = Math.max(150, el.clientWidth), H = 176, bas = 24, haut = 18;
    const max = Math.max(...t.map((x) => x.nb), 1), bande = W / t.length, lg = Math.min(24, bande - 10);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Répartition des notes : ${t.map((x) => `${x.nb} de ${court(x.de)} à ${court(x.a)}`).join(", ")}">${t.map((x, i) => {
      const h = ((H - bas - haut) * x.nb) / max, X = i * bande + (bande - lg) / 2, Y = H - bas - h, r = Math.min(4, h);
      return `${x.nb ? `<path class="col" data-tip="${pluriel(x.nb, "note")} de ${court(x.de)} à ${court(x.a)}" d="M${X} ${H - bas}V${Y + r}q0 ${-r} ${r} ${-r}h${lg - 2 * r}q${r} 0 ${r} ${r}V${H - bas}z"/><text class="f" x="${X + lg / 2}" y="${Y - 5}" text-anchor="middle">${x.nb}</text>` : ""}<text x="${X + lg / 2}" y="${H - 7}" text-anchor="middle">${court(x.de)}–${court(x.a)}</text>`;
    }).join("")}<line class="axe" x1="0" x2="${W}" y1="${H - bas}" y2="${H - bas}"/></svg>`;
  });
}
function courbe(a, el, mat) {
  const k = per(a), l = evolution(a, k, mat);
  const pts = mat ? a.notes.filter((n) => compte(n) && n.m === mat && (k === "annee" || n.p === k)).map((n) => ({ d: n.d, v: convertir(a, n), n })) : [];
  if (l.length < 2) { el.innerHTML = `<p class="mo-aide">La courbe apparaît dès que tu as des notes à deux dates différentes.</p>`; el.style.height = "auto"; return; }
  const W = Math.max(220, el.clientWidth), H = 176, g = 34, dr = 56, bas = 24, haut = 12;
  const vals = [...l.map((x) => x.v), ...pts.map((x) => x.v), a.seuil], gr = graduations(Math.min(...vals), Math.max(...vals));
  const y0 = gr[0], y1 = gr[gr.length - 1], jour = (d) => Date.parse(`${d}T12:00:00Z`), t0 = jour(l[0].d), t1 = jour(l[l.length - 1].d);
  const X = (d) => g + ((W - g - dr) * (jour(d) - t0)) / (t1 - t0), Y = (v) => H - bas - ((H - bas - haut) * (v - y0)) / (y1 - y0 || 1);
  const ligne = l.map((x, i) => `${i ? "L" : "M"}${X(x.d).toFixed(1)} ${Y(x.v).toFixed(1)}`).join(""), fin = l[l.length - 1];
  const an = l[0].d.slice(0, 4) !== fin.d.slice(0, 4);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Évolution de la moyenne, de ${court(l[0].v, 2)} le ${jourFr(l[0].d)} à ${court(fin.v, 2)} le ${jourFr(fin.d)}">
    ${gr.map((v) => `<line class="grille" x1="${g}" x2="${W - dr}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${g - 8}" y="${Y(v) + 4}" text-anchor="end">${court(v)}</text>`).join("")}
    <line class="seuil" x1="${g}" x2="${W - dr}" y1="${Y(a.seuil)}" y2="${Y(a.seuil)}"/>${Math.abs(Y(a.seuil) - Y(fin.v)) > 15 ? `<text x="${W - dr + 9}" y="${Y(a.seuil) + 4}">seuil ${court(a.seuil)}</text>` : ""}
    <line class="rep" y1="${haut}" y2="${H - bas}"/><path class="ligne" d="${ligne}"/>
    ${pts.map((x) => `<circle class="nt" cx="${X(x.d)}" cy="${Y(x.v)}" r="4.5"/>`).join("")}<circle class="pt" cx="${X(fin.d)}" cy="${Y(fin.v)}" r="5"/><circle class="pt sv" r="5" visibility="hidden"/>
    <text class="f" x="${X(fin.d) + 9}" y="${Y(fin.v) + 4}">${court(fin.v, 2)}</text>
    <text x="${g}" y="${H - 6}">${jourFr(l[0].d, an)}</text><text x="${W - dr}" y="${H - 6}" text-anchor="end">${jourFr(fin.d, an)}</text></svg><div class="mo-bulle" hidden></div>`;
  const svg = el.querySelector("svg"), bulle = el.querySelector(".mo-bulle"), rep = svg.querySelector(".rep"), sv = svg.querySelector(".sv");
  const cacher = () => { bulle.hidden = true; rep.style.visibility = "hidden"; sv.setAttribute("visibility", "hidden"); };
  svg.addEventListener("pointerleave", cacher);
  svg.addEventListener("pointermove", (e) => {
    const b = svg.getBoundingClientRect(), x = ((e.clientX - b.left) * W) / b.width;
    const p = l.reduce((m, y) => (Math.abs(X(y.d) - x) < Math.abs(X(m.d) - x) ? y : m));
    const px = X(p.d);
    rep.setAttribute("x1", px); rep.setAttribute("x2", px); rep.style.visibility = "visible";
    sv.setAttribute("cx", px); sv.setAttribute("cy", Y(p.v)); sv.setAttribute("visibility", "visible");
    const ici = pts.filter((q) => q.d === p.d).map((q) => court(q.v, 2)).join(", ");
    bulle.innerHTML = `<b>${court(p.v, 2)}</b>${jourFr(p.d, true)}${ici ? `<br>Notes : ${ici}` : ""}<br>Seuil : ${court(a.seuil)}`;
    bulle.hidden = false;
    const lb = bulle.offsetWidth, pos = (px * b.width) / W;
    bulle.style.left = `${pos + lb + 14 > b.width ? pos - lb - 12 : pos + 12}px`;
    bulle.style.top = "4px";
  });
}

/* ================== petites fenêtres (note, matière, choix, année, barème) ================== */
/** Une note tapée est-elle possible dans cette année ? */
function noteValide(a, s) {
  const n = lireNote(s);
  if (!n) return { ok: false, err: String(s ?? "").trim() ? "Écris un nombre (15,5) ou des points (27/40)." : "" };
  const max = n.sur ?? a.sur, min = n.sur == null || n.sur === a.sur ? a.min : 0;
  if (n.v > max + EPS) return { ok: false, err: `La note dépasse ${court(max)}.` };
  if (n.v < min) return { ok: false, err: `La note est sous ${court(min)}. Pour des points, écris par exemple 12/40.` };
  return { ok: true, ...n };
}
function ouvrirSf(type, v, focus) { vue.sf = { type, v }; vue.sur = null; dessinerSf(focus); }
function fermerSf() { vue.sf = null; dessinerSf(); racine?.querySelector("[data-a=note]")?.focus(); }

function ouvrirNote(n = null, m = "") {
  const a = An();
  if (!a) return;
  if (!a.matieres.length) { ouvrirChoix(); return; }
  if (n) ouvrirSf("note", { id: n.id, m: n.m, note: n.v == null ? "" : n.sur != null ? `${court(n.v)}/${court(n.sur)}` : court(n.v), c: court(n.c, 6), d: n.d, t: n.t, type: n.type, p: n.p, etat: n.etat, com: n.com, nom: "" }, "note");
  else {
    const der = a.notes[a.notes.length - 1];
    const mi = m || (vue.onglet === "matieres" && vue.mat) || (vue.onglet === "notes" && vue.filtre.m) || (der && der.m) || a.matieres[0].id;
    ouvrirSf("note", { id: null, m: matiere(a, mi) ? mi : a.matieres[0].id, note: "", c: "1", d: isoJour(), t: "", type: "", p: perAjout(a), etat: "ok", com: "", nom: "" }, "note");
  }
}
function ouvrirChoix() { ouvrirSf("choix", { q: "", l: [] }, "q"); }
function ouvrirMatiere(m = null, nom = "") {
  const a = An();
  ouvrirSf("matiere", m ? { ...m, coef: court(m.coef, 6), objectif: m.objectif == null ? "" : court(m.objectif) } : { id: null, nom, coef: "1", couleur: a.matieres.length % 8, groupe: "", option: false, objectif: "" }, "nom");
}
function ouvrirAnnee() {
  const a = An();
  ouvrirSf("annee", { nom: nomAnnee(), bareme: a ? "meme" : "", nb: a ? a.periodes.length : 2, reprendre: !!a && a.matieres.length > 0, sur: "20", min: "0", seuil: "10" }, a ? "nom" : "");
}

const SF = {
  note(a, v) {
    const w = mot(a);
    return `<h4>${v.id ? "Modifier la note" : "Ajouter une note"}</h4><div class="mo-ch">
      <label><span>${w.Un}</span><select data-c="m">${options([...a.matieres.map((m) => [m.id, m.nom]), ["+", `＋ Créer une ${w.un}…`]], v.m)}</select></label>
      ${v.m === "+" ? `<label><span>Nom de la nouvelle ${w.un}</span><input data-c="nom" maxlength="80" autocomplete="off" value="${ech(v.nom)}"></label>` : `<label><span>Intitulé (facultatif)</span><input data-c="t" maxlength="200" autocomplete="off" placeholder="Chapitre 3, verbes…" value="${ech(v.t)}"></label>`}
      <label><span>Note sur ${court(a.sur)}, ou des points (27/40)</span><input data-c="note" inputmode="decimal" autocomplete="off" placeholder="${court((a.sur + a.seuil) / 2, 1)}" value="${ech(v.note)}"></label>
      <div class="l"><span>Coefficient</span><input data-c="c" inputmode="decimal" autocomplete="off" aria-label="Coefficient" value="${ech(v.c)}"><div class="mo-puces">${["0,25", "0,5", "1", "1,5", "2", "3"].map((x) => `<button type="button" data-a="coef" data-v="${x}" tabindex="-1">${x}</button>`).join("")}</div></div>
      <label class="c2"><span>Date</span><input type="date" data-c="d" value="${v.d}"></label>
      <label class="c2"><span>Type</span><input data-c="type" list="moTypes" maxlength="40" autocomplete="off" placeholder="Contrôle…" value="${ech(v.type)}"><datalist id="moTypes">${[...new Set([...TYPES, ...a.notes.map((n) => n.type).filter(Boolean)])].map((x) => `<option value="${ech(x)}">`).join("")}</datalist></label>
      <label class="c2"><span>Période</span><select data-c="p" ${a.periodes.length > 1 ? "" : "disabled"}>${options(a.periodes.map((p) => [p.id, p.nom]), v.p)}</select></label>
      <label><span>Statut</span><select data-c="etat">${options(Object.entries(ETATS), v.etat)}</select></label><label><span>Remarque (facultative)</span><input data-c="com" maxlength="1000" autocomplete="off" value="${ech(v.com)}"></label></div>
      <p class="mo-effet" data-z="effet"></p>
      <div class="mo-pied"><span class="mo-esp"></span>${btn("fermerSf", "Annuler")}${v.id ? "" : btn("encore", "Ajouter et continuer")}${btn("valider", v.id ? "Enregistrer" : "Ajouter", "pr")}</div>`;
  },
  matiere(a, v) {
    const w = mot(a);
    return `<h4>${v.id ? `Modifier la ${w.un}` : `Créer une ${w.un}`}</h4><div class="mo-ch"><label><span>Nom</span><input data-c="nom" maxlength="80" autocomplete="off" value="${ech(v.nom)}"></label>
      <label><span>Coefficient dans la moyenne générale</span><input data-c="coef" inputmode="decimal" autocomplete="off" value="${ech(v.coef)}"></label>
      <label><span>Groupe (facultatif)</span><input data-c="groupe" list="moGroupes" maxlength="60" autocomplete="off" placeholder="Langues, Sciences…" value="${ech(v.groupe)}"><datalist id="moGroupes">${groupes(a).map((x) => `<option value="${ech(x)}">`).join("")}</datalist></label>
      <label><span>Objectif de moyenne (facultatif)</span><input data-c="objectif" inputmode="decimal" autocomplete="off" value="${ech(v.objectif)}"></label>
      <div class="l c6"><span>Couleur</span><div class="mo-coul">${Array.from({ length: 8 }, (_, i) => `<button type="button" class="mo-c${i}${v.couleur === i ? " on" : ""}" data-a="couleur" data-v="${i}" aria-label="Couleur ${i + 1}" aria-pressed="${v.couleur === i}"></button>`).join("")}</div></div>
      <label class="k c6"><input type="checkbox" data-c="option"${v.option ? " checked" : ""}><span>Option facultative<small>Seuls ses points au-dessus de ${court(a.seuil)} s'ajoutent à la moyenne générale : elle ne peut pas la faire baisser.</small></span></label></div>
      <p class="mo-effet" data-z="effet"></p><div class="mo-pied"><span class="mo-esp"></span>${btn("fermerSf", "Annuler")}${btn("valider", v.id ? "Enregistrer" : "Créer", "pr")}</div>`;
  },
  choix(a, v) {
    const w = mot(a);
    return `<h4>Ajouter des ${w.pl}</h4><input type="search" data-c="q" style="width:100%" autocomplete="off" placeholder="Rechercher, ou taper le nom d'une nouvelle ${w.un}…" aria-label="Rechercher une ${w.un}" value="${ech(v.q)}"><div class="mo-choix-l" data-z="choix"></div>
      <div class="mo-pied"><span class="mo-aide" data-z="nbChoix"></span><span class="mo-esp"></span>${btn("fermerSf", "Annuler")}${btn("valider", "Ajouter", "pr")}</div>`;
  },
  annee(a, v) {
    const carte = (id, nom, detail) => `<button type="button" data-a="bar" data-v="${id}" class="${v.bareme === id ? "on" : ""}" aria-pressed="${v.bareme === id}"><b>${nom}</b><small>${detail}</small></button>`;
    return `<h4>${a ? "Nouvelle année" : "Comment es-tu noté ?"}</h4><div class="mo-bars">${a ? carte("meme", "Comme maintenant", `De ${court(a.min)} à ${court(a.sur)}, ${pluriel(a.periodes.length, "période")}`) : ""}${Object.entries(BAREMES).map(([id, b]) => carte(id, b.nom, b.detail)).join("")}${carte("perso", "Autre", "Choisis le minimum, le maximum et la moyenne")}</div>
      ${v.bareme === "perso" ? champsBareme(v) : ""}
      <div class="mo-ch" style="margin-top:14px"><label><span>Nom de l'année</span><input data-c="nom" maxlength="60" autocomplete="off" value="${ech(v.nom)}"></label>${v.bareme === "meme" ? "" : `<label><span>Découpage</span><select data-c="nb">${options([[2, "2 semestres"], [3, "3 trimestres"], [4, "4 périodes"], [1, "Une seule période"]], v.nb)}</select></label>`}
      ${a && a.matieres.length ? `<label class="k c6"><input type="checkbox" data-c="reprendre"${v.reprendre ? " checked" : ""}><span>Reprendre mes ${mot(a).pl} et leurs coefficients<small>Sans les notes. L'année ${ech(a.nom)} reste gardée.</small></span></label>` : ""}</div>
      <p class="mo-effet" data-z="effet"></p><div class="mo-pied"><span class="mo-esp"></span>${a ? btn("fermerSf", "Annuler") : btn("import", "Reprendre un fichier…", "nu")}${btn("valider", a ? "Créer l'année" : "Continuer", "pr", v.bareme ? "" : "disabled")}</div>${a ? "" : `<input type="file" accept=".json,application/json" data-z="fichier" hidden>`}`;
  },
  bareme(a, v) {
    const l = a.notes.filter((n) => n.v != null && n.sur == null).length;
    return `<h4>Barème des notes</h4><div class="mo-puces" style="margin-bottom:12px">${Object.entries(BAREMES).map(([id, b]) => `<button type="button" data-a="bar2" data-v="${id}">${b.nom}</button>`).join("")}</div>${champsBareme(v)}
      ${l ? `<div class="mo-ch" style="margin-top:14px"><label class="k c6"><input type="radio" name="moConv" data-c="conv" value="non"${v.conv === "non" ? " checked" : ""}><span>Garder les mêmes chiffres<small>Un 5 reste un 5 : tu avais choisi le mauvais barème.</small></span></label><label class="k c6"><input type="radio" name="moConv" data-c="conv" value="oui"${v.conv === "oui" ? " checked" : ""}><span>Convertir les notes déjà saisies<small>Elles gardent leur ancien barème et sont ramenées au nouveau.</small></span></label></div>` : ""}
      <p class="mo-effet" data-z="effet"></p><div class="mo-pied"><span class="mo-esp"></span>${btn("fermerSf", "Annuler")}${btn("valider", "Changer", "pr")}</div>`;
  },
};
const champsBareme = (v) => `<div class="mo-ch" style="margin-top:14px">${[["min", "Note minimale"], ["sur", "Note maximale"], ["seuil", "Moyenne (note suffisante)"]].map(([c, t]) => `<label class="c2"><span>${t}</span><input data-c="${c}" inputmode="decimal" autocomplete="off" value="${ech(v[c])}"></label>`).join("")}</div>`;
/** { sur, min, seuil } tapés, ou un message d'erreur. */
function lireBareme(v) {
  const sur = nombre(v.sur), min = nombre(v.min), seuil = nombre(v.seuil);
  if (sur == null || min == null || seuil == null) return "Remplis les trois cases avec des nombres.";
  if (sur > 1000 || sur < 1 || min > sur - 0.5) return "Le maximum doit être plus grand que le minimum (1000 au plus).";
  return seuil < min || seuil > sur ? `La moyenne doit être entre ${court(min)} et ${court(sur)}.` : { sur, min, seuil };
}

function dessinerSf(focus) {
  if (!racine) return;
  racine.querySelector(".mo-voile")?.remove();
  const s = vue.sf;
  if (!s) return;
  const el = document.createElement("div");
  el.className = "mo-voile";
  el.innerHTML = `<div class="mo-sf${s.type === "choix" ? " large" : ""}">${SF[s.type](An(), s.v)}</div>`;
  racine.appendChild(el);
  majSf();
  const f = focus && el.querySelector(`[data-c="${focus}"]`);
  if (f) { f.focus(); if (f.select) f.select(); }
}
/** Ce que la note en cours de saisie donnerait, ou ce qui ne va pas. Renvoie la note, ou null. */
function lireSaisie(a, v) {
  const sansNote = v.etat === "avenir" || v.etat === "abs", n = noteValide(a, v.note), c = lireCoef(v.c);
  if (v.note.trim() ? !n.ok : !sansNote) return { err: n.err, champ: "note" };
  if (c == null) return { err: "Coefficient : écris un nombre, par exemple 0,5.", champ: "c" };
  if (v.m === "+" && !v.nom.trim()) return { err: "", champ: "nom" };
  if (!/^\d{4}-\d\d-\d\d$/.test(v.d)) return { err: "Choisis une date.", champ: "d" };
  return { note: { id: v.id || nouvelId(), m: v.m, p: v.p, v: sansNote || !n.ok ? null : n.v, sur: sansNote || !n.ok || n.sur === a.sur ? null : n.sur, c, d: v.d, etat: v.etat, t: v.t.trim(), type: v.type.trim(), com: v.com.trim() } };
}
function majSf() {
  const s = vue.sf, el = racine && racine.querySelector(".mo-sf"), a = An();
  if (!s || !el) return;
  const v = s.v, dire = (html, err) => { const z = el.querySelector("[data-z=effet]"); z.classList.toggle("err", !!err); z.innerHTML = err ? ech(err) : html || ""; };
  const faux = (c, mal) => el.querySelector(`[data-c="${c}"]`)?.classList.toggle("mo-faux", !!mal);
  if (s.type === "note") {
    const x = lireSaisie(a, v), c = lireCoef(v.c);
    faux("note", v.note.trim() && !noteValide(a, v.note).ok);
    faux("c", c == null);
    el.querySelectorAll("[data-a=coef]").forEach((b) => b.classList.toggle("on", lireCoef(b.dataset.v) === c));
    if (x.err) { dire("", x.err); return; }
    if (!x.note) { dire(c != null && court(c) !== v.c.trim().replace(".", ",") ? `Coefficient : ${court(c)}` : ""); return; }
    const p = x.note.p, r = R(), autres = a.notes.filter((n) => n.id !== v.id);
    const b = v.m === "+" ? { ...a, matieres: [...a.matieres, { id: "+", coef: 1, groupe: "" }] } : a;
    const n = calculer(b, [...autres, x.note]), m0 = v.m === "+" ? null : r.m[v.m][p], conv = x.note.v != null && x.note.sur != null;
    const va = (y, z, pas) => `${y && z && Math.abs(y.aff - z.aff) > EPS ? `${moy(y, pas)} → ` : ""}<b>${moy(z, pas)}</b>`;
    dire(compte(x.note) ? `${conv ? `Soit <b>${court(convertir(a, x.note), 2)}/${court(a.sur)}</b>, c` : "C"}oefficient <b>${court(c)}</b>. ${v.m === "+" ? ech(v.nom) : ech(matiere(a, v.m).nom)} : ${va(m0, n.m[v.m][p], a.arrondi)}. Générale : ${va(r.g[p], n.g[p], a.arrondiG)}.` : "Cette note ne change pas les moyennes.");
  } else if (s.type === "matiere") {
    const c = lireCoef(v.coef), o = v.objectif.trim() ? nombre(v.objectif) : null;
    faux("coef", c == null);
    const mal = v.objectif.trim() && (o == null || o > a.sur || o < a.min);
    faux("objectif", mal);
    const deja = a.matieres.some((m) => m.id !== v.id && plier(m.nom) === plier(v.nom));
    dire(c === 0 ? `Coefficient 0 : cette ${mot(a).un} ne compte pas dans la moyenne générale.` : c != null && c !== nombre(v.coef) ? `Coefficient : ${court(c)}` : "", deja ? `Tu as déjà « ${v.nom.trim()} ».` : c == null ? "Coefficient : écris un nombre, par exemple 0,5." : mal ? `L'objectif va de ${court(a.min)} à ${court(a.sur)}.` : "");
  } else if (s.type === "choix") {
    const q = plier(v.q), w = mot(a), ici = new Set(a.matieres.map((m) => plier(m.nom)));
    const miennes = [...new Set(D.annees.flatMap((x) => x.matieres.map((m) => m.nom)))].filter((n) => !CATALOGUE.some(([, l]) => l.some((y) => plier(y) === plier(n))));
    const neuves = v.l.filter((n) => !miennes.includes(n) && !CATALOGUE.some(([, l]) => l.includes(n)));
    const tous = [["Les miennes", [...neuves, ...miennes]], ...CATALOGUE], garde = (n) => !q || plier(n).includes(q);
    const exact = ici.has(q) || tous.some(([, l]) => l.some((n) => plier(n) === q));
    el.querySelector("[data-z=choix]").innerHTML = `${tous.map(([g, l]) => { const f = l.filter(garde); return f.length ? `<h5>${g}</h5><div class="mo-choix">${f.map((n) => { const la = ici.has(plier(n)); return `<button type="button" data-a="cocher" data-v="${ech(n)}" class="${v.l.includes(n) ? "on" : ""}" aria-pressed="${la || v.l.includes(n)}" ${la ? `disabled data-tip="Déjà dans ta liste"` : ""}>${la ? "✓ " : ""}${ech(n)}</button>`; }).join("")}</div>` : ""; }).join("")}${q && !exact ? `<h5>Pas dans la liste ?</h5><div class="mo-choix"><button type="button" data-a="creerNom">＋ Créer « ${ech(v.q.trim())} »</button></div>` : ""}`;
    el.querySelector("[data-z=nbChoix]").textContent = v.l.length ? `${pluriel(v.l.length, w.un)} choisie${v.l.length > 1 ? "s" : ""}. Tu régleras leur coefficient ensuite.` : "";
    el.querySelector("[data-a=valider]").disabled = !v.l.length;
  } else {
    const x = s.type === "bareme" || v.bareme === "perso" ? lireBareme(v) : null;
    dire("", typeof x === "string" ? x : "");
  }
}

/** Bouton principal de la petite fenêtre (ou Entrée). encore : reste ouverte pour la note suivante. */
function valider(encore = false) {
  const s = vue.sf, a = An(), v = s && s.v;
  if (!s) return;
  const refuser = (texte, champ) => { if (texte) notes.toast(texte, "info"); racine.querySelector(`.mo-sf [data-c="${champ}"]`)?.focus(); };
  if (s.type === "note") {
    const x = lireSaisie(a, v);
    if (!x.note) { refuser(x.err || (x.champ === "nom" ? `Donne un nom à la ${mot(a).un}.` : "Écris la note."), x.champ); return; }
    const ok = changer(() => {
      if (x.note.m === "+") x.note.m = ajouterMatiere(a, v.nom.trim());
      const i = a.notes.findIndex((n) => n.id === x.note.id);
      if (i >= 0) a.notes[i] = x.note; else a.notes.push(x.note);
      if (per(a) !== "annee" && per(a) !== x.note.p) a.vue = x.note.p;
    });
    if (!ok) return;
    if (encore) { Object.assign(v, { m: x.note.m, note: "", t: "", com: "", nom: "" }); dessinerSf("note"); notes.toast("Note ajoutée.", "ok"); } else fermerSf();
  } else if (s.type === "matiere") {
    const c = lireCoef(v.coef), o = v.objectif.trim() ? nombre(v.objectif) : null, nom = v.nom.trim();
    if (!nom) { refuser(`Donne un nom à la ${mot(a).un}.`, "nom"); return; }
    if (a.matieres.some((m) => m.id !== v.id && plier(m.nom) === plier(nom))) { refuser(`Tu as déjà « ${nom} ».`, "nom"); return; }
    if (c == null) { refuser("Le coefficient doit être un nombre, par exemple 0,5.", "coef"); return; }
    if (v.objectif.trim() && (o == null || o > a.sur || o < a.min)) { refuser(`L'objectif va de ${court(a.min)} à ${court(a.sur)}.`, "objectif"); return; }
    const x = { nom, coef: c, couleur: v.couleur, groupe: v.groupe.trim(), option: v.option, objectif: o };
    if (changer(() => { const m = v.id && matiere(a, v.id); if (m) Object.assign(m, x); else a.matieres.push({ id: nouvelId(), ...x }); })) fermerSf();
  } else if (s.type === "choix") {
    if (!v.l.length) return;
    const premiere = !a.matieres.length;
    if (!changer(() => v.l.forEach((n) => ajouterMatiere(a, n)))) return;
    vue.sf = null; vue.mat = null; vue.onglet = "matieres";
    dessiner();
    if (premiere) notes.toast(`Règle les coefficients si besoin, puis ajoute ta première note.`, "info");
  } else if (s.type === "annee") {
    if (!v.bareme) return;
    const perso = v.bareme === "perso" ? lireBareme(v) : null;
    if (typeof perso === "string") { refuser(perso, "sur"); return; }
    const base = v.bareme === "meme" ? a : { ...BAREMES[v.bareme] || { ...BAREMES.vingt, mot: a ? a.mot : "matiere" }, ...(perso || {}) };
    const nb = Number(v.nb);
    const periodes = v.bareme === "meme" ? a.periodes.map((p) => ({ ...p, id: nouvelId() })) : Array.from({ length: nb }, (_, i) => ({ id: nouvelId(), nom: nb === 1 ? DECOUPAGES[1] : `${DECOUPAGES[nb]} ${i + 1}`, coef: 1 }));
    // un objectif n'a de sens que dans le même barème
    const matieres = a && v.reprendre ? a.matieres.map((m) => ({ ...m, id: nouvelId(), objectif: base === a ? m.objectif : null })) : [];
    const n = { id: nouvelId(), nom: v.nom.trim() || nomAnnee(), sur: base.sur, min: base.min, seuil: base.seuil, arrondi: base.arrondi, arrondiG: base.arrondiG, surArrondi: base.surArrondi, annuelle: base.annuelle || "periodes", mot: base.mot, objectif: null, vue: periodes[0].id, periodes, matieres, notes: [] };
    vue.sf = null; vue.mat = null; vue.onglet = "recap"; vue.filtre.m = ""; vue.simu.cible = ""; vue.simu.l = [];
    if (changer(() => { D.annees.push(n); D.actuelle = n.id; }) && !matieres.length) ouvrirChoix();
  } else if (s.type === "bareme") {
    const x = lireBareme(v);
    if (typeof x === "string") { refuser(x, "sur"); return; }
    if (v.conv === "non") {
      const trop = a.notes.filter((n) => n.v != null && n.sur == null && (n.v > x.sur || n.v < x.min)).length;
      if (trop) { refuser(`${pluriel(trop, "note")} ${trop > 1 ? "ne rentrent" : "ne rentre"} pas entre ${court(x.min)} et ${court(x.sur)} : choisis « Convertir ».`, "sur"); return; }
    }
    const ok = changer(() => {
      if (v.conv === "oui" && (x.sur !== a.sur || x.min !== a.min)) {
        const vieux = { sur: a.sur, min: a.min };
        for (const n of a.notes) if (n.v != null && n.sur == null) { n.v = Number((((n.v - vieux.min) / (vieux.sur - vieux.min)) * 100).toFixed(4)); n.sur = 100; }
      }
      // une note « sur l'ancien barème » qui devient le barème de l'année est une note normale
      const f = (o) => (o == null || o > x.sur || o < x.min || x.sur !== a.sur ? null : o);
      a.objectif = f(a.objectif);
      a.matieres.forEach((m) => { m.objectif = f(m.objectif); });
      Object.assign(a, x, v.preset ? { arrondi: v.preset.arrondi, arrondiG: v.preset.arrondiG, surArrondi: v.preset.surArrondi } : {});
      vue.simu.cible = "";
    });
    if (ok) fermerSf();
  }
}
/** Ajoute une matière (ou retrouve celle qui porte ce nom) ; renvoie son id. */
function ajouterMatiere(a, nom) {
  const la = a.matieres.find((m) => plier(m.nom) === plier(nom));
  if (la) return la.id;
  // déjà utilisée une autre année : mêmes coefficient et groupe
  const avant = [...D.annees].reverse().flatMap((x) => (x === a ? [] : x.matieres)).find((m) => plier(m.nom) === plier(nom));
  const pris = a.matieres.map((m) => m.couleur), libre = [0, 1, 2, 3, 4, 5, 6, 7].find((c) => !pris.includes(c)) ?? a.matieres.length % 8;
  const m = { id: nouvelId(), nom: nom.slice(0, 80), coef: avant ? avant.coef : 1, couleur: libre, groupe: avant ? avant.groupe : "", option: avant ? avant.option : false, objectif: null };
  a.matieres.push(m);
  return m.id;
}

/* ================== la fenêtre ================== */
let racine = null, fermerFenetre = null;
const ONGLETS = (a) => [["recap", "Récapitulatif"], ["notes", "Notes"], ["matieres", mot(a).Pl], ["simu", "Simulation"], ["reglages", "Réglages"]];
const PAGES = { recap: pageRecap, notes: pageNotes, matieres: pageMatieres, simu: pageSimu, reglages: pageReglages };

function dessiner() {
  if (!racine || !racine.isConnected) return;
  const a = An();
  // champ actif et défilement retrouvés après le nouveau dessin
  const act = racine.contains(document.activeElement) ? document.activeElement : null, cleDe = (x) => x.dataset.k || (x.dataset.f ? `f:${x.dataset.f}` : x.dataset.a ? `a:${x.dataset.a}|${x.dataset.id || x.dataset.v || ""}` : null), cle = act && cleDe(act);
  const pos = act && act.selectionStart != null && act.type !== "date" ? [act.selectionStart, act.selectionEnd] : null;
  const vieux = racine.querySelector(".mo-corps"), ou = `${vue.onglet}|${vue.mat}`, haut = vieux && racine.dataset.ou === ou ? vieux.scrollTop : 0;
  const sf = racine.querySelector(".mo-voile");
  racine.dataset.ou = ou;
  if (!a) {
    racine.innerHTML = "";
    if (!vue.sf || vue.sf.type !== "annee") ouvrirAnnee(); else dessinerSf();
    return;
  }
  const cols = colonnes(a), k = per(a);
  racine.innerHTML = `<div class="mo-tete"><select data-h="annee" aria-label="Année scolaire">${options([...D.annees.map((x) => [x.id, x.nom]), ["+", "＋ Nouvelle année…"]], a.id)}</select>
      ${cols.length > 1 ? `<div class="mo-seg" role="group" aria-label="Période">${cols.map(([id, n]) => `<button type="button" data-a="per" data-id="${id}" class="${id === k ? "on" : ""}" aria-pressed="${id === k}">${ech(n)}</button>`).join("")}</div>` : ""}<span class="mo-esp"></span>${a.matieres.length ? btn("note", "Ajouter une note", "pr") : ""}</div>
    <div class="mo-ong" role="tablist">${ONGLETS(a).map(([id, n]) => `<button type="button" role="tab" data-a="onglet" data-id="${id}" class="${id === vue.onglet ? "on" : ""}" aria-selected="${id === vue.onglet}">${n}</button>`).join("")}</div>
    <div class="mo-corps">${PAGES[vue.onglet](a)}</div>${vue.annuler ? `<div class="mo-annul" role="status"><span>${ech(vue.annuler)}</span>${btn("annuler", "Annuler", "nu")}</div>` : ""}`;
  if (sf && vue.sf) racine.appendChild(sf);
  remplirNotes();
  remplirSimu();
  dessinerGraphes();
  racine.querySelector(".mo-corps").scrollTop = haut;
  if (cle && !vue.sf) {
    const f = [...racine.querySelectorAll("[data-k], [data-f], [data-a]")].find((x) => cleDe(x) === cle);
    if (f) { f.focus({ preventScroll: true }); if (pos && f.setSelectionRange && f.type !== "search") try { f.setSelectionRange(...pos); } catch { /* champ sans sélection */ } }
  }
}

const ACTIONS = {
  onglet: (b) => { vue.onglet = b.dataset.id; vue.mat = null; dessiner(); racine.querySelector(".mo-ong .on")?.focus(); },
  per: (b, a) => { a.vue = b.dataset.id; ecrire(); racine.querySelector(".mo-seg .on")?.focus(); },
  mat: (b) => { vue.onglet = "matieres"; vue.mat = b.dataset.id; dessiner(); racine.querySelector("[data-a=retourMat]")?.focus(); },
  retourMat: () => { vue.mat = null; dessiner(); },
  sur: (b) => { vue.sur = b.dataset.v; dessiner(); racine.querySelector(".mo-b.danger")?.focus(); },
  annuler,
  // notes
  note: (b) => ouvrirNote(null, b.dataset.m),
  modifNote: (b, a) => { const n = a.notes.find((x) => x.id === b.dataset.id); if (!n) return; ouvrirNote(n); if (n.etat === "avenir") { vue.sf.v.etat = "ok"; dessinerSf("note"); } },
  supprNote: (b, a) => { const n = a.notes.find((x) => x.id === b.dataset.id); if (n) changer(() => { a.notes = a.notes.filter((x) => x !== n); }, `Note supprimée (${matiere(a, n.m).nom}, ${noteTexte(a, n)}).`); },
  // petites fenêtres
  fermerSf, valider: () => valider(), encore: () => valider(true),
  coef: (b) => { vue.sf.v.c = b.dataset.v; const i = racine.querySelector(".mo-sf [data-c=c]"); i.value = b.dataset.v; majSf(); },
  couleur: (b) => { vue.sf.v.couleur = +b.dataset.v; racine.querySelectorAll(".mo-coul button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", x === b); }); },
  bar: (b) => { vue.sf.v.bareme = b.dataset.v; dessinerSf(b.dataset.v === "perso" ? "sur" : ""); if (b.dataset.v !== "perso") racine.querySelector(".mo-bars .on")?.focus(); },
  bar2: (b) => { const x = BAREMES[b.dataset.v]; Object.assign(vue.sf.v, { sur: court(x.sur), min: court(x.min), seuil: court(x.seuil), preset: x }); dessinerSf("sur"); },
  cocher: (b) => { const l = vue.sf.v.l, n = b.dataset.v, i = l.indexOf(n); if (i >= 0) l.splice(i, 1); else l.push(n); garderListe(); [...racine.querySelectorAll("[data-a=cocher]")].find((x) => x.dataset.v === n)?.focus(); },
  creerNom: () => { const v = vue.sf.v, n = v.q.trim().slice(0, 80); if (!n) return; v.l.push(n); v.q = ""; const i = racine.querySelector(".mo-sf [data-c=q]"); i.value = ""; majSf(); i.focus(); },
  // matières
  choix: ouvrirChoix, nouvMat: () => ouvrirMatiere(),
  modifMat: (b, a) => ouvrirMatiere(matiere(a, b.dataset.id)),
  monter: (b, a) => deplacer(a, b.dataset.id, -1, "monter"), descendre: (b, a) => deplacer(a, b.dataset.id, 1, "descendre"),
  supprMat: (b, a) => { const m = matiere(a, b.dataset.id); vue.sur = null; if (m) changer(() => { a.matieres = a.matieres.filter((x) => x !== m); a.notes = a.notes.filter((n) => n.m !== m.id); }, `« ${m.nom} » supprimée.`); },
  // simulation
  simuPlus: () => { const l = vue.simu.l; l.push({ m: l[l.length - 1].m, v: "", c: "1" }); dessiner(); racine.querySelector(`[data-k=sv${l.length - 1}]`).focus(); },
  simuMoins: (b) => { vue.simu.l.splice(+b.dataset.i, 1); dessiner(); },
  simuVenir: (b, a) => { const k = per(a); vue.simu.l = a.notes.filter((n) => n.etat === "avenir" && (k === "annee" || n.p === k)).map((n) => ({ m: n.m, v: "", c: court(n.c, 6) })); if (!vue.simu.l.length) notes.toast("Rien de prévu dans cette période.", "info"); dessiner(); racine.querySelector("[data-k=sv0]")?.focus(); },
  combien: (b, a) => { const n = a.notes.find((x) => x.id === b.dataset.id), m = matiere(a, n.m); if (per(a) !== "annee") a.vue = n.p; Object.assign(vue.simu, { m: n.m, c: court(n.c, 6), vise: "matiere", cible: court(m.objectif ?? a.seuil) }); vue.onglet = "simu"; ecrire(); racine.querySelector("[data-k=s-cible]")?.focus(); },
  // réglages
  bareme: (b, a) => ouvrirSf("bareme", { sur: court(a.sur), min: court(a.min), seuil: court(a.seuil), conv: "oui", preset: null }, "sur"),
  plusPer: (b, a) => { const base = (a.periodes[a.periodes.length - 1].nom.match(/^(.*?)\s*\d*$/) || [])[1] || "Période"; const id = nouvelId(); changer(() => a.periodes.push({ id, nom: `${base} ${a.periodes.length + 1}`.slice(0, 40), coef: 1 })); const f = racine.querySelector(`[data-pn="${id}"]`); f.focus(); f.select(); },
  supprPer: (b, a) => { const p = periode(a, b.dataset.id); vue.sur = null; if (p && a.periodes.length > 1) changer(() => { a.periodes = a.periodes.filter((x) => x !== p); a.notes = a.notes.filter((n) => n.p !== p.id); if (a.vue === p.id) a.vue = a.periodes[0].id; }, `« ${p.nom} » supprimée.`); },
  annee: (b) => { D.actuelle = b.dataset.id; vue.mat = null; vue.onglet = "recap"; ecrire(); },
  nouvAnnee: ouvrirAnnee,
  supprAnnee: (b) => { const x = D.annees.find((y) => y.id === b.dataset.id); vue.sur = null; vue.mat = null; if (x) changer(() => { D.annees = D.annees.filter((y) => y !== x); if (D.actuelle === x.id) D.actuelle = D.annees.length ? D.annees[D.annees.length - 1].id : null; }, `Année ${x.nom} supprimée.`); },
  // fichiers
  bulletin: () => faire(bulletin), csv: () => faire(csv), export: () => faire(exporter),
  import: () => racine.querySelector("[data-z=fichier]").click(),
};
/** Liste des matières à choisir : redessinée sans perdre le défilement. */
function garderListe() { const z = racine.querySelector("[data-z=choix]"), y = z.scrollTop; majSf(); z.scrollTop = y; }
function deplacer(a, id, sens, action) {
  const i = a.matieres.findIndex((m) => m.id === id), j = i + sens;
  if (i < 0 || j < 0 || j >= a.matieres.length) return;
  changer(() => { [a.matieres[i], a.matieres[j]] = [a.matieres[j], a.matieres[i]]; });
  const l = [...racine.querySelectorAll(`[data-id="${id}"][data-a=monter], [data-id="${id}"][data-a=descendre]`)];
  (l.find((x) => x.dataset.a === action && !x.disabled) || l.find((x) => !x.disabled))?.focus();
}
async function faire(fn) { try { await fn(); } catch (e) { notes.toast(String((e && e.message) || e), "error"); } }

// Champ quitté en cliquant ailleurs : on ne redessine qu'une fois le clic fini (sinon le bouton visé disparaît sous la souris),
// et sans la souris, une fois que le champ suivant a pris le curseur.
const enAttente = [];
let souris = false;
function plusTard(fn) { enAttente.push(fn); if (!souris) setTimeout(vider, 0); }
function vider() { while (enAttente.length) { const fn = enAttente.shift(); if (racine) fn(); } }
function surAppui(e) { souris = e.type === "pointerdown"; if (!souris) setTimeout(vider, 0); }

/** Champ changé (à la frappe : saisie ; en quittant le champ : réglages et coefficients). */
function surSaisie(e) {
  const i = e.target, a = An();
  if (i.dataset.c && i.closest(".mo-sf")) {
    const v = vue.sf.v, c = i.dataset.c;
    if (i.type === "radio") v[c] = i.value; else v[c] = i.type === "checkbox" ? i.checked : i.value;
    if (vue.sf.type === "bareme" && ["sur", "min", "seuil"].includes(c)) v.preset = null;
    if (c === "m") { if (v.m === "+") dessinerSf("nom"); else if (racine.querySelector(".mo-sf [data-c=nom]")) dessinerSf("m"); }
    majSf();
  } else if (i.dataset.sl) { vue.simu.l[+i.dataset.sl][i.dataset.c] = i.value; remplirSimu(); }
  else if (i.dataset.s) {
    const s = vue.simu;
    s[i.dataset.s] = i.value;
    // autre matière ou autre moyenne visée : son objectif est proposé
    if (i.dataset.s === "m" || i.dataset.s === "vise") { s.cible = court(s.vise === "generale" ? a.objectif ?? a.seuil : matiere(a, s.m).objectif ?? a.seuil); racine.querySelector("[data-s=cible]").value = s.cible; }
    remplirSimu();
  } else if (i.dataset.f) { vue.filtre[i.dataset.f] = i.value; remplirNotes(); }
}
function surChangement(e) {
  const i = e.target, a = An(), x = i.dataset;
  if (x.z === "fichier") { faire(() => reprendre(i)); return; }
  if (x.h === "annee") { if (i.value === "+") { i.value = a.id; ouvrirAnnee(); } else ACTIONS.annee({ dataset: { id: i.value } }); return; }
  const refuser = (texte) => { notes.toast(texte, "info"); plusTard(dessiner); };
  if (x.coefm) {
    const c = lireCoef(i.value), m = matiere(a, x.coefm);
    if (c == null) refuser("Le coefficient doit être un nombre, par exemple 0,5."); else plusTard(() => changer(() => { m.coef = c; }));
  } else if (x.pn) {
    const p = periode(a, x.pn), nom = i.value.trim();
    if (!nom) refuser("Donne un nom à la période."); else plusTard(() => changer(() => { p.nom = nom; }));
  } else if (x.pc) {
    const c = lireCoef(i.value), p = periode(a, x.pc);
    if (c == null) refuser("Le coefficient doit être un nombre, par exemple 0,5."); else plusTard(() => changer(() => { p.coef = c; }));
  } else if (x.r) {
    let v = i.type === "checkbox" ? i.checked : i.value.trim();
    if (x.r === "nom" && !v) { refuser("Donne un nom à l'année."); return; }
    if (x.r === "arrondi" || x.r === "arrondiG") v = Number(v);
    if (x.r === "objectif") {
      if (!v) v = null;
      else { v = nombre(v); if (v == null || v > a.sur || v < a.min) { refuser(`L'objectif va de ${court(a.min)} à ${court(a.sur)}.`); return; } }
    }
    plusTard(() => changer(() => { a[x.r] = v; }));
  }
}
/** Avant les raccourcis de la fenêtre de Notes : Échap ferme d'abord la petite fenêtre, Entrée la valide. */
function surTouche(e) {
  if (!racine || !racine.isConnected) return;
  const t = e.target, champ = racine.contains(t) && t.matches("input, select, textarea");
  if (e.key === "Escape" && vue.sf && An()) { e.preventDefault(); e.stopImmediatePropagation(); fermerSf(); }
  else if (e.key === "Enter" && champ && !e.isComposing) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (vue.sf && vue.sf.type === "choix") {
      const b = vue.sf.v.q.trim() && (racine.querySelector("[data-a=cocher]:not(:disabled)") || racine.querySelector("[data-a=creerNom]"));
      if (b) { b.click(); vue.sf.v.q = ""; const q = racine.querySelector(".mo-sf [data-c=q]"); q.value = ""; majSf(); q.focus(); } else valider();
    } else if (vue.sf) valider();
    else t.dispatchEvent(new Event("change", { bubbles: true }));
  } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z" && !champ && !vue.sf) { e.preventDefault(); e.stopImmediatePropagation(); annuler(); }
}

/** Ouvre la fenêtre des moyennes. */
async function ouvrir({ onglet, mat, ajout } = {}) {
  if (onglet) { vue.onglet = onglet; vue.mat = mat || null; }
  vue.sf = null; vue.sur = null; vue.annuler = "";
  if (racine) { dessiner(); if (ajout) ouvrirNote(); return; }
  await notes.ui.dialog({
    title: "Moyennes", width: 1060, actions: [{ label: "Fermer", value: null }],
    render(el, close) {
      racine = document.createElement("div");
      racine.className = "mo";
      el.appendChild(racine);
      fermerFenetre = close;
      racine.addEventListener("click", (e) => { const b = e.target.closest("[data-a]"); vider(); if (b && !b.disabled && ACTIONS[b.dataset.a]) ACTIONS[b.dataset.a](b, An()); });
      racine.addEventListener("input", surSaisie);
      racine.addEventListener("change", surChangement);
      window.addEventListener("keydown", surTouche, true);
      window.addEventListener("resize", dessinerGraphes);
      for (const ev of ["pointerdown", "pointerup", "pointercancel"]) window.addEventListener(ev, surAppui, true);
      // après l'ouverture : Notes place d'abord le curseur sur « Fermer »
      requestAnimationFrame(() => requestAnimationFrame(() => { if (!racine) return; dessiner(); if (ajout) ouvrirNote(); if (!vue.sf) racine.querySelector("[data-a=note]")?.focus(); }));
    },
  });
  nettoyerFenetre();
}
function nettoyerFenetre() {
  window.removeEventListener("keydown", surTouche, true);
  window.removeEventListener("resize", dessinerGraphes);
  for (const ev of ["pointerdown", "pointerup", "pointercancel"]) window.removeEventListener(ev, surAppui, true);
  souris = false; enAttente.length = 0;
  racine = null; fermerFenetre = null; vue.sf = null; vue.annuler = "";
}

/* ================== bulletin, Excel, copie des données ================== */
const run = (text, plus = {}) => ({ text, b: false, i: false, u: false, ...plus });
/** Nouvelle note de Notes avec le récapitulatif (à imprimer ou exporter en PDF, Word…). */
async function bulletin() {
  const a = An(), r = R(), w = mot(a), cols = colonnes(a);
  const titre = (t, size) => ({ kind: "p", align: "left", runs: [run(t, { b: true, size })] }), p = (...runs) => ({ kind: "p", align: "left", runs });
  const cel = (t, b) => (t === "" ? [] : [run(t, { b: !!b })]);
  const rows = [[w.Un, "Coef.", ...cols.map(([, n]) => n)].map((t) => cel(t))];
  const gs = groupes(a);
  for (const g of gs.length ? [...gs, ""] : [""]) {
    const l = a.matieres.filter((m) => !gs.length || m.groupe === g);
    if (gs.length && l.length) rows.push([cel(g || "Sans groupe", true), [], ...cols.map(([id]) => cel(g && r.gr[g][id] ? moyG(a, r.gr[g][id]) : "", true))]);
    for (const m of l) rows.push([cel(m.nom + (m.option ? " (option)" : "")), cel(court(m.coef)), ...cols.map(([id]) => cel(moyM(a, r.m[m.id][id])))]);
  }
  rows.push([cel("Moyenne générale", true), [], ...cols.map(([id]) => cel(moyG(a, r.g[id]), true))]);
  const blocs = [p(run(`Notes de ${court(a.min)} à ${court(a.sur)}. Le ${jourFr(isoJour(), true)}.`)), p(), { kind: "table", align: "left", header: true, rows }, p(), titre("Détail des notes", 26)];
  for (const m of a.matieres) {
    const l = a.notes.filter((n) => n.m === m.id).sort((x, y) => x.d.localeCompare(y.d));
    if (!l.length) continue;
    blocs.push(titre(m.nom, 22), { kind: "table", align: "left", header: true, rows: [["Date", "Évaluation", ...(a.periodes.length > 1 ? ["Période"] : []), "Note", "Coef."].map((t) => cel(t)), ...l.map((n) => [jourFr(n.d, true), [n.t || n.type, n.etat === "non" ? "(ne compte pas)" : ""].filter(Boolean).join(" "), ...(a.periodes.length > 1 ? [periode(a, n.p).nom] : []), noteTexte(a, n), court(n.c)].map((t) => cel(t)))] }, p());
  }
  if (fermerFenetre) fermerFenetre(null);
  await notes.notes.create({ title: `Bulletin ${a.nom}`, blocks: blocs, focus: false });
  notes.toast("Bulletin créé : « … » › Exporter pour en faire un PDF ou un document Word.", "ok");
}
/** Fichier qui n'existe pas encore dans ce dossier. */
async function cheminLibre(dossier, nom, ext) {
  nom = nom.replace(/[\\/:*?"<>|]/g, "-");
  for (let i = 1; ; i++) { const c = notes.fs.join(dossier, `${nom}${i > 1 ? ` (${i})` : ""}.${ext}`); if (!(await notes.fs.exists(c))) return c; }
}
async function csv() {
  const a = An(), r = R(), w = mot(a), cols = colonnes(a);
  const d = await notes.ui.pickFolder("Où enregistrer le fichier pour Excel ?");
  if (!d) return;
  // une cellule qui commence par = + - @ serait lue comme une formule
  const c = (s) => { s = String(s ?? ""); if (/^[=+\-@\t]/.test(s)) s = `'${s}`; return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const n = (x) => (x == null ? "" : court(x, 4));
  const l = [[w.Un, "Coefficient", ...cols.map(([, x]) => x)], ...a.matieres.map((m) => [m.nom, n(m.coef), ...cols.map(([id]) => n(r.m[m.id][id]?.aff))]), ["Moyenne générale", "", ...cols.map(([id]) => n(r.g[id]?.aff))], [],
    ["Date", w.Un, "Période", "Évaluation", "Type", "Note", "Sur", `Note sur ${court(a.sur)}`, "Coefficient", "Statut", "Remarque"],
    ...[...a.notes].sort((x, y) => x.d.localeCompare(y.d)).map((x) => [x.d.split("-").reverse().join("/"), matiere(a, x.m).nom, periode(a, x.p).nom, x.t, x.type, n(x.v), x.v == null ? "" : n(x.sur ?? a.sur), x.v == null ? "" : n(convertir(a, x)), n(x.c), ETATS[x.etat], x.com])];
  const f = await cheminLibre(d, `Moyennes ${a.nom}`, "csv");
  await notes.fs.write(f, `\ufeff${l.map((x) => x.map(c).join(";")).join("\r\n")}\r\n`);
  notes.toast(`Enregistré : ${f}`, "ok");
}
async function exporter() {
  const d = await notes.ui.pickFolder("Où enregistrer la copie de tes notes ?");
  if (!d) return;
  const f = await cheminLibre(d, `Moyennes ${isoJour()}`, "json");
  await notes.fs.write(f, JSON.stringify({ type: "notes-moyennes", ...D }, null, 1));
  notes.toast(`Enregistré : ${f}`, "ok");
}
async function reprendre(champ) {
  const f = champ.files && champ.files[0];
  champ.value = "";
  if (!f) return;
  let x = null;
  try { x = f.size < 5e6 ? JSON.parse((await f.text()).replace(/^\ufeff/, "")) : null; } catch { /* pas du JSON */ }
  const d = x && x.type === "notes-moyennes" ? nettoyer(x) : null;
  if (!d || !d.annees.length) throw new Error("Ce fichier n'est pas une copie faite par « Moyennes ».");
  const noms = new Set(D.annees.map((a) => a.nom)), ids = new Set(D.annees.map((a) => a.id));
  for (const a of d.annees) {
    if (ids.has(a.id)) { if (d.actuelle === a.id) d.actuelle = null; a.id = nouvelId(); d.actuelle ??= a.id; }
    if (noms.has(a.nom)) a.nom = `${a.nom.slice(0, 48)} (reprise)`;
  }
  vue.sf = null; vue.mat = null; vue.onglet = "recap";
  if (changer(() => { D.annees.push(...d.annees); D.actuelle = d.actuelle; }, `${pluriel(d.annees.length, "année")} ${d.annees.length > 1 ? "reprises" : "reprise"}.`)) notes.toast(`${pluriel(d.annees.length, "année")} ${d.annees.length > 1 ? "reprises" : "reprise"} du fichier.`, "ok");
}

/* ================== panneau et barre du haut ================== */
function dessinerPanneau() {
  if (!panneau || !panneau.visible || !panneau.el) return;
  const a = An();
  if (!a) { panneau.el.innerHTML = `<div class="mo-pan"><p class="mo-aide">Tes notes d'école, leurs coefficients et toutes tes moyennes, calculées toutes seules.</p>${btn("ouvrir", "Commencer", "pr")}</div>`; return; }
  const r = R(), k = per(a), cols = colonnes(a), w = mot(a);
  const der = a.notes.map((n, i) => ({ n, i })).filter(({ n }) => n.etat !== "avenir").sort((x, y) => y.n.d.localeCompare(x.n.d) || y.i - x.i).slice(0, 5).map((x) => x.n);
  panneau.el.innerHTML = `<div class="mo-pan">${cols.length > 1 ? `<div class="mo-seg">${cols.map(([id, n]) => `<button type="button" data-a="per" data-id="${id}" class="${id === k ? "on" : ""}" aria-pressed="${id === k}">${ech(n)}</button>`).join("")}</div>` : ""}
    <div><div class="mo-sg">Moyenne générale</div>${grosse(a, r.g[k], a.arrondiG)}</div>
    ${btn(a.matieres.length ? "ajout" : "ouvrir", a.matieres.length ? "Ajouter une note" : `Choisir tes ${w.pl}`, "pr")}
    <div>${a.matieres.map((m) => `<button type="button" class="mo-pl" data-a="mat" data-id="${m.id}">${pastille(m)}<span>${ech(m.nom)}</span>${chiffre(a, r.m[m.id][k], a.arrondi)}</button>`).join("")}</div>
    ${der.length ? `<div><h5>Dernières notes</h5>${der.map((n) => `<button type="button" class="mo-pl" data-a="mat" data-id="${n.m}">${pastille(matiere(a, n.m))}<span>${ech(matiere(a, n.m).nom)}${n.t ? ` <small>${ech(n.t)}</small>` : ""}</span><small>${jourFr(n.d)}</small><b>${noteTexte(a, n)}</b></button>`).join("")}</div>` : ""}
    ${btn("ouvrir", "Récapitulatif complet")}</div>`;
}
function clicPanneau(e) {
  const b = e.target.closest("[data-a]");
  if (!b) return;
  const x = b.dataset;
  if (x.a === "per") { An().vue = x.id; ecrire(); }
  else if (x.a === "mat") ouvrir({ onglet: "matieres", mat: x.id });
  else ouvrir({ onglet: "recap", ajout: x.a === "ajout" });
}
const panneau = notes.panels.create({ id: "moyennes", title: "Moyennes", icon: "target", tooltip: "Moyennes : tes notes d'école", render: (el) => el.addEventListener("click", clicPanneau), onShow: () => dessinerPanneau() });
let barre = null;
function dessinerBarre() {
  if (!notes.settings.get("barre")) { barre?.dispose(); barre = null; return; }
  const a = An(), texte = a ? `Moy. ${moyG(a, R().g[per(a)])}` : "Moyennes";
  if (!barre) barre = notes.statusBar.add({ text: texte, icon: "chart", tooltip: "Moyenne générale : ouvrir le récapitulatif", onClick: () => ouvrir({ onglet: "recap" }) });
  else barre.update({ text: texte });
}
function tout() { dessiner(); dessinerPanneau(); dessinerBarre(); }

notes.commands.register("ouvrir", "Moyennes : récapitulatif", () => ouvrir({ onglet: "recap" }), { key: "Ctrl+Alt+N" });
notes.commands.register("ajouter", "Moyennes : ajouter une note d'école", () => ouvrir({ onglet: "recap", ajout: true }));
notes.commands.register("simulation", "Moyennes : quelle note il me faut ?", () => ouvrir({ onglet: "simu" }));
notes.commands.register("panneau", "Moyennes : afficher le panneau", () => panneau.toggle());
notes.commands.register("bulletin", "Moyennes : créer un bulletin dans Notes", () => (An() && An().notes.length ? faire(bulletin) : ouvrir({ onglet: "recap" })));
notes.settings.onChange(() => tout());
dessinerBarre();

function deactivate() { if (fermerFenetre) fermerFenetre(null); nettoyerFenetre(); }
