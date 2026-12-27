/* Bac à sable + : matières, outils et météo en plus pour le bac à sable de la page d'accueil.
   Tout passe par `notes.sandbox` (voir GUIDE.md). `w` = le monde : `w.cell[i]` est la matière de la case `i`,
   la case d'à côté est `i + 1`, celle du dessous `i + w.WW`. Rien ne bouge tout seul : la météo est coupée au départ. */

const bac = notes.sandbox, { M } = bac;
const PLUS = "Matières +", OUTILS = "Outils", DESSIN = "Dessin", METEO = "Météo", TEMPS = "Temps";
const m = {}; // codes de nos matières

/* ================== Matières ================== */
const matiere = (o) => { m[o.id.replace(/-(.)/g, (_, c) => c.toUpperCase())] = bac.material({ group: PLUS, ...o }).code; };
/** Parmi les 4 voisines, la première dont la matière plaît à `ok`. -1 si aucune. */
function voisine(w, i, ok) { for (const d of w.AROUND) if (!w.wall[i + d] && ok(w.cell[i + d], i + d)) return i + d; return -1; }

matiere({
  id: "acide", label: "Acide", colors: ["#a6c83c", "#93b52f"], kind: "liquid", density: 11, flat: true, description: "Ronge presque tout, sauf le verre",
  step(i, w) {
    const j = voisine(w, i, (t) => t && t !== m.acide && t !== m.verre && t !== m.source && t !== m.trou && !w.GAS[t]);
    if (j < 0) return false;
    w.wake(i);
    if (w.cell[j] === M.EAU) { if (w.rnd() < 0.004) w.put(i, M.EAU); return false; } // dilué
    if (w.rnd() < 0.04) { w.put(j, 0); if (w.rnd() < 0.35) { w.put(i, 0); return true; } }
    return false;
  },
});
matiere({
  id: "gaz", label: "Gaz", colors: ["#7f6f9c", "#b3a4cc"], kind: "gas", flat: true, description: "Monte, et s'enflamme d'un coup",
  heat(i, force, w) {
    if (w.rnd() > 0.6 * force) return true;
    if (w.rnd() < 0.015) w.blast(i % w.WW, (i / w.WW) | 0, 6); // petite détonation
    w.flame(i, 9);
    return true;
  },
});
matiere({
  id: "azote", label: "Azote liquide", colors: ["#b9d3f0", "#a9c6ea"], kind: "liquid", density: 7, flat: true, description: "Gèle l'eau, éteint le feu, puis s'évapore",
  step(i, w) {
    w.wake(i);
    for (const d of w.AROUND) {
      const j = i + d, t = w.cell[j];
      let froid = true;
      if (t === M.EAU && w.rnd() < 0.3) w.put(j, M.GLACE, 9); // cette glace ne s'étend pas
      else if (t === M.FEU) w.put(j, 0);
      else if (t === M.LAVE && w.rnd() < 0.2) w.put(j, M.PIERRE);
      else if (t === M.METAL && w.aux[j] > 20) { w.aux[j] -= 20; w.wake(j); }
      else if ((t === M.BOIS || t === M.PLANTE) && w.aux[j]) w.aux[j] = 0;
      else froid = false;
      if (froid && w.rnd() < 0.25) { w.put(i, 0); return true; }
    }
    if (w.rnd() < 0.004) { w.put(i, 0); return true; }
    return false;
  },
});
matiere({ id: "verre", label: "Verre", colors: ["#a9c3c4", "#b9d2d3"], kind: "solid", flat: true, debris: M.SABLE, description: "Résiste à l'acide. Le sable très chaud devient du verre" });
bac.onHeat("SABLE", (i, force, w) => { if (w.rnd() < 0.004 * force) w.put(i, m.verre); return true; });
matiere({
  id: "beton", label: "Béton", colors: ["#8f8b84", "#a39e95"], kind: "liquid", density: 28, slow: true, flat: true, description: "Coule, puis durcit",
  step(i, w) {
    w.wake(i);
    if (w.tick % 4 === 0 && w.aux[i] < 250) w.aux[i]++;
    if (w.aux[i] > 110 && w.rnd() < 0.02) { w.put(i, m.betonDur); return true; }
    return false;
  },
});
matiere({ id: "beton-dur", label: "Béton dur", colors: ["#77746e", "#8b8780"], kind: "solid", hidden: true, debris: M.PIERRE });
matiere({
  id: "sel", label: "Sel", colors: ["#d9d2d4", "#cdbfc3"], kind: "powder", density: 18, description: "Fait fondre la neige et la glace, disparaît dans l'eau",
  step(i, w) {
    const j = voisine(w, i, (t) => t === M.EAU || t === M.NEIGE || t === M.GLACE);
    if (j < 0) return false;
    w.wake(i);
    if (w.cell[j] === M.EAU) { if (w.rnd() < 0.015) { w.put(i, M.EAU); w.put(j, 0); return true; } } // fondu : l'eau prend sa place
    else if (w.rnd() < 0.08) { w.put(j, M.EAU); if (w.rnd() < 0.12) { w.put(i, 0); return true; } }
    return false;
  },
});
matiere({
  id: "graine", label: "Graine", colors: ["#a5793f", "#9a6d34"], kind: "powder", density: 16, description: "Posée au sol, elle devient un arbre",
  step(i, w) {
    const W = w.WW, sol = w.cell[i + W];
    if (w.aux[i] === 0) {
      if (!w.wall[i + W] && (!sol || w.LIQUID[sol] || w.GAS[sol] || sol === m.graine)) return false; // elle tombe encore
      if (sol === M.PLANTE || sol === M.BOIS) { w.put(i, 0); return true; } // pas d'arbre sur un arbre
      for (let y = -8; y < 9; y++) for (let x = -11; x <= 11; x++) { const j = i + x - y * W; if (j > 0 && j < w.cell.length && (w.cell[j] === M.BOIS || (w.cell[j] === m.graine && w.aux[j]))) { w.put(i, 0); return true; } } // trop près d'un autre arbre
      w.aux[i] = 16 + ((w.rnd() * 18) | 0);
    }
    w.wake(i);
    if (w.tick % 5) return true;
    let haut = i, n = 0;
    while (haut > W && w.cell[haut - W] === M.BOIS && n++ < 60) haut -= W;
    const libre = (j) => j > W && !w.wall[j] && (!w.cell[j] || w.GAS[w.cell[j]] || w.LIQUID[w.cell[j]] || w.cell[j] === M.PLANTE);
    if (--w.aux[i] > 1 && libre(haut - W)) { w.put(haut - W, M.BOIS); if (n < 9 && libre(haut - W + 1)) w.put(haut - W + 1, M.BOIS); return true; }
    const r = 4 + Math.min(4, n >> 2); // la cime
    for (let y = -r; y <= r * 0.6; y++) for (let x = -r; x <= r; x++) { const j = haut - 2 * W + y * W + x; if (x * x + y * y * 1.4 <= r * r * (0.75 + w.rnd() * 0.4) && j > 0 && !w.wall[j] && !w.cell[j]) w.put(j, M.PLANTE); }
    w.put(i, M.BOIS);
    return true;
  },
});
const allumer = (i, w) => { if (!w.aux[i]) { w.aux[i] = 12 + ((w.rnd() * 6) | 0); w.wake(i); } };
matiere({
  id: "tnt", label: "TNT", colors: ["#b5423a", "#c04a41"], kind: "solid", description: "Une énorme explosion : allume-la avec du feu ou une mèche",
  heat(i, force, w) { if (w.rnd() < 0.2 * force) allumer(i, w); return true; },
  blast(i, w) { allumer(i, w); },
  step(i, w) {
    if (!w.aux[i]) return true;
    w.wake(i);
    if (--w.aux[i]) return true;
    const tas = [i]; let sx = 0, sy = 0;
    w.cell[i] = 0;
    for (let k = 0; k < tas.length; k++) { const j = tas[k]; sx += j % w.WW; sy += (j / w.WW) | 0; for (const d of w.AROUND) if (tas.length < 2500 && w.cell[j + d] === m.tnt && !w.wall[j + d]) { w.cell[j + d] = 0; tas.push(j + d); } }
    for (const j of tas) if (w.rnd() < 0.25) w.flame(j, 8); else w.put(j, 0);
    w.blast(sx / tas.length, sy / tas.length, Math.min(75, 7 + Math.sqrt(tas.length) * 2.1));
    return true;
  },
});
matiere({
  id: "meche", label: "Mèche", colors: ["#b58d6a", "#a87e5b"], kind: "solid", description: "Brûle petit à petit jusqu'au bout",
  heat(i, force, w) { if (w.rnd() < 0.4 * force && !w.aux[i]) { w.aux[i] = 10; w.wake(i); } return true; },
  step(i, w) {
    if (!w.aux[i]) return true;
    w.wake(i);
    for (let y = -1; y < 2; y++) for (let x = -1; x < 2; x++) { const j = i + y * w.WW + x, t = w.cell[j]; if (w.wall[j] || j === i) continue; if (t === m.meche || t === m.tnt || t === m.gaz || t === M.POUDRE || t === M.HUILE) w.heat(j, 0.5); else if (!t && w.rnd() < 0.03) w.flame(j, 6); }
    if (w.cell[i] === m.meche && --w.aux[i] < 1) w.put(i, 0);
    return true;
  },
});
matiere({
  id: "source", label: "Source", colors: ["#5fa8a0", "#4f988f"], kind: "solid", flat: true, tough: true, description: "Verse sans fin la première matière qui la touche",
  step(i, w) {
    if (!w.aux[i]) { const j = voisine(w, i, (t) => t && t !== m.graine && (w.loose(t) || w.GAS[t])); if (j < 0) return true; w.aux[i] = w.cell[j]; }
    const d = w.AROUND[(w.rnd() * 4) | 0], libre = voisine(w, i, (t) => !t);
    if (libre < 0) return true;
    w.wake(i);
    if (w.rnd() < 0.35 && !w.wall[i + d] && !w.cell[i + d]) w.put(i + d, w.aux[i], w.aux[i] === M.FEU ? 40 : w.aux[i] === M.VAPEUR ? 200 : 0);
    return true;
  },
});
matiere({
  id: "trou", label: "Trou noir", colors: ["#3a3a46", "#2c2c36"], kind: "solid", flat: true, tough: true, description: "Avale tout ce qui coule dessus",
  step(i, w) { for (const d of w.AROUND) { const t = w.cell[i + d]; if (t && !w.wall[i + d] && (w.loose(t) || w.GAS[t])) w.put(i + d, 0); } return true; },
});

