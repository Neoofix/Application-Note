// Extension « {{NOM}} » pour Notes.
//
// Ce fichier est lancé au démarrage de Notes. L'objet `notes` donne accès à l'application :
//   notes.commands.register(id, titre, fonction)   commande dans la palette (Ctrl+Maj+P)
//   notes.snippets.add(langage, { nom: "texte" })  suggestions pendant la frappe ($0 = curseur, \t = indentation)
//   notes.templates.add({ ... })                   modèle dans « Nouveau projet »
//   notes.tools.add({ ... })                       outil à télécharger (archive .zip)
//   notes.editor.note() / getText() / setText(t) / insert(t)
//   notes.project.root() / run(commande) / open(chemin) / refresh()
//   notes.fs.read(chemin) / write(chemin, texte) / copy(de, vers) / exists(chemin) / list(dossier)
//   notes.ui.ask({ title, text, fields }) / confirm(texte) / pickFolder(titre)
//   notes.storage.get(clé, défaut) / set(clé, valeur)
//   notes.on("open" | "save" | "project", fonction)
//   notes.toast(message), notes.openUrl(adresse)
//
// Après une modification : Paramètres › Extensions › Recharger.

notes.commands.register("bonjour", "{{NOM}} : dire bonjour", () => {
  notes.toast("Bonjour depuis mon extension !");
});

notes.commands.register("date", "{{NOM}} : insérer la date du jour", () => {
  notes.editor.insert(new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
});

notes.snippets.add("python", {
  lire: "with open(\"$0\", encoding=\"utf-8\") as f:\n\ttexte = f.read()",
});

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
