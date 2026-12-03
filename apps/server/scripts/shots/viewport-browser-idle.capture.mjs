// The Browser view's idle countdown, live (viewport plan Task 2.10):
// `pnpm shots apps/server/scripts/shots/viewport-browser-idle.capture.mjs`. The server warns 9 minutes into a drive
// with no input; at time x10 that is 54 s of wall time, and the hand-back follows 6 s later. Its own file because the
// speed-up also shortens the 2-minute grace the other states need.
import { isControl, viewportKit } from "./viewport.lib.mjs";

const kit = viewportKit();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default {
  timeScale: 10,
  async seed(s) {
    await kit.init(s);
  },
  shots: kit.only([
    {
      // Live: 10 minutes without input at time x10 (about 60 s of wall time).
      name: "handed-back-idle",
      route: "/",
      setup: [
        async (page) => {
          const a = await kit.agent();
          const ctl = await kit.proxy(page);
          await kit.open(page, a.ref);
          await kit.live(page);
          await page.getByRole("button", { name: "Take over", exact: true }).click();
          await page.getByText("is paused while you have the browser").waitFor();
          for (let i = 0; i < 400; i++) {
            if (ctl.seen.some((m) => m.type === "handed_back")) break;
            await sleep(250);
          }
          await page.getByText("Handed back: no input for 10 minutes").waitFor({ timeout: 5000 });
        },
      ],
    },
    {
      // Live: Ada drives and her connection drops; the 2-minute grace runs out (12 s at time x10).
      name: "handed-back-their-connection",
      route: "/",
      setup: [
        async (page) => {
          const a = await kit.agent();
          const ada = await kit.sock(kit.ada, a.ref);
          ada.send({ type: "take_over" });
          await ada.until(isControl("driver", "driving"));
          await kit.open(page, a.ref);
          await kit.live(page);
          await page.getByText("Ada Lovelace has the browser").waitFor();
          ada.ws.terminate();
          await page
            .getByText("Handed back: their connection dropped")
            .waitFor({ timeout: 40_000 });
        },
      ],
    },
    {
      // Live: Dana drives in another window and that window's connection drops; this one says "your".
      name: "handed-back-your-connection",
      route: "/",
      setup: [
        async (page) => {
          const a = await kit.agent();
          const mine = await kit.sock(kit.dana, a.ref);
          mine.send({ type: "take_over" });
          await mine.until(isControl("driver", "driving"));
          await kit.open(page, a.ref);
          await kit.live(page);
          await page.getByText("You have the browser in another window").waitFor();
          mine.ws.terminate();
          await page.getByText("Handed back: your connection dropped").waitFor({ timeout: 40_000 });
        },
      ],
    },
    {
      name: "driving-countdown",
      route: "/",
      setup: [
        async (page) => {
          const a = await kit.agent();
          const ctl = await kit.proxy(page);
          await kit.open(page, a.ref);
          await kit.live(page);
          await page.getByRole("button", { name: "Take over", exact: true }).click();
          await page.getByText("is paused while you have the browser").waitFor();
          let warned;
          for (let i = 0; i < 400 && !warned; i++) {
            warned = ctl.seen.find((m) => m.type === "control" && m.idleAt);
            if (!warned) await sleep(250);
          }
          if (!warned) throw new Error("no idle warning from the server");
          // The page's clock is pinned (the runner's), so its 60 s-mark timer is moved there by hand; the runner
          // pins the clock to the server's virtual time again just before the screenshot.
          await page.clock.fastForward(10 * 60_000);
          await page.clock.setFixedTime(Date.parse(warned.idleAt) - 55_000);
          await page.getByText(/Handing back in \d:\d\d/).waitFor({ timeout: 5000 });
        },
      ],
    },
  ]),
};
