// B4: deep links, mirrored route, reload, Back. Uses the real router's public routes (/sign-in, /sign-up) signed out.
import { SHELL, frameOf, launch, out, sleep, until } from "./lib.mjs";
const kind = process.argv[2] ?? "chromium";
const ctx = await launch(kind, `b4-${kind}`);
const nav = async (page, path) => { await frameOf(page).evaluate((p) => window.dispatchEvent(new CustomEvent("brownie:navigate", { detail: p })), path); await sleep(900); };
const state = async (page) => ({ shell: new URL(page.url()).pathname + new URL(page.url()).search, frame: frameOf(page).url().replace("https://a.localhost:3221", ""), len: await page.evaluate(() => history.length) });
for (const mode of ["push", "replace"]) {
  const page = await ctx.newPage();
  await page.goto(`${SHELL}/w/a/?mirror=${mode}`);
  await until(() => frameOf(page)?.url().includes("/sign-in"), 20000, "sign-in");
  await sleep(800);
  out(`[${mode}] start`, await state(page));
  await nav(page, "/sign-up"); out(`[${mode}] frame navigates to /sign-up`, await state(page));
  await nav(page, "/sign-in?step=2"); out(`[${mode}] then /sign-in?step=2`, await state(page));
  await page.goBack(); await sleep(1200); out(`[${mode}] Back #1`, await state(page));
  await page.goBack(); await sleep(1200); out(`[${mode}] Back #2`, await state(page));
  if (mode === "push") { await page.goBack(); await sleep(1200); out(`[${mode}] Back #3`, await state(page)); }
  await page.goForward(); await sleep(1200); out(`[${mode}] Forward`, await state(page));
  await page.reload(); await sleep(3000); out(`[${mode}] reload shell`, await state(page));
  await page.close();
}
// deep link into a workspace path
const p = await ctx.newPage();
await p.goto(`${SHELL}/w/a/sign-up`); await sleep(3500);
out("deep link /w/a/sign-up", await state(p));
await ctx.close();
