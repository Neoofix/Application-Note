// Calendrier — extension officielle de Notes (par Neoofix).
// Rien n'est recopié : les tâches, les rappels, les devoirs et les notes du jour restent où ils sont et sont relus
// à l'affichage. Seuls les évènements créés ici sont gardés (notes.storage, « evenements »).

/* ================== dates et calculs (sans interface) ================== */
const p2 = (n) => String(n).padStart(2, "0");
const iso = (d) => `${String(d.getFullYear()).padStart(4, "0")}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const hm = (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
const deIso = (s) => { const [a, m, j] = s.split("-").map(Number); return new Date(a, m - 1, j, 12); }; // midi : aucun souci d'heure d'été
const plus = (s, n) => { const d = deIso(s); d.setDate(d.getDate() + n); return iso(d); };
const ecart = (a, b) => Math.round((deIso(b) - deIso(a)) / 86400000);
const jourSem = (s) => deIso(s).getDay() || 7; // 1 = lundi … 7 = dimanche
const lundi = (s) => plus(s, 1 - jourSem(s));
const estDate = (s) => typeof s === "string" && /^[12]\d{3}-\d\d-\d\d$/.test(s) && iso(deIso(s)) === s;
const estHeure = (s) => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
/** Même jour, `n` mois plus loin (le 31 devient le dernier jour d'un mois plus court). */
function moisPlus(s, n) {
  const d = deIso(s), j = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  return iso(new Date(d.getFullYear(), d.getMonth(), Math.min(j, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()), 12));
}
/** Jours affichés pour le mois de cette date : des semaines entières, du lundi au dimanche. */
function grille(s) {
  const premier = `${s.slice(0, 8)}01`, fin = plus(moisPlus(premier, 1), -1), a = lundi(premier), n = ecart(a, plus(lundi(fin), 6)) + 1;
  return Array.from({ length: n }, (_, i) => plus(a, i));
}
const REP = { "": "Une seule fois", jour: "Chaque jour", semaine: "Chaque semaine", mois: "Chaque mois", an: "Chaque année" };
/** L'évènement (qui se répète) commence-t-il ce jour-là ? Le 31 et le 29 février : seulement les mois et les années où ils existent. */
function tombe(e, s) {
  if (s < e.date || (e.jusque && s > e.jusque) || (e.sauf || []).includes(s)) return false;
  if (!e.rep) return s === e.date;
  if (e.rep === "jour") return true;
  if (e.rep === "semaine") return jourSem(s) === jourSem(e.date);
  return e.rep === "mois" ? s.slice(8) === e.date.slice(8) : s.slice(5) === e.date.slice(5);
}
/** Jours où l'évènement commence, entre a et b compris. */
function occurrences(e, a, b) {
  if (!e.rep) return tombe(e, e.date) && e.date >= a && e.date <= b ? [e.date] : [];
  const out = [];
  for (let s = e.date > a ? e.date : a; s <= b; s = plus(s, 1)) if (tombe(e, s)) out.push(s);
  return out;
}
/** Jours couverts : [{ jour, debut, k, n }] (k-ième jour sur n). */
function couvre(e, a, b) {
  const n = Math.min(e.fin ? ecart(e.date, e.fin) + 1 : 1, 366), out = [];
  for (const d of occurrences(e, plus(a, 1 - n), b)) for (let k = 0; k < n; k++) { const jour = plus(d, k); if (jour >= a && jour <= b) out.push({ jour, debut: d, k: k + 1, n }); }
  return out;
}
/** Évènement relu : ce qui est abîmé est laissé de côté (null). */
function nettoyer(e) {
  if (!e || typeof e !== "object") return null;
  const t = (x, n) => (typeof x === "string" ? x.trim().slice(0, n) : ""), date = estDate(e.date) ? e.date : "", titre = t(e.titre, 200).replace(/\s+/g, " ");
  if (!date || !titre) return null;
  const heure = estHeure(e.heure) ? e.heure : "", fin = estDate(e.fin) && e.fin > date && ecart(date, e.fin) < 366 ? e.fin : "";
  const rep = Object.hasOwn(REP, e.rep) ? e.rep : "";
  return {
    id: t(e.id, 40) || nouvelId(), titre, date, heure, a: heure && estHeure(e.a) && (fin || e.a > heure) ? e.a : "", fin, rep,
    jusque: rep && estDate(e.jusque) && e.jusque >= date ? e.jusque : "", sauf: rep && Array.isArray(e.sauf) ? [...new Set(e.sauf.filter(estDate))].slice(-400) : [],
    texte: typeof e.texte === "string" ? e.texte.slice(0, 4000).trim() : "", uid: t(e.uid, 300),
  };
}
const nouvelId = () => Math.random().toString(36).slice(2, 12);

/* ---------- fichiers .ics (RFC 5545) ---------- */
const ICS_REP = { jour: "DAILY", semaine: "WEEKLY", mois: "MONTHLY", an: "YEARLY" }, ICS_JOURS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const icsEch = (s) => String(s).replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
/** Lignes de 75 octets au plus, sans couper un caractère. */
function icsPlier(l) {
  const out = []; let cur = "", n = 0;
  for (const c of l) { const o = new TextEncoder().encode(c).length; if (n + o > 74) { out.push(cur); cur = " "; n = 1; } cur += c; n += o; }
  return [...out, cur].join("\r\n");
}
/** Évènements ({ titre, date, heure, a, fin, rep, jusque, sauf, texte, uid }) → fichier .ics. L'heure est celle de l'ordinateur, sans fuseau. */
function versIcs(liste, maintenant = new Date()) {
  const j = (s) => s.replace(/-/g, ""), h = (s) => `T${s.replace(":", "")}00`, tampon = maintenant.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const l = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Neoofix//Notes//FR", "CALSCALE:GREGORIAN"];
  for (const e of liste) {
    l.push("BEGIN:VEVENT", `UID:${icsEch(e.uid || `${e.id}@notes`)}`, `DTSTAMP:${tampon}`);
    if (e.heure) { l.push(`DTSTART:${j(e.date)}${h(e.heure)}`); if (e.a) l.push(`DTEND:${j(e.fin || e.date)}${h(e.a)}`); else if (e.fin) l.push(`DTEND:${j(e.fin)}T235900`); }
    else l.push(`DTSTART;VALUE=DATE:${j(e.date)}`, `DTEND;VALUE=DATE:${j(plus(e.fin || e.date, 1))}`);
    if (e.rep) {
      l.push(`RRULE:FREQ=${ICS_REP[e.rep]}${e.jusque ? `;UNTIL=${j(e.jusque)}${e.heure ? "T235959" : ""}` : ""}`);
      for (const s of e.sauf || []) l.push(e.heure ? `EXDATE:${j(s)}${h(e.heure)}` : `EXDATE;VALUE=DATE:${j(s)}`);
    }
    l.push(`SUMMARY:${icsEch(e.titre)}`);
    if (e.texte) l.push(`DESCRIPTION:${icsEch(e.texte)}`);
    l.push("END:VEVENT");
  }
  return `${[...l, "END:VCALENDAR"].map(icsPlier).join("\r\n")}\r\n`;
}
/** Date d'un fichier .ics → { date, heure } à l'heure de cet ordinateur. Fuseau inconnu : l'heure écrite est gardée. */
function icsDate(v, params = {}) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(v.trim());
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!estDate(date)) return null;
  if (!m[4]) return { date, heure: "" };
  let t = null;
  const utc = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
  if (m[7]) t = utc;
  else if (params.TZID) try {
    // décalage de ce fuseau à cet instant (deux passes : près d'un changement d'heure)
    const f = new Intl.DateTimeFormat("en-US", { timeZone: params.TZID, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    const dec = (x) => { const p = Object.fromEntries(f.formatToParts(x).map((y) => [y.type, +y.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - x; };
    t = utc - dec(utc - dec(utc));
  } catch { /* « Romance Standard Time » d'Outlook… */ }
  if (t == null) return { date, heure: `${m[4]}:${m[5]}` };
  const d = new Date(t);
  return { date: iso(d), heure: hm(d) };
}
/** Répétition d'un fichier .ics : { rep, jusque } si Notes sait la faire, { jours } sinon (deux ans au plus), ou null. */
function icsRepetition(regle, debut, auj) {
  const r = Object.fromEntries(regle.toUpperCase().split(";").map((x) => x.split("="))), par = Math.max(1, parseInt(r.INTERVAL || "1", 10) || 1), rep = Object.keys(ICS_REP).find((k) => ICS_REP[k] === r.FREQ);
  if (!rep || r.BYSETPOS || r.BYWEEKNO || r.BYYEARDAY || r.BYHOUR) return null;
  const fin = r.UNTIL ? icsDate(r.UNTIL)?.date : "", nb = parseInt(r.COUNT || "0", 10) || 0, liste = (k) => (r[k] ? r[k].split(",") : null);
  const jours = liste("BYDAY"), duMois = liste("BYMONTHDAY")?.map(Number), mois = liste("BYMONTH")?.map(Number), d0 = deIso(debut), code = (s) => ICS_JOURS[jourSem(s) - 1];
  const nieme = (s) => { const d = deIso(s), n = d.getDate(), total = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), c = code(s); return jours.some((x) => { const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(x); if (!m || m[2] !== c) return false; const k = +(m[1] || 0); return !k || (k > 0 ? Math.ceil(n / 7) === k : Math.ceil((total - n + 1) / 7) === -k); }); };
  const ok = (s) => {
    const d = deIso(s), total = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), dm = (d.getFullYear() - d0.getFullYear()) * 12 + d.getMonth() - d0.getMonth();
    if (mois && !mois.includes(d.getMonth() + 1)) return false;
    if (duMois && !duMois.some((x) => (x > 0 ? x === d.getDate() : total + 1 + x === d.getDate()))) return false;
    if (rep === "jour") return ecart(debut, s) % par === 0 && (!jours || nieme(s));
    if (rep === "semaine") return (ecart(lundi(debut), lundi(s)) / 7) % par === 0 && (jours ? jours.includes(code(s)) : code(s) === code(debut));
    if (rep === "mois") return dm % par === 0 && (jours ? nieme(s) : duMois ? true : d.getDate() === d0.getDate());
    return (d.getFullYear() - d0.getFullYear()) % par === 0 && (mois || d.getMonth() === d0.getMonth()) && (jours ? nieme(s) : duMois ? true : d.getDate() === d0.getDate());
  };
  const simple = par === 1 && !(jours && !(rep === "semaine" && jours.length === 1 && jours[0] === code(debut))) && !(duMois && !(duMois.length === 1 && duMois[0] === d0.getDate())) && !(mois && !(rep === "an" && mois.length === 1 && mois[0] === d0.getMonth() + 1));
  if (simple && !nb) return { rep, jusque: fin };
  const l = [], limite = simple ? plus(debut, 36600) : plus(debut > auj ? debut : auj, 730);
  for (let s = debut; s <= limite && (!fin || s <= fin) && (!nb || l.length < nb); s = plus(s, 1)) if (ok(s)) l.push(s);
  if (simple) return { rep, jusque: l[l.length - 1] || debut };
  return l.length ? { jours: l } : null;
}
/** Fichier .ics → { liste: [évènement], partiels: évènements dont la répétition n'est pas comprise }. */
function lireIcs(texte, auj = iso(new Date())) {
  const lignes = String(texte).replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  if (!lignes.some((l) => /^BEGIN:VCALENDAR\s*$/i.test(l))) throw new Error("Ce fichier n'est pas un calendrier (.ics).");
  const clair = (s) => s.replace(/\\([\\;,nN])/g, (_, c) => (/n/i.test(c) ? "\n" : c));
  const bruts = []; let e = null, dedans = 0;
  for (const l of lignes) {
    const m = /^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^";:]*)(?:,(?:"[^"]*"|[^";:,]*))*)*):(.*)$/.exec(l);
    if (!m) continue;
    const nom = m[1].toUpperCase(), v = m[3];
    if (nom === "BEGIN") { if (e) dedans++; else if (/^VEVENT$/i.test(v.trim())) e = { ex: [] }; continue; }
    if (nom === "END") { if (e && dedans) dedans--; else if (e) { bruts.push(e); e = null; } continue; }
    if (!e || dedans) continue; // une alarme dans l'évènement
    const p = Object.fromEntries([...m[2].matchAll(/;([^=]+)=("[^"]*"|[^;]*)/g)].map((x) => [x[1].toUpperCase(), x[2].replace(/^"|"$/g, "")]));
    if (nom === "EXDATE") e.ex.push(...v.split(",").map((x) => icsDate(x, p)?.date).filter(Boolean));
    else if (["DTSTART", "DTEND", "RECURRENCE-ID"].includes(nom)) e[nom] = icsDate(v, p);
    else if (["SUMMARY", "DESCRIPTION", "LOCATION"].includes(nom)) e[nom] = clair(v).trim();
    else if (["UID", "RRULE", "STATUS", "DURATION"].includes(nom)) e[nom] = v.trim();
  }
  // une séance déplacée ou annulée d'une série : la série saute ce jour-là
  for (const x of bruts) if (x["RECURRENCE-ID"]) for (const y of bruts) if (y.RRULE && y.UID && y.UID === x.UID) y.ex.push(x["RECURRENCE-ID"].date);
  const liste = []; let partiels = 0;
  for (const x of bruts) {
    const d = x.DTSTART;
    if (!d || /^CANCELLED$/i.test(x.STATUS || "")) continue;
    let f = x.DTEND || null;
    const du = !f && /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/i.exec(x.DURATION || "");
    if (du) { const t = deIso(d.date); if (d.heure) t.setHours(+d.heure.slice(0, 2), +d.heure.slice(3), 0, 0); t.setDate(t.getDate() + (+du[1] || 0) * 7 + (+du[2] || 0)); if (d.heure) t.setMinutes(t.getMinutes() + (+du[3] || 0) * 60 + (+du[4] || 0)); f = { date: iso(t), heure: d.heure ? hm(t) : "" }; }
    let fin = f ? f.date : d.date, a = f && d.heure ? f.heure : "";
    // la fin d'une journée entière est le lendemain ; une soirée finie à minuit reste sur son jour
    if (f && fin > d.date && (!d.heure || a === "00:00")) { fin = plus(fin, -1); a = ""; }
    const base = { titre: x.SUMMARY || "Sans titre", date: d.date, heure: d.heure, a, fin: fin > d.date ? fin : "", texte: [x.LOCATION, x.DESCRIPTION].filter(Boolean).join("\n"), uid: `${x.UID || `${x.SUMMARY}|${d.date}|${d.heure}`}${x["RECURRENCE-ID"] ? `/${x["RECURRENCE-ID"].date}` : ""}` };
    const r = x.RRULE && !x["RECURRENCE-ID"] ? icsRepetition(x.RRULE, d.date, auj) : null, n = fin > d.date ? ecart(d.date, fin) : 0;
    if (x.RRULE && !x["RECURRENCE-ID"] && !r) partiels++;
    if (r && r.jours) for (const s of r.jours) { if (!x.ex.includes(s)) liste.push(nettoyer({ ...base, date: s, fin: n ? plus(s, n) : "", uid: `${base.uid}/${s}` })); }
    else liste.push(nettoyer({ ...base, ...(r || {}), sauf: r ? x.ex : [] }));
  }
  return { liste: liste.filter(Boolean), partiels };
}
/* ================== fin des calculs ================== */

const ech = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const maj = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const pluriel = (n, un, pl = `${un}s`) => `${n.toLocaleString("fr-FR")} ${n > 1 ? pl : un}`;
const aujourdhui = () => iso(new Date());
const enClair = (s, o = { weekday: "long", day: "numeric", month: "long" }) => { const d = deIso(s); return d.toLocaleDateString("fr-FR", d.getFullYear() === new Date().getFullYear() ? o : { ...o, year: "numeric" }).replace(/(^|\s)1 (?=\p{L})/u, "$11er "); };
function quand(s) { const n = ecart(aujourdhui(), s); return n === 0 ? "aujourd'hui" : n === 1 ? "demain" : n === -1 ? "hier" : enClair(s); }
const dire = (e) => notes.toast(String((e && e.message) || e), "error");
const ailleurs = (id) => (notes.share && notes.share.get(id)) || null;
const Agenda = () => ailleurs("neoofix.agenda"), Journal = () => ailleurs("neoofix.journal");

/* ================== ce qui est montré ================== */
/** Ce qu'on peut cocher ou décocher : [id, nom, extension qu'il faut]. */
const SOURCES = [["tache", "Tâches"], ["rappel", "Rappels des notes"], ["evenement", "Évènements"], ["devoir", "Devoirs et examens", Agenda], ["cours", "Cours (semaine et jour)", Agenda], ["journal", "Notes du jour", Journal]];
const prefs = { vue: "mois", caches: [], ...(notes.storage.get("vue", null) || {}) };
if (!["mois", "semaine", "venir"].includes(prefs.vue)) prefs.vue = "mois";
if (!Array.isArray(prefs.caches)) prefs.caches = [];
const garderPrefs = () => notes.storage.set("vue", prefs);
const montre = (s) => !prefs.caches.includes(s);

const lireEvenements = () => { const l = notes.storage.get("evenements", null); return Array.isArray(l) ? l.map(nettoyer).filter(Boolean) : []; };
let evenements = lireEvenements();
let taches = [], etatTaches = "", nbLu = 0;
/** Notes du jour qui existent, par jour déjà vérifié : Map(jour → vrai / faux). */
const journal = new Map();
/** Dernières modifications : { texte, fn } (fn : revenir en arrière). */
const historique = [];
let message = null;

/** Change les évènements ; `texte` s'affiche avec « Annuler ». */
function changer(texte, fn) {
  const avant = evenements;
  evenements = fn(evenements.map((e) => ({ ...e }))).map(nettoyer).filter(Boolean);
  if (JSON.stringify(evenements).length > 900000) { evenements = avant; notes.toast("Le calendrier est plein : supprime d'anciens évènements.", "error"); return false; }
  notes.storage.set("evenements", evenements);
  fait(texte, () => { evenements = avant; notes.storage.set("evenements", avant); });
  return true;
}
let minuteur = 0;
/** Petit message en bas du calendrier, avec « Annuler » si on peut. */
function annoncer(texte, retour = false) {
  message = { texte, retour };
  clearTimeout(minuteur);
  minuteur = setTimeout(() => { message = null; dessiner(); }, retour ? 10000 : 3000);
}
function fait(texte, fn) {
  annoncer(texte, !!fn);
  if (fn) { historique.push(fn); if (historique.length > 30) historique.shift(); }
  dessiner();
}
async function annuler() {
  const fn = historique.pop();
  if (!fn) return;
  try { if (await fn() === false) return; annoncer("Annulé."); } catch (e) { dire(e); }
  charger();
}

/** Éléments d'une période, par jour : Map(jour → [élément]). */
function elements(a, b, { cours = true, retard = false } = {}) {
  const m = new Map(), auj = aujourdhui();
  const mettre = (jour, x) => { if (jour < a || jour > b) return; if (!m.has(jour)) m.set(jour, []); m.get(jour).push({ jour, heure: "", fait: false, ...x }); };
  if (montre("tache")) for (const t of taches) if (t.due) mettre(t.due, { src: "tache", titre: t.text || "(tâche vide)", sous: t.where, fait: t.state === "done", encours: t.state === "doing", tard: t.state !== "done" && t.due < auj, coche: true, bouge: true, t });
  if (!retard && montre("rappel")) for (const r of notes.reminders.list()) {
    const d = new Date(r.at), e = { date: iso(d), rep: { day: "jour", week: "semaine" }[r.repeat] || "" };
    for (const j of occurrences(e, a, b)) mettre(j, { src: "rappel", titre: r.title, sous: e.rep ? REP[e.rep].toLowerCase() : "", heure: hm(d), bouge: !e.rep, rep: e.rep, t: r });
  }
  if (!retard && montre("evenement")) for (const e of evenements) for (const x of couvre(e, a, b)) mettre(x.jour, { src: "evenement", titre: e.titre, sous: x.n > 1 ? `jour ${x.k} sur ${x.n}` : e.rep ? REP[e.rep].toLowerCase() : "", texte: e.texte, heure: x.k === 1 ? e.heure : "", a: x.k === x.n ? e.a : "", suite: x.k > 1, bouge: true, rep: e.rep, debut: x.debut, t: e });
  const ag = Agenda();
  if (ag && typeof ag.entre === "function" && (montre("devoir") || (cours && montre("cours")))) for (const x of ag.entre(a, b, { cours })) {
    if (x.type === "cours") { if (cours && montre("cours")) mettre(x.date, { src: "cours", titre: x.matiere, sous: x.salle, heure: x.debut, a: x.fin, t: x }); }
    else if (montre("devoir")) mettre(x.date, { src: x.type === "examen" ? "examen" : "devoir", titre: [x.matiere, x.titre].filter(Boolean).join(" : "), sous: x.type === "examen" ? "Examen" : "Devoir", fait: x.fait, tard: x.type === "devoir" && !x.fait && x.date < auj, coche: x.type === "devoir", bouge: true, t: x });
  }
  const rang = { examen: 0, evenement: 1, devoir: 2, tache: 3, rappel: 4, cours: 5 };
  for (const l of m.values()) l.sort((x, y) => x.fait - y.fait || (x.heure ? 1 : 0) - (y.heure ? 1 : 0) || x.heure.localeCompare(y.heure) || rang[x.src] - rang[y.src] || x.titre.localeCompare(y.titre, "fr", { numeric: true }));
  return m;
}

/** Relit les tâches (le reste est lu à l'affichage). */
async function charger() {
  const n = ++nbLu;
  try {
    const r = montre("tache") ? await notes.tasks.list() : { tasks: [], error: "", unread: 0 };
    if (n !== nbLu) return;
    taches = r.tasks.filter((t) => t.due);
    etatTaches = r.error || (r.unread ? `${pluriel(r.unread, "note")} ${r.unread > 1 ? "illisibles" : "illisible"} (fichier déplacé ou disque non connecté)` : "");
  } catch (e) { if (n === nbLu) etatTaches = String((e && e.message) || e); }
  journal.clear();
  dessiner();
}
/** Notes du jour de la période affichée : demandées une fois, puis le calendrier est redessiné. */
async function chercherJournal(jours) {
  const J = Journal(), l = jours.filter((j) => !journal.has(j));
  if (!J || typeof J.jours !== "function" || !montre("journal") || !l.length) return;
  for (const j of l) journal.set(j, false);
  try { const la = await J.jours(l); for (const j of la) journal.set(j, true); if (la.length) dessiner(); } catch { /* dossier du journal pas encore choisi */ }
}

/* ================== affichage ================== */
notes.ui.addStyle(`
.cal { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 12px 20px 14px; font: 13px/1.4 var(--font); color: var(--text); --ce: #257de0; --cr: #b47c00; --cd: #00916f; --cx: #d93a3b; }
html.dark .cal { --ce: #4b9cf5; --cr: #d9a02a; --cd: #1fb394; --cx: #f0706f; }
.cal button { font: inherit; color: inherit; } .cal :focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.cal-h { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 10px; } .cal-h h2 { margin: 0 auto 0 6px; font: 700 18px/1.2 var(--display); white-space: nowrap; } .cal .seg button { height: 26px; padding: 0 11px; font-size: 12.5px; white-space: nowrap; }
.cal-b { height: 32px; padding: 0 12px; border: 1px solid var(--line-2); border-radius: 9px; background: var(--surface); cursor: pointer; font-weight: 600; white-space: nowrap; } .cal-b:hover { border-color: var(--accent); } .cal-b.f { width: 32px; padding: 0; font-size: 17px; line-height: 1; font-weight: 400; }
.cal-corps { flex: 1; min-height: 0; display: flex; gap: 18px; }
.cal-g { flex: 1; min-width: 0; min-height: 0; display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); border: 1px solid var(--line-2); border-radius: 12px; overflow: hidden; background: var(--surface); } .cal-g.mois { grid-template-rows: auto repeat(var(--sem), minmax(0, 1fr)); }
.cal-s { padding: 6px 8px; color: var(--muted); font-size: 12px; font-weight: 600; border-bottom: 1px solid var(--line-2); overflow: hidden; }
.cal-j { position: relative; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 1px; padding: 4px 4px 3px; border: 0 solid var(--line); border-width: 0 0 1px 1px; overflow: hidden; cursor: pointer; } .cal-g.mois .cal-j:nth-child(7n + 1) { border-left: 0; } .cal-g.mois .cal-j:nth-last-child(-n + 7) { border-bottom: 0; }
.cal-n { display: flex; align-items: center; gap: 5px; flex: none; height: 22px; padding: 0 3px; font-size: 12.5px; } .cal-n b { min-width: 21px; height: 21px; display: grid; place-items: center; border-radius: 11px; font-weight: 600; } .cal-n svg.ic { width: 13px; height: 13px; color: var(--muted); }
.cal-j.hors .cal-n b { color: var(--faint); font-weight: 400; } .cal-j.auj .cal-n b { background: var(--accent); color: var(--accent-ink); } .cal-j.sel { box-shadow: inset 0 0 0 2px var(--accent); } .cal-j.sur { box-shadow: inset 0 0 0 2px var(--accent-text); background: var(--accent-soft); }
.cal-e { display: flex; align-items: center; gap: 5px; flex: none; min-width: 0; height: 21px; padding: 0 4px; border-radius: 5px; font-size: 12px; cursor: pointer; touch-action: none; } .cal-e:hover { background: var(--surface-3); } .cal-e .t { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .cal-e time { color: var(--muted); font-variant-numeric: tabular-nums; flex: none; }
.cal-p { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--c, var(--muted)); } .cal .rappel { --c: var(--cr); } .cal .evenement { --c: var(--ce); } .cal .devoir { --c: var(--cd); } .cal .examen { --c: var(--cx); } .cal .cours { --c: var(--line-2); } .cal .examen .t { font-weight: 650; }
.cal-c { flex: none; width: 13px; height: 13px; margin: 0; padding: 0; border: 1.5px solid var(--c, var(--muted)); border-radius: 4px; background: none; cursor: pointer; position: relative; } .cal-c::before { content: ""; position: absolute; inset: -5px; } .encours .cal-c { background: linear-gradient(90deg, var(--accent) 50%, transparent 50%); } .fait .cal-c { background: var(--muted); border-color: var(--muted); } .fait .cal-c::after { content: ""; position: absolute; left: 3px; top: 0; width: 3px; height: 6px; border: solid var(--surface); border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); } .cal-c:hover { border-color: var(--accent); }
.fait > .t, .fait .q b { color: var(--muted); text-decoration: line-through; font-weight: 400; } .tard > .t, .cal-r.tard .q b { color: var(--danger); } .suite > .t { color: var(--muted); } .cal-e.prise, .cal-r.prise { opacity: .35; }
.cal-plus { align-self: flex-start; height: 19px; padding: 0 4px; border: 0; border-radius: 5px; background: none; color: var(--muted) !important; font-size: 12px !important; cursor: pointer; } .cal-plus:hover { background: var(--surface-3); }
.cal-pts { display: flex; flex-wrap: wrap; gap: 3px; padding: 1px 5px; } .cal-pts i { width: 6px; height: 6px; } .cal-pts .fait { opacity: .4; } .cal-pts .tard { --c: var(--danger); }
.cal-d { flex: none; width: 270px; min-height: 0; display: flex; flex-direction: column; } .cal-d h3 { margin: 4px 0 8px; font: 650 15px/1.3 var(--display); } .cal-l { flex: 1; min-height: 0; overflow: auto; margin: 0 -6px; padding: 0 6px; } .cal-aj { display: flex; flex-wrap: wrap; gap: 6px; padding-top: 10px; } .cal-aj .cal-b { height: 30px; padding: 0 10px; font-size: 12.5px; font-weight: 500; }
.cal-r { display: flex; align-items: flex-start; gap: 9px; padding: 7px 4px; border-bottom: 1px solid var(--line); cursor: pointer; border-radius: 6px; touch-action: none; } .cal-r:hover { background: var(--surface-2); } .cal-r .cal-c { width: 16px; height: 16px; margin-top: 1px; border-radius: 5px; } .fait .cal-r .cal-c::after, .cal-r.fait .cal-c::after { left: 4px; width: 4px; height: 8px; } .cal-r .cal-p { width: 9px; height: 9px; margin: 5px 3px 0 4px; } .cal-r .q { flex: 1; min-width: 0; overflow-wrap: anywhere; } .cal-r .q b { font-weight: 550; } .cal-r .q small { display: block; font-size: 12px; color: var(--muted); white-space: pre-line; } .cal-r > time { flex: none; color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; padding-top: 1px; }
.cal-vide { padding: 6px 4px; color: var(--muted); } .cal-lien { padding: 2px 4px; margin: 0 0 6px; border: 0; border-radius: 5px; background: none; color: var(--danger) !important; text-align: left; cursor: pointer; font-size: 12.5px !important; } .cal-lien:hover { text-decoration: underline; }
.cal-g.sem { overflow: auto; } .cal-g.sem .cal-j { border-bottom: 0; overflow: visible; padding: 0 5px 8px; gap: 2px; } .cal-g.sem .cal-j:first-child { border-left: 0; } .cal-g.sem .cal-n { height: auto; position: sticky; top: 0; z-index: 1; margin: 0 -5px 3px; padding: 7px 8px 6px; background: var(--o-surface, var(--surface)); border-bottom: 1px solid var(--line-2); color: var(--muted); font-size: 12px; font-weight: 600; } .cal-g.sem .cal-n b { color: var(--text); font-size: 14px; } .cal-g.sem .auj .cal-n b { color: var(--accent-ink); } .cal-g.sem .cal-n button { margin-left: auto; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 7px; background: none; color: var(--muted); font-size: 17px; line-height: 1; cursor: pointer; } .cal-g.sem .cal-n button:hover { background: var(--surface-3); color: var(--text); } .cal-g.sem .sel { box-shadow: none; } .cal-g.sem .sel .cal-n { box-shadow: inset 0 -2px 0 var(--accent); }
.cal-g.sem .cal-e { height: auto; min-height: 24px; padding: 4px; align-items: flex-start; flex-wrap: wrap; gap: 1px 5px; } .cal-g.sem .cal-e .t { white-space: normal; overflow-wrap: anywhere; flex: 1; min-width: 50px; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; } .cal-g.sem .cal-e time { flex-basis: 100%; padding-left: 12px; font-size: 11.5px; order: -1; } .cal-g.sem .cal-e .cal-p { margin-top: 5px; } .cal-g.sem .cal-e .cal-c { margin-top: 2px; }
.cal-g.liste { display: block; padding: 0 12px 10px; } .cal-g.liste h4 { display: flex; align-items: center; gap: 8px; margin: 14px 0 2px; font: 650 13.5px var(--display); } .cal-g.liste h4.tard { color: var(--danger); } .cal-g.liste h4.auj { color: var(--accent-text); } .cal-g.liste h4 button { margin-left: auto; border: 0; background: none; border-radius: 7px; width: 26px; height: 24px; color: var(--muted); font-size: 17px; line-height: 1; cursor: pointer; } .cal-g.liste h4 button:hover { background: var(--surface-3); }
.cal-g.liste, .cal-g.sem { scrollbar-gutter: auto; }
.cal-err { padding-top: 8px; color: var(--danger); font-size: 12.5px; }
.cal-m { position: absolute; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 5; display: flex; align-items: center; gap: 12px; max-width: calc(100% - 40px); box-sizing: border-box; min-height: 38px; padding: 5px 6px 5px 14px; border: 1px solid var(--line-2); border-radius: 11px; background: var(--o-surface, var(--surface)); box-shadow: var(--shadow); font-size: 13px; } .cal-m span { min-width: 0; overflow: hidden; text-overflow: ellipsis; padding-right: 8px; } .cal-m .cal-b { height: 27px; }
.cal.etroit { padding: 10px 12px; } .cal.etroit .cal-h h2 { font-size: 16px; } .cal.etroit .cal-h .seg { order: 1; } .cal.etroit .cal-corps { flex-direction: column; gap: 6px; } .cal.etroit .cal-d { width: auto; flex: 1 1 45%; } .cal.etroit .cal-g.mois { flex: 1 1 55%; min-height: calc(26px + var(--sem) * 32px); flex-shrink: 0; } .cal.points .cal-s { padding: 4px; text-align: center; } .cal.points .cal-j { padding: 2px; align-items: center; gap: 0; } .cal.points .cal-pts { justify-content: center; padding: 0; flex-wrap: nowrap; } .cal.points .cal-n { height: 20px; }
.cal-fant { position: fixed; left: 0; top: 0; z-index: 9999; max-width: 240px; padding: 4px 9px; border: 1px solid var(--accent); border-radius: 8px; background: var(--o-surface, var(--surface)); color: var(--text); font: 12.5px var(--font); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; pointer-events: none; box-shadow: var(--shadow); } body.cal-glisse .cal-m { display: none; } body.cal-glisse, body.cal-glisse * { cursor: grabbing !important; user-select: none; }
.cal-f { display: grid; grid-template-columns: repeat(6, 1fr); gap: 11px; font: 13.5px var(--font); } .cal-f label { grid-column: span 6; display: grid; gap: 4px; font-size: 12.5px; color: var(--muted); align-content: start; } .cal-f .c2 { grid-column: span 2; } .cal-f .c3 { grid-column: span 3; } .cal-f :is(input, select, textarea) { width: 100%; box-sizing: border-box; height: 35px; padding: 0 10px; border: 1px solid var(--line-2); border-radius: 9px; background: var(--surface-2); color: var(--text); font: 13.5px var(--font); } .cal-f textarea { height: 68px; padding: 8px 10px; resize: vertical; } .cal-f :is(input, select, textarea):focus { outline: 2px solid var(--accent); outline-offset: -1px; } .cal-f p { grid-column: span 6; margin: 0; min-height: 19px; color: var(--danger); font-size: 12.5px; } .cal-f .aide { color: var(--muted); }
`);
const ic = (nom) => `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${nom}</svg>`;
const IC_NOTE = '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>', IC_REGLER = '<path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h10M18 18h2"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>', IC_X = '<path d="M18 6 6 18M6 6l12 12"/>';

let racine = null, sel = aujourdhui(), affiches = [], glisse = null, sansClic = false, etroit = false, points = false, heures = false, place = 4, jourVu = aujourdhui();
const visible = () => vueCal.visible && racine;
const ranger = (x) => { affiches.push(x); return affiches.length - 1; };
const classes = (x) => `${x.src} ${x.fait ? "fait" : ""} ${x.tard ? "tard" : ""} ${x.suite ? "suite" : ""} ${x.encours ? "encours" : ""}`;
const nomSource = { tache: "Tâche", rappel: "Rappel", evenement: "Évènement", devoir: "Devoir", examen: "Examen", cours: "Cours" };
const marque = (x) => (x.coche ? `<button type="button" class="cal-c" tabindex="-1" role="checkbox" aria-checked="${x.fait}" aria-label="${x.fait ? "Remettre à faire" : "Marquer comme fait"}"></button>` : `<i class="cal-p"></i>`);
const puce = (x) => `<div class="cal-e ${classes(x)}" data-i="${ranger(x)}" tabindex="-1" role="button" aria-label="${ech(`${nomSource[x.src]} : ${x.titre}`)}" data-tip="${ech([[x.heure, x.titre].filter(Boolean).join(" "), x.sous].filter(Boolean).join(" · "))}">${marque(x)}${x.heure && (heures || prefs.vue === "semaine") ? `<time>${x.heure}</time>` : ""}<span class="t">${ech(x.titre)}</span></div>`;
const rangee = (x, date = "") => `<div class="cal-r ${classes(x)}" data-i="${ranger(x)}" tabindex="-1" role="button" aria-label="${ech(`${nomSource[x.src]} : ${x.titre}`)}">${marque(x)}<div class="q"><b>${ech(x.titre)}</b>${x.sous || x.texte ? `<small>${ech([x.sous, x.texte && x.texte.length > 160 ? `${x.texte.slice(0, 160)}…` : x.texte].filter(Boolean).join("\n"))}</small>` : ""}</div>${x.heure || date ? `<time>${ech([date, x.heure ? x.heure + (x.a ? ` – ${x.a}` : "") : ""].filter(Boolean).join(" · "))}</time>` : ""}</div>`;
const btn = (a, t, cls = "", plus_ = "") => `<button type="button" class="cal-b ${cls}" data-a="${a}" ${plus_}>${t}</button>`;
const noteLa = (j) => montre("journal") && !!Journal() && journal.get(j) === true;

function titre() {
  if (prefs.vue === "venir") return "À venir";
  if (prefs.vue === "mois") return maj(deIso(sel).toLocaleDateString("fr-FR", { month: "long", year: "numeric" }));
  const a = deIso(lundi(sel)), b = deIso(plus(lundi(sel), 6)), m = (d, o) => d.toLocaleDateString("fr-FR", o);
  return a.getMonth() === b.getMonth() ? `${a.getDate()} – ${m(b, { day: "numeric", month: "long", year: "numeric" })}` : `${m(a, { day: "numeric", month: "short", ...(a.getFullYear() === b.getFullYear() ? {} : { year: "numeric" }) })} – ${m(b, { day: "numeric", month: "short", year: "numeric" })}`;
}
const caseJour = (j, l, dedans, plus_ = "") => `<div class="cal-j ${plus_} ${j === aujourdhui() ? "auj" : ""} ${j === sel ? "sel" : ""}" data-j="${j}" tabindex="${j === sel ? 0 : -1}" role="gridcell" aria-selected="${j === sel}" aria-label="${ech(`${enClair(j)}, ${l.length ? pluriel(l.length, "élément") : "rien de prévu"}`)}">${dedans}</div>`;
function pageMois() {
  const jours = grille(sel), m = elements(jours[0], jours[jours.length - 1]), mois = sel.slice(0, 7), sem = jours.length / 7;
  chercherJournal(jours);
  const html = jours.map((j) => {
    const tout = m.get(j) || [], l = tout.filter((x) => x.src !== "cours"), n = `<div class="cal-n"><b>${+j.slice(8)}</b>${noteLa(j) && !points ? ic(IC_NOTE) : ""}</div>`;
    const montres = l.length > place ? l.slice(0, Math.max(place - 1, 0)) : l;
    return caseJour(j, tout, points ? `${n}<div class="cal-pts">${l.slice(0, 5).map((x) => `<i class="cal-p ${classes(x)}"></i>`).join("")}</div>` : `${n}${montres.map(puce).join("")}${montres.length < l.length ? `<button type="button" class="cal-plus" tabindex="-1" data-a="jour">${montres.length ? "+ " : ""}${l.length - montres.length}${montres.length ? "" : " éléments"}</button>` : ""}`, j.slice(0, 7) === mois ? "" : "hors");
  }).join("");
  const noms = (points ? ["lu", "ma", "me", "je", "ve", "sa", "di"] : ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."]);
  return `<div class="cal-g mois" role="grid" aria-label="${ech(titre())}" style="--sem:${sem}">${noms.map((x) => `<div class="cal-s" role="columnheader">${x}</div>`).join("")}${html}</div>${pageJour(m.get(sel) || [])}`;
}
function pageJour(l) {
  const tard = sel === aujourdhui() ? enRetard().length : 0;
  return `<section class="cal-d" aria-label="${ech(enClair(sel))}"><h3>${ech(maj(enClair(sel)))}</h3>${tard ? `<button type="button" class="cal-lien" data-a="vue" data-v="venir">${tard} en retard</button>` : ""}<div class="cal-l">${l.map((x) => rangee(x)).join("") || `<div class="cal-vide">Rien de prévu.</div>`}</div>
    <div class="cal-aj">${btn("evenement", "+ Évènement")}${btn("tache", "+ Tâche")}${btn("rappel", "+ Rappel")}${Journal() ? btn("journal", journal.get(sel) ? "Note du jour" : "+ Note du jour") : ""}</div></section>`;
}
function pageSemaine() {
  const a = lundi(sel), jours = Array.from({ length: 7 }, (_, i) => plus(a, i)), m = elements(a, jours[6]);
  chercherJournal(jours);
  const nom = (j) => deIso(j).toLocaleDateString("fr-FR", { weekday: etroit ? "long" : "short" });
  if (etroit) return `<div class="cal-g liste">${jours.map((j) => `<div class="cal-jl" data-j="${j}"><h4 class="${j === aujourdhui() ? "auj" : ""}">${maj(nom(j))} ${+j.slice(8)}${noteLa(j) ? ic(IC_NOTE) : ""}<button type="button" data-a="ajouter" data-v="${j}" aria-label="Ajouter le ${ech(enClair(j))}">+</button></h4>${(m.get(j) || []).map((x) => rangee(x)).join("") || `<div class="cal-vide">Rien</div>`}</div>`).join("")}</div>`;
  return `<div class="cal-g sem" role="grid" aria-label="${ech(titre())}">${jours.map((j) => caseJour(j, m.get(j) || [], `<div class="cal-n">${nom(j)} <b>${+j.slice(8)}</b>${noteLa(j) ? ic(IC_NOTE) : ""}<button type="button" tabindex="-1" data-a="ajouter" data-v="${j}" data-tip="Ajouter" aria-label="Ajouter le ${ech(enClair(j))}">+</button></div>${(m.get(j) || []).map(puce).join("")}`)).join("")}</div>`;
}
/** Tâches et devoirs en retard, du plus récent au plus ancien. */
const enRetard = () => [...elements("1000-01-01", plus(aujourdhui(), -1), { cours: false, retard: true }).values()].flat().filter((x) => x.tard).sort((x, y) => y.jour.localeCompare(x.jour));
const HORIZON = 90;
function pageVenir() {
  const auj = aujourdhui(), m = elements(auj, plus(auj, HORIZON), { cours: false }), tard = enRetard(), vus = new Set();
  const groupes = [...m].sort((x, y) => x[0].localeCompare(y[0])).map(([j, l]) => {
    // ce qui se répète : seulement la prochaine fois ; ce qui dure : seulement le premier jour
    const x = l.filter((y) => { if (y.fait) return false; if (!y.rep && !y.suite) return true; const k = `${y.src}|${y.t.id ?? y.t.note}`; if (vus.has(k) || (y.suite && j !== auj)) return false; vus.add(k); return true; });
    return x.length ? `<h4 class="${j === auj ? "auj" : ""}">${ech(maj(quand(j)))}</h4>${x.map((y) => rangee(y)).join("")}` : "";
  }).join("");
  const max = 200;
  return `<div class="cal-g liste">${tard.length ? `<h4 class="tard">En retard</h4>${tard.slice(0, max).map((x) => rangee(x, enClair(x.jour, { day: "numeric", month: "short" }))).join("")}${tard.length > max ? `<div class="cal-vide">Et ${tard.length - max} plus anciens.</div>` : ""}` : ""}${groupes || (tard.length ? "" : `<div class="cal-vide" style="padding:40px 10px;text-align:center">Rien de prévu ces 3 prochains mois.</div>`)}</div>`;
}
function dessiner() {
  if (!visible() || glisse?.fantome) { if (glisse) glisse.apres = true; return; }
  const actif = racine.contains(document.activeElement) ? document.activeElement : null, dansJour = actif?.closest(".cal-e, .cal-r"), boutonActif = actif?.dataset.a ? `[data-a="${actif.dataset.a}"]${actif.dataset.v ? `[data-v="${actif.dataset.v}"]` : ""}` : "", rangActif = dansJour ? lignes().indexOf(dansJour) : -1;
  const y = racine.querySelector(".cal-l, .cal-g.liste, .cal-g.sem")?.scrollTop || 0, meme = racine.dataset.vue === prefs.vue + sel;
  racine.dataset.vue = prefs.vue + sel;
  affiches = [];
  racine.className = `cal ${etroit ? "etroit" : ""} ${points ? "points" : ""}`;
  const seg = [["mois", "Mois"], ["semaine", "Semaine"], ["venir", "À venir"]];
  racine.innerHTML = `<header class="cal-h">${prefs.vue === "venir" ? "" : `${btn("aller", "‹", "f", `data-v="-1" aria-label="${prefs.vue === "mois" ? "Mois d'avant" : "Semaine d'avant"}"`)}${btn("aujourdhui", "Aujourd'hui", "", `data-tip="Touche T"`)}${btn("aller", "›", "f", `data-v="1" aria-label="${prefs.vue === "mois" ? "Mois d'après" : "Semaine d'après"}"`)}`}<h2 aria-live="polite">${ech(titre())}</h2>
      <div class="seg" role="radiogroup" aria-label="Affichage">${seg.map(([v, t]) => `<button type="button" role="radio" aria-checked="${prefs.vue === v}" class="${prefs.vue === v ? "on" : ""}" data-a="vue" data-v="${v}">${t}</button>`).join("")}</div>
      ${prefs.vue === "venir" ? btn("ajouter", "Ajouter") : ""}<button type="button" class="icon-btn" data-a="options" data-tip="Choisir ce qui est montré" aria-label="Choisir ce qui est montré">${ic(IC_REGLER)}</button><button type="button" class="icon-btn" data-a="fermer" data-tip="Fermer le calendrier (Ctrl+W)" aria-label="Fermer le calendrier">${ic(IC_X)}</button></header>
    <div class="cal-corps">${prefs.vue === "mois" ? pageMois() : prefs.vue === "semaine" ? pageSemaine() : pageVenir()}</div>
    ${etatTaches ? `<div class="cal-err">${ech(etatTaches)}</div>` : ""}${message ? `<div class="cal-m" role="status"><span>${ech(message.texte)}</span>${message.retour && historique.length ? btn("annuler", "Annuler") : ""}</div>` : ""}`;
  if (meme) { const c = racine.querySelector(".cal-l, .cal-g.liste, .cal-g.sem"); if (c) c.scrollTop = y; }
  if (actif) {
    const l = lignes();
    ((rangActif >= 0 && l[Math.min(rangActif, l.length - 1)]) || (boutonActif && racine.querySelector(boutonActif)) || racine.querySelector(".cal-j.sel") || racine.querySelector(".seg .on"))?.focus({ preventScroll: true });
  }
  // une fenêtre vient de se fermer : le clavier revient au jour choisi
  else if (document.activeElement === document.body && !document.querySelector(".backdrop.open")) (racine.querySelector(".cal-j.sel") || racine).focus({ preventScroll: true });
  mesurer();
}
/** Place dans une case : combien de lignes, ou seulement des points. Redessine si ça a changé. */
function mesurer() {
  if (!racine || !racine.clientWidth) return;
  const w = racine.clientWidth, h = racine.clientHeight, avant = `${etroit}${points}${heures}${place}`;
  etroit = w < 720;
  const g = racine.querySelector(".cal-g.mois");
  if (g) {
    const sem = grille(sel).length / 7, haut = racine.querySelector(".cal-corps").clientHeight, hc = ((etroit ? haut * 0.55 : haut) - 28) / sem;
    const large = (etroit ? w - 24 : w - 40 - 288) / 7;
    points = large < 74 || hc < 50;
    heures = large > 125; // sinon le titre n'a plus la place
    place = Math.max(1, Math.floor((hc - 30) / 22));
  }
  if (h && avant !== `${etroit}${points}${heures}${place}` && !mesurer.dedans) { mesurer.dedans = true; dessiner(); mesurer.dedans = false; }
}

/* ================== actions ================== */
/** Éléments du jour choisi (ou de la liste), pour les flèches. */
const lignes = () => [...racine.querySelectorAll(prefs.vue === "mois" ? ".cal-d .cal-r" : prefs.vue === "semaine" && !etroit ? `.cal-j[data-j="${sel}"] .cal-e` : ".cal-r")];
function choisir(j, focus = true) {
  if (!estDate(j)) return;
  sel = j;
  dessiner();
  if (focus) racine.querySelector(".cal-j.sel")?.focus({ preventScroll: true });
}
async function ouvrir(x) {
  try {
    if (x.src === "tache") await notes.tasks.open(x.t);
    else if (x.src === "rappel") await notes.notes.open(x.t.note);
    else if (x.src === "evenement") await formulaire(x.t, x.debut);
    else await Agenda()?.voir(x.t.id, x.jour);
  } catch (e) { dire(e); }
}
async function cocher(x) {
  if (!x.coche) return;
  if (x.src === "devoir") { Agenda()?.cocher(x.t.id); fait(x.fait ? "Remis à faire." : `Fait : ${x.titre}`, () => { Agenda()?.cocher(x.t.id); }); return; }
  const avant = x.t.state, apres = x.fait ? "todo" : "done";
  if (!(await notes.tasks.setState(x.t, apres))) { charger(); return; }
  fait(x.fait ? "Remise à faire." : `Fait : ${x.titre}`, () => surTache(x.t, x.t.due, apres, (t) => notes.tasks.setState(t, avant)));
  charger();
}
/** Retrouve une tâche après relecture (son texte, sa note et son état d'alors), puis agit dessus. */
async function surTache(t, due, etat, fn) {
  const l = (await notes.tasks.list()).tasks.filter((y) => y.text === t.text && y.due === due && y.state === etat && y.where === t.where), y = l.find((z) => z.line === t.line) || l[0];
  if (!y) throw new Error("Cette tâche a changé entre-temps.");
  return fn(y);
}
/** Change le jour d'un élément (glissé, ou choisi dans le menu). */
async function deplacer(x, jour) {
  if (!x.bouge || !estDate(jour)) return;
  const texte = `« ${x.titre.length > 60 ? `${x.titre.slice(0, 60)}…` : x.titre} » : ${quand(jour)}`;
  try {
    if (x.src === "tache") {
      if (jour === x.t.due) return;
      if (await notes.tasks.setDue(x.t, jour)) fait(texte, () => surTache(x.t, jour, x.t.state, (t) => notes.tasks.setDue(t, x.t.due)));
      charger();
    } else if (x.src === "rappel") {
      const d = new Date(x.t.at), n = deIso(jour); n.setHours(d.getHours(), d.getMinutes(), 0, 0);
      if (jour === iso(d)) return;
      if (n.getTime() <= Date.now()) { notes.toast("Ce moment est déjà passé : le rappel n'a pas changé.", "info"); return; }
      if (await notes.reminders.set(x.t.note, n.getTime())) fait(texte, () => notes.reminders.set(x.t.note, x.t.at));
    } else if (x.src === "evenement") {
      const n = ecart(x.jour, jour), e = x.t, dec = (s) => (s ? plus(s, n) : s);
      if (!n) return;
      let serie = false;
      if (e.rep) { const c = await notes.ui.pick([{ label: "Seulement cette fois", value: "un" }, { label: "Toutes les fois", description: "déplace toute la série", value: "tous" }], { placeholder: `Déplacer « ${e.titre} »` }); if (!c) return; serie = c === "tous"; }
      changer(texte, (l) => (e.rep && !serie
        ? [...l.map((y) => (y.id === e.id ? { ...y, sauf: [...y.sauf, x.debut] } : y)), { ...e, id: nouvelId(), uid: "", rep: "", jusque: "", sauf: [], date: plus(x.debut, n), fin: e.fin ? plus(x.debut, n + ecart(e.date, e.fin)) : "" }]
        : l.map((y) => (y.id === e.id ? { ...y, date: dec(y.date), fin: dec(y.fin), jusque: dec(y.jusque), sauf: y.sauf.map(dec) } : y))));
    } else if (x.src === "devoir" || x.src === "examen") {
      if (jour === x.t.date) return;
      if (Agenda()?.deplacer(x.t.id, jour)) fait(texte, () => { Agenda()?.deplacer(x.t.id, x.t.date); });
    }
  } catch (e) { dire(e); charger(); }
}
async function autreJour(x) {
  let c = null;
  const r = await notes.ui.dialog({
    title: "Changer le jour", width: 360, focus: "input", actions: [{ label: "Changer", value: "ok", primary: true }], validate: (v) => v !== "ok" || estDate(c.value),
    render(el) { el.innerHTML = `<div class="cal-f"><label>${ech(x.titre)}<input type="date" value="${x.jour}"></label></div>`; c = el.querySelector("input"); },
  });
  if (r === "ok") await deplacer(x, c.value);
}
function menuElement(x, ou) {
  const m = [{ label: x.src === "evenement" ? "Modifier" : x.src === "cours" ? "Voir l'emploi du temps" : "Ouvrir", icon: x.src === "evenement" ? "edit" : "external", key: "Entrée", run: () => ouvrir(x) }];
  if (x.coche) m.push({ label: x.fait ? "Remettre à faire" : "Marquer comme fait", icon: "check", key: "Espace", run: () => cocher(x) });
  if (x.bouge) m.push(null, { label: "Le lendemain", icon: "calendar", run: () => deplacer(x, plus(x.jour, 1)) }, { label: "Une semaine plus tard", icon: "calendar", run: () => deplacer(x, plus(x.jour, 7)) }, { label: "Choisir le jour…", icon: "calendar", run: () => autreJour(x) });
  if (x.src === "rappel") m.push(null, { label: "Modifier le rappel…", icon: "bell", run: async () => { await notes.reminders.edit(x.t.note); dessiner(); } });
  if (x.src === "evenement") { m.push(null); if (x.rep) m.push({ label: "Supprimer cette fois", icon: "trash", run: () => supprimer(x.t, x.debut) }); m.push({ label: x.rep ? "Supprimer toute la série" : "Supprimer", icon: "trash", danger: true, run: () => supprimer(x.t) }); }
  notes.ui.menu(m, ou);
}
const supprimer = (e, jour = null) => changer(`Supprimé : ${e.titre}`, (l) => (jour ? l.map((y) => (y.id === e.id ? { ...y, sauf: [...y.sauf, jour] } : y)) : l.filter((y) => y.id !== e.id)));

/** Évènement nouveau (e null) ou à modifier ; `jour` : le jour cliqué d'une série. */
async function formulaire(e, jour = sel) {
  const v = e ? { ...e } : { titre: "", date: jour, heure: "", a: "", fin: "", rep: "", jusque: "", texte: "" };
  let el = null;
  const lire = () => Object.fromEntries([...el.querySelectorAll("[data-c]")].map((x) => [x.dataset.c, x.value]));
  const champ = (n, t, type, cls, plus_ = "") => `<label class="${cls}">${t}<input type="${type}" data-c="${n}" value="${ech(v[n])}" ${plus_}></label>`;
  const r = await notes.ui.dialog({
    title: e ? "Modifier l'évènement" : "Nouvel évènement", width: 480, focus: '[data-c="titre"]',
    render(x) {
      el = x;
      x.innerHTML = `<div class="cal-f">${champ("titre", "Titre", "text", "", 'maxlength="200" autocomplete="off"')}${champ("date", "Jour", "date", "c2")}${champ("heure", "De (facultatif)", "time", "c2")}${champ("a", "À", "time", "c2")}
        ${champ("fin", "Jusqu'au (plusieurs jours)", "date", "c3")}<label class="c3">Se répète<select data-c="rep">${Object.entries(REP).map(([k, t]) => `<option value="${k}" ${k === v.rep ? "selected" : ""}>${t}</option>`).join("")}</select></label>
        ${champ("jusque", "Dernière fois (facultatif)", "date", "c3")}<label>Note<textarea data-c="texte" maxlength="4000">${ech(v.texte)}</textarea></label><p role="alert"></p></div>`;
      const j = x.querySelector('[data-c="jusque"]').parentElement, rep = x.querySelector('[data-c="rep"]'), voir = () => { j.hidden = !rep.value; j.style.display = rep.value ? "" : "none"; };
      rep.addEventListener("change", voir); voir();
    },
    actions: [...(e ? [{ label: e.rep ? "Supprimer la série" : "Supprimer", value: "suppr", danger: true }] : []), { label: "Enregistrer", value: "ok", primary: true }],
    validate(q) {
      if (q !== "ok") return true;
      const n = lire(), er = (t, c) => { el.querySelector("p").textContent = t; el.querySelector(`[data-c="${c}"]`).focus(); return false; };
      if (!n.titre.trim()) return er("Écris un titre.", "titre");
      if (!estDate(n.date)) return er("Choisis un jour.", "date");
      if (n.fin && n.fin < n.date) return er("La fin est avant le début.", "fin");
      if (n.fin && ecart(n.date, n.fin) > 365) return er("Un an au plus.", "fin");
      if (n.a && !n.heure) return er("Il manque l'heure du début.", "heure");
      if (n.a && !(n.fin > n.date) && n.a <= n.heure) return er("La fin doit être après le début.", "a");
      if (n.rep && n.jusque && n.jusque < n.date) return er("La dernière fois est avant la première.", "jusque");
      Object.assign(v, n);
      return true;
    },
  });
  if (r === "suppr") supprimer(e);
  else if (r === "ok") {
    if (e) changer("Évènement modifié.", (l) => l.map((y) => (y.id === e.id ? { ...y, ...v } : y)));
    else if (changer(`Ajouté : ${v.titre.trim()}`, (l) => [...l, { ...v, id: nouvelId() }])) { afficherSource("evenement"); choisir(v.date, false); }
  }
}
/** On vient d'ajouter quelque chose de cette sorte : elle ne reste pas cachée. */
function afficherSource(s) { if (montre(s)) return; prefs.caches = prefs.caches.filter((x) => x !== s); garderPrefs(); }
async function nouvelleTache(jour) {
  const n = notes.editor.note(), ici = n && notes.tasks.allowed(n.id);
  const r = await notes.ui.ask({ title: `Tâche pour ${quand(jour)}`, fields: [{ id: "t", label: "À faire" }, { id: "ou", label: "Écrite dans", value: "", options: [{ value: "", label: "Note « Tâches »" }, ...(ici ? [{ value: String(n.id), label: `Note ouverte : ${n.title || "Sans titre"}` }] : [])] }] });
  if (!r || !r.t.trim()) return;
  try { if (await notes.tasks.add(r.t, { due: jour, note: r.ou ? +r.ou : null })) { afficherSource("tache"); annoncer(`Ajoutée pour ${quand(jour)}, dans ${r.ou ? `« ${n.title || "Sans titre"} »` : "la note « Tâches »"}.`); } } catch (e) { dire(e); }
  charger();
}
async function nouveauRappel(jour) {
  const d = deIso(jour), n = notes.editor.note(), l = notes.notes.list().sort((a, b) => (b.id === n?.id) - (a.id === n?.id) || b.updated - a.updated);
  if (!l.length) { notes.toast("Un rappel est lié à une note : écris d'abord une note.", "info"); return; }
  if (jour < aujourdhui()) { notes.toast("Ce jour est déjà passé.", "info"); return; }
  const id = await notes.ui.pick(l.map((x) => ({ label: x.title || "Sans titre", description: x.id === n?.id ? "note ouverte" : "", value: x.id })), { placeholder: "Me rappeler quelle note ?" });
  if (id == null) return;
  // 9 h, ou la prochaine heure ronde si 9 h est passé
  d.setHours(9, 0, 0, 0);
  if (d.getTime() <= Date.now()) { const x = new Date(); d.setHours(Math.min(x.getHours() + 1, 23), x.getHours() >= 23 ? 59 : 0, 0, 0); }
  await notes.reminders.edit(id, { at: d.getTime() });
  afficherSource("rappel");
  dessiner();
}
async function noteDuJour(jour) { const J = Journal(); if (!J) return; vueCal.hide(); try { await J.ouvrir(jour); } catch (e) { dire(e); } }
const ajouts = (j) => [{ label: "Évènement", icon: "calendar", key: "N", run: () => formulaire(null, j) }, { label: "Tâche", icon: "checkSquare", run: () => nouvelleTache(j) }, { label: "Rappel", icon: "bell", run: () => nouveauRappel(j) }, ...(Journal() ? [{ label: "Note du jour", icon: "calendarCheck", run: () => noteDuJour(j) }] : [])];

/* ---------- fichiers .ics ---------- */
async function importer() {
  const f = await notes.ui.pickFile({ title: "Choisir un calendrier", label: "Calendrier (.ics)", extensions: ["ics"] });
  if (!f) return;
  try {
    const { liste, partiels } = lireIcs(await notes.fs.read(f)), deja = new Set(evenements.map((e) => e.uid).filter(Boolean)), n = liste.filter((e) => !deja.has(e.uid) && deja.add(e.uid)), nom = f.split(/[\\/]/).pop();
    if (!n.length) { notes.toast(liste.length ? "Ces évènements sont déjà dans ton calendrier." : `Aucun évènement dans « ${nom} ».`, "info"); return; }
    const plus_ = [liste.length > n.length ? `${pluriel(liste.length - n.length, "est déjà là", "sont déjà là")}.` : "", partiels ? `${pluriel(partiels, "évènement")} se ${partiels > 1 ? "répètent" : "répète"} d'une façon que Notes ne connaît pas : seule la première fois est ajoutée.` : ""].filter(Boolean).join(" ");
    if (!(await notes.ui.confirm(`${pluriel(n.length, "évènement")} à ajouter depuis « ${nom} ». ${plus_}`, { title: "Importer un calendrier", ok: "Ajouter" }))) return;
    if (changer(`${pluriel(n.length, "évènement")} ${n.length > 1 ? "ajoutés" : "ajouté"}.`, (l) => [...l, ...n])) { afficherSource("evenement"); dessiner(); }
  } catch (e) { dire(e); }
}
/** Tout ce qui est montré (sauf les cours et les notes du jour) → un fichier .ics. */
function pourExport() {
  const l = montre("evenement") ? evenements.map((e) => ({ ...e })) : [], id = (...x) => { let h = 0; for (const c of x.join("|")) h = (h * 31 + c.charCodeAt(0)) >>> 0; return `${x[0]}-${h.toString(36)}`; };
  if (montre("tache")) for (const t of taches) if (t.state !== "done") l.push({ id: id("tache", t.where, t.text), titre: t.text, date: t.due, texte: t.where });
  if (montre("rappel")) for (const r of notes.reminders.list()) { const d = new Date(r.at); l.push({ id: id("rappel", r.note), titre: r.title, date: iso(d), heure: hm(d), rep: { day: "jour", week: "semaine" }[r.repeat] || "" }); }
  const ag = Agenda(), auj = aujourdhui();
  if (montre("devoir") && ag && ag.entre) for (const x of ag.entre(plus(auj, -30), plus(auj, 365), { cours: false })) if (x.type !== "cours" && !x.fait) l.push({ id: id(x.type, x.id), titre: `${x.type === "examen" ? "Examen" : "Devoir"} : ${[x.matiere, x.titre].filter(Boolean).join(", ")}`, date: x.date });
  return l.map((e) => ({ ...nettoyer(e), id: e.id })).filter((e) => e.titre);
}
async function exporter() {
  const l = pourExport();
  if (!l.length) { notes.toast("Le calendrier est vide.", "info"); return; }
  const d = await notes.ui.pickFolder("Où enregistrer le calendrier ?");
  if (!d) return;
  try {
    let f = notes.fs.join(d, "Calendrier.ics");
    for (let i = 2; await notes.fs.exists(f); i++) f = notes.fs.join(d, `Calendrier ${i}.ics`);
    await notes.fs.write(f, versIcs(l));
    notes.toast(`${pluriel(l.length, "élément")} dans « ${f.split(/[\\/]/).pop()} ».`, "ok");
  } catch (e) { dire(e); }
}
function options(ou) {
  notes.ui.menu([...SOURCES.filter(([, , f]) => !f || f()).map(([id, nom]) => ({ label: nom, check: montre(id), run: () => { prefs.caches = montre(id) ? [...prefs.caches, id] : prefs.caches.filter((x) => x !== id); garderPrefs(); charger(); } })),
    null, { label: "Importer un calendrier (.ics)…", icon: "download", run: importer }, { label: "Exporter (.ics)…", icon: "upload", run: exporter }], ou);
}

