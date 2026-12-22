// Texte des images (OCR) — extension officielle de Notes (par Neoofix).
// Exemple d'utilisation de l'API : notes.ocr (lire une image), notes.images (boutons sur une image,
// liste des images), panneau, barre d'état, travail de fond annulable, évènement « lock ».
//
// La lecture est faite par Windows, sur l'ordinateur : rien n'est envoyé.

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const nb = (n, un, plusieurs) => `${n.toLocaleString("fr-FR")} ${n > 1 ? plusieurs : un}`;
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const langue = () => notes.storage.get("langue", "") || undefined;

/* ---------- lire une image ---------- */

/** Réunit les lignes d'un paragraphe (une ligne vide sépare les paragraphes ; « exem-\nple » -> « exemple »). */
function reunir(texte) {
  return texte.split(/\n{2,}/).map((p) => p.replace(/(\p{L})-\n(?=\p{Ll})/gu, "$1").replace(/\n/g, " ")).join("\n\n");
}

/** Explique un problème ; propose les réglages de Windows quand c'est la langue qui manque. */
async function expliquer(e) {
  if (e.page === "language") {
    const oui = await notes.ui.confirm(e.message, { title: "Langue non installée", ok: "Ouvrir les réglages de langue", cancel: "Fermer" });
    if (oui) await notes.ocr.openLanguageSettings();
  } else if (e.code === "platform") await notes.ui.alert(e.message, { title: "Réservé à Windows" });
  else notes.toast(e.message, "error");
}

/** Texte d'une image, ou null (problème déjà expliqué, ou aucun texte). */
async function lire(image) {
  let r;
  try { r = await notes.ocr.read(image, { lang: langue() }); } catch (e) { await expliquer(e); return null; }
  const texte = r.text.trim();
  if (!texte) { notes.toast("Aucun texte trouvé dans cette image.", "info"); return null; }
  return notes.settings.get("paragraphes") ? reunir(texte) : texte;
}

/** Copie un texte ; si Notes n'est plus au premier plan, le texte est montré dans le panneau. */
async function copier(texte) {
  try {
    await navigator.clipboard.writeText(texte);
    notes.toast("Texte de l'image copié", "ok");
  } catch { montrer(texte); }
}

/** Texte lu (presse-papiers, fichier) : montré dans le panneau, où on peut le corriger. */
function montrer(texte) {
  panneau.show();
  vue.zone.hidden = false;
  vue.texte.value = texte;
  vue.texte.scrollTop = 0;
  vue.texte.focus();
}

let occupe = false;
async function lireEtMontrer(source) {
  if (occupe) return;
  occupe = true;
  item.update({ text: "Lecture de l'image…", active: true, hidden: false });
  try {
    const texte = await lire(source);
    if (texte == null) return;
    montrer(texte);
    if (notes.settings.get("copier")) await copier(texte);
  } finally { occupe = false; etatBarre(); }
}
const lirePressePapiers = () => lireEtMontrer("clipboard");
async function lireFichier() {
  const chemin = await notes.ocr.pickFile();
  if (chemin) await lireEtMontrer(chemin);
}

/* ---------- index de recherche ----------
   { chemin: { d: date de l'image, t: texte, r: projet ("" = note hors projet) } }
   Gardé dans notes.storage (1 Mo au plus par extension, d'où les limites). */

const TEXTE_MAX = 3000;
const INDEX_MAX = 700000;
let index = notes.storage.get("index", null) || {};
let travail = null; // { stop, oublier, fait, total } ; oublier : ne pas garder l'image en cours de lecture
let liste = { images: [], locked: 0, cut: false };
let projet = null;

const poids = (x = index) => new TextEncoder().encode(JSON.stringify(x)).length;
function garder() {
  if (Object.keys(index).length) notes.storage.set("index", index);
  else notes.storage.remove("index");
}
const dansProjet = (chemin, racine) => !!racine && chemin.startsWith(racine) && /^[\\/]/.test(chemin.slice(racine.replace(/[\\/]$/, "").length));

