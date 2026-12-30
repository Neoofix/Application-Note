"use strict";
/* Finitions des notes : tri et épingles, corbeille, dupliquer, rechercher / remplacer dans la note,
   zoom, compteur de mots, impression, export, aide des raccourcis (F1), copier-coller avec la mise en forme,
   accessibilité au clavier. Chargé juste après main.js (mêmes variables globales). */

Object.assign(ICONS, {
  sort: '<path d="m3 16 4 4 4-4M7 20V4M21 8l-4-4-4 4M17 4v16"/>',
  pin: '<path d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  pinOff: '<path d="M12 17v5M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89M2 2l20 20M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"/>',
  printer: '<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
  undo: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  upload: '<path d="M12 3v12M17 8l-5-5-5 5"/><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>',
  replace: '<path d="M4 7h11l-3-3M20 17H9l3 3"/>',
  none: "",
});

state.trash = [];
const TRASH_DAYS = 30;
const DAY = 86400000;
const isRich = (n) => !!n && !isPlainNote(n);
const editorOpen = () => !!state.activeId && !el.sheet.hidden;

/* ================== Tri de la liste et épingles ================== */
const SORTS = { recent: "Ajout (plus récentes d'abord)", modif: "Dernière modification", titre: "Titre (A → Z)" };
const collator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
/** Notes épinglées d'abord, puis l'ordre choisi (l'ordre d'ajout est celui du stockage). */
function sortNotes(list) {
  const mode = state.settings.sort || "recent";
  const out = list.slice();
  const name = (n) => n.title.trim() || "Sans titre";
  if (mode === "modif") out.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  else if (mode === "titre") out.sort((a, b) => collator.compare(name(a), name(b)));
  return out.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
}
/** Après un enregistrement : la carte change de place seulement si l'ordre a vraiment changé. */
function resortIfNeeded() {
  if ((state.settings.sort || "recent") === "recent" || state.settings.tab !== "notes") return;
  const want = visibleNotes().map((n) => n.id).join(",");
  listMore();
  const have = [...el.notes.querySelectorAll(".card")].map((li) => li.dataset.id).join(",");
  if (want !== have) { renderList(); markActiveCard(); }
}
function renderSortBtn() {
  $("btnSort").dataset.tip = `Trier les notes : ${SORTS[state.settings.sort] || SORTS.recent}`;
  syncAria($("btnSort"));
}
function sortMenu() {
  const cur = state.settings.sort || "recent";
  openMenu([{ head: "Trier par" }, ...Object.entries(SORTS).map(([k, label]) => ({
    label, check: k === cur, fn: () => { changeSetting("sort", k); renderSortBtn(); renderList(); markActiveCard(); },
  }))], $("btnSort"), "left");
}

/** Décore une carte de la liste : épingle, navigation au clavier. Appelé par fillCard. */
function decorateCard(li, n) {
  li.tabIndex = n.id === state.activeId ? 0 : -1;
  li.setAttribute("aria-selected", n.id === state.activeId ? "true" : "false");
  li.classList.toggle("pinned", !!n.pinned);
  const foot = li.querySelector(".c-foot");
  let pin = foot.querySelector(".c-pin");
  if (n.pinned && !pin) {
    pin = document.createElement("span");
    pin.className = "c-pin";
    pin.title = "Épinglée";
    pin.innerHTML = svg("pin");
    foot.prepend(pin);
  } else if (!n.pinned && pin) pin.remove();
}

async function togglePin(id = state.activeId) {
  const n = state.notes.find((x) => x.id === id);
  if (!n) return;
  try {
    const res = await invoke("set_note_pin", { id, on: !n.pinned });
    n.pinned = !!res.pinned;
    renderList();
    markActiveCard();
    if (state.settings.confirmations) toast(n.pinned ? "Note épinglée en haut de la liste" : "Note désépinglée", "ok");
  } catch (e) { toast(String(e), "error"); }
}

async function duplicateNote(id = state.activeId) {
  await flush();
  await state.queue;
  try {
    const copy = await invoke("duplicate_note", { id });
    const i = state.notes.findIndex((x) => x.id === id);
    state.notes.splice(i + 1, 0, copy);
    if (state.settings.tab !== "notes" && typeof setTab === "function") setTab("notes");
    el.search.value = "";
    renderList();
    const li = cardOf(copy.id);
    if (li) li.classList.add("enter");
    await selectNote(copy.id);
    if (state.settings.confirmations) toast(`Copie créée : « ${copy.title} »`, "ok");
  } catch (e) { toast(String(e), "error"); }
}

