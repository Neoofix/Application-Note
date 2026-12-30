// Côte à côte : une autre note, ou un PDF, à côté de l'éditeur.
// Le volet lui-même est dans Notes (notes.side, src/duo.js) ; ici : le choix, la mémoire et le lecteur de PDF.

const MAX_PAGES_RETENUES = 200;
const nomDe = (p) => String(p).split(/[\\/]/).pop();
const sansAccent = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const place = () => notes.settings.get("place");
let pdf = null; // lecteur ouvert

/* ------------------------------ retenir ce qui est à côté ------------------------------ */
let arret = false; // l'extension s'arrête : on garde ce qui était ouvert
const retenir = (v) => { if (!arret) { if (v) notes.storage.set("ouvert", v); else notes.storage.remove("ouvert"); } };

async function ouvrirNote(id, cote) {
  const h = await notes.side.openNote(id, { place: cote || (notes.side.current() ? undefined : place()), onClose: () => retenir(null) });
  if (h) suivre();
  return h;
}
// en changeant de côté, la note affichée dans le volet change : on retient la bonne
function suivre() {
  const c = notes.side.current();
  if (c && c.kind === "note") retenir({ note: c.id });
}
notes.on("open", () => setTimeout(suivre, 0));

/* ------------------------------ choisir ------------------------------ */
async function pdfDuProjet() {
  const racine = notes.project.root();
  if (!racine) return [];
  const out = [], file = [[racine, 0]];
  while (file.length && out.length < 300) {
    const [d, n] = file.shift();
    const l = await notes.fs.list(d).catch(() => []);
    for (const e of l) {
      if (e.dir) { if (n < 6 && !/^(\.|node_modules$)/.test(e.name)) file.push([e.path, n + 1]); } else if (/\.pdf$/i.test(e.name)) out.push(e);
    }
  }
  return out;
}
async function choisir() {
  const ici = notes.editor.note();
  const cote = notes.side.current();
  const [pdfs, liste] = [await pdfDuProjet(), notes.notes.list()];
  const choix = [
    ...(cote ? [{ label: "Fermer le volet d'à côté", value: { fermer: 1 } }] : []),
    { label: "Choisir un PDF…", description: "Un fichier de l'ordinateur", value: { fichier: 1 } },
    ...pdfs.map((p) => ({ label: p.name, description: "PDF du projet", value: { pdf: p.path } })),
    ...liste.filter((n) => !ici || n.id !== ici.id).sort((a, b) => b.updated - a.updated).map((n) => ({ label: n.title || "Sans titre", description: n.path ? nomDe(n.path) : "Note", value: { note: n.id } })),
  ];
  const c = await notes.ui.pick(choix, { placeholder: "Que veux-tu mettre à côté ?" });
  if (!c) return;
  if (c.fermer) notes.side.close();
  else if (c.note) await ouvrirNote(c.note);
  else if (c.pdf) await ouvrirPdf(c.pdf);
  else {
    const p = await notes.ui.pickFile({ title: "Choisir un PDF", label: "PDF", extensions: ["pdf"] });
    if (p) await ouvrirPdf(p);
  }
}
/** Passe d'un côté à l'autre. */
function changer() {
  const c = notes.side.current();
  if (!c) { choisir(); return; }
  if (c.kind === "note") { ouvrirVraiment(c.id); return; }
  if (pdf && pdf.racine.contains(document.activeElement)) notes.editor.focus(); else if (pdf) pdf.vue.focus({ preventScroll: true });
}
const ouvrirVraiment = (id) => notes.notes.open(id);

/* ------------------------------ lecteur de PDF ------------------------------ */
notes.ui.addStyle(`
.cc-pdf { display: flex; flex-direction: column; flex: 1; min-height: 0; background: var(--side, var(--bg)); }
.cc-barre { display: flex; align-items: center; gap: 4px; padding: 5px 8px; border-bottom: 1px solid var(--line); font-size: 13px; flex-wrap: wrap; }
.cc-barre button { min-width: 28px; height: 28px; padding: 0 7px; border: 0; border-radius: 7px; background: none; color: var(--text); font: inherit; cursor: pointer; }
.cc-barre button:hover:not(:disabled) { background: var(--surface-2); }
.cc-barre button:disabled { opacity: .4; cursor: default; }
.cc-barre button.cc-citer { font-weight: 600; }
.cc-barre input { height: 28px; padding: 0 8px; border: 1px solid var(--line-2); border-radius: 7px; background: var(--surface); color: var(--text); font: inherit; min-width: 0; }
.cc-barre input:focus { outline: 2px solid var(--accent); outline-offset: -1px; }
.cc-num { width: 46px; text-align: center; }
.cc-cherche { flex: 1 1 110px; max-width: 220px; }
.cc-esp { flex: 1; }
.cc-info { color: var(--muted); white-space: nowrap; }
.cc-vue { position: relative; flex: 1; min-height: 0; overflow: auto; padding: 12px; outline: none; }
.cc-page { position: relative; margin: 0 auto 12px; background: #fff; box-shadow: 0 1px 5px rgba(0,0,0,.35); }
.cc-page canvas { display: block; width: 100%; height: 100%; }
.cc-sombre .cc-page canvas { filter: invert(.9) hue-rotate(180deg); }
.cc-sombre .cc-page { background: #1a1a1a; }
.cc-page a { position: absolute; z-index: 3; }
.cc-page a:hover { box-shadow: inset 0 0 0 1px var(--accent); }
.cc-msg { padding: 40px 24px; text-align: center; color: var(--muted); }
.cc-texte { position: absolute; inset: 0; z-index: 2; overflow: clip; line-height: 1; text-align: initial; opacity: 1; text-size-adjust: none; forced-color-adjust: none; transform-origin: 0 0; caret-color: CanvasText;
  --min-font-size: 1; --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size)); --min-font-size-inv: calc(1 / var(--min-font-size)); }
.cc-texte :is(span, br) { color: transparent; position: absolute; white-space: pre; cursor: text; transform-origin: 0% 0%; user-select: text; }
.cc-texte > :not(.markedContent), .cc-texte .markedContent span:not(.markedContent) { z-index: 1; --font-height: 0; font-size: calc(var(--text-scale-factor) * var(--font-height)); --scale-x: 1; --rotate: 0deg; transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv)); }
.cc-texte .markedContent { display: contents; }
.cc-texte span[role="img"] { user-select: none; cursor: default; }
.cc-texte ::selection { background: rgba(0, 90, 220, .3); color: transparent; }
::highlight(cc-trouve) { background-color: rgba(255, 190, 0, .42); }
::highlight(cc-ici) { background-color: rgba(255, 110, 0, .62); }
`);

