"use strict";
/* ================== Dictée vocale ==================
   Reconnaissance vocale de Windows (dictee.rs) : bouton micro de la barre d'outils (et de la barre
   d'état du code), Ctrl+Alt+D, menu « … », palette de commandes.
   - Vie privée : Windows envoie la voix à Microsoft. Dit clairement et accepté avant la première
     écoute (`dictConsent`), et redemandé à chaque fois pour une note verrouillée. Rien n'est
     écouté sans un clic ou un raccourci.
   - Le texte provisoire reste dans le témoin (#dictBar) ; seul le texte définitif est écrit au
     curseur (execCommand : Ctrl+Z marche), après les commandes parlées (`dictCompose`).
   - Arrêt : Échap, bouton, autre note, note fermée ou verrouillée, fenêtre cachée, une minute de silence.
   - Mac, Linux : fenêtre qui explique la dictée du système.
   Réglages : localStorage `notes.dictee` = { accord, langue, commandes }. */

ICONS.mic = '<rect x="9" y="2.5" width="6" height="11.5" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5M8.5 21.5h7"/>';

const DICT_KEY = "notes.dictee";
function dictPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(DICT_KEY) || "{}") || {}; } catch { p = {}; }
  return { accord: !!p.accord, langue: typeof p.langue === "string" ? p.langue : "fr-FR", commandes: p.commandes !== false };
}
function dictSetPref(key, value) {
  localStorage.setItem(DICT_KEY, JSON.stringify({ ...dictPrefs(), [key]: value }));
}

/* ---------- texte entendu -> texte à écrire (fonctions pures) ---------- */

/** Espace fine insécable : gardée dans les fichiers (l'insécable normale redevient une espace). */
const NNBSP = "\u202f";

/** Commandes parlées : [mots, signe]. « nl » = à la ligne, « par » = nouveau paragraphe. */
const DICT_COMMANDS = [
  ["nouveau paragraphe", "par"], ["à la ligne", "nl"], ["retour à la ligne", "nl"], ["nouvelle ligne", "nl"],
  ["point d'interrogation", "?"], ["point d'exclamation", "!"], ["points de suspension", "…"], ["trois petits points", "…"],
  ["point virgule", ";"], ["deux points", ":"], ["point final", "."], ["point", "."], ["virgule", ","],
  ["ouvrez la parenthèse", "("], ["ouvre la parenthèse", "("], ["ouvrir la parenthèse", "("],
  ["fermez la parenthèse", ")"], ["ferme la parenthèse", ")"], ["fermer la parenthèse", ")"],
  ["ouvrez les guillemets", "«"], ["ouvre les guillemets", "«"], ["ouvrir les guillemets", "«"],
  ["fermez les guillemets", "»"], ["ferme les guillemets", "»"], ["fermer les guillemets", "»"],
];
/** Minuscules sans accents, apostrophe droite, sans la ponctuation que Windows ajoute au bout. */
const dictFold = (w) => fold(w).replace(/[’ʼ]/g, "'").replace(/[.,;:!?…]+$/, "");
const DICT_WORDS = DICT_COMMANDS.map(([say, sign]) => ({ words: say.split(" ").map(dictFold), sign }))
  .sort((a, b) => b.words.length - a.words.length);

