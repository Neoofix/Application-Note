/* ================== Bac à sable (bouton de la page d'accueil) ==================
   Simulation de matières, case par case : poudres, liquides, gaz et solides qui réagissent entre eux.
   `sandWorld` = le calcul seul, sans interface (essayé avec Node). `bac` = la page : barre, dessin, souris, sauvegarde.
   Voulu calme : aucun décor, fond uni, rien ne bouge tant qu'on ne verse rien.
   Le calcul ne porte que sur les carrés de 16 × 16 cases où quelque chose bouge : au repos, tout s'arrête. */
const M = { VIDE: 0, SABLE: 1, EAU: 2, NEIGE: 3, GLACE: 4, METAL: 5, PIERRE: 6, BOIS: 7, PLANTE: 8, HUILE: 9, FEU: 10, LAVE: 11, POUDRE: 12, VAPEUR: 13 };
/** Matières proposées : nom, couleur en thème sombre, en thème clair. */
const MATIERES = {
  [M.SABLE]: ["Sable", "#d3b273", "#cda75f"], [M.EAU]: ["Eau", "#4583b8", "#5b9bd0"], [M.NEIGE]: ["Neige", "#e4eaf1", "#b4c4d6"], [M.GLACE]: ["Glace", "#9ccbdc", "#86c0d6"],
  [M.METAL]: ["Métal", "#8c95a1", "#7d8792"], [M.PIERRE]: ["Pierre", "#67666c", "#8d8b90"], [M.BOIS]: ["Bois", "#80573a", "#94694a"], [M.PLANTE]: ["Plante", "#5f9a55", "#5f9a55"],
  [M.HUILE]: ["Huile", "#7d6a2c", "#8a7434"], [M.FEU]: ["Feu", "#e2813c", "#e2813c"], [M.LAVE]: ["Lave", "#cd4f2c", "#cd4f2c"], [M.POUDRE]: ["Poudre à canon", "#7a7283", "#5d5666"],
};

