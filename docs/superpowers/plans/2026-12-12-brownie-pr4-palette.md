# Brownie PR 4: Cocoa & caramel palette and the cutover guide. Implementation Plan

> **Amended 2026-12-13 (spec §14):** a fresh start on an empty database. There is no data migration (0072 is deleted), the migrations are rebuilt as domain baselines, there is no cutover guide, the HKDF salt is now `keys/v1`, the repo is `usebrownie/brownie`, and the license is Apache 2.0. Where this plan describes those, it is history.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Apply the Cocoa & caramel palette to the app, the offline page, the browser chrome and the docs. Replace the 30° tooth with the caramel eyes. Amend DESIGN.md. Write Or's cutover guide into the PR body.

**Architecture:** The colour work is table-driven. The resolved token table is the only source of values. A scratch checker (in `/tmp`, never committed) proves every token landed in the right block and that no old value is left. The working indicator becomes one component, `WorkingEyes`, used everywhere the tooth was. The cutover guide is derived from the final code of the whole stack and rehearsed on a throwaway Postgres. It is written into PR 4's body, not the repo.

**Tech Stack:** CSS custom properties (Tailwind v4 `@theme inline`), React 19 + Vite, Starlight (docs), vitest + jsdom, Postgres 18 (rehearsal only), `pnpm shots` (screenshots).

**Spec:** `docs/superpowers/specs/2026-12-12-brownie-rebrand-design.md` (§2, §7, §8–§11). Token values: `docs/superpowers/specs/2026-12-12-brownie-tokens.md` (the "token table").

## Global Constraints

- Branch `feat/brownie-palette`, based on `feat/brownie-brand` (PR 3), in worktree `/home/ubuntu/projects/open-factory/.worktrees/brownie-palette`. Your Postgres is **:5505** and your `PORT` is **3205**. Pin `DATABASE_URL=postgres://postgres:postgres@localhost:5505/postgres` on every test command. Never :5432, :3000 or :3001.
- Commits are authored and committed by Or Levi, with no `Co-Authored-By` trailer: `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "…"`. After any rebase, check `git log --format='%an|%ae|%cn|%ce %b' feat/brownie-brand..` on every commit.
- Never merge, force-push or `git stash`. Never run the full suite (`pnpm test`); run the named test files, a scoped typecheck (`pnpm --filter @brownie/web typecheck`) and lint (`pnpm lint`).
- Token values are copied **verbatim** from the token table's "Value (CSS)" column. Never retype a colour from memory, the spec prose or the designer's earlier messages.
- **Caramel #E8973F is never text or a focus ring on a light ground.** Light mode uses `--signal` #B96912 for marks and rings and `--signal-text` #894C14 for text.
- The eyes appear in exactly three places: **the logo** (including its one-colour form, `SystemMark`, on system notices), the working indicator and LoadingMark. Never as decoration.
- Scratch files, the checker, screenshots and the guide draft live only in `/tmp/<your-handle>/`. Delete there only, with absolute paths. No PNG, ICO or other binary is committed.
- The machine is shared with the live server. Stop processes only by your own pid file or port. Never touch `/home/ubuntu/open-factory`, the main checkout, the live DB, the tmux session or live containers. **Nothing in the cutover guide is run on this host,** except the SQL rehearsal against your own :5505 Postgres.
- GitHub text uses plain names only, with every `@handle` in backticks.
- **Spec §11 rules, in full:** never `pkill`/`killall` by pattern; pipe raw Docker exec output through `tr -d '\000'`; never print secrets or env values; never use the live server's credentials or vault; never rename or move paths on this host. If a command is denied, stop and report it to the tech-lead.
- **The `--brand-*` logo colours are PR 3's** (`--brand-caramel` #E8973F, `--brand-fudge` #3A241A, `--brand-paper` #FBF6F0, already renamed and final). PR 4 doesn't touch their names or values; it only checks them.
- Line numbers below are from main `8c28e323`. PRs 1–3 shift them, so find each block by its selector, not its line.

## Review Focus

1. **A light-ground screen where caramel ends up as text or a ring** (links, focus rings, the selected sidebar row, the composer caret). Expected: light uses `--signal`/`--signal-text` only. Pinned by the Task 1 checker rule "no `#E8973F` in the light blocks except `--brand-caramel`", and by the Task 7 screenshot pass on focus states.
2. **Increased contrast (prefers-contrast: more) in both themes.** It's easy to miss because nobody tests it by default. Expected: every token from the two increased-contrast tables, with nothing cool left. Pinned by the Task 1 checker, which covers all four `styles.css` blocks and the two offline contrast blocks.
3. **The working indicator under reduced motion and `data-instant`.** Expected: the eyes are visible and still under reduced motion, and keep breathing under `data-instant` (the existing exemption). Pinned by the Task 3 `styles.test.ts` cases.
4. **The avatar status badge, at every avatar size.** The eyes are wider than tall, unlike the tooth, so the badge's cut-out must fit them. Expected: the badge eyes (2 × 3px, 1px gap: a 7 × 3 box) sit inside a cut-out 2px wider, with no clipping. Pinned by the Task 3 geometry test on `badgeFor`, and by the Task 7 screenshot of the sidebar (20px avatars) and the Session header.
5. **The offline page in dark mode before any app JS has run** (theme from `bwn-theme`, or the OS). Expected: a Night ground, the unlit mark and `theme-color` #1A100C. Pinned by the Task 2 `offline-page.test.ts` case.

---

## File map

