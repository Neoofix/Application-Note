// Note du jour et modèles — extension officielle de Notes (par Neoofix).
// Une note par jour (dans le projet, un coffre Obsidian ou Notes) et des modèles de note avec des variables.
// Exemple d'utilisation de l'API : notes.notes (blocs, création), notes.ui.dialog, notes.templates.addNote,
// notes.panels, notes.on("start"), réglages et stockage.

/* ================== dates ================== */
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const MOIS_COURTS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const p2 = (n) => String(n).padStart(2, "0");
const majuscule = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plier = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const echapper = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Le même jour à midi (aucun décalage avec l'heure d'été), plus `n` jours. */
const jourPlus = (d, n = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
const aujourdhui = () => jourPlus(new Date());
const iso = (d) => `${String(d.getFullYear()).padStart(4, "0")}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const longue = (d) => `${JOURS[d.getDay()]} ${d.getDate() === 1 ? "1er" : d.getDate()} ${MOIS[d.getMonth()]} ${d.getFullYear()}`;
/** Semaine ISO : { n, annee }. */
function semaine(d) {
  const j = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  const jeudi = j - ((new Date(j * 86400000).getUTCDay() + 6) % 7) + 3;
  const annee = new Date(jeudi * 86400000).getUTCFullYear();
  return { n: 1 + Math.floor((jeudi - Date.UTC(annee, 0, 1) / 86400000) / 7), annee };
}
const quantieme = (d) => Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(d.getFullYear(), 0, 0)) / 86400000);

/** Date au format de moment.js (celui d'Obsidian) : « YYYY/MM - MMMM/YYYY-MM-DD », [texte] gardé tel quel. AAAA et JJ aussi. */
function formater(format, d) {
  const s = semaine(d);
  const v = {
    YYYY: () => String(d.getFullYear()), AAAA: () => String(d.getFullYear()), YY: () => p2(d.getFullYear() % 100),
    MMMM: () => MOIS[d.getMonth()], MMM: () => MOIS_COURTS[d.getMonth()], MM: () => p2(d.getMonth() + 1), M: () => d.getMonth() + 1,
    DDDD: () => String(quantieme(d)).padStart(3, "0"), DDD: () => quantieme(d), Do: () => (d.getDate() === 1 ? "1er" : d.getDate()),
    DD: () => p2(d.getDate()), JJ: () => p2(d.getDate()), D: () => d.getDate(),
    dddd: () => JOURS[d.getDay()], ddd: () => JOURS[d.getDay()].slice(0, 3) + ".", dd: () => JOURS[d.getDay()].slice(0, 2), d: () => d.getDay(),
    GGGG: () => s.annee, gggg: () => s.annee, WW: () => p2(s.n), ww: () => p2(s.n), W: () => s.n, w: () => s.n, E: () => d.getDay() || 7, Q: () => Math.floor(d.getMonth() / 3) + 1,
    HH: () => p2(d.getHours()), H: () => d.getHours(), hh: () => p2(d.getHours() % 12 || 12), h: () => d.getHours() % 12 || 12,
    mm: () => p2(d.getMinutes()), m: () => d.getMinutes(), ss: () => p2(d.getSeconds()), s: () => d.getSeconds(), A: () => (d.getHours() < 12 ? "AM" : "PM"), a: () => (d.getHours() < 12 ? "am" : "pm"),
  };
  return String(format).replace(/\[([^\]]*)\]|YYYY|AAAA|YY|MMMM|MMM|MM|M|DDDD|DDD|Do|DD|JJ|D|dddd|ddd|dd|d|GGGG|gggg|WW|ww|W|w|E|Q|HH|H|hh|h|mm|m|ss|s|A|a/g, (m, texte) => (texte !== undefined ? texte : String(v[m]())));
}

/** Chemin relatif sûr : pas de caractère interdit, pas de « .. », .md ou .txt à la fin. */
function cheminPropre(rel, ext = ".md") {
  const parts = String(rel).split(/[\\/]+/).map((x) => x.replace(/[:*?"<>|\u0000-\u001f]/g, "-").trim().replace(/[. ]+$/, "")).filter((x) => x && !/^\.+$/.test(x));
  const rest = parts.join("/") || "Journal";
  return /\.(md|txt)$/i.test(rest) ? rest : rest + ext;
}
/** Chemin du réglage : {année}, {mois}, {nom du mois}… */
function cheminReglage(modele, d) {
  const v = {
    annee: String(d.getFullYear()), mois: p2(d.getMonth() + 1), "nom du mois": majuscule(MOIS[d.getMonth()]), jour: p2(d.getDate()),
    "nom du jour": majuscule(JOURS[d.getDay()]), semaine: p2(semaine(d).n), date: iso(d),
  };
  return cheminPropre(String(modele).replace(/\{([^{}]+)\}/g, (m, k) => v[plier(k)] ?? m));
}
const chemin = (racine, rel) => notes.fs.join(racine, rel);

/* ================== où est la note du jour ? ================== */
const DEFAUT = "Journal/{année}/{mois} - {nom du mois}/{date}.md";
/** Réglages des notes quotidiennes d'un coffre Obsidian ({ folder, format, template }), ou null. */
async function reglagesObsidian(racine) {
  if (!notes.settings.get("obsidian")) return null;
  const f = chemin(racine, ".obsidian/daily-notes.json");
  if (!(await notes.fs.exists(f))) return null;
  try {
    const c = JSON.parse(await notes.fs.read(f)) || {};
    const txt = (x) => (typeof x === "string" ? x.trim() : "");
    return { folder: txt(c.folder).replace(/^[\\/]+|[\\/]+$/g, ""), format: txt(c.format) || "YYYY-MM-DD", template: txt(c.template).replace(/^[\\/]+/, "") };
  } catch { return null; }
}
/** { racine: null } : dans Notes ; sinon { racine, fichier(d), obsidian, lf }. */
async function lieu() {
  const ou = notes.settings.get("ou");
  const dossier = (notes.settings.get("dossier") || "").trim();
  if (ou === "dossier" && !dossier) throw new Error("Choisis d'abord le dossier du journal (Ctrl+Maj+P, « Journal : choisir le dossier… »).");
  const racine = ou === "notes" ? null : ou === "dossier" ? dossier : notes.project.shown();
  if (!racine) return { racine: null };
  if (ou === "dossier" && !(await notes.fs.exists(racine))) throw new Error(`Le dossier du journal est introuvable : ${racine}`);
  const ob = await reglagesObsidian(racine);
  const lf = !!ob || (await notes.fs.exists(chemin(racine, ".obsidian")));
  const modele = (notes.settings.get("chemin") || "").trim() || DEFAUT;
  return {
    racine, obsidian: ob, lf,
    fichier: (d) => chemin(racine, ob ? cheminPropre(`${ob.folder}/${formater(ob.format, d)}`) : cheminReglage(modele, d)),
  };
}
const titreJour = (d) => (notes.settings.get("titre") === "iso" ? iso(d) : majuscule(longue(d)));
/** Note du jour gardée dans Notes (hors projet), retrouvée par son titre. */
function noteDuJour(d, liste = notes.notes.list()) {
  const noms = [plier(longue(d)), iso(d)];
  return liste.find((n) => !n.project && noms.includes(plier(n.title))) || null;
}
const memeChemin = (a, b) => String(a || "").replace(/\\/g, "/").toLowerCase() === String(b || "").replace(/\\/g, "/").toLowerCase();
/** Jour de la note ouverte, si c'est une note du jour. */
function jourOuvert(l) {
  const n = notes.editor.note();
  if (!n) return null;
  const t = aujourdhui();
  for (let i = 0; i <= 800; i++) {
    for (const d of i ? [jourPlus(t, -i), jourPlus(t, i)] : [t]) {
      if (l.racine ? memeChemin(l.fichier(d), n.path) : [plier(longue(d)), iso(d)].includes(plier(n.title))) return d;
    }
  }
  return null;
}
const existe = async (l, d) => (l.racine ? notes.fs.exists(l.fichier(d)) : !!noteDuJour(d));

/* ================== modèles ================== */
const FOURNIS = [
  { id: "journal", nom: "Journal", description: "Humeur, priorités, faits du jour", titre: "{{jour}} {{date}}", texte: `# {{date longue}}

**Humeur :** …/5

## Trois priorités

- [ ] {{curseur}}
- [ ] 
- [ ] 

## Ce qui s'est passé



## Trois choses positives

1. 
2. 
3. 

## Pour demain

- ` },
  { id: "reunion", nom: "Réunion", description: "Ordre du jour, décisions, actions", titre: "Réunion du {{date:DD-MM-YYYY}}", texte: `# {{titre}}

**Sujet :** {{question:Sujet de la réunion}}
**Date :** {{jour}} {{date}} à {{heure}}
**Participants :** {{question:Participants}}

## Ordre du jour

1. {{curseur}}

## Notes



## Décisions

- 

## À faire

| Action | Qui | Pour quand |
| --- | --- | --- |
|  |  |  |
|  |  |  |` },
  { id: "compte-rendu", nom: "Compte rendu", description: "Résumé, déroulé, conclusion", titre: "Compte rendu du {{date:DD-MM-YYYY}}", texte: `# {{titre}}

**Objet :** {{question:De quoi s'agit-il ?}}
**Rédigé le :** {{date}}

## En résumé

{{curseur}}

## Déroulé

1. 

## Points importants

- 

## Conclusion et suites

- [ ] ` },
  { id: "courses", nom: "Liste de courses", description: "Par rayon, à cocher", titre: "Courses du {{date:DD-MM-YYYY}}", texte: `# {{titre}}

## Fruits et légumes

- [ ] {{curseur}}

## Frais

- [ ] 

## Épicerie

- [ ] 

## Maison

- [ ] ` },
  { id: "revision", nom: "Fiche de révision", description: "Définitions, formules, questions", titre: "Fiche : {{question:Sujet de la fiche}}", texte: `# {{titre}}

**Matière :** {{question:Matière}}
**Fiche du :** {{date}}

## L'essentiel

{{curseur}}

## Définitions

| Mot | Définition |
| --- | --- |
|  |  |
|  |  |

## À savoir par cœur

- 

## Pour m'interroger

- [ ] 
- [ ] ` },
  { id: "cours", nom: "Cours", description: "Plan, notes, à revoir", titre: "Cours : {{question:Matière}}", texte: `# {{titre}}

**{{jour}} {{date}}** · Chapitre : {{question:Chapitre}}

## Plan

1. {{curseur}}

## Notes



## À retenir

> 

## À revoir

- [ ] ` },
  { id: "projet", nom: "Projet", description: "But, étapes, idées", titre: "{{question:Nom du projet}}", texte: `# {{titre}}

*Commencé le {{date}}*

## But

{{curseur}}

## Étapes

- [ ] 
- [ ] 
- [ ] 

## Idées

- 

## Liens et ressources

- ` },
  { id: "recette", nom: "Recette", description: "Ingrédients et préparation", titre: "{{question:Nom de la recette}}", texte: `# {{titre}}

**Pour :** {{question:Nombre de personnes}} personnes · **Préparation :** … min · **Cuisson :** … min

## Ingrédients

- {{curseur}}

## Préparation

1. 

## Astuces

- ` },
  { id: "semaine", nom: "Revue de la semaine", description: "Bilan et semaine suivante", titre: "Semaine {{semaine}} de {{année}}", texte: `# {{titre}}

## Ce qui a bien marché

- {{curseur}}

## Ce qui a coincé

- 

## Ce que j'ai appris

- 

## La semaine prochaine

- [ ] 
- [ ] 
- [ ] ` },
];
/** Variables proposées dans la fenêtre « Modifier un modèle ». */
const VARIABLES = ["{{titre}}", "{{date}}", "{{date longue}}", "{{date:AAAA-MM-JJ}}", "{{heure}}", "{{jour}}", "{{mois}}", "{{année}}", "{{semaine}}", "{{hier}}", "{{demain}}", "{{curseur}}", "{{question:Ta question}}"];

/* Stockage : { miens: [{ id, nom, description, titre, blocs }], caches: [id], ordre: [id] }.
   Un modèle fourni modifié est gardé dans « miens » sous le même id. */
const TAILLE_MAX = 200000;
const TOTAL_MAX = 900000;
const lireModeles = () => ({ miens: [], caches: [], ordre: [], ...(notes.storage.get("modeles", null) || {}) });
function ecrireModeles(m) {
  if (JSON.stringify(m).length > TOTAL_MAX) throw new Error("Trop de modèles : supprimes-en un ou raccourcis-les (1 Mo en tout).");
  notes.storage.set("modeles", m);
  proposerModeles();
  dessinerPanneau();
}
/** Modèles affichés, dans l'ordre choisi. */
function modeles() {
  const m = lireModeles();
  const tous = [...FOURNIS.filter((f) => !m.miens.some((x) => x.id === f.id) && !m.caches.includes(f.id)).map((f) => ({ ...f, fourni: true })),
    ...m.miens.map((x) => ({ ...x, fourni: false, change: FOURNIS.some((f) => f.id === x.id) }))];
  const base = [...m.ordre, ...FOURNIS.map((f) => f.id)];
  const rang = (t) => { const i = base.indexOf(t.id); return i < 0 ? base.length : i; };
  return tous.map((t, i) => [t, i]).sort((a, b) => rang(a[0]) - rang(b[0]) || a[1] - b[1]).map(([t]) => t);
}
const analyses = new Map(); // modèle fourni -> blocs (lus une seule fois)
async function blocsDe(t) {
  if (t.blocs) return JSON.parse(JSON.stringify(t.blocs));
  if (!analyses.has(t.id)) analyses.set(t.id, await notes.notes.parse(t.texte, "md"));
  return JSON.parse(JSON.stringify(analyses.get(t.id)));
}

/* ---------- variables ---------- */
const VAR = /\{\{\s*([^{}]+?)\s*\}\}/g;
/** Valeur d'une variable, ou null si elle est inconnue (elle reste écrite telle quelle). */
function valeur(nom, c) {
  const deux = nom.indexOf(":");
  const cle = plier(deux < 0 ? nom : nom.slice(0, deux));
  const reste = deux < 0 ? "" : nom.slice(deux + 1).trim();
  const d = c.date;
  // le jour de la note, mais l'heure qu'il est
  const avecHeure = () => { const h = c.maintenant; return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h.getHours(), h.getMinutes(), h.getSeconds()); };
  switch (cle) {
    case "titre": case "title": return c.titre ?? "";
    case "date": return reste ? formater(reste, avecHeure()) : c.dateIso ? iso(d) : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
    case "date longue": return majuscule(longue(d));
    case "heure": case "time": return formater(reste || "HH:mm", avecHeure());
    case "jour": return JOURS[d.getDay()];
    case "mois": return MOIS[d.getMonth()];
    case "annee": return String(d.getFullYear());
    case "semaine": return String(semaine(d).n);
    case "hier": return iso(jourPlus(d, -1));
    case "demain": return iso(jourPlus(d, 1));
    case "curseur": case "cursor": return notes.notes.CARET;
    case "question": return reste ? c.reponses ? (c.reponses[reste] ?? "").trim() : `[${reste}]` : null;
    default: return null;
  }
}
const remplacerTexte = (s, c) => String(s || "").replace(VAR, (m, nom) => valeur(nom, c) ?? m);
/** Remplace les variables d'une suite de morceaux, même si la mise en forme change au milieu de « {{…}} ». */
function remplacerMorceaux(runs, c) {
  const texte = runs.map((r) => r.text).join("");
  const debut = [];
  runs.reduce((at, r) => { debut.push(at); return at + r.text.length; }, 0);
  const rempl = [];
  for (const m of texte.matchAll(VAR)) { const v = valeur(m[1], c); if (v != null) rempl.push({ de: m.index, a: m.index + m[0].length, v }); }
  return runs.map((r, i) => {
    const fin = debut[i] + r.text.length;
    let out = "", at = debut[i];
    for (const x of rempl) {
      if (x.a <= at || x.de >= fin) continue;
      if (x.de >= at) out += texte.slice(at, x.de) + x.v;
      at = Math.min(fin, x.a);
    }
    out += texte.slice(at, fin);
    const n = { ...r, text: out };
    if (n.link) n.link = remplacerTexte(n.link, c).split(notes.notes.CARET).join("");
    return n;
  }).filter((r) => r.text);
}
const remplacerBlocs = (blocs, c) => blocs.map((b) => ({ ...b, runs: remplacerMorceaux(b.runs || [], c), ...(b.rows ? { rows: b.rows.map((l) => l.map((x) => remplacerMorceaux(x, c))) } : {}) }));
function questionsDe(titre, blocs) {
  const textes = [titre || ""];
  for (const b of blocs) { textes.push((b.runs || []).map((r) => r.text).join("")); for (const l of b.rows || []) for (const x of l) textes.push(x.map((r) => r.text).join("")); }
  const q = new Set();
  for (const t of textes) for (const m of t.matchAll(VAR)) { const k = m[1].match(/^question\s*:\s*(.+)$/i); if (k) q.add(k[1].trim()); }
  return [...q];
}
/** Remplit un modèle (questions posées, sauf avec `demander: false` : elles restent entre crochets). Renvoie { titre, blocs }, ou null si on annule. */
async function remplir(t, { date = aujourdhui(), titre = null, dateIso = false, demander = true } = {}) {
  const blocs = await blocsDe(t);
  const c = { date, maintenant: new Date(), titre, dateIso, reponses: {} };
  const questions = questionsDe(titre == null ? t.titre : "", blocs);
  if (!demander) c.reponses = null;
  else if (questions.length) {
    const r = await notes.ui.ask({ title: t.nom, text: "Tu peux laisser une case vide.", fields: questions.map((q) => ({ id: q, label: q })) });
    if (!r) return null;
    c.reponses = r;
  }
  if (titre == null) c.titre = remplacerTexte(t.titre || t.nom, c).split(notes.notes.CARET).join("").replace(/\s+/g, " ").trim().replace(/\s*:$/, "") || t.nom;
  return { titre: c.titre, blocs: remplacerBlocs(blocs, c) };
}

/* ---------- modèle de la note du jour ---------- */
const VIDE = { id: "", nom: "Aucun (note vide)", titre: "", blocs: [] };
/** « auto » : celui des notes quotidiennes d'Obsidian dans un coffre, sinon « Journal ». */
async function modeleDuJour(l) {
  const choix = notes.storage.get("modeleJour", "auto");
  if (choix === "") return VIDE;
  if (choix === "auto" && l.obsidian) {
    if (!l.obsidian.template) return VIDE;
    const f = chemin(l.racine, /\.md$/i.test(l.obsidian.template) ? l.obsidian.template : `${l.obsidian.template}.md`);
    if (!(await notes.fs.exists(f))) { notes.toast(`Modèle d'Obsidian introuvable : ${l.obsidian.template}`, "info"); return VIDE; }
    return { id: "obsidian", nom: "Modèle d'Obsidian", blocs: await notes.notes.parse(await notes.fs.read(f), "md") };
  }
  const liste = modeles();
  return liste.find((t) => t.id === choix) || liste.find((t) => t.id === "journal") || VIDE;
}

/* ================== ouvrir / créer la note d'un jour ================== */
let occupe = false;
/** Une action à la fois (double-clic, raccourci répété) ; les erreurs prévues deviennent un message. */
async function faire(fn) {
  if (occupe) return undefined;
  occupe = true;
  try { return await fn(); } catch (e) { notes.toast(String((e && e.message) || e), "error"); return undefined; } finally { occupe = false; }
}
const ouvrirJour = (d) => faire(async () => {
  const l = await lieu();
  if (!l.racine) {
    const deja = noteDuJour(d);
    if (deja) await notes.notes.open(deja.id);
    else {
      const r = await remplir(await modeleDuJour(l), { date: d, titre: titreJour(d) });
      if (r) await notes.notes.create({ title: r.titre, blocks: r.blocs });
    }
  } else {
    const f = l.fichier(d);
    if (await notes.fs.exists(f)) await notes.project.open(f);
    else {
      const nom = f.split(/[\\/]/).pop().replace(/\.[^.]+$/, "");
      const r = await remplir(await modeleDuJour(l), { date: d, titre: nom, dateIso: !!l.obsidian });
      if (r) await notes.notes.createFile(f, { blocks: r.blocs, eol: l.lf ? "lf" : "crlf" });
    }
  }
  dessinerPanneau();
});
/** Pour les autres extensions (« Note éclair ») : ajoute des blocs à la note d'aujourd'hui, sans l'ouvrir. Créée avec ton modèle s'il le faut. */
async function ajouterAujourdhui(blocs) {
  const d = aujourdhui(), l = await lieu(), vide = { kind: "p", align: "left", runs: [] };
  const avec = async (titre) => {
    const r = await remplir(await modeleDuJour(l), { date: d, titre, dateIso: !!l.obsidian, demander: false });
    return r.blocs.length ? [...r.blocs, vide, ...blocs] : blocs;
  };
  if (!l.racine) {
    const deja = noteDuJour(d);
    if (deja) await notes.notes.append(deja.id, blocs);
    else await notes.notes.create({ title: titreJour(d), blocks: await avec(titreJour(d)), open: false });
  } else {
    const f = l.fichier(d);
    if (await notes.fs.exists(f)) await notes.notes.append(f, blocs);
    else await notes.notes.createFile(f, { blocks: await avec(f.split(/[\\/]/).pop().replace(/\.[^.]+$/, "")), eol: l.lf ? "lf" : "crlf", open: false });
  }
  dessinerPanneau();
}
/** Note du jour existante la plus proche, avant (-1) ou après (+1) celle qui est ouverte. */
const voisine = (sens) => faire(async () => {
  const l = await lieu();
  const depart = jourOuvert(l) || aujourdhui();
  for (let i = 1; i <= 120; i++) {
    const d = jourPlus(depart, sens * i);
    if (!(await existe(l, d))) continue;
    if (l.racine) await notes.project.open(l.fichier(d)); else await notes.notes.open(noteDuJour(d).id);
    return;
  }
  notes.toast(sens < 0 ? "Pas de note du jour plus ancienne." : "Pas de note du jour plus récente.", "info");
});

/* ================== insérer un modèle, créer une note ================== */
/** La note ouverte peut-elle recevoir un modèle ? */
const peutInserer = () => { const n = notes.editor.note(); return !!n && !n.readonly; };
async function insererModele(t) {
  const n = notes.editor.note();
  if (!n) { notes.toast("Ouvre d'abord une note.", "info"); return; }
  const r = await remplir(t, { titre: n.title || "Sans titre" });
  if (r) await notes.notes.insert(r.blocs);
}
async function creerDepuis(t, { name = "", dir } = {}) {
  const dossier = dir === undefined ? notes.project.shown() : dir;
  const r = await remplir(t, { titre: name.trim().replace(/\.(md|txt)$/i, "") || null });
  if (!r) return;
  if (!dossier) { await notes.notes.create({ title: r.titre, blocks: r.blocs }); return; }
  const lf = await notes.fs.exists(chemin(notes.project.root() || dossier, ".obsidian"));
  const ext = (name.match(/\.(md|txt)$/i) || [".md"])[0].toLowerCase();
  const base = r.titre.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/^[-. ]+|[-. ]+$/g, "").slice(0, 120) || t.nom;
  let f = chemin(dossier, base + ext);
  for (let i = 2; await notes.fs.exists(f); i++) f = chemin(dossier, `${base} (${i})${ext}`);
  await notes.notes.createFile(f, { blocks: r.blocs, eol: lf ? "lf" : "crlf" });
}

