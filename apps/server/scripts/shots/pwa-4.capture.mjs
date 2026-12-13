// Shots for PWA PR 4 (see docs/shots.md): the Notifications sheet in each of its states, the sheet with other
// devices listed, the user menu's Notifications row and the notify strip (installed app, phone). Chromium has no
// push service, so each shot installs fakes before the app loads (`page.addInitScript`): `Notification`,
// `PushManager` and `navigator.serviceWorker.ready`, which is what the push store reads to pick its state. Nothing
// is sent anywhere; the fake endpoints are https URLs that are never contacted. Insets are emulated at 375 as in
// pwa-1.capture.mjs.
// Run: SHOTS_DATABASE_URL=... pnpm shots apps/server/scripts/shots/pwa-4.capture.mjs --out /tmp/pwa-shots-4b
const TOP = 59;
const BOTTOM = 34;

/** Setup step: emulate the installed iPhone's insets on this page (375 wide only). */
async function insets(page) {
  if (page.viewportSize().width > 500) return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: TOP, bottom: BOTTOM, left: 0, right: 0 },
  });
}

const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";

/**
 * Setup step factory: installs the browser fakes before the app's scripts run on every load.
 * `permission`: the Notification permission; `request`: what requestPermission does ("granted", "denied" or
 * "never" for a prompt nobody answers); `subscribe`: "ok" or "fail"; `held`: a subscription the browser already
 * holds (with `bwn-push` set, so the store treats the switch as ours); `push: false` removes PushManager;
 * `ua`: a user agent; `standalone`: report the installed app.
 */
const browser =
  (o = {}) =>
  async (page) => {
    await page.addInitScript(
      (cfg) => {
        const ua = cfg.ua ?? (cfg.phone ? cfg.android : cfg.desktop);
        Object.defineProperty(navigator, "userAgent", { get: () => ua });
        // Chromium on a real Android phone reports userAgentData.mobile = true; desktop Chromium (the shots'
        // browser) says false, which would name the phone an "Android tablet".
        if (/Android/.test(ua))
          Object.defineProperty(navigator, "userAgentData", { get: () => ({ mobile: true }) });
        if (cfg.standalone) {
          const real = window.matchMedia.bind(window);
          window.matchMedia = (q) =>
            /display-mode:\s*standalone/.test(q)
              ? { ...real("(min-width: 0px)"), matches: true, media: q }
              : real(q);
        }
        if (cfg.held) localStorage.setItem("bwn-push", "1");
        let current = cfg.held ? { endpoint: "https://push.example/this-device" } : null;
        const make = (endpoint, key) => ({
          endpoint,
          options: { applicationServerKey: key },
          toJSON: () => ({ endpoint, keys: { p256dh: "BPfake-p256dh-key", auth: "fake-auth" } }),
          unsubscribe: async () => {
            current = null;
            return true;
          },
        });
        if (current) current = make(current.endpoint, new Uint8Array([4, 1, 2, 3]).buffer);
        const pushManager = {
          getSubscription: async () => current,
          subscribe: async (opts) => {
            if (cfg.subscribe === "fail") throw new Error("push service unreachable");
            current = make(
              "https://push.example/this-device",
              opts.applicationServerKey.slice().buffer,
            );
            return current;
          },
        };
        const N = {
          permission: cfg.permission ?? "default",
          requestPermission: () => {
            if (cfg.request === "never") return new Promise(() => {});
            N.permission = cfg.request ?? "granted";
            return Promise.resolve(N.permission);
          },
        };
        window.Notification = N;
        if (cfg.push === false) delete window.PushManager;
        else window.PushManager = class {};
        Object.defineProperty(navigator.serviceWorker, "ready", {
          get: () => Promise.resolve({ pushManager }),
        });
      },
      { ...o, phone: page.viewportSize().width < 500, android: ANDROID_UA, desktop: DESKTOP_UA },
    );
  };

/** Setup step: the shots share one user, so each starts with no devices registered (the page is loaded, signed in). */
async function clean(page) {
  await page.evaluate(async () => {
    const { devices } = await (await fetch("/api/push/subscriptions")).json();
    for (const d of devices) await fetch(`/api/push/subscriptions/${d.id}`, { method: "DELETE" });
  });
}