/** Un PDF affiché dans `racine`. Seules les pages proches de l'écran sont dessinées. */
class Lecteur {
  constructor(chemin, page) {
    this.chemin = chemin;
    this.nom = nomDe(chemin);
    this.depart = page;
    this.pages = [];
    this.zoom = 0; // 0 : à la largeur
    this.textes = new Map();
    this.res = [];
    this.ici = -1;
    const r = this.racine = document.createElement("div");
    r.className = "cc-pdf";
    r.innerHTML = `<div class="cc-barre">
      <button data-a="prec" data-tip="Page d'avant" aria-label="Page d'avant">‹</button><input class="cc-num" inputmode="numeric" aria-label="Page"><span class="cc-info cc-tot"></span><button data-a="suiv" data-tip="Page suivante" aria-label="Page suivante">›</button>
      <button data-a="moins" data-tip="Réduire (Ctrl+molette)" aria-label="Réduire">−</button><button data-a="plus" data-tip="Agrandir (Ctrl+molette)" aria-label="Agrandir">+</button><button data-a="large" data-tip="À la largeur du volet" aria-label="À la largeur du volet">↔</button>
      <button data-a="annoter" class="cc-annoter" disabled data-tip="Annoter : écrire, entourer, signer" aria-label="Annoter">${ico("stylo")}</button>
      <span class="cc-esp"></span><button class="cc-citer" data-a="citer" disabled data-tip="Sélectionne un passage du PDF, puis ajoute-le dans la note">Citer</button>
      <input class="cc-cherche" type="search" placeholder="Rechercher…" aria-label="Rechercher dans le PDF"><span class="cc-info cc-nb" role="status"></span></div>
      <div class="cc-vue" tabindex="0" role="document"><div class="cc-msg">Ouverture…</div></div>`;
    this.q = (s) => r.querySelector(s);
    this.vue = this.q(".cc-vue");
    this.vue.setAttribute("aria-label", this.nom);
    r.addEventListener("click", (e) => { const b = e.target.closest("[data-a]"); if (b) this.action(b.dataset.a); });
    // cliquer sur « Citer » ne doit pas effacer la sélection
    this.q(".cc-citer").addEventListener("mousedown", (e) => e.preventDefault());
    this.q(".cc-num").addEventListener("change", (e) => this.aller(parseInt(e.target.value, 10) || this.page));
    r.addEventListener("keydown", (e) => this.touche(e));
    this.q(".cc-cherche").addEventListener("input", () => { clearTimeout(this.tCherche); this.tCherche = setTimeout(() => this.chercher(), 250); });
    this.vue.addEventListener("scroll", () => { if (!this.attend) this.attend = requestAnimationFrame(() => { this.attend = 0; this.voir(); }); }, { passive: true });
    this.vue.addEventListener("wheel", (e) => { if (e.ctrlKey) { e.preventDefault(); e.stopPropagation(); this.zoomer(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientY); } }, { passive: false });
    this.surSelection = () => { this.q(".cc-citer").disabled = !this.selection(); };
    document.addEventListener("selectionchange", this.surSelection);
    this.taille = new ResizeObserver(() => { clearTimeout(this.tTaille); this.tTaille = setTimeout(() => { if (!this.zoom) this.dimensionner(); }, 120); });
    this.taille.observe(this.vue);
    this.ann = new Annotations(this);
  }
  async ouvrir() {
    const { lib, options } = await notes.lib("pdfjs");
    this.lib = lib; this.options = options;
    const data = await notes.fs.readBytes(this.chemin);
    if (this.ferme) return;
    const t = this.tache = lib.getDocument({ data, ...options });
    t.onPassword = async (suite, raison) => {
      const m = await notes.ui.prompt(raison === 2 ? "Ce n'est pas le bon mot de passe. Réessaie." : "Ce PDF est protégé par un mot de passe.", { title: this.nom, type: "password", ok: "Ouvrir" });
      if (m == null || this.ferme) { this.annule = true; t.destroy(); } else { this.motDePasse = m; suite(m); }
    };
    this.doc = await t.promise;
    if (this.ferme) return;
    this.q(".cc-tot").textContent = `sur ${this.doc.numPages}`;
    const p1 = await this.doc.getPage(1), v = p1.getViewport({ scale: 1 });
    if (this.ferme) return;
    // toutes à la taille de la première en attendant de les lire : le défilement ne saute pas
    this.vue.replaceChildren(...Array.from({ length: this.doc.numPages }, (_, i) => {
      const el = document.createElement("div");
      el.className = "cc-page";
      el.dataset.n = i + 1;
      this.pages.push({ n: i + 1, el, w: v.width, h: v.height, lue: i === 0, page: i ? null : p1 });
      return el;
    }));
    this.dimensionner();
    this.aller(this.depart || 1);
    this.q("[data-a=annoter]").disabled = false;
  }
  fermer() {
    this.ferme = true;
    this.garder();
    clearTimeout(this.tCherche); clearTimeout(this.tTaille); clearTimeout(this.tGarde);
    document.removeEventListener("selectionchange", this.surSelection);
    this.taille.disconnect();
    for (const n of ["cc-trouve", "cc-ici"]) CSS.highlights?.delete(n);
    this.pages.forEach((p) => this.effacer(p));
    this.tache?.destroy();
  }
  get echelle() {
    if (this.zoom) return this.zoom;
    const l = this.vue.clientWidth - 24;
    return Math.max(0.2, l / Math.max(1, this.pages[0]?.w || 600));
  }
  dimensionner() {
    if (!this.pages.length || !this.vue.clientWidth) return;
    const e = this.echelle, garde = this.repere();
    for (const p of this.pages) { p.el.style.width = `${Math.floor(p.w * e)}px`; p.el.style.height = `${Math.floor(p.h * e)}px`; }
    this.revenir(garde);
    this.voir();
  }
  /** Page en haut de l'écran, et où on en est dedans. */
  repere() { const p = this.pages[this.page - 1]; return p && p.el.offsetHeight ? { n: this.page, r: (this.vue.scrollTop - p.el.offsetTop) / p.el.offsetHeight } : null; }
  revenir(g) { if (!g) return; const p = this.pages[g.n - 1]; this.vue.scrollTop = p.el.offsetTop + g.r * p.el.offsetHeight; }
  aller(n) {
    n = Math.max(1, Math.min(this.pages.length, n || 1));
    const p = this.pages[n - 1];
    if (!p) return;
    this.vue.scrollTop = p.el.offsetTop - 12;
    this.voir();
  }
  zoomer(k) {
    this.zoom = Math.max(0.25, Math.min(5, this.echelle * k));
    this.dimensionner();
  }
  action(a) {
    if (a === "prec") this.aller(this.page - 1);
    else if (a === "suiv") this.aller(this.page + 1);
    else if (a === "plus") this.zoomer(1.2);
    else if (a === "moins") this.zoomer(1 / 1.2);
    else if (a === "large") { this.zoom = 0; this.dimensionner(); } else if (a === "citer") this.citer(); else if (a === "annoter") this.ann.basculer();
  }
  touche(e) {
    if (this.ann.touche(e)) return;
    const c = this.q(".cc-cherche");
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") { e.preventDefault(); e.stopPropagation(); c.focus(); c.select(); return; }
    if ((e.ctrlKey || e.metaKey) && ["+", "=", "-", "0"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); this.action(e.key === "-" ? "moins" : e.key === "0" ? "large" : "plus"); return; }
    if (e.target === c) {
      if (e.key === "Enter") { e.preventDefault(); this.suivant(e.shiftKey ? -1 : 1); }
      if (e.key === "Escape" && c.value) { e.preventDefault(); e.stopPropagation(); c.value = ""; this.chercher(); }
      return;
    }
    if (e.target.classList.contains("cc-num")) { if (e.key === "Enter") { e.preventDefault(); this.aller(parseInt(e.target.value, 10) || this.page); } return; }
    if (e.target !== this.vue || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); this.aller(this.page + (e.key === "ArrowRight" ? 1 : -1)); }
  }
  /** Après un défilement : page courante, pages à dessiner et pages à libérer. */
  voir() {
    if (this.ferme || !this.pages.length) return;
    const haut = this.vue.scrollTop, h = this.vue.clientHeight, marge = h;
    let cour = 1;
    const pres = [];
    for (const p of this.pages) {
      const y = p.el.offsetTop, b = y + p.el.offsetHeight;
      if (y <= haut + h * 0.4) cour = p.n;
      if (b > haut - marge && y < haut + h + marge) pres.push(p); else if (p.vu) this.effacer(p);
    }
    if (this.page !== cour) { this.page = cour; clearTimeout(this.tGarde); this.tGarde = setTimeout(() => this.garder(), 800); }
    const num = this.q(".cc-num");
    if (document.activeElement !== num) num.value = this.page;
    this.q("[data-a=prec]").disabled = this.page <= 1;
    this.q("[data-a=suiv]").disabled = this.page >= this.pages.length;
    // celles à l'écran d'abord
    pres.sort((a, b) => Math.abs(a.n - cour) - Math.abs(b.n - cour));
    this.dessiner(pres);
  }
  garder() {
    if (!this.pages.length) return;
    const l = notes.storage.get("pages", {});
    delete l[this.chemin];
    l[this.chemin] = this.page || 1;
    const k = Object.keys(l);
    for (const x of k.slice(0, Math.max(0, k.length - MAX_PAGES_RETENUES))) delete l[x];
    notes.storage.set("pages", l);
  }
  effacer(p) {
    p.rendu?.cancel();
    p.couche?.cancel();
    const c = p.el.querySelector("canvas");
    if (c) c.width = c.height = 0;
    p.el.replaceChildren();
    p.vu = null; p.rendu = p.couche = p.divs = null;
  }
  async dessiner(liste) {
    const tour = this.tour = (this.tour || 0) + 1;
    for (const p of liste) {
      const cle = this.echelle.toFixed(3);
      if (p.vu === cle) continue;
      try { await this.dessinerPage(p, cle); } catch (e) { if (e && e.name !== "RenderingCancelledException" && e.name !== "AbortException" && !this.ferme) console.warn("PDF", p.n, e); }
      if (this.ferme || tour !== this.tour) return;
    }
  }
  async dessinerPage(p, cle) {
    p.vu = cle;
    p.page ||= await this.doc.getPage(p.n);
    if (this.ferme || p.vu !== cle) return;
    const un = p.page.getViewport({ scale: 1 });
    if (!p.lue && (Math.abs(un.width - p.w) > 1 || Math.abs(un.height - p.h) > 1)) {
      // page d'un autre format : sa vraie taille, sans déplacer ce qu'on lit
      const g = this.repere();
      p.w = un.width; p.h = un.height;
      p.el.style.width = `${Math.floor(p.w * this.echelle)}px`; p.el.style.height = `${Math.floor(p.h * this.echelle)}px`;
      this.revenir(g);
    }
    p.lue = true;
    const e = this.echelle, vp = p.page.getViewport({ scale: e });
    const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(16e6 / Math.max(1, vp.width * vp.height)));
    const c = document.createElement("canvas");
    c.width = Math.floor(vp.width * dpr); c.height = Math.floor(vp.height * dpr);
    p.rendu?.cancel();
    p.rendu = p.page.render({ canvas: c, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
    await p.rendu.promise;
    if (this.ferme || p.vu !== cle) { c.width = 0; return; }
    const t = document.createElement("div");
    t.className = "cc-texte";
    t.style.setProperty("--total-scale-factor", e);
    t.style.setProperty("--scale-factor", e);
    const couche = p.couche = new this.lib.TextLayer({ textContentSource: await p.page.getTextContent(), container: t, viewport: vp });
    await couche.render();
    if (this.ferme || p.vu !== cle) return;
    p.divs = { el: couche.textDivs, txt: couche.textContentItemsStr };
    const old = p.el.querySelector("canvas");
    p.el.replaceChildren(c, t);
    if (old) old.width = old.height = 0;
    this.ann.dessinerPage(p);
    this.liens(p, vp);
    this.marquer();
  }
  async liens(p, vp) {
    const l = (await p.page.getAnnotations().catch(() => [])).filter((a) => a.subtype === "Link" && (a.url || a.dest));
    if (this.ferme || !p.divs) return;
    for (const a of l) {
      const [x1, y1] = vp.convertToViewportPoint(a.rect[0], a.rect[1]), [x2, y2] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
      const n = document.createElement("a");
      n.href = "#";
      n.setAttribute("aria-label", a.url || "Aller à la page");
      n.dataset.tip = a.url || "Aller à la page";
      n.style.cssText = `left:${Math.min(x1, x2)}px;top:${Math.min(y1, y2)}px;width:${Math.abs(x2 - x1)}px;height:${Math.abs(y2 - y1)}px`;
      n.addEventListener("click", async (ev) => {
        ev.preventDefault();
        if (a.url) { notes.openUrl(a.url); return; }
        const d = typeof a.dest === "string" ? await this.doc.getDestination(a.dest) : a.dest;
        if (d && d[0]) this.aller((typeof d[0] === "object" ? await this.doc.getPageIndex(d[0]) : d[0]) + 1);
      });
      p.el.append(n);
    }
  }

  /* ---------- rechercher ---------- */
  async texte(n) {
    if (!this.textes.has(n)) {
      const p = this.pages[n - 1];
      p.page ||= await this.doc.getPage(n);
      const t = (await p.page.getTextContent()).items.filter((i) => i.str !== undefined);
      // un mot par morceau ; « brut » et « plat » ont la même longueur, caractère par caractère
      let brut = "";
      const debut = [];
      for (const i of t) { debut.push(brut.length); brut += i.str; if (i.hasEOL) brut += "\n"; }
      const plat = [...brut].map((c) => { const x = sansAccent(c); return x.length === c.length ? x : c; }).join("").replace(/\s/g, " ");
      this.textes.set(n, { plat, debut, long: t.map((i) => i.str.length) });
    }
    return this.textes.get(n);
  }
  async chercher() {
    const tour = this.tourC = (this.tourC || 0) + 1;
    const q = sansAccent(this.q(".cc-cherche").value.trim().replace(/\s+/g, " ")), nb = this.q(".cc-nb");
    this.res = []; this.ici = -1;
    nb.textContent = "";
    if (q.length < 2 || !this.doc) { this.marquer(); return; }
    let vide = true;
    for (let n = 1; n <= this.pages.length; n++) {
      const t = await this.texte(n);
      if (this.ferme || tour !== this.tourC) return;
      if (t.plat.trim()) vide = false;
      for (let i = t.plat.indexOf(q); i >= 0; i = t.plat.indexOf(q, i + q.length)) this.res.push({ n, i, l: q.length });
      if (n % 20 === 0) nb.textContent = `${this.res.length}…`;
    }
    if (!this.res.length) { nb.textContent = vide ? "Pas de texte (PDF scanné)" : "Rien trouvé"; this.marquer(); return; }
    const k = this.res.findIndex((r) => r.n >= this.page);
    this.ici = (k < 0 ? 0 : k) - 1;
    this.suivant(1);
  }
  suivant(d) {
    if (!this.res.length) return;
    this.ici = (this.ici + d + this.res.length) % this.res.length;
    this.q(".cc-nb").textContent = `${this.ici + 1} / ${this.res.length}`;
    const r = this.res[this.ici], p = this.pages[r.n - 1];
    const montrer = () => {
      const z = this.plage(p, r)?.getBoundingClientRect(), v = this.vue.getBoundingClientRect();
      if (z && z.height && (z.top < v.top + 30 || z.bottom > v.bottom - 30)) this.vue.scrollTop += z.top - v.top - v.height / 3;
      if (z && (z.left < v.left || z.right > v.right)) this.vue.scrollLeft += z.left - v.left - 60;
    };
    if (p.divs) { this.marquer(); montrer(); } else { this.apres = { n: r.n, fn: montrer }; this.aller(r.n); }
  }
  /** Résultat -> zone du texte affiché. */
  plage(p, r) {
    const t = this.textes.get(p.n);
    if (!p.divs || !t) return null;
    const point = (at) => {
      let k = 0;
      while (k + 1 < t.debut.length && t.debut[k + 1] <= at) k++;
      const n = p.divs.el[k]?.firstChild;
      return n && n.nodeType === 3 ? [n, Math.min(at - t.debut[k], n.data.length)] : null;
    };
    const a = point(r.i), b = point(r.i + r.l - 1);
    if (!a || !b) return null;
    const z = document.createRange();
    try { z.setStart(...a); z.setEnd(b[0], Math.min(b[1] + 1, b[0].data.length)); } catch { return null; }
    return z;
  }
  marquer() {
    if (!window.Highlight || !CSS.highlights) return;
    const tous = [], ici = [];
    this.res.forEach((r, k) => { const p = this.pages[r.n - 1]; if (!p.divs) return; const z = this.plage(p, r); if (z) (k === this.ici ? ici : tous).push(z); });
    CSS.highlights.set("cc-trouve", new Highlight(...tous));
    CSS.highlights.set("cc-ici", new Highlight(...ici));
    if (this.apres && this.pages[this.apres.n - 1].divs) { const f = this.apres.fn; this.apres = null; f(); }
  }

  /* ---------- citer ---------- */
  selection() {
    const s = getSelection();
    if (!s.rangeCount || s.isCollapsed) return null;
    const el = (n) => (n.nodeType === 1 ? n : n.parentElement);
    const a = el(s.getRangeAt(0).startContainer).closest?.(".cc-page");
    if (!a || !this.vue.contains(a)) return null;
    const texte = s.toString().replace(/\u00ad/g, "").replace(/(\p{L})-\r?\n(\p{Ll})/gu, "$1$2").replace(/\s+/g, " ").trim();
    return texte ? { texte, page: +a.dataset.n } : null;
  }
  async citer() {
    const s = this.selection(), n = notes.editor.note();
    if (!s) return;
    if (!n || n.readonly) { notes.ui.toast(n ? "Cette note est en lecture seule." : "Ouvre d'abord une note.", "info"); return; }
    const racine = notes.project.root();
    const dedans = racine && sansAccent(this.chemin).startsWith(sansAccent(racine)) && !/[[\]|#]/.test(this.nom);
    const run = (text, plus) => ({ text, b: false, i: false, u: false, ...plus });
    const source = dedans ? run(`${this.nom}, p. ${s.page}`, { link: `wiki:${this.nom}#page=${s.page}` }) : run(`${this.nom}, p. ${s.page}`, { i: true });
    const runs = [run(n.markdown ? s.texte : `« ${s.texte} »`), run(" ("), source, run(")")];
    await notes.notes.insert([{ kind: "p", align: "left", runs, ...(n.markdown ? { src: "md:quote" } : {}) }, { kind: "p", align: "left", runs: [run(notes.notes.CARET)] }]);
    notes.ui.toast("Passage ajouté dans la note", "ok");
  }
}

/* ------------------------------ annoter ------------------------------
   Les annotations sont dessinées par-dessus les pages, en points du PDF : zoom, page tournée ou d'un autre format
   ne changent rien. PDF.js les ajoute à la fin du fichier (l'original n'est jamais réécrit) en vraies annotations :
   « Ink » (stylo, formes, signature dessinée), « FreeText » (texte), « Stamp » (image). Auteur « Notes » : c'est ainsi
   qu'on les reconnaît pour les modifier plus tard.
   Objet : { type: "trait", n, pts: [[x, y…]…], couleur, ep }, { type: "texte", n, a: [x, y], rot, texte, taille, couleur }
   ou { type: "image", n, a, rot, w, h, url } ; `a` = coin en haut à gauche, tel qu'on le voit ; `ref` = annotation déjà dans le fichier. */

const AUTEUR = "Notes";
const POLICE = 'Helvetica, Arial, "Liberation Sans", sans-serif';
const ENCRES = [["#1b1b1f", "Noir"], ["#1f56d8", "Bleu"], ["#d6281f", "Rouge"], ["#16803c", "Vert"]];
const TAILLES = [["Fin", 1.2, 10], ["Moyen", 2.4, 14], ["Épais", 4.5, 20]]; // nom, trait, texte
const DIR = { 0: [[1, 0], [0, -1]], 90: [[0, 1], [1, 0]], 180: [[-1, 0], [0, 1]], 270: [[0, -1], [-1, 0]] }; // droite et bas de l'écran, dans la page
const rvb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hexa = (c) => (c ? `#${[...c].slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}` : "#1b1b1f");
const arrondi = (v) => Math.round(v * 100) / 100;
const ICO = {
  choisir: '<path d="M5 3.5 18.5 10l-5.7 2.1L10.5 18z"/>', texte: '<path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6"/>',
  stylo: '<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z"/>', formes: '<rect x="3.5" y="10" width="10" height="10" rx="1"/><circle cx="15.5" cy="8.5" r="5"/>',
  signature: '<path d="M3 16c3-9 6-11 6.5-8.500S5 18 7 18s3-5 4.5-5 0 4 1.5 4 1.5-2.5 3-2.5 1 1.5 5 1.500M3 21h18"/>',
  gomme: '<path d="M8.5 19 4 14.500a1.5 1.5 0 0 1 0-2L12 4.500a1.5 1.5 0 0 1 2 0L19 9.500a1.5 1.5 0 0 1 0 2L11.5 19zM8 8.500l7 7M8.5 19H20"/>',
  annuler: '<path d="M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-4"/>', refaire: '<path d="m16 5 4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h4"/>',
  poubelle: '<path d="M4 7h16M9 7V4.500h6V7M6 7l1 13h10l1-13"/>',
};
const ico = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO[n]}</svg>`;
const SVG = (nom, att = {}) => { const e = document.createElementNS("http://www.w3.org/2000/svg", nom); for (const k in att) e.setAttribute(k, att[k]); return e; };

notes.ui.addStyle(`
.cc-outils { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; padding: 4px 8px; border-bottom: 1px solid var(--line); background: var(--surface); }
.cc-outils[hidden] { display: none; }
.cc-outils button, .cc-annoter { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-width: 30px; height: 30px; padding: 0 6px; border: 0; border-radius: 7px; background: none; color: var(--text); font: inherit; font-size: 13px; cursor: pointer; }
.cc-outils button:hover:not(:disabled) { background: var(--surface-2); }
.cc-outils button:disabled { opacity: .4; cursor: default; }
.cc-outils button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.cc-outils svg, .cc-annoter svg { width: 18px; height: 18px; flex: none; }
.cc-outils button.cc-on, .cc-barre button.cc-on { background: var(--accent-soft); color: var(--accent-text); }
.cc-outils .cc-sep { width: 1px; height: 18px; margin: 0 5px; background: var(--line-2); }
.cc-outils .cc-encre { min-width: 24px; width: 24px; padding: 0; }
.cc-encre i { width: 15px; height: 15px; border-radius: 50%; border: 1px solid var(--muted); }
.cc-encre.cc-on i { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent); }
.cc-outils .cc-garder { font-weight: 600; padding: 0 10px; }
.cc-outils .cc-garder:not(:disabled) { background: var(--accent); color: var(--accent-ink); }
.cc-ann { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 4; pointer-events: none; overflow: hidden; }
.cc-sombre .cc-ann { filter: invert(.9) hue-rotate(180deg); }
.cc-annote .cc-ann { pointer-events: all; touch-action: none; cursor: crosshair; }
.cc-annote[data-outil=choisir] .cc-ann { cursor: default; }
.cc-annote[data-outil=choisir] .cc-ann [data-i] { cursor: move; }
.cc-annote[data-outil=gomme] .cc-ann { cursor: cell; }
.cc-annote[data-outil=texte] .cc-ann { cursor: text; }
.cc-annote .cc-texte { user-select: none; }
.cc-ann text { white-space: pre; user-select: none; }
.cc-saisie { position: absolute; z-index: 6; margin: 0; padding: 0; border: 0; outline: 1px dashed #4a7be0; outline-offset: 3px; background: rgba(255,255,255,.75); resize: none; overflow: hidden; white-space: pre; line-height: 1.35; font-family: ${POLICE}; }
.cc-sig { display: grid; gap: 10px; }
.cc-sig canvas { width: 100%; height: auto; border: 1px solid var(--line-2); border-radius: 9px; background: #fff; touch-action: none; cursor: crosshair; }
.cc-sigs { display: flex; flex-wrap: wrap; gap: 8px; }
.cc-sigs > span { position: relative; }
.cc-sigs .cc-sigb { width: 130px; height: 62px; padding: 4px; border: 1px solid var(--line-2); border-radius: 9px; background: #fff; cursor: pointer; }
.cc-sigs .cc-sigb:hover, .cc-sigs .cc-sigb:focus-visible { border-color: var(--accent); outline: none; box-shadow: 0 0 0 1px var(--accent); }
.cc-sigb img { width: 100%; height: 100%; object-fit: contain; }
.cc-sigs .cc-sigx { position: absolute; top: -7px; right: -7px; width: 22px; height: 22px; padding: 0; border: 1px solid var(--line-2); border-radius: 50%; background: var(--surface); color: var(--text); font-size: 11px; cursor: pointer; }
.cc-sigl { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 13.5px; color: var(--muted); }
.cc-sigl button { border: 0; background: none; padding: 0; color: var(--accent-text); font: inherit; text-decoration: underline; cursor: pointer; }
`);

/* ---------- calcul (points du PDF) ---------- */
/** Peu de points (forme), ou contour fermé à 4 côtés : segments droits ; sinon courbe lisse. */
const droit = (p) => p.length <= 6 || (p.length === 10 && p[0] === p[8] && p[1] === p[9]);
/** Tracé pour PDF.js : [_, _, _, _, x0, y0, c1x, c1y, c2x, c2y, x, y…] (NaN = segment droit). */
function courbe(p) {
  const o = [NaN, NaN, NaN, NaN, p[0], p[1]], n = p.length / 2;
  const at = (i) => { i = Math.max(0, Math.min(n - 1, i)); return [p[2 * i], p[2 * i + 1]]; };
  const boucle = n > 5 && p[0] === p[2 * n - 2] && p[1] === p[2 * n - 1];
  for (let i = 1; i < n; i++) {
    const [x, y] = at(i);
    if (droit(p)) { o.push(NaN, NaN, NaN, NaN, x, y); continue; }
    const [bx, by] = at(i - 1), [ax, ay] = boucle && i === 1 ? at(n - 2) : at(i - 2), [dx, dy] = boucle && i === n - 1 ? at(1) : at(i + 1);
    o.push(bx + (x - ax) / 6, by + (y - ay) / 6, x - (dx - bx) / 6, y - (dy - by) / 6, x, y);
  }
  return o;
}
const chemin = (p) => { const c = courbe(p); let d = `M${arrondi(c[4])} ${arrondi(c[5])}`; for (let i = 6; i < c.length; i += 6) d += Number.isNaN(c[i]) ? `L${arrondi(c[i + 4])} ${arrondi(c[i + 5])}` : `C${c.slice(i, i + 6).map(arrondi).join(" ")}`; return c.length === 6 ? `${d}l0 0.01` : d; };
/** Retire les points inutiles d'un trait (écart maximal en points du PDF). */
function alleger(p, ecart = 0.35) {
  const n = p.length / 2, garde = new Uint8Array(n);
  if (n < 3) return p;
  garde[0] = garde[n - 1] = 1;
  const pile = [[0, n - 1]];
  while (pile.length) {
    const [a, b] = pile.pop();
    const ax = p[2 * a], ay = p[2 * a + 1], dx = p[2 * b] - ax, dy = p[2 * b + 1] - ay, l = Math.hypot(dx, dy);
    let pire = ecart, k = -1;
    for (let i = a + 1; i < b; i++) { const x = p[2 * i] - ax, y = p[2 * i + 1] - ay, d = l ? Math.abs(x * dy - y * dx) / l : Math.hypot(x, y); if (d > pire) { pire = d; k = i; } }
    if (k > 0) { garde[k] = 1; pile.push([a, k], [k, b]); }
  }
  return p.filter((_, i) => garde[i >> 1]);
}
/** Lettres absentes de la police de base des PDF (Helvetica, alphabet latin). */
const AILLEURS = /[^\n\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/;
const mesure = document.createElement("canvas").getContext("2d");
/** Largeur et hauteur d'un texte, dans son sens de lecture. */
function tailleTexte(o) {
  mesure.font = `100px ${POLICE}`;
  const l = o.texte.split("\n");
  return [Math.max(4, ...l.map((x) => mesure.measureText(x).width)) * o.taille / 100 * 1.02 + 1, l.length * o.taille * 1.35];
}
const coins = (o, w, h) => { const [d, b] = DIR[o.rot]; return [o.a, [o.a[0] + d[0] * w, o.a[1] + d[1] * w], [o.a[0] + b[0] * h, o.a[1] + b[1] * h], [o.a[0] + d[0] * w + b[0] * h, o.a[1] + d[1] * w + b[1] * h]]; };
/** Rectangle occupé dans la page : [x1, y1, x2, y2]. */
function boite(o) {
  const xs = [], ys = [];
  let m = 0;
  if (o.type === "trait") { for (const p of o.pts) for (let i = 0; i < p.length; i += 2) { xs.push(p[i]); ys.push(p[i + 1]); } m = o.ep / 2 + 1; } else for (const [x, y] of coins(o, ...(o.type === "texte" ? tailleTexte(o) : [o.w, o.h]))) { xs.push(x); ys.push(y); }
  const min = (l) => l.reduce((a, b) => (b < a ? b : a)), max = (l) => l.reduce((a, b) => (b > a ? b : a));
  return [min(xs) - m, min(ys) - m, max(xs) + m, max(ys) + m];
}
const deplacer = (o, dx, dy) => (o.type === "trait" ? { ...o, pts: o.pts.map((p) => p.map((v, i) => v + (i % 2 ? dy : dx))) } : { ...o, a: [o.a[0] + dx, o.a[1] + dy] });
/** Agrandit depuis le point fixe `f` (coin opposé à la poignée). */
function agrandir(o, f, kx, ky) {
  if (o.type === "trait") return { ...o, pts: o.pts.map((p) => p.map((v, i) => (i % 2 ? f[1] + (v - f[1]) * ky : f[0] + (v - f[0]) * kx))) };
  const k = Math.max(0.05, (Math.abs(kx) + Math.abs(ky)) / 2);
  return o.type === "texte" ? { ...o, taille: Math.max(4, Math.min(200, o.taille * k)) } : { ...o, w: o.w * k, h: o.h * k };
}
/** Le point (x, y) touche-t-il l'objet, à `m` points près ? */
function touche(o, x, y, m) {
  if (o.type !== "trait") { const b = boite(o); return x >= b[0] - m && x <= b[2] + m && y >= b[1] - m && y <= b[3] + m; }
  const r = m + o.ep / 2;
  return o.pts.some((p) => {
    for (let i = 0; i < p.length; i += 2) {
      const ax = p[i], ay = p[i + 1], bx = p[i + 2] ?? ax, by = p[i + 3] ?? ay, l = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = l ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l)) : 0;
      if (Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) <= r) return true;
    }
    return false;
  });
}
const FORMES = {
  rect: { label: "Rectangle", pts: (a, b) => [[a[0], a[1], b[0], a[1], b[0], b[1], a[0], b[1], a[0], a[1]]] },
  ovale: { label: "Ovale", pts: (a, b) => { const p = [], cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, rx = (b[0] - a[0]) / 2, ry = (b[1] - a[1]) / 2; for (let i = 0; i < 24; i++) p.push(cx + rx * Math.cos((i * Math.PI) / 12), cy + ry * Math.sin((i * Math.PI) / 12)); return [[...p, p[0], p[1]]]; } },
  fleche: { label: "Flèche", pts: (a, b, ep) => { const an = Math.atan2(b[1] - a[1], b[0] - a[0]), l = Math.min(Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.5, 6 + ep * 3.5), q = (s) => [b[0] - l * Math.cos(an + s), b[1] - l * Math.sin(an + s)]; return [[...a, ...b], [...q(0.5), ...b, ...q(-0.5)]]; } },
  ligne: { label: "Souligner (trait droit)", pts: (a, b) => [[...a, ...b]] },
};

class Annotations {
  constructor(l) {
    this.l = l;
    this.objets = []; this.sauve = this.objets;
    this.passe = []; this.futur = [];
    this.lues = new Set(); // pages dont les annotations de Notes ont été reprises
    this.origine = new Map(); // ref -> objet tel qu'il est dans le fichier
    this.outil = "stylo"; this.forme = "rect"; this.choix = null;
    const r = notes.storage.get("encre", {});
    this.couleur = /^#[0-9a-f]{6}$/.test(r.couleur) ? r.couleur : "#1f56d8";
    this.taille = TAILLES[r.taille] ? r.taille : 1;
    const o = this.barre = document.createElement("div");
    o.className = "cc-outils"; o.hidden = true; o.setAttribute("role", "toolbar"); o.setAttribute("aria-label", "Annoter");
    const b = (a, c, tip, k = "") => `<button type="button" data-o="${a}" class="${k}" data-tip="${tip}" aria-label="${tip}">${c}</button>`;
    o.innerHTML = `${b("choisir", ico("choisir"), "Sélectionner, déplacer")}${b("texte", ico("texte"), "Texte")}${b("stylo", ico("stylo"), "Stylo")}${b("formes", ico("formes"), "Entourer, flèche, souligner")}${b("signature", ico("signature"), "Signature")}${b("gomme", ico("gomme"), "Gomme")}
      <span class="cc-sep"></span>${ENCRES.map(([c, n]) => `<button type="button" class="cc-encre" data-c="${c}" data-tip="${n}" aria-label="${n}"><i style="background:${c}"></i></button>`).join("")}${b("taille", "", "Épaisseur")}
      <span class="cc-sep"></span>${b("poubelle", ico("poubelle"), "Supprimer (Suppr)")}${b("annuler", ico("annuler"), "Annuler (Ctrl+Z)")}${b("refaire", ico("refaire"), "Refaire (Ctrl+Y)")}<span class="cc-esp"></span>${b("garder", "Enregistrer", "Enregistrer (Ctrl+S)", "cc-garder")}`;
    o.addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
    o.addEventListener("click", (e) => {
      const x = e.target.closest("button");
      if (!x) return;
      this.finirTexte();
      if (x.dataset.c) this.encre({ couleur: x.dataset.c }); else this.geste(x.dataset.o, x);
    });
    l.q(".cc-barre").after(o);
    l.vue.addEventListener("pointerdown", (e) => this.appui(e));
    // le clic ne reprend pas le curseur au texte qu'on vient d'ouvrir
    l.vue.addEventListener("mousedown", (e) => { if (this.actif && !e.target.closest(".cc-saisie")) e.preventDefault(); });
    l.vue.addEventListener("pointermove", (e) => this.bouge(e));
    for (const f of ["pointerup", "pointercancel"]) l.vue.addEventListener(f, (e) => this.leve(e));
  }
  get modifie() { return this.objets !== this.sauve || !!this.saisie; }

  /* ---------- mode ---------- */
  async basculer() {
    if (this.actif) { this.finirTexte(); this.actif = false; this.choix = null; this.montrer(); this.redessiner(); return; }
    if (!this.l.doc) return;
    if (this.prepare === undefined) {
      const [perm, info] = await Promise.all([this.l.doc.getPermissions().catch(() => null), this.l.doc.getMetadata().catch(() => null)]);
      this.prepare = !perm || [...perm].includes(this.l.lib.PermissionFlag.MODIFY_ANNOTATIONS);
      this.signe = !!(info && info.info && info.info.IsSignaturesPresent);
      // PDF.js laisse de côté, en dessinant, les annotations reprises ici
      Object.defineProperty(this.l.doc.annotationStorage, "modifiedIds", { configurable: true, get: () => ({ ids: new Set(this.origine.keys()), hash: [...this.origine.keys()].join() }) });
    }
    if (!this.prepare) { notes.ui.alert("La personne qui a fait ce PDF n'autorise pas à l'annoter. Tu peux toujours le lire et le citer.", { title: "PDF protégé" }); return; }
    if (this.signe && !this.dit) { this.dit = true; if (!await notes.ui.confirm("Si tu l'annotes, sa signature électronique pourra être vue comme non valable. Notes enregistrera donc dans une copie : l'original ne changera pas.", { title: "Ce PDF est signé électroniquement", ok: "Annoter une copie" })) { this.dit = false; return; } }
    this.actif = true;
    this.montrer();
    this.l.voir();
    for (const p of this.l.pages) if (p.vu) this.reprendre(p);
  }
  montrer() {
    const r = this.l.racine;
    this.barre.hidden = !this.actif;
    r.classList.toggle("cc-annote", !!this.actif);
    r.dataset.outil = this.outil;
    r.querySelector("[data-a=annoter]").classList.toggle("cc-on", !!this.actif);
    const q = (o) => this.barre.querySelector(`[data-o=${o}]`), sel = this.selection();
    for (const o of ["choisir", "texte", "stylo", "formes", "signature", "gomme"]) { q(o).classList.toggle("cc-on", this.outil === o); q(o).setAttribute("aria-pressed", String(this.outil === o)); }
    for (const b of this.barre.querySelectorAll("[data-c]")) b.classList.toggle("cc-on", b.dataset.c === (sel && sel.couleur ? sel.couleur : this.couleur));
    q("taille").textContent = TAILLES[this.taille][0];
    q("poubelle").disabled = !sel;
    q("annuler").disabled = !this.passe.length;
    q("refaire").disabled = !this.futur.length;
    q("garder").disabled = !this.modifie || !!this.ecrit;
    q("garder").textContent = this.ecrit ? "Enregistrement…" : "Enregistrer";
  }
  geste(o, bouton) {
    if (o === "taille") { this.encre({ taille: (this.taille + 1) % TAILLES.length }); return; }
    if (o === "annuler") { this.remonter(this.passe, this.futur); return; }
    if (o === "refaire") { this.remonter(this.futur, this.passe); return; }
    if (o === "poubelle") { this.supprimer(); return; }
    if (o === "garder") { this.enregistrer(); return; }
    if (o === "signature") { this.signer(); return; }
    if (o === "formes") {
      openMenu(Object.entries(FORMES).map(([k, f]) => ({ label: f.label, check: this.outil === "formes" && this.forme === k, fn: () => { this.forme = k; this.prendre("formes"); } })), bouton, "left");
      return;
    }
    this.prendre(o);
  }
  prendre(o) { this.outil = o; this.tampon = null; if (o !== "choisir") this.choix = null; this.montrer(); this.redessiner(); }
  encre({ couleur = this.couleur, taille = this.taille }) {
    const t = taille !== this.taille, s = this.selection();
    this.couleur = couleur; this.taille = taille;
    notes.storage.set("encre", { couleur, taille });
    // ce qui est sélectionné change aussi
    if (s && s.type !== "image") this.remplacer(s, { ...s, ...(t ? (s.type === "texte" ? { taille: TAILLES[taille][2] } : { ep: TAILLES[taille][1] }) : { couleur }) });
    this.montrer();
  }

  /* ---------- objets et retour en arrière ---------- */
  selection() { return this.actif && this.choix ? this.objets.find((o) => o.cle === this.choix) || null : null; }
  poser(liste, choix = this.choix) { this.passe.push(this.objets); if (this.passe.length > 100) this.passe.shift(); this.futur = []; this.objets = liste; this.choix = choix; this.montrer(); this.redessiner(); }
  ajouter(o) { o = { ...o, cle: Symbol("annotation") }; this.poser([...this.objets, o]); return o; }
  remplacer(o, neuf) { this.poser(this.objets.map((x) => (x === o ? neuf : x))); }
  supprimer() { const s = this.selection(); if (s) this.poser(this.objets.filter((o) => o !== s), null); }
  remonter(de, vers) { if (!de.length) return; vers.push(this.objets); this.objets = de.pop(); this.montrer(); this.redessiner(); }

  /** Reprend les annotations faites par Notes dans une page : elles redeviennent modifiables. */
  async reprendre(p) {
    if (this.lues.has(p.n)) return;
    this.lues.add(p.n);
    p.page ||= await this.l.doc.getPage(p.n);
    const liste = (await p.page.getAnnotations().catch(() => [])).filter((a) => a.titleObj && a.titleObj.str === AUTEUR && a.id && !a.noView && !a.hidden);
    const objets = [];
    let images = null;
    for (const a of liste) {
      const o = { n: p.n, ref: a.id, cle: Symbol("annotation") }, rot = ((a.rotation || 0) % 360 + 360) % 360, [x1, y1, x2, y2] = a.rect;
      const coin = { 0: [x1, y2], 90: [x1, y1], 180: [x2, y1], 270: [x2, y2] }[rot];
      if (a.subtype === "Ink" && a.inkLists.length) Object.assign(o, { type: "trait", pts: a.inkLists.map((l) => [...l]), couleur: hexa(a.color), ep: (a.borderStyle && a.borderStyle.width) || 1 });
      else if (a.subtype === "FreeText" && coin && a.contentsObj.str) Object.assign(o, { type: "texte", a: coin, rot, texte: a.contentsObj.str.replace(/\r\n?/g, "\n"), taille: a.defaultAppearanceData.fontSize, couleur: hexa(a.defaultAppearanceData.fontColor) });
      else if (a.subtype === "Stamp" && coin) {
        images ||= await this.images(p);
        const c = images.get(a.id);
        if (!c) continue;
        Object.assign(o, { type: "image", a: coin, rot, w: rot % 180 ? y2 - y1 : x2 - x1, h: rot % 180 ? x2 - x1 : y2 - y1, url: c });
      } else continue;
      objets.push(o);
    }
    if (this.l.ferme || !objets.length) return;
    for (const o of objets) this.origine.set(o.ref, o);
    // présentes « depuis toujours » : dans tous les états d'annulation
    for (const e of new Set([this.objets, this.sauve, ...this.passe, ...this.futur])) e.unshift(...objets);
    p.vu = null;
    this.l.dessiner([p]);
  }
  /** Images des annotations « Stamp » d'une page, redressées : id -> adresse data:. */
  async images(p) {
    const vp = p.page.getViewport({ scale: 2, rotation: 0 }), c = document.createElement("canvas"), m = new Map(), out = new Map();
    c.width = vp.width; c.height = vp.height;
    await p.page.render({ canvas: c, viewport: vp, isEditing: true, annotationCanvasMap: m }).promise.catch(() => {});
    c.width = 0;
    for (const [id, x] of m) if (x.width && x.height) out.set(id, x.toDataURL());
    return out;
  }

  /* ---------- dessin ---------- */
  redessiner() { for (const p of this.l.pages) if (p.vu) this.dessinerPage(p); }
  /** Calque d'une page (recréé avec elle). */
  dessinerPage(p) {
    if (!p.page) return;
    if (this.actif) this.reprendre(p);
    const la = this.objets.filter((o) => o.n === p.n);
    if (!p.calque) { if (!la.length && !this.actif) return; p.calque = SVG("svg", { class: "cc-ann" }); }
    if (p.calque.parentNode !== p.el) p.el.append(p.calque);
    p.v1 = p.page.getViewport({ scale: 1 });
    p.calque.setAttribute("viewBox", `0 0 ${p.v1.width} ${p.v1.height}`);
    p.calque.setAttribute("preserveAspectRatio", "none");
    const g = SVG("g", { transform: `matrix(${p.v1.transform.join(" ")})` });
    for (const o of la) if (o !== this.cache) g.append(this.forme1(o));
    p.calque.replaceChildren(g);
    const s = this.selection();
    if (s && s.n === p.n && this.outil === "choisir") {
      const b = this.cadre(s, p), u = p.v1.width / Math.max(1, p.el.clientWidth); // un pixel d'écran, en points
      p.calque.append(SVG("rect", { x: b.x - 3 * u, y: b.y - 3 * u, width: b.w + 6 * u, height: b.h + 6 * u, fill: "none", stroke: "#4a7be0", "stroke-width": 1.2 * u, "stroke-dasharray": `${4 * u} ${3 * u}`, "pointer-events": "none" }),
        SVG("circle", { "data-poignee": "1", cx: b.x + b.w + 3 * u, cy: b.y + b.h + 3 * u, r: 6 * u, fill: "#4a7be0", stroke: "#fff", "stroke-width": 1.5 * u, style: "cursor:nwse-resize" }));
    }
  }
  forme1(o) {
    if (o.type === "trait") return SVG("path", { "data-i": "1", d: o.pts.map(chemin).join(""), fill: "none", stroke: o.couleur, "stroke-width": o.ep, "stroke-linecap": "round", "stroke-linejoin": "round" });
    const [d, b] = DIR[o.rot], g = SVG("g", { "data-i": "1", transform: `matrix(${d[0]} ${d[1]} ${b[0]} ${b[1]} ${o.a[0]} ${o.a[1]})` });
    if (o.type === "image") { g.append(SVG("image", { href: o.url, width: o.w, height: o.h, preserveAspectRatio: "none" })); return g; }
    const t = SVG("text", { "font-size": o.taille, fill: o.couleur, "font-family": POLICE });
    o.texte.split("\n").forEach((x, i) => { const s = SVG("tspan", { x: 0, y: o.taille * (1 + 1.35 * i) }); s.textContent = x; t.append(s); });
    g.append(t);
    return g;
  }
  /** Cadre d'un objet tel qu'on le voit dans la page (échelle 1). */
  cadre(o, p) {
    const b = boite(o), [x1, y1] = p.v1.convertToViewportPoint(b[0], b[1]), [x2, y2] = p.v1.convertToViewportPoint(b[2], b[3]);
    return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  }

  /* ---------- souris, doigt, stylet ---------- */
  page(e) {
    // pendant un geste, la cible est toute la vue (pointeur capturé)
    const x = document.elementFromPoint(e.clientX, e.clientY), el = (x && x.closest(".cc-page")) || null;
    return el ? this.l.pages[+el.dataset.n - 1] : null;
  }
  point(p, e) { const r = p.el.getBoundingClientRect(); return p.v1.convertToPdfPoint(((e.clientX - r.left) / r.width) * p.v1.width, ((e.clientY - r.top) / r.height) * p.v1.height); }
  marge(p) { return (6 * p.v1.width) / Math.max(1, p.el.clientWidth); }
  sous(e, p = this.page(e)) {
    if (!p || !p.v1) return null;
    const [x, y] = this.point(p, e), m = this.marge(p);
    return this.objets.filter((o) => o.n === p.n).reverse().find((o) => touche(o, x, y, m)) || null;
  }
  appui(e) {
    if (!this.actif || e.button || this.trait) return;
    if (e.target.closest(".cc-saisie")) return;
    const p = this.page(e);
    if (!p || !p.v1) return;
    // un stylet écrit : la main posée sur l'écran ne dessine pas
    if (e.pointerType === "pen") this.stylet = true; else if (e.pointerType === "touch" && this.stylet) return;
    const ouvert = !!this.saisie;
    this.finirTexte();
    e.preventDefault();
    this.l.vue.focus({ preventScroll: true });
    const a = this.point(p, e), t = { p, a, id: e.pointerId, outil: this.outil };
    if (this.tampon) { this.tamponner(p, a); return; }
    if (this.outil === "texte") { const o = this.sous(e, p); if (o && o.type === "texte") this.ecrire(p.n, null, o); else if (!ouvert) this.ecrire(p.n, a); return; }
    if (this.outil === "choisir") {
      const s = this.selection();
      if (e.target.dataset.poignee && s) { const b = this.cadre(s, p); Object.assign(t, { o: s, base: s, fixe: p.v1.convertToPdfPoint(b.x, b.y), cadre: b, r: p.el.getBoundingClientRect() }); } else {
        const o = this.sous(e, p);
        this.choix = o ? o.cle : null;
        this.montrer(); this.redessiner();
        if (!o) return;
        // double-clic (le calque vient d'être redessiné : pas d'évènement dblclick)
        const vite = this.clic && this.clic.cle === o.cle && e.timeStamp - this.clic.t < 450;
        this.clic = vite ? null : { cle: o.cle, t: e.timeStamp };
        Object.assign(t, { o, base: o, double: vite && o.type === "texte" });
      }
    } else if (this.outil === "stylo") t.pts = [...a];
    else if (this.outil === "gomme") t.avant = this.objets;
    this.trait = t;
    try { this.l.vue.setPointerCapture(e.pointerId); } catch { /* pointeur déjà levé */ }
    if (this.outil === "gomme") this.gommer(e);
    else if (this.outil === "stylo") this.apercu();
  }
  bouge(e) {
    const t = this.trait;
    if (!t || e.pointerId !== t.id) return;
    if (t.outil === "stylo") {
      for (const c of e.getCoalescedEvents && e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e]) { const [x, y] = this.point(t.p, c), n = t.pts.length; if (Math.hypot(x - t.pts[n - 2], y - t.pts[n - 1]) > 0.4) t.pts.push(x, y); }
      this.apercu();
    } else if (t.outil === "formes") { t.b = this.point(t.p, e); this.apercu(); } else if (t.outil === "gomme") this.gommer(e);
    else if (t.o) {
      const b = this.point(t.p, e);
      let neuf;
      if (t.fixe) {
        const c = t.cadre, r = t.r, x = ((e.clientX - r.left) / r.width) * t.p.v1.width, y = ((e.clientY - r.top) / r.height) * t.p.v1.height;
        let kx = Math.max(0.05, (x - c.x) / Math.max(1, c.w)), ky = Math.max(0.05, (y - c.y) / Math.max(1, c.h));
        if (c.w < 6) kx = ky; else if (c.h < 6) ky = kx;
        neuf = t.p.v1.rotation % 180 ? agrandir(t.base, t.fixe, ky, kx) : agrandir(t.base, t.fixe, kx, ky);
      } else { if (Math.hypot(b[0] - t.a[0], b[1] - t.a[1]) < 1 && !t.bouge) return; neuf = deplacer(t.base, b[0] - t.a[0], b[1] - t.a[1]); }
      t.bouge = true;
      if (!t.liste) t.liste = this.objets;
      this.objets = t.liste.map((x) => (x === t.base ? neuf : x));
      this.dessinerPage(t.p);
    }
  }
  leve(e) {
    const t = this.trait;
    if (!t || e.pointerId !== t.id) return;
    this.trait = null;
    if (t.vif) t.vif.remove();
    const trait = (pts) => this.ajouter({ type: "trait", n: t.p.n, pts, couleur: this.couleur, ep: TAILLES[this.taille][1] });
    if (t.outil === "stylo") trait([alleger(t.pts)]);
    else if (t.outil === "formes") { if (t.b && Math.hypot(t.b[0] - t.a[0], t.b[1] - t.a[1]) > 3) trait(FORMES[this.forme].pts(t.a, t.b, TAILLES[this.taille][1])); } else if (t.outil === "gomme") { if (this.objets !== t.avant) { const l = this.objets; this.objets = t.avant; this.poser(l, null); } } else if (t.bouge) { const l = this.objets; this.objets = t.liste; this.poser(l); } else if (t.double) this.ecrire(t.p.n, null, t.o);
  }
  /** Trait en cours : seulement lui est redessiné. */
  apercu() {
    const t = this.trait, pts = t.outil === "stylo" ? [t.pts] : t.b ? FORMES[this.forme].pts(t.a, t.b, TAILLES[this.taille][1]) : null;
    if (!pts || !t.p.calque) return;
    const n = this.forme1({ type: "trait", pts, couleur: this.couleur, ep: TAILLES[this.taille][1] });
    if (t.vif) t.vif.replaceWith(n); else t.p.calque.firstChild.append(n);
    t.vif = n;
  }
  gommer(e) {
    const t = this.trait, p = t.p, b = this.point(p, e), a = t.der || b, m = this.marge(p), k = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / m) || 1;
    t.der = b;
    // geste rapide : tout le chemin depuis le dernier point
    const l = this.objets.filter((o) => { if (o.n !== p.n) return true; for (let i = 1; i <= k; i++) if (touche(o, a[0] + ((b[0] - a[0]) * i) / k, a[1] + ((b[1] - a[1]) * i) / k, m)) return false; return true; });
    if (l.length !== this.objets.length) { this.objets = l; this.dessinerPage(p); }
  }
  touche(e) {
    if (!this.actif || e.target.closest(".cc-saisie")) return false;
    const c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (e.target.closest("input") && !(c && k === "s")) return false;
    if (c && !e.altKey && k === "z") this.geste(e.shiftKey ? "refaire" : "annuler");
    else if (c && !e.altKey && k === "y") this.geste("refaire");
    else if (c && !e.altKey && k === "s") { if (this.modifie) this.enregistrer(); } else if (!c && (e.key === "Delete" || e.key === "Backspace") && this.selection()) this.supprimer();
    else if (e.key === "Escape" && (this.choix || this.tampon || this.outil !== "choisir")) this.prendre("choisir");
    else return false;
    e.preventDefault(); e.stopPropagation();
    return true;
  }

  /* ---------- texte ---------- */
  ecrire(n, a, o) {
    const p = this.l.pages[n - 1], rot = o ? o.rot : p.v1.rotation, taille = o ? o.taille : TAILLES[this.taille][2];
    // le clic donne le milieu de la première ligne
    const [, bas] = DIR[rot], base = o || { type: "texte", n, a: [a[0] - bas[0] * taille * 0.67, a[1] - bas[1] * taille * 0.67], rot, texte: "", taille, couleur: this.couleur };
    const z = document.createElement("textarea");
    z.className = "cc-saisie"; z.rows = 1; z.spellcheck = false; z.value = base.texte; z.setAttribute("aria-label", "Texte à écrire sur la page");
    const e = this.l.echelle, [x, y] = p.v1.convertToViewportPoint(...base.a), tourne = (p.v1.rotation - rot + 360) % 360;
    z.style.cssText = `left:${x * e}px;top:${y * e}px;font-size:${taille * e}px;color:${base.couleur};transform-origin:0 0;${tourne ? `transform:rotate(${tourne}deg);` : ""}`;
    const cadrer = () => { const [w, h] = tailleTexte({ ...base, texte: z.value || "Texte" }); z.style.width = `${(w + taille) * e}px`; z.style.height = `${h * e}px`; };
    cadrer();
    z.addEventListener("input", () => { cadrer(); this.montrer(); });
    z.addEventListener("keydown", (ev) => { ev.stopPropagation(); if (ev.key === "Escape" || (ev.key === "Enter" && ev.ctrlKey)) { ev.preventDefault(); this.finirTexte(); this.l.vue.focus({ preventScroll: true }); } else if (ev.ctrlKey && ev.key.toLowerCase() === "s") { ev.preventDefault(); this.finirTexte(); this.enregistrer(); } });
    z.addEventListener("blur", () => this.finirTexte());
    this.saisie = { z, base, o };
    this.cache = o || null;
    this.dessinerPage(p);
    p.el.append(z);
    z.focus({ preventScroll: true });
  }
  finirTexte() {
    const s = this.saisie;
    if (!s) return;
    this.saisie = null; this.cache = null;
    const texte = s.z.value.replace(/\s+$/, "").replace(/\t/g, "    ").replace(/[\u2009\u202f]/g, "\u00a0");
    s.z.remove();
    if (s.o) { if (!texte) this.poser(this.objets.filter((x) => x !== s.o), null); else if (texte !== s.o.texte) this.remplacer(s.o, { ...s.o, texte }); else this.redessiner(); } else if (texte) this.ajouter({ ...s.base, texte });
    this.montrer();
  }

  /* ---------- signature ---------- */
  /** Signatures retenues sur cet ordinateur (3 au plus) : { traits, w, h } ou { url, w, h }. */
  async signer() {
    const liste = () => notes.storage.get("signatures", []);
    const apercu = (s) => s.url || `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -6 ${s.w + 12} ${s.h + 12}">${s.traits.map((t) => `<path d="${chemin(t)}" fill="none" stroke="#1b1b1f" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`).join("")}</svg>`)}`;
    let traits = [], cours = null, image = null, retenir = true, pris = null;
    const ok = await notes.ui.dialog({
      title: "Ta signature", width: 520,
      actions: [{ label: "Placer sur la page", value: true, primary: true }],
      validate: (v) => !v || !!pris || !!image || traits.length > 0,
      render: (el, fermer) => {
        el.innerHTML = `<div class="cc-sig"><div class="cc-sigs"></div><canvas width="920" height="320" aria-label="Dessine ta signature ici"></canvas>
          <div class="cc-sigl"><span>Dessine-la ici, ou</span><button type="button" data-s="image">choisis une photo de ta signature</button><button type="button" data-s="vide">Effacer</button></div>
          <label class="cc-sigl"><input type="checkbox" checked> La retenir sur cet ordinateur</label></div>`;
        const c = el.querySelector("canvas"), g = c.getContext("2d"), rang = el.querySelector(".cc-sigs");
        const peindre = () => { g.clearRect(0, 0, 920, 320); if (image) { const k = Math.min(880 / image.w, 280 / image.h, 3); g.drawImage(image.el, 460 - (image.w * k) / 2, 160 - (image.h * k) / 2, image.w * k, image.h * k); return; } g.strokeStyle = "#1b1b1f"; g.lineWidth = 5; g.lineCap = g.lineJoin = "round"; for (const t of traits) g.stroke(new Path2D(chemin(t))); };
        const montrerRang = () => {
          rang.replaceChildren(...liste().map((s, i) => {
            const w = document.createElement("span");
            w.innerHTML = '<button type="button" class="cc-sigb" aria-label="Utiliser cette signature"><img alt=""></button><button type="button" class="cc-sigx" aria-label="Oublier cette signature" data-tip="Oublier">✕</button>';
            w.querySelector("img").src = apercu(s);
            w.firstChild.addEventListener("click", () => { pris = s; fermer(true); });
            w.lastChild.addEventListener("click", () => { notes.storage.set("signatures", liste().filter((_, k) => k !== i)); montrerRang(); });
            return w;
          }));
        };
        montrerRang();
        const pt = (e) => { const r = c.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 920, ((e.clientY - r.top) / r.height) * 320]; };
        c.addEventListener("pointerdown", (e) => { if (e.button) return; e.preventDefault(); image = null; cours = pt(e); traits.push(cours); c.setPointerCapture(e.pointerId); peindre(); });
        c.addEventListener("pointermove", (e) => { if (!cours) return; for (const x of e.getCoalescedEvents && e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e]) cours.push(...pt(x)); peindre(); });
        for (const f of ["pointerup", "pointercancel"]) c.addEventListener(f, () => { if (cours) traits[traits.length - 1] = alleger(cours, 0.8); cours = null; peindre(); });
        el.querySelector("[data-s=vide]").addEventListener("click", () => { traits = []; image = null; peindre(); });
        el.querySelector("[data-s=image]").addEventListener("click", async () => { const p = await notes.ui.pickFile({ title: "Choisir une photo de ta signature", label: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }); if (!p) return; try { image = await detourer(await notes.fs.readBytes(p)); traits = []; peindre(); } catch { notes.ui.toast("Cette image est illisible.", "error"); } });
        el.querySelector("input").addEventListener("change", (e) => { retenir = e.target.checked; });
      },
    });
    if (!ok || this.l.ferme) return;
    let s = pris;
    if (!s) {
      if (image) s = { url: image.url, w: image.w, h: image.h };
      else {
        const xs = traits.flatMap((t) => t.filter((_, i) => !(i % 2))), ys = traits.flatMap((t) => t.filter((_, i) => i % 2)), x0 = Math.min(...xs), y0 = Math.min(...ys);
        s = { traits: traits.map((t) => t.map((v, i) => Math.round((v - (i % 2 ? y0 : x0)) * 10) / 10)), w: Math.max(1, Math.max(...xs) - x0), h: Math.max(1, Math.max(...ys) - y0) };
      }
      if (retenir) notes.storage.set("signatures", [s, ...liste()].slice(0, 3));
    }
    this.prendre("signature");
    this.tampon = s;
    notes.ui.toast("Clique à l'endroit où tu veux signer.", "info");
  }
  tamponner(p, a) {
    const s = this.tampon, k = Math.min(150 / s.w, 70 / s.h), [d, b] = DIR[p.v1.rotation], w = s.w * k, h = s.h * k;
    // le clic donne le milieu de la signature
    const coin = [a[0] - (d[0] * w + b[0] * h) / 2, a[1] - (d[1] * w + b[1] * h) / 2];
    this.prendre("choisir");
    const o = s.url ? this.ajouter({ type: "image", n: p.n, a: coin, rot: p.v1.rotation, w, h, url: s.url })
      : this.ajouter({ type: "trait", n: p.n, couleur: this.couleur, ep: 1.6, pts: s.traits.map((t) => { const o2 = []; for (let i = 0; i < t.length; i += 2) o2.push(coin[0] + (d[0] * t[i] + b[0] * t[i + 1]) * k, coin[1] + (d[1] * t[i] + b[1] * t[i + 1]) * k); return o2; }) });
    this.choix = o.cle;
    this.montrer(); this.redessiner();
  }

  /* ---------- enregistrer ---------- */
  /** Le PDF avec ses annotations : l'original, suivi des ajouts. */
  async octets() {
    const st = this.l.doc.annotationStorage, vider = () => { for (const [k] of [...st]) st.remove(k); };
    vider();
    let k = 0;
    const mettre = (v) => st.setValue(`pdfjs_internal_editor_${k++}`, { user: AUTEUR, date: new Date(), ...v });
    const r2 = (b) => b.map(arrondi);
    try {
      for (const [ref, o] of this.origine) if (!this.objets.includes(o) && !this.objets.some((x) => x.ref === ref && x.type === "image")) mettre({ id: ref, deleted: true, pageIndex: o.n - 1 });
      for (const o of this.objets) {
        if (o.ref && this.origine.get(o.ref) === o) continue; // déjà dans le fichier, inchangé
        const v = { pageIndex: o.n - 1, rect: r2(boite(o)), rotation: o.rot || 0 };
        if (o.type === "trait") mettre({ ...v, annotationType: 15, color: rvb(o.couleur), opacity: 1, thickness: o.ep, paths: { lines: o.pts.map((p) => courbe(p.map(arrondi))), points: o.pts.map((p) => p.map(arrondi)) } });
        else if (o.type === "texte" && AILLEURS.test(o.texte)) { const [w, h] = tailleTexte(o); mettre({ ...v, annotationType: 13, bitmapId: `image_${k}`, bitmap: await this.photo(o, w, h) }); } else if (o.type === "texte") mettre({ ...v, annotationType: 3, color: rvb(o.couleur), fontSize: arrondi(o.taille), value: o.texte });
        else if (o.ref) mettre({ ...v, annotationType: 13, id: o.ref });
        else mettre({ ...v, annotationType: 13, bitmapId: `image_${k}`, bitmap: await createImageBitmap(await (await fetch(o.url)).blob()) });
      }
      if (!k) return await this.l.doc.getData();
      return await this.l.doc.saveDocument();
    } finally { vider(); }
  }
  /** Texte dessiné (≤, α, →, émojis…) : les autres lecteurs n'ont pas ces lettres dans leur police. */
  photo(o, w, h) {
    const c = document.createElement("canvas"), k = 4, g = c.getContext("2d");
    c.width = Math.ceil(w * k); c.height = Math.ceil(h * k);
    g.scale(k, k);
    g.font = `${o.taille}px ${POLICE}`; g.fillStyle = o.couleur;
    o.texte.split("\n").forEach((x, i) => g.fillText(x, 0, o.taille * (1 + 1.35 * i)));
    return createImageBitmap(c);
  }
  /** Le résultat est relu avant d'être écrit : même nombre de pages, toutes les annotations là. */
  async verifier(octets) {
    const t = this.l.lib.getDocument({ data: octets.slice(), password: this.l.motDePasse, ...this.l.options });
    try {
      const d = await t.promise;
      if (d.numPages !== this.l.doc.numPages) return false;
      for (const n of new Set([...this.lues])) {
        const la = (await (await d.getPage(n)).getAnnotations()).filter((a) => a.titleObj && a.titleObj.str === AUTEUR).length;
        if (la < this.objets.filter((o) => o.n === n).length) return false;
      }
      return true;
    } catch { return false; } finally { t.destroy(); }
  }
  /** Où enregistrer : une copie « nom (annoté).pdf » d'habitude, ou ce fichier. Renvoie faux si on renonce ou si ça rate. */
  async enregistrer() {
    this.finirTexte();
    if (this.ecrit) return this.ecrit;
    if (!this.modifie) return true;
    if (!this.cible) {
      const deja = /\(annoté( \d+)?\)\.pdf$/i.test(this.l.nom), meme = { label: "Dans ce fichier", value: "meme" }, copie = { label: "Dans une copie", value: "copie" };
      if (this.signe) this.cible = await this.copieLibre();
      else {
        const nom = await this.copieLibre();
        const c = await notes.ui.dialog({
          title: "Où enregistrer ?", width: 480,
          render: (el) => { el.innerHTML = '<p></p>'; el.firstChild.textContent = deja ? `« ${this.l.nom} » sera mis à jour. L'ancienne version ira dans la Corbeille.` : `Dans une copie, « ${nomDe(nom)} », rangée à côté : l'original ne change pas. Ou dans ce fichier : l'original ira dans la Corbeille.`; },
          actions: deja ? [copie, { ...meme, primary: true }] : [meme, { ...copie, primary: true }],
        });
        if (!c) return false;
        this.cible = c === "meme" ? this.l.chemin : nom;
      }
    }
    this.ecrit = this.ecrireFichier().finally(() => { this.ecrit = null; this.montrer(); });
    this.montrer();
    return this.ecrit;
  }
  async copieLibre() {
    const [, base] = /^(.*?)(?: \(annoté(?: \d+)?\))?\.pdf$/i.exec(this.l.chemin) || [null, this.l.chemin];
    for (let i = 1; ; i++) { const p = `${base} (annoté${i > 1 ? ` ${i}` : ""}).pdf`; if (!await notes.fs.exists(p) || i > 99) return p; }
  }
  async ecrireFichier() {
    const etat = this.objets;
    try {
      const o = await this.octets();
      if (!await this.verifier(o)) throw new Error("ce PDF ne peut pas être annoté correctement (il est peut-être abîmé)");
      await notes.fs.replaceBytes(this.cible, o);
      this.sauve = etat;
      notes.ui.toast(`Enregistré : ${nomDe(this.cible)}`, "ok");
      return true;
    } catch (e) {
      console.warn("PDF", e);
      const texte = typeof e === "string" ? e : (e && e.message) || "";
      this.cible = null;
      await notes.ui.alert(`Rien n'a été changé : ${texte.charAt(0).toLowerCase() + texte.slice(1)}`, { title: "Le PDF n'a pas pu être enregistré" });
      return false;
    }
  }
  /** Avant de fermer : vrai = on peut fermer. */
  async quitter() {
    this.finirTexte();
    if (this.ecrit) await this.ecrit;
    if (!this.modifie) return true;
    const c = await notes.ui.dialog({
      title: "Garder tes annotations ?", width: 440,
      render: (el) => { el.innerHTML = "<p></p>"; el.firstChild.textContent = `« ${this.l.nom} » a des annotations qui ne sont pas enregistrées.`; },
      actions: [{ label: "Ne pas garder", value: "non", danger: true }, { label: "Enregistrer", value: "oui", primary: true }],
    });
    return c === "non" || (c === "oui" && await this.enregistrer());
  }
}
/** Image d'une signature : réduite, fond blanc enlevé, bords vides coupés -> { url, w, h, el }. */
async function detourer(octets) {
  const b = await createImageBitmap(new Blob([octets])), k = Math.min(1, 900 / Math.max(b.width, b.height));
  const c = document.createElement("canvas"), w = c.width = Math.max(1, Math.round(b.width * k)), h = c.height = Math.max(1, Math.round(b.height * k)), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(b, 0, 0, w, h);
  const im = g.getImageData(0, 0, w, h), d = im.data;
  let clair = 0, trou = false;
  for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 250) trou = true; clair = Math.max(clair, Math.min(d[i], d[i + 1], d[i + 2])); }
  let x1 = w, y1 = h, x2 = -1, y2 = -1;
  for (let i = 0; i < d.length; i += 4) {
    // papier (clair) -> transparent, encre -> opaque
    if (!trou) d[i + 3] = Math.max(0, Math.min(255, ((clair - 28 - Math.min(d[i], d[i + 1], d[i + 2])) / Math.max(40, clair * 0.4)) * 255));
    if (d[i + 3] > 40) { const x = (i / 4) % w, y = Math.floor(i / 4 / w); x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y); }
  }
  if (x2 < x1) throw new Error("vide");
  g.putImageData(im, 0, 0);
  const f = document.createElement("canvas"), kf = Math.min(1, 500 / (x2 - x1 + 1));
  f.width = Math.max(1, Math.round((x2 - x1 + 1) * kf)); f.height = Math.max(1, Math.round((y2 - y1 + 1) * kf));
  f.getContext("2d").drawImage(c, x1, y1, x2 - x1 + 1, y2 - y1 + 1, 0, 0, f.width, f.height);
  return { url: f.toDataURL("image/png"), w: f.width, h: f.height, el: f };
}

