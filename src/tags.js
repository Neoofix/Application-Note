"use strict";
/* ================== #tags ==================
   1. Reconnaissance (`tagScan`, `tagYaml`, `editorTags`) : MÊMES règles que `src-tauri/src/tags.rs`,
      vérifiées sur les mêmes exemples (`src-tauri/tests/tags-exemples.json`). Changer l'un = changer l'autre.
   2. Panneau « Tags » (id `notes.tags`, dans #sidePanel) : arbre, tri, recherche, notes qui portent
      tous les tags choisis ; la liste de l'onglet Notes est filtrée (pastille pour l'enlever).
   3. Suggestions quand on tape « # » + une lettre, Ctrl+clic sur un tag.
   4. Renommer, fusionner, supprimer partout (`tags_replace`, essai à blanc d'abord), annuler (`tags_undo`).
   L'index vient du Rust (`tags_scan`) : notes de Notes (jamais les notes verrouillées) et fichiers
   .md / .txt du projet ouvert. Il est chargé à la première utilisation, pas au démarrage. */

Object.assign(ICONS, {
  hash: ICONS.hash || '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
  merge: ICONS.merge || '<path d="M6 3v6a6 6 0 0 0 6 6h6M6 21v-6M15 12l3 3-3 3"/>',
});

/* ---------- 1. reconnaissance ---------- */

