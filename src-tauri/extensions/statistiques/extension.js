// Statistiques d'écriture — extension officielle de Notes (par Neoofix).
// Mots, caractères, temps de lecture de la note ouverte ; objectifs par note et par jour.
// Exemple d'utilisation de l'API : barre d'état, évènements (open, change, save, settings),
// lecture du texte de la note, réglages, stockage, notes.ui.alert / prompt.

const nombre = (n) => n.toLocaleString("fr-FR");
const pluriel = (n, mot) => `${nombre(n)} ${mot}${n > 1 ? "s" : ""}`;

const MOTS = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;
/** Nombre de caractères (un émoji = un seul), sans les fins de ligne. */
function caracteres(texte) {
  let n = 0;
  for (let i = 0; i < texte.length; i++) {
    const c = texte.charCodeAt(i);
    if (c === 10) continue;
    n++;
    if (c >= 0xd800 && c < 0xdc00) { const d = texte.charCodeAt(i + 1); if (d >= 0xdc00 && d < 0xe000) i++; }
  }
  return n;
}
/** Pour la barre du haut : appelé pendant la frappe, donc seulement ce qui s'y affiche. */
const compter = (texte) => ({ mots: (texte.match(MOTS) || []).length, caracteres: caracteres(texte) });

/** Mots, caractères, phrases… d'un texte. */
function detailler(texte) {
  const mots = texte.match(MOTS) || [];
  const lignes = texte ? texte.split("\n") : [];
  // phrase = un bout de ligne qui contient un mot et finit par . ! ? ou … (découpé, jamais une seule grande
  // expression régulière : sur une longue ligne sans point, elle bloquait Notes pendant des secondes)
  const phrases = lignes.reduce((n, l) => n + l.split(/[.!?…]+/).slice(0, -1).filter((p) => /[\p{L}\p{N}]/u.test(p)).length, 0);
  return {
    mots: mots.length,
    liste: mots,
    caracteres: caracteres(texte),
    sansEspaces: [...texte.replace(/\s/g, "")].length,
    lignes: lignes.length,
    paragraphes: lignes.filter((l) => l.trim()).length,
    phrases: phrases || (mots.length ? 1 : 0),
  };
}

function duree(mots, parMinute) {
  const min = mots / parMinute;
  if (!mots) return "0 min";
  if (min < 1) return "moins d'1 min";
  if (min < 60) return `${Math.round(min)} min`;
  return `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, "0")}`;
}

/* ---------- mots écrits aujourd'hui ---------- */
function jour() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function aujourdhui() {
  const j = notes.storage.get("jour", null);
  return j && j.date === jour() ? j : { date: jour(), mots: 0, atteint: false };
}
function ajouterAujourdhui(n) {
  const j = aujourdhui();
  j.mots += n;
  const obj = notes.settings.get("objectifJour");
  if (obj && !j.atteint && j.mots >= obj) {
    j.atteint = true;
    notes.toast(`Objectif du jour atteint : ${pluriel(obj, "mot")} écrits. Bravo !`, "ok");
  }
  notes.storage.set("jour", j);
}

/* ---------- barre d'état ---------- */
const item = notes.statusBar.add({ icon: "chart", priority: 5, onClick: () => notes.commands.run("details") });
let derniere = { id: null, mots: 0 };

function compte() {
  const note = notes.editor.note();
  if (!note || (note.code && !notes.settings.get("code"))) return null;
  return { note, s: compter(notes.editor.getText()) };
}

