# Inbox hides read and done items: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The default Inbox list hides items once they are read, and hides requests once they are resolved or seen 3+ days ago. A "Show read" toggle brings back the full list.

**Architecture:**
- One SQL visibility predicate in `InboxStore`, used by:
  - the list query's WHERE (default view);
  - a selected `visible` column (to flag `hidden` rows);
  - the badge and the notifier.

  There is no schema change.
- The web keeps the view in a URL search param (`read`) and keys the list query by view.
- The list gains a selected-item fallback, so an open item never drops out under the reader.

**Tech Stack:** Fastify + Drizzle (Postgres 18) server, zod schemas in `@brownie/shared`, React 19 + TanStack Router/Query web, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-16-inbox-read-items-design.md`. Read it before any task. DESIGN.md already carries amendments A1-A3.

## Global Constraints

- **Rule groups.**
  - Request notices: `handoff_requested`, `form_requested`, `loop_held` (`messages.kind = 'system'`).
  - Tasks: inbox kinds `mention`, `task_event`.
  - Everything else: other `system` notices and `credential` items.
  - Chats (`messages.kind = 'message'`) are unchanged.
- **The 3-day line:** `REQUEST_SEEN_TTL_MS = 3 * 24 * 60 * 60 * 1000`, measured against `inbox_items.read_at`, with "now" from the shared clock (`this.d.store.clock()`).
- **"Resolved" per request kind:**
  - handoff: `handoff_requests.resolved_at is not null`;
  - form: effective state (`form-view.ts` `effective.state`) is not `'open'`;
  - loop: `loop_holds.resumed_at is not null`, or either agent's `terminated_at` / `archived_at` is set;
  - a request whose row is missing (null FK, deleted row) counts as resolved.
- **Copy (exact):**
  - toggle label `Show read`;
  - empty state line 1 `You're all caught up.`;
  - empty state line 2 `Read items are hidden.` followed by the link text `Show read`.
- **Tests and commands:**
  - Never run the full suite (`pnpm test`, `pnpm test:fast`, `vitest related`, `--changed`). Run only named test files: `pnpm vitest run <files>`.
  - Typecheck the touched package: `pnpm --filter @brownie/server exec tsc --noEmit` / `pnpm --filter @brownie/web exec tsc --noEmit` / `pnpm --filter @brownie/shared exec tsc --noEmit`.
  - Lint touched files: `pnpm biome check <files>`.
