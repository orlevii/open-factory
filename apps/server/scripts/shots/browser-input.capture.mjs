// Capture file for the built-in browser's input on phones and desktops (browser spec §8.5, §8.6, §8.9): the phone
// keyboard up and down (at fit and at 2.5x, with the image lifted above it), a tap on a non-field on an iPhone and
// on Android, the Keyboard toggle pressed by hand, Paste and its inline "Paste here" row, the desktop paste sink's
// focus ring and its 10,000-character note, and the Inbox handoff pane (open, updated, expired).
// Run: pnpm shots apps/server/scripts/shots/browser-input.capture.mjs --out /tmp/browser-shots-5
//
// The view's states come from browser.capture.mjs's fake viewport socket. A phone is the runner's 375 context
// (touch, coarse pointer) plus page init scripts: the user agent (the code branches on iOS and Android), a fake
// `visualViewport` (and, on Android, `navigator.virtualKeyboard`) whose height a shot shrinks to raise the
// keyboard, as the web tests' `testing/phone.ts` does. A headless Chromium draws no keyboard, so a keyboard that's
// up is drawn as a grey stand-in panel over the bottom of the screen (`data-shots-keyboard`, not the product's).
// Every value is fake.
import { writeFileSync } from "node:fs";
import base, { awake, browserShot, driving, ONE_TAB } from "./browser.capture.mjs";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

/** An iPhone's keyboard with its suggestion bar, in CSS px. */
const KEYBOARD_HEIGHT = 336;

/** A made-up support chat whose message field sits at the bottom of the page: the field the keyboard would cover. */
const FIELD = { x: 40, y: 724, width: 1080, height: 48 };
const CHAT_PAGE = `<!doctype html><html><head><style>
  *{box-sizing:border-box;margin:0}
  body{width:1280px;height:800px;font:16px/1.5 "DejaVu Sans",Arial,sans-serif;background:#f6f7f9;color:#1d2433;position:relative}
  header{height:64px;background:#fff;border-bottom:1px solid #dde1e8;display:flex;align-items:center;padding:0 40px;gap:32px}
  .logo{font-weight:700;font-size:20px;color:#2f5bd3}
  .msgs{padding:32px 40px;display:flex;flex-direction:column;gap:16px}
  .m{max-width:640px;background:#fff;border:1px solid #dde1e8;border-radius:12px;padding:12px 16px}
  .me{align-self:flex-end;background:#2f5bd3;color:#fff;border:0}
  .field{position:absolute;left:${FIELD.x}px;top:${FIELD.y}px;width:${FIELD.width}px;height:${FIELD.height}px;border:2px solid #2f5bd3;border-radius:10px;background:#fff;padding:10px 14px;color:#8a93a6}
  .send{position:absolute;left:1136px;top:${FIELD.y}px;width:104px;height:48px;border-radius:10px;background:#2f5bd3;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600}
</style></head><body>
  <header><span class="logo">Northwind</span><span>Support</span></header>
  <div class="msgs">
    <div class="m">Hi! I'm Ava from Northwind support. How can I help?</div>
    <div class="m me">My invoice for November shows the wrong billing address.</div>
    <div class="m">Sorry about that. To confirm it's you, please type the 6-digit code we just sent to your phone.</div>
  </div>
  <div class="field">Type a message…</div><div class="send">Send</div>
</body></html>`;
const CHAT_TAB = {
  tabs: [
    { id: "c1", url: "https://support.northwind.example.com/chat", title: "Support · Northwind" },
  ],
  active: "c1",
};
const FIELD_FOCUS = { type: "focus", editable: true, rect: FIELD };

/**
 * Page init scripts for a phone: its user agent, a fake `visualViewport` (and on Android a fake
 * `navigator.virtualKeyboard`), and `window.__shotsKeyboard(h)`, which raises a keyboard `h` px tall (0: down) the
 * way the browser reports it, and draws the stand-in panel. `noClipboardRead` takes `clipboard.readText` away, so
 * Paste opens its inline row.
 */
