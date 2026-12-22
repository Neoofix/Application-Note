"use strict";
/* ================== Partage et export avancés ==================
 * Fenêtre « Exporter » d'une note (PDF soigné avec aperçu, Word, RTF, HTML, Markdown, texte),
 * export d'un projet entier (un seul document, ou petit site web statique écrit par Rust),
 * « Copier pour Discord », « Copier en Markdown », « Copier en HTML ».
 * S'appuie sur notes-plus.js : PAGE_CSS, noteBodyHtml, noteHtml, noteById, printRoot, blocksHtml.
 */

const EXPORT_FORMATS = [
  ["pdf", "PDF soigné", "Mise en page propre, en-tête, numéros de page, sommaire : fenêtre d'impression"],
  ["docx", "Word (.docx)", "Nouveau document : titres, gras, couleurs, listes, tableaux, liens"],
  ["html", "Page web (.html)", "Garde la mise en forme ; s'ouvre dans un navigateur"],
  ["md", "Markdown (.md)", "Lisible partout : Obsidian, GitHub…"],
  ["rtf", "Texte enrichi (.rtf)", "WordPad, LibreOffice, Pages…"],
  ["txt", "Texte de Notes (.txt)", "Avec les marqueurs de mise en forme de Notes"],
  ["brut", "Texte brut (.txt)", "Sans aucune mise en forme"],
];
const PDF_DEFAULTS = { toc: true, header: true, pages: true };
const DISCORD_MAX = 2000;

function pdfOptions() {
  try { return { ...PDF_DEFAULTS, ...JSON.parse(localStorage.getItem("notes.export.pdf") || "{}") }; } catch { return { ...PDF_DEFAULTS }; }
}
function dateLongue(d = new Date()) {
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
}
/** Texte entre guillemets dans une règle CSS. « < » est codé : « </style> » dans un titre fermerait la feuille. */
const cssString = (s) => `"${String(s).replace(/[\\"]/g, "\\$&").replace(/[\r\n\f]+/g, " ").replace(/</g, "\\3c ")}"`;

/* ---------- titres d'une note (pour le sommaire) ---------- */
/** Niveau de titre d'un bloc (1 à 4), ou 0 : ligne en gras et en grande taille (titres de Notes : 32/26/22/18). */
function headingLevel(b) {
  if (!b || b.kind !== "p" || b.lock || (b.src && !/^md:/.test(b.src) && !/^d:/.test(b.src))) return 0;
  if (/^md:(code|quote|hr)/.test(b.src || "")) return 0;
  const runs = (b.runs || []).filter((r) => r.text && r.text.trim());
  if (!runs.length || !runs.every((r) => r.b && (r.size || 0) >= 18)) return 0;
  const size = Math.max(...runs.map((r) => r.size));
  return size >= 30 ? 1 : size >= 24 ? 2 : size >= 20 ? 3 : 4;
}

/**
 * Corps HTML d'une note pour l'export : titres repérés (ancres pour le sommaire),
 * liens [[…]] confiés à `wiki(nom)` (adresse, ou null = simple texte souligné).
 * Renvoie { html, headings: [{ level, text, id }] }.
 */
function exportBody(n, { prefix = "t", wiki = () => null, rendus = true } = {}) {
  if (isPlainNote(n)) return { html: noteBodyHtml(n), headings: [] };
  const headings = [];
  const blocks = (n.blocks || []).map((b, i) => {
    const level = headingLevel(b);
    if (!level) return b;
    const id = `${prefix}-${headings.length + 1}`;
    headings.push({ level, text: runsText(b.runs).trim(), id });
    return { ...b, src: `h:${level}:${id}` };
  });
  const box = document.createElement("div");
  box.innerHTML = blocksHtml(blocks);
  box.querySelectorAll('[data-src^="h:"]').forEach((d) => {
    const [, level, id] = d.dataset.src.split(":");
    const h = document.createElement("h" + Math.min(6, +level + 1));
    h.id = id;
    h.className = "ex-h";
    if (d.style.textAlign) h.style.textAlign = d.style.textAlign;
    h.append(...d.childNodes);
    d.replaceWith(h);
  });
  box.querySelectorAll('a[href^="wiki:"]').forEach((a) => {
    let name = a.getAttribute("href").slice(5);
    try { name = decodeURIComponent(name); } catch { /* « % » dans le nom d'une note (« Remise 50 % ») : gardé tel quel */ }
    name = name.split("#")[0].trim();
    const href = wiki(name);
    if (href) { a.setAttribute("href", href); a.classList.add("wiki"); return; }
    const u = document.createElement("u");
    u.append(...a.childNodes);
    a.replaceWith(u);
  });
  box.querySelectorAll("[data-src]").forEach((x) => { if (!x.dataset.src.startsWith("md:")) x.removeAttribute("data-src"); });
  // images et tâches (images.js, taches.js)
  if (typeof exportImages === "function") exportImages(box, n);
  if (typeof exportTasks === "function") exportTasks(box);
  // schémas et formules (rendus.js), préparés par prepareRendus
  if (rendus && typeof exportRendus === "function" && (n.md || isMdNote(n))) exportRendus(box);
  return { html: box.innerHTML, headings };
}
function tocHtml(headings, title = "Sommaire") {
  if (!headings.length) return "";
  const min = Math.min(...headings.map((h) => h.level));
  return `<nav class="ex-toc"><div class="ex-toc-t">${esc(title)}</div><ol>${headings.map((h) =>
    `<li class="l${h.level - min + 1}"><a href="#${esc(h.id)}">${esc(h.text || "Sans titre")}</a></li>`).join("")}</ol></nav>`;
}

