"use strict";
/* ================== Partager une note, intégré de base ==================
   Une fenêtre, deux sens (envoyer / recevoir), deux chemins :
   - le téléphone : QR code, réseau local (telephone.js, telephone.rs) ;
   - un lien pour quelqu'un qui a Notes : d'ordinateur à ordinateur, chiffré (partage.rs).
   Ctrl+Alt+U = recevoir, Ctrl+Alt+Maj+U = envoyer la note ouverte, bouton de la barre du haut, menus.
   Une note verrouillée ne part jamais. Réglages : `notes.partage` ({ voie, ou, texte }).
   `partageOpen(id, { mode: "copie" | "ensemble" })` ouvre directement le côté « lien ». */

const SHARE_KEY = "notes.partage";
const share = { open: false, count: 0 };
const sharePrefs = () => { try { return JSON.parse(localStorage.getItem(SHARE_KEY) || "{}") || {}; } catch { return {}; } };
const sharePref = (o) => { try { localStorage.setItem(SHARE_KEY, JSON.stringify({ ...sharePrefs(), ...o })); } catch { /* pas grave */ } };
const shareMsg = (e) => String((e && e.message) || e);
const SHARE_SEALED = "Cette note est verrouillée : elle ne se partage pas. Retire d'abord le verrou.";

/* ---------- ce qui arrive du téléphone ---------- */

/** Range un envoi du téléphone ; `st.fresh` : dans une nouvelle note, la suite va dans la même. */
async function shareStore(item, st) {
  if (item.kind === "note") { // une note entière : toujours une nouvelle note, sauf « Ajouter à la note ouverte »
    if (item.add && !st.fresh) await item.insert(); else await item.create();
    st.fresh = false;
    return;
  }
  const n = active();
  if (st.fresh || !n || el.sheet.hidden || n.readonly || n.sealed || isPlainNote(n) || !imagesAllowed(n)) {
    const d = new Date(), p = (x) => String(x).padStart(2, "0");
    await phoneCreate({ title: `Depuis mon téléphone, ${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}h${p(d.getMinutes())}`, blocks: [], images: [] });
  }
  st.fresh = false;
  const lines = (t) => t.replace(/\s+$/, "").split("\n").map((l) => ({ kind: "p", align: "left", runs: l ? [{ text: l }] : [] }));
  if (item.kind === "text") { await extInsertBlocks(lines(item.text)); return; }
  noteToFront();
  await addImages([item.file]);
  if (!isWin || !sharePrefs().texte) return;
  try {
    const r = await invoke("ocr_read", { source: await ocrSource(item.file), lang: null });
    if (r && r.text.trim()) await extInsertBlocks(lines(r.text));
  } catch (e) { toast(shareMsg(e), "error"); }
}

/* ---------- ce qui arrive par un lien ---------- */

/** Ajoute aux notes ce qui a été reçu (blocs et images déjà vérifiés par partage.rs). */
async function shareAdd(x) {
  noteToFront();
  await flush();
  let n = await invoke("create_note", { ext: x.ext || null });
  try {
    if (!x.ext && !!n.md !== !!x.md) n = await invoke("set_note_md", { id: n.id, on: !!x.md });
    const paths = new Map(), root = state.settings.project || null;
    for (const im of x.images) paths.set(im.path, await invoke("image_add", { id: n.id, name: im.path.split("/").pop(), data: im.data, file: null, root }));
    n.title = x.title;
    n.blocks = x.blocks.map((b) => (b.kind === "img" && paths.has(b.img) ? { ...b, img: paths.get(b.img) } : b));
    await invoke("update_note", { id: n.id, title: n.title, blocks: n.blocks });
  } catch (e) {
    invoke("purge_note", { id: n.id }).catch(() => {});
    throw e;
  }
  upsert(n);
  if (state.settings.tab !== "notes") setTab("notes");
  el.search.value = "";
  renderList();
  await selectNote(n.id);
}

