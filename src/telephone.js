"use strict";
/* ================== Téléphone : QR code, notes et photos dans les deux sens ==================
   Serveur local et page du téléphone : src-tauri/src/telephone.rs, src-tauri/telephone/page.html.
   Ici : le QR code, la fenêtre, la note préparée pour le téléphone et le rangement de ce qui arrive.
   La fenêtre « Partager » qui s'en sert : partage.js ; donné aux extensions par `notes.phone` (ext-plus.js). */

/* ---------- QR code façon Notes ---------- */

/**
 * Couleurs du QR code d'après le thème et la couleur principale des Paramètres (thèmes des extensions compris).
 * Toujours foncé sur clair, avec un fort contraste : beaucoup de téléphones ne lisent pas l'inverse.
 */
function qrColors() {
  const probe = document.createElement("i");
  probe.style.display = "none";
  persoRoot.appendChild(probe); // sur <html> : couleurs opaques même en fenêtre transparente
  const read = (v, or) => { probe.style.color = ""; probe.style.color = `var(${v})`; return persoCssRgb(getComputedStyle(probe).color) || or; };
  const accent = read("--accent", [255, 207, 63]), bg = read("--bg", [20, 20, 22]), text = read("--text", [29, 27, 22]);
  probe.remove();
  const mix = (a, b, k) => a.map((v, i) => v * (1 - k) + b[i] * k);
  // papier : blanc à peine teinté ; encre : la couleur la plus foncée du thème, un peu teintée elle aussi
  const paper = mix([255, 255, 255], accent, 0.07);
  const dark = (rgb, want) => { let c = rgb; for (let i = 0; i < 60 && persoContrast(c, paper) < want; i++) c = c.map((v) => v * 0.93); return c; };
  const ink = dark(mix(persoLum(bg) < persoLum(text) ? bg : text, accent, 0.12), 13);
  return { paper: persoHex(paper), ink: persoHex(ink), eye: persoHex(dark(accent, 7.5)), accent: persoHex(accent) };
}
/** Hasard stable : le même QR code a toujours les mêmes épines. */
const qrHash = (x, y) => ((x * 73856093) ^ (y * 19349663)) >>> 0;
/**
 * Dessine un QR code (`bits` : « 1 » = case noire, ligne par ligne ; `n` cases de côté) : cases reliées, coins
 * coupés, pointes au bout des traits, épines sur les côtés, logo de Notes au milieu. Le centre de chaque case garde
 * sa couleur : c'est ce que lisent les téléphones (vérifié avec ZXing et jsQR).
 */