/* ---------- mise en page (impression, aperçu, HTML) ---------- */
const EX_CSS = `${PAGE_CSS}
h1.titre{margin-bottom:6px}.ex-meta{color:#77736b;font-size:13px;margin:0 0 24px}
.ex-h{margin:1em 0 .35em;line-height:1.3;font-weight:inherit}
.ex-toc{border:1px solid #ddd8cc;border-radius:8px;padding:12px 18px;margin:0 0 28px}
.ex-toc-t{font-weight:700;margin-bottom:6px}.ex-toc ol{list-style:none;margin:0;padding:0}
.ex-toc li{margin:2px 0}.ex-toc a{text-decoration:none}.ex-toc .l2{padding-left:18px}.ex-toc .l3{padding-left:36px}.ex-toc .l4{padding-left:54px}
.ex-toc .ex-dir{font-weight:600;color:#55524b;margin-top:8px}
.ex-note+.ex-note{margin-top:40px}.ex-path{color:#8a867d;font-size:12px;margin:-2px 0 18px}
pre{white-space:pre-wrap}`;

/** Règle @page : en-tête (titre, date) et pied (numéro de page) dans les marges de la feuille. */
function pageRule(title, o) {
  const box = (pos, content) => `@${pos}{content:${content};font:9pt "Segoe UI",system-ui,sans-serif;color:#77736b}`;
  let r = "@page{margin:20mm 16mm 18mm;";
  if (o.header) r += box("top-left", cssString(title)) + box("top-right", cssString(dateLongue()));
  if (o.pages) r += box("bottom-center", `"Page " counter(page) " sur " counter(pages)`);
  return r + "}";
}

/** Styles des schémas et des formules (rendus.js), si la page en contient. */
const rendusCss = (html) => (typeof rdExportCss === "function" ? rdExportCss(html) : "");

/** Document HTML complet (fichier .html, aperçu). `paper` = aperçu façon feuille. */
function exportDocument(title, inner, { paper = false, o = {} } = {}) {
  const head = paper && o.header ? `<div class="ex-pg-head"><span>${esc(title)}</span><span>${esc(dateLongue())}</span></div>` : "";
  const foot = paper && o.pages ? `<div class="ex-pg-foot">Page 1</div>` : "";
  const paperCss = paper ? `html{background:#8c8a85}body{margin:18px auto;padding:34px 40px;box-shadow:0 2px 14px rgba(0,0,0,.35);min-height:900px;max-width:680px;font-size:14px}
.ex-pg-head{display:flex;justify-content:space-between;color:#8a867d;font-size:11px;margin:-18px 0 22px;border-bottom:1px solid #eee;padding-bottom:6px}
.ex-pg-foot{text-align:center;color:#8a867d;font-size:11px;margin-top:40px}` : "";
  return `<!DOCTYPE html>\n<html lang="fr">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="generator" content="Notes (Neoofix)">\n<title>${esc(title)}</title>\n<style>${EX_CSS}${paperCss}${rendusCss(inner)}</style>\n</head>\n<body>\n${head}${inner}${foot}\n</body>\n</html>\n`;
}
function noteInner(n, o, extra = {}) {
  const title = n.title.trim() || "Sans titre";
  const { html, headings } = exportBody(n, extra);
  return `<h1 class="titre">${esc(title)}</h1><p class="ex-meta">${esc(dateLongue())}</p>${o.toc ? tocHtml(headings) : ""}<div class="note">${html}</div>`;
}

/** Imprime (ou « Enregistrer au format PDF ») un contenu préparé, avec la mise en page choisie. */
function printPretty(title, inner, o) {
  closeMenu();
  printRoot.innerHTML = `<style>@media print{${(EX_CSS + (/class="rd-/.test(inner) ? RD_EXPORT_CSS : "")).replace(/body\{[^}]*\}/, "")}.ex-break{break-before:page}}${pageRule(title, o)}</style>${inner}`;
  const old = document.title;
  document.title = title || "Note"; // nom proposé pour le PDF
  document.documentElement.classList.add("printing");
  try { window.print(); } finally {
    setTimeout(() => {
      document.documentElement.classList.remove("printing");
      document.title = old;
      printRoot.replaceChildren();
    }, 500);
  }
}
/** Ctrl+P et « Imprimer ou PDF » : mise en page soignée avec les derniers réglages. */
function printNotePretty(n, o = pdfOptions()) {
  printPretty(n.title.trim() || "Note", noteInner(n, o), o);
}