const style = `
.jm { display: grid; grid-template-columns: 220px minmax(0, 1fr); gap: 14px; height: min(430px, calc(100vh - 230px)); min-height: 200px; }
.jm-g { display: flex; flex-direction: column; min-height: 0; gap: 8px; }
.jm input, .je input, .je textarea { width: 100%; box-sizing: border-box; border: 1px solid var(--line-2); border-radius: 9px; background: var(--surface-2); color: var(--text); padding: 8px 10px; font: 13.5px var(--font); outline: 0; }
.jm input:focus, .je input:focus, .je textarea:focus { border-color: var(--accent); }
.jm-l { flex: 1; min-height: 0; overflow-y: auto; margin: 0 -4px; padding: 0 4px; }
.jm-t { display: block; width: 100%; padding: 7px 10px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--text); text-align: left; font: 13.5px var(--font); cursor: pointer; }
.jm-t b { display: block; font-weight: 600; } .jm-t small { display: block; color: var(--faint); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.jm-t:hover { background: var(--surface-2); } .jm-t.on { background: var(--accent-soft); border-color: color-mix(in srgb, var(--accent) 50%, transparent); }
.jm-a { min-height: 0; overflow: auto; border: 1px solid var(--line); border-radius: 12px; padding: 14px 18px; background: var(--bg); }
.jm-a .editor, .je-a .editor { font-size: 13px; color: var(--text); zoom: .92; }
.jm-vide { color: var(--faint); font-size: 13px; padding: 14px 4px; }
.jg { max-height: min(430px, calc(100vh - 250px)); overflow-y: auto; margin: 0 -4px; padding: 0 4px; }
.jg-r { display: flex; align-items: center; gap: 4px; padding: 6px 4px 6px 10px; border-bottom: 1px solid var(--line); }
.jg-r > div { flex: 1; min-width: 0; } .jg-r b { font-size: 13.5px; font-weight: 600; } .jg-r small { display: block; color: var(--faint); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.jb { border: 0; border-radius: 7px; background: transparent; color: var(--muted); padding: 5px 8px; font: 12.5px var(--font); cursor: pointer; white-space: nowrap; }
.jb:hover { background: var(--surface-3); color: var(--text); } .jb:disabled { opacity: .3; pointer-events: none; } .jb.suppr:hover { color: var(--danger); } .jb:focus-visible { outline: 2px solid var(--accent); }
.je { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 14px; } .je label span { display: block; margin-bottom: 4px; color: var(--muted); font-size: 12px; }
.je textarea { height: min(290px, calc(100vh - 400px)); min-height: 110px; resize: none; font: 12.5px/1.55 var(--mono); }
.je-a { height: min(290px, calc(100vh - 400px)); min-height: 110px; box-sizing: border-box; overflow: auto; border: 1px solid var(--line); border-radius: 9px; padding: 8px 14px; background: var(--bg); }
.je-v { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px; } .je-v .jb { font: 11.5px var(--mono); border: 1px solid var(--line); padding: 3px 7px; }
.jp { padding: 12px; display: flex; flex-direction: column; gap: 4px; }
.jp-n { display: flex; gap: 6px; margin-bottom: 6px; } .jp-n button { height: 34px; border: 1px solid var(--line-2); border-radius: 9px; background: var(--surface-2); color: var(--text); font: 600 13px var(--font); cursor: pointer; }
.jp-n button:hover { border-color: var(--accent); } .jp-n .jp-auj { flex: 1; background: var(--accent); border-color: transparent; color: var(--accent-ink); } .jp-n .jp-f { width: 36px; }
.jp h4 { margin: 12px 4px 4px; font: 600 11px var(--font); letter-spacing: .06em; text-transform: uppercase; color: var(--faint); display: flex; justify-content: space-between; align-items: center; }
.jp-j { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 32px; padding: 4px 10px; border: 0; border-radius: 8px; background: transparent; color: var(--muted); font: 13px var(--font); text-align: left; cursor: pointer; }
.jp-j:hover { background: var(--surface-2); color: var(--text); } .jp-j.oui { color: var(--text); } .jp-j.on { background: var(--accent-soft); color: var(--text); }
.jp-j i { width: 7px; height: 7px; flex: none; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--line-2); } .jp-j.oui i { background: var(--accent); box-shadow: none; }
.jp-j span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .jp-j small { color: var(--faint); font-size: 11.5px; }
.jp p { margin: 4px 10px; color: var(--faint); font-size: 12px; line-height: 1.5; }
@media (max-width: 720px) { .jm { grid-template-columns: 170px minmax(0, 1fr); } }
`;
notes.ui.addStyle(style);