function qrArt(bits, n, logo = "assets/logo.png", col = qrColors()) {
  const eye = (x, y) => (x < 7 || x >= n - 7) && y < 7 || x < 7 && y >= n - 7;
  const mid = (n - 1) / 2, hole = 4.4;
  const out = (x, y) => Math.abs(x - mid) + Math.abs(y - mid) < hole * 1.45 && Math.abs(x - mid) < hole && Math.abs(y - mid) < hole;
  const on = (x, y) => x >= 0 && y >= 0 && x < n && y < n && bits[y * n + x] === "1" && !eye(x, y) && !out(x, y);
  // lignes pointillées et petit repère : les lecteurs s'y calent, elles restent presque carrées
  const guide = (x, y) => x === 6 || y === 6 || (n > 21 && Math.abs(x - (n - 7)) <= 2 && Math.abs(y - (n - 7)) <= 2);
  const f = (v) => +v.toFixed(2);
  const turn = (s, [x, y]) => (s === 0 ? [x, y] : s === 1 ? [-y, x] : s === 2 ? [-x, -y] : [y, -x]);
  let d = "";
  const poly = (cx, cy, pts) => { d += "M" + pts.map(([x, y]) => `${f(cx + x)} ${f(cy + y)}`).join("L") + "z"; };
  const four = (pts) => [0, 1, 2, 3].flatMap((s) => pts.map((p) => turn(s, p)));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!on(x, y)) continue;
    const cx = x + 0.5, cy = y + 0.5, h = qrHash(x, y), g = guide(x, y);
    // voisines : haut, droite, bas, gauche
    const v = [on(x, y - 1), on(x + 1, y), on(x, y + 1), on(x - 1, y)], many = v.filter(Boolean).length;
    if (!many) { poly(cx, cy, g ? four([[-0.52, -0.52], [0, -0.46]]) : four([[-0.62, -0.62], [0, -0.38]])); continue; } // seule : étoile de ninja
    // la case, côté par côté : un bout de trait finit en pointe, un côté libre peut porter une épine
    const end = many === 1 && !g ? (v.indexOf(true) + 2) % 4 : -1, pts = [];
    for (let s = 0; s < 4; s++) {
      const left = v[(s + 3) % 4], right = v[(s + 1) % 4], add = (...p) => pts.push(...p.map((q) => turn(s, q)));
      if (v[s]) { add([-0.5, -0.52], [0.5, -0.52]); continue; } // un peu plus long : pas de trait blanc entre deux cases
      if (s === end) { add([-0.5, -0.28], [-0.2, -0.44], [0, -0.86], [0.2, -0.44], [0.5, -0.28]); continue; }
      const cut = 0.2, noL = left || (s + 3) % 4 === end || g, noR = right || (s + 1) % 4 === end || g;
      add(noL ? [-0.5, -0.5] : [-0.5 + cut, -0.5]);
      if (!g && (h >> (s * 3)) % 5 < 2) add([-0.2, -0.5], [((h >> (s * 2)) & 1 ? 1 : -1) * 0.16, -0.72], [0.2, -0.5]);
      add(noR ? [0.5, -0.5] : [0.5 - cut, -0.5]);
    }
    poly(cx, cy, pts);
  }
  // les trois grands repères : anneau à cornes et œil en étoile ; sur les axes, les proportions d'un QR code normal
  let ring = "", iris = "";
  for (const [ex, ey] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    const P = (list) => "M" + list.map(([x, y]) => `${f(ex + 3.5 + x)} ${f(ey + 3.5 + y)}`).join("L") + "z";
    ring += P(four([[-3.5, -2.9], [-3.85, -3.85], [-2.9, -3.5], [-2.45, -3.5], [-2.1, -3.78], [-1.75, -3.5], [1.75, -3.5], [2.1, -3.78], [2.45, -3.5], [2.9, -3.5]]))
      + P(four([[-2.5, -2.5]]));
    iris += P(four([[-1.5, -1.1], [-1.65, -1.65], [-1.1, -1.5], [1.1, -1.5]]));
  }
  // plaque du logo : une étoile noire sur une étoile jaune
  const star = (R, r, turn0) => "M" + Array.from({ length: 32 }, (_, i) => { const t = ((i + turn0) / 32) * 2 * Math.PI, k = i % 2 ? r : i % 8 === 0 ? R + 0.45 : R; return `${f(n / 2 + k * Math.cos(t))} ${f(n / 2 + k * Math.sin(t))}`; }).join("L") + "z";
  const q = 4, L = 5.9;
  return `<svg viewBox="${-q} ${-q} ${n + 2 * q} ${n + 2 * q}" role="img" aria-label="QR code à scanner avec le téléphone">
    <rect x="${-q}" y="${-q}" width="${n + 2 * q}" height="${n + 2 * q}" rx="2.4" fill="${col.paper}"/>
    <path fill="${col.ink}" d="${d}"/><path fill="${col.ink}" fill-rule="evenodd" d="${ring}"/><path fill="${col.eye}" d="${iris}"/>
    <path fill="${col.accent}" stroke="${col.paper}" stroke-width=".8" paint-order="stroke" d="${star(hole + 0.75, hole - 0.35, 1)}"/><path fill="${col.ink}" d="${star(hole + 0.3, hole - 0.75, 0)}"/>
    <image href="${logo}" x="${f((n - L) / 2)}" y="${f((n - L) / 2)}" width="${L}" height="${L}"/></svg>`;
}
/** QR code ordinaire, pour un téléphone qui ne lit pas l'autre. */
function qrPlain(bits, n) {
  let d = "";
  for (let i = 0; i < n * n; i++) if (bits[i] === "1") d += `M${i % n} ${Math.floor(i / n)}h1v1h-1z`;
  return `<svg viewBox="-4 -4 ${n + 8} ${n + 8}" role="img" aria-label="QR code à scanner avec le téléphone" shape-rendering="crispEdges"><path fill="#000" d="${d}"/></svg>`;
}

