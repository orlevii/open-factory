# Kits PR 5: Fast Create, Save as Profile, Your Account — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Create a persistent agent from just a handle and a manager, save any agent as a profile, and rename the human "Edit profile" sheet to "Your account". This is the last PR of the stack: it also flips the docs to shipped.

**Architecture:** The server already copies a profile at create (PR 2 Task 5) and saves an agent as a profile (PR 2 Task 4, `ProfileIndex.fromAgent`). This PR makes `profile` optional on create (REST and `create_agent`), rebuilds the New agent sheet around a handle-first, defaults-first form, adds a Save as profile sheet on Configure, and renames the account sheet. No new server concepts.

**Tech Stack:** TypeScript, Fastify, Zod (`@open-factory/shared`), React 19 + TanStack Router/Query, shadcn/Radix, Vitest + Testing Library, Biome.

**Spec:** `docs/superpowers/specs/2026-11-28-profiles-and-kits-design.md`, §17 row 5. Sections: §8.1, §8.2, §13.0, §13.1, §13.4, §13.5 (New profile unstacked), §13.8, §11 (`create_agent`), §16, §18a. The earlier plans are `docs/superpowers/plans/2026-11-29-kits-{1-agent-config,2-profiles,3-secrets,4-kits}.md`.

**Before Task 1:** rebase this branch onto **PR 4b's (`kits/configure`) final head** (PR 5 now stacks on PR 4b, "one Configure page", which deletes the Edit agent sheet and exports shared identity field parts), then check every "from PR n Task N" interface named below against the code. If one differs, follow the code and note it in the PR body.

## Global Constraints

- **No backward compatibility (ADR 0028):** `profile` becomes optional; the old display-name-first New agent form, the stacked New profile child from New agent, the `edit-profile` sheet kind and every "Edit profile" string are deleted, not aliased. Generated migration only (none is expected in this PR).
- **Reset step (PR body):** none beyond PR 4's.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`, no Co-Authored-By trailer, one commit per task.
- **Create resolution (§8.1, PR 1 Task 9):** required `handle` and `reportsTo`; display name defaults to the handle; runtime = body → profile → factory default, then fixed; credential = body → factory default → the only credential (written into `agent.yaml`) → refuse. Without a profile: no `config/AGENTS.md`, an empty `workspace/AGENTS.md`, and `agent.yaml` holds `runtime` plus only the fields given.
- **Exact copy:**
  - Sheet title `New agent`. Submit: `Create agent` while the handle is empty, `Create @<handle>` once typed.
  - Profile field: label `From profile`, placeholder `None`; help with no profile picked: `None: a blank agent. Add its role in Configure.`
  - More summary (muted, one line, after the More toggle): `<Runtime> · <credential phrase> · <kits phrase> · <spawning phrase>`, e.g. `Docker · Factory default credential · default kit · spawning off`; a profile pick appends ` · + github, design` to the kits phrase. Credential phrase: `Factory default credential`, or `Credential <name>` when picked. Kits phrase: `default kit`, or `default kit + <names>`. Spawning phrase: `spawning off`, or `may spawn <n> profiles`.
  - Credential errors: field note `Pick a credential.`; long form beneath: `Set a default credential in Settings → Factory, or pick one.`
  - Handle taken (blur): `Handle taken.`
  - Save as profile: header button `Save as profile`; sheet title `Save as profile`; help under the folder line `Can't be changed later.`; What's saved note `Saved: persona, settings, MCP, skills, env, secrets, kits. Not saved: credential, projects, spawning, notes.`; consent line `Carries secrets: <ENV, …>` and, when it has kits, `Carries kits: <names>`; submit `Save profile`; success toast `Saved profile <display name>` with action `View profile`.
  - Description errors (one line, §13.5): `Add a one-line description.` / `200 characters at most.` / `One line only.`
  - Account: menu item, sheet title, aria label and legend `Your account`.
- **DESIGN rules this PR applies:** A1 (Forms: identifier-only form), A4 (New profile no longer stacked from New agent), A7 (User menu), "Forms" (More opens itself with a reason; prerequisite inline create), "Overlays" (right sheet; bottom drawer below md; stacked buttons full-width below md), "Long operations" (arrival tint, no toast when the row is the result), "Toasts" (toast with an action when the surface closed), "Buttons name actions".
- **Composition (composition-patterns):** no boolean-prop variants. The create form is one compound form with explicit pieces (`CreateAgentForm.Handle`, `.Manager`, `.Profile`, `.More`), and the summary is derived state, never stored (react-best-practices `rerender-derived-state`).

