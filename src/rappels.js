/* Notes — rappels sur les notes (chargé avant cloud.js).
 *
 * Le rappel est gardé dans la note (`remind` : { at, repeat }) ; Notes (Rust, rappels.rs) le
 * surveille toutes les 20 secondes, montre une notification du système et envoie ici
 * l'évènement « reminders » : une carte « Ouvrir la note » reste affichée jusqu'à ce qu'on
 * la ferme. Un rappel passé pendant que Notes était fermée arrive au lancement (« manqué »).
 */

ICONS.clock = '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>';

const REPEAT = { "": "Une seule fois", day: "Chaque jour", week: "Chaque semaine" };
const pad2 = (x) => String(x).padStart(2, "0");
/** Valeur d'un champ datetime-local (heure de l'ordinateur). */
const localInput = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/** « aujourd'hui à 18:00 », « demain à 09:00 », « lun. 21 déc. à 09:00 ». */
function whenText(ms) {
  const d = new Date(ms), now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 86400000);
  const hour = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (diff === 0) return `aujourd'hui à ${hour}`;
  if (diff === 1) return `demain à ${hour}`;
  if (diff === -1) return `hier à ${hour}`;
  const opts = { weekday: "short", day: "numeric", month: "short" };
  if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  return `${d.toLocaleDateString("fr-FR", opts)} à ${hour}`;
}
/** Heure courte pour la pastille de la carte. */
function whenShort(ms) {
  const d = new Date(ms), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hour = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (sameDay) return hour;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return `demain ${hour}`;
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
}

/** Prochaine fois d'un rappel qui se répète : même heure à la pendule, même après un changement d'heure. */
function nextReminder(at, repeat, now = Date.now()) {
  const d = new Date(at), step = repeat === "week" ? 7 : 1;
  let k = Math.max(0, Math.floor((now - at) / (step * 86400000)) - 1), t;
  do t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + ++k * step, d.getHours(), d.getMinutes(), d.getSeconds()).getTime(); while (t <= now);
  return t;
}

/** Choix rapides : dans 1 h, ce soir 18 h, demain 9 h, lundi 9 h. */
function quickTimes(now = new Date()) {
  const at = (days, h) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, h, 0, 0, 0);
  const inHour = new Date(now.getTime() + 3600000);
  inHour.setSeconds(0, 0);
  const list = [{ label: "Dans 1 heure", date: inHour }];
  if (now.getHours() < 17) list.push({ label: "Ce soir (18 h)", date: at(0, 18) });
  list.push({ label: "Demain matin (9 h)", date: at(1, 9) });
  const toMonday = ((8 - now.getDay()) % 7) || 7;
  list.push({ label: "Lundi (9 h)", date: at(toMonday, 9) });
  return list;
}

/** Met la réponse de Notes dans la note de la liste (sans toucher au texte en cours). */
function applyRemind(id, remind) {
  const n = state.notes.find((x) => x.id === id);
  if (!n) return;
  n.remind = remind || null;
  updateCard(id);
}
async function setReminder(id, at, repeat) {
  try {
    const res = await invoke("set_reminder", { id, at, repeat: repeat || null });
    applyRemind(id, res.remind);
    return true;
  } catch (e) { toast(String(e), "error"); return false; }
}

