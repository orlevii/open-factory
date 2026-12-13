# Brownie PR 3: brand and name. Implementation plan

> **Amended 2026-12-13 (spec §14):** a fresh start on an empty database. There is no data migration (0072 is deleted), the migrations are rebuilt as domain baselines, there is no cutover guide, the HKDF salt is now `keys/v1`, the repo is `usebrownie/brownie`, and the license is Apache 2.0. Where this plan describes those, it is history.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the Brownie brand masters, the logo components drawn from them, icons rendered at build from them, "Brownie" as the visible name everywhere, and the CMO's README and docs wording.

**Architecture:** The brand-v2 SVG masters move into `brand/`, and they are the only geometry source. The web's logo components read path data copied from them into one module, `brand-paths.ts`, which a test checks against the masters. The PWA icon plugin rasterises whole masters with Resvg, so no colour or geometry lives in code. The name sweep is a string change with the tests that assert it. The docs and README take the CMO's two cherry-picked commits.

**Tech Stack:** React 19 + Vite (apps/web), Astro Starlight (apps/docs), `@resvg/resvg-js` 2.6.2, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-12-brownie-rebrand-design.md` (§2, §6, §9–§11). The palette is PR 4 (§7); this PR leaves the UI tokens alone.

## Global Constraints

- Branch `feat/brownie-brand`, based on `refactor/brownie-system` (PR 2). Worktree `.worktrees/brownie-pr3`. Your Postgres is on **:5504** (postgres:18) and your server on `PORT=3204`, with your own `BROWNIE_HOME` under `/tmp/<you>/`. Never :5432, :3000 or :3001. Pin `DATABASE_URL` on every test command.
- Commit only with `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …` (Or Levi, no `Co-Authored-By`). Cherry-picks use the same prefix. Never merge, never force-push, never `git stash`.
- **Repo stays binary-clean:** add only `.svg` and `.md` from the kit. Never a PNG or ICO, never the kit's `presentation/` or brand-guide HTML, never anything from `/tmp/of-cto/brownie-kit/kit`. Screenshots go to `/tmp/<you>/shots`.
- **Never retype or redraw the logo.** Path data is copied from the masters by the script in Task 2, and nothing else.
- The UI palette tokens (`--background`, `--signal`…) don't change here. Only the three logo colours change: `--brand-caramel: #E8973F`, `--brand-fudge: #3A241A`, `--brand-paper: #FBF6F0`. These are logo colours from the masters, not UI tokens; PR 4 keeps them.
- Run only the changed files' tests (`pnpm vitest run <files>`), scoped typecheck (`pnpm --filter @brownie/web exec tsc --noEmit`, the same for `@brownie/docs`) and `pnpm lint`. Never the full suite, never `vitest related`.
- On GitHub use plain names, with every `@handle` in backticks. No factory mentions.
- **Spec §11 rules, in full:** never touch live things (the server on :3000, the DB on :5432, `/home/ubuntu/open-factory`, the main checkout, the tmux session, live agent containers); never rename or move paths on this host; never use the live server's credentials or vault; stop only your own processes, by pid file or port, never `pkill`/`killall` by pattern; scratch files only in `/tmp/<you>/`; pipe raw Docker exec output through `tr -d '\000'`; never print secrets or env values. If a command is denied, stop and report it to the tech-lead.
- **After any rebase or cherry-pick**, re-check every commit: `git log --format='%h %an|%ae|%cn|%ce [%(trailers)]' refactor/brownie-system..` shows Or Levi in both fields and no trailers. A rebase rewrites the committer.
- The PR body opens with: "Part 3 of 4 of the Brownie rename. Merge the whole stack together, then follow the cutover guide in PR 4. Don't deploy a partial stack."

## Review Focus

1. **The collapsed sidebar and narrow screens.** The 29px lockup is about 113px wide, and the header must not overflow at 390px or in the collapsed rail, where the Mark alone shows. Task 7's shots fail on horizontal overflow; check the collapsed state explicitly.
2. **The dark theme draws the reversed masters,** not recoloured light ones: a caramel hood, Paper eyes and a Paper wordmark. jsdom can't see this (and AGENTS.md forbids asserting DOM structure or styling), so Task 7's dark shots are the check. Task 2's test pins the reversed geometry itself.
3. **Notification icon and badge.** Android uses only the badge's alpha, so a badge with opaque background pixels shows as a white square. Task 3 asserts the badge's and the monochrome icon's corners are transparent and every opaque pixel is white.
4. **A dangling reference to a deleted file** (`favicon.ico`, `brand/horizontal-*.svg`, `brand/USAGE.md`) breaks the docs build or the og card at deploy, not in jsdom. Task 6 runs a grep and the docs build before deleting.
5. **The cherry-pick's identity.** A cherry-pick without the `env -u` prefix records the session's committer. Task 5 checks `%an|%ae|%cn|%ce` and trailers on both picked commits.