const TAG_CH = "[\\p{Alphabetic}\\p{N}_/\\-\\u200D\\uFE0F\\u0300-\\u036F\\u2600-\\u27BF\\u{1F000}-\\u{1FAFF}]";
const TAG_RUN = new RegExp(`${TAG_CH}+`, "uy");
const TAG_ALL = new RegExp(`^${TAG_CH}+$`, "u");
const TAG_BEFORE = /[\p{White_Space}(,;«“]/u;
const TAG_WS = /\p{White_Space}/u;
const TAG_CODE_FONTS = new Set(["consolas", "courier new", "courier", "monospace", "cascadia code", "cascadia mono", "menlo", "monaco"]);
const tagKey = (name) => name.toLowerCase();

/** Nom de tag complet et correct ? (`yaml` : dans l'en-tête, « ff00aa » n'est pas une couleur) */
function tagValid(name, yaml = false) {
  if (!name || name.startsWith("/") || name.endsWith("/") || name.includes("//") || !TAG_ALL.test(name)) return false;
  if (/^\p{N}+$/u.test(name) || /^[_/-]+$/.test(name)) return false;
  return yaml || !(/^(?:fff|ffffff)$/i.test(name) || (/^[0-9a-f]{6}$/i.test(name) && /\d/.test(name)));
}

/** Adresse web, formule `$…$` ou commentaire `%%…%%` en `i` : sa longueur (`verbatim_len` de md.rs). */
function tagVerbatim(s, i) {
  if (s.startsWith("$$", i)) { const p = s.indexOf("$$", i + 2); return p > i + 2 ? p + 2 - i : 0; }
  if (s[i] === "$") {
    if (i + 1 >= s.length || TAG_WS.test(s[i + 1])) return 0;
    for (let k = i + 2; k < s.length; k++) {
      if (s[k] === "$" && s[k - 1] !== "\\" && !TAG_WS.test(s[k - 1]) && !/[0-9]/.test(s[k + 1] || "")) return k + 1 - i;
    }
    return 0;
  }
  if (s.startsWith("%%", i)) { const p = s.indexOf("%%", i + 2); return p < 0 ? 0 : p + 2 - i; }
  const scheme = s.startsWith("https://", i) ? 8 : s.startsWith("http://", i) ? 7 : 0;
  if (!scheme) return 0;
  let url = s.slice(i).split(/[\p{White_Space}<>[\]|\\`"]/u, 1)[0];
  for (;;) {
    let t = url.replace(/[?!.,:;*_~']+$/, "");
    if (t.endsWith(")") && t.split("(").length < t.split(")").length) t = t.slice(0, -1);
    if (t.length === url.length) break;
    url = t;
  }
  return url.length > scheme ? url.length : 0;
}

/** Tags d'une ligne affichée, en morceaux { text, opaque } : [{ seg, start, end }] (du « # » à la fin du nom). */
function tagScan(segs, markdown) {
  if (!segs.some((x) => !x.opaque && x.text.includes("#"))) return [];
  let s = "";
  const starts = [];
  for (const x of segs) { starts.push(s.length); s += x.opaque ? "\uFFFC" : x.text; }
  const out = [];
  let seg = 0;
  for (let i = 0; i < s.length;) {
    const c = s[i];
    let skip = 0;
    if (c === "h" || (markdown && (c === "$" || c === "%"))) skip = tagVerbatim(s, i);
    else if (c === "\\" && markdown && /[$%\\]/.test(s[i + 1] || "")) skip = 2; // « \$ » : pas une formule
    else if (c === "`") {
      let n = 1;
      while (s[i + n] === "`") n++;
      const e = s.indexOf("`".repeat(n), i + n);
      skip = e < 0 ? n : e + n - i;
    }
    if (skip) { i += skip; continue; }
    if (c === "#" && (i === 0 || TAG_BEFORE.test(s[i - 1]))) {
      while (seg + 1 < segs.length && starts[seg + 1] <= i) seg++;
      TAG_RUN.lastIndex = i + 1;
      const m = TAG_RUN.exec(s.slice(0, starts[seg + 1] ?? s.length));
      const name = m ? m[0].replace(/\/+$/, "") : "";
      if (tagValid(name)) {
        out.push({ seg, start: i - starts[seg], end: i - starts[seg] + 1 + name.length });
        i += 1 + name.length;
        continue;
      }
    }
    i++;
  }
  return out;
}

/** `tags:` / `tag:` d'un en-tête YAML (lignes, bornes « --- » comprises) : [{ line, start, end }]. */
function tagYaml(lines) {
  const out = [];
  const last = lines.length - 1;
  const item = (n, from, to) => {
    const raw = lines[n].slice(from, to), t = raw.trim();
    if (!t) return;
    let s = from + raw.length - raw.trimStart().length, e = s + t.length;
    if (/^["']/.test(t)) {
      if (t.length < 2 || !t.endsWith(t[0])) return;
      s++; e--;
    }
    if (lines[n][s] === "#" && s < e) s++;
    if (tagValid(lines[n].slice(s, e), true)) out.push({ line: n, start: s, end: e });
  };
  // fin de la valeur : avant un commentaire « # … » (hors guillemets)
  const valueEnd = (l, from) => {
    const start = from + l.slice(from).length - l.slice(from).trimStart().length;
    if (/["']/.test(l[start] || "")) { const e = l.indexOf(l[start], start + 1); if (e > 0) return e + 1; }
    for (let p = l.indexOf("#", from); p >= 0; p = l.indexOf("#", p + 1)) if (p > 0 && TAG_WS.test(l[p - 1])) return p;
    return l.length;
  };
  for (let i = 1; i < last;) {
    const l = lines[i++];
    const m = /^(tags?)\s*:(?=\s|$)\s*/i.exec(l);
    if (!m) continue;
    const at = m[0].length;
    if (l[at] === "[") {
      let from = at + 1;
      flow: for (let n = i - 1; n < last; n++, from = 0) {
        const line = lines[n];
        i = n + 1;
        let s = from, quote = "", prev = " ";
        for (let p = from; p < line.length; p++) {
          const c = line[p];
          if (quote) { if (c === quote) quote = ""; }
          else if ((c === '"' || c === "'") && !line.slice(s, p).trim()) quote = c;
          else if (c === "," || c === "]") { item(n, s, p); s = p + 1; if (c === "]") break flow; }
          else if (c === "#" && TAG_WS.test(prev)) { item(n, s, p); s = line.length; break; }
          prev = c;
        }
        item(n, s, line.length);
      }
    } else if (at >= l.length || l[at] === "#") {
      for (; i < last; i++) {
        const t = lines[i].trimStart();
        if (!t || t[0] === "#") continue;
        if (!/^-(?=\s|$)/.test(t)) break;
        const from = lines[i].length - t.length + 1;
        item(i, from, valueEnd(lines[i], from));
      }
    } else {
      const end = valueEnd(l, at);
      let s = at;
      for (let p = at; p < end; p++) if (l[p] === "," || TAG_WS.test(l[p])) { item(i - 1, s, p); s = p + 1; }
      item(i - 1, s, end);
    }
  }
  return out;
}

/** Texte d'un élément de la note, en morceaux de même style ; `map` : caractère affiché -> (nœud, position). */
function tagSegs(line, markdown) {
  const lines = [[]];
  const walk = (node, f) => {
    for (const ch of node.childNodes) {
      if (ch.nodeType === Node.TEXT_NODE) {
        const segs = lines[lines.length - 1];
        const opaque = !!f.link || (markdown && !!f.font && TAG_CODE_FONTS.has(f.font.toLowerCase()));
        let seg = segs[segs.length - 1];
        if (!seg || !sameStyle(seg.f, f)) segs.push(seg = { text: "", opaque, f, map: [] });
        for (let i = 0; i < ch.data.length; i++) {
          const c = ch.data[i];
          if (c === "\u200b" || c === "\r") continue;
          seg.text += c;
          seg.map.push([ch, i]);
        }
      } else if (ch.nodeType === Node.ELEMENT_NODE) {
        if (ch.tagName === "BR") lines.push([]);
        else walk(ch, readFmt(ch, f));
      }
    }
  };
  // style de la ligne elle-même (la mise en forme du bloc compte pour tout le texte)
  const base = { b: false, i: false, u: false, color: null, size: null, font: null, link: null };
  walk(line, readFmt(line, base));
  return lines.map((segs) => segs.filter((x) => x.text));
}

/** Tous les tags de `root` (l'éditeur), dans l'ordre du Rust : ceux de l'en-tête, puis ceux du texte. */
function editorTags(root, markdown) {
  const out = [];
  const range = (map, a, b) => {
    const r = document.createRange();
    r.setStart(map[a][0], map[a][1]);
    r.setEnd(map[b - 1][0], map[b - 1][1] + 1);
    return r;
  };
  const kids = [...root.children];
  const clean = (e) => e.textContent.replace(/\u200b/g, "");
  if (markdown) {
    let n = 0;
    while (n < kids.length && kids[n].dataset.src === "md:front") n++;
    const lines = kids.slice(0, n).map(clean);
    if (n > 1 && lines[0].trimEnd() === "---" && /^(---|\.\.\.)$/.test(lines[n - 1].trimEnd())) {
      for (const y of tagYaml(lines)) {
        const map = tagSegs(kids[y.line], true).flat().flatMap((x) => x.map);
        out.push({ name: lines[y.line].slice(y.start, y.end), range: range(map, y.start, y.end), front: true });
      }
    }
  }
  const lines = [];
  for (const k of kids) {
    if (k.classList.contains("img-block") || /^md:(code|front|math|comment)/.test(k.dataset.src || "")) lines.push(null);
    else if (k.tagName === "TABLE") { lines.push(null); for (const c of k.querySelectorAll("td, th")) lines.push(c); }
    else if (k.tagName === "UL" || k.tagName === "OL") lines.push(...k.querySelectorAll("li"));
    else lines.push(k);
  }
  // ``` écrits dans une note au format Notes : pas de tag entre les deux (rien si le second manque)
  const fences = markdown ? [] : lines.map((x, i) => (x && x.tagName !== "TD" && x.tagName !== "TH" && x.textContent.includes("```") && clean(x).trimStart().startsWith("```") ? i : -1)).filter((i) => i >= 0);
  const inFence = (i) => { for (let k = 0; k + 1 < fences.length; k += 2) if (i >= fences[k] && i <= fences[k + 1]) return true; return false; };
  lines.forEach((line, i) => {
    if (!line || !line.textContent.includes("#") || inFence(i)) return;
    for (const segs of tagSegs(line, markdown)) {
      for (const t of tagScan(segs, markdown)) {
        const seg = segs[t.seg];
        out.push({ name: seg.text.slice(t.start + 1, t.end), range: range(seg.map, t.start, t.end) });
      }
    }
  });
  return out;
}

/** Une note où les tags sont reconnus : texte ou Markdown (ni code, ni Office). */
const tagsAllowed = (n = active()) => !!n && !isPlainNote(n) && !officeKind(n);
/** Endroits des tags du texte de la note affichée, sans l'en-tête (couleur : `obMarks` de obsidian.js). */
function tagRanges() {
  const n = active();
  return tagsAllowed(n) ? editorTags(el.editor, isMdNote(n)).filter((t) => !t.front).slice(0, 4000).map((t) => t.range) : [];
}

/* ---------- index (tags_scan) ---------- */

const TAGS_LS = "notes.tags";
const tags = {
  notes: [], files: [], root: undefined,
  /** Date du dernier relevé complet ; `stale` : une note a changé depuis le dernier relevé des notes. */
  full: 0, stale: true, seq: 0, timer: null, loading: null,
  /** Tags choisis (clés) : une note doit les porter tous. */
  sel: [], q: "",
  p: null, body: null, hitSeq: 0,
  /** Le dernier changement peut encore être annulé. */
  undo: false,
  prefs: { sort: "nom", suggest: true, closed: [], ...(() => { try { return JSON.parse(localStorage.getItem(TAGS_LS) || "{}") || {}; } catch { return {}; } })() },
};
const saveTagPrefs = () => localStorage.setItem(TAGS_LS, JSON.stringify({ ...tags.prefs, closed: tags.prefs.closed.slice(-500) }));
const tagsVisible = () => !!tags.p && extPanels.shown === tags.p;

/** Relève les tags. `full` : relire aussi les fichiers du projet (sinon seulement les notes). */
function loadTags(full) {
  const root = state.settings.project || null;
  // un relevé complet encore en route est remplacé par celui-ci : il doit donc l'être aussi
  full = full || tags.root !== root || !tags.full || !!tags.fullPending;
  tags.fullPending = full;
  const seq = ++tags.seq;
  const run = state.queue.catch(() => {}).then(() => invoke("tags_scan", { root: full ? root : null })).then((r) => {
    if (seq !== tags.seq || !r) return;
    tags.fullPending = false;
    tags.notes = r.notes || [];
    if (full) { tags.files = r.files || []; tags.root = root; tags.full = Date.now(); }
    tags.stale = false;
    tags.docs = null;
    tagsChanged();
  }).catch((e) => { if (seq === tags.seq) tags.fullPending = false; if (tagsVisible()) toast(String(e), "error"); });
  tags.loading = run;
  run.finally(() => { if (tags.loading === run) tags.loading = null; });
  return run;
}
/** Index à jour, ou presque : relu s'il est vieux ou si une note a changé. */
function freshTags() {
  const old = tags.root !== (state.settings.project || null) || Date.now() - tags.full > 60000;
  if (tags.loading) return tags.loading;
  return old || tags.stale ? loadTags(old) : Promise.resolve();
}
function tagsSoon(full = false) {
  tags.stale = true;
  if (!tagsVisible() && !tags.sel.length) return;
  tags.wantFull = tags.wantFull || full;
  clearTimeout(tags.timer);
  tags.timer = setTimeout(() => { const f = tags.wantFull; tags.wantFull = false; loadTags(f); }, 250);
}
/** Note verrouillée : ses tags et ses extraits disparaissent tout de suite, puis tout est relu. */
async function tagsForget() {
  if (!tags.full && !tags.sel.length) return; // rien n'a encore été relevé
  tags.notes = []; tags.files = []; tags.docs = null; tags.shownDocs = []; tags.full = 0; tags.stale = true;
  if (tags.body) tags.body.querySelectorAll(".tg-sel, .tg-tree, .tg-docs").forEach((x) => x.replaceChildren());
  if (!tagsVisible() && !tags.sel.length) return;
  await loadTags(true);
  // un tag choisi qui n'existait que dans cette note resterait écrit dans le filtre
  if (tags.full) tags.sel = tags.sel.filter((k) => tagNodes().has(k));
  tagsChanged();
  if (!tags.sel.length) { renderList(); markActiveCard(); }
}
function tagsChanged() {
  if (tags.sel.length) { renderList(); markActiveCard(); }
  renderTagPill();
  if (tagsVisible()) renderTags();
}

/** Notes et fichiers qui ont des tags, chacun une seule fois : [{ id?, path?, title, names, keys }]. */
function tagDocs() {
  if (tags.docs) return tags.docs;
  const byId = new Map(state.notes.map((n) => [n.id, n]));
  const known = new Set(state.notes.filter((n) => n.path).map((n) => normPath(n.path)));
  const out = [];
  const add = (d, title) => {
    const keys = new Set();
    for (const [name] of d.tags) {
      const parts = tagKey(name).split("/");
      for (let i = 1; i <= parts.length; i++) keys.add(parts.slice(0, i).join("/"));
    }
    out.push({ id: d.id ?? null, path: d.path || null, title, names: d.tags, keys });
  };
  for (const d of tags.notes) { const n = byId.get(d.id); if (n && !n.sealed) add(d, n.title.trim() || "Sans titre"); }
  if (tags.root === (state.settings.project || null)) {
    for (const d of tags.files) if (!known.has(normPath(d.path))) add(d, fileName(d.path).replace(/\.(md|markdown|txt)$/i, ""));
  }
  // une note supprimée ou fermée change la liste : à refaire au prochain affichage
  setTimeout(() => { tags.docs = null; }, 0);
  return (tags.docs = out);
}
const tagDocsWith = (keys) => tagDocs().filter((d) => keys.every((k) => d.keys.has(k)));

/** Tous les tags (parents compris) : Map clé -> { key, name, depth, docs, uses }. */
function tagNodes() {
  const docs = tagDocs();
  if (docs.nodes) return docs.nodes;
  const map = (docs.nodes = new Map());
  for (const d of docs) {
    for (const [name, uses] of d.names) {
      const parts = name.split("/");
      for (let i = 1; i <= parts.length; i++) {
        const full = parts.slice(0, i).join("/"), k = tagKey(full);
        let t = map.get(k);
        if (!t) map.set(k, t = { key: k, spell: new Map(), depth: i - 1, uses: 0, docs: new Set() });
        t.spell.set(full, (t.spell.get(full) || 0) + uses);
        t.uses += uses;
        t.docs.add(d);
      }
    }
  }
  for (const t of map.values()) t.name = [...t.spell].sort((a, b) => b[1] - a[1])[0][0];
  return map;
}
const tagLabel = (k) => { const t = tagNodes().get(k); return "#" + (t ? t.name : k); };

/* ---------- 2. panneau ---------- */

function tagsPanelObj() {
  if (tags.p) return tags.p;
  if (typeof extPanelHost !== "function") return null;
  extPanelHost();
  const body = document.createElement("div");
  body.className = "side-panel-body tags-panel";
  body.hidden = true;
  body.innerHTML = `<div class="tg-head">
      <label class="search tg-search">${svg("search")}<input type="text" placeholder="Chercher un tag…" aria-label="Chercher un tag" autocomplete="off" spellcheck="false"></label>
      <button type="button" class="mini-btn tg-more" data-tip="Tri et options" aria-label="Tri et options" aria-haspopup="menu">${svg("sort")}</button>
    </div>
    <div class="tg-sel" hidden></div>
    <div class="tg-tree" role="tree" aria-label="Tags" aria-multiselectable="true"></div>
    <div class="tg-docs" hidden></div>`;
  document.querySelector("#sidePanel .side-panel-bodies").appendChild(body);
  const p = {
    id: "notes.tags", title: "Tags", icon: "hash", body, button: null,
    shown() { tags.stale = true; renderTags(); loadTags(true); },
    hidden() { closeMenu(); },
    hide() { if (extPanels.shown === p) extPanelShow(null); },
  };
  extPanels.list.push(p);
  tags.p = p;
  tags.body = body;
  const q = body.querySelector("input");
  q.addEventListener("input", () => { tags.q = q.value; renderTagTree(); });
  q.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && q.value) { e.preventDefault(); e.stopPropagation(); q.value = tags.q = ""; renderTagTree(); }
    else if (e.key === "Escape" && editorOpen() && isRich(active())) { e.preventDefault(); restoreSelection(); } // retour dans la note
    else if (e.key === "ArrowDown") { e.preventDefault(); body.querySelector(".tg-row")?.focus(); }
    else if (e.key === "Enter") { e.preventDefault(); const r = body.querySelector(".tg-row.hit") || body.querySelector(".tg-row"); if (r) pickTag(r.dataset.key); }
  });
  body.querySelector(".tg-more").addEventListener("click", (e) => tagOptions(e.currentTarget));
  const tree = body.querySelector(".tg-tree");
  tree.addEventListener("click", (e) => {
    const row = e.target.closest(".tg-row");
    if (!row) return;
    const k = row.dataset.key;
    if (e.target.closest(".tg-fold")) foldTag(k);
    else if (e.target.closest(".tg-add")) pickTag(k, true);
    else if (e.target.closest(".tg-act")) tagMenu(k, e.target.closest(".tg-act"));
    else pickTag(k, e.ctrlKey || e.metaKey);
  });
  tree.addEventListener("contextmenu", (e) => { const row = e.target.closest(".tg-row"); if (row) { e.preventDefault(); tagMenu(row.dataset.key, { x: e.clientX, y: e.clientY }); } });
  tree.addEventListener("keydown", (e) => {
    const row = e.target.closest(".tg-row");
    if (!row || e.target !== row) return;
    const rows = [...tree.querySelectorAll(".tg-row")], i = rows.indexOf(row), k = row.dataset.key;
    const go = (r) => { e.preventDefault(); r?.focus(); };
    if (e.key === "ArrowDown") go(rows[i + 1]);
    else if (e.key === "ArrowUp") { if (i) go(rows[i - 1]); else go(q); }
    else if (e.key === "Home") go(rows[0]);
    else if (e.key === "End") go(rows[rows.length - 1]);
    else if (e.key === "ArrowRight" && row.getAttribute("aria-expanded") === "false") { e.preventDefault(); foldTag(k); }
    else if (e.key === "ArrowLeft") { if (row.getAttribute("aria-expanded") === "true") { e.preventDefault(); foldTag(k); } else if (k.includes("/")) go(rows.find((r) => r.dataset.key === k.replace(/\/[^/]*$/, ""))); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickTag(k, e.ctrlKey || e.metaKey || e.key === " "); }
    else if (e.key === "F2") { e.preventDefault(); renameTags([k]); }
    else if (e.key === "Delete") { e.preventDefault(); removeTags([k]); }
    else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) { e.preventDefault(); tagMenu(k, row.querySelector(".tg-act")); }
  });
  body.querySelector(".tg-sel").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.key !== undefined) setTagSel(tags.sel.filter((k) => k !== b.dataset.key));
    else if (b.dataset.act === "clear") setTagSel([]);
    else if (b.dataset.act === "rename") renameTags(tags.sel);
    else if (b.dataset.act === "delete") removeTags(tags.sel);
  });
  body.querySelector(".tg-docs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-doc]");
    if (b) openTagDoc(tags.shownDocs[+b.dataset.doc], b.dataset.nth === undefined ? null : +b.dataset.nth, b.dataset.tag);
  });
  return p;
}
function toggleTagsPanel() {
  const p = tagsPanelObj();
  if (!p) return;
  const show = extPanels.shown !== p;
  extPanelShow(show ? p : null);
  if (show) tags.body.querySelector("input").focus({ preventScroll: true });
}
/** Ouvre le panneau sur un tag (Ctrl+clic dans une note). */
function openTagsOn(name) {
  const p = tagsPanelObj();
  if (!p) return;
  const k = tagKey(name);
  // le panneau montre ce tag même si la recherche ou un parent replié le cachait
  tags.q = tags.body.querySelector("input").value = "";
  tags.prefs.closed = tags.prefs.closed.filter((c) => !k.startsWith(c + "/"));
  tags.reveal = k;
  if (extPanels.shown !== p) extPanelShow(p);
  setTagSel([k]);
}