/** Fenêtre « Rappel » : choix rapides, date et heure précises, répétition. */
async function reminderDialog(id = state.activeId, at = null) {
  const n = state.notes.find((x) => x.id === id);
  if (!n) return;
  const cur = n.remind;
  // par défaut : demain 9 h (`at` : le jour choisi dans le calendrier)
  const start = at ? new Date(at) : cur ? new Date(cur.at) : quickTimes().find((q) => q.label.startsWith("Demain")).date;
  const res = await modal({
    className: "remind-dialog",
    html: `<div class="ld-head"><span class="ld-ic">${svg("bell")}</span><h3>Me rappeler cette note</h3></div>
      <p class="rm-note">${esc(n.title.trim() || "Sans titre")}${cur ? ` — rappel actuel : ${esc(whenText(cur.at))}` : ""}</p>
      <div class="rm-quick">${quickTimes().map((q, i) => `<button class="rm-chip" data-i="${i}"><b>${esc(q.label)}</b><small>${esc(whenText(q.date.getTime()))}</small></button>`).join("")}</div>
      <label class="field">Date et heure précises<input type="datetime-local" class="rm-at" value="${localInput(start)}"></label>
      <label class="field">Répéter
        <span class="select boxed"><select class="rm-repeat">${Object.entries(REPEAT).map(([v, l]) => `<option value="${v}"${(cur && cur.repeat || "") === v ? " selected" : ""}>${l}</option>`).join("")}</select>${svg("chevron")}</span></label>
      <div class="lk-err rm-err" role="alert"></div>`,
    focus: ".rm-at",
    build(d) {
      const times = quickTimes();
      d.querySelectorAll(".rm-chip").forEach((b) => b.addEventListener("click", () => {
        d.querySelector(".rm-at").value = localInput(times[+b.dataset.i].date);
        d.querySelector(".d-actions .btn.primary").click();
      }));
    },
    validate(d, v) {
      if (v !== "ok") return true;
      const t = new Date(d.querySelector(".rm-at").value).getTime();
      const err = d.querySelector(".rm-err");
      if (!Number.isFinite(t)) { err.textContent = "Choisis une date et une heure."; return false; }
      if (t <= Date.now() && !d.querySelector(".rm-repeat").value) { err.textContent = "Cette heure est déjà passée."; return false; }
      return true;
    },
    actions: [
      { label: "Annuler", kind: "ghost", value: false },
      ...(cur ? [{ label: "Retirer le rappel", kind: "danger-text", value: "remove" }] : []),
      { label: "Mettre le rappel", kind: "primary", value: "ok", primary: true },
    ],
  });
  if (res.value === "remove") {
    if (await setReminder(id, null, null)) toast("Rappel retiré", "ok");
  } else if (res.value === "ok") {
    let at = new Date(res.dialog.querySelector(".rm-at").value).getTime();
    const repeat = res.dialog.querySelector(".rm-repeat").value;
    // heure passée d'un rappel qui se répète : la prochaine
    if (repeat && at <= Date.now()) at = nextReminder(at, repeat);
    if (await setReminder(id, at, repeat)) toast(`Rappel ${whenText(at)}${repeat ? ` (${REPEAT[repeat].toLowerCase()})` : ""}`, "ok");
  }
}

/** Fenêtre « Rappels à venir ». */
function openReminders() {
  const render = (d) => {
    const list = state.notes.filter((n) => n.remind).sort((a, b) => a.remind.at - b.remind.at);
    const box = d.querySelector(".rm-list");
    box.innerHTML = list.length ? "" : `<div class="rm-empty">${svg("bell")}<span></span></div>`;
    if (!list.length) {
      const t = "Aucun rappel. Mets-en un depuis le menu « … » d'une note, un clic droit sur sa carte ou Ctrl+Alt+R.";
      box.querySelector("span").textContent = typeof persoKeyText === "function" ? persoKeyText(t) : t;
    }
    for (const n of list) {
      const row = document.createElement("div");
      row.className = "rm-row";
      row.innerHTML = `<span class="rm-when">${svg("clock")}<b></b><small></small></span><span class="rm-title"></span>
        <button class="db-btn ghost" data-a="open">Ouvrir</button><button class="db-btn ghost" data-a="edit">Modifier</button><button class="icon-btn" data-a="del" data-tip="Retirer le rappel">${svg("x")}</button>`;
      row.querySelector(".rm-when b").textContent = whenText(n.remind.at);
      row.querySelector(".rm-when small").textContent = n.remind.repeat ? REPEAT[n.remind.repeat] : "";
      row.querySelector(".rm-title").textContent = n.title.trim() || "Sans titre";
      row.addEventListener("click", async (e) => {
        const a = e.target.closest("[data-a]");
        if (!a) return;
        if (a.dataset.a === "open") { d.querySelector(".d-actions .btn").click(); openFromReminder(n.id); }
        else if (a.dataset.a === "edit") { await reminderDialog(n.id); render(d); }
        else if (await setReminder(n.id, null, null)) render(d);
      });
      box.appendChild(row);
    }
  };
  modal({
    className: "reminders-dialog",
    html: `<div class="ld-head"><span class="ld-ic">${svg("bell")}</span><h3>Rappels à venir</h3></div><div class="rm-list"></div>
      <p class="rm-foot">${state.trayOk && state.settings.tray ? "Notes reste dans la zone de notification quand tu fermes la fenêtre : les rappels arrivent quand même." : "Les rappels arrivent quand Notes est ouverte ; un rappel manqué est montré au lancement suivant."}</p>`,
    build: render,
    actions: [{ label: "Fermer", kind: "primary", value: false, primary: true }],
  });
}

