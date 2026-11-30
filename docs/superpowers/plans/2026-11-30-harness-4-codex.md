# Harness PR 4: Codex adapter (API key) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Codex runs as a second, working harness. A human creates a Codex agent (harness first) with an OpenAI API-key credential, and it works end to end in Docker: messages, shell, file edits, the factory MCP, resume after a restart, interrupt, and Session view rendering through the neutral event model.

**Architecture:** The Codex adapter plugs into the `HarnessRegistry` that PR 2 built, and emits the neutral events PR 3 defined. Code lives in three places:
- `packages/harness/src/codex/`: a JSON-RPC client over the existing line `Transport`, plus a pure mapper from app-server notifications to neutral events, routed by `threadId`.
- `packages/shared/src/harnesses/codex.ts`: capabilities, the `codex.toml` schema, `loosens`, efforts and the ignore list.
- `apps/server/src/harnesses/codex/`: the Codex home (`config.toml`, `AGENTS.md`, `rules/factory.rules`, skills), MCP translation, API-key delivery (a bind-mounted state file) and verification, and the model list.

A fake app-server replays the spike's recorded traffic. The base image gains a pinned, checksummed `codex`. The web gets the harness-first Create form and the Codex permissions form.

**Tech Stack:** TypeScript, Zod, Fastify, Drizzle/Postgres, Vitest (server tests on real Postgres), React 19 + Testing Library, Docker (dockerode), Codex CLI 0.172.0 (`codex app-server`, JSONL JSON-RPC without the `jsonrpc` field).

**Spec:** `docs/superpowers/specs/2026-11-30-harness-pluggable-design.md`: §4 (facts F1–F21), §6, §8 (Codex `api_key`), §9.1–9.2 (Codex), §10.2–10.4 (Codex columns), §12.1–12.7, §13, §15 (Codex lines), §17.0–17.3, §17.5 and §17.8 (amendments 1–3), §18.1, §18.3, §18.4 (PR 4 run), §20.2 row 4 and §21.6. Research: `.worktrees/harness-fixtures/research/codex.md`. This PR stacks on PR 3 (`2026-11-30-harness-3-events.md`).

## Global Constraints

- **Pre-release:** no compatibility code, no migrations beyond the generated one (ADR 0028). No `if (harness === "codex")` outside `packages/*/harnesses/codex*`, `packages/harness/src/codex/` and `apps/server/src/harnesses/codex/` (spec §6.3). Gate on `capabilities`.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "…"`, no Co-Authored-By trailer, one commit per task.
- **Codex pins:**
  - version `0.172.0`;
  - tarballs `https://github.com/openai/codex/releases/download/rust-v0.172.0/codex-{x86_64,aarch64}-unknown-linux-musl.tar.gz`;
  - sha256 `a2342a8f7f68f088be30620ccfe9cb84162c93a6b56177855961cda3ed6be392` (x86_64) and `0b99526c185a4425fe96a2214fb7b6a6a7f7c1471883b7afbebe97e15e83e79e` (aarch64);
  - image label `io.open-factory.codex.version`.
- **Thread settings, always:** `approvalPolicy: "never"`, `sandbox: "danger-full-access"`. `model` is sent only when set, and `effort` only on `turn/start` when set.
- **Codex home:** `CODEX_HOME = <workspace>/.codex-home` (mode 0700), never under `/tmp`.
- **Key file:**
  - written to `state/agents/<ref>/codex-auth.json`, mode 0600, as `{"auth_mode":"apikey","OPENAI_API_KEY":"<key>"}`;
  - bind-mounted onto `<CODEX_HOME>/auth.json`;
  - every write is in place (truncate + write the same inode), never rename;
  - emptied at stop, removed at terminate and archive.
- **`config.toml` (generated whole):**
  - `approval_policy = "never"`, `sandbox_mode = "danger-full-access"`, `cli_auth_credentials_store = "file"`;
  - `history.persistence = "none"`;
  - `shell_environment_policy.inherit = "all"`, `shell_environment_policy.ignore_default_excludes = true`;
  - `web_search` from `codex.toml` (default `"live"`);
  - `[features]` with `plugins`, `remote_plugin`, `apps`, `goals`, `image_generation`, `browser_use`, `computer_use` and `memories` all `false`;
  - `[mcp_servers.*]`.
- **Capabilities (Codex):** `backgroundTasks: false, monitors: false, subagents: true, crons: false, compaction: true, slashCommands: false, interrupt: true, rateLimitSignals: true, permissionDenials: false` (Task 14 may flip it to true), `midTurnInput: "steer", selfStartedTurns: false`. `runtimes: ["docker", "local"]`.
- **Never write a secret value into `config.toml`, logs, events or API responses.** Fixtures are grepped for `sk-` before commit.
- **Exact copy:**
  - request_user_input answer: `No one can answer here. Use send_message to ask your manager, or decide yourself.`
  - Notices:
    - `Codex sent an event this view doesn't show · <type>`
    - `Codex asked a question. It was answered automatically: no one can answer here.`
    - `Codex asked for approval and it was declined.`
  - Refusals:
    - `Codex agents don't use settings.json. Their permissions are in codex.toml.`
    - `MCP server <name> in <layer> uses a header Codex can't express.`
    - `Remove .codex/config.toml from the workspace. Codex settings come from Configure.`
    - `<model> doesn't support effort <effort>.`
    - `Codex has no slash commands; send a message instead.`
  - Credential errors:
    - `OpenAI spend limit reached for this key. Raise it on platform.openai.com, then restart @<handle>.`
    - `OpenAI rejected this key.`
  - Instructions line: `Some commands are blocked by policy; if you need one, ask your manager.`
  - Permissions note: `Codex runs without approval prompts. Its limits are its container and the rules below.`; help `Blocks any command that starts with an entry. A guard against mistakes, not a security boundary.`; empty `No forbidden commands.`
  - Create and Configure:
    - Local Codex risk block, checkbox labels, submit errors, badge `Local · full access`, local Permissions note and consent sentence: verbatim from spec §17.1a.
    - Local turned off: today's pattern (Local `aria-disabled`, focusable, described: `Disabled on this factory: set FACTORY_ALLOW_LOCAL_RUNTIME on the server`), on Create and Configure.
    - Org-tool refusal: `Only a human can run Codex locally.`; server refusal without acknowledgement: `Running Codex locally needs your explicit acknowledgement.`
    - Fixed-rows note: `Fixed at creation.`
    - Reset announcement: `Credential, model and effort were reset.`
    - Model placeholder: `Codex default (gpt-6.2-sol)`, falling back to `Codex default`.
  - Composer: `Raw input to Codex · / for compact`, `Goes to Codex as typed.`, `No commands for Codex. Send a message instead.`
