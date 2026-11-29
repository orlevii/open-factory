# Kits PR 2: Profiles — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Templates become **agent profiles**. `profiles/<name>/profile.yaml` has a required one-line description and an editable display name under a permanent folder name. Creating and spawning copy a profile. `spawn_agent` takes `profile` and lists each one's description and skills, bundled included. A profile named in any `may_spawn` can't be deleted. Every template path is deleted.

**Architecture:** A mostly mechanical rename of the template module (`TemplateIndex` → `ProfileIndex`, the `/api/templates` routes, the template org tools, the web Templates feature) on top of PR 1's file-based agent config. There are four semantic changes:
1. the `profile.yaml` schema;
2. the index stores each profile's bundled skill names (`last_valid` is gone);
3. delete is refused through PR 1's config read model;
4. `create_profile` gains `from_agent`, the server side of Save as profile.

**Tech Stack:** TypeScript, Fastify, Drizzle/Postgres, Zod (`@open-factory/shared`), React 19 + TanStack Router/Query, Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-11-28-profiles-and-kits-design.md`, §17 row 2. Sections: §5.1, §5.2, §5.5 (profiles table), §8.1 (create copies a profile), §8.2 (server side only), §9 (`profile` param and listing, no kits), §11 (profile tools), §12 (`/api/profiles`), §13.0, §13.5, §14 (profile row), §18a.

**Base:** this branch starts from `kits/1-agent-config` at `869dc5d4`, which holds PR 1's *plan*, not its code. **Before Task 1, rebase onto PR 1's final head** (`git rebase --onto <pr1-head> 869dc5d4`) and check every "from PR 1 Task N" interface named below against the real code. A mismatch in a name is the dev's to adapt. A missing interface goes back to the tech lead.

## Global Constraints

- **No backward compatibility (ADR 0028, Or):** delete `templates/` code, `/api/templates/*`, `list_templates`/`get_template`/`create_template`/`write_template_file`, the Templates page and route, the `new-template` sheet kind, and the `template_created` frame. No aliases or redirects. Use the generated migration only.
- **Reset step (PR body):** drop the database and delete `FACTORY_HOME/templates` and `FACTORY_HOME/agents`. Or re-creates profiles under `FACTORY_HOME/profiles` by hand.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`, **no Co-Authored-By trailer**, one commit per task.
- **Out of this PR:**
  - kits (`kits:` in `profile.yaml` is "Unknown field." until PR 4);
  - `secrets: { ENV: key }` (profiles keep PR 1's secret-name list until PR 3);
  - spawn granting secrets, and its consent note (PR 3: in PR 2 the child still gets the profile's secrets ∩ the spawner's, so a consent line would be false);
  - fast create without a profile, and the Save as profile dialog (PR 5).
- **Names are permanent (Or, §18a):** no rename endpoint, tool or UI. `display_name` is the editable label.
- **`profile.yaml`** (snake_case, strict, constant "Unknown field." messages):

  | Key | Rule |
  |---|---|
  | `display_name` | optional, 1–80 after trim; defaults to the folder name |
  | `description` | **required**: trimmed, 1–200 chars, no `\n` or `\r` |
  | `model`, `effort`, `runtime`, `image`, `warm_window_minutes`, `permission_mode` | as PR 1's agent yaml; `runtime` optional |
  | `skills`, `env`, `secrets` | as PR 1's agent yaml |
  | anything else | `name`, `local_skills`, `can_spawn`, `credential`, `projects`, `may_spawn`, `manage_org`, `kits` → "Unknown field." |
- **Exact copy:**
  - Description errors (≤40 chars): `Add a one-line description.` / `200 characters at most.` / `One line only.`
  - Folder name help: `Can't be changed later.`
  - Delete refusal: `Can't delete <name>: <@a>, <@b> may spawn it. Remove it from their Spawning first.` (the web lists agents with `(archived)` marks; the API returns them in `details.agents`)
  - Spawn refusals:
    - `You can't spawn profile <name>.`
    - `Profile <name> is missing or invalid; ask your manager to fix it.`
    - `(superseded by Task 6b)`
  - Start-failure fix target `"template"` → `"profile"`. Message: `Profile <name> has errors. Fix it in Profiles.`
  - Nav label `Profiles`; shortcut `g p`.
- **Runtime-local rule (I7 rule 7):** an agent actor can't create or write a profile whose `runtime` is `local`, or add one to a `may_spawn` list. This is today's template rule, renamed.
- Don't run the full test suite before Task 17. Run the tests named in each task.

## Review Focus

1. **A hand-edited `profile.yaml` with no description, a multi-line one, or a leftover `name:`/`can_spawn:`.** Expected: the scan marks it invalid with the issue on `profile.yaml`; the list shows "N issues"; `spawn_agent` doesn't offer it; create from it is refused. Test in Task 3.
2. **A profile named only in an *archived* agent's `may_spawn`.** Expected: delete is refused and the agent is listed as archived. Test in Task 4.
3. **The same skill listed from the Library and bundled in `skills/`** (§7.2 in-layer rule). Expected: the issue `<name> is bundled here and listed from the Library: pick one.` Test in Task 3.
4. **`may_spawn` names a profile that later turns invalid or is deleted by hand.** Expected: the enum skips it, a direct call gets the missing-or-invalid refusal, and Configure shows it as a red row (from PR 1 Task 20). Test in Task 6.
5. **Creating a profile whose folder already exists, or named `new`.** Expected: `FieldError("name", …)` 409 / 400, and nothing is written. Test in Task 3.

## File map

| Area | Files |
|---|---|
| Shared | Rename `packages/shared/src/templates.ts` → `profiles.ts`. Modify `agents.ts` (`spawnAgentToolSchema`, create body), `org-tools.ts`, `ws.ts`, `library.ts`, `setup.ts`, `settings.ts` (project summary), `agent-policy.ts` (`templateYaml` → `profileYaml`), `index.ts` |
| DB | `packages/db/src/schema/factory.ts` (`templates` → `profiles`); generated migration |
| Server | Rename folder `apps/server/src/templates/` → `profiles/` (`template-index.ts` → `profile-index.ts`, `validate.ts`, `parse.ts`, `avatar.ts`, `key-lock.ts`, `yaml-write.ts`). `routes/templates.ts` → `routes/profiles.ts`. Modify `app.ts`, `agents/agent-service.ts`, `agents/config-resolver.ts`, `agents/errors.ts`, `spawning/{spawn-service,handle,may-spawn}.ts`, `mcp/tools/{spawn-agent,org-tools,org-errors}.ts`, `library/library-index.ts`, `projects/project-service.ts`, `routes/setup.ts`, `workspace/claude-md.ts`, `principals/principal-events.ts` |
| Web | Rename `apps/web/src/features/templates/` → `features/profiles/`. Move the generic editor files (`code-editor*.ts(x)`, `code-surface.tsx`, `code-textarea.tsx`, `syntax-tokens*`, `issue-list.tsx`) to `apps/web/src/components/code-editor/`. Routes `templates.*.tsx` → `profiles.*.tsx`. Modify `components/app-sidebar.tsx`, `features/palette/rank.ts`, `features/shortcuts/global-shortcuts.tsx`, `features/sheets/*`, `features/setup/setup-steps.tsx`, `features/org/org-toasts.ts`, `features/agents/{new-agent-sheet,template-field}.tsx`, `features/config/spawning-section.tsx`, `features/skills/*`, `features/settings/projects-section.tsx` |
| Docs | `DESIGN.md`, `README.md`, `AGENTS.md`, `apps/server/scripts/smoke-*.ts` |

---

## Phase A — Shared

### Task 1: Profile schemas and renamed shared shapes

**Files:**
- Rename: `packages/shared/src/templates.ts` → `profiles.ts`, `templates.test.ts` → `profiles.test.ts`
- Modify: `agents.ts`, `org-tools.ts`, `ws.ts`, `library.ts`, `setup.ts`, `settings.ts`, `agent-policy.ts`, `index.ts`

**Interfaces:**
- Consumes: from PR 1 Task 1, `templateYamlSchema` (with `env`, no `can_spawn`) and `AgentYaml`'s field schemas. From PR 1 Task 3, `AGENT_EDITABLE.templateYaml`.
- Produces:
  - `PROFILE_FILES = ["profile.yaml", "AGENTS.md", "settings.json", "mcp.json"] as const`; `type ProfileFile`; `profileFileSchema`.
  - `profileDescriptionSchema`: trim, then the three copy rules (empty → `Add a one-line description.`, >200 → `200 characters at most.`, `/[\r\n]/` → `One line only.`).
  - `profileYamlSchema` (per Global Constraints) → `ProfileConfig = { displayName: string /* folder name when absent */; description: string; runtime?: …; model?; effort?; image?; warmWindowMinutes?; permissionMode; skills: string[]; env: Record<string,string>; secrets: string[] }`. The folder name is passed in: `parseProfileYaml(name: string, y: unknown)`.
  - `ProfileIssue` (= today's `TemplateIssue`, `file` enum: `PROFILE_FILES`, `"skills"`, `"files"`, plus `"agent.yaml"` from PR 1).
  - `profileSummarySchema = { name, displayName, description, runtime?, errors, warnings, spawnableBy: number }`; `profileDetailSchema = { name, path, config?, files, issues, spawnableBy: { ref, handle, archived }[], avatar }`.
  - `createProfileBodySchema = { name: nameSchema refine(!reserved "new"), displayName?: 1–80, description: profileDescriptionSchema, from?: nameSchema, fromAgent?: ref }` (`from` and `fromAgent` are mutually exclusive). `RESERVED_PROFILE_NAMES = ["new"]`.
  - `spawnAgentToolSchema(profiles)` with `profile: z.enum(profiles)` (replaces `template`).
  - `createAgentBodySchema.template` → `profile`.
  - ws: `config_changed.template` removed if PR 1 left it; `org_changed.action` `"template_created"` → `"profile_created"`.
  - library: the skill group kind `"template"` → `"profile"` (`group` URL form `profile:<name>`); `usedByTemplates` → `usedByProfiles`; the source user count `templates` → `profiles`.
  - setup: `hasTemplate` → `hasProfile`.
  - settings: `projectSummarySchema.templates` deleted (profiles hold no projects).
  - agent-policy: `AGENT_EDITABLE.templateYaml` → `profileYaml` = `["display_name","description","model","effort","warm_window_minutes","skills","secrets","env"]`. Frozen: `runtime`, `image`, `permission_mode`.

- [ ] **Step 1: Failing tests (`profiles.test.ts`):**
  - `parseProfileYaml("designer", { description: "Reviews UI." })` → `displayName: "designer"`, `permissionMode: "auto"`, `skills: []`.
  - `{ description: "" }` → `Add a one-line description.`; `"a\nb"` → `One line only.`; 201 chars → `200 characters at most.`
  - Each of `name`, `local_skills`, `can_spawn`, `credential`, `projects`, `may_spawn`, `manage_org`, `kits` → `"Unknown field."`, with no key in the message.
  - `createProfileBodySchema` refuses `name: "new"` and both `from` and `fromAgent`.
  - `spawnAgentToolSchema(["designer"])` accepts `{ profile: "designer", … }` and refuses `template`.
- [ ] **Step 2:** `pnpm vitest run packages/shared/src/profiles.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Fix compile errors in `packages/shared` only; server and web follow in their tasks.
- [ ] **Step 4:** Re-run → PASS; `pnpm --filter @open-factory/shared exec tsc --noEmit` clean.
- [ ] **Step 5:** Commit `feat(shared)!: profile.yaml and profile shapes replace templates`.