/* ---------- la fenêtre ---------- */

const SHARE_KINDS = [
  ["copie", "Il reçoit une copie", "La note telle qu'elle est quand il ouvre le lien. Ce qu'il change reste chez lui."],
  ["ensemble", "On écrit à deux", "Vous écrivez dans la même note, en direct."],
];

const SHARE_PROJECT = [
  ["copie", "Il reçoit une copie", "Tous les fichiers tels qu'ils sont quand il ouvre le lien. Ce qu'il change reste chez lui."],
  ["ensemble", "On y travaille à deux", "Vous avez les mêmes fichiers. Une note ouverte par vous deux s'écrit en direct."],
];

/**
 * Ouvre la fenêtre « Partager ». `noteId` : note à envoyer (sinon la note ouverte).
 * `projet` : dossier d'un projet à partager en entier.
 * `mode` : « copie » ou « ensemble », côté lien ; `sens` : « envoyer » ou « recevoir » ; `voie` : « tel » ou « lien ».
 */
async function partageOpen(noteId = null, { mode = null, sens = null, voie = null, projet = null } = {}) {
  if (share.open || phone.session != null) return;
  share.open = true;
  await flush();
  let id = noteId ?? (active() && !el.sheet.hidden ? state.activeId : null);
  // le projet de la note affichée, ou celui qu'on a choisi ; un projet rejoint se partage chez celui qui l'a créé
  const root = projet || (state.settings.project && (id == null || inProject(state.notes.find((n) => n.id === id))) ? state.settings.project : null);
  let whole = !!projet;
  let way = sens || (id == null && !projet ? "recevoir" : "envoyer");
  let by = mode || projet ? "lien" : voie || (sharePrefs().voie === "tel" ? "tel" : "lien");
  let kind = mode === "ensemble" ? "ensemble" : "copie";
  let pane = null, turn = 0, timer = null, pending = null, got = null, body, dlg, closed = false;
  const store = { fresh: sharePrefs().ou === "nouvelle" };
  const close = () => dlg.querySelector(".d-actions .btn").click();
  const stopPane = () => { if (pane) pane.stop(); pane = null; };
  /** Une réponse déjà reçue mais pas acceptée est oubliée. */
  const forget = () => {
    if (pending != null) invoke("share_drop", { id: pending }).catch(() => {});
    pending = got = null;
  };
  const mine = (l) => l.mode === kind && (whole ? l.project && normPath(l.project) === normPath(root) : !l.project && l.note === id);
  const noteTitle = () => (state.notes.find((n) => n.id === id)?.title || "").trim() || "Sans titre";

  async function paint() {
    const me = ++turn, live = () => me === turn && !closed;
    clearInterval(timer);
    dlg.querySelectorAll(".pt-tabs button").forEach((b) => {
      const on = b.dataset.v === way || b.dataset.v === by;
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", on);
    });
    if (by === "tel" && pane) { pane.mode(way === "envoyer" ? id : null); options(); return; }
    stopPane();
    invoke("share_cancel").catch(() => {});
    forget();
    if (way === "envoyer" && id == null) whole = true;
    if (way === "envoyer" && by === "tel" && id == null) { body.innerHTML = `<p class="pt-msg">Un projet entier s'envoie par un lien. Pour ton téléphone, ouvre d'abord une note.</p>`; return; }
    const sealed = way === "envoyer" && !(whole && by === "lien") && state.notes.find((n) => n.id === id)?.sealed;
    body.innerHTML = sealed ? `<p class="pt-msg">${SHARE_SEALED}</p>` : by === "tel" ? `<div class="ph-host"></div><div class="pt-opts"></div>` : "";
    if (sealed) return;
    if (by === "lien") { if (way === "envoyer") sendLink(live); else getLink(live); return; }
    const host = body.querySelector(".ph-host");
    // le QR code d'avant finit de se fermer (onglets changés très vite)
    for (let i = 0; i < 50 && phone.session != null && live(); i++) await new Promise((r) => setTimeout(r, 60));
    if (!live()) return;
    try {
      const p = await phonePane(host, { notes: true, send: way === "envoyer" ? id : null, onReceive: (item) => shareStore(item, store) });
      if (!live() || by !== "tel") { if (p) p.stop(); return; }
      pane = p;
      options();
    } catch (e) { if (live()) body.innerHTML = `<p class="pt-msg">${esc(shareMsg(e))}</p>`; }
  }

  /** Téléphone vers l'ordinateur : où ranger ce qui arrive. */
  function options() {
    const o = body.querySelector(".pt-opts");
    if (!o) return;
    if (way === "envoyer") { o.replaceChildren(); return; }
    const p = sharePrefs();
    o.innerHTML = `<label class="field"><span>Mettre ce qui arrive</span><span class="select boxed"><select><option value="note">Dans la note ouverte</option><option value="nouvelle">Dans une nouvelle note</option></select>${svg("chevron")}</span></label>
      ${isWin ? `<label class="d-check"><input type="checkbox"${p.texte ? " checked" : ""}><span>Ajouter aussi le texte lu dans les photos</span></label>` : ""}`;
    const s = o.querySelector("select");
    s.value = p.ou === "nouvelle" ? "nouvelle" : "note";
    s.addEventListener("change", () => { sharePref({ ou: s.value }); store.fresh = s.value === "nouvelle"; });
    o.querySelector("input")?.addEventListener("change", (e) => sharePref({ texte: e.target.checked }));
  }

  const nameField = (v) => `<label class="field pt-name"><span>Ton prénom <em>(facultatif, montré à ton ami)</em></span><input type="text" maxlength="40" autocomplete="off" spellcheck="false" value="${esc(v || "")}"></label>`;
  const bindName = () => body.querySelector(".pt-name input").addEventListener("change", (e) => invoke("share_name", { name: e.target.value }).catch((x) => toast(shareMsg(x), "error")));

  async function sendLink(live) {
    let st;
    try { st = await invoke("share_status"); } catch (e) { if (live()) body.innerHTML = `<p class="pt-msg">${esc(shareMsg(e))}</p>`; return; }
    if (!live()) return;
    const owner = whole ? communOwner(root) : null;
    const what = id != null && root ? `<div class="seg pt-what" role="group" aria-label="Quoi"><button type="button" data-w="note">Cette note</button><button type="button" data-w="projet">Tout le projet</button></div>` : "";
    body.innerHTML = `${what}<p class="pt-note">${whole ? "Projet" : "Note"} : <b>${esc(whole ? fileName(root) : noteTitle())}</b></p>
      ${owner ? `<p class="pt-info">Ce projet est partagé par ${esc(owner)} : pour inviter quelqu'un d'autre, c'est à cette personne d'envoyer son lien.</p>` : ""}
      <div class="pt-kinds" role="radiogroup" aria-label="Ce que reçoit ton ami">${(whole ? SHARE_PROJECT : SHARE_KINDS).map(([v, t, d]) => `<label><input type="radio" name="ptKind" value="${v}"${v === kind ? " checked" : ""}><span><b>${t}</b><small>${d}</small></span></label>`).join("")}</div>
      <div class="pt-act"></div>
      <p class="pt-info">Ton ami se connecte à ton ordinateur : <b>garde Notes ouvert</b>. Toute personne qui a le lien peut ${whole ? "entrer dans le projet" : "ouvrir la note"}.</p>
      ${whole ? `<p class="pt-info" data-two>À deux, ton ami peut aussi modifier, ajouter et supprimer des fichiers (tu les retrouves dans ta Corbeille) : partage avec quelqu'un de confiance.</p>` : ""}
      ${nameField(st.name)}
      <div class="pt-mine"></div>
      <details class="ph-help"><summary>Comment ça marche ?</summary><ul>
        ${whole ? "<li>Ne partent pas : les notes verrouillées, les fichiers cachés (.git, .env…) et les programmes (.exe). 5 000 fichiers et 500 Mo au plus.</li><li>Il travaille aussi sans connexion, ou quand ton Notes est fermé : tout se met ensemble quand vous vous retrouvez. Si un fichier a changé des deux côtés, les deux versions sont gardées.</li>" : ""}
        <li>${whole ? "Tout" : "La note"} va directement d'un ordinateur à l'autre, chiffrée. Pas de compte, rien n'est gardé sur Internet.</li>
        <li>Si vos box empêchent la connexion directe, elle passe par un relais public qui ne peut rien lire.</li>
        <li>En se connectant, chacun peut connaître l'adresse Internet (IP) de l'autre : partage avec des gens que tu connais.</li>
        <li>Le lien marche encore demain, jusqu'à ce que tu l'arrêtes. Verrouiller ou supprimer la note l'arrête aussi.</li>
        <li>La première fois, Windows peut demander si Notes a le droit d'utiliser le réseau : réponds « Autoriser ».</li></ul></details>`;
    bindName();
    const act = body.querySelector(".pt-act"), links = body.querySelector(".pt-mine");
    body.querySelectorAll("[data-w]").forEach((b) => {
      const on = (b.dataset.w === "projet") === whole;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on);
      b.addEventListener("click", () => { if (!on) { whole = !whole; paint(); } });
    });
    if (owner) { body.querySelector(".pt-kinds").hidden = true; body.querySelectorAll("[data-two]").forEach((x) => { x.hidden = true; }); }
    let shown = "";
    const copy = async (url, auto = false) => {
      try { await navigator.clipboard.writeText(url); toast("Lien copié : envoie-le à ton ami", "ok"); }
      catch { const i = act.querySelector("input"); if (i) i.select(); toast(auto ? "Lien créé : clique sur « Copier »" : "Impossible de copier : fais Ctrl+C.", auto ? "ok" : "error"); }
    };
    const draw = () => {
      // rien de neuf : la liste ne bouge pas sous la souris
      const now = JSON.stringify([kind, st.state, st.links]);
      if (now === shown) return;
      shown = now;
      const l = st.links.find(mine), two = body.querySelector("[data-two]");
      if (two) two.hidden = kind !== "ensemble" || !!owner;
      act.innerHTML = owner ? "" : l
        ? `<div class="pt-row"><input class="input" type="text" readonly aria-label="Lien" value="${esc(l.url)}"><button type="button" class="btn primary" data-a="copy">Copier</button></div>`
        : `<button type="button" class="btn primary" data-a="new">Créer le lien</button>`;
      const say = st.state === "ready" ? "prêt" : "en attente d'Internet…";
      links.innerHTML = st.links.length ? `<h4>Mes liens</h4><ul>${st.links.map((x) => `<li data-id="${esc(x.id)}"><span class="pt-dot${st.state === "ready" ? " on" : ""}"></span>
        <span class="pt-li"><b>${esc(x.title || "Sans titre")}</b><small>${x.project ? "Projet · " : ""}${x.mode === "ensemble" ? (x.project ? "à deux" : "Écrire à deux") : x.project ? "copie" : "Copie"} · ${say} · ${x.opened ? `ouvert ${x.opened} fois, ${relTime(x.last)}` : "pas encore ouvert"}</small></span>
        <button type="button" class="mini-btn" data-a="copy" data-tip="Copier le lien" aria-label="Copier le lien">${svg("copy")}</button><button type="button" class="btn" data-a="stop">Arrêter</button></li>`).join("")}</ul>` : "";
    };
    const refresh = async () => { const s = await invoke("share_status").catch(() => null); if (s && live()) { st = s; draw(); } };
    draw();
    body.querySelectorAll('input[name="ptKind"]').forEach((r) => r.addEventListener("change", () => { kind = r.value; draw(); }));
    act.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-a]");
      if (!b) return;
      if (b.dataset.a === "copy") { copy(st.links.find(mine).url); return; }
      b.disabled = true;
      b.textContent = "Création…";
      try {
        const made = whole ? await invoke("share_project", { root, mode: kind }) : await invoke("share_create", { id, mode: kind });
        await refresh();
        const l = st.links.find((x) => x.id === made);
        if (live() && l) await copy(l.url, true);
      } catch (x) { toast(shareMsg(x), "error"); shown = ""; if (live()) draw(); }
    });
    links.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-a]"), l = b && st.links.find((x) => x.id === b.closest("li").dataset.id);
      if (!l) return;
      if (b.dataset.a === "copy") { copy(l.url); return; }
      b.disabled = true;
      try { await invoke("share_stop", { id: l.id }); toast("Lien arrêté : il ne marche plus", "ok"); } catch (x) { toast(shareMsg(x), "error"); }
      shown = "";
      refresh();
    });
    timer = setInterval(refresh, 3000);
  }

  async function getLink(live) {
    body.innerHTML = `<p class="pt-info">Colle le lien qu'on t'a envoyé, d'une note ou d'un projet. Tu verras ce que c'est avant d'accepter.</p>
      <div class="pt-row"><input class="input" type="text" aria-label="Lien reçu" placeholder="https://…" autocomplete="off" spellcheck="false"><button type="button" class="btn primary" data-a="open">Ouvrir</button></div>
      <p class="pt-state" role="status"></p><div class="pt-prev"></div>
      ${nameField("")}`;
    bindName();
    const input = body.querySelector(".pt-row input"), go = body.querySelector('[data-a="open"]'), say = body.querySelector(".pt-state"), prev = body.querySelector(".pt-prev");
    let busy = false;
    input.focus();
    invoke("share_status").then((s) => { const n = body.querySelector(".pt-name input"); if (s && live() && n !== document.activeElement) n.value = s.name; }).catch(() => {});
    invoke("share_clipboard").then((l) => { if (l && live() && !input.value) { input.value = l; input.select(); say.textContent = "Lien trouvé dans ce que tu as copié."; } }).catch(() => {});
    const run = async () => {
      if (busy) { invoke("share_cancel").catch(() => {}); return; }
      if (!input.value.trim()) { input.focus(); return; }
      busy = true;
      forget();
      prev.replaceChildren();
      go.textContent = "Annuler";
      input.readOnly = true;
      say.textContent = "Connexion à l'ordinateur de ton ami…";
      // le prénom tapé juste avant part avec la demande
      await invoke("share_name", { name: body.querySelector(".pt-name input").value }).catch(() => {});
      const off = await listen("share-progress", (e) => { const { got: g, total } = e.payload; if (live() && busy) say.textContent = `Réception… ${Math.round((g / Math.max(1, total)) * 100)} %`; });
      let r = null;
      try { r = await invoke("share_open", { link: input.value }); if (live()) say.textContent = ""; } catch (e) { if (live()) say.textContent = shareMsg(e); }
      if (off) off();
      busy = false;
      if (!live()) { if (r) invoke("share_drop", { id: r.id }).catch(() => {}); return; }
      go.textContent = "Ouvrir";
      input.readOnly = false;
      if (r) card(r);
    };
    const card = (r) => {
      pending = r.id;
      const full = r.files != null, two = r.mode === "ensemble" || full, info = full ? [`Projet de ${r.who}`, `${r.files} fichier${r.files > 1 ? "s" : ""}`, humanSize(r.size)].join(" · ") : two ? `${r.who} t'invite à écrire à deux` : [`de ${r.who}`, humanSize(r.size), r.images ? `${r.images} image${r.images > 1 ? "s" : ""}` : "", r.ext ? `fichier .${r.ext}` : ""].filter(Boolean).join(" · ");
      prev.innerHTML = `<div class="pt-card"><b></b><small></small>${two && !full ? "" : "<p></p>"}<div class="pt-btns"><button type="button" class="btn" data-a="no">Non merci</button><button type="button" class="btn primary" data-a="yes">${full && r.mode === "copie" ? "Recevoir le projet" : two ? "Rejoindre" : "Ajouter à mes notes"}</button></div></div>`;
      prev.querySelector("b").textContent = r.title;
      prev.querySelector("small").textContent = info;
      if (full) prev.querySelector("p").textContent = r.mode === "copie" ? "Une copie de tous les fichiers, dans un nouveau dossier de tes projets." : `Les fichiers arrivent dans un nouveau dossier, chez toi. Ensuite, ce que tu changes, ajoutes ou supprimes change aussi chez ${r.who}.`;
      else if (!two) prev.querySelector("p").textContent = r.excerpt || (r.images ? "" : "(note vide)");
      const yes = prev.querySelector('[data-a="yes"]');
      prev.querySelector('[data-a="no"]').addEventListener("click", () => { forget(); prev.replaceChildren(); input.value = ""; input.focus(); });
      yes.addEventListener("click", async () => {
        yes.disabled = true;
        try {
          if (two) {
            pending = null;
            const dir = await invoke("share_join", { id: r.id });
            close();
            if (dir) { communKnow(dir, { who: r.who }); await openProject(dir); toast(r.mode === "copie" ? "Le projet arrive…" : `Tu es dans le projet de ${r.who}.`, "ok"); }
            return;
          }
          got ??= await invoke("share_take", { id: r.id });
          pending = null;
          await shareAdd(got);
          got = null;
          close();
          toast("Note ajoutée", "ok");
        } catch (e) { say.textContent = shareMsg(e); if (two) prev.replaceChildren(); else yes.disabled = false; }
      });
      yes.focus();
    };
    go.addEventListener("click", run);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(); } });
    input.addEventListener("input", () => { say.textContent = ""; });
  }

  const res = modal({
    className: "ph-dialog pt-dialog",
    html: `<h3>Partager</h3>
      <div class="pt-tabs"><div class="seg" role="group" aria-label="Sens"><button type="button" data-v="envoyer">Envoyer</button><button type="button" data-v="recevoir">Recevoir</button></div>
      <div class="seg" role="group" aria-label="Avec quoi"><button type="button" data-v="lien">${svg("link")}Un lien</button><button type="button" data-v="tel">${svg("phone")}Mon téléphone</button></div></div>
      <div class="pt-body"></div>`,
    build: (d) => {
      dlg = d;
      body = d.querySelector(".pt-body");
      const send = d.querySelector('[data-v="envoyer"]');
      send.disabled = id == null && !root;
      if (send.disabled) send.dataset.tip = "Ouvre d'abord une note ou un projet";
      d.querySelector(".pt-tabs").addEventListener("click", (e) => {
        const v = e.target.closest("button")?.dataset.v;
        if (!v || v === way || v === by) return;
        if (v === "tel" || v === "lien") { by = v; sharePref({ voie: v }); } else way = v;
        paint();
      });
    },
    actions: [{ label: "Fermer", kind: "ghost", value: true, primary: true }],
  });
  if (way === "envoyer" && id == null && !root) way = "recevoir";
  // affichée d'abord : le QR code a besoin d'être dans la page
  requestAnimationFrame(paint);
  try { await res; } finally {
    closed = true;
    turn++;
    clearInterval(timer);
    const n = pane ? pane.count : 0;
    stopPane();
    invoke("share_cancel").catch(() => {});
    forget();
    share.open = false;
    if (n) toast(n > 1 ? `${n} envois reçus` : "1 envoi reçu", "ok");
  }
}
/** Partager un projet entier (celui qui est ouvert, sinon `root`). */
function partageProject(root = state.settings.project) {
  if (root) partageOpen(null, { sens: "envoyer", projet: root });
}
const partageReceive = () => partageOpen(null, { sens: "recevoir" });
function partageSend() {
  if (!active() || el.sheet.hidden) { toast("Ouvre d'abord la note à partager.", "error"); return; }
  partageOpen(state.activeId, { sens: "envoyer" });
}

