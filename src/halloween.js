/* ================== Décor d'Halloween (saison.js) ==================
   Nuit de pleine lune : manoir, cimetière, brume, chauves-souris qui fuient la souris. Cliquer sur une
   citrouille la creuse et l'allume (encore un clic : autre tête), la tirer la lance. Un fantôme touché
   lâche des bonbons, que les citrouilles allumées ramassent (`h.data.candy`). Toutes allumées : la lune
   se réveille et les chauves-souris sortent du manoir. */
function halloweenScene(h) {
  const TAU = Math.PI * 2, R = h.rnd, pick = (a) => a[Math.floor(Math.random() * a.length)];
  const pumpkins = [], ghosts = [], candies = [], bats = [], leaves = [], bits = [], words = [];
  let t = 0, layer = null, fog = null, moon = null, house = null, graves = [], eyes = [], P = null, held = null, trail = [], nextGhost = 2.5, awake = 0, party = false;
  let spider = { y: 70, to: 90, x: 0 };
  if (!(h.data.candy >= 0)) h.data.candy = 0;
  const EYES = 5, MOUTHS = 5;

  const ground = (x) => h.h - Math.min(58, h.h * 0.1) - 7 * Math.sin(x * 0.0067 + 2) - 4 * Math.sin(x * 0.017);
  function tell() {
    const lit = pumpkins.filter((p) => p.lit).length, n = h.data.candy;
    h.hint(!lit ? "Clique sur une citrouille pour la creuser. Attention aux fantômes…"
      : n ? `${n} bonbon${n > 1 ? "s" : ""} ramassé${n > 1 ? "s" : ""}. ${party ? "La lune te regarde." : "Et si toutes les citrouilles s'allumaient ?"}`
      : "Attrape un fantôme : il lâche des bonbons, et ta citrouille les ramasse.");
  }

  /* ---------- taille et thème ---------- */
  const bat = (x, y) => ({ x, y, vx: R(-60, 60), vy: R(-30, 30), s: R(0.7, 1.25), ph: R(0, TAU), tx: R(0, h.w), ty: R(40, h.h * 0.45), wait: 0 });
  const leaf = (y) => ({ x: R(0, h.w), y, a: R(0, TAU), ph: R(0, TAU), s: R(3.5, 6.5), c: pick(["#d9772b", "#b9512a", "#e0a03a", "#8c4a2f"]) });
  function resize(resized) {
    P = h.dark
      ? { sky: ["rgba(110,60,160,0)", "rgba(120,62,160,.30)", "rgba(255,130,50,.20)"], far: "#2a1e3b", mid: "#221830", near: "#33244a", edge: "#4a3568", wood: "#120c1b", stone: "#5a5270", stoneEdge: "#7a7194", fog: "190,170,230", bat: "#8f74b8", moon: ["#fff1cf", "#f3c478"], ghost: "245,243,255", thread: "rgba(255,255,255,.35)" }
      : { sky: ["rgba(255,170,90,0)", "rgba(255,160,80,.34)", "rgba(230,105,50,.36)"], far: "#c3a3c4", mid: "#9d7ba8", near: "#5a4070", edge: "#7b5d94", wood: "#3b2850", stone: "#a79bb8", stoneEdge: "#c9bfd6", fog: "255,248,240", bat: "#4d3566", moon: ["#fff3cf", "#ffc766"], ghost: "255,255,255", thread: "rgba(60,40,80,.45)" };
    const r = Math.max(34, Math.min(64, h.h * 0.09));
    moon = { x: h.w * 0.83, y: Math.max(r + 24, h.h * 0.2), r };
    const u = Math.min(1, h.h / 640);
    house = { x: h.w * 0.14, y: h.h - 104 * u, u };
    const kp = Math.max(4, Math.min(6, Math.round(h.w / 210))); // citrouilles ; les tombes sont entre elles
    graves = Array.from({ length: kp - 2 }, (_, i) => { const x = h.w * (0.09 + (0.84 * (i + 1.5)) / (kp - 1)) + ((i * 47) % 24); return { x, y: ground(x) + 5, s: (0.85 + ((i * 3) % 4) * 0.1) * u, k: i % 3 }; });
    spider.x = Math.min(120, h.w * 0.09) + 40;
    if (resized || !bats.length) {
      const old = pumpkins.w || h.w;
      for (const p of pumpkins) { p.x *= h.w / old; p.y = Math.min(p.y, ground(p.x) - p.r * 0.8); }
      if (!pumpkins.length) {
        const k = kp;
        for (let i = 0; i < k; i++) { const q = Math.max(18, Math.min(38, h.h * 0.05)) * (0.72 + ((i * 5) % 4) * 0.14), x = h.w * (0.09 + (0.84 * i) / (k - 1)) + ((i * 53) % 40) - 20; pumpkins.push({ x, y: ground(x) - q * 0.8, r: q, vx: 0, vy: 0, a: (i % 2 ? 1 : -1) * 0.06, va: 0, lit: false, face: null, hue: i % 3, sq: 0 }); }
      }
      pumpkins.w = h.w;
      bats.length = leaves.length = 0;
      for (let i = 0; i < Math.max(5, Math.min(11, Math.round(h.w / 130))); i++) bats.push(bat(R(0, h.w), R(40, h.h * 0.4)));
      for (let i = 0; i < Math.max(6, Math.round(h.w / 110)); i++) leaves.push(leaf(R(0, h.h)));
      eyes = Array.from({ length: 5 }, (_, i) => ({ x: h.w * (0.06 + i * 0.21) + ((i * 71) % 60), ph: R(0, 9), s: R(0.8, 1.2) }));
    }
    fog = document.createElement("canvas"); fog.width = 256; fog.height = 64;
    const f = fog.getContext("2d"); f.scale(1, 0.25); const g = f.createRadialGradient(128, 128, 0, 128, 128, 128); g.addColorStop(0, `rgba(${P.fog},.26)`); g.addColorStop(1, `rgba(${P.fog},0)`); f.fillStyle = g; f.fillRect(0, 0, 256, 256);
    layer = saisonLayer(h, landscape);
    tell();
  }
  function deadTree(c, x, y, s, dir) {
    c.strokeStyle = c.fillStyle = P.wood; c.lineCap = "round";
    const branch = (px, py, a, len, w, n) => {
      const ex = px + Math.cos(a) * len, ey = py + Math.sin(a) * len;
      c.lineWidth = w; c.beginPath(); c.moveTo(px, py); c.quadraticCurveTo((px + ex) / 2 + dir * len * 0.12, (py + ey) / 2, ex, ey); c.stroke();
      if (!n) return;
      branch(ex, ey, a - 0.52, len * 0.72, w * 0.62, n - 1); branch(ex, ey, a + 0.43, len * 0.66, w * 0.6, n - 1);
      if (n > 2) branch((px + ex) / 2, (py + ey) / 2, a + dir * 0.95, len * 0.5, w * 0.45, n - 2);
    };
    branch(x, y, -Math.PI / 2 - dir * 0.1, s * 0.34, s * 0.075, 4);
  }
  function landscape(c) {
    const { w, h: H } = h, u = house.u;
    const g = c.createLinearGradient(0, H * 0.2, 0, H);
    g.addColorStop(0, P.sky[0]); g.addColorStop(0.7, P.sky[1]); g.addColorStop(1, P.sky[2]);
    c.fillStyle = g; c.fillRect(0, 0, w, H);
    if (h.dark) for (let i = 0; i < 54; i++) { c.fillStyle = `rgba(255,240,220,${0.12 + ((i * 37) % 50) / 120})`; c.beginPath(); c.arc(szNoise(i) * w, 10 + szNoise(i + 99) * H * 0.55, 0.6 + (i % 3) * 0.35, 0, TAU); c.fill(); }
    // toile d'araignée dans le coin
    c.strokeStyle = P.thread; c.lineWidth = 1;
    const L = Math.min(110, w * 0.12);
    for (let i = 0; i <= 4; i++) { const a = (i / 4) * (Math.PI / 2); c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(a) * L, Math.sin(a) * L); c.stroke(); }
    for (let k = 1; k < 5; k++) { c.beginPath(); for (let i = 0; i <= 4; i++) { const a = (i / 4) * (Math.PI / 2), d = (L * k) / 5; if (!i) c.moveTo(d, 0); else { const m = a - Math.PI / 16; c.quadraticCurveTo(Math.cos(m) * d * 0.84, Math.sin(m) * d * 0.84, Math.cos(a) * d, Math.sin(a) * d); } } c.stroke(); }
    const hill = (y, amp, f, ph, col) => { const at = (x) => y - amp * Math.sin((x / w) * f + ph) - amp * 0.3 * Math.sin((x / w) * f * 3.1 + ph); c.fillStyle = col; c.beginPath(); c.moveTo(0, H); for (let x = 0; x <= w + 8; x += 8) c.lineTo(x, at(x)); c.lineTo(w + 8, H); c.fill(); };
    hill(H - 104 * u, 26 * u, 5, 1.1, P.far);
    // manoir sur sa colline
    c.save(); c.translate(house.x, house.y); c.scale(u, u); c.fillStyle = P.mid;
    c.beginPath(); c.moveTo(-190, 60); c.quadraticCurveTo(-90, -4, 0, -4); c.quadraticCurveTo(100, -4, 210, 60); c.fill();
    const roof = (x, y, rw, rh) => { c.beginPath(); c.moveTo(x - rw, y); c.quadraticCurveTo(x - rw * 0.25, y - rh * 0.4, x, y - rh); c.quadraticCurveTo(x + rw * 0.25, y - rh * 0.4, x + rw, y); c.fill(); };
    c.fillStyle = P.wood;
    c.fillRect(-44, -58, 74, 58); roof(-7, -56, 48, 44); c.fillRect(20, -96, 26, 96); roof(33, -94, 22, 46); c.fillRect(-58, -40, 20, 40); roof(-48, -39, 16, 30); c.fillRect(-30, -98, 7, 24);
    c.strokeStyle = P.wood; c.lineWidth = 1.6; c.beginPath(); c.moveTo(33, -138); c.lineTo(33, -152); c.stroke();
    const win = (x, y, ww, hh) => { const k = c.createRadialGradient(x + ww / 2, y + hh / 2, 1, x + ww / 2, y + hh / 2, 20); k.addColorStop(0, "rgba(255,185,70,.5)"); k.addColorStop(1, "rgba(255,185,70,0)"); c.fillStyle = k; c.fillRect(x - 18, y - 18, ww + 36, hh + 36); c.fillStyle = "#ffc24d"; c.beginPath(); c.roundRect(x, y, ww, hh, [ww / 2, ww / 2, 0, 0]); c.fill(); };
    win(-34, -44, 9, 14); win(-14, -44, 9, 14); win(28, -82, 9, 15); win(-52, -26, 7, 11); win(28, -40, 9, 14);
    c.restore();
    // clôture, arbre mort, sol
    deadTree(c, w * 0.93, ground(w * 0.93) + 8, Math.max(150, Math.min(290, H * 0.4)), -1);
    c.strokeStyle = P.wood; c.lineWidth = 2;
    for (let x = w * 0.28; x < w * 0.8; x += 15) { const y = ground(x) + 4; c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - 27 * u); c.stroke(); c.fillStyle = P.wood; c.beginPath(); c.moveTo(x - 3.2, y - 26 * u); c.lineTo(x, y - 34 * u); c.lineTo(x + 3.2, y - 26 * u); c.fill(); }
    for (const d of [9, 21]) { c.beginPath(); for (let x = w * 0.28; x < w * 0.8; x += 15) c[x === w * 0.28 ? "moveTo" : "lineTo"](x, ground(x) + 4 - d * u); c.stroke(); }
  }
  function drawGround(c) {
    const g = c.createLinearGradient(0, h.h - 70, 0, h.h); g.addColorStop(0, P.edge); g.addColorStop(0.35, P.near); g.addColorStop(1, P.near);
    c.fillStyle = g; c.beginPath(); c.moveTo(0, h.h); for (let x = 0; x <= h.w + 8; x += 8) c.lineTo(x, ground(x)); c.lineTo(h.w + 8, h.h); c.fill();
    c.strokeStyle = P.edge; c.lineWidth = 1.5; c.beginPath();
    for (let x = 4; x < h.w; x += 11) { const y = ground(x); c.moveTo(x, y + 1); c.lineTo(x + ((x * 13) % 7) - 3, y - 4 - ((x * 7) % 5)); }
    c.stroke();
  }
  function drawGrave(c, q) {
    c.save(); c.translate(q.x, q.y); c.scale(q.s, q.s); c.rotate((q.k - 1) * 0.06);
    c.fillStyle = P.stone; c.strokeStyle = P.stoneEdge; c.lineWidth = 1.5; c.beginPath();
    if (q.k === 1) { c.roundRect(-5, -50, 10, 52, 2); c.roundRect(-17, -38, 34, 9, 2); } else c.roundRect(-17, -42, 34, 44, [17, 17, 0, 0]);
    c.fill();
    if (q.k !== 1) { c.stroke(); c.fillStyle = P.wood; c.font = "700 10px system-ui, sans-serif"; c.textAlign = "center"; c.fillText(q.k ? "BOUH" : "R.I.P.", 0, -19); }
    c.restore();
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
    for (let i = 0; i < 12; i++) bits.push({ x: p.x + R(-8, 8), y: p.y, vx: R(-130, 130), vy: R(-260, -60), r: R(1.5, 3.6), life: 1, c: pick(["#ff9a3d", "#ffcf66", "#e87722"]) });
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
    words.push({ x: g.x, y: g.y - 40 * g.s, life: 1, text: pick(["Bouh !", "Hiii !", "Bouhou !", "Oh non !"]) });
    for (let i = 0; i < 4; i++) candies.push({ x: g.x + R(-8, 8), y: g.y, vx: R(-130, 130), vy: R(-280, -120), a: R(0, TAU), va: R(-9, 9), c: pick(["#ff5d8f", "#57c7ff", "#7bd96a", "#ffcf3f", "#b98bff"]), k: i % 2, age: 0 });
    if (candies.length > 40) candies.splice(0, candies.length - 40);
  }
  function down(x, y) {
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

  /* ---------- dessin ---------- */
  /** Visage creusé, dans un carré de -1 à 1. */
  function face(c, f) {
    const tri = (x, y, s) => { c.moveTo(x - s, y + s * 0.7); c.lineTo(x, y - s); c.lineTo(x + s, y + s * 0.7); c.closePath(); };
    c.beginPath();
    for (const s of [-1, 1]) {
      const x = s * 0.4, y = -0.2;
      if (f.e === 0) tri(x, y, 0.21);
      else if (f.e === 1) { c.moveTo(x + 0.2, y); c.arc(x, y, 0.2, 0, TAU); }
      else if (f.e === 2) { c.moveTo(x - s * 0.24, y + 0.08); c.lineTo(x + s * 0.24, y - 0.24); c.lineTo(x + s * 0.2, y + 0.16); c.closePath(); }
      else if (f.e === 3) { c.moveTo(x - 0.22, y + 0.08); c.quadraticCurveTo(x, y - 0.34, x + 0.22, y + 0.08); c.quadraticCurveTo(x, y - 0.1, x - 0.22, y + 0.08); }
      else { for (let i = 0; i < 10; i++) { const q = -Math.PI / 2 + (i * Math.PI) / 5, d = i % 2 ? 0.1 : 0.24; c[i ? "lineTo" : "moveTo"](x + Math.cos(q) * d, y + Math.sin(q) * d); } c.closePath(); }
    }
    if (f.m !== 3) tri(0, 0.08, 0.09);
    if (f.m === 0) { c.moveTo(-0.62, 0.22); c.quadraticCurveTo(0, 0.5, 0.62, 0.22); c.quadraticCurveTo(0.42, 0.68, 0.2, 0.68); c.lineTo(0.16, 0.55); c.lineTo(0.02, 0.56); c.lineTo(-0.02, 0.72); c.quadraticCurveTo(-0.44, 0.7, -0.62, 0.22); }
    else if (f.m === 1) { const n = 6; c.moveTo(-0.62, 0.3); for (let i = 1; i <= n; i++) c.lineTo(-0.62 + (1.24 * i) / n, i % 2 ? 0.46 : 0.3); for (let i = n; i >= 0; i--) c.lineTo(-0.62 + (1.24 * i) / n, i % 2 ? 0.72 : 0.54); c.closePath(); }
    else if (f.m === 2) { c.moveTo(0.2, 0.46); c.ellipse(0, 0.46, 0.2, 0.24, 0, 0, TAU); }
    else if (f.m === 3) { c.moveTo(-0.6, 0.16); c.quadraticCurveTo(0, 0.42, 0.6, 0.16); c.quadraticCurveTo(0, 1.1, -0.6, 0.16); }
    else { c.moveTo(-0.55, 0.6); c.quadraticCurveTo(0, 0.12, 0.55, 0.6); c.quadraticCurveTo(0, 0.42, -0.55, 0.6); }
    c.fill();
  }
  function drawPumpkin(c, p) {
    const r = p.r, on = p.lit ? p.on || 0 : 0, fl = h.still ? 1 : 0.86 + 0.14 * Math.sin(t * 11 + p.x) * Math.sin(t * 4.7 + p.r);
    if (on) { const g = c.createRadialGradient(p.x, p.y, r * 0.3, p.x, p.y, r * 2.7); g.addColorStop(0, `rgba(255,150,40,${0.38 * on * fl})`); g.addColorStop(1, "rgba(255,150,40,0)"); c.fillStyle = g; c.fillRect(p.x - r * 2.7, p.y - r * 2.7, r * 5.4, r * 5.4); }
    c.fillStyle = "rgba(10,5,20,.28)"; c.beginPath(); c.ellipse(p.x, Math.max(p.y + r * 0.82, ground(p.x) + 1), r * 1.05, r * 0.16, 0, 0, TAU); c.fill();
    c.save(); c.translate(p.x, p.y); c.rotate(p.a); c.scale(1 + p.sq * 0.12, 1 - p.sq * 0.14);
    c.strokeStyle = "#5d7a35"; c.lineCap = "round"; c.lineWidth = r * 0.2; c.beginPath(); c.moveTo(0, -r * 0.7); c.quadraticCurveTo(r * 0.02, -r * 1.02, r * 0.26, -r * 1.1); c.stroke();
    const cols = [["#ff9a3a", "#d9621a"], ["#ffa64a", "#e0701f"], ["#f58a2e", "#c95614"]][p.hue];
    const g = c.createRadialGradient(-r * 0.3, -r * 0.4, r * 0.1, 0, 0, r * 1.25); g.addColorStop(0, cols[0]); g.addColorStop(1, cols[1]);
    c.strokeStyle = "rgba(120,45,10,.45)"; c.lineWidth = Math.max(1, r * 0.045);
    for (const [x, w] of [[-0.68, 0.44], [0.68, 0.44], [-0.36, 0.48], [0.36, 0.48], [0, 0.46]]) { c.fillStyle = g; c.beginPath(); c.ellipse(x * r, 0, w * r, r * (0.82 - Math.abs(x) * 0.14), 0, 0, TAU); c.fill(); c.stroke(); }
    if (p.face) { c.save(); c.scale(r, r * 0.92); c.fillStyle = "#7a2f0a"; c.translate(0.03, -0.035); face(c, p.face); c.translate(-0.03, 0.035); c.fillStyle = `rgb(255,${Math.round(196 * fl + 20)},${Math.round(70 * fl)})`; c.globalAlpha = 0.25 + 0.75 * on; face(c, p.face); c.restore(); }
    c.restore();
  }
  function drawGhost(c, g) {
    const m = h.mouse, a = (g.pop ? 1 - g.pop : g.up) * 0.92, k = g.s * (g.pop ? 1 + g.pop * 0.7 : 1);
    c.save(); c.translate(g.x, g.y); c.rotate(g.pop ? g.pop * 5 : Math.sin(t * 1.3 + g.ph) * 0.07); c.scale(k, k); c.globalAlpha = Math.max(0, a);
    const halo = c.createRadialGradient(0, 0, 8, 0, 0, 58); halo.addColorStop(0, `rgba(${P.ghost},.28)`); halo.addColorStop(1, `rgba(${P.ghost},0)`); c.fillStyle = halo; c.fillRect(-58, -58, 116, 116);
    c.fillStyle = `rgb(${P.ghost})`; c.strokeStyle = h.dark ? "rgba(150,130,200,.5)" : "rgba(110,85,140,.6)"; c.lineWidth = 1.3;
    c.beginPath(); c.moveTo(-21, 26); c.lineTo(-21, -8); c.arc(0, -8, 21, Math.PI, 0); c.lineTo(21, 26);
    for (let i = 0; i < 3; i++) { const x = 21 - i * 14, d = Math.sin(t * 4 + i) * 2.5; c.quadraticCurveTo(x - 3.5, 34 + d, x - 7, 26); c.quadraticCurveTo(x - 10.5, 19 - d, x - 14, 26); }
    c.fill(); c.stroke();
    const lx = m.in ? Math.max(-1, Math.min(1, (m.x - g.x) / 120)) * 3.5 : 0, ly = m.in ? Math.max(-1, Math.min(1, (m.y - g.y) / 120)) * 2.5 : 0;
    c.fillStyle = "#2b2040"; const big = g.shy || g.pop ? 1.35 : 1;
    for (const s of [-1, 1]) { c.beginPath(); c.ellipse(s * 7.5 + lx, -9 + ly, 3.1 * big, 4.4 * big, 0, 0, TAU); c.fill(); }
    c.beginPath(); c.ellipse(lx, 3 + ly, g.shy || g.pop ? 4.5 : 2.6, g.shy || g.pop ? 6 : 2.2, 0, 0, TAU); c.fill();
    c.fillStyle = "rgba(255,120,160,.35)"; for (const s of [-1, 1]) { c.beginPath(); c.ellipse(s * 13 + lx * 0.6, -1 + ly, 3.6, 2.2, 0, 0, TAU); c.fill(); }
    c.restore();
  }
  function drawBat(c, b) {
    if (b.wait > 0) return;
    const f = h.still ? 0.4 : Math.sin(b.ph * 2.2), s = 11 * b.s;
    c.save(); c.translate(b.x, b.y); c.rotate(Math.max(-0.4, Math.min(0.4, b.vx * 0.0016))); c.fillStyle = P.bat;
    c.beginPath(); c.ellipse(0, 0, s * 0.2, s * 0.36, 0, 0, TAU); c.moveTo(-s * 0.17, -s * 0.25); c.lineTo(-s * 0.13, -s * 0.56); c.lineTo(0, -s * 0.3); c.lineTo(s * 0.13, -s * 0.56); c.lineTo(s * 0.17, -s * 0.25); c.fill();
    for (const d of [-1, 1]) { c.beginPath(); c.moveTo(0, -s * 0.12); c.quadraticCurveTo(d * s * 0.6, -s * (0.45 + f * 0.7), d * s * 1.35, -s * f * 0.75); c.quadraticCurveTo(d * s * 1.0, -s * f * 0.3 + s * 0.08, d * s * 0.9, s * (0.32 - f * 0.25)); c.quadraticCurveTo(d * s * 0.68, s * 0.06, d * s * 0.5, s * (0.36 - f * 0.12)); c.quadraticCurveTo(d * s * 0.3, s * 0.1, 0, s * 0.2); c.fill(); }
    c.restore();
  }
  function drawMoon(c) {
    const { x, y, r } = moon, g = c.createRadialGradient(x, y, r * 0.8, x, y, r * 2.7);
    g.addColorStop(0, `rgba(255,190,100,${0.3 + awake * 0.2})`); g.addColorStop(1, "rgba(255,190,100,0)"); c.fillStyle = g; c.fillRect(x - r * 2.7, y - r * 2.7, r * 5.4, r * 5.4);
    const d = c.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r); d.addColorStop(0, P.moon[0]); d.addColorStop(1, P.moon[1]); c.fillStyle = d; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    c.globalAlpha = 1 - awake * 0.8; c.fillStyle = "rgba(200,140,70,.28)"; for (const [a, b, q] of [[-0.35, -0.25, 0.2], [0.3, 0.15, 0.27], [-0.15, 0.45, 0.15], [0.42, -0.42, 0.12], [-0.6, 0.18, 0.1]]) { c.beginPath(); c.arc(x + a * r, y + b * r, q * r, 0, TAU); c.fill(); } c.globalAlpha = 1;
    if (awake > 0.02) { c.save(); c.globalAlpha = awake; c.translate(x, y); c.rotate(h.still ? 0 : Math.sin(t * 0.8) * 0.05); c.scale(r, r); c.fillStyle = "#6b2d12"; face(c, { e: 2, m: 1 }); c.restore(); }
  }
  function back(c) {
    drawMoon(c);
    c.drawImage(layer, 0, 0, h.w, h.h);
    // yeux dans le noir
    for (const e of eyes) { const k = h.still ? 1 : (t + e.ph) % 9; if (!h.still && (k > 5 || Math.abs(k - 2.5) < 0.08)) continue; const y = h.h - 84 * house.u - 8 * Math.sin(e.x); c.globalAlpha = h.still ? 0.8 : Math.min(1, k * 2, (5 - k) * 2) * 0.9; c.fillStyle = "#ffd35c"; for (const s of [-1, 1]) { c.beginPath(); c.ellipse(e.x + s * 5 * e.s, y, 2.7 * e.s, 1.9 * e.s, s * 0.35, 0, TAU); c.fill(); } }
    c.globalAlpha = 1;
    for (const b of bats) drawBat(c, b);
    for (const g of ghosts) if (!g.pop) drawGhost(c, g);
    drawGround(c);
    for (const q of graves) drawGrave(c, q);
    for (const l of leaves) { c.save(); c.translate(l.x, l.y); c.rotate(l.a); c.fillStyle = l.c; c.beginPath(); c.moveTo(-l.s, 0); c.quadraticCurveTo(0, -l.s * 0.8, l.s, 0); c.quadraticCurveTo(0, l.s * 0.8, -l.s, 0); c.fill(); c.restore(); }
    // araignée
    c.strokeStyle = P.thread; c.lineWidth = 1; c.beginPath(); c.moveTo(spider.x, 0); c.lineTo(spider.x, spider.y); c.stroke();
    c.strokeStyle = c.fillStyle = h.dark ? "#a58fc4" : "#3b2850"; c.lineWidth = 1.5; const w = h.still ? 0 : Math.sin(t * 5) * 1.3;
    c.beginPath(); for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { const y = spider.y + 3 + i * 3; c.moveTo(spider.x + s * 4, y); c.quadraticCurveTo(spider.x + s * 13, y - 9 + i * 2 + w, spider.x + s * (13 + (i % 2) * 3), y + 5 + i + w); } c.stroke();
    c.beginPath(); c.arc(spider.x, spider.y + 9, 7.5, 0, TAU); c.arc(spider.x, spider.y + 1, 4.5, 0, TAU); c.fill();
    c.fillStyle = "#ff6b6b"; for (const s of [-1, 1]) { c.beginPath(); c.arc(spider.x + s * 1.9, spider.y, 1.2, 0, TAU); c.fill(); }
    for (const p of pumpkins) if (!(held && held.p === p)) drawPumpkin(c, p);
    for (const k of candies) drawCandy(c, k);
    // brume
    for (let i = 0; i < 6; i++) { const W = h.w * 0.62, x = ((i * h.w * 0.31 + (h.still ? 0 : t * (9 + i * 3))) % (h.w + W)) - W; c.drawImage(fog, x, h.h - 96 + (i % 3) * 14, W, 92); }
    // lueur de lanterne autour de la souris
    if (h.dark && h.mouse.in) { const { x, y } = h.mouse, g = c.createRadialGradient(x, y, 0, x, y, 150); g.addColorStop(0, "rgba(255,170,80,.13)"); g.addColorStop(1, "rgba(255,170,80,0)"); c.fillStyle = g; c.fillRect(x - 150, y - 150, 300, 300); }
  }
  function drawCandy(c, k) {
    c.save(); c.translate(k.x, k.y); c.rotate(k.a); c.fillStyle = k.c;
    c.beginPath(); c.moveTo(-5, 0); c.lineTo(-11, -4.5); c.lineTo(-11, 4.5); c.closePath(); c.moveTo(5, 0); c.lineTo(11, -4.5); c.lineTo(11, 4.5); c.closePath(); c.fill();
    c.beginPath(); c.arc(0, 0, 6, 0, TAU); c.fill(); c.strokeStyle = "rgba(255,255,255,.75)"; c.lineWidth = 1.6; c.beginPath(); if (k.k) { c.arc(-2, 0, 6, -0.9, 0.9); c.moveTo(-0.5, -5); c.arc(-6, 0, 6, -0.8, 0.8); } else c.arc(0, 0, 3, 0, 4.6); c.stroke(); c.restore();
  }
  function front(c) {
    if (held) drawPumpkin(c, held.p);
    for (const p of pumpkins) if (!(held && held.p === p) && Math.hypot(p.vx, p.vy) > 300) drawPumpkin(c, p); // lancée : passe devant les boutons
    for (const g of ghosts) if (g.pop) drawGhost(c, g);
    for (const b of bits) { c.globalAlpha = Math.max(0, Math.min(1, b.life)); c.fillStyle = b.c; c.beginPath(); c.arc(b.x, b.y, b.r, 0, TAU); c.fill(); }
    c.font = "700 17px system-ui, sans-serif"; c.textAlign = "center";
    for (const w of words) { c.globalAlpha = Math.max(0, Math.min(1, w.life * 1.6)); c.fillStyle = h.dark ? "#fff" : "#4d3566"; c.fillText(w.text, w.x, w.y); }
    c.globalAlpha = 1;
  }
  return {
    resize, step, back, front, busy, down, move, up,
    over: (x, y) => { const o = hit(x, y); return !o ? null : o.pumpkin ? "grab" : "hand"; },
    state: { pumpkins, ghosts, candies, bats, spook, get awake() { return awake; }, get party() { return party; }, get moon() { return moon; } },
  };
}