function pickTag(k, add = false) {
  const on = tags.sel.includes(k);
  if (add) setTagSel(on ? tags.sel.filter((x) => x !== k) : [...tags.sel, k]);
  else setTagSel(on && tags.sel.length === 1 ? [] : [k]);
}
function setTagSel(sel) {
  tags.sel = sel;
  renderList();
  markActiveCard();
  renderTagPill();
  if (tagsVisible()) renderTags();
}
function foldTag(k) {
  const c = tags.prefs.closed;
  tags.prefs.closed = c.includes(k) ? c.filter((x) => x !== k) : [...c, k];
  saveTagPrefs();
  renderTagTree();
}

function renderTags() {
  const box = tags.body.querySelector(".tg-sel");
  box.hidden = !tags.sel.length;
  if (tags.sel.length) {
    const several = tags.sel.length > 1;
    box.innerHTML = tags.sel.map((k) => `<button type="button" class="tg-pill" data-key="${esc(k)}" data-tip="Ne plus demander ce tag"><span>${esc(tagLabel(k))}</span>${svg("x")}</button>`).join('<span class="tg-and">et</span>')
      + `<span class="tg-tools"><button type="button" class="mini-btn" data-act="rename" data-tip="${several ? "Fusionner ces tags en un seul, partout" : "Renommer ou fusionner ce tag partout"}">${svg(several ? "merge" : "edit")}</button>
        <button type="button" class="mini-btn" data-act="delete" data-tip="${several ? "Supprimer ces tags partout" : "Supprimer ce tag partout"}">${svg("trash")}</button>
        <button type="button" class="mini-btn" data-act="clear" data-tip="Tout enlever">${svg("x")}</button></span>`;
    if (typeof syncAria === "function") box.querySelectorAll("[data-tip]").forEach(syncAria);
  }
  renderTagTree();
  renderTagDocs();
}

