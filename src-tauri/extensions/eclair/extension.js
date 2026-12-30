// Note éclair — extension officielle de Notes (par Neoofix).
// Un raccourci qui marche partout ouvre une petite fenêtre : on écrit, Entrée, c'est noté.
// Exemple d'utilisation de l'API : notes.mini, notes.hotkeys, notes.notes.append, notes.share.

/* ================== du texte tapé aux blocs d'une note ================== */
const ADRESSE = /(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const p = (runs) => ({ kind: "p", align: "left", runs });
/** Une ligne : les adresses deviennent des liens, le reste est gardé tel quel. */
function morceaux(ligne) {
  const out = [];
  let i = 0;
  for (const m of ligne.matchAll(ADRESSE)) {
    let a = m[0].replace(/[.,;:!?'»…]+$/, "");
    // « (voir https://exemple.fr) » : la parenthèse n'est pas dans l'adresse
    if (a.endsWith(")") && !a.includes("(")) a = a.slice(0, -1);
    if (!/^(https?:\/\/|www\.)./i.test(a)) continue;
    if (m.index > i) out.push({ text: ligne.slice(i, m.index) });
    out.push({ text: a, link: /^www\./i.test(a) ? "https://" + a : a });
    i = m.index + a.length;
  }
  if (i < ligne.length) out.push({ text: ligne.slice(i) });
  return out;
}
/** « [ ] pain » = tâche, « - pain » = liste, « 1. pain » = liste numérotée ; sinon une ligne. */
function blocsDe(texte) {
  return texte.replace(/\r\n?/g, "\n").replace(/^(\s*\n)+|\s+$/g, "").split("\n").map((ligne) => {
    let m = ligne.match(/^\s*(?:[-*•]\s+)?\[([ xX]?)\]\s+(.*)$/);
    if (m) return { kind: "task", align: "left", checked: /x/i.test(m[1]), runs: morceaux(m[2]) };
    if ((m = ligne.match(/^\s*[-*•]\s+(.*)$/))) return { kind: "ul", align: "left", runs: morceaux(m[1]) };
    if ((m = ligne.match(/^\s*\d{1,3}[.)]\s+(.*)$/))) return { kind: "ol", align: "left", runs: morceaux(m[1]) };
    return p(morceaux(ligne.trimEnd()));
  });
}
/** Début de ligne à reprendre sur la ligne suivante (liste, tâche). */
const debutDe = (ligne) => (ligne.match(/^\s*(?:[-*•]\s+)?(?:\[[ xX]?\]\s+)|^\s*[-*•]\s+/) || [""])[0].replace(/\[[xX]?\]/, "[ ]");

/* ================== où ça va ================== */
const TITRE = "Notes éclair";
const LIEUX = { eclair: TITRE, nouvelle: "Nouvelle note", jour: "Note du jour" };
const journal = () => notes.share.get("neoofix.journal");
/** Destination du moment : la note du jour seulement si son extension est là. */
const destination = () => { const ou = notes.settings.get("ou"); return ou === "jour" && !journal() ? "eclair" : ou; };

/** La note « Notes éclair », si on peut y écrire (ni verrouillée, ni en lecture seule, ni supprimée). */
function noteEclair() {
  const liste = notes.notes.list().filter((n) => n.writable), id = notes.storage.get("note", null);
  return liste.find((n) => n.id === id) || liste.find((n) => !n.project && n.title.trim() === TITRE) || null;
}
const heure = (d) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const jour = (d) => d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).replace(/^./, (c) => c.toUpperCase());

async function ranger(texte, quand, ou) {
  const blocs = blocsDe(texte), avec = (t) => (notes.settings.get("heure") ? [p([{ text: t, b: true }]), ...blocs] : blocs);
  if (ou === "nouvelle") {
    const ligne = blocs.map((b) => b.runs.map((r) => r.text).join("").trim()).find(Boolean) || "";
    const titre = ligne.length > 60 ? ligne.slice(0, 60).replace(/\s+\S*$/, "") + "…" : ligne;
    await notes.notes.create({ title: titre, blocks: avec(`${jour(quand)}, ${heure(quand)}`), open: false });
    return;
  }
  if (ou === "jour") { await journal().ajouter(avec(heure(quand))); return; }
  const note = noteEclair(), contenu = avec(`${jour(quand)}, ${heure(quand)}`);
  if (note) await notes.notes.append(note.id, contenu);
  notes.storage.set("note", note ? note.id : (await notes.notes.create({ title: TITRE, blocks: contenu, open: false })).id);
}

/* ================== la petite fenêtre ================== */
const PLUS_HAUT = 320; // le texte ne la fait pas grandir au-delà
let zone, choix;
const fenetre = notes.mini({
  title: "Note éclair", width: 460, height: 132,
  render(el) {
    el.insertAdjacentHTML("beforeend", `<style>
      .ecl-t { flex: 1; min-height: 0; resize: none; border: 0; outline: 0; padding: 16px 18px 8px; background: transparent; color: var(--text); font: 16px/1.5 var(--font); }
      .ecl-t::placeholder { color: var(--faint); }
      .ecl-b { flex: none; display: flex; align-items: center; gap: 8px; padding: 8px 10px 10px 14px; font-size: 12.5px; color: var(--muted); }
      .ecl-b .ecl-ou { display: flex; align-items: center; gap: 6px; margin-left: -6px; padding: 0 8px; background: transparent; color: var(--muted); font-weight: 400; }
      .ecl-b .ecl-ou:is(:hover, :focus-visible) { background: var(--surface-2); color: var(--text); }
      .ecl-ou svg { width: 11px; height: 11px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
      .ecl-b span { flex: 1; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--faint); }
      .ecl-ou em { font-style: normal; }
      .ecl-b button { height: 28px; padding: 0 12px; border: 0; border-radius: 8px; background: var(--accent); color: var(--accent-ink); font: 600 12.5px var(--font); }
    </style>
    <textarea class="ecl-t" placeholder="Écris, puis Entrée…" aria-label="Note éclair" spellcheck="true"></textarea>
    <div class="ecl-b"><button type="button" class="ecl-ou" title="Où va la note : clique pour changer"><em></em><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3-3 3 3M3 7.5l3 3 3-3"/></svg></button><span>Maj+Entrée : nouvelle ligne</span><button type="button" class="ecl-ok">Noter</button></div>`);
    zone = el.querySelector("textarea");
    choix = el.querySelector(".ecl-ou em");
    zone.value = notes.storage.get("brouillon", "");
    zone.addEventListener("input", () => { garder(); ajuster(); });
    zone.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      if (!e.shiftKey) { enregistrer(); return; }
      // la liste continue ; une ligne de liste vide la termine
      const debut = zone.value.lastIndexOf("\n", zone.selectionStart - 1) + 1, ligne = zone.value.slice(debut, zone.selectionStart), suite = debutDe(ligne);
      if (suite && ligne.trim() === suite.trim()) zone.setRangeText("", debut, zone.selectionEnd, "end");
      else zone.setRangeText("\n" + suite, zone.selectionStart, zone.selectionEnd, "end");
      garder();
      ajuster();
    });
    // un clic passe à la destination suivante ; le curseur reste dans le texte
    el.querySelector(".ecl-ou").addEventListener("click", () => {
      const l = Object.keys(LIEUX).filter((v) => v !== "jour" || journal());
      notes.settings.set("ou", l[(l.indexOf(destination()) + 1) % l.length]);
      choix.textContent = LIEUX[destination()];
      zone.focus();
    });
    el.querySelector(".ecl-ok").addEventListener("click", enregistrer);
  },
  onShow() {
    choix.textContent = LIEUX[destination()];
    ajuster();
    zone.selectionStart = zone.selectionEnd = zone.value.length;
  },
});
const garder = () => (zone.value ? notes.storage.set("brouillon", zone.value) : notes.storage.remove("brouillon"));
/** La fenêtre suit la hauteur du texte. */
function ajuster() {
  zone.style.flex = "none";
  zone.style.height = "0";
  const h = Math.min(PLUS_HAUT, Math.max(80, zone.scrollHeight + 4));
  zone.style.flex = zone.style.height = "";
  fenetre.resize(h + 50);
}