/** Fenêtre « Choisir un modèle » avec aperçu. mode : "inserer" ou "nouvelle". */
async function choisir(mode) {
  const liste = modeles();
  if (!liste.length) { notes.toast("Tu n'as aucun modèle : « Gérer les modèles… » peut rétablir ceux qui sont fournis.", "info"); return; }
  const inserer = peutInserer();
  let vus = liste, idx = 0, jeton = 0;
  const actions = [{ label: "Annuler", value: null }];
  const nouvelle = { label: "Nouvelle note", value: "nouvelle", primary: mode === "nouvelle" || !inserer };
  const ici = { label: "Insérer dans la note", value: "inserer", primary: mode === "inserer" };
  if (!inserer) actions.push(nouvelle); else actions.push(...(mode === "inserer" ? [nouvelle, ici] : [ici, nouvelle]));
  const quoi = await notes.ui.dialog({
    title: mode === "inserer" ? "Insérer un modèle" : "Nouvelle note à partir d'un modèle", width: 780, actions, focus: ".jm input",
    validate: () => !!vus[idx],
    render(el, close) {
      el.innerHTML = `<div class="jm"><div class="jm-g"><input type="text" placeholder="Rechercher un modèle…" autocomplete="off" spellcheck="false" aria-label="Rechercher un modèle"><div class="jm-l"></div></div><div class="jm-a"><div></div></div></div>`;
      const q = el.querySelector("input"), l = el.querySelector(".jm-l"), a = el.querySelector(".jm-a");
      const apercu = async () => {
        const t = vus[idx], j = ++jeton;
        if (!t) { a.innerHTML = "<div></div>"; return; }
        const blocs = await blocsDe(t);
        if (j !== jeton) return;
        const c = { date: aujourdhui(), maintenant: new Date(), titre: null, reponses: null };
        const n = notes.editor.note();
        c.titre = mode === "inserer" && n ? n.title || "Sans titre" : remplacerTexte(t.titre || t.nom, c).split(notes.notes.CARET).join("");
        const box = document.createElement("div");
        notes.notes.preview(box, remplacerBlocs(blocs, c));
        a.replaceChildren(box);
        a.scrollTop = 0;
      };
      const marquer = () => { l.querySelectorAll(".jm-t").forEach((b, i) => { b.classList.toggle("on", i === idx); if (i === idx) b.scrollIntoView({ block: "nearest" }); }); apercu(); };
      const dessiner = () => {
        const f = plier(q.value);
        vus = liste.filter((t) => !f || plier(`${t.nom} ${t.description || ""}`).includes(f));
        idx = 0;
        l.innerHTML = vus.length ? vus.map((t, i) => `<button type="button" class="jm-t" tabindex="-1" data-i="${i}"><b>${echapper(t.nom)}</b><small>${echapper(t.description || (t.fourni ? "" : "Mon modèle"))}</small></button>`).join("") : `<div class="jm-vide">Aucun modèle ne correspond.</div>`;
        marquer();
      };
      q.addEventListener("input", dessiner);
      q.addEventListener("keydown", (e) => {
        if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || !vus.length) return;
        e.preventDefault();
        idx = (idx + (e.key === "ArrowDown" ? 1 : -1) + vus.length) % vus.length;
        marquer();
      });
      l.addEventListener("click", (e) => { const b = e.target.closest(".jm-t"); if (b) { idx = +b.dataset.i; marquer(); q.focus(); } });
      l.addEventListener("dblclick", (e) => { if (e.target.closest(".jm-t")) close(mode === "inserer" && inserer ? "inserer" : "nouvelle"); });
      dessiner();
    },
  });
  const t = vus[idx];
  if (!quoi || !t) return;
  await faire(() => (quoi === "inserer" ? insererModele(t) : creerDepuis(t)));
}

