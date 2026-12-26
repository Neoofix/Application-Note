"use strict";
/* ================== Git dans les projets ==================
   Partie interface de src-tauri/src/git.rs (qui lance le programme `git` de l'ordinateur).
   - Sous le nom du projet : la branche, le nombre de fichiers modifiés, ce qui est à envoyer ou à recevoir.
   - Dans l'arbre : fichiers nouveaux, modifiés, en conflit (couleur du nom et lettre), dossiers concernés (point).
   - Panneau « Versions (Git) » (Ctrl+Alt+G) : choisir les fichiers, écrire un message, enregistrer une version,
     envoyer / recevoir, branches, historique, conflits.
   - Clic sur un fichier : comparaison avant / après. Clic droit dans l'arbre : versions d'un fichier, et retour
     à l'une d'elles (le fichier actuel part dans la Corbeille).
   Rien ne se fait tout seul : Notes ne fait que lire l'état du dépôt. Connexion : demandée par Git, jamais par Notes.
   Désactivable dans Paramètres › Programmation (localStorage `notes.git`). */

Object.assign(ICONS, {
  branch: '<circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 7.5v9M18 10.5c0 4-6 3-10.5 6"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3.5 2"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
});

const GIT_KEY = "notes.git";
const gitPrefs = (() => { try { return JSON.parse(localStorage.getItem(GIT_KEY) || "{}") || {}; } catch { return {}; } })();
const gitOn = () => gitPrefs.on !== false;
const git = {
  /** Dernier état lu (git_status) et le projet auquel il correspond. */
  st: null,
  root: null,
  /** Fichiers décochés : « rel ». */
  off: new Set(),
  /** Message en cours d'écriture, gardé par projet. */
  msg: new Map(),
  log: [],
  logMore: false,
  /** Opération en cours : texte montré, ou null. */
  busy: null,
  net: false,
  seq: 0,
  timer: null,
  p: null,
  body: null,
};
const gitRoot = () => state.settings.project || null;
const gitVisible = () => !!git.p && extPanels.shown === git.p;
const GIT_KIND = { new: ["N", "Nouveau"], modified: ["M", "Modifié"], deleted: ["S", "Supprimé"], renamed: ["R", "Renommé"], conflict: ["!", "Conflit"] };
if (typeof EXT_RESERVED_KEYS !== "undefined") EXT_RESERVED_KEYS.add("ctrl+alt+g");
const gitS = (n, one, many = one + "s") => `${n} ${n > 1 ? many : one}`;

/* ---------- état ---------- */
function gitSoon(ms = 500) {
  clearTimeout(git.timer);
  if (gitOn() && gitRoot()) git.timer = setTimeout(gitRefresh, ms);
}
async function gitRefresh() {
  clearTimeout(git.timer);
  const root = gitRoot();
  if (!root || !gitOn()) { gitSet(null, root); return; }
  // une opération est en cours : elle relira l'état à la fin
  if (git.busy) return;
  const seq = ++git.seq;
  let st = null;
  try { st = await invoke("git_status", { root }); } catch (e) { st = { installed: true, repo: false, error: String(e), files: [], risks: [] }; }
  if (seq !== git.seq || root !== gitRoot()) return;
  gitSet(st, root);
}
function gitSet(st, root) {
  const other = root !== git.root;
  if (other) { git.off.clear(); git.log = []; }
  const head = (s) => s && `${s.branch}|${s.ahead}|${s.empty}|${s.repo}|${s.merging}|${s.upstream}`;
  const moved = other || head(st) !== head(git.st);
  git.st = st;
  git.root = root;
  if (st) for (const r of [...git.off]) if (!st.files.some((f) => f.rel === r)) git.off.delete(r);
  gitBar();
  gitMark();
  if (gitVisible()) { gitRender(); if (moved) gitLoadLog(); } else if (moved) git.log = [];
}
/** Lance une opération : une seule à la fois, fichiers ouverts enregistrés avant et relus après. */
async function gitDo(text, fn, { net = false, files = true } = {}) {
  if (git.busy) { toast("Git est déjà occupé.", "info"); return undefined; }
  git.busy = text;
  git.net = net;
  gitRender();
  gitBar();
  try {
    await flush();
    await state.queue;
    try { return await fn(git.root); } catch (e) {
      // première version : Git veut un nom et une adresse ; on les demande, puis on recommence
      if (String(e) !== "IDENTITE") throw e;
      return (await gitIdentity()) ? await fn(git.root) : undefined;
    }
  } catch (e) {
    gitProblem(String((e && e.message) || e));
    return undefined;
  } finally {
    git.busy = null;
    if (files) await gitReload();
    await gitRefresh();
    if (gitVisible()) gitLoadLog();
  }
}
/** Après une opération : la note affichée et l'arbre suivent les fichiers du disque. */
async function gitReload() {
  const n = active();
  if (n && inProject(n) && !state.dirty && !el.sheet.hidden) {
    const [exists] = await invoke("project_status", { paths: [parentOf(n.path)] }).catch(() => [true]);
    const there = exists && await invoke("fs_exists", { path: n.path }).catch(() => true);
    if (!there) closeEditor();
    else {
      const fresh = await invoke("check_note", { id: n.id }).catch(() => null);
      if (fresh && state.activeId === n.id && !state.dirty) {
        const top = el.page.scrollTop;
        upsert(fresh);
        renderNote(fresh, false);
        el.page.scrollTop = top;
        updateCard(n.id);
      }
    }
  }
  refreshTree();
  loadGraph();
}
async function gitProblem(msg) {
  if (msg === "Annulé.") { toast("Opération annulée.", "info"); return; }
  if (msg === "CONFLIT") {
    gitOpenPanel();
    toast("Les mêmes lignes ont changé des deux côtés : choisis quoi garder dans le panneau Git.", "info");
    return;
  }
  if (msg === "CONNEXION") {
    const win = /Windows/i.test(navigator.userAgent), mac = /Mac/i.test(navigator.userAgent);
    await modal({
      title: "Connexion au serveur impossible",
      text: win
        ? "Git n'a pas pu te connecter. D'habitude, une fenêtre « Connect to GitHub » s'ouvre : choisis « Sign in with your browser ». Si elle n'apparaît pas, réinstalle Git (Paramètres › Programmation), il contient ce qu'il faut."
        : `Git n'est pas encore connecté à ce serveur. ${mac ? "Installe GitHub CLI (« brew install gh »)" : "Installe GitHub CLI (paquet « gh »)"}, puis tape une fois « gh auth login » dans un terminal. Tu peux aussi utiliser l'adresse SSH du dépôt (git@…).`,
      actions: [{ label: "Fermer", kind: "primary", value: false, primary: true }],
    });
    return;
  }
  if (msg === "GIT_ABSENT") msg = "Git n'est pas installé.";
  toast(msg, "error");
}

