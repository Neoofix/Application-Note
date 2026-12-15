// Pomodoro — extension officielle de Notes (par Neoofix).
// Un minuteur dans la barre du haut : travail, pause courte, et pause longue tous les N pomodoros.
// Exemple d'utilisation de l'API : barre d'état, réglages, stockage, commandes avec raccourci,
// minuteries (arrêtées toutes seules quand l'extension est désactivée) et fonction deactivate.

const PHASES = {
  travail: { nom: "Travail", reglage: "travail" },
  pause: { nom: "Pause", reglage: "pause" },
  longue: { nom: "Pause longue", reglage: "longuePause" },
};

/* État gardé d'un lancement de Notes à l'autre :
   fin = heure de fin (minuteur en marche), reste = millisecondes restantes (en pause), sinon arrêté. */
let etat = notes.storage.get("etat", null) || { phase: "travail", fin: null, reste: null, serie: 0 };
if (!PHASES[etat.phase]) etat = { phase: "travail", fin: null, reste: null, serie: 0 };
let tic = null;

const duree = (phase) => notes.settings.get(PHASES[phase].reglage) * 60000;
const enMarche = () => !!etat.fin;
const enPause = () => !etat.fin && etat.reste != null;
const restant = () => (etat.fin ? Math.max(0, etat.fin - Date.now()) : etat.reste != null ? etat.reste : duree(etat.phase));
const sauver = () => notes.storage.set("etat", etat);

function horloge(ms) {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(2, "0"), ss = String(sec).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/* ---------- bilan du jour ---------- */
function aujourdhui() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function bilan() {
  const b = notes.storage.get("jour", null);
  return b && b.date === aujourdhui() ? b : { date: aujourdhui(), faits: 0, minutes: 0 };
}
function compterPomodoro() {
  const b = bilan();
  b.faits += 1;
  b.minutes += notes.settings.get("travail");
  notes.storage.set("jour", b);
  const obj = notes.settings.get("objectif");
  if (obj && b.faits === obj) notes.toast(`Objectif du jour atteint : ${obj} pomodoros. Bravo !`, "ok");
}

/* ---------- affichage ---------- */
const item = notes.statusBar.add({ icon: "timer", priority: 10, onClick: basculer });

function dessiner() {
  const ph = PHASES[etat.phase];
  const cycles = notes.settings.get("cycles");
  const b = bilan();
  const obj = notes.settings.get("objectif");
  const temps = horloge(restant());
  const lignes = [
    etat.phase === "travail" ? `Travail : pomodoro ${(etat.serie % cycles) + 1} sur ${cycles}` : ph.nom,
    `Aujourd'hui : ${b.faits} pomodoro${b.faits > 1 ? "s" : ""}${obj ? ` sur ${obj}` : ""}`,
    enMarche() ? "Clic : mettre en pause (Ctrl+Alt+P)" : enPause() ? "En pause · clic : reprendre" : `Clic : démarrer (${notes.settings.get(ph.reglage)} min)`,
  ];
  item.update({
    icon: enPause() ? "pause" : etat.phase === "travail" ? "timer" : "coffee",
    text: `${etat.phase === "travail" ? "" : ph.nom + " · "}${temps}`,
    tooltip: lignes.join("\n"),
    active: enMarche(),
  });
}

/* ---------- minuteur ---------- */
function boucle() {
  clearInterval(tic);
  tic = setInterval(() => {
    if (etat.fin && Date.now() >= etat.fin) terminer();
    else dessiner();
  }, 1000);
}

function demarrer() {
  etat.fin = Date.now() + restant();
  etat.reste = null;
  sauver();
  boucle();
  dessiner();
}

function mettreEnPause() {
  etat.reste = restant();
  etat.fin = null;
  clearInterval(tic);
  sauver();
  dessiner();
}

function basculer() {
  if (enMarche()) mettreEnPause();
  else demarrer();
}

/** Passe à la phase suivante ; `fini` : la phase est allée jusqu'au bout. */
function suivante(fini) {
  if (etat.phase === "travail") {
    if (fini) compterPomodoro();
    etat.serie += 1;
    etat.phase = etat.serie % notes.settings.get("cycles") === 0 ? "longue" : "pause";
  } else etat.phase = "travail";
  etat.fin = null;
  etat.reste = null;
  clearInterval(tic);
  sauver();
}

function terminer() {
  const avant = etat.phase;
  suivante(true);
  sonner();
  const ph = PHASES[etat.phase];
  notes.toast(avant === "travail"
    ? `Pomodoro terminé ! ${ph.nom} de ${notes.settings.get(ph.reglage)} minutes.`
    : "Pause terminée : on s'y remet !", "ok");
  if (notes.settings.get("enchainer")) demarrer();
  else dessiner();
}

function arreter() {
  etat = { phase: "travail", fin: null, reste: null, serie: 0 };
  clearInterval(tic);
  sauver();
  dessiner();
}

/* ---------- son (fabriqué par le navigateur, sans fichier) ---------- */
function sonner() {
  const type = notes.settings.get("son");
  if (type === "aucun" || typeof AudioContext === "undefined") return;
  try {
    const ctx = new AudioContext();
    const cloche = type === "cloche";
    const notesHz = cloche ? [[784, 0], [1046, 0.22], [1318, 0.44]] : [[988, 0], [988, 0.28], [988, 0.56]];
    for (const [hz, t] of notesHz) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      const t0 = ctx.currentTime + t, long = cloche ? 1.4 : 0.16;
      osc.type = cloche ? "sine" : "square";
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(cloche ? 0.3 : 0.06, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + long);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + long + 0.05);
    }
    setTimeout(() => ctx.close(), 2500);
  } catch {
    // pas de carte son : tant pis
  }
}

/* ---------- commandes ---------- */
notes.commands.register("basculer", "Pomodoro : démarrer / mettre en pause", basculer, { key: "Ctrl+Alt+P" });
notes.commands.register("suivante", "Pomodoro : passer à la suite", () => {
  suivante(false);
  dessiner();
  notes.toast(`${PHASES[etat.phase].nom} : prêt.`, "info");
});
notes.commands.register("arreter", "Pomodoro : arrêter et remettre à zéro", arreter);
notes.commands.register("bilan", "Pomodoro : bilan du jour", () => {
  const b = bilan();
  const obj = notes.settings.get("objectif");
  return notes.ui.alert(
    `Pomodoros terminés aujourd'hui : ${b.faits}${obj ? ` (objectif : ${obj})` : ""}\n` +
    `Temps de travail : ${Math.floor(b.minutes / 60) ? `${Math.floor(b.minutes / 60)} h ` : ""}${b.minutes % 60} min`,
    { title: "Pomodoro : bilan du jour" },
  );
});

// les réglages changent : on redessine (et la durée d'un minuteur arrêté suit le nouveau réglage)
notes.settings.onChange(() => dessiner());

/* ---------- au démarrage ---------- */
if (etat.fin && etat.fin <= Date.now()) {
  // la séance s'est terminée pendant que Notes était fermée
  suivante(true);
} else if (etat.fin) boucle();
dessiner();

/** Appelée quand l'extension est désactivée : on garde l'état pour la prochaine fois. */
function deactivate() {
  sauver();
}
