# Harness-pluggable factory and the Codex harness: Technical Design

Task: T-8. Make the factory **harness-pluggable** and ship **Codex as a second, working harness**, proven end to end. One neutral event model, rendered by one Session view. Permissions, capabilities and credentials per harness. Cross-harness spawn, where a spawned agent gets exactly its profile's permissions. **Drop factory defaults entirely.** OpenCode and other harnesses come later, on the same plumbing.

Product source: the T-8 brief, with Or's decisions 1–11 of 2026-11-30 (quoted as "decision N" below). It changes ADRs 0007, 0010, 0011, 0016, 0018 and 0027, and touches 0034, 0036 and 0037. It keeps 0025 (manage_org), 0028 (no compatibility), 0032 (profiles are copies) and 0039 (kits are harness-neutral). The gaps were settled with Or's owner-proxy on 2026-11-30 (decision log: §22). Points rated 3 or lower go to Or in §21.

**Break track.** It is stacked after T-7 (files, #236) and lands in the same breaking deploy as profiles and kits. There is no backward compatibility, no migration and no branched old/new behaviour (ADR 0028). Schema changes ship as the generated migration only.

## 1. Goal

1. **A harness is a plug-in.** Everything Claude-specific sits behind one adapter per harness: the driver, the event mapping, the workspace files, permissions, credentials, models, capabilities and the binary. The rest of the factory speaks only neutral types.
2. **Codex works end to end.** A human creates a Codex agent (choosing the harness first) with an OpenAI API-key credential, and it does real work in the real factory: messages, shell, file edits, the factory's MCP tools, resume after a restart, interrupt, and the Session view.
3. **One transcript model.** Each adapter maps its native events once, on the server, into the factory's own event model. The Session view renders that model by **operation**, never by tool name, and loses nothing it shows today for Claude.
4. **Honest capabilities.** Each adapter declares what its harness supports. The UI, agent tools and generated instructions offer only that. The factory never fakes a missing feature, and factory-owned features (messages, tasks, schedules, spawning) work on every harness.
5. **No factory defaults.** Every agent carries its own credential, and its own model and effort or the harness's default. Bulk changes go through a manage_org agent.

## 2. Acceptance criteria (the whole initiative)

1. A human creates a Codex agent from Create. The harness is the first field, the API-key credential is preselected (it's the only Codex one; with none, Create opens the inline Add credential step first), and the agent answers a message. It runs a shell command, edits a file, calls the factory MCP `send_message`, resumes its thread after a restart, and is interrupted mid-turn. The Session view renders each of those as rows: text, a shell row, a diff, an MCP row, the interrupt marker.
2. A Claude Code agent spawns a Codex profile, and a Codex agent spawns a Claude Code profile. Each child runs with exactly its profile's permissions, none of its spawner's deny rules (§9.3). `may_spawn` is the only gate.
3. Spawning a profile on another harness that names no credential is refused (§9.4): "Profile designer-codex has no credential for Codex. Set one on the profile."
4. Settings has no "Defaults for agents" group. An agent with no `model`/`effort` runs on the harness's default, and Configure says so ("Codex default"). Creating an agent requires a credential, preselected when the harness has exactly one.
5. Claude agents behave as today, and the Session view shows the same rows for every recorded Claude fixture as before the change (the parity goldens, §18.2).
6. A Codex event the adapter neither maps nor deliberately ignores shows as a visible notice ("Codex sent an event this view doesn't show · <type>"). Nothing is silently dropped.
7. The ChatGPT subscription sign-in for Codex exists, is labelled untested and beta, and is covered by fake-driver tests only (§14).
8. A Codex agent's generated instructions teach `schedule_message`, not `CronCreate`. Its composer offers only the commands Codex supports. Its Session view has no crons popover.

## 3. Scope

**In:** the adapter seam and registry; the Claude adapter (today's code, moved behind the seam); the Codex adapter (app-server driver, workspace, permissions, API-key and ChatGPT credentials, models); the neutral event model and Session view by operation; capability-driven UI, tools and instructions; cross-harness spawn and the credential-at-spawn rule; dropping factory defaults; one base image with both binaries; docs and ADR notes.

**Non-goals (named):**
- **Codex's own sandbox modes** (read-only, workspace-write) on hosts where its sandbox works. Local Codex agents run with full access (§13.1, Or decided 2026-11-30); ordered sandbox modes are a follow-up (§23).
- OpenCode or any third harness.
- An image per harness: one base image carries both binaries.
- Codex goals, memories, plugins, apps, review mode, realtime/voice, image generation and browser/computer use: turned off (§13.2).
- Codex background terminals as Waiting tasks (§12.5).
- A per-model price table for dollar estimates (Codex shows tokens only, §8.4).
- Changing an agent's harness, ever (decision 1).

**Anti-goals** (failures even if it works):
- A lossy pass-through layer that drops operations or diffs. Parsing raw output in the browser. A UI that guesses operations from tool names. Two transcript paths alive at once (decision 6).
- A shared permission field that one harness silently ignores (decision 4).
- Claude's Session view showing less than today.
- Codex-only display paths for things both harnesses have.

## 4. Verified facts: Codex 0.172.0

The installed release is `codex-cli 0.172.0` (GitHub `rust-v0.172.0`, 2026-11-24), on the host at `/home/ubuntu/.local/bin/codex`. The app-server schema was generated from that binary (`codex app-server generate-ts`). Unless marked **docs** or **unverified**, every line was run or read in that version. The no-cost checks ran without a key. A paid fixture spike (approved by the CTO, ≈$0.006) used Or's key on the cheapest catalog model. The raw traffic, scrubbed of the key and checked for `sk-`, is kept untracked in `.worktrees/harness-fixtures/`, and PR 4 commits it as fake-driver fixtures.

| # | Fact | How known |
|---|---|---|
| F1 | `codex app-server` speaks JSON-RPC without the `jsonrpc` field, one JSON object per line on stdio. The handshake is `initialize`, then the `initialized` notification. | ran |
| F2 | **Codex's sandbox (bubblewrap) does not run inside our containers.** Run in the base image with the factory's container options (`no-new-privileges`, non-root), it says `bwrap: No permissions to create a new namespace`. It also fails on a stock Ubuntu 24.04 host (AppArmor user-namespace restriction). Codex's docs advise `danger-full-access` inside an already-isolated container. | ran; docs |
| F3 | app-server **ignores `OPENAI_API_KEY`/`CODEX_API_KEY`** in its environment. Auth comes from `$CODEX_HOME/auth.json`, written by `account/login/start {type:"apiKey"}` as `{"auth_mode":"apikey","OPENAI_API_KEY":…}` (mode 0600), with no validation call. | ran (fake key) |
| F4 | ChatGPT device login is a structured call: `account/login/start {type:"chatgptDeviceCode"}` returns `{loginId, verificationUrl: "https://auth.openai.com/codex/device", userCode}`. The code expires in 15 minutes. | ran (not completed) |
| F5 | A thread with no turn is never written to disk. Resuming one after a restart fails with "no rollout found". **Record the thread id only after the first turn starts.** | ran |
| F6 | **Resume after a process restart works.** After a kill and a new app-server, `thread/resume {threadId}` brought the history back, and the model named the file it had created earlier. Threads persist as `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl`. | paid spike |
| F7 | **Mid-turn input:** `turn/start` while a turn is active joins that turn. `turn/steer {expectedTurnId}` returns `{turnId}`, and the steered text appears as a `userMessage` item in the running turn. | paid spike |
| F8 | **Interrupt:** `turn/interrupt {threadId, turnId}` ends the turn with status `interrupted`. A `commandExecution` item still in progress gets **no** `item/completed`. | paid spike |
| F9 | **Diffs:** `fileChange.changes[]` carries `{path, kind: add \| delete \| update{move_path}, diff}`. For `add`, `diff` is the raw new content. For `update` it is bare unified hunks with no file headers (`@@ -1 +1 @@\n-alpha\n+beta\n`). `turn/diff/updated` carries the whole turn's git diff. | paid spike |
| F10 | **Subagents:** a spawn arrives as a `subAgentActivity {kind:"started", id, agentThreadId, agentPath, model}` item. The child's items and its own `turn/started`/`turn/completed` arrive on the child's `threadId`, with `rootTurnId` = the parent turn. Then come `subAgentActivity {kind:"completed"}` and a `collabAgentToolCall {tool:"wait"}`. **A child's `turn/completed` is not the agent's turn end.** | paid spike |
| F11 | **Forbidden command rules are enforced under full access.** A `prefix_rule(pattern=[…], decision="forbidden")` in `$CODEX_HOME/rules/*.rules` blocked a harmless `touch` twice (code mode on and off). **But no app-server item or notification reports the denial.** The rejection text exists only in the model's tool output. `rawResponseItem/completed` exists in the schema but was not emitted. | paid spike |
| F12 | Commands arrive wrapped (`/usr/bin/zsh -lc '…'`), with parsed `commandActions` (`read`, `listFiles`, `search`, `unknown`). | paid spike |
| F13 | `thread/tokenUsage/updated` gives `{total, last}` breakdowns (input, cachedInput, cacheWriteInput, output, reasoningOutput) and `modelContextWindow`. There is no cost. `account/rateLimits/*` works only with a ChatGPT login; with an API key, limits arrive as error codes (`rateLimitExceeded`, `usageLimitExceeded`, `apiKeySpendLimitExceeded`, `projectSpendLimitExceeded`, …). | ran; schema |
| F14 | An `error` notification with `willRetry: true` is not final. An auth failure takes about 13 s of retries before `turn/completed` reports `failed`. | ran |
| F15 | With approval `never`, no approval requests arrive (spike: none). The model can still call `request_user_input`, which arrives as the server request `item/tool/requestUserInput`. | schema; spike |
| F16 | At startup, Codex git-clones OpenAI's plugin catalog into `$CODEX_HOME/.tmp` and installs system skills into `$CODEX_HOME/skills/.system`. Feature flags (`--disable plugins` etc.) are listed by `codex features list`. `memories.enabled` is not a valid key in 0.172.0 (it warns). | ran |
| F17 | AGENTS.md is read from `$CODEX_HOME/AGENTS.md` (global) and from the project root down to cwd. Skills are read from `<cwd>/.agents/skills`, `$HOME/.agents/skills`, `$CODEX_HOME/skills` and `.system`. MCP servers come from `config.toml [mcp_servers.<name>]`: stdio, or streamable HTTP with `bearer_token_env_var` and `env_http_headers`. | ran (skills/list, instructionSources); schema |
| F18 | Unset model → `gpt-6.2-sol` at its default effort `low`. `model/list` works without auth and returns each model's `supportedReasoningEfforts`, `defaultReasoningEffort` and `isDefault`. | ran |
| F19 | **Cheapest model:** OpenAI's pricing page (fetched 2026-11-30) lists `gpt-5-nano` as the cheapest text model ($0.05 in / $0.40 out per 1M). It works through Codex with an API key but warns "Model metadata for gpt-5-nano not found… fallback metadata". The cheapest model in **Codex's catalog** is `gpt-6-luna` ($0.10 / $0.50). The spike and the e2e runs use `gpt-6-luna` at effort `low`. | paid spike; docs |
| F20 | Distribution: the pinned Linux tarballs are `github.com/openai/codex/releases/download/rust-v<V>/codex-{x86_64,aarch64}-unknown-linux-musl.tar.gz`, each with a sha256 digest in the release metadata and a sigstore bundle. The release's `SHA256SUMS` file does not cover these bare tarballs. | ran (gh release view) |
| F21 | A **symlinked** `$CODEX_HOME/auth.json` is written *through* by `account/login/start` (the symlink is kept, the target stays 0600). | ran (fake key) |
| — | How a token refresh writes `auth.json` (in place, or rename-over) | **unverified**: needs a ChatGPT login |
| — | Whether a subagent can outlive its parent's turn and wake it later | **unverified** |

## 5. Inventory: today → after

| Today | After |
|---|---|
| One process-wide `createClaudeDriver` (`app.ts:340`); `AgentRuntimeSpec.claudeBin`, `permissionMode`; `docker.claudeBin` | A `HarnessRegistry` of adapters keyed by harness id (§6). The spec carries `harness`, `bin` and a harness-owned `launch` blob |
| `HarnessProcess.claudeCodeVersion`, `agent_commands.claude_code_version`, image label `io.open-factory.claude-code.version`, `container.claudeCodeVersion` | `harnessVersion`, `agent_commands.harness_version`, one label per adapter binary (`io.open-factory.<harness>.version`) |
| `runtime_journal.claude{pid,start}`; Docker exec wrapper and `comm == "claude"` check | `runtime_journal.proc{pid,start}`; the comm check uses the adapter's binary name |
| Claude-shaped `harnessEventSchema`; `tool-meta.ts` keyed on Claude tool names with `structuredPatch` | The neutral event model (§10): operations, one hunk format, typed records. `tool-meta.ts` is deleted |
| Web renderers, activity verbs, work groups, subagent card keyed on Claude tool names; the browser parses Read line numbers, Grep "Found N files" and Bash stderr | Everything keys on `op`; the adapter delivers clean structured fields (§11) |
| `background-tasks.ts` `TRACKED_TOOLS`; `taskKind(taskType, toolName)` | The adapter emits `background_task_started` with a neutral `kind` (agent, shell, monitor, other) |
| Credentials: `kind` oauth_token \| api_key, all Anthropic | Credentials have a `harness` and a per-harness `kind` (§8) |
| Settings → Factory "Defaults for agents" (model, effort, runtime, image, credential); `resolveRunSettings`; `defaultsChanged` restarts | Deleted (§7). The warm window stays a factory operating setting with a per-agent override |
| `models.ts` (Claude ids), `EFFORTS` | Each adapter's `models()` and efforts; Codex reads `model/list` (§13.6) |
| `claude-md.ts` generated context, CronCreate taught to everyone | One instruction builder with capability-gated sections, written to the harness's context file (§15) |
| `images/base` installs Claude Code only | It installs every adapter's binary, each pinned and checksummed (§13.5) |
| No harness anywhere | `harness:` in `profile.yaml` and `agent.yaml`: required and fixed. It is shown in the UI (§17) |

## 6. The harness adapter

### 6.1 Where it lives

- `packages/shared/src/harnesses/`: what the web and the server both need. Each harness's id, label, capabilities, credential kinds, its permission-config schema and the pure `loosens` function, its effort vocabulary and its event ignore list.
- `packages/harness/src/<id>/`: the driver, process, mapper and live mapping (today's `claude/` stays; `codex/` is new), and the fakes under `testing/`.
- `apps/server/src/harnesses/<id>/`: workspace preparation, credential delivery and verification, model listing, and the sign-in flows.
- `apps/server/src/harnesses/registry.ts`: `HarnessRegistry`, built once in `app.ts`. Server tests inject fakes per harness (`deps.harnesses`), replacing today's single `deps.harnessDriver`.

### 6.2 The interface

```ts
type HarnessId = "claude" | "codex";

interface Capabilities {
  backgroundTasks: boolean;   // tasks that outlive the turn and wake the agent (Waiting)
  monitors: boolean;
  subagents: boolean;         // the harness's own subagents (subagent card)
  crons: boolean;             // in-session crons (crons popover, CronCreate in instructions)
  compaction: boolean;        // manual compact
  slashCommands: boolean;     // the harness's own command list in the composer
  interrupt: boolean;
  rateLimitSignals: boolean;  // per-credential limit status the factory can pause on
  permissionDenials: boolean; // the harness reports denials the factory can show and forward
  midTurnInput: "tool-boundary" | "steer";
  selfStartedTurns: boolean;  // turns the harness starts by itself (cron, task notification)
}

interface HarnessAdapter {
  id: HarnessId;
  label: string;                         // "Claude Code", "Codex"
  binary: { name: string; envVar: string; imageLabel: string };   // claude / FACTORY_CLAUDE_BIN
  capabilities: Capabilities;
  runtimes: readonly ("docker" | "local")[];                      // both: ["docker", "local"]
  credentialKinds: readonly CredentialKindSpec[];                 // §8
  permissions: PermissionPolicy;                                  // §9
  configFiles: readonly string[];        // the harness-owned files in config/: claude settings.json; codex codex.toml
  models(): Promise<ModelInfo[]>;        // §13.6
  efforts(model?: string): readonly string[];
  prepareWorkspace(i: PrepareInput): Promise<Prepared>;           // files, env, extra mounts
  deliverCredential(c: ResolvedCredential): CredentialDelivery;   // env and/or files
  verifyCredential(kind: string, value: string): Promise<VerifyResult>;
  driver: HarnessDriver;                 // start(spec, { resumeSessionId }) → HarnessProcess
  contextFile(workdir: string): string;  // where the generated instructions go
  isResumeUnrecoverable(e: ErrorEvent): boolean;
}
```

- `HarnessProcess` keeps its shape: `send`, `control`, `commands`, `raw`, `stop`, `forceKill`, `events`, `live` and `lineOf`. `claudeCodeVersion` becomes `harnessVersion`, and `control` takes only what the harness supports (`compact` and `interrupt` are checked against capabilities before the runtime calls them).
- `LiveEvent` moves from `harness/claude/live.ts` to `packages/harness/src/live.ts` and becomes neutral (§10.4).
- **Availability.** A harness is offered (in Create, the profile editor and Add credential) only when its binary answers `--version` on the host at boot **and** the configured image carries it (the image label). A missing binary shows once in Settings → Credentials: "Codex isn't installed on this server." A harness with no credential is still shown in Create; selecting it opens the inline Add credential step (Or decided 2026-11-30, §17.1).

### 6.3 What the runtime does with capabilities

`AgentRuntime` reads `adapter.capabilities` and never branches on the harness id. Every `if (harness === …)` outside an adapter is a review finding. The capability flags gate:
- the cron state and the expiry timer (`crons`);
- background-task tracking and Waiting (`backgroundTasks`, `monitors`);
- self-started-turn accounting (`selfStartedTurns`);
- the compact and interrupt controls;
- the slash-command list (`slashCommands`);
- rate-limit pauses (`rateLimitSignals`);
- the `permission_denied` forwarding to the manager (`permissionDenials`).

The web reads the same flags from `AgentSummary.capabilities`.

## 7. Dropping factory defaults (decision 8)

- **Deleted:**
  - From `factory_settings.settings`: `defaultModel`, `defaultEffort`, `defaultRuntime`, `defaultImage` and `defaultCredential`, and the "Defaults for agents" group in Settings → Factory (`defaults-group.tsx`, the arrivals and `?default=` links).
  - `run-settings.ts`, `resolveRunSettings`, the `RunSettingKey` sources, `INHERITED_DEFAULTS`/`DefaultInheritor`, `inheritors()`, `config-changes.defaultsChanged` and `RESTARTING_DEFAULTS`, and `PolicyInputs.defaultRuntime`.
  - Every "Settings → Factory" pointer in messages and tool descriptions (`config-resolver.ts:109`, `agent-service.ts:109`, `org-tools.ts:38`).
- **Model and effort:** unset means the harness's own default. The factory passes no `--model`/`--effort` (Claude) and no `model`/`effort` (Codex). Configure shows the placeholder "Claude Code default", or "Codex default (gpt-6.2-sol)" when `model/list` reports a default (§13.6).
- **Credential:** required in a persistent agent's `agent.yaml`, and fixed there, concrete, never resolved from a default.
  - At create, the picker lists the harness's credentials and preselects when there's exactly one. With none, the inline Add credential step opens and Create is disabled until it exists (§17.1).
  - API and org-tool creates without `credential` take the harness's only credential, else they're refused: "Pick a credential: Codex has 2 (team-key, ci-key)."
  - **A human or a manage_org agent may switch it** (Configure, `write_agent_file`) to another credential of the same harness (Or decided 2026-11-30, §21.4 and §21.10). Like any other restart-requiring config change, it applies when the agent restarts: the one restart rule (restart when idle, never mid-turn, resume the same session) and the footer "Restarts @dev when idle.". Same-harness children that follow it pick it up at their next start. Other agents can't (they can't edit configs at all, ADR 0025).
  - Rotating a credential's value in place (same name) restarts every agent using it when idle, as today.
- **Runtime:** required in `agent.yaml`. Create offers Docker unless chosen otherwise, and an API/org-tool create without `runtime` writes `docker`. Codex offers Local only with the explicit risk acknowledgement of §17.1.
- **Image:** unset means the server's `FACTORY_DEFAULT_IMAGE` (deployment config, not a setting).
- **Warm window:** stays in Settings → Factory with the debounce and the loop guard. An agent's own `warm_window_minutes` overrides it. This is a single field fallback, not a chain. If the Factory page loses its only "Defaults" group, no empty heading remains.
- Every place that showed "Factory default" for these fields shows the harness default or the concrete value instead. "Used by N agents" on defaults goes away with them.

## 8. Credentials (decision 3)

### 8.1 Data

`credentials` gains `harness` (`claude` | `codex`, not null) in PR 2; `account_key` (below) arrives with PR 6. `kind` becomes per-harness, with a CHECK on the pair:

| harness | kind | value | delivered as |
|---|---|---|---|
| claude | `oauth_token` | vault (`value_enc`) | env `CLAUDE_CODE_OAUTH_TOKEN` (today) |
| claude | `api_key` | vault | env `ANTHROPIC_API_KEY` (today) |
| codex | `api_key` | vault | `{"auth_mode":"apikey","OPENAI_API_KEY":…}` (F3), written fresh at every start to `state/agents/<ref>/codex-auth.json` (0600, outside the workspace). Docker: **bind-mounted** onto `<CODEX_HOME>/auth.json`. Local: `<CODEX_HOME>/auth.json` is a **symlink** to it (F21: Codex writes through). Emptied when the process stops |
| codex | `chatgpt` | a **host file**, not the vault (§14) | the account's one file bind-mounted onto `<CODEX_HOME>/auth.json` (Docker), or, for a local agent, `<CODEX_HOME>/auth.json` is a **symlink** to it (F21) |

- **No credential file lives in the workspace** (tech-lead call, from the builder check). Today a Claude credential exists only in the process env. The workspace is browsable (T-7 file browser, ended agents included), so `<CODEX_HOME>/auth.json` on the host is only the empty mount target Docker creates. The key itself sits in factory-owned `state/`, which is never mounted except as this one file. It's emptied at stop and removed at terminate and archive.
- **Every write to a bind-mounted credential file is in place** (truncate and write the same inode, never write-and-rename, never delete-and-recreate while a container exists): a Docker bind mount of a single file follows its inode, so a renamed replacement would leave a running container on the old content. This holds for the per-agent key file and for the ChatGPT account file (§14). Inside the container the agent can read it, just as a Claude agent can read its token from its env.

- Names stay unique across harnesses. `account_key` (nullable, unique per harness) holds the ChatGPT `account_id` for `chatgpt` credentials, so signing in again with the same account updates the same credential.
- An agent's credential must be of the agent's harness. That's checked in one place, `validateConfigWrite`, for agents and profiles alike: "team-max is a Claude Code credential; @dev runs on Codex."
- The Codex `auth.json` is mounted only into that agent's container (above). It's never logged or returned. The env-name module makes `CODEX_HOME` factory-owned (tier 1: refused for everyone in `env`, `secrets` and MCP server `env`, and dropped by `buildAgentEnv`). `OPENAI_API_KEY`, `CODEX_API_KEY` and the `CODEX_*` / `OPENAI_*` prefixes are in tier 2 (agent actors), alongside `ANTHROPIC_*`/`CLAUDE_CODE_*`.

### 8.2 Verification

- Claude: unchanged (a short paid haiku turn).
- Codex `api_key`: `GET https://api.openai.com/v1/models` with the key. 200 means verified, 401/403 means rejected, and anything else is "couldn't verify, try again". It's free and makes no model call. (Tech-lead call: a paid turn adds nothing here.)
- Codex `chatgpt`: verified by a completed device login plus the read-back checks (§14).

### 8.3 Rate limits and failures

- **Claude:** unchanged, except auth failure (#148): a turn Claude ends with `authentication_failed`, or with an API error whose status is 401/403 (after its own retries; the same test Verify applies), → `error {code:"authentication_failed", fix:"credentials"}`. The agent goes Errored and is not retried, as a Codex API key is (no restart-once: nothing refreshes a Claude credential behind our back), and the credential is marked rejected with Verify's copy ("Claude rejected this token." / "Claude rejected this API key."), so its row offers Sign in again or Replace key.
- **Codex, ChatGPT login:** `account/rateLimits/updated` → `rate_limit_status`. The utilization is the higher window's `usedPercent / 100`, and `resetsAt` is that window's. `rateLimitReachedType` set, or an error `usageLimitExceeded`/`rateLimitExceeded`, → `rate_limited` and the credential pause, as today.
- **Codex, API key:** `rateLimitExceeded` → `rate_limited` with no reset time (the 30-minute fallback). The spend limits (`apiKeySpendLimitExceeded`, `projectSpendLimitExceeded`, `organizationSpendLimitExceeded`) → `error {fix:"credentials"}`: "OpenAI spend limit reached for this key. Raise it on platform.openai.com, then restart @x." The agent goes Errored and is not retried, since retrying burns nothing but time.
- **Auth failure:** `unauthorized` or a 401 after retries → `error {code:"auth"}`. For a `chatgpt` credential, the runtime restarts the agent **once** so it re-reads the shared file (our addition, decision 3). A second auth failure before any successful turn marks the credential rejected and shows "Sign in again". For an API key: "OpenAI rejected this key." with the "Replace key" action beside it (§17.3).
- `credentials.rl_*` columns stay: their meaning is neutral, and their comment now says "the harness reported".

### 8.4 Usage and cost

Codex reports tokens, not dollars (F13). Usage rows carry `costUsd: null` for Codex. Every dollar total that spans harnesses either shows dollars only where every row has them or is labelled "$X (Claude only)". Tokens are always shown. There's no price table (§21, decided 4/5).

## 9. Permissions (decision 4; spawning per Or's 2026-11-30 call)

### 9.1 Per-harness config, no common denominator

Each adapter owns its native permission config. There is no neutral permission field.

| Harness | Where | What |
|---|---|---|
| Claude | `config/settings.json` + `permission_mode` (auto \| bypass) in `agent.yaml`/`profile.yaml` | Today's rules: `permissions.allow/ask/deny`, `autoMode.*`, reserved keys, `$defaults` |
| Codex | `config/codex.toml` (new, optional) | `web_search = "live" \| "disabled"` (default `live`) and `forbidden_commands = [["git","push","--force"], …]`: argv prefixes |

- `permission_mode` becomes a **Claude-only** yaml key. On a Codex agent or profile it's "Unknown field." So is `settings.json` (the file is refused in a Codex config folder), and `codex.toml` is refused on a Claude one. The yaml schema is the neutral keys plus the adapter's keys, validated by the adapter.
- `codex.toml` is a strict subset that the factory renders into Codex's native files at every start:
  - `web_search` goes into `config.toml`;
  - `forbidden_commands` is written to `$CODEX_HOME/rules/factory.rules` as one `prefix_rule(pattern=[…], decision="forbidden")` per entry, with each token JSON-quoted (valid Starlark).
  - Any other key is "Unknown field.": `sandbox_mode`, `approval_policy`, `mcp_servers`, `hooks`, `model`, `features`, … are factory-owned.
  - Tech-lead call: a TOML list we own is diffable and testable, where parsing Starlark for the add-only rule isn't.
- **Codex runs `approval_policy = "never"` and `sandbox_mode = "danger-full-access"`**, always. In Docker its sandbox can't run (F2), the container is the boundary, plus the forbidden rules (enforced, F11). **On the local runtime there is no boundary at all**: the agent runs on the host as the factory's user, with full access, no classifier and no approval prompts, guarded only by its forbidden commands. That's looser than any agent the factory allows today (a local Claude Code agent always runs `auto`; bypass needs Docker). Or allowed it at the user's own risk (2026-11-30), so choosing it takes an explicit human acknowledgement (§17.1). Headless Codex never asks (decision 4).
- **Forbidden rules are a guard against mistakes, not a security boundary.** They match argv prefixes after Codex parses the shell command, as Claude's Bash deny patterns do. Docs and the Configure help say so.

### 9.2 The one question every adapter answers

```ts
interface PermissionPolicy<C> {
  read(files, yaml): C;                     // the effective native config
  loosens(before: C, after: C): Issue[];    // agent actors only (ADR 0025's diff rule)
}
```

| | Claude Code | Codex |
|---|---|---|
| `loosens` (agent edits refused) | today's rules: removing a `permissions.deny/ask` or `autoMode.soft_deny/hard_deny` entry; changing `permission_mode` | removing a `forbidden_commands` entry; `web_search` disabled → live |

What an adapter can't answer, the factory refuses with a clear message. Example: a raw write of `settings.json` to a Codex agent gets "Codex agents don't use settings.json. Their permissions are in codex.toml."

### 9.3 Spawning: the profile's permissions, exactly (Or decided 2026-11-30)

Or (on #238): "if the lead has permissions to spawn a profile, then so be it as is." This replaces the brief's decision 5 and the inheritance rule spawned agents have had since S7.
- **A spawned agent gets exactly its profile's permissions.**
  - Claude Code: its `permission_mode`, `settings.json` deny and ask rules, and `autoMode` lists.
  - Codex: its `codex.toml`.
  - They're copied into the child's `config/` at spawn, as everything else from the profile is.
- **The harness doesn't matter.** There's no union with the spawner's deny rules, no "within the spawner" check and no baseline rule. An `auto` Claude Code lead may spawn a `bypass` profile or a Codex profile. Same-harness and cross-harness spawns follow one rule.
- **`may_spawn` is the only gate** (ADR 0036). It's set by humans and manage_org agents. Permission to spawn a profile grants its permissions, as it grants its secrets (ADR 0037) and its credential (§9.4).
- **Kept:**
  - the runtime refusals: no local child under a Docker spawner, and no local child when the factory doesn't allow local;
  - projects come from the spawner (today's rule);
  - the credential at spawn (§9.4);
  - agents can't loosen permissions by edit (ADR 0025, §9.2);
  - a spawned agent's config stays read-only.
- **Consequence, stated once:** whoever puts a looser profile in an agent's `may_spawn` grants that looseness. A manage_org agent can't make a profile looser (`permission_mode` is a frozen, human-only field, and §9.2 applies to profiles too). But it can add an existing `bypass` or Codex profile to `may_spawn`, its own included. The spec keeps that, as Or asked. A narrower rule would treat adding a looser-than-spawner profile like adding a local profile (humans only); Or declined it (§21.1): a manage_org agent can already create any agent it sees fit.
- **Removed in PR 2** (it routes permissions through the adapter, so nothing is built twice):
  - in `spawning/inherit.ts`: `inheritFrom`'s bypass refusal and deny union, `spawnerHolds`' mode and deny parts, and `readDenyRules`, `stricterMode`, `DenyRules`. The runtime and projects parts stay;
  - the `inheritedDeny` plumbing (`agents/start.ts` → `Workspace.prepare` → `buildSettings({inherited})`);
  - the deny part of `config-changes.ts inheritedPart`. Children no longer restart when their spawner's deny rules change, but still do when its credential or projects change;
  - their tests;
  - README's "Inheritance" paragraph, and the profiles-and-kits spec's §9 table (deny rules and permission mode rows), amended in place.
  - The CPO updates ADRs 0006, 0037 and 0039 and `architecture/permissions.md` (a note in the PR).

### 9.4 The credential at spawn (decision 9)

1. The profile's `credential`, if it names one (new optional key on profiles, of the profile's harness, set by humans and manage_org agents). It's **copied** into the child's `agent.yaml` at spawn, and later profile edits don't move live children (ADR 0032).
2. Else, if the spawner is on the same harness: the spawner's credential, followed **live** at each child start (today's behaviour). The child's `agent.yaml` has no `credential`.
3. Else the spawn is refused: "Profile designer-codex has no credential for Codex. Set one on the profile."

Spawners never pick credentials: `spawn_agent` has no credential parameter. Permission to spawn a profile grants its credential, as it grants its secrets (ADR 0037). A credential is "in use" while any non-terminated agent (archived included) **or any profile** names it, and deleting it is refused then, under one rule.

## 10. The neutral event model (decision 6)

### 10.1 Principles

- **Map once, on the server, in the adapter.** The browser never parses native output or guesses an operation.
- Each tool event carries the **operation** (`op`), the **native** name and payload, and normalised fields per op.
- **One diff format:** hunks `{oldStart, oldLines, newStart, newLines, lines[]}` (today's `hunkSchema`). Claude's `structuredPatch` maps to it directly. The Codex adapter builds it from the raw content of an `add` and parses the bare unified hunks of an `update` (F9).
- **Nothing is silently dropped.** Each adapter has an explicit `IGNORED` list of native event types it decided carry nothing to show, each with a one-line reason, checked in its mapper tests. Anything neither mapped nor ignored becomes a `notice` event with the native type and payload, rendered visibly ("Codex sent an event this view doesn't show · thread/goal/updated", §17.5). Claude's current silent drops (`DROPPED_SYSTEM`: hook events, `informational`, `commands_changed`, `session_state_changed`) move onto its `IGNORED` list.

### 10.2 Events (replacing `harnessEventSchema`)

Fields shown are the neutral ones. Every adapter-produced event may also carry `native?: { type: string; payload?: unknown }`, capped like today's payloads (64 KiB per string, `truncated`).

| Event | Fields | Claude source | Codex source |
|---|---|---|---|
| `session_started` | sessionId, model, cwd, harness, harnessVersion, mcpServers[{name,status}] | `system/init` | first `turn/started` after `thread/start` (F5) or the resume response; MCP from `mcpServer/startupStatus/updated` |
| `turn_started` | — | init | `turn/started` on the agent's own thread |
| `message_in` | messages | server | server |
| `input_accepted` | (marks the oldest written, unaccepted input as read) | a `tool_result` or turn start after the write: today's runtime rule, moved into the Claude adapter | the `userMessage` item for that input (F7) |
| `assistant_text` | text, itemKey, parentCallId? | text blocks | `agentMessage` items (commentary and final) |
| `tool_call` | callId, name, input, args (discriminated by `args.op`), itemKey?, parentCallId? | `tool_use` | items: §10.3 |
| `tool_result` | callId, isError, text, detail? (discriminated by `detail.op`), parentCallId? | `tool_result` + `tool_use_result` | the item's `item/completed` (or closed at turn end: F8) |
| `plan_updated` | steps[{text, status}] | — (TodoWrite is a `plan` op tool call) | `turn/plan/updated` |
| `background_task_started` / `_finished` / `background_tasks` | taskId, callId?, **kind** (agent \| shell \| monitor \| other), description?, … | today's (async subagents are `agent`-kind tasks, as today), with `taskKind` moved into the adapter | not emitted (`backgroundTasks: false`) |
| `cron_created` / `cron_deleted` | as today | CronCreate/CronDelete | not emitted |
| `waiting` | reason (`sleep` \| `subagents`), durationMs? | — | `sleep` item; `collabAgentToolCall{tool:"wait"}` |
| `permission_denied` | callId?, toolName, reasonType, reason | today's sources | **none observable** (F11, §21.6) |
| `compacted` / `compact_failed` | trigger, preTokens?, postTokens?, summary? | today's | `contextCompaction` item + `thread/compacted`; tokens from usage when known |
| `retrying` | attempt, max?, message | `system/api_retry` (today dropped) | `error` with `willRetry: true` (F14) |
| `rate_limit_status` / `rate_limited` | as today | `rate_limit_event` | §8.3 |
| `model_fallback` | message | today's | `model/rerouted` |
| `command_output` | command, text | `/context`, `/usage` | — |
| `operator_input` | as today | server | server |
| `notice` | harness, nativeType, text, payload | unmapped lines | unmapped notifications, the `request_user_input` auto-answer, refused approval requests |
| `usage` | model, inputTokens, cachedInputTokens, cacheWriteTokens?, outputTokens, reasoningTokens?, **costUsd: number \| null**, durationMs, numTurns? | `result` | the turn's delta of `thread/tokenUsage/updated.total`, emitted at `turn/completed`; durationMs from the turn. What OpenAI bills (#248): inputTokens = `inputTokens − cachedInputTokens` and no cacheWriteTokens, since Codex's `cacheWriteInputTokens` is part of that uncached input and carries no write premium |
| `turn_end` | isError, terminalReason?, originKind?, command?, apiErrorStatus? | `result` | `turn/completed` on the agent's own thread (`interrupted` → `terminalReason: "aborted"`, `failed` → error) |
| `error` | source, message, detail?, code?, fix? | today's | `error` with `willRetry: false`; the turn error's `codexErrorInfo` → `code` |
| `exited` | as today | process | process |

`session_started.claudeCodeVersion` → `harnessVersion`, `assistant_text.messageId/blockIndex` → `itemKey` (the live reconcile key, §10.4), `toolUseId` → `callId` and `parentToolUseId` → `parentCallId`. `factoryEventSchema` keeps its events. `container.claudeCodeVersion` → `harnessVersion`.

### 10.3 Operations

`op` ∈ `shell`, `read`, `edit`, `search`, `web`, `subagent`, `mcp`, `plan`, `other` (the brief's list plus `plan`, so the todo list has one renderer for both harnesses).

| op | `args` (normalised call) | `detail` (normalised result) | Claude tools | Codex items |
|---|---|---|---|---|
| `shell` | command, description?, background? | exitCode?, stderr?, interrupted?, backgroundTaskId? | Bash (BashOutput, KillShell and Monitor stay `other`, as they render generic today: parity) | `commandExecution` whose `commandActions` aren't all read/search. `command` is unwrapped from `zsh -lc '…'` when the wrapper is exact; else kept as is |
| `read` | path, offset?, limit? | lines[] (no numbering), startLine?, totalLines?, image? | Read (the `N→` numbering and `<system-reminder>` stripping move here from `read.tsx`) | `commandExecution` whose actions are all `read` (path from the action); `imageView` |
| `edit` | files[{path, change: create \| update \| delete \| move, movePath?}] | files[{path, change, hunks, partial?}] | Edit, MultiEdit, Write, NotebookEdit | `fileChange` |
| `search` | pattern?, path?, mode (content \| files) | matchCount?, files? ("Found N files" parsing moves here) | Grep, Glob | `commandExecution` whose actions are all `search`/`listFiles` |
| `web` | query? \| url? | — | WebSearch, WebFetch | `webSearch` |
| `subagent` | description?, prompt?, subagentType?, model? | async?, toolUses?, tokens?, durationMs? | Agent (Task stays `other`: parity) | `subAgentActivity` (started) |
| `mcp` | server, tool, arguments | structured? | `mcp__<server>__<tool>` | `mcpToolCall` |
| `plan` | steps[{text, status}] | — | TodoWrite | (via `plan_updated`) |
| `other` | — | — | everything else (Skill, ToolSearch, CronCreate…) | `dynamicToolCall`, unknown item types (+ a `notice`) |

`tool_result.text` is the display text with nothing left to parse. For shell, `stderr` is split out by the adapter, never appended. The native result payload stays in `tool_result.native`.

### 10.4 Live events

`LiveEvent` becomes neutral and keeps its frames:
- `text_start/text_delta {itemKey}`;
- `tool_start {callId, op, name}`;
- `tool_input {callId, bytes, target?}`;
- `thinking_start/stop`;
- `subagent_progress`;
- `message_stop`.

The adapter sets `target` (path, command or pattern), never the web.
- Claude: as today. `itemKey` = `messageId:index`.
- Codex: `item/agentMessage/delta` → text deltas keyed by item id. `item/started` of a tool item → `tool_start`. Reasoning items → `thinking_start/stop`. `item/commandExecution/outputDelta` is ignored live (the final output arrives with the item).

### 10.5 Persistence

`session_events` is unchanged (type + jsonb payload). `turns`:
- `cache_read_tokens` → `cached_input_tokens`;
- `cache_write_tokens` becomes nullable;
- `reasoning_tokens` is added (nullable);
- `cost_usd` becomes nullable.

`agent_commands.claude_code_version` → `harness_version`. The usage service and pages read the renamed columns and treat a null cost per §8.4.

## 11. The Session view by operation

- The renderer registry (`S/tools/index.ts`) keys on `op`. The rows are: shell, read, edit (the diff component, fed `detail.files[].hunks`), search, web, subagent card, mcp (with the factory MCP blocks keyed on `op === "mcp" && server === "factory"`), plan (todo), and the generic row for `other`.
- Activity verbs, work-group families and the activity line key on `op` and the live `target`. "Read 6 files, ran 4 commands" works for Codex reads that its adapter marked `read`.
- The subagent card keys on `op === "subagent"`, plus the `agent`-kind background task for Claude's async subagents (as today). The two `SUBAGENT_TOOLS` copies are deleted.
- **Deleted from the web:** the Read line-number and system-reminder parsing, the Grep text parsing, the Bash stderr splitting, and every Claude tool-name lookup outside an adapter-provided field.
- **New rows:**
  - `notice`: a quiet row with the text and a disclosure of the native payload;
  - `retrying`: a quiet line "Retrying (2/5)…" that collapses into the next row (for Or §21.3);
  - `waiting`: a quiet line "Waiting on subagents" / "Sleeping 30s";
  - `plan_updated`: the todo renderer.
- Capability gating: the crons popover and quiet cron lines need `crons`, the compact popover `compaction`, the interrupt button `interrupt`, and the background-tasks popover `backgroundTasks || monitors`. A missing capability hides the control; it doesn't disable it.
- **Composer:**
  - The placeholder reads "Raw input to Claude Code · / for commands" or "Raw input to Codex · / for compact".
  - For Codex, "/" lists only the factory commands its capabilities allow (compact). Other text goes as a plain turn.
  - "Goes to <harness label> as typed."
- Usage in the turn footer: "$x est." only when `costUsd` is not null, else tokens ("Worked 2m · 3 tool calls · 12k tokens").

## 12. Runtime and lifecycle changes

### 12.1 Delivery and turns

- Today's "a mid-turn write counts once a tool result follows it" moves **into the Claude adapter**, as `input_accepted`. The runtime counts deliveries only on `input_accepted`, for every harness.
- **Codex mid-turn input** (`midTurnInput: "steer"`): `send` with no active turn → `turn/start`. With an active turn → `turn/steer {expectedTurnId}`. On `activeTurnNotSteerable` (compaction, review), the driver holds the input and starts a turn with it when the active turn ends. Inputs carry `clientUserMessageId` so the `userMessage` item can be matched.
- `originKind` (cron, task-notification) stays Claude-only (`selfStartedTurns`). A Codex turn is always one the factory started.

### 12.2 Interrupt, compact, clear, raw

- Codex interrupt → `turn/interrupt {threadId, turnId}`. The driver closes open tool items as `interrupted` results (F8). The existing hold/`interrupt_unconfirmed` logic is unchanged.
- Codex compact → `thread/compact/start`. Its end arrives as the `contextCompaction` item + `thread/compacted`, and the runtime's `compacting` state ends there.
- `clear` stays denied for agents, as today. "Start a new session" (human) clears `session_id` for both harnesses.
- `raw(text)` on Codex = a plain `turn/start`/`turn/steer` without the envelope.

### 12.3 Resume

`agents.session_id` holds the Codex thread id, recorded at `session_started`, which for Codex fires only after the first turn has started (F5). A resume failure ("no rollout found", `-32600`) → `isResumeUnrecoverable` → the existing "Start a new session" path.

### 12.4 Subagents (Codex)

The driver routes every notification by `threadId`. The agent's own thread drives turns.
- `subAgentActivity {kind:"started"}` → a `tool_call` with `op: "subagent"` (callId = the item id, args from the item's model and path), and `{kind:"completed"}` → its `tool_result` (the child's final message as text). This is the same shape as Claude's synchronous Agent tool.
- The child thread's items map to events with `parentCallId` = that callId, so the subagent card nests them as it does for Claude. Its `turn/*` never end the agent's turn (F10).
- Whether a Codex child can outlive the parent turn is unverified. Until it's seen, a child still running at the parent's turn end is closed with `tool_result {isError: false, detail: {async: true}}` and a `notice` ("Codex subagent still running after the turn; its later output is not shown"). The PR 4 plan records what was observed.

### 12.5 Status

The status precedence is unchanged. Codex agents are never Waiting, because they declare no background tasks or monitors. Codex keeps background terminals alive across turns but never wakes the agent when one finishes, and Waiting promises a wake (agent-status spec §2). Background terminals are a follow-up (§23).

### 12.6 `request_user_input` and approvals (Codex)

- `item/tool/requestUserInput` → answered at once with "No one can answer here. Use send_message to ask your manager, or decide yourself.", plus a quiet `notice` row. The generated instructions say the same once.
- Any `*/requestApproval` (shouldn't arrive under `never`) → `decline`, plus a `notice`.
- Any other server request → a JSON-RPC error "not supported by this host", plus a `notice`.

### 12.7 Docker plumbing

- `exec-transport.ts`: the wrapper, pid file (`/tmp/open-factory-harness.pid`) and comm check are generic. The comm name comes from `adapter.binary.name`.
- `containers.ts` reads every adapter's image label.
- A Codex agent's container is created exactly as a Claude agent's (same hardening, F2).

## 13. The Codex adapter

### 13.1 Runtime

Docker or local (`runtimes: ["docker", "local"]`), **Or decided 2026-11-30**, reversing "Docker-only for now".
- **Local Codex** runs `codex app-server` on the host with `danger-full-access` and approval `never`, the same settings as in Docker. Codex's sandbox can't run on a stock Ubuntu 24.04 host (F2), and ordered sandbox modes are a follow-up.
- The usual local rules apply unchanged:
  - only when the factory allows the local runtime;
  - only humans choose or change a runtime (I7's frozen field); manage_org agents create Docker agents only;
  - no local child under a Docker spawner;
  - only humans touch a local-runtime agent or profile, add a local profile to `may_spawn`, or write a kit a local agent carries (profiles-and-kits §10.1, §10.3a).
- Choosing Local for a Codex agent or profile **requires an explicit acknowledgement** (§17.1). The write carries `acknowledged_risk: "codex-local"`, and the validator refuses a Codex `runtime: local` write without it: "Running Codex locally needs your explicit acknowledgement." The acknowledgement isn't stored in the yaml. It's required on the write that **creates** a Codex agent or profile with `local`, or **changes** a Codex agent's or profile's runtime to `local`; later edits that keep `local` don't ask again. Org tools can't set local anyway.
- Forbidden commands still apply (F11). There's nothing else.
- **The host user's own Codex files:** a local agent's `HOME` is the host user's, as for local Claude Code agents. So Codex also reads that user's `~/.agents/skills` and `/etc/codex/skills`. The factory never touches the user's home, so local Codex agents may see those skills. This is a documented local-runtime limitation, like the existing "a local agent could edit any file under FACTORY_HOME" (profiles-and-kits §10.3). PR 4 checks whether a `config.toml` key can exclude those roots and uses it if one exists.

### 13.2 Workspace (`prepareWorkspace`, every start)

- **`CODEX_HOME` = `workspace/.codex-home/`** (0700). It's inside the workspace, so it's the same path in the container and on the host (local), and not under `/tmp` (F16 refuses helper binaries there). It holds sessions, its SQLite state and the generated files below.
- **`config.toml`** (generated whole, never merged):
  - `approval_policy = "never"`, `sandbox_mode = "danger-full-access"`;
  - `cli_auth_credentials_store = "file"`;
  - `web_search` from `codex.toml`;
  - `[features]` off: `plugins`, `remote_plugin`, `apps`, `goals`, `image_generation`, `browser_use`, `computer_use`, `memories` (a feature flag in `codex features list`);
  - `history.persistence = "none"`;
  - `shell_environment_policy`: `inherit = "all"` and `ignore_default_excludes = true`. Codex otherwise drops variables whose names contain KEY, SECRET or TOKEN from commands it runs, which would silently keep a kit's `GH_TOKEN` from the agent's shell. Parity with Claude: the effective env reaches every command.
  - `[mcp_servers.*]` from the effective MCP servers (§13.4), including `factory`.
- **`AGENTS.md`** in `CODEX_HOME`: the generated instructions (§15) with the persona. Codex's global instruction file is the analogue of `.claude-config/CLAUDE.md`.
- **`workspace/AGENTS.md`**: the agent's notes, read natively as the project-level file (F17), exactly as for Claude.
- **`rules/factory.rules`**: from the agent's own `forbidden_commands` in its `codex.toml` only (§9.3).
- **`auth.json`**: §8.1.
- **Skills:** linked into `workspace/.agents/skills/<name>` (repo scope, F17). It's scrubbed and relinked every start, like `.claude/skills`. `$CODEX_HOME/skills/` except `.system`, and, in Docker, the container user's `$HOME/.agents/skills/` (Codex's user scope, which persists in the container), are emptied every start, like `scrubAgentFolders`, so an agent can't plant a skill the factory never sees.
- **Refused project config:** a `workspace/.codex/` folder with `config.toml`, `hooks.json` or `rules/` fails the start, like `checkProjectSettings`: "Remove .codex/config.toml from the workspace. Codex settings come from Configure."

### 13.3 Driver (`codex app-server`)

- Spawn `codex app-server` with `CODEX_HOME`, `HOME` = the container user's home, and the agent env.
- `initialize {clientInfo:{name:"open-factory"}, capabilities:{experimentalApi:false}}`, then `initialized`. Nothing in this design needs the experimental API (steer is stable).
- `thread/start` / `thread/resume` with `cwd`, `approvalPolicy:"never"`, `sandbox:"danger-full-access"`, and `model` only when set. `effort` goes on `turn/start` only when set.
- The mapping is §10. The ignore list starts as follows, each entry with its reason, and is reviewed in tests:
  - `thread/readState/changed`, `thread/status/changed`, `thread/settings/updated` (housekeeping);
  - `remoteControl/status/changed`, `skills/changed`, `app/list/updated`, `account/updated`, `account/login/completed` (not session content);
  - `turn/diff/updated` (the per-item diffs carry it);
  - `item/commandExecution/outputDelta` (the final output arrives with the item);
  - `serverRequest/resolved` (the host already answered the request and shows its own notice);
  - `deprecationNotice` (appears on every resume);
  - `item/commandExecution/terminalInteraction` (a stdin poll of a running command; no user-visible event);
  - `configWarning` and `warning` → **not** ignored: they map to `notice`.
- `stop`: close stdin, grace, SIGTERM, as today.

### 13.4 MCP translation

Kits and agents keep the `mcp.json` shape (`mcpServers`). The adapter translates each entry into `[mcp_servers.<name>]`. **The rule: secret values are never written into `config.toml`.** Variables pass by name, from the agent process's env, as Claude's `${VAR}` expansion does.
- stdio: `command`, `cwd` and literal `args`/`env` values → the same keys.
  - An `env` entry whose value is exactly `${NAME}` under the same name (`GH_TOKEN: "${GH_TOKEN}"`) → `env_vars = ["GH_TOKEN"]` (Codex passes it through from its own env).
  - A `${…}` anywhere else (inside `args`, renamed as in `FOO: "${BAR}"`, or mixed with text) can't be expressed without writing the value to disk, so it fails the start (below).
  - Stdio servers otherwise get only Codex's small default env, so the factory always lists the env names the entry references, and nothing more.
- http `url` with `headers` → `bearer_token_env_var` when the header is exactly `Authorization: Bearer ${VAR}`, and `env_http_headers` when a header's value is exactly `${VAR}`.

An entry Codex can't express (a header mixing text and a variable, an unsupported type) fails the start: "MCP server sentry in kit monitoring uses a header Codex can't express." Configure shows that as an issue on Codex agents only. The factory server is `url` + `bearer_token_env_var = "OPEN_FACTORY_AGENT_TOKEN"`.

### 13.5 Image

`images/base` gains a Codex step, mirroring Claude's:
- `ARG CODEX_VERSION` from `images/base/codex-version` (`0.172.0`);
- the per-arch sha256 digests pinned in `images/base/codex.sha256` (copied from the release metadata, F20, since `SHA256SUMS` doesn't cover the bare tarballs);
- `sha256sum -c`, then installed at `/usr/local/bin/codex`, with the label `io.open-factory.codex.version`.

A build check runs `<bin> --version` for every adapter binary and compares it to its pin. A Codex version bump regenerates the app-server TypeScript types (`codex app-server generate-ts`) into `packages/harness/src/codex/protocol/`, and CI fails if they differ from the pinned version's output.

### 13.6 Models and efforts

- Codex models come from `model/list` (no auth needed, F18), run once per binary version on the server host and cached in memory: id, display name, efforts, default effort, `isDefault`.
- Configure's model field suggests them (free text still allowed, like Claude's). The effort field offers the model's `supportedReasoningEfforts`. An effort the chosen model doesn't support is refused at write: "gpt-6-luna doesn't support effort ultra."
- Claude's `models.ts` aliases and ids move into the Claude adapter unchanged.

## 14. ChatGPT subscription sign-in for Codex (untested, decision 3)

**Ships untested and flagged:** Or has no Codex subscription. Every UI entry point says "Untested · beta". The docs record what was run (F4: the device-code call returns URL and code; F21: symlinked `auth.json` is written through) and what wasn't (a completed login, a token refresh, a refresh race).

1. **Start** (human, Settings → Credentials → Add → Codex → "Sign in with ChatGPT"):
   - The server creates a throwaway home `state/codex-login/<attemptId>/` (0700) with `config.toml: cli_auth_credentials_store = "file"`.
   - It starts `codex app-server` there and calls `account/login/start {type:"chatgptDeviceCode"}`.
   - The UI shows the verification URL (a link) and the code (copyable), with the notes:
     - "Device sign-in is beta: turn it on in ChatGPT → Settings → Security first."
     - "API keys are recommended for large fleets."
   - The attempt times out after **5 minutes** (`account/login/cancel`). The UI reuses the setup-token flow's attempt model (`SignInAttempts`).
2. **Finish:**
   - `account/login/completed {success:true}` → read `auth.json` back with a no-follow open on every path component. It must be a regular file owned by the server user, mode exactly 0600 and ≤ 64 KiB.
   - Validate it: `auth_mode` is ChatGPT, it has `tokens.account_id` and at least one token, and it holds no `OPENAI_API_KEY`.
   - Every failure maps to one fixed message ("The sign-in didn't produce a usable login. Try again."), and no file content is ever logged.
3. **Store:**
   - **One host-owned file per ChatGPT account:** `state/credentials/codex/<account_id>/auth.json` (dir 0700, file 0600). The first write is atomic (temp file + rename, before any container mounts it); every later write (signing in again) is in place on the same inode (§8.1).
   - The credential row (`harness: codex, kind: chatgpt, account_key: <account_id>`) is created, or updated when the account already exists, so signing in again replaces the tokens in place.
   - The throwaway home is deleted.
4. **Use:**
   - Each Codex agent on that credential gets the file **bind-mounted read-write** at `<CODEX_HOME>/auth.json` (Docker).
   - Local runtimes, later, would symlink it (F21 shows Codex writes through a symlink).
   - So there is one live copy of the rotating refresh token.
   - **Risk, unverified:** if a refresh writes by rename-over rather than in place, a bind-mounted single file breaks (EBUSY). PR 6 checks Codex's write path in source for the pinned version, and if it renames, mounts the account directory instead and points `CODEX_HOME/auth.json` at it with a symlink.
5. **Refresh failure:** the restart-once rule (§8.3), then "Sign in again", which marks the credential rejected and adds an inbox notice for humans.
6. **Delete:** refused while in use (§9.4). When allowed, the account folder is removed.

## 15. Generated instructions and agent tools

- **One builder** (`apps/server/src/workspace/instructions.ts`, from `claude-md.ts`) assembles the same sections for every harness. The adapter supplies the label, the file (`contextFile`) and the capability flags.
- "a team of Claude Code agents" becomes "a team of AI agents".
- **Gated sections:**
  - Scheduling teaches `CronCreate`/`/loop` only with `crons`, else `schedule_message`.
  - The background-work notes need `backgroundTasks`/`monitors`.
  - Slash commands need `slashCommands`.
  - Codex gets one line: "Some commands are blocked by policy; if you need one, ask your manager." It also gets the `request_user_input` line (§12.6).
- **Agent tools:**
  - `send_command` to a Codex agent accepts only the commands its capabilities allow (`/compact`), else: "Codex has no slash commands; send a message instead."
  - `spawn_agent`'s profile lines gain the harness: `- designer (Codex): Reviews UI…`.
  - The refusals of §9.3 (runtime) and §9.4 (credential) are the tool's error text.
- **Org tools (manage_org):**
  - `create_agent` gains `harness` (required) and keeps `credential` (§7).
  - `create_profile` and `write_profile_file` gain `harness` (required, fixed after creation) and `credential` (optional).
  - `list_org_resources` lists credentials with their harness.
  - An org tool can never change a harness: "An agent's harness can't change."

## 16. Profiles, agents and config files

- `profile.yaml` and `agent.yaml` gain **`harness: claude | codex`, required**. It's written at creation and **never changeable**: any write that changes it is refused for every actor, humans included (decision 1). Save as profile copies it.
- `profile.yaml` gains the optional `credential` (§9.4). Agents' `credential` is required for persistent agents (§7).
- The harness-owned files and keys are validated by the adapter: Claude `settings.json` + `permission_mode`, Codex `codex.toml`.
- `may_spawn` may list profiles of any harness. Picking one shows its harness, and the consent note (today: its secrets) also names what it grants beyond the spawner: its credential, and its permission mode when it's `bypass` or Codex, one muted paragraph ordered secrets → credential → permissions, e.g. "Spawned agents get designer's secrets: FIGMA_TOKEN (and its kits'). They use credential team-key. They run on Codex, with no approval prompts. Its limits are its container and the profile's forbidden commands." (designer, 2026-11-30; wording in the PR 5 plan)
- Kits stay harness-neutral (ADR 0039). A kit carried by a Codex agent is translated by its adapter (MCP, §13.4). Skills are linked into the harness's skill folder.

## 17. UI

All screens follow DESIGN.md. Designer review (2026-11-30) is folded in. The DESIGN.md amendments it needs are listed in §17.8 and land in the PR that ships each piece.

### 17.0 Shared rules

- **The harness label is plain muted Geist text:** "Claude Code" or "Codex". It's never mono, never coloured, never a logo, and has no per-harness hue (orange means live; identity hues belong to avatars). UI and tool copy say "Claude Code", never bare "Claude" (that's the model), and never say "baseline" to a user ("standard permissions").
- **Absent, not disabled.** A control for a capability the harness never has is absent (crons popover, the slash list beyond compact). A disabled control means temporarily unavailable, as DESIGN already says. Interrupt is visible for every harness that declares it.
- **One-option controls are never rendered.** A choice with one possible value is a read-only line ("Harness · Claude Code", "Runtime · Docker").

### 17.1 Create agent

```
New agent
  Harness       ( Claude Code | Codex )        ← radiogroup "Harness", roving tabindex; first field
  Handle        [ dev            ]
  Manager       [ You (Or · @orlevi) ▾ ]
  From profile  [ none ▾ ]                      ← this harness's profiles only
  ▸ More options   Docker · team-key · default kit · spawning off
      Credential   [ team-key ▾ ]               ← this harness's; second line: "API key" / "ChatGPT account"
      Runtime      Docker | Local               ← Local only when the factory allows it; for Codex, Local opens the risk acknowledgement (§17.1a)
      Model        [ Codex default (gpt-6.2-sol) ]
      Effort       [ Model default ▾ ]
```

- **Harness comes first** because it scopes every field below it (amendment 1).
- **Every installed harness is shown, with or without a credential** (Or decided 2026-11-30, §21.9; this overrides decision 1's "a harness with no credential isn't offered"). Selecting a harness with no credential opens the inline "Add credential" step under the Credential field (DESIGN's inline-prerequisite disclosure, behind the 1px left rule), already scoped to that harness: pick the kind, then the §17.3 / §17.4 flow. **Create stays disabled until the harness has a credential.** Once it's added, it's preselected and the form continues. "Installed" still means the binary and image check of §6.2: an uninstalled harness isn't shown.
- **One harness installed:** the read-only line "Harness · Claude Code" (no one-option control).
- **Zero credentials anywhere** is the same case: the harness is selected (or the only one), and the inline Add credential is open.
- **Changing the harness** clears From profile, Credential, Model and Effort with no confirm (nothing is saved). A polite live region announces "Credential, model and effort were reset."
- **Credential options:** a second line gives the kind ("API key", "ChatGPT account") and any state ("Rejected", "Rate limited"). A rejected credential isn't pickable.
- **Model placeholder:** "Codex default (gpt-6.2-sol)". If `model/list` is slow or fails, it reads "Codex default", with no spinner and no layout shift.
- **Segmented control at 375px and 200% text:** labels wrap and never truncate. If the two segments don't fit, they stack. Hit areas are at least 40px on touch.

### 17.1a Local Codex: the risk acknowledgement (designer, 2026-11-30)

Choosing Local for Codex widens what an agent can touch past anything else in the factory, so it is its own explicit action (amendment 3).
- **Where:** the Runtime segmented control (Docker | Local) on Create (More options), in the profile editor, and in Configure's human-only runtime Change.
  - When a human picks Local for a Codex agent or profile, an inline risk block opens directly under the control, behind a 1px left rule. There's no box and no modal.
  - More options opens itself if needed. A polite live region says "Local runtime needs your confirmation below.", with no focus move.
- **The block:** one paragraph (it wraps and never truncates):
  > Codex will run directly on this machine with full access. It has no approval prompts and no sandbox. Forbidden commands are a guard against mistakes, not a boundary. Choose Docker unless you trust everything this agent will read and run.

  Then one real checkbox, with a 40px touch target and a freely wrapping label:
  - Create and Configure: "I understand this agent can read and change anything on this machine that the factory's user can."
  - Profile editor: "I understand agents from this profile can read and change anything on this machine that the factory's user can."
- **Validation on submit only.** An unchecked box shows its error in the note line (alert icon, crimson, crimson box edge), and the primary stays enabled:
  - "Confirm that you understand before creating a local Codex agent."
  - "… before saving a local Codex profile."
  - "… before switching @dev to the local runtime."

  The server refuses the same write without `acknowledged_risk` (§13.1).
- **Configure** (designer addendum): today's Runtime row is kept (read-only value, ghost "Change" for humans, the segmented control in place, saved with the page footer). Picking Local on a Codex agent saved as Docker opens the block under the row. It's validated on Save in the row's note line, and Save stays enabled. Reverting to Docker, or Discard, removes the block. An agent already saved as Local shows no block, and unrelated saves never re-ask. Docker → Local needs the acknowledgement; Local → Docker doesn't. The Codex Permissions note follows the **pending** value, so the consequence shows before saving.
- **Per act:**
  - Switching back to Docker removes the block and resets the box. Choosing Local again asks again.
  - Creating from a local Codex profile preselects Local with the block open and unchecked: creating is a separate act.
- **Who:**
  - Agent actors never see the option. Org tools refuse with "Only a human can run Codex locally."
  - When the factory doesn't allow local, reuse the existing pattern on Create and Configure alike: Local stays visible, `aria-disabled`, focusable and described with today's note "Disabled on this factory: set `FACTORY_ALLOW_LOCAL_RUNTIME` on the server". It is not a read-only line.
- **Afterwards:** a persistent warning badge, "⚠ Local · full access". It's plain Geist (not mono, not crimson, since it's a standing fact, not an error), and the icon's accessible name is "Warning". It appears:
  - in the agent header subtitle ("Codex · Local ⚠ full access") and the Agent details;
  - in Configure's Runtime row;
  - in the Profiles list;
  - on the second line of options in the Create, spawn and may_spawn pickers.

  The More options summary reads "Local · full access" instead of "Docker".
- **The Codex Permissions note** for a local agent (or a pending Local) reads "Codex runs without approval prompts. Here its only limit is the forbidden commands below." (The container sentence would be false.)
- **The may_spawn consent note** for a local Codex profile: "They run on Codex directly on this machine, with full access and no approval prompts." This replaces the container sentence.
- **Sidebar:** no mark. The row's tooltip and accessible name read "@dev · Codex · local".

### 17.2 Configure

- **Harness and runtime rows:** two adjacent rows head Run settings. "Harness · Codex" is read-only with the note "Fixed at creation." (amendment 2). Runtime keeps today's human-only Change (profiles-and-kits §7.1a) for both harnesses. For a local Codex agent the row reads "Local", with the note "Runs directly on this machine." and the "Local · full access" badge (§17.1a).
- **Model and Effort:** the harness default is the placeholder.
- **Credential:** lists the harness's credentials (with kind lines). Humans can change it, agents see it read-only.
- **Permissions** renders the adapter's form. Claude: today's mode field and the `settings.json` tab. Codex:

```
Permissions
  Codex runs without approval prompts. Its limits are its container and the rules below.   ← muted note
  Web search      ( On | Off )
  Forbidden commands · 2                                              Add
    git push --force                                                   ⋯
    rm -rf /                                                           ⋯
  Blocks any command that starts with an entry. A guard against mistakes, not a security boundary.
```

- Codex form details:
  - It follows the Configuration-lists pattern: a count in the group label, a ghost Add in the label row, one ⋯ menu per entry (Edit, Remove).
  - Entries are literal commands, so they're mono, wrapping anywhere (pre-wrap).
  - Empty state: the muted line "No forbidden commands."
  - The raw tab edits `codex.toml`.
  - For agent actors the form is read-only. A refused change appears as an inline note under the field with the validator's message verbatim, not a toast.
  - No Claude-style mode field is rendered for Codex.

### 17.3 Settings

- **Factory:** the "Defaults for agents" group is gone. The page keeps its title, sub-nav entry and the warm window, debounce and loop-guard fields, with no empty heading. Old `?default=` links redirect to the page.
- **Credentials:**
  - Grouped by harness. Group headings are ordinary group labels with counts ("Codex · 1"), not eyebrow labels.
  - An empty group shows the muted line "No Codex credentials." with Add in the row.
  - Each row shows its kind and "Used by N agents and M profiles". The line wraps.
  - Delete while in use is refused, naming and linking the users: "Used by @dev, @lead and 1 profile. Switch them first."
- **Add credential** is one sheet:
  1. Name.
  2. A Harness segmented control.
  3. A kind list with one-line descriptions:
     - Claude Code: Sign in / Paste token / API key (today).
     - Codex: **API key** first ("Recommended for large fleets"), then **Sign in with ChatGPT** with the "⚠ Untested · beta" badge.
  
  The badge is the version-pin style: warning icon plus words, never colour alone.
- **Rejected or failed credential:** a "Replace key" (API key) or "Sign in again" (ChatGPT) action, placed next to the failure, opens the sheet. Messages never point to a page.

### 17.4 ChatGPT device sign-in states (§14)

**Before start**
- The credential name field first.
- Then the two notes, visible before the user acts:
  - "Device sign-in is beta: turn it on in ChatGPT → Settings → Security first."
  - "API keys are recommended for large fleets."
- Then the "⚠ Untested · beta" badge.
- The primary button is "Start sign-in" (the prerequisite-step rule).

**Waiting**
- The verification URL as a link ("Opens ChatGPT in a new tab").
- The code in mono:
  - big (≥ 1.25rem) and selectable, with a "Copy code" button;
  - a visually hidden, character-spaced accessible name;
  - at 375px it may break at the dash.
- A pending line "Waiting for you to approve in ChatGPT…", with a spinner beside the label, polite-live.
- A static note "Code expires in 5 minutes." No countdown.
- Cancel is always available (`account/login/cancel`).

**Terminal states** (the code stays on screen until replaced)
- **Expired:** "The code expired. Start sign-in again."
- **Success:** the sheet closes, with a toast "Added team-chatgpt", or "Updated team-chatgpt" when the account already existed.
- **Failure:** "The sign-in didn't produce a usable login. Try again." shown inline, with Retry.

**Sign in again** (a rejected ChatGPT credential) uses the same flow. An API-key credential's replace sheet is a single key field.

**First auth failure:** the runtime's one automatic restart (§8.3) looks like the normal Restarting state: no Errored flash, no Inbox item. Only the second failure shows "Sign in again" and the Inbox notice.

### 17.5 Session view rows (§11)

- **`retrying`:**
  - One quiet row updated in place ("Retrying (2/5)…"), with no animation and no tooth.
  - On success it stays as a record: "Retried 2 times · 19:32" (the repeated-failures merge format).
- **`waiting`:** quiet static text ("Waiting on subagents", "Sleeping 30s"), with no spinner and no tooth. Codex agents never get the header Waiting status (§12.5).
- **`notice`:**
  - Muted, minimum 32px, wraps and never truncates. A warning-level notice pairs the warning icon with a word.
  - The native-payload disclosure is untrusted text: mono and pre-wrap, with bidi and control characters made visible. The server redacts it, as for every event payload (secret values never reach events).
  - ⋯ menu: Copy text, View raw.
  - Identical notices merge ("3 times · last 19:32").
  - Copy:
    - unmapped event: "Codex sent an event this view doesn't show · item/foo";
    - §12.6: "Codex asked a question. It was answered automatically: no one can answer here.";
    - declined approval: "Codex asked for approval and it was declined."
- **Composer:** for Codex, "/" lists only "compact". With no match, it shows "No commands for Codex. Send a message instead."

### 17.6 Refusal and error copy

- One rule: name the owner and the fix, in one or two sentences, in words that work for an agent reading tool output and a human reading an inline error.
- Agent-facing strings (tool errors) are §9.3 (runtime) and §9.4 (credential), saying "Claude Code", never bare "Claude" (proxy 4/5).
- **One check, two renderings:** the human-facing and agent-facing strings are rendered from one refusal reason, produced by the one check (§9.3, §9.4). The picker calls the same check; it never runs a second one.
- Where a human is the actor (the may_spawn picker, Create):
  - "Profile designer-codex has no credential yet. Set one on the profile before this agent can spawn it." (warning icon + words, with a "Set a credential" link)
- The spawn and may_spawn pickers put the harness on each option's second line ("Reviews UI… · Codex"). They evaluate the spawn checks (runtime, credential) live: when one would refuse, the refusal note sits on the option itself, before a spawn fails at runtime.

### 17.7 Elsewhere

- **Header subtitle** "Codex · Docker", in both the Chat and the Session headers.
- **Agent details** and the **palette's** agent entries show the harness as a muted second line.
- **Sidebar tree:** no harness mark (Q10; the designer agrees, for Or §21.5). The row's accessible name and tooltip, including the collapsed rail's, read "@dev · Codex". Scanning by harness, if ever wanted, is a filter, not a mark.
- **Profiles list:** a harness column. Below 40rem it drops to a second line under the name ("Codex · 2 kits").
- **Usage:**
  - Tokens are in the primary column for every row.
  - Dollars follow §8.4, and "(Claude Code only)" is visible text, not a tooltip, and wraps at 200%.
- **Copy:** every user-facing "Claude" that means the harness uses the agent's harness label ("Goes to Codex as typed", "Codex default").
- Everything stays in rem. No new colours: `warning` for the beta icon, `crimson` plus icon for errors.

### 17.8 DESIGN.md amendments (explicit)

1. **Forms:** Harness comes first on Create, ahead of the identifier, because it scopes every field below it. And a one-option control is never rendered: it collapses to a read-only line.
2. **Configure:** "the one fixed setting is the runtime" becomes "harness and runtime": two adjacent read-only rows with the note "Fixed at creation." ("can't change" is never a row's content).
3. **Risk acknowledgements** (new rule beside Version pins): a choice that widens what an agent can touch is its own explicit action. It shows the risk inline next to the control, takes one checkbox stating the consequence (never a typed confirm or a modal), resets when the user chooses away, and leaves a persistent warning badge wherever the thing appears. First use: local Codex (§17.1a).
4. **Harness label** Do/Don't: plain muted Geist text; never mono, colour, logo or per-harness hue.
5. **"Untested · beta" badge:** the version-pin style (warning icon + words).
6. **Capability gating:** "A control for a capability the harness never has is absent", next to the disabled-control rule.
7. **Timeline rows:** `notice`, `retrying` and `waiting` entries (§17.5).
8. **Credentials groups:** ordinary group labels with counts, not eyebrow labels.

## 18. Testing

The standards are AGENTS.md's. Highlights:

### 18.1 Fakes and fixtures

- **Fake Codex:** `packages/harness/testing/fake-codex.mjs`, a Node script speaking app-server JSONL that replays scenario slices of recorded traffic. It is the spike's scrubbed traffic (PR 4 commits it to `packages/harness/fixtures/codex/`), plus slices written from the generated schema for what the spike didn't cover: compaction, `requestUserInput`, rate-limit and spend errors, auth failure, unknown notifications. The fake Claude stays.
- **Mapper tests per adapter:** every fixture maps to the expected neutral events (snapshot plus targeted assertions):
  - every native type is either mapped or on `IGNORED`; an unknown one yields a `notice`;
  - Codex diffs (add and update) produce the right hunks;
  - a child thread's `turn/completed` doesn't end the turn;
  - an interrupted command closes as interrupted.

### 18.2 Claude parity goldens

PR 2 (before any event change) adds a test that renders every recorded Claude fixture through the Session view (jsdom: roles, accessible names and text) and stores the output as goldens. PR 3 must reproduce them exactly. The only allowed differences are the new `retrying` line, if Or keeps it (§21.3), and renamed internal fields that don't show.

### 18.3 Security boundaries (each with a crossing attempt)

- An agent can't remove a forbidden command, turn web search on, or change `harness`, `permission_mode` or (for agent actors) `credential`.
- A spawned agent's generated settings hold exactly its profile's rules: an `auto` lead with deny rules spawns a `bypass` profile, and the child runs `bypass` with none of the lead's deny rules. A spawned agent still can't loosen its own config, and a manage_org agent can't make a profile `bypass`.
- A profile credential of the wrong harness is refused.
- A Codex `runtime: local` write without the acknowledgement is refused for humans; any agent actor's local runtime write is refused, as today.
- A `workspace/.codex/config.toml` fails the start.
- The ChatGPT read-back refuses a symlinked, group-readable, oversized or wrong-owner `auth.json`, and one carrying `OPENAI_API_KEY`.
- The Codex `auth.json` never appears in logs, events or API responses, and the file browser serves no key (the workspace holds only the empty mount target). The key file is gone after stop, terminate and archive.
- A kit secret (`GH_TOKEN`) reaches a Codex agent's shell command and a stdio MCP server that references it. A `${VAR}` the adapter can't pass by name fails the start, with no value written to `config.toml`.

### 18.4 Real verification (paid; the CTO approves each run)

- With Or's factory secret `OPENAI_API_KEY`, on `gpt-6-luna` at effort `low`, short runs only. Or sets a hard usage limit on the OpenAI project.
- **PR 4 run:** create a Codex agent in a real factory (test Postgres on port 5445, never :5432; never ports 3000/3001; a throwaway `FACTORY_HOME`). Then: a message in and out, a shell command, a file edit (diff row), the factory MCP `send_message` reaching its manager, a restart and resume, and an interrupt. Screenshot the Session view.
- **PR 5 run:** a Claude Code agent spawns a Codex profile, and a Codex agent spawns a Claude Code profile. Plus one refused case: a profile with no credential for the other harness.
- **Not paid-tested:** ChatGPT sign-in (no subscription).

## 19. Docs and ADR updates

The CPO updates the product bundle after Or approves this spec. The repo-side docs change in the PR that ships each piece:
- **ADR notes:**
  - **0007** (Claude only → harness adapters; Codex via app-server).
  - **0010** (credentials per harness; the Codex home; no default credential).
  - **0011** (auto mode is Claude's; Codex runs full access in its container with forbidden rules).
  - **0016** (crons are a Claude capability; `schedule_message` for all).
  - **0018** (one base image, every adapter binary pinned).
  - **0027** (sign-in per harness; ChatGPT device login untested).
  - **0034** (the run-settings chain is gone).
  - **0036** (spawn lists may cross harnesses).
  - **0037** (spawn permission grants the profile's credential and its permissions); **0006** and **0039** (a spawned agent gets exactly its profile's permissions: no deny union with its spawner, no bypass refusal); `architecture/permissions.md` likewise.
- `README.md`, `AGENTS.md`, `PRODUCT.md`: "native to the harness" wording; how to install Codex on the host.
- `DESIGN.md`: the eight amendments of §17.8, each in the PR that ships its screen.

## 20. Approaches and the stacked PR split

### 20.1 Approaches considered

- **A. A Claude-only seam first, then Codex on it (chosen).** The adapter registry, capabilities and the neutral event model land with Claude as the only adapter, and Claude's parity is proven against goldens before a second harness exists. Then Codex plugs in. The cost is that the biggest PR lands before any Codex value is visible, but every later PR builds on final code.
- **B. Codex first, mapped into Claude-shaped events, neutralised later.** Codex works sooner, but this is Paperclip's lossy pass-through: diffs and operations squeezed into Claude's shapes, and code deleted a PR later. Rejected.
- **C. One generic protocol layer (ACP) under every harness.** Ruled out by decision 6. Paperclip's ACP layer kept only title, id, status, text and input, losing tool kinds and diffs. Rejected.

### 20.2 PRs

Each PR branches off the previous one (the first off `files/2-web`), leaves the factory working, deletes the old path in the same PR (no two paths alive), updates the docs it touches, and states its reset step. Nothing merges until Or says so.

| PR | Scope | Done when |
|---|---|---|
| **1. Drop factory defaults** | §7: delete the defaults fields, group, chain and restarts; credential required at create (preselect one); model/effort unset = harness default; runtime docker unless chosen; image → `FACTORY_DEFAULT_IMAGE`; the warm window stays; messages and tool descriptions rewritten | Settings has no defaults group; an agent created with no model runs with no `--model` flag; a create with two credentials and none picked is refused with the list; clearing a credential that agents use is refused. Reset: drop DB |
| **2. Harness seam (Claude only)** | §6, §8.1–8.2 data, §9.1–9.2 through the adapter, **§9.3: the spawn-time permission inheritance removed** (with README, the profiles-and-kits spec table, the CPO note), §16 `harness` key (only `claude` exists), §12.7 Docker plumbing, renames (`harnessVersion`, `proc` journal, labels), the instruction builder with capability gates (§15), `HarnessRegistry` and per-harness test fakes; **the Claude parity goldens recorded** (§18.2) | The full suite passes with the Claude adapter behind the registry; an `if (harness ===)` grep outside adapters finds nothing; a capability turned off in a test fake hides the crons popover and the cron instructions; an auto lead spawns a bypass profile and the child has only its profile's rules. Reset: drop DB, add `harness: claude` to existing profile/agent yaml (or recreate) |
| **3. Neutral event model** | §10, §11, §10.5 columns; the Claude adapter maps to ops, hunks and clean results; the web renders by op; the browser parsers deleted; the `IGNORED` list + `notice`; `retrying`; `input_accepted` moved into the Claude adapter; `tool-meta.ts` and the Claude-shaped schema deleted | The Claude parity goldens pass; an unknown Claude stream line renders as a notice; mid-turn delivery tests pass unchanged through `input_accepted`. Reset: drop DB |
| **4. Codex adapter (API key)** | §13 (driver, workspace, MCP translation, `codex.toml`, image, models), §8 Codex api_key (delivery, verify, rate and spend errors), §12.1–12.6 Codex paths, fake Codex + committed fixtures, Create harness choice and Codex Configure form, the Codex instructions | The §18.4 PR 4 run passes with screenshots; fake-Codex tests cover every §10.2 Codex row; the denial-signal open item (§21.6) is resolved one way or the other in the PR. Reset: rebuild the base image |
| **5. Cross-harness spawn** | §9.4 (profile `credential`, the at-spawn rule, the in-use rule across profiles), spawn listings with the harness, `may_spawn` picker and consent notes | The §18.4 PR 5 run passes; the credential refusal is tested at spawn. Reset: none |
| **6. ChatGPT sign-in (untested)** | §14, flagged "untested" in title and description | Fake-driver tests: the flow, the 5-minute timeout, every read-back refusal, the per-account store, the bind mount, restart-once on refresh failure then "Sign in again". Reset: none |

### 20.3 Rollout note (one breaking deploy)

All of T-8 lands with profiles and kits, which already reset the factory. The deploy step is the kits stack's: drop the database and delete `FACTORY_HOME/agents` and `profiles`. Then:
- rebuild or pull the base image (both binaries);
- install `codex` on the host (`FACTORY_CODEX_BIN`, default `codex`);
- re-add credentials, now per harness;
- recreate agents and profiles: every one needs `harness:` and every persistent agent a `credential:`. No yaml is converted.

## 21. For Or: decisions rated 3 or lower, deviations and open items

1. **Spawning gives a child exactly its profile's permissions.** **Or decided 2026-11-30** (replacing decision 5 and the proxy's baseline rule): no deny union, no within check, no baseline rule; `may_spawn` is the only gate (§9.3). One consequence for Or to know: a manage_org agent may add an existing `bypass` or Codex profile to `may_spawn` (its own included). **Or decided 2026-11-30: leave it.** A manage_org agent can already create any agent it sees fit, so editing `may_spawn` gives it nothing new.
2. **Local Codex is allowed. Or decided 2026-11-30, reversing "Docker-only for now":** "on the user's own risk… make sure the user understands it". It runs on the host with full access, approval never and no classifier, guarded only by its forbidden commands. Only humans choose it, with an explicit acknowledgement (§13.1, §17.1). Ordered sandbox modes on supporting hosts are a follow-up.
3. **A visible "Retrying" line for both harnesses.** **Or decided 2026-11-30: yes.** Claude Code sessions gain a quiet line; the parity goldens allow exactly that difference (§18.2).
4. **A human may change an agent's credential after create,** to another credential of the same harness. **Or decided 2026-11-30: yes, applied with a restart** like other restart-requiring config (§7).
5. **No harness mark in the sidebar.** **Or decided 2026-11-30: ok.**
6. **Codex doesn't report forbidden-rule denials (spike F11; touches decision 6's "never dropped").** The rule is enforced, but no app-server item or notification reports it: only the model sees the rejection. PR 4 tries, in order:
   - (a) a stable, documented signal: opting into `rawResponseItem/completed`, or an item status. If found, it's mapped once to `permission_denied`.
   - (b) If none exists, the adapter declares `permissionDenials: false`. Managers aren't notified of Codex denials as they are for Claude (ADR 0011). The agent sees the failure, and its instructions say to ask its manager. This is an accepted limitation, recorded in ADR 0011's note. Free-text parsing is not used.

   **Or decided 2026-11-30: the proxy's default** — (a) if PR 4 finds a stable signal, else (b) with the instruction line; never parse text.
7. **Deviation: Device login through the app-server call, not Paperclip's PTY scraping.** **Or decided 2026-11-30: the direct call is better.** The rest of Paperclip's credential model is kept.
8. **Deviation: the cheapest model.** gpt-5-nano is cheapest on OpenAI's page but not in Codex's catalog (fallback metadata warning). The runs use `gpt-6-luna`, the cheapest catalog model (F19). **Or decided 2026-11-30: keep gpt-6-luna.**
9. **A harness with no credential in Create (designer B1).** **Or decided 2026-11-30: the designer's version.** Create shows every installed harness, selecting one with no credential opens the inline Add credential step, and Create is disabled until it exists (§17.1). This overrides decision 1's "isn't offered". The proxy had kept decision 1 (4/5).
10. **A manage_org agent may switch an agent's credential.** **Or decided 2026-11-30:** yes, to another credential of the same harness, applied with the same restart as a human's change. That's today's behaviour (`credential` is in `AGENT_EDITABLE.agentYaml`), so PR 1 adds no refusal.
11. **Codex on the host.** Settled by the local-Codex decision: local Codex agents need `codex` on the host, so the availability probe, `model/list` and the device login use the host binary (`FACTORY_CODEX_BIN`). README says Codex needs `codex` on the host. The proxy's container alternative is dropped.

## 22. Decision log (owner-proxy, 2026-11-30; certainty 1–5)

| # | Question | Alternatives | Answer | C |
|---|---|---|---|---|
| Q1 | Is Docker Codex within an auto Claude spawner? | (a) both baselines are standard, so cross-spawn is allowed; (b) Codex counts as bypass | proxy: (a) (3). **Or decided 2026-11-30: drop spawn-time permission checks entirely; a child gets exactly its profile's permissions; may_spawn is the only gate** | 5 |
| Q1b | Should adding a looser profile to `may_spawn` be human-only? | human-only; leave it | **Or decided 2026-11-30: leave it** (a manage_org agent can already create any agent it sees fit) | 5 |
| Q2 | Local Codex? | (a) Docker-only now; (b) local | proxy (a). Or first agreed, then **reversed 2026-11-30: (b), local at the user's own risk with an explicit acknowledgement; full access (no sandbox modes in T-8)** | 5 |
| Q3 | Subscription login mechanism | app-server device-code call; PTY scraping | the app-server call; the rest of Paperclip's model kept. **Or decided 2026-11-30: direct call** | 5 |
| Q4 | Codex cost | tokens only; a price table | tokens only; mixed rollups never show a complete-looking dollar total | 4 |
| Q5 | Image and warm window after dropping defaults | drop both; keep both as server or operating settings | image = `FACTORY_DEFAULT_IMAGE`; the warm window stays with a per-agent override | 4 |
| Q6 | Noise versus "never dropped" | show everything; explicit ignore list + notice | ignore list with reasons + notice for the rest; Claude's drops on the same list | 4 |
| Q6b | Retries | a neutral `retrying` for both; ignore on both | `retrying` for both. **Or decided 2026-11-30** | 5 |
| Q7 | Codex's own extras | defaults; turn off | plugins, apps, memories and goals off; built-in subagents and web search on | 4 |
| Q8 | `request_user_input` | auto-answer; route to the manager | auto-answer with the send_message hint | 4 |
| Q9 | Credential on profiles | — | optional; humans + manage_org; same harness; copied at spawn; one in-use rule | 4 |
| Q9b | Can a human change an agent's credential? | changeable; immutable | changeable, same harness, applied with a restart. **Or decided 2026-11-30** | 5 |
| Q10 | Where the harness shows | + sidebar; not sidebar | header, Configure, Profiles, Create, pickers; not the sidebar. **Or decided 2026-11-30** | 5 |
| Q11 | Approach and PR split | A / B / C | A, six PRs, 2 and 3 separate; spike before the event model (done) | 4 |
| — | Codex API key delivery | env; `auth.json` | `auth.json` written fresh every start, readable only by that agent (tech-lead refinement: kept in `state/`, bind-mounted, §8.1) | 4 |
| D1 | A harness with no credential in Create (designer B1) | show it selectable with inline Add credential; hide it | proxy: hide it (4). **Or decided 2026-11-30: show it; selecting opens inline Add credential; Create disabled until it exists** | 5 |
| D2 | "Claude" vs "Claude Code" in refusals | brief's "Claude profile"; "Claude Code" | "Claude Code" everywhere; human and agent strings rendered from one check's reason | 4 |
| — | Invisible forbidden denials | stable signal; capability off; parse text | stable signal if one exists, else `permissionDenials: false`; never parse text. **Or decided 2026-11-30** | 5 |
| P1 | Plan review: PR 3 maps Claude Code's Monitor, BashOutput, KillShell, Task → `other`, NotebookEdit → `edit` without hunks (parity) | — | agree | 4 |
| P2 | PR 3: "(Claude Code only)" on dollar totals with a null-cost turn, text in one constant | — | agree | 4 |
| P3 | PR 4: empty `$HOME/.agents/skills` each start | — | agree | 4 |
| P4 | PR 4: no Codex delivery link without a stable per-call id; never by text or timing | — | agree; record the finding in the PR body | 4 |
| P5 | PR 5: may_spawn may allow a profile the spawn check would refuse, with the note on the option | — | agree | 4 |
| P6 | PR 5 consent-note wording | — | the designer's (2026-11-30) | 3 |
| P7 | PR 6: Inbox "Codex credential <name> needs you to sign in again."; restart-once resets after a successful turn | — | agree | 3 / 4 |
| P8 | PR 1: may agent actors change an existing agent's credential? | refuse all agents; allow manage_org | proxy: allow manage_org. **Or decided 2026-11-30: allow manage_org** (today's behaviour) | 5 |
| P9 | PR 4: host `codex` binary vs a short-lived container for model list and login | host binary; container | host binary: local Codex needs it anyway (follows from Or's local-Codex decision) | 4 |
| P10 | PR 4: generated protocol files marked `linguist-generated`; the mapper parses read fields with zod | — | agree (proxy's conditions) | 4 |

Tech-lead calls (no proxy question): the `codex.toml` shape (§9.1); API-key verification via `/v1/models` (§8.2); `CODEX_HOME` inside the workspace (§13.2); skills in `.agents/skills` (§13.2); `input_accepted` as the neutral delivery signal (§12.1); `plan` as an op plus `plan_updated` (§10.3); the parity goldens (§18.2); the model list from `model/list` (§13.6). From the builder check:
- env parity for Codex: `shell_environment_policy` inherits all, and MCP variables pass by name via `env_vars`, never as values on disk (§13.2, §13.4). The keys are verified in 0.172.0's config schema; the default KEY/SECRET/TOKEN exclusion is from the docs, and PR 4 tests it.
- the Codex key file is kept outside the workspace and bind-mounted (§8.1).

## 23. Follow-ups (separate issues)

- Codex's ordered sandbox modes (read-only < workspace-write < full access) for local agents on hosts where bubblewrap works (or with the AppArmor profile).
- Codex background terminals as Waiting tasks, if Codex gains a wake on finish.
- OpenCode (Codex subscriptions or API keys only; Claude Pro/Max is prohibited through OpenCode).
- An image per harness, if the base image grows too large.
- An upstream Codex issue asking for execpolicy denials to be reported over app-server, if §21.6 lands as (b).