const phone =
  (ua, o = {}) =>
  async (page) => {
    await page.addInitScript(
      ({ ua, android, noClipboardRead }) => {
        Object.defineProperty(Navigator.prototype, "userAgent", {
          configurable: true,
          get: () => ua,
        });
        if (noClipboardRead && window.Clipboard)
          Object.defineProperty(Clipboard.prototype, "readText", {
            configurable: true,
            value: undefined,
          });
        const vv = Object.assign(new EventTarget(), {
          height: window.innerHeight,
          width: window.innerWidth,
          offsetTop: 0,
          offsetLeft: 0,
          pageTop: 0,
          pageLeft: 0,
          scale: 1,
        });
        Object.defineProperty(window, "visualViewport", { configurable: true, get: () => vv });
        const box = (top, height) => ({
          x: 0,
          y: top,
          top,
          left: 0,
          width: height > 0 ? window.innerWidth : 0,
          height,
          right: height > 0 ? window.innerWidth : 0,
          bottom: top + height,
        });
        let vk;
        if (android) {
          vk = Object.assign(new EventTarget(), {
            overlaysContent: false,
            boundingRect: box(0, 0),
            calls: [],
            show() {
              this.calls.push("show");
            },
            hide() {
              this.calls.push("hide");
            },
          });
          Object.defineProperty(Navigator.prototype, "virtualKeyboard", {
            configurable: true,
            get: () => vk,
          });
        }
        window.__shotsKeyboard = (h) => {
          vv.height = window.innerHeight - h;
          vv.dispatchEvent(new Event("resize"));
          if (vk) {
            vk.boundingRect = h > 0 ? box(window.innerHeight - h, h) : box(0, 0);
            vk.dispatchEvent(new Event("geometrychange"));
          }
          document.querySelector("[data-shots-keyboard]")?.remove();
          if (h <= 0) return;
          const kb = document.createElement("div");
          kb.setAttribute("data-shots-keyboard", "");
          kb.setAttribute("aria-hidden", "true");
          kb.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${h}px;z-index:2147483647;background:#c9ccd3;color:#3c4048;font:600 13px/1 system-ui,sans-serif;display:flex;align-items:center;justify-content:center;letter-spacing:.04em;pointer-events:none`;
          kb.textContent = "PHONE KEYBOARD (stand-in)";
          document.body.appendChild(kb);
        };
      },
      { ua, android: /Android/.test(ua), noClipboardRead: !!o.noClipboardRead },
    );
  };

/** Raises (or with 0 lowers) the fake keyboard, then lets the lift settle. */
const keyboard = (h) => async (page) => {
  await page.evaluate((h) => window.__shotsKeyboard(h), h);
  await page.waitForTimeout(400);
};

const FRAME = "[data-remote-frame]";

/** The frame box's client rect, recorded per shot (the box must be the same size with the keyboard up or down). */
const boxRects = {};
const recordBox = (name) => async (page) => {
  const r = await page.locator(FRAME).first().boundingBox();
  const canvas = await page
    .locator(`${FRAME} canvas`)
    .first()
    .evaluate((c) => getComputedStyle(c).transform);
  const vp = page.viewportSize();
  const theme = await page.evaluate(() => localStorage.getItem("bwn-theme"));
  boxRects[`${name}.${theme}-${vp.width}`] = { box: r, canvasTransform: canvas };
  saveRects();
};
/** With SHOTS_BOX_LOG set, the recorded rects and states go to that file, for checking a run. */
const saveRects = () => {
  if (process.env.SHOTS_BOX_LOG)
    writeFileSync(process.env.SHOTS_BOX_LOG, JSON.stringify(boxRects, null, 2));
};

/** A tap at a point of the frame, given as a fraction of the box. */
const tapFrame = (fx, fy) => async (page) => {
  const r = await page.locator(FRAME).first().boundingBox();
  await page.touchscreen.tap(r.x + r.width * fx, r.y + r.height * fy);
};

/** Double-taps the frame at the message field (the local zoom, fit ↔ 2.5x, about the tapped point). */
const zoomAtField = async (page) => {
  const r = await page.locator(FRAME).first().boundingBox();
  // The frame image fills the box's width (same aspect); near the field's left end (its placeholder stays in view),
  // in client px.
  const fit = r.width / 1280;
  const x = r.x + (FIELD.x + 24) * fit;
  const y = r.y + (FIELD.y + FIELD.height / 2) * fit;
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(80);
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(500);
};

/** The page answers like the remote browser: a hit-test says "not a field", and a click focuses nothing. */
const notAField = (msg, send) => {
  if (msg.type === "hit") send({ type: "hit", editable: false });
  if (msg.type === "mouse" && msg.event === "release") send({ type: "focus", editable: false });
};

/** The phone driving the chat page, the message field focused remotely. */
const chatDriving = (now, me) => [...awake(CHAT_TAB), driving(me, now), FIELD_FOCUS];

/** A phone shot (375 only) of this window driving. */
const phoneShot = (name, script, o = {}) =>
  browserShot(name, script, {
    waitFor: "Hand back",
    widths: [375],
    html: o.html,
    respond: o.respond,
    before: phone(o.ua ?? IPHONE_UA, o),
    after: o.after,
  });