## Phase B — Database

### Task 2: The `profiles` index table

**Files:**
- Modify: `packages/db/src/schema/factory.ts` (`templates` → `profiles`; drop `last_valid`, `last_valid_hash`; `config` typed `ProfileIndexed`), `packages/db/src/index.ts`
- Generated: `packages/db/migrations/<next>.sql` via `pnpm --filter @open-factory/db generate`

**Interfaces:**
- Produces: `schema.profiles { name pk, path, config: ProfileIndexed | null, issues, contentHash, valid, scannedAt }`, where `ProfileIndexed = ProfileConfig & { bundledSkills: string[] }` (the real folder names under `skills/`, replacing `last_valid`'s `local_skill_names`). `type ProfileRow`.

- [ ] **Step 1:** Edit the schema and run `generate`. The migration renames or recreates the table (either is fine, since the reset drops the DB).
- [ ] **Step 2:** `pnpm vitest run packages/db/src/migrate.test.ts` → PASS.
- [ ] **Step 3:** Commit `feat(db)!: profiles index table`.

## Phase C — Server

### Task 3: `ProfileIndex` (scan, validate, write, create, copy)

**Files:**
- Rename: `apps/server/src/templates/` → `apps/server/src/profiles/`; `template-index.ts` → `profile-index.ts` (`TemplateIndex` → `ProfileIndex`), and its tests to `profile-index.*.test.ts`
- Modify: `profiles/validate.ts` (`validateTemplate` → `validateProfile`), `profiles/yaml-write.ts` (`FORM_OWNED_KEYS` for profile keys; `copyIdentityToYaml` writes `display_name`/`description`), `app.ts` (`mkdir profiles`, wiring)

**Interfaces:**
- Consumes: from PR 1 Task 7, `validateConfigWrite` (target `"template"` → rename it `"profile"` there) and the env-name module.
- Produces (`ProfileIndex`, same lock/scan model as today):
  - `dir` = `<home>/profiles`
  - `names()`, `scan(by)`, `scanOne(name)`, `detail(name): ProfileDetail`, `orgView(name)`, `readConfig`/`writeConfig` (form), `writeFile(name, file: ProfileFile, content, baseHash, actor)`, `validate(name, file, content)`
  - `create(b: { name, displayName?, description }, actor)`: scaffold `profile.yaml` (`description`, plus `display_name` when given)
  - `copyFrom(b: { name, displayName?, description, from }, actor)`: the copy rewrites `description`/`display_name`
  - `loadValid(name)`: `ApiError` `profile_missing` / `profile_invalid`
  - `spawnable(names): { name, description, skills }[]` (Task 6)
  - `bundledSkillsOf(name): string[]` from `config.bundledSkills`, replacing `localSkillsOf`
  - The agent-write `before` is the current file content read under the lock, not `last_valid`. Validation adds the §7.2 in-layer rule: a name in both `skills:` and `skills/` → `<name> is bundled here and listed from the Library: pick one.` (file `"skills"`).

- [ ] **Step 1: Failing tests (`profile-index.write.db.test.ts`, `profile-index.test.ts`):**
  - Review Focus 1: a hand-written `profile.yaml` without `description` scans `valid: false` with the issue; with `can_spawn:`, an "Unknown field." issue.
  - Review Focus 3: `skills: [gh]` plus `skills/gh/SKILL.md` → the pick-one issue.
  - Review Focus 5: `create({ name: "dev" })` when `profiles/dev` exists → 409 `FieldError("name")`; `name: "new"` → 400; nothing written.
  - `create` writes `profile.yaml` with the description and indexes `bundledSkills: []`.
  - An agent actor writing a `runtime: local` profile → refused (rule 7, unchanged copy with "profile").
  - **The display name can be edited and the name can't** (PR done-when): writing `display_name` through the file write changes the indexed label, while the folder, the row key and every agent's `may_spawn` entry naming it stay unchanged. No route or tool accepts a new name: `PUT /api/profiles/:name` with `name` in the body, or `profile.yaml` with `name:`, is "Unknown field.".
- [ ] **Step 2–4:** FAIL → rename and implement → PASS (`pnpm vitest run apps/server/src/profiles`).
- [ ] **Step 5:** Commit `feat(server)!: ProfileIndex replaces TemplateIndex`.

### Task 4: Delete refused while named in `may_spawn`; Save as profile (server)

**Files:**
- Modify: `apps/server/src/profiles/profile-index.ts` (`remove`, new `fromAgent`)
- Test: `profile-index.copy.db.test.ts`, `profile-index.delete.db.test.ts` (create)

**Interfaces:**
- Consumes: from PR 1 Task 5, `AgentConfigStore.all(): { ref, yaml }[]` and `AgentConfigStore.read(ref)`. The agents' archived/terminated state comes from the DB.
- Produces:
  - `ProfileIndex.remove(name, actor)`: under the lock, list every non-terminated agent (archived included) whose `yaml.maySpawn` has `name`. If any exist, throw `ApiError(409, "profile_in_use", <refusal copy>, { agents: { ref, handle, archived }[] })` and delete nothing. Otherwise remove the folder and the row.
  - `ProfileIndex.fromAgent(b: { name, displayName?, description, agentRef }, actor)`:
    - copies `config/agent.yaml` → `profile.yaml` minus `credential`, `projects` and `may_spawn`, keeping `runtime`;
    - adds `description` and `display_name` (given, else the agent's display name);
    - copies `AGENTS.md`, `settings.json`, `mcp.json`, `avatar.svg` and `skills/`;
    - never copies `workspace/`.
    It runs `validateProfile` before writing, and the agent-actor rules apply.

- [ ] **Step 1: Failing tests:**
  - Review Focus 2: `may_spawn: [designer]` in an archived agent's yaml → `remove("designer")` 409 with that agent `archived: true`, and the folder still exists.
  - With no references, `remove` deletes the folder and the row.
  - `fromAgent` from an agent with `credential`, `projects`, `may_spawn` and a workspace file → `profile.yaml` has none of the three, `runtime` is kept, `description` is set, and the workspace file is absent.
  - `fromAgent` with a multi-line description → 400 `One line only.`
  - **A manage_org agent saving a local-runtime agent as a profile → refused** (rule 7). Otherwise it would be a path to mint a local profile and then spawn it. A human doing the same succeeds.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server): profile delete refused while spawnable; save an agent as a profile`.

### Task 5: Create an agent from a profile

**Files:**
- Modify: `apps/server/src/agents/agent-service.ts` (`create`: `template` → `profile`), `agents/config-resolver.ts` / `agents/errors.ts` (fix target `"profile"`, copy), `principals/principal-events.ts` (avatar path)
- Test: `agent-service.test.ts`, `agent-service.org.db.test.ts`, `rename-keeps-workdir.test.ts`

**Interfaces:**
- Consumes: from PR 1 Task 9, create's copy of a template into `config/`.
- Produces:
  - Create copies `profiles/<p>/`. `profile.yaml` → `agent.yaml` drops `display_name` and `description`. The profile's `description` becomes the agent's description unless the body gives one, and the agent's display name is its **handle** unless the body gives one (spec §5.2: a profile's display name labels the profile, not each agent made from it). The same holds for spawned agents (`displayName(tpl, handle, template)` in `spawn-service.ts` becomes the handle).
  - Avatars: an agent's avatar is `config/avatar.svg` (the `avatarStat` root is the agent's config dir). If PR 1 still reads the template's, switch it here. Spec A6.

- [ ] **Step 1: Failing tests:**
  - Create from profile `designer` (description "Reviews UI.") with no body description → the agent's description is "Reviews UI."; editing `profiles/designer/AGENTS.md` afterwards changes nothing in the agent (done-when).
  - The agent's avatar is served from its own `config/avatar.svg` after the profile's is deleted.
  - Create from an invalid profile → `Profile x has errors. Fix it in Profiles.`
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server)!: agents are created from profiles`.

### Task 6: `spawn_agent` takes a profile

**Files:**
- Modify: `apps/server/src/mcp/tools/spawn-agent.ts` (`SpawnableTemplate` → `SpawnableProfile`, `spawnTemplatesBlock` → `spawnProfilesBlock`, arg `profile`), `spawning/spawn-service.ts`, `spawning/handle.ts` (`<profile>-xxxx`), `spawning/may-spawn.ts`, `agents/agent-runtime.ts` (tool registration), `app.ts`
- Test: `spawn-agent.test.ts`, `spawn-service.test.ts`, `scenario.test.ts`, `agent-service.spawn.test.ts`

**Interfaces:**
- Consumes: from PR 1 Task 13, `maySpawn` and the child copy without `projects`/`credential`.
- Produces:
  - `spawnProfilesBlock(ps: { name; description; skills }[]): string`. The header is `Your profiles:`. Lines are sorted by name, each `- <name>: <description>.[ Skills: a, b]`, with whitespace collapsed. Skills are the sorted union of `config.skills` and `config.bundledSkills`.
  - The enum is `may_spawn` ∩ valid profiles. Spawning one not in it → `You can't spawn profile <name>.` A profile that has gone missing or invalid → the missing-or-invalid copy.

- [ ] **Step 1: Failing tests:**
  - `spawnProfilesBlock` with `[{ name: "dev", … }, { name: "designer", description: "Reviews\nUI", skills: ["figma"] }]` (bundled `frontend-design`) → `designer` first, one line, `Skills: figma, frontend-design`.
  - Review Focus 4: `may_spawn: [designer, ghost]`, with `ghost` missing → enum `["designer"]`; a direct spawn of a profile that turned invalid → the refusal copy.
  - The child's handle is `designer-xxxx`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server)!: spawn_agent spawns profiles and lists their skills`.

### Task 6b: Spawned handles always carry a random suffix (Or, 2026-11-29)

Spawned agents are temporary and shouldn't hold a stable handle.

- **Rule:**
  - `handle = <profile>-<suffix>-<r>` when the spawner passes `suffix`, else `<profile>-<r>`.
  - `<r>` is 5 random `[a-z0-9]`, generated by the server, never chosen by the caller.
  - The display name is the handle (spec §5.2, as planned).
- **Length:** handles follow `nameSchema` (≤40). With the 6 characters of `-<r>`:
  - a profile name too long even without a suffix → `Profile <name>'s name is too long to spawn from.`
  - with a suffix that doesn't fit → `That suffix is too long for profile <name>; use a shorter one.`
  - The suffix rules are otherwise unchanged (no trailing hyphen, name characters).
- **Collision:** retry with a new `<r>` up to 5 times on a taken handle (the DB unique violation, or the pre-check), then `Couldn't find a free name for <profile>; try again.`. There's no "explicit suffix" path any more, so delete the `explicit` flag and its branch in `spawning/handle.ts` (no backward compatibility).
- **Tool description:** `spawn_agent`'s `suffix` describe-text says "Optional; a random 5-character ending is always added. Use the returned mention."
- **Files:** `apps/server/src/spawning/handle.ts` (`spawnHandle(profile, suffix, random)`), `spawn-service.ts` (the retry loop), `packages/shared/src/agents.ts` (the `spawnAgentToolSchema` suffix description), and their tests (`handle.test.ts`, `spawn-service.test.ts`).
- **Tests:**
  - no suffix → `/^designer-[a-z0-9]{5}$/`;
  - suffix `ux` → `/^designer-ux-[a-z0-9]{5}$/`;
  - the injected `random` collides twice, then succeeds, and the third handle is used;
  - 5 collisions → the refusal, with nothing created;
  - the too-long profile and too-long suffix refusals;
  - the result's `mention` carries the real handle.
- Commit `feat(server)!: spawned handles always end in a random suffix`.

### Task 7: Library, projects and setup read profiles

**Files:**
- Modify: `apps/server/src/library/library-index.ts` (`TemplatesPort` → `ProfilesPort { names(); bundledSkillsOf(name); config(name) }`; usage reads profiles plus agents' yaml from PR 1's store), `library/sources-service.ts`, `projects/project-service.ts` (drop the templates listing and column), `routes/setup.ts` (`exists(select 1 from profiles)` → `hasProfile`)
- Test: `library-index.db.test.ts`, `sources-service.db.test.ts`, `setup.db.test.ts`, the projects route test

**Interfaces:**
- Produces: the skills group `profile:<name>` for bundled skills; `usedBy(name): { profiles: string[]; agents: string[] }`; `usedByProfiles: { name, agents }[]`, where `agents` counts agents whose own yaml lists the skill (no live link, so not "agents of this profile").

- [ ] **Step 1: Failing tests:** a bundled skill in `profiles/designer/skills/x` is listed under the group `profile:designer`; `usedBy("gh")` lists the profiles and agents whose yaml lists it; the project summary has no `templates` key; setup reports `hasProfile`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `refactor(server)!: library, projects and setup read profiles`.

### Task 8: REST routes `/api/profiles`

**Files:**
- Rename: `apps/server/src/routes/templates.ts` → `routes/profiles.ts`; tests accordingly
- Modify: `app.ts`

**Interfaces:**
- Produces:
  - `GET /api/profiles` → `{ dir, profiles: ProfileSummary[] }`
  - `GET /api/profiles/:name` → `{ profile: ProfileDetail }`
  - `GET /api/profiles/:name/avatar.svg`
  - `POST /api/profiles` (`createProfileBodySchema`: blank, `from`, or `fromAgent`)
  - `PUT /api/profiles/:name/files/:file`
  - `GET`/`PUT /api/profiles/:name/config` (the form)
  - `POST /api/profiles/:name/validate`
  - `DELETE /api/profiles/:name` (409 `profile_in_use` with `details.agents`)
  - `/api/templates/*` is gone (404).

- [ ] **Step 1: Failing route tests:** list shows `displayName` and `spawnableBy`; DELETE in use → 409 with agents; POST `fromAgent` → 201; `GET /api/templates` → 404.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server)!: /api/profiles replaces /api/templates`.

### Task 9: Profile org tools

**Files:**
- Modify: `packages/shared/src/org-tools.ts`, `apps/server/src/mcp/tools/org-tools.ts`, `mcp/tools/org-errors.ts`, `workspace/claude-md.ts` ("Managing the org" names)
- Test: `org-tools.templates.db.test.ts` → `org-tools.profiles.db.test.ts`, `org-tools.db.test.ts`, `packages/shared/src/org-tools.test.ts`

**Interfaces:**
- Produces:
  - `list_profiles` → `{ name, display_name, description, valid }[]`
  - `get_profile { name }` → files with hashes, issues, config
  - `create_profile { name, description, display_name?, from?, from_agent? }`
  - `write_profile_file { name, file, content, base_hash }`
  - `delete_profile { name }` (refusal copy)
  - `create_agent.template` → `profile`
  - the `profile_created` frame
  The template tools are deleted.

- [ ] **Step 1: Failing tests:**
  - A manage_org agent's `create_profile from_agent` → the profile exists and drops credential, projects and may_spawn.
  - `delete_profile` of a spawnable profile → the refusal text.
  - `list_templates` is not registered.
  - Every result passes the secret/credential value scan.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server)!: profile org tools replace template tools`.

