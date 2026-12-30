"use strict";
/* ================== Petites fenêtres et raccourcis partout ==================
   Deux ajouts à l'API des extensions (branchés par ext-plus.js ; côté Rust : src-tauri/src/mini.rs).

   notes.mini(…)       une petite fenêtre à soi, au premier plan, qui s'ouvre même si Notes est réduite ou
                       cachée. Même principe que les zones à part (fenetres.js) : le code reste ici, la
                       fenêtre est une page vide qu'on remplit. Elle est préparée cachée, donc elle
                       s'affiche d'un coup. Les raccourcis de Notes n'y marchent pas (rien ne doit se
                       passer dans une fenêtre qu'on ne voit pas).
   notes.hotkeys.bind  un raccourci qui marche dans tout l'ordinateur, choisi dans un réglage de type
                       « hotkey » de l'extension. Rendu au système quand l'extension s'arrête.

   La page principale peut être cachée : ses minuteries sont alors ralenties par le moteur. Rien
   d'important ici n'en dépend. */

/* ---------- petite fenêtre ---------- */
const minis = new Map(); // étiquette -> { id, win, doc, box, … }
let miniCount = 0;
const MINI_PLACES = "notes.mini";
const miniPlaces = () => persoReadObject(MINI_PLACES);

/** Touches du navigateur (recharger, chercher, imprimer…) : sans effet, sauf celles qui servent à écrire. */
function miniKeys(e) {
  const k = e.key.toLowerCase(), ctrl = (e.ctrlKey || e.metaKey) && !e.altKey;
  if (/^f\d+$/.test(k) || (e.altKey && !e.ctrlKey && k.startsWith("arrow")) || (ctrl && !/^([acvxyz]|enter|insert|home|end|backspace|delete|arrow.*|control|shift|meta)$/.test(k))) e.preventDefault();
}

