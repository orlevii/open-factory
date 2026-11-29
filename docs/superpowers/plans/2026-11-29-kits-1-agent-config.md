# Kits PR 1: Agent Config on Disk — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every agent's full config lives in `agents/<ref>/config/` beside a mounted `agents/<ref>/workspace/`; the I2 overlay and every live link to a template are gone; run settings resolve factory defaults → the agent; `may_spawn` replaces `can_spawn`; one validator guards every config write; one restart rule applies changes when idle.

**Architecture:** A new `AgentConfigStore` owns the files under `config/` (read, hashed write, list) and is the config read model. `ConfigResolver.effective` reads it plus factory defaults (and, for a spawned agent, its spawner) and returns the effective doc the start, Configure, `get_agent` and the restart diff all use. Templates stay as the copy source (renamed to profiles in PR 2); secrets keep today's name-is-the-env-var list (PR 3); kits don't exist yet (PR 4).

**Tech Stack:** TypeScript, Fastify, Drizzle/Postgres, Zod (`@open-factory/shared`), React 19 + TanStack Router/Query (`apps/web`), Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-11-28-profiles-and-kits-design.md`, §17 row 1. Sections in scope: §4, §5.1/§5.4/§5.5 (agents and factory settings only), §7.1, §7.3, §7.5, §8 (incl. §8.3 restart safety), §9 (`may_spawn` only), §10.1–§10.4, §11 (agent tools only), §13.0, §13.2, §13.3 (no Kits section, no "From kits" group), §15.

## Global Constraints

- **No backward compatibility (ADR 0028, Or 2026-11-28):** no shims, aliases, fallbacks for old shapes, or flags. Delete the overlay, `mergeConfig`, `overlayVersion`, the template change flow, Reset persona, `can_spawn`, `agent_project_grants`, `agents.template`, `agents.config`, `agents.runtime`, and `PATCH runtime`. Schema changes ship as the **generated** migration only (`pnpm --filter @open-factory/db generate`); no data migration.
- **Reset step (PR body):** drop the database and delete `FACTORY_HOME/agents`.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`, **no Co-Authored-By trailer**, one commit per task.
- **Out of this PR:** kits (`kits:`, the `default` kit, sources "kit x", collisions), profiles (`profiles/`, `profile.yaml`, required description), `secrets: { ENV: key }` and secret display names, fast create without a template, Save as profile, Your account. Don't build any of it.
- **Exact copy (spec):**
  - Stale write: `This configuration changed since you opened it. Reload to see the change.`
  - No credential at create: `Set a default credential in Settings → Factory, or pick one.`
  - Invalid config at start: `The configuration of @<handle> is invalid. Fix it in Configure.`
  - Missing secret at start (unchanged): `Secret <NAME> isn't set. Add it in Settings → Secrets.`
  - Runtime change by an agent actor: `Only a human can change the runtime.` (Task 27)
  - Deny removal by agent (unchanged I7 copy): `Deny rules can only be removed by a human.`
  - Configure status lines: `Restarting when idle.` / `Changes apply at next start` (+ Restart button).
  - Configure footer outcome: `Restarts @<handle> when idle.` (live) / `Applies at next start.` (not running).
  - Settings → Factory help: `Agents that don't set their own follow these. Changing one restarts those agents when idle.`; runtime note `Applies to new agents only.`; credential refusal note `In use by N agents.`
  - Generated context notes line: `Keep notes you want to carry forward in AGENTS.md in your working directory; your role above is set by your managers.`