function montrerPdf(l) {
  const c = notes.side.current();
  const h = notes.side.open({
    title: l.nom, icon: "fileText", el: l.racine, place: c ? undefined : place(),
    actions: [{ icon: "external", label: "Ouvrir avec l'application de l'ordinateur", run: () => notes.fs.openExternal(l.chemin) }],
    onClose: () => { if (pdf === l) pdf = null; retenir(null); quitterPdf(l); },
  });
  pdf = l;
  teinte();
  retenir({ pdf: l.chemin });
  return h;
}
/** Volet fermé : annotations pas enregistrées → on demande, et « Annuler » rouvre le volet comme il était. */
async function quitterPdf(l) {
  if (l.ann.modifie) {
    const page = l.page;
    if (!await l.ann.quitter()) { montrerPdf(l); l.dimensionner(); l.aller(page); l.vue.focus({ preventScroll: true }); return; }
  }
  l.fermer();
}
async function ouvrirPdf(chemin, page) {
  if (pdf && pdf.chemin === chemin && !pdf.ferme) { if (page) pdf.aller(page); return; }
  const l = new Lecteur(chemin, page || notes.storage.get("pages", {})[chemin]), h = montrerPdf(l);
  try { await l.ouvrir(); } catch (e) {
    if (l.ferme) return;
    if (l.annule) { h.close(); return; }
    console.warn("PDF", e);
    const m = document.createElement("div");
    m.className = "cc-msg";
    m.textContent = e && e.name === "InvalidPDFException" ? "Ce fichier est abîmé, ou ce n'est pas un PDF." : `Ce PDF n'a pas pu être ouvert. ${typeof e === "string" ? e : (e && e.message) || ""}`;
    l.vue.replaceChildren(m);
  }
}
const teinte = () => { if (pdf) pdf.racine.classList.toggle("cc-sombre", notes.settings.get("sombre") && notes.themes.isDark()); };
notes.themes.onChange(teinte);
notes.settings.onChange(teinte);