| File | What changes | Task |
|---|---|---|
| `apps/web/src/styles.css` | Light `:root`, dark `:root[data-theme="dark"]`, both `@media (prefers-contrast: more)` blocks (the `--brand-*` lines stay as PR 3 set them), the eyes CSS (replacing `bwn-tooth`, `bwn-ignite`), the `data-instant` exemption, comments that say pitch/tooth/roof/orange | 1, 3, 4 |
| `apps/web/src/styles.test.ts` | The muted-on-selected values, and the motion tests moved from the tooth to the eyes | 1, 3 |
| `apps/web/src/lib/theme.ts` | `THEME_COLOR` | 2 |
| `apps/web/index.html` | `<meta name="theme-color">` and the inline script's two colours | 2 |
| `apps/web/public/offline.html` | Inline tokens (4 blocks), theme-color meta and script, the mark (small-cut hood and eyes, unlit: track colour only), Retry as the Fudge primary | 2, 4 |
| `apps/web/src/offline-page.test.ts` | A theme-color case | 2 |
| `apps/web/public/manifest.webmanifest` | `theme_color`, `background_color` | 2 |
| `apps/web/src/components/working-eyes.tsx` (new) | `WorkingEyes` | 3 |
| `apps/web/src/components/working-eyes.test.tsx` (new) | Its accessible-output test | 3 |
| `apps/web/src/components/agent-avatar.tsx` | `StatusMark` and `badgeFor` use the eyes | 3 |
| `features/session/activity-line.tsx`, `features/session/subagent-card.tsx`, `features/chat/turn-line.tsx`, `features/agents/sidebar-tree.tsx` | `<span className="bwn-tooth" />` → `<WorkingEyes />` | 3 |
| The tests that query `.bwn-tooth` (`test/shell.test.tsx`, `test/sidebar-tree.test.tsx`, `features/session/activity-line.test.tsx`, `features/session/status-badge.test.tsx`, `test/chief-row.test.tsx`) | Query `[data-working-eyes]` instead of the class | 3 |
| `apps/web/src/components/wordmark.tsx` | `LoadingMark`: the hood in the track colour, eyes lighting left then right | 4 |
| `apps/docs/src/styles/brand.css` | Dark `:root` and light `:root[data-theme="light"]` blocks, Cobalt → Cocoa & caramel | 5 |
| `apps/docs/src/og/card.ts` | `GROUND`/`INK`/`MUTED` → Paper #FBF6F0, Fudge #3A241A, #6F5648 | 5 |
| `DESIGN.md` | Spec §7.6, verbatim | 6 |
| PR 4 body | The cutover guide (§8) | 8, 9 |

---

### Task 0: Worktree and branch

- [ ] **Step 1:** `git -C /home/ubuntu/projects/open-factory fetch && git -C /home/ubuntu/projects/open-factory worktree add .worktrees/brownie-palette -b feat/brownie-palette origin/feat/brownie-brand`, then `pnpm install --frozen-lockfile` in the worktree.
- [ ] **Step 2:** Start your Postgres: `docker run -d --name <your-handle>-pg -p 5505:5432 -e POSTGRES_PASSWORD=postgres postgres:18`. Record the container name in `/tmp/<your-handle>/pg.name`, so you stop only that one.
- [ ] **Step 3:** Confirm the starting state: `git grep -nE 'bwn-tooth|bwn-ignite|--brand-(orange|ink|caramel|fudge|paper)' -- apps/web` lists the tooth and ignite users and shows `--brand-caramel`/`--brand-fudge`/`--brand-paper` already at their final values (PR 3), with no `--brand-orange`/`--brand-ink` left. If not, stop and tell the tech-lead: PR 3 owns them.

### Task 1: App tokens in `styles.css` (table-driven)

**Files:**
- Modify: `apps/web/src/styles.css` (blocks `:root` ~88–206, `:root[data-theme="dark"]` ~208–291, `@media (prefers-contrast: more) { :root` ~295–319, `@media (prefers-contrast: more) { :root[data-theme="dark"]` ~320–341)
- Test: `apps/web/src/styles.test.ts`
- Scratch (not committed): `/tmp/<your-handle>/check-tokens.mjs`

**Interfaces:**
- Produces: the CSS custom properties `--brand-caramel`, `--brand-fudge`, `--brand-paper`, `--signal`, `--signal-text`, `--mark-track`, `--avatar-ink` and the full table set. Tasks 3–4 use `--signal` (the eyes) and `--mark-track` (LoadingMark).

- [ ] **Step 1: Write the checker** `/tmp/<your-handle>/check-tokens.mjs <tokens.md> <css-file> <mapping>`. It:
  - parses each `### <heading>` table in the token table into `[token, value]` rows: token = the first backticked word (strip the "(replaces …)", "(rename …)" and "(text)" notes); value = the second cell without backticks. Skip rows whose value starts `var(--…) = ` (keep the `var(...)` part) and the "Avatars" heading (unchanged);
  - takes a mapping `heading → CSS block selector` (for styles.css: "Light: `:root`" → the top-level `:root {`; "Dark" → `:root[data-theme="dark"] {`; "Increased contrast, light" → the `:root {` inside the first `@media (prefers-contrast: more)`; "Increased contrast, dark" → the `:root[data-theme="dark"] {` inside the second) and extracts each block by brace matching;
  - reports **missing** (a token not declared in its block), **mismatched** (declared with a different value, compared whitespace-insensitively and case-insensitively for hex), and **leftover** (a *low-chroma* cool neutral, regex `oklch\([0-9.]+ 0\.0[01][0-9]? 25[05]` (chroma < 0.02; `--info`, `--chart-3` and the syntax blues keep hue ~250 on purpose and must not match), `#FF5A1F`, `#16140F`, `#F4F1EA`, `#F2F4F5` or `#15171A` anywhere in the file, and `--brand-orange`/`--brand-ink` anywhere);
  - rule: in the light and light-contrast blocks, `#E8973F` may appear only as `--brand-caramel`;
  - exits 1 on any finding.
- [ ] **Step 2: Run it** against the unchanged file. Expected: exit 1, with many mismatches and leftovers (this proves the checker sees the blocks).
- [ ] **Step 3: Apply the token table** to the four blocks: every row's value verbatim. Skip the three `--brand-*` rows: PR 3 set them, and the checker only confirms their values. Tokens in a block that the table doesn't list keep their current value only if they are `var(...)` aliases or non-colours. Any other leftover colour is a finding: ask the designer, don't guess.
- [ ] **Step 4: Run the checker.** Expected: exit 0.
- [ ] **Step 5: Update `styles.test.ts`** "the selected sidebar row…": the `--sidebar-selected` light and dark values and the four `--sidebar-muted-selected` values become the token table's (light `oklch(0.875 0.018 70)` / `oklch(0.41 0.04 50)`; take the dark and both contrast values from their tables). The test's other assertions are untouched.
- [ ] **Step 6:** `DATABASE_URL=… pnpm vitest run apps/web/src/styles.test.ts`. Expected: PASS. Then `pnpm --filter @brownie/web typecheck`.
- [ ] **Step 7: Commit** `feat(web): Cocoa & caramel tokens`.