/* ================== Corbeille ================== */
function updateTrashCount() {
  const c = state.trash.length;
  const badge = $("trashCount");
  badge.hidden = !c;
  badge.textContent = c > 99 ? "99+" : String(c);
  $("btnTrash").dataset.tip = c ? `Corbeille : ${c} note${c > 1 ? "s" : ""} (gardées ${TRASH_DAYS} jours)` : "Corbeille (vide)";
  syncAria($("btnTrash"));
}
/** Remet une note de la corbeille dans la liste. */
async function restoreNote(id, select = true) {
  const was = state.trash.find((x) => x.id === id);
  try {
    const n = await invoke("restore_note", { id });
    state.trash = state.trash.filter((x) => x.id !== id);
    updateTrashCount();
    upsert(n);
    if (select && state.settings.tab !== "notes" && !inAnyProject(n) && typeof setTab === "function") setTab("notes");
    el.search.value = "";
    renderList();
    const li = cardOf(n.id);
    if (li) li.classList.add("enter");
    if (select || !state.activeId) await selectNote(n.id);
    else markActiveCard();
    // le fichier n'existe plus (ou une autre note l'a repris) : la note revient sans fichier
    if (was && was.path && !n.path) toast("Le fichier de cette note n'existe plus : elle est restaurée sans fichier.", "info");
    return n;
  } catch (e) { toast(String(e), "error"); return null; }
}
function daysLeft(t) {
  const d = Math.ceil(TRASH_DAYS - (Date.now() - (t.deleted || Date.now())) / DAY);
  return d <= 1 ? "supprimée définitivement demain" : `encore ${d} jours`;
}
async function openTrash() {
  await flush();
  hideTip();
  let emptyArmed = false;
  const fill = (d) => {
    const list = d.querySelector(".tr-list");
    const items = state.trash.slice().sort((a, b) => (b.deleted || 0) - (a.deleted || 0));
    d.querySelector(".tr-empty").hidden = items.length > 0;
    list.hidden = !items.length;
    const vider = d.querySelector(".d-actions .btn.danger");
    if (vider) vider.disabled = !items.length;
    list.replaceChildren(...items.map((t) => {
      const li = document.createElement("li");
      li.className = "tr-item";
      li.dataset.id = t.id;
      const w = words(t.blocks);
      const file = t.path ? ` · ${fileName(t.path)}` : t.ext && t.ext !== "txt" ? ` · .${t.ext}` : "";
      li.innerHTML = `<div class="tr-main"><div class="tr-title"></div><div class="tr-meta"></div></div>
        <button class="btn tr-restore">${svg("undo")}<span>Restaurer</span></button>
        <button class="icon-btn tr-purge" data-tip="Supprimer définitivement" aria-label="Supprimer définitivement">${svg("trash")}</button>`;
      li.querySelector(".tr-title").textContent = t.title.trim() || "Sans titre";
      li.querySelector(".tr-meta").textContent = `Supprimée ${relTime(t.deleted)} · ${daysLeft(t)} · ${w} mot${w > 1 ? "s" : ""}${file}`;
      return li;
    }));
  };
  await modal({
    className: "trash-dialog",
    html: `<h3>Corbeille</h3><p>Les notes supprimées sont gardées ${TRASH_DAYS} jours, puis effacées pour de bon. Leurs fichiers sont dans la Corbeille de l'ordinateur : « Restaurer » les remet à leur place.</p>
      <div class="tr-empty">${svg("trash")}<span>La corbeille est vide.</span></div><ul class="tr-list"></ul>`,
    build: (d) => {
      fill(d);
      d.addEventListener("click", async (e) => {
        const li = e.target.closest(".tr-item");
        if (!li) return;
        const id = +li.dataset.id;
        if (e.target.closest(".tr-restore")) {
          li.classList.add("gone");
          await restoreNote(id, !state.activeId);
          fill(d);
          if (state.settings.confirmations) toast("Note restaurée", "ok");
        } else if (e.target.closest(".tr-purge")) {
          const b = e.target.closest(".tr-purge");
          if (state.settings.confirmations && !b.classList.contains("armed")) {
            b.classList.add("armed");
            b.innerHTML = "<span>Supprimer ?</span>";
            setTimeout(() => { if (b.isConnected && b.classList.contains("armed")) { b.classList.remove("armed"); b.innerHTML = svg("trash"); } }, 3500);
            return;
          }
          hideTip();
          try {
            await invoke("purge_note", { id });
            state.trash = state.trash.filter((x) => x.id !== id);
            updateTrashCount();
            fill(d);
          } catch (err) { toast(String(err), "error"); }
        }
      });
    },
    validate: (d, value) => {
      if (value !== "empty") return true;
      if (!state.trash.length) return false;
      const b = d.querySelector(".d-actions .btn.danger");
      if (state.settings.confirmations && !emptyArmed) {
        emptyArmed = true;
        b.textContent = `Oui, effacer ${state.trash.length} note${state.trash.length > 1 ? "s" : ""}`;
        b.classList.add("danger-solid");
        return false;
      }
      invoke("empty_trash").then(() => {
        state.trash = [];
        updateTrashCount();
        if (state.settings.confirmations) toast("Corbeille vidée", "ok");
      }).catch((err) => toast(String(err), "error"));
      return true;
    },
    actions: [{ label: "Fermer", kind: "ghost", value: false, primary: true }, { label: "Vider la corbeille", kind: "danger", value: "empty" }],
  });
}

/* ================== Menus ================== */
let menuEl = null, menuAnchor = null;
function closeMenu() {
  if (!menuEl) return;
  menuEl.remove();
  menuEl = null;
  if (menuAnchor) menuAnchor.setAttribute("aria-expanded", "false");
}
/** Petit menu (même style que celui des projets). `at` : bouton ou position {x, y}. */
function openMenu(items, at, align = "right") {
  closeMenu();
  hideTip();
  const fromNote = document.activeElement === el.editor, focusBack = keepFocus();
  const m = document.createElement("div");
  m.className = "popover tree-menu np-menu";
  m.setAttribute("role", "menu");
  m.innerHTML = items.map((it, i) => {
    if (!it) return '<div class="tm-sep" role="separator"></div>';
    if (it.head) return `<div class="np-head">${esc(it.head)}</div>`;
    const radio = it.check !== undefined;
    return `<button class="tm-item ${it.kind || ""}" role="${radio ? "menuitemradio" : "menuitem"}"${radio ? ` aria-checked="${!!it.check}"` : ""} data-i="${i}"${it.disabled ? " disabled" : ""}>`
      + `${svg(it.icon || (it.check ? "check" : "none"))}<span>${esc(it.label)}</span>${it.key ? `<span class="np-key">${esc(typeof persoKeyText === "function" ? persoKeyText(it.key) : it.key)}</span>` : ""}</button>`;
  }).join("");
  document.body.appendChild(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  let x, y;
  if (at instanceof Element) {
    const r = at.getBoundingClientRect();
    x = align === "left" ? r.left : r.right - w;
    y = r.bottom + 6;
    if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 6);
    menuAnchor = at;
    at.setAttribute("aria-expanded", "true");
  } else { x = at.x; y = at.y; menuAnchor = null; }
  m.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + "px";
  m.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + "px";
  m.addEventListener("mousedown", (e) => e.preventDefault()); // garde la sélection dans la note
  m.addEventListener("click", (e) => {
    const b = e.target.closest(".tm-item");
    if (!b || b.disabled) return;
    const back = menuAnchor;
    closeMenu();
    if (fromNote) focusBack(); // une fenêtre ouverte par l'action y reviendra aussi
    items[+b.dataset.i].fn();
    if (back && document.activeElement === document.body) back.focus({ preventScroll: true });
  });
  m.addEventListener("keydown", (e) => {
    const btns = [...m.querySelectorAll(".tm-item:not(:disabled)")];
    const i = btns.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      btns[(i + (e.key === "ArrowDown" ? 1 : -1) + btns.length) % btns.length].focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      btns[e.key === "Home" ? 0 : btns.length - 1].focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      const back = menuAnchor;
      closeMenu();
      if (fromNote) focusBack(); else if (back) back.focus();
    }
  });
  menuEl = m;
  const first = m.querySelector('.tm-item[aria-checked="true"]') || m.querySelector(".tm-item:not(:disabled)");
  if (first) first.focus({ preventScroll: true });
}
document.addEventListener("mousedown", (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); });
window.addEventListener("blur", closeMenu);
window.addEventListener("resize", closeMenu);