- **`manage_org` stays a DB column**; add a code comment on `agents.manageOrg`: it must never move into `agent.yaml`, since manage_org agents write config files (ADR 0025).
- **Runtime**: the factory default applies only at creation. **Humans can change an agent's runtime afterwards; agents can't** (Or, 2026-11-29, spec §7.1a, Task 27).
- **The env-name module is built once, here** (spec §7.4): tier 1 (everyone: factory-injected and process-critical names) and tier 2 (agent actors), merging `isReservedSecretName`, `isFactoryEnvName` and `isRefusedEnv` into `packages/shared/src/env-names.ts`. `env:` lands in this PR, so Task 7 uses it. PR 3 only applies it to secret targets.
- **Values never leave:** no API or tool returns a secret or credential value (keep I7's scan test).
- Don't run the full test suite before Task 24; run the tests named in each task (`pnpm vitest run <path>`).

## Review Focus

1. **A hand-edited, invalid `agent.yaml`** (bad YAML, unknown key, wrong type). Expected: the start fails with the invalid-config message; Configure loads, shows the file's issues on the raw tab and doesn't crash; no restart loop. Test in Task 6 (resolver) and Task 7 (`getConfig`).
2. **The default credential is deleted or cleared while agents inherit it.** Expected: refused, listing the agents (archived marked). Test in Task 8.
3. **Creating an agent with no credential picked:** zero credentials, several without a default, exactly one. Expected: refuse / refuse / use the only one, **written into `agent.yaml` as `credential:`**, and that agent then **starts** (with no factory default, nothing else would resolve it). Test in Task 9.
4. **A symlink planted at `agents/<ref>/config` or inside it** (local agent, or a pre-existing link). Expected: the store refuses to read or write through it (`SafeFs`), and the Docker mount check refuses any mount under `config/`. Test in Task 5 and Task 11.
5. **Two tabs saving the same agent.** Expected: the second save gets 409 with the stale-write copy, and nothing is merged. Test in Task 7 (service) and Task 19 (web shows the reload line).

## Restart durability (CTO spike, 2026-11-29)

The spike report is `docs/superpowers/reports/2026-11-29-claude-code-mid-turn-durability.md`. Its findings:
- Resuming the same session keeps the context, and finished tool calls aren't re-run.
- A resumed session does **not** continue a cut-off turn without new input.
- Crash and shutdown already queue a nudge (`crash`, `factory_restarted`). The `apply_changes` path ("Restart now") records only `config_continue`/`restart_crons`, never "a turn was cut off". A mid-turn Restart now can therefore leave the agent idle with its work silently dropped.

Task 15b fixes that gap. Task 15 stays as written (§8.3).

## File map

| Area | Files |
|---|---|
| Shared | Create `packages/shared/src/agent-config.ts` (agent.yaml schema, file names, run-settings resolver). Modify `config.ts`, `config-merge.ts` (delete overlay parts), `agent-policy.ts`, `templates.ts`, `settings.ts`, `org-tools.ts`, `agents.ts`, `config-changes.ts`, `index.ts` |
| DB | Modify `packages/db/src/schema/agents.ts`, `schema/factory.ts`; generated migration under `packages/db/migrations/` |
| Server config | Create `apps/server/src/agents/config-store.ts`, `agents/config-validate.ts`, `agents/run-settings.ts`. Rewrite `agents/config-resolver.ts`, `agents/config-service.ts`. Modify `agents/config-changes.ts`, `agents/agent-service.ts`, `agents/policy-inputs.ts`, `agents/live-credential.ts` |
| Read model consumers | `secrets/secret-service.ts`, `credentials/credential-service.ts`, `projects/project-service.ts`, `agents/event-store.ts`, `supervisor/supervisor.ts`, `supervisor/slots.ts` |
| Workspace/start | `workspace/paths.ts`, `workspace/workspace.ts`, `workspace/mounts.ts`, `workspace/links.ts`, `workspace/claude-md.ts`, `workspace/settings.ts`, `agents/start.ts`, `agents/runtimes.ts` |
| Spawning | `spawning/may-spawn.ts`, `spawning/spawn-service.ts`, `spawning/inherit.ts`, `mcp/tools/spawn-agent.ts` |
| Templates | `templates/template-index.ts`, `templates/validate.ts` (drop the change flow, `can_spawn`, agent counts) |
| REST/MCP | `routes/agents.ts`, `routes/settings*.ts`, `mcp/tools/org-tools.ts` |
| Web | `features/config/*` (Configure rewrite), `features/agents/{new-agent-sheet,edit-agent-sheet,agent-menu,lifecycle,api}.tsx`, `features/settings/factory-section.tsx`, `features/templates/template-config-tab.tsx`, `routes/_app/agents.$ref_.config.tsx` |
| Smoke | `apps/server/scripts/smoke-docker.ts` |

---

## Phase A — Shared schemas

### Task 1: `agent.yaml` schema and the agent config file set

**Files:**
- Create: `packages/shared/src/agent-config.ts`, `packages/shared/src/agent-config.test.ts`
- Modify: `packages/shared/src/templates.ts` (drop `can_spawn`/`canSpawn`; add `env`), `packages/shared/src/config.ts` (delete `agentOverlaySchema`, `overlayTemplateSchema`, `AgentOverlay`, `OVERLAY_LIMITS` → rename `CONFIG_LIMITS`; `ConfigDoc.template` → `ConfigDoc.yaml`), `packages/shared/src/config-merge.ts` (delete `mergeConfig`, `overlayVersion`; keep `canonicalJson`, `emptyDoc`, `yamlPart`), `packages/shared/src/index.ts`
- Test: `packages/shared/src/agent-config.test.ts`, update `templates.test.ts`, delete `config-merge.test.ts` cases for the overlay

**Interfaces:**
- Produces:
  - `AGENT_CONFIG_FILES = ["agent.yaml", "AGENTS.md", "settings.json", "mcp.json"] as const`; `type AgentConfigFile`
  - `agentYamlSchema` (strict, snake_case, constant "Unknown field." messages like `strict()` in `config.ts`) with keys: `runtime` (required, `docker|local`), `model?`, `effort?`, `image?`, `warm_window_minutes?`, `permission_mode` (default `auto`), `credential?` (nameSchema), `projects?` (nameSchema[] ≤200), `may_spawn?` (nameSchema[] ≤200), `skills?` (hostSkillSchema[] ≤200), `env?` (record ENV_NAME → string ≤32 KB, ≤200 entries), `secrets?` (secretNameSchema[] ≤200, today's shape until PR 3). Transforms to `AgentYaml` (camelCase).
  - `type AgentYaml`, `type ConfigDoc = { yaml: Record<string, unknown>; settings: Record<string, unknown>; mcp: { mcpServers: Record<string, unknown> } }`
  - `templateYamlSchema`: `can_spawn` removed (now "Unknown field."), `env?` added (same shape as above).
  - `settingsEnvRefused(settings: unknown): boolean` — `settings.json` may not hold `env` (§7.3); used by validators for templates and agents.

- [ ] **Step 1: Write failing tests** in `agent-config.test.ts`:
  - `agentYamlSchema` accepts `{ runtime: "docker" }` → `{ runtime: "docker", permissionMode: "auto", skills: [], projects: [], maySpawn: [], env: {}, secrets: [] }`.
  - refuses `{}` (runtime required), `{ runtime: "docker", can_spawn: [] }`, `{ runtime: "docker", manage_org: true }`, `{ runtime: "docker", description: "x" }` — each with message `"Unknown field."` and no raw key in the message.
  - `env: { "1BAD": "x" }` refused with `CONFIG_MSG.envName`.
  - `templateYamlSchema` refuses `can_spawn`, accepts `env: { LOG_LEVEL: "debug" }`.
  - `settingsEnvRefused({ env: {} })` is true; `settingsEnvRefused({ permissions: {} })` false.
- [ ] **Step 2:** `pnpm vitest run packages/shared/src/agent-config.test.ts packages/shared/src/templates.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Delete the overlay schema and merge code; fix compile errors in `packages/shared` only (server/web are fixed in their tasks; `tsc` for those packages may fail until then — that's expected in this phase).
- [ ] **Step 4:** Re-run the tests → PASS. `pnpm --filter @open-factory/shared exec tsc --noEmit` → clean.
- [ ] **Step 5:** Commit `feat(shared): agent.yaml schema; drop the overlay, can_spawn and settings env`.

### Task 2: Factory defaults and the run-settings chain

**Files:**
- Modify: `packages/shared/src/settings.ts` (`factorySettingsValuesSchema`, `readFactorySettingsValues`, `factorySettingsSchema`)
- Modify: `packages/shared/src/agent-config.ts` (add `resolveRunSettings`)
- Test: `packages/shared/src/settings.test.ts`, `packages/shared/src/agent-config.test.ts`

**Interfaces:**
- Produces:
  - `FactorySettingsValues` gains `defaultModel?: Model`, `defaultEffort?: Effort`, `defaultRuntime: "docker"|"local"` (default `"docker"`), `defaultImage?: string` (unset = `FACTORY_DEFAULT_IMAGE`), `defaultCredential?: string` (credential name).
  - `type RunSettingKey = "model" | "effort" | "image" | "warmWindowMinutes" | "credential"`
  - `resolveRunSettings(agent: AgentYaml, defaults: { model?, effort?, image: string, warmWindowMinutes: number, credential?: string }): { values: { model?, effort?, image: string, warmWindowMinutes: number, credential?: string, runtime }, sources: Record<RunSettingKey, "agent" | "factory"> }` — the agent's key wins; missing inherits; runtime always `"agent"` (fixed at creation, §7.1).

- [ ] **Step 1: Failing tests:** `readFactorySettingsValues({})` has `defaultRuntime: "docker"` and no `defaultCredential`; a hand-edited `defaultRuntime: "bogus"` reads as `"docker"`. `resolveRunSettings({ runtime: "docker", model: "claude-opus-5-5" }, { model: "claude-sonnet-5-5", image: "img:1", warmWindowMinutes: 70, credential: "team" })` → model from agent, credential/image/warm from factory, `sources.model === "agent"`, `sources.credential === "factory"`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(shared): factory defaults and the run-settings chain`.

### Task 3: Agent policy for agent config files

**Files:**
- Modify: `packages/shared/src/agent-policy.ts`
- Test: `packages/shared/src/agent-policy.test.ts`

**Interfaces:**
- Produces:
  - `AGENT_EDITABLE.agentYaml = ["model","effort","warm_window_minutes","skills","secrets","env","credential","projects","may_spawn"]`; `AGENT_EDITABLE.frozen = ["runtime","image","permission_mode"]`; `AGENT_EDITABLE.settings` loses `env.*`; `overlayTemplate` deleted; `templateYaml` loses `can_spawn`, gains `env`.
  - `agentPolicyIssues(i)` with `i.target: "template" | "agent"`, `before`/`after: ConfigDoc`. For `"agent"` the yaml allow-list is `agentYaml`. Rule 1 (canonical-equal outside the allow-list), add-only deny lists, frozen fields, env tier 2 (`isRefusedEnv`, now also over `yaml.env` keys and values' `${X}` references), local-runtime rule unchanged.
  - `runtimeChangeIssue(before: ConfigDoc, after: ConfigDoc): TemplateIssue | undefined` — *(superseded by Task 27: agent actors only)* for **every** actor on an agent target: `yaml.runtime` differs → `{ severity: "error", file: "agent.yaml", message: "Runtime is fixed at creation." }`.
  - `TemplateIssue.file` enum adds `"agent.yaml"`.

- [ ] **Step 1: Failing tests:** an agent actor adding `hooks` to `settings.json` → issue; removing one `permissions.deny` entry → issue `"Deny rules can only be removed by a human."`; changing `image` → frozen issue; setting `env.HTTPS_PROXY` in `agent.yaml` → refused; changing `may_spawn` → no issue; `runtimeChangeIssue` fires for a human-shaped call too.
- [ ] **Step 2–4:** Run (FAIL) → implement → run (PASS).
- [ ] **Step 5:** Commit `feat(shared): agent policy over agent.yaml and fixed runtime`.

## Phase B — Database

### Task 4: Schema: identity in the DB, config on disk

**Files:**
- Modify: `packages/db/src/schema/agents.ts`, `packages/db/src/schema/factory.ts`
- Create: the generated migration (`pnpm --filter @open-factory/db generate`)
- Test: `packages/db/src/schema.constraints.test.ts`

**Interfaces:**
- Produces: `agents` without `template`, `config`, `runtime`; `credentialId` renamed `startedCredentialId` (`started_credential_id`, nullable, FK `credentials.id` on delete set null) with a doc comment "run state: the credential the current or last process started on; what it *should* use is agent.yaml or the factory default"; the `agents_live_credential` CHECK deleted; the `manageOrg` comment (Global Constraints). `agentProjectGrants` table deleted. `turns.credentialId` unchanged.

- [ ] **Step 1:** Update `schema.constraints.test.ts`: delete the live-credential CHECK test; add "an agent row inserts with no credential".
- [ ] **Step 2:** Edit the schema; run `pnpm --filter @open-factory/db generate`; inspect the SQL: only drops/renames, no data statements.
- [ ] **Step 3:** `pnpm vitest run packages/db` → PASS.
- [ ] **Step 4:** Commit `feat(db)!: agent config leaves the database (reset: drop DB)`.

## Phase C — Server config

### Task 5: Layout paths and `AgentConfigStore`

**Files:**
- Modify: `apps/server/src/workspace/paths.ts`
- Create: `apps/server/src/agents/config-store.ts`, `apps/server/src/agents/config-store.test.ts`

**Interfaces:**
- Produces (paths.ts):
  - `agentDir(home, ref) = <home>/agents/<ref>`; `agentWorkdir(home, ref) = <home>/agents/<ref>/workspace`; `agentConfigDir(home, ref) = <home>/agents/<ref>/config`; `claudeConfigDir(workdir) = <workdir>/.claude-config` (renamed from today's `agentConfigDir(workdir)`; update every caller). Delete `personaRoot`, `personaPendingDir`.
- Produces (config-store.ts):
  - `type AgentConfigFiles = Record<AgentConfigFile, { content: string | null; hash: string | null }>`
  - `class AgentConfigStore { constructor(d: { factoryHome: string; lock: KeyedMutex }) }`
    - `read(ref): Promise<AgentConfigFiles>` — through `SafeFs(agentConfigDir)`; a link anywhere fails with `WorkspaceError`.
    - `write(ref, changes: Partial<Record<AgentConfigFile, { content: string; baseHash: string | null }>>): Promise<AgentConfigFiles>` — caller holds `lock.run(ref)`; every `baseHash` must equal the current hash or it throws `ApiError(409, "config_stale", <stale copy>)` and writes nothing; then writes each file atomically.
    - `create(ref, files: Partial<Record<AgentConfigFile, string>>, skillsFrom?: string)` — non-recursive `mkdir` of `config/` (EEXIST → existing `FieldError("handle", …, "folder_exists")`), writes files, copies `skillsFrom/<name>/` folders into `config/skills/` (no links followed).
    - `parsed(ref): Promise<{ yaml: AgentYaml; doc: ConfigDoc; persona: string | null } | { issues: TemplateIssue[] }>` — the one parser used by resolver and service.
    - `all(): Promise<{ ref: string; yaml: AgentYaml | null }[]>` — every agent folder; `null` when invalid. The read model for "used by".

- [ ] **Step 1: Failing tests:** write then read round-trips with sha256 hashes; a write with a stale `baseHash` throws 409 with the exact copy and leaves files unchanged; a symlink at `config/agent.yaml` makes `read` throw; `parsed` of `"runtime: [x"` returns issues, not a throw; `all()` lists two agents, one invalid as `yaml: null`.
- [ ] **Step 2–4:** FAIL → implement (reuse `SafeFs`, `writeAtomic`, `sha256Hex`) → PASS.
- [ ] **Step 5:** Commit `feat(server): agents/<ref>/{config,workspace} and the config store`.

### Task 6: `ConfigResolver.effective` from files and defaults

**Files:**
- Rewrite: `apps/server/src/agents/config-resolver.ts`
- Create: `apps/server/src/agents/run-settings.ts` (server glue: reads `FactorySettings` + `FACTORY_DEFAULT_IMAGE`)
- Test: `apps/server/src/agents/config-resolver.test.ts` (rewrite)

**Interfaces:**
- Consumes: `AgentConfigStore.parsed`, `resolveRunSettings`, `FactorySettings.get()`.
- Produces:
  - `type Effective = { doc: ConfigDoc /* yaml part has run settings filled in */; config: AgentRunConfig; sources: Record<RunSettingKey, "agent"|"factory">; persona: string | null; library: Library }` where `AgentRunConfig = AgentYaml & { image: string; warmWindowMinutes: number; credential: string }`.
  - `ConfigResolver.effective(agent: AgentRecord, spawner?: AgentRecord): Promise<Effective>` — for `kind === "ephemeral"` the credential and projects come from the spawner's effective config (§9), never from the child's yaml. Throws `AgentStartError` with the invalid-config copy (fix `"config"`) on parse issues, and `AgentStartError("No credential: set a default credential in Settings → Factory.", "config")` when none resolves.
  - `ConfigResolver.skillsOf` and `libraryOf(doc)` kept (reading `doc.yaml.skills`).
  - `effectiveHash(e: Effective): string` = `sha256(canonicalJson({ doc, persona, library }))` — used for "Changes apply at next start".

- [ ] **Step 1: Failing tests:** an agent with no `model` gets the factory default and `sources.model === "factory"`; changing the factory default changes the next `effective`; an invalid `agent.yaml` throws the invalid-config message; a spawned agent's credential is its spawner's; no credential anywhere throws the no-credential message.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server): resolve effective config from files and factory defaults`.

### Task 7: One validator and the config service

**Files:**
- Create: `apps/server/src/agents/config-validate.ts`, `config-validate.test.ts`
- Rewrite: `apps/server/src/agents/config-service.ts`, `config-service.db.test.ts`
- Modify: `apps/server/src/agents/config-changes.ts` (replace `overlaySaved` with `configSaved`; delete `templateChanged`, `liveOfTemplate`, `overlayOf`, `mergeConfig` uses), `apps/server/src/agents/policy-inputs.ts` (drop `templateHasLocalAgents`), `packages/shared/src/agents.ts` (response/body schemas)

**Interfaces:**
- Produces:
  - `validateConfigWrite(i: { target: "agent" | "template"; before: ConfigDoc | null; after: ConfigDoc; afterPersona?: string; actor: Actor; refs: { projects: Set<string>; credentials: Set<string>; templates: Set<string>; secrets: Set<string> }; local: boolean }): TemplateIssue[]` — order (§10.2): schema → `settingsEnvRefused` → env tier 1 (`isFactoryEnvName` + process-critical names, §7.4) → references (projects registered, credential exists, each `may_spawn` names an existing valid template, secrets exist) → `runtimeChangeIssue` (agent target, all actors) → for `actor.kind === "agent"`: `agentPolicyIssues` and `touchesLocalRuntime`.
  - `ConfigService.getConfig(ref): Promise<AgentConfigResponse>` = `{ files: AgentConfigFiles; issues: TemplateIssue[]; effective: { values, sources } | null; status: "restarting" | "next_start" | null }` — `"restarting"` when the runtime has `restartPending`; `"next_start"` when it has a process, no restart pending, and `effectiveHash(current) !== effectiveHash(started)`.
  - `ConfigService.save(ref, changes, actor): Promise<{ files: AgentConfigFiles; changes: string[]; restartChecked: boolean }>` — under `lock.run(ref)`: parse before/after, `validateConfigWrite` (any issue → `ApiError(400, "config_invalid", …, { issues })`, nothing written), `store.write`, then `ConfigChanges.configSaved(agent, actor, beforeEffective, afterEffective)`.
  - `ConfigChanges.configSaved(agent, actor, before: Effective, after: Effective)` — the existing private `apply` with snapshots `{ doc, library }` built from `Effective`.
  - `describeDocChanges` in `packages/shared/src/config-changes.ts` reads `doc.yaml` (renamed) and adds lines for `env`, `credential`, `projects`, `may_spawn`, `permission_mode`; secret-safe (names only).

- [ ] **Step 1: Failing tests (`config-validate.test.ts`):** unknown key → issue; `settings.json` with `env` → issue; `env.CLAUDE_CONFIG_DIR` → tier-1 issue for a human; `env.HTTPS_PROXY` → allowed for a human, refused for an agent; `may_spawn: [ghost]` → issue; human changing `runtime` → `"Runtime is fixed at creation."`.
- [ ] **Step 2: Failing tests (`config-service.db.test.ts`):** save with a stale hash → 409 + exact copy; a valid human save writes the file, appends a `config_changed` event and requests a restart only when a process runs; `getConfig` on a hand-broken `agent.yaml` returns issues and `effective: null` (Review Focus 1); `status` is `"next_start"` after a direct file write while running.
- [ ] **Step 3–4:** Implement; delete `planOverlay`, `saveOverlay`, `staleRefusal`, `templateBase`, `forEditing`; run both test files → PASS.
- [ ] **Step 5:** Commit `feat(server): one config validator and file-based config saves`.

### Task 8: The read model: secrets, credentials, projects

**Files:**
- Modify: `apps/server/src/secrets/secret-service.ts` (`usedBy`), `apps/server/src/credentials/credential-service.ts` (in-use checks, `usedBy`/`archivedUsedBy`), `apps/server/src/projects/project-service.ts` (`grantedTo`, `templates`, delete refusal), `apps/server/src/settings/factory-settings.ts` (clearing `defaultCredential`)
- Test: `secret-service.test.ts`, `credential-service` db tests, `project-service` db tests, `factory-settings.test.ts`

**Interfaces:**
- Consumes: `AgentConfigStore.all()`, the agents table for archived/terminated state, `FactorySettings.get().defaultCredential`.
- Produces: a small `ConfigReadModel` in `apps/server/src/agents/config-read-model.ts`: `agentsUsing(pred: (yaml: AgentYaml) => boolean): Promise<{ id, handle, archived: boolean }[]>` over non-terminated agents. "Uses credential c" = `yaml.credential === c` **or** (`yaml.credential` unset and `defaultCredential === c`) **or** an ephemeral child of such an agent.

- [ ] **Step 1: Failing tests:** a secret listed in an archived agent's yaml appears in `usedBy` marked archived; deleting the credential that is the factory default while an agent inherits it → refused with the agents listed (Review Focus 2); `FactorySettings.update({ defaultCredential: undefined })` likewise refused; deleting a project named in any `agent.yaml` → refused.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server): used-by and in-use checks read agent config files`.

### Task 9: Create copies a template; update is identity only; old flows deleted

**Files:**
- Modify: `apps/server/src/agents/agent-service.ts` (`create`, `createLocked`, `update`, `planUpdate`; delete `updateWithOverlay`, `resetPersona`, `checkedOverlay`, `projectRows` for grants), `apps/server/src/templates/template-index.ts` (delete the change dispatch to `ConfigChanges.templateChanged`, `agentCount`, `agents` in details, `last_valid` usage for agents), `packages/shared/src/agents.ts` (`createAgentBodySchema`, `patchAgentBodySchema`, delete `resetPersonaResponseSchema`)
- Test: `agent-service.test.ts`, `agent-service.org.db.test.ts`, `rename-keeps-workdir.test.ts`, `templates/template-index.*.test.ts`

**Interfaces:**
- Produces:
  - `createAgentBodySchema = { template: nameSchema; handle; displayName; description; reportsTo; credential?: nameSchema; projects?: nameSchema[]; maySpawn?: nameSchema[]; runtime?: "docker"|"local"; manageOrg? }` (template stays required in PR 1; fast create is PR 5).
  - Create writes `config/agent.yaml` = the template's yaml minus `name`, `display_name`, `description` (and with `projects` from the body or the template), plus `runtime` (body → template → factory default), `credential` when picked **or when it resolved through the only-credential fallback** (written explicitly, since there is no default to inherit from), `may_spawn` when given; copies `AGENTS.md`, `settings.json`, `mcp.json`, `avatar.svg`, `skills/` into `config/`; copies `files/` into `workspace/`; creates an empty `workspace/AGENTS.md`. Runs `validateConfigWrite` with `before: null`. Credential resolution (§7.1): picked → factory default → the only credential → `FieldError("credential", "Set a default credential in Settings → Factory, or pick one.")`.
  - `patchAgentBodySchema = { displayName?, handle?, description?, reportsTo?, color?, manageOrg? }` (no `credential`, `projects`, `runtime`).
- [ ] **Step 1: Failing tests:** create from template `dev` writes the four files and `skills/`; then editing `templates/dev/AGENTS.md` and rescanning changes nothing in the agent's `config/` and requests no restart (done-when 2); create with zero credentials / two without default / exactly one (Review Focus 3); a PATCH with `runtime` is a 400 unknown key; an agent actor creating a local agent is refused (unchanged rule).
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server)!: create copies the template; delete the overlay, the template change flow and Reset persona`.

### Task 10: Run state: the started credential

**Files:**
- Modify: `apps/server/src/agents/live-credential.ts`, `agents/start.ts`, `agents/runtimes.ts`, `agents/event-store.ts` (`owedAgents`, `ttlCandidates`), `supervisor/supervisor.ts` (`credentialOf`), `supervisor/slots.ts`, `credentials/sign-in/attempts.ts`, `agents/testing/rows.ts`, `test/helpers.ts`
- Test: the existing tests of those modules (update fixtures), `agent-runtime.turn-credential.test.ts`

**Interfaces:**
- Produces: `liveCredentialId(row)` reads `startedCredentialId`; `start.ts` writes `startedCredentialId` = the effective credential's id before spawning the process; rate-limit pause and TTL queries read `started_credential_id`; an agent that never started has none and is not "paused".

- [ ] **Step 1:** Update fixtures; add a test: after a start with the factory-default credential, `started_credential_id` equals that credential's id; changing the default and restarting moves it.
- [ ] **Step 2–4:** FAIL → implement → PASS (run each touched module's tests).
- [ ] **Step 5:** Commit `feat(server): started_credential_id as run state`.

## Phase D — Workspace and start

### Task 11: Workspace layout, persona and mounts

**Files:**
- Modify: `apps/server/src/workspace/workspace.ts` (`materialize` → `seedWorkspace`, `prepare`), `workspace/links.ts` (`resolveTemplateSkills` → `resolveBundledSkills(configDir)`), `workspace/mounts.ts` (`templateSkillPaths` → `bundledSkillPaths`; `MountCheckContext.templateDir` → `configDir`; forbidden roots), `workspace/claude-md.ts` (persona section, notes line), `workspace/settings.ts` (`claudeMdExcludes` uses the workspace)
- Test: `workspace.test.ts`, `mounts.test.ts`, `links.test.ts`, `claude-md.test.ts`, `hardening.test.ts`

**Interfaces:**
- Consumes: `Effective.persona`, `agentConfigDir`, `claudeConfigDir`.
- Produces:
  - `PrepareInput` loses `template`, gains nothing else; bundled skills come from `agents/<ref>/config/skills/<name>` checked by exact `realpath` like today's template-skill rule.
  - `buildClaudeMd` gains `persona: string | null`: rendered under `## Your role` right after the identity block; omitted when null. The workspace line becomes the notes line (Global Constraints). The "Your role and working style are in AGENTS.md." sentences change to point at the role section.
  - `checkMounts` refuses any mount at or under `agents/<ref>/config` except the exact bundled skill folders, and any mount under `FACTORY_HOME/templates` or `FACTORY_HOME/state`.

- [ ] **Step 1: Failing tests:** `prepare` mounts `agents/<ref>/workspace` (rw) and never `agents/<ref>/config`; a mount of `config/` is refused by `checkMounts`; a link at `config/skills/x` is refused (Review Focus 4); `buildClaudeMd` with persona `"You review UI."` contains `## Your role\n\nYou review UI.` and the notes line; with `null` no role heading.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server): workspace beside config; persona in the generated context`.

### Task 12: Start uses the effective run config and yaml env

**Files:**
- Modify: `apps/server/src/agents/start.ts`, `agents/runtime-spec.ts`, `agents/runtimes.ts` (`imageRef`, `setNextImage`)
- Test: `start.test.ts`, `runtime-spec.test.ts`, `runtimes.config.test.ts`

**Interfaces:**
- Produces: the process gets `model`, `effort`, `image` and the credential from `Effective.config`; `yaml.env` entries go into the process env via `buildAgentEnv` (after the factory's own, which can't be overridden — tier 1 already refuses them); secrets unchanged (names from `config.secrets`, spawned: ∩ spawner until PR 3).

- [ ] **Step 1: Failing tests:** an agent with `env: { LOG_LEVEL: debug }` starts with `LOG_LEVEL=debug`; with no `model` it starts with the factory default model; a Docker agent's image is the factory default image when unset.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server): starts run on the effective run settings and yaml env`.

## Phase E — Spawning

### Task 13: `may_spawn` on the agent; spawned config is a copy

**Files:**
- Modify: `apps/server/src/spawning/may-spawn.ts`, `spawning/spawn-service.ts`, `spawning/inherit.ts` (`child: AgentYaml`-shaped input; keep the secret intersection until PR 3), `mcp/tools/spawn-agent.ts` (no shape change: `template` arg stays until PR 2), `agents/agent-runtime.ts` (tool registration reads `may_spawn`)
- Test: `spawn-service.test.ts`, `inherit.test.ts`, `scenario.test.ts`, `agent-service.spawn.test.ts`

**Interfaces:**
- Produces: `maySpawn(a, config: Pick<AgentRunConfig, "maySpawn">)`; the `spawn_agent` enum is `config.maySpawn` filtered to valid templates; spawn writes the child's `config/` as a template copy **without** `projects`/`credential` (they follow the spawner live, Task 6).

- [ ] **Step 1: Failing tests:** a new persistent agent (no `may_spawn`) has no `spawn_agent` tool (done-when 4); after a human saves `may_spawn: [designer]` and the agent restarts, it has it with enum `["designer"]`; a spawned child's `agent.yaml` has no `projects` or `credential`, and its effective credential is the spawner's.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server): may_spawn on the agent, off by default`.

## Phase F — The restart rule

### Task 14: Factory-default changes restart inheriting agents

**Files:**
- Modify: `apps/server/src/settings/factory-settings.ts` (`update` returns the changed keys), the route that calls it, `apps/server/src/agents/config-changes.ts` (`defaultsChanged(before: FactorySettingsValues, after, by: Actor)`)
- Test: `config-changes.flow.test.ts`, `settings-live.app.test.ts`

**Interfaces:**
- Produces: `ConfigChanges.defaultsChanged` — for every non-archived, non-terminated agent whose resolved value of a changed key has `source === "factory"` (plus their live spawned children for credential), compute `before`/`after` `Effective` and run `apply` (event, passive notice, restart when idle). `defaultRuntime` changes nobody.

- [ ] **Step 1: Failing test (done-when 3):** an agent with no `credential` runs on default `A`; change the default to `B` → a `config_changed` event "credential: A → B", a restart request; after its idle restart `started_credential_id` is `B`. An agent with `credential: A` set gets nothing.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server): factory default changes restart inheriting agents when idle`.

