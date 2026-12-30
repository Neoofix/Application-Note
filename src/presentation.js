"use strict";
/* ================== Mode présentation ==================
   La note devient des diapositives en plein écran : Ctrl+F5, menu « … », palette. Elle n'est jamais modifiée.
   - Découpage (`presBuild`) : un titre 1 ou 2, ou « --- », commence une diapositive ; ce qui ne tient pas
     passe sur la suivante (`presCompose` mesure chaque morceau dans une page de 1600 × 900, jamais de texte
     réduit). Le même calcul sert à l'écran, à la vue de l'orateur et au PDF (`presPdf`, #printRoot).
   - Le corps vient de `exportBody` (export.js) : images, tableaux, tâches, code, schémas, formules.
   - Notes d'orateur : les commentaires %%…%% (`presNotes`), seulement dans la vue de l'orateur, une
     deuxième fenêtre (zone « pres » de fenetres.js). `zone_swap` échange les deux écrans.
   - Clavier : `presKey`, avant tous les autres raccourcis (`persoKeydown`). Réglages : `notes.presentation`.
   - Note verrouillée qui se referme : la présentation s'arrête et ses diapositives sont effacées. */

const PS_W = 1600, PS_H = 900, PS_MAX = 400, PS_KEY = "notes.presentation";
Object.assign(ICONS, {
  slides: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8"/><path d="m10.5 7.5 4 2.5-4 2.5z"/>',
  gridView: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  steps: '<path d="M4 6h16M4 12h10"/><path d="M4 18h4" opacity=".5"/><path d="m16 15 3 3 3-3"/>',
  screens: '<rect x="2" y="4" width="11" height="8" rx="1.5"/><rect x="11" y="12" width="11" height="8" rx="1.5"/><path d="M17 5h3v3M7 19H4v-3"/>',
  blackScreen: '<rect x="3" y="4" width="18" height="13" rx="2" fill="currentColor"/><path d="M8 21h8"/>',
});
const presPrefs = (() => { try { return { steps: false, timer: false, dark: null, ...layObj(JSON.parse(localStorage.getItem(PS_KEY) || "{}")) }; } catch { return { steps: false, timer: false, dark: null }; } })();
function presSet(k, v) { presPrefs[k] = v; localStorage.setItem(PS_KEY, JSON.stringify(presPrefs)); }
const presDark = () => (typeof presPrefs.dark === "boolean" ? presPrefs.dark : document.documentElement.classList.contains("dark"));
const pres = { on: false, token: 0, id: null, slides: [], i: 0, step: 0, typed: "", over: false, root: null, speaker: null };

/* ================== 1. Notes d'orateur ================== */
/** Passages %%…%% d'une ligne (pas dans le code en ligne) : [début, fin, texte]. */
function presMarks(runs) {
  const t = (runs || []).map((r) => (/consolas/i.test(r.font || "") ? "\u0000".repeat(r.text.length) : r.text)).join(""), out = [];
  for (const m of t.matchAll(/ ?(?<!\\)%%([^]*?)%%/g)) out.push([m.index, m.index + m[0].length, m[1]]);
  return out;
}
/** Retire ces passages. */
function presCut(runs, marks) {
  let at = 0;
  return runs.map((r) => {
    const a = at;
    at += r.text.length;
    let text = "", p = 0;
    for (const [s, e] of marks) { if (e <= a || s >= at) continue; text += r.text.slice(p, Math.max(p, s - a)); p = Math.min(r.text.length, e - a); }
    return { ...r, text: text + r.text.slice(p) };
  }).filter((r) => r.text);
}
const PS_TAG = /\uE010(\d+)\uE011/g;
/** Sépare ce qu'on montre des notes d'orateur, remplacées par un repère (`PS_TAG`) à leur place. */
function presNotes(blocks) {
  const out = [], notes = [];
  /** Repère au bout de la ligne `b`, sinon sur sa propre ligne. */
  const note = (t, b) => {
    t = t.replace(/\u200b/g, "").trim();
    if (!t) return;
    const run = { text: `\uE010${notes.length}\uE011`, b: false, i: false, u: false };
    notes.push(t);
    if (b) out[out.length - 1] = { ...b, runs: [...b.runs, run] }; else out.push({ kind: "p", align: "left", runs: [run] });
  };
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i], src = b.src || "";
    if (src === "md:front") continue;
    if (b.kind === "table") {
      const found = [];
      out.push({ ...b, rows: (b.rows || []).map((row) => row.map((c) => { const m = presMarks(c); m.forEach((x) => found.push(x[2])); return m.length ? presCut(c, m) : c; })) });
      note(found.join("\n"));
      continue;
    }
    if (b.kind === "img" || src.startsWith("md:code") || b.lock) { out.push(b); continue; }
    const marks = presMarks(b.runs), said = marks.map((x) => x[2]);
    let runs = marks.length ? presCut(b.runs, marks) : b.runs || [], rest = runsText(runs);
    if (/^\s*%%/.test(rest)) {
      // commentaire sur plusieurs lignes ; jamais fermé : seulement cette ligne
      said.push(rest.replace(/^\s*%%/, ""));
      let k = i + 1, end = -1;
      while (k < blocks.length && end < 0 && blocks[k].kind !== "table" && !(blocks[k].src || "").startsWith("md:code")) { end = runsText(blocks[k].runs).indexOf("%%"); if (end < 0) k++; }
      runs = []; rest = "";
      if (end >= 0) {
        for (let j = i + 1; j < k; j++) said.push(runsText(blocks[j].runs));
        said.push(runsText(blocks[k].runs).slice(0, end));
        const after = presCut(blocks[k].runs, [[0, end + 2]]);
        if (runsText(after).trim()) { runs = after; rest = runsText(after); }
        i = k;
      }
    }
    const kept = !!rest.trim() || !said.length;
    if (kept) out.push(said.length ? { ...b, runs } : b);
    note(said.join("\n"), kept ? { ...b, runs } : null);
  }
  return { blocks: out, notes };
}

