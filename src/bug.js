/* ================== Signaler un bug ==================
   Onglet Paramètres › Signaler un bug (aussi : menu « … », F1, À propos).
   Petit questionnaire + captures d'écran (fichier, Ctrl+V, glisser-déposer), infos techniques
   et fin de plantages.log en option. Envoi par le Rust (`send_bug_report`) vers le salon Discord
   des rapports ; sans webhook intégré à la compilation : « Copier le rapport » et
   « Enregistrer le rapport (.zip) ». Le brouillon reste en mémoire tant que Notes est ouverte. */

if (!ICONS.bug) ICONS.bug = '<path d="m8 2 1.88 1.88M14.12 3.88 16 2M9 7.13v-1a3 3 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6Zm0 0v-9M6.53 9C4.6 8.8 3 7.1 3 5M6 13H2M3 21c0-2.1 1.7-3.9 3.8-4M20.97 5c0 2.1-1.6 3.8-3.5 4M22 13h-4M17.2 17c2.1.1 3.8 1.9 3.8 4"/>';
if (!ICONS.bugImage) ICONS.bugImage = '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>';
if (!ICONS.bugSend) ICONS.bugSend = '<path d="M14.54 21.69a.5.5 0 0 0 .94-.02l6.5-19a.5.5 0 0 0-.64-.64l-19 6.5a.5.5 0 0 0-.02.94l7.93 3.18a2 2 0 0 1 1.11 1.11z"/><path d="m21.85 2.15-10.94 10.94"/>';

const BUG_MAX_IMAGES = 4;
const BUG_MAX_BYTES = 8 * 1024 * 1024;
const BUG_KINDS = [["bug", "Bug"], ["idee", "Idée"], ["autre", "Autre"]];
const BUG_SEVERITIES = ["Petit détail", "Gênant", "Bloquant", "Plantage ou perte de données"];

const bug = {
  draft: null,
  status: null, // { webhook, log } renvoyé par le Rust
  box: null,
  sending: false,
};
function bugEmpty() {
  return { kind: "bug", title: "", what: "", steps: "", expected: "", severity: "Gênant", contact: "", tech: true, log: false, images: [] };
}
bug.draft = bugEmpty();

function openBugReport() {
  if (typeof closeMenu === "function") closeMenu();
  openSettings("bug");
}

/** Infos techniques jointes au rapport (le Rust ajoute système et processeur). */
function bugTechInfo() {
  const scr = window.screen || {};
  const running = typeof exts !== "undefined" && exts.rt ? [...exts.rt.keys()] : [];
  const extList = running.map((id) => {
    const e = exts.list.find((x) => x.id === id);
    return e ? `${id} ${e.version}` : id;
  });
  const lines = [
    `Version : ${state.version}${state.settings.beta ? " (programme bêta)" : ""}`,
    `Navigateur intégré : ${navigator.userAgent}`,
    `Langue : ${navigator.language}`,
    `Écran : ${scr.width}×${scr.height} · fenêtre ${window.innerWidth}×${window.innerHeight} · échelle ${window.devicePixelRatio}`,
    `Thème : ${state.settings.dark ? "sombre" : "clair"}`,
    `Extensions activées : ${extList.length ? extList.join(", ") : "aucune"}`,
  ];
  return lines.join("\n");
}

/** Rapport tel qu'il part au Rust. */
function bugPayload() {
  const d = bug.draft;
  const idea = d.kind === "idee";
  return {
    kind: d.kind,
    title: d.title.trim(),
    what: d.what.trim(),
    steps: idea ? "" : d.steps.trim(),
    expected: idea ? "" : d.expected.trim(),
    severity: idea ? "" : d.severity,
    contact: d.contact.trim(),
    tech: d.tech ? bugTechInfo() : null,
    log: !!(d.log && bug.status && bug.status.log),
    images: d.images.map((i) => ({ data: i.data })),
  };
}

const bugSize = () => bug.draft.images.reduce((n, i) => n + i.size, 0);
const bugMo = (n) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + " Ko" : (n / 1048576).toFixed(1).replace(".", ",") + " Mo");