/* ================== tes modèles ================== */
const nouvelId = () => `m${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
/** Le Markdown garderait-il toute la mise en forme de ces blocs ? */
const TITRES = [32, 26, 22, 18];
const riche = (blocs) => blocs.some((b) => (b.align && b.align !== "left") || [...(b.runs || []), ...(b.rows || []).flat(2)].some((r) => r.color || r.u || (r.font && r.font !== "Consolas") || (r.size && !(r.b && TITRES.includes(r.size)))));

/** Garde un modèle (ajouté, ou remplacé s'il a le même id). */
function garder(t) {
  const m = lireModeles();
  const x = { id: t.id, nom: t.nom, description: t.description || "", titre: t.titre || "", blocs: t.blocs };
  if (JSON.stringify(x).length > TAILLE_MAX) throw new Error("Ce modèle est trop long (200 000 caractères au plus).");
  const i = m.miens.findIndex((y) => y.id === x.id);
  if (i >= 0) m.miens[i] = x; else m.miens.push(x);
  ecrireModeles(m);
}

/** Fenêtre de modification : nom, description, titre des notes, texte avec aperçu. Renvoie true si c'est gardé. */
async function modifier(t) {
  const blocs = await blocsDe(t);
  const format = riche(blocs) ? "txt" : "md";
  const depart = (await notes.notes.format(blocs, format)).replace(/\n$/, "");
  const v = { nom: t.nom || "", description: t.description || "", titre: t.titre || "", texte: depart };
  const ok = await notes.ui.dialog({
    title: t.nom ? `Modifier « ${t.nom} »` : "Nouveau modèle", width: 860, focus: "[data-c=nom]",
    actions: [{ label: "Annuler", value: null }, { label: "Enregistrer", value: "ok", primary: true }],
    validate: () => { if (v.nom.trim()) return true; notes.toast("Donne un nom au modèle.", "info"); return false; },
    render(el) {
      el.innerHTML = `<div class="je">
        <label><span>Nom</span><input data-c="nom" type="text" maxlength="60" autocomplete="off"></label>
        <label><span>Description</span><input data-c="description" type="text" maxlength="120" autocomplete="off"></label>
        <label style="grid-column: 1 / -1"><span>Titre des nouvelles notes (variables permises)</span><input data-c="titre" type="text" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Ex. : Réunion du {{date:DD-MM-YYYY}}"></label>
        <label><span>${format === "md" ? "Texte en Markdown (# titre, **gras**, - liste, - [ ] tâche)" : "Texte de Notes (**gras**, [COULEUR:#…]…[/COULEUR], ☐ tâche)"}</span><textarea data-c="texte" spellcheck="false"></textarea></label>
        <div><label><span>Aperçu</span></label><div class="je-a"><div></div></div></div>
        <div class="je-v">${VARIABLES.map((x) => `<button type="button" class="jb" tabindex="-1">${echapper(x)}</button>`).join("")}</div></div>`;
      const zone = el.querySelector("textarea"), a = el.querySelector(".je-a");
      let minuterie = null, jeton = 0;
      const apercu = async () => {
        const j = ++jeton;
        const b = await notes.notes.parse(v.texte, format);
        if (j !== jeton) return;
        const box = document.createElement("div");
        const c = { date: aujourdhui(), maintenant: new Date(), titre: v.nom || "Titre", reponses: null };
        notes.notes.preview(box, remplacerBlocs(b, c));
        a.replaceChildren(box);
      };
      el.querySelectorAll("[data-c]").forEach((i) => {
        i.value = v[i.dataset.c];
        i.addEventListener("input", () => { v[i.dataset.c] = i.value; clearTimeout(minuterie); minuterie = setTimeout(apercu, 200); });
      });
      let champ = zone;
      el.addEventListener("focusin", (e) => { if (e.target.matches("[data-c=titre], textarea")) champ = e.target; });
      el.querySelector(".je-v").addEventListener("mousedown", (e) => e.preventDefault());
      el.querySelector(".je-v").addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        champ.focus();
        champ.setRangeText(b.textContent, champ.selectionStart, champ.selectionEnd, "end");
        champ.dispatchEvent(new Event("input"));
      });
      apercu();
    },
  });
  if (!ok) return false;
  const neufs = v.texte === depart && !t.fourni ? blocs : await notes.notes.parse(v.texte, format);
  garder({ ...t, id: t.id || nouvelId(), nom: v.nom.trim(), description: v.description.trim(), titre: v.titre.trim(), blocs: neufs });
  notes.toast(`Modèle « ${v.nom.trim()} » enregistré.`, "ok");
  return true;
}

/** « Enregistrer cette note comme modèle… » */
async function enregistrerNote() {
  const n = notes.editor.note();
  if (!n) { notes.toast("Ouvre d'abord la note à garder comme modèle.", "info"); return; }
  if (n.locked) { notes.toast("Une note verrouillée ne peut pas devenir un modèle : son contenu serait gardé en clair.", "info"); return; }
  const tous = notes.notes.blocks();
  if (!tous) { notes.toast("Les fichiers de code ne peuvent pas devenir un modèle de note.", "info"); return; }
  const blocs = tous.filter((b) => b.kind !== "img" && (!b.lock || (b.src || "").startsWith("md:")));
  while (blocs.length && blocs[blocs.length - 1].kind === "p" && !(blocs[blocs.length - 1].runs || []).length) blocs.pop();
  if (!blocs.length) { notes.toast("Cette note est vide.", "info"); return; }
  const r = await notes.ui.ask({
    title: "Enregistrer comme modèle",
    text: `Tu pourras écrire {{date}}, {{titre}} ou {{question:…}} dedans avec « Gérer les modèles… ».${tous.length > blocs.length && tous.some((b) => b.kind === "img") ? " Les images ne sont pas gardées." : ""}`,
    fields: [{ id: "nom", label: "Nom du modèle", value: (n.title || "").trim().slice(0, 60) || "Mon modèle" }, { id: "description", label: "Description (facultative)", value: "" }],
  });
  if (!r) return;
  const nom = r.nom.trim() || "Mon modèle";
  const deja = lireModeles().miens.find((t) => plier(t.nom) === plier(nom));
  if (deja && !(await notes.ui.confirm(`Tu as déjà un modèle « ${deja.nom} ».`, { title: "Remplacer ce modèle ?", ok: "Remplacer" }))) return;
  garder({ id: deja ? deja.id : nouvelId(), nom, description: r.description.trim() || (deja ? deja.description : ""), titre: deja ? deja.titre : nom, blocs });
  notes.toast(`Modèle « ${nom} » enregistré (Ctrl+Alt+I pour t'en servir).`, "ok");
}

