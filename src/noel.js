/* ================== Décor de Noël (saison.js) ==================
   La neige est une matière : une grille de cases (`grid` : 0 rien, 1 neige fraîche qui coule, 2 neige tassée
   qui tient). Palette d'outils à gauche : la main (attraper, rouler, lancer, poser une boule ; déplacer un
   objet), la neige (dessiner), la pelle (creuser ; aussi au clic droit), les moules et des objets à planter.
   Ce qui bouge (boules lancées, morceaux détachés, objets qui tombent) est un vrai corps du moteur physique
   (physique.js) : il bascule, roule, rebondit, se casse, puis redevient de la neige une fois arrêté. Le relief
   est donné au moteur par carrés de `CH` cases, seulement autour de ce qui bouge. Une création dont le poids
   dépasse son appui bascule ; une boule lancée assez fort coupe un cou de neige. Le monde a une taille fixe (640 × 320 cases, centré en
   bas de la fenêtre) : agrandir ou réduire la fenêtre ne perd rien. Créations gardées dans `h.data`. */

const NOEL_OBJ = {
  charbon: ["Charbon", ["Kk", "KK"]],
  carotte: ["Carotte", [".OOo...", "oOOOOOO", ".OoO..."]],
  baton: ["Bâton", ["......B.B", ".......BB", "....BBbB.", "...Bb....", "..Bb.....", ".Bb......", "Bb......."]],
  echarpe: ["Écharpe", [".AAAAAAAAAAA.", "AAAAAAAAAAAAa", ".aaaaaaaaaaa.", "..AAa........", "..AAa........", "..WWw........", "..AAa........", "..A.a........"]],
  bonnet: ["Bonnet", ["....RRRRR....", "..RRRRRRRr...", ".RRRRRRRRrr..", ".RRRRRRRRr.r.", "RRRRRRRRRRrWW", "WWWWWWWWWWWWW", "wwwwwwwwwww.."]],
  chapeau: ["Chapeau", ["...HHHHHHh...", "...HHHHHHh...", "...HHHHHHh...", "...HHHHHHh...", "...AAAAAAa...", "...HHHHHHh...", "HHHHHHHHHHHHh", ".hhhhhhhhhhh."]],
  fenetre: ["Fenêtre", ["bbbbbbb", "bYYbYYb", "bYYbYyb", "bbbbbbb", "bYYbYyb", "bYybyyb", "bbbbbbb"]],
  porte: ["Porte", ["..bbbbb..", ".bBBBBBb.", "bBBbBbBBb", "bBBbBbBBb", "bBBbBbBBb", "bBBbBbYBb", "bBBbBbBBb", "bBBbBbBBb", "bBBbBbBBb", "bBBbBbBBb"]],
  lanterne: ["Lanterne", ["..HHH..", ".H...H.", "..HHH..", ".HYYYh.", ".HYWYh.", ".HYWYh.", ".HYYYh.", "HHHHHhh"]],
  drapeau: ["Drapeau", ["HAAA....", "HAAAAAA.", "HAAAAAAA", "HAAAAaa.", "HAaa....", "H.......", "H.......", "H.......", "H.......", "H.......", "H......."]],
  sapin: ["Sapin", null],
  cadeau: ["Cadeau", ["..YY.YY..", "...YYY...", "RRRRYRRRr", "rrrrYrrrr", ".RRRYRRr.", ".RRRYRRr.", ".RRRYRRr.", ".rrrYrrr."]],
  etoile: ["Étoile", ["...Y...", "...Y...", "..YYY..", "YYYYYYy", ".YYYYy.", ".YY.yy.", ".Y...y."]],
};
/** Plantés tout droits dans la neige quand ils retombent debout. */
const NOEL_PIQUE = ["sapin", "drapeau", "baton", "lanterne"];
/** Moules : « # » = neige, « o » = petit creux sombre. */
const NOEL_MOULES = {
  tour: ["Tour", ["###..###..###", "###..###..###", "#############", "#############", ".###########.", ".###########.", ".#####o#####.", ".#####o#####.", ".#####o#####.", ".###########.", ".###########.", ".###########.", ".###########.", ".###########.", "#############", "#############"]],
  igloo: ["Igloo", (() => {
    const out = [];
    for (let y = 0; y < 13; y++) { let s = ""; for (let x = 0; x < 27; x++) { const d = Math.hypot(x - 13, (y - 13) * 1.02), door = Math.hypot(x - 13, (y - 13) * 0.75) < 4.2; s += d > 13.3 || door ? "." : y % 4 === 3 || ((x + (Math.floor(y / 4) % 2) * 3) % 7 === 0) ? "o" : "#"; } out.push(s); }
    return out;
  })()],
  chat: ["Chat", ["#.......#....", "##.....##....", "#########....", "##o###o##....", "#########..##", "####o####...#", ".#######....#", "..#########.#", "..##########.", "..#########..", "..#########..", "..##.###.##.."]],
  coeur: ["Cœur", ["..###...###..", ".#####.#####.", "#############", "#############", "#############", ".###########.", "..#########..", "...#######...", "....#####....", ".....###.....", "......#......"]],
};
const NOEL_PINGOUIN = [
  ["..HHH..", ".HHHHH.", ".HHWKW.", ".HHWWOO", "HHAAAA.", "HHWWWW.", "H.WWWW.", "..WWWw.", "..OO.OO"],
  ["..HHH..", ".HHHHH.", ".HHWKW.", ".HHWWOO", "HHAAAA.", "HHWWWW.", "H.WWWW.", "..WWWw.", "...OOO."],
];
const NOEL_TRAINEAU = ["...........RRR.....", "..........RRRRR....", "...BBB...WWWWWWW...", "..BBBBB...CCKCC....", ".BBBbBBB..WWWWW....", ".BBBBBBB.RRWWWR....", ".BBBBBbB.RRRRRRR...", "rrRRRRRRRRRRRRRrr.r", ".RRRRRRRRRRRRRRRRRr", ".rRRRRRRRRRRRRRRRr.", "...Y......Y....Y...", "YYYYYYYYYYYYYYYYYY."];
const NOEL_RENNE = ["........b.b.b", ".........bbb.", ".........BB..", "........BBKB.", "........BBBBn", ".BBBBBBBBB...", "bBBBBBBBBB...", ".BBBBBBBBB..."];
const NOEL_PATTES = [[".BB....BB....", ".b.b..b.b....", "b...b.b..b..."], [".BB....BB....", "..bb...bb....", "..bb...bb...."]];
const NOEL_PELLE = ["......bb.", "......BBb", ".....Bb..", "....Bb...", ".HHBb....", "HHHHh....", "HHHHh....", "HHHh.....", ".hh......"];