/* ---------- barre sous le nom du projet, couleurs dans l'arbre ---------- */
function gitBar() {
  let b = $("gitBar");
  const s = git.st, show = gitOn() && !!s && s.repo && !!gitRoot() && !$("paneProject").hidden && !proj.head.hidden;
  if (!b) {
    b = document.createElement("button");
    b.type = "button";
    b.id = "gitBar";
    b.className = "git-bar";
    b.addEventListener("click", () => gitToggle());
    proj.head.after(b);
  }
  b.hidden = !show;
  if (!show) return;
  const n = s.files.length;
  const conflicts = s.files.filter((f) => f.kind === "conflict").length;
  b.innerHTML = `${svg("branch")}<span class="gb-name">${esc(s.risks.length ? "Git : à autoriser" : s.detached ? "Ancienne version" : s.branch || "Git")}</span>`
    + (git.busy ? `<span class="gb-busy">${esc(git.busy)}</span>`
      : (conflicts ? `<span class="gb-warn">${gitS(conflicts, "conflit")}</span>` : n ? `<span>${gitS(n, "changement")}${s.more ? " et plus" : ""}</span>` : "")
      + (s.behind ? `<span class="gb-sync">${svg("arrowDown")}${s.behind}</span>` : "") + (s.ahead ? `<span class="gb-sync">${svg("arrowUp")}${s.ahead}</span>` : ""));
  b.dataset.tip = "Versions du projet, avec Git (Ctrl+Alt+G)";
}
/** Colore les fichiers changés dans l'arbre du projet. */
function gitMark() {
  const s = git.st, map = new Map(), dirs = new Set();
  const key = (p) => normPath(p).normalize("NFC"); // macOS peut décomposer les accents
  if (gitOn() && s && s.repo && git.root === gitRoot()) {
    const root = key(git.root);
    for (const f of s.files) {
      const p = key(f.path);
      map.set(p, f.kind);
      for (let i = p.lastIndexOf("\\"); i > root.length; i = p.lastIndexOf("\\", i - 1)) {
        const d = p.slice(0, i);
        if (f.kind === "conflict") dirs.delete(d);
        dirs.add(d);
      }
    }
  }
  proj.tree.querySelectorAll(".tn[data-path]").forEach((r) => {
    const p = key(r.dataset.path);
    const k = r.dataset.dir ? (map.get(p) || (dirs.has(p) ? "inside" : "")) : map.get(p) || "";
    if ((r.dataset.git || "") === k) return;
    if (k) r.dataset.git = k; else delete r.dataset.git;
    let m = r.querySelector(".tn-git");
    if (!k) { m?.remove(); return; }
    if (!m) { m = document.createElement("span"); m.className = "tn-git"; r.appendChild(m); }
    m.textContent = k === "inside" ? "•" : GIT_KIND[k][0];
    m.setAttribute("aria-label", k === "inside" ? "Contient des changements" : GIT_KIND[k][1]);
  });
}

/* ---------- panneau ---------- */
function gitPanel() {
  if (git.p) return git.p;
  if (typeof extPanelHost !== "function") return null;
  extPanelHost();
  const body = document.createElement("div");
  body.className = "side-panel-body git-panel";
  body.hidden = true;
  document.querySelector("#sidePanel .side-panel-bodies").appendChild(body);
  const p = {
    id: "notes.git", title: "Versions (Git)", icon: "branch", body, button: null,
    shown() { gitRender(); gitRefresh(); gitLoadLog(); },
    hidden() {},
    hide() { if (extPanels.shown === p) extPanelShow(null); },
  };
  extPanels.list.push(p);
  git.p = p;
  git.body = body;
  body.addEventListener("click", gitClick);
  body.addEventListener("change", gitChange);
  body.addEventListener("input", (e) => { if (e.target.matches(".gp-msg")) { git.msg.set(git.root, e.target.value); gitButtons(); } });
  body.addEventListener("keydown", (e) => {
    if (e.target.matches(".gp-msg") && (e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); e.stopPropagation(); gitCommit(false); }
  });
  body.addEventListener("contextmenu", (e) => {
    const f = e.target.closest(".gp-file"), c = e.target.closest(".gp-commit");
    if (f) { e.preventDefault(); gitFileMenu(git.st.files[+f.dataset.i], { x: e.clientX, y: e.clientY }); }
    if (c) { e.preventDefault(); gitCommitMenu(git.log[+c.dataset.i], { x: e.clientX, y: e.clientY }); }
  });
  return p;
}
function gitOpenPanel() {
  if (!gitOn()) { gitPrefs.on = true; localStorage.setItem(GIT_KEY, JSON.stringify(gitPrefs)); }
  const p = gitPanel();
  if (p && extPanels.shown !== p) extPanelShow(p);
}
function gitToggle() { if (gitVisible()) extPanelShow(null); else gitOpenPanel(); }