/* ================== 2. Morceaux à placer ================== */
const presPx = (v) => parseFloat(v) || 0;
/** Couleur du texte illisible sur ce fond (contraste < 3:1) ? */
function presFaint(color, dark) {
  const m = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(color);
  if (!m) return false;
  const l = [m[1], m[2], m[3]].map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }), y = 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  return (dark ? (y + 0.05) / 0.062 : 1.05 / (y + 0.05)) < 3;
}
/** Tailles en pixels de l'éditeur (16 px) → tailles de la diapositive ; couleurs lisibles ; aucun fond. */
function presTidy(box, dark) {
  for (const x of box.querySelectorAll("[style]")) {
    if (x.closest("svg, .katex")) continue;
    const s = x.style;
    if (s.fontSize) { const k = presPx(s.fontSize) / 16; if (x.closest(".ex-h") || !k) s.fontSize = ""; else s.fontSize = Math.max(0.8, Math.min(2.4, k)) + "em"; }
    if (s.color && presFaint(s.color, dark)) s.color = "";
    s.background = s.backgroundColor = "";
  }
  box.querySelectorAll("[id]").forEach((x) => { if (!x.closest("svg")) x.removeAttribute("id"); });
}
/** Image ou schéma : le plus grand possible, sans dépasser `h`. */
function presFit(u, h) {
  const k = Math.min(u.up, 1400 / u.w, h / u.h);
  u.media.style.width = Math.round(u.w * k) + "px";
  u.media.style.height = Math.round(u.h * k) + "px";
}
/** Corps de la note → suite de morceaux : { el, head, li, media, code, table, blank, note, cut }. */
async function presUnits(n, dark, alive) {
  const plain = isPlainNote(n), ext = noteExt(n);
  const src = plain ? blocksText(n.blocks).split("\n").slice(0, 6000).map((t) => ({ kind: "p", align: "left", src: "md:code:" + ext, runs: t ? [{ text: t, b: false, i: false, u: false }] : [] })) : n.blocks || [];
  const { blocks, notes } = plain ? { blocks: src, notes: [] } : presNotes(src);
  if (typeof loadNoteImages === "function") await loadNoteImages(n);
  const note = { ...n, blocks, ext: null, path: null, md: true }, ready = await rdReady({ ...note, md: n.md || isMdNote(n) }, dark, alive, 200);
  if (!alive()) return null;
  const box = document.createElement("div");
  box.innerHTML = rdWith(ready, () => exportBody(note)).html;
  presTidy(box, dark);
  await Promise.all([...box.querySelectorAll("img")].map((img) => Promise.race([img.decode().catch(() => {}), new Promise((ok) => setTimeout(ok, 4000))])));
  const units = [], kids = [...box.children];
  let num = 0;
  const list = (el, tag) => { const last = units.filter((u) => !u.note).at(-1); return last && last.li === tag; };
  const said = []; // notes d'orateur du morceau en cours
  const push = (u) => { units.push(u, ...said.splice(0).map((note) => ({ note }))); };
  const tags = (x) => {
    if (!x.textContent.includes("\uE010")) return;
    const w = document.createTreeWalker(x, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) t.data = t.data.replace(PS_TAG, (_, k) => { said.push(notes[+k]); return ""; });
  };
  for (let i = 0; i < kids.length; i++) {
    const x = kids[i], d = x.getAttribute("data-src") || "";
    if (!/^[UO]L$/.test(x.tagName)) tags(x);
    if (said.length && !x.textContent.trim() && !x.querySelector("img, svg")) { units.push(...said.splice(0).map((note) => ({ note }))); continue; }
    if (x.classList.contains("ex-h")) { push({ el: x, head: +x.tagName[1] - 1 }); continue; }
    if (x.classList.contains("md-hr") || (/^p:.*:s$/.test(d))) { push({ cut: true }); continue; }
    if (x.tagName === "UL" || x.tagName === "OL") {
      if (x.tagName === "OL" && !list(x, "OL")) num = 0;
      for (const li of [...x.children]) {
        if (x.tagName === "OL") li.value = num = li.value > 0 ? li.value : num + 1;
        tags(li); push({ el: li, li: x.tagName });
      }
      continue;
    }
    if (d.startsWith("md:code")) {
      const lines = [x.textContent];
      while (kids[i + 1] && kids[i + 1].getAttribute("data-src") === d) lines.push(kids[++i].textContent);
      push({ code: presColors(lines.join("\n"), d.split(":")[2] || ""), wide: Math.max(...lines.map((l) => l.length)) });
      continue;
    }
    if (x.tagName === "TABLE") {
      const cols = Math.max(0, ...[...x.rows].map((r) => r.cells.length));
      x.removeAttribute("style");
      x.className = cols > 9 ? "ps-tiny" : cols > 5 ? "ps-small" : "";
      push({ el: x, table: true });
      continue;
    }
    const img = x.classList.contains("img") && x.querySelector("img"), svgEl = x.classList.contains("rd-svg") && x.querySelector("svg");
    if (img) {
      if (!img.naturalWidth && !/svg/.test(img.src.slice(0, 40))) { x.className = "ps-missing"; x.textContent = img.alt ? `Image : ${img.alt}` : "Image introuvable"; push({ el: x }); continue; }
      const w = img.naturalWidth || 800, h = img.naturalHeight || 500, want = +img.getAttribute("width") || w;
      img.removeAttribute("width");
      push({ el: x, media: img, w: want, h: (h * want) / w, up: 1.9 });
      continue;
    }
    if (svgEl) { push({ el: x, media: svgEl, w: +svgEl.getAttribute("width") || 600, h: +svgEl.getAttribute("height") || 400, up: 2.3 }); continue; }
    if (/^\[!\w+\][-+]?/.test(x.textContent)) { const t = document.createTreeWalker(x, NodeFilter.SHOW_TEXT).nextNode(); t.data = t.data.replace(/^\[!\w+\][-+]?\s*/, ""); } // rappels d'Obsidian
    push({ el: x, blank: !x.textContent.replace(/\u200b/g, "").trim() && !x.querySelector("img, svg, .katex") });
  }
  return units;
}
/** Lignes de code colorées (code.js). */
function presColors(text, lang) {
  const l = NotesCode.LANGS[lang.toLowerCase()] || NotesCode.byExt(lang);
  return (text.length < 200000 ? NotesCode.highlight(text, l) : esc(text)).split("\n");
}

