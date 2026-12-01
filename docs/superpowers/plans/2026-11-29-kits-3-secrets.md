# Kits PR 3: Secrets — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A secret has a permanent key and an editable display name, and kits-to-be, profiles and agents assign secrets as an explicit `secrets: { ENV_NAME: key }` map. A spawned agent gets its profile's own secrets in full, without its spawner holding them.

**Architecture:** The `secrets` row gains `key` and `display_name` and loses `name`. `secrets:` in `agent.yaml` and `profile.yaml` becomes a map validated by PR 1's env-name module and the one validator. The start resolves each env name through its key. "Used by" reads PR 1's config read model plus PR 2's profile index. Spawning stops intersecting secrets, because the child's copied config already holds the profile's map.

**Tech Stack:** TypeScript, Fastify, Drizzle/Postgres, Zod (`@open-factory/shared`), React 19 + TanStack Query (`apps/web`), Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-11-28-profiles-and-kits-design.md`, §17 row 3. Sections in scope: §5.5 (secrets), §6, §7.2 (the env/secret namespace and the in-layer rule), §7.4 (applied to secret targets), §9 (the profile's **own** secrets only; kit secrets are PR 4), §10.1, §11 (`list_org_resources`), §12 (`/api/secrets`), §13.0 (the `ENV: key` row), §13.3 (the Spawning consent note), §13.7, §14, §18a.

**Depends on:** PR 1 and PR 2, which aren't implemented yet. **First, rebase onto PR 2's final head**, then check each interface marked "from PR 1 Task N" / "from PR 2 Task N" against the real code. If one differs, follow the code and keep this plan's behaviour.

## Global Constraints

- **No backward compatibility (ADR 0028):**
  - delete `secrets.name`, `SECRET_NAME_PATTERN`, `secretNameSchema`, `secretParamsSchema`, `putSecretBodySchema`, `PUT /api/secrets/:name`, the list shape of `secrets:` and the spawn-time secret intersection (`SpawnerState.secrets`, `Inherited.secrets`, `dropped.secrets`, the secrets half of `droppedNote`);
  - generated migration only;
  - reset step: **drop the database** (secrets are re-entered by hand) **and fix `secrets:` in any hand-kept `agents/*/config/agent.yaml` and `profiles/*/profile.yaml`** to the map shape.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`, no Co-Authored-By trailer, one commit per task.
- **Keys are permanent** (Or, §18a): no route, tool or form changes a key. Display names change freely, change no env var and restart nobody. There's no reference-rewrite code.
- **Values never leave:** no API, tool, log, event or error message carries a secret value. Keep I7's value-scan test and extend it to the new routes.
- **Constant messages:** a validation message never interpolates a config value (an unrecognised key can be a pasted token; `CONFIG_MSG` rule). Issues point at the entry through `path`. Exact copy:
  - `Reserved by the factory.` (env tier 1, every actor)
  - the tier 2 refusal copy from PR 1's env-name module (agent actors only)
  - `Use A–Z, 0–9 and _.` (env-name syntax)
  - `Already set here: pick one.` (the same env name under `env:` and `secrets:` of one file)
  - `No such secret.` (a map value naming no existing key)
  - `Key already in use.` / `Use lowercase letters, digits, -.` (create; key = `nameSchema`)
  - Start (CTO, closes the leak): messages name the **env var**, never the key.
    - `Secret for <ENV> isn't set. Add it in Settings → Secrets.`
    - `Can't decrypt the secret for <ENV>. Was FACTORY_SECRET_KEY changed?`
    - `<ENV>` is echoed only if it passes the PR 1 env-name module's strict display check: `^[A-Z_][A-Z0-9_]{0,63}$`, uppercase only, so mixed- or lowercase tokens like `ghp_…` fail it. Otherwise the message is the constant `A secret entry in this agent's config is invalid.`
    - The key is never interpolated into any message, event, notice or log.
  - Consent note: `Spawned agents get <profile>'s secrets: <ENV, ENV>.` (env names only; omitted when the profile has none)
  - Add-secret help: `Can't be changed later.` under the derived key line.
  - Delete dialog: `Delete <display name>? <N> agents restart and fail to start until it's reassigned.`
