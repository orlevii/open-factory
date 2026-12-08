# Docker inside sandboxed agents, and `request_access`

Task T-11. A Docker-runtime agent can get **its own Docker** (an isolated dockerd through Sysbox) to run tests that start Postgres, mount their own files, build images or use Testcontainers. The setting is human-only. An agent can **ask** for it, or for the Browser, with a new tool `request_access`, and a human approves it from chat or the Inbox.

Sources:
- **Or's decisions 1–9** in the brief (`docker-inside-task.md`, the CPO's handoff). They win on behaviour.
- **The CPO's Clarifications 1–6** on T-11 (setting section, spawned agents, no cooldown, Chief of Staff, disk use, agent.yaml only).
- **Or's answers through the owner proxy** (Q1–Q8, 2026-12-08). The ones rated 3/5 or lower are listed in §10, and the full record is in the decision issue.
- **The tech-lead's rulings** (T1–T6, §9).
- **Form requests**, whose rails this reuses: [`2026-12-06-chief-of-staff.md`](2026-12-06-chief-of-staff.md) §9.

Pre-release: no backward compatibility and no data migrations. Schema changes ship as generated Drizzle migrations only.

Every claim about today's code was checked against `646474a8` (main); line numbers are as of that commit.

## 1. Why

Docker-runtime agents exist for isolation, so they have no Docker. They can't run a test suite that starts an ephemeral Postgres on a port, or containers that mount their own files. Local agents can (they run as the host user, in the docker group). Today the only way to give one the Browser or Docker is for a human to know it needs it and open its Config.

### Done means
1. A sandboxed agent asks with `request_access("browser")` and `request_access("docker")`. A human approves from the Inbox on a phone, and the agent resumes with the setting on.
2. A real agent in our factory runs a test suite that starts Postgres in Docker, and it passes.

### Goals
- **`request_access(capability, reason)`** for `browser` (Stack A) and `docker` (Stack B), on the form-request rails.
- **The "Docker inside" setting:** per agent and per profile, off by default, human-only, Docker-runtime agents only, applied through the config restart.
- **One image:** Docker Engine ships in `base`; dockerd starts only when the setting is on.
- **Sysbox only** (decision 1): no privileged mode, no host Docker socket.

### Non-goals
- CPU, memory or disk limits (decision 5; [Resource limits for every agent]).
- A shared image cache, a registry mirror, or seeding a spawned agent's cache (decision 6, Later).
- Kata Containers or Kubernetes (the runtime name stays configurable later; nothing is built for it now).
- Docker Desktop for Mac.

### Anti-goals
- A path from an agent to the host's Docker socket, host root, or another agent's daemon.
- An agent turning a capability on for itself. It can only ask, and only a human answers.
- A setuid-root file, or any file the factory can't delete, left on the host by an inner container (§6.6).

## 2. Delivery: two stacks, four PRs

| PR | Branch | Base | Scope |
|---|---|---|---|
| 1 | `feat/docker-inside` | main | `request_access` (server + web) for `browser`; the access-request kind on form requests (§4, §5) |
| 2 | `feat/docker-inside-2` | PR 1 | Base image: Docker Engine, the entrypoint's dockerd start, the `docker` stand-in, Sysbox smoke test in CI (§6.2–6.4) |
| 3 | `feat/docker-inside-3` | PR 2 | Server: the setting, the policy, Sysbox detection, the container spec, the data folder, lifecycle, `request_access("docker")` (§6.1, §6.5–6.8, §7) |
| 4 | `feat/docker-inside-4` | PR 3 | Web: the Docker inside section on agents and profiles, disk use, action rows, card copy for docker; docs (§8) |

- **Stack A (PR 1) starts now.** It doesn't depend on Sysbox.
- **Stack B (PRs 2–4) starts only after the Sysbox must-pass check passes** (§3). Each Stack B PR gets its slice refreshed against the tip below it before its dev starts.
- PR 2's image must be published (merged to main) before a real end-to-end run of PRs 3–4. Until then, PR 3's tests use a fake Docker client, and its manual check uses a locally built image.
- **Every commit** is authored and committed by Or Levi, with no Co-Authored-By trailer: `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`.