/** « Gérer les modèles… » : ordre, modifier, supprimer, rétablir. */
async function gerer() {
  for (;;) {
    let choix = null;
    const m = lireModeles();
    const touche = m.caches.length || m.miens.some((x) => FOURNIS.some((f) => f.id === x.id));
    const v = await notes.ui.dialog({
      title: "Gérer les modèles", width: 620,
      actions: [{ label: "Fermer", value: null }, ...(touche ? [{ label: "Rétablir les modèles fournis", value: "retablir" }] : []), { label: "Modèle du jour…", value: "jour" }, { label: "Nouveau modèle", value: "nouveau", primary: true }],
      render(el, close) {
        el.innerHTML = `<div class="jg"></div>`;
        const box = el.firstElementChild;
        const dessiner = () => {
          const l = modeles();
          box.innerHTML = l.length ? l.map((t, i) => `<div class="jg-r" data-id="${echapper(t.id)}"><div><b>${echapper(t.nom)}</b><small>${echapper([t.fourni ? "Fourni" : t.change ? "Fourni, modifié" : "Mon modèle", t.description].filter(Boolean).join(" · "))}</small></div>
            <button type="button" class="jb" data-a="haut" aria-label="Monter" ${i ? "" : "disabled"}>↑</button><button type="button" class="jb" data-a="bas" aria-label="Descendre" ${i < l.length - 1 ? "" : "disabled"}>↓</button>
            <button type="button" class="jb" data-a="modifier">Modifier</button><button type="button" class="jb suppr" data-a="supprimer">Supprimer</button></div>`).join("") : `<div class="jm-vide">Aucun modèle.</div>`;
        };
        box.addEventListener("click", (e) => {
          const b = e.target.closest("[data-a]");
          if (!b) return;
          const id = b.closest(".jg-r").dataset.id, act = b.dataset.a;
          if (act === "modifier" || act === "supprimer") { choix = id; close(act); return; }
          const ids = modeles().map((t) => t.id);
          const i = ids.indexOf(id), j = i + (act === "haut" ? -1 : 1);
          if (j < 0 || j >= ids.length) return;
          [ids[i], ids[j]] = [ids[j], ids[i]];
          ecrireModeles({ ...lireModeles(), ordre: ids });
          dessiner();
          const r = [...box.querySelectorAll(".jg-r")][j];
          (r.querySelector(`[data-a=${act}]:not(:disabled)`) || r.querySelector("[data-a]:not(:disabled)")).focus();
        });
        dessiner();
      },
    });
    if (!v) return;
    const t = modeles().find((x) => x.id === choix);
    if (v === "jour") { await choisirModeleJour(); continue; }
    if (v === "nouveau") { await modifier({ nom: "", blocs: [] }); continue; }
    if (v === "retablir") {
      if (!(await notes.ui.confirm("Les modèles fournis reviennent comme au premier jour (tes modifications sur eux sont perdues). Tes propres modèles ne changent pas.", { title: "Rétablir les modèles fournis ?", ok: "Rétablir" }))) continue;
      const x = lireModeles();
      ecrireModeles({ ...x, caches: [], miens: x.miens.filter((y) => !FOURNIS.some((f) => f.id === y.id)) });
      continue;
    }
    if (!t) continue;
    if (v === "modifier") { await modifier(t); continue; }
    if (!(await notes.ui.confirm(t.fourni || t.change ? "Tu pourras le retrouver avec « Rétablir les modèles fournis »." : "Il sera supprimé pour de bon. Les notes déjà créées avec lui ne changent pas.", { title: `Supprimer « ${t.nom} » ?`, ok: "Supprimer", danger: true }))) continue;
    const x = lireModeles();
    ecrireModeles({ miens: x.miens.filter((y) => y.id !== t.id), caches: FOURNIS.some((f) => f.id === t.id) ? [...new Set([...x.caches, t.id])] : x.caches, ordre: x.ordre.filter((y) => y !== t.id) });
  }
}
async function choisirModeleJour() {
  const actuel = notes.storage.get("modeleJour", "auto");
  const v = await notes.ui.pick([
    { label: "Automatique", description: "celui d'Obsidian dans un coffre, sinon Journal", value: "auto" },
    { label: "Aucun", description: "note vide", value: "" },
    ...modeles().map((t) => ({ label: t.nom, description: t.description || "", value: t.id })),
  ], { placeholder: "Modèle de la note du jour", value: actuel });
  if (v == null) return;
  notes.storage.set("modeleJour", v);
  notes.toast(v === "" ? "La note du jour sera vide." : v === "auto" ? "Modèle de la note du jour : automatique." : `Modèle de la note du jour : ${modeles().find((t) => t.id === v)?.nom}.`, "ok");
}