const ACTIONS = {
  aller: (b) => { choisir(prefs.vue === "mois" ? moisPlus(sel, +b.dataset.v) : plus(sel, 7 * b.dataset.v), false); },
  aujourdhui: () => choisir(aujourdhui(), false),
  vue: (b) => { prefs.vue = b.dataset.v; garderPrefs(); message = null; dessiner(); racine.querySelector(".seg .on").focus({ preventScroll: true }); },
  jour: (b) => { choisir(b.closest(".cal-j").dataset.j); },
  ajouter: (b) => { const j = b.dataset.v || aujourdhui(); if (j !== sel) choisir(j, false); notes.ui.menu(ajouts(j), racine.querySelector(`[data-a="ajouter"]${b.dataset.v ? `[data-v="${b.dataset.v}"]` : ""}`)); },
  evenement: () => formulaire(null), tache: () => nouvelleTache(sel), rappel: () => nouveauRappel(sel), journal: () => noteDuJour(sel),
  options, annuler, fermer: () => vueCal.close(),
};

/* ---------- souris ---------- */
const element = (n) => { const e = n.closest?.(".cal-e, .cal-r"); return e ? affiches[+e.dataset.i] : null; };
function surClic(e) {
  if (sansClic) return;
  const b = e.target.closest("[data-a]"), x = element(e.target);
  if (b) { ACTIONS[b.dataset.a](b); return; }
  if (x) { if (e.target.closest(".cal-c")) cocher(x); else ouvrir(x); return; }
  const j = e.target.closest(".cal-j")?.dataset.j;
  if (!j) return;
  // deuxième clic au même endroit : nouvel évènement (la case a été redessinée entre les deux : pas de « dblclick »)
  if (j === dernierClic.j && e.timeStamp - dernierClic.t < 400) { dernierClic.j = ""; formulaire(null, j); return; }
  dernierClic.j = j; dernierClic.t = e.timeStamp;
  choisir(j);
}
const dernierClic = { j: "", t: 0 };
function bouger(e) {
  const g = glisse;
  if (!g || e.pointerId !== g.id) return;
  if (!g.fantome) {
    if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 6) return;
    g.fantome = document.createElement("div");
    g.fantome.className = "cal-fant";
    g.fantome.textContent = g.x.titre;
    document.body.append(g.fantome);
    document.body.classList.add("cal-glisse");
    g.el.classList.add("prise");
  }
  e.preventDefault();
  g.fantome.style.transform = `translate(${e.clientX + 10}px, ${e.clientY + 12}px)`;
  const sous = document.elementFromPoint(e.clientX, e.clientY), c = sous?.closest?.(".cal-j, .cal-jl");
  if (c !== g.case) { g.case?.classList.remove("sur"); g.case = c && racine.contains(c) ? c : null; g.case?.classList.add("sur"); }
  // rester sur ‹ ou › change de mois
  const f = sous?.closest?.('[data-a="aller"]') || null;
  if (f !== g.fleche) { clearInterval(g.tour); g.fleche = f; if (f) g.tour = setInterval(() => { const x = glisse; if (!x) return; glisse = null; ACTIONS.aller(f); glisse = x; x.case = null; x.fleche = null; clearInterval(x.tour); }, 700); }
}
function lacher(e, ok = e.type === "pointerup") {
  const g = glisse;
  if (!g || (e.pointerId !== undefined && e.pointerId !== g.id)) return;
  clearInterval(g.tour);
  glisse = null;
  for (const [t, f] of [["pointermove", bouger], ["pointerup", lacher], ["pointercancel", lacher], ["blur", lacher]]) window.removeEventListener(t, f);
  if (!g.fantome) return;
  g.fantome.remove(); g.el.classList.remove("prise"); g.case?.classList.remove("sur"); document.body.classList.remove("cal-glisse");
  sansClic = true; setTimeout(() => { sansClic = false; }, 0);
  if (ok && g.case) deplacer(g.x, g.case.dataset.j); else if (g.apres) dessiner();
}
function appuyer(e) {
  const x = element(e.target);
  if (e.button !== 0 || e.pointerType === "touch" || !x || !x.bouge || e.target.closest(".cal-c")) return;
  glisse = { x, el: e.target.closest(".cal-e, .cal-r"), id: e.pointerId, x0: e.clientX, y0: e.clientY, fantome: null, case: null, fleche: null, tour: 0, apres: false };
  for (const [t, f] of [["pointermove", bouger], ["pointerup", lacher], ["pointercancel", lacher], ["blur", lacher]]) window.addEventListener(t, f);
}

