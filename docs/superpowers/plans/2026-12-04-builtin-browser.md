# Built-in browser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One factory-managed, headful Debian Chromium per agent, in its own container. Agents drive it with stock agent-browser through a token-checked relay that a takeover cuts. People watch and drive it through the factory's own CDP view. It replaces Viewports' bring-your-own browsers.

**Architecture:**
- A new `apps/server/src/browser/` module owns everything about the browser:
  - `BrowserManager`: containers, lifecycle, the cut;
  - `BrowserController`: one CDP connection per awake browser, for the brand list, downloads, tabs, capture and input;
  - the `/browser` relay on the agent listener;
  - the CDP view source behind the existing viewport route.
- The runtime only calls hooks.
- The web reuses the `ViewportProvider` compound parts, swapping the page line for a browser plate (tab row, address row, frame).

**Tech Stack:** TypeScript (Node 24, Fastify, `ws`, dockerode via `DockerClient`), Drizzle/Postgres, Zod in `packages/shared`, React + Vite + Testing Library, Vitest, Docker (Debian bookworm `chromium`, Xvfb, nginx-light, tinyproxy), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-04-builtin-browser.md` (read it alongside; § numbers below are the spec's). Baseline: `docs/superpowers/specs/2026-12-03-viewport.md` (Viewports).

## Open questions (the spec looked wrong against the code)

1. **§9 "Resolution: the profile's value applies when the agent's agent.yaml omits `browser`".** Profiles are copy-only in the code (`apps/server/src/agents/profile-copy.ts`; AGENTS.md: "Creating an agent copies its profile into the agent's own config"). There is no inherit-at-read layer from profiles, only kits. **This plan follows the code:** `browser` in profile.yaml is copied into the new agent's agent.yaml at create/spawn, as `image` is, and the effective value is the agent's own. Kits don't carry `browser`. Ask the tech lead if inheritance was meant.
2. **§16 names the real-browser tests `*.live.test.ts`.** The repo already uses `.live.test.ts` for "live state" runtime tests (`agent-runtime.live.test.ts`), and gates Docker tests as `*.int.test.ts` behind an env flag (`docker.int.test.ts`, `FACTORY_DOCKER_TESTS=1`). **This plan names them `apps/server/src/browser/*.int.test.ts`, gated by `FACTORY_BROWSER_TESTS=1`** (plan call). The content is as §16 lists.
3. **§4.4 "User: host uid:gid, as Docker agents".** Docker agents set no `User`: they start as root and remap through `HOST_UID`/`HOST_GID` in `images/base/entrypoint.sh`. The spec's T23 decision (run directly as uid:gid, all capabilities dropped) is kept. Only the "as Docker agents" wording is wrong.

## How to run

- **Worktree:** `/home/ubuntu/projects/open-factory/.worktrees/browser`. PR branches are `feat/browser`, `feat/browser-2` … `feat/browser-5`, each branched off the previous one.
- **Test Postgres** (once): `docker run -d --name browser-pg -e POSTGRES_PASSWORD=password -p 5471:5432 postgres:18`.
- **Every server test command** pins it:
  `DATABASE_URL=postgres://postgres:password@localhost:5471/factory pnpm vitest run <files>`
  (`createMigratedTestDatabase` copies per-test databases on that server). Never port 5432: it's live.
- **Never the full suite** (2 vCPUs). Name the changed test files and their callers' test files.
- **Typecheck, scoped:** `pnpm --filter @open-factory/server exec tsc --noEmit --checkers 1`, the same for `@open-factory/shared`, `@open-factory/web` and `@open-factory/db`.
- **Lint, scoped:** `pnpm exec biome check <changed paths>`.
- **Migrations:** `pnpm db:generate` after a schema change; commit the generated SQL and `meta/`.
- **Smoke runs:** `PORT=3171` (the agent listener defaults to 3172) with `FACTORY_HOME=$(mktemp -d)` and the pinned `DATABASE_URL`. Never 3000 or 3001.
- **Real-browser tests:** `FACTORY_BROWSER_TESTS=1 FACTORY_BROWSER_IMAGE=open-factory-browser:test DATABASE_URL=… pnpm vitest run apps/server/src/browser/browser.int.test.ts`, after `docker build -t open-factory-browser:test images/browser`.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "…"`. The author is Or Levi, with no Co-Authored-By trailer.
- Never force-push.

## Global Constraints

- Chromium is Debian bookworm's `chromium` package. Never Google Chrome or Chrome for Testing; no node, Playwright or agent-browser in the browser image.
- It runs headful under Xvfb, screen `1280x800x24`, window `1280,800` maximised. No automation flags, never `--no-sandbox`, never `--headless`.
- The factory's CDP connection never sends `Runtime.enable`, `Console.*`, `Log.enable` or `Debugger.*`. Page reads go through `Page.createIsolatedWorld` plus `Runtime.evaluate{contextId}` only.
- Per-target controller commands are sent pipelined, never awaiting one before the next (T6).
- The proxy password never appears in Chromium's flags, `ps`, the environment, an event or a log line. It lives only in `browser-run/proxy.conf` (0600).
- Typed and pasted text is never logged or stored.
- The relay never logs message bodies or tokens.
- Labels use the code's prefix: `io.open-factory.browser-of`, `io.open-factory.spec-hash`, `io.open-factory.image-id`.
- The container name is `open-factory-browser-<ref>` and the network `open-factory-browser` (`com.docker.network.bridge.enable_icc=false`).
- The forwarder listens on `0.0.0.0:9410` in the container and is published to host `127.0.0.1:0`. Chromium's CDP is on container `127.0.0.1:9222`.
- Agent env: `AGENT_BROWSER_CDP=ws://<host>:<agentPort>/browser` and `AGENT_BROWSER_CDP_HEADERS={"Authorization":"Bearer <process MCP token>"}`.
- The profile is `<FACTORY_HOME>/state/agents/<ref>/browser-profile`; run files are `<FACTORY_HOME>/state/agents/<ref>/browser-run/` (0700, files 0600). Downloads go to `<workdir>/downloads`.
- Timings: `ensureAwake` polls every 50 ms, bounded at 4 s for the agent's relay. The graceful close waits ≤ 5 s for exit, then `docker stop`.
- UI copy says "sign in / sign-ins", never "logins". Validation errors are ≤ 40 characters.
- Protocol caps: `paste.text` ≤ 10 000; `navigate.url` ≤ 2048; `tabs` ≤ 50 entries; URL ≤ 2048 and title ≤ 512 per tab.
- No backward compatibility, no data migration (AGENTS.md). Each schema change is one generated migration.

## Review Focus

1. **A browser that dies mid-drive** (Chromium crashes, or the agent closes the last tab) must show the driven-with-no-source state, keep Hand back working, and never wedge `ViewportSessions`. A drop whose container exited reads `sleeping`, one whose container still runs `unreachable` (spec §4.1). → Task 4.4, test "a controller drop while driving sends browser{unreachable} and Hand back still ends the takeover" (the container still running).
2. **Two starts racing.** The agent's relay connect and a person's Take over arrive within the same second on a sleeping browser: one container start, both get the same endpoint, no "container name in use" error. → Task 2.4, test "concurrent ensureAwake from the relay and a takeover start one container".
3. **A server restart while a handoff request is open:** the browser keeps running, the controller reattaches lazily, and the view shows Awake (not Sleeping) on the first watcher. → Task 2.6, test "boot keeps an open-request agent's running browser and the first viewer attaches".
4. **A hostile page URL or title** (bidi overrides, 10 000-character titles, `javascript:` hrefs from redirects) reaching the tab row and the address bar. → Task 4.3 (server caps), test "tabs cuts url and title to the caps and drops entries past 50"; Task 4.7 (web), test "a title with RLO renders inside a bidi isolate and the host is shown as xn--".
5. **An agent hammering the relay while cut** (a background script retrying every 10 ms) must stay cheap: no `ensureAwake`, no Docker calls, 423 before any upstream work. → Task 2.7, test "a cut agent's upgrades get 503 without calling ensureAwake".

---

# PR 1: `feat/browser`, the spec, the plan, the browser image and CI

Ships `ghcr.io/orlevii/open-factory/browser:*`, smoke-tested in CI, and agent-browser in the base image. No server change. Old viewports untouched (the base `browser` target stays until PR 4).

### Task 1.1: The browser image and its launcher

**Files:**
- Create: `images/browser/Dockerfile`, `images/browser/launch.sh`, `images/browser/nginx.conf.template`, `images/browser/README.md`
- Create: `images/browser/test/smoke.sh`, `images/browser/test/cdp.mjs` (a dependency-free WebSocket CDP client using Node 24's global `WebSocket`, run on the CI host, not in the image)

**Interfaces:**
- Produces:
  - **Image contract:** entrypoint `tini -- /usr/local/bin/launch.sh`.
  - **Mounts:** `/profile` (rw), `/run/browser/token` (ro, required), `/run/browser/proxy.conf` (ro, optional).
  - **Env:** `TZ`, `LANG`, `BROWSER_PROXY=1` (set by the factory when `proxy.conf` is mounted; plan call, so the launcher doesn't guess from file presence alone).
  - **Port:** 9410 (the forwarder).
  - **Exit:** code 0 when Chromium exits.

- [ ] **Step 1: Write `images/browser/test/smoke.sh <image>`.** It fails until the image exists. Checks, in order, each printing `ok <name>` or exiting non-zero:
  - `run_as 4242:4242`: a uid with no passwd entry, plus `--security-opt seccomp=images/browser/seccomp/chromium.json --cap-drop ALL --security-opt no-new-privileges --init --shm-size 1g -p 127.0.0.1::9410` and a temp token file mounted at `/run/browser/token`.
  - `curl` without the token → `401`.
  - `GET /json/version` with the token reports a `Browser` that starts with `Chrome/` and has a `webSocketDebuggerUrl`.
  - `node images/browser/test/cdp.mjs <port> <token> load about:blank` → prints `loaded`.
  - `node … close` (`Browser.close`), then `docker wait` returns `0` within 5 s.
  - Repeat the run with `501:20` (Mac-style).
- [ ] **Step 2: Run** `images/browser/test/smoke.sh open-factory-browser:test`. Expected: it fails (no image).
- [ ] **Step 3: Write the Dockerfile** per §3.
  - `FROM debian:bookworm-slim`.
  - One apt layer for `ca-certificates tini xvfb xauth fonts-liberation fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji fonts-dejavu fonts-freefont-ttf nginx-light tinyproxy`, then a separate layer for `chromium` (the ~500 MB layer, last, so font bumps don't re-download it).
  - no `useradd` (the container always runs as the host uid; add a user only if the arbitrary-uid smoke test shows Chromium needs one); `mkdir -p /profile /tmp/home && chmod 1777 /profile /tmp/home`; `ENV HOME=/tmp/home DISPLAY=:99`; `EXPOSE 9410`; `ENTRYPOINT ["tini","--","/usr/local/bin/launch.sh"]`.
- [ ] **Step 4: Write `launch.sh` (POSIX sh, `set -eu`)** per §3:
  1. Remove `/profile/Singleton*`, `/tmp/.X99-lock` and `/tmp/.X11-unix/X99`.
  2. Start `Xvfb :99 -screen 0 1280x800x24 -nolisten tcp &` and wait until `/tmp/.X11-unix/X99` exists (poll every 50 ms, give up after 5 s with exit 1).
  3. Render the token into `/tmp/nginx.conf` with `sed` from the template, then `nginx -c /tmp/nginx.conf &`.
  4. If `BROWSER_PROXY=1`: `tinyproxy -c /run/browser/proxy.conf` (it daemonises).
  5. `exec chromium --user-data-dir=/profile --remote-debugging-port=9222 --no-first-run --no-default-browser-check --window-position=0,0 --window-size=1280,800 --start-maximized --restore-last-session --lang="${LANG%%.*}"`, adding `--proxy-server=http://127.0.0.1:8118 --force-webrtc-ip-handling-policy=disable_non_proxied_udp` when `BROWSER_PROXY=1`.
  - The token never goes on a command line: `sed` reads it from the file, through a variable.
- [ ] **Step 5: Write `nginx.conf.template`** from the probe (spec §6.3):
  - `daemon off` is not used (nginx backgrounds itself);
  - the pid, temp paths and error log under `/tmp`; `access_log off`;
  - a `map $http_upgrade $conn`;
  - `if ($http_authorization != "Bearer __TOKEN__") { return 401; }`;
  - `proxy_pass http://127.0.0.1:9222`, `proxy_http_version 1.1`, `Host 127.0.0.1:9222`, `Upgrade`/`Connection` passed, `Authorization ""`;
  - read and send timeouts `1d`.
- [ ] **Step 6: Build and run the smoke test.**
  Run: `docker build -t open-factory-browser:test images/browser && images/browser/test/smoke.sh open-factory-browser:test`
  Expected: every `ok …` line, exit 0. **Verify item (T23):** record in spec §3 "User" that uid 4242 (no passwd) and 501 started. If Chromium refuses with no passwd entry, set `--user-data-dir` plus `HOME` (already set) and retry. If it still fails, add a writable `/etc/passwd` entry from the launcher (`echo "browser:x:$(id -u):$(id -g)::/tmp/home:/bin/sh" >> /etc/passwd` with `/etc/passwd` made group-writable in the image), and record that.
- [ ] **Step 7: Write `README.md`:** contents, licences (§13), the mounts and env contract above, how to run it by hand, and the seccomp diff pointer.
- [ ] **Step 8: Commit** `feat(browser): the browser image and its launcher`.

### Task 1.2: The seccomp profile and its generator (T11)

**Files:**
- Create: `images/browser/seccomp/upstream-default.json` (pinned copy of moby's `profiles/seccomp/default.json`, with the commit noted in the generator)
- Create: `images/browser/seccomp/generate.sh`, `images/browser/seccomp/diff.json`, `images/browser/seccomp/chromium.json` (generated, committed)

**Interfaces:**
- Produces: `images/browser/seccomp/chromium.json`, read by the server in PR 2 (`browser/seccomp.ts` embeds it at build time with `readFileSync(new URL(…))`; plan call: the server package copies it in `build.mjs`, like other assets).

- [ ] **Step 1: Write `generate.sh`.** It runs `jq` over `upstream-default.json` plus `diff.json` and writes `chromium.json`, deterministic and sorted. `diff.json` adds an `ALLOW` rule for `clone`, `clone3`, `unshare`, `setns` without the default's namespace-flag argument filters, and `chroot` (Chromium's sandbox), each with a `"comment"` saying why.
- [ ] **Step 2: Run** `images/browser/seccomp/generate.sh && git diff --exit-code images/browser/seccomp/chromium.json`. Expected: no diff on a second run.
- [ ] **Step 3: Verify item (T11), AppArmor.** Run the smoke test on an Ubuntu host with `sysctl kernel.apparmor_restrict_unprivileged_userns` = 1. GitHub's `ubuntu-24.04` runner has it; Task 1.3's CI job is that run.
  - If Chromium's sandbox fails there (the smoke test's page load fails, and `docker logs` shows `No usable sandbox`), the fallback is a host-class switch in PR 2: `seccomp=unconfined` plus an AppArmor note in `browser.md`. Record the result in spec §4.4. Never `--no-sandbox`.
  - **Mac:** one manual run of `smoke.sh` on Docker Desktop for Mac by whoever has one (the CTO arranges). Record the result, or "unverified", in spec §4.4.
- [ ] **Step 4: Commit** `feat(browser): seccomp profile for Chromium's sandbox`.

### Task 1.3: CI for the browser image, and agent-browser in base

**Files:**
- Create: `.github/workflows/browser-image.yml`, `.github/workflows/browser-image-build.yml`
- Modify: `.github/workflows/base-image-merge.yml` (add input `image`, default `ghcr.io/orlevii/open-factory/base`, replacing the hard-coded `IMAGE` env)
- Modify: `images/base/Dockerfile` (move the `npm i -g --ignore-scripts "agent-browser@${AGENT_BROWSER_VERSION}"` block from the `browser` stage into `base`; the `browser` stage keeps only Chromium, until PR 4)
- Modify: `images/base/test/smoke.sh` (assert `agent-browser --version` equals `images/base/agent-browser-version`), `images/base/README.md`

**Interfaces:**
- Produces: tags `ghcr.io/orlevii/open-factory/browser:latest`, `:sha-<short>`, and `:X.Y.Z` on a `browser-vX.Y.Z` git tag; `FACTORY_BROWSER_IMAGE`'s default in PR 2 is `ghcr.io/orlevii/open-factory/browser:latest`.

- [ ] **Step 1: Write `browser-image-build.yml`** (reusable, a matrix over amd64 and arm64 runners, as `base-image-build.yml`):
  - build with load, run `images/browser/test/smoke.sh`, `shellcheck images/browser/launch.sh images/browser/test/smoke.sh images/browser/seccomp/generate.sh`, and `generate.sh && git diff --exit-code`;
  - push by digest only when publishing.
- [ ] **Step 2: Write `browser-image.yml`:**
  - triggers: a push to main on `images/browser/**` or the workflow files, tags `browser-v[0-9]+.[0-9]+.[0-9]+`, PRs on the same paths, the weekly schedule, and dispatch;
  - then `browser-image-build.yml`, then `base-image-merge.yml` with `image: ghcr.io/orlevii/open-factory/browser`, `prefix: ""`, `latest: latest`.
- [ ] **Step 3: Base changes.**
  - Move agent-browser into `base` and extend `images/base/test/smoke.sh`.
  - Pass `agent_browser_version` to the base build (it's already resolved in `base-image.yml`).
- [ ] **Step 4: Push** the branch and check that both workflows' PR runs pass:
  - Run: `gh pr checks 301 --watch`. Expected: `Browser image` and `Base image` green.
  - The `ubuntu-24.04` smoke run is the AppArmor verification for Task 1.2.
- [ ] **Step 5: Commit** `ci(browser): build, smoke and publish the browser image; agent-browser in base`.

### Task 1.4: The plan, and PR 1's docs

- [ ] **Step 1:** This plan is committed at `docs/superpowers/plans/2026-12-04-builtin-browser.md`.
- [ ] **Step 2:** Update PR #301's body Changes to list the image, the CI and the base change. Mark it ready for review only when the CTO says so.

---

# PR 2: `feat/browser-2`, the container, the relay and the setting

Ships: an agent with `browser.enabled: true` browses with stock agent-browser through the factory's browser. No view and no brand list yet. `register_viewport` still works.

### Task 2.1: The Browser setting schema, humans-only rule and env names

**Files:**
- Modify: `packages/shared/src/profiles.ts` (`profileYamlShape.browser`, `profileConfigSchema.browser`)
- Modify: `packages/shared/src/agent-config.ts` (`agentYamlSchema.browser`, carried in the transform)
- Create: `packages/shared/src/browser-config.ts` (the schema and `normalizeBrowserUrl`, used by PR 4 too)
- Modify: `packages/shared/src/agent-policy.ts` (the message for `browser`; agents already can't write it, since it isn't in `AGENT_EDITABLE`)
- Modify: `apps/server/src/agents/config-validate.ts` (the custom message; `AGENT_BROWSER_CDP`/`_HEADERS` reserved through `isFactoryEnvName`/`isReservedEnvName`)
- Modify: `apps/server/src/profiles/profile-index.ts` (or the `fromAgent` copy path: an agent actor's `create_profile from_agent` drops `browser`)
- Modify: `apps/server/src/mcp/tools/org-tools.ts` (the `write_profile_file` description: "runtime, image, permission mode and the Browser setting are for humans")
- Test: `packages/shared/src/browser-config.test.ts`, `apps/server/src/agents/config-validate.test.ts`, `apps/server/src/agents/config-service.db.test.ts`, `apps/server/src/mcp/tools/org-tools.profiles.db.test.ts`

**Interfaces:**
- Produces:
```ts
// packages/shared/src/browser-config.ts
export const browserProxySchema: z.ZodType<{ server: string; username?: string; password?: string }>;
export const browserYamlSchema: z.ZodType<{ enabled?: boolean; proxy?: BrowserProxyYaml }>; // strict, snake_case as written
export type BrowserConfig = { enabled: boolean; proxy?: { scheme: "http" | "https" | "socks5"; host: string; port: number; username?: string; password?: string /* secret NAME */ } };
export const PROXY_PASSWORD_REFUSED = "The proxy password can't contain @, quotes or spaces";
export function proxyPasswordValueOk(value: string): boolean; // no @, ", ', or /\s/
export function normalizeBrowserUrl(input: string): { ok: true; url: string } | { ok: false };
// AgentYaml / ProfileConfig gain `browser?: BrowserConfig`
```

- [ ] **Step 1: Write the failing tests** (`browser-config.test.ts`, `test.each`):
  - `server` accepts `socks5://p.example.com:1080` and `http://10.0.0.2:3128`; `https://p.example.com:443` is refused with "Use http:// or socks5:// for now" (CPO clarification 13).
  - It refuses, each with its message: `ftp://x:1` → "Use http:// or socks5://"; `https://x:1` → "Use http:// or socks5:// for now"; `socks5://x` → "Add a port, like :1080"; `http://u:p@x:1` → "Put the username in its own field"; `http://x:1/path` and `http://x:1?q` → "Remove the path".
  - `username` refuses `a@b`, `a:b`, `a b`, `a"b` → "No @, :, quotes or spaces".
  - `proxyPasswordValueOk("p@ss")` is false, `("s3:cr#t!")` true, `("a b")` false.
  - `normalizeBrowserUrl`: `" example.com "` → `https://example.com/`, `http://a.b/c` → itself, and `javascript:alert(1)`, `file:///etc/passwd`, `chrome://settings`, `data:text/html,x`, `about:blank`, `view-source:https://a` and `cats near me` → `{ok: false}`.
