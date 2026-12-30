/* Notes — historique de chaque note.
 *
 * Notes garde toute seule d'anciennes versions (Rust, historique.rs : quand, espacement, stockage).
 * Ici : la fenêtre « Historique » (Ctrl+Alt+Z, menu « … », clic droit sur une carte, un onglet ou un
 * fichier du projet) et le réglage de Paramètres › Fichiers (`renderHistorySettings`). Rien du contenu
 * n'est retenu en dehors de la fenêtre ouverte. Une note verrouillée n'a pas d'historique.
 */
"use strict";

const HI_WHY = {
  auto: "", big: "avant un grand changement", reload: "avant une modification dans un autre programme",
  elsewhere: "écrite par un autre programme", restore: "avant une restauration",
};
const hiPad = (n) => String(n).padStart(2, "0");
const hiHour = (ms) => { const d = new Date(ms); return `${hiPad(d.getHours())}:${hiPad(d.getMinutes())}`; };
/** « Aujourd'hui », « Hier », « Samedi 26 décembre ». */
function hiDay(ms) {
  const d = new Date(ms), now = new Date(), day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const n = Math.round((day(now) - day(d)) / 86400000);
  if (n === 0) return "Aujourd'hui";
  if (n === 1) return "Hier";
  const t = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) }).format(d);
  return t[0].toUpperCase() + t.slice(1);
}
const hiWhen = (ms) => `${hiDay(ms)} ${hiHour(ms)}`;
const hiPlural = (n, one, many) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;

/* ---------- la fenêtre ---------- */
const hiNote = (id) => state.notes.find((n) => n.id === id);

async function openHistory(id = state.activeId) {
  if (id == null || !hiNote(id)) { toast("Ouvre d'abord une note.", "info"); return; }
  if (isSealed(hiNote(id))) { toast("Une note verrouillée n'a pas d'historique : rien n'en est gardé en clair.", "info"); return; }
  // ce qui vient d'être tapé fait partie de « maintenant »
  await flush();
  await state.queue;
  let list;
  try { list = await invoke("history_list", { id }); } catch (e) { toast(String(e), "error"); return; }
  const n = hiNote(id);
  if (!n || document.querySelector(".backdrop")) return;
  if (!list.versions.length) {
    const r = await modal({
      title: "Pas encore d'ancienne version",
      text: list.on ? "Notes en garde toute seule pendant que tu écris. Change cette note : tu pourras ensuite revenir en arrière ici."
        : "L'historique est désactivé dans Paramètres › Fichiers : Notes ne garde pas d'anciennes versions.",
      actions: [{ label: "Fermer", kind: list.on ? "primary" : "ghost", value: false, primary: list.on }, ...(list.on ? [] : [{ label: "Ouvrir les réglages", kind: "primary", value: true, primary: true }])],
    });
    if (r.value) openSettings("files");
    return;
  }
  await hiDialog(n, list);
}

function hiListHtml(versions) {
  let day = null;
  return versions.map((x, i) => {
    const d = hiDay(x.at), head = d !== day ? `<div class="hi-day">${esc(d)}</div>` : "";
    day = d;
    return `${head}<button type="button" class="gd-item hi-item" role="option" data-i="${i}" tabindex="-1"><b>${hiHour(x.at)}</b><small>${esc(HI_WHY[x.why] || hiPlural(x.chars, "caractère", "caractères"))}</small></button>`;
  }).join("");
}

