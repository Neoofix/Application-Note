// Fiches de révision — extension officielle de Notes (par Neoofix).
// Les fiches sont écrites dans les notes (« question :: réponse ») : la note reste la seule vérité.
// Ici ne sont gardés que l'état de chaque fiche (quand la revoir) et le journal des révisions ;
// ni les questions ni les réponses ne sont recopiées, seulement leur empreinte.

/* ================== trouver les fiches dans un texte Markdown ================== */
/** Empreinte courte d'un texte (cyrb53). */
function empreinte(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
/** Texte sans mise en forme : changer un mot en gras ne fait pas une autre fiche. */
const nu = (s) => s.replace(/\\([^\w\s])/g, "$1").replace(/[*_`~]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
/** Place du séparateur (« :: » ou « ::: ») hors du code, des formules et des adresses : [début, longueur], ou null. */
function separateur(l, colle) {
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (c === "\\") { i++; continue; }
    if (c === "`" || c === "$") {
      const n = l.slice(i).match(/^(`+|\$+)/)[0], fin = l.indexOf(n, i + n.length);
      if (fin > 0) i = fin + n.length - 1; else i += n.length - 1;
      continue;
    }
    if (c === ":" && l[i + 1] === ":") {
      let n = 2;
      while (l[i + n] === ":") n++;
      const q = l.slice(0, i), r = l.slice(i + n);
      // « std::vector » n'est pas une fiche : il faut une espace d'un côté (sauf dans une note marquée #fiches)
      if (n <= 3 && q.trim() && r.trim() && (colle || /\s$/.test(q) || /^\s/.test(r))) return [i, n];
      i += n - 1;
    }
  }
  return null;
}
/** Fiches d'un texte : [{ q, r, sens }] (sens : 0 = question → réponse, 1 = l'inverse). */
function lireFiches(texte) {
  let t = texte.replace(/\r\n?/g, "\n");
  t = t.replace(/^---\n[\s\S]*?\n---(\n|$)/, "\n");
  const colle = /(^|\s)#(fiches|flashcards)\b/i.test(t), out = [], lignes = t.split("\n");
  const puce = (l) => l.replace(/^\s*(>\s*)*([-*+]\s+(\[.\]\s+)?|\d+[.)]\s+|#{1,6}\s+)?/, "").trim();
  const sansSuivi = (l) => l.replace(/<!--SR:[\s\S]*?-->/g, "").trim(); // dates du plugin d'Obsidian
  const ajouter = (q, r, deux) => { q = q.trim(); r = r.trim(); if (!q || !r) return; out.push({ q, r, sens: 0 }); if (deux) out.push({ q: r, r: q, sens: 1 }); };
  let code = "", debut = 0;
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i], f = l.match(/^\s*(`{3,}|~{3,})/);
    if (code) { if (f && f[1].startsWith(code)) { code = ""; debut = i + 1; } continue; }
    if (f) { code = f[1]; continue; }
    if (!l.trim()) { debut = i + 1; continue; }
    if (/^\s*\?\??\s*$/.test(l) && i > debut) {
      // plusieurs lignes : question au-dessus du « ? », réponse en dessous, jusqu'à la ligne vide
      let j = i + 1, dedans = "";
      for (; j < lignes.length && (dedans || lignes[j].trim()); j++) { const g = lignes[j].match(/^\s*(`{3,}|~{3,})/); if (g) dedans = dedans ? (g[1].startsWith(dedans) ? "" : dedans) : g[1]; }
      ajouter(lignes.slice(debut, i).map((x, k) => (k ? x : puce(x))).join("\n"), sansSuivi(lignes.slice(i + 1, j).join("\n")), l.trim() === "??");
      i = j; debut = j + 1;
      continue;
    }
    if (/^\s*\|/.test(l)) continue;
    const s = separateur(l, colle);
    if (s) { ajouter(puce(l.slice(0, s[0])), sansSuivi(l.slice(s[0] + s[1])), s[1] === 3); debut = i + 1; }
  }
  return out;
}
/** Branche écrite dans la note : « #fiches/Biologie ». */
const brancheEcrite = (t) => { const m = t.match(/(?:^|\s)#(?:fiches|flashcards)\/([^\s#,;:!?()[\]{}]+)/i); return m ? m[1].replace(/\/+$/, "").replace(/_/g, " ") : ""; };

/* ================== quand revoir une fiche : FSRS-6 (algorithme libre, sans étapes dans la journée) ================== */
const P = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];
const rond = (x) => Math.round(x * 1e8) / 1e8, borne = (x, a, b) => Math.min(Math.max(x, a), b);
const FACTEUR = rond(Math.exp(Math.log(0.9) / -P[20]) - 1);
/** Chance de s'en souvenir après `t` jours (s : jours au bout desquels il reste 90 %). */
const souvenir = (t, s) => rond((1 + (FACTEUR * t) / s) ** -P[20]);
const difficulte0 = (g) => rond(P[4] - Math.exp((g - 1) * P[5]) + 1);
/** Nouvel état { s, d } après une réponse g (1 à revoir, 2 difficile, 3 bien, 4 facile), `t` jours après la dernière. */
function suite(e, t, g) {
  if (!e) return { s: Math.max(P[g - 1], 0.1), d: borne(difficulte0(g), 1, 10) };
  const { s, d } = e, r = souvenir(t, s);
  const oubli = () => Math.min(rond(s), rond(borne(P[11] * d ** -P[12] * ((s + 1) ** P[13] - 1) * Math.exp((1 - r) * P[14]), 0.001, 36500)));
  const n = g === 1 ? Math.max(oubli(), 0.001) : rond(borne(s * (1 + Math.exp(P[8]) * (11 - d) * s ** -P[9] * (Math.exp((1 - r) * P[10]) - 1) * (g === 2 ? P[15] : 1) * (g === 4 ? P[16] : 1)), 0.001, 36500));
  const d2 = d + rond((-P[6] * (g - 3) * (10 - d)) / 9);
  return { s: n, d: borne(rond(P[7] * difficulte0(4) + (1 - P[7]) * d2), 1, 10) };
}
/** Les quatre suites possibles : [{ s, d, j }] (j : jours avant de revoir la fiche). */
function choixPossibles(e, t, vise) {
  const k = rond((vise ** (1 / -P[20]) - 1) / FACTEUR);
  const l = [1, 2, 3, 4].map((g) => { const x = suite(e, t, g); return { ...x, j: Math.min(Math.max(1, Math.round(x.s * k)), 36500) }; });
  l[0].j = Math.min(l[0].j, l[1].j);
  for (let i = 1; i < 4; i++) l[i].j = Math.max(l[i].j, l[i - 1].j + 1);
  return l;
}
/* ================== fin du calcul ================== */

/* ================== ce qui est gardé ================== */
const DEMAIN = 4; // la journée change à 4 h du matin
const jour = (d = new Date()) => Math.floor((d.getTime() - d.getTimezoneOffset() * 60000 - DEMAIN * 3600000) / 86400000);
const dateDe = (j) => new Date(j * 86400000);
const PLEIN = 800000; // notes.storage : 1 Mo au plus
/** etats : { clé: [stabilité, difficulté, à revoir le, vue le, fois, oublis, question, réponse, note] } ; journal : { jour: { branche: [réponses, réussies, nouvelles] } } */
function lireDonnees() {
  const d = notes.storage.get("donnees", null) || {}, o = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
  const nb = (x) => typeof x === "number" && Number.isFinite(x);
  return {
    v: 1,
    etats: Object.fromEntries(Object.entries(o(d.etats)).filter(([, e]) => Array.isArray(e) && e.length === 9 && e.slice(0, 6).every(nb) && e[0] > 0 && e[1] >= 1 && e[1] <= 10)),
    journal: Object.fromEntries(Object.entries(o(d.journal)).filter(([j, l]) => /^\d+$/.test(j) && l && typeof l === "object").map(([j, l]) => [j, Object.fromEntries(Object.entries(l).filter(([, x]) => Array.isArray(x) && x.length === 3 && x.every(nb)))])),
  };
}
let D = lireDonnees();
function ecrire() {
  const vieux = jour() - 400;
  for (const j of Object.keys(D.journal)) if (+j < vieux) delete D.journal[j];
  // trop de fiches : les plus anciennes qui n'existent plus partent d'abord
  if (JSON.stringify(D).length > PLEIN) {
    const la = new Set(fiches.map((f) => f.id));
    const l = Object.entries(D.etats).filter(([k]) => !la.has(k)).sort((a, b) => a[1][3] - b[1][3]);
    for (const [k] of l.slice(0, Math.max(200, Math.ceil(l.length / 3)))) delete D.etats[k];
  }
  notes.storage.set("donnees", D);
}

/* ================== les fiches des notes ================== */
const ech = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pluriel = (n, un, pl = `${un}s`) => `${n.toLocaleString("fr-FR")} ${n > 1 ? pl : un}`;
const plier = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const HORS = "Mes notes";
let fiches = [], lues = false, lecture = null;

/** Branche d'une note : « #fiches/… », sinon le premier dossier du projet. */
function brancheDe(t, racine) {
  const b = brancheEcrite(t.text);
  if (b) return b;
  if (!racine || !t.path) return HORS;
  const p = t.path.replace(/\\/g, "/"), r = racine.replace(/\\/g, "/").replace(/\/$/, "");
  if (!p.toLowerCase().startsWith(`${r.toLowerCase()}/`)) return HORS;
  const m = p.slice(r.length + 1).split("/");
  return m.length > 1 ? m[0] : r.split("/").pop();
}
/** Relit les notes (jamais celles qui sont verrouillées) et retrouve l'état de chaque fiche. */
function lire() {
  return (lecture ??= (async () => {
    try {
      const racine = notes.project.root(), textes = await notes.notes.texts(["::", "\n?\n", "\n?\r\n", "\n??\n", "\n??\r\n"]);
      const l = [], pris = new Set();
      for (const t of textes) {
        const note = t.path || `#${t.id}`, branche = brancheDe(t, racine), n = empreinte(plier(t.title));
        for (const f of lireFiches(t.text)) {
          const q = empreinte(nu(f.q)), r = empreinte(nu(f.r));
          let id = empreinte(`${q}|${f.sens}|${n}`);
          if (pris.has(id)) id = empreinte(`${id}|${r}`);
          if (pris.has(id)) continue; // la même fiche deux fois dans la note
          pris.add(id);
          l.push({ id, ...f, eq: q, er: r, en: n, titre: t.title || "Sans titre", note, idNote: t.id, chemin: t.path, branche });
        }
      }
      fiches = l;
      if (rattacher(l, pris)) ecrire();
      lues = true;
    } finally { lecture = null; }
    dessinerBarre();
    return fiches;
  })());
}
/** Question corrigée ou note renommée : la fiche garde son état. Vrai si quelque chose a changé. */
function rattacher(l, pris) {
  const sans = l.filter((f) => !D.etats[f.id]);
  if (!sans.length) return false;
  const perdus = Object.entries(D.etats).filter(([k]) => !pris.has(k));
  if (!perdus.length) return false;
  const index = (cle) => { const m = new Map(); for (const x of perdus) { const k = cle(x[1]); m.set(k, m.has(k) ? null : x); } return m; };
  const compte = (cle) => { const m = new Map(); for (const f of sans) m.set(cle(f), (m.get(cle(f)) || 0) + 1); return m; };
  const memeTexte = index((e) => `${e[6]}|${e[7]}`), memeReponse = index((e) => `${e[7]}|${e[8]}`), nbR = compte((f) => `${f.er}|${f.en}`), memeQ = index((e) => `${e[6]}|${e[8]}`), nbQ = compte((f) => `${f.eq}|${f.en}`);
  let ok = false;
  for (const f of sans) {
    const a = memeTexte.get(`${f.eq}|${f.er}`), b = nbR.get(`${f.er}|${f.en}`) === 1 && memeReponse.get(`${f.er}|${f.en}`), c = nbQ.get(`${f.eq}|${f.en}`) === 1 && memeQ.get(`${f.eq}|${f.en}`), x = a || b || c;
    if (!x) continue;
    D.etats[f.id] = [...x[1].slice(0, 6), f.eq, f.er, f.en];
    if (!a) delete D.etats[x[0]]; // même note : l'ancienne question n'existe plus
    ok = true;
  }
  return ok;
}
const etat = (f) => D.etats[f.id] || null;
const aRevoir = (f, j = jour()) => { const e = etat(f); return !!e && e[2] <= j; };
/** Nouvelles fiches encore permises aujourd'hui. */
const resteNeuves = () => Math.max(0, Number(notes.settings.get("neuves")) - Object.values(D.journal[jour()] || {}).reduce((n, x) => n + x[2], 0));
/** Fiches du jour ; les deux sens d'une même fiche ne tombent pas le même jour. */
function duJour(l) {
  const paire = (f) => `${f.note}|${[f.eq, f.er].sort().join("|")}`, j = jour(), prises = new Set(l.filter((f) => etat(f)?.[3] === j).map(paire)), une = (f) => !prises.has(paire(f)) && prises.add(paire(f));
  const revoir = l.filter((f) => aRevoir(f)).filter(une);
  return { revoir, neuves: l.filter((f) => !etat(f)).filter(une).slice(0, resteNeuves()) };
}
/** À faire aujourd'hui pour ces fiches : { revoir, ici: nouvelles du jour, neuves: toutes les nouvelles }. */
function bilan(l) {
  const x = duJour(l);
  return { revoir: x.revoir.length, ici: x.neuves.length, neuves: l.filter((f) => !etat(f)).length };
}
const branches = () => { const m = new Map(); for (const f of fiches) { if (!m.has(f.branche)) m.set(f.branche, []); m.get(f.branche).push(f); } return [...m].sort((a, b) => a[0].localeCompare(b[0], "fr", { numeric: true })); };

/* ================== séance ================== */
/** seance : { file: [fiche], faites, total, libre, vue: réponse montrée, avant: [pour revenir en arrière], nom } */
let seance = null;
const melanger = (l) => { for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; };
/** File du jour : fiches à revoir et nouvelles mêlées. */
function preparer(l, libre) {
  if (libre) return melanger([...l]);
  const x = duJour(l), revoir = melanger(x.revoir), neuves = x.neuves;
  const pas = neuves.length ? (revoir.length + neuves.length) / neuves.length : 0, file = [];
  for (let i = 0; revoir.length || neuves.length; i++) file.push(neuves.length && (!revoir.length || i % pas < 1) ? neuves.shift() : revoir.shift());
  return file;
}
function commencer(l, nom, libre = false) {
  const file = preparer(l, libre);
  if (!file.length) { notes.toast("Rien à revoir pour aujourd'hui.", "ok"); return; }
  seance = { file, faites: 0, total: file.length, libre, vue: false, avant: [], nom, bien: 0 };
  dessiner();
}
/** Réponse donnée : 1 à revoir, 2 difficile, 3 bien, 4 facile. */
function repondre(g) {
  const s = seance, f = s && s.file[0];
  if (!f || !s.vue) return;
  const j = jour(), e = etat(f), J = D.journal[j];
  s.avant.push({ f, e: e && [...e], J: J ? JSON.stringify(J) : null, j, file: [...s.file], faites: s.faites, total: s.total, bien: s.bien });
  if (s.avant.length > 50) s.avant.shift();
  // une fiche ratée revient dans la séance ; seule la première réponse du jour compte pour la suite
  if (!s.libre && !(e && e[3] === j)) {
    const x = choixPossibles(e && { s: e[0], d: e[1] }, e ? Math.max(0, j - e[3]) : 0, Number(notes.settings.get("souvenir")))[g - 1];
    D.etats[f.id] = [Number(x.s.toFixed(4)), Number(x.d.toFixed(4)), j + x.j, j, (e ? e[4] : 0) + 1, (e ? e[5] : 0) + (g === 1 && e ? 1 : 0), f.eq, f.er, f.en];
    const b = ((D.journal[j] ??= {})[f.branche] ??= [0, 0, 0]);
    b[0]++; if (g > 1) b[1]++; if (!e) b[2]++;
    ecrire();
  }
  s.file.shift();
  if (g === 1) s.file.splice(Math.min(s.file.length, 6), 0, f); else { s.faites++; s.bien++; }
  s.vue = false;
  dessinerBarre();
  dessiner();
}
function revenir() {
  const x = seance && seance.avant.pop();
  if (!x) return;
  if (x.e) D.etats[x.f.id] = x.e; else delete D.etats[x.f.id];
  if (x.J) D.journal[x.j] = JSON.parse(x.J); else delete D.journal[x.j];
  Object.assign(seance, { file: x.file, faites: x.faites, total: x.total, bien: x.bien, vue: true });
  if (!seance.libre) ecrire();
  dessinerBarre();
  dessiner();
}
/** Dans combien de temps, en court. */
const dans = (j) => (j < 1 ? "auj." : j === 1 ? "demain" : j < 31 ? `${j} j` : j < 365 ? `${String(Math.round(j / 3.04) / 10).replace(".", ",")} mois` : `${String(Math.round(j / 36.5) / 10).replace(".", ",")} ans`);

/* ================== fenêtre ================== */
notes.ui.addStyle(`
.fch { display: flex; flex-direction: column; height: min(620px, calc(100vh - 176px)); min-height: 270px; font: 13.5px/1.5 var(--font); color: var(--text); }
.fch h4 { margin: 0 0 9px; font: 600 14px var(--display); } .fch p { margin: 0; } .fch .fch-aide { color: var(--muted); font-size: 12.5px; }
.fch-b { height: 34px; padding: 0 14px; border: 1px solid var(--line-2); border-radius: 9px; background: var(--surface-2); color: var(--text); font: 600 13px var(--font); cursor: pointer; white-space: nowrap; } .fch-b:hover { border-color: var(--accent); } .fch-b:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; } .fch-b:disabled { opacity: .4; pointer-events: none; }
.fch-b.pr { background: var(--accent); border-color: transparent; color: var(--accent-ink); } .fch-b.pr:hover { filter: brightness(1.07); } .fch-b.nu { height: 28px; padding: 0 8px; border-color: transparent; background: transparent; color: var(--muted); font-weight: 500; } .fch-b.nu:hover { background: var(--surface-3); color: var(--text); }
.fch-ong { display: flex; gap: 2px; flex: none; border-bottom: 1px solid var(--line-2); } .fch-ong button { padding: 8px 13px 9px; margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--muted); font: 600 13px var(--font); cursor: pointer; } .fch-ong button:hover, .fch-ong button.on { color: var(--text); } .fch-ong button.on { border-bottom-color: var(--accent); } .fch-ong button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.fch-corps { flex: 1; min-height: 0; overflow: auto; padding: 18px 2px 6px; }
.fch-haut { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 26px; margin-bottom: 20px; } .fch-haut > div { flex: 1; min-width: 200px; } .fch-nb { font: 700 42px/1 var(--display); letter-spacing: -.02em; } .fch-nb small { font: 500 15px var(--font); letter-spacing: 0; color: var(--muted); margin-left: 7px; }
.fch-tab { width: 100%; border-collapse: collapse; } .fch-tab th { padding: 6px 10px; text-align: right; font: 600 12px var(--font); color: var(--muted); border-bottom: 1px solid var(--line-2); white-space: nowrap; } .fch-tab td { padding: 7px 10px; text-align: right; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; } .fch-tab .g { text-align: left; overflow-wrap: anywhere; } .fch-tab .n { width: 1%; white-space: nowrap; } .fch-tab b { font-weight: 600; } .fch-tab tr.note td { color: var(--muted); padding: 4px 10px; border-bottom-color: transparent; } .fch-tab tr.note .g { padding-left: 32px; } .fch-tab .vide { color: var(--muted); }
.fch-plier { width: 20px; height: 20px; margin-right: 2px; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--muted); font: 11px var(--font); cursor: pointer; } .fch-plier:hover { background: var(--surface-3); color: var(--text); } .fch-plier:focus-visible { outline: 2px solid var(--accent); }
.fch-seance { flex: 1; min-height: 0; display: flex; flex-direction: column; } .fch-ligne { display: flex; align-items: center; gap: 12px; flex: none; color: var(--muted); font-size: 12.5px; } .fch-ligne > span:first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fch-avance { height: 4px; margin: 9px 0 0; border-radius: 2px; background: var(--surface-3); flex: none; overflow: hidden; } .fch-avance i { display: block; height: 100%; background: var(--accent-text); transition: width .2s; }
.fch-carte { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; padding: 14px 6px; } .fch-carte > div { margin: auto 0; } .fch .fch-q, .fch .fch-r { padding: 0; background: transparent; text-align: center; overflow-wrap: anywhere; } .fch .fch-q { font-size: 21px; line-height: 1.45; } .fch .fch-r { font-size: 18px; line-height: 1.5; margin-top: 20px; padding-top: 20px; border-top: 1px solid var(--line-2); } .fch :is(.fch-q, .fch-r):has(ul, ol, pre, table, br, p + p, [data-src^="md:code"]) { text-align: left; }
.fch-rep { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; flex: none; margin-top: 12px; } .fch-rep.un { grid-template-columns: 1fr; } .fch-rep.un .fch-b { height: 48px; } .fch-rep .fch-b { height: 52px; padding: 0 6px; line-height: 1.3; } .fch-rep small { display: block; font: 12px var(--font); color: var(--muted); } .fch-rep .pr small { color: inherit; opacity: .75; }
.fch-pied { display: flex; align-items: center; gap: 6px; flex: none; margin-top: 8px; } .fch-pied span { flex: 1; }
.fch-tuiles { display: flex; flex-wrap: wrap; gap: 10px 34px; margin-bottom: 22px; } .fch-tuiles span { display: block; color: var(--muted); font-size: 12px; } .fch-tuiles b { font: 700 22px/1.3 var(--display); }
.fch-cols { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 10px; height: 130px; margin-bottom: 26px; max-width: 520px; } .fch-cols div { display: grid; grid-template-rows: 1fr auto; text-align: center; color: var(--muted); font-size: 12px; } .fch-cols i { align-self: center; width: min(26px, 70%); min-height: 2px; border-radius: 4px 4px 0 0; background: var(--accent-text); } .fch-cols b { display: block; color: var(--text); font-weight: 600; margin-bottom: 3px; } .fch-cols span { display: flex; flex-direction: column; justify-content: end; } .fch-cols small { margin-top: 5px; font-size: 12px; border-top: 1px solid var(--line-2); padding-top: 4px; }
.fch-part { display: inline-flex; width: 130px; height: 8px; border-radius: 4px; overflow: hidden; background: var(--surface-3); gap: 1px; vertical-align: middle; } .fch-part i { background: var(--accent-text); } .fch-part i.m { opacity: .45; }
.fch-vide { max-width: 560px; margin: 8px auto; } .fch-vide pre { margin: 12px 0; padding: 13px 15px; border-radius: 10px; background: var(--code-bg, var(--surface-2)); font: 13px/1.7 var(--mono); white-space: pre-wrap; } .fch-vide p { margin-bottom: 9px; color: var(--muted); } .fch-vide h4 { font-size: 17px; }
`);
let racine = null, fermerFenetre = null, onglet = "revoir";
const ouvertes = new Set(); // branches dépliées
const btn = (a, t, cls = "", plus = "") => `<button type="button" class="fch-b ${cls}" data-a="${a}" ${plus}>${t}</button>`;

const AIDE = `<h4>Écris ta première fiche</h4><p>Dans n'importe quelle note, mets « :: » entre la question et la réponse. Chaque ligne devient une fiche.</p>
<pre>Capitale de l'Australie :: Canberra
chien ::: dog
Quelles sont les 3 couches de la Terre
?
- la croûte
- le manteau
- le noyau</pre><p>« ::: » fait deux fiches, une dans chaque sens. Un « ? » seul sur sa ligne sépare une longue question d'une longue réponse ; une ligne vide termine la fiche.</p>`;

function pageRevoir() {
  if (!fiches.length) return `<div class="fch-vide">${AIDE}${btn("exemple", "Créer une note d'exemple", "pr")} ${btn("relire", "Relire mes notes")}</div>`;
  const b = bilan(fiches), n = b.revoir + b.ici, l = branches();
  const seules = l.length === 1;
  const ligne = (nom, x, cls, plus) => { const y = bilan(x); return `<tr class="${cls}"><td class="g">${plus}${cls ? ech(nom) : `<b>${ech(nom)}</b>`}</td><td>${y.revoir || `<span class="vide">0</span>`}</td><td>${y.neuves || `<span class="vide">0</span>`}</td><td>${x.length}</td><td class="n">`; };
  return `<div class="fch-haut"><div><div class="fch-nb">${n.toLocaleString("fr-FR")}<small>${n > 1 ? "fiches" : "fiche"} pour aujourd'hui</small></div><p class="fch-aide" style="margin-top:7px">${b.revoir} à revoir, ${pluriel(b.ici, "nouvelle")}${b.neuves > b.ici ? ` (${b.neuves - b.ici} en attente pour les jours suivants)` : ""}</p></div>${btn("tout", n ? "Réviser" : "C'est fait pour aujourd'hui", "pr", n ? "" : "disabled")}</div>
    <table class="fch-tab"><thead><tr><th class="g">Branche</th><th>À revoir</th><th>Nouvelles</th><th>Total</th><th></th></tr></thead><tbody>${l.map(([nom, x], i) => {
      const y = bilan(x), par = new Map();
      for (const f of x) { if (!par.has(f.note)) par.set(f.note, []); par.get(f.note).push(f); }
      const ouvert = seules || ouvertes.has(nom), agir = (k, z, w) => `${btn("branche", "Réviser", "nu", `${k} ${z.revoir + z.ici ? "" : "disabled"} aria-label="Réviser ${ech(w)}"`)}${btn("libre", "Tout revoir", "nu", `${k} data-tip="Toutes les fiches, sans changer leur programme. Pratique la veille d'un examen."`)}`;
      return `${ligne(nom, x, "", seules ? "" : `<button type="button" class="fch-plier" data-a="plier" data-i="${i}" aria-expanded="${ouvert}" aria-label="Notes de ${ech(nom)}">${ouvert ? "▾" : "▸"}</button>`)}${agir(`data-i="${i}"`, y, nom)}</td></tr>${ouvert ? [...par].map(([note, z]) => `${ligne(z[0].titre, z, "note", "")}${agir(`data-i="${i}" data-n="${ech(note)}"`, bilan(z), z[0].titre)}</td></tr>`).join("") : ""}`;
    }).join("")}</tbody></table><p class="fch-aide" style="margin-top:14px">Une branche est le premier dossier du projet ouvert, ou le mot-clé écrit dans la note : « #fiches/Biologie ». ${btn("relire", "Relire mes notes", "nu")}</p>`;
}

function pageSeance() {
  const s = seance, f = s.file[0];
  if (!f) {
    const b = bilan(fiches), n = s.libre ? 0 : b.revoir + b.ici;
    return `<div class="fch-corps"><div class="fch-vide" style="text-align:center;padding-top:50px"><h4>${s.libre ? "Tout est revu" : "Bien joué"}</h4><p>${pluriel(s.faites, "fiche")} ${s.faites > 1 ? "révisées" : "révisée"} (${ech(s.nom)}).${s.libre ? " Leur programme n'a pas changé." : ""}</p>${n ? `${btn("tout", `Continuer (${n})`, "pr")} ` : ""}${btn("fin", "Retour", n ? "" : "pr")} ${s.avant.length ? btn("revenir", "Revenir à la dernière fiche", "nu") : ""}</div></div>`;
  }
  const e = etat(f), j = jour(), deja = s.libre || (e && e[3] === j);
  const c = !s.vue || deja ? null : choixPossibles(e && { s: e[0], d: e[1] }, e ? Math.max(0, j - e[3]) : 0, Number(notes.settings.get("souvenir")));
  const rep = [["À revoir", "dans un instant"], ["Difficile"], ["Bien"], ["Facile"]];
  return `<div class="fch-seance"><div class="fch-ligne"><span>${ech(f.branche)} › ${ech(f.titre)}${f.sens ? " (sens inverse)" : ""}${e ? "" : " · nouvelle"}${s.libre ? " · révision libre" : ""}</span><span>${s.faites} / ${s.total}</span></div><div class="fch-avance"><i style="width:${((s.faites / s.total) * 100).toFixed(1)}%"></i></div>
    <div class="fch-carte" tabindex="-1"><div><div class="fch-q"></div>${s.vue ? `<div class="fch-r"></div>` : ""}</div></div>
    ${s.vue ? `<div class="fch-rep">${rep.map(([t, x], i) => btn("rep", `${t}<small>${x || (c ? dans(c[i].j) : "vu")}</small>`, i === 2 ? "pr" : "", `data-g="${i + 1}" data-tip="Touche ${i + 1}"`)).join("")}</div>` : `<div class="fch-rep un">${btn("voir", "Voir la réponse<small>Espace</small>", "pr")}</div>`}
    <div class="fch-pied">${btn("revenir", "← Fiche d'avant", "nu", s.avant.length ? "" : "disabled")}${btn("note", "Ouvrir la note", "nu")}<span></span>${btn("fin", "Arrêter", "nu")}</div></div>`;
}

/** Réussite des 30 derniers jours : { branche: [réponses, réussies] }. */
function reussite() {
  const j = jour(), r = {};
  for (const [k, l] of Object.entries(D.journal)) if (+k > j - 30) for (const [b, x] of Object.entries(l)) { const y = (r[b] ??= [0, 0]); y[0] += x[0]; y[1] += x[1]; }
  return r;
}
function serie() { let j = jour(), n = 0; if (!D.journal[j]) j--; while (D.journal[j]) { n++; j--; } return n; }
function pageStats() {
  const l = branches(), j = jour(), r = reussite(), tot = Object.values(r).reduce((a, x) => [a[0] + x[0], a[1] + x[1]], [0, 0]);
  if (!Object.keys(D.etats).length) return `<div class="fch-vide" style="text-align:center;padding-top:40px"><h4>Pas encore de statistiques</h4><p>Elles arrivent dès ta première révision.</p></div>`;
  const pc = ([n, ok]) => (n ? `${Math.round((ok / n) * 100)} %` : "—"), auj = Object.values(D.journal[j] || {}).reduce((n, x) => n + x[0], 0);
  // fiches prévues ces 7 jours (aujourd'hui : avec le retard)
  const prevu = Array.from({ length: 7 }, (_, i) => fiches.filter((f) => { const e = etat(f); return e && (i ? e[2] === j + i : e[2] <= j); }).length), max = Math.max(...prevu, 1);
  const durs = fiches.filter((f) => etat(f) && etat(f)[5] >= 3).sort((a, b) => etat(b)[5] - etat(a)[5]).slice(0, 8);
  return `<div class="fch-tuiles"><div><span>Aujourd'hui</span><b>${auj}</b></div><div><span>Jours de suite</span><b>${serie()}</b></div><div><span>Réponses sues, 30 jours</span><b>${pc(tot)}</b></div><div><span>Fiches apprises</span><b>${fiches.filter((f) => etat(f)).length} / ${fiches.length}</b></div></div>
    <h4>À revoir ces 7 jours</h4><div class="fch-cols">${prevu.map((n, i) => `<div><span><b>${n}</b><i style="height:${Math.round((n / max) * 70)}px"></i></span><small>${i ? dateDe(j + i).toLocaleDateString("fr-FR", { weekday: "short", timeZone: "UTC" }) : "auj."}</small></div>`).join("")}</div>
    <h4>Par branche</h4><table class="fch-tab" style="margin-bottom:24px"><thead><tr><th class="g">Branche</th><th>Fiches</th><th class="g">Retenues</th><th>Sues, 30 jours</th></tr></thead><tbody>${l.map(([nom, x]) => {
      const loin = x.filter((f) => etat(f) && etat(f)[2] - etat(f)[3] >= 21).length, vues = x.filter((f) => etat(f)).length;
      return `<tr><td class="g"><b>${ech(nom)}</b></td><td>${x.length}</td><td class="g"><span class="fch-part" data-tip="${loin} bien retenues, ${vues - loin} en cours, ${x.length - vues} nouvelles"><i style="width:${(loin / x.length) * 100}%"></i><i class="m" style="width:${((vues - loin) / x.length) * 100}%"></i></span> ${Math.round((loin / x.length) * 100)} %</td><td>${pc(r[nom] || [0, 0])}</td></tr>`;
    }).join("")}</tbody></table><p class="fch-aide" style="margin:-14px 0 22px">Retenue : la fiche ne revient que dans 3 semaines ou plus.</p>
    ${durs.length ? `<h4>Les fiches qui résistent</h4><table class="fch-tab"><tbody>${durs.map((f) => `<tr><td class="g">${ech(nuAffiche(f.q))}</td><td class="g vide">${ech(f.titre)}</td><td class="n">${pluriel(etat(f)[5], "oubli")}</td><td class="n">${btn("note", "Ouvrir la note", "nu", `data-f="${f.id}"`)}</td></tr>`).join("")}</tbody></table><p class="fch-aide" style="margin-top:9px">Souvent, il vaut mieux les réécrire : une question plus courte, une seule chose à la fois.</p>` : ""}`;
}
const nuAffiche = (q) => { const t = q.replace(/\\([^\w\s])/g, "$1").replace(/[*_`]/g, "").replace(/\s+/g, " "); return t.length > 110 ? `${t.slice(0, 110)}…` : t; };

let dessin = 0;
function dessiner() {
  if (!racine || !racine.isConnected) return;
  const n = ++dessin;
  if (!lues) { racine.innerHTML = `<p class="fch-aide" style="margin:auto" role="status">Lecture de tes notes…</p>`; return; }
  if (seance) {
    racine.innerHTML = pageSeance();
    const f = seance.file[0];
    if (f) { remplir(racine.querySelector(".fch-q"), f.q, n); if (seance.vue) remplir(racine.querySelector(".fch-r"), f.r, n); }
    racine.querySelector(seance.vue ? ".fch-rep .pr" : ".fch-rep .pr, .fch-vide .pr")?.focus({ preventScroll: true });
    return;
  }
  const haut = racine.querySelector(".fch-corps")?.scrollTop || 0;
  racine.innerHTML = `<div class="fch-ong" role="tablist">${[["revoir", "À revoir"], ["stats", "Progrès"]].map(([id, t]) => `<button type="button" role="tab" data-a="onglet" data-id="${id}" class="${onglet === id ? "on" : ""}" aria-selected="${onglet === id}">${t}</button>`).join("")}</div><div class="fch-corps">${onglet === "stats" ? pageStats() : pageRevoir()}</div>`;
  racine.querySelector(".fch-corps").scrollTop = haut;
}
/** Question ou réponse avec sa mise en forme (gras, listes, code, formules). */
async function remplir(el, texte, n) {
  el.textContent = nuAffiche(texte);
  try { const b = await notes.notes.parse(texte); if (n === dessin && el.isConnected) await notes.notes.preview(el, b, { math: true }); } catch { /* le texte simple reste */ }
}
async function ouvrirNote(f) {
  fermerFenetre?.(null);
  try {
    if (f.idNote != null && notes.notes.list().some((x) => x.id === f.idNote)) await notes.notes.open(f.idNote); else if (f.chemin) await notes.project.open(f.chemin);
    // premier bout de texte sans mise en forme, dans le sens où il est écrit
    notes.notes.reveal((f.sens ? f.r : f.q).split(/[*_`$\n[\]\\]+/).map((x) => x.trim()).filter(Boolean).sort((a, b) => b.length - a.length)[0] || "");
  } catch (e) { notes.toast(String((e && e.message) || e), "error"); }
}
async function exemple() {
  fermerFenetre?.(null);
  const b = await notes.notes.parse("Capitale de l'Australie :: Canberra\nAnnée de la chute du mur de Berlin :: 1989\nchien ::: dog\n\nQuelles sont les 3 couches de la Terre\n?\n- la croûte\n- le manteau\n- le noyau\n\nRemplace ces lignes par tes fiches, puis ouvre **Fiches de révision** avec Ctrl+Alt+F.");
  await notes.notes.create({ title: "Mes premières fiches", blocks: b });
}
const choisies = (b) => { const [nom, l] = branches()[+b.dataset.i]; return b.dataset.n ? [l.find((f) => f.note === b.dataset.n).titre, l.filter((f) => f.note === b.dataset.n)] : [nom, l]; };
const ACTIONS = {
  onglet: (b) => { onglet = b.dataset.id; dessiner(); racine.querySelector(".fch-ong .on").focus(); },
  tout: () => commencer(fiches, "toutes les branches"),
  branche: (b) => { const [nom, l] = choisies(b); commencer(l, nom); }, libre: (b) => { const [nom, l] = choisies(b); commencer(l, nom, true); },
  plier: (b) => { const nom = branches()[+b.dataset.i][0]; if (!ouvertes.delete(nom)) ouvertes.add(nom); dessiner(); racine.querySelector(`.fch-plier[data-i="${b.dataset.i}"]`)?.focus(); },
  voir: () => { seance.vue = true; dessiner(); }, rep: (b) => repondre(+b.dataset.g), revenir, fin: () => { seance = null; dessiner(); racine.querySelector(".fch-haut .pr")?.focus(); },
  note: (b) => ouvrirNote(b.dataset.f ? fiches.find((f) => f.id === b.dataset.f) : seance.file[0]),
  exemple, relire: async () => { lues = false; dessiner(); await lire().catch(dire); lues = true; dessiner(); notes.toast(`${pluriel(fiches.length, "fiche")} trouvée${fiches.length > 1 ? "s" : ""}.`, "ok"); },
};
const dire = (e) => notes.toast(String((e && e.message) || e), "error");
/** Clavier pendant une séance : Espace ou Entrée, 1 à 4, Ctrl+Z ; Échap arrête la séance avant de fermer. */
function surTouche(e) {
  if (!racine || !racine.isConnected || !seance) return;
  const prendre = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (e.key === "Escape") { prendre(); ACTIONS.fin(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z") { prendre(); revenir(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || !seance.file.length) return;
  // clavier AZERTY : la touche 1 donne « & », sa place est la même
  const g = /^(Digit|Numpad)[1-4]$/.test(e.code) ? +e.code.slice(-1) : 0;
  if (g && seance.vue) { prendre(); if (!e.repeat) repondre(g); }
  else if (e.key === " " || e.key === "Enter") {
    if (e.key === "Enter" && e.target.closest?.(".fch-pied")) return;
    prendre();
    if (e.repeat) return;
    if (!seance.vue) ACTIONS.voir(); else repondre(e.key === "Enter" && e.target.dataset?.g ? +e.target.dataset.g : 3);
  }
}
/** Ouvre la fenêtre ; branche : commence tout de suite par celle-là. */
async function ouvrir({ branche = null, page = "revoir" } = {}) {
  onglet = page; seance = null;
  const partir = () => { if (branche == null) return; const x = branches().find(([n]) => plier(n) === plier(branche)); if (!x) { notes.toast(`Aucune fiche dans « ${branche} ».`, "info"); return; } const b = bilan(x[1]); commencer(x[1], x[0], !(b.revoir + b.ici)); };
  if (racine) { dessiner(); partir(); return; }
  lues = false;
  await notes.ui.dialog({
    title: "Fiches de révision", width: 820, actions: [{ label: "Fermer", value: null }],
    render(el, close) {
      racine = document.createElement("div");
      racine.className = "fch";
      el.appendChild(racine);
      fermerFenetre = close;
      racine.addEventListener("click", (e) => { const b = e.target.closest("[data-a]"); if (b && !b.disabled && ACTIONS[b.dataset.a]) ACTIONS[b.dataset.a](b); });
      window.addEventListener("keydown", surTouche, true);
      requestAnimationFrame(async () => { dessiner(); await lire().catch(dire); lues = true; dessiner(); if (racine && !seance) racine.querySelector(".fch-haut .pr:not(:disabled), .fch-vide .pr")?.focus(); partir(); });
    },
  });
  fini();
}
function fini() { window.removeEventListener("keydown", surTouche, true); racine = null; fermerFenetre = null; seance = null; }

/* ================== en haut de la fenêtre, commandes, autres extensions ================== */
let barre = null;
function dessinerBarre() {
  const b = lues && notes.settings.get("barre") ? bilan(fiches) : null, n = b ? b.revoir + b.ici : 0;
  if (!n) { barre?.dispose(); barre = null; return; }
  const o = { text: pluriel(n, "fiche"), tooltip: `${pluriel(n, "fiche")} à réviser aujourd'hui`, icon: "zap" };
  if (barre) barre.update({ text: o.text, tooltip: o.tooltip }); else barre = notes.statusBar.add({ ...o, onClick: () => ouvrir() });
}
const relireSiBesoin = () => { if (notes.settings.get("barre") && !racine) lire().catch(() => {}); };
setTimeout(relireSiBesoin, 4000);
setInterval(relireSiBesoin, 20 * 60000);
notes.on("project", () => setTimeout(relireSiBesoin, 1500));
notes.settings.onChange(() => { if (notes.settings.get("barre") && !lues) relireSiBesoin(); dessinerBarre(); if (!seance) dessiner(); });

notes.toolbar.add({ icon: "zap", tooltip: "Fiches de révision", onClick: () => ouvrir() });
notes.commands.register("ouvrir", "Fiches : réviser", () => ouvrir(), { key: "Ctrl+Alt+F" });
notes.commands.register("progres", "Fiches : mes progrès", () => ouvrir({ page: "stats" }));
notes.commands.register("exemple", "Fiches : créer une note d'exemple", () => exemple().catch(dire));
if (notes.share) notes.share.provide({
  /** { branche: [à faire aujourd'hui, total] }, après avoir relu les notes. */
  branches: async () => { if (!lues) await lire(); return Object.fromEntries(branches().map(([n, l]) => { const b = bilan(l); return [n, [b.revoir + b.ici, l.length]]; })); },
  reviser: (branche) => ouvrir({ branche }),
});

function deactivate() { if (fermerFenetre) fermerFenetre(null); fini(); }
