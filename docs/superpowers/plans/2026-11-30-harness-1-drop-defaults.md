# Harness PR 1: Drop Factory Defaults — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No factory defaults remain. Every persistent agent carries its own `credential` in `agent.yaml`. An unset `model`/`effort` means Claude Code's own default, an unset `image` means the server's `FACTORY_DEFAULT_IMAGE`, and an unset runtime at create means `docker`. The warm window stays a factory operating setting with a per-agent override.

**Architecture:** The run-settings chain (`resolveRunSettings`, `RunDefaults`, the `sources` map, `defaultsChanged`) is deleted. `ConfigResolver.effective` reads the agent's own yaml and fills in only two deployment values: the image (`config.defaultImage`) and the warm window (`FactorySettings.warmWindowMinutes()`). A persistent agent's credential is now required: the validator enforces it at write and the resolver at start. A human's credential change goes through today's one restart rule. The factory settings row keeps only its operating keys (warm window, debounce, loop guard).

**Tech Stack:** TypeScript, Fastify, Drizzle/Postgres, Zod (`@open-factory/shared`), React 19 + TanStack Router/Query (`apps/web`), Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-11-30-harness-pluggable-design.md`, §7 and the §20.2 row "1. Drop factory defaults". Also §21.4: Or decided on 2026-11-30 that a human may change an agent's credential and that the change applies with a restart. The base is `files/2-web`; branch `harness/1-drop-defaults` off it.

## Global Constraints

- **No backward compatibility (ADR 0028):** no shims, no fallbacks for the old keys, no data migration. `factory_settings.settings` is jsonb, so no schema migration is needed: unknown stored keys are ignored on read (`readFactorySettingsValues` reads key by key), and PATCH refuses them (strict).
- **Reset step (PR body):** drop the database and delete `FACTORY_HOME/agents`. Every persistent agent then needs `credential:` in its `agent.yaml` (agents are recreated by hand).
- **No harness concept in this PR.** It arrives in PR 2. Copy says **"Claude Code default"** wherever the harness default is meant.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`, **no Co-Authored-By trailer**, one commit per task.
- **Exact copy:**
  - Create, more than one credential and none picked (field `credential`): `Pick a credential: there are N (a, b, c).` The names are sorted, all of them.
  - Create with no credential at all (field `credential`): `Add a credential in Settings → Credentials first.`
  - Start of a persistent agent whose `agent.yaml` names no credential: `No credential: pick one in Configure.` (fix `config`).
  - Validator, a persistent agent's `agent.yaml` without `credential` (path `credential`): `Pick a credential.`
  - Validator, an agent actor changing an existing agent's credential (path `credential`): `credential can only be changed by a human.` (the rule-3 wording of `agentPolicyIssues`).
  - Configure / details placeholder for unset model and effort: `Claude Code default` (`RUN_SETTINGS_COPY.claudeDefault`, which exists).
  - Configure image placeholder when unset: the server image's value, from `effective.values.image`. A profile (no `effective`) shows `Server image`.
  - Warm window inherited row link text: `Factory setting` (replaces "Factory default"), linking to `/settings/factory` with no search.
- **Kept, unchanged:** `allowLocalRuntime`, the warm window / debounce / loop-guard settings and their live re-arming (`settingsChanged`), the credential "in use" refusal (now: named in an `agent.yaml`), rotation restarting users, and spawned agents following their spawner's credential live.
- **Run only the tests named in each task** (`pnpm vitest run <path>`). Run `pnpm test` once, in Task 10. One heavy job at a time (7.6 GB host). The test Postgres is `postgres:18` on port 5445 (`DATABASE_URL=postgres://…@localhost:5445/…`), never :5432.

## Review Focus