- [ ] **Step 2: Run** `DATABASE_URL=… pnpm vitest run packages/shared/src/browser-config.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `browser-config.ts`** and wire `browser` into both yaml schemas and transforms (`browser: { enabled: y.browser?.enabled ?? false, ...proxy }`). For `normalizeBrowserUrl`: trim; prefix `https://` when there's no `scheme:`; `new URL`; accept only `http:`/`https:` with a non-empty hostname containing no spaces.
- [ ] **Step 4: Write the failing server tests:**
  - "an agent actor's change to `browser.enabled` in its agent.yaml is refused with 'The Browser setting is for humans.'" (manage_org agent included);
  - the same for `browser.proxy` and for profile.yaml through `write_profile_file`;
  - "a human's change to browser saves";
  - "env `AGENT_BROWSER_CDP` and secrets `AGENT_BROWSER_CDP_HEADERS` are refused as set by the factory";
  - "an agent's `create_profile from_agent` copy has no browser key".
- [ ] **Step 5: Implement.** The message comes from the existing frozen-key refusal path in `validateConfigWrite` (add `browser` to the frozen list next to `runtime`/`image`/`permission_mode` with its own message); add the two names to the factory env set.
- [ ] **Step 6: Run the test files** listed in Files (with `DATABASE_URL`) and the shared and server typechecks. Expected: PASS.
- [ ] **Step 7: Commit** `feat(browser): the Browser setting in agent.yaml and profiles, humans only`.