### Task 2: Browser chrome, manifest and offline tokens

**Files:**
- Modify: `apps/web/src/lib/theme.ts:11` (`THEME_COLOR`), `apps/web/index.html` (meta ~9 and script ~31), `apps/web/public/offline.html` (meta ~7, script ~24, inline token blocks ~30–56), `apps/web/public/manifest.webmanifest`
- Test: `apps/web/src/offline-page.test.ts`

- [ ] **Step 1: Write the failing test** in `offline-page.test.ts`: `test.each([["dark", "#1A100C"], ["light", "#FBF6F0"]])("theme %s sets theme-color %s before any app script", …)`. Open with `openPage({ theme })` and expect `document.querySelector('meta[name="theme-color"]')?.getAttribute("content")` to be the colour.
- [ ] **Step 2: Run it:** `pnpm vitest run apps/web/src/offline-page.test.ts`. Expected: FAIL (#15171A / #F2F4F5).
- [ ] **Step 3: Apply** light #FBF6F0 / dark #1A100C to `THEME_COLOR`, both HTML metas and both inline scripts. In the manifest, `theme_color` and `background_color` are both `#1A100C`. Apply the offline token table's four blocks (Light, Dark, Increased contrast light/dark) verbatim, using the checker with an offline mapping (Light → the light block, Dark → the dark block, and each contrast block → its nested block in `offline.html`'s `<style>`).
- [ ] **Step 4: Run** the test and the checker on `offline.html`. Expected: PASS, exit 0.
- [ ] **Step 5: Commit** `feat(web): Paper and Night browser chrome`.

### Task 3: The working eyes

**Files:**
- Create: `apps/web/src/components/working-eyes.tsx`, `apps/web/src/components/working-eyes.test.tsx`
- Modify: `apps/web/src/styles.css` (replace the `bwn-tooth` keyframes and class at ~343–365 and the `data-instant` exemption at ~848), `apps/web/src/components/agent-avatar.tsx:101-130, 201-221, 272`, `features/session/activity-line.tsx:108`, `features/session/subagent-card.tsx:117`, `features/chat/turn-line.tsx:60`, `features/agents/sidebar-tree.tsx:312`
- Test: `apps/web/src/styles.test.ts`, and the five tests listed in the file map

**Interfaces:**
- Produces: `export function WorkingEyes({ size, className }: { size?: "badge" | "md"; className?: string }): JSX.Element`, rendering `<span aria-hidden="true" data-working-eyes="" data-size={size} className={cn("bwn-eyes", className)} />`. `"md"` (the default, used everywhere but the avatar badge: the turn line, activity line, sidebar count, subagent chip) is 2 × 4px dots with a 2px gap (a 10 × 4 box), drawn inside a **fixed 10px-wide slot** so text doesn't shift when the indicator appears or goes. `"badge"` (the avatar badge only, at every avatar size) is 2 × 3px dots with a 1px gap (a 7 × 3 box); the badge's cut-out circle is 2px wider than that box. It's an explicit variant, not a boolean (composition-patterns `patterns-explicit-variants`). It's a module-level component with no state or effects, so it never re-renders on its own (react-best-practices `rerender-no-inline-components`).
- CSS: `@keyframes bwn-eyes-breathe { 50% { opacity: 0.7; } }`. `.bwn-eyes` draws both dots in `--signal` from one element: `width: calc(var(--eye) * 2 + var(--eye-gap)); height: var(--eye)` and a `radial-gradient` pair, or `::before`/`::after`. `--eye: 4px; --eye-gap: 2px`, and `[data-size="badge"]` sets 3px / 1px. The `md` slot is `inline-flex; width: 10px; justify-content: center`. `@media (prefers-reduced-motion: no-preference) { .bwn-eyes { animation: bwn-eyes-breathe 2s var(--ease-in-out) infinite; } }`. The kill rule's exemption becomes `:root[data-instant] *:not(.bwn-eyes)`. The tooth comment is replaced by one on the eyes (DESIGN.md "The eyes").

- [ ] **Step 1: Move the motion tests in `styles.test.ts`** to the eyes. They test the rule (motion only under no-preference, opacity only, 1 → 0.7 → 1, exempt from `data-instant`), not a look:
  - "the eyes breathe only under no-preference": the same assertions as the tooth test, with `bwn-eyes-breathe` and `.bwn-eyes`;
  - "data-instant doesn't stop the eyes": expects `:root[data-instant] *:not(.bwn-eyes)`.
- [ ] **Step 2: Write `working-eyes.test.tsx`:** "the eyes are hidden from assistive tech" (`aria-hidden="true"`, so no accessible name leaks into rows), and "the size variant is exposed as data-size" (`badge` → `data-size="badge"`; the default has no `badge`).
- [ ] **Step 3: Repoint the five existing tests** from `querySelector(".bwn-tooth")` to `querySelector("[data-working-eyes]")`, keeping each test's name and meaning ("tooth" → "eyes" in the names). Add one case to `status-badge.test.tsx` / the avatar tests: "a working badge uses the badge eyes and its cut-out fits them" (`test.each` over avatar sizes 20 and 32: `badgeFor("working", size)` returns `eyes === "badge"`, `box === 7` and `hole === 9`, and the rendered mark has `data-size="badge"`).
- [ ] **Step 4: Run** `pnpm vitest run apps/web/src/styles.test.ts apps/web/src/components/working-eyes.test.tsx apps/web/src/features/session/status-badge.test.tsx apps/web/src/features/session/activity-line.test.tsx apps/web/src/test/shell.test.tsx apps/web/src/test/sidebar-tree.test.tsx apps/web/src/test/chief-row.test.tsx`. Expected: FAIL (no eyes yet).
- [ ] **Step 5: Implement.**
  - The CSS above, deleting `bwn-tooth`/`bwn-tooth-breathe`.
  - `WorkingEyes`.
  - The direct users render `<WorkingEyes />` (md): `turn-line.tsx`, `activity-line.tsx`, `sidebar-tree.tsx`, and **`features/session/subagent-card.tsx`'s Running chip**. The sidebar count drops the tooth's `scale-75`. A collapsed manager's count becomes "eyes + number" (`<WorkingEyes />` then the count).
  - `agent-avatar.tsx`: `TOOTH_SM`/`TOOTH_LG` and the `tooth` prop are removed. `badgeFor` returns `{ dot, eyes: "badge", box, hole }` for `working`: `box` 7 (the 7 × 3 eyes box), `hole` = `box + 2` = 9. `StatusMark` renders `<WorkingEyes size={eyes} data-status-mark="working" />`: pass `data-status-mark` through, so `WorkingEyes` accepts and spreads `data-*` props via a `...rest` typed `ComponentPropsWithoutRef<"span">`.
  - The `--mark`/`--hole` cut-out uses the new `box`.
- [ ] **Step 6: Run** the same command. Expected: PASS. Then typecheck and lint.
- [ ] **Step 7:** `git grep -nE 'tooth|pitch|30°' -- apps/web/src` returns only unrelated words (for example "toothbrush" in fixtures, if any). Remove every comment that describes the tooth.
- [ ] **Step 8: Commit** `feat(web): the caramel eyes replace the working tooth`.

### Task 4: LoadingMark and the offline mark

**Files:**
- Modify: `apps/web/src/components/wordmark.tsx` (`LoadingMark`), `apps/web/src/styles.css` (replace `bwn-ignite` ~576–600), `apps/web/public/offline.html` (the `<svg>` ~155–159 and its CSS ~82)
- Test: `apps/web/src/styles.test.ts`, `apps/web/src/offline-page.test.ts`

**Interfaces:**
- Consumes: the small-cut paths PR 3 put in `wordmark.tsx` (the hood path and the two eye circles from `brownie-symbol-small.svg`), plus `--mark-track` and `--signal` from Task 1.
- Produces: `LoadingMark({ className })`, same signature. It draws the small-cut hood path filled with `var(--mark-track)`, then **each eye twice**: a base `<circle>` in `var(--mark-track)` (so the unlit eyes stay visible: the face is an open hole), and on top a `<circle className="bwn-eye-light">` filled with `var(--signal)` (a UI colour, never `--brand-caramel`), the right one with `style={{ animationDelay: "0.18s" }}`.
- CSS: `@keyframes bwn-eye-light { 0% { opacity: 0 } 15% { opacity: 1 } 80% { opacity: 1 } 100% { opacity: 0 } }` on `var(--ease-out)`: eye 1 lights at 0s, eye 2 at about 0.18s, both rest lit, then dim before the next 1.2s cycle. `.bwn-eye-light` defaults to `opacity: 1` (lit and still). `@media (prefers-reduced-motion: no-preference) { .bwn-eye-light { animation: bwn-eye-light 1.2s var(--ease-out) infinite; } }`.

- [ ] **Step 1: Write the failing tests.**
  - `styles.test.ts`, "the loading eyes animate only under no-preference": the keyframes animate only `opacity`, and the `animation: bwn-eye-light` declaration exists once and only inside a no-preference query.
  - `offline-page.test.ts`, "the offline mark is unlit": the page's `svg` has the hood and both eyes, and no element in it is filled with the signal (read the `fill` attributes and expect none to be `var(--ring)`/`var(--signal)` or caramel). Test it through attributes, not computed style.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `LoadingMark` as in Interfaces; delete `bwn-ignite`.
  - `offline.html`: the `<svg>` becomes the small-cut hood and both eyes, unlit: all filled with the track colour only (the offline page's `--mark-track` equivalent from its inline token table), static, no animation. Its `viewBox` comes from the master. Its comment says "No caramel: the mark is shown unlit (track colour only), and Retry is the Fudge primary." Retry uses the Fudge primary (`--primary`).
  - The route-states pending screen keeps `LoadingMark className="size-8"`.
- [ ] **Step 4: Run** the tests, typecheck and lint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): the eyes light the loading mark`.

### Task 5: Docs palette

**Files:**
- Modify: `apps/docs/src/styles/brand.css` (dark `:root` ~4–31, light `:root[data-theme="light"]` ~32–60, and comments)

- [ ] **Step 1:** Run the checker with the docs mapping ("Dark: `:root`" → the first `:root {`, "Light" → `:root[data-theme="light"] {`), reading `--of-band (rename --bwn-band)` as `--bwn-band` (PR 1 renamed `--of-*` → `--bwn-*`). Leftover patterns for docs: the old Cobalt hexes (`#0c1f45`, `#122d62`, `#546480`, `#7787a2`, `#131d2e`, `#fbfcff`, and any low-chroma `oklch\([0-9.]+ 0\.0[01][0-9]? 25[05]` neutral; never a match on a kept accent). Expected: exit 1.
- [ ] **Step 2:** Apply both tables verbatim, including `--sl-color-text-accent: var(--sl-color-accent-high)` in light. Keep the `color-mix(… white 8% / 20% / 36%)` band formulas (the token table's "Docs rules").
- [ ] **Step 3:** Checker exit 0. Then `pnpm --filter @brownie/docs build`. Expected: success.
- [ ] **Step 4: The og card.** `apps/docs/src/og/card.ts`: `GROUND` → `#FBF6F0`, `INK` → `#3A241A`, `MUTED` → `#6F5648`. The logo stays 44px tall (≈171px wide; PR 3). Run `pnpm vitest run apps/docs/src/og/card.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat(docs): Cocoa & caramel palette`.

### Task 6: DESIGN.md amendments

> **SystemMark (designer, 2026-12-13):** in the Session timeline section, "a quiet line with the factory mark" → "a quiet line with the one-colour Brownie mark (`SystemMark`, 16px, `currentColor`)". The "eyes in exactly three places" rule keeps three, with the first item "**the logo** (including its one-colour form, `SystemMark`, on system notices)". PR 3 built `SystemMark`.

> **Frontmatter `components:` (designer must-fix):** every `{colors.X}` reference there (`graphite-ink` in button-primary, button-ghost, input, button-outline, nav-item-active and `avatar-ink`; `steel`, `plate-raised`, `steel-deep`, `sidebar-selected`, `signal`) is renamed to the new colour keys. The `working-tooth` component (6px × 12px) becomes `working-eyes` (10px × 4px; badge 7px × 3px). **Check after the edit:** a one-liner in `/tmp/<you>/` lists every `{colors.X}` in DESIGN.md and confirms each X is a key under `colors:`; expected: none dangling.

**Files:**
- Modify: `DESIGN.md` (frontmatter 1–~70; Overview; Colors; Shapes; Named Rules; Typography; Components · Logo; Favicon and app icons; Offline page; Do's and Don'ts)

- [ ] **Step 1:** Apply spec §7.6 item by item, with the quoted text verbatim. Replace the frontmatter `colors` with the token table's light and dark sets, renamed as §7.6 says: `brand-caramel`, `brand-fudge`, `brand-paper`, then `ground`, `plate`, `hover`, `selected`, `sidebar-selected`, `rule`, `field-edge`, `ink`, `ink-muted` (and their `night-` pairs), the semantic, chart and avatar keys, with values from the table. `avatar-ink` is `#1A100C`. Increased contrast uses the table's values. Then:
  - **Rename every prose use of the old frontmatter names** so the doc never points at a token that's gone: `steel-hover`, `steel-selected`, `steel-deep`, `graphite-ink`, "graphite checkbox/radio/ring" → ink, "neutral steel" human avatars, "the Rate-limited ochre" → "warning yellow". Grep for each old key name afterwards.
  - Chroma wording, in both Colors · Neutral and the Don't: "hue 45–72; grounds and surfaces chroma ≤0.022, text and edges ≤0.04".
  - Typography: delete "Archivo … is the typeface the wordmark is cut from" (the wordmark is Bricolage; Archivo stays for headings until Or decides).
  - Logo: "the reversed (~2% thinner) dark master" → "the reversed (~1.5% thinner, caramel hood) dark master".
  - Agent identity: "drawn in graphite ink" → "in Night ink (`--avatar-ink`)"; drop "never a 30° roof".
  - Offline page: "No caramel: the mark is shown unlit (track colour only), and Retry is the Fudge primary."
- [ ] **Step 2:** `grep -niE 'sawtooth|roofline|factory floor|safety.orange|pitch|30°|steel|graphite|ochre|Signal Orange|orange|chroma ≤0\.02\b' DESIGN.md` returns nothing.
- [ ] **Step 3: Commit** `docs: DESIGN.md for Cocoa & caramel`.

### Task 7: Screenshots for the designer

- [ ] **Step 1: Widths.** The designer reviews at 1440 and 390. If `apps/server/scripts/shots/run.ts` only honours its built-in `WIDTHS` (1280/375), make the trivial change in its own commit (`chore(shots): per-capture widths`: accept a capture's `widths` and fall back to the built-ins), with its test if the runner has one. If it isn't trivial (more than a few lines), use 1280/375 and say so in the PR body and the designer message.
- Also capture: the collapsed sidebar rail in dark (the caramel-hood Mark at 20px); keyboard focus on a selected sidebar row; the Session header's status badge next to the 24px avatar. In Task 3, centre the 4px eyes vertically on the text line (turn line, activity line, sidebar count): the old tooth's alignment classes don't carry over.
- [ ] **Step 1b:** Write `/tmp/<your-handle>/palette.capture.mjs`. Seed one credential, two agents (one working: use the fake `reply` scenario mid-turn, or `s.sql` for a working status), Inbox items, and a message with a code block and a diff. The designer's full list, light and dark, at 1440 and 390:
  - the shell with a working agent (sidebar, avatar badges, chat, working line, a code block, a diff);
  - the Inbox with a selected row;
  - a Configuration form with a field error and the save bar;
  - a toast;
  - Usage (the chart);
  - the auth page (logo at 32px);
  - the offline page;
  - LoadingMark (the pending screen);
  - one screen under emulated `prefers-contrast: more`;
  - the eyes under reduced motion;
  - the docs landing and one docs article;
  - the PWA icons rendered at build (open the PNGs from `apps/web/dist/icons/`);
  - the theme-color meta changing with the theme.
  Also a focused button and input (`setup` presses Tab) and a destructive dialog.
- [ ] **Step 2:** `SHOTS_DATABASE_URL=postgres://postgres:postgres@localhost:5505/postgres pnpm shots /tmp/<your-handle>/palette.capture.mjs --out /tmp/<your-handle>/shots`. Expected: exit 0 and a contact sheet at `/tmp/<your-handle>/shots/index.html`.
- [ ] **Step 3:** Check the shots yourself, against Review Focus 1 and 4 first: no caramel text or ring on light; the avatar badge eyes are unclipped; the sidebar logo is 29px. Also check with prefers-contrast: emulate it in a second run if the runner supports `forcedColors`/`contrast` options; otherwise note that it wasn't captured.
- [ ] **Step 4:** Send the contact sheet path to the tech-lead for the designer's review. Nothing goes into the repo.

### Task 8: Rehearse and write the cutover guide (the final task)

> **Items from PR 2 (of-cto, 2026-12-13), to put in the guide:**
> - Step 1 (read-only, on the live DB, before anything stops): `select type, count(*), pg_size_pretty(sum(pg_column_size(payload))) from session_events group by type order by 3 desc;` (sizes migration 0072's first-boot run; note the totals in the guide's output) and `select handle from principals where handle = 'brownie';` (must return no row: the handle is now reserved; if it returns one, rename that agent before cutover). **Check:** both outputs are recorded.
> - Step 9: the uploads code now accepts only `.brownie/uploads/…`, so the folder `mv`, the `uploads.stored_path` SQL and the `info/exclude` swap are all required before the first boot (already in step 9; keep them).
> - Step 11: list **all 37** `FACTORY_*` names plus the 3 `OPEN_FACTORY_*` names with their `BROWNIE_*` names, generated from `packages/shared/src/env-names.ts` and `config.ts` at the head. Say plainly that a leftover old name is **silently ignored** (only `BROWNIE_SECRET_KEY` is required), so a missed rename quietly falls back to a default. **Check:** `grep -E '^(OPEN_)?FACTORY_' .env` returns nothing.
> - Step 13: old tool-call rows will show `mcp__brownie__update_factory_settings` and similar (the migration rewrites the server prefix but keeps `args.tool`, the bare name at the time). That's expected, not a failure.
> - Step 14: `/settings/factory` bookmarks now 404 (no redirect); use `/settings/team`.

> **Owner swap (of-cto, 2026-12-12):** the guide ends with spec §8 step 15, "Owner swap": the exact grep for every `orlevii` owner reference and the build-images-in-the-new-org-before-deploy note. Write it from the final code; don't run it.

> **Owner-proxy review (must-fix), already in spec §8; the guide and the rehearsal follow it:** (1) step 1's dump is a safety backup only; the authoritative `pg_dump` is taken in step 5, after the server is stopped and the containers are removed, and step 6 restores that one and checks counts against it (the rehearsal uses the same order); (2) step 12's grep excludes `.claude-config*`, `.codex-home*`, `node_modules`, `.git` and `state/agents/*/tools`, and session transcripts are never edited; (3) step 7 adds `find … -xtype l` (re-run after step 13), and `git worktree repair` if the checkout moves. Also: `pg_dump`/`pg_restore` run inside the containers; the step 12 sed order is `OPEN_FACTORY_` before `FACTORY_`; step 13 checks one `mcp__brownie__send_message` call; step 14 covers the old GHCR packages.

The guide is for Or's manual cutover on the live box. **Write it; don't run it.** Every name in it is derived from the final code of the whole stack (`feat/brownie-palette` head). The SQL is rehearsed only on your :5505 Postgres.

**Files:**
- Scratch: `/tmp/<your-handle>/guide.md`, `/tmp/<your-handle>/rehearse/`
- Worktree for main's schema: `/home/ubuntu/projects/open-factory/.worktrees/<your-handle>-oldmain` at `8c28e323` (detached), removed with `git worktree remove` afterwards.

- [ ] **Step 1: Derive the env rename list.**
  - `git grep -ohE '\b(OPEN_)?FACTORY_[A-Z0-9_]+' 8c28e323 -- apps/server/src/config.ts apps/cli/src .env.example apps/server/src/agents/runtime-spec.ts packages/shared/src/config.ts apps/server/scripts | sort -u`.
  - Keep only real env vars: read through `process.env`/the config schema/`.env.example`. Not code constants (`FACTORY_ENV_NAMES`, `FACTORY_BOUNDS`, `FACTORY_TOOLS`, `FACTORY_IMAGES`, `FACTORY_ARRIVALS`, `FACTORY_DEFAULT_LOCAL_REFUSAL`, `FACTORY_WIDE`).
  - For each, confirm its `BROWNIE_*` name is read at the PR 4 head: `git grep -n 'BROWNIE_X'`.
  - The result is a two-column table (old → new) in the guide's step 11, plus one `sed` line per name for `.env`, anchored on `^NAME=`.
- [ ] **Step 2: Derive the names.** Record each one with the file and line it came from, in `/tmp/<your-handle>/names.md`:
  - container labels (`LABEL_*` in `runtime/docker/containers.ts`, `docker-data.ts`, the browser spec);
  - container name prefixes;
  - image paths;
  - the compose project and volume;
  - the CLI config path;
  - `UPLOADS_DIR`;
  - the keys mount;
  - `toolsDir`;
  - the Codex rules file name (main: `rules/factory.rules`; whatever PR 2 renamed it to);
  - the Claude config dir layout (`claudeConfigOf`, `codexHomeOf` in `workspace/paths.ts`).
- [ ] **Step 3: Claude session dirs.** Claude keys sessions by the cwd, slugged (`/` → `-`), under `<workdir>/.claude-config/projects/<slug>` and `<workdir>/.claude-config-<ref>/projects/<slug>` for branches. The docker runtime mounts the workdir at path parity (`docker.int.test.ts` says so; confirm in the mounts code), so the slug is the host path in both runtimes. Write the exact loop for the guide: for each `~/brownie/agents/*/workspace/.claude-config*/projects/-home-ubuntu-open-factory-*`, `mv` it to the same name with `-home-ubuntu-open-factory-` → `-home-ubuntu-brownie-`. It must refuse if the target exists, and print each move.
- [ ] **Step 4: Codex session dirs.** Read `apps/server/src/harnesses/codex/` for how a session is resumed: by thread id from `CODEX_HOME/sessions/**/rollout-*.jsonl`, or by cwd. Check a rollout fixture (`packages/harness/src/codex/__fixtures__/*.jsonl`) for a recorded `cwd`. Decide whether moving the home breaks resume. If resume is by id, the guide says "no Codex step needed; old rollouts keep the old cwd as history". If it's by cwd, write the exact step. Also give the cleanup of the stale old rules file in each `.codex-home*/rules/`, if PR 2 renamed it.
- [ ] **Step 5: Rehearse the SQL** on :5505:
  - (a) In the oldmain worktree, `pnpm install --frozen-lockfile` and create DB `factory` migrated to main's schema: `node --import tsx -e 'import("./packages/db/src/migrate.ts").then(m=>m.migrate(process.env.DATABASE_URL, m.MIGRATIONS_DIR))'` with `DATABASE_URL=…:5505/factory`.
  - (b) Seed with `psql`: two `profiles` and two `kits` with `path` under `/home/ubuntu/open-factory/`; a `projects` row with `host_path` `/home/ubuntu/projects/open-factory`; an agent, a message, a `system` message with `notice='factory_restarted'`, session_events carrying each old token from spec §5.6, and an `uploads` row with `stored_path='.factory/uploads/20261212-x-a.txt'`.
  - (c) `pg_dump -Fc` → `/tmp/<your-handle>/rehearse/factory.dump`.
  - (d) `createdb brownie` and `pg_restore -d brownie` (the guide's step 6).
  - (e) Run the guide's path SQL (step 7) and uploads SQL (step 9), then their checks. Expected: zero rows left `like '%open-factory%'` and zero `like '.factory/%'`.
  - (f) In this worktree, migrate `brownie` with the PR 4 head's migrations (the same one-liner), as the server's boot would. Expected: `team_settings` exists and the old tokens are rewritten (re-run the §5.6 token query: 0 rows).
  - (g) Row counts for agents, messages and session_events match the seed.
  Record every command and its output in `/tmp/<your-handle>/rehearse/log.md`. Drop the two DBs when done.
- [ ] **Step 6: Write `/tmp/<your-handle>/guide.md`** with exactly these sections, numbered in run order, each with exact commands or SQL and a **Check:** line. Commands use absolute paths. Destructive commands (`rm`, `docker rm`, `docker volume rm`) come only after a listing, and the old volume and images are removed only in step 14.
  1. **Before you start:** what changes, the time needed, and that the stack must be merged whole. `pg_dump -Fc` of the live DB to `/home/ubuntu/brownie-cutover-backup.dump` (outside both homes). `docker ps --filter label=io.open-factory.agent-id` to note the running agents. **Check:** the dump file exists and `pg_restore -l` lists the tables.
  2. **Repo:** rename on GitHub to `orlevii/brownie`; `git -C /home/ubuntu/projects/open-factory remote set-url origin git@github.com:orlevii/brownie.git` (or https, matching the current remote). **Check:** `git ls-remote origin HEAD`; the Pages URL `https://orlevii.github.io/brownie/` once the docs workflow has run.
  3. **Merge** the stack: PRs 1–4, in order. **Check:** main has the PR 4 head's tree.
  4. **Images:** `gh workflow run base-image.yml --ref main` and `gh workflow run browser-image.yml --ref main` (the workflow file names as they are at the head); `gh run watch`. **Check:** `docker manifest inspect ghcr.io/orlevii/brownie/base:main` and `…/browser:main` succeed. Optionally make the packages public, as the old ones were.
  5. **Stop** the live server (the tmux window that runs it), then list and remove the old containers by label: `docker ps -a --filter label=io.open-factory.agent-id --format '{{.Names}}'`, the same for `io.open-factory.helper` and the browser label, then `docker rm -f <listed names>`. **Check:** the three listings are empty.
  6. **Database:** `docker compose -p open-factory -f docker-compose.dev.yml down` (the old project, volume kept); `pnpm compose up -d` (project `brownie`, volume `brownie-pgdata`, postgres:18, DB `brownie`); `pg_restore --no-owner -d postgres://postgres:password@localhost:5432/brownie /home/ubuntu/brownie-cutover-backup.dump`. **Check:** `select count(*)` on agents, messages and session_events equals the counts taken from the dump (`pg_restore` of the old DB, or the old server's counts noted in step 1).
  7. **Home folder:** `mv /home/ubuntu/open-factory /home/ubuntu/brownie`. Then the SQL: `update profiles set path = replace(path, '/home/ubuntu/open-factory/', '/home/ubuntu/brownie/') where path like '/home/ubuntu/open-factory/%';` and the same for `kits`. `projects.host_path` changes only if Or moves `/home/ubuntu/projects/open-factory`: give both the `mv` and the `update projects set host_path = …`. **Check:** `select … where path like '%open-factory%'` on all three returns 0 rows.
  8. **Agent session dirs:** the Task 8 step 3 loop, and step 4's Codex result. **Check:** `ls` shows no `-home-ubuntu-open-factory-*` folder left under any `.claude-config*/projects`.
  9. **Workspace dot-folders:** `for d in /home/ubuntu/brownie/agents/*/workspace; do [ -e "$d/.factory" ] && mv "$d/.factory" "$d/.brownie"; [ -e "$d/.of-keys" ] && mv "$d/.of-keys" "$d/.bwn-keys"; done`. The uploads SQL from spec §8 step 9. Swap the exclude line: `find /home/ubuntu/brownie/agents -path '*/.git/info/exclude' -exec sed -i 's#^\.factory/$#.brownie/#' {} +` (also worktrees' `info/exclude` under `.git/worktrees/*/`, if git uses a per-worktree file: check). **Codex keys:** Codex workspaces have `auth.json` links into `.of-keys/<ref>.json`. Read `harnesses/codex/workspace.ts`/`credential.ts` at the PR 4 head and record whether the server recreates the link (to `.bwn-keys/<ref>.json`) on every start. If it does, the guide says so and checks it in step 13 (`readlink` on one Codex agent's `auth.json`); if not, give the exact relink command per Codex workspace. **Codex rules:** PR 2 renamed the rules file to `brownie.rules`, and the server empties `.codex-home*/rules/` except `brownie.rules` at every start, so the old `factory.rules` goes on the first start (check in step 13: `ls .codex-home/rules` shows only `brownie.rules`). **Check:** no `.factory` folder left; `select count(*) from uploads where stored_path like '.factory/%'` is 0.
  10. **Tools folders:** list `/home/ubuntu/brownie/state/agents/*/tools`, then empty each one (`find … -mindepth 1 -delete`). The first turn of each agent reinstalls its tools and is slower. **Check:** in step 13, restart one agent with a mise-pinned repo and run its tool.
  11. **Env and host files:** the Task 8 step 1 table and `sed` lines for the live `.env`. **`BROWNIE_SECRET_KEY` must keep `FACTORY_SECRET_KEY`'s value exactly: rename the variable, never regenerate it.** The HKDF salt is unchanged, so the same key decrypts every stored secret, credential and session; a new value makes them all unreadable. (Check in step 13: sign in, and open one stored credential or secret); `DATABASE_URL=…/brownie`; `BROWNIE_HOME=~/brownie`; `mv ~/.config/open-factory ~/.config/brownie` (the CLI's `cli.json`); host token files and shell profile exports (`grep -n 'OPEN_FACTORY_\|FACTORY_' ~/.bashrc ~/.zshrc ~/.profile`); `deploy.sh` and the tmux session's start command. **Check:** `grep -c 'FACTORY_' <.env>` is 0.
  12. **Files that mention the old names:** `grep -rIl --exclude-dir=.git --exclude-dir=node_modules -e open-factory -e OPEN_FACTORY_ -e FACTORY_ -e mcp__factory__ -e '<factory-message' /home/ubuntu/brownie`. Safe to `sed`: `kit.yaml`, `mcp.json`, `profile.yaml`, `agent.yaml`, kit skills that name tools. Review by hand: agents' `AGENTS.md`, notes and memory files. Give the exact `sed` expressions for the safe set (`mcp__factory__` → `mcp__brownie__`, `OPEN_FACTORY_`/`FACTORY_` → `BROWNIE_`, `/home/ubuntu/open-factory` → `/home/ubuntu/brownie`). **Check:** re-run the grep; only the reviewed files remain.
  13. **Start:** start the server from the tmux session; the boot runs the migrations (the `team_settings` rename and the `system`-kind data migration; expect a slower first boot). Restart the agents. **Check:** sign in (the session survived) and open one stored credential or secret (it decrypts); one agent's next envelope reads `<brownie-message … from="@brownie" from_kind="system"` (its session view); an old notice renders in the Session and the Inbox; `bwn login` works; the step 9 Codex checks.
  14. **Browser and cleanup:** localStorage resets once (theme, drafts, hints, recent agents, tree state, archived-branches view, and the push toggle: turn it on again). Remove and reinstall the PWA (new name, icon and colours). When everything checks out: `docker volume rm open-factory_pgdata`, `docker image rm` the old `ghcr.io/orlevii/open-factory/*` images (listed first), and keep or delete the backup dump. **Check:** `docker volume ls`, `docker images`.
- [ ] **Step 7:** Re-read the guide against `/tmp/<your-handle>/names.md`. Every label, path, env name and table/column in it appears there or in the rehearsal log. Remove the oldmain worktree.

### Task 9: Done-checks and the draft PR

- [ ] **Step 1: Run the spec §9 greps** at the PR 4 head and paste the output into the PR body's Changes section:
  - `git grep -IinE 'open.?factory|open_factory' -- ':!docs/superpowers/specs/2026-12-12-brownie-*' ':!docs/superpowers/plans/2026-12-12-brownie-*' ':!docs/superpowers/README.md'` → nothing except the data migration and its test, and the **one listed exemption by file:line: the HKDF salt** in `apps/server/src/crypto/keys.ts` (`SALT = "open-factory/v1"`, Q11).
  - `git grep -InE 'mcp__factory|@factory\b|factory-message|FACTORY_|/opt/factory|\.factory/|"factory"'` with the same exclusions → the data migration and its test only.
  - `git grep -IinE '\bfactory\b' -- ':!docs/superpowers'` → only the software factory pattern; list each remaining hit.
  - `git grep -nE "(\"|'|\`|\.)of[-_.]"` → only agent-name fixtures. Also `git grep -nE '\bprose-of\b|-of\b'` for suffix uses PR 1 may have missed; report them to the tech-lead rather than fixing them here if they're outside PR 4's files.
  - `git ls-files | grep -iE '\.(png|ico|jpe?g|gif|webp)$'` → nothing.
  - The designer's interface greps:
    - `git grep -inE '#ff5a1f|#16140f|#f4f1ea|#15171a|#f2f4f5|#dd4202' -- apps/` → nothing;
    - `git grep -nE 'oklch\([0-9.]+ 0\.0[01][0-9]? 25[05]' -- apps/web/src/styles.css apps/web/public/offline.html` → nothing (leftover cool neutrals);
    - `git grep -inE 'tooth|ignite|roofline|pitch' -- apps/web/src apps/docs/src` → nothing;
    - `git grep -n 'E8973F\|brand-caramel' -- apps/web/src apps/docs/src` → only the brand variable definitions and the logo and docs-band uses; never a text `color:` or an outline.
- [ ] **Step 2:** Run the files changed in this PR: `pnpm vitest run` on every test file touched in Tasks 1–4, `pnpm --filter @brownie/web typecheck`, `pnpm lint`, `pnpm --filter @brownie/docs build`.
- [ ] **Step 3:** `git log --format='%h %an|%ae|%cn|%ce [%b]' feat/brownie-brand..`: every commit is Or Levi on both sides, with an empty trailer. Then `git push -u origin feat/brownie-palette`.
- [ ] **Step 4: Open the draft PR** on base `feat/brownie-brand`, titled `feat: Cocoa & caramel palette`. The body follows `.github/pull_request_template.md`, opening with: "> **Part 4 of 4 of the Brownie rename. Merge the whole stack together, then follow the cutover guide below. Don't deploy a partial stack.**" Then What / Why / Approach (one bullet per decision: the eyes as one component with explicit `badge`/`md` variants rather than per-caller sizes; the md eyes in a fixed 10px slot so text doesn't shift; table-driven tokens; the `--brand-*` logo colours left as PR 3 set them) / Changes (the §9 grep output). Then a final section, **"Cutover guide"**, containing `/tmp/<your-handle>/guide.md` verbatim. If `gh` refuses the body as too long (65,536 characters), put "The cutover guide is the first comment." in its place and post it with `gh pr comment --body-file`. End the body with the attribution line from your brief.
- [ ] **Step 5:** Send the tech-lead the PR URL, the contact sheet path from Task 7, the rehearsal log path, and any finding the spec didn't anticipate (for example the Codex resume result or `prose-of`).

## Carried over from PR 3 (deferred items)

- `apps/web/public/offline.html` still draws the old inline roofline glyph above "Can't reach Brownie". PR 4 replaces it with the hood (inline SVG from `brand/`, with the `-reversed` drawing for dark) and the new palette.
- `DESIGN.md` still has "Open Factory" prose (lines ~2, 168, 256, 285, 421), the `brand-orange`/`brand-ink` names (~5, 6, 189, 469) and a `favicon.ico` mention (~421). PR 3 changed only its two `brand/USAGE.md` references. The Session-timeline line becomes "a quiet line with the one-colour Brownie mark (`SystemMark`, 16px, `currentColor`)"; in the Inbox pane header the mark is 20px (the slot size).
- The screenshot runner captures at 1280 and 375 px only. Per-capture widths arrive in PR 4; include the Session-with-notice and Inbox views again so the designer can check `SystemMark` on the Paper and Night grounds.
- `apps/docs/src/og/card.ts`: `GROUND`/`INK`/`MUTED` are still the old colours.
- `LoadingMark` is interim (light geometry, caramel eyes on a caramel hood in dark); the PR 4 loading state replaces it.
- PRODUCT.md's Logo files bullet (the CMO's wording) says "PNG and ICO files are rendered at build". No ICO is rendered any more; ask the CMO to drop "ICO".
- PRODUCT.md and `brand/BRAND-GUIDELINES.md` §4 cite `--signal-text` `#894C14`; make sure the token table uses that value.
- `docs/designs/pwa-ux.md` is a frozen design doc: its old orange/ink hex values (~175, 181, 216) were left as they were.
