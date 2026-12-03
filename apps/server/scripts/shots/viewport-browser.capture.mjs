// The Browser view's states, live (viewport plan Task 2.10): `pnpm shots apps/server/scripts/shots/viewport-browser.capture.mjs`.
// Every shot builds its own state on the real server: a fresh agent, the fake stream, scripted sockets for the other
// people and windows (see viewport.lib.mjs). The fake claude's second turn never ends, even when interrupted, so a
// takeover of a working agent stays "Pausing Scout… stopping its turn". Background-work states are in
// viewport-browser-tasks.capture.mjs (their fake keeps a background task running instead).
import { isControl, viewportKit } from "./viewport.lib.mjs";

const kit = viewportKit();
const NOTE = "Logged in; 2FA done, session is good for the day.";

/** A shot whose whole setup is `fn` (plus extra steps); the page loads "/" first, then the agent's view. */
const shot = (name, fn, more = [], opts = {}) => ({
  name,
  route: "/",
  setup: [fn, ...more],
  ...opts,
});
const text = (t) => ({ waitFor: `text=${t}` });

/** A working agent: the first message is answered, the second opens a turn that never ends. */
async function working() {
  const a = await kit.agent();
  await kit.message(a.ref, "Morning! Anything new?");
  await kit.until(a.ref, (x) => x.status === "idle");
  await kit.message(a.ref, "Check the vendor portal for new invoices.");
  await kit.until(a.ref, (x) => x.status === "working");
  return a;
}
async function takeOver(page) {
  await page.getByRole("button", { name: "Take over", exact: true }).click();
  await page.getByText("is paused while you have the browser").waitFor();
}
async function driving(page) {
  const a = await kit.agent();
  await kit.open(page, a.ref);
  await kit.live(page);
  await takeOver(page);
  return a;
}

