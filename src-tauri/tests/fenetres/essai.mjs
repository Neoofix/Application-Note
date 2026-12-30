// Essai des zones à part dans la vraie application, sous Windows (voir .github/workflows/essai-fenetres.yml).
// Le moteur (WebView2) est observé par son port de débogage ; la souris et le clavier sont ceux de Windows.
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";

const out = [];
let ok = 0, ko = 0;
const check = (v, name, extra) => { v ? ok++ : ko++; const l = `${v ? "OK   " : "ÉCHEC"} ${name}${extra === undefined ? "" : " " + JSON.stringify(extra)}`; out.push(l); console.log(l); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const app = spawn(process.argv[2], [], { stdio: "inherit" });
// souris, clavier et fenêtres : PowerShell garde un petit programme ouvert, une commande par ligne
const ps = spawn("powershell", ["-NoProfile", "-Command", `
Add-Type @'
using System; using System.Runtime.InteropServices;
public class Fen {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, int f, int e);
  public static string Devant() { var s = new System.Text.StringBuilder(300); GetWindowText(GetForegroundWindow(), s, 300); return s.ToString(); }
}
public class Souris { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e); }
'@
[void][Souris]::SetProcessDPIAware(); Write-Output pret
while ($l = [Console]::In.ReadLine()) { $a = $l.Split(' '); $r = 'fait'
  if ($a[0] -eq 'touches') { [byte[]]$k = @($a[1].Split(',') | ForEach-Object { [byte][int]$_ }); foreach ($x in $k) { [Fen]::keybd_event($x, 0, 0, 0) }; [array]::Reverse($k); foreach ($x in $k) { [Fen]::keybd_event($x, 0, 2, 0) } }
  elseif ($a[0] -eq 'reduit') { [void][Fen]::ShowWindow([Fen]::FindWindow([NullString]::Value, 'Notes'), 6) }
  elseif ($a[0] -eq 'autre') { [void][Fen]::SetForegroundWindow([Fen]::FindWindow('Notepad', [NullString]::Value)) }
  elseif ($a[0] -eq 'devant') { $r = 'devant ' + [Fen]::Devant() }
  elseif ($a[0] -eq 'va') { [void][Souris]::SetCursorPos([int]$a[1], [int]$a[2]); [Souris]::mouse_event(1,0,0,0,0) } elseif ($a[0] -eq 'bas') { [Souris]::mouse_event(2,0,0,0,0) } else { [Souris]::mouse_event(4,0,0,0,0) }; Write-Output $r }`], { stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: ps.stdout })[Symbol.asyncIterator]();
await lines.next();
const ask = async (s) => { ps.stdin.write(s + "\n"); return (await lines.next()).value; };
const mouse = async (s) => { await ask(s); await wait(12); };
const drag = async ([x, y], [X, Y], n = 25) => { await mouse(`va ${x} ${y}`); await wait(150); await mouse("bas"); for (let i = 1; i <= n; i++) await mouse(`va ${Math.round(x + ((X - x) * i) / n)} ${Math.round(y + ((Y - y) * i) / n)}`); await wait(300); };

try {
  let browser = null;
  for (let i = 0; i < 60 && !browser; i++) { await wait(500); browser = await chromium.connectOverCDP("http://127.0.0.1:9333").catch(() => null); }
  if (!browser) {
    const sh = (c) => spawnSync("powershell", ["-NoProfile", "-Command", c], { encoding: "utf8" }).stdout;
    console.log("Notes : code", app.exitCode, "\n", sh("Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'notes|webview2' } | ForEach-Object { $_.Name + ' ' + $_.CommandLine.Substring(0, [Math]::Min(700, $_.CommandLine.Length)) }"), sh("Get-Process | Where-Object MainWindowTitle | Format-Table Name, MainWindowTitle, Responding | Out-String"), sh("Get-Content $env:APPDATA/com.neoofix.notes/plantages.log"), await fetch("http://127.0.0.1:9333/json/version").then((r) => r.text(), (e) => String(e.cause || e)));
    throw new Error("WebView2 ne répond pas");
  }
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 60 && !page; i++) { page = ctx.pages().find((p) => /index\.html|tauri\.localhost/.test(p.url())); await wait(250); }
  page.setDefaultTimeout(8000);
  page.on("console", (m) => { if (m.type() === "error") console.log("console :", m.text()); });
  await wait(4000);
  for (let i = 0; i < 4; i++) { await page.keyboard.press("Escape"); await wait(500); }
  check(await page.evaluate("layState.real && layState.ready"), "vraies fenêtres disponibles");
  // place de l'interface sur l'écran, en pixels
  const o = await page.evaluate(() => window.__TAURI__.core.invoke("plugin:window|inner_position", { label: "main" }).then((p) => ({ x: p.x, y: p.y, k: devicePixelRatio })));
  const at = (x, y) => [Math.round(o.x + x * o.k), Math.round(o.y + y * o.k)];
  const head = await page.evaluate(() => { const r = document.querySelector(".brand-name").getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2]; });
  const mid = await page.evaluate(() => { const r = layState.rects.main; return [r.x + r.w / 2, r.y + r.h / 2]; });
  await drag(at(...head), at(...mid));
  check(await page.evaluate(() => document.querySelector(".lay-hint.on")?.dataset.where) === "out", "au milieu : « Fenêtre à part »");
  await mouse("haut");
  await wait(3000);
  const st = () => page.evaluate(() => { const r = wins.open.get("side"); return { float: lay.float.side || null, doc: !!r?.doc, size: r?.doc ? [r.win.innerWidth, r.win.innerHeight] : null, url: r?.doc?.URL, cards: r?.doc ? !!r.doc.querySelector(".sidebar #search") : false, css: r?.doc ? getComputedStyle(r.doc.querySelector(".sidebar")).display : "", main: layState.rects.side || null }; });
  let s = await st();
  check(s.float?.win && s.doc && s.cards && s.css === "flex" && !s.main, "barre latérale dans sa propre fenêtre", s);
  check(Number.isFinite(s.float?.x), "place retenue", s.float);
  if (s.doc) {
    // clics avec la souris de Windows, à la place des éléments de cette fenêtre
    const click = async (sel) => {
      const [x, y] = await page.evaluate((q) => { const d = wins.open.get("side").doc, r = d.querySelector(q).getBoundingClientRect(), f = lay.float.side, k = devicePixelRatio; return [Math.round(f.x + (r.left + r.width / 2) * k), Math.round(f.y + (r.top + r.height / 2) * k)]; }, sel);
      await mouse(`va ${x} ${y}`); await wait(120); await mouse("bas"); await wait(60); await mouse("haut"); await wait(700);
    };
    await click('[data-tab="projet"]');
    check(await page.evaluate(() => state.settings.tab) === "projet", "un clic dedans agit sur Notes");
    await click('[data-tab="notes"]');
    await click("#btnSort");
    check(await page.evaluate(() => !!wins.open.get("side").doc.querySelector(".np-menu")), "le menu s'ouvre dans cette fenêtre");
    await click(".list-head");
    check(await page.evaluate(() => !document.querySelector(".np-menu")), "un clic à côté le ferme");
    await click("#btnNew");
    check(await page.evaluate(() => !!document.querySelector(".backdrop")), "« Nouvelle note » s'ouvre dans Notes");
    await page.keyboard.press("Escape"); await wait(500);
    // la fenêtre suit la souris
    s = await st();
    const grab = [s.float.x + Math.round(60 * o.k), s.float.y + Math.round(30 * o.k)];
    await drag(grab, [grab[0] - 150, grab[1] - 60]); await mouse("haut"); await wait(900);
    const s2 = await st();
    // le robot saute 6 px d'un coup avant que la fenêtre soit prise : petit écart admis
    check(Math.abs(s2.float.x - s.float.x + 150) <= 12 && Math.abs(s2.float.y - s.float.y + 60) <= 12, "déplacée avec la souris", [s.float, s2.float]);
    // reposée au bord droit de Notes
    const W = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.clientHeight]);
    await drag([s2.float.x + Math.round(60 * o.k), s2.float.y + Math.round(30 * o.k)], at(W[0] - 8, W[1] / 2));
    check((await page.evaluate(() => document.querySelector(".lay-ghost")?.textContent || "")).includes("bord droit"), "au-dessus de Notes : la place est montrée");
    await mouse("haut"); await wait(1500);
    s = await st();
    check(!s.float && !s.doc && s.main && Math.round(s.main.x + s.main.w) === W[0], "remise à droite dans Notes", s);
    // console, puis rechargement de l'interface : rouverte toute seule
    await page.evaluate(() => { layFloat("side"); }); await wait(2500);
    s = await st(); check(s.doc, "à part depuis le menu", s);
    await page.reload(); await wait(5000);
    s = await st(); check(s.doc && s.cards, "retrouvée au lancement suivant", s);
    await page.evaluate(() => layReset()); await wait(800);
    s = await st(); check(!s.doc && s.main?.x === 0, "disposition d'origine", s);
  }
  // ---------- Note éclair : raccourci Alt+Maj+N dans un autre logiciel ----------
  const keys = async (...k) => { await ask(`touches ${k.join(",")}`); await wait(40); };
  const type = async (t) => { for (const l of t) await keys(l === " " ? 32 : l.toUpperCase().charCodeAt(0)); };
  const front = async () => (await ask("devant")).slice(7);
  const until = async (f, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return Date.now() - t; await wait(25); } return -1; };
  const HOT = [18, 16, 78], ENTER = 13, ESC = 27;
  await page.evaluate(() => extInstallOfficial("neoofix.eclair"));
  for (let i = 0; i < 3; i++) { await page.keyboard.press("Escape"); await wait(300); }
  const hk = await until(() => page.evaluate(() => { const m = [...minis.values()][0]; return !!m?.doc && !m.wait && !!hotkeys.get("neoofix.eclair:raccourci")?.key; }), 10000);
  check(hk >= 0, "raccourci accepté par Windows, petite fenêtre prête", await page.evaluate(() => [...hotkeys.values()].map((h) => [h.key, h.error])));
  const note = () => page.evaluate(() => (state.notes.find((n) => n.title === "Notes éclair")?.blocks || []).map((b) => b.kind + " " + b.runs.map((r) => r.text).join("")));
  const pad = spawn("notepad", [], { stdio: "ignore" });
  await wait(2500);
  await mouse("reduit"); await wait(700); await mouse("autre"); await wait(700);
  const before = await front();
  check(/notepad|bloc-notes/i.test(before), "un autre logiciel est devant, Notes est réduite", before);
  await keys(...HOT);
  const ms = await until(async () => /clair/.test(await front()));
  check(ms >= 0, "la petite fenêtre passe devant, avec le clavier", { ms, devant: await front() });
  await wait(250); // la fenêtre principale est réduite : ses minuteries sont ralenties
  await type("bonjour toi");
  check(await page.evaluate(() => { const m = [...minis.values()][0], z = m?.box.querySelector("textarea"); return m?.doc.hasFocus() && m.doc.activeElement === z ? z.value : [m?.doc.hasFocus(), m?.doc.activeElement?.tagName, z?.value]; }) === "bonjour toi", "on tape dedans tout de suite", await page.evaluate(() => [...minis.values()][0]?.box.querySelector("textarea").value));
  await keys(ENTER);
  const back = await until(async () => (await front()) === before);
  check(back >= 0, "Entrée : retour au logiciel d'avant", { ms: back, devant: await front() });
  await until(async () => (await note()).length > 0);
  let n = await note();
  check(n.length === 2 && /^p .*\d\d:\d\d$/.test(n[0]) && n[1] === "p bonjour toi", "note enregistrée avec la date", n);
  check(await page.evaluate(() => window.__TAURI__.core.invoke("plugin:window|is_minimized", { label: "main" })), "Notes est restée réduite");
  // le même raccourci la cache, le texte est gardé (Alt+F4 : Windows ne le donne pas à une fenêtre sans barre de titre)
  await keys(...HOT); await until(async () => /clair/.test(await front())); await wait(200); await type("suite"); await keys(...HOT); await wait(600);
  check((await front()) === before && (await page.evaluate(() => [...minis.values()][0]?.visible)) === false, "raccourci tapé une 2e fois : cachée", await front());
  await keys(...HOT); await until(async () => /clair/.test(await front())); await wait(200);
  check((await page.evaluate(() => [...minis.values()][0].box.querySelector("textarea").value)) === "suite", "texte retrouvé");
  await keys(ESC); check((await until(async () => (await front()) === before)) >= 0, "Échap : retour au logiciel d'avant");
  // Notes cachée dans la zone de notification
  check(await page.evaluate(async () => { state.settings.tray = true; await invoke("set_settings", { settings: state.settings }); await new Promise((r) => setTimeout(r, 800)); return invoke("close_to_tray"); }), "Notes dans la zone de notification");
  await wait(800); await mouse("autre"); await wait(400);
  await keys(...HOT); const hid = await until(async () => /clair/.test(await front())); await wait(250); await type(" encore"); await keys(ENTER);
  await until(async () => (await note()).length > 3); n = await note();
  check(hid >= 0 && n.at(-1) === "p suite encore", "marche aussi quand Notes est cachée", { ms: hid, n });
  check(!(await page.evaluate(() => window.__TAURI__.core.invoke("plugin:window|is_visible", { label: "main" }))), "Notes est restée cachée");
  // arrêtée : le raccourci est rendu à Windows
  await page.evaluate(() => extSetEnabled("neoofix.eclair", false)); await wait(1200); await mouse("autre"); await wait(300);
  await keys(...HOT); await wait(700);
  check((await front()) === before && (await page.evaluate(() => minis.size + hotkeys.size)) === 0, "extension arrêtée : plus de raccourci ni de fenêtre", await front());
  pad.kill();
} catch (e) { check(false, "erreur : " + String(e.message).slice(0, 400)); }
const text = `${ok} réussis, ${ko} échecs\n${out.join("\n")}`;
console.log(`::${ko ? "error" : "notice"} title=Fenêtres à part::${text.replace(/%/g, "%25").replace(/\r/g, "").replace(/\n/g, "%0A").slice(0, 3900)}`);
app.kill(); ps.kill();
spawnSync("taskkill", ["/f", "/im", "notes.exe"]);
process.exit(ko ? 1 : 0);