let suite = Promise.resolve();
/** Tout disparaît tout de suite ; la note s'écrit derrière. Le texte n'est oublié qu'une fois noté. */
function enregistrer() {
  const texte = zone.value, quand = new Date(), ou = destination();
  fenetre.hide();
  if (!texte.trim()) { zone.value = ""; garder(); return; }
  zone.value = "";
  notes.storage.set("brouillon", texte);
  suite = suite.then(() => ranger(texte, quand, ou)).catch((e) => {
    // note du jour verrouillée, projet absent… : jamais perdu
    if (ou !== "jour") throw e;
    return ranger(texte, quand, "eclair").then(() => notes.notify("Note éclair", `La note du jour n'est pas disponible : c'est dans « ${TITRE} ».`));
  }).then(garder, (e) => {
    zone.value = zone.value.trim() ? `${texte}\n${zone.value}` : texte;
    garder();
    notes.notify("Note éclair : pas enregistrée", `Ton texte est gardé dans la petite fenêtre. ${(e && e.message) || e}`);
  });
}

async function ouvrir() {
  if (fenetre.visible) { fenetre.hide(); return; }
  if (!(await fenetre.show())) notes.toast("La petite fenêtre n'a pas pu s'ouvrir.", "error");
}

/* ================== raccourci, bouton, commandes ================== */
const bouton = notes.toolbar.add({ icon: "zap", tooltip: "Note éclair", onClick: ouvrir });
notes.hotkeys.bind("raccourci", ouvrir, { changed: (touches) => bouton.update({ tooltip: touches ? `Note éclair (${touches}, dans tout l'ordinateur)` : "Note éclair" }) });
notes.commands.register("ecrire", "Note éclair : écrire", ouvrir);
notes.commands.register("voir", "Note éclair : voir mes notes éclair", () => {
  const n = noteEclair();
  if (n) return notes.notes.open(n.id);
  notes.toast("Tu n'as pas encore de note éclair.", "info");
});
