// Shots for PWA PR 2 (see docs/shots.md): the install strip at the top of the Inbox (phone only), the iPhone
// "Add to Home Screen" sheet, the "Install app" row in the user menu (also inside the phone nav drawer) and the
// strip above the empty-Inbox line. Each setup seeds `bwn-install-hint` with two
// distinct earlier days (so the strip is due) and either dispatches a fake `beforeinstallprompt` (Android) or reports
// an iPhone Safari 17 user agent. The strip is mobile-only, so its 1280 shots show its absence. Insets are emulated
// at 375 as in pwa-1.capture.mjs.
// Run: SHOTS_DATABASE_URL=... pnpm shots apps/server/scripts/shots/pwa-2.capture.mjs --out /tmp/pwa-shots-2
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
const withInsets = (...steps) => [insets, ...steps];

/** An inbox notice (a restart note about `agent`) and its inbox row for dana, `minutesAgo` old. */
const NOTICE = (agent, minutesAgo, n) => `
  with m as (
    insert into messages (id, kind, notice, subject_agent_id, to_id, body, state, created_at)
    select gen_random_uuid()::text, 'system', 'restart', a.id, u.id,
      'Restarted ${agent} (${n}): its session resumed where it left off.', 'delivered',
      now() - interval '${minutesAgo} minutes'
    from principals a, principals u where a.handle = '${agent}' and u.handle = 'dana' returning id, created_at, to_id)
  insert into inbox_items (id, user_id, kind, message_id, created_at)
  select gen_random_uuid()::text, to_id, 'message', id, created_at from m`;

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";

/** Setup step: two earlier days of use, so the install hint is due. Runs before the app's scripts on every load. */
async function seedHint(page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      "bwn-install-hint",
      JSON.stringify({ days: ["2026-01-05", "2026-01-06"], dismissals: 0 }),
    );
  });
}

/** Setup step: Android Chrome offers install: a fake `beforeinstallprompt`, sent once the app's listener is up. */
async function android(page) {
  await seedHint(page);
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const e = new Event("beforeinstallprompt", { cancelable: true });
      e.prompt = () => Promise.resolve();
      e.userChoice = new Promise(() => {});
      window.dispatchEvent(e);
    });
  });
}

/** Setup step: iPhone Safari 17 (no install event; the steps are explained instead). */
async function iphone(page) {
  await seedHint(page);
  await page.addInitScript((ua) => {
    Object.defineProperty(navigator, "userAgent", { get: () => ua });
  }, IPHONE_UA);
}

/** Setup step: an empty inbox for this page only (the shots share one database and run side by side). The
 *  sidebar's unread count is answered empty too, so it never says "Inbox 8" beside "Nothing in your inbox.". */
const emptyInbox = async (page) => {
  await page.route("**/api/inbox/unread-count", (route) =>
    route.fulfill({ json: { count: 0, byAgent: {} } }),
  );
  await page.route("**/api/inbox?*", (route) =>
    route.fulfill({ json: { chats: [], items: [], nextCursor: null } }),
  );
};

/** Setup steps run before the page loads only when they are functions added first; these reload to apply them. */
const reloaded = async (page) => {
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector("main");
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
    await s.agent({
      handle: "bob",
      harness: "claude",
      credential: "claude-main",
      displayName: "Bob",
    });
    for (let i = 0; i < 8; i++) await s.sql(NOTICE(i % 2 ? "ada" : "bob", 5 + i * 7, i + 1));
  },
  shots: [
    {
      name: "install-strip-android",
      route: "/inbox",
      waitFor: "main",
      setup: withInsets(android, reloaded, { waitFor: "text=Restarted" }),
    },
    {
      name: "install-strip-iphone",
      route: "/inbox",
      waitFor: "main",
      setup: withInsets(iphone, reloaded, { waitFor: "text=Restarted" }),
    },
    {
      name: "add-to-home",
      widths: [375],
      route: "/inbox",
      waitFor: "main",
      setup: withInsets(
        iphone,
        reloaded,
        { click: "text=Show me" },
        { waitFor: "[role=dialog]" },
        { wait: 300 },
      ),
    },
    {
      name: "menu-install-row",
      widths: [1280],
      route: "/inbox",
      waitFor: "main",
      setup: [
        android,
        reloaded,
        { click: "[data-sidebar=footer] button" },
        { waitFor: "text=Install app" },
      ],
    },
    {
      name: "menu-install-row-phone",
      widths: [375],
      route: "/inbox",
      waitFor: "main",
      setup: withInsets(
        iphone,
        reloaded,
        { click: "role=button[name='Toggle Sidebar']" },
        { waitFor: "[data-sidebar=footer] button" },
        { click: "[data-sidebar=footer] button" },
        { waitFor: "text=Install app" },
        { wait: 300 },
      ),
    },
    {
      name: "add-to-home-from-menu",
      widths: [375],
      route: "/inbox",
      waitFor: "main",
      setup: withInsets(
        iphone,
        reloaded,
        { click: "role=button[name='Toggle Sidebar']" },
        { waitFor: "[data-sidebar=footer] button" },
        { click: "[data-sidebar=footer] button" },
        { click: "text=Install app" },
        { waitFor: "[role=dialog]" },
        { wait: 600 },
      ),
    },
    {
      name: "install-strip-empty",
      route: "/inbox",
      waitFor: "main",
      setup: withInsets(android, emptyInbox, reloaded, { waitFor: "text=Nothing in your inbox." }),
    },
  ],
};