### Task 2.2: Docker client additions and the fake

**Files:**
- Modify: `apps/server/src/runtime/docker/client.ts`, `apps/server/src/runtime/docker/testing/fake-docker.ts`
- Test: `apps/server/src/runtime/docker/containers.test.ts` (fake parity only where behaviour is new)

**Interfaces:**
- Produces (on `DockerClient`):
```ts
ensureNetwork(name: string, opts: { iccOff: true }): Promise<void>;      // create if missing; never recreate
hostPort(containerId: string, containerPort: "9410/tcp"): Promise<number | undefined>; // from inspect NetworkSettings.Ports
info(): Promise<{ rootless: boolean }>;                                  // SecurityOptions contains "name=rootless"
wait(containerId: string, timeoutMs: number): Promise<"exited" | "timeout">;
```
  `FakeDocker` gains: a networks map, per-container published ports (a new random port on each `start`, F7), `info` and `wait`, and records create options for assertions.

- [ ] **Step 1: Write the failing fake-backed test** "hostPort reads the port published after each start, and it changes across starts".
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement** the four methods on the real client (dockerode `createNetwork` with `Options: {"com.docker.network.bridge.enable_icc": "false"}`, `inspect`, `info`, `wait` raced against a timer) and on the fake.
- [ ] **Step 4: Run** `pnpm vitest run apps/server/src/runtime/docker/containers.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(docker): networks, published ports, info and wait for browser containers`.

### Task 2.3: Supported setups and the container spec

**Files:**
- Create: `apps/server/src/browser/support.ts`, `apps/server/src/browser/spec.ts`, `apps/server/src/browser/seccomp.ts`
- Modify: `apps/server/src/config.ts` (`FACTORY_BROWSER_IMAGE`, default `ghcr.io/orlevii/open-factory/browser:latest`), `apps/server/src/workspace/paths.ts` (`browserProfileDir(home, ref)`, `browserRunDir(home, ref)`)
- Test: `apps/server/src/browser/support.test.ts`, `apps/server/src/browser/spec.test.ts`

**Interfaces:**
- Produces:
```ts
// support.ts — the one rule (T22, T23)
export type Unsupported = "rootless" | "remote" | "root";
export async function browserSupport(d: { docker: Pick<DockerClient,"info">; env: NodeJS.ProcessEnv; uid: number }): Promise<{ ok: true } | { ok: false; reason: Unsupported }>;
export const UNSUPPORTED_NOTICE = "The built-in browser needs Docker on this computer, not rootless or remote, and a factory not running as root.";
// spec.ts
export const BROWSER_NETWORK = "open-factory-browser";
export const browserContainerName = (ref: string) => `open-factory-browser-${ref}`;
export const LABEL_BROWSER_OF = "io.open-factory.browser-of";
export function browserCreateOptions(i: { ref: string; agentId: string; imageId: string; workdir: string; profileDir: string; runDir: string; uid: number; gid: number; tz: string; lang: string; proxy?: { type: "http" | "socks5" } }): { options: ContainerCreateOptions; specHash: string };
```

- [ ] **Step 1: Write the failing tests.**
  - `support.test.ts` (`test.each`):
    - `info.rootless` → `rootless`;
    - `DOCKER_HOST=tcp://h:2375` and `ssh://u@h` → `remote`;
    - `unix:///var/run/docker.sock`, `npipe:////./pipe/docker_engine` or unset → ok;
    - uid 0 → `root`, checked before Docker is asked.
  - `spec.test.ts`:
    - "the spec mounts the profile rw at /profile, the workdir ro at its own path, workdir/downloads rw, the run dir ro at /run/browser, and nothing else";
    - "it runs as uid:gid with CapDrop ALL, no-new-privileges and the chromium seccomp JSON";
    - "it publishes 9410 on 127.0.0.1 only";
    - "the spec hash changes with the image id, the proxy type and the seccomp profile, and not with the token or the proxy password";
    - "`BROWSER_PROXY=1` only with a proxy";
    - "no label is io.open-factory.agent-id" (so agent-container reconcile never touches it).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `seccomp.ts` exports the profile JSON string (copied into the server bundle by `apps/server/build.mjs`). `browserCreateOptions` follows §4.4: `HostConfig.NetworkMode = BROWSER_NETWORK`, `ShmSize = 1 GiB`, `PortBindings {"9410/tcp": [{HostIp: "127.0.0.1", HostPort: "0"}]}`, env `TZ`, `LANG`, `HOME=/tmp/home` (+ `BROWSER_PROXY=1`); the hash is sha256 over the JSON of the hashed fields.
- [ ] **Step 4: Run** both test files. Expected: PASS.
- [ ] **Step 5: Commit** `feat(browser): supported setups and the browser container spec`.

### Task 2.4: `BrowserManager`: ensureAwake, sleep, remove

**Files:**
- Create: `apps/server/src/browser/manager.ts`, `apps/server/src/browser/forwarder-token.ts`, `apps/server/src/browser/testing/fake-cdp.ts`
- Test: `apps/server/src/browser/manager.test.ts`

**Interfaces:**
- Consumes: Task 2.2's client, Task 2.3's spec and support.
- Produces:
```ts
export type BrowserState = "off" | "unsupported" | "sleeping" | "starting" | "awake" | "unreachable";
export type BrowserEndpoint = { port: number; token: string; wsPath: string /* /devtools/browser/<id> */ };
export type SleepReason = "hibernated" | "takeover_ended" | "request_resolved" | "shutdown" | "boot";
export type RemoveReason = "ended" | "setting_off" | "boot";
export interface BrowserHolds { agentAwake(agentId: string): boolean; takenOver(agentId: string): boolean; requestOpen(agentId: string): boolean; }
export class BrowserManager {
  constructor(d: { docker: DockerClient; config: Pick<Config,"factoryHome"|"browserImage"|"factoryTimezone">; uid: number; gid: number; holds: BrowserHolds; agentOf(agentId: string): Promise<{ ref: string; workdir: string; browser: BrowserConfig } | undefined>; secrets: { valueOf(name: string): Promise<string | undefined> }; log: FastifyBaseLogger; clock?: SessionClock; startBoundMs?: number /* 4000 */ });
  ensureAwake(agentId: string, why: "agent" | "takeover"): Promise<BrowserEndpoint>; // coalesced per agent; "agent" bounded at startBoundMs, "takeover" waits for a pull
  reevaluate(agentId: string): Promise<void>;   // sleeps when no hold remains (spec §4.2)
  sleep(agentId: string, why: SleepReason): Promise<boolean>;
  remove(agentId: string, why: RemoveReason): Promise<void>;
  cut(agentId: string): void; restore(agentId: string): void; isCut(agentId: string): boolean;
  state(agentId: string): BrowserState;
  onChange(listener: (agentId: string, s: { state: BrowserState; pulling?: true; reason?: Unsupported }) => void): () => void;
  controller(agentId: string): BrowserController | undefined;  // Task 2.5
}
export class BrowserStartError extends Error { code: "unsupported" | "start_timeout" | "start_failed" | "foreign_container"; }
```
  `fake-cdp.ts`: `createFakeCdpBrowser()` returns `{ port, token, calls: {method, params, sessionId?}[], targets, attachTarget(), openPopup(), closeTarget(), setVisible(targetId), failNext(method), neverAnswer(method) }`. It's a `ws` server that serves `/json/version` (with the token check) and the browser WebSocket, speaks `Target.*`, `Emulation.*`, `Network.setUserAgentOverride`, `Fetch.*`, `Browser.*`, `Page.*`, `Input.*` and `Runtime.evaluate`, and records every call. `FakeDocker` "starts" a container by pointing `hostPort` at the fake CDP's port.

