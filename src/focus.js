/* ================== Mode focus (F11) ==================
   Ne laisse que la page : barre latérale, barre du haut, console et panneaux cachés, barre d'état
   réduite, fenêtre en plein écran (commande `set_fullscreen`) si le réglage est actif. La barre
   d'outils réapparaît quand la souris va en haut. Options (Paramètres › Apparence › Mode focus,
   gardées dans localStorage `notes.focus`) : plein écran, autres paragraphes atténués (opacité,
   jamais de couleur de fond), objectif de mots de la séance, minuteur (Pomodoro). Échap ou F11 : sortir. */

ICONS.focus = '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><circle cx="12" cy="12" r="2.5"/>';
ICONS.timer = '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9.5 2.5h5"/>';

const FOCUS_DEFAULTS = { fullscreen: true, dim: true, goal: 0, timer: "off" };
/** Minuteur : [travail, pause] en minutes. */
const FOCUS_TIMERS = { "25": [25, 5], "50": [50, 10] };
const focusPrefs = (() => {
  try { return { ...FOCUS_DEFAULTS, ...(JSON.parse(localStorage.getItem("notes.focus") || "{}") || {}) }; }
  catch { return { ...FOCUS_DEFAULTS }; }
})();
function focusSet(key, value) {
  focusPrefs[key] = value;
  localStorage.setItem("notes.focus", JSON.stringify(focusPrefs));
  if (!focus.on) return;
  if (key === "fullscreen") focusFullscreen(!!value);
  if (key === "timer") focusTimerStart();
  focusApply();
}

const focus = { on: false, full: false, base: {}, words: 0, tick: null, phase: "work", left: 0, paused: false, countTimer: null };

/** Nombre de mots de la note affichée. */
function focusWords() {
  const n = active();
  if (!n || el.sheet.hidden) return 0;
  let t = "";
  if (isPlainNote(n)) t = typeof customEditorShown === "function" && customEditorShown() ? "" : code.getText();
  else t = el.editor.innerText || "";
  t = t.replace(/\u200b/g, "").trim();
  return t ? t.split(/\s+/).length : 0;
}

/* ---------- barre du bas (objectif, minuteur, sortir) ---------- */
const focusBar = document.createElement("div");
focusBar.className = "focus-bar";
focusBar.id = "focusBar";
focusBar.hidden = true;
focusBar.innerHTML = `
  <span class="fb-goal"><span class="fb-track"><span class="fb-fill"></span></span><span class="fb-words"></span></span>
  <button class="fb-timer" type="button" data-tip="Mettre en pause / reprendre le minuteur">${svg("timer")}<span></span></button>
  <button class="fb-exit" type="button" data-tip="Quitter le mode focus (Échap ou F11)">${svg("x")}</button>`;
document.body.appendChild(focusBar);
const focusLine = document.createElement("div"); // fine barre de progression en bas de la fenêtre
focusLine.className = "focus-line";
focusLine.hidden = true;
document.body.appendChild(focusLine);
const focusHot = document.createElement("div"); // zone du haut : la barre d'outils réapparaît au survol
focusHot.className = "focus-hot";
document.body.appendChild(focusHot);

focusBar.querySelector(".fb-exit").addEventListener("click", () => exitFocus());
focusBar.querySelector(".fb-timer").addEventListener("click", () => {
  if (!focus.tick) return;
  focus.paused = !focus.paused;
  focusRenderBar();
});

function focusRenderBar() {
  const goal = Math.max(0, +focusPrefs.goal || 0);
  const n = active();
  const id = n ? n.id : "";
  if (id && !(id in focus.base)) focus.base[id] = focus.words;
  const written = Math.max(0, focus.words - (focus.base[id] || 0));
  const g = focusBar.querySelector(".fb-goal");
  g.hidden = !goal;
  focusLine.hidden = !goal || !focus.on;
  if (goal) {
    const pct = Math.min(100, Math.round((written / goal) * 100));
    g.querySelector(".fb-fill").style.width = pct + "%";
    focusLine.style.width = pct + "%";
    g.querySelector(".fb-words").textContent = `${written.toLocaleString("fr-FR")} / ${goal.toLocaleString("fr-FR")} mots`;
    g.classList.toggle("done", written >= goal);
    focusLine.classList.toggle("done", written >= goal);
    if (written >= goal && !focus.goalDone) { focus.goalDone = true; toast(`Objectif atteint : ${goal.toLocaleString("fr-FR")} mots. Bravo !`); }
  }
  const t = focusBar.querySelector(".fb-timer");
  t.hidden = !focus.tick;
  if (focus.tick) {
    const m = Math.floor(focus.left / 60), s = focus.left % 60;
    t.querySelector("span").textContent = `${focus.phase === "work" ? "Travail" : "Pause"} ${m}:${String(s).padStart(2, "0")}${focus.paused ? " (en pause)" : ""}`;
    t.classList.toggle("pause", focus.phase !== "work");
  }
}
function focusCount() {
  clearTimeout(focus.countTimer);
  focus.countTimer = setTimeout(() => { if (focus.on) { focus.words = focusWords(); focusRenderBar(); } }, 300);
}