function renderTagTree() {
  const tree = tags.body.querySelector(".tg-tree");
  const nodes = tagNodes();
  const kids = new Map();
  for (const t of nodes.values()) {
    const parent = t.key.includes("/") ? t.key.replace(/\/[^/]*$/, "") : "";
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent).push(t);
  }
  const byName = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
  const cmp = tags.prefs.sort === "nombre" ? (a, b) => b.docs.size - a.docs.size || byName.compare(a.key, b.key) : (a, b) => byName.compare(a.key, b.key);
  const q = fold(tags.q.trim().replace(/^#/, ""));
  const closed = new Set(tags.prefs.closed);
  // recherche : les tags trouvés et leurs parents, tout déplié
  let keep = null;
  const hits = new Set();
  if (q) {
    keep = new Set();
    for (const t of nodes.values()) if (fold(t.name).includes(q)) { hits.add(t.key); const parts = t.key.split("/"); for (let i = 1; i <= parts.length; i++) keep.add(parts.slice(0, i).join("/")); }
  }
  const rows = [];
  const walk = (parent) => {
    for (const t of (kids.get(parent) || []).sort(cmp)) {
      if ((keep && !keep.has(t.key)) || rows.length >= 2000) continue;
      const has = kids.has(t.key), open = !!keep || !closed.has(t.key), on = tags.sel.includes(t.key);
      const n = t.docs.size;
      rows.push(`<div class="tg-row${on ? " on" : ""}${hits.has(t.key) ? " hit" : ""}" role="treeitem" tabindex="${rows.length ? -1 : 0}" data-key="${esc(t.key)}" aria-level="${t.depth + 1}" aria-selected="${on}"${has ? ` aria-expanded="${open}"` : ""} style="--d:${Math.min(t.depth, 8)}">
        ${has ? `<button type="button" class="tg-fold${open ? " open" : ""}" tabindex="-1" aria-label="${open ? "Replier" : "Déplier"}">${svg("chevron")}</button>` : '<span class="tg-fold"></span>'}
        <span class="tg-name"><i>#</i>${esc(t.depth ? t.name.split("/").pop() : t.name)}</span>
        <button type="button" class="mini-btn tg-act" tabindex="-1" data-tip="Renommer, supprimer…" aria-label="Actions">${svg("more")}</button>
        <button type="button" class="mini-btn tg-add" tabindex="-1" data-tip="${on ? "Enlever du choix" : "Notes qui ont aussi ce tag (Ctrl+clic)"}" aria-label="${on ? "Enlever du choix" : "Ajouter au choix"}">${svg(on ? "check" : "plus")}</button>
        <span class="tg-n" title="${esc(`${n} note${n > 1 ? "s" : ""}, écrit ${t.uses} fois`)}">${n}</span></div>`);
      if (has && open) walk(t.key);
    }
  };
  walk("");
  if (!rows.length) {
    const waiting = !tags.full;
    tree.innerHTML = `<div class="tk-empty">${waiting ? "<span>Recherche des tags…</span>" : q ? "<b>Aucun tag ne correspond.</b>" : `<b>Pas encore de tag.</b><span>Écris « # » suivi d'un mot dans une note : #recette, #travail/réunion (sous-tag)… Il apparaîtra ici.</span>`}</div>`;
  } else tree.innerHTML = rows.join("") + (rows.length >= 2000 ? '<div class="tk-empty"><span>Trop de tags pour tout montrer : utilise la recherche.</span></div>' : "");
  tree.classList.toggle("short", !!tags.sel.length);
  if (tags.reveal) {
    const r = tree.querySelector(`.tg-row[data-key="${CSS.escape(tags.reveal)}"]`);
    if (r) { r.scrollIntoView({ block: "nearest" }); tags.reveal = null; }
  }
}

/** Notes qui portent tous les tags choisis, avec des extraits (tags_hits). */
async function renderTagDocs() {
  const box = tags.body.querySelector(".tg-docs");
  const seq = ++tags.hitSeq;
  box.hidden = !tags.sel.length;
  if (!tags.sel.length) { box.replaceChildren(); return; }
  const all = tagDocsWith(tags.sel);
  const list = [...all].sort((a, b) => a.title.localeCompare(b.title, "fr", { numeric: true })).slice(0, 100);
  let hits = [];
  if (list.length) {
    try {
      hits = (await invoke("tags_hits", { ids: list.filter((d) => d.id != null).map((d) => d.id), paths: list.filter((d) => d.id == null).map((d) => d.path), keys: tags.sel })) || [];
    } catch { hits = []; }
    if (seq !== tags.hitSeq) return;
  }
  const of = new Map();
  for (const h of hits) { const k = h.id != null ? h.id : normPath(h.path); if (!of.has(k)) of.set(k, []); of.get(k).push(h); }
  tags.shownDocs = list;
  const mark = (h) => {
    let out = "", at = 0;
    for (const t of tagScan([{ text: h.text }], true)) {
      const name = h.text.slice(t.start, t.end);
      if (!tags.sel.some((k) => tagKey(name.slice(1)) === k || tagKey(name.slice(1)).startsWith(k + "/"))) continue;
      out += esc(h.text.slice(at, t.start)) + `<b>${esc(name)}</b>`;
      at = t.end;
    }
    return out + esc(h.text.slice(at));
  };
  const top = box.scrollTop;
  box.innerHTML = `<div class="tk-group">${all.length ? `${all.length} note${all.length > 1 ? "s" : ""}${all.length > list.length ? ` (les ${list.length} premières)` : ""}` : "Aucune note"}</div>`
    + (all.length ? "" : `<div class="tk-empty"><span>${tags.loading ? "Recherche…" : tags.sel.length > 1 ? "Aucune note ne porte tous ces tags à la fois." : "Aucune note enregistrée ne porte ce tag."}</span></div>`)
    + list.map((d, i) => {
      const hs = of.get(d.id != null ? d.id : normPath(d.path)) || [];
      return `<div class="tg-doc"><button type="button" class="tg-title" data-doc="${i}">${svg("fileText")}<span>${esc(d.title)}</span>${d.path ? `<small>${esc(folderName(d.path))}</small>` : ""}</button>`
        + hs.map((h) => `<button type="button" class="tg-hit" data-doc="${i}" data-nth="${h.nth}" data-tag="${esc(h.tag)}">${mark(h)}</button>`).join("") + "</div>";
    }).join("");
  box.scrollTop = top;
}

/** Ouvre une note du panneau, au n-ième tag si possible. */
async function openTagDoc(d, nth, name) {
  if (!d) return;
  try {
    if (d.id != null) await selectNote(d.id, false);
    else {
      const known = state.notes.find((n) => n.path && normPath(n.path) === normPath(d.path));
      if (known) await selectNote(known.id, false); else await openTreeFile(d.path);
    }
  } catch (e) { toast(String(e), "error"); return; }
  if (nth == null || !tagsAllowed()) return;
  const all = editorTags(el.editor, isMdNote(active())), k = tagKey(name);
  const t = all[nth] && tagKey(all[nth].name) === k ? all[nth] : all.find((x) => tagKey(x.name) === k);
  if (!t) return;
  const at = elOf(t.range.startContainer);
  const line = at.closest("li, td, th") || blockOf(at) || at;
  line.scrollIntoView({ block: "center", behavior: "smooth" });
  const sel = getSelection(), r = t.range.cloneRange();
  if (line.contentEditable !== "false" && !active().readonly) {
    r.collapse(false);
    el.editor.focus({ preventScroll: true });
    sel.removeAllRanges();
    sel.addRange(r);
    state.lastRange = r.cloneRange();
  }
  line.classList.remove("ob-flash");
  void line.offsetWidth;
  line.classList.add("ob-flash");
  setTimeout(() => line.classList.remove("ob-flash"), 1600);
}

/* ---------- menus ---------- */

function tagOptions(at) {
  const sort = (v, label) => ({ label, check: tags.prefs.sort === v, fn: () => { tags.prefs.sort = v; saveTagPrefs(); renderTagTree(); } });
  openMenu([
    { head: "Trier" }, sort("nom", "Par nom"), sort("nombre", "Par nombre de notes"), null,
    { icon: "collapse", label: "Tout replier", fn: () => { tags.prefs.closed = [...tagNodes().keys()].filter((k, i, all) => all.some((x) => x.startsWith(k + "/"))); saveTagPrefs(); renderTagTree(); } },
    { icon: "refresh", label: "Actualiser", fn: () => loadTags(true) }, null,
    { icon: tags.prefs.suggest ? "check" : "none", label: "Proposer les tags en tapant « # »", fn: () => { tags.prefs.suggest = !tags.prefs.suggest; saveTagPrefs(); } },
    ...(tags.undo ? [null, { icon: "undo", label: "Annuler le dernier changement de tags", fn: undoTags }] : []),
  ], at);
}
function tagMenu(k, at) {
  const label = tagLabel(k), name = label.slice(1);
  const n = active(), here = tagsAllowed(n) && !n.readonly && !el.sheet.hidden;
  openMenu([
    { head: label },
    { icon: "edit", label: "Renommer ou fusionner…", key: "F2", fn: () => renameTags([k]) },
    { icon: tags.sel.includes(k) ? "x" : "plus", label: tags.sel.includes(k) ? "Enlever du choix" : "Ajouter au choix", fn: () => pickTag(k, true) },
    ...(here ? [{ icon: "hash", label: "Écrire dans la note", fn: () => insertTag(name) }] : []),
    { icon: "copy", label: "Copier", fn: () => navigator.clipboard.writeText(label).then(() => toast("Tag copié", "ok")).catch(() => toast("Impossible de copier", "error")) },
    null,
    { icon: "trash", label: "Supprimer partout…", key: "Suppr", kind: "danger", fn: () => removeTags([k]) },
  ], at);
}
/** Écrit un tag à l'endroit du curseur (à la fin de la note sinon). */
function insertTag(name) {
  noteToFront();
  const r = state.lastRange;
  if (r && el.editor.contains(r.startContainer)) { el.editor.focus({ preventScroll: true }); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  else placeCaret(el.editor.lastElementChild || el.editor, true);
  getSelection().collapseToEnd();
  const block = blockOf(getSelection().anchorNode);
  const before = block ? textBeforeCaret(block).text : "";
  document.execCommand("insertText", false, (before && !TAG_BEFORE.test(before.slice(-1)) ? " " : "") + "#" + name + " ");
}

/* ---------- filtre de la liste des notes ---------- */

{
  const all = window.visibleNotes;
  window.visibleNotes = function () {
    const list = all();
    if (!tags.sel.length || state.settings.tab !== "notes") return list;
    const ids = new Set(tagDocsWith(tags.sel).map((d) => d.id));
    return list.filter((n) => ids.has(n.id));
  };
  // une note qu'on vient de créer ou d'ouvrir doit se voir dans la liste
  for (const name of ["createNote", "receiveNote"]) {
    const f = window[name];
    window[name] = function (...a) { if (tags.sel.length) setTagSel([]); return f.apply(this, a); };
  }
}
/** Pastille au-dessus de la liste : « #a et #b · 3 notes × ». */
function renderTagPill() {
  let pill = $("tagFilter");
  if (!tags.sel.length) { if (pill) pill.remove(); return; }
  if (!pill) {
    pill = document.createElement("div");
    pill.id = "tagFilter";
    pill.className = "tag-filter";
    pill.innerHTML = `<button type="button" class="tf-open" data-tip="Ouvrir le panneau des tags">${svg("hash")}<span class="tf-names"></span><span class="tf-n"></span></button>
      <button type="button" class="tf-x" data-tip="Enlever le filtre : toutes les notes" aria-label="Enlever le filtre">${svg("x")}</button>`;
    pill.querySelector(".tf-open").addEventListener("click", () => { const p = tagsPanelObj(); if (p && extPanels.shown !== p) extPanelShow(p); });
    pill.querySelector(".tf-x").addEventListener("click", () => { hideTip(); setTagSel([]); });
    el.notes.before(pill);
  }
  pill.querySelector(".tf-names").textContent = tags.sel.map((k) => tagLabel(k).slice(1)).join(" + ");
  const ids = new Set(tagDocsWith(tags.sel).map((d) => d.id));
  const n = state.notes.filter((x) => ids.has(x.id) && !inAnyProject(x)).length;
  pill.querySelector(".tf-n").textContent = `${n} note${n > 1 ? "s" : ""}`;
}

/* ---------- suivre les changements ---------- */

{
  const f = window.setSave;
  window.setSave = function (kind, ...a) { const r = f.call(this, kind, ...a); if (kind === "saved") tagsSoon(); return r; };
}
window.addEventListener("focus", () => tagsSoon(true));
// autre projet ouvert ou fermé : ses fichiers changent la liste (projet.js est chargé après nous)
document.addEventListener("DOMContentLoaded", () => {
  const f = window.renderProject;
  if (typeof f === "function") window.renderProject = function (...a) { const r = f.apply(this, a); if (tags.full && tags.root !== (state.settings.project || null)) tagsSoon(true); return r; };
});

/* ---------- 3. Ctrl+clic et suggestions ---------- */

el.editor.addEventListener("click", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.target.closest("a") || !tagsAllowed() || !document.caretRangeFromPoint) return;
  const r = document.caretRangeFromPoint(e.clientX, e.clientY);
  if (!r || r.startContainer.nodeType !== Node.TEXT_NODE) return;
  const t = editorTags(el.editor, isMdNote(active())).find((x) => x.range.comparePoint(r.startContainer, r.startOffset) === 0);
  if (!t) return;
  e.preventDefault();
  openTagsOn(t.name);
});

