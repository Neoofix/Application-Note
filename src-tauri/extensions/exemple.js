// Extension « {{NOM}} » pour Notes.
//
// Ce fichier est lancé quand Notes démarre (ou quand tu actives l'extension). Il reçoit l'objet
// `notes`, qui donne accès à l'application. Tout ce que tu enregistres (commandes, extraits,
// éléments de la barre d'état, évènements, minuteries…) est retiré tout seul quand l'extension
// est désactivée : pas besoin de redémarrer Notes.
//
// Modifie ce fichier puis enregistre-le (Ctrl+S) : Notes recharge l'extension tout seul.
// Le guide complet : Paramètres › Extensions › « Écrire une extension ».
//
// L'essentiel de l'API :
//   notes.commands.register(id, titre, fonction, { key: "Ctrl+Alt+X" })   commande (palette Ctrl+Maj+P)
//   notes.snippets.add(langage, { nom: "texte" })     extraits pendant la frappe ($0 = curseur, \t = indentation)
//   notes.templates.add({ id, name, files(v) })        modèle dans « Nouveau projet »
//   notes.statusBar.add({ text, icon, tooltip, onClick })   élément dans la barre du haut
//   notes.toolbar.add({ icon, tooltip, onClick })      bouton en haut à droite
//   notes.settings.get(id) / set(id, valeur)           réglages déclarés dans manifest.json
//   notes.storage.get(clé, défaut) / set(clé, valeur)  données gardées d'un lancement à l'autre
//   notes.on("open" | "save" | "project" | "change" | "settings", fonction)
//   notes.editor.note() / getText() / getSelection() / insert(t) / replaceSelection(t) / setText(t)
//   notes.ui.toast(t) / alert(t) / confirm(t) / prompt(t) / pick(liste) / pickFolder()
//   notes.project.root() / open(chemin) / run(commande) / refresh()
//   notes.fs.read / write / copy / exists / list / join
//   notes.openUrl(adresse)

/* ---------- une commande, avec un raccourci clavier ---------- */
notes.commands.register("bonjour", "{{NOM}} : dire bonjour", () => {
  // réglage déclaré dans manifest.json (contributes.settings)
  const prenom = notes.settings.get("prenom") || "toi";
  let texte = `Bonjour ${prenom}, depuis mon extension !`;
  if (notes.settings.get("majuscules")) texte = texte.toUpperCase();
  notes.ui.toast(texte, "ok");
}, { key: "Ctrl+Alt+B" });

/* ---------- une commande qui écrit dans la note ---------- */
notes.commands.register("date", "{{NOM}} : insérer la date du jour", () => {
  notes.editor.insert(new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
});

/* ---------- une commande qui pose une question ---------- */
notes.commands.register("humeur", "{{NOM}} : noter mon humeur…", async () => {
  const humeur = await notes.ui.pick(["Très bien", "Bien", "Bof", "Fatigué"], { placeholder: "Comment ça va ?" });
  if (!humeur) return; // Échap : on ne fait rien
  const fois = notes.storage.get("fois", 0) + 1;
  notes.storage.set("fois", fois);
  notes.editor.insert(`Humeur : ${humeur}\n`);
  notes.ui.toast(`Humeur notée (${fois} fois en tout).`);
});

/* ---------- un compteur dans la barre du haut ---------- */
const compteur = notes.statusBar.add({ icon: "type", tooltip: "Caractères de la note", onClick: () => notes.commands.run("bonjour") });
function compter() {
  const note = notes.editor.note();
  if (!note) { compteur.hide(); return; }
  compteur.update({ text: `${notes.editor.getText().length} car.`, hidden: false });
}
notes.on("open", compter);    // une note est ouverte
notes.on("change", compter);  // on tape dans la note
compter();

/* ---------- des extraits de code ---------- */
notes.snippets.add("python", {
  lire: "with open(\"$0\", encoding=\"utf-8\") as f:\n\ttexte = f.read()",
});

/* ---------- un modèle de projet ---------- */
notes.templates.add({
  id: "exemple",
  name: "{{NOM}} : script Python",
  lang: "py",
  description: "Modèle de projet ajouté par mon extension",
  files: (v) => ({
    "main.py": `print("Bonjour depuis ${v.nom} !")\n`,
    ".notes/projet.json": JSON.stringify({ commandes: [{ nom: "Lancer", cmd: "python -u main.py", outils: ["python"] }] }, null, 2),
  }),
  open: "main.py",
});

/* ---------- facultatif : appelée quand l'extension est désactivée ---------- */
function deactivate() {
  // Tout ce qui précède est déjà retiré tout seul. Ici, on peut enregistrer un état, fermer une connexion…
}