export default {
  // Each message gets a normal reply (the credential check needs one), then the fake stays busy: the next message
  // opens a turn that never ends, and an interrupt only starts another wait.
  fakes: {
    claude: {
      onUser: [
        { emit: { fixture: "rate-limit-event-allowed", lines: [1, 5] } },
        { longTool: 600_000 },
      ],
      onInterrupt: [{ longTool: 600_000 }],
    },
  },
  async seed(s) {
    await kit.init(s);
  },
  shots: kit.only([
    shot("watching", async (page) => {
      const a = await kit.agent();
      await kit.open(page, a.ref);
      await kit.live(page);
      await page.getByText("Live", { exact: true }).waitFor();
    }),
    shot("other-driving", async (page) => {
      const a = await kit.agent();
      const ada = await kit.sock(kit.ada, a.ref);
      ada.send({ type: "take_over" });
      await ada.until(isControl("driver", "driving"));
      await kit.open(page, a.ref);
      await kit.live(page);
      await page.getByText("Ada Lovelace has the browser").waitFor();
    }),
    shot("other-pausing-turn", async (page) => {
      const a = await working();
      const ada = await kit.sock(kit.ada, a.ref);
      ada.send({ type: "take_over" });
      await ada.until(isControl("driver", "pausing"));
      await kit.open(page, a.ref);
      await kit.live(page);
      await page.getByText("is taking over").waitFor();
    }),
    shot(
      "pausing-turn",
      async (page) => {
        const a = await working();
        await kit.open(page, a.ref);
        await kit.live(page);
        await page.getByRole("button", { name: "Take over", exact: true }).click();
        await page.getByText("stopping its turn").waitFor();
      },
      [{ clock: 42_000 }, text("· 0:4")],
    ),
    shot("driving", async (page) => {
      // The frame without focus: the hint says how to give it the keys.
      const a = await kit.agent();
      await kit.sock(kit.ada, a.ref); // Ada watches
      await kit.open(page, a.ref);
      await kit.live(page);
      await takeOver(page);
      await page.getByText("1 other watching").waitFor();
      await page.evaluate(() =>
        document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined,
      );
      // The hint reads so only once the frame lost focus. On a phone (a coarse pointer) it is in the page but
      // hidden, so there it is waited for as attached.
      const phone = (page.viewportSize()?.width ?? 1280) < 500;
      await page
        .getByText("Click the page to type")
        .waitFor(phone ? { state: "attached" } : undefined);
    }),
    shot("driving-focused", async (page) => {
      // The frame with focus (its 2px signal ring): the keys go to the browser.
      const a = await kit.agent();
      await kit.sock(kit.ada, a.ref); // Ada watches
      await kit.open(page, a.ref);
      await kit.live(page);
      await takeOver(page);
      await page.getByText("1 other watching").waitFor();
      await page.locator("[data-remote-frame]").first().focus();
    }),
    shot("watchers-open", async (page) => {
      const a = await kit.agent();
      await kit.sock(kit.ada, a.ref); // Ada watches
      await kit.open(page, a.ref);
      await kit.live(page);
      await takeOver(page);
      await page.getByRole("button", { name: "1 other watching" }).click();
      await page.getByRole("dialog").getByText("Ada Lovelace").waitFor();
    }),
    shot(
      "keyboard-pressed",
      async (page) => {
        await driving(page);
        await page.getByRole("button", { name: "Keyboard" }).click();
        await page.locator("button[aria-pressed=true]", { hasText: "Keyboard" }).waitFor();
      },
      [],
      { widths: [375] },
    ),
    shot("hand-back-failed", async (page) => {
      // Helped: the server's error{hand_back_failed} is sent to the page's own socket while it drives.
      const a = await kit.agent();
      const ctl = await kit.proxy(page);
      await kit.open(page, a.ref);
      await kit.live(page);
      await takeOver(page);
      ctl.page.send(JSON.stringify({ type: "error", code: "hand_back_failed" }));
      await page.getByText("Couldn't hand back. Try again.").waitFor();
    }),
    shot("handed-back-restart", async (page) => {
      // Helped: the server's handed_back{server_restart} is sent to the page's own socket while it watches.
      const a = await kit.agent();
      const ctl = await kit.proxy(page);
      await kit.open(page, a.ref);
      await kit.live(page);
      ctl.page.send(
        JSON.stringify({ type: "handed_back", by: "@factory", reason: "server_restart" }),
      );
      await page.getByText("Handed back: the factory restarted").waitFor();
    }),
    shot("hand-back-note", async (page) => {
      await driving(page);
      await page.getByRole("button", { name: "Hand back" }).click();
      await page.getByPlaceholder("e.g. Logged in").fill(NOTE);
    }),
    shot("handed-back", async (page) => {
      await driving(page);
      await page.getByRole("button", { name: "Hand back" }).click();
      await page.getByPlaceholder("e.g. Logged in").fill(NOTE);
      await page.keyboard.press("Enter");
      await page.getByText("Handed back ·").waitFor();
    }),
    shot("grace-you", async (page) => {
      const a = await kit.agent();
      const ctl = await kit.proxy(page);
      await kit.open(page, a.ref);
      await kit.live(page);
      await takeOver(page);
      ctl.drop();
      await page.getByText("Connection lost").waitFor();
    }),
    shot("grace-other", async (page) => {
      const a = await kit.agent();
      const ada = await kit.sock(kit.ada, a.ref);
      ada.send({ type: "take_over" });
      await ada.until(isControl("driver", "driving"));
      await kit.open(page, a.ref);
      await kit.live(page);
      ada.ws.terminate();
      await page.getByText("connection dropped").waitFor();
    }),
    shot("drive-here", async (page) => {
      const a = await kit.agent();
      const mine = await kit.sock(kit.dana, a.ref);
      mine.send({ type: "take_over" });
      await mine.until(isControl("driver", "driving"));
      await kit.open(page, a.ref);
      await kit.live(page);
      await page.getByText("You have the browser in another window").waitFor();
    }),
    shot("moved", async (page) => {
      const a = await driving(page);
      const mine = await kit.sock(kit.dana, a.ref);
      mine.send({ type: "take_over" });
      await page.getByText("Moved to another window").waitFor();
    }),
    shot("refused-driver-present", async (page) => {
      // The race, recreated: Ada drives; this window's own socket sends a take_over as a click that crossed hers
      // would (the strip itself holds Take over once it knows), and the server refuses it.
      const a = await kit.agent();
      const ctl = await kit.proxy(page);
      await kit.open(page, a.ref);
      await kit.live(page);
      const ada = await kit.sock(kit.ada, a.ref);
      ada.send({ type: "take_over" });
      await page.getByText("Ada Lovelace has the browser").waitFor();
      ctl.inject({ type: "take_over" });
      await page.getByText("took the browser first").waitFor();
    }),
    shot("empty", async (page) => {
      const a = await kit.agent("none");
      await kit.open(page, a.ref);
      await page.getByText("hasn't shared a browser").waitFor();
    }),
    shot("source-connecting", async (page) => {
      const a = await kit.agent("silent");
      await kit.open(page, a.ref);
      await page.getByText("Connecting…").first().waitFor();
    }),
    shot("source-unreachable", async (page) => {
      const a = await kit.agent("dead");
      await kit.open(page, a.ref);
      await page.getByText("Can't reach the browser").waitFor();
    }),
    shot("source-stopped", async (page) => {
      const a = await kit.agent();
      await kit.open(page, a.ref);
      await kit.live(page);
      await a.fake.close();
      await page.getByText("The browser stopped").waitFor();
    }),
    shot("source-stopped-driving", async (page) => {
      const a = await driving(page);
      await a.fake.close();
      await page.getByText("Hand back so Scout can reopen it").waitFor();
    }),
    shot("chat-you-drive", async (page) => {
      const a = await driving(page);
      await kit.message(a.ref, "When you're back, file the weekly vendor report.");
      await kit.view(page, "Chat");
      // The header's live line ("You have the browser · Return") shows from 640px; below, the composer note
      // links back ("· Open browser").
      await page.getByText("Waits until you hand back the browser").first().waitFor();
    }),
    shot(
      "chat-you-drive-details-closed",
      async (page) => {
        // The live line shares the header with the view nav: with Agent details closed it has room to show.
        const a = await driving(page);
        await kit.message(a.ref, "When you're back, file the weekly vendor report.");
        const details = page.locator("button[aria-label='Agent details'][aria-expanded=true]");
        if (await details.count()) await details.first().click();
        await kit.view(page, "Chat");
        await page.getByText("Return", { exact: true }).waitFor();
      },
      [],
      { widths: [1280] },
    ),
    shot("chat-other-drives", async (page) => {
      const a = await kit.agent();
      const ada = await kit.sock(kit.ada, a.ref);
      ada.send({ type: "take_over" });
      await ada.until(isControl("driver", "driving"));
      await kit.message(a.ref, "When you're back, file the weekly vendor report.");
      await kit.open(page, a.ref, "chat");
      await page.getByText("Waits until the browser is handed back").first().waitFor();
    }),
    shot(
      "chat-other-drives-details-open",
      async (page) => {
        // The composer note beside Agent details at 1280: the narrowest toolbar a desktop gets.
        const a = await kit.agent();
        const ada = await kit.sock(kit.ada, a.ref);
        ada.send({ type: "take_over" });
        await ada.until(isControl("driver", "driving"));
        await kit.message(a.ref, "When you're back, file the weekly vendor report.");
        await kit.open(page, a.ref, "chat");
        const closed = page.locator("button[aria-label='Agent details'][aria-expanded=false]");
        if (await closed.count()) await closed.first().click();
        await page
          .locator("button[aria-label='Agent details'][aria-expanded=true]")
          .first()
          .waitFor();
        await page.getByText("Waits until the browser is handed back").first().waitFor();
      },
      [],
      { widths: [1280] },
    ),
    shot(
      "chat-other-drives-details-closed",
      async (page) => {
        // The header while Ada drives, from the Chat with Agent details closed: the short badge and the live line.
        const a = await kit.agent();
        const ada = await kit.sock(kit.ada, a.ref);
        ada.send({ type: "take_over" });
        await ada.until(isControl("driver", "driving"));
        await kit.message(a.ref, "When you're back, file the weekly vendor report.");
        await kit.open(page, a.ref, "chat");
        const details = page.locator("button[aria-label='Agent details'][aria-expanded=true]");
        if (await details.count()) await details.first().click();
        await page.getByText("Ada Lovelace has the browser").first().waitFor();
      },
      [],
      { widths: [1280] },
    ),
    shot("restart-held-menu", async (page) => {
      const a = await kit.agent();
      const ada = await kit.sock(kit.ada, a.ref);
      ada.send({ type: "take_over" });
      await ada.until(isControl("driver", "driving"));
      await kit.open(page, a.ref, "session");
      await page.locator("button[aria-label='Actions for Scout']").first().click();
      await page.locator("[role=menu], [role=dialog]").first().waitFor();
    }),
    shot("session-live-rows", async (page) => {
      // Live rows: Ada takes over and hands back with a note; Dana takes over and the drive ends by moving windows.
      const a = await kit.agent();
      const ada = await kit.sock(kit.ada, a.ref);
      ada.send({ type: "take_over" });
      await ada.until(isControl("driver", "driving"));
      ada.send({ type: "hand_back", note: NOTE });
      await ada.until((m) => m.type === "handed_back");
      const one = await kit.sock(kit.dana, a.ref);
      one.send({ type: "take_over" });
      await one.until(isControl("driver", "driving"));
      const two = await kit.sock(kit.dana, a.ref);
      two.send({ type: "take_over" });
      await two.until(isControl("driver", "driving"));
      two.send({ type: "hand_back" });
      await two.until((m) => m.type === "handed_back");
      await kit.open(page, a.ref, "session");
      await page.getByText("handed the browser back").last().waitFor();
    }),
    shot("session-stop-rows", async (page, s) => {
      // Seeded rows (the fake can't make stop_task succeed): an upgrade's stop that took over, and one that didn't.
      const a = await kit.agent("none");
      const me = (await s.api("GET", "/api/me")).json.ref;
      const by = `<@${me}|dana>`;
      const [{ id }] = await s.sql(`select id from principals where ref = '${a.ref}'`);
      const t = Date.now() - 30 * 60_000;
      const iso = (min) => new Date(t + min * 60_000).toISOString();
      const tasks = ["Watch the nightly build", "Crawl the docs site"];
      const rows = [
        [0, { type: "viewport_tasks_stopped", by, tasks, tookOver: true }],
        [0, { type: "viewport_takeover", by, stoppedBackground: tasks }],
        [
          4,
          {
            type: "viewport_handback",
            by,
            driver: by,
            from: iso(0),
            to: iso(4),
            reason: "handed_back",
            note: NOTE,
          },
        ],
        [10, { type: "viewport_tasks_stopped", by, tasks: [tasks[0]], tookOver: false }],
        [
          10,
          {
            type: "viewport_handback",
            by: "@factory",
            driver: by,
            from: iso(10),
            to: iso(10),
            reason: "stop_failed",
          },
        ],
      ];
      let seq = 1;
      for (const [min, e] of rows)
        await s.sql(
          `insert into session_events (agent_id, seq, type, payload, at) values ('${id}', ${seq++}, '${e.type}', '${JSON.stringify(e).replace(/'/g, "''")}'::jsonb, '${iso(min)}')`,
        );
      await kit.open(page, a.ref, "session");
      await page.getByText("to take over the browser").first().waitFor();
    }),
  ]),
};