/* ---------- presse-papiers ---------- */
async function copyPlain(text, what) {
  try { await navigator.clipboard.writeText(text); toast(what, "ok"); }
  catch { toast("Impossible de copier dans le presse-papiers.", "error"); }
}
/** Copie riche : HTML (Word, Gmail, Outlook…) et texte simple. */
async function copyRich(html, text, what) {
  try {
    if (!window.ClipboardItem || !navigator.clipboard.write) throw new Error("ancien");
    await navigator.clipboard.write([new ClipboardItem({
      "text/html": new Blob([html], { type: "text/html" }),
      "text/plain": new Blob([text], { type: "text/plain" }),
    })]);
    toast(what, "ok");
  } catch {
    // repli : copie d'une sélection
    const tmp = document.createElement("div");
    tmp.style.cssText = "position:fixed;left:-9999px;top:0;white-space:pre-wrap";
    tmp.innerHTML = html;
    document.body.appendChild(tmp);
    const r = document.createRange(); r.selectNodeContents(tmp);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    const ok = document.execCommand("copy");
    sel.removeAllRanges(); tmp.remove();
    toast(ok ? what : "Impossible de copier dans le presse-papiers.", ok ? "ok" : "error");
  }
}
async function copyNoteMarkdown(n) {
  try {
    const md = isPlainNote(n) ? blocksText(n.blocks) : await invoke("blocks_to_md", { blocks: n.blocks || [] });
    await copyPlain(md, "Markdown copié");
  } catch (e) { toast(String(e), "error"); }
}
function copyNoteHtml(n) {
  const { html } = exportBody(n, { rendus: false }); // Word et les messageries : le texte des schémas et formules
  const title = esc(n.title.trim() || "Sans titre");
  return copyRich(`<h1>${title}</h1>${html}`, `${n.title.trim()}\n\n${blocksText(n.blocks)}`, "HTML copié : colle-le dans Word, un e-mail…");
}