/** Oublie les images qui ne sont plus dans la liste (supprimées, ou d'une note verrouillée depuis). */
function elaguer(images, racine) {
  const la = new Set(images.map((i) => i.path));
  let change = false;
  for (const [chemin, e] of Object.entries(index)) {
    if ((e.r === "" || e.r === racine) && !la.has(chemin)) { delete index[chemin]; change = true; }
  }
  if (change) garder();
}

async function actualiser() {
  const racine = notes.project.root() || "";
  const l = await notes.images.list({ root: racine || null });
  if ((notes.project.root() || "") !== racine) return; // projet changé entre-temps
  liste = l;
  projet = racine;
  elaguer(l.images, racine);
}
const lue = (i) => index[i.path] && index[i.path].d === i.stamp;

/** Une note vient d'être verrouillée : le texte de ses images disparaît de l'index, tous projets compris. */
async function oublierVerrouillees() {
  if (vue) { vue.texte.value = ""; vue.zone.hidden = true; } // le texte lu venait peut-être d'une de ses images
  if (travail) travail.stop = travail.oublier = true;
  const racines = new Set([...Object.values(index).map((e) => e.r), notes.project.root() || ""]);
  try {
    for (const r of racines) elaguer((await notes.images.list({ root: r || null })).images, r);
  } catch { index = {}; garder(); } // dans le doute, tout est oublié
  if (vue) { await actualiser(); dessiner(); }
}

/** Lit les images pas encore lues, une par une, en laissant respirer Notes. */
async function lireTout() {
  if (travail) return;
  const moi = (travail = { stop: false, fait: 0, total: 0 });
  dessiner();
  try {
    await actualiser();
    const racine = projet;
    const reste = liste.images.filter((i) => !lue(i));
    moi.total = reste.length;
    dessiner();
    let taille = poids();
    for (const image of reste) {
      if (moi.stop) break;
      if (taille > INDEX_MAX) {
        // la place est donnée au projet ouvert : les autres projets seront relus au besoin
        for (const [c, e] of Object.entries(index)) if (e.r !== "" && e.r !== racine) delete index[c];
        taille = poids();
        if (taille > INDEX_MAX) { notes.toast("L'index des images est plein : les images restantes ne seront pas dans la recherche.", "info"); break; }
      }
      let texte = "";
      try { texte = (await notes.ocr.read(image.path, { lang: langue() })).text; } catch (e) {
        // image illisible : notée vide pour ne pas la relire à chaque fois ; sinon tout s'arrête
        if (!["format", "size", "file", "timeout"].includes(e.code)) { if (!moi.stop) await expliquer(e); break; }
      }
      if (moi.oublier) break; // note verrouillée pendant la lecture, index effacé…
      const e = { d: image.stamp, t: texte.replace(/\s+/g, " ").trim().slice(0, TEXTE_MAX), r: dansProjet(image.path, racine) ? racine : "" };
      index[image.path] = e;
      taille += poids({ [image.path]: e });
      moi.fait++;
      if (moi.fait % 20 === 0) garder();
      dessiner();
      await pause(20);
    }
  } finally {
    if (travail === moi) travail = null;
    if (moi.fait) garder();
    dessiner();
  }
}

/* ---------- recherche ---------- */

/** Sans accents ni majuscules, un caractère pour un caractère (les positions restent les mêmes). */
const plier = (s) => { let r = ""; for (let i = 0; i < s.length; i++) r += (s[i].normalize("NFD")[0] || s[i]).toLowerCase()[0]; return r; };

function chercher(q) {
  const mots = plier(q).split(/\s+/).filter(Boolean);
  if (!mots.length) return [];
  const out = [];
  for (const image of liste.images) {
    if (!lue(image)) continue;
    const texte = index[image.path].t, p = plier(texte);
    if (!mots.every((m) => p.includes(m))) continue;
    out.push({ image, texte, a: p.indexOf(mots[0]), n: mots[0].length });
  }
  return out;
}