---

### Task 1: The brand masters in `brand/`

**Files:**
- Create: `brand/brownie-*.svg` (26 files), `brand/BRAND-GUIDELINES.md`
- (Old files are deleted in Task 6, once nothing reads them.)

- [ ] **Step 1: Copy the masters**

```bash
KIT=/home/ubuntu/open-factory/agents/7j1f22tm/workspace/brand-v2
for f in "$KIT"/svg/brownie-*.svg; do
  [ "$(basename "$f")" = brownie-status-set.svg ] || cp "$f" brand/
done
cp "$KIT/repo/BRAND-GUIDELINES.md" brand/BRAND-GUIDELINES.md
```
`repo/BRAND-GUIDELINES.md` is the CMO's **repo version** of the guide: it already points at `brand/`, has no `web/` folder, no status set and no stale "Open Factory files" item. Copy it as is and don't edit it. Never copy the kit-root `BRAND-GUIDELINES.md`. If you can't read the kit, stop and ask the tech-lead; don't take the files from anywhere else.

- [ ] **Step 2: Check that the staged files are SVG and Markdown only**

Run: `git add brand && git diff --cached --name-only | grep -vE '\.(svg|md)$'`
Expected: no output. `git diff --cached --name-only | wc -l` → 27 (26 SVGs + the guide).

Also: `git grep -niE 'open.?factory|sawtooth|status-set|\bweb/' -- brand/BRAND-GUIDELINES.md` → no hits.

- [ ] **Step 3: Commit** `chore(brand): add the Brownie brand masters`

### Task 2: Logo components from the masters

**Files:**
- Create: `apps/web/src/components/brand-paths.ts`, `apps/web/src/components/brand-paths.test.ts`
- Modify: `apps/web/src/components/wordmark.tsx`, `apps/web/src/styles.css` (the three `--brand-*` lines, about line 97–100), `apps/web/src/components/app-sidebar.tsx:183-187`, `apps/web/src/components/auth-card.tsx:31`, `apps/web/src/features/onboarding/onboarding-frame.tsx:51`, and the tests that look the logo up by name (Task 4 lists them)

**Interfaces:**
- Produces in `brand-paths.ts`:
  ```ts
  export type Eye = { cx: number; cy: number; r: number };
  export type Hood = { d: string; eyes: readonly [Eye, Eye] };
  export const SMALL: Hood;            // brand/brownie-symbol-small.svg
  export const SMALL_REVERSED: Hood;   // brand/brownie-symbol-small-reversed.svg
  export const SMALL_VIEWBOX = "32 12 192 226";
  export const LOCKUP: Hood;           // the <g> of brand/brownie-horizontal.svg
  export const LOCKUP_REVERSED: Hood;  // the <g> of brand/brownie-horizontal-reversed.svg
  export const WORDMARK: { d: string; x: number }; // the second <path> (identical in both files), x = 287.05
  export const LOCKUP_VIEWBOX = "34 14 882.50 227";
  ```
- `wordmark.tsx` keeps its exports and props unchanged: `Mark({ className, label })`, `LoadingMark({ className })`, `Wordmark({ className })`.

- [ ] **Step 1: Write the failing test `brand-paths.test.ts`.** It reads each master from `brand/` with `fs` and parses `viewBox`, every `<path d>` and every `<circle cx cy r>` with a regex. Tests:
  - `"each logo constant is the master's geometry, unchanged"`: a `test.each` over `[SMALL, "brownie-symbol-small.svg"]`, `[SMALL_REVERSED, "brownie-symbol-small-reversed.svg"]`, `[LOCKUP, "brownie-horizontal.svg"]`, `[LOCKUP_REVERSED, "brownie-horizontal-reversed.svg"]`. It expects `hood.d` to equal the first path's `d`, and `hood.eyes` to equal the two circles as numbers.
  - `"the wordmark is the lockup's second path at its offset"`: `WORDMARK.d` equals the second path of both horizontal masters, and `WORDMARK.x === 287.05`.
  - `"view boxes match the masters"`: for `SMALL_VIEWBOX` and `LOCKUP_VIEWBOX`.
  The regression it catches: a retyped or hand-edited logo, or a master updated without the app.

