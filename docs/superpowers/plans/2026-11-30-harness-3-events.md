# Harness PR 3: Neutral Event Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Claude-shaped `harnessEventSchema` with the factory's own neutral event model: tool events carry an operation, a native name and payload, and normalised args/detail. The Claude adapter maps once on the server, and the Session view renders by operation. Claude Code's Session view must show the same rows as before (the PR 2 parity goldens), except for the new `retrying` line Or approved.

**Architecture:** `packages/shared` owns the neutral schemas (`events.ts`, a new `tool-ops.ts`). `tool-meta.ts`, `taskKind` and `taskOutcome` are deleted, and their Claude knowledge moves into `packages/harness/src/claude/` (mapper, a new `ops.ts` for tool → op, `search-result.ts` and `read-result.ts` for the result parsing the browser does today). The server runtime and trackers consume only neutral fields. The web keys renderers, activity verbs, work groups and the subagent card on `args.op`. The old path is deleted in this PR: no two transcript paths.

**Tech Stack:** TypeScript, Zod (shared schemas), Vitest, React 19 + TanStack (web), Drizzle (one generated migration for the `turns` columns).

**Spec:** `docs/superpowers/specs/2026-11-30-harness-pluggable-design.md`: §10 (event model), §10.5 (persistence), §11 (Session view by op), §17.5 (notice, retrying and waiting rows), §18.1–18.2 (tests, parity goldens), §20.2 row "3. Neutral event model". Stacked on PR 2 (`harness/2-seam`): the `HarnessRegistry`, the Claude adapter behind it, `harnessVersion` and `proc` renames, and the **Claude parity goldens** are already there.

## Global Constraints