/* ---------- clavier ---------- */
function surTouche(e) {
  const k = e.key, ctrl = e.ctrlKey || e.metaKey, prendre = () => { e.preventDefault(); e.stopPropagation(); };
  if (glisse?.fantome) { prendre(); if (k === "Escape") lacher({}, false); return; }
  if (ctrl && !e.shiftKey && !e.altKey && k.toLowerCase() === "z") { prendre(); annuler(); return; }
  if (ctrl || e.altKey) return;
  const l = lignes(), i = l.indexOf(document.activeElement), jour = e.target.classList.contains("cal-j");
  if (i >= 0) {
    const x = affiches[+l[i].dataset.i];
    if (k === "ArrowDown" || k === "ArrowUp") { prendre(); const n = l[i + (k === "ArrowDown" ? 1 : -1)]; if (n) { n.focus(); n.scrollIntoView({ block: "nearest" }); } return; }
    if (k === "Enter") { prendre(); ouvrir(x); return; }
    if (k === " ") { prendre(); cocher(x); return; }
    if (k === "ContextMenu" || (e.shiftKey && k === "F10")) { prendre(); const r = l[i].getBoundingClientRect(); menuElement(x, { x: r.left + 20, y: r.bottom }); return; }
    if (k === "Escape" && racine.querySelector(".cal-j")) { prendre(); racine.querySelector(".cal-j.sel").focus({ preventScroll: true }); return; }
  } else if (k === "ArrowDown" && !racine.querySelector(".cal-j") && l.length) { prendre(); l[0].focus(); return; }
  if (jour || (e.target === racine && racine.querySelector(".cal-j"))) {
    const n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: prefs.vue === "mois" ? -7 : 0, ArrowDown: prefs.vue === "mois" ? 7 : 0 }[k];
    if (n) { prendre(); choisir(plus(sel, n)); return; }
    if (k === "Home" || k === "End") { prendre(); choisir(plus(lundi(sel), k === "Home" ? 0 : 6)); return; }
    if (k === "Enter" || k === " " || (k === "ArrowDown" && prefs.vue === "semaine")) { prendre(); if (l.length) l[0].focus(); else if (k !== "ArrowDown") formulaire(null); return; }
  }
  if (k === "PageUp" || k === "PageDown") { if (prefs.vue === "venir") return; prendre(); const s = k === "PageUp" ? -1 : 1; choisir(prefs.vue === "mois" ? moisPlus(sel, s) : plus(sel, 7 * s)); return; }
  if (!e.shiftKey && k.toLowerCase() === "t") { prendre(); choisir(aujourdhui()); }
  else if (!e.shiftKey && k.toLowerCase() === "n") { prendre(); formulaire(null, prefs.vue === "venir" ? aujourdhui() : sel); }
}

