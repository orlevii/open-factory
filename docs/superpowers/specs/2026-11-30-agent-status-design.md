# Agent status: working, waiting, idle

Task T-6. The status follows token spend, and the orange tooth means only "working". Or made the product decisions on 2026-11-29. This spec turns them into a buildable design and records the gaps settled with the owner-proxy. The decision log is in the decision issue.

Stacked on the profiles-and-kits stack after PR 5 (fast create), so it ships in the same breaking deploy. No backward compatibility: no shims, aliases or old/new branches. `waitingOn` is replaced, not extended.

## 1. Why

- **Idle while work is running.** Today the badge follows only the turn. An agent whose turn ended but which has a background shell, a monitor or an async subagent shows Idle, even though that task will wake it. The header line shows the first task's raw description (for a shell, the command) with "+N", so Or saw a developer marked Idle with `until grep -q '^exit ' /tmp/…` and couldn't tell it was waiting.
- **The tooth means two things**: the selected nav row and the `working` status. On an agent row you can't tell selected from working.

Success: a glance at any badge, header, sidebar row or `list_peers` line tells you whether the agent is spending tokens (Working), will wake on its own without spending (Waiting), or is at rest (Idle). And you can open "what is it waiting on" in one click.

### Goals
- Add a `waiting` status, and make `working` cover agent-like background tasks after the turn.
- Make the tooth mean only working, and animate it gently.
- Add a background-tasks popover, Agent details → Now rows and Session deep links built from one row component.
- Use the same counts wording in the UI and the agent tools.

### Non-goals
- Stopping or killing background tasks from the UI (display only).
- Changing what holds hibernation, restarts or the warm timer (decision 1).
- A per-agent live subscription for the popover (decision 9: the named fallback only).

### Anti-goals
- Never show a raw command or URL where agents read status (`list_peers`, `recipient_status`): commands can hold paths or secrets.
- No ticking timers anywhere in this feature: "since" is a fixed time.
- No JS animation: the tooth animates only through CSS opacity or transform.

## 2. Status model

### 2.1 Task kinds

Each live background task gets a **kind**, decided once on the server by one shared function `taskKind(taskType, toolName)` in `packages/shared`:

| kind | When | Counts toward | Noun | Icon |
|---|---|---|---|---|
| `agent` | `task_type` is `local_agent`, `local_workflow`, `in_process_teammate` or `remote_agent` | Working | subagent / subagents | `Bot` |
| `monitor` | `local_bash` started by the **Monitor** tool, or `monitor_mcp`, or `monitor_ws` | Waiting | monitor / monitors | `Activity` |
| `shell` | `local_bash` started by any other tool (Bash), or with no known tool | Waiting | shell / shells | `SquareTerminal` |
| `other` | `mcp_task` and any unknown type | Waiting | task / tasks | `CircleDashed` |

My call: workflows, teammates and remote agents count as "subagents" in counts and wording. The owner's rule is "a subagent is real work happening", and a separate noun for each would add words to every line for rare types. Their rows still show their own subagent type.