- [ ] **Step 1: Write the failing tests** (fake Docker, fake CDP, fake clock):
  - "the first ensureAwake creates the network, the container and the downloads folder, starts it, polls /json/version and resolves the endpoint";
  - "concurrent ensureAwake from the relay and a takeover start one container" (Review Focus 2);
  - "ensureAwake on a stopped container starts it and reads the new host port";
  - "a container whose spec hash differs is recreated only while stopped; a running one is reused";
  - "a container whose browser-of label isn't the agent's is never started: BrowserStartError foreign_container";
  - "an 'agent' start slower than 4 s rejects start_timeout; a 'takeover' start keeps waiting while the image pulls and reports pulling";
  - "sleep sends Browser.close and the container exits; with no exit in 5 s it runs docker stop and logs browser_close_forced with the agent id only";
  - "reevaluate sleeps when no hold remains and keeps it awake while takenOver or requestOpen";
  - "remove closes gracefully, removes the container and leaves the profile folder";
  - "unsupported setups never touch Docker and report state unsupported with the reason";
  - "the forwarder token file is rewritten (0600) before every start and never logged".
- [ ] **Step 2: Run** `DATABASE_URL=… pnpm vitest run apps/server/src/browser/manager.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `manager.ts`:**
  - Per-agent entry `{ state, start?: Promise<BrowserEndpoint>, endpoint?, cut: boolean }`.
  - A start: `browserSupport` → resolve the image id (pull if missing, setting `pulling`) → `ensureNetwork` → write the token (`forwarder-token.ts`: `randomBytes(32).toString("base64url")`, written with `mode 0o600` in a `0o700` dir) and `proxy.conf` (Task 3.3 fills it; until then none) → find/create/recreate the container → start → `hostPort` → poll `/json/version` every 50 ms → attach the controller (Task 2.5) → `awake`.
  - The graceful close: `controller.close()` (`Browser.close`), `docker.wait(id, 5000)`, then `docker.stop(id, 10)` on timeout.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(browser): BrowserManager lifecycle (lazy start, graceful close, remove)`.

### Task 2.5: The minimal controller

**Files:**
- Create: `apps/server/src/browser/controller.ts`, `apps/server/src/browser/cdp-client.ts`
- Test: `apps/server/src/browser/controller.test.ts`

**Interfaces:**
- Produces:
```ts
// cdp-client.ts: one ws to the forwarder, flat sessions
export class CdpClient {
  static connect(e: BrowserEndpoint): Promise<CdpClient>;
  send<T = unknown>(method: string, params?: object, sessionId?: string): Promise<T>; // rejects on error or close
  on(event: string, fn: (params: any, sessionId?: string) => void): () => void;
  onClose(fn: () => void): () => void;
  close(): void;
}
export const FORBIDDEN_METHODS: readonly string[]; // Runtime.enable, Console.enable, Log.enable, Debugger.enable — send() throws on these
// controller.ts
export class BrowserController {
  static attach(e: BrowserEndpoint, o: { downloadsDir: string; log: FastifyBaseLogger }): Promise<BrowserController>;
  close(): Promise<void>;                   // Browser.close
  onDrop(fn: () => void): () => void;       // the connection ended without close()
  readonly cdp: CdpClient;                  // PR 3 and PR 4 build on it
}
```

- [ ] **Step 1: Write the failing tests** (fake CDP):
  - "attach sets Browser.setDownloadBehavior allow with the agent's downloads path";
  - "send refuses Runtime.enable, Console.enable, Log.enable and Debugger.enable without writing to the socket";
  - "a dropped connection fires onDrop; BrowserManager then closes the agent's relay sockets, reports unreachable while the container runs, and reconnects only on the next ensureAwake" (T15; no retry loop: assert no second connect within 30 s of fake time). With the container exited, the drop reads `sleeping` (spec §4.1, Task 3.1b).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** `CdpClient` keys request ids per connection, keeps the text frame flag, and sets `perMessageDeflate: false`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(browser): the browser controller's CDP connection, downloads and drop handling`.

### Task 2.6: Runtime hooks, shutdown and boot reconcile

**Files:**
- Modify: `apps/server/src/agents/agent-runtime.ts`: `RuntimeDeps.browser?: BrowserPort`. Calls go in:
  - `onExited` (after the hibernated transition) → `reevaluate`;
  - the takeover listener emit (next to `takeoverListeners`, line ~1966) → `cut` on a defined state, `restore` + `reevaluate` on undefined;
  - `endTakeoverForEnd`/archive/terminate → `remove(…, "ended")`;
  - the handoff open/resolve (`handoffChanged`) → `reevaluate`.
- Create: `apps/server/src/browser/reconcile.ts`
- Modify: `apps/server/src/app.ts` (build one `BrowserManager`; pass `holds` from `runtimes` and `HandoffService`; call `reconcileBrowsers` at boot after the takeover reconcile; close awake browsers in the shutdown path after agents hibernate)
- Test: `apps/server/src/agents/agent-runtime.takeover.test.ts`, `apps/server/src/browser/reconcile.test.ts`

**Interfaces:**
- Produces:
```ts
export type BrowserPort = Pick<BrowserManager, "reevaluate" | "remove" | "cut" | "restore">;
export async function reconcileBrowsers(d: { docker: DockerClient; manager: BrowserManager; agents: { stateOf(agentId: string): Promise<"live" | "ended" | "unknown">; browserOn(agentId: string): Promise<boolean>; requestOpen(agentId: string): Promise<boolean> } }): Promise<void>;
export async function closeBrowsersForShutdown(manager: BrowserManager, requestOpen: (id: string) => boolean): Promise<void>;
```

- [ ] **Step 1: Write the failing tests:**
  - "a takeover entering pausing cuts the agent's browser, and its end restores it on every reason (handed_back, cancelled, idle, disconnected, server_restart, agent_ended, stop_failed)" (`test.each`);
  - "the agent's process exiting reevaluates the browser";
  - "terminate and archive remove the browser container";
  - reconcile, one test per §4.6 branch: unknown/ended/setting-off → close and remove, profile kept; open request → left running; otherwise close and stop;
  - "boot keeps an open-request agent's running browser and the first viewer attaches" (Review Focus 3);
  - "a clean shutdown closes awake browsers except one with an open request".
- [ ] **Step 2: Run** `DATABASE_URL=… pnpm vitest run apps/server/src/agents/agent-runtime.takeover.test.ts apps/server/src/browser/reconcile.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the hooks as listed. Each is fire-and-forget, with a logged failure (`{agent, code}`) so the runtime never waits on Docker inside its job, except `cut`, which is synchronous and in-memory.
- [ ] **Step 4: Run.** Expected: PASS. Also run `apps/server/src/agents/agent-runtime.lifecycle.test.ts` and `agent-runtime.terminate.test.ts` (callers).
- [ ] **Step 5: Commit** `feat(browser): runtime hooks, shutdown close and boot reconcile`.

### Task 2.7: The `/browser` relay on the agent listener

**Files:**
- Create: `apps/server/src/browser/relay.ts`
- Modify: `apps/server/src/mcp/listener.ts` (an `upgrade` handler on each instance's `server`, delegating to the relay; `AgentListenerInput.relay?: BrowserRelay`)
- Modify: `apps/server/src/mcp/tokens.ts` (`onRevoke(fn: (agentId: string) => void): () => void`)
- Test: `apps/server/src/browser/relay.test.ts`, `apps/server/src/mcp/tokens.test.ts`

**Interfaces:**
- Produces:
```ts
export class BrowserRelay {
  constructor(d: { tokens: AgentTokens; isEnded(agentId: string): Promise<boolean>; browserOn(agentId: string): Promise<boolean>; manager: BrowserManager; log: FastifyBaseLogger });
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void; // path /browser only, else 404
  closeAgent(agentId: string): void;  // one registry shared across listener instances
}
export const CLIENT_MAX_PAYLOAD = 16 * 1024 * 1024;
export const UPSTREAM_MAX_PAYLOAD = 256 * 1024 * 1024;
```

- [ ] **Step 1: Write the failing tests** (a real listener on port 0, fake CDP behind the fake manager):
  - "an upgrade without a token gets 401; a token of an ended process gets 401";
  - "the Browser setting off gets 403";
  - "GET /browser without an upgrade and GET /json/version get 404";
  - "a request with an Origin header is refused 403 before the token check";
  - "a cut agent's upgrades get 423 Locked without calling ensureAwake" (Review Focus 5);
  - "cut closes the agent's open relay sockets; restore lets the next upgrade through";
  - "the process ending (token revoked) closes its sockets";
  - "text and binary frames pass through with their flag";
  - "a start slower than 4 s, or waiting for an image pull, answers 504";
  - "a failed start, an unsupported setup and a proxy secret with a bad value answer 502";
  - each status code is from one `relayStatus(reason)` function (spec §6.4).
  - "no log line contains the token" (capture the logger stream, as `helpers.ts` `logStream` does).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The source and Origin checks reuse the listener's hooks' logic (exported `allowed`); the token is `bearer(req.headers.authorization)` → `tokens.verify`. Then `manager.ensureAwake(agentId, "agent")` → `wss.handleUpgrade` → upstream `ws://127.0.0.1:<port><wsPath>` with `Authorization: Bearer <forwarder token>`. Pipe both ways with `{ binary: isBinary }`.