/** Le monde : `cell` (matière), `aux` (vie d'un gaz, chaleur du métal, feu du bois), `wall` (bords de la fenêtre). */
function sandWorld(WW, WH, rnd = Math.random) {
  const N = WW * (WH + 1), CH = 16, CW = Math.ceil(WW / CH), CR = Math.ceil((WH + 1) / CH);
  const cell = new Uint8Array(N), aux = new Uint8Array(N), tone = new Uint8Array(N), vel = new Uint8Array(N), wall = new Uint8Array(N), stamp = new Uint32Array(N), seen = new Uint32Array(N);
  let act = new Uint8Array(CW * CR), nxt = new Uint8Array(CW * CR), tick = 0, mark = 0, flowed = -9;
  const wet = new Uint8Array(CW * CR); // carrés où l'eau a bougé depuis le dernier passage de `level`
  const flying = []; // cases projetées par une explosion
  // 14 matières de Notes, puis 12 places pour celles des extensions (`define`)
  const row = (a, rest = 0) => Array.from({ length: 26 }, (_, k) => a[k] ?? rest);
  //                 vide sable eau neige glace métal pierre bois plante huile feu lave poudre vapeur
  const POWDER = row([0, 1, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]), LIQUID = row([0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0]), GAS = row([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1]);
  const DENS = row([0, 20, 10, 6, 99, 99, 30, 99, 99, 8, 1, 25, 15, 1], 99), STEEP = row([0, 0, 0, 1, 0, 0, 1]), AROUND = [-WW, 1, WW, -1];
  const SLOW = row([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]), custom = row([], null), onHeat = row([], null);
  for (let x = 0; x < WW; x++) wall[x] = wall[WH * WW + x] = 1;
  for (let y = 0; y <= WH; y++) wall[y * WW] = wall[y * WW + WW - 1] = 1;

  function wake(i) {
    const x = i % WW, y = (i / WW) | 0, cx = x >> 4, cy = y >> 4, k = cy * CW + cx, a = x & 15, b = y & 15;
    nxt[k] = 1;
    if (a === 0 && cx) nxt[k - 1] = 1; else if (a === 15 && cx < CW - 1) nxt[k + 1] = 1;
    if (b === 0 && cy) { nxt[k - CW] = 1; if (a === 0 && cx) nxt[k - CW - 1] = 1; else if (a === 15 && cx < CW - 1) nxt[k - CW + 1] = 1; }
    else if (b === 15 && cy < CR - 1) { nxt[k + CW] = 1; if (a === 0 && cx) nxt[k + CW - 1] = 1; else if (a === 15 && cx < CW - 1) nxt[k + CW + 1] = 1; }
  }
  function put(i, t, a = 0) { cell[i] = t; aux[i] = a; vel[i] = 0; tone[i] = (rnd() * 4) | 0; stamp[i] = tick; wake(i); }
  const steam = (i) => put(i, M.VAPEUR, 150 + ((rnd() * 100) | 0)), flame = (i, n = 26) => put(i, M.FEU, n + ((rnd() * n) | 0));
  function swap(i, j) {
    let v = cell[i]; cell[i] = cell[j]; cell[j] = v;
    v = aux[i]; aux[i] = aux[j]; aux[j] = v; v = tone[i]; tone[i] = tone[j]; tone[j] = v; v = vel[i]; vel[i] = vel[j]; vel[j] = v;
    stamp[i] = stamp[j] = tick; wake(i); wake(j);
  }
  /** La matière `t` peut-elle prendre la case `j` ? (vide, gaz, ou liquide plus léger) */
  const free = (t, j) => { const u = cell[j]; return !wall[j] && (u === 0 || GAS[u] === 1 || (LIQUID[u] === 1 && DENS[u] < DENS[t])); };

  /* ---------- réactions ---------- */
  /** Quelque chose de très chaud touche la case `j`. */
  function heat(j, power) {
    const t = cell[j];
    if (onHeat[t] && onHeat[t](j, power)) return true;
    if (t === M.NEIGE || t === M.GLACE) { if (rnd() < 0.12 * power) put(j, M.EAU); }
    else if (t === M.BOIS) { if (!aux[j] && rnd() < 0.08 * power) { aux[j] = 120 + rnd() * 120; wake(j); } }
    else if (t === M.PLANTE) { if (!aux[j] && rnd() < 0.12 * power) { aux[j] = 30 + rnd() * 30; wake(j); } }
    else if (t === M.HUILE) { if (rnd() < 0.16 * power) flame(j, 40); }
    else if (t === M.POUDRE) { if (rnd() < 0.5 * power) boom(j); }
    else return false;
    return true;
  }
  /** Explosion : tout le tas de poudre d'un coup, et ce qui est autour est projeté. */
  function boom(i) {
    const heap = [i]; let sx = 0, sy = 0;
    cell[i] = 0;
    for (let k = 0; k < heap.length; k++) { const j = heap[k]; sx += j % WW; sy += (j / WW) | 0; for (const d of AROUND) if (heap.length < 900 && cell[j + d] === M.POUDRE) { cell[j + d] = 0; heap.push(j + d); } }
    const cx = sx / heap.length, cy = sy / heap.length, r = Math.min(34, 3 + Math.sqrt(heap.length) * 1.25);
    heap.forEach((j) => (rnd() < 0.4 ? flame(j, 8) : put(j, 0)));
    blast(cx, cy, r);
  }
  /** Une case s'envole avec cette vitesse (cases par pas) ; faux si trop de cases volent déjà. */
  function push(i, vx, vy, t = cell[i]) {
    if (flying.length >= 5000) return false;
    flying.push({ x: (i % WW) + 0.5, y: ((i / WW) | 0) + 0.5, vx, vy, t, c: tone[i] });
    put(i, 0);
    return true;
  }
  /** Souffle : ce qui est autour est projeté. Le métal résiste, les solides loin du centre aussi. */
  function blast(cx, cy, r) {
    for (let y = Math.max(1, Math.floor(cy - r)); y < Math.min(WH, cy + r); y++) for (let x = Math.max(1, Math.floor(cx - r)); x < Math.min(WW - 1, cx + r); x++) {
      const j = y * WW + x, t = cell[j], d = Math.hypot(x - cx, y - cy), c = custom[t];
      if (d >= r || !t || wall[j] || t === M.FEU || t === M.METAL || c?.tough) continue;
      if (c?.blast) { c.blast(j); continue; }
      const loose = POWDER[t] || LIQUID[t];
      if (!loose && rnd() > 1 - d / r) continue;
      const as = loose ? t : t === M.GLACE ? M.NEIGE : t === M.BOIS || t === M.PLANTE ? M.FEU : c ? c.debris || 0 : M.PIERRE;
      const p = ((r - d) / r) * (1.2 + rnd()) * Math.min(3, r / 7), a = Math.atan2(y - cy, x - cx);
      if (GAS[t] || !as || flying.length >= 2500 || !push(j, Math.cos(a) * p, Math.sin(a) * p - 0.8 * p, as)) put(j, 0);
    }
  }
  function fly() {
    for (const p of flying) {
      p.vy += 0.11;
      const n = Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy), 1));
      for (let k = 0; k < n && !p.end; k++) {
        const nx = p.x + p.vx / n, ny = p.y + p.vy / n, j = Math.floor(ny) * WW + Math.floor(nx);
        if (nx < 1 || nx >= WW - 1 || ny >= WH || (ny >= 0 && (wall[j] || (cell[j] && !GAS[cell[j]])))) { p.end = true; break; }
        p.x = nx; p.y = ny;
      }
      if (!p.end) continue;
      if (p.hit) { p.hit(Math.floor(p.x), Math.max(1, Math.floor(p.y))); continue; }
      let i = Math.floor(p.y) * WW + Math.floor(p.x);
      for (let k = 0; k < 12 && i > WW && (cell[i] || wall[i]); k++) i -= WW;
      if (i > 0 && !cell[i] && !wall[i]) { put(i, p.t, p.t === M.FEU ? 30 : 0); tone[i] = p.c; }
    }
    for (let k = flying.length - 1; k >= 0; k--) if (flying[k].end) flying.splice(k, 1);
  }
  /** La plante pousse par le bout, en buvant l'eau qu'elle touche. */
  function grow(i, water) {
    let j = i;
    for (let k = 0; k < 50; k++) {
      const d = rnd() < 0.5 ? 1 : -1, way = rnd() < 0.55 ? [-WW, d - WW, -d - WW, d, -d] : [d - WW, -d - WW, -WW, d, -d];
      const up = way.find((q) => cell[j + q] === M.PLANTE && q < -1);
      if (up !== undefined && rnd() < 0.93) { j += up; continue; }
      const to = way.find((q) => { const n = j + q; return cell[n] === 0 && !wall[n] && AROUND.filter((e) => cell[n + e] === M.PLANTE).length < 2; });
      if (to === undefined) return false;
      put(j + to, M.PLANTE); put(water, 0);
      return true;
    }
    return false;
  }

  /* ---------- une case ---------- */
  function powder(i, t) {
    const v = (vel[i] = Math.min(14, vel[i] + 1)); let n = 1 + (v >> 1), at = i;
    while (n-- > 0 && free(t, at + WW)) {
      if (LIQUID[cell[at + WW]]) { if (rnd() < 0.55) { wake(at); break; } n = 0; vel[at] = 2; } // l'eau freine
      swap(at, at + WW); at += WW;
    }
    if (at !== i) return;
    if (free(t, i + WW)) return;
    // tas : le sable s'étale, la neige et la pierre tiennent des pentes raides
    const steep = STEEP[t], d = rnd() < 0.5 ? 1 : -1;
    for (const s of [d, -d]) if (free(t, i + s) && free(t, i + s + WW) && (!steep || (!wall[i + s + WW] && free(t, i + s + 2 * WW)))) { vel[i] = v >> 1; swap(i, i + s + WW); return; }
    vel[i] = 0;
  }
  function liquid(i, t) {
    const slow = SLOW[t];
    if (slow && tick % 4) { wake(i); return; }
    const v = (vel[i] = Math.min(slow ? 1 : 14, vel[i] + 1)); let n = 1 + (v >> 1), at = i;
    while (n-- > 0 && free(t, at + WW)) { if (LIQUID[cell[at + WW]]) n = 0; swap(at, at + WW); at += WW; }
    if (at !== i) { flowed = tick; return; }
    const d = rnd() < 0.5 ? 1 : -1;
    for (const s of [d, -d]) if (free(t, i + s) && free(t, i + s + WW)) { vel[i] = 1; swap(i, i + s + WW); flowed = tick; return; }
    // à plat : elle coule vers le creux le plus proche, et s'il n'y en a pas elle ne bouge plus
    let best = 0, near = slow ? 14 : 121; // la lave, épaisse, reste en coulée
    for (const s of [d, -d]) for (let k = 1; k < near; k++) { const j = i + s * k; if (!free(t, j) || cell[j] === t) break; if (free(t, j + WW)) { best = s; near = k; break; } }
    if (best) { const k = Math.min(near, slow ? 1 : t === M.HUILE ? 3 : 6); vel[i] = 1; swap(i, i + best * k); flowed = tick; return; }
    vel[i] = 0;
  }
  function gas(i, up) {
    const d = rnd() < 0.5 ? 1 : -1, way = rnd() < up ? [-WW, d - WW, -d - WW] : [d, d - WW, -d];
    for (const q of way) if (!cell[i + q] && !wall[i + q]) { swap(i, i + q); return i + q; }
    return i;
  }
  /** Un gaz d'extension : il monte, s'étale sous le plafond, puis ne bouge plus. */
  function rise(i) {
    const d = rnd() < 0.5 ? 1 : -1, open = (j) => !cell[j] && !wall[j];
    for (const q of [-WW, d - WW, -d - WW]) if (open(i + q)) { swap(i, i + q); return; }
    for (const s of [d, -d]) for (let k = 1; k < 40 && open(i + s * k); k++) if (open(i + s * k - WW)) { swap(i, i + s * Math.min(k, 3)); return; }
  }
  function one(i) {
    const t = cell[i], c = custom[t];
    if (c) {
      if (c.step && c.step(i)) return;
      if (cell[i] !== t) return;
    }
    if (t > M.VAPEUR) { if (POWDER[t]) powder(i, t); else if (LIQUID[t]) liquid(i, t); else if (GAS[t]) rise(i); return; }
    if (t === M.FEU) {
      wake(i);
      for (const d of AROUND) {
        const u = cell[i + d];
        if (u === M.EAU) { put(i, 0); if (rnd() < 0.08) steam(i + d); return; }
        if (u === M.METAL) { aux[i + d] = Math.min(250, aux[i + d] + 6); wake(i + d); } else if (u) heat(i + d, 1);
      }
      if (cell[i] !== M.FEU) return;
      if (--aux[i] < 1 || aux[i] > 250) { put(i, 0); return; }
      if (tick % 2) gas(i, 0.75);
      return;
    }
    if (t === M.VAPEUR) { wake(i); if (tick % 3 === 0) { if (--aux[i] < 1) { put(i, rnd() < 0.5 ? M.EAU : 0); return; } gas(i, 0.6); } return; }
    if (t === M.LAVE) {
      for (const d of AROUND) {
        const u = cell[i + d];
        if (u === M.EAU) { steam(i + d); put(i, M.PIERRE); return; }
        if (u === M.METAL) { if (aux[i + d] < 240) wake(i + d); }
        else if (u && heat(i + d, 0.8)) { wake(i); if ((u === M.NEIGE || u === M.GLACE) && rnd() < 0.05) { put(i, M.PIERRE); return; } }
      }
      liquid(i, t);
      return;
    }
    if (t === M.METAL) { // il conduit la chaleur ; collé à la lave, il reste rouge (sans calcul)
      const was = aux[i], hot = AROUND.some((d) => cell[i + d] === M.LAVE);
      if (!was && !hot && !AROUND.some((d) => cell[i + d] === M.METAL && aux[i + d] > 1)) return;
      if (tick % 2) { wake(i); return; }
      let sum = was * 2, n = 2;
      for (const d of AROUND) {
        const j = i + d, u = cell[j];
        if (u === M.METAL) { sum += aux[j]; n++; }
        else if (u === M.EAU) { wake(i); if (was > 110 && rnd() < 0.2) { steam(j); sum -= 40; } else sum -= 3; }
        else if (was > 45 && u && u !== M.LAVE && heat(j, was / 250)) wake(i);
      }
      const h = hot ? Math.min(240, was + 20) : Math.max(0, Math.min(250, Math.floor((sum / n) * 0.998)));
      if (h !== was) { aux[i] = h; wake(i); }
      return;
    }
    if (t === M.BOIS || t === M.PLANTE) {
      if (aux[i]) {
        wake(i);
        for (const d of AROUND) { const u = cell[i + d]; if (u === M.EAU) { aux[i] = 0; return; } if (!u && !wall[i + d]) { if (rnd() < 0.05) flame(i + d, 14); } else if (u) heat(i + d, 0.35); }
        if (rnd() < 0.7 && --aux[i] < 1) put(i, 0);
      } else if (t === M.PLANTE) for (const d of AROUND) if (cell[i + d] === M.EAU) { if (vel[i] < 40) wake(i); if (rnd() < 0.05) vel[i] = grow(i, i + d) ? 0 : Math.min(40, vel[i] + 1); return; } // plus de place : elle cesse d'essayer
      return;
    }
    if (t === M.GLACE) { // l'eau gèle à son contact, sur une petite épaisseur
      if (aux[i] < 9) for (const d of AROUND) if (cell[i + d] === M.EAU) { wake(i); if (rnd() < 0.006) put(i + d, M.GLACE, aux[i] + 1); return; }
      return;
    }
    if (t === M.NEIGE) for (const d of AROUND) if (cell[i + d] === M.EAU) { wake(i); if (rnd() < 0.03) { put(i, M.EAU); return; } }
    if (POWDER[t]) powder(i, t); else liquid(i, t);
  }

  /** Vases communicants : dans une même étendue d'eau, le haut se vide vers l'ouverture la plus basse. */
  function level() {
    mark++;
    for (let k = 0; k < act.length; k++) {
      if (!wet[k] && !nxt[k]) continue;
      const x0 = (k % CW) * CH, y0 = Math.floor(k / CW) * CH;
      for (let y = y0; y < Math.min(WH, y0 + CH); y++) for (let x = x0; x < Math.min(WW, x0 + CH); x++) {
        const s = y * WW + x;
        if (cell[s] !== M.EAU || seen[s] === mark || wall[s]) continue;
        const pool = [s], tops = []; seen[s] = mark;
        for (let q = 0; q < pool.length; q++) {
          const i = pool[q];
          if (!cell[i - WW] && !wall[i - WW] && !vel[i]) tops.push(i);
          for (const d of AROUND) if (cell[i + d] === M.EAU && seen[i + d] !== mark && !wall[i + d]) { seen[i + d] = mark; pool.push(i + d); }
        }
        if (tops.length < 2) continue;
        tops.sort((a, b) => a - b);
        for (let a = 0, b = tops.length - 1, n = 0; a < b && n < Math.max(10, tops.length / 8); a++, b--, n++) {
          const hi = tops[a], lo = tops[b] - WW;
          if (((lo / WW) | 0) - ((hi / WW) | 0) < 1) break;
          const c = tone[hi]; put(hi, 0); put(lo, M.EAU); tone[lo] = c; flowed = tick;
        }
      }
    }
  }
  function step() {
    tick++;
    const q = act; act = nxt; nxt = q; nxt.fill(0);
    const st = tick, right = rnd() < 0.5;
    for (let cy = CR - 1; cy >= 0; cy--) {
      let any = false;
      for (let cx = 0; cx < CW; cx++) if (act[cy * CW + cx]) { any = true; break; }
      if (!any) continue;
      for (let y = Math.min(WH - 1, cy * CH + CH - 1); y >= cy * CH; y--) for (let c = 0; c < CW; c++) {
        const cx = right ? c : CW - 1 - c;
        if (!act[cy * CW + cx]) continue;
        for (let k = 0; k < CH; k++) {
          const x = cx * CH + (right ? k : CH - 1 - k), i = y * WW + x;
          if (x >= WW || !cell[i] || wall[i]) continue;
          if (stamp[i] !== st) one(i);
        }
      }
    }
    if (flying.length) fly();
    for (let k = 0; k < wet.length; k++) wet[k] |= nxt[k];
    if (tick % 3 === 0) { if (tick - flowed < 6) level(); wet.set(nxt); }
  }
  return {
    WW, WH, M, cell, aux, tone, vel, wall, flying, step, put, wake, boom, blast, push, swap, free, heat, flame, steam, rnd, AROUND, POWDER, LIQUID, GAS, DENS,
    get tick() { return tick; },
    loose: (t) => !!(POWDER[t] || LIQUID[t]),
    /** Matière d'extension, à la place `t` (14 à 25) ; `null` = la retirer, avec ses cases. */
    define(t, d) {
      POWDER[t] = +(d?.kind === "powder"); LIQUID[t] = +(d?.kind === "liquid"); GAS[t] = +(d?.kind === "gas");
      DENS[t] = d && d.kind !== "solid" ? +d.density || (GAS[t] ? 1 : 12) : 99; STEEP[t] = +!!d?.steep; SLOW[t] = +!!d?.slow;
      custom[t] = d; onHeat[t] = d?.heat || null;
      if (!d) { for (let i = 0; i < N; i++) if (cell[i] === t) put(i, 0); for (const p of flying) if (p.t === t) p.t = 0; }
    },
    /** Une matière de Notes réagit autrement à la chaleur ; `null` = comme avant. */
    onHeat(t, fn) { onHeat[t] = fn; },
    /** Le haut en bas : seulement la partie visible (entre les murs). */
    flip() {
      let top = 0;
      while (top < WH && wall[top * WW + (WW >> 1)]) top++;
      for (let a = top, b = WH - 1; a < b; a++, b--) for (let x = 0; x < WW; x++) for (const g of [cell, aux, tone]) { const i = a * WW + x, j = b * WW + x, v = g[i]; g[i] = g[j]; g[j] = v; }
      vel.fill(0); nxt.fill(1);
    },
    wakeAll() { nxt.fill(1); },
    awake: () => flying.length > 0 || tick - flowed < 6 || nxt.includes(1),
    count(t) { let n = 0; for (let i = 0; i < N; i++) if (cell[i] === t) n++; return n; },
  };
}