## Review Focus

1. **A profile picked, then cleared or swapped.** Expected: fields the profile filled (description, kits, runtime) revert or change with it; fields the user typed stay. Test in Task 4.
2. **No profiles exist at all.** Expected: the From profile field isn't rendered (no empty Combobox), and the summary still reads. Test in Task 5.
3. **No usable credential** (zero credentials, or several without a default). Expected: More opens itself, focus lands on Credential with `Pick a credential.`, and nothing is created. Test in Task 5.
4. **Enter pressed inside the profile or manager Combobox.** Expected: it picks the option and does not submit the form. Test in Task 5.
5. **Save as profile from an agent whose description is empty or multi-line.** Expected: the description field is prefilled as-is and refused on blur and submit with the right copy; nothing is written. Test in Task 7.

---

## Design review amendments (binding; designer, 2026-11-29)

These override the task text below where they differ. Each UI task points here, and each item is tested in the task named.

**New agent (Tasks 4–5)**
- **DR1 Success feedback (Task 5).** When the new sidebar row is mounted and visible, keep the arrival tint and move focus to it, with no toast. Otherwise (below md where the sidebar is a closed drawer, a child of a collapsed manager, the collapsed icon rail), show the toast "Created @dev" with the action "Open" (DESIGN "Toasts"). Test both branches. Spec §13.1 is amended to "no toast when the row is visible".
- **DR2 `moreSummary` (Task 4).**
  - Credential phrase: "Factory default credential" when a default is set, "Credential <name>" when exactly one credential exists (§7.1 fallback), else "No default credential" (plain text, not red).
  - Singular and plural: "may spawn 1 profile".
  - Kits: at most three names (mono), then "+ N more".
  - Never hide a grant: add "N projects" when nonzero and "manages the org" when ticked.
  - The summary wraps on its own line under the toggle (narrow and 200% text), never truncates, and is the toggle's accessible description.
- **DR3 Credential failures (Task 5).**
  - Zero credentials: More opens, the "New credential" disclosure opens itself and takes focus, with the note "Add a credential to continue."
  - Several and no default: Credential takes focus with "Pick a credential."
  - Pressing Create while the credential expansion holds input focuses the expansion and says to add or cancel it first. Esc collapses only the expansion.
  - Tests for all three.
- **DR4 `pickProfile` revert (Task 4, Review Focus 1).**
  - `filledBy` is dropped for a field as soon as the user edits it, and is tracked per item for `kits`.
  - Clearing or swapping the profile removes only what the profile filled.
  - Tests:
    - edit the prefilled description, then swap profile → the description stays;
    - add a kit, then clear → the user's kit stays and the profile's go.
  - A profile's `runtime: local` is ignored when the factory disallows local.
- **DR5 Handle and Create (Task 5).**
  - Errors, validated on blur and submit only: "Add a handle." / "Use a–z, 0–9 and -." / "Handle taken.". Taken is checked on blur, and a 409 on submit sets the same field error and focus, with no toast.
  - Create is never disabled. Pressing it with an empty handle focuses Handle with its error.
  - "Create @…" wraps and never truncates; test with a 40-character handle.
- **DR6 Profile entry point (Task 5).** The Profiles page row ⋯ gets "Create agent from this profile", which opens `{ kind: "new-agent", profile }` and applies `pickProfile` on open, with a test. This is the only use of the store's `profile?`.
- **DR7 Draft and reopen (Task 5).** A closed sheet keeps its draft, and on reopen the line "Draft kept · Discard" shows. An explicit `manager` from a sidebar `+` replaces the draft's manager and keeps the rest. Test both.
- **DR8 Description in More (Task 5).** It uses the **agent description's existing schema and copy** (optional identity, the same validator as **Configure → Identity** from PR 4b; reuse PR 4b's `DescriptionField`), not the profile rules. It's a single-line field, so Enter submits. The one-line rule belongs to Save as profile, which re-validates as a profile description (proxy review). If May spawn reuses the PR 3 picker, the consent note comes with it.
- **DR9 Label (Task 5).** The toggle reads **"More options"** (DESIGN "Forms", the existing `MoreOptions`). The spec §13.1 sketch is amended to match.