function miniApi(rt, alive) {
  const extId = rt.ext.id;
  return (o = {}) => {
    if (typeof o.render !== "function") throw new Error("mini : il faut une fonction render(el, fenêtre).");
    const r = {
      id: `mini-${extId.replace(/[^a-z0-9_-]/gi, "-").slice(0, 60)}-${++miniCount}`, title: String(o.title || rt.ext.name).slice(0, 80),
      w: Math.max(180, Math.min(1200, +o.width || 420)), h: Math.max(60, Math.min(900, +o.height || 160)),
      win: null, doc: null, box: document.createElement("div"), visible: false, wait: null, filled: false,
    };
    r.box.className = "mini-win";
    r.box.style.width = `max(100%, ${r.w}px)`; // la vraie largeur, même avant d'être montrée
    const call = (fn, where) => (typeof fn === "function" ? extGuard(rt, fn, `petite fenêtre, ${where}`)() : undefined);
    const drop = () => { try { r.win?.close(); } catch { /* déjà fermée */ } r.win = r.doc = null; };
    /** La fenêtre existe et sa page est la nôtre. */
    const ok = () => { try { return !!r.doc && !r.win.closed && r.win.document === r.doc; } catch { return false; } };

    const prepare = () => (r.wait ||= (async () => {
      if (ok()) return true;
      const again = !!r.win;
      drop();
      if (again) await winInvoke("mini_close", { id: r.id });
      try { r.win = window.open(`about:blank#${r.id},${r.w},${r.h}`, r.id, `popup,width=${r.w},height=${r.h}`); } catch { /* refusée */ }
      const win = r.win, doc = win && (await winReady(win));
      if (!doc || !alive() || r.win !== win) { drop(); winInvoke("mini_close", { id: r.id }); return false; }
      r.doc = doc;
      winRoot(r);
      winLook(r);
      doc.body.appendChild(r.box);
      if (!r.filled) { r.filled = true; extGuard(rt, o.render, "petite fenêtre")(r.box, handle); }
      doc.addEventListener("keydown", miniKeys, true);
      doc.addEventListener("keydown", (e) => { if ((e.key === "Escape" || (e.altKey && e.key === "F4")) && !e.defaultPrevented && !e.isComposing) { // Alt+F4 : Linux et macOS ; Windows ne le donne pas à une fenêtre sans barre de titre
        e.preventDefault(); handle.hide(); } });
      doc.addEventListener("contextmenu", (e) => { if (!e.target.closest?.("input, textarea")) e.preventDefault(); });
      win.addEventListener("focus", () => { if (doc.activeElement === doc.body) focus(); });
      return true;
    })().finally(() => { r.wait = null; }));
    const focus = () => { r.win.focus(); r.box.querySelector("[autofocus], textarea, input")?.focus(); };

    const handle = Object.freeze({
      get visible() { return r.visible; },
      el: r.box,
      /** Montre la fenêtre sur l'écran de la souris, prête à taper. Faux si elle ne peut pas s'ouvrir ici. */
      async show() {
        if (!alive() || !(await prepare())) return false;
        if (!r.visible) {
          r.visible = true;
          // thème, couleurs et polices du moment
          winRoot(r);
          winLook(r);
          call(o.onShow, "onShow");
        }
        focus();
        try { await invoke("mini_show", { id: r.id, title: r.title, width: r.w, height: r.h, place: miniPlaces()[extId] || null }); } catch { r.visible = false; return false; }
        if (r.visible && ok()) focus();
        return true;
      },
      /** Cache la fenêtre : le clavier revient au logiciel d'avant. */
      hide() {
        if (!r.visible) return;
        r.visible = false;
        winInvoke("mini_hide", { id: r.id });
        call(o.onHide, "onHide");
      },
      toggle: () => (r.visible ? handle.hide() : handle.show()),
      /** Change la hauteur (pixels) : pour suivre le contenu. */
      resize(h) {
        h = Math.round(Math.max(60, Math.min(900, +h || 0)));
        if (h === r.h) return;
        r.h = h;
        if (r.visible) winInvoke("mini_size", { id: r.id, width: r.w, height: h });
      },
      dispose: () => track.dispose(),
    });
    r.handle = handle;

    // déplacer : on la prend n'importe où, sauf dans un champ ou un bouton
    let drag = 0, busy = false;
    r.box.addEventListener("pointerdown", (e) => {
      if (e.button || e.target.closest("textarea, input, select, button, label, a")) return;
      e.preventDefault(); // le curseur reste dans le texte
      drag = 1;
      r.box.setPointerCapture(e.pointerId);
      winInvoke("zone_drag", { zone: r.id, start: true });
    });
    r.box.addEventListener("pointermove", async () => {
      if (!drag || busy) return;
      drag = 2;
      busy = true;
      await winInvoke("zone_drag", { zone: r.id, start: false });
      busy = false;
    });
    const end = async () => {
      const moved = drag === 2;
      drag = 0;
      if (!moved) return;
      await winInvoke("zone_drag", { zone: r.id, start: false });
      const place = await winInvoke("mini_place", { id: r.id });
      if (place) localStorage.setItem(MINI_PLACES, JSON.stringify({ ...miniPlaces(), [extId]: place }));
    };
    r.box.addEventListener("pointerup", end);
    r.box.addEventListener("pointercancel", end);

    minis.set(r.id, r);
    const track = extTrack(rt, () => {
      minis.delete(r.id);
      r.visible = false;
      drop();
      winInvoke("mini_close", { id: r.id });
    });
    // prête d'avance, quand Notes a fini de démarrer
    setTimeout(() => { if (minis.has(r.id) && !r.win) prepare(); }, 1500);
    return handle;
  };
}
listen("mini-close", ({ payload: id }) => minis.get(id)?.handle.hide());
window.addEventListener("pagehide", () => { for (const r of minis.values()) { try { r.win?.close(); } catch { /* ignoré */ } } });

