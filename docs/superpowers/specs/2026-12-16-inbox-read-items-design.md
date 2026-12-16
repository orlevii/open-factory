# Inbox hides items once read or done (T-21)

Status: spec, awaiting design review. Date: 2026-12-16.

## Intent

Today every Inbox item except chats stays in the Inbox list forever once read, so the list fills with things nobody
needs to look at again. Or wants an Inbox that holds only what still needs you: an item leaves once it is read or done,
and stays findable behind a "Show read" toggle. Chats keep today's behaviour (they show only while unread).

## Rules (Or's agreed design, 2026-12-16)

The default Inbox list shows an item when:

| Group | Items | Shown while |
|---|---|---|
| Tasks | inbox kinds `mention`, `task_event` | unread |
| Requests | `@brownie` notices `handoff_requested`, `form_requested` (forms and access requests), `loop_held` | **not resolved** AND (unread OR first seen less than 3 days ago) |
| Everything else | other `@brownie` notices (agent errored, server restarted, form answered, ...), `credential` items | unread |
| Chats | `kind = 'message'` messages | unchanged: `chats`, unread only |

"Show read" shows the full list as today: every item, read and unread, newest first, in one list.

### What "resolved" means, per request kind (derived, no stored flag)

- `handoff_requested`: its `handoff_requests.resolved_at` is set (handed back, ended, replaced, expired).
- `form_requested`: its effective state (`form-view.ts` `effective.state`, so an overdue open request reads expired)
  is not `open`.
- `loop_held`: the hold is resumed (`loop_holds.resumed_at` set) OR either of its agents is terminated or archived.
  Nothing is left to decide. `loop_holds` has no other end state.

A request whose row is missing (deleted) counts as resolved.

### What "first seen" means

`inbox_items.read_at`. Every item shown in the pane is read after `INBOX_DWELL_MS` (1 s, `useDwellRead`), requests
included, so for a request `read_at` is when the person first saw it. `resolveMessage` also writes it (coalesced),
but a resolved request is hidden anyway. A same-person handoff update (`reopen`) clears `read_at` and re-dates the
item, so its clock starts again.

### Decided edge cases

- **A request resolved before it was ever seen** is hidden at once and does not count in the badge (proxy P1, 4/5).
- **Mark all read** hides everything it marks except requests still waiting. Those are only marked seen, which starts
  their 3-day clock (P5: 5/5 that requests stay, 3/5 that the rest vanish at once). Undo clears exactly that stamp
  (unchanged `undoReadAll`), so every row it hid comes back, and the requests' clocks reset.
