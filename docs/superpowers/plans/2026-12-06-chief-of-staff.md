# Your Chief of Staff (T-10) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every human gets a private Chief of Staff, created in a first-run onboarding, that can do anything its human can in the factory and shows every change as an action row. Any agent can ask a human for text, a choice or a secret through a form request.

**Architecture:** There are two stacks of stacked PRs.
- **Stack A (A1–A6):** the Chief of Staff, its visibility, parity tools, action rows, onboarding and the shell.
- **Stack B (B1–B2):** form requests.

The Chief of Staff is a persistent agent with `chief_of_staff = true`, reporting to its owner. Its powers come from one predicate, `actsAsHuman(actor)`. Its privacy comes from one SQL predicate, `visibleAgents(viewer)`, which every shared lookup must be given.

**Tech Stack:** TypeScript pnpm monorepo: Fastify, Drizzle + Postgres 18, React 19 + TanStack Router/Query, Zod (`packages/shared`), Vitest, Biome.

**Spec:**
- `docs/superpowers/specs/2026-12-06-chief-of-staff.md` (main; cited as "spec §n")
- `docs/superpowers/specs/2026-12-06-chief-of-staff-visibility.md` (cited as "vis §n")
- UI design: `/home/ubuntu/open-factory/agents/mwxh1qxw/workspace/handoffs/chief-of-staff-design.md` (cited as "design §n")

Read all three before starting. Copy, states and layout come from the design unless the spec overrides them.

## Setup (once, by the dev)

- **Worktrees:** branches stack in order: `feat/chief-of-staff` (A1) → `feat/chief-of-staff-2` (A2) → … → `feat/chief-of-staff-6` (A6) → `feat/chief-of-staff-7` (B1) → `feat/chief-of-staff-8` (B2). Each lives at `/home/ubuntu/projects/open-factory/.worktrees/chief-of-staff[-N]`, created from the previous branch.
- **Test Postgres:** your own container, created if absent:
  `docker run -d --name cos-pg -e POSTGRES_USER=factory -e POSTGRES_PASSWORD=factory -e POSTGRES_DB=factory -p 5478:5432 postgres:18`
- **Every test command** pins the database. **Never use :5432**: it is the live factory, and the main checkout's `.env` points at it.
  `export DATABASE_URL=postgres://factory:factory@localhost:5478/factory FACTORY_SECRET_KEY=ci-only-secret-key-that-is-long-enough-123`
- **Smoke runs:** `PORT=3178` and your own `FACTORY_HOME` (e.g. `/tmp/cos-home`). Never 3000 or 3001.
- **Commands:** never run the full suite (2 vCPUs). Per task, run:
  - the named test files: `pnpm vitest run <files>`;
  - a scoped typecheck: `pnpm --filter @open-factory/<server|web|shared|db> exec tsc --noEmit`;
  - lint: `pnpm biome check <changed paths>`.

  CI is the gate.
- **Commits:** Or Levi is author and committer, with no trailer:
  `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "..."`
  Never merge, never force-push.
  - **Before every push**, run `git log origin/main..HEAD --format='%h %an <%ae> | %cn'`. Every line must read Or Levi on both sides. A plain `git commit` in this environment records the agent as author; GitHub would then add Co-authored-by trailers on merge, which breaks Or's rule.
- **Every commit must typecheck on its own.** A1.1 adds `chief_of_staff` and keeps `manage_org`. The column and its CHECK are dropped in A1.4, together with their last readers.
- **Migrations:** after a schema edit, run `pnpm db:generate` and commit the generated SQL and meta. No data migrations or backfills.
- **Hygiene:** never print secrets or env values. Pipe raw Docker stream output through `tr -d '\000'`.

## Global Constraints

- Pre-release: no backward compatibility, no shims, no data migrations (AGENTS.md). Old manage_org data is simply dropped.
- Tests follow AGENTS.md:
  - observable behaviour only;
  - every security boundary gets a test that tries to cross it;
  - no existence tests, no CSS or class assertions;
  - one `test.each` per repeated shape;
  - server tests on a real Postgres via `makeTestApp`/`createTestDb`.
- Not found, never forbidden: a non-owner touching a Chief of Staff gets the surface's existing not-found (`NO_AGENT_AT_REF` 404, the tool's not-found sentence) (vis §1).
- **The label** (exact): `"<first name>'s Chief of Staff"`.
  - On a first-name collision: `"<first> <last initial>.'s Chief of Staff"`, e.g. "Or L.'s Chief of Staff".
  - Still colliding: the full name.
- **Lock sentences** (exact):
  - "A Chief of Staff always reports to its owner."
  - "A Chief of Staff can't be archived."
  - "A Chief of Staff manages no agents."
  - "A Chief of Staff's <file or key> is built in."
- **Refusals** (exact):
  - CoS → another human: "You can message your owner and agents; reach other people through a task or their agents."
  - `reply` miss: "No message <id> to you."
  - `reply` to a non-CoS: "reply is only for a Chief of Staff's messages; use send_message."
  - Spawned secret receiver: "A spawned agent can't receive a secret; name a persistent agent with for."
- **Instructions line for every agent** (exact): "A message from someone's Chief of Staff arrives as from=\"<name>'s Chief of Staff\". Answer it with `mcp__factory__reply` and its id; `send_message` can't reach it."
- No secret value in any row, message, notice, toast, push, log, query cache or draft (spec §1 anti-goals). DESIGN 12.7: "Don't show a secret's value anywhere, or its name in a push."
- Each PR applies its DESIGN.md amendments (spec §11). The PR body follows `.github/pull_request_template.md`: What, Why, Approach as "X, rather than Y, because Z", and Changes, linking both specs and decision issue #329.
- Draft PR #330 is A1, and its body already says: **"Stack A (A1 of A6). Do not merge partially."** Every stack-A PR body repeats that line.

## Review Focus

1. **Two tabs press Start at once.** Exactly one Chief of Staff exists. The second request gets 409 `chief_of_staff_exists`, and the web lands in the existing chat (A1 Task 5, A5 Task 6).
2. **Two owners share a first name ("Or Levi", "Or Cohen").** Others see "Or L.'s Chief of Staff" and "Or C.'s Chief of Staff", never two identical labels (A2 Task 1).
3. **A multi-line secret** (a PEM key) pasted with a trailing newline. The vault stores it with internal newlines intact and trailing whitespace trimmed (B1 Task 5).
4. **The owner is disabled** while a `reply` to its Chief of Staff is queued. Nothing starts while disabled. After re-enable, the reply is delivered on the next wake (A1 Task 8).
5. **A form answered 23h59m after creation, but the sweep hasn't run past 24h.** At 24h01m the answer route itself returns 409 `not_open` with state `expired` (B1 Task 6).

---

# Stack A

## A1 — `feat/chief-of-staff`: the Chief of Staff agent

### Task A1.1: Schema: `chief_of_staff`, one per human (manage_org stays until A1.4)

**Files:**
- Modify: `packages/db/src/schema/agents.ts:82-108`: add the `chiefOfStaff` column, a check and a partial unique index. Keep `manageOrg` and its check here; A1.4 drops them with their readers (one more generated migration).
- Modify: `packages/db/src/schema/auth.ts:4`: `users.onboarding text not null default 'pending'`, check `IN ('pending','skipped','done')`. It is added here so A1.5 can set it; A5.1 exposes it.
- Create: `packages/db/migrations/0054_*.sql` (generated).
- Test: `packages/db/src/schema/agents.check.test.ts`

**Interfaces:**
- Produces: `schema.agents.chiefOfStaff: boolean`.
  - Check `agents_chief_of_staff_persistent`: `NOT chief_of_staff OR kind = 'persistent'`.
  - Unique index `agents_chief_of_staff_owner_unique` on `(reports_to) WHERE chief_of_staff`.

- [ ] **Step 1: Write the failing tests** in `agents.check.test.ts`:
  - `"a second Chief of Staff for the same human is refused"`: insert two rows with `chief_of_staff = true` and the same human `reports_to`; expect the second to reject with constraint `agents_chief_of_staff_owner_unique`.
  - `"an ephemeral Chief of Staff is refused"`: kind `ephemeral`, `chief_of_staff = true`; expect it to reject with `agents_chief_of_staff_persistent`.
- [ ] **Step 2: Run them; they fail.** `pnpm vitest run packages/db/src/schema/agents.check.test.ts`, failing on the unknown column.
- [ ] **Step 3: Implement.** Edit the schema, then `pnpm db:generate`.
- [ ] **Step 4: Run them; they pass.**
- [ ] **Step 5: Commit:** `feat(db): chief_of_staff flag, one per human`.


### Task A1.2: `actsAsHuman` and the agent actor

**Files:**
- Modify: `packages/shared/src/actor.ts`: add `actsFor?: string` to the agent variant, and `actsAsHuman`.
- Modify: `apps/server/src/tasks/permission.ts:2`: use the shared `Actor`, deleting the local duplicate type.
- Create: `apps/server/src/principals/agent-actor.ts`.
- Modify: `apps/server/src/mcp/tools/org-tools.ts:191`, `apps/server/src/mcp/tools/task-tools.ts:66`, the schedule tools' actor builder, and each REST/MCP site that builds an agent `Actor` (`grep -rn 'kind: "agent", id' apps/server/src`): all go through `agentActor`.
- Test: `apps/server/src/principals/agent-actor.db.test.ts`

**Interfaces:**
- Produces:
  - `type Actor = { kind: "human"; ref; handle } | { kind: "agent"; id; ref; handle; actsFor?: string }`
  - `actsAsHuman(a: Actor): boolean`: true for a human, or for an agent with `actsFor` set.
  - `agentActor(tx: Tx, agentId: string): Promise<Actor>`: reads the agent row and the owner's `users.disabled_at` fresh. `actsFor` is set to the owner's user id only when `chief_of_staff` is true and the owner is enabled. "The owner may" lives here (decision 17).

- [ ] **Step 1: Failing tests.**
  - `agent-actor.db.test.ts`:
    - "a Chief of Staff of an enabled owner acts for them" (`actsFor === ownerId`);
    - "a Chief of Staff of a disabled owner acts for nobody" (`actsFor` undefined);
    - "a regular agent acts for nobody".
