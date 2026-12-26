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
  }
  async ouvrir() {
    const { lib, options } = await notes.lib("pdfjs");
    this.lib = lib;
    const data = await notes.fs.readBytes(this.chemin);
    if (this.ferme) return;
    const t = this.tache = lib.getDocument({ data, ...options });
    t.onPassword = async (suite, raison) => {
      const m = await notes.ui.prompt(raison === 2 ? "Ce n'est pas le bon mot de passe. Réessaie." : "Ce PDF est protégé par un mot de passe.", { title: this.nom, type: "password", ok: "Ouvrir" });
      if (m == null || this.ferme) { this.annule = true; t.destroy(); } else suite(m);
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
    else if (a === "large") { this.zoom = 0; this.dimensionner(); } else if (a === "citer") this.citer();
  }
  touche(e) {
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

async function ouvrirPdf(chemin, page) {
  if (pdf && pdf.chemin === chemin && !pdf.ferme) { if (page) pdf.aller(page); return; }
  const l = new Lecteur(chemin, page || notes.storage.get("pages", {})[chemin]);
  const c = notes.side.current();
  const h = notes.side.open({
    title: l.nom, icon: "fileText", el: l.racine, place: c ? undefined : place(),
    actions: [{ icon: "external", label: "Ouvrir avec l'application de l'ordinateur", run: () => notes.fs.openExternal(chemin) }],
    onClose: () => { l.fermer(); if (pdf === l) pdf = null; retenir(null); },
  });
  pdf = l;
  teinte();
  retenir({ pdf: chemin });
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
function deactivate() { arret = true; }