### Task 15: Restart safety (assembled)

**Files:**
- Create: `apps/server/src/agents/agent-runtime.restart-safety.test.ts` (uses `agents/testing/runtime-harness.ts` and the fake Claude from `@open-factory/harness/testing`)
- Modify (only if a test fails): `apps/server/src/agents/agent-runtime.ts` (`busy`, `maybeRestart`)

**Interfaces:**
- Consumes: `requestRestart`, `busy()` (already includes `openTurnId`, `inFlight`, non-ambient `liveTasks`, `owedNotifications`), the session id kept across hibernate.

- [ ] **Step 1: Write the tests (§8.3 and the PR 1 done-when):**
  - `config change mid-turn waits for turn_end`: start a turn that holds; save a config change; assert no `stop` call until the fake emits `turn_end`; then a hibernate with reason `apply_changes`; the next start passes `--resume <same session id>` and the first input contains the change notice.
  - `background task blocks the restart`: end the turn with one non-ambient background task live; save a change; assert no stop; clear the task (`background_tasks` event with none); assert the restart happens and resumes the session.
  - `ambient task does not block` (documents today's rule: ambient tasks such as monitors don't keep the agent busy).
  - `forced restart mid-turn resumes`: kill the fake process mid-turn (crash) → recovery start uses `--resume` with the same session id.