/** « un point », « les deux points de vue », « passer à la ligne »… : le mot, pas la commande. */
const DICT_DET = "un une le la les ce cet cette ces au aux du des chaque mon ton son ma ta sa mes tes ses notre votre leur nos vos leurs quel quelle premier premiere dernier derniere autre meme petit petite grand bon mauvais seul aucun mot mots".split(" ");
const DICT_NOT = {
  ".": { before: [...DICT_DET, "a", "en", "de", "tel", "moindre", "second", "deuxieme", "troisieme"],
    after: /^(?:de (?:vue|depart|fuite|rencontre|contact|repere|chute|vente|passage|non|croix|cote)\b|d'(?:appui|ebullition|entree|acces|ancrage|eau|honneur|equilibre|orgue)\b|(?:fort|faible|commun|mort|culminant|cardinal|sensible|cle|noir|rouge|par point)\b)/ },
  ",": { before: [...DICT_DET, "de", "sans"], after: null },
  ";": { before: DICT_DET, after: null },
  ":": { before: [...DICT_DET, "a", "ont", "ai", "as", "avons", "avez", "de", "en", "avec", "sur", "entre", "par", "sont", "gagne", "perdu", "marque", "plus", "moins", "et", "ou"],
    after: /^(?:de\b|d'|sont\b|a\b(?! la ligne)|importants?\b|essentiels?\b|positifs?\b|negatifs?\b|forts?\b|faibles?\b)/ },
  nl: { before: ["passer", "passe", "passez", "aller", "va", "allez", "revenir", "reviens", "retourner", "retour", "ecrire", "ecrit", "mettre", ...DICT_DET], after: null },
  par: { before: DICT_DET, after: null },
};

/** Mots courants que Windows met en majuscule au début de chaque morceau : minuscule en milieu de phrase. */
const DICT_SMALL = new Set(("a à ai afin alors après as au aussi aux avant avec bien bref car ce ceci cela celle celui ces cet cette chez comme comment d'abord dans de depuis des donc du elle elles en encore ensuite entre est et était eux il ils j'ai je jusqu'à l' la le les leur leurs lors lorsque mais même mes moi mon ne ni non nos notre nous on ont or ou où par parce pas pendant plus pour pourquoi puis puisque qu'il qu'elle quand que quel quelle qui quoi sa sans se sera ses si son sont sous sur ta tandis te tes toi ton toujours tous tout toute toutes tu un une vers voici voilà vos votre vous y c'est c'était d'un d'une n'est s'il").split(" "));

/** Découpe le texte entendu en mots et en signes ({ w: mot } ou { s: signe }). */
function dictTokens(text, commands) {
  const raw = text.replace(/[\u00a0\u202f]/g, " ").trim().split(/\s+/).filter(Boolean);
  const folded = raw.map(dictFold);
  const out = [];
  for (let i = 0; i < raw.length;) {
    let hit = null;
    if (commands) {
      hit = DICT_WORDS.find((c) => {
        // les mots de la commande se suivent, sans ponctuation entre eux
        if (!c.words.every((w, k) => folded[i + k] === w && (k === c.words.length - 1 || !/[.,;:!?…]$/.test(raw[i + k])))) return false;
        const not = DICT_NOT[c.sign];
        if (!not) return true;
        const sure = c.words.length > 1 && (c.sign === "." || c.sign === ";" || (c.sign === "nl" && c.words[0] !== "a"));
        // une phrase finie juste avant : ce n'est pas « un point »
        const prev = i > 0 && !/[.,;:!?…]$/.test(raw[i - 1]) ? folded[i - 1] : "";
        if (prev && not.before.includes(prev) && !(sure && !DICT_DET.includes(prev))) return false;
        return !(not.after && not.after.test(folded.slice(i + c.words.length, i + c.words.length + 3).join(" ")));
      });
    }
    if (hit) { out.push({ s: hit.sign }); i += hit.words.length; continue; }
    // ponctuation déjà mise par Windows : « ça va ? », « ça va? »
    const m = raw[i].match(/^(.*?)([;!?]|:)$/);
    if (/^[.,;:!?…»)]$/.test(raw[i])) out.push({ s: raw[i] });
    else if (/^[«(]$/.test(raw[i])) out.push({ s: raw[i] });
    else if (m && m[1] && !/[.,;:!?…]$/.test(m[1])) out.push({ w: m[1] }, { s: m[2] });
    else out.push({ w: raw[i] });
    i++;
  }
  return out;
}

/**
 * Texte à insérer après `before` (texte de la ligne avant le curseur) : espaces, ponctuation à la
 * française, majuscule en début de ligne et de phrase. « \n » = nouvelle ligne.
 * `opts` : code (fichier ou bloc de code : ni espaces fines ni majuscules), commands (commandes
 * parlées), french (espaces avant ; : ! ? et dans les guillemets).
 */
function dictCompose(text, before = "", opts = {}) {
  const { code: isCode = false, commands = true, french = true } = opts;
  const thin = french && !isCode ? NNBSP : "";
  const line = before.slice(before.lastIndexOf("\n") + 1);
  let out = "";
  /** dernier caractère avant l'endroit où on écrit ("" = début de ligne) */
  const last = () => { const s = out || line; return s.endsWith("\n") ? "" : s.slice(-1); };
  /** la phrase d'avant est-elle finie ? */
  const fresh = () => {
    const s = (line + out).replace(/[\s»")\]]+$/, (m) => (m.includes("\n") ? "\n" : ""));
    return s === "" || /[\n.!?…]$/.test(s);
  };
  const trimEnd = () => { out = out.replace(/ +$/, ""); };
  const gap = () => { const c = last(); if (c && !/[\s(«[{'’/\\-]/.test(c)) out += " "; };

  for (const t of dictTokens(text, commands)) {
    if (t.w != null) {
      let w = t.w;
      if (!isCode) {
        if (fresh()) w = w.charAt(0).toLocaleUpperCase("fr") + w.slice(1);
        else if (french && /^\p{Lu}[\p{Ll}'’]*[.,…]?$/u.test(w) && DICT_SMALL.has(w.toLocaleLowerCase("fr").replace("’", "'").replace(/[.,…]$/, ""))) w = w.charAt(0).toLocaleLowerCase("fr") + w.slice(1);
      }
      gap();
      out += w;
      continue;
    }
    const s = t.s;
    if (s === "nl" || s === "par") { trimEnd(); out += s === "nl" ? "\n" : "\n\n"; continue; }
    if (s === "(") { gap(); out += "("; continue; }
    if (s === "«") { gap(); out += french ? "«" + (isCode ? " " : NNBSP) : "“"; continue; }
    trimEnd();
    if (s === "»") { out += french ? (isCode ? " " : NNBSP) + "»" : "”"; continue; }
    if (s !== ")") {
      // signe déjà mis par Windows juste avant : il est remplacé (« bonjour. » + « point d'exclamation »)
      out = out.replace(new RegExp(`[${NNBSP} ]?[.,;:!?…]$`), "");
      // le même signe est déjà écrit dans la note
      if (!out && line.trimEnd().endsWith(s) && s !== "!" && s !== "?") continue;
    }
    out += (/[;:!?]/.test(s) ? thin : "") + s;
  }
  return out;
}

/* ---------- écrire dans la note ---------- */

/** Pourquoi on ne peut pas dicter ici ("" = on peut). */
function dictBlocked() {
  const n = active();
  if (typeof extMic !== "undefined" && extMic) return `Le micro sert déjà à « ${extMic} » : arrête-le d'abord.`;
  if (!n || el.sheet.hidden) return "Ouvre une note pour dicter.";
  if (typeof isLockedNote === "function" && isLockedNote(n)) return "Ouvre d'abord cette note verrouillée avec son mot de passe.";
  if (n.readonly) return "Cette note est en lecture seule.";
  if (customEditorShown()) return "La dictée ne va pas dans cet éditeur.";
  return "";
}

/** Texte entre le début de la ligne et le point (`node`, `offset`), retours à la ligne compris. */
function dictBefore(box, node, offset) {
  const r = document.createRange();
  r.selectNodeContents(box);
  r.setEnd(node, offset);
  const frag = r.cloneContents();
  frag.querySelectorAll("br").forEach((b) => b.replaceWith("\n"));
  return frag.textContent.replace(/\u200b/g, "");
}

/** Curseur de la note : celui d'en ce moment, sinon le dernier connu, sinon la fin. */
function dictCaret() {
  const sel = getSelection();
  if (document.activeElement === el.editor && sel.rangeCount && inEditor(sel.anchorNode)) return;
  if (state.lastRange && inEditor(state.lastRange.startContainer)) { restoreSelection(); return; }
  let last = el.editor.lastElementChild;
  if (!last || last.tagName === "TABLE" || last.classList.contains("img-block") || last.dataset.lock) {
    last = emptyLine();
    el.editor.appendChild(last);
  }
  placeCaret(last.tagName === "UL" || last.tagName === "OL" ? last.lastElementChild || last : last, true);
}

/** Entrée comme au clavier : les listes, tâches, titres et tableaux gardent leurs règles. */
function dictEnter() {
  const ev = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true });
  if (el.editor.dispatchEvent(ev)) document.execCommand("insertParagraph");
}

/** Écrit un texte définitif au curseur (annulable avec Ctrl+Z). */
function dictInsert(heard) {
  const n = active();
  if (!heard || !heard.trim() || !n || dictBlocked()) return;
  const p = dictPrefs();
  const french = /^fr/i.test(dict.lang || p.langue);
  const opts = { french, commands: p.commandes && french };
  const focused = document.activeElement;
  if (isPlainNote(n)) {
    const ta = code.el, s = ta.selectionStart;
    const out = dictCompose(heard, ta.value.slice(Math.max(0, s - 200), s), { ...opts, code: true });
    ta.focus({ preventScroll: true });
    if (out && !document.execCommand("insertText", false, out)) {
      ta.setRangeText(out, ta.selectionStart, ta.selectionEnd, "end");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    }
  } else {
    dictCaret();
    const range = getSelection().getRangeAt(0);
    const cell = currentCell(), at = elOf(range.startContainer);
    const block = blockOf(range.startContainer);
    const box = cell || (at && at.closest && at.closest("li")) || block || el.editor;
    const inCode = !!(block && block.dataset && (block.dataset.src || "").startsWith("md:code"));
    let out = dictCompose(heard, dictBefore(box, range.startContainer, range.startOffset), { ...opts, code: inCode });
    if (cell) out = out.replace(/\s*\n\s*/g, " ");
    out.split("\n").forEach((part, i) => {
      if (i) dictEnter();
      if (!part) return;
      const a = closestLink(getSelection().anchorNode);
      // à la fin d'un lien : le texte dicté n'allonge pas le lien
      if (a && getSelection().isCollapsed && caretAtEnd(a)) insertTextAfter(a, part);
      else document.execCommand("insertText", false, part);
    });
    checkEmpty();
    refreshToolbarSoon();
  }
  markDirty();
  // l'utilisateur tapait ailleurs (recherche, fenêtre…) : il y reste
  if (focused && focused !== document.body && focused !== el.editor && focused !== code.el && focused.isConnected && focused.focus) focused.focus({ preventScroll: true });
}

/* ---------- séance ---------- */

const dict = {
  /** null, "starting", "listening" ou "stopping" */
  state: null,
  session: 0, noteId: null, lang: "", heard: "", hint: "", hintTimer: null, guard: null, asking: false, info: null,
};

/** Système et langues installées (demandés une fois). */
async function dictInfo(fresh = false) {
  if (!dict.info || fresh) dict.info = await invoke("dictation_info");
  return dict.info || { platform: "", supported: false, languages: [] };
}

function dictToggle() {
  if (dict.state) dictStop();
  else dictStart();
}

async function dictStart() {
  if (dict.state || dict.asking) return;
  const why = dictBlocked();
  if (why) { toast(why, "info"); return; }
  noteToFront();
  const id = state.activeId;
  dict.asking = true;
  try {
    const info = await dictInfo();
    if (!info.supported) { await dictSystemHelp(info.platform); return; }
    if (!dictPrefs().accord && !(await dictConsent())) return;
    if (isSealed(active()) && !(await dictSealedConsent())) return;
  } catch (e) { toast(String(e), "error"); return; } finally { dict.asking = false; }
  if (state.activeId !== id || dictBlocked()) return;
  if (!isPlainNote(active())) dictCaret(); else code.focus();
  dict.session = Date.now();
  dict.noteId = id;
  dict.lang = dictPrefs().langue;
  dict.heard = dict.hint = "";
  dict.state = "starting";
  dictRender();
  const session = dict.session;
  try { await invoke("dictation_start", { session, lang: dict.lang }); }
  catch (e) { if (dict.session === session) { dictEnd(); toast(String(e), "error"); } }
}

/** Arrête ; `cancel` : tout de suite, la phrase en cours est oubliée (autre note…). */
function dictStop(cancel = false) {
  if (!dict.state) return;
  // micro pas encore allumé : rien à garder
  const now = cancel || dict.state === "starting";
  invoke("dictation_stop", { cancel: now }).catch(() => {});
  if (now) { dictEnd(); return; }
  if (dict.state === "stopping") return;
  // la phrase en cours peut encore arriver
  dict.state = "stopping";
  dictRender();
  clearTimeout(dict.guard);
  dict.guard = setTimeout(dictEnd, 12000);
}
function dictEnd() {
  clearTimeout(dict.guard);
  clearTimeout(dict.hintTimer);
  dict.state = null;
  dict.session = 0;
  dict.noteId = null;
  dict.heard = dict.hint = "";
  dictRender();
}

listen("dictation", (e) => {
  const m = e.payload || {};
  // séance déjà arrêtée, ou d'une autre note
  if (!dict.state || m.session !== dict.session) return;
  if (m.kind === "listening") {
    dict.lang = m.lang || dict.lang;
    if (dict.state === "starting") dict.state = "listening";
  } else if (m.kind === "hypothesis") {
    dict.heard = m.text || "";
    dict.hint = "";
  } else if (m.kind === "result") {
    dict.heard = "";
    if (state.activeId === dict.noteId) dictInsert(m.text);
  } else if (m.kind === "quality") {
    dict.hint = m.message || "";
    clearTimeout(dict.hintTimer);
    dict.hintTimer = setTimeout(() => { dict.hint = ""; dictRender(); }, 5000);
  } else if (m.kind === "stopped") {
    const asked = dict.state === "stopping";
    dictEnd();
    if (!asked && m.reason === "silence") toast("Dictée arrêtée : plus rien à entendre depuis un moment.", "info");
    else if (!asked && m.reason === "ended") toast("Windows a arrêté l'écoute.", "info");
    return;
  } else if (m.kind === "error") {
    dictEnd();
    dictProblem(m);
    return;
  }
  dictRender();
});

// autre note, note fermée, passée en lecture seule ou reverrouillée : plus d'écoute
for (const name of ["renderNote", "showEditor"]) {
  const base = window[name];
  window[name] = function (...args) {
    const r = base.apply(this, args);
    if (dict.state && (state.activeId !== dict.noteId || dictBlocked())) dictStop(true);
    return r;
  };
}
document.addEventListener("visibilitychange", () => { if (document.hidden) dictStop(); });
window.addEventListener("pagehide", () => dictStop(true));

/* ---------- témoin et boutons ---------- */

const dictBar = document.createElement("div");
dictBar.className = "dict-bar";
dictBar.id = "dictBar";
dictBar.hidden = true;
dictBar.innerHTML = `<span class="dict-dot" aria-hidden="true">${svg("mic")}</span>
  <span class="dict-text"><b class="dict-state" role="status"></b><span class="dict-heard"></span></span>
  <button type="button" class="mini-btn" data-a="help" data-tip="Ce qu'on peut dire" aria-label="Ce qu'on peut dire">${svg("info")}</button>
  <button type="button" class="btn dict-stop" data-a="stop"><span>Arrêter</span><kbd>Échap</kbd></button>`;
// le curseur reste dans la note
dictBar.addEventListener("mousedown", (e) => e.preventDefault());
dictBar.addEventListener("click", (e) => {
  const b = e.target.closest("[data-a]");
  if (!b) return;
  if (b.dataset.a === "stop") dictStop(); else dictHelp();
});
document.body.appendChild(dictBar);

const dictButtons = [];
(function addButtons() {
  const tip = "Dictée vocale (Ctrl+Alt+D)";
  const group = document.createElement("div");
  group.className = "group";
  group.innerHTML = `<button type="button" class="tb" id="btnDict" data-tip="${tip}" aria-label="${tip}" aria-pressed="false">${svg("mic")}</button>`;
  const code1 = $("btnCode"), g = code1 && code1.closest(".group");
  if (g) g.after(group); else el.toolbar.appendChild(group);
  const b2 = document.createElement("button");
  b2.type = "button";
  b2.id = "csDict";
  b2.className = "cs-custom cs-dict";
  b2.dataset.tip = tip;
  b2.setAttribute("aria-label", tip);
  b2.innerHTML = svg("mic");
  $("csIndent").before(b2);
  dictButtons.push(group.firstElementChild, b2);
  for (const b of dictButtons) {
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", dictToggle);
  }
})();

function dictRender() {
  const on = !!dict.state;
  dictBar.hidden = !on;
  document.documentElement.classList.toggle("notes-dictee", on);
  for (const b of dictButtons) {
    b.classList.toggle("dict-on", on);
    b.setAttribute("aria-pressed", String(on));
    b.dataset.tip = on ? "Arrêter la dictée (Échap)" : "Dictée vocale (Ctrl+Alt+D)";
  }
  if (!on) { dictBar.querySelector(".dict-heard").textContent = ""; return; } // rien d'entendu ne reste dans la page
  dictBar.dataset.state = dict.state;
  const label = { starting: "Le micro s'allume…", listening: "J'écoute, parle…", stopping: "Je termine la phrase…" }[dict.state];
  const st = dictBar.querySelector(".dict-state"), heard = dictBar.querySelector(".dict-heard");
  if (st.textContent !== label) st.textContent = label;
  heard.textContent = dict.hint || dict.heard;
  heard.classList.toggle("hint", !!dict.hint);
}

/* ---------- fenêtres ---------- */

const DICT_WIN_H = `<b>Win + H</b> ouvre la saisie vocale de Windows : elle marche dans toutes les applications, Notes comprise (elle aussi passe par Microsoft).`;

/** Première utilisation : accord explicite (case à cocher), gardé dans les réglages. */
async function dictConsent() {
  const res = await modal({
    className: "dict-dialog",
    html: `<div class="ld-head"><span class="ld-ic">${svg("mic")}</span><h3>Dicter avec Windows</h3></div>
      <p class="dict-lead"><b>Pendant la dictée, le son de ta voix est envoyé à Microsoft.</b> Notes utilise la « reconnaissance vocale en ligne » de Windows : les serveurs de Microsoft écoutent et renvoient le texte.</p>
      <ul class="dict-list"><li>Notes n'enregistre aucun son et n'écoute que quand tu appuies sur le micro.</li>
        <li>L'écoute s'arrête avec Échap, quand tu changes de note ou après une minute de silence. Un témoin rouge reste affiché tant que le micro est ouvert.</li>
        <li>Évite de dicter des mots de passe ou des informations sensibles.</li></ul>
      <p class="dict-alt">Autre possibilité : ${DICT_WIN_H}</p>
      <div class="lk-err dict-err" role="alert"></div>`,
    check: "J'ai compris : ma voix sera envoyée à Microsoft pendant la dictée.",
    focus: ".d-check input",
    validate(d, v) {
      if (!v || d.querySelector(".d-check input").checked) return true;
      d.querySelector(".dict-err").textContent = "Coche la case pour donner ton accord, ou choisis « Non merci ».";
      return false;
    },
    actions: [{ label: "Non merci", kind: "ghost", value: false }, { label: "J'accepte, dicter", kind: "primary", value: true, primary: true }],
  });
  if (!res.value) return false;
  dictSetPref("accord", true);
  return true;
}
/** Note verrouillée : demandé à chaque fois. */
async function dictSealedConsent() {
  const res = await modal({
    title: "Dicter dans une note verrouillée ?",
    text: "Cette note est chiffrée sur ton ordinateur, mais ce que tu dictes passe par les serveurs de Microsoft. Pour garder un secret, écris-le au clavier.",
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Dicter quand même", value: true, primary: true }],
  });
  return !!res.value;
}

/** Problème de micro ou de réglage : explication, et la page de Windows qui le règle. */
async function dictProblem(p) {
  if (!p.page) { toast(p.message, "error"); return; }
  const res = await modal({
    className: "dict-dialog",
    html: `<div class="ld-head"><span class="ld-ic">${svg("mic")}</span><h3>La dictée ne peut pas démarrer</h3></div>
      <p class="dict-lead dict-msg"></p><p class="dict-alt">Autre possibilité : ${DICT_WIN_H}</p>`,
    build: (d) => { d.querySelector(".dict-msg").textContent = p.message; },
    actions: [{ label: "Fermer", kind: "ghost", value: false }, { label: "Ouvrir les Paramètres de Windows", kind: "primary", value: true, primary: true }],
  });
  if (res.value) dictOpenSettings(p.page);
}
function dictOpenSettings(page) {
  // les langues ou les droits peuvent avoir changé au retour
  dict.info = null;
  return invoke("open_windows_settings", { page }).catch((e) => toast(String(e), "error"));
}

/** Mac et Linux : la dictée du système. */
async function dictSystemHelp(platform) {
  const mac = platform === "macos";
  await modal({
    className: "dict-dialog",
    html: `<div class="ld-head"><span class="ld-ic">${svg("mic")}</span><h3>${mac ? "Dicter avec ton Mac" : "Dicter sous Linux"}</h3></div>
      ${mac
    ? `<p class="dict-lead">macOS a sa propre dictée, qui marche directement dans Notes :</p>
      <ol class="dict-list"><li>Clique dans la note, là où tu veux écrire.</li>
        <li>Appuie <b>deux fois sur la touche Fn</b> (🌐), ou sur la touche micro.</li>
        <li>Parle. Appuie sur Échap pour arrêter.</li></ol>
      <p class="dict-alt">Si rien ne se passe : menu Pomme › Réglages Système › Clavier › Dictée. C'est aussi là qu'Apple indique si ta voix reste sur le Mac.</p>`
    : `<p class="dict-lead">Linux n'a pas de dictée intégrée que Notes pourrait utiliser.</p>
      <p class="dict-alt">L'application libre « Speech Note » (sur Flathub) reconnaît la voix sur ton ordinateur, sans Internet : dicte dedans, puis colle le texte dans Notes.</p>`}`,
    actions: [{ label: "Compris", kind: "primary", value: true, primary: true }],
  });
  if (active() && !el.editor.hidden && !el.sheet.hidden) el.editor.focus();
}

/** Ce qu'on peut dire. */
function dictHelp() {
  const rows = [["« à la ligne »", "nouvelle ligne"], ["« nouveau paragraphe »", "ligne vide, puis nouvelle ligne"], ["« point », « virgule »", ". ,"],
    ["« point d'interrogation », « point d'exclamation »", "? !"], ["« deux points », « point-virgule »", ": ;"], ["« trois petits points »", "…"],
    ["« ouvrez la parenthèse », « fermez la parenthèse »", "( )"], ["« ouvrez les guillemets », « fermez les guillemets »", "« »"]];
  const on = dictPrefs().commandes;
  return modal({
    className: "dict-dialog",
    html: `<div class="ld-head"><span class="ld-ic">${svg("mic")}</span><h3>Ce qu'on peut dire</h3></div>
      ${on ? "" : `<p class="dict-alt dict-off">Les commandes parlées sont désactivées (Paramètres › Général › Dictée vocale).</p>`}
      <div class="keys dict-keys">${rows.map(([a, b]) => `<div class="key-row"><span>${esc(a)}</span><kbd>${esc(b)}</kbd></div>`).join("")}</div>
      <p class="dict-alt">En français seulement. La majuscule après un point et les espaces avant « ? », « ! », « : » et « ; » se mettent toutes seules. « Un point », « deux points de vue »… restent des mots.</p>`,
    actions: [{ label: "Fermer", kind: "primary", value: true, primary: true }],
  });
}

/* ---------- clavier, menu, palette, réglages ---------- */

// avant les autres écouteurs : Échap arrête d'abord l'écoute
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && dict.state) {
    e.preventDefault();
    e.stopImmediatePropagation();
    dictStop();
    return;
  }
  if (!e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey || e.repeat || e.code !== "KeyD") return;
  if (e.getModifierState && e.getModifierState("AltGraph")) return;
  if (document.querySelector(".backdrop")) return;
  e.preventDefault();
  dictToggle();
}, true);
SHORTCUTS.push(["Ctrl + Alt + D", "Dictée vocale : commencer / arrêter"]);
BUILTIN_COMMANDS.push(["dictee", "Dictée vocale : commencer ou arrêter (Ctrl+Alt+D)", dictToggle], ["dictee-aide", "Dictée vocale : ce qu'on peut dire", dictHelp]);
GS_SETTINGS.push(["general", "Dictée vocale", "micro parler voix dicter reconnaissance langue"], ["general", "Commandes parlées", "dictée vocale point virgule à la ligne ponctuation"]);

const baseNoteActionsDi = noteActions;
noteActions = function (n, fromCard) {
  const list = baseNoteActionsDi(n, fromCard);
  if (fromCard) return list;
  const i = list.findIndex((a) => a && a.label === "Remplacer");
  list.splice(i < 0 ? list.length : i + 1, 0, { icon: "mic", label: dict.state ? "Arrêter la dictée" : "Dicter", key: "Ctrl+Alt+D", disabled: n.id !== state.activeId || !!dictBlocked(), fn: dictToggle });
  return list;
};

const baseOpenSettingsDi = openSettings;
openSettings = function (tab) {
  baseOpenSettingsDi(tab);
  const d = settingsPanel && settingsPanel.dialog;
  if (d && !d.querySelector("#sDictee")) dictSettings(d);
};
/** Section « Dictée vocale » de Paramètres › Général. */
function dictSettings(d) {
  const general = d.querySelector('section[data-panel="general"]');
  const anchor = general && [...general.querySelectorAll("h4")].pop();
  if (!anchor) return;
  const box = document.createElement("div");
  box.id = "sDictee";
  box.innerHTML = `
    <div class="s-row"><div><b>Dictée vocale</b><small class="di-sub"></small></div><div class="di-side"></div></div>
    <div class="s-row di-cmd" hidden><div><b>Commandes parlées</b><small>« À la ligne », « virgule », « point d'interrogation »… écrivent le signe. En français. <a class="di-list" role="button" tabindex="0">Voir la liste</a></small></div>
      <button class="switch" role="switch" aria-label="Commandes parlées"><span class="knob"></span></button></div>`;
  anchor.before(box);
  const sub = box.querySelector(".di-sub"), side = box.querySelector(".di-side"), cmd = box.querySelector(".di-cmd"), sw = cmd.querySelector(".switch");
  const render = () => { sw.classList.toggle("on", dictPrefs().commandes); sw.setAttribute("aria-checked", String(dictPrefs().commandes)); };
  render();
  sw.addEventListener("click", () => { dictSetPref("commandes", !dictPrefs().commandes); render(); });
  const list = box.querySelector(".di-list");
  list.addEventListener("click", dictHelp);
  list.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); dictHelp(); } });

  const consentLine = () => {
    sub.innerHTML = `Micro de la barre d'outils ou Ctrl+Alt+D. Windows envoie ta voix à Microsoft pendant la dictée${dictPrefs().accord ? ` (tu as donné ton accord : <a class="di-no" role="button" tabindex="0">le retirer</a>).` : " : ton accord est demandé la première fois."}`;
    if (typeof persoKeyTexts === "function") persoKeyTexts(sub);
    const no = sub.querySelector(".di-no");
    if (no) no.addEventListener("click", () => { dictStop(true); dictSetPref("accord", false); consentLine(); });
  };
  const fill = (info) => {
    if (!box.isConnected && !d.contains(box)) return;
    if (!info.supported) {
      sub.textContent = info.platform === "macos" ? "Le Mac a sa propre dictée, qui marche dans Notes : touche Fn deux fois." : "La dictée de Notes utilise Windows ; elle n'existe pas sur ce système.";
      side.innerHTML = `<button class="btn"><span>Comment faire ?</span></button>`;
      side.firstChild.addEventListener("click", () => dictSystemHelp(info.platform));
      return;
    }
    cmd.hidden = false;
    consentLine();
    const langs = info.languages || [];
    if (!langs.length) {
      sub.textContent = info.problem ? info.problem.message : "Windows n'a aucune langue de reconnaissance vocale installée.";
      side.innerHTML = `<button class="btn"><span>Ajouter une langue…</span></button>`;
      side.firstChild.addEventListener("click", () => dictOpenSettings("language"));
      return;
    }
    const cur = dictPrefs().langue;
    const known = langs.some((l) => l.tag.toLowerCase() === cur.toLowerCase());
    side.innerHTML = `<label class="select boxed"><select aria-label="Langue de la dictée">${known ? "" : `<option value="${esc(cur)}" selected>${esc(cur === "fr-FR" ? "Français (non installé)" : cur + " (non installé)")}</option>`}${langs.map((l) => `<option value="${esc(l.tag)}"${l.tag.toLowerCase() === cur.toLowerCase() ? " selected" : ""}>${esc(l.name)}</option>`).join("")}</select>${svg("chevron")}</label>`;
    side.querySelector("select").addEventListener("change", (e) => dictSetPref("langue", e.target.value));
  };
  sub.textContent = "Écris en parlant : micro de la barre d'outils ou Ctrl+Alt+D.";
  dictInfo().then(fill).catch((e) => { sub.textContent = String(e); });
}