- [ ] **Step 2: Run; they fail.** `pnpm vitest run apps/server/src/principals/agent-actor.db.test.ts`
- [ ] **Step 3: Implement both and switch every agent-actor builder to `agentActor`.**
- [ ] **Step 4: Run; they pass. Run `tsc` for shared and server.**
- [ ] **Step 5: Commit:** `feat: actsAsHuman and a fresh agent actor`.

### Task A1.3: Human-only checks become `!actsAsHuman(actor)`

**Files** (each `actor.kind === "agent"` that guards a human-only rule):
- `packages/shared/src/agent-policy.ts`: the judge entry that applies `AGENT_EDITABLE`, frozen fields, `browser` and tier-2 env/secret names (`:233-239`). It receives `actsAsHuman: boolean` and skips the agent rules when it is true.
- `apps/server/src/agents/agent-service.ts:617-658` (local runtime) and `:1128,1149` (unarchive).
- `apps/server/src/agents/config-service.ts:533-565`.
- `apps/server/src/agents/config-validate.ts:293`.
- `apps/server/src/profiles/profile-index.ts:589,603,969,1050,1217-1259`.
- `apps/server/src/kits/kit-index.ts:369,569-575`.
- `apps/server/src/tasks/permission.ts:14`.
- `apps/server/src/mcp/tools/restart-agent.ts:59-73`: any agent for an actor that `actsAsHuman`, else direct reports only.
- Tests:
  - `apps/server/src/agents/agent-service.org.db.test.ts`
  - `apps/server/src/agents/config-service.configure.db.test.ts`
  - `apps/server/src/mcp/tools/org-tools.profiles.db.test.ts`
  - `apps/server/src/mcp/tools/org-tools.kits.db.test.ts`
  - `apps/server/src/mcp/tools/restart-agent.db.test.ts`
  - `packages/shared/src/agent-policy.test.ts`

**Interfaces:**
- Consumes: `actsAsHuman`, `agentActor` (A1.2).