/** Actions d'une note (bouton « … » et clic droit sur une carte). */
function noteActions(n, fromCard) {
  const rich = isRich(n);
  const isActive = n.id === state.activeId;
  return [
    ...(!inAnyProject(n) ? [{ icon: n.pinned ? "pinOff" : "pin", label: n.pinned ? "Désépingler" : "Épingler en haut de la liste", fn: () => togglePin(n.id) }] : []),
    { icon: "copy", label: "Dupliquer", fn: () => duplicateNote(n.id) },
    ...(!fromCard ? [
      null,
      { icon: "search", label: "Rechercher dans la note", key: "Ctrl+F", disabled: !isActive, fn: () => openFind(false) },
      { icon: "replace", label: "Remplacer", key: "Ctrl+H", disabled: !isActive || !!n.readonly, fn: () => openFind(true) },
    ] : []),
    null,
    ...(rich ? [{ icon: "upload", label: "Exporter (PDF, Word, Discord…)", fn: () => exportNote(n.id) }] : []),
    { icon: "printer", label: "Imprimer ou PDF", key: fromCard ? "" : "Ctrl+P", fn: () => printNote(n.id) },
    ...shareItems(n),
    ...(typeof extMenuItems === "function" ? extMenuItems("note", { id: n.id, title: n.title, path: n.path || null, locked: !!n.sealed }) : []),
    ...(n.path ? [{ icon: "folderOpen", label: "Afficher dans l'explorateur", fn: () => invoke("show_in_folder", { path: n.path }).catch((e) => toast(String(e), "error")) }] : []),
    ...(fromCard ? [null, { icon: "trash", label: "Mettre à la corbeille", key: "Suppr", kind: "danger", fn: () => deleteById(n.id) }]
      : [null, { icon: "keyboard", label: "Raccourcis clavier", key: "F1", fn: showShortcuts },
        { icon: "sparkle", label: "Tutoriel interactif", fn: () => startTutorial() },
        { icon: "play", label: "Visite rapide", fn: () => startTour() },
        { icon: "bug", label: "Signaler un bug…", fn: () => openBugReport() }]),
  ];
}
async function deleteById(id) {
  if (id !== state.activeId) await selectNote(id, false);
  if (id === state.activeId) await deleteNote();
}

/* ================== Liste au clavier, clic droit ================== */
el.notes.setAttribute("role", "listbox");
el.notes.setAttribute("aria-label", "Notes");
el.notes.addEventListener("contextmenu", (e) => {
  const li = e.target.closest(".card");
  if (!li) return;
  e.preventDefault();
  const n = state.notes.find((x) => x.id === +li.dataset.id);
  if (n) openMenu(noteActions(n, true), { x: e.clientX, y: e.clientY });
});
el.notes.addEventListener("keydown", (e) => {
  const li = e.target.closest(".card");
  if (!li || e.ctrlKey || e.altKey || e.metaKey) return;
  listMore();
  const cards = [...el.notes.querySelectorAll(".card")];
  const i = cards.indexOf(li);
  const go = (j) => {
    const c = cards[Math.max(0, Math.min(cards.length - 1, j))];
    if (!c) return;
    cards.forEach((x) => (x.tabIndex = -1));
    c.tabIndex = 0;
    c.focus();
  };
  if (e.key === "ArrowDown") { e.preventDefault(); go(i + 1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); go(i - 1); }
  else if (e.key === "Home") { e.preventDefault(); go(0); }
  else if (e.key === "End") { e.preventDefault(); go(cards.length - 1); }
  else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectNote(+li.dataset.id); }
  else if (e.key === "Delete") { e.preventDefault(); deleteById(+li.dataset.id); }
  else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
    e.preventDefault();
    const n = state.notes.find((x) => x.id === +li.dataset.id);
    const r = li.getBoundingClientRect();
    if (n) openMenu(noteActions(n, true), { x: r.left + 24, y: r.top + 28 });
  }
});

/* ================== Rechercher / remplacer dans une note ================== */
const findBar = document.createElement("div");
findBar.className = "find note-find";
findBar.id = "noteFind";
findBar.hidden = true;
findBar.setAttribute("role", "search");
findBar.innerHTML = `
  <div class="find-row">
    <input class="f-q" type="text" placeholder="Rechercher dans la note" spellcheck="false" aria-label="Rechercher dans la note">
    <span class="f-count" aria-live="polite"></span>
    <button class="f-btn" data-f="case" data-tip="Respecter les majuscules" aria-pressed="false">Aa</button>
    <button class="f-btn" data-f="prev" data-tip="Précédent (Maj + Entrée)" aria-label="Précédent">${svg("chevron").replace("<svg", '<svg style="transform:rotate(180deg)"')}</button>
    <button class="f-btn" data-f="next" data-tip="Suivant (Entrée)" aria-label="Suivant">${svg("chevron")}</button>
    <button class="f-btn" data-f="rep" data-tip="Remplacer (Ctrl+H)" aria-label="Remplacer">${svg("replace")}</button>
    <button class="f-btn" data-f="close" data-tip="Fermer (Échap)" aria-label="Fermer">${svg("x")}</button>
  </div>
  <div class="find-row f-reprow" hidden>
    <input class="f-r" type="text" placeholder="Remplacer par" spellcheck="false" aria-label="Remplacer par">
    <button class="f-btn wide" data-f="one">Remplacer</button>
    <button class="f-btn wide" data-f="all">Tout</button>
  </div>`;
document.querySelector(".main").appendChild(findBar);
const fq = findBar.querySelector(".f-q"), fr = findBar.querySelector(".f-r"), fCount = findBar.querySelector(".f-count");
const find = { matches: [], idx: -1, caseOn: false, timer: null };
const hasHighlights = typeof CSS !== "undefined" && CSS.highlights && typeof Highlight === "function";

function placeFindBar() { findBar.style.top = el.page.offsetTop + 10 + "px"; }
function openFind(replace) {
  const n = active();
  if (!n || !editorOpen() || customEditorShown()) return;
  if (isPlainNote(n)) { code.openFind(replace); return; }
  closeMenu();
  const sel = getSelection();
  const picked = sel.rangeCount && !sel.isCollapsed && el.editor.contains(sel.anchorNode) ? sel.toString() : "";
  if (picked && !picked.includes("\n") && picked.length < 200) fq.value = picked;
  placeFindBar();
  findBar.hidden = false;
  const canReplace = !n.readonly && el.editor.isContentEditable;
  findBar.querySelector(".f-reprow").hidden = !(replace && canReplace);
  findBar.querySelector('[data-f="rep"]').hidden = !canReplace;
  findBar.querySelector('[data-f="rep"]').classList.toggle("on", replace && canReplace);
  computeMatches(true);
  (replace && canReplace && fq.value ? fr : fq).focus();
  (replace && canReplace && fq.value ? fr : fq).select();
}
function closeFind(focusEditor = true) {
  if (findBar.hidden) return;
  findBar.hidden = true;
  const cur = find.matches[find.idx];
  clearHighlights();
  find.matches = [];
  if (focusEditor && editorOpen() && isRich(active())) {
    if (cur) { el.editor.focus({ preventScroll: true }); const s = getSelection(); s.removeAllRanges(); s.addRange(cur); }
    else restoreSelection();
  }
}
function clearHighlights() {
  if (hasHighlights) { nearHighlight("np-find", []); CSS.highlights.delete("np-find-cur"); }
}
/**
 * CSS.highlights.set, mais limité à ce qui est près de l'écran quand il y a beaucoup d'endroits : à chaque touche,
 * le moteur repeint toutes les zones colorées de la note, même hors de l'écran (20 ms de plus par touche avec 1 000 tags).
 * `ranges` : dans l'ordre de la note.
 */