- No backward compatibility, no migration of stored rows (ADR 0028). The `turns` change ships as the generated Drizzle migration only. Reset: drop the DB.
- **Map once, on the server, in the adapter.** After this PR, no web file names a Claude tool (`"Bash"`, `"Read"`, `"Edit"`, `"Agent"`, …) or parses tool output. Check: `grep -rnE '"(Bash|Read|Edit|MultiEdit|Write|Grep|Glob|WebFetch|WebSearch|TodoWrite|Agent|Task|NotebookEdit|Monitor)"' apps/web/src --include='*.ts' --include='*.tsx' | grep -v test` → only test files and fixtures.
- One hunk format: `{oldStart, oldLines, newStart, newLines, lines: string[]}` (today's `hunkSchema`, moved, not changed). Hunks stay capped at 32 KiB per result (`partial: true` past it), and stderr at its last 16 KiB.
- Every adapter-produced event may carry `native?: { type: string; payload?: unknown }`. The existing 64 KiB string cap and `truncated` marking in `event-store.ts capPayload` apply to it unchanged.
- **Nothing silently dropped:** the Claude adapter's `IGNORED` map (native type → one-line reason) replaces `DROPPED_SYSTEM`. Anything neither mapped nor in `IGNORED` becomes a `notice`. `api_retry` is **mapped** to `retrying`, not ignored (Or decided 2026-11-30, §21.3).
- UI copy: "Claude Code", never bare "Claude", for the harness (§17.0). No new colours. Quiet rows have no tooth and no spinner (§17.5).
- Renames, everywhere and in one go: `toolUseId` → `callId`, `parentToolUseId` → `parentCallId`, `messageId`+`blockIndex` → `itemKey` (Claude: `` `${messageId}:${blockIndex}` ``), `taskType` → `kind`, `cacheReadTokens` → `cachedInputTokens`. The MCP `_meta["claudecode/toolUseId"]` read in `apps/server/src/mcp/server.ts` keeps its native key. Only the variable and DB-lookup names change (`toolUseIdOf` → `callIdOf`; the JSON path becomes `payload->>'callId'`).
- One heavy job at a time on this host: run package-scoped tests (`pnpm test:related <file>`, `pnpm --filter <pkg> test`) while iterating; the full `pnpm test` once at the end. Test Postgres is postgres:18 on port 5445.
- Commits: `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …` (host identity Or Levi, no trailer).

## Review Focus

1. **A Claude result line holding several `tool_result` blocks.** `tool_use_result` can't be attributed (today: no meta). Expect each result to keep `text` and get no `detail`, and the renderer to fall back as today. Test in Task 3.
2. **A Grep/Read result the parser doesn't recognise** (an error string, a CLI wording change). Expect `detail` absent and the row rendering `text` verbatim, never an exception. Test in Task 4.
3. **An unknown native line type or `system` subtype arriving twice.** Expect a `notice` each time (identical ones merge in the view, §17.5), and never a crash or a silent drop. Test in Task 3 (mapper) and Task 9 (merge in rows).
4. **A live text block whose persisted row arrives with a different key format.** For example, an `assistant_text` without `itemKey` (a synthetic message). Expect the live block retired by `message_stop`/turn end as today, and no duplicate text. Test in Task 6.
5. **A turn whose usage has no cost** (`costUsd: null`, possible from this PR on). Expect the footer to show tokens, and every dollar total spanning such a row to be labelled "(Claude Code only)", never a complete-looking sum. Test in Task 7.

---

## File structure

| File | Responsibility |
|---|---|
| `packages/shared/src/tool-ops.ts` (new) | `OPS`, `hunkSchema`, `toolArgsSchema`, `toolDetailSchema`, `searchResultSchema`, `readLineSchema` |
| `packages/shared/src/events.ts` | the neutral `harnessEventSchema` (rewritten) |
| `packages/shared/src/tool-meta.ts` | **deleted** |
| `packages/shared/src/background.ts` | `taskKind`, `taskOutcome` deleted; `toolUseId` → `callId` |
| `packages/shared/src/ws.ts` | live frame: `itemKey`, `callId`, `op` |
| `packages/harness/src/claude/ops.ts` (new) | Claude tool name + input → `ToolArgs`; result → `ToolDetail` |
| `packages/harness/src/claude/read-result.ts` (new) | `parseNumbered` (moved from web `read.tsx`) |
| `packages/harness/src/claude/search-result.ts` (new) | the Grep/Glob text parser (moved from web `search.tsx`) |
| `packages/harness/src/claude/mapper.ts` | emits neutral events; `IGNORED`; `notice`; `retrying`; `input_accepted`; background kind |
| `packages/harness/src/claude/live.ts` → `packages/harness/src/live.ts` | neutral `LiveEvent` |
| `apps/server/src/agents/agent-runtime.ts` | delivery counts on `input_accepted`; neutral field names |
| `apps/server/src/agents/background-tasks.ts` | no tool names; kind and command from the event |
| `apps/server/src/agents/live-state.ts` | `itemKey`/`callId` |
| `apps/server/src/agents/event-store.ts`, `messaging/router.ts`, `mcp/server.ts` | `callId` JSON paths |
| `packages/db/src/schema/agents.ts` + generated migration | `turns` columns (§10.5) |
| `apps/server/src/usage/usage-service.ts`, `packages/shared/src/usage.ts` | nullable cost, `costComplete` |
| `apps/web/src/features/session/rows.ts`, `session-state.ts`, `display-passes.ts`, `activity.ts`, `activity-line.tsx`, `subagent-card.tsx`, `tool-call-row.tsx`, `timeline-row.tsx` | keyed on op and neutral fields |
| `apps/web/src/features/session/tools/*` | renderers read `args`/`detail` only; parsers deleted |
| `apps/web/src/features/session/quiet-rows.tsx` (new) | `NoticeRow`, `RetryingRow`, `WaitingRow` |
| `apps/web/src/features/usage/*`, `settings/usage-section.tsx`, `agents/agent-tree.tsx`, `tasks/task-detail.tsx`, `session/agent-details.tsx` | nullable cost display |

The schema change in Task 1 breaks the build of every consumer until Tasks 2–9 land. Each task runs its own package's tests; `pnpm typecheck` is green again at the end of Task 9. Commit per task anyway (the branch is not reviewed mid-way).

---

### Task 1: Neutral schemas in `packages/shared`

**Files:**
- Create: `packages/shared/src/tool-ops.ts`, `packages/shared/src/tool-ops.test.ts`
- Modify: `packages/shared/src/events.ts:1-166`, `packages/shared/src/background.ts:15-30,32-47,65-69`, `packages/shared/src/ws.ts:39-84`, `packages/shared/src/index.ts`
- Delete: `packages/shared/src/tool-meta.ts` (+ its test, if any)

**Interfaces:**
- Produces (`tool-ops.ts`):
  - `OPS = ["shell","read","edit","search","web","subagent","mcp","plan","other"] as const`, `type Op`.
  - `hunkSchema` and `type Hunk` (moved verbatim from `tool-meta.ts`).
  - `toolArgsSchema`, a discriminated union on `op`:
    - `shell {command: string, description?: string, background?: boolean}`;
    - `read {path: string, offset?: number, limit?: number}`;
    - `edit {files: {path: string, change: "create"|"update"|"delete"|"move", movePath?: string}[]}`;
    - `search {pattern?: string, path?: string, mode: "files"|"content"|"count"}`;
    - `web {query?: string, url?: string}`;
    - `subagent {description?: string, prompt?: string, subagentType?: string, model?: string}`;
    - `mcp {server: string, tool: string, arguments: unknown}`;
    - `plan {steps: {text: string, status: "pending"|"in_progress"|"completed"}[]}`;
    - `other {}`.
  - `toolDetailSchema`, a discriminated union on `op`:
    - `shell {exitCode?: number, stderr?: string, interrupted?: boolean, backgroundTaskId?: string}`;
    - `read {lines?: {n: number|null, text: string}[], startLine?: number, numLines?: number, totalLines?: number, image?: {bytes?: number, width?: number, height?: number}}`;
    - `edit {files: {path: string, change: …same enum, movePath?: string, hunks: Hunk[], partial?: true}[]}`;
    - `search {result: SearchResult}`, where `searchResultSchema` is the `SearchResult` union now in web `search.tsx`, moved as a schema;
    - `subagent {async?: true, toolUses?: number, tokens?: number, durationMs?: number}`;
    - `mcp {structured?: unknown}`.
  - `type ToolArgs`, `type ToolDetail`.
- Produces (`events.ts`, replacing `harnessEventSchema`):
  - `tool_call {callId, name, input: unknown, args: ToolArgs, itemKey?, parentCallId?, native?}`. The operation is `args.op`: one discriminator, no duplicate top-level `op`.
  - `tool_result {callId, isError, text, detail?: ToolDetail, parentCallId?, native?}`.
  - `assistant_text {text, itemKey?, parentCallId?}`.
  - New: `input_accepted {}`.
  - New: `plan_updated {steps}`, same step shape as `plan` args.
  - New: `waiting {reason: "sleep"|"subagents", durationMs?: number}`.
  - New: `retrying {attempt: number, max?: number, message: string}`.
  - New: `notice {harness: HarnessId, nativeType: string, text: string, level: "info"|"warning", payload?: unknown}`.
  - `background_task_started {taskId, callId?, kind: TaskKind, description?, subagentType?, command?, commandRedacted?: true, monitor?: {persistent?: boolean, timeoutMs?: number}}`.
  - `background_task_finished {taskId, outcome: "completed"|"failed"|"stopped", summary, usage?}`.
  - `background_tasks {tasks: {taskId, kind, description?, ambient?, awaited?}[]}`.
  - `permission_denied {callId?, toolName, reasonType, reason}`.
  - `usage {model, inputTokens, cachedInputTokens, cacheWriteTokens?, outputTokens, reasoningTokens?, costUsd: number|null, durationMs, numTurns?, apiErrorStatus?}`.
  - Every other event is unchanged.
- `background.ts`: delete `taskKind` and `taskOutcome`; `backgroundTaskSchema.toolUseId` → `callId`.
- `ws.ts`:
  - `liveKey(messageId, index)` → `liveKey(itemKey) = itemKey` (delete it, and use the key directly);
  - `liveTextSchema {itemKey, offset, append, capped?}`;
  - `toolInput {callId, op: Op, name, bytes, target?}`;
  - `progressSchema.toolUseId` → `callId`.

- [ ] **Step 1: Write the failing tests** in `tool-ops.test.ts` and `events.test.ts` (one behaviour each, `test.each` for refusals):
  - `"a tool call whose args don't match their op is refused"`: `harnessEventSchema.safeParse({type:"tool_call", callId:"c", name:"Bash", input:{}, args:{op:"shell"}})` → `success === false` (no `command`).
  - `"an edit result keeps hunks in the one format"`: parse a detail with `files:[{path:"/a", change:"update", hunks:[{oldStart:1,oldLines:1,newStart:1,newLines:1,lines:["-a","+b"]}]}]` → success, hunks equal input.
  - `"usage accepts a null cost"`: `costUsd: null` → success; `costUsd: "1"` → failure.
  - `"a notice needs its native type"`: no `nativeType` → failure.
- [ ] **Step 2: Run** `pnpm --filter @open-factory/shared test -- tool-ops events` → FAIL (module missing).
- [ ] **Step 3: Implement** the schemas above. Delete `tool-meta.ts` and its export.
- [ ] **Step 4: Run** the same command → PASS.
- [ ] **Step 5: Commit** `refactor(shared)!: neutral harness event model (operations, one hunk format, typed records)`.

---

### Task 2: Neutral live events

**Files:**
- Move: `packages/harness/src/claude/live.ts` → `packages/harness/src/live.ts` (the `LiveEvent` type); the Claude-specific `mapStreamEvent`, `BlockIndexer`, `TARGET_KEY` scan, `mapThinkingTokens` and `mapTaskProgress` stay in `packages/harness/src/claude/stream.ts`.
- Modify: `packages/harness/src/types.ts` (`HarnessProcess.live: AsyncIterable<LiveEvent>` from the new path), `packages/harness/src/index.ts`
- Test: `packages/harness/src/claude/live.test.ts` → `stream.test.ts`

**Interfaces:**
- Produces: the `LiveEventBody` union:
  - `text_start {itemKey}`;
  - `text_delta {itemKey, text}`;
  - `tool_start {itemKey, callId, op: Op, name}`;
  - `tool_input {itemKey, bytes, target?}`;
  - `thinking_start {estimatedTokens?}`;
  - `thinking_stop`;
  - `subagent_progress {callId, description, subagentType, toolUses, tokens, durationMs, lastTool?}`;
  - `message_stop {itemKeyPrefix}`.

  `LiveEvent = LiveEventBody & {line}`.
- The Claude stream mapper sets `itemKey = \`${messageId}:${index}\`` and `message_stop.itemKeyPrefix = \`${messageId}:\``. `tool_start.op` comes from `claudeOp(name)` (Task 3's `ops.ts`; build that function first in this task if needed, since it's a pure name → op map).

- [ ] **Step 1: Update the stream tests** (existing cases in `live.test.ts`, moved to `stream.test.ts`). Each expected `{messageId, index}` becomes `{itemKey: "msg_…:0"}`. Add `"a Bash tool_start carries op shell"`: expect `{type:"tool_start", op:"shell", name:"Bash"}`.
- [ ] **Step 2: Run** `pnpm --filter @open-factory/harness test -- stream` → FAIL.
- [ ] **Step 3: Implement** the move and the renames.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `refactor(harness): neutral live events keyed by itemKey and op`.

---

### Task 3: The Claude mapper emits neutral events

**Files:**
- Create: `packages/harness/src/claude/ops.ts`, `packages/harness/src/claude/ops.test.ts`
- Modify: `packages/harness/src/claude/mapper.ts` (all of `toolMetaOf` :378-436, `user` :440-486, `assistant` :280-338, `system` :137-278, `usageOf` :488-525, `DROPPED_SYSTEM` :84-90, `unmapped` :110-116), `packages/harness/src/claude/process.ts` (input acceptance), `packages/harness/src/claude/mapper.test.ts`, `__snapshots__/mapper.test.ts.snap` (regenerated, reviewed)

**Interfaces:**
- Consumes: Task 1 schemas, Task 2 `LiveEvent`.
- Produces (`ops.ts`):
  - `claudeOp(name: string): Op`. The table, chosen so today's renderers map 1:1 (parity):

    | Claude tool | op |
    |---|---|
    | `Bash` | `shell` |
    | `Read` | `read` |
    | `Edit`, `MultiEdit`, `Write`, `NotebookEdit` | `edit` |
    | `Grep`, `Glob` | `search` |
    | `WebFetch`, `WebSearch` | `web` |
    | `TodoWrite` | `plan` |
    | `Agent` | `subagent` |
    | `mcp__<server>__<tool>` | `mcp` |
    | everything else, including `Task`, `Monitor`, `BashOutput`, `KillShell`, `Skill`, `CronCreate` | `other` |

  - `claudeArgs(name, input): ToolArgs`. Edit files come from `file_path`/`notebook_path`, and `Write`'s `change` is `"create"` until the result says otherwise. The `mcp` server and tool come from the name split (reuse web `mcp-name.ts`'s parsing, moved here). TodoWrite `todos[{content,status}]` → `steps[{text,status}]`. Grep `output_mode` → `mode` (`files_with_matches` → `files`, `content` → `content`, `count` → `count`; Glob → `files`).
  - `claudeDetail(name, input, toolUseResult, content): ToolDetail | undefined`. It replaces `toolMetaOf`, with the same caps and the same "pick named fields only" rule:
    - Edit/MultiEdit: hunks from `structuredPatch`.
    - Write `create`: hunks built from `input.content` (one hunk `oldStart 0, oldLines 0, newStart 1, newLines n, lines "+…"`). This is the spec's one hunk format: the web stops reading `input.content`.
    - Bash: `stderr`, split off the end of `content` here, so `tool_result.text` is stdout only. Also `interrupted` and `backgroundTaskId`.
    - Read: `lines` from `parseNumbered` (Task 4) plus `startLine/numLines/totalLines`; or `image`.
    - Grep/Glob: `search.result` from Task 4's parser.
    - Agent: `subagent` counters and `async`.
    - mcp: `structured` = `structuredContent` when present.
    - Returns `undefined` when the result doesn't fit (today's behaviour).
