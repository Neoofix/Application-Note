/* ================== Décor d'Halloween (saison.js) ==================
   Un atelier de nuit, calme : rien ne bouge tout seul. Des objets avec leur poids, leur frottement et leurs
   chocs (physique.js) à empiler, lancer, pendre à une corde ; des citrouilles à sculpter case par case au
   couteau (`mask`), éclairées de l'intérieur. Un morceau entièrement découpé tombe, comme en vrai.
   Repère du monde : unités du moteur (4 par case), origine au milieu du bas de la fenêtre. Scène gardée
   dans `h.data.scene`. Aucune image n'est calculée quand tout est immobile (`calm`). */
const HALLO_YEUX = [["..#.....#..", ".###...###.", ".###...###."], [".##.....##.", ".##.....##.", ".##.....##."], ["#.........#", "###.....###", ".##.....##."], [".##.....##.", "#..#...#..#", "..........."], ["..#.....#..", ".#.#...#.#.", "..#.....#.."]];
const HALLO_BOUCHES = [["#.........#", "##.##.##.##", ".#########.", "...##.##..."], ["...........", "#.#.#.#.#.#", "###########", ".#.#.#.#.#."], ["....###....", "...#####...", "...#####...", "....###...."], ["#.........#", "###########", ".#########.", "...#####..."], ["...........", "..#######..", ".##.....##.", "..........."]];
const HALLO_FANTOME = ["....WWWWW....", "..WWWWWWWWW..", ".WWWWWWWWWWw.", ".WWWWWWWWWWw.", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWWw", "WWWWWWWWWWWww", "WWWWWWWWWWWww"];
/** Objets : nom, dessin, réglages du moteur, forme physique si elle n'est pas celle du dessin. */
const HALLO_OBJ = {
  citrouille: ["Citrouille à sculpter", null, { density: 0.0014, friction: 0.7, restitution: 0.12 }],
  paille: ["Botte de paille", ["yYYYbYYYYYYYYYYbYYYy", "YYyYbYYyYYYyYYYbYyYY", "YYYYbYYYYYYYYyYbYYYY", "yYYYbYyYYYYYYYYbYYYy", "YYYYbYYYYyYYYYYbyYYY", "YyYYbYYYYYYYyYYbYYYY", "YYYYbyYYYYYYYYYbYYyY", "YYYYbYYYyYYYYYYbYYYY", "yYYYbYYYYYYYYyYbYYYy", "YYyYbYYYYYyYYYYbYYYY", "yyyybyyyyyyyyyybyyyy"], { density: 0.0006, friction: 0.9, restitution: 0.05 }],
  caisse: ["Caisse", ["bbbbbbbbbbbbb", "bBBBBBBBBBBBb", "bBbbbbbbbbbBb", "bBbBbBBBBBbBb", "bBbBBbBBBBbBb", "bBbBBBbBBBbBb", "bBbbbbbbbbbBb", "bBbBBBBBbBbBb", "bBbBBBBBBbbBb", "bBbBBBBBBBbBb", "bBbbbbbbbbbBb", "bBBBBBBBBBBBb", "bbbbbbbbbbbbb"], { density: 0.0009, friction: 0.7, restitution: 0.08 }],
  planche: ["Planche", ["BBBBBBBBbBBBBBBBBBBBBbBBBBBBBB", "BbBBBbbBBBBBBBbbbBBBBBBBBbbBbB", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"], { density: 0.0012, friction: 0.75, restitution: 0.05 }],
  tombe: ["Pierre tombale", ["...EEEEE...", ".EEEEEEEEe.", "EEEEEEEEEee", "EEEEeEEEEee", "EEEeeeEEEee", "EEEEeEEEEee", "EEEEeEEEEee", "EEEEEEEEEee", "EEeEeeEeEee", "EEEEEEEEEee", "EEEeEeeEEee", "EEEEEEEEEee", "EEEEEEEEEee", "eeeeeeeeeee"], { density: 0.003, friction: 0.8, restitution: 0.02 }],
  crane: ["Crâne", ["..WWWWW..", ".WWWWWWw.", "WWWWWWWww", "WKKWWKKww", "WKKWWKKww", "WWWWKWWww", ".WWWWWww.", "..WKWKw..", "..WWWWw.."], { density: 0.0015, friction: 0.5, restitution: 0.3 }],
  os: ["Os", [".WW.......WW.", "WWWWWWWWWWWWw", ".WWWWWWWWWWw.", "WWwwwwwwwwWWw", ".ww.......ww."], { density: 0.0015, friction: 0.6, restitution: 0.25 }],
  chaudron: ["Chaudron", ["HHHHHHHHHHHHHHHHH", ".PPPPPPPPPPPPPPp.", "..HPPPPPPPPPPPp..", ".HPPPPPPPPPPPPpp.", "HPPPPPPPPPPPPPPpp", "HPHPPPPPPPPPPPPpp", "HPHPPPPPPPPPPPPpp", "HPPPPPPPPPPPPPPpp", "HPPPPPPPPPPPPPPpp", ".PPPPPPPPPPPPPpp.", ".PPPPPPPPPPPPPpp.", "..ppPPPPPPPPppp..", "...pp.pppppp.pp..", "..pp.........pp.."], { density: 0.003, friction: 0.7, restitution: 0.05 },
    ["##.............##", ".##...........##.", ".##...........##.", ".##...........##.", "###...........###", "###...........###", "###...........###", "###...........###", "####.........####", ".###############.", ".###############.", "..#############..", "..#############..", "..#############.."]],
  bougie: ["Bougie", ["..Y..", ".YWY.", ".YWY.", "..K..", ".WWw.", ".WWw.", ".WWw.", "WWWWw", "WWWWw", "wwwww"], { density: 0.0014, friction: 0.8, restitution: 0.02 }],
  chapeau: ["Chapeau de sorcière", ["..........PP.....", ".........PPPp....", "........PPPp.....", ".......PPPPp.....", ".......PPPPPp....", "......PPPPPPp....", "......OOYYOOo....", ".....OOOYYOOOo...", "..PPPPPPPPPPPPp..", "PPPPPPPPPPPPPPPPp", "..ppppppppppppp.."], { density: 0.0005, friction: 0.8, restitution: 0.02 }],
  fantome: ["Fantôme (il flotte)", null, { density: 0.0004, friction: 0.2, restitution: 0.4, frictionAir: 0.045 }],
  bonbon: ["Bonbons (garde appuyé)", ["A.AAA.A", "AAWAAAA", "A.AAA.A"], { density: 0.001, friction: 0.35, restitution: 0.25 }],
};
const HALLO_SUCRE = ["#d9484c", "#5b93d6", "#59a86a", "#f2c14e", "#e58fb0"];
const HALLO_COUTEAU = [".......hw", "......hWw", ".....hWw.", "....hWw..", "...hWw...", "..bWw....", ".bBb.....", "bBb......", "bb......."];
const HALLO_CORDE = ["..BBBBB..", ".Bb...bB.", "Bb.BBB.bB", "B.Bb.bB.B", "B.B...B.B", "Bb.BBBbBB", ".Bb..bB..", "..BBBB...", ".....bBBB"];
const HALLO_GOMME = ["RR.....RR", "RRR...RRR", ".RRR.RRR.", "..RRRRR..", "...RRR...", "..RRRRR..", ".RRR.RRR.", "RRR...RRR", "RR.....RR"];

function halloweenScene(h) {
  const { Body, Sleeping, Constraint, Query } = Matter;
  const TAU = Math.PI * 2, R = h.rnd, pick = (a) => a[Math.floor(Math.random() * a.length)], SOL = 14, MAX = 60, MAXB = 90;
  const phy = phyWorld(), A = pxScreen(), F = pxScreen(), items = [], ropes = [], bits = [], undo = [], walls = {};
  let W = 0, H = 0, t = 0, P = null, layer = null, moon = null, wokenMoon = false, bar = null, held = null, saveAt = 0, rects = "", ready = false, broken = [];
  let tool = "main", taille = 13, lame = 0, tilt = 0, sprites = {}, uid = 0;

  /* ---------- repères ---------- */
  const toWorld = (x, y) => [((x - h.w / 2) / A.px) * PHY, ((y - h.h) / A.px) * PHY];
  const toCell = (x, y) => [x / PHY + h.w / 2 / A.px, y / PHY + H];
  const floorY = -SOL * PHY;

  /* ---------- citrouilles ---------- */
  const haut = (r) => Math.round(r * 0.82);
  const inside = (r, x, y, k = 1) => (x / (r + 0.4)) ** 2 + (y / (haut(r) + 0.4)) ** 2 <= k;
  const at = (o, x, y) => (y + haut(o.r)) * (o.r * 2 + 1) + x + o.r;
  const lit = (o) => o.k === "citrouille" && o.cut >= 3;
  /** Citrouille : côtes, ombre et découpes éclairées, case par case. */
  function pumpkinSprite(r, hue, o) {
    const hh = haut(r), s = pxCanvas(r * 2 + 1, hh * 2 + 5), c = s.getContext("2d"), cols = [["#f0a04b", "#e07f2c", "#bd5f1f", "#8c4216"], ["#eeac58", "#db8a33", "#b66a24", "#874b19"], ["#e8913f", "#cf6f26", "#a9521b", "#7b3a13"]][hue];
    c.fillStyle = "#5e7a3a"; c.fillRect(r, 0, 2, 4); c.fillRect(r + 1, 0, 3, 1); c.fillStyle = "#43592a"; c.fillRect(r + 1, 1, 1, 4);
    const hole = (x, y) => o && inside(r, x, y) && o.mask[at(o, x, y)], glow = o && lit(o);
    for (let y = -hh; y <= hh; y++) for (let x = -r; x <= r; x++) {
      if (!inside(r, x, y)) continue;
      const nx = x / (r + 0.4), ny = y / (hh + 0.4), d = nx * nx + ny * ny, rib = Math.abs(nx) / Math.sqrt(Math.max(0.12, 1 - ny * ny)), line = [0.3, 0.68].some((q) => Math.abs(rib - q) < 0.55 / r);
      const v = 0.95 + (nx * 0.6 + ny * 0.8) * 1.3 + pxB(x + 64, y + 64) * 0.7;
      // découpe : la chair se voit en haut (épaisseur), la bougie derrière
      c.fillStyle = hole(x, y) ? (!hole(x, y - 1) ? cols[3] : glow ? (hole(x, y - 2) ? "#ffe08a" : "#f2b93f") : "#5a2c10") : cols[d > 0.88 && nx + ny > 0 ? 3 : line ? 2 : v < 0.8 ? 0 : v < 2 ? 1 : 2];
      c.fillRect(x + r, y + hh + 4, 1, 1);
    }
    return s;
  }
  function pumpkinCells(r) { const out = [], hh = haut(r); for (let y = -hh; y <= hh; y++) for (let x = -r; x <= r; x++) if (inside(r, x, y)) out.push([x + r, y + hh + 4]); return out; }
  /** Case de la citrouille sous un point du monde. */
  function cellOf(o, wx, wy) { const [x, y] = phyRot(wx - o.b.position.x, wy - o.b.position.y, -o.b.angle); return [Math.floor(x / PHY + o.c[0]) - o.r, Math.floor(y / PHY + o.c[1]) - haut(o.r) - 4]; }
  const chip = (o, x, y, n = 1) => { const [a, b] = phyRot((x + o.r + 0.5 - o.c[0]) * PHY, (y + haut(o.r) + 4.5 - o.c[1]) * PHY, o.b.angle); for (let i = 0; i < n; i++) bits.push({ x: (o.b.position.x + a) / PHY, y: (o.b.position.y + b) / PHY, vx: R(-22, 22), vy: R(-50, -8), c: pick(["#e07f2c", "#f0a04b", "#bd5f1f"]), life: 1.6 }); };
  function carve(o, x, y, back) {
    const n = lame;
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      if (n && i * i + j * j > n * n + 0.5) continue;
      const a = x + i, b = y + j;
      if (!inside(o.r, a, b, 0.86)) continue; // le bord reste entier
      const k = at(o, a, b);
      if (!!o.mask[k] === !back) continue;
      o.mask[k] = back ? 0 : 1; o.cut += back ? -1 : 1;
      if (!back && Math.random() < 0.35) chip(o, a, b);
    }
    o.turn = null;
  }
  /** Chair qui ne tient plus au reste : elle tombe (on peut donc découper en suivant un contour). */
  function dropIslands(o) {
    const hh = haut(o.r), seen = new Uint8Array(o.mask.length), stack = [[0, -hh]];
    while (stack.length) { const [x, y] = stack.pop(); if (!inside(o.r, x, y)) continue; const k = at(o, x, y); if (seen[k] || o.mask[k]) continue; seen[k] = 1; stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]); }
    for (let y = -hh; y <= hh; y++) for (let x = -o.r; x <= o.r; x++) if (inside(o.r, x, y)) { const k = at(o, x, y); if (!seen[k] && !o.mask[k]) { o.mask[k] = 1; o.cut++; chip(o, x, y); } }
    o.turn = null;
  }
  function face(o, e = Math.floor(R(0, 5)), m = Math.floor(R(0, 5))) {
    const rows = [...HALLO_YEUX[e], "...........", ...HALLO_BOUCHES[m]], q = (o.r * 1.42) / 11, hh = haut(o.r);
    o.mask.fill(0); o.cut = 0;
    for (let y = -hh; y <= hh; y++) for (let x = -o.r; x <= o.r; x++) if (inside(o.r, x, y, 0.86) && rows[Math.floor((y - 0.5) / q + 4.4)]?.[Math.floor((x + 0.5) / q + 5.5)] === "#") { o.mask[at(o, x, y)] = 1; o.cut++; }
    dropIslands(o);
  }
  const maskText = (o) => { const n = Math.ceil(o.mask.length / 8); let s = ""; for (let i = 0; i < n; i++) { let v = 0; for (let j = 0; j < 8; j++) v = v * 2 + (o.mask[i * 8 + j] ? 1 : 0); s += String.fromCharCode(v); } return btoa(s); };
  function readMask(o, text) { try { const s = atob(text); for (let i = 0; i < o.mask.length; i++) { const x = (i % (o.r * 2 + 1)) - o.r, y = Math.floor(i / (o.r * 2 + 1)) - haut(o.r); if ((s.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1 && inside(o.r, x, y, 0.86)) { o.mask[i] = 1; o.cut++; } } } catch { /* sculpture illisible : citrouille entière */ } }

  /* ---------- objets ---------- */
  const shapes = {};
  function shape(k, r) {
    if (k === "citrouille") return pumpkinCells(r);
    return (shapes[k] ||= HALLO_OBJ[k][3] ? HALLO_OBJ[k][3].flatMap((q, y) => [...q].flatMap((ch, x) => (ch === "#" ? [[x, y]] : []))) : phyCells(sprites[k]));
  }
  /** Ajoute un objet, centre du dessin en (x, y). `v` : rayon d'une citrouille, couleur d'un bonbon. */
  function add(k, x, y, a = 0, v = 0) {
    const same = items.filter((o) => (o.k === "bonbon") === (k === "bonbon"));
    if (same.length >= (k === "bonbon" ? MAXB : MAX)) { if (k !== "bonbon") { toast(`${MAX} objets au plus : enlève-en avec un clic droit.`, "info"); return null; } drop(same[0]); }
    const o = { k, id: ++uid, r: k === "citrouille" ? v : 0, v, cut: 0 };
    if (o.r) { o.mask = new Uint8Array((o.r * 2 + 1) * (haut(o.r) * 2 + 1)); o.hue = o.id % 3; }
    const s = look(o), b = phyBody(shape(k, o.r), { ...HALLO_OBJ[k][2], frictionStatic: 0.9 }, !!HALLO_OBJ[k][3]);
    o.c = [b.position.x / PHY, b.position.y / PHY]; o.off = [s.width / 2 - o.c[0], s.height / 2 - o.c[1]];
    o.b = b; b.o = o;
    const [dx, dy] = phyRot(o.off[0] * PHY, o.off[1] * PHY, a);
    Body.setPosition(b, { x: x - dx, y: y - dy }); Body.setAngle(b, a);
    items.push(o); phy.add(b);
    return o;
  }
  function drop(o) {
    const i = items.indexOf(o);
    if (i < 0) return;
    items.splice(i, 1); phy.remove(o.b);
    for (const r of [...ropes]) if (r.bodyA === o.b || r.bodyB === o.b) cutRope(r);
    phy.wake();
  }
  const cutRope = (r) => { ropes.splice(ropes.indexOf(r), 1); phy.remove(r); };
  /** Dessin droit d'un objet. */
  function look(o) {
    if (o.k === "bonbon") return sprites.bonbons[o.v % HALLO_SUCRE.length];
    if (o.k !== "citrouille") return sprites[o.k];
    return o.turn?.get(0) || pumpkinSprite(o.r, o.hue || 0, o);
  }
  const TOURS = 64;
  function turned(o) {
    const k = ((Math.round((o.b.angle / TAU) * TOURS) % TOURS) + TOURS) % TOURS;
    const m = o.k === "citrouille" ? (o.turn ||= new Map()) : (sprites.turn[o.k === "bonbon" ? "b" + (o.v % HALLO_SUCRE.length) : o.k] ||= new Map());
    if (!m.has(k)) m.set(k, k ? pxTurn(m.get(0) || look(o), (k / TOURS) * TAU) : look(o));
    if (k && !m.has(0)) m.set(0, look(o));
    return m.get(k);
  }
  /** Corde : ne pousse pas, elle retient seulement quand elle est tendue. Un bout sans objet = clou dans le décor. */
  function addRope(a, pa, b, pb, length) {
    if (ropes.length >= 40) return;
    if (!a) { [a, b] = [b, a]; [pa, pb] = [pb, pa]; }
    const r = Constraint.create({ bodyA: a.b, pointA: { x: pa[0], y: pa[1] }, bodyB: b?.b || null, pointB: { x: pb[0], y: pb[1] }, length: Math.max(4, length), stiffness: 0.6, damping: 0.08 });
    ropes.push(r); phy.add(r);
  }
  const ends = (r) => [Constraint.pointAWorld(r), Constraint.pointBWorld(r)];

  /* ---------- garder, annuler ---------- */
  function snap() {
    const n = (v) => Math.round(v * 100) / 100;
    return {
      o: items.map((o) => { const [dx, dy] = phyRot(o.off[0] * PHY, o.off[1] * PHY, o.b.angle); return [o.k, n(o.b.position.x + dx), n(o.b.position.y + dy), Math.round(phyAngle(o.b.angle) * 1e4) / 1e4, o.v, o.b.isSleeping ? 1 : 0, o.hue || 0, ...(o.cut ? [maskText(o)] : [])]; }),
      c: ropes.map((r) => { const la = phyRot(r.pointA.x, r.pointA.y, -r.bodyA.angle), lb = r.bodyB ? phyRot(r.pointB.x, r.pointB.y, -r.bodyB.angle) : [r.pointB.x, r.pointB.y]; return [items.indexOf(r.bodyA.o), n(la[0]), n(la[1]), r.bodyB ? items.indexOf(r.bodyB.o) : -1, n(lb[0]), n(lb[1]), n(r.length)]; }),
    };
  }
  function restore(s) {
    if (!s || !Array.isArray(s.o)) return false;
    for (const r of [...ropes]) cutRope(r);
    for (const o of items.splice(0)) phy.remove(o.b);
    const num = (...v) => v.every(Number.isFinite), list = [];
    for (const q of s.o.slice(0, MAX + MAXB)) {
      if (!Array.isArray(q) || !Object.hasOwn(HALLO_OBJ, q[0]) || !num(q[1], q[2], q[3])) { list.push(null); continue; }
      const o = add(q[0], q[1], q[2], q[3], q[0] === "citrouille" ? Math.max(7, Math.min(20, q[4] | 0)) : Math.abs(q[4] | 0));
      list.push(o);
      if (!o) continue;
      if (o.r) { o.hue = Math.abs(q[6] | 0) % 3; if (typeof q[7] === "string") readMask(o, q[7]); o.turn = null; }
      if (q[5]) Sleeping.set(o.b, true);
    }
    for (const q of Array.isArray(s.c) ? s.c : []) {
      if (!Array.isArray(q) || !num(...q)) continue;
      const a = list[q[0]], b = q[3] < 0 ? null : list[q[3]];
      if (a && b !== undefined && (b || q[3] < 0)) addRope(a, phyRot(q[1], q[2], a.b.angle), b, b ? phyRot(q[4], q[5], b.b.angle) : [q[4], q[5]], q[6]);
    }
    return true;
  }
  function remember() { undo.push(JSON.stringify(snap())); if (undo.length > 15) undo.shift(); paintBar(); }
  const keep = () => { saveAt = t + 0.8; };
  function store() { saveAt = 0; h.data.scene = snap(); delete h.data.candy; h.save(); }
  /** Scène de départ : deux petits tas posés de chaque côté, le milieu libre. */
  function starter() {
    for (const r of [...ropes]) cutRope(r);
    for (const o of items.splice(0)) phy.remove(o.b);
    const L = -Math.min(W * 0.3, 90) * PHY, D = Math.min(W * 0.3, 95) * PHY, y = (hh, on = 0) => floorY - (hh / 2 + on) * PHY;
    add("paille", L, y(11)); add("caisse", L + 21 * PHY, y(13));
    const a = add("citrouille", L, y(haut(13) * 2 + 5, 11) , 0, 13); face(a, 0, 0);
    add("chapeau", L + PHY, y(11, 11 + haut(13) * 2 + 1));
    add("citrouille", L + 21 * PHY, y(haut(8) * 2 + 5, 13), 0, 8);
    add("chaudron", D, y(14)); for (let i = 0; i < 7; i++) add("bonbon", D + ((i % 3) - 1) * 4 * PHY, y(3, 8 + i * 3), 0, i);
    add("citrouille", D - 28 * PHY, y(haut(15) * 2 + 5), 0, 15); add("crane", D + 18 * PHY, y(9)); add("bougie", D + 27 * PHY, y(10));
  }

  /* ---------- taille et thème ---------- */
  function resize() {
    A.fit(h); F.fit(h); W = A.W; H = A.H;
    P = h.dark
      ? { sky: [null, "#17222b", "#1f3034", "#2d423c"], far: "#25383a", mid: "#1c2b2e", wood: "#0f181b", ground: ["#4c5a35", "#36442b", "#2a3624"], bat: "#7d8f94", moon: ["#f2e3b3", "#d3bd84"], thread: "#5d6b70", star: "#aeb9b4", rope: ["#b58a5a", "#7d5b3a"], glow: "#c98f2c" }
      : { sky: [null, "#f3e3bd", "#ecc98f", "#dfa566"], far: "#b98f63", mid: "#8f6f52", wood: "#43362f", ground: ["#8d8a4a", "#6d6b3b", "#55542f"], bat: "#4b3d38", moon: ["#fff3cc", "#eac67c"], thread: "#9a8a72", star: null, rope: ["#8a6238", "#5f4029"], glow: "#f2c14e" };
    sprites = { turn: {}, bonbons: HALLO_SUCRE.map((c) => pxSprite(HALLO_OBJ.bonbon[1], { A: c })) };
    for (const [k, [, rows]] of Object.entries(HALLO_OBJ)) if (rows) sprites[k] = pxSprite(rows, k === "tombe" && !h.dark ? { E: "#b3ac9b", e: "#8b8474" } : { A: HALLO_SUCRE[0] });
    sprites.fantome = pxSprite([...HALLO_FANTOME, "WW.WWW.WWW.ww", "W...W...W...w"]);
    { const c = sprites.fantome.getContext("2d"); c.fillStyle = PX_PAL.K; c.fillRect(3, 4, 2, 3); c.fillRect(8, 4, 2, 3); c.fillRect(5, 9, 3, 2); c.fillStyle = "#e7a7b0"; c.fillRect(1, 8, 2, 1); c.fillRect(10, 8, 2, 1); }
    sprites.citrouille = pumpkinSprite(9, 0, null);
    for (const o of items) o.turn = null;
    const r = Math.max(9, Math.min(15, Math.round(H * 0.08)));
    moon = { x: Math.round(W * 0.8), y: Math.max(r + 7, Math.round(H * 0.2)), r };
    // sol et bords de la fenêtre
    const half = (h.w / 2 / A.px) * PHY;
    if (!walls.sol) {
      const opt = { isStatic: true, friction: 0.9, restitution: 0.05 };
      walls.sol = Matter.Bodies.rectangle(0, floorY + 200, 20000, 400, opt); walls.g = Matter.Bodies.rectangle(0, -4000, 400, 12000, opt); walls.d = Matter.Bodies.rectangle(0, -4000, 400, 12000, opt);
      phy.add([walls.sol, walls.g, walls.d]);
    }
    if (walls.half !== half) {
      walls.half = half;
      Body.setPosition(walls.g, { x: -half - 200, y: -4000 }); Body.setPosition(walls.d, { x: half + 200, y: -4000 });
      for (const o of items) { const e = (o.b.bounds.max.x - o.b.bounds.min.x) / 2, x = Math.max(-half + e, Math.min(half - e, o.b.position.x)); if (x !== o.b.position.x) { Body.setPosition(o.b, { x, y: o.b.position.y }); } }
      phy.wake();
    }
    if (!ready) { ready = true; if (!restore(h.data.scene)) starter(); }
    measure();
    landscape(); paintBar(); tell();
  }
  /** Les boutons et le logo sont de vrais obstacles : on peut poser des choses dessus. */
  function measure() {
    const key = [...h.buttons, h.logo].map((b) => [b.x, b.y, b.w, b.h].map(Math.round)).join() + A.px + h.w + "x" + h.h;
    if (key === rects) return;
    rects = key;
    for (const b of walls.page || []) phy.remove(b);
    const u = PHY / A.px, opt = { isStatic: true, friction: 0.7, restitution: 0.1 };
    walls.page = h.buttons.map((b) => { const [x, y] = toWorld(b.x + b.w / 2, b.y + b.h / 2); return Matter.Bodies.rectangle(x, y, b.w * u, b.h * u, opt); });
    const [x, y] = toWorld(h.logo.x + h.logo.w / 2, h.logo.y + h.logo.h / 2);
    walls.logo = Matter.Bodies.rectangle(x, y, h.logo.w * u, h.logo.h * u, { ...opt, chamfer: { radius: h.logo.w * u * 0.22 } });
    walls.page.push(walls.logo);
    phy.add(walls.page);
    phy.wake();
  }
  function landscape() {
    layer = pxCanvas(W, H);
    const c = layer.getContext("2d"), u = Math.min(1, H / 170), sol = H - SOL;
    pxSky(c, W, H * 0.26, H, P.sky);
    if (P.star) { c.fillStyle = P.star; for (let i = 0; i < W / 5; i++) c.fillRect(Math.floor(szNoise(i) * W), 4 + Math.floor(szNoise(i + 99) * H * 0.5), 1, 1); }
    // toile d'araignée dans le coin
    c.fillStyle = P.thread;
    const L = Math.min(26, Math.round(W * 0.12)), spot = (i, d) => [Math.round(Math.cos((i / 4) * 1.571) * d), Math.round(Math.sin((i / 4) * 1.571) * d)];
    for (let i = 0; i < 5; i++) pxLine(c, 0, 0, ...spot(i, L));
    for (const d of [0.3, 0.55, 0.8]) for (let i = 0; i < 4; i++) { const [a, b] = spot(i, L * d), [e, f] = spot(i + 1, L * d), [m, n] = spot(i + 0.5, L * d * 0.86); pxLine(c, a, b, m, n); pxLine(c, m, n, e, f); }
    pxHill(c, W, H, (x) => H - 26 * u - 6 * u * Math.sin(x * 0.02 + 1.1) - 2 * Math.sin(x * 0.06), P.far);
    // manoir sur sa colline
    const x = Math.round(W * 0.15), y = Math.round(H - 26 * u), box = (a, b, w, hh) => c.fillRect(x + a, y + b, w, hh);
    pxHill(c, W, H, (i) => { const d = Math.abs(i - x) / 46; return d < 1 ? y + 12 * u * d * d : H; }, P.mid);
    c.fillStyle = P.wood;
    box(-11, -15, 19, 16); pxTri(c, x - 2, y - 25, 13, 11); box(6, -25, 8, 26); pxTri(c, x + 9, y - 37, 6, 13); box(9, -41, 1, 5); box(-16, -10, 6, 11); pxTri(c, x - 13, y - 17, 5, 8); box(-8, -28, 3, 9);
    c.fillStyle = "#f2c14e"; for (const [a, b, w, hh] of [[-8, -11, 3, 4], [-2, -11, 3, 4], [9, -21, 2, 4], [9, -11, 2, 4], [-14, -7, 2, 3], [-3, -19, 2, 2]]) box(a, b, w, hh);
    c.fillStyle = P.wood; box(-7, -11, 1, 4); box(-1, -11, 1, 4);
    c.fillStyle = "#b35a22"; box(2, -5, 3, 6);
    // arbre mort : on peut y pendre des choses avec la corde
    const dead = (px, py, a, len, w, n) => {
      const ex = px + Math.cos(a) * len, ey = py + Math.sin(a) * len; pxLine(c, px, py, ex, ey, w);
      if (n) { dead(ex, ey, a - 0.55, len * 0.72, Math.max(1, w - 1), n - 1); dead(ex, ey, a + 0.45, len * 0.66, Math.max(1, w - 1), n - 1); if (n > 2) dead((px + ex) / 2, (py + ey) / 2, a - 1, len * 0.5, 1, n - 2); }
    };
    c.fillStyle = P.wood; dead(Math.round(W * 0.93), sol + 2, -1.48, Math.max(14, Math.min(28, H * 0.15)), 4, 4);
    // clôture
    for (let i = Math.round(W * 0.28); i < W * 0.8; i++) { c.fillRect(i, sol - 2, 1, 1); c.fillRect(i, sol - 5, 1, 1); if (i % 5 === 0) c.fillRect(i, sol - 8, 1, 9); if (i % 5 === 1 || i % 5 === 4) c.fillRect(i, sol - 6, 1, 1); }
    // sol plat : les piles tiennent
    for (let i = 0; i < W; i++) { for (let j = sol; j < H; j++) { const d = (j - sol) / 6 + pxB(i, j) * 0.7; c.fillStyle = P.ground[d < 0.35 ? 0 : d < 1.5 ? 1 : 2]; c.fillRect(i, j, 1, 1); } c.fillStyle = P.ground[0]; if (i % 7 === 0) c.fillRect(i, sol - 1, 1, 1); }
  }

  /* ---------- outils ---------- */
  const isObj = () => Object.hasOwn(HALLO_OBJ, tool);
  function tell() {
    h.hint(tool === "main" ? "Attrape, empile, lance. Molette pendant que tu tiens un objet : le tourner. Clic droit : l'enlever."
      : tool === "couteau" ? "Dessine sur une citrouille pour la creuser. Fais le tour d'un morceau : il tombe. Molette : taille de la lame. Clic droit : reboucher."
      : tool === "visage" ? "Clique sur une citrouille : elle prend une tête au hasard."
      : tool === "corde" ? "Tire d'un objet à un autre, ou jusqu'au décor pour le pendre. Clic droit sur une corde : la couper."
      : tool === "enlever" ? "Clique sur ce que tu veux enlever."
      : tool === "bonbon" ? "Garde appuyé pour verser des bonbons, par exemple dans le chaudron."
      : tool === "citrouille" ? "Clique pour la poser. Molette : sa taille. Ensuite, prends le couteau pour la sculpter."
      : tool === "fantome" ? "Il ne pèse rien : il reste où tu le laisses, et une corde le retient."
      : `${HALLO_OBJ[tool][0]} : clique pour poser, garde appuyé pour placer. Molette : tourner.`);
  }
  function choose(k) {
    if (k === "annuler") { const u = undo.pop(); if (u) { restore(JSON.parse(u)); keep(); } }
    else if (k === "photo") { draw(true); saisonPhoto(A, "Mon Halloween"); }
    else if (k === "vider") { remember(); starter(); keep(); }
    else { tool = k; tilt = 0; }
    paintBar(); tell(); saisonWake();
  }
  function mount(box) {
    bar = box;
    saisonBar(box, "Outils d'Halloween", [["main", "Main : attraper, empiler, lancer"], ["couteau", "Couteau : sculpter une citrouille"], ["visage", "Tête au hasard"], ["corde", "Corde : attacher, pendre"], ...Object.entries(HALLO_OBJ).map(([k, [l]]) => [k, l]), ["enlever", "Enlever (ou clic droit)"], ["annuler", "Annuler"], ["photo", "Prendre en photo (PNG)"], ["vider", "Remettre la scène du début"]], choose);
  }
  function paintBar() {
    if (!bar || !P) return;
    const mini = () => { const o = { r: 10, hue: 0, cut: 0, mask: new Uint8Array(21 * (haut(10) * 2 + 1)), b: { angle: 0, position: { x: 0, y: 0 } }, c: [0, 0], k: "citrouille" }, n = bits.length; face(o, 0, 0); bits.length = n; return pumpkinSprite(10, 0, o); };
    const own = { couteau: () => pxSprite(HALLO_COUTEAU), visage: mini, corde: () => pxSprite(HALLO_CORDE), enlever: () => pxSprite(HALLO_GOMME) };
    saisonIcons(bar, tool, (k) => (own[k] ? own[k]() : sprites[k]), undo.length);
  }

  /* ---------- souris ---------- */
  function hit(wx, wy) {
    const under = Query.point(phy.bodies.filter((b) => b.o), { x: wx, y: wy });
    if (under.length) return under.reduce((a, b) => (items.indexOf(b.o) > items.indexOf(a.o) ? b : a)).o;
    // creux du chaudron, petits objets : tolérance
    let best = null, d0 = 14;
    for (const o of items) { const b = o.b, small = o.k === "bonbon" || o.k === "os" || o.k === "bougie", d = Math.hypot(b.position.x - wx, b.position.y - wy); if ((small || (o.k === "chaudron" && Matter.Bounds.contains(b.bounds, { x: wx, y: wy }) && (d0 = 99))) && d < d0) { best = o; d0 = d; } }
    return best;
  }
  function ropeAt(wx, wy) {
    return ropes.find((r) => { const [a, b] = ends(r), sag = slack(r, a, b); for (let i = 0; i <= 12; i++) { const k = i / 12; if (Math.hypot(a.x + (b.x - a.x) * k - wx, a.y + (b.y - a.y) * k + 4 * sag * k * (1 - k) - wy) < 12) return true; } return false; });
  }
  const slack = (r, a, b) => { const d = Math.hypot(a.x - b.x, a.y - b.y); return d < r.length ? Math.sqrt(r.length ** 2 - d * d) * 0.45 : 0; };
  const local = (o, wx, wy) => phyRot(wx - o.b.position.x, wy - o.b.position.y, -o.b.angle);
  function take(o, wx, wy) {
    items.splice(items.indexOf(o), 1); items.push(o); // passe devant
    phy.wake();
    const quarter = Math.round(o.b.angle / (TAU / 4)) * (TAU / 4), flat = ["planche", "os", "caisse", "paille"].includes(o.k);
    held = { o, g: local(o, wx, wy), a: flat ? quarter : Math.round(o.b.angle / TAU) * TAU, x: wx, y: wy };
  }
  function down(px, py, button) {
    const [x, y] = toWorld(px, py), o = hit(x, y);
    if (button === 2 && tool === "couteau" && o?.r) { remember(); held = { cut: o, back: true }; move(px, py); return true; }
    if (button === 2 || tool === "enlever") {
      const r = o ? null : ropeAt(x, y);
      if (o || r) { remember(); if (o) { puff(o.b.position.x / PHY, o.b.position.y / PHY, 8, P.thread); drop(o); } else { cutRope(r); phy.wake(); } keep(); }
      return false;
    }
    if (tool === "couteau" || tool === "visage") {
      if (!o?.r) return false;
      remember();
      if (tool === "visage") { face(o); keep(); return false; }
      held = { cut: o }; move(px, py);
      return true;
    }
    if (tool === "corde") { held = { rope: o, p: o ? local(o, x, y) : [x, y], x, y }; return true; }
    if (tool === "bonbon") { remember(); held = { pour: 0, x, y }; return true; }
    if (isObj()) { remember(); const n = add(tool, x, y, tilt, tool === "citrouille" ? taille : 0); if (!n) return false;
      const rest = phy.bodies.filter((b) => b !== n.b); // place occupée : posé juste au-dessus, sans rien bousculer
      for (let i = 0; i < 60 && Query.collides(n.b, rest).length; i++) Body.translate(n.b, { x: 0, y: -PHY });
      take(n, n.b.position.x, n.b.position.y); held.g = [0, 0]; held.a = tilt;
      return true;
    }
    if (!o) { const [cx, cy] = toCell(x, y); if (Math.hypot(cx - moon.x, cy - moon.y) < moon.r) wokenMoon = !wokenMoon; return false; }
    remember();
    take(o, x, y);
    return true;
  }
  function move(px, py) {
    if (!held) return;
    const [x, y] = toWorld(px, py);
    if (held.cut) { const [a, b] = cellOf(held.cut, x, y), [m, n] = held.last || [a, b], k = Math.max(1, Math.abs(a - m), Math.abs(b - n)); for (let i = 0; i <= k; i++) carve(held.cut, Math.round(m + ((a - m) * i) / k), Math.round(n + ((b - n) * i) / k), held.back); held.last = [a, b]; }
    held.x = x; held.y = y;
  }
  function up() {
    if (!held) return;
    if (held.cut && !held.back) dropIslands(held.cut);
    if (held.o) { const [vx, vy] = phySpeed(held.o.b), v = Math.hypot(vx, vy), k = v > 340 ? 340 / v : v < 12 ? 0 : 1; phyPush(held.o.b, vx * k, vy * k); }
    if ("rope" in held) {
      const b = hit(held.x, held.y), a = held.rope;
      if ((a || b) && a !== b) { remember(); const from = a ? phyRot(...held.p, a.b.angle) : held.p, s = a ? [a.b.position.x + from[0], a.b.position.y + from[1]] : from; addRope(a, from, b, b ? [held.x - b.b.position.x, held.y - b.b.position.y] : [held.x, held.y], Math.hypot(held.x - s[0], held.y - s[1])); }
      phy.wake();
    }
    held = null;
    keep();
  }
  function wheel(d) {
    const s = Math.sign(d);
    if (held?.o) held.a += (s * TAU) / 16;
    else if (tool === "couteau") lame = Math.max(0, Math.min(3, lame - s));
    else if (tool === "citrouille") taille = Math.max(7, Math.min(20, taille - s));
    else if (isObj()) tilt += (s * TAU) / 16;
  }

  /* ---------- le temps passe ---------- */
  const puff = (x, y, n, c) => { for (let i = 0; i < n; i++) bits.push({ x: x + R(-3, 3), y, vx: R(-30, 30), vy: R(-34, -4), c, life: R(0.3, 0.7) }); };
  phy.onHit((a, b, v, x, y) => {
    const o = a.o || b.o, wall = a.o ? b : a;
    if (!o) return;
    if (v > 90 && wall === walls.logo) h.knock(Math.sign(o.b.velocity.x) || 1);
    if (v > 130 && wall === walls.sol) puff(x, y, Math.min(8, v / 40), P.ground[0]);
    for (const q of [a.o, b.o]) if (q?.r && v > 290 && !broken.includes(q)) broken.push(q); // lancée trop fort : elle éclate
  });
  /** Avant chaque pas du moteur : ce qu'on tient suit la souris, les fantômes flottent, les cordes se tendent. */
  function forces() {
    for (const o of items) if (o.k === "fantome" && !o.b.isSleeping) o.b.force.y -= o.b.mass * phy.e.gravity.y * phy.e.gravity.scale;
    for (const r of ropes) { const [a, b] = ends(r); r.stiffness = Math.hypot(a.x - b.x, a.y - b.y) > r.length ? 0.6 : 0; }
    if (held?.cut) phyPush(held.cut.b, 0, 0, 0); // la main tient la citrouille qu'on sculpte
    if (!held?.o) return;
    const b = held.o.b, [gx, gy] = phyRot(...held.g, b.angle);
    if (b.isSleeping) Sleeping.set(b, false);
    let vx = (held.x - gx - b.position.x) * 0.4, vy = (held.y - gy - b.position.y) * 0.4;
    const v = Math.hypot(vx, vy), k = v > 34 ? 34 / v : 1;
    Body.setVelocity(b, { x: vx * k, y: vy * k });
    Body.setAngularVelocity(b, phyAngle(held.a - b.angle) * 0.22);
  }
  function step(dt) {
    t += dt;
    measure();
    if (held?.o) phy.wake((b) => Matter.Bounds.overlaps(b.bounds, { min: { x: held.o.b.bounds.min.x - 12, y: held.o.b.bounds.min.y - 12 }, max: { x: held.o.b.bounds.max.x + 12, y: held.o.b.bounds.max.y + 12 } }));
    if (held && "pour" in held && (held.pour -= dt) <= 0) { held.pour = 0.08; const o = add("bonbon", held.x + R(-6, 6), held.y, R(0, TAU), Math.floor(R(0, 5))); phyPush(o.b, R(-6, 6), 10, R(-6, 6)); }
    if (held || phy.awake()) phy.step(dt, forces);
    for (const o of broken.splice(0)) {
      if (held?.o === o || !items.includes(o)) continue;
      const [vx, vy] = phySpeed(o.b), x = o.b.position.x / PHY, y = o.b.position.y / PHY;
      for (let i = 0; i < o.r * 7; i++) bits.push({ x: x + R(-o.r, o.r) * 0.8, y: y + R(-o.r, o.r) * 0.6, vx: vx * 0.3 + R(-90, 90), vy: vy * 0.2 + R(-120, 10), c: pick(["#e07f2c", "#f0a04b", "#bd5f1f", "#f2c14e"]), life: R(1, 2.4), n: 1 + (i % 3 === 0) });
      drop(o); keep();
    }
    const sol = -SOL;
    for (const b of bits) { b.vy += 330 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt; if (b.y > sol) { b.y = sol; b.vy *= -0.25; b.vx *= 0.6; } }
    for (let i = bits.length - 1; i >= 0; i--) if (bits[i].life <= 0) bits.splice(i, 1);
    if (saveAt && t > saveAt && !held) { if (phy.awake() && t < saveAt + 4) return; store(); }
  }
  const busy = () => !!(held || bits.length || saveAt || phy.awake());

  /* ---------- dessin (en cases) ---------- */
  function drawItem(c, o) {
    const s = turned(o), [ox, oy] = phyRot(o.off[0], o.off[1], o.b.angle), [x, y] = toCell(o.b.position.x, o.b.position.y);
    c.drawImage(s, Math.round(x + ox - s.width / 2), Math.round(y + oy - s.height / 2));
  }
  function drawRope(c, a, b, sag) {
    const [x0, y0] = toCell(a.x, a.y), [x1, y1] = toCell(b.x, b.y), n = Math.max(2, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) + sag / PHY));
    for (let i = 0; i <= n; i++) { const k = i / n; c.fillStyle = P.rope[Math.floor(i / 2) % 2]; c.fillRect(Math.floor(x0 + (x1 - x0) * k), Math.floor(y0 + (y1 - y0) * k + (4 * sag * k * (1 - k)) / PHY), 1, 1); }
  }
  function draw(clean) {
    const c = A.clear();
    c.drawImage(layer, 0, 0);
    // lune, et deux chauves-souris immobiles
    const { x, y, r } = moon;
    c.fillStyle = P.moon[1]; pxDisc(c, x, y, r); c.fillStyle = P.moon[0]; pxDisc(c, x - 1, y - 1, r - 1);
    if (!wokenMoon && items.filter(lit).length < 4) { c.fillStyle = P.moon[1]; for (const [a, b, q] of [[-0.4, -0.3, 0.2], [0.35, 0.2, 0.27], [-0.2, 0.5, 0.14], [0.4, -0.5, 0.1]]) pxDisc(c, x + a * r, y + b * r, Math.max(1, q * r)); }
    else { c.fillStyle = "#6b3a1c"; const k = r > 13 ? 2 : 1; [...HALLO_YEUX[2], "...........", ...HALLO_BOUCHES[1]].forEach((q, j) => [...q].forEach((ch, i) => { if (ch === "#") c.fillRect(x - 5 * k - (k > 1 ? 1 : 0) + i * k, y - 4 * k + j * k, k, k); })); }
    c.fillStyle = P.bat; for (const [i, j] of [[-r - 13, r - 3], [-r - 27, 2]]) for (const [a, b, w] of [[-4, 0, 1], [4, 0, 1], [-4, 1, 3], [2, 1, 3], [-2, 2, 5], [0, 3, 1]]) c.fillRect(x + i + a, y + j + b, w, 1);
    // lumière des citrouilles au sol
    c.fillStyle = P.glow;
    for (const o of items) if (lit(o)) { const [ox, oy] = toCell(o.b.position.x, o.b.position.y), g = H - SOL; if (g - oy < o.r * 1.6) for (let j = 0; j < 3; j++) for (let i = -o.r - 3 + j * 2; i <= o.r + 3 - j * 2; i++) if ((Math.round(ox) + i + j) % 2 === 0) c.fillRect(Math.round(ox) + i, g + 1 + j, 1, 1); }
    for (const o of items) if (o.k === "bonbon") drawItem(c, o); // derrière : le chaudron les cache
    for (const r of ropes) { const [a, b] = ends(r); drawRope(c, a, b, slack(r, a, b)); c.fillStyle = PX_PAL.K; if (!r.bodyB) { const [i, j] = toCell(b.x, b.y); c.fillRect(Math.floor(i) - 1, Math.floor(j) - 1, 2, 2); } }
    for (const o of items) if (o.k !== "bonbon" && held?.o !== o) drawItem(c, o);
    if (clean && held?.o) drawItem(c, held.o);
  }
  function back(ctx) { draw(false); A.blit(ctx); }
  function front(ctx) {
    const c = F.clear(), m = h.mouse;
    if (held?.o) drawItem(c, held.o);
    for (const b of bits) { const [x, y] = [b.x + h.w / 2 / A.px, b.y + H]; c.fillStyle = b.c; c.fillRect(Math.floor(x), Math.floor(y), b.n || 1, b.n || 1); }
    if (held && "rope" in held) { const a = held.rope, q = a ? phyRot(...held.p, a.b.angle) : held.p; drawRope(c, a ? { x: a.b.position.x + q[0], y: a.b.position.y + q[1] } : { x: q[0], y: q[1] }, held, 0); }
    // aperçu de l'outil
    if (m.in && !m.ui && !held) {
      const [wx, wy] = toWorld(m.x, m.y), [x, y] = toCell(wx, wy);
      if (isObj()) { let s = tool === "citrouille" ? pumpkinSprite(taille, 0, null) : sprites[tool]; if (Math.round(tilt * 100)) s = pxTurn(s, tilt); c.globalAlpha = 0.6; c.drawImage(s, Math.round(x - s.width / 2), Math.round(y - s.height / 2)); c.globalAlpha = 1; }
      else if (tool === "couteau" && hit(wx, wy)?.r) { c.fillStyle = "#ffffff"; c.fillRect(Math.floor(x) - lame, Math.floor(y) - lame, lame * 2 + 1, lame * 2 + 1); }
    }
    F.blit(ctx);
  }
  return {
    calm: true, right: true, resize, step, back, front, busy, down, move, up, mount, wheel,
    over(px, py) {
      const [x, y] = toWorld(px, py), o = hit(x, y);
      if (tool === "main") { const [cx, cy] = toCell(x, y); return o ? "grab" : Math.hypot(cx - moon.x, cy - moon.y) < moon.r ? "hand" : null; }
      return tool === "visage" ? (o?.r ? "hand" : null) : tool === "enlever" ? (o || ropeAt(x, y) ? "hand" : null) : "draw";
    },
    state: { items, ropes, bits, undo, phy, walls, choose, add, snap, restore, store, face, lit, get held() { return held; }, get tool() { return tool; }, get moon() { return moon; }, screen: (o) => [(o.b.position.x / PHY) * A.px + h.w / 2, (o.b.position.y / PHY) * A.px + h.h], SOL },
  };
}
