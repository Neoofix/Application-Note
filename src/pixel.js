/* ================== Pixel art des décors de saison ==================
   Tout est dessiné sur une petite toile (1 case = `pxSize` pixels d'écran) agrandie sans lissage :
   aplats, palette limitée, trames de points. Pas de dégradé, pas de halo. */

const PX_PAL = {
  K: "#1b1f2b", k: "#3a4154", H: "#5a6684", h: "#3d475f", W: "#ffffff", w: "#cfdcec", s: "#9fb4d0",
  R: "#c8373c", r: "#8f2430", G: "#3f7d4e", g: "#28563c", Y: "#f2c14e", y: "#c98f2c", O: "#e8823a", o: "#b35a22",
  B: "#94673f", b: "#5f4029", C: "#e9b98f", U: "#4f83c4", u: "#35598c", P: "#46566a", p: "#2c3847", E: "#8a9180", e: "#626a5c",
};
const pxCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };
/** Dessin écrit en lettres (`PX_PAL`, « . » = vide) → petite toile. */
function pxSprite(rows, pal = {}) {
  const c = pxCanvas(Math.max(...rows.map((r) => r.length)), rows.length), x = c.getContext("2d");
  rows.forEach((r, j) => [...r].forEach((ch, i) => { const col = pal[ch] || PX_PAL[ch]; if (col) { x.fillStyle = col; x.fillRect(i, j, 1, 1); } }));
  return c;
}
function pxFlip(s) { const c = pxCanvas(s.width, s.height), x = c.getContext("2d"); x.translate(s.width, 0); x.scale(-1, 1); x.drawImage(s, 0, 0); return c; }
/** Le même dessin tourné, case par case (reste net). */
function pxTurn(s, a) {
  const n = Math.ceil(Math.hypot(s.width, s.height)) + 1, c = pxCanvas(n, n), x = c.getContext("2d");
  const src = (s.bits ||= s.getContext("2d").getImageData(0, 0, s.width, s.height)), out = x.createImageData(n, n), cos = Math.cos(a), sin = Math.sin(a);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const u = i - (n - 1) / 2, v = j - (n - 1) / 2, sx = Math.round(u * cos + v * sin + (s.width - 1) / 2), sy = Math.round(-u * sin + v * cos + (s.height - 1) / 2);
    if (sx < 0 || sy < 0 || sx >= s.width || sy >= s.height) continue;
    const q = (sy * s.width + sx) * 4; out.data.set(src.data.subarray(q, q + 4), (j * n + i) * 4);
  }
  x.putImageData(out, 0, 0);
  return c;
}
/** Le même dessin en SVG (chapeaux posés sur le logo). */
function pxSvg(rows, pal = {}) {
  let out = "";
  rows.forEach((r, j) => { for (let i = 0; i < r.length;) { let n = 1; while (r[i + n] === r[i]) n++; const col = pal[r[i]] || PX_PAL[r[i]]; if (col) out += `<rect x="${i}" y="${j}" width="${n}" height="1" fill="${col}"/>`; i += n; } });
  return `<svg viewBox="0 0 ${Math.max(...rows.map((r) => r.length))} ${rows.length}" shape-rendering="crispEdges" aria-hidden="true">${out}</svg>`;
}
const PX_BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const pxB = (x, y) => PX_BAYER[(y & 3) * 4 + (x & 3)];
/** Ciel en bandes tramées : `cols` du haut vers le bas, null = transparent. */
function pxSky(c, W, y0, y1, cols) {
  const n = cols.length - 1;
  for (let y = Math.max(0, Math.floor(y0)); y < y1; y++) {
    const v = Math.max(0, (y - y0) / (y1 - y0)) * n, k = Math.min(n - 1, Math.floor(v)), f = Math.max(0, Math.min(1, (v - k - 0.3) / 0.7)); // aplat, puis trame
    if (cols[k]) { c.fillStyle = cols[k]; c.fillRect(0, y, W, 1); }
    if (f <= 0) continue;
    c.fillStyle = cols[k + 1];
    if (f >= 1) c.fillRect(0, y, W, 1); else for (let x = 0; x < W; x++) if (pxB(x, y) < f) c.fillRect(x, y, 1, 1);
  }
}
function pxLine(c, x0, y0, x1, y1, w = 1) {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))), o = Math.floor(w / 2);
  for (let i = 0; i <= n; i++) c.fillRect(Math.round(x0 + ((x1 - x0) * i) / n) - o, Math.round(y0 + ((y1 - y0) * i) / n) - o, w, w);
}
function pxDisc(c, cx, cy, r) { for (let y = Math.ceil(cy - r); y <= cy + r; y++) { const d = Math.round(Math.sqrt(Math.max(0, r * r - (y - cy) ** 2))); c.fillRect(Math.round(cx) - d, y, d * 2 + 1, 1); } }
/** Toit, chapeau de tour : triangle en escalier, pointe en haut. */
function pxTri(c, cx, top, half, hh) { for (let j = 0; j < hh; j++) { const d = Math.round((half * (j + 1)) / hh); c.fillRect(cx - d, top + j, d * 2 + 1, 1); } }
/** Colline : colonnes d'une case. */
function pxHill(c, W, H, at, col) { c.fillStyle = col; for (let x = 0; x < W; x++) { const y = Math.round(at(x)); c.fillRect(x, y, 1, H - y); } }
/** Sapin (pied en x, y) : `cols` = [clair, moyen, sombre, neige ou null]. */
function pxFir(c, x, y, h, cols) {
  const n = h > 26 ? 5 : h > 14 ? 4 : 3, trunk = Math.max(1, Math.round(h * 0.09)), th = (h - trunk) / (1 + (n - 1) * 0.68);
  c.fillStyle = PX_PAL.b; c.fillRect(x - (h > 20 ? 1 : 0), y - trunk, h > 20 ? 3 : 1, trunk);
  for (let t = n - 1; t >= 0; t--) {
    const top = y - h + t * th * 0.68, rows = Math.round(th);
    for (let j = 0; j < rows; j++) {
      const half = Math.round(j * (0.42 + 0.09 * t) + t * 0.35), yy = Math.round(top + j), last = j === rows - 1;
      for (let i = -half; i <= half; i++) {
        if (last && (i + t) % 3 === 0) continue; // bord en dents
        const snow = cols[3] && ((j >= rows - 2 && Math.abs(i) > half * 0.55 && (i + j) % 4) || (j < 2 && t === 0) || (j === rows - 3 && Math.abs(i) >= half - 1));
        c.fillStyle = snow ? cols[3] : i < -half * 0.25 ? cols[0] : i > half * 0.4 ? cols[2] : cols[1];
        c.fillRect(x + i, yy, 1, 1);
      }
    }
  }
}
/** Petite toile d'un décor : `fit(h)` à chaque taille, `blit` pour l'agrandir sans lissage. */
function pxScreen() {
  const s = {
    px: 4, W: 1, H: 1, oy: 0, cv: pxCanvas(1, 1), c: null,
    fit(h) {
      s.px = Math.max(4, Math.ceil(h.w / 640), Math.ceil(h.h / 320));
      s.W = Math.ceil(h.w / s.px); s.H = Math.ceil(h.h / s.px); s.oy = h.h - s.H * s.px;
      if (s.cv.width !== s.W || s.cv.height !== s.H) { s.cv.width = s.W; s.cv.height = s.H; }
      s.c = s.cv.getContext("2d");
    },
    clear() { s.c.globalAlpha = 1; s.c.clearRect(0, 0, s.W, s.H); return s.c; },
    blit(ctx) { ctx.imageSmoothingEnabled = false; ctx.drawImage(s.cv, 0, s.oy, s.W * s.px, s.H * s.px); },
  };
  return s;
}
const pxGrey = (hex, k) => "#" + [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k))).toString(16).padStart(2, "0")).join("");
