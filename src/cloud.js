"use strict";

/* ================== Cloud et NAS ==================
   Ouvre comme projet un dossier synchronisé par l'application d'un service cloud (OneDrive,
   Google Drive pour ordinateur, Dropbox, iCloud, Synology Drive Client…) ou le dossier partagé
   d'un NAS du réseau (Synology, UGREEN… en SMB). Notes ne se connecte à aucun compte en ligne :
   c'est l'application du service qui synchronise, et Windows qui demande le mot de passe du NAS
   (commande `cloud_connect_nas`, rien n'est gardé par Notes).
   Fenêtre « Cloud et NAS » (`openCloud`) : onglet Projets, menu du projet, Paramètres › Cloud. */

Object.assign(ICONS, {
  cloud: '<path d="M17.5 19H8a5 5 0 1 1 .9-9.92A6 6 0 0 1 20.5 11a4 4 0 0 1-3 8z"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6"/>',
});

const CLOUD_SERVICES = {
  onedrive: { name: "OneDrive", color: "#2f7fe8", how: "Intégré à Windows : ouvre l'application OneDrive et connecte-toi avec ton compte Microsoft. Le dossier OneDrive apparaîtra ici.", url: "https://www.microsoft.com/fr-fr/microsoft-365/onedrive/download" },
  gdrive: { name: "Google Drive", color: "#1fa463", how: "Installe « Google Drive pour ordinateur » et connecte-toi avec ton compte Google : un lecteur (G:) avec « Mon Drive » apparaîtra ici.", url: "https://www.google.com/drive/download/" },
  synology: { name: "Synology", color: "#f08a24", how: "Connecte ton NAS Synology juste en dessous (sur le même réseau), ou installe Synology Drive Client pour synchroniser un dossier, même à distance.", url: "https://www.synology.com/fr-fr/support/download" },
  ugreen: { name: "UGREEN", color: "#16a37f", how: "Connecte ton NAS UGREEN juste en dessous (sur le même réseau), ou utilise l'application UGREEN NAS pour y accéder à distance.", url: "https://nas.ugreen.com/" },
  dropbox: { name: "Dropbox", color: "#0061fe" },
  icloud: { name: "iCloud Drive", color: "#4a9ff5" },
  box: { name: "Box", color: "#0061d5" },
  nas: { name: "NAS", color: "#8a8f98" },
};
const NAS_RECENTS = "notes.nas.recents";
const isWin = /Windows/i.test(navigator.userAgent);

/** Pastille colorée d'un service. */
function cloudBadge(kind) {
  const s = CLOUD_SERVICES[kind] || CLOUD_SERVICES.nas;
  return `<span class="cl-badge" style="--c:${s.color}">${svg(kind === "nas" || kind === "synology" || kind === "ugreen" ? "server" : "cloud")}</span>`;
}

/** Ouvre un dossier cloud comme projet (en choisissant d'abord un sous-dossier si `pick`). */
async function openCloudFolder(path, pick, title) {
  let dir = path;
  if (pick) {
    dir = await invoke("pick_folder", { title: title || "Choisis le dossier à ouvrir comme projet", start: path }).catch((e) => { toast(String(e), "error"); return null; });
    if (!dir) return false;
  }
  await openProject(dir);
  return true;
}

/** Se connecte à un NAS puis choisit le dossier à ouvrir. */
async function connectNas(address) {
  const a = String(address || "").trim();
  if (!a) { toast("Tape le nom ou l'adresse IP du NAS (ex. DS220, 192.168.1.20).", "info"); return false; }
  let root;
  try { root = await invoke("cloud_connect_nas", { address: a }); } catch (e) { toast(String(e), "error"); return false; }
  const recents = [a, ...cloudNasRecents().filter((x) => x.toLowerCase() !== a.toLowerCase())].slice(0, 6);
  localStorage.setItem(NAS_RECENTS, JSON.stringify(recents));
  if (!isWin) toast("Le NAS s'ouvre dans le gestionnaire de fichiers : une fois connecté, choisis son dossier.", "info");
  return openCloudFolder(root, true, "Choisis le dossier du NAS à ouvrir comme projet");
}
function cloudNasRecents() {
  try { return (JSON.parse(localStorage.getItem(NAS_RECENTS) || "[]") || []).filter((x) => typeof x === "string"); } catch { return []; }
}

/**
 * Remplit `box` avec la liste des dossiers cloud et la connexion NAS.
 * `done()` est appelé quand un projet a été ouvert (pour fermer la fenêtre).
 */