/** Bout de texte autour du mot trouvé, le mot en gras. */
function extrait({ texte, a, n }) {
  const de = Math.max(0, a - 50), au = Math.min(texte.length, a + n + 90);
  return `${de ? "…" : ""}${esc(texte.slice(de, a))}<b>${esc(texte.slice(a, a + n))}</b>${esc(texte.slice(a + n, au))}${au < texte.length ? "…" : ""}`;
}

/* ---------- panneau ---------- */

const STYLE = `
.tdi { padding: 14px 16px 24px; display: flex; flex-direction: column; gap: 12px; font-size: 13.5px; }
.tdi h4 { margin: 8px 0 0; font: 600 13px var(--font); }
.tdi p { margin: 0; color: var(--muted); line-height: 1.5; font-size: 13px; }
.tdi [hidden] { display: none !important; }
.tdi-l { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.tdi .btn { height: 32px; padding: 0 12px; font-size: 13px; }
.tdi textarea, .tdi input, .tdi select { width: 100%; box-sizing: border-box; border: 1px solid var(--line-2); border-radius: 9px; background: var(--surface); color: var(--text); font: inherit; padding: 8px 10px; outline: 0; }
.tdi select option { background: var(--surface-2); color: var(--text); }
.tdi textarea { min-height: 150px; resize: vertical; line-height: 1.5; }
.tdi textarea:focus, .tdi input:focus, .tdi select:focus { border-color: var(--accent); }
.tdi-z { display: flex; flex-direction: column; gap: 8px; }
.tdi-r { display: flex; flex-direction: column; gap: 2px; margin: 0 -8px; }
.tdi-i { display: block; width: 100%; text-align: left; border: 0; background: none; color: var(--text); font: inherit; padding: 8px; border-radius: 9px; cursor: pointer; }
.tdi-i:hover, .tdi-i:focus-visible { background: var(--surface-2); outline: 0; }
.tdi-i strong { display: block; font-weight: 600; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tdi-i small { display: block; color: var(--faint); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tdi-i span { display: block; color: var(--muted); font-size: 12.5px; line-height: 1.45; margin-top: 3px; overflow-wrap: anywhere; }
.tdi-i span b { color: var(--accent-text); font-weight: 650; }
.tdi-b { height: 4px; border-radius: 4px; background: var(--line-2); overflow: hidden; }
.tdi-b i { display: block; height: 100%; width: 0; background: var(--accent); }`;