- **Host limits:** one heavy job at a time (full suite, build, browser, image build). Test Postgres on port **5445**, never :5432. Never ports 3000/3001, never the real `FACTORY_HOME`.
- **Paid calls only in Task 15, and only after of-cto's OK.** Model `gpt-6-luna`, effort `low`, key from the factory secret `OPENAI_API_KEY`, never printed.
- **Tests:** AGENTS.md standards. Mock only boundaries (the fake Codex process, Docker, `fetch` to api.openai.com, the clock). `pnpm vitest run <path>` per task; `pnpm test:fast` before the last commit of each task touching several packages.

## Review Focus

1. **A child thread's `turn/completed` arrives while the parent turn is still open** (F10; the spike's own script got this wrong). Expected: no `turn_end`, and the parent turn stays open until its own `turn/completed`. Test in Task 3.
2. **Interrupt while a `commandExecution` is in progress** (F8: Codex never completes the item). Expected: one `tool_result {isError: true, detail: {interrupted: true}}` for that callId before `turn_end {terminalReason: "aborted"}`, and the shell row stops spinning. Test in Task 3.
3. **A message arrives while compaction is running** (`turn/steer` fails with `activeTurnNotSteerable`). Expected: the input is held, not dropped, and starts a new turn when the active one ends. `input_accepted` fires only then. Test in Task 4.
4. **Rotating the API key while the agent's container exists.** Expected: the next start rewrites the same inode, so the running container's bind mount sees the new key with no container recreate, and the old key is nowhere on disk afterwards. Test in Task 8.
5. **A kit MCP entry with `env: {FOO: "${BAR}"}` or `args: ["--token", "${T}"]`.** Expected: the start fails with the "can't express" message naming the server and layer, `config.toml` is not written with any value, and Configure shows the issue on Codex agents only. Tests in Tasks 6 and 7.

## File map

| Area | Files |
|---|---|
| Harness | Create `packages/harness/src/codex/{rpc.ts,mapper.ts,process.ts,driver.ts,hunks.ts,unwrap.ts}` (+ tests), `packages/harness/src/codex/protocol/` (generated, committed), `packages/harness/scripts/codex-protocol.mjs`, `packages/harness/testing/{fake-codex.mjs,codex.ts}`, `packages/harness/testing/codex-scenarios/*.json`, `packages/harness/fixtures/codex/*.jsonl` |
| Shared | Create `packages/shared/src/harnesses/codex.ts` (+ test). Modify `harnesses/index.ts` (register), `env-names.ts` (tier 2) |
| Server | Create `apps/server/src/harnesses/codex/{adapter.ts,config-toml.ts,mcp.ts,rules.ts,workspace.ts,credential.ts,verify.ts,models.ts}` (+ tests). Modify `harnesses/registry.ts`, `app.ts`, `runtime/docker/exec-transport.ts` (comm name from adapter), `agents/config-write` validator hook (codex.toml, harness files), `mcp/tools/send-command.ts`, `workspace/instructions.ts` (Codex lines) |
| Image | `images/base/Dockerfile` (step 12), `images/base/codex-version`, `images/base/codex.sha256`, `.github/workflows/base-image.yml`, `.github/workflows/base-image-build.yml`, `images/base/check-binaries.sh` |
| Web | `features/agents/{create-agent-form.tsx,use-create-agent-state.ts,harness-field.tsx}`, `features/config/{run-settings-section.tsx,permissions-section.tsx,codex-permissions-form.tsx,raw-file-tab.tsx}`, `features/settings/forms/add-credential-form.tsx`, `features/session/{composer.tsx,commands.ts}` |
| Docs | `README.md` (installing Codex), `DESIGN.md` (amendments 1–3), PR description note for the CPO |