/* ------------------------------ où l'appeler ------------------------------ */
notes.viewers.register({ id: "pdf", extensions: ["pdf"], open: (chemin, { page } = {}) => ouvrirPdf(chemin, page) });
notes.menus.add("tab", (o) => ({ label: "Ouvrir à côté", icon: "columns", run: () => ouvrirNote(o.id) }));
notes.menus.add("tree", (o) => {
  if (o.dir) return null;
  if (o.ext === "pdf") return { label: "Lire à côté de la note", icon: "columns", run: () => ouvrirPdf(o.path) };
  if (!/^(md|markdown|txt|docx?|rtf|xlsx?|json|js|ts|py|java|c|cpp|h|cs|rs|go|html|css|sql|csv|log|xml|ya?ml|toml|ini|sh|ps1|php)$/.test(o.ext)) return null;
  return {
    label: "Ouvrir à côté", icon: "columns",
    run: async () => {
      // le fichier devient une note, puis passe de l'autre côté : celle qu'on lisait reste à sa place
      const avant = notes.editor.note();
      const n = await notes.project.open(o.path);
      if (!n || !avant || avant.id === n.id) return;
      await notes.notes.open(avant.id);
      await ouvrirNote(n.id);
    },
  };
});
notes.side.onTabDrop((id, cote) => ouvrirNote(id, cote));
notes.toolbar.add({ id: "cote", icon: "columns", tooltip: "Mettre une note ou un PDF à côté (Ctrl+Alt+V)", onClick: choisir });
notes.commands.register("choisir", "Côte à côte : mettre une note ou un PDF à côté…", choisir, { key: "Ctrl+Alt+V" });
notes.commands.register("changer", "Côte à côte : passer de l'autre côté", changer, { key: "Ctrl+Alt+Shift+V" });
notes.commands.register("fermer", "Côte à côte : fermer le volet", () => notes.side.close());

notes.on("start", async () => {
  const v = notes.settings.get("retenir") && notes.storage.get("ouvert");
  if (!v) return;
  const n = notes.editor.note();
  if (v.pdf) { if (await notes.fs.exists(v.pdf)) await ouvrirPdf(v.pdf); else retenir(null); } else if (v.note && n && n.id !== v.note && notes.notes.list().some((x) => x.id === v.note)) await ouvrirNote(v.note);
});
notes.commands.register("annoter", "Côte à côte : annoter le PDF (écrire, entourer, signer)", () => { if (pdf) pdf.ann.basculer(); else choisir(); });
notes.window.onClosing(async () => !pdf || !pdf.ann.modifie || pdf.ann.quitter());
function deactivate() { arret = true; }
