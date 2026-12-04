# PWA: install, push, offline

Status: APPROVED by Or Levi on 2026-12-02 (frozen copy). Author: Designer. Basis: `apps/web/src/features/inbox/notifications.ts`, `notification-copy.ts`, `app-sidebar.tsx`, `index.html`, DESIGN.md, `brand/USAGE.md`.

## The shape of it, in six lines

1. **One quiet strip, not a banner.** A single line on the page background (like the save bar: hairline, no box) that offers install, and later offers notifications. Inbox only, after a second day of use, snoozes 14 days on "Not now", stops after the second. Never when installed.
2. **One sheet for notifications.** The sidebar's "Browser notifications" checkbox becomes a **Notifications** row that opens a right sheet: this device's switch (all eight states), a test button, and the other devices with Remove. The switch and the old in-tab switch become the same switch.
3. **Offline page** is the product's empty state: the unlit roofline, "Can't reach your factory", Retry. No illustration, no orange.
4. **Icon:** orange mark on an ink tile (as `brand/USAGE.md` already says). Splash is graphite, because this product is used at night.
5. **Notifications** carry today's title and body exactly, the brand icon (never an avatar), a monochrome badge, and open exactly what the in-tab ones open.
6. **DESIGN.md** needs five edits (section 7). None adds a use of orange or of the 30° pitch.

---

## 1. Install hint

### What exists on each platform
| Platform | Install mechanism | What we can do |
|---|---|---|
| Android Chrome | `beforeinstallprompt` | Catch it, show our own button, call `prompt()` from the click |
| Desktop Chrome / Edge | `beforeinstallprompt` plus an icon in the address bar | The browser already advertises it. We add nothing loud. |
| iPhone / iPad Safari (16.4+) | None. Share, then Add to Home Screen | Explain it. Cannot trigger it. |
| Desktop Safari, Firefox | Varies / none | Say nothing |