/* ---------- dans la fenêtre « Nouvelle note » ---------- */
let proposes = [];
function proposerModeles() {
  proposes.forEach((d) => d.dispose());
  proposes = notes.settings.get("nouvelle") ? modeles().map((t) => notes.templates.addNote({
    id: t.id, name: t.nom, description: t.description || "Mon modèle", icon: t.id === "journal" ? "calendar" : "fileText", color: "#e0607e",
    create: (o) => faire(() => creerDepuis(t, o)),
  })) : [];
}

/* ================== panneau « Journal » ================== */
let panneau = null, bouton = null, jetonPanneau = 0, jourDessine = "";
async function dessinerPanneau() {
  if (!panneau || !panneau.visible) return;
  const j = ++jetonPanneau;
  const t = aujourdhui();
  let l = null, erreur = "";
  try { l = await lieu(); } catch (e) { erreur = String((e && e.message) || e); }
  const jours = [];
  let ouvert = null;
  if (l) {
    const n = notes.settings.get("jours");
    const demain = jourPlus(t, 1);
    for (const d of [demain, ...Array.from({ length: n }, (_, i) => jourPlus(t, -i))]) jours.push(d);
    const la = await Promise.all(jours.map((d) => existe(l, d)));
    if (j !== jetonPanneau) return;
    const o = jourOuvert(l);
    ouvert = o && iso(o);
    jourDessine = iso(t);
    jours.forEach((d, i) => { jours[i] = { d, la: la[i] }; });
    if (!jours[0].la) jours.shift(); // demain : seulement s'il existe déjà
  }
  if (j !== jetonPanneau || !panneau) return;
  const quand = (d) => ({ [iso(jourPlus(t, 1))]: "Demain", [iso(t)]: "Aujourd'hui", [iso(jourPlus(t, -1))]: "Hier" })[iso(d)] || "";
  panneau.el.innerHTML = `<div class="jp">
    <div class="jp-n"><button type="button" class="jp-f" data-v="-1" data-tip="Note du jour précédente" aria-label="Note du jour précédente">‹</button><button type="button" class="jp-auj" data-j="${iso(t)}">Aujourd'hui</button><button type="button" class="jp-f" data-v="1" data-tip="Note du jour suivante" aria-label="Note du jour suivante">›</button></div>
    ${erreur ? `<p>${echapper(erreur)}</p>` : `<p>${l.racine ? echapper((l.obsidian ? "Notes quotidiennes d'Obsidian : " : "Dans ") + l.racine.split(/[\\/]/).filter(Boolean).pop()) : "Dans Notes (hors projet)"}</p>
    ${jours.map(({ d, la }) => `<button type="button" class="jp-j${la ? " oui" : ""}${iso(d) === ouvert ? " on" : ""}" data-j="${iso(d)}" data-tip="${la ? "Ouvrir" : "Créer la note de ce jour"}"><i></i><span>${echapper(majuscule(`${JOURS[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]}`))}</span><small>${quand(d)}</small></button>`).join("")}`}
    <h4>Modèles <button type="button" class="jb" data-c="gerer">Gérer</button></h4>
    ${modeles().map((x) => `<button type="button" class="jp-j oui" data-m="${echapper(x.id)}" data-tip="Nouvelle note avec ce modèle"><span>${echapper(x.nom)}</span></button>`).join("")}</div>`;
}
function clicPanneau(e) {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.j) { const [a, m, j] = b.dataset.j.split("-").map(Number); ouvrirJour(new Date(a, m - 1, j, 12)); }
  else if (b.dataset.v) voisine(+b.dataset.v);
  else if (b.dataset.c) gerer();
  else if (b.dataset.m) { const t = modeles().find((x) => x.id === b.dataset.m); if (t) faire(() => creerDepuis(t)); }
}
/** (Re)crée le panneau et les boutons du haut selon le réglage. */
function installer() {
  const b = notes.settings.get("boutons");
  const visible = !!panneau && panneau.visible;
  if (panneau) panneau.dispose();
  if (bouton) bouton.dispose();
  bouton = b === "deux" || b === "jour" ? notes.toolbar.add({ icon: "calendarCheck", tooltip: "Note du jour (Ctrl+Alt+J)", onClick: () => ouvrirJour(aujourdhui()) }) : null;
  panneau = notes.panels.create({
    id: "journal", title: "Journal", icon: "calendar", tooltip: "Panneau Journal : derniers jours et modèles", button: b === "deux" || b === "panneau" ? "toolbar" : false,
    render: (el) => el.addEventListener("click", clicPanneau),
    onShow: dessinerPanneau,
  });
  if (visible) panneau.show();
}