- [ ] **Step 2:** Run. Expected: PASS on today's runtime for all four (the behaviour exists). Any FAIL is a real gap: fix it in `agent-runtime.ts` with the smallest change and re-run.
- [ ] **Step 3:** Commit `test(server): config-change restarts never interrupt work and resume the session`.

### Task 15b: A cut-off turn is always resumed with a nudge

**Files:**
- Modify: `apps/server/src/agents/agent-runtime.ts` (`recordLostWork`, the stop paths: `apply_changes`/Restart now, crash, OOM, shutdown; the stop signal), `apps/server/src/agents/notices.ts` (a new `turn_cut_off` notice kind and its fixed text)
- Test: `apps/server/src/agents/agent-runtime.restart-safety.test.ts` (extend), `notices.test.ts`

**Interfaces:**
- Every stop path records `turnWasOpen` (from `live.turnOpen` / `openTurnId`) in the runtime journal *before* the stop. After the next start, any stop that cut a turn short queues one `turn_cut_off` notice and wakes the agent with it. This covers `apply_changes` with or without `wake`, crash, OOM, shutdown and a human "Restart now".
- The fixed text (a constant, never interpolated with tool output): `You were restarted mid-turn; your last turn was cut off. Before repeating any action, check whether it already took effect, then continue.`
- It replaces the cut-off part of `factory_restarted`/`crash` (one notice, not two). `config_continue` and `restart_crons` still follow when they apply.
- Check that the notices after any restart say that background tasks and monitors didn't survive. If they don't, add one fixed line to the restart notice: `Your background tasks and monitors stopped with the restart; start again any you still need.` The agent must never believe a watch is still running.
- Documented limit: a long-running non-ambient task (a dev server) holds a config restart indefinitely. The way out is Configure's status line plus Restart now, which nudges per this task. Ambient tasks (monitors) never hold a restart.
- Stops send **SIGTERM first**, then SIGKILL after the existing grace period, and descendants are still reaped from the journal (local) and by container stop (docker). A SIGKILLed tool child can otherwise survive and finish (spike case B).