/** Lignes de la comparaison : signe et couleur, barré pour ce qui a été enlevé, jamais de fond. */
function hiRowsHtml(rows) {
  const text = (r) => (r.mark ? `${esc(r.mark[0])}<b>${esc(r.mark[1])}</b>${esc(r.mark[2])}` : esc(r.text || "")) || " ";
  const kind = { "-": ["del", "−", "Enlevé depuis"], "+": ["add", "+", "Ajouté depuis"], "~": ["sty", "≈", "Mise en forme changée depuis"], " ": ["", "", ""] };
  return rows.map((r) => {
    if (r.t === "…") return `<button type="button" class="hi-skip">${hiPlural(r.n, "ligne pareille", "lignes pareilles")}</button>`;
    const [cls, sign, tip] = kind[r.t];
    return `<div class="hi-row ${cls}"${tip ? ` title="${tip}"` : ""}><i>${sign}</i><span>${text(r)}</span></div>`;
  }).join("");
}
/** Ligne modifiée : la partie qui change est repérée (`gitWords`). */
function hiMark(rows) {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].t !== "-") continue;
    let j = i; while (rows[j] && rows[j].t === "-") j++;
    let k = j; while (rows[k] && rows[k].t === "+") k++;
    if (j - i === k - j) for (let n = 0; n < j - i; n++) gitWords((rows[i + n].text ??= "", rows[i + n]), (rows[j + n].text ??= "", rows[j + n]));
    i = Math.max(i, k - 1);
  }
  return rows;
}

function hiDialog(n, { versions }) {
  const id = n.id;
  let i = 0, full = false, seq = 0, box = null, wait = 0;
  const btn = (k) => box.querySelectorAll(".d-actions .btn")[k];
  const draw = async () => {
    const x = versions[i], me = ++seq, out = box.querySelector(".hi-out");
    box.querySelectorAll(".hi-item").forEach((b) => {
      const on = +b.dataset.i === i;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      if (on) b.scrollIntoView({ block: "nearest" });
    });
    box.querySelector(".gd-file").textContent = hiWhen(x.at) + (x.title.trim() !== n.title.trim() ? ` · « ${x.title.trim() || "Sans titre"} »` : "");
    // original Office trop gros pour être gardé : on peut seulement lire et copier
    btn(2).disabled = !x.whole;
    btn(3).disabled = !x.whole || !!n.readonly;
    clearTimeout(wait);
    wait = setTimeout(() => { if (me === seq) out.innerHTML = `<div class="gd-msg">Lecture…</div>`; }, 150);
    let r;
    try { r = await invoke("history_diff", { id, v: x.v, full }); } catch (e) { r = { error: String(e) }; }
    if (me !== seq) return;
    clearTimeout(wait);
    const count = box.querySelector(".gd-count"), all = box.querySelector(".hi-all");
    if (r.error) { count.textContent = ""; all.hidden = true; out.innerHTML = `<div class="gd-msg">${esc(r.error)}</div>`; return; }
    const same = !r.added && !r.removed && !r.styled;
    count.innerHTML = same ? "" : `Depuis : ${[r.added && `<span class="add">${hiPlural(r.added, "ajout", "ajouts")}</span>`, r.removed && `<span class="del">${hiPlural(r.removed, "retrait", "retraits")}</span>`].filter(Boolean).join(", ") || "mise en forme changée"}`;
    all.hidden = !full && !r.rows.some((y) => y.t === "…");
    all.textContent = full ? "Seulement les changements" : "Toute la note";
    out.innerHTML = (same ? `<div class="gd-msg">Le même contenu que maintenant.</div>` : "") + (same && !full ? "" : hiRowsHtml(hiMark(r.rows)))
      + (r.cut ? `<div class="gd-msg">Note très longue : la fin n'est pas montrée ici.</div>` : "");
    out.scrollTop = 0;
  };
  return modal({
    className: "git-compare history",
    html: `<div class="gd-head"><h3>Historique de « ${esc(n.title.trim() || "Sans titre")} »</h3></div>
      <div class="gd-body"><div class="gd-list" role="listbox" aria-label="Versions">${hiListHtml(versions)}</div>
      <div class="gd-main"><div class="gd-bar"><span class="gd-file"></span><span class="gd-count"></span><button type="button" class="btn ghost hi-all" hidden></button></div>
      <div class="gd-out hi-out${isPlainNote(n) ? " code" : ""}" tabindex="0" aria-label="Changements"></div></div></div>`,
    focus: ".hi-item",
    build: (d) => {
      box = d;
      d.addEventListener("click", (e) => {
        const b = e.target.closest(".hi-item");
        if (b) { i = +b.dataset.i; draw(); return; }
        if (e.target.closest(".hi-skip")) { full = true; draw(); return; }
        if (e.target.closest(".hi-all")) { full = !full; draw(); }
      });
      d.addEventListener("keydown", (e) => {
        if (!e.target.closest(".gd-list") || e.ctrlKey || e.altKey || e.metaKey) return;
        const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: versions.length - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        i = Math.min(versions.length - 1, Math.max(0, to));
        draw();
        d.querySelector(`.hi-item[data-i="${i}"]`).focus();
      });
      // une fois les boutons du bas posés par `modal`
      queueMicrotask(draw);
    },
    validate: (d, v) => {
      if (v !== "copy") return true;
      hiCopy(id, versions[i]);
      return false;
    },
    actions: [
      { label: "Fermer", kind: "ghost", value: null, primary: true },
      { label: "Copier", kind: "", value: "copy" },
      { label: "Ouvrir comme nouvelle note", kind: "", value: "open" },
      { label: "Restaurer cette version", kind: "primary", value: "restore" },
    ],
  }).then(async ({ value }) => {
    seq++;
    if (value === "restore") await hiRestore(id, versions[i].v, `Version « ${hiWhen(versions[i].at)} » restaurée.`);
    else if (value === "open") await hiOpen(id, versions[i]);
  });
}

