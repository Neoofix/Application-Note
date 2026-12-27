/* ================== Décors de saison ==================
   Page d'accueil (`#empty`) décorée et jouable : Noël pendant tout le mois de décembre (noel.js),
   Halloween pendant 3 jours, du 30 octobre au 1er novembre (halloween.js). Dessins en pixel art (pixel.js),
   mouvements calculés par un vrai moteur physique (physique.js). Ici : les dates, les
   deux <canvas> (derrière et devant le contenu), la souris, le chapeau du logo et les réglages
   (Paramètres › Apparence, et en haut de l'onglet Général pendant la saison ; localStorage `notes.saison`).
   Rien ne tourne quand la page d'accueil n'est pas visible. Animations coupées (`persoStill`) :
   décor fixe, seul ce que l'utilisateur bouge s'anime. Jamais rien sur les notes elles-mêmes. */

ICONS.snow = '<path d="M12 2v20M3.3 7l17.4 10M20.7 7 3.3 17M9.5 3.5 12 6l2.5-2.5M9.5 20.5 12 18l2.5 2.5M3 10.5l3.4-.9-.9-3.4M21 13.5l-3.4.9.9 3.4M21 10.5l-3.4-.9.9-3.4M3 13.5l3.4.9-.9 3.4"/>';
ICONS.pumpkin = '<path d="M12 7c-1.5-1.3-4-1.3-5.5 0C3.5 8 2.5 11 3 14.5 3.5 18 6 20.5 8.5 20c1.3.7 5.7.7 7 0 2.5.5 5-2 5.5-5.5.5-3.5-.5-6.5-3.5-7.5-1.5-1.3-4-1.3-5.5 0Z"/><path d="M12 7c0-2 .5-3.5 2.5-4.5M7.5 11.5l1.5 2H6.5ZM16.5 11.5l1 2H15ZM8 16.5c2.5 1.3 5.5 1.3 8 0"/>';

const SEASONS = {
  noel: {
    label: "Noël", icon: "snow",
    active: (d) => d.getMonth() === 11,
    hello: ["C'est Noël dans Notes : il neige sur la page d'accueil !", "Voir la neige"],
    hat: pxSvg(["......RRRRRR........", "....RRRRRRRRRR......", "...RRRRRRRRRRRr.....", "..RRRRRRRRRRRrrr....", "..RRRRRRRRRRrrrrr...", ".RRRRRRRRRRRr..rr...", ".RRRRRRRRRRRRr.WWW..", ".RRRRRRRRRRRRr.WWWw.", "RRRRRRRRRRRRRRrWWWw.", ".WWWWWWWWWWWWWW.ww..", "WWWWWWWWWWWWWWWW....", "WWWWWWWWWWWWWWWw....", ".wwwwwwwwwwwwww....."]),
  },
  halloween: {
    label: "Halloween", icon: "pumpkin",
    active: (d) => (d.getMonth() === 9 && d.getDate() >= 30) || (d.getMonth() === 10 && d.getDate() === 1),
    hello: ["C'est Halloween dans Notes : la page d'accueil est hantée…", "Aller voir"],
    hat: pxSvg(["...........pp........", "..........PPPp.......", ".........PPPpp.......", ".........PPPp........", "........PPPPp........", "........PPPPpp.......", ".......PPPPPPp.......", ".......PPPPPPpp......", "......PPPPPPPPp......", "......OOOYYYOOo......", "......OOOYpYOOo......", ".....PPPPYYYPPPp.....", ".PPPPPPPPPPPPPPPPPp..", "PPPPPPPPPPPPPPPPPPPPp", "..ppppppppppppppppp.."]),
  },
};

const saison = {
  id: null, scene: null, force: null, h: null,
  prefs: (() => { try { return { noel: true, halloween: true, ...(JSON.parse(localStorage.getItem("notes.saison") || "{}") || {}) }; } catch { return { noel: true, halloween: true }; } })(),
  raf: 0, last: 0, seen: false, blurred: 0, back: null, front: null, home: null, lastNote: null,
};
function saisonSave() { try { localStorage.setItem("notes.saison", JSON.stringify(saison.prefs)); } catch { /* stockage plein : tant pis */ } }
/** Saison du jour (ou celle qu'on essaie depuis les Paramètres), ou null. */
function saisonNow(d = new Date()) {
  if (saison.force) return saison.force;
  return Object.keys(SEASONS).find((k) => saison.prefs[k] !== false && SEASONS[k].active(d)) || null;
}

