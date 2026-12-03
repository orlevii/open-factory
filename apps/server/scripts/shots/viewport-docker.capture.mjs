// The Browser view for a Docker agent (viewport plan PR 4, spec §8.2): the non-live source states and the live one
// as a control. `SHOTS_PORT=3168 pnpm shots apps/server/scripts/shots/viewport-docker.capture.mjs --out <dir>`.
//
// The shots server has no Docker agent, so `unreachable` and `stopped` are reached as for a local agent (a port
// nothing listens on; the stream closing after it was live), and `hibernated` (only a Docker agent's relay sends it)
// is the message the relay sends, `source{connected:false, reason:"hibernated"}`, written onto the page's own socket
// by a Playwright route that also keeps the fake stream's frames, status and source from overriding it. Writes
// INDEX.md (file, state, theme, width, source) beside the shots.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { viewportKit } from "./viewport.lib.mjs";

const kit = viewportKit();
const argv = process.argv;
const out = argv.includes("--out") ? path.resolve(argv[argv.indexOf("--out") + 1]) : undefined;

/** A shot whose whole setup is `fn`; the page loads "/" first, then the agent's view. */
const shot = (name, state, source, fn) => ({ name, state, source, route: "/", setup: [fn] });

async function takeOver(page) {
  await page.getByRole("button", { name: "Take over", exact: true }).click();
  await page.getByText("is paused while you have the browser").waitFor();
}
/** With no source a driver has no Zoom or Keyboard (a phone's strip), nothing to zoom or type into. */
async function noToggles(page) {
  for (const name of ["Zoom", "Keyboard"])
    if (await page.getByRole("button", { name, exact: true }).count())
      throw new Error(`a driver with no source still has ${name}`);
}
async function driving(page, a = undefined) {
  a ??= await kit.agent();
  await kit.open(page, a.ref);
  await kit.live(page);
  await takeOver(page);
  return a;
}

/**
 * Routes the page's viewport socket: everything passes both ways, except the server's frame, status and source
 * messages once `relay` is set; `relaySend(m)` then sends `m` to the page as the relay would.
 */
async function relayRoute(page) {
  const ctl = { page: null, mute: false };
  await page.routeWebSocket(/\/api\/agents\/[^/]+\/viewport/, (ws) => {
    const server = ws.connectToServer();
    ctl.page = ws;
    server.onMessage((m) => {
      const drop = ctl.mute && typeof m === "string" && /^\{"type":"(frame|status|source)"/.test(m);
      if (!drop) ws.send(m);
    });
    ws.onMessage((m) => server.send(m));
  });
  ctl.send = (m) => {
    ctl.mute = true;
    ctl.page.send(JSON.stringify(m));
  };
  return ctl;
}
const hibernated = { type: "source", connected: false, reason: "hibernated" };

export default {
  async seed(s) {
    await kit.init(s);
  },
  shots: kit.only([
    shot("live", "live (control)", "real: fake stream", async (page) => {
      const a = await kit.agent();
      await kit.open(page, a.ref);
      await kit.live(page);
      await page.getByText("Live", { exact: true }).waitFor();
    }),
    shot(
      "hibernated",
      "hibernated (wakes-up line, no Retry)",
      "injected: relay source{connected:false, reason:hibernated}",
      async (page) => {
        const a = await kit.agent();
        const ctl = await relayRoute(page);
        await kit.open(page, a.ref);
        await kit.live(page);
        ctl.send(hibernated);
        await page.getByText("Scout is hibernated; its browser stopped with it.").waitFor();
        await page.getByText("It comes back when Scout wakes up").waitFor();
        await page.getByText("Hibernated", { exact: true }).first().waitFor();
        if (await page.getByRole("button", { name: "Retry" }).count())
          throw new Error("a hibernated browser shows Retry");
      },
    ),
    shot("unreachable", "unreachable (Retry)", "real: a port nothing listens on", async (page) => {
      const a = await kit.agent("dead");
      await kit.open(page, a.ref);
      await page.getByText("Can't reach the browser").waitFor();
      await page.getByRole("button", { name: "Retry" }).first().waitFor();
    }),
    shot(
      "stopped",
      "stopped (Retry)",
      "real: the stream closes after it was live",
      async (page) => {
        const a = await kit.agent();
        await kit.open(page, a.ref);
        await kit.live(page);
        await a.fake.close();
        await page.getByText("The browser stopped").waitFor();
        await page.getByRole("button", { name: "Retry" }).first().waitFor();
        await page.getByText("It comes back when Scout opens its browser again").waitFor();
      },
    ),
    shot(
      "driving-stopped",
      "driving, source dropped: stopped (Hand back; no ring, Zoom or Keyboard)",
      "real: the stream closes while driving",
      async (page) => {
        const a = await driving(page);
        await a.fake.close();
        await page.getByText("Hand back so Scout can reopen it", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Hand back" }).first().waitFor();
        await noToggles(page);
      },
    ),
    shot(
      "driving-hibernated",
      "driving, source dropped: hibernated (Hand back, wakes-up line; no ring, Zoom or Keyboard)",
      "injected: relay source{connected:false, reason:hibernated} while driving",
      async (page) => {
        const a = await kit.agent();
        const ctl = await relayRoute(page);
        await driving(page, a);
        ctl.send(hibernated);
        await page.getByText("Hand back so Scout can reopen it when it wakes up").waitFor();
        await page.getByRole("button", { name: "Hand back" }).first().waitFor();
        await noToggles(page);
      },
    ),
  ]),
};

// INDEX.md: one row per shot and variant (the file names are the runner's: <name>.<theme>-<width>.png).
if (out) {
  mkdirSync(out, { recursive: true });
  const names = [
    ["live", "live (control)", "real: fake stream"],
    [
      "hibernated",
      "hibernated (wakes-up line, no Retry)",
      "injected relay message: source{connected:false, reason:hibernated}",
    ],
    ["unreachable", "unreachable (Retry)", "real: a port nothing listens on"],
    ["stopped", "stopped (Retry)", "real: the stream closes after it was live"],
    [
      "driving-stopped",
      "driving, source dropped: stopped (Hand back; no ring, Zoom or Keyboard)",
      "real: the stream closes while driving",
    ],
    [
      "driving-hibernated",
      "driving, source dropped: hibernated (Hand back, wakes-up line; no ring, Zoom or Keyboard)",
      "injected relay message while driving",
    ],
  ];
  const rows = [];
  for (const [n, state, source] of names)
    for (const theme of ["light", "dark"])
      for (const width of [375, 1280])
        rows.push(`| ${n}.${theme}-${width}.png | ${state} | ${theme} | ${width} | ${source} |`);
  writeFileSync(
    path.join(out, "INDEX.md"),
    `# Browser view, non-live source states (PR 4)\n\n| file | state | theme | width | source |\n| --- | --- | --- | --- | --- |\n${rows.join("\n")}\n`,
  );
}