const tagPop = document.createElement("div");
tagPop.className = "popover wiki-pop tag-pop";
tagPop.hidden = true;
document.body.appendChild(tagPop);
const tagTyping = { items: [], idx: -1, ctx: null, off: "" };
const TAG_TYPED = new RegExp(`(?:^|[\\p{White_Space}(,;«“])#(\\p{Alphabetic}${TAG_CH}{0,59})$`, "u");
function hideTagPop() { tagPop.hidden = true; tagTyping.ctx = null; }

function checkTagTyping() {
  if (!tags.prefs.suggest || !tagsAllowed()) return hideTagPop();
  const sel = getSelection(), node = sel.anchorNode;
  if (!sel.rangeCount || !sel.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE || !inEditor(node) || closestLink(node)) return hideTagPop();
  const before = node.data.slice(0, sel.anchorOffset);
  const hash = before.lastIndexOf("#");
  const m = hash < 0 || before.length - hash > 80 ? null : before.slice(Math.max(0, hash - 1)).replace(/\u200b/g, "").match(TAG_TYPED);
  // « Échap » : plus de proposition pour ce mot
  if (!m || (tagTyping.off && m[1].startsWith(tagTyping.off))) { if (!m) tagTyping.off = ""; return hideTagPop(); }
  tagTyping.off = "";
  const block = blockOf(node);
  if (block && /^md:(code|front|math|comment)/.test((block.dataset && block.dataset.src) || "")) return hideTagPop();
  const old = tags.stale || !tags.full || tags.root !== (state.settings.project || null);
  if (old && !tags.loading) freshTags().then(() => { if (document.activeElement === el.editor) showTagPop(); });
  showTagPop(m[1]);
}
function showTagPop(typed) {
  const sel = getSelection(), node = sel.anchorNode;
  if (typed === undefined) {
    if (!sel.isCollapsed || !node || node.nodeType !== Node.TEXT_NODE || !inEditor(node)) return;
    const m = node.data.slice(0, sel.anchorOffset).match(TAG_TYPED);
    if (!m || (tagTyping.off && m[1].startsWith(tagTyping.off))) return;
    typed = m[1];
  }
  const q = fold(typed), self = tagKey(typed);
  const rank = (t) => { const f = fold(t.name); return f.startsWith(q) ? 0 : f.includes("/" + q) ? 1 : f.includes(q) ? 2 : 9; };
  const found = [...tagNodes().values()].filter((t) => t.key !== self).map((t) => [rank(t), t]).filter(([r]) => r < 9)
    .sort((a, b) => a[0] - b[0] || b[1].docs.size - a[1].docs.size || a[1].key.localeCompare(b[1].key, "fr")).slice(0, 8);
  if (!found.length) return hideTagPop();
  tagTyping.items = found.map(([, t]) => t.name);
  tagTyping.idx = -1;
  tagTyping.ctx = { node, end: sel.anchorOffset, start: sel.anchorOffset - typed.length, typed };
  tagPop.innerHTML = `<div class="pop-title">Tags<span class="tp-hint">Tab pour choisir</span></div>`
    + found.map(([, t], i) => `<button class="wp-item" data-i="${i}">${svg("hash")}<span>${esc(t.name)}</span><small>${t.docs.size}</small></button>`).join("");
  tagPop.hidden = false;
  const r = sel.getRangeAt(0).getBoundingClientRect();
  const w = tagPop.offsetWidth, h = tagPop.offsetHeight;
  tagPop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + "px";
  tagPop.style.top = (r.bottom + 6 + h > innerHeight ? r.top - h - 6 : r.bottom + 6) + "px";
}
function chooseTag(i) {
  const name = tagTyping.items[i], c = tagTyping.ctx;
  hideTagPop();
  const sel = getSelection();
  if (!name || !c || !c.node.isConnected || !sel.rangeCount || c.node.data.slice(c.start, c.end).replace(/\u200b/g, "") !== c.typed) return;
  const r = document.createRange();
  r.setStart(c.node, c.start);
  r.setEnd(c.node, c.end);
  sel.removeAllRanges();
  sel.addRange(r);
  const next = c.node.data[c.end] || "";
  // écrit comme au clavier : Ctrl+Z l'annule
  document.execCommand("insertText", false, name + (next && TAG_WS.test(next) ? "" : " "));
  hideTagPop();
}
// après coup : lire la sélection pendant l'évènement gênerait un raccourci en cours (« # » + espace = titre)
let tagTypingTimer = null;
el.editor.addEventListener("input", () => { clearTimeout(tagTypingTimer); tagTypingTimer = setTimeout(checkTagTyping, 0); });
el.editor.addEventListener("keydown", (e) => {
  if (tagPop.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  const n = tagTyping.items.length;
  let done = true;
  if (e.key === "ArrowDown") tagTyping.idx = (tagTyping.idx + 1) % n;
  else if (e.key === "ArrowUp") tagTyping.idx = tagTyping.idx <= 0 ? n - 1 : tagTyping.idx - 1;
  else if (e.key === "Tab" && !e.shiftKey) chooseTag(Math.max(0, tagTyping.idx));
  // Entrée ne choisit que si on est descendu dans la liste : un nouveau tag reste facile à écrire
  else if (e.key === "Enter" && tagTyping.idx >= 0) chooseTag(tagTyping.idx);
  else if (e.key === "Escape") { tagTyping.off = tagTyping.ctx ? tagTyping.ctx.typed : ""; hideTagPop(); }
  else { done = false; if (e.key === "Enter" || /^(Arrow|Home|End|Page)/.test(e.key)) hideTagPop(); }
  if (!done) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  tagPop.querySelectorAll(".wp-item").forEach((b, i) => b.classList.toggle("on", i === tagTyping.idx));
}, true);
tagPop.addEventListener("mousedown", (e) => e.preventDefault());
tagPop.addEventListener("click", (e) => { const b = e.target.closest(".wp-item"); if (b) chooseTag(+b.dataset.i); });
document.addEventListener("mousedown", (e) => { if (!tagPop.hidden && !tagPop.contains(e.target)) hideTagPop(); });
el.editor.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== el.editor) hideTagPop(); }, 100));
el.page.addEventListener("scroll", hideTagPop, { passive: true });

