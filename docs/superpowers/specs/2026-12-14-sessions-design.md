---
type: Spec
title: "Sessions replace branches: data model, Start over, API"
description: "T-18. What changes on the server when branches become sessions: the agents columns, handles that always end in a short id, Empty starts, the start_session tool, the per-agent sessions list API, and Start over moving a broken main's conversation into an ended session."
tags: [spec, sessions, branches, agents, T-18]
---

# Sessions replace branches: data model, Start over, API (T-18)

Status: draft for review. Author: the T-18 tech lead. Scope: the server's data model and behaviour only. The UI is the approved design ("Sessions UI", approved by Or 2026-12-14, with Or's decisions and the CPO's rulings on top); this spec doesn't repeat it. Everything about branches that isn't changed here stays as built (`docs/superpowers/specs/2026-12-10-branches-and-reporting-design.md`, "the branches spec"), renamed.

Decisions are tagged with who made them: **Or** (Or's decisions on the design), **CPO** (product rulings), **P** (the owner-proxy, answering as Or, with a certainty 1 to 5), **TL** (mine).

## 1. In brief

1. An agent has one **main** session (the agent itself) and any number of other **sessions**. A session is today's branch, renamed: an `agents` row of kind `session` that reports to main, shares main's workspace and configuration, and is a sibling of every other session (one level deep).
2. A session starts **From main** (a fork of main's conversation, cut at main's last clean point: the PR 1 rule) or **Empty** (a fresh harness conversation, same workspace, configuration, files and memory). The name and the first message are optional.
3. Every session's handle ends in a **5-character id**: `<agent>-<name>-<id>` or `<agent>-<id>`. Names may repeat.
4. **`start_session(brief, name?, from)`** replaces `start_branch`.
5. **Start over** replaces "Start a new session": only on an errored main whose conversation can't be resumed. Main keeps its handle and gets a fresh conversation; the broken one becomes an **ended session** ("Was main until …") that can be restored as an ordinary session.
6. **`GET /api/agents/:ref/sessions`** lists an agent's sessions for the Sessions page: Live or Ended, searched, 50 at a time, with counts.

Pre-release (ADR 0028): no compatibility, no data migration. The schema change ships as the generated migration only.

## 2. Vocabulary in code

"Branch" leaves the code that names the concept: the kind, the columns, the modules (`apps/server/src/branching/` becomes `apps/server/src/sessions/`, `features/branches/` becomes `features/sessions/`), REST routes, MCP tools, `list_peers` fields, notices, instructions and strings. Git branches, the library's `branch` column and anything else about git are unaffected. Ended means archived for a session; the code keeps the agent-level `archived_at` (TL).

## 3. Data model

### 3.1 `agents`

| Column | Was | Now |
|---|---|---|
| `kind` | `'persistent' \| 'ephemeral' \| 'branch'` | `'persistent' \| 'ephemeral' \| 'session'` (the check constraint and the `agents_ended_idx` predicate follow) |
| `session_name` | `branch_name` | Same meaning: the name as given, at most 24 characters (or the shorter fit, 3.2); null when unnamed or not a session |
| `brief`, `brief_message_id` | a branch's brief | **Deleted**: the first message is derived (3.1.1) (P, 3) |
| `started_by` | (new; derived from the brief's sender before) | The principal that started the session (a human or an agent), not null for a session, set at creation; null on an ex-main (P, 3) |
| `started_from` | (new) | `'main' \| 'empty'`, check constraint; null on any other kind and on an ex-main (it was neither) (P, 4) |
| `was_main_until` | (new) | Set only on an ex-main session: when Start over moved it out of main (P, 3) |

#### 3.1.1 The first message is derived (P, 3)

A session's **first message** is the earliest `kind = 'message'` row addressed to it; an ex-main's is the earliest one to main inside its window (the same window helper as its Chat, 6.3). It serves a row's second line and search (its **first line**, cut at 200 characters, in SQL), Show first message and Jump to first message, and a re-fork's resend of the first message. Nothing is written on the message path. The lookup is per row of one agent's sessions (at most 50 a page) through an index led by `to_id` (`messages_to_state_idx`); the plan checks the query plan. Fallback if that query turns out unreadable: a `first_message_id` set once at creation, never filled later.

Not stored either (P, 4): the first line. An ex-main's restore failure is not a new column either (P, 3): it is the existing `error_kind = 'resume_unrecoverable'` (with `last_error`) on the archived row, cleared on the next attempt as today.

**Conversation boundaries** (P, 3). Main's current conversation began at the latest `was_main_until` among its sessions (deleted ones included: a deleted session is a tombstone row, so the boundary survives a delete), or at the beginning when there is none. An ex-main's conversation ran from the previous ex-main's `was_main_until` (or the beginning) to its own. These boundaries window the **messages** for each one's Chat (6.3); nothing else is windowed. If the windowed Chat query turns out unreadable, the fallback is `main.conversation_started_at` plus `was_main_until`, never three columns.

**Reset step.** The new kind check fails while `kind = 'branch'` rows exist. The migration doesn't convert them (no data migration); deploying it needs a database without branch rows (delete them, or reset local data). The PR body says so.

### 3.2 Handles

- Always `<agent>-<slug(name)>-<id>` or `<agent>-<id>`, the id from spawning's `randomSuffix` (5 characters) (Or A).
- A name with nothing a handle can use (no Latin letters or digits: Hebrew, Japanese, emoji) is **allowed** (CPO, design review N2): it keeps its display name and the handle is `<agent>-<id>`. The "Use letters or numbers in the name." refusal goes.
- The name limit is `min(24, HANDLE_MAX − len(agent) − 7)`; when even `<agent>-<id>` doesn't fit, the agent part is cut, never the id (as today).
- Uniqueness is the principal's handle. The insert retries with a new id on a unique-constraint loss, at most 5 times, then fails with the generic "try again" (P, 4), as spawn-service does. The holder lookup, the `handle_taken` refusal and its "Restore it" hint, and the separate resolve step are deleted (P, 4). Duplicate names are fine.
- The display name stays the built rule: "Factory CPO · pricing", or "Factory CPO · k7x2m" when unnamed.
- **`nameRepeats`** (Or A; design review M2; scope confirmed by the CPO): the server computes it, because no client view sees every sibling (a page holds 50 rows, the tree only live ones, a header or push title none). A session's name repeats when another not-deleted session of the same agent, live or ended, has the same name. It rides on the agent summary and on list rows, and every label that shows a session's name (tree, page, panel, header and push title, mention chip, End and Delete toasts and confirms) adds the id exactly when it is set.

### 3.3 Unchanged, renamed

Shared workspace and configuration; per-session process dir, instruction file and identity (ADR 0049); shared Claude memory through the link (ADR 0051); the 24-hour idle end (applies to Empty sessions, never to main; a restore restarts the clock); End as an undoable archive, Delete as a human-only tombstone; messages to an ended session redirected to main and tasks moved to main on end; no sessions for a Chief of Staff or a spawned agent; Codex as Claude. `list_peers` relation `branch` becomes `session`, and its row fields `branchName`/`briefLine` become `sessionName`/`firstLine`.

`turns.end_entry_id` is deleted with the recording behind it (the mapper field, the event field, the column): since PR 1 nothing reads it (TL).

## 4. Starting a session

### 4.1 One start path with a `from` switch (P, 4)

`SessionService.start({ agent, starter, from, name?, firstMessage? })`, renamed from `BranchService.start`:

1. Checks as today: a live persistent agent that isn't a Chief of Staff, the harness can start one, the name usable.
2. Insert the principal and row (3.2) with `started_from`, under the agent's row lock as today.
3. **From main:** the snapshot, exactly PR 1's cut of **main's** current session file (never the caller's: Or B leaves no "from this session", so a session started by an agent in a session still forks main) (TL). A fork that can't be cut fails the start: for an agent the tool refuses with the CPO's text (5.1); for a person the sheet offers "Start empty instead". The refusal "can branch once it finishes a turn" stays for a main with no completed turn, renamed.
   **Empty:** no snapshot and no cut. The session's process dir and instruction file are written as for a fork, and on Claude the memory link to main's memory is made (ADR 0051). The runtime's refusal to start a session with no session of its own and no fork to take (B2 Q90, the `fork_failed` path) applies to From-main sessions only: an Empty session's first start is a fresh conversation.
4. The parent hears of it as today (`peer_joined`, renamed copy).
5. With a first message, it is delivered as the starter's message, as the brief is today, and the session starts working. With none, nothing is delivered and **no process starts**: the session is hibernated until someone writes to it (P, 4). A From-main session's fork is still cut at Start, so it holds main's context as of then.

`last_activity_at` defaults to now, so the 24-hour clock of a session nobody writes to runs from creation (P, 4).

### 4.2 Who started it

`started_by` is the starter (a person, main, or a session of the agent), set at creation; "Started by …" reads it, whoever writes first. The first message (3.1.1) is whatever arrives first, from anyone (P, 3).

## 5. Agents

### 5.1 `start_session`

```
start_session(brief: string, name?: string, from?: "main" | "empty")
```

- Replaces `start_branch`. `brief` is required for agents (1 to 20,000 characters, mentions resolved as today); `from` defaults to `"main"`.
- Any live session of the agent, or main itself, may call it; the new session is always a sibling under the agent and reports to main. **From main means main's conversation, never the caller's** (Or B; P, 4): the tool's description says so literally, so a brief from a session carries what the new session needs from the caller. A session's REST POST likewise resolves to the agent.
- A From-main fork that can't be cut refuses with the CPO's text: `Couldn't start from main. Call start_session again with from: "empty" to start a fresh session.` There is no fallback (CPO).
- The result names the new session's mention and says it reports to main.

### 5.2 Instructions

The instruction file sections about branches become sessions, in the same places: main's "you may start sessions" section (the tool, what From main and Empty mean, "a session tells you only blocks, decisions above its authority and its result", End and Restore through `archive_agent`/`unarchive_agent`), and a session's own topic section ("You are @x, a session of @agent …"). "Agent branch" disappears; the git-worktree line is unaffected. Exact text is in the plan.

## 6. Start over

### 6.1 When

Only while main is errored with `error_kind` `resume` or `resume_unrecoverable` (the existing `resetSession` gate), and only by a human (as `reset-session` today). Never on a healthy main, a session, or anywhere else. A Chief of Staff's main can Start over too (6.2's last paragraph). No confirm (CPO).

### 6.2 What happens (P, 3)

Start over is today's `resetSession` plus the move into an ex-main session, not a second flow. Inside the owner's workspace lock and the runtime's API job:

1. **One transaction:**
   - Insert **the ex-main row** first: a new principal and `agents` row, kind `session`, `reports_to` = the agent (so the list and "All sessions · N" find it), handle `<agent>-<id>`, no name, `started_from` and `started_by` null, `was_main_until` and `archived_at` = the database's `now()` (the Chat windows compare them with `messages.created_at`, the database clock), `archived_by` = the human, main's old `session_id`, and main's `last_error`/`error_kind` (so its notice says why).
   - Append main's `session_reset` event (the existing event, its copy becoming "Started over by Or …"), carrying `endedSession` (the ex-main's ref) for the row's **Open it** link. Its seq is the boundary: main's seq never restarts, so `messages.subject_seq` and `delivered_event_seq` that point into main keep resolving to main's own events.
   - **Re-key** main's `session_events` with seq below the marker, and **all** of main's `turns`, to the ex-main row (Start over runs only after main's process exited, so main has no open turn; no cross-clock time boundary). Rows move whole; nothing is edited. Usage still rolls up to the agent.
   - Main: `session_id` null.
2. **After the commit, move the harness file** (not copy: one home per conversation), host-side through `SafeFs` (never as root inside the agent's container, hardening #362), reusing the fork's helpers for paths and the memory link:
   - Claude: `<main cfg>/projects/<enc>/<sid>.jsonl` and its `<sid>/` sidecar into `<.claude-config-<ex ref>>/projects/<enc>/`, plus the memory link a fork gets.
   - Codex: `.codex-home/sessions/Y/M/D/rollout-*-<sid>.jsonl` into `.codex-home-<ex ref>/sessions/Y/M/D/`.
   A move that fails is logged and left: the conversation was already beyond repair, and that ex-main's Restore then fails honestly with "Couldn't resume this conversation." Never moved back (moving first would make a failed Start over unrepeatable).
3. **Main, as `resetSession` today:** errored cleared, pending notices dropped, pending human messages become the first turn of a fresh conversation.

`POST /start-over` answers with `{ endedSession }` (the toast's **Open**). A failure in step 1 leaves main errored and unchanged, and the person gets a toast with the reason.

**A Chief of Staff** (CPO, replacing an earlier ruling): its Start over takes the same server path and keeps the old conversation as an ended session. The toast reads "Started over. The old conversation is kept." with **Open** (a deep link to the ended session's page); the tooltip and the timeline row drop "under Sessions". There is no Sessions page, and **Restore is hidden** on a Chief of Staff's ex-main: it is read-only. **Privacy:** the ex-main keeps the Chief of Staff's privacy, by one general rule at the visibility boundary: **a session is visible exactly when its agent is**. Only its owner can open it (404 to anyone else), and it is never listed anywhere (not in `list_peers`, the tree, the index, ⌘K, mentions or "Also to").

Old deep links into the moved events (`?seq=` on main) become dead links on main: accepted (P, 3), no link-following code.

### 6.3 Reading the two conversations

- **Session view** (transcript): keyed by agent, as today. Main shows its events from the marker on; the ex-main session shows the moved events. No query unions two agents' logs.
- **Chat:** messages aren't re-keyed (CPO: Inboxes and other agents' histories stay exactly as sent). Main's Chat shows messages to and from main created since its conversation began (3.1); an ex-main's Chat shows main's messages inside its window, **followed by its own messages** (to and from its own handle) once it has been restored, so a restored ex-main's conversation reads whole. The "Started over by Or. The earlier conversation is under Sessions." row is main's marker event.

### 6.4 Restoring an ex-main (CPO; P, 4, revised in the plan review)

Restore unarchives the session (remembering its `archived_at`) and starts it, resuming its own `session_id` from its own process dir; the restore **really starts its process** even when nothing is queued for it. The request **answers at once**: the start waits for a Supervisor slot and can queue, so the request isn't held across it (the proxy first preferred waiting, at certainty 2, and accepted this at 4). The web holds the row in Ended reading "Restoring…" until the summary shows it running (it moves to Live) or archived again, with one bounded wait (the Supervisor's start timeout), after which it refetches and shows whatever is true; it never shows a state that isn't true.

A resume that fails (`resume`/`resume_unrecoverable`) archives it again in the same job: `archived_at` and `archived_by` are put back as they were (the row keeps its place and date in Ended), `error_kind` stays set, so the row reads "Couldn't resume this conversation. Try again." and Restore stays available for another try. On success the 24-hour clock restarts. There is no Start over on a session and no silent fresh start. A Chief of Staff's ex-main can't be restored (6.2).

## 7. API

| Route | Was | Now |
|---|---|---|
| `POST /api/agents/:ref/sessions` | `POST …/branches` | `{ from: "main" \| "empty", name?, firstMessage? }` → 201 with the session; nothing is required (Or, the design). Refusals the sheet tells apart: 409 `no_completed_turn` (From main before main finished a turn), 422 `fork_failed` (the cut failed: "Couldn't start from main." with Start empty instead), 422 `name_too_long` with its limit |
| `GET /api/agents/:ref/sessions` | `GET …/branches` (the parent's list) | The Sessions page list, 7.1 |
| `GET /api/agents/:ref/session-info` | `…/branch-info` | Renamed; `startedBy` from the column, the first message derived (3.1.1), adds `startedFrom` and `wasMainUntil` |
| `POST /api/agents/:ref/start-over` | `…/reset-session` | Start over (6) |
| `GET …/branches/handle` | the handle preview | Deleted: nothing can be taken. The name limit and the slug rule move to `packages/shared`, so the sheet's handle line and the server use one rule (P, 4) |

End, restore and delete stay the agent archive, unarchive and delete routes. Messages still waiting for an ended session go to @agent, marked as redirected; restoring it doesn't bring them back.

### 7.1 The sessions list (P, 4)

`GET /api/agents/:ref/sessions?show=live|ended&q=&cursor=`

- The agent's sessions (`reports_to = agent`, kind `session`, not deleted), visible as reading the agent is (a hidden agent is a 404).
- `show=live` (the default): unarchived, by `last_activity_at desc, id`. `show=ended`: archived, by `archived_at desc, id`.
- `q`: case-insensitive match on `session_name`, the handle's **last segment** (the id; so the agent's own name never matches every row), and the derived first line.
- `limit` (default 50, at most 50; the panel asks for 5) and a `nextCursor` (keyset on the sort key and id). No offset.
- `counts: { live, ended }` from one query (`count(*) FILTER (…)`); while `q` is set, they count the matches. Without `q`, `live + ended` is "All sessions · N".
- Each row: ref, handle, name, id (the handle's last segment), `nameRepeats` (3.2), status, `startedFrom`, `startedBy`, `wasMainUntil`, `endedAt`, **`endedHow`**, `lastActivityAt`, the first line, and the latest message to main with its time (for the panel's rows).
- **`endedHow`** is one value, not raw fields: the built `BRANCH_ENDED_HOW` (`handed_back | parent | human | idle | with_parent`), renamed, plus **`was_main`**. `was_main` wins while `was_main_until` is set and the current archive is the Start over's or a failed restore's (its `archived_at` is unchanged since, 6.4); after the ex-main was restored and ended some other way, that way reads.
- Main is never a row: the client pins it. Performance: one agent's sessions, found by `reports_to`; a small-table scan is fine and no trigram index is added.

## 8. The UI's other server needs

- **Can From main start?** The agent summary of a main that may have sessions carries `canStartFromMain` (it has a completed turn), so the sheet draws From main disabled with its reason before anyone presses Start.

- **Agent details panel:** the same list (`show=live`, `limit=5`) and its counts.
- **⌘K:** the server's search source drops sessions (live and ended).
- **The Agents index's Ended list** excludes sessions, as it excluded branches (`agents_ended_idx`).

## 9. Stack

Numbered as the stack is tracked (PR 2 was folded into PR 3: the spec sits at its bottom).

1. #422 `fix/sessions-compact-anchor`: the fork cut at the file's last clean point.
3. #423 `refactor/sessions-rename`: this spec, then the rename end to end with no behaviour change (kind, columns but the brief ones, modules, routes, tools, instructions, strings, the ↳ mark, docs, DESIGN.md §10).
4. `feat/sessions-server`: 3.1's columns (`started_by`, `started_from`, the brief columns gone, the derived first message), 3.2 handles, 4 (Empty, optional first message and name, `from`), 5, 7.1, the end_entry_id deletion.
5. `feat/sessions-start-over`: 6.
6. `feat/sessions-web-sheet`: New session sheet, header, ⌘K, labels.
7. `feat/sessions-web-page`: Sessions page, Agent details panel, Start over UI.

Each branch is stacked on the one below. The plan: `docs/superpowers/plans/2026-12-14-sessions.md`.
