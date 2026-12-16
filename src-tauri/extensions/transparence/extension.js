// Fenêtre transparente — extension officielle de Notes (par Neoofix).
// Rend la fenêtre de Notes translucide : on voit le bureau derrière, avec, sous Windows,
// un effet Mica, Acrylique ou Flou. Tous les fonds de l'appli deviennent transparents : le texte reste net,
// et les couleurs restent celles du thème choisi (ça marche avec tous les thèmes).
// Exemple d'utilisation de l'API : notes.window, réglages, stockage, commandes avec raccourcis.

// Valeurs du réglage « opacite », de la plus opaque à la plus transparente (comme dans manifest.json).
const NIVEAUX = ["95", "90", "85", "80", "75", "70", "60", "50", "40"];
const EFFETS = { mica: "Mica", acrylic: "Acrylique", blur: "Flou", none: "Aucun" };

let active = notes.storage.get("active", true);
let premierPlan = notes.window.focused();
// un message d'erreur par effet, pas à chaque changement de fenêtre
let effetEnPanne = null;

function appliquer() {
  if (!active) {
    notes.window.reset();
    return;
  }
  // « Seulement quand Notes n'est pas au premier plan » : opaque pendant qu'on écrit
  const transparente = !(notes.settings.get("arrierePlan") && premierPlan);
  notes.window.setOpacity(transparente ? Number(notes.settings.get("opacite")) / 100 : 1);
  // l'effet reste en place derrière (invisible quand la fenêtre est opaque) : rien ne clignote
  const effet = notes.window.effectsSupported ? notes.settings.get("effet") : "none";
  if (effet === notes.window.getEffect()) return;
  notes.window.setEffect(effet).then(
    () => { effetEnPanne = null; },
    (e) => {
      if (effetEnPanne === effet) return;
      effetEnPanne = effet;
      notes.toast(`${e.message} Choisis un autre effet dans les réglages de « Fenêtre transparente ».`, "error");
    },
  );
}

/* Petit indicateur en haut (à côté de l'état d'enregistrement), affiché deux secondes
   après un changement, plutôt qu'un message à chaque appui sur le raccourci. */
const indicateur = notes.statusBar.add({ icon: "sliders", priority: 5, onClick: () => choisirEffet() });
indicateur.hide();
let cacher = null;
function montrer(texte) {
  indicateur.update({ text: texte, tooltip: "Fenêtre transparente\nClic : choisir l'effet de fond", hidden: false });
  clearTimeout(cacher);
  cacher = setTimeout(() => indicateur.hide(), 2200);
}

function basculer() {
  active = !active;
  notes.storage.set("active", active);
  appliquer();
  notes.toast(active ? `Fenêtre transparente : activée (opacité ${notes.settings.get("opacite")} %).` : "Fenêtre transparente : désactivée.", "info");
}

/** sens = +1 : plus transparente ; -1 : plus opaque. */
function changer(sens) {
  const i = NIVEAUX.indexOf(notes.settings.get("opacite"));
  const j = Math.min(NIVEAUX.length - 1, Math.max(0, (i < 0 ? NIVEAUX.indexOf("60") : i) + sens));
  if (!active) {
    active = true;
    notes.storage.set("active", true);
  }
  if (j === i) {
    montrer(sens > 0 ? `${NIVEAUX[j]} % (le plus transparent)` : `${NIVEAUX[j]} % (le plus opaque)`);
    appliquer();
    return;
  }
  notes.settings.set("opacite", NIVEAUX[j]); // le réglage changé appelle appliquer()
  montrer(`Opacité ${NIVEAUX[j]} %`);
}

async function choisirEffet() {
  if (!notes.window.effectsSupported) {
    notes.toast("Les effets Mica, Acrylique et Flou n'existent que sous Windows.", "info");
    return;
  }
  const actuel = notes.settings.get("effet");
  const choix = await notes.ui.pick(
    [
      { label: "Mica", description: "Windows 11 : le fond d'écran, très flouté", value: "mica" },
      { label: "Acrylique", description: "Verre dépoli (Windows 10 et 11)", value: "acrylic" },
      { label: "Flou", description: "Simple flou (Windows 10 et 11)", value: "blur" },
      { label: "Aucun", description: "On voit le bureau tel quel", value: "none" },
    ].map((o) => (o.value === actuel ? { ...o, description: `${o.description} · actuel` } : o)),
    { placeholder: "Effet derrière la fenêtre…" },
  );
  if (!choix) return;
  if (!active) {
    active = true;
    notes.storage.set("active", true);
  }
  if (choix === actuel) appliquer();
  else notes.settings.set("effet", choix);
  notes.toast(`Effet de fond : ${EFFETS[choix]}`, "info");
}

notes.commands.register("basculer", "Fenêtre transparente : activer / désactiver", basculer, { key: "Ctrl+Alt+T" });
notes.commands.register("plus", "Fenêtre transparente : plus transparente", () => changer(+1), { key: "Ctrl+Alt+PageDown" });
notes.commands.register("moins", "Fenêtre transparente : plus opaque", () => changer(-1), { key: "Ctrl+Alt+PageUp" });
notes.commands.register("effet", "Fenêtre transparente : choisir l'effet de fond…", choisirEffet);

notes.settings.onChange((id) => {
  if (id === "effet") effetEnPanne = null;
  appliquer();
});
notes.window.onFocusChange((auPremierPlan) => {
  premierPlan = auPremierPlan;
  if (notes.settings.get("arrierePlan")) appliquer();
});

appliquer();

// À la désactivation, Notes remet tout seul la fenêtre opaque et sans effet.