/* ================== La page ================== */
ICONS.sable = '<path d="M5 3h14M5 21h14M7 3v3.5c0 2 5 4 5 5.5s-5 3.5-5 5.5V21M17 3v3.5c0 2-5 4-5 5.5s5 3.5 5 5.5V21"/>';
Object.assign(ICONS, { // outils des extensions
  wind: '<path d="M3 9h11a3 3 0 1 0-3-3M3 14h15a3 3 0 1 1-3 3M3 19h7"/>', windLeft: '<path d="M21 9H10a3 3 0 1 1 3-3M21 14H6a3 3 0 1 0 3 3M21 19h-7"/>',
  rain: '<path d="M7 14a4.5 4.5 0 1 1 1-8.9A5.5 5.5 0 0 1 18.5 7 3.6 3.6 0 0 1 18 14M8 17l-1 3M12.5 17l-1 3M17 17l-1 3"/>', snowfall: '<path d="M7 13a4.5 4.5 0 1 1 1-8.9A5.5 5.5 0 0 1 18.5 6 3.6 3.6 0 0 1 18 13M8 17h.01M12 20h.01M16 17h.01M12 15.5h.01"/>',
  bolt: '<path d="M13 2 5 13.5h6L10 22l9-12h-6.5Z"/>', meteor: '<circle cx="8.5" cy="15.5" r="5.5"/><path d="M21 3l-8.5 8.5M15 3l-5 5M21 9l-5 5"/>', swirl: '<path d="M4 5h16M6.5 9.500h11M9 14h7M10.5 18.500h3"/>',
  magnet: '<path d="M12 3v7M9 7.5l3 3 3-3M12 21v-7M9 16.5l3-3 3 3M3 12h5M5.5 9.5l2.5 2.5-2.5 2.5M21 12h-5M18.5 9.5 16 12l2.5 2.5"/>', burst: '<path d="M12 9V2.5M9.5 5 12 2.5 14.5 5M12 15v6.5M9.5 19l2.5 2.5 2.5-2.5M9 12H2.5M5 9.5 2.5 12 5 14.5M15 12h6.5M19 9.5l2.5 2.5-2.5 2.5"/>',
  hand: '<path d="M7 12.5V6.8a1.6 1.6 0 0 1 3.2 0V11V4.6a1.6 1.6 0 0 1 3.2 0V11V6a1.6 1.6 0 0 1 3.2 0v6V9a1.6 1.6 0 0 1 3.2 0v5.5a6.8 6.8 0 0 1-6.8 6.8c-3 0-4.5-1.4-6-4L4.3 13.700a1.6 1.6 0 0 1 2.7-1.700Z"/>', flame: '<path d="M12 3c.5 3.5 5.5 5.5 5.5 10.500a5.5 5.5 0 0 1-11 0c0-2 1-3.5 2-4.5.3 1.5 1 2.3 2 2.500C10 8.5 10.5 5.5 12 3Z"/>', cold: '<path d="M12 3v18M4.2 7.500l15.6 9M19.8 7.500l-15.6 9M9.5 4.5 12 7l2.5-2.500M9.5 19.5 12 17l2.5 2.5"/>',
  blend: '<path d="M4 8h9a4 4 0 0 1 4 4M14 9l3 3 3-3M20 16h-9a4 4 0 0 1-4-4M10 15l-3-3-3 3"/>', line: '<path d="M5 19 19 5"/><circle cx="4.5" cy="19.5" r="1.5"/><circle cx="19.5" cy="4.5" r="1.5"/>', frame: '<path d="M4 5v14h16V5"/>', bucket: '<path d="m5 11 7-7 7.5 7.5-7 7a2 2 0 0 1-2.8 0L5 13.800a2 2 0 0 1 0-2.800ZM5 11.500h14M21 16c1 1.5 1.5 2.3 1.5 3a1.5 1.5 0 0 1-3 0c0-.7.5-1.5 1.5-3Z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>', slow: '<path d="M4 16a8 8 0 1 1 16 0M12 16l-4-4M4 20h16"/>', flip: '<path d="M8 20V5M4.5 8.5 8 5l3.5 3.500M16 4v15M12.5 15.5 16 19l3.5-3.5"/>', quake: '<path d="M2.5 12h3.500l2-6 3.5 13 3-10 2 5 1.5-2h3.5"/>', photo: '<path d="M4 8h3.500L9 5.500h6L16.5 8H20a1 1 0 0 1 1 1v9.500a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.5" r="3.5"/>',
});
const bac = {
  on: false, W: 860, H: 430, S: null, mat: M.SABLE, size: 4, undo: [], held: null, raf: 0, last: 0, acc: 0, saveAt: 0,
  view: { X0: 0, Y0: 0, w: 0, h: 0, px: 3, oy: 0 }, mouse: null, prefs: (() => { try { return JSON.parse(localStorage.getItem("notes.bac") || "{}") || {}; } catch { return {}; } })(),
};
try { localStorage.removeItem("notes.saison"); } catch { /* anciens décors de saison, retirés */ }

