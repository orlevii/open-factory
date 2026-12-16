// Which iframe attributes are actually needed: drop one sandbox token / allow entry at a time and re-run the lab.   usage: attrs.mjs <kind>
import { SHELL, frameOf, launch, out, signInUI, sleep, until, go } from "./lib.mjs";
const kind = process.argv[2] ?? "chromium";
const FULL = ["allow-scripts", "allow-same-origin", "allow-forms", "allow-popups", "allow-popups-to-escape-sandbox", "allow-downloads", "allow-modals", "allow-storage-access-by-user-activation"];
const ctx = await launch(kind, `attrs-${kind}`);
const page = await ctx.newPage();
await signInUI(page, "a");
async function run(label, sandbox, allow) {
  const q = new URLSearchParams({ sandbox, allow });
  await go(page, `${SHELL}/w/a/embed-lab.html?${q}`);
  await until(() => frameOf(page)?.url().includes("embed-lab"), 15000, "lab").catch(() => {});
  await sleep(1500);
  const fr = frameOf(page);
  const r = { label };
  try {
    r.loads = !!(await fr.evaluate(() => !!window.__lab).catch(() => false));
    r.signedIn = !!(await fr.evaluate(() => !!localStorage.getItem("brownie.token")).catch(() => false));
    try { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 3000 }), fr.click("#dl", { timeout: 2000 })]); r.download = (await d.failure()) ?? "ok"; } catch { r.download = "FAIL"; }
    for (const id of ["copy", "popup", "fs", "storage"]) { await fr.click(`#${id}`, { timeout: 2000 }).catch(() => {}); await sleep(500); }
    const L = await fr.evaluate(() => window.__lab).catch(() => ({}));
    r.clipboardWrite = L.copy ?? "?"; r.popup = L.popup ?? "?"; r.fullscreen = L.fs ?? "?"; r.localStorage = L.storage?.localStorage ?? "?";
    for (const p of ctx.pages()) if (p !== page) await p.close().catch(() => {});
  } catch (e) { r.err = e.message.split("\n")[0]; }
  r.clipboardWrite = String(r.clipboardWrite).slice(0, 40); r.fullscreen = String(r.fullscreen).slice(0, 40); r.localStorage = String(r.localStorage).slice(0, 40);
  out("variant", r);
}
const ALLOW = "clipboard-read; clipboard-write; fullscreen";
await run("full markup", FULL.join(" "), ALLOW);
for (const t of FULL) await run(`without sandbox ${t}`, FULL.filter((x) => x !== t).join(" "), ALLOW);
await run("without allow=clipboard-write", FULL.join(" "), "clipboard-read; fullscreen");
await run("without allow=fullscreen", FULL.join(" "), "clipboard-read; clipboard-write");
await ctx.close();