/** Ouvre la note d'un rappel (dans son projet si elle y est rangée). */
async function openFromReminder(id) {
  const n = state.notes.find((x) => x.id === id);
  if (!n) { toast("Cette note n'existe plus.", "error"); return; }
  await selectNote(id);
}

/* ================== Rappel arrivé ================== */
function showReminder(f) {
  const repeat = (state.notes.find((x) => x.id === f.id)?.remind || {}).repeat;
  applyRemind(f.id, f.next ? { at: f.next, repeat } : null);
  // Rust ajoute 24 h ou 7 jours : l'heure est remise juste après un passage à l'heure d'été ou d'hiver
  const next = f.next && repeat ? nextReminder(f.at, repeat) : 0;
  if (next && next !== f.next) setReminder(f.id, next, repeat);
  const t = document.createElement("div");
  t.className = "toast info reminder";
  t.setAttribute("role", "alert");
  t.innerHTML = `<span class="t-ic">${svg("bell")}</span><span class="t-text"><b></b><small></small></span>
    <button class="t-act" data-a="open">Ouvrir la note</button><button class="t-act" data-a="snooze" data-tip="Me le rappeler dans 10 minutes">+10 min</button>
    <button class="icon-btn t-close" data-a="close" aria-label="Fermer">${svg("x")}</button>`;
  t.querySelector("b").textContent = f.title;
  t.querySelector("small").textContent = f.missed ? `Rappel manqué (${whenText(f.at)})` : "Rappel";
  const close = () => { t.classList.add("out"); setTimeout(() => t.remove(), 260); };
  t.addEventListener("click", async (e) => {
    const a = e.target.closest("[data-a]");
    if (!a) return;
    close();
    if (a.dataset.a === "open") openFromReminder(f.id);
    else if (a.dataset.a === "snooze") {
      const n = state.notes.find((x) => x.id === f.id);
      // un rappel qui se répète garde sa répétition : le report est un rappel en plus, sans répétition
      if (n && n.remind && n.remind.repeat) { toast("Ce rappel se répète : il reviendra à la prochaine échéance.", "info"); return; }
      if (await setReminder(f.id, Date.now() + 600000, null)) toast("Rappel dans 10 minutes", "ok");
    }
  });
  el.toasts.appendChild(t);
}
listen("reminders", (e) => { for (const f of e.payload || []) showReminder(f); });

/**
 * Fenêtre fermée (appelé par main.js après avoir enregistré) : les notes verrouillées se referment ;
 * vrai = Notes reste dans la zone de notification (fenêtre seulement cachée).
 */
async function beforeWindowClose() {
  if (typeof relockAll === "function") await relockAll();
  try { return !!(await invoke("close_to_tray")); } catch { return false; }
}