let vue = null;
const panneau = notes.panels.create({
  id: "texte",
  title: "Texte des images",
  icon: "scan",
  tooltip: "Lire le texte des images",
  render(el) {
    el.innerHTML = `<style>${STYLE}</style><div class="tdi">
      <p class="tdi-non" hidden></p>
      <div class="tdi-z tdi-oui">
        <div class="tdi-l"><button class="btn" data-a="pp" data-tip="Après une capture d'écran : Win + Maj + S">Presse-papiers</button><button class="btn" data-a="fichier">Fichier…</button></div>
        <p class="tdi-aide">Lit le texte d'une capture ou d'une photo, sur ton ordinateur : rien n'est envoyé. Tu peux aussi cliquer sur une image d'une note.</p>
      </div>
      <div class="tdi-z tdi-texte" hidden>
        <h4>Texte lu</h4>
        <textarea spellcheck="false" aria-label="Texte lu"></textarea>
        <div class="tdi-l"><button class="btn primary" data-a="copier">Copier</button><button class="btn" data-a="inserer">Insérer dans la note</button><button class="btn ghost" data-a="fermer">Effacer</button></div>
      </div>
      <div class="tdi-z tdi-oui">
        <h4>Rechercher dans les images</h4>
        <input type="search" placeholder="Un mot écrit dans une image…" spellcheck="false" aria-label="Rechercher dans les images">
        <p class="tdi-etat"></p>
        <div class="tdi-b" hidden><i></i></div>
        <div class="tdi-l"><button class="btn" data-a="lire" hidden></button><button class="btn" data-a="stop" hidden>Annuler</button></div>
        <div class="tdi-r"></div>
      </div>
      <div class="tdi-z tdi-oui"><h4>Langue du texte</h4><select aria-label="Langue du texte"></select>
        <p class="tdi-langue" hidden></p><div class="tdi-l"><button class="btn ghost" data-a="langues">Ajouter une langue dans Windows</button></div></div>
    </div>`;
    const $ = (s) => el.querySelector(s);
    vue = { el, zone: $(".tdi-texte"), texte: $("textarea"), q: $("input"), etat: $(".tdi-etat"), barre: $(".tdi-b"), lire: $('[data-a="lire"]'), stop: $('[data-a="stop"]'), res: $(".tdi-r"), langue: $("select"), pbLangue: $(".tdi-langue"), non: $(".tdi-non"), trouves: [] };
    const faire = {
      pp: lirePressePapiers,
      fichier: lireFichier,
      copier: () => copier(vue.texte.value),
      inserer() {
        const n = notes.editor.note();
        if (!n) { notes.toast("Ouvre d'abord une note.", "info"); return; }
        try { notes.editor.insert(vue.texte.value); } catch (e) { notes.toast(e.message.replace(/^editor\.insert : /, ""), "error"); }
      },
      fermer() { vue.texte.value = ""; vue.zone.hidden = true; },
      lire: lireTout,
      stop() { if (travail) travail.stop = true; dessiner(); },
      langues: () => notes.ocr.openLanguageSettings(),
    };
    // le curseur reste dans la note quand on clique sur « Insérer »
    el.addEventListener("mousedown", (e) => { if (e.target.closest('[data-a="inserer"]')) e.preventDefault(); });
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      try {
        if (b.dataset.i != null) await notes.images.reveal(vue.trouves[+b.dataset.i].image);
        else if (faire[b.dataset.a]) await faire[b.dataset.a]();
      } catch (err) { notes.toast(String((err && err.message) || err), "error"); }
    });
    let attente = null;
    vue.q.addEventListener("input", () => { clearTimeout(attente); attente = setTimeout(dessiner, 150); });
    vue.langue.addEventListener("change", () => {
      notes.storage.set("langue", vue.langue.value);
      // l'index a été lu dans une autre langue : il est à refaire
      if (travail) travail.stop = travail.oublier = true;
      if (Object.keys(index).length) { index = {}; garder(); notes.toast("Les images seront relues dans cette langue pour la recherche.", "info"); }
      dessiner();
    });
  },
  onShow: ouvrir,
});

/** À chaque ouverture : langues installées (elles ont pu changer) et images à jour. */
async function ouvrir() {
  const info = await notes.ocr.info();
  if (!vue) return;
  vue.el.querySelectorAll(".tdi-oui").forEach((x) => (x.hidden = !info.supported));
  vue.non.hidden = info.supported;
  if (!info.supported) { vue.non.textContent = `${info.problem ? info.problem.message : "Réservé à Windows."} Le panneau et les commandes marcheront si tu ouvres tes notes sous Windows 10 ou 11.`; return; }
  const choix = notes.storage.get("langue", "");
  vue.langue.innerHTML = `<option value="">Celle de Windows (automatique)</option>${info.languages.map((l) => `<option value="${esc(l.tag)}">${esc(l.name)}</option>`).join("")}`;
  vue.langue.value = info.languages.some((l) => l.tag === choix) ? choix : "";
  if (choix && vue.langue.value !== choix) notes.storage.remove("langue");
  vue.pbLangue.hidden = !info.problem;
  vue.pbLangue.textContent = info.problem ? info.problem.message : "";
  dessiner();
  if (!travail) await actualiser();
  dessiner();
}

function etatBarre() {
  if (travail && travail.total) item.update({ text: `Images : ${travail.fait}/${travail.total}`, tooltip: "Lecture du texte des images\nClic : ouvrir le panneau (annuler)", active: true, hidden: false });
  else if (!occupe) item.hide();
}

