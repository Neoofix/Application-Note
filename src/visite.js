"use strict";

/* ================== Découvrir Notes : visite rapide et tutoriel interactif ==================
   Au tout premier lancement et à la première ouverture d'une nouvelle version (`boot.tour` :
   "first" / "update", après le message de bienvenue), `startDiscovery` propose le tutoriel
   interactif ou la visite rapide (après une mise à jour : avec les nouveautés, `NOUVEAUTES`).
   À la demande : Paramètres › Général (« Découvrir Notes ») et À propos, menu « … », F1.

   Visite rapide (`startTour`, `TOUR_STEPS`) : chaque étape éclaire une partie de l'appli (un « trou »
   dans un voile sombre) et affiche une bulle à côté ; rien n'est modifié. Une étape dont l'élément
   n'est pas visible passe à son élément de secours, sinon s'affiche au centre.
   Tutoriel interactif (`startTutorial`, `TUTO_STEPS`) : il ouvre lui-même les pages (onglet Projets,
   graphe, Cloud et NAS, Paramètres…) et attend une action de l'utilisateur (`wait`) : créer le projet
   de démo « Démo Notes » (`DEMO_FILES`, dans Documents › Projets Notes), ouvrir une note, suivre un
   lien, écrire, mettre en gras, créer une note… Pendant une étape `interact`, on peut cliquer et
   taper dans la zone éclairée (et `allow`), pas ailleurs. Chaque étape peut être passée.
   Clavier : → / Entrée = suivant, ← = précédent, Échap = quitter (dans la bulle pour le tutoriel). */

/** Nouveautés annoncées après une mise à jour (à tenir à jour à chaque version). */
const NOUVEAUTES = "Range Notes comme tu veux : prends la barre latérale, la barre du haut, la barre d'outils, la console ou le panneau par sa poignée et pose-la à gauche, à droite, en haut, en bas ou contre une autre (elles s'empilent toutes seules) ; lâchée ailleurs, elle part dans sa propre fenêtre, que tu peux reprendre et remettre. Un bac à sable sur la page d'accueil : sable, eau, neige, glace, métal, lave, feu, plantes, poudre à canon… chaque matière réagit avec les autres ; à couper dans Paramètres › Apparence. L'extension « Bac à sable + » y ajoute du vent, de la pluie, la foudre, des outils et 11 matières (Paramètres › Extensions). Git dans tes projets : enregistre des versions, reviens en arrière et envoie sur GitHub (Ctrl+Alt+G). Cinq nouveautés dans Paramètres › Extensions : « Côte à côte » (deux notes, ou une note et un PDF), « Téléphone » (photos et notes entre l'ordinateur et ton iPhone ou ton Android, avec un QR code), « Fiches de révision » (écris « question :: réponse » dans tes notes), « Devoirs et emploi du temps » (avec un rappel la veille), et « Moyennes », qui accepte maintenant plusieurs écoles et peut lire un bulletin en photo avec Claude (facultatif).";

