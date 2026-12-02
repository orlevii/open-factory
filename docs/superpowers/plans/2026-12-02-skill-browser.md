# Skill Browser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a skill becomes a page, `/skills/<group>/<name>/<path>`, with the agent Files page's layout (tree left, file right, a URL per file). It is built on a `FileBrowser` extracted from `features/files/` that takes a root, and it adds a `MarkdownFile` (Rendered/Source) that the workspace Files page gets too.

**Architecture:** On the server, a new skill-file reader in `apps/server/src/library/skill-files.ts` returns the workspace `FolderListing`/`OpenFile` shapes. Three routes under `/api/library/skills/:group/:name/` (`list`, `file`, `raw`) replace the text-only `file` route, and the skill detail gains its users (agents by ref, profiles, kits), its frontmatter and its file counts. On the web, `features/files/` is split into a root-agnostic browser (`FileRoot` in a context, consumed by the tree, listing, strips, states and the pane switch) plus two roots: `workspaceRoot(agentRef)` (editable, with `save`) and `skillRoot(group, name)` (read-only and `pinned` for GitHub). The skill page is a route under the Skills layout. Its root view is the Overview, every skill link goes through one `SkillLink`, and the skill side sheet is deleted.

**Tech Stack:** TypeScript, Fastify + fastify-type-provider-zod, Zod (shared schemas), Postgres (tests only), React 19, TanStack Router/Query, react-markdown 10 + remark-gfm 4 (already deps), `yaml` (already a web dep), CodeMirror via `CodeSurface`, Vitest + Testing Library, Biome, `pnpm shots`.

**Spec:** of-cpo's approved design for T-11 part 3, quoted in full in "Design (verbatim)" at the end of this file. There is no separate spec document. Prior art: `docs/superpowers/plans/2026-11-30-workspace-file-browser-{1-server,2-web}.md` (#235/#236).