/* ---------- note préparée pour le téléphone ---------- */

const PH_SIDE = 1600, PH_KEEP = 1_600_000;
/** Image réduite pour un écran de téléphone (adresse `data:` JPEG ou PNG, que tous les téléphones lisent). */
function phoneImage(url) {
  if (/^data:image\/(jpeg|png);/.test(url) && url.length < PH_KEEP) return Promise.resolve(url);
  return new Promise((ok) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || 800, h = img.naturalHeight || 600, k = Math.min(1, PH_SIDE / Math.max(w, h));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      try { g.drawImage(img, 0, 0, c.width, c.height); ok(c.toDataURL("image/jpeg", 0.86)); } catch { ok(null); }
    };
    img.onerror = () => ok(null);
    img.src = url;
  });
}
/**
 * Blocs -> HTML simple (h2, ul, table, pre…) : c'est ce que l'app Notes de l'iPhone, Google Keep ou Samsung Notes
 * comprennent le mieux quand on le colle. `img(bloc)` : adresse `data:` d'une image, ou null.
 */
function phoneHtml(blocks, img = () => null) {
  const runs = (list) => (list || []).map((r) => {
    let t = esc(r.text).replace(/\n/g, "<br>");
    if (!t) return "";
    if (/^consolas$/i.test(r.font || "")) t = `<code>${t}</code>`;
    if (r.u) t = `<u>${t}</u>`;
    if (r.i) t = `<i>${t}</i>`;
    if (r.b) t = `<b>${t}</b>`;
    if (/^#[0-9a-f]{6}$/i.test(r.color || "")) t = `<span style="color:${r.color}">${t}</span>`;
    if (/^(https?:|mailto:)/i.test(r.link || "")) t = `<a href="${esc(r.link)}">${t}</a>`;
    return t;
  }).join("");
  const al = (b) => (b.align === "center" || b.align === "right" ? ` style="text-align:${b.align}"` : "");
  let out = "";
  const open = []; // listes ouvertes, de la plus grande à la plus petite
  const close = (to = 0) => { while (open.length > to) out += `</li></${open.pop()}>`; };
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i], src = b.src || "";
    if (b.kind === "ul" || b.kind === "ol") {
      const { depth, num } = obIndent(src), at = Math.min(depth, open.length);
      if (open.length > at + 1) close(at + 1);
      if (open.length === at + 1 && open[at] !== b.kind) close(at);
      if (open.length === at + 1) out += "</li><li>";
      else { out += `<${b.kind}${b.kind === "ol" && num > 1 ? ` start="${num}"` : ""}><li>`; open.push(b.kind); }
      out += runs(b.runs) || "<br>";
      continue;
    }
    close();
    if (/^md:(code|front|math)/.test(src)) {
      const same = src.split(":")[1], lines = [];
      for (; i < blocks.length && (blocks[i].src || "").split(":")[1] === same && blocks[i].kind === "p"; i++) lines.push(esc((blocks[i].runs || []).map((r) => r.text).join("")));
      i--;
      if (same !== "front") out += `<pre>${lines.join("\n")}</pre>`;
      continue;
    }
    if (b.kind === "table") {
      out += `<table border="1">${(b.rows || []).map((row, y) => `<tr>${row.map((c) => (y === 0 && b.header ? `<th>${runs(c)}</th>` : `<td>${runs(c)}</td>`)).join("")}</tr>`).join("")}</table>`;
      continue;
    }
    if (b.kind === "img") { const u = img(b); if (u) out += `<p${al(b)}><img src="${esc(u)}" alt="${esc(b.alt || "")}"></p>`; continue; }
    if (b.kind === "task") { out += `<div${al(b)}>${b.checked ? "☑" : "☐"} ${runs(b.runs)}</div>`; continue; }
    if (src === "md:hr") { out += "<hr>"; continue; }
    if (src === "md:quote") { out += `<blockquote>${runs(b.runs) || "<br>"}</blockquote>`; continue; }
    const level = headingLevel(b);
    if (level) { out += `<h${level + 1}${al(b)}>${runs(b.runs.map((r) => ({ ...r, b: false })))}</h${level + 1}>`; continue; }
    out += `<div${al(b)}>${runs(b.runs) || "<br>"}</div>`;
  }
  close();
  return out;
}
/** Ce que le téléphone peut prendre : la note `id`, relue et préparée. Une note verrouillée reste ici. */
async function phoneNote(id) {
  const n = await noteById(id);
  if (!n) throw new Error("Cette note n'existe plus.");
  if (n.sealed) throw new Error("Cette note est verrouillée : sur le téléphone, tout le monde pourrait la lire. Retire d'abord le verrou.");
  const title = (n.title || "").trim() || "Sans titre";
  const blocks = (n.blocks || []).map(({ kind, align, runs, rows, header, checked, doing, img, width, alt, src }) => ({ kind, align, runs: runs || [], rows: rows || [], header: !!header, checked: !!checked, doing: !!doing, img, width, alt, src }));
  if (isPlainNote(n)) return { title, html: `<pre>${esc(blocksText(n.blocks || []))}</pre>`, blocks, plain: extOf(n.path || "") || n.ext || "txt" };
  await loadNoteImages(n);
  const urls = new Map();
  for (const b of blocks) {
    if (b.kind !== "img" || !b.img || urls.has(b.img)) continue;
    const u = imgCache.get(`${n.id}|${b.img}`);
    urls.set(b.img, u ? await phoneImage(u) : null);
  }
  return { title, html: phoneHtml(blocks, (b) => urls.get(b.img)), blocks, plain: null };
}

