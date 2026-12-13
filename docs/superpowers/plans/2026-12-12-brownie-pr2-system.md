# Brownie PR 2: drop the factory concept — Implementation Plan

> **Amended 2026-12-13 (spec §14):** a fresh start on an empty database. There is no data migration (0072 is deleted), the migrations are rebuilt as domain baselines, there is no cutover guide, the HKDF salt is now `keys/v1`, the repo is `usebrownie/brownie`, and the license is Apache 2.0. Where this plan describes those, it is history.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the "factory" product concept: `FACTORY_*` → `BROWNIE_*`, the MCP server `brownie`, sender kind `system` from `@brownie`, the `<brownie-message>` envelope, `.brownie/` uploads, `team` settings, agent and UI copy, and the one approved data migration.

**Architecture:** A rename PR in families, one task per family, each family landing complete (code, tests, fixtures, CI env, identifier mentions in docs) so the PR is CI-green at its head. Two behaviour changes carry new tests: the envelope tag's neutralising and the data migration. Everything else is covered by the existing tests once their strings move.

**Tech Stack:** TypeScript pnpm monorepo, Fastify, Postgres + Drizzle (drizzle-kit migrations in `packages/db/migrations`), React + Vite + TanStack Router, Zod schemas in `packages/shared`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-brownie-rebrand-design.md` (§2, §3, §5, §9, §10, §11). Read §3 (the naming rule) before any task.

## Global Constraints

- Branch `refactor/brownie-system`, created from the head of PR 1 (`spec/brownie-rebrand`) once PR 1's implementation is pushed. PR 1 has already renamed `@open-factory/*` → `@brownie/*`, `OPEN_FACTORY_*` → `BROWNIE_*`, the `of` prefixes, `/opt/factory` → `/opt/brownie`, the CLI to `bwn` and the CI Postgres to `brownie`. File references below are from main `8c28e323`; adjust import paths for PR 1's renames.
- Your Postgres: a `postgres:18` container on **:5503** (`docker run -d --name bwn-pr2-pg -e POSTGRES_USER=brownie -e POSTGRES_PASSWORD=brownie -e POSTGRES_DB=brownie -p 5503:5432 postgres:18`); every test command pins `DATABASE_URL=postgres://brownie:brownie@localhost:5503/brownie`. Server runs (if any) use `PORT=3203` and a `BROWNIE_HOME` under `/tmp/bwn-pr2/`. Never :5432, :3000, :3001.
- Commits: `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "…"` (Or Levi, no `Co-Authored-By` trailer). After any rebase, `git log --format='%an|%ae|%cn|%ce' spec/brownie-rebrand..` shows Or on every line.
- Never merge, never force-push, never `git stash`. Never the full suite (`pnpm test`), never `vitest related`/`--changed`; run named test files, `pnpm typecheck` scoped with `pnpm --filter <pkg> typecheck` where available, `pnpm lint`.
- **Container root-exec (#362):** root commands the server or the entrypoint run in agent containers use absolute paths and the fixed system PATH, never the agent's PATH. This PR changes env names that reach containers (`BROWNIE_*`); it must not change any root-exec argv or PATH handling.
- **Spec §11 rules, in full:** stop only your own processes, by pid file or port, never `pkill`/`killall` by pattern; scratch files only in `/tmp/bwn-pr2/`; never use the live server's credentials or vault; on GitHub plain names only, every `@handle` in backticks; no binaries committed; pipe raw Docker exec output through `tr -d '\000'`; never print secrets or env values. If a command is denied, stop and report it to the tech-lead.
- Never touch the live server (:3000), the live DB (:5432), `/home/ubuntu/open-factory`, the main checkout, the tmux session or live containers. No path renames on the host.
- Naming rule (spec §3), verbatim in effect: system surface → `brownie`/`Brownie`/`BROWNIE_`; the installation as users see it → `team`/`Team`; "not set here", "the system did it" or a sender kind → a plain word (`system`, `default`, `shared`, `server_restarted`). The software factory pattern (`TransportFactory`, `folderFactory`, test-data factories) stays. A case not in the table: pick by the table's first column and list it in the PR body's Approach.
- Not in this PR: README.md and `apps/docs/src/content/**` (PR 3), any visible "Open Factory" product name (PR 3), colours (PR 4).
- No backward compatibility: no aliases for old env names, old MCP name, old tag, old kind or old route. The data migration (Task 6) is the only exception (Or, 2026-12-12).
- Web code: renames only. Keep behaviour and render structure as they are (no new effects or state; the onboarding choice keeps its lazy `useState` initialiser).

## Review Focus

1. **A body that contains an old-style or new-style envelope tag.** After the rename `<brownie-message …>` in any body (any case, inner spaces, closing tag) reaches the model as `&lt;brownie-message`, and a stored body with `<factory-message>` passes through untouched. Pinned in Task 2.
2. **Old history after the cutover.** A notice row, a tool call to `mcp__factory__send_message`, a `background_work_lost` with `reason: "factory_restarted"` and a `session_started` with an MCP server named `factory`, all stored before the cutover, must parse with the new schemas and render as `@brownie`/`system`/`brownie`. Pinned in Task 6 (parse check over every seeded row).
3. **Free text that mentions "factory".** An agent reply or message body saying "the factory restarted", "@factory" or `mcp__factory__x` must be byte-identical after the migration. Pinned in Task 6.
4. **An env file that still sets `FACTORY_HOME`/`FACTORY_SECRET_KEY` after the cutover.** The server must fail to start for a missing required `BROWNIE_SECRET_KEY` (as today for the old name), not run with a default home. Pinned in Task 1 (config test: the old name alone is refused).
5. **A kit or profile that declares an MCP server named `brownie`, or an agent handle `brownie`.** Refused with the reserved-name message; `factory` is now accepted. Pinned in Tasks 3 and 4.

---

## File structure (what changes, by family)

| Family | Main files |
|---|---|
| Env (Task 1) | `apps/server/src/config.ts`, `config.test.ts`, `packages/shared/src/env-names.ts`, `packages/shared/src/settings.ts` (`FACTORY_BOUNDS`), `apps/server/src/version.ts`, `.env.example`, `.github/workflows/ci.yml`, `apps/server/scripts/**`, `vitest.global-setup.ts`, every test that sets a `FACTORY_*` |
| Envelope (Task 2) | `packages/harness/src/envelope.ts` (+ test), `packages/harness/src/types.ts`, `apps/web/src/features/session/report-fact-row.tsx` (+ test), `apps/server/src/workspace/instructions.ts`, `apps/server/src/messaging/inline.ts` |
| Sender (Task 3) | `packages/shared/src/{messaging,agents,chat-actions,events,handle,notification-copy}.ts`, `packages/harness/src/types.ts`, `apps/server/src/agents/{agent-runtime,event-store,runtimes,agent-service,notices,chat-store}.ts`, `apps/server/src/supervisor/reconcile.ts`, `apps/server/src/inbox/inbox-store.ts`, `apps/server/src/messaging/peer-body.ts`, `apps/server/src/viewports/{sessions,handoffs}.ts`, `apps/server/src/spawning/terminate-service.ts`, `apps/server/src/principals/principal-store.ts`, `apps/server/src/harnesses/claude/verify.ts`, `apps/server/src/branching/branch-service.ts`, web `features/session/{speaker-line,format-by,queue-items,spawn-block,who}.tsx?`, `features/inbox/{inbox-row,inbox-pane}.tsx`, `features/chat/action-row.tsx`, `lib/factory-bot.ts` → `lib/brownie-bot.ts` |
| MCP (Task 4) | `apps/server/src/mcp/server.ts`, `apps/server/src/harnesses/codex/mcp.ts`, `apps/server/src/workspace/mcp.ts`, the Claude settings writer, `apps/server/src/agents/session-digest.ts`, `apps/server/src/kits/validate.ts`, `apps/server/src/profiles/validate.ts`, `packages/shared/src/{agent-policy,config-base}.ts`, web `features/session/{rows.ts,tools/index.ts,tools/factory.tsx→tools/brownie.tsx}`, `features/config/mcp-entry.ts`, fixtures |
| Team settings (Task 5) | `packages/db/src/schema/factory.ts` → `schema/team.ts`, a generated migration, `apps/server/src/settings/factory-settings.ts` → `team-settings.ts`, `apps/server/src/routes/settings.ts`, `apps/server/src/mcp/tools/*` (the two settings tools), `apps/server/src/chief-of-staff/org-actions.ts`, `apps/server/src/agents/config-resolver.ts`, `packages/shared/src/{settings,agents}.ts`, web `routes/_app/settings.factory.tsx` → `settings.team.tsx`, `features/settings/factory-section.tsx` → `team-section.tsx`, `features/settings/api.ts`, `features/config/run-settings-section.tsx`, `features/chat/action-copy.ts`, `features/onboarding/step-connect.tsx`, `routeTree.gen.ts` (regenerated) |
| Data migration (Task 6) | `packages/db/migrations/00NN_brownie_system_kind.sql` (+ journal/snapshot from `drizzle-kit generate --custom`), `packages/db/src/brownie-system-kind.migration.test.ts` |
| Dot-folder (Task 7) | `apps/server/src/uploads/{store,service,git-exclude}.ts`, `apps/server/src/routes/uploads.ts`, `apps/server/src/profiles/validate.ts`, `packages/db/src/schema/agents.ts` (comment) |
| Codex rules file (Task 7) | `apps/server/src/harnesses/codex/rules.ts`, `codex/workspace.ts` (`emptyDir(…, { keep: ["brownie.rules"] })`), tests `codex/rules.test.ts`, `codex/workspace.test.ts`, `agents/codex-local.assembled.test.ts` |
| Copy (Tasks 8–9) | server: `workspace/instructions.ts`, `workspace/settings.ts` (`factoryEnvironment` → `brownieEnvironment`, the system-prompt text), `workspace/chief-of-staff-section.ts`, `agents/notices.ts`, `messaging/{forwarder,loop-guard,loop-resume,neighborhood,router}.ts`, `chief-of-staff/*.ts`, `mcp/tools/*.ts` descriptions, server error strings; shared `messages.ts`/`config-base.ts`/`commands.ts`; web strings (list in Task 9) |
| Sweep (Task 10) | remaining `factory*` identifiers, `docs/superpowers/**` and other non-content docs for PR 2's families, AGENTS.md/CONTRIBUTING.md identifiers |

---

### Task 1: Env vars `FACTORY_*` → `BROWNIE_*`

**Files:** see the table's Env row; find every use with `git grep -nE '\bFACTORY_[A-Z0-9_]+'`.

**Interfaces:**
- Produces: `config.brownieHome: string` (was `factoryHome`), `config.teamTimezone: string` (was `factoryTimezone`), `BROWNIE_ENV_NAMES: readonly string[]` and `isBrownieEnvName(name: string): boolean` from `@brownie/shared` (was `FACTORY_ENV_NAMES`/`isFactoryEnvName`), `BROWNIE_VERSION` from `apps/server/src/version.ts` (was `FACTORY_VERSION`), `TEAM_BOUNDS` from `packages/shared/src/settings.ts` (was `FACTORY_BOUNDS`). Every other `factory*` config field follows §3 (system surface → `brownie*`).

The 37 names and their new names:

| Old | New | Kind |
|---|---|---|
| `FACTORY_HOME` | `BROWNIE_HOME` (default `~/brownie`) | env |
| `FACTORY_SECRET_KEY` | `BROWNIE_SECRET_KEY` | env |
| `FACTORY_CLAUDE_BIN` | `BROWNIE_CLAUDE_BIN` | env |
| `FACTORY_CODEX_BIN` | `BROWNIE_CODEX_BIN` | env |
| `FACTORY_DOCKER_CLAUDE_BIN` | `BROWNIE_DOCKER_CLAUDE_BIN` | env |
| `FACTORY_DOCKER_CODEX_BIN` | `BROWNIE_DOCKER_CODEX_BIN` | env |
| `FACTORY_DOCKER_` (the `FACTORY_DOCKER_<ID>_BIN` template in `config.ts`) | `BROWNIE_DOCKER_` | env template |
| `FACTORY_ALLOW_LOCAL_RUNTIME` | `BROWNIE_ALLOW_LOCAL_RUNTIME` | env |
| `FACTORY_AGENT_PORT` | `BROWNIE_AGENT_PORT` | env |
| `FACTORY_AGENT_URL` | `BROWNIE_AGENT_URL` | env |
| `FACTORY_AGENT_HOST` | `BROWNIE_AGENT_HOST` | env |
| `FACTORY_DEFAULT_IMAGE` | `BROWNIE_DEFAULT_IMAGE` | env |
| `FACTORY_BROWSER_IMAGE` | `BROWNIE_BROWSER_IMAGE` | env |
| `FACTORY_IMAGE_TAG` | `BROWNIE_IMAGE_TAG` | env |
| `FACTORY_HOST_CLAUDE_DIR` | `BROWNIE_HOST_CLAUDE_DIR` | env |
| `FACTORY_HOST_SKILLS_DIR` | `BROWNIE_HOST_SKILLS_DIR` | env |
| `FACTORY_TIMEZONE` | `BROWNIE_TIMEZONE` | env |
| `FACTORY_GITHUB_URL` | `BROWNIE_GITHUB_URL` | env |
| `FACTORY_CLI_BUNDLE` | `BROWNIE_CLI_BUNDLE` | env |
| `FACTORY_MAX_RUNNING_AGENTS` | `BROWNIE_MAX_RUNNING_AGENTS` | env |
| `FACTORY_MAX_SPAWNS_PER_HOUR` | `BROWNIE_MAX_SPAWNS_PER_HOUR` | env |
| `FACTORY_MEMBER_UPDATE_DEBOUNCE_SECONDS` | `BROWNIE_MEMBER_UPDATE_DEBOUNCE_SECONDS` | env (docs only today) |
| `FACTORY_DEV_MODEL` | `BROWNIE_DEV_MODEL` | env (scripts/docs) |
| `FACTORY_DOCKER_TESTS` | `BROWNIE_DOCKER_TESTS` | test gate |
| `FACTORY_BROWSER_TESTS` | `BROWNIE_BROWSER_TESTS` | test gate (CI) |
| `FACTORY_LINUX_REACH_TEST` | `BROWNIE_LINUX_REACH_TEST` | test gate (CI) |
| `FACTORY_BROWSER_SHORTCUTS_OUT` | `BROWNIE_BROWSER_SHORTCUTS_OUT` | test output |
| `FACTORY_ENV` | `BROWNIE_ENV` | docs only |
| `FACTORY_VERSION` | `BROWNIE_VERSION` | code constant |
| `FACTORY_ENV_NAMES` | `BROWNIE_ENV_NAMES` | code constant |
| `FACTORY_ENV_PREFIX` | `BROWNIE_ENV_PREFIX` (value `"BROWNIE_"`, set by PR 1) | code constant |
| `FACTORY_IMAGES` | `BROWNIE_IMAGES` | code constant (`refresh-main.ts`) |
| `FACTORY_TOOLS` | `BROWNIE_TOOLS` | code constant (web, moves in Task 4) |
| `FACTORY_BOUNDS` | `TEAM_BOUNDS` | code constant (settings) |
| `FACTORY_WIDE` | `TEAM_WIDE` | test kit env value |
| `FACTORY_ARRIVALS` | `TEAM_ARRIVALS` | docs only (old plans) |
| `FACTORY_DEFAULT_LOCAL_REFUSAL` | `BROWNIE_DEFAULT_LOCAL_REFUSAL` | docs only (old plans) |

- [ ] **Step 1: Write the failing config test** in `apps/server/src/config.test.ts`: `test("BROWNIE_SECRET_KEY is required")` — `expect(() => loadConfig(okWithout("BROWNIE_SECRET_KEY"))).toThrow(/BROWNIE_SECRET_KEY/)` (no mention of the old name: no tombstones, spec §10); and `test("BROWNIE_HOME defaults to ~/brownie")` — `expect(loadConfig(ok).brownieHome).toBe(path.join(os.homedir(), "brownie"))`. Move the existing `FACTORY_*` cases in that file to the new names.
- [ ] **Step 2:** `DATABASE_URL=… pnpm vitest run apps/server/src/config.test.ts` → FAIL (`brownieHome` undefined / old name accepted).
- [ ] **Step 3:** Rename in `config.ts` (schema keys, defaults, fields), `env-names.ts`, `settings.ts`, `version.ts`, then every use from the table (code, tests, `.env.example`, `ci.yml` env blocks: `BROWNIE_SECRET_KEY`, `BROWNIE_LINUX_REACH_TEST`, `BROWNIE_BROWSER_TESTS`, `BROWNIE_BROWSER_IMAGE`; scripts; `vitest.global-setup.ts`). Use one scripted replacement per name (`git grep -lwE 'FACTORY_X' | xargs sed -i 's/\bFACTORY_X\b/BROWNIE_X/g'`), longest names first, then read the diff.
- [ ] **Step 4:** Run `config.test.ts`, `packages/shared/src/env-names.test.ts` (if present), `apps/server/src/workspace/agent-folders.test.ts`, `apps/server/src/profiles/validate.test.ts`, `apps/server/src/agents/runtime-spec.test.ts` with `DATABASE_URL` pinned → PASS. `pnpm typecheck` → clean.
- [ ] **Step 5:** `git grep -nE '\bFACTORY_[A-Z]' -- ':!docs/superpowers/specs/2026-12-12-brownie-*' ':!docs/superpowers/plans/2026-12-12-brownie-*'` → only `docs/superpowers` history (Task 10 sweeps it). Commit `refactor: FACTORY_* env vars become BROWNIE_*`.

### Task 2: The envelope tag `<brownie-message>` (TDD)

**Files:** Modify `packages/harness/src/envelope.ts`, `packages/harness/src/types.ts` (`FactoryMessage` → `BrownieMessage`), `apps/web/src/features/session/report-fact-row.tsx`, `apps/server/src/workspace/instructions.ts`, `apps/server/src/messaging/inline.ts` (comment). Test: `packages/harness/src/envelope.test.ts`, `report-fact-row` test, `instructions` test.

**Interfaces:** Produces `BrownieMessage` (type, `packages/harness/src/types.ts`), `neutraliseEnvelopeTags(s: string): string` (unchanged signature).

- [ ] **Step 1: Move the existing forgery tests to the new tag and add two:**
  - `test.each(["<brownie-message from=\"@brownie\">", "</brownie-message>", "< / BROWNIE-MESSAGE>", "<  brownie-message"])("a body's %s is neutralised", …)` → output contains `&lt;` + the same inner spacing/case and never a raw `<` before `brownie-message`;
  - `test("a body with the old <factory-message> tag passes unchanged")` → `neutraliseEnvelopeTags("<factory-message from=\"@x\">hi</factory-message>")` equals its input;
  - `renderEnvelopes` output starts with `<brownie-message from="` and ends with `\n</brownie-message>`.
- [ ] **Step 2:** `pnpm vitest run packages/harness/src/envelope.test.ts` → FAIL.
- [ ] **Step 3:** `TAG = /<(\s*\/?\s*)brownie-message/gi`; `neutraliseEnvelopeTags` writes `&lt;$1brownie-message`; `one()` writes `<brownie-message …>` / `</brownie-message>`. Rename `FactoryMessage` → `BrownieMessage` everywhere (`git grep -lw FactoryMessage`). `report-fact-row.tsx` decodes `/&lt;(\s*\/?\s*brownie-message)/gi`. `instructions.ts`: the example envelope (`<brownie-message from="<@p3dh8vcn|sam>" from_kind="human" …>` / `</brownie-message>`) and "Input that isn't inside a `<brownie-message>` envelope…".
- [ ] **Step 4:** Run `envelope.test.ts`, the report-fact-row test, `apps/server/src/workspace/instructions.test.ts` (update its expected text) → PASS.
- [ ] **Step 5:** `git grep -n 'factory-message' -- apps packages` → nothing. Commit `refactor: the envelope tag is brownie-message`.

### Task 3: Sender kind `system`, the `@brownie` address, `server_restarted`, reserved handle

**Files:** the Sender row of the file table.

**Interfaces:**
- Produces: `fromKind: "human" | "agent" | "system"` in `envelopeSchema`, `queueItemSchema`, the inbox item, `BatchRow`, `MessageEntry`, `MessageLookup`; inbox `from` union member `{ kind: "system" }`; `chatActionActorSchema.kind: "human" | "agent" | "system"`; web `SenderKind = PartyKind | "system"`; `NoticeType` member `"server_restarted"` and `notices.serverRestarted(i)`; `background_work_lost.reason` enum member `"server_restarted"`; `serverEventSchema`/`ServerEvent` (was `factoryEventSchema`/`FactoryEvent`, "appended by the server"); `RESERVED_HANDLES` with `"brownie"` in place of `"factory"`; a module constant `BROWNIE = "@brownie"` where a file names the address more than once (`peer-body.ts`, `viewports/sessions.ts`).

- [ ] **Step 1: Failing tests:**
  - `packages/shared/src/handle.test.ts`: `test("brownie is a reserved handle and factory is not")` → `handleSchema.safeParse("brownie").success === false` with the reserved message; `handleSchema.safeParse("factory").success === true`.
  - `apps/server/src/agents/agent-runtime` (or the batch test that covers notice rows): a `system` notice row renders `from="@brownie" from_kind="system"` in the envelope. Update existing expectations of `@factory`/`"factory"` in tests to the new values with the same family rename.
- [ ] **Step 2:** run those test files → FAIL.
- [ ] **Step 3:** Rename the kind in the shared schemas and every producer/consumer (`git grep -nE "\"factory\"|'factory'|\"@factory\"|@factory\b|factory_restarted|factoryRestarted|factoryEventSchema|FactoryEvent\b|factoryKind|byFactory|archiveByFactory"` — each hit is either this task's family or Task 5's settings subject). `notification-copy.ts`: a system sender's label is `"Brownie"`. Web: `inbox-row.tsx`/`inbox-pane.tsx`/`speaker-line.tsx`/`action-row.tsx` compare to `"system"`; `format-by.ts` maps `"@brownie"` to the TTL; `lib/factory-bot.ts` → `lib/brownie-bot.ts` (and its test, and imports). `chat-store.ts` treats `server_restarted` as an error outcome.
- [ ] **Step 4:** run the changed files' tests (shared `handle`, `messaging`, `events`, `notification-copy`; server `agent-runtime*`, `event-store*`, `reconcile*`, `peer-body*`, `inbox-store*`, `chat-store*`, `terminate-service*`, `viewports/*`; web `inbox-row`, `inbox-pane`, `speaker-line`, `format-by`, `action-row`, `queue-items`, `spawn-block`, `brownie-bot`), `DATABASE_URL` pinned → PASS; `pnpm typecheck` → clean.
- [ ] **Step 5:** Commit `refactor: notices come from @brownie with sender kind system`.

### Task 4: The MCP server `brownie` and its tools

**Files:** the MCP row of the file table, plus the recorded fixtures: `packages/harness/fixtures/*.jsonl`, `packages/harness/src/codex/__fixtures__/*.jsonl`, `apps/web/src/test/fixtures/stream/*.frames.json`, `apps/web/src/test/parity/{inputs,goldens}/factory-mcp-and-project-symlink-edits.*` → `brownie-mcp-and-project-symlink-edits.*`, `packages/harness/fixtures/factory-mcp-and-project-symlink-edits.jsonl` → `brownie-mcp-…`.

**Interfaces:** Produces `createBrownieMcp` (was `createFactoryMcp`), MCP server name `"brownie"`, tool names `mcp__brownie__<tool>`; web `isListedBrownieTool(tool: string): boolean`, `BROWNIE_TOOLS`, renderer module `features/session/tools/brownie.tsx`; `CONFIG_MSG.brownieServer` / `CONFIG_FIELD_MSG.brownieServer` (was `factoryServer`, text "That server name is reserved." unchanged).

- [ ] **Step 1: Failing tests:** in `apps/server/src/kits/validate.test.ts` and `apps/server/src/profiles/validate.test.ts`: `test("an MCP server named brownie is refused as reserved; one named factory is accepted")`. In `packages/shared/src/agent-policy.test.ts`: an agent edit that changes `mcpServers.brownie` is refused with `CONFIG_MSG.brownieServer`.
- [ ] **Step 2:** run them → FAIL.
- [ ] **Step 3:** `new McpServer({ name: "brownie", … })`; Codex `tables.brownie` (and `if (e.key === "brownie") continue`); the Claude settings/permissions writer's allowed-tool patterns `mcp__brownie__*`; `agent-runtime.ts` MCP status check finds `name === "brownie"` and logs "the Brownie MCP server isn't connected"; `session-digest.ts` `a.server === "brownie"`; `smoke-messaging.ts`; web `rows.ts`, `tools/index.ts`, rename `tools/factory.tsx` → `tools/brownie.tsx` (+ test); `mcp-entry.ts` refuses `"brownie"`. Rename every `mcp__factory__` in code, tests, instruction text and fixtures (`git grep -l 'mcp__factory' | xargs sed -i 's/mcp__factory/mcp__brownie/g'`) and the `"factory"` server key in fixture JSON (`"server":"factory"`, `"name":"factory"` in `mcpServers`, Codex `tables.factory`/`"mcp__factory":""`). Regenerate the parity goldens with the project's golden script if one exists, otherwise edit with the same sed and confirm the parity test passes.
- [ ] **Step 4:** run the validate tests, `agent-policy.test.ts`, `apps/server/src/mcp/*.test.ts` that name tools, `apps/server/src/harnesses/codex/mcp.test.ts`, `apps/server/src/agents/session-digest.test.ts`, web `tools/*.test.tsx`, the parity test file, the harness fixture tests (`packages/harness/src/**/*.test.ts` that read the renamed fixtures) → PASS.
- [ ] **Step 5:** `git grep -nE 'mcp__factory|name: "factory"|"factory"\)' -- apps packages` → nothing. Commit `refactor: the MCP server is brownie`.

### Task 5: Team settings, `sources: default`, the onboarding `shared` choice

**Files:** the Team settings row of the file table.

**Interfaces:**
- Produces: table `team_settings` (Drizzle export `teamSettings`, check `team_settings_singleton`, FK names `team_settings_updated_by_*`), `TeamSettingsValues`, `teamSettingsSchema`, `teamSettingsValuesSchema`, `patchTeamSettingsSchema`, `TeamSettingsDto`, `TeamSettings` service class in `apps/server/src/settings/team-settings.ts`, MCP tools `get_team_settings` / `update_team_settings` (`updateTeamSettingsToolSchema`), REST `GET`/`PATCH /api/settings/team`, web `teamSettingsQueryOptions`, `TeamSection`, route `/settings/team` (section id `team`, title "Team"), chat-action subject `"team"` for `settings_changed` and the refused form, `sources: { warmWindowMinutes: "agent" | "default"; image: "agent" | "default" }`, onboarding choice `"shared" | "own"`, `teamZone`/`teamZoneDefault()` (was `factoryZone`/`factoryZoneDefault`).

- [ ] **Step 1: Schema rename and generated migration.** Rename `packages/db/src/schema/factory.ts` → `schema/team.ts` (update `schema/index.ts`, `index.ts`, imports), `factorySettings` → `teamSettings`, table `"team_settings"`, check `"team_settings_singleton"`. Run `pnpm --filter @brownie/db generate` with `DATABASE_URL` pinned; answer the prompt **rename** (`factory_settings` → `team_settings`), never create/drop. Open the generated SQL: it must be `ALTER TABLE "factory_settings" RENAME TO "team_settings"` plus constraint renames, with no `DROP TABLE`/`CREATE TABLE`. If drizzle-kit emits drop/create, stop and fix the answers.
- [ ] **Step 2: Failing tests:** `apps/server/src/routes/settings.test.ts`: `GET /api/settings/team` returns the settings (200) and `PATCH /api/settings/team` persists; `GET /api/settings/factory` is 404. Web `team-section.test.tsx` (renamed from `factory-section.test.tsx`) finds the section by its heading "Team". `run-settings-section` test: a value from the default shows the "default" wording and links to `/settings/team`.
- [ ] **Step 3:** Rename the service, routes, the two MCP tools (+ their schema, the chief-of-staff action map entry `update_team_settings: act("settings_changed", "settings", "team")`, `SubjectForm` member `"team"`, `refusedSubject` returns `"team"`), `settings/team-settings.ts` emits `subject: "team"`, `config-resolver.ts` and `runtime-harness.ts` use `"default"`, shared `agents.ts` `z.enum(["agent","default"])`, `run-settings-section.tsx` compares `"default"`, `step-connect.tsx` `useState<"shared" | "own">` (value `"shared"` on the radio), `action-copy.ts` returns `/settings/team`. Web route: rename `routes/_app/settings.factory.tsx` → `settings.team.tsx`, `features/settings/factory-section.tsx` → `team-section.tsx`, then regenerate `routeTree.gen.ts` by running `pnpm --filter @brownie/web build` (the TanStack Router plugin writes it); commit the regenerated file, never hand-edit it.
- [ ] **Step 4:** run `routes/settings.test.ts`, `settings/team-settings.test.ts`, `chief-of-staff/org-actions*.test.ts`, `agents/config-resolver*.test.ts`, the MCP settings tool tests, web `team-section.test.tsx`, `settings-team.test.tsx` (renamed from `test/settings-factory.test.tsx`), `run-settings-section` tests, `step-connect` tests, `action-copy`/`action-row` tests → PASS. `pnpm typecheck` → clean.
- [ ] **Step 5:** Commit `refactor: factory settings become team settings`.

### Task 6: The data migration (Or's approved exception, 2026-12-12) — TDD

**Files:** Create `packages/db/migrations/00NN_brownie_system_kind.sql` with `pnpm --filter @brownie/db exec drizzle-kit generate --custom --name brownie_system_kind` (it must sort after Task 5's rename). Create `packages/db/src/brownie-system-kind.migration.test.ts`.

**Interfaces:** Consumes Task 3's schemas (`anyEventSchema` from `packages/shared/src/events.ts`, `chatActionSchema` from `chat-actions.ts`) for the parse check.

**Step 1: verify the inventory against the writers (before any SQL).** For each row, find the writer in the code at PR 1's head and note it in the PR body. The verified inventory at `8c28e323`:

| Table.column | Where the writer is | Old token (jsonb text form) | New |
|---|---|---|---|
| `session_events.payload`, `type = 'message_in'` | `agent-runtime.ts` (batch rows, the CoS welcome) | `"fromKind": "factory"` | `"fromKind": "system"` |
| same | same | `"from": "@factory"` | `"from": "@brownie"` |
| same | `notices.ts` notice names in envelope `notice` | `"notice": "factory_restarted"` | `"notice": "server_restarted"` |
| `session_events.payload`, types `terminated`, `viewport_handback`, `session_reset`, `control`, `spawned`, `config_changed`, viewport types | `event-store.ts:772`, `reconcile.ts:236`, `agent-runtime.ts:5021`, … | `"by": "@factory"` | `"by": "@brownie"` |
| `session_events.payload`, `type = 'tool_call'` | `packages/harness` mappers (`args.server`, Claude `name`) | `"server": "factory"`; `"name": "mcp__factory__` (prefix of the value) | `"server": "brownie"`; `"name": "mcp__brownie__`. **`args.tool` is the bare tool name (`send_message`) and doesn't change.** |
| `session_events.payload`, `type = 'session_started'` | `agent-runtime.ts:4699` (stores `mcpServers`) | `"name": "factory"` | `"name": "brownie"` |
| `session_events.payload`, `type = 'background_work_lost'` | `reconcile.ts:130` | `"reason": "factory_restarted"` | `"reason": "server_restarted"` |
| `session_events.payload`, `type = 'turn_end'` | the turn-close path (`event-store.ts:1210` if it appends) | `"terminalReason": "factory_restarted"` | `"terminalReason": "server_restarted"` |
| `messages.action` (chat_action) **only, never `session_events`** | `chat-actions` emitters, `branch-service.ts:622` (`actor: {kind: "factory"}`), `factory-settings.ts:149`, `org-actions.ts:389` | `"kind": "factory"` (the actor); `"subject": "factory"` (both the refused form and the normal `settings_changed` emit) | `"kind": "system"`; `"subject": "team"` |
| `messages.notice` | `reconcile.ts:176` | `factory_restarted` | `server_restarted` |
| `turns.terminal_reason` | `event-store.ts:1210` | `factory_restarted` | `server_restarted` |

Not rewritten (spec §5.6): message and event body text (including `peer_left` bodies that end ", by @factory." and the `[attached: .factory/uploads/…]` lines), tool `input`/`arguments`, assistant text, and the escaped `&lt;factory-message` in stored bodies. `uploads.stored_path` is the cutover guide's SQL, not this migration (it moves with the folders). If the check finds another stored kind/identity token (grep the writers for `"factory"`, `@factory`, `factory_` once more at PR 1's head), add it to the table, the SQL and the test, and list it in the PR body.

- [ ] **Step 2: Write the failing test** `brownie-system-kind.migration.test.ts`:
  - helper `migrateBefore(url: string, tag: string): Promise<void>` — copies `MIGRATIONS_DIR` to a `mkdtemp(path.join(tmpdir(), "bwn-mig-"))` folder, rewrites its `meta/_journal.json` to keep only entries whose `idx` is below the entry with `tag === tag`, and calls `migrate(url, copy)`. (Drizzle's migrator applies the journal's entries in order and records each by its `when`; running `migrate(url, MIGRATIONS_DIR)` afterwards applies only the rest.)
  - `beforeAll`: `createTestDatabase()` (empty, not the pooled template), `migrateBefore(url, "00NN_brownie_system_kind")`, then seed with SQL: a human principal and a credential and an agent row (as in `schema/agents.check.test.ts`), one turn with `terminal_reason = 'factory_restarted'`, one `messages` row with `notice = 'factory_restarted'` (kind `system`), one `messages` row whose `action` is a chat_action with `actor: {kind: "factory"}` and `subject: "factory"`, and `session_events` rows: a `message_in` with one envelope `{from: "@factory", fromKind: "factory", kind: "system", notice: "factory_restarted", body: "the factory restarted; ask @factory about mcp__factory__x", …}`, a `terminated` with `by: "@factory"`, a `tool_call` with `name: "mcp__factory__send_message"`, `args: {op: "mcp", server: "factory", tool: "send_message", arguments: {body: "\"fromKind\": \"factory\""}}`, a `session_started` with `mcpServers: [{name: "factory", status: "connected"}]`, a `background_work_lost` with `reason: "factory_restarted"`, a `turn_end` with `terminalReason: "factory_restarted"`, and an `assistant_text` with `text: "the factory and @factory"`. Then `migrate(url, MIGRATIONS_DIR)`.
  - `test("every stored factory kind and identity token is rewritten")`: each seeded field reads its new value (`fromKind === "system"`, `from === "@brownie"`, `notice === "server_restarted"` in the envelope and the column, `by === "@brownie"`, `server === "brownie"`, `name === "mcp__brownie__send_message"`, `mcpServers[0].name === "brownie"`, both `reason`/`terminalReason`/`terminal_reason === "server_restarted"`, action `actor.kind === "system"`, `subject === "team"`).
  - `test("free text that mentions factory is byte-identical")`: the envelope `body`, the tool call's `arguments.body` and the `assistant_text.text` equal their seeded strings exactly.
  - `test("every rewritten row parses with the current schemas")`: `anyEventSchema.parse(payload)` for every seeded `session_events` row and `chatActionSchema.parse(action)` succeed (this is what fails without the migration).
  - `test("rows without an old token are not rewritten")`: an extra seeded `assistant_text` row's `payload` is unchanged and its row was not updated (compare `xmin` before/after, or count the rows the migration's `WHERE` selects).
- [ ] **Step 3:** `DATABASE_URL=… pnpm vitest run packages/db/src/brownie-system-kind.migration.test.ts` → FAIL (the migration file is empty).
- [ ] **Step 4: Write the SQL.** Forward-only; no `DO`/functions; one `UPDATE` per (table, token set), each with a `WHERE` that selects only rows containing the old token, and for `session_events` also the event `type`. The jsonb rewrite is a plain string replace on the jsonb text form, which is exact because jsonb's text output is canonical (`"key": "value"`) and a quote inside a string value is always escaped (`\"`), so a pattern with bare quotes never matches inside free text:

