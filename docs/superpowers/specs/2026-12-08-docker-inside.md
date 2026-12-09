# Docker inside sandboxed agents, and `request_access`

Task T-11. A Docker-runtime agent can get **its own Docker** (an isolated dockerd through Sysbox) to run tests that start Postgres, mount their own files, build images or use Testcontainers. The setting is human-only. An agent can **ask** for it, or for the Browser, with a new tool `request_access`, and a human approves it from chat or the Inbox.

Sources:
- **Or's decisions 1–9** in the brief (`docker-inside-task.md`, the CPO's handoff). They win on behaviour.
- **The CPO's Clarifications 1–6** on T-11 (setting section, spawned agents, no cooldown, Chief of Staff, disk use, agent.yaml only) and **7–10** (the copy batch).
- **Or's answers through the owner proxy** (Q1–Q8, 2026-12-08). The ones rated 3/5 or lower are listed in §11, and the full record is in the decision issue.
- **The tech-lead's rulings** (T1–T6, §10).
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

## 2. Delivery: four PRs

PR 2 (the image) is based on main: it doesn't depend on `request_access`, so it can land as soon as it is green (proxy D2). PR 1 → PR 3 → PR 4 stack. PR 3 needs PR 2 only for the published image and its label, so Or merges PR 2 before PR 3.


| PR | Branch | Base | Scope |
|---|---|---|---|
| 1 | `feat/docker-inside` | main | `request_access` (server + web) for `browser`; the access-request kind on form requests (§4, §5) |
| 2 | `feat/docker-inside-2` | main | Base image: Docker Engine, the entrypoint's dockerd start, the `docker` stand-in, Sysbox smoke test in CI (§6.2–6.4) |
| 3 | `feat/docker-inside-3` | PR 1 (merges after PR 2) | Server: the setting, the policy, Sysbox detection, the container spec, the data folder, lifecycle, `request_access("docker")` (§6.1, §6.5–6.8, §7) |
| 4 | `feat/docker-inside-4` | PR 3 | Web: the Docker inside section on agents and profiles, disk use, action rows, card copy for docker; docs (§8) |

- **Both stacks start now** (Or, 2026-12-08, through the CTO). Or installs Sysbox properly later.
  - Stack B is built and tested **without Sysbox**: everything that doesn't need a real `sysbox-runc` (§3.1).
  - On this host, detection reports `absent`, so the fallback paths run for real.
  - Each Stack B PR still gets its slice refreshed against the tip below it before its dev starts.
- **No host installs, no Docker daemon or runtime changes, and no privileged fallback**, not even for testing.
- PR 2's image must be published (merged to main) before a real end-to-end run of PRs 3–4. Until then, PR 3's tests use a fake Docker client, and its manual check uses a locally built image.
- **Every commit** is authored and committed by Or Levi, with no Co-Authored-By trailer: `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`.

## 3. The Sysbox must-pass check (before any Stack B code)