/* ---------- ce qui arrive ---------- */

const phone = { session: null, got: null };
/** Images d'une note reçue rangées avec la note `id` ; renvoie ses blocs, avec les bons chemins. */
async function phoneImages(x, id) {
  const paths = new Map(), root = state.settings.project || null;
  for (const im of x.images || []) paths.set(im.path, await invoke("image_add", { id, name: im.path.split("/").pop(), data: im.data, file: null, root }));
  return extCleanBlocks(extClone(x.blocks)).map((b) => (b.kind === "img" && paths.has(b.img) ? { ...b, img: paths.get(b.img) } : b));
}
/** Nouvelle note à partir de ce que le téléphone a envoyé (aucun fichier n'est créé avant « Enregistrer »). */
async function phoneCreate(x) {
  noteToFront();
  await flush();
  let n = await invoke("create_note", { ext: null });
  // sous-listes, code, citations : seul le format Markdown les garde
  if (!n.md && x.blocks.some((b) => /^md:/.test(b.src || ""))) n = await invoke("set_note_md", { id: n.id, on: true });
  n.title = x.title || n.title;
  n.blocks = fitBlocks(await phoneImages(x, n.id), isMdNote(n));
  await invoke("update_note", { id: n.id, title: n.title, blocks: n.blocks });
  upsert(n);
  if (state.settings.tab !== "notes") setTab("notes");
  el.search.value = "";
  renderList();
  await selectNote(n.id);
  return n;
}
/** À la place du curseur dans la note ouverte ; une nouvelle note si on ne peut pas y écrire. */
async function phoneInsert(x) {
  const n = active();
  if (!n || el.sheet.hidden || n.readonly || n.sealed || isPlainNote(n) || !imagesAllowed(n)) return phoneCreate(x);
  await extInsertBlocks(await phoneImages(x, n.id));
  return n;
}
listen("phone-received", async (e) => {
  const r = e.payload || {};
  if (!phone.got || r.session !== phone.session) return;
  const got = phone.got;
  try {
    if (r.kind === "got") { got({ kind: "got" }); return; }
    if (r.kind === "text") { await got({ kind: "text", text: r.text || "" }); return; }
    if (r.kind === "note") {
      const { add, notes } = await invoke("phone_take_notes", { session: r.session, id: r.id });
      for (const x of notes) await got({ kind: "note", title: x.title, blocks: x.blocks, add, create: () => phoneCreate(x), insert: () => phoneInsert(x) });
      return;
    }
    const bytes = new Uint8Array(await invoke("phone_take", { session: r.session, id: r.id }));
    const d = new Date(), p = (n) => String(n).padStart(2, "0");
    const name = `telephone-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${r.id}.jpg`;
    await got({ kind: "image", file: new File([bytes], name, { type: "image/jpeg" }) });
  } catch (err) { toast(String((err && err.message) || err), "error"); }
});