const NEAR_MIN = 60;
const near = { lists: new Map(), lines: null, top: 0, queued: false };
function nearHighlight(name, ranges) {
  near.lines = null; // jamais les lignes d'une ancienne note (verrouillée, peut-être)
  if (ranges.length > NEAR_MIN) { near.lists.set(name, ranges); nearShow(name); return; }
  near.lists.delete(name);
  if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges)); else CSS.highlights.delete(name);
}
function nearShow(only) {
  if (!near.lists.size) return;
  // les lignes de la note (un tableau compte pour une), du haut vers le bas
  near.lines ||= [...el.editor.children].flatMap((k) => (k.tagName === "UL" || k.tagName === "OL" ? [...k.children] : [k]));
  const lines = near.lines, page = el.page.getBoundingClientRect();
  near.top = el.page.scrollTop;
  /** Première ligne à partir de `i` qui finit après `y` (les lignes cachées sont sautées). */
  const lineAt = (y) => {
    let a = 0, b = lines.length;
    while (a < b) {
      const m = (a + b) >> 1;
      let j = m, box = lines[j].getBoundingClientRect();
      while (!box.height && j + 1 < b) box = lines[++j].getBoundingClientRect();
      if (box.height && box.bottom <= y) a = j + 1; else b = m;
    }
    return a;
  };
  const first = lines[lineAt(page.top - page.height)], last = lines[lineAt(page.bottom + page.height) + 1];
  for (const [name, list] of near.lists) {
    if (only && name !== only) continue;
    const from = (line) => {
      let a = 0, b = list.length;
      while (a < b) { const m = (a + b) >> 1; if (line.compareDocumentPosition(list[m].startContainer) & Node.DOCUMENT_POSITION_PRECEDING) a = m + 1; else b = m; }
      return a;
    };
    CSS.highlights.set(name, new Highlight(...(first && page.height ? list.slice(from(first), last ? from(last) : list.length) : [])));
  }
}
function nearSoon() {
  if (near.queued || !near.lists.size) return;
  near.queued = true;
  requestAnimationFrame(() => { near.queued = false; nearShow(); });
}
el.page.addEventListener("scroll", () => { if (near.lists.size && Math.abs(el.page.scrollTop - near.top) > el.page.clientHeight / 2) nearSoon(); }, { passive: true });
if (typeof ResizeObserver === "function") { const ro = new ResizeObserver(nearSoon); ro.observe(el.page); ro.observe(el.editor); }
/** Texte de l'éditeur ligne par ligne (une ligne, un élément de liste ou une cellule à la fois). */
function textLines() {
  const lines = [];
  let cur = null, key = null;
  const walker = document.createTreeWalker(el.editor, NodeFilter.SHOW_TEXT, {
    acceptNode: (t) => (t.parentElement.closest('[data-lock="1"]') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const k = t.parentElement.closest("li, td, th") || blockOf(t);
    let br = false;
    if (cur && k === key) {
      // un <br> entre deux morceaux d'une même ligne = nouvelle ligne
      for (let p = t.previousSibling || t.parentElement; p && p !== k; p = p.previousSibling || p.parentElement) {
        if (p.nodeName === "BR") { br = true; break; }
        if (p.nodeType === Node.TEXT_NODE || p.previousSibling) break;
      }
    }
    if (!cur || k !== key || br) { cur = { text: "", parts: [] }; lines.push(cur); key = k; }
    cur.parts.push({ node: t, start: cur.text.length });
    cur.text += t.data;
  }
  return lines;
}
function rangeIn(line, s, e) {
  const at = (pos, end) => {
    let p = line.parts[0];
    for (const q of line.parts) { if (q.start < pos || (!end && q.start === pos)) p = q; else break; }
    if (end && pos - p.start === 0 && p !== line.parts[0]) p = line.parts[line.parts.indexOf(p) - 1];
    return [p.node, Math.min(pos - p.start, p.node.data.length)];
  };
  const r = document.createRange();
  r.setStart(...at(s, false));
  r.setEnd(...at(e, true));
  return r;
}
function computeMatches(keepNear) {
  clearTimeout(find.timer);
  const q = fq.value;
  const prev = find.matches[find.idx];
  find.matches = [];
  if (q) {
    const needle = find.caseOn ? q : q.toLowerCase();
    for (const line of textLines()) {
      const hay = find.caseOn ? line.text : line.text.toLowerCase();
      if (hay.length !== line.text.length) continue; // minuscules d'une autre longueur (rare) : ligne ignorée
      for (let i = hay.indexOf(needle); i >= 0 && find.matches.length < 5000; i = hay.indexOf(needle, i + needle.length)) {
        find.matches.push(rangeIn(line, i, i + needle.length));
      }
    }
  }
  // garde le résultat courant, sinon le premier après le curseur
  let idx = -1;
  if (find.matches.length) {
    const ref = prev || (keepNear && getSelection().rangeCount && el.editor.contains(getSelection().anchorNode) ? getSelection().getRangeAt(0) : null);
    idx = 0;
    if (ref) {
      const j = find.matches.findIndex((r) => r.compareBoundaryPoints(Range.START_TO_START, ref) >= 0);
      idx = j >= 0 ? j : 0;
    }
  }
  find.idx = idx;
  showMatches(false);
}
function showMatches(scroll) {
  const n = find.matches.length;
  fCount.textContent = !fq.value ? "" : n ? `${find.idx + 1} sur ${n}${n >= 5000 ? "+" : ""}` : "Aucun résultat";
  fCount.classList.toggle("none", !!fq.value && !n);
  findBar.querySelectorAll('[data-f="one"], [data-f="all"]').forEach((b) => (b.disabled = !n));
  if (hasHighlights) {
    nearHighlight("np-find", find.matches);
    const cur = find.matches[find.idx];
    if (cur) CSS.highlights.set("np-find-cur", new Highlight(cur)); else CSS.highlights.delete("np-find-cur");
  }
  if (scroll) scrollToMatch();
}
function scrollToMatch() {
  const r = find.matches[find.idx];
  if (!r) return;
  const box = r.getBoundingClientRect(), page = el.page.getBoundingClientRect();
  if (box.top < page.top + 70 || box.bottom > page.bottom - 40) {
    el.page.scrollTo({ top: el.page.scrollTop + box.top - page.top - page.height / 3, behavior: "smooth" });
  }
  if (!hasHighlights) { const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
}
function stepFind(dir) {
  if (!find.matches.length) return;
  find.idx = (find.idx + dir + find.matches.length) % find.matches.length;
  showMatches(true);
}
/** Remplace via execCommand : Ctrl+Z annule comme une frappe normale. */
function replaceRange(r, text) {
  el.editor.focus({ preventScroll: true });
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
  if (text) document.execCommand("insertText", false, text);
  else document.execCommand("delete");
}
function replaceOne() {
  const r = find.matches[find.idx];
  if (!r) return;
  const keep = find.idx;
  replaceRange(r, fr.value);
  find.matches = [];
  computeMatches(false);
  if (find.matches.length) { find.idx = Math.min(keep, find.matches.length - 1); showMatches(true); }
  fr.focus();
}
function replaceAll() {
  const list = find.matches.slice();
  if (!list.length) return;
  const scroll = el.page.scrollTop;
  for (let i = list.length - 1; i >= 0; i--) replaceRange(list[i], fr.value);
  el.page.scrollTop = scroll;
  find.matches = [];
  find.idx = -1;
  computeMatches(false);
  fr.focus();
  toast(`${list.length} remplacement${list.length > 1 ? "s" : ""}`, "ok");
}
fq.addEventListener("input", () => { find.matches = []; find.idx = -1; computeMatches(true); scrollToMatch(); });
findBar.addEventListener("mousedown", (e) => { if (e.target.closest(".f-btn")) e.preventDefault(); });
findBar.addEventListener("click", (e) => {
  const b = e.target.closest("[data-f]");
  if (!b) return;
  const f = b.dataset.f;
  if (f === "case") {
    find.caseOn = !find.caseOn;
    b.classList.toggle("on", find.caseOn);
    b.setAttribute("aria-pressed", String(find.caseOn));
    find.matches = []; computeMatches(true);
  } else if (f === "prev") stepFind(-1);
  else if (f === "next") stepFind(1);
  else if (f === "rep") {
    const row = findBar.querySelector(".f-reprow");
    row.hidden = !row.hidden;
    b.classList.toggle("on", !row.hidden);
    if (!row.hidden) fr.focus();
  } else if (f === "one") replaceOne();
  else if (f === "all") replaceAll();
  else if (f === "close") closeFind();
});
findBar.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeFind(); }
  else if (e.key === "Enter" && e.target === fq) { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
  else if (e.key === "Enter" && e.target === fr) { e.preventDefault(); if (e.ctrlKey || e.altKey) replaceAll(); else replaceOne(); }
});
// le texte change : les résultats suivent
el.editor.addEventListener("input", () => {
  if (findBar.hidden) return;
  clearTimeout(find.timer);
  find.timer = setTimeout(() => computeMatches(false), 250);
});

/* ================== Zoom de la note ================== */
const ZOOMS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
function applyZoom() {
  const z = Math.max(50, Math.min(200, +state.settings.zoom || 100));
  document.documentElement.style.setProperty("--note-zoom", String(z / 100));
  $("nsZoom").textContent = `${z} %`;
  $("nsZoomOut").disabled = z <= ZOOMS[0];
  $("nsZoomIn").disabled = z >= ZOOMS[ZOOMS.length - 1];
}
function setZoom(z, quiet) {
  if (!isRich(active()) || !editorOpen()) return;
  z = Math.max(50, Math.min(200, Math.round(z)));
  if (z === (+state.settings.zoom || 100)) return;
  state.settings.zoom = z;
  applyZoom();
  changeSetting("zoom", z);
  updateTableBar();
  if (!quiet) zoomHint();
}
function zoomStep(dir) {
  const z = +state.settings.zoom || 100;
  const next = dir > 0 ? ZOOMS.find((v) => v > z) : [...ZOOMS].reverse().find((v) => v < z);
  if (next) setZoom(next);
}
let zoomHintEl = null, zoomHintTimer = null;
function zoomHint() {
  if (!zoomHintEl) {
    zoomHintEl = document.createElement("div");
    zoomHintEl.className = "zoom-hint";
    document.querySelector(".main").appendChild(zoomHintEl);
  }
  zoomHintEl.textContent = `Zoom ${state.settings.zoom} %`;
  zoomHintEl.classList.add("show");
  clearTimeout(zoomHintTimer);
  zoomHintTimer = setTimeout(() => zoomHintEl.classList.remove("show"), 900);
}
$("nsZoomOut").addEventListener("click", () => zoomStep(-1));
$("nsZoomIn").addEventListener("click", () => zoomStep(1));
$("nsZoom").addEventListener("click", () => setZoom(100));
let wheelAcc = 0;
el.page.addEventListener("wheel", (e) => {
  if (!e.ctrlKey || !isRich(active())) return;
  e.preventDefault();
  wheelAcc += e.deltaY;
  if (Math.abs(wheelAcc) >= 50) { zoomStep(wheelAcc < 0 ? 1 : -1); wheelAcc = 0; }
}, { passive: false });

/* ================== Compteur (bas de la note) ================== */
let statusTimer = null, statusSelTimer = null;
function statusText(text) {
  const t = text.replace(/​/g, "");
  const w = t.trim() ? t.trim().split(/\s+/).length : 0;
  const c = [...t.replace(/\n/g, "")].length;
  return { w, c };
}
const plural = (n, word) => `${n.toLocaleString("fr-FR")} ${word}${n > 1 ? "s" : ""}`;
function renderStatus() {
  const n = active();
  const show = isRich(n) && editorOpen();
  $("noteStatus").hidden = !show;
  if (!show) return;
  const { w, c } = statusText(textLines().map((l) => l.text).join("\n"));
  $("nsCount").textContent = `${plural(w, "mot")} · ${plural(c, "caractère")}`;
  renderSelStatus();
}
function renderSelStatus() {
  const sel = getSelection();
  const box = $("nsSel");
  if (!sel.rangeCount || sel.isCollapsed || !el.editor.contains(sel.anchorNode) || $("noteStatus").hidden) { box.textContent = ""; return; }
  const { w, c } = statusText(sel.toString());
  box.textContent = c ? `Sélection : ${plural(w, "mot")}, ${plural(c, "caractère")}` : "";
}
el.editor.addEventListener("input", () => { clearTimeout(statusTimer); statusTimer = setTimeout(renderStatus, 300); });
document.addEventListener("selectionchange", () => { clearTimeout(statusSelTimer); statusSelTimer = setTimeout(renderSelStatus, 120); });

/** Appelé par renderNote (main.js) chaque fois qu'une note s'affiche. */
function noteOpened(n) {
  renderStatus();
  if (!findBar.hidden) {
    if (isRich(n)) { find.matches = []; find.idx = -1; computeMatches(false); } else closeFind(false);
  }
  syncAria(el.btnSave);
}
/** Appelé par showEditor (main.js). */
function noteShown(show) {
  if (!show) {
    $("noteStatus").hidden = true;
    closeFind(false);
    renderEmptyState();
  }
}
function renderEmptyState() {
  const any = state.notes.some((n) => !inAnyProject(n));
  $("emptyTitle").textContent = any ? "Aucune note ouverte" : "Aucune note pour l'instant";
  $("emptyText").textContent = any
    ? "Choisis une note dans la liste, ou crée-en une nouvelle."
    : state.trash.length ? "Crée une note, ouvre un fichier texte… ou restaure une note depuis la corbeille." : "Crée ta première note ou ouvre un fichier texte.";
}

/* ================== Entrée à la fin d'un titre ================== */
const TITLE_PX = [32, 26, 22, 18];
/** Comme dans Word : après un titre, la ligne suivante est du texte normal. */
function headingEnter(block) {
  if (block.nodeType !== Node.ELEMENT_NODE || block.tagName !== "DIV" || block.dataset.src || !caretAtEnd(block)) return false;
  const text = block.textContent.replace(/​/g, "");
  if (!text.trim()) return false;
  const b = domToBlocks(wrap(block))[0];
  if (!b || !b.runs.length || !b.runs.every((r) => r.b && TITLE_PX.includes(r.size))) return false;
  const line = emptyLine();
  block.after(line);
  placeCaret(line);
  checkEmpty();
  markDirty();
  return true;
}
function wrap(block) { const d = document.createElement("div"); d.appendChild(block.cloneNode(true)); return d; }

/* ================== Copier / coller avec la mise en forme ================== */
const MARK = "data-notes-blocks";
let plainPaste = false;
/** Copie de la note : HTML propre (sans les couleurs du thème) + les blocs pour un collage exact dans Notes. */
function selectionBlocks() {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!el.editor.contains(range.commonAncestorContainer)) return null;
  let frag = range.cloneContents();
  // remet autour du morceau copié ses parents (gras, lien, liste…), sans sortir d'une cellule
  for (let n = elOf(range.commonAncestorContainer); n && n !== el.editor; n = n.parentElement) {
    if (n.tagName === "TD" || n.tagName === "TH") break;
    const c = n.cloneNode(false);
    c.removeAttribute("contenteditable");
    c.appendChild(frag);
    frag = c;
  }
  const box = document.createElement("div");
  box.appendChild(frag);
  return domToBlocks(box);
}
function blocksHtml(blocks) {
  const box = document.createElement("div");
  box.appendChild(blocksToDom(blocks));
  box.querySelectorAll("[contenteditable]").forEach((x) => x.removeAttribute("contenteditable"));
  box.querySelectorAll("[data-lock]").forEach((x) => x.removeAttribute("data-lock"));
  return box.innerHTML.replace(/​/g, "");
}
function onCopy(e, cut) {
  if (plainMode() || !isRich(active())) return;
  const blocks = selectionBlocks();
  if (!blocks || !blocks.length) return;
  e.preventDefault();
  const text = getSelection().toString().replace(/​/g, "").replace(/\r?\n/g, "\r\n");
  const json = esc(JSON.stringify({ v: 1, blocks }));
  e.clipboardData.setData("text/plain", text);
  e.clipboardData.setData("text/html", `<div ${MARK}="${json}">${blocksHtml(blocks)}</div>`);
  if (cut && el.editor.isContentEditable) document.execCommand("delete");
}
el.editor.addEventListener("copy", (e) => onCopy(e, false));
el.editor.addEventListener("cut", (e) => onCopy(e, true));
el.editor.addEventListener("keydown", (e) => {
  plainPaste = (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "v";
}, true);

const SAFE_LINK = /^(https?:|mailto:|wiki:)/i;
/** HTML venant d'ailleurs (Word, page web…) : on garde gras, italique, souligné, liens, titres, listes. */
function externalBlocks(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const body = doc.body;
  if (!body) return null;
  body.querySelectorAll("style, script, meta, link, title, img, svg, video, audio, iframe, object, noscript, template, button, input, select, textarea, canvas").forEach((x) => x.remove());
  // listes de Word : <p style="mso-list:l0 level1"> avec une puce « · » ou « 1. » à ignorer
  body.querySelectorAll("[style*='mso-list']").forEach((p) => {
    const st = p.getAttribute("style") || "";
    if (/mso-list:\s*ignore/i.test(st)) return;
    if (!/mso-list:\s*l\d/i.test(st) || !/^(P|DIV|H[1-6])$/.test(p.tagName)) return;
    const marker = [...p.querySelectorAll("[style*='mso-list']")].filter((s) => /mso-list:\s*ignore/i.test(s.getAttribute("style") || ""));
    const ordered = marker.some((s) => /^\s*[\da-zA-Z]{1,3}[.)]/.test(s.textContent));
    marker.forEach((s) => s.remove());
    p.dataset.wordList = ordered ? "ol" : "ul";
  });
  body.querySelectorAll("[style*='mso-list']").forEach((s) => { if (/mso-list:\s*ignore/i.test(s.getAttribute("style") || "")) s.remove(); });
  // paragraphes de liste de Word consécutifs -> une vraie liste
  for (const p of [...body.querySelectorAll("[data-word-list]")]) {
    if (!p.isConnected) continue;
    const kind = p.dataset.wordList;
    const list = doc.createElement(kind);
    p.before(list);
    let cur = p;
    while (cur && cur.dataset && cur.dataset.wordList === kind) {
      const next = cur.nextElementSibling;
      const li = doc.createElement("li");
      li.append(...cur.childNodes);
      list.appendChild(li);
      cur.remove();
      cur = next;
    }
  }
  // titres -> tailles de titre de Notes ; code -> Consolas
  const HX = { H1: 32, H2: 26, H3: 22, H4: 18, H5: 18, H6: 18 };
  body.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((h) => {
    const d = doc.createElement("div");
    const s = doc.createElement("span");
    s.style.fontSize = HX[h.tagName] + "px";
    s.style.fontWeight = "bold";
    s.append(...h.childNodes);
    d.appendChild(s);
    if (h.style.textAlign) d.style.textAlign = h.style.textAlign;
    h.replaceWith(d);
  });
  body.querySelectorAll("code, kbd, samp, tt").forEach((c) => { c.style.fontFamily = "Consolas"; });
  // espaces du code source HTML : comme dans un navigateur
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const texts = [];
  for (let t = walker.nextNode(); t; t = walker.nextNode()) texts.push(t);
  for (const t of texts) {
    if (t.parentElement.closest("pre")) continue;
    t.data = t.data.replace(/[\r\n\t ]+/g, " ");
    if (t.data === " ") {
      const near = (x) => !x || (x.nodeType === Node.ELEMENT_NODE && (BLOCK_TAGS.has(x.tagName) || /^(UL|OL|TABLE|TR|TBODY|THEAD|BR|HR)$/.test(x.tagName)));
      if (near(t.previousSibling) || near(t.nextSibling)) t.remove();
    }
  }
  body.querySelectorAll("pre").forEach((p) => { p.style.fontFamily = "Consolas"; });
  body.querySelectorAll("hr").forEach((h) => h.replaceWith(doc.createElement("div")));
  const blocks = domToBlocks(body);
  for (const b of blocks) {
    const clean = (runs) => {
      for (const r of runs) {
        delete r.color;
        if (r.font && r.font !== "Consolas" && !/^(courier|consolas|monaco|menlo|cascadia|monospace)/i.test(r.font)) delete r.font;
        else if (r.font) r.font = "Consolas";
        if (r.size && !(r.b && TITLE_PX.includes(r.size))) delete r.size;
        if (r.link && !SAFE_LINK.test(r.link)) delete r.link;
      }
      // espaces au bord des lignes
      if (runs.length) { runs[0].text = runs[0].text.replace(/^ +/, ""); runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/ +$/, ""); }
      return runs.filter((r) => r.text);
    };
    b.runs = clean(b.runs || []);
    if (b.rows) b.rows = b.rows.map((row) => row.map(clean));
    delete b.src;
    delete b.lock;
  }
  // pas de lignes vides en double, ni au début et à la fin
  const out = [];
  for (const b of blocks) {
    const empty = b.kind !== "table" && !b.runs.length;
    if (empty && (!out.length || (out[out.length - 1].kind !== "table" && !out[out.length - 1].runs.length))) continue;
    out.push(b);
  }
  while (out.length && out[out.length - 1].kind !== "table" && !out[out.length - 1].runs.length) out.pop();
  return out;
}
/** Ce que le Markdown ne sait pas écrire est retiré. */
function fitBlocks(blocks, md = isMdNote(active())) {
  for (const b of blocks) {
    if (!(b.src || "").startsWith("md:") || !md) { delete b.src; delete b.lock; }
    if (md) b.align = "left";
    const fix = (runs) => runs.forEach((r) => {
      if (r.link && !SAFE_LINK.test(r.link)) delete r.link; // une page web peut imiter une copie de Notes
      if (!md) return;
      delete r.color; r.u = false;
      if (r.size && !(r.b && TITLE_PX.includes(r.size))) delete r.size;
      if (r.font && r.font !== "Consolas") delete r.font;
    });
    fix(b.runs || []);
    if (b.rows) b.rows.forEach((row) => row.forEach(fix));
  }
  return blocks;
}
/** Insère des blocs là où est le curseur (une seule ligne : dans la ligne en cours). */
/**
 * Écrit plusieurs lignes à la place d'une ligne vide (annulable). Avec le curseur dans la ligne vide, le navigateur
 * les mettrait à l'intérieur de cette ligne : schémas pas dessinés, cases à cocher sans effet. On part donc de la fin
 * de la ligne d'avant ; s'il n'y en a pas (tableau, image, haut de la note), du début de la ligne, qui reste dessous.
 */
