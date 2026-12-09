# Chat day dividers (#352)

An agent's Chat never shows a date: speaker lines show a time only, and no divider marks a new day. So a message from an earlier day reads as today's. This spec adds day dividers to the Chat.

Sources:
- **Issue #352** (from the T-11 PR 1 design review, #348).
- **Or's answers through the owner proxy**, Q4–Q9 (2026-12-09). Each is rated 1–5 for certainty below; those rated 3 or lower are listed again in §8 for Or's review.
- **The tech lead's rulings** (marked T).
- **The design review of this spec** (2026-12-09, at bfa5b535). It changed two of the proxy's certainty-3 answers (§2.1: the midnight relabel, and which rows a divider goes before); both are in §8 for Or.

Every claim about today's code was checked against `bcc663a3` (main).

## 1. Scope

- **In:** the agent Chat (`apps/web/src/features/chat/chat-view.tsx`): its message rows, turn outcome lines, action rows and "and N more" folds, and form entries. The Inbox reading pane shows the same Chat, so the dividers appear there too, including the "New" scroll in §2.3.
- **Out: the Session timeline.** Certainty **2**, for Or's review.
  - The Chat and the Session share no row or grouping code. The Chat builds its rows in `chat-view.tsx` (`rowEls`, `continuesGroup`, `actionGroups`); the Session builds them in `apps/web/src/features/session/rows.ts` (`buildRows`), with its own virtualised list.
  - Doing both would be two separate implementations in one PR, so the Session has its own follow-up issue, #384.
  - The Session will reuse the same `Divider` component, the same labels and the same placement rule, so the two converge rather than drift.
- **Out:** dated times on speaker lines. Dividers replace them (Q4, certainty 4). The form entry's own date, from #348, stays as it is.

## 2. Behaviour

### 2.1 Where a divider goes
- A divider goes before the first row of each local calendar day, wherever the day changes between two rows (Q7, certainty **2**).
- **The top of the loaded list always has a label, "Today" included** (Q7, certainty **2**). So every row sits under a day label, and a time with no date never needs reading as "today".
  - **Why always:** with the midnight relabel below, a top label means midnight only rewrites text ("Today" becomes "Yesterday"). The proxy first ruled "no top label when the top is today". Under that rule, midnight would insert a new divider above the reader, and a short thread would jump down about 42px with no input from them, against Motion's "never insert above the pointer".
  - **What it costs:** one quiet line at the top of an all-today thread. It also dates the very first message.
  - The designer prefers this. The proxy leaned towards it once the midnight relabel was decided.
  - The only things that insert dividers are then a live row (the first message of a new day, appended at the bottom) and Load earlier (a user action).