/* ---------- le QR code et ce qui l'entoure ---------- */

/**
 * Affiche le QR code dans `host` ; le téléphone n'a accès à rien une fois `stop()` appelé.
 * `notes` : il peut aussi envoyer des notes et des documents, et prendre la note donnée à `mode(id)`.
 * `onItem(item, nombre)` : après chaque envoi rangé. Renvoie null si la connexion ne s'ouvre pas.
 */
async function phonePane(host, { notes = false, send = null, onReceive, onItem = null }) {
  if (phone.session != null) return null;
  phone.session = -1;
  let ses, ready = null;
  try {
    if (send != null) ready = { id: send, note: await phoneNote(send) };
    ses = await invoke("phone_start", { notes: !!notes });
  } catch (e) {
    phone.session = null;
    throw e;
  }
  if (!host.isConnected) { phone.session = null; invoke("phone_stop", { session: ses.session }).catch(() => {}); return null; }
  phone.session = ses.session;
  const many = ses.addresses.length > 1;
  host.innerHTML = `<div class="ph"><div class="ph-qr"></div>
      <div class="ph-what"></div>
      ${many ? `<label class="field"><span>Réseau utilisé</span><span class="select boxed"><select class="ph-net">${ses.addresses.map((a, i) => `<option value="${i}">${esc(a.name)} (${esc(a.ip)})</option>`).join("")}</select>${svg("chevron")}</span></label>` : "<span></span>"}
      <p class="ph-state" role="status"></p>
      <div class="ph-got"></div>
      <details class="ph-help"><summary>Ça ne marche pas ?</summary><ul>
        <li>Le téléphone ne lit pas le QR code : <button type="button" class="ph-plain">afficher un QR code simple</button>.</li>
        <li>La première fois, Windows demande si Notes peut utiliser le réseau : réponds « Autoriser ».</li>
        <li>Au Wi-Fi d'une école ou d'un hôtel, les appareils ne se voient souvent pas entre eux. Active alors le partage de connexion de ton téléphone, connecte l'ordinateur à ce réseau, puis rouvre cette fenêtre.</li>
        <li>Coupe le VPN du téléphone ou de l'ordinateur.</li>
        ${many ? "<li>Essaie un autre réseau dans la liste.</li>" : ""}</ul></details></div>`;
  const $ = (q) => host.querySelector(q), state$ = $(".ph-state"), got = $(".ph-got");
  let net = 0, plain = false, over = false, turn = 0, count = 0, queue = Promise.resolve();
  const show = () => { const a = ses.addresses[net]; $(".ph-qr").innerHTML = (plain ? qrPlain : qrArt)(a.qr, a.size); };
  show();
  if (many) $(".ph-net").addEventListener("change", (e) => { net = +e.target.value; show(); });
  $(".ph-plain").addEventListener("click", () => { plain = !plain; show(); $(".ph-plain").textContent = plain ? "revenir au QR code de Notes" : "afficher un QR code simple"; });
  const scan = "<li>Mets ton téléphone sur le même Wi-Fi que cet ordinateur.</li><li>Ouvre l'appareil photo de l'iPhone (ou d'Android) et vise le QR code.</li>";
  /** Sens : `out` = id de la note à donner au téléphone, null pour recevoir. */
  const mode = async (out) => {
    if (over) return;
    const me = ++turn;
    $(".ph-what").innerHTML = out != null
      ? `<p class="ph-note">Note : <b></b></p><ol>${scan}<li>Touche le lien, puis « Copier la note » ou « Fichier pour l'app Notes ».</li></ol>`
      : `<ol>${scan}<li>Touche le lien, puis envoie ${notes ? "une photo, un texte, un fichier ou une note entière" : "une photo ou un texte"}.</li></ol>`;
    if (out == null) { state$.textContent = "En attente du téléphone…"; if (notes) await invoke("phone_offer", { session: ses.session, note: null }).catch(() => {}); return; }
    state$.textContent = "Préparation de la note…";
    try {
      if (!ready || ready.id !== out) ready = { id: out, note: await phoneNote(out) };
      if (me !== turn) return;
      $(".ph-note b").textContent = ready.note.title;
      await invoke("phone_offer", { session: ses.session, note: ready.note });
      if (me === turn) state$.textContent = "La note est prête : scanne le QR code.";
    } catch (e) { if (me === turn) { $(".ph-what").innerHTML = ""; state$.textContent = String((e && e.message) || e); } }
  };
  mode(send);
  // une réception à la fois, dans l'ordre
  phone.got = (item) => {
    if (item.kind === "got") { state$.textContent = "La note est sur ton téléphone. Suis les étapes affichées dessus."; return null; }
    return (queue = queue.then(async () => {
      if (await onReceive(item) === false) return;
      count++;
      if (item.kind === "image") { const i = new Image(); i.alt = "Photo reçue"; i.src = URL.createObjectURL(item.file); i.onload = () => URL.revokeObjectURL(i.src); got.append(i); }
      else { const s = document.createElement("span"); s.textContent = (item.kind === "note" ? item.title : item.text).trim().slice(0, 80); got.append(s); }
      state$.textContent = `${count} envoi${count > 1 ? "s" : ""} reçu${count > 1 ? "s" : ""}. Tu peux continuer.`;
      if (onItem) onItem(item, count);
    }).catch((e) => toast(String((e && e.message) || e), "error")));
  };
  const timer = setInterval(async () => {
    if (await invoke("phone_running", { session: ses.session }).catch(() => true)) return;
    clearInterval(timer);
    over = true; turn++;
    $(".ph-qr").replaceChildren();
    state$.textContent = "La connexion s'est refermée. Rouvre cette fenêtre pour un nouveau QR code.";
  }, 5000);
  return {
    mode,
    get count() { return count; },
    stop() {
      clearInterval(timer);
      over = true; turn++;
      ready = null;
      if (phone.session !== ses.session) return;
      phone.got = null;
      phone.session = null;
      invoke("phone_stop", { session: ses.session }).catch(() => {});
    },
  };
}

