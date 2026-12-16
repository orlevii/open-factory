# Spike T-20: a Brownie server's own web UI in a cross-origin frame (the "workspaces" shell)

Branch `spike/workspaces-frame` (throwaway, no PR). Base `origin/main` 1dd71882 plus the T-19 server prototypes (CORS hook, signed links).
Everything was run on this host against two real Brownie servers (built from main plus the hacks listed at the end), two throwaway Postgres 18,
a static test shell and a fake OIDC provider, all over self-signed HTTPS on distinct `*.localhost` origins. Claims marked **unverified** were not run.

## How it was run, and what transfers

| Browser | What it is | Transfers to |
|---|---|---|
| Chromium | Chrome for Testing 159.0.8154.6, headed under Xvfb, persistent profile, run three ways: default, third-party cookies blocked the new way (`--test-third-party-cookie-phaseout`), and the legacy "Block third-party cookies" setting (profile pref) | Desktop Chrome. Android Chrome: the engine behaviour yes, the device (permission UI, install, background push, memory) **no** |
| WebKit | Playwright WebKit (WebKitGTK build 2388, Linux). It needs system libraries this host lacks and root is not available: I unpacked them from Ubuntu packages into /tmp and stubbed two (`libjxl`, `libbacktrace`); `SSL_CERT_FILE` makes it trust the self-signed cert. | Frame, postMessage, popup, sandbox and `frame-ancestors` behaviour mostly transfer. **Cookie and storage policy does not**: WebKitGTK has its own default (it blocks third-party cookies, but it is not Safari's ITP). Safari's partitioning, 7-day storage purge, and push do not come from this run |
| Android Chrome | **Not run.** No `/dev/kvm`, no Android SDK, 2 vCPU arm64: an emulator is not possible here. | needs a device |
| Real Safari / iPhone | **Not run** (Or's later check, steps at the end) | |

Local origins: `shell.localhost:3223` (shell), `a.localhost:3221` and `b.localhost:3222` (two servers), `oidc.localhost:3224` (fake provider). All are secure contexts
(HTTPS); `*.localhost` names are distinct sites in both browsers (verified: a cookie set under one was not sent to the other). A TLS terminator
(`spikes/workspaces-frame/tls-pipe.mjs`) fronts each plain-HTTP server, so `PUBLIC_URL` is the real `https://` origin. Plain `http://localhost` would also be a secure context,
but `Secure`/`Partitioned` cookies and the Safari push rules need HTTPS, so I used it everywhere.

Iframe markup used in every run (the tech lead's):
`sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals allow-storage-access-by-user-activation" allow="clipboard-read; clipboard-write; fullscreen" referrerpolicy="no-referrer"`.

## Summary

| Item | Answer |
|---|---|
| **Does the frame design hold?** | **Yes** in Chromium and WebKit (WebKitGTK). Nothing found blocks it. |
| A. Push per scope, one origin, two servers with different VAPID keys, server pushes directly | **Yes** (Chromium, real push service). Click routing and the visible badge: **unverified** (an OS notification can't be clicked from here) |
| B1. Email+password sign-in in the frame, token to the shell by postMessage, framed UI with no cookies | **Yes**, Chromium (incl. third-party cookies blocked) and WebKit |
| B2. Frame-refusing provider via popup, returning to the frame | **Yes**, Chromium and WebKit |
| B3. Downloads, file picker, clipboard | **Yes** with the markup above (clipboard read: Chromium yes; WebKit refused without a prompt/permission, **unverified in Safari**) |
| B4. Deep links and Back | **Yes, if the shell uses `replaceState` for the mirrored route.** With `pushState` Back is broken (below) |
| B5. Both WebSockets with signed links from inside the frame | **Yes** for `/api/ws` in a real browser frame; the viewport socket: server side proven (signed link accepted, tampered/unsigned/expired refused), no agent to stream (needs a paid credential) so the real viewport page is **unverified** |
| B6. Storage under partitioning | localStorage/IndexedDB/CacheStorage work in both. The token **does not reliably survive** (below). **Storage Access API: not needed** |
| B7. Other frame breakage | Notifications can't be asked from the frame; autofocus is blocked; the server's own service worker and install strip should be off in embedded mode (below) |
| CHIPS (partitioned cookie) instead of signed links | **No.** Works in Chromium for `<img>`/fetch/WebSocket but **not for downloads**, and **not at all in WebKit**. Keep token + signed links |
| Memory per live frame (desktop Chromium) | about **45 MB** each for an idle Inbox (own renderer process). 5 frames: +240 MB over an empty browser (351 MB). Loaded workspaces will be heavier |

## A. Push per scope (Chromium)

`scripts/push-a.mjs`, test page `shell/push.html`, workers `shell/w/{a,b}/sw.js` + `shell/sw-common.js` (T-19's worker, reading the server's own payload).
Two real servers, two registrations in one origin (`/w/a/`, `/w/b/`), each subscribed with **its own server's** VAPID key (`GET /api/push/key` with the bearer; first bytes differ:
`04b37f35..` vs `04966445..`), subscription stored on its server (`POST /api/push/subscriptions` with the bearer: 201), push endpoint host a Google push host.
- The server pushed directly (`POST /api/push/test`, 204 for A, B, A). The shell's workers handled them per scope: `a, b, a`. Shared IndexedDB sums to `{a:2, b:1}` (badge = sum; `setAppBadge` exists in the worker: the visible badge on an installed app is **unverified**).
- Isolation: telling server A to push to B's endpoint returned **404** (a server only ever pushes to its own subscriptions; T-19 found the push service itself would accept a wrong-key push).
- Gotcha found: `navigator.serviceWorker.ready` never resolves on a page outside the scope (the shell's rail page is `/`, the workers are `/w/<id>/`): wait on `registration.active` instead.
- Frame vs worker: the workers and subscriptions live in the shell origin; the framed server UI never touches them. The shell page must run `pushManager.subscribe` as the first call of the tap handler (Safari lesson from T-19): here key and registration are prepared before the tap.
- **Unverified**: notification click routing (code focuses a window inside the scope, else navigates one; tested on an Android phone in T-19), badge on an installed app, "permission asked once per origin" (a Playwright grant hides the prompt).

## B1. Sign-in in the frame (token handoff, no cookies)

`scripts/b1.mjs`. Shell frames `https://a.localhost:3221/?embed=1`; the UI's sign-in page posts `hello`; the shell answers with its origin; the frame accepts the shell origin only if
`GET /api/shell` (public) lists it in `allowedOrigins`, and then posts `signed-in {token}` **only to that origin**; the shell accepts a message only when `e.source` is the frame window and `e.origin` equals that server's origin.
Result, Chromium with third-party cookies blocked and WebKit: sign-in works inside the frame, the token reaches the shell (stored in the shell's registry), the framed UI calls `/api/*` with `Authorization: Bearer`, the cookie jar for the server is **empty**, a request without the header is 401. The same also works under the legacy "Block third-party cookies" setting, where the frame's `localStorage` throws `SecurityError` (token held in memory, see B6).
Not tested: a hostile frame/window posting to the shell or the frame from another origin (rejected by construction, the code compares `e.origin`; **unverified by test**).

## B2. Google-style provider in a popup

`scripts/b2.mjs`, fake OIDC `oidc.mjs` (`X-Frame-Options: DENY` + `frame-ancestors 'none'`: verified blank/`chrome-error` when framed, in both browsers).
The sign-in page's button does `window.open("/api/shell/oauth/start")` (needs `allow-popups`). The popup (a top-level window on the server's origin, so its cookies are first-party even in Safari-style policy) redirects to the provider, the user approves, the provider redirects to the server's callback, which checks `state`, exchanges the code, finds the user and creates a session, then the callback page does `window.opener.postMessage({token}, location.origin)` and closes itself. `window.opener` **is kept** (the popup was opened by the framed page; same origin as the callback, so the message is not cross-site). The frame stores the token and tells the shell. Works in Chromium and WebKit, also **without** `allow-popups-to-escape-sandbox` (the popup inherited the sandbox, which here still had `allow-scripts allow-same-origin`); keep that token for real providers that need their own storage/top navigation.
Server hack (spike): `shell-spike.ts` (`/api/shell/oauth/*`); in the product this is better-auth's own OAuth callback with a "return to opener" page.

## B3 and B7: downloads, pickers, clipboard, and the rest (`scripts/lab.mjs`, `attrs.mjs`)

| Check (exact markup) | Chromium | WebKit(GTK) |
|---|---|---|
| download via `<a download>` and `target=_blank`, signed link | yes | yes |
| file picker (`<input type=file>`: chooser, `change`, file read) | yes | yes |
| clipboard write (copy buttons) | yes | yes |
| clipboard read | yes | `NotAllowedError` (needs user permission; **unverified in Safari**) |
| fullscreen | yes | yes |
| `window.open` popup | yes, keeps `opener` | yes, keeps `opener` |
| frame navigates top (`top.location=`, `open(_,"_top")`) | **blocked** (`SecurityError`, `null`) | **blocked** |
| server service worker registered inside the frame | works (scope `/` of the server, own storage) | works |
| localStorage / sessionStorage / IndexedDB / CacheStorage in frame | yes (partitioned) | yes |
| `Notification.requestPermission()` from the frame | `denied` immediately, `Notification.permission` is `denied` in the frame (default in the shell) | `denied` |
| signed `/api/ws` | opens | opens |

Which attributes are actually needed (Chromium, drop one at a time): `allow-scripts` and `allow-same-origin` (the page does not load / no storage), `allow-popups` (popup blocked), `allow-downloads` (download fails), `allow=clipboard-write` (`NotAllowedError`), `allow=fullscreen` (`Disallowed by permissions policy`). Not needed for anything I tested: `allow-forms` (sign-in is a JS fetch; keep for real forms), `allow-modals`, `allow-storage-access-by-user-activation`, `allow-popups-to-escape-sandbox` (see B2). `referrerpolicy="no-referrer"` broke nothing.
Safe: with this markup and no `allow-top-navigation` the frame cannot navigate the shell, verified above.

## B4. Deep links and Back (`scripts/b4.mjs`)

A frame's same-document navigations (`pushState` inside the frame) go into the **joint session history of the whole tab**, the same list the shell's own `pushState` writes to.
- **Shell mirrors with `pushState` (and answers `popstate` with a `navigate` message): broken in both browsers.** Every in-app navigation adds two entries (history length 3, 5, 7), and Back flip-flops: after frame `/sign-up` then `/sign-in?step=2`, Back goes to `/sign-up`, Back again goes back to `/sign-in?step=2`.
- **Shell mirrors with `history.replaceState` only (no popstate handling): works in both.** The frame's own entries provide Back/Forward natively; each route message from the frame updates the shell URL (`/w/<id>/<path>`): Back, Back, Forward ended on the right route each time, shell URL always equal to the frame's. Reload of the shell restores the frame at the mirrored route (the shell frames `https://<server>/<path>?embed=1`); a deep link `/w/a/sign-up` opens at `/sign-up`.
- Caveat for the spec: the third Back leaves the app (to the page before the shell), as a normal browser does; and the shell's `navigate` message is then only needed for shell-originated jumps (opening a notification url, switching workspaces), not for Back.
- The frame must strip its own `embed`/`auth` params from the reported route (a bug I hit).

## B5. WebSockets with signed links (`scripts/b5.mjs`, `b6.mjs`)

Real app, real browser frame (Chromium): the Inbox opens `wss://<server>/api/ws?uid=…&exp=…&sig=…` (minted by `POST /api/links` with the bearer, a fresh link per connect) and receives frames; the app reconnects mint a new link.
Server side, via a Node client sending the frame's `Origin` (the frame's own server origin, so **no allowed-client-origin handling is needed for WebSockets**: the origin check passes as same-origin):
signed `/api/ws` open; unsigned 401; a signed link with another Origin (`evil`) 401; the same link 61 s later 401; the viewport socket `/api/agents/<ref>/viewport?maxFps=15`: signed link reaches the route (404 for the made-up agent), the same link with `maxFps` changed 401 (query is signed), unsigned 401.
**Unverified:** a real browser-view stream (needs an agent, which needs a paid credential check).

## B6. Storage and the token (`scripts/b6.mjs`, `b1.mjs`)

| | Chromium default / 3PCD | Chromium, legacy "block third-party cookies" | WebKit(GTK) |
|---|---|---|---|
| localStorage/IDB/CacheStorage in the frame | yes, partitioned by shell site | **localStorage and sessionStorage throw `SecurityError`** (IDB/Cache objects exist, **untested**) | yes |
| token in frame storage survives shell reload | yes | no storage: memory only | yes |
| survives a browser restart (same profile) | yes | no | **no**: the frame's storage was empty after restart while the shell's own `localStorage` kept its data |
| Storage Access API needed | no | would be, for storage; the design avoids it | no (`hasStorageAccess()` false, storage still works) |

Consequences for the design:
1. **The shell's registry is the source of truth; the frame's storage is an optimisation.** Boot sequence: frame posts `hello`, shell replies with the token, frame uses it from memory. I proved the recovery: wipe the frame's storage (or restart in WebKit), the frame boots signed out for a moment (a 401 and the sign-in route), receives the token and re-checks its session (needs `removeQueries(["session"])` then navigate; `invalidateQueries` is not enough because nothing observes it). Cleaner: hold the UI's first `/api/me` until the handshake answers (with a short timeout), or hand the token in the frame URL fragment (`#t=…`, never sent to the server; the page reads and strips it).
2. App code must tolerate throwing storage (the app already guards its theme/prefs; sign-in worked with throwing `localStorage`).
3. Safari's 7-day script-written-storage purge applies to the frame's storage too (**unverified**, not in WebGTK); the shell registry has the same exposure and should be treated the same as any PWA data.

## CHIPS (partitioned cookie) instead of signed links (`scripts/chips.mjs`)

How: better-auth takes `advanced: { useSecureCookies: true, defaultCookieAttributes: { sameSite: "none", secure: true, partitioned: true } }`; the session cookie then goes out as
`__Secure-better-auth.session_token=…; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=None; Partitioned` (checked on the wire). The framed client must let the browser store it (no `credentials: "omit"`; my first run failed on exactly that).

Chromium (cookie-only mode, no bearer, no signed links):
1. cookie set by the sign-in inside the frame: yes; the jar shows `partitionKey: https://shell.localhost`.
2. `<img>` yes; `fetch` yes; `/api/ws` (and the real app's socket) yes; **download no**: the download request left with no cookie (server trace: `cookie: no`, `sec-fetch-dest: empty`, same in plain Chromium and 3PCD): so downloads and "open in new tab" need a signed link regardless.
3. survives a reload of the shell: yes.
4. (WebKit) **dropped**: sign-in returns 200 with the `Partitioned` cookie and the next `/api/me` is 401; `document.cookie=…Partitioned` from the frame writes nothing (`hasStorageAccess` false). Safari has no CHIPS as far as I know (**unverified here**); Storage Access API would be needed per frame per user gesture, cannot be assumed on iOS in a PWA.
5. isolation: not sent when the same server is opened top-level (401), not sent when framed by another allowed site (`/api/me` 401, `/api/ws` refused), and a site not in `frame-ancestors` cannot frame it at all (CSP refusal, both browsers).

**Recommendation: do not build the CHIPS path.** It halves the signed-link sites on Chromium only, it still needs signed links for downloads and new tabs, and it does nothing for Safari/iOS which is the case that forces the token in the first place. One mechanism (bearer + signed links) works identically everywhere. Cost of CHIPS if wanted later: a cookie attribute change and a client switch, i.e. cheap to add, so it is not a door closed.

## Other things that break or need care in a frame

- **Autofocus** in the sign-in form is blocked in the cross-origin frame (`Permissions policy violation: focus-without-user-activation`): the user must click the field once.
- **Server service worker and PWA strip in embedded mode**: the app registers `/sw.js` in the frame (works, but it is then a second worker with the same push handlers and offline page, scope `/` of the server origin, partitioned). Embedded mode should not register it, and should hide the install strip and the per-device notifications switch (a frame can't ask for permission: shown above).
- **Frame-ancestors** on the server must cover every response (HTML and the API's errors); I set `frame-ancestors 'self' <allowed origins>` on any response that has no CSP of its own. The avatar route sets its own CSP, which replaces it: any route with its own CSP needs the directive added.
- The shell's own CSP can pin `frame-src` to the workspace origins; I used a wildcard for the test. A strict `frame-src` means "Add server" needs the shell to learn the origin first (the CSP is per page load): a design point for the shell (use `frame-src https:` plus the server's own `frame-ancestors` as the real gate).
- A WebKitGTK Playwright build hangs (the page stops answering) once the Inbox renders, **also top-level** with no frame: not a frame problem, an artefact of this build/host; so the Inbox in a WebKit frame is **unverified**, onboarding/sign-in/lab pages in the frame are verified.

## Memory per live frame (`scripts/mem.mjs`, Chromium, PSS summed over every browser process)

Empty browser + the shell tab: 351 MB, 7 processes. Adding signed-in workspaces (distinct origins, each its own renderer, each showing the Inbox with its WebSocket open, idle):
1 frame 412 MB; 2: 461; 3: 508; 4: 546; 5: 588. **About 45 MB per extra live frame** (the first one costs 60 because the shell's renderer, plus the network/storage services, grow). Those are fresh, empty workspaces: a workspace with a long session list, files and images will take more (**not measured**). Android Chrome is tighter (per-process overhead, a cap on renderers): **unmeasured**; I would start the cap at 5 on desktop and 2 to 3 on phones and let the first device test move it. Only the active frame needs to be live; a parked frame can be dropped (`src` unset) at the cost of a reload (token handoff makes that cheap).

## Required iframe attributes and server headers (what the spec needs)

- Frame: `sandbox="allow-scripts allow-same-origin allow-popups allow-downloads"` is the tested minimum for everything I used; add `allow-popups-to-escape-sandbox` (providers' own pages) and `allow-forms` for safety; the tech lead's full list works. **No `allow-top-navigation`**. `allow="clipboard-write; clipboard-read; fullscreen"` (read only if the UI reads), `referrerpolicy="no-referrer"` fine.
- Server: `Content-Security-Policy: frame-ancestors 'self' <allowed client origins>` on every response; `GET /api/shell` public, listing the allowed origins (the frame needs them to know which parent to trust); CORS from the shell origin on `/api/*` for the shell's own calls (push key, subscription, unread: `Authorization` header, `set-auth-token` exposed, no credentials mode; T-19's hook works unchanged); signed links (`POST /api/links`, 60 s, HMAC over user, expiry, path and the rest of the query) in the places T-19 listed, including both sockets and downloads.
- The server's own pages in the frame get the shell's origin through `frame-ancestors`, not through `Origin` (same-origin requests send none).

## Risks and open items

1. Real Safari/iPhone storage and cookie behaviour (7-day purge, whether the frame's `localStorage` persists, popup `opener` from an installed PWA): only a device can say.
2. WebKitGTK is not Safari: the frame/popup/sandbox/`frame-ancestors` results are good evidence; storage lifetime and cookies are not.
3. The first-paint race (frame boots signed-out before the token arrives) must be designed out, not patched.
4. `pushState` mirroring breaks Back: the spec must say `replaceState`.
5. Android untested beyond engine parity; memory budget on phones unknown.
6. A hostile or buggy workspace frame can post any message: the shell must treat every field as untrusted (origin and source checks, validate the payload shape). The frame holds only its own server's token.

## What Or should check on devices later (short steps)

I did not touch real hardware. Suggested checks with the spike branch's test shell on a public HTTPS name, or the real build later:
1. iPhone (Home Screen app): open a workspace, sign in with email+password inside the frame; close the app completely, reopen after a minute: still signed in? (token handoff); repeat the next day.
2. iPhone: "Continue with Google" style popup: does the popup open, return, and close, and is the framed UI signed in afterwards?
3. iPhone and Safari desktop: download a file from inside the frame; paste (long-press) and copy inside the frame; pick a photo for upload.
4. Back gesture inside a workspace after opening two screens: goes to the previous screen, not out of the app.
5. Android Chrome: install the shell, turn on "Block third-party cookies" in Chrome settings and sign in inside the frame (frame storage throws; the shell must hand the token).
6. Push: two workspaces enabled, one tap on each notification opens the right workspace (T-19 already did this on Android).

## Repro / what is in the branch

- `spikes/workspaces-frame/`: `start-server.sh`, `restart.sh [chips]`, `tls-pipe.mjs`, `oidc.mjs`, `shell-server.mjs`, `shell/` (test shell, workers), `scripts/*.mjs` (b1 b2 b4 b5 b6 lab attrs chips push-a mem notif refuse), `run.sh` (Xvfb + the WebKit library workaround).
- Server hacks (`apps/server`): `routes/shell-spike.ts` (public `/api/shell`, fake-OIDC start/callback, lab file and image routes), `http/cors.ts` (T-19's CORS + `frame-ancestors` on every response + a trace hook), `auth/options.ts` (env-switched CHIPS attributes), `auth/scope.ts` (public routes), `index.ts` (web root from env). T-19's `signed-link`, `routes/signed-links.ts`, `config.ts` client origins kept.
- Web hacks (`apps/web`): `lib/embed.ts` (embedded mode, token store, postMessage, popup sign-in, signed paths), `lib/auth-client.ts` (bearer in embedded mode), `lib/ws.ts` and `use-viewport-socket.ts` (signed WebSocket links), `router.tsx` (route reporting, shell navigate, token re-check), `routes/sign-in.tsx` (popup button), `public/embed-lab.html`.
- Not binaries: no screenshots committed. Throwaway keys only.