const gitIntro = (title, text, buttons, extra = "") => `<div class="gp-intro"><div class="gp-ic">${svg("branch")}</div><b>${title}</b><p>${text}</p>${extra}${buttons.map(([a, label, primary]) => `<button type="button" class="btn${primary ? " primary" : ""}" data-a="${a}">${label}</button>`).join("")}</div>`;
function gitRender() {
  if (!gitVisible()) return;
  const b = git.body, s = git.st, root = gitRoot();
  const keepMsg = document.activeElement && document.activeElement.matches && document.activeElement.matches(".git-panel .gp-msg") ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  const top = b.scrollTop;
  const busy = git.busy ? `<div class="gp-busy"><span class="gp-spin"></span><span>${esc(git.busy)}</span>${git.net ? `<button type="button" class="btn ghost" data-a="cancel">Annuler</button>` : ""}</div>` : "";
  if (!root) b.innerHTML = busy + gitIntro("Aucun projet ouvert", "Git garde les versions d'un projet entier. Ouvre un projet, ou copie un dépôt de GitHub sur ton ordinateur.", [["clone", "Copier un dépôt en ligne…", true]]);
  else if (!s || git.root !== root) b.innerHTML = busy || `<div class="gp-busy"><span class="gp-spin"></span><span>Lecture du projet…</span></div>`;
  else if (!s.installed) {
    const win = /Windows/i.test(navigator.userAgent);
    b.innerHTML = busy + gitIntro("Git n'est pas installé", win ? "Git est le programme gratuit qui garde les versions de tes projets et les envoie sur GitHub. Notes peut l'installer pour toi."
      : /Mac/i.test(navigator.userAgent) ? "Ouvre le Terminal, tape « xcode-select --install », puis reviens ici." : "Installe le paquet « git » de ta distribution, puis reviens ici.",
    win ? [["install", "Installer Git", true], ["refresh", "J'ai fini, vérifier"]] : [["refresh", "Vérifier", true]]);
  } else if (s.error) b.innerHTML = busy + gitIntro("Impossible de lire ce dépôt", esc(s.error), [["refresh", "Réessayer", true]]);
  else if (!s.repo) b.innerHTML = busy + gitIntro("Garder les versions de ce projet", "Enregistre l'état de ton projet quand tu veux, compare avec avant, reviens en arrière, et envoie-le sur GitHub si tu veux le partager.",
    [["init", "Commencer", true], ["clone", "Copier un dépôt en ligne…"]], `<p class="gp-small">Un dossier caché « .git » est créé dans le projet. Rien n'est envoyé en ligne.</p>`);
  else if (s.risks.length) b.innerHTML = busy + gitIntro("Ce dépôt peut lancer des programmes", "Ses réglages Git contiennent des commandes. C'est normal pour certains projets, mais n'accepte que si tu sais d'où il vient.",
    [["trust", "Je connais ce dépôt, l'autoriser", true]], `<ul class="gp-risks">${s.risks.slice(0, 12).map((r) => `<li>${esc(r)}</li>`).join("")}</ul>`);
  else gitRenderRepo(b, s, busy);
  if (keepMsg) { const m = b.querySelector(".gp-msg"); if (m) { m.focus({ preventScroll: true }); m.setSelectionRange(...keepMsg); } }
  b.scrollTop = top;
  b.classList.toggle("is-busy", !!git.busy);
}
function gitSyncLabel(s) {
  if (!s.remote) return ["publish", "Mettre en ligne…", "upload", "Envoyer ce projet sur GitHub, ou un autre serveur Git"];
  if (s.ahead && s.behind) return ["sync", `Recevoir ${s.behind}, envoyer ${s.ahead}`, "refresh", "Reçoit les versions des autres, puis envoie les tiennes"];
  if (s.behind) return ["sync", `Recevoir ${s.behind}`, "arrowDown", "Reçoit les versions des autres"];
  if (s.ahead || !s.upstream) return ["sync", s.ahead ? `Envoyer ${s.ahead}` : "Envoyer", "arrowUp", `Envoie tes versions sur ${s.remote}`];
  return ["sync", "Synchroniser", "refresh", `Regarde s'il y a du nouveau sur ${s.remote}`];
}
function gitRenderRepo(b, s, busy) {
  const [a, label, icon, tip] = gitSyncLabel(s);
  const on = s.files.filter((f) => !git.off.has(f.rel)).length;
  const conflicts = s.files.filter((f) => f.kind === "conflict");
  const other = { rebase: "un « rebase »", "cherry-pick": "un « cherry-pick »", revert: "un « revert »" }[s.busy];
  b.innerHTML = `
    <div class="gp-top">
      <button type="button" class="gp-branch" data-a="branch" data-tip="Changer de branche" aria-haspopup="menu">${svg("branch")}<span>${esc(s.detached ? "Ancienne version" : s.branch || "?")}</span>${svg("chevron")}</button>
      <button type="button" class="btn gp-sync" data-a="${a}" data-tip="${esc(tip)}">${svg(icon)}<span>${label}</span></button>
      <button type="button" class="mini-btn" data-a="more" data-tip="Plus d'actions" aria-haspopup="menu">${svg("more")}</button>
    </div>${busy}
    ${other ? `<div class="gp-note">${other} a été commencé dans un autre programme : termine-le là-bas.</div>` : ""}
    ${s.top ? `<div class="gp-note">Ce projet est un dossier du dépôt « ${esc(fileName(s.top))} » : seuls ses fichiers sont montrés.</div>` : ""}
    ${s.merging ? `<div class="gp-note strong"><b>Fusion en cours</b><span>${conflicts.length ? `Les mêmes lignes ont changé des deux côtés. Clique sur ${conflicts.length > 1 ? "chaque fichier marqué" : "le fichier marqué"} « ! » et choisis quoi garder.` : "Tout est réglé : enregistre la version pour finir."}</span><button type="button" class="btn" data-a="abort">Abandonner la fusion</button></div>` : ""}
    <textarea class="gp-msg" rows="2" spellcheck="true" placeholder="Qu'est-ce que tu as changé ?" aria-label="Message de la version">${esc(git.msg.get(git.root) || (s.merging ? "Fusion" : ""))}</textarea>
    <div class="gp-commit-row"><button type="button" class="btn primary" data-a="commit" data-tip="Enregistre une version des fichiers cochés (Ctrl+Entrée)">${svg("check")}<span>Enregistrer la version</span></button>
      ${s.remote ? `<button type="button" class="btn" data-a="commitPush" data-tip="Enregistre une version, puis reçoit et envoie">${svg("arrowUp")}<span>et envoyer</span></button>` : ""}</div>
    <div class="gp-sec"><label class="gp-all"><input type="checkbox" data-c="all"${on === s.files.length && on ? " checked" : ""}${s.files.length && !s.merging ? "" : " disabled"}><span>Changements</span></label><span class="gp-n">${s.files.length ? `${on} sur ${s.files.length}${s.more ? "+" : ""}` : ""}</span>
      ${s.files.length && !s.merging ? `<button type="button" class="mini-btn" data-a="discardAll" data-tip="Annuler les changements des fichiers cochés">${svg("undo")}</button>` : ""}</div>
    <div class="gp-files">${s.files.length ? s.files.slice(0, 500).map((f, i) => gitFileRow(f, i, s.merging)).join("") + (s.files.length > 500 ? `<div class="gp-empty">… et ${s.files.length - 500} autres fichiers (ils comptent aussi).</div>` : "") : `<div class="gp-empty">${s.empty ? "Aucun fichier pour l'instant." : "Rien n'a changé depuis la dernière version."}</div>`}</div>
    <div class="gp-sec"><span>Historique</span></div>
    <div class="gp-log"></div>`;
  gitRenderLog();
  gitButtons();
}
function gitFileRow(f, i, merging) {
  const cut = f.rel.lastIndexOf("/"), name = f.rel.slice(cut + 1), dir = f.rel.slice(0, Math.max(0, cut));
  const [letter, label] = GIT_KIND[f.kind];
  return `<div class="gp-file k-${f.kind}" data-i="${i}">${merging ? "" : `<input type="checkbox" data-c="file" aria-label="Mettre ${esc(name)} dans la version"${git.off.has(f.rel) ? "" : " checked"}>`}
    <button type="button" class="gp-open" data-a="file" data-tip="${esc(label + " : " + f.rel + (f.from ? `\n(avant : ${f.from})` : ""))}"><span class="gp-name">${esc(name)}</span><small>${esc(f.from ? `${f.from} →` : dir)}</small></button><span class="gp-k" aria-label="${label}">${letter}</span></div>`;
}
/** Boutons selon ce qui est coché et écrit (sans tout redessiner pendant la frappe). */
function gitButtons() {
  const s = git.st, b = git.body;
  if (!s || !b) return;
  const some = s.merging ? !s.files.some((f) => f.kind === "conflict") : s.files.some((f) => !git.off.has(f.rel));
  const msg = !!(b.querySelector(".gp-msg")?.value || "").trim();
  b.querySelectorAll('[data-a="commit"], [data-a="commitPush"]').forEach((x) => { x.disabled = !some || !msg || !!git.busy || !!s.busy; });
}

