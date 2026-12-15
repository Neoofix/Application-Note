// Outils Web — extension officielle de Notes (par Neoofix).
// Extraits HTML / CSS / JavaScript et petites commandes pour écrire des pages web.
// Exemple d'utilisation de l'API : extraits de code, commandes qui travaillent sur la sélection,
// notes.ui.pick (choix dans une liste), réglages, notes.openUrl.

/* ---------- extraits de code : tape le nom dans un fichier, puis Tab ou Entrée ---------- */
notes.snippets.add("html", {
  page: "<!DOCTYPE html>\n<html lang=\"fr\">\n<head>\n\t<meta charset=\"utf-8\">\n\t<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n\t<title>$0</title>\n\t<link rel=\"stylesheet\" href=\"style.css\">\n</head>\n<body>\n\t\n\t<script src=\"script.js\"></script>\n</body>\n</html>",
  viewport: "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
  css: "<link rel=\"stylesheet\" href=\"$0\">",
  script: "<script src=\"$0\"></script>",
  image: "<img src=\"$0\" alt=\"\">",
  lien: "<a href=\"$0\"></a>",
  liste: "<ul>\n\t<li>$0</li>\n\t<li></li>\n</ul>",
  tableau: "<table>\n\t<thead>\n\t\t<tr><th>$0</th><th></th></tr>\n\t</thead>\n\t<tbody>\n\t\t<tr><td></td><td></td></tr>\n\t</tbody>\n</table>",
  formulaire: "<form action=\"$0\" method=\"post\">\n\t<label for=\"nom\">Nom</label>\n\t<input id=\"nom\" name=\"nom\" type=\"text\" required>\n\t<button type=\"submit\">Envoyer</button>\n</form>",
  bouton: "<button type=\"button\">$0</button>",
  nav: "<nav>\n\t<a href=\"#\">$0</a>\n\t<a href=\"#\"></a>\n</nav>",
  section: "<section>\n\t<h2>$0</h2>\n\t<p></p>\n</section>",
});

notes.snippets.add("css", {
  centrer: "display: flex;\njustify-content: center;\nalign-items: center;$0",
  grille: "display: grid;\ngrid-template-columns: repeat(auto-fill, minmax(200px, 1fr));\ngap: 16px;$0",
  media: "@media (max-width: 700px) {\n\t$0\n}",
  sombre: "@media (prefers-color-scheme: dark) {\n\t$0\n}",
  variables: ":root {\n\t--couleur: #ffcf3f;$0\n\t--fond: #111113;\n}",
  transition: "transition: all .2s ease;$0",
  reset: "*, *::before, *::after {\n\tbox-sizing: border-box;\n}\nbody {\n\tmargin: 0;\n\tfont-family: system-ui, sans-serif;\n}$0",
  police: "font-family: system-ui, -apple-system, \"Segoe UI\", sans-serif;$0",
  ombre: "box-shadow: 0 4px 16px rgba(0, 0, 0, .2);$0",
});

notes.snippets.add("js", {
  fetch: "const reponse = await fetch(\"$0\");\nconst donnees = await reponse.json();",
  selection: "const element = document.querySelector(\"$0\");",
  ecouter: "element.addEventListener(\"click\", (e) => {\n\t$0\n});",
  pret: "document.addEventListener(\"DOMContentLoaded\", () => {\n\t$0\n});",
  stockage: "localStorage.setItem(\"$0\", JSON.stringify(valeur));\nconst lu = JSON.parse(localStorage.getItem(\"\") || \"null\");",
  creer: "const element = document.createElement(\"div\");\nelement.textContent = \"$0\";\ndocument.body.appendChild(element);",
  minuterie: "setTimeout(() => {\n\t$0\n}, 1000);",
  fleche: "const $0 = () => {\n\t\n};",
});

/* ---------- page de base ---------- */
notes.commands.register("page", "Web : insérer une page HTML de base", () => {
  const lang = (notes.settings.get("langue") || "fr").replace(/[^\w-]/g, "") || "fr";
  const note = notes.editor.note();
  const titre = note && note.title ? note.title : "Ma page";
  notes.editor.insert(`<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${titre.replace(/[<&]/g, "")}</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <h1>${titre.replace(/[<&]/g, "")}</h1>

  <script src="script.js"></script>
</body>
</html>
`);
});