const reloaded = async (page) => {
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("main");
};

/** Opens the user menu at either width (the phone's lives in the nav drawer). */
async function openMenu(page) {
  if (page.viewportSize().width < 500) {
    await page.click("role=button[name='Toggle Sidebar']");
    await page.waitForSelector("[data-sidebar=footer] button");
  }
  await page.click("[data-sidebar=footer] button");
  await page.waitForSelector("text=Notifications");
}
/** Opens the Notifications sheet and waits until it has settled. */
async function openSheet(page) {
  await openMenu(page);
  await page.click("[role=menuitem]:has-text('Notifications')");
  await page.waitForSelector("[role=dialog]");
  await page.waitForSelector("text=This device");
  await page.waitForTimeout(500);
}

/**
 * The switch must not move between states (DESIGN.md: a note never changes a control's height; nothing below
 * moves): at 375 each sheet shot records the switch's top, and the last shot fails when they differ.
 */
const switchTops = new Map();
const measure = (name) => async (page) => {
  if (page.viewportSize().width > 500) return;
  const box = await page.locator("[role=dialog] [role=switch]").boundingBox();
  if (!box) throw new Error(`${name}: no switch to measure`);
  switchTops.set(name, Math.round(box.y * 10) / 10);
};
async function checkSwitchTops(page) {
  if (page.viewportSize().width > 500) return;
  const ys = [...switchTops.values()];
  console.log(`switch row y at 375: ${JSON.stringify(Object.fromEntries(switchTops))}`);
  if (Math.max(...ys) - Math.min(...ys) > 0.5)
    throw new Error(
      `the switch moves between states: ${JSON.stringify(Object.fromEntries(switchTops))}`,
    );
}

/**
 * "Show me how" closes the sheet and opens the Add to Home drawer in the same tick: with the drawer open the page
 * must hold no leftover lock from the sheet, focus must be inside the drawer, and closing it must leave the page
 * interactive.
 */
async function checkHandoff(page) {
  const lock = () =>
    page.evaluate(() => ({
      overflow: document.body.style.overflow,
      pointerEvents: document.body.style.pointerEvents,
      dialogs: [...document.querySelectorAll("[role=dialog]")].map((d) =>
        d.textContent.slice(0, 40),
      ),
      focusIn: !!document.activeElement
        ?.closest("[role=dialog]")
        ?.textContent.includes("Add to Home"),
      focusTag: document.activeElement?.outerHTML.slice(0, 80),
    }));
  const open = await lock();
  console.log(`handoff, drawer open: ${JSON.stringify(open)}`);
  // While a drawer is open, vaul/radix may lock body scroll (overflow hidden) itself; what must be true is that
  // it unlocks on close and that focus is in the drawer.
  if (!open.focusIn)
    throw new Error(`handoff: focus is not in the Add to Home drawer: ${open.focusTag}`);
  if (open.dialogs.length !== 1)
    throw new Error(`handoff: expected one dialog, got ${open.dialogs.length}`);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("[role=dialog]"));
  await page.waitForTimeout(600);
  const closed = await lock();
  console.log(`handoff, drawer closed: ${JSON.stringify(closed)}`);
  if (closed.overflow === "hidden" || closed.pointerEvents === "none")
    throw new Error(
      `handoff: the page stays locked after the drawer closes: ${JSON.stringify(closed)}`,
    );
  const hit = await page.evaluate(() => {
    const el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return (
      !!el &&
      !el.closest("[data-radix-focus-guard],[data-vaul-overlay],[data-state=open][role=dialog]")
    );
  });
  if (!hit) throw new Error("handoff: the page is covered after the drawer closes");
  // Interactive: the sidebar trigger opens its drawer again.
  await page.click("role=button[name='Toggle Sidebar']", { timeout: 3000 });
  await page.waitForSelector("[data-sidebar=footer] button", { timeout: 3000 });
}

const sheet = (phone, ...rest) => [clean, insets, browser(phone), reloaded, openSheet, ...rest];
const switchOn = async (page) => {
  await page.click("[role=dialog] [role=switch]");
  await page.waitForTimeout(500);
};