function dessiner() {
  etatBarre();
  if (!vue) return;
  const lues = liste.images.filter(lue).length, reste = liste.images.length - lues;
  const cote = liste.locked ? ` ${nb(liste.locked, "image laissée", "images laissées")} de côté : ce projet a une note verrouillée, elle${liste.locked > 1 ? "s" : ""} pourrai${liste.locked > 1 ? "en" : ""}t être à elle.` : "";
  vue.barre.hidden = !travail;
  vue.stop.hidden = !travail;
  vue.lire.hidden = !!travail || !reste;
  if (travail) {
    vue.barre.firstElementChild.style.width = `${travail.total ? (100 * travail.fait) / travail.total : 0}%`;
    vue.etat.textContent = travail.stop ? "Arrêt…" : travail.total ? `Lecture des images : ${travail.fait} sur ${travail.total}. Tu peux continuer à écrire.` : "Recherche des images…";
  } else if (!liste.images.length) vue.etat.textContent = `Aucune image dans tes notes${notes.project.root() ? " ni dans ce projet" : ""}.${cote}`;
  else {
    vue.lire.textContent = lues ? `Lire ${nb(reste, "nouvelle image", "nouvelles images")}` : `Lire ${nb(reste, "image", "images")}`;
    vue.etat.textContent = `${lues ? `${nb(lues, "image lue", "images lues")}${reste ? `, ${reste} à lire` : ""}.` : "Notes doit d'abord lire tes images, une seule fois."}${liste.cut ? " Seules les 5 000 premières images sont prises en compte." : ""}${cote}`;
  }
  const q = vue.q.value.trim();
  const tous = q ? chercher(q) : [];
  vue.trouves = tous.slice(0, 100);
  vue.res.innerHTML = vue.trouves.map((r, i) => `<button class="tdi-i" data-i="${i}"><strong>${esc(r.image.note ? r.image.note.title || "Sans titre" : r.image.name)}</strong><small>${esc(r.image.note ? r.image.name : "Image du projet, dans aucune note")}</small><span>${extrait(r)}</span></button>`).join("")
    + (q && !tous.length && lues ? `<p style="padding:0 8px">Aucune image lue ne contient « ${esc(q)} ».</p>` : "")
    + (tous.length > 100 ? `<p style="padding:0 8px">${tous.length - 100} autres résultats : précise ta recherche.</p>` : "");
}

const item = notes.statusBar.add({ text: "", icon: "scan", onClick: () => panneau.show() });
item.hide();

/* ---------- commandes, boutons, évènements ---------- */

notes.commands.register("pressePapiers", "Lire le texte d'une image du presse-papiers", lirePressePapiers, { key: "Ctrl+Alt+O" });
notes.commands.register("fichier", "Lire le texte d'une image (fichier)", async () => {
  const info = await notes.ocr.info();
  if (!info.supported) { await expliquer({ code: "platform", message: info.problem.message }); return; }
  await lireFichier();
});
notes.commands.register("rechercher", "Rechercher dans les images", () => { panneau.show(); setTimeout(() => vue && vue.q.focus(), 50); });
notes.commands.register("effacer", "Effacer l'index des images", () => {
  if (travail) travail.stop = travail.oublier = true;
  index = {};
  garder();
  dessiner();
  notes.toast("Le texte des images est oublié.", "ok");
});

notes.on("lock", oublierVerrouillees);
notes.on("project", async () => {
  if (travail) travail.stop = true;
  if (vue && panneau.visible) { await actualiser(); dessiner(); }
});

// les boutons sur les images n'ont de sens que là où la lecture marche
notes.ocr.info().then((info) => {
  if (!info.supported) return;
  notes.images.addAction({ id: "copier", label: "Copier le texte", icon: "scan", tooltip: "Lire le texte de l'image et le copier", async run(image) { const t = await lire(image); if (t != null) await copier(t); } });
  notes.images.addAction({
    id: "inserer", label: "Insérer dessous", icon: "insertBelow", edits: true, tooltip: "Lire le texte de l'image et l'écrire dessous",
    async run(image) {
      const t = await lire(image);
      if (t != null && !image.insertBelow(t)) { notes.toast("La note a changé : voici le texte.", "info"); montrer(t); }
    },
  });
});

function deactivate() { if (travail) travail.stop = true; }