- [ ] **Step 2: Run it.** `pnpm vitest run apps/web/src/components/brand-paths.test.ts` → FAIL (module missing).

- [ ] **Step 3: Generate `brand-paths.ts`** with a throwaway node script in `/tmp/<you>/` that reads the four masters and prints the constants. Paste its output. Keep the master's numbers as strings, exactly as written (`0.00`, `882.50`). Add one header comment: "Copied from brand/ by script; never edit by hand. brand-paths.test.ts checks it."

- [ ] **Step 4: Run the test.** PASS.

- [ ] **Step 5: Rewrite `wordmark.tsx`** on the new constants. Don't add boolean props; each export stays an explicit variant.
  - A private `HoodShape({ hood, fill, eyeFill }: { hood: Hood; fill: string; eyeFill: string })` returns the `<path>` and two `<circle>`s. It's module-level, never defined inside another component.
  - `Mark`: two `<svg viewBox={SMALL_VIEWBOX}>`. Light (`dark:hidden`): `SMALL` with fill and eyes `var(--brand-fudge)`. Dark (`hidden dark:block`): `SMALL_REVERSED` with fill `var(--brand-caramel)` and eyes `var(--brand-paper)`. The `label` behaviour is unchanged (`role="img"` + `aria-label` with a label, `aria-hidden` without), on a wrapping `<span className="inline-flex …">` so both drawings share one accessible node.
  - `Wordmark`: the same swap on `LOCKUP_VIEWBOX`. Light: `LOCKUP` plus `WORDMARK` (at `transform="translate(287.05 0)"`), all `var(--brand-fudge)`. Dark: `LOCKUP_REVERSED` caramel/paper, plus `WORDMARK` in `var(--brand-paper)`. `aria-label="Brownie"`. The default height class is `h-[29px]` (was `h-5`).
  - `LoadingMark` (interim until PR 4): one `<svg viewBox={SMALL_VIEWBOX}>`, `SMALL` in `var(--mark-track)`, then `SMALL` in `var(--brand-caramel)` with the existing `bwn-ignite` class.
  - The static `<svg>` bodies are hoisted to module-level JSX constants (they never change), so a render rebuilds no paths.
  - Replace the Sawtooth comments with one line: the geometry is from `brand/` via `brand-paths.ts`; see `brand/BRAND-GUIDELINES.md`.

- [ ] **Step 6: The brand colours in `styles.css`.** Replace the three `--brand-*` lines with `--brand-caramel: #e8973f; --brand-fudge: #3a241a; --brand-paper: #fbf6f0;`. Keep the comment "logo colours: exact values, for the logo only". `git grep -n 'brand-orange\|brand-ink'` → no hits.

- [ ] **Step 7: Logo sizes.**
  - `app-sidebar.tsx`: `<Wordmark className="h-[29px] group-data-[collapsible=icon]:hidden" />`; the link's `aria-label="Brownie"`; the collapsed `Mark` stays `size-5` (the small cut is built for 16–32px).
  - `auth-card.tsx` and `onboarding-frame.tsx`: `h-8` (32px).
  - `route-states.tsx`: the default.

- [ ] **Step 8: Tests.** Update every `getByRole("img", { name: "Open Factory" })` / `getByLabelText("Open Factory")` to `"Brownie"` (`git grep -n '"Open Factory"' apps/web/src/test apps/web/src/**/*.test.tsx`). Run those files plus `apps/web/src/test/shell.test.tsx`, `apps/web/src/test/sign-in.test.tsx`, `apps/web/src/test/route-states.test.tsx` and `apps/web/src/test/onboarding.test.tsx` → PASS.

- [ ] **Step 9: Commit** `feat(web): Brownie logo components from the brand masters`

### Task 3: Icons rendered from the masters, favicon and manifest

