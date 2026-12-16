/// <reference lib="dom" />
// A browser e2e of the shell's frame flow (plan Task 9 step 5; Review Focus 1, 2 and 5). Not part of CI: there is
// no browser there. It drives the shell's dev server and two real Brownie servers, each with a fresh database (the
// first sign-up bootstraps the owner, so a server that already has a user fails the sign-up step):
//
//   node --import tsx apps/shell/e2e/frame.e2e.ts --browser chromium \
//     --shell http://localhost:5174 --a http://localhost:3233 --b http://localhost:3235
//
// Each server runs with BROWNIE_CLIENT_ORIGINS=<shell origin>; the shell must be a dev build (only a dev build adds
// an http://localhost server). The flags can also come from E2E_BROWSER, E2E_SHELL, E2E_A and E2E_B; --gone is a
// localhost origin nothing listens on (default http://localhost:3239), --shots a folder for screenshots. The browser
// is playwright-core's, at the revision the repo pins. Only erasable TypeScript, so a plain `node` that strips types
// (24+) runs it too. WebKit needs system libraries a host may lack; then copy this file and playwright-core into a
// scratch folder (<dir>/e2e/frame.e2e.ts, <dir>/node_modules/playwright-core) and run it in the image of the pinned
// version, mounting only that folder:
//
//   docker run --rm --network host --user "$(id -u):$(id -g)" -v <dir>:<dir> \
//     mcr.microsoft.com/playwright:v<version>-noble node <dir>/e2e/frame.e2e.ts --browser webkit --shell …
//
// Two steps are fixtures, not the flow: onboarding is skipped through the API with the frame's own token, and the
// stopped server is a stored record for --gone. A switch is the rail's pushState (the rail comes in PR3c). Every
// step prints PASS or FAIL; the exit code is the number of failures. Nothing outside the browser context it opens
// is changed, and that context is closed.
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Frame,
  firefox,
  type Page,
  webkit,
} from "playwright-core";

const { values: args } = parseArgs({
  options: {
    browser: { type: "string" },
    shell: { type: "string" },
    a: { type: "string" },
    b: { type: "string" },
    gone: { type: "string" },
    shots: { type: "string" },
    headed: { type: "boolean", default: false },
  },
});

const BROWSERS = { chromium, firefox, webkit } as const;
const browserName = args.browser ?? process.env.E2E_BROWSER ?? "chromium";
if (!(browserName in BROWSERS))
  throw new Error(`--browser must be one of ${Object.keys(BROWSERS)}`);
const SHELL = new URL(args.shell ?? process.env.E2E_SHELL ?? "http://localhost:5174").origin;
const A = new URL(args.a ?? process.env.E2E_A ?? "http://localhost:3233").origin;
const B = new URL(args.b ?? process.env.E2E_B ?? "http://localhost:3235").origin;
const GONE = new URL(args.gone ?? process.env.E2E_GONE ?? "http://localhost:3239").origin;
const SHOTS = args.shots ?? process.env.E2E_SHOTS;
const hostOf = (origin: string) => new URL(origin).host;

/** Long enough for a cold dev server's first module graph; the load watchdog alone is 20 s. */
const STEP_MS = 30_000;
const UNREACHABLE_MS = 45_000;

type Result = { step: string; ok: boolean; detail: string };
const results: Result[] = [];
const consoleLines: string[] = [];