function noelScene(h) {
  const WW = 640, WH = 320, MAX = 13, R = h.rnd, pick = (a) => a[Math.floor(Math.random() * a.length)];
  const { Body, Sleeping } = Matter, phy = phyWorld(), CH = 20, CW = Math.ceil(WW / CH), chunks = [], dirty = new Uint8Array(CW * Math.ceil(WH / CH)).fill(1), hits = [];
  const grid = new Uint8Array(WW * WH), tone = new Uint8Array(WW * WH), solid = new Uint8Array(WW * WH), base = new Int16Array(WW);
  const A = pxScreen(), F = pxScreen();
  const flakes = [], bits = [], balls = [], pieces = [], stuck = [], undo = [];
  let hole = null, objs = [], W = 0, H = 0, X0 = 0, Y0 = 0, t = 0, bg = null, snow = null, img = null, lut = null, bulbs = [], lights = [], tree = null, cabin = null;
  let tool = "main", size = 3, moule = 0, flip = false, held = null, trail = [], sleigh = null, nextSleigh = 14, changed = false, check = 0, rects = "", bar = null, saveAt = 0, sprites = {}, treeShake = 0;
  const pet = { x: 0, y: 0, dir: 1, go: 2, vy: 0, step: 0, oops: 0 };

  /* ---------- grille ---------- */
  const inside = (x, y) => x >= 0 && x < WW && y >= 0 && y < WH;
  const occ = (x, y) => (x < 0 || x >= WW || y >= WH ? true : y < 0 ? false : !!(grid[y * WW + x] || solid[y * WW + x]));
  const toWorld = (x, y) => [X0 + x / A.px, Y0 + (y - A.oy) / A.px];
  const groundTone = (x, y) => { const d = (y - base[x]) / 5 + pxB(x, y) * 0.8; return d < 1.1 ? 1 : d < 2.4 ? 2 : 3; };
  /** Relief changé : le carré est à refaire (et celui du dessous, pour la neige fraîche tassée). */
  const touch = (x, y) => { const k = Math.floor(y / CH) * CW + Math.floor(x / CH); dirty[k] = 1; if (y % CH > CH - 3 && k + CW < dirty.length) dirty[k + CW] = 1; };
  const wakeAt = (x, y) => { hole = hole ? [Math.min(hole[0], x), Math.min(hole[1], y), Math.max(hole[2], x), Math.max(hole[3], y)] : [x, y, x, y]; };
  function set(x, y, v, tn) { if (!inside(x, y) || y >= WH - 2) return; const i = y * WW + x; if (solid[i] && v) return; if (grid[i] === 2 && v !== 2) wakeAt(x, y); grid[i] = v; tone[i] = tn; changed = true; touch(x, y); }
  /** Première case pleine à partir de (x, y) : vers le haut si on est dans la neige, sinon vers le bas. */
  function surface(x, y) {
    x = Math.max(0, Math.min(WW - 1, Math.floor(x))); y = Math.max(0, Math.min(WH - 1, Math.floor(y)));
    if (occ(x, y)) { while (y > 0 && occ(x, y - 1)) y--; return y; }
    while (y < WH && !occ(x, y)) y++;
    return y;
  }
  function disc(cx, cy, r, fn) { for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) { const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy); if (d < r && inside(x, y)) fn(x, y, d); } }
  /** Ombre d'une boule, en trame : lumière en haut à gauche. */
  function ballTone(x, y, cx, cy, r, d) {
    const nx = (x + 0.5 - cx) / r, ny = (y + 0.5 - cy) / r;
    if (d > r - 1) return nx + ny > 0.25 ? 4 : 2;
    return Math.max(0, Math.min(3, Math.floor(0.55 + (nx * 0.6 + ny * 0.85) * 1.5 + pxB(x, y) * 1.1)));
  }
  const stampBall = (cx, cy, r) => disc(cx, cy, r, (x, y, d) => set(x, y, 2, ballTone(x, y, cx, cy, r, d)));
  function stampMoule(cx, cy, rows) { const x0 = Math.round(cx - rows[0].length / 2), y0 = Math.round(cy - rows.length / 2); rows.forEach((r, j) => [...r].forEach((ch, i) => { if (ch !== ".") set(x0 + i, y0 + j, 2, ch === "o" ? 4 : pxB(i, j) < 0.25 + (i / r.length) * 0.5 ? 2 : 1); })); }
  function dig(cx, cy, r) {
    let n = 0;
    disc(cx, cy, r, (x, y) => { if (y < WH - 2 && grid[y * WW + x]) { set(x, y, 0, 0); n++; } });
    objs = objs.filter((o) => { const hitIt = over1(o, cx, cy, 0.5); if (hitIt) { puff(cx, cy, 6); loose(o); } return !hitIt; });
    return n;
  }
  const line = (x0, y0, x1, y1, fn) => { const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0))); for (let i = 1; i <= n; i++) fn(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n); };

  /* ---------- morceaux qui ne tiennent plus ---------- */
  /** Groupes de cases qui se touchent. */
  function groups(cells) {
    const left = new Map(cells.map((c) => [c[1] * 4096 + c[0], c])), out = [];
    for (const [k] of left) {
      if (!left.has(k)) continue;
      const stack = [k], g = [];
      while (stack.length) { const q = stack.pop(), c = left.get(q); if (!c) continue; left.delete(q); g.push(c); stack.push(q + 1, q - 1, q + 4096, q - 4096); }
      out.push(g);
    }
    return out;
  }
  /** Corps de neige : `cells` = [x, y, teinte]. `pose` : morceau déjà en mouvement dont il vient. */
  function addPiece(cells, pose, vx = 0, vy = 0, w = 0) {
    const local = (x, y) => (pose ? phyRot(x - pose.c[0], y - pose.c[1], pose.a) : [x - cells[0][0], y - cells[0][1]]), at = pose ? pose.p : [cells[0][0], cells[0][1]];
    if (cells.length < 9 || pieces.length > 24) { // trop petit : de la poudre
      for (const [x, y, c] of cells) { const [i, j] = local(x + 0.5, y + 0.5); bits.push({ x: at[0] + i, y: at[1] + j, vx: vx + R(-14, 14), vy: vy + R(-20, 0), c: Math.min(2, c), keep: true, life: 6 }); }
      return null;
    }
    const b = phyBody(cells, { density: 0.0008, friction: 0.75, frictionStatic: 1.2, restitution: 0.02 }, true), c = [b.position.x / PHY, b.position.y / PHY];
    if (pose) { const [i, j] = local(c[0], c[1]); Body.setPosition(b, { x: (at[0] + i) * PHY, y: (at[1] + j) * PHY }); Body.setAngle(b, pose.a); }
    phyPush(b, vx, vy, w);
    const p = { b, c, cells, map: new Map(cells.map((q) => [q[1] * 4096 + q[0], q[2]])), objs: [], age: 0, calm: 0, cool: 0.12 };
    b.p = p; phy.add(b); pieces.push(p);
    return p;
  }
  /** Case du morceau sous un point du monde (clé de `map`). */
  const inPiece = (p, x, y) => { const [i, j] = phyRot(x - p.b.position.x / PHY, y - p.b.position.y / PHY, -p.b.angle); return Math.floor(j + p.c[1]) * 4096 + Math.floor(i + p.c[0]); };
  function eachCell(p, fn) {
    const { min, max } = p.b.bounds;
    for (let y = Math.floor(min.y / PHY); y <= max.y / PHY; y++) for (let x = Math.floor(min.x / PHY); x <= max.x / PHY; x++) { const c = p.map.get(inPiece(p, x + 0.5, y + 0.5)); if (c !== undefined) fn(x, y, c); }
  }
  /** Arrêté : il redevient de la neige, à l'angle où il est tombé. */
  function landPiece(p) {
    eachCell(p, (x, y, c) => { if (inside(x, y) && grid[y * WW + x] !== 2) set(x, y, 2, c); });
    for (const o of p.objs) o.on = null;
    phy.remove(p.b); p.done = true; keep();
  }
  /** Choc violent : le morceau se fend, près du point touché. */
  function breakPiece(p, x, y) {
    const [i, j] = phyRot(x - p.b.position.x / PHY, y - p.b.position.y / PHY, -p.b.angle), a = R(0, 6.28), nx = Math.cos(a), ny = Math.sin(a), cx = p.c[0] + i * 0.35, cy = p.c[1] + j * 0.35;
    const side = [[], []], [vx, vy] = phySpeed(p.b), pose = { c: p.c, p: [p.b.position.x / PHY, p.b.position.y / PHY], a: p.b.angle }, made = [];
    for (const q of p.cells) { const d = (q[0] - cx) * nx + (q[1] - cy) * ny + Math.sin((q[0] * ny - q[1] * nx) * 0.9) * 1.6; side[d > 0 ? 1 : 0].push(q); }
    phy.remove(p.b); p.done = true;
    side.forEach((cells, k) => { for (const g of groups(cells)) { const n = addPiece(g, pose, vx + (k ? 1 : -1) * nx * 14, vy * 0.6 + (k ? 1 : -1) * ny * 14 - 8, p.b.angularVelocity * 60 + (k ? 1 : -1) * R(0, 1.5)); if (n) made.push(n); } });
    for (const o of p.objs) { o.on = null; const n = made.find((m) => m.map.has(Math.floor(o.rel[1] + p.c[1]) * 4096 + Math.floor(o.rel[0] + p.c[0]))); if (n) ride(o, n, [o.rel[0] + p.c[0] - n.c[0], o.rel[1] + p.c[1] - n.c[1]], o.a0); else free(o, vx, vy - 20, R(-4, 4)); }
    puff(x, y, 10, true);
  }
  /** Un objet planté dans un morceau part avec lui. */
  function ride(o, p, rel, a0) { o.on = p; o.rel = rel; o.a0 = a0; p.objs.push(o); }
  /** Cases détachées de la grille → morceau en mouvement. */
  function detach(cells, kick) {
    for (const g of groups(cells.filter((i) => grid[i] === 2).map((i) => [i % WW, Math.floor(i / WW), tone[i]]))) {
      const riders = objs.filter((o) => !o.b && !o.on && !o.held), on = new Set(g.map(([x, y]) => y * WW + x));
      for (const [x, y] of g) { const i = y * WW + x; grid[i] = 0; touch(x, y); wakeAt(x, y); }
      let v = [0, 0, 0];
      if (kick) { const k = kick.m / (kick.m + g.length * 0.6), my = g.reduce((a, q) => a + q[1], 0) / g.length; v = [kick.vx * k, Math.min(0, kick.vy * k) - Math.abs(kick.vx) * k * 0.15, Math.max(-6, Math.min(6, (kick.vx * k * (my - kick.y)) / -60))]; }
      const p = addPiece(g, null, ...v);
      for (const o of riders) { const c = cellsOf(o), n = c.filter(([x, y]) => on.has(y * WW + x)).length; if (!n) continue; if (p) ride(o, p, [o.x - p.c[0], o.y - p.c[1]], o.a); else free(o, v[0], v[1]); }
    }
    changed = true;
  }
  /** `kick` : ce qui vient de taper. `tip` : vérifier aussi l'équilibre des créations. */
  function settle(kick, tip) {
    const mark = new Uint8Array(WW * WH), stack = [];
    const push = (i) => { if (!mark[i] && grid[i]) { mark[i] = 1; stack.push(i); } };
    for (let x = 0; x < WW; x++) push((WH - 1) * WW + x);
    for (let i = 0; i < WW * (WH - 1); i++) if (grid[i] && solid[i + WW]) push(i); // posé sur un bouton
    const flood = (out) => { while (stack.length) { const i = stack.pop(), x = i % WW; if (out) out.push(i); if (x) push(i - 1); if (x < WW - 1) push(i + 1); if (i >= WW) push(i - WW); if (i < WW * (WH - 1)) push(i + WW); } };
    flood();
    for (let i = 0; i < WW * WH; i++) if (grid[i] === 2 && !mark[i]) { const cells = []; push(i); flood(cells); detach(cells, kick); }
    if (tip) balance();
  }
  /** Une création penche si son poids sort de son appui : elle bascule pour de vrai. */
  function balance() {
    const seen = new Uint8Array(WW * WH), high = (i) => grid[i] === 2 && Math.floor(i / WW) < base[i % WW] - 1;
    for (let s0 = 0; s0 < WW * WH; s0++) {
      if (seen[s0] || !high(s0)) continue;
      const stack = [s0], cells = []; let sx = 0, lo = 1e9, hi = -1;
      seen[s0] = 1;
      while (stack.length) {
        const i = stack.pop(), x = i % WW; cells.push(i); sx += x;
        if (!high(i + WW) && (grid[i + WW] === 2 || solid[i + WW])) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
        for (const q of [x ? i - 1 : i, x < WW - 1 ? i + 1 : i, i - WW, i + WW]) if (q >= 0 && !seen[q] && high(q)) { seen[q] = 1; stack.push(q); }
      }
      const cx = sx / cells.length;
      if (cells.length > 30 && hi >= 0 && (cx < lo - 1.5 || cx > hi + 1.5)) detach(cells, null);
    }
  }
  /** Boule reçue : si elle est assez forte, le passage le plus étroit sous le choc cède. */
  function cutNeck(x, y, r, v) {
    let best = null, first = null, wide = 0;
    for (let j = Math.floor(y); j < Math.min(WH - 3, y + 14); j++) {
      let a = null;
      for (let d = 0; d < 9 && a == null; d++) for (const q of [Math.floor(x) + d, Math.floor(x) - d]) if (inside(q, j) && j < base[q] - 1 && grid[j * WW + q] === 2) { a = q; break; }
      if (a == null) continue;
      let l = a, m = a; while (l > 0 && grid[j * WW + l - 1] === 2) l--; while (m < WW - 1 && grid[j * WW + m + 1] === 2) m++;
      const n = m - l + 1;
      if (n <= wide * 0.9 && (!best || n < best[2] - best[1] + 1)) best = [j, l, m]; // un cou : plus étroit que ce qu'il porte
      wide = Math.max(wide, n);
      first ||= [j, l, m];
    }
    if (!best && first && wide < (r * v) / 190) best = first; // tour droite et fine : elle casse à l'endroit du choc
    if (!best || best[2] - best[1] + 1 > 1 + (r * v) / 105) return;
    for (let q = best[1]; q <= best[2]; q++) { set(q, best[0], 0, 0); if (q % 2) bits.push({ x: q, y: best[0], vx: R(-30, 30), vy: R(-30, 0), c: 1, keep: true, life: 6 }); }
  }

  /* ---------- relief donné au moteur ---------- */
  const hard = (x, y) => { const i = y * WW + x; return solid[i] || grid[i] === 2 || (grid[i] === 1 && y > 1 && !!grid[i - 2 * WW]); }; // la neige fraîche s'enfonce de deux cases
  function terrain() {
    for (const b of phy.bodies.slice()) {
      if (b.isStatic || b.isSleeping) continue;
      const m = PHY * 5, x0 = Math.max(0, Math.floor((b.bounds.min.x - m) / PHY / CH)), x1 = Math.min(CW - 1, Math.floor((b.bounds.max.x + m) / PHY / CH)), y0 = Math.max(0, Math.floor((b.bounds.min.y - m) / PHY / CH)), y1 = Math.min(dirty.length / CW - 1, Math.floor((b.bounds.max.y + m) / PHY / CH));
      for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
        const k = j * CW + i;
        if (!dirty[k]) continue;
        dirty[k] = 0;
        if (chunks[k]) { phy.remove(chunks[k]); chunks[k] = null; }
        const cells = [];
        for (let y = j * CH; y < Math.min(WH, (j + 1) * CH); y++) for (let x = i * CH; x < (i + 1) * CH; x++) if (hard(x, y)) cells.push([x, y]);
        if (cells.length) { chunks[k] = phyBody(cells, { isStatic: true, friction: 0.8, restitution: 0.05 }, true); chunks[k].relief = true; phy.add(chunks[k]); }
      }
    }
  }
  const rim = { isStatic: true, friction: 0.3 }, edges = [Matter.Bodies.rectangle(0, 0, 200, 6000, rim), Matter.Bodies.rectangle(0, 0, 200, 6000, rim), Matter.Bodies.rectangle((WW * PHY) / 2, WH * PHY + 96, 9000, 200, rim)];
  phy.add(edges); edges[2].relief = true;
  phy.onHit((a, b, v, x, y) => { if (v > 25) hits.push({ a, b, v, x, y, va: phySpeed(a), vb: phySpeed(b) }); });

  /* ---------- objets plantés ou libres ---------- */
  /* `x`, `y` = centre du dessin. Sans corps : planté dans la neige. `b` : libre. `on` : planté dans un morceau qui bouge. */
  const bitsOf = {}, bodyOf = {}; // cases pleines de chaque dessin
  const spr = (o) => sprites[o.f ? o.k + "'" : o.k];
  function cellsOf(o) {
    const s = spr(o), cells = bitsOf[o.k][o.f ? 1 : 0];
    if (!o.a) { const x = Math.round(o.x - s.width / 2), y = Math.round(o.y - s.height / 2); return cells.map(([i, j]) => [x + i, y + j]); }
    return cells.map(([i, j]) => { const [u, v] = phyRot(i + 0.5 - s.width / 2, j + 0.5 - s.height / 2, o.a); return [Math.floor(o.x + u), Math.floor(o.y + v)]; });
  }
  const planted = (o) => { const c = cellsOf(o); let n = 0; for (const [x, y] of c) if (inside(x, y) && grid[y * WW + x] === 2) n++; return n > 0; };
  function over1(o, x, y, m) { const s = spr(o), [i, j] = phyRot(x - o.x, y - o.y, -o.a); return Math.abs(i) < s.width / 2 + m && Math.abs(j) < s.height / 2 + m; }
  function objAt(x, y) { for (let i = objs.length - 1; i >= 0; i--) if (over1(objs[i], x, y, spr(objs[i]).width < 4 ? 1 : 0)) return objs[i]; return null; }
  function addObj(k, x, y, f) { const s = sprites[k], o = { k, x: Math.round(x - s.width / 2) + s.width / 2, y: Math.round(y - s.height / 2) + s.height / 2, a: 0, f: !!f }; objs.push(o); if (objs.length > 150) loose(objs.shift()); changed = true; return o; }
  /** Retire le corps d'un objet (il est pris, planté ou enlevé). */
  function loose(o) { if (o.b) { phy.remove(o.b); o.b = null; } if (o.on) { o.on.objs.splice(o.on.objs.indexOf(o), 1); o.on = null; } }
  /** L'objet ne tient plus à rien : il tombe, tourne, roule. */
  function free(o, vx = 0, vy = 0, w = 0, asleep) {
    loose(o);
    const s = spr(o), key = o.k + (o.f ? "'" : ""), cells = bitsOf[o.k][o.f ? 1 : 0];
    const b = phyBody(cells, { density: 0.0012, friction: 0.65, frictionStatic: 0.9, restitution: 0.18 });
    const off = (bodyOf[key] ||= [s.width / 2 - b.position.x / PHY, s.height / 2 - b.position.y / PHY]), [i, j] = phyRot(...off, o.a);
    Body.setPosition(b, { x: (o.x - i) * PHY, y: (o.y - j) * PHY }); Body.setAngle(b, o.a);
    phyPush(b, vx, vy, w);
    o.b = b; o.off = off; b.o = o; phy.add(b);
    if (asleep) Sleeping.set(b, true);
  }

  /* ---------- effets ---------- */
  const puff = (x, y, n, keep) => { for (let i = 0; i < n; i++) bits.push({ x, y, vx: R(-34, 34), vy: R(-62, -6), c: pick([0, 1, 2]), keep, life: keep ? 6 : R(0.35, 0.8) }); };
  /** Boule éclatée : une partie retombe en vraie neige. */
  function burst(b, x, y) { const n = Math.min(70, b.r * b.r * 1.6); for (let i = 0; i < n; i++) bits.push({ x: x + R(-b.r, b.r) * 0.6, y: y - R(0, b.r), vx: b.vx * -0.12 + R(-46, 46), vy: R(-80, 10), c: pick([0, 0, 1, 2]), keep: true, life: 6 }); }

  /* ---------- annuler, garder ---------- */
  const objData = (o) => [o.k, o.x, o.y, o.f, o.a, o.b ? 1 : 0];
  function remember() {
    const g = grid.slice(), tn = tone.slice();
    for (const p of pieces) eachCell(p, (x, y, c) => { const i = y * WW + x; if (inside(x, y) && g[i] !== 2 && !solid[i]) { g[i] = 2; tn[i] = c; } }); // en l'air : retombera
    undo.push({ g, t: tn, o: objs.map(objData) }); if (undo.length > 15) undo.shift(); paintBar();
  }
  function clearAll() { for (const o of objs) loose(o); for (const x of [...pieces, ...balls]) if (x.b) phy.remove(x.b); objs = []; pieces.length = balls.length = 0; dirty.fill(1); changed = true; }
  const putObjs = (list) => { for (const [k, x, y, f, a, b] of list) { const o = { k, x, y, f: !!f, a: a || 0 }; objs.push(o); if (b) free(o, 0, 0, 0, true); } };
  function goBack() { const u = undo.pop(); if (!u) return; clearAll(); grid.set(u.g); tone.set(u.t); putObjs(u.o); phy.wake(); keep(); paintBar(); }
  const keep = () => { saveAt = t + 0.7; };
  /** Grille par colonnes : lettre = teinte (f = neige fraîche, z = vide), nombre en base 36 = longueur. */
  function pack() {
    let out = "", last = "", n = 0;
    const flush = () => { if (n) out += last + n.toString(36).toUpperCase(); };
    for (let x = 0; x < WW; x++) for (let y = 0; y < WH; y++) { const i = y * WW + x, k = grid[i] === 2 ? "abcde"[tone[i]] : grid[i] ? "f" : "z"; if (k === last) n++; else { flush(); last = k; n = 1; } }
    flush();
    return out;
  }
  function unpack(s) {
    let p = 0;
    for (const m of s.matchAll(/([a-fz])([0-9A-Z]+)/g)) { const n = parseInt(m[2], 36), k = "abcdef".indexOf(m[1]); if (p + n > WW * WH) return false; if (k >= 0) for (let q = p; q < p + n; q++) { const i = (q % WH) * WW + Math.floor(q / WH); grid[i] = k > 4 ? 1 : 2; tone[i] = k > 4 ? 0 : k; } p += n; }
    return p === WW * WH;
  }
  function store() { saveAt = 0; h.data.neige = pack(); h.data.objets = objs.map((o) => { const s = spr(o), n = (v) => Math.round(v * 100) / 100; return [o.k, n(o.x - s.width / 2), n(o.y - s.height / 2), o.f ? 1 : 0, Math.round(phyAngle(o.a) * 1e3) / 1e3, o.b ? 1 : 0]; }); h.save(); }
  function ground() { grid.fill(0); for (let x = 0; x < WW; x++) for (let y = base[x]; y < WH; y++) { grid[y * WW + x] = 2; tone[y * WW + x] = groundTone(x, y); } }

  /* ---------- taille et thème ---------- */
  let P = null, ready = false;
  function resize() {
    A.fit(h); F.fit(h);
    W = A.W; H = A.H; X0 = Math.floor((WW - W) / 2); Y0 = WH - H;
    P = h.dark
      ? { sky: [null, "#1b2538", "#22324c", "#2b4060"], far: "#34496b", mid: "#40587d", firs: ["#4d6a82", "#3c5670", "#30465e", null], tree: ["#4a8a5a", "#35704a", "#245339", "#dfe9f5"], small: ["#3f6f5c", "#305a4d", "#25473f", "#b9cbe2"], snow: ["#ffffff", "#e3ecf7", "#bccde4", "#8ea6c9", "#64799f"], star: "#c7d3e6", flake: ["#ffffff", "#b9c8de"], wire: "#5a6378", moon: ["#f4e6bd", "#d8c48f"] }
      : { sky: [null, "#e4eef7", "#cfe0ef", "#b7cfe5"], far: "#a5c0da", mid: "#8cabca", firs: ["#7d9fb8", "#6b8fab", "#5b7f9c", null], tree: ["#5c9c68", "#43814f", "#2f6340", "#ffffff"], small: ["#5f8f7e", "#4d7c6d", "#3f695d", "#ffffff"], snow: ["#ffffff", "#f3f8fd", "#d5e2f0", "#a3bad6", "#6f8bb0"], star: null, flake: ["#7fa0c6", "#a9c0da"], wire: "#8a8578", moon: null };
    lut = Uint32Array.from(P.snow, (c) => { const n = parseInt(c.slice(1), 16); return (255 << 24) | ((n & 255) << 16) | (n & 0xff00) | (n >> 16); });
    // dessins : la couleur principale habille l'écharpe, le chapeau, le drapeau et le pingouin
    const pal = { A: h.accent, a: pxGrey(h.accent, 0.68), ...(h.dark ? { K: "#232838" } : {}) };
    for (const [k, [, rows]] of Object.entries(NOEL_OBJ)) {
      if (rows) sprites[k] = pxSprite(rows, pal); else { sprites[k] = pxCanvas(15, 19); pxFir(sprites[k].getContext("2d"), 7, 19, 19, P.tree); }
      sprites[k + "'"] = pxFlip(sprites[k]);
      if (!bitsOf[k]) bitsOf[k] = [sprites[k], sprites[k + "'"]].map(phyCells);
    }
    sprites.pet = NOEL_PINGOUIN.map((r) => pxSprite(r, pal)); sprites.petL = sprites.pet.map(pxFlip);
    sprites.sleigh = pxSprite(NOEL_TRAINEAU);
    sprites.deer = NOEL_PATTES.map((q) => [0, 1].map((lead) => pxSprite([...NOEL_RENNE, ...q], { n: lead ? PX_PAL.R : PX_PAL.b })));
    if (!ready) {
      for (let x = 0; x < WW; x++) base[x] = WH - 17 - Math.round(3 * Math.sin(x * 0.024 + 1) + 1.6 * Math.sin(x * 0.071));
      ground();
      if (typeof h.data.neige === "string" && !(unpackSafe(h.data.neige))) ground();
      for (const o of Array.isArray(h.data.objets) ? h.data.objets.slice(-150) : []) if (Array.isArray(o) && Object.hasOwn(NOEL_OBJ, o[0]) && inside(o[1], o[2])) { const s = sprites[o[0]]; putObjs([[o[0], o[1] + s.width / 2, o[2] + s.height / 2, !!o[3], Number.isFinite(o[4]) ? o[4] : 0, o[5]]]); }
      pet.x = WW / 2 - 40; pet.y = surface(pet.x, 0) - 1;
      ready = true;
    }
    Body.setPosition(edges[0], { x: X0 * PHY - 100, y: 0 }); Body.setPosition(edges[1], { x: (X0 + W) * PHY + 100, y: 0 });
    sprites.turn = {};
    pet.x = Math.max(X0 + 6, Math.min(X0 + W - 6, pet.x));
    snow = pxCanvas(W, H); img = snow.getContext("2d").createImageData(W, H);
    flakes.length = 0;
    for (let i = Math.max(40, Math.min(240, Math.round((W * H) / 380))); i > 0; i--) flakes.push(flake(R(0, H)));
    bulbs = [];
    const spans = Math.max(2, Math.round(W / 52)), hues = ["#d9484c", "#f2c14e", "#59a86a", "#5b93d6"];
    for (let s = 0; s < spans; s++) for (let k = 0; k < 5; k++) { const u = (k + 0.5) / 5; bulbs.push({ x: Math.round(((s + u) / spans) * W), y: 2 + Math.round(8 * 4 * u * (1 - u)), c: hues[(s * 5 + k) % 4], i: s * 5 + k }); }
    bulbs.spans = spans;
    tree = { x: Math.round(W * 0.88), h: Math.max(30, Math.min(58, Math.round(H * 0.3))) };
    tree.y = base[tree.x + X0] - Y0 + 2;
    lights = []; for (let i = 0; i < 16; i++) { const k = i / 16; lights.push({ x: Math.round(Math.sin(i * 2.4) * tree.h * (0.27 - k * 0.24)), y: -Math.round(tree.h * (0.14 + k * 0.72)), c: ["#f2c14e", "#d9484c", "#8ec3f0", "#ffffff"][i % 4], i }); }
    cabin = { x: Math.round(W * 0.2) };
    landscape();
    rects = "";
    paintBar(); tell();
  }
  const unpackSafe = (s) => { grid.fill(0); return s.length < 400000 && unpack(s); };
  const flake = (y) => { const z = Math.random(); return { x: R(0, W), y, z, v: 6 + z * 11, ph: R(0, 6.3), big: z > 0.86 }; };
  function landscape() {
    bg = pxCanvas(W, H);
    const c = bg.getContext("2d"), u = Math.min(1, H / 170);
    pxSky(c, W, H * 0.3, H, P.sky);
    if (P.star) { c.fillStyle = P.star; for (let i = 0; i < W / 5; i++) { const x = Math.floor(szNoise(i) * W), y = 14 + Math.floor(szNoise(i + 99) * H * 0.5); c.fillRect(x, y, 1, 1); if (i % 17 === 0) { c.fillRect(x - 1, y, 3, 1); c.fillRect(x, y - 1, 1, 3); } } }
    if (P.moon) { const x = Math.round(W * 0.14), y = Math.round(H * 0.24); c.fillStyle = P.moon[0]; pxDisc(c, x, y, 7); c.fillStyle = P.moon[1]; for (const [i, j, w] of [[-3, -2, 3], [2, 1, 3], [-1, 4, 2]]) c.fillRect(x + i, y + j, w, 2); }
    const far = (x) => H - 27 * u - 7 * u * Math.sin(x * 0.021 + 0.6) - 2 * Math.sin(x * 0.07), mid = (x) => H - 20 * u - 4 * u * Math.sin(x * 0.019 + 3.2);
    pxHill(c, W, H, far, P.far);
    for (let i = 0; i < W / 11; i++) { const x = Math.floor(szNoise(i + 7) * W); pxFir(c, x, Math.round(far(x)) + 2, Math.round((8 + szNoise(i + 40) * 7) * u), P.firs); }
    pxHill(c, W, H, mid, P.mid);
    for (let i = 0; i < W / 34; i++) { const x = Math.round((i + 0.3 + szNoise(i + 70) * 0.5) * 34); if (Math.abs(x - cabin.x) > 22 && x < W * 0.8) pxFir(c, x, Math.round(mid(x)) + 4, Math.round((17 + szNoise(i + 80) * 9) * u), P.small); }
    // chalet
    const x = cabin.x, y = Math.min(Math.round(mid(x)) + 4, base[x + X0] - Y0 + 1), rect = (col, a, b, w, hh) => { c.fillStyle = col; c.fillRect(x + a, y + b, w, hh); };
    rect("#7d5535", -10, -10, 21, 10); for (let j = 0; j < 10; j += 2) rect("#6a472c", -10, -9 + j, 21, 1);
    rect("#4a3121", 5, -20, 4, 8); rect(P.tree[3], 4, -21, 6, 2);
    c.fillStyle = "#4a3121"; pxTri(c, x, y - 20, 14, 11); c.fillStyle = P.tree[3]; for (let j = 0; j < 11; j++) { const d = Math.round((14 * (j + 1)) / 11); c.fillRect(x - d, y - 21 + j, 3, 2); c.fillRect(x + d - 2, y - 21 + j, 3, 2); }
    rect("#f2c14e", -7, -8, 5, 5); rect("#4a3121", -5, -8, 1, 5); rect("#4a3121", -7, -6, 5, 1); rect("#4a3121", 2, -8, 5, 8); rect("#f2c14e", 5, -4, 1, 1);
    cabin.y = y;
  }
  /** Les boutons sont de vrais obstacles : la neige s'y pose. */
  function measure() {
    const key = h.buttons.map((b) => [b.x, b.y, b.w, b.h].map(Math.round)).join() + "|" + A.px + X0 + Y0;
    if (key === rects) return;
    rects = key;
    solid.fill(0);
    for (const b of h.buttons) { const [x0, y0] = toWorld(b.x, b.y), [x1, y1] = toWorld(b.x + b.w, b.y + b.h); for (let y = Math.ceil(y0); y < Math.floor(y1); y++) for (let x = Math.ceil(x0); x < Math.floor(x1); x++) if (inside(x, y)) { const i = y * WW + x; solid[i] = 1; if (grid[i] === 1) grid[i] = 0; } }
    changed = true; dirty.fill(1); phy.wake();
  }

  /* ---------- outils ---------- */
  const isObj = () => Object.hasOwn(NOEL_OBJ, tool);
  const mould = () => Object.values(NOEL_MOULES)[moule];
  function tell() {
    h.hint(tool === "main" ? "Attrape la neige, roule-la pour la faire grossir, puis pose-la où tu veux ou lance-la. Clic droit : creuser."
      : tool === "neige" ? "Dessine avec la neige. Molette : taille du pinceau. Ce qui flotte retombe."
      : tool === "pelle" ? "Creuse et taille la neige. Molette : taille de la pelle."
      : tool === "moule" ? `Moule « ${mould()[0]} » : clique pour le poser. Reclique sur l'outil pour changer de moule.`
      : `${NOEL_OBJ[tool][0]} : clique pour poser. Molette : retourner. La main déplace les objets, la pelle les enlève.`);
  }
  function choose(k) {
    if (k === "annuler") goBack();
    else if (k === "photo") { draw(true); saisonPhoto(A, "Ma création en neige"); }
    else if (k === "vider") { remember(); clearAll(); ground(); keep(); }
    else { if (k === "moule" && tool === "moule") moule = (moule + 1) % Object.keys(NOEL_MOULES).length; tool = k; }
    paintBar(); tell(); saisonWake();
  }
  function mount(box) {
    bar = box;
    saisonBar(box, "Outils pour la neige", [["main", "Main : attraper, rouler, lancer"], ["neige", "Neige : dessiner"], ["pelle", "Pelle : creuser (ou clic droit)"], ["moule", "Moule : tour, igloo, chat, cœur"], ...Object.entries(NOEL_OBJ).map(([k, [l]]) => [k, l]), ["annuler", "Annuler"], ["photo", "Prendre en photo (PNG)"], ["vider", "Recommencer avec de la neige neuve"]], choose);
  }
  function paintBar() {
    if (!bar || !P) return;
    const snowy = (draw) => { const s = pxCanvas(13, 13), c = s.getContext("2d"); draw(c, (x, y, k) => { c.fillStyle = P.snow[k]; c.fillRect(x, y, 1, 1); }); return s; };
    saisonIcons(bar, tool, (k) => (k === "pelle" ? pxSprite(NOEL_PELLE)
      : k === "neige" ? snowy((c, dot) => { for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) { const d = Math.hypot(x - 6, y - 6); if (d < 5.2) dot(x, y, ballTone(x, y, 6.5, 6.5, 5.2, d)); } })
      : k === "charbon" ? snowy((c, dot) => { for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) if (Math.hypot(x - 6, y - 6) < 5.2) dot(x, y, 1); c.fillStyle = PX_PAL.K; c.fillRect(3, 5, 2, 2); c.fillRect(8, 5, 2, 2); }) // deux yeux : du noir seul ne se verrait pas
      : k === "moule" ? snowy((c, dot) => { const r = mould()[1], q = Math.max(r.length, r[0].length) / 13; for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) { const ch = r[Math.floor((y - 6.5 + r.length / q / 2) * q + 0.01)]?.[Math.floor((x - 6.5 + r[0].length / q / 2) * q + 0.01)]; if (ch && ch !== ".") dot(x, y, ch === "o" ? 4 : 2); } })
      : sprites[k]), undo.length);
  }

  /* ---------- souris ---------- */
  function down(px, py, button) {
    const [x, y] = toWorld(px, py), k = button === 2 ? "pelle" : tool;
    trail = [];
    if (k === "main") {
      if (Math.abs(x - pet.x) < 5 && y > pet.y - 10 && y < pet.y + 2) { pet.vy = -62; pet.oops = 0.8; return false; }
      const o = objAt(x, y);
      if (o) { remember(); loose(o); objs.splice(objs.indexOf(o), 1); objs.push(o); o.a = 0; held = { obj: o, dx: Math.max(-6, Math.min(6, o.x - x)), dy: Math.max(-6, Math.min(6, o.y - y)) }; o.held = true; move(px, py); phy.wake(); return true; }
      const i = balls.findIndex((b) => Math.hypot(b.x - x, b.y - y) < b.r + 1.5);
      if (i >= 0) { const b = balls.splice(i, 1)[0]; phy.remove(b.b); b.b = null; held = { ball: b }; return true; }
      const s = surface(x, y);
      if (occ(Math.floor(x), Math.floor(y)) ? !grid[Math.floor(y) * WW + Math.floor(x)] : s - y > 3) {
        if (Math.abs(x - X0 - tree.x) < tree.h * 0.25 && y - Y0 > tree.y - tree.h) { treeShake = 0.6; for (let q = 0; q < 5; q++) puff(x + R(-6, 6), y + R(-6, 6), 4, true); }
        return false;
      }
      remember();
      const cy = Math.max(y, s), n = dig(x, cy, 2.6);
      held = { ball: { x, y: Math.min(y, cy - 1), r: 2.2 + Math.min(0.6, n / 40), vx: 0, vy: 0 } };
      puff(x, s, 4);
      move(px, py);
      return true;
    }
    remember();
    if (k === "moule") { stampMoule(x, y, mould()[1]); puff(x, y, 8); after(); return false; }
    if (Object.hasOwn(NOEL_OBJ, k)) { addObj(k, x, y, flip); after(); return false; }
    held = { paint: k, x, y };
    paint(x, y);
    return true;
  }
  function paint(x, y) {
    if (held.paint === "pelle") { if (dig(x, y, size + 0.4) && Math.random() < 0.5) puff(x, y, 2); }
    else disc(x, y, size + 0.4, (i, j) => { const q = j * WW + i; if (grid[q] !== 2) set(i, j, 2, pxB(i, j) < 0.3 ? 2 : 1); });
  }
  function move(px, py) {
    if (!held) return;
    const [x, y] = toWorld(px, py), now = performance.now();
    trail.push({ x, y, now });
    while (trail.length > 2 && now - trail[0].now > 90) trail.shift();
    if (held.paint) { line(held.x, held.y, x, y, paint); held.x = x; held.y = y; return; }
    if (held.obj) { const s = spr(held.obj); held.obj.x = Math.round(x + held.dx - s.width / 2) + s.width / 2; held.obj.y = Math.round(y + held.dy - s.height / 2) + s.height / 2; return; }
    const b = held.ball;
    line(b.x, b.y, x, y, (nx, ny) => {
      const dx = Math.abs(nx - b.x);
      b.x = Math.max(X0, Math.min(X0 + W, nx)); b.y = ny;
      const s = surface(b.x, Math.min(ny, base[Math.max(0, Math.min(WW - 1, Math.floor(b.x)))] - 1));
      // sur le sol, elle roule : elle ramasse la neige et laisse une trace
      if (ny > s - b.r * 0.9 && s >= base[Math.floor(Math.max(0, Math.min(WW - 1, b.x)))] - 3) {
        b.y = s - b.r * 0.78;
        if (dx > 0.2) { let n = 0; disc(b.x, b.y, b.r, (i, j) => { if (j >= base[i] - 2 && j < WH - 5 && grid[j * WW + i]) { set(i, j, 0, 0); n++; } }); b.r = Math.min(MAX, Math.sqrt(b.r * b.r + n / 5 + dx * 0.16)); }
      }
    });
  }
  function up() {
    if (!held) return;
    const a = trail[0], z = trail[trail.length - 1], k = a && z.now > a.now && performance.now() - z.now < 80 ? 1000 / (z.now - a.now) : 0, cap = (v) => Math.max(-420, Math.min(420, v));
    const vx = k ? cap((z.x - a.x) * k) : 0, vy = k ? cap((z.y - a.y) * k) : 0, slow = Math.hypot(vx, vy) < 60;
    if (held.ball) launch(held.ball, slow ? 0 : vx, slow ? 0 : vy);
    if (held.obj) {
      const o = held.obj; o.held = false;
      if (o.x < X0 - 4 || o.x > X0 + W + 4) objs.splice(objs.indexOf(o), 1);
      else if (!slow || !planted(o)) free(o, slow ? 0 : vx, slow ? 0 : vy, slow ? 0 : vx / 40);
    }
    held = null;
    after();
  }
  const after = () => { settle(null, true); keep(); paintBar(); };
  function wheel(d) { if (held?.obj) held.obj.a = phyAngle(held.obj.a + (Math.sign(d) * Math.PI) / 8); else if (isObj()) flip = !flip; else if (tool === "moule") { const n = Object.keys(NOEL_MOULES).length; moule = (moule + (d > 0 ? 1 : n - 1)) % n; paintBar(); tell(); } else size = Math.max(0, Math.min(9, size - Math.sign(d))); }

  /* ---------- le temps passe ---------- */
  /** Boule lâchée ou lancée (cases par seconde). Sans vitesse : elle colle là où on la pose. */
  function launch(b, vx, vy) {
    b.b = Matter.Bodies.circle(b.x * PHY, b.y * PHY, b.r * PHY, { density: 0.0011, friction: 0.55, frictionStatic: 0.8, frictionAir: 0.002, restitution: 0.12 });
    b.b.ball = b; b.put = !vx && !vy; b.age = b.stay = 0; b.done = false;
    phyPush(b.b, vx, vy, vx / b.r);
    phy.add(b.b); balls.push(b);
  }
  const endBall = (b) => { b.done = true; phy.remove(b.b); };
  function stepBall(b, dt) {
    b.age += dt;
    const x1 = b.b.position.x / PHY, y1 = b.b.position.y / PHY, [vx, vy] = phySpeed(b.b), v = Math.hypot(vx, vy);
    let end = false;
    // ce qui n'est pas dans le moteur : boutons éclaboussés, logo, traîneau, pingouin, objets plantés
    if (v > 90) line(b.x, b.y, x1, y1, (x, y) => {
      if (end) return;
      const sx = (x - X0) * A.px, sy = (y - Y0) * A.px + A.oy, L = h.logo, m = b.r * A.px + 3, q = h.buttons.find((r) => sx > r.x - m && sx < r.x + r.w + m && sy > r.y - m && sy < r.y + r.h + m), onLogo = L && Math.hypot(sx - L.x - L.w / 2, sy - L.y - L.h / 2) < L.w * 0.42;
      Object.assign(b, { vx, vy });
      if (q || onLogo) { if (onLogo) h.knock(Math.sign(vx) || 1); stuck.push({ x, y, r: Math.min(5, b.r), life: 9, seed: Math.floor(R(0, 99)) }); burst({ ...b, r: b.r * 0.7 }, x, y); end = true; return; }
      if (sleigh && Math.abs(x - X0 - sleigh.x) < 14 && Math.abs(y - Y0 - sleighY(sleigh.x)) < 9) { sleigh.bump = 0.6; drop(); burst(b, x, y); end = true; return; }
      if (Math.abs(x - pet.x) < b.r + 3 && Math.abs(y - pet.y + 5) < b.r + 5) { pet.vy = -80; pet.oops = 1.2; pet.dir = Math.sign(vx) || 1; burst(b, x, y); end = true; return; }
      const o = objs.find((k) => !k.b && !k.on && !k.held && k.y < base[Math.max(0, Math.min(WW - 1, Math.floor(k.x)))] && over1(k, x, y, b.r * 0.7));
      if (o) { const k = Math.min(0.9, (b.r * b.r * 3) / (b.r * b.r * 3 + bitsOf[o.k][0].length)); free(o, vx * k, vy * k - 30, Math.max(-9, Math.min(9, vx / 25))); phyPush(b.b, vx * 0.6, vy * 0.6); }
    });
    if (end) { endBall(b); return; }
    b.x = x1; b.y = y1;
    if (x1 < X0 - 20 || x1 > X0 + W + 20 || y1 > WH + 20) { endBall(b); return; }
    let near = false;
    disc(x1, y1, b.r + 0.6, (x, y) => { if (hard(x, y)) near = true; });
    b.stay = near && v < (b.put ? 26 : 10) ? b.stay + dt : 0;
    if (b.stay > (b.put ? 0.07 : 0.25) || b.age > 9) { stampBall(x1, Math.min(y1 + 0.3, WH - 3 - b.r * 0.6), b.r); puff(x1, y1 + b.r, Math.min(10, b.r)); endBall(b); settle(null, true); keep(); }
  }
  /** Chocs relevés par le moteur pendant ce pas. */
  function crash(q) {
    const ball = q.a.ball || q.b.ball, p = q.a.p || q.b.p, o = q.a.o || q.b.o, ground = q.a.relief || q.b.relief;
    if (ball && !ball.done) {
      const [vx, vy] = q.a.ball ? q.va : q.vb, v = Math.hypot(vx, vy);
      if (q.v < 110 || (q.v < 150 && ball.r > 5)) return; // elle rebondit ou roule
      const x = ball.b.position.x / PHY, y = ball.b.position.y / PHY;
      if (ground) { // elle éclate, creuse, et peut casser ce qu'elle touche
        cutNeck(x + (vx / v) * ball.r, y, ball.r, v);
        disc(x + (vx / v) * ball.r * 0.8, y + (vy / v) * ball.r * 0.8, ball.r * 0.75, (i, j) => { if (j < base[i] && grid[j * WW + i]) { set(i, j, 0, 0); if (Math.random() < 0.5) bits.push({ x: i, y: j, vx: vx * 0.25 + R(-20, 20), vy: R(-50, 0), c: 1, keep: true, life: 6 }); } });
      } else { const t2 = q.a.ball ? q.b : q.a, k = ball.b.mass / (ball.b.mass + t2.mass), [ox, oy] = phySpeed(t2); phyPush(t2, ox + vx * k * 0.6, oy + vy * k * 0.6); }
      Object.assign(ball, { vx, vy }); burst(ball, x, y); endBall(ball);
      settle({ x, y, vx, vy, m: ball.r * ball.r * 3 }, true); keep();
      return;
    }
    if (p && !p.done && p.cool <= 0 && q.v > 60) {
      if (q.v > 150 && p.cells.length > 40) breakPiece(p, q.x, q.y); else puff(q.x, q.y, Math.min(9, q.v / 16), true);
      p.cool = 0.25;
    }
    if (o && ground && o.b && q.v > 45 && NOEL_PIQUE.includes(o.k)) { // retombé debout : il se plante
      const a = phyAngle(o.b.angle), [vx] = q.a.o ? q.va : q.vb;
      if (Math.abs(a) < 0.3 && Math.abs(vx) < 50) { sync(o); o.a = Math.abs(a) < 0.1 ? 0 : a; o.y += 2; const b = o.b; loose(o); if (!planted(o)) { o.y -= 2; free(o); phyPush(o.b, ...phySpeed(b)); } else { puff(q.x, q.y, 5); keep(); } }
    }
  }
  function sync(o) { const [i, j] = phyRot(...o.off, o.b.angle); o.x = o.b.position.x / PHY + i; o.y = o.b.position.y / PHY + j; o.a = o.b.angle; }
  function physics(dt) {
    if (hole) { // la neige a changé sous un objet endormi
      const [a, b, c, d] = hole.map((v) => v * PHY); hole = null;
      phy.wake((q) => Matter.Bounds.overlaps(q.bounds, { min: { x: a - 12, y: b - 12 }, max: { x: c + 16, y: d + 16 } }));
    }
    if (!phy.awake()) return;
    terrain();
    phy.step(dt);
    for (const b of balls) if (!b.done) stepBall(b, dt);
    for (const q of hits.splice(0)) crash(q);
    for (const p of pieces) {
      if (p.done) continue;
      p.age += dt; p.cool -= dt;
      const [vx, vy] = phySpeed(p.b), slow = Math.hypot(vx, vy) < 5 && Math.abs(p.b.angularVelocity * 60) < 0.25;
      p.calm = slow && p.age > 0.2 ? p.calm + dt : 0;
      if (p.calm > 0.3 || p.b.isSleeping || p.age > 9 || p.b.position.y > (WH + 40) * PHY) { landPiece(p); continue; }
      for (const o of p.objs) { const [i, j] = phyRot(...o.rel, p.b.angle); o.x = p.b.position.x / PHY + i; o.y = p.b.position.y / PHY + j; o.a = o.a0 + p.b.angle; }
    }
    for (const o of objs) if (o.b) { if (!o.b.isSleeping) keep(); sync(o); }
  }
  /** Neige fraîche : elle coule comme du sable. */
  function flow() {
    const a = Math.max(1, X0 - 2), z = Math.min(WW - 2, X0 + W + 2), left = Math.random() < 0.5;
    for (let y = WH - 2; y >= Math.max(0, Y0 - 2); y--) for (let k = a; k <= z; k++) {
      const x = left ? k : z + a - k, i = y * WW + x;
      if (grid[i] !== 1) continue;
      const u = i + WW, free = (q) => !grid[q] && !solid[q], d = Math.random() < 0.5 ? 1 : -1;
      const to = free(u) ? u : free(u + d) && free(i + d) ? u + d : free(u - d) && free(i - d) ? u - d : 0;
      if (to) { grid[to] = 1; tone[to] = tone[i]; grid[i] = 0; changed = true; touch(x, y); touch(to % WW, y + 1); }
    }
  }
  const sleighY = (x) => Math.round(Math.max(20, H * 0.17) + Math.sin(x * 0.03) * 4);
  function drop() { free(addObj("cadeau", X0 + sleigh.x, Y0 + sleighY(sleigh.x) + 11, false), 34, 10, R(-3, 3)); keep(); }
  function stepPet(dt) {
    pet.oops = Math.max(0, pet.oops - dt);
    const x = Math.floor(pet.x);
    if (occ(x, pet.y) && pet.vy >= 0) { const s = surface(x, pet.y) - 1; pet.y = s; } // enneigé : il remonte
    if (pet.vy < 0 || !occ(x, Math.floor(pet.y) + 1)) { pet.vy += 260 * dt; pet.y += Math.max(-3, Math.min(3, pet.vy * dt)); if (pet.vy > 0 && occ(x, Math.floor(pet.y) + 1)) { pet.y = surface(x, Math.floor(pet.y) + 1) - 1; pet.vy = 0; } }
    else { pet.vy = 0; pet.y = Math.floor(pet.y); }
    pet.go -= dt;
    if (pet.go < 0) { pet.walk = !pet.walk; pet.go = R(1.5, pet.walk ? 7 : 3); if (pet.walk && Math.random() < 0.4) pet.dir *= -1; }
    if (!pet.walk || pet.vy) return;
    pet.step += dt * 7;
    const nx = pet.x + pet.dir * 7 * dt, cx = Math.floor(nx);
    let up = 0;
    while (up < 9 && occ(cx, pet.y - up)) up++;
    if (up > 8 || nx < X0 + 5 || nx > X0 + W - 5) { pet.dir *= -1; return; }
    if (up > 2) { pet.vy = -58; pet.x += pet.dir * 0.4; return; } // saute l'obstacle
    pet.x = nx; pet.y -= up;
  }
  function step(dt) {
    t += dt;
    measure();
    if (!h.still) {
      const wind = Math.sin(t * 0.23) * 4;
      for (const f of flakes) {
        f.y += f.v * dt; f.x += (Math.sin(t * 0.9 + f.ph) * 2.4 + wind * f.z) * dt;
        if (f.x < 0) f.x += W; else if (f.x >= W) f.x -= W;
        const x = Math.floor(f.x) + X0, y = Math.floor(f.y) + Y0;
        if (y >= WH - 2 || (y > 0 && occ(x, y))) { // se pose, sans jamais ensevelir une création
          if (f.z > 0.35 && y > 0 && !held) { const top = surface(x, y); let n = 0; while (n < 4 && grid[(top + n) * WW + x] === 1) n++; const under = solid[(top + n) * WW + x] ? 3 : top > base[x] ? 4 : 1; if (n < under && top > 1 && !occ(x, top - 1)) { grid[(top - 1) * WW + x] = 1; tone[(top - 1) * WW + x] = 0; touch(x, top - 1); } }
          Object.assign(f, flake(-2));
        }
      }
      stepPet(dt);
      nextSleigh -= dt;
      if (nextSleigh < 0 && !sleigh) { sleigh = { x: -24, bump: 0, gift: Math.random() < 0.5 ? R(0.3, 0.7) : 9 }; nextSleigh = R(50, 90); }
    }
    if (sleigh) { sleigh.x += 34 * dt; sleigh.bump = Math.max(0, sleigh.bump - dt); if (sleigh.x > W * sleigh.gift) { sleigh.gift = 9; drop(); } if (sleigh.x > W + 30) sleigh = null; }
    flow();
    physics(dt);
    if (!held) for (const o of objs) if (!o.b && !o.on && !planted(o)) free(o);
    for (const b of bits) {
      b.vy += 260 * dt; b.life -= dt;
      const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt, x = Math.floor(nx), y = Math.floor(ny);
      if (y > 0 && occ(x, y)) { if (b.keep) { const i = Math.floor(b.y) * WW + Math.floor(b.x); if (inside(Math.floor(b.x), Math.floor(b.y)) && !grid[i] && !solid[i]) { grid[i] = 1; tone[i] = b.c; changed = true; touch(i % WW, Math.floor(b.y)); } } b.life = 0; }
      b.x = nx; b.y = ny;
    }
    for (const s of stuck) s.life -= dt;
    treeShake = Math.max(0, treeShake - dt);
    for (const a of [balls, pieces]) for (let i = a.length - 1; i >= 0; i--) if (a[i].done) a.splice(i, 1);
    for (const a of [bits, stuck]) for (let i = a.length - 1; i >= 0; i--) if (a[i].life <= 0) a.splice(i, 1);
    if (bits.length > 700) bits.splice(0, bits.length - 700);
    if (!held && t > check) { check = t + 0.6; if (changed && !pieces.length) { changed = false; settle(); } }
    if (saveAt && t > saveAt && !held && !pieces.length && !balls.length && (!phy.awake() || t > saveAt + 4)) store();
  }
  const busy = () => !!(held || balls.length || bits.length || pieces.length || stuck.length || treeShake || saveAt || changed || phy.awake());

  /* ---------- dessin ---------- */
  function drawObj(c, o) {
    const n = ((Math.round((o.a / 6.28319) * 64) % 64) + 64) % 64, key = o.k + (o.f ? "'" : "");
    const s = n ? ((sprites.turn[key] ||= {})[n] ||= pxTurn(spr(o), (n / 64) * 6.28319)) : spr(o);
    c.drawImage(s, Math.round(o.x - s.width / 2) - X0, Math.round(o.y - s.height / 2) - Y0);
  }
  function draw(clean) {
    const c = A.clear();
    c.drawImage(bg, 0, 0);
    // fumée du chalet
    if (!h.still) { c.fillStyle = P.snow[2]; for (let i = 0; i < 4; i++) { const k = (t * 0.35 + i / 4) % 1; const n = k < 0.35 ? 1 : 2; c.fillRect(Math.round(cabin.x + 7 + Math.sin(k * 6 + i) * 1.5 + k * 5), Math.round(cabin.y - 23 - k * 15), n, n); } }
    if (sleigh) {
      const x = Math.round(sleigh.x), y = sleighY(sleigh.x);
      c.fillStyle = PX_PAL.B; for (const d of [28, 44]) pxLine(c, x + 10, y, x + d, sleighY(x + d) + 1);
      [30, 46].forEach((d, i) => c.drawImage(sprites.deer[Math.floor(t * 6 + i) % 2][i], x + d - 6, sleighY(x + d) - 5));
      c.drawImage(sprites.sleigh, x - 10, y - 6 + (sleigh.bump ? Math.round(Math.sin(sleigh.bump * 30)) : 0));
    }
    // sapin et ses ampoules
    const tx = tree.x + (treeShake ? Math.round(Math.sin(t * 40)) : 0);
    pxFir(c, tx, tree.y, tree.h, P.tree);
    for (const l of lights) { c.fillStyle = !h.still && (Math.floor(t * 1.4) + l.i) % 4 === 0 ? pxGrey(l.c, 0.5) : l.c; c.fillRect(tx + l.x, tree.y + l.y, 2, 2); }
    c.drawImage(sprites.etoile, tx - 3, tree.y - tree.h - 5);
    // la neige
    const px = new Uint32Array(img.data.buffer), top = h.dark ? 0 : 3;
    for (let y = 0; y < H; y++) for (let x = 0, i = (y + Y0) * WW + X0, k = y * W; x < W; x++, i++, k++) {
      const v = grid[i];
      if (!v || (clean && v === 1 && (solid[i + WW] || solid[i + 2 * WW] || solid[i + 3 * WW]))) { px[k] = 0; continue; } // photo : sans la neige des boutons
      let tn = tone[i];
      if (i >= WW && !grid[i - WW]) tn = top; else if (tn < 4 && !(grid[i + 1] && grid[i + WW])) tn = Math.max(tn, 3); else if (!h.dark && !grid[i - 1]) tn = 3;
      px[k] = lut[tn];
    }
    for (const p of pieces) eachCell(p, (i, j, k) => { const x = i - X0, y = j - Y0; if (x >= 0 && x < W && y >= 0 && y < H) px[y * W + x] = lut[k]; });
    snow.getContext("2d").putImageData(img, 0, 0);
    c.drawImage(snow, 0, 0);
    for (const o of objs) if (!o.held) drawObj(c, o);
    const pf = h.still || !pet.walk ? 0 : Math.floor(pet.step) % 2;
    c.drawImage((pet.dir > 0 ? sprites.pet : sprites.petL)[pf], Math.floor(pet.x) - X0 - 3, Math.floor(pet.y) - Y0 - 8);
    if (pet.oops) { c.fillStyle = PX_PAL.R; const x = Math.floor(pet.x) - X0, y = Math.floor(pet.y) - Y0 - 15; c.fillRect(x, y, 1, 3); c.fillRect(x, y + 4, 1, 1); }
    for (const f of flakes) {
      const x = Math.floor(f.x), y = Math.floor(f.y);
      c.fillStyle = P.flake[f.z > 0.5 ? 0 : 1];
      if (f.big) { c.fillRect(x - 1, y, 3, 1); c.fillRect(x, y - 1, 1, 3); } else c.fillRect(x, y, 1, 1);
    }
    if (clean) return;
    // guirlande
    c.fillStyle = P.wire;
    for (let x = 0; x < W; x++) { const u = ((x / W) * bulbs.spans) % 1; c.fillRect(x, 1 + Math.round(8 * 4 * u * (1 - u)), 1, 1); }
    for (const b of bulbs) { c.fillStyle = !h.still && (Math.floor(t * 1.2) + b.i) % 3 === 0 ? pxGrey(b.c, 0.45) : b.c; c.fillRect(b.x - 1, b.y + 1, 2, 3); }
  }
  function back(ctx) { draw(false); A.blit(ctx); }
  function drawBall(c, b) { const r = b.r, bx = b.x - X0, by = b.y - Y0; for (let y = Math.floor(by - r); y <= by + r; y++) for (let x = Math.floor(bx - r); x <= bx + r; x++) { const d = Math.hypot(x + 0.5 - bx, y + 0.5 - by); if (d < r) { c.fillStyle = P.snow[ballTone(x, y, bx, by, r, d)]; c.fillRect(x, y, 1, 1); } } }
  function front(ctx) {
    const c = F.clear();
    for (const s of stuck) { c.fillStyle = P.snow[1]; pxDisc(c, Math.round(s.x - X0), Math.round(s.y - Y0), s.r * 0.7); for (let i = 0; i < 8; i++) { const a = i * 0.8 + s.seed, d = s.r * (0.9 + szNoise(i + s.seed) * 0.7); c.fillRect(Math.round(s.x - X0 + Math.cos(a) * d), Math.round(s.y - Y0 + Math.sin(a) * d + (9 - s.life) * 0.5), 1 + (i % 2), 1); } }
    for (const b of balls) drawBall(c, b);
    if (held?.ball) drawBall(c, held.ball);
    if (held?.obj) drawObj(c, held.obj);
    for (const b of bits) { c.fillStyle = P.snow[h.dark ? b.c : b.c + 1]; c.fillRect(Math.floor(b.x) - X0, Math.floor(b.y) - Y0, 1, 1); }
    // aperçu de l'outil
    const m = h.mouse;
    if (m.in && tool !== "main" && !m.ui && !(held && held.paint === "pelle" && tool !== "pelle")) {
      const [wx, wy] = toWorld(m.x, m.y), x = wx - X0, y = wy - Y0;
      if (isObj()) { c.globalAlpha = 0.65; const s = sprites[flip ? tool + "'" : tool]; c.drawImage(s, Math.round(wx - s.width / 2) - X0, Math.round(wy - s.height / 2) - Y0); }
      else if (tool === "moule") { const r = mould()[1]; c.globalAlpha = 0.6; c.fillStyle = P.snow[1]; r.forEach((q, j) => [...q].forEach((ch, i) => { if (ch !== ".") c.fillRect(Math.round(wx - q.length / 2) + i - X0, Math.round(wy - r.length / 2) + j - Y0, 1, 1); })); }
      else { c.fillStyle = tool === "pelle" ? "#e8823a" : P.snow[h.dark ? 0 : 4]; const r = size + 1, n = Math.max(8, Math.round(r * 5)); for (let i = 0; i < n; i++) c.fillRect(Math.floor(x + Math.cos((i / n) * 6.283) * r), Math.floor(y + Math.sin((i / n) * 6.283) * r), 1, 1); }
      c.globalAlpha = 1;
    }
    F.blit(ctx);
  }
  return {
    resize, step, back, front, busy, down, move, up, mount, wheel, right: true,
    over(px, py) {
      if (tool !== "main") return "draw";
      const [x, y] = toWorld(px, py);
      if (Math.abs(x - pet.x) < 5 && y > pet.y - 10 && y < pet.y + 2) return "hand";
      if (objAt(x, y) || balls.some((b) => Math.hypot(b.x - x, b.y - y) < b.r)) return "grab";
      const i = Math.floor(y) * WW + Math.floor(x);
      return inside(Math.floor(x), Math.floor(y)) && (grid[i] || surface(x, y) - y < 3) ? "grab" : null;
    },
    /** Bouton survolé : la neige posée dessus tombe. */
    shake(k) { const b = h.buttons[k]; if (!b) return; const [x0, y0] = toWorld(b.x, b.y), x1 = toWorld(b.x + b.w, 0)[0]; for (let x = Math.floor(x0); x <= x1; x++) for (let y = Math.floor(y0) + 1; y > y0 - 6; y--) if (inside(x, y) && grid[y * WW + x] === 1) { grid[y * WW + x] = 0; bits.push({ x, y, vx: R(-14, 14), vy: R(-30, 0), c: 0, keep: false, life: 1 }); } },
    /** Un bonhomme tout fait (commande de la palette). */
    build() {
      remember();
      const x = Math.round(X0 + R(W * 0.3, W * 0.7)), y = surface(x, base[x] - 1); // au sol, jamais sur les boutons
      stampBall(x, y - 8, 10); stampBall(x, y - 22, 7.5); stampBall(x, y - 33, 5.6);
      addObj("baton", x + 10, y - 25, false); addObj("baton", x - 10, y - 25, true); addObj("echarpe", x, y - 25, false);
      addObj("charbon", x - 2, y - 34, false); addObj("charbon", x + 3, y - 34, false); addObj("carotte", x + 4, y - 31.5, false); addObj(pick(["chapeau", "bonnet"]), x, y - 41, false);
      puff(x, y - 20, 24); after();
    },
    state: { grid, solid, phy, launch, settle, free, get objs() { return objs; }, balls, pieces, pet, stuck, undo, choose, surface, store, WW, WH, base, get view() { return { X0, Y0, W, H, px: A.px, oy: A.oy }; }, get held() { return held; }, get tool() { return tool; }, get size() { return size; }, set sleigh(v) { sleigh = v; } },
  };
}