/* ---------- ce que les extensions ajoutent (notes.sandbox) ---------- */
/** `mats` : matières d'extension par place (14 à 25). `extras` : outils, effets et boutons. `rules` : réactions à la chaleur. */
Object.assign(bac, { mats: new Map(), extras: [], rules: [], tab: "", tool: null, paused: false, speed: 1, due: 0 });
const bacMat = (k) => MATIERES[k] || bac.mats.get(+k)?.look;
/** La chaleur sur une matière de Notes : toutes les extensions qui l'ont demandé. */
function bacRules() { for (let t = 1; t < 14; t++) { const l = bac.rules.filter((q) => q.t === t); bac.S?.onHeat(t, l.length ? (i, p) => l.some((q) => q.fn(i, p)) : null); } }
const bacEffects = () => bac.extras.filter((e) => e.on && e.step);

/* ---------- garder, annuler ---------- */
/** Par suites : lettre = matière, nombre en base 36 = longueur. Devant : le nom des matières d'extension. */
function bacPack() {
  const { cell } = bac.S, used = new Set();
  let out = "", last = -1, n = 0;
  const end = () => { if (n) out += String.fromCharCode(97 + last) + n.toString(36).toUpperCase(); };
  for (let i = 0; i < bac.W * bac.H; i++) {
    const v = cell[i], c = v === M.VAPEUR ? M.EAU : v === M.FEU ? 0 : v;
    if (c > M.VAPEUR) used.add(c);
    if (c === last) n++; else { end(); last = c; n = 1; }
  }
  end();
  return used.size ? JSON.stringify([...used].map((t) => [t, bac.mats.get(t)?.key])) + "\n" + out : out;
}
function bacUnpack(s) {
  let p = 0, names = [];
  if (s[0] === "[") { const k = s.indexOf("\n"); names = JSON.parse(s.slice(0, k)); s = s.slice(k + 1); }
  const now = {}; // place d'une matière d'extension aujourd'hui ; extension absente : ses cases restent vides
  for (const [t, key] of names) now[t] = [...bac.mats].find(([, m]) => m.key === key)?.[0] || 0;
  for (const m of s.matchAll(/([a-z])([0-9A-Z]+)/g)) {
    const n = parseInt(m[2], 36), c = m[1].charCodeAt(0) - 97, t = c > M.VAPEUR ? now[c] || 0 : c === M.FEU || c === M.VAPEUR ? 0 : c;
    if (p + n > bac.W * bac.H) break;
    if (t) for (let i = p; i < p + n; i++) bac.S.put(i, t);
    p += n;
  }
}
function bacStore() {
  bac.saveAt = 0;
  try { const s = bacPack(); if (s.length < 600000) localStorage.setItem("notes.bac.scene", s); } catch { /* stockage plein : tant pis */ }
}
const bacKeep = () => { bac.saveAt = performance.now() + 1000; };
function bacRemember() {
  bac.undo.push([bac.S.cell.slice(), bac.S.aux.slice(), bac.S.tone.slice()]);
  if (bac.undo.length > 12) bac.undo.shift();
  bacBar();
}