/* ---------- raccourcis partout ---------- */
const hotkeys = new Map(); // « extension:réglage » -> { ext, key, fn, error }
let hkQueue = Promise.resolve();
/** Une demande à la fois, dans l'ordre (recharger une extension : rendre, puis reprendre). */
const hkAsk = (cmd, args) => (hkQueue = hkQueue.then(() => invoke(cmd, args)).then(() => null, (e) => String(e)));

/** Pourquoi une combinaison ne convient pas partout (null si elle convient). */
function hkForbidden(combo) {
  const { mods, key } = pkSplit(combo), fkey = /^f\d+$/.test(key);
  // dans tout l'ordinateur : pas question de prendre Ctrl+S, Alt+Tab ou F5 aux autres logiciels
  if (mods.length < (fkey ? 1 : 2)) return fkey ? "Ajoute Ctrl, Alt ou Maj : seule, cette touche sert à d'autres logiciels." : "Il faut deux touches parmi Ctrl, Alt et Maj, plus une lettre : sinon tu gênerais les autres logiciels.";
  const why = PERSO_MAC && mods.join() === "alt,shift" ? null : pkForbidden(combo);
  if (why) return why;
  const used = pkActions().find((a) => pkNow(a).includes(combo));
  return used ? `${pkLabel(combo)} sert déjà à « ${used.label} » dans Notes.` : null;
}
/** Branche (ou change) le raccourci ; renvoie le message d'erreur, ou null. */
async function hkApply(id, combo) {
  const b = hotkeys.get(id);
  if (!b) return null;
  const key = pkParse(combo);
  const why = !combo ? null : !key ? "Ce raccourci n'est pas valable." : hkForbidden(key);
  const error = why || (key ? await hkAsk("hotkey_set", { id, combo: key }) : await hkAsk("hotkey_clear", { id }));
  if (hotkeys.get(id) !== b) { hkAsk("hotkey_clear", { id }); return error; } // arrêtée entre-temps
  if (!error) b.key = key;
  return error;
}
function hotkeysApi(rt, alive) {
  const { ext } = rt;
  return Object.freeze({
    /**
     * Lance `fn` quand on tape, dans n'importe quel logiciel, le raccourci du réglage `setting` (type
     * « hotkey »). Suit le réglage tout seul ; `changed(texte)` reçoit « Alt+Maj+N », ou « » sans raccourci.
     */
    bind(setting, fn, { changed } = {}) {
      const decl = (ext.settings || []).find((s) => s.id === setting && s.type === "hotkey");
      if (!decl) throw new Error(`hotkeys.bind : le réglage « ${setting} » (type « hotkey ») n'est pas dans manifest.json.`);
      if (typeof fn !== "function") throw new Error("hotkeys.bind : il faut une fonction.");
      if (!alive()) return EXT_NOOP;
      const id = `${ext.id}:${setting}`, b = { ext, key: null, error: null, fn: extGuard(rt, fn, "raccourci partout") };
      hotkeys.set(id, b);
      const follow = async () => {
        const combo = extGetSetting(ext, setting);
        b.error = await hkApply(id, combo);
        // le nouveau est refusé : l'ancien ne doit pas rester à sa place
        if (b.error && b.key) { b.key = null; hkAsk("hotkey_clear", { id }); }
        // Wayland : dit une seule fois, rien ne peut l'arranger
        const known = /Wayland/.test(b.error || "") && localStorage.getItem("notes.hotkeys.wayland");
        if (/Wayland/.test(b.error || "")) localStorage.setItem("notes.hotkeys.wayland", "1");
        if (b.error && !known && hotkeys.get(id) === b) toast(`${ext.name} : ${pkLabel(pkParse(combo) || String(combo))}. ${b.error}`, "error", { label: "Régler", fn: () => extShowDetails(ext.id) });
        if (hotkeys.get(id) === b && typeof changed === "function") extGuard(rt, changed, "hotkeys.bind, changed")(b.key ? pkLabel(b.key) : "");
        hkRows();
      };
      follow();
      const heard = { ext, fn: (key) => { if (key === setting) follow(); } };
      exts.listeners.settings.push(heard);
      const t = extTrack(rt, () => {
        const i = exts.listeners.settings.indexOf(heard);
        if (i >= 0) exts.listeners.settings.splice(i, 1);
        if (hotkeys.get(id) === b) { hotkeys.delete(id); hkAsk("hotkey_clear", { id }); }
      });
      return t;
    },
  });
}
listen("hotkey", ({ payload: id }) => hotkeys.get(id)?.fn());