/* ================== 3. Composition des pages ================== */
/** Où couper : garde les `n` premiers caractères de `el` (ou les retire). Une formule n'est jamais coupée. */
function presKeep(el, n, rest) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let t = w.nextNode(), left = n;
  while (t && left > t.data.length) { left -= t.data.length; t = w.nextNode(); }
  if (!t) return;
  const r = document.createRange(), f = t.parentElement.closest(".rd-f, .rd-d, .katex");
  r.selectNodeContents(el);
  if (f && el.contains(f)) { if (rest) r.setEndBefore(f); else r.setStartBefore(f); } else if (rest) r.setEnd(t, left); else r.setStart(t, left);
  r.deleteContents();
}
/** Paragraphe plus long qu'une page : le début reste, la suite est rendue (coupé après une phrase, sinon après un mot). */
function presSplit(el, fits) {
  const whole = el.cloneNode(true), start = el.cloneNode(true), text = el.textContent;
  let lo = 0, hi = Math.min(text.length, 5000); // une page en contient bien moins
  if (hi < text.length) presKeep(start, hi, false);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    el.replaceChildren(...start.cloneNode(true).childNodes);
    presKeep(el, mid, false);
    if (fits()) lo = mid; else hi = mid - 1;
  }
  const part = text.slice(0, lo), stop = [...part.matchAll(/[.!?…»]\s+/g)].at(-1), word = part.search(/\s\S*$/);
  const at = stop && stop.index > lo * 0.5 ? stop.index + stop[0].length : word > 0 ? word + 1 : lo;
  if (at < 1 || at >= text.length) { el.replaceChildren(...whole.childNodes); return null; }
  const rest = whole.cloneNode(true);
  el.replaceChildren(...start.childNodes);
  presKeep(el, at, false);
  presKeep(rest, at, true);
  return rest;
}
function presSlide(cls = "") {
  const el = document.createElement("section");
  el.className = "ps-slide " + cls;
  el.innerHTML = '<header class="ps-head" hidden></header><div class="ps-body"></div>';
  return { el, head: el.firstChild, body: el.lastChild, notes: [], title: "" };
}
/** Diapositives de la note : [{ el, notes, title, steps }]. Null si on a arrêté entre-temps. */
async function presBuild(n, dark, alive = () => true) {
  const units = await presUnits(n, dark, alive);
  if (!units) return null;
  const stage = document.createElement("div");
  stage.className = `pres ps-measure ${dark ? "dark" : "light"}`;
  stage.style.fontFamily = state.settings.editorFont ? `"${state.settings.editorFont.replace(/["\\]/g, "")}", var(--font)` : "";
  document.body.appendChild(stage);
  try { return await presCompose(n, units, stage, alive); } finally { stage.remove(); }
}
async function presCompose(n, units, stage, alive) {
  const pages = [], title = n.title.trim();
  let cur = null, head = null, loose = [];
  const fits = () => cur.body.scrollHeight <= cur.body.clientHeight + 1;
  const full = () => pages.length >= PS_MAX;
  const open = (cont) => {
    cur = presSlide();
    stage.replaceChildren(cur.el);
    pages.push(cur);
    cur.notes.push(...loose.splice(0));
    if (head) {
      cur.title = head.textContent.trim();
      cur.head.hidden = false;
      const h = head.cloneNode(true);
      if (cur.title.length > 70) h.classList.add("long");
      cur.head.append(h);
      if (cont) cur.head.insertAdjacentHTML("beforeend", "<small>suite</small>");
    }
  };
  const used = () => [...cur.body.children].some((x) => !x.classList.contains("ps-blank"));
  const put = (u, node) => {
    if (!u.li) { cur.body.appendChild(node); return; }
    let l = cur.body.lastElementChild;
    if (!l || l.tagName !== u.li) { l = document.createElement(u.li); cur.body.appendChild(l); }
    l.appendChild(node);
  };
  const drop = (node) => { const p = node.parentElement; node.remove(); if (p !== cur.body && !p.children.length) p.remove(); };
  /** Page suivante ; un petit titre resté seul en bas suit son texte. */
  const next = () => {
    const last = cur.body.lastElementChild, alone = last && last.classList.contains("ex-h") && cur.body.children.length > 1 ? last : null;
    if (alone) alone.remove();
    open(true);
    if (alone) cur.body.append(alone);
  };
  const size = (u) => { if (u.media) presFit(u, cur.body.clientHeight - 24); else { const m = u.el.classList.contains("rd-math") ? u.el : null; if (m && m.scrollWidth > m.clientWidth + 1) m.style.fontSize = Math.max(0.5, m.clientWidth / m.scrollWidth) + "em"; } };
  const place = (u) => {
    let el = u.el;
    put(u, el);
    size(u);
    if (fits()) return;
    if (u.media) {
      // une image se serre un peu pour rester avec son texte
      const room = cur.body.clientHeight - (el.offsetTop - cur.body.offsetTop) - 24;
      if (room >= 380) { presFit(u, room); if (fits()) return; }
    }
    if ([...cur.body.children].some((x) => (x.contains(el) ? x !== el && x.children.length > 1 : !x.classList.contains("ex-h")))) { drop(el); next(); put(u, el); size(u); }
    for (let guard = 0; !fits() && guard < PS_MAX && !full(); guard++) {
      if (u.table) {
        const rest = el.cloneNode(false), top = el.rows[0], first = top && top.cells[0]?.tagName === "TH" ? 1 : 0;
        const body = document.createElement("tbody");
        rest.append(body);
        while (!fits() && el.rows.length > first + 1) body.prepend(el.rows[el.rows.length - 1]);
        if (!body.rows.length) break;
        if (first) body.prepend(top.cloneNode(true));
        el = rest;
      } else {
        const rest = u.media ? null : presSplit(el, fits);
        if (!rest) break;
        if (u.li) rest.classList.add("ps-cont");
        el = rest;
      }
      next();
      put(u, el);
    }
    // un seul morceau trop haut qu'on ne sait pas couper
    for (let k = 0.9; !fits() && k > 0.45; k -= 0.1) el.style.fontSize = k.toFixed(2) + "em";
  };
  const placeCode = (u) => {
    const small = u.wide > 82 ? " ps-small" : "", make = () => { const p = document.createElement("pre"); p.className = "ps-code" + small; cur.body.appendChild(p); return p; };
    let from = 0, pre = make();
    pre.innerHTML = u.code.join("\n") || " ";
    if (fits()) return;
    if (cur.body.children.length > 1) { pre.remove(); next(); pre = make(); pre.innerHTML = u.code.join("\n"); if (fits()) return; }
    while (from < u.code.length && !full()) {
      let lo = 1, hi = Math.min(60, u.code.length - from);
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; pre.innerHTML = u.code.slice(from, from + mid).join("\n"); if (fits()) lo = mid; else hi = mid - 1; }
      // de préférence à une ligne vide
      if (from + lo < u.code.length) for (let k = lo; k > lo * 0.6; k--) if (!u.code[from + k - 1].trim()) { lo = k; break; }
      pre.innerHTML = u.code.slice(from, from + lo).join("\n");
      from += lo;
      if (from < u.code.length) { next(); pre = make(); }
    }
  };

  // première diapositive : le titre, avec les quelques mots écrits avant le premier titre de la note
  const real = units.filter((u) => !u.note && !u.blank), levels = real.filter((u) => u.head).map((u) => u.head), top = Math.max(2, Math.min(...levels, 9));
  const starts = (u) => u.cut || (u.head && u.head <= top);
  if (title) {
    cur = presSlide("ps-title");
    cur.title = title;
    cur.body.innerHTML = "<h1></h1>";
    cur.body.firstChild.textContent = title;
    if (title.length > 60) cur.body.firstChild.classList.add("long");
    pages.push(cur);
    // la note répète son titre : une seule fois
    const at = units.findIndex((u) => !u.note && !u.blank), same = at >= 0 && units[at].head && fold(units[at].el.textContent.trim()) === fold(title) ? units.splice(at, 1)[0] : null;
    const end = units.findIndex(starts), intro = (end < 0 ? units : units.slice(0, end)).filter((u) => !u.blank && !u.note);
    const short = end >= 0 && intro.length < 4 && intro.every((u) => u.el && !u.li && !u.table && !u.media && !u.head) && intro.reduce((t, u) => t + u.el.textContent.length, 0) < 240;
    if (short && intro.length) {
      const sub = document.createElement("div");
      sub.className = "ps-sub";
      sub.append(...intro.map((u) => u.el));
      cur.body.append(sub);
      for (const u of intro) units.splice(units.indexOf(u), 1);
    } else if (same && intro.length) units.splice(at, 0, same);
    while (units.length && (units[0].note || units[0].blank)) { const u = units.shift(); if (u.note) cur.notes.push(u.note); }
  }
  let fresh = true, k = 0; // `fresh` : la prochaine chose à montrer ouvre une diapositive
  for (const u of units) {
    if (++k % 60 === 0) { await new Promise((ok) => setTimeout(ok)); if (!alive()) return null; }
    if (full()) break;
    if (u.note) { if (fresh || !cur) loose.push(u.note); else cur.notes.push(u.note); continue; }
    if (u.cut) { fresh = true; head = null; continue; }
    if (u.head && u.head <= top) { head = u.el; open(false); fresh = false; continue; }
    if (u.blank) {
      if (fresh || !used()) continue;
      const last = cur.body.lastElementChild;
      if (last.classList.contains("ps-blank")) continue;
      u.el.className = "ps-blank";
      cur.body.appendChild(u.el);
      if (!fits()) u.el.remove();
      continue;
    }
    if (fresh) { open(false); fresh = false; }
    if (u.code) placeCode(u); else place(u);
  }
  if (loose.length && pages.length) pages.at(-1).notes.push(...loose);
  if (!pages.length) open(false);
  for (const p of pages) {
    while (p.body.lastElementChild?.classList.contains("ps-blank")) p.body.lastElementChild.remove();
    if (!p.body.children.length) p.el.classList.add("ps-section"); // un titre seul
    p.steps = p.el.classList.contains("ps-title") ? [] : [...p.body.children].flatMap((x) => (/^[UO]L$/.test(x.tagName) ? [...x.children] : x.matches(".ps-blank") ? [] : [x]))
      .reduceRight((l, x) => { if (x.matches(".ex-h") && l.length) l[0].unshift(x); else l.unshift([x]); return l; }, []); // un petit titre vient avec ce qui le suit
  }
  pages.cut = full();
  return pages;
}

