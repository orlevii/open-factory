# Built-in browser: a factory-managed Chromium per agent

Task T-8. It follows Viewports (T-2, `2026-12-03-viewport.md`). Instead of each agent bringing its own browser and registering a stream port, the factory runs one Chromium per agent, in its own container, and owns its lifecycle. The agent drives it with stock agent-browser through a factory relay. People watch and take over through the factory's own CDP view. Takeover cuts the agent's connection.

**Who decided what:**
- Or made the 14 decisions in T-8 (D-T1 … D-T14); they are fixed.
- of-cpo ruled on the product questions (P1–P11).
- The CTO steered the stack and networking (C1–C4).
- The owner-proxy settled the technical design (T1–T23).
- The probes that back the claims below were run on 2026-12-04 (F1–F11).
- The full log (question, alternatives, answer, certainty) is in the decision issue. Decisions rated 3 or lower are listed in §17.

Five stacked PRs (§15). No backward compatibility (pre-release): no shims, and each schema change ships as its generated migration.

## 1. Why

In Viewports the agent owns the browser. That causes four problems:
- The factory can't see the real URL, only what the agent's daemon reports.
- It can't guarantee the browser is up when a person arrives.
- It can't cut the agent off while a person types.
- Agents that launched their own headless Chrome got blocked (X refused agent-browser's own launch).

Or's bar: agents are like real employees, so their browser must not be easily detected.

The spikes settled the engine:
- Debian `chromium`, headful under Xvfb, launched by the factory with no automation flags;
- stock agent-browser attaches over CDP;
- the factory claims the "Google Chrome" brand list;
- X loads (T-7).

**Success** (T-8 "done means"):
- The X Manager moves to the built-in browser.
- It asks for a handoff. Or takes over from his phone and logs in to X live (password, 2FA).
- The agent then uploads a profile image from its workspace.
- The paste checks pass on a Mac, an iPhone and an Android phone.

### Goals
- **A Browser setting** per agent, also settable in profiles. It's off by default and changed by humans only. With it on:
  - the agent gets `AGENT_BROWSER_CDP` and `AGENT_BROWSER_CDP_HEADERS`;
  - its first connection starts the browser.
- **One browser container per agent**, for local and Docker agents alike, from a separate `browser` image published next to `base`.
- **A lifecycle that follows the agent:**
  - lazy start;
  - graceful close (logins kept) when the agent hibernates;
  - up during a takeover or while a handoff request is open;
  - removed on terminate or archive;
  - the profile in a host folder deleted with the workspace;
  - the last tabs reopened on wake.
- **A factory CDP relay** with the agent's per-process token. Takeover cuts it.
- **"Google Chrome" everywhere:** the UA-CH brand list with the real version, on every target and on every request, always on.
- **A factory view:**
  - a screencast only while watched;
  - a tab strip and a real address bar;
  - popups and new tabs followed;
  - input through CDP;
  - a paste sink for ⌘V and a Paste button on phones;
  - the phone keyboard opening on a tapped text field.
- **An optional browser proxy** per agent: an `http://` or `socks5://` proxy, with or without a password (a factory secret); HTTPS sites work through either (CPO clarification 13).
- **Agent files in the browser:** the workspace read-only at the agent's path, and a writable `downloads/`.
- **Handoff changes:** one open request per agent (a new one updates the same Inbox item with no second push), and a 24 h expiry with a notice to the agent.
- **Removed:** `register_viewport`, the agent-browser stream relay, the Docker exec bridge, Camoufox support and `base:browser`.

### Non-goals (later; T-8's out-of-scope list)
- A secure login fill, where the model never sees the password.
- Stronger isolation (gVisor, Firecracker).
- Web Bot Auth.
- A GPU.
- Routing traffic through the user's computer.
- Per-site proxy rules.
- Other screen sizes.
- A relay-side fix for agent-browser's `Runtime.enable` trace.
- A new-tab "+" for the driver (P4).
- A cap on awake browsers (D-T10).

### Anti-goals
- **Never ship a browser we may not redistribute:** no Google Chrome, no Chrome for Testing (Patchright's bundled build).
- **Never add an automation tell from the factory's side.** The factory's CDP connection never calls `Runtime.enable` or `Console.*`, never passes automation flags or `--no-sandbox`, and never leaves the header and JavaScript brand lists disagreeing.
- **Never put the proxy password in Chromium's flags, the process list, an event, a log line or the agent's environment.** Like every factory secret, an agent allowed to edit its own secrets mapping could map it itself; that is the existing secrets model, stated in the docs and raised as its own issue (T21).
- **Never store or log what the driver types or pastes** (as in Viewports).
- **Never let an agent reach another agent's browser.**
- **Never let the agent see the profile folder** (it is mounted only into the browser container).

## 2. The flow

```
human:  Agent settings → Browser: on        → config restart applies; agent env gains AGENT_BROWSER_CDP(+_HEADERS)
agent:  agent-browser open https://x.com     → relay /browser (token ok) → BrowserManager.ensureAwake
                                               → container created/started (1.3 s cold, 0.7 s warm) → upgrade completes
                                               → controller attached: UA-CH on every target, Fetch document rewrite
anyone: Agent page → Browser view            → live frames of the foreground tab, tab strip, address bar (read-only)
agent:  request_handoff(to: Or, "Log in to X") → Inbox item + push to Or (or the same item updated if one is open)
Or:     Take over                            → relay cut (agent sockets closed, new upgrades 423 Locked); agent paused as in Viewports
Or:     switches tab, types in the address bar, pastes the password (⌘V / Paste), 2FA
Or:     Hand back ("logged in")              → cut lifted; held deliveries flow; agent wakes; agent-browser reconnects on its next command
agent:  hibernates                           → Browser.close (cookies flushed), container stops; tabs come back on the next start
```

## 3. The browser image (`images/browser/`)

A separate image with its own Dockerfile (D-T3). It is **not** built `FROM` `base`.

- **Base:** `debian:bookworm-slim`, the same Debian release as the `chromium` package.
- **Packages (apt):**
  - `chromium` (Debian's build, BSD-3 and friends; 156.0.8078.114 on 2026-12-04, 2–3 majors behind Chrome stable; no Widevine);
  - `xvfb`, `xauth`;
  - fonts: `fonts-liberation`, `fonts-noto-core`, `fonts-noto-cjk`, `fonts-noto-color-emoji`, `fonts-dejavu`, `fonts-freefont-ttf`;
  - `nginx-light` (the CDP forwarder, §6.3);
  - `tinyproxy` (the proxy helper, §10);
  - `ca-certificates`, `tini`.
- **Not in it:** node, agent-browser, Playwright, any automation tooling.
- **User:** no user is created in the image. The factory runs the container as the host factory user's uid:gid with every capability dropped (§4.4, T23), with `HOME=/tmp/home`. No passwd entry is needed. PR 1's smoke test runs it as an arbitrary uid with no passwd entry (and as uid 501, Mac-style), and the result is written here.
  - **Verified (T23, PR 1, linux/arm64 Docker 29, Debian chromium 156.0.8078.114):** Chromium starts and loads a page as uid 4242 (no passwd entry) and as 501:20, all caps dropped, sandbox on, with `HOME=/tmp/home` and `--user-data-dir=/profile`. No fallback (passwd entry) was needed.
- **Launcher** (`images/browser/launch.sh`, the entrypoint after `tini`):
  1. Clear stale locks: `$PROFILE/Singleton*`, `/tmp/.X99-lock`, `/tmp/.X11-unix/X99`. The container's `/tmp` survives a stop and start.
  2. Start `Xvfb :99 -screen 0 1280x800x24 -nolisten tcp` and wait for its socket, never by grepping a log.
  3. Render `/tmp/nginx.conf` from the template with the forwarder token read from `/run/browser/token` (a file mount, §4.4), and start nginx on `0.0.0.0:9410`.
  4. If `/run/browser/proxy.conf` exists, start tinyproxy on `127.0.0.1:8118` with it.
  5. `exec chromium` with:
     - `--user-data-dir=/profile`;
     - `--remote-debugging-port=9222` (loopback only);
     - `--no-first-run --no-default-browser-check`;
     - `--window-position=0,0 --window-size=1280,800 --start-maximized`;
     - `--restore-last-session` (§5.5);
     - `--lang=<factory locale, en-US>`;
     - `--webrtc-ip-handling-policy=disable_non_proxied_udp` when a proxy is set;
     - `--proxy-server=http://127.0.0.1:8118` when a proxy is set;
     - and nothing else. No launch URL: `--restore-last-session` opens the saved tabs, and a fresh profile opens one new tab.
  6. Chromium is the main process. When it exits (a graceful `Browser.close`) the container exits with 0.
- **Environment from the factory:** `TZ` (the factory timezone, `FACTORY_TIMEZONE`), plus `LANG`.
- **Sandbox:** Chromium's own sandbox stays on. It needs user namespaces, so the container runs with a committed seccomp profile (§4.4); `--no-sandbox` is never used.
- **Size:** about 1 GB uncompressed (T-6: chromium adds about 500 MB on top of about 400 MB for the base, Xvfb and fonts). The docs state it.
- **Published** next to `base` by the same workflows (`base-image*.yml` become `images.yml` jobs per image, or a sibling workflow): `ghcr.io/orlevii/open-factory/browser:{latest, sha-<short>, X.Y.Z}` on linux/amd64 and linux/arm64. The image version is pinned in the server (`FACTORY_BROWSER_IMAGE`, default the release's tag), like `FACTORY_DEFAULT_IMAGE`.
- **CI smoke test** (`images/browser/test/`):
  - start the image as a non-root uid with the seccomp profile;
  - wait for the forwarder;
  - expect 401 without the token;
  - `GET /json/version` with the token reports the Chromium version;
  - one page loads `about:blank`;
  - a `Browser.close` exits the container with 0.
- **`base` changes:**
  - **in PR 4** (with the other removals, so Docker agents' bring-your-own viewports keep working until then, C1): the `browser` target is deleted with its Playwright pins (`playwright-version`, `playwright-*.sha256`, `playwright-sha256.sh`), and so are the `base:browser` tags in CI;
  - **in PR 1:** agent-browser moves into the base target (about 20 MB, `npm i -g --ignore-scripts agent-browser@$(cat agent-browser-version)`, the same pin file).

## 4. The browser container and its lifecycle (`apps/server/src/browser/`)

### 4.1 `BrowserManager` (T9)

One `BrowserManager` per factory. It owns every rule about browser containers: start, sleep, remove, the cut, the controller and garbage collection. Docker labels are the truth; there is no table. The runtime and the routes only call its hooks:

```ts
interface BrowserManager {
  /** Relay or Take over: make the agent's browser awake and its controller attached. Coalesces concurrent calls. */
  ensureAwake(agentId: string, why: "agent" | "takeover"): Promise<BrowserEndpoint>;
  /** Graceful close (§4.3); no-op when sleeping. Refused (returns false) while held up (§4.2). */
  sleep(agentId: string, why: SleepReason): Promise<boolean>;
  /** Terminate/archive or the setting turned off: graceful close, then remove the container. The profile stays. */
  remove(agentId: string, why: RemoveReason): Promise<void>;
  /** Takeover begin/end (§6.4). */
  cut(agentId: string): void;
  restore(agentId: string): void;
  state(agentId: string): BrowserState; // "off" | "unsupported" | "sleeping" | "starting" | "awake" | "unreachable"
  /** The live view's handle on the controller (§7). */
  controller(agentId: string): BrowserController | undefined;
}
```

- **Container name:** `open-factory-browser-<ref>`.
- **Labels:** the code's existing `io.open-factory.*` prefix (`containers.ts`): `io.open-factory.browser-of=<agentId>`, `io.open-factory.spec-hash=<hash>`, `io.open-factory.image-id=<id>`.
- **Before any exec, start or connect:** a container whose `browser-of` label isn't the agent's id (or is missing) is never used, as in Viewports §4.4. The start then fails as `unreachable`.
- **State** is derived:
  - `off`: the Browser setting is off;
  - `unsupported`: the setup can't run it (§4.5);
  - `sleeping`: no container, or a stopped one;
  - `starting`: a start in flight;
  - `awake`: running, with the controller attached;
  - `unreachable`: the start or attach failed (with a reason logged, never shown raw), or the controller dropped while the container kept running.
- **A dropped controller connection** closes the agent's relay sockets, then checks the container (`docker.wait`, 2 s): if it has exited (Chromium quit: the agent closed its last tab, or a crash), the state is `sleeping`, as §4.1 derives for a stopped container; if it's still running, `unreachable`. It reconnects only on the next agent connection or Take over (`ensureAwake`), never in a background retry loop (T15).
- **It is published** on the agent's live state as `live.browser: { state } | null` (null when off), so the web reads one field (§8).

### 4.2 Lazy start, staying up, sleep

- **Start triggers:**
  - the agent's first relay connection (`why: "agent"`);
  - a person's Take over (`why: "takeover"`, P11).

  Watching never starts it (P11). `ensureAwake` creates the container when none exists. It recreates one whose spec hash differs, but only while stopped (§4.6). Otherwise it starts the existing one, waits for the forwarder to answer `/json/version` (polling every 50 ms, bounded at 4 s; F4: agent-browser waits about 5 s on the upgrade), then attaches the controller (§5) and resolves. Concurrent callers share one start.
- **Measured** (F5, no image pull): `docker run` → CDP ready 1.33 s; `docker start` → ready 0.66 s. A first start with the image missing pulls it first: the relay answers the agent 504 and starts the pull in the background, so the agent's next try connects (the docs say the first use can take a minute). A Take over waits for the pull instead (§7.3).
- **Staying up:** the browser is held awake while any of these hold:
  - the agent is awake: a process, or a start in flight;
  - a takeover is active (pausing or held), including a takeover of a hibernated agent (P11);
  - a handoff request is open (D-T5).
- **Sleep triggers:** when none of those holds any more, `sleep(agentId, reason)` runs:
  - the agent's process ends (hibernate, warm-window expiry, early hibernate, or a crash). The runtime calls the hook on its `hibernated` transition;
  - a hand-back or cancel ends a takeover of a hibernated agent with no open request (P11: "the browser goes back to sleep if the agent is still hibernating");
  - a request resolves (handed back, replaced, expired, agent ended) while the agent is hibernated and no takeover is on.
- **No idle timer** of its own: the browser's life follows the agent's (D-T5). An awake agent that never touches its browser after starting it keeps it awake until it hibernates.

### 4.3 Graceful close and the cookie flush

Chromium writes cookies to disk lazily, on a delay. A SIGTERM soon after a login loses them, but a graceful close keeps them (spike T-4/T-5). So every sleep and every remove is:

1. `Browser.close` over the controller's connection.
2. Wait up to 5 s for the container to exit by itself (measured 0.41 s; Chromium is the main process).
3. Otherwise `docker stop` (SIGTERM, then SIGKILL after Docker's 10 s), logged as `browser_close_forced` with the agent id.

A container that was already stopped is left alone. `--restore-last-session` (§5.5) relies on this close.

### 4.4 The container spec

```
Image:        the pinned browser image id (resolved and pulled like the agent image)
User:         <host factory uid>:<gid>          (directly, all caps dropped; unlike Docker agents, which start as root and drop to HOST_UID in their entrypoint; T23)
Init:         tini (ENTRYPOINT)
HostConfig:
  NetworkMode:   open-factory-browser            (§6.2)
  PortBindings:  9410/tcp → 127.0.0.1:0          (random host port, read after every start: F7)
  ShmSize:       1 GiB
  CapDrop:       ALL
  SecurityOpt:   no-new-privileges, seccomp=<the committed profile JSON> (T11)
  Mounts:
    <state>/agents/<ref>/browser-profile → /profile                      rw   (T12)
    <workdir>                            → <workdir>                     ro   (D-T12: the path the agent sees)
    <workdir>/downloads                  → <workdir>/downloads           rw
    <state>/agents/<ref>/browser-run     → /run/browser                  ro   (token, proxy.conf; mode 0700 dir, 0600 files)
Env:          TZ, LANG
Labels:       browser-of, spec-hash, image-id
```

- **The profile folder** is `<FACTORY_HOME>/state/agents/<ref>/browser-profile` (T12). `deleteWorkspace` already removes `state/agents/<ref>` with the workspace (terminate after the grace, or archive), so the profile goes with the workspace, and a pinned workspace keeps it. It is never under the agent's workdir, so it's never mounted into an agent's container. A local agent runs as the same OS user and can read it: the stated limit (§12).
- **The workspace mount** is the same path for local and Docker agents (Docker agents already mount `workdir → workdir`). It is read-only, so `upload <path>` works on any file the agent can name (D-T12). Granted projects are not mounted: only the workspace.
- **`downloads/`:** the factory creates `<workdir>/downloads` (owned by the host user) before the first start. The controller sets `Browser.setDownloadBehavior{behavior: "allow", downloadPath: "<workdir>/downloads"}`. There's no cap and no cleanup (P9).
- **`browser-run/`** holds the forwarder token (written fresh on every start, §6.3) and, with a proxy set, `proxy.conf` (§10). Neither is in the environment or on a command line.
- **Seccomp (T11):**
  - The profile is generated from Docker's default with a small recorded diff: the namespace syscalls Chromium's sandbox needs (`clone`/`clone3` with namespace flags, `unshare`, `setns`), plus a comment block saying why.
  - A script (`images/browser/seccomp/generate.sh`) regenerates it from a pinned upstream copy, so it stays syncable.
  - PR 1 measures it on an Ubuntu host with `kernel.apparmor_restrict_unprivileged_userns=1` and on Docker Desktop for Mac (the Mac check is unverified so far).
  - If AppArmor blocks it there, the fallback is `seccomp=unconfined` for that host class, documented. Never `--no-sandbox`.
  - **Result (PR 1):** the profile is built from `moby/profiles` `seccomp/default.json` at commit `9ee3204f` (the file moved out of moby/moby), with `clone`, `clone3`, `unshare`, `setns` and `chroot` allowed without capability or argument filters (`images/browser/seccomp/diff.json`). Smoke on a Linux host without the AppArmor userns restriction: passes. The `ubuntu-24.04` and `ubuntu-24.04-arm` runners (AppArmor userns restriction on) pass the same smoke test in CI, so no host-class fallback is needed there. Docker Desktop for Mac is unverified so far.
- **The spec hash** covers: the image id, the mounts, the published port spec, the seccomp profile hash and the proxy's presence and type (not its password, §10). It doesn't cover the token, which changes every start.

### 4.5 Supported setups (T22, T23)

- **Supported:** rootful Docker on Linux, and Docker Desktop. The docs and this spec say "unverified", not "supported", for any check not run (Docker Desktop for Mac, iPhone, Android). The docs list as supported only setups someone has actually checked: Linux (CI and this host) and, if PR 2's Mac check runs, Docker Desktop for Mac. Docker Desktop for Windows is "expected to work, unverified".
- **Not supported:** rootless Docker (the container uid maps to a subuid, so the host user couldn't delete the profile), a remote `DOCKER_HOST` (the published `127.0.0.1` port isn't on the factory's loopback), and a factory running as root (Chromium won't run as root without `--no-sandbox`).
- **One rule in one place** (`browser/support.ts`, from `docker info` and the process uid): rootless when `SecurityOptions` contains `name=rootless`; remote when `DOCKER_HOST` isn't a local `unix://` or `npipe://` socket; root when the factory's uid is 0.
- **On an unsupported setup** the agent still runs (side features never block the main path):
  - the relay answers 502;
  - the agent gets one passive notice ("The built-in browser needs Docker on this computer, not rootless or remote, and a factory not running as root.");
  - the Browser setting shows a config issue for humans naming the reason;
  - Take over shows "Can't start the browser on this setup".

### 4.6 Removal, garbage collection, shutdown and boot (T13)

- **Terminate or archive:** `remove(agentId)` runs graceful close, then removes the container. The profile stays until `deleteWorkspace`.
- **Browser setting turned off:** applied by the config restart (§9). Graceful close, then remove the container. The profile stays (P2).
- **Clean shutdown:** every awake browser is closed gracefully, except one with an open handoff request (it stays running across the restart, D-T5). This runs in the shutdown path after the agents hibernate.
- **Boot reconcile:** for every container labelled `browser-of`:
  - agent terminated, archived, or the setting off: graceful close (if running), then remove. The profile is only ever deleted through `deleteWorkspace`, never by garbage collection;
  - agent unknown to this factory: left alone, as agent containers are (another factory on the same Docker host may own it). A deleted agent's orphan browser container stays until someone removes it by hand; the docs say so;
  - an open handoff request: keep it running, and reattach the controller lazily on the next `ensureAwake` or watcher;
  - otherwise: graceful close, then stop. A server restart ends every agent process, so every agent is hibernated at boot.
- **A spec-hash change** (new image, proxy added or changed type, mounts) recreates the container on its **next start**, never while running. That's the agent-container pattern.

## 5. The controller (one CDP connection per awake browser)

`BrowserController` is the factory's own CDP client on the browser-level WebSocket, through the forwarder (with the forwarder token). It's attached whenever the browser is awake, because the brand list is always on (D-T6). Everything the factory does to the browser goes over this one connection (T15):
- the brand override;
- the document request rewrite;
- downloads;
- the tab list;
- capture and input for the view;
- `Browser.close`.

### 5.1 Auto-attach and the brand list (D-T6, T5, T6)

- **Auto-attach:** on attach the controller calls `Target.setAutoAttach{autoAttach: true, waitForDebuggerOnStart: true, flatten: true}` at browser level. That also attaches every existing target (F1).
- **On every `Target.attachedToTarget`** (pages, iframes, workers, service workers, recursively) it sends these **together, pipelined, never awaiting one before the next** (T6, F1: awaiting the override first deadlocks a click-opened popup, which has no committed document yet):
  - `Emulation.setUserAgentOverride{userAgent, userAgentMetadata}`, or `Network.setUserAgentOverride` for worker types;
  - `Target.setAutoAttach{…same…}` on that session;
  - `Runtime.runIfWaitingForDebugger` when `waitingForDebugger`.

  Then it awaits all three. A failed override is logged with the target type, and the target is resumed anyway.
- **`userAgentMetadata`** is built from `/json/version` once per attach:
  - Chrome's GREASE algorithm, seeded by the major version `s`:
    - grease brand `Not{c[s%11]}A{c[(s+1)%11]}Brand` with `c = [" ","(",":","-",".","/",")",";","=","?","_"]`;
    - grease version `["8","99","24"][s%3]`;
    - order `[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]][s%6]` over (grease, `Chromium`, `Google Chrome`);
  - `fullVersionList` with the full version, and the grease brand at `<v>.0.0.0`;
  - `platform: "Linux"`, `architecture` from the image arch (`x86` or `arm`), `bitness: "64"`, `mobile: false`, `model: ""`, `platformVersion: ""`, `wow64: false`.

  This reproduced real Chrome 158's list exactly (HANDOFF). The `userAgent` string is Chromium's own reduced one, unchanged.
- **The first request** of a target opened with a URL or as a popup goes out before the per-target override lands (F2: the header lacks "Google Chrome" while JavaScript has it). So the controller also enables `Fetch.enable{patterns: [{urlPattern: "*", resourceType: "Document", requestStage: "Request"}]}` at browser level (T5).
  - On `Fetch.requestPaused` it rewrites `sec-ch-ua` and `sec-ch-ua-full-version-list` to the Chrome list when they differ, and continues; otherwise it continues untouched.
  - The cost is one round trip per document request (navigations and iframes). Measured in PR 3 (`browser.int.test.ts`, 2-vCPU arm64 host, Chromium 156, a tiny local page, 50 navigations each way, alternating): the median `Page.navigate` → `Page.loadEventFired` was 43–44 ms with the rewrite and 38 ms without, **about 5–6 ms more per document** (three runs: +6.2, +6.1, +5.1 ms; p90 +7 to +17 ms).
  - It fails open: if the controller is gone, Chromium never paused anything (the domain ends with the session), so pages still load, just without the rewrite.
  - It doesn't touch subresources. Verified in PR 3: a script the document loads (`/headers.js?sub=1`) carries the Chrome list in `sec-ch-ua`, for the first document of a `tab new <url>`, of a click-opened popup (with and without an opener) and of a plain navigation. So the pattern stays Document-only.
  - Observed in PR 3 (§16 item 1): with the rewrite, those documents' `sec-ch-ua` and `sec-ch-ua-full-version-list` and their `navigator.userAgentData.brands` all name "Google Chrome", and the rewritten request still carries its cookie. With `Fetch` turned off, a `tab new <url>`'s first document sent `"Not:A-Brand";v="8", "Chromium";v="156"` (F2 reproduced).
  - UA client hints exist on secure origins only (HTTPS, loopback): a plain-http page gets no `sec-ch-ua` and no `navigator.userAgentData`, so the test reaches its pages through a loopback origin inside the container.
- **Never** from the controller: `Runtime.enable`, `Console.*`, `Log.enable`, `Debugger.*`. Reads into the page use `Page.createIsolatedWorld` plus `Runtime.evaluate{contextId}` only (HANDOFF: leak-free).

### 5.2 Downloads

`Browser.setDownloadBehavior{behavior: "allow", downloadPath: "<workdir>/downloads", eventsEnabled: false}` on attach. A file the agent downloads lands where the agent can read it (D-T12).

### 5.3 The tab list

- `Target.setDiscoverTargets{discover: true, filter: [{type: "page"}]}` keeps the page list live: id, URL, title, opener.
- **The foreground tab** is the one page whose `document.visibilityState` is `visible`. It's read through an isolated world on every target event (created, info changed, destroyed) and once a second while someone watches (F11: agent-browser's `tab <id>` really brings a tab to the front; exactly one page is visible).
- The view shows the foreground tab (T16), so a popup or new tab that comes to the front is followed by itself (D-T7).

### 5.4 Keeping one tab open

Closing the last tab quits headful Chromium. Every factory close of the last page is refused (the driver's close button is absent on the only tab, §8.4). If the agent closes the last tab itself, Chromium exits. The container then stops; the next `ensureAwake` restarts it (the agent's next command), and `--restore-last-session` brings back nothing, so a fresh tab opens. The view shows sleeping in between. That's accepted.

### 5.5 Tabs on wake (P3)

`--restore-last-session` restores the tabs open at the last graceful close (F5). The factory keeps no list. PR 2 verifies it after both a `Browser.close` and a `docker stop` (T8). After a forced stop the restore may be partial or absent; that's accepted.

**Result (PR 2, `browser.int.test.ts`, Linux arm64, Debian bookworm Chromium):**
- After `Browser.close` (the graceful close): both tabs came back, and a persistent cookie set a second before the close was sent on the next request.
- After `docker stop` (SIGTERM through tini; Chromium exited with code 0 well inside Docker's 10 s): **nothing was restored**. The browser woke with one `chrome://newtab/` tab, and the cookie set a second before the stop was lost. Agent-browser reconnected and drove the new tab normally. So a forced stop loses the session and any cookie not yet flushed to disk; this is why every sleep goes through `Browser.close` (§4.3).

## 6. The agent's connection: networking, the relay, the token, the cut

### 6.1 Agent environment

With the Browser setting on, the factory adds two variables to the agent's process environment at start (both runtimes):
- `AGENT_BROWSER_CDP=ws://<agent host>:<agentPort>/browser`:
  - **Local agents** use `127.0.0.1:<agentPort>`, the listener's loopback bind.
  - **Docker agents** use `config.agentUrl`'s host (default `host.docker.internal`), which they already use for MCP.
  - A `ws://` URL makes agent-browser skip `/json` discovery and open exactly that path (probe, T1).
- `AGENT_BROWSER_CDP_HEADERS={"Authorization":"Bearer <the process's MCP token>"}` (T2).

They're not added when the setting is off. The agent's own `env:` and `secrets:` maps may not set either name (a config issue: "set by the factory").

### 6.2 Networks (T10, C2)

```
local agent ──ws 127.0.0.1:agentPort/browser──┐
                                              ├─► factory agent listener (/browser relay, token) ──► 127.0.0.1:<published> ──► nginx :9410 (forwarder token) ──► chromium 127.0.0.1:9222
docker agent ─ws host.docker.internal:port───┘                                                      (in the browser container, network open-factory-browser)
```

- **Browser containers** live on a dedicated user-defined bridge, `open-factory-browser`, created on first use with `com.docker.network.bridge.enable_icc=false`. Docker agents are on the default bridge, so they can't route to a browser container at all.
- **The only way in** is the forwarder port, published on the host's `127.0.0.1` only. Its token holds even where a container can reach host loopback (Docker Desktop's `host.docker.internal`): without the token, one Docker agent could reach another's browser (T3).
- **The other direction:** pages in the browser run untrusted JavaScript that can request the host gateway.
  - **On Linux,** the browser network's subnet is not in the agent listener's `allowedSources` (loopback plus the default bridge's subnet), so the source check drops a page's connection.
  - **On Docker Desktop (Mac, Windows),** container traffic arrives as loopback, so the source check can't tell a browser container from an agent (`bind-hosts.ts`), and it doesn't hold.
  - **What holds everywhere:** the listener refuses any request carrying an `Origin` header (a browser always sends one on a cross-origin `fetch` and on every WebSocket), and a page can't set an `Authorization` header on a WebSocket. Without the token nothing gets through.
  - So the gate against pages is the Origin refusal plus the token, and the docs say so.
  - A listener explicitly bound to all interfaces allows every source; the same two gates hold (the boot warning already names the token). The browser can reach the host's LAN like any desktop browser, and the docs say so.
- **Local agents** run as the same OS user, usually in the `docker` group. They can reach the published port and read the token file, or `docker exec` into the browser container. That's the accepted owner's-risk limit (C2), stated in the docs (§12).
- **Docker Desktop for Mac:** published `127.0.0.1` ports are forwarded to the Mac's loopback, where the factory runs, and `host.docker.internal` reaches the agent listener. PR 2 checks both on a Mac.

### 6.3 The forwarder (inside the container, T3)

nginx-light on `0.0.0.0:9410`:
- requests without `Authorization: Bearer <forwarder token>` get 401;
- everything else is proxied over HTTP/1.1 with WebSocket upgrade to `127.0.0.1:9222`;
- `Host` is rewritten to `127.0.0.1:9222` (Chromium's DNS-rebinding check), and `Authorization` is stripped;
- no access log; read and send timeouts of 1 day.

The token is 32 random bytes, written by the factory to `browser-run/token` (0600) before every start. The factory is the forwarder's only client. Verified in the probe (F6).

### 6.4 The relay (`/browser` on the agent listener, T1)

- **Route:** `GET /browser`, WebSocket upgrade only. No `/json`, no HTTP passthrough: anything else is 404.
  - The listener has no upgrade path today: it is one Fastify instance per bound address, and its token hook covers `POST /mcp` only (`listener.ts`). The relay adds an `upgrade` handler on each instance's server with its own token check, and the per-agent socket set is one registry shared across instances.
- **Before the upgrade:**
  - the listener's existing source and Origin checks;
  - `AgentTokens.verify(bearer)` and the agent not ended: otherwise 401;
  - the Browser setting on: otherwise 403 ("Turn on the Browser setting first" in the body, for logs);
  - not cut (§6.5): otherwise **423 Locked**;
  - `BrowserManager.ensureAwake(agentId, "agent")`: held up to 4 s. Still starting (or waiting for an image pull) → **504 Gateway Timeout**. Couldn't start (a failed start, an unsupported setup §4.5, a proxy secret with a bad value §10) → **502 Bad Gateway**.
  - **One code per meaning** (proxy review B1), all from one `relayStatus(reason)` function. agent-browser prints the status and its standard text ("HTTP error: 423 Locked", "502 Bad Gateway", "504 Gateway Timeout"; verified), so each reaches the agent, and the instructions give one line per code (§13).
- **Then** it upgrades and opens the upstream `ws://127.0.0.1:<published>/devtools/browser/<id>`, with the forwarder token, `perMessageDeflate: false` and the browser id from `/json/version`. Messages pass through both ways with their text/binary flag kept (HANDOFF: sending text as binary makes Chrome drop the connection).
- **Payload limits:** client→upstream 16 MiB (agent-browser's `upload` sends file paths, not content, so this stays small in practice), upstream→client 256 MiB (screenshots).
- **Content:** the relay doesn't inspect CDP. The agent has full CDP on its own browser (P1).
- **The relay keeps a set of open sockets per agent.** They close on:
  - a cut (§6.5);
  - the agent's process ending (token revoked: `AgentTokens` gains an `onRevoke(agentId)` the relay subscribes to, T1);
  - the browser going to sleep or being removed;
  - the agent being terminated or archived;
  - the server shutting down.
- **Logging:** the relay never logs message bodies or the token (the listener already redacts `authorization`).

### 6.5 The cut (D-T7, T7, T18)

- **When a takeover begins** (the runtime's takeover enters `pausing`; the hook is called from the same job), `BrowserManager.cut(agentId)`:
  - closes every open relay socket of the agent;
  - makes new upgrades answer 423 Locked until `restore(agentId)`.
- **The restore** is called when the takeover ends, for any reason: hand-back, cancel, idle, disconnected, server_restart, agent_ended or `stop_failed`.
- **Cutting at pausing**, not at held, means no agent connection is open while the person drives, even one from a turn still being interrupted.
- **What the agent sees:** "CDP connection failed: … HTTP error: 423 Locked". agent-browser shows only the status and its standard text, whatever reason phrase or body the relay sends (F3). The clear error therefore comes from the factory (T7, §16 Deviations):
  - the instructions line: "If agent-browser says 423 Locked, a person has your browser: end your turn; you'll be woken when they hand it back.";
  - the hand-back notice, as in Viewports.

  After the restore, agent-browser reconnects by itself on its next command (F3: 38 ms).
- **The cut is in memory.** A server restart ends every takeover (Viewports §5.7) and every agent process anyway.

## 7. The factory view (server)

### 7.1 Source

The Viewports `ViewportSource` abstraction and its agent-browser adapter are replaced by one CDP source over the controller (`apps/server/src/browser/view.ts`).

What stays as shipped (D-T7):
- `ViewportSessions` (the driver, the timers, the takeover handshake);
- the route `GET /api/agents/:ref/viewport` and its auth;
- the control protocol (`control`, `refused`, `handed_back`, `error`, `take_over`, `hand_back`, `keepalive`).

- **The route's 404** moves from "no viewport" to "the Browser setting off" (an unknown or terminated agent stays 404).
- **Opening a viewer socket never starts the browser** (P11). A sleeping browser sends `browser{state: "sleeping"}`.

### 7.2 Capture (T14)

- **Only while at least one viewer socket is open**, one capture per browser, fanned out to every viewer. With no viewers, nothing runs (0% CPU).
- **The hybrid:**
  - **Screencast** (`Page.startScreencast{format: jpeg, quality: 70, maxWidth: 1280, maxHeight: 800}` on the foreground tab's session) while the page is quiet. Each frame is acked at once on receipt (prompt acks, the build note); the screencast sends only changed frames.
  - **Busy:** when the screencast delivers more than 6 frames a second for 2 s, it stops and the source polls `Page.captureScreenshot{format: jpeg, quality: 70, optimizeForSpeed: true}` at the highest `maxFps` any viewer asked for (default 8 desktop, 5 phone; 1–30).
  - **Quiet again:** after 3 s of identical polled frames (a hash compare) it returns to the screencast.
  - Each capture is raced against a 2 s timeout. Polling restarts after a navigation (a capture in flight across a navigation never resolves).
  - Every threshold sits in one named constants block (`CAPTURE` in `view.ts`), with a comment saying each comes from the T-5/T-6 measurements, not a round guess.
  - A capture that times out is skipped, never awaited again: the stream goes on with the next one.
- **Measured** (T-6, 1280×800):
  - a static page: 3% CPU, 14–19 ms from input to frame;
  - a busy page: 35% at 4 fps, 42% at 8 fps polling;
  - an uncapped screencast on a busy page: 112%. That's why polling exists.
- **The foreground tab changing** moves the capture to the new tab and sends `tabs` (§7.3).
- **Fan-out:** each viewer socket has latest-frame-wins pacing from its own `ack{seq}`. A socket with an unacked frame gets the newest frame when it acks, and frames in between are dropped. A slow phone never slows a desktop.
- `Emulation.setFocusEmulationEnabled{enabled: true}` on the shown tab keeps the caret painted (HANDOFF).

### 7.3 Protocol changes (`packages/shared/src/viewport.ts`, T17)

**Server → client:**
- `tabs{tabs: [{id, url ≤ 2048, title ≤ 512}] ≤ 50, active: id}` replaces `page`.
  - `id` is the CDP targetId. It isn't a secret (only signed-in humans see it), and every `tab_activate`/`tab_close` validates it against the current page list (T17).
  - Sent on open and on every change; the URL and title are cut as today.
  - `tabs` is sent on every socket open while awake. The client drops it on its own reconnect and hides the strip with no browser.
- `browser{state: "unsupported" | "sleeping" | "starting" | "awake" | "unreachable", pulling?: true, reason?: "rootless" | "remote" | "root"}` replaces `source{connected, reason}`. `pulling` is set while a start waits for the image (§8.3 "Downloading the browser"); `reason` comes with `unsupported` (§4.5).
  - `starting` covers a Take over on a sleeping browser (P11) and a start the agent triggered.
  - `unreachable` means a start or attach failed, or the controller dropped while the container kept running (§4.1).
- `frame{seq, jpeg, width, height}`: unchanged.
- `focus{editable, rect?}` and `hit{editable}`, to the driver's socket only (§7.4).

**Client → server** (driver only, else `error{not_driver}` as today):
- `tab_activate{id}` → `Target.activateTarget`. The tab really comes to the front, for the agent too.
- `tab_close{id}` → `Target.closeTarget`. Refused (`error{last_tab}`) when it is the only page (§5.4).
- `navigate{url ≤ 2048}` → `Page.navigate` on the foreground tab. Normalised server-side:
  - trimmed;
  - no scheme → `https://` prefixed;
  - only `http:` and `https:` are accepted;
  - anything else (`javascript:`, `file:`, `chrome:`, `data:`, `about:`, `view-source:`) gets `error{bad_url}`;
  - no search fallback.
- `hit{x, y}` → an isolated-world `elementFromPoint` check; answered by `hit{editable}` (§7.4).
- `paste{text ≤ 10 000}` → one `Input.insertText` on the foreground tab. It replaces the per-character key pairs. Lone surrogates become U+FFFD; the text is never logged.
- `mouse`, `key`: unchanged on the wire; they map to `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent`:
  - an explicit `modifiers` bitmask on every event;
  - `windowsVirtualKeyCode` from `code`/`key` for non-text keys;
  - `text` for printable keys;
  - mouse `buttons` kept consistent across press, move and release.
- `take_over` on a sleeping browser starts it (P11). The server sends `browser{state: "starting"}`, calls `ensureAwake(agentId, "takeover")`, and the takeover proceeds as in Viewports. A hibernated agent is quiet, so the takeover is held at once, and the agent stays asleep. A takeover's start is not bounded at 4 s: it waits for an image pull (`pulling`), and a `hand_back` while starting cancels it (`cancelled`). A failed start ends the takeover as `cancelled` and sends `error{start_failed}` to the driver (design B6).

**Removed:** `page`, `source`, and `config.maxFps`'s link to an upstream (it now feeds the poll rate).

**Coordinates:** x/y are CSS pixels of the frame, as today. The frame is the page viewport, scaled by `metadata.pageScaleFactor` and `deviceWidth`/`deviceHeight` from the screencast metadata (or the viewport size for polled frames). The server converts before dispatch (HANDOFF: "convert from frame pixels to CSS pixels; this bit me twice").

**Screen vs viewport (D-T9, T17, certainty 3):** decision 9 is read as the **screen** size. The virtual screen and the window are 1280×800, and the window is maximised. The page viewport is the window minus Chromium's own toolbar, about 1280×715, like a real laptop window. A viewport equal to the screen would itself be a headless-style tell, so this also serves decision 6. Frames are the viewport.

### 7.4 Input details

- **The paste sink** (D-T11) is web-side (§8.5). The server just runs `paste` as `insertText`.
- **The phone keyboard on a tapped text field** (D-T11, T20, CPO clarification 12):
  - After each driver tap on touch, the server answers `focus{editable, rect?}`, read through an isolated world from `document.activeElement` (input/textarea of a text type, or `isContentEditable`; `rect` is the field's frame-pixel box), within the same input job.
  - On a `hit{x, y}` from the driver (sent on touchstart), the server answers `hit{editable}` from an isolated-world `document.elementFromPoint`.
  - "Editable" walks open shadow roots, and for an `<iframe>` evaluates in that frame's session; an iframe not answered in time counts as editable (design B3, §8.6).
  - Both are added to the protocol (§7.3). The web decides what to do with them (§8.6).

## 8. The Browser view (web)

The designer reviewed this section against all of DESIGN.md: 11 blocking items, 13 nits and 12 DESIGN.md amendments, all folded in. "Design Bn/Nn/An" refers to them.

What's kept from Viewports, unchanged:
- the route `/agents/$ref/browser` and the `ViewportProvider` at `AgentLayout`;
- the strip states (watching, pausing, driving, grace, countdown, the inline hand-back) and the Stop confirm;
- the paused status and the Inbox pane;
- the frame's look and Zoom;
- desktop and phone input.

In UI copy the words are **sign in / sign-ins**, never "logins" (design B10).

### 8.1 When the view exists (design B11)

- The view switch shows Chat · Session · Browser while the Browser setting is on (`live.browser !== null`), or while a takeover or an open request exists. It no longer depends on a registration.
- **Setting off,** the Browser route shows:
  - in ink, "<agent> doesn't have a browser";
  - muted, "Turn on the Browser setting in its configuration.";
  - a ghost **Open configuration**, deep-linking to the Browser section (the deep-link arrival: centre, focus, 2 s tint).
  - No Take over.

### 8.2 Layout, top to bottom (design B9)

1. The request line (as Viewports).
2. The control strip.
3. The help line (desktop, and phone while watching).
4. **One browser plate:** a chrome bar (the tab row, a `rule`, the address row) above the frame.
   - It's one `rounded-lg` plate with a `rule` edge: the chrome on `plate`, the letterbox as today.
   - The plate exists in every state. In non-live states the chrome bar is empty but keeps its height, so the frame never shifts when the browser wakes.
5. On a phone while driving, the help line goes under the plate (Viewports design 17, kept).

### 8.3 Browser states (P8, P11, design B6)

The strip word replaces "Live" when there's no live browser. The frame line replaces the image. No orange anywhere but the focus ring.

| State | Strip (watching) | Frame | Take over |
|---|---|---|---|
| Awake | "Live" with the still signal dot | the live image | enabled |
| Sleeping | muted "Sleeping" (no dot) | ink "<agent>'s browser is sleeping"; muted "It wakes when <agent> uses it, or when you take over." | **enabled**, `aria-describedby` "Starts the browser" (P11) |
| Starting (the agent's start, or someone else's) | muted "Starting…" | muted "Starting the browser…", spinner after 200 ms | enabled |
| Unreachable | "Not live" | ink "Can't reach the browser". Driver: ghost **Retry** (`ensureAwake`). Viewers: muted "Take over to try starting it again." and no Retry (watching never starts it, so a viewer's Retry would be a dead button) | enabled |
| Unsupported | muted "Unavailable" | ink "This factory can't run the browser"; muted: the reason in plain words ("Docker runs rootless here.", "Docker runs on another computer.", "The factory runs as root.") | held, described by "Can't start the browser on this setup" |
| Connecting… / Reconnecting… | as Viewports | as Viewports | held |

"Hibernated" (the strip word and the frame line) is gone: a hibernated agent's browser is just Sleeping.

**Your Take over on a sleeping browser** uses the pausing state's slot:
- "Starting the browser…" (spinner after 200 ms), " · 0:12" after 10 s (the Long operations rule), and a ghost **Cancel** that sends `hand_back` (→ `cancelled`). Without Cancel, a start held by an image pull would trap the person.
- Then "Pausing <agent>…" if the agent is awake. A hibernated agent goes straight to driving (it's quiet).
- **First use with the image missing:** the takeover **waits** for the pull; it doesn't fail at 4 s. Strip and frame read "Downloading the browser (first use)…"; the elapsed time is in the strip only.
- **On a failed start:** the crimson strip line "Couldn't start the browser. Try again." with the alert icon, and the takeover ends as `cancelled`.
- Viewers of another person's start see that person's avatar and "<name> is taking over · starting the browser".
- The first frame after Starting appears at once, with no fade (design N9).

**Agent details** (P8, design N1): a `<dt>Browser</dt><dd>` row reading Awake / Sleeping / Starting… / Off / Can't reach / Unavailable, as text only (no dot, no orange). While the setting is on, the value links to the Browser view; "Off" links to the configuration's Browser section. Not in the header (P8).

### 8.4 The tab row and the address row (D-T7, design B7, B8, B9)

**Desktop sizes:**
- **The tab row** is 32px.
  - Tabs are `flex: 1 1 200px`, min 96px, max 240px, with 13px Geist titles cut at the end (bidi-isolated) and a two-line tooltip: the full title (bidi-isolated, wrapping, max-w-sm), then the host on its own line, muted, no "·".
  - The active tab takes `steel-selected` and medium weight, as the view switch does.
  - An empty title shows the host. Both empty (`about:blank`) shows "New tab", muted (design N10).
  - More than 50 tabs: the last item is muted text "+N more", not a button (design N11).
- **The address row** is 32px: the "Not secure" word (http only), then the URL, with 4px insets.

**Markup** (design B8; not a `tablist`, which can't hold a close button and hides the active state when disabled):
- **Viewers:** `<ul aria-label="<agent>'s tabs">`. Each `<li>` is text; the active one has `aria-current="true"` and a visible marker.
- **The driver:** each `<li>` holds a tab `<button>` (its accessible name is the title, else the host; the active one has `aria-current="true"`) and a close `<button aria-label="Close tab: <title>" tabindex="-1">` with the tooltip "Close tab" and the Del key. Every tab button has `aria-keyshortcuts="Delete"`; when it has keyboard focus (`:focus-visible`) its tooltip adds a third line, muted: the Kbd "Del" and "closes the tab".
  - The tab buttons use a roving tabindex: one Tab stop; ←/→ move; Enter/Space activate (`tab_activate`); **Delete** closes the focused tab (`tab_close`).
  - On the only tab, the close button is **absent**, not disabled. The server refusal stays the guard.
- No "+" (P4).

**Live list rule** (design B8, DESIGN Motion):
- While the pointer or focus is in the tab row, tab positions and widths stay put. Chromium inserts popups next to their opener, mid-row, and a click would otherwise land on the wrong tab or the wrong ×.
- The active marker moves and the frame updates at once. The new order and widths apply once the pointer and focus leave, and a closed tab keeps its slot, empty, until then. That's Chrome's own behaviour.
- The active tab is scrolled into view instantly on change. Nothing about tabs animates.

**The URL at rest** (Viewports' page-line rules, everywhere):
- the host comes from `new URL().hostname`, so IDN shows as `xn--`;
- the registrable domain is in ink and the rest muted;
- mono for the display only (design N13); the path is middle-truncated;
- the scheme is hidden, except for http's "Not secure".

**The driver's edit mode** (design B7):
- Focusing the field shows the full `href` (Geist 13px; 16px on touch) and selects all.
- **The draft:** while the field has focus, or its value differs from the URL, incoming `tabs` never overwrite it (redirects and SPA URL changes still arrive while the person types).
- **Enter** sends `navigate`, blurs, returns the display to the live URL and puts focus back in the frame, as in every browser. **Esc** restores the URL and returns focus to the frame.
- Focusing the field takes keys away from the frame, as the hand-back note does. While the frame has focus, **⌘L / Ctrl+L** focuses the address field and isn't sent to the page (design N7).
- **Validation:** the client normalises and validates with the same shared function as the server (`normalizeBrowserUrl` in `packages/shared`), so an error shows at once; the server stays the guard.
  - The error copy is **"Type a web address (http or https)"**. That also covers a search like `cats near me`.
  - The row reserves no note line, since that would push the frame down and move every tap target. The error is a popover anchored under the field (a float-edge plate, the alert icon and crimson text, `role="alert"`), and the field's edge turns crimson.
  - It closes on the keystroke that fixes the error, on Esc or on blur (a Validation exception, A5).

**Phone:**
- **One 40px row:** the host (registrable domain in ink) as the address, plus "3 tabs" at the end (hidden with one tab).
- **For a viewer,** the count is plain text.
- **For a driver,** the count is a 40px ghost button that opens a bottom drawer titled "Tabs".
  - It has 44px rows: the title over a muted host, the active row with a check and `aria-current`, and a 40px × per row except on the only tab.
  - A row press activates the tab and closes the drawer; × closes the tab and keeps the drawer open.
- **For a driver,** tapping the host turns the row into the URL field (16px, full width) with a ghost Cancel. Enter is Go (`enterkeyhint="go"`, `inputmode="url"`, autocapitalize, autocorrect and spellcheck off).

**Shortcuts check** (design N7): PR 4 verifies which CDP-dispatched chords act on Chromium's own UI (off-frame and invisible) instead of the page. Those are dropped: on the **server**, in the view's key path (`droppedShortcut`), and on the client before they go up.
- **Method (PR 4, `browser.int.test.ts`, Linux arm64, Debian bookworm Chromium):** each chord from a browser with two tabs (the first in front and focused, a tab closed before), sent as the view sends it (`keyEvents`, modifier key events included), with a fresh browser after any chord that acted. Watched: the page targets, the other targets (DevTools, browser UI), the tab in front, the window (bounds, full screen), the page's viewport size, a dispatch never answered, and whether the page still takes a key.
- **Measured acting on Chromium's UI:**
  - Tabs: Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+PageDown, Ctrl+PageUp, Ctrl+1, Alt+1 (another tab in front; the four Tab/Page chords' dispatch is never answered). Ctrl+W and Ctrl+F4 close the tab (never answered). Ctrl+T opens a tab (never answered).
  - Windows: Ctrl+N and Ctrl+Shift+N open a window. Ctrl+Shift+W and Alt+F4 close the window, and with it the browser.
  - Browser pages: Ctrl+P (print preview), Ctrl+H (history), Ctrl+J (downloads), Ctrl+U (view source), Ctrl+Shift+O (bookmarks), Ctrl+Shift+Delete (clear data) open a tab.
  - The window's chrome: Ctrl+Shift+B shows the bookmarks bar (the page viewport shrinks 34 px), F11 goes full screen, F12, Ctrl+Shift+I and Ctrl+Shift+J open DevTools. F6 acted in one run of two (it moves focus into the toolbar).
- **No change CDP can see, dropped by family:** Ctrl+9, Ctrl+Shift+T (a tab closed through CDP isn't reopened), Ctrl+Shift+Q (Chromium asks for a second press), Ctrl+O and Ctrl+S (a native file dialog is no target), Ctrl+L (the address bar's focus), Ctrl+D (the bookmark bubble), Shift+Esc (the task manager), Alt+F and F10 (the app menu), Ctrl+Shift+C (DevTools' inspect), Ctrl+Shift+PageUp/PageDown (tab moves), Ctrl/Alt+2..8 and the numpad digits.
- **Pass, measured acting on nothing:** ⌘T, ⌘W, ⌘N (on Linux Chromium ⌘ is no accelerator), F5 (a page reload), Ctrl+A, Ctrl+Z, Ctrl+Backspace. Every other key passes, editing chords (Ctrl/⌘ A, C, V, X, Z, Y, Ctrl+Arrow) and plain keys (Tab included).
- **The list** is `DROPPED_SHORTCUTS` in `packages/shared/src/browser-shortcuts.ts` (Task 4.8's client imports it). It matches the physical key (`code`, else from `key`) with the exact Ctrl, Alt and Shift state; ⌘ is ignored, whatever the client's OS. Both the key's down and up are dropped; the modifier keys' own events pass. Tabs are opened and closed through the tab row instead. The test fails if a chord that acts is missing from the list.

### 8.5 Desktop paste (D-T11, design B4)

- **The sink:** while this window drives and the frame has focus, a hidden, off-screen `textarea` inside the `role="application"` box holds focus on the frame's behalf. A native ⌘V or Ctrl+V then has an editable target and fires `paste` (HANDOFF: the Mac physical-⌘V report was "no editable element has focus, so the browser never fires `paste`").
  - It carries what the box carries today: `aria-label="<agent>'s browser"`, `aria-roledescription="remote browser"`, and `aria-describedby` set to the F6 hint.
  - It is **never** `aria-hidden`: a focused element must not be (WCAG 4.1.2).
  - Its other attributes: `autocomplete="off"`, `autocorrect="off"`, `spellcheck=false`, `tabindex=-1`. The box's tabindex moves focus into it.
- **The focus ring** moves to `focus-within` on the box, so it still shows while the sink holds focus. It stays the only "keys go here" cue (A9).
- **Keys still go remote** as in Viewports: the frame's key handler reads the sink's key events.
- **Paste:** the sink's `paste` handler reads `clipboardData.getData("text/plain")`, sends one `paste{text}` and clears the field.
  - A paste cut at 10 000 characters shows the muted strip notice "Pasted the first 10,000 characters" (design N5).
  - Safari also cancels `beforepaste`.
- **"Desktop" means `(pointer: fine)` in use,** not "not a touch screen". On coarse pointers (an iPad with a keyboard), `paste` is also handled on the keyboard field, which already handles `insertFromPaste`.
- **Removed:** #296's document-level paste listener and its lift-and-repress of held keys. `insertText` needs no modifiers.

### 8.6 The phone: Paste button, keyboard and the fixed stream (D-T11, P12, design B1, B2, B3, B5)

**Paste button** (design B5):
- **The button:** ghost, 40px, ClipboardPaste icon plus "Paste", in the takeover strip on touch screens while driving.
  - Order: `[Zoom] [Keyboard] [Paste]`, then `[Keep the browser] [Hand back]`, so it wraps as the two groups do today.
  - `onMouseDown` calls preventDefault, as the Keyboard toggle does, so a keyboard that's up stays up.
- **On press:** `navigator.clipboard.readText()` inside the tap (iOS shows its own Paste bubble), then one `paste{text}`. On success it shows nothing, since the remote field shows it, and never shows the length (design N6).
- **The fallback** runs when `readText` is missing, or throws anything other than a user dismissal. A `NotAllowedError` after the person dismissed iOS's bubble does nothing: they changed their mind.
  - The strip expands in place, built like the inline hand-back.
  - It holds a 40px field labelled "Paste here": 16px, `type="text"`, `autocomplete="off"`, no name, empty, focused.
  - Under it, the muted line "Long-press the field and choose Paste.", then a ghost **Cancel**.
  - The field's `paste`/`insertFromPaste` sends one `paste{text}`, wipes the field, and collapses the row with the muted outcome "Pasted · 14:32". The text and its length are never shown.
  - Esc or Cancel collapses the row. Focus returns to the Paste button, or to the keyboard field if the keyboard was up.
- **No text field focused:** `insertText` with no focused field does nothing and says nothing. So when the last `focus{}` said not editable, Paste doesn't send and shows the muted strip line "Tap a text field first, then Paste." The button stays enabled, since the rect can be stale.

**What counts as editable** (design B3): input or textarea of a text type, or `isContentEditable`.
- The check walks `shadowRoot.activeElement` / `shadowRoot.elementFromPoint` down through open shadow roots.
- For an `<iframe>` (Stripe, Google and Apple sign-in, captcha and 2FA widgets) it evaluates in that frame's session (out-of-process iframes are auto-attached, §5.1).
- An iframe that can't be answered in time counts as **editable**: a needless keyboard beats a missing one on a sign-in.
- A canvas editor isn't detectable; the Keyboard toggle covers it.

**Opening the keyboard** (P12, T20):
- **Android, from day one:**
  - The hidden field stays focused with `inputmode="none"` while driving.
  - Prefer the VirtualKeyboard API: `navigator.virtualKeyboard.overlaysContent = true`, `virtualkeyboardpolicy="manual"`, and `show()`/`hide()` inside the activation window. The keyboard then overlays by contract, and `geometrychange` gives its exact rect.
  - On `focus{editable: true}` it switches to `inputmode="text"` and `show()`; on `false`, back to `none` and `hide()`.
  - If the activation window closed before the answer (a slow link), the keyboard doesn't open; the toggle covers it. PR 5 logs that rate (design N12).
- **iPhone, a hit-test on touchstart:**
  - On `touchstart` the web sends `hit{x, y}`. The server answers `hit{editable}` from the isolated-world check above (no `DOM.enable`, no main-world script).
  - On `touchend`: if the answer said editable, the web focuses the hidden field (iOS accepts `focus()` in `touchend`) and then sends the tap. If it said not editable, it just sends the tap. If no answer has arrived, it falls back to focusing; the later `focus{editable: false}` blurs it, and that late case is the only flash.
  - PR 5 measures the round trip and the fallback rate on a real iPhone. If the hit-test doesn't hold up, focus-in-tap with blur on iPhone only is the accepted fallback (CPO).
- **The Keyboard toggle** (design B2):
  - `aria-pressed` follows the keyboard **actually being up**: VirtualKeyboard `boundingRect.height > 0`, or `visualViewport.height` below `innerHeight` by more than 120px. It no longer follows "the hidden field has focus", which is always true on Android.
  - Pressing it opens the keyboard (`inputmode="text"` + `show()`) or closes it (`inputmode="none"` + `hide()`).
  - A keyboard the toggle opened is a manual override: a later `focus{editable: false}` doesn't close it, since the check can't see every field. Only the toggle, Hand back or the drive ending closes it.
- **The keyboard field** stays `type="password"` with `autocomplete="off"` and no name, so it's a credential-entry surface for every field it types into (A8). In v1 that means no autocorrect, voice, emoji or CJK in a tweet or a search box either. Later, `focus{}` could carry `password: boolean` and the field could mirror it (design N8).

**The stream never resizes or moves** (P12, design B1). This replaces Viewports' keyboard-up frame fit (Viewports §8.3), which narrowed and re-centred the box on every `visualViewport` resize, so the image shrank and moved under the finger.
- **Layout:**
  - `index.html`'s viewport meta pins `interactive-widget=resizes-visual`. It's Chrome's default, but nothing pins it, and `resizes-content` would shrink the scroll container.
  - On iOS (no VirtualKeyboard API), the keyboard's top comes from `visualViewport` `resize`/`scroll`.
  - The hidden field sits at the box's top-left and is focused with `preventScroll`.
  - PR 5 checks on a device that `document.scrollingElement.scrollTop` doesn't change when the keyboard opens. If it does, iOS is scrolling to reveal the field, and the field must move up.
- **The lift:** a separate `liftY ≥ 0` is applied to the canvas, composed after the zoom (`translate(x, y − liftY) scale(s)`) and never clamped by `clampZoom` (at fit, `clampZoom` forces y = 0, so the zoom pan can't do this).
  - `mapPoint` subtracts it, or every tap above the keyboard would miss by `liftY`.
  - **The rule:** take the field's bottom in client px (its `focus{rect}` through the zoom). If it's below `keyboardTop − 12px`, then `liftY = fieldBottom − (keyboardTop − 12)`, capped so the field's top stays at least 8px below the box's top. A field taller than the room aligns its top.
  - The letterbox colour shows below the lifted image, under the keyboard, where nobody sees it.
- **When it recomputes:** on each `focus{editable: true, rect}`, on keyboard geometry changes, and after a zoom toggle or pan. Never per keystroke. It goes to 0 on `focus{editable: false}`, keyboard close, drive end or no source.
- **Motion:** `transform` only, 200ms on `--ease-in-out`, started from the current value so it can reverse. It's instant under reduced motion and on keyboard-initiated changes. A tap during the transition maps with the target `liftY`.
- **Test:** the box's `getBoundingClientRect()` is identical with the keyboard up and down.
- **The caret** is painted in the frame by Chromium; no overlay.

### 8.7 The Browser setting form (agent configuration and the profile editor, P7, design B10)

- **The control:** a graphite checkbox, **"Browser"**. In a save-bar form a boolean is a checkbox; DESIGN uses a switch only where it acts at once.
- **The note under it:** "A browser of its own, for logins and web work. About 600 MB of memory while awake." The UI says "about 600 MB"; the docs give the measured "about 580 MB idle".
- **Saving** uses the save bar's existing consequence ("Unsaved changes · Restarts @dev when idle"). No new copy.
- **Turning it off** (dirty, and it was on): the note becomes "Its browser closes. Its sign-ins are kept for when you turn it back on."
- **Unsupported setup:** the note carries the config issue with the warning icon, in warning tone (not crimson): "This factory can't run browsers: Docker is rootless". Saving it on stays allowed.
- **Proxy:** under the checkbox, behind the 1px left rule (DESIGN: a choice's own settings). Closed, it's a ghost disclosure "Add a proxy"; it's open when a proxy is saved.
  - **Server:** placeholder `socks5://proxy.example.com:1080`, with the note "http:// or socks5://, then host:port". Errors, one per rule and at most 40 characters:
    - "Use http:// or socks5://" (an `https://` address: "Use http:// or socks5:// for now");
    - "Add a port, like :1080";
    - "Put the username in its own field" (userinfo in the URL);
    - "Remove the path" (a path or query);
    - "IPv6 hosts aren't supported yet" (a bracketed IPv6 host: tinyproxy can't parse it).
  - **Username:** optional; autocapitalize, autocorrect and spellcheck off. Error: "No @, :, quotes or spaces". A username needs a password (tinyproxy rejects `user@host`): without one, the password field says "Add a password, or remove the username".
  - **Password:** the secret Combobox with inline create (Forms → prerequisite), with the note "A factory secret, used only by the browser." The value's `@`/quote/space rule is checked **at save**, on this field ("This secret has @, quotes or spaces"): the server resolves the secret at save. The apply-time config issue (§9) stays for a secret changed later.
  - **Remove proxy:** a ghost button at the end of the subsection. It's instant, with Discard as the undo.
- **Who sees it:** humans who can configure the agent (every signed-in human, P7). Agents never get controls for it.
- **The profile editor** has the same section in its Configuration tab.

### 8.8 Help line (P1, design N2)

"<agent> can read everything in this browser, cookies included, and stays signed in to whatever you sign in to here. Only sign in for agents you trust. **Learn more**"

The link goes to `browser.md#limits` with `aria-label="Learn more about the built-in browser"`, and `VIEWPORT_DOCS_URL` is updated.

### 8.9 Inbox (design N3, N4, A12)

- **A same-person update:**
  - the pane and the request line swap the reason and time instantly, with no fade;
  - the pane adds the muted "Updated · 14:32";
  - the row moves to the top only once the pointer and focus leave the list (live lists rule).
- **An open request's deadline** is a clock time, never relative: "Expires 5 Dec, 11:51" (today: "Expires at 11:51").
- **Expired:** the pane reads "Expired · 11:51" (with the date when not today; "Expired today · 11:51" when the header shows another day) and has no buttons. The row's state reads "· Expired", muted.

### 8.10 DESIGN.md amendments (ship with PR 4; the keyboard and paste parts with PR 5)

- **A1. Layout → Agent views and Components → Buttons:** "while it shares a browser" becomes "while its Browser setting is on".
- **A2. Components → Browser view, anatomy:**
  - top to bottom: the request line, the control strip, the help line and the browser plate (a chrome bar of tab row, rule and address row above the frame, in one `rounded-lg` plate with a `rule` edge);
  - on a phone while driving, the help line goes under the plate;
  - the **Page line** entry becomes **Address row** (the same origin rules, plus the driver's edit mode);
  - a **Tab row** entry gets the markup, the live-list freeze and the phone drawer (§8.4).
- **A3. Frame states:**
  - the hibernated and "next registration" sentences are replaced by §8.3's table;
  - add: "Watching never starts the browser; Take over does, and stays enabled while it sleeps."
- **A4. Control strip:** "With no source, Take over is held, except while the browser sleeps or failed to start: then it starts it." The no-source words become Connecting…, Reconnecting…, Sleeping, Starting…, Not live and Unavailable.
- **A5. Validation:** "Exception: the address bar reserves no note line; its error is a popover anchored under it, so the frame below never moves."
- **A6. Phone:** add the **Paste** button, and "the keyboard opens on its own when you tap a text field in the page; the Keyboard toggle forces it open or shut, and its press holds until you toggle it again."
- **A7. Gesture UI:** "kept when the keyboard resizes the frame" becomes "The keyboard never resizes or moves the frame; it covers the bottom. If the focused field would be hidden, the image lifts inside the fixed box until the field clears the keyboard by 12px (200ms `--ease-in-out`, instant under reduced motion), on top of any zoom, and drops back when the keyboard closes."
- **A8. The keyboard field paragraph:** "It is a credential-entry surface for every field it types into."
- **A9. Focus:** "The frame's focus may be held by a hidden field inside it; the ring follows `focus-within`, and the focused field carries the frame's name, role description and hint."
- **A10. Keyboard shortcuts:** "While the frame has focus, ⌘L / Ctrl+L goes to the address bar."
- **A11. Agent details:** the Browser row. **Forms:** the Browser section (checkbox, note, proxy behind the left rule).
- **A12. Layout → Two panes / the handoff pane:** "one open request per agent: a new one to the same person updates the item in place ('Updated · <time>'); an open request shows 'Expires <time>', an expired one 'Expired · <time>' with no buttons."

**Screenshots for each UI PR** (the designer reviews them all against DESIGN.md):
- each §8.3 state (every strip word and frame line);
- the keyboard up and down, at fit and zoomed, with a field near the bottom;
- the paste row and the tab drawer;
- 1 tab and 12 tabs;
- a 50-character title in a non-Latin script.

## 9. The Browser setting (config)

agent.yaml and profile.yaml gain:

```yaml
browser:
  enabled: true            # default false (the key may be omitted)
  proxy:                   # optional
    server: socks5://proxy.example.com:1080    # http:// | socks5://  host:port, no path, no credentials in it
    username: alice        # optional
    password: proxy-pw     # optional: the NAME of a factory secret
```

- **Schema** (`packages/shared`, in one place; T4b, C3):
  - `server` must parse as a URL with `http:` or `socks5:`, a host and a port, and no path, userinfo or query. `https:` gets "Use http:// or socks5:// for now" (CPO clarification 13);
  - a bracketed IPv6 host is refused ("IPv6 hosts aren't supported yet": tinyproxy's `upstream` parser can't take it);
  - `username` is ≤ 255 characters with no `@`, `:`, quotes or whitespace, and needs a `password` (tinyproxy rejects `user@host`): "Add a password, or remove the username", on the password field;
  - `password` names a factory secret.
  - **When the proxy is applied**, the secret's value is checked: a value containing `@`, a quote or whitespace is refused with "The proxy password can't contain @, quotes or spaces" (tinyproxy's parser limit, F10). It surfaces as a start error and a config issue on the agent's page.
- **Humans only** (P7). `browser` is not in `AGENT_EDITABLE` (`agent-policy.ts`), so an agent's write already fails; the change is the message. `validateConfigWrite` refuses any change to the `browser` key (enabled or proxy) by an agent actor, in agent.yaml and in profile.yaml (`write_profile_file`), manage_org included: "The Browser setting is for humans." The `write_profile_file` tool description adds it to "runtime, image and permission mode are for humans".
  - `create_profile from_agent` by an agent actor drops the `browser` key from the copy, as it drops the credential.
  - `spawn_agent` from a profile that has `browser` keeps it: a human set it on the profile.
- **Applying:** a change to `browser` is a restart-class change through the existing config restart (P2). The restart:
  - adds or removes the two environment variables (§6.1);
  - removes the browser container when turned off (§4.6);
  - on a proxy change, a graceful sleep: every start rewrites `proxy.conf`, and the spec hash recreates the container when the proxy's type changes (§4.4). One mechanism; `remove` is only for the setting off and an ended agent.
  - a proxy change's sleep that a takeover or an open handoff request refuses is remembered, and runs when the hold clears (the takeover ends, the request resolves), so the browser never stays on the old proxy until hibernation. The setting off, by contrast, removes the browser whatever holds it, as boot reconcile does.
- **Profiles:** as with `image`, a profile's `browser` block is copied into the agent's agent.yaml when the agent is created or spawned from it (`profile-copy.ts`); nothing is inherited at read time. Editing a profile later changes no existing agent.
- **The agent-browser check** (C4, T19), for local agents with the setting on, at session start:
  - `agent-browser --version` on the host is compared with `images/base/agent-browser-version`.
  - **Never fail the start.** Missing or a different version: the start goes ahead, with one passive notice to the agent and a warning row in the Session view naming the problem and the install hint ("agent-browser <found|isn't installed>; the factory expects <pin>. Install it with `npm i -g agent-browser@<pin>`."). The rule for both cases lives in one function.
  - Docker agents get agent-browser from the `base` image.

## 10. The proxy (D-T8, P10, T4)

- **The helper:** whenever a proxy is set (with or without a password), the browser container runs **tinyproxy** on `127.0.0.1:8118`, inside the container only. Chromium always sees `--proxy-server=http://127.0.0.1:8118`, so the launcher has one path (T4).
- **`proxy.conf`** is written by the factory to `browser-run/proxy.conf` (0600) before each start:
  ```
  Port 8118
  Listen 127.0.0.1
  Timeout 600
  PidFile "/tmp/tinyproxy.pid"
  upstream <http|socks5> [<user>:<password>@]<host>:<port>
  ```
  - `renderProxyConf` refuses what tinyproxy can't parse (a username without a password, an IPv6 host) rather than write it.
  - `https://` proxy servers (TLS to the proxy itself) aren't supported by tinyproxy, so the schema refuses them ("Use http:// or socks5:// for now"). HTTPS sites work through either type. The CPO confirmed it (clarification 13): v1 is `http://` and `socks5://`, with or without a password; no gost.
  - The password is in this file only: never in Chromium's flags, `ps`, the environment, an event or a log (P10).
- **Verified** (F10):
  - an HTTP upstream with a password, and a SOCKS5 upstream with a password, both carry HTTPS (CONNECT) and HTTP;
  - DNS resolves upstream (the helper's own resolver was broken and requests still succeeded), so names don't leak;
  - a `:` in the password is fine; an `@` breaks parsing (refused at apply, §9).
- **WebRTC:** `--webrtc-ip-handling-policy=disable_non_proxied_udp` when a proxy is set, so WebRTC can't reveal the host's IP. (The plan's `--force-webrtc-ip-handling-policy` isn't in Chromium 156: the binary has no such switch, and with it the page gathered the same UDP host candidate as without a proxy.)
- **PR 3 check** on a leak-test page, with a SOCKS5-with-password proxy:
  - the public IP is the proxy's;
  - DNS is the proxy's;
  - WebRTC shows no host IP.
- **PR 3 check, result** (2026-12-04, Chromium 156, `browser.int.test.ts`; microsocks with a username and password on its own network, published on the browser network's gateway; password with `:` and `#`):
  - the test page's client address is the proxy container's, not the browser container's (without a proxy it is the browser container's);
  - a hostname only the proxy's resolver knows (`--add-host` on the proxy container) loads through the browser, and `getent hosts` in the browser container can't resolve it;
  - `RTCPeerConnection` (no STUN server) gathers no candidate at all; without a proxy it gathers one mDNS (`.local`) host candidate;
  - the password is in none of `docker top`, any process's `/proc/*/cmdline` or `environ` in the browser container, the container's inspect (env, Cmd, args, host config) or `docker logs`.
- **Browser traffic only.** The agent's own traffic is not proxied.
- **Who can read it:** the factory never puts it in the agent's environment. Like every factory secret, an agent allowed to edit its own `secrets:` mapping could map it (the existing model, I2 spec §5.5/§6.7). The docs say so plainly. The general question, whether agent actors should be limited to secrets a human granted, is filed as its own issue, not changed here (T21).
- **The secret** is resolved by the factory at container start, like other secrets, and written only to `proxy.conf`. Rotating the secret applies on the browser's next start.
- **The secrets model sees it** (proxy review B4): `secretService.usedBy` and `profiles.usingSecret` also match `browser.proxy.password`, so the Secrets page lists the agent and deleting the secret warns as for any other use.
- **One rule for the value** (`proxyPasswordProblem`): the save-time check and `renderProxyConf` both call it. A secret rotated later to a value with `@`, a quote or whitespace fails the next start: the relay answers 502, the agent gets a `browser_start_failed` passive notice, and the Browser setting shows a config issue for humans.

## 11. Handoff changes (D-T13, P5, P6)

Built on Viewports §6. What changes:

- **Refusals:** `request_handoff` refuses when the Browser setting is off: "Turn on the Browser setting first: a human can do it in your settings." (P5). The "register your browser first" refusal and the local-only and runtime checks are gone.
- **One open request, one Inbox item.** A new request while one is open:
  - **To the same person:** the open row is **updated in place** (reason, and `updated_at`, which restarts the expiry; the row id, `user_id` and `message_id` stay, so a takeover's `requestId` still points at it). The same Inbox item is updated (body and reason replaced, marked unread again for its user, `inbox_changed` published), and **no second push** is sent.
  - **To a different person:** as today (`handoffs.ts`), the old row resolves as `replaced` (its item marked read) and a new row is inserted, with a new item and a push for the new person. One person's item is never reassigned to another.
  - `handoff_requested` is appended for each request, as today.
- **Expiry: 24 hours** after the request was made (or last updated).
  - A sweeper (the existing scheduler tick, or a timer per open request armed at load) resolves it with the new resolution `expired`.
  - It marks the item read and publishes `inbox_changed`.
  - It queues a **passive** notice to the agent: "Your request to <name> to take over your browser expired after 24 hours. Ask again if you still need it." It waits for the next wake and doesn't wake the agent (P6).
  - The busy pin goes with the open row, so the agent may hibernate, and the browser sleeps if nothing else holds it (§4.2).
  - The Inbox pane shows "Expired · <time>" with no Open browser button (P6).
  - An expiry during a takeover doesn't end the takeover; the hand-back finds no open request.
- **Data:**
  - `handoff_requests.resolution` gains `expired`;
  - `updated_at` is added for the same-person update (the reason column is updated in place);
  - expiry is **derived**, not stored: `coalesce(updated_at, created_at) + HANDOFF_TTL` (24 h, one constant). The sweeper filters on the same expression; the table is tiny, so there's no index (proxy review B2).

  One generated migration.
- **The Inbox row** keeps its copy. Its state reads "· Expired" when expired.

## 12. Security model

**Boundaries:**
- **Agent → its own browser:** only through the relay, with its live per-process token. It has full CDP on its own browser, and that's by design.
- **Agent → another agent's browser:**
  - Docker agents can't route to browser containers (a separate network, ICC off);
  - the published port is on host loopback only and token-checked, which holds where host loopback is reachable from containers (Docker Desktop);
  - the relay maps a token to exactly one agent.
- **Browser pages → the factory:** refused by the listener's Origin check and the token everywhere, and on Linux also by the source check (§6.2). Pages can reach the host's LAN like any desktop browser.
- **Browser pages → the agent:** none beyond what any website can do to a browser.
- **People → the browser:** only signed-in humans, through the viewport route (as in Viewports); agent tokens are never accepted there.

**Stated limits** (docs and help line, plain words):
1. **The agent drives a logged-in browser, so it can read what the browser holds, including cookies** (through CDP: `Network.getAllCookies`, agent-browser's `cookies`). Hiding the profile folder only stops copying the files (P1).
2. **Local agents run as the same OS user** and are usually in the `docker` group. They can reach the browser's published port and token file, read the profile folder, or `docker exec` into the browser container, so the takeover cut can't be enforced against them (C2, T-4). A Docker agent can't do any of that.
3. **Anything an agent prepared before a takeover** is not stopped by the cut. For example, a page script it injected, or a local process it detached on a local runtime.
4. **The browser is detectable as automated by sites that look for agent-browser's `Runtime.enable` trace** (deviceandbrowserinfo: isBot true). Cloudflare's managed checkbox fails with agent-browser's own click, so the agent asks for a handoff and a person clicks it. CreepJS rates the container 44% "like-headless" because there's no GPU (D-T4, accepted).
5. **The browser reaches your LAN** like any desktop browser on this computer.
6. **A proxy carries browser traffic only.** The agent's own traffic isn't proxied. The proxy password is a factory secret, and like every secret an agent allowed to edit its own secrets mapping could map it.
7. **Memory:** about 580 MB per awake browser. There's no cap (D-T10).

**Not logged:**
- typed or pasted text;
- the relay's message bodies;
- tokens;
- the proxy password.

Tests check typed and pasted text appear in no event, log line or queue row, as in Viewports.

## 13. Documentation

- **`apps/docs/src/content/docs/self-hosting/viewports.md` → `browser.md`**, "Built-in browser":
  - turning it on (humans only, in settings or a profile);
  - what the agent gets;
  - the lifecycle (sleeping/awake, logins kept, tabs restored);
  - memory per browser (about 580 MB idle) and image size;
  - the proxy (types, the password rule, browser-only, the WebRTC policy);
  - files (read-only workspace, `downloads/`);
  - watch and take over (the kept text, plus tabs, address bar, paste and the Paste button);
  - handoffs (one request, 24 h expiry);
  - the limits of §12, verbatim;
  - "Removed: `register_viewport` and bring-your-own browsers; agents that used Camoufox must log in again".
- **Prerequisites for local agents:** agent-browser `<pin>` on the host (`npm i -g agent-browser@<pin>`) and Docker. Both runtimes need Docker for the browser container.
- **`limitations.md`:** the local-agent limit (§12.2).
- **`images/browser/README.md`:** what's in it, the licences (Debian chromium BSD-3 et al. with source from Debian; tinyproxy GPL-2; nginx BSD-2; fonts OFL/Apache), and the seccomp diff.
- **`images/base/README.md`:** agent-browser moved in; `browser` target removed.
- **Workspace instructions** (`instructions.ts`), for agents with the setting on:
  - "Your browser: agent-browser is already set up to use the factory's browser (AGENT_BROWSER_CDP). Never launch another browser or pass `--headless`."
  - "Files: `upload <path>` takes any path in your workspace; downloads land in `downloads/`."
  - "If agent-browser says 423 Locked, a person has your browser: end your turn; you'll be woken when they hand it back."
  - "If it says 504 Gateway Timeout, your browser is starting (the first start can take a minute while it downloads): try again in a minute."
  - "If it says 502 Bad Gateway, your browser couldn't start: a notice tells you why. Tell your human; don't retry in a loop."
  - "When you need a human at the browser (a sign-in, 2FA, a checkbox that won't take your click), call `request_handoff` and end your turn."

  The `register_viewport` line is removed, and the `request_handoff` line moves under the setting.

## 14. What's removed (PR 4)

- **MCP:** the `register_viewport` tool and its tests.
- **Server:**
  - `apps/server/src/viewports/sources/` (the agent-browser adapter and fixtures);
  - `bridge.ts` (the Docker exec node bridge);
  - `stream.ts`'s upstream handling;
  - the `openViewportStream` function;
  - the D11 same-port checks.
- **DB:** the `agents.viewport_kind`, `viewport_port` and `viewport_registered_at` columns, and the `viewport_registered` event type (one migration). Old `viewport_registered` rows in session_events stay in place and render as an "Shared its browser (old)" quiet row, or are filtered out (the builder picks the cheaper one; no data migration, pre-release).
- **Shared:** `live.viewport` is replaced by `live.browser`; `source` and `page` messages go.
- **Web:** the empty state's "hasn't shared a browser" copy, the Firefox caret note, and #296's paste listener (replaced, §8.5).
- **Images:** the `base` image's `browser` target, its Playwright pins and its CI tags (§3).
- **Docs:** the Viewports page becomes `browser.md`; Camoufox mentions are removed.

## 15. PR split (stacked; each green on its own, with the old viewports working until PR 4, C1)

1. **`feat/browser`: the spec, the plan, the browser image and CI.**
   - `images/browser/` (Dockerfile, `launch.sh`, nginx template, seccomp profile and its generator, smoke test, README).
   - CI build and publish for amd64 and arm64.
   - The `base` change: agent-browser in the base target. The `browser` target stays until PR 4.
   - **Ships:** `ghcr.io/orlevii/open-factory/browser:*`, smoke-tested in CI. No server change.
2. **`feat/browser-2`: the container and the relay.**
   - The Browser setting (schema, humans-only rule, resolution, config restart, env vars) and `BrowserManager`: create/start/sleep/remove, graceful close, network, mounts, `downloads/`, profile folder, boot reconcile, clean shutdown, garbage collection.
   - A **minimal controller** (attach, downloads, `Browser.close`), the `/browser` relay with the token, the cut hooks, the agent-browser check, the instructions lines.
   - **Ships:** an agent with the setting on browses with stock agent-browser. Viewports (`register_viewport`) still works for agents that use it.
3. **`feat/browser-3`: the full controller.**
   - The UA-CH brand list with pipelined auto-attach, the Fetch document rewrite (measured), and the proxy (tinyproxy, `proxy.conf`, the WebRTC policy, the leak checks).
   - **Ships:** the browser presents as Google Chrome, and the proxy works.
4. **`feat/browser-4`: the view, and removing bring-your-own.**
   - The CDP view source (hybrid capture, fan-out, foreground tab, tabs, navigate, CDP input), the takeover cut wired to `ViewportSessions`, Take over starting a sleeping browser.
   - The protocol changes; the web tab strip, address bar, browser state and Browser setting form.
   - All removals (§14), including the `base` image's `browser` target, and `browser.md`.
   - **Ships:** the full Browser view on the built-in browser.
5. **`feat/browser-5`: paste, the phone keyboard and handoffs.**
   - The paste sink, the Paste button, the phone keyboard on a tapped field (decided by the device checks), and the handoff changes (in-place update, no second push, 24 h expiry, migration). The docs pass.
   - **Ships:** everything for the live X check from Or's phone.

After PR 5: the live check, arranged by the CTO. factory-x-manager moves to the built-in browser, logs in to X through a handoff from Or's phone, and uploads a profile image; plus the Mac, iPhone and Android paste checks.

## 16. Test strategy

Each test is named for the behaviour, against a real Postgres (`browser-pg`, port 5471), with only the boundaries faked: Docker (`FakeDocker` gains networks, port bindings and labels), the clock, push, and a **fake CDP browser** (a small WebSocket server that speaks the subset the controller uses and records calls). The full suite runs in CI only.

- **Image (PR 1, CI):** the smoke test (§3); `docker run` with the seccomp profile as a non-root uid; 401 without the token.
- **Config:**
  - the schema accepts and refuses each `server`, `username` and secret form;
  - an agent actor's change to `browser` is refused in agent.yaml and profile.yaml, manage_org included;
  - a human's change applies on the config restart with the env vars added or removed;
  - `create_profile from_agent` by an agent drops `browser`.
- **`BrowserManager`** (fake Docker):
  - the first relay connection creates and starts once (concurrent callers coalesce);
  - hibernate → `Browser.close` then the container exits; with no exit in 5 s → `docker stop` and `browser_close_forced`;
  - stays up while a takeover or an open request holds it;
  - terminate/archive → removed, profile kept;
  - setting off → removed;
  - spec-hash change → recreated on the next start, never while running;
  - a container with a foreign `browser-of` label is never used;
  - boot reconcile, each branch;
  - clean shutdown closes awake browsers except one with an open request.
- **Relay:**
  - no token → 401;
  - a token of an ended process → 401;
  - setting off → 403;
  - any HTTP path → 404;
  - a cut → 423, and open sockets close;
  - restore → upgrades succeed;
  - the process ending (token revoked) closes its sockets;
  - text/binary flags pass through;
  - a start slower than 4 s or a pull → 504; a failed start, unsupported setup or bad proxy secret → 502;
  - no log line carries the token.
- **Controller** (fake CDP):
  - a new target gets the override, child auto-attach and `runIfWaitingForDebugger` sent **without awaiting each other** (a fake target that never answers the override must still be resumed);
  - worker types use `Network.setUserAgentOverride`;
  - the GREASE list for a few majors matches known Chrome lists;
  - `Fetch.requestPaused` for a document with the Chromium-only headers continues with the Chrome list, and one already right continues untouched;
  - no `Runtime.enable`, `Console.*` or `Log.enable` is ever sent (asserted over the recorded calls).
- **View** (fake CDP):
  - no capture with no viewers;
  - screencast → poll at more than 6 fps for 2 s → back to screencast after 3 s identical;
  - fan-out with latest-frame-wins per socket;
  - the foreground tab follows the visible page;
  - `tab_activate`/`tab_close`/`navigate`/`paste` only from the driver;
  - the last tab can't be closed;
  - `navigate` normalisation and refusals;
  - `take_over` on a sleeping browser sends `starting`, starts it, and holds the hibernated agent at once;
  - the cut happens at `pausing` and is restored on every end reason.
- **Handoffs:**
  - a second request to the same person updates the same item, with no second push (`FakePushSender` count) and the item unread again;
  - to a different person, the old item is replaced and the new one pushed;
  - expiry after 24 h (fake clock) resolves `expired`, queues the passive notice, frees hibernation and sleeps the browser;
  - refused with the setting off.
- **Web (Vitest + Testing Library):**
  - **The tab row:** a `<ul>` of text for viewers; tab buttons with a roving tabindex for the driver (←/→, Enter, Delete); no close button on the only tab; positions frozen while the pointer or focus is inside, applied on leave.
  - **The address row:** it selects all on focus; the draft isn't overwritten by `tabs`; Enter sends `navigate` and returns focus to the frame; Esc restores; a bad address shows the popover "Type a web address (http or https)" without moving the frame; ⌘L focuses it.
  - **States:** each §8.3 state's strip word, frame line and Take over state. Sleeping → Take over → "Starting the browser…" with Cancel → driving. `pulling` shows "Downloading the browser (first use)…".
  - **Desktop paste:** the sink holds focus with the frame's name, role description and hint (never `aria-hidden`); the ring follows `focus-within`; a paste sends one `paste` and clears.
  - **The Paste button:** it calls `readText` and sends `paste`. A dismissal does nothing. An unavailable or failed read opens the inline "Paste here" row, which sends one `paste` and collapses to "Pasted · <time>". After `focus{editable: false}` it shows "Tap a text field first, then Paste."
  - **The phone keyboard per platform** (mocked UA and VirtualKeyboard):
    - Android switches `inputmode` only on `focus{editable: true}`.
    - iPhone focuses on touchend only after `hit{editable: true}`, or when no answer has arrived.
    - The toggle's `aria-pressed` follows the keyboard's real state, and a toggle-opened keyboard survives `focus{editable: false}`.
    - The box's `getBoundingClientRect()` is identical with the keyboard up and down.
    - `liftY` follows the rule, and `mapPoint` subtracts it.
  - **The Browser setting form:** the checkbox and its notes; the proxy behind the left rule with one error per rule; the secret check at save; humans only.
  - **The Inbox:** "Updated · <time>", "Expires …" and "Expired · …".
- **Real-browser smoke tests** (`apps/server/src/browser/*.int.test.ts`, like the Docker tests; gated by `FACTORY_BROWSER_TESTS=1` and run in CI by a `browser-int` job with Docker and the built image):
  1. a factory with one agent and the setting on: stock agent-browser connects through the relay, opens a local test page, `tab new <url>` and a click-opened popup both send the Chrome brand list in the **request header** and in JavaScript;
  2. a cut → agent-browser fails with 423 Locked; restore → its next command works;
  3. sleep → wake: a cookie set just before `Browser.close` survives, and the two open tabs are restored;
  4. the view: frames arrive while watched and stop with no viewer; `paste` types into a test field; `navigate` loads a page;
  5. `upload <workspace path>` fills a file input; a download lands in `downloads/`;
  6. the proxy (PR 3): through a local SOCKS5-with-password test proxy in the job, the test page sees the proxy's address, and the password is absent from `docker top`/`ps` output.
- **Manual live checks** (after PR 5, the CTO arranges): the X login through a handoff from Or's phone, the profile-image upload, and paste on a Mac (physical ⌘V), an iPhone and an Android phone.

### Deviations from the task text

- **The cut's "clear error"** (D-T7): agent-browser shows only the status code and its standard text, whatever the relay sends (F3), so the cut answers 423 Locked (its own code; 504 and 502 mean starting and couldn't start). The clear wording is in the agent's instructions and the hand-back notice (T7).
- **The profile path** (D-T5's example `<FACTORY_HOME>/agents/<ref>/browser-profile`): it lives in `<FACTORY_HOME>/state/agents/<ref>/browser-profile`, which is also next to the workspace, deleted with it, and never visible to a Docker agent (T12).
- **"1280x800 for every browser"** (D-T9): read as the virtual screen and window. The page viewport is about 1280×715 under Chromium's toolbar.
- **The proxy password** can't contain `@`, quotes or whitespace (tinyproxy, F10, T4b).
- **"A new request updates the same Inbox item"** (D-T13) holds for a request to the same person. A request to a **different** person replaces the old one and gives the new person their own item and push: one person's item is never reassigned to another.
- **Proxy types** (D-T8, "HTTP, HTTPS or SOCKS5"): `http://` and `socks5://` proxies, HTTPS sites through either; an `https://` proxy address is refused (CPO clarification 13).

## 17. Decisions rated 3 or lower

- **T3 (3): the in-container forwarder is nginx-light with a per-container token,** published on host loopback. The named alternative is Viewports' exec bridge (no port, no secret, more moving parts).
- **T4 / T4b (3): one proxy helper, tinyproxy from Debian,** whenever a proxy is set. Passwords with `@`, quotes or whitespace are refused; gost is the named fallback.
- **T5 (3): the first-request brand fix** is a browser-level `Fetch` intercept of document requests.
- **T11 (3): a committed seccomp profile** (Docker default plus the namespace syscalls); fallback `unconfined`, never `--no-sandbox`.
- **T14 (3): hybrid capture thresholds** (more than 6 fps for 2 s → poll; 3 s identical → screencast), in one constants block.
- **T17, partly (3): "1280x800" read as the screen,** with the viewport about 1280×715; tab ids are CDP targetIds validated against the page list.
- **T20 (2): the phone keyboard mechanism** (CPO clarification 12):
  - Android uses `inputmode` switching on a confirmed field.
  - iPhone uses a touchstart isolated-world hit-test with focus on touchend, and the flash only when the answer is late; focus-in-tap with blur is the iPhone-only fallback.
  - The stream never resizes; the content pans locally above the keyboard.
  - Measured on real devices in PR 5.
- **T21 (3): the proxy password follows the existing secrets model:** the factory never hands it to the agent, but an agent that can edit its own secrets mapping could map it. Documented, and the general fix is filed as its own issue.
- **T25 (3): a secret rotated to a bad value** fails the next start (502, a notice, a config issue); one value rule shared by the save check and the start.
- **T19 (3): the agent-browser check never fails a start;** missing or a different version leaves a passive notice with the install hint.

## 18. Left to the builder

- The exact capture thresholds within §7.2's bounds.
- The coalescing of `ensureAwake` and the start's polling interval.
- How the fake CDP browser is structured.
- Whether old `viewport_registered` rows render or are filtered (§14).
- The workflow layout for publishing two images (one workflow with a matrix, or a sibling).
- The tab strip's overflow details and the phone tab sheet, within the designer's review.

## 19. Revisions

- 2026-12-04 (PR 3, Task 3.2): §5.1 records the document rewrite's measured cost (about 5–6 ms per document) and the subresource check (they carry the Chrome list; the pattern stays Document-only). No decision changed.
- 2026-12-04 (before PR 4): a dropped controller with the container exited is `sleeping`, not `unreachable` (§4.1, §5.4).
- 2026-12-04 (PR 2, Task 2.6): boot leaves browser containers of unknown agents alone, as agent containers do (two factories can share a Docker host); no factory-scoped label (a reversible deviation; follow-up: #302).
- 2026-12-04 (plan review, proxy): relay codes 423 (cut) / 504 (starting) / 502 (couldn't start) with one instructions line each; handoff expiry derived from `updated_at`/`created_at`; the proxy secret counted by `usedBy` with one value rule at save and at start; a proxy change is a graceful sleep; no image user; two Deviations added.
- 2026-12-04 (plan): profiles copy `browser` at create/spawn (no read-time inheritance); real-browser tests are `*.int.test.ts`; the container user's wording; `https://` proxy servers refused (CPO clarification 13).
- 2026-12-04: design review folded in (§8 rewritten: B1–B11, N1–N13, amendments A1–A12); protocol `browser.pulling`/`reason`, `error{start_failed}`, a takeover's start waits for a pull and can be cancelled.
- 2026-12-04: builder check folded in (base:browser removal moved to PR 4; handoff same-person update vs different-person replace; the Origin + token gate on Docker Desktop; label prefix; reserved names in `secrets:`; the listener's upgrade path). CPO clarification 12 (phone keyboard, no stream jump).
- 2026-12-04: first version. Probes F1–F11, CPO rulings P1–P11, CTO steers C1–C4, owner-proxy T1–T19 folded in.