/* ================== Carte, menus, réglages ================== */
const baseDecorateCardRm = decorateCard;
decorateCard = function (li, n) {
  baseDecorateCardRm(li, n);
  const foot = li.querySelector(".c-foot");
  let b = foot.querySelector(".c-remind");
  if (n.remind && !b) {
    b = document.createElement("span");
    b.className = "c-remind";
    foot.appendChild(b);
  } else if (!n.remind && b) { b.remove(); b = null; }
  if (b) {
    b.innerHTML = svg("bell") + esc(whenShort(n.remind.at));
    b.title = `Rappel ${whenText(n.remind.at)}${n.remind.repeat ? ` — ${REPEAT[n.remind.repeat].toLowerCase()}` : ""}`;
  }
};

const baseNoteActionsRm = noteActions;
noteActions = function (n, fromCard) {
  const list = baseNoteActionsRm(n, fromCard);
  const i = list.findIndex((a) => a && a.label === "Dupliquer");
  list.splice(i < 0 ? list.length : i + 1, 0,
    { icon: "bell", label: n.remind ? `Rappel : ${whenText(n.remind.at)}…` : "Me rappeler cette note…", key: fromCard ? "" : "Ctrl+Alt+R", fn: () => reminderDialog(n.id) },
    { icon: "clock", label: "Rappels à venir", fn: openReminders });
  return list;
};

document.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || !e.altKey || e.metaKey || e.code !== "KeyR" || document.querySelector(".backdrop")) return;
  e.preventDefault();
  if (e.shiftKey) openReminders();
  else if (active()) reminderDialog(state.activeId);
});
SHORTCUTS.push(["Ctrl + Alt + R", "Me rappeler la note"], ["Ctrl + Alt + Maj + R", "Rappels à venir"]);

// Paramètres › Général : notes verrouillées et zone de notification
invoke("tray_supported").then((ok) => { state.trayOk = !!ok; }).catch(() => {});
const baseOpenSettings = openSettings;
openSettings = function (tab) {
  baseOpenSettings(tab);
  const d = settingsPanel && settingsPanel.dialog;
  if (!d || d.querySelector("#sLockMinutes")) return;
  const general = d.querySelector('section[data-panel="general"]');
  const anchor = general && general.querySelector("h4");
  if (!anchor) return;
  const s = state.settings;
  const rows = document.createElement("div");
  rows.innerHTML = `
    <div class="s-row"><div><b>Refermer les notes verrouillées</b><small>Une note verrouillée ouverte avec son mot de passe se referme après ce temps sans t'en servir (et toujours quand Notes se ferme).</small></div>
      <label class="select boxed"><select id="sLockMinutes">${[1, 2, 5, 10, 15, 30, 60].map((m) => `<option value="${m}"${(s.lockMinutes || 5) === m ? " selected" : ""}>Après ${m} min</option>`).join("")}</select>${svg("chevron")}</label></div>
    ${state.trayOk ? `<div class="s-row"><div><b>Garder Notes dans la zone de notification</b><small>Fermer la fenêtre laisse Notes ouverte (icône près de l'horloge) pour que les rappels arrivent. Clic sur l'icône : rouvrir ; clic droit : quitter.</small></div>${switchHtml("tray")}</div>`
      : `<div class="s-row"><div><b>Rappels</b><small>Les rappels arrivent quand Notes est ouverte ; un rappel manqué est montré au lancement suivant.</small></div></div>`}`;
  anchor.before(...rows.children);
  d.querySelector("#sLockMinutes").addEventListener("change", (e) => changeSetting("lockMinutes", +e.target.value));
  const sw = d.querySelector('.switch[data-key="tray"]');
  if (sw) {
    const render = () => sw.classList.toggle("on", !!state.settings.tray);
    render();
    sw.addEventListener("click", () => { changeSetting("tray", !state.settings.tray); render(); });
  }
};