/** The Send a test shots: the test endpoint is answered in the browser, so nothing reaches any push service. */
function testResults() {
  const held = { permission: "granted", held: true };
  const open = (answer, ...rest) => [
    clean,
    async (page) => {
      await page.route("**/api/push/test", answer);
    },
    insets,
    browser(held),
    reloaded,
    openSheet,
    { waitFor: "text=On for this device." },
    { click: "text=Send a test" },
    ...rest,
  ];
  return [
    {
      name: "sheet-test-sent",
      route: "/inbox",
      waitFor: "main",
      setup: open((r) => r.fulfill({ status: 204 }), { waitFor: "text=Sent. Nothing arrived?" }),
    },
    {
      name: "sheet-test-error",
      allowHttp: [500],
      route: "/inbox",
      waitFor: "main",
      setup: open(
        (r) =>
          r.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' }),
        { waitFor: "text=Couldn't send the test" },
      ),
    },
    {
      name: "sheet-test-sending",
      route: "/inbox",
      waitFor: "main",
      // The request is never answered: the button stays on Sending…
      setup: open(
        () => new Promise(() => {}),
        { waitFor: "text=Sending…" },
        measure("test-sending"),
      ),
    },
    {
      name: "sheet-test-gone",
      allowHttp: [410],
      route: "/inbox",
      waitFor: "main",
      setup: open(
        (r) =>
          r.fulfill({ status: 410, contentType: "application/json", body: '{"error":"gone"}' }),
        { waitFor: "text=stopped working" },
        measure("test-gone"),
      ),
    },
  ];
}