```sql
UPDATE session_events
SET payload = replace(replace(replace(payload::text,
      '"fromKind": "factory"', '"fromKind": "system"'),
      '"from": "@factory"', '"from": "@brownie"'),
      '"notice": "factory_restarted"', '"notice": "server_restarted"')::jsonb
WHERE type = 'message_in'
  AND (payload::text LIKE '%"fromKind": "factory"%' OR payload::text LIKE '%"from": "@factory"%'
       OR payload::text LIKE '%"notice": "factory_restarted"%');
```
  and likewise: `"by": "@factory"` (no type filter: every event type with `by`), `tool_call` (`"server": "factory"`, `"name": "mcp__factory__` → `"name": "mcp__brownie__`), `session_started` (`"name": "factory"`), `background_work_lost` (`"reason": "factory_restarted"`), `turn_end` (`"terminalReason": "factory_restarted"`); `messages.action` (`"kind": "factory"`, `"subject": "factory"`) `WHERE notice = 'chat_action' AND action::text LIKE …`; `UPDATE messages SET notice = 'server_restarted' WHERE notice = 'factory_restarted'`; `UPDATE turns SET terminal_reason = 'server_restarted' WHERE terminal_reason = 'factory_restarted'`. Statements are separated by `--> statement-breakpoint` like the generated migrations.