1. **A hand-edited persistent `agent.yaml` with no `credential`.** Expected: the start fails with `No credential: pick one in Configure.` and no restart loop (an errored start isn't retried in a loop). Configure loads, and the Credential row shows the validator issue. Test in Task 3 (resolver) and Task 6 (getConfig issue).
2. **A database that still holds `defaultModel`/`defaultCredential` keys** (not reset). Expected: boot works and the keys are ignored. `PATCH {defaultModel: …}` → 400 `invalid_settings`. Test in Task 2.
3. **Deleting a credential used only through a spawner** (a live spawned child follows its spawner). Expected: 409 `credential_in_use`, naming the spawner. Test in Task 5.
4. **A manage_org agent changing another agent's credential** through `write_agent_file`. Expected: refused with `credential can only be changed by a human.` A human's change on Configure restarts the agent **when idle, never mid-turn**, resumes the same session, and the change line reads `credential: a → b`. Test in Task 6 (validator) and Task 4 (restart).
5. **`create_agent` over MCP with no `credential`:** with exactly one credential, it's written into `agent.yaml` and the agent starts; with two, it's refused with the list; with zero, it's refused. Test in Task 5.

## File map

| Area | Files |
|---|---|
| Shared | `packages/shared/src/settings.ts` (factory settings schemas), `agent-config.ts` (delete `RunSettingKey`, `resolveRunSettings`), `agents.ts` (`AgentSummary.model/effort/credential`, `agentConfigResponse.effective`, delete `resolvedValueSchema`), `org-tools.ts` (`create_agent` description), `index.ts` exports |
| Server settings | `apps/server/src/settings/factory-settings.ts`, `routes/settings.ts` |
| Server config | `agents/config-resolver.ts`, delete `agents/run-settings.ts`, `agents/config-changes.ts`, `agents/config-read-model.ts`, `agents/config-validate.ts`, `agents/config-service.ts`, `agents/agent-service.ts`, `agents/policy-inputs.ts`, `spawning/spawn-service.ts`, `credentials/credential-service.ts`, `mcp/tools/org-tools.ts`, `agents/agent-runtime.ts:4121`, `app.ts` |
| Server test support | `test/helpers.ts`, `agents/testing/agent-service-harness.ts`, `profiles/testing/profile-harness.ts`, `kits/testing/kit-harness.ts`, `kits/testing/fake-kits.ts` |
| Web | `features/settings/factory-section.tsx`, delete `features/settings/defaults-group.tsx`, `routes/_app/settings.factory.tsx`, `features/config/run-settings-section.tsx`, `features/config/messages.ts`, `features/agents/{use-create-agent-state.ts,agent-form-state.ts,create-agent-form.tsx}`, `features/session/agent-details.tsx`, `features/profiles/profile-config-tab.tsx`, `features/palette/rank.ts`, `test/agent-screens-fixtures.ts` |
| Docs | `README.md`, `AGENTS.md` (the "run settings … follow the factory defaults" sentence) |

---

### Task 1: Shared schemas lose the defaults

**Files:**
- Modify: `packages/shared/src/settings.ts:94-185`, `packages/shared/src/agent-config.ts:59-110`, `packages/shared/src/agents.ts:66-71,85-104,327-342`, `packages/shared/src/index.ts`
- Test: `packages/shared/src/settings.test.ts` (create if absent), `packages/shared/src/agent-config.test.ts`

**Interfaces:**
- Produces:
  - `factorySettingsValuesSchema` with only `warmWindowMinutes`, `memberUpdateDebounceSeconds`, `loopGuardMessages`, `loopGuardWindowMinutes`;
  - `FactorySettingsValues` (same four);
  - `factorySettingsSchema` = those + `allowLocalRuntime`, `updatedAt`, `updatedBy`;
  - `patchFactorySettingsSchema` (strict, the four optional);
  - `AgentSummary.model: string | null`, `AgentSummary.effort: string | null` (the agent's own, null = Claude Code default), `AgentSummary.credential: string | null` (own, or the spawner's for a spawned agent);
  - `agentConfigResponseSchema.effective: { values: { model?, effort?, image: string, warmWindowMinutes: number, credential: string, runtime }, sources: { warmWindowMinutes: "agent" | "factory" } } | null`.
- Deleted: `INHERITED_DEFAULTS`, `InheritedDefault`, `defaultInheritorSchema`, `DefaultInheritor`, `RunSettingKey`, `resolveRunSettings`, `resolvedValueSchema`, `ResolvedValue`.

- [ ] **Step 1: Write the failing tests**

```ts
test("patching a removed default is refused", () => {
  for (const k of ["defaultModel", "defaultEffort", "defaultRuntime", "defaultImage", "defaultCredential"])
    expect(patchFactorySettingsSchema.safeParse({ [k]: "x" }).success).toBe(false);
});
test("a stored row with old default keys reads as the four operating settings", () => {
  expect(readFactorySettingsValues({ warmWindowMinutes: 90, defaultModel: "opus", defaultCredential: "k" }))
    .toEqual({ warmWindowMinutes: 90, memberUpdateDebounceSeconds: 30, loopGuardMessages: 10, loopGuardWindowMinutes: 10 });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `pnpm vitest run packages/shared/src/settings.test.ts`. Expected: FAIL (the default keys are still accepted and returned).

- [ ] **Step 3: Implement.** Delete the fields and types listed above, simplify `readFactorySettingsValues` (no `optional` helper), and change the `AgentSummary` and `effective` shapes. Remove the deleted names from `index.ts`. Fix every compile error in `packages/shared` only. Server and web compile errors are fixed by Tasks 2–9, so `pnpm -r typecheck` is expected to fail until Task 9.

- [ ] **Step 4: Run them and see them pass.** Same command. Expected: PASS.

- [ ] **Step 5: Commit** `refactor(shared)!: factory settings hold operating settings only; run-settings chain types removed`

### Task 2: Factory settings service and route

**Files:**
- Modify: `apps/server/src/settings/factory-settings.ts`, `apps/server/src/routes/settings.ts`
- Test: `apps/server/src/routes/settings.test.ts`, `apps/server/src/settings/factory-settings.test.ts`, `apps/server/src/settings/settings-live.app.test.ts`

**Interfaces:**
- Produces: `FactorySettings.load(db, log?)` (no read-model parameter); `get()`, `warmWindowMinutes()`, `memberUpdateDebounceMs()`, `loopGuardMessages()`, `loopGuardWindowMs()`, `update(patch, userId)`, `onChange(fn)`. `applyFactorySettings(app, patch, user)` keeps its signature and no longer calls `configChanges.defaultsChanged`.
- Deleted: `inheritors()`, `assertClearable`, the route's credential-exists and default-runtime checks.

- [ ] **Step 1: Write the failing tests** (route test, real Postgres via `makeTestApp`)
  - `"PATCH with a removed default key is refused with 400 invalid_settings"`: body `{ defaultCredential: "k" }` → 400, `code: "invalid_settings"`, `fields.defaultCredential` set.
  - `"GET returns only the operating settings"`: the body's keys are exactly `warmWindowMinutes, memberUpdateDebounceSeconds, loopGuardMessages, loopGuardWindowMinutes, allowLocalRuntime, updatedAt, updatedBy`.
  - Delete the tests of default inheritors, the credential-clear refusal and default-runtime local refusal (tombstones are not kept).
- [ ] **Step 2: Run and see them fail:** `pnpm vitest run apps/server/src/routes/settings.test.ts`.
- [ ] **Step 3: Implement** the deletions and the narrowed `dto()`. Keep `settings-live.app.test.ts`'s warm-window test (the runtimes re-arm on change); delete its defaults tests.
- [ ] **Step 4: Run** the three test files. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(server)!: Settings → Factory loses the agent defaults`

### Task 3: Resolver without the chain

**Files:**
- Modify: `apps/server/src/agents/config-resolver.ts:50-110,150-160,212-282`
- Delete: `apps/server/src/agents/run-settings.ts`
- Test: `apps/server/src/agents/config-resolver.test.ts`

**Interfaces:**
- Consumes: Task 1's types.
- Produces:
  - `ConfigResolver` deps: replace `runDefaults: () => RunDefaults` with `serverImage: string` and `warmWindowMinutes: () => number`;
  - `Effective.sources: { warmWindowMinutes: "agent" | "factory" }`;
  - `AgentRunConfig = AgentYaml & { image: string; warmWindowMinutes: number; credential: string }` (unchanged shape);
  - the start error `noCredential()` with message `No credential: pick one in Configure.` and fix `"config"`.

- [ ] **Step 1: Write the failing tests**
  - `"an agent with no model or effort resolves with neither set"`: `effective(a).config.model` and `.effort` are undefined, and `doc.yaml` has no `model`/`effort` key.
  - `"an unset image resolves to the server image"`: equals the dep's `serverImage`.
  - `"an unset warm window follows the factory setting live"`: change the dep's return value between two `effective` calls; the result follows, and `sources.warmWindowMinutes` is `"factory"`. Set in yaml → `"agent"`.
  - `"a persistent agent without a credential fails its start"`: rejects with `AgentStartError` and the exact message.
  - `"a spawned agent takes its spawner's credential"`: kept from today (adapt it to the new deps).
- [ ] **Step 2: Run and see them fail:** `pnpm vitest run apps/server/src/agents/config-resolver.test.ts`.
- [ ] **Step 3: Implement.** In `effective`: `image = yaml.image ?? serverImage`, `warmWindowMinutes = yaml.warmWindowMinutes ?? warmWindowMinutes()`, credential = own (persistent) or the spawner's `config.credential` (spawned). Fill `doc.yaml.image` and `warm_window_minutes` as today, and `model`/`effort` only when the yaml sets them. Delete `run-settings.ts` and its imports.
- [ ] **Step 4: Run** the test file. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(server)!: the resolver reads the agent's own run settings; no factory defaults`

### Task 4: Config changes without `defaultsChanged`; the credential restart

**Files:**
- Modify: `apps/server/src/agents/config-changes.ts:50-90,165-200,265-295`, `apps/server/src/agents/agent-runtime.ts:4121`
- Test: `apps/server/src/agents/config-changes.flow.test.ts`, `apps/server/src/agents/agent-runtime.settings-live.test.ts`

**Interfaces:**
- Deleted: `RESTARTING_DEFAULTS`, `underDefaults`, `defaultsChanged`, and the `runDefaults` dep.
- Consumes: `Effective.sources.warmWindowMinutes` (Task 3). The `agent-runtime.ts:4121` read is unchanged in meaning.

- [ ] **Step 1: Write the failing test** `"a human's credential change restarts the agent when idle with the change line"` (flow test, fake Claude): save `credential: b` over `credential: a` as a human while a turn is open. The process isn't restarted until `turn_end`. Then it restarts once, resumes the same `session_id`, and the config notice reads `credential: a → b`.
- [ ] **Step 2: Run** it. Expected: FAIL only if the existing restart rule misses the credential. If it passes at once, the behaviour already holds: break it once (drop `credential` from the compared doc) to see it fail for the right reason, then restore.
- [ ] **Step 3: Implement** the deletions. Delete the defaults-restart tests in `agent-runtime.settings-live.test.ts`, and keep its warm-window re-arm tests.
- [ ] **Step 4: Run** both test files. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(server)!: no factory-default restarts; a credential change restarts when idle`

### Task 5: Credential "in use", create, org tools, runtime at create and spawn

**Files:**
- Modify:
  - `apps/server/src/agents/config-read-model.ts` (`usesCredential(name)`; delete `inheritors()`);
  - `apps/server/src/credentials/credential-service.ts:28-50,270-285`;
  - `apps/server/src/agents/agent-service.ts:105-110,218-223,385-425,486-498,625-645`;
  - `apps/server/src/agents/policy-inputs.ts`;
  - `apps/server/src/spawning/spawn-service.ts:100,192`;
  - `apps/server/src/mcp/tools/org-tools.ts:60-65,150-170,600-625`;
  - `packages/shared/src/org-tools.ts:27-53`.
- Test: `apps/server/src/credentials/credential-service.test.ts`, `apps/server/src/agents/agent-service.test.ts` (create), `apps/server/src/mcp/tools/org-tools.db.test.ts:483-535`, `apps/server/src/agents/policy-inputs.test.ts` (if present, else in `agent-service.test.ts`)

**Interfaces:**
- Produces:
  - `usesCredential(name: string) => (y: AgentYaml) => boolean` (`y.credential === name`);
  - `resolveProfileRuntime(named: unknown): "docker" | "local" | null` (no default parameter: unnamed → `"docker"`);
  - `PolicyInputs({ db })`;
  - `AgentService` deps without `runDefaults`/`defaultRuntime`;
  - `CredentialService` deps without `defaultCredential`;
  - `org-tools` deps without `defaultCredential`.
- Deleted: `FACTORY_DEFAULT_LOCAL_REFUSAL`, `NO_CREDENTIAL`'s old text, the `credential_default` refusal, and `list_org_resources`' `default: true`.

- [ ] **Step 1: Write the failing tests**
  - `test.each` over create without `credential`: zero credentials → `FieldError("credential", "Add a credential in Settings → Credentials first.")`; one (`solo`) → 201 and `agent.yaml` contains `credential: solo`; two (`b`, `a`) → `FieldError("credential", "Pick a credential: there are 2 (a, b).")`.
  - `"create from a profile that names no runtime writes docker"`.
  - `"a credential used only through a spawner can't be deleted"`: 409 `credential_in_use`, `usedBy` names the spawner.
  - `"a credential nobody names is deleted"`: 204, and no `credential_default` refusal exists any more.
  - `"list_org_resources lists credentials by name and kind only"`: no `default` key on any entry.
  - The summary: an agent with no `model` has `model: null`; a spawned agent's `credential` is its spawner's.
- [ ] **Step 2: Run** the four test files. Expected: FAIL.
- [ ] **Step 3: Implement.** `createCredential(picked)`: pick (must exist) → else the only one → else the two refusals above. `NO_CREDENTIAL` becomes a function of the sorted names. Runtime at create: body → profile → `"docker"`. Spawn: the profile's runtime → `"docker"`. Rewrite the `create_agent` description's credential sentence: "Optional when the factory has exactly one credential; otherwise required."
- [ ] **Step 4: Run** the same files. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(server)!: credentials are named per agent; no default credential, runtime or model`

### Task 6: The validator requires and freezes the credential

**Files:**
- Modify: `apps/server/src/agents/config-validate.ts:76-215`
- Test: `apps/server/src/agents/config-validate.test.ts`

**Interfaces:**
- Consumes: `ConfigWrite`, which gains a required `persistent: boolean`. Spawn doesn't call the validator (checked), but `config-service.ts:203` (`getConfig`'s display issues) runs it on spawned agents too, whose `agent.yaml` has no credential by design. The callers pass:
  - `config-service.ts:203`: `row.kind === "persistent"`;
  - `config-service.ts:485` (a write; spawned agents are read-only): `true`;
  - `agent-service.ts:679` (create): `true`;
  - `profile-index.ts:615`: `false` (a profile has no credential).
