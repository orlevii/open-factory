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
  commandRedacted?: true;    // monitor only: the ws URL lost user:pass@, a query or a fragment (shows "(query hidden)")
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
- **Awaited subagents are not background while their turn is open** (my call, refined in the plan review). Claude lists a subagent the caller is blocked on with `awaited: true`. The mapper keeps `awaited`. While a turn is open, such tasks are left out of `background.tasks`, every count and the status inputs; the open turn already makes the agent Working. After the turn ends, a still-live awaited task is an ordinary background task of its kind, so a subagent makes the agent Working, never Idle beside running work. `busy()` keeps counting them as today.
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

- **Every nav row drops the selection tooth:** Inbox, Tasks, Settings, agent rows and the collapsed icon rail. Today's sites are app-sidebar.tsx (two) and sidebar-tree.tsx (the selected-row teeth). The tooth beside a manager's working count stays, because that one means working.
- **The selected row takes a deeper fill.** Today `--sidebar-accent` (styles.css: "hover + active row") is both the hover and the active fill. Once the tooth goes, selected and hovered rows would look identical. So the active row takes a new scoped `--sidebar-selected`: `oklch(0.865 0.008 250)` in light, `night-selected` (`oklch(0.33 0.009 255)`) in dark. DESIGN's `steel-selected` is not touched. It keeps that fill under the pointer. Hover stays `--sidebar-accent` (`oklch(0.905 0.007 250)`), so the selected row is one 0.04 L step deeper.
- **Secondary text on the selected row** (counts, chevron) uses a second scoped token, `--sidebar-muted-selected`: `oklch(0.44 0.01 255)` in light (≥4.5:1 on the selected fill; `--muted-foreground` is only 3.98:1 there), the dark `--muted-foreground` value in dark so the utility works in both themes. Never muting by opacity. The `prefers-contrast: more` block raises it with the rest (`0.36` light, `0.86` dark), and the selected fill still steps ≥0.04 L from hover there.
- **The focus ring on a selected sidebar row** (`data-active`) is `--sidebar-foreground`, 2px, at the same inset offset, so it holds ≥3:1; the signal ring stays everywhere else.
- **The pressed fill of a selected row** is a `color-mix` of `--sidebar-selected` with the foreground at 6%, so in light a press is never lighter than the resting row.
- **Contrast, recorded:** the signal on the selected row is ≥2.8:1 and always paired with a label; the Rate-limited ochre there is 2.64:1, accepted because it sits in the cut avatar hole and has a label.
- **The active row also gets `font-medium`** in app-sidebar, the tree and the rail, and keeps `aria-current="page"`. This matches DESIGN's existing "Selected rows" rule.
- **In the collapsed rail** the fill alone carries selection, together with `aria-current`. The builder checks the fill against the 3:1 non-text bar on the rail in both themes and records the result in the PR. If it falls short, it's raised with Or there, not fixed by bringing back a tooth.

### 4.2 The working tooth animates

- **Default: a breathing fade** (decision 14). `.bwn-tooth` animates `opacity` 1 → 0.7 → 1 over 2s, infinite, with `--ease-in-out` on each half, on the element itself.
  - Why breathing: at 4×8px the roof rises 2.3px, so a sweep moves about 2px with a 1px band and reads as a pixel crawl. Opacity is one composited layer, while a clipped sweep can repaint every frame in Safari and Firefox.
  - It uses no `transform`, because the tooth's call sites already use `scale-75` and `-translate-y-1/2`.
- **The comparison for Or:** the PR shows the roof sweep beside it, at the real 4×8 size and at 6×12, and Or picks in review. The sweep is a `::after` band 2px wide in a flat `color-mix(in oklch, var(--signal), white 35%)` (no gradient). It travels along the roof with `translate` over 0-55% of the loop, rests at opacity 0 over 55-100%, uses `--ease-in-out` and `animation-fill-mode: both`, and has no `will-change`.
- **Only under `prefers-reduced-motion: no-preference`**, like the loading mark. Under reduce, the tooth is still. That's safe by default and needs no override.
- **Exempt from `data-instant`.** The `:root[data-instant] *` rule (styles.css) sets `animation: none !important`, and every ⌘B or `]` stamp would restart every tooth's phase in a visible blink. That rule gets `:not(.bwn-tooth)` (and the same for `.bwn-tooth::after` if the sweep ships).
- **Pure CSS:** no JS, no per-instance timers, no phase syncing and no stagger. Teeth mounted at different moments are out of phase; at a 0.7 floor that stays calm. There's no cap on count, and browsers throttle offscreen animation.
- **Every use of the tooth means working and animates**, all with the same loop: the status badge, the avatar's corner badge, a collapsed manager's working count (the smaller `scale-75` tooth too), the subagent card's Running chip, the Chat's turn line and the Session activity line.