**Consumed from PRs 2–3 (by their plans' names):**
- `HarnessAdapter`, `HarnessRegistry.get(id)`, `Capabilities`, `PermissionPolicy<C> { read; loosens }`, `PrepareInput`/`Prepared`, `CredentialDelivery { env?: Record<string,string>; files?: {hostPath: string; mountTarget: string}[] }`, `VerifyResult`;
- the neutral `HarnessEvent` union and `LiveEvent` (`packages/shared/src/events.ts`, `packages/harness/src/live.ts`);
- `instructions.ts`'s `buildInstructions(input, adapter)`;
- `deps.harnesses` in server tests;
- the `harness` key in yaml.

If a name differs in the merged PR 2/3 code, use the merged name. The behaviour stays as specified here.

---

### Task 1: Pin Codex, vendor the generated protocol types

**Files:**
- Create: `images/base/codex-version` (`0.172.0`), `packages/harness/scripts/codex-protocol.mjs`, `packages/harness/src/codex/protocol/**` (output of `codex app-server generate-ts`, committed)
- Modify: `packages/harness/package.json` (script `codex:protocol`), `.github/workflows/ci.yml` (drift check job), `.gitattributes` (`packages/harness/src/codex/protocol/** linguist-generated=true`, so the review diff collapses: proxy review)

**Interfaces:**
- Produces: types imported as `import type { ServerNotification, ClientRequest, ThreadItem, … } from "./protocol/index.ts"`, and `v2` types from `./protocol/v2/index.ts`.

- [ ] **Step 1:** Write `codex-protocol.mjs`. It reads `images/base/codex-version`, checks that `$FACTORY_CODEX_BIN --version` (default `codex`) prints `codex-cli <version>` and exits 1 naming both versions otherwise, then runs `codex app-server generate-ts --out <tmp>` and replaces `src/codex/protocol/` with the output. With `--check`, it diffs instead and exits 1 on any difference.
- [ ] **Step 2:** Run `pnpm --filter @open-factory/harness codex:protocol`. Expected: about 98 root and 703 `v2/` files written, and `pnpm --filter @open-factory/harness typecheck` passes. Exclude `src/codex/protocol/` from Biome lint.
- [ ] **Step 3:** Add a CI job that installs `@openai/codex@$(cat images/base/codex-version)` and runs `codex:protocol --check`.
- [ ] **Step 4:** Run `node packages/harness/scripts/codex-protocol.mjs --check` locally. Expected: exit 0. Change one generated file and run it again. Expected: exit 1. Revert.
- [ ] **Step 5: Commit** `chore(harness): pin Codex 0.172.0 and vendor its app-server protocol types`.

### Task 2: Fixtures and the fake Codex app-server

**Files:**
- Create: `packages/harness/fixtures/codex/{main,resume,nocode}.jsonl` (from `.worktrees/harness-fixtures/`), `packages/harness/fixtures/codex/README.md`, `packages/harness/fixtures/codex/synthetic/*.jsonl`, `packages/harness/testing/fake-codex.mjs`, `packages/harness/testing/codex.ts`, `packages/harness/testing/codex-scenarios/{reply,shell,edit,subagent,interrupt,compact,user-input,spend-limit,auth-failure,unknown-notification}.json`, `packages/harness/testing/fake-codex.test.ts`
- Modify: `packages/harness/testing/index.ts` (export `createFakeCodex`)

**Interfaces:**
- Produces:
  - `createFakeCodex(opts: { scenario: string | FakeCodexScenario; dir?: string; env?: Record<string,string> }): FakeCodex`, with `{ bin; dir; codexHomeOf(): string; log(): FakeCodexLogEntry[]; knownThread(id: string): void }`.
  - `FakeCodexScenario = { onTurn: FakeCodexStep[]; onSteer?: FakeCodexStep[]; onInterrupt?: FakeCodexStep[]; onCompact?: FakeCodexStep[]; models?: unknown[] }`.
  - `FakeCodexStep = { emit: { fixture: string; lines: [number, number] } } | { sleep: number } | { serverRequest: { method: string; params: unknown } } | { hang: true }`.
  - Log entries: `{ kind: "start"; argv; env }`, `{ kind: "rpc"; method; params }`, `{ kind: "exit"; code }`.

Fixture format: keep the spike's `{dir, t, line}` records. The fake replays only `dir: "<<"` lines and rewrites `threadId`/`turnId` to the ids it issued, so scenarios reuse slices.

- [ ] **Step 1:** Copy the three spike files, and write the README listing each slice (line ranges for: hello, shell, edit add+update, forbidden turn, subagent turn, steer + interrupt, resume) and how they were recorded. Write the synthetic fixtures by hand from the vendored schema for what the spike lacked: `contextCompaction` + `thread/compacted`; a `requestUserInput` server request; `error {willRetry:true}` ×2 then `willRetry:false` with `codexErrorInfo: "apiKeySpendLimitExceeded"`; `unauthorized`; `rateLimitExceeded`; an unknown `thread/goal/updated`; `mcpServer/startupStatus/updated` for `factory`.
- [ ] **Step 2: Write the failing tests** in `fake-codex.test.ts`:
  - the `initialize` result carries `codexHome`, and requests before it get `Not initialized`;
  - `thread/start` then `turn/start` replays the scenario slice with the issued thread and turn ids;
  - `thread/resume` of an unknown id gets error `-32600` with "no rollout found"; after `knownThread(id)` it succeeds;
  - `turn/interrupt` emits `turn/completed {status:"interrupted"}`;
  - `turn/steer` with a stale `expectedTurnId` errors, and with the active id returns `{turnId}`;
  - **scrub check:** no fixture file under `fixtures/codex/` matches `/sk-[A-Za-z0-9_-]{8,}/` or contains `"userId"`, `"account_id"` or `"email"`.
- [ ] **Step 3:** Implement `fake-codex.mjs` (Node, stdin/stdout JSONL, `process.title = "codex"`, `--version` prints `codex-cli 0.172.0`) and `codex.ts`, modelled on `fake-claude.mjs`/`createFakeClaude`.
- [ ] **Step 4:** Run `pnpm vitest run packages/harness/testing/fake-codex.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `test(harness): Codex fixtures from the spike and a fake app-server`.

### Task 3: The Codex mapper (pure)

**Files:**
- Create: `packages/harness/src/codex/mapper.ts`, `wire.ts` (zod schemas for the fields the mapper reads), `hunks.ts`, `unwrap.ts`, `mapper.test.ts`, `hunks.test.ts`, `unwrap.test.ts`

**Interfaces:**
- Consumes: `HarnessEvent`, `LiveEvent` (PR 3); `CODEX_IGNORED` (Task 5: **do Task 5 before this task**; the order is 1, 2, 5, 3, 4, then 6 onward).
- Produces:
  - `createCodexMapper(opts: { onUnmapped?: (type: string) => void }): CodexMapper` with `map(msg: ServerNotification, line: number): { events: HarnessEvent[]; live: LiveEvent[] }` and `closeTurn(reason: "interrupted" | "failed" | "completed"): HarnessEvent[]`;
  - mapper state: `ownThreadId`, `activeTurnId`, `childThreads: Map<threadId, parentCallId>`, `openItems: Map<itemId, op>`, `usageAtTurnStart`;
  - `hunksFromAdd(content: string): Hunk[]` and `hunksFromUpdate(diff: string): Hunk[]` in `hunks.ts`;
  - `unwrapShell(command: string): string` in `unwrap.ts` (exactly `/<path>/(ba|z)?sh -lc '<x>'` with no unescaped `'` inside → `x`; else the input).

- [ ] **Step 1: Write the failing tests** (fixture-driven, mapping whole slices, with a snapshot plus targeted assertions):
  - `hunksFromAdd("alpha\n")` → `[{oldStart:0, oldLines:0, newStart:1, newLines:1, lines:["+alpha"]}]`. `hunksFromUpdate("@@ -1 +1 @@\n-alpha\n+beta\n")` → `[{oldStart:1, oldLines:1, newStart:1, newLines:1, lines:["-alpha","+beta"]}]`. Two hunks parse to two, and garbage → `[]` with no throw.
  - `unwrapShell("/usr/bin/zsh -lc 'echo spike-ok && ls -a'")` → `"echo spike-ok && ls -a"`. A command with an inner `'` is returned as is.
  - shell slice: `tool_call {op:"shell", args:{command:"echo spike-ok && ls -a"}, name:"commandExecution"}`, then `tool_result {text:"spike-ok\n.\n..\n", detail:{exitCode:0}}`.
  - `commandActions` all `read` → `op:"read"` with `args.path`. All `search`/`listFiles` → `op:"search"`. Mixed → `shell`.
  - edit slice: two `edit` calls whose results hold `files[0].change` `"create"` then `"update"`, with the hunks above.
  - subagent slice:
    - `subAgentActivity started` → `tool_call {op:"subagent", callId:<item id>}`;
    - the child's `agentMessage` → `assistant_text {parentCallId}`;
    - **the child's `turn/completed` yields no `turn_end`**;
    - `subAgentActivity completed` → `tool_result` with the child's final text;
    - `collabAgentToolCall {tool:"wait"}` → `waiting {reason:"subagents"}`.
  - steer + interrupt slice: an open `commandExecution` and then `turn/completed {status:"interrupted"}` → `tool_result {isError:true, detail:{interrupted:true}}`, then `turn_end {terminalReason:"aborted"}`.
  - usage: `turn/completed` emits `usage` with the delta of `total` between `turn/started` and completion, `costUsd: null`, `cachedInputTokens` and `reasoningTokens` set, and `durationMs` from the turn.
  - `error {willRetry:true}` → `retrying {attempt}`, counting up per turn and resetting at turn start. `willRetry:false` with `apiKeySpendLimitExceeded` → `error {code:"apiKeySpendLimitExceeded", fix:"credentials"}`.
  - `thread/goal/updated` → `notice {harness:"codex", nativeType:"thread/goal/updated", text:"Codex sent an event this view doesn't show · thread/goal/updated"}`. Every type in `CODEX_IGNORED` maps to nothing. `test.each` over the ignore list.
  - `configWarning`/`warning` → `notice` with the warning's message.
  - **Shapes are parsed at the boundary** (proxy review; the generated TS types don't validate at runtime): every notification and item field the mapper reads goes through a small zod schema in `codex/wire.ts`. A known method or item type whose fields don't match → a `notice` ("Codex sent an event this view doesn't show · <type>" plus the parse issue) and no crash, and never a half-filled row. Test: a `fileChange` item missing `changes`, and a `commandExecution` with a numeric `command`, each yield one notice and nothing else.
  - `contextCompaction` item + `thread/compacted` → one `compacted {trigger:"auto"}` (`"manual"` when the driver flagged a pending compact).
  - `model/rerouted` → `model_fallback`. `account/rateLimits/updated` → `rate_limit_status {utilization: max(primary,secondary).usedPercent/100, resetsAt}`.
  - live: `item/agentMessage/delta` → `text_delta {itemKey:<item id>}`. A tool `item/started` → `tool_start {callId, op}` with `target` set from the path or command.
- [ ] **Step 2:** Run `pnpm vitest run packages/harness/src/codex`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement. `map` routes by `params.threadId`: own thread → turns and items; a thread in `childThreads` → items with `parentCallId`, and turn notifications ignored. `closeTurn` emits results for every `openItems` entry before `turn_end`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(harness): map Codex app-server notifications to neutral events`.

### Task 4: The Codex process (JSON-RPC driver)

**Files:**
- Create: `packages/harness/src/codex/rpc.ts`, `process.ts`, `driver.ts`, `process.test.ts`
- Modify: `packages/harness/src/index.ts` (exports)

**Interfaces:**
- Consumes: `Transport`/`TransportFactory` (`src/transport/types.ts`), `createCodexMapper` (Task 3), `renderEnvelopes` (`src/envelope.ts`).
- Produces:
  - `createCodexDriver(d: { log: DriverLog; transports: { docker: TransportFactory; local?: TransportFactory } }): HarnessDriver`;
  - `CodexProcess implements HarnessProcess`, with `harnessVersion` from the `initialize` result's `userAgent` (`…/0.172.0 …`);
  - `RpcClient(transport)` with `request(method, params, timeoutMs): Promise<unknown>`, `notify(method, params)`, `onNotification(cb)`, `onServerRequest(cb: (method, params) => Promise<unknown>)`.

- [ ] **Step 1: Write the failing tests** with `fake-transport.ts`, scripted from the fixtures:
  - start without resume: `initialize` → `initialized` → `thread/start {cwd, approvalPolicy:"never", sandbox:"danger-full-access"}` with no `model` key when unset. **No `session_started` until the first `turn/started`**, then `session_started {sessionId:<threadId>, harness:"codex", harnessVersion:"0.172.0", mcpServers:[{name:"factory", status:"ready"}]}` (MCP statuses collected from `mcpServer/startupStatus/updated`).
  - start with `resumeSessionId` → `thread/resume {threadId}`, and `session_started` at the resume response. A `-32600` "no rollout found" → `error {source:"resume"}` that `adapter.isResumeUnrecoverable` accepts.
  - `send([msg])` with no active turn → `turn/start {input:[{type:"text", text:renderEnvelopes([msg]), text_elements:[]}], clientUserMessageId}`. With an active turn → `turn/steer {expectedTurnId}`. Each yields `input_accepted` when its `userMessage` item (matched by `clientId`) arrives.
  - steer rejected with `activeTurnNotSteerable` → the input is held, then sent as `turn/start` right after that turn's `turn/completed`. `input_accepted` comes after.
  - `control("interrupt")` → `turn/interrupt {threadId, turnId}`. `control("compact")` → `thread/compact/start {threadId}`.
  - server request `item/tool/requestUserInput` → answered with the exact text, plus a `notice` "Codex asked a question. It was answered automatically: no one can answer here.". `item/commandExecution/requestApproval` → `{decision:"decline"}` + notice. Unknown → JSON-RPC error `-32601` "not supported by this host" + notice.
  - `stop()` closes stdin, then SIGTERM after the grace (`stop(opts)` as the Claude process does), and emits `exited {expected:true}`. A spawn ENOENT → `error {source:"spawn", message:"Codex not found: set FACTORY_CODEX_BIN or put codex on PATH"}`.
  - `commands()` resolves `[{name:"compact", …}]` (factory command only).
- [ ] **Step 2:** Run `pnpm vitest run packages/harness/src/codex/process.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Spawn args: `app-server --disable plugins --disable remote_plugin --disable apps --disable goals --disable image_generation --disable browser_use --disable computer_use --disable memories` (belt-and-braces with `config.toml`). The line format is a JSON object per line, never with `"jsonrpc"`. A non-JSON stdout line goes to a warn log only.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(harness): Codex app-server driver`.

### Task 5: Shared Codex harness definition

**Files:**
- Create: `packages/shared/src/harnesses/codex.ts`, `codex.test.ts`
- Modify: `packages/shared/src/harnesses/index.ts`, `packages/shared/src/env-names.ts` (+ its test)

**Interfaces:**
- Produces:
  - `CODEX` (id `"codex"`, label `"Codex"`, capabilities as in Global Constraints, `runtimes: ["docker"]`, `credentialKinds: [{kind:"api_key", label:"API key", hint:"Recommended for large fleets"}]`; `chatgpt` is added by PR 6);
  - `codexTomlSchema` (strict: `web_search?: "live" | "disabled"`, `forbidden_commands?: string[][]`, each argv non-empty and each token non-empty);
  - `codexPermissions: PermissionPolicy<CodexPerms>` (`{ webSearch: "live" | "disabled"; forbidden: string[][] }`);
  - `CODEX_IGNORED: Record<string, string>` (method → one-line reason), listing exactly spec §13.3's ignore list;
  - `codexEfforts(model: ModelInfo | undefined): readonly string[]`.

- [ ] **Step 1: Write the failing tests:**
  - `codexTomlSchema` refuses `sandbox_mode`, `approval_policy`, `mcp_servers`, `hooks`, `model` and `features` with "Unknown field.", and refuses `forbidden_commands: [[]]`.
  - `codexPermissions.loosens(before, after)` → an issue when an entry is removed and when `web_search` goes `disabled` → `live`. No issue for adding an entry or turning search off.
  - env tier 2 refuses `CODEX_HOME`, `OPENAI_API_KEY`, `CODEX_API_KEY`, `CODEX_FOO` and `OPENAI_ORG` for agent actors, and allows them for humans.
- [ ] **Step 2:** Run `pnpm vitest run packages/shared/src/harnesses packages/shared/src/env-names.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement, and register `CODEX` in the shared harness list so `harness: codex` validates in yaml.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(shared): the Codex harness definition and its permission policy`.

### Task 6: MCP translation and `config.toml` / rules rendering (pure)

**Files:**
- Create: `apps/server/src/harnesses/codex/mcp.ts`, `config-toml.ts`, `rules.ts`, and tests for each

**Interfaces:**
- Produces:
  - `toCodexMcp(servers: EffectiveMcp, factory: { url: string }): { ok: true; tables: Record<string, CodexMcpServer> } | { ok: false; issues: { server: string; layer: string; message: string }[] }`;
  - `renderConfigToml(i: { webSearch: "live" | "disabled"; mcp: Record<string, CodexMcpServer> }): string`;
  - `renderRules(forbidden: string[][]): string`.

- [ ] **Step 1: Write the failing tests:**
  - stdio: `{command:"node", args:["s.js"], env:{GH_TOKEN:"${GH_TOKEN}", LEVEL:"debug"}}` → `{command:"node", args:["s.js"], env:{LEVEL:"debug"}, env_vars:["GH_TOKEN"]}`.
  - Refusals (`test.each`): `env:{FOO:"${BAR}"}`, `args:["--t","${T}"]` and `env:{A:"x${B}"}` → the issue `MCP server sentry in kit monitoring uses a header Codex can't express.` (the server and layer from the source).
  - http: `headers:{Authorization:"Bearer ${TOK}"}` → `bearer_token_env_var:"TOK"`. `headers:{"X-Key":"${K}"}` → `env_http_headers:{"X-Key":"K"}`. `headers:{"X-Key":"pre-${K}"}` → refused.
  - factory: `{url, bearer_token_env_var:"OPEN_FACTORY_AGENT_TOKEN"}`, always present.
  - `renderConfigToml` output parsed back with a TOML parser equals the Global Constraints object exactly (approval, sandbox, store, history, shell policy, features, web_search, mcp). A value-like secret never appears: render with env containing `sk-test-SECRET` and assert the string is absent.
  - `renderRules([["git","push","--force"],["rm","-rf","/"]])` → two `prefix_rule(pattern=["git", "push", "--force"], decision="forbidden")` lines with JSON-quoted tokens. A token with `"` and `\` is escaped. Check with `codex execpolicy check --rules <file> git push --force` → `"decision":"forbidden"` (free, local) in a test gated on `FACTORY_CODEX_BIN` being present.
- [ ] **Step 2:** Run `pnpm vitest run apps/server/src/harnesses/codex`. Expected: FAIL.
- [ ] **Step 3:** Implement. Add a TOML writer dependency only if the repo has none (`smol-toml`, already common). Pin it.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): render Codex config, rules and MCP tables`.

### Task 7: Codex workspace preparation

**Files:**
- Create: `apps/server/src/harnesses/codex/workspace.ts`, `workspace.test.ts`
- Modify: `apps/server/src/harnesses/codex/adapter.ts` (create; `prepareWorkspace`, `contextFile`)

**Interfaces:**
- Consumes: `PrepareInput`/`Prepared` (PR 2), `buildInstructions` (PR 2), `linkSkills` (`workspace/links.ts`), Task 6.
- Produces: `prepareCodexWorkspace(i: PrepareInput): Promise<Prepared>`, where `Prepared.env` has `CODEX_HOME` and `Prepared.files` the generated paths. `codexContextFile(workdir) = <workdir>/.codex-home/AGENTS.md`.

- [ ] **Step 1: Write the failing tests** (a temp workspace on disk):
  - after prepare:
    - `.codex-home/` has mode 0700 and holds `config.toml`, `AGENTS.md` (persona + instructions, including `Some commands are blocked by policy; if you need one, ask your manager.` and the request_user_input line, **not** `CronCreate`) and `rules/factory.rules`;
    - `workspace/AGENTS.md` (notes) is untouched;
    - skills are linked at `.agents/skills/<name>`.
  - a second prepare empties `.codex-home/skills/` except `.system`, and relinks `.agents/skills`.
  - `workspace/.codex/config.toml`, `hooks.json` or `rules/` present → `WorkspaceError` with `Remove .codex/config.toml from the workspace. Codex settings come from Configure.` (the file named).
  - a kit MCP issue from Task 6 → `WorkspaceError` with that message, and no `config.toml` written.
  - `forbidden_commands` from `codex.toml` appear in `rules/factory.rules`.
- [ ] **Step 2:** Run `pnpm vitest run apps/server/src/harnesses/codex/workspace.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement with `SafeFs` writes (as `Workspace.prepare` does today).
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): prepare a Codex agent's home on every start`.

### Task 8: API-key credential: delivery, verification, failures

**Files:**
- Create: `apps/server/src/harnesses/codex/credential.ts`, `verify.ts`, tests
- Modify: `apps/server/src/harnesses/codex/adapter.ts`, the agent stop, terminate and archive paths (call `adapter.releaseCredential?.(agent)` from wherever PR 2 runs `deliverCredential`), and the PR 2 credential kind CHECK (add `('codex','api_key')`)

**Interfaces:**
- Produces:
  - `deliverCodexKey(i: { stateDir: string; ref: string; codexHome: string; key: string }): CredentialDelivery`, which returns `files: [{hostPath: <state>/agents/<ref>/codex-auth.json, mountTarget: <codexHome>/auth.json}]` and no env;
  - `releaseCodexKey(stateDir, ref, how: "stop" | "remove")`;
  - `verifyCodexKey(key: string, fetchFn = fetch): Promise<VerifyResult>`.

- [ ] **Step 1: Write the failing tests:**
  - delivery writes exactly `{"auth_mode":"apikey","OPENAI_API_KEY":"<key>"}` with mode 0600. **A second delivery with a new key keeps the same inode** (`statSync().ino` unchanged), and the file holds only the new key.
  - `release("stop")` empties the file (size 0, same inode). `release("remove")` deletes it.
  - the bind mount is added to the agent's mounts, and `checkMounts` accepts exactly that one file under `state/` while still refusing `state/` as a directory.
  - `verifyCodexKey`: 200 → verified, 401/403 → rejected, 500 or a network error → `"couldn't verify, try again"`. Assert the request is `GET https://api.openai.com/v1/models` with `Authorization: Bearer <key>`, and that the key is never in the result.
  - runtime (server test with fake Codex scenarios):
    - `spend-limit` → the agent goes Errored with `OpenAI spend limit reached for this key. Raise it on platform.openai.com, then restart @dev.` and isn't retried;
    - `auth-failure` with an api_key → `OpenAI rejected this key.` and the credential is marked rejected;
    - `rateLimitExceeded` → `rate_limited` and the existing pause with the 30-minute fallback.
  - creating a Codex `api_key` credential through `POST /api/credentials {harness:"codex", kind:"api_key"}` verifies it (fetch stubbed) and stores it in the vault. `kind:"oauth_token"` with `harness:"codex"` → 400.
- [ ] **Step 2:** Run `pnpm vitest run apps/server/src/harnesses/codex apps/server/src/credentials`. Expected: FAIL.
- [ ] **Step 3:** Implement. In-place write = `open(path, O_WRONLY|O_CREAT|O_NOFOLLOW, 0o600)` → `ftruncate` → `write` → `fsync`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): Codex API-key credentials, delivered as a bind-mounted file`.

### Task 9: Models and effort validation

**Files:**
- Create: `apps/server/src/harnesses/codex/models.ts`, `models.test.ts`
- Modify: `apps/server/src/harnesses/codex/adapter.ts`; the PR 2 route listing a harness's models (if PR 2 has none, add `GET /api/harnesses/:id/models` → `ModelInfo[]`, auth as other settings reads); the config validator (effort check)

**Interfaces:**
- Produces: `codexModels(bin: string): Promise<ModelInfo[]>`, cached in memory per `codex --version` output. `ModelInfo = { id; displayName; efforts: string[]; defaultEffort: string; isDefault: boolean }`.

- [ ] **Step 1: Write the failing tests** (fake Codex with `models` set):
  - the list maps `supportedReasoningEfforts`, `defaultReasoningEffort` and `isDefault`;
  - a second call doesn't respawn (log shows one start);
  - a failing binary → `[]` with no throw;
  - writing `effort: ultra` with `model: gpt-6-luna` (which lacks ultra) → `gpt-6-luna doesn't support effort ultra.` With no model, the check uses the default model's efforts.
- [ ] **Step 2:** Run `pnpm vitest run apps/server/src/harnesses/codex/models.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement: spawn `app-server`, `initialize`, `model/list`, kill. Timeout 10 s.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): list Codex models and check efforts per model`.

### Task 10: Register the adapter; Docker and runtime wiring; the assembled start

**Files:**
- Modify: `apps/server/src/harnesses/registry.ts`, `apps/server/src/app.ts` (`FACTORY_CODEX_BIN`, default `codex`), `apps/server/src/config.ts`, `apps/server/src/runtime/docker/exec-transport.ts` (comm name from `adapter.binary.name`, which is `codex`), the config validator (harness-owned files, local refusal), `apps/server/src/mcp/tools/send-command.ts`
- Test: `apps/server/src/harnesses/codex/codex.assembled.test.ts`, `apps/server/src/runtime/docker/exec-transport.test.ts`

**Interfaces:**
- Consumes: Tasks 3–9.
- Produces: `codexAdapter: HarnessAdapter`, registered under `"codex"`. It's available when `FACTORY_CODEX_BIN --version` succeeds at boot and the image label `io.open-factory.codex.version` is present.

- [ ] **Step 1: Write the failing tests:**
  - assembled (real Postgres, fake Codex through the local transport, as the Claude assembled tests do):
    - create a Codex agent;
    - send a message → `message_in`, `turn_started`, `assistant_text`, `turn_end`, and `agents.session_id` = the thread id **only after** the first turn;
    - restart → `thread/resume` with that id;
    - interrupt mid-shell → the interrupted result and `turn_end aborted`;
    - a message during `compact` is held and delivered after.
  - `mcp_unavailable` is appended when the fake reports the `factory` server failed at startup.
  - writes refused: a human's Codex `runtime: local` create or change without `acknowledged_risk: "codex-local"` → `Running Codex locally needs your explicit acknowledgement.`; with it → accepted, and a later edit that keeps `local` doesn't need it again; any agent actor's local write → `Only a human can run Codex locally.`; a `settings.json` in a Codex config → `Codex agents don't use settings.json. Their permissions are in codex.toml.`; `permission_mode` on a Codex yaml → "Unknown field."; an agent actor removing a forbidden command → the `loosens` issue.
  - `send_command` to a Codex agent with `/model x` → `Codex has no slash commands; send a message instead.`; `/compact` is accepted.
  - exec-transport: terminate refuses a pid whose comm isn't the adapter's binary name, and accepts `codex`.
  - the harness list reports `codex` as unavailable, and Create offers no Codex, when `FACTORY_CODEX_BIN` points at a missing file.
- [ ] **Step 2:** Run `pnpm vitest run apps/server/src/harnesses/codex/codex.assembled.test.ts apps/server/src/runtime/docker/exec-transport.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement the wiring. No harness branching in `agent-runtime.ts`: everything goes through `adapter` and `capabilities`.
- [ ] **Step 4:** Run the same command, then `pnpm test:fast`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): register the Codex harness`.

### Task 10b: Local Codex (Or decided 2026-11-30, spec §13.1)

**Files:**
- Modify: `apps/server/src/harnesses/codex/adapter.ts` (`deliverCredential` for local: `<CODEX_HOME>/auth.json` symlink to `state/agents/<ref>/codex-auth.json`; the bind mount stays Docker-only), `apps/server/src/harnesses/codex/workspace.ts` (no `$HOME/.agents/skills` scrub on local: never touch the host user's home), the shared validator (`acknowledged_risk`), `apps/server/src/routes/agents.ts` and the profile routes (accept `acknowledgedRisk: "codex-local"` on create and runtime change), and the Configure runtime-change service.
- Tests: `codex/adapter.test.ts`, the validator tests, `apps/server/src/agents/codex-local.assembled.test.ts`.

- [ ] **Step 1: Failing tests:**
  - a local Codex agent starts through the local transport with the fake Codex. `<CODEX_HOME>/auth.json` is a symlink to the state file, the state file is 0600, and it's empty after stop, on the same inode;
  - the generated `config.toml` is identical to Docker's (`danger-full-access`, approval `never`);
  - forbidden rules are rendered;
  - the §13.1 refusals: no acknowledgement → refused; agent actor → refused; local disallowed by the factory → refused (as today); a local Codex profile under a Docker spawner → today's runtime refusal.
- [ ] **Step 1b: Resume across a runtime change:** an assembled test switches a Codex agent Docker → Local (and back) by a human and expects the same thread id resumed (the workspace and `CODEX_HOME` are the same host path under both runtimes). If resume fails, the runtime-change footer for Codex says "The agent restarts when idle and starts a new session." and the PR body records why (designer addendum).
- [ ] **Step 2:** Check (free) whether a `config.toml` key excludes the user-scope skill roots (`$HOME/.agents/skills`, `/etc/codex/skills`): `codex app-server generate-json-schema`/`config-schema.json` and `skills/list` with a throwaway `CODEX_HOME` and `HOME`. If one exists, set it for local agents and add a test that a planted `~/.agents/skills/x` isn't listed. If none, record it in the PR body as the documented local-runtime limitation (spec §13.1).
- [ ] **Step 3:** Implement. Run the tests. Expected: PASS.
- [ ] **Step 4: Commit** `feat(server): local Codex agents, behind an explicit human acknowledgement`.

### Task 11: Base image: pinned, checksummed Codex

**Files:**
- Create: `images/base/codex.sha256` (`<sha>  x86_64` / `<sha>  aarch64`, the two digests in Global Constraints), `images/base/check-binaries.sh`
- Modify: `images/base/Dockerfile` (new step 12 after Claude; metadata becomes 13), `.github/workflows/base-image.yml` and `base-image-build.yml` (read `codex-version`, pass `CODEX_VERSION`)

- [ ] **Step 1:** Add the Dockerfile step:
  - `ARG CODEX_VERSION` (regex `^\d+\.\d+\.\d+$`, else fail);
  - arch → triple;
  - download `codex-<triple>.tar.gz`, check its sha256 against `codex.sha256` (`COPY` it in) with `sha256sum -c`;
  - extract and `install -m 0755 codex /usr/local/bin/codex`;
  - label `io.open-factory.codex.version="${CODEX_VERSION}"`.
  
  The image description says "Claude Code and Codex".
- [ ] **Step 2:** `check-binaries.sh` runs `claude --version` and `codex --version` inside the image and compares them with the pins. Call it from the build workflow after the build.
- [ ] **Step 3:** Build locally once, as the only heavy job running: `docker build --build-arg CLAUDE_CODE_VERSION=$(cat images/base/claude-code-version) --build-arg CODEX_VERSION=$(cat images/base/codex-version) -t of-base:codex images/base`. Then `docker run --rm --entrypoint codex of-base:codex --version`. Expected: `codex-cli 0.172.0`. Then run `check-binaries.sh of-base:codex`. Expected: exit 0. Corrupt one digest in `codex.sha256` and rebuild. Expected: the build fails at `sha256sum -c`. Restore it.
- [ ] **Step 4: Commit** `feat(image): pinned, checksummed Codex in the base image`.

### Task 12: Web: harness-first Create

**Files:**
- Create: `apps/web/src/features/agents/harness-field.tsx` (+ test)
- Modify: `apps/web/src/features/agents/{create-agent-form.tsx,use-create-agent-state.ts,agent-form-state.ts,new-agent-sheet.test.tsx}`, `features/config/model-field.tsx`, `features/config/effort-field.tsx`

**Interfaces:**
- Consumes: `GET /api/harnesses` (PR 2: id, label, installed, credential count), `GET /api/harnesses/:id/models` (Task 9), the inline Add credential form (Task 13).
- Produces: `<HarnessField value onChange harnesses />`, a radiogroup labelled "Harness" with roving tabindex. It collapses to the read-only line `Harness · <label>` with one installed harness.

- [ ] **Step 1: Write the failing tests** (Testing Library, roles and text only):
  - the radiogroup "Harness" is the first field, and Arrow keys move the selection;
  - with one installed harness, there's no radiogroup and the text `Harness · Claude Code` shows;
  - selecting Codex with no Codex credential opens the inline "Add credential" region scoped to Codex, and the "Create @dev" button is `disabled`. After the credential is added (mocked API), it's preselected and the button is enabled;
  - switching the harness clears From profile, Credential, Model and Effort, and the polite live region reads `Credential, model and effort were reset.`;
  - for Codex, choosing Local opens the §17.1a risk block (polite announcement `Local runtime needs your confirmation below.`, no focus move); submitting with the box unchecked shows the error in the note line and sends nothing; checking it and submitting sends `acknowledged_risk: "codex-local"`; switching back to Docker removes the block and resets the box; creating from a local Codex profile preselects Local with the block open and unchecked; with local disabled for the factory, Local is `aria-disabled`, focusable and described with today's note; on Configure (a Codex agent saved as Docker), picking Local opens the block under the Runtime row, Save validates it in the row's note line, Discard removes it, an agent saved as Local shows no block, and the Permissions note follows the pending value;
  - the model field placeholder is `Codex default (gpt-6.2-sol)`, and `Codex default` when the models request fails;
  - credential options carry a second line `API key`, and a rejected credential's option is `aria-disabled`.
- [ ] **Step 2:** Run `pnpm vitest run apps/web/src/features/agents`. Expected: FAIL.
- [ ] **Step 3:** Implement. Follow vercel-composition-patterns: the harness scopes a context consumed by the field components (no boolean-prop sprawl). Follow vercel-react-best-practices: derive the reset in the change handler, not in an effect; fetch models with the existing query layer, keyed by harness.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Create starts with the harness`.

