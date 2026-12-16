// draw.io — extension officielle de Notes (par Neoofix).
// Ouvre les fichiers .drawio et .dio dans l'éditeur de diagrammes draw.io (diagrams.net), dans la
// zone de la note (notes.editors). C'est la version « embed » officielle de draw.io, chargée depuis
// https://embed.diagrams.net dans un cadre (<iframe>) : il faut Internet.
//
// Les échanges passent par des messages JSON (postMessage) : Notes envoie le diagramme (« load »),
// draw.io renvoie le XML à chaque modification (« autosave ») et quand on fait Ctrl+S (« save »).
// Le fichier reste du XML : Notes l'enregistre comme n'importe quel fichier texte. Seuls les
// messages venant vraiment du cadre de draw.io sont lus ; le site n'a aucun accès à Notes.
//
// Exemple d'utilisation de l'API : notes.editors (éditeur de fichiers), réglages, commandes,
// notes.fs.writeBytes (export PNG).

/* ================== constantes ================== */
const ORIGINE = "https://embed.diagrams.net";
/** Sans réponse de draw.io après ce délai : sans doute pas d'Internet. */
const DELAI_INTERNET = 15000;
/** Diagramme vide (nouveau fichier, ou fichier vide). */
const VIDE = `<mxfile host="Notes">
  <diagram id="page-1" name="Page 1">
    <mxGraphModel dx="1000" dy="700" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169" math="0" shadow="0">
      <root>
        <mxCell id="0" />
        <mxCell id="1" parent="0" />
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>
`;
const INTERFACES = ["kennedy", "min", "atlas", "simple", "sketch"];
const ICONE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="8.5" y="3" width="7" height="5" rx="1.2"/><rect x="3" y="16" width="7" height="5" rx="1.2"/><rect x="14" y="16" width="7" height="5" rx="1.2"/><path d="M12 8v4M12 12l-5.5 4M12 12l5.5 4"/></svg>`;

/** Éditeurs ouverts (un seul à la fois en pratique) : pour les réglages et les commandes. */
const ouverts = new Set();
const nomDe = (p) => String(p || "").split(/[\\/]/).pop();

/** Adresse de draw.io, avec le thème et l'interface choisis. */
function adresse(sombre) {
  const ui = notes.settings.get("interface");
  const p = new URLSearchParams({
    embed: "1", // mode intégré : pas de fichiers, tout passe par les messages
    proto: "json", // messages en JSON
    spin: "1", // roue d'attente pendant le chargement
    lang: "fr",
    ui: INTERFACES.includes(ui) ? ui : "kennedy",
    dark: sombre ? "1" : "0",
    libraries: "1", // bibliothèques de formes
    saveAndExit: "0", // pas de bouton « Enregistrer et quitter »…
    noSaveBtn: "1", // … ni « Enregistrer » (Notes enregistre tout seul)…
    noExitBtn: "1", // … ni « Quitter »
  });
  return `${ORIGINE}/?${p}`;
}

notes.ui.addStyle(`
  .dio { background: var(--surface); }
  .dio-cadre { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; display: block; }
  .dio-voile { position: absolute; inset: 0; z-index: 2; display: grid; place-items: center; padding: 24px; background: var(--surface); }
  .dio-voile[hidden] { display: none; }
  .dio-msg { max-width: 440px; text-align: center; color: var(--muted); font-size: 14px; }
  .dio-msg h3 { margin: 12px 0 6px; color: var(--text); font-size: 17px; }
  .dio-msg p { margin: 0 0 16px; line-height: 1.55; }
  .dio-msg .dio-ic { display: block; width: 46px; height: 46px; margin: 0 auto; color: var(--accent); }
  .dio-msg .dio-ic svg { width: 100%; height: 100%; }
  .dio-btns { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
  .dio-rond { width: 26px; height: 26px; margin: 0 auto 12px; border: 3px solid var(--line-2); border-top-color: var(--accent); border-radius: 50%; animation: dio-tourne .8s linear infinite; }
  @keyframes dio-tourne { to { transform: rotate(360deg); } }
`);

/* ================== l'éditeur ================== */
function monter(el, doc) {
  el.classList.add("dio");
  el.innerHTML = `<iframe class="dio-cadre" title="Éditeur de diagrammes draw.io" allow="clipboard-read; clipboard-write"></iframe>
    <div class="dio-voile"><div class="dio-msg"></div></div>`;
  const cadre = el.querySelector(".dio-cadre");
  const voile = el.querySelector(".dio-voile");
  const msg = el.querySelector(".dio-msg");

  let fini = false;
  let pret = false; // draw.io a répondu (« init »)
  let sombre = null; // thème avec lequel draw.io a été chargé
  let minuterie = null;
  let dernier = doc.text; // dernier XML connu (celui de la note)
  let exportEnCours = null; // { ok, ko, minuterie }
  let attentes = []; // flush() qui attendent le prochain « autosave »
  let dansCadre = false, sortie = 0; // le cadre avait le clavier (texte en cours d'écriture dans une forme…)

  const sombreVoulu = () => {
    const t = notes.settings.get("theme");
    return t === "dark" ? true : t === "light" ? false : doc.dark;
  };
  const envoyer = (m) => { if (cadre.contentWindow) cadre.contentWindow.postMessage(JSON.stringify(m), ORIGINE); };

  function afficher(etat) {
    voile.hidden = !etat;
    if (etat === "chargement") {
      msg.innerHTML = `<div class="dio-rond"></div><div>Chargement de draw.io…</div>`;
    } else if (etat === "hors-ligne") {
      msg.innerHTML = `<span class="dio-ic">${ICONE}</span>
        <h3>draw.io ne répond pas</h3>
        <p>L'éditeur de diagrammes est chargé depuis Internet (embed.diagrams.net). Vérifie ta connexion puis réessaie.<br>Ton fichier n'a pas été modifié.</p>
        <div class="dio-btns"><button type="button" class="btn primary" data-a="reessayer">Réessayer</button><button type="button" class="btn" data-a="texte">Ouvrir en texte</button></div>`;
    }
  }
  msg.addEventListener("click", (e) => {
    const b = e.target.closest("[data-a]");
    if (!b) return;
    if (b.dataset.a === "reessayer") charger();
    else if (b.dataset.a === "texte") doc.openAsText();
  });

  /** (Re)charge draw.io ; le diagramme est renvoyé dès qu'il répond. */
  function charger() {
    pret = false;
    sombre = sombreVoulu();
    afficher("chargement");
    clearTimeout(minuterie);
    minuterie = setTimeout(() => { if (!pret && !fini) afficher("hors-ligne"); }, DELAI_INTERNET);
    cadre.style.background = sombre ? "#1e1e1e" : "#ffffff";
    cadre.src = adresse(sombre);
  }

  /** Nouveau XML venant de draw.io : la note est modifiée (Notes l'enregistre). */
  function modifie(xml) {
    if (typeof xml !== "string") return;
    if (xml !== dernier) {
      dernier = xml;
      doc.setText(xml);
    }
    for (const r of attentes.splice(0)) r();
  }

  function recevoir(e) {
    if (fini || e.source !== cadre.contentWindow || e.origin !== ORIGINE) return;
    let m;
    try { m = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
    if (!m || typeof m !== "object") return;
    switch (m.event) {
      case "init": {
        pret = true;
        clearTimeout(minuterie);
        afficher(null);
        // fichier vide ou blanc : diagramme vide
        envoyer({ action: "load", xml: String(dernier || "").trim() ? dernier : VIDE, autosave: 1 });
        break;
      }
      case "autosave":
        modifie(m.xml);
        break;
      case "save": // Ctrl+S dans draw.io : on enregistre comme le bouton « Enregistrer » de Notes
        modifie(m.xml);
        doc.save();
        break;
      case "export": {
        const x = exportEnCours;
        exportEnCours = null;
        if (x) { clearTimeout(x.minuterie); x.ok(m); }
        break;
      }
      default:
        break;
    }
  }

  // le clavier passe dans le cadre puis en ressort (pour savoir si un texte était en cours d'écriture)
  const surBlur = () => setTimeout(() => { if (document.activeElement === cadre) dansCadre = true; }, 0);
  const surFocus = () => { if (dansCadre) { dansCadre = false; sortie = Date.now(); } };
  window.addEventListener("message", recevoir);
  window.addEventListener("blur", surBlur);
  window.addEventListener("focus", surFocus);
  // thème de Notes changé : draw.io est rechargé avec les bonnes couleurs (le diagramme est gardé)
  const arreterTheme = doc.onTheme(() => { if (sombreVoulu() !== sombre) charger(); });

  const ouvert = {
    doc,
    recharger() { if (sombreVoulu() !== sombre || !cadre.src.includes(`ui=${notes.settings.get("interface")}`)) charger(); },
    /** Demande une image à draw.io (format : xmlsvg, xmlpng, svg, png). */
    exporter(format) {
      if (!pret) return Promise.reject(new Error("draw.io n'est pas encore chargé."));
      if (exportEnCours) return Promise.reject(new Error("Un export est déjà en cours."));
      return new Promise((ok, ko) => {
        exportEnCours = { ok, ko, minuterie: setTimeout(() => { exportEnCours = null; ko(new Error("draw.io n'a pas répondu.")); }, 30000) };
        envoyer({ action: "export", format });
      });
    },
  };
  ouverts.add(ouvert);
  charger();

  return {
    // avant d'enregistrer : si on vient de quitter draw.io (texte d'une forme en cours), on attend sa dernière modification
    flush() {
      if (!pret || !(document.activeElement === cadre || Date.now() - sortie < 800)) return undefined;
      return new Promise((r) => { attentes.push(r); setTimeout(r, 300); });
    },
    dispose() {
      fini = true;
      clearTimeout(minuterie);
      window.removeEventListener("message", recevoir);
      window.removeEventListener("blur", surBlur);
      window.removeEventListener("focus", surFocus);
      arreterTheme();
      ouverts.delete(ouvert);
      for (const r of attentes.splice(0)) r();
      if (exportEnCours) { clearTimeout(exportEnCours.minuterie); exportEnCours.ko(new Error("Le diagramme a été fermé.")); exportEnCours = null; }
      cadre.src = "about:blank";
      el.replaceChildren();
    },
  };
}

notes.editors.register({
  id: "drawio",
  label: "Diagramme draw.io",
  extensions: ["drawio", "dio"],
  newFile: {
    name: "Diagramme draw.io",
    ext: "drawio",
    description: "Schéma, organigramme… (.drawio)",
    icon: ICONE,
    color: "#f08705",
    words: "diagramme schéma organigramme flowchart uml carte mentale diagrams.net dessin",
    content: VIDE,
  },
  mount: monter,
});

/* ================== réglages et commandes ================== */
notes.settings.onChange((cle) => {
  if (cle === "theme" || cle === "interface") for (const o of ouverts) o.recharger();
});

const diagramme = () => {
  const o = [...ouverts][0];
  if (!o) notes.ui.toast("Ouvre d'abord un diagramme draw.io (fichier .drawio).", "info");
  return o || null;
};

/** Écrit l'image renvoyée par draw.io (adresse data:… ou texte SVG). */
async function ecrireImage(chemin, data) {
  if (typeof data !== "string" || !data) throw new Error("draw.io n'a pas renvoyé d'image.");
  if (/^data:[^,]*;base64,/i.test(data)) return notes.fs.writeBytes(chemin, data);
  if (data.startsWith("data:")) return notes.fs.write(chemin, decodeURIComponent(data.slice(data.indexOf(",") + 1)));
  return notes.fs.write(chemin, data);
}

notes.commands.register("nouveau", "draw.io : nouveau diagramme", () => notes.editors.create("drawio"));

notes.commands.register("exporter", "draw.io : exporter en PNG / SVG…", async () => {
  const o = diagramme();
  if (!o) return;
  if (!o.doc.path) {
    notes.ui.toast("Enregistre d'abord le diagramme (Ctrl+S) : l'image sera créée à côté du fichier.", "info");
    return;
  }
  const format = await notes.ui.pick([
    { label: "Image SVG", description: "Nette à toutes les tailles · se rouvre dans draw.io", value: "svg" },
    { label: "Image PNG", description: "Pour l'envoyer ou l'insérer partout · se rouvre dans draw.io", value: "png" },
  ], { title: "Exporter le diagramme" });
  if (!format) return;
  const cible = o.doc.path.replace(/\.[^.\\/]*$/, "") + "." + format;
  if (await notes.fs.exists(cible) && !(await notes.ui.confirm(`« ${nomDe(cible)} » existe déjà à côté du diagramme. Le remplacer ?`, { title: "Exporter le diagramme", ok: "Remplacer", danger: true }))) return;
  try {
    // xmlsvg / xmlpng : l'image garde le diagramme, on peut la rouvrir dans draw.io
    const r = await o.exporter(format === "svg" ? "xmlsvg" : "xmlpng");
    await ecrireImage(cible, r.data);
    notes.ui.toast(`Image créée : ${nomDe(cible)}`, "ok");
  } catch (e) {
    notes.ui.toast(`Export impossible : ${e.message || e}`, "error");
  }
});

notes.commands.register("texte", "draw.io : voir le fichier en texte (XML)", () => {
  const o = diagramme();
  if (o) o.doc.openAsText();
});