- Produces: two issues:
  - `{ file: "agent.yaml", path: "credential", message: "Pick a credential." }` when `target === "agent"`, `persistent` is true, and `after.yaml.credential` is absent;
  - `{ file: "agent.yaml", path: "credential", message: "credential can only be changed by a human." }` when `actor.kind === "agent"`, `before !== null` and the credential differs.

- [ ] **Step 1: Write the failing tests**: one for each issue. Also: a human changing the credential gets no issue; an agent actor creating (before null) with a credential gets no issue; and a spawned agent's doc (`persistent: false`) without a credential gets no issue.
- [ ] **Step 2: Run:** `pnpm vitest run apps/server/src/agents/config-validate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both checks in step 4 ("References") and step 6 ("An agent actor") of `validateConfigWrite`. `getConfig`'s issues come from the same validator, so Configure shows the missing credential (Review Focus 1). Add that assertion to `config-service.test.ts`: a hand-written `agent.yaml` without a credential reads back with the `credential` issue.
- [ ] **Step 4: Run** both test files. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): a persistent agent's credential is required and only a human changes it`

### Task 7: Wiring and test support

**Files:**
- Modify: `apps/server/src/app.ts` (lines 25, 244-245, 279, 305, 316, 326-327, 346-349, 380, 431-432, 461, 536, 722); `apps/server/src/agents/config-service.ts:217-229`; `apps/server/src/test/helpers.ts:52,93-94,158`; `agents/testing/agent-service-harness.ts:40,88-95`; `profiles/testing/profile-harness.ts:34`; `kits/testing/kit-harness.ts:42`; `kits/testing/fake-kits.ts:69`