/* ---------- barre ---------- */
function bacChoose(k) {
  const { S } = bac, x = bac.extras.find((e) => e.key === k);
  if (k === "fermer") { bacClose(); return; }
  if (x?.type === "tool") bac.tool = bac.tool === x ? null : x;
  else if (x?.type === "effect") { bacEffect(x, !x.on); bac.box.querySelector(".bac-zone p").hidden = true; }
  else if (x) { if (x.undo) bacRemember(); x.run(S); bacKeep(); }
  else if (k === "annuler") { const u = bac.undo.pop(); if (u) { S.cell.set(u[0]); S.aux.set(u[1]); S.tone.set(u[2]); for (let i = 0; i < S.cell.length; i++) if (S.cell[i] > M.VAPEUR && !bac.mats.has(S.cell[i])) S.cell[i] = 0; S.flying.length = 0; S.wakeAll(); bacKeep(); } }
  else if (k === "vider") { bacRemember(); S.cell.fill(0); S.aux.fill(0); S.flying.length = 0; bacKeep(); }
  else { bac.mat = +k; if (!bac.tool?.material || !+k) bac.tool = null; } // « ligne », « remplir »… gardent la matière choisie
  bacBar(); bacWake();
}
/** Allume ou coupe un effet ; ceux du même groupe exclusif (`only`) s'arrêtent. */
function bacEffect(x, on) {
  if (on && x.only) for (const e of bac.extras) if (e !== x && e.on && e.only === x.only) bacEffect(e, false);
  if (x.on === on) return;
  x.on = on;
  x.change?.(on, bac.S);
}
/** Boutons de la barre. Des onglets seulement quand une extension ajoute quelque chose : la barre garde la même hauteur. */
function bacRender() {
  if (!bac.box) return;
  const groups = new Map([["Matières", Object.keys(MATIERES).map((k) => ({ key: k, label: MATIERES[k][0], mat: true }))]]);
  const add = (g, it) => { if (!groups.has(g)) groups.set(g, []); groups.get(g).push(it); };
  for (const [t, m] of bac.mats) if (!m.hidden) add(m.group, { key: t, label: m.look[0], tip: m.tip, mat: true });
  for (const x of bac.extras) add(x.group, x);
  if (!groups.has(bac.tab)) bac.tab = "Matières";
  const btn = (it) => `<button type="button" data-k="${esc(String(it.key))}" aria-label="${esc(it.label)}"${it.tip ? ` data-tip="${esc(it.tip)}"` : ""}>${it.mat ? "<i></i>" : svg(it.icon)}<span>${esc(it.label)}</span></button>`;
  const bar = bac.box.querySelector(".bac-bar");
  bar.classList.toggle("tabs", groups.size > 1);
  bar.innerHTML = `${groups.size > 1 ? `<div class="bac-tabs" role="tablist">${[...groups.keys()].map((g) => `<button type="button" role="tab" data-tab="${esc(g)}" aria-selected="${g === bac.tab}">${esc(g)}</button>`).join("")}</div>` : ""}<div class="bac-items" role="toolbar" aria-label="${esc(bac.tab)}">${groups.get(bac.tab).map(btn).join("")}</div>
    <div class="bac-fixed">${[{ key: 0, icon: "eraser", label: "Gomme", tip: "Aussi avec le clic droit" }, { key: "annuler", icon: "undo", label: "Annuler" }, { key: "vider", icon: "trash", label: "Vider" }, { key: "fermer", icon: "x", label: "Fermer" }].map(btn).join("")}</div>`;
  bacBar();
}
function bacBar() {
  for (const b of bac.box.querySelectorAll(".bac-bar button[data-k]")) {
    const k = b.dataset.k, x = bac.extras.find((e) => e.key === k);
    if (k === "annuler") { b.disabled = !bac.undo.length; continue; }
    const on = x ? (x.type === "tool" ? bac.tool === x : !!x.on) : +k === bac.mat && (!bac.tool || !!bac.tool.material);
    if (k === "vider" || k === "fermer" || x?.type === "action") continue;
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on);
    if (!x && +k) b.firstChild.style.background = bacMat(k)[bac.dark ? 1 : 2];
  }
}
function bacBuild() {
  const box = (bac.box = document.createElement("div"));
  box.id = "bac"; box.hidden = true;
  box.innerHTML = `<div class="bac-bar"></div><div class="bac-zone"><canvas aria-label="Bac à sable"></canvas><p>Choisis une matière et dessine. Molette : taille du trait.</p></div>`;
  el.empty.after(box);
  bac.cv = box.querySelector("canvas"); bac.ctx = bac.cv.getContext("2d");
  bac.small = document.createElement("canvas");
  bac.S = sandWorld(bac.W, bac.H);
  for (const [t, m] of bac.mats) bac.S.define(t, m.def(bac.S));
  bacRules(); bacRender();
  try { bacUnpack(localStorage.getItem("notes.bac.scene") || ""); } catch { /* scène abîmée : on repart de zéro */ }
  box.querySelector(".bac-bar").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.tab) { bac.tab = b.dataset.tab; bacRender(); box.querySelector(`[data-tab="${CSS.escape(bac.tab)}"]`)?.focus({ preventScroll: true }); } else bacChoose(b.dataset.k); });
  const c = bac.cv, at = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height)]; };
  c.addEventListener("pointerdown", (e) => {
    if (bac.held || (e.button !== 0 && e.button !== 2)) return;
    e.preventDefault(); c.setPointerCapture(e.pointerId);
    bacRemember(); box.querySelector(".bac-zone p").hidden = true; bac.mouse = at(e); bac.held = { mat: e.button === 2 ? 0 : bac.mat, tool: e.button === 2 ? null : bac.tool, p: bacCell(...bac.mouse) };
    if (bac.held.tool) bacTool("down", bac.held.p); else bacPaint(...bac.held.p); bac.saveAt = 0; bacWake();
  });
  c.addEventListener("pointermove", (e) => { bac.mouse = at(e); if (bac.held) { const p = bacCell(...bac.mouse); if (bac.held.tool) bacTool("move", p); else bacLine(p); } bacWake(); });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) c.addEventListener(t, bacRelease);
  c.addEventListener("pointerleave", () => { bac.mouse = null; bacWake(); });
  c.addEventListener("contextmenu", (e) => e.preventDefault());
  c.addEventListener("wheel", (e) => { if (e.ctrlKey || !e.deltaY) return; bac.size = Math.max(0, Math.min(16, bac.size - Math.sign(e.deltaY))); bacWake(); }, { passive: true });
  new ResizeObserver(bacResize).observe(box.querySelector(".bac-zone"));
  new MutationObserver(() => { if (bac.on) bacResize(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
}

/* ---------- taille, couleurs, dessin ---------- */
function bacResize() {
  const z = bac.cv.parentElement, dpr = Math.min(2, devicePixelRatio || 1), cw = Math.round(z.clientWidth * dpr), ch = Math.round(z.clientHeight * dpr), v = bac.view, { S, W, H } = bac;
  if (!cw || !ch) return;
  bac.dark = document.documentElement.classList.contains("dark");
  bac.cv.width = cw; bac.cv.height = ch;
  v.px = Math.max(Math.round(3 * dpr), Math.ceil(cw / (W - 2)), Math.ceil(ch / (H - 1)));
  v.w = Math.ceil(cw / v.px); v.h = Math.ceil(ch / v.px); v.oy = ch - v.h * v.px; v.X0 = Math.floor((W - v.w) / 2); v.Y0 = H - v.h;
  bac.small.width = v.w; bac.small.height = v.h; bac.img = bac.small.getContext("2d").createImageData(v.w, v.h);
  // la fenêtre est le bac : ce qui dépasse est gardé, immobile, et revient quand on agrandit
  for (let y = 0; y <= H; y++) for (let x = 0; x < W; x++) S.wall[y * W + x] = x < Math.max(1, v.X0) || x >= Math.min(W - 1, v.X0 + v.w) || y < Math.max(1, v.Y0) || y >= H ? 1 : 0;
  const rgb = (c, k = 1) => { const q = (n) => Math.max(0, Math.min(255, Math.round(n * k))); return ((255 << 24) | (q(c[2]) << 16) | (q(c[1]) << 8) | q(c[0])) >>> 0; };
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), col = (k) => hex(MATIERES[k][bac.dark ? 1 : 2]);
  bac.lut = new Uint32Array(26 * 4);
  for (const [t, m] of bac.mats) for (let j = 0; j < 4; j++) bac.lut[t * 4 + j] = rgb(hex(m.look[bac.dark ? 1 : 2]), m.flat ? 1 : [0.95, 0.985, 1.015, 1.05][j]);
  for (const k of Object.keys(MATIERES)) for (let j = 0; j < 4; j++) bac.lut[k * 4 + j] = rgb(col(k), [M.EAU, M.HUILE, M.METAL, M.GLACE].includes(+k) ? 1 : [0.95, 0.985, 1.015, 1.05][j]);
  for (let j = 0; j < 4; j++) bac.lut[M.VAPEUR * 4 + j] = rgb(hex(bac.dark ? "#59626d" : "#c3ccd6"));
  bac.hot = Uint32Array.from({ length: 26 }, (_, i) => rgb(col(M.METAL).map((c, j) => c * (1 - i / 25) + [214, 84, 44][j] * (i / 25)))); // métal chaud, du gris au rouge
  S.wakeAll(); bacBar(); bacWake();
}
const bacCell = (x, y) => { const v = bac.view; return [Math.floor(v.X0 + x / v.px), Math.floor(v.Y0 + (y - v.oy) / v.px)]; };
function bacDraw() {
  const { S, W, view: v, ctx } = bac, { cell, aux, tone } = S, out = new Uint32Array(bac.img.data.buffer);
  for (let y = 0, k = 0; y < v.h; y++) for (let x = 0, i = (y + v.Y0) * W + v.X0; x < v.w; x++, i++, k++) {
    const c = cell[i];
    out[k] = !c ? 0 : c === M.METAL ? bac.hot[(aux[i] / 10) | 0] : (c === M.BOIS || c === M.PLANTE) && aux[i] ? bac.lut[M.FEU * 4 + tone[i]] : bac.lut[c * 4 + tone[i]];
  }
  for (const p of S.flying) { const x = Math.floor(p.x) - v.X0, y = Math.floor(p.y) - v.Y0; if (x >= 0 && x < v.w && y >= 0 && y < v.h) out[y * v.w + x] = bac.lut[p.t * 4 + p.c]; }
  if (bac.held?.tool?.ghost) bac.held.tool.ghost((x, y, t, c = 1) => { x -= v.X0; y -= v.Y0; if (x >= 0 && x < v.w && y >= 0 && y < v.h) out[y * v.w + x] = bac.lut[t * 4 + c]; }, S); // aperçu d'un outil
  bac.small.getContext("2d").putImageData(bac.img, 0, 0);
  ctx.clearRect(0, 0, bac.cv.width, bac.cv.height);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bac.small, 0, v.oy, v.w * v.px, v.h * v.px);
  if (bac.mouse) { ctx.strokeStyle = bac.dark ? "rgba(255,255,255,.45)" : "rgba(0,0,0,.4)"; ctx.lineWidth = v.px / 3; ctx.beginPath(); ctx.arc(...bac.mouse, (bac.size + 0.5) * v.px, 0, 7); ctx.stroke(); } // taille du trait
}