async function renderCloud(box, done = () => {}) {
  box.classList.add("cloud");
  box.innerHTML = `<div class="cl-loading muted">${svg("refresh")}<span>Recherche des dossiers cloud…</span></div>`;
  const places = await invoke("cloud_places").catch(() => []);
  if (!box.isConnected) return;
  const found = new Set(places.map((p) => p.kind));
  const missing = ["onedrive", "gdrive", "synology", "ugreen"].filter((k) => !found.has(k) && (isWin || k !== "onedrive"));
  const recents = cloudNasRecents();
  box.innerHTML = `
    <p class="cl-intro">Ouvre un dossier de ton cloud ou de ton NAS comme un projet : tes notes y sont enregistrées et l'application du service les synchronise sur tous tes appareils.</p>
    <div class="cl-sec">Sur cet ordinateur</div>
    ${places.length ? `<div class="cl-list">${places.map((p, i) => `
      <div class="cl-item" data-i="${i}">
        ${cloudBadge(p.kind)}
        <div class="cl-text"><b></b><small></small></div>
        <button class="btn primary cl-open" data-tip="Ouvrir ce dossier comme projet">Ouvrir</button>
        <button class="btn cl-pick" data-tip="Choisir un dossier à l'intérieur">Sous-dossier…</button>
        <button class="icon-btn cl-save" data-tip="Proposer ce dossier quand j'enregistre une note">${svg("download")}</button>
      </div>`).join("")}</div>`
      : `<div class="cl-none muted">Aucun dossier cloud trouvé. Installe l'application de ton service (ci-dessous), connecte-toi, puis clique sur « Actualiser ».</div>`}
    ${missing.length ? `<div class="cl-sec">Pas encore sur cet ordinateur</div><div class="cl-list">${missing.map((k) => `
      <div class="cl-item off" data-kind="${k}">
        ${cloudBadge(k)}
        <div class="cl-text"><b>${esc(CLOUD_SERVICES[k].name)}</b><small>${esc(CLOUD_SERVICES[k].how)}</small></div>
        <button class="btn cl-get">${svg("external")}<span>${k === "onedrive" ? "OneDrive" : "Installer"}</span></button>
      </div>`).join("")}</div>` : ""}
    <div class="cl-sec">NAS sur le réseau (Synology, UGREEN…)</div>
    <div class="cl-nas">
      ${cloudBadge("nas")}
      <input class="input cl-addr" type="text" spellcheck="false" autocomplete="off" placeholder="${isWin ? "Nom ou adresse du NAS : DS220, 192.168.1.20, \\\\nas\\home" : "Adresse du NAS : nas.local, 192.168.1.20, smb://nas/home"}">
      <button class="btn primary cl-connect">Se connecter</button>
    </div>
    ${recents.length ? `<div class="cl-chips">${recents.map((r, i) => `<button class="chip cl-chip" data-i="${i}">${svg("server")}<span></span></button>`).join("")}</div>` : ""}
    <small class="cl-help muted">${isWin
      ? "Windows te demande l'identifiant et le mot de passe du NAS (coche « Mémoriser » pour ne plus les taper). Notes ne les voit pas et ne les garde pas. Le partage de fichiers SMB doit être activé sur le NAS."
      : "Le Finder (ou le gestionnaire de fichiers) monte le partage et te demande le mot de passe ; choisis ensuite le dossier du NAS."}
      Hors de chez toi, utilise Synology Drive Client ou l'application UGREEN : leur dossier synchronisé apparaît dans la liste au-dessus.</small>
    <div class="cl-foot"><button class="btn ghost cl-refresh">${svg("refresh")}<span>Actualiser</span></button></div>`;

  box.querySelectorAll(".cl-item[data-i]").forEach((row) => {
    const p = places[+row.dataset.i];
    row.querySelector("b").textContent = p.name;
    row.querySelector("small").textContent = [p.detail, p.path].filter(Boolean).join(" · ");
    row.querySelector(".cl-text").dataset.tip = p.path;
    row.querySelector(".cl-open").addEventListener("click", async () => { if (await openCloudFolder(p.path, false)) done(); });
    row.querySelector(".cl-pick").addEventListener("click", async () => { if (await openCloudFolder(p.path, true)) done(); });
    row.querySelector(".cl-save").addEventListener("click", () => {
      changeSetting("saveDir", p.path);
      if (typeof renderFileChip === "function") renderFileChip();
      toast(`« Enregistrer » proposera maintenant ${p.name} (${p.path}).`, "ok");
    });
  });
  box.querySelectorAll(".cl-item[data-kind] .cl-get").forEach((b) => {
    const k = b.closest(".cl-item").dataset.kind;
    b.addEventListener("click", () => openLink(CLOUD_SERVICES[k].url));
  });
  const addr = box.querySelector(".cl-addr");
  const go = async (a) => {
    const btn = box.querySelector(".cl-connect");
    btn.disabled = true;
    btn.textContent = "Connexion…";
    const ok = await connectNas(a);
    if (btn.isConnected) { btn.disabled = false; btn.textContent = "Se connecter"; }
    if (ok) done();
  };
  box.querySelector(".cl-connect").addEventListener("click", () => go(addr.value));
  addr.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); go(addr.value); } });
  box.querySelectorAll(".cl-chip").forEach((c) => {
    const r = recents[+c.dataset.i];
    c.querySelector("span").textContent = r;
    c.dataset.tip = `Se reconnecter à ${r}`;
    c.addEventListener("click", () => { addr.value = r; go(r); });
  });
  box.querySelector(".cl-refresh").addEventListener("click", () => renderCloud(box, done));
  if (typeof syncAria === "function") box.querySelectorAll("[data-tip]").forEach((b) => syncAria(b));
}

/** Fenêtre « Cloud et NAS ». */
async function openCloud() {
  if (typeof flush === "function") await flush();
  hideTip();
  let close = null;
  await modal({
    className: "cloud-dialog",
    html: `<h3>${svg("cloud")}<span>Cloud et NAS</span></h3><div class="cl-body"></div>`,
    build: (d) => {
      close = () => d.querySelector(".d-actions .btn")?.click();
      renderCloud(d.querySelector(".cl-body"), () => close && close());
    },
    actions: [{ label: "Fermer", kind: "ghost", value: false, primary: true }],
  });
}