/* ---------- Discord ---------- */
/** Échappe ce que Discord prendrait pour de la mise en forme. */
const discordEsc = (t) => t.replace(/[\\*_~`|]/g, "\\$&");
/** Début de ligne qui deviendrait un titre, une citation ou une liste. */
const discordLineEsc = (t) => t.replace(/^(\s*)([#>-])/, "$1\\$2").replace(/^(\s*\d+)\.(\s)/, "$1\\.$2");
function discordRuns(runs, inHeading = false) {
  let out = "";
  for (const r of runs || []) {
    if (!r.text) continue;
    const m = r.text.match(/^(\s*)([\s\S]*?)(\s*)$/);
    let [, lead, core, trail] = m;
    if (!core) { out += r.text; continue; }
    core = discordEsc(core);
    const link = r.link && !r.link.startsWith("wiki:") ? r.link : null;
    if (link) core = r.text.trim() === link ? link : `[${core.replace(/[[\]]/g, "\\$&")}](<${link}>)`;
    let mark = "";
    if (r.b && !inHeading) mark += "**";
    if (r.i) mark += "*";
    core = mark + core + [...mark].reverse().join("");
    if (r.u) core = `__${core}__`;
    out += lead + core + trail;
  }
  return out;
}
/** Texte aligné d'un tableau, pour un bloc de code. */
function tableText(rows) {
  const cells = (rows || []).map((row) => row.map((c) => runsText(c).replace(/\s+/g, " ").trim()));
  const cols = Math.max(0, ...cells.map((r) => r.length));
  const w = Array.from({ length: cols }, (_, i) => Math.max(1, ...cells.map((r) => (r[i] || "").length)));
  const line = (r) => w.map((n, i) => (r[i] || "").padEnd(n)).join(" | ").trimEnd();
  const out = cells.map(line);
  if (out.length > 1) out.splice(1, 0, w.map((n) => "-".repeat(n)).join("-+-"));
  return out.join("\n");
}
/** Morceaux de message Discord : un par ligne, ou un par bloc de code / tableau (jamais coupés en deux). */
function discordChunks(n) {
  if (isPlainNote(n)) return [{ code: true, lang: noteExt(n) || "", text: blocksText(n.blocks).replace(/```/g, "`\u200b``") }];
  const chunks = [];
  let num = 0;
  const blocks = n.blocks || [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.kind !== "ol") num = 0;
    const src = b.src || "";
    if (b.kind === "table") { chunks.push({ code: true, lang: "", text: tableText(b.rows) }); continue; }
    if (src.startsWith("md:code")) {
      const lines = [];
      while (i < blocks.length && (blocks[i].src || "").startsWith("md:code") && blocks[i].src === src) lines.push(runsText(blocks[i++].runs));
      i--;
      chunks.push({ code: true, lang: src.split(":")[2] || "", text: lines.join("\n").replace(/```/g, "`\u200b``") });
      continue;
    }
    if (src === "md:hr") { chunks.push({ text: "───────────────" }); continue; }
    if (b.kind === "img") { chunks.push({ text: `🖼️ ${discordLineEsc(b.alt || fileName(b.img || "") || "image")}` }); continue; }
    if (b.kind === "task") { chunks.push({ text: `${b.checked ? "☑" : b.doing ? "◐" : "☐"} ` + discordLineEsc(discordRuns(b.runs)) }); continue; }
    if (b.lock) continue;
    const level = headingLevel(b);
    let line;
    if (level) line = "#".repeat(Math.min(3, level)) + " " + discordRuns(b.runs, true).trim();
    else line = discordLineEsc(discordRuns(b.runs));
    if (b.kind === "ul") line = "- " + line;
    else if (b.kind === "ol") line = `${++num}. ` + line;
    if (src === "md:quote") line = "> " + line;
    chunks.push({ text: line });
  }
  // pas de lignes vides en double
  return chunks.filter((c, k, a) => c.code || c.text.trim() || (k > 0 && (a[k - 1].code || a[k - 1].text.trim())));
}
const fence = (c) => "```" + c.lang + "\n" + c.text + "\n```";
/** Découpe en messages de 2 000 caractères au plus, aux limites des lignes (blocs de code refermés et rouverts). */
function discordMessages(n) {
  const pieces = [];
  for (const c of discordChunks(n)) {
    const whole = c.code ? fence(c) : c.text;
    if (whole.length <= DISCORD_MAX) { pieces.push(whole); continue; }
    if (c.code) {
      // bloc de code trop long : plusieurs blocs
      const room = DISCORD_MAX - c.lang.length - 8;
      let cur = [];
      for (const l of c.text.split("\n")) {
        for (let k = 0; k < Math.max(1, l.length); k += room) {
          const part = l.slice(k, k + room);
          if ((cur.join("\n") + "\n" + part).length > room) { pieces.push(fence({ ...c, text: cur.join("\n") })); cur = []; }
          cur.push(part);
        }
      }
      if (cur.length) pieces.push(fence({ ...c, text: cur.join("\n") }));
    } else {
      // très longue ligne : coupée aux espaces
      let rest = whole;
      while (rest.length > DISCORD_MAX) {
        let cut = rest.lastIndexOf(" ", DISCORD_MAX);
        if (cut < DISCORD_MAX / 2) cut = DISCORD_MAX;
        pieces.push(rest.slice(0, cut));
        rest = rest.slice(cut).trimStart();
      }
      if (rest) pieces.push(rest);
    }
  }
  const msgs = [];
  let cur = "";
  for (const p of pieces) {
    if (cur && (cur + "\n" + p).length > DISCORD_MAX) { msgs.push(cur.trimEnd()); cur = ""; }
    cur = cur ? cur + "\n" + p : p;
  }
  if (cur.trim()) msgs.push(cur.trimEnd());
  return msgs.filter((m) => m.trim());
}
function copyForDiscord(n) {
  const title = n.title.trim();
  const msgs = discordMessages(n);
  // titre de la note en haut, sauf si la note commence déjà par un titre
  if (title && !(msgs[0] || "").startsWith("# ")) {
    const head = `# ${discordEsc(title)}`;
    if (msgs.length && msgs[0].length + head.length + 1 <= DISCORD_MAX) msgs[0] = `${head}\n${msgs[0]}`;
    else msgs.unshift(head);
  }
  if (!msgs.length) { toast("La note est vide.", "error"); return; }
  if (msgs.length === 1) { copyPlain(msgs[0], `Copié pour Discord (${msgs[0].length} caractères)`); return; }
  modal({
    className: "discord-dialog",
    html: `<h3>Copier pour Discord</h3><p>La note dépasse ${DISCORD_MAX.toLocaleString("fr-FR")} caractères, la limite d'un message Discord : elle est découpée en <b>${msgs.length} messages</b>. Copie-les et envoie-les un par un, dans l'ordre.</p><div class="dsc-list"></div>`,
    build: (d) => {
      const list = d.querySelector(".dsc-list");
      msgs.forEach((m, k) => {
        const row = document.createElement("div");
        row.className = "dsc-msg";
        row.innerHTML = `<div class="dsc-head"><b>Message ${k + 1} sur ${msgs.length}</b><span class="dsc-count">${m.length} / ${DISCORD_MAX}</span><button class="btn dsc-copy">${svg("copy")}Copier</button></div><pre class="dsc-text"></pre>`;
        row.querySelector(".dsc-text").textContent = m;
        row.querySelector(".dsc-copy").addEventListener("click", async (e) => {
          await copyPlain(m, `Message ${k + 1} copié`);
          e.currentTarget.classList.add("done");
          e.currentTarget.innerHTML = `${svg("check")}Copié`;
        });
        list.appendChild(row);
      });
    },
    actions: [{ label: "Fermer", kind: "primary", value: false, primary: true }],
  });
}

/* ---------- fenêtre « Exporter » d'une note ---------- */
async function openExport(id = state.activeId) {
  if (!id) return;
  const n = await noteById(id);
  if (!n || !isRich(n)) return;
  closeMenu();
  if (typeof loadNoteImages === "function") await loadNoteImages(n); // images lues pour l'aperçu, le PDF et le HTML
  if (typeof prepareRendus === "function") await prepareRendus([n]);
  const title = n.title.trim() || "Sans titre";
  let last = localStorage.getItem("notes.export") || "pdf";
  if (!EXPORT_FORMATS.some(([k]) => k === last)) last = "pdf";
  const o = pdfOptions();
  const project = state.settings.project;
  const res = await modal({
    className: "export-dialog ex-dialog",
    html: `<h3>Exporter « ${esc(title)} »</h3><p>Crée une copie de la note dans un autre format, ou copie-la pour la coller ailleurs. La note elle-même ne change pas.</p>
      <div class="ex-cols">
        <div class="np-choices ex-formats" role="radiogroup">${EXPORT_FORMATS.map(([k, label, help]) => `<label class="np-choice"><input type="radio" name="npfmt" value="${k}"${k === last ? " checked" : ""}><span><b>${esc(label)}</b><small>${esc(help)}</small></span></label>`).join("")}</div>
        <div class="ex-side">
          <div class="ex-pdf">
            <label class="d-check"><input type="checkbox" data-o="toc"${o.toc ? " checked" : ""}><span>Sommaire cliquable des titres</span></label>
            <label class="d-check"><input type="checkbox" data-o="header"${o.header ? " checked" : ""}><span>En-tête : titre et date</span></label>
            <label class="d-check"><input type="checkbox" data-o="pages"${o.pages ? " checked" : ""}><span>Numéros de page</span></label>
            <p class="ex-hint">Dans la fenêtre d'impression, choisis <b>« Enregistrer au format PDF »</b> : les liens et le sommaire restent cliquables (« Microsoft Print to PDF » les perd).</p>
          </div>
          <div class="ex-preview"><div class="ex-preview-t">Aperçu</div><iframe sandbox="" title="Aperçu de l'export"></iframe></div>
          <p class="ex-other"></p>
        </div>
      </div>
      <div class="ex-copy">
        <span class="ex-copy-t">Copier :</span>
        <button class="btn" data-copy="discord">${svg("copy")}Pour Discord</button>
        <button class="btn" data-copy="md">${svg("copy")}En Markdown</button>
        <button class="btn" data-copy="html">${svg("copy")}En HTML</button>
        ${project ? `<button class="btn ghost ex-proj" data-copy="project">${svg("folder")}Exporter tout le projet…</button>` : ""}
      </div>`,
    build: (d) => {
      const frame = d.querySelector("iframe");
      const opts = () => Object.fromEntries([...d.querySelectorAll("[data-o]")].map((c) => [c.dataset.o, c.checked]));
      const OTHER = {
        docx: "Un document Word tout neuf est créé : titres, gras, italique, souligné, couleurs, tailles, listes, tableaux et liens web. Les liens [[…]] deviennent du texte simple.",
        md: "Les couleurs, tailles et polices n'existent pas en Markdown : elles sont retirées.",
        rtf: "Format ancien mais lu partout ; les tableaux simples sont gardés.",
        txt: "Le format des fichiers .txt de Notes (marqueurs **gras**, [COULEUR:…]…).",
        brut: "Seulement le texte, sans aucune mise en forme.",
      };
      const update = () => {
        const fmt = (d.querySelector("input[name=npfmt]:checked") || {}).value;
        const pdf = fmt === "pdf", html = fmt === "html";
        d.querySelector(".ex-pdf").hidden = !pdf;
        d.querySelector(".ex-preview").hidden = !(pdf || html);
        d.querySelector(".ex-other").textContent = OTHER[fmt] || "";
        d.querySelector(".ex-other").hidden = !OTHER[fmt];
        const go = d.querySelector(".d-actions .btn.primary");
        if (go) go.textContent = pdf ? "Imprimer / PDF…" : "Exporter…";
        if (pdf || html) {
          const oo = pdf ? opts() : { toc: false };
          frame.srcdoc = exportDocument(title, noteInner(n, oo), { paper: pdf, o: oo });
        }
      };
      d.addEventListener("change", update);
      d.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () => {
        const what = b.dataset.copy;
        if (what === "discord") copyForDiscord(n);
        else if (what === "md") copyNoteMarkdown(n);
        else if (what === "html") copyNoteHtml(n);
        else if (what === "project") { d.querySelector(".d-actions .btn").click(); setTimeout(() => exportProject(project), 260); }
      }));
      requestAnimationFrame(update);
    },
    focus: "input:checked",
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Exporter…", kind: "primary", value: true, primary: true }],
  });
  if (!res.value) return;
  const d = res.dialog;
  const fmt = (d.querySelector("input[name=npfmt]:checked") || {}).value || "pdf";
  localStorage.setItem("notes.export", fmt);
  if (fmt === "pdf") {
    const oo = Object.fromEntries([...d.querySelectorAll("[data-o]")].map((c) => [c.dataset.o, c.checked]));
    localStorage.setItem("notes.export.pdf", JSON.stringify(oo));
    setTimeout(() => printNotePretty(n, oo), 260);
    return;
  }
  try {
    const html = fmt === "html" ? exportDocument(title, noteInner(n, { toc: false })) : null;
    const path = await invoke("export_note", { title: n.title, blocks: n.blocks || [], format: fmt, html });
    if (path) toast(`Exporté : ${fileName(path)}`, "ok", { label: "Afficher", fn: () => invoke("show_in_folder", { path }) });
  } catch (e) { toast(String(e), "error"); }
}