/** Fenêtre avec le seul QR code, pour les extensions (`notes.phone.receive`). La fenêtre de Notes : partage.js. */
async function phoneDialog({ title, text, onReceive, once, notes = false, send = null }) {
  if (phone.session != null) return 0;
  let pane = null, host;
  const res = modal({
    className: "ph-dialog",
    html: `<h3>${esc(title || "Envoyer depuis ton téléphone")}</h3>${text ? `<p>${esc(text)}</p>` : ""}
      ${notes ? `<div class="seg ph-seg" role="group" aria-label="Sens"><button type="button" data-v="in">Du téléphone vers l'ordinateur</button><button type="button" data-v="out">De l'ordinateur vers le téléphone</button></div>` : ""}
      <div class="ph-host"></div>`,
    build: (d) => {
      host = d.querySelector(".ph-host");
      const mark = (out) => d.querySelectorAll(".ph-seg button").forEach((b) => { const on = (b.dataset.v === "out") === out; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
      mark(send != null);
      d.querySelectorAll(".ph-seg button").forEach((b) => {
        const out = b.dataset.v === "out", id = () => send ?? state.activeId;
        b.disabled = out && (id() == null || (send == null && !active()));
        if (b.disabled) b.dataset.tip = "Ouvre d'abord une note";
        b.addEventListener("click", () => { if (pane) { mark(out); pane.mode(out ? id() : null); } });
      });
    },
    actions: [{ label: "Terminer", kind: "primary", value: true, primary: true }],
  });
  const close = () => host.closest(".dialog")?.querySelector(".d-actions .btn")?.click();
  try { pane = await phonePane(host, { notes, send, onReceive, onItem: () => { if (once) setTimeout(close, 500); } }); } catch (e) { toast(String((e && e.message) || e), "error"); close(); }
  await res;
  if (!pane) return 0;
  pane.stop();
  return pane.count;
}