/* ---------- 4. renommer, fusionner, supprimer partout ---------- */

const tagPlural = (n, one, many = one + "s") => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;
/** « 3 notes et 2 fichiers du projet (12 tags) » */
function tagCount(r) {
  const parts = [];
  if (r.notes) parts.push(tagPlural(r.notes, "note"));
  if (r.files) parts.push(tagPlural(r.files, "fichier du projet", "fichiers du projet"));
  return parts.length ? `${parts.join(" et ")} (${tagPlural(r.tags, "tag écrit", "tags écrits")})` : "";
}
const tagSkipped = (r) => (r.skipped || []).slice(0, 4).map((s) => `<li>${esc(fileName(s.path))} : ${esc(s.why)}</li>`).join("") + ((r.skipped || []).length > 4 ? `<li>et ${r.skipped.length - 4} de plus</li>` : "");
const tagArgs = (from, to, opts = {}) => ({ root: state.settings.project || null, from, to, subs: opts.subs !== false, keepWord: !!opts.keepWord });

/** Aperçu dans la fenêtre : essai à blanc du changement, `args()` renvoyant null si rien n'est possible. */
function tagPreview(d, args) {
  const box = d.querySelector(".tg-preview"), go = d.querySelector(".d-actions .btn:last-child");
  let seq = 0, timer = null;
  const run = async () => {
    const mine = ++seq, a = args();
    if (!a) { box.innerHTML = ""; go.disabled = true; return; }
    box.textContent = "Recherche des notes touchées…";
    go.disabled = true;
    try {
      const r = await invoke("tags_replace", { ...a, dry: true });
      if (mine !== seq) return;
      const n = tagCount(r);
      box.innerHTML = (n ? `À modifier : <b>${esc(n)}</b>. Le reste du texte ne change pas.` : "Rien à changer : ce tag n'est écrit nulle part ainsi.")
        + (r.skipped && r.skipped.length ? `<div class="tg-skip">Laissés tels quels :<ul>${tagSkipped(r)}</ul></div>` : "");
      go.disabled = !n;
    } catch (e) { if (mine === seq) box.innerHTML = `<span class="tg-bad">${esc(String(e))}</span>`; }
  };
  return { now: run, soon() { seq++; go.disabled = true; clearTimeout(timer); timer = setTimeout(run, 250); } };
}

