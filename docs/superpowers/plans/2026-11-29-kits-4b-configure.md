# Kits PR 4b: One Configure Page (Edit agent merged in): Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One page configures an agent. Identity (display name, handle, description, manager, colour) and "Can manage the org" move onto Configure, under one draft, one footer and one save request. The Edit agent sheet and every path that opens it are deleted.

**Architecture:**
- A new server endpoint, `PUT /api/agents/:ref/configure`, validates identity and file changes together under the config lock, writes the files and then the identity row, and reports which part saved.
- The identity fields become shared parts in `features/agents/identity/`. Configure's new Identity section uses them, and PR 5's Create reuses them.
- The Configure draft (`useAgentConfigDraft`, from PR 1 Task 18) grows an identity slice beside its files.

**Tech Stack:** TypeScript, Fastify, Drizzle/Postgres, Zod (`@open-factory/shared`), React 19 + TanStack Router/Query, Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-11-28-profiles-and-kits-design.md` §13.3a (the design, settled with the proxy and the designer), plus §13.0 and §13.3. Brief: T-5 "One page to configure an agent".

**Base:** stacked on PR 4 (`kits/4-kits`). This branch starts from a mid-build PR 4 head (`cfea7274`), so **first rebase onto PR 4's final head**. Then check each "from PR n Task N" interface named below; where one differs, use the real one and say so in the PR body.

## Global Constraints

- **No backward compatibility (ADR 0028):** delete `edit-agent-sheet.tsx`, the `{ kind: "edit-agent" }` sheet kind, its draft key type `edit-agent:${string}`, its body and skeleton entries, and its tests. Delete `PATCH /api/agents/:ref`, since identity now saves through the new endpoint; archive, unarchive and terminate keep their own routes. No redirect and no alias. There's no schema change, so the reset step is **none**.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`, no Co-Authored-By trailer, one commit per task.
- **Naming (designer, PR 1 Task 28):** entry points use the verb **Configure** (menu item, buttons, palette "Configure @dev", aria-label "Configure @dev"); the page uses the noun **Configuration** (h1, document title "Configuration · @dev", first tab). "Edit" is no longer used as a word for agents. "Your account" and "Edit kit" stay.
- **Exact copy (spec §13.3a):**
  - Outcome line:
    - colour only: `Saves without a restart.`
    - anything else, live agent: `Restarts @<h> when idle.`
    - when display name, description, manager or handle changes and there are running direct reports: `Restarts @<h> and <N> running reports when idle.`, singular `and 1 running report`
    - not running: `Applies at next start.`
  - Partial save: `Configuration saved; identity not saved. Try again.` (the reverse can't occur with files-then-identity ordering, so it has no copy)
  - Stale: `This configuration changed since you opened it. Reload to see the change.` (the same copy for files and for identity)
  - Handle: `Handle @<h> · Change`; while changed `Handle @<new> · was @<old>`; errors `Handle taken.` / `Use a–z, 0–9 and -.`; after save `@<old> is now @<new> · Undo`.
  - Description help: `How others see it. Its instructions are in Persona.`
  - Manage org help: `Gives @<h> the org tools: create and configure agents, kits and profiles.`
  - Read-only lines:
    - spawned: `Spawned by @<spawner> from profile <profile>. Its settings are fixed.`
    - archived (in the header status line): `Unarchive to change it`
    - terminated: `@<h> was terminated. Its configuration is gone.`, with a link to the session
  - Raw `agent.yaml` tab: `Identity is edited on the Configuration tab.`
  - Colour with an `avatar.svg`: `Colour isn't offered`
- **Restart set (server):**
  - colour alone restarts nothing;
  - every other identity change (display name, description, manager, **handle**, manage_org) and every effective config change restarts the agent when idle;
  - a change to display name, description, manager or handle also restarts its live direct reports.
  The current code restarts nothing on a handle change (`agent-service.ts` ~L806, "never feeds the process"). That's wrong: the generated context opens with `You are <@ref|handle>` (`claude-md.ts` L277).
- **manage_org** stays a DB flag (spec §5.5). It's human-only and absent, not disabled, for agent actors and on read-only pages.
- Run only the tests named in each task (`pnpm vitest run <path>`) until Task 9.

## Design review amendments (binding; designer, 2026-11-29)

These override the task text where they differ, and each item is tested in the task named.

- **DA1 Identity version (Task 1)** is already fixed: it's the identity hash, not `updated_at`. The test where a turn ends mid-edit and the save still succeeds is in Task 1.
- **DA2 Outcome line (Task 4).**
  - The reports clause is omitted when the count is 0. It counts the agent's own running reports, also after a manager change.
  - Before saving, the line names the **saved** handle ("Restarts @dev when idle."). After the save, the status region shows the new one.
  - A draft that changes a field and puts it back is clean: no outcome line, no dirty footer. Test it.
- **DA3 Partial save (Task 1/4).** Only the "Configuration saved; identity not saved. Try again." case exists (no reverse).
- **DA4 Jump nav (Task 5).**
  - Each entry shows a dirty dot and an error mark, with "Error" in its accessible name, as DESIGN's tab Select does.
  - No scroll-spy: the selected fill goes only to the section you jumped to or arrived at, instantly, with no animation.
  - It shows on the Configuration tab only, never on raw file tabs.
  - The stable `?section=` values are `identity`, `run-settings`, `kits`, `env`, `mcp`, `skills`, `projects`, `permissions`, `persona`, `spawning`.
- **DA5 Manager (Tasks 1, 2).** `ManagerField` never offers the agent itself or anyone in its subtree. Step 1 validation refuses a cycle with "Can't report to its own report." Tests for both.
- **DA6 Navigation (Tasks 7, 8).**
  - The agent's sidebar row is active on its Configuration page too, as on Chat and Session. This goes in DESIGN "Navigation".
  - The same Configure ghost sits in the same slot in both the Chat and the Session header: icon and label, icon-only when narrow, into ⋯ when crowded.
  - The Configuration header has a way back: the agent's avatar and name, plus ghost links "Chat" and "Session".
- **DA7 Smaller (Tasks 4, 6).**
  - Undoing a rename is a second write. Its restart request coalesces with the first while the agent isn't idle yet, and the status region keeps "Restarts @dev when idle.". "Undo" is a button named "Undo rename to @builder".
  - Read-only pages (spawned and archived) show values as static text, not disabled inputs.
  - "Unarchive to change it" includes a real Unarchive button.
  - The changed handle line's "was @dev" is muted plain text.

## Review Focus

1. **A second tab saved the identity while this one was open.** Expected: the save is refused with the stale copy and nothing is written, not even the files. Test in Task 1.
2. **A handle taken between blur and Save.** Expected: refused in the pre-write checks, with nothing written; the Handle field shows `Handle taken.` and takes focus. Tests in Task 1 (server) and Task 4 (web).
3. **The DB write fails after the files were written.** Expected: the files are the new baseline, identity stays dirty, the outcome line shows `Configuration saved; identity not saved. Try again.`, and the restart request and event cover the files only. Test in Task 1 (an injected DB error) and Task 4 (web baseline).
4. **Opening an old Edit agent entry point** (a bookmarked palette action, a `timeline-row` link). Expected: no path opens a sheet; each one navigates to `/agents/$ref/config?section=identity`. Test in Task 7 (a grep test, plus a click test for each surface).
5. **A spawned agent whose spawner was terminated.** Expected: the read-only line still names the spawner's current handle (mention lookup by ref) and the profile, and the page renders. Test in Task 6.

---

### Task 1: Server: one save for identity and files

> Apply the Design review amendments DA1, DA3, DA5 (binding).

**Files:**
- Also modify: `apps/server/src/mcp/tools/org-tools.ts` (`update_agent` → `ConfigService.configure`), and its test `org-tools.db.test.ts`.
- Modify: `packages/shared/src/agents.ts`:
  - add `configureAgentBodySchema`, `ConfigureAgentBody`, `configureAgentResponseSchema`;
  - delete `patchAgentBodySchema`/`PatchAgentBody` once Task 7 removes their last user (export them until then).
- Modify: `apps/server/src/agents/agent-service.ts`:
  - split `update` into `checkIdentity(row, b, actor)` (pure validation plus the handle-free and cycle checks, no writes) and `writeIdentity(tx, row, b, actor)`;
  - the handle now restarts.
- Modify: `apps/server/src/agents/config-service.ts`:
  - add `configure(ref, body, actor)`;
  - reuse `save`'s internals as `checkFiles`/`writeFiles` (from PR 1 Task 7, `ConfigService.save`).
- Modify: `apps/server/src/routes/agents.ts`: add the route; delete `PATCH /api/agents/:ref` in Task 7.
- Test: `apps/server/src/agents/config-service.configure.db.test.ts` (new), `agent-service.org.db.test.ts`.

**Interfaces:**
- `configureAgentBodySchema = z.strictObject({ identity: z.strictObject({ displayName?, handle?, description?, reportsTo?, color?, manageOrg?, version: z.string() /* identityVersion: sha256 of the canonical identity fields */ }).optional(), files: putAgentConfigBodySchema.shape.changes.optional() })`, refined so at least one part is present.
- `ConfigService.configure(ref: string, body: ConfigureAgentBody, actor: Actor): Promise<ConfigureResult>`.
- The result:
  ```ts
  type ConfigureResult = {
    agent: AgentSummary;
    files?: AgentConfigFiles;
    saved: { identity: boolean; files: boolean };
    failed?: "identity" | "files";
    message?: string;
    restart: { self: boolean; reports: number };
  }
  ```
- The order:
  1. **Under the agent's config lock**, run every check:
     - `identity.version` equals `identityVersion(row)`, else a 409 `stale` with the stale copy. **Not `updated_at`**: that column's `$onUpdate` changes on every row update (`last_activity_at` at each turn end, status, `started_credential_id`), so it would refuse almost every save on a busy agent. `identityVersion(row)` is `sha256(canonicalJson({ displayName, handle, description, reportsTo, color, manageOrg }))`, computed on read and checked under the lock. There's no new column;
     - `checkIdentity`: the schemas, the handle being free, no manager cycle, manageOrg human-only;
     - the file base hashes and `validateConfigWrite` (from PR 1 Task 7).
     Any failure is a 4xx with field errors, and nothing is written.
  2. Write the files.
  3. Write identity in a transaction.
  4. If step 3 throws, return 200 with `saved: { files: true, identity: false }`, `failed: "identity"` and the copy. If step 2 throws, nothing has been written, so return a 500 as today. This order can't fail on the files after writing them, so `failed` is only ever `"identity"`. There's no `"files"` variant in the type and no reverse copy in `messages.ts`.
  5. A `config_changed` event and notice, plus one restart request for exactly what saved: colour-only → none; any other identity change or effective file change → self, when idle (PR 1's rule); display name, description, manager or handle → each live direct report too.
- [ ] **Step 1: Failing tests:**
  - stale `version` → 409 `stale`, and the files are unchanged on disk;
  - **a turn ends between load and save** (bump `last_activity_at`, `status` and `started_credential_id` on the row) → the save **succeeds**, because the identity version is unchanged;
  - **`update_agent` goes through the same path**: the PR 1 org tool `update_agent { display_name, description, reports_to }` calls `ConfigService.configure` (identity only, with the current version read inside), so it shares `checkIdentity`/`writeIdentity` and the restart set. Tool-level test: `update_agent` changing `reports_to` restarts the agent and requests restarts for its live reports;
  - `handle` taken by another principal → 400 `handle: "Handle taken."`, nothing written;
  - a valid identity + `agent.yaml` change → both saved, `restart.self === true`;
  - colour only → `restart.self === false`, no restart request;
  - a handle only → `restart.self === true`, plus `restart.reports === 1` for an agent with one live report;
  - manageOrg by an agent actor → refused;
  - with the identity write stubbed to throw after the files are written → 200, `saved.files && !saved.identity`, `message === "Configuration saved; identity not saved. Try again."`, the event and restart cover the file change only.
- [ ] **Step 2–4:** FAIL → implement → PASS (`pnpm vitest run apps/server/src/agents/config-service.configure.db.test.ts apps/server/src/agents/agent-service.org.db.test.ts`).
- [ ] **Step 5:** Commit `feat(server): one configure save for identity and config files`.

### Task 2: Shared identity field parts

> Apply the Design review amendments DA5 (binding).

**Files:**
- Create: `apps/web/src/features/agents/identity/` with `display-name-field.tsx`, `handle-field.tsx`, `description-field.tsx`, `manager-field.tsx`, `colour-field.tsx` (moved from `features/agents/colour-field.tsx`), `manage-org-field.tsx` and `index.ts`.
- Modify: `apps/web/src/features/agents/new-agent-sheet.tsx`: use the parts. Behaviour is unchanged in this PR; PR 5 rebuilds Create.
- Test: `apps/web/src/features/agents/identity/identity-fields.test.tsx`.

**Interfaces (PR 5's Create reuses these exactly):** every part is controlled, and none owns any state beyond an open/closed toggle.
```ts
type FieldProps<T> = { value: T; onChange: (v: T) => void; onBlur?: () => void; error?: string; readOnly?: boolean };
DisplayNameField(p: FieldProps<string> & { derivedFrom?: string /* Create: shows the handle-derived default */ })
HandleField(p: FieldProps<string> & { mode: "create" | "edit"; original?: string /* edit: "was @x" */; autoFocus?: boolean })
  // edit: "Handle @dev · Change" → inline input; changed: "Handle @builder · was @dev"; create: a plain first input
DescriptionField(p: FieldProps<string> & { help?: string })          // a single line; Enter submits the form
ManagerField(p: FieldProps<ManagerRef | null> & { canManage: (ref: string) => boolean })
ColourField(p: FieldProps<number | null> & { agentRef: string; avatarVersion: string | null; spawned?: boolean })
  // avatar → "Colour isn't offered"; spawned → Auto, read-only
ManageOrgField(p: FieldProps<boolean> & { handle: string })           // the help line; callers omit it for agent actors
useCanManage(agentRef?: string): (ref: string) => boolean            // the cycle exclusion from edit-agent-sheet L169–187
```
- [ ] **Step 1: Failing tests:**
  - `HandleField` edit mode: shows `Handle @dev · Change`; Change opens the input; typing `builder` shows `Handle @builder · was @dev`; Esc restores;
  - `ColourField` with an avatar shows `Colour isn't offered`;
  - `ManageOrgField` shows the help line with the handle;
  - `useCanManage` excludes the agent and its descendants.
- [ ] **Step 2–4:** FAIL → move and implement → PASS (plus the existing `new-agent-sheet.test.tsx` still passes).
- [ ] **Step 5:** Commit `refactor(web): shared identity field parts`.

### Task 3: Configure Identity section and manage_org in Permissions

**Files:**
- Modify: `apps/web/src/features/config/use-config-draft.ts` (from PR 1 Task 18):
  - add an `identity` slice: `{ base: IdentityValues & { version: string }; values: IdentityValues }`;
  - `dirty` covers both slices;
  - `save()` calls `PUT /api/agents/:ref/configure`.
- Create: `apps/web/src/features/config/identity-section.tsx`.
- Modify: `apps/web/src/features/config/config-form.tsx`:
  - `AgentConfigForm` order: `IdentitySection`, `RunSettingsSection`, `KitsSection` (from PR 4 Task 15), `EnvironmentSection`, `McpSection`, `SkillsSection`, `ProjectsSection`, `PermissionsSection`, `PersonaSection`, `SpawningSection`;
  - each section gets an `id` (`identity`, `run-settings`, `kits`, `environment`, `mcp`, `skills`, `projects`, `permissions`, `persona`, `spawning`).
- Modify: `apps/web/src/features/config/permissions-section.tsx`: `ManageOrgField` comes first (humans only).
- Modify: `apps/web/src/features/config/api.ts`: `configureAgent(ref, body)`.
- Modify: `apps/web/src/features/config/raw-file-tab.tsx`: the muted note on `agent.yaml`.
- Test: `identity-section.test.tsx`, `use-config-draft.test.tsx`, `permissions-section.test.tsx`.

**Interfaces:**
- `IdentityValues = { displayName: string; handle: string; description: string; reportsTo: ManagerRef; color: number | null; manageOrg: boolean }`.
- `useAgentConfigDraft(ref).identity: { values; set<K>(k, v); changed: (keyof IdentityValues)[] }`.
- `save()` returns `ConfigureResult` (Task 1). On `failed: "identity"`, it sets `files.base := saved`, so only identity stays dirty.
- [ ] **Step 1: Failing tests:**
  - Identity renders first with the five parts and the description help;
  - editing the display name marks the draft dirty, and Discard restores it;
  - Save sends one request carrying `identity.version` and the changed files only;
  - a 400 `handle` error puts `Handle taken.` on the field and focuses it;
  - on a partial result, files are clean, identity is dirty, and the outcome line shows `Configuration saved; identity not saved. Try again.`;
  - Permissions shows `ManageOrgField` first;
  - the `agent.yaml` raw tab shows `Identity is edited on the Configuration tab.`
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): identity and manage org on Configure, one draft and one save`.

### Task 4: Outcome line and status region

> Apply the Design review amendments DA2, DA7 (binding).

**Files:**
- Modify: `apps/web/src/features/config/messages.ts` (copy from Global Constraints), `page-footer.tsx`, `config-states.tsx` (`ConfigStatusLine` becomes one polite live region holding the rename line, then the restart state), `config-page.tsx`.
- Create: `apps/web/src/features/config/outcome.ts`.
- Test: `outcome.test.ts`, `config-states.test.tsx`.

**Interfaces:**
- `outcomeLine(i: { handle: string; running: boolean; changedIdentity: (keyof IdentityValues)[]; filesChanged: boolean; runningReports: number }): string`. The rules come from Global Constraints. Not running wins; colour-only never restarts; `runningReports > 0` counts only when display name, description, reportsTo or handle changed.
- After a save with a handle change, the status region shows `@old is now @new · Undo` until the next edit or until the user leaves. **Undo** sends `configure` with `identity: { handle: old, version }` as its own write, and its failure shows on that line.
- [ ] **Step 1: Failing tests:**
  - `outcomeLine` for colour-only, a display name with 2 running reports, 1 report (singular), a handle-only change, a file-only change and not running;
  - the status region shows the rename line first and then `Restarting when idle.`;
  - Undo posts the old handle;
  - Undo's `Handle taken.` shows on the line;
  - there's no toast on rename.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): Configure outcome line and rename status with Undo`.

### Task 5: In-page jump navigation and `?section=`

> Apply the Design review amendments DA4 (binding).

**Files:**
- Modify: `apps/web/src/routes/_app/agents.$ref_.config.tsx` (the search param `section`, validated against the ten ids, else ignored), `config-page.tsx`.
- Create: `apps/web/src/features/config/section-nav.tsx`, reusing the Settings sub-nav pattern (`routes/_app/settings.tsx`: a 180px list from md, and a Select above the content below 40rem).
- Test: `section-nav.test.tsx`.
- [ ] **Step 1: Failing tests:**
  - the nav lists the ten sections in order, and clicking one scrolls to it and focuses its heading;
  - `?section=identity` on load lands there with the DESIGN "Rows" arrival: focus, plus a `data-arrival` attribute for 2s;
  - an unknown section is ignored;
  - below 40rem it renders as a Select with the same labels.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): Configure section navigation and deep links`.

### Task 6: Read-only states

> Apply the Design review amendments DA7 (binding).

**Files:**
- Modify: `config-page.tsx` and `config-states.tsx`:
  - **spawned:** `SpawnedNote` with the new line, the whole form read-only (`readOnly` on every part, raw tabs read-only);
  - **archived:** `Unarchive to change it` in the header status line, read-only;
  - **terminated:** the terminated line plus a session link, with no form and no tabs;
  - the footer is hidden in all three.
- Test: `config-page.test.tsx`.
- [ ] **Step 1: Failing tests:**
  - spawned: the line names `@cto` and `designer`, no footer, inputs read-only;
  - spawned whose spawner was terminated: still renders, with the spawner's current handle via the ref (Review Focus 5);
  - archived: the header line reads `Unarchive to change it`, no footer;
  - terminated: `@dev was terminated. Its configuration is gone.` with a link to `/agents/$ref/session`, no form.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): Configure read-only states`.

### Task 7: Entry points; delete Edit agent

> Apply the Design review amendments DA6 (binding).

**Files:**
- Modify:
  - `features/agents/agent-menu.tsx`: one item, "Configure", shown for spawned agents too and hidden for terminated ones;
  - `features/session/agent-details.tsx`: "Edit agent" → a "Configure" button; the name and manager rows link to `?section=identity`;
  - the session header (where `back-to-agent`/header actions live): a Configure button;
  - `features/palette/command-palette.tsx`: the action "Configure @dev" on agent views;
  - `features/settings/shared.tsx` L102: the handle links go to Configure `?section=identity`;
  - `features/session/timeline-row.tsx` L246: links to Configure at `identity`.
- Delete:
  - `features/agents/edit-agent-sheet.tsx` and its tests;
  - `"edit-agent"` from `sheets/sheet-store.ts`, `sheet-bodies.ts`, `body-skeleton.tsx` and the `drafts.ts` key type (switch `drafts.test.ts` to another key);
  - the `mode: "edit"` branch of `agent-form-state.ts`, if nothing else uses it;
  - `updateAgent` in `features/agents/api.ts` (keep `undoRename` in `features/profile/api.ts`: Your account uses it);
  - `PATCH /api/agents/:ref` and `patchAgentBodySchema`.
- Test: each surface's test file, plus `apps/web/src/test/no-edit-agent.test.ts`, which runs `git grep -n "edit-agent\|EditAgent\|Edit agent" -- apps/web/src apps/server/src packages` and expects no match outside this test.
- [ ] **Step 1: Failing tests:**
  - the agent menu has `Configure` and no `Edit`, and Configure is present for a spawned agent;
  - agent details: Configure navigates, and the manager row links to `?section=identity`;
  - the palette offers `Configure @dev`;
  - the settings handle link and the timeline link navigate, with no sheet opened;
  - the grep test passes;
  - `PATCH /api/agents/:ref` returns 404.
- [ ] **Step 2–4:** FAIL → implement and delete → PASS.
- [ ] **Step 5:** Commit `feat(web)!: Configure is the only way to change an agent; Edit agent removed`.

### Task 8: DESIGN.md and spec cross-references

> Apply the Design review amendments DA6 (binding).

**Files:**
- Modify `DESIGN.md`:
  - L341: replace "Exception: a Configuration (agent, profile) is a page. … Create and identity edits stay sheets." with "Exception: a Configuration (agent, profile, kit) is a page. … Create stays a sheet; an agent's identity is edited on Configure.";
  - L208: "(Edit agent → Colour)" → "(Configure → Identity → Colour)";
  - every other "Edit agent".
- Modify `README.md` and `AGENTS.md` wherever they mention Edit agent.
- Modify the spec only if Task 1–7 differed from §13.3a, noting the change in §13.3a.
- [ ] **Step 1:** Make the edits. `git grep -n -i "edit agent" -- DESIGN.md README.md AGENTS.md docs/superpowers/specs` → only §13.3a's historical sentence.
- [ ] **Step 2:** Commit `docs: one Configure page in DESIGN.md`.

### Task 9: Whole-branch review

- [ ] Dispatch a fresh reviewer (superpowers:requesting-code-review) over `git diff <pr4-head>...HEAD` with spec §13.3a, the Global Constraints and the Review Focus list. Ask specifically about:
  - any path still writing identity outside `configure`;
  - a restart sent for colour-only;
  - a write before every check passes;
  - an "Edit" word left for agents.
- [ ] Fix the findings, one commit each.

### Task 10: Verification

- [ ] `pnpm typecheck` → clean. `pnpm lint` → clean.
- [ ] Ask the CTO before running the full suite (the host is shared), then `pnpm test` **once** → all pass, with the totals recorded.
- [ ] `pnpm build` → succeeds.
- [ ] A manual pass with the `run` skill: change colour (no restart line), rename (status line + Undo), change the manager with a running report (plural line), the spawned and archived pages, and `?section=identity` from agent details. Take screenshots at 375px and at desktop width for the designer.

### Task 11: PR body

- [ ] Write `/tmp/pr-kits-4b.md` (never committed):
  - title `feat!: one Configure page, Edit agent merged in (kits PR 4b)`;
  - "Stacked on PR 4";
  - the §13.3a done-whens as checked boxes, each with its test;
  - **Reset step: none** (no schema change);
  - breaking: the Edit agent sheet and `PATCH /api/agents/:ref` are gone, with no alias (ADR 0028); a handle rename now restarts the agent and its running reports;
  - the screenshots;
  - verification totals;
  - ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] Report the path and the head SHA. Don't open the PR.