- [ ] **Step 1: Failing tests:**
  - `restart now mid-turn nudges`: a turn is open, a human Restart now → stop with `apply_changes` → the next start resumes the same session and its first input is the `turn_cut_off` text. No idle with a dropped turn.
  - `idle-gated config restart doesn't nudge`: the restart happens at idle → no `turn_cut_off`, only `config_continue` when it applies.
  - `crash mid-turn nudges once`: exactly one `turn_cut_off`, with no duplicate crash wording.
  - `stop uses SIGTERM first`: the fake process records SIGTERM before any SIGKILL.
  - `restart notice says monitors stopped`: an agent with a live monitor is restarted → the notice includes the monitors-stopped line.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `fix(server): resume a cut-off turn with a nudge on every stop path`. The spike report is already on the branch.

## Phase G — REST and org tools

### Task 16: REST routes

**Files:**
- Modify: `apps/server/src/routes/agents.ts` (`GET /api/agents/:ref/config` → `getConfig`; `PUT /api/agents/:ref/config` body `{ changes: Partial<Record<AgentConfigFile, { content: string; baseHash: string | null }>> }` → `save`; delete `POST /reset-persona`), the factory settings route (`PATCH` accepts the five defaults), `packages/shared/src/agents.ts` (`putAgentConfigBodySchema`, `agentConfigResponseSchema`)
- Test: `apps/server/src/app.test.ts` route cases or the existing route tests for config and settings