/* ---------- faux texte ---------- */
const LOREM = [
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed non risus. Suspendisse lectus tortor, dignissim sit amet, adipiscing nec, ultricies sed, dolor.",
  "Cras elementum ultrices diam. Maecenas ligula massa, varius a, semper congue, euismod non, mi. Proin porttitor, orci nec nonummy molestie, enim est eleifend mi, non fermentum diam nisl sit amet erat.",
  "Duis semper. Duis arcu massa, scelerisque vitae, consequat in, pretium a, enim. Pellentesque congue. Ut in risus volutpat libero pharetra tempor.",
  "Cras vestibulum bibendum augue. Praesent egestas leo in pede. Praesent blandit odio eu enim. Pellentesque sed dui ut augue blandit sodales.",
  "Vestibulum ante ipsum primis in faucibus orci luctus et ultrices posuere cubilia curae ; Aliquam nibh. Mauris ac mauris sed pede pellentesque fermentum.",
];
notes.commands.register("lorem", "Web : insérer du faux texte (Lorem ipsum)…", async () => {
  const n = await notes.ui.pick([
    { label: "Une phrase", value: 0 },
    { label: "Un paragraphe", value: 1 },
    { label: "Trois paragraphes", value: 3 },
    { label: "Cinq paragraphes", value: 5 },
  ], { placeholder: "Combien de faux texte ?" });
  if (n == null) return;
  notes.editor.insert(n === 0 ? "Lorem ipsum dolor sit amet, consectetur adipiscing elit." : LOREM.slice(0, n).join("\n\n"));
});

/* ---------- couleurs ---------- */
function hexVersRgb(hex) {
  let h = hex.replace("#", "");
  if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  const a = h.length === 8 ? Math.round((parseInt(h.slice(6), 16) / 255) * 100) / 100 : null;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
}
function rgbVersHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
}
const deux = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/** « #ffcf3f » ↔ « rgb(255, 207, 63) » ; null si ce n'est pas une couleur. */
function convertir(texte, vers) {
  const t = texte.trim();
  if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) {
    const [r, g, b, a] = hexVersRgb(t);
    if (vers === "hsl") {
      const [h, s, l] = rgbVersHsl(r, g, b);
      return a == null ? `hsl(${h}, ${s}%, ${l}%)` : `hsl(${h}, ${s}%, ${l}%, ${a})`;
    }
    return a == null ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`;
  }
  const m = t.match(/^rgba?\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/i);
  if (m) {
    const alpha = m[4] == null ? "" : deux((m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4])) * 255);
    return `#${deux(+m[1])}${deux(+m[2])}${deux(+m[3])}${alpha}`;
  }
  return null;
}
notes.commands.register("couleur", "Web : convertir la couleur sélectionnée (#hex ↔ rgb)", () => {
  const sel = notes.editor.getSelection();
  if (!sel) { notes.toast("Sélectionne d'abord une couleur, par exemple #ffcf3f ou rgb(255, 207, 63).", "info"); return; }
  const out = convertir(sel, notes.settings.get("couleur"));
  if (!out) { notes.toast(`« ${sel.slice(0, 40)} » n'est pas une couleur #hex ou rgb().`, "error"); return; }
  notes.editor.replaceSelection(out);
});

/* ---------- caractères HTML ---------- */
const ENTITES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
notes.commands.register("entites", "Web : encoder / décoder les caractères HTML de la sélection", async () => {
  const sel = notes.editor.getSelection();
  if (!sel) { notes.toast("Sélectionne d'abord du texte.", "info"); return; }
  const sens = await notes.ui.pick([
    { label: "Encoder", description: "< devient &lt;", value: "enc" },
    { label: "Décoder", description: "&lt; devient <", value: "dec" },
  ], { placeholder: "Encoder ou décoder ?" });
  if (!sens) return;
  if (sens === "enc") notes.editor.replaceSelection(sel.replace(/[&<>"']/g, (c) => ENTITES[c]));
  else {
    const t = document.createElement("textarea");
    t.innerHTML = sel;
    notes.editor.replaceSelection(t.value);
  }
});

/* ---------- documentation ---------- */
notes.commands.register("mdn", "Web : chercher la sélection dans la documentation MDN", async () => {
  let q = notes.editor.getSelection().trim();
  if (!q) q = (await notes.ui.prompt("Que veux-tu chercher ? (balise, propriété CSS, fonction JavaScript…)", { title: "Documentation MDN", placeholder: "flexbox" })) || "";
  if (!q.trim()) return;
  const langue = notes.settings.get("mdn");
  notes.openUrl(`https://developer.mozilla.org/${langue}/search?q=${encodeURIComponent(q.trim().slice(0, 200))}`);
}, { key: "Ctrl+Alt+M" });
