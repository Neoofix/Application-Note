// Thèmes — extension officielle de Notes (par Neoofix).
// Change les couleurs de Notes : un thème pour le mode sombre, un autre pour le mode clair.
// Le bouton soleil / lune de Notes passe toujours de l'un à l'autre.
// Exemple d'utilisation de l'API : notes.themes (register, apply, reset), réglages « choice »,
// liste avec aperçu en direct (notes.ui.pick + preview) et commandes avec raccourci.
// Tout est défait quand l'extension est désactivée : les couleurs d'origine de Notes reviennent.

if (!notes.themes) throw new Error("Cette extension demande une version plus récente de Notes (1.5.3 ou plus).");

/* Chaque thème ne change QUE les variables de couleur de Notes (pas d'image ni de fond
   posé sur les éléments) : les autres extensions, comme la fenêtre transparente, suivent.
   Contrastes vérifiés : texte et coloration du code au moins 4,5:1 sur leur fond. */
const ombreSombre = "0 12px 32px rgba(0, 0, 0, .5), 0 2px 6px rgba(0, 0, 0, .32)";
const THEMES = [
  /* ---------------- sombres ---------------- */
  {
    id: "nuit-bleue", name: "Nuit bleue", dark: true, description: "Bleu nuit profond, accent bleu ciel",
    vars: {
      "--bg": "#0f1420", "--side": "#131a29", "--surface": "#172031", "--surface-2": "#1e2a3f", "--surface-3": "#26344c",
      "--line": "rgba(160, 190, 255, .08)", "--line-2": "rgba(160, 190, 255, .15)",
      "--text": "#e6ecf7", "--muted": "#97a5bf", "--faint": "#66758f",
      "--accent": "#6ea8ff", "--accent-ink": "#06122a", "--accent-text": "#8bbaff",
      "--danger": "#ff7a85", "--danger-soft": "rgba(255, 122, 133, .13)", "--ok": "#5fd3a0",
      "--shadow": ombreSombre, "--tip-bg": "#e6ecf7", "--tip-ink": "#0f1420", "--code-bg": "#0c111b",
      "--t-kw": "#c3a6ff", "--t-str": "#9fe0b0", "--t-num": "#ffb88a", "--t-com": "#8290aa", "--t-fn": "#7cc4ff", "--t-type": "#ffd479",
      "--t-lit": "#ff9e7a", "--t-op": "#7fdbe6", "--t-punc": "#a3adc2", "--t-tag": "#ff8f9a", "--t-attr": "#ffd479", "--t-key": "#7cc4ff",
      "--t-meta": "#7fdbe6", "--t-var": "#ff8f9a", "--t-head": "#ffd479", "--t-bi": "#7fdbe6", "--t-err": "#ff7a85", "--t-warn": "#ffd166",
    },
  },
  {
    id: "foret", name: "Forêt", dark: true, description: "Vert sapin, accent vert tendre",
    vars: {
      "--bg": "#0f1612", "--side": "#131c17", "--surface": "#17221c", "--surface-2": "#1e2c24", "--surface-3": "#26372d",
      "--line": "rgba(190, 240, 200, .075)", "--line-2": "rgba(190, 240, 200, .14)",
      "--text": "#e4efe6", "--muted": "#96ab9c", "--faint": "#647a6a",
      "--accent": "#7bd389", "--accent-ink": "#0a1f10", "--accent-text": "#8fdd9b",
      "--danger": "#ff8571", "--danger-soft": "rgba(255, 133, 113, .13)", "--ok": "#a3d977",
      "--shadow": ombreSombre, "--tip-bg": "#e4efe6", "--tip-ink": "#0f1612", "--code-bg": "#0c120f",
      "--t-kw": "#e6b566", "--t-str": "#a8d98a", "--t-num": "#f0a070", "--t-com": "#7f9886", "--t-fn": "#8fd3c7", "--t-type": "#e9c46a",
      "--t-lit": "#f4a261", "--t-op": "#9fd8cf", "--t-punc": "#a5b5aa", "--t-tag": "#ff9b85", "--t-attr": "#e9c46a", "--t-key": "#8fd3c7",
      "--t-meta": "#9fd8cf", "--t-var": "#ff9b85", "--t-head": "#e9c46a", "--t-bi": "#9fd8cf", "--t-err": "#ff8571", "--t-warn": "#e9c46a",
    },
  },
  {
    id: "ocean", name: "Océan", dark: true, description: "Bleu-vert des profondeurs, accent turquoise",
    vars: {
      "--bg": "#0b1719", "--side": "#0e1d20", "--surface": "#112326", "--surface-2": "#172e32", "--surface-3": "#1f3a3f",
      "--line": "rgba(150, 230, 240, .08)", "--line-2": "rgba(150, 230, 240, .15)",
      "--text": "#e0f1f2", "--muted": "#93b4b8", "--faint": "#5f8185",
      "--accent": "#2ec4b6", "--accent-ink": "#00201d", "--accent-text": "#4fd6c8",
      "--danger": "#ff7b7b", "--danger-soft": "rgba(255, 123, 123, .13)", "--ok": "#6fdc9a",
      "--shadow": ombreSombre, "--tip-bg": "#e0f1f2", "--tip-ink": "#0b1719", "--code-bg": "#081315",
      "--t-kw": "#b39dff", "--t-str": "#a6e3a1", "--t-num": "#ffb38a", "--t-com": "#7ea0a4", "--t-fn": "#5fc9f8", "--t-type": "#ffd27a",
      "--t-lit": "#ff9f80", "--t-op": "#7ee0d6", "--t-punc": "#9fb8bb", "--t-tag": "#ff8fa3", "--t-attr": "#ffd27a", "--t-key": "#5fc9f8",
      "--t-meta": "#7ee0d6", "--t-var": "#ff8fa3", "--t-head": "#ffd27a", "--t-bi": "#7ee0d6", "--t-err": "#ff7b7b", "--t-warn": "#ffd27a",
    },
  },
  {
    id: "graphite", name: "Graphite", dark: true, description: "Gris anthracite neutre, accent orange",
    vars: {
      "--bg": "#18191b", "--side": "#1c1d20", "--surface": "#212225", "--surface-2": "#2a2b2f", "--surface-3": "#333439",
      "--line": "rgba(255, 255, 255, .07)", "--line-2": "rgba(255, 255, 255, .12)",
      "--text": "#e8e8e6", "--muted": "#a09f9c", "--faint": "#6e6e6c",
      "--accent": "#ff9f43", "--accent-ink": "#2a1500", "--accent-text": "#ffad5c",
      "--danger": "#ff6b6b", "--danger-soft": "rgba(255, 107, 107, .12)", "--ok": "#6ccf8e",
      "--shadow": ombreSombre, "--tip-bg": "#e8e8e6", "--tip-ink": "#18191b", "--code-bg": "#141517",
      "--t-kw": "#f29e6d", "--t-str": "#b5cea8", "--t-num": "#d7ba7d", "--t-com": "#8a8a87", "--t-fn": "#8cc0e8", "--t-type": "#e5c07b",
      "--t-lit": "#e5a07b", "--t-op": "#a9c7d8", "--t-punc": "#a8a8a5", "--t-tag": "#f08d8d", "--t-attr": "#e5c07b", "--t-key": "#8cc0e8",
      "--t-meta": "#a9c7d8", "--t-var": "#f08d8d", "--t-head": "#e5c07b", "--t-bi": "#a9c7d8", "--t-err": "#ff6b6b", "--t-warn": "#ffbf5a",
    },
  },
  {
    id: "prune", name: "Prune", dark: true, description: "Violet aubergine, accent mauve",
    vars: {
      "--bg": "#17121c", "--side": "#1c1622", "--surface": "#211a28", "--surface-2": "#2a2133", "--surface-3": "#342a3f",
      "--line": "rgba(230, 200, 255, .075)", "--line-2": "rgba(230, 200, 255, .14)",
      "--text": "#efe6f5", "--muted": "#a99ab6", "--faint": "#756686",
      "--accent": "#d48cff", "--accent-ink": "#22002f", "--accent-text": "#dea3ff",
      "--danger": "#ff7a8a", "--danger-soft": "rgba(255, 122, 138, .13)", "--ok": "#7ed6a8",
      "--shadow": ombreSombre, "--tip-bg": "#efe6f5", "--tip-ink": "#17121c", "--code-bg": "#130f18",
      "--t-kw": "#ff8fc8", "--t-str": "#b7e4a0", "--t-num": "#ffb57d", "--t-com": "#8f81a0", "--t-fn": "#9cc4ff", "--t-type": "#ffd580",
      "--t-lit": "#ff9e8a", "--t-op": "#93e0e8", "--t-punc": "#b0a3bd", "--t-tag": "#ff8fab", "--t-attr": "#ffd580", "--t-key": "#9cc4ff",
      "--t-meta": "#93e0e8", "--t-var": "#ff8fab", "--t-head": "#ffd580", "--t-bi": "#93e0e8", "--t-err": "#ff7a8a", "--t-warn": "#ffd580",
    },
  },
  {
    id: "contraste-sombre", name: "Contraste élevé", dark: true, description: "Noir et blanc francs, accent jaune vif : le plus lisible",
    vars: {
      "--bg": "#000000", "--side": "#050505", "--surface": "#0a0a0a", "--surface-2": "#1a1a1a", "--surface-3": "#2a2a2a",
      "--line": "rgba(255, 255, 255, .3)", "--line-2": "rgba(255, 255, 255, .55)",
      "--text": "#ffffff", "--muted": "#d0d0d0", "--faint": "#a8a8a8",
      "--accent": "#ffe600", "--accent-ink": "#000000", "--accent-text": "#ffe600",
      "--accent-soft": "color-mix(in srgb, var(--accent) 22%, transparent)", "--sel": "color-mix(in srgb, var(--accent) 40%, transparent)",
      "--danger": "#ff6b6b", "--danger-soft": "rgba(255, 107, 107, .2)", "--ok": "#3dff8b",
      "--shadow": "0 0 0 1px rgba(255, 255, 255, .5), 0 12px 32px rgba(0, 0, 0, .6)", "--tip-bg": "#ffffff", "--tip-ink": "#000000", "--code-bg": "#000000",
      "--t-kw": "#ff9eff", "--t-str": "#7dff9e", "--t-num": "#ffc27a", "--t-com": "#c0c0c0", "--t-fn": "#7dd3ff", "--t-type": "#ffe600",
      "--t-lit": "#ffb07a", "--t-op": "#8ff0ff", "--t-punc": "#e0e0e0", "--t-tag": "#ff8f8f", "--t-attr": "#ffe600", "--t-key": "#7dd3ff",
      "--t-meta": "#8ff0ff", "--t-var": "#ff8f8f", "--t-head": "#ffe600", "--t-bi": "#8ff0ff", "--t-err": "#ff6b6b", "--t-warn": "#ffe600",
    },
  },
  /* ---------------- clairs ---------------- */
  {
    id: "sepia", name: "Sépia", dark: false, description: "Vieux papier, encre brune, doux pour les yeux",
    vars: {
      "--bg": "#f1e7d0", "--side": "#e9dcc0", "--surface": "#f8f0dc", "--surface-2": "#eee2c6", "--surface-3": "#e3d4b3",
      "--line": "rgba(90, 60, 20, .12)", "--line-2": "rgba(90, 60, 20, .22)",
      "--text": "#3b2c1a", "--muted": "#6b573d", "--faint": "#8f7a5c",
      "--accent": "#a85a16", "--accent-ink": "#ffffff", "--accent-text": "#8a4710",
      "--danger": "#b3261e", "--danger-soft": "rgba(179, 38, 30, .1)", "--ok": "#356b2a",
      "--shadow": "0 12px 32px rgba(90, 60, 20, .16), 0 2px 6px rgba(90, 60, 20, .1)", "--tip-bg": "#3b2c1a", "--tip-ink": "#f8f0dc", "--code-bg": "#f5ecd6",
      "--t-kw": "#9c2f6b", "--t-str": "#4a7319", "--t-num": "#9c4600", "--t-com": "#756148", "--t-fn": "#1f5f8b", "--t-type": "#805300",
      "--t-lit": "#a8380b", "--t-op": "#1c6666", "--t-punc": "#5e5040", "--t-tag": "#a3301b", "--t-attr": "#805300", "--t-key": "#1f5f8b",
      "--t-meta": "#1c6666", "--t-var": "#a3301b", "--t-head": "#805300", "--t-bi": "#1c6666", "--t-err": "#b3261e", "--t-warn": "#805300",
    },
  },
  {
    id: "creme", name: "Crème", dark: false, description: "Ivoire lumineux, accent vert sauge",
    vars: {
      "--bg": "#faf6ee", "--side": "#f3ece0", "--surface": "#fffdf8", "--surface-2": "#f5efe4", "--surface-3": "#ebe3d5",
      "--line": "rgba(80, 60, 30, .09)", "--line-2": "rgba(80, 60, 30, .17)",
      "--text": "#2a2520", "--muted": "#6a6258", "--faint": "#857b6e",
      "--accent": "#447a40", "--accent-ink": "#ffffff", "--accent-text": "#3b6e37",
      "--danger": "#c0392b", "--danger-soft": "rgba(192, 57, 43, .1)", "--ok": "#2e7d4f",
      "--shadow": "0 12px 32px rgba(80, 60, 30, .13), 0 2px 6px rgba(80, 60, 30, .08)", "--tip-bg": "#2a2520", "--tip-ink": "#fffdf8", "--code-bg": "#fdf9f1",
      "--t-kw": "#8a3fa0", "--t-str": "#3a7531", "--t-num": "#a34e06", "--t-com": "#78705f", "--t-fn": "#2b5fb3", "--t-type": "#8a5a00",
      "--t-lit": "#b24010", "--t-op": "#11707f", "--t-punc": "#655e55", "--t-tag": "#b53a2e", "--t-attr": "#8a5a00", "--t-key": "#2b5fb3",
      "--t-meta": "#11707f", "--t-var": "#b53a2e", "--t-head": "#8a5a00", "--t-bi": "#11707f", "--t-err": "#c0392b", "--t-warn": "#8a5a00",
    },
  },
  {
    id: "rose-poudre", name: "Rose poudré", dark: false, description: "Rose pâle et doux, accent framboise",
    vars: {
      "--bg": "#f8eef0", "--side": "#f2e3e7", "--surface": "#fffafb", "--surface-2": "#f5e8eb", "--surface-3": "#ecdbe0",
      "--line": "rgba(110, 40, 60, .09)", "--line-2": "rgba(110, 40, 60, .17)",
      "--text": "#3a2228", "--muted": "#76585f", "--faint": "#8c737d",
      "--accent": "#c2456e", "--accent-ink": "#ffffff", "--accent-text": "#a3345a",
      "--danger": "#c0392b", "--danger-soft": "rgba(192, 57, 43, .1)", "--ok": "#26744b",
      "--shadow": "0 12px 32px rgba(110, 40, 60, .13), 0 2px 6px rgba(110, 40, 60, .08)", "--tip-bg": "#3a2228", "--tip-ink": "#fffafb", "--code-bg": "#fdf6f8",
      "--t-kw": "#9234a6", "--t-str": "#3b7536", "--t-num": "#a64e00", "--t-com": "#836a71", "--t-fn": "#2d5fb8", "--t-type": "#8a5b00",
      "--t-lit": "#b33f17", "--t-op": "#0f6f7d", "--t-punc": "#6b5a5f", "--t-tag": "#b0303c", "--t-attr": "#8a5b00", "--t-key": "#2d5fb8",
      "--t-meta": "#0f6f7d", "--t-var": "#b0303c", "--t-head": "#8a5b00", "--t-bi": "#0f6f7d", "--t-err": "#c0392b", "--t-warn": "#8a5b00",
    },
  },
  {
    id: "brume", name: "Brume", dark: false, description: "Gris-bleu clair du matin, accent bleu",
    vars: {
      "--bg": "#eef2f6", "--side": "#e4eaf0", "--surface": "#fbfcfe", "--surface-2": "#e9eef4", "--surface-3": "#dde4ec",
      "--line": "rgba(30, 50, 80, .09)", "--line-2": "rgba(30, 50, 80, .16)",
      "--text": "#1c2733", "--muted": "#566373", "--faint": "#737e8b",
      "--accent": "#2f6fca", "--accent-ink": "#ffffff", "--accent-text": "#245daf",
      "--danger": "#c8372d", "--danger-soft": "rgba(200, 55, 45, .1)", "--ok": "#1c714b",
      "--shadow": "0 12px 32px rgba(30, 50, 80, .13), 0 2px 6px rgba(30, 50, 80, .08)", "--tip-bg": "#1c2733", "--tip-ink": "#fbfcfe", "--code-bg": "#f7f9fc",
      "--t-kw": "#8b3fc2", "--t-str": "#2b7637", "--t-num": "#a64f00", "--t-com": "#687483", "--t-fn": "#1f62c4", "--t-type": "#8a5a08",
      "--t-lit": "#b34512", "--t-op": "#0d6f82", "--t-punc": "#56616d", "--t-tag": "#b53838", "--t-attr": "#8a5a08", "--t-key": "#1f62c4",
      "--t-meta": "#0d6f82", "--t-var": "#b53838", "--t-head": "#8a5a08", "--t-bi": "#0d6f82", "--t-err": "#c8372d", "--t-warn": "#8a5a08",
    },
  },
  {
    id: "contraste-clair", name: "Contraste élevé clair", dark: false, description: "Blanc pur et noir, accent bleu franc : le plus lisible en clair",
    vars: {
      "--bg": "#ffffff", "--side": "#f2f2f2", "--surface": "#ffffff", "--surface-2": "#ebebeb", "--surface-3": "#dcdcdc",
      "--line": "rgba(0, 0, 0, .35)", "--line-2": "rgba(0, 0, 0, .6)",
      "--text": "#000000", "--muted": "#333333", "--faint": "#5c5c5c",
      "--accent": "#0047b3", "--accent-ink": "#ffffff", "--accent-text": "#0047b3",
      "--accent-soft": "color-mix(in srgb, var(--accent) 18%, transparent)", "--sel": "color-mix(in srgb, var(--accent) 30%, transparent)",
      "--danger": "#b00000", "--danger-soft": "rgba(176, 0, 0, .12)", "--ok": "#006b2e",
      "--shadow": "0 0 0 1px rgba(0, 0, 0, .6), 0 12px 32px rgba(0, 0, 0, .18)", "--tip-bg": "#000000", "--tip-ink": "#ffffff", "--code-bg": "#ffffff",
      "--t-kw": "#7a00a8", "--t-str": "#006b1a", "--t-num": "#8a3c00", "--t-com": "#4d4d4d", "--t-fn": "#0040a8", "--t-type": "#6b4b00",
      "--t-lit": "#9c2b00", "--t-op": "#005c66", "--t-punc": "#262626", "--t-tag": "#a3001b", "--t-attr": "#6b4b00", "--t-key": "#0040a8",
      "--t-meta": "#005c66", "--t-var": "#a3001b", "--t-head": "#6b4b00", "--t-bi": "#005c66", "--t-err": "#b00000", "--t-warn": "#6b4b00",
    },
  },
];