const TOUR_STEPS = [
  {
    title: "Bienvenue dans Notes !",
    text: "Une visite rapide pour découvrir l'application (moins d'une minute). Tu pourras la revoir quand tu veux avec la touche F1.",
  },
  {
    target: ["#btnNew"],
    title: "Créer une note",
    text: "Le bouton + (ou Ctrl+N) crée une note. Tu choisis son type : texte, Markdown, code (Python, C++, Java…), Word, Excel, et plus encore avec les extensions.",
  },
  {
    target: ["#sideTabs"],
    title: "Notes et projets",
    text: "« Notes » regroupe tes notes. « Projets » ouvre un dossier entier, même sur OneDrive, Google Drive ou un NAS (Synology, UGREEN…) : notes reliées entre elles, sous-dossiers, ou projet de programmation. Des modèles tout prêts t'aident à démarrer.",
  },
  {
    target: ["#search"],
    title: "Rechercher",
    text: "Tape quelques lettres pour retrouver une note par son titre ou son contenu. Ctrl+E cherche partout : notes, fichiers du projet, commandes et réglages.",
  },
  {
    target: ["#toolbar"],
    title: "Mettre en forme",
    text: "Titres, gras, italique, souligné, couleurs, tailles, polices, listes, liens, tableaux… Le bouton M↓ passe la note en Markdown.",
  },
  {
    target: ["#sheet", "#empty"],
    title: "Écrire",
    text: "Écris ici, tout est gardé automatiquement dans Notes. Tape [[ pour relier une autre note, et Ctrl+F pour chercher dans la note.",
  },
  {
    target: ["#btnSave"],
    title: "Enregistrer en fichier",
    text: "« Enregistrer » (Ctrl+S) te demande où créer le fichier et sous quel nom. Aucun fichier n'est créé avant ce clic ; ensuite, chaque modification y est enregistrée toute seule.",
  },
  {
    target: ["#btnConfirm"],
    title: "Moins de messages",
    text: "La cloche coupe les demandes de confirmation et les petits messages, pour travailler au calme.",
  },
  {
    target: ["#btnTheme"],
    title: "Clair ou sombre",
    text: "Passe du mode sombre au mode clair en un clic.",
  },
  {
    target: ["#btnSettings"],
    title: "Paramètres et extensions",
    text: "Ctrl+, ouvre les Paramètres : apparence, dossier d'enregistrement, Cloud et NAS, programmation, mises à jour… Tu peux aussi y changer la disposition, devenir bêta-testeur, importer tes notes (Obsidian, Notion, Evernote…) ou signaler un bug. L'onglet Extensions ajoute des thèmes, Claude, les diagrammes draw.io et Excalidraw, et d'autres.",
  },
  {
    title: "C'est parti !",
    text: "Deux astuces pour finir : Ctrl+Maj+P ouvre la palette de toutes les commandes, et F1 montre tous les raccourcis clavier. Le tutoriel interactif t'attend dans Paramètres › Général. Bonne écriture !",
    last: true,
  },
];


/* ---------- Tutoriel interactif ---------- */

/** Projet de démo créé par le tutoriel (notes Markdown en CRLF, liens [[…]] entre elles). */
const DEMO_FILES = {
  "Bienvenue.md": [
    "# Bienvenue dans ta démo",
    "",
    "Ce projet sert à essayer Notes sans rien abîmer : modifie, supprime, recommence.",
    "",
    "- Chaque note est un fichier **Markdown** rangé dans un dossier.",
    "- Les mots entre crochets comme [[Idées]] relient les notes entre elles.",
    "- Le graphe (en haut de l'arbre) montre tous les liens.",
    "",
    "Prochaine étape : ouvre [[Idées]] avec Ctrl + clic.",
    "",
  ],
  "Idées.md": [
    "# Idées",
    "",
    "Écris tes idées ici. Retour à [[Bienvenue]].",
    "",
    "- Apprendre les raccourcis (F1)",
    "- Essayer un thème (Paramètres, Extensions)",
    "- Ouvrir un dossier de mon cloud (Cloud et NAS)",
    "",
  ],
  "Cours/Maths.md": ["# Maths", "", "Théorème de Pythagore : a² + b² = c².", "", "Idées de révision : voir [[Idées]].", ""],
  "Cours/Histoire.md": ["# Histoire", "", "1789 : début de la Révolution française.", "", "Lien avec [[Maths]] : les dates sont des nombres !", ""],
  "Journal/Premier jour.md": ["# Premier jour", "", "J'ai découvert Notes avec le tutoriel. Tout commence dans [[Bienvenue]].", ""],
  "Code/bonjour.py": ["# Un petit programme : F5 pour l'exécuter (Python est installé tout seul s'il manque)", "print(\"Bonjour depuis Notes !\")", ""],
};
const tuto = { demo: null, ids: new Set(), count: 0 };
const noteName = (n) => (n && n.path ? fileName(n.path).replace(/\.[^.]+$/, "") : "");
const editorWords = () => (el.editor.innerText.trim().match(/\S+/g) || []).length;
/** Nombre de caractères en gras dans la note affichée (le gras est un style, pas forcément <b>). */
const boldCount = () => {
  let n = 0;
  for (const b of domToBlocks(el.editor)) for (const r of b.runs || []) if (r.b) n += r.text.length;
  return n;
};
const settingsTab = (t) => () => { if (typeof openSettings === "function") openSettings(t); };
const closeDialog = (sel) => () => document.querySelector(`${sel} .d-actions .btn, ${sel} .gr-close`)?.click();