/* ================== commandes et évènements ================== */
const commande = (id, titre, fn, key) => notes.commands.register(id, titre, fn, key ? { key } : {});
commande("jour", "Journal : ouvrir la note du jour", () => ouvrirJour(aujourdhui()), "Ctrl+Alt+J");
commande("hier", "Journal : note d'hier", () => ouvrirJour(jourPlus(aujourdhui(), -1)));
commande("demain", "Journal : note de demain", () => ouvrirJour(jourPlus(aujourdhui(), 1)));
commande("panneau", "Journal : afficher le panneau", () => panneau.toggle());
commande("modele-jour", "Journal : choisir le modèle de la note du jour…", choisirModeleJour);
commande("dossier", "Journal : choisir le dossier du journal…", async () => {
  const d = await notes.ui.pickFolder("Dossier du journal");
  if (!d) return;
  notes.settings.set("dossier", d);
  notes.settings.set("ou", "dossier");
  notes.toast(`La note du jour sera toujours rangée dans « ${d.split(/[\\/]/).filter(Boolean).pop()} ».`, "ok");
});
commande("inserer", "Modèles : insérer un modèle…", () => choisir("inserer"), "Ctrl+Alt+I");
commande("nouvelle", "Modèles : nouvelle note à partir d'un modèle…", () => choisir("nouvelle"));
commande("enregistrer", "Modèles : enregistrer cette note comme modèle…", () => faire(enregistrerNote));
commande("gerer", "Modèles : gérer les modèles…", gerer);