- **The kit:** the tech-lead's `sysbox-check/` (README, `Dockerfile.check`, `check-entrypoint.sh`, `run-check.sh`). After the check, it moves into the repo at `images/base/test/sysbox-check/` in PR 2.
- **Where it runs:** a separate VM with the factory host's AMI, architecture and kernel (Ubuntu 24.04, **arm64**, 7.0.0-1014-aws, so Graviton: m7g.2xlarge for N=20, m7g.xlarge for the reduced run), never the factory host. A #1018 hang wedges every Sysbox container and then `systemctl restart docker`. Or decides the VM.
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
  - **runs:** N agents with inner churn (build, `run --rm -v`, `pg_isready`) for M minutes. N=20 needs about 8 vCPU / 32 GB (m7g.2xlarge); the reduced run is N=6 for 60 minutes (at least 2000 inner container cycles; #1018 depends on churn, not on the number of agents);
  - **watches:** D-state processes, the FUSE `waiting` counters, kernel hung-task lines, sysbox-fs and sysbox-mgr errors, memory, and the stop time.
- **If the check fails once Sysbox is installed,** Stack B is held unmerged, and the CTO reports on T-11. A failed setuid probe is a must-fix in the design (§6.6), not a skip.
  - Superseded for V4 by Or's ruling of 2026-12-09: Docker inside ships with V4 as a known issue, tracked in #363 for the runtimes initiative (§6.6).

### 3.1 Needs Sysbox to verify (Or reviews this list on landing)
Each Stack B PR adds to this list whatever it couldn't verify. Every row is open until it is run on a Sysbox host.

**CI evidence (PR 2):** GitHub's runners are throwaway VMs, so PR 2's CI installs Sysbox v0.7.2 and runs the `single` check there (§6.4).
- A green run counts as **functional** evidence for V1–V10 and V15, on the runner's kernel.
- It does **not** close V11 (parallel churn) or V12 (our kernel 7.0).
- V4 (setuid) and V3 (ownership) depend on the kernel's ID-mapped mount behaviour, so they are re-run on our kernel too.
- V13 and V14 need the factory itself on a Sysbox host.

**Live evidence (2026-12-08, the factory host itself):** Or installed Sysbox CE 0.7.2 on the factory host (Ubuntu 24.04, arm64, kernel 7.0.0-1014-aws, 2 vCPU). The tech lead ran the kit's `single` check against the PR 2 image (`ebc37c17`, one local arm64 build). The PR 3 dev ran the factory checks against a test factory built from PR 4's head (`a4118a1a`), with its own Postgres, port and `FACTORY_HOME`. Nothing on the host was changed: no daemon or Sysbox config change and no restarts.
- Every row passed except V4.
- **The weaker rows:**
  - V11 ran reduced (N=2, about 330 s), not N=6 for 60 minutes.
  - `no_sysbox` was simulated by a temporary, reverted override of the runtime name, never by stopping Sysbox.
  - The host uid is 1000, the same as the image's build-time uid, so V16 can't show the old name bug here; CI covers that case.
- **V4 is a known issue** (Or, 2026-12-09), tracked in #363 for the runtimes initiative (§6.6). The CI check logs it and fails only if the result changes (§6.4).

| # | What | Why it needs Sysbox | Added by | CI evidence (runner kernel 7.0.0-1020-azure, amd64+arm64; runs 48069367520, 48070575098, 48098826743) | Live, factory host (kernel 7.0.0-1014-aws, arm64, 2026-12-08) |
|---|---|---|---|---|---|
| V1 | The agent container starts under `sysbox-runc` with our spec (`no-new-privileges`, the agent user, tmpfs, extra host) | The runtime itself | spec | PASS | PASS (no-new-privileges holds; sudo refused) |
| V2 | The inner dockerd starts from the entrypoint within the ready timeout, and `docker info` works as the agent | dockerd needs Sysbox's user namespace and procfs; under runc it fails | spec | PASS | PASS (dockerd up in 5 s) |
| V3 | Workspace ownership in both directions (ID-mapped mounts) | ID mapping happens only under Sysbox | spec | PASS | PASS |
| V4 | **Setuid probe:** an inner root can't plant a setuid-root file on the host | The ID-mapped mount semantics | spec | **FAIL**: `0:0 4755` on the host (§6.6) | **FAIL, known issue (#363)**: `0:0 4755` on the host. Every bind source (workspace, data folder) is on `/`, mounted `rw,relatime` with no `nosuid` |
| V5 | Postgres on the sandbox's localhost:5432, with nothing published on the host | Inner networking | spec | PASS | PASS |
| V6 | `-v ./fixtures:/data`, `docker build`, buildx (#973), compose with service and alias DNS (#1063) | Inner daemon | spec | PASS | PASS |
| V7 | Testcontainers with Ryuk reaping | Inner daemon | spec | PASS | PASS |
| V8 | Hibernate with a 5 s stop: inner containers stop, the cache is kept, the wake works; the stop time decides the stop timeout (§6.7). PR 2 sets `TINI_KILL_PROCESS_GROUP=1`, so the outer SIGTERM reaches dockerd (before, the kernel killed dockerd when tini's child exited). Whether the inner containers stop cleanly within 5 s is still open | Inner dockerd shutdown | spec, PR 2 | PASS for the functional parts (cache kept, inner containers stopped, restartable); a clean dockerd shutdown is not shown | PASS; the outer stop took 1 s, so the inner dockerd stops cleanly within 5 s |
| V9 | Re-create over the kept data folder (#1021) | Persisted inner `/var/lib/docker` | spec | PASS | PASS |
| V10 | The data folder can be measured and deleted by the factory user, or by the helper container (§6.6) | Inner-root file ownership | spec | PASS | PASS through the helper: once dockerd starts the data folder is `root:root 0710`, so the factory user's `du` reads 4 KB and a plain delete fails |
| V11 | Parallel churn (N=20 on 8 vCPU / 32 GB, or N=6 for 60 min) with no #1018 hang; watch D-state, FUSE `waiting`, hung tasks | sysbox-fs | spec | not covered | PASS, reduced: N=2 for about 330 s, 76 Postgres and `docker build` loops, 0 failures; D-state only single and transient. The FUSE `waiting` counters can't be read without root. The N=6, 60-minute run is not done |
| V12 | Kernel 7.0.0-1014-aws works at all, and `apparmor_restrict_unprivileged_userns` (#1035) | Untested upstream | spec | not covered | PASS (`apparmor_restrict_unprivileged_userns=1`, no effect) |
| V13 | Detection reports `present`, the section's enabled states, and the `request_access("docker")` happy path end to end | Needs the runtime registered | spec | not covered | PASS (Config reports `present`; on and off re-create the container; `request_access("docker")` end to end, then "already on") |
| V14 | Done 2: a real agent runs a Postgres-in-Docker suite | All of it | spec | not covered | PASS: a real agent session (Haiku, one turn) ran `docker run --rm hello-world` and `docker compose version`; Postgres in Docker ran as the agent user through exec |
| V15 | The CI Sysbox smoke step (§6.4) passes on a GitHub runner | Only CI can install it | spec | PASS | — (CI only) |
| V16 | Under sysbox-runc the harness exec runs as HOST_UID with HOME=/home/agent and reaches the socket through its primary group (numeric exec, no supplementary groups) | Exec user resolution under Sysbox | PR 3 | PASS | PASS (the host uid equals the build-time uid, so the name bug can't show here; CI covers it) |
| V17 | With real sysbox-runc, the `on` container's create options are accepted (Runtime, the rw data bind on `/var/lib/docker`, `DOCKER_INSIDE=1`), and the factory-created 0700 data folder is usable by the inner dockerd under ID mapping | The runtime itself, ID-mapped mounts | PR 3 | not covered | PASS (Runtime `sysbox-runc`, the data bind on `/var/lib/docker`, `DOCKER_INSIDE=1`; images survive stop, start and re-create) |
| V18 | `deleteWorkspace` through the helper container removes the workdir and the state folder when inner root left root-owned subfolders (V4-del), and `docker-usage` measures such a folder | Inner-root file ownership | PR 3 | not covered (V10 covers the data folder only) | PASS (a terminated spawned agent's root-owned folders are removed through the helper; `docker-usage` reports the real size) |
| V19 | The `no_engine` (image label `io.open-factory.docker-engine`) and `failed` (marker `/run/open-factory/docker-failed`) fallbacks against the real PR 2 image and entrypoint | Needs the PR 2 image under Sysbox | PR 3 | not covered | PASS (`no_engine` and `failed`: one notice each, the right summary state; `failed` recovers once the cause is gone) |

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
- `request_handoff` refused because the Browser setting is off: `BROWSER_OFF` (`apps/server/src/viewports/handoffs.ts:47`; its text is also in `apps/server/src/mcp/tools/request-handoff.db.test.ts:24`) becomes "Your Browser setting is off. Ask for it with request_access (capability browser); a human approves it."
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
- **`title`** becomes nullable: NOT NULL for `kind='form'` and NULL for `kind='access'`, in the per-kind CHECK. The heading is derived from `capability` (proxy B2).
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
   - the setting already on (→ resolve as `already_on` with `resolved_by` = null, "by the factory", because the approver didn't turn it on (proxy A2); return the resolved view);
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
     - **The wake is explicit.** Today `apply` derives `wake` only from an agent editing itself (`config-changes.ts:543`), so a human's write never wakes the agent. `settingCapability` passes `requestedBy`, and `apply` treats `requestedBy === agent.ref` as a waking restart: the same `wake` option of `requestRestart`, with no new mechanism.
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
An **access request** is a variant of the Form request (DESIGN.md amendment A). `FormRequest` (`apps/web/src/features/forms/form-request.tsx:83`) branches on `kind`. The `AccessRequest` card shares the shell: `OpenUntil` :581, `DeclineRow` :619, `NotOpenLine` :159, `ResolvedEntry` :1127, `RestartLine` :1251, and the motion and mobile rules of spec §9.8. The copy is settled by the CPO's Clarifications 7–10 on T-11 (the copy batch, 2026-12-08). "(CPO)" marks those strings.

**The open card:**
- **Speaker line:** in the past tense, the same shape as forms (`apps/web/src/features/chat/form-entry.tsx:32`): "@dev asked for the Browser" ("… for Docker inside").
- **Heading:** the card keeps an `h3` heading that names the capability (CPO). It is the card's accessible name (`aria-labelledby`), as the form's title is.
- **The agent's reason:** untrusted text, curly-quoted, clamped to 2 lines with Show all below `md`, as today.
- **"Approving gives @dev":**
  - a 13px muted lead-in, then a real `<ul>` at 14/22 in ink, where the fields go;
  - no icons and no colour; it wraps and never truncates; `@dev` is a Mention chip;
  - the form's Summary line ("Your answers go to…") is **not** shown.
  - Browser items: its own browser that people can watch and take over; a profile kept next to its workspace; a restart when it's idle.
  - Docker items: its own isolated Docker; disk use in a folder next to its workspace, with no size limit; a restart when it's idle. (CPO)
- **Buttons:**
  - **Approve** (primary; it stays "Approve" to pair with Decline as forms do, and the list names the effect) and **Decline** (the optional note, as forms).
  - At 390px the card breaks out of the column (`-mx-8`, as forms), and the buttons stack full-width: Approve, Decline, then "Open until". Decline expands in place.
- **Focus:**
  - Approve is **never** the default focus, and Approve has no ⌘/Ctrl+Enter shortcut.
  - In the Inbox pane on fine pointers, focus goes to the heading (`tabIndex=-1`). In chat nothing autofocuses.
  - Tab order: Approve, Decline.
- **Pending:** copies Submit's (`form-request.tsx:474–500`): "Approving…" with a spinner, the button keeps its width, `aria-busy` and `aria-disabled`, and Decline is held.
- **A blocker, checked first:**
  - The open view carries `blocker: null | "spawned" | "browser_unsupported" | "no_sysbox" | "local"`, computed by `GET /api/form-requests/:id`.
  - With a blocker, a line in **warning tone** (a `warning` TriangleAlert, the text in ink, `role=status`; not an error: nothing failed and the human can't fix it) shows on render, in the failure line's slot, with a **human-facing** sentence, never the agent-facing §4 text (CPO):
    - spawned: "@dev is a spawned agent, so its settings can't change.";
    - browser unsupported: "This factory can't run browsers because its Docker runs rootless." (worded per reason: remote Docker, a factory running as root);
    - no Sysbox: "This host has no Sysbox, so Docker inside can't run.";
    - local: "@dev runs on this machine and already has Docker." Approve is held (`aria-disabled`, focusable, `aria-describedby` the line).
  - The server re-checks on click. A 409 `cannot_approve` shows the same line as a crimson failure (`role=alert`, CircleAlert) and sends focus back to Approve.
  - An Approve whose response is `already_on` shows that resolved entry, never an error.
- **Resolved while on screen** (another tab, §5.4): the card collapses instantly, as today. If focus was inside it, focus moves to the resolved entry, which is announced through the existing polite region.

**Resolved entries** keep the form shape "<State> · <capability> · <time>", with a glyph:

| Outcome | Glyph | Head |
|---|---|---|
| approved | Check | "Approved · Browser · 11:53" |
| already_on | SlidersHorizontal (amendment B) | "Already on · Browser · 11:52", then the muted line "Turned on by Dana" / "by you" / "by the factory" (`resolved_by` null). A Chief of Staff's write names its owner. |
| declined | X | "Declined · Browser · 11:54", with the note as today |
| expired | Clock | "Expired · Browser · 11:51" |
| withdrawn | Undo2 | "Withdrawn · Browser · 11:50" |

- **The restart line** stays on its own muted line under the head, by today's rule: only while the requester has `restartPending` or is `queued`, and within 10 minutes (`form-request.tsx:1251`).
- **The outcome's own words** are used everywhere, not "Answered": the polite announcement (`STATE_WORD`, `form-request.tsx:144`) and the Inbox row's resolved word (`RESOLVED_WORD`, `apps/web/src/features/inbox/form-row.ts:7`). Both map `kind='access'` through `outcome` (Approved / Already on).

**Inbox and push:**
- **The Inbox row:** first line "Asked for the Browser" / "Asked for Docker inside" (`secretsAsked`'s place, `packages/shared/src/form-requests.ts:23`). The second line is the agent's reason, one line, as untrusted prose.
- **Push body** (`packages/shared/src/notification-copy.ts:218`): "Needs the Browser" / "Needs Docker inside" (amendment G). The title is already the requester's handle (`aboutTitle`, `notification-copy.ts:214`), so the push reads "@dev · Needs the Browser" (CPO: the agent's name must show).
- The push groups with the agent's form requests under `form:<agentRef>` (`notification-copy.ts:147`), so "N requests" counts both kinds.
- The Inbox pane uses the same component (`apps/web/src/features/inbox/inbox-pane.tsx:441`, `PaneBody`).

**The Session line of an approved grant** (`config_changed` with `requestedBy`): system tier, 13px muted, "Turned on Browser · by Dana, requested by @dev", with `@dev` as a Mention chip.

**Capability grants aren't risk acknowledgements** (amendment H, CPO confirmed in the copy batch, item 7). The card's list and the setting's note disclose what is granted. There is no checkbox acknowledgement, as for the Browser today.

## 6. Docker inside (Stack B)

### 6.1 Sysbox detection (PR 3, T3)
- The factory reads `docker info`'s `Runtimes`, the way `browser/support.ts:17` reads `rootless` through `client.ts:275`. It caches the result for 60 s.
- Present when `sysbox-runc` is a registered runtime. There is no env flag: it is a fact about the host.
- The result is `present | absent | unknown`. `unknown` (`docker info` failed) never refuses a request or holds Approve, and never claims Sysbox is missing. **At start**, `unknown` is treated like `absent`: the agent starts without Docker inside (§6.7), because a runtime Docker can't confirm is never used.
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
  - When `DOCKER_INSIDE=1` and the entrypoint runs as root, it starts `dockerd --group docker` in the background (log to `/var/log/dockerd.log`) and waits up to 45 s for `docker info`. **If dockerd doesn't answer, the start goes on** (proxy C1, the Q7 rule): it writes `/run/open-factory/docker-failed`, and the factory reports state `failed` (§6.7).
  - The readiness marker (`/run/open-factory/ready`, `:74`) is written only after dockerd answers, so `ensure`'s ready wait (`containers.ts:22–23`) covers it. `READY_TIMEOUT_MS` (30 s) is below dockerd's 45 s wait, so a Docker-inside container's ready wait is 60 s (PR 3). V2 measures the real start time.
- **The stand-in.** `/opt/factory/bin/docker` is first on PATH (`Dockerfile:13`). When `/var/run/docker.sock` doesn't exist, it prints the Q8 message to stderr and exits 1; otherwise it `exec`s `/usr/bin/docker "$@"`. Two fixed messages (Q8; final copy is the CPO's):
  - **Setting off:** "Docker isn't enabled for this agent. Ask for it with the request_access tool (capability docker); a human can approve it."
  - **Setting on, but this start fell back (§6.7, Q7):** the factory passes `DOCKER_INSIDE=unavailable:no_sysbox` or `unavailable:unknown` instead of `1`. The messages are "Docker inside is on for this agent, but this host can't run it (no Sysbox). A human has to fix the host." / "… can't run it right now (Docker couldn't be checked). A human has to look at the host." (proxy A1: `unknown` never claims "no Sysbox").
  - **dockerd failed:** "Docker inside didn't start; see /var/log/dockerd.log." (proxy C1).
  - None of these point to `request_access`, which would refuse with "already on".

  The stand-in prints only these two messages. The reason for a refusal stays with the tool.
- **A custom image without Docker Engine** (decision 7): the entrypoint is the image's own, so dockerd never starts. PR 3 detects the missing engine at start (no `docker` binary in the image, from an `exec` probe or an image label `io.open-factory.docker-engine`) and shows the CPO's notice "Docker inside is on, but this image has no Docker Engine". The agent still starts.

### 6.4 CI (PR 2)
- `base-image-build.yml` (`:96–111`) gains a step that installs Sysbox CE v0.7.2, sha256-pinned per arch, on both the amd64 and arm64 runners (v0.7.2 ships both .debs). GitHub's runners are VMs, so the daemon restart is safe there.
- It then runs a short form of the check against the built image: dockerd starts, `docker run -p` reaches localhost, `-v` works, the setuid probe.
- arm64 runs it only if Sysbox has an arm64 .deb for v0.7.2. Otherwise it is skipped with a note (to be verified at PR 2).
- **The setuid probe is a known issue (#363).** The kit logs a `KNOWN ISSUE` line and a GitHub warning when it sees the known result (a `0:0` setuid file on the host), and doesn't fail. Any other result fails the job, so a fix in the runtimes initiative, or a broken probe, is noticed; then #363, §3.1 and the check are updated.
- **Root never runs what the agent put on PATH.** The smoke test plants every name the entrypoint runs as root, dockerd's included, in an agent-writable PATH folder, and restarts the container with `DOCKER_INSIDE=1`. Under runc this covers dockerd's failure path; the Sysbox kit does the same before its hibernate step, which covers the path where dockerd comes up.

### 6.5 The container spec (PR 3)
`containerSpec` (`apps/server/src/runtime/docker/spec-hash.ts:22–41`) takes `dockerInside: boolean`. When true:
- `HostConfig.Runtime = "sysbox-runc"`;
- one more bind mount: `<FACTORY_HOME>/state/agents/<ref>/docker` → `/var/lib/docker`, read-write (T2: under `state/`, like the browser profile, `apps/server/src/workspace/paths.ts:19`; the agent's workdir never contains it);
- `Env` gains `DOCKER_INSIDE=1`.

The spec hash covers all three (`specHash`, `spec-hash.ts:61`), so turning the setting on or off re-creates the container at the config restart (`containers.ts:159–166`).
- Nothing else changes: `no-new-privileges`, the default bridge network, `host.docker.internal` and no CPU or memory limits (decision 5).
- The data folder is never passed through `checkMounts`. It is a factory-owned path, created with mode 0700 before the create, like the browser profile (`apps/server/src/browser/manager.ts:553`).

### 6.6 Ownership, deletion and the setuid boundary (PR 3)

**The evidence.**
- PR 2's CI, run 48069367520 (Sysbox 0.7.2, kernel 7.0.0-1020-azure, amd64 and arm64): an inner container's root, writing through `-v ./fixtures:/data`, created a file the host sees as `0:0 4755`. The re-run (run 48070575098, both arches) used a source owned by a non-root user (`fixtures` and the workspace both `1001:1001 755`, logged from the host first). The result was the same: `0:0 4755`, and an inner-root file read `0:0 644`.
- Sysbox's storage guide says the same: through a bind mount, the container's root "will do so as if it were the root user on the host" (docs/user-guide/storage.md, "Security Precautions for Storage Mounts"). The ID-mapped bind is identity over 0–65535.
- So with Docker inside, an agent can act as **host root inside every folder bind-mounted into its sandbox**, through any inner container it runs.

**Status (Or, 2026-12-09): accepted as a known issue.** Docker inside ships with V4 open; the fix belongs to the runtimes initiative, tracked in #363. The users' docs get a known-issue note (wording from the CPO). Neither option below was taken:
- **A** was set aside because it is host-specific: each operator would have to harden their own mounts, and the protection would depend on that host's setup.
- **B** is impossible on Sysbox 0.7.2. The spike on the factory host (2026-12-08) found:
  - with `no-new-privileges`, `newuidmap` is refused (EPERM);
  - without it, `/proc/sys` gives EIO in a nested network namespace, so there is no inner bridge;
  - no inner container can start, because a nested user namespace can't mount procfs while Sysbox's `/proc` overmounts are in place. As sandbox root, unmounting them fails with EINVAL on all 13: the kernel locks them.

  Only a change in Sysbox itself could get past this.

The options as they were proposed:

**A. Required: every bind source on a `nosuid,nodev` host mount** (Or to rule; certainty 3, a design change: decision 1 named only the Sysbox install)
- **The check:**
  - **What it covers:** before a Docker-inside start, the factory reads `/proc/self/mountinfo` and finds the mount that holds each bind source.
  - **Which binds:** every bind in the container's final mount list, read-only ones included: the workspace, the granted projects, skills, the CLI bundle (`apps/server/src/workspace/mounts.ts:24–28`) and the Docker data folder.
  - **Anything added later:** the check runs over the list `containerSpec` receives (`spec-hash.ts:22`), not over a list kept by hand, so any bind PR 3 or a later change adds is covered automatically.
  - **Pass:** every holding mount has both `nosuid` and `nodev`.
  - **Fail:** the start falls back by the Q7 rule, with reason `host_not_hardened`. The notice, the `docker` stand-in, the Agent details row and the setting's note say which path isn't hardened. `request_access("docker")` and the Approve preflight refuse with the same reason.
- **The host step (docs; the operator does it once, like installing Sysbox):**
  - a systemd mount unit that bind-remounts `<FACTORY_HOME>` and the folders that hold granted projects and the factory's install with `nosuid,nodev`;
  - the docs give the exact unit and a check command.
- **What it stops:**
  - a setuid or setgid binary, or one with file capabilities, planted by inner root, gaining privilege when run on the host;
  - device nodes.

**What A does not stop (accepted; Or to rule, certainty 3).** Inside any folder that is bind-mounted read-write, inner root has root's file powers:
- it can overwrite, delete or chown files that belong to root or to other users, `.git` internals included;
- it can leave root-owned files and folders that the human can't change or delete without `sudo`.

Why we accept it:
- These folders are already writable by the agent.
- The new part is the bypass of file permissions and the root-owned leftovers, not reach beyond the agent's own mounts.
- Nothing outside the mount list is reachable.

The docs say so in the setting's section. They tell humans to grant Docker-inside agents only projects they would let the agent rewrite, and they give the repair command `sudo chown -R <user>: <path>`.

**Rejected:**
- `nosuid` on the container's bind only: it isn't applied when the file is run on the host.
- Sweeping setuid bits after each stop: it races, misses file capabilities, and is slow on large repos.
- An inner dockerd with userns-remap: `--userns=host` undoes it without an authorization plugin, and inner containers then can't write into binds.
- Refusing Docker inside for agents with granted projects: it defeats the main use (running a project's tests).

**B. A spike that may replace A** (certainty 2): run the inner dockerd **rootless, as the agent user**. Then inner root is the agent's uid, which is the factory user on the host, and neither the host step nor the leftovers happen.
- The unknowns: rootlesskit needs `newuidmap`, which is setuid and blocked by `no-new-privileges` unless the entrypoint, as sandbox root, prepares it; and how inner containers can write into binds.
- It runs in the CI kit after Or rules on A. If it works, A's host step and the `host_not_hardened` reason are removed.
- Result: not possible on Sysbox 0.7.2 (see the status above).

**Deletion and measuring (P2).** One path: a short-lived helper container (runc, unprivileged, no network). It is used **only on the agent's own folders**: the Docker data folder, and the workspace on terminate.
- It **never** touches granted projects. The factory never deletes project content, so root-owned leftovers there are the human's to fix, with the documented `sudo chown`.
- The V10 evidence shows the factory user could delete inner-root **files** in a folder it owns. Inner root can also create **subfolders** owned by root, mode 755. By plain permission rules the factory user can't delete what is inside those.
  - So on terminate, the workspace of an agent whose Docker data folder exists is removed through the helper container too, not through `SafeFs.removeAll` (`apps/server/src/workspace/workspace.ts:203`).
  - Agents that never had Docker inside keep today's path.

### 6.7 Lifecycle (PR 3)
- **Hibernate:** the container stops with `STOP_T_SECONDS = 5` (`containers.ts:19`). That SIGTERMs the inner dockerd, which stops its containers. If the check shows 5 s is too short to stop cleanly, the Docker-inside stop timeout is raised (for example to 20 s) for these containers only.
- **Wake:** the image cache and volumes are kept. Inner containers are stopped, and the docs say so (decision 3).
- **Terminate:** the container is removed (`containers.ts:231–242`). Then the Docker data folder is removed in its own step (§6.6, through the helper container when the factory user can't), **before** `deleteWorkspace` removes the whole state folder (`apps/server/src/workspace/workspace.ts:203–204`). A plain `rm` there would fail on files the inner root owns.
- **Setting turned off (Q5):** the data folder stays until the workspace is deleted. The agent page keeps showing its size. There is no Delete button (Clarification 5). To get the disk back, turn the setting on and let the agent prune, or an operator deletes the folder.
- **Runtime local with the setting on (Q6):** saving is allowed. The setting is ignored while the agent runs local, and the section shows a muted note (CPO copy).
- **One rule for "Docker inside can't run here" (Q7 ⚠, decision 7):** when the setting is on but the host has no Sysbox, the agent **still starts**:
  - it uses the default runtime, with no data mount and `DOCKER_INSIDE=unavailable:<no_sysbox|unknown>`, and its spec hash changes as for any spec change;
  - it gets a `docker_inside_unavailable` notice **only when the state changes** (the last start ran with Docker inside, or this is the first start since the setting was turned on), never on every wake. After an Approve it follows `access_approved`, so the agent reads "Docker inside is on" and then why it isn't running.
  - Agent details shows it actively (§8.2). Whether the approver also gets an Inbox notice is a CPO question;
  - its page shows "Docker inside is on, but this host has no Sysbox".
  - A custom image with no Docker Engine, and a dockerd that fails to start (proxy C1), follow the same rule, each with its own line. The page and the notice word an `unknown` host as "can't run it right now", never "no Sysbox" (proxy A1).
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
### 8.1 The Docker inside section (Clarifications 1, 4, 5; amendments C, D)
- **Placement:** its own Config section after Browser (`apps/web/src/features/config/config-form.tsx:84`), on agents and on profiles (`apps/web/src/features/profiles/profile-config-tab.tsx:76,101`). The section id is `docker`; it is both the `?section=` value and the Review key.
- **Who sees it:** humans only. `HUMANS_ONLY` in `section-nav.tsx:17` gains `docker`, so an agent viewer has no nav entry.
- **Label and description:** "Docker inside" / "Its own Docker for tests and builds." (CPO). "Needs Sysbox on the host" isn't repeated in the description; it shows in the note when it applies.
- **Sysbox presence** comes with the config payload as `present | absent | unknown` (`unknown`: `docker info` failed). The first paint is final, so an enabled box never flips to held. `unknown` makes no claim and leaves the box enabled.
- **States, keyed off the draft runtime** (Run settings' Change is in the same form, so Local→Docker swaps the section in place without a save; on a profile, the profile's runtime):

| Runtime | Sysbox | Setting | Shows |
|---|---|---|---|
| Docker | present or unknown | any | an enabled checkbox |
| Docker | absent | off | a **held** checkbox (amendment D): it keeps its shape, the label is muted, it is `aria-disabled` and focusable, it ignores click and Space, and its `aria-describedby` points at the note "Needs Sysbox on the host" with a docs link. No opacity fade. |
| Docker | absent | on | **an enabled checkbox** (a capability is never trapped on), with the warning-tone note "This host has no Sysbox; it starts without Docker inside" (CPO) |
| Local | n/a | off | a read-only line "Docker inside · Off" with the muted note "Local agents use this machine's Docker." (CPO; DESIGN Forms, one-value collapse) |
| Local | n/a | on | an enabled checkbox with the muted note "Ignored while Local." (CPO) |

- **Draft vs saved (designer #28):** the read-only line and the held checkbox apply only while the setting is off in **both** the draft and the saved config.
  - While the saved value is on, the enabled checkbox stays for the whole edit, so an uncheck can be undone by re-checking, with the turning-off note in the slot.
  - After Save, or after Discard back to off, the next render may collapse or hold it.
  - Focus is never moved by this swap. If the control under focus changes after a save, focus goes to the section heading.
  - Web test: saved on + Local, uncheck, then re-check.
- **One note slot, by priority:** error > warning (no Sysbox while on; no Docker Engine at the last start) > held reason > turning-off note > help.
  - The turning-off note (CPO) says that its inner containers stop, that its Docker data is kept, and how to get the space back.
  - Notes swap with the 150/100 ms opacity fade.
- **The docs link** goes to the docs page that PR 4 adds (`docs/` site, "Docker inside"). It is an inline link with the resting underline, a target at least 24px tall on touch, and when it is external, a new tab with the external glyph and sr-only "(opens in new tab)".
- **The data line:** "Docker data · 3.2 GB", a read-only line under the field's note, outside any left rule.
  - No folder: no line.
  - Measuring: the line shows with its value slot reserved, and no spinner.
  - Measured: tabular numerals and the file browser's byte formatter.
  - Not measured within about 1 s, or an error: "—", whose accessible name and title are "Not measured". A late value replaces it.
  - While the setting is off and data is kept (Q5), a muted line says how to get the space back (CPO).
  - It shows on agents only, never on the profile editor, and never for agent viewers.
  - The size comes from `GET /api/agents/:ref/docker-usage` (server side in PR 3, used in PR 4), measured as §6.6 allows.
- **The "no Docker Engine" warning** is known only from a start. It comes from the last start's record, says that it is about the last start, and points at Run settings → Image. Only one fallback warning shows; "no Sysbox" wins.
- **A Chief of Staff's own Config:** the section is wrapped in `<Locked>` and shows the read-only line "Docker inside · Off" (amendment F). A read-only page shows a `StaticValue`.
- **The save bar:** turning it on or off re-creates the container (§6.5). Anything outside the workspace, the mounts and the Docker data is lost, as on today's image change. The save bar's consequence line (CPO): "Recreates @dev's container when idle. Its Docker data is kept."

### 8.2 Agent details (amendment E)
- **Data source:** the agent summary gains `dockerInside: null | "on" | "off" | "no_sysbox" | "unknown" | "local" | "no_engine" | "failed"`, computed by the server (PR 3; the last start's record for `no_engine`).
- Agent details → Runtime gets a "Docker inside" row like the Browser row: text only, no dot and no orange.
- Values (CPO): On / Off / "On · no Sysbox" / "On · not used (Local)".
- For humans, Off links to `?section=docker`. The data line stays in Config.

### 8.3 Action rows
- `docker_on`:
  - the SlidersHorizontal glyph and "Turned on Docker inside for @dev", with a Mention chip;
  - a ghost Review to `?section=docker`, added to `REVIEWED` and `REVIEW_SECTION` (`apps/web/src/features/chat/action-copy.ts:82,91`).
- `docker_off`: no Review.
- Both never fold, and a refused write gets the crimson glyph and its reason.
- The row states the outcome only; the Config section carries any Sysbox or Local warning.
- Review's arrival centres and tints the section, which exists in every state (§8.1).

### 8.4 Docs
- installing Sysbox, including the host-network note (the installer may add `bip` and `default-address-pools` and restart dockerd);
- the setting;
- inner containers stop on hibernate;
- `docker login` with a Docker Hub token as a secret (decision 6);
- known limits: Sysbox shares the host kernel, #1018, alias DNS to outer containers (#1063), no macOS.

## 9. DESIGN.md amendments (each lands in the PR that builds it)
- **A** (PR 1). Form request: an "Access request" variant paragraph. It covers the past-tense speaker line, the heading, the "Approving gives" list, Approve and Decline, the blocker line, no autofocus on Approve, the resolved words, the Inbox row and the push.
- **B** (PR 1). Resolved glyphs: "Only Answered, Provided and Approved carry a check". Already on uses SlidersHorizontal, the settings glyph of action rows.
- **C** (PR 4). Forms: a "Docker inside section" paragraph after the Browser section. It covers the held-while-off state, the never-trap-on rule, the Local read-only line, the note priority and the Docker data line.
- **D** (PR 4). Form controls: the held checkbox (shape kept, muted label, `aria-disabled`, focusable, inert to click and Space, described by its note, no fade).
- **E** (PR 4). Agent details: the Docker inside row.
- **F** (PR 4). The Chief of Staff's built-in lines: "Docker inside · Off".
- **G** (PR 1). Notifications sheet and the Form request push rule: "Needs the Browser" / "Needs Docker inside".
- **H** (PR 1). Risk acknowledgements: capability grants (Browser, Docker inside) are disclosed by the request card's list and the setting's note, and are not risk acknowledgements (CPO confirmed).

## 10. Tech-lead rulings
- **T1.** An access request's outcome is `answered` with `answers.outcome`, not a new state (Q3's shape).
- **T2.** The Docker data folder is `<FACTORY_HOME>/state/agents/<ref>/docker`, the browser-profile precedent.
- **T3.** Sysbox is detected from `docker info` Runtimes; there is no env flag.
- **T4.** dockerd starts in the entrypoint as namespaced root, before the privilege drop, and `no-new-privileges` stays.
- **T5.** PR 1's tool enum has `browser` only; `docker` arrives with its server support in PR 3.
- **T6.** One open access request per agent and capability is enforced by a partial unique index as well as the check.

## 11. Decisions rated 3/5 or lower (for Or's end review)
| # | Decision | Rating |
|---|---|---|
| Q3 | Exact state shape for "turned on another way" (ruled T1: `answered` + `outcome: already_on`) | 3 |
| Q7 | With Sysbox gone, the agent starts without Docker inside (notice + page warning) instead of failing the start | 3 |
| P-A2 | An Approve that finds the setting already on records "by the factory", not the approver | 3 |
| P-B4 | Docker data is always measured and deleted through a helper container (one path) | 3 |
| P-C1 | A dockerd that fails to start doesn't fail the agent's start (the Q7 rule) | 3 |
| P-D2 | PR 2 (the image) is based on main, not on PR 1 | 3 |
| V4-A | Docker inside needs nosuid,nodev host mounts for every bind (checked at start; else fallback host_not_hardened) | 3 |
| V4-acc | Inner root's file powers inside read-write mounts (overwrite, chown, root-owned leftovers) are accepted and documented | 3 |
| V4-B | Spike: a rootless inner dockerd as the agent user may replace V4-A | 2 |
| V4-known | Or's ruling (2026-12-09): Docker inside ships with V4 as a known issue, #363, for the runtimes initiative; A (host-specific) and B (impossible on Sysbox 0.7.2) not taken | Or's ruling |
| V4-del | The workspace of an agent that had Docker inside is removed through the helper container | 4 |

## 12. Testing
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
