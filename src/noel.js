/* ================== Décor de Noël (saison.js) ==================
   Neige qui tombe, sapin, guirlande. La neige du sol se prend à la souris : une petite boule se lance
   (elle s'écrase et reste collée aux boutons), une boule roulée au sol grossit et creuse sa trace.
   Boules empilées par trois = un bonhomme de neige, gardé jusqu'à la fin de la saison (`h.data.men`).
   Double-clic sur un bonhomme = il se défait. Un bonhomme fini fait passer le traîneau. */
function noelScene(h) {
  const COL = 5, SMALL = 13, TAU = Math.PI * 2;
  const men = [], balls = [], bits = [], stuck = [], gifts = [], flakes = [];
  let t = 0, base = [], depth = [], layer = null, bulbs = [], caps = [], held = null, trail = [], sleigh = null;
  let wind = 0, lastX = null, tree = null, treeShake = 0, loaded = false, P = null;
  const R = h.rnd, pick = (a) => a[Math.floor(Math.random() * a.length)];
  const maxR = () => Math.max(22, Math.min(42, h.h * 0.055));

  /* ---------- sol ---------- */
  const lerp = (a, x) => { const i = Math.max(0, Math.min(a.length - 1.001, x / COL)), k = Math.floor(i); return a[k] + (a[k + 1] - a[k]) * (i - k); };
  const ground = (x) => lerp(base, x) - lerp(depth, x);
  function dig(x, r, amount) {
    const a = Math.max(0, Math.floor((x - r) / COL)), b = Math.min(depth.length - 1, Math.ceil((x + r) / COL));
    for (let i = a; i <= b; i++) { const k = 1 - ((i * COL - x) / (r + COL)) ** 2; if (k > 0) depth[i] = Math.max(5, Math.min(58, depth[i] - amount * k)); }
  }

  /* ---------- bonshommes ---------- */
  const footOf = (m) => ground(m.x) + m.r[0] * 0.16 - (m.lift || 0);
  /** Centres des boules, de bas en haut. */
  function parts(m) {
    let y = footOf(m) - m.r[0];
    const out = [];
    m.r.forEach((r, i) => {
      if (i) y -= (m.r[i - 1] + r) * 0.76;
      out.push({ x: m.x + (m.wob || 0) * i * r * 0.55, y, r });
    });
    return out;
  }
  const newLook = () => ({ hat: Math.floor(R(0, 4)), scarf: pick(["accent", "#d8303a", "#2f9e5f", "#3d7de0", "#9b5de5"]), arm: Math.random() < 0.5 ? -1 : 1 });
  function keep() {
    h.data.men = men.filter((m) => m.done).slice(-8).map((m) => ({ x: +(m.x / h.w).toFixed(4), r: m.r.map((r) => +r.toFixed(1)), ...m.look }));
    h.save();
  }
  function load() {
    loaded = true;
    for (const m of Array.isArray(h.data.men) ? h.data.men.slice(-8) : []) {
      if (!m || !(m.x >= 0 && m.x <= 1) || !Array.isArray(m.r) || m.r.length !== 3 || !m.r.every((r) => r > 5 && r < 60)) continue;
      men.push({ x: m.x * h.w, r: m.r, done: true, born: -9, look: { hat: m.hat % 4 || 0, scarf: /^(accent|#[0-9a-f]{6})$/.test(m.scarf) ? m.scarf : "accent", arm: m.arm === -1 ? -1 : 1 } });
    }
  }
  function finish(m) {
    m.done = true; m.born = t; m.look = newLook();
    m.wobV = 2.2;
    const c = parts(m)[1];
    for (let i = 0; i < 26; i++) bits.push({ x: c.x, y: c.y, vx: R(-190, 190), vy: R(-320, -60), r: R(1.5, 3.6), life: 1, star: i % 2 === 0 });
    while (men.filter((x) => x.done).length > 8) men.splice(men.findIndex((x) => x.done), 1);
    if (!sleigh && !h.still) sleigh = { x: -330, wait: 1.1, drop: [R(0.25, 0.45), R(0.55, 0.8)] };
    keep(); tell();
  }
  /** Pose une boule sur un tas ; la plus grosse passe dessous. */
  function stack(b, loose) {
    if (b.r < SMALL) return false;
    for (const m of men) {
      if (m.done || m.r.length > 2) continue;
      const top = parts(m).pop();
      if (Math.abs(b.x - top.x) > top.r + b.r * 0.35 || b.y > top.y + (loose ? top.r : top.r * 0.15) || b.y < top.y - (top.r + b.r) * (loose ? 1.5 : 1.02)) continue;
      m.r.push(b.r);
      m.r.sort((p, q) => q - p);
      m.wobV = (m.wobV || 0) + 1.6;
      puff(b.x, top.y - top.r * 0.7, 9);
      if (m.r.length === 3) finish(m); else tell();
      return true;
    }
    return false;
  }
  function tell() {
    const n = men.filter((m) => m.done).length, best = Math.max(0, ...men.filter((m) => !m.done).map((m) => m.r.length));
    h.hint(best === 2 ? "Encore une boule sur le dessus et ton bonhomme de neige est fini."
      : best === 1 ? "Pose une autre boule dessus. Il en faut trois."
      : n ? "Lance une boule de neige sur ton bonhomme, il n'aime pas ça. Double-clic pour le défaire."
      : "Attrape la neige au sol : lance-la, ou fais-la rouler pour qu'elle grossisse. Trois boules empilées font un bonhomme.");
  }

  /* ---------- effets ---------- */
  function puff(x, y, n, force = 1) { for (let i = 0; i < n; i++) bits.push({ x, y, vx: R(-130, 130) * force, vy: R(-190, 10) * force, r: R(1.2, 3.8), life: 1 }); }
  function splat(b, sticky) {
    puff(b.x, b.y, 8 + b.r * 0.6, 0.8 + Math.min(1, b.r / 30));
    if (sticky) stuck.push({ x: b.x, y: b.y, r: b.r * 1.25, life: 1, dots: Array.from({ length: 7 }, (_, i) => ({ a: (i / 7) * TAU + R(-0.3, 0.3), d: R(0.65, 1.25), r: R(0.2, 0.45) })) });
    if (stuck.length > 24) stuck.shift();
    b.dead = true;
  }
  const shakeTree = () => { treeShake = 1; puff(tree.x, tree.y - tree.s * 0.7, 14); puff(tree.x, tree.y - tree.s * 0.35, 12); };

  /* ---------- taille et thème ---------- */
  function resize(resized) {
    P = h.dark
      ? { flake: "255,255,255", sky: ["rgba(70,105,170,0)", "rgba(70,105,170,.30)"], far: "#26334d", mid: "#36476a", tree: "#1f3a38", tree2: "#264a44", cap: "#a9bddb", snow: ["#eef4fc", "#a7badb"], edge: "rgba(255,255,255,.55)", ball: ["#ffffff", "#dbe6f5", "#93a9cc"], out: "rgba(60,85,130,.35)" }
      : { flake: "126,156,198", sky: ["rgba(150,190,235,0)", "rgba(150,190,235,.42)"], far: "#d4e0ef", mid: "#c0d1e6", tree: "#5f8f84", tree2: "#6c9e90", cap: "#ffffff", snow: ["#ffffff", "#cfdef0"], edge: "rgba(120,152,196,.6)", ball: ["#ffffff", "#eef4fb", "#b4c8e2"], out: "rgba(95,125,170,.55)" };
    if (resized || !base.length) {
      const old = base.length ? (base.length - 1) * COL : 0;
      const n = Math.ceil(h.w / COL) + 2, floor = h.h - Math.min(26, h.h * 0.04);
      base = Array.from({ length: n }, (_, i) => floor - 9 * Math.sin(i * COL * 0.0061 + 1) - 5 * Math.sin(i * COL * 0.0147));
      depth = Array.from({ length: n }, () => 34);
      if (old) for (const m of men) m.x *= h.w / old;
      for (const m of men) m.x = Math.max(10, Math.min(h.w - 10, m.x));
      flakes.length = 0;
      const count = Math.max(50, Math.min(230, Math.round((h.w * h.h) / 6200)));
      for (let i = 0; i < count; i++) flakes.push(flake(R(-20, h.h)));
      bulbs = [];
      const spans = Math.max(2, Math.round(h.w / 210)), hues = ["#ff5a5a", "#ffc83d", "#57d38c", "#5aa9ff", "#d58bff"];
      for (let s = 0; s < spans; s++) for (let k = 0; k < 6; k++) { const u = (k + 0.5) / 6; bulbs.push({ x: ((s + u) / spans) * h.w, y: 6 + 26 * 4 * u * (1 - u), c: hues[(s * 6 + k) % 5], ph: R(0, TAU) }); }
      bulbs.spans = spans;
      caps = h.buttons.map(() => 4);
    }
    if (!loaded) load();
    if (h.still) sleigh = null;
    const s = Math.max(120, Math.min(230, h.h * 0.3));
    tree = { x: h.w * 0.9, s, y: 0 };
    tree.y = base[Math.floor(tree.x / COL)] - 20;
    layer = saisonLayer(h, landscape);
    tell();
  }
  const flake = (y) => { const z = R(0.35, 1); return { x: R(-40, h.w + 40), y, z, r: 0.7 + z * 2.3, ph: R(0, TAU), big: z > 0.9 && Math.random() < 0.5, a: R(0, TAU), va: R(-0.8, 0.8) }; };
  function fir(c, x, y, s, col, cap) {
    c.fillStyle = "#4b3527"; c.fillRect(x - s * 0.035, y - s * 0.08, s * 0.07, s * 0.1);
    for (let i = 0; i < 4; i++) {
      const top = y - s * (0.44 + i * 0.187), bot = y - s * (0.06 + i * 0.2), w = s * (0.34 - i * 0.068);
      c.fillStyle = col;
      c.beginPath(); c.moveTo(x, top - s * 0.05);
      c.quadraticCurveTo(x + w * 0.35, (top + bot) / 2, x + w, bot);
      c.quadraticCurveTo(x, bot + s * 0.055, x - w, bot);
      c.quadraticCurveTo(x - w * 0.35, (top + bot) / 2, x, top - s * 0.05); c.fill();
      if (!cap) continue;
      c.fillStyle = cap; // neige sur les branches
      c.beginPath(); c.moveTo(x + w, bot); c.quadraticCurveTo(x, bot + s * 0.055, x - w, bot);
      c.quadraticCurveTo(x - w * 0.55, bot - s * 0.01, x - w * 0.36, bot - s * 0.02);
      c.quadraticCurveTo(x - w * 0.1, bot + s * 0.035, x + w * 0.14, bot - s * 0.012);
      c.quadraticCurveTo(x + w * 0.5, bot + s * 0.02, x + w, bot); c.fill();
    }
  }
  function landscape(c) {
    const { w, h: H } = h;
    const g = c.createLinearGradient(0, H * 0.25, 0, H);
    g.addColorStop(0, P.sky[0]); g.addColorStop(1, P.sky[1]);
    c.fillStyle = g; c.fillRect(0, 0, w, H);
    if (h.dark) for (let i = 0; i < 46; i++) { c.fillStyle = `rgba(255,255,255,${0.12 + ((i * 37) % 50) / 130})`; c.beginPath(); c.arc(szNoise(i) * w, 60 + szNoise(i + 99) * H * 0.5, 0.6 + (i % 3) * 0.35, 0, TAU); c.fill(); }
    const hill = (y, amp, f, ph, col) => { const at = (x) => y - amp * Math.sin((x / w) * f + ph) - amp * 0.35 * Math.sin((x / w) * f * 2.7 + ph); c.fillStyle = col; c.beginPath(); c.moveTo(0, H); for (let x = 0; x <= w + 8; x += 8) c.lineTo(x, at(x)); c.lineTo(w + 8, H); c.fill(); return at; };
    const u = Math.min(1, H / 640);
    const far = hill(H - 108 * u, 30 * u, 5, 0.6, P.far);
    for (let i = 0; i < Math.round(w / 90); i++) { const x = ((i * 137 + 40) % w); fir(c, x, far(x) + 5, (26 + ((i * 29) % 20)) * u, P.mid, null); }
    const mid = hill(H - 76 * u, 20 * u, 4, 3.4, P.mid);
    for (let i = 0; i < Math.round(w / 170); i++) { const x = (i * 211 + 95) % (w * 0.8); if (Math.abs(x - w * 0.17) > 60) fir(c, x, mid(x) + 6, (48 + ((i * 31) % 26)) * u, i % 2 ? P.tree : P.tree2, P.cap); }
    // chalet
    const cx = w * 0.17, cy = Math.min(mid(cx) + 8, base[Math.floor(cx / COL)] - 40), k = 0.9 * u;
    c.save(); c.translate(cx, cy); c.scale(k, k);
    c.fillStyle = "#6a4632"; c.fillRect(-31, -34, 62, 36);
    c.strokeStyle = "rgba(0,0,0,.18)"; c.lineWidth = 1; for (let i = 1; i < 5; i++) { c.beginPath(); c.moveTo(-31, -34 + i * 7); c.lineTo(31, -34 + i * 7); c.stroke(); }
    c.fillStyle = "#54382a"; c.fillRect(13, -66, 10, 22);
    c.fillStyle = "#54382a"; c.beginPath(); c.moveTo(-40, -32); c.lineTo(0, -62); c.lineTo(40, -32); c.fill();
    c.fillStyle = P.cap; c.beginPath(); c.moveTo(-43, -31); c.quadraticCurveTo(-20, -55, 0, -68); c.quadraticCurveTo(20, -55, 43, -31); c.quadraticCurveTo(36, -30, 33, -35); c.quadraticCurveTo(18, -46, 0, -57); c.quadraticCurveTo(-18, -46, -33, -35); c.quadraticCurveTo(-36, -30, -43, -31); c.fill();
    c.fillRect(11, -69, 14, 5);
    const glow = c.createRadialGradient(-13, -18, 2, -13, -18, 46); glow.addColorStop(0, "rgba(255,205,95,.55)"); glow.addColorStop(1, "rgba(255,205,95,0)");
    c.fillStyle = glow; c.fillRect(-60, -64, 94, 92);
    c.fillStyle = "#ffd873"; c.fillRect(-21, -25, 16, 14);
    c.strokeStyle = "#54382a"; c.lineWidth = 2; c.strokeRect(-21, -25, 16, 14); c.beginPath(); c.moveTo(-13, -25); c.lineTo(-13, -11); c.moveTo(-21, -18); c.lineTo(-5, -18); c.stroke();
    c.fillStyle = "#3f2a1f"; c.fillRect(8, -22, 13, 24);
    c.restore();
  }

  /* ---------- souris ---------- */
  function hit(x, y) {
    for (let i = balls.length - 1; i >= 0; i--) if (Math.hypot(balls[i].x - x, balls[i].y - y) < balls[i].r + 7) return { ball: balls[i] };
    for (let i = men.length - 1; i >= 0; i--) {
      const p = parts(men[i]);
      for (let k = p.length - 1; k >= 0; k--) if (Math.hypot(p[k].x - x, p[k].y - y) < p[k].r + 3) return { man: men[i], part: k };
    }
    const g = gifts.find((q) => q.rest && Math.abs(q.x - x) < 17 && Math.abs(q.y - 12 - y) < 18);
    if (g) return { gift: g };
    if (y > ground(x) - 9) return { snow: true };
    if (tree && Math.abs(x - tree.x) < tree.s * 0.26 && y > tree.y - tree.s && y < tree.y) return { tree: true };
    return null;
  }
  function down(x, y) {
    const o = hit(x, y);
    trail = [];
    if (!o) return false;
    if (o.tree) { shakeTree(); return false; }
    if (o.gift) { o.gift.dead = true; for (let i = 0; i < 34; i++) bits.push({ x: o.gift.x, y: o.gift.y - 14, vx: R(-210, 210), vy: R(-420, -120), r: R(2, 4), life: 1.3, c: pick(["#ff5a5a", "#ffc83d", "#57d38c", "#5aa9ff", "#d58bff"]) }); return false; }
    if (o.man && (o.man.done || (o.man.r.length > 1 && o.part < o.man.r.length - 1))) held = { man: o.man, dx: o.man.x - x, y0: y };
    else if (o.man) {
      const top = parts(o.man).pop(); // la boule du dessus se reprend
      o.man.r.pop();
      if (!o.man.r.length) men.splice(men.indexOf(o.man), 1);
      held = { ball: { x: top.x, y: top.y, r: top.r, a: 0 }, dx: top.x - x, dy: top.y - y };
      tell();
    } else if (o.ball) { balls.splice(balls.indexOf(o.ball), 1); held = { ball: o.ball, dx: 0, dy: 0 }; }
    else { held = { ball: { x, y: Math.min(y, ground(x) - 4), r: 7, a: 0 }, dx: 0, dy: 0 }; dig(x, 10, 5); puff(x, ground(x), 6, 0.6); }
    move(x, y);
    return true;
  }
  function move(x, y) {
    if (!held) return;
    const now = performance.now();
    trail.push({ x, y, now });
    while (trail.length > 2 && now - trail[0].now > 90) trail.shift();
    if (held.man) { held.man.x = x + held.dx; held.man.lift = Math.max(0, held.y0 - y); return; }
    const b = held.ball, tx = x + held.dx, ty = y + held.dy;
    const steps = Math.max(1, Math.ceil(Math.abs(tx - b.x) / 6)), sx = (tx - b.x) / steps;
    for (let i = 0; i < steps; i++) {
      b.x += sx;
      if (b.x < 0 || b.x > h.w) continue;
      const floor = ground(b.x) - b.r * 0.82;
      if (ty >= floor - 3) { // la boule roule : elle ramasse la neige
        const d = Math.abs(sx);
        b.a += sx / b.r;
        if (b.r < maxR() && lerp(depth, b.x) > 7) b.r = Math.min(maxR(), b.r + d * 0.055 * Math.sqrt(9 / b.r));
        dig(b.x, b.r * 0.6, d * 0.075);
        if (Math.random() < d * 0.02) puff(b.x - Math.sign(sx) * b.r, ground(b.x), 1, 0.5);
      }
    }
    b.y = Math.min(ty, ground(Math.max(0, Math.min(h.w, b.x))) - b.r * 0.82);
  }
  function up() {
    if (!held) return;
    const a = trail[0], z = trail[trail.length - 1], k = a && z.now > a.now && performance.now() - z.now < 80 ? 1000 / (z.now - a.now) : 0;
    const cap = (v) => Math.max(-1700, Math.min(1700, v)), vx = k ? cap((z.x - a.x) * k) : 0, vy = k ? cap((z.y - a.y) * k) : 0;
    if (held.man) {
      const m = held.man;
      if (m.x < -12 || m.x > h.w + 12) men.splice(men.indexOf(m), 1);
      else { m.fall = 0; m.x = Math.max(8, Math.min(h.w - 8, m.x)); if (Math.abs(vx) > 250) m.wobV = Math.sign(vx) * 2; }
      if (m.done) { keep(); tell(); }
    } else {
      const b = held.ball;
      Object.assign(b, { vx, vy, age: 0 });
      if (Math.hypot(vx, vy) > 420 || !stack(b, true)) balls.push(b);
    }
    held = null;
  }
  /** Double-clic : le bonhomme se défait en trois boules. */
  function dbl(x, y) {
    const o = hit(x, y);
    if (!o || !o.man || !o.man.done) return;
    parts(o.man).forEach((p, i) => { balls.push({ x: p.x, y: p.y, r: p.r, a: 0, vx: [-60, 150, -190][i], vy: -90 * i, age: 0, alone: 1.6 }); puff(p.x, p.y, 8); });
    men.splice(men.indexOf(o.man), 1);
    keep(); tell();
  }

  /* ---------- le temps passe ---------- */
  function hurt(m, b) {
    const dir = Math.sign(b.vx) || 1;
    m.wobV = (m.wobV || 0) + dir * 2.6;
    m.ouch = 1.1;
    if (m.done && !m.hop) m.hopV = -260;
    m.spin = dir;
  }
  function stepBall(b, dt) {
    b.age += dt;
    b.alone = Math.max(0, (b.alone || 0) - dt);
    b.vy += 1500 * dt;
    const n = Math.max(1, Math.ceil((Math.hypot(b.vx, b.vy) * dt) / 9)), s = dt / n;
    for (let i = 0; i < n && !b.dead; i++) {
      b.x += b.vx * s; b.y += b.vy * s;
      const v = Math.hypot(b.vx, b.vy);
      // boutons, logo, sapin
      if (v > 260 && b.age > 0.03) {
        const inside = (q, m = 0) => b.x > q.x - m && b.x < q.x + q.w + m && b.y > q.y - m && b.y < q.y + q.h + m;
        const btn = h.buttons.findIndex((q) => inside(q));
        if (btn >= 0) { caps[btn] = Math.min(9, caps[btn] + 3); splat(b, true); return; }
        if (h.logo && Math.hypot(b.x - h.logo.x - h.logo.w / 2, b.y - h.logo.y - h.logo.h / 2) < h.logo.w * 0.42) { h.knock(Math.sign(b.vx) || 1); splat(b, true); return; }
        if (tree && Math.abs(b.x - tree.x) < tree.s * 0.3 * Math.min(1, (b.y - tree.y + tree.s) / tree.s) && b.y > tree.y - tree.s && b.y < tree.y) { shakeTree(); splat(b); return; }
        if (sleigh && !sleigh.wait && Math.abs(b.x - sleigh.x - 60) < 120 && Math.abs(b.y - sleighY(sleigh.x)) < 26) { sleigh.bump = 1; dropGift(sleigh.x); splat(b); return; }
      }
      if (!b.alone && stack(b, false)) { b.dead = true; return; }
      for (const m of men) {
        const p = parts(m).find((q) => Math.hypot(q.x - b.x, q.y - b.y) < q.r + b.r * 0.8);
        if (!p || b.alone) continue;
        if (b.r < SMALL || v > 900) { hurt(m, b); splat(b); return; }
        const dir = Math.sign(b.x - p.x) || 1; // grosse boule contre un tas : elle rebondit doucement
        b.x = p.x + dir * (p.r + b.r * 0.8); b.vx = dir * Math.abs(b.vx) * 0.35;
        if (v > 200) m.wobV = (m.wobV || 0) - dir;
      }
      if (b.r >= SMALL) { if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.4; } if (b.x > h.w - b.r) { b.x = h.w - b.r; b.vx = -Math.abs(b.vx) * 0.4; } }
      else if (b.x < -40 || b.x > h.w + 40) { b.dead = true; return; }
      const floor = ground(Math.max(0, Math.min(h.w, b.x))) - b.r * 0.82;
      if (b.y >= floor) {
        if (b.r < SMALL && v > 430) { dig(b.x, 12, -5); splat(b); return; }
        b.y = floor;
        if (b.vy > 220) puff(b.x, floor + b.r * 0.8, Math.min(10, b.r / 3), 0.7);
        b.vy = b.vy > 160 ? -b.vy * 0.22 : 0;
        b.vx *= Math.exp(-(b.r < SMALL ? 3.2 : 4.5) * s);
        b.a += (b.vx * s) / b.r;
        if (Math.abs(b.vx) < 14 && b.vy === 0) {
          b.vx = 0;
          if (b.r >= SMALL && !b.alone) { men.push({ x: b.x, r: [b.r], a: b.a }); b.dead = true; tell(); return; }
          if (b.age > 25) { b.r -= dt * 1.5; if (b.r < 2) b.dead = true; }
        }
      }
    }
  }
  const sleighY = (x) => Math.max(46, h.h * 0.15) + Math.sin(x * 0.008) * 14;
  function dropGift(x) { gifts.push({ x: x + 10, y: sleighY(x) + 12, vy: 0, vx: 60, c: pick(["#d8303a", "#2f9e5f", "#3d7de0", "#9b5de5"]), a: 0 }); if (gifts.length > 6) gifts.shift(); }
  function step(dt) {
    t += dt;
    const m = h.mouse;
    if (m.in && lastX != null && !held) wind += Math.max(-60, Math.min(60, (m.x - lastX) * 0.5)) * 0.12;
    lastX = m.in ? m.x : null;
    wind *= Math.exp(-0.9 * dt);
    if (!h.still) {
      for (const f of flakes) {
        f.y += (20 + 46 * f.z) * dt;
        f.x += (Math.sin(t * 0.8 + f.ph) * 9 + 7 + wind * f.z * 3) * dt;
        f.a += f.va * dt;
        if (f.y > ground(Math.max(0, Math.min(h.w, f.x))) + 3 || f.x < -60 || f.x > h.w + 60) Object.assign(f, flake(-8));
      }
      for (let i = 0; i < depth.length; i++) depth[i] += (34 - depth[i]) * dt * 0.022; // la neige recouvre les traces
      caps = caps.map((c) => Math.min(9, c + dt * 0.14));
    }
    for (const b of balls) stepBall(b, dt);
    for (const p of bits) { p.vy += 620 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt * 1.25; }
    for (const s of stuck) { s.life -= dt / 11; s.y += dt * (1 - s.life) * 7; }
    for (const g of gifts) if (!g.rest) { g.vy = Math.min(150, g.vy + 260 * dt); g.x += g.vx * dt; g.y += g.vy * dt; g.a = Math.sin(t * 3) * 0.16; const f = ground(Math.max(0, Math.min(h.w, g.x))) + 4; if (g.y >= f) { g.y = f; g.rest = true; g.a = 0.06; puff(g.x, f, 8, 0.7); } }
    for (const o of men) {
      o.wobV = ((o.wobV || 0) - (o.wob || 0) * 60 * dt) * Math.exp(-3.4 * dt);
      o.wob = (o.wob || 0) + o.wobV * dt;
      if (Math.abs(o.wob) < 0.002 && Math.abs(o.wobV) < 0.02) o.wob = o.wobV = 0;
      o.ouch = Math.max(0, (o.ouch || 0) - dt);
      if (o.hopV) { o.hop = (o.hop || 0) + o.hopV * dt; o.hopV += 900 * dt; if (o.hop > 0) o.hop = o.hopV = 0; }
      if (o.lift > 0 && !(held && held.man === o)) { o.fall = (o.fall || 0) + 1500 * dt; o.lift -= o.fall * dt; if (o.lift <= 0) { o.lift = 0; puff(o.x, ground(o.x), 12); o.wobV += 1.4; } }
    }
    treeShake = Math.max(0, treeShake - dt * 1.4);
    if (sleigh) {
      if (sleigh.wait > 0) sleigh.wait = Math.max(0, sleigh.wait - dt);
      else {
        sleigh.x += 210 * dt;
        sleigh.bump = Math.max(0, (sleigh.bump || 0) - dt * 2);
        if (sleigh.drop.length && sleigh.x > h.w * sleigh.drop[0]) { sleigh.drop.shift(); dropGift(sleigh.x); }
        if (Math.random() < dt * 40) bits.push({ x: sleigh.x + R(-20, 20), y: sleighY(sleigh.x) + 14, vx: R(-20, 5), vy: R(-20, 20), r: R(1, 2.4), life: 1, star: true });
        if (sleigh.x > h.w + 60) sleigh = null;
      }
    }
    for (const a of [balls, gifts]) for (let i = a.length - 1; i >= 0; i--) if (a[i].dead) a.splice(i, 1);
    for (const a of [bits, stuck]) for (let i = a.length - 1; i >= 0; i--) if (a[i].life <= 0) a.splice(i, 1);
    if (balls.length > 24) balls.shift();
  }
  const busy = () => !!(held || balls.length || bits.length || stuck.length || treeShake || men.some((m) => m.wob || m.wobV || m.lift || m.hop || m.ouch || t - m.born < 1) || gifts.some((g) => !g.rest));

  /* ---------- dessin ---------- */
  function drawBall(c, x, y, r, a = 0) {
    const g = c.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
    g.addColorStop(0, P.ball[0]); g.addColorStop(0.55, P.ball[1]); g.addColorStop(1, P.ball[2]);
    c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    c.strokeStyle = P.out; c.lineWidth = 1; c.stroke();
    if (r > 9) { // grains qui tournent avec la boule
      c.strokeStyle = P.out; c.lineWidth = Math.max(1, r * 0.05); c.lineCap = "round";
      for (let i = 0; i < 5; i++) { const q = a + i * 1.31, d = r * (0.3 + ((i * 7) % 5) * 0.1); c.beginPath(); c.arc(x, y, d, q, q + 0.35); c.stroke(); }
    }
  }
  function drawMan(c, m) {
    const p = parts(m), grow = m.done ? Math.min(1, (t - m.born) * 2.2) : 0;
    c.fillStyle = h.dark ? "rgba(40,60,100,.25)" : "rgba(90,120,165,.22)";
    c.beginPath(); c.ellipse(m.x, ground(m.x) + 4, p[0].r * 1.15, p[0].r * 0.22, 0, 0, TAU); c.fill();
    if (grow) arms(c, m, p, grow);
    p.forEach((q) => drawBall(c, q.x, q.y, q.r, m.a || 0));
    if (!grow) return;
    const [, mid, top] = p, r = top.r, lx = h.mouse.in ? Math.max(-1, Math.min(1, (h.mouse.x - top.x) / 160)) : Math.sin(t * 0.5 + m.x) * 0.5, ly = h.mouse.in ? Math.max(-1, Math.min(1, (h.mouse.y - top.y) / 160)) : 0;
    const dot = (x, y, q) => { c.beginPath(); c.arc(x, y, Math.max(0.8, q * grow), 0, TAU); c.fill(); };
    c.fillStyle = "#23262e";
    for (let i = 0; i < 3; i++) dot(mid.x + lx * mid.r * 0.12, mid.y + (i - 0.6) * mid.r * 0.48, mid.r * 0.085);
    // visage tourné vers la souris
    const fx = top.x + lx * r * 0.24, fy = top.y + ly * r * 0.12;
    if (m.ouch) { // surpris
      c.strokeStyle = "#23262e"; c.lineWidth = Math.max(1.2, r * 0.1); c.lineCap = "round";
      for (const s of [-1, 1]) { const ex = fx + s * r * 0.34, ey = fy - r * 0.2, q = r * 0.13; c.beginPath(); c.moveTo(ex + s * q, ey - q); c.lineTo(ex - s * q, ey); c.lineTo(ex + s * q, ey + q); c.stroke(); }
      dot(fx, fy + r * 0.48, r * 0.15);
    } else {
      const blink = (t * 0.37 + m.x) % 1.6 < 0.05 && !h.still;
      if (blink) { c.fillRect(fx - r * 0.44, fy - r * 0.2, r * 0.2, 1.6); c.fillRect(fx + r * 0.24, fy - r * 0.2, r * 0.2, 1.6); }
      else { dot(fx - r * 0.34, fy - r * 0.2, r * 0.105); dot(fx + r * 0.34, fy - r * 0.2, r * 0.105); }
      for (let i = -2; i <= 2; i++) dot(fx + i * r * 0.17, fy + r * (0.5 - i * i * 0.045), r * 0.055);
    }
    const nx = fx + (lx >= 0 ? 1 : -1) * r * (0.35 + Math.abs(lx) * 0.55) * grow, ny = fy + r * 0.12 + ly * r * 0.12;
    c.fillStyle = "#f58a2c"; c.beginPath(); c.moveTo(fx, fy - r * 0.05); c.quadraticCurveTo((fx + nx) / 2, ny - r * 0.11, nx, ny); c.quadraticCurveTo((fx + nx) / 2, ny + r * 0.1, fx, fy + r * 0.2); c.arc(fx, fy + r * 0.075, r * 0.125, Math.PI / 2, -Math.PI / 2, lx >= 0); c.fill();
    // écharpe
    const col = m.look.scarf === "accent" ? h.accent : m.look.scarf, ny2 = top.y + r * 0.86, w = r * 0.86;
    c.fillStyle = col;
    c.beginPath(); c.ellipse((top.x + mid.x) / 2, ny2, w * grow, r * 0.23, 0, 0, TAU); c.fill();
    c.save(); c.translate((top.x + mid.x) / 2 - m.look.arm * w * 0.5, ny2); c.rotate(m.look.arm * (0.16 + Math.sin(t * 1.7) * 0.05 * (h.still ? 0 : 1)) + (m.wob || 0));
    c.beginPath(); c.roundRect(-r * 0.17, 0, r * 0.34, r * 0.95 * grow, r * 0.08); c.fill();
    c.fillStyle = "rgba(255,255,255,.45)"; c.fillRect(-r * 0.17, r * 0.62 * grow, r * 0.34, r * 0.1); c.restore();
    hat(c, m, top, r, grow, col);
  }
  function arms(c, m, p, grow) {
    const b = p[1], wave = m.look.arm, hover = h.mouse.in && Math.hypot(h.mouse.x - b.x, h.mouse.y - b.y) < b.r * 4;
    c.strokeStyle = h.dark ? "#8a6244" : "#75503a"; c.lineCap = "round"; c.lineWidth = Math.max(1.6, b.r * 0.1);
    for (const s of [-1, 1]) {
      const a = m.ouch ? -1.05 : s === wave && hover && !h.still ? -0.85 + Math.sin(t * 9) * 0.28 : -0.35;
      const L = b.r * 1.25 * grow, x0 = b.x + s * b.r * 0.8, y0 = b.y - b.r * 0.2, x1 = x0 + s * Math.cos(a) * L, y1 = y0 + Math.sin(a) * L;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1);
      for (const d of [-0.55, 0.5]) { const bx = x0 + (x1 - x0) * 0.72, by = y0 + (y1 - y0) * 0.72; c.moveTo(bx, by); c.lineTo(bx + s * Math.cos(a + d) * L * 0.3, by + Math.sin(a + d) * L * 0.3); }
      c.stroke();
    }
  }
  function hat(c, m, top, r, grow, col) {
    c.save();
    c.translate(top.x, top.y - r * 0.72 + (m.hop || 0) - (1 - grow) * 26);
    c.rotate(-0.1 + (m.wob || 0) * 0.8 + (m.hop || 0) * 0.006 * (m.spin || 1));
    c.globalAlpha = grow;
    const k = m.look.hat;
    if (k === 0) { // haut-de-forme
      const felt = h.dark ? "#4a5168" : "#23262e"; // visible aussi sur fond sombre
      c.fillStyle = felt; c.beginPath(); c.roundRect(-r * 0.56, -r * 0.98, r * 1.12, r * 1.05, r * 0.08); c.fill();
      c.fillStyle = col; c.fillRect(-r * 0.56, -r * 0.3, r * 1.12, r * 0.22);
      c.fillStyle = felt; c.beginPath(); c.roundRect(-r * 0.95, -r * 0.1, r * 1.9, r * 0.2, r * 0.1); c.fill();
      if (h.dark) { c.strokeStyle = "rgba(255,255,255,.22)"; c.lineWidth = 1; c.stroke(); }
    } else if (k === 1) { // bonnet de Noël
      c.fillStyle = "#d8303a"; c.beginPath(); c.moveTo(-r * 0.74, 0); c.quadraticCurveTo(-r * 0.5, -r * 1.15, r * 0.35, -r * 1.05); c.quadraticCurveTo(r * 0.95, -r * 0.95, r * 1.12, -r * 0.35); c.quadraticCurveTo(r * 0.7, -r * 0.62, r * 0.52, -r * 0.5); c.quadraticCurveTo(r * 0.7, -r * 0.25, r * 0.74, 0); c.fill();
      c.fillStyle = "#fff"; c.strokeStyle = P.out; c.lineWidth = 1;
      c.beginPath(); c.roundRect(-r * 0.86, -r * 0.14, r * 1.72, r * 0.3, r * 0.15); c.fill(); c.stroke();
      c.beginPath(); c.arc(r * 1.12, -r * 0.28, r * 0.2, 0, TAU); c.fill(); c.stroke();
    } else if (k === 2) { // bonnet à pompon
      c.fillStyle = col; c.beginPath(); c.arc(0, r * 0.02, r * 0.8, Math.PI, 0); c.fill();
      c.fillStyle = "rgba(0,0,0,.18)"; for (let i = -2; i <= 2; i++) c.fillRect(i * r * 0.28 - r * 0.03, -r * (0.74 - Math.abs(i) * 0.17), r * 0.06, r * 0.7);
      c.fillStyle = col; c.beginPath(); c.roundRect(-r * 0.86, -r * 0.14, r * 1.72, r * 0.28, r * 0.1); c.fill();
      c.fillStyle = "rgba(255,255,255,.35)"; c.fill();
      c.fillStyle = "#fff"; c.beginPath(); c.arc(0, -r * 0.88, r * 0.24, 0, TAU); c.fill();
    } else { // cache-oreilles
      c.strokeStyle = h.dark ? "#4a5168" : "#23262e"; c.lineWidth = r * 0.13; c.beginPath(); c.arc(0, r * 0.7, r * 1.04, Math.PI * 1.02, -0.06); c.stroke();
      c.fillStyle = col; for (const s of [-1, 1]) { c.beginPath(); c.ellipse(s * r * 1.02, r * 0.66, r * 0.24, r * 0.36, 0, 0, TAU); c.fill(); }
    }
    c.restore();
  }
  function drawTree(c) {
    const { x, y, s } = tree;
    c.save(); c.translate(x, y); c.rotate(Math.sin(t * 26) * 0.03 * treeShake);
    fir(c, 0, 0, s, h.dark ? "#2b5a4b" : "#4f8f78", P.cap);
    const hues = ["#ff5a5a", "#ffc83d", "#5aa9ff", "#d58bff", "#ffffff"];
    for (let i = 0; i < 17; i++) {
      const k = i / 17, row = Math.floor(k * 4), wy = -s * (0.1 + k * 0.72), ww = s * (0.29 - k * 0.27), px = Math.sin(i * 2.4) * ww;
      const on = h.still ? 0.8 : 0.55 + 0.45 * Math.sin(t * 2.2 + i * 1.7 + row);
      c.fillStyle = szA(hues[i % 5], 0.22 * on); c.beginPath(); c.arc(px, wy, s * 0.042, 0, TAU); c.fill();
      c.fillStyle = szA(hues[i % 5], 0.45 + 0.55 * on); c.beginPath(); c.arc(px, wy, s * 0.017, 0, TAU); c.fill();
    }
    star(c, 0, -s * 1.045, s * 0.07, "#ffd34d", h.still ? 0 : Math.sin(t) * 0.12);
    c.restore();
  }
  function star(c, x, y, r, col, a) { c.fillStyle = col; c.beginPath(); for (let i = 0; i < 10; i++) { const q = a - Math.PI / 2 + (i * Math.PI) / 5, d = i % 2 ? r * 0.45 : r; c.lineTo(x + Math.cos(q) * d, y + Math.sin(q) * d); } c.fill(); }
  function drawSleigh(c) {
    const x = sleigh.x, y = sleighY(x), wood = h.dark ? "#b98d66" : "#7d5638";
    const deer = (dx, nose) => {
      const px = x + dx, py = sleighY(px), run = Math.sin(t * 11 + dx) * 4;
      c.strokeStyle = c.fillStyle = wood; c.lineCap = "round"; c.lineWidth = 2;
      c.beginPath(); c.ellipse(px, py, 11, 5, -0.08, 0, TAU); c.fill();
      c.beginPath(); for (const [lx, d] of [[-8, 1], [-6, -1], [7, -1], [9, 1]]) { c.moveTo(px + lx, py + 3); c.lineTo(px + lx + run * d, py + 13); } c.moveTo(px + 9, py - 2); c.lineTo(px + 14, py - 10); c.stroke();
      c.beginPath(); c.ellipse(px + 17, py - 11, 5, 3, 0.3, 0, TAU); c.fill();
      c.lineWidth = 1.3; c.beginPath(); c.moveTo(px + 14, py - 13); c.lineTo(px + 10, py - 22); c.moveTo(px + 12, py - 18); c.lineTo(px + 16, py - 22); c.moveTo(px + 15, py - 14); c.lineTo(px + 17, py - 22); c.stroke();
      if (nose) { c.fillStyle = "rgba(255,70,70,.3)"; c.beginPath(); c.arc(px + 22, py - 10, 6, 0, TAU); c.fill(); c.fillStyle = "#ff4646"; c.beginPath(); c.arc(px + 22, py - 10, 2.4, 0, TAU); c.fill(); }
    };
    c.strokeStyle = h.accent; c.lineWidth = 1.2; c.beginPath(); c.moveTo(x + 26, y + 2); for (const d of [62, 98, 134]) c.lineTo(x + d, sleighY(x + d) - 3); c.stroke();
    deer(62); deer(98); deer(134, true);
    c.save(); c.translate(x, y + Math.sin((sleigh.bump || 0) * 9) * 7); c.rotate(-0.04);
    c.fillStyle = "#8a5a33"; c.beginPath(); c.arc(-13, -10, 13, 0, TAU); c.fill(); // sac
    c.fillStyle = "#d8303a"; c.beginPath(); c.arc(9, -9, 9, 0, TAU); c.fill(); // Père Noël
    c.fillStyle = "#f3c7a5"; c.beginPath(); c.arc(11, -20, 5.5, 0, TAU); c.fill();
    c.fillStyle = "#fff"; c.beginPath(); c.arc(12, -16, 5, 0, Math.PI); c.fill();
    c.fillStyle = "#d8303a"; c.beginPath(); c.moveTo(5, -23); c.quadraticCurveTo(8, -34, -3, -33); c.lineTo(17, -23); c.fill();
    c.fillStyle = "#fff"; c.fillRect(4, -25, 14, 3.4); c.beginPath(); c.arc(-3, -32, 2.8, 0, TAU); c.fill();
    c.fillStyle = "#b3222c"; c.beginPath(); c.moveTo(-28, -12); c.quadraticCurveTo(-26, 7, -12, 8); c.lineTo(18, 8); c.quadraticCurveTo(27, 6, 28, -7); c.quadraticCurveTo(16, 0, 4, -4); c.quadraticCurveTo(-16, -4, -28, -12); c.fill();
    c.strokeStyle = "#ffd34d"; c.lineWidth = 2; c.beginPath(); c.moveTo(-24, 14); c.lineTo(24, 14); c.quadraticCurveTo(33, 13, 32, 5); c.moveTo(-12, 8); c.lineTo(-13, 14); c.moveTo(14, 8); c.lineTo(15, 14); c.stroke();
    c.restore();
  }
  function back(c) {
    c.drawImage(layer, 0, 0, h.w, h.h);
    if (sleigh && !sleigh.wait) drawSleigh(c);
    // flocons
    for (const f of flakes) {
      if (f.big) {
        c.save(); c.translate(f.x, f.y); c.rotate(f.a); c.strokeStyle = `rgba(${P.flake},.85)`; c.lineWidth = 1.1; c.beginPath();
        for (let i = 0; i < 6; i++) { c.rotate(TAU / 6); c.moveTo(0, 0); c.lineTo(0, -6); c.moveTo(0, -3.6); c.lineTo(1.9, -5.3); c.moveTo(0, -3.6); c.lineTo(-1.9, -5.3); }
        c.stroke(); c.restore();
      } else { c.fillStyle = `rgba(${P.flake},${(0.25 + f.z * 0.6).toFixed(2)})`; c.beginPath(); c.arc(f.x, f.y, f.r, 0, TAU); c.fill(); }
    }
    drawTree(c);
    // neige au sol
    const g = c.createLinearGradient(0, h.h - 80, 0, h.h);
    g.addColorStop(0, P.snow[0]); g.addColorStop(1, P.snow[1]);
    c.fillStyle = g; c.beginPath(); c.moveTo(0, h.h);
    for (let i = 0; i < base.length; i++) c.lineTo(i * COL, base[i] - depth[i]);
    c.lineTo(h.w + COL, h.h); c.fill();
    c.strokeStyle = P.edge; c.lineWidth = 1.5; c.beginPath();
    for (let i = 0; i < base.length; i++) c[i ? "lineTo" : "moveTo"](i * COL, base[i] - depth[i]);
    c.stroke();
    for (const q of gifts) {
      c.save(); c.translate(q.x, q.y); c.rotate(q.a);
      c.fillStyle = q.c; c.beginPath(); c.roundRect(-13, -22, 26, 22, 3); c.fill();
      c.fillStyle = "#ffd34d"; c.fillRect(-2.5, -22, 5, 22); c.fillRect(-13, -14, 26, 4);
      c.strokeStyle = "#ffd34d"; c.lineWidth = 2.4; c.beginPath(); c.ellipse(-5, -25, 5, 3, 0.4, 0, TAU); c.ellipse(5, -25, 5, 3, -0.4, 0, TAU); c.stroke();
      c.restore();
    }
    for (const m of men) if (!(held && held.man === m)) drawMan(c, m);
    // guirlande
    c.strokeStyle = h.dark ? "rgba(255,255,255,.22)" : "rgba(60,50,30,.3)"; c.lineWidth = 1.5; c.beginPath(); c.moveTo(0, 4);
    const L = h.w / bulbs.spans; for (let s = 0; s < bulbs.spans; s++) c.quadraticCurveTo((s + 0.5) * L, 56, (s + 1) * L, 4);
    c.stroke();
    for (const b of bulbs) {
      const on = h.still ? 0.85 : 0.6 + 0.4 * Math.sin(t * 1.8 + b.ph);
      c.fillStyle = szA(b.c, 0.17 * on); c.beginPath(); c.arc(b.x, b.y + 6, 11, 0, TAU); c.fill();
      c.fillStyle = szA(b.c, 0.4 + 0.6 * on); c.beginPath(); c.ellipse(b.x, b.y + 6, 3.4, 4.8, 0, 0, TAU); c.fill();
    }
  }
  function front(c) {
    // neige posée sur les boutons
    h.buttons.forEach((q, i) => {
      const d = caps[i];
      if (!(d > 0.8)) return;
      c.fillStyle = P.ball[0]; c.strokeStyle = P.edge; c.lineWidth = 1;
      c.beginPath(); c.moveTo(q.x + 5, q.y + 2.5);
      const n = Math.max(3, Math.round(q.w / 26)), w = (q.w - 10) / n;
      for (let k = 0; k < n; k++) c.quadraticCurveTo(q.x + 5 + (k + 0.5) * w, q.y - d * (1.25 + ((k * 7) % 3) * 0.22), q.x + 5 + (k + 1) * w, k === n - 1 ? q.y + 2.5 : q.y - d * 0.55);
      c.quadraticCurveTo(q.x + q.w / 2, q.y + 3.5, q.x + 5, q.y + 2.5); c.fill(); c.stroke();
    });
    for (const s of stuck) {
      c.globalAlpha = Math.min(1, s.life * 2.5);
      c.fillStyle = P.ball[1]; c.beginPath(); c.arc(s.x, s.y, s.r * 0.8, 0, TAU);
      for (const d of s.dots) { const x = s.x + Math.cos(d.a) * d.d * s.r, y = s.y + Math.sin(d.a) * d.d * s.r; c.moveTo(x + d.r * s.r, y); c.arc(x, y, d.r * s.r, 0, TAU); }
      c.fill();
      c.fillStyle = P.ball[0]; c.beginPath(); c.arc(s.x - s.r * 0.15, s.y - s.r * 0.18, s.r * 0.45, 0, TAU); c.fill();
      c.globalAlpha = 1;
    }
    for (const b of balls) drawBall(c, b.x, b.y, b.r, b.a);
    if (held) { if (held.man) drawMan(c, held.man); else drawBall(c, held.ball.x, held.ball.y, held.ball.r, held.ball.a); }
    for (const p of bits) {
      c.globalAlpha = Math.max(0, Math.min(1, p.life));
      if (p.star) star(c, p.x, p.y, p.r * 1.6, "#ffd34d", p.x * 0.1);
      else if (p.c) { c.fillStyle = p.c; c.fillRect(p.x, p.y, p.r * 1.5, p.r); }
      else { c.fillStyle = h.dark ? "#fff" : "#b9cde8"; c.beginPath(); c.arc(p.x, p.y, p.r, 0, TAU); c.fill(); }
    }
    c.globalAlpha = 1;
  }
  return {
    resize, step, back, front, busy, down, move, up, dbl,
    over: (x, y) => { const o = hit(x, y); return !o ? null : o.gift || o.tree ? "hand" : "grab"; },
    /** Bouton survolé : la neige posée dessus tombe. */
    shake(i) { const q = h.buttons[i]; if (!q || !(caps[i] > 1.5)) return; for (let k = 0; k < 12; k++) bits.push({ x: q.x + R(4, q.w - 4), y: q.y, vx: R(-40, 40), vy: R(-70, 0), r: R(1.2, 3), life: 1 }); caps[i] = 0; },
    /** Un bonhomme tout fait (commande de la palette). */
    build() { const m = { x: R(h.w * 0.25, h.w * 0.75), r: [maxR() * R(0.8, 0.95), maxR() * R(0.6, 0.7), maxR() * R(0.42, 0.5)] }; men.push(m); finish(m); },
    state: { men, balls, gifts, stuck, ground, parts, get depth() { return depth; }, get held() { return held; }, get sleigh() { return sleigh; }, get caps() { return caps; } },
  };
}