**Save as profile (Task 7)**
- **DR10 Names are permanent** (Or's call 4, confirmed by the CTO). The folder-name line keeps "Change" plus the help "Can't be changed later." There's no Rename anywhere.
- **DR11 Description field.**
  - A single-row auto-grow textarea, where Enter submits. Pasted or prefilled line breaks stay visible, so "One line only." can fire.
  - The counter shows from 160 characters. Over the limit: "200 characters at most." PR 2's plan already uses this copy (amended there), so nothing changes it here.
- **DR12 Dirty Configure.** Save as profile saves the last saved files. When the page draft is dirty, the sheet shows "Saves the last saved version, not your unsaved changes." Test it.
- **DR13 Consent line.**
  - Only effective winners are listed: overridden values and missing references are skipped.
  - A kit-sourced secret shows as `GH_TOKEN` then muted "via kit github", because kits stay live references, not copies.
  - Env names are mono. The line wraps and is never clamped.
  - Tests: a secret overridden by a literal is absent; 20 secrets wrap.
- **DR14 Display name.**
  - Empty: "Add a name."
  - A name with no Latin letters (e.g. `ארכיטקט`) derives an empty folder name. The folder line is then empty and required, Change opens at once, and the error reads "Add a folder name." Test it.
  - 409 → "Name already in use."
- **DR15 Prefill.** Display name is prefilled with the agent's display name, selected, and the folder line derives from it.
- **DR16 Availability.**
  - The button is hidden for terminated spawned agents (reaped, §8.5) and shown for archived ones.
  - 404 and 409 errors go to the outcome line.
- **DR17 Placement.** An **outline** button in the merged Configure header from PR 4b (beside its status region; the page has Identity first) (a header-level standalone action, DESIGN "Buttons"). Below md, or when the header is crowded, it becomes a labelled item in the header's ⋯, opening the drawer. Spec §13.4 changes "ghost" to "outline".
- **DR18 Failure.** A non-409 failure shows "Couldn't save" on the reserved outcome line above the buttons, not a toast.

**Your account (Task 8)**
- **DR19 Sweep.** Search case-insensitively for `edit.?profile|editProfile|edit your profile`, covering aria-labels, the command palette Actions, the shortcuts sheet, e2e tests and README/PRODUCT.md, and update the help copy. Test: Cmd+K "account" finds the action, and "profile" doesn't offer the human sheet.
- **DR20 No alias.** Sheets aren't URL-addressed, so there's no redirect. The PR body says so (ADR 0028).

**Docs and verification (Tasks 9, 12)**
- **DR21 DESIGN.md (Task 9).**
  - Add to "Forms": "A create form's More options toggle is followed by one muted line summarising the defaults it hides, and the primary names the thing it creates ('Create @dev') once the identifier is typed."
  - Remove every remaining "template" from "Forms" and "Navigation", and reword "only the template can't change" so it's true.
- **DR22 Manual visual pass (Task 12).** Use the `run` skill. Take screenshots in light and dark, at 375px wide and at 200% text, of:
  - New agent: empty, More open, the credential error, a 40-character handle, a profile picked;
  - Save as profile: a long consent line, a 200-character description, an agent with no secrets;
  - Your account.
  Attach them to the PR body for the designer to review.

## Phase A — Server

### Task 1: Create without a profile

**Files:**
- Modify: `packages/shared/src/agents.ts` (`createAgentBodySchema`: `profile` optional; `kits?: nameSchema[]` from PR 4 Task 1), `apps/server/src/agents/agent-service.ts` (`create`)
- Test: `apps/server/src/agents/agent-service.test.ts`, `agent-service.org.db.test.ts`

**Interfaces:**
- Consumes: from PR 1 Task 9, create's runtime and credential resolution and the config write; from PR 2 Task 5, the profile copy; from PR 4 Task 1, `kits` in `agent.yaml`.
- Produces: `createAgentBodySchema = { handle; reportsTo; profile?: nameSchema; runtime?: "docker"|"local"; displayName?; description?; credential?; kits?; maySpawn?; projects?; manageOrg? }`. With no `profile`, `create` writes `config/agent.yaml` = `{ runtime, ...given fields }` and creates an empty `workspace/AGENTS.md`; there is no `config/AGENTS.md`, `settings.json` or `mcp.json`. `displayName` defaults to the handle.

- [ ] **Step 1: Failing tests:**
  - `create({ handle: "dev", reportsTo: <human> })` with a factory default credential → 201; `agent.yaml` is exactly `{ runtime: "docker" }`; `workspace/AGENTS.md` exists and is empty; no `config/AGENTS.md`; the row's display name is `dev`.
  - Same body with `kits: ["github"], maySpawn: ["designer"]` → both written; an unknown kit → 400 field error on `kits`.
  - Same body with one credential and no default → `credential: <it>` written (PR 1's fallback holds without a profile).
  - With a profile, the PR 2 behaviour is unchanged (one regression test).
- [ ] **Step 2–4:** FAIL → implement → PASS (`pnpm vitest run apps/server/src/agents/agent-service.test.ts apps/server/src/agents/agent-service.org.db.test.ts`).
- [ ] **Step 5:** Commit `feat(server)!: create an agent without a profile`.

### Task 2: `create_agent` with an optional profile

**Files:**
- Modify: `packages/shared/src/org-tools.ts` (`createAgentToolSchema`: `profile` optional, `kits?`), `apps/server/src/mcp/tools/org-tools.ts` (tool description), `apps/server/src/workspace/claude-md.ts` ("Managing the org" line for creating agents)
- Test: `org-tools.db.test.ts`, `packages/shared/src/org-tools.test.ts`

**Interfaces:**
- Produces: the tool description, verbatim: `Create a persistent agent. Only handle and reports_to are required; everything else comes from the factory defaults. Pass profile to copy one in. Creating an agent that runs locally is for humans only.`

- [ ] **Step 1: Failing tests:** a manage_org agent's `create_agent { handle, reports_to }` creates the agent; with the factory default runtime set to `local`, the same call is refused with `The factory default runtime is local, which only humans can create. Pass runtime: docker.` and nothing is written (no silent fallback to docker); every result passes the value scan.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server)!: create_agent needs only a handle and a manager`.

### Task 3: Assembled done-whens

**Files:**
- Test: `apps/server/src/agents/assembled.test.ts` (extend; fake Claude)

- [ ] **Step 1: Write the tests:**
  - **`fast create answers`**: a fresh factory with one credential and no profiles; `POST /api/agents { handle: "dev", reportsTo: <human> }`; send `dev` a message; the fake Claude starts with the credential's token and `--model` from the factory default, and the reply reaches the human.
  - **`save as profile and re-create`**: agent `lead` with a persona, `settings.json`, `kits: [github]`, `secrets: { GH_TOKEN: bot }`, a credential, projects, `may_spawn` and a workspace file; `POST /api/profiles { name: "lead-copy", fromAgent: "lead", description: "Leads a team." }`; then `POST /api/agents { handle: "lead2", reportsTo, profile: "lead-copy" }`; `lead2`'s `config/` equals `lead`'s minus `credential`, `projects`, `may_spawn`; its workspace has no copy of `lead`'s file; it starts.
- [ ] **Step 2:** Run → PASS. A failure is a gap in Tasks 1–2 or PR 2 Task 4: fix it there.
- [ ] **Step 3:** Commit `test(server): fast create and save-as-profile through the assembled system`.

## Phase B — Web

Rules for every UI task: list each state the designer will check (empty, filled, error, narrow, 200% text) in the test file names below, and use the existing sheet host (`features/sheets/sheet-host.tsx`), which already renders a bottom drawer below md with stacked full-width buttons.

### Task 4: Create form state: handle first, derived display name, summary

> **Reuse PR 4b's identity parts** (`apps/web/src/features/agents/identity/`): `HandleField` (`mode: "create"`, `autoFocus`), `DisplayNameField` (`derivedFrom` = the handle), `DescriptionField`, `ManagerField`, `ManageOrgField` and `useCanManage`. Don't build create-only copies. PR 4b deleted the Edit agent sheet, so `agent-form-state.ts` serves Create only: drop anything left there that only the edit sheet used.

> Apply the Design review amendments DR2, DR4 (binding).

**Files:**
- Modify: `apps/web/src/features/agents/agent-form-state.ts`
- Test: `apps/web/src/features/agents/agent-form-state.test.ts`

**Interfaces:**
- Produces:
  - `type CreateDraft = { handle; displayName?: string /* undefined = derived */; managerRef; profile?: string; runtime?; credential?; kits: string[]; maySpawn: string[]; projects: string[]; description?: string; manageOrg: boolean; filledBy: Partial<Record<"description"|"kits"|"runtime", string /* profile name */>> }`.
  - `pickProfile(d, p: ProfileSummary | undefined): CreateDraft`: fills `description`, `kits`, `runtime` from `p` only where the field is empty or was filled by the previous profile (`filledBy`); clearing the profile reverts exactly those fields.
  - `moreSummary(d, ctx: { defaultCredential?: string; profiles: ProfileSummary[] }): string`: the summary copy from Global Constraints.
  - `submitLabel(d): string`: `Create agent` / `Create @<handle>`.
  - `toCreateBody(d): CreateAgentBody`: omits every field left at its default (no `displayName` when derived, no `credential` when the default applies).
- [ ] **Step 1: Failing tests:** Review Focus 1 (pick `designer`, type a description, swap to `dev`: the typed description stays, kits change; clear: kits revert to `[]`); `moreSummary` for the defaults, a picked credential, a profile with kits, and `maySpawn` of 2; `submitLabel("")` and `"dev"`; `toCreateBody` of a handle + manager draft is exactly `{ handle, reportsTo }`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): create form state for handle-first fast create`.

### Task 5: The New agent sheet

> Apply the Design review amendments DR1, DR3, DR5–DR9 (binding).

**Files:**
- Modify: `apps/web/src/features/agents/new-agent-sheet.tsx` (rebuild), `features/agents/profile-field.tsx` (from PR 2 Task 13: optional, hidden when no profiles), `features/sheets/sheet-store.ts` (`{ kind: "new-agent"; profile?: string; manager?: string }`; the `new-profile` child kind is Task 6's), `features/sheets/sheet-bodies.ts`, `components/app-sidebar.tsx` (the agent row `+` opens with `manager: <that agent>`)
- Create: `apps/web/src/features/agents/create-agent-form.tsx` (the compound form)
- Test: `apps/web/src/features/agents/new-agent-sheet.test.tsx`

**Interfaces:**
- Consumes: Task 4; PR 4 Task 15's kit Multi-pick (`KitPicker`); PR 2 Task 13's spawning Multi-pick; the existing `useInlineAdd` credential form (`features/sheets/inline-add.tsx`), `MoreOptions` with its `reason` (`features/sheets/more-options.tsx`), `manager-combobox.tsx`.
- Produces: `CreateAgentForm` with `.Handle`, `.Manager`, `.Profile`, `.More` parts; the sheet composes them.

The sheet, top to bottom (DESIGN A1, "Forms", "Overlays"):

| Field | Behaviour |
|---|---|
| Handle | First field and focused on open (phones focus the drawer content instead, as today). Validated on blur: `Handle taken.` |
| Manager | Defaults to `You (<name> · @<handle>)`, or to the agent whose sidebar `+` opened the sheet. |
| From profile | Combobox, placeholder `None`, each option's second line its description. Not rendered when no profiles exist. With none picked, help `None: a blank agent. Add its role in Configure.` |
| More (collapsed) | The toggle is followed by the muted summary (`moreSummary`). Inside: Display name (placeholder is the handle; derived until typed), Description, Runtime (Docker / Local, only when the factory allows local), Credential (`Factory default (<name>)` first; inline `New credential` disclosure), Kits (`1 default (always first)` + Add), May spawn (`Off` + `Allow profiles…`), Projects (Add), `Can manage the org` (as today, human-only; the web actor is always human). |

- Enter submits from any text field; inside an open Combobox it picks (Review Focus 4).
- A credential failure (client check, or the server's 400 on `credential`) sets More's `reason`, so More opens, Credential takes focus and shows `Pick a credential.` with the long form beneath (Review Focus 3).
- On success the sheet closes. If the new sidebar row is mounted and visible, it takes the live-arrival tint (`styles.css` "Live arrival") and focus moves to it, with no toast. Otherwise a toast "Created @dev" with Open (DR1).
- Below md: the existing bottom drawer, buttons stacked full-width.

- [ ] **Step 1: Failing tests:** focus lands on Handle; typing `dev` makes the submit `Create @dev` and the Display name placeholder `dev`; submitting handle + manager posts exactly `{ handle, reportsTo }`; with zero profiles the From profile field is absent (Review Focus 2); picking a profile updates the summary to include `+ <kits>`; with no usable credential, submit opens More and focuses Credential with `Pick a credential.` (Review Focus 3); Enter in the open profile Combobox picks without submitting (Review Focus 4); the sidebar `+` on agent `cto` opens with Manager `cto`; Local isn't offered when the factory disallows it.
- [ ] **Step 2–4:** FAIL → implement → PASS (`pnpm vitest run apps/web/src/features/agents`).
- [ ] **Step 5:** Commit `feat(web)!: fast create: handle and manager, the rest under More`.

### Task 6: New profile is a normal sheet

**Files:**
- Modify: `features/sheets/sheet-store.ts` (only the top-level `new-profile` kind remains), `features/agents/profile-field.tsx` (drop its "New profile" stacked trigger), `features/profiles/new-profile-form.tsx` (drop the `then: "return"` path)
- Test: `new-profile-sheet.test.tsx`, `sheet-store.test.ts`

- [ ] **Step 1: Failing tests:** the New agent sheet offers no "New profile" action; `openChildSheet({ kind: "new-profile" })` doesn't type-check (a `@ts-expect-error` line in the test); New profile from the Profiles page still opens and lands in the editor.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `refactor(web)!: New profile is no longer stacked on New agent`.

### Task 7: Save as profile

> **Entry points after PR 4b:** the agent menu has a single "Configure" item (Edit is gone), so Save as profile is reached from the Configuration page header only, plus the palette action "Save @dev as profile". Show it for spawned and archived agents too (DR16), even though PR 4b makes their page read-only, because saving only reads config. Terminated agents have no page.

> Apply the Design review amendments DR10–DR18 (binding).

**Files:**
- Create: `apps/web/src/features/profiles/save-as-profile-form.tsx`
- Modify: `features/sheets/sheet-store.ts` (`{ kind: "save-as-profile"; agentRef: string }`), `features/sheets/sheet-bodies.ts` (title `Save as profile`), `features/config/config-page.tsx` (header **outline** button `Save as profile`; below md, a labelled item in the header's ⋯, DR17), `features/profiles/api.ts` (`useSaveAsProfile` → `POST /api/profiles { name, displayName, description, fromAgent }`, from PR 2 Task 8)
- Test: `apps/web/src/features/profiles/save-as-profile-form.test.tsx`

**Interfaces:**
- Consumes: the agent's effective config view (PR 4 Task 10) for the consent line: the effective winning env names whose value is a secret, **excluding the `default` kit's** (every agent has them, as in `spawn_agent`'s listing), kit-sourced ones marked "via kit x", and the agent's `kits`; PR 2 Task 13's `ProfileName` piece (display name + derived folder line).

The sheet (right sheet; bottom drawer below md; DESIGN "Overlays", "Forms"):
1. Display name, typed; beneath it the derived folder name as a mono line with `Change`, and `Can't be changed later.`
2. Description: one-line input, prefilled with the agent's description as-is, validated on blur and submit with the §13.5 copy; counter from 160 characters.
3. The What's saved note, then the consent lines (`Carries secrets: …`, `Carries kits: …`), env and kit names only, never values; each line is omitted when empty.
4. Submit `Save profile`. On success the sheet closes and a toast `Saved profile <display name>` offers `View profile` (DESIGN "Toasts": the surface is gone). A 409 on the name maps to the folder-name field (`Name already in use.`).

The button shows for every agent a human can open Configure for, spawned agents included (their config is a copy like any other).

- [ ] **Step 1: Failing tests:** the button opens the sheet; typing `Lead copy` derives `lead-copy`; the consent line lists `GH_TOKEN` for an agent with that secret from a kit and lists its kits; an agent with no secrets shows no consent line; an empty prefilled description is refused with `Add a one-line description.` and a multi-line one with `One line only.` (Review Focus 5), with no request sent; success posts `fromAgent` and shows the toast with `View profile`, which navigates to `/profiles/lead-copy`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): save an agent as a profile`.

### Task 8: Your account

> Apply the Design review amendments DR19, DR20 (binding).

**Files:**
- Modify: `components/app-sidebar.tsx` (menu item `Your account`), `features/sheets/sheet-store.ts` (`edit-profile` → `your-account`), `features/sheets/sheet-bodies.ts` (title), `features/profile/edit-profile-sheet.tsx` → `features/account/your-account-sheet.tsx` (aria label, legend, doc comment)
- Test: `features/profile/edit-profile-sheet.test.tsx` → `features/account/your-account-sheet.test.tsx`, the sidebar menu test

- [ ] **Step 1: Failing tests:** the user menu item reads `Your account` and opens a sheet titled `Your account`; the sheet's aria label is `Your account`; the rename toast `@dev is now @builder` still appears; `git grep -n "Edit profile" -- apps` is empty (asserted in the sweep, Task 10).
- [ ] **Step 2–4:** FAIL → move and rename → PASS.
- [ ] **Step 5:** Commit `refactor(web)!: the account sheet is "Your account"`.

## Phase C — Docs

### Task 9: Repo docs, DESIGN.md and the product-doc checklist

> Apply the Design review amendments DR21 (binding).

**Files:**
- Modify: `DESIGN.md` (A1 Forms exception; the rest of A4: New profile not stacked; A7 User menu), `README.md` (creating an agent in two fields), `AGENTS.md`, `PRODUCT.md` (template wording, if any remains)
- Create: `/tmp/product-docs-checklist.md` (outside the repo; folded into the PR body in Task 13)

The product bundle `docs/product/` is gitignored in the main checkout, so this PR doesn't edit it. The checklist hands the CPO exactly what spec §16 asks, as edits to make:
- concepts `agent-profile`, `kit`, `agent-config` (persona vs notes, runtime fixed at creation, the restart rule incl. the cut-off-turn notice), `secret`: `state: shipped`;
- delete `concepts/agent-template.md`; update `agent.md`, `spawning.md` (profile and kit secrets granted, projects from the spawner), `credential.md` (the default credential, `started_credential_id` as run state);
- `architecture/workspace.md`, `data-model.md`, `permissions.md`; `behavior/administration.md`;
- ADR planned-change notes flipped to shipped: 0006, 0010, 0017, 0023, 0024, and 0037 amended per spec §18 item 1. Paste the amendment text and Or's rationale **verbatim** into the checklist, so the CPO doesn't paraphrase: "if the lead has permission to spawn this profile, it's legit. It's about separation of concerns, maybe the lead doesn't need this secret to operate." Also add: only secrets cross the spawn boundary, and projects come from the spawner;
- the initiative `profiles-and-kits.md`: `state: shipped`, with the PR numbers.

- [ ] **Step 1:** Make the in-repo edits; write the checklist.
- [ ] **Step 2:** Commit `docs: fast create, Save as profile and Your account`.

## Phase D — Close

### Task 10: Sweep

- [ ] **Step 1:** `git grep -nI -i "edit profile\|new template\|template" -- apps packages DESIGN.md README.md AGENTS.md ':!**/routeTree.gen.ts'` → only unrelated uses (template literals, HTML `<template>`). Fix any leftover.
- [ ] **Step 2:** Commit `chore: remove the last template and Edit profile wording` (skip if nothing changed).

### Task 11: Whole-branch review

- [ ] **Step 1:** Dispatch a fresh reviewer (superpowers:requesting-code-review) over `git diff <pr4-head>...HEAD` with spec §17 row 5, §13.1, §13.4, §13.8, the Global Constraints and the Review Focus. Ask specifically: any field still required besides handle and manager; any stored derived state in the create form; any value (not name) in the consent line; any toast where the row is the result.
- [ ] **Step 2:** Fix the findings, one commit each.

### Task 12: Verification

> Apply the Design review amendments DR22 (binding).

- [ ] **Step 1:** `pnpm typecheck` → clean.
- [ ] **Step 2:** `pnpm lint` → clean.
- [ ] **Step 3:** `pnpm test` → all pass (run once, the whole suite).
- [ ] **Step 4:** `pnpm build` → succeeds.
- [ ] **Step 5:** Manual check on a running dev factory: create `dev` with only handle and manager, message it, see the reply; save it as a profile; create `dev2` from that profile. Note the result in the PR body.

### Task 13: PR body

- [ ] **Step 1:** Write `/tmp/pr-kits-5.md` (never committed):
  - Title: `feat!: fast create, Save as profile, Your account (kits PR 5)`.
  - "Stacked on PR 4." The last PR of the profiles-and-kits stack.
  - Done-whens as checked boxes, each with its test: fast create answers a message (Task 3); save as profile and re-create (Task 3); "Your account" (Task 8).
  - Reset step: none beyond PR 4's.
  - Breaking changes: `profile` optional on create and `create_agent`; the New agent form is handle-first; `edit-profile` sheet kind gone.
  - The product-doc checklist (Task 9) under "For the CPO".
  - Verification totals and the manual check.
  - Ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] **Step 2:** Report the path and the head SHA. Don't open the PR.