function insertOnEmptyLine(top, html) {
  const prev = top.previousElementSibling, sel = getSelection();
  if (prev && typeof rdClose === "function") rdClose(prev);
  el.editor.focus({ preventScroll: true });
  if (prev && prev.tagName === "DIV" && !prev.dataset.src && !prev.className && prev.contentEditable !== "false") {
    if (!prev.textContent) prev.replaceChildren("\u200b");
    const r = document.createRange();
    r.selectNodeContents(prev);
    r.collapse(false);
    r.setEnd(top, 0);
    sel.removeAllRanges();
    sel.addRange(r);
    document.execCommand("insertHTML", false, `<div>&#8203;</div>${html}`);
    return;
  }
  top.replaceChildren("\u200b");
  placeCaret(top);
  document.execCommand("insertHTML", false, `${html}<div><br></div>`);
  const extra = top.previousElementSibling;
  if (extra && extra.tagName === "DIV" && !extra.textContent && extra.previousElementSibling) {
    placeCaret(extra.previousElementSibling, true);
    extra.remove();
  }
}
/** Ligne vide ordinaire où se trouve le curseur (sinon null). */
function caretEmptyLine() {
  const sel = getSelection();
  const top = sel.rangeCount && sel.isCollapsed && inEditor(sel.anchorNode) ? blockOf(sel.anchorNode) : null;
  return top && top.tagName === "DIV" && !top.dataset.src && !top.className && !top.textContent.replace(/\u200b/g, "").trim() && !top.querySelector("img, table") ? top : null;
}
function insertBlocks(blocks) {
  if (!blocks.length) return;
  const one = blocks.length === 1 && blocks[0].kind === "p" && blocks[0].align === "left" && !blocks[0].src;
  let html;
  if (one) {
    const box = document.createElement("div");
    appendRuns(box, blocks[0].runs);
    html = box.innerHTML;
  } else html = blocksHtml(blocks);
  if (!html) return;
  const line = one ? null : caretEmptyLine();
  if (line) insertOnEmptyLine(line, html); else document.execCommand("insertHTML", false, html);
  checkEmpty();
  markDirty();
  updateTableBarSoon();
}
/** Collage depuis main.js : true si on s'en est occupé (sinon collage en texte brut). */
function richPaste(cd) {
  const plain = plainPaste;
  plainPaste = false;
  if (plain || currentCell()) return false;
  const html = cd.getData("text/html");
  if (!html) return false;
  let blocks = null;
  const m = html.match(new RegExp(`${MARK}="([^"]*)"`));
  if (m) {
    try {
      const t = document.createElement("textarea");
      t.innerHTML = m[1];
      blocks = JSON.parse(t.value).blocks;
    } catch { blocks = null; }
  }
  if (!blocks) {
    blocks = externalBlocks(html);
    // rien de plus que du texte : le collage en texte brut fait aussi bien
    const styled = blocks && blocks.some((b) => b.kind !== "p" || b.align !== "left" || (b.runs || []).some((r) => r.b || r.i || r.u || r.size || r.font || r.link));
    if (!styled) return false;
  }
  if (!Array.isArray(blocks) || !blocks.length) return false;
  insertBlocks(fitBlocks(blocks));
  return true;
}