/* ================== Outils ================== */
/** Pour chaque case du rond de rayon `r`. */
function rond(w, x, y, r, fn) {
  for (let b = Math.max(1, Math.ceil(y - r)); b <= Math.min(w.WH - 1, y + r); b++) for (let a = Math.max(1, Math.ceil(x - r)); a <= Math.min(w.WW - 2, x + r); a++) {
    const d = Math.hypot(a - x, b - y), i = b * w.WW + a;
    if (d <= r && !w.wall[i]) fn(i, a, b, d);
  }
}
/** Légèreté d'une matière face au vent : neige 1, sable ~0,5, pierre ~0,3. */
const legere = (w, t) => Math.min(1, 7 / Math.max(6, w.DENS[t]));
const vide = (w, j) => !w.wall[j] && (!w.cell[j] || w.GAS[w.cell[j]] === 1);
/** Pousse ce qui est libre dans le rond : `champ(a, b, d)` donne la vitesse. Les gaz glissent, le reste s'envole. */
function souffle(w, x, y, r, part, champ) {
  rond(w, x, y, r, (i, a, b, d) => {
    const t = w.cell[i];
    if (!t || (!w.loose(t) && !w.GAS[t])) return;
    const [vx, vy] = champ(a - x, b - y, d);
    if (w.GAS[t]) { const j = i + Math.sign(Math.round(vx)) + Math.sign(Math.round(vy)) * w.WW; if (j !== i && !w.cell[j] && !w.wall[j]) w.swap(i, j); return; }
    const l = legere(w, t), pas = i + (Math.abs(vx) > Math.abs(vy) ? Math.sign(vx) : Math.sign(vy) * w.WW);
    if (w.rnd() < part * l && vide(w, pas)) w.push(i, vx * (0.5 + l * 0.7) * (0.7 + w.rnd() * 0.6), vy * (0.5 + l * 0.7) * (0.7 + w.rnd() * 0.6));
  });
}
const outil = (o) => bac.tool({ group: OUTILS, ...o });
const rayon = (p) => p.size * 2.5 + 8;