/* ---------- verser ---------- */
const bacSolid = (k) => !bac.S.POWDER[k] && !bac.S.LIQUID[k] && !bac.S.GAS[k]; // gomme comprise
function bacPaint(cx, cy) {
  const { S, size, W, H } = bac, k = bac.held.mat, solid = bacSolid(k), pour = solid ? 1 : S.GAS[k] ? 0.12 : S.LIQUID[k] ? 0.3 : 0.18;
  for (let y = Math.max(1, cy - size); y <= Math.min(H - 1, cy + size); y++) for (let x = Math.max(1, cx - size); x <= Math.min(W - 2, cx + size); x++) {
    const i = y * W + x, c = S.cell[i];
    if ((x - cx) ** 2 + (y - cy) ** 2 > size * size + size * 0.8 || S.wall[i]) continue;
    if (!k) { if (c) S.put(i, 0); } else if ((!c || (solid && (S.LIQUID[c] || S.GAS[c]))) && Math.random() < pour) S.put(i, k, k === M.FEU ? 40 : 0);
  }
}
function bacLine([a, b]) {
  const [x, y] = bac.held.p, n = Math.max(1, Math.ceil(Math.max(Math.abs(a - x), Math.abs(b - y)) / (bacSolid(bac.held.mat) ? 1 : Math.max(1, bac.size / 2))));
  for (let i = 1; i <= n; i++) bacPaint(Math.round(x + ((a - x) * i) / n), Math.round(y + ((b - y) * i) / n));
  bac.held.p = [a, b];
}
/** Un geste d'un outil d'extension : { x, y, dx, dy (depuis le dernier), size, material }. */
function bacTool(what, p = bac.held.p) {
  const h = bac.held, f = h.tool[what];
  const at = { x: p[0], y: p[1], dx: p[0] - h.p[0], dy: p[1] - h.p[1], size: bac.size, material: bac.mat };
  h.p = p;
  if (f) f(at, bac.S);
}
function bacRelease() { if (!bac.held) return; if (bac.held.tool) bacTool("up"); bac.held = null; bacKeep(); bacWake(); }