- [ ] **Step 5:** run the test → PASS. Also run `packages/db/src/migrate.test.ts` and `packages/db/src/testing.test.ts` → PASS (the template still builds).
- [ ] **Step 6:** Commit `feat(db): rewrite stored factory kinds and identities to system and brownie` (the PR body notes it as Or's approved exception, 2026-12-12).

### Task 7: `.factory/` → `.brownie/`

**Files:** `apps/server/src/uploads/{store,service,git-exclude}.ts` (+ tests), `apps/server/src/routes/uploads.ts`, `apps/server/src/profiles/validate.ts` (`RESERVED_FILES`), `packages/db/src/schema/agents.ts` (comments).

**Interfaces:** Produces `UPLOADS_DIR = ".brownie/uploads"`, `STORED_REL = /^\.brownie\/uploads\/[A-Za-z0-9._-]+$/`, git-exclude `LINE = ".brownie/"`, `PRESENT = new Set([".brownie", ".brownie/", "/.brownie", "/.brownie/"])`.

- [ ] **Step 0: The Codex rules file.** `rules.ts` writes `<CODEX_HOME>/rules/brownie.rules`, and `codex/workspace.ts` keeps `brownie.rules` when it empties `rules/` at every start (so an old `factory.rules` is removed automatically at the first start after the cutover; PR 4's guide checks this rather than deleting it by hand). Update `rules.test.ts`, `codex/workspace.test.ts` ("empties .codex-home/rules but for brownie.rules…", and add an old `factory.rules` to the planted files so the test shows it's removed) and `codex-local.assembled.test.ts`. Run those three → PASS. Commit `refactor(codex): the rules file is brownie.rules`.
- [ ] **Step 1:** Update the existing upload tests' paths to `.brownie/…` and add: `profiles/validate.test.ts` `test("a profile file named .brownie is reserved; .factory is an ordinary file")`; `git-exclude.test.ts` `test("an exclude that already lists .brownie/ is left unchanged")` if not already covered by the family.
- [ ] **Step 2:** run `apps/server/src/uploads/*.test.ts`, `apps/server/src/routes/uploads*.test.ts`, `profiles/validate.test.ts` → FAIL.
- [ ] **Step 3:** Rename the constants, the `lstat`/realpath checks and their messages ("The agent's .brownie folder is a link or isn't a folder; Brownie won't write through it."), and `".factory"` → `".brownie"` in `RESERVED_FILES`.
- [ ] **Step 4:** run them → PASS. The link-refusal tests (a `.brownie` symlink is refused) still pass — that's the security boundary.
- [ ] **Step 5:** Commit `refactor: uploads live in .brownie/`.

### Task 8: Agent instructions, notices and server messages

**Files:** `apps/server/src/workspace/instructions.ts` (including its **header**, which names the product: "Open Factory" goes here in PR 2, not PR 3), `apps/server/src/workspace/settings.ts` (the system-prompt `environment` text: "This is an Open Factory agent named @…, run headless for the humans who operate this factory." → "This is a Brownie agent named @…, run headless for the humans on its team."; "The Open Factory MCP server at … is trusted local infrastructure…" → "The Brownie MCP server at …"; `factoryEnvironment` → `brownieEnvironment`), `workspace/chief-of-staff-section.ts`, `agents/notices.ts`, `messaging/{forwarder,loop-guard,loop-resume,neighborhood,router}.ts`, `chief-of-staff/{chief-of-staff-service,config-actions,org-actions,other-agents,welcome}.ts`, every tool description in `apps/server/src/mcp/tools/*.ts`, server error strings (`config.ts` `LOCAL_RUNTIME_DISABLED`, `runtime/docker/containers.ts` `ROOT_REFUSED` and "…that the factory didn't create.", `users/sign-up-gate.ts`, `routes/*.ts`), `packages/shared/src/{messages,config-base,commands}.ts`. Their tests' expected strings.

**Rule (spec §5.5):** "the factory" as the system → "Brownie" ("Brownie restarted", "a notice from `@brownie`", "Brownie runs this agent's process"); as the organisation → "the team" ("an agent in this team", "your team"); otherwise plain wording ("this server" for server-level errors: "The local runtime is disabled on this server."). The instruction header becomes "You are … in a Brownie team: a team of AI agents and the humans who run them." Agent-facing text (`instructions.ts`, `settings.ts`, notices) loses "Open Factory" in this PR; only the web UI's visible name and the push title (`push.ts`) wait for PR 3. Tool names in text are `mcp__brownie__*` (Task 4). Keep every claim literally true (notices.ts' rule).