- "Load earlier" adds rows above. The divider at the old top is recomputed with the rest. If the new rows end on the same day, that divider goes away; it never repeats.
- **A divider goes only before a row that starts its own speaker line:** a message, a form entry or a factory notice line. It is dated by that row's time (`createdAt`).
- **Rows that belong to a message take its day:**
  - action rows (aligned to the message body);
  - an "and N more" fold;
  - the working line and the turn outcome line, which keep their element and place.
  So a turn that crosses midnight never gets a divider among its action rows or above its outcome, and expanding a fold never adds one. A 00:01 action row shows under yesterday; it shows no date anyway.
  (Design review: this replaces the proxy's Q8, "placed by each row's own time", certainty 3.)
- **Midnight relabel:** dividers are derived at render from a `now` state, never stored. `now` updates in two ways:
  - from one `setTimeout` set to the next local midnight, re-armed after each firing;
  - on `visibilitychange` back to visible, which also covers a laptop waking from sleep, when timeouts drift.
  So "Today" becomes "Yesterday" at midnight, and the day's first new message gets its "Today" divider. With a label always at the top, the relabel only changes text in place, instantly, and inserts nothing (Motion: status labels change instantly).
  (This replaces the proxy's first Q4 answer, "no midnight timer". After the design review the proxy reversed it, certainty **4**: a label that goes stale breaks the rule that a time with no date means today, and DESIGN.md's Live rows already rules out stale relative labels.)
- **Motion:** a divider created by a live frame (the first message of a new day arriving) fades in with its row: opacity only, 150ms on `--ease-out`, per Live rows. It never fades on load, Load earlier, a pane retarget or a relabel. When Load earlier removes the old top divider, the anchor row keeps its place.

### 2.2 Labels
Labels use the viewer's local time zone (Q4, certainty 3):

| Day | Label |
|---|---|
| Today | Today |
| Yesterday | Yesterday |
| Earlier this year | `2 Dec` (`formatDay` in `apps/web/src/features/session/format.ts`) |
| Another year | `2 Dec 2025` (`formatDay`) |

"Today" also labels the top of an all-today thread (§2.1).

### 2.3 With the "New" divider
- When a day change and the first unread message fall on the same row, the day divider comes first and "New" comes directly under it. They are two dividers, never merged (Q5, certainty 3): one says when it was, the other where you left off.
- **Spacing:** 4px between the day divider and a "New" directly under it, the doc's "one muted block, 4px apart" rhythm. The pair keeps `my-3` outside it.
- **Scroll target:** today the pane scrolls `[data-new-divider]` to `block: "start"` (chat-view.tsx:257–260). When a day divider directly precedes "New", the pane scrolls to the day divider instead, so the first unread message never opens without its date. `data-new-divider` stays on "New" only.

### 2.4 Speaker grouping
- A day divider breaks a speaker run, as "New" already does (`grouped = !divider && …`). The first message after it gets its own speaker line, even if the same sender continues within 5 minutes (Q8).

## 3. Anatomy

There is one divider shape, shared with "New" (Q6, certainty 3).

| | Day divider | New divider (unchanged) |
|---|---|---|
| Layout | label left, then a 1px hairline (`bg-border`) filling the rest | same |
| Margins | 12px above and below (`my-3`) | same |
| Label | 12px (0.75rem, `text-xs`), regular weight, muted | 12px (0.75rem), medium weight, muted |

**T1:** `NewDivider` becomes `Divider({ label, weight })`, so the two can't drift apart. The hairline uses the existing `border` rule colour. Dividers aren't sticky (Q4, certainty 4) and nothing is orange. 12px isn't in DESIGN.md's Hierarchy table, so DESIGN.md records it as "12px (0.75rem)", an exception next to Kbd and file sizes.

## 4. Accessibility (Q9, certainty 3/4)

- **Role:** `role="separator"` with `aria-label` set to the visible text ("Yesterday", "2 Dec").
- **Focus:** not focusable. The log's arrow keys move between `[data-row]` elements only, so a divider is skipped. It carries no `data-row`.
- **Screen readers:** the label is read in document order when browsing, and announced by nothing live.
- **"New":** gets the same role, with `aria-label` "New messages", because the bare word is thin when heard out of context. The visible text stays "New" (T2, from the design review).
- **Live region:** the log is `aria-live="off"`, so a relabel or a new divider is never announced.

## 5. Implementation notes (T)

- **T3: a pure helper** `dayBreaks(entries, now)` in the chat feature returns the indexes of speaker-line rows that start a new day, plus their labels. It needs no fold state, because only speaker-line rows can carry a divider. It's unit-tested without rendering.
- **T6: `useLocalDay()`** lives in `features/viewport/clock.ts`, next to `useNow`, and reuses `useDocumentVisible`. It returns the start of the local day, changes at local midnight (one timeout, re-armed) and is re-read when the tab becomes visible (§2.1). Within a day its value never changes, so nothing re-renders.
- **T4: placement in `rowEls`:**
  - For each entry, if its index starts a day, emit the day divider before it (and before "New" when both apply).
  - The `grouped` check treats a day divider like "New".
- **T5: no server change.** Every row already carries its time.

## 6. Tests

- **`dayBreaks`:**
  - All-today: one "Today" at the top.
  - Top yesterday: "Yesterday".
  - A change mid-list.
  - A turn across midnight: no break among its action rows or before its outcome, folded or expanded.
  - Another year: `2 Dec 2025`.
  - Load earlier, same day: no repeated divider at the old top.
  - Local time zone: one case around midnight and one near a DST change.
- **Chat render:**
  - A day divider plus "New" on the same row: day first, then New, 4px apart, and the pane scrolls to the day divider.
  - `useLocalDay`: relabels at the next local midnight (fake timers) and on `visibilitychange`.
  - Load earlier removing the old top divider keeps the anchor row in place.
  - A live first message of a new day fades its divider; a load or relabel doesn't.
  - The divider breaks a speaker run.
  - `role="separator"` and the label.
  - Arrow keys skip dividers.
- **DESIGN.md:** the Chat paragraph gets the rule right after "…an outcome or a divider starts a new one": placement (with message anchoring), labels, anatomy and the 4px pair, the midnight relabel and the live fade.
- **Shots for the design review** (light and dark, 1280 and 390):
  - a thread spanning another year, an earlier date, Yesterday and Today;
  - the day and "New" pair in the Inbox pane at 1280, scrolled to on open;
  - a turn crossing midnight with action rows;
  - the divider label at 200% text.

## 7. Non-goals

- The Session timeline (§1; follow-up issue).
- Sticky day headers, and relative labels ("2 days ago").
- Polling: the relabel is one timeout to the next midnight plus `visibilitychange`.
- Changing the time on speaker lines.

## 8. Calls for Or's review (certainty 3 or lower)

| # | Call | Certainty |
|---|---|---|
| Q4c / §1 | The Chat only; the Session gets a follow-up issue | 2 |
| Q7 / §2.1 | A divider at every day change, and always a label at the top, "Today" included, so midnight only relabels | 2 |
| Q4 / §2.2 | Labels Today / Yesterday / `2 Dec` / `2 Dec 2025`, local time | 3 |
| Q4 / §2.1 | Relabel at local midnight and on return to the tab. The proxy reversed its "no timer" after the design review. | 4 |
| Q5 / §2.3 | Day divider, then "New" under it, never merged | 3 |
| Q6 / §3 | The same anatomy as "New": regular-weight label | 3 |
| Q8 / §2.1 | Dividers only before speaker-line rows; action rows, folds and outcomes take their message's day. The proxy said each row's own time (3); the design review changed it. | 3, changed |
| Q9 / §4 | A separator role, not focusable, labelled with its text ("New messages" for New) | 3 |