## Phase D — Web

Apply composition-patterns:
- `ProfileConfigForm` is PR 1's `TemplateConfigForm` renamed and given its identity header (`architecture-compound-components`, `patterns-explicit-variants`). No `mode` prop returns.
- List, editor and sheet share one `ProfileName` piece that renders a display name with its permanent folder line.

Apply react-best-practices:
- `async-parallel` for the editor's detail and config queries.
- `rerender-derived-state-no-effect` for the derived folder name.
- `bundle-dynamic-imports`: the editor chunk stays lazy, as today.
- `rendering-conditional-render`.

### Task 10: Move the generic editor and rename the feature

**Files:**
- Move: `features/templates/{code-editor*,code-surface,code-textarea,syntax-tokens*,issue-list}` → `apps/web/src/components/code-editor/` (update every import, including PR 1's Configure raw tabs)
- Rename: `features/templates/` → `features/profiles/` (`api.ts`: `profilesQueryOptions`, `profileQueryOptions`, `useCreateProfile`, `useWriteProfileFile`, `useDeleteProfile`, `useProfileConfig`)
- Test: move the tests with their files; `apps/web/src/test/templates*.test.tsx` → `profiles*.test.tsx`

- [ ] **Step 1:** Move the code-editor files to `components/code-editor/` and update imports only, with **no other edits**, then commit `refactor(web): move the generic code editor under components` as a pure move, so it reviews trivially.
- [ ] **Step 2:** Rename `features/templates/` → `features/profiles/`. `pnpm --filter web exec tsc --noEmit` → clean. Run the moved tests → PASS.
- [ ] **Step 3:** Commit `refactor(web): profiles feature`.

### Task 11: Profiles list, nav and routes

**Files:**
- Rename: `routes/_app/templates.index.tsx` → `profiles.index.tsx`, `templates.$name.tsx` → `profiles.$name.tsx` (regenerate `routeTree.gen.ts`)
- Modify: `components/app-sidebar.tsx` (the "Profiles" item, same place), `features/palette/rank.ts`, `features/shortcuts/global-shortcuts.tsx` (`g p`), `features/profiles/{profile-list,profiles-header}.tsx`, `features/org/org-toasts.ts`
- Test: `profiles.test.tsx`, `shell.test.tsx`, `rank.test.ts`, `empty-states.test.tsx`

**Interfaces:**
- Produces: list rows per §13.5:
  - the display name, with the permanent name in mono beneath;
  - the description, clamped to two lines;
  - issues as text ("2 issues");
  - "may spawn it" as a count ("3 agents") that opens a peek of `spawnableBy`.
  Below md each row stacks. The empty state is `No profiles yet.` plus New profile.

- [ ] **Step 1–4:** Failing tests (the nav reads Profiles; `g p` navigates; a row shows the display name and folder name; the count opens the peek with archived marked; the empty state) → implement → PASS.
- [ ] **Step 5:** Commit `feat(web)!: Profiles page replaces Templates`.

### Task 12: Profile editor and delete

**Files:**
- Modify: `features/profiles/profile-editor.tsx` (from `template-editor.tsx`), `profile-config-tab.tsx` (`ProfileConfigForm`)
- Create: `features/profiles/profile-name.tsx`, `features/profiles/delete-profile-dialog.tsx`
- Test: `template-config-tab.test.tsx` → `profile-config-tab.test.tsx`, `profiles-editor-*.test.tsx`

**Interfaces:**
- Produces:
  - The editor page: a Configuration tab first, then mono file tabs `profile.yaml`, `AGENTS.md`, `settings.json`, `mcp.json`.
  - The identity block: display name (input, 1–80); description (single-line input, required, validated on blur with the three copy lines, counter from 160 characters); the folder name as a permanent mono line with `Can't be changed later.`
  - Run settings show "Factory default" for unset keys, and there's no credential, projects or spawning.
  - Delete: the 409 opens `DeleteProfileDialog` in refusal mode (the copy, agents as links capped at 8 with Show all, `(archived)` marks, Close only). Otherwise it's a destructive confirm, `Delete profile <name>`, naming the profile's files and saying agents already created from it are unaffected.

- [ ] **Step 1–4:** Failing tests (pasting "a\nb" into the description → `One line only.` on blur; 160 characters shows the counter; a 409 delete renders the refusal with Close only; a permitted delete confirms) → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): profile editor with required description; delete refusal`.

### Task 13: New profile sheet, setup, agent-side pickers

**Files:**
- Modify:
  - `features/profiles/new-profile-form.tsx` (from `new-template-form.tsx`)
  - `features/sheets/{sheet-store,sheet-bodies,drafts}.ts` (`new-template` → `new-profile`; title `New profile`)
  - `features/setup/setup-steps.tsx` ("Create a profile" / "A profile is a role: persona, skills, tools and model.")
  - `features/agents/new-agent-sheet.tsx` and `template-field.tsx` → `profile-field.tsx` (a Combobox with the description as each option's second line, hidden when no profiles exist; still required until PR 5)
  - `features/config/spawning-section.tsx` ("Allow profiles…"; a Multi-pick Combobox of valid profiles with descriptions; **no consent note yet**, PR 3)
  - `features/skills/*` (group and used-by labels "profile")
- Test: `new-profile-sheet.test.tsx`, `new-agent-sheet.test.tsx`, spawning section test, skills peeks tests

**Interfaces:**
- Produces:
  - The New profile sheet: display name, then the derived folder-name line (mono, Change, `Can't be changed later.`), then description (required, one line), then Copy from (a profile or none).
  - From the Profiles page it's a normal sheet. From New agent it stays a stacked sheet until PR 5 removes the prerequisite (DESIGN A4 is applied in PR 5).

- [ ] **Step 1–4:** Failing tests (typing "Design Reviewer" derives `design-reviewer`; Change makes it editable; submit without a description focuses it with `Add a one-line description.`; the agent sheet's profile options show descriptions; Spawning reads "Allow profiles…") → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): new profile sheet and profile pickers`.

## Phase E — Docs

### Task 14: Docs and smoke scripts

**Files:**
- Modify: `DESIGN.md`, `README.md`, `AGENTS.md`, `apps/server/scripts/smoke-{spawning,workspace,docker,harness,messaging,scheduling,tasks}.ts` (create profiles instead of templates)

- [ ] **Step 1:** Make these `DESIGN.md` edits:
  - **A3 nav order:** "Inbox, Tasks, Profiles, Skills, Schedules, Usage, Settings, then Agents". Add `g p` Profiles to the shortcut line.
  - **A4 (partial):** "Configuration (agent, profile) is a page"; "Template editor" → "Profile editor"; the destructive-confirm example → deleting a profile. Keep the stacked-sheet line until PR 5.
  - **A6:** "a profile's `avatar.svg`, copied at create".
  - **Forms:** "template's folder" → "profile's folder".
- [ ] **Step 2:** `README.md`/`AGENTS.md`: templates → profiles (layout `profiles/<name>/profile.yaml`, required description, copy on create).
- [ ] **Step 3:** Smoke scripts compile (`pnpm --filter @open-factory/server exec tsc --noEmit`).
- [ ] **Step 4:** Commit `docs: profiles replace templates`.

## Phase F — Close

### Task 15: No template left behind

- [ ] **Step 1:** Run `git grep -nI -i "template" -- apps packages ':!**/routeTree.gen.ts' | grep -v -i "template literal\|database template\|datistemplate\|of_tmpl_\|is_template"`. Every remaining hit is either a generic use (string templates, Postgres template DBs) or fixed now.
- [ ] **Step 2:** Commit any fixes, `refactor: remove remaining template references`.