- **Out of this PR:** kits (PR 4; the Secrets page's used-by shows `profiles · agents` only), fast create and the Save as profile dialog (PR 5).

## Review Focus

1. **A hand-kept file still in the old shape** (`secrets: [GH_TOKEN]` in `agent.yaml`). Expected: an issue on `secrets` (type), the start fails with the invalid-config copy, Configure loads and shows the issue, and there's no restart loop. Test in Task 2.
2. **A token pasted where a key belongs** (`secrets: { GH_TOKEN: ghp_abc… }`). Expected: `No such secret.` with path `secrets.GH_TOKEN`, and the string appears in no response, event or log. Test in Task 5.
3. **Deleting a secret used by an archived agent and a profile.** Expected: allowed. The users list both, the archived one marked. Only live agents restart, and the archived one isn't started. Test in Task 4.
4. **Creating a secret whose key an errored agent already references.** Expected: the live users get a restart request, and the next start succeeds. Test in Task 4.
5. **Two env names mapped to one key** (`GH_TOKEN` and `GITHUB_TOKEN` → `acme-bot-token`). Expected: valid, both env vars are set to the value, and "used by" lists the agent once. Tests in Task 4 (used by) and Task 6 (start).

---

## Phase A — Shared shapes

### Task 1: Secret key, display name and API schemas

**Files:**
- Modify: `packages/shared/src/settings.ts` (secret schemas), `packages/shared/src/names.ts` (delete `SECRET_NAME_PATTERN`, `secretNameSchema`; `MSG.secretChars` if unused), `packages/shared/src/index.ts`
- Test: `packages/shared/src/settings.test.ts`, `names.test.ts`

**Interfaces:**
- Produces:
  - `secretKeySchema = nameSchema` (lowercase slug, 2–40)
  - `secretDisplayNameSchema = z.string().trim().min(1).max(80)`
  - `secretSummarySchema = { key, displayName, updatedAt, usedBy: { profiles: string[]; agents: { handle: string; archived: boolean }[] } }`
  - `secretsListSchema = { secrets: SecretSummary[] }`
  - `createSecretBodySchema` = strict `{ key, displayName, value }`; `value` keeps today's rule (1 char to 64 KiB, `Enter a value.`)
  - `patchSecretBodySchema` = strict `{ displayName }`: a `key` in the body is `Unknown field.`
  - `replaceSecretValueBodySchema = { value }`
  - `secretKeyParamsSchema = { key: secretKeySchema }`

- [ ] **Step 1: Failing tests:** `patchSecretBodySchema.safeParse({ displayName: "x", key: "y" })` fails with `Unknown field.`. `createSecretBodySchema` rejects `key: "GH_TOKEN"` with `Use lowercase letters, digits, -.`. `names.ts` exports no `secretNameSchema`.
- [ ] **Step 2: Run** `pnpm vitest run packages/shared/src/settings.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the schemas. Delete the old ones and fix compile errors only where they're plain imports. Behaviour changes belong to later tasks.
- [ ] **Step 4: Run** again. Expected: PASS.
- [ ] **Step 5: Commit** `feat(shared)!: secrets have a permanent key and a display name`.

### Task 2: `secrets:` is an `ENV: key` map in `agent.yaml` and `profile.yaml`

**Files:**
- Modify: `packages/shared/src/agent-config.ts` (from PR 1 Task 1, `agentYamlSchema`), the profile schema (from PR 2 Task 1, `profileYamlSchema`), `packages/shared/src/config-changes.ts` (secret lines), `packages/shared/src/agent-policy.ts` (`AGENT_EDITABLE` keeps `secrets`)
- Test: `agent-config.test.ts`, the profile schema test, `config-changes.test.ts`

**Interfaces:**
- Produces:
  - `secretsMapSchema = z.record(envNameKey, secretKeySchema)` with ≤200 entries, where `envNameKey` is the PR 1 env-name syntax check (`Use A–Z, 0–9 and _.`).
  - `AgentYaml.secrets` and `ProfileConfig.secrets: Record<string, string>` (env → key), default `{}`.
  - `inLayerEnvIssues(yaml: { env: Record<string,string>; secrets: Record<string,string> }): TemplateIssue[]`: each name in both maps → `Already set here: pick one.` at `secrets.<NAME>`. Used by both schemas' validation (Task 5).
  - `describeChanges`: secret lines become `added secret GH_TOKEN`, `removed secret GH_TOKEN`, `secret GH_TOKEN now uses another key`. The summary label "secret"/"secrets" is unchanged, and keys and values never appear.
- [ ] **Step 1: Failing tests:**
  - `{ runtime: "docker", secrets: { GH_TOKEN: "acme-bot-token", GH_TOKEN_PERSONAL: "personal-github-token" } }` parses.
  - Review Focus 1: `secrets: ["GH_TOKEN"]` gives an issue at `secrets`.
  - `env: { GH_TOKEN: "x" }` plus `secrets: { GH_TOKEN: "k" }` gives `Already set here: pick one.` at `secrets.GH_TOKEN`.
  - `describeChanges` across a key swap reads `secret GH_TOKEN now uses another key`.
- [ ] **Step 2–4:** FAIL → implement → PASS (`pnpm vitest run packages/shared`).
- [ ] **Step 5: Commit** `feat(shared)!: secrets are assigned as ENV: key`.

## Phase B — Database

### Task 3: `secrets.key` and `secrets.display_name`

**Files:**
- Modify: `packages/db/src/schema/factory.ts` (`secrets`), plus a generated migration under `packages/db/migrations/`
- Test: `packages/db/src/schema.constraints.test.ts`

**Interfaces:**
- Produces: `secrets = { id, key (text, unique, not null), displayName (display_name, text, not null), valueEnc, createdAt, updatedAt }`. `name` is dropped. The AAD stays `secrets:<id>`.
- [ ] **Step 1: Failing test:** inserting two rows with the same `key` violates the unique constraint.
- [ ] **Step 2:** Edit the schema, then run `pnpm --filter @open-factory/db generate`. No hand-written SQL.
- [ ] **Step 3:** Run `pnpm vitest run packages/db/src/schema.constraints.test.ts`. Expected: PASS.
- [ ] **Step 4: Commit** `feat(db)!: secrets keyed by a permanent slug with a display name`.

## Phase C — Server

### Task 4: `SecretService`: create, display name, value, delete, used by

**Files:**
- Modify: `apps/server/src/secrets/secret-service.ts`
- Test: `apps/server/src/secrets/secret-service.test.ts` (and a `.db.test.ts` if the existing one isn't DB-backed)

**Interfaces:**
- Consumes:
  - from PR 1 Task 8, `ConfigReadModel.agentsUsing(pred)`: non-terminated agents, `archived` flag, spawned agents included (they hold their own copy);
  - from PR 2 Task 3, `ProfileIndex` (names + parsed `config.secrets`);
  - `AgentRuntimes.requestRestart(id)`.
- Produces:
  - `list(): SecretSummary[]` (sorted by display name, then key)
  - `create(b: { key; displayName; value }): SecretSummary`: an existing key → `FieldError("key", "Key already in use.")`; restart the live users (Review Focus 4)
  - `setDisplayName(key, displayName): SecretSummary`: no restart, no event
  - `replaceValue(key, value): SecretSummary`: restart the live users (today's rotate)
  - `remove(key)`: restart the live users; 404 `secret_not_found` when missing
  - `usedBy(key)`: `{ profiles, agents }`, where an agent uses the key when any value of `yaml.secrets` equals it. An agent with two env names on one key is listed once (Review Focus 5). "Live" = not archived.
- [ ] **Step 1: Failing tests:**
  - Review Focus 3: an archived agent and profile `designer` both map to `k`. `remove("k")` → the restarts include only the live users, and before the delete `usedBy` shows the archived agent `archived: true` and `designer`.
  - Review Focus 4: an agent's yaml references `k`, and `create({ key: "k", … })` requests its restart.
  - `setDisplayName` requests no restart and leaves `updatedAt` unchanged. It does change `displayName`.
  - Review Focus 5: two env names on one key → the agent is listed once.
  - The create conflict gives the copy.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(server)!: secrets service by key; display names restart nobody`.

### Task 5: Validate secret assignments in the one validator

**Files:**
- Modify: `apps/server/src/agents/config-validate.ts` (from PR 1 Task 7, `validateConfigWrite`), `apps/server/src/profiles/validate.ts` (from PR 2 Task 3, `validateProfile`), `packages/shared/src/agent-policy.ts` (`agentPolicyIssues` diff over the map)
- Test: `config-validate.test.ts`, `profiles/validate.test.ts`, `config-service.db.test.ts`

**Interfaces:**
- Consumes: the env-name module from PR 1 (`packages/shared/src/env-names.ts`: tier 1 and tier 2 checks), `inLayerEnvIssues` (Task 2), `refs.secrets: Set<string>` (now keys, built from `SecretService`/the `secrets` table).
- Produces, for both targets: every env name in `secrets` passes tier 1 (`Reserved by the factory.`, every actor) and, for `actor.kind === "agent"`, tier 2. Every map value must be in `refs.secrets`, else `No such secret.` at `secrets.<NAME>`. `inLayerEnvIssues` applies. Messages are constants only.
- [ ] **Step 1: Failing tests:**
  - A human mapping `CLAUDE_CONFIG_DIR` → `Reserved by the factory.` (done-when: reserved names refused).
  - An agent actor mapping `HTTPS_PROXY` → the tier 2 copy, while a human mapping it → valid.
  - Review Focus 2: `{ GH_TOKEN: "ghp_abc123" }` → `No such secret.`, and the serialised issues, the 400 body and the stored event contain no `ghp_abc123`.
  - The same checks on `profile.yaml` **writes** through `validateProfile`.
  - **Scan is different from write (proxy review):** a missing key is refused at write. At **scan** (the profile index rescan) it's a **warning**, not an error. The profile stays valid and spawnable, Configure and the Profiles page mark the key missing, and a spawned child's start fails closed with the standard `Secret for <ENV> isn't set…`, the same path as any agent. So profile validity never depends on the secrets table, and nothing needs a rescan when a secret changes. Pass `mode: "write" | "scan"` into the secret-reference check. Test: delete a secret a profile uses → the profile is still in `spawn_agent`'s enum, the spawned child's start fails with the copy; re-create the secret → the next spawn works with no rescan.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(server): validate ENV: key assignments with the env-name rules`.

### Task 6: Start resolves secrets by key; spawning grants the profile's own secrets

**Files:**
- Modify: `apps/server/src/agents/start.ts` (secret lookup around today's L253–275; the spawner-state secrets around L89–118), `apps/server/src/spawning/inherit.ts`, `spawning/spawn-service.ts`, `agents/config-resolver.ts` (spawned agents read their own `secrets`)
- Test: `start.test.ts`, `inherit.test.ts`, `spawn-service.test.ts`

**Interfaces:**
- Consumes: `Effective.config.secrets: Record<env, key>` from the resolver (from PR 1 Task 6), and the child's copied `config/agent.yaml` (from PR 2 Task 5/6).
- Produces:
  - `start`: for each `[env, key]`, look up `secrets.key = key`. A missing row gives `Secret for <ENV> isn't set. Add it in Settings → Secrets.` (fail closed), or the constant `A secret entry in this agent's config is invalid.` when `<ENV>` fails the strict display check. The key is never in the message.
  - Test (`start.test.ts` + an assembled check): hand-write `agent.yaml` with `secrets: { GH_TOKEN: ghp_tok3nlike0value }` (no such key) → the start message is `Secret for GH_TOKEN isn't set…`, and `ghp_tok3nlike0value` appears in no error, `lastError`, event, notice or log line. Hand-write `secrets: { ghp_Tok3nLike: some-key }` → the message is the constant, and `ghp_Tok3nLike` appears nowhere. Same for the decrypt failure. Then `secretsEnv[env] = vault.open(…)`, passed to `buildAgentEnv` as today. A spawned agent uses its **own** map, so the spawner's secrets aren't read.
  - `SpawnerState` loses `secrets`. `Inherited` loses `secrets`. `dropped` is `{ projects }`. `droppedNote` names projects only.
- [ ] **Step 1: Failing tests:**
  - `inheritFrom` returns no `secrets` field.
  - The `droppedNote` for dropped projects is unchanged.
  - The start with `secrets: { GH_TOKEN: "a", GITHUB_TOKEN: "a" }` sets both env vars (Review Focus 5).
  - A missing key fails with the copy.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(server)!: secrets resolve by key; spawn grants the profile's own secrets`.

### Task 7: REST `/api/secrets` and `list_org_resources`

**Files:**
- Modify: `apps/server/src/routes/secrets.ts`, `apps/server/src/mcp/tools/org-tools.ts` (`list_org_resources`, `get_agent` effective secrets), the profiles summary route/type (from PR 2 Task 8) for the consent note
- Test: `routes/settings-routes.test.ts`, `org-tools.db.test.ts`

**Interfaces:**
- Produces:
  - routes: `GET /api/secrets` → `{ secrets }`; `POST /api/secrets` → 201 `{ secret }`; `PATCH /api/secrets/:key` → `{ secret }`; `PUT /api/secrets/:key/value` → `{ secret }`; `DELETE /api/secrets/:key` → 204, 404 when missing
  - `list_org_resources.secrets: { display_name, key, used_by: number }[]`, never values
  - `get_agent` effective secrets show `{ env, key, display_name }`
  - the profile summary gains `secretEnvNames: string[]` (sorted env names of the profile's own `secrets`), for the consent note
- [ ] **Step 1: Failing tests:**
  - The route table lists exactly these five routes, and the old `PUT /api/secrets/:name` → 404.
  - `PATCH` with `key` → 400 `Unknown field.` (done-when: the key can't be edited).
  - Every response body and tool result passes the value scan.
  - The profile summary for `designer` with `secrets: { FIGMA_TOKEN: "figma-bot-token" }` has `secretEnvNames: ["FIGMA_TOKEN"]`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(server)!: secrets API by key; org resources show display names`.

### Task 8: Assembled done-whens

**Files:**
- Test: `apps/server/src/agents/assembled.test.ts` (extend, using its fake-Claude `start.env` capture), `apps/server/src/spawning/scenario.test.ts` (extend)

- [ ] **Step 1: Write the tests:**
  - `two GitHub tokens`: create secrets `acme-bot-token` and `personal-github-token`. Save an agent with `secrets: { GH_TOKEN: acme-bot-token, GH_TOKEN_PERSONAL: personal-github-token }`. Message it. The fake's `start.env.GH_TOKEN` and `GH_TOKEN_PERSONAL` equal the two values.
  - `display name edit`: `PATCH` the display name of `acme-bot-token`. No restart is requested, and the next start's env is unchanged.
  - `spawn grants the profile's own secret`: lead `cto` with `may_spawn: [designer]` and no `FIGMA_TOKEN`, profile `designer` with `secrets: { FIGMA_TOKEN: figma-bot-token }`. The CTO spawns `designer`. The child's `start.env.FIGMA_TOKEN` is the value, and the CTO's env has none.
- [ ] **Step 2:** Run both files. Expected: PASS. A failure is a gap in Tasks 4–7: fix it there.
- [ ] **Step 3: Commit** `test(server): secrets done-whens through the assembled system`.

## Phase D — Web

Composition: no boolean-mode props. The secret row and the env row are separate components sharing a row shell. Data comes from TanStack Query options (no fetch-in-effect). Derived state, such as the derived key line, is computed during render, not synced with effects.

### Task 9: Settings → Secrets page

**Files:**
- Modify: `apps/web/src/features/settings/secrets-section.tsx`, `features/settings/forms/add-secret-form.tsx`, `features/settings/api.ts` (`secretsQueryOptions`, `useCreateSecret`, `usePatchSecret`, `useReplaceSecretValue`, `useDeleteSecret`)
- Create: `features/settings/forms/edit-secret-form.tsx`, `features/settings/secret-users-peek.tsx`
- Test: `features/settings/forms/forms.test.tsx`, a new `secrets-section.test.tsx`

**Interfaces (§13.7):**
- **List**: display name; key (mono, wraps anywhere); updated; used by as `2 profiles · 9 agents`, which opens a peek listing them with archived ones marked. Search filters by display name and key. Empty state: `No secrets yet.` plus Add secret.
- **Add sheet**: Display name. Below it, the derived key as a mono line `Key <slug> · Change` with `Can't be changed later.`; the key derives from the display name during render. Value: a masked field with the reveal eye.
- **Edit sheet**: Display name only, with the key as a read-only mono line. "Replace value" is its own action. The value is never prefilled.
- **Delete**: a Dialog with the delete copy, the users capped at 8 with Show all (archived marked), and the button `Delete secret`.
- [ ] **Step 1: Failing tests:**
  - Typing "Personal GitHub token" shows `Key personal-github-token`.
  - Submitting with a taken key shows `Key already in use.` on the key line.
  - Edit has no key input.
  - The delete dialog names the user count.
- [ ] **Step 2–4:** FAIL → implement → PASS (`pnpm --filter web vitest run src/features/settings`).
- [ ] **Step 5: Commit** `feat(web)!: Secrets page with display names and permanent keys`.

### Task 10: The `ENV: key` row in Configure and the profile editor

**Files:**
- Modify: `apps/web/src/features/config/environment-section.tsx` (from PR 1 Task 20), `features/config/insert-secret.tsx`
- Create: `features/config/secret-row.tsx`, `features/config/add-secret-row.tsx`
- Test: `features/config/environment-section.test.tsx` (new), `insert-secret.test.ts`

**Interfaces (§13.0):**
- **Add secret row**: Env name (mono; typed, never silently derived; an uppercased key may be prefilled as editable text), then Secret (a Combobox with the display name first and the key in mono as the second line), then the note slot.
- **Errors in the note slot**: the Global Constraints copy, mapped from the server issues by `path`.
- **Inline "New secret" disclosure** under the Secret field: humans only. It creates through `useCreateSecret`, then selects the new secret.
- **Secret rows**: line 1 is the `ENV` name (mono), then the display name, then the key (mono, muted). A row whose key doesn't exist is crimson: `Secret for <ENV> isn't set · Add it` (the same echo rule).
- **`insert-secret.tsx`** (`${NAME}` references in MCP env/headers) now offers the agent's or profile's **env names** that are secret-backed, not secret keys.
- [ ] **Step 1: Failing tests:**
  - Picking secret "Acme bot token" with env `GH_TOKEN` adds `secrets.GH_TOKEN = "acme-bot-token"` to the draft.
  - Env `GH_TOKEN` already in `env:` shows `Already set here: pick one.`.
  - The "New secret" disclosure is absent for an agent viewer.
  - The insert-reference list shows `GH_TOKEN`, not `acme-bot-token`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(web): assign secrets as ENV: key in Configure and profiles`.

### Task 11: The Spawning consent note

**Files:**
- Modify: `apps/web/src/features/config/spawning-section.tsx` (from PR 2 Task 13)
- Test: `spawning-section.test.tsx`

- [ ] **Step 1: Failing test:** picking profile `designer` (`secretEnvNames: ["FIGMA_TOKEN"]`) shows `Spawned agents get designer's secrets: FIGMA_TOKEN.` in the picker footer. Picking `dev` with none shows no note.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Commit** `feat(web): consent note when allowing a profile with secrets`.

## Phase E — Close

### Task 12: Docs and the sweep

**Files:**
- Modify: `README.md` (the secrets section: display name, key, `ENV: key`), `AGENTS.md` (if it describes secret names), `apps/server/src/workspace/claude-md.ts` "Managing the org" lines that describe secrets

- [ ] **Step 1:** Run `git grep -nI -E "secretNameSchema|SECRET_NAME_PATTERN|secrets\.name|/api/secrets/:name|inherited\.secrets|dropped\.secrets"`. Expected: no hits.
- [ ] **Step 2:** Update the docs, then commit `docs: secrets as ENV: key`.

### Task 13: Whole-branch review

- [ ] **Step 1:** Dispatch a fresh reviewer (superpowers:requesting-code-review) over `git diff <pr2-head>...HEAD`, with spec §17 row 3, §6, §18a, the Global Constraints and the Review Focus list. Ask specifically about:
  - any path where a value or a pasted token reaches a response, event or log;
  - any surviving name-as-env-var code;
  - any way to change a key;
  - the spawn path reading the spawner's secrets.
- [ ] **Step 2:** Fix the findings, one commit each.

### Task 14: Verification

- [ ] **Step 1:** `pnpm typecheck` → clean.
- [ ] **Step 2:** `pnpm lint` → clean.
- [ ] **Step 3:** `pnpm test` (the full suite, **once**) → all pass. Record the totals.
- [ ] **Step 4:** `pnpm build` → clean.

### Task 15: PR body

- [ ] **Step 1:** Write `/tmp/pr-kits-3.md` (never committed):
  - Title: `feat!: secrets as ENV: key (kits PR 3)`
  - "Stacked on PR 2."
  - Done-whens as checked boxes, each with its test:
    - two GitHub tokens;
    - reserved names refused;
    - a display-name edit changes no env var and restarts nobody;
    - the key can't be edited;
    - spawn grants the profile's own secrets.
  - **Reset step:** drop the database and re-enter secrets, and rewrite `secrets:` lists in hand-kept `agent.yaml`/`profile.yaml` as `ENV: key` maps.
  - Breaking changes: `PUT /api/secrets/:name`, secret names as env vars, and the spawn secret intersection are gone.
  - Not in this PR: kit secrets (PR 4).
  - Start-failure messages name the env var, never the key, and fall back to a constant when the env name isn't strictly well-formed, so no hand-edited token reaches events or the Inbox. A test proves it.
  - A missing secret marks a profile with a warning, not as invalid, so the profile stays spawnable and the child fails closed at start.
  - Verification totals.
  - Ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] **Step 2:** Report the path and the head SHA. Don't open the PR.