/** Réduit une image (côté le plus long ≤ 1920 px) et la passe en JPEG si elle est lourde. */
function bugShrink(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const max = 1920;
      const ratio = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * ratio));
      const h = Math.max(1, Math.round(img.naturalHeight * ratio));
      const raw = Math.round((dataUrl.length - dataUrl.indexOf(",") - 1) * 0.75);
      // petite capture PNG/JPEG déjà légère : gardée telle quelle
      if (ratio === 1 && raw < 900 * 1024 && /^data:image\/(png|jpeg);/.test(dataUrl)) {
        resolve({ data: dataUrl, size: raw, w, h });
        return;
      }
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff"; // fond blanc pour les PNG transparents passés en JPEG
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      let q = 0.85, out = c.toDataURL("image/jpeg", q);
      while (out.length * 0.75 > 2.5 * 1048576 && q > 0.45) { q -= 0.15; out = c.toDataURL("image/jpeg", q); }
      resolve({ data: out, size: Math.round((out.length - out.indexOf(",") - 1) * 0.75), w, h });
    };
    img.onerror = () => reject(new Error("Image illisible."));
    img.src = dataUrl;
  });
}

const bugReadFile = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(new Error("Fichier illisible."));
  r.readAsDataURL(file);
});

/** Ajoute des captures (data-URL) au rapport, dans les limites. */
async function bugAddImages(sources) {
  let added = 0;
  for (const src of sources) {
    if (bug.draft.images.length >= BUG_MAX_IMAGES) { toast(`${BUG_MAX_IMAGES} captures au plus.`, "error"); break; }
    try {
      const data = typeof src === "string" ? src : await bugReadFile(src);
      if (!/^data:image\//.test(data)) { toast("Seules les images peuvent être jointes.", "error"); continue; }
      const img = await bugShrink(data);
      if (bugSize() + img.size > BUG_MAX_BYTES) { toast("Les captures dépassent 8 Mo : celle-ci n'a pas été ajoutée.", "error"); continue; }
      bug.draft.images.push(img);
      added++;
    } catch (e) { toast(String(e.message || e), "error"); }
  }
  if (added) bugRenderImages();
}

function bugVisible() {
  return !!(bug.box && bug.box.isConnected && bug.box.offsetParent);
}

/** Affiche l'onglet (appelé par showTab de openSettings). */
async function renderBugForm(box) {
  if (!box) return;
  bug.box = box;
  if (!bug.status) {
    box.innerHTML = `<h2>Signaler un bug</h2><p class="bug-intro">Chargement…</p>`;
    try { bug.status = await invoke("bug_report_status"); } catch { bug.status = { webhook: false, log: "" }; }
    if (!bug.status) bug.status = { webhook: false, log: "" };
  }
  if (bug.box !== box) return;
  bugRender();
  invoke("bug_drop_mode", { on: true }).catch(() => {});
}

function bugRender() {
  const box = bug.box, d = bug.draft, st = bug.status;
  const idea = d.kind === "idee";
  box.innerHTML = `
    <h2>Signaler un bug</h2>
    <p class="bug-intro">Un problème, une idée ? Ton message arrive directement chez Neoofix. Plus il est précis, plus vite ce sera corrigé.</p>
    ${st.webhook ? "" : `<div class="bug-notice">${svg("info")}<div><b>Envoi direct indisponible</b><small>Cette version de Notes a été compilée sans l'adresse du salon des rapports. Remplis le formulaire, puis copie le rapport ou enregistre-le en .zip et envoie-le sur le Discord Neoofix.</small></div></div>`}
    <div class="bug-form">
      <div class="bug-label">Type</div>
      <div class="seg bug-seg" data-bug="kind">${BUG_KINDS.map(([v, l]) => `<button type="button" data-v="${v}" class="${d.kind === v ? "on" : ""}">${l}</button>`).join("")}</div>
      <label class="bug-field"><span>Titre <em>(obligatoire)</em></span><input data-bug="title" maxlength="200" placeholder="${idea ? "Ex. : pouvoir trier les notes par couleur" : "Ex. : la note se vide quand je change d'onglet"}"></label>
      <label class="bug-field"><span>${idea ? "Décris ton idée" : "Que s'est-il passé ?"} <em>(obligatoire)</em></span><textarea data-bug="what" rows="4" maxlength="6000"></textarea></label>
      ${idea ? "" : `
      <label class="bug-field"><span>Étapes pour reproduire</span><textarea data-bug="steps" rows="3" maxlength="4000" placeholder="1. J'ouvre une note&#10;2. Je clique sur…&#10;3. …"></textarea></label>
      <label class="bug-field"><span>Ce qui était attendu</span><textarea data-bug="expected" rows="2" maxlength="2000"></textarea></label>
      <div class="bug-label">Gravité</div>
      <div class="seg bug-seg" data-bug="severity">${BUG_SEVERITIES.map((v) => `<button type="button" data-v="${esc(v)}" class="${d.severity === v ? "on" : ""}">${esc(v)}</button>`).join("")}</div>`}
      <label class="bug-field"><span>Ton pseudo Discord <em>(facultatif, pour te répondre)</em></span><input data-bug="contact" maxlength="100" spellcheck="false" autocomplete="off" placeholder="Ex. : neoofix"></label>

      <div class="bug-label">Captures d'écran <em>(${BUG_MAX_IMAGES} au plus)</em></div>
      <div class="bug-drop" tabindex="0">
        <div class="bug-thumbs"></div>
        <div class="bug-drop-hint">${svg("bugImage")}<span>Glisse des images ici, colle-les (Ctrl+V) ou</span>
          <button type="button" class="btn" data-bug-act="pick">Choisir des images…</button></div>
        <input type="file" accept="image/*" multiple hidden>
      </div>

      <label class="bug-check"><input type="checkbox" data-bug="tech"${d.tech ? " checked" : ""}><span>Joindre les infos techniques <em>(version, système, langue, écran, extensions activées)</em></span></label>
      <pre class="bug-pre bug-tech"${d.tech ? "" : " hidden"}></pre>
      <label class="bug-check"><input type="checkbox" data-bug="log"${d.log && st.log ? " checked" : ""}${st.log ? "" : " disabled"}><span>${st.log ? "Joindre la fin du journal des plantages <em>(tes dossiers personnels sont masqués)</em>" : "Joindre le journal des plantages <em>(aucun plantage noté : rien à joindre)</em>"}</span></label>
      <pre class="bug-pre bug-log"${d.log && st.log ? "" : " hidden"}></pre>

      <div class="bug-actions">
        ${st.webhook ? `<button type="button" class="btn primary" data-bug-act="send">${svg("bugSend")}<span>Envoyer</span></button>` : ""}
        <button type="button" class="btn${st.webhook ? "" : " primary"}" data-bug-act="copy">${svg("copy")}<span>Copier le rapport</span></button>
        <button type="button" class="btn" data-bug-act="save">${svg("download")}<span>Enregistrer (.zip)</span></button>
        <button type="button" class="btn ghost" data-bug-act="clear">${svg("eraser")}<span>Effacer</span></button>
      </div>
      <p class="bug-small">Rien n'est envoyé sans ton clic sur « Envoyer ». Pas de compte ni de mot de passe demandé.</p>
    </div>`;

  box.querySelector(".bug-tech").textContent = bugTechInfo();
  box.querySelector(".bug-log").textContent = st.log || "";
  box.querySelectorAll("input[data-bug], textarea[data-bug]").forEach((f) => {
    const key = f.dataset.bug;
    if (f.type === "checkbox") {
      f.addEventListener("change", () => {
        d[key] = f.checked;
        box.querySelector(key === "tech" ? ".bug-tech" : ".bug-log").hidden = !f.checked;
      });
    } else {
      f.value = d[key] || "";
      f.addEventListener("input", () => { d[key] = f.value; f.classList.remove("bad"); });
    }
  });
  box.querySelectorAll(".bug-seg").forEach((seg) => seg.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
    d[seg.dataset.bug] = b.dataset.v;
    if (seg.dataset.bug === "kind") bugRender();
    else seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
  })));

  const input = box.querySelector("input[type=file]");
  input.addEventListener("change", () => { bugAddImages([...input.files]); input.value = ""; });
  const drop = box.querySelector(".bug-drop");
  // glisser depuis une autre page (images d'un navigateur) ; les fichiers de l'Explorateur
  // arrivent par l'évènement « bug-dropped » du Rust
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (files.length) bugAddImages(files);
  });
  box.querySelectorAll("[data-bug-act]").forEach((b) => b.addEventListener("click", () => bugAction(b.dataset.bugAct, b)));
  bugRenderImages();
}

function bugRenderImages() {
  if (!bug.box || !bug.box.isConnected) return;
  const wrap = bug.box.querySelector(".bug-thumbs");
  if (!wrap) return;
  const imgs = bug.draft.images;
  wrap.innerHTML = imgs.map((img, i) => `
    <figure class="bug-thumb"><img src="${img.data}" alt="Capture ${i + 1}">
      <figcaption>${img.w}×${img.h} · ${bugMo(img.size)}</figcaption>
      <button type="button" class="bug-del" data-i="${i}" data-tip="Retirer" aria-label="Retirer la capture ${i + 1}">${svg("x")}</button>
    </figure>`).join("");
  wrap.hidden = !imgs.length;
  wrap.querySelectorAll(".bug-del").forEach((b) => b.addEventListener("click", () => {
    imgs.splice(+b.dataset.i, 1);
    bugRenderImages();
  }));
  const hint = bug.box.querySelector(".bug-drop-hint span");
  if (hint) hint.textContent = imgs.length >= BUG_MAX_IMAGES ? `${imgs.length} captures · ${bugMo(bugSize())} (c'est le maximum)`
    : imgs.length ? `${imgs.length}/${BUG_MAX_IMAGES} · ${bugMo(bugSize())} — glisse, colle (Ctrl+V) ou` : "Glisse des images ici, colle-les (Ctrl+V) ou";
}

function bugCheck() {
  const d = bug.draft;
  const miss = [["title", d.title], ["what", d.what]].filter(([, v]) => !v.trim()).map(([k]) => k);
  for (const k of miss) bug.box.querySelector(`[data-bug="${k}"]`)?.classList.add("bad");
  if (miss.length) {
    bug.box.querySelector(`[data-bug="${miss[0]}"]`)?.focus();
    toast(miss[0] === "title" ? "Donne un titre à ton rapport." : "Explique ce qui s'est passé.", "error");
    return false;
  }
  return true;
}

async function bugAction(act, btn) {
  if (act === "pick") { bug.box.querySelector("input[type=file]").click(); return; }
  if (act === "clear") {
    const empty = !bug.draft.title && !bug.draft.what && !bug.draft.images.length;
    if (!empty) {
      const r = await modal({ title: "Effacer le rapport ?", text: "Le texte et les captures seront retirés du formulaire.", actions: [{ label: "Annuler", value: false }, { label: "Effacer", value: true, kind: "danger", primary: true }] });
      if (!r.value) return;
    }
    bug.draft = bugEmpty();
    bugRender();
    return;
  }
  if (!bugCheck()) return;
  const report = bugPayload();
  if (act === "copy") {
    try {
      const text = await invoke("bug_report_text", { report });
      const extra = (report.log ? `\n## Journal des plantages\n${bug.status.log}\n` : "")
        + (report.images.length ? `\n(${report.images.length} capture${report.images.length > 1 ? "s" : ""} : utilise « Enregistrer (.zip) » pour les avoir)\n` : "");
      await navigator.clipboard.writeText(text + extra);
      toast("Rapport copié : colle-le sur le Discord Neoofix.", "ok");
    } catch (e) { toast("Impossible de copier : " + String(e), "error"); }
    return;
  }
  if (act === "save") {
    try {
      const path = await invoke("save_bug_report", { report });
      if (path) toast("Rapport enregistré.", "ok", { label: "Afficher", fn: () => invoke("show_in_folder", { path }) });
    } catch (e) { toast(String(e), "error"); }
    return;
  }
  if (act === "send" && !bug.sending) {
    bug.sending = true;
    btn.disabled = true;
    btn.querySelector("span").textContent = "Envoi…";
    try {
      await invoke("send_bug_report", { report });
      bug.draft = bugEmpty();
      bugRender();
      bug.box.querySelector(".bug-form")?.insertAdjacentHTML("afterbegin",
        `<div class="bug-notice ok">${svg("check")}<div><b>Merci, ton rapport est envoyé !</b><small>Neoofix le lira bientôt${report.contact ? " et pourra te répondre sur Discord" : ""}.</small></div></div>`);
      toast("Rapport envoyé, merci !", "ok");
    } catch (e) {
      toast(String(e), "error");
      if (btn.isConnected) { btn.disabled = false; btn.querySelector("span").textContent = "Envoyer"; }
    } finally {
      bug.sending = false;
    }
  }
}

// Ctrl+V d'une image pendant que le formulaire est affiché
document.addEventListener("paste", (e) => {
  if (!bugVisible()) return;
  const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === "file" && i.type.startsWith("image/")).map((i) => i.getAsFile()).filter(Boolean);
  if (!files.length) return;
  e.preventDefault();
  bugAddImages(files);
}, true);

// fichiers glissés depuis l'Explorateur sur la fenêtre (le Rust les envoie ici tant que le formulaire est affiché)
listen("bug-dropped", async (e) => {
  const paths = (e.payload || []).filter((p) => /\.(png|jpe?g|gif|webp|bmp)$/i.test(p));
  if (!paths.length) { toast("Seules les images peuvent être jointes au rapport.", "error"); return; }
  if (!bugVisible()) return;
  const datas = [];
  for (const path of paths) {
    try { datas.push(await invoke("bug_read_image", { path })); } catch (err) { toast(String(err), "error"); }
  }
  bugAddImages(datas);
});
// le Rust doit savoir si le formulaire est visible (sinon un fichier déposé s'ouvre comme d'habitude)
listen("tauri://drag-enter", () => { invoke("bug_drop_mode", { on: bugVisible() }).catch(() => {}); });