### Where and when
- **Always available, never pushy:** a **Install app** row in the user menu (only when installable and not installed). This is the real entry point; it never goes away, never nags.
- **One nudge, the strip:** shown only on **mobile-width** screens (a phone is where install pays off; desktop users have the address-bar icon and the menu row), on the **Inbox** route only, and only when **all** hold:
  - not installed (`display-mode: standalone`, `navigator.standalone`, no `appinstalled` seen, and on Android no related installed app);
  - the install is actually possible: Android got `beforeinstallprompt`, or iOS Safari 16.4+ outside standalone;
  - the user has opened the app on **2 or more different days** (never on first sign-in; they haven't earned the question yet);
  - no earlier decision blocks it (below).
- **Dismissal, per browser** (`localStorage` key `of-install-hint`, same convention as `of-theme`):
  - "Not now" hides it for **14 days**.
  - The **second** "Not now" hides it for good. The menu row remains.
  - Installing (`appinstalled`) hides it for good.
- It never appears over a chat, a composer, a sheet, or on first paint of a route the user navigated to: it sits at the top of the Inbox list and is there when the list is.

### The strip (wireframe, mobile, light)
```
 Inbox                                         (page header, 48px)
 ──────────────────────────────────────────────
 Add Open Factory to your Home Screen for one-tap
 access and notifications.        [Not now] [Show me]
 ──────────────────────────────────────────────  hairline (rule)
 <inbox rows>
```
- Page background (steel / night-ground), 1px `rule` under it, no plate, no shadow, no icon, no close "×". Text 13px Geist, `ink-muted`. Two buttons, right-aligned: ghost **Not now**, primary-small **Install** (Android) or **Show me** (iPhone). Where width is short the text wraps to two lines and buttons go under, full 40px touch targets.
- Copy:
  - Android: "Install Open Factory for one-tap access and notifications." [Not now] [Install]
  - iPhone: "Add Open Factory to your Home Screen for notifications and one-tap access." [Not now] [Show me]
- Shows on an empty Inbox too (above the empty line); hidden only while the first-run setup steps show.
- It is a plain row at the top of the Inbox list, present on first paint or not at all in that visit, so it never pushes rows the user is already reading. No animation; dismissing removes it instantly (the pointer was on the strip's own button, not on a row).
- Android Install: calls the stashed prompt. Accepted: the strip goes. Dismissed in the native dialog: counts as "Not now".

### iPhone: "Show me" sheet (bottom drawer, standard sheet)
Title **Add to Home Screen**. Three numbered rows (numbers in tabular Geist, the same pattern as the empty-factory setup steps: two-line rows, not cards):
1. **Tap Share** — "In Safari, the square with an arrow, at the bottom of the screen." (Share icon drawn inline.)
2. **Choose Add to Home Screen** — "Scroll down in the list if you don't see it."
3. **Open Open Factory from your Home Screen** — "It starts signed out: sign in again, then turn on Notifications." *(Why: iOS gives the Home Screen app its own storage. Telling people up front avoids "it logged me out" support questions.)*

One button: **Done**. No illustration, no screenshots (they go stale with each iOS release).

### First run of the installed app: the notification nudge
The moment that matters on iPhone is the first launch from the Home Screen: that is the only time push permission can be asked. So the **same strip** appears once, there, Inbox only, **standalone mode only**, when notifications are undecided on this device:

"Get notified when an agent writes to you, even when the app is closed." [Not now] [Turn on]

Same snooze rules (key `of-notify-hint`). **Turn on** runs the switch flow (section 2) from that click. Install and notify nudges never show together: install first; once installed, the notify one.
(In a normal browser tab we do not nudge for notifications: the Notifications row is in the menu, and the people who want them found it before.)

---

## 2. Per-device push switch

### Where it lives
**Decision: a new right sheet, "Notifications", opened from the user menu. It replaces the checkbox.**

User menu, in order: Theme group · **Notifications** · **Install app** (when available) · Your account · Sign out.
The Notifications row shows its state as muted trailing text: `On` / `Off` / `Blocked` / `Install first`. It is always shown (today it is hidden when unsupported; on iPhone Safari that would hide the very row that explains what to do).

Why a sheet and not the existing checkbox: the checkbox can express two states and one error line. This feature has eight states, a test, and a device list. Why not inside **Your account**: that sheet is a form with Save (and a handle change that toasts with Undo); a switch that takes effect immediately inside a save form is incoherent, and Or's rule is one save bar only when something is unsaved. Why not Settings: Settings is factory-level; this is per user, per device.

The old in-tab opt-in and push become **one switch**: "Notify me on this device". Turning it on does permission + push subscription together; the in-tab notifications keep working as today for the case where a window is open (see section 5 on avoiding doubles).

### Sheet layout (right sheet, 420px, no Save)
```
Notifications                                     ✕
─────────────────────────────────────────────────
This device
iPhone · Home Screen app
Notify me on this device                    [ ● ]
Get a notification when an agent writes to you or
something needs you, even when Open Factory is closed.
[Send a test]                       (only when on)

What you get
Messages from agents, and Inbox items: mentions,
errors, held conversations, credentials about to expire.
One notification per agent, showing who wrote and the
start of what they said (your phone's lock-screen
settings can hide it). Nothing for the chat, task or
agent you have open in front of you.

Other devices
Pixel 8 · Chrome            Last notified 2 days ago
                                          [Remove]
MacBook · Chrome            Last notified Nov 28
                                          [Remove]
```
- Section labels are small muted labels like "Theme" in the menu: no eyebrows, no boxes. Rows sit on rules.
- **Other devices** exists only when there are any (no empty line). Each: auto name, last-notified (relative if < 7 days, else a date, as the credentials copy does), **Remove** (ghost button). Remove is immediate: the row leaves and a toast says "Removed Pixel 8 · Chrome". No confirmation dialog (nothing is lost: that device can turn it on again), and no Undo (we cannot re-create a browser subscription from here, so we don't pretend). The control is gone, which is the case where DESIGN.md allows a toast.
- **Device names** are derived, not typed: `<device> · <Chrome|Safari|Firefox|Edge|Home Screen app>`; duplicates get ` (2)`. Editable names are not worth a text field for a list that is usually 1 to 3 rows. The current device is the top section, never in the list.
- The switch is the standard DESIGN.md switch (graphite when on: a choice, not something live; **never orange**). Pending: label "Turning on…" with a spinner next to it, per the existing rule.

### States of the switch
| # | State | Switch | Help text under it | Extra |
|---|---|---|---|---|
| 1 | **Off** | off | "Get a notification when an agent writes to you or something needs you, even when Open Factory is closed." | |
| 2 | **Turning on** | pending | "Turning on…" (+ "Waiting for your browser" while the permission prompt is open) | |
| 3 | **On** | on | "On for this device." | **Send a test** (ghost): sends "Open Factory / Test notification". Result inline: "Sent. Nothing arrived? Check your device's notification settings." |
| 4 | **Blocked** | disabled, off | "Blocked in your browser. Allow notifications for Open Factory, then come back: this updates by itself." | One line per platform, shown only for the current one: iPhone "Settings › Notifications › Open Factory"; Android "Site settings › Notifications"; desktop "the lock icon in the address bar". Re-checked on focus and via the Permissions API `change` event. |
| 5 | **Install first** (iPhone Safari, not installed) | disabled, off | "iPhone only allows notifications for apps on the Home Screen." | **Show me how** opens the Add to Home Screen sheet from section 1 |
| 6 | **Unsupported** | hidden | Reason, specific: "Notifications need a secure (https) connection." / "Update to iOS 16.4 or later to get notifications." / "This browser can't send notifications." | Android Chrome is **no longer** here: the service worker makes it supported |
| 7 | **Couldn't subscribe** (server/network failure) | reverts to off | "Couldn't turn on notifications. Try again." (inline, `crimson` icon plus text, never colour alone) | No toast: the control is on screen |
| 8 | **Stopped working** (permission granted but the browser dropped the subscription) | off | "Notifications on this device stopped working. Turn them on again." | On load we first try to re-subscribe silently; only if that fails do we show this |

Rules that hold across states:
- The switch is only ever turned on by a click (permission needs a gesture), and **Turn on** in the strip uses the same code path.
- **Sign out removes this device's subscription for that user** (server-side too, not just locally). Subscriptions are per user per device; on a shared phone the next person must not receive the first one's lock-screen lines. This extends what `resetNotifier()` already does for tab notifications.
- Turning it off unsubscribes on the server and the browser.
- Removing another device makes that device show state 8-style "Off" next time it opens (the server tells it).

### Why not a separate "Devices" page
Most people have one or two devices. A section in the same sheet, shown only when there is something to see, keeps it one coherent surface.

---

## 3. Offline page

Shown by the service worker when a **navigation** fails (no network or factory unreachable). The offline page is the only cached asset (technical: precached with the worker; everything else stays uncached, as agreed).

```
                     (centred, ~35% from top)

                          ╱╲╱╲╱╲  ← the roofline, unlit
                          │         (the loading mark's faint track, 64px,
                                      no orange, no animation)

                  Can't reach your factory
        Check your connection. Open Factory needs to be
        online to show your agents and messages.

                        [ Retry ]
```
- **Why unlit:** orange means live; nothing is live here. The loading mark already has a faint-track state; this is that state, held still. It stays in the family without adding orange or a new use of the pitch (see section 7). Track colour: `float-edge` (light) / `night-float-edge` (dark): the `rule` tone is too faint at this size.
- Heading: Archivo 22px/700 (the auth heading style). Body: Geist 14px, `ink-muted`. One primary button (graphite; steel in dark), 40px on touch.
- **Copy:** "Can't reach your factory" covers both "my phone has no signal" and "the server is down", which the page can't tell apart. Nothing says "offline", nothing apologises.
- **Retry:** reloads. While waiting: "Retrying…" with a spinner. On failure: inline line "Still can't reach it." (role `status`), the button returns. Also retries once automatically on the browser's `online` event. No polling (it would drain a battery in a pocket).
- **Theme:** the page carries its own copy of the inline theme script from `index.html` (reads `of-theme`, falls back to the OS) and inline CSS with the token values. The page cannot import the app's CSS or fonts (no cache), so Archivo falls back to the system UI stack at weight 700. That's acceptable on a page that exists for a few seconds.
- Mark and text colour follow the tokens: ground `steel` / `night-ground`, text `graphite-ink` / `night-text`.
- Focus lands on Retry on load; Enter/Space works. Respects `prefers-contrast` through the same tokens (copy them with the increased-contrast values).

---

## 4. App icon, splash, manifest

### Icons
These PNGs are not in the repo: `apps/web/vite/pwa-icons.ts` renders them from `brand/horizontal-color.svg` at build time (and serves them in dev) at the same `/icons/<file>` URLs.

`brand/USAGE.md` already states the rule: **orange mark on an ink tile**. The mark is centred in its viewBox (bounding box centre at 128, 127.7), so no optical nudging is needed.

| File | Size | Background | Mark | Use |
|---|---|---|---|---|
| `icon-192.png`, `icon-512.png` (`purpose: any`) | 192, 512 | Ink `#16140F` tile, corner radius 22% (transparent outside) | `#FF5A1F`, width 62% of tile | Desktop install, Android where not masked |
| `icon-maskable-512.png` (`maskable`) | 512 | Ink, full bleed | width **58%** of tile: the mark's half-diagonal is 0.616 × width, which must stay inside the 40% safe-zone radius | Android adaptive icons |
| `icon-monochrome-512.png` (`monochrome`) | 512 | transparent | solid black, same size as maskable | Android 13+ themed icons |
| `apple-touch-icon.png` | 180 | Ink, full bleed, **no transparency, no rounded corners** (iOS applies its own mask) | width 60% | `<link rel="apple-touch-icon">` |
| `badge-96.png` | 96 | transparent | solid white silhouette | Notification badge (Android status bar) |

- Colours are the logo's own: `#FF5A1F` on `#16140F`. This is the logo (exempt from the "orange only in the logo" rule); it is not UI orange.
- Full-size icons use the **standard cut**, not the small cut (the small cut is for under 32px). The repo only has the small cut. **Request:** export the tile PNG and standard-cut symbol from the logo project (it already holds "one-colour and tile versions, PNG exports" per USAGE.md §1) into `brand/`, and update §1's file list.
- Keep `favicon.svg` / `favicon.ico` as they are.

### Manifest (`/manifest.webmanifest`)
```json
{
  "id": "/",
  "name": "Open Factory",
  "short_name": "Open Factory",
  "description": "Your agents, their messages and your inbox.",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "background_color": "#15171A",
  "theme_color": "#F2F4F5",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" },
    { "src": "/icons/icon-monochrome-512.png", "sizes": "512x512", "type": "image/png", "purpose": "monochrome" }
  ]
}
```
- **Name:** "Open Factory" (two words) matches the page `<title>` and the product everywhere in the UI; the logo's one-word "OpenFactory" is for the wordmark only. `short_name` is the same: 12 characters, which fits under a Home Screen icon. If it truncates on a real iPhone, the fallback is "Factory"; test on hardware before deciding.
- `start_url: "/"` redirects to the Inbox today; keep it that way so the manifest never goes stale.
- No `shortcuts`, `share_target`, `screenshots`: nothing in the brief needs them, and each is surface to keep right.

### Colours
| | Light | Dark |
|---|---|---|
| `<meta name="theme-color">` (already set by the inline script) | `#F2F4F5` steel | `#15171A` graphite |
| Manifest `theme_color` | `#F2F4F5` | (manifest allows one) |
| Manifest `background_color` (the splash) | **`#15171A` for both** | |

**Splash decision:** the manifest can only name one background, and Android builds the splash from it plus the icon. Light would flash a bright screen at night for this product's typical user; graphite costs light-theme users half a second of dark. **Recommend graphite.** The ink tile (`#16140F`) is nearly the same as graphite, so on Android the tile edges disappear and the orange mark floats on the ground, which looks intentional. (Alternative: steel for light-first people. Rejected: the night flash is worse than the day dip.) If a browser later supports a dark-scheme manifest variant, switch to adaptive.
iPhone does not use the manifest for its launch screen; we skip `apple-touch-startup-image` (a dozen device sizes that go stale). Our inline theme script paints the right ground before first paint. Check what iOS shows between tap and first paint on a real phone.

### `<head>` additions
```html
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-title" content="Open Factory" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
```
`black-translucent` is a status-bar mode, not a UI material: the page header's opaque plate extends under the status bar (padding-top `env(safe-area-inset-top)`), so the bar and header read as one surface in both themes. It does not break "no translucent materials".

### Standalone polish (implementer checklist; from the mobile-native pass)
Without a browser frame these stop being invisible:
- Safe areas: header top and composer/bottom controls use `env(safe-area-inset-*)`; drawers too. Use `dvh`, never `100vh`.
- `overscroll-behavior: none` on the shell so Android's pull-to-refresh doesn't reload mid-session; scrolling areas keep their own containment.
- Inputs at 16px minimum on iOS (no zoom on focus); `-webkit-tap-highlight-color: transparent`; `touch-action: manipulation` on controls; hover styles behind `@media (hover: hover)`.
- No browser Back button in standalone: every route reached from a push or a deep link must have an in-app way back (the Inbox pane's Back, the header). Check `/agents/:ref/chat?message=` and `/tasks/:key?comment=`.
- External links leave the app in the system browser; confirm the app's own host stays in scope.
Test on a real iPhone and a real Android phone; emulators lie about safe areas and the keyboard.

---

## 5. Notification look and click

### Content
- **Title and body: exactly `Burst.title` and `Burst.body`**, no new payload fields. They read like a messaging app: who, then what they said, so a glance at the lock screen is enough without expanding. On the lock screen that renders as:
  - **Factory CTO** / PR #331 is up: push previews. CI is green, can you review when you have a minute?
  - **Factory CTO** / the draft PR is ready. Ask @maya about: chat, mentions, handoffs (+2 more)
  - **Developer · ab12** / Status: I rewrote the dismiss logic so that every device gets at most one silent push per reading session, and the cap…
  - **tech-lead-audit** / Found the bug: [code] It runs once per subscriber, not once per run.
  - **Builder** / 2 new messages (the newest was only code)
  - **@tech-lead-audit on T-9** / can you confirm item 4 (the record() transaction) is in scope for Phase 3?
  - **T-9** / @qa: QA found two issues on Android: title cut, no badge (+1 more)
  - **@dev on T-9** / Mentioned you (the comment had no text)
  - **@dev-browser needs you at its browser** / “Please sign in to GitHub so I can open the PR settings page”
  - **@dev-browser needs you at its browser** / Open its Browser view to take over (no reason given)
  - **@cto and @dev** / Messages between them are held
  - **@builder** / Hit an error
  - **Credential "gh-token"** / Expires Dec 14
- **Message text (reverses the earlier "no message text" rule).** A chat's body is its newest unread message; a task mention's is the newest mention comment; a handoff's is the agent's reason, in quotes because it is the agent's own words. Each is cleaned by one shared helper, `notificationText` (`packages/shared/src/notification-text.ts`):
  - markdown to plain text: emphasis, quotes, rules and task boxes dropped, a link as its text;
  - a heading followed by more text ends in ": " (unless it already ends in . ! ? or :), so "## Status" then "I rewrote…" reads "Status: I rewrote…";
  - list items join with ", " ("title cut, no badge"), or a single space after an item that already ends in . ! or ?;
  - a fenced code block is `[code]`, and blocks in a row are one `[code]`;
  - each `<@ref>` mention is `@handle`, and a leading mention of the person notified is left out (they know it's for them);
  - whitespace collapses to single spaces;
  - at most 120 characters, whole graphemes (an emoji is never split), cut at the last space when one is within 15 characters, then `…`.
- **Bidi.** The person's words are wrapped in a first-strong isolate (U+2068 … U+2069), so Hebrew or Arabic text never reorders the copy around it: `⁨text⁩ (+2 more)`, and for a handoff `“⁨reason⁩”`.
- **More and fallbacks.** More unread than one adds ` (+N more)`. When no text is left (only code, an attachment) the body falls back: "1 new message" / "3 new messages" for a chat, "Mentioned you" / "2 mentions" for a task (the title has the key), "Open its Browser view to take over" for a handoff.
- **Titles.** A chat is the agent's display name. A task mention is "@sender on T-9" (the handle capped at 40 characters, the task key always whole after it). Mentions from several people title the burst with the task key, and the body starts with the newest sender: "@qa: …". Errors, credentials and held loops are unchanged and carry no message text.
- **Privacy: no product setting.** Message text on the lock screen is hidden by the phone's own setting (Android: lock screen, "Hide sensitive content"; iOS: Notifications, Show Previews, "When Unlocked"). We don't add our own switch.
- **Where the text comes from.** The notifier's existing page query already carries it: the chat row's newest message body (a server-only field, never sent to the web), the mention item's preview, the handoff's reason. The handles the text mentions are one lookup per run, not per device.
- **Copy has one source.** `notification-copy.ts` runs in the page today; push is built server-side. The same function must produce both (move it to `packages/shared`), or the lock screen and the tab will drift. `capTitle`'s 40-character cap stays.
- **Icon:** `icon-192.png` (the ink tile with orange mark), the same for every notification. **Not the agent's avatar:** avatars are generated SVG, would need server rendering, and the title already says who. One consistent brand icon is also what makes the lock screen scannable.
- **Badge** (Android status bar, monochrome): `badge-96.png`. iOS ignores it and shows the app icon.
- **No image, no actions, no sound or vibration overrides**, no `requireInteraction`. Silent replace as today: the same `tag` (`Burst.tag`) so a growing burst updates one notification instead of stacking, and `renotify` stays off.

### Click
Opens exactly what `Burst.open` opens today: chat at `/agents/:ref/chat?message=<firstUnreadId>`, `/inbox?item=`, `/agents/:ref/session`, `/settings/credentials?credential=`, `/tasks/:key?comment=`. The worker focuses an existing app window and routes it there, or opens a new one at that URL; it never opens a second window when one exists. The notification closes on click. Needs `data: { url }` from the same `Burst.open`.

### Two constraints the technical side should know, which affect the experience
1. **Every push must show a notification** (iOS Safari requires it, Chrome shows a generic one when you don't, and Safari revokes subscriptions that abuse it). So "no push for what you are looking at" has to be decided by the **server before sending** (each window reports, over its socket, whether it is visible and what it shows; a report lasts 60 s), not by the worker discarding the push. If it can't be sure, send: a duplicate lock-screen line is better than a revoked subscription.

### What a visible window suppresses (Slack model)
A push is suppressed only for what the user is actually looking at; everything else is pushed, even while a laptop is open on something else.
- **Chat message from agent A:** suppressed only while a visible window is on A's chat (`/agents/A/chat`). A's session, config, files or usage pages do not suppress it.
- **Task mention on T:** suppressed only while a visible window is on that task (`/tasks/T`). A window on another task does not.
- **Agent error (agent_errored) for A:** suppressed while a visible window is on any of A's pages (`/agents/A/…`: chat, session, config, files, usage).
- **Everything else** (held loops, credentials, and any new or unknown kind of burst) is never suppressed: it defaults to push.
- The Inbox, lists, settings and every other page suppress nothing. A hidden window (or a report older than 60 s, or a closed socket) suppresses nothing.
- A match in **any** visible window suppresses the burst on **all** of the user's devices: if you are reading A's chat on the laptop, your phone doesn't buzz for it either.
- The laptop's own browser is a subscribed device too: it shows an OS notification for a burst when it is open on a different view.
- Only what was suppressed counts as seen. A suppressed burst doesn't push later on its own, but its next new message or item does; something you didn't see always pushes.
2. **Doubles on one device:** when this device has push on and a tab is open but hidden, today's in-tab notifier would also fire. Both must use the same `tag` per burst so the second replaces the first silently; or the tab notifier defers to push when the device is subscribed. Either way the user sees one notification.
Also, **clearing a notification on another device** (WhatsApp-style: read it on the laptop, it leaves the phone). The server knows when a burst goes, whether read or resolved, on any device and by any path. About 60 s later (one batch per reading session) it sends each other device that was shown the notification a silent **dismiss** push. The worker closes that notification by tag, but only while it still shows what was read, and shows nothing.
- **Not on iPhone, iPad or Safari:** Apple revokes a subscription after three pushes that show nothing, and a notification shown during a push can't be closed for 30 s. A dismiss there could only swap the notification for another one. Those devices keep today's behaviour: the notification stays until the app opens (the app then closes it) or it is tapped (it opens the target, now read).
- **Not to a device in use:** a device with a visible window closes its own notifications when the inbox changes.
- **Only to a worker that handles it:** each device's service worker tells the server it understands a dismiss. An older worker, not yet updated, would show a dismiss as "New activity", so that device gets none until it updates.
- **No daily cap**, sent with high urgency like a notification (a sleeping Android phone defers a low-urgency push for hours, leaving a read notification on screen). A dismiss that the push service refuses or that fails stays due, and the next dismiss to that device sends it again. The trade-off: when nothing of ours is left on screen, Chrome lets a push that shows nothing pass silently only within a small budget, about 6 a day for a site the user engages with fully. Past that budget it shows its own "This site has been updated in the background" line; while another of our notifications is visible it shows nothing. We accept that: the worker never shows anything for a dismiss, and the batching and sending only to devices that were shown the notification keep Chrome's line rare. Firefox's quota is similar but unpublished.
- A notification for a burst also replaces the same burst's older notifications on that device (a chat whose first unread message moved), so they never stack.

---

## 6. Things deliberately left out
- App-icon badge with the unread count (a natural follow-up; not in the brief).
- Per-event or per-agent notification preferences: "exactly today's events" is the brief.
- Offline reading, caching, background sync.
- Custom splash images for iOS; editable device names; a "Devices" page.

## 7. DESIGN.md amendments (exact text)

**a) Components → Favicon** — replace the whole bullet with:
> - **Favicon and app icons:** `favicon.svg` and `favicon.ico` in `apps/web/public/`, from the small cut. The installed app uses the logo's own colours: the orange mark on the Ink tile, from the standard cut (`any`, `maskable` and `monochrome` icons, plus a 180px full-bleed touch icon and a 96px white badge for notifications), listed in the web manifest as "Open Factory". `theme-color` is steel (`#F2F4F5`) in light mode and graphite (`#15171A`) in dark mode. The manifest `background_color` (the Android splash) is graphite in both themes, because a bright splash at night costs more than a dark one by day.

**b) Components → User menu** — replace "Browser notifications (where the browser supports them)" with:
> the Theme group, **Notifications** (always; shows On, Off, Blocked or Install first, and opens a right sheet), **Install app** (only where the browser can install and the app isn't installed), **Your account** and Sign out.

**c) Components → add after User menu:**
> - **Notifications sheet:** a right sheet with no Save (its switch takes effect at once). **This device** has the switch (graphite, never orange), a one-line help text that changes with the state (off, turning on, on, blocked, install first, unsupported, failed, stopped), and Send a test. **What you get** states the copy rule: who wrote and the start of what they said (the phone's lock-screen settings can hide it), nothing for the chat, task or agent you have open in front of you. **Other devices**, only when there are any, lists each by derived name and last-notified time with Remove (immediate, a toast without Undo). Signing out removes this device's subscription.
> - **Install and notify strip:** one line on the page background with a `rule` hairline, no box, no icon, shown at the top of the Inbox on mobile only, on first paint only, after the second day of use. It offers Install, then (in the installed app only) Turn on notifications; never both. Not now hides it for 14 days, the second time for good; installing or deciding ends it. It never appears in the installed app's chat or composer. It never animates.
> - **Offline page** (`offline.html`, the one cached asset): the loading mark's unlit track, "Can't reach your factory", one line of help and a primary Retry. It carries its own inline theme script and tokens and uses the system font where Archivo isn't available. No orange.
> - **Installed app (standalone):** the page header's plate extends under the status bar (`env(safe-area-inset-top)`, `black-translucent`); controls respect the safe areas; the shell sets `overscroll-behavior: none`.

**d) Shapes → The pitch, item 3** — append to the loading-mark entry:
> The same mark, unlit and still (the track alone, in `float-edge`), is the offline page's one picture. It is the loading mark, not a fourth use of the pitch.

**e) Layout → Install hint / Empty states** — no change. **Do's and Don'ts** — add under Don't:
> - Don't nag: an install or notification offer is one strip, snoozes, and stops after the second "Not now".

## 8. Open items for you (none blocks the design)
1. **Logo assets:** standard-cut symbol and tile PNGs must come from the logo project into `brand/` before icons can be cut.
2. **Send a test** button: I recommend it (the only way to verify iOS quickly); it costs one small server endpoint. Drop it if you want a smaller scope.
3. **Sign-out removes the push subscription**: needs a server call at sign-out; I treat it as required for shared phones.
4. **Server-side visibility check** and **shared copy function** (section 5) are technical decisions the design depends on.
5. Real-device checks I can't do from here: Home Screen label length, iOS launch-to-paint, status bar contrast in both themes.