/* ---------- export d'un projet entier ---------- */
const PROJECT_EXPORTS = [
  ["site", "Site web", "Un dossier avec une page par note, liens [[…]] entre les pages, sommaire avec l'arborescence, images copiées"],
  ["pdf", "Un seul PDF", "Toutes les notes à la suite, dans l'ordre de l'arbre, avec un sommaire (fenêtre d'impression)"],
  ["html", "Une seule page web (.html)", "Toutes les notes dans un fichier, avec un sommaire cliquable"],
];
const noExt = (rel) => rel.replace(/\.[^./]+$/, "");
const encPath = (rel) => rel.split("/").map(encodeURIComponent).join("/");

/** Retrouve la note visée par [[Nom]] : chemin relatif, sinon nom du fichier (sans les majuscules). */
function wikiResolver(notes) {
  const byPath = new Map(), byName = new Map();
  for (const x of notes) {
    byPath.set(noExt(x.rel).toLowerCase(), x);
    const name = noExt(x.rel.split("/").pop()).toLowerCase();
    if (!byName.has(name)) byName.set(name, x);
  }
  return (name) => {
    const k = name.replace(/\\/g, "/").replace(/\.(md|markdown|txt)$/i, "").toLowerCase();
    return byPath.get(k) || byName.get(k) || byName.get(k.split("/").pop()) || null;
  };
}