async function createDemoProject() {
  const files = {};
  for (const [k, v] of Object.entries(DEMO_FILES)) files[k] = v.join("\r\n");
  const path = await invoke("project_create_from", { name: "Démo Notes", parent: null, files });
  tuto.demo = path;
  await openProject(path);
}

const TUTO_STEPS = [
  {
    title: "Tutoriel interactif",
    text: "On va créer un projet de démo, écrire et mettre en forme une note, puis faire le tour des pages de Notes. À chaque étape, fais l'action demandée (ou « Passer »). Environ 5 minutes.",
  },
  {
    before: () => { if (state.settings.tab === "projet") setTab("notes"); },
    target: ['#sideTabs button[data-tab="projet"]'],
    interact: true,
    title: "L'onglet Projets",
    text: "« Notes » garde tes notes rapides. « Projets » ouvre un dossier entier, avec ses sous-dossiers.",
    todo: "Clique sur l'onglet « Projets ».",
    wait: () => state.settings.tab === "projet",
  },
  {
    target: ["#projEmpty", "#tree"],
    title: "Un projet de démo",
    text: "Un projet, c'est un dossier de ton ordinateur, de ton cloud ou de ton NAS. On en crée un d'exemple, « Démo Notes », dans Documents › Projets Notes.",
    todo: "Clique sur « Créer le projet de démo ».",
    action: { label: "Créer le projet de démo", run: createDemoProject },
    wait: () => !!tuto.demo && !!state.settings.project && normPath(state.settings.project) === normPath(tuto.demo),
  },
  {
    target: ["#tree"],
    interact: true,
    title: "Ouvrir une note",
    text: "Voici ton projet : des dossiers (Cours, Journal, Code) et des notes. Clic droit pour renommer, déplacer, dupliquer…",
    todo: "Clique sur la note « Bienvenue ».",
    wait: () => noteName(active()) === "Bienvenue",
  },
  {
    target: ["#sheet"],
    interact: true,
    title: "Les liens entre notes",
    text: "Les mots entre [[ ]] sont des liens vers d'autres notes. Pour en créer un, tape [[ dans une note : Notes te propose les noms.",
    todo: "Maintiens Ctrl et clique sur le lien « Idées ».",
    wait: () => noteName(active()) === "Idées",
  },
  {
    before: () => { tuto.count = editorWords(); },
    target: ["#sheet"],
    interact: true,
    title: "Écrire",
    text: "Tout ce que tu tapes est enregistré tout seul dans le fichier de la note.",
    todo: "Clique à la fin de la liste et écris une idée de quelques mots.",
    wait: () => editorWords() >= tuto.count + 2,
  },
  {
    before: () => { tuto.count = boldCount(); },
    target: ["#toolbar"],
    also: ["#sheet"],
    interact: true,
    title: "Mettre en forme",
    text: "La barre du haut met en forme : titres, gras, italique, listes, liens, tableaux… (Ctrl+B, Ctrl+I, Ctrl+U).",
    todo: "Double-clique sur un mot pour le sélectionner, puis clique sur B (ou Ctrl+B).",
    wait: () => boldCount() > tuto.count,
  },
  {
    before: () => { tuto.ids = new Set(state.notes.map((n) => n.id)); },
    target: ["#projNewFile"],
    interact: true,
    title: "Une nouvelle note",
    text: "Dans un projet, le fichier est créé tout de suite dans le dossier choisi.",
    todo: "Clique sur ce bouton pour créer une note.",
    wait: () => !!document.querySelector(".type-pick") || (!!active() && !tuto.ids.has(active().id)),
  },
  {
    target: [".type-pick"],
    interact: true,
    title: "Nom et type",
    text: "Donne un nom, puis choisis le type : note Markdown, texte, Word, Excel, code Python, C++, Java… La recherche trouve vite le bon.",
    todo: "Tape un nom (ex. « Courses »), choisis « Note » puis valide.",
    wait: () => !!active() && !tuto.ids.has(active().id),
    lost: () => !document.querySelector(".type-pick") && !(active() && !tuto.ids.has(active().id)),
  },
  {
    target: ["#projGraph"],
    interact: true,
    title: "Le graphe",
    text: "Le graphe dessine les liens [[…]] entre les notes du projet.",
    todo: "Clique sur ce bouton pour l'ouvrir.",
    wait: () => !!document.querySelector(".graph-dlg"),
  },
  {
    target: [".graph-dlg"],
    interact: true,
    title: "Chaque point est une note",
    text: "Clique sur un point pour ouvrir sa note, glisse pour déplacer, molette pour zoomer.",
    todo: "Ferme le graphe pour continuer (croix en haut, ou bouton ci-dessous).",
    action: { label: "Fermer le graphe", run: closeDialog(".graph-dlg") },
    wait: () => !document.querySelector(".graph-dlg"),
  },
  {
    focus: () => el.search.focus(),
    target: ["#search"],
    interact: true,
    title: "Chercher dans tout le projet",
    text: "La recherche fouille le contenu de tous les fichiers du projet (Ctrl+Maj+F).",
    todo: "Tape « idée » dans la barre de recherche.",
    wait: () => el.search.value.trim().length >= 3 && !$("projHits").hidden,
    after: () => { el.search.value = ""; el.search.dispatchEvent(new Event("input", { bubbles: true })); },
  },
  {
    before: () => { if (typeof openCloud === "function" && !document.querySelector(".cloud-dialog")) openCloud(); },
    target: [".cloud-dialog"],
    interact: true,
    title: "Cloud et NAS",
    text: "Ouvre comme projet un dossier OneDrive, Google Drive, Dropbox, iCloud, ou le dossier partagé d'un NAS Synology ou UGREEN : tes notes sont alors synchronisées partout. Cette fenêtre est aussi dans le menu du projet et les Paramètres.",
    after: closeDialog(".cloud-dialog"),
  },
  {
    target: ["#btnSettings"],
    interact: true,
    title: "Les Paramètres",
    text: "Tous les réglages de Notes sont rangés par onglets.",
    todo: "Clique sur la roue dentée (ou Ctrl+,).",
    wait: () => !!settingsPanel,
  },
  {
    before: settingsTab("look"),
    target: [".dialog.settings"],
    interact: true,
    title: "Apparence",
    text: "Mode sombre ou clair, couleur principale, taille et police du texte, largeur de la page. Essaie une autre couleur !",
  },
  {
    before: settingsTab("files"),
    target: [".dialog.settings"],
    interact: true,
    title: "Fichiers",
    text: "« Demander où enregistrer », le dossier proposé par « Enregistrer », et Notes pour ouvrir les .txt d'un double-clic.",
  },
  {
    before: settingsTab("ext"),
    target: [".dialog.settings"],
    interact: true,
    title: "Extensions",
    text: "Ajoute des thèmes, la fenêtre transparente, Claude, les diagrammes draw.io et Excalidraw, un Pomodoro… en un clic.",
  },
  {
    before: settingsTab("general"),
    target: ["#sDiscover", ".dialog.settings"],
    interact: true,
    title: "Revoir le tutoriel",
    text: "Le tutoriel et la visite rapide se relancent ici, dans Paramètres › Général › « Découvrir Notes ».",
    after: () => settingsPanel?.close?.(),
  },
  {
    title: "Bravo, tu connais Notes !",
    text: "Le projet « Démo Notes » reste dans Documents › Projets Notes pour tes essais. Pour le supprimer : clic sur son nom, en haut de l'arbre › « Supprimer le projet… ». F1 montre tous les raccourcis.",
    last: true,
  },
];