**Files:**
- Modify: `apps/web/vite/pwa-icons.ts`, `apps/web/vite/pwa-icons.test.ts`, `apps/web/public/manifest.webmanifest:3-4`, `apps/web/index.html:7-8,14,35`, `apps/web/public/sw.js:1,78`
- Replace: `apps/web/public/favicon.svg` ← `brand/brownie-favicon.svg` (copy, byte for byte)
- Delete: `apps/web/public/favicon.ico`

**Interfaces:**
- Produces:
  ```ts
  export type IconVariant = { file: string; size: number; master: string }; // master: a file name in brand/
  export const VARIANTS: IconVariant[];
  export function rasterise(v: IconVariant): { png: Buffer; rgba: Uint8Array }; // rgba = Resvg's rendered pixels, v.size × v.size
  export function pwaIcons(): Plugin; // name "brownie:pwa-icons"; URLs unchanged: /icons/<file>
  ```
- `VARIANTS` (the file names are unchanged, so `manifest.webmanifest` and `sw.js` keep their URLs):

  | file | size | master |
  |---|---|---|
  | icon-192.png | 192 | brownie-app-icon.svg |
  | icon-512.png | 512 | brownie-app-icon.svg |
  | icon-maskable-512.png | 512 | brownie-app-icon-maskable.svg |
  | icon-monochrome-512.png | 512 | brownie-app-icon-monochrome.svg |
  | apple-touch-icon.png | 180 | brownie-app-icon-square.svg |
  | badge-96.png | 96 | brownie-badge-96.svg |

- [ ] **Step 1: Write the failing tests** in `pwa-icons.test.ts`. Keep the two existing tests (emit set and size; dev-server serving). Add a `test.each` over `VARIANTS` using `rasterise`:
  - `"%s: corners are <opaque|transparent> as its mask needs"`: the alpha of pixel (0,0) is 255 for `icon-maskable-512.png` and `apple-touch-icon.png` (full-bleed tiles), and 0 for `icon-192.png`, `icon-512.png` (rounded tile), `icon-monochrome-512.png` and `badge-96.png`;
  - `"%s: draws the mark"`: more than 5% of the pixels have alpha > 0;
  - `"monochrome and badge use only alpha: every visible pixel is white"`: for those two, every pixel with alpha > 0 has r = g = b = 255. Antialiased edges are premultiplied-safe in Resvg's straight RGBA; if the edges fail, compare only pixels with alpha = 255.