### Task 13: Web: Codex in Settings → Credentials and Configure

**Files:**
- Create: `apps/web/src/features/config/codex-permissions-form.tsx` (+ test)
- Modify: `features/settings/forms/add-credential-form.tsx` (+ test), `features/settings/credentials-section.tsx`, `features/config/{permissions-section.tsx,run-settings-section.tsx,raw-file-tab.tsx}` (+ tests), `features/session/{composer.tsx,commands.ts}` (+ tests)

- [ ] **Step 1: Write the failing tests:**
  - Add credential: a Harness radiogroup, then the kind list. For Codex the only kind is "API key" with `Recommended for large fleets`, and saving posts `{harness:"codex", kind:"api_key", name, value}`. Credentials are grouped under group labels "Claude Code · n" and "Codex · n", and an empty group shows `No Codex credentials.`
  - A rejected Codex key row shows `OpenAI rejected this key.` with a "Replace key" button that opens the replace sheet.
  - Configure, Codex agent:
    - rows `Harness · Codex` and `Runtime · Docker`, with the note `Fixed at creation.`;
    - Permissions shows the note text, a "Web search" On/Off radiogroup, and the group "Forbidden commands · 2" with entries as text and a ⋯ menu (Edit, Remove);
    - empty → `No forbidden commands.`; the help text is exact;
    - no permission-mode field;
    - the raw tab edits `codex.toml`.
  - Configure for an agent actor: the form is read-only, and a refused save shows the validator message inline under the field (not as a toast).
  - Composer on a Codex agent: the placeholder `Raw input to Codex · / for compact`; "/" lists only `compact`; `/x` shows `No commands for Codex. Send a message instead.`
