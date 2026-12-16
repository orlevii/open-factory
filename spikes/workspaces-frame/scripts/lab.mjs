// B3 + B7: downloads, file picker, clipboard, popups, top navigation, fullscreen, notifications, SW, storage, WebSocket from inside the frame.
// usage: lab.mjs <browser> [auth=token|cookie] [plain]
import { SHELL, frameOf, labClick, lab, launch, out, signInUI, sleep, until } from "./lib.mjs";
const kind = process.argv[2] ?? "chromium";
const auth = process.argv[3] ?? "token";
const plain = process.argv[4] === "plain";
const ctx = await launch(kind, `lab-${kind}-${auth}`);
const page = await ctx.newPage();
const sockets = [];
page.on("websocket", (w) => { const r = { url: w.url().replace(/sig=[^&]+/, "sig=…"), events: [] }; sockets.push(r); w.on("close", () => r.events.push("close")); w.on("framereceived", () => r.events.push("frame")); w.on("socketerror", (e) => r.events.push("error")); });
await signInUI(page, "a", auth === "cookie" ? "cookie" : "");
await page.goto(`${SHELL}/w/a/embed-lab.html${plain ? "?plain=1" : ""}`.replace("?plain=1", "") + (plain || auth === "cookie" ? `?${[plain ? "plain=1" : "", auth === "cookie" ? "auth=cookie" : ""].filter(Boolean).join("&")}` : ""));
await until(() => frameOf(page)?.url().includes("embed-lab"), 15000, "lab loaded");
await sleep(1500);
const fr = frameOf(page);
out("markup", await page.evaluate(() => { const f = document.getElementById("ws"); return { sandbox: f.getAttribute("sandbox"), allow: f.allow, referrerpolicy: f.referrerPolicy }; }));
out("embed", { kind, auth, plain });
// downloads
for (const id of ["dl", "dl-blank"]) {
  try {
    const [d] = await Promise.all([page.waitForEvent("download", { timeout: 6000 }), fr.click(`#${id}`)]);
    const path = await d.path();
    out(`download ${id}`, { name: d.suggestedFilename(), failure: await d.failure(), bytes: (await import("node:fs")).readFileSync(path, "utf8").length });
  } catch (e) { out(`download ${id}`, "FAILED " + String(e.message).split("\n")[0]); }
}
// file picker (real chooser + change event)
try {
  const [fc] = await Promise.all([page.waitForEvent("filechooser", { timeout: 5000 }), fr.click("#file")]);
  (await import("node:fs")).writeFileSync("/tmp/dev-ws-check/pick.txt", "picked");
  await fc.setFiles("/tmp/dev-ws-check/pick.txt");
  await sleep(500);
  out("file picker", (await lab(fr)).file);
} catch (e) { out("file picker", "FAILED " + String(e.message).split("\n")[0]); }
for (const id of ["copy", "paste", "fs", "notif", "top", "sw", "storage"]) {
  try { await labClick(fr, id); } catch (e) { out(id, "click failed " + e.message.split("\n")[0]); }
}
const R = await lab(fr);
out("clipboard write", R.copy); out("clipboard read", R.paste); out("fullscreen", R.fs); out("notifications permission", R.notif);
out("top navigation attempts", R.top); out("top URL after", page.url());
out("server SW in frame", R.sw); out("storage in frame", R.storage);
// popup
try {
  const [pop] = await Promise.all([ctx.waitForEvent("page", { timeout: 5000 }), fr.click("#popup")]);
  await pop.waitForLoadState();
  out("popup", { url: pop.url(), openerInPopup: await pop.evaluate(() => !!window.opener), lab: (await lab(fr)).popup });
  await pop.close();
} catch (e) { out("popup", "FAILED " + String(e.message).split("\n")[0]); }
// websocket
await labClick(fr, "ws"); await sleep(1200);
out("lab ws state", (await lab(fr)).ws);
out("cookies stored for a.localhost", (await ctx.cookies("https://a.localhost:3221")).map((c) => ({ n: c.name, sameSite: c.sameSite, partitioned: c.partitionKey ?? null })));
out("sockets seen", sockets);
await ctx.close();