- [ ] **Step 1:** List every hit: `git grep -niE 'open factory|\bfactory\b|factories' -- <the files above> ':!*.test.*'`. Rewrite each by the rule. Keep sentence structure; change only the noun and what agreement needs.
- [ ] **Step 2:** Update the tests that pin these strings (`instructions.test.ts`, `notices.test.ts`, the loop-guard/forwarder/router tests, the CoS tests, the MCP tool tests that snapshot descriptions) by the same rewrite.
- [ ] **Step 3:** run those test files with `DATABASE_URL` pinned → PASS.
- [ ] **Step 4:** Put every changed instruction/notice sentence in the PR body under "Copy for the CPO" (old → new, file). Commit `refactor: agent instructions and notices say Brownie and team`.

### Task 9: The UI noun "team" (web strings)

**Files:** every `apps/web/src` file with a visible "factory" string (by count at `8c28e323`: `onboarding/step-connect.tsx` 16, `config/run-settings-section.tsx` 12, `session/message-block.tsx` 10, `config/messages.ts` 10, `session/rows.ts`, `inbox/*`, `session/{timeline-row,speaker-line,commands,agent-details,subagent-card,config-changed-line}.tsx?`, `notifications/notifications-sheet.tsx`, `chat/{action-row,action-copy,chat-view}.ts?x`, `agents/{use-create-agent-state,agent-form-state,create-agent-form}.ts?x`, `settings/{usage-section,projects-section,forms/add-project-form}.tsx`, `viewport/*`, `profiles/profile-editor.tsx`, `onboarding/onboarding-page.tsx`, `branches/copy.ts`, `components/path-{help,field}.tsx`, `routes/{sign-in,_app,_app/agents.index,_app/agents.$ref_.config}.tsx`, `lib/host.ts`, `tasks/*`, `skills/*`, `session/who.ts`) and their tests.