- [ ] **Step 2: Run.** `pnpm vitest run apps/web/vite/pwa-icons.test.ts` → FAIL (`rasterise` missing).
- [ ] **Step 3: Implement.**
  - Delete `roofline`, `iconSvg`, `BOX_W`/`CX`/`CY`/`INK`/`ORANGE`.
  - `rasterise` reads `brand/<master>` (resolved from the module's directory, as `logoPath` is now) and renders it with `new Resvg(svg, { fitTo: { mode: "width", value: v.size } })`. It returns `.asPng()` and `.pixels`.
  - The plugin caches `rasterise(v).png` per file, as now.
- [ ] **Step 4: Run.** PASS.
- [ ] **Step 5: Favicon and head.**
  - Copy `brand/brownie-favicon.svg` over `apps/web/public/favicon.svg`.
  - `git rm apps/web/public/favicon.ico`, and delete `<link rel="icon" href="/favicon.ico" sizes="48x48" />` from `index.html`. `git grep -n 'favicon.ico'` → no hits outside `docs/superpowers`.
  - **48px PNG fallback (unconditional; nobody here can run Safari):** add a `favicon-48.png` variant (48, `brownie-favicon.svg`) to `VARIANTS`, rendered at build and never committed, and link it after the SVG: `<link rel="icon" type="image/png" sizes="48x48" href="/icons/favicon-48.png">`. Browsers that take the SVG still prefer it.
  - `index.html`: `apple-mobile-web-app-title` and `<title>` → `Brownie`.
  - `manifest.webmanifest`: `name` and `short_name` → `"Brownie"`. The colours wait for PR 4.
  - `sw.js`: the header comment and `FALLBACK_TITLE = "Brownie"`.
- [ ] **Step 6: Run** `pnpm vitest run apps/web/vite/pwa-icons.test.ts apps/web/src/sw.test.ts apps/web/src/offline-page.test.ts` (update their "Open Factory" expectations to "Brownie" first) → PASS. Then `pnpm --filter @brownie/web build`, and check `apps/web/dist/icons/` holds the six files.
- [ ] **Step 7: Commit** `feat(web): icons and favicon from the Brownie masters`

### Task 4: "Brownie" everywhere the web app shows the name

**Files:** the hits of `git grep -nE 'Open ?Factory' -- apps/web ':!**/*.test.*' ':!apps/web/src/test/**'` at your base. At `8c28e323`, after Tasks 2–3, these remain:
- `apps/web/public/offline.html:8` (`<title>`) and `:161` ("Brownie needs to be online…")
- `apps/web/src/components/auth-card.tsx:22`, `page-header.tsx:44`, `route-states.tsx:27` (`document.title` suffix `· Brownie`)
- `apps/web/src/features/install/add-to-home-drawer.tsx:48` ("Open Brownie from your Home Screen")
- `apps/web/src/features/install/install-strip.tsx:42-43`
- `apps/web/src/features/notifications/notifications-sheet.tsx:30,43,56`
- `apps/web/src/features/onboarding/onboarding-frame.tsx:14` (`"Set up · Brownie"`)
- `apps/server/src/routes/push.ts`: the push notification title → "Brownie" (and its test's expected title). Agent-facing text (`instructions.ts`, `settings.ts`) was done in PR 2.
- Tests: the 18 files from `git grep -lE 'Open ?Factory' -- 'apps/web/**/*.test.*' 'apps/web/src/test/**'`

- [ ] **Step 1: Replace each visible "Open Factory" with "Brownie"**, keeping the sentence otherwise as is. If a sentence now reads wrong, list it in the PR body for the CMO; don't rewrite it.
- [ ] **Step 2: Update the tests' expected strings** in the same files.
- [ ] **Step 3: Run** the 18 test files plus the changed components' tests: `pnpm vitest run <files>` → PASS. Then `git grep -nE 'Open ?Factory' -- apps/web` → no hits.
- [ ] **Step 4: Commit** `feat(web): the app is called Brownie`

### Task 5: The CMO's README and docs wording

**Files:** whatever commits `4daaeba3` and `078fa34b` touch (README.md, `apps/docs/astro.config.mjs` title/alt/social link, `apps/docs/src/content/docs/**`, including the blog file renamed to `why-i-built-brownie.md`).

- [ ] **Step 1: Cherry-pick, in order, as Or.**
```bash
env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git cherry-pick 4daaeba3 078fa34b
```
Don't use `-x` or `-s` (they add trailers).

- [ ] **Step 2: Resolve conflicts with these rules.**
  - Keep PR 1's identifiers: astro `base: "/brownie"`, the editLink to `orlevii/brownie`, `bwn-band` in `index.mdx`, and the `BROWNIE_*`/`bwn` names.
  - Keep the CMO's wording everywhere else. In astro.config.mjs that's the title, the logo `alt` and the GitHub social href.
  - Continue with `env -u … git cherry-pick --continue`. If a conflict is about wording rather than an identifier, stop and ask the tech-lead.

- [ ] **Step 3: Check the identity and trailers**

Run: `git log -2 --format='%h %an|%ae|%cn|%ce [%(trailers)]'`
Expected: both lines `Or Levi|orlevi128@gmail.com|Or Levi|orlevi128@gmail.com []`.

- [ ] **Step 4: Sweep for leftovers in the content**

Run: `git grep -nE 'open-factory|Open ?Factory|OPEN_FACTORY|FACTORY_|mcp__factory|@factory|factory-message|TODO\(brownie\)|\bof-band\b' -- README.md apps/docs/src/content`
Expected: no hits. Fix identifiers yourself. Send wording to the CMO through the tech-lead.

- [ ] **Step 5: Build the docs.** `pnpm --filter @brownie/docs build` → succeeds (the blog slug rename must not leave a broken internal link; Starlight fails on missing pages it resolves).

### Task 6: Point every consumer at the new masters, delete the old ones, and fix the prose

**Files:**
- Modify:
  - `README.md:3-6` (the logo `<picture>`): dark `srcset="brand/brownie-horizontal-reversed.svg"`, light `src="brand/brownie-horizontal.svg"`, `alt="Brownie"`. The screenshot `<picture>`s are the CMO's.
  - `apps/docs/astro.config.mjs:19-20`: `logo.light: "../../brand/brownie-horizontal.svg"`, `logo.dark: "../../brand/brownie-horizontal-reversed.svg"`.
  - `apps/docs/src/og/card.ts:6`: `import logoSvg from "../../../../brand/brownie-horizontal.svg?raw";`. Keep the logo **44px tall** and fix the size comment for the 3.89:1 lockup: "at 44px tall it is about 171px wide". Its `GROUND`/`INK`/`MUTED` colours are PR 4's.
  - `apps/docs/public/favicon.svg` ← `brand/brownie-favicon.svg`.
  - `PRODUCT.md:54-66`, `AGENTS.md`, `CONTRIBUTING.md`; and in `DESIGN.md`, only the two `brand/USAGE.md` references (lines 181 and 474, which become `brand/BRAND-GUIDELINES.md`). PR 4 rewrites the rest of DESIGN.md.
- Delete: `brand/horizontal-color.svg`, `brand/horizontal-dark.svg`, `brand/symbol-small-color.svg`, `brand/USAGE.md`

- [ ] **Step 1: Re-point the consumers** listed above.
- [ ] **Step 2: Check that nothing else reads the old files.**

Run: `git grep -nE 'horizontal-(color|dark)\.svg|symbol-small-color\.svg|USAGE\.md' -- ':!docs/superpowers'`
Expected: no hits.

- [ ] **Step 3: `git rm` the four old files.**
- [ ] **Step 4: Prose.**
  - `PRODUCT.md` Brand Commitments:
    - **Name:** Brownie; the wordmark reads "brownie", lowercase.
    - **Logo:** "The Hood". Take the idea and the rules from BRAND-GUIDELINES.md §1–3 and §7: never retype the wordmark; clear space 1.5 S; the small cut at 32px and below; the `-reversed` files on dark grounds.
    - **Logo colours:** Caramel `#E8973F`, Fudge `#3A241A`, Paper `#FBF6F0`.
    - **Logo files:** `brand/` holds every master, and `brand/BRAND-GUIDELINES.md` is binding.
    - "One factory per deployment" → "one team per deployment". The opening "Open Factory is…" → "Brownie is…".
    - Any other bare "factory" goes, by context: "team" for the organisation, "Brownie" for the system. The CPO checks PRODUCT.md in review.
  - `AGENTS.md` and `CONTRIBUTING.md`: the name, and every remaining bare "factory" by the same rule (CONTRIBUTING's "Your factory" → "Your team"). The links already point at `orlevii/brownie` (PR 1).
  - Then `git grep -niE '\bfactory\b|open.?factory' -- PRODUCT.md AGENTS.md CONTRIBUTING.md README.md` → only the software factory pattern, if anything.
- [ ] **Step 5: Leftovers outside the CMO's surface** (should be done in PR 1; verify and finish them here). `git grep -nE 'Open ?Factory|open-factory' -- apps/docs ':!apps/docs/src/content'` covers `authors.mjs` ("Brownie CMO"), `Consent.astro`, `PageTitle.astro`, `og/card.ts` (`DEFAULT_TITLE`, `DEFAULT_ALT`, the comment), `og/meta.ts`, `og/card.test.ts`, and the `brand.css`/`blog.css` comments. Expected: no hits after the fix.
- [ ] **Step 6: Run** `pnpm vitest run apps/docs/src/og/card.test.ts`, then `pnpm --filter @brownie/docs build`, `pnpm --filter @brownie/web build` and `pnpm lint` → all pass.
- [ ] **Step 7: Commit** `chore(brand): point docs and README at the Brownie masters; drop the Sawtooth files`

### Task 7: Checks, screenshots and the draft PR

- [ ] **Step 1: The done-check greps** (spec §9), at your head:
```bash
git grep -IinE 'open.?factory|open_factory' -- ':!docs/superpowers/specs/2026-12-12-brownie-*' ':!docs/superpowers/plans/2026-12-12-brownie-*' ':!docs/superpowers/README.md'
git ls-files | grep -iE '\.(png|ico|jpe?g|gif|webp)$'
git ls-files brand | grep -vE '\.(svg|md)$'
```
  Expected: no output from any of them. The factory-concept greps were PR 2's; re-run them and list any hit in the PR body.
- [ ] **Step 2: Scoped checks.** `pnpm --filter @brownie/web exec tsc --noEmit`, `pnpm --filter @brownie/docs exec tsc --noEmit` (or `astro check` if that's the docs' check), `pnpm lint`, plus every test file touched in Tasks 2–6 → PASS.
- [ ] **Step 3: Screenshots** (at the runner's 1280/375 widths: per-capture widths arrive in PR 4; say so in the PR body; also note there that offline.html keeps the old inline roofline until PR 4) with `pnpm shots` (see `docs/shots.md`): `SHOTS_DATABASE_URL=postgres://postgres:postgres@localhost:5504/postgres`, `--out /tmp/<you>/shots`. Capture light and dark at the runner's widths:
  - sign-in (auth card, 32px logo);
  - the Inbox with the sidebar expanded (29px logo) and collapsed (Mark);
  - an agent's Session with a working turn (the interim ignite on the new mark is in LoadingMark only; the tooth stays until PR 4);
  - the onboarding frame;
  - the offline page.
  The run must report no overflow, console error or HTTP failure. Send the contact sheet's path to the tech-lead for the designer. Never commit a screenshot.
- [ ] **Step 4: Re-check every commit's identity before the push:** `git log --format='%h %an|%cn [%(trailers)]' refactor/brownie-system..` → all `Or Levi|Or Levi []`.
- [ ] **Step 5: Push and open the draft PR**
```bash
git push -u origin feat/brownie-brand
gh pr create --draft --base refactor/brownie-system --head feat/brownie-brand \
  --title "feat: Brownie brand and name" --body-file /tmp/<you>/pr3.md
```
  The body follows `.github/pull_request_template.md`, with the template's comments removed. It opens with the "Part 3 of 4" banner (Global Constraints). Approach bullets:
  - path data copied by script from the masters and checked by a test, rather than retyped;
  - icons rasterised from whole masters, rather than cut in code;
  - favicon.ico deleted, rather than kept, because the SVG favicon plus a 48px PNG rendered at build covers every browser with no binary in the repo;
  - logo colours set to the brand values now, rather than in PR 4, because they're logo constants, not UI tokens;
  - the CMO's wording cherry-picked as Or.
  Changes: brand/, web logo and icons, name sweep, README and docs, product docs. List any sentence flagged for the CMO. Link the spec. Plain names only.
- [ ] **Step 6: CI.** Wait for CI on the PR; fix failures in new commits (never force-push), and re-run Step 4's identity check after any rebase.

## Carried over from PR 2 (deferred items)

- `apps/docs/src/content/**` and README still carry PR 2's identifiers: `FACTORY_*` env names, `@factory`, `mcp__factory__*` and `get_factory_settings`/`update_factory_settings` (for example `self-hosting/kits.md` line 18), `.factory/`, `/settings/factory`, "Settings → Factory". PR 2 left them alone (content is PR 3). The cherry-pick resolution must fix them to `BROWNIE_*`, `@brownie`, `mcp__brownie__*`, `get_team_settings`/`update_team_settings`, `.brownie/`, `/settings/team`.
- Still "Open Factory" for this PR: the web's visible product name, `apps/web/public/{manifest.webmanifest,sw.js,offline.html,favicon.svg}`, `apps/docs/astro.config.mjs` title, the push title in `apps/server/src/routes/push.ts`, `index.html`, `CONTRIBUTING.md` ("Your factory" link text), `DESIGN.md`/`PRODUCT.md` prose (the "factory floor" and "factory notice" wording and the lucide `Factory` icon on system notices in `message-block.tsx`).
- Cutover guide items (PR 4's guide) that PR 2's changes need: rewrite `uploads.stored_path` (`.factory/uploads/` → `.brownie/uploads/`) and `mv .factory .brownie` plus the `info/exclude` line in every agent folder (the uploads code now only accepts `.brownie/uploads/…`); rename all 37 env names (a leftover `FACTORY_HOME` is silently ignored, only `BROWNIE_SECRET_KEY` is required); before the first boot run the read-only checks `select type, count(*), pg_size_pretty(sum(pg_column_size(payload))) from session_events group by type` (migration 0072's boot time) and `select 1 from principals where handle = 'brownie'` (the handle is now reserved); expect old tool-call rows to read `mcp__brownie__update_factory_settings` (the spec keeps `args.tool`); `/settings/factory` bookmarks now 404.
- Parked minors from PR 2's reviews: migration 0072's test lacks seeds for the `control`, `hibernated`, `spawned`, `config_changed`, `session_reset` and `operator_input` `by` types and for a scheduler envelope; the `turn_end` statement matches no row (no writer).