let sens = [1, 0];
outil({
  id: "souffler", label: "Souffler", icon: "wind", description: "Tire dans un sens : le vent suit la souris",
  move(p) { const n = Math.hypot(p.dx, p.dy); if (n > 0.5) { const a = sens[0] * 0.6 + (p.dx / n) * 0.4, b = sens[1] * 0.6 + (p.dy / n) * 0.4, q = Math.hypot(a, b) || 1; sens = [a / q, b / q]; } },
  hold(p, w) { souffle(w, p.x, p.y, rayon(p), 0.35, () => [sens[0] * 2.6, sens[1] * 2.6 - 0.5]); },
});
outil({ id: "tourbillon", label: "Tourbillon", icon: "swirl", hold(p, w) { const r = rayon(p) * 1.3; souffle(w, p.x, p.y, r, 0.5, (a, b, d) => { const q = d || 1; return [(-b / q) * 2.4 - (a / q) * 0.9, (a / q) * 2.4 - (b / q) * 0.9 - 0.5]; }); } });
outil({ id: "attirer", label: "Attirer", icon: "magnet", hold(p, w) { souffle(w, p.x, p.y, rayon(p) * 1.5, 0.4, (a, b, d) => { const f = d > 4 ? 2 : 0; return [(-a / (d || 1)) * f, (-b / (d || 1)) * f - 0.4]; }); } });
outil({ id: "repousser", label: "Repousser", icon: "burst", hold(p, w) { souffle(w, p.x, p.y, rayon(p) * 1.3, 0.6, (a, b, d) => [(a / (d || 1)) * 2.8, (b / (d || 1)) * 2.8 - 0.3]); } });