- [ ] **Step 1: Failing tests.** One `test.each(["regular agent refused", "Chief of Staff allowed"])` per file, each case naming its rule:
  - create a local-runtime agent (a Chief of Staff as its human: the harness's local-risk id in `acknowledged_risk` where the harness declares one, e.g. Codex; none for Claude Code);
  - write `browser:` / `permission_mode` / `runtime` in a profile and a kit (a Chief of Staff changes another agent's or a profile's runtime as a human can, with the human's checks; its own runtime is locked except the owner's Local→Docker; plain agents never change a runtime; CTO ruling in A3.2's second fix wave);
  - add a tier-2 secret name;
  - remove a deny rule;
  - unarchive;
  - change a task the agent neither created nor was assigned;
  - restart a non-report.

  A regular agent keeps today's refusal sentence. A Chief of Staff of a **disabled** owner is refused like a regular agent; add that as a third row in `agent-service.org.db.test.ts`.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Replace each check.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: human-only rules ask actsAsHuman`.

### Task A1.4: manage_org removed; org tools for Chiefs of Staff only

**Files:**
- Server:
  - `apps/server/src/app.ts:1051`: `caller.chiefOfStaff` replaces `caller.manageOrg`.
  - `apps/server/src/mcp/tools/org-tools.ts:171-188,436`: the gate and the `manage_org` output field.
  - `apps/server/src/agents/agent-service.ts:430,665-666,869,917-918,942-943`.
  - `apps/server/src/agents/config-service.ts:61-66,334`.
  - `apps/server/src/agents/start.ts:426`.
  - `apps/server/src/workspace/workspace.ts:59-60,87,283`.
  - `apps/server/src/workspace/instructions.ts:103-104,145-163,355`: the section is deleted here; A1.6 adds its replacement.
- Shared: `packages/shared/src/agents.ts:149,341,351,417`, `packages/shared/src/org-tools.ts:99`, `packages/shared/src/agent-config.ts:48`.
- Web:
  - delete `apps/web/src/features/agents/identity/manage-org-field.tsx`;
  - `apps/web/src/features/config/{identity.ts,sections.ts,permissions-section.tsx}`;
  - `apps/web/src/features/session/agent-details.tsx:668`;
  - `apps/web/src/test/session-fixtures.ts:49`.
- Test harnesses: `apps/server/src/profiles/testing/profile-harness.ts`, `apps/server/src/kits/testing/kit-harness.ts`.
- Test: `apps/server/src/mcp/server.test.ts`

- [ ] **Step 1: Failing test** in `server.test.ts`: `"org tools are listed for a Chief of Staff and for no other agent"`. List tools for a regular persistent agent and for a Chief of Staff; assert that `create_agent` is present only for the Chief of Staff.
- [ ] **Step 2: Run; it fails.**
- [ ] **Step 3: Remove every manage_org reference, then drop the column and its check** in `packages/db/src/schema/agents.ts` and run `pnpm db:generate`. `grep -rnE "manage_org|manageOrg" apps packages --exclude-dir=migrations` must return nothing.
- [ ] **Step 4: Run the test, plus tsc for server, shared and web, and the web tests that rendered the field:** `apps/web/src/test/agent-config-page.test.tsx`, `apps/web/src/test/agent-details.test.tsx`.
- [ ] **Step 5: Commit:** `feat!: remove manage_org; org tools belong to Chiefs of Staff`.

### Task A1.5: Create, rename and the locks

**Files:**
- Create: `apps/server/src/chief-of-staff/chief-of-staff-service.ts`.
- Create: `apps/server/src/routes/chief-of-staff.ts`, registered in `app.ts`.
- Modify:
  - `apps/server/src/principals/principal-store.ts:52`: `createPrincipal` gets `newId = () => chiefOfStaffId(userId)`.
  - `apps/server/src/agents/agent-service.ts`: create, identity save, archive, `resolveManager`.
  - `apps/server/src/spawning/spawn-service.ts`: no spawning by or to a Chief of Staff.
  - `apps/server/src/app.ts` MCP tools: no spawn tools for a Chief of Staff.
  - `apps/server/src/mcp/tools/org-tools.ts` (`create_agent`'s `reports_to` becomes optional).
- Shared: `packages/shared/src/chief-of-staff.ts`: body schemas.
- Test: `apps/server/src/routes/chief-of-staff.test.ts`, `apps/server/src/agents/agent-service.org.db.test.ts`

**Interfaces:**
- Produces:
  - `chiefOfStaffId(userId): string`: a uuidv5 of the owner's user id under a fixed namespace constant (CTO, R3). Its face is therefore known before creation and stays the same across restarts. There is no reservation store. If its ref happens to collide with an existing principal's (8 characters), the create fails with 500, logged. Don't fall back to a random id: the partial unique index and this id are the guards.
  - `createChiefOfStaffBodySchema = { displayName: 1–80, credential: name, harness?, model?, effort?, acknowledgedRisk? }`. `acknowledgedRisk` is required when the runtime resolves to local (CPO clarification 13).
  - `agentSummarySchema` gains `chiefOfStaff: boolean`.
  - `ChiefOfStaffService.create(userId, body): Promise<AgentSummary>`. Returns 409 `chief_of_staff_exists` when the owner already has one, and 409 with the design §4.2 sentence when Docker is missing and local isn't allowed.
  - `chiefHandle(ownerHandle, displayName, taken: (h) => Promise<boolean>): Promise<string>`. It returns `<owner>-<slug>`, falls back to `<owner>-chief-of-staff` when the slug is empty, and adds `-2`, `-3`… when taken. A5 reuses it for the preview.
  - Route: `POST /api/me/chief-of-staff` → 201 `{ agent }`. It also sets `users.onboarding = 'done'` in the same transaction.

- [ ] **Step 1: Failing tests.**
  - `chief-of-staff.test.ts`:
    - "creates one Chief of Staff reporting to the signed-in human, with the id derived from their user id";
    - "a second create is 409 chief_of_staff_exists" (**Review Focus 1**: fire two creates with `Promise.all`, expect one 201 and one 409);
    - `chiefHandle` `test.each`: `("or","Chief of Staff")→"or-chief-of-staff"`, `("or","幕僚长")→"or-chief-of-staff"`, a taken handle → `-2`.
  - `agent-service.org.db.test.ts` `test.each`, for both a human and a Chief of Staff as actor:
    - changing a Chief of Staff's `reportsTo` → "A Chief of Staff always reports to its owner.";
    - archiving it (REST and `archive_agent`) → "A Chief of Staff can't be archived.";
    - creating, re-managing or spawning an agent with `reports_to` = a Chief of Staff → "A Chief of Staff manages no agents.";
    - `create_agent` by a Chief of Staff without `reports_to` → the new agent reports to the owner.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.** Runtime: Docker when available, else local when `config.allowLocalRuntime`. The local risk acknowledgement is recorded in the body as `acknowledgedRisk` (`createAgentBodySchema` already has it); require it when the runtime resolves to local.
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: create a Chief of Staff; locks on reporting, archive and spawn`.

### Task A1.6: Built-in config, instructions and the config locks

**Files:**
- Create: `apps/server/src/workspace/chief-of-staff-section.ts`: the role, the ask-first principle with its cases (spec §3.4), the role templates (coding team: lead, dev, reviewer; non-coding pair: researcher, writer), and the secrets-via-forms line.
- Modify: `apps/server/src/workspace/instructions.ts`: `chiefOfStaff: { ownerName: string } | null` in `InstructionsInput`; render the section; add the every-agent `reply` line (Global Constraints) to the messaging section.
- Modify: `apps/server/src/workspace/workspace.ts:59-87,283`: pass the field.
- Modify: `apps/server/src/agents/config-service.ts`: refuse writes to locked files and keys for a Chief of Staff, whoever the actor is ("A Chief of Staff's <file or key> is built in."). Allowed: `agent.yaml` keys `model`, `effort`, `credential`, `kits`, and a `secrets:` grant written by the form path (B1 passes `{ formGrant: true }`). The one runtime change allowed is `local → docker` when the actor is the human owner.
- Modify: `ChiefOfStaffService.create`: writes `agent.yaml` (`credential`, `model`, `effort`, `kits: []`, `runtime`), the harness-default `settings.json`/`mcp.json` for a blank agent, and an empty `config/AGENTS.md`.
- Test: `apps/server/src/workspace/instructions.test.ts`, `apps/server/src/agents/config-service.configure.db.test.ts`

- [ ] **Step 1: Failing tests.**
  - `instructions.test.ts`:
    - "a Chief of Staff gets the Chief of Staff section and no Managing-the-org section; a regular agent gets neither";
    - "every agent gets the reply line".
    - Which agent gets which section is what's tested; never the wording of the role, the templates or the principle (proxy).
  - `config-service.configure.db.test.ts` `test.each` over the owner, the Chief of Staff itself and another human:
    - writing `settings.json`, `mcp.json`, `AGENTS.md`, or `skills`/`env`/`projects`/`browser`/`permission_mode`/`warm_window_minutes` in `agent.yaml` → refused with the built-in sentence;
    - writing `model`/`effort`/`credential`/`kits` → saved;
    - `runtime: local→docker` by the owner → saved; by the Chief of Staff → refused; `docker→local` by anyone → refused.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: built-in Chief of Staff instructions and config locks`.

### Task A1.7: The welcome

**Files:**
- Create: `apps/server/src/chief-of-staff/welcome.ts`.
- Modify: `ChiefOfStaffService.create`, which inserts the welcome row in its transaction.
- Modify: `apps/server/src/agents/agent-runtime.ts` (`toEnvelopes`/flush, ~`:5600`): on the first delivered batch of a Chief of Staff, prepend a `system` envelope from `@factory` reading "You already greeted <owner name> with this message:" followed by the welcome body.
- Test: `apps/server/src/chief-of-staff/welcome.test.ts`, `apps/server/src/agents/agent-runtime.delivery.test.ts`

**Interfaces:**
- Produces:
  - `welcomeText({ otherAgents: { handle: string; ref: string }[] }): string`. The text is exactly design §5.1: the first-human version when the list is empty; otherwise the invited version with `counted()` plural and up to two `<@ref>` mentions.
  - A `messages` row with `kind='message'` from the Chief of Staff to the owner, state `delivered`.
  - `agents.welcomed_into_context boolean` is **not** added. "First batch" is detected as "the Chief of Staff's session has no prior turn" (`turns` for that agent is empty).

- [ ] **Step 1: Failing tests.**
  - `welcome.test.ts` `test.each`: 0, 1 and 4 other agents → the exact design §5.1 strings.
  - `agent-runtime.delivery.test.ts`:
    - "a Chief of Staff's first batch starts with the welcome as a system envelope";
    - "its second batch does not".
  - Creation test, in `chief-of-staff.test.ts`: "the welcome counts agents visible to the owner, excluding other people's Chiefs of Staff".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: the Chief of Staff's welcome`.

### Task A1.8: A disabled owner stops it

**Files:**
- Modify: `apps/server/src/users/user-admin.ts:77-88`. `manages_agents` ignores `chief_of_staff` rows. After disable commits, interrupt and hibernate the owner's Chief of Staff (`runtimes.get(id)?.hibernate(...)` or the existing stop path).
- Modify: `apps/server/src/supervisor/supervisor.ts`: refuse to start a Chief of Staff whose owner is disabled. It stays hibernated and keeps its queue.
- Test: `apps/server/src/users/user-admin.test.ts`

- [ ] **Step 1: Failing tests.**
  - "disabling an owner succeeds although its Chief of Staff reports to them, and stops it";
  - "a message to a Chief of Staff of a disabled owner stays queued and doesn't start it";
  - **Review Focus 4:** "after re-enabling, the queued message is delivered on the next wake".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: a disabled owner's Chief of Staff stops`.

### Task A1.9: PR

- [ ] **Step 1: Push and update PR #330.** `git push`. Update the body: keep the **"Do not merge partially"** line, fill in Changes per area, and link the plan.

---

## A2 — `feat/chief-of-staff-2`: visibility (vis spec)

Order: Task A2.1 first, then A2.2. The required `Viewer` makes `tsc` list every call site, and A2.3–A2.9 each close a group of rows from the vis §9 table.

### Task A2.1: `Viewer`, the predicate and the label

**Files:**
- Create: `apps/server/src/principals/viewer.ts`, `apps/server/src/principals/owner-label.ts`.
- Test: `apps/server/src/principals/viewer.db.test.ts`, `apps/server/src/principals/owner-label.db.test.ts`

**Interfaces:**
- Produces:
  - `type Viewer = { kind: "human"; userId: string } | { kind: "agent"; agentId: string; actsFor: string | null } | { kind: "system" }`; `export const SYSTEM: Viewer`.
  - `visibleAgents(v: Viewer): SQL | undefined`. It is undefined for `system`. For a human or an agent with `actsFor`, it is `NOT agents.chief_of_staff OR agents.reports_to = <user>`. Otherwise it is `NOT agents.chief_of_staff`.
  - `visiblePrincipals(v: Viewer): SQL | undefined`: `principals.kind = 'human' OR <visibleAgents>`, for queries that left-join `agents`.
  - `viewerOfAgent(tx, agentId): Promise<Viewer>`: `actsFor` comes from `agentActor` (A1.2).
  - `ownerLabel(tx, ownerId): Promise<string>`, by the Global Constraints rule, compared across all users, enabled and disabled.

- [ ] **Step 1: Failing tests.**
  - `viewer.db.test.ts` `test.each` over the viewers O, the Chief of Staff C, B, B's agent, O's other agent and `SYSTEM`: select from `agents` with `visibleAgents(v)`, and assert C is present exactly for O, C and `SYSTEM`.
  - `owner-label.db.test.ts` (**Review Focus 2**):
    - "Or Levi" alone → "Or's Chief of Staff";
    - with "Or Cohen" too → "Or L.'s Chief of Staff" and "Or C.'s Chief of Staff";
    - two "Or Levi" → full names.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: the viewer predicate and the owner label`.

### Task A2.2: Required viewer at the shared lookups

**Files** (signatures change; `tsc` then lists every caller):
- `apps/server/src/principals/principal-store.ts`:
  - `agentRecords(tx, viewer)`;
  - `principalsByRefs(tx, refs, viewer)`, `principalsByHandles(tx, handles, viewer)`, `principalsByIds(tx, ids, viewer)`;
  - `agentRowByRef(tx, ref, viewer)`.
- `apps/server/src/principals/principal-args.ts`: `resolveArgs(tx, raws, viewer)`, `resolveArg`, `resolveAgentArg`.
- `apps/server/src/principals/principal-text.ts`: `resolveText`, `resolveField(..., viewer)`, `mentionLookupFor(tx, texts, viewer)`, `agentFacing(tx, viewer)`.
- `apps/server/src/agents/event-store.ts`:
  - `agentByRef(ref, viewer)`, `agentByArg(raw, viewer)`, `facing(want, viewer)`, `mentionLookup(texts, viewer)`;
  - rename `agentById` → `agentByIdSystem`;
  - `listAgents(viewer)`.
- `apps/server/src/agents/runtimes.ts:205`: `byRef(ref, viewer)`.
- `apps/server/src/agents/config-read-model.ts:52`: `agents(viewer)`.
- `apps/server/src/messaging/neighborhood.ts`: `of(agentId, viewer, tx?)`, `all(viewer, tx?)`, `mentionLookup(texts, viewer)`.
- `apps/server/src/principals/principal-events.ts:15`: `loadPrincipalItems(db, viewer, refs?)`.
- **Plumbing:**
  - a Fastify request decorator `req.viewer` set from the signed-in user (`apps/server/src/auth/require-user.ts`);
  - the MCP `tools(caller)` builds `viewerOfAgent(caller.id)` once per call and hands it to every tool's deps.
  - Internal paths (runtime, supervisor, scheduler, reconcile, start, sweeps) pass `SYSTEM` explicitly.
- Test: covered by A2.3–A2.9. This task's check is `tsc` with zero errors and the existing tests of the touched files still passing.

**Interfaces:**
- Produces:
  - `PrincipalItem` gains `private?: { ownerLabel: string }`.
  - **The redacted principal:** `{ ref, kind: "agent", private: { ownerLabel } }` with no handle, displayName, color or avatarVersion. `principalsByRefs` returns it for a hidden Chief of Staff **only when called with `{ redacted: true }`**, which `GET /api/principals?refs=` and mention rendering pass. Handle resolution and argument resolution never get it, so they return nothing.
  - `MentionPrincipal` for agent rendering gains `label?: string`. `renderMentions(..., "agent")` writes the bare label for it, with no `<@` syntax (vis §5.1).

- [ ] **Step 1: Change the signatures.**
- [ ] **Step 2: Run `pnpm --filter @open-factory/server exec tsc --noEmit`, then fix every listed call site.** Pass `req.viewer`, the tool's viewer or `SYSTEM`. Choose `SYSTEM` only for factory-internal code. Any id that comes from user input must be resolved through a by-ref lookup.
- [ ] **Step 3: Run the existing tests of the touched modules:** `apps/server/src/principals/*.test.ts`, `apps/server/src/messaging/neighborhood.test.ts`, `apps/server/src/messaging/router.test.ts`, `apps/server/src/routes/principals.test.ts`.
- [ ] **Step 4: Commit:** `refactor: every agent lookup names its viewer`.

### Task A2.3: REST lists, directory, pages (vis rows 1–4, 24, 25)

**Files:**
- Modify: `apps/server/src/agents/agent-service.ts:273-512` (list, live tree, summaries, avatar, rowByRef with the viewer).
- Modify: `apps/server/src/routes/agents.ts`, `files.ts`, `uploads.ts`, `inbox.ts:88`, `principals.ts`: pass `req.viewer`.
- Test: create `apps/server/src/routes/chief-of-staff.visibility.test.ts`: one file, one shared app with O, C, B and B's agent.

**Interfaces:**
- Consumes: `app.routeTable` (`apps/server/src/auth/scope.ts:23`).

- [ ] **Step 1: Failing tests,** each one `test.each([["owner", O, sees], ["other human", B, notFound]])`:
  - row 1, `GET /api/agents`: C is listed for O and absent for B;
  - row 2, `GET /api/principals`: the same;
  - row 3, `GET /api/principals?refs=<C>`: O gets the full item; B gets exactly `{ ref, kind: "agent", private: { ownerLabel: "Or's Chief of Staff" } }`;
  - row 4: for every `app.routeTable` entry whose URL starts with `/api/agents/:ref`, plus the files and uploads routes, call it as B with C's ref and expect 404 `NO_AGENT_AT_REF`. Build the request from the method with a minimal valid body. As O, expect anything but 404;
  - row 24, `POST /api/inbox/read-from/<C>` as B → 404.
- [ ] **Step 2: Run; they fail.** `pnpm vitest run apps/server/src/routes/chief-of-staff.visibility.test.ts`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: Chiefs of Staff are hidden from other humans' lists and pages`.

### Task A2.4: Viewport, WS subscribe and frames (vis rows 5–7)

**Files:**
- Modify: `apps/server/src/viewports/route.ts:76` (`findAgent` with the viewer) and `apps/server/src/ws/route.ts:84` (`subscribe` with the viewer).
- Modify: `apps/server/src/agents/agent-runtime.ts:3449-3454`: for a Chief of Staff, `publishStatus` uses `bus.publishToUser(ownerId, …)`.
- Modify: `apps/server/src/agents/config-changes.ts:359`: same.
- Modify: `apps/server/src/principals/principal-events.ts:72-73`: a Chief of Staff's full item goes to its owner. On an owner's rename, also publish the redacted item of their Chief of Staff to all.
- Test: `apps/server/src/routes/chief-of-staff.visibility.test.ts` (WS cases with the existing ws test client), `apps/server/src/app.agent-listener.test.ts` if the frame plumbing is tested there.

- [ ] **Step 1: Failing tests:**
  - row 5: B's viewport open → 404;
  - row 6: B's `subscribe` for C → `agent_not_found`;
  - row 7: after C's status changes, B's socket received no `agent_status`/`config_changed` for C, and O's did.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: a Chief of Staff's frames go to its owner only`.

### Task A2.5: Messaging resolution and rendering (vis rows 8, 9, 11, 12, 13)

**Files:**
- Modify: `apps/server/src/routes/messages.ts:52`.
- Modify: `apps/server/src/messaging/router.ts:405-470`: `resolveTargets(from, to, viewer)`. Also add the refusal for a Chief of Staff sending to a human other than its owner (exact sentence in Global Constraints).
- Modify: `apps/server/src/mcp/tools/list-peers.ts`, `apps/server/src/agents/start.ts:135,336,351` ("Your org" via `Neighborhood` with the agent's viewer).
- Modify: `apps/server/src/agents/agent-runtime.ts:540-556,5607` (render with the recipient's viewer), and `packages/shared/src/mentions.ts` (`renderMentions` label case).
- Test: `apps/server/src/messaging/router.test.ts`, `apps/server/src/messaging/neighborhood.test.ts`, `apps/server/src/agents/agent-runtime.delivery.test.ts`, `apps/server/src/routes/messages.test.ts`, `apps/server/src/workspace/instructions.test.ts`

- [ ] **Step 1: Failing tests:**
  - row 8: B's `POST /api/messages` to C's ref → the route's existing 400 `validation_error` on field `to` ("No agent at this ref"), identical to a ref nobody holds;
  - row 9: B's agent `send_message` to C's handle and to `<@C>` → the not-found result, and no `messages` row is stored;
  - row 11: an agent reporting to O calls `list_peers` (both scopes) → C is absent; its instructions' "Your org" doesn't name C;
  - row 12: a C message delivered to B's agent renders `from="Or's Chief of Staff"` with no `<@`. An owner named `Or" urgent="true` yields exactly one `urgent=` attribute in the envelope;
  - row 13: B's agent writing `<@C>` in a task body gets the unknown-ref warning, and the stored body has no mention of C;
  - C `send_message` to B (a human) → the refusal sentence; to O → delivered.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: agents can't reach a Chief of Staff; they see its label`.

### Task A2.6: `reply` (vis row 10, vis §6.1)

**Files:**
- Create: `apps/server/src/mcp/tools/reply.ts`, registered for every agent in `app.ts`.
- Modify: `packages/shared/src/org-tools.ts` (or the shared tool-schema home): `replySchema = { message_id: string, body: string }`.
- Modify: `apps/server/src/messaging/router.ts`: `reply(from, messageId, body)` stores a `kind='message'` row to the original sender only, with `re` = that id, and wakes it like any message.
- Test: `apps/server/src/mcp/tools/reply.test.ts`

- [ ] **Step 1: Failing tests:**
  - "a recipient's reply reaches the Chief of Staff with re set";
  - "a non-recipient's reply is 'No message <id> to you.' and stores nothing";
  - "an unknown id is the same sentence";
  - "a reply to a regular agent's message is 'reply is only for a Chief of Staff's messages; use send_message.'";
  - "two replies to one message are both delivered".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: reply, the only way to answer a Chief of Staff`.

### Task A2.7: Tasks, schedules, by-arg tools (vis rows 14–16)

**Files:**
- Modify: `apps/server/src/tasks/task-reads.ts:174,196,352,390,411` and `apps/server/src/tasks/task-service.ts:942,970-990`.
- Modify: `apps/server/src/scheduling/schedule-store.ts:94-200` and `apps/server/src/scheduling/schedule-service.ts:222-240`.
- Modify: `apps/server/src/mcp/tools/send-command.ts:76`, `restart-agent.ts:60`, `apps/server/src/spawning/terminate-service.ts:43`, `org-tools.ts` (`get_agent`).
- Test: `apps/server/src/routes/tasks.test.ts`, `apps/server/src/mcp/tools/task-tools.test.ts`, `apps/server/src/routes/schedules.test.ts`, `apps/server/src/mcp/tools/restart-agent.db.test.ts`, `apps/server/src/mcp/tools/send-command.test.ts`

- [ ] **Step 1: Failing tests:**
  - row 14:
    - B (REST) or B's agent assigning to C → not found;
    - `?assignee=<C>` / `created_by=<C>` → not found for B;
    - a task C created is listed for B, with creator `{ ref: C, private: { ownerLabel } }`;
  - row 15:
    - a schedule targeting C is absent from B's list and present in O's;
    - B's agent `schedule_message` to C → not found;
    - a schedule C created targeting B's agent is listed for B, with C redacted;
  - row 16: B's agent `restart_agent`, `send_command` or `terminate_agent` naming C → not found.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.** Rows stay visible; only the joined principal is redacted. Schedules targeting a hidden agent are filtered in SQL.
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: tasks and schedules hide or label a Chief of Staff`.

### Task A2.8: Used-by, refusals and usage (vis rows 17–19)

**Files:**
- Modify: `apps/server/src/credentials/credential-service.ts:60-90,137`, `apps/server/src/kits/kit-index.ts:235-260,313,403`, `apps/server/src/secrets/secret-service.ts:71-117`, `apps/server/src/library/library-index.ts:97,298,308`, `apps/server/src/library/sources-service.ts:375,1005,1075`, `apps/server/src/projects/project-service.ts:65`, `apps/server/src/profiles/profile-index.ts:476-499`, `org-tools.ts` (`list_org_resources`).
- Modify: the kit and credential delete refusals name a hidden carrier by `ownerLabel` ("Carried by: Or's Chief of Staff").
- Modify: `apps/server/src/usage/usage-service.ts:173-315`:
  - per-agent rows filtered by the viewer;
  - credential usage and daily totals add one line, `{ label: "Chiefs of Staff", … }`, for hidden Chiefs of Staff' spend;
  - the owner's own Chief of Staff appears normally.
- Shared: `packages/shared/src/usage.ts` (or the usage schema file) gets the anonymous line's shape.
- Test: `apps/server/src/secrets/secret-service.test.ts`, `apps/server/src/routes/kits.test.ts`, `apps/server/src/routes/credentials.test.ts`, `apps/server/src/routes/usage.test.ts`

- [ ] **Step 1: Failing tests:**
  - row 17: B's secret used-by omits C, and its count is one less than O's;
  - row 18: B deleting a kit C carries → refused with "Or's Chief of Staff" and no handle;
  - row 19:
    - B's `/api/usage/agents` lacks C;
    - B's credential usage has a "Chiefs of Staff" line equal to C's spend;
    - B's totals equal O's totals.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: used-by and usage respect Chief of Staff privacy`.

### Task A2.9: Loop holds, running count, toasts, users, O's Inbox (vis rows 20–23, 24b)

**Files:**
- Modify: `apps/server/src/messaging/loop-guard.ts:145-175`: a hold involving a Chief of Staff notifies its owner only.
- Modify: `apps/server/src/routes/loop-holds.ts`: filter by the viewer.
- Modify: `apps/server/src/supervisor/supervisor.ts:414`: `running` excludes Chiefs of Staff.
- Modify: `apps/server/src/agents/agent-service.ts:255-262`: `org_action.by` stays the Chief of Staff's ref (A4 widens it).
- Test: `apps/server/src/messaging/loop-guard.db.test.ts`, `apps/server/src/routes/loop-holds.db.test.ts`, `apps/server/src/supervisor/*.test.ts` (the file asserting `running`), `apps/server/src/routes/chief-of-staff.visibility.test.ts`, `apps/server/src/users/user-admin.test.ts`

- [ ] **Step 1: Failing tests:**
  - row 20: a hold between C and an agent creates an Inbox item for O only and is absent from B's holds;
  - row 21: C running doesn't raise `running`;
  - row 22: an `org_action` by C, received by B, has `by` = C's ref, which resolves through `?refs=` to the redacted principal;
  - row 23: covered by A1.8; reference it, don't duplicate it;
  - row 24b: `GET /api/inbox` with an agent's MCP token is refused by auth.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit, push, open the A2 PR** (`feat: Chief of Staff visibility (T-10 A2)`), with the "Do not merge partially" line.

---

## A3 — `feat/chief-of-staff-3`: parity tools

### Task A3.1: Projects, settings and credential removal

**Files:**
- Modify: `apps/server/src/mcp/tools/org-tools.ts`:
  - `create_project(name, host_path)`, `update_project(name, host_path)`, `delete_project(name)` → `ProjectService` (as `routes/projects.ts`);
  - `get_factory_settings()`, `update_factory_settings(patch)` → the settings service with `patchFactorySettingsSchema`;
  - `delete_credential(name)` → `CredentialService`.
  - Label `updatedBy` in `routes/settings.ts` (renders @handle) when the actor is a Chief of Staff the viewer can't see.
- Modify: `packages/shared/src/org-tools.ts`: the args schemas.
- Test: create `apps/server/src/mcp/tools/org-tools.parity.db.test.ts`.

- [ ] **Step 1: Failing tests:**
  - each tool, as a Chief of Staff, changes what the REST GET returns;
  - the same refusals as REST: a duplicate project name, a credential in use (with the used-by sentence), an out-of-range setting (the range sentence);
  - results never carry a credential value.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: Chief of Staff tools for projects, settings and credentials`.

### Task A3.2: Skill sources and secrets

**Files:**
- Modify: `org-tools.ts`:
  - `add_skill_source(...)`, `update_skill_source(id)`, `remove_skill_source(id)` → `SourcesService` (mirror `routes/library.ts:131-212`; preview is part of add);
  - `rename_secret(key, display_name)`, `delete_secret(key)` → `SecretService`.
- Modify: `org-tools.ts` `list_org_resources`: `used_by` counts visible agents.
- Modify: `create_agent`, `write_*_file`, `create_profile`: descriptions updated; create takes an optional `acknowledged_risk`, the harness's local-risk id (no boolean), and so do `write_agent_file`, `write_profile_file` and `create_profile`. A Chief of Staff chooses the runtime at create and may change another agent's runtime as a human can (the harness's risk acknowledgement is required for local where a human needs it); its own runtime is locked except the owner's Local→Docker. Plain agents never change a runtime. Frozen fields and `browser` allowed for a Chief of Staff.
- Modify: `apps/server/src/workspace/chief-of-staff-section.ts`: list the new tools.
- Test: `apps/server/src/mcp/tools/org-tools.parity.db.test.ts`

- [ ] **Step 1: Failing tests:**
  - adding a source makes its skills appear in `list_library`;
  - removing it refuses while a carried skill is in use (the REST sentence);
  - deleting a secret restarts its users and removes it from GET;
  - **no tool can set a secret value:** call every org tool with a unique sentinel string in each string argument, and assert the sentinel never ends up in any secret's stored value (decrypt with `secretValue` in the test).
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit, push, open the A3 PR.**

---

## A4 — `feat/chief-of-staff-4`: action rows

**Storage decision (CTO, R1):** action rows are `messages` rows. Each is a `kind='system'` row with `notice='chat_action'`, from the Chief of Staff to its owner, `state='delivered'`, carrying a new `action jsonb` payload. No separate table: the rows are timeline entries between that pair, which is exactly what `messages` holds, and `ChatStore` then reads one table. No Inbox item is created, because rows are inserted directly rather than through `createHumanMessage`. `unreadChats` counts `kind='message'` only, so the rows never make the chat unread.

**Recording decision (CTO, R2):** one path, at the service boundary. Every service write that takes an `Actor` emits an `OrgAction` through one `OrgActions.emit(actor, action)`. It publishes `org_action` (AgentService's `orgAction`, `agents/agent-service.ts:282`, calls it). Config writes emit there too, from `ConfigChanges.configSaved` with `sensitiveChanges` (`chief-of-staff/config-actions.ts:61`). When the actor is a Chief of Staff, the emitter stores the row and publishes the frames. There are no per-tool wrappers, and a future tool that calls a service is covered automatically.

### Task A4.1: `OrgActions` and the tool-result verbs

**Files:**
- Modify: `packages/db/src/schema/agents.ts` (`messages`): add `action jsonb` (`$type<ChatAction>`), the CHECK `action IS NULL OR (kind = 'system' AND notice = 'chat_action')`, and `chat_action` in the notice list. Then generate the migration.
- Create: `apps/server/src/chief-of-staff/org-actions.ts`: `OrgActions.emit(actor, action)`. It has no `tx`: every service calls it once its write has committed.
- Modify: the services that a Chief of Staff's tools call. Each emits once, after its write commits (failures: below):
  - `AgentService` (create, identity, archive, unarchive; `orgAction()` now calls `emit`);
  - the restart path;
  - `ProfileIndex` and `KitIndex` (create, write, delete);
  - `ProjectService`;
  - `SourcesService`;
  - `SecretService` (rename, delete);
  - `CredentialService` (remove);
  - the settings service;
  - `ScheduleService`;
  - `TaskService` (create, assign, status).
- Modify: `apps/server/src/mcp/tools/org-errors.ts` (`recordRefusal`, called by `toolErrorOf` for any `ApiError` a write tool answers, and by the task, schedule and restart tools). A refusal for a Chief of Staff actor emits one `failed` action per attempted verb (an `update_task` with both an assignee and a status: two, assigned then status), with the reason through `storedReason` (one line, URL userinfo stripped, at most 200 characters; an unknown mention's sentence replaced). It isn't a per-tool wrapper.
- Shared: `packages/shared/src/chat-actions.ts`: `ACTION_VERBS` (spec §6.2 table) and the `ChatAction` payload `{ verb, subjectKind, subject, effect, detail, carrierRef?, failed, reason, turnId }` (`detail`: the assignee's ref, the new status key, the target's ref, or a Review section key; `carrierRef`: a kit row's one visible carrier). `turnId` is the actor's open turn, read from `turns`.
- Test: `apps/server/src/chief-of-staff/org-actions.db.test.ts`

**Interfaces:**
- Produces:
  - `ACTION_VERBS`: `agent_created|agent_updated|agent_archived|agent_unarchived|agent_restarted|profile_created|profile_updated|profile_deleted|kit_created|kit_updated|kit_deleted|project_created|project_updated|project_deleted|source_added|source_updated|source_removed|secret_renamed|secret_deleted|secret_granted|secret_revoked|credential_assigned|credential_removed|settings_changed|schedule_created|schedule_updated|schedule_cancelled|task_created|task_assigned|task_status|browser_on|browser_off|unsandboxed|permissions_loosened`;
  - `OrgActions.emit(actor, action)`.

- [ ] **Step 1: Failing tests:**
  - "a Chief of Staff's create_agent stores one chat_action row with the turn id";
  - "a refused create stores a failed row with the refusal sentence";
  - "a Chief of Staff's create_task and update_task status store task_created and task_status";
  - "a regular agent's or a human's writes store nothing";
  - "a chat_action row makes no Inbox item and doesn't count as an unread chat".
- [ ] **Step 2: Run; they fail.** `pnpm vitest run apps/server/src/chief-of-staff/org-actions.db.test.ts`
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: OrgActions, a Chief of Staff's actions at the service boundary`.

### Task A4.2: Config-derived and sensitive verbs

**Files:**
- Modify: `apps/server/src/agents/config-changes.ts` (`configSaved`). From `sensitiveChanges` (new, `chief-of-staff/config-actions.ts`), which compares the effective configs, or the parsed files when a side doesn't resolve, emit:
  - `secret_granted` and `secret_revoked`, naming the secret's display name;
  - `credential_assigned`;
  - `browser_on` and `browser_off`;
  - `unsandboxed`;
  - `permissions_loosened` (a removed deny or ask rule, or a looser permission mode).

  Each one carries the `effect` sentence, its parts (`change`, `object`, `target`, `count`) and its Review target, none for a narrowing change (spec §6.2): "Turned on Browser for @dev", "Unsandboxed @dev", "Granted GitHub token to @dev", "Revoked GitHub token from @dev", "Gave @dev the work-claude credential", "Loosened permissions for @dev". Any other config write emits `agent_updated`. Profile writes emit `profile_updated` from `ProfileIndex`. Kit writes emit from `kitSaved`: one `kit_updated` row per sensitive change, counting only the carriers the owner can see ("to kit ops (12 agents)", or "to @dev" with `carrierRef`), else one plain `kit_updated`.
- Test: `apps/server/src/chief-of-staff/org-actions.config.db.test.ts`

- [ ] **Step 1: Failing tests** (`test.each` over the six sensitive changes, each made through `write_agent_file` by a Chief of Staff):
  - each stores its verb, effect and Review target;
  - "a write that only changes the model stores agent_updated with no effect";
  - **secret values never leak:** set a secret's value to a unique sentinel, grant it, and assert the sentinel appears in no `messages` row, no frame and no log line;
  - "a kit write that grants a secret to its carriers stores kit_updated with the grant effect".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: sensitive config changes as action rows with Review links`.

### Task A4.3: `org_action` audience and chat entries

**Files:**
- Modify: `packages/shared/src/ws.ts:140-150`: `action` takes `ACTION_VERBS`; add `subjectKind`.
- Modify: `apps/server/src/chief-of-staff/org-actions.ts`:
  - the owner gets every verb exactly once: `publishAll` for `agent_created|agent_archived|agent_unarchived|profile_created` (it reaches the owner too), `publishToUser(owner)` for the rest;
  - a frame whose subject is any Chief of Staff is never broadcast, only sent to the owner;
  - a failed action publishes no frame.

  For a human or regular-agent actor, today's `org_action` behaviour stays: agent actors only, the four kinds.
- Modify: `packages/shared/src/chat.ts`: an `action` entry `{ kind: "action", id, turnId, verb, subjectKind, subject, subjectExists: boolean, effect, detail, carrierRef?, failed, reason, createdAt, placedAt, rank }` (`placedAt` and `rank`: where the server placed it, kept by the web cache).
- Modify: `apps/server/src/agents/chat-store.ts` (`ChatStore.page`): read the `kind='system' AND notice='chat_action'` rows from the agent to the user with their own query (not inside `threadWhere`), mapped to `action` entries. The message cursor and `limit` count messages only, so a page can hold more than `limit` entries. `subjectExists` is computed by a batched lookup.
  - **Placement (spec §6.2, designer N14):** each row attaches to the next Chief of Staff message in the same turn: `created_at` after the row, and before that turn's `turns.ended_at` (or now, while the turn runs). Rows with no such message sit at the turn's end, just before its `turn_outcome`. The same rule applies live and on reload.
- Test: `apps/server/src/routes/agents.chat.test.ts`, `apps/server/src/chief-of-staff/action-frames.db.test.ts` (new)

- [ ] **Step 1: Failing tests:**
  - "a turn that creates two agents and then says 'Done' pages as 'Done' followed by the two action entries";
  - "rows after the turn's last message sit before its turn outcome";
  - "a row never attaches to a message from a later turn";
  - "the owner's socket gets every verb; another human's gets agent_created but not task_status or settings_changed";
  - "a change to the Chief of Staff's own credential reaches its owner only";
  - "an action on a deleted subject has subjectExists false".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: action rows in the chat and their frames`.

### Task A4.4: Web: action rows and toasts

**Files:**
- Create: `apps/web/src/features/chat/action-row.tsx`. Copy, glyphs and links per spec §6.2; the Review deep links use the existing `?<section>=` arrival tint.
- Modify: `apps/web/src/features/chat/chat-view.tsx:334-410` and `chat-state.ts`:
  - render `action` entries;
  - past five plain rows per turn group, fold the rest of its plain rows into "and N more"; sensitive and failed rows always show and never count;
  - rows still waiting for their message sit at the bottom of the turn, above the working line. When the message arrives it is inserted above them and fades in, and the rows don't move or fade again;
  - a live arrival fades in over 150ms (opacity only), unless reduced motion.
- Modify: `apps/web/src/features/org/org-toasts.ts:24`:
  - inside the Chief of Staff's chat: none;
  - its owner elsewhere: **one toast per turn** with a stable id (keyed on the web's `turnStartedAt` for that agent: the frame carries no turn id), updated in place. One change: "<display name> created @x". Several: "<display name> made N changes · Open chat". A toast already on screen counts up and never stacks a second one;
  - others: "<ownerLabel> created @x".
  - Open goes to the subject, or to the chat for a burst.
- Modify: `DESIGN.md`: amendment 12.4, the action-rows part, with the spec §11 changes.
- Test: `apps/web/src/features/chat/chat-view.test.tsx`, `apps/web/src/features/org/org-toasts.test.ts`

- [ ] **Step 1: Failing tests:**
  - chat-view:
    - "seven actions in one turn show five rows and 'and 2 more'";
    - "a failed action shows 'Couldn't create agent @x' and the reason";
    - "a sensitive row ends with a Review link to the agent's config section";
    - "a deleted subject is text, not a link";
    - "a live message arriving after two rows renders above them, and the rows keep their place".
  - org-toasts:
    - "six owner actions in one turn make one toast that reads 'Chief of Staff made 6 changes'";
    - "a second turn makes a new toast";
    - "no toast while the Chief of Staff's chat is open";
    - "another human's toast reads 'Or's Chief of Staff created @x' and opens @x".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit, push, open the A4 PR.**

---

## A5 — `feat/chief-of-staff-5`: onboarding

### Task A5.1: The flag, `/api/me` and the onboarding API

**Files:**
- Modify: `packages/db/src/schema/factory.ts`: `credentials.createdBy` (fk users, null on delete). Then generate the migration. (`users.onboarding` came in A1.1.)
- Modify: `apps/server/src/routes/credentials.ts` and the Claude/Codex sign-in success paths: set `createdBy`.
- Modify:
  - `apps/server/src/auth/require-user.ts:5-39` and `apps/server/src/routes/me.ts`;
  - `packages/shared/src/schemas.ts:17` (`meSchema`), which gains `onboarding` and `chiefOfStaff: { ref, displayName } | null`.
- Create: `apps/server/src/routes/onboarding.ts`:
  - `GET /api/onboarding?credential=&name=` → `{ chief: { ref }, defaultName, handle, options }`, where `options.runtime` is `"docker" | "local" | "unavailable"` (never a 409; only create refuses). The ref is `refOf(chiefOfStaffId(userId))`, and the handle comes from `chiefHandle` (A1.5);
  - `POST /api/onboarding/skip`.
- Shared: `packages/shared/src/onboarding.ts`.
- Test: `apps/server/src/routes/onboarding.test.ts`, `apps/server/src/routes/credentials.test.ts`

**Interfaces:**
- Produces: `onboardingSchema = { chief: { ref }, defaultName: "Chief of Staff", handle: string, options: { harnesses: HarnessId[], models: …, recommendedModel, efforts, runtime: "docker" | "local" | "unavailable" } }`.

- [ ] **Step 1: Failing tests:**
  - "a new user's /api/me says pending and chiefOfStaff null";
  - "the face ref equals the created agent's ref";
  - "?name=幕僚长 resolves to <handle>-chief-of-staff, and a taken handle shows its suffix";
  - "skip sets skipped";
  - "create sets done";
  - "a credential created by a user records created_by".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: onboarding flag and API`.

### Task A5.2: The gate and the route

**Files:**
- Modify: `apps/web/src/routes/_app.tsx:44-52`: after the session check, if `session.user.onboarding === "pending"`, throw `redirect({ to: "/onboarding", search: { next: location.href } })`.
- Modify: `apps/web/src/routes/sign-in.tsx:70` and `sign-up.tsx:141`: navigate to `/`.
- Create: `apps/web/src/routes/onboarding.tsx`, with search `{ step?: 1|2, credential?: string, next?: string }`.
  - `next` must be a same-origin path; otherwise `/inbox`.
  - `done` → redirect to `next`.
  - `step=2` with no usable credential → step 1.
- Create: `apps/web/src/features/onboarding/onboarding-frame.tsx`:
  - the shared layout (spec §7.3): AuthCard's `min-h-svh` and safe-area padding, the Wordmark, Sign out, "Step N of 2", heading focus on arrival;
  - document title "Set up · Open Factory";
  - skeleton and load-failure states.
- Test: create `apps/web/src/test/onboarding.test.tsx`.

- [ ] **Step 1: Failing tests:**
  - "a pending user opening /tasks lands on /onboarding?next=/tasks";
  - "a done user opening /onboarding goes to next";
  - "next=https://evil.example falls back to /inbox";
  - "focus is on the heading on arrival";
  - "while queries load, Continue is disabled and no method rows show";
  - "a failed load shows 'Couldn't load this step.' and Retry".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat(web): the onboarding gate and frame`.

### Task A5.3: Step 1: `OnboardingConnect`

**Files:**
- Create: `apps/web/src/features/onboarding/onboarding-connect.tsx`. It owns the spec §7.4 states and hosts:
  - `SignInPanel`/`useSignIn` (`apps/web/src/features/settings/sign-in/`);
  - `ChatgptSignIn`/`useCodexSignIn` (`apps/web/src/features/settings/codex-sign-in/`);
  - `AddCredentialForm` inline (`apps/web/src/features/settings/forms/add-credential-form.tsx`).
- Create: `apps/web/src/features/onboarding/step-connect.tsx`:
  - no credential → three method rows;
  - otherwise the radio group, preselected in this order: `?credential=`, then the newest with `createdBy` = me, then the first. "Added by" shows only when `createdBy` is set; mixed harnesses use a Select; "Add my own" reveals `OnboardingConnect`;
  - Continue → `?step=2&credential=<name>`.
- Test: `apps/web/src/test/onboarding.test.tsx`

- [ ] **Step 1: Failing tests:**
  - "with a live Claude attempt, step 1 opens on 'Waiting for you to finish signing in'" (fake the `GET /api/claude-sign-in` attempt);
  - "pressing Sign in with Claude disables the other rows";
  - "Connected shows 'Connected as …' and Continue takes focus, with no auto-advance";
  - "Cancel returns to the rows";
  - "with the API-key form open, Connect is the only primary";
  - "with one factory credential, its radio is preselected and Continue goes to step 2 with it";
  - "a credential with null createdBy shows no 'Added by'".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat(web): onboarding step 1`.

### Task A5.4: Step 2: Meet your Chief of Staff

**Files:**
- Create: `apps/web/src/features/onboarding/step-meet.tsx`:
  - the plate: a 48px face from `chief.ref` via `botParts`; the name edited in place (Enter or blur commits, Esc reverts, empty reverts to the default, `aria-label="Name"`, pencil button "Rename"); the handle line as `aria-describedby`, refetched with `?name=` on commit;
  - Options, drawn only when a control has more than one value;
  - the local runtime line plus the risk paragraph and checkbox, which Start requires;
  - Start, Skip for now, and ← Back (which keeps `credential`).
- Test: `apps/web/src/test/onboarding.test.tsx`

- [ ] **Step 1: Failing tests:**
  - "committing a name refetches the handle and shows the server's suffix";
  - "with one model and one harness, no Options disclosure is drawn";
  - "with runtime local, Start with the box unticked shows 'Tick this to continue.' in the checkbox note, focuses the checkbox and creates nothing; Start stays enabled";
  - "Start navigates to the new chat";
  - **Review Focus 1:** "a 409 chief_of_staff_exists navigates to the existing chat";
  - "a rejected credential shows 'That AI account was rejected. Go back to choose or add another.' with Back";
  - "while Start is pending, Skip, Back and the name are disabled";
  - "Skip goes to next".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat(web): onboarding step 2`.

### Task A5.5: Remove the setup steps; DESIGN.md

**Files:**
- Delete: `apps/server/src/routes/setup.ts`, `apps/server/src/routes/setup.db.test.ts`, `packages/shared/src/setup.ts`, `apps/web/src/features/setup/*`, `apps/web/src/test/inbox-setup.test.tsx`, `apps/web/src/test/setup-probe.tsx`.
- Modify: `apps/server/src/app.ts:100,852`.
- Modify the consumers: `apps/web/src/routes/_app/inbox.tsx:28,77,110-126`, `apps/web/src/features/inbox/inbox-list.tsx:82,229`, `inbox-pane.tsx:576-591`, `narrow-item.tsx:60-66`, `apps/web/src/routes/_app.tsx:30,179-180`.
- Update the tests that mention setup: `apps/web/src/test/empty-states.test.tsx`, `inbox-pane.test.tsx`, `features/inbox/inbox-list.test.tsx`.
- Modify: `DESIGN.md`:
  - 12.1 with the CPO's condition;
  - 12.2 with the P1 text (spec §11);
  - 12.7: the sign-in rows Don't and the matching Do ("and onboarding's sign-in rows").
- [ ] **Step 1: Delete and update. Run the updated web tests, plus tsc for server, shared and web.**
- [ ] **Step 2: Smoke:** `PORT=3178 FACTORY_HOME=/tmp/cos-home DATABASE_URL=<cos-pg> pnpm dev`. Sign up, pass both steps (API key path), land in the chat, and see the welcome.
- [ ] **Step 3: Commit, push, open the A5 PR.**

---

## A6 — `feat/chief-of-staff-6`: the Chief of Staff in the shell

### Task A6.1: Pinned slot, `g c`, palette, Inbox line

**Files:**
- Create: `apps/web/src/features/chief-of-staff/chief-slot.tsx`, rendered in `apps/web/src/components/app-sidebar.tsx` between `:224` and `:226`, in the icon rail and in the mobile drawer.
  - It reads `me.chiefOfStaff` and the agent's live status.
  - Accessible name from the display name: "<display name>, working, 2 unread". The placeholder is "Meet your Chief of Staff" → `/onboarding?step=2`.
  - It is active through `matchSession`.
- Modify:
  - `apps/web/src/features/agents/sidebar-tree.tsx`, `tree-model.ts` and `apps/web/src/routes/_app/agents.index.tsx`: exclude agents with `chiefOfStaff: true`. A1.5 adds that boolean to `agentSummarySchema` (`packages/shared/src/agents.ts`) and `AgentService.summarize`;
  - `apps/web/src/features/shortcuts/global-shortcuts.tsx:16-23` and `shortcuts-sheet.tsx`: `g c`;
  - `apps/web/src/features/palette/command-palette.tsx:441`: Go-to "Chief of Staff" / "Meet your Chief of Staff";
  - the Inbox empty state: "Meet your Chief of Staff" when `me.chiefOfStaff` is null;
  - `apps/web/src/routes/_app.tsx`: refresh `me` on `principal_updated` for the Chief of Staff.
- Test: `apps/web/src/test/chief-slot.test.tsx` (new), `apps/web/src/test/global-shortcuts.test.tsx`, `apps/web/src/test/command-palette.test.tsx`, `apps/web/src/test/empty-states.test.tsx`

- [ ] **Step 1: Failing tests:**
  - "the slot names the Chief of Staff with its status and unread count";
  - "with none, the slot reads 'Meet your Chief of Staff' and opens step 2";
  - "the agent tree doesn't list it";
  - "g c opens its chat, or step 2 with none";
  - "the palette offers it under Go to";
  - "an empty Inbox with no Chief of Staff shows the line".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat(web): the Chief of Staff slot`.

### Task A6.2: Starter rows and the header lock

**Files:**
- Modify: `packages/shared/src/chat.ts` (`chatPageSchema` gains `starters?: "first" | "invited"`) and `apps/server/src/agents/chat-store.ts`: set when the thread is the Chief of Staff's own and holds only the welcome.
  - The variant is derived at render time from state (CTO, gap 3): `"invited"` when the owner can see any agent other than their Chief of Staff (the same `visibleAgents` count `welcomeText` uses), else `"first"`. There is no text parsing and nothing stored. `welcomeText` (A1.7) writes mentions exactly when other agents existed, so nothing extra is stored.
- Create: `apps/web/src/features/chat/starter-rows.tsx`. Copy is the refreshed design §5.2, with "Schedule a daily summary" third. A row fills through the composer's draft store, appends on a new line to an existing draft, and focuses the composer synchronously with the caret at the end. Each row is a button with `aria-describedby`.
- Modify: `apps/web/src/features/chat/chat-view.tsx:505-507`.
- Modify: the agent header: a lock with `role="img"` and `aria-label="Only you can message this agent"`, a 40px tap target showing the tooltip, shown for one's own Chief of Staff.
- Test: `apps/web/src/features/chat/chat-view.test.tsx`, `apps/server/src/routes/agents.chat.test.ts`

- [ ] **Step 1: Failing tests:**
  - server: "a Chief of Staff's first page says starters 'first' while only the welcome exists, and nothing after a message";
  - web:
    - "clicking 'Hand me one thing' fills 'Here's something I'd like you to take off my plate: ' and focuses the composer without sending";
    - "with a draft, the prompt goes on a new line";
    - "rows are gone after the first send";
    - "the header lock is labelled 'Only you can message this agent'".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat(web): starter rows and the lock`.

### Task A6.3: Attributed sender and locked Config rows

**Files:**
- Create: `apps/web/src/components/attributed-sender.tsx`: the default face from the ref plus `ownerLabel`. No chip fill, link, hover card or focus. Sizes: `min(1em,16px)` inline, 16px in rows and pickers, 20px as a chat or session sender. It truncates before the time, with `title`.
- Modify: wherever a principal renders, so that `private` routes to it:
  - `apps/web/src/components/mention/*`;
  - session timeline sender (`features/session/timeline-row.tsx`);
  - task creator and assignee;
  - `features/inbox/inbox-row.tsx`;
  - org toasts.
- Modify: `apps/web/src/features/config/*`: for a Chief of Staff, locked sections show read-only lines ("Runtime · Docker", "Browser · Off") with one note, "Built into the Chief of Staff.", and no Change. Exception: the runtime line offers Change for Local→Docker to the owner. Agent details' Browser row reads "Off" with no link.
- Modify: `DESIGN.md`:
  - 12.3;
  - 12.4 (starter rows, attributed sender with the collision rule);
  - 12.8;
  - the Keyboard shortcuts bullet (`g c`).
- Test: `apps/web/src/test/attributed-sender.test.tsx` (new), `apps/web/src/test/agent-config-page.test.tsx`

- [ ] **Step 1: Failing tests:**
  - "a private principal renders 'Or's Chief of Staff' with no link and no focus stop, in a mention, a timeline sender and an Inbox row";
  - "a Chief of Staff's Config shows 'Built into the Chief of Staff.' and no Change on Browser";
  - "the owner sees Change on a Local runtime and not on Docker".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass. Smoke with two users at PORT 3178:** each sees only their own Chief of Staff, and the other's work shows the label.
- [ ] **Step 5: Commit, push, open the A6 PR.** Then send the designer screenshots of both onboarding steps, the slot and action rows, at 1280px and 390px, light and dark.

---

# Stack B

## B1 — `feat/chief-of-staff-7`: form requests (server)

Code citations in B1 and B2 were checked against `35a2e13b` (`feat/chief-of-staff-4`); re-check them after rebasing onto A5/A6.

### Task B1.1: The shared module

**Files:**
- Create: `packages/shared/src/form-requests.ts`.
- Test: `packages/shared/src/form-requests.test.ts`

**Interfaces:**
- Produces:
  - `formFieldSchema`, `requestFormArgsSchema`: title 1–80; reason 1–500 (whitespace collapsed); 1–8 fields; choice 2–20 options with `default` among them; a secret `name` passes `env-names.ts` and isn't reserved; `for` only on secret fields.
  - `looksSecret(s: string): boolean`: password, passphrase, token, api key, secret, private key, credential, case-insensitive, matched across `_`, `-` and space separators.
  - `secretKeyFor(env: string): string`: `GH_TOKEN` → `gh-token`.
  - `matchExistingSecret(field: { name: string; label: string }, secrets: { key: string; displayName: string }[]): string | null`: the key when `key === secretKeyFor(name)`, or when the display name equals the label case-insensitively.
  - `answerBodySchema` (spec §9.4).

- [ ] **Step 1: Failing tests:**
  - `test.each` for `looksSecret`: "Deploy password", "API_KEY", "private-key" → true; "Release branch" → false;
  - `secretKeyFor`;
  - `matchExistingSecret` by key and by label;
  - the schema refuses 9 fields, a 1-option choice, a `default` not in options, `for` on a text field, and a reserved env name.
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat(shared): form request schemas and rules`.

### Task B1.2: Table and `request_form`

**Files:**
- Modify: `packages/db/src/schema/agents.ts`:
  - `formRequests` (spec §9.2), with a state check and a partial index on open requests;
  - `messages.formRequestId`, with a check requiring `kind='system' AND notice='form_requested'` (as `:270` for handoffs).
- Modify: `packages/db/src/schema/factory.ts:110`: `secrets.providedBy`, `providedAt`. Then generate the migration.
- Create: `apps/server/src/forms/form-service.ts`, `apps/server/src/mcp/tools/request-form.ts`, registered for every agent in `app.ts` beside `requestHandoffTool`.
- Modify: `apps/server/src/agents/notices.ts:6`: add the notice types `form_requested|form_answered|form_declined|form_expired`. A withdrawal deliberately has no notice.
- Test: `apps/server/src/mcp/tools/request-form.db.test.ts`

**Interfaces:**
- Produces: `FormService.request(caller: AgentRecord, args, viewer): Promise<{ id: string; addressee: string; warnings: string[] }>`.
  - The addressee is `tasks.firstHumanUp`.
  - `for` is resolved with the viewer: the requester, a direct or indirect report, or any visible agent for a Chief of Staff. It must be persistent.
  - It refuses a duplicate `(for, name)`, duplicate field names and no human up.

- [ ] **Step 1: Failing tests:**
  - "a request stores one open row addressed to the first human up and returns 'Asked <human> (request <id>)…'";
  - "a Chief of Staff's request is addressed to its owner";
  - "a text field labelled 'Deploy password' adds the guard warning";
  - "for naming a non-report is refused";
  - "for naming a spawned agent, or a spawned requester without for, is refused with the exact sentence";
  - "two secret fields for the same agent and name are refused";
  - "several open requests per agent are allowed".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: request_form`.

### Task B1.3: Inbox item, chat entry, push

**Files:**
- Modify: `FormService.request`: `InboxStore.createHumanMessage({ kind: "system", notice: "form_requested", formRequestId, to: { userId } })` in the same transaction; then write `message_id`.
- Modify: `apps/server/src/inbox/inbox-store.ts:281,404,579-588` (`toEntries`, `handoffsOf`, the notify filter): `toEntries` attaches `form: { id, state, title, fieldCount, secretFieldCount, resolvedAt }`, and `form_requested` joins the notify filter.
- Modify: `packages/shared/src/messaging.ts:126-140` (`handoffInfoSchema`, `inboxItemSchema`): the `formInfoSchema` sub-object.
- Modify: `packages/shared/src/chat.ts` (a `form_request` entry with the request's public fields: title, reason, fields without values, state, answers for text and choice only, and secret answers as `{ provided: true, secretName? }`) and `apps/server/src/agents/chat-store.ts`: merge requests between that user and that agent by `created_at`.
- Modify: `packages/shared/src/notification-copy.ts:135,186,265` (`groupOf`, the handoff copy, `burstsOf`):
  - group key `form:<agentRef>`;
  - body "Needs a secret" when `secretFieldCount === fieldCount`, else "Needs your input"; several → "N requests";
  - title the requester's handle, or the display name for a Chief of Staff to its owner;
  - opens `/inbox?item=<oldest open>`.
- Modify: `DESIGN.md` 12.6.
- Test: `apps/server/src/inbox/inbox-store.publish.test.ts`, `packages/shared/src/notification-copy.test.ts`, `apps/server/src/routes/agents.chat.test.ts`

- [ ] **Step 1: Failing tests:**
  - "a request makes one unread Inbox item for the addressee and no unread chat";
  - "the chat page shows the request once";
  - push copy `test.each`: secrets-only → "Needs a secret", mixed → "Needs your input", three open → "3 requests";
  - "no push body or title contains the title, a label or a secret name" (use unique strings).
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: form requests in the Inbox, the chat and push`.

### Task B1.4: Read routes and the picker feed

**Files:**
- Create: `apps/server/src/routes/form-requests.ts`:
  - `GET /api/form-requests/:id`;
  - `GET /api/form-requests/:id/secrets` (spec §9.4: per secret `{ key, displayName, usedBy }`, per field `{ newValueKey, replaces, preselect, grantedAs }`, with `usedBy` from viewer-filtered used-by).
  - Any non-addressee gets 404.
- Test: `apps/server/src/routes/form-requests.test.ts`

- [ ] **Step 1: Failing tests:**
  - "another human gets 404 for the request and its feed" (crossing);
  - "the feed preselects a secret whose key matches the field and says replaces for a new value of an existing key";
  - "grantedAs is per field's receiver";
  - "usedBy doesn't count another human's Chief of Staff";
  - "no feed field carries a value or a length".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: form request reads and the secret picker feed`.

### Task B1.5: Answer: atomic delivery

**Files:**
- Modify: `FormService.answer(userId, id, body)`, plus the `POST /api/form-requests/:id/answer` route.
- Modify: `apps/server/src/secrets/secret-service.ts`: `createProvided`/`replaceProvided` set `providedBy`/`providedAt`, inside a caller-supplied transaction.
- Modify: `apps/server/src/agents/config-service.ts`: `grantSecret(tx, agentRef, env, key, { formGrant: true, actor: human })` writes the agent.yaml `secrets:` entry under the config lock. It is a no-op when already granted, and restores the previous file if the transaction fails after the write.
- Modify: `apps/server/src/app.ts:246-264`: redact paths `req.body.answers.*.value` and `req.body.answers.*.secret.value`.
- Test: `apps/server/src/forms/form-answer.db.test.ts`, `apps/server/src/logging.test.ts`

- [ ] **Step 1: Failing tests:**
  - "answering text and a new secret stores the secret with provided_by, grants it in agent.yaml, notifies the agent 'GH_TOKEN provided', and the notice holds the text answer but not the value";
  - "picking an existing secret grants it without touching its value or provided_by";
  - "already granted under that name writes nothing and requests no restart";
  - "a new value for an existing key replaces it and restarts its users";
  - "if the agent.yaml write fails, no secret exists, the request stays open and the file is unchanged" (inject a failing write);
  - **Review Focus 3:** "a pasted PEM with a trailing newline is stored with internal newlines and no trailing whitespace";
  - `logging.test.ts`: "a failing answer request's log line doesn't contain the secret value".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: answering a form, atomically`.

### Task B1.6: Decline, expiry, withdrawal, races

**Files:**
- Modify: `FormService.decline` (note ≤ 500 characters; over that, 400), `expireDue(now)` wired to the Scheduler tick (`apps/server/src/app.ts:532`, `scheduling/scheduler.ts:32,313`, as `expireHandoffs`), and `withdrawFor(agentId)`, called from archive and terminate (`agent-service.ts` archive, `spawning/terminate-service.ts`).
- Modify: the answer and decline routes: 409 `not_open` with `{ state, resolvedAt }`. Check `created_at + interval '24 hours' > now()` in the SQL, with the database's clock and never the app's, before the sweep runs (R4).
- Test: `apps/server/src/forms/form-lifecycle.db.test.ts`

- [ ] **Step 1: Failing tests:**
  - "decline stores the note and notifies the agent with it";
  - "the sweep expires a request after 24h and notifies the agent";
  - **Review Focus 5:** "an answer at 24h01m before any sweep is 409 not_open with state expired";
  - "answering a declined request is 409 with state declined";
  - "archiving the requester withdraws its open requests";
  - "re-asking doesn't withdraw".
- [ ] **Step 2: Run; they fail** (with fake timers).
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit, push, open the B1 PR.**

## B2 — `feat/chief-of-staff-8`: `FormRequest` (web)

### Task B2.1: The masked multi-line secret field

**Files:**
- Create: `apps/web/src/components/secret-textarea.tsx` (spec §9.8):
  - a textarea with `-webkit-text-security: disc`, one line tall at rest and growing to six;
  - `autocomplete="off"`, `autocorrect="off"`, `autocapitalize="off"`, `spellcheck={false}`, `data-1p-ignore`, `data-lpignore="true"`;
  - the reveal eye re-masks on blur and on submit;
  - trailing whitespace is trimmed on submit;
  - fallback: a single-line `type=password` whose paste handler keeps newlines in state, when `CSS.supports("-webkit-text-security","disc")` is false.
- Test: `apps/web/src/components/secret-textarea.test.tsx`

- [ ] **Step 1: Failing tests:**
  - "the field is labelled, has autocomplete, autocorrect and spellcheck off, and the reveal eye hides it again on blur and on submit" (masking itself is checked in the browser, in the manual step);
  - "reveal shows the value and blur hides it again";
  - "a pasted multi-line value survives in the fallback";
  - "trailing newlines are trimmed on submit".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat(web): masked multi-line secret field`.

### Task B2.2: `FormRequest`

**Files:**
- Create: `apps/web/src/features/forms/form-request.tsx`, plus `form-request-state.ts` and `api.ts`:
  - the card (design §10.1): fields, the guard via `looksSecret`, secret modes via the picker feed (segmented control only when secrets exist; preselect; switching clears typed input; feed failure → masked field plus "Couldn't load your secrets. Enter a new value instead." and Retry), the notes, the summary line, Submit/Provide, Decline expanding in place, and "Open until";
  - states (design §10.2, minus read-only);
  - the 409 `not_open` lines (spec §9.4);
  - values in component state only, cleared on submit or failure;
  - no autofocus in chat; the first field is focused in the Inbox pane on fine pointers;
  - motion and keyboard scroll (spec §9.8).
- Test: `apps/web/src/features/forms/form-request.test.tsx`

- [ ] **Step 1: Failing tests:**
  - "a text field labelled 'Deploy password' shows the guard and Submit still works";
  - "with matching secrets, 'Use an existing secret' is selected with it preselected, and the note names @dev, the secret and GH_TOKEN";
  - "switching to 'Enter a new value' clears the field and shows 'Replaces the current value; agents using it restart.' when replaces";
  - "a required empty secret says 'Enter a value.' on submit and focuses it";
  - "all-secret forms say Provide";
  - "Decline expands to a note with Decline and Cancel, and Esc cancels";
  - "a 409 declined shows 'Already declined at 11:54.' and discards input";
  - "after submit, the answered entry shows text answers verbatim and '🔒 Provided' for the secret, and no value is in the DOM".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat(web): FormRequest`.

### Task B2.3: Wire it into the chat and the Inbox; Settings line; DESIGN.md

**Files:**
- Modify: `apps/web/src/features/chat/chat-view.tsx` (render `form_request` entries).
- Modify: `apps/web/src/features/inbox/inbox-pane.tsx:412-416` (`PaneBody`): dispatch `form_requested` to a pane with the card and "Open chat with @dev". Full-width below 1024px at `/inbox?item=`.
- Modify: `inbox-row.tsx:65,142`: "Asked for some details" or "Asked for a secret" over the title; resolved rows read "Answered · 11:53" etc.
- Modify: `apps/web/src/features/settings/secrets-section.tsx`: "Provided by <name> · <date>".
- Modify: `DESIGN.md`:
  - 12.5 without the read-only state;
  - 12.7, the CPO's Don't;
  - Layout → Two panes (add form requests).
- Test: `apps/web/src/features/inbox/inbox-pane.test.tsx`, `inbox-row.test.tsx`, `apps/web/src/features/chat/chat-view.test.tsx`, `apps/web/src/features/settings/credentials-section.test.tsx` (or a secrets-section test, if one exists)

- [ ] **Step 1: Failing tests:**
  - "an open request row reads 'Asked for a secret' over its title";
  - "answering in the Inbox turns the chat card into its answered entry" (shared query invalidation via `chat_changed`);
  - "a provided secret row in Settings shows 'Provided by Or'".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass. Manual check on iOS Safari and Android Chrome:** the keyboard doesn't suggest the secret, and password managers don't offer to save it. Record the results in the PR test plan.
- [ ] **Step 5: Commit, push, open the B2 PR.** Then send the designer screenshots of the card in every state at 1280px and 390px, light and dark.