/** The 10,050-character clipboard: past the wire's 10,000. */
const LONG_TEXT = "lorem ipsum dolor sit amet ".repeat(400).slice(0, 10_050);

/** Fires a native-looking `paste` of `text` at the element `selector`. */
const pasteInto = (selector, text) => async (page) => {
  await page
    .locator(selector)
    .first()
    .evaluate((el, text) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", text);
      el.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }),
      );
    }, text);
  await page.waitForTimeout(400);
};

/** Desktop: a click on the frame gives it focus, which its paste sink holds. */
const focusFrame = async (page) => {
  const r = await page.locator(FRAME).first().boundingBox();
  await page.mouse.click(r.x + r.width * 0.9, r.y + r.height * 0.9);
  await page.waitForTimeout(300);
};

// --- Inbox handoff requests (viewport spec §6, browser spec §8.9), seeded exactly as request_handoff writes them ---
// (HandoffService.request → EventStore.createHumanMessage): one `system` message from the agent about itself, to the
// person, delivered when written, and its `message` inbox item. A same-person update (`updateIn`) rewrites the body,
// re-dates the item and leaves the message's own times; an expiry (`expireDue`) marks the item read as it resolves.
// A `system` row reads as "Brownie about @agent", whatever its from_id.
const AT = (t) => `'2026-12-04T${t}:00Z'::timestamptz`;
const handoff = (id, agent, reason, createdAt, extra = {}) => [
  `insert into handoff_requests (id, agent_id, user_id, reason, created_at, updated_at, resolved_at, resolved_by, resolution)
   select '${id}', a.id, u.id, '${reason.replaceAll("'", "''")}', ${createdAt}, ${extra.updatedAt ?? "null"},
     ${extra.resolvedAt ?? "null"}, null, ${extra.resolution ? `'${extra.resolution}'` : "null"}
   from principals a, principals u where a.handle = '${agent}' and u.handle = 'dana'`,
  `insert into messages (id, kind, notice, from_id, subject_agent_id, to_id, to_all_humans, handoff_request_id, body,
     urgent, state, created_at, delivered_at)
   select 'msg-${id}', 'system', 'handoff_requested', a.id, a.id, u.id, false, '${id}',
     '<@' || a.ref || '> asked you to take over its browser.', false, 'delivered', ${createdAt}, ${createdAt}
   from principals a, principals u where a.handle = '${agent}' and u.handle = 'dana'`,
  `update handoff_requests set message_id = 'msg-${id}' where id = '${id}'`,
  `insert into inbox_items (id, user_id, kind, message_id, created_at, read_at)
   select 'item-${id}', u.id, 'message', 'msg-${id}', ${extra.updatedAt ?? createdAt}, ${extra.resolvedAt ?? "null"}
   from principals u where u.handle = 'dana'`,
];

const inboxShot = (name, id, waitFor) => ({
  name,
  route: `/inbox?item=item-${id}`,
  waitFor: `text=${waitFor}`,
  setup: [{ wait: 400 }],
});