/* ================== 4. À l'écran ================== */
async function presStart(id = state.activeId, from = 0) {
  if (pres.on || document.querySelector(".tour")) return;
  if (id == null) { toast("Ouvre d'abord une note à présenter.", "info"); return; }
  closeMenu();
  if (id !== state.activeId || el.sheet.hidden) await selectNote(id, false);
  await flush();
  const n = active();
  if (!n || n.id !== id) return;
  if (n.sealed && !n.unlocked) { toast("Cette note est verrouillée : ouvre-la d'abord.", "info"); return; }
  if (customEditorShown()) { toast("Ce fichier ne peut pas être présenté en diapositives.", "info"); return; }
  if (typeof dict !== "undefined" && dict.state) dictStop(true);
  hideTip();
  const token = ++pres.token, back = keepFocus();
  Object.assign(pres, { on: true, id, slides: [], i: 0, step: 0, typed: "", over: false, back, t0: Date.now(), full: null, swapped: false });
  presShell();
  try {
    pres.full = await window.__TAURI__.window.getCurrentWindow().isFullscreen().catch(() => focus.full);
  } catch { pres.full = focus.full; }
  if (token !== pres.token) return;
  if (!pres.full) invoke("set_fullscreen", { on: true }).then(() => { if (token !== pres.token) invoke("set_fullscreen", { on: false }).catch(() => {}); }).catch(() => {});
  await presLoad(from);
}
/** Compose et affiche les diapositives (au départ, puis quand le thème change). */
async function presLoad(at) {
  const token = pres.token, dark = presDark(), n = active();
  const wait = setTimeout(() => pres.root?.classList.add("wait"), 250);
  try {
    if (!n || n.id !== pres.id) throw "La note a changé.";
    const slides = await presBuild(n, dark, () => token === pres.token);
    if (!slides || token !== pres.token) return;
    pres.slides = slides;
    pres.root.classList.toggle("dark", dark);
    pres.root.classList.toggle("light", !dark);
    const deck = pres.root.querySelector(".ps-deck");
    deck.style.fontFamily = state.settings.editorFont ? `"${state.settings.editorFont.replace(/["\\]/g, "")}", var(--font)` : "";
    deck.replaceChildren(...slides.map((s, i) => { const f = document.createElement("div"); f.className = "ps-frame"; f.dataset.i = i; f.append(s.el); return f; }));
    presScale();
    presGo(Math.min(at, slides.length - 1));
    if (slides.cut) presSay(`Note très longue : seulement les ${PS_MAX} premières diapositives.`);
  } catch (e) { if (token === pres.token) { presStop(); toast(String(e.message || e), "error"); } }
  finally { clearTimeout(wait); pres.root?.classList.remove("wait"); }
}
function presShell() {
  const r = pres.root = document.createElement("div");
  r.id = "pres";
  r.className = `pres ps-live idle ${presDark() ? "dark" : "light"}`;
  r.tabIndex = -1;
  r.setAttribute("role", "dialog");
  r.setAttribute("aria-label", "Présentation");
  const b = (act, icon, tip) => `<button type="button" class="ps-btn" data-act="${act}" data-tip="${tip}" aria-label="${tip}">${svg(icon)}</button>`;
  r.innerHTML = `<div class="ps-deck"></div><div class="ps-black" hidden></div><div class="ps-wait-msg">Préparation…</div>
    <div class="ps-msg" role="status"></div><div class="ps-foot"><span class="ps-time" hidden></span><span class="ps-num"></span></div>
    <div class="ps-bar">${b("prev", "chevronRight", "Précédente (←)")}${b("next", "chevronRight", "Suivante (→)")}<span class="ps-sep"></span>
      ${b("over", "gridView", "Toutes les diapositives (O)")}${b("black", "blackScreen", "Écran noir (B)")}${b("steps", "steps", "Ligne par ligne (L)")}${b("timer", "timer", "Minuteur (M)")}${b("theme", "sun", "Fond clair ou sombre (T)")}
      ${b("speaker", "screens", "Vue de l'orateur : notes %%…%% et diapositive suivante (V)")}${b("pdf", "printer", "Enregistrer en PDF (Ctrl+P)")}<span class="ps-sep"></span>${b("stop", "x", "Quitter (Échap)")}</div>`;
  const app = document.querySelector(".app");
  if (app) app.inert = true;
  document.documentElement.classList.add("presenting");
  document.body.appendChild(r);
  r.focus({ preventScroll: true });
  // un clic avance ; la barre ne prend pas le clavier
  r.querySelector(".ps-bar").addEventListener("mousedown", (e) => e.preventDefault());
  r.addEventListener("click", (e) => {
    if (e.target.closest(".ps-bar")) { const x = e.target.closest("button"); if (x) presAct(x.dataset.act); return; }
    const a = e.target.closest("a[href]"), f = e.target.closest(".ps-frame");
    if (a) e.preventDefault();
    if (pres.over) { if (f) { pres.over = false; presGo(+f.dataset.i); } return; }
    if (a) { openLink(a.getAttribute("href")); return; }
    if (!pres.slides.length || getSelection().type === "Range") return;
    if (presBlack()) presBlack(false); else presNext();
  });
  r.addEventListener("contextmenu", (e) => e.preventDefault());
  let wheel = 0;
  r.addEventListener("wheel", (e) => {
    if (pres.over) return;
    e.preventDefault();
    if (Date.now() - wheel < 220 || Math.abs(e.deltaY) < 8) return;
    wheel = Date.now();
    if (e.deltaY > 0) presNext(); else presPrev();
  }, { passive: false });
  let idle = 0;
  r.addEventListener("pointermove", (e) => {
    if (!e.movementX && !e.movementY) return;
    r.classList.remove("idle");
    clearTimeout(idle);
    if (!e.target.closest(".ps-bar")) idle = setTimeout(() => r.classList.add("idle"), 2200);
  });
  pres.tick = setInterval(presTick, 1000);
  addEventListener("resize", presScale);
  presTools();
}
/** Quitte : tout est remis comme avant, même après une erreur. */
function presStop() {
  if (!pres.on) return;
  pres.on = false;
  pres.token++;
  const { full, swapped, back } = pres;
  if (swapped) invoke("zone_unswap").catch(() => {}).then(() => { if (full) return invoke("set_fullscreen", { on: true }); }).catch(() => {});
  else if (!full) invoke("set_fullscreen", { on: false }).catch(() => {});
  try { presSpeakerOff(); } catch (e) { console.warn(e); }
  clearInterval(pres.tick);
  clearTimeout(pres.sayAt);
  removeEventListener("resize", presScale);
  hideTip();
  pres.root?.remove();
  Object.assign(pres, { root: null, slides: [], id: null });
  document.documentElement.classList.remove("presenting");
  const app = document.querySelector(".app");
  if (app) app.inert = false;
  back?.();
}
addEventListener("pagehide", () => { if (pres.on && !pres.full) invoke("set_fullscreen", { on: false }).catch(() => {}); });