/* ---------- outils donnés aux décors ---------- */
/** Ce que voit un décor : taille, couleurs du thème, éléments de la page, souris, petite mémoire. */
function saisonHost(id) {
  return {
    w: 0, h: 0, dark: true, accent: "#ffcf3f", still: false,
    /** Boîtes des boutons, du logo et du texte, dans le repère du dessin. */
    buttons: [], logo: null,
    mouse: { x: -999, y: -999, in: false },
    rnd: (a, b) => a + Math.random() * (b - a),
    /** Mémoire du décor, gardée jusqu'à la fin de la saison (repart de zéro l'année suivante). */
    data: (() => {
      const m = saison.prefs["_" + id], y = new Date().getFullYear();
      return m && typeof m === "object" && m.year === y ? m : { year: y };
    })(),
    save() { saison.prefs["_" + id] = this.data; saisonSave(); },
    hint(text) { const p = el.empty.querySelector(".sz-hint"); if (p && p.textContent !== text) { p.textContent = text; saisonRects(); } },
    /** Le logo tremble (touché par une boule de neige, une citrouille…). */
    knock(dir) {
      el.empty.querySelector(".sz-logo")?.animate([{ transform: "none" }, { transform: `translateX(${dir * 9}px) rotate(${dir * 11}deg)` }, { transform: `translateX(${-dir * 5}px) rotate(${-dir * 6}deg)` }, { transform: "none" }], { duration: 620, easing: "ease-out" });
    },
  };
}
/* ---------- palette d'outils, commune aux deux décors ---------- */
const SZ_ICONES = {
  main: ["...hh....", "..hWWh...", "..hWWh...", "..hWWhhh.", ".hhWWWWWh", "hWhWWWWWh", "hWWWWWWWh", ".hWWWWWh.", "..hhhhh.."],
  annuler: ["...H.....", "..HH.....", ".HHHHHH..", "HHHHHHHH.", ".HH...HH.", "..H....HH", ".......HH", "......HH.", "...HHHH.."],
  photo: ["..HHHH...", "HHHHHHHHH", "HHHwwwHYH", "HHwUUUwHH", "HHwUWUwHH", "HHwUUUwHH", "HHHwwwHHH", "HHHHHHHHH"],
  vider: ["...rrr...", ".RRRRRRR.", ".........", ".HHHHHHH.", ".HhHhHhH.", ".HhHhHhH.", ".HhHhHhH.", ".HhHhHhH.", "..HHHHH.."],
};
function saisonBar(box, label, tools, choose) {
  box.setAttribute("role", "toolbar"); box.setAttribute("aria-label", label);
  for (const [k, l] of tools) { const b = document.createElement("button"); b.type = "button"; b.dataset.k = k; b.dataset.tip = l; b.setAttribute("aria-label", l); b.appendChild(pxCanvas(26, 26)); box.appendChild(b); }
  box.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) choose(b.dataset.k); });
}
function saisonIcons(bar, tool, icon, canUndo) {
  for (const b of bar.children) {
    const k = b.dataset.k, c = b.firstChild.getContext("2d"), s = SZ_ICONES[k] ? pxSprite(SZ_ICONES[k]) : icon(k);
    c.clearRect(0, 0, 26, 26); c.imageSmoothingEnabled = false;
    const q = Math.min(3, Math.max(1, Math.floor(26 / Math.max(s.width, s.height)))), w = s.width * q, hh = s.height * q; // agrandi d'un nombre entier : reste net
    c.drawImage(s, Math.floor((26 - w) / 2), Math.floor((26 - hh) / 2), w, hh);
    const on = k === tool; b.classList.toggle("on", on);
    if (["annuler", "photo", "vider"].includes(k)) b.disabled = k === "annuler" && !canUndo; else b.setAttribute("aria-pressed", on);
  }
}
/** Le dessin (une `pxScreen`) enregistré en PNG, agrandi 4 fois. */
async function saisonPhoto(screen, title) {
  const c = pxCanvas(screen.W * 4, screen.H * 4), x = c.getContext("2d");
  x.fillStyle = persoHex(persoCssRgb(getComputedStyle(document.body).backgroundColor) || [24, 24, 28]); x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingEnabled = false; x.drawImage(screen.cv, 0, 0, c.width, c.height);
  try {
    const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
    const path = await invoke("save_drawing", { title, ext: "png", bytes: [...new Uint8Array(await blob.arrayBuffer())] });
    if (path) toast(`Enregistré : ${fileName(path)}`, "ok", { label: "Afficher", fn: () => invoke("show_in_folder", { path }) });
  } catch (e) { toast(String(e.message || e), "error"); }
}