- [ ] **Step 2:** Run `pnpm vitest run apps/web/src/features/settings apps/web/src/features/config apps/web/src/features/session/composer.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement. The permissions section renders by `harness` through a small registry map `{claude: ClaudePermissionsForm, codex: CodexPermissionsForm}`, not a conditional chain. Reuse `config-list.tsx` for the forbidden list.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): Codex credentials and permissions`.

### Task 14: The denial signal (§21.6)

**Files:**
- Modify: `packages/shared/src/harnesses/codex.ts` (`permissionDenials`), `packages/harness/src/codex/mapper.ts` only if a signal is found; `docs/superpowers/specs/…` is **not** edited (report back instead)

- [ ] **Step 1 (free):** Search the vendored protocol (`src/codex/protocol/`) and `codex app-server --help` for a documented way to receive raw response items or an execpolicy rejection status: an initialize capability, a config key or a notification opt-in. Record what exists.
- [ ] **Step 2 (paid, within Task 15's approved run, one turn):** if Step 1 found an opt-in, enable it in the real run, and run one harmless forbidden command (`touch <throwaway>/marker`, rule in `codex.toml`). Record the traffic.
- [ ] **Step 3:**
  - **If a stable, documented signal appears:** add a fixture and a mapper test (`→ permission_denied {toolName:"shell", reasonType:"policy", reason:<the policy text>}`), and set `permissionDenials: true`.
  - **Else** keep `false`, and add a test that the Codex agent's instructions contain the policy line. Never parse model-visible text.
- [ ] **Step 4: Commit** `feat(harness): Codex denials <mapped|declared unavailable>` with the finding in the body.

### Task 14b: Linking factory MCP calls to their Codex tool call

The factory MCP server links a `send_message` to the calling tool row through Claude Code's `_meta["claudecode/toolUseId"]` (PR 3 plan, decision 6). Codex's `mcpToolCall` item carries an `id`, but whether Codex sends any per-call id to the MCP server is unknown.
- [ ] **Step 1:** Record what Codex's MCP client sends in a `tools/call` request's `_meta` (fake MCP server in a test, or the Task 15 run's server log; no paid call needed if the fake-Codex fixture can't show it, then do it inside Task 15).
- [ ] **Step 2:** If a stable per-call id is sent, map it the same way as Claude's (one place in the factory MCP server, keyed by harness). If not, Codex `send_message` rows render from the `mcpToolCall` item alone (op `mcp`, server `factory`), without the delivery link, and the plan's PR description says so. Never match by text or timing.

### Task 15: Real end-to-end run (paid: needs of-cto's OK first)

**Files:**
- Create: `packages/harness/fixtures/codex/e2e-*.jsonl` (scrubbed), screenshots attached to the PR (not committed)

- [ ] **Step 1:** Ask of-cto for the OK, stating what's checked and the expected spend: about 8 turns on `gpt-6-luna` at effort `low`, under $0.05.
- [ ] **Step 2:** Set up:
  - Postgres 18 on port 5445 (`docker run -d --name t8-pg -p 5445:5432 -e POSTGRES_PASSWORD=… postgres:18`);
  - a throwaway `FACTORY_HOME=/tmp/t8-e2e/home`;
  - the server on a free port that isn't 3000/3001;
  - the image from Task 11;
  - a Codex API-key credential created from the factory secret `OPENAI_API_KEY` through the API (never echoed).
- [ ] **Step 3:** In the browser, create a Codex agent (harness first, `gpt-6-luna`, effort `low`) and check each item, taking a screenshot of each Session row:
  - (a) a message in and a reply out;
  - (b) a shell command → shell row;
  - (c) a file edit → diff row with hunks;
  - (d) "use send_message to tell your manager hi" → MCP row, and the message arrives in the manager's chat;
  - (e) a restart → the next message continues the same thread (`agents.session_id` unchanged, earlier context recalled);
  - (f) an interrupt during `sleep 20` → the interrupted marker and an idle agent.
- [ ] **Step 4:** Save the server-side traffic for this run as scrubbed fixtures, and `grep -E 'sk-[A-Za-z0-9_-]{8,}'` must find nothing. Stop and delete the throwaway home, the DB container and the agent container.
- [ ] **Step 4b: Real Claude Code session in the same factory** (free with the OAuth token, no of-cto OK needed). Token rules (Or, 2026-11-30): the real Claude Code OAuth token is the file `/home/ubuntu/.open-factory-oauth-token`. Use it **only by path**: read it into a credential of a throwaway test factory (own `PORT`, never 3000/3001; own `FACTORY_HOME`; own Postgres on port 5445, never :5432). Never print it, `cat` it to a terminal, or copy it into the repo, logs, fixtures or screenshots. Keep the session short: a hello and one tool call. One heavy job at a time (the full suite, the build and the browser don't overlap). Create a Claude Code agent next to the Codex one, send a hello and one shell command, and check that its Session view is unchanged. Note it in the PR body.
- [ ] **Step 5: Commit** `test(harness): Codex end-to-end fixtures from the real run`. Report the token usage to of-cto.

### Task 16: Docs

**Files:**
- Modify: `README.md` (Codex: install `codex` on the host (needed for local agents, the model list and sign-in), `FACTORY_CODEX_BIN`, Docker or local, with the local risk stated plainly, API key recommended), `DESIGN.md` (amendments 1–8 of spec §17.8, including amendment 3, Risk acknowledgements), `AGENTS.md` (the fake Codex next to the fake Claude in "Mock only boundaries")

- [ ] **Step 1:** Write the three doc changes in the spec's words. In the PR description, a note for the CPO: ADR 0007 (Codex via app-server), 0010 (Codex credentials), 0011 (Codex full access in its container, forbidden rules, the denial finding from Task 14) and 0018 (Codex in the base image).
- [ ] **Step 2:** Run `pnpm test:fast`. Expected: PASS.
- [ ] **Step 3: Commit** `docs: Codex harness`.