/* ---------- minuteur ---------- */
function focusTimerStart() {
  clearInterval(focus.tick);
  focus.tick = null;
  const t = FOCUS_TIMERS[focusPrefs.timer];
  if (t && focus.on) {
    focus.phase = "work";
    focus.left = t[0] * 60;
    focus.paused = false;
    focus.tick = setInterval(focusTimerStep, 1000);
  }
  focusRenderBar();
}
function focusTimerStep() {
  if (focus.paused) return;
  focus.left--;
  if (focus.left <= 0) {
    const t = FOCUS_TIMERS[focusPrefs.timer] || [25, 5];
    focus.phase = focus.phase === "work" ? "pause" : "work";
    focus.left = (focus.phase === "work" ? t[0] : t[1]) * 60;
    toast(focus.phase === "work" ? `C'est reparti pour ${t[0]} minutes.` : `Pause de ${t[1]} minutes : lève les yeux de l'écran !`, "info");
  }
  focusRenderBar();
}

/* ---------- paragraphe en cours ---------- */
function focusMarkCurrent() {
  el.editor.querySelectorAll(".focus-cur, .focus-li").forEach((x) => x.classList.remove("focus-cur", "focus-li"));
  const root = document.documentElement;
  const sel = getSelection();
  let node = sel && sel.rangeCount ? sel.anchorNode : null;
  if (!focus.on || !focusPrefs.dim || !node || !el.editor.contains(node) || node === el.editor) { root.classList.remove("focus-has-cur"); return; }
  if (node.nodeType !== 1) node = node.parentNode;
  const li = node.closest("li");
  while (node && node.parentNode !== el.editor) node = node.parentNode;
  if (!node) { root.classList.remove("focus-has-cur"); return; }
  node.classList.add("focus-cur");
  if (li && node.contains(li)) li.classList.add("focus-li");
  root.classList.add("focus-has-cur");
}
let focusSelTimer = null;
document.addEventListener("selectionchange", () => {
  if (!focus.on) return;
  clearTimeout(focusSelTimer);
  focusSelTimer = setTimeout(focusMarkCurrent, 60);
});

/* ---------- entrer / sortir ---------- */
function focusApply() {
  const root = document.documentElement;
  root.classList.toggle("notes-focus", focus.on);
  root.classList.toggle("focus-dim", focus.on && !!focusPrefs.dim);
  if (!focus.on) root.classList.remove("focus-reveal", "focus-has-cur");
  focusBar.hidden = !focus.on;
  focusMarkCurrent();
  focusRenderBar();
}
function focusFullscreen(on) {
  if (on === focus.full) return;
  invoke("set_fullscreen", { on }).then(() => { focus.full = on; }).catch(() => { focus.full = false; });
}
function enterFocus() {
  if (focus.on) return;
  hideTip();
  focus.on = true;
  focus.base = {};
  focus.goalDone = false;
  focus.words = focusWords();
  if (focusPrefs.fullscreen) focusFullscreen(true);
  focusApply();
  focusTimerStart();
  clearInterval(focus.watch);
  focus.watch = setInterval(focusWatch, 500);
  if (!el.sheet.hidden) {
    if (isPlainNote(active())) code.focus?.();
    else if (document.activeElement !== el.title) el.editor.focus({ preventScroll: true });
  }
  toast("Mode focus : Échap ou F11 pour sortir. La barre d'outils revient en haut de la fenêtre.", "info");
}
function exitFocus() {
  if (!focus.on) return;
  focus.on = false;
  clearInterval(focus.tick);
  clearInterval(focus.watch);
  focus.tick = null;
  focusFullscreen(false);
  focusApply();
}
function toggleFocus() { if (focus.on) exitFocus(); else enterFocus(); }