/* ================== Impression et export ================== */
const PAGE_CSS = `body{font:16px/1.65 "Segoe UI",system-ui,sans-serif;color:#1f1d19;background:#fff;max-width:760px;margin:40px auto;padding:0 24px}
h1.titre{font-size:30px;margin:0 0 24px;line-height:1.25}
.note>div{min-height:1.65em;white-space:pre-wrap;word-break:break-word}
ul,ol{margin:.2em 0;padding-left:1.6em}
table{border-collapse:collapse;margin:.5em 0}td,th{border:1px solid #c9c4b8;padding:5px 10px;text-align:left;vertical-align:top}th{background:#f3f0e9}
a{color:#2f5fd0}
[data-src^="md:code"]{font-family:Consolas,monospace;font-size:14px;background:#f5f3ee;padding:0 10px}
[data-src="md:quote"]{border-left:3px solid #d9d4c8;padding-left:12px;color:#55524b}
.md-hr,[data-src="md:hr"]{border-top:1px solid #d9d4c8;min-height:0;margin:12px 0}`;
function noteBodyHtml(n) {
  if (isPlainNote(n)) return `<pre style="font:13px/1.5 Consolas,monospace;white-space:pre-wrap">${esc(blocksText(n.blocks))}</pre>`;
  const box = document.createElement("div");
  box.innerHTML = blocksHtml(n.blocks || []);
  // liens vers d'autres notes : simple texte souligné
  box.querySelectorAll('a[href^="wiki:"]').forEach((a) => {
    const s = document.createElement("u");
    s.append(...a.childNodes);
    a.replaceWith(s);
  });
  box.querySelectorAll("[data-src]").forEach((x) => { if (!x.dataset.src.startsWith("md:")) x.removeAttribute("data-src"); });
  // images et tâches (images.js, taches.js)
  if (typeof exportImages === "function") exportImages(box, n);
  if (typeof exportTasks === "function") exportTasks(box);
  return box.innerHTML;
}
function noteHtml(n) {
  const title = n.title.trim() || "Sans titre";
  return `<!DOCTYPE html>\n<html lang="fr">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="generator" content="Notes (Neoofix)">\n<title>${esc(title)}</title>\n<style>${PAGE_CSS}</style>\n</head>\n<body>\n<h1 class="titre">${esc(title)}</h1>\n<div class="note">${noteBodyHtml(n)}</div>\n</body>\n</html>\n`;
}
async function noteById(id) {
  await flush();
  if (id === state.activeId) return active();
  try { return await invoke("get_note", { id }); } catch (e) { toast(String(e), "error"); return null; }
}
const printRoot = document.createElement("div");
printRoot.id = "printRoot";
printRoot.setAttribute("aria-hidden", "true");
document.body.appendChild(printRoot);
/** Ctrl+P : impression soignée (en-tête, numéros de page, sommaire) avec les réglages de la fenêtre « Exporter » (export.js). */
async function printNote(id = state.activeId) {
  if (!id) return;
  const n = await noteById(id);
  if (!n) return;
  closeMenu();
  if (typeof loadNoteImages === "function") await loadNoteImages(n);
  if (typeof prepareRendus === "function") await prepareRendus([n]);
  printNotePretty(n);
}
/** Fenêtre « Exporter » : formats, PDF soigné avec aperçu, copier pour Discord / en Markdown / en HTML (export.js). */
function exportNote(id = state.activeId) {
  return openExport(id);
}