let pris = null; // ce que l'outil « Déplacer » tient : { x, y, cases: [[dx, dy, matière, aux, teinte]] }
outil({
  id: "deplacer", label: "Déplacer", icon: "hand", description: "Prends un morceau et pose-le ailleurs",
  down(p, w) { pris = { x: p.x, y: p.y, cases: [] }; rond(w, p.x, p.y, p.size * 2 + 5, (i, a, b) => { if (w.cell[i] && !w.GAS[w.cell[i]]) { pris.cases.push([a - p.x, b - p.y, w.cell[i], w.aux[i], w.tone[i]]); w.put(i, 0); } }); },
  move(p) { if (pris) { pris.x = p.x; pris.y = p.y; } },
  up(p, w) {
    if (!pris) return;
    const { x, y, cases } = pris;
    pris = null;
    for (const [dx, dy, t, a, c] of cases.sort((q, r) => r[1] - q[1])) {
      const col = Math.max(1, Math.min(w.WW - 2, x + dx));
      let i = Math.max(1, Math.min(w.WH - 1, y + dy)) * w.WW + col;
      for (let n = 0; n < w.WH && i > w.WW && !vide(w, i); n++) i -= w.WW; // place prise : juste au-dessus
      if (!vide(w, i)) { i = w.cell.findIndex((v, j) => !v && !w.wall[j]); if (i < 0) continue; }
      w.put(i, t, a); w.tone[i] = c;
    }
  },
  ghost(point) { if (pris) for (const [dx, dy, t, , c] of pris.cases) point(pris.x + dx, pris.y + dy, t, c); },
});
outil({
  id: "melanger", label: "Mélanger", icon: "blend",
  hold(p, w) {
    const l = [];
    rond(w, p.x, p.y, p.size * 2 + 5, (i) => { if (w.loose(w.cell[i])) l.push(i); });
    for (let n = l.length >> 3; n > 0; n--) { const a = l[(w.rnd() * l.length) | 0], b = l[(w.rnd() * l.length) | 0]; if (a !== b) w.swap(a, b); }
  },
});
outil({
  id: "chauffer", label: "Chauffer", icon: "flame", description: "Fait fondre, bouillir, brûler",
  hold(p, w) {
    rond(w, p.x, p.y, p.size + 2, (i) => {
      const t = w.cell[i];
      if (t === M.METAL) { w.aux[i] = Math.min(250, w.aux[i] + 12); w.wake(i); }
      else if (t === M.EAU) { if (w.rnd() < 0.02) w.steam(i); }
      else if (t === M.PIERRE || t === m.betonDur) { if (w.rnd() < 0.01) w.put(i, M.LAVE); }
      else if (t && t !== M.FEU) w.heat(i, t === M.SABLE ? 4 : 0.6);
    });
  },
});
outil({
  id: "refroidir", label: "Refroidir", icon: "cold", description: "Gèle l'eau, fige la lave, éteint le feu",
  hold(p, w) {
    rond(w, p.x, p.y, p.size + 2, (i) => {
      const t = w.cell[i];
      if (t === M.EAU) { if (w.rnd() < 0.08) w.put(i, M.GLACE, 9); }
      else if (t === M.LAVE) { if (w.rnd() < 0.1) w.put(i, M.PIERRE); }
      else if (t === M.FEU) w.put(i, 0);
      else if (t === M.VAPEUR) w.put(i, M.EAU);
      else if (w.aux[i] && (t === M.METAL || t === M.BOIS || t === M.PLANTE)) { w.aux[i] = t === M.METAL ? Math.max(0, w.aux[i] - 15) : 0; w.wake(i); }
    });
  },
});