/* ---------- historique ---------- */
async function gitLoadLog(more = false) {
  const root = gitRoot(), s = git.st;
  if (!root || !s || !s.repo || s.risks.length || git.root !== root) return;
  const list = await invoke("git_log", { root, rel: null, skip: more ? git.log.length : 0, count: 30 }).catch(() => []);
  if (root !== git.root) return;
  git.log = more ? [...git.log, ...list] : list;
  git.logMore = list.length === 30;
  gitRenderLog();
}
const gitDate = (at) => { const ms = at * 1000; return Date.now() - ms < 6 * 86400000 ? relTime(ms) : new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric" }).format(ms); };
function gitCommitRow(c, i) {
  return `<button type="button" class="gp-commit${c.local ? " local" : ""}" data-a="commitOpen" data-i="${i}" data-tip="${esc(c.author)}, ${new Date(c.at * 1000).toLocaleString("fr-FR")}${c.local && git.st?.remote ? "\nPas encore envoyée" : ""}">
    <span class="gc-dot"></span><span class="gc-text"><span class="gc-title">${esc(c.title || "(sans message)")}</span><small>${esc(gitDate(c.at))}${c.refs.length ? ` · ${c.refs.slice(0, 3).map((r) => `<b>${esc(r)}</b>`).join(" ")}` : ""}</small></span></button>`;
}
function gitRenderLog() {
  const box = git.body && git.body.querySelector(".gp-log");
  if (!box) return;
  box.innerHTML = git.log.length ? git.log.map(gitCommitRow).join("") + (git.logMore ? `<button type="button" class="btn ghost" data-a="logMore">Voir plus</button>` : "")
    : `<div class="gp-empty">Aucune version pour l'instant. Écris un message, puis « Enregistrer la version ».</div>`;
}

/* ---------- actions ---------- */
function gitChange(e) {
  const c = e.target.dataset.c;
  if (!c || !git.st) return;
  if (c === "all") { git.off.clear(); if (!e.target.checked) git.st.files.forEach((f) => git.off.add(f.rel)); } else {
    const f = git.st.files[+e.target.closest(".gp-file").dataset.i];
    if (e.target.checked) git.off.delete(f.rel); else git.off.add(f.rel);
  }
  const on = git.st.files.filter((f) => !git.off.has(f.rel)).length;
  git.body.querySelectorAll('[data-c="file"]').forEach((x) => { x.checked = !git.off.has(git.st.files[+x.closest(".gp-file").dataset.i].rel); });
  git.body.querySelector('[data-c="all"]').checked = on === git.st.files.length;
  git.body.querySelector(".gp-n").textContent = `${on} sur ${git.st.files.length}${git.st.more ? "+" : ""}`;
  gitButtons();
}
function gitClick(e) {
  const t = e.target.closest("[data-a]");
  if (!t || t.disabled) return;
  const s = git.st;
  switch (t.dataset.a) {
    case "cancel": invoke("git_cancel"); break;
    case "refresh": gitRefresh(); break;
    case "install": installTool("git").then((c) => { if (c === 0) gitRefresh(); }); break;
    case "init": gitDo("Création…", (root) => invoke("git_init", { root })); break;
    case "clone": gitClone(); break;
    case "trust": gitDo("Lecture du projet…", (root) => invoke("git_trust", { root }), { files: false }); break;
    case "publish": gitPublish(); break;
    case "sync": gitSync(); break;
    case "branch": gitBranchMenu(t); break;
    case "more": gitMore(t); break;
    case "abort": gitAbort(); break;
    case "commit": gitCommit(false); break;
    case "commitPush": gitCommit(true); break;
    case "discardAll": gitDiscard(s.files.filter((f) => !git.off.has(f.rel))); break;
    case "file": gitOpenFile(s.files[+t.closest(".gp-file").dataset.i], t); break;
    case "commitOpen": gitShowCommit(git.log[+t.dataset.i]); break;
    case "logMore": gitLoadLog(true); break;
  }
}
async function gitCommit(push) {
  const s = git.st, message = (git.body.querySelector(".gp-msg")?.value || "").trim();
  if (!s || git.busy) return;
  if (!message) { git.body.querySelector(".gp-msg")?.focus(); return; }
  // un fichier renommé : l'ancien nom fait partie du changement
  const files = s.files.filter((f) => !git.off.has(f.rel)).flatMap((f) => (f.from ? [f.rel, f.from] : [f.rel]));
  if (!files.length && !s.merging) return;
  if (s.more && !git.off.size) { toast(`Plus de ${s.files.length} fichiers d'un coup : ajoute les dossiers inutiles à .gitignore, puis recommence.`, "error"); return; }
  const key = git.root;
  const id = await gitDo("Enregistrement de la version…", (root) => invoke("git_commit", { root, files, message }).then((r) => { git.msg.delete(key); return r; }), { files: false });
  if (!id) return;
  if (push) await gitSync(); else okToast("Version enregistrée");
}
async function gitSync() {
  const r = await gitDo("Échange avec le serveur…", (root) => invoke("git_sync", { root, pull: true, push: true }), { net: true });
  if (!r) return;
  const parts = [r.received ? `${gitS(r.received, "version")} ${r.received > 1 ? "reçues" : "reçue"}` : "", r.sent ? `${gitS(r.sent, "version")} ${r.sent > 1 ? "envoyées" : "envoyée"}` : ""].filter(Boolean);
  toast(parts.length ? parts.join(", ") : "Tout est déjà à jour.", "ok");
}
async function gitAbort() {
  const ok = await modal({ title: "Abandonner la fusion ?", text: "Les fichiers reviennent comme avant la fusion. Ce que tu as choisi dans les conflits est perdu ; tes versions et celles en ligne restent.", actions: [{ label: "Continuer la fusion", kind: "ghost", value: false }, { label: "Abandonner", kind: "danger-solid", value: true, primary: true }] });
  if (ok.value) gitDo("Retour en arrière…", (root) => invoke("git_merge_abort", { root }));
}
async function gitDiscard(files) {
  files = files.filter((f) => f.kind !== "conflict");
  if (!files.length) return;
  const one = files.length === 1;
  const res = await modal({
    title: one ? `Annuler les changements de « ${fileName(files[0].path)} » ?` : `Annuler les changements de ${files.length} fichiers ?`,
    text: `${one && files[0].kind === "new" ? "Ce fichier n'est dans aucune version : il ira" : "L'état de la dernière version revient. Les fichiers actuels iront"} dans la Corbeille de l'ordinateur, au cas où.`,
    actions: [{ label: "Garder", kind: "ghost", value: false }, { label: "Annuler les changements", kind: "danger-solid", value: true, primary: true }],
  });
  if (!res.value) return;
  const failed = await gitDo("Retour à la dernière version…", (root) => invoke("git_discard", { root, files: files.map((f) => ({ rel: f.rel, from: f.from || null })) }));
  if (failed && failed.length) toast(failed[0] + (failed.length > 1 ? ` (et ${failed.length - 1} autres)` : ""), "error"); else if (failed) okToast("Changements annulés");
}
function gitOpenFile(f, at) {
  if (f.kind === "conflict") { gitConflictMenu(f, at); return; }
  gitCompare({ title: "Changements", files: git.st.files.filter((x) => x.kind !== "conflict"), start: f.rel, live: true });
}
function gitConflictMenu(f, at) {
  const pick = (keep) => gitDo("Choix enregistré…", (root) => invoke("git_resolve", { root, rel: f.rel, keep }));
  openMenu([
    { head: "Que garder dans ce fichier ?" },
    { label: "Ma version", icon: "check", fn: () => pick("mine") },
    { label: "La version reçue", icon: "arrowDown", fn: () => pick("theirs") },
    null,
    { label: "Ouvrir pour mélanger les deux", icon: "edit", fn: () => { openTreeFile(f.path); toast("Entre <<<<<<< et ======= : ta version ; entre ======= et >>>>>>> : celle reçue. Garde ce que tu veux, efface ces marques, puis choisis « C'est réglé ».", "info"); } },
    { label: "C'est réglé (fichier corrigé à la main)", icon: "checkSquare", fn: () => pick("done") },
  ], at, "left");
}
function gitFileMenu(f, at) {
  if (f.kind === "conflict") { gitConflictMenu(f, at); return; }
  openMenu([
    { label: "Voir les changements", icon: "columns", fn: () => gitOpenFile(f) },
    ...(f.kind !== "deleted" ? [{ label: "Ouvrir le fichier", icon: "fileText", fn: () => openTreeFile(f.path) }] : []),
    ...(f.kind !== "new" ? [{ label: "Versions de ce fichier…", icon: "history", fn: () => gitFileHistory(f.path) }] : []),
    null,
    { label: "Annuler les changements…", icon: "undo", kind: "danger", fn: () => gitDiscard([f]) },
  ], at, "left");
}
function gitCommitMenu(c, at) {
  openMenu([
    { label: "Voir ce qui a changé", icon: "columns", fn: () => gitShowCommit(c) },
    { label: "Copier le numéro de la version", icon: "copy", fn: () => copyText(c.id, "Numéro copié") },
    ...(c === git.log[0] && c.local && c.parents === 1 ? [null, { label: "Annuler cette version (garder les fichiers)", icon: "undo", fn: () => gitDo("Annulation…", (root) => invoke("git_undo_commit", { root }).then(() => { git.msg.set(root, [c.title, c.body].filter(Boolean).join("\n\n")); })) }] : []),
  ], at, "left");
}
async function gitBranchMenu(at) {
  const root = git.root;
  const list = await invoke("git_branches", { root }).catch((e) => { toast(String(e), "error"); return null; });
  if (!list || root !== git.root) return;
  const go = (name, create) => gitDo(`Passage sur « ${name} »…`, (r) => invoke("git_switch", { root: r, name, create }));
  const others = list.filter((b) => !b.current && !b.online);
  openMenu([
    { head: "Branches" },
    ...list.slice(0, 25).map((b) => ({ label: b.name + (b.online ? " (en ligne)" : ""), check: b.current, fn: () => { if (!b.current) go(b.name, false); } })),
    null,
    { label: "Nouvelle branche…", icon: "plus", fn: async () => {
      const r = await modal({ html: `<h3>Nouvelle branche</h3><p>Une branche permet d'essayer quelque chose sans toucher à « ${esc(git.st.branch || "")} ».</p><label class="field"><span>Nom</span><input id="gitBr" type="text" autocomplete="off" spellcheck="false" placeholder="essai"></label>`, focus: "#gitBr", actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Créer", kind: "primary", value: true, primary: true }] });
      const name = r.value ? r.dialog.querySelector("#gitBr").value.trim().replace(/\s+/g, "-") : "";
      if (name) go(name, true);
    } },
    ...others.slice(0, 8).map((b) => ({ label: `Ajouter le travail de « ${b.name} » ici`, icon: "branch", fn: () => gitDo(`Fusion de « ${b.name} »…`, (r) => invoke("git_merge", { root: r, name: b.name })) })),
  ], at, "left");
}
function gitMore(at) {
  const s = git.st;
  openMenu([
    { label: "Actualiser", icon: "refresh", fn: () => { gitRefresh(); gitLoadLog(); } },
    ...(s.remote ? [{ label: "Regarder s'il y a du nouveau en ligne", icon: "cloud", fn: () => gitDo("Vérification…", (root) => invoke("git_fetch", { root }), { net: true, files: false }) }] : []),
    ...(s.remote && /^https:\/\//.test(s.remote) ? [{ label: "Ouvrir la page du dépôt", icon: "external", fn: () => openLink(s.remote.replace(/\.git$/, "")) }] : []),
    null,
    { label: s.remote ? "Changer l'adresse en ligne…" : "Mettre en ligne…", icon: "upload", fn: gitPublish },
    { label: "Nom et adresse e-mail…", icon: "edit", fn: gitIdentity },
    { label: "Fichiers ignorés (.gitignore)", icon: "fileText", fn: gitIgnore },
    { label: "Copier un autre dépôt en ligne…", icon: "download", fn: gitClone },
  ], at);
}
async function gitIgnore() {
  const path = joinPath(git.root, ".gitignore");
  try {
    if (!(await invoke("fs_exists", { path }))) await invoke("fs_write_text", { path, text: "# Un nom de fichier ou de dossier par ligne : Git ne les suit pas\n" });
    openTreeFile(path);
  } catch (e) { toast(String(e), "error"); }
}

/* ---------- fenêtres ---------- */
/** Nom et e-mail écrits dans chaque version. */
async function gitIdentity() {
  const s = git.st || {};
  const r = await modal({
    html: `<h3>Qui es-tu pour Git ?</h3><p>Ce nom et cette adresse sont écrits dans chaque version, et visibles de tous si tu mets le projet en ligne.</p>
      <label class="field"><span>Nom ou pseudo</span><input id="giName" type="text" autocomplete="off" spellcheck="false"></label>
      <label class="field"><span>Adresse e-mail <em>(pour rester discret : l'adresse « noreply » donnée par GitHub, Settings › Emails)</em></span><input id="giMail" type="text" autocomplete="off" spellcheck="false" placeholder="pseudo@users.noreply.github.com"></label>
      <label class="d-check"><input id="giAll" type="checkbox" checked><span>Pour tous mes projets sur cet ordinateur</span></label><small class="an-err" hidden></small>`,
    focus: "#giName",
    build: (d) => { d.querySelector("#giName").value = s.name || ""; d.querySelector("#giMail").value = s.email || ""; },
    validate: (d, v) => {
      if (!v) return true;
      const n = d.querySelector("#giName").value.trim(), m = d.querySelector("#giMail").value.trim(), err = d.querySelector(".an-err");
      const bad = !n ? "Donne un nom ou un pseudo." : !/^\S+@\S+$/.test(m) ? "Donne une adresse e-mail." : "";
      err.textContent = bad;
      err.hidden = !bad;
      return !bad;
    },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Enregistrer", kind: "primary", value: true, primary: true }],
  });
  if (!r.value) return false;
  const v = (id) => r.dialog.querySelector(id);
  try { await invoke("git_identity", { root: git.root, name: v("#giName").value, email: v("#giMail").value, global: v("#giAll").checked }); gitSoon(0); return true; } catch (e) { toast(String(e), "error"); return false; }
}
/** Adresse d'un dépôt : https, ssh, git@… (vérifiée aussi en Rust). */
const gitUrlOk = (u) => /^(https|ssh):\/\/[^\s/-][^\s/]*\/\S+$/.test(u) || /^[\w.-]+@[\w.-]+:[^\s/:-]\S*$/.test(u) || /^([a-z]:\\|\\\\|\/)\S/i.test(u);
async function gitPublish() {
  const s = git.st, name = (fileName(git.root) || "projet").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "-");
  const r = await modal({
    className: "git-publish",
    html: `<h3>${s.remote ? "Adresse en ligne du projet" : "Mettre le projet en ligne"}</h3>
      <ol class="git-steps"><li><b>Crée un dépôt vide</b> sur GitHub, sans README ni licence. « Private » : toi seul peux le voir.<br><button type="button" class="btn" id="gpNew">${svg("external")}<span>Créer le dépôt sur GitHub</span></button></li>
      <li><b>Colle son adresse ici</b> (GitLab, Codeberg ou un NAS marchent aussi).<label class="field"><input id="gpUrl" type="text" autocomplete="off" spellcheck="false" placeholder="https://github.com/pseudo/${esc(name)}.git"></label></li></ol>
      <p class="gp-small">À la première fois, Git ouvre sa propre fenêtre pour te connecter. Notes ne voit jamais ton mot de passe.</p><small class="an-err" hidden></small>`,
    focus: "#gpUrl",
    build: (d) => {
      d.querySelector("#gpUrl").value = s.remote || "";
      d.querySelector("#gpNew").addEventListener("click", () => openLink(`https://github.com/new?name=${encodeURIComponent(name)}&visibility=private`));
    },
    validate: (d, v) => {
      const ok = !v || gitUrlOk(d.querySelector("#gpUrl").value.trim()), err = d.querySelector(".an-err");
      err.textContent = "Colle l'adresse du dépôt : elle commence par https:// (ou git@).";
      err.hidden = ok;
      return ok;
    },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: s.remote ? "Enregistrer" : "Mettre en ligne", kind: "primary", value: true, primary: true }],
  });
  if (!r.value) return;
  const url = r.dialog.querySelector("#gpUrl").value.trim();
  const had = !!s.remote, empty = s.empty;
  const ok = await gitDo("Enregistrement de l'adresse…", (root) => invoke("git_set_remote", { root, url }).then(() => true), { files: false });
  if (!ok || had) return;
  if (empty) toast("L'adresse est enregistrée. Enregistre une première version, puis envoie-la.", "info"); else await gitSync();
}
async function gitClone() {
  let parent = null;
  const r = await modal({
    html: `<h3>Copier un dépôt en ligne</h3><p>Tout le projet et ses versions sont téléchargés dans un nouveau dossier, puis ouverts dans Notes.</p>
      <label class="field"><span>Adresse</span><input id="gcUrl" type="text" autocomplete="off" spellcheck="false" placeholder="https://github.com/pseudo/projet"></label>
      <div class="field"><span>Dossier</span><button type="button" class="btn" id="gcDir">${svg("folder")}<span>Documents › Projets Notes</span></button></div><small class="an-err" hidden></small>`,
    focus: "#gcUrl",
    build: (d) => d.querySelector("#gcDir").addEventListener("click", async () => {
      const p = await invoke("pick_folder", { title: "Où mettre le projet ?" }).catch(() => null);
      if (p) { parent = p; d.querySelector("#gcDir span").textContent = p; }
    }),
    validate: (d, v) => {
      const ok = !v || gitUrlOk(d.querySelector("#gcUrl").value.trim()), err = d.querySelector(".an-err");
      err.textContent = "Colle l'adresse du dépôt : elle commence par https:// (ou git@).";
      err.hidden = ok;
      return ok;
    },
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Copier", kind: "primary", value: true, primary: true }],
  });
  if (!r.value) return;
  gitOpenPanel();
  const url = r.dialog.querySelector("#gcUrl").value.trim();
  const dir = await gitDo("Téléchargement du dépôt…", () => invoke("git_clone", { url, parent }), { net: true, files: false });
  if (dir) { await openProject(dir); toast("Projet copié et ouvert.", "ok"); }
}

/* ---------- comparer ---------- */
/** Texte unifié de git -> [{ t: "hunk" | " " | "+" | "-", a, b, text, from, to }] ; from/to : partie changée de la ligne. */
function gitParseDiff(text) {
  const out = [];
  let a = 0, b = 0, on = false;
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  for (const raw of lines) {
    const l = raw.replace(/\r$/, "");
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(l);
    if (h) { on = true; a = +h[1]; b = +h[2]; out.push({ t: "hunk", text: h[3].trim(), a, b }); continue; }
    if (l.startsWith("diff --git ")) { on = false; continue; }
    if (!on) continue;
    const t = l[0];
    if (t === "+") out.push({ t, b: b++, text: l.slice(1) });
    else if (t === "-") out.push({ t, a: a++, text: l.slice(1) });
    else if (t === " " || l === "") out.push({ t: " ", a: a++, b: b++, text: l.slice(1) });
    // « \ No newline at end of file » : sans intérêt ici
  }
  // lignes remplacées une par une : on repère la partie qui change
  for (let i = 0; i < out.length; i++) {
    if (out[i].t !== "-") continue;
    let j = i; while (out[j] && out[j].t === "-") j++;
    let k = j; while (out[k] && out[k].t === "+") k++;
    if (j - i === k - j) for (let n = 0; n < j - i; n++) gitWords(out[i + n], out[j + n]);
    i = Math.max(i, k - 1);
  }
  return out;
}
function gitWords(x, y) {
  const p = [...x.text], q = [...y.text];
  let s = 0, e = 0;
  while (s < p.length && s < q.length && p[s] === q[s]) s++;
  while (e < p.length - s && e < q.length - s && p[p.length - 1 - e] === q[q.length - 1 - e]) e++;
  // presque tout a changé : rien à souligner
  if (s + e < Math.min(p.length, q.length) * 0.3) return;
  x.mark = [p.slice(0, s).join(""), p.slice(s, p.length - e).join(""), p.slice(p.length - e).join("")];
  y.mark = [q.slice(0, s).join(""), q.slice(s, q.length - e).join(""), q.slice(q.length - e).join("")];
}
function gitDiffHtml(rows, max) {
  return `<table class="gd-table"><tbody>${rows.slice(0, max).map((r, i) => {
    if (r.t === "hunk") return i || r.a > 1 || r.b > 1 ? `<tr class="gd-hunk"><td colspan="3"></td><td>${esc(r.text || "…")}</td></tr>` : "";
    const body = r.mark ? `${esc(r.mark[0])}<b>${esc(r.mark[1])}</b>${esc(r.mark[2])}` : esc(r.text);
    return `<tr class="${r.t === "+" ? "add" : r.t === "-" ? "del" : ""}"><td class="gd-n">${r.a ?? ""}</td><td class="gd-n">${r.b ?? ""}</td><td class="gd-s">${r.t === " " ? "" : r.t === "-" ? "−" : "+"}</td><td class="gd-l">${body || " "}</td></tr>`;
  }).join("")}</tbody></table>${rows.length > max ? `<button type="button" class="btn gd-more">Afficher les ${rows.length - max} lignes suivantes</button>` : ""}`;
}
/**
 * Fenêtre de comparaison : liste à gauche, changements à droite.
 * files + rev : fichiers d'une version ; files + live : changements pas encore enregistrés ;
 * commits + path : versions d'un seul fichier.
 */
function gitCompare({ title, sub = "", files = null, commits = null, start = null, rev = null, live = false, path = null, rel = null, more = null }) {
  const root = git.root;
  let i = files ? Math.max(0, files.findIndex((f) => f.rel === start)) : 0, seq = 0, el2 = null;
  const list = files || commits;
  const draw = async () => {
    const d = el2, item = list[i], out = d.querySelector(".gd-out"), n = ++seq;
    d.querySelectorAll(".gd-item").forEach((x) => { const on = +x.dataset.i === i; x.classList.toggle("on", on); if (on) x.scrollIntoView({ block: "nearest" }); });
    const f = files ? item : { rel: item.path || rel, from: null };
    d.querySelector(".gd-file").textContent = files ? (f.from ? `${f.from} → ${f.rel}` : f.rel) : item.title;
    d.querySelectorAll("[data-only]").forEach((b) => { b.hidden = b.dataset.only === "open" ? item.kind === "deleted" : b.dataset.only === "file" ? !files || item.kind === "deleted" : false; });
    out.innerHTML = `<div class="gd-msg">Lecture…</div>`;
    let r;
    try { r = await invoke("git_diff", { root, rel: f.rel, from: f.from || null, rev: files ? rev : item.id }); } catch (e) { if (n === seq) out.innerHTML = `<div class="gd-msg">${esc(String(e))}</div>`; return; }
    if (n !== seq) return;
    const rows = gitParseDiff(r.text);
    if (r.binary) { out.innerHTML = `<div class="gd-msg">Ce n'est pas un fichier texte : Notes ne peut pas montrer ce qui a changé dedans.</div>`; return; }
    if (!rows.length) { out.innerHTML = `<div class="gd-msg">${f.from ? "Le fichier a seulement changé de nom." : "Aucune ligne n'a changé (fichier vide, ou seulement ses droits)."}</div>`; return; }
    let max = 3000;
    const show = () => {
      out.innerHTML = gitDiffHtml(rows, max) + (r.cut ? `<div class="gd-msg">Comparaison trop longue : la fin n'est pas montrée.</div>` : "");
      out.querySelector(".gd-more")?.addEventListener("click", () => { max += 6000; show(); });
    };
    show();
    out.scrollTop = 0;
    const plus = rows.filter((x) => x.t === "+").length, minus = rows.filter((x) => x.t === "-").length;
    d.querySelector(".gd-count").innerHTML = `<span class="add">+${plus}</span> <span class="del">−${minus}</span>`;
  };
  const itemHtml = (x, k) => (files
    ? `<button type="button" class="gd-item k-${x.kind}" data-i="${k}" data-tip="${esc(x.rel)}"><span class="gp-name">${esc(x.rel.split("/").pop())}</span><span class="gp-k">${GIT_KIND[x.kind][0]}</span></button>`
    : `<button type="button" class="gd-item" data-i="${k}"><span class="gc-text"><span class="gc-title">${esc(x.title || "(sans message)")}</span><small>${esc(gitDate(x.at))}, ${esc(x.author)}</small></span></button>`);
  let act = null;
  return modal({
    className: "git-compare",
    html: `<div class="gd-head"><div><h3>${esc(title)}</h3>${sub}</div></div>
      <div class="gd-body"><div class="gd-list" tabindex="-1">${list.map(itemHtml).join("")}${more ? `<button type="button" class="btn ghost gd-older">Plus anciennes</button>` : ""}</div>
      <div class="gd-main"><div class="gd-bar"><span class="gd-file"></span><span class="gd-count"></span>
        ${live ? `<button type="button" class="btn" data-do="open" data-only="open">Ouvrir</button><button type="button" class="btn danger" data-do="discard">Annuler les changements…</button>`
          : `<button type="button" class="btn" data-do="restore" data-only="${files ? "file" : "all"}">Revenir à cette version…</button>`}</div>
      <div class="gd-out" tabindex="0"></div></div></div>`,
    build: (d) => {
      el2 = d;
      const box = d.querySelector(".gd-list");
      box.addEventListener("click", async (e) => {
        const b = e.target.closest(".gd-item");
        if (b) { i = +b.dataset.i; draw(); return; }
        const o = e.target.closest(".gd-older");
        if (!o) return;
        o.disabled = true;
        const add = await more(list.length);
        const at = list.length;
        list.push(...add);
        o.insertAdjacentHTML("beforebegin", add.map((x, k) => itemHtml(x, at + k)).join(""));
        if (add.length < 50) o.remove(); else o.disabled = false;
      });
      d.addEventListener("keydown", (e) => {
        if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || !e.target.closest(".gd-list, .d-actions")) return;
        e.preventDefault();
        const k = Math.min(list.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)));
        if (k !== i) { i = k; draw(); d.querySelector(`.gd-item[data-i="${i}"]`)?.focus(); }
      });
      d.querySelector(".gd-bar").addEventListener("click", (e) => {
        const b = e.target.closest("[data-do]");
        if (!b) return;
        act = { do: b.dataset.do, item: list[i] };
        d.querySelector(".d-actions .btn").click();
      });
      draw();
    },
    actions: [{ label: "Fermer", kind: "ghost", value: null, primary: true }],
  }).then(() => {
    if (!act) return;
    const { item } = act;
    if (act.do === "open") openTreeFile(item.path);
    else if (act.do === "discard") gitDiscard([item]);
    else gitRestore(files ? { rel: item.rel, path: item.path, old: null, rev, at: commits ? item.at : null } : { rel, path, old: item.path && item.path !== rel ? item.path : null, rev: item.id, at: item.at });
  });
}
async function gitRestore({ rel, path, old, rev, at }) {
  const res = await modal({
    title: `Revenir à cette version de « ${fileName(path)} » ?`,
    text: `Le fichier reprend son contenu${at ? ` du ${new Date(at * 1000).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}` : " d'alors"}. Le fichier actuel va dans la Corbeille de l'ordinateur, et les autres versions restent.`,
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Revenir à cette version", kind: "primary", value: true, primary: true }],
  });
  if (!res.value) return;
  const ok = await gitDo("Retour à l'ancienne version…", (root) => invoke("git_restore", { root, rev, rel, old }).then(() => true));
  if (ok) okToast(`« ${fileName(path)} » est revenu à cette version.`);
}
async function gitShowCommit(c) {
  if (!c) return;
  const files = await invoke("git_show", { root: git.root, rev: c.id }).catch((e) => { toast(String(e), "error"); return null; });
  if (!files) return;
  if (!files.length) { toast("Aucun fichier du projet n'a changé dans cette version.", "info"); return; }
  gitCompare({ title: c.title || "(sans message)", files, rev: c.id, sub: `${c.body ? `<p class="gd-body-text">${esc(c.body)}</p>` : ""}<small>${esc(c.author)}, ${new Date(c.at * 1000).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}</small>` });
}
/** Versions d'un fichier du projet (clic droit dans l'arbre, menu du panneau). */
async function gitFileHistory(path) {
  if (!git.st || !git.st.repo || git.root !== gitRoot()) { gitOpenPanel(); return; }
  await flush();
  const root = git.root, rel = path.slice(root.length).replace(/^[\\/]+/, "").replace(/\\/g, "/");
  const get = (skip) => invoke("git_log", { root, rel, skip, count: 50 });
  const commits = await get(0).catch((e) => { toast(String(e), "error"); return null; });
  if (!commits) return;
  if (!commits.length) { toast("Ce fichier n'est encore dans aucune version.", "info"); return; }
  gitCompare({ title: `Versions de « ${fileName(path)} »`, commits, path, rel, more: commits.length === 50 ? get : null });
}
/** Lignes ajoutées au menu de l'arbre (projet.js). */
function gitTreeItems(path, isDir) {
  if (!gitOn() || isDir || !git.st || !git.st.repo || git.st.risks.length) return [];
  const f = git.st.files.find((x) => normPath(x.path) === normPath(path));
  return [
    ...(f && f.kind !== "conflict" ? [["columns", "Voir les changements", () => gitOpenFile(f)]] : []),
    ...(!f || f.kind !== "new" ? [["history", "Versions de ce fichier…", () => gitFileHistory(path)]] : []),
  ];
}