**Interfaces:**
- Consumes: Tasks 2–6.
- Produces: test apps whose fixtures set an explicit `credential:` on every persistent agent they create (`helpers.ts` creates one credential, so the only-one rule fills it, which is the behaviour under test in Task 5).

- [ ] **Step 1:** `pnpm --filter @open-factory/server typecheck`. Expected: errors only at the listed lines.
- [ ] **Step 2: Fix the wiring.** Pass `serverImage: config.defaultImage` and `warmWindowMinutes: settings.warmWindowMinutes` to the resolver, and drop every `runDefaults`/`defaultRuntime`/`defaultCredential` dep. `config-service.ts` returns `sources: { warmWindowMinutes }`.
- [ ] **Step 3:** run the server tests of the touched directories: `pnpm vitest run apps/server/src/agents apps/server/src/settings apps/server/src/credentials apps/server/src/spawning apps/server/src/mcp`. Expected: PASS. Fix fixtures that relied on a factory default by giving them `credential:`.
- [ ] **Step 4: Commit** `refactor(server): wire the resolver to the server image and the warm window`

### Task 8: Web — Settings → Factory and Configure run settings

Use vercel-react-best-practices and vercel-composition-patterns: no boolean prop proliferation, so delete the inherit/override machinery rather than adding a mode prop.