async function renameTags(from) {
  from = [...from];
  if (!from.length) return;
  await flush();
  const nodes = tagNodes(), names = from.map((k) => (nodes.get(k) || { name: k }).name);
  const several = from.length > 1;
  const subs = [...nodes.keys()].filter((k) => from.some((f) => k.startsWith(f + "/"))).length;
  let value = names[0];
  const clean = (t) => t.trim().replace(/^#+/, "").replace(/\p{White_Space}+/gu, "-").replace(/\/+$/, "");
  const res = await modal({
    className: "tags-dialog",
    html: `<h3>${svg(several ? "merge" : "edit")}<span>${several ? "Fusionner des tags" : "Renommer ou fusionner un tag"}</span></h3>
      <p>${several ? `${names.map((n) => `<b>#${esc(n)}</b>`).join(", ")} deviennent un seul tag, partout.` : `<b>#${esc(names[0])}</b> change de nom dans toutes tes notes${state.settings.project ? " et dans les fichiers du projet ouvert" : ""}.`}
      ${subs ? `${subs > 1 ? `Ses ${subs} sous-tags suivent` : "Son sous-tag suit"}.` : ""}</p>
      <label class="field"><span>Nouveau nom <em>— un nom qui existe déjà : les deux tags sont fusionnés</em></span><input class="tg-new" type="text" list="tagNames" maxlength="100" autocomplete="off" spellcheck="false"></label>
      <datalist id="tagNames"></datalist>
      <div class="tg-note"></div><div class="tg-preview"></div>`,
    focus: ".tg-new",
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: several ? "Fusionner" : "Renommer", kind: "primary", value: true, primary: true }],
    build: (d) => {
      const input = d.querySelector(".tg-new"), note = d.querySelector(".tg-note");
      input.value = value;
      d.querySelector("datalist").append(...[...nodes.values()].slice(0, 500).map((t) => Object.assign(document.createElement("option"), { value: t.name })));
      setTimeout(() => {
        const preview = tagPreview(d, () => (tagValid(value) && (several || value !== names[0]) ? tagArgs(from, value) : null));
        const check = () => {
          value = clean(input.value);
          const bad = !!value && !tagValid(value);
          const target = nodes.get(tagKey(value));
          input.classList.toggle("bad", bad);
          note.textContent = bad ? "Lettres, chiffres, « - », « _ » et « / » (sous-tag) seulement, sans espace, et pas seulement des chiffres."
            : target && !from.includes(target.key) ? `#${target.name} existe déjà (${tagPlural(target.docs.size, "note")}) : les tags seront fusionnés.`
              : value && value !== input.value.trim().replace(/^#+/, "") ? `Nom écrit : #${value}` : "";
          note.classList.toggle("tg-bad", bad);
          if (bad || !value || (!several && value === names[0])) preview.now(); else preview.soon();
        };
        input.addEventListener("input", check);
        check();
      }, 0);
    },
    validate: (d, ok) => !ok || !d.querySelector(".d-actions .btn:last-child").disabled,
  });
  if (!res.value) return;
  await changeTags(tagArgs(from, value), several ? `Tags fusionnés en #${value}` : `#${names[0]} renommé en #${value}`, [tagKey(value)]);
}