/* ================== la vue, les commandes ================== */
const vueCal = notes.views.create({
  title: "Calendrier", icon: "calendarDays", tooltip: "Calendrier (Ctrl+Alt+Maj+C)",
  render(el) {
    racine = document.createElement("div");
    racine.tabIndex = -1;
    racine.className = "cal";
    el.append(racine);
    racine.addEventListener("click", surClic);
    racine.addEventListener("pointerdown", appuyer);
    racine.addEventListener("contextmenu", (e) => { const x = element(e.target), j = e.target.closest(".cal-j"); if (!x && !j) return; e.preventDefault(); if (x) menuElement(x, { x: e.clientX, y: e.clientY }); else { choisir(j.dataset.j); notes.ui.menu(ajouts(j.dataset.j), { x: e.clientX, y: e.clientY }); } });
    racine.addEventListener("keydown", surTouche);
    taille.observe(racine);
  },
  onShow() { message = null; charger(); dessiner(); (racine.querySelector(".cal-j.sel") || racine).focus({ preventScroll: true }); },
  onHide() { if (glisse) lacher({}, false); },
});
const taille = new ResizeObserver(() => { if (vueCal.visible) mesurer(); });
const ouvrirVue = (v) => { if (v) { prefs.vue = v; garderPrefs(); } if (vueCal.visible) { if (v) dessiner(); else vueCal.hide(); } else vueCal.show(); };