### Task 16: Whole-branch review

- [ ] **Step 1:** Dispatch a fresh reviewer (superpowers:requesting-code-review) over `git diff <pr1-head>...HEAD`, with spec §17 row 2, the Global Constraints and the Review Focus list. Ask specifically about:
  - any surviving template path or alias;
  - a profile key that should be refused;
  - delete paths that skip archived agents;
  - `spawn_agent` description stability (sorted, one line).
- [ ] **Step 2:** Fix the findings, one commit each.

### Task 17: Verification

- [ ] **Step 1:** `pnpm typecheck` → clean.
- [ ] **Step 2:** `pnpm lint` → clean.
- [ ] **Step 3:** `pnpm test` **once** (full) → all pass. Record the totals.
- [ ] **Step 4:** `pnpm build` → succeeds.

### Task 18: PR body

- [ ] **Step 1:** Write `/tmp/pr-kits-2.md` (never committed):
  - Title: `feat!: agent profiles replace templates (kits PR 2)`.
  - "Stacked on PR 1 (agent config on disk)."
  - Summary of §17 row 2.
  - The done-whens as checked boxes, each with its test:
    - a profile without a description is refused;
    - a display name is editable and the name is not;
    - editing a profile changes no agent created from it;
    - `spawn_agent` lists descriptions and skills, bundled included.
  - **Reset step:** drop the database and delete `FACTORY_HOME/templates` and `FACTORY_HOME/agents`; re-create profiles under `FACTORY_HOME/profiles`.
  - Breaking changes: `/api/templates`, the template tools, `template_created` and the Templates page are gone; `create_agent.template` → `profile`; `spawn_agent.template` → `profile`. **Visible change:** an agent created or spawned from a profile shows its handle as its display name (e.g. `designer-x7k2`), not the profile's display name (spec §5.2). The create body can still set one.
  - Not in this PR: the consent note on `may_spawn` (PR 3, when spawn starts granting secrets).
  - The verification totals.
  - Ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] **Step 2:** Report the path and the head SHA. Don't open the PR.