async function removeTags(from) {
  from = [...from];
  if (!from.length) return;
  await flush();
  const nodes = tagNodes(), names = from.map((k) => (nodes.get(k) || { name: k }).name);
  const subs = [...nodes.keys()].filter((k) => from.some((f) => k.startsWith(f + "/"))).length;
  const opts = { subs: true, keepWord: false };
  const label = names.map((n) => "#" + n).join(", ");
  const res = await modal({
    className: "tags-dialog",
    html: `<h3>${svg("trash")}<span>Supprimer ${from.length > 1 ? "ces tags" : "ce tag"} partout ?</span></h3>
      <p><b>${esc(label)}</b> ${from.length > 1 ? "sont enlevés" : "est enlevé"} de toutes tes notes${state.settings.project ? " et des fichiers du projet ouvert" : ""}. Les notes, elles, restent.</p>
      <div class="tg-how" role="radiogroup" aria-label="Que retirer ?">
        <label><input type="radio" name="tgHow" value="all" checked><span><b>Retirer le tag entier</b><small>« Acheter du pain ${esc("#" + names[0])} » devient « Acheter du pain »</small></span></label>
        <label><input type="radio" name="tgHow" value="word"><span><b>Garder le mot, sans le « # »</b><small>« ${esc("#" + names[0])} » devient « ${esc(names[0])} » dans le texte</small></span></label>
        ${subs ? `<label class="tg-subs"><input type="checkbox" checked><span><b>Aussi ${subs > 1 ? `ses ${subs} sous-tags` : "son sous-tag"}</b></span></label>` : ""}
      </div><div class="tg-preview"></div>`,
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Supprimer", kind: "danger-solid", value: true, primary: true }],
    build: (d) => setTimeout(() => {
      const preview = tagPreview(d, () => tagArgs(from, null, opts));
      d.querySelector(".tg-how").addEventListener("change", () => {
        opts.keepWord = d.querySelector('input[value="word"]').checked;
        const s = d.querySelector(".tg-subs input");
        opts.subs = !s || s.checked;
        preview.now();
      });
      preview.now();
    }, 0),
    validate: (d, ok) => !ok || !d.querySelector(".d-actions .btn:last-child").disabled,
  });
  if (!res.value) return;
  await changeTags(tagArgs(from, null, opts), `${label} supprimé${from.length > 1 ? "s" : ""}`, []);
}

/** Voile pendant l'écriture : on ne tape pas dans une note en train d'être réécrite. */
async function tagsBusy(text, job) {
  const back = document.createElement("div");
  back.className = "backdrop open tags-busy";
  back.innerHTML = `<div class="dialog"><p>${svg("hash")}<span>${esc(text)}</span></p></div>`;
  const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
  document.addEventListener("keydown", stop, true);
  if (document.activeElement) document.activeElement.blur();
  el.modalRoot.appendChild(back);
  try { await flush(); return await job(); } finally { document.removeEventListener("keydown", stop, true); back.remove(); }
}
/** Notes réécrites par le Rust : reprises dans l'interface. */
function tagsApplied(r) {
  for (const n of r.changed || []) {
    if (!state.notes.some((x) => x.id === n.id)) continue;
    upsert(n);
    if (n.id === state.activeId && !el.sheet.hidden) {
      const top = el.page.scrollTop;
      renderNote(n, false);
      el.page.scrollTop = top;
    }
  }
  renderList();
  markActiveCard();
}
async function changeTags(args, done, sel) {
  try {
    const r = await tagsBusy("Changement des tags dans tes notes…", () => invoke("tags_replace", { ...args, dry: false }));
    tagsApplied(r);
    if (tags.sel.length) tags.sel = sel;
    tags.undo = r.notes + r.files > 0;
    const left = r.skipped && r.skipped.length ? ` ${tagPlural(r.skipped.length, "fichier laissé tel quel", "fichiers laissés tels quels")} (${r.skipped.slice(0, 2).map((s) => fileName(s.path)).join(", ")}${r.skipped.length > 2 ? "…" : ""}).` : "";
    toast(`${done} : ${tagCount(r) || "rien à changer"}.${left}`, "ok", tags.undo ? { label: "Annuler", fn: undoTags } : null);
    // le temps de lire et de changer d'avis
    const t = el.toasts.lastElementChild;
    if (t && tags.undo) { t.dispatchEvent(new Event("mouseenter")); setTimeout(() => t.dispatchEvent(new Event("mouseleave")), 10000); }
  } catch (e) { toast(String(e), "error"); }
  await loadTags(true);
}
async function undoTags() {
  if (!tags.undo) return;
  tags.undo = false;
  try {
    const r = await tagsBusy("Annulation…", () => invoke("tags_undo"));
    tagsApplied(r);
    const left = r.skipped || [];
    if (left.length) toast(`Tags remis comme avant, sauf ${tagPlural(left.length, "fichier", "fichiers")} : ${left.slice(0, 3).map((s) => `${fileName(s.path)} (${s.why})`).join(", ")}${left.length > 3 ? "…" : ""}`, "info");
    else toast("Tags remis comme avant.", "ok");
  } catch (e) { toast(String(e), "error"); }
  await loadTags(true);
}

/* ---------- boutons, raccourci, palette ---------- */

for (const box of [document.querySelector("#paneNotes .list-head"), document.querySelector("#paneProject .proj-actions")]) {
  if (!box) continue;
  const b = document.createElement("button");
  b.type = "button";
  b.className = "mini-btn tags-btn";
  b.dataset.tip = "Tags des notes (Ctrl+Maj+G)";
  b.setAttribute("aria-label", "Tags des notes");
  b.innerHTML = svg("hash");
  b.addEventListener("click", toggleTagsPanel);
  if (box.classList.contains("list-head")) box.insertBefore(b, $("btnSort")); else box.insertBefore(b, $("projGraph"));
}
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.repeat || (e.key.toLowerCase() !== "g" && e.code !== "KeyG")) return;
  if (document.querySelector(".tour, .backdrop")) return;
  e.preventDefault();
  e.stopPropagation();
  toggleTagsPanel();
}, true);
BUILTIN_COMMANDS.push(
  ["tags", "Tags des notes (Ctrl+Maj+G)", () => toggleTagsPanel()],
  ["tags-annuler", "Annuler le dernier changement de tags", () => (tags.undo ? undoTags() : toast("Aucun changement de tags à annuler.", "info"))],
);
SHORTCUTS.push(["Ctrl + Maj + G", "Panneau des tags"], ["# puis une lettre", "Tag (les tags existants sont proposés)"], ["Ctrl + clic sur un #tag", "Notes qui portent ce tag"]);