/* ---------- dessiner avec la matière choisie ---------- */
const depart = (w, t) => (t === M.FEU ? 40 : 0);
/** Cases d'un trait épais, chacune une fois. */
function trait(w, x0, y0, x1, y1, r, fn) {
  const n = Math.max(1, Math.abs(x1 - x0), Math.abs(y1 - y0)), vu = new Set();
  for (let k = 0; k <= n; k++) rond(w, Math.round(x0 + ((x1 - x0) * k) / n), Math.round(y0 + ((y1 - y0) * k) / n), r + 0.4, (i, a, b) => { if (!vu.has(i)) { vu.add(i); fn(i, a, b); } });
}
let forme = null; // { x0, y0, x1, y1, r, t } pendant qu'on tire
function dessin(id, label, icon, description, parcours) {
  outil({
    id, label, icon, description, material: true, group: DESSIN,
    down(p) { forme = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, r: p.size / 2, t: p.material }; },
    move(p) { if (forme) { forme.x1 = p.x; forme.y1 = p.y; } },
    up(p, w) { const f = forme; forme = null; if (f) parcours(w, f, (i) => { if (vide(w, i) || (w.LIQUID[w.cell[i]] && !w.loose(f.t))) w.put(i, f.t, depart(w, f.t)); }); },
    ghost(point, w) { if (forme) parcours(w, forme, (i, a, b) => point(a, b, forme.t, 1)); },
  });
}
dessin("ligne", "Ligne", "line", "Un trait droit de la matière choisie", (w, f, fn) => trait(w, f.x0, f.y0, f.x1, f.y1, f.r, fn));
dessin("bac", "Récipient", "frame", "Un bac ouvert en haut, de la matière choisie", (w, f, fn) => {
  const [a, b] = [Math.min(f.x0, f.x1), Math.max(f.x0, f.x1)], [c, d] = [Math.min(f.y0, f.y1), Math.max(f.y0, f.y1)], vu = new Set(), une = (i, x, y) => { if (!vu.has(i)) { vu.add(i); fn(i, x, y); } };
  trait(w, a, c, a, d, f.r, une); trait(w, b, c, b, d, f.r, une); trait(w, a, d, b, d, f.r, une);
});
outil({
  id: "remplir", label: "Remplir", icon: "bucket", group: DESSIN, description: "Remplit la zone cliquée avec la matière choisie", material: true,
  down(p, w) {
    const s = p.y * w.WW + p.x, t = w.cell[s];
    if (w.wall[s] || t === p.material) return;
    const file = [s], vu = new Uint8Array(w.cell.length);
    vu[s] = 1;
    // du vide : seulement en dessous du clic, comme de l'eau dans un verre
    for (let k = 0; k < file.length; k++) for (const d of w.AROUND) { const j = file[k] + d; if (!vu[j] && !w.wall[j] && w.cell[j] === t && (t || j >= p.y * w.WW)) { vu[j] = 1; file.push(j); } }
    for (const i of file) w.put(i, p.material, depart(w, p.material));
  },
});

