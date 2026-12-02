// Shots for PWA PR 4 (see docs/shots.md): the Notifications sheet in each of its states, the sheet with other
// devices listed, the user menu's Notifications row and the notify strip (installed app, phone). Chromium has no
// push service, so each shot installs fakes before the app loads (`page.addInitScript`): `Notification`,
// `PushManager` and `navigator.serviceWorker.ready`, which is what the push store reads to pick its state. Nothing
// is sent anywhere; the fake endpoints are https URLs that are never contacted. Insets are emulated at 375 as in
// pwa-1.capture.mjs.
// Run: SHOTS_DATABASE_URL=... pnpm shots apps/server/scripts/shots/pwa-4.capture.mjs --out /tmp/pwa-shots-4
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
 * holds (with `of-push` set, so the store treats the switch as ours); `push: false` removes PushManager;
 * `ua`: a user agent; `standalone`: report the installed app.
 */
const browser =
  (o = {}) =>
  async (page) => {
    await page.addInitScript(
      (cfg) => {
        const ua = cfg.ua ?? (cfg.phone ? cfg.android : cfg.desktop);
        Object.defineProperty(navigator, "userAgent", { get: () => ua });
        if (cfg.standalone) {
          const real = window.matchMedia.bind(window);
          window.matchMedia = (q) =>
            /display-mode:\s*standalone/.test(q)
              ? { ...real("(min-width: 0px)"), matches: true, media: q }
              : real(q);
        }
        if (cfg.held) localStorage.setItem("of-push", "1");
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

const sheet = (phone, ...rest) => [clean, insets, browser(phone), reloaded, openSheet, ...rest];
const switchOn = async (page) => {
  await page.click("[role=dialog] [role=switch]");
  await page.waitForTimeout(500);
};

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
    { name: "sheet-off", route: "/inbox", waitFor: "main", setup: sheet({}) },
    {
      name: "sheet-turning-on",
      route: "/inbox",
      waitFor: "main",
      setup: sheet({ request: "never" }, switchOn, { waitFor: "text=Waiting for your browser" }),
    },
    {
      name: "sheet-on",
      route: "/inbox",
      waitFor: "main",
      setup: sheet({}, switchOn, { waitFor: "text=On for this device." }),
    },
    {
      name: "sheet-blocked",
      route: "/inbox",
      waitFor: "main",
      setup: sheet({ permission: "denied" }, { waitFor: "text=Blocked in your browser" }),
    },
    {
      name: "sheet-install-first",
      route: "/inbox",
      waitFor: "main",
      setup: sheet({ ua: IPHONE_UA }, { waitFor: "text=Show me how" }),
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
      setup: sheet({ subscribe: "fail" }, switchOn, { waitFor: "text=Couldn't turn on" }),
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
          await page.addInitScript(() => localStorage.setItem("of-push", "1"));
        },
        reloaded,
        openSheet,
        { waitFor: "text=stopped working" },
      ],
    },
    {
      name: "sheet-other-devices",
      route: "/inbox",
      waitFor: "main",
      setup: [
        clean,
        async (page) => {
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
        },
        insets,
        browser({}),
        reloaded,
        openSheet,
        { waitFor: "text=Other devices" },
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
              "of-notify-hint",
              JSON.stringify({ days: ["2026-01-05"], dismissals: 0 }),
            ),
          );
        },
        reloaded,
        { waitFor: "text=Turn on" },
      ],
    },
  ],
};
