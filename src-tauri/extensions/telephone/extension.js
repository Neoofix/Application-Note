// Téléphone : photos, textes et notes dans les deux sens. Le QR code, le serveur local et la page du
// téléphone sont dans Notes (notes.phone : telephone.js, telephone.rs) ; ici : où ranger ce qui arrive.

const deux = (n) => String(n).padStart(2, "0");
let ouverte = false;

/** Note qui reçoit : celle qui est ouverte si on peut y écrire, sinon une nouvelle. */
async function prete(neuve) {
  const n = notes.editor.note();
  if (!neuve && n && !n.readonly && !n.locked && !n.code && notes.images.allowed()) return n;
  const d = new Date();
  return notes.notes.create({ title: `Depuis mon téléphone, ${deux(d.getDate())}.${deux(d.getMonth() + 1)}.${d.getFullYear()} ${deux(d.getHours())}h${deux(d.getMinutes())}` });
}
const lignes = (t) => t.replace(/\s+$/, "").split("\n").map((l) => ({ kind: "p", align: "left", runs: l ? [{ text: l }] : [] }));

/** `envoyer` : note à mettre sur le téléphone (id), ou null pour recevoir. */
async function ouvrir(envoyer) {
  if (ouverte) return;
  ouverte = true;
  let neuve = notes.settings.get("ou") === "nouvelle";
  try {
    const n = await notes.phone.receive({
      title: "Notes et ton téléphone", notes: true, send: envoyer,
      async onReceive(item) {
        if (item.kind === "note") { // une note entière : toujours une nouvelle note, sauf « Ajouter à la note ouverte »
          if (item.add && !neuve) await item.insert(); else await item.create();
          neuve = false;
          return;
        }
        await prete(neuve);
        neuve = false; // la suite va dans la même note
        if (item.kind === "text") { await notes.notes.insert(lignes(item.text)); return; }
        await notes.images.insert(item.file);
        if (!notes.settings.get("texte")) return;
        const r = await notes.ocr.read(item.file).catch((e) => { notes.ui.toast(String((e && e.message) || e), "error"); return null; });
        if (r && r.text.trim()) await notes.notes.insert(lignes(r.text));
      },
    });
    if (n) notes.ui.toast(n > 1 ? `${n} envois reçus` : "1 envoi reçu", "ok");
  } finally { ouverte = false; }
}
const recevoir = () => ouvrir(null);
function envoyer() {
  const n = notes.editor.note();
  if (!n) { notes.ui.toast("Ouvre d'abord la note à mettre sur ton téléphone.", "error"); return null; }
  return ouvrir(n.id);
}
notes.toolbar.add({ id: "telephone", icon: PHONE(), tooltip: "Téléphone : recevoir ou envoyer une note (Ctrl+Alt+U)", onClick: recevoir });
notes.commands.register("recevoir", "Téléphone : recevoir une photo, un texte ou une note", recevoir, { key: "Ctrl+Alt+U" });
notes.commands.register("envoyer", "Téléphone : mettre cette note sur mon téléphone", envoyer, { key: "Ctrl+Alt+Shift+U" });
const ligne = (c) => (c.locked ? [] : [{ label: "Mettre sur mon téléphone", icon: "download", run: () => ouvrir(c.id) }]);
notes.menus.add("note", ligne);
notes.menus.add("tab", ligne);

function PHONE() { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/></svg>'; }