/* ---------- menus, clavier, témoin ---------- */

/** Ligne « Partager… » du menu d'une note ou d'un onglet. */
function shareItems(n) {
  return n && !n.sealed ? [{ icon: "share", label: "Partager : téléphone ou lien…", key: n.id === state.activeId ? "Ctrl+Alt+Maj+U" : "", fn: () => partageOpen(n.id, { sens: "envoyer" }) }] : [];
}
/** Fichier de l'arbre du projet que Notes sait ouvrir. */
const shareable = (path, dir) => !dir && !BINARY_EXT.has(extOf(path)) && !PROGRAM_EXT.test(extOf(path)) && extOf(path) !== "notes-verrou";
async function sharePath(path) {
  await openTreeFile(path);
  const n = active();
  if (n && n.path && fold(n.path) === fold(path)) partageOpen(n.id, { sens: "envoyer" });
}
/** Petit point sur le bouton tant qu'un lien est actif. */
async function shareMark() {
  const s = await invoke("share_status").catch(() => null), b = $("btnShare");
  share.count = s && s.links ? s.links.length : 0;
  b.classList.toggle("live", share.count > 0);
  b.dataset.tip = share.count ? `Partager ou recevoir (${share.count} lien${share.count > 1 ? "s" : ""} actif${share.count > 1 ? "s" : ""})` : "Partager ou recevoir une note ou un projet : téléphone, lien (Ctrl+Alt+U)";
}
$("btnShare").addEventListener("click", () => partageOpen());
listen("share-changed", shareMark);
listen("share-opened", (e) => { const x = e.payload || {}; if (x.mode === "copie") toast(`${x.who} a ouvert ton lien : « ${x.title} »`, "info"); });
listen("share-lost", (e) => toast(String(e.payload || ""), "info"));
window.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || !e.altKey || e.metaKey || e.repeat || e.code !== "KeyU" || (e.getModifierState && e.getModifierState("AltGraph"))) return;
  if (document.querySelector(".backdrop, .tour")) return;
  e.preventDefault();
  if (e.shiftKey) partageSend(); else partageReceive();
}, true);
SHORTCUTS.push(["Ctrl + Alt + U", "Recevoir une note : téléphone ou lien"], ["Ctrl + Alt + Maj + U", "Partager la note : téléphone ou lien"]);
BUILTIN_COMMANDS.push(
  ["partager", "Partager la note : téléphone ou lien (Ctrl+Alt+Maj+U)", partageSend],
  ["recevoir", "Recevoir une note : téléphone ou lien (Ctrl+Alt+U)", partageReceive],
  ["mes-liens", "Partage : mes liens", () => { if (active()) partageOpen(state.activeId, { sens: "envoyer", voie: "lien" }); else partageOpen(state.notes[0]?.id ?? null, { voie: "lien" }); }],
);
{
  // l'ancienne extension « Téléphone » : retirée par ext.rs, ses deux réglages sont repris une fois
  const base = loadExtensions;
  // eslint-disable-next-line no-func-assign
  loadExtensions = async function (...a) {
    const out = await base(...a), old = "neoofix.telephone", d = exts.data[old];
    if (d) {
      const s = d.settings || {};
      sharePref({ voie: "tel", ...(s.ou === "nouvelle" ? { ou: "nouvelle" } : {}), ...(s.texte === true ? { texte: true } : {}) });
      delete exts.data[old];
      invoke("ext_data_set", { id: old, data: null }).catch(() => {});
    }
    shareMark();
    return out;
  };
}