- Mapper outputs:
  - `tool_call {callId, name, input, args: claudeArgs(...), itemKey, parentCallId}`.
  - `tool_result {callId, isError, text, detail, parentCallId}`, where `text` is the clean display text (Bash: without stderr; Read: unchanged `content`, since the renderer uses `detail.lines`; tool-use-error tags stripped as `stripToolUseError` does).
  - `IGNORED: ReadonlyMap<string, string>` replaces `DROPPED_SYSTEM`. Its entries:
    - `system/commands_changed`: the command list is re-read via initialize;
    - `system/task_updated`: superseded by task_notification;
    - `system/informational`: CLI chatter with no session content;
    - `system/session_state_changed`: status comes from turns;
    - `system/hook_*` (prefix): the factory installs no hooks;
    - `control_response`: answers to our own requests;
    - `command_lifecycle`: only its wakeup flag is read.
  - `unmapped(kind)` returns a `notice {harness:"claude", nativeType: kind, text: \`Claude Code sent an event this view doesn't show · ${kind}\`, level:"info", payload: line}` **every time** (merging is the view's job). It still calls `onUnmapped` once for the log.
  - `system/api_retry` → `retrying {attempt: e.attempt, max: e.max_retries, message: e.error ?? "Retrying"}`.
  - `background_task_started`: `kind` computed here by the old `taskKind` logic (moved in, with the tool name from `s.toolNames`). `command`/`commandRedacted`/`monitor` come from the stored tool input: Bash/Monitor `command`, Monitor `ws.url` through `redactWsUrl`, Monitor `persistent`/`timeout_ms` → `monitor`. `subagentType` comes from the Agent/Task input.
  - `background_task_finished.outcome` comes from the old `taskOutcome` (moved in).
  - `usage`: `cacheReadTokens` → `cachedInputTokens`, `cacheWriteTokens` kept, `costUsd` a number.
  - `input_accepted`: `ClaudeProcess.send()` sets `state.inputPending = true`. The mapper emits `input_accepted {}` when it maps a top-level `tool_result` (no `parent_tool_use_id`) while `inputPending`, then clears it. A `turn_started` clears it too, since the runtime counts turn-start inputs itself. This is today's `agent-runtime.ts:2546` rule, moved.
  - `permission_denied.toolUseId` → `callId`. `cron_*` unchanged.

- [ ] **Step 1: Write the failing tests** in `ops.test.ts` and `mapper.test.ts` (fixtures via `readFixture`):
  - `test.each` over the `claudeOp` table: `["Bash","shell"],["NotebookEdit","edit"],["Monitor","other"],["mcp__factory__send_message","mcp"],["Unknown","other"]`.
  - `"a Bash result's stderr is split out, never appended"` (`background-bash-start-finish.jsonl` or a hand-built line with `tool_use_result.stderr:"boom"` and content `"out\nboom"`) → `text === "out\n"`, `detail.stderr === "boom"`.
  - `"a Write create carries hunks built from its content"` → one hunk, `lines` = each content line prefixed `+`.
  - `"a line with two tool results gives neither a detail"` (Review Focus 1).
  - `"api_retry becomes retrying"` (`error-invalid-oauth-token.jsonl`) → first `retrying` = `{attempt:1, max:10, message:"authentication_failed"}`.
  - `"an unknown system subtype is a notice every time"`: map `{type:"system",subtype:"brand_new"}` twice → two `notice` events with `nativeType:"system/brand_new"` (Review Focus 3).
  - `"every ignored type has a reason"`: `for (const [k, why] of IGNORED) expect(why.trim()).not.toBe("")`. This is a rule check; it fails when an entry is added without a reason.
  - `"a mid-turn write is accepted at the next top-level tool result"` (`midturn-messages-absorbed.jsonl`): after `markInputPending(state)`, the first top-level `tool_result` is followed by exactly one `input_accepted`, and a nested `tool_result` yields none.
  - `"a background Monitor reports kind monitor with its redacted URL"` (`background-monitor-keeps-process-alive.jsonl`).
- [ ] **Step 2: Run** `pnpm --filter @open-factory/harness test -- ops mapper` → FAIL.
- [ ] **Step 3: Implement** `ops.ts` and the mapper changes. Add `markInputPending(s: MapperState): void` to `mapper.ts`, called by `ClaudeProcess.send`.
- [ ] **Step 4: Run** → PASS. Then `pnpm --filter @open-factory/harness test -- -u mapper` to regenerate the snapshot, and **read the snapshot diff**: only renames, `args`/`detail` and the new kinds may change.
- [ ] **Step 5: Commit** `refactor(harness)!: the Claude adapter maps to operations, one hunk format and typed records`.

---

### Task 4: Move the Read and Grep text parsers into the Claude adapter

**Files:**
- Create: `packages/harness/src/claude/read-result.ts`, `packages/harness/src/claude/search-result.ts` (+ `.test.ts` each, moved from `apps/web/src/features/session/tools/read.test.tsx` / `search.test.tsx` parser cases)
- Modify: `apps/web/src/features/session/tools/read.tsx:12-45`, `apps/web/src/features/session/tools/search.tsx:1-~170` (delete the parsers)

**Interfaces:**
- Produces:
  - `parseNumbered(content: string): {n: number|null, text: string}[]`, moved verbatim from web `read.tsx`.
  - `parseSearch(content: string, mode: "files"|"content"|"count"): SearchResult | undefined`. This is web `search.tsx`'s parser, moved, returning `undefined` where today's code falls back to raw text. Keep `MAX_FILES = 200`.
- Consumed by: Task 3's `claudeDetail`.

- [ ] **Step 1: Move the parser test cases** (pure-function cases only; rendering cases stay in web) into `read-result.test.ts` and `search-result.test.ts`. Add `"a Grep error string parses to nothing"`: `parseSearch("ripgrep: regex parse error", "content")` → `undefined` (Review Focus 2).
- [ ] **Step 2: Run** `pnpm --filter @open-factory/harness test -- read-result search-result` → FAIL (modules missing).
- [ ] **Step 3: Move the code**, delete it from the web files, and export the types the web still needs from `@open-factory/shared` (`SearchResult` via `tool-ops.ts`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `refactor: Read and Grep result parsing moves from the browser into the Claude adapter`.

---

### Task 5: Server runtime counts deliveries on `input_accepted`

**Files:**
- Modify: `apps/server/src/agents/agent-runtime.ts`:
  - `:2546-2547` (`forwardEvent`'s tool boundary);
  - `:3200-3215` (`endSubagentLive`);
  - every `parentToolUseId`/`toolUseId`/`meta?.tool` use: `grep -n "parentToolUseId\|toolUseId\|meta?.tool\|meta\.tool" apps/server/src/agents/agent-runtime.ts`.
- Modify: `apps/server/src/agents/testing/fake-driver.ts`, `apps/server/src/agents/testing/rows.ts`
- Test: the existing mid-turn delivery tests (`grep -ln "turnRequestsSeen\|absorbed" apps/server/src/agents/*.test.ts`)

**Interfaces:**
- Consumes: `input_accepted`, `tool_result.detail` (Task 1).
- `forwardEvent`: `if (e.type === "input_accepted") this.turnRequestsSeen = this.turnRequests.length;` replaces the `tool_result && !parentToolUseId` rule. `assistant_text.parentCallId` replaces `parentToolUseId`.
- `endSubagentLive`: async = `e.detail?.op === "subagent" && e.detail.async`. Agent-ness = the call's `args.op === "subagent"`, via the background tracker's remembered call (Task 6).
- The fake driver emits `input_accepted` where its scripted scenario has a top-level tool result after a write.

- [ ] **Step 1: Run the existing delivery tests unchanged in name** (the spec's done-when: "mid-turn delivery tests pass unchanged through `input_accepted`"). Update only event literals in fixtures (`toolUseId` → `callId`, plus an `input_accepted` after the boundary) → expect FAIL before the runtime change.
- [ ] **Step 2: Run** `pnpm test:related apps/server/src/agents/agent-runtime.ts` (DATABASE_URL on :5445) → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS. Add `"a nested tool result doesn't mark requests as read"` if no existing test pins it: a mid-turn write, then a `tool_result` with `parentCallId` and no `input_accepted` → the forwarded text's `re` excludes the request.
- [ ] **Step 5: Commit** `refactor(server): delivery accounting reads the adapter's input_accepted`.

---

### Task 6: Background tracker, live state and stored-event lookups without tool names

**Files:**
- Modify: `apps/server/src/agents/background-tasks.ts:1-140` (delete `TRACKED_TOOLS`, `ToolCall.monitor`, `field()` input digging), `apps/server/src/agents/live-state.ts` (`liveKey`, `toolInput`, `subagents` keys), `apps/server/src/agents/event-store.ts:1470-1510` (JSON path `toolUseId` → `callId`), `apps/server/src/messaging/router.ts:37,254,306` (`toolUseId` → `callId`), `apps/server/src/mcp/server.ts:23` (`toolUseIdOf` → `callIdOf`; the `_meta` key stays `claudecode/toolUseId`), `apps/server/src/mcp/tools/send-message.ts`, `spawn-agent.ts`, `spawning/spawn-service.ts:118,177,325,385`
- Test: `background-tasks.test.ts`, `live-state.test.ts`, the event-store reply-link test

**Interfaces:**
- `BackgroundTasks.toolCall(e: {callId: string; args: ToolArgs}, seq: number)` remembers **every** call's `seq` and `args.op` (capped at `MAX_TOOL_CALLS = 200`). `started(e)` takes `kind`, `command`, `commandRedacted`, `subagentType` and `monitor` from the event and calls `monitorEnd({persistent: e.monitor?.persistent, timeout_ms: e.monitor?.timeoutMs}, startedAt)`. `monitorEnd` stays in shared. `isAgentCall(callId): boolean` serves Task 5.
- `LiveState` keys texts and tool input by `itemKey`, and retires by key or by `message_stop.itemKeyPrefix`.

- [ ] **Step 1: Update the tests' event literals** and add `"a task's kind comes from its event, not its tool's name"`: `started({kind:"monitor", taskId:"t", callId:"c", command:"wss://host/…", commandRedacted:true})` after `toolCall({callId:"c", args:{op:"other"}}, 7)` → the task has `kind:"monitor"`, `eventSeq:7` and the command.
- [ ] **Step 2: Add `"a live block retires by its message prefix"`** (Review Focus 4): text blocks `m1:0` and `m1:1`, then `message_stop {itemKeyPrefix:"m1:"}` with no persisted rows → both retired in the next frame.
- [ ] **Step 3: Run** `pnpm test:related apps/server/src/agents/background-tasks.ts apps/server/src/agents/live-state.ts apps/server/src/agents/event-store.ts` → FAIL.
- [ ] **Step 4: Implement**, then run → PASS.
- [ ] **Step 5: Commit** `refactor(server): background tasks, live state and reply links read neutral fields`.

---

### Task 7: `turns` columns and nullable cost (§10.5, §8.4)

**Files:**
- Modify: `packages/db/src/schema/agents.ts:140-148`. Then `pnpm --filter @open-factory/db generate` to produce the migration; commit the generated SQL as is.
- Modify: `apps/server/src/agents/event-store.ts` (`closeTurnWith`), `apps/server/src/usage/usage-service.ts`, `packages/shared/src/usage.ts`
- Modify (web): `apps/web/src/features/usage/usage-totals.tsx`, `usage-tables.tsx`, `usage-chart.tsx`, `settings/usage-section.tsx`, `agents/agent-tree.tsx`, `tasks/task-detail.tsx`, `session/agent-details.tsx`, `session/timeline-row.tsx` (footer)
- Test: `usage-service.test.ts` (real Postgres), `usage-totals.test.tsx`, the footer test in `timeline-row.test.tsx`

**Interfaces:**
- Columns:
  - `cache_read_tokens` → `cached_input_tokens`;
  - `cache_write_tokens` nullable;
  - `reasoning_tokens integer` nullable (new);
  - `cost_usd` nullable.
- `usage.ts`: every summed row gets `costUsd: number | null` and `costComplete: boolean`. `costComplete` is false when any summed turn has a null cost. The SQL is `bool_and(cost_usd is not null)`, and the sum is `sum(cost_usd)`.
- Web: when `costComplete` is false, show the sum followed by the visible text "(Claude Code only)" (wrapping, not a tooltip); with no costed rows at all, "—". Tokens are always shown in the primary column. The turn footer shows "$x est." only when `costUsd !== null`, else "N tokens".

- [ ] **Step 1: Write the failing tests:**
  - `"a usage total over a turn without cost is marked incomplete"`: seed two turns, one with `cost_usd = null` → `{costUsd: <the other's>, costComplete: false}` (Review Focus 5).
  - `"an incomplete dollar total says Claude Code only"`: render `UsageTotals` with `costComplete:false` → `getByText(/\(Claude Code only\)/)`.
  - `"a turn without cost shows tokens in its footer"`.
- [ ] **Step 2: Run** `pnpm test:related apps/server/src/usage/usage-service.ts` and `pnpm --filter web test -- usage timeline-row` → FAIL.
- [ ] **Step 3: Implement** and generate the migration.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat!: turns record cached and reasoning tokens; a turn's cost may be unknown`.

---

### Task 8: The web model keys on operations

**Files:**
- Modify: `apps/web/src/features/session/rows.ts` (`textRowKey` :331, `SUBAGENT_TOOLS` :327, :400-575 pairing), `session-state.ts` (live handoff by `itemKey`), `display-passes.ts:32-60`, `activity.ts:25-118`, `activity-line.tsx`, `subagent-card.tsx:77-124`, `tool-call-row.tsx:12-18,36-73`, `timeline.tsx`, `row-menu.tsx`, `api.ts`, `apps/web/src/test/session-fixtures.ts`, `apps/web/src/test/fixtures/stream/*.frames.json` (regenerated through the server's frame builder, or edited field by field)
- Test: `rows.test.ts`, `display-passes.test.ts`, `activity.test.ts`, `subagent-card.test.tsx`

**Interfaces:**
- `ToolRow.call` is the `tool_call` event, and `ToolRow.result` the `tool_result`. Renderers read `call.args` and `result.detail`, never `call.input`, except the generic row (which shows native input) and "View raw".
- `rows.ts`: `textRowKey(itemKey) = \`t:${itemKey}\``. A subagent row is `call.args.op === "subagent"`. Async comes from `result.detail?.op === "subagent" && result.detail.async`, or a background task with that `callId`.
- `display-passes.ts`: `familyOf(args: ToolArgs): Family`, with `read` → "read", `shell` → "ran", `edit` → "edited", else "other". `pathOf` is `args.path` (read) or `args.files[0]?.path` (edit).
- `activity.ts`: verbs by op. The target is from `args` (`shell.description || shell.command` first line, read/edit path file name, search pattern, web query/url, mcp tool); live `toolInput.target` is used as is (the adapter computed it).
- Factory blocks: `isFactoryCall(e) = e.args.op === "mcp" && e.args.server === "factory"`, with the tool from `args.tool` (`send_message`, `spawn_agent`, `terminate_agent`).
- Composition (vercel-composition-patterns): keep the one `ToolCallRow` shell. Don't add per-op boolean props; the op selects the renderer object (Task 9).

- [ ] **Step 1: Update the fixtures and write the failing tests:**
  - `"rows nest a child under its parentCallId"`;
  - `"an Agent call is a subagent card because its op is subagent"`;
  - `"reads and commands fold into one group by family"` (`familyOf` over op);
  - `"a factory send_message call is its own block"`.

  Update each existing test's literals to the neutral fields: no behaviour change.
- [ ] **Step 2: Run** `pnpm --filter web test -- rows display-passes activity subagent-card` → FAIL.
- [ ] **Step 3: Implement.** Memoise derived row data as today. Don't introduce new effects: derive during render (react-best-practices `rerender-derived-state`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `refactor(web): the session model keys on operations and neutral ids`.

---

### Task 9: Renderers by op, and the quiet rows

**Files:**
- Modify: `apps/web/src/features/session/tools/index.ts` (registry by op), `bash.tsx` (→ shell: `args.command/description`, `detail.stderr` in its own plate, no splitting), `diff.tsx` (`detail.files[].hunks`; create stat from `change:"create"` and hunk line count; `partial`), `read.tsx` (`detail.lines`), `search.tsx` (`detail.result`), `web.tsx` (`args.query/url`), `todo.tsx` (`args.steps`, and `plan_updated.steps` through the same component), `mcp.tsx`/`mcp-name.tsx` (`args.server/tool`), `factory.tsx`, `generic.tsx`, `test-row.tsx`
- Create: `apps/web/src/features/session/quiet-rows.tsx` (+ `quiet-rows.test.tsx`)
- Modify: `rows.ts` (row kinds `notice`, `retrying`, `waiting`, `plan`; merging), `timeline-row.tsx` (renders them)
- Test: each renderer's existing test, with literals updated; the new quiet-row tests

**Interfaces:**
- `rendererFor(args: ToolArgs): ToolRenderer`. A `Record<Op, ToolRenderer>`, with `mcp` choosing `factoryRenderer` when `args.server === "factory"` and `other` → `genericRenderer`. A renderer whose `detail` is absent falls back to the generic summary, as `diff.tsx` does today without meta.
- Quiet rows (§17.5):
  - **`RetryingRow`:** consecutive `retrying` events in a turn collapse into one row updated in place, "Retrying (2/5)…", with no animation. When a non-retrying event follows, the row reads "Retried 2 times · 19:32" (the time of the last retry, in the repeated-failures merge format already used in `timeline-row.tsx`).
  - **`WaitingRow`:** static text, "Waiting on subagents" or "Sleeping 30s" (`durationMs` formatted with the existing duration helper).
  - **`NoticeRow`:**
    - The text is muted, at least 32px high, wraps and never truncates. `level:"warning"` pairs the warning icon with the word "Warning".
    - A disclosure shows `payload` as untrusted text: mono, `white-space: pre-wrap`, bidi and control characters made visible with the existing untrusted-text helper (grep `untrusted` in `apps/web/src/components`).
    - The ⋯ menu has Copy text and View raw.
    - Identical consecutive notices (same `nativeType` and `text`) merge into "3 times · last 19:32".
- No tooth or spinner on any quiet row.

- [ ] **Step 1: Write the failing tests:**
  - `"three retries then text show one row: Retried 3 times"`, by role and text.
  - `"retrying shows the live count while retrying"` → "Retrying (2/5)…".
  - `"a sleeping agent shows Sleeping 30s"`.
  - `"identical notices merge with a count"` → "2 times · last …" (Review Focus 3).
  - `"a notice payload shows control characters visibly"`: a payload with `‮` renders the visible marker, not the raw override.
  - `"a shell row shows stderr in its own plate without splitting the output"`: `detail.stderr:"boom"`, `text:"out"` → two plates.
  - `"a create diff counts its lines from hunks"` → "created · 3 lines".
  - `"a Read row numbers lines from detail"`.
  - `"a Grep row with no parsed result shows the raw text"` (Review Focus 2).
- [ ] **Step 2: Run** `pnpm --filter web test -- tools quiet-rows timeline-row` → FAIL.
- [ ] **Step 3: Implement.** Renderers are module constants (stable identity). Quiet rows are plain components with no effects.
- [ ] **Step 4: Run** → PASS. Then `pnpm typecheck` → green across the workspace (first time since Task 1).
- [ ] **Step 5: Commit** `feat(web): renderers by operation; notice, retrying and waiting rows`.

---

### Task 10: Parity goldens, the grep check, and the full suite

**Files:**
- Modify: the PR 2 parity golden test `apps/web/src/test/parity.test.tsx`, its inputs `apps/web/src/test/parity/inputs/*.json` (regenerated with `pnpm parity:inputs` through the new mapper) and its goldens `apps/web/src/test/parity/goldens/*.txt`. Only the goldens of fixtures that contain `api_retry` change, by the added retry row.
- Modify: `README.md` / `AGENTS.md` only if they describe the event schema (grep `tool_use_result\|structuredPatch\|toolUseId` in `docs/` and root md).

- [ ] **Step 1: Run** the parity golden test → expect FAIL **only** for fixtures with `system/api_retry` (`error-invalid-oauth-token.jsonl` and any other found by `grep -l api_retry packages/harness/fixtures/*.jsonl`).
- [ ] **Step 2: Inspect each failing golden's diff.** The only allowed difference is one added "Retried N times · …" row. Any other difference is a bug: fix it in Tasks 3–9, never by updating the golden.
- [ ] **Step 3: Update** those goldens (`-u`), and commit them with the diff quoted in the commit body.
- [ ] **Step 4: Run** the Global Constraints grep (no Claude tool names outside tests in `apps/web/src`) → no output. Run `grep -rn "tool-meta\|toolMetaOf\|structuredPatch" apps packages --include='*.ts' --include='*.tsx' | grep -v fixtures` → only the Claude adapter (`claude/ops.ts`).
- [ ] **Step 5: Run** `pnpm test` (the full suite, one heavy job) → PASS, then `pnpm lint` → clean.
- [ ] **Step 5b: Real Claude Code session on the built app.** Token rules (Or, 2026-11-30): the real Claude Code OAuth token is the file `/home/ubuntu/.open-factory-oauth-token`. Use it **only by path**: read it into a credential of a throwaway test factory (own `PORT`, never 3000/3001; own `FACTORY_HOME`; own Postgres on port 5445, never :5432). Never print it, `cat` it to a terminal, or copy it into the repo, logs, fixtures or screenshots. Keep the session short: a hello and one tool call. One heavy job at a time (the full suite, the build and the browser don't overlap). Same check as PR 2's Step 3b (a hello, then one shell command and one file edit), now through the neutral event model: the Session view shows the text, the shell row and the diff exactly as PR 2's screenshot (compare side by side). The new persisted events in that run (`tool_call` with `args.op`, clean `tool_result.text`) are inspected in the DB, never with the token in view. Note it in the PR body.
- [ ] **Step 6: Commit** `test: Claude Code parity goldens hold through the neutral event model (retry rows added)`.

---

## Notes for the executor

- The Codex fixtures (`.worktrees/harness-fixtures/main.jsonl`, untracked; PR 4 commits them) were checked against these kinds:
  - `agentMessage` → `assistant_text {itemKey: item.id}`;
  - `commandExecution` → `tool_call {args.op:"shell"|"read"|"search"}` + `tool_result {detail.op:"shell", exitCode}`;
  - `fileChange` → `edit` with hunks (raw content for `add`, bare hunks for `update`);
  - `subAgentActivity` → `subagent`;
  - `collabAgentToolCall{wait}` → `waiting {reason:"subagents"}`;
  - `turn/plan/updated` → `plan_updated`;
  - `error{willRetry}` → `retrying`;
  - `thread/tokenUsage/updated` → `usage` with `cachedInputTokens`, `reasoningTokens` and `costUsd: null`.

  Nothing in this PR emits them. Don't add Codex code here.
- Out of scope (later PRs): Codex mapping (PR 4), the capability gating of popovers (PR 2 already did it), and the MCP `_meta` key for Codex calls (PR 4 decides how a Codex `send_message` links to its call).