async function hiCopy(id, x) {
  let c;
  try { c = await invoke("history_get", { id, v: x.v }); } catch (e) { toast(String(e), "error"); return; }
  const text = blocksText(c.blocks);
  if (isPlainNote({ ext: c.ext })) copyPlain(text, "Version copiée");
  else copyRich(`<div ${MARK}="${esc(JSON.stringify({ v: 1, blocks: c.blocks }))}">${blocksHtml(c.blocks)}</div>`, text, "Version copiée");
}

async function hiRestore(id, v, done) {
  try {
    if (id === state.activeId) await flush();
    await state.queue;
    const { note, kept } = await invoke("history_restore", { id, v });
    upsert(note);
    updateCard(id);
    if (id === state.activeId && !el.sheet.hidden) { state.dirty = false; clearTimeout(state.timer); renderNote(note, false); }
    if (note.path && typeof projectSaved === "function") projectSaved(note, false);
    toast(done, "ok", kept == null ? null : { label: "Annuler", fn: () => hiRestore(id, kept, "La note est revenue comme avant.") });
  } catch (e) { toast(String(e), "error"); }
}

async function hiOpen(id, x) {
  const d = new Date(x.at);
  const title = `${x.title.trim() || "Sans titre"} (version du ${hiPad(d.getDate())}-${hiPad(d.getMonth() + 1)}-${d.getFullYear()} à ${hiPad(d.getHours())}h${hiPad(d.getMinutes())})`;
  try {
    const n = await invoke("history_open", { id, v: x.v, title });
    if (state.settings.tab !== "notes") setTab("notes");
    state.notes.unshift(n);
    el.search.value = "";
    renderList();
    await selectNote(n.id);
  } catch (e) { toast(String(e), "error"); }
}

/* ---------- menus, raccourci, palette ---------- */
const hiAction = (n) => ({ icon: "history", label: "Historique…", key: "Ctrl+Alt+Z", disabled: isSealed(n), fn: () => openHistory(n.id) });
const hiNoteActions = noteActions;
noteActions = function (n, fromCard) {
  const list = hiNoteActions(n, fromCard);
  const i = list.findIndex((a) => a && a.label === "Dupliquer");
  list.splice(i < 0 ? list.length : i + 1, 0, hiAction(n));
  return list;
};
/** Fichier du projet (clic droit dans l'arbre) : seulement s'il a déjà été ouvert dans Notes. */
function historyTreeItems(path, isDir) {
  const n = !isDir && state.notes.find((x) => x.path && normPath(x.path) === normPath(path));
  return n && !isSealed(n) ? [["history", "Historique…", () => openHistory(n.id)]] : [];
}
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || !e.altKey || e.shiftKey || e.key.toLowerCase() !== "z") return;
  if (document.querySelector(".tour, .backdrop")) return;
  e.preventDefault();
  e.stopPropagation();
  openHistory();
}, true);
BUILTIN_COMMANDS.push(["historique", "Historique de la note : revenir en arrière (Ctrl+Alt+Z)", () => openHistory()]);
SHORTCUTS.push(["Ctrl + Alt + Z", "Historique de la note : revenir en arrière"]);