- **Database:** server tests run against the dev's Postgres on port **5541** (container `postgres:18`).
  - Start it once if it is not up: `docker ps --filter name=tl-inbox-dev-pg -q | grep -q . || docker run -d --name tl-inbox-dev-pg -e POSTGRES_USER=brownie -e POSTGRES_PASSWORD=brownie -e POSTGRES_DB=brownie -p 5541:5432 postgres:18`.
  - Pin it on every command: `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie`.
  - Never use 5432, 3000 or 3001. The app, when run, uses `PORT=3241` and its own `FACTORY_HOME=/tmp/tl-inbox/home`.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "…"`, with no Co-Authored-By trailer.
- **Git:** no `git stash`, no force-push, no merge.
- **Files:** scratch only in `/tmp/tl-inbox`. Screenshots go to `/tmp/tl-inbox/shots` and are attached with `gh pr comment 437 --attach <file>`, never committed.
- **Test rules (AGENTS.md):** no class or style assertions; test roles, names, text, `aria-*`, focus; mock only boundaries; real Postgres.

## Review Focus

1. **A request seen 2 days 23 h ago vs 3 days 1 h ago.** The first shows and the second hides. Test it with the clock, not real time (Task 1).
2. **A loop hold whose agent was archived** while the user had it unread: hidden at once, and not in the badge (Tasks 1 and 3).
3. **A deleted session's held loop** (`messages.loop_hold_id` set to null by `deleteSessionRows`) must not throw and must count as resolved (Task 1).
4. **Paging over a page where many rows are hidden:** the cursor still yields every visible row exactly once (Task 2).
5. **Mark all read in the Show read view, over an unread `hidden` row:** the badge must not drop below the server's count (Task 7).

---

## Server

### Task 1: The visibility predicate and the default list

**Files:**
- Modify: `apps/server/src/inbox/inbox-store.ts` (new predicate builders near `knownRows`; `inboxPage` WHERE at about line 692)
- Create: `apps/server/src/inbox/inbox-visibility.db.test.ts`

**Interfaces:**
- Produces, module-private in `inbox-store.ts`:
  - `const REQUEST_NOTICES = ["handoff_requested", "form_requested", "loop_held"] as const`
  - `export const REQUEST_SEEN_TTL_MS = 3 * 24 * 60 * 60 * 1000`
  - `function resolvedRequest(): SQL`: true for a request message whose request is resolved or missing.
  - `function visible(now: Date): SQL`: the spec's rule table. For a request: `not resolved and (read_at is null or read_at > now - TTL)`; otherwise: `read_at is null`.
- `inboxPage` signature grows `o.all?: boolean`. Without `all`, the WHERE adds `visible(clock())`.

- [ ] **Step 1: Write the failing tests** in `inbox-visibility.db.test.ts`.
  - Fixture: copy the setup from `inbox-store.publish.test.ts` (`createTestDb`, `EventStore`, two users, `insertAgent` x2).
  - Clock: give the `EventStore` a settable clock. `testInbox(t.db, { clock: () => now, agentByRef: store.agentByRef.bind(store) })`.
  - Seed request rows with SQL inserts shaped like those in `mcp/tools/request-handoff.db.test.ts`, `forms/form-lifecycle.db.test.ts` and `messaging/loop-guard.db.test.ts`. Create each notice through `inbox.createHumanMessage({ kind: "system", notice, subjectAgentId, handoffRequestId | formRequestId | loopHoldId, to: { userId: "u1" }, body: "x", urgent: false })`.
  - `test.each` "a {kind} item shows while unread and hides once read" over: a `mention` (with `taskId`), a `task_event`, an `agent_errored` notice, a `credential` item. Assert `items.map(i => i.id)` contains the item before `markRead` and not after.
  - "an open handoff request stays after it is read; hidden once resolved". Resolve by setting `resolved_at`/`resolution='handed_back'`.
  - "an open form request stays after it is read; hidden once answered, and once overdue". Overdue: set `created_at` 25 h back, so `effective.state` reads `expired`.
  - "a held loop stays after it is read; hidden once resumed, or once either agent is archived, or terminated" (`test.each` over the three).
  - "a seen open request hides 3 days after it was first seen": set `read_at = now - 3d + 1h` and it shows; then `now - 3d - 1h` and it hides.
  - "an unseen resolved request is hidden".
  - "a loop_held notice whose hold was deleted (loop_hold_id null) is hidden and the page still loads".
  - "chats still come back as `chats`, never as items" (unchanged; guards the WHERE).
  - "Mark all read hides read notices but leaves an open request (its 3-day clock started); `undoReadAll` with its stamp brings every row back". This is spec P5: the requests staying is certainty 5.

- [ ] **Step 2: Run them and see them fail**

  Run: `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie pnpm vitest run apps/server/src/inbox/inbox-visibility.db.test.ts`
  Expected: the hide-once-read / resolved cases FAIL (items still listed); the stay cases pass.

- [ ] **Step 3: Implement `resolvedRequest()`, `visible(now)` and the `inboxPage` filter**
  - Write each kind's check as a correlated `exists`/`not exists` on the message's own FK column (`messages.handoff_request_id`, `form_request_id`, `loop_hold_id`), with a `case messages.notice …` dispatch. A null FK is resolved.
  - For forms, reuse `overdue` / `effective.state` from `../forms/form-view.ts`; don't restate the TTL.
  - Keep `o.unread || o.notify ? isNull(readAt)` as is.
  - Add `o.all ? undefined : visible(now)`.

- [ ] **Step 4: Run the tests and see them pass**, plus the existing callers:

  `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie pnpm vitest run apps/server/src/inbox/inbox-visibility.db.test.ts apps/server/src/inbox/inbox-store.publish.test.ts apps/server/src/agents/event-store.messages.test.ts`
  Expected: PASS. If an existing `event-store.messages.test.ts` case lists a read item, pass `{ all: true }` there. That keeps it about what it tests (paging, shape), not visibility.

- [ ] **Step 5: Commit** `feat(inbox): hide read and resolved items from the default list`

### Task 2: The Show read view, the `hidden` flag, `hasHidden`, paging

**Files:**
- Modify: `apps/server/src/inbox/inbox-store.ts` (`inboxRows` select, `InboxEntry`, `toEntries`, `inboxPage` return)
- Test: `apps/server/src/inbox/inbox-visibility.db.test.ts`

**Interfaces:**
- Consumes: `visible(now)` from Task 1.
- Produces:
  - `InboxEntry.hidden?: true`: set on any entry whose row is not visible now (in practice, only in the `all` view and on `inboxItem` by id). `inboxRows(where, now)` selects `visible: sql<boolean>` from the same builder.
  - `InboxEntry.waiting?: true`: set on a request entry (`handoff_requested`, `form_requested`, `loop_held`) that is not
    resolved, from the same `resolvedRequest()` builder, selected as a column. The web reads only this flag for the
    waiting cue (proxy review nit b: no client copy of "resolved").
  - `inboxPage(...)` returns `hasHidden?: boolean` on the first page only (no `before`). It is computed only when the default view's page is empty. It is an `exists` over the user's known non-chat items that are not visible.

- [ ] **Step 1: Write the failing tests**
  - "with `all`, every item comes back newest first, the hidden ones flagged `hidden: true`, the visible ones without the key".
  - "`inboxItem` by id returns a hidden item, flagged".
  - "`waiting: true` on an open handoff, an open form, and a held loop with live agents; absent on an overdue form, a resumed loop, a loop with an archived agent, a request whose row is missing, and on every non-request item".
  - "an empty default first page says `hasHidden: true` when read items exist, `false` when the inbox never had any; a non-empty page omits it".
  - "paging the default view with `limit = 2` over 6 items, 3 of them read, yields the 3 visible ids exactly once in order, and the last page's `nextCursor` is null".

- [ ] **Step 2: Run and see them fail.** Same command as Task 1, Step 2. Expected: FAIL on `hidden` / `hasHidden`.

- [ ] **Step 3: Implement.** Thread `now` once per call, so the WHERE and the flag agree.

- [ ] **Step 4: Run and see them pass.** Same command. Expected: PASS.

- [ ] **Step 5: Commit** `feat(inbox): the Show read view flags hidden rows`

### Task 3: The badge and the notifier count only visible items

**Files:**
- Modify: `apps/server/src/inbox/inbox-store.ts` (`unreadCount`, `inboxPage`'s `notify` branch)
- Test: `apps/server/src/inbox/inbox-visibility.db.test.ts`, `apps/server/src/push/push-service.test.ts` (run only, as a caller)

**Interfaces:**
- `unreadCount(userId)`: unread AND `visible(now)`, the same builder as the list and the notifier, never a second expression of the rule (proxy review nit a). Chats still count (they are unread and `visible` treats them as shown).
- The notifier path (`o.notify`) keeps unread and adds `visible(now)`.

- [ ] **Step 1: Write the failing tests**
  - "an unread request that resolved unseen (an overdue form; a loop whose agent was archived) is not in `unreadCount`".
  - "… nor in `inboxPage(u, undefined, 200, { unread: true, notify: true })`".

- [ ] **Step 2: Run and see them fail**

  `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie pnpm vitest run apps/server/src/inbox/inbox-visibility.db.test.ts`

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run them and the callers and see them pass**

  `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie pnpm vitest run apps/server/src/inbox/inbox-visibility.db.test.ts apps/server/src/push/push-service.test.ts apps/server/src/credentials/expiry-check.test.ts`

- [ ] **Step 5: Commit** `feat(inbox): the badge and notifications count only what the list shows`

### Task 4: `inbox_changed` when a held loop's agent ends

**Files:**
- Modify: `apps/server/src/inbox/inbox-store.ts` (new method)
- Modify: `apps/server/src/spawning/terminate-service.ts` (inside the `terminate` transaction, after `terminateRows`)
- Modify: `apps/server/src/agents/agent-service.ts` (`archiveRow`, inside the archive transaction)
- Modify: `apps/server/src/app.ts:677` and `:928` (pass `inbox` into both deps), `apps/server/src/agents/testing/agent-service-harness.ts:85`
- Test: `apps/server/src/inbox/inbox-store.publish.test.ts`

**Interfaces:**
- Produces: `InboxStore.changedForHoldsOf(exec: Exec, agentId: string): Promise<void>`. If an open hold (`resumed_at is null`) names the agent, it calls `this.changed(exec, "all")`, the same audience as `loop-resume.ts:65`.
- Both services get an optional `inbox?: Pick<InboxStore, "changedForHoldsOf">` dep (optional, like `forms?` in TerminateService).

- [ ] **Step 1: Write the failing test** in `inbox-store.publish.test.ts`: "an agent of an open hold ending tells everyone once, after commit; an agent with no open hold tells no one". Call `changedForHoldsOf` inside a `t.db.transaction`, then check `told` (`["everyone"]` / `[]`).

- [ ] **Step 2: Run and see it fail**

  `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie pnpm vitest run apps/server/src/inbox/inbox-store.publish.test.ts`

- [ ] **Step 3: Implement the method and call it from both paths.**

- [ ] **Step 4: Run and see it pass**, with the callers' files:

  `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie pnpm vitest run apps/server/src/inbox/inbox-store.publish.test.ts apps/server/src/messaging/loop-guard.db.test.ts apps/server/src/routes/loop-holds.db.test.ts`

  Then: `pnpm --filter @brownie/server exec tsc --noEmit`

- [ ] **Step 5: Commit** `feat(inbox): tell the Inbox when a held loop's agent ends`