**The Monitor join.** Claude Code reports Monitor tasks as `task_type: "local_bash"`. `background_tasks_changed` has no `tool_use_id`, but `task_started` (our `background_task_started`) does. The runtime remembers each `tool_call` of the current process by `toolUseId` (name, the input fields below, and the event's seq) until a `background_task_started` claims it or the turn ends. A started task looks up its tool call and stores the kind and details on its task entry. A task seen in a `background_tasks` set with no started event (or before one) is classified from `taskType` alone (`local_bash` → shell) and upgraded when the started event arrives.

**Ambient tasks** (Claude's `ambient: true`: skipTranscript tasks and ambient websocket monitors) **are left out entirely**, as today: they don't count toward Waiting or Working, and they don't hold hibernation, restarts or the warm timer (decision 1). An agent with only ambient tasks is Idle and can hibernate. Or's task text lists "websocket monitors" under Waiting; that holds for non-ambient ws monitors only. The reason is that a hibernate kills ambient tasks, so Waiting would promise a wake that may never come.

### 2.2 statusOf

`agentStatusSchema` gains `waiting`. `statusOf` (packages/shared/src/status.ts) stays the one owner of precedence (decision 3):

```
terminated > errored (not attempting) > working > rate_limited > queued > waiting > idle > hibernated
```

- `working` = today's inputs (turn open, starting, awaiting, compacting, raw input in flight) **or** a live non-ambient `agent`-kind task while the process runs.
- `rate_limited` and `queued` keep today's conditions.
- `waiting` = the process runs and a live non-ambient task of kind shell, monitor or other exists.
- `idle` = the process runs and nothing above applies. Crons don't count: an agent kept awake only by crons is Idle.

`StatusInputs` gains `agentTasks: boolean` and `otherTasks: boolean`. The status column in the DB is plain text and stores only resting states, so there's no migration.

### 2.3 Hibernation, restarts and busy()

These are unchanged. `busy()`, the restart hold and the warm timer already count every live non-ambient task, of any kind. Waiting and background-Working are only new names for states the supervisor already respects.

Two existing places change with the new statuses (my calls):
- **send_command's note** (mcp/tools/send-command.ts) said "Runs now." only for `status === "idle"`. It becomes "Runs now." whenever the process runs with no open turn and nothing queued: idle, waiting, or working only on background tasks. Otherwise a Waiting agent would wrongly get "Wakes @x to run it".
- **Task 15b's wording.** The code and the restart notice use "monitor" to mean an *ambient* task (`monitorsLive()`, `journalMonitors`, `TASKS_STOPPED`, comments in agent-runtime.ts and notices.ts). Now that a Monitor tool task is an ordinary non-ambient `monitor` kind, those names become "ambient" (`ambientLive()` and so on). `TASKS_STOPPED` reads: "Your background tasks stopped with the restart; start again any you still need."

## 3. Server data

### 3.1 The `background` field replaces `waitingOn`

`waitingOnSchema` and the `waitingOn` field (AgentSummary, the `agent_status` frame, `runtimes.ts`'s empty default) are deleted. In their place:

```ts
background: {
  tasks: BackgroundTask[];   // live non-ambient tasks, oldest first (by startedAt; ties keep event order)
  crons: number;             // live in-session crons, as today
}

BackgroundTask = {
  taskId: string;
  kind: "agent" | "shell" | "monitor" | "other";
  description: string;       // Claude's description, may be ""
  startedAt: string;         // ISO; the background_task_started time, else first seen in a set
  toolUseId?: string;        // the tool call that started it
  eventSeq?: number;         // that tool_call row's seq, for "View in session"
  command?: string;          // shell: Bash input.command; monitor: input.command or the redacted ws URL
  persistent?: true;         // monitor only: Monitor input.persistent === true ("Runs until stopped")
  endsBy?: string;           // monitor only, when not persistent: startedAt + min(timeout_ms ?? 300000, 3600000)
  subagentType?: string;     // agent only: Agent input.subagent_type, or task_started's subagent_type
  progress?: { toolUses: number; tokens: number; lastTool?: string };  // agent only, sampled
}
```

- **The command** is stored whole on the server and in the frame (the UI clamps it). It never goes into agent-facing fields (§3.4).
- **The ws URL is redacted** before it is stored: keep the scheme, host and path, and drop `user:pass@`, the query and the fragment (decision 2b). Show it as `wss://host/path`.
- **The Monitor end:** Claude Code 2.1.332 ships two Monitor input schemas behind a feature flag. The default one has `command` | `ws{url,protocols}`, `description` and `timeout_ms` (default 300000, capped at 1800000, or 600000 in some modes). The other adds `persistent: true` (no timeout) and caps at 3600000. One function, `monitorEnd(input, startedAt)`, applies the default and the cap. `persistent === true` gives `persistent: true` and no `endsBy`. Otherwise `endsBy` = start + min(timeout_ms ?? 300000, 3600000). Claude may end it sooner, so "Ends by" is a truthful latest time (decision 11, which supersedes decision 2).
- **subagent_type:** the mapper keeps `task_started.subagent_type` on `background_task_started` (today it drops it). It is used when the tool input has none.
- **LiveTask** (agent-runtime.ts) keeps `taskType`, `kind`, `awaited` and the fields above. The journal needs no new fields: no process survives a factory restart, and the journal exists only for the "work lost" notices.
- **Awaited subagents are not background** (my call). Claude lists a subagent the caller is blocked on with `awaited: true`. The mapper keeps `awaited`, and such tasks are left out of `background.tasks` and every count. The open turn already makes the agent Working. `busy()` keeps counting them as today.
- **A subagent's own background task** (`parent_task_id` set) counts under its own kind, e.g. "1 subagent, 1 shell" (my call). It's real work and can outlive the subagent.

### 3.2 Subagent progress, sampled (decision 9)

`LiveState` already holds each running subagent's `SubagentProgress` keyed by toolUseId, but today it reaches only Session subscribers through `live` frames. The runtime copies `toolUses`, `tokens` and `lastTool` into the matching `agent`-kind task (joined by `toolUseId`) and re-publishes `agent_status`:
- at most **twice a second per agent** (a trailing throttle of 500 ms),
- **only when a counter changed.**

The PR notes the measured frame size and rate with three busy background subagents. If it's heavy, the fallback is a per-agent subscription opened by the popover; it isn't built now.

### 3.3 Finish outcomes, once (decision 5)

No store. When a `background_task_finished` arrives, the next `agent_status` push carries it once:

```ts
ended?: { taskId: string; outcome: "completed" | "failed" | "stopped"; at: string }[]
```

It is never on AgentSummary or a REST read, and it isn't replayed. Claude's `status` maps to these: `completed`, `failed`, and `killed`/`stopped` → `stopped`; anything else → `completed`. An open popover applies it, and a closed one ignores it (§5.4).

### 3.4 Agent-facing status

Agents see the same counts as the UI, as typed fields (decisions 8 and 12):
- The status field stays the bare enum: `status` in `list_peers`, and `recipient_status` in send_message's result, on both the live and the fallback paths in messaging/router.ts. The web's "was idle" line under an outgoing message keeps keying on it.
- A sibling field **`background`** carries `backgroundCounts(tasks)`, e.g. `"2 shells, 1 monitor"` or `"2 subagents"`. It is present only when the agent is Waiting, or Working with no open turn and live tasks. In send_message's result it is `recipient_background`.
- An agent reads `"status":"waiting","background":"2 shells, 1 monitor"`. This is the task's `waiting (2 shells, 1 monitor)` as structured data, and only the formatting differs.
- It's counts only, never a description, command or URL. Any other agent tool that reports a peer's status uses the same pair.

### 3.5 The counts formatter

`backgroundCounts(tasks)` in `packages/shared` gives `"2 subagents, 1 shell, 1 monitor, 3 tasks"`: the kind order agent, shell, monitor, other, singular/plural nouns, and zero kinds skipped. A **mixed noun** variant (`"3 tasks"` when more than one kind is present, else `"2 shells"`) serves the sidebar note. Both the UI and the agent tools' `background` field use it, so the wording never drifts.

## 4. The tooth and the marks (UI)

### 4.1 Selection loses the tooth

Every nav row (Inbox, Tasks, Settings, agent rows, the collapsed icon rail) drops the `.of-tooth` for selection. A selected row keeps the `steel-hover` fill and medium weight. Today's sites are app-sidebar.tsx (two) and sidebar-tree.tsx (the selected-row teeth). The tooth beside a manager's working count stays, because that one means working.

### 4.2 The working tooth animates

- `.of-tooth` gains a 2s infinite loop. **Preferred: a light sweep up the 30° roof**: a pseudo-element highlight clipped to the tooth's shape, moving along the slope with `transform: translate` and fading with `opacity`, at low contrast (about +20% lightness at the peak).
- If the sweep can't be made to read as calm at 4×8px, the **alternative is a breathing fade**: opacity 1 → 0.55 → 1, ease-in-out. The builder shows both in the PR; Or picks in review.
- `@media (prefers-reduced-motion: reduce)` gives no animation: the tooth is still.
- It's pure CSS and compositor-only, with no JS, no per-instance timers, and no `will-change` beyond the pseudo-element.
- Every use of the tooth means working and animates: the status badge, the avatar's corner badge, a collapsed manager's working count, the subagent card's Running chip, the Chat's turn line and the Session activity line.

### 4.3 Waiting mark

- `--status-waiting: var(--success)` (light and dark).
- In `StatusMark`, `waiting` is a ring with a 1.25px stroke and its left half filled (a `linear-gradient(90deg, var(--status-waiting) 50%, transparent 50%)` fill inside the border), at the same `size` as the other dots: 8px in the badge, 4 or 6px as the avatar's corner badge. It's in `MARKED`, so it cuts the avatar hole. It has no motion beyond the existing 150ms colour transition.
- `statusLabel` gives "Waiting". The screen-reader announcement is "@dev is waiting".

## 5. The background tasks UI

### 5.1 Header line (`liveFact`)

The fact precedence is unchanged: terminated, errored, pulling, restart, then background tasks, then crons. The tasks fact is:
- **Waiting:** `Waiting on 2 shells, 1 monitor · since 14:02`.
- **Working with no open turn and live tasks:** `Working · 2 subagents in background · since 14:02` (all kinds counted, decision 6).
- **During a turn:** no tasks fact. The activity line is unchanged.
- **Since** is the oldest task's `startedAt`, as a fixed time in the inbox format (`14:02`, `yesterday 23:10`, `Mon 14:02`). There's no "+N" and never a description.
- **Crons:** "Kept awake by N crons" shows only when no tasks are live.
- **Layout:** the counts and the "· since …" are separate spans. A container query on the header line hides the since span first. Below 640px the line hides, as today.
- **The line is a text button** when it shows tasks (like the crons popover trigger) and opens the popover.

### 5.2 The trigger and container

- **The status badge** is a trigger whenever `background.tasks` isn't empty, at every width (decision 4). That keeps the popover reachable when "Restarts when idle" outranks the tasks line.
- **At 640px and up:** a Popover anchored to its trigger, scaling from the trigger's origin, 100ms in and 75ms out (`--ease-out`).
- **Below 640px:** a bottom Drawer.
- **Title:** "What @dev is waiting on" (Waiting) or "Running in background" (Working). Once every row has ended: "Nothing in flight now". With 10 or more tasks, the title repeats the counts (`Running in background · 12 tasks`).
- **Body:** the rows, scrolling within `min(24rem, 60svh)`.
- **Footer:** "Each one wakes @dev when it finishes. They stop if the process stops." With crons, add "Also kept awake by 2 crons."

### 5.3 The row (`BackgroundTaskRow`), one component

The layout is the icon, a title line, detail lines, and "since 14:02" right-aligned on the title line.
- **Shell:** the title is the description, or "Shell" when the description equals the command or is empty. The detail is the command in mono.
- **Monitor:** the title is the description, or "Monitor". The detail is the command or redacted URL in mono, then "Ends by 14:32" or "Runs until stopped" (persistent).
- **Agent:** the title is the description, and the detail is the subagent type. Then the live line `12 tool calls · 41k tokens · Reading x`, in the same wording and formatter as the subagent card. It updates from the sampled `progress` (≤2/s) and has no timer. Before the first progress arrives, the line is absent.
- **Other:** the description only (or "Task").
- **Mono lines** clamp to 2 lines with `overflow-wrap:anywhere`.
- **The row's ⋯ menu:** "Copy command" (shell and monitor) and "View in session" (when `eventSeq` is known).
- **View in session** navigates to `/agents/$ref/session?event=<eventSeq>`, the Session's existing jump with the arrival tint (decision 10). In the Session itself, it's the same route with the new search param.
- **Ended state** (only while the container stays open): the "since" slot reads "Finished 14:07", "Failed 14:07" or "Stopped 14:07", the progress line freezes, and the ⋯ menu stays.

There's no Stop control.

### 5.4 Live behaviour

- **Rows** are oldest first, by `startedAt`, and are never reordered. New rows fade in at the end (150ms, opacity only).
- **While open,** the component keeps its own ordered list, seeded from `background.tasks` at open time:
  - A task that appears in a push is appended.
  - A task that leaves the set stays, marked ended. It reads "Finished" at the time it left, until an `ended` entry for it upgrades it (or confirms it) to its outcome and time. An `ended` entry that arrives first is held and applied when the task leaves.
- **On close**, the list is dropped. The next opening seeds fresh, so ended rows are gone.
- **When every row has ended,** the title reads "Nothing in flight now", and the popover stays open until dismissed.
- **The Agent details → Now rows** are live, without the ended state: they are `background.tasks` as is, with the same row component and no footer. They replace today's "description (background) · since" rows. The crons row stays.

### 5.5 Lists and agents

- **Sidebar tree note:** Waiting gives `Waiting on 2 shells`, or `Waiting on 3 tasks` for mixed kinds. Working after the turn gives `2 subagents in background`, or `3 tasks in background` for mixed kinds (decision 7). There's no note during a turn. The order of notes is otherwise unchanged (runtime disabled, rate-limit reset, tasks, crons).
- **Avatar corner badges:** the animated tooth (Working) and the half-dot (Waiting) come from StatusMark.
- **Working counts** (a collapsed manager, the rail) count `status === "working"`, so background-Working agents count and Waiting ones don't. `workingCounts` needs no change beyond the status.

## 6. DESIGN.md amendments

1. Navigation: "The active row gets the `steel-hover` fill plus the tooth, and the icon rail keeps the tooth" becomes "The active row gets the `steel-hover` fill and medium weight, with no tooth; the icon rail has no tooth either." Update the sub-navigation note to match.
2. The pitch / the active-nav tooth: rename it "the working tooth". It means only `working` and animates (a 2s roof sweep or breathing fade, opacity or transform only, still under reduced motion). This replaces "the working tooth never pulses" in Animated status. Signal's "the active-nav tooth" usage line becomes "the working tooth".
3. Statuses: add `waiting` ("Waiting", the half-filled ring, `--status-waiting: var(--success)`) to the status list, the colour checks (same family as idle; told apart by shape) and the avatar badge shapes.
4. Motion: only Working moves; Waiting is still.

## 7. Approaches considered

1. **Classify on the server, with shared formatters (chosen).** The runtime joins tool calls to tasks, stores `kind` and details, and exposes `background`. `packages/shared` owns `taskKind`, `statusOf`, `backgroundCounts` and `monitorEnd`. One rule serves the UI and the agent tools, and the web only renders.
2. **Ship raw `taskType`, tool name and input, and classify in the web.** Rejected: `list_peers` and `recipient_status` need the same classification server-side, which would make two classifiers. It would also send raw inputs to every tab.
3. **Live data through a per-agent subscription** (for progress and finish outcomes). Rejected for now (decision 9): it's a new protocol and a second path. The sampled status push and the one-shot `ended` cover both, and the subscription is the named fallback if measurement shows the push is heavy.

## 8. Suggested PR split (the plan decides)

1. **status/1-data:** shared kinds, `statusOf` + `waiting`, the `background` field replacing `waitingOn`, the mapper's `subagent_type`, the runtime join, progress sampling, `ended`, the agent tools' `background` field, the awaited filter, send_command's note, the Task 15b renames, plus the minimal web updates to compile (the header wording, the sidebar note, the Waiting StatusMark and label).
2. **status/2-ui:** the tooth semantics and animation, the popover and drawer, `BackgroundTaskRow`, the Agent details rows, View in session, and DESIGN.md.

## 9. Tests (minimum)

- `statusOf`: the full precedence, including agent-task Working beating rate_limited, Waiting under queued and rate_limited, crons-only Idle, and ambient-only Idle.
- `taskKind`: every task_type; local_bash + Monitor → monitor; local_bash + Bash → shell; unknown → other.
- Runtime: the Monitor join (a tool_call then background_task_started), a set-before-started upgrade, awaited tasks left out, ws URL redaction, the progress throttle (≤2/s, none without change), and `ended` sent once.
- `backgroundCounts` and the agent tools' `background` field: order, plurals, mixed nouns, never a command; absent when Idle or during a turn.
- `monitorEnd`: persistent, default, capped.
- send_command's note: "Runs now." for Waiting and background-only Working.
- `liveFact`: the Waiting and background-Working wording, since past midnight, and crons only without tasks.
- Popover: oldest-first append, an ended row staying and upgrading by `ended` in either order, "Nothing in flight now", and a fresh seed on reopen.
- CSS: the reduced-motion rule exists (a style test or a snapshot of the stylesheet rule).

## 10. Left to the builder

- Exactly how `writeJournal` persists live tasks today, and adding the new fields there.
- The pending tool-call map's bound: clear it at turn end, and cap it (say 200) as a guard.
- The sweep's keyframes and contrast; both variants go to the PR.
- Which shadcn primitives: Popover and Drawer already exist in the web app, or are added through the repo's usual shadcn path.

## 11. Decisions rated 3 or lower (for Or's review)

1 (ambient left out), 2b (ws URL redacted), 4 (the badge as a trigger at every width), 5 and 5b (finish outcome once, with "Stopped" as its own word), 7 (the background-Working sidebar note), 8 (counts in send_message's result too), 9 (the sampled progress push).

## 12. Deviations from Or's task text (for Or to overrule)

- **The agent-facing status shape (decision 12).** The task says `list_peers` and the agent tools show `working (2 subagents in background)` and `waiting (2 shells, 1 monitor)`. This spec keeps the status field as the bare enum and puts the counts in a sibling `background` field (`"status":"waiting","background":"2 shells, 1 monitor"`). Or can overrule: then the phrase goes in the field, and the web's outgoing-message line parses its leading word.
- **Ambient websocket monitors (decision 1).** The task lists websocket monitors under Waiting; this spec counts only non-ambient ones (§2.1).

## 13. Revisions

- **Decision 2 superseded by decision 11.** Decision 2 dropped "Runs until stopped" and capped monitors at 30 min, on the premise that 2.1.332's Monitor has no persistent flag. The builder check found a second, flag-gated Monitor schema with `persistent: true` and a 60-min cap. So persistent monitors read "Runs until stopped", and the rest read "Ends by" capped at 60 min.
- **Decision 8 shaped by decision 12.** The counts are a sibling `background` field next to the status enum, not prose inside the enum field, because the web and agents both read that field.
- **From the builder check (my calls, no objection from the owner-proxy):** awaited subagents left out, a subagent's own tasks counted, no journal fields, the Task 15b "monitor" → "ambient" renames and notice wording, and send_command's "Runs now." condition.
