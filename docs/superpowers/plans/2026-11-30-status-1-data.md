# Status PR 1: Data and Status — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents get a `waiting` status, and Working covers background agent-like tasks after the turn. Every live background task is classified (agent, shell, monitor, other) and carries the details the UI and agent tools need. The web reads the new data with the new wording and the Waiting mark.

**Architecture:** `packages/shared/src/background.ts` owns the classification and the wording: `taskKind`, `backgroundCounts`, `monitorEnd` and `redactWsUrl`. A new server class `BackgroundTasks` (apps/server/src/agents/background-tasks.ts) replaces the runtime's `liveTasks` map and `taskToolUse` join. It joins tool calls to `background_task_started` (the Monitor join), keeps the live set, and produces the `background` view and the one-shot `ended` list. `AgentRuntime` delegates to it, feeds `statusOf`, and re-publishes `agent_status` (throttled to 500 ms) when a background subagent's progress changes. `waitingOn` is deleted everywhere.

**Tech Stack:** TypeScript, Zod (`@open-factory/shared`), Fastify server, Vitest with real Postgres (server tests), React 19 + Testing Library (web), Biome.

**Spec:** `docs/superpowers/specs/2026-11-30-agent-status-design.md`, §2, §3, §2.3 (send_command, Task 15b), §5.1 wording, §5.5, §4.3 (the Waiting mark) and §9. PR 2 (`2026-11-30-status-2-ui.md`) does the tooth, the popover, the row component, Agent details and DESIGN.md.

## Global Constraints