/* ---------- suivre le projet (appelé par projet.js) ---------- */
function gitProject() {
  gitBar();
  if (gitVisible()) gitRender();
  gitSoon(git.root === gitRoot() ? 400 : 0);
}
function gitStart() {
  window.addEventListener("focus", () => gitSoon(300));
  listen("run-exit", () => gitSoon(600));
  listen("project-imported", () => gitSoon(600));
}

document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || !e.altKey || e.shiftKey || (e.key.toLowerCase() !== "g" && e.code !== "KeyG")) return;
  if (document.querySelector(".tour, .backdrop")) return;
  e.preventDefault();
  e.stopPropagation();
  gitToggle();
}, true);
BUILTIN_COMMANDS.push(
  ["git", "Versions du projet, avec Git (Ctrl+Alt+G)", () => gitToggle()],
  ["git-synchroniser", "Git : recevoir et envoyer", () => { gitOpenPanel(); if (git.st && git.st.remote) gitSync(); }],
  ["git-versions-fichier", "Git : versions du fichier ouvert", () => { const n = active(); if (n && n.path && inProject(n)) gitFileHistory(n.path); else toast("Ouvre d'abord un fichier du projet.", "info"); }],
  ["git-copier", "Git : copier un dépôt en ligne (clone)", () => gitClone()],
);
SHORTCUTS.push(["Ctrl + Alt + G", "Versions du projet (Git)"]);

/** Paramètres › Programmation (appelé par ideSettings de console.js). */
function gitSettingRow() {
  const row = document.createElement("div");
  row.className = "s-row";
  row.innerHTML = `<div><b>Git dans les projets</b><small>Fichiers modifiés en couleur dans l'arbre, versions, GitHub (Ctrl+Alt+G). Rien ne se fait sans toi.</small></div><button class="switch" role="switch"><span class="knob"></span></button>`;
  const b = row.querySelector("button"), draw = () => { b.classList.toggle("on", gitOn()); b.setAttribute("aria-checked", String(gitOn())); };
  b.addEventListener("click", () => {
    gitPrefs.on = !gitOn();
    localStorage.setItem(GIT_KEY, JSON.stringify(gitPrefs));
    draw();
    if (!gitOn() && gitVisible()) extPanelShow(null);
    gitRefresh();
  });
  draw();
  return row;
}
