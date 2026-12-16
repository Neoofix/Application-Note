"use strict";

/* ================== Visite guidée ==================
   Montrée au tout premier lancement et à la première ouverture d'une nouvelle version (`boot.tour` :
   "first" / "update", après le message de bienvenue), et à la demande :
   menu « … » de la note, fenêtre des raccourcis (F1), Paramètres › À propos.
   Chaque étape éclaire une partie de l'appli (un « trou » dans un voile sombre) et affiche une bulle
   à côté. Une étape dont l'élément n'est pas visible (ex. barre de mise en forme sans note ouverte)
   passe à son élément de secours, sinon s'affiche au centre. Rien n'est modifié dans les notes.
   Clavier : → / Entrée = suivant, ← = précédent, Échap = quitter. */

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
    text: "« Notes » regroupe tes notes. « Projets » ouvre un dossier entier : notes reliées entre elles, sous-dossiers, ou projet de programmation. Des modèles tout prêts t'aident à démarrer (cours, journal, gestion de projet…).",
  },
  {
    target: ["#search"],
    title: "Rechercher",
    text: "Tape quelques lettres pour retrouver une note par son titre ou son contenu. Dans un projet, Ctrl+Maj+F cherche dans tous les fichiers.",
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
    text: "Ctrl+, ouvre les Paramètres : apparence, dossier d'enregistrement, programmation, mises à jour… L'onglet Extensions ajoute des thèmes, la fenêtre transparente, Claude, les diagrammes draw.io et Excalidraw, et d'autres.",
  },
  {
    title: "C'est parti !",
    text: "Deux astuces pour finir : Ctrl+Maj+P ouvre la palette de toutes les commandes, et F1 montre tous les raccourcis clavier. Bonne écriture !",
    last: true,
  },
];

let tour = null;

/** Élément visible d'une étape (le premier de la liste qui est affiché), sinon null. */
function tourTarget(step) {
  for (const sel of step.target || []) {
    const t = document.querySelector(sel);
    if (!t || t.closest("[hidden]")) continue;
    const r = t.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
    return t;
  }
  return null;
}

/** Texte d'une étape (la première change après une mise à jour). */
function tourStep(i, opts) {
  const step = TOUR_STEPS[i];
  if (i !== 0 || !opts.update) return step;
  const v = typeof state !== "undefined" && state.version ? ` ${state.version}` : "";
  return {
    ...step,
    title: `Bienvenue dans Notes${v} !`,
    text: "Petite visite pour (re)découvrir l'application et ses nouveautés : « Enregistrer » demande où créer le fichier, une note supprimée envoie son fichier dans la Corbeille, Notes existe aussi pour Mac et Linux, diagrammes draw.io et Excalidraw, modèles de projet de notes, fenêtre transparente, thèmes… Tu peux la passer si tu connais déjà.",
  };
}

/** Lance la visite guidée (`opts.update` : après une mise à jour). Renvoie une promesse résolue quand elle se termine. */
function startTour(opts = {}) {
  if (tour) return tour.done;
  if (typeof closeMenu === "function") closeMenu();
  const root = document.createElement("div");
  root.className = "tour";
  root.innerHTML = `
    <div class="tour-hole"></div>
    <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tourTitle" aria-describedby="tourText">
      <div class="tour-top"><span class="tour-count"></span><button class="tour-x" data-tip="Quitter la visite (Échap)" aria-label="Quitter la visite">${svg("x")}</button></div>
      <h3 id="tourTitle"></h3>
      <p id="tourText"></p>
      <div class="tour-dots" aria-hidden="true"></div>
      <div class="tour-actions">
        <button class="btn tour-skip">Passer</button>
        <span class="tour-gap"></span>
        <button class="btn tour-prev">Précédent</button>
        <button class="btn primary tour-next">Suivant</button>
      </div>
    </div>`;
  document.body.appendChild(root);
  const hole = root.querySelector(".tour-hole");
  const card = root.querySelector(".tour-card");
  const dots = root.querySelector(".tour-dots");
  dots.innerHTML = TOUR_STEPS.map(() => "<i></i>").join("");
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  tour = { done, i: 0 };

  const place = () => {
    const step = TOUR_STEPS[tour.i];
    const t = tourTarget(step);
    const pad = 6;
    if (t) {
      const r = t.getBoundingClientRect();
      const x = Math.max(4, r.left - pad), y = Math.max(4, r.top - pad);
      const w = Math.min(innerWidth - 4, r.right + pad) - x, h = Math.min(innerHeight - 4, r.bottom + pad) - y;
      Object.assign(hole.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
      hole.classList.remove("none");
      // bulle : à droite, en dessous, à gauche ou au-dessus, là où elle tient
      const cw = card.offsetWidth, ch = card.offsetHeight, gap = 14, m = 12;
      const spots = [
        [x + w + gap, y], // à droite
        [x, y + h + gap], // dessous
        [x - cw - gap, y], // à gauche
        [x, y - ch - gap], // dessus
      ];
      const fits = ([l, tp]) => l >= m && tp >= m && l + cw <= innerWidth - m && tp + ch <= innerHeight - m;
      let [l, tp] = spots.find(fits) || [Math.max(m, Math.min(innerWidth - cw - m, x + w / 2 - cw / 2)), y + h + gap];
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
  };

  const show = (i) => {
    tour.i = Math.max(0, Math.min(TOUR_STEPS.length - 1, i));
    const step = tourStep(tour.i, opts);
    root.querySelector("#tourTitle").textContent = step.title;
    root.querySelector("#tourText").textContent = step.text;
    root.querySelector(".tour-count").textContent = `${tour.i + 1} / ${TOUR_STEPS.length}`;
    dots.querySelectorAll("i").forEach((d, k) => d.classList.toggle("on", k === tour.i));
    root.querySelector(".tour-prev").hidden = tour.i === 0;
    root.querySelector(".tour-skip").hidden = !!step.last;
    const next = root.querySelector(".tour-next");
    next.textContent = step.last ? "Terminer" : tour.i === 0 ? "Commencer" : "Suivant";
    card.classList.remove("in");
    void card.offsetWidth; // relance la petite animation
    card.classList.add("in");
    place();
    next.focus({ preventScroll: true });
  };

  const end = () => {
    if (!tour) return;
    document.removeEventListener("keydown", onKey, true);
    removeEventListener("resize", place);
    root.classList.add("out");
    setTimeout(() => root.remove(), 200);
    tour = null;
    resolve();
  };

  // pendant la visite, le clavier ne sert qu'à elle (pas de raccourcis de Notes en dessous)
  const onKey = (e) => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); end(); }
    else if (e.key === "ArrowRight" || (e.key === "Enter" && !e.target.closest?.(".tour-prev, .tour-skip, .tour-x"))) {
      e.preventDefault();
      if (TOUR_STEPS[tour.i].last) end(); else show(tour.i + 1);
    } else if (e.key === "ArrowLeft") { e.preventDefault(); show(tour.i - 1); }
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
  root.querySelector(".tour-next").addEventListener("click", () => { if (TOUR_STEPS[tour.i].last) end(); else show(tour.i + 1); });
  root.querySelector(".tour-prev").addEventListener("click", () => show(tour.i - 1));
  root.querySelector(".tour-skip").addEventListener("click", end);
  root.querySelector(".tour-x").addEventListener("click", end);
  requestAnimationFrame(() => { root.classList.add("open"); show(0); });
  return done;
}