const retour = () => { if (vueCal.visible) charger(); }; // des fichiers ont pu changer ailleurs
const partage = (e) => { if (vueCal.visible && ["neoofix.agenda", "neoofix.journal"].includes(e.detail)) { journal.clear(); setTimeout(dessiner, 0); } };
window.addEventListener("focus", retour);
window.addEventListener("notes-share", partage);
notes.on("project", () => { journal.clear(); retour(); });
// note verrouillée : le calendrier n'en garde rien
notes.on("lock", () => { taches = []; historique.length = 0; affiches = []; message = null; if (racine) racine.replaceChildren(); retour(); });
setInterval(() => { const j = aujourdhui(); if (j === jourVu) return; if (sel === jourVu) sel = j; jourVu = j; dessiner(); }, 30000);

notes.toolbar.add({ icon: "calendarDays", tooltip: "Calendrier (Ctrl+Alt+Maj+C)", onClick: () => ouvrirVue() });
notes.commands.register("ouvrir", "Calendrier : ouvrir", () => ouvrirVue(), { key: "Ctrl+Alt+Maj+C" });
notes.commands.register("mois", "Calendrier : mois", () => ouvrirVue("mois"));
notes.commands.register("semaine", "Calendrier : semaine", () => ouvrirVue("semaine"));
notes.commands.register("venir", "Calendrier : à venir", () => ouvrirVue("venir"));
notes.commands.register("evenement", "Calendrier : nouvel évènement", () => { if (!vueCal.visible) vueCal.show(); formulaire(null, aujourdhui()); });
notes.commands.register("importer", "Calendrier : importer un fichier .ics", importer);
notes.commands.register("exporter", "Calendrier : exporter en .ics", async () => { if (!vueCal.visible) await charger(); exporter(); });
if (notes.share) notes.share.provide({
  /** Ajoute un évènement : { titre, date, heure, a, fin, texte }. Vrai si c'est fait. */
  ajouter: (x = {}) => { const e = nettoyer({ ...x, id: "" }); return !!e && changer(`Ajouté : ${e.titre}`, (l) => [...l, e]); },
  ouvrir: (date) => { if (estDate(date)) sel = date; vueCal.show(); dessiner(); },
});

function deactivate() { taille.disconnect(); if (glisse) lacher({}, false); window.removeEventListener("focus", retour); window.removeEventListener("notes-share", partage); }