/** Sommaire en arborescence (dossiers puis notes, dans l'ordre de l'arbre). */
function treeHtml(notes, href, current = null) {
  const root = { dirs: new Map(), notes: [] };
  for (const x of notes) {
    const parts = x.rel.split("/");
    let node = root;
    for (const p of parts.slice(0, -1)) {
      if (!node.dirs.has(p)) node.dirs.set(p, { dirs: new Map(), notes: [] });
      node = node.dirs.get(p);
    }
    node.notes.push(x);
  }
  const render = (node) => `<ul>${[...node.dirs].map(([name, sub]) => `<li class="dir"><details open><summary>${esc(name)}</summary>${render(sub)}</details></li>`).join("")}${node.notes.map((x) =>
    `<li><a href="${esc(href(x))}"${x === current ? ' aria-current="page"' : ""}>${esc(x.label || x.title || noExt(x.rel))}</a></li>`).join("")}</ul>`;
  return render(root);
}

const SITE_CSS = `:root{--bg:#fbfaf7;--fg:#1f1d19;--muted:#77736b;--line:#e3dfd5;--side:#f3f1ec;--link:#2f5fd0;--code:#f1eee7}
@media (prefers-color-scheme:dark){:root{--bg:#1c1b19;--fg:#e8e5de;--muted:#9a968d;--line:#35332f;--side:#23221f;--link:#8fb0ff;--code:#2a2926}}
*{box-sizing:border-box}html,body{margin:0}
body{font:16px/1.65 "Segoe UI",system-ui,-apple-system,sans-serif;color:var(--fg);background:var(--bg);display:flex;min-height:100vh}
a{color:var(--link)}nav.side{width:280px;flex:none;background:var(--side);border-right:1px solid var(--line);padding:18px 14px;overflow:auto;position:sticky;top:0;height:100vh;font-size:14px}
nav.side .home{display:block;font-weight:700;font-size:16px;text-decoration:none;color:var(--fg);margin:0 0 12px}
nav.side ul{list-style:none;margin:0;padding-left:14px}nav.side>ul{padding-left:0}nav.side li{margin:2px 0}
nav.side a{text-decoration:none}nav.side a[aria-current]{font-weight:700;color:var(--fg)}summary{cursor:pointer;color:var(--muted);font-weight:600}
main{flex:1;min-width:0;max-width:820px;padding:40px 48px;margin:0 auto}
h1.titre{font-size:30px;line-height:1.25;margin:0 0 4px}.ex-path{color:var(--muted);font-size:13px;margin:0 0 26px}
.note>div{min-height:1.65em;white-space:pre-wrap;word-break:break-word}.ex-h{margin:1em 0 .35em;line-height:1.3;font-weight:inherit}
ul,ol{margin:.2em 0;padding-left:1.6em}table{border-collapse:collapse;margin:.5em 0}td,th{border:1px solid var(--line);padding:5px 10px;text-align:left;vertical-align:top}
[data-src^="md:code"]{font-family:Consolas,monospace;font-size:14px;background:var(--code);padding:0 10px}
[data-src="md:quote"]{border-left:3px solid var(--line);padding-left:12px;color:var(--muted)}.md-hr,[data-src="md:hr"]{border-top:1px solid var(--line);min-height:0;margin:12px 0}
pre{font:13px/1.5 Consolas,monospace;white-space:pre-wrap}.back{margin-top:40px;border-top:1px solid var(--line);padding-top:12px;font-size:14px;color:var(--muted)}
.back ul{padding-left:1.2em}.meta{color:var(--muted);font-size:13px}
nav.tree ul{list-style:none;margin:0;padding-left:18px}nav.tree>ul{padding-left:0}nav.tree li{margin:4px 0}nav.tree a{text-decoration:none}
@media (max-width:760px){body{display:block}nav.side{position:static;width:auto;height:auto;border-right:0;border-bottom:1px solid var(--line)}main{padding:24px 18px}}
@media (prefers-color-scheme:dark){[style*="color: rgb(0, 0, 0)"],[style*="color:#000"]{color:inherit!important}}
@media print{nav.side{display:none}body{display:block;background:#fff;color:#000}}`;