- [ ] **Step 1:** List every visible string: `git grep -niwE 'factory' -- apps/web/src ':!*.test.*' ':!apps/web/src/test/**' ':!apps/web/src/routeTree.gen.ts'`. Separate visible copy from identifiers (identifiers are Task 10).
- [ ] **Step 2:** Rewrite each by the rule: "this factory"/"your factory"/"the factory" → "this team"/"your team" (the organisation) or "Brownie" (the system acting: "Brownie restarted it", "Brownie's credential" → for the onboarding shared-credential choice, "Use a team account"/"the team's account"). Product name ("Open Factory") stays for PR 3.
- [ ] **Step 3:** Update the tests that query these strings (by role/name/text) to the new copy; run those test files → PASS.
- [ ] **Step 4:** Add a table to the PR body, "UI copy for the CPO and CMO": `| File | Old | New |` for every changed string. Commit `refactor: the UI says team, not factory`.

### Task 10: Identifier sweep and history docs

**Files:** any remaining `factory*` identifier in `apps/`, `packages/`, `scripts/`, `images/` (per §3: `factoryHome`→`brownieHome`, `factoryConfig`→`brownieConfig`, `factoryArgs`→`brownieArgs`, `factoryLinks`→`brownieLinks`, `factoryRenderer`→`brownieRenderer`, `factoryTool(s)`→`brownieTool(s)`, `factoryLabel`→`brownieLabel`, `FactoryRow`/`FactoryForm`/`FactorySummary`/`FactoryCall` → `Team…` when they're settings, `Brownie…` when they're the system — decide per §3 and list in the PR body, `withFactory`→`withBrownie`, `factoryEnvironment`→`brownieEnvironment`, `excludeFactoryDir`→`excludeBrownieDir`, `AppSettingsFactoryRoute*` (regenerated)); `docs/superpowers/**`, `docs/designs`, `docs/spikes`, `docs/shots.md`, `images/*/README.md`, `brand/USAGE.md`, AGENTS.md, CONTRIBUTING.md, DESIGN.md for PR 2's identifier families only (`FACTORY_*`, `mcp__factory__`, `@factory`, `factory-message`, `.factory/`, `factory_settings`, `get/update_factory_settings`, `factory_restarted`, `sources … "factory"`). Not README.md or `apps/docs/src/content/**`. Prose "factory" in `docs/superpowers` stays (Q10).

