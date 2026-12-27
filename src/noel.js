/* ================== Décor de Noël (saison.js) ==================
   La neige est une matière : une grille de cases (`grid` : 0 rien, 1 neige fraîche qui coule, 2 neige tassée
   qui tient). Palette d'outils à gauche : la main (attraper, rouler, lancer, poser une boule ; déplacer un
   objet), la neige (dessiner), la pelle (creuser ; aussi au clic droit), les moules et des objets à planter.
   Un morceau qui ne tient plus à rien tombe d'un bloc. Le monde a une taille fixe (640 × 320 cases, centré en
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
const NOEL_MAIN = ["...hh....", "..hWWh...", "..hWWh...", "..hWWhhh.", ".hhWWWWWh", "hWhWWWWWh", "hWWWWWWWh", ".hWWWWWh.", "..hhhhh.."];
const NOEL_PELLE = ["......bb.", "......BBb", ".....Bb..", "....Bb...", ".HHBb....", "HHHHh....", "HHHHh....", "HHHh.....", ".hh......"];

function noelScene(h) {
  const WW = 640, WH = 320, MAX = 13, R = h.rnd, pick = (a) => a[Math.floor(Math.random() * a.length)];
  const grid = new Uint8Array(WW * WH), tone = new Uint8Array(WW * WH), solid = new Uint8Array(WW * WH), base = new Int16Array(WW);
  const A = pxScreen(), F = pxScreen();
  const flakes = [], bits = [], balls = [], pieces = [], stuck = [], undo = [];
  let objs = [], W = 0, H = 0, X0 = 0, Y0 = 0, t = 0, bg = null, snow = null, img = null, lut = null, bulbs = [], lights = [], tree = null, cabin = null;
  let tool = "main", size = 3, moule = 0, flip = false, held = null, trail = [], sleigh = null, nextSleigh = 14, changed = false, check = 0, rects = "", bar = null, saveAt = 0, sprites = {}, treeShake = 0;
  const pet = { x: 0, y: 0, dir: 1, go: 2, vy: 0, step: 0, oops: 0 };

  /* ---------- grille ---------- */
  const inside = (x, y) => x >= 0 && x < WW && y >= 0 && y < WH;
  const occ = (x, y) => (x < 0 || x >= WW || y >= WH ? true : y < 0 ? false : !!(grid[y * WW + x] || solid[y * WW + x]));
  const toWorld = (x, y) => [X0 + x / A.px, Y0 + (y - A.oy) / A.px];
  const groundTone = (x, y) => { const d = (y - base[x]) / 5 + pxB(x, y) * 0.8; return d < 1.1 ? 1 : d < 2.4 ? 2 : 3; };
  function set(x, y, v, tn) { if (!inside(x, y) || y >= WH - 2) return; const i = y * WW + x; if (solid[i] && v) return; grid[i] = v; tone[i] = tn; changed = true; }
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
    objs = objs.filter((o) => { const s = sprites[o.k], hitIt = cx >= o.x - 0.5 && cx < o.x + s.width + 0.5 && cy >= o.y - 0.5 && cy < o.y + s.height + 0.5; if (hitIt) puff(cx, cy, 6); return !hitIt; });
    return n;
  }
  const line = (x0, y0, x1, y1, fn) => { const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0))); for (let i = 1; i <= n; i++) fn(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n); };

  /* ---------- morceaux qui ne tiennent plus ---------- */
  function settle() {
    const mark = new Uint8Array(WW * WH), stack = [];
    const push = (i) => { if (!mark[i] && grid[i]) { mark[i] = 1; stack.push(i); } };
    for (let x = 0; x < WW; x++) push((WH - 1) * WW + x);
    for (let i = 0; i < WW * (WH - 1); i++) if (grid[i] && solid[i + WW]) push(i); // posé sur un bouton
    const flood = (out) => { while (stack.length) { const i = stack.pop(), x = i % WW; if (out) out.push(i); if (x) push(i - 1); if (x < WW - 1) push(i + 1); if (i >= WW) push(i - WW); if (i < WW * (WH - 1)) push(i + WW); } };
    flood();
    for (let i = 0; i < WW * WH; i++) {
      if (grid[i] !== 2 || mark[i]) continue;
      const cells = [];
      push(i); flood(cells);
      const p = { cells, tones: cells.map((q) => tone[q]), kinds: cells.map((q) => grid[q]), vy: 0, acc: 0, objs: [] }, on = new Set(cells);
      p.objs = objs.filter((o) => cellsOf(o).some(([x, y]) => on.has(y * WW + x)));
      p.objs.forEach((o) => (o.carried = true));
      for (const q of cells) grid[q] = 0;
      pieces.push(p);
    }
  }
  function stepPiece(p, dt) {
    p.vy = Math.min(200, p.vy + 300 * dt); p.acc += p.vy * dt;
    while (p.acc >= 1) {
      p.acc--;
      if (p.cells.some((i) => i + WW >= WW * WH || grid[i + WW] || solid[i + WW])) {
        p.cells.forEach((i, k) => { grid[i] = p.kinds[k]; tone[i] = p.tones[k]; });
        p.objs.forEach((o) => (o.carried = false));
        const low = p.cells.reduce((a, b) => (b > a ? b : a)); // retombée
        if (p.vy > 40) puff(low % WW, Math.floor(low / WW), Math.min(14, p.cells.length / 6));
        p.done = true; changed = true;
        return;
      }
      p.cells = p.cells.map((i) => i + WW);
      for (const o of p.objs) o.y++;
    }
  }

  /* ---------- objets plantés ---------- */
  const bitsOf = {}; // cases pleines de chaque dessin
  function cellsOf(o) { return bitsOf[o.k][o.f ? 1 : 0].map(([i, j]) => [o.x + i, o.y + j]); }
  const holds = (o) => cellsOf(o).some(([x, y]) => occ(x, y) || occ(x, y + 1) || (inside(x, y) && ((x && occ(x - 1, y)) || (x < WW - 1 && occ(x + 1, y)))));
  function objAt(x, y) { for (let i = objs.length - 1; i >= 0; i--) { const o = objs[i], s = sprites[o.k], m = s.width < 4 ? 1 : 0; if (x >= o.x - m && x < o.x + s.width + m && y >= o.y - m && y < o.y + s.height + m) return o; } return null; }
  function addObj(k, x, y, f) { const s = sprites[k], o = { k, x: Math.round(x - s.width / 2), y: Math.round(y - s.height / 2), f: !!f, vy: 0, acc: 0 }; objs.push(o); if (objs.length > 150) objs.shift(); changed = true; return o; }

  /* ---------- effets ---------- */
  const puff = (x, y, n, keep) => { for (let i = 0; i < n; i++) bits.push({ x, y, vx: R(-34, 34), vy: R(-62, -6), c: pick([0, 1, 2]), keep, life: keep ? 6 : R(0.35, 0.8) }); };
  /** Boule éclatée : une partie retombe en vraie neige. */
  function burst(b, x, y) { const n = Math.min(70, b.r * b.r * 1.6); for (let i = 0; i < n; i++) bits.push({ x: x + R(-b.r, b.r) * 0.6, y: y - R(0, b.r), vx: b.vx * -0.12 + R(-46, 46), vy: R(-80, 10), c: pick([0, 0, 1, 2]), keep: true, life: 6 }); }

  /* ---------- annuler, garder ---------- */
  function remember() { undo.push({ g: grid.slice(), t: tone.slice(), o: objs.map((o) => ({ ...o, carried: false })) }); if (undo.length > 15) undo.shift(); paintBar(); }
  function goBack() { const u = undo.pop(); if (!u) return; grid.set(u.g); tone.set(u.t); objs = u.o; pieces.length = balls.length = 0; changed = true; keep(); paintBar(); }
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
  function store() { saveAt = 0; h.data.neige = pack(); h.data.objets = objs.map((o) => [o.k, o.x, o.y, o.f ? 1 : 0]); h.save(); }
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
      if (!bitsOf[k]) bitsOf[k] = [sprites[k], sprites[k + "'"]].map((s) => { const d = s.getContext("2d").getImageData(0, 0, s.width, s.height).data, out = []; for (let j = 0; j < s.height; j++) for (let i = 0; i < s.width; i++) if (d[(j * s.width + i) * 4 + 3]) out.push([i, j]); return out; });
    }
    sprites.pet = NOEL_PINGOUIN.map((r) => pxSprite(r, pal)); sprites.petL = sprites.pet.map(pxFlip);
    sprites.sleigh = pxSprite(NOEL_TRAINEAU);
    sprites.deer = NOEL_PATTES.map((q) => [0, 1].map((lead) => pxSprite([...NOEL_RENNE, ...q], { n: lead ? PX_PAL.R : PX_PAL.b })));
    if (!ready) {
      for (let x = 0; x < WW; x++) base[x] = WH - 17 - Math.round(3 * Math.sin(x * 0.024 + 1) + 1.6 * Math.sin(x * 0.071));
      ground();
      if (typeof h.data.neige === "string" && !(unpackSafe(h.data.neige))) ground();
      for (const o of Array.isArray(h.data.objets) ? h.data.objets.slice(-150) : []) if (Array.isArray(o) && Object.hasOwn(NOEL_OBJ, o[0]) && inside(o[1], o[2])) objs.push({ k: o[0], x: o[1] | 0, y: o[2] | 0, f: !!o[3], vy: 0, acc: 0 });
      pet.x = WW / 2 - 40; pet.y = surface(pet.x, 0) - 1;
      ready = true;
    }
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
    changed = true;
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
    else if (k === "photo") photo();
    else if (k === "vider") { remember(); ground(); objs = []; pieces.length = balls.length = 0; changed = true; keep(); }
    else { if (k === "moule" && tool === "moule") moule = (moule + 1) % Object.keys(NOEL_MOULES).length; tool = k; }
    paintBar(); tell(); saisonWake();
  }
  function mount(box) {
    bar = box;
    box.setAttribute("role", "toolbar"); box.setAttribute("aria-label", "Outils pour la neige");
    const add = (k, label) => { const b = document.createElement("button"); b.type = "button"; b.dataset.k = k; b.dataset.tip = label; b.setAttribute("aria-label", label); b.appendChild(pxCanvas(26, 26)); box.appendChild(b); };
    for (const [k, l] of [["main", "Main : attraper, rouler, lancer"], ["neige", "Neige : dessiner"], ["pelle", "Pelle : creuser (ou clic droit)"], ["moule", "Moule : tour, igloo, chat, cœur"]]) add(k, l);
    for (const [k, [l]] of Object.entries(NOEL_OBJ)) add(k, l);
    for (const [k, l] of [["annuler", "Annuler"], ["photo", "Prendre en photo (PNG)"], ["vider", "Recommencer avec de la neige neuve"]]) add(k, l);
    box.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) choose(b.dataset.k); });
  }
  function paintBar() {
    if (!bar || !P) return;
    const extra = { main: () => pxSprite(NOEL_MAIN), pelle: () => pxSprite(NOEL_PELLE), annuler: () => pxSprite(["...H.....", "..HH.....", ".HHHHHH..", "HHHHHHHH.", ".HH...HH.", "..H....HH", ".......HH", "......HH.", "...HHHH.."]), photo: () => pxSprite(["..HHHH...", "HHHHHHHHH", "HHHwwwHYH", "HHwUUUwHH", "HHwUWUwHH", "HHwUUUwHH", "HHHwwwHHH", "HHHHHHHHH"]), vider: () => pxSprite(["...rrr...", ".RRRRRRR.", ".........", ".HHHHHHH.", ".HhHhHhH.", ".HhHhHhH.", ".HhHhHhH.", ".HhHhHhH.", "..HHHHH.."]) };
    const snowy = (draw) => { const s = pxCanvas(13, 13), c = s.getContext("2d"); draw(c, (x, y, k) => { c.fillStyle = P.snow[k]; c.fillRect(x, y, 1, 1); }); return s; };
    for (const b of bar.children) {
      const k = b.dataset.k, c = b.firstChild.getContext("2d");
      const s = extra[k] ? extra[k]() : k === "neige" ? snowy((c, dot) => { for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) { const d = Math.hypot(x - 6, y - 6); if (d < 5.2) dot(x, y, ballTone(x, y, 6.5, 6.5, 5.2, d)); } })
        : k === "charbon" ? snowy((c, dot) => { for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) if (Math.hypot(x - 6, y - 6) < 5.2) dot(x, y, 1); c.fillStyle = PX_PAL.K; c.fillRect(3, 5, 2, 2); c.fillRect(8, 5, 2, 2); }) // deux yeux : du noir seul ne se verrait pas
        : k === "moule" ? snowy((c, dot) => { const r = mould()[1], q = Math.max(r.length, r[0].length) / 13; for (let y = 0; y < 13; y++) for (let x = 0; x < 13; x++) { const ch = r[Math.floor((y - 6.5 + r.length / q / 2) * q + 0.01)]?.[Math.floor((x - 6.5 + r[0].length / q / 2) * q + 0.01)]; if (ch && ch !== ".") dot(x, y, ch === "o" ? 4 : 2); } }) : sprites[k];
      c.clearRect(0, 0, 26, 26); c.imageSmoothingEnabled = false;
      const q = Math.min(3, Math.max(1, Math.floor(26 / Math.max(s.width, s.height)))), w = s.width * q, hh = s.height * q; // agrandi d'un nombre entier : reste net
      c.drawImage(s, Math.floor((26 - w) / 2), Math.floor((26 - hh) / 2), w, hh);
      const on = k === tool; b.classList.toggle("on", on);
      if (["annuler", "photo", "vider"].includes(k)) b.disabled = k === "annuler" && !undo.length; else b.setAttribute("aria-pressed", on);
    }
  }
  async function photo() {
    const c = pxCanvas(W * 4, H * 4), x = c.getContext("2d");
    x.fillStyle = persoHex(persoCssRgb(getComputedStyle(document.body).backgroundColor) || [24, 24, 28]); x.fillRect(0, 0, c.width, c.height);
    draw(true);
    x.imageSmoothingEnabled = false; x.drawImage(A.cv, 0, 0, c.width, c.height);
    try {
      const blob = await new Promise((ok) => c.toBlob(ok, "image/png"));
      const path = await invoke("save_drawing", { title: "Ma création en neige", ext: "png", bytes: [...new Uint8Array(await blob.arrayBuffer())] });
      if (path) toast(`Enregistré : ${fileName(path)}`, "ok", { label: "Afficher", fn: () => invoke("show_in_folder", { path }) });
    } catch (e) { toast(String(e.message || e), "error"); }
  }

  /* ---------- souris ---------- */
  function down(px, py, button) {
    const [x, y] = toWorld(px, py), k = button === 2 ? "pelle" : tool;
    trail = [];
    if (k === "main") {
      if (Math.abs(x - pet.x) < 5 && y > pet.y - 10 && y < pet.y + 2) { pet.vy = -62; pet.oops = 0.8; return false; }
      const o = objAt(x, y);
      if (o) { remember(); objs.splice(objs.indexOf(o), 1); objs.push(o); held = { obj: o, dx: o.x - x, dy: o.y - y }; o.held = true; return true; }
      const i = balls.findIndex((b) => Math.hypot(b.x - x, b.y - y) < b.r + 1.5);
      if (i >= 0) { held = { ball: balls.splice(i, 1)[0] }; return true; }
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
    if (held.obj) { held.obj.x = Math.round(x + held.dx); held.obj.y = Math.round(y + held.dy); return; }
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
    if (held.ball) {
      const b = held.ball; b.vx = k ? cap((z.x - a.x) * k) : 0; b.vy = k ? cap((z.y - a.y) * k) : 0;
      if (Math.hypot(b.vx, b.vy) < 70) b.vx = b.vy = 0; // posée, pas lancée
      b.age = 0; balls.push(b);
    }
    if (held.obj) { const o = held.obj, s = sprites[o.k]; o.held = false; o.vy = o.acc = 0; if (o.x + s.width < X0 || o.x > X0 + W) objs.splice(objs.indexOf(o), 1); }
    held = null;
    after();
  }
  const after = () => { settle(); keep(); paintBar(); };
  function wheel(d) { if (isObj()) flip = !flip; else if (tool === "moule") { const n = Object.keys(NOEL_MOULES).length; moule = (moule + (d > 0 ? 1 : n - 1)) % n; paintBar(); tell(); } else size = Math.max(0, Math.min(9, size - Math.sign(d))); }

  /* ---------- le temps passe ---------- */
  function stepBall(b, dt) {
    b.age += dt; b.vy += 330 * dt;
    const n = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vy) * dt)), s = dt / n;
    for (let i = 0; i < n; i++) {
      const v = Math.hypot(b.vx, b.vy);
      if (v > 90) {
        const sx = (b.x - X0) * A.px, sy = (b.y - Y0) * A.px + A.oy, L = h.logo, q = h.buttons.find((r) => sx > r.x && sx < r.x + r.w && sy > r.y && sy < r.y + r.h);
        const onLogo = L && Math.hypot(sx - L.x - L.w / 2, sy - L.y - L.h / 2) < L.w * 0.42;
        if (onLogo) h.knock(Math.sign(b.vx) || 1);
        if (q || onLogo) { stuck.push({ x: b.x, y: b.y, r: Math.min(5, b.r), life: 9, seed: Math.floor(R(0, 99)) }); burst({ ...b, r: b.r * 0.7 }, b.x, b.y); b.done = true; return; }
        if (sleigh && Math.abs(b.x - X0 - sleigh.x) < 14 && Math.abs(b.y - Y0 - sleighY(sleigh.x)) < 9) { sleigh.bump = 0.6; drop(); burst(b, b.x, b.y); b.done = true; return; }
        if (Math.abs(b.x - pet.x) < b.r + 3 && Math.abs(b.y - pet.y + 5) < b.r + 5) { pet.vy = -80; pet.oops = 1.2; pet.dir = Math.sign(b.vx) || 1; burst(b, b.x, b.y); b.done = true; return; }
      }
      const nx = b.x + b.vx * s, ny = b.y + b.vy * s;
      let hit = 0, side = 0;
      disc(nx, ny, b.r, (x, y) => { if (grid[y * WW + x] || (solid[y * WW + x] && v <= 90)) { hit++; side += x + 0.5 - nx; } });
      if (ny + b.r >= WH - 2) hit = 99;
      if (hit > 1) {
        if (v > 150 || (v > 100 && b.r < 4)) { // lancée : elle éclate et creuse un peu
          disc(nx + (b.vx / v) * b.r * 0.7, ny + (b.vy / v) * b.r * 0.7, b.r * 0.75, (x, y) => { if (y < base[x] && grid[y * WW + x]) { set(x, y, 0, 0); if (Math.random() < 0.5) bits.push({ x, y, vx: b.vx * 0.25 + R(-20, 20), vy: R(-50, 0), c: 1, keep: true, life: 6 }); } });
          burst(b, b.x, b.y); b.done = true; settle(); keep(); return;
        }
        const off = side / hit / b.r;
        if (Math.abs(off) > 0.62 && b.age < 3) { b.x -= Math.sign(off) * 0.5; b.vx = -Math.sign(off) * 8; b.vy = Math.min(b.vy, 30); b.y += 0.2; continue; } // glisse sur le côté
        stampBall(b.x, Math.min(b.y + 0.5, WH - 3 - b.r * 0.6), b.r);
        puff(b.x, b.y + b.r, Math.min(12, b.r)); b.done = true; settle(); keep();
        return;
      }
      b.x = nx; b.y = ny;
      if (b.x < X0 - 20 || b.x > X0 + W + 20) { b.done = true; return; }
    }
  }
  /** Neige fraîche : elle coule comme du sable. */
  function flow() {
    const a = Math.max(1, X0 - 2), z = Math.min(WW - 2, X0 + W + 2), left = Math.random() < 0.5;
    for (let y = WH - 2; y >= Math.max(0, Y0 - 2); y--) for (let k = a; k <= z; k++) {
      const x = left ? k : z + a - k, i = y * WW + x;
      if (grid[i] !== 1) continue;
      const u = i + WW, free = (q) => !grid[q] && !solid[q], d = Math.random() < 0.5 ? 1 : -1;
      const to = free(u) ? u : free(u + d) && free(i + d) ? u + d : free(u - d) && free(i - d) ? u - d : 0;
      if (to) { grid[to] = 1; tone[to] = tone[i]; grid[i] = 0; changed = true; }
    }
  }
  const sleighY = (x) => Math.round(Math.max(20, H * 0.17) + Math.sin(x * 0.03) * 4);
  function drop() { const o = addObj("cadeau", X0 + sleigh.x, Y0 + sleighY(sleigh.x) + 10, false); o.vy = 10; keep(); }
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
          if (f.z > 0.35 && y > 0 && !held) { const top = surface(x, y); let n = 0; while (n < 4 && grid[(top + n) * WW + x] === 1) n++; const under = solid[(top + n) * WW + x] ? 3 : top > base[x] ? 4 : 1; if (n < under && top > 1 && !occ(x, top - 1)) { grid[(top - 1) * WW + x] = 1; tone[(top - 1) * WW + x] = 0; } }
          Object.assign(f, flake(-2));
        }
      }
      stepPet(dt);
      nextSleigh -= dt;
      if (nextSleigh < 0 && !sleigh) { sleigh = { x: -24, bump: 0, gift: Math.random() < 0.5 ? R(0.3, 0.7) : 9 }; nextSleigh = R(50, 90); }
    }
    if (sleigh) { sleigh.x += 34 * dt; sleigh.bump = Math.max(0, sleigh.bump - dt); if (sleigh.x > W * sleigh.gift) { sleigh.gift = 9; drop(); } if (sleigh.x > W + 30) sleigh = null; }
    flow();
    for (const b of balls) stepBall(b, dt);
    for (const p of pieces) stepPiece(p, dt);
    for (const o of objs) {
      if (o.held || o.carried) continue;
      if (holds(o)) { o.vy = o.acc = 0; continue; }
      o.vy = Math.min(150, o.vy + 260 * dt); o.acc += o.vy * dt;
      while (o.acc >= 1) { o.acc--; o.y++; if (holds(o)) { o.vy = o.acc = 0; keep(); break; } }
    }
    for (const b of bits) {
      b.vy += 260 * dt; b.life -= dt;
      const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt, x = Math.floor(nx), y = Math.floor(ny);
      if (y > 0 && occ(x, y)) { if (b.keep) { const i = Math.floor(b.y) * WW + Math.floor(b.x); if (inside(Math.floor(b.x), Math.floor(b.y)) && !grid[i] && !solid[i]) { grid[i] = 1; tone[i] = b.c; changed = true; } } b.life = 0; }
      b.x = nx; b.y = ny;
    }
    for (const s of stuck) s.life -= dt;
    treeShake = Math.max(0, treeShake - dt);
    for (const a of [balls, pieces]) for (let i = a.length - 1; i >= 0; i--) if (a[i].done) a.splice(i, 1);
    for (const a of [bits, stuck]) for (let i = a.length - 1; i >= 0; i--) if (a[i].life <= 0) a.splice(i, 1);
    if (bits.length > 700) bits.splice(0, bits.length - 700);
    if (!held && t > check) { check = t + 0.6; if (changed && !pieces.length) { changed = false; settle(); } }
    if (saveAt && t > saveAt && !held && !pieces.length && !balls.length) store();
  }
  const busy = () => !!(held || balls.length || bits.length || pieces.length || stuck.length || treeShake || saveAt || changed || objs.some((o) => o.vy));

  /* ---------- dessin ---------- */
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
    for (const p of pieces) p.cells.forEach((i, k) => { const x = (i % WW) - X0, y = Math.floor(i / WW) - Y0; if (x >= 0 && x < W && y >= 0 && y < H) px[y * W + x] = lut[p.tones[k]]; });
    snow.getContext("2d").putImageData(img, 0, 0);
    c.drawImage(snow, 0, 0);
    for (const o of objs) if (!o.held) c.drawImage(sprites[o.f ? o.k + "'" : o.k], o.x - X0, o.y - Y0);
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
    if (held?.obj) c.drawImage(sprites[held.obj.f ? held.obj.k + "'" : held.obj.k], held.obj.x - X0, held.obj.y - Y0);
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
      addObj("baton", x + 11, y - 26, false); addObj("baton", x - 11, y - 26, true); addObj("echarpe", x, y - 25, false);
      addObj("charbon", x - 2, y - 34, false); addObj("charbon", x + 3, y - 34, false); addObj("carotte", x + 4, y - 31.5, false); addObj(pick(["chapeau", "bonnet"]), x, y - 41, false);
      puff(x, y - 20, 24); after();
    },
    state: { grid, solid, get objs() { return objs; }, balls, pieces, pet, stuck, undo, choose, surface, store, WW, WH, base, get view() { return { X0, Y0, W, H, px: A.px, oy: A.oy }; }, get held() { return held; }, get tool() { return tool; }, get size() { return size; }, set sleigh(v) { sleigh = v; } },
  };
}
