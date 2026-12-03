// The Browser view with background work, live (viewport plan Task 2.10):
// `pnpm shots apps/server/scripts/shots/viewport-browser-tasks.capture.mjs`. The fake claude's turn waits 12 s (or
// until interrupted), then starts a background shell (the recorded background-bash fixture, cut before the shell
// ends) and ends. So a takeover during the turn stops it and then waits for the shell: "pausing for tasks". The shell
// never finishes and the fake never answers `stop_task`, so a Stop and take over shows "stopping" until the runtime's
// 10 s bound, then `stop_failed`.
import { isControl, viewportKit } from "./viewport.lib.mjs";

const kit = viewportKit();
const shot = (name, fn, more = [], opts = {}) => ({
  name,
  route: "/",
  setup: [fn, ...more],
  ...opts,
});
const SHELL = { emit: { fixture: "background-bash-start-finish", lines: [2, 9] } };

/** An agent in a turn (no background work yet). */
async function working() {
  const a = await kit.agent();
  await kit.message(a.ref, "Start the export in the background.");
  await kit.until(a.ref, (x) => x.turnOpen);
  return a;
}
/** An agent between turns whose live summary lists one running background shell. */
async function busy() {
  const a = await kit.agent();
  await kit.message(a.ref, "Start the export in the background.");
  await kit.until(a.ref, (x) => !x.turnOpen && x.background?.tasks?.length > 0);
  return a;
}
/** This window takes over during the turn: the turn stops, leaving the shell, so the takeover keeps pausing. */
async function pausingForTasks(page) {
  const a = await working();
  await kit.open(page, a.ref);
  await kit.live(page);
  await page.getByRole("button", { name: "Take over", exact: true }).click();
  await page.getByText("its background work is still running").waitFor();
  return a;
}
const confirmStop = async (page) => {
  await page.getByRole("button", { name: "Stop and take over…" }).click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).first().waitFor();
};

export default {
  fakes: {
    claude: {
      onUser: [
        { emit: { fixture: "background-bash-start-finish", lines: [1, 1] } },
        { longTool: 12_000 },
        SHELL,
      ],
      onInterrupt: [SHELL],
    },
  },
  async seed(s) {
    await kit.init(s);
  },
  shots: kit.only([
    shot("tasks-watching", async (page) => {
      const a = await busy();
      await kit.open(page, a.ref);
      await kit.live(page);
    }),
    shot("tasks-stop-confirm-from-watching", async (page) => {
      const a = await busy();
      await kit.open(page, a.ref);
      await kit.live(page);
      await page.getByRole("button", { name: "Take over", exact: true }).click();
      await page.getByRole("alertdialog").or(page.getByRole("dialog")).first().waitFor();
    }),
    shot("tasks-stop-confirm-several", async (page) => {
      // Helped: the server's refused{background_work} naming two tasks, sent to the page's own socket (the fake
      // keeps one shell running), opens the confirm with the server's list.
      const a = await busy();
      const ctl = await kit.proxy(page);
      await kit.open(page, a.ref);
      await kit.live(page);
      ctl.page.send(
        JSON.stringify({
          type: "refused",
          code: "background_work",
          background: [
            { taskId: "t-export", kind: "shell", description: "Export the invoices to CSV" },
            { taskId: "t-crawl", kind: "shell", description: "Crawl the vendor portal" },
          ],
        }),
      );
      await page.getByRole("alertdialog").or(page.getByRole("dialog")).first().waitFor();
    }),
    shot("tasks-pausing", pausingForTasks),
    shot("tasks-stop-confirm-from-pausing", async (page) => {
      await pausingForTasks(page);
      await confirmStop(page);
    }),
    shot("tasks-stopping", async (page) => {
      await pausingForTasks(page);
      await confirmStop(page);
      await page.getByRole("button", { name: /^Stop \d+ tasks? and take over$/ }).click();
      await page.getByText("stopping its background work").waitFor();
    }),
    shot("tasks-stop-failed", async (page) => {
      await pausingForTasks(page);
      await confirmStop(page);
      await page.getByRole("button", { name: /^Stop \d+ tasks? and take over$/ }).click();
      await page.getByText("Couldn't stop").waitFor({ timeout: 20_000 });
    }),
    shot("tasks-other-pausing", async (page) => {
      const a = await working();
      const ada = await kit.sock(kit.ada, a.ref);
      ada.send({ type: "take_over" });
      await ada.until((m) => isControl("driver", "pausing")(m) && m.pausingFor === "tasks");
      await kit.open(page, a.ref);
      await kit.live(page);
      await page.getByText("background work is still running").waitFor();
    }),
    shot("tasks-other-stopping", async (page) => {
      const a = await busy();
      const ada = await kit.sock(kit.ada, a.ref);
      ada.send({ type: "take_over", stopBackground: true });
      await ada.until((m) => m.type === "control" && m.stopping === true);
      await kit.open(page, a.ref);
      await kit.live(page);
      await page.getByText("stopping Scout's background work").waitFor();
    }),
    shot("tasks-session-stop-failed", async (page) => {
      // An upgraded takeover whose stop failed (a fresh one that stopped nothing records no row, by design).
      await pausingForTasks(page);
      await confirmStop(page);
      await page.getByRole("button", { name: /^Stop \d+ tasks? and take over$/ }).click();
      await page.getByText("Couldn't stop").waitFor({ timeout: 20_000 });
      await kit.view(page, "Session");
      await page
        .getByText(/go ahead/)
        .first()
        .waitFor();
    }),
  ]),
};