- [ ] **Step 1:** `git grep -nE '\b[a-z]+Factory[A-Za-z]*|\bfactory[A-Z][A-Za-z]*|\bFactory[A-Z][A-Za-z]*' -- apps packages scripts` → rename each concept identifier; skip `TransportFactory`, `folderFactory` and test-data factories.
- [ ] **Step 2:** In the docs listed, scripted replacement per family (one `sed` per family, longest first), then read the diff for each family.
- [ ] **Step 3:** `pnpm typecheck`, `pnpm lint` → clean. Run the test files of every source file renamed in Step 1 → PASS.
- [ ] **Step 4:** Commit `refactor: the remaining factory identifiers` (and `docs: PR 2 identifiers in history docs` as a separate commit).

### Task 11: Greps, CI-equivalent checks, draft PR

- [ ] **Step 1: Greps (spec §9, PR 2's families),** exempt: `docs/superpowers/specs/2026-12-12-brownie-*`, `docs/superpowers/plans/2026-12-12-brownie-*`, `docs/superpowers/README.md`, `packages/db/migrations/00NN_brownie_system_kind.sql`, `packages/db/src/brownie-system-kind.migration.test.ts`, README.md and `apps/docs/src/content/**` (PR 3):
  - `git grep -InE 'mcp__factory|@factory\b|factory-message|\bFACTORY_|\.factory/|"factory"|factory_settings|factory_restarted'` → no hits.
  - `git grep -IinwE 'factory' -- ':!docs/superpowers' ':!README.md' ':!apps/docs/src/content'` → only the software factory pattern and "Open Factory" product names left for PR 3; paste the remaining hits in the PR body.
- [ ] **Step 2:** `pnpm lint`, `pnpm typecheck`, `pnpm build` (includes the CLI and web), `scripts/smoke-cli.sh` → pass. Do not run `pnpm test`.
- [ ] **Step 3:** `git log --format='%h %an|%ae|%cn|%ce %b' spec/brownie-rebrand..` → every commit Or Levi, no trailer. `git push -u origin refactor/brownie-system` (normal push).
- [ ] **Step 4:** `gh pr create --draft --base spec/brownie-rebrand --head refactor/brownie-system --title "refactor: drop the factory concept for brownie and team" --body-file /tmp/bwn-pr2/body.md`, the body following `.github/pull_request_template.md` (What, Why, Approach, Changes; no HTML comments), opening with:
  > **Part 2 of 4 of the Brownie rename. Merge the whole stack together, then follow the cutover guide in PR 4. Don't deploy a partial stack.**

  and including: the spec link; Approach bullets (one per decision: the naming rule; the data migration as Or's approved exception rather than read-time mapping; exact-token rewrite rather than free text; the generated table rename); the data-migration inventory as verified (Task 6 Step 1); "Copy for the CPO" (Task 8); "UI copy for the CPO and CMO" (Task 9); the §3 picks not in the table (Task 10); the Step 1 grep leftovers; and the line "🤖 Generated with [Claude Code](https://claude.com/claude-code)". Plain names only; any `@handle` in backticks (e.g. `` `@brownie` ``).
- [ ] **Step 5:** Wait for CI on the PR; fix failures in new commits (never force-push).

## Carried over from PR 1 (deferred items)

- Release note: the new defaults (home `~/brownie`, the CLI config folder `~/.config/brownie`, the compose volume `brownie-pgdata`, DB `brownie`, image paths) mean a self-hoster who upgrades without the cutover guide starts with an empty home and database. Put one line in PR 4's body or the release notes.
- PR 1 left every `FACTORY_*` name, the constant names that carry them (`FACTORY_ENV_PREFIX`, `FACTORY_IMAGES`, `FACTORY_TOOLS`, `isFactoryEnvName`, `refresh-main.ts`'s prefix constant), and the vars in CI (`FACTORY_BROWSER_IMAGE`, `FACTORY_SECRET_KEY`) for this PR.
- `packages/db/src/testing.ts` `DEFAULT_URL` is now `postgres://brownie:brownie@localhost:5432/brownie` (CI's values). It doesn't match `docker-compose.dev.yml` credentials; that mismatch predates this work and is left as is.
- Old docs under `docs/**` still say "factory" in prose and carry `FACTORY_*`, `mcp__factory__`, `@factory` and `factory-message` identifiers; PR 2 renames those (the history note in `docs/superpowers/README.md` covers the prose).
- The HKDF salt `open-factory/v1` (`keys.ts:5`) is exempt from every grep; don't touch it.
- Docs site `apps/docs/src/content/**` still names `FACTORY_*` and `open-factory` in prose and tables; that is the CMO's PR 3 content pass, but the identifiers there (env names, the CLI path `apps/cli/dist/open-factory.js`, `OPEN_FACTORY_*`) are stale: PR 3's cherry-pick resolution must fix them.