/* ================== Aide des raccourcis (F1) ================== */
function showShortcuts() {
  closeMenu();
  if (document.querySelector(".shortcuts-dialog")) return;
  modal({
    className: "shortcuts-dialog",
    html: `<h3>Raccourcis clavier</h3><div class="keys">${shortcutRows().map(([k, d]) => `<div class="key-row"><kbd>${esc(k)}</kbd><span>${esc(d)}</span></div>`).join("")}</div>`,
    // « Fermer » en premier : Échap et un clic à côté donnent la première action
    actions: [{ label: "Fermer", kind: "primary", value: false, primary: true }, { label: "Visite rapide", value: "tour" }, { label: "Tutoriel interactif", value: "tuto" }, { label: "Signaler un bug", value: "bug" },
      ...(typeof openShortcutEditor === "function" ? [{ label: "Personnaliser…", value: "perso" }] : [])],
  }).then((r) => {
    if (r && r.value === "tour") startTour();
    else if (r && r.value === "tuto") startTutorial();
    else if (r && r.value === "bug") openBugReport();
    else if (r && r.value === "perso") openShortcutEditor();
  });
}

/* ================== Fichier modifié ailleurs ================== */
let checking = false;
async function checkActiveFile() {
  const n = active();
  if (!n || !n.path || state.dirty || checking || !editorOpen()) return;
  checking = true;
  try {
    await state.queue;
    const fresh = await invoke("check_note", { id: n.id });
    if (fresh && state.activeId === n.id && !state.dirty) {
      const top = el.page.scrollTop;
      upsert(fresh);
      renderNote(fresh, false);
      el.page.scrollTop = top;
      updateCard(n.id);
      if (n.offline || offlineNotes.has(n.id)) { offlineNotes.add(n.id); offlineToast(n.id, !!fresh.offline); }
      else toast(`« ${fileName(n.path)} » a été modifié dans un autre programme : la note est à jour.`, "info");
    }
  } catch { /* fichier introuvable : flush() le signalera */ } finally { checking = false; }
}
window.addEventListener("focus", () => setTimeout(checkActiveFile, 150));

