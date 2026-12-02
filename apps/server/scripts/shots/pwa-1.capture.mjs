// Shots for PWA PR 1 (see docs/shots.md): the installed-app screens at 375 wide with the iPhone safe-area insets
// emulated (top 59, bottom 34). Headless Chromium reports env(safe-area-inset-*) = 0, so each shot first calls
// `insets` (CDP Emulation.setSafeAreaInsetsOverride) and the real env() code in the product CSS runs.
// The 1280 variants are captured too but carry no insets (the override is 375-only: a desktop window has none).
// Run: SHOTS_DATABASE_URL=... pnpm shots apps/server/scripts/shots/pwa-1.capture.mjs --out /tmp/pwa-shots-1b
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

let holdItemId;

export default {
  async seed(s) {
    await s.credential({ name: "claude-main", harness: "claude", kind: "api_key" });
    await s.credential({ name: "claude-spare", harness: "claude", kind: "api_key" });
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
    // Enough inbox rows to scroll at 375x800.
    for (let i = 0; i < 16; i++) await s.sql(NOTICE(i % 2 ? "ada" : "bob", 5 + i * 7, i + 1));
    // A held loop: the one notice that opens full-width below 1024px (the BackBar).
    await s.sql(`
      insert into loop_holds (id, agent_a, agent_b, opened_at)
      select 'hold-shots', least(a.id, b.id), greatest(a.id, b.id), now() - interval '2 minutes'
      from principals a, principals b where a.handle = 'ada' and b.handle = 'bob'`);
    await s.sql(`
      with m as (
        insert into messages (id, kind, notice, to_id, body, state, loop_hold_id, created_at)
        select 'msg-hold-shots', 'system', 'loop_held', u.id, 'Ada and Bob are talking in a loop; their messages are held.',
          'delivered', 'hold-shots', now() - interval '1 minutes'
        from principals u where u.handle = 'dana' returning id, created_at, to_id)
      insert into inbox_items (id, user_id, kind, message_id, created_at)
      select 'item-hold-shots', to_id, 'message', id, created_at from m`);
    holdItemId = "item-hold-shots";
  },
  shots: [
    { name: "offline", route: "/offline.html", waitFor: "main", setup: withInsets() },
    {
      name: "offline-retrying",
      route: "/offline.html",
      waitFor: "main",
      setup: withInsets(
        // The request to "/" never answers, so the page stays in "Retrying…".
        async (page) => {
          await page.route(
            (url) => url.pathname === "/",
            () => {},
          );
        },
        { click: "#retry" },
        { waitFor: "button[aria-disabled=true]" },
      ),
    },
    {
      name: "offline-still-cant-reach",
      route: "/offline.html",
      waitFor: "main",
      setup: withInsets(
        async (page) => {
          await page.route(
            (url) => url.pathname === "/",
            (route) => route.abort("connectionrefused"),
          );
        },
        { click: "#retry" },
        { waitFor: "text=Still can't reach it." },
      ),
    },
    { name: "inbox-header", route: "/inbox", waitFor: "main", setup: withInsets() },
    {
      name: "inbox-scrolled",
      route: "/inbox",
      waitFor: "main",
      setup: withInsets(async (page) => {
        await page.waitForSelector("text=Restarted");
        // Scroll whichever element actually scrolls (the list, or the document).
        await page.evaluate(() => {
          const els = [document.scrollingElement, ...document.querySelectorAll("main, main *")];
          for (const el of els)
            if (el && el.scrollHeight > el.clientHeight + 50) {
              const st = getComputedStyle(el);
              if (el === document.scrollingElement || /auto|scroll/.test(st.overflowY)) {
                el.scrollTop = 220;
                break;
              }
            }
        });
        await page.waitForTimeout(150);
      }),
    },
    {
      name: "nav-drawer",
      widths: [375],
      route: "/inbox",
      waitFor: "main",
      setup: withInsets({ click: "[data-sidebar=trigger]" }, { waitFor: "[role=dialog]" }),
    },
    {
      name: "inbox-item-backbar",
      widths: [375],
      route: () => `/inbox?item=${holdItemId}`,
      waitFor: "text=Back",
      setup: withInsets({ wait: 300 }),
    },
    {
      name: "inbox-item-gone",
      widths: [375],
      allowHttp: [404],
      route: "/inbox?item=no-such-item",
      waitFor: "text=This item no longer exists.",
      setup: withInsets(),
    },
    {
      name: "chat",
      route: (s) => `/agents/${s.refs.ada}/chat`,
      waitFor: "textarea",
      setup: withInsets(),
    },
    {
      // ConfirmDialog -> DrawerContent on phones: Delete credential.
      name: "bottom-drawer",
      widths: [375],
      route: "/settings/credentials",
      waitFor: "#credential-menu-claude-spare",
      setup: withInsets(
        { click: "#credential-menu-claude-spare" },
        { click: "text=Delete…" },
        { waitFor: "[role=alertdialog], [role=dialog]" },
      ),
    },
    {
      name: "sign-in",
      allowHttp: [401],
      route: "/inbox",
      waitFor: "main",
      setup: withInsets(async (page) => {
        // Signed out for this page only (the context's cookie jar is shared by the other shots): answer the session check with a 401.
        await page.route("**/api/me", (route) =>
          route.fulfill({
            status: 401,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "unauthorized", message: "Sign in required" } }),
          }),
        );
        await page.goto(new URL("/sign-in", page.url()).toString(), { waitUntil: "load" });
        await page.waitForSelector("input[type=password]");
      }),
    },
  ],
};