## 3. The Sysbox must-pass check (before any Stack B code)

- **The kit:** the tech-lead's `sysbox-check/` (README, `Dockerfile.check`, `check-entrypoint.sh`, `run-check.sh`). After the check, it moves into the repo at `images/base/test/sysbox-check/` in PR 2.
- **Where it runs:** a separate VM with the factory host's AMI and kernel (Ubuntu 24.04, 7.0.0-1014-aws), never the factory host. A #1018 hang wedges every Sysbox container and then `systemctl restart docker`. Or decides the VM.
- **Sysbox CE v0.7.2** (2026-11-23). Kernel 7.0 is not mentioned upstream, so the check is what establishes it.
- **`single`:**
  - our container spec under `sysbox-runc`;
  - the agent user and `no-new-privileges` (sudo refused);
  - workspace ownership in both directions;
  - inner overlay storage;
  - Postgres on the sandbox's localhost:5432, with nothing published on the host;
  - `-v ./fixtures:/data` reads and writes;
  - `docker build` and buildx;
  - compose, with service-name and alias DNS (#1063);
  - Testcontainers with Ryuk reaping;
  - a 5 s outer stop, then a wake: cache kept, inner containers stopped;
  - a re-create over the kept data folder (#1021);
  - the data folder can be measured and deleted by the factory user;
  - no leftover mounts;
  - **a setuid-root probe**: an inner root writing a setuid file into the workspace must not produce a setuid-root file on the host.
- **`parallel`:**
  - **runs:** N agents with inner churn (build, `run --rm -v`, `pg_isready`) for M minutes. N=20 needs about 8 vCPU / 32 GB; the reduced run is N=6 for 60 minutes (at least 2000 inner container cycles; #1018 depends on churn, not on the number of agents);
  - **watches:** D-state processes, the FUSE `waiting` counters, kernel hung-task lines, sysbox-fs and sysbox-mgr errors, memory, and the stop time.
- **If the check fails, Stack B stops,** and the CTO reports on T-11. A failed setuid probe is a must-fix in the design (§6.6), not a skip.

## 4. `request_access` (MCP, every agent)

`request_access({ capability, reason })`:
- `capability`: `"browser"` in PR 1. PR 3 adds `"docker"`; until then the schema's enum has `browser` only, so the tool never offers what this factory can't do.
- `reason`: 1–500 characters, whitespace collapsed (as `request_form`'s reason, `packages/shared/src/form-requests.ts:211`).
- **Addressee:** `firstHumanUp(caller)`, as for forms (`apps/server/src/forms/form-service.ts:109`). For a Chief of Staff, that is its owner.
- **Returns:** "Asked <human> to turn on <the Browser | Docker inside> for you (request <id>). If they approve, you restart with it on and get a notice; you can keep working."

**Refused at once** (a tool error; nothing is stored):

| Case | Message |
|---|---|
| The caller is a spawned agent (Clarification 2) | "Spawned agents can't get Docker inside or the Browser; ask your spawner to request it, then spawn again." |
| The setting is on in the saved config (even before the restart that applies it, Q4) | "Your browser is already on." Plus, when the running process started without it: " It applies at your next restart, when you're idle." Same pattern for Docker inside. |
| An open access request for that capability exists | "You already asked for <the Browser>; wait for the answer (request <id>)." |
| Browser: this factory can't run browsers (Q2) | `browserUnsupportedMessage(reason)` + " Ask a human." (`packages/shared/src/browser-config.ts:28`) |
| Docker: the caller's runtime is local | "You already have Docker: you run on this machine." |
| Docker: no Sysbox on the host (§6.1) | "This factory can't run Docker inside agents: Sysbox isn't installed. Ask a human to install it." |
| No human up the reporting line | `NO_HUMAN_UP` (`form-service.ts:51`) |
| The caller was archived or terminated meanwhile | `REQUESTER_ENDED`'s pattern: "You can't request access: you were terminated." |

- Access requests count toward the 10-open cap (`OPEN_CAP`, `form-service.ts:49,147`). With one open request per capability, they can add at most 2 to it.
- After a decline or an expiry, the agent may ask again at once (Clarification 3).

**Where the agent is told to ask:**
- `request_handoff` refused because the Browser setting is off: `BROWSER_OFF` (`apps/server/src/viewports/handoffs.ts:47`) becomes "Your Browser setting is off. Ask for it with request_access (capability browser); a human approves it."
- In a Docker-runtime agent with the setting off, `docker …` prints the stand-in message (§6.3).
- The tool's description names both capabilities only once PR 3 lands; PR 1's description names the Browser only.

## 5. Storage and the request's life (PR 1)

### 5.1 Data (Q1, Q3)
On `form_requests` (`packages/db/src/schema/agents.ts:356–396`):
- **`kind`** `text NOT NULL DEFAULT 'form'`, CHECK in `('form','access')`.
- **`capability`** `text NULL`, CHECK in `('browser','docker')`.
- **Per kind CHECK:**
  - `kind='form'`: `capability IS NULL`;
  - `kind='access'`: `capability IS NOT NULL`, `fields = '[]'::jsonb`, and `state IN ('open','answered','declined','expired','withdrawn')` (never `provided`).
- **`title`** stays NOT NULL. An access request stores the fixed title "Browser" or "Docker inside", and the UI never shows the stored title for this kind.
- **One open access request per agent and capability:** a partial unique index on `(agent_id, capability) WHERE kind='access' AND state='open'`. The tool's refusal is a check inside the insert's transaction, and the index backs it under races.
- **The outcome:** an approved access request is `state='answered'`, `answers = { "outcome": "approved" }`, and `resolved_by` = the approving human. One resolved because the setting was turned on another way (§5.4) is `state='answered'`, `answers = { "outcome": "already_on" }`, and `resolved_by` = whoever turned it on (a human, or a Chief of Staff's principal). No new state (T1).
- **Shared module:** `packages/shared/src/form-requests.ts` gains `ACCESS_CAPABILITIES`, `requestAccessArgsSchema`, the access view's fields (`kind`, `capability`, `outcome`), and the copy table per capability (§5.6).

### 5.2 Request
`FormService.requestAccess(caller, { capability, reason }, viewer)`, next to `request` (`form-service.ts:104`), runs the §4 checks and then the same transaction shape as `request`:
- lock the requester's row (`FOR SHARE`);
- the cap;
- the insert;
- the `form_requested` notice to the addressee with `formRequestId` (`form-service.ts:164`; the link CHECK at `agents.ts:293` holds as it is).

The Inbox item, the chat merge (`apps/server/src/agents/chat-store.ts:334–346`), withdrawal on archive or terminate (`withdrawFor`, `form-service.ts:461`) and live frames then work unchanged.

### 5.3 Approve
`POST /api/form-requests/:id/approve`, addressee only: anyone else gets a 404, and a request that isn't open gets a 409 `not_open`, both as today (spec §9.4). It is a 400 on a `kind='form'` request (and `answer` is a 400 on an access request).
1. Under the request's row lock (`lockOpen`, `form-service.ts:560`), re-check the §4 refusals that can change after a request is stored:
   - a spawned requester (it can't become one, but a guard);
   - the setting already on (→ resolve as `already_on`, §5.4, and return the resolved view);
   - for the Browser, the factory still able to run browsers;
   - for Docker, Sysbox present and the agent still Docker-runtime.

   A refusal is a 409 `cannot_approve` with the §4 message, and the request stays open (the human can decline it).
2. **Turn the setting on** in the agent's own agent.yaml (Clarification 6), as the addressee (a human actor), through `ConfigService` under the agent's config lock, inside the transaction. Use the same all-or-nothing shape as a form's secret grant (`ConfigService.grantingSecrets`, `apps/server/src/agents/config-service.ts:425–470`): if the commit fails, the file is restored. This adds `ConfigService.settingCapability(tx, ref, capability, { actor, requestedBy })`.
3. **Attribution:**
   - The `config_changed` event (`packages/shared/src/events.ts:265`) gains optional `requestedBy` (the requester's ref). The Session timeline line reads "Turned on Browser · by Dana, requested by @dev".
   - If the agent has a Chief of Staff owner, the sensitive-change action row (`apps/server/src/chief-of-staff/config-actions.ts:64,117`) is unchanged: it is the human's own write.
4. Resolve: `state='answered'`, `answers={outcome:"approved"}`, `resolved_at=now()`, `resolved_by`; resolve the Inbox item; publish.
5. **The agent's notice** (Q4): one `access_approved` notice, "Dana approved your request: your browser is on." ("… Docker inside is on."). It is delivered **after** the restart:
   - **Agent with a process:** the notice is adopted without waking (`Runtimes.adoptNotice`, `apps/server/src/agents/runtimes.ts:600`), and the restart is requested **with wake**. This is the same as an agent's own config write, which is woken by the restart it asked for (`apps/server/src/agents/config-changes.ts:543`). The restart waits until idle as today, and the resumed session reads the notice first.
   - **Agent without a process** (hibernated): the notice is delivered normally. That wakes the agent, and it starts with the new config.

   No notice goes out before the restart (Q4: it would start a turn and delay the restart).

### 5.4 Turned on another way (Q3)
Every path that turns a capability on goes through `ConfigChanges.apply` (`config-changes.ts:530`) with the change line `BROWSER_TURNED_ON` (`packages/shared/src/config-changes.ts:138`), or PR 3's Docker line. That covers Config, profiles, org tools and a Chief of Staff. In the same step, any open access request for that agent and capability resolves:
- `answered`, `{ outcome: "already_on" }`;
- `resolved_by` = the actor (null for a file edit or a kit change: the factory);
- its Inbox item resolved.

The requester gets no extra notice: the passive `config_changed` notice already tells it (Q3). On a profile change that reaches agents, each agent's request resolves when that agent's effective config turns the capability on.

### 5.5 Decline and expiry
- **Decline:** unchanged (`form-service.ts:347`), `form_declined` notice. For an access request the body reads: "Dana declined your request for the Browser: "<note>"", or "… for the Browser." with no note. The note is quoted as untrusted human text, as today.
- **Expiry:** unchanged (`expireDue`, `form-service.ts:395`), `form_expired` notice: "Your request for the Browser expired after 24 hours with no answer. You can ask again."

### 5.6 Web (PR 1)
`FormRequest` (`apps/web/src/features/forms/form-request.tsx:83`) branches on `kind`. An `AccessRequest` component shares the shell (header, `OpenUntil` :581, `DeclineRow` :619, `NotOpenLine` :159, `ResolvedEntry` :1127, motion and mobile rules of spec §9.8).

**The open card:**
- **Speaker line:** "@dev asks for the Browser" ("… for Docker inside").
- **The agent's reason:** untrusted agent text, clamped as the form's reason.
- **"Approving gives @dev":**
  - Browser: "its own browser that people can watch and take over", "a browser profile kept next to its workspace", "a restart when it's idle".
  - Docker: "its own isolated Docker", "disk use in a folder next to its workspace (no size limit)", "a restart when it's idle".
- **Buttons:** **Approve** (primary) and **Decline** (with the optional note, as forms).
- **A 409 `cannot_approve`:** the message shows inline above the buttons, and the card stays open.

**Resolved entries:**
- "Approved by you at 11:53 · @dev is restarting to use it" (the restart line rule of spec §9.8, with the requester as the only receiver);
- "Already on: turned on by Dana at 11:52";
- "Declined at 11:54" with the note;
- "Expired at 11:51";
- "@dev no longer needs this."

**Inbox and push:**
- **Inbox row line** (`secretsAsked`'s place, `packages/shared/src/form-requests.ts:23`): "Asked for the Browser" / "Asked for Docker inside".
- **Push body** (`packages/shared/src/notification-copy.ts:218`): "Needs the Browser" / "Needs Docker inside".
- The push groups with the agent's form requests under `form:<agentRef>` (`notification-copy.ts:147`), so "N requests" counts both kinds.
- The Inbox pane uses the same component (`apps/web/src/features/inbox/inbox-pane.tsx:441`, `PaneBody`).

The designer reviews the card, the resolved entries and the copy against `DESIGN.md` before PR 1's build (§11).

## 6. Docker inside (Stack B)

### 6.1 Sysbox detection (PR 3, T3)
- The factory reads `docker info`'s `Runtimes`, the way `browser/support.ts:17` reads `rootless` through `client.ts:275`. It caches the result for 60 s.
- Present when `sysbox-runc` is a registered runtime. There is no env flag: it is a fact about the host.
- The runtime name is a constant (`DOCKER_INSIDE_RUNTIME = "sysbox-runc"`) so a later runtime class can replace it.
- Where it is used:
  - the setting's disabled state and note (§8);
  - the config warning (as `browserSupportIssue`, `config-service.ts:166–182`);
  - `request_access("docker")`'s refusal;
  - the start (Q7).

### 6.2 The image (PR 2)
- `images/base/Dockerfile` installs Docker Engine from Docker's apt repository, with a signed key, like `gh` at `:30–38`: `docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-buildx-plugin`, `docker-compose-plugin`, `iptables`. That adds about 200 MB.
- A `docker` group, and the agent user joins it.
- Pinned by apt version ARG, refreshed by the weekly rebuild (`.github/workflows/base-image.yml` schedule).
- `/var/lib/docker` is declared as a volume target only by the runtime mount (§6.5), not by `VOLUME` (a VOLUME would make anonymous volumes for every agent).

### 6.3 The entrypoint and the `docker` stand-in (PR 2, T4)
- **Start dockerd in the entrypoint.**
  - `images/base/entrypoint.sh` runs as root and drops to the agent user with `setpriv` at `:78`.
  - `no-new-privileges` (`spec-hash.ts:6`) blocks `sudo`, so dockerd can only start there, before the drop.
  - When `DOCKER_INSIDE=1` and the entrypoint runs as root, it starts `dockerd --group docker` in the background (log to `/var/log/dockerd.log`), waits up to 30 s for `docker info`, and fails the start with exit 70 and the log's last lines if it doesn't answer.
  - The readiness marker (`/run/open-factory/ready`, `:74`) is written only after dockerd answers, so `ensure`'s ready wait (`containers.ts:22–23`, 30 s) covers it. The ready timeout may need raising; the check measures the start time.
- **The stand-in.** `/opt/factory/bin/docker` is first on PATH (`Dockerfile:13`). When `/var/run/docker.sock` doesn't exist, it prints the Q8 message to stderr and exits 1; otherwise it `exec`s `/usr/bin/docker "$@"`. Two fixed messages (Q8; final copy is the CPO's):
  - **Setting off:** "Docker isn't enabled for this agent. Ask for it with the request_access tool (capability docker); a human can approve it."
  - **Setting on, but this start fell back (§6.7, Q7):** the factory passes `DOCKER_INSIDE=unavailable` instead of `1`. "Docker inside is on for this agent, but this host can't run it (no Sysbox). A human has to fix the host." It never points to `request_access`, which would refuse with "already on".

  The stand-in prints only these two messages. The reason for a refusal stays with the tool.
- **A custom image without Docker Engine** (decision 7): the entrypoint is the image's own, so dockerd never starts. PR 3 detects the missing engine at start (no `docker` binary in the image, from an `exec` probe or an image label `io.open-factory.docker-engine`) and shows the CPO's notice "Docker inside is on, but this image has no Docker Engine". The agent still starts.

### 6.4 CI (PR 2)
- `base-image-build.yml` (`:96–111`) gains a step that installs Sysbox CE v0.7.2, sha256-pinned, on the amd64 runner. GitHub's runners are VMs, so the daemon restart is safe there.
- It then runs a short form of the check against the built image: dockerd starts, `docker run -p` reaches localhost, `-v` works, the setuid probe.
- arm64 runs it only if Sysbox has an arm64 .deb for v0.7.2. Otherwise it is skipped with a note (to be verified at PR 2).

### 6.5 The container spec (PR 3)
`containerSpec` (`apps/server/src/runtime/docker/spec-hash.ts:22–41`) takes `dockerInside: boolean`. When true:
- `HostConfig.Runtime = "sysbox-runc"`;
- one more bind mount: `<FACTORY_HOME>/state/agents/<ref>/docker` → `/var/lib/docker`, read-write (T2: under `state/`, like the browser profile, `apps/server/src/workspace/paths.ts:19`; the agent's workdir never contains it);
- `Env` gains `DOCKER_INSIDE=1`.

The spec hash covers all three (`specHash`, `spec-hash.ts:61`), so turning the setting on or off re-creates the container at the config restart (`containers.ts:159–166`).
- Nothing else changes: `no-new-privileges`, the default bridge network, `host.docker.internal` and no CPU or memory limits (decision 5).
- The data folder is never passed through `checkMounts`. It is a factory-owned path, created with mode 0700 before the create, like the browser profile (`apps/server/src/browser/manager.ts:553`).

### 6.6 Ownership, deletion and the setuid risk (PR 3; from the check)
- **The data folder** is written by the inner (user-namespaced) root, so the factory's non-root user may not be able to read or delete it. The check (`single` step 10) shows which.
  - The plan, if it can't: measure and delete it through a short-lived container (`docker run --rm -v <state>/agents/<ref>:/s <base> …`), run by the factory as it runs any container.
  - Deletion happens with the workspace on terminate, and on the Q5 Delete.
- **Inner containers writing to the workspace:** ID-mapped mounts keep host ids. A file the inner root writes may be owned by host root. If the setuid probe fails, PR 3 must close it before anything ships. Candidate fixes, chosen after the check:
  - mount the workspace `nosuid` (the Docker API's `BindOptions` has no `nosuid`, so this may need the mount made through `Binds` or Sysbox config);
  - a Sysbox option that maps the inner root to an unprivileged host id for bind mounts.

### 6.7 Lifecycle (PR 3)
- **Hibernate:** the container stops with `STOP_T_SECONDS = 5` (`containers.ts:19`). That SIGTERMs the inner dockerd, which stops its containers. If the check shows 5 s is too short to stop cleanly, the Docker-inside stop timeout is raised (for example to 20 s) for these containers only.
- **Wake:** the image cache and volumes are kept. Inner containers are stopped, and the docs say so (decision 3).
- **Terminate:** the container is removed (`containers.ts:231–242`), then the data folder (§6.6).
- **Setting turned off (Q5):** the data folder stays until the workspace is deleted. The agent page keeps showing its size. There is no Delete button (Clarification 5). To get the disk back, turn the setting on and let the agent prune, or an operator deletes the folder.
- **Runtime local with the setting on (Q6):** saving is allowed. The setting is ignored while the agent runs local, and the section shows a muted note (CPO copy).
- **One rule for "Docker inside can't run here" (Q7 ⚠, decision 7):** when the setting is on but the host has no Sysbox, the agent **still starts**:
  - it uses the default runtime, with no data mount and `DOCKER_INSIDE=unavailable`, and its spec hash changes as for any spec change;
  - it gets a `docker_inside_unavailable` notice;
  - its page shows "Docker inside is on, but this host has no Sysbox".
  - A custom image with no Docker Engine follows the same rule, with its own line.
  - The fallback **never** makes the container privileged and never mounts the host socket (decision 1). It fails closed.
  - When Sysbox is back, the next start uses it.

### 6.8 The setting (PR 3)
- **Shape:** `docker: { enabled: boolean }` in agent.yaml and profile.yaml, beside `browser` (`packages/shared/src/agent-config.ts:67,87`, `packages/shared/src/profiles.ts:77,99,138`).
- **Human-only:** `docker` goes on no editable list, like `browser` (`packages/shared/src/agent-policy.ts:14,82,195`). An agent's write is refused with "The Docker inside setting is for humans."
- **A Chief of Staff acting for an enabled owner** may set it, as it may the Browser (`apps/server/src/mcp/tools/org-tools.ts:625`, Clarification 4).
- **Change lines:** `docker inside: off → on` and `… on → off`, next to `BROWSER_TURNED_ON` and `BROWSER_TURNED_OFF` (`packages/shared/src/config-changes.ts:136–152`).
- **Sensitive changes:** `docker_on` and `docker_off` join `SensitiveChange` (`apps/server/src/chief-of-staff/config-actions.ts:22,64–65`), with the Review section `docker` for `docker_on` and `null` for off (`:88–96`). The effect copy is "Turned on Docker inside for @x" / "Turned off Docker inside for @x" (`:117–120`). The shared verb lists are in `packages/shared/src/chat-actions.ts:38,62`.
- **The config restart applies it** through the spec hash (§6.5). There is no special hook like the browser's (`apps/server/src/agents/agent-runtime.ts:4583–4597`).

## 7. `request_access("docker")` (PR 3)
- The enum gains `docker`, and the §4 refusals for docker apply.
- Approve sets `docker.enabled: true` through §5.3.
- The notice reads "Dana approved your request: Docker inside is on."
- The tool description is updated (§4).

## 8. Web and docs (PR 4)
**The Docker inside section** (Clarifications 1, 4, 5):
- **Placement:** its own Config section after Browser (`apps/web/src/features/config/config-form.tsx:84`, `section-nav.tsx:17,94`), on agents and on profiles (`apps/web/src/features/profiles/profile-config-tab.tsx:76,101`).
- **Who sees it:** humans only. An agent viewer has no nav entry, as for Browser.
- **Label and description:** label "Docker inside"; description "Its own Docker for tests and builds. Needs Sysbox on the host."
- **Disabled** (`aria-disabled`, focusable, with a note), when:
  - the host has no Sysbox: "Needs Sysbox on the host" and a docs link;
  - the runtime is local: a muted note that local agents use this machine's Docker (Q6; CPO copy). Saving stays allowed.
- **Disk use:** "Docker data: 3.2 GB", read when the page opens, never live. If it isn't read within about 1 s, the line shows "—". No prune button, and none while the setting is off either (Q5).
- **The fallback warnings:** "Docker inside is on, but this image has no Docker Engine" (decision 7) and "Docker inside is on, but this host has no Sysbox" (Q7).

**Elsewhere:**
- **Action rows:** `docker_on` and `docker_off` copy in `apps/web/src/features/chat/action-copy.ts:67,83` and `action-row.tsx:212`.
- **The request card:** the Docker copy from §5.6.

**Docs:**
- installing Sysbox, including the host-network note (the installer may add `bip` and `default-address-pools` and restart dockerd);
- the setting;
- inner containers stop on hibernate;
- `docker login` with a Docker Hub token as a secret (decision 6);
- known limits: Sysbox shares the host kernel, #1018, alias DNS to outer containers (#1063), no macOS.

## 9. Tech-lead rulings
- **T1.** An access request's outcome is `answered` with `answers.outcome`, not a new state (Q3's shape).
- **T2.** The Docker data folder is `<FACTORY_HOME>/state/agents/<ref>/docker`, the browser-profile precedent.
- **T3.** Sysbox is detected from `docker info` Runtimes; there is no env flag.
- **T4.** dockerd starts in the entrypoint as namespaced root, before the privilege drop, and `no-new-privileges` stays.
- **T5.** PR 1's tool enum has `browser` only; `docker` arrives with its server support in PR 3.
- **T6.** One open access request per agent and capability is enforced by a partial unique index as well as the check.

## 10. Decisions rated 3/5 or lower (for Or's end review)
| # | Decision | Rating |
|---|---|---|
| Q3 | Exact state shape for "turned on another way" (ruled T1: `answered` + `outcome: already_on`) | 3 |
| Q7 | With Sysbox gone, the agent starts without Docker inside (notice + page warning) instead of failing the start | 3 |

## 11. Testing
- **PR 1:**
  - db tests for the CHECKs and the unique index;
  - service tests for every §4 refusal, approve with `already_on`, the §5.4 auto-resolve from a human Config write, decline and expiry copy, and withdrawal;
  - a route test: 404 for a non-addressee, 409 `cannot_approve`, 400 on the wrong kind;
  - a restart test: approve on a live agent adopts the notice and requests a waking restart;
  - an MCP tool-list update (`apps/server/src/app.test.ts`);
  - web tests for the card's states and copy;
  - the repo-wide pinned tests.
- **PR 2:** the CI Sysbox smoke test (§6.4) and shellcheck of the entrypoint and stand-in.
- **PR 3:** `spec-hash` tests (runtime, mount and env in the hash), policy and sensitive-change tests, and a fake-Docker test of `docker info` detection. Manual: a real agent on the test VM runs a Postgres-in-Docker suite (Done 2).
- **PR 4:** web tests and screenshots at every width and theme; designer review.