/* ================== Accessibilité : nom des boutons-icônes ================== */
function syncAria(b) {
  if (!b || !b.dataset || !b.dataset.tip) return;
  const tip = b.dataset.tip.split("\n")[0], label = typeof persoKeyText === "function" ? persoKeyText(tip) : tip;
  if (b.getAttribute("aria-label") !== label) b.setAttribute("aria-label", label);
}
new MutationObserver((list) => { for (const m of list) syncAria(m.target); })
  .observe(document.body, { attributes: true, attributeFilter: ["data-tip"], subtree: true });

/* ================== Raccourcis ================== */
document.addEventListener("keydown", (e) => {
  if (e.key === "F1") { e.preventDefault(); showShortcuts(); return; }
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  if (document.querySelector(".backdrop")) return; // une fenêtre est ouverte
  const k = e.key.toLowerCase();
  const rich = isRich(active()) && editorOpen();
  if ((k === "f" || k === "h") && !e.shiftKey && rich) { e.preventDefault(); openFind(k === "h"); }
  else if (k === "p" && !e.shiftKey) { e.preventDefault(); if (editorOpen()) printNote(); }
  else if ((k === "=" || k === "+" || e.code === "NumpadAdd") && rich) { e.preventDefault(); zoomStep(1); }
  else if ((k === "-" || e.code === "NumpadSubtract") && rich) { e.preventDefault(); zoomStep(-1); }
  else if ((k === "0" || e.code === "Numpad0") && rich) { e.preventDefault(); setZoom(100); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });

/* ================== Boutons ================== */
$("btnSort").addEventListener("click", sortMenu);
$("btnTrash").addEventListener("click", openTrash);
$("btnMore").addEventListener("click", () => {
  const n = active();
  if (!n) return;
  if (menuEl && menuAnchor === $("btnMore")) { closeMenu(); return; }
  openMenu(noteActions(n, false), $("btnMore"));
});

/** Démarrage (appelé par start() dans main.js, après le chargement des notes). */
function notesPlusStart(boot) {
  state.trash = boot.trash || [];
  updateTrashCount();
  renderSortBtn();
  applyZoom();
  document.querySelectorAll("[data-tip]").forEach(syncAria);
  if (boot.recovered) {
    toast("Le fichier des notes était abîmé : tes notes ont été récupérées depuis la copie de secours.", "info");
  }
}
