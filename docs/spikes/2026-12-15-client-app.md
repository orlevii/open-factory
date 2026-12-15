# Spike T-19: one client PWA for many Brownie servers

Branch `spike/client-app` (throwaway, no PR). Base `origin/main` 1dd71882. Everything below was run against local throwaway
instances (two servers, two Postgres 18, one static "client origin" on another port). Claims marked **unverified** were not run.
Scripts: `spikes/client-app/scripts/`; prototype client shell + push test page + sender: `spikes/client-app/`.

## Summary

| # | Question | Answer |
|---|---|---|
| 1 | Several service workers, different scopes, different VAPID keys, one origin, one installed app | **Desktop Chromium: YES (proven, real push service).** Android / iPhone: **pending device test** (HTTPS needed; steps written). Click routing, badge, "permission once": unverified on desktop |
| 2 | Cross-origin sign-in + API with bearer | **YES**, with two server changes (allowed client origins + CORS) and one new mechanism for WebSockets |
| 3 | Cookie-reliant URLs | 11 sites listed below; fix = short-lived signed links (prototyped, works in a browser) |
| 4 | Load the release bundle matching each server's version under that workspace's scope | **YES** (proven: server reporting 0.0.1 loaded `/builds/0.0.1/`, server reporting 9.9.9 fell back to `/builds/main/`, both at once, full app rendered, WebSocket connected) |
| 5 | Size and risks | see end |

## Q1 Push per scope

Test page: `spikes/client-app/public/w/{a,b}/` (one scope each, own `sw.js`, scope `/w/<id>/`), shared worker code `sw-common.js`,
sender `serve.mjs` (`web-push`, two throwaway VAPID key pairs, `POST /send/<id>`). One manifest with scope `/`.

Desktop result (Chromium for Testing 1255 under Xvfb, persistent profile, real push service, script `scripts/push3.mjs`):
- Two registrations (`/w/a/`, `/w/b/`) in one origin; two subscriptions with different `applicationServerKey` (first bytes differ).
- Three sends (A, B, A) all delivered to the right worker: A got 2 notifications, B got 1. Both workers share IndexedDB (per origin), so a
  summed unread count across scopes is trivial: `{a:2, b:1}`; each worker calls `navigator.setAppBadge(sum)` (the API exists in workers; the
  visible badge needs an installed app: unverified).
- Headless Chromium contexts are incognito-like: Chrome refuses the Push API there ("permission denied"). A **persistent context, headed
  (Xvfb)** works and reaches a real push service (endpoint host looked like a Google push host).
- Negative test: a push for scope A signed with scope B's VAPID key was **accepted (201)** by that push service. So VAPID binding is not a
  security boundary here; the boundary is that each server only ever receives its own subscription (endpoint + keys).
- Unverified on desktop: notification click opening the right scope (cannot click a notification headless); app badge; "granted once for the
  origin" (permission is per origin by spec, so scope B should not prompt again; the device test checks it).

Android Chrome (done, see end-to-end below) and iPhone: steps for Or (2 minutes each) are in the report to the CTO and in `spikes/client-app/DEVICE-TEST.md`. Requires an HTTPS URL
forwarding to the test origin. Results: **pending**.

What the real app needs for push (from reading `apps/web/public/sw.js`, `push-state.ts`):
- Workers move from one `/sw.js` at `/` to one per workspace at `/w/<id>/sw.js`, owned by the shell (not by release builds).
- Push payload `url` is a server path (`/inbox`); the worker must prefix `/w/<id>`. `fetch("/api/push/dismissable")` (sw.js:40) and
  `/api/inbox/:id/read` (sw.js:180) use `credentials: "same-origin"`: the worker needs the server base URL and token, kept in IndexedDB.
- `push-state.ts:162` fetches `/api/push/key` per server: already per server, no change besides base URL. Subscriptions are tied to the login
  session (`routes/push.ts:50`), bearer sessions work the same.