/* ---------- le temps passe, seulement quand il le faut ---------- */
function bacFrame(now) {
  bac.raf = 0;
  if (!bac.on || document.hidden) return;
  const { S } = bac;
  bac.acc = Math.min(bac.acc + Math.max(0, now - bac.last) / 1000, 0.05); bac.last = now;
  const fx = bacEffects();
  while (bac.acc >= 1 / 60) {
    bac.acc -= 1 / 60;
    if (bac.held) { if (bac.held.tool) bacTool("hold"); else bacPaint(...bac.held.p); }
    if (bac.paused || (bac.due += bac.speed) < 1) continue;
    bac.due -= 1;
    for (const e of fx) if (e.on) e.step(S);
    if (S.awake()) S.step();
  }
  bacDraw();
  const quiet = bac.paused || (!S.awake() && !bacEffects().length);
  if (bac.saveAt && !bac.held && (quiet || now > bac.saveAt + 5000)) bacStore();
  if (!quiet || bac.held || bac.saveAt) bac.raf = requestAnimationFrame(bacFrame);
}
function bacWake() { if (bac.raf || !bac.on || document.hidden || !bac.lut) return; bac.last = performance.now(); bac.raf = requestAnimationFrame(bacFrame); }
document.addEventListener("visibilitychange", bacWake);
addEventListener("blur", bacRelease);

/* ---------- ouvrir, fermer ---------- */
/** Page d'accueil (aucune note ouverte). */
async function bacHome() {
  noteToFront();
  if (!el.empty.hidden) return;
  await flush();
  closeEditor();
  if (typeof tabsRender === "function") tabsRender();
}
async function bacOpen() {
  settingsPanel?.close?.();
  await bacHome();
  if (!bac.box) bacBuild();
  bac.on = true; bac.box.hidden = false; el.empty.classList.add("bac-on");
  bacResize();
}
function bacClose() {
  if (!bac.on) return;
  bacRelease(); for (const e of bac.extras) bacEffect(e, false); bacStore(); // rien ne continue bac fermé
  bac.on = false; bac.box.hidden = true; el.empty.classList.remove("bac-on");
  cancelAnimationFrame(bac.raf); bac.raf = 0;
}
{
  const shown = showEditor;
  showEditor = function (show) { if (show) bacClose(); return shown(show); };
}
addEventListener("keydown", (e) => {
  if (!bac.on || el.modalRoot.children.length || e.target.closest?.("input, textarea, [contenteditable]")) return;
  if (e.key === "Escape") { e.preventDefault(); bacClose(); }
  else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "z") { e.preventDefault(); bacChoose("annuler"); }
});