**Interfaces:**
- Produces: PUT returns `{ files, changes, restartChecked }`; 409 `config_stale`; 400 `config_invalid` with `issues`. Spec §8.3 names per-file PUTs; one multi-file PUT is used so a page-form save that touches `agent.yaml` and `settings.json` is atomic (tool writes send one file).
- [ ] **Step 1–4:** Failing route tests (stale 409; invalid 400 with issues and no write; settings PATCH with `defaultCredential: "ghost"` → 400 field error) → implement → PASS.
- [ ] **Step 5:** Commit `feat(server): config file routes and factory default settings`.

### Task 17: Org tools

**Files:**
- Modify: `packages/shared/src/org-tools.ts`, `apps/server/src/mcp/tools/org-tools.ts`, `apps/server/src/workspace/claude-md.ts` ("Managing the org" tool names)
- Test: `org-tools.db.test.ts`, `org-tools.templates.db.test.ts`, `packages/shared/src/org-tools.test.ts`

**Interfaces:**
- Produces:
  - `write_agent_file { target, file: AgentConfigFile, content, base_hash }` → `ConfigService.save` with the agent actor; result `{ hash, changes, restart }`.
  - `get_agent`: identity, `files` (content + hash per file), `effective` (values + `sources` "agent"/"factory"), `issues`. No secret or credential values.
  - `update_agent { target, display_name?, description?, reports_to? }` only.
  - `create_agent { template, handle, reports_to, display_name, description, credential?, projects?, may_spawn? }`.
  - `list_org_resources` adds `default: true` on the default credential.
  - `create_template`/`write_template_file` refuse `can_spawn` (schema) — no other template tool change in PR 1.