- [ ] **Step 4: Run.** Expected: PASS. Also `apps/server/src/mcp/listener.test.ts`.
- [ ] **Step 5: Commit** `feat(browser): the token-checked /browser relay with cut and restore`.

### Task 2.8: Agent env, the agent-browser check and the instructions lines

**Files:**
- Modify: `apps/server/src/agents/runtime-spec.ts` (`buildAgentEnv` gains `browser?: { cdpUrl: string }` and adds both variables), `apps/server/src/agents/start.ts` (pass it when `config.browser.enabled`; local `ws://127.0.0.1:${agentPort}/browser`, Docker `${agentUrl.replace(/^http/, "ws")}/browser`)
- Create: `apps/server/src/browser/agent-browser-check.ts`
- Modify: `apps/server/src/workspace/instructions.ts` (the §13 lines when `browser` is on; keep the `register_viewport` line until PR 4)
- Modify: `apps/server/src/agents/notices.ts` (`browser_tool_missing` passive notice; `browser_unsupported` passive notice)
- Test: `apps/server/src/agents/start.test.ts` or the existing start test file, `apps/server/src/browser/agent-browser-check.test.ts`, `apps/server/src/workspace/instructions.test.ts`

**Interfaces:**
- Produces:
```ts
export async function checkAgentBrowser(run: (bin: string, args: string[]) => Promise<{ code: number; stdout: string }>, pin: string): Promise<{ ok: true } | { ok: false; found?: string }>;
export const agentBrowserNotice = (r: { found?: string }, pin: string) =>
  `agent-browser ${r.found ? `${r.found} is installed` : "isn't installed"}; the factory expects ${pin}. Install it with \`npm i -g agent-browser@${pin}\`.`;
```
  The pin is read from `images/base/agent-browser-version`, bundled by `build.mjs` as a constant (plan call).

- [ ] **Step 1: Write the failing tests:**
  - "with browser on, a local agent's env has AGENT_BROWSER_CDP=ws://127.0.0.1:<agentPort>/browser and the headers with its token; a Docker agent's uses the agentUrl host";
  - "with browser off, neither variable is set";
  - "a missing agent-browser starts the agent and queues one passive notice with the install hint" (T19, never fails the start);
  - "a different version starts and queues the notice naming both versions";
  - "the matching version queues nothing";
  - "instructions with browser on include the 423, 504 and 502 lines and the upload/downloads line".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** The check runs only for local agents with the setting on, before launch, and queues the notice through the existing passive-notice path.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(browser): agent env, the agent-browser check and instructions`.

### Task 2.9: Real-browser smoke tests (part 1) and the CI job

