/* ================== Physique des décors de saison ==================
   Moteur Matter.js (vendor/matter, licence MIT), chargé seulement quand un décor s'affiche.
   Une case de dessin = `PHY` unités du moteur. Les corps sont faits d'après les cases pleines d'un dessin. */
const PHY = 4;
let phyWait = null;
function phyLoad() {
  if (window.Matter) return Promise.resolve();
  return (phyWait ||= new Promise((ok, ko) => {
    const s = document.createElement("script");
    s.src = "vendor/matter/matter.min.js";
    s.onload = ok;
    s.onerror = () => { phyWait = null; s.remove(); ko(new Error("Le moteur physique est introuvable.")); };
    document.head.appendChild(s);
  }));
}
/** (x, y) tourné de `a`. */
const phyRot = (x, y, a) => { const c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };
/** Angle ramené entre -π et π. */
const phyAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** Cases pleines d'un petit dessin. */
function phyCells(cv) {
  const d = (cv.bits ||= cv.getContext("2d").getImageData(0, 0, cv.width, cv.height)).data, out = [];
  for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) if (d[(y * cv.width + x) * 4 + 3]) out.push([x, y]);
  return out;
}
/** Cases → rectangles [x, y, l, h], par colonnes regroupées. */
function phyRects(cells) {
  const cols = new Map(), out = [];
  for (const [x, y] of cells) { if (!cols.has(x)) cols.set(x, []); cols.get(x).push(y); }
  let open = new Map(), last = null;
  for (const x of [...cols.keys()].sort((a, b) => a - b)) {
    const ys = cols.get(x).sort((a, b) => a - b), now = new Map();
    for (let i = 0; i < ys.length;) { let n = 1; while (ys[i + n] === ys[i] + n) n++; const k = ys[i] + "," + n, r = last === x - 1 && open.get(k); if (r) { r[2]++; now.set(k, r); } else { const q = [x, ys[i], 1, n]; out.push(q); now.set(k, q); } i += n; }
    open = now; last = x;
  }
  return out;
}
/** Contour convexe des cases (unités du moteur). */
function phyHull(cells) {
  const p = [];
  for (const [x, y] of cells) p.push([x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]);
  p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (q) => { const o = []; for (const c of q) { while (o.length > 1) { const [a, b] = o.slice(-2); if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) break; o.pop(); } o.push(c); } o.pop(); return o; };
  return [...half(p), ...half(p.reverse())].map(([x, y]) => ({ x: x * PHY, y: y * PHY }));
}
/** Corps plein (contour convexe) ou creux / biscornu (`exact` : rectangles). Position = centre de gravité. */
function phyBody(cells, opt = {}, exact = false) {
  const { Bodies, Body, Vertices } = Matter;
  if (!exact) { const v = phyHull(cells), c = Vertices.centre(v); return Body.create({ position: c, vertices: v, ...opt }); }
  const parts = phyRects(cells).map(([x, y, w, h]) => Bodies.rectangle((x + w / 2) * PHY, (y + h / 2) * PHY, w * PHY, h * PHY, { ...opt, isStatic: false }));
  if (parts.length > 1) return Body.create({ ...opt, parts });
  if (opt.isStatic) Body.setStatic(parts[0], true);
  return parts[0];
}
/** Un monde : pas fixe de 1/120 s, corps au repos endormis (plus aucun calcul ni tremblement). */
function phyWorld() {
  const { Engine, Composite, Sleeping, Events } = Matter;
  const e = Engine.create({ enableSleeping: true, positionIterations: 10, velocityIterations: 8, constraintIterations: 4 });
  e.gravity.scale = 0.00132;
  const DT = 1000 / 120;
  let acc = 0;
  return {
    e,
    add: (b) => Composite.add(e.world, b), remove: (b) => Composite.remove(e.world, b),
    get bodies() { return e.world.bodies; },
    step(dt, before) { acc = Math.min(acc + dt * 1000, 50); while (acc >= DT) { before?.(); Engine.update(e, DT); acc -= DT; } },
    wake(test) { for (const b of e.world.bodies) if (!b.isStatic && b.isSleeping && (!test || test(b))) Sleeping.set(b, false); },
    awake: () => e.world.bodies.some((b) => !b.isStatic && !b.isSleeping),
    /** Choc entre deux corps : `fn(a, b, force, x, y)`, force = vitesse d'approche (cases par seconde). */
    onHit(fn) {
      Events.on(e, "collisionStart", (ev) => {
        for (const { bodyA, bodyB, collision: c } of ev.pairs) {
          const a = bodyA.parent, b = bodyB.parent, p = phySpeed(a), q = phySpeed(b), v = Math.abs((p[0] - q[0]) * c.normal.x + (p[1] - q[1]) * c.normal.y), s = c.supports[0] || a.position;
          fn(a, b, v, s.x / PHY, s.y / PHY);
        }
      });
    },
  };
}
/** Vitesse en cases par seconde ↔ moteur. */
const phyPush = (b, vx, vy, w) => { Matter.Body.setVelocity(b, { x: vx * PHY / 60, y: vy * PHY / 60 }); if (w != null) Matter.Body.setAngularVelocity(b, w / 60); };
const phySpeed = (b) => { const v = Matter.Body.getVelocity(b); return [v.x * 60 / PHY, v.y * 60 / PHY]; }; // `b.velocity` est par pas de calcul pendant un choc