/* ================== Météo ================== */
/**
 * Le vent balaie le bac rangée par rangée : il pousse le premier grain qu'il rencontre, et derrière un obstacle
 * on est à l'abri un moment. Une rangée sur quatre à chaque pas.
 */
function vent(w, s) {
  const force = +notes.settings.get("vent") || 3, v = bac.view(), W = w.WW, g = Math.max(1, v.x), d = Math.min(W - 2, v.x + v.w - 1);
  for (let y = Math.max(1, v.y) + (w.tick % 4); y < w.WH; y += 4) {
    let abri = 0;
    for (let x = s > 0 ? g : d; s > 0 ? x <= d : x >= g; x += s) {
      const i = y * W + x, t = w.cell[i];
      if (abri > 0) { abri--; continue; }
      if (!t) continue;
      if (w.GAS[t]) { const j = i + s; if (w.rnd() < 0.25 * force && !w.cell[j] && !w.wall[j]) { w.swap(i, j); x += s; } continue; }
      const tombe = vide(w, i + W);
      if (w.loose(t) && t !== M.LAVE && t !== m.beton) {
        const l = legere(w, t), p = w.LIQUID[t] && !tombe ? 0.04 : tombe ? 0.5 : 0.6;
        if (w.rnd() < p * l * force * 0.4) { const f = 0.35 + force * 0.3; if (tombe) { if (vide(w, i + s)) w.push(i, s * f * (0.8 + w.rnd() * 0.7), 0); } else if (vide(w, i - W)) { w.swap(i, i - W); w.push(i - W, s * f * (0.8 + w.rnd() * 0.7), -0.3 - w.rnd() * 0.2 * force); } } // soulevé d'une case, il passe par-dessus ses voisins
      }
      if (!tombe) abri = w.loose(t) ? 6 : 50; // un mur protège plus loin qu'un tas
    }
  }
}
const effet = (o) => bac.effect({ group: METEO, ...o });
effet({ id: "vent-gauche", label: "Vent à gauche", icon: "windLeft", description: "Il souffle vers la gauche", only: "vent", step: (w) => vent(w, -1) });
effet({ id: "vent-droite", label: "Vent à droite", icon: "wind", description: "Il souffle vers la droite", only: "vent", step: (w) => vent(w, 1) });
/** Tombe du ciel, un peu à la fois. */
function averse(w, t, part) {
  const v = bac.view(), n = (+notes.settings.get("pluie") || 2) * part;
  for (let k = n > 1 ? n : w.rnd() < n ? 1 : 0; k >= 1; k--) { const i = Math.max(1, v.y) * w.WW + Math.max(1, v.x) + ((w.rnd() * (Math.min(w.WW - 2, v.x + v.w) - Math.max(1, v.x))) | 0); if (!w.wall[i] && !w.cell[i]) w.put(i, t); }
}
effet({ id: "pluie", label: "Pluie", icon: "rain", step: (w) => averse(w, M.EAU, 0.5) });
effet({ id: "neige", label: "Neige", icon: "snowfall", step: (w) => averse(w, M.NEIGE, 0.35) });
effet({ id: "orage", label: "Orage", icon: "bolt", description: "Un éclair de temps en temps", step(w) { if (w.rnd() < 0.004) { const v = bac.view(); foudre(w, v.x + ((w.rnd() * v.w) | 0)); } } });
/** L'éclair part du haut et suit un chemin en zigzag jusqu'à la première chose touchée. Pas de flash à l'écran. */
function foudre(w, x) {
  const v = bac.view();
  let i = Math.max(1, v.y) * w.WW + Math.max(v.x + 1, Math.min(v.x + v.w - 2, x));
  for (let n = 0; n < 900 && vide(w, i) && !w.wall[i + w.WW]; n++) { w.flame(i, 5); const d = w.rnd() < 0.5 ? 0 : w.rnd() < 0.5 ? 1 : -1; i += w.wall[i + d] ? w.WW : w.WW + d; }
  const a = i % w.WW, b = (i / w.WW) | 0;
  if (w.cell[i] === M.METAL) rond(w, a, b, 7, (j) => { if (w.cell[j] === M.METAL) { w.aux[j] = 250; w.wake(j); } });
  else { rond(w, a, b, 4, (j) => { const t = w.cell[j]; if (t === M.SABLE) w.put(j, m.verre); else if (t && t !== M.FEU) w.heat(j, 12); }); w.blast(a, b, 4); }
}
let charge = 0;
outil({ id: "foudre", label: "Foudre", icon: "bolt", group: METEO, description: "Un éclair tombe au-dessus du clic", down(p, w) { charge = 0; foudre(w, p.x); }, hold(p, w) { if (++charge % 40 === 0) foudre(w, p.x); } });
outil({
  id: "meteorite", label: "Météorite", icon: "meteor", group: METEO, description: "Elle tombe là où tu cliques",
  down(p, w) {
    const v = bac.view(), r = 3 + Math.min(6, p.size / 2), cote = p.x < v.x + v.w / 2 ? 1 : -1, haut = v.y + r + 2, chute = Math.max(20, p.y - haut);
    const vy = 4, pas = chute / (vy + chute / 80), vx = -cote * Math.min(2.5, v.w / 6 / pas), x = Math.max(v.x + r + 2, Math.min(v.x + v.w - r - 3, p.x - vx * pas));
    let touche = false;
    const choc = (a, b) => { if (touche) return; touche = true; w.blast(a, b, r * 4.5); rond(w, a, b, r + 1, (i) => { if (!w.cell[i] && w.rnd() < 0.5) w.put(i, M.LAVE); }); w.wake(Math.max(1, b) * w.WW + a); };
    for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) if (a * a + b * b <= r * r) w.flying.push({ x: x + a + 0.5, y: haut + b + 0.5, vx, vy, t: a * a + b * b > r * r * 0.45 ? M.LAVE : M.PIERRE, c: (w.rnd() * 4) | 0, hit: choc });
  },
});