/* ---------- moteur commun ---------- */
let tour = null;

/** Élément visible d'une liste de sélecteurs (le premier affiché), sinon null. */
function tourFind(list) {
  for (const sel of list || []) {
    const t = typeof sel === "function" ? sel() : document.querySelector(sel);
    if (!t || t.closest("[hidden]")) continue;
    const r = t.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
    return t;
  }
  return null;
}
const tourTarget = (step) => tourFind(step.target);

/** Visite rapide. Renvoie une promesse résolue quand elle se termine. */
function startTour() {
  return runTour(TOUR_STEPS, { name: "Visite" });
}

/** Tutoriel interactif. */
function startTutorial() {
  tuto.demo = null;
  return runTour(TUTO_STEPS, { name: "Tutoriel", interactive: true });
}

/** Au premier lancement ou après une mise à jour : tutoriel, visite rapide, ou plus tard. */
async function startDiscovery(opts = {}) {
  const v = state.version ? ` ${state.version}` : "";
  const res = await modal({
    className: "discover",
    html: `<div class="dc-ic">${svg("sparkle")}</div>
      <h3>${opts.update ? `Notes${esc(v)} est là !` : "Bienvenue dans Notes !"}</h3>
      <p>${opts.update ? `Nouveautés : ${esc(NOUVEAUTES)}` : "Tu veux découvrir l'application ?"}</p>
      <div class="dc-list">
        <button class="dc-opt" data-v="tuto">${svg("sparkle")}<span><b>Tutoriel interactif</b><small>5 min · on crée un projet de démo et tu essaies tout toi-même</small></span></button>
        <button class="dc-opt" data-v="tour">${svg("play")}<span><b>Visite rapide</b><small>1 min · un tour des boutons, sans rien toucher</small></span></button>
      </div>`,
    build: (d) => d.querySelectorAll(".dc-opt").forEach((b) => b.addEventListener("click", () => { d.dataset.pick = b.dataset.v; d.querySelector(".d-actions .btn").click(); })),
    actions: [{ label: "Plus tard", kind: "ghost", value: false, primary: true }],
  });
  const pick = res.dialog && res.dialog.dataset.pick;
  await new Promise((r) => setTimeout(r, 260));
  if (pick === "tuto") return startTutorial();
  if (pick === "tour") return startTour();
}