### Task 5: Performance check (EXPLAIN ANALYZE)

**Files:**
- Create (scratch, not committed): `/tmp/tl-inbox/explain.ts`

- [ ] **Step 1: Seed a throwaway DB.** Use `createMigratedTestDatabase` from `@brownie/db` on 5541. Seed 1 user and 5,000 inbox items: 90% read; 200 requests across the three kinds; half of those resolved.

- [ ] **Step 2: Print the plans.** Run `EXPLAIN (ANALYZE, BUFFERS)` on the default first page, on a later page (with cursor), and on the `hasHidden` exists. Get the SQL with drizzle's `.toSQL()` from the same builders, so it is the real query.

  Run: `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie pnpm tsx /tmp/tl-inbox/explain.ts`

  Expected: the scan uses `inbox_items_user_created_idx`; the request lookups are `Index Scan using *_pkey`; each query runs in under 20 ms.

- [ ] **Step 3: Record the result.** Post the numbers as a PR comment: `gh pr comment 437 --body-file /tmp/tl-inbox/explain.md`.
  - Add an index (and a migration, through the repo's drizzle-kit flow) only if a sequential scan on a large table shows up, and say so in the comment.
  - Drop the database afterwards.

## Shared schema and route

### Task 6: Wire `hidden`, `hasHidden` and `?all=true`

**Files:**
- Modify: `packages/shared/src/messaging.ts:178` (`inboxItemSchema`: `hidden: z.literal(true).optional()`, `waiting: z.literal(true).optional()`)
- Modify: `packages/shared/src/inbox.ts` (`inboxPageSchema`: `hasHidden: z.boolean().optional()`)
- Modify: `apps/server/src/routes/inbox.ts` (query `all: z.enum(["true","false"]).optional()`, passed as `o.all` and ignored when `notify`; fix the stale "Home's panel" comment on `unread`: it is the notifier's)
- Test: `apps/server/src/routes/inbox.test.ts`

- [ ] **Step 1: Write the failing route tests.**
  - "GET /api/inbox hides a read item; with `?all=true` it returns it with `hidden: true`".
  - "an empty first page carries `hasHidden`".

- [ ] **Step 2: Run and see them fail**

  `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie pnpm vitest run apps/server/src/routes/inbox.test.ts`

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run, typecheck and lint**
  - `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie pnpm vitest run apps/server/src/routes/inbox.test.ts`
  - `pnpm --filter @brownie/shared exec tsc --noEmit && pnpm --filter @brownie/server exec tsc --noEmit`

  Expected: PASS, no type errors.

- [ ] **Step 5: Commit** `feat(inbox): ?all=true, hidden and hasHidden on the wire`

## Web

React notes:
- Use an explicit view value (`type InboxView = "live" | "all"`), never a `showRead` boolean prop threaded through components (composition: explicit variants).
- Derive the fallback row during render, as the chats' `lastSelected` does, not in an effect (rerender-derived-state-no-effect).
- Select only what each component needs from the query (`select`), so the toggle and the empty state don't re-render on every row change.

### Task 7: The query keyed by view, and cache helpers over both views

**Files:**
- Modify: `apps/web/src/features/inbox/api.ts`
- Modify: `apps/web/src/features/inbox/mark-all-read.tsx` (`useMarkAllRead(buttonRef, view)`)
- Test: `apps/web/src/features/inbox/inbox-read.test.tsx`

**Interfaces:**
- Produces:
  - `export type InboxView = "live" | "all"`
  - `export const inboxListOptions = (view: InboxView)`: key `["inbox"]` for `live`, `["inbox", "all"]` for `all`; the fetch adds `&all=true` for `all`.
  - `export const inboxQueryOptions = inboxListOptions("live")`, so the existing consumers (`row-menu.tsx`, `inbox-pane.tsx`, `mention-source.ts`, the route loader) stay unchanged.
  - `export const useInbox = (view: InboxView = "live")`, `useInboxChats(view = "live")`
  - `export const useHasHidden = (): boolean` (live view, first page's `hasHidden ?? false`, via `select`)
- `useInboxCache().setRead`/`setChatsRead`/`flipRows` update both list keys (`["inbox"]`, `["inbox","all"]`).
- The badge delta counts only rows without `hidden`:
  - `useOpenItem`: delta `item.hidden ? 0 : -1`, and the failure rollback mirrors it;
  - `useMarkAllRead`: `-[…ids].filter(not hidden).length`, with the rollback mirrored.

- [ ] **Step 1: Write the failing tests** in `inbox-read.test.tsx` (its existing fetch mock pattern):
  - "opening a `hidden` unread row in Show read turns it read and leaves the badge count alone".
  - "Mark all read over a page with one hidden unread row lowers the badge by the visible ones only".
  - "a row read in one view reads read in the other's cached page".

- [ ] **Step 2: Run and see them fail.** `pnpm vitest run apps/web/src/features/inbox/inbox-read.test.tsx`

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run and see them pass**, plus the other `api.ts` callers:

  `pnpm vitest run apps/web/src/features/inbox/inbox-read.test.tsx apps/web/src/features/inbox/inbox-list.test.tsx apps/web/src/test/inbox-route.test.tsx apps/web/src/test/read-from.test.tsx`

- [ ] **Step 5: Commit** `feat(web): the Inbox query by view; badge optimism skips hidden rows`

### Task 8: The Show read toggle and the `read` search param

**Files:**
- Create: `apps/web/src/features/inbox/show-read-toggle.tsx`
- Modify: `apps/web/src/routes/_app/inbox.tsx` (`validateSearch` adds `read: z.boolean().optional().catch(undefined)`; the header actions are `[MarkAllReadButton, ShowReadToggle]`, with the toggle rightmost; `PageHeader wrap wrapActions`; pass `view` to `InboxList` and `useMarkAllRead`)
- Modify: `apps/web/src/features/inbox/inbox-list.tsx` (prop `view: InboxView`, default `"live"`; on a view change, scroll the selected row into view if it is in the new list, else scroll the list's container to the top)
- Test: `apps/web/src/test/inbox-route.test.tsx`

**Interfaces:**
- `ShowReadToggle({ pressed }: { pressed: boolean })`:
  - a ghost `Button`, `aria-pressed={pressed}`, lucide `Eye` icon (`aria-hidden`) and the text `Show read` at every width;
  - pressed style: `aria-pressed:bg-selected aria-pressed:font-medium`, as in `zoom-toggle.tsx`;
  - on click: `navigate({ search: (s) => ({ ...s, read: pressed ? undefined : true }) })` (push; keeps `item`);
  - it focuses itself when the location state has `inboxFocusShowRead: true` (Task 10).

- [ ] **Step 1: Write the failing tests**
  - "Show read is a toggle button, not pressed by default; pressing it shows read items, sets `aria-pressed`, and Back undoes it". The mocked `/api/inbox` answers `all=true` with an extra read row.
  - "Show read is the header's last action; Mark all read precedes it". Order of the `button`s in the `banner`'s actions.

- [ ] **Step 2: Run and see them fail.** `pnpm vitest run apps/web/src/test/inbox-route.test.tsx`

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run and see them pass.** The same file plus `apps/web/src/features/inbox/inbox-list.test.tsx`.

- [ ] **Step 5: Commit** `feat(web): Show read toggle in the Inbox header`

### Task 9: The selected item never drops out (designer B2)

**Files:**
- Modify: `apps/web/src/features/inbox/inbox-list.tsx` (new prop `selectedItem?: InboxItem`; a `lastSelectedItem` ref beside `lastSelected`; the `live` memo pushes the fallback into `items` as `{ ...fallback, read: true }` when `selectedId` is an item id that is not in `items`)
- Modify: `apps/web/src/routes/_app/inbox.tsx` (pass `selectedItem`: the loaded row, else the pane's cached `inboxItemOptions(itemId)` data, read with `useQuery({ ...inboxItemOptions(id), enabled: false })`, so the pane's fetch is reused, not repeated)
- Test: `apps/web/src/features/inbox/inbox-list.test.tsx`

**Interfaces:**
- Consumes: `inboxItemOptions` (existing), `InboxView` (Task 7).
- The fallback goes through `interleave`, so it sorts into its own time slot. One older than every loaded page lands after the last loaded row, because items are never cut there.

- [ ] **Step 1: Write the failing tests**
  - "the selected item stays after it is read and the refetch drops it, with the pointer outside the list; it leaves once another row is selected".
  - "scrolled halfway, select a row, move the pointer to the pane, select the next row from the pane: the first selected row has left, and the new one is in the list and in view". Assert with `scrollIntoView` spied on the row link and the list's rows by accessible name.
  - "a deep link to a hidden item shows its row, read, in its time slot".

- [ ] **Step 2: Run and see them fail.** `pnpm vitest run apps/web/src/features/inbox/inbox-list.test.tsx`

- [ ] **Step 3: Implement.** Keep `[overflow-anchor:auto]` on the `ul`.

- [ ] **Step 4: Run and see them pass.** The same file plus `apps/web/src/test/inbox-route.test.tsx apps/web/src/test/inbox-pane.test.tsx`.

- [ ] **Step 5: Commit** `fix(web): the selected Inbox item stays while it is open`

### Task 10: The caught-up empty state

**Files:**
- Modify: `apps/web/src/features/inbox/inbox-list.tsx` (the `rows.length === 0` branch)
- Modify: `apps/web/src/components/empty-state.tsx` only if `EmptyState` can't take a second line. Prefer composing two `EmptyState`-styled lines in a `CaughtUp` component inside `inbox-list.tsx` over adding a boolean prop.
- Test: `apps/web/src/features/inbox/inbox-list.test.tsx`

**Interfaces:**
- Consumes: `useHasHidden()` (Task 7).
- In the `live` view, with `hasHidden` and no Chief of Staff reminder due, render `You're all caught up.` and then `Read items are hidden. ` + `<Link to="/inbox" search={(s) => ({ ...s, read: true })} state={{ inboxFocusShowRead: true }}>Show read</Link>`. Use the underline classes of the existing MEET_CHIEF link. Otherwise keep today's copy (and today's Chief of Staff reminder rule).

- [ ] **Step 1: Write the failing tests**
  - "an inbox with only read items says it's all caught up and links to Show read".
  - "following the link turns the toggle on and moves focus to it".
  - "an inbox that never had anything keeps 'Nothing in your inbox.'"

- [ ] **Step 2: Run and see them fail.** `pnpm vitest run apps/web/src/features/inbox/inbox-list.test.tsx apps/web/src/test/empty-states.test.tsx`

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run and see them pass.** The same files.

- [ ] **Step 5: Commit** `feat(web): the Inbox's caught-up empty state`

### Task 11: Request rows show "still waiting" (designer B1)

**Files:**
- Modify: `apps/web/src/features/inbox/inbox-row.tsx`. In `LineOne`, the loop's `Held` and the handoff's `· {state}` render in ink (`text-foreground`) while waiting and muted when resolved, as the form ask already does (N9). In `labelOf`, the state word moves to right after the sender: `From @dev, held, to @or, 10:22`.
- Test: `apps/web/src/features/inbox/inbox-row.test.tsx`

**Interfaces:**
- Consumes `item.waiting` (Task 2/6), the server's flag from `resolvedRequest()`. The web holds no copy of the
  "resolved" rule (proxy review nit b). There is no `isWaiting` helper.

- [ ] **Step 1: Write the failing tests**
  - "a request row with `waiting: true` renders its state word in the waiting variant (by role/data attribute, not colour); without it, the resolved variant".
  - "a read, held loop row's accessible name says 'held' right after its sender".
  - Do not assert colours (AGENTS.md); ink vs muted is checked in the browser in Task 12.

- [ ] **Step 2: Run and see them fail.** `pnpm vitest run apps/web/src/features/inbox/inbox-row.test.tsx`

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run and see them pass.** The same file plus `apps/web/src/features/inbox/form-row.test.ts`.

- [ ] **Step 5: Commit** `feat(web): a waiting request keeps its state word in ink`

### Task 12: Scoped checks and a browser pass

- [ ] **Step 1: Typecheck and lint.** Run `pnpm --filter @brownie/web exec tsc --noEmit && pnpm --filter @brownie/server exec tsc --noEmit && pnpm --filter @brownie/shared exec tsc --noEmit`, then `pnpm biome check` on every file the branch changed (`git diff --name-only origin/main.. | grep -E '\.(ts|tsx)$' | xargs pnpm biome check`). Expected: clean.

- [ ] **Step 2: Run the app on PORT 3241.** Use `DATABASE_URL=postgres://brownie:brownie@localhost:5541/brownie` and `FACTORY_HOME=/tmp/tl-inbox/home`, following the repo's `run` skill or README dev command. Write its pid to `/tmp/tl-inbox/app.pid`.

- [ ] **Step 3: Check and screenshot each view** to `/tmp/tl-inbox/shots`. Screenshot what is in scope:
  - the default list after reading a notice (the selected row stays, then leaves);
  - Mark all read leaving a waiting loop row with "Held" in ink;
  - Show read pressed, at 1280px and 320px;
  - the caught-up state.

- [ ] **Step 4: Attach the screenshots and stop the app.** Run `gh pr comment 437 --body "T-21 browser pass" --attach /tmp/tl-inbox/shots/<each>.png`. Stop the app by `kill $(cat /tmp/tl-inbox/app.pid)` only.

- [ ] **Step 5: Check the commits.** `git log --format='%an|%cn %b' origin/main..`. Every commit is Or Levi | Or Levi, with no trailer.

## Not in this plan (by spec or design decision)

- `hidesAt`: dropped in the design review.
- Narrow-width Back scroll anchoring: the designer's nit, "if cheap". Leave it unless Task 9's fallback already fixes it.
- A keyboard shortcut for Show read: no shortcut in v1.