/** Pages du site : { files: [{ path, content }] } (index.html, style.css, une page par note). */
function buildSite(name, notes) {
  // nom de page unique (a.md et a.txt dans le même dossier → « a.html » et « a (2).html »)
  const used = new Set();
  for (const x of notes) {
    let p = noExt(x.rel) + ".html", k = 2;
    while (used.has(p.toLowerCase()) || p.toLowerCase() === "index.html" || p.toLowerCase() === "style.css") p = `${noExt(x.rel)} (${k++}).html`;
    used.add(p.toLowerCase());
    x.page = p;
  }
  const find = wikiResolver(notes);
  const withNav = notes.length <= 400;
  const back = new Map(notes.map((x) => [x, new Set()]));
  const pages = notes.map((x) => {
    const up = "../".repeat(x.page.split("/").length - 1);
    const rel = (t) => up + encPath(t.page);
    const { html } = exportBody(x, {
      prefix: "t",
      wiki: (nm) => { const t = find(nm); if (!t) return null; if (t !== x) back.get(t).add(x); return rel(t); },
    });
    return { x, up, rel, html };
  });
  const files = pages.map(({ x, up, rel, html }) => {
    const title = x.title || noExt(x.rel.split("/").pop());
    const from = [...back.get(x)];
    const backHtml = from.length ? `<div class="back">Liens vers cette page :<ul>${from.map((t) => `<li><a href="${esc(rel(t))}">${esc(t.title)}</a></li>`).join("")}</ul></div>` : "";
    const nav = `<nav class="side"><a class="home" href="${esc(up)}index.html">${esc(name)}</a>${withNav ? treeHtml(notes, rel, x) : ""}</nav>`;
    const content = `<!DOCTYPE html>\n<html lang="fr">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="generator" content="Notes (Neoofix)">\n<title>${esc(title)} · ${esc(name)}</title>\n<link rel="stylesheet" href="${esc(up)}style.css">\n</head>\n<body>\n${nav}\n<main>\n<h1 class="titre">${esc(title)}</h1>\n<p class="ex-path">${esc(x.rel)}</p>\n<div class="note">${html}</div>\n${backHtml}\n</main>\n</body>\n</html>\n`;
    return { path: x.page, content };
  });
  const index = `<!DOCTYPE html>\n<html lang="fr">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<meta name="generator" content="Notes (Neoofix)">\n<title>${esc(name)}</title>\n<link rel="stylesheet" href="style.css">\n</head>\n<body>\n<main>\n<h1 class="titre">${esc(name)}</h1>\n<p class="meta">${notes.length} note${notes.length > 1 ? "s" : ""} · exporté le ${esc(dateLongue())} avec Notes</p>\n<nav class="tree">${treeHtml(notes, (t) => encPath(t.page))}</nav>\n</main>\n</body>\n</html>\n`;
  return [{ path: "index.html", content: index }, { path: "style.css", content: SITE_CSS + rendusCss(pages.map((p) => p.html).join("")) + (typeof rdExportCss === "function" ? "@media (prefers-color-scheme:dark){.rd-svg{background:#fff;color:#1f1d19;border-radius:8px;padding:12px}}" : "") }, ...files];
}

/** Un seul document : page de titre, sommaire, puis chaque note (nouvelle page à l'impression). */
function projectDocument(name, notes, o) {
  const find = wikiResolver(notes);
  notes.forEach((x, k) => { x.anchor = `n-${k + 1}`; });
  const parts = notes.map((x, k) => {
    const { html, headings } = exportBody(x, { prefix: `${x.anchor}-t`, wiki: (nm) => { const t = find(nm); return t ? "#" + t.anchor : null; } });
    x.headings = headings;
    return `<section class="ex-note ex-break" id="${x.anchor}"><h1 class="titre">${esc(x.title || noExt(x.rel))}</h1><p class="ex-path">${esc(x.rel)}</p><div class="note">${html}</div></section>`;
  });
  let toc = "";
  if (o.toc) {
    let lastDir = null;
    toc = `<nav class="ex-toc"><div class="ex-toc-t">Sommaire</div><ol>${notes.map((x) => {
      const dir = x.rel.split("/").slice(0, -1).join(" › ");
      const head = dir !== lastDir && dir ? `<li class="ex-dir">${esc(dir)}</li>` : "";
      lastDir = dir;
      return head + `<li class="l${dir ? 2 : 1}"><a href="#${x.anchor}">${esc(x.label || x.title)}</a></li>`;
    }).join("")}</ol></nav>`;
  }
  return `<h1 class="titre">${esc(name)}</h1><p class="ex-meta">${notes.length} note${notes.length > 1 ? "s" : ""} · ${esc(dateLongue())}</p>${toc}${parts.join("")}`;
}