/** Met la page de 1600 × 900 à la taille de l'écran. */
function presScale() {
  const r = pres.root;
  if (!r) return;
  const { w, h } = winMainSize(), k = Math.min(w / PS_W, h / PS_H), f = pres.over && r.querySelector(".ps-frame");
  r.style.setProperty("--k", k);
  r.style.setProperty("--x", Math.round((w - PS_W * k) / 2) + "px");
  r.style.setProperty("--y", Math.round((h - PS_H * k) / 2) + "px");
  if (f) r.style.setProperty("--o", f.clientWidth / PS_W);
}
function presGo(i, all = false) {
  const { slides, root } = pres;
  if (!slides.length) return;
  i = Math.max(0, Math.min(slides.length - 1, i));
  const moved = i !== pres.i, s = slides[i];
  pres.i = i;
  pres.step = all || !presPrefs.steps ? s.steps.length : 0;
  root.classList.toggle("over", pres.over);
  root.querySelectorAll(".ps-frame.on").forEach((f) => f.classList.remove("on"));
  const f = root.querySelector(`.ps-frame[data-i="${i}"]`);
  f.classList.add("on");
  if (moved && !pres.over && !persoStill()) f.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 130, easing: "ease-out" });
  if (pres.over) { presScale(); f.scrollIntoView({ block: "nearest" }); }
  presShow();
}
/** Lignes révélées, numéro, vue de l'orateur. */
function presShow() {
  const s = pres.slides[pres.i];
  s.steps.forEach((l, k) => l.forEach((x) => x.classList.toggle("ps-later", k >= pres.step)));
  pres.root.querySelector(".ps-num").textContent = pres.typed || `${pres.i + 1} / ${pres.slides.length}`;
  presSpeaker();
}
function presNext() {
  const s = pres.slides[pres.i];
  if (!s) return;
  if (pres.step < s.steps.length) { pres.step++; presShow(); }
  else if (pres.i < pres.slides.length - 1) presGo(pres.i + 1);
  else presSay("C'est la fin. Échap pour quitter.");
}
function presPrev() {
  if (presPrefs.steps && pres.step > 0 && pres.slides[pres.i]?.steps.length) { pres.step--; presShow(); }
  else if (pres.i > 0) presGo(pres.i - 1, true);
}
/** Écran noir : lu sans argument. */
function presBlack(on) {
  const b = pres.root.querySelector(".ps-black");
  if (on !== undefined) { b.hidden = !on; presSpeaker(); }
  return !b.hidden;
}
function presOver(on) { pres.over = on; pres.root.classList.toggle("over", on); presScale(); presGo(pres.i, true); }
function presSay(text) {
  const m = pres.root?.querySelector(".ps-msg");
  if (!m) return;
  m.textContent = text;
  m.classList.add("show");
  clearTimeout(pres.sayAt);
  pres.sayAt = setTimeout(() => m.classList.remove("show"), 2600);
}
const presClock = () => { const s = Math.floor((Date.now() - pres.t0) / 1000), p = (x) => String(x).padStart(2, "0"); return s < 3600 ? `${Math.floor(s / 60)}:${p(s % 60)}` : `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; };
let presTouch = 0;
function presTick() {
  if (!pres.root) return;
  const t = pres.root.querySelector(".ps-time");
  t.hidden = !presPrefs.timer;
  t.textContent = presClock();
  if (pres.speaker) { pres.speaker.querySelector(".sp-time").textContent = presClock(); pres.speaker.querySelector(".sp-clock").textContent = new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }); presSpeakerScale(); }
  if (++presTouch % 45 === 0) touchSealed(); // une note verrouillée qu'on présente est en service
}
/** Boutons allumés. */
function presTools() {
  const on = (a, v) => { const b = pres.root.querySelector(`[data-act="${a}"]`); b.classList.toggle("on", !!v); b.setAttribute("aria-pressed", String(!!v)); };
  on("steps", presPrefs.steps);
  on("timer", presPrefs.timer);
  on("speaker", pres.speaker);
  pres.root.querySelector('[data-act="theme"]').innerHTML = svg(presDark() ? "sun" : "moon");
  presTick();
}
function presAct(act) {
  if (act === "stop") { presStop(); return; }
  if (!pres.slides.length) return;
  if (act === "next") presNext();
  else if (act === "prev") presPrev();
  else if (act === "over") presOver(!pres.over);
  else if (act === "black") presBlack(!presBlack());
  else if (act === "steps") { presSet("steps", !presPrefs.steps); presSay(presPrefs.steps ? "Ligne par ligne : → montre la suite" : "Diapositives entières"); presGo(pres.i, true); }
  else if (act === "timer") presSet("timer", !presPrefs.timer);
  else if (act === "theme") { presSet("dark", !presDark()); presLoad(pres.i); }
  else if (act === "speaker") { if (pres.speaker) presSpeakerOff(); else presSpeakerOn(); }
  else if (act === "pdf") presPdf();
  if (pres.root) presTools();
}

/* ---------- clavier et télécommande ---------- */
function presKey(e) {
  e.stopImmediatePropagation();
  const k = e.key, stop = () => e.preventDefault();
  if (e.altKey && !e.ctrlKey) return; // Alt+F4, Alt+Tab
  if (e.ctrlKey || e.metaKey) { stop(); if (k.toLowerCase() === "p" && !e.altKey) presAct("pdf"); return; }
  if (/^F\d/.test(k)) { stop(); return; }
  const onButton = document.activeElement?.closest?.(".ps-btn, .ps-speaker button");
  if (k === "Tab" || (onButton && (k === "Enter" || k === " "))) return;
  stop();
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code || "");
  if (k === "Escape") {
    if (pres.slides.length && presBlack()) presBlack(false);
    else if (pres.typed) { pres.typed = ""; presShow(); }
    else if (pres.over) presOver(false);
    else presStop();
    return;
  }
  if (!pres.slides.length) return;
  if (digit) { pres.typed = (pres.typed + digit[1]).slice(-3); presShow(); return; }
  if (k === "Enter" && pres.typed) { const i = +pres.typed - 1; pres.typed = ""; pres.over = false; presGo(i); return; }
  pres.typed = "";
  if (pres.over) {
    const cols = Math.max(1, getComputedStyle(pres.root.querySelector(".ps-deck")).gridTemplateColumns.split(" ").length), d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols, PageDown: 1, PageUp: -1 }[k];
    if (d) { presGo(pres.i + d, true); return; }
    if (k === "Enter" || k === " ") { pres.over = false; presGo(pres.i); return; }
  }
  if (presBlack() && !/^[bB.]$/.test(k)) { presBlack(false); if (!/^[a-z]$/i.test(k)) return; }
  if (k === " ") { if (e.shiftKey) presPrev(); else presNext(); }
  else if (["ArrowRight", "ArrowDown", "PageDown", "Enter"].includes(k)) presNext();
  else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(k)) presPrev();
  else if (k === "Home") presGo(0);
  else if (k === "End") presGo(pres.slides.length - 1, true);
  else if (!e.repeat) { const a = { b: "black", ".": "black", o: "over", l: "steps", m: "timer", t: "theme", v: "speaker" }[k.toLowerCase()]; if (a) presAct(a); else presShow(); }
}
const presBaseKeydown = persoKeydown;
persoKeydown = function (e) { if (pres.on) presKey(e); else presBaseKeydown(e); };

/* ================== 5. Vue de l'orateur ================== */
async function presSpeakerOn() {
  const sp = document.createElement("div");
  sp.id = "presSpeaker";
  sp.className = "ps-speaker";
  sp.innerHTML = `<header><b>Vue de l'orateur</b><span class="sp-time" data-tip="Temps passé"></span><button type="button" class="mini-btn" data-sp="reset" data-tip="Remettre le temps à zéro">${svg("refresh")}</button><span class="sp-grow"></span><span class="sp-clock"></span>
      <button type="button" class="btn" data-sp="swap">${svg("screens")}<span>Échanger les écrans</span></button><button type="button" class="mini-btn" data-sp="close" data-tip="Fermer cette vue">${svg("x")}</button></header>
    <div class="sp-main"><div class="sp-now"><div class="ps-mini"></div></div><div class="sp-side"><small>Ensuite</small><div class="ps-mini"></div><small>Mes notes</small><div class="sp-notes"></div></div></div>
    <footer><button type="button" class="btn" data-sp="prev">Précédente</button><span class="sp-num"></span><button type="button" class="btn primary" data-sp="next">Suivante</button></footer>`;
  sp.addEventListener("mousedown", (e) => { if (e.target.closest("button")) e.preventDefault(); });
  sp.addEventListener("click", async (e) => {
    const a = e.target.closest("[data-sp]")?.dataset.sp;
    if (e.target.closest("a[href]")) e.preventDefault();
    if (a === "next") { if (presBlack()) presBlack(false); else presNext(); }
    else if (a === "prev") presPrev();
    else if (a === "reset") { pres.t0 = Date.now(); presTick(); }
    else if (a === "close") presSpeakerOff();
    else if (a === "swap") { try { await invoke("zone_swap", { zone: "pres" }); pres.swapped = true; } catch (x) { sp.querySelector(".sp-num").textContent = String(x); } }
  });
  // la fenêtre se déplace en prenant son en-tête (elle n'a pas de barre de titre)
  sp.querySelector("header").addEventListener("pointerdown", (e) => {
    if (e.button || e.target.closest("button")) return;
    const move = () => invoke("zone_drag", { zone: "pres", start: false }).catch(() => {}), end = () => { document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", end); };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignoré */ }
    invoke("zone_drag", { zone: "pres", start: true }).catch(() => {});
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", end);
  });
  const nest = document.createElement("div");
  nest.hidden = true;
  nest.append(sp);
  pres.root.append(nest);
  const token = pres.token;
  // sur l'autre écran, s'il y en a un
  const geo = { w: 1080, h: 660 };
  let alone = true;
  try {
    const T = window.__TAURI__.window, [all, here] = await Promise.all([T.availableMonitors(), T.currentMonitor()]);
    const o = all.find((m) => !here || m.position.x !== here.position.x || m.position.y !== here.position.y);
    if (o) { alone = false; geo.x = o.position.x + 40; geo.y = o.position.y + 40; geo.w = Math.min(1280, Math.round(o.size.width / o.scaleFactor) - 80); geo.h = Math.min(800, Math.round(o.size.height / o.scaleFactor) - 120); }
  } catch { /* un seul écran connu */ }
  if (token !== pres.token || pres.speaker) return;
  pres.speaker = sp;
  sp.classList.toggle("alone", alone);
  const ok = layState.real && await winOpen("pres", sp, geo, presSpeakerOff);
  if (token !== pres.token) { winClose("pres"); return; }
  if (!ok) { presSpeakerOff(); presSay("Une deuxième fenêtre n'est pas possible sur cet ordinateur."); return; }
  if (pres.speaker !== sp) return; // refermée entre-temps
  presSay(alone ? "Un seul écran : ton public voit aussi cette fenêtre." : "Vue de l'orateur sur l'autre écran");
  sp.ownerDocument.defaultView.addEventListener("resize", presSpeakerScale);
  presTools();
  presSpeaker();
}
function presSpeakerOff() {
  const sp = pres.speaker;
  if (!sp) return;
  pres.speaker = null;
  winClose("pres");
  sp.parentElement?.remove();
  if (pres.root) { presTools(); pres.root.focus({ preventScroll: true }); }
}
function presSpeaker() {
  const sp = pres.speaker;
  if (!sp) return;
  const s = pres.slides[pres.i], [now, next] = sp.querySelectorAll(".ps-mini"), after = pres.step < s.steps.length ? null : pres.slides[pres.i + 1];
  const theme = presDark() ? "dark" : "light", font = pres.root.querySelector(".ps-deck").style.fontFamily;
  const fill = (box, x, all) => {
    box.className = `ps-mini pres ${theme}`;
    box.style.fontFamily = font;
    const c = x && x.el.cloneNode(true);
    if (c && all) c.querySelectorAll(".ps-later").forEach((y) => y.classList.remove("ps-later"));
    box.replaceChildren(...(c ? [c] : []));
  };
  fill(now, s, false);
  // ligne par ligne : la suite est d'abord le reste de cette diapositive
  fill(next, after || (pres.step < s.steps.length ? s : null), true);
  now.classList.toggle("off", presBlack());
  const box = sp.querySelector(".sp-notes");
  box.textContent = s.notes.join("\n\n");
  if (!s.notes.length) box.innerHTML = "<em>Rien pour cette diapositive. Écris %%ta note%% dans ta note : toi seul la vois ici.</em>";
  sp.querySelector(".sp-num").textContent = presBlack() ? "Écran noir" : `${pres.i + 1} / ${pres.slides.length}`;
  presSpeakerScale();
}
function presSpeakerScale() {
  pres.speaker?.querySelectorAll(".ps-mini").forEach((m) => { const k = m.clientWidth / PS_W; if (k) m.style.setProperty("--k", k); });
}
listen("zone-close", ({ payload: z }) => { if (z === "pres") presSpeakerOff(); });

/* ================== 6. PDF : une diapositive par page ================== */
async function presPdf(id = pres.on ? pres.id : state.activeId) {
  if (id == null) { toast("Ouvre d'abord une note.", "info"); return; }
  if (!pres.on) await flush();
  const n = active();
  if (!n || n.id !== id || (n.sealed && !n.unlocked) || customEditorShown()) { toast("Cette note ne peut pas être mise en diapositives.", "info"); return; }
  let slides;
  try { slides = await presBuild(n, false); } catch (e) { toast(String(e.message || e), "error"); return; }
  if (state.activeId !== id || (n.sealed && !active().unlocked)) return; // une autre note, ou refermée entre-temps
  const font = state.settings.editorFont ? ` style="font-family:'${esc(state.settings.editorFont.replace(/["'\\]/g, ""))}',var(--font)"` : "";
  printRoot.innerHTML = `<style>@page{size:${PS_W}px ${PS_H}px;margin:0}</style><div class="pres light ps-print"${font}></div>`;
  printRoot.lastChild.append(...slides.map((s) => s.el));
  const old = document.title;
  document.title = n.title.trim() || "Présentation"; // nom proposé pour le PDF
  document.documentElement.classList.add("printing");
  try { window.print(); } finally {
    setTimeout(() => { document.documentElement.classList.remove("printing"); document.title = old; printRoot.replaceChildren(); }, 500);
  }
}

/* ================== 7. Menu, palette, raccourci, note verrouillée ================== */
const presBaseActions = noteActions;
noteActions = function (n, fromCard) {
  const list = presBaseActions(n, fromCard);
  if (!isRich(n)) return list;
  const i = list.findIndex((a) => a && a.icon === "upload"), at = i < 0 ? list.length : i;
  list.splice(at, 0, { icon: "slides", label: "Présenter en diapositives", key: fromCard ? "" : "Ctrl+F5", fn: () => presStart(n.id) });
  return list;
};
BUILTIN_COMMANDS.push(["presentation", "Présenter la note en diapositives (Ctrl+F5)", () => presStart()], ["presentation-pdf", "Diapositives de la note en PDF…", () => presPdf()]);
SHORTCUTS.push(["Ctrl + F5", "Présenter la note en diapositives (B : écran noir, O : vue d'ensemble)"]);
document.addEventListener("keydown", (e) => {
  if (e.key !== "F5" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat && !document.querySelector(".tour, .backdrop")) presStart();
}, true);
const presForget = forgetSealed;
forgetSealed = function (id) {
  if (pres.on && pres.id === id) presStop();
  presForget(id);
};