/* ---------- place, taille, couleurs ---------- */
/** Où sont les boutons et le logo dans le dessin. */
function saisonRects() {
  const h = saison.h;
  if (!h || el.empty.hidden) return;
  const box = el.empty.getBoundingClientRect();
  const rel = (n) => { const r = n.getBoundingClientRect(); return { x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height }; };
  h.buttons = [...el.empty.querySelectorAll(".empty-actions .btn")].map(rel);
  h.logo = rel(el.empty.querySelector(".empty-logo"));
}
/** Hasard toujours pareil (étoiles à la même place à chaque dessin). */
const szNoise = (i) => { const v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };
function saisonMeasure() {
  const h = saison.h;
  if (!h) return;
  const box = el.empty.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const dpr = Math.min(2, devicePixelRatio || 1);
  saisonRects();
  h.dark = document.documentElement.classList.contains("dark");
  h.still = persoStill();
  const probe = document.createElement("i");
  probe.style.cssText = "display:none;color:var(--accent)";
  document.documentElement.appendChild(probe);
  const c = persoCssRgb(getComputedStyle(probe).color);
  probe.remove();
  h.accent = c ? persoHex(c.map((v) => Math.max(0, Math.min(255, v)))) : "#ffcf3f";
  const w = Math.round(box.width), hh = Math.round(box.height), resized = w !== h.w || hh !== h.h;
  h.w = w; h.h = hh;
  for (const cv of [saison.back, saison.front]) {
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(hh * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); }
    cv.getContext("2d").setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  saison.scene.resize(resized);
  saisonWake();
}
/* ---------- boucle ---------- */
function saisonDraw() {
  const { h, scene } = saison, b = saison.back.getContext("2d"), f = saison.front.getContext("2d");
  b.clearRect(0, 0, h.w, h.h);
  f.clearRect(0, 0, h.w, h.h);
  scene.back(b);
  scene.front(f);
}
function saisonFrame(now) {
  saison.raf = 0;
  if (!saison.scene || !saison.seen || document.hidden) return;
  const dt = Math.min(0.034, Math.max(0.001, (now - saison.last) / 1000));
  saison.last = now;
  try { saison.scene.step(dt); saisonDraw(); }
  catch (e) { console.warn("Décor de saison arrêté :", e); saisonStop(); return; }
  // fenêtre laissée de côté depuis un moment : le décor se met en pause (batterie)
  const paused = saison.blurred && now - saison.blurred > 20000;
  if (!paused && ((!saison.h.still && !saison.scene.calm) || saison.scene.busy())) saison.raf = requestAnimationFrame(saisonFrame);
}
function saisonWake() {
  if (saison.raf || !saison.scene || !saison.seen || document.hidden) return;
  saison.last = performance.now();
  saison.raf = requestAnimationFrame(saisonFrame);
}