**Branch:** `feat/skill-browser` in `<repo>/.worktrees/skills` (based on `main`, which has part 1, the save bar, merged as #256). The PR targets `main`. **One PR, 21 tasks** (Task 0 to Task 20). Natural split if it must be two PRs: Tasks 0–9 (server, extraction, MarkdownFile on Files) and then Tasks 10–20 (the skill page).

## Gaps (the design is silent or contradicts the code; defaults chosen, flagged for of-cpo)

1. **Used by for bundled skills** (`profile:<p>`, `kit:<k>`): the server gives them no users today (a bundled skill is outside the Library namespace). GAP (default chosen: Used by shows only the owning profile or kit, as one link; no agents).
2. **SVG:** `uploads/sniff.ts` treats SVG as a plain file, and the workspace serves it as an attachment. GAP (default chosen: an `svg` view kind and inline `image/svg+xml` with a strict CSP only in the skill root. The workspace Files page keeps SVG as a download, unchanged).
3. **Rendered/Source on editable workspace markdown:** GAP (default chosen: one per-browser preference shared by both roots (`localStorage` `of-markdown-view`), defaulting to Rendered. Rendered shows the current draft, unsaved edits included, and editing happens in Source. The SaveBar stays visible in both modes).
4. **Agent users need refs:** `LibraryStore.agents()` yields handles only. GAP (default chosen: carry `ref` and `handle`, and link to `/agents/$ref/config`. As today, archived (terminated) agents don't count).
5. **Download card copy:** `DownloadCard` hard-codes "Larger than 1 MB", but the skill text cap is 256 KB. GAP (default chosen: the root carries `textCap` and the card says "Larger than 256 KB" / "Larger than 1 MB" from it).
6. **"Unusable" skills:** today `unusable` means only "the picked folder is a link", and its files are never read (a security rule). A malformed SKILL.md frontmatter is `ok`. GAP (default chosen: an unusable or missing skill shows its problem on Overview and "Its files can't be read: <detail>" in place of the tree. "SKILL.md opens in Source with diagnostics" applies to a usable skill whose frontmatter doesn't parse: Overview shows the problem, and SKILL.md opens in Source with the error as a line-1 diagnostic).
7. **Where the 2,000-file cap applies:** GAP (default chosen: the first 2,000 files in the sorted walk (the order `listSkillFiles` uses today) are shown, and folders list only the entries that hold them. The tree ends with "Showing 2,000 of N files" (N counted up to 100,000). A file past the cap still opens by its URL).
8. **A link or `.git` inside a skill:** today the listing drops them and the text route refuses them with 400. GAP (default chosen: they are invisible: never listed, and 404 `path_not_found` when asked for by URL, so the existence of `.git` or a link is never confirmed).
9. **Relative images in markdown** contradict DESIGN.md ("No markdown image ever loads automatically"). GAP (default chosen: only a relative path that resolves inside the same skill or workspace root loads, through that root's raw endpoint (same origin, sandboxed CSP). Absolute and http(s) images stay links, as now).
10. **Existing DESIGN.md rules the design overrides:** "Untrusted text … SKILL.md … Neither is ever markdown or links" and the Markdown "no image loads" rule. GAP (default chosen: amend both in Task 17, scoped to file browsers: sanitised rendering with Source one toggle away, every hidden item counted).
11. **Tree root row:** the sketch shows "▾ tdd" as the first tree row. GAP (default chosen: a browser that has an Overview leads its tree with a row named for the root that links to the Overview. The workspace has no Overview and no root row).
12. **Palette "Skills" group position:** DESIGN.md says late-arriving groups sit last. GAP (default chosen: Skills shows only for a non-empty query, matched on name or description, at most 5 rows, placed after Actions and before Tasks. Its data is the Library list, prefetched when the palette opens).
13. **Library name → group:** Configure rows, kit rows and spawn listings name a Library skill only by name. GAP (default chosen: resolve it as the server does (`resolveSkill`): the first ready source that lists the name, else `host`. A name in neither links to `unknown/<name>`, which shows its "missing" state).
14. **Bundled skills of an agent** (`agents/<ref>/config/skills/`) have no Library group. GAP (default chosen: not a link, as today).
15. **The Skills list's skill peek arrival** (`{ peek: { kind: "skill" } }` router state): no caller sends it outside `use-peek.ts`. GAP (default chosen: delete the `skill` peek kind. Only `source` stays).

## Global Constraints

- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "…"`. **No Co-Authored-By trailer.** Check with `git log -1 --format='%an%n%B'`: the author is Or Levi and there is no trailer. One commit per task unless a step says otherwise.
- **Never merge**, **never force-push**, never push before Task 19.
- **No backward compatibility (AGENTS.md, ADR 0028):** the text-only `GET …/file`, `skillFileQuerySchema`, `skillFileTextSchema`, `skillFileQueryOptions`, `usedByProfiles`, the detail's `files`/`skillMd`/`skillMdCut`, the skill peek, `FileView` and the `skill` peek kind are deleted, not aliased.
- **No @mentions** in files, commits or GitHub. Use plain names.
- **Never print env or secret values** (`GH_TOKEN`, `OPENAI_API_KEY`, `DATABASE_URL` contents in logs).
- **Security boundary:** skill content is untrusted. Never loosen sanitising to make something render. No raw HTML (no `rehype-raw`), default URL sanitising is kept, mermaid is code, and images load only from the root's own raw endpoint. Skill files never follow a link, `.git` is never served, and every served byte carries `nosniff`, a sandboxing CSP and `no-store`.
- **2 vCPUs shared with other agents:** run only the tests each task lists (`pnpm test:related <files>` or `pnpm vitest run <file>`), never `pnpm test`. Run one heavy job at a time (a test run, a build, a dev server or shots).
- **Server tests:** `export DATABASE_URL=postgres://<credentials>@localhost:<test-port>/postgres` (the `skills-pg` test container, postgres:18, on its test port; use the credentials from your local setup. Start it with `docker start skills-pg` if it is stopped). Never :5432 (the live factory port).
- **Dev server (manual checks only):** `PORT=3165 FACTORY_HOME=$(mktemp -d /tmp/skills-home.XXXX) pnpm dev`.
- **Lint:** record `pnpm lint 2>&1 | tail -3` in Task 0. The branch adds no warnings.
- **Values:** the skill text cap is `TEXT_CAP = 256 * 1024` (exists, `library/skill-files.ts`), `SHOWN_FILE_CAP = 2000`, `TOTAL_COUNT_CAP = 100_000`, and the workspace cap is `MAX_TEXT_BYTES` (1 MiB, shared). Raw SVG CSP: `default-src 'none'; style-src 'unsafe-inline'; sandbox`. Other served files keep `default-src 'none'; sandbox`.
- **Exact copy:** "Rendered" / "Source" (segmented control, labelled "View"); "Rendering hides N items · View source" (singular "1 item"); "This skill isn't in the Library anymore" + "Back to Skills"; "Fetch again" / "Fetching…"; the facts line carries only the state word ("Unusable", "Not fetched", "Missing", "Hidden") and the body says the reason once, as a sentence: "Its files can't be read: the skill folder is a link." (unusable; a server reason other than a stand-in for the state is shown after the colon, neutralised) or "This skill hasn't been fetched yet." with the "Fetch again" button (a GitHub cache with no code; the chip is neutral, never crimson, in the Skills list and on the page); "Showing 2,000 of N files"; "Runs code (N hooks)" (ink text, ochre icon); "Used by"; "No agents, profiles or kits use it."; "Larger than 256 KB" / "Larger than 1 MB"; facts line "Used by 3 agents · 2 profiles · 1 kit" (agents, profiles, kits; zero parts dropped; the Skills list uses the same order); host skills "From the host's skills folder · Live"; a hook is "PreToolUse · Bash" (event · matcher) over its command; "SKILL.md frontmatter doesn't parse: <message>"; Gone shows the heading and one "Back to Skills" button, no facts; back link "← Skills" in the lead row; document title "<file> · <skill> · Skills" (root: "<skill> · Skills").
- **Testing (AGENTS.md):** behaviour only, failure cases beside happy paths, security boundaries crossed in a test, one behaviour per test named for it, no class or style assertions, no existence-only tests. Server routes run against real Postgres through `makeTestApp`. Web tests use `renderApp` + `mockApi`.
- **React (react-best-practices, composition-patterns):** the root is a context value, so leaves read `useFileRoot()` and nothing threads `agentRef`. A capability decides the variant: `root.save ? <EditableTextFile/> : <ReadOnlyTextFile/>`, never `readOnly` booleans passed down. Explicit view components switch on `view.kind`. Derive in render with no mirrored state in effects. Ancestor folders load in parallel (`useQueries`). No components defined inside components. CodeMirror stays lazy. Module-level `select`s and plugin arrays.

## Review Focus

1. **A path that escapes the skill:** `../x`, `a/../../x`, `%2e%2e/`, an absolute path, an empty or `.` segment, a link in the middle (`refs -> /etc`), a link as the file, `.GIT/config`. Expected: 400 `invalid_path` for malformed paths, and 404 `path_not_found` for a link or `.git` on any route (`list`, `file`, `raw`). Test in Task 1 (unit) and Task 2 (route, one `test.each` over all three routes).
2. **An SVG or HTML file with script.** Expected: SVG is served inline as `image/svg+xml` with the SVG CSP and rendered only through `<img>`. HTML is an octet-stream attachment. Markdown `<script>`/`<img onerror>`/`javascript:` render as nothing active and are counted. Tests in Task 2 (headers) and Task 7 (markdown).
3. **Relative markdown links:** `./references/a.md`, `../SKILL.md` (from a subfolder), `references/a.md#part`, `../../../etc/passwd` (escapes the root), `mailto:`, and `#anchor`. Expected: inside the root opens it in the tree, an escape is inert text, `#anchor` stays an in-page anchor, and http(s) opens a new tab. Test in Task 7.
4. **Bidi and invisible characters in rendered markdown** (a Trojan Source line, a zero-width joiner in a link text). Expected: dropped from the rendered text and counted in "Rendering hides N items". Source shows them as tokens. Test in Task 7.
5. **A skill name or group with characters that need encoding** (`source:<uuid>`, `profile:my profile`, a name with a dot). Expected: the URL round-trips through `skillHref` and the router, and the API gets the exact group and name. Test in Task 10.

---

### Task 0: Set up

**Files:** none. The branch is based on `origin/main` (the save bar is in), so there is nothing to rebase. Before pushing (Task 19), merge `origin/main` into the branch with a normal merge commit.

- [ ] **Step 1:** `cd <repo>/.worktrees/skills && git fetch origin && git merge-base --is-ancestor origin/main HEAD && echo ok`. If it doesn't print ok (main moved on), **stop and ask the tech lead**. Don't merge or rebase on your own.
- [ ] **Step 2:** `pnpm install`, then `pnpm lint 2>&1 | tail -3` and record the warning count in your notes.
- [ ] **Step 3:** Check that the save-bar shapes are what this plan assumes: `components/save-bar.tsx` exports `SaveBar` (props dirty, saving, consequence, outcome, outcomeKey, canSave, onSave, onDiscard, returnFocus, width, layout `"page"|"settings"|"pane"`, active, saveId, onHeight) and `SaveBarSlot`. `use-file-draft.ts` returns `bar: { outcome, consequence, outcomeKey }`, and `text-file.tsx` renders `<SaveBar layout="pane" …>`. If they differ, adapt Task 4/5's names to the code.
- [ ] **Step 4:** `docker start skills-pg` (or check that it is up: `docker ps --filter name=skills-pg`).

---

## Phase A: server

### Task 1: The skill-file reader

**Files:**
- Modify: `packages/shared/src/files.ts` (`executable` on entries and files; an `svg` view)
- Rewrite: `apps/server/src/library/skill-files.ts`
- Rewrite: `apps/server/src/library/skill-files.test.ts`
- Modify: `apps/server/src/uploads/sniff.ts` (export `isSvg(head: Buffer): boolean`, the check it already makes at lines ~194–195)
- Modify: `apps/server/src/http/served-file.ts` (an optional `csp`)

**Interfaces (Produces):**
```ts
// packages/shared/src/files.ts
fileEntrySchema: + executable: z.boolean().optional()   // set only by the skill root
fileViewSchema:  + z.object({ kind: z.literal("svg") })   // skill root only (Gap 2)
openFileSchema:  + executable: z.boolean().optional()

// apps/server/src/library/skill-files.ts
export const TEXT_CAP = 256 * 1024;
export const SHOWN_FILE_CAP = 2000;
export const TOTAL_COUNT_CAP = 100_000;
export type SkillWalk = { shown: Set<string>; folders: Set<string>; total: number }; // shown file paths, the folders holding them ("" included)
export async function walkSkill(dir: string): Promise<SkillWalk>;
export async function listSkillFolder(dir: string, rel: string, walk: SkillWalk): Promise<FolderListing>;
export async function openSkillFile(dir: string, rel: string): Promise<OpenFile>;
export async function rawSkillFile(dir: string, rel: string): Promise<RawFile & { svg: boolean }>; // RawFile from files/workspace-files.ts
export async function readSkillMdText(dir: string): Promise<{ text: string; cut: boolean }>;    // kept as is

// served-file.ts
servedFileHeaders(reply, { mime, type, asciiName, originalName, csp?: string })  // default "default-src 'none'; sandbox"
```

Rules, all in one module and never following a link:
- **Path:** `parseWalkedPath` (from `files/walked-path.ts`) gives 400 `invalid_path`. Then every segment is `lstat`ed. A missing segment, a symlink at any depth, or a segment equal to `.git` in any case → 404 `path_not_found` (Gap 8). The final open is `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, then `fstat().isFile()`. A FIFO or socket → 422 `not_a_regular_file`. A folder asked for as a file in `raw` → 422 `not_a_file`.
- **Walk:** sorted by name (the comparator `listSkillFiles` uses today), skipping `.git` and links. The first 2,000 regular files go into `shown`, and their ancestor folders into `folders`. The walk keeps counting until `TOTAL_COUNT_CAP`.
- **List:** entries are sorted folders-then-files as `WorkspaceFiles.list` does. A folder appears only if it is in `walk.folders`, and a file only if it is in `walk.shown`. `isLink` is always false, `executable` comes from `mode & 0o111`, and `total` = entries listed (the skill-wide cap line comes from the detail, Task 3).
- **Open:** a folder → `{ view: { kind: "folder" } }`. Then sniff the head. An image → `image` with dims, as the workspace does. `isSvg` and at most `TEXT_CAP` → `svg`. Over `TEXT_CAP` → `file` with `tooLarge: true`. Otherwise valid UTF-8 with no NUL → `text` with `hash: fileHash(buf)`. Otherwise `file` with `tooLarge: false`. `modifiedAt` comes from the stat.
- **Raw:** a stream from the `O_NOFOLLOW` handle, with `image` from the sniff and `svg: isSvg(head)`.

- [ ] **Step 1: Write the failing tests** in `skill-files.test.ts` against a temp skill folder (`mkdtempSync`) holding `SKILL.md`, `scripts/run.sh` (0755), `references/a.md`, `pic.png` (a real 1×1 PNG), `logo.svg`, `bin.dat` (has NUL), `big.txt` (TEXT_CAP + 1 bytes), `.git/config`, `link-out -> /etc`, `references/link-file -> ../SKILL.md`, and a FIFO `pipe`:
  - `listSkillFolder(root, "")` lists `references`, `scripts`, `SKILL.md`, `bin.dat`, `big.txt`, `logo.svg`, `pic.png` (folders first) and no `.git`, `link-out` or `pipe`. `run.sh` has `executable: true` and `SKILL.md` has `executable: false`.
  - `test.each(["../x", "a/../../x", "/etc/passwd", "a//b", "./x", "a\u0000b"])` → `invalid_path` 400 (`parseWalkedPath`'s rules; a backslash is a legal Linux name, so `a\\b` is just a missing file → 404).
  - `test.each([".git/config", ".GIT/config", "link-out", "link-out/passwd", "references/link-file", "nope.md"])` on `openSkillFile` **and** `rawSkillFile` → 404 `path_not_found`.
  - `openSkillFile` gives `text` for `SKILL.md` (with the exact content and hash), `image` 1×1 for `pic.png`, `svg` for `logo.svg`, `file`+`tooLarge` for `big.txt`, `file` for `bin.dat`, and `folder` for `scripts`.
  - The FIFO → 422 `not_a_regular_file`, without hanging.
  - The cap: a folder of 2,050 files `f0000…f2049` → `walk.total === 2050`. `listSkillFolder` of it lists 2,000 entries (shown ones only), and the root lists the folder.
  - A path that becomes a link after the walk (replace `scripts/run.sh` with a link between `walkSkill` and `openSkillFile`) → 404, not the target's bytes.
- [ ] **Step 2:** `DATABASE_URL=… pnpm vitest run apps/server/src/library/skill-files.test.ts` → FAIL (the functions are missing).
- [ ] **Step 3:** Implement, deleting `listSkillFiles`, `readSkillFile`, `FILE_MSG` and `FILE_LIST_CAP`. Add `isSvg` to `sniff.ts` (moved from the inline check, which then calls it) and `csp` to `servedFileHeaders`. Add the `svg` view and `executable` to the shared schemas.
- [ ] **Step 4:** Run the test → PASS. Then `pnpm test:related apps/server/src/uploads/sniff.ts apps/server/src/http/served-file.ts packages/shared/src/files.ts` → PASS (the workspace routes are unchanged).
- [ ] **Step 5:** Commit `feat(library): read skill folders as file-browser listings`.

### Task 2: Skill file routes

**Files:**
- Modify: `apps/server/src/routes/library.ts`, `apps/server/src/routes/library.test.ts`
- Modify: `apps/server/src/library/library-index.ts` (public `skillDir`, replacing `fileText`)
- Modify: `packages/shared/src/library.ts` (delete `skillFileQuerySchema` and `skillFileTextSchema`; add `skillPathQuerySchema`)

**Interfaces (Produces):**
```ts
// library-index.ts
/** The real folder of a readable skill and its walk. 404 skill_not_found (no row in the group);
 *  409 skill_unavailable (missing/unusable; message = the row's stateDetail). */
async skillFiles(group: string, name: string): Promise<{ dir: string; walk: SkillWalk }>;

// shared
export const skillPathQuerySchema = z.object({ path: z.string().default(""), download: z.string().optional() });

// routes (requireUser, as the rest of /api/library)
GET /api/library/skills/:group/:name/list?path=   → FolderListing
GET /api/library/skills/:group/:name/file?path=   → OpenFile
GET /api/library/skills/:group/:name/raw?path=[&download=1]  (exposeHeadRoute: false)
```
Raw: an image → inline, with its sniffed mime. SVG (not `download`) → inline `image/svg+xml` with the SVG CSP (Global Constraints). Anything else, and any `download=1` → attachment `application/octet-stream`. Always `nosniff`, `private, no-store`, and `content-length`. The ASCII/`filename*` names work as in `routes/files.ts` (extract its `asciiName` line into `served-file.ts` as `asciiFileName(name)` and use it from both).

- [ ] **Step 1: Failing route tests** (seed a folder source via `POST /api/library/sources` on a temp folder, as the existing tests do, plus a host skill under `t.app.config.hostClaudeDir/skills`):
  - The auth table: the three new routes give 401 with no cookie and 401 with an agent token (extend the existing `[method, url]` table and drop the old `file?path=notes.txt` row).
  - `list` at root → 200 `FolderListing` with `executable` marks. `file?path=SKILL.md` → 200 `text`. `raw?path=pic.png` → `image/png`, inline, `nosniff`, `default-src 'none'; sandbox`, `private, no-store`, and the exact bytes.
  - `raw?path=logo.svg` → `image/svg+xml`, inline, with CSP exactly `default-src 'none'; style-src 'unsafe-inline'; sandbox`. With `&download=1` → octet-stream attachment.
  - `raw?path=page.html` → octet-stream attachment (never `text/html`).
  - `test.each` over `list`/`file`/`raw` × `["../x", "link-out/passwd", ".git/config"]` → 400 `invalid_path` for the first, 404 `path_not_found` for the rest (Review Focus 1).
  - Unknown skill → 404 `skill_not_found`. A source skill whose picked folder is a link (state `unusable`) → 409 `skill_unavailable` on all three routes, with no file bytes.
  - `GET …/file` no longer returns `{ path, text }` (it returns the `OpenFile` shape: assert `view.kind`).
- [ ] **Step 2:** `DATABASE_URL=… pnpm vitest run apps/server/src/routes/library.test.ts` → FAIL.
- [ ] **Step 3:** Implement `skillFiles` (reusing `dirOf`, but distinguishing "no row" from "no dir") and the three routes. Delete `fileText`.
- [ ] **Step 4:** `pnpm vitest run apps/server/src/routes/library.test.ts apps/server/src/routes/files.test.ts apps/server/src/library/library-index.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(library): skill list, file and raw routes`.

### Task 3: Skill detail: users, frontmatter, file counts

**Files:**
- Modify: `packages/shared/src/library.ts` (`skillDetailSchema`), `packages/shared/src/library.test.ts`
- Modify: `apps/server/src/library/library-index.ts` (`AgentUse` with `ref`, `dbStore`, `detail`), `library-index.test.ts`, `library-index.db.test.ts`
- Modify: `apps/server/src/library/skill-md.ts` (export `frontmatterRows`)

**Interfaces (Produces):**
```ts
export const skillUsersSchema = z.object({
  agents: z.array(z.object({ ref: z.string(), handle: z.string() })),
  profiles: z.array(z.string()),
  kits: z.array(z.string()),
});
export const skillDetailSchema = skillRowSchema.extend({
  group: z.string(),
  hooks: z.array(hookDeclSchema),
  users: skillUsersSchema,                                   // sorted; agents by handle
  frontmatter: z.array(z.object({ key: z.string(), value: z.string() })), // SKILL.md's top-level keys, in file order
  frontmatterError: z.string().nullable(),                  // SKILL.md has a `---` block that doesn't parse to a map
  files: z.object({ shown: z.number().int(), total: z.number().int() }), // { 0, 0 } when unreadable
});
// skill-md.ts
export function frontmatterRows(text: string): { rows: { key: string; value: string }[]; error: string | null };
```
A scalar value is `String(v)`. A map or list value is `YAML.stringify(v).trimEnd()`. Agents come from `readModel.agents()` (`ref` included; archived ones left out, as today). For a bundled group (`profile:p` / `kit:k`), `users` is `{ agents: [], profiles: ["p"], kits: [] }` (or `kits: ["k"]`) (Gap 1). `usedByProfiles`, `files[]`, `skillMd` and `skillMdCut` are removed (Overview reads SKILL.md through `…/file`).

- [ ] **Step 1: Failing tests:**
  - `library-index.test.ts`: a skill listed by kit `k1`, profile `dev` and agents `ada` and `bo` → `users` equals `{ agents: [{ref,handle:"ada"},{ref,handle:"bo"}], profiles: ["dev"], kits: ["k1"] }`. A bundled `profile:dev` skill → `{ agents: [], profiles: ["dev"], kits: [] }`.
  - `frontmatterRows`: `name`/`description`/`hooks` (a nested map) give three rows in file order, with hooks' value as YAML text. `---\n: bad: [\n---` gives `error` set and no rows. No frontmatter gives `{ rows: [], error: null }`.
  - The detail of a 2,050-file skill → `files: { shown: 2000, total: 2050 }`. An unusable skill's detail → `files: { shown: 0, total: 0 }`, `frontmatter: []` and status 200 (Overview still shows the problem).
  - `library-index.db.test.ts`: an archived agent listing the skill isn't in `users.agents`.
- [ ] **Step 2:** `DATABASE_URL=… pnpm vitest run apps/server/src/library/library-index.test.ts apps/server/src/library/library-index.db.test.ts packages/shared/src/library.test.ts apps/server/src/library/skill-md.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** The same run → PASS. Then `pnpm test:related apps/server/src/library/library-index.ts` → PASS (the sweep and sources tests that build details).
- [ ] **Step 5:** Commit `feat(library): skill detail lists its users, frontmatter and file counts`.

---

## Phase B: the FileBrowser extraction (Files tests stay green)

### Task 4: `FileRoot` in a context; leaves read it

**Files:**
- Create: `apps/web/src/features/files/root.tsx`, `apps/web/src/features/files/workspace-root.ts`
- Modify: `features/files/api.ts`, `file-tree.tsx`, `folder-listing.tsx`, `path-strip.tsx`, `page-states.tsx` (`NothingHere`), `open-file.tsx`, `image-file.tsx`, `download-card.tsx`, `use-file-draft.ts`, `text-file.tsx`, `files-page.tsx`

**Interfaces (Produces):**
```ts
// root.tsx
import type { FolderListing, OpenFile, SavedFile } from "@open-factory/shared";
import type { LinkOptions } from "@tanstack/react-router";
export interface FileRoot {
  /** Query-key prefix of everything this root reads; Refresh invalidates it. */
  key: readonly unknown[];
  /** What the root is called: the tree's root row, NothingHere's "Open <label>". */
  label: string;
  list(path: string): Promise<FolderListing>;
  open(path: string): Promise<OpenFile>;
  rawUrl(path: string, download?: boolean): string;
  /** Where a path lives in the app (typed router target). */
  href(path: string): LinkOptions;
  /** Content can't change under you: no Refresh. */
  pinned: boolean;
  /** Text above this many bytes isn't shown (the download card's copy). */
  textCap: number;
  /** Present: text is editable (SaveBar, DiskNote, leave guard). Absent: a viewer. */
  save?(path: string, content: string, baseHash: string | null): Promise<SavedFile>;
}
export function FileRootProvider(p: { root: FileRoot; children: ReactNode }): JSX.Element;
export function useFileRoot(): FileRoot;               // throws outside a provider
export type EditableRoot = FileRoot & Required<Pick<FileRoot, "save">>;

// api.ts (replaces the ref-taking versions)
export const folderQuery: (root: FileRoot, path: string) => QueryOptions<FolderListing>; // key [...root.key, "list", path]
export const openFileQuery: (root: FileRoot, path: string) => QueryOptions<OpenFile>;    // key [...root.key, "file", path]

// workspace-root.ts
export function workspaceRoot(agentRef: string): EditableRoot; // memoised per ref (module Map), key ["files", ref], label "Files", pinned false, textCap MAX_TEXT_BYTES
```
Every leaf that took `agentRef` drops it and calls `useFileRoot()`. Links become `<Link {...root.href(path)}>`. `useFileDraft(root: EditableRoot, path, view)`. `DownloadCard` takes `tooLarge` and reads `textCap` for "Larger than 1 MB" / "Larger than 256 KB" (`formatSize` in `format.ts`, which must print `1 MB` for 1,048,576 and `256 KB` for 262,144). `FilesPage` wraps its body in `<FileRootProvider root={workspaceRoot(agentRef)}>`. The route loader uses `openFileQuery(workspaceRoot(ref), path)`.

- [ ] **Step 1: Failing test** in `features/files/format.test.ts`: `formatSize(1_048_576) === "1 MB"` and `formatSize(262_144) === "256 KB"` (only if `formatSize` doesn't already give these; otherwise skip this step). The behaviour test for the refactor is the existing suite.
- [ ] **Step 2: Implement** the context and the rewiring. Make no behaviour change.
- [ ] **Step 3:** `pnpm vitest run apps/web/src/test/agent-files.test.tsx apps/web/src/features/files` → PASS (all of it, unchanged). `pnpm -F @open-factory/web exec tsc --noEmit` → clean.
- [ ] **Step 4:** Commit `refactor(files): the browser reads its root from context`.

### Task 5: `FileBrowser` shell; viewer and editor variants

**Files:**
- Create: `apps/web/src/features/files/file-browser.tsx` (moved from `files-page.tsx`: the body, `FilePane`, `QueryPane`, `Missing`, `FolderPane`, `RefreshButton`)
- Create: `apps/web/src/features/files/read-only-text-file.tsx`
- Rename: `text-file.tsx` → `editable-text-file.tsx` (`TextFile` → `EditableTextFile`)
- Modify: `files-page.tsx` (becomes a thin composition), `page-states.tsx`
- Create: `apps/web/src/features/files/file-browser.test.tsx`

**Interfaces (Produces):**
```tsx
export function FileBrowser(p: {
  path: string;
  /** The page's header row(s) above the body (PageHeader with its actions slot). */
  header: (refresh: ReactNode | null) => ReactNode; // refresh is null when root.pinned
  /** Above the tree and pane (BackToAgent; the skill facts). */
  lead?: ReactNode;
  /** Shown at path "" in place of the root folder's listing (the skill Overview). */
  overview?: ReactNode;
  /** Replaces the body when the root itself is gone (WorkspaceDeleted, SkillGone). */
  gone?: { when(error: unknown): boolean; render: ReactNode };
}): JSX.Element; // must sit inside FileRootProvider

export function ReadOnlyTextFile(p: { path: string; file: OpenFile; view: TextView; drill: boolean }): JSX.Element;
// PathStrip, FileStrip (with download), CodeSurface readOnly wrap (lazy highlighting), no DiskNote, no SaveBar, no useBlocker.
```
`FilePane` keeps the "held draft" logic only on the editable path. `const editable = root.save ? root as EditableRoot : undefined`. With it, `useFileDraft` and `EditableTextFile` work as now. Without it, a text answer renders `ReadOnlyTextFile` straight from the query. Split this so the hook is called unconditionally: an `EditablePane` and a `ViewerPane` component chosen by `root.save` (each with its own hooks). `RefreshButton` invalidates `root.key`.

- [ ] **Step 1: Failing tests** in `file-browser.test.tsx` with a fake read-only root (`list`/`open` from an in-memory map, `href` to a test route, `pinned: true`, no `save`), rendered through a minimal router:
  - Opening a text file shows its content in a read-only editor (`textbox` with `aria-readonly="true"`), and typing doesn't change it.
  - There is no "Save changes" or "Discard" button, and no "Changed on disk" note, even after the fake's `open` returns new content and the query refetches.
  - There is no "Refresh" button when `pinned`. Navigating away needs no confirmation (no `window.confirm` call: spy `window.confirm`).
  - `overview` renders at `""`, and the root folder's listing doesn't.
  - `gone.when(error)` true for the open error → `gone.render` replaces the body.
- [ ] **Step 2:** `pnpm vitest run apps/web/src/features/files/file-browser.test.tsx` → FAIL.
- [ ] **Step 3:** Implement. `FilesPage` becomes `<FileRootProvider root={workspaceRoot(agentRef)}><FileBrowser path header={…} lead={<BackToAgent/>} gone={{ when: isWorkspaceDeleted, render: <WorkspaceDeleted/> }} /></FileRootProvider>`. Keep "a deleted workspace doesn't replace a held draft" inside the editable pane (`gone` applies only when no edits are held: pass `held` from the editable pane up through a callback ref or decide it inside `FileBrowser` via a `useHeldDraft` context. Pick the context: the editable pane writes `held` to it).
- [ ] **Step 4:** `pnpm vitest run apps/web/src/features/files apps/web/src/test/agent-files.test.tsx` → PASS (the Files tests unchanged). Run tsc for web.
- [ ] **Step 5:** Commit `refactor(files): extract FileBrowser with editable and read-only text`.

### Task 6: Images on a plate (SVG) and executables

**Files:**
- Modify: `features/files/open-file.tsx` (a `svg` case), `image-file.tsx`, `file-strip.tsx` (a "Runs code" mark), `file-tree.tsx` and `folder-listing.tsx` (an executable mark)
- Test: `features/files/file-browser.test.tsx`

Behaviour: the `svg` view renders `ImageFile` (an `<img src={root.rawUrl(path)}>` on the plate, never inline SVG markup), and FileStrip shows no dimensions. An `executable` file shows "Runs code" in the file strip (warning icon plus the words, as the version-pin badge style: never colour alone). Tree and listing rows get the same mark as an accessible suffix (the name's accessible label ends ", runs code") and a 12px icon.

- [ ] **Step 1: Failing tests** (fake root): `logo.svg` with view `svg` → an `img` named "logo.svg" whose `src` is the root's raw URL, and no `svg` element inside the pane. An `executable` file → the text "Runs code" in the strip, and the tree row's accessible name "run.sh, runs code".
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run the file-browser and agent-files tests → PASS.
- [ ] **Step 5:** Commit `feat(files): SVG through img and the Runs code mark`.

---

## Phase C: MarkdownFile

### Task 7: Sanitised markdown with root links and hidden-item counting

**Files:**
- Create: `apps/web/src/components/markdown/hidden.ts`, `hidden.test.ts`
- Create: `apps/web/src/components/markdown/frontmatter.ts`, `frontmatter.test.ts`
- Modify: `apps/web/src/components/markdown/markdown.tsx` (an optional `links` prop), `markdown.test.tsx` (or the existing markdown test file)
- Modify: `apps/web/src/features/files/paths.ts` (+ `resolveRelative`), `paths.test.ts`

**Interfaces (Produces):**
```ts
// hidden.ts — a remark plugin + the counter it fills
export type HiddenCount = { comments: number; html: number; invisible: number };
export const total: (h: HiddenCount) => number;
/** Drops `html` mdast nodes (a comment `<!-- … -->` counts as a comment, any other as html) and removes
 *  invisible/bidi/control characters (the `isInvisible` set from untrusted-text.tsx, exported) from text,
 *  inlineCode, link titles and image alts, counting each character. */
export function remarkHide(count: HiddenCount): () => (tree: MdastRoot) => void;
export function countHidden(source: string): HiddenCount; // parses once with remark-parse + gfm and runs the plugin

// frontmatter.ts
export function splitFrontmatter(text: string): { rows: { key: string; value: string }[] | null; error: string | null; body: string };
// a leading `---\n…\n---\n` block parsed with `yaml`; rows null when there is none; error when it doesn't parse to a map (body then is the whole text)

// paths.ts
/** `href` relative to the folder of `from`, inside the root; null when it escapes, is absolute, or has a scheme. Keeps a `#fragment`. */
export function resolveRelative(from: string, href: string): { path: string; hash?: string } | null;

// markdown.tsx
export type MarkdownLinks = {
  /** A relative link: the in-app target, or null to render it as inert text. */
  link(href: string): LinkOptions | null;
  /** A relative image: the same-origin URL to load, or null to keep it a link/text. */
  image(src: string): string | null;
};
// Markdown props: + links?: MarkdownLinks; + hidden?: HiddenCount (when set, remarkHide runs with it)
```
With `links`: `imagesAsLinks` loads an image only when `links.image(src)` returns a URL, rendering `<img src alt loading="lazy">` with the alt passed through `visibleControls`. Everything else keeps today's link rule. The `a` renderer sends a relative href through `links.link` → `<Link {...target}>`, or inert text when null. Http(s), `mailto:` and `#…` behave as today. `untrusted` stays true for file markdown (mermaid is code). No `rehype-raw`, and the default `urlTransform` is kept. The design names `BlockMarkdown`: that is the streaming wrapper around this same sanitised `Markdown`, and a whole file isn't streamed, so `MarkdownFile` uses `Markdown` directly. The sanitiser is the same one.

- [ ] **Step 1: Failing tests:**
  - `hidden.test.ts`: `"a<!-- x -->b"` → comments 1. `"<div>x</div>\n\n<img src=x onerror=alert(1)>"` → html 2. `"a‮b‍c"` → invisible 2. `"\`code​\`"` → invisible 1. Plain text → all 0.
  - `frontmatter.test.ts`: the `name`/`description` block → two rows and the body without the block. A broken YAML block → `error` set, `rows` null, body = whole text. No block → `rows: null, error: null`.
  - `paths.test.ts`: `resolveRelative("references/a.md", "../SKILL.md")` → `{ path: "SKILL.md" }`. `("SKILL.md", "references/b.md#part")` → `{ path: "references/b.md", hash: "part" }`. `("a.md", "../../x")` → null. `("a.md", "/etc/x")` → null. `("a.md", "https://x")` → null. `("a.md", "%2e%2e/x")` → null (decoded before resolving).
  - Markdown with `links` (render test): `[b](./b.md)` → a link whose href is the target's built href. `[x](../../../etc/passwd)` → no link, text "x". `![d](./d.png)` → an `img` with the resolved URL. `![e](https://evil/e.png)` → no `img`, a link "Image: e". `<script>alert(1)</script>` and `<img src=x onerror=alert(1)>` → no `script`/`img` element. `[x](javascript:alert(1))` → no anchor with that href. A `mermaid` fence → `<pre><code>`.
- [ ] **Step 2:** `pnpm vitest run apps/web/src/components/markdown apps/web/src/features/files/paths.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Export `isInvisible` from `untrusted-text.tsx` (no behaviour change there).
- [ ] **Step 4:** Run → PASS. Then `pnpm test:related apps/web/src/components/markdown/markdown.tsx` → PASS (chat, tasks and inbox markdown keep their behaviour: without `links`, images stay links).
- [ ] **Step 5:** Commit `feat(markdown): root-relative links and images, and counted hidden items`.

### Task 8: `MarkdownFile` with the Rendered/Source toggle

**Files:**
- Create: `apps/web/src/features/files/markdown-file.tsx`, `use-markdown-view.ts`, `markdown-file.test.tsx`
- Modify: `features/files/file-browser.tsx` (`ViewerPane` routes `.md`/`.markdown`/`.mdx` text to it)

**Interfaces (Produces):**
```tsx
export type MarkdownView = "rendered" | "source";
/** Per-browser (localStorage "of-markdown-view"), default "rendered", synced across tabs (useSyncExternalStore). */
export function useMarkdownView(): [MarkdownView, (v: MarkdownView) => void];
export const isMarkdownPath: (path: string) => boolean;

/** Composition: the toggle sits in the FileStrip's actions; the body is chosen by the view. */
export function MarkdownFile(p: {
  path: string;
  text: string;
  /** The Source body (ReadOnlyTextFile's CodeSurface or the editable one). */
  source: ReactNode;
  /** Forces Source for this visit (an unusable SKILL.md, Gap 6) and shows these diagnostics. */
  forceSource?: { diagnostics: readonly Diag[] };
}): JSX.Element;
export function RenderedMarkdown(p: { path: string; text: string; hidden: HiddenCount }): JSX.Element;
// frontmatter table (two columns, keys mono, values pre-wrap UntrustedProse), then <Markdown variant="detail" untrusted links={rootLinks(root, path)} hidden={…} />
export function rootLinks(root: FileRoot, from: string): MarkdownLinks; // link → root.href(resolved), image → root.rawUrl(resolved)
```
The toggle is a segmented control labelled "View" with "Rendered" and "Source" (DESIGN.md form controls). When `total(hidden) > 0` in Rendered: one muted line under the strip, "Rendering hides N items · View source", where "View source" is a button that switches to Source. The count comes from one `countHidden(body)` per text (`useMemo` on the text).

- [ ] **Step 1: Failing tests** (fake read-only root):
  - A `.md` file opens Rendered: a heading role for `# Patterns` and no code editor. Clicking "Source" shows the editor with the raw text. Remounting the browser opens Source (the preference is remembered, and `localStorage["of-markdown-view"] === "source"`).
  - The frontmatter renders as a table with a row "name | tdd", and the `---` lines don't render as text.
  - `"a <!-- x --> <b>c</b> ‮"` → "Rendering hides 3 items · View source". Pressing "View source" shows Source. A file with nothing hidden has no such line.
  - Clicking `[b](./b.md)` navigates the browser to `b.md` (its file strip shows "b.md"). `![p](./p.png)` → an `img` whose `src` is `root.rawUrl("p.png")`.
  - A non-markdown text file has no "View" control.
- [ ] **Step 2:** Run `pnpm vitest run apps/web/src/features/files/markdown-file.test.tsx` → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(files): MarkdownFile with Rendered and Source`.

### Task 9: Preview on the workspace Files page

**Files:**
- Modify: `features/files/editable-text-file.tsx` (markdown files wrap the editor in `MarkdownFile`)
- Test: `apps/web/src/test/agent-files.test.tsx`

Behaviour (Gap 3): a markdown file opens in Source in an editable root (a workspace) and Rendered in a read-only root (a skill); the user's last pick is remembered per browser for each kind of root (localStorage `of-markdown-view-editable` and `of-markdown-view-readonly`, synced across tabs). Rendered shows the **draft** (`d.draft.content`), and the SaveBar stays and works in both modes. Switching to Source keeps the draft and the cursor state (`states` map). The leave guard is unchanged.

- [ ] **Step 1: Failing tests** in `agent-files.test.tsx`: opening `notes/plan.md` shows the rendered heading. Pressing Source, typing `# New`, then Rendered shows "New" as a heading and the SaveBar's "Save changes", and saving PUTs the typed content. A `.txt` file has no "View" control. (Existing tests that type into a `.md` file switch to Source first, or use a `.txt` fixture.)
- [ ] **Step 2:** Run `pnpm vitest run apps/web/src/test/agent-files.test.tsx` → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS (the whole file).
- [ ] **Step 5:** Commit `feat(files): markdown preview in workspace files`.

---

## Phase D: the skill page

### Task 10: Route, `skillRoot`, `SkillLink`

**Files:**
- Create: `apps/web/src/routes/_app/skills.$group.$name.$.tsx`
- Create: `apps/web/src/features/skills/skill-root.ts`, `skill-link.tsx`, `skill-link.test.tsx`
- Create: `apps/web/src/features/skills/page/skill-page.tsx` (the shell)
- Modify: `apps/web/src/lib/library.ts` (`skillQueryOptions` parses the new detail; delete `skillFileQueryOptions`; add `libraryGroupOf`)
- Test: `apps/web/src/test/skill-page.test.tsx` (new)

**Interfaces (Produces):**
```ts
// skill-root.ts
export function skillRoot(group: string, name: string, pinned: boolean): FileRoot;
// key ["library", "skill-files", group, name]; label = name; textCap 256 * 1024; no save;
// list/open via apiFetch(`/api/library/skills/${enc(group)}/${enc(name)}/list|file?path=`), rawUrl …/raw?path=[&download=1];
// href(path) = skillHref(group, name, path); pinned = the group is a GitHub source (true) — folder/host/profile/kit are live (false)

// skill-link.tsx
export function skillHref(group: string, name: string, path?: string): LinkOptions; // { to: "/skills/$group/$name/$", params: { group, name, _splat: toSplat(path ?? "") } }
export function SkillLink(p: { group: string; name: string; path?: string; className?: string; children: ReactNode } & Omit<LinkProps, "to" | "params">): JSX.Element;
/** A Library skill by name only (Gap 13). Waits on the cached Library list; plain text until it resolves. */
export function LibrarySkillLink(p: { name: string; className?: string; children?: ReactNode }): JSX.Element;

// lib/library.ts
export function libraryGroupOf(data: SkillGroupsResponse, name: string): string; // first ready source group listing it, else "host" if present, else "unknown"
```
Route: `createFileRoute("/_app/skills/$group/$name/$")`. The loader (not on `preload`) fetches the detail and the open file in parallel (`Promise.allSettled`) and prefetches the ancestor folders, as the Files route does. A 404 `skill_not_found` on the detail is **not** `notFound()`: the page shows its own Gone state (Task 13). The component renders `<SkillPage key={`${group}/${name}`} group name path />`. The `skills.tsx` layout loader already loads the Library, and the sidebar's `isActive("/skills")` prefix rule keeps Skills active (asserted below).

`SkillPage` = `<FileRootProvider root={skillRoot(…)}><FileBrowser path header={…} lead={<SkillFacts/>} overview={<SkillOverview/>} gone={…} /></FileRootProvider>`. The header is `PageHeader` with title `name` (mono, `visibleControls`) and Refresh (absent when pinned). Above the body, the lead row is a ghost "Skills" back link (as `BackToAgent`, to `/skills`). In this task `SkillFacts` and `SkillOverview` are stubs that render the description only. Task 11 fills them.

- [ ] **Step 1: Failing tests:**
  - `skill-link.test.tsx`: `test.each([["host","tdd",""],["source:7f3c-…","a.b","references/x y.md"],["profile:my profile","s","#a/%b"]])`: render `<SkillLink>` and click it → the router location's params equal the inputs exactly, and the API gets `group`/`name` URL-encoded once (Review Focus 5).
  - `libraryGroupOf`: a name in source A (ready), source B and host → `source:A`. Host only → `host`. Neither → `unknown`. A name only in an `adding` source → `host` if present, else `unknown`.
  - `skill-page.test.tsx`: visiting `/skills/host/tdd` renders the h1 "tdd" and the document title "tdd · Skills". The sidebar's Skills row has `aria-current="page"`. `/skills/host/tdd/scripts/run.sh` opens that file read-only. A folder-source skill shows Refresh, and a GitHub one doesn't.
- [ ] **Step 2:** Run `pnpm vitest run apps/web/src/features/skills/skill-link.test.tsx apps/web/src/test/skill-page.test.tsx apps/web/src/lib` → FAIL.
- [ ] **Step 3:** Implement. Regenerate the route tree (`pnpm -F @open-factory/web exec tsr generate` or let the Vite plugin do it during the test run; commit `routeTree.gen.ts`).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(skills): skill page route and SkillLink`.

### Task 11: Overview and the facts

**Files:**
- Create: `features/skills/page/skill-facts.tsx`, `skill-overview.tsx`, `users-list.tsx`
- Move: `RunsCode` from `features/skills/peeks/skill-peek.tsx` into `features/skills/page/runs-code.tsx` (the peek dies in Task 14)
- Test: `apps/web/src/test/skill-page.test.tsx`

Behaviour:
- **Facts (lead, under the header):** "From <source label> · <short pin>" where the pin is the existing copy button for the full commit (DESIGN.md Provenance; reuse the source peek's pin component). "From the host's skills folder" / "From profile <link>" / "From kit <link>". For a folder source "Live". The state (`RowState` + `stateDetail`) when not ok. "⚠ Runs code (N hooks)" when there are hooks (warning icon plus words). The users line "Used by 3 agents · 2 profiles · 1 kit" (zero parts dropped, "No agents, profiles or kits use it." when none). The source label is a button that opens the Source peek: navigate to `/skills` with router state `{ peek: { kind: "source", id } }` (the existing arrival).
- **Overview (path ""):** the description (`UntrustedProse`), Runs code with every hook in full (event, matcher, command: `UntrustedCode`, never clamped below 200 lines, as today), and Used by as three labelled lists: agents → `/agents/$ref/config`, profiles → `/profiles/$name`, kits → `/kits/$name`. Then SKILL.md: `RenderedMarkdown` of the `…/file?path=SKILL.md` text under a "SKILL.md" heading with a link to open the file. Its frontmatter is the key/value table (from `splitFrontmatter`, so it matches the file view) and its hidden-items line works as in MarkdownFile. SKILL.md is always Rendered on Overview. The file view follows the toggle.
- **The tree:** leads with the root row (Gap 11), named `name`, linking to `""` and `aria-current` at the root. When `detail.files.total > detail.files.shown`, it ends with the muted non-interactive row "Showing 2,000 of 2,050 files" (`toLocaleString("en-US")`). Top-level folders start collapsed except the open path's ancestors (today's rule. Assert it).

- [ ] **Step 1: Failing tests** (`mockApi` with a detail: 2 hooks, users `{ agents:[ada], profiles:["dev","ops"], kits:["k1"] }`, files `{2000, 2050}`):
  - The facts line reads "Used by 1 agent · 2 profiles · 1 kit". "Runs code (2 hooks)" is shown.
  - Overview lists both hooks' full commands (a 300-line command shows all 300 lines' text). The agent link goes to `/agents/<ref>/config`, the profile link to `/profiles/dev`, the kit link to `/kits/k1`.
  - SKILL.md renders as markdown under Overview, with a frontmatter row "name | tdd".
  - The pin copy button's accessible name contains the full commit.
  - The tree ends with "Showing 2,000 of 2,050 files". The `references` folder is collapsed (`aria-expanded="false"`) when visiting the root.
  - A skill with no users shows "No agents, profiles or kits use it."
  - Clicking the source label lands on `/skills` with the Source peek open (its dialog is named for the source).
- [ ] **Step 2:** Run `pnpm vitest run apps/web/src/test/skill-page.test.tsx` → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(skills): skill Overview with provenance, hooks and users`.

### Task 12: Keyboard, drill and large skills

**Files:** Test only (plus fixes if they fail): `apps/web/src/test/skill-page.test.tsx`.

Note `use-tree-keys`, `use-drill` and `use-drill-focus` are reused unchanged through `FileBrowser`. This task proves the skill page behaves as Files does.

- [ ] **Step 1: Tests:** ArrowDown/ArrowRight/Enter in the tree open `references/patterns.md` (as in the Files test of the same keys). Below 46rem (mock the container width as `agent-files.test.tsx` does), the drill layout shows the listing, then the file with Up, and focus lands on the file's name heading. A 2,000-entry folder renders without a "Couldn't load" row.
- [ ] **Step 2:** Run → if any fail, fix in `FileBrowser`/`skillRoot` (not in the tests) and re-run → PASS.
- [ ] **Step 3:** Commit `test(skills): skill tree keyboard and drill layout`.

### Task 13: States

**Files:**
- Create: `features/skills/page/skill-states.tsx`
- Modify: `skill-page.tsx`, `skill-overview.tsx`
- Test: `apps/web/src/test/skill-page.test.tsx`

Behaviour:
- **Gone** (the detail is 404 `skill_not_found`): the whole body is `SkillGone`, with the heading "This skill isn't in the Library anymore" and the outline link "Back to Skills".
- **Unavailable** (`state` missing/unusable, so file routes 409): the facts line shows the state word only. In place of the tree and pane, one sentence: "Its files can't be read: the skill folder is a link." (unusable), "Its files can't be read." when there is no reason, or "This skill hasn't been fetched yet." with Fetch again (Gap 6). A live (non-GitHub) skill keeps Refresh in the header. No requests to `list`/`file` (the loader and tree skip them when `detail.state` isn't `ok`/`hidden`).
- **Fetch again** (`fetchAgain: true`, a GitHub source with no cache): the Overview shows the state plus an outline "Fetch again" button that calls `refetchSource(id)`. It reads "Fetching…" with a spinner, then the detail and Library queries invalidate. On failure there is an `ErrorLine` with the server's message and Retry.
- **Frontmatter error** (`frontmatterError` set): the Overview shows "SKILL.md frontmatter doesn't parse: <error>", and opening `SKILL.md` forces Source (`MarkdownFile forceSource`) with a line-1 error diagnostic carrying the message.
- **Missing path:** the existing `NothingHere` (through the root: "Open <folder>" or "Open tdd").

- [ ] **Step 1: Failing tests:** one per state above, asserting the copy, the link target (`/skills`), that "Fetch again" POSTs `/api/library/sources/<id>/fetch` and then shows the refetched Overview, that the unavailable skill made no `…/list` request (mockApi call log), that SKILL.md with a bad frontmatter opens in Source with the diagnostic text visible, and that `/skills/host/tdd/nope.md` shows "Nothing at this path" with "Open tdd".
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(skills): skill page states`.

### Task 14: The Skills list links to the page; the skill peek goes

**Files:**
- Modify: `features/skills/skill-list.tsx` (skill rows become `SkillLink` rows; source headers stay peek buttons), `skill-list.test.tsx`
- Modify: `features/skills/use-peek.ts` (`PEEK_KINDS = ["source"]`), `use-library-arrival.ts`, `peeks/peek-sheet.tsx` (source only), `peeks/source-peek.tsx` (its skill rows become `SkillLink`s), `source-peek.test.tsx`
- Delete: `features/skills/peeks/skill-peek.tsx`, `skill-peek.test.tsx`, `file-view.tsx`; `selectSkillRow` in `lib/library.ts` if it has no other caller

Behaviour: a skill row is a link (`<a href>` to its page: ⌘/Ctrl-click and middle-click open a new tab natively), keeps `data-row` so `j`/`k` still move between rows and source headers, and loses `aria-expanded`. Enter follows the link. The Source peek and its keyboard (F6, Space on the shown header) stay for source headers. Arrival with `{ peek: { kind: "source" } }` still works.

- [ ] **Step 1: Failing tests:** in `skill-list.test.tsx`, a skill row is a `link` named for the skill with `href` `/skills/host/tdd`. Clicking it navigates (location pathname). `j`/`k` move focus from a source header to the next skill link. In `source-peek.test.tsx`, the peek's skill rows are links to `/skills/source:<id>/<name>`. Delete the skill-peek tests.
- [ ] **Step 2:** Run `pnpm vitest run apps/web/src/features/skills` → FAIL. **Step 3:** Implement and delete. **Step 4:** Run → PASS. Then `pnpm test:related apps/web/src/lib/library.ts` → PASS.
- [ ] **Step 5:** Commit `feat(skills): skill rows open the skill page`.

### Task 15: Entry points: Configure, profile and kit editors, spawn listings

**Files:**
- Modify: `features/config/skills-section.tsx` (`SkillRowText` name → `LibrarySkillLink`; `BundledSkills` names → `SkillLink` to `profile:<p>`/`kit:<k>` when the config scope is a profile or kit, plain text for an agent (Gap 14); From-kits rows → `LibrarySkillLink` for `library` values, `SkillLink` to `kit:<k>` for a kit's bundled value)
- Modify: `features/config/scope.tsx` if the scope doesn't already expose its kind and name (read it there; no new prop drilling)
- Modify: `features/agents/profile-field.tsx` (the "skills: a, b" summary becomes links)
- Tests: `features/config/skills-section.test.tsx`, the profile-field test (`features/agents/*profile-field*.test.tsx`, or `apps/web/src/test/new-agent*.test.tsx`, whichever covers the summary)

The link lives on the name only. The row's ⋯ menu, remove button and keyboard rows are unchanged, and the link stops propagation so it never toggles a row.

- [ ] **Step 1: Failing tests:** an agent's Configure row for Library skill `tdd` (in source A) is a link to `/skills/source:A/tdd`. A profile `dev`'s bundled `lint` row links to `/skills/profile:dev/lint`. An agent's bundled row is not a link. A kit row from kit `k1` with a bundled value links to `/skills/kit:k1/<name>`. In the new-agent profile summary, each skill name is a link.
- [ ] **Step 2:** Run `pnpm vitest run apps/web/src/features/config/skills-section.test.tsx <profile-field test>` → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(skills): link skills from Configure, editors and spawn listings`.

### Task 16: Palette Skills group

**Files:** Modify `features/palette/command-palette.tsx`, `features/palette/rank.ts` (+ `rank.test.ts`); Test: `apps/web/src/test/command-palette.test.tsx`.

Behaviour (Gap 12): with a non-empty query, a "Skills" group after Actions and before Tasks lists up to 5 Library rows (every group, including profile and kit bundled ones; skipping `unknown`) whose name or description matches, ranked by the existing `rank` scorer. Each row has the mono name and, muted, the group label ("Host", the source label, "profile dev", "kit k1"). Enter navigates to `skillHref(group, name)`. The Library list is prefetched when the palette opens (`qc.prefetchQuery(libraryQueryOptions)`). It never animates.

- [ ] **Step 1: Failing tests:** typing "td" shows a "Skills" group containing "tdd". Enter goes to `/skills/host/tdd`. An empty query shows no Skills group. Seven matches show five. The group order is Agents, Go to, Actions, Skills, Tasks (by heading order in the listbox).
- [ ] **Step 2:** Run `pnpm vitest run apps/web/src/test/command-palette.test.tsx apps/web/src/features/palette` → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(palette): a Skills group`.

### Task 17: DESIGN.md

**Files:** Modify `DESIGN.md` (and `apps/web/src/test/ui-contract-files.ts` / `ui-contract.test.ts` only if a contract test names the renamed `TextFile`).

Edits (plain names, sentence case, the house voice):
- **Untrusted text:** a skill's markdown (SKILL.md and every `.md` in a file browser) renders sanitised by default, with Source one toggle away (Rendered/Source, remembered per browser). Anything rendering drops (comments, HTML, invisible or bidi characters) is counted, "Rendering hides N items · View source", never hidden silently. Hooks are always shown in full. Everything else in the section stands (descriptions and commands stay text).
- **Markdown:** add the one exception to "No markdown image ever loads": in a file browser, an image whose relative path resolves inside the same root loads through that root's raw endpoint. Absolute and http(s) images stay links. A relative link opens the file in the tree, and one that leaves the root is plain text.
- **"Files" becomes "File browser":** one browser, two roots. Workspaces are editable (the editor, the Page forms save bar, the disk note). Skills are read-only: no footer, no disk note, no leave guard, the code surface read-only, and no Refresh when the skill is pinned (GitHub). Mention the tree's root row when the browser has an Overview, and "Showing 2,000 of N files".
- **Skill page (new entry):** `/skills/<group>/<name>/<path>`, the layout of the file browser, a header with the name and Refresh (live roots only), "Skills" back link, the facts line (From… with the pin copy button, state, Runs code (N hooks), Used by counts), the Overview at the root (facts in full, hooks in full, Used by links, SKILL.md rendered like a README with its frontmatter as a key/value table), SVG through `<img>` on the plate, executables marked "Runs code", the 256 KB text cap, and the states (gone, unavailable, Fetch again, frontmatter error, nothing at this path). The skill page keeps the Skills sidebar row active.
- **Skills list:** skill rows are links to the skill page (⌘-click for a new tab). Source headers still open the Source peek. In the Peeks paragraph, Skills keep a peek for sources only.
- **Command palette:** the groups line gains Skills (after Actions, before Tasks).
- **Layout → Agent views:** "Files" there becomes "File browser" where it names the component.

- [ ] **Step 1:** Edit. **Step 2:** `pnpm vitest run apps/web/src/test/ui-contract.test.ts` → PASS. **Step 3:** Commit `docs(design): file browser, skill page and skill markdown`.

### Task 18: Screenshots

**Files:** Create `apps/server/scripts/shots/skill-browser.capture.mjs`.

Seed (fake values only, `epoch: "2026-12-02T10:00:00Z"`, `timeScale` 1):
- Host skills, written with `node:fs` into `<hostDir>/skills` (read `hostDir` from `s.api("GET", "/api/library/skills")`): `tdd` (SKILL.md with frontmatter incl. two hooks, `references/patterns.md` with a heading, a relative link, a relative image `./diagram.png`, an HTML comment, a `<div>` and a U+202E, `references/diagram.png` (a real small PNG), `assets/logo.svg`, `scripts/run.sh` 0755, `bin/tool.bin` with NULs, `data/big.txt` 300 KB) and `huge` (2,050 files in `files/`).
- A folder source (`POST /api/library/sources`) on a temp folder with `writer`, plus `linked`, whose picked folder is a symlink (unusable).
- A GitHub source in the `fetchAgain` state, inserted with `s.sql` (a ready `skill_sources` row with a commit and `skills: ['gh-skill']`, and no cache folder).
- An agent `ada` listing `tdd`, a profile `dev` listing `tdd` with a bundled skill `lint`, and a kit `k1` listing `tdd`. A workspace file `notes/plan.md` for `ada` (through `PUT /api/agents/<ref>/files/file`).
- A SKILL.md with broken frontmatter: host skill `broken`.

Shots (each runs in light/dark × 1280/375 by the runner): `skills-list`, `skill-overview` (`/skills/host/tdd`), `skill-md-rendered` (`…/references/patterns.md`), `skill-md-source` (setup: click "Source"), `skill-code` (`…/scripts/run.sh`), `skill-image` (`…/references/diagram.png`), `skill-svg` (`…/assets/logo.svg`), `skill-download` (`…/bin/tool.bin`), `skill-too-large` (`…/data/big.txt`), `skill-large` (`/skills/host/huge`), `skill-unusable` (`/skills/source:<id>/linked`), `skill-fetch-again` (`/skills/source:<gh>/gh-skill`), `skill-frontmatter-error` (`/skills/host/broken/SKILL.md`), `skill-gone` (`/skills/host/nope`), `skill-missing-path` (`/skills/host/tdd/nope.md`), `skill-bundled` (`/skills/profile:dev/lint`), `palette-skills` (setup: `Control+k`, type "td"), `config-skills` (`/agents/<ada>/config` scrolled to Skills), `files-md-preview` (`/agents/<ada>/files/notes/plan.md`) and `files-md-source` (setup: click "Source"). The `skill-gone` and `skill-missing-path` shots expect the API's 404: if the runner fails the shot on a 4xx response, add the runner's allowance for expected statuses if it has one, else assert the state in a `setup` step and list the shot under "expected 404" in the PR. Don't change the runner's failure rule.

- [ ] **Step 1:** `export SHOTS_DATABASE_URL=postgres://<credentials>@localhost:<test-port>/postgres && pnpm shots apps/server/scripts/shots/skill-browser.capture.mjs --out /tmp/skill-shots` (alone on the host: no tests or dev server running).
- [ ] **Step 2:** Open `/tmp/skill-shots/index.html` and check every shot in all four variants against DESIGN.md (no horizontal overflow at 375, nothing orange but focus, the drill layout on mobile, the facts wrapping). Fix and re-run until the runner exits 0.
- [ ] **Step 3:** Commit the capture file only (`feat(shots): skill browser capture`). The images go to the designer review via the PR body (Task 19), not into git.

### Task 19: Whole-branch review, push, draft PR

- [ ] **Step 1: Review.** Use superpowers:requesting-code-review on `git diff origin/main...HEAD` with this plan and the design. Check especially: Review Focus 1–5, no loosened sanitising (`git diff origin/main...HEAD -- apps/web/src/components/markdown apps/web/src/components/untrusted-text.tsx`), no `rehype-raw`, no `dangerouslySetInnerHTML`, deleted code really gone (`rg "skillFileQueryOptions|usedByProfiles|SkillPeekBody|FileView\\b|readSkillFile|skillFileTextSchema"` is empty), no @mentions in files, and lint warnings ≤ the Task 0 baseline. Fix findings in their own commits, then run only the tests for the files each fix touched.
- [ ] **Step 2: Targeted verification:** `pnpm typecheck` (sequential checkers), `pnpm lint`, and `pnpm test:fast` **only if** the host is quiet (it runs everything changed since `origin/main`, which here is large: prefer `pnpm vitest run` on the test files this plan touched, listed in the PR).
- [ ] **Step 3: Push:** `git fetch origin && git merge origin/main` (a normal merge commit, never rebase), then `git push -u origin feat/skill-browser` (never `--force`).
- [ ] **Step 4: Draft PR:** `gh pr create --draft --base main --head feat/skill-browser --title "feat(skills): a skill page with a shared file browser"`, with a body following `.github/pull_request_template.md` (What, Why, Approach as "<decision>, rather than <alternative>, because <reason>" bullets (the FileRoot context over boolean props, an `svg` view over optional dims, the 2,000-file walk cap, links and `.git` invisible, the Gaps defaults), Changes grouped by server / files / markdown / skills / design). Link this plan, list the Gaps with their defaults for review, attach or link the shots, remove the template's HTML comments, use no @mentions, and end the body with the line `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

### Task 20: CI green

- [ ] **Step 1:** `gh pr checks --watch` (or poll `gh pr checks` every few minutes).
- [ ] **Step 2:** For each failing job, read the log (`gh run view <id> --log-failed`), reproduce with only the failing test file locally, fix, commit, and push (no force). A failure outside this branch's files (a flaky or base-branch failure) gets reported to the tech lead with the job link, not "fixed" here.
- [ ] **Step 3:** Done when every required check is green. Report the PR URL and the shots to the tech lead.

---

## Design (verbatim, from of-cpo, approved by Or)

**Problem:** clicking a skill on the Skills page opens a side sheet with its description, source and a flat Files list ("SKILL.md · View file"). Or wants a file-system tree with rendered previews, reusing the workspace Files browser (#235/#236), and isn't sure a drawer works.

**Decision: a skill becomes a page, `/skills/<group>/<name>/<path>`, with the same layout as the agent Files page** (tree left, file right, a URL per file).
- Groups: `host`, `source:<id>`, `profile:<p>`, `kit:<k>` (names are unique only within a group).
- Clicking a skill row navigates to it. The Source peek stays.
- A drawer (no URL, cramped) and a modal (DESIGN.md forbids centred modals) were rejected, as was a 3-column layout (collapses badly).
```
‹ Skills   tdd                                  [Refresh]
From anthropics/skills · a1b2c3d   ⚠ Runs code (2 hooks)
Used by 3 agents · 2 profiles · 1 kit
─────────────┬──────────────────────────────────────────
▾ tdd        │ tdd / references / patterns.md
  SKILL.md   │ patterns.md · 4 KB   [Rendered|Source] ⤓
▸ scripts    │ # Patterns
▾ references │ rendered markdown…
```
**Behaviour:**
- **Overview at the root:**
  - The facts: name, description, origin (with the pin copyable), state, **Runs code** (hooks in full), and **Used by** (agents, profiles and kits, each a link).
  - SKILL.md rendered below it, like a GitHub README, with its frontmatter as a key/value table.
- **Markdown:** opens rendered with a **Rendered/Source toggle** (remembered per browser), using the sanitised `BlockMarkdown`.
  - Relative links open the file in the tree, and relative images render through the raw endpoint.
  - Raw HTML isn't rendered.
  - When rendering hides anything (comments, HTML, invisible or bidi characters): "Rendering hides N items · View source".
- **Other files:** code in a read-only `CodeSurface` (lazy highlighting); images on a plate (SVG via `<img>`); binaries and text over 256 KB get the download card; executables marked "Runs code".
- **Large skills:** top-level folders start collapsed; the tree caps at 2,000 files with "Showing 2,000 of N"; the keyboard works as in Files.
- **States:**
  - An unusable skill shows its problem on Overview, and SKILL.md opens in Source with diagnostics.
  - Gone: "This skill isn't in the Library anymore", with a link to Skills.
  - A GitHub skill not yet fetched offers "Fetch again".
  - A missing path gets NothingHere.
- **Entry points:** Skills list rows become links (⌘-click for a new tab). Also linking: the Source peek, Configure's Skills rows, bundled skills in the profile and kit editors, spawn listings, and a palette "Skills" group. One shared `SkillLink` builds the URL.
- **Read-only everywhere for now:** GitHub skills are a pinned cache, and host skills are edited on the host. Profile and kit bundled skills may become editable later, as a capability flag.

**Engineering:**
- **Extract a shared `FileBrowser`** from features/files/ (agent-bound today). It takes a root: `{ key, list(path), open(path), rawUrl(path, download), href(path), pinned, save? }`. Without `save` it's a viewer: no footer, DiskNote or blocker, and `CodeSurface readOnly`. `pinned` means no Refresh.
- **Reuse:** FileTree, the drill layout (use-drill, use-drill-focus), PathStrip, FileStrip, OpenFile, ImageFile, DownloadCard, the page states and use-tree-keys.
- **New:** a `MarkdownFile` with the toggle. **The workspace Files page gets it too** (Preview).
- **Server:**
  - Skill file endpoints returning the workspace `OpenFile` and `folderListing` shapes, plus a raw endpoint (today `GET …/file` returns text only).
  - Used-by for agents and kits (today only `usedByProfiles`).

**DESIGN.md:**
- **Untrusted text:** a skill's markdown renders sanitised by default, with Source one toggle away. Anything dropped is counted, never hidden silently. Hooks are always shown in full.
- "Files" becomes "File browser": workspaces (editable) and skills (read-only, with no footer or disk note).
- A new Skill page entry.
- Skill rows link to the page.
- The skill page keeps the Skills sidebar row active.