/* ---------- réglage « hotkey » dans la page de l'extension ---------- */
/** Bouton du réglage (appelé par extSettingRow). */
function hkControl(ext, s) {
  const key = pkParse(extGetSetting(ext, s.id)), err = hotkeys.get(`${ext.id}:${s.id}`)?.error;
  return `<div class="hk-ctl" data-hk="${esc(s.id)}"><button type="button" class="pk-key" data-tip="Changer ce raccourci">${key ? `<kbd>${esc(pkLabel(key, " + "))}</kbd>` : `<span class="pk-none">Aucun</span>`}</button><div class="hk-msg err" role="status"${err ? "" : " hidden"}>${esc(err || "")}</div></div>`;
}
const hkRows = () => { if (!pkRecorder) renderExtensions(); };
document.addEventListener("click", (e) => {
  const btn = e.target.closest?.(".hk-ctl .pk-key");
  if (btn) hkRecord(btn.closest(".hk-ctl"), exts.list.find((x) => x.id === exts.view.id));
});
/** Attend la nouvelle combinaison ; elle n'est gardée que si le système l'accepte. */
function hkRecord(box, ext) {
  if (!ext || pkRecorder) return;
  const setting = box.dataset.hk, btn = box.querySelector(".pk-key"), msg = box.querySelector(".hk-msg"), before = btn.innerHTML;
  const say = (t, err = true) => { msg.textContent = t; msg.hidden = !t; msg.classList.toggle("err", err); };
  const stop = (redraw = true) => { pkRecorder = null; btn.removeEventListener("blur", stop); if (redraw) { btn.innerHTML = before; renderExtensions(); } };
  btn.textContent = "Appuie sur la combinaison…";
  btn.focus();
  say("Échap : annuler. Retour arrière : aucun raccourci. S'il ne se passe rien, la combinaison est déjà prise par un autre logiciel.", false);
  btn.addEventListener("blur", stop);
  let busy = false;
  pkRecorder = async (e) => {
    if (!btn.isConnected) return void stop(false); // page redessinée ou Paramètres fermés
    pkEat(e);
    if (busy || e.repeat || ["Control", "Alt", "Shift", "Meta", "AltGraph", "CapsLock", "Dead", "Unidentified"].includes(e.key)) return;
    const bare = !e.ctrlKey && !e.altKey && !e.metaKey;
    if (e.key === "Escape" || (e.key === "Tab" && bare)) return void stop();
    const none = e.key === "Backspace" && bare, combo = none ? "" : pkCombos(e)[0];
    if (!none && !combo) return;
    if (e.metaKey && !PERSO_MAC) return void say("La touche Windows est réservée au système.");
    if (pkAltGr(e)) return void say("AltGr sert à écrire des caractères (@, #, €…) : utilise Ctrl, Alt ou Maj.");
    busy = true;
    const id = `${ext.id}:${setting}`, why = none ? null : hotkeys.has(id) ? await hkApply(id, combo) : hkForbidden(combo);
    busy = false;
    if (why) return void say(why);
    if (hotkeys.has(id)) hotkeys.get(id).error = null;
    if (none) await hkApply(id, "");
    extSetSetting(ext, setting, combo);
    stop();
  };
}