### 4.3 Waiting mark

- **The token:** `--status-waiting: var(--success)`, declared explicitly in both the light and the dark blocks (success has its own dark value).
- **In `StatusMark`, `waiting` is a ring** with a **1.5px** stroke (equal to Queued's `border-[1.5px]`), with its left half filled.
  - Build it as an SVG circle plus a half-disc path, or a border plus a `::before` at 50% width inset by the border. Use no gradient: it anti-aliases a seam, and DESIGN says no gradients.
  - Sizes: 6px in the StatusBadge (the same 12px box as Queued and Rate-limited), and 6px as the avatar's corner badge.
- **A 6px floor on avatar badges.** Waiting and Queued draw at 6px at every avatar size, including 16px avatars (where the other dots are 4px), with the hole grown to match. At 4px a 1.5px ring is a blob, and it can't be told from Queued (the tritanope pair).
- **It's in `MARKED`,** so it cuts the avatar hole.
- **No motion** beyond the existing 150ms colour transition. Only Working moves.
- **Contrast:** the builder checks the filled half at 3:1 against `steel-hover`, `steel-selected` and `night-selected` in both themes, and records the result in the PR.
- **Every Waiting mark has a label or a tooltip.** The rail and the avatar corner keep their tooltips ("Waiting"), because shape tells Waiting from Idle (same hue) and Queued (tritanopes).
- **Text:** `statusLabel` gives "Waiting". `statusAnnouncement` gives "@dev is waiting".

## 5. The background tasks UI

### 5.1 Header line (`liveFact`)

The fact precedence is unchanged: terminated, errored, pulling, restart, then background tasks, then crons. The tasks fact is:
- **Waiting:** `Waiting on 2 shells, 1 monitor · since 14:02`.
- **Working with no open turn and live tasks:** `2 subagents in background · since 14:02`, with all kinds counted (decision 6). There's no leading "Working ·", because the badge beside it already says Working (decision 13).
- **During a turn:** no tasks fact. The activity line is unchanged.
- **Since** is the oldest task's `startedAt`, as a fixed time in the inbox format (`14:02`, `yesterday 23:10`, `Mon 14:02`). There's no "+N" and never a description.
- **Crons:** "Kept awake by N crons" shows only when no tasks are live.
- **Layout:** the counts and the "· since …" are separate spans.
  - The query container is the line's own wrapper (a `flex-1 min-w-0` box inside the combined button, which grows into the room the header leaves), not the header, so the thresholds are on the line's width.
  - Below about 20rem of line width the since span hides (`@max-[20rem]`; `display:none`, and `aria-hidden`, so it isn't read either).
  - Below about 16rem, and only when the tasks have two or more kinds, the full counts swap for the mixed-noun total the sidebar uses (`backgroundNoun`): "Waiting on 7 tasks" or "7 tasks in background". Both forms are real text toggled by the query, and this comes before any ellipsis. With a single kind ("2 shells") the full counts never collapse to a total (the short span isn't rendered). The full counts stay in the button's `title`.
  - Below about 13rem the Working line's " in background" suffix hides (its own span, `@max-[13rem]:hidden`, `display:none`), leaving "1 subagent" or "7 tasks"; the Waiting line has no suffix. Only then does the line ellipsize. The order as the line narrows: since (<20rem), the short total (2+ kinds, <16rem), the suffix (<13rem), the ellipsis. The full text, suffix included, stays in `title`.
  - The line's wrapper takes the free header room (`flex: 1 1 0; min-width: 0`) so that room becomes the container's width; the button itself keeps `min-w-min` and never shrinks under its badge.
  - Only then does the line truncate with an ellipsis. The agent's name keeps a minimum of about 12ch, and the line shrinks first.
  - Below 640px the line hides, as today.
- **One combined trigger.** When the header line shows the tasks fact (from 640px), the badge and the line are one button: one tab stop and one hit area.
  - It has no `aria-label`. Its accessible name comes from its content: the badge word, then the line's visible text, then a visually hidden ": show details", for example "Waiting Waiting on 2 shells, 1 monitor: show details". The since span is excluded.
  - It has `aria-haspopup="dialog"` and `aria-expanded`.
  - `role="status"` is not on the button. A visually hidden polite region sits beside it, and the button isn't inside it.
  - Count changes (2 shells → 1) don't announce; only status changes do (§5.4).

### 5.2 The trigger and container

- **The status badge is a trigger** whenever `background.tasks` isn't empty, at every width (decision 4). That keeps the popover reachable when "Restarts when idle" outranks the tasks line.
  - It is the same single button as the line's: at 640px and up with the tasks line, the name is the visible text plus ": show details". With another fact (restart, crons) or below 640px the badge alone is the trigger, and the name starts with its word: "Waiting, 2 shells, 1 monitor: show details" or "Working, 2 subagents in background: show details" (never "in background" for Waiting). It has a 40px hit area on touch (`hit-40`), and a visible focus ring and hover fill.
  - With no tasks it's a plain, non-interactive badge with no button role.
- **At md (768px) and up: a Popover** anchored to the header bar (`PopoverAnchor`, 4px below it, start-aligned, 8px collision padding, `min(24rem, 100vw − 2rem)` wide), so it drops just below the 48px header at any text size and never covers the header's controls. It scales from 95% with a fade, from `--radix-popover-content-transform-origin` (the header's, since that is the anchor), and doesn't slide. It's 100ms in and 75ms out (`--ease-out`). Under reduced motion it only fades. A keyboard open uses `data-instant` per DESIGN: no scale, no fade.
- **Below md: a bottom Drawer** (Vaul, as everywhere), opened on click, not on pointer-down (decision 15: DESIGN's drawer breakpoint). Between 640 and 767px, the header line and the drawer coexist, which is fine.
- **Both are labelled dialogs.** The title is `aria-labelledby`. Focus moves in on open, and Esc returns it to the trigger.
- **Title:** "What @dev is waiting on" (Waiting) or "Running in background" (Working). Once every row has ended: "Nothing in flight now". With 10 or more tasks, the title repeats the counts (`Running in background · 12 tasks`). The title and footer stay pinned.
- **Body:** the rows, scrolling within `min(24rem, 60svh)` with `overscroll-behavior: contain`, and a 1px rule under the title and above the footer (borders, no fades). It opens scrolled to the top and never auto-scrolls on append, so the reading position stays.
- **Footer** (13px, muted):
  - "Each one wakes @dev when it finishes. They stop if the process stops."
  - With crons, a second line: "Also kept awake by 2 crons."
  - The wakes sentence hides once every row has ended, because it would be false.
- **If the trigger goes away while it's open** (the status changes to Idle or Hibernated, or the line gives way to another fact), it stays open with its ended rows, and the trigger isn't unmounted while open. If the trigger must hide (the agent is terminated), it closes and focus goes to the header.

### 5.3 The row (`BackgroundTaskRow`), one component

- **Layout:** the icon, a title line, detail lines, and "since 14:02" right-aligned on the title line.
  - The minimum height is 32px (40px on touch), never fixed.
  - Titles are Geist, up to 2 lines, `overflow-wrap:anywhere`.
  - An empty description falls back to the kind noun.
- **Shell:** the title is the description, or "Shell" when the description equals the command or is empty. The detail is the command in mono.
- **Monitor:** the title is the description, or "Monitor". The detail is the command or redacted URL in mono, then "Ends by 14:32" or "Runs until stopped" (persistent). Once the row has ended, both lines go.
  - "Ends by" stays as written even if the time has passed: the row goes when Claude reports the end.
  - A redacted URL gets a muted "(query hidden)" suffix only when something was dropped, so it doesn't read as truncated.
- **Agent:** the title is the description, and the detail is the subagent type. Then the live line `12 tool calls · 41k tokens · Reading x`, in the same wording and formatter as the subagent card.
  - It uses tabular numerals and updates from the sampled `progress` (≤2/s), with no timer and `aria-hidden`.
  - Before the first progress arrives, the line is absent.
- **Other:** the description only (or "Task").
- **Mono lines (commands and URLs) are untrusted text,** per DESIGN's untrusted-text rule: bidi is isolated, and control and bidi characters show as visible tokens. They clamp to 2 lines, 13px, `overflow-wrap:anywhere`. A clamped block has "Show all" in place, like the message clamp, because a clamp could hide a trailing `; rm …`.
- **The row's ⋯ menu** follows DESIGN's one-row-menu rule: always shown on touch (a 32px box in the gutter), on hover or focus on fine pointers. Below md it's a bottom drawer named "Task actions" with 44px items. Its items:
  - "Copy command" (shell and monitor). It copies the stored text; for a ws monitor, that's the redacted URL.
  - "View in session" (when `eventSeq` is known).
- **View in session** navigates to `/agents/$ref/session?event=<eventSeq>`, the Session's existing jump with the arrival tint (decision 10). In the Session itself, it's the same route with the new search param.
- **Ended state** (only while the container stays open):
  - The "since" slot reads "Finished 14:07", "Failed 14:07" or "Stopped 14:07".
  - The row dims to `ink-muted`, with the icon at 50%, as the Mention chip does for ended principals.
  - "Failed" carries a crimson alert glyph beside the word, never colour alone.
  - The progress line freezes, and the ⋯ menu stays.

There's no Stop control.

### 5.4 Live behaviour

- **Rows are oldest first,** by `startedAt`, never reordered, and never inserted above the pointer.
  - A task that appears is appended at the end with the live-row fade (150ms, opacity only, `--ease-out`), even when the pointer or focus is on the last row.
  - The rows seeded when it opens, or reopens, don't fade (DESIGN: "never on load").
- **While open,** the component keeps its own ordered list, seeded from `background.tasks` at open time:
  - A task that appears in a push is appended.
  - A task that leaves the set stays, marked ended. It reads "Finished" at the time it left, until an `ended` entry upgrades (or confirms) its outcome and time. An `ended` entry that arrives first is held and applied when the task leaves.
- **On close**, the list is dropped. The next opening seeds fresh, so ended rows are gone.
- **When every row has ended,** the title reads "Nothing in flight now", and the popover stays open until dismissed.
- **Announcements are quiet.** The popover isn't a live region: rows appended, ended or updated make no sound.
  - The one exception: when the last row ends, a polite region mounted with the popover says "Nothing in flight now" once.
  - Status changes announce through `statusAnnouncement` as today, once per transition (including "@dev is waiting" and Working-by-background).
- **The Agent details → Now rows** are live, without the ended state: they are `background.tasks` as is, with the same row component and no footer. They replace today's "description (background) · since" rows. The crons row stays.

### 5.5 Lists and agents

- **Sidebar tree note:**
  - Waiting gives `Waiting on 2 shells`, or `Waiting on 3 tasks` for mixed kinds.
  - Working after the turn gives `2 subagents in background`, or `3 tasks in background` for mixed kinds (decision 7). There's no note during a turn.
  - The full counts are the note's `title`.
  - The note truncates with an ellipsis and never wraps.
  - The order of notes is otherwise unchanged: runtime disabled, rate-limit reset, tasks, crons.
- **Avatar corner badges:** the animated tooth (Working) and the half-dot (Waiting) come from StatusMark.
- **Working counts** (a collapsed manager, the rail) count `status === "working"`, so background-Working agents count and Waiting ones don't. `workingCounts` needs no change beyond the status.

## 6. DESIGN.md amendments

1. **Navigation.** "The active row gets the `steel-hover` fill plus the tooth, and the icon rail keeps the tooth" becomes "The active row gets the `sidebar-selected` fill (one step deeper than hover) and medium weight, with no tooth; the icon rail has no tooth either; secondary text on it uses `sidebar-muted-selected`; the focus ring on a selected sidebar row is foreground-coloured (2px) so it holds ≥3:1." The frontmatter gains `sidebar-selected` and `sidebar-muted-selected` (and night equivalents); `nav-item-active` uses `sidebar-selected`; `steel-selected` is unchanged.
   - The signal-contrast sentence reads "≥3:1 on every light surface except the selected sidebar row, where it is ≥2.8:1 and always paired with a label", and lists the Rate-limited ochre on the selected row (2.64:1) as accepted.
   - Delete "On an agent row the left tooth means only 'you are here'".
   - Update the sub-navigation note ("the tooth stays on the …") to match.
2. **The pitch, item 2.** "The active-nav tooth" becomes "the working tooth": it means only `working` and breathes (opacity 1 → 0.7 → 1, 2s, `--ease-in-out` per half, the same at every size; §4.2).
   - Signal's usage line "the active-nav tooth" becomes "the working tooth".
   - The frontmatter component `nav-tooth` is renamed `working-tooth`.
3. **Motion → Animated status.** Replace "the working tooth never pulses" with the loop: a 2s opacity breathe, compositor-only, and only under `prefers-reduced-motion: no-preference`.
   - "The loading mark is the only authored animation" becomes "The loading mark and the working tooth are the only authored animations".
   - Add only Working moves; Waiting is still.
   - Under Frequency decides, note the tooth as the deliberate exception: it is ambient status, not an interaction.
4. **Motion → Reduced motion:** add "The working tooth is still."
5. **Motion → data-instant:** "data-instant zeroes animations too" gains "except the working tooth".
6. **Motion → Live rows:** the background-tasks popover's appended rows follow the live-row fade; seeded rows never do.
7. **Statuses and colour.**
   - Add `waiting` ("Waiting", the half-filled 1.5px ring, `--status-waiting: var(--success)`) to the status list.
   - The colour-check sentence gains "shape and label tell Waiting from Idle and Queued".
8. **Components → Avatars:** the badge shapes gain the half ring. Waiting and Queued have a 6px floor at every avatar size.
9. **Overlays:** the background-tasks popover is a "fact about one control" popover. It's a drawer below md like every other popover. From md it anchors to the header bar, and its title is Geist 13px/18px, weight 500.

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

1 (ambient left out), 2b (ws URL redacted), 4 (the badge as a trigger at every width), 5 and 5b (finish outcome once, with "Stopped" as its own word), 7 (the background-Working sidebar note), 8 (counts in send_message's result too), 9 (the sampled progress push), 13 (no "Working ·" in the header line), 14 (breathing as the default tooth animation).

## 12. Deviations from Or's task text (for Or to overrule)

- **The agent-facing status shape (decision 12).** The task says `list_peers` and the agent tools show `working (2 subagents in background)` and `waiting (2 shells, 1 monitor)`. This spec keeps the status field as the bare enum and puts the counts in a sibling `background` field (`"status":"waiting","background":"2 shells, 1 monitor"`). Or can overrule: then the phrase goes in the field, and the web's outgoing-message line parses its leading word.
- **The background-Working header line (decision 13).** Or wrote "Working · 2 subagents in background · since 14:02". This spec drops "Working ·" because the badge beside it already says Working. The line reads "2 subagents in background · since 14:02". Or can restore it.
- **The tooth animation (decision 14).** Or preferred the roof sweep, with breathing as the alternative. This spec flips the order: breathing is the default, because a sweep over a 2.3px roof reads as a pixel crawl and repaints every frame. The PR shows both at real size, and Or picks.
- **The drawer breakpoint (decision 15).** Or said the drawer opens below 640px. This spec uses md (768px), DESIGN's drawer breakpoint everywhere else. The header line still hides below 640px.
- **Ambient websocket monitors (decision 1).** The task lists websocket monitors under Waiting; this spec counts only non-ambient ones (§2.1).

## 13. Revisions

- **Decision 2 superseded by decision 11.** Decision 2 dropped "Runs until stopped" and capped monitors at 30 min, on the premise that 2.1.332's Monitor has no persistent flag. The builder check found a second, flag-gated Monitor schema with `persistent: true` and a 60-min cap. So persistent monitors read "Runs until stopped", and the rest read "Ends by" capped at 60 min.
- **Decision 8 shaped by decision 12.** The counts are a sibling `background` field next to the status enum, not prose inside the enum field, because the web and agents both read that field.
- **From the builder check (my calls, no objection from the owner-proxy):** awaited subagents left out, a subagent's own tasks counted, no journal fields, the Task 15b "monitor" → "ambient" renames and notice wording, and send_command's "Runs now." condition.
- **Design review (the designer, against DESIGN.md):** folded in all its must-fixes:
  - the steel-selected fill and medium weight for the active row
  - the tooth exempt from data-instant and animated only under no-preference
  - the Waiting mark at 6px with a 1.5px stroke, no gradient, and a 6px avatar floor
  - accessible names and quiet announcements
  - popover focus and motion
  - untrusted-text mono lines with "Show all"
  - the footer hiding when every row has ended
  - "(query hidden)"
  - the full DESIGN.md amendment list in §6

  Decisions 13-15 came out of it.
- **From the plan:** `commandRedacted` added to `BackgroundTask` for the "(query hidden)" suffix. The roof sweep is built only as a throwaway comparison page for the PR screenshots and isn't committed; if Or picks it, a follow-up swaps the keyframes.
- **Plan review (the owner-proxy):** awaited tasks are left out only while their turn is open (§3.1). CommandText lives in components/untrusted-text.tsx. PR 2 records one real measurement of status frames and bytes per second with a busy background subagent.
- **PR 2 design review:** the breathing floor is 0.7 (was 0.55). The selected fill is a scoped `--sidebar-selected` at 0.865 (`steel-selected` untouched) with a new `--sidebar-muted-selected` for secondary text. The focus ring on a selected sidebar row is the sidebar ink. The badge and the tasks line are one combined trigger, and the line gives way, by its own width, first its since (below 20rem) and then, with two or more kinds, to a short total ("Waiting on 7 tasks", below 16rem) then the Working line's " in background" suffix (below 13rem) before any ellipsis; the line's wrapper takes the free header room (flex 1 1 0). Ended rows hide "Ends by" and "Runs until stopped". The popover anchors to the header bar.