export default {
  epoch: base.epoch,

  async seed(s) {
    await base.seed(s);
    // scout: open since 09:52. courier: asked at 09:10, asked again (updated in place) at 09:55. ledger: expired at
    // 08:30 today, nobody having taken over.
    for (const q of [
      ...handoff(
        "ho-open",
        "scout",
        "Sign in to Northwind with the team account; the 2FA code goes to your phone.",
        AT("09:52"),
      ),
      ...handoff(
        "ho-updated",
        "courier",
        "The code expired before anyone took over. Please sign in to the carrier portal again and type the new SMS code.",
        AT("09:10"),
        { updatedAt: AT("09:55") },
      ),
      ...handoff(
        "ho-expired",
        "ledger",
        "Tick the 'I'm not a robot' box on the bank's export page.",
        "'2026-12-03T08:30:00Z'::timestamptz",
        { resolvedAt: AT("08:30"), resolution: "expired" },
      ),
    ])
      await s.sql(q);
  },

  shots: [
    // --- §8.6 the phone keyboard: down and up, at fit and at 2.5x (the image lifts, the box stays) ---
    phoneShot("phone-keyboard-down-fit", chatDriving, {
      html: CHAT_PAGE,
      after: [recordBox("phone-keyboard-down-fit")],
    }),
    phoneShot("phone-keyboard-up-fit", chatDriving, {
      html: CHAT_PAGE,
      after: [keyboard(KEYBOARD_HEIGHT), recordBox("phone-keyboard-up-fit")],
    }),
    phoneShot("phone-keyboard-down-zoom", chatDriving, {
      html: CHAT_PAGE,
      after: [zoomAtField, recordBox("phone-keyboard-down-zoom")],
    }),
    phoneShot("phone-keyboard-up-zoom", chatDriving, {
      html: CHAT_PAGE,
      after: [zoomAtField, keyboard(KEYBOARD_HEIGHT), recordBox("phone-keyboard-up-zoom")],
    }),

    // --- a tap on a non-field: no keyboard (iPhone hit-tests; Android keeps inputmode="none") ---
    ...[
      ["phone-tap-nonfield-iphone", IPHONE_UA],
      ["phone-tap-nonfield-android", ANDROID_UA],
    ].map(([name, ua]) =>
      phoneShot(name, (now, me) => [...awake(ONE_TAB), driving(me, now)], {
        ua,
        respond: notAField,
        after: [
          // "Northwind", the logo: not a field.
          tapFrame(0.06, 0.04),
          // The tap waits out the double-tap window (on the pinned clock) before its click goes and is answered.
          { clock: 400 },
          { wait: 900 },
          async (page) => {
            const state = await page.evaluate(() => ({
              pressed: document.querySelector("button[aria-pressed]")?.getAttribute("aria-pressed"),
              active:
                document.activeElement?.getAttribute("aria-label") ??
                document.activeElement?.tagName,
              inputMode: document.querySelector("input[type=password]")?.inputMode,
              vk: navigator.virtualKeyboard?.calls ?? null,
            }));
            boxRects[
              `${name}.state.${await page.evaluate(() => localStorage.getItem("bwn-theme"))}`
            ] = state;
            saveRects();
            if (state.pressed !== "false")
              throw new Error(`Keyboard toggle aria-pressed=${state.pressed}`);
          },
        ],
      }),
    ),

    // --- the Keyboard toggle pressed by hand (aria-pressed), the keyboard up with no field focused remotely ---
    phoneShot("phone-keyboard-toggle-pressed", (now, me) => [...awake(ONE_TAB), driving(me, now)], {
      after: [
        { click: "button:has-text('Keyboard')" },
        keyboard(KEYBOARD_HEIGHT),
        { waitFor: "button[aria-pressed=true]:has-text('Keyboard')" },
      ],
    }),

    // --- Paste (§8.6, B5) ---
    // Pressed with no field focused remotely: the strip says so.
    phoneShot(
      "phone-paste-no-field",
      (now, me) => [...awake(ONE_TAB), driving(me, now), { type: "focus", editable: false }],
      {
        after: [
          { click: "button:has-text('Paste')" },
          { waitFor: "text=Tap a text field first, then Paste." },
        ],
      },
    ),
    // The clipboard can't be read: the inline "Paste here" row, focused.
    phoneShot("phone-paste-row", chatDriving, {
      html: CHAT_PAGE,
      noClipboardRead: true,
      after: [{ click: "button:has-text('Paste')" }, { waitFor: "text=Paste here" }, { wait: 300 }],
    }),
    // Pasted into the row: it collapses to "Pasted · <time>".
    phoneShot("phone-paste-row-pasted", chatDriving, {
      html: CHAT_PAGE,
      noClipboardRead: true,
      after: [
        { click: "button:has-text('Paste')" },
        { waitFor: "text=Paste here" },
        pasteInto("input[aria-describedby$='-how']", "482913"),
        { waitFor: "text=/Pasted · /" },
      ],
    }),

    // --- the desktop paste sink (§8.5, A9): the frame's ring through the sink, and the 10,000-character note ---
    browserShot("desktop-frame-focused", (now, me) => [...awake(ONE_TAB), driving(me, now)], {
      waitFor: "Hand back",
      widths: [1280],
      after: [
        focusFrame,
        async (page) => {
          const ok = await page.evaluate(
            () =>
              document.activeElement?.getAttribute("aria-roledescription") === "remote browser" &&
              document.activeElement?.tagName === "TEXTAREA",
          );
          if (!ok) throw new Error("the paste sink doesn't hold the frame's focus");
        },
      ],
    }),
    browserShot("desktop-paste-truncated", (now, me) => [...awake(ONE_TAB), driving(me, now)], {
      waitFor: "Hand back",
      widths: [1280],
      after: [
        focusFrame,
        pasteInto("textarea[aria-roledescription='remote browser']", LONG_TEXT),
        { waitFor: "text=Pasted the first 10,000 characters" },
      ],
    }),

    // --- the Inbox handoff pane (§8.9, A12) ---
    inboxShot("inbox-handoff-open", "ho-open", "Open since"),
    inboxShot("inbox-handoff-updated", "ho-updated", "Updated ·"),
    inboxShot("inbox-handoff-expired", "ho-expired", "Expired today ·"),
  ],
};
