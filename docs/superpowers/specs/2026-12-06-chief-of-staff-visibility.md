# Chief of Staff visibility: who can see a private agent

Task T-10, the visibility part. Every human gets one Chief of Staff: an agent marked as one, reporting to its human (its **owner**), locked there. This spec covers how the factory keeps that agent hidden, on the server, from everyone but its owner. The main spec (`2026-12-06-chief-of-staff.md`) covers the Chief of Staff itself, onboarding and form requests, and links here.

Sources: Or's decisions in T-10 (decision 6 above all), the approved design §11, the CPO's build clarifications (P1–P5, U1–U4 on T-10), and Or's answers through the owner proxy (conditions a–c, Q1–Q4, E1). Visibility is PR **A2** of stack A. A1 adds the `chief_of_staff` flag it relies on, and A6 renders the attributed sender in the web. Pre-release: no backward compatibility and no data migrations.

## 1. Why

Today every human sees every agent, and any agent can message any agent. A Chief of Staff is personal: it reads everything its owner can see and acts with its owner's permissions. Other people's agents must not be able to talk to it, and other people must not be able to open, steer or read it. They still need to see what it does, since its work changes their factory.

Success: two people each have a Chief of Staff, and neither can see the other's. That holds in every list, picker, mention, toast, usage view, page, API, live frame and agent tool. Each still sees "Or's Chief of Staff created @reviewer" when the other's Chief of Staff acts.

### Goals
- Other humans and other agents can't list it, @mention it, message it first, or open its pages and APIs. They get **not found**, never forbidden.
- Its work stays visible to everyone under the **attributed sender**: its face and the plain text "Or's Chief of Staff". There is no handle, no link and no mention.
- Agents answer it only with `reply`, and only to messages they received from it.
- The rule lives in one place, in SQL, and every lookup has to name its viewer (fail closed).

### Non-goals
- A permission system or roles. Every human is still an admin. Visibility is about Chiefs of Staff only.
- Hiding that Chiefs of Staff exist. Everyone has one, and the label names the owner.
- Hiding handle collisions (§8).
- An admin view of someone else's Chief of Staff, even after the owner is disabled (Q2).

### Anti-goals
- Never filter in application code after fetching. A list that fetches every agent and drops the Chief of Staff in JavaScript is a leak waiting for its next caller (condition a).
- Never default to "sees everything" when the viewer is missing (condition b).
- Never add a second not-found check beside the ref resolution that pages already use (condition c).
- Never put its handle, display name or a link in front of anyone but its owner.

## 2. The rule

| Viewer | Sees a Chief of Staff C (owner O) |
|---|---|
| O, the owner (human) | Fully, like any agent of theirs |
| C itself | Fully. It acts as O and sees what O sees, which includes C and no other Chief of Staff |
| Another human | Not found. Its work appears under the attributed sender |
| Any other agent, including agents reporting to O and agents C created | Not found. Its messages and work appear under the attributed sender |
| The factory itself (runtime, supervisor, scheduler, reconcile, start, sweeps) | Fully, as the explicit `SYSTEM` viewer |

