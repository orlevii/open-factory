import { launch, out } from "./lib.mjs";
const u = process.argv[2];
const ctx = await launch("webkit", "probe");
const p = await ctx.newPage();
try { await p.goto(u, { timeout: 10000 }); out(u, "ok " + (await p.title()) + " " + (await p.content()).length); } catch (e) { out(u, String(e.message).split("\n")[0]); }
await ctx.close().catch(()=>{});