- **The open item never vanishes under the reader** (P4, 4/5). After its dwell-read, the selected row stays while it
  is selected, and the whole list holds still while the pointer or focus is inside it (`useHeldList`'s hold, existing).
  The row drops out when the person moves on. **New web work:** `useHeldList` only holds rows while the pointer or
  focus is inside the list. A selected row that leaves `live` while the pointer is outside (the usual case: reading in
  the pane) is dropped. Only chats have a fallback today (`lastSelected` / `selectedChat` in `inbox-list.tsx`). Items
  get the same one: the last-seen selected item, or the pane's loaded item, is pushed into `live` as a read row,
  sorted into its own time slot by `interleave`, so it never jumps.
- **The 3-day line** is evaluated when the list is fetched. No timer; the item leaves on the next refetch
  (`inbox_changed`, focus, navigation).
- **A deep link to a hidden item** (`/inbox?item=…`) still opens it. The pane loads the item by id (`inboxItem`,
  unfiltered), and the selected-item fallback above gives it a row in its time slot. If it is older than the loaded
  pages, it shows after the last loaded row (TL call). j/k from it moves to its neighbours in that order.

## Approaches considered

1. **One visibility predicate in the list query's WHERE (chosen).** It uses `read_at` plus each request's own state,
   joined or `exists`-subqueried in `inboxRows`. No schema change, and paging stays exact, because the cursor
   (`created_at|id`) pages over the filtered set. Cost: the request-state SQL lives next to `handoffsOf` / `formsOf` /
   `loopHoldsOf`. Keep one builder for "resolved" so the predicate and the wire state can't disagree.
2. **A stored `seen_at` / `hidden_at` column written by every path.** Rejected. `read_at` already is "first seen", a
   stored resolution means every resolver (including the form expiry, which writes nothing today) has to write it,
   and that makes two sources of truth.
3. **Filter in TypeScript after the page query.** Rejected. Filtering after `LIMIT` gives short and empty pages and
   breaks the cursor.

## Server changes

- `InboxStore`: one `visible()` SQL predicate (rules above, using `now()` from the shared clock). Exported or reused by:
  - `inboxPage`: applied unless `o.all`. `o.unread` / `o.notify` (the notifier) also require visible, so a resolved
    but unread request (an overdue form, a resumed loop) no longer notifies.
  - `unreadCount`: counts visible unread items only (the badge). `unreadByAgent` is chats only: unchanged.
- `GET /api/inbox`: new query param `all=true` (Show read). It is ignored with `notify`. The cursor format is
  unchanged, and the cursor is only valid with the same `all` value (the client keeps them together, as a query key).
- No `hidesAt` field (dropped in design review: forms and handoffs expire within 24 h, so only loop holds ever reach
  the 3-day line, and a countdown would suggest a deadline that doesn't exist).
- `InboxEntry` / `inboxItemSchema`: new optional `waiting: true` on a request entry that is not resolved, from the same
  "resolved" builder; the web's waiting cue (design item 2) reads only this flag.
- `InboxEntry` / `inboxItemSchema`: new optional `hidden: true` on an item the default view would not show. It is set
  on any entry the default view would not show (the `all` view, and `inboxItem` by id for a deep link), computed from the same `visible()` predicate as a selected column, so the web can mute those
  rows without a copy of the rules.
- Performance (proxy note b). The list query is still driven by `inbox_items_user_created_idx` (user, created_at desc)
  with `LIMIT 51`. `visible()` adds, per candidate row, primary-key lookups only: `handoff_requests.id`,
  `form_requests.id`, `loop_holds.id` and `agents.id` from the message's own columns, so the cost grows with the rows
  scanned, not the table sizes. A long run of hidden rows means more rows scanned to fill a page, and it is bounded by
  the person's Inbox size. `hasHidden` is an `exists` that stops at the first hidden row, which in practice is near the
  top. The plan verifies both with `EXPLAIN ANALYZE` on a seeded test DB (thousands of items, mostly read). An index is
  added only if that shows a sequential scan.
- Not touched: `markRead`, `markAllRead`, `undoReadAll`, `resolveMessage`, `reopen`, `unreadChats`, `markReadFrom`.
  `inbox_changed` already fires on every write that can change visibility, except the passage of time (accepted) and a
  loop agent being terminated or archived. Check that those paths publish `inbox_changed` for the hold's notice; add
  it if they don't.
- The route's `unread` comment ("Home's panel") is stale: `/` redirects to `/inbox`, and only the notifier uses
  `unread`. Fix the comment.

## Web changes

- The Inbox route gets a "Show read" control (design: see Design review below). It is a URL search param on `/inbox`
  (survives Back and shared links, resets on a fresh visit; CPO agreed), and it is passed to the query (part of
  the query key).
- After a dwell-read or an Enter/click read, the cached row turns read as today. In the default view, the next
  refetch drops it; the selected-item fallback (see Decided edge cases) keeps it while selected, and `useHeldList`
  while held. No client-side copy of the visibility rules.
- Badge optimism: `setRead` and mark-all lower the cached badge by one for each unread row they read. A row with
  `hidden: true` (unread but not counted, e.g. a resolved request nobody opened, seen in Show read) must not lower it.
- Mark all read: the success toast and Undo are unchanged. Hidden rows leave on the refetch that `inbox_changed`
  triggers, and Undo brings them back the same way. `mark-all-read.tsx`'s optimistic count logic stays correct,
  because it is about read state, not visibility.
- j/k and the pane's next/previous move within the current (filtered or full) list.
- Empty state (CPO): when the default list is empty but read items exist, show "You're all caught up." and a muted
  second line, "Read items are hidden.", followed by a **Show read** link that turns the toggle on. An Inbox that has
  never had anything keeps today's copy. "Read items exist" comes from a cheap server flag on the first page:
  `hasHidden: boolean`, i.e. `exists` an item not visible. Computed only when the default first page is empty (its only consumer is the empty state).
- Toggle label (CPO): **Show read**. With it on, rows that would be hidden look muted (designer).

## Design review (designer, 2026-12-16)

Key fact: forms (`FORM_TTL_HOURS` 24) and handoffs (`HANDOFF_TTL_MS` 24 h, written by the expiry sweep) resolve
within a day, so in practice **the 3-day line only applies to loop holds**.

1. **Show read control.** A ghost toggle button in the Inbox page header with an `Eye` icon (never Caramel), the label
   "Show read" at every width, and `aria-pressed`. Pressed means the `selected` fill and medium weight. It is the header's
   **rightmost** action, with Mark all read to its left, so it never shifts when Mark all read hides at 0 unread. It is
   a `<button>` that navigates (push, not replace, so Back undoes it). The list swaps instantly. The selected row stays
   selected and in view if it is in the new list; otherwise the list goes to the top. The header passes `wrapActions`.
   Check at 320px and 200% text. If it is still crowded, Mark all read goes icon-only (`CheckCheck`, tooltip and
   aria-label "Mark all read") before Show read loses its label. No keyboard shortcut in v1.
2. **Request rows: waiting vs seen (blocking).** Three states, all built from existing styles:
   - New (unread): dot + medium weight, as today.
   - **Waiting (seen, unresolved): no dot, regular weight, muted sender. The ask or state word stays in ink.** This
     extends N9 (a form's open ask stays in ink once read) to a handoff's "· Open" and a loop's "Held", which are
     always muted today.
   - Resolved: all muted, as today.

   The accessible name puts the state word ("held" / "open") right after "Unread," / the sender. This is what explains
   "Marked 5 items as read." with 2 rows left.
3. **Caught-up empty state.** Two muted lines on the rows' grid: "You're all caught up." and "Read items are hidden.
   **Show read**". The link is inline on line 2, in the existing underline style (MEET_CHIEF's classes), and is a real
   `<a href="/inbox?…">`. After it is activated, focus goes to the header's (now pressed) Show read toggle. It sits
   under Mark all read's outcome line when both show.
4. **Rows inside Show read.** No new treatment: today's read styling, no opacity, no "hidden" badge or divider. A
   `hidden` unread row keeps its dot. `hidden` drives only the badge-optimism rule. Rows never leave in that view.
5. **Rows leaving.** No exit animation (DESIGN Motion: live lists apply without animation). The selected-item fallback
   is **required** (blocking). Keep `[overflow-anchor:auto]` on the `ul`. Mark all read and Undo: rows vanish and come
   back at once, and focus goes back to Mark all read (existing).
6. **Narrow (<1024, nit).** Tap a row, read the target, press Back: the row is gone, and scroll restoration lands about
   one row off. Restore anchored to the next row if cheap. Not blocking.

### DESIGN.md amendments (landed in this branch)
- A1: Empty states: the Inbox's caught-up state is two muted lines, the second ending in a Show read link.
- A2: Inbox rows: a request waiting on you keeps its ask or state word in ink once seen; resolved, it is muted.
- A3: Inbox components: the Show read toggle (as item 1).

## Goals, non-goals, anti-goals

- Goals: the default list holds only what needs you; nothing is lost (Show read); paging, badge and notify agree with
  the list.
- Non-goals: changing chats; archiving or deleting items; a per-user setting stored on the server; data migration.
- Anti-goals: a row disappearing while the person reads it or points at it; a waiting request leaving before it is
  resolved or 3 days old; the badge counting something the list doesn't show.

## Tests (for the plan)

- `inbox-store` DB tests: each group's visibility; request resolved per kind (handoff, form incl. overdue, loop
  resumed, loop agent archived); seen 3 days ago vs 2 days ago; mark-all leaves waiting requests and Undo restores
  everything; `all=true` returns everything; cursor paging over the filtered set; badge and notify use visible.
- Web: Show read param round-trip and `aria-pressed`; scrolled halfway, select a row, move the pointer to the pane,
  select the next row from the pane, and the selected row stays on screen; waiting request rows keep their state word
  in ink; selected item stays after dwell-read with the pointer outside the list, and leaves on
  moving on; a deep link to a hidden item gets a row; the caught-up empty state; reading a `hidden` row leaves the badge
  alone.

## Decision log

Full log with alternatives and certainty: in the GitHub decision issue. Calls rated 3 or lower: P2 (loop resolved
rule), P3 (Show read = full list), P5 (non-request rows vanish at once on mark-all), P6 (a seen, still-held loop
leaves the default list after 3 days; for Or: keep that, or exempt holds from the 3-day line?).