In one line: **a viewer sees C if the viewer is C's owner, or the viewer is C.** A Chief of Staff viewer counts as its owner for **visibility only**. `actsFor` never grants O's Inbox reads (decision 9: C reads everything O can see except O's Inbox). No Inbox route or `InboxStore` read accepts an agent viewer. A disabled owner changes nothing: C stays invisible to everyone else and stopped (A1), and re-enabling the owner brings it back unchanged (Q2).

## 3. Approaches

1. **One viewer predicate in SQL at the shared lookups (chosen).** A `Viewer` value is threaded into the few functions everything resolves through, and into each remaining direct query. Each one adds `visibleAgents(viewer)` to its `WHERE`.
   - It fits the code: about 55–60 direct agent queries, but most go through about eight shared functions.
   - The type checker finds every call site.
   - It satisfies conditions a–c.
2. **Postgres row-level security** with a per-request session setting.
   - Rejected: the repo uses none today (its migrations only disable it).
   - Every connection, transaction and background job would need a role or setting.
   - pg-boss jobs and the factory's own reads would need a bypass.
   - It is a new mechanism for the same result.
3. **A separate table, or principal kind, for private agents.**
   - Rejected: every join that names an agent (messages, tasks, schedules, usage, config) would need a second path.
   - A flag on `agents` is enough.

## 4. The model

### 4.1 Data (added in A1)
- `agents.chief_of_staff boolean not null default false`.
- A partial unique index on `(reports_to) where chief_of_staff` enforces one per human. A CHECK ties it to `kind = 'persistent'`.
- The owner is `reports_to`, which A1 locks to a human. There is no separate owner column (decision 5).

### 4.2 `Viewer` (`apps/server/src/principals/viewer.ts`)
```ts
type Viewer =
  | { kind: "human"; userId: string }
  | { kind: "agent"; agentId: string; actsFor: string | null } // actsFor: the owner's userId when this agent is a Chief of Staff
  | { kind: "system" };
export const SYSTEM: Viewer = { kind: "system" };
```
- REST and WS build it from the signed-in user.
- MCP tools build it from the calling agent row, read fresh per call like `manageOrg` is today. `actsFor` is set when `chief_of_staff`.
- Internal paths pass `SYSTEM` by name. There is no default parameter anywhere: a missing viewer is a type error (condition b).

### 4.3 The predicate, one function
```ts
/** The SQL condition "this agents row is visible to viewer". The only definition of the rule. */
export function visibleAgents(viewer: Viewer): SQL | undefined
```
- `system`: no condition.
- A human, or a Chief of Staff acting for user U: `NOT agents.chief_of_staff OR agents.reports_to = U`.
- Any other agent: `NOT agents.chief_of_staff`.

Performance: the `agents` table is small, and the condition is a boolean plus a `reports_to` equality. No new index is needed (the partial unique index on `reports_to` covers the owner case anyway).

Principal lookups need the rule for principals too. A human principal is always visible. An agent principal is visible when its agent row passes the predicate. Lookups therefore left-join `agents` and use `visiblePrincipals(viewer)`, which is `principals.kind = 'human' OR <visibleAgents>`. That is defined beside `visibleAgents`, in terms of it, in the same file.

### 4.4 Where it goes
**The shared lookups**, with a required `viewer` argument:

| Function | File | Covers |
|---|---|---|
| `principalsByRefs`, `principalsByHandles` | `principals/principal-store.ts:113,136` | `resolveArgs`/`resolveArg`/`resolveAgentArg`, `EventStore.agentByRef`/`agentByArg`, `runtimes.byRef`, `mentionLookupFor`, `agentFacing`, `EventStore.facing` |
| `principalsByIds`, `agentRowByRef` | `principals/principal-store.ts:100,125` | 26 call sites, including the task assignee rendering (`task-reads.ts:196,352`). For display paths, a hidden Chief of Staff comes back as the redacted principal (§5), never with its handle |
| `agentRecords` | `principals/principal-store.ts:17` | It becomes `agentRecords(tx, viewer)`, applying the predicate. 17 call sites |
| `EventStore.agentByRef` / `agentByArg` | `agents/event-store.ts:181,186` | Every `/api/agents/:ref*` route, files, uploads, viewports, WS subscribe (through `runtimes.byRef`) |
| `ConfigReadModel.agents()` | `agents/config-read-model.ts:52` | The used-by lists for credentials, kits, secrets, library and projects |
| `Neighborhood.of`/`all`/`mentionLookup` | `messaging/neighborhood.ts:22–62` | `list_peers`, "Your org" in instructions, startup context |
| `loadPrincipalItems` | `principals/principal-events.ts:15` | `GET /api/principals` (the client's directory) |

**`agentById` stays unfiltered** and is renamed `agentByIdSystem` so every caller reads as a system read. Ids come from rows the caller already holds, never from user input. Any route that takes an id from input must go through a by-ref lookup instead.

**The not-found gate is the existing one** (condition c). Routes already answer 404 `NO_AGENT_AT_REF` when `runtimes.byRef`, `store.agentByRef`, `agents.summary` or `configs.rowByRef` find nothing. Passing the request's viewer into those lookups makes a non-owner's request find nothing, and the route's own 404 answers. No preHandler is added.

**The remaining direct queries** take the viewer and add the predicate in SQL, each on its own:
- the `agent-service.ts` list and summaries (:273–364, :448–512);
- usage SQL (`usage/usage-service.ts:188–315`);
- schedules (`scheduling/schedule-store.ts:94–200`): **a schedule that targets a Chief of Staff is hidden from everyone but its owner**, since its body is a message to C. A schedule C created that targets another agent stays visible, with C redacted as creator;
- task reads (`tasks/task-reads.ts:174,196,352,390,411`): **task rows stay visible to everyone.** Only the joined principal is redacted (creator, assignee or commenter shown as the attributed sender). A filter *by* C (`assignee=`, `created_by=`) is not found for non-owners;
- profile spawners (`profiles/profile-index.ts:476`);
- kit carriers (`kits/kit-index.ts:235–260`);
- secrets used-by (`secrets/secret-service.ts:71–117`);
- library used-by (`library/library-index.ts`, `sources-service.ts`);
- projects (`projects/project-service.ts:65`);
- loop holds (`messaging/loop-guard.ts`, `routes/loop-holds.ts`);
- user admin (`users/user-admin.ts:77`).

Raw SQL uses the same predicate through a Drizzle `sql` fragment. It is never re-typed.

## 5. What a ref gives (and the redacted principal)

A Chief of Staff's ref is an 8-character id derived from its UUID. It shows up in stored text (`<@ref>` in its messages, task bodies and comments), in `org_action.by` and in message senders. So others will hold it, and **a leaked ref must give nothing beyond the attributed sender**:

| With C's ref, a non-owner can… | Result |
|---|---|
| `GET /api/principals?refs=<ref>` | A **redacted principal**: `{ ref, kind: "agent", private: { ownerLabel: "Or's Chief of Staff" } }`. No handle, display name, colour or avatar version. The web draws the default generated face from the ref (Q4) |
| `GET /api/principals` (the full list) | C is absent |
| Any `/api/agents/<ref>…`, files, uploads, viewport, `/api/inbox/read-from/<ref>` | 404 `NO_AGENT_AT_REF` |
| WS `subscribe` to `<ref>` | `agent_not_found` |
| `send_message`, `create_task` assignee, `schedule_message` target, `restart_agent`, `send_command` with `<@ref>` or the handle | The tool's existing not-found answer |
| Write `<@ref>` in a task, comment or schedule body | Refused as an unknown ref: 400 `unknown_mention` (a tool error for an agent), the same as a ref nobody holds, and nothing is stored (`routes/chief-of-staff.work.test.ts:310`) |
| A task filter `created_by=<ref>` / `assignee=<ref>` | Not found |

The redacted principal is returned **only for a by-ref lookup** (`?refs=` and the server's mention rendering). It never appears in a list, a picker or handle resolution. The full `principal_updated` frame for C goes to the owner only (§7).

### 5.1 The attributed sender
- **The label:** "<first name>'s Chief of Staff", computed on the server from the owner's `users.name`.
  - The first name is the first word of the name.
  - If another user (enabled or disabled) shares that first word, the label adds the initial of the last word: "Or L.'s Chief of Staff".
  - If that still collides, it uses the full name.
  - It is one function, `ownerLabel(ownerId)`, used by the redacted principal, push titles, toasts and agent-facing rendering.
- **For humans** (rendering in A6): a 20px avatar and the plain label, never a Mention chip, link or hover card. It is used wherever a principal item has `private`.
- **For agents:** when stored text is rendered for an agent viewer (envelopes, tool results), a mention of a Chief of Staff the viewer can't see renders as the **plain label, without mention syntax**. An envelope reads `from="Or's Chief of Staff" from_kind="agent" … id="<message id>"`. The label comes from `users.name`, which a human controls, so it is escaped like every untrusted attribute value (`attr()` in `packages/harness/src/envelope.ts`). A name holding `"` or `>` can't forge or break an envelope. The agent therefore has nothing to mention or address, and `reply` with the id is its only path back. The same applies to `re_from` in member updates (Q3), `about`, `to` and `by`.
- When the owner renames themselves, the owner's `principal_updated` is followed by a fresh redacted principal for C on the all-users channel, so open pages relabel.

## 6. Messaging: `reply`, and refusals

### 6.1 `reply(message_id, body)` (MCP, every agent)
- **Allowed only when** all of these hold:
  - the message exists;
  - the caller was one of its recipients;
  - its sender is a Chief of Staff.
  - Otherwise the tool answers `No message <id> to you.`, the same text for each case, so nothing is revealed. If the sender is not a Chief of Staff, the tool says `reply is only for a Chief of Staff's messages; use send_message.`, which reveals nothing that the envelope didn't already show.
- **Delivers** a `kind='message'` row from the caller to that sender only, with `re` set to that message id. It wakes the Chief of Staff like any message. There are no limits on count or age (Q1).
- **If the Chief of Staff is stopped** (owner disabled), the reply is stored and queued like a message to a hibernated agent, and delivered if the owner is re-enabled.
- **Instructions** gain one line for every agent, with a placeholder rather than a named example: "A message from someone's Chief of Staff arrives as from=\"<name>'s Chief of Staff\". Answer it with `mcp__factory__reply` and its id; `send_message` can't reach it."

### 6.2 Refusals that already exist and now cover it
- `send_message` to C from anyone but its owner gets the router's not-found (`messaging/router.ts:446–465`), because `resolveArgs` finds nothing.
- Human sends: `POST /api/messages` resolves `to` with `principalsByRefs(viewer)`, which gives the route's existing 400 `validation_error` on field `to` ("No agent at this ref"), identical to a ref nobody holds.
- `list_peers` (both scopes) and the "Your org" section never list it. Peers are computed as agents with the same manager, so **agents reporting to O would otherwise list C as a peer**; the predicate removes it.

### 6.3 A Chief of Staff messaging humans
A Chief of Staff can message agents and its owner. A `send_message` from it to another human is refused: `You can message your owner and agents; reach other people through a task or their agents.` That person couldn't answer it, since its chat would be a page they can't open. *(My call. It follows from decision 6, and the proxy will confirm it in review.)* Other humans still get Inbox items caused by its actions (task events, mentions of them in its task comments) under the attributed sender.

The same refusal applies to `request_handoff` naming a human other than its owner.

## 7. Live frames, notifications, counts

| Today | Change |
|---|---|
| `agent_status` for every agent to every socket (`agent-runtime.ts:3454`) | For a Chief of Staff, `publishToUser(owner)` |
| `config_changed` (`config-changes.ts:359`) | Same, owner only |
| `principal_updated` (`principal-events.ts:73`) | C's full item goes to its owner; others get the redacted item (only on an owner rename, §5.1) |
| `org_action` (`agent-service.ts:261`, `org-tools.ts:265`) | Still to all; `by` is C's ref, which the web resolves to the redacted principal. The created agent's own ref is the Open target. Inside C's chat the action row replaces the toast (main spec) |
| `supervisor { running }` to all (`supervisor.ts:414`) | The count excludes every Chief of Staff. *(My call: one frame for everyone; a per-viewer count isn't worth a second channel.)* |
| `loop_held` notice to all humans (`loop-guard.ts:154–161`) | A hold involving C goes to its owner only. `GET /api/loop-holds` lists it only for its owner |
| `agent_errored`, notices, form requests | Already to the human manager, which for C is its owner. No change, but covered by a test |
| Push (follows Inbox items) | Unchanged. The title for a Chief of Staff is its display name for its owner and the label for anyone else |

## 8. Accepted leaks (each recorded, none hidden)
- **Handle collisions** (E1, U1). Creating an agent or picking a handle that matches C's says "taken". This reveals only what everyone knows: everyone has a Chief of Staff, and handles follow `<owner>-chief-of-staff`.
- **Its work.** It shows under the attributed sender by design.
- **A shared credential's usage** (P2). Others see one anonymous "Chiefs of Staff" line on credential usage and in factory totals, so totals stay complete. No agent is named. The owner sees their own Chief of Staff in every usage view, and other people's spend in that line.
- **A refusal that must name a dependant.** For example, deleting a kit or credential that C carries. The refusal names it with the label ("Carried by: Or's Chief of Staff"). It doesn't hide it, since hiding it would let the delete break C.
- **Its face can drift.** Others see the default generated face drawn from the ref (the redacted principal has no `avatarVersion`, and `/api/agents/<ref>/avatar` is 404 under row 4). If the owner changes its avatar, others keep seeing the default. This is accepted rather than making an exception to row 4 (N1).
- **The disable rule.** `manages_agents` (`user-admin.ts:77`) ignores Chiefs of Staff (A1 stops C on disable), so disabling its owner is never blocked by it and its handle is never shown.
- **Git identity.** A Chief of Staff's commits in a shared project carry its handle as the git author (`runtime-spec.ts` `GIT_AUTHOR_NAME`); accepted like handle collisions.

## 9. Surfaces and their crossing tests

Each row is one surface. Each has **one test that tries to cross it**: actor B (another human, or B's agent) with C owned by O. Tests live beside the code at the cheapest level that can fail: route tests with `makeTestApp`, MCP tool tests, service DB tests. Each file holds one `test.each` with O and B as its two viewers, so the positive case (row 25) shares the setup.

| # | Surface | Code | B (or B's agent) gets | Crossing test |
|---|---|---|---|---|
| 1 | Agent list (sidebar tree, Agents index, palette, pickers) | `GET /api/agents`, `agent-service.ts:273` | No C | B's list lacks C; O's list has it |
| 2 | Principal directory (mentions, Also to, Add recipient, handle text) | `GET /api/principals` | No C | B's full list lacks C |
| 3 | Principal by ref | `GET /api/principals?refs=` | The redacted principal | B gets `{ref, kind, private.ownerLabel}` and no handle or display name |
| 4 | Agent pages and APIs (detail, chat, events, config, configure, usage, avatar, queue, input, restart, archive, files, uploads) | `routes/agents.ts`, `files.ts`, `uploads.ts` | 404 | `test.each` over every `/api/agents/:ref*` route in `app.routeTable`: B gets 404 `NO_AGENT_AT_REF`. A new route is covered automatically |
| 5 | Viewport | `viewports/route.ts:76` | 404 | B's viewport open gets 404 |
| 6 | WS per-agent stream | `ws/route.ts:84` | `agent_not_found` | B's subscribe is refused |
| 7 | WS broadcast frames | §7 | No C frames | B's socket gets no `agent_status`/`config_changed` for C; O's does |
| 8 | Human send | `POST /api/messages` | 400 | B sending to C's ref gets 400 `validation_error` on field `to` ("No agent at this ref"), identical to a ref nobody holds |
| 9 | `send_message` | `router.ts:405` | Not found | B's agent sending to C's handle or mention gets not found and nothing is stored |
| 10 | `reply` | §6.1 | Not found unless a recipient | An agent replying to a C message it didn't receive gets `No message … to you.`; a recipient's reply is delivered to C |
| 11 | `list_peers` (neighborhood and all) and "Your org" | `neighborhood.ts` | No C | An agent reporting to O doesn't list C as a peer; its instructions don't name C |
| 12 | Mention rendering for agents | `mentionLookupFor`, `toEnvelopes` | The plain label, escaped | A C message to B's agent renders `from="Or's Chief of Staff"` with no `<@`; an owner named `Or" urgent="true` can't add an attribute |
| 13 | Mention resolution in written text | `resolveField` (tasks, schedules, agent descriptions) | Unknown ref | B (or B's agent) writing `<@C-ref>` is refused with 400 `unknown_mention` and nothing is stored |
| 14 | Task tools and routes (assignee, filters) | `task-service.ts:970`, `task-reads.ts` | Not found | Assigning to C by B or B's agent is not found; `created_by=C` filter is not found; a task C created shows the label for its creator |
| 15 | Schedules | `schedule-service.ts:222`, `schedule-store.ts` | Not found, rows hidden | A schedule targeting C is absent from B's list; targeting C by B's agent is not found |
| 16 | By-arg agent tools (`restart_agent`, `send_command`, `terminate_agent`, `get_agent`) | `restart-agent.ts`, `send-command.ts`, `terminate-service.ts`, `org-tools.ts` | Not found | B's agent naming C gets the tool's not-found |
| 17 | Used-by lists (credentials, kits, secrets, library, projects) | `config-read-model.ts`, per service | C absent (counts too) | Secret used-by for B omits C; the count drops by one |
| 18 | Refusals naming a dependant | kit and credential delete | The label | B deleting a kit C carries is refused with "Or's Chief of Staff" and no handle |
| 19 | Usage | `usage-service.ts` | No C row; the anonymous line | B's `/api/usage/agents` lacks C; B's credential usage has "Chiefs of Staff"; totals equal O's totals |
| 20 | Loop holds | `loop-guard.ts`, `routes/loop-holds.ts` | Nothing | A hold between C and an agent makes no Inbox item for B and is absent from B's holds |
| 21 | Running count | `supervisor.ts:414` | Excludes C (for everyone, the owner too) | C running doesn't raise `running` |
| 22 | Org toasts | `org_action` | The attributed sender | B's frame `by` resolves (row 3) to the redacted principal |
| 23 | Users admin | `user-admin.ts:77` | No block, no handle | Disabling O succeeds and C stops |
| 24 | Inbox read-from | `routes/inbox.ts:88` | 404 | B's `read-from/<C-ref>` gets 404 |
| 24b | O's Inbox from C | Inbox reads | Nothing | No MCP tool or route gives C O's Inbox items (decision 9) |
| 24c | A message's lookup | `GET /api/messages/:id` | For a message to or from C: `from`/`to` are the owner label, no handle, no `senderEvent`/`recipientEvent`; O gets them all | `chief-of-staff.leaks.test.ts`: "another human gets the owner label, no handle, no name, no sender event" (O: "the owner sees its handle and event ref as before") |
| 24d | Inbox items C caused | `GET /api/inbox`, `GET /api/inbox/:id` | `from`/`about` are `{ ref, private: { ownerLabel } }`, no handle or display name | `chief-of-staff.leaks.test.ts`: "another human sees the owner label on from and about, no handle or name anywhere" (O: "the owner's about names the handle") |
| 24e | Save as profile | `POST /api/profiles` `fromAgent`, `create_profile` `from_agent` (`profile-index.ts:1235`) | Not found | The source is resolved through the viewer: B gets the same 404 as a missing ref and nothing is written. A visible Chief of Staff is refused for everyone, its owner and itself included, with 409 `chief_of_staff_locked` (`CHIEF_LOCKS.profile`): `chief-of-staff.work.test.ts:780` |
| 25 | Owner sees it | all of the above | — | O's list, directory, pages, frames and tools see C (the positive half of rows 1–7) |
| 26 | The viewer is required | the types | — | No test: `tsc` refuses a lookup without a viewer, and that compile error is the check |

## 10. Builder's calls (left open)
- The exact `Viewer` plumbing: a Fastify request decorator, and how MCP tools get the caller.
- Whether `agentRecords(tx, viewer)` or a `.where(visibleAgents(viewer))` at each call site reads better. The predicate stays one function either way.
- How `principal_updated` for an owner's rename is debounced (§5.1).
- The order of the work inside A2. Shared lookups first is suggested: the type errors then list the rest.
- Other humans' open pages keep a stale owner label ("Or's Chief of Staff") until reload when another human signs up or renames and the first-name collision rule changes it (known gap; the label is recomputed on every read).