/** Lance une suite d'étapes (visite ou tutoriel). */
function runTour(steps, opts = {}) {
  if (tour) return tour.done;
  if (typeof closeMenu === "function") closeMenu();
  if (typeof hideTip === "function") hideTip();
  // ce que la visite montre doit être à l'écran : ni mode focus, ni tableau Kanban (zones à part : disposition.js)
  if (typeof exitFocus === "function") exitFocus();
  noteToFront();
  const root = document.createElement("div");
  root.className = "tour";
  root.innerHTML = `
    <div class="tour-hole"></div>
    <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tourTitle" aria-describedby="tourText">
      <div class="tour-top"><span class="tour-count"></span><button class="tour-x" data-tip="Quitter (Échap)" aria-label="Quitter">${svg("x")}</button></div>
      <h3 id="tourTitle"></h3>
      <p id="tourText"></p>
      <div class="tour-todo" hidden><span class="tour-ok">${svg("check")}</span><span class="tour-todo-text"></span></div>
      <div class="tour-dots" aria-hidden="true"></div>
      <div class="tour-actions">
        <button class="btn tour-skip" data-tip="Arrêter (Échap)">Quitter</button>
        <span class="tour-gap"></span>
        <button class="btn tour-prev">Précédent</button>
        <button class="btn tour-act" hidden></button>
        <button class="btn primary tour-next">Suivant</button>
      </div>
    </div>`;
  document.body.appendChild(root);
  const hole = root.querySelector(".tour-hole");
  const card = root.querySelector(".tour-card");
  const dots = root.querySelector(".tour-dots");
  const todo = root.querySelector(".tour-todo");
  const next = root.querySelector(".tour-next");
  const act = root.querySelector(".tour-act");
  dots.innerHTML = steps.map(() => "<i></i>").join("");
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  tour = { done, i: 0, steps, ok: false, busy: false };
  let poll = 0, advance = 0;
  const cur = () => steps[tour.i];
  const live = () => !!cur().interact && !tour.ok;

  /** Rectangle éclairé : la cible (et `also`), ou null. */
  const holeRect = () => {
    const step = cur();
    const t = tourTarget(step);
    if (!t) return null;
    const rs = [t, ...(step.also || []).map((s) => tourFind([s])).filter(Boolean)].map((e) => e.getBoundingClientRect());
    const pad = 6;
    const x = Math.max(4, Math.min(...rs.map((r) => r.left)) - pad), y = Math.max(4, Math.min(...rs.map((r) => r.top)) - pad);
    const w = Math.min(innerWidth - 4, Math.max(...rs.map((r) => r.right)) + pad) - x;
    const h = Math.min(innerHeight - 4, Math.max(...rs.map((r) => r.bottom)) + pad) - y;
    return { x, y, w, h };
  };

  const place = () => {
    if (!tour) return;
    const r = holeRect();
    if (r) {
      const { x, y, w, h } = r;
      Object.assign(hole.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
      hole.classList.remove("none");
      // bulle : à droite, en dessous, à gauche ou au-dessus, là où elle tient ; sinon dans un coin
      const cw = card.offsetWidth, ch = card.offsetHeight, gap = 14, m = 12;
      const spots = [[x + w + gap, y], [x, y + h + gap], [x - cw - gap, y], [x, y - ch - gap]];
      const fits = ([l, tp]) => l >= m && tp >= m && l + cw <= innerWidth - m && tp + ch <= innerHeight - m;
      const corner = [innerWidth - cw - m, innerHeight - ch - m];
      let [l, tp] = spots.find(fits) || corner;
      l = Math.max(m, Math.min(innerWidth - cw - m, l));
      tp = Math.max(m, Math.min(innerHeight - ch - m, tp));
      Object.assign(card.style, { left: l + "px", top: tp + "px" });
      card.classList.remove("center");
    } else {
      hole.classList.add("none");
      Object.assign(hole.style, { left: innerWidth / 2 + "px", top: innerHeight / 2 + "px", width: "0px", height: "0px" });
      Object.assign(card.style, { left: Math.max(12, (innerWidth - card.offsetWidth) / 2) + "px", top: Math.max(12, (innerHeight - card.offsetHeight) / 2) + "px" });
      card.classList.add("center");
    }
    root.classList.toggle("interactive", live());
  };

  const leave = () => {
    const step = cur();
    try { step.after && step.after(); } catch (e) { console.error(e); }
  };
  const go = (i) => { if (!tour) return; leave(); show(i); };

  const show = async (i) => {
    clearTimeout(advance);
    clearTimeout(tour.lostTimer);
    tour.i = Math.max(0, Math.min(steps.length - 1, i));
    tour.ok = false;
    const step = cur();
    tour.busy = true;
    try { if (step.before) await step.before(); } catch (e) { console.error(e); }
    if (!tour) return;
    tour.busy = false;
    await new Promise((r) => setTimeout(r, step.before ? 180 : 0)); // page qui s'ouvre
    if (!tour) return;
    root.querySelector("#tourTitle").textContent = step.title;
    root.querySelector("#tourText").textContent = step.text;
    root.querySelector(".tour-count").textContent = `${opts.name || ""} · ${tour.i + 1} / ${steps.length}`;
    todo.hidden = !step.todo;
    todo.classList.remove("done");
    root.querySelector(".tour-todo-text").textContent = step.todo ? (opts.interactive ? "À toi : " : "") + step.todo : "";
    dots.querySelectorAll("i").forEach((d, k) => d.classList.toggle("on", k === tour.i));
    root.querySelector(".tour-prev").hidden = tour.i === 0 || !!step.last;
    root.querySelector(".tour-skip").hidden = !!step.last;
    act.hidden = !step.action;
    if (step.action) { act.textContent = step.action.label; act.classList.add("primary"); act.disabled = false; }
    next.classList.toggle("primary", !step.wait);
    next.textContent = step.last ? "Terminer" : tour.i === 0 ? "Commencer" : step.wait ? "Passer l'étape" : "Suivant";
    card.classList.remove("in");
    void card.offsetWidth; // relance la petite animation
    card.classList.add("in");
    place();
    if (step.focus) step.focus();
    else (step.action ? act : next).focus({ preventScroll: true });
  };

  /** L'action demandée est faite : coche verte, puis étape suivante. */
  const success = () => {
    if (tour.ok) return;
    tour.ok = true;
    todo.classList.add("done");
    root.querySelector(".tour-todo-text").textContent = "Bravo !";
    next.textContent = "Suivant";
    next.classList.add("primary");
    act.hidden = true;
    root.classList.remove("interactive");
    advance = setTimeout(() => { if (tour && tour.ok) go(tour.i + 1); }, 900);
  };

  // les étapes à faire sont vérifiées régulièrement ; la zone éclairée suit l'élément
  poll = setInterval(() => {
    if (!tour || tour.busy) return;
    const step = cur();
    place();
    if (tour.ok || !step.wait) return;
    let ok = false;
    try { ok = !!step.wait(); } catch { ok = false; }
    if (ok) success();
    else if (step.lost && step.lost()) {
      clearTimeout(tour.lostTimer);
      tour.lostTimer = setTimeout(() => { if (tour && cur() === step && step.lost()) show(tour.i - 1); }, 500);
    }
  }, 250);

  const end = () => {
    if (!tour) return;
    clearInterval(poll);
    clearTimeout(advance);
    document.removeEventListener("keydown", onKey, true);
    for (const t of BLOCKED) document.removeEventListener(t, onPointer, true);
    removeEventListener("resize", place);
    root.classList.add("out");
    setTimeout(() => root.remove(), 200);
    tour = null;
    resolve();
  };

  // étape à faire : on peut cliquer dans la zone éclairée (et `allow`), pas ailleurs
  const BLOCKED = ["pointerdown", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "auxclick"];
  const inside = (e) => {
    if (card.contains(e.target)) return true;
    if (!live()) return false;
    // élément éclairé (aussi pour les clics sans position : clavier, clic lancé par l'appli)
    const step = cur();
    if ([tourTarget(step), ...(step.also || []).map((x) => tourFind([x]))].some((x) => x && x.contains(e.target))) return true;
    const r = holeRect();
    if (r && e.clientX >= r.x && e.clientX <= r.x + r.w && e.clientY >= r.y && e.clientY <= r.y + r.h) return true;
    // menus, bulles et listes ouverts depuis la zone éclairée (suggestions, menus déroulants…)
    return !!e.target.closest?.(".popover, .tree-menu, .ac, .wiki-pop, .link-card, select, option");
  };
  const onPointer = (e) => {
    if (!tour || !root.classList.contains("interactive") || inside(e)) return;
    e.preventDefault();
    e.stopPropagation();
  };
  for (const t of BLOCKED) document.addEventListener(t, onPointer, true);

  const onKey = (e) => {
    const inCard = card.contains(document.activeElement);
    // pendant une étape à faire, le clavier sert à l'appli (écrire, Ctrl+B…), sauf dans la bulle
    if (live() && !inCard) return;
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); end(); }
    else if (e.key === "ArrowRight" || (e.key === "Enter" && !e.target.closest?.(".tour-prev, .tour-skip, .tour-x, .tour-act"))) {
      e.preventDefault();
      if (cur().last) end(); else go(tour.i + 1);
    } else if (e.key === "ArrowLeft") { e.preventDefault(); if (tour.i > 0) go(tour.i - 1); }
    else if (e.key === "Tab") {
      // la tabulation reste dans la bulle
      const f = [...card.querySelectorAll("button:not([hidden])")];
      const k = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(k + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    } else if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) e.preventDefault();
  };
  document.addEventListener("keydown", onKey, true);
  addEventListener("resize", place);
  next.addEventListener("click", () => { if (cur().last) end(); else go(tour.i + 1); });
  act.addEventListener("click", async () => {
    const a = cur().action;
    if (!a) return;
    act.disabled = true;
    try { await a.run(); } catch (e) { toast(String(e), "error"); }
    if (tour) act.disabled = false;
  });
  root.querySelector(".tour-prev").addEventListener("click", () => go(tour.i - 1));
  root.querySelector(".tour-skip").addEventListener("click", end);
  root.querySelector(".tour-x").addEventListener("click", end);
  requestAnimationFrame(() => { root.classList.add("open"); show(0); });
  return done;
}
