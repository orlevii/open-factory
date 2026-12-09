# Chat day dividers (#352)

An agent's Chat never shows a date: speaker lines show a time only, and no divider marks a new day. So a message from an earlier day reads as today's. This spec adds day dividers to the Chat.

Sources:
- **Issue #352** (from the T-11 PR 1 design review, #348).
- **Or's answers through the owner proxy**, Q4–Q9 (2026-12-09). Each is rated 1–5 for certainty below; those rated 3 or lower are listed again in §8 for Or's review.
- **The tech lead's rulings** (marked T).

Every claim about today's code was checked against `bcc663a3` (main).

## 1. Scope

- **In:** the agent Chat (`apps/web/src/features/chat/chat-view.tsx`): its message rows, turn outcome lines, action rows and "and N more" folds, and form entries.
- **Out: the Session timeline.** Certainty **2**, for Or's review.
  - The Chat and the Session share no row or grouping code. The Chat builds its rows in `chat-view.tsx` (`rowEls`, `continuesGroup`, `actionGroups`); the Session builds them in `apps/web/src/features/session/rows.ts` (`buildRows`), with its own virtualised list.
  - Doing both would be two separate implementations in one PR, so the Session gets its own follow-up issue, filed when this spec is approved.
- **Out:** dated times on speaker lines. Dividers replace them (Q4, certainty 4). The form entry's own date, from #348, stays as it is.

## 2. Behaviour

### 2.1 Where a divider goes
- A divider goes before the first row of each local calendar day, wherever the day changes between two rows (Q7, certainty **2**).
- **The top of the loaded list** counts as a day change, unless its day is today. So a thread whose loaded rows are all from today shows no "Today" divider, and a thread that starts yesterday opens with "Yesterday" (Q7).
- "Load earlier" adds rows above. The divider at the old top is recomputed with the rest. If the new rows end on the same day, that divider goes away; it never repeats.
- **Placement is by each row's own time** (Q8, certainty 3):
  - The time used is the message's `createdAt`, an outcome's `endedAt`, an action row's time, or a form entry's time.
  - That includes rows inside a run of action rows: a turn that crosses midnight gets a divider between its rows.
- **A folded "and N more" is dated by its first hidden row** (Q8). A midnight between its hidden rows stays hidden until the fold is expanded; then the divider appears in place.
- **No timer** (Q4, certainty 3): dividers are derived at render. A Chat left open across midnight keeps its labels until its next render (a new row, a refetch or a revisit). "Today" then reads "Yesterday" on the next render. Nothing is scheduled at midnight.

### 2.2 Labels
Labels use the viewer's local time zone (Q4, certainty 3):

| Day | Label |
|---|---|
| Today | Today |
| Yesterday | Yesterday |
| Earlier this year | `2 Dec` (`formatDay` in `apps/web/src/features/session/format.ts`) |
| Another year | `2 Dec 2025` (`formatDay`) |

"Today" shows only between an earlier day and today: never at the top of the list (§2.1).

### 2.3 With the "New" divider
- When a day change and the first unread message fall on the same row, the day divider comes first and "New" comes directly under it. They are two dividers, never merged (Q5, certainty 3).

### 2.4 Speaker grouping
- A day divider breaks a speaker run, as "New" already does (`grouped = !divider && …`). The first message after it gets its own speaker line, even if the same sender continues within 5 minutes (Q8).

## 3. Anatomy

There is one divider shape, shared with "New" (Q6, certainty 3).

| | Day divider | New divider (unchanged) |
|---|---|---|
| Layout | label left, then a 1px hairline (`bg-border`) filling the rest | same |
| Margins | 12px above and below (`my-3`) | same |
| Label | 12px, regular weight, muted | 12px, medium weight, muted |

**T1:** `NewDivider` becomes `Divider({ label, weight })`, so the two can't drift apart. The hairline uses the existing `border` rule colour. Dividers aren't sticky (Q4, certainty 4).

## 4. Accessibility (Q9, certainty 3/4)

- **Role:** `role="separator"` with `aria-label` set to the visible text ("Yesterday", "2 Dec").
- **Focus:** not focusable. The log's arrow keys move between `[data-row]` elements only, so a divider is skipped. It carries no `data-row`.
- **Screen readers:** the label is read in document order when browsing, and announced by nothing live.
- **"New":** gets the same role and label, as an option the proxy allowed (T2: yes, since they share one component now).

## 5. Implementation notes (T)

- **T3: a pure helper** `dayBreaks(rows, now)` in the chat feature returns the indexes that start a new day plus their labels. It takes the loaded entries and the fold state, so it's unit-tested without rendering.
- **T4: placement in `rowEls`:**
  - For each entry, if its index starts a day, emit the day divider before it (and before "New" when both apply).
  - For a folded group, the `MoreActions` row is dated by its first hidden entry.
  - The `grouped` check treats a day divider like "New".
- **T5: no server change.** Every row already carries its time.

## 6. Tests

- **`dayBreaks`:**
  - All-today: no break.
  - Top yesterday: "Yesterday".
  - A change mid-list, including inside an action run.
  - A folded run across midnight: no break until expanded.
  - Another year: `2 Dec 2025`.
  - Load earlier, same day: no repeated divider at the old top.
- **Chat render:**
  - A day divider plus "New" on the same row: day first, then New.
  - The divider breaks a speaker run.
  - `role="separator"` and the label.
  - Arrow keys skip dividers.
- **DESIGN.md:** Chat gets the divider rule and its anatomy, next to "New".

## 7. Non-goals

- The Session timeline (§1; follow-up issue).
- Sticky day headers, and relative labels ("2 days ago").
- Any midnight timer.
- Changing the time on speaker lines.

## 8. Calls for Or's review (certainty 3 or lower)

| # | Call | Certainty |
|---|---|---|
| Q4c / §1 | The Chat only; the Session gets a follow-up issue | 2 |
| Q7 / §2.1 | A divider at every day change; the top counts unless it is today | 2 |
| Q4 / §2.2 | Labels Today / Yesterday / `2 Dec` / `2 Dec 2025`, local time | 3 |
| Q4 / §2.1 | Derived at render, no midnight timer | 3 |
| Q5 / §2.3 | Day divider, then "New" under it, never merged | 3 |
| Q6 / §3 | The same anatomy as "New": regular-weight label | 3 |
| Q8 / §2.1 | Placed by each row's own time; a fold is dated by its first row | 3 |
| Q9 / §4 | A separator role, not focusable, labelled with its text | 3 |