**Files:**
- Create: `apps/server/src/browser/browser.int.test.ts` (gated `FACTORY_BROWSER_TESTS=1`)
- Create: `apps/server/src/browser/testing/test-pages.ts` (a tiny HTTP server on the host serving a cookie page, a file input page, a download, and `/headers` echoing `sec-ch-ua`; the container reaches it via the browser network's gateway, plan call)
- Modify: `.github/workflows/ci.yml` (job `browser-int`: Postgres service, `docker build -t open-factory-browser:test images/browser`, `npm i -g agent-browser@$(cat images/base/agent-browser-version)`, then run the file with the env flags)

- [ ] **Step 1: Write the tests** (§16 items 2, 3 and 5 now; 1, 4 and 6 in PRs 3–4):
  - "stock agent-browser connects through the relay and opens the test page";
  - "a cut makes agent-browser fail with 423 Locked, and after restore its next command works";
  - "sleep → wake keeps a cookie set just before Browser.close, and restores both open tabs" — **verify item (T8): also after `docker stop`** (a second case). If the restore after `docker stop` is partial, write the observed result into spec §5.5 (accepted by spec);
  - "upload <workspace path> fills a file input; a download lands in downloads/".
- [ ] **Step 2: Run** locally with the env flags. Expected: PASS. Push; check `browser-int` is green in CI.
- [ ] **Step 3: Docker Desktop for Mac check (§6.2).** Whoever has a Mac runs this file once. Record the result or "unverified" in spec §6.2.
- [ ] **Step 4: Commit** `test(browser): real-browser smoke tests for the relay, the cut, sleep and files`.

### Task 2.10: PR 2 docs

**Files:**
- Create: `apps/docs/src/content/docs/self-hosting/browser.md` (turning it on, what the agent gets, lifecycle, memory and image size, files, supported setups (only verified ones), prerequisites for local agents, limits §12 items 1, 2, 5 and 7). The Viewports page stays until PR 4.

- [ ] **Step 1: Write the page.** Check its links with `pnpm --filter docs build` if that script exists (otherwise skip).
- [ ] **Step 2: Commit** `docs(browser): the built-in browser page (setup, lifecycle, limits)`.

---

# PR 3: `feat/browser-3`, the full controller and the proxy

Ships: the browser presents as Google Chrome on every target and request, and the optional proxy works.

### Task 3.1: The brand list with pipelined auto-attach

**Files:**
- Create: `apps/server/src/browser/brands.ts`
- Modify: `apps/server/src/browser/controller.ts`
- Test: `apps/server/src/browser/brands.test.ts`, `apps/server/src/browser/controller.test.ts`

**Interfaces:**
- Produces:
```ts
export type UaMetadata = { brands: {brand:string;version:string}[]; fullVersionList: {brand:string;version:string}[]; platform: "Linux"; platformVersion: ""; architecture: "x86" | "arm"; model: ""; mobile: false; bitness: "64"; wow64: false };
export function chromeMetadata(fullVersion: string, arch: "x86" | "arm"): UaMetadata; // GREASE per §5.1
export function brandHeader(list: {brand:string;version:string}[]): string;          // `"B";v="1", …`
```

- [ ] **Step 1: Write the failing tests:**
  - `chromeMetadata("158.0.8127.107","x86").brands` deep-equals real Chrome 158's list (copy the expected array from HANDOFF/T-6's measured header), and three more majors (156, 157, 159) each match the algorithm's grease char, version and order;
  - controller: "a new target gets the override, child auto-attach and runIfWaitingForDebugger sent without awaiting each other" — the fake CDP `neverAnswer("Emulation.setUserAgentOverride")`, and `Runtime.runIfWaitingForDebugger` must still be recorded for that session;
  - "worker targets use Network.setUserAgentOverride";
  - "existing targets are attached at controller start";
  - "no forbidden method is ever sent" (scan `calls`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** On attach: browser-level `Target.setAutoAttach{autoAttach: true, waitForDebuggerOnStart: true, flatten: true}`. On `Target.attachedToTarget`: `Promise.allSettled([override, childAutoAttach, waiting ? run : null])`; a rejected override is logged with `{agent, targetType}`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(browser): Chrome's brand list on every target, pipelined`.

### Task 3.2: The document request rewrite

**Files:**
- Modify: `apps/server/src/browser/controller.ts`
- Test: `apps/server/src/browser/controller.test.ts`, `apps/server/src/browser/browser.int.test.ts`

- [ ] **Step 1: Write the failing tests:**
  - "a paused document request with the Chromium-only sec-ch-ua continues with the Chrome list in sec-ch-ua and sec-ch-ua-full-version-list";
  - "one already right continues with no headers param";
  - "Fetch.enable patterns are Document at the Request stage only".
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS.
- [ ] **Step 3: Verify items (§5.1, T5)** in `browser.int.test.ts`:
  - **§16 item 1:** "tab new <url> and a click-opened popup send the Chrome brand list in the request header and in JavaScript".
  - **Subresources:** the test page loads `/headers.js?sub=1` from its first document; assert its `sec-ch-ua` has "Google Chrome". If it doesn't, widen the pattern to all resource types, re-measure, and record it in spec §5.1.
  - **Cost:** time 50 navigations to a local page with and without the rewrite (median `Page.loadEventFired` delta) and write the number into spec §5.1.
- [ ] **Step 4: Commit** `feat(browser): rewrite brand headers on document requests (first-request fix)`.

### Task 3.3: The proxy

**Files:**
- Create: `apps/server/src/browser/proxy-conf.ts`
- Modify: `apps/server/src/browser/manager.ts` (write `proxy.conf`, pass `proxy.type` to the spec), `apps/server/src/agents/config-service.ts` (the save-time secret value check, `PROXY_PASSWORD_REFUSED`, on the password path), the config restart path (a proxy change → a graceful `sleep`: every start rewrites `proxy.conf`, and the spec hash recreates the container when the proxy's type changes; one mechanism)
- Test: `apps/server/src/browser/proxy-conf.test.ts`, `apps/server/src/agents/config-service.db.test.ts`, `apps/server/src/browser/browser.int.test.ts`

**Interfaces:**
- Produces:
```ts
export function renderProxyConf(p: { scheme: "http" | "socks5"; host: string; port: number; username?: string; password?: string }): string;
/** The one rule for a proxy password value (`@`, quotes, whitespace refused); the save-time check and renderProxyConf both call it. */
export function proxyPasswordProblem(value: string): string | undefined;
```

- [ ] **Step 1: Write the failing tests:**
  - "renderProxyConf writes Port 8118, Listen 127.0.0.1, and `upstream socks5 alice:s3:cr#t@p.example.com:1080`";
  - "no credentials → `upstream http p:3128`";
  - "a password with @ throws PROXY_PASSWORD_REFUSED" (through `proxyPasswordProblem`);
  - "a secret rotated to a value with @ after saving: the next start fails with relay 502, a `browser_start_failed` passive notice, and a config issue on browser.proxy.password";
  - "secretService.usedBy and profiles.usingSecret list an agent and a profile whose browser.proxy.password names the secret; deleting it warns as for other uses" (proxy review B4).
  - "saving a proxy whose secret value has @ is refused on browser.proxy.password with 'This secret has @, quotes or spaces'";
  - "proxy.conf is 0600 and the password appears in no log line and in no container env or Cmd" (inspect the fake create options).
  - `https://` servers: tinyproxy's `upstream http` doesn't speak TLS to the parent. Refused at save with "Use http:// or socks5:// for now" (CPO clarification 13: v1 is `http://` and `socks5://` only; no gost).
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS.
- [ ] **Step 3: Verify items (§10)** in `browser.int.test.ts` (§16 item 6): a SOCKS5-with-password test proxy (`microsocks` in a container on **its own** network, published on the host and reached through the browser network's gateway, as the test pages are: the browser network has inter-container traffic off, and a user's proxy is outside it anyway) →
  - the test page's echoed client address is the proxy container's;
  - `docker top` and `/proc/*/cmdline` in the browser container don't contain the password;
  - `RTCPeerConnection` candidate gathering on the test page yields no host candidate;
  - name resolution happens at the proxy: the test page is reached by a hostname only the proxy's resolver knows (an `--add-host` on the proxy container).

  Record the leak results in spec §10.
- [ ] **Step 4: Commit** `feat(browser): optional proxy through tinyproxy in the browser container`.

### Task 3.4: PR 3 docs

- [ ] **Step 1:** `browser.md` gains: the proxy (types, the password rule, browser-only, the WebRTC policy, the secrets-model sentence, #299), and limits 4 and 6.
- [ ] **Step 2: Commit** `docs(browser): proxy and detection limits`.

---

# PR 4: `feat/browser-4`, the view and removing bring-your-own

Ships: the full Browser view on the built-in browser. `register_viewport`, the stream relay, the exec bridge, the viewport columns and `base:browser` are gone.

### Task 4.1: Protocol changes

**Files:**
- Modify: `packages/shared/src/viewport.ts`, `packages/shared/src/agents.ts` (`live.browser`), `packages/shared/src/status.ts` if it reads `viewport`
- Test: `packages/shared/src/viewport.test.ts`

**Interfaces:**
- Produces (Zod, strict):
```ts
// server → client
{ type: "tabs", tabs: { id: string; url: string /*≤2048*/; title: string /*≤512*/ }[] /*≤50*/, active: string | null }
{ type: "browser", state: "unsupported" | "sleeping" | "starting" | "awake" | "unreachable", pulling?: true, reason?: "rootless" | "remote" | "root" }
{ type: "focus", editable: boolean, rect?: { x: number; y: number; width: number; height: number } } // frame px
{ type: "hit", editable: boolean }
// error codes gain: "last_tab" | "bad_url" | "start_failed"
// client → server
{ type: "tab_activate", id: string } | { type: "tab_close", id: string } | { type: "navigate", url: string /*≤2048*/ }
| { type: "paste", text: string /*≤10000*/ } | { type: "hit", x: number; y: number }
// removed: "page", "source"
// live: browser: z.object({ state: browserStateSchema }).nullable().optional()  — replaces `viewport`
```

- [ ] **Step 1: Write the failing schema tests:**
  - "paste over 10 000 characters is refused";
  - "tabs with 51 entries is refused";
  - "navigate over 2048 is refused";
  - "an unknown field on tab_activate is refused (strict)".
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS.
- [ ] **Step 3: Commit** `feat(viewport): protocol for tabs, browser state, navigate, paste and hit-tests`.

### Task 4.2: Capture (hybrid, fan-out)

**Files:**
- Create: `apps/server/src/browser/capture.ts`
- Test: `apps/server/src/browser/capture.test.ts`

**Interfaces:**
- Produces:
```ts
export const CAPTURE = {
  // From T-5/T-6 at 1280x800: screencast 2–3% static, 112% busy; polling 4 fps 29–35%, 8 fps 37–42%.
  busyFps: 6, busyForMs: 2000, quietForMs: 3000, captureTimeoutMs: 2000,
  jpegQuality: 70, maxWidth: 1280, maxHeight: 800, defaultFps: { desktop: 8, phone: 5 },
} as const;
export class Capture {
  constructor(d: { cdp: CdpClient; clock: SessionClock; log: FastifyBaseLogger });
  setTarget(sessionId: string): void;      // the foreground tab's session
  addViewer(v: { send(f: { seq: number; jpeg: string; width: number; height: number }): void; maxFps: number }): ViewerTap;
  // ViewerTap: { ack(seq: number): void; setMaxFps(n: number): void; remove(): void }
}
```

- [ ] **Step 1: Write the failing tests** (fake CDP, fake clock):
  - "no viewers → no startScreencast";
  - "the first viewer starts the screencast and each frame is acked at once";
  - "more than 6 fps for 2 s stops the screencast and polls captureScreenshot at the highest viewer maxFps";
  - "3 s of identical polled frames goes back to the screencast";
  - "a capture that times out is skipped and the next one runs";
  - "a slow viewer that hasn't acked gets only the newest frame when it acks; a fast viewer gets every frame";
  - "the last viewer leaving stops all capture";
  - "setTarget moves the capture and sets Emulation.setFocusEmulationEnabled on the new session".
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS.
- [ ] **Step 3: Commit** `feat(browser): hybrid capture fanned out to viewers`.

### Task 4.3: Tabs, the foreground tab and page reads

**Files:**
- Create: `apps/server/src/browser/tabs.ts`, `apps/server/src/browser/page-read.ts`
- Test: `apps/server/src/browser/tabs.test.ts`, `apps/server/src/browser/page-read.test.ts`

**Interfaces:**
- Produces:
```ts
export class Tabs {
  constructor(d: { cdp: CdpClient; clock: SessionClock; read: PageRead });
  watch(onChange: (t: { tabs: { id: string; url: string; title: string }[]; active: string | null; activeSession?: string }) => void): () => void; // 1 s visibility poll only while watched
  activate(targetId: string): Promise<void>; // Target.activateTarget; throws NotATab
  close(targetId: string): Promise<void>;    // throws LastTab, NotATab
  navigate(url: string): Promise<void>;      // normalizeBrowserUrl; throws BadUrl; Page.navigate on active
}
export class PageRead {               // isolated world per frame, cached by frameId
  visibility(sessionId: string): Promise<"visible" | "hidden">;
  focused(sessionId: string): Promise<{ editable: boolean; rect?: Rect }>;      // walks open shadow roots; iframes via their session; unanswered iframe ⇒ editable
  hit(sessionId: string, x: number, y: number): Promise<{ editable: boolean }>;
}
```

- [ ] **Step 1: Write the failing tests:**
  - "tabs cuts url and title to the caps and drops entries past 50" (Review Focus 4);
  - "the active tab is the visible page, re-read on target events";
  - "visibility is polled every second only while watched";
  - "activate an id not in the list throws NotATab";
  - "closing the only page throws LastTab without calling closeTarget";
  - "navigate('javascript:x') throws BadUrl";
  - "page reads use Page.createIsolatedWorld + Runtime.evaluate{contextId} and never Runtime.enable";
  - "focused reports editable for an input inside an open shadow root";
  - "an iframe whose session doesn't answer within 50 ms counts as editable".
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS. The isolated-world expressions are constants in `page-read.ts`, taking only numbers as arguments (built with `JSON.stringify` of numbers, never page strings).
- [ ] **Step 3: Commit** `feat(browser): tabs, the foreground tab and isolated-world page reads`.

### Task 4.4: The CDP view source in the viewport route, and Take over starting a sleeping browser

**Files:**
- Create: `apps/server/src/browser/view.ts` (per-agent view: `Capture`, `Tabs`, input mapping)
- Create: `apps/server/src/browser/input.ts` (mouse/key → `Input.dispatch*`, frame px → CSS px, `windowsVirtualKeyCode` table)
- Modify: `apps/server/src/viewports/route.ts` (replace the upstream/source path with `view.ts`; `findViewport` → 404 unless `browser.enabled`; on open send `browser{state}` and, when awake, `tabs`; `ack` → `ViewerTap.ack`; `config` → `setMaxFps`)
- Modify: `apps/server/src/viewports/sessions.ts` (`take_over` on a sleeping browser: send `browser{starting}` → `manager.ensureAwake(agentId, "takeover")` → proceed; `hand_back` while starting cancels; a failed start → `error{start_failed}` + ends as `cancelled`; driver-only `tab_activate`/`tab_close`/`navigate`/`paste`/`hit`)
- Test: `apps/server/src/viewports/route.test.ts`, `apps/server/src/viewports/sessions.test.ts`, `apps/server/src/browser/input.test.ts`

**Interfaces:**
- Consumes: Tasks 4.1–4.3, `BrowserManager.controller/onChange/ensureAwake`.
- Produces: `ViewerHandle.sendInput` now takes `ViewportInput | BrowserCommand`, with `type BrowserCommand = Extract<ViewportClientMessage, {type: "tab_activate" | "tab_close" | "navigate" | "paste" | "hit"}>`.

- [ ] **Step 1: Write the failing tests:**
  - "opening a viewer socket on a sleeping browser sends browser{sleeping} and starts nothing";
  - "take_over on a sleeping browser sends starting, starts it, and a hibernated agent is held at once (driving)";
  - "hand_back while starting cancels with reason cancelled";
  - "a failed start sends error{start_failed} and ends the takeover as cancelled";
  - "tab_activate/tab_close/navigate/paste from a viewer get not_driver";
  - "paste runs one Input.insertText and the text is in no log line";
  - "a key with modifiers carries the bitmask on every Input.dispatchKeyEvent";
  - "mouse x/y in frame px map to CSS px through the frame metadata";
  - "a controller drop while driving sends browser{unreachable} and Hand back still ends the takeover" (Review Focus 1; the container still running);
  - "the route 404s for an agent with the Browser setting off".
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS.
- [ ] **Step 3: Verify item (§8.4 shortcuts, design N7)** in `browser.int.test.ts`: dispatch ⌘T, ⌘W, ⌘N, Ctrl+Tab and F6 through `Input.dispatchKeyEvent` and assert the page target count and the active tab don't change. Any that act on Chromium's UI go into a client-side drop list in Task 4.8 (`DROPPED_SHORTCUTS`); record which in spec §8.4.
- [ ] **Step 4:** `browser.int.test.ts` §16 item 4: frames arrive while watched and stop with no viewer; paste types into a test field; navigate loads a page.
- [ ] **Step 5: Commit** `feat(browser): the CDP view behind the viewport route; Take over starts a sleeping browser`.

### Task 4.5: Removing bring-your-own

**Files:**
- Delete: `apps/server/src/mcp/tools/register-viewport.ts` and its test, `apps/server/src/viewports/sources/`, `apps/server/src/viewports/bridge.ts` and its test, `apps/server/src/viewports/stream.ts` and its test, `apps/server/src/viewports/store.ts` (the viewport columns' store), `apps/server/src/viewports/testing/fake-stream.ts`
- Modify: `packages/db/src/schema/agents.ts` (drop `viewport_kind`, `viewport_port`, `viewport_registered_at` and their check), `packages/shared/src/events.ts` (drop `viewport_registered`; old rows: the Session view filters unknown types already, so plan call: filter, no render), `apps/server/src/viewports/handoffs.ts` (refusal → the Browser setting, P5), `apps/server/src/workspace/instructions.ts` (drop the `register_viewport` line; the `request_handoff` line moves under the setting), `apps/server/src/agents/live-state.ts` (`live.browser` from `BrowserManager.onChange`), `images/base/Dockerfile` + `images/base/playwright-*` + `.github/workflows/base-image*.yml` (delete the `browser` target, its Playwright pins and its tags), `apps/web` callers of `viewport`
- Create: the migration via `pnpm db:generate`
- Test: `apps/server/src/mcp/tools/request-handoff.db.test.ts`, `apps/server/src/agents/live-state.test.ts`

- [ ] **Step 1: Write the failing tests:**
  - "request_handoff with the Browser setting off is refused with 'Turn on the Browser setting first: a human can do it in your settings.'";
  - "live.browser follows BrowserManager state changes and is null with the setting off".
- [ ] **Step 2: Delete and modify as listed; generate the migration.**
  Run: `pnpm db:generate` → one new `packages/db/migrations/00NN_*.sql` dropping the three columns.
- [ ] **Step 3: Run** the two test files, plus `grep -rn "register_viewport\|viewportPort\|agentBrowserSource\|openViewportStream" apps packages` (expected: no hits), plus every typecheck.
- [ ] **Step 4: Commit** `refactor(browser): remove bring-your-own viewports, Camoufox and base:browser`.

### Task 4.6: Web: browser state and the plate layout

**Files:**
- Modify: `apps/web/src/features/viewport/viewport-context.tsx`:
  - `ViewportState.source` → `browser: { state: BrowserState | "connecting" | "reconnecting"; pulling?: boolean; reason?: Unsupported }`;
  - `page` → `tabs: { tabs: Tab[]; active: string | null } | undefined`;
  - actions gain `activateTab(id)`, `closeTab(id)`, `navigate(url)`, `paste(text)`, `hit(x, y)`;
  - `meta` gains `addressRef`.
- Modify: `apps/web/src/features/viewport/use-viewport-socket.ts` (`apply` for `tabs`, `browser`, `focus`, `hit`, the new error codes)
- Create: `apps/web/src/features/viewport/browser-plate.tsx` (`Plate`: chrome bar slot plus frame), `apps/web/src/features/viewport/frame-states.tsx` (one small component per §8.3 state: `SleepingFrame`, `StartingFrame`, `UnreachableFrame`, `UnsupportedFrame`; no boolean props)
- Modify: `apps/web/src/features/viewport/browser-view.tsx` (the order request line → strip → help → plate; the setting-off empty state with **Open configuration**), `strip-states.tsx` (strip words; Take over enabled while sleeping/unreachable, held while unsupported; "Starting the browser…" with Cancel and the elapsed time; "Downloading the browser (first use)…"; the viewer line "<name> is taking over · starting the browser"; crimson "Couldn't start the browser. Try again."), `index.ts` (`Viewport.Plate`, `Viewport.Tabs`, `Viewport.Address`; remove `PageLine`)
- Delete: `apps/web/src/features/viewport/page-line.tsx` (its `splitHost` moves to `address-row.tsx`)
- Test: `apps/web/src/features/viewport/strip.test.tsx`, `viewport.test.tsx`

- [ ] **Step 1: Write the failing tests** (Testing Library, roles and names):
  - each §8.3 row's strip word, frame line and Take over state (`test.each` over the states);
  - "sleeping → Take over → 'Starting the browser…' with Cancel → driving";
  - "pulling shows 'Downloading the browser (first use)…'";
  - "the setting-off state shows 'Turn on the Browser setting in its configuration.' and an Open configuration link to the Browser section";
  - "the plate keeps its chrome bar height with no browser" (the bar is rendered with its height class in every state).
- [ ] **Step 2: Run** `pnpm vitest run apps/web/src/features/viewport/strip.test.tsx apps/web/src/features/viewport/viewport.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep the provider as the only place that knows the socket (composition: `state`/`actions`/`meta`). Each state is its own component chosen by `browser.state`, never a boolean prop.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): browser states and the browser plate`.

### Task 4.7: Web: the tab row and the address row

**Files:**
- Create: `apps/web/src/features/viewport/tab-row.tsx` (`ViewerTabs`, `DriverTabs`, `PhoneTabs` with the drawer), `apps/web/src/features/viewport/address-row.tsx` (`AddressDisplay`, `AddressEdit`, `PhoneAddress`), `apps/web/src/features/viewport/use-frozen-list.ts`
- Test: `apps/web/src/features/viewport/tab-row.test.tsx`, `address-row.test.tsx`

**Interfaces:**
- Produces: `useFrozenList<T extends {id: string}>(items: T[], frozen: boolean): (T | {id: string; empty: true})[]`. While `frozen`, the order and slots stay put, and closed items keep an empty slot; the new order applies when `frozen` turns false.

- [ ] **Step 1: Write the failing tests:**
  - viewers see `<ul aria-label="<agent>'s tabs">` with `aria-current` on the active item and no buttons;
  - the driver gets one Tab stop; ←/→ move; Enter activates (`activateTab`); Delete closes (`closeTab`);
  - the only tab has no close button;
  - while the pointer is over the row, a new tab inserted mid-list doesn't move existing tabs, and the order applies on pointerleave;
  - an empty title shows the host; `about:blank` shows "New tab";
  - more than 50 tabs ends with "+N more" text;
  - address: focus selects all; a `tabs` update while focused doesn't change the field; Enter sends `navigate` and focus returns to the frame; Esc restores;
  - "cats near me" shows the popover "Type a web address (http or https)" with `role="alert"`, and the frame's `getBoundingClientRect` is unchanged;
  - ⌘L in the frame focuses the address field and sends no key;
  - "a title with RLO renders inside a bidi isolate and the host is shown as xn--" (Review Focus 4);
  - phone: "3 tabs" opens the "Tabs" drawer; a row press activates and closes it; × keeps it open.
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS. Use the shared `normalizeBrowserUrl` from `@open-factory/shared/browser-config` (a direct import, not the barrel).
- [ ] **Step 3: Commit** `feat(web): tab row and address row`.

### Task 4.8: Web: the Browser setting form, Agent details, help line, DESIGN.md and docs

**Files:**
- Create: `apps/web/src/features/config/browser-section.tsx` (the checkbox, note, unsupported issue, proxy disclosure behind the left rule, server/username fields, secret Combobox with inline create, Remove proxy)
- Modify: `apps/web/src/features/config/config-form.tsx` (mount the section for agents), `apps/web/src/features/profiles/profile-editor.tsx` (the Configuration tab), the Agent details panel (the Browser `<dt>/<dd>` row with links), `apps/web/src/features/viewport/help-line.tsx` (§8.8 copy, `VIEWPORT_DOCS_URL` → `browser.md#limits`), `DESIGN.md` (A1–A5, A9–A12)
- Modify: `apps/docs/.../browser.md` (watch and take over, tabs, address bar, the §12 limits verbatim, "Removed: register_viewport …"); delete `viewports.md`; update `limitations.md` and the docs sidebar
- Test: `apps/web/src/features/config/browser-section.test.tsx`, `apps/web/src/test/agent-config-page.test.tsx`

- [ ] **Step 1: Write the failing tests:**
  - the checkbox labelled "Browser" and its note; turning it off shows "Its browser closes. Its sign-ins are kept for when you turn it back on.";
  - "Add a proxy" opens the fields; each server rule shows its one error;
  - a secret with @ shows "This secret has @, quotes or spaces" from the server's save response;
  - the unsupported note shows in warning tone;
  - the Agent details row reads Awake / Sleeping / … and links;
  - an agent viewer (not a human) never sees the section (as the existing humans-only fields are tested).
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS.
- [ ] **Step 3: Screenshots** for the designer (`pnpm shots` if it covers the agent pages; otherwise the existing shots script with a new scenario):
  - each §8.3 state;
  - 1 and 12 tabs;
  - a 50-character non-Latin title;
  - the setting form with and without a proxy;
  - the Agent details row.

  Send them to the tech lead for the designer.
- [ ] **Step 4: Commit** `feat(web): the Browser setting, Agent details row, help line, DESIGN.md and docs`.

---

# PR 5: `feat/browser-5`, paste, the phone keyboard and handoffs

Ships: everything for the live X check from Or's phone.

### Task 5.1: Handoffs, in-place update and 24 h expiry

**Files:**
- Modify: `packages/db/src/schema/agents.ts` (`handoff_requests`: `updated_at timestamptz`, and the resolution check gains `'expired'`; expiry is derived, not stored: `coalesce(updated_at, created_at) + HANDOFF_TTL`, with `HANDOFF_TTL = 24 h` one constant in `packages/shared`); generate the migration
- Modify: `apps/server/src/viewports/handoffs.ts`:
  - `request`: the same user → update the row (reason, `updated_at = now`) and the message body in place, mark the item unread, no push; a different user → today's replace;
  - `expireDue(now)`: open rows where `coalesce(updated_at, created_at) + HANDOFF_TTL <= now` (no index: the table is tiny) → resolve `expired`, mark the item read, queue the passive notice.
- Modify: the push trigger for `handoff_requested` (skip on an update), `apps/server/src/agents/notices.ts` (`handoff_expired`: "Your request to <name> to take over your browser expired after 24 hours. Ask again if you still need it."), the scheduler tick (call `expireDue` every minute; plan call: the existing scheduler tick)
- Modify: web Inbox pane and row (`Updated · <time>`, `Expires <clock time>`, `Expired · <time>` with no buttons, the row's "· Expired")
- Test: `apps/server/src/mcp/tools/request-handoff.db.test.ts`, `apps/server/src/routes/inbox.test.ts`, `apps/web/src/test/…inbox…` (the existing handoff pane test file)

**Interfaces:**
- Produces:
```sql
ALTER TABLE handoff_requests ADD COLUMN updated_at timestamptz;
-- check: resolution IS NULL OR resolution IN ('handed_back','replaced','agent_ended','expired')
```

- [ ] **Step 1: Write the failing tests:**
  - "a second request to the same person updates the same row and Inbox item, marks it unread, and sends no second push" (`FakePushSender` count stays 1);
  - "a takeover's requestId still points at the updated row";
  - "a request to a different person replaces the old one (its item read) and pushes the new person";
  - "after 24 h (fake clock) the request resolves expired, its item is read, the agent gets the passive notice, and the agent may hibernate";
  - "an expiry during a takeover doesn't end the takeover";
  - web: "the pane shows 'Expires at 11:51' today and 'Expired · 11:51' with no buttons when expired".
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS.
- [ ] **Step 3: Commit** `feat(handoff): one request per person updated in place, and 24 h expiry`.

### Task 5.2: Desktop paste sink

**Files:**
- Create: `apps/web/src/features/viewport/paste-sink.tsx`
- Modify: `apps/web/src/features/viewport/frame.tsx` (the ring → `focus-within`; the box's tabindex focuses the sink), `apps/web/src/features/viewport/desktop-input.tsx` (keys from the sink's events; delete #296's document-level paste listener and the lift/re-press)
- Test: `apps/web/src/features/viewport/desktop-input.test.tsx`

- [ ] **Step 1: Write the failing tests:**
  - "while driving with fine pointer, focusing the frame focuses a textarea named '<agent>'s browser' with roledescription 'remote browser', never aria-hidden";
  - "the ring class applies while the sink has focus (focus-within)";
  - "a paste event sends one paste{text} and clears the field";
  - "a paste over 10 000 sends the first 10 000 and shows 'Pasted the first 10,000 characters'";
  - "keys typed into the sink still go out as key messages, and nothing is typed into the textarea's value".
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS.
- [ ] **Step 3: Commit** `feat(web): desktop paste sink for ⌘V/Ctrl+V`.

### Task 5.3: Phone Paste button and its inline fallback

**Files:**
- Create: `apps/web/src/features/viewport/paste-button.tsx`, `apps/web/src/features/viewport/paste-row.tsx`
- Modify: `apps/web/src/features/viewport/strip-states.tsx` (the order `[Zoom] [Keyboard] [Paste]` then `[Keep the browser] [Hand back]`)
- Test: `apps/web/src/features/viewport/touch-input.test.tsx` (or a new `paste-button.test.tsx`)

- [ ] **Step 1: Write the failing tests:**
  - "Paste calls clipboard.readText and sends one paste";
  - "a NotAllowedError after a dismissal does nothing";
  - "readText missing opens the 'Paste here' row; its paste sends one paste, wipes the field and collapses to 'Pasted · <time>'";
  - "Esc collapses the row and focus returns to Paste";
  - "after focus{editable:false}, Paste shows 'Tap a text field first, then Paste.' and sends nothing";
  - "mousedown on Paste doesn't blur the keyboard field".
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS.
- [ ] **Step 3: Commit** `feat(web): Paste button and inline paste fallback on phones`.

### Task 5.4: Phone keyboard: hit-tests, Android inputmode, the toggle

**Files:**
- Modify: `apps/web/src/features/viewport/touch-input.tsx` (touchstart → `hit`; touchend focuses on `hit{editable}` or no answer yet; Android `inputmode` switching on `focus{}`; VirtualKeyboard when present), `apps/web/src/features/viewport/keyboard-toggle.tsx` (`aria-pressed` from the real keyboard state; a manual override), `apps/web/src/features/viewport/device.ts` (`platform(): "ios" | "android" | "other"`)
- Delete: `apps/web/src/features/viewport/keyboard-fit.ts` (replaced by Task 5.5)
- Test: `apps/web/src/features/viewport/touch-input.test.tsx`, `apps/web/src/features/viewport/keyboard-toggle.test.tsx`

- [ ] **Step 1: Write the failing tests** (mocked UA and `navigator.virtualKeyboard`):
  - Android: "inputmode stays none until focus{editable:true}, then text and virtualKeyboard.show()"; "focus{editable:false} goes back to none and hide()";
  - iOS:
    - "touchstart sends hit; touchend after hit{editable:true} focuses the field before sending the tap";
    - "after hit{editable:false} it doesn't focus";
    - "with no answer by touchend it focuses, and a later focus{editable:false} blurs";
  - toggle:
    - "aria-pressed follows visualViewport height below innerHeight by more than 120px";
    - "a toggle-opened keyboard survives focus{editable:false}; Hand back closes it".
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS.
- [ ] **Step 3: Commit** `feat(web): phone keyboard opens on tapped text fields (hit-test on iOS, inputmode on Android)`.

### Task 5.5: The fixed stream and the lift

**Files:**
- Create: `apps/web/src/features/viewport/use-keyboard-lift.ts`
- Modify: `apps/web/src/features/viewport/map-point.ts` (`mapPoint(…, zoom, liftY = 0)` subtracts `liftY`), `apps/web/src/features/viewport/frame.tsx` (canvas transform `translate(x, y − liftY) scale(s)`), `apps/web/index.html` (viewport meta `interactive-widget=resizes-visual`)
- Test: `apps/web/src/features/viewport/map-point.test.ts`, `apps/web/src/features/viewport/use-keyboard-lift.test.ts`, `viewport.test.tsx`

**Interfaces:**
- Produces:
```ts
export function liftFor(i: { fieldTop: number; fieldBottom: number; boxTop: number; keyboardTop: number }): number;
// fieldBottom > keyboardTop − 12 ⇒ fieldBottom − (keyboardTop − 12), capped so fieldTop − lift ≥ boxTop + 8; field taller than the room ⇒ fieldTop − (boxTop + 8); else 0
export function useKeyboardLift(): { liftY: number }; // recomputes on focus{editable:true,rect}, keyboard geometry, zoom changes; 0 on editable:false, close, drive end, no source
```

- [ ] **Step 1: Write the failing tests:**
  - `liftFor` `test.each`: a field clear of the keyboard → 0; a field 30px under the keyboard top → 42; a field taller than the room aligns its top at box top + 8;
  - "mapPoint subtracts liftY";
  - "the frame box's getBoundingClientRect is identical with the keyboard up and down" (mock `visualViewport` resize);
  - "liftY returns to 0 on focus{editable:false}";
  - "under prefers-reduced-motion the transform has no transition".
- [ ] **Step 2: Run, implement, run.** Expected: FAIL, then PASS. Motion: `transition: transform 200ms var(--ease-in-out)` only when the lift is caused by a `focus{}`, not by keyboard geometry.
- [ ] **Step 3: Commit** `feat(web): the stream never moves with the phone keyboard; the image lifts above it`.

### Task 5.6: Device checks, DESIGN.md (A6–A8) and the final docs pass

- [ ] **Step 1: Verify items (§8.6), on a real iPhone and a real Android phone** (the CTO arranges the people and devices; this is part of "done means"). Each result goes into spec §19 Revisions and to the tech lead for the CPO:
  - iPhone: the hit-test round trip (median and p90, from client-side `performance.now()` logging behind a temporary `?debug=keyboard` measurement flag, plan call; a follow-up deletes it once the device results are in spec §19) and the fallback rate over 30 taps on the X login form. If over 20% of taps fall back, switch iPhone to focus-in-tap with blur (the CPO's accepted fallback).
  - Android: the rate at which the activation window closed before `focus{}` arrived (design N12).
  - Both: `document.scrollingElement.scrollTop` before and after the keyboard opens. If it changed, iOS scrolled to reveal the field: move the hidden field up (top-left of the box is already the spec) and re-check.
  - Paste on a Mac (physical ⌘V), an iPhone (the Paste button) and an Android phone.
- [ ] **Step 2:** DESIGN.md A6, A7 and A8; `browser.md`'s paste, phone and handoff sections (one request, 24 h expiry). Commit `docs(browser): phone keyboard, paste and handoffs`.
- [ ] **Step 3:** Screenshots for the designer: the keyboard up and down at fit and zoomed with a field near the bottom; the paste row; the tab drawer.

---

## Self-review notes

- **Spec coverage:**

  | Spec | Tasks |
  |---|---|
  | §3 | 1.1–1.3 |
  | §4 | 2.3–2.6 |
  | §5 | 2.5, 3.1, 3.2, 4.3 (tabs), 2.9 (restore) |
  | §6 | 2.7, 2.8 |
  | §7 | 4.1–4.4 |
  | §8 | 4.6–4.8, 5.2–5.5 |
  | §9 | 2.1, 2.8, 3.3 |
  | §10 | 3.3 |
  | §11 | 4.5 (refusal), 5.1 |
  | §12 | stated in the docs tasks; boundaries tested in 2.7 and 3.3 |
  | §13 | 2.10, 3.4, 4.8, 5.6 |
  | §14 | 4.5 |
  | §16 | per task; real-browser items 2.9, 3.2, 3.3, 4.4 |

- **Plan calls:**
  - `BROWSER_PROXY=1` env;
  - the seccomp JSON bundled by `build.mjs`;
  - `FACTORY_BROWSER_IMAGE` default `…/browser:latest`;
  - `base-image-merge.yml` gains an `image` input;
  - `*.int.test.ts` naming with `FACTORY_BROWSER_TESTS`;
  - the test-page server reached through the browser network gateway;
  - the agent-browser pin bundled as a constant;
  - `https://` proxy addresses refused (CPO clarification 13);
  - old `viewport_registered` rows filtered, not rendered;
  - `expireDue` on the existing scheduler tick;
  - the `?debug=keyboard` timing flag;
  - `useFrozenList` for the tab freeze.