let secousse = 0;
const seisme = effet({
  id: "seisme", label: "Séisme", icon: "quake", description: "Secoue tout pendant deux secondes", change(on) { secousse = on ? 120 : 0; },
  step(w) {
    if (--secousse <= 0) { seisme.set(false); return; }
    const v = bac.view();
    for (let n = 0; n < 900; n++) {
      const x = Math.max(1, v.x) + ((w.rnd() * (v.w - 2)) | 0), y = Math.max(1, v.y) + ((w.rnd() * (v.h - 2)) | 0), i = y * w.WW + x, t = w.cell[i];
      if (!t || !w.loose(t) || w.wall[i]) continue;
      if (vide(w, i - w.WW)) w.push(i, (w.rnd() - 0.5) * 1.6, -0.5 - w.rnd() * 0.9);
      else { const j = i + (w.rnd() < 0.5 ? 1 : -1); if (w.loose(w.cell[j]) && !w.wall[j]) w.swap(i, j); }
    }
  },
});

/* ================== Temps ================== */
bac.effect({ id: "pause", label: "Pause", icon: "pause", group: TEMPS, description: "Dessine tranquillement, puis relance", change: (on) => bac.time({ pause: on }) });
bac.effect({ id: "ralenti", label: "Ralenti", icon: "slow", group: TEMPS, change: (on) => bac.time({ speed: on ? 0.25 : 1 }) });
bac.action({ id: "retourner", label: "Retourner le bac", icon: "flip", group: TEMPS, undo: true, description: "Le haut en bas, comme un sablier", run: (w) => w.flip() });
bac.action({
  id: "photo", label: "Photo", icon: "photo", group: TEMPS, description: "Enregistre le bac en image PNG",
  run: () => bac.savePicture("Bac à sable"),
});

notes.commands.register("ouvrir", "Bac à sable + : ouvrir le bac", () => bac.open());
function deactivate() { bac.time({ pause: false, speed: 1 }); }