/* ---------- installer / retirer ---------- */
function saisonLogo(img, cls, hat) {
  let w = img.parentElement;
  if (!w.classList.contains("sz-logo")) {
    if (!hat) return null;
    w = document.createElement("span");
    w.className = "sz-logo " + cls;
    img.replaceWith(w);
    w.appendChild(img);
  }
  w.querySelector("svg")?.remove();
  if (hat) w.insertAdjacentHTML("beforeend", hat); else { w.replaceWith(img); return null; }
  return w;
}
function saisonStop() {
  cancelAnimationFrame(saison.raf);
  saison.raf = 0;
  saison.id = null; saison.scene = null; saison.h = null; saison.seen = false;
  for (const o of ["io", "ro", "mo"]) { saison[o]?.disconnect(); saison[o] = null; }
  saison.back?.remove(); saison.front?.remove();
  saison.back = saison.front = null;
  el.empty.querySelector(".sz-hint")?.remove();
  el.empty.querySelector(".sz-tools")?.remove();
  el.empty.classList.remove("sz", "sz-grab", "sz-hold", "sz-hand", "sz-draw", "sz-calm");
  saisonLogo(document.querySelector(".brand-logo"), "small", null);
  saisonLogo(el.empty.querySelector(".empty-logo"), "big", null);
}
function saisonApply() {
  const id = saisonNow();
  if (id === saison.id) return;
  if (saison.id) saisonStop();
  if (!id) return;
  if (!window.Matter) { // moteur physique chargé à la première utilisation
    if (!saison.loading) { saison.loading = true; phyLoad().then(() => { saison.loading = false; saisonApply(); }, (e) => { saison.loading = false; console.warn("Décor de saison :", e.message); }); }
    return;
  }
  const s = SEASONS[id];
  saison.id = id;
  // logos
  const brand = saisonLogo(document.querySelector(".brand-logo"), "small", s.hat);
  brand.classList.add("on");
  brand.tabIndex = 0;
  brand.setAttribute("role", "button");
  brand.setAttribute("aria-label", "Page d'accueil");
  brand.dataset.tip = "Page d'accueil";
  brand.addEventListener("click", saisonHome);
  brand.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); saisonHome(); } });
  saisonLogo(el.empty.querySelector(".empty-logo"), "big", s.hat);
  // dessins : décoratifs, invisibles pour les lecteurs d'écran
  for (const k of ["back", "front"]) {
    const c = document.createElement("canvas");
    c.className = "sz-" + k;
    c.setAttribute("aria-hidden", "true");
    saison[k] = c;
    if (k === "back") el.empty.prepend(c); else el.empty.appendChild(c);
  }
  const p = document.createElement("p");
  p.className = "sz-hint";
  el.empty.querySelector(".empty-keys").after(p);
  el.empty.classList.add("sz");
  saison.h = saisonHost(id);
  saison.scene = id === "noel" ? noelScene(saison.h) : halloweenScene(saison.h);
  el.empty.classList.toggle("sz-calm", !!saison.scene.calm);
  if (saison.scene.mount) { // palette d'outils du décor
    const bar = document.createElement("div");
    bar.className = "sz-tools";
    saison.scene.mount(bar);
    el.empty.appendChild(bar);
  }
  saison.io = new IntersectionObserver((r) => {
    const on = r[r.length - 1].isIntersecting;
    if (on === saison.seen) return;
    saison.seen = on;
    if (on) { saisonMeasure(); setTimeout(saisonRects, 600); } else saisonRelease(); // 600 ms : fin de l'animation d'arrivée
  });
  saison.io.observe(el.empty);
  saison.ro = new ResizeObserver(() => { if (saison.seen) saisonMeasure(); });
  saison.ro.observe(el.empty);
  saison.ro.observe(el.empty.querySelector(".empty-actions"));
  // thème, couleur principale, animations : tout passe par <html> (ou la feuille des thèmes)
  let wait = 0;
  saison.mo = new MutationObserver(() => { clearTimeout(wait); wait = setTimeout(() => { if (saison.seen) saisonMeasure(); }, 60); });
  saison.mo.observe(document.documentElement, { attributes: true });
}