for (const t of THEMES) notes.themes.register(t);

/* ---------- réglages : un thème pour le mode sombre, un pour le mode clair ---------- */
// « notes » = les couleurs d'origine de Notes
const reglage = (dark) => (dark ? "sombre" : "clair");
const mode = (dark) => (dark ? "dark" : "light");
const connu = (id, dark) => THEMES.some((t) => t.id === id && t.dark === dark);
const nomDe = (id, dark) => (THEMES.find((t) => t.id === id) || { name: `Thème de Notes (${dark ? "sombre" : "clair"})` }).name;

/** Applique le thème choisi pour un mode. changerDeMode : Notes passe dans ce mode pour le montrer. */
function appliquer(dark, changerDeMode) {
  const id = notes.settings.get(reglage(dark));
  if (connu(id, dark)) notes.themes.apply(id, { switchMode: changerDeMode });
  else {
    notes.themes.reset(mode(dark));
    if (changerDeMode) notes.themes.setDark(dark);
  }
}

// au démarrage : les deux thèmes, sans changer de mode (la fenêtre s'ouvre déjà avec les bonnes couleurs)
appliquer(true, false);
appliquer(false, false);

/* Réglage changé dans Paramètres › Extensions : on montre tout de suite le thème choisi.
   Les changements faits par l'extension elle-même (liste, thème suivant) sont ignorés ici. */