- `focusOrOpen` (sw.js:186) matches any window of the origin; must prefer a window inside this scope.

### iPhone fallback if only one subscription per app works (sizing)
One subscription for the client origin (one SW at `/`, one VAPID key owned by the client host) plus a content-blind relay:
- Client creates the subscription, keeps `p256dh`/`auth` and gives each server a **relay address** `https://<relay>/p/<opaque-token>` plus the keys.
- Server encrypts the payload itself (RFC 8291, `web-push` `generateRequestDetails`) and POSTs the ciphertext to the relay.
- Relay stores only: token -> {push endpoint, expiry}. It adds the VAPID header (it owns the key; push services bind subscription to key),
  copies `TTL/Urgency/Topic/Content-Encoding`, forwards the body untouched, returns 404/410 to the server (so it drops the subscription), rate-limits.
  It never sees keys or plaintext; it sees metadata (which token, when, size).
- Payload carries the workspace id so the single worker routes the click to `/w/<id>/...`. Size: relay ~300 lines + hosting (small stateless
  service + tiny KV), server "relay mode" sender ~100 lines, client ~100 lines. About 4 to 6 days with tests.

### End-to-end on a phone (Android, installed PWA; reported by the CTO from Or's test)
Two real throwaway servers behind HTTPS, client shell at `/s/<id>/` (`servers.html` to add a server by URL + sign in, `shell-sw.js` per scope,
`shell.js` notification bar): both servers added and signed in, each workspace subscribed with its own server's VAPID key, the server itself pushed
(`POST /api/push/test`), notification shown by the installed app (title "Brownie · <workspace id>", body "Test notification", app = the installed client, origin = the client origin; Samsung phone), no second permission prompt for the second workspace, tap opened the right workspace. Badge not observed.
Apple devices (reported by the CTO from Or's tests):
- iOS Simulator, Home Screen app, notifications allowed in iOS Settings: `pushManager.subscribe` fails with `NotAllowedError` in BOTH workspaces (also after
  moving `subscribe` to be the first call in the tap handler). The Simulator cannot do web push, so this says nothing about a real iPhone.
- Desktop Safari on macOS (normal window): BOTH workspaces subscribed and both servers' pushes arrived. A private window refuses push, as expected.
- Real iPhone (two subscriptions in one Home Screen app): **unverified**, needs a real device; this stays the only open unknown (relay fallback sized above).
Hosting lesson: the CDN in front of the client origin cached a `.js` URL's fallback `text/html` response for 4 h, so the worker failed to register
("unsupported MIME type"). The client host must send `Cache-Control: no-store` for workers/shell and use versioned URLs (done in `serve.mjs`).

## Q2 Cross-origin sign-in and API

Real Chromium at origin `:3220` against server `:3218` (script `scripts/xo.mjs`):
- Preflight answered; `POST /api/auth/sign-in/email` returns the token in `set-auth-token` (readable only if exposed via
  `Access-Control-Expose-Headers`). No cookie is stored cross-origin.
- `GET /api/me` with `Authorization: Bearer` -> 200; without -> 401.
- Sign-up by invite: no invite -> 403 `invite_required`; with invite -> 200 + token. Sign-up state endpoint works.
- Untrusted origin -> 403 `INVALID_ORIGIN` (better-auth trustedOrigins).
- XHR upload with `x-upload-name` + octet-stream: preflight passes, request reaches the route (got 404 for a non-existent agent). A full upload
  is **unverified** (needs an agent, which needs a credential, whose creation does a paid verification call; skipped).
- **WebSocket**: browsers cannot set `Authorization` on a WebSocket. `?access_token=` is **not** accepted (tested, fails). `/api/ws`
  (`ws/upgrade-auth.ts`) only accepts bearer when there is no Origin, i.e. non-browser clients. Fix prototyped: a signed link (below), `/api/ws` opens.

Server changes (prototype in branch):
1. `BROWNIE_CLIENT_ORIGINS` (comma list) in `config.ts`, added to `trustedOrigins()` (`auth/origins.ts`), which already feeds better-auth and the WS Origin check.
2. A CORS hook (`http/cors.ts`) registered before `authScope`: allow-origin for trusted client origins, preflight 204, expose `set-auth-token`. No credentials mode.
   Note better-auth's own response overwrites `access-control-expose-headers` on auth routes (it sets `set-auth-token` itself), which is fine.
3. Signed links (`auth/signed-link.ts`, `POST /api/links`, fallback in `getUser`): HMAC over user id, expiry, path and the other query params, HKDF
   subkey `signed-link`; GET/HEAD and WebSocket upgrades only; disabled users refused; 60 s default, max 300 s.
4. Invite links are built from `PUBLIC_URL` (`users/invites.ts:39`): needs a client-app form (`<client>/add?server=<url>&invite=<token>`).
5. Cookie assumptions left: session renewal sets a cookie on `reply` (`auth/require-user.ts:54`): harmless for bearer (the row is extended server side;
   long-run renewal **unverified**). Push `dismissable`/sign-out already work with bearer.
`apiFetch` must use `credentials: "omit"` when hosted, else the browser demands `Allow-Credentials` and the preflight fails (found by running it).

## Q3 Everything that relies on the cookie

On `origin/main` 1dd71882. "Needs link" = a browser loads the URL itself, so no header is possible.
| Place | file:line | Fix |
|---|---|---|
| Agent avatar `<img>` | `components/agent-avatar.tsx:238,276` | signed link (hook `useSignedUrl`) |
| Attachment chip image, open, download | `features/session/attachment-list.tsx:13,56,67,107` | signed link |
| Workspace file raw (image view, downloads, md images) | `features/files/workspace-root.ts:23`; used by `image-file.tsx:22`, `open-file.tsx:26`, `download-card.tsx:24`, `file-strip.tsx:60`, `read-only-text-file.tsx:43`, `editable-text-file.tsx:100`, `markdown-file.tsx:27` | signed link via `rawUrl` becoming async or a cached batch |
| Skill raw (library) | `features/skills/skill-root.ts:26` | signed link |
| Live event WebSocket | `lib/ws.ts:31` | signed link per connect attempt (prototyped: `url` may be an async function; the link expires in 60 s, reconnects mint a new one) |
| Built-in browser view WebSocket | `features/viewport/use-viewport-socket.ts:54,355` | same; the query (`maxFps`) is part of the signature |
| Upload XHR | `features/session/uploads.ts:183-184` | header `Authorization` + `withCredentials=false` (XHR can set headers) |
| Service worker fetches | `public/sw.js:40,180` | token + base URL from IndexedDB |
| better-auth client | `lib/auth-client.ts:3` | shell does sign-in with plain `fetch`; release builds get a token |
| Share-link copies use `location.origin` | `tasks/comment-block.tsx:20`, `session/row-menu.tsx:88`, `chat/chat-row-menu.tsx:27` | client origin + `/w/<id>` base |
| Profile avatar (`/api/profiles/:name/avatar.svg`) | served route `routes/profiles.ts:88` (`<img>` use) | signed link |
Server routes that serve to browser tags: `routes/agents.ts:240`, `routes/profiles.ts:88`, `routes/files.ts:99`, `routes/library.ts:96`, `routes/uploads.ts:107`,
`viewports/route.ts:91`, `ws/route.ts` (`/api/ws`). All pass through one place (`getUser`), so one server fallback covers them.
Verified in a browser: plain `<img>` without a link fails; with the signed link loads; tampered path/extension/other path fails; the `/api/ws` link opens.
Caveats: links appear in server request logs and Referer (60 s life; log redaction should cover `sig`); an image list needs a batch mint
(`POST /api/links` takes one url now); `Cache-Control: immutable` on avatars breaks across changing signatures (use a stable `v` + `Vary`-free cache key or fetch to blob).
Alternative to links for images: `fetch` with the header and `URL.createObjectURL` (no server change, but loses native lazy/progressive loading and
streams big downloads into memory; fine for avatars and chips).

## Q4 Versioned client builds

Prototype (`spikes/client-app/public/shell.js`, `serve.mjs`): the client origin serves `/s/<id>/**` as a shell page. The shell reads that workspace's record
(server URL + token, in localStorage in the prototype), calls the public `GET /api/status` for `version`, reads `/builds/index.json`
(`{releases:[...], main:true}`), picks `/builds/<version>/` if present else `/builds/main/`, sets `window.__BROWNIE__ = {apiBase, basePath: "/s/<id>", token}`,
then injects that build's `index.html` head tags and module script. Evidence (`scripts/q4.mjs`): server A (version 0.0.1) -> build 0.0.1; server B
(9.9.9) -> build main; both open in separate tabs; each calls its own server with bearer, no cookies; the inbox renders and the WebSocket connects.
What `apps/web` needed (all in the branch, ~60 lines):
- `lib/runtime-config.ts`: `apiBase`, `basePath`, `token` from `window.__BROWNIE__`, with same-origin defaults; `apiConfig` in `@brownie/shared` `apiFetch` (base URL, token, credentials mode). Every request already goes through `apiFetch`.
- `router.tsx`: `basepath: runtimeConfig.basePath` (TanStack Router).
- `vite.config.ts`: `base` from `BROWNIE_WEB_BASE` (e.g. `/builds/0.0.1/`); chunks and CSS resolve from it.
- `lib/ws.ts`: URL may be async (signed link).
- `main.tsx`: do not register `/sw.js` when hosted.
Not done: every `<img>`/download site (Q3), the `location.origin` copies, manifest/icons for the shell, a real add-server/sign-in/sign-up UI in the shell
(prototype `add.html` signs in only), SW per scope wired into `push-state.ts` (`serviceWorkerReady()` returns the scope's registration, which should work).
Design notes: sign-in and sign-up live in the shell (the server version is known from the public status endpoint before sign-in), so release builds never
handle auth in hosted mode. The shell and workers are versioned independently of release builds, so push payload and `/api/status` need a small stable contract.
Release builds are immutable (`assets/` hashed, long cache); only `index.html`, the shell and workers are `no-cache`.

## Q5 Rough size and risks (engineer-days, with tests)
- Server: 3 to 4. Config/CORS/origins 0.5, signed links + WS + tests 1.5, invite link base 0.5, log redaction, docs 0.5, hardening/rate limits 0.5.
- Client shell (add server, sign in/up/invite, token store, switcher, manifest, build picker, error states): 6 to 8.
- `apps/web` changes (11 URL sites, share links, SW auth, tests): 4 to 5.
- Push per scope (worker per scope, badge sum, click routing, device matrix): 3 to 4; plus relay fallback 4 to 6 only if iPhone needs it.
- Versioned hosting (publish each release with its base, index.json, retention, nightly `main`, cache headers, CI job): 3 to 4.
Risks:
1. One origin holds every workspace's token: an XSS in the client leaks all of them (storage is shared across scopes). Needs strict CSP, no `unsafe-inline` in the shell, and tokens in IndexedDB scoped by workspace id.
2. HTTPS client cannot call `http://` servers (mixed content), except localhost: servers must have TLS. Private-network servers (LAN/tailnet) may trigger Chrome's Local Network Access prompt for a public site: **unverified**.
3. Push: iOS may allow one subscription per app (pending device test); the push service does not enforce VAPID binding (observed), so subscription secrecy is the boundary.
4. Version skew: a server older than the oldest built release or a dev server: fallback to `main` may mismatch. Need a published compatibility policy.
5. Signed links leak into logs/Referer (short life mitigates); caching of signed image URLs.
6. Better-auth session renewal over many days with bearer: unverified.
7. Test coverage: only the signed-link unit test was added; no route-level tests for CORS/links yet.