function record(step: string, ok: boolean, detail = "") {
  results.push({ step, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${step}${detail ? ` (${detail})` : ""}`);
}

/** Runs one step; a throw is that step's failure, and the flow goes on where it can. */
async function step(name: string, fn: () => Promise<string | undefined>) {
  try {
    record(name, true, (await fn()) ?? "");
  } catch (error) {
    record(name, false, error instanceof Error ? error.message.split("\n")[0] : String(error));
  }
}

async function until<T>(
  what: string,
  fn: () => Promise<T | null | undefined | false>,
  timeout = STEP_MS,
): Promise<T> {
  const end = Date.now() + timeout;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v !== null && v !== undefined && v !== false) return v;
    } catch (error) {
      last = error;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(
    `timed out waiting for ${what}${last instanceof Error ? `: ${last.message.split("\n")[0]}` : ""}`,
  );
}

/** The shell's path, search and hash. */
const shellHref = (page: Page) => {
  const u = new URL(page.url());
  return `${u.pathname}${u.search}${u.hash}`;
};

async function urlIs(page: Page, expected: string | RegExp, timeout = STEP_MS) {
  await until(
    `the address bar to read ${expected}`,
    async () => {
      const href = shellHref(page);
      return typeof expected === "string" ? href === expected : expected.test(href);
    },
    timeout,
  ).catch((error: Error) => {
    throw new Error(`${error.message}; it reads ${shellHref(page)}`);
  });
}

function frameOf(page: Page, origin: string): Frame | undefined {
  return page.frames().find((f) => f.url().startsWith(`${origin}/`));
}

const frameLocator = (page: Page, origin: string) => page.frameLocator(`iframe[src^="${origin}/"]`);

/** The workspace records in the shell's IndexedDB, without their tokens (never printed). */
async function storedWorkspaces(page: Page) {
  return page.evaluate(
    () =>
      new Promise<{ host: string; lastPath: string; hasToken: boolean }[]>((resolve, reject) => {
        const req = indexedDB.open("brownie-shell", 1);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const all = db.transaction("workspaces").objectStore("workspaces").getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => {
            db.close();
            resolve(
              (all.result as { host: string; lastPath: string; token: unknown }[]).map((w) => ({
                host: w.host,
                lastPath: w.lastPath,
                hasToken: typeof w.token === "string" && w.token.length > 0,
              })),
            );
          };
        };
      }),
  );
}

/** A switch as the rail makes it (PR3c): one `pushState` of `/w/<host><path>`, which the router's history hears. */
async function railSwitch(page: Page, href: string) {
  await page.evaluate((to) => {
    const index = (window.history.state?.__TSR_index ?? 0) + 1;
    const key = Math.random().toString(36).slice(2, 10);
    window.history.pushState({ __TSR_index: index, key, __TSR_key: key }, "", to);
  }, href);
}

const historyLength = (page: Page) => page.evaluate(() => window.history.length);

/** Marks the shell document; a reload loses the mark. */
async function markDocument(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { __e2e: boolean }).__e2e = true;
  });
}
const sameDocument = (page: Page) =>
  page.evaluate(() => (window as unknown as { __e2e?: boolean }).__e2e === true);

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${browserName}-${name}.png`) });
}

/**
 * Signs up the server's first user in its frame and returns once the frame has left /sign-up. If the browser blocks
 * the form's submission (the sandbox has no `allow-forms`), the step fails and the form's submit event is fired
 * directly, so the rest of the flow can still be checked.
 */
async function signUp(page: Page, origin: string, label: string) {
  const frame = frameLocator(page, origin);
  await step(`${label}: the frame shows its sign-in page`, async () => {
    await frame.getByRole("link", { name: "Sign up" }).click({ timeout: STEP_MS });
    await frame.getByLabel("Name").fill("E2E Owner", { timeout: STEP_MS });
    return undefined;
  });
  await frame.getByLabel("Handle").fill("owner");
  await frame.getByLabel("Email").fill(`owner-${randomBytes(4).toString("hex")}@example.test`);
  // A throwaway password, never printed.
  await frame.getByLabel("Password").fill(`e2e-${randomBytes(12).toString("hex")}`);
  const before = consoleLines.length;
  await frame.getByRole("button", { name: "Sign up" }).click();
  // The frame's own URL, not the address bar: this step must not depend on route mirroring.
  const frameLeft = () => {
    const url = frameOf(page, origin)?.url();
    return url !== undefined && !new URL(url).pathname.startsWith("/sign-up");
  };
  const submitted = await until("the frame to leave /sign-up", async () => frameLeft(), 5_000)
    .then(() => true)
    .catch(() => false);
  const blocked = consoleLines.slice(before).some((l) => /form submission|allow-forms/i.test(l));
  record(
    `${label}: the sign-up form submits in the frame`,
    submitted,
    submitted ? "" : blocked ? "the sandbox blocked the form submission (no allow-forms)" : "",
  );
  if (!submitted) {
    // Workaround, so the rest of the flow runs: the submit event without the browser's form submission.
    await frame
      .locator("form")
      .evaluate((form) =>
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
      );
    await until("the frame to leave /sign-up (submit event fired directly)", async () =>
      frameLeft(),
    );
  }
}