**Files:**
- Modify: `apps/web/src/features/settings/factory-section.tsx` (delete `FACTORY_ARRIVALS`, the "Defaults for agents" fieldset and its state; keep the operating settings form); `apps/web/src/routes/_app/settings.factory.tsx` (drop the `default` search param: `validateSearch` returns `{}`, so an old `?default=model` link lands on the page with the param dropped); `apps/web/src/features/palette/rank.ts:128`; `apps/web/src/features/settings/api.ts:122-127`; `apps/web/src/features/config/run-settings-section.tsx`; `apps/web/src/features/config/messages.ts:192-201`; `apps/web/src/features/profiles/profile-config-tab.tsx:53`; `apps/web/src/test/agent-screens-fixtures.ts:84-110`
- Delete: `apps/web/src/features/settings/defaults-group.tsx`
- Test: `apps/web/src/features/settings/factory-section.test.tsx`, `apps/web/src/features/config/run-settings-section.test.tsx`, `apps/web/src/test/agent-config-page.test.tsx`

**Interfaces:**
- Consumes: `FactorySettingsDto` (Task 1); `effective.values.image` and `effective.sources.warmWindowMinutes`.
- Produces in `run-settings-section.tsx`:
  - **Model, Effort and Image** are always their editors (`ModelField`, `EffortField`, `ImageField`). The placeholder is `Claude Code default` for model and effort, and `effective?.values.image ?? "Server image"` for image. Clearing removes the key. There is no Override, "Set here", "Use default" or "Factory default" link on these rows.
  - **Credential** (agent only) is always its `Select`. A human edits it; an agent actor and a spawned agent see it read-only (`StaticValue`). The page's existing footer shows `Restarts @x when idle.` on change, with no new copy.
  - **Warm window** keeps today's inherited/override pattern. The inherited row's link reads `Factory setting` and goes to `/settings/factory`.
  - `DEFAULT_OF`, `inherited()`'s factory lookups and the `factorySettingsQueryOptions` read for defaults are removed; the warm window's inherited value reads `factory.warmWindowMinutes`.