- [ ] **Step 1: Failing tests:** a manage_org agent's `write_agent_file` removing a `permissions.deny` entry → refused with `"Deny rules can only be removed by a human."`, nothing written (done-when 5); a stale `base_hash` → the stale copy; `update_agent` with `credential` → schema error; every tool result passes the secret/credential value scan.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(server)!: write_agent_file; update_agent is identity only`.

## Phase H — Web

Apply composition-patterns: replace the `mode: "template" | "agent"` prop and its branches with **explicit variants** (`AgentConfigForm`, `TemplateConfigForm`) that compose the same section components under one provider (`architecture-avoid-boolean-props`, `patterns-explicit-variants`, `state-context-interface`: the provider exposes `{ state, actions, meta }` and is the only place that knows the draft shape). Apply react-best-practices: derive display state during render, not in effects (`rerender-derived-state-no-effect`); functional `setState` for draft updates (`rerender-functional-setstate`); no components defined inside components (`rerender-no-inline-components`); fetch config and factory settings in parallel (`async-parallel`); conditional rendering with ternaries (`rendering-conditional-render`).

### Task 18: Config API and the multi-file draft

**Files:**
- Modify: `apps/web/src/features/config/api.ts`, `use-config-draft.ts`, `rebase.ts` (delete if only overlay-rebase), `scope.tsx`
- Test: `api.test.ts`, `use-config-draft.test.tsx`

**Interfaces:**
- Produces:
  - `useAgentConfigDraft(ref)` → `{ state: { files: Record<AgentConfigFile, string>, dirty: Set<AgentConfigFile>, issues, effective, status }, actions: { setFile(file, next: (prev) => string), setYaml(update: (prev: Record<string, unknown>) => Record<string, unknown>), discard(), save() }, meta: { saving, stale: boolean } }`. `save()` sends only dirty files with their loaded hashes; a 409 sets `meta.stale` (the page shows the stale copy with a Reload action); 400 maps `issues` onto fields.
  - `ConfigScope` provider takes the draft's `state/actions/meta`; `mode` is removed.
- [ ] **Step 1–4:** Failing tests (save sends only dirty files; 409 → `stale`; discard restores) → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): multi-file config draft with the hash guard`.

### Task 19: Configure page shell, run settings and status

**Files:**
- Modify: `apps/web/src/features/config/config-page.tsx`, `config-form.tsx` (→ `AgentConfigForm` + `TemplateConfigForm`), `page-footer.tsx`, `page-outcome.tsx`, `runtime-section.tsx` / `agent-runtime-section.tsx` (→ `run-settings-section.tsx`), `routes/_app/agents.$ref_.config.tsx`
- Test: `config-form.test.tsx`, `runtime-section.test.tsx` (→ `run-settings-section.test.tsx`), `sections.test.tsx`

**Interfaces:**
- Produces: the §13.3 layout without Kits: header with status line (`status === "restarting"` → "Restarting when idle." passive; `"next_start"` → "Changes apply at next start" + Restart button calling the existing restart action; announced politely once); Run settings rows (inherited: value + "Factory default" link to `/settings/factory?default=<key>` + ghost "Override"; set: "Set here" + "Use default", which removes the key; Runtime "Fixed at creation", no action); footer outcome "Restarts @x when idle." / "Applies at next start."; Configuration tab first, then mono file tabs (`agent.yaml`, `AGENTS.md`, `settings.json`, `mcp.json`), a Select below 40rem; raw tabs use `RawJsonTab` / the code editor per file.
- [ ] **Step 1–4:** Failing tests (an inherited model shows "Factory default" and the default value; "Use default" removes `model` from the yaml draft; status `"next_start"` renders the Restart button; the stale state renders the reload copy) → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): Configure is a page form over the agent's config files`.

### Task 20: Configure sections: environment, MCP, skills, projects, permissions, persona, spawning

**Files:**
- Modify: `environment-section.tsx` (env literals from `agent.yaml env`, secret names from `agent.yaml secrets`; no `settings.env`), `mcp-section.tsx`, `skills-section.tsx` (own only: Library names + bundled `skills/` read-only rows), `behavior-section.tsx` (→ "Permissions and harness settings"), `config-list.tsx` (delete the "From template" group; one "This agent" group per section in PR 1)
- Create: `projects-section.tsx` (Multi-pick Combobox of registered projects), `persona-section.tsx` (`AGENTS.md` editor; workspace notes never shown), `spawning-section.tsx` ("Off" + "Allow templates…" ("profiles" from PR 2) ghost; Multi-pick Combobox of valid templates with descriptions; missing ones as red rows, never auto-removed)
- Test: `environment-section` / `skills-section.test.tsx`, new tests for the three new sections

**Interfaces:**
- Consumes: `useConfigScope()` actions `setYaml`, `setFile`.
- [ ] **Step 1–4:** Failing tests (adding env `LOG_LEVEL` writes `env.LOG_LEVEL` in the yaml draft; a reserved env name shows `"Reserved by the factory."`; Spawning empty reads "Off"; picking `designer` writes `may_spawn: [designer]`; Persona edits the `AGENTS.md` draft) → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): Configure sections for the agent's own config`.

### Task 21: Create, Edit agent, template editor, agent menu

**Files:**
- Modify: `apps/web/src/features/agents/new-agent-sheet.tsx` (Credential defaults to "Factory default (x)"; error on the field per §13.1 copy; runtime choice only when local is allowed and the actor is human), `edit-agent-sheet.tsx` (drop credential, projects, runtime), `project-grant-picker.tsx` (move use to Configure or delete), `agent-menu.tsx` + `lifecycle.ts` + `api.ts` (delete Reset persona), `features/templates/template-config-tab.tsx` (use `TemplateConfigForm`; no `can_spawn`, env in yaml)
- Test: `new-agent-sheet.test.tsx`, `edit-agent-sheet.test.tsx`, `new-template-form.test.tsx`

- [ ] **Step 1–4:** Failing tests (create submits without a credential when a default exists; the Edit agent sheet has no Credential/Projects/Runtime fields; the agent menu has no Reset persona) → implement → PASS.
- [ ] **Step 5:** Commit `feat(web)!: trim create and edit to identity; drop Reset persona`.

### Task 22: Settings → Factory defaults

**Files:**
- Modify: `apps/web/src/features/settings/factory-section.tsx`, `features/settings/api.ts`
- Test: `apps/web/src/features/settings/factory-section.test.tsx` (create)