if (notes.share) {
  const jourDe = (s) => { const [a, m, j] = String(s).split("-").map(Number); return new Date(a, m - 1, j, 12); };
  notes.share.provide({
    /** Parmi ces jours (AAAA-MM-JJ), ceux qui ont déjà leur note. */
    async jours(liste) {
      const l = await lieu(), toutes = notes.notes.list();
      const la = await Promise.all(liste.map((s) => (l.racine ? notes.fs.exists(l.fichier(jourDe(s))) : !!noteDuJour(jourDe(s), toutes))));
      return liste.filter((_, i) => la[i]);
    },
    /** Ouvre la note de ce jour (créée si besoin). */
    ouvrir: (s) => ouvrirJour(jourDe(s)),
    /** Ajoute des blocs à la note d'aujourd'hui, sans l'ouvrir. */
    ajouter: ajouterAujourdhui,
  });
}

installer();
proposerModeles();
notes.on("open", dessinerPanneau);
notes.on("project", dessinerPanneau);
notes.settings.onChange((id) => {
  if (id === "boutons") installer();
  if (id === "nouvelle") proposerModeles();
  dessinerPanneau();
});
// minuit passé : la liste des jours change
setInterval(() => { if (panneau.visible && jourDessine && jourDessine !== iso(aujourdhui())) dessinerPanneau(); }, 60000);
notes.on("start", ({ opened, first }) => { if (notes.settings.get("demarrage") && !opened && !first) ouvrirJour(aujourdhui()); });