/** Échap sort du mode focus seulement si rien d'autre ne l'attend (fenêtre, menu, recherche…). */
function focusEscFree() {
  const shown = (sel) => [...document.querySelectorAll(sel)].some((x) => !x.hidden && x.getClientRects().length);
  return !document.querySelector(".backdrop") && !shown(".popover, .link-card, .find, .ac, .tour, #kanban");
}
window.addEventListener("keydown", (e) => {
  if (e.key === "F11" && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); if (!document.querySelector(".backdrop")) toggleFocus(); return; }
  if (e.key === "Escape" && focus.on && !e.defaultPrevented && focusEscFree()) { e.preventDefault(); exitFocus(); }
}, true);

// barre d'outils au survol du haut de la fenêtre
document.addEventListener("mousemove", (e) => {
  if (!focus.on) return;
  const root = document.documentElement;
  if (e.clientY < 48) root.classList.add("focus-reveal");
  else if (root.classList.contains("focus-reveal") && e.clientY > 150 && !e.target.closest(".toolbar-wrap, .popover")) root.classList.remove("focus-reveal");
}, { passive: true });

el.editor.addEventListener("input", focusCount);
el.codeHost.addEventListener("input", focusCount);
el.title.addEventListener("input", focusCount);
// changement de note pendant le mode focus : nouveau compte
new MutationObserver(focusCount).observe(el.sheet, { attributes: true, attributeFilter: ["hidden"] });
let focusLastId = null;
function focusWatch() { if (state.activeId !== focusLastId) { focusLastId = state.activeId; focusCount(); } }

/* ---------- Paramètres › Apparence › Mode focus ---------- */
function focusSettings(d) {
  const panel = d.querySelector('[data-panel="look"]');
  if (!panel || panel.querySelector("#sFocus")) return;
  const box = document.createElement("div");
  box.id = "sFocus";
  const sw = (k) => `<button class="switch" role="switch" data-focus="${k}"><span class="knob"></span></button>`;
  box.innerHTML = `
    <h4>${svg("focus")} Mode focus</h4>
    <div class="s-row"><div><b>Passer en mode focus</b><small>Ne garde que la page : la barre latérale, les barres et la console disparaissent. F11 pour entrer ou sortir, Échap pour sortir.</small></div>
      <button class="btn" id="sFocusGo">${svg("focus")}<span>Essayer (F11)</span></button></div>
    <div class="s-row"><div><b>Plein écran</b><small>La fenêtre de Notes passe en plein écran pendant le mode focus.</small></div>${sw("fullscreen")}</div>
    <div class="s-row"><div><b>Atténuer les autres paragraphes</b><small>Le paragraphe où tu écris reste net, les autres sont estompés (notes avec mise en forme).</small></div>${sw("dim")}</div>
    <div class="s-row"><div><b>Objectif de mots</b><small>Mots à écrire pendant la séance, avec une fine barre de progression. 0 = pas d'objectif.</small></div>
      <label class="focus-goal"><input type="number" id="sFocusGoal" min="0" max="100000" step="50"><span>mots</span></label></div>
    <div class="s-row"><div><b>Minuteur</b><small>Pomodoro : un temps de travail puis une courte pause, et on recommence. Clic sur le minuteur pour le mettre en pause.</small></div>
      <div class="seg" id="sFocusTimer"><button data-v="off">Aucun</button><button data-v="25">25 + 5 min</button><button data-v="50">50 + 10 min</button></div></div>`;
  const preview = panel.querySelector(".s-preview");
  if (preview) preview.after(box); else panel.appendChild(box);
  const render = () => {
    box.querySelectorAll("[data-focus]").forEach((b) => b.classList.toggle("on", !!focusPrefs[b.dataset.focus]));
    box.querySelectorAll("#sFocusTimer button").forEach((b) => b.classList.toggle("on", b.dataset.v === String(focusPrefs.timer)));
  };
  box.querySelectorAll("[data-focus]").forEach((b) => b.addEventListener("click", () => { focusSet(b.dataset.focus, !focusPrefs[b.dataset.focus]); render(); }));
  box.querySelector("#sFocusTimer").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (b) { focusSet("timer", b.dataset.v); render(); }
  });
  const goal = box.querySelector("#sFocusGoal");
  goal.value = focusPrefs.goal || 0;
  goal.addEventListener("change", () => { const v = Math.max(0, Math.min(100000, Math.round(+goal.value || 0))); goal.value = v; focus.goalDone = false; focusSet("goal", v); });
  box.querySelector("#sFocusGo").addEventListener("click", () => { settingsPanel?.close?.(); setTimeout(enterFocus, 260); });
  render();
}

BUILTIN_COMMANDS.push(["focus", "Mode focus (F11)", () => toggleFocus()]);
SHORTCUTS.push(["F11", "Mode focus (Échap pour sortir)"]);