/* ---------- notes.sandbox ---------- */
function bacApi(rt, alive) {
  const { ext } = rt, id = (o, what) => { if (!/^[a-z0-9-]{1,30}$/.test(o.id || "")) throw new Error(`${what} : « id » en minuscules, chiffres et tirets.`); return ext.id + "/" + o.id; };
  /** Fonction appelée des milliers de fois par seconde : une erreur la coupe pour de bon, avec un seul message. */
  const once = (fn, where) => { if (typeof fn !== "function") return undefined; let dead = false; return (...a) => { if (dead) return undefined; try { return fn(...a); } catch (e) { dead = true; extReport(ext, e, where); return undefined; } }; };
  const color = (c) => { const l = [].concat(c || "#999999"); if (!l.every((x) => /^#[0-9a-f]{6}$/i.test(x))) throw new Error("sandbox.material : couleurs « #rrggbb »."); return [l[0], l[1] || l[0]]; };
  const refresh = () => { bacRender(); if (bac.on) bacResize(); };
  const extra = (type, o, fns) => {
    const x = { type, key: id(o, "sandbox." + type), label: String(o.label || o.id), tip: o.description ? String(o.description) : "", group: String(o.group || "Outils"), icon: ICONS[o.icon] ? o.icon : "puzzle", ...fns };
    if (!alive()) return EXT_NOOP;
    if (bac.extras.some((e) => e.key === x.key)) throw new Error(`sandbox.${type} : « ${o.id} » existe déjà.`);
    bac.extras.push(x); refresh();
    const undo = extTrack(rt, () => { if (bac.held?.tool === x) bacRelease(); if (bac.tool === x) bac.tool = null; bacEffect(x, false); bac.extras.splice(bac.extras.indexOf(x), 1); refresh(); });
    return Object.freeze({ dispose: undo.dispose, get on() { return !!x.on; }, set(on) { if (type === "effect" && bac.on && bac.extras.includes(x)) { bacEffect(x, !!on); bacBar(); bacWake(); } } });
  };
  return Object.freeze({
    /** Nouvelle matière : { id, label, colors, kind, density, steep, slow, flat, tough, hidden, group, start, step, heat, blast, debris }. Renvoie { code, dispose }. */
    material(o = {}) {
      const key = id(o, "sandbox.material");
      if (!["powder", "liquid", "gas", "solid"].includes(o.kind)) throw new Error("sandbox.material : kind = « powder », « liquid », « gas » ou « solid ».");
      const look = [String(o.label || o.id), ...color(o.colors)];
      if (!alive()) return { code: 0, dispose() {} };
      let t = 14;
      while (bac.mats.has(t)) t++;
      if (t > 25) throw new Error("sandbox.material : plus de place (12 matières d'extension au plus).");
      const step = once(o.step, `matière « ${look[0]} »`), heat = once(o.heat, `chaleur de « ${look[0]} »`), blast = once(o.blast, `souffle sur « ${look[0]} »`);
      const m = { key, look, tip: o.description ? String(o.description) : "", group: String(o.group || "Matières +"), hidden: !!o.hidden, flat: !!o.flat, start: +o.start || 0,
        def: (S) => ({ kind: o.kind, density: o.density, steep: o.steep, slow: o.slow, tough: o.tough, debris: +o.debris || 0, step: step && ((i) => step(i, S)), heat: heat && ((i, p) => heat(i, p, S)), blast: blast && ((i) => blast(i, S)) }) };
      bac.mats.set(t, m); bac.S?.define(t, m.def(bac.S)); refresh();
      const undo = extTrack(rt, () => { bac.mats.delete(t); if (bac.mat === t) bac.mat = M.SABLE; bac.S?.define(t, null); refresh(); });
      return Object.freeze({ code: t, dispose: undo.dispose });
    },
    /** Une matière de Notes réagit autrement à la chaleur : onHeat("SABLE", (i, puissance, monde) => vrai si elle a réagi). */
    onHeat(name, fn) {
      if (!M[name]) throw new Error("sandbox.onHeat : matière inconnue.");
      const f = once(fn, "sandbox.onHeat"), q = { t: M[name], fn: (i, p) => f(i, p, bac.S) };
      if (!alive()) return EXT_NOOP;
      bac.rules.push(q); bacRules();
      return extTrack(rt, () => { bac.rules.splice(bac.rules.indexOf(q), 1); bacRules(); });
    },
    /** Outil tenu à la souris : { id, label, icon, group, material, down, move, hold, up, ghost }. */
    tool: (o = {}) => extra("tool", o, { material: !!o.material, ...Object.fromEntries(["down", "move", "hold", "up", "ghost"].map((k) => [k, once(o[k], `outil « ${o.label} »`)])) }),
    /** Effet qu'on allume et qu'on coupe : { id, label, icon, group, only, step(monde), change(allumé, monde) }. */
    effect: (o = {}) => extra("effect", o, { on: false, only: o.only ? ext.id + "/" + o.only : "", step: once(o.step, `effet « ${o.label} »`), change: once(o.change, `effet « ${o.label} »`) }),
    /** Bouton qui fait une chose : { id, label, icon, group, undo, run(monde) }. */
    action: (o = {}) => { const run = o.run; if (typeof run !== "function") throw new Error("sandbox.action : il faut une fonction (run)."); return extra("action", o, { undo: !!o.undo, run: extGuard(rt, run, `bouton « ${o.label} »`) }); },
    /** Matières de Notes : { SABLE: 1, EAU: 2… }. */
    M: Object.freeze({ ...M }),
    open: () => (alive() ? bacOpen() : null),
    /** Partie visible, en cases : { x, y, w, h }. */
    view: () => ({ x: bac.view.X0, y: bac.view.Y0, w: bac.view.w, h: bac.view.h }),
    /** Temps du bac : pause (vrai / faux) et vitesse (0,1 à 1). */
    time({ pause, speed } = {}) { if (!alive()) return; if (pause !== undefined) bac.paused = !!pause; if (speed !== undefined) bac.speed = Math.max(0.1, Math.min(1, +speed || 1)); bacWake(); },
    /** Le dessin en PNG (Blob), sur le fond du thème. */
    async picture() {
      if (!bac.on) return null;
      const c = document.createElement("canvas"), x = c.getContext("2d"), mouse = bac.mouse;
      bac.mouse = null; bacDraw(); bac.mouse = mouse;
      c.width = bac.cv.width; c.height = bac.cv.height;
      x.fillStyle = bac.dark ? "#111113" : "#ffffff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(bac.cv, 0, 0);
      return new Promise((ok) => c.toBlob(ok, "image/png"));
    },
    /** Le dessin enregistré en PNG, là où l'utilisateur le choisit. */
    async savePicture(title = "Bac à sable") {
      const blob = await this.picture();
      if (!blob) return null;
      try {
        const path = await invoke("save_drawing", { title: String(title), ext: "png", bytes: [...new Uint8Array(await blob.arrayBuffer())] });
        if (path) toast(`Enregistré : ${fileName(path)}`, "ok", { label: "Afficher", fn: () => invoke("show_in_folder", { path }) });
        return path;
      } catch (e) { toast(String(e.message || e), "error"); return null; }
    },
  });
}

/* ---------- bouton de l'accueil et réglage ---------- */
function bacButton() {
  let b = document.getElementById("emptyBac");
  if (bac.prefs.off) { b?.remove(); return; }
  if (b) return;
  b = document.createElement("button");
  b.className = "btn"; b.id = "emptyBac"; b.type = "button"; b.innerHTML = `${svg("sable")}<span>Bac à sable</span>`;
  b.addEventListener("click", bacOpen);
  el.empty.querySelector(".empty-actions").appendChild(b);
}
bacButton();
{
  const before = focusSettings;
  focusSettings = function (d) {
    before(d);
    const at = d.querySelector("#sLayout");
    if (!at || d.querySelector("#sBac")) return;
    at.insertAdjacentHTML("beforebegin", `<div id="sBac"><h4>${svg("sable")} Page d'accueil</h4><div class="s-row"><div><b>Bac à sable</b><small>Un bouton sur la page d'accueil pour jouer avec du sable, de l'eau, de la neige, du métal, de la lave…</small></div><button class="switch" role="switch" aria-label="Bac à sable"><span class="knob"></span></button></div></div>`);
    const b = d.querySelector("#sBac .switch"), show = () => { b.classList.toggle("on", !bac.prefs.off); b.setAttribute("aria-checked", !bac.prefs.off); };
    b.addEventListener("click", () => { bac.prefs.off = !bac.prefs.off; try { localStorage.setItem("notes.bac", JSON.stringify(bac.prefs)); } catch { /* tant pis */ } if (bac.prefs.off) bacClose(); bacButton(); show(); });
    show();
  };
}
BUILTIN_COMMANDS.push(["bac", "Bac à sable", bacOpen]);