- **No backward compatibility:** `waitingOnSchema`, `WaitingOn`, `waitingOn` (AgentSummary, the `agent_status` frame, `runtimes.ts`'s default, `AgentRuntime.waitingOn()`), `LiveTask`, `liveTasks` and `taskToolUse` are deleted, not aliased. The journal key `monitors` becomes `ambient`, with no reading of the old key. There is no DB migration: `agents.status` is text, and `runtimeJournal` is jsonb typed in TS only.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "…"`, **no Co-Authored-By trailer**, one commit per task. Check with `git log -1 --format='%an <%ae>%n%B'`.
- **Precedence (exact):** `terminated > errored (not attempting) > working > rate_limited > queued > waiting > idle > hibernated`.
- **Kind table (exact):**
  - `agent`: `local_agent`, `local_workflow`, `in_process_teammate`, `remote_agent`.
  - `monitor`: `local_bash` whose tool is `Monitor`, plus `monitor_mcp` and `monitor_ws`.
  - `shell`: `local_bash` with any other or unknown tool.
  - `other`: `mcp_task` and anything else.
- **Nouns and order:** subagent/subagents, shell/shells, monitor/monitors, task/tasks, in the order agent, shell, monitor, other. Kinds with zero tasks are skipped, joined by `", "`.
- **Monitor end:** `persistent === true` gives `{ persistent: true }`. Otherwise `endsBy = startedAt + min(timeout_ms ?? 300000, 3600000)`.
- **ws URL redaction:** keep the scheme, host and path. Drop `user:pass@`, the query and the fragment.
- **Never put a command, description or URL in an agent-facing field** (`list_peers`, `send_message`'s result).
- **Exact copy:**
  - Header: `Waiting on 2 shells, 1 monitor · since 14:02`, and `2 subagents in background · since 14:02` (no "Working ·").
  - Sidebar notes: `Waiting on 2 shells` / `Waiting on 3 tasks`, and `2 subagents in background` / `3 tasks in background`.
  - Label: `Waiting`.
  - Announcement: `${name} is waiting`.
  - `TASKS_STOPPED`: `Your background tasks stopped with the restart; start again any you still need.`
- **Tests:** follow AGENTS.md (no existence-only tests, one behaviour per test). Run the tests each task names with `pnpm vitest run <path>`, then `pnpm test:fast` before the last commit.

## Review Focus

1. **`background_tasks` arrives before `background_task_started` for the same task** (Claude doesn't order them). Expected: the task shows as a shell at once, then becomes a monitor when the started event lands, keeping its first `startedAt` only if the started event has none earlier. Test in Task 4.
2. **A started event whose tool call was never seen** (the tool call was in an earlier process, or the id is missing). Expected: the kind comes from `taskType` alone, there's no command and no `eventSeq`, and nothing throws. Test in Task 4.
3. **A ws Monitor URL with credentials and a token query** (`wss://u:p@h/x?token=s#f`). Expected: `wss://h/x` is stored, and the flag `redacted: true` lets the UI say "(query hidden)". Test in Task 1.
4. **A subagent emitting progress 20 times a second.** Expected: at most 2 `agent_status` frames a second for that agent, and none when the counters are unchanged. Test in Task 5.
5. **An agent with only crons, or only ambient tasks.** Expected: `idle`, no `background` field in `list_peers`, and the sidebar note is the crons note. Tests in Task 2 (statusOf) and Task 7 (list_peers).

## File map

| Area | Files |
|---|---|
| Shared | Create `packages/shared/src/background.ts` (+ `background.test.ts`). Modify `agents.ts` (schemas), `status.ts` (+ test), `ws.ts` (frame), `events.ts` (event fields), `index.ts` (export) |
| Harness | `packages/harness/src/claude/mapper.ts` (+ `mapper.test.ts`) |
| Server | Create `apps/server/src/agents/background-tasks.ts` (+ `background-tasks.test.ts`). Modify `agent-runtime.ts`, `live-state.ts`, `runtimes.ts`, `notices.ts`, `testing/fake-driver.ts`, `supervisor/reconcile.ts`, `packages/db/src/schema/agents.ts` (journal type), `mcp/tools/list-peers.ts`, `mcp/tools/send-command.ts`, `messaging/router.ts`, `app.ts` (deps) |
| Web | `features/agents/status-frames.ts`, `features/session/live-line.tsx`, `features/agents/agent-tree.tsx`, `features/session/agent-details.tsx`, `features/session/crons-popover.tsx`, `features/session/status-badge.tsx`, `components/agent-avatar.tsx`, `styles.css` |

---

### Task 1: Shared background model and wording

**Files:**
- Create: `packages/shared/src/background.ts`, `packages/shared/src/background.test.ts`
- Modify: `packages/shared/src/agents.ts:39-43,123` (delete `waitingOnSchema`, add `backgroundSchema`), `packages/shared/src/ws.ts:29` (frame field), `packages/shared/src/index.ts`

**Interfaces:**
- Produces (all in `background.ts`, exported from the package):
  - `type TaskKind = "agent" | "shell" | "monitor" | "other"`
  - `taskKind(taskType: string, toolName: string | undefined): TaskKind`
  - `backgroundTaskSchema` / `BackgroundTask`: `{ taskId: string; kind: TaskKind; description: string; startedAt: string; toolUseId?: string; eventSeq?: number; command?: string; commandRedacted?: true; persistent?: true; endsBy?: string; subagentType?: string; progress?: { toolUses: number; tokens: number; lastTool?: string } }`
  - `backgroundSchema` / `Background`: `{ tasks: BackgroundTask[]; crons: number }`
  - `taskEndedSchema` / `TaskEnded`: `{ taskId: string; outcome: "completed" | "failed" | "stopped"; at: string }`
  - `taskOutcome(claudeStatus: string): TaskEnded["outcome"]` (`completed` → completed, `failed` → failed, `killed` or `stopped` → stopped, anything else → completed)
  - `backgroundCounts(tasks: readonly Pick<BackgroundTask, "kind">[]): string`, e.g. `"2 subagents, 1 shell, 1 monitor, 3 tasks"`
  - `backgroundNoun(tasks: readonly Pick<BackgroundTask, "kind">[]): string`: one kind gives `"2 shells"`; mixed kinds give `"3 tasks"`
  - `monitorEnd(input: { persistent?: unknown; timeout_ms?: unknown }, startedAt: number): { persistent: true } | { endsBy: string }`
  - `redactWsUrl(url: string): { url: string; redacted: boolean }`
- `AgentSummary.background` (default `{ tasks: [], crons: 0 }`) replaces `waitingOn`. The `agent_status` frame gets `background: backgroundSchema.optional()` and `ended: z.array(taskEndedSchema).optional()`.

- [ ] **Step 1: Write the failing tests** in `background.test.ts`:
  - `test.each` over the kind table: `taskKind("local_bash","Monitor")` → `monitor`; `("local_bash","Bash")` and `("local_bash", undefined)` → `shell`; `("monitor_ws", undefined)` → `monitor`; `("remote_agent", undefined)` → `agent`; `("mcp_task", undefined)` and `("future_type", "Bash")` → `other`.
  - `backgroundCounts` of kinds `[shell, agent, monitor, shell, other]` → `"1 subagent, 2 shells, 1 monitor, 1 task"`; `[]` → `""`.
  - `backgroundNoun([shell, shell])` → `"2 shells"`; `backgroundNoun([shell, monitor, agent])` → `"3 tasks"`; `backgroundNoun([agent])` → `"1 subagent"`.
  - `monitorEnd({ persistent: true, timeout_ms: 5000 }, t)` → `{ persistent: true }`; `monitorEnd({}, t)` → `endsBy` = t + 300000; `monitorEnd({ timeout_ms: 7_200_000 }, t)` → t + 3600000; `monitorEnd({ timeout_ms: "x" }, t)` → t + 300000.
  - `redactWsUrl("wss://u:p@h.io/x/y?token=s#f")` → `{ url: "wss://h.io/x/y", redacted: true }`; `redactWsUrl("wss://h.io/x")` → `{ url: "wss://h.io/x", redacted: false }`; an unparsable string → `{ url: "", redacted: true }` (never echo it).
  - `taskOutcome("killed")` → `"stopped"`; `taskOutcome("weird")` → `"completed"`.
- [ ] **Step 2: Run** `pnpm vitest run packages/shared/src/background.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `background.ts`.** Replace `waitingOnSchema` in `agents.ts` with `backgroundSchema` (field `background`), update `ws.ts`, export from `index.ts`. `redactWsUrl` uses `new URL()`; `redacted` is true when username, password, search or hash was non-empty.
- [ ] **Step 4: Run** the same test, plus `pnpm --filter @open-factory/shared exec tsc --noEmit`. Expected: the tests PASS. Type errors in other packages are expected until Tasks 4-8; shared itself compiles.
- [ ] **Step 5: Commit** `feat(shared): background task kinds, counts and the background field`.

### Task 2: `waiting` in statusOf

**Files:**
- Modify: `packages/shared/src/agents.ts:18-26` (enum), `packages/shared/src/status.ts`, `packages/shared/src/status.test.ts`

**Interfaces:**
- Produces: `StatusInputs` gains `agentTasks: boolean` (a live, non-ambient agent-kind task, not awaited while a turn is open) and `otherTasks: boolean` (a live, non-ambient task of kind shell, monitor or other, not awaited while a turn is open). `statusOf` returns `"waiting"`.

- [ ] **Step 1: Add cases to the existing `test.each`** in `status.test.ts` (add the two fields to `base` as false):
  - `["background subagent", { processRunning: true, agentTasks: true }, "working"]`
  - `["background subagent beats paused", { processRunning: true, agentTasks: true, credentialPaused: true }, "working"]`
  - `["shell only", { processRunning: true, otherTasks: true }, "waiting"]`
  - `["shell + paused", { processRunning: true, otherTasks: true, credentialPaused: true }, "rate_limited"]`
  - `["shell + queued wake", { processRunning: true, otherTasks: true, queuedWake: true }, "queued"]`
  - `["shell, no process", { otherTasks: true }, "hibernated"]`
  - `["subagent and shell", { processRunning: true, agentTasks: true, otherTasks: true }, "working"]`
  - `["errored with tasks", { errored: true, processRunning: true, otherTasks: true }, "errored"]`
- [ ] **Step 2: Run** `pnpm vitest run packages/shared/src/status.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `"waiting"` to `agentStatusSchema`. In `statusOf`, `working` becomes `i.working || (i.processRunning && i.agentTasks)`. Insert `if (i.processRunning && i.otherTasks) return "waiting";` after the `attempting` line and before `idle`.
- [ ] **Step 4: Run** the test again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(shared): waiting status; background subagents keep an agent working`.

### Task 3: Mapper keeps subagent_type and awaited

**Files:**
- Modify: `packages/shared/src/events.ts:43-70`, `packages/harness/src/claude/mapper.ts:194-206,249-258`, `packages/harness/src/claude/mapper.test.ts`

**Interfaces:**
- Produces: `background_task_started` gains `subagentType?: string`. Each `background_tasks` task gains `awaited?: boolean`.

- [ ] **Step 1: Write failing tests** in `mapper.test.ts`, next to the existing task tests:
  - A `task_started` with `is_backgrounded: true, subagent_type: "Explore"` maps to an event with `subagentType: "Explore"`.
  - A `background_tasks_changed` entry with `awaited: true` maps with `awaited: true`. One without the field has no `awaited` key.
- [ ] **Step 2: Run** `pnpm vitest run packages/harness/src/claude/mapper.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the two optional fields in the event schemas and the mapper, following the `ambient` pattern (only when the source has the right type).
- [ ] **Step 4: Run** the test again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(harness): keep a background task's subagent type and awaited flag`.

### Task 4: `BackgroundTasks`, the server's live task model

**Files:**
- Create: `apps/server/src/agents/background-tasks.ts`, `apps/server/src/agents/background-tasks.test.ts`

**Interfaces:**
- Consumes: Task 1 (`taskKind`, `monitorEnd`, `redactWsUrl`, `taskOutcome`, `BackgroundTask`, `TaskEnded`), Task 3 event fields.
- Produces: `class BackgroundTasks` with:
  - `toolCall(e: { toolUseId: string; name: string; input: unknown }, seq: number): void`. It remembers only `Bash`, `Monitor`, `Agent` and `Task` calls: name, seq, `command` (Bash `input.command`, Monitor `input.command` or redacted `input.ws.url`), Monitor `{ persistent, timeout_ms }`, and Agent `input.subagent_type`. The map is capped at 200 entries (oldest dropped).
  - `endTurn(): void`, which clears unclaimed tool calls.
  - `started(e: BackgroundTaskStartedEvent, now: number): void`, which claims the tool call by `toolUseId` and stores kind, details and `startedAt = now`.
  - `set(tasks: BackgroundTasksEvent["tasks"], now: number): void`, which replaces the live set. Known tasks keep their details and `startedAt`; new ones get `startedAt = now` and a kind from `taskType` alone (upgraded by a later `started`).
  - `finished(e: { taskId: string; status: string }, now: number): string | undefined`. It queues a `TaskEnded` and returns the task's `toolUseId` (so the runtime can end the subagent's live line, replacing `taskToolUse`).
  - `takeEnded(): TaskEnded[]`, which returns and clears the queue.
  - `view(progressOf: (toolUseId: string) => SubagentProgress | undefined): BackgroundTask[]`: the live tasks that are not ambient, and not awaited while the turn is open (`turnOpen` is passed in: `view(progressOf, turnOpen)`; after the turn ends, a still-live awaited task is an ordinary background task of its kind), oldest first (stable), with `progress` for agent kinds.
  - `agentTasks(turnOpen: boolean): boolean` and `otherTasks(turnOpen: boolean): boolean` (the statusOf inputs; awaited tasks are left out only while `turnOpen`), `isAgentToolUse(toolUseId: string): boolean`, `ambientLive(): boolean`, `nonAmbient(): number` (counts awaited too, as `busy()` does today), `size: number`, `clear(): void`.

- [ ] **Step 1: Write failing tests** (pure, no DB):
  - "a Monitor call then its started event make a monitor with its command, seq and end". `toolCall({toolUseId:"u1",name:"Monitor",input:{command:"tail -f x",timeout_ms:60000}}, 42)`, `started({taskId:"t1",toolUseId:"u1",taskType:"local_bash",description:"watch"}, T)`, `set([{taskId:"t1",taskType:"local_bash"}], T)`. Expect `view()` = `[{ taskId:"t1", kind:"monitor", description:"watch", startedAt: iso(T), toolUseId:"u1", eventSeq:42, command:"tail -f x", endsBy: iso(T+60000) }]`.
  - "a set before the started event shows a shell, then upgrades to a monitor": the order is set, then toolCall and started; check kind `shell` after the set and `monitor` after started, with `startedAt` the set's time.
  - "a started event with no known tool call classifies by task type": kind `shell`, no `command` or `eventSeq`.
  - "a ws monitor stores the redacted URL and the redacted flag".
  - "ambient tasks are left out of the view and the status inputs, and awaited ones only while the turn is open; both count toward nonAmbient (awaited)": `nonAmbient()` counts the awaited one and not the ambient one; `ambientLive()` is true.
  - "finished queues the outcome once": `finished({taskId:"t1",status:"killed"}, T2)`, then `takeEnded()` → `[{taskId:"t1",outcome:"stopped",at:iso(T2)}]`, and a second `takeEnded()` → `[]`.
  - "an agent task carries its progress from the lookup".
  - "endTurn drops unclaimed tool calls": a started after `endTurn()` has no command.
- [ ] **Step 2: Run** `pnpm vitest run apps/server/src/agents/background-tasks.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the class. It's plain maps, no timers or I/O.
- [ ] **Step 4: Run** the test again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): BackgroundTasks joins tool calls to background tasks`.

### Task 5: Runtime wiring: status, the background field, progress and ended

**Files:**
- Modify: `apps/server/src/agents/agent-runtime.ts`: `LiveTask` (:476), `liveTasks` (:691), `taskToolUse` (:695), `live()` (:2195-2250), `waitingOn()` (:2268-2280, deleted), `busy()` (:2283), `status()` (:2431-2447), `publishStatus()` (:2565), `endSubagentLive` (:3176-3188), the `background_tasks` / `background_task_started` / `background_task_finished` / `turn_end` cases (:3340-3420), the journal builder (:4060), `nonAmbient()` (:4071), the snapshot timer (:4282), clears at :2881 and :3529
- Modify: `apps/server/src/agents/live-state.ts` (add `progressOf`), `apps/server/src/agents/runtimes.ts:555`, `apps/server/src/agents/testing/fake-driver.ts` (`ev.background` gains `taskType`/`awaited` overrides; add `ev.taskStarted(taskId, { toolUseId, taskType, subagentType })` and `ev.toolCall(toolUseId, name, input)` if absent)
- Test: `apps/server/src/agents/agent-runtime.warm.test.ts` (rewrite the `waitingOn` tests at :93 and :142 onto `live().background`), `apps/server/src/agents/agent-runtime.live.test.ts` (progress throttle), `apps/server/src/agents/runtimes.test.ts`, `apps/server/src/ws/ws.test.ts`

**Interfaces:**
- Consumes: Task 4 `BackgroundTasks`, Task 2 `StatusInputs`.
- Produces:
  - `AgentRuntime.live().background: Background` replaces `waitingOn`, and `AgentRuntime.background(): Background` replaces `waitingOn()`.
  - `publishStatus()` adds `ended` (from `takeEnded()`) when it isn't empty.
  - `LiveState.progressOf(toolUseId: string): SubagentProgress | undefined`.
  - `LiveState` takes an optional `onProgress?: (toolUseId: string) => void` constructor callback, which `apply` calls for each accepted `subagent_progress`.

- [ ] **Step 1: Write the failing runtime tests:**
  - warm.test: "a background shell after the turn makes the agent waiting and live().background lists it" (`ev.background([{ taskId:"t", description:"build" }])` → `rt.live().status === "waiting"`, with `background.tasks[0]` matching `{ taskId:"t", kind:"shell", description:"build" }`).
  - warm.test: "a background subagent after the turn keeps the agent working" (`taskType:"local_agent"` → `"working"`, and `busy()` is true).
  - warm.test: "an awaited subagent is listed only after its turn ends": during the open turn `background.tasks` is `[]`, and the status is `"working"` from the turn. After `turn_end`, with the awaited task still live, it's listed as an agent-kind task, and the status stays `"working"` (owner-proxy plan review: Idle beside a running subagent is the dishonest state this task removes). If the builder finds that Claude can't keep an awaited task live past turn_end, drop this test instead of pinning another state.
  - Keep the existing ambient test, renamed "an ambient task doesn't block; background excludes it", asserting `live().background`.
  - Rewrite the startedAt/journal test onto `background()`. The journal assertions are unchanged (tasks keep `{ taskId, description }`).
  - live.test: "background subagent progress re-publishes agent_status at most twice a second". Use fake timers: start an Agent tool call and its background task, end the turn, emit 10 `subagent_progress` lines with rising `toolUses` over 1 s, and count the `agent_status` frames on the bus. Expect ≤ 2 progress-driven frames, with the last carrying the final `toolUses`. Then emit an unchanged progress and expect no new frame.
  - live.test: "a finished background task's outcome rides once on the next agent_status". Emit `ev.taskFinished("t")` with status `failed`, and expect the next frame's `ended` to be `[{ taskId:"t", outcome:"failed", at }]` and the frame after it to have no `ended`.
- [ ] **Step 2: Run** `pnpm vitest run apps/server/src/agents/agent-runtime.warm.test.ts apps/server/src/agents/agent-runtime.live.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement:**
  - Replace `liveTasks` and `taskToolUse` with `private readonly bg = new BackgroundTasks()`.
  - `endSubagentLive`: on a stored `tool_call`, call `bg.toolCall(e, dto.seq)`. Pass the dto from `append` (the `afterPublish` site already has it; add a `dto` parameter to `endSubagentLive`). On `background_task_finished`, use `bg.finished(...)`'s returned `toolUseId` to `finishSubagent`.
  - `background_task_started` calls `bg.started`, and `background_tasks` calls `bg.set`. `turn_end` calls `bg.endTurn()`. The two clear sites call `bg.clear()`.
  - In `status()`, pass `agentTasks: bg.agentTasks()` and `otherTasks: bg.otherTasks()`.
  - `background()` returns `{ tasks: bg.view((id) => this.liveState.progressOf(id)), crons: this.crons.size }`.
  - `nonAmbient()` delegates to `bg.nonAmbient()`. The snapshot timer uses `bg.size`.
  - Progress: the `LiveState` `onProgress` callback, when `bg.isAgentToolUse(id)`, arms a single trailing 500 ms timer that runs `publishStatus()` (its JSON dedup drops unchanged frames). The timer is cleared in the same places the live state is reset.
  - `publishStatus()`: `const ended = this.bg.takeEnded();` then publish `{ ...this.statusFrame(), ...(ended.length ? { ended } : {}) }`. Compare the dedup JSON without `ended`, so a frame carrying `ended` always goes out. Make sure the `background_task_finished` case ends in a `publishStatus()` (it does if the job end publishes; otherwise call it).
  - In `runtimes.ts:555`, set `background: { tasks: [], crons: 0 }`.
- [ ] **Step 4: Run** the two runtime tests, plus `pnpm vitest run apps/server/src/agents/runtimes.test.ts apps/server/src/ws/ws.test.ts apps/server/src/agents/agent-runtime.crons.test.ts apps/server/src/agents/agent-runtime.lifecycle.test.ts` (fix `waitingOn` → `background` in their assertions). Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): background tasks drive working/waiting; status carries background and ended`.

### Task 6: Task 15b's "monitor" means ambient: rename and reword

**Files:**
- Modify: `apps/server/src/agents/notices.ts:24-29,60-114`, `apps/server/src/agents/agent-runtime.ts` (`journalMonitors`, `monitorsLive()`, `monitors:` arguments), `packages/db/src/schema/agents.ts:40-41`, `apps/server/src/supervisor/reconcile.ts:147-163`
- Test: `apps/server/src/agents/notices.test.ts:105-140`, `apps/server/src/supervisor/reconcile.test.ts:391`, `apps/server/src/agents/agent-runtime.restart-safety.test.ts:104`

**Interfaces:**
- Produces:
  - The notice functions' `monitors?: boolean` becomes `ambient?: boolean`.
  - The journal `monitors?: true` becomes `ambient?: true`.
  - The runtime's `monitorsLive()` becomes `bg.ambientLive()`, and `journalMonitors` becomes `journalAmbient`.
  - `TASKS_STOPPED` = `"Your background tasks stopped with the restart; start again any you still need."`

- [ ] **Step 1: Update the tests:** `notices.test.ts` expectations use `ambient: true` and the new `TASKS_STOPPED` text (the test compares to the constant, so add one assertion of the literal sentence in `turnCutOff({ ambient: true })`). `reconcile.test.ts` writes `ambient: true` to the journal.
- [ ] **Step 2: Run** `pnpm vitest run apps/server/src/agents/notices.test.ts apps/server/src/supervisor/reconcile.test.ts`. Expected: FAIL.
- [ ] **Step 3: Rename** across the listed files, including the doc comments ("an ambient task"; drop "(a monitor)").
- [ ] **Step 4: Run** the tests again, plus `agent-runtime.restart-safety.test.ts` and `agent-runtime.journal.test.ts`. Expected: PASS. `grep -rn "monitorsLive\|journalMonitors" apps packages` → nothing.
- [ ] **Step 5: Commit** `refactor(server): Task 15b's ambient tasks are called ambient, not monitors`.

### Task 7: Agent tools: the `background` field and send_command's note

**Files:**
- Modify: `apps/server/src/agents/runtimes.ts` (add `backgroundOf`), `apps/server/src/mcp/tools/list-peers.ts:18-61`, `apps/server/src/app.ts:405,851`, `apps/server/src/messaging/router.ts:40-50,529-590`, `apps/server/src/mcp/tools/send-command.ts:108-170`
- Test: `apps/server/src/mcp/server.test.ts` (list_peers, next to its existing cases), `apps/server/src/messaging/router.test.ts`, `apps/server/src/mcp/tools/send-command.test.ts`

**Interfaces:**
- Produces:
  - `Runtimes.backgroundOf(agent: Pick<AgentRecord,"id">): string | undefined`. For a loaded runtime whose status is `waiting`, or `working` with no open turn and listed tasks, it returns `backgroundCounts(background.tasks)`. Otherwise it returns `undefined`.
  - list_peers entries gain `background?: string`.
  - `RecipientResult` (agent) gains `recipient_background?: string`.
  - `noteFor`'s `idle: boolean` becomes `runsNow: boolean` = `!live.turnOpen && ["idle","waiting","working"].includes(live.status)`.

- [ ] **Step 1: Write failing tests:**
  - list_peers: "a peer waiting on a shell and a monitor shows its counts, never the command". The peer's runtime has a Bash task with command `rm -rf /tmp/secret` and a Monitor. Expect `status: "waiting"`, `background: "1 shell, 1 monitor"`, and that the serialized result doesn't contain `"rm -rf"`.
  - list_peers: "an idle peer kept only by crons has no background field".
  - router: "send_message to a waiting agent returns recipient_status waiting and recipient_background".
  - send-command: "a command to a waiting agent runs now" (the note is `"Runs now."`). Also "a command to an agent working only on background tasks runs now".
- [ ] **Step 2: Run** those test files. Expected: FAIL.
- [ ] **Step 3: Implement.** Thread `backgroundOf` through the deps the way `statusOf` is threaded (app.ts :405 and :851). The router sets `recipient_background` on both the live and the fallback paths (:536, :553, :575, :588) only when it's defined.
- [ ] **Step 4: Run** the tests again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): agent tools report background counts beside the status`.

### Task 8: Web reads `background`: wording, notes and the Waiting mark

**Files:**
- Modify: `apps/web/src/features/agents/status-frames.ts:66`, `apps/web/src/features/session/live-line.tsx:13-81`, `apps/web/src/features/agents/agent-tree.tsx:42-53`, `apps/web/src/features/session/agent-details.tsx:250-265`, `apps/web/src/features/session/crons-popover.tsx:33`, `apps/web/src/features/session/status-badge.tsx:5-17,40-60`, `apps/web/src/components/agent-avatar.tsx:100-175`, `apps/web/src/styles.css` (`--status-waiting` in both theme blocks, next to `--status-queued` :165 and its dark twin)
- Test: `apps/web/src/features/session/live-line.test.tsx`, `apps/web/src/test/agents-list.test.tsx`, `apps/web/src/features/session/status-badge.test.tsx`, `apps/web/src/test/agent-details.test.tsx`, `apps/web/src/features/session/crons-popover.test.tsx`, `apps/web/src/test/session-view.test.tsx`

**Interfaces:**
- Consumes: `Background`, `backgroundCounts` and `backgroundNoun` from Task 1.
- Produces:
  - `LiveFact.kind` `"waiting"` becomes `"tasks"`, with new fields `counts: string` and `since: string` (PR 2 renders them as separate spans and the button). `text` stays the joined string.
  - `StatusMark` draws `waiting`. `MARKED` includes `waiting`. `badgeFor` gives Waiting and Queued a 6px dot at every avatar size.

- [ ] **Step 1: Write failing tests:**
  - live-line.test:
    - "a waiting agent's fact counts its tasks with the oldest start": two shells and a monitor → `text === "Waiting on 2 shells, 1 monitor · since 14:02"`.
    - "an agent working on background tasks after the turn": `status:"working", turnOpen:false`, two agent tasks → `"2 subagents in background · since 14:02"`.
    - "during a turn there's no tasks fact": `turnOpen:true`, with tasks → `null` (when no crons).
    - "since past midnight uses the inbox format" → `"… · since yesterday 23:10"`.
    - "crons show only with no tasks".
    - Delete the old "+N" test.
  - agents-list.test: the notes `Waiting on 3 tasks` (mixed kinds), `2 subagents in background` (working, turn closed), and no note while working with a turn open.
  - status-badge.test: "waiting draws the half ring and reads Waiting". Assert `data-status-mark="waiting"` and the label, and `statusAnnouncement("dev","waiting")` → `"dev is waiting"`.
  - agent-avatar (in status-badge.test or the avatar's test): "a 16px avatar draws waiting and queued at 6px". Assert the mark's width style is 6.
- [ ] **Step 2: Run** `pnpm vitest run apps/web/src/features/session/live-line.test.tsx apps/web/src/test/agents-list.test.tsx apps/web/src/features/session/status-badge.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement:**
  - `liveFact`: when `background.tasks` is non-empty and `!agent.turnOpen`, show Waiting as `Waiting on ${backgroundCounts}` and Working as `${backgroundCounts} in background`. Since is `formatInboxTime(oldest startedAt, now)`, a fixed time.
  - `agentNote`: `Waiting on ${backgroundNoun}`, or `${backgroundNoun} in background` (working, turn closed).
  - Agent details keeps its existing row style over `background.tasks` for now (PR 2 replaces it).
  - `SHORT.waiting = "Waiting"`. `TOKEN_REST` is unchanged (it stays as the shape owner).
  - StatusMark `waiting`: an inline SVG of `size`, a circle with r = (size − 1.5)/2, `stroke-width` 1.5, `stroke: var(--status-waiting)`, no fill, plus a left half-disc path filled `var(--status-waiting)`. Don't use a gradient.
  - Add `--status-waiting: var(--success);` to the light and dark blocks.
- [ ] **Step 4: Run** the step 2 tests, plus `agent-details.test.tsx`, `crons-popover.test.tsx` and `session-view.test.tsx` (update their `waitingOn` fixtures to `background`). Then `pnpm typecheck` and `pnpm lint`, and finally `pnpm test:fast`. Expected: all PASS. `grep -rn "waitingOn\|WaitingOn" apps packages --include='*.ts' --include='*.tsx'` → nothing.
- [ ] **Step 5: Commit** `feat(web): waiting status, background counts in the header and sidebar`.

### Task 9: PR checks and measurement

- [ ] **Step 1:** Run the full `pnpm test`, plus `pnpm typecheck` and `pnpm lint`. Expected: green.
- [ ] **Step 2: Measure** (spec §3.2). In `agent-runtime.live.test.ts`, temporarily log or measure, then remove: three background subagents emitting progress every 100 ms for 10 s. Record the average `agent_status` frame bytes and frames per second for that agent in the PR body. Don't commit the measurement code.
- [ ] **Step 3: PR body.** Include the reset step (none needed beyond a redeploy: journals with the old `monitors` key are ignored by design), the measurement, and the spec's §11 and §12 lists for Or.