- [ ] **Step 1: Write the failing tests** (jsdom; roles, names, text):
  - `"Settings → Factory shows no agent defaults"`: no group named "Defaults for agents"; fields named Warm window, Member update debounce and the loop guard pair are present.
  - `"an unset model reads Claude Code default"`: the Model textbox is empty, with placeholder `Claude Code default`, and there's no link named `Factory default for model`.
  - `"clearing the model removes the key"`: type, clear, save; the PUT body's agent.yaml has no `model`.
  - `"a human changes the credential and the footer says it restarts when idle"`: pick `b`; the footer text contains `Restarts @dev when idle.`
  - `"an agent actor sees the credential read-only"`.
  - `"an old ?default=model link lands on Settings → Factory"`: render route `/settings/factory?default=model`; the Factory heading is visible and no error is shown.
- [ ] **Step 2: Run:** `pnpm vitest run apps/web/src/features/settings apps/web/src/features/config apps/web/src/test/agent-config-page.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement** the changes above. Delete the tests of the defaults group, arrivals and "Use default" on model, effort, image and credential.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(web)!: no factory defaults in Settings or Configure`

### Task 9: Web — Create and agent details

**Files:**
- Modify: `apps/web/src/features/agents/use-create-agent-state.ts:152-235,395-405`, `agent-form-state.ts:110-140`, `create-agent-form.tsx:325-370,455-470`, `new-agent-sheet.tsx:11,38`, `apps/web/src/features/session/agent-details.tsx:488-560`, `apps/web/src/routes/_app.tsx:132` (the invalidation of factory defaults on `settings_changed`; keep the settings query invalidation)
- Test: `apps/web/src/features/agents/create-agent-form.test.tsx` (or the existing create tests), `apps/web/src/features/agents/agent-form-state.test.ts`, `apps/web/src/test/agent-details.test.tsx`