/** A test fixture, not the flow: skips onboarding through the API with the frame's own token. */
async function skipOnboarding(page: Page, origin: string) {
  const frame = await until("the frame", async () => frameOf(page, origin));
  const status = await frame.evaluate(async () => {
    const raw = localStorage.getItem("bwn-frame-token");
    const token = raw ? (JSON.parse(raw) as { token?: string }).token : undefined;
    if (!token) return 0;
    const res = await fetch("/api/onboarding/skip", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    return res.status;
  });
  if (status !== 204) throw new Error(`skipping onboarding answered ${status}`);
}

async function trustBar(page: Page, origin: string) {
  return page.getByRole("region", { name: origin });
}

async function run(browser: Browser) {
  const context: BrowserContext = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  // Every frame reports its CSP violations to the console, which the run collects.
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      console.error(
        `[securitypolicyviolation] ${e.violatedDirective} blocked ${e.blockedURI} in ${location.origin}`,
      );
    });
  });
  const page = await context.newPage();
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning")
      consoleLines.push(`${m.type()}: ${m.text().slice(0, 300)}`);
  });
  page.on("pageerror", (e) => consoleLines.push(`pageerror: ${e.message.slice(0, 300)}`));
  const hostA = hostOf(A);
  const hostB = hostOf(B);

  try {
    // ---- Workspace A: add, sign up, persist ----
    await page.goto(`${SHELL}/`);
    await step("first run: adding A opens it as a pending add under the trust bar", async () => {
      await page.getByLabel("Server address").fill(A, { timeout: STEP_MS });
      await page.getByRole("button", { name: "Continue" }).click();
      await urlIs(page, new RegExp(`^/w/${hostA}/`));
      const bar = await trustBar(page, A);
      await bar.getByText("Signing in to").waitFor({ timeout: STEP_MS });
      await bar.getByText(A, { exact: true }).waitFor();
      await bar.getByRole("button", { name: "Cancel" }).waitFor();
      return `at ${shellHref(page)}`;
    });
    await shot(page, "1-pending-trust-bar");
    await step("nothing is stored while the add is pending", async () => {
      const stored = await storedWorkspaces(page);
      if (stored.length !== 0) throw new Error(`stored: ${stored.map((w) => w.host)}`);
      return undefined;
    });

    await signUp(page, A, "A");
    await step("A: signed in, the trust bar goes and the add is stored with a token", async () => {
      await urlIs(page, new RegExp(`^/w/${hostA}/onboarding`));
      await until(
        "the trust bar to go",
        async () => (await (await trustBar(page, A)).count()) === 0,
      );
      const stored = await until("the stored record", async () =>
        (await storedWorkspaces(page)).find((w) => w.host === hostA && w.hasToken),
      );
      return `URL ${shellHref(page)}, lastPath ${stored.lastPath}`;
    });
    await skipOnboarding(page, A);

    await step("reload keeps the workspace (signed in from the shell's token)", async () => {
      const before = shellHref(page);
      await page.reload();
      await urlIs(page, before);
      await frameLocator(page, A)
        .getByRole("heading", { name: "Connect your AI account" })
        .waitFor({ timeout: STEP_MS });
      if ((await page.getByRole("heading", { name: "Add your Brownie server" }).count()) > 0)
        throw new Error("first run showed after the reload");
      if ((await (await trustBar(page, A)).count()) > 0) throw new Error("the trust bar is back");
      return `at ${before}`;
    });

    await step("a deep link opens the workspace at its path: the Inbox", async () => {
      await page.goto(`${SHELL}/w/${hostA}/inbox`);
      await frameLocator(page, A)
        .getByRole("heading", { name: "Inbox", level: 1 })
        .waitFor({ timeout: STEP_MS });
      await urlIs(page, `/w/${hostA}/inbox`);
      return undefined;
    });
    await shot(page, "2-inbox");

    await markDocument(page);
    await step("navigating in the frame mirrors the address bar", async () => {
      await frameLocator(page, A).getByRole("link", { name: "Tasks", exact: true }).click();
      await urlIs(page, `/w/${hostA}/tasks`);
      return undefined;
    });
    await step("Back steps inside the frame (same shell document)", async () => {
      await page.evaluate(() => window.history.back());
      await urlIs(page, `/w/${hostA}/inbox`);
      await frameLocator(page, A)
        .getByRole("heading", { name: "Inbox", level: 1 })
        .waitFor({ timeout: STEP_MS });
      if (!(await sameDocument(page))) throw new Error("the shell reloaded");
      return undefined;
    });
    await step("Forward steps inside the frame again", async () => {
      await page.evaluate(() => window.history.forward());
      await urlIs(page, `/w/${hostA}/tasks`);
      if (!(await sameDocument(page))) throw new Error("the shell reloaded");
      return undefined;
    });
    await page.evaluate(() => window.history.back());
    await urlIs(page, `/w/${hostA}/inbox`);

    // ---- Workspace B ----
    await page.goto(`${SHELL}/add`);
    await step("adding B from /add opens it pending under its own trust bar", async () => {
      await page.getByLabel("Server address").fill(B, { timeout: STEP_MS });
      await page.getByRole("button", { name: "Continue" }).click();
      await urlIs(page, new RegExp(`^/w/${hostB}/`));
      await (await trustBar(page, B)).getByText("Signing in to").waitFor({ timeout: STEP_MS });
      return undefined;
    });
    await signUp(page, B, "B");
    await step("B: signed in and stored", async () => {
      await until("B stored", async () =>
        (await storedWorkspaces(page)).find((w) => w.host === hostB && w.hasToken),
      );
      return undefined;
    });
    await skipOnboarding(page, B);
    await page.goto(`${SHELL}/w/${hostB}/inbox`);
    await frameLocator(page, B)
      .getByRole("heading", { name: "Inbox", level: 1 })
      .waitFor({ timeout: STEP_MS });

    // ---- Switching (Review Focus 5) ----
    await page.goto(`${SHELL}/add`);
    await markDocument(page);
    await step(
      "Open it (an added server) switches with exactly one history entry, at its last path",
      async () => {
        await page.getByLabel("Server address").fill(A, { timeout: STEP_MS });
        await page.getByRole("button", { name: "Continue" }).click();
        const before = await historyLength(page);
        await page.getByRole("button", { name: "Open it" }).click({ timeout: STEP_MS });
        await urlIs(page, `/w/${hostA}/inbox`);
        await frameLocator(page, A)
          .getByRole("heading", { name: "Inbox", level: 1 })
          .waitFor({ timeout: STEP_MS });
        const added = (await historyLength(page)) - before;
        if (added !== 1) throw new Error(`${added} history entries added`);
        return undefined;
      },
    );
    // The A frame's window is marked: if the frame reloads, the mark is gone.
    const markFrame = async (origin: string) =>
      (await until("the frame", async () => frameOf(page, origin))).evaluate(() => {
        (window as unknown as { __e2e: boolean }).__e2e = true;
      });
    const frameKept = async (origin: string) =>
      (await until("the frame", async () => frameOf(page, origin))).evaluate(
        () => (window as unknown as { __e2e?: boolean }).__e2e === true,
      );
    await markFrame(A);
    await step(
      "a switch A → B (the rail's push) adds one entry; route mirroring adds none",
      async () => {
        const before = await historyLength(page);
        await railSwitch(page, `/w/${hostB}/inbox`);
        await urlIs(page, `/w/${hostB}/inbox`);
        await frameLocator(page, B)
          .getByRole("heading", { name: "Inbox", level: 1 })
          .waitFor({ timeout: STEP_MS });
        // B's frame booted and reported its route: still the one entry.
        await page.waitForTimeout(1500);
        const added = (await historyLength(page)) - before;
        if (added !== 1) throw new Error(`${added} history entries added`);
        return undefined;
      },
    );
    await markFrame(B);
    await step("Back returns to workspace A at its path, its frame kept live", async () => {
      await page.evaluate(() => window.history.back());
      await urlIs(page, `/w/${hostA}/inbox`);
      if (!(await page.locator(`iframe[src^="${A}/"]`).isVisible())) throw new Error("A is hidden");
      if (await page.locator(`iframe[src^="${B}/"]`).isVisible()) throw new Error("B still shows");
      if (!(await frameKept(A))) throw new Error("A's frame reloaded");
      if (!(await sameDocument(page))) throw new Error("the shell reloaded");
      return undefined;
    });
    await step("Forward returns to B, its frame kept live", async () => {
      await page.evaluate(() => window.history.forward());
      await urlIs(page, `/w/${hostB}/inbox`);
      if (!(await frameKept(B))) throw new Error("B's frame reloaded");
      return undefined;
    });
    await shot(page, "3-switched-to-b");

    // ---- Review Focus 1: the hidden workspace's message is its own ----
    await step(
      "a route from hidden A while B is current moves only A's record, not the URL",
      async () => {
        const frameA = await until("A's frame", async () => frameOf(page, A));
        await frameA.evaluate(() => window.history.pushState({}, "", "/tasks"));
        const stored = await until("A's lastPath to follow its frame", async () => {
          const all = await storedWorkspaces(page);
          const a = all.find((w) => w.host === hostA);
          return a?.lastPath === "/tasks" ? all : null;
        });
        await page.waitForTimeout(500);
        const href = shellHref(page);
        if (href !== `/w/${hostB}/inbox`) throw new Error(`the URL moved to ${href}`);
        const b = stored.find((w) => w.host === hostB);
        if (b?.lastPath !== "/inbox") throw new Error(`B's lastPath is ${b?.lastPath}`);
        return undefined;
      },
    );

    await step("reload restores the current workspace at its last path", async () => {
      await page.reload();
      await urlIs(page, `/w/${hostB}/inbox`);
      await frameLocator(page, B)
        .getByRole("heading", { name: "Inbox", level: 1 })
        .waitFor({ timeout: STEP_MS });
      return undefined;
    });
    await step("/ opens the first workspace at its last path", async () => {
      await page.goto(`${SHELL}/`);
      await urlIs(page, `/w/${hostA}/tasks`);
      await frameLocator(page, A)
        .getByRole("heading", { name: "Tasks", level: 1 })
        .waitFor({ timeout: STEP_MS });
      return undefined;
    });

    // ---- Review Focus 2: a stored workspace whose server is gone ----
    // Fixture: a stored record for an origin nothing listens on (a server that was added, then stopped).
    await page.evaluate(
      (gone) =>
        new Promise<void>((resolve, reject) => {
          const req = indexedDB.open("brownie-shell", 1);
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction("workspaces", "readwrite");
            tx.objectStore("workspaces").put({
              host: new URL(gone).host,
              origin: gone,
              name: "Gone",
              iconUrl: null,
              order: 99,
              muted: false,
              token: null,
              pushSubscriptionId: null,
              contract: { version: 1, min: 1 },
              lastPath: "/",
              lastSeen: new Date().toISOString(),
            });
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
      GONE,
    );
    await step("a server that stopped shows Unreachable with Try again", async () => {
      await page.goto(`${SHELL}/w/${hostOf(GONE)}/`);
      await page.getByText("Can't reach Gone.").waitFor({ timeout: UNREACHABLE_MS });
      await page.getByText(`${hostOf(GONE)} didn't answer.`, { exact: false }).waitFor();
      const again = page.getByRole("button", { name: "Try again" });
      await again.waitFor();
      await page.getByRole("link", { name: "Open in its own tab" }).waitFor();
      await shot(page, "4-unreachable");
      await again.click();
      await page.getByText("Can't reach Gone.").waitFor({ timeout: STEP_MS });
      return "Try again re-checked and it stays Unreachable";
    });

    await step("the console shows no CSP or Trusted Types violation", async () => {
      const bad = consoleLines.filter((l) =>
        /content.security.policy|securitypolicyviolation|trusted.?type|TrustedHTML|TrustedScript|Refused to (load|execute|frame|connect|apply)/i.test(
          l,
        ),
      );
      if (bad.length > 0) throw new Error(bad.slice(0, 5).join(" | "));
      return `${consoleLines.length} other console errors/warnings`;
    });
  } finally {
    await context.close();
  }
}

const launcher = BROWSERS[browserName as keyof typeof BROWSERS];
const browser = await launcher.launch({ headless: !args.headed });
console.log(`${browserName} ${browser.version()}: shell ${SHELL}, A ${A}, B ${B}, gone ${GONE}`);
try {
  await run(browser);
} catch (error) {
  record(
    "the run finished",
    false,
    error instanceof Error ? error.message.split("\n")[0] : String(error),
  );
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
// Console errors and warnings, deduplicated: frames' own messages included (never logs, which may hold tokens).
for (const line of [...new Set(consoleLines)]) console.log(`console ${line}`);
console.log(`${browserName}: ${results.length - failed.length} passed, ${failed.length} failed`);
process.exitCode = failed.length;
