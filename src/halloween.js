/* ================== Décor d'Halloween (saison.js) ==================
   Nuit de pleine lune : manoir, cimetière, brume, chauves-souris qui fuient la souris. Cliquer sur une
   citrouille la creuse et l'allume (encore un clic : autre tête), la tirer la lance. Un fantôme touché
   lâche des bonbons, que les citrouilles allumées ramassent (`h.data.candy`). Toutes allumées : la lune
   se réveille et les chauves-souris sortent du manoir. Mouvements en pixels d'écran, dessin en cases (pixel.js). */
const HALLO_YEUX = [["..#.....#..", ".###...###.", ".###...###."], [".##.....##.", ".##.....##.", ".##.....##."], ["#.........#", "###.....###", ".##.....##."], [".##.....##.", "#..#...#..#", "..........."], ["..#.....#..", ".#.#...#.#.", "..#.....#.."]];
const HALLO_BOUCHES = [["#.........#", "##.##.##.##", ".#########.", "...##.##..."], ["...........", "#.#.#.#.#.#", "###########", ".#.#.#.#.#."], ["....###....", "...#####...", "...#####...", "....###...."], ["#.........#", "###########", ".#########.", "...#####..."], ["...........", "..#######..", ".##.....##.", "..........."]];
const HALLO_CHAUVE = [["#...#.#...#", "##.#####.##", ".#########.", "...#####...", "....#.#...."], ["....#.#....", ".#########.", "###########", "#..#.#.#..#"], ["....#.#....", "...#####...", ".#########.", "##.#####.##", "#.........#"]];
const HALLO_PETITE = [["#..#..#", "##.#.##", ".#####."], [".......", "#######", ".#.#.#."], ["..#.#..", ".#####.", "#.....#"]];
const HALLO_FANTOME = ["....WWWWW....", "..WWWWWWWWW..", ".WWWWWWWWWWw.", ".WWWWWWWWWWw.", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWww", "WWWWWWWWWWWww"];
const HALLO_TRAINE = [["WW.WWW.WWW.ww", "W...W...W...w"], [".WWW.WWW.WWw.", "..W...W...w.."]];
const HALLO_TOMBES = [["...EEEE...", ".EEEEEEEe.", "EEEEEEEEee", "EeeEeEeEee", "EEEEEEEEee", "EeEeeEeEee", "EEEEEEEEee", "EEEEEEEEee", "EEEEEEEEee", "EEEEEEEEee"], ["...EEe...", "...EEe...", "EEEEEEEEe", "EEEEEEEEe", "...EEe...", "...EEe...", "...EEe...", "...EEe...", "...EEe...", "...EEe..."], [".EEEEEEE..", "EEEEEEEee.", "EEEEEEeee.", "EeeEEEEee.", "EEEEEEEee.", "EEEEEEEEee", "EEEEEEEEee", "EEEEEEEEee"]];
const HALLO_LETTRES = { B: ["##.", "#.#", "##.", "#.#", "##."], O: ["###", "#.#", "#.#", "#.#", "###"], U: ["#.#", "#.#", "#.#", "#.#", "###"], H: ["#.#", "#.#", "###", "#.#", "#.#"], I: ["###", ".#.", ".#.", ".#.", "###"], N: ["#.#", "###", "###", "###", "#.#"], "!": [".#.", ".#.", ".#.", "...", ".#."] };

function halloweenScene(h) {
  const TAU = Math.PI * 2, R = h.rnd, pick = (a) => a[Math.floor(Math.random() * a.length)];
  const pumpkins = [], ghosts = [], candies = [], bats = [], leaves = [], bits = [], words = [];
  let t = 0, layer = null, moon = null, house = null, graves = [], eyes = [], P = null, held = null, trail = [], nextGhost = 2.5, awake = 0, party = false;
  let spider = { y: 70, to: 90, x: 0 };
  if (!(h.data.candy >= 0)) h.data.candy = 0;
  const EYES = 5, MOUTHS = 5, A = pxScreen(), F = pxScreen(), cache = new Map();
  let W = 0, H = 0, sprites = null;

  const ground = (x) => h.h - Math.round((Math.min(58, h.h * 0.1) + 7 * Math.sin(x * 0.0067 + 2) + 4 * Math.sin(x * 0.017)) / A.px) * A.px;
  function tell() {
    const lit = pumpkins.filter((p) => p.lit).length, n = h.data.candy;
    h.hint(!lit ? "Clique sur une citrouille pour la creuser. Attention aux fantômes…"
      : n ? `${n} bonbon${n > 1 ? "s" : ""} ramassé${n > 1 ? "s" : ""}. ${party ? "La lune te regarde." : "Et si toutes les citrouilles s'allumaient ?"}`
      : "Attrape un fantôme : il lâche des bonbons, et ta citrouille les ramasse.");
  }

  /* ---------- taille et thème ---------- */
  const bat = (x, y) => ({ x, y, vx: R(-60, 60), vy: R(-30, 30), s: R(0.7, 1.25), ph: R(0, TAU), tx: R(0, h.w), ty: R(40, h.h * 0.45), wait: 0 });
  const leaf = (y) => ({ x: R(0, h.w), y, a: R(0, TAU), ph: R(0, TAU), s: R(3.5, 6.5), c: pick(["#c9702c", "#9c4726", "#d69a3c", "#7a4a2c"]) });
  function resize(resized) {
    A.fit(h); F.fit(h); W = A.W; H = A.H; cache.clear();
    P = h.dark
      ? { sky: [null, "#17222b", "#1f3034", "#2d423c"], far: "#25383a", mid: "#1c2b2e", wood: "#0f181b", ground: ["#4c5a35", "#36442b", "#2a3624"], bat: "#7d8f94", moon: ["#f2e3b3", "#d3bd84"], fog: "#5b7270", thread: "#5d6b70", star: "#aeb9b4" }
      : { sky: [null, "#f3e3bd", "#ecc98f", "#dfa566"], far: "#b98f63", mid: "#8f6f52", wood: "#43362f", ground: ["#8d8a4a", "#6d6b3b", "#55542f"], bat: "#4b3d38", moon: ["#fff3cc", "#eac67c"], fog: "#f7ead0", thread: "#9a8a72", star: null };
    sprites = {
      bats: [HALLO_CHAUVE, HALLO_PETITE].map((q) => q.map((f) => pxSprite(f, { "#": P.bat }))),
      ghosts: HALLO_TRAINE.map((q) => pxSprite([...HALLO_FANTOME, ...q])),
      graves: HALLO_TOMBES.map((q) => pxSprite(q, h.dark ? {} : { E: "#b3ac9b", e: "#8b8474" })),
      spider: [0, 1].map((k) => pxSprite([k ? "#..###..#" : ".#.###.#.", ".#######.", "#.#r#r#.#", ".#######.", "#.#####.#", k ? "#..###..#" : ".#.###.#."], { "#": h.dark ? "#8d9da0" : "#43362f", r: "#d9484c" })),
    };
    const r = Math.max(34, Math.min(64, h.h * 0.09));
    moon = { x: h.w * 0.83, y: Math.max(r + 24, h.h * 0.2), r };
    const u = Math.min(1, h.h / 640);
    house = { x: h.w * 0.15, y: h.h - 88 * u, u };
    const kp = Math.max(4, Math.min(6, Math.round(h.w / 210))); // citrouilles ; les tombes sont entre elles
    graves = Array.from({ length: kp - 2 }, (_, i) => { const x = h.w * (0.09 + (0.84 * (i + 1.5)) / (kp - 1)) + ((i * 47) % 24); return { x, y: ground(x) + 5, s: (0.85 + ((i * 3) % 4) * 0.1) * u, k: i % 3 }; });
    spider.x = Math.min(120, h.w * 0.09) + 40;
    if (resized || !bats.length) {
      const old = pumpkins.w || h.w;
      for (const p of pumpkins) { p.x *= h.w / old; p.y = Math.min(p.y, ground(p.x) - p.r * 0.8); }
      if (!pumpkins.length) {
        const k = kp;
        for (let i = 0; i < k; i++) { const q = A.px * ((h.h < 560 ? 7 : 8) + ((i * 5) % 4)), x = h.w * (0.09 + (0.84 * i) / (k - 1)) + ((i * 53) % 40) - 20; pumpkins.push({ x, y: ground(x) - q * 0.8, r: q, vx: 0, vy: 0, a: 0, va: 0, lit: false, face: null, hue: i % 3, sq: 0 }); }
      }
      pumpkins.w = h.w;
      bats.length = leaves.length = 0;
      for (let i = 0; i < Math.max(5, Math.min(11, Math.round(h.w / 130))); i++) bats.push(bat(R(0, h.w), R(40, h.h * 0.4)));
      for (let i = 0; i < Math.max(6, Math.round(h.w / 110)); i++) leaves.push(leaf(R(0, h.h)));
      eyes = Array.from({ length: 5 }, (_, i) => ({ x: h.w * (0.06 + i * 0.21) + ((i * 71) % 60), ph: R(0, 9), s: R(0.8, 1.2) }));
    }
    landscape();
    tell();
  }
  function landscape() {
    layer = pxCanvas(W, H);
    const c = layer.getContext("2d"), u = Math.min(1, H / 170);
    pxSky(c, W, H * 0.26, H, P.sky);
    if (P.star) { c.fillStyle = P.star; for (let i = 0; i < W / 5; i++) c.fillRect(Math.floor(szNoise(i) * W), 4 + Math.floor(szNoise(i + 99) * H * 0.5), 1, 1); }
    // toile d'araignée dans le coin
    c.fillStyle = P.thread;
    const L = Math.min(26, Math.round(W * 0.12)), at = (i, d) => [Math.round(Math.cos((i / 4) * 1.571) * d), Math.round(Math.sin((i / 4) * 1.571) * d)];
    for (let i = 0; i < 5; i++) pxLine(c, 0, 0, ...at(i, L));
    for (const d of [0.3, 0.55, 0.8]) for (let i = 0; i < 4; i++) { const [a, b] = at(i, L * d), [e, f] = at(i + 1, L * d), [m, n] = at(i + 0.5, L * d * 0.86); pxLine(c, a, b, m, n); pxLine(c, m, n, e, f); }
    pxHill(c, W, H, (x) => H - 24 * u - 6 * u * Math.sin(x * 0.02 + 1.1) - 2 * Math.sin(x * 0.06), P.far);
    // manoir sur sa colline
    const x = Math.round(house.x / A.px), y = Math.round((house.y - A.oy) / A.px), box = (a, b, w, hh) => c.fillRect(x + a, y + b, w, hh);
    pxHill(c, W, H, (i) => { const d = Math.abs(i - x) / 46; return d < 1 ? y + 12 * u * d * d : H; }, P.mid);
    c.fillStyle = P.wood;
    box(-11, -15, 19, 16); pxTri(c, x - 2, y - 25, 13, 11); box(6, -25, 8, 26); pxTri(c, x + 9, y - 37, 6, 13); box(9, -41, 1, 5); box(-16, -10, 6, 11); pxTri(c, x - 13, y - 17, 5, 8); box(-8, -28, 3, 9);
    c.fillStyle = "#f2c14e"; for (const [a, b, w, hh] of [[-8, -11, 3, 4], [-2, -11, 3, 4], [9, -21, 2, 4], [9, -11, 2, 4], [-14, -7, 2, 3], [-3, -19, 2, 2]]) box(a, b, w, hh);
    c.fillStyle = P.wood; box(-7, -11, 1, 4); box(-1, -11, 1, 4);
    c.fillStyle = "#b35a22"; box(2, -5, 3, 6);
    // arbre mort
    const ground1 = (i) => Math.round((ground(i * A.px) - A.oy) / A.px), dead = (px, py, a, len, w, n) => {
      const ex = px + Math.cos(a) * len, ey = py + Math.sin(a) * len; pxLine(c, px, py, ex, ey, w);
      if (n) { dead(ex, ey, a - 0.55, len * 0.72, Math.max(1, w - 1), n - 1); dead(ex, ey, a + 0.45, len * 0.66, Math.max(1, w - 1), n - 1); if (n > 2) dead((px + ex) / 2, (py + ey) / 2, a - 1, len * 0.5, 1, n - 2); }
    };
    c.fillStyle = P.wood; dead(Math.round(W * 0.93), ground1(Math.round(W * 0.93)) + 2, -1.48, Math.max(12, Math.min(24, H * 0.13)), 4, 4);
    // clôture
    for (let i = Math.round(W * 0.28); i < W * 0.8; i++) { const g = ground1(i); c.fillRect(i, g - 2, 1, 1); c.fillRect(i, g - 5, 1, 1); if (i % 5 === 0) c.fillRect(i, g - 8, 1, 9); if (i % 5 === 1 || i % 5 === 4) c.fillRect(i, g - 6, 1, 1); }
    // sol
    layer.sol = pxCanvas(W, H);
    const s = layer.sol.getContext("2d");
    for (let i = 0; i < W; i++) { const g = ground1(i); for (let j = g; j < H; j++) { const d = (j - g) / 6 + pxB(i, j) * 0.7; s.fillStyle = P.ground[d < 0.35 ? 0 : d < 1.5 ? 1 : 2]; s.fillRect(i, j, 1, 1); } s.fillStyle = P.ground[0]; if (i % 4 === 0) s.fillRect(i, g - 1 - (i % 3 === 0 ? 1 : 0), 1, 2); }
  }

  /* ---------- souris ---------- */
  function hit(x, y) {
    for (let i = ghosts.length - 1; i >= 0; i--) { const g = ghosts[i]; if (!g.pop && g.up > 0.4 && Math.abs(g.x - x) < 26 * g.s && y > g.y - 34 * g.s && y < g.y + 34 * g.s) return { ghost: g }; }
    for (let i = pumpkins.length - 1; i >= 0; i--) if (Math.hypot((pumpkins[i].x - x) / 1.12, pumpkins[i].y - y) < pumpkins[i].r + 3) return { pumpkin: pumpkins[i] };
    const c = candies.find((k) => k.rest && Math.hypot(k.x - x, k.y - y) < 14);
    if (c) return { candy: c };
    if (Math.hypot(moon.x - x, moon.y - y) < moon.r) return { moon: true };
    if (Math.abs(x - spider.x) < 16 && Math.abs(y - spider.y) < 20) return { spider: true };
    return null;
  }
  function carve(p) {
    const before = p.face;
    do p.face = { e: Math.floor(R(0, EYES)), m: Math.floor(R(0, MOUTHS)) }; while (before && before.e === p.face.e && before.m === p.face.m);
    p.lit = true; p.on = 0; p.sq = 1;
    for (let i = 0; i < 12; i++) bits.push({ x: p.x + R(-8, 8), y: p.y, vx: R(-130, 130), vy: R(-260, -60), r: R(1.5, 3.6), life: 1, c: pick(["#e07f2c", "#f2c14e", "#bd5f1f"]) });
    if (!party && pumpkins.every((q) => q.lit)) { party = true; swarm(); for (let i = 0; i < 3; i++) if (!h.still) spook(); }
    tell();
  }
  function swarm() {
    const x = house.x + 10, y = house.y - 90 * house.u;
    if (h.still) return;
    for (let i = 0; i < 26 && bats.length < 60; i++) bats.push({ ...bat(x, y), vx: R(60, 300), vy: R(-220, -20), wait: i * 0.05, gone: R(5, 9) });
  }
  function spook() { if (ghosts.length > 4) return; const g = pick(graves); ghosts.push({ x: g.x, y0: g.y - 12, y: g.y - 12, up: 0, s: R(0.8, 1.1), ph: R(0, TAU), vx: R(-16, 16) || 8, life: R(11, 17), pop: 0 }); }
  function bouh(g) {
    g.pop = 0.001;
    words.push({ x: g.x, y: g.y - 40 * g.s, life: 1, text: pick(["BOUH!", "HIII!", "OUH!", "OH NON!"]) });
    for (let i = 0; i < 4; i++) candies.push({ x: g.x + R(-8, 8), y: g.y, vx: R(-130, 130), vy: R(-280, -120), a: R(0, TAU), va: R(-9, 9), c: pick(["#d9484c", "#5b93d6", "#59a86a", "#f2c14e", "#e58fb0"]), k: i % 2, age: 0 });
    if (candies.length > 40) candies.splice(0, candies.length - 40);
  }
  function down(x, y, button) {
    if (button === 2) return false;
    const o = hit(x, y);
    trail = [];
    if (!o) return false;
    if (o.ghost) { bouh(o.ghost); return false; }
    if (o.moon) { awake = awake ? 0 : 1; swarm(); return false; }
    if (o.spider) { spider.to = -30; spider.back = 6; return false; }
    if (o.candy) { eat(o.candy); return false; }
    const p = o.pumpkin;
    pumpkins.splice(pumpkins.indexOf(p), 1); pumpkins.push(p); // passe devant
    held = { p, dx: p.x - x, dy: p.y - y, x, y, at: performance.now(), moved: false };
    return true;
  }
  function move(x, y) {
    if (!held) return;
    if (!held.moved && Math.hypot(x - held.x, y - held.y) < 6) return;
    held.moved = true;
    const now = performance.now(), p = held.p;
    trail.push({ x, y, now });
    while (trail.length > 2 && now - trail[0].now > 90) trail.shift();
    const nx = x + held.dx;
    p.a += (nx - p.x) * 0.004;
    p.x = Math.max(p.r, Math.min(h.w - p.r, nx));
    p.y = Math.min(y + held.dy, ground(p.x) - p.r * 0.8);
    p.vx = p.vy = p.va = 0;
  }
  function up() {
    if (!held) return;
    const p = held.p;
    if (!held.moved) carve(p);
    else {
      const a = trail[0], z = trail[trail.length - 1], k = a && z.now > a.now && performance.now() - z.now < 80 ? 1000 / (z.now - a.now) : 0, cap = (v) => Math.max(-1500, Math.min(1500, v));
      p.vx = k ? cap((z.x - a.x) * k) : 0; p.vy = k ? cap((z.y - a.y) * k) : 0; p.va = p.vx / p.r / 2;
    }
    held = null;
  }
  function eat(k) { k.dead = true; h.data.candy++; h.save(); tell(); for (let i = 0; i < 6; i++) bits.push({ x: k.x, y: k.y, vx: R(-90, 90), vy: R(-160, -30), r: R(1.2, 2.6), life: 0.8, c: k.c }); }

  /* ---------- le temps passe ---------- */
  function stepPumpkin(p, dt) {
    if (held && held.p === p) return;
    p.vy += 1500 * dt;
    p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.va * dt;
    const v = Math.hypot(p.vx, p.vy);
    if (p.x < p.r) { p.x = p.r; p.vx = Math.abs(p.vx) * 0.5; } if (p.x > h.w - p.r) { p.x = h.w - p.r; p.vx = -Math.abs(p.vx) * 0.5; }
    if (v > 380) {
      const g = ghosts.find((q) => !q.pop && q.up > 0.4 && Math.hypot(q.x - p.x, q.y - p.y) < p.r + 26 * q.s);
      if (g) bouh(g);
      const L = h.logo, b = h.buttons.find((q) => p.x > q.x - p.r && p.x < q.x + q.w + p.r && p.y > q.y - p.r * 0.7 && p.y < q.y + q.h + p.r * 0.7);
      if (L && !p.cool && Math.hypot(p.x - L.x - L.w / 2, p.y - L.y - L.h / 2) < L.w * 0.45 + p.r) { h.knock(Math.sign(p.vx) || 1); p.vx *= -0.5; p.cool = 0.5; }
      else if (b && !p.cool) { p.vy = (p.y < b.y + b.h / 2 ? -1 : 1) * Math.abs(p.vy) * 0.6; p.vx *= 0.8; p.cool = 0.25; p.sq = 0.6; }
    }
    p.cool = Math.max(0, (p.cool || 0) - dt);
    const floor = ground(p.x) - p.r * 0.8;
    if (p.y >= floor) {
      p.y = floor;
      if (p.vy > 200) { p.sq = Math.min(1, p.vy / 700); p.vy *= -0.42; } else p.vy = 0;
      p.vx *= Math.exp(-2.4 * dt);
      p.va = (p.vx / p.r) * 0.9;
      if (Math.abs(p.vx) < 26) { // se remet droite toute seule
        const rest = Math.round(p.a / TAU) * TAU;
        p.vx *= Math.exp(-6 * dt); p.va = (rest - p.a) * 5;
        if (Math.abs(p.vx) < 1 && Math.abs(rest - p.a) < 0.01 && !p.vy) p.vx = p.va = 0;
      }
    }
    p.sq = Math.max(0, p.sq - dt * 3);
  }
  function step(dt) {
    t += dt;
    const m = h.mouse;
    for (const p of pumpkins) { stepPumpkin(p, dt); if (p.lit) p.on = Math.min(1, (p.on || 0) + dt * 2.5); }
    for (let i = 0; i < pumpkins.length; i++) for (let j = i + 1; j < pumpkins.length; j++) {
      const a = pumpkins[i], b = pumpkins[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, min = (a.r + b.r) * 1.02;
      if (d >= min) continue;
      const nx = dx / d, ny = dy / d, over = min - d, ha = held && held.p === a, hb = held && held.p === b;
      if (!ha) { a.x -= nx * over * (hb ? 1 : 0.5); a.y -= ny * over * (hb ? 1 : 0.5); } if (!hb) { b.x += nx * over * (ha ? 1 : 0.5); b.y += ny * over * (ha ? 1 : 0.5); }
      const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rel < 0) { const q = -rel * 0.7; if (!ha) { a.vx -= q * nx; a.vy -= q * ny; } if (!hb) { b.vx += q * nx; b.vy += q * ny; } }
    }
    if (!h.still) {
      nextGhost -= dt;
      if (nextGhost <= 0) { spook(); nextGhost = R(party ? 3 : 6, party ? 6 : 11); }
      for (const b of bats) {
        if (b.wait > 0) { b.wait -= dt; continue; }
        if (b.gone != null && (b.gone -= dt) < 0) { b.vy -= 200 * dt; b.vx += Math.sign(b.vx) * 160 * dt; if (b.y < -40 || b.x < -50 || b.x > h.w + 50) b.dead = true; }
        else {
          const dx = b.tx - b.x, dy = b.ty - b.y, d = Math.hypot(dx, dy) || 1;
          if (d < 40 || Math.random() < dt * 0.15) { b.tx = R(20, h.w - 20); b.ty = R(30, h.h * 0.5); }
          b.vx += (dx / d) * 130 * dt; b.vy += (dy / d) * 130 * dt;
        }
        if (m.in) { const dx = b.x - m.x, dy = b.y - m.y, d = Math.hypot(dx, dy) || 1; if (d < 110) { b.vx += (dx / d) * 1500 * dt; b.vy += (dy / d) * 1500 * dt; } }
        const v = Math.hypot(b.vx, b.vy) || 1, max = b.gone != null ? 380 : 170, k = v > max ? 1 - (1 - max / v) * Math.min(1, dt * 4) : 1;
        b.vx *= k; b.vy *= k; b.x += b.vx * dt; b.y += (b.vy + Math.sin(t * 7 + b.ph) * 26) * dt; b.ph += dt * (7 + v * 0.05);
      }
      for (const l of leaves) { l.y += 26 * dt; l.x += (Math.sin(t * 0.9 + l.ph) * 30 + 12) * dt; l.a += Math.sin(t * 1.3 + l.ph) * 2 * dt; if (l.y > ground(Math.max(0, l.x)) + 4 || l.x > h.w + 20) Object.assign(l, leaf(-10)); }
    }
    for (const g of ghosts) {
      if (g.pop) { g.pop += dt * 2.2; if (g.pop > 1) g.dead = true; continue; }
      g.life -= dt;
      g.up = g.life < 1.2 ? Math.max(0, g.life / 1.2) : Math.min(1, g.up + dt * 0.6);
      if (g.life <= 0) { g.dead = true; continue; }
      g.shy = m.in && Math.hypot(m.x - g.x, m.y - g.y) < 90;
      if (g.shy) g.vx += Math.sign(g.x - m.x) * 60 * dt;
      g.vx = Math.max(-46, Math.min(46, g.vx)); if (g.x < 40) g.vx = Math.abs(g.vx); if (g.x > h.w - 40) g.vx = -Math.abs(g.vx);
      g.x += g.vx * dt; g.lift = (g.lift || 0) + dt * 9; g.y = g.y0 - 34 - g.lift * 1.0 + Math.sin(t * 1.6 + g.ph) * 9 - g.up * 20;
    }
    for (const k of candies) {
      k.age += dt;
      if (!k.rest) {
        k.vy += 1100 * dt; k.x += k.vx * dt; k.y += k.vy * dt; k.a += k.va * dt;
        k.x = Math.max(6, Math.min(h.w - 6, k.x));
        const lit = k.goal, f = ground(k.x) - 4;
        if (lit && k.vy > 0 && Math.hypot(lit.x - k.x, lit.y - k.y) < lit.r * 1.3) { lit.sq = 0.7; eat(k); continue; }
        if (k.y > f) { k.y = f; if (k.vy > 160) { k.vy *= -0.4; k.vx *= 0.6; } else { k.rest = true; k.at = k.age; k.goal = null; } }
      } else if (k.age - k.at > 0.7) { // saute dans la citrouille allumée la plus proche
        const p = pumpkins.filter((q) => q.lit && !(held && held.p === q)).sort((a, b) => Math.abs(a.x - k.x) - Math.abs(b.x - k.x))[0];
        if (!p) { k.at = k.age; continue; }
        const T = Math.min(0.95, 0.5 + Math.abs(p.x - k.x) / 900);
        k.rest = false; k.goal = p; k.vx = (p.x - k.x) / T; k.vy = -(1100 * T) / 2 - 20 + (p.y - k.y) / T; k.va = 8;
      }
    }
    for (const b of bits) { b.vy += 700 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt * 1.4; }
    for (const w of words) { w.y -= 26 * dt; w.life -= dt * 0.85; }
    awake += ((party ? 1 : Math.round(awake)) - awake) * Math.min(1, dt * 2);
    // araignée : descend, remonte vite si la souris approche
    if (spider.back > 0) spider.back -= dt;
    else if (m.in && Math.hypot(m.x - spider.x, m.y - spider.y) < 70) { spider.to = 6; spider.back = 2.5; }
    else if (spider.to < 40 || Math.abs(spider.to - spider.y) < 2) spider.to = R(60, Math.min(190, h.h * 0.32));
    if (!h.still || spider.back > 0) spider.y += (spider.to - spider.y) * Math.min(1, dt * (spider.to < 40 ? 6 : 0.7));
    for (const a of [ghosts, candies, bats]) for (let i = a.length - 1; i >= 0; i--) if (a[i].dead) a.splice(i, 1);
    for (const a of [bits, words]) for (let i = a.length - 1; i >= 0; i--) if (a[i].life <= 0) a.splice(i, 1);
  }
  const busy = () => !!(held || bits.length || words.length || spider.back > 0 || candies.some((k) => !k.rest || pumpkins.some((p) => p.lit)) || ghosts.length || pumpkins.some((p) => p.vx || p.vy || p.va || p.sq || (p.lit && p.on < 1)) || (awake > 0.02 && awake < 0.98));

  /* ---------- dessin (en cases) ---------- */
  const cx = (v) => Math.round(v / A.px), cy = (v) => Math.round((v - A.oy) / A.px);
  function face(c, x, y, f, k = 1) { [...HALLO_YEUX[f.e], "...........", ...HALLO_BOUCHES[f.m]].forEach((r, j) => [...r].forEach((ch, i) => { if (ch === "#") c.fillRect(x + i * k, y + j * k, k, k); })); }
  /** Citrouille : côtes, ombre et visage, case par case. */
  function pumpkinSprite(R, hue, f, lit) {
    const key = [R, hue, f ? f.e + "-" + f.m : "", lit].join();
    if (cache.has(key)) return cache.get(key);
    const hh = Math.round(R * 0.82), s = pxCanvas(R * 2 + 1, hh * 2 + 5), c = s.getContext("2d"), cols = [["#f0a04b", "#e07f2c", "#bd5f1f", "#8c4216"], ["#eeac58", "#db8a33", "#b66a24", "#874b19"], ["#e8913f", "#cf6f26", "#a9521b", "#7b3a13"]][hue];
    c.fillStyle = "#5e7a3a"; c.fillRect(R, 0, 2, 4); c.fillRect(R + 1, 0, 3, 1); c.fillStyle = "#43592a"; c.fillRect(R + 1, 1, 1, 4);
    for (let y = -hh; y <= hh; y++) for (let x = -R; x <= R; x++) {
      const nx = x / (R + 0.4), ny = y / (hh + 0.4), d = nx * nx + ny * ny;
      if (d > 1) continue;
      const rib = Math.abs(nx) / Math.sqrt(Math.max(0.12, 1 - ny * ny)), line = [0.3, 0.68].some((q) => Math.abs(rib - q) < 0.55 / R);
      const v = 0.95 + (nx * 0.6 + ny * 0.8) * 1.3 + pxB(x + 64, y + 64) * 0.7;
      c.fillStyle = cols[d > 0.88 && nx + ny > 0 ? 3 : line ? 2 : v < 0.8 ? 0 : v < 2 ? 1 : 2]; c.fillRect(x + R, y + hh + 4, 1, 1);
    }
    if (f) { c.fillStyle = cols[3]; face(c, R - 5, hh, f); c.fillStyle = lit; face(c, R - 5, hh + 1, f); }
    cache.set(key, s);
    return s;
  }
  function drawPumpkin(c, p) {
    const f = p.lit ? (!h.still && Math.sin(t * 9 + p.x) * Math.sin(t * 3.7 + p.r) > 0.35 ? "#ffe39a" : "#f7c64f") : "", R = Math.round(p.r / A.px), k = ((Math.round((p.a / TAU) * 16) % 16) + 16) % 16;
    let s = pumpkinSprite(R, p.hue, p.face, f);
    if (k) { const key = [R, p.hue, p.face ? p.face.e + "-" + p.face.m : "", f, "t", k].join(); if (!cache.has(key)) cache.set(key, pxTurn(s, (k / 16) * TAU)); s = cache.get(key); }
    if (p.lit && !k) { c.fillStyle = "#c98f2c"; const g = cy(ground(p.x)); for (let i = -R - 3; i <= R + 3; i++) if ((i + g) % 2) c.fillRect(cx(p.x) + i, g + 1 + (Math.abs(i) < R ? 1 : 0), 1, 1); } // lumière au sol
    const drop = p.sq > 0.4 ? 1 : 0;
    c.drawImage(s, cx(p.x) - Math.floor(s.width / 2), cy(p.y) - Math.floor(s.height / 2) - (k ? 0 : 2) + drop, s.width, s.height - drop);
  }
  function drawGhost(c, g) {
    const m = h.mouse, s = sprites.ghosts[h.still ? 0 : Math.floor(t * 4 + g.ph) % 2], x = cx(g.x) - 6, y = cy(g.y) - 8, big = g.shy || g.pop;
    c.globalAlpha = Math.max(0, g.pop ? 1 - g.pop : g.up);
    if (g.pop) { const k = 1 + Math.round(g.pop * 3); for (let j = 0; j < s.height; j++) c.drawImage(s, 0, j, s.width, 1, x + Math.round(Math.sin(j + g.pop * 9) * k), y - Math.round(g.pop * 8) + j, s.width, 1); }
    else c.drawImage(s, x, y);
    const lx = m.in ? Math.sign(Math.round((m.x - g.x) / 60)) : 0, ly = m.in ? Math.sign(Math.round((m.y - g.y) / 60)) : 0, up = g.pop ? Math.round(g.pop * 8) : 0;
    c.fillStyle = PX_PAL.K; c.fillRect(x + 3 + lx, y + 4 + ly - up, 2, big ? 4 : 3); c.fillRect(x + 8 + lx, y + 4 + ly - up, 2, big ? 4 : 3); c.fillRect(x + 5 + lx, y + 9 + ly - up, 3, big ? 3 : 1);
    c.fillStyle = "#e7a7b0"; c.fillRect(x + 1 + lx, y + 8 + ly - up, 2, 1); c.fillRect(x + 10 + lx, y + 8 + ly - up, 2, 1);
    c.globalAlpha = 1;
  }
  function drawBat(c, b) { if (b.wait > 0) return; const s = sprites.bats[b.s > 0.95 ? 0 : 1][h.still ? 1 : [0, 1, 2, 1][Math.floor(Math.abs(b.ph) * 0.9) % 4]]; c.drawImage(s, cx(b.x) - Math.floor(s.width / 2), cy(b.y) - 2); }
  function drawCandy(c, k) { const x = cx(k.x), y = cy(k.y) - 1; c.fillStyle = k.c; if (k.rest || Math.sin(k.a) > -0.3) { c.fillRect(x - 1, y - 1, 3, 3); c.fillRect(x - 3, y - 1, 1, 3); c.fillRect(x + 3, y - 1, 1, 3); c.fillRect(x - 2, y, 5, 1); } else { c.fillRect(x - 1, y - 1, 3, 3); c.fillRect(x - 1, y - 3, 3, 1); c.fillRect(x - 1, y + 3, 3, 1); c.fillRect(x, y - 2, 1, 5); } c.fillStyle = "#ffffff"; c.fillRect(x - 1, y - 1, 1, 1); if (k.k) c.fillRect(x + 1, y + 1, 1, 1); }
  function drawMoon(c) {
    const x = cx(moon.x), y = cy(moon.y), r = Math.round(moon.r / A.px);
    c.fillStyle = P.moon[1]; pxDisc(c, x, y, r); c.fillStyle = P.moon[0]; pxDisc(c, x - 1, y - 1, r - 1);
    if (awake < 0.5) { c.fillStyle = P.moon[1]; for (const [a, b, q] of [[-0.4, -0.3, 0.2], [0.35, 0.2, 0.27], [-0.2, 0.5, 0.14], [0.4, -0.5, 0.1]]) pxDisc(c, x + a * r, y + b * r, Math.max(1, q * r)); }
    else { c.fillStyle = "#6b3a1c"; const k = r > 13 ? 2 : 1; face(c, x - 5 * k - (k > 1 ? 1 : 0), y - 4 * k, { e: 2, m: 1 }, k); }
  }
  function draw() {
    const c = A.clear();
    c.drawImage(layer, 0, 0);
    drawMoon(c);
    // yeux dans le noir
    c.fillStyle = "#f2c14e";
    for (const e of eyes) { const k = h.still ? 1 : (t + e.ph) % 9; if (!h.still && (k > 5 || Math.abs(k - 2.5) < 0.1)) continue; const x = cx(e.x), y = cy(h.h - 74 * house.u - 8 * Math.sin(e.x)); c.fillRect(x - 2, y, 2, 1); c.fillRect(x + 1, y, 2, 1); }
    for (const b of bats) drawBat(c, b);
    for (const g of ghosts) if (!g.pop) drawGhost(c, g);
    for (const q of graves) { const s = sprites.graves[q.k]; c.drawImage(s, cx(q.x) - 5, cy(q.y) - s.height); }
    c.drawImage(layer.sol, 0, 0);
    for (const l of leaves) { c.fillStyle = l.c; const x = cx(l.x), y = cy(l.y); if (Math.sin(l.a * 2) > 0) c.fillRect(x, y, 2, 1); else c.fillRect(x, y, 1, 2); }
    // araignée
    c.fillStyle = P.thread; c.fillRect(cx(spider.x), 0, 1, Math.max(0, cy(spider.y)));
    c.drawImage(sprites.spider[h.still ? 0 : Math.floor(t * 3) % 2], cx(spider.x) - 4, cy(spider.y));
    for (const p of pumpkins) if (!(held && held.p === p)) drawPumpkin(c, p);
    for (const k of candies) drawCandy(c, k);
    // brume : traits d'une case qui glissent
    c.fillStyle = P.fog;
    for (let i = 0; i < 16; i++) { const len = 14 + Math.floor(szNoise(i) * 34), span = W + len, x = Math.floor((szNoise(i + 30) * span + (h.still ? 0 : t * (1.5 + (i % 4)))) % span) - len, y = H - 5 - Math.floor(szNoise(i + 60) * 15); for (let k = 0; k < len; k++) if ((k > 5 && k < len - 5) || k % 2) if ((x + k + y) % 2) c.fillRect(x + k, y, 1, 1); }
  }
  function back(ctx) { draw(); A.blit(ctx); }
  function front(ctx) {
    const c = F.clear();
    if (held) drawPumpkin(c, held.p);
    for (const p of pumpkins) if (!(held && held.p === p) && Math.hypot(p.vx, p.vy) > 300) drawPumpkin(c, p); // lancée : passe devant les boutons
    for (const g of ghosts) if (g.pop) drawGhost(c, g);
    for (const b of bits) { c.fillStyle = b.c; const n = b.r > 2.6 ? 2 : 1; c.fillRect(cx(b.x), cy(b.y), n, n); }
    for (const w of words) {
      const L = [...w.text].length * 4 - 1, x = cx(w.x) - Math.floor(L / 2), y = cy(w.y);
      c.fillStyle = PX_PAL.W; c.fillRect(x - 2, y - 2, L + 4, 9); c.fillRect(cx(w.x) - 1, y + 7, 3, 1); c.fillRect(cx(w.x), y + 8, 1, 1);
      c.fillStyle = PX_PAL.K; [...w.text].forEach((ch, k) => (HALLO_LETTRES[ch] || []).forEach((r, j) => [...r].forEach((q, i) => { if (q === "#") c.fillRect(x + k * 4 + i, y + j, 1, 1); })));
    }
    F.blit(ctx);
  }
  return {
    resize, step, back, front, busy, down, move, up,
    over: (x, y) => { const o = hit(x, y); return !o ? null : o.pumpkin ? "grab" : "hand"; },
    state: { pumpkins, ghosts, candies, bats, spook, get awake() { return awake; }, get party() { return party; }, get moon() { return moon; } },
  };
}