function maj(raison) {
  const c = compte();
  if (!c) { item.hide(); derniere = { id: null, mots: 0 }; return; }
  const { note, s } = c;
  // seuls les mots tapés dans la même note comptent pour la journée
  if (raison === "change" && derniere.id === note.id && s.mots > derniere.mots) ajouterAujourdhui(s.mots - derniere.mots);
  derniere = { id: note.id, mots: s.mots };

  const obj = notes.settings.get("objectif");
  const vitesse = notes.settings.get("vitesse");
  const j = aujourdhui();
  const objJour = notes.settings.get("objectifJour");
  const atteint = obj > 0 && s.mots >= obj;
  if (atteint && raison === "change") {
    const deja = notes.storage.get("atteints", []);
    if (!deja.includes(note.id)) {
      notes.storage.set("atteints", [note.id, ...deja].slice(0, 200));
      notes.toast(`Objectif atteint pour « ${note.title || "Sans titre"} » : ${pluriel(obj, "mot")} !`, "ok");
    }
  }

  let text;
  switch (notes.settings.get("affichage")) {
    case "caracteres": text = pluriel(s.caracteres, "caractère"); break;
    case "lecture": text = `${duree(s.mots, vitesse)} de lecture`; break;
    case "jour": text = `${nombre(j.mots)}${objJour ? ` / ${nombre(objJour)}` : ""} aujourd'hui`; break;
    default: text = obj ? `${nombre(s.mots)} / ${pluriel(obj, "mot")}` : pluriel(s.mots, "mot");
  }
  item.update({
    text,
    active: atteint,
    hidden: false,
    tooltip: [
      `${pluriel(s.mots, "mot")} · ${pluriel(s.caracteres, "caractère")}`,
      `Lecture : ${duree(s.mots, vitesse)}`,
      `Aujourd'hui : ${pluriel(j.mots, "mot")} écrit${j.mots > 1 ? "s" : ""}${objJour ? ` sur ${nombre(objJour)}` : ""}`,
      "Clic : toutes les statistiques",
    ].join("\n"),
  });
}

/* Mots les plus utilisés (sans les petits mots). */
const VIDES = new Set("alors aussi avec avoir cela cette ceux chez dans depuis donc elle elles encore être était fait faire leur leurs mais même nous notre pour plus quand quel quelle sans sera sont sous tout tous très vous votre avait avez comme entre leurs that this with from have were they will your what when there their which would about".split(" "));
function frequents(liste) {
  const n = new Map();
  for (const m of liste) {
    const k = m.toLowerCase();
    if (k.length < 4 || VIDES.has(k) || /^\d+$/.test(k)) continue;
    n.set(k, (n.get(k) || 0) + 1);
  }
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, 5).filter(([, c]) => c > 1);
}

/* ---------- commandes ---------- */
notes.commands.register("details", "Statistiques : détails de la note", () => {
  const note = notes.editor.note();
  if (!note) { notes.toast("Ouvre d'abord une note.", "info"); return; }
  const s = detailler(notes.editor.getText());
  const vitesse = notes.settings.get("vitesse");
  const j = aujourdhui();
  const objJour = notes.settings.get("objectifJour");
  const top = frequents(s.liste);
  return notes.ui.alert([
    `Mots : ${nombre(s.mots)}${notes.settings.get("objectif") ? ` (objectif : ${nombre(notes.settings.get("objectif"))})` : ""}`,
    `Caractères : ${nombre(s.caracteres)} (${nombre(s.sansEspaces)} sans les espaces)`,
    `Phrases : ${nombre(s.phrases)} · paragraphes : ${nombre(s.paragraphes)} · lignes : ${nombre(s.lignes)}`,
    `Temps de lecture : ${duree(s.mots, vitesse)} · à voix haute : ${duree(s.mots, 150)}`,
    top.length ? `Mots fréquents : ${top.map(([m, n]) => `${m} (${n})`).join(", ")}` : "",
    "",
    `Aujourd'hui : ${pluriel(j.mots, "mot")} écrit${j.mots > 1 ? "s" : ""}${objJour ? ` sur ${nombre(objJour)}${j.mots >= objJour ? " ✓" : ""}` : ""}`,
  ].filter((l, i, a) => l || a[i + 1]).join("\n"), { title: `Statistiques · ${note.title || "Sans titre"}` });
}, { key: "Ctrl+Alt+S" });

notes.commands.register("objectif", "Statistiques : objectif de mots par note…", async () => {
  const v = await notes.ui.prompt("Combien de mots veux-tu écrire dans chaque note ? (0 = pas d'objectif)", {
    title: "Objectif de mots", type: "number", value: String(notes.settings.get("objectif")),
  });
  if (v == null) return;
  const n = Math.max(0, Math.round(Number(v) || 0));
  notes.settings.set("objectif", n);
  notes.toast(n ? `Objectif : ${pluriel(n, "mot")} par note.` : "Plus d'objectif par note.", "ok");
});

notes.commands.register("zero", "Statistiques : remettre à zéro les mots du jour", () => {
  notes.storage.set("jour", { date: jour(), mots: 0, atteint: false });
  maj("zero");
  notes.toast("Compteur du jour remis à zéro.", "ok");
});

/* ---------- évènements ---------- */
notes.on("open", () => maj("open"));
notes.on("change", () => maj("change"));
notes.on("save", () => maj("save"));
notes.settings.onChange(() => maj("settings"));
maj("start");