async function exportProject(root = state.settings.project) {
  if (!root) return;
  closeMenu();
  if (typeof closeTreeMenu === "function") closeTreeMenu();
  await flush();
  let data;
  try { data = await invoke("project_export_notes", { root }); } catch (e) { toast(String(e), "error"); return; }
  const notes = (data.notes || []).map((x) => ({ ...x, title: x.title || noExt(x.rel.split("/").pop()) }));
  // deux notes du même nom dans un dossier (a.md, a.txt) : l'extension les distingue dans les sommaires
  const seen = new Map();
  for (const x of notes) { const k = (x.rel.replace(/[^/]*$/, "") + x.title).toLowerCase(); seen.set(k, (seen.get(k) || 0) + 1); }
  for (const x of notes) if (seen.get((x.rel.replace(/[^/]*$/, "") + x.title).toLowerCase()) > 1) x.label = `${x.title} (.${x.rel.split(".").pop()})`;
  const name = fileName(root) || "Projet";
  if (!notes.length) { toast("Ce projet ne contient aucune note à exporter (.md, .txt, Word, RTF).", "error"); return; }
  const last = localStorage.getItem("notes.export.projet") || "site";
  const o = pdfOptions();
  const res = await modal({
    className: "export-dialog ex-proj-dialog",
    html: `<h3>Exporter le projet « ${esc(name)} »</h3><p><b>${notes.length}</b> note${notes.length > 1 ? "s" : ""} (.md, .txt, Word, RTF), dans l'ordre de l'arbre${data.images && data.images.length ? `, et ${data.images.length} image${data.images.length > 1 ? "s" : ""}` : ""}.${data.cut ? " Le projet est très grand : seules les 2 000 premières notes sont exportées." : ""} Les fichiers du projet ne changent pas.</p>
      <div class="np-choices" role="radiogroup">${PROJECT_EXPORTS.map(([k, label, help]) => `<label class="np-choice"><input type="radio" name="npproj" value="${k}"${k === last ? " checked" : ""}><span><b>${esc(label)}</b><small>${esc(help)}</small></span></label>`).join("")}</div>
      <div class="ex-proj-opts">
        <label class="d-check"><input type="checkbox" data-o="toc"${o.toc ? " checked" : ""}><span>Sommaire</span></label>
        <label class="d-check ex-only-pdf"><input type="checkbox" data-o="header"${o.header ? " checked" : ""}><span>En-tête : nom du projet et date</span></label>
        <label class="d-check ex-only-pdf"><input type="checkbox" data-o="pages"${o.pages ? " checked" : ""}><span>Numéros de page</span></label>
      </div>`,
    build: (d) => {
      const update = () => {
        const fmt = (d.querySelector("input[name=npproj]:checked") || {}).value;
        d.querySelector(".ex-proj-opts").hidden = fmt === "site";
        d.querySelectorAll(".ex-only-pdf").forEach((x) => { x.hidden = fmt !== "pdf"; });
      };
      d.addEventListener("change", update);
      update();
    },
    focus: "input:checked",
    actions: [{ label: "Annuler", kind: "ghost", value: false }, { label: "Exporter…", kind: "primary", value: true, primary: true }],
  });
  if (!res.value) return;
  const fmt = (res.dialog.querySelector("input[name=npproj]:checked") || {}).value || "site";
  const oo = Object.fromEntries([...res.dialog.querySelectorAll("[data-o]")].map((c) => [c.dataset.o, c.checked]));
  localStorage.setItem("notes.export.projet", fmt);
  if (typeof prepareRendus === "function") await prepareRendus(notes);
  try {
    if (fmt === "site") {
      const files = buildSite(name, notes);
      const index = await invoke("export_site", { name: `${name} (site)`, files, root, images: data.images || [] });
      if (index) toast(`Site créé : ${notes.length} page${notes.length > 1 ? "s" : ""}`, "ok", { label: "Ouvrir", fn: () => invoke("open_external", { path: index }).catch((e) => toast(String(e), "error")) });
    } else if (fmt === "pdf") {
      setTimeout(() => printPretty(name, projectDocument(name, notes, oo), oo), 260);
    } else {
      const html = exportDocument(name, projectDocument(name, notes, oo).replace(/ ex-break/g, ""));
      const path = await invoke("export_note", { title: name, blocks: [], format: "html", html });
      if (path) toast(`Exporté : ${fileName(path)}`, "ok", { label: "Afficher", fn: () => invoke("show_in_folder", { path }) });
    }
  } catch (e) { toast(String(e), "error"); }
}