export default {
  async seed(s) {
    await s.credential({ name: "claude-main", harness: "claude", kind: "api_key" });
    await s.agent({
      handle: "ada",
      harness: "claude",
      credential: "claude-main",
      displayName: "Ada",
    });
  },
  shots: [
    { name: "sheet-off", route: "/inbox", waitFor: "main", setup: sheet({}, measure("off")) },
    {
      name: "sheet-turning-on",
      route: "/inbox",
      waitFor: "main",
      setup: sheet(
        { request: "never" },
        switchOn,
        { waitFor: "text=Waiting for your browser" },
        measure("turning-on"),
      ),
    },
    {
      name: "sheet-on",
      route: "/inbox",
      waitFor: "main",
      setup: sheet({}, switchOn, { waitFor: "text=On for this device." }, measure("on")),
    },
    {
      name: "sheet-blocked",
      route: "/inbox",
      waitFor: "main",
      setup: sheet(
        { permission: "denied" },
        { waitFor: "text=Blocked in your browser" },
        measure("blocked"),
      ),
    },
    {
      name: "sheet-blocked-ios",
      route: "/inbox",
      waitFor: "main",
      setup: sheet(
        { permission: "denied", ua: IPHONE_UA, standalone: true },
        { waitFor: "text=Blocked in your browser" },
        measure("blocked-ios"),
      ),
    },
    {
      name: "sheet-blocked-desktop-chrome",
      widths: [1280],
      route: "/inbox",
      waitFor: "main",
      setup: sheet({ permission: "denied" }, { waitFor: "text=Blocked in your browser" }),
    },
    {
      name: "sheet-install-first",
      route: "/inbox",
      waitFor: "main",
      setup: sheet({ ua: IPHONE_UA }, { waitFor: "text=Show me how" }, measure("install-first")),
    },
    {
      name: "sheet-show-me-how",
      widths: [375],
      route: "/inbox",
      waitFor: "main",
      setup: sheet(
        { ua: IPHONE_UA },
        { click: "text=Show me how" },
        { waitFor: "text=Choose Add to Home Screen" },
        { wait: 600 },
      ),
    },
    {
      name: "show-me-how-check",
      widths: [375],
      route: "/inbox",
      waitFor: "main",
      setup: sheet(
        { ua: IPHONE_UA },
        { click: "text=Show me how" },
        { waitFor: "text=Choose Add to Home Screen" },
        { wait: 600 },
        checkHandoff,
      ),
    },
    {
      name: "sheet-unsupported",
      route: "/inbox",
      waitFor: "main",
      setup: sheet({ push: false }, { waitFor: "text=can't send notifications" }),
    },
    {
      name: "sheet-failed",
      route: "/inbox",
      waitFor: "main",
      setup: sheet(
        { subscribe: "fail" },
        switchOn,
        { waitFor: "text=Couldn't turn on" },
        measure("failed"),
      ),
    },
    {
      name: "sheet-stopped",
      route: "/inbox",
      waitFor: "main",
      setup: [
        clean,
        insets,
        browser({ permission: "granted", subscribe: "fail" }),
        async (page) => {
          await page.addInitScript(() => localStorage.setItem("bwn-push", "1"));
        },
        reloaded,
        openSheet,
        { waitFor: "text=stopped working" },
        measure("stopped"),
      ],
    },
    ...testResults(),
    {
      name: "sheet-other-devices",
      route: "/inbox",
      waitFor: "main",
      setup: [
        clean,
        async (page, seed) => {
          // Two other devices, registered the way a browser does (fake https endpoints, never contacted).
          const post = (endpoint, deviceName) =>
            page.evaluate(
              async ([e, n]) => {
                const r = await fetch("/api/push/subscriptions", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    endpoint: e,
                    keys: { p256dh: "BPfake-p256dh-key", auth: "fake-auth" },
                    deviceName: n,
                    timeZone: "UTC",
                  }),
                });
                if (!r.ok) throw new Error(`seed device: ${r.status}`);
              },
              [endpoint, deviceName],
            );
          await post("https://push.example/phone", "iPhone · Home Screen app");
          await post("https://push.example/laptop", "Mac · Chrome");
          // One notified two days ago ("Last notified 2 days ago"), one long ago ("Last notified <date>").
          await seed.sql(
            "update push_subscriptions set last_notified_at = now() - interval '2 days' where device_name = 'iPhone · Home Screen app'",
          );
          await seed.sql(
            "update push_subscriptions set last_notified_at = now() - interval '30 days' where device_name = 'Mac · Chrome'",
          );
        },
        insets,
        browser({}),
        reloaded,
        openSheet,
        { waitFor: "text=Other devices" },
      ],
    },
    {
      name: "sheet-removed-toast",
      route: "/inbox",
      waitFor: "main",
      setup: [
        clean,
        async (page) => {
          await page.evaluate(async () => {
            const r = await fetch("/api/push/subscriptions", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                endpoint: "https://push.example/laptop",
                keys: { p256dh: "BPfake-p256dh-key", auth: "fake-auth" },
                deviceName: "Mac · Chrome",
                timeZone: "UTC",
              }),
            });
            if (!r.ok) throw new Error(`seed device: ${r.status}`);
          });
        },
        insets,
        browser({}),
        reloaded,
        openSheet,
        { click: "role=button[name='Remove Mac · Chrome']" },
        // The toaster holds a toast while a modal is open: it shows once the sheet is closed.
        async (page) => page.keyboard.press("Escape"),
        { waitFor: "text=Removed Mac · Chrome" },
        { wait: 300 },
      ],
    },
    {
      name: "shortcuts-sheet",
      route: "/inbox",
      waitFor: "main",
      setup: [
        insets,
        async (page) => page.keyboard.press("?"),
        { waitFor: "role=switch" },
        { wait: 500 },
      ],
    },
    {
      name: "shortcuts-sheet-off",
      route: "/inbox",
      waitFor: "main",
      setup: [
        insets,
        async (page) => page.keyboard.press("?"),
        { waitFor: "role=switch" },
        { click: "role=switch" },
        { wait: 500 },
      ],
    },
    {
      name: "menu-notifications",
      route: "/inbox",
      waitFor: "main",
      setup: [
        clean,
        insets,
        browser({ permission: "granted", held: true }),
        reloaded,
        openMenu,
        { wait: 400 },
      ],
    },
    {
      name: "notify-strip",
      widths: [375],
      route: "/inbox",
      waitFor: "main",
      setup: [
        insets,
        browser({ standalone: true }),
        async (page) => {
          // An earlier day of use, so the strip is due on first paint.
          await page.addInitScript(() =>
            localStorage.setItem(
              "bwn-notify-hint",
              JSON.stringify({ days: ["2026-01-05"], dismissals: 0 }),
            ),
          );
        },
        reloaded,
        { waitFor: "text=Turn on" },
      ],
    },
    {
      name: "switch-row-check",
      widths: [375],
      route: "/inbox",
      waitFor: "main",
      setup: [checkSwitchTops],
    },
  ],
};