/* ---------- Paramètres › Fichiers ---------- */
async function renderHistorySettings(box) {
  let s = await invoke("history_status").catch(() => null);
  if (!s) { box.replaceChildren(); return; }
  const DAYS = [[30, "1 mois"], [90, "3 mois"], [180, "6 mois"], [365, "1 an"]], MB = [[100, "100 Mo"], [200, "200 Mo"], [500, "500 Mo"], [1000, "1 Go"]];
  const select = (id, list, label) => `<label class="select boxed"><select id="${id}" aria-label="${label}">${list.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>${svg("chevron")}</label>`;
  box.innerHTML = `
    <div class="s-row"><div><b>Historique des notes</b><small>Notes garde d'anciennes versions toute seule : toutes les 5 minutes quand tu écris, puis une par jour, puis une par semaine. Pour revenir en arrière : clic droit sur la note › Historique (Ctrl+Alt+Z).</small></div><button class="switch" role="switch" aria-label="Historique des notes"><span class="knob"></span></button></div>
    <div class="s-row"><div><b>Garder les versions</b><small>Après cette durée, seules les 3 dernières de chaque note restent. Si la place manque, les plus vieilles partent d'abord.</small></div>
      <div class="hi-set">${select("sHistDays", DAYS, "Durée")}${select("sHistMb", MB, "Place maximale")}</div></div>
    <div class="s-row"><div><b>Place utilisée</b><small class="hi-used"></small></div><button class="btn hi-clear"><span></span></button></div>`;
  const sw = box.querySelector(".switch"), days = box.querySelector("#sHistDays"), mb = box.querySelector("#sHistMb"), clear = box.querySelector(".hi-clear");
  const draw = () => {
    sw.classList.toggle("on", s.on);
    sw.setAttribute("aria-checked", String(s.on));
    days.value = String(s.days);
    mb.value = String(s.maxMb);
    box.querySelector(".hi-used").textContent = s.notes ? `${bkSize(s.bytes)}, pour ${hiPlural(s.notes, "note", "notes")}.` : "Rien pour l'instant.";
    clear.disabled = !s.notes;
    clear.classList.remove("danger");
    clear.firstElementChild.textContent = "Effacer l'historique";
  };
  const set = async (patch) => {
    const { on, days, maxMb } = { ...s, ...patch };
    try { s = await invoke("history_set", { on, days, maxMb }); } catch (e) { toast(String(e), "error"); }
    draw();
  };
  sw.addEventListener("click", () => set({ on: !s.on }));
  days.addEventListener("change", () => set({ days: +days.value }));
  mb.addEventListener("change", () => set({ maxMb: +mb.value }));
  clear.addEventListener("click", async () => {
    // définitif : un deuxième clic confirme
    if (!clear.classList.contains("danger")) {
      clear.classList.add("danger");
      clear.firstElementChild.textContent = "Oui, tout effacer";
      setTimeout(() => { if (clear.isConnected) draw(); }, 4000);
      return;
    }
    try { s = await invoke("history_clear"); toast("Historique effacé", "ok"); } catch (e) { toast(String(e), "error"); }
    draw();
  });
  draw();
}

// ménage : une fois par jour au plus (décidé par Rust), pas pendant le démarrage
const hiTick = () => { invoke("history_tick", { tz: new Date().getTimezoneOffset() }).catch(() => {}); };
setTimeout(hiTick, 60000);
setInterval(hiTick, 3 * 3600000);