- [ ] **Step 1–4:** Failing tests (the "Defaults for agents" group renders Model, Effort, Runtime, Image, Default credential with the help copy; Runtime note "Applies to new agents only."; a refused clear shows "In use by 3 agents." and lists them; `?default=model` scrolls to and tints Model) → implement → PASS.
- [ ] **Step 5:** Commit `feat(web): factory defaults for agents`.

## Phase I — Docs

### Task 23: Repo docs and the smoke check

**Files:**
- Modify: `README.md`, `AGENTS.md`, `DESIGN.md` (the "Configuration lists" From-template wording → "This agent" only for PR 1; "Page forms" multi-file note), `apps/server/scripts/smoke-docker.ts`

- [ ] **Step 1:** Replace overlay/template-link wording in `README.md` and `AGENTS.md` with the `agents/<ref>/{config,workspace}` layout, factory defaults and `may_spawn`.
- [ ] **Step 2:** Add a smoke step after step 1 in `smoke-docker.ts`: `"1b. config/ is not visible in the container"`: `exec(["sh","-c","test ! -e <agents/ref/config> && test ! -e <agents/ref/config>/AGENTS.md"])` exits 0, and `exec(["ls", "<agents/ref>/workspace"])` succeeds. The in-container check proves something only because the workspace is mounted at its host path: assert that first (`test -d <agents/ref/workspace>` inside the container exits 0). Also assert from `docker inspect <container>` that no mount `Source` is at or under `agents/<ref>/config`. This check must be able to fail: a temporary mutation that mounts `config/` makes it fail (run once by hand, noted in the PR body).
- [ ] **Step 3:** Commit `docs: agent config on disk; smoke check that config/ stays outside the container`.

## Phase J — Close

### Task 27: Humans change an agent's runtime (Or, 2026-11-29; follow-up on #223, done in place, no subagents)

Spec §7.1a. Small: it replaces the "fixed for every actor" rule.

**Files:**
- Modify: `packages/shared/src/agent-policy.ts` (`runtimeChangeIssue` → agent actors only, with the message `Only a human can change the runtime.`; the I7 frozen-field list includes `runtime`), `apps/server/src/agents/config-validate.ts` (call it only when `actor.kind === "agent"`; for a human, a change to `local` is refused when the factory doesn't allow local, with the existing local-not-allowed copy), the Configure run-settings section (the Runtime row: ghost "Change" → Docker | Local for humans, read-only for agents and for spawned agents), `config-changes.ts` (the change line `runtime: docker → local` comes from the existing describe).
- Test: `agent-policy.test.ts`, `config-validate.test.ts`, `config-service.db.test.ts`, the restart-safety test file, the Configure run-settings test.

- [ ] **Step 1: Failing tests, one per path:**
  - a human saves `runtime: local` (local allowed) → written, a `config_changed` event "runtime: docker → local", and a restart request when idle;
  - a human saves `runtime: local` with local not allowed → refused, nothing written;
  - an agent actor (manage_org) saves any runtime change → `Only a human can change the runtime.`, nothing written;
  - restart safety: the change arrives mid-turn → no stop until idle; the next start uses the new runtime and `--resume` with the **same session id**;
  - cleanup of the old process uses the started runtime (from Task 10b's journal), not the file's new value;
  - a spawned agent's runtime can't be changed (read-only config);
  - web: a human sees "Change" on the Runtime row and the footer reads "Restarts @dev when idle."; an agent-actor view and a spawned agent show no control.
- [ ] **Step 2–4:** FAIL → implement → PASS. Run only these test files, then typecheck and lint (no full suite unless the CTO says).
- [ ] **Step 5:** Commit `feat!: humans can change an agent's runtime; it restarts when idle on the same session`.

### Task 28: "Configure" vs "Configuration" copy (designer, 2026-11-29)

- The entry points you press use the verb **Configure**: the header button or link on Chat/Session, the sidebar and ⋯ menu item, the command palette action "Configure @dev", and the aria-label "Configure @dev".
- The page uses the noun **Configuration**: h1 "Configuration" under the agent header strip, document title "Configuration · @dev", and the first tab (before `agent.yaml`, `AGENTS.md`, `settings.json`, `mcp.json`) "Configuration", also in the Select below 40rem.
- Messages pointing to the page use the verb: "Fix it in Configure.", "Add its role in Configure.".
- Never "Configure" as a page title, "Configuration" on a button, "Config", or "Settings" for this page. Sentence case.
- [ ] Update the strings and their tests; commit `fix(web): Configure for entry points, Configuration for the page`.

### Task 24: Whole-branch review

- [ ] **Step 1:** Dispatch a fresh reviewer (superpowers:requesting-code-review) over `git diff spec/profiles-and-kits...HEAD` with the spec §17 row 1, the Global Constraints and the Review Focus list. Ask specifically: any surviving overlay/template-link/`can_spawn`/`agent_project_grants` code or compatibility branch; any path where an agent actor can change `runtime`, `image`, `permission_mode`, remove a deny rule, or reach `config/` from a container.
- [ ] **Step 2:** Fix every confirmed finding in its own commit.

### Task 25: Verification

- [ ] **Step 1:** `pnpm typecheck` → no errors.
- [ ] **Step 2:** `pnpm lint` → no errors.
- [ ] **Step 3:** `pnpm test` — **once**, the full suite → all pass. Record the totals.
- [ ] **Step 4:** `pnpm build` → succeeds.
- [ ] **Step 5:** Real container: `pnpm compose up -d`, then `pnpm smoke:docker` → step "1b. config/ is not visible in the container" ✔ (done-when 1). Record the output (redacted by the script).
- [ ] **Step 6:** Confirm Task 15's file passed in Step 3 (restart-safety done-when).

### Task 26: PR body

- [ ] **Step 1:** Write `/tmp/pr-kits-1.md` (outside the repo; never committed):
  - Title: `feat!: agent config on disk (kits PR 1)`
  - Summary of §17 row 1; "Stacked on #222 (spec)".
  - Done-whens as checked boxes, each with the test or smoke step that proves it.
  - **Reset step:** drop the database and delete `FACTORY_HOME/agents`.
  - Breaking changes: the overlay, Reset persona, `can_spawn`, PATCH credential/projects/runtime, `update_agent.config` are gone.
  - Verification totals from Task 25.
  - **Its own section, "Restart durability (Task 15b)"** (CTO): the spike's finding (a resumed session doesn't continue a cut-off turn without input), the gap it fixes (a Restart now mid-turn silently dropped work), the fix (open-turn record on every stop path, the fixed cut-off notice, the monitors-stopped line, SIGTERM first with descendants reaped), its tests, and a link to `docs/superpowers/reports/2026-11-29-claude-code-mid-turn-durability.md`. Note that it fixes shared runtime plumbing and lives in this PR by the CTO's call.
  - Done (moved from open questions): humans can change an agent's runtime, agents can't; it restarts when idle on the same session (Task 27). Also the smoke mutation check run by hand (Task 23).
  - Ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] **Step 2:** Report the path and the head SHA. Don't open the PR.
