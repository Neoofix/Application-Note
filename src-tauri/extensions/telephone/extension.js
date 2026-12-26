// Envoyer depuis le téléphone. Le serveur local et la page du téléphone sont dans Notes
// (notes.phone, src-tauri/src/telephone.rs) ; ici : où ranger ce qui arrive.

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

async function recevoir() {
  if (ouverte) return;
  ouverte = true;
  let neuve = notes.settings.get("ou") === "nouvelle";
  try {
    const n = await notes.phone.receive({
      title: "Envoyer depuis ton téléphone",
      async onReceive(item) {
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
notes.toolbar.add({ id: "telephone", icon: PHONE(), tooltip: "Recevoir une photo du téléphone (Ctrl+Alt+U)", onClick: recevoir });
notes.commands.register("recevoir", "Téléphone : recevoir une photo ou un texte", recevoir, { key: "Ctrl+Alt+U" });

function PHONE() { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/></svg>'; }