**Interfaces:**
- Produces:
  - `moreSummary(d, { credentials })`. Runtime reads `d.runtime ?? "docker"`. The credential reads, in order: `Credential <picked>`; `No credential yet` (none); `Credential <only>` (one); `Pick a credential` (several, none picked).
  - Create's Credential `Select` has no "Factory default" item. The only credential is preselected into the draft when the list loads and the draft has none.
  - `credentialUsable = Boolean(eff.credential) || credentialNames.length === 1`.
  - Agent details: Model/Effort show the value or `Claude Code default` (from `AgentSummary.model: string | null`).

- [ ] **Step 1: Write the failing tests:**
  - `moreSummary` `test.each`: the four credential cases above, and runtime `Docker` when unset.
  - `"with exactly one credential it is preselected and Create sends it"`: the POST body has `credential: "solo"`.
  - `"with two credentials Create needs a pick"`: submit shows `Choose a credential.` on the field (the existing `FIELD_MSG.chooseCredential` client copy) and opens More.
  - `"agent details read Claude Code default for an unset model"`.
- [ ] **Step 2: Run** the three test files. Expected: FAIL.
- [ ] **Step 3: Implement** the changes. Remove every `defaultCredential`/`defaultRuntime` read from `factorySettingsQueryOptions` in these files.
- [ ] **Step 4: Run.** Expected: PASS. Then `pnpm -r typecheck`. Expected: clean.
- [ ] **Step 5: Commit** `refactor(web)!: Create picks a credential; no default credential or runtime`

### Task 10: Docs and the full check

**Files:**
- Modify: `README.md` (every "factory default"/"Settings → Factory" sentence about model, effort, credential, runtime or image: unset model/effort is Claude Code's default, the credential is per agent and required, image unset is `FACTORY_DEFAULT_IMAGE`); `AGENTS.md` ("run settings the agent doesn't set follow the factory defaults" → "an unset model or effort is the harness's own default; every agent names its credential")

- [ ] **Step 1:** `grep -rn -i "factory default\|Settings → Factory" README.md AGENTS.md apps packages --include='*.md' --include='*.ts' --include='*.tsx' | grep -v node_modules`. Expected after the edits: only the warm window, debounce and loop-guard mentions remain.
- [ ] **Step 2:** `pnpm lint && pnpm -r typecheck`. Expected: clean.
- [ ] **Step 3:** `pnpm test` (the full suite, once, nothing else heavy running). Expected: PASS.
- [ ] **Step 4: Commit** `docs: no factory defaults for agents`

PR body (from `.github/pull_request_template.md`): title `refactor!: drop factory defaults`. Include the reset step (drop the DB, delete `FACTORY_HOME/agents`, recreate agents with `credential:`), and link the spec §7.