const attendus = new Set();
function ecrire(key, valeur) {
  if (notes.settings.get(key) === valeur) return;
  attendus.add(key);
  notes.settings.set(key, valeur);
}
notes.settings.onChange((key) => {
  if (attendus.delete(key)) return;
  if (key === "sombre") appliquer(true, true);
  else if (key === "clair") appliquer(false, true);
});

/* ---------- choisir dans une liste, avec aperçu en direct ---------- */
async function choisir() {
  const avant = notes.themes.isDark();
  const entree = (dark, id, label, description) => ({ label, description: `${dark ? "Sombre" : "Clair"} · ${description}`, value: { dark, id } });
  const items = [];
  for (const dark of [true, false]) {
    items.push(entree(dark, "notes", `Thème de Notes (${dark ? "sombre" : "clair"})`, "couleurs d'origine"));
    for (const t of THEMES.filter((x) => x.dark === dark)) items.push(entree(dark, t.id, t.name, t.description));
  }
  const actuel = items.find((it) => it.value.dark === avant && it.value.id === notes.settings.get(reglage(avant)));
  const montrer = (v) => {
    if (!v) return;
    if (v.id === "notes") { notes.themes.reset(mode(v.dark)); notes.themes.setDark(v.dark); }
    else notes.themes.apply(v.id);
  };
  const choix = await notes.ui.pick(items, {
    placeholder: "Choisir un thème… (↑ ↓ pour l'essayer)",
    value: actuel ? actuel.value : undefined,
    preview: montrer,
  });
  if (!choix) {
    // annulé : tout redevient comme avant
    appliquer(true, false);
    appliquer(false, false);
    notes.themes.setDark(avant);
    return;
  }
  ecrire(reglage(choix.dark), choix.id);
  appliquer(choix.dark, true);
  notes.toast(`Thème « ${nomDe(choix.id, choix.dark)} »`, "ok");
}

/** Thème suivant, parmi ceux du mode actuel (sombre ou clair). */
function suivant() {
  const dark = notes.themes.isDark();
  const ids = ["notes", ...THEMES.filter((t) => t.dark === dark).map((t) => t.id)];
  const i = ids.indexOf(notes.settings.get(reglage(dark)));
  const id = ids[(i + 1) % ids.length];
  ecrire(reglage(dark), id);
  appliquer(dark, false);
  notes.toast(`Thème « ${nomDe(id, dark)} »`, "info");
}

notes.commands.register("choisir", "Thèmes : choisir…", choisir, { key: "Ctrl+Alt+H" });
notes.commands.register("suivant", "Thèmes : thème suivant", suivant);
notes.commands.register("origine", "Thèmes : revenir aux couleurs de Notes", () => {
  ecrire("sombre", "notes");
  ecrire("clair", "notes");
  notes.themes.reset();
  notes.toast("Couleurs d'origine de Notes", "info");
});
