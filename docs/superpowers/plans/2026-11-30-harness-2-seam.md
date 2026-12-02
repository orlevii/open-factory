# Harness PR 2: The Harness Seam (Claude Code only) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything Claude-specific sits behind one harness adapter, looked up per agent from a registry. Agents and profiles carry a fixed `harness: claude`. Spawning gives a child exactly its profile's permissions. Claude Code behaves exactly as before, proven by Session-view parity goldens recorded first.

**Architecture:**
- `packages/shared/src/harnesses/` holds what web and server share: ids, labels, capability flags, credential kinds, efforts and the pure `loosens` policy.
- `packages/harness` keeps the Claude driver, now behind a neutral `AgentRuntimeSpec` (`bin`, `harness` launch options, `harnessVersion`).
- `apps/server/src/harnesses/` holds the server half of each adapter (workspace files, credential delivery and verification, models, context file, resume classification) and the `HarnessRegistry` that `app.ts` builds once. `AgentRuntime`, `Workspace`, the credential service, sign-in and the Docker transport ask the agent's adapter and never branch on a harness id.
- The spawn-time permission inheritance (deny union, the bypass refusal, `spawnerHolds`' mode and deny parts) is deleted.
- No event schema changes in this PR: PR 3 changes the events, against the goldens recorded in Task 1.

**Tech Stack:** TypeScript, Zod (`@open-factory/shared`), Fastify, Drizzle/Postgres, Vitest (server tests on a real Postgres), React 19 + Testing Library, Biome.

**Spec:** `docs/superpowers/specs/2026-11-30-harness-pluggable-design.md`: §6, §8.1–8.2 (data only), §9.1–9.3, §12.7, §15, §16 (`harness` key), §17.0/§17.1/§17.2 (the one-harness read-only lines), §18.2 and the PR 2 row of §20.2. This plan stacks on PR 1 (`2026-11-30-harness-1-defaults.md`), so factory defaults are already gone.

## Global Constraints

- **No backward compatibility (ADR 0028):** `claudeBin`, `claudeCodeVersion` (on `HarnessProcess`), `agent_commands.claude_code_version`, `RuntimeJournal.claude`, `CLAUDE_PID_FILE`, `CLAUDE_WRAPPER`, `CLAUDE_COMM`, `LABEL_CLAUDE_CODE_VERSION`, `deps.harnessDriver`, `DenyRules`, `readDenyRules`, `stricterMode`, `inheritedDeny` and `buildClaudeMd` are renamed or deleted, never aliased. Schema changes ship as the generated migration only (`pnpm db:generate`).
- **Event schemas don't change here.** `session_started.claudeCodeVersion` and `container.claudeCodeVersion` keep their names until PR 3. Internal fields map to them at the edge.
- **Only `claude` exists.** `HarnessId = "claude"` (a one-member union). PR 4 adds `"codex"`. Nothing in this PR may assume one harness outside the registry: every lookup goes through `registry.get(agent.harness)`.
- **No `if (harness === …)` outside `apps/server/src/harnesses/**`, `packages/harness/src/claude/**` and `packages/shared/src/harnesses/**`.** Task 12 greps for it.
- **Name collision:** `capabilities` already means the kits' effective capabilities (`packages/shared/src/capabilities.ts`, `AgentDetail.capabilities`). Harness feature flags are always `HarnessCapabilities` / `harnessCapabilities`.
- **Exact copy:**
  - `An agent's harness can't change.` (every actor, humans included)
  - `Claude Code isn't installed on this server.` (template: `${label} isn't installed on this server.`)
  - Harness label: `Claude Code`
  - Configure note: `Fixed at creation.`
  - Read-only lines: `Harness · Claude Code`, `Runtime · Docker`
  - Instruction header: `a team of AI agents and the humans who run them`
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "…"`, **no Co-Authored-By trailer**, one commit per task. Check with `git log -1 --format='%an <%ae>%n%B'`.
- **Tests:** AGENTS.md's standards (behaviour, failure cases, no existence-only tests). Run what each task names with `pnpm vitest run <paths>`. Server tests need `DATABASE_URL` on the test Postgres (postgres:18, port 5445, never :5432). Run one heavy job at a time (7.6 GB host).
- **Reset step (PR description):** drop the DB; existing `agent.yaml`/`profile.yaml` need `harness: claude` added by hand, or recreate them.

## Review Focus

1. **An `agent.yaml` or `profile.yaml` with no `harness` key** (every file written before this PR). Expected: the start fails with the config error naming `harness` and pointing at Configure; the profile shows as invalid in Profiles; nothing crashes. Test in Task 2.
2. **A human saves Configure's raw `agent.yaml` with `harness` edited** (or removed). Expected: refused with `An agent's harness can't change.`, the same as for an agent actor; the file is untouched. Test in Task 2.
3. **An `auto` lead with deny rules spawns a `bypass` profile, then gains another deny rule.** Expected: the child runs `bypass` with only its profile's rules, and the later edit does not restart the child (a credential change still does). Test in Task 9.
4. **The host has no `claude` binary at boot** (`FACTORY_CLAUDE_BIN` points nowhere). Expected: `GET /api/harnesses` reports it not installed, Create refuses with `Claude Code isn't installed on this server.`, and the server still boots. Test in Task 6.
5. **A Docker stop whose pid file names a process that isn't the adapter's binary** (pid reuse). Expected: the transport refuses to signal it, as today with `claude`. Test in Task 10.

## File map

| Area | Files |
|---|---|
| Parity | Create `packages/harness/scripts/parity-inputs.ts`, `apps/web/src/test/parity/inputs/*.json`, `apps/web/src/test/parity/goldens/*.txt`, `apps/web/src/test/parity.test.tsx` |
| Shared | Create `packages/shared/src/harnesses/{index.ts,claude.ts}` (+ tests). Modify `agent-config.ts`, `profiles.ts`, `settings.ts` (credential schemas), `agents.ts` (AgentSummary, create body), `org-tools.ts`, `agent-policy.ts`, `settings-keys.ts`, `models.ts` (moves), `index.ts` |
| Harness pkg | `src/types.ts`, `src/claude/{driver,args,process}.ts`, `src/transport/{local,types}.ts`, `testing/index.ts`, `testing/fake-claude.mjs` |
| Server | Create `apps/server/src/harnesses/{types.ts,registry.ts,claude/{index,workspace,credentials,verify}.ts}`, `routes/harnesses.ts`. Modify `app.ts`, `config.ts`, `agents/{agent-runtime,runtimes,runtime-spec,start,agent-service,config-validate,config-changes,event-store,resume-failure,profile-copy}.ts`, `agents/testing/{fake-driver,runtime-harness}.ts`, `workspace/{workspace,settings,claude-md→instructions}.ts`, `spawning/{inherit,spawn-service}.ts`, `credentials/{verify,credential-service}.ts`, `credentials/sign-in/host-pty.ts`, `runtime/docker/{exec-transport,containers}.ts`, `runtime/docker/testing/fake-docker.ts`, `runtime/local/journal.ts`, `mcp/tools/org-tools.ts` |
| DB | `packages/db/src/schema/{agents,factory}.ts`, generated migration |
| Web | `features/agents/{create-agent-form,use-create-agent-state}.tsx/ts`, `features/config/run-settings-section.tsx`, `features/profiles/profile-editor.tsx`, `features/session/{agent-details,crons-popover,compact-popover,composer}.tsx`, `features/settings/credentials-section.tsx`, `test/session-fixtures.ts`, `test/agent-screens-fixtures.ts`; `DESIGN.md` |
| Docs | `README.md` ("Inheritance"), `docs/superpowers/specs/2026-11-28-profiles-and-kits-design.md` §9 table |

---

### Task 1: Claude Code parity goldens (record before anything changes)

**Files:**
- Create: `packages/harness/scripts/parity-inputs.ts`, `apps/web/src/test/parity/inputs/<fixture>.json` (generated, committed), `apps/web/src/test/parity.test.tsx`, `apps/web/src/test/parity/goldens/<fixture>.txt` (generated by the test, committed)
- Modify: root `package.json` (script `parity:inputs`)

**Interfaces:**
- Produces: `pnpm parity:inputs` (maps every top-level `packages/harness/fixtures/*.jsonl` and `fixtures/u3/*.jsonl` through the *current* mapper into `SessionEvent[]` JSON); `parity.test.tsx` (one golden per input). PR 3 re-runs `parity:inputs` with the new mapper and must keep every golden byte-identical, except `retrying` lines.

- [ ] **Step 1: Write `parity-inputs.ts`.** Run with `node --import tsx`. For each fixture: `createMapperState({ resumed: false })`, then `mapLine(line, state, n)` per line, then `flushMapper`. Wrap each event as `{ seq, agentRef: "dev-ref", turnId, at, event }`, where `turnId` = `t<k>` from a `turn_started` up to its `turn_end`, else `null`, and `at` = a fixed `2026-11-18T10:00:00.000Z` plus `seq` seconds. Write sorted JSON (stable key order) so the regeneration diff is meaningful. Skip `*.ndjson` live-only fixtures.
- [ ] **Step 2: Write `parity.test.tsx`.** `test.each(inputs)("the Session view renders %s as recorded", …)`:
  - Mount `SessionView` through `renderApp` with `mockApi` serving the input as `GET /api/agents/<ref>/events?`, using `detail()` from `session-fixtures.ts`.
  - Wait for the last row.
  - Build the transcript: for each `[data-row-wrap]`, one line of the row's accessible text (`textContent` whitespace-collapsed) plus, in brackets, the `aria-label`s of its buttons and status elements.
  - `await expect(transcript).toMatchFileSnapshot(\`parity/goldens/${name}.txt\`)`.
  - No class names, no DOM structure.
- [ ] **Step 3: Generate and inspect.** Run `pnpm parity:inputs && pnpm vitest run apps/web/src/test/parity.test.tsx -u`. Open three goldens (`permission-denied`, `background-bash-start-finish`, `manual-compact`) and check that they read like the Session view: tool rows, the denial line, the compaction marker.
- [ ] **Step 4: Prove it can fail.** Temporarily change the Bash row's label in `features/session/tools/bash.tsx`, run the test (it should FAIL on the Bash goldens), then revert.
- [ ] **Step 5: Commit** inputs, goldens, script and test: `test(web): Claude Code Session view parity goldens`.

### Task 2: The `harness` key, fixed for every actor

**Files:**
- Create: `packages/shared/src/harnesses/index.ts`, `packages/shared/src/harnesses/claude.ts`, `packages/shared/src/harnesses/harnesses.test.ts`
- Modify: `packages/shared/src/agent-config.ts` (`agentYamlSchema`), `packages/shared/src/profiles.ts` (`profileYamlShape`, `profileConfigSchema`), `apps/server/src/agents/config-validate.ts`, `apps/server/src/agents/profile-copy.ts`, `apps/server/src/agents/agent-service.ts` (create writes `harness`), `apps/server/src/spawning/spawn-service.ts` (child yaml copies it), the save-as-profile path (`create_profile from_agent`), `packages/shared/src/agents.ts` (`createAgentBodySchema.harness`), `packages/shared/src/org-tools.ts` (`create_agent.harness`, `create_profile.harness`, both required)
- Test: `apps/server/src/agents/config-validate.test.ts`, `apps/server/src/agents/agent-service.test.ts`, `apps/server/src/mcp/tools/org-tools.db.test.ts`

**Interfaces:**
- Produces:
  - `harnessIdSchema = z.enum(["claude"])` and `type HarnessId`.
  - `HARNESSES: Record<HarnessId, HarnessMeta>` with `HarnessMeta = { id; label: string; capabilities: HarnessCapabilities; runtimes: readonly ("docker"|"local")[]; credentialKinds: readonly string[]; efforts: readonly string[]; configFiles: readonly string[]; yamlKeys: readonly string[] }`.
  - `HarnessCapabilities` is exactly spec §6.2's `Capabilities`. Claude: every boolean `true` except `permissionDenials: true` (it reports them), `midTurnInput: "tool-boundary"` and `selfStartedTurns: true`.
  - `AgentYaml.harness` and `ProfileConfig.harness` are required.
  - `HARNESS_FIXED = "An agent's harness can't change."`

- [ ] **Step 1: Write the failing tests.**
  - `"agent.yaml without harness is refused with the field named"`: `validateConfigWrite` returns an issue whose `path` is `harness`.
  - `test.each(["human","agent"])("a %s can't change an agent's harness")`: `before.yaml.harness="claude"`, `after` without it, or with any other string. Expect an issue with message `HARNESS_FIXED`.
  - `"a profile.yaml without harness is invalid"`.
  - `"create writes harness: claude into agent.yaml"`.
  - `"spawn copies the profile's harness into the child's agent.yaml"`.
  - `"create_agent without harness is refused"`.
- [ ] **Step 2: Run them** (`pnpm vitest run packages/shared apps/server/src/agents/config-validate.test.ts apps/server/src/agents/agent-service.test.ts`). Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The schemas gain `harness: harnessIdSchema`.
  - `validateConfigWrite` refuses a changed `harness` when `before` exists, for any actor (a new step after the schema step), and refuses yaml keys outside the neutral set plus `HARNESSES[h].yamlKeys` (Claude: `permission_mode`).
  - Create, spawn and save-as-profile copy `harness` verbatim.
- [ ] **Step 4: Run** the tests. Expected: PASS. Then run `pnpm vitest run apps/server/src/spawning apps/server/src/mcp/tools` to catch fixtures needing `harness: claude` (update the test helpers in `apps/server/src/test/helpers.ts`, not each test).
- [ ] **Step 5: Commit** `feat!: agents and profiles carry a fixed harness`.

### Task 3: Credentials have a harness

**Files:**
- Modify: `packages/db/src/schema/factory.ts` (`credentials.harness` text not null; CHECK `credentials_harness_kind`: `(harness = 'claude' AND kind IN ('oauth_token','api_key'))`), the generated migration, `packages/shared/src/settings.ts` (`credentialSummarySchema.harness`, `createCredentialBodySchema.harness`), `apps/server/src/credentials/credential-service.ts`, `apps/server/src/routes/credentials.ts`, `apps/web/src/features/settings/credentials-section.tsx` (groups by harness: label + count, §17.3), `apps/web/src/features/settings/forms/add-credential-form.tsx` (sends `harness: "claude"`)
- Test: `apps/server/src/routes/credentials.test.ts`, `apps/server/src/credentials/credential-service.test.ts`, `apps/web/src/features/settings/credentials-section.test.tsx` (or the existing settings test)

**Interfaces:**
- Produces: `CredentialSummary.harness: HarnessId`; `POST /api/credentials` body `{ name, harness, kind, value }`. The kind is validated against `HARNESSES[harness].credentialKinds`.

- [ ] **Step 1: Tests.**
  - `"a credential is created with its harness and listed under it"` (route: 201, then the list shows `harness: "claude"`).
  - `"a kind the harness doesn't have is refused with 400"` (`kind: "chatgpt"` under claude → field error on `kind`).
  - Web: `"Credentials are grouped under the harness label with a count"` (the text `Claude Code · 2`).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the column, the CHECK and the schema field. The service passes the harness through, and Settings groups by `harness` (one group today, an ordinary group label, not an eyebrow).
- [ ] **Step 4: Run them and `pnpm db:generate`.** Expected: PASS, and one new migration file.
- [ ] **Step 5: Commit** `feat!: credentials belong to a harness`.

### Task 4: A neutral runtime spec in the harness package

**Files:**
- Modify: `packages/harness/src/types.ts`, `src/claude/{driver,args,process}.ts`, `src/transport/{local,types}.ts`, `testing/index.ts`, `testing/fake-claude.mjs` (unchanged behaviour), `apps/server/src/agents/testing/fake-driver.ts`
- Test: `packages/harness/src/claude/process.test.ts`, `packages/harness/src/transport/local.test.ts`, `packages/harness/src/fake-claude.test.ts`

**Interfaces:**
- Produces:
  - `AgentRuntimeSpec = { agentId; ref; cwd; env; bin: string; runtime; model?; effort?; harness: ClaudeLaunch; mounts; docker?: { containerId: string; bin: string } }`, where `ClaudeLaunch = { id: "claude"; permissionMode: "auto" | "bypass" }` (PR 4 makes it a union).
  - `HarnessProcess.harnessVersion?: string` replaces `claudeCodeVersion`.
  - `TransportFactory` reads `spec.bin`.
- Consumes: nothing new.

- [ ] **Step 1: Update the tests to the new names.** Rename only; the assertions keep testing the same behaviour (args contain `--permission-mode auto`, version bound from `initialize`, ENOENT message).
- [ ] **Step 2: Run them.** Expected: FAIL to compile.
- [ ] **Step 3: Implement the renames.** `buildClaudeArgs` reads `spec.harness.permissionMode`. The ENOENT message stays "Claude Code not found: set FACTORY_CLAUDE_BIN…".
- [ ] **Step 4: Run** `pnpm vitest run packages/harness` and `pnpm typecheck`. Expected: harness PASS. Server type errors are fixed in Task 5 (same commit is fine if smaller).
- [ ] **Step 5: Commit** `refactor(harness)!: neutral runtime spec (bin, harness launch options, harnessVersion)`.

### Task 5: The server adapter and the registry

**Files:**
- Create: `apps/server/src/harnesses/types.ts`, `apps/server/src/harnesses/registry.ts`, `apps/server/src/harnesses/claude/index.ts`, `apps/server/src/harnesses/claude/credentials.ts`, `apps/server/src/harnesses/claude/verify.ts` (moved from `credentials/verify.ts`)
- Modify: `apps/server/src/app.ts` (`AppDeps.harnesses`; registry built once; runtimes, verifier, sign-in, credentials take it), `apps/server/src/config.ts` (bins per harness: `harnessBins: Record<HarnessId, { host: string; docker: string }>` from `FACTORY_CLAUDE_BIN`, `FACTORY_DOCKER_CLAUDE_BIN`), `agents/runtimes.ts`, `agents/agent-runtime.ts` (`d.driver` → `d.harnesses`; the start uses `registry.get(agent.harness).driver`), `agents/runtime-spec.ts` (`buildAgentEnv` takes the adapter's `CredentialDelivery`; `buildRuntimeSpec` takes `bin` and `harness`), `agents/start.ts`, `agents/resume-failure.ts` (→ `claude/index.ts isResumeUnrecoverable`), `credentials/credential-service.ts` (verify via `registry.get(harness).verifyCredential`), `credentials/sign-in/host-pty.ts` (takes `bin`), `agents/testing/runtime-harness.ts`, `apps/server/src/test/helpers.ts`
- Test: `apps/server/src/harnesses/registry.test.ts`, the existing `agent-runtime.*.test.ts` and `credentials/*.test.ts` (they must pass unchanged in behaviour)

**Interfaces:**
- Produces:
  - `HarnessAdapter` (server) = spec §6.2's interface, minus `prepareWorkspace` (Task 7), with `binary: { name: "claude"; host: string; docker: string; imageLabel: "io.open-factory.claude.version" }`.
  - `CredentialDelivery = { env: Record<string,string>; files: { path: string; content: string; mode: number }[] }` (Claude: env only: `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`, the other deleted).
  - `HarnessRegistry`: `get(id: HarnessId): HarnessAdapter`, `all(): HarnessAdapter[]`.
  - `AppDeps.harnesses?: Partial<Record<HarnessId, Partial<Pick<HarnessAdapter, "driver" | "verifyCredential" | "harnessCapabilities">>>>`: test overrides merged over the real adapter (this replaces `deps.harnessDriver`; a test that overrides `driver` also disables the journal, as today).
- Consumes: Task 4's spec, Task 2's `HARNESSES`.

- [ ] **Step 1: Test.** `"a test override replaces only the overridden parts of an adapter"`: the registry with `{ claude: { harnessCapabilities: { …, crons: false } } }` keeps the real `label` and `verifyCredential`, and reports `crons: false`.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement** the registry and the Claude adapter by moving code: `createClaudeDriver` with the local and Docker transports; `CredentialVerifier` as `verifyCredential`; `classifyResumeFailure` as `isResumeUnrecoverable`; `MODEL_ALIASES`/`MODEL_IDS` and `EFFORTS` as `models()`/`efforts()`; `contextFile(workdir) = <workdir>/.claude-config/CLAUDE.md`. Replace every `deps.harnessDriver` in the tests with `deps.harnesses.claude.driver` through `runtime-harness.ts`/`helpers.ts`.
- [ ] **Step 4: Run** `pnpm vitest run apps/server/src/harnesses apps/server/src/agents apps/server/src/credentials` (one run, then `pnpm typecheck`). Expected: PASS.
- [ ] **Step 5: Commit** `refactor(server)!: harness adapters behind a registry`.

### Task 5b: Claude Code fixes from the smoke run (of-cto, 2026-11-30)

`pnpm smoke:docker` on files/2-web (Claude Code 2.1.331, `model: haiku`, a real token) passed except for two items.

**Files:**
- Modify: `apps/server/scripts/smoke-docker.ts`, `packages/shared/src/commands.ts` (`parseCommands`), `packages/harness/src/claude/process.ts` (`commandsOf`), and the Claude adapter's `commands()` mapping once Task 5 moves it.
- Test: `packages/shared/src/commands.test.ts`, `packages/harness/src/claude/process.test.ts`

**1. Smoke step 1 asserts the wording, not the behaviour.**
- [ ] Replace the check "1. reply says the heron fact and names the heron-fact skill". Assert instead that turn 1's events contain a `tool_call` named `Skill` with `input.skill === "heron-fact"` (after PR 3 this is `op: "other"`, `name: "Skill"`; keep the check on the native name), **and** that the reply text contains `HERON_FACT`. The model may use the skill without naming it.
- [ ] Print the model from `system/init` (`init.model`) in the smoke output's step 1 detail, so the run shows which model answered.

**2. "dropped a malformed command entry" ×3 with Claude Code 2.1.331.**
Known so far (tech lead, `initialize` run offline with no credential: Claude Code 2.1.332 on the host, and **2.1.331 inside the base image with the smoke's `heron-fact` skill linked**): exactly 1 entry fails `commandSchema` in both (1 of 48, and 1 of 49), namely `{"name":"__remote-workflow","description":"Run the workflow script delivered in this session environment (server-launched sessions only)","argumentHint":"","builtin":true}`. The leading `_` fails `COMMAND_NAME_PATTERN`. The smoke log printed only the warning message, not its `entry` field. The smoke starts the agent's process more than once (initial start, restart, resume), and each start runs `initialize`, so **three identical warnings are most likely this one entry, once per start**. Step 0 confirms it.
- [ ] **Step 0: Make the smoke show the fields** (of-cto): the "server warnings (redacted)" section of `apps/server/scripts/smoke-docker.ts` prints each warning's structured fields (the pino record minus `level`, `time`, `pid`, `hostname`), passed through the same redaction as today, so `entry` is visible. Then run `pnpm smoke:docker` once (alone on the host; the real token by path only, per Task 12's rules) **before** writing fixtures, and record the actual `entry` values.
- [ ] **Step 1:** Add each distinct `entry` shape from Step 0 as a fixture line in `packages/harness/fixtures/u3/` (scrubbed; no token is involved in `initialize`). If Step 0 shows only `__remote-workflow` (as the offline captures predict), the fixture is that one entry.
- [ ] **Step 2: Failing tests** in `commands.test.ts`, one per shape found:
  - a `builtin` command whose name starts with `_` (internal, "server-launched sessions only") is **left out without a warning**. It's on an explicit `INTERNAL_COMMANDS` rule (name starts with `_`, with a comment saying why), in line with the spec's ignore-list rule: deliberate, not dropped silently by accident;
  - an entry with one bad alias keeps the command and drops only that alias (if that's one of the shapes);
  - any other shape found is either accepted (if it's a legitimate command the composer should offer, widening the schema only as far as the bounds allow; the bounds are security bounds, see the schema's comment) or stays a warned drop with the reason in a comment.
- [ ] **Step 3:** Implement in `parseCommands`, so the harness and the server (which both call it) agree. Run `pnpm vitest run packages/shared/src/commands.test.ts packages/harness/src/claude`. Expected: PASS, and replaying the 2.1.331 fixture logs no drop.
- [ ] **Step 4:** Rerun `pnpm smoke:docker` (alone on the host, with the real token by path only, per Task 12's token rules). Expected: all steps pass, no "dropped a malformed command entry" line, and the init model printed.
- [ ] **Step 5: Commit** `fix(harness): accept Claude Code 2.1.331's command list; smoke asserts the Skill call`.

### Task 6: Availability: installed harnesses only

**Files:**
- Create: `apps/server/src/routes/harnesses.ts` (`GET /api/harnesses` → `{ harnesses: [{ id, label, installed, harnessCapabilities, credentialKinds, runtimes }] }`), `packages/shared/src/harnesses/api.ts` (response schema)
- Modify: `apps/server/src/harnesses/registry.ts` (`probe()`: runs `<host bin> --version` once at boot with a 5 s timeout, and reads the adapter's image label on the configured image when Docker is reachable; `installed = hostOk && (imageOk ?? true)`), `agents/agent-service.ts` (create refuses a not-installed harness), `apps/web/src/features/settings/credentials-section.tsx` (the not-installed note)
- Test: `apps/server/src/routes/harnesses.test.ts`, `agent-service.test.ts`

**Interfaces:**
- Produces: `registry.installed(id): boolean`; the `HARNESS_NOT_INSTALLED(label)` message.

- [ ] **Step 1: Tests.**
  - `"a harness whose binary doesn't run is reported not installed"` (point the Claude host bin at a missing path; the route says `installed: false` and the server booted).
  - `"creating an agent on a harness that isn't installed is refused"` (409, message `Claude Code isn't installed on this server.`).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** The probe result is cached for the process lifetime. A missing Docker daemon makes the image check unknown (`undefined`), not false: the Docker start already fails with its own message.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): report which harnesses are installed`.

### Task 7: The workspace through the adapter

**Files:**
- Create: `apps/server/src/harnesses/claude/workspace.ts`
- Modify: `apps/server/src/workspace/workspace.ts` (`prepare` and `seedWorkspace` keep the neutral steps: folders, `linkProjects`, mounts, the instructions write; they call `adapter.prepareWorkspace(ctx)` for the rest), `apps/server/src/harnesses/types.ts` (adds `prepareWorkspace`), `agents/runtime-spec.ts` (`CLAUDE_CONFIG_DIR` and `DISABLE_AUTOUPDATER` come from the adapter's `Prepared.env`)
- Test: `apps/server/src/workspace/workspace.test.ts`, `workspace/settings.test.ts`, `workspace/hardening.test.ts` (unchanged behaviour)

**Interfaces:**
- Produces:
  - `prepareWorkspace(ctx: { workdir; effective; grants; mcpUrl; safe: SafeFs; library; … }): Promise<{ env: Record<string,string>; skillsDir: string; configDir: string }>`.
  - Claude: link the skills into `.claude/skills`, `scrubAgentFolders`, `checkProjectSettings`, `checkAgentFrontmatter`, write `.claude-config/settings.json` (`buildSettings`), write `.mcp.json` (`buildMcpJson`), and return `env: { CLAUDE_CONFIG_DIR, DISABLE_AUTOUPDATER: "1" }`. `buildAgentEnv` deletes `DISABLE_UPDATES` as today.
- Consumes: Task 5's registry.

- [ ] **Step 1: Run** the workspace tests as they are (they pin today's files): `pnpm vitest run apps/server/src/workspace`. Expected: PASS before the move.
- [ ] **Step 2: Move the steps** into `claude/workspace.ts`. No logic changes.
- [ ] **Step 3: Run** the same tests plus `apps/server/src/agents/start.test.ts`. Expected: PASS.
- [ ] **Step 4: Commit** `refactor(server): Claude workspace files come from its adapter`.

### Task 8: One instruction builder, gated by capabilities

**Files:**
- Create: `apps/server/src/workspace/instructions.ts` (from `claude-md.ts`, which is deleted), `apps/server/src/workspace/instructions.test.ts` (from `claude-md.test.ts`)
- Modify: `apps/server/src/workspace/workspace.ts` (writes `buildInstructions(...)` to `adapter.contextFile(workdir)`)

**Interfaces:**
- Produces: `buildInstructions(i: InstructionsInput, h: { label: string; caps: HarnessCapabilities }): string`.

- [ ] **Step 1: Tests.**
  - `"the scheduling section teaches CronCreate only when the harness has crons"`: with `crons: false`, the text has no `CronCreate` and no `/loop`, and still has `mcp__factory__schedule_message`.
  - `"the opening line names a team of AI agents"`: it contains `a team of AI agents and the humans who run them`, never `Claude Code agents`.
  - `"the slash-command and background notes need their capabilities"`: with `slashCommands: false`, `backgroundTasks: false` and `monitors: false`, those lines are absent.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** by moving `buildClaudeMd` and gating `schedulingSection` and the background and slash-command lines on `h.caps`. Every other section is byte-identical (the existing assertions move over unchanged).
- [ ] **Step 4: Run** `pnpm vitest run apps/server/src/workspace`. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(server): one instruction builder with capability-gated sections`.

### Task 9: Permissions through the adapter; spawning gives exactly the profile's permissions

**Files:**
- Modify:
  - `packages/shared/src/harnesses/claude.ts` (`claudePermissions: PermissionPolicy<ClaudePermissions>` with `read` and `loosens`, absorbing `ADD_ONLY` and the `permission_mode` frozen rule);
  - `packages/shared/src/agent-policy.ts` (rule 2 and the frozen `permission_mode` call `HARNESS_POLICIES[harness].loosens`);
  - `packages/shared/src/settings-keys.ts` (becomes Claude's);
  - `apps/server/src/spawning/inherit.ts`:
    - `inheritFrom` keeps only the two runtime refusals and the projects;
    - `spawnerHolds` keeps only the stricter runtime;
    - delete `DenyRules`, `readDenyRules` and `stricterMode`;
  - `apps/server/src/spawning/spawn-service.ts` (no `childDeny`);
  - `apps/server/src/agents/start.ts` (`deriveInheritance` passes no deny; `inheritedDeny` gone);
  - `apps/server/src/workspace/{workspace,settings}.ts` (no `inherited`);
  - `apps/server/src/agents/config-changes.ts` (`inheritedPart` = credential + projects only).
- Modify (docs): `README.md` "Inheritance" bullet (a spawned agent gets exactly its profile's permissions; the runtime refusals and projects stay; children restart on the spawner's credential or projects changes); `docs/superpowers/specs/2026-11-28-profiles-and-kits-design.md` §9 table (the permission mode and deny rules rows read "the profile's, exactly (T-8 §9.3)").
- Test: `apps/server/src/spawning/inherit.test.ts`, `spawning/spawn-service.test.ts`, `agents/start.test.ts`, `agents/config-changes.test.ts`, `packages/shared/src/agent-policy.test.ts`

**Interfaces:**
- Produces: `PermissionPolicy<C> = { read(files: ConfigDoc): C; loosens(before: C, after: C): ProfileIssue[] }` and `HARNESS_POLICIES: Record<HarnessId, PermissionPolicy<unknown>>`.

- [ ] **Step 1: Tests.**
  - `"an auto lead with deny rules spawns a bypass profile and the child runs bypass with only its profile's rules"`: spawn succeeds; the child's generated `.claude-config/settings.json` has `permissions.defaultMode: "bypassPermissions"`, and none of the lead's deny entries.
  - `"a spawner's new deny rule doesn't restart its children; a new credential does"`: `config-changes.test.ts`, assert on `requestRestart` calls observed through the fake runtimes (the recorded notices).
  - `"a Docker spawner still can't spawn a local profile"` (kept refusal).
  - `"an agent still can't remove a deny rule from its own settings.json"` (through `loosens`, same message `Deny rules can only be removed by a human.`).
  - Delete the tests of the removed rules (bypass refusal, deny union, stricter mode). No tombstones.
- [ ] **Step 2: Run them.** Expected: the first two FAIL.
- [ ] **Step 3: Implement** the deletions and the policy routing.
- [ ] **Step 4: Run** `pnpm vitest run apps/server/src/spawning apps/server/src/agents/start.test.ts apps/server/src/agents/config-changes.test.ts packages/shared`. Expected: PASS.
- [ ] **Step 5: Commit** `feat!: a spawned agent gets exactly its profile's permissions`. The PR description carries the CPO note: ADRs 0006, 0037, 0039 and `architecture/permissions.md` need the same change.

### Task 10: Docker and process plumbing named for the harness

**Files:**
- Modify:
  - `apps/server/src/runtime/docker/exec-transport.ts`: `HARNESS_PID_FILE = "/tmp/open-factory-harness.pid"`, a generic `HARNESS_WRAPPER`, and the comm check against `adapter.binary.name`, passed in by `dockerTransport({ docker, containers, commOf })`;
  - `runtime/docker/testing/fake-docker.ts`;
  - `runtime/docker/containers.ts`: `EnsureResult.harnessVersions: Partial<Record<HarnessId,string>>` read from every adapter's `imageLabel`; the `container` event still writes `claudeCodeVersion` from `harnessVersions.claude`;
  - `runtime/local/journal.ts` and `packages/db/src/schema/agents.ts`: `RuntimeJournal.proc`, `snapshot(pid)` returns `{ proc, descendants }`;
  - `agents/agent-runtime.ts`: journal reads, `previousProcessMessage(j?.proc?.pid)`, `storeCommands` writes `harnessVersion`;
  - `agents/event-store.ts` and `packages/db/src/schema/agents.ts`: `agent_commands.harness_version`; generated migration;
  - `images/base/Dockerfile`: the label `io.open-factory.claude.version`.
- Test: `runtime/docker/exec-transport.test.ts`, `runtime/local/journal.test.ts`, `agents/agent-runtime.journal.test.ts`, `runtime/docker/containers.test.ts`

- [ ] **Step 1: Tests.**
  - `"terminate refuses a pid whose process isn't the harness binary"`: the fake docker's `/proc/<pid>/comm` says `node`, expect `false` and no signal. This is today's test renamed, plus one with comm `claude` succeeding.
  - `"the journal records and reaps the harness process under proc"`.
  - `"a container reports the harness version from the image label"`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the renames and `pnpm db:generate`.
- [ ] **Step 4: Run** the tests above. Expected: PASS.
- [ ] **Step 5: Commit** `refactor!: Docker and process plumbing named for the harness`.

### Task 11: Web: the harness and its capabilities

Use `vercel-react-best-practices` and `vercel-composition-patterns`: a capability gate is a plain conditional at the point of use (no context provider for one boolean), and the read-only line is one small shared component, not a mode prop on the segmented control.

**Files:**
- Modify:
  - `packages/shared/src/agents.ts`: `AgentSummary.harness: HarnessId` and `harnessCapabilities: HarnessCapabilities`, filled by `agent-service.summarize` from the registry;
  - `apps/web/src/features/session/agent-details.tsx` (crons segment), `features/session/crons-popover.tsx`, `features/session/compact-popover.tsx`, the composer's `/` list (`features/session/commands.ts`: no harness commands when `slashCommands` is false) and the interrupt button: each renders only when its capability is true (absent, not disabled, §17.0);
  - `apps/web/src/features/agents/create-agent-form.tsx` and `use-create-agent-state.ts`: a `ReadOnlyLine` (`components/read-only-line.tsx`) "Harness · Claude Code" as the first field when exactly one harness is installed (from `GET /api/harnesses`); the request sends `harness`;
  - `apps/web/src/features/config/run-settings-section.tsx`: two adjacent read-only rows "Harness · Claude Code" and "Runtime · Docker" with the note "Fixed at creation." Claude keeps the human-only runtime Change;
  - `features/profiles/profile-editor.tsx` (new profile: the same read-only line);
  - `test/session-fixtures.ts` and `test/agent-screens-fixtures.ts` (defaults `harness: "claude"`, all capabilities true);
  - `DESIGN.md` amendments 1 (harness first; one-option controls collapse to a read-only line), 2 (harness and runtime are the fixed rows) and 6 (capability gating hides).
- Test: `apps/web/src/features/session/crons-popover.test.tsx`, `features/session/compact-popover.test.tsx`, `test/agent-config-page.test.tsx`, the create-agent test

- [ ] **Step 1: Tests.**
  - `"an agent whose harness has no crons shows no crons control"` (`harnessCapabilities.crons: false` → no element with the crons accessible name).
  - `"an agent whose harness can't compact shows no compact control"`.
  - `"Configure shows the harness and runtime as fixed rows"` (text `Harness`, `Claude Code`, `Fixed at creation.`).
  - `"Create with one installed harness shows it as a line and sends it"` (the line text `Harness · Claude Code`, and the POST body has `harness: "claude"`).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests above plus `apps/web/src/test/parity.test.tsx`. Expected: PASS, with the goldens unchanged (the fixtures' capabilities are all true).
- [ ] **Step 5: Commit** `feat(web): harness label, fixed rows and capability-gated controls`.

### Task 12: PR checks

- [ ] **Step 1: Seam grep.** Run `grep -rnE "harness ?=== ?\"|claudeBin|claudeCodeVersion|harnessDriver" apps packages --include='*.ts' --include='*.tsx' | grep -vE "harnesses/|harness/src/claude/|packages/shared/src/events.ts|\.test\."`. Expected: nothing, except the event schema's `claudeCodeVersion` and its edge mapping (PR 3 renames them).
- [ ] **Step 2: Check.** `pnpm typecheck && pnpm lint`. Expected: clean.
- [ ] **Step 3: Tests.** `pnpm test:fast`, then the full `pnpm test` (alone on the host). Expected: PASS, and `parity.test.tsx` goldens untouched (`git diff --stat apps/web/src/test/parity` is empty).
- [ ] **Step 3b: Real Claude Code session on the built app.** Token rules (Or, 2026-11-30): the real Claude Code OAuth token is the file `/home/ubuntu/.open-factory-oauth-token`. Use it **only by path**: read it into a credential of a throwaway test factory (own `PORT`, never 3000/3001; own `FACTORY_HOME`; own Postgres on port 5445, never :5432). Never print it, `cat` it to a terminal, or copy it into the repo, logs, fixtures or screenshots. Keep the session short: a hello and one tool call. One heavy job at a time (the full suite, the build and the browser don't overlap). Build the app, start it, add the token as a Claude Code credential, create an agent with only a handle, a manager and that credential, send it a message asking it to run one shell command (e.g. `echo seam-ok`), and check that the reply arrives and the Session view shows the shell row as before the PR. Screenshot the Session view (the token never appears on screen). Stop and delete the throwaway factory, DB and container. Note the check in the PR body.
- [ ] **Step 4: Commit** any fixes. Write the PR description from `.github/pull_request_template.md`, including the reset step and the CPO note (Task 9).
