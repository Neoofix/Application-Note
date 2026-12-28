// Essai des zones à part dans la vraie application, sous Windows (voir .github/workflows/essai-fenetres.yml).
// Le moteur (WebView2) est observé par son port de débogage ; la souris est celle de Windows.
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { chromium } from "playwright-core";

const out = [];
let ok = 0, ko = 0;
const check = (v, name, extra) => { v ? ok++ : ko++; const l = `${v ? "OK   " : "ÉCHEC"} ${name}${extra === undefined ? "" : " " + JSON.stringify(extra)}`; out.push(l); console.log(l); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const app = spawn(process.argv[2], [], { stdio: "inherit" });
// souris : PowerShell garde un petit programme ouvert, une commande par ligne
const ps = spawn("powershell", ["-NoProfile", "-Command", `
Add-Type @'
using System; using System.Runtime.InteropServices;
public class Souris { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(int f, int x, int y, int d, int e); }
'@
[void][Souris]::SetProcessDPIAware(); Write-Output pret
while ($l = [Console]::In.ReadLine()) { $a = $l.Split(' '); if ($a[0] -eq 'va') { [void][Souris]::SetCursorPos([int]$a[1], [int]$a[2]); [Souris]::mouse_event(1,0,0,0,0) } elseif ($a[0] -eq 'bas') { [Souris]::mouse_event(2,0,0,0,0) } else { [Souris]::mouse_event(4,0,0,0,0) }; Write-Output fait }`], { stdio: ["pipe", "pipe", "inherit"] });
const lines = createInterface({ input: ps.stdout })[Symbol.asyncIterator]();
await lines.next();
const mouse = async (s) => { ps.stdin.write(s + "\n"); await lines.next(); await wait(12); };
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
} catch (e) { check(false, "erreur : " + String(e.message).slice(0, 400)); }
const text = `${ok} réussis, ${ko} échecs\n${out.join("\n")}`;
console.log(`::${ko ? "error" : "notice"} title=Fenêtres à part::${text.replace(/%/g, "%25").replace(/\r/g, "").replace(/\n/g, "%0A").slice(0, 3900)}`);
app.kill(); ps.kill();
spawnSync("taskkill", ["/f", "/im", "notes.exe"]);
process.exit(ko ? 1 : 0);