/* ---------- souris ---------- */
const saisonPos = (e) => { const b = el.empty.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
function saisonCursor(kind) {
  for (const k of ["grab", "hold", "hand", "draw"]) el.empty.classList.toggle("sz-" + k, kind === k);
}
function saisonRelease() {
  if (!saison.pointer) return;
  saison.pointer = null;
  saison.scene?.up();
  saisonCursor(null);
}
el.empty.addEventListener("pointerdown", (e) => {
  if (!saison.scene || saison.pointer != null || (e.button !== 0 && !(e.button === 2 && saison.scene.right)) || e.target.closest("button, .sz-tools")) return;
  const [x, y] = saisonPos(e), m = saison.h.mouse;
  Object.assign(m, { x, y, in: true });
  e.preventDefault(); // ni sélection de texte ni glisser d'image
  if (saison.scene.down(x, y, e.button)) { saison.pointer = e.pointerId; saisonCursor("hold"); }
  saisonWake();
});
addEventListener("pointermove", (e) => {
  if (!saison.scene || !saison.seen) return;
  if (saison.pointer != null && e.pointerId !== saison.pointer) return;
  const [x, y] = saisonPos(e), { h, scene } = saison, held = saison.pointer != null;
  Object.assign(h.mouse, { x, y, in: held || el.empty.contains(e.target), ui: !held && !!e.target.closest?.("button, .sz-tools") });
  if (held) scene.move(x, y);
  else if (h.mouse.in) saisonCursor(h.mouse.ui ? null : scene.over(x, y));
  if (held || h.still || scene.calm) saisonWake();
});
for (const t of ["pointerup", "pointercancel"]) addEventListener(t, (e) => { if (saison.pointer != null && e.pointerId === saison.pointer) { saisonRelease(); saisonWake(); } });
el.empty.addEventListener("contextmenu", (e) => { if (saison.scene?.right) e.preventDefault(); }); // clic droit = creuser
el.empty.addEventListener("wheel", (e) => { if (saison.scene?.wheel && !e.ctrlKey && e.deltaY && !e.target.closest(".sz-tools")) { saison.scene.wheel(e.deltaY); saisonWake(); } }, { passive: true });
el.empty.addEventListener("dblclick", (e) => { if (saison.scene?.dbl && !e.target.closest("button")) { saison.scene.dbl(...saisonPos(e)); saisonWake(); } });
el.empty.addEventListener("pointerover", (e) => {
  const b = e.target.closest(".empty-actions .btn");
  if (b && saison.scene?.shake && !b.contains(e.relatedTarget)) { saison.scene.shake([...b.parentElement.children].indexOf(b)); saisonWake(); }
});
addEventListener("blur", () => { saison.blurred = performance.now(); saisonRelease(); });
addEventListener("focus", () => { saison.blurred = 0; saisonApply(); saisonWake(); });
document.addEventListener("visibilitychange", saisonWake);
addEventListener("notes-theme", () => { if (saison.seen) setTimeout(saisonMeasure, 30); });

/* ---------- page d'accueil ---------- */
/** Clic sur le logo : page d'accueil ; encore un clic : retour à la note. */
async function saisonHome() {
  noteToFront();
  if (el.empty.hidden) {
    saison.lastNote = state.activeId;
    await flush();
    closeEditor();
    if (typeof tabsRender === "function") tabsRender();
  } else if (saison.lastNote != null && state.notes.some((n) => n.id === saison.lastNote)) await selectNote(saison.lastNote);
}
{
  // une note s'ouvre : fin de l'essai lancé depuis les Paramètres ; l'accueil s'affiche : la date a pu changer
  const shown = showEditor;
  showEditor = function (show) {
    if (show && saison.force) saison.force = null;
    const r = shown(show);
    saisonApply();
    return r;
  };
}
async function saisonTry(id) {
  settingsPanel?.close?.();
  noteToFront();
  if (el.empty.hidden) await saisonHome();
  saison.force = id;
  await phyLoad().catch(() => {});
  saisonApply();
}
/** Une fois par saison : dire que la page d'accueil est décorée (pas pendant la visite ni une fenêtre). */
function saisonHello(tries = 0) {
  const id = saisonNow(), key = id && id + "-" + new Date().getFullYear();
  if (!id || saison.prefs.vu === key) return;
  if (el.empty.hidden && (document.querySelector(".tour") || el.modalRoot.children.length)) { if (tries < 60) setTimeout(() => saisonHello(tries + 1), 5000); return; }
  saison.prefs.vu = key;
  saisonSave();
  const [text, label] = SEASONS[id].hello;
  if (el.empty.hidden && state.settings.confirmations) toast(text, "info", { label, fn: () => { if (el.empty.hidden) saisonHome(); } });
}
{
  const begin = notesPlusStart;
  notesPlusStart = function (boot) { const r = begin(boot); saisonApply(); setTimeout(saisonHello, 4000); return r; };
}
setInterval(saisonApply, 10 * 60 * 1000); // Notes laissée ouverte à minuit

/* ---------- Paramètres › Apparence › Décors de saison ---------- */
{
  const before = focusSettings;
  focusSettings = function (d) { before(d); saisonSettings(d); };
}
/** Allume ou coupe un décor, partout où son interrupteur est affiché. */
function saisonToggle(k) {
  saison.prefs[k] = saison.prefs[k] === false;
  if (saison.force === k) saison.force = null;
  saisonSave();
  saisonApply();
  document.querySelectorAll("[data-saison]").forEach(saisonSwitch);
}
function saisonSwitch(b) { const on = saison.prefs[b.dataset.saison] !== false; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); b.setAttribute("aria-label", "Décor " + SEASONS[b.dataset.saison].label); }
const saisonKnob = (k) => `<button class="switch" role="switch" data-saison="${k}"><span class="knob"></span></button>`;
function saisonSettings(d) {
  const at = d.querySelector("#sLayout");
  if (!at || d.querySelector("#sSaison")) return;
  const box = document.createElement("div");
  box.id = "sSaison";
  box.innerHTML = `
    <h4>${svg("snow")} Décors de saison</h4>
    <div class="s-row"><div><b>Décor de Noël</b><small>Tout le mois de décembre, il neige sur la page d'accueil : la neige se sculpte, avec des outils, des moules et des objets à planter.</small></div>${saisonKnob("noel")}</div>
    <div class="s-row"><div><b>Décor d'Halloween</b><small>Du 30 octobre au 1er novembre, un atelier sur la page d'accueil : citrouilles à sculpter, objets à empiler, à pendre et à lancer.</small></div>${saisonKnob("halloween")}</div>
    <div class="s-row"><div><b>Voir un décor maintenant</b><small>À n'importe quel moment de l'année. Il disparaît quand tu ouvres une note.</small></div>
      <div class="sz-try">${Object.entries(SEASONS).map(([k, s]) => `<button class="btn" data-essai="${k}">${svg(s.icon)}<span>${s.label}</span></button>`).join("")}</div></div>`;
  at.before(box);
  // pendant la saison (ou un essai) : l'interrupteur est la première chose qu'on voit dans les Paramètres
  const now = saison.force || Object.keys(SEASONS).find((k) => SEASONS[k].active(new Date())), general = d.querySelector('[data-panel="general"] h2');
  if (now && general) general.insertAdjacentHTML("afterend", `<div class="s-row sz-now"><span class="sz-now-icon">${svg(SEASONS[now].icon)}</span><div><b>Décor ${now === "noel" ? "de Noël" : "d'Halloween"}</b><small>Le décor de la page d'accueil et le chapeau du logo. Coupe-le ici, tout redevient normal.</small></div>${saisonKnob(now)}</div>`);
  d.querySelectorAll("[data-saison]").forEach((b) => { saisonSwitch(b); b.addEventListener("click", () => saisonToggle(b.dataset.saison)); });
  box.querySelectorAll("[data-essai]").forEach((b) => b.addEventListener("click", () => saisonTry(b.dataset.essai)));
}
BUILTIN_COMMANDS.push(
  ["noel", "Voir le décor de Noël", () => saisonTry("noel")],
  ["bonhomme", "Faire un bonhomme de neige", async () => { await saisonTry("noel"); setTimeout(() => { saison.scene?.build?.(); saisonWake(); }, 350); }],
  ["halloween", "Voir le décor d'Halloween", () => saisonTry("halloween")],
);
