# Docker inside and `request_access` (T-11) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents can ask a human for the Browser or for Docker inside with `request_access`. A Docker-runtime agent with the "Docker inside" setting on gets its own isolated dockerd through Sysbox.

**Architecture:** There are four stacked PRs.
- **PR 1:** an access request is a `kind='access'` form request, so it rides the existing rails (Inbox, push, chat, expiry, withdrawal). Approve writes the setting through `ConfigService` as the human and asks for a waking restart.
- **PRs 2–4:** Docker Engine in `base`, started by the entrypoint only when the factory passes `DOCKER_INSIDE=1`. The container spec adds `Runtime: sysbox-runc` and a per-agent data mount when the host has Sysbox (detected from `docker info`). Without Sysbox the agent starts without it and is told why.

**Tech Stack:** TypeScript pnpm monorepo: Fastify, Drizzle + Postgres 18, React 19 + TanStack Router/Query, Zod (`packages/shared`), Vitest, Biome. Bash for the image (shellcheck in CI).

**Spec:** `docs/superpowers/specs/2026-12-08-docker-inside.md`, cited as "spec §n". It reuses the form-request rails of `docs/superpowers/specs/2026-12-06-chief-of-staff.md` §9, cited as "CoS §9.n". Read both before starting.

**Decisions:** issue #349 (Q1–Q8, T1–T6, C1–C5, D1). CPO Clarifications 1–10 are on factory task T-11 and folded into the spec.

## Setup (once per PR, by that PR's dev)

- **Worktrees** (proxy D2): `feat/docker-inside-2` (PR 2, the image) is based on **main**; it has no dependency on `request_access` and lands as soon as it is green. `feat/docker-inside` (PR 1, draft #348) → `feat/docker-inside-3` → `-4` stack on each other. PR 3 needs PR 2 only for the published image and the label name, so it merges after PR 2. Worktrees are at `/home/ubuntu/projects/open-factory/.worktrees/docker-inside[-pN]`. The tech lead creates each one after refreshing its slice.
- **Test Postgres:** create it if it's absent:
  `docker run -d --name docker-inside-pg -e POSTGRES_PASSWORD=postgres -p 5481:5432 postgres:18`
- **Every test command** pins the database. **Never use :5432**: it is the live factory, and the main checkout's `.env` points at it.
  `export DATABASE_URL=postgres://postgres:postgres@localhost:5481/postgres FACTORY_SECRET_KEY=ci-only-secret-key-that-is-long-enough-123`
- **Smoke runs:** `PORT=3181` and `FACTORY_HOME=/tmp/docker-inside-home-pN`. Never 3000 or 3001. Stop the server by its own pid file or port, never `pkill -f`.
- **Commands:** never run the full suite (2 vCPUs), and no `vitest related` on shared modules. Per task, run:
  - the named test files: `pnpm vitest run <files>`;
  - a scoped typecheck: `pnpm --filter @open-factory/<server|web|shared|db> exec tsc --noEmit`;
  - lint: `pnpm biome check <changed paths>`.

  CI is the gate.
- **Pinned repo-wide tests**, run before every push whatever the diff touches:
  `pnpm vitest run apps/server/src/app.test.ts apps/server/src/mcp/server.test.ts apps/server/src/messaging/handle-writers.test.ts apps/web/src/test/guard.test.tsx`
- **Commits:** Or Levi is author and committer, with no trailer:
  `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit -m "..."`
  - Never merge, never force-push, never `git stash`.
  - Before every push, check that every line of `git log <base>..HEAD --format='%h %an | %cn %b'` reads Or Levi on both sides, with no trailer.
- **Migrations:** after a schema edit, run `pnpm db:generate` and commit the generated SQL and meta. No hand-written data migrations or backfills.
- **Hygiene:**
  - never print secrets or env values;
  - pipe Docker exec and log output through `tr -d '\000'`;
  - scratch files only in `/tmp/docker-inside-*`, deleted with absolute paths;
  - screenshots in `/tmp/docker-inside-shots-pN`, never in the repo (binary-clean).
- **Host:** no host installs, no Docker daemon or runtime changes, no privileged containers, not even for a test (spec §2). Building images locally with `docker build` is allowed.

## Global Constraints

- Pre-release: no backward compatibility, no shims, no data migrations (AGENTS.md).
- Tests follow AGENTS.md:
  - observable behaviour only;
  - every security boundary gets a test that tries to cross it;
  - no existence or CSS-class tests;
  - one `test.each` per repeated shape;
  - server tests on a real Postgres via `makeTestApp`/`createTestDb`.
- **Settings stay human-only.** An agent can only ask; only the addressee (a human) approves. Never the Chief of Staff, never another agent (decision 9).
- **Refusal copy is exact**, as spec §4's table. The human-facing blocker lines are exact as spec §5.6 (CPO Clarification 7).
- **Capability names:** "the Browser" for the capability and "your browser" for the thing; "Docker inside" for both (CPO, item 8).
- **Docker inside never falls back to privileged mode or the host socket.** "Can't run here" means starting without it (spec §6.7, Q7).
- **No secret or env value** in any row, notice, log or push.
- **GitHub text:** plain names, and every `@handle` in backticks.
- Each PR applies its DESIGN.md amendments (spec §9). PR bodies follow `.github/pull_request_template.md` and link the spec, this plan and issue #349.
- Stack B tasks that need a real `sysbox-runc` name their spec §3.1 V-row and what is verified instead. A PR that leaves something unverified adds a row to §3.1 in the same PR.

## Review Focus

1. **Two tabs press Approve at once.** Exactly one agent.yaml write and one notice. The other tab gets 409 `not_open` and shows "Approved · Browser". Test in Task 1.4.
2. **A human turns the Browser on in Config, then presses Approve on a stale card.** The card shows "Already on · Browser", never an error line. Test in Tasks 1.4 and 1.5.
3. **The agent's agent.yaml doesn't parse at Approve.** The response is 409 `config_needs_repair`, the request stays open, and the file is untouched. Test in Task 1.4.
4. **Approved while the agent is mid-turn, and it asks again before its restart.** The refusal reads "Your browser is already on. It applies at your next restart, when you're idle." Test in Task 1.3.
5. **A saved-on Docker inside with Local in the draft.** Unchecking and re-checking stays possible, and focus doesn't move (designer #28). Test in Task 4.1.

---

## PR 1 — `feat/docker-inside`: `request_access` for the Browser

### Task 1.1: Shared module for access requests

**Files:**
- Create: `packages/shared/src/access-requests.ts`, exported from `packages/shared/src/index.ts`
- Modify: `packages/shared/src/form-requests.ts:151` (`formRequestViewSchema`) and `packages/shared/src/messaging.ts:146` (`formInfoSchema`)
- Test: `packages/shared/src/access-requests.test.ts`

**Interfaces:**
- Produces:
  - `ACCESS_CAPABILITIES = ["browser", "docker"] as const`; `type AccessCapability`.
  - `OFFERED_CAPABILITIES: readonly AccessCapability[] = ["browser"]`. PR 3 adds `"docker"`.
  - `requestAccessArgsSchema`: `{ capability: z.enum(OFFERED_CAPABILITIES), reason }`, strict. The reason uses the same collapse as `requestFormArgsSchema` (`form-requests.ts:202-205`); export that `collapsed` helper instead of copying it.
  - `ACCESS_BLOCKERS = ["spawned", "browser_unsupported", "no_sysbox", "local"] as const`.
  - `accessOutcomeSchema = z.enum(["approved", "already_on"])`.
  - `capabilityName(c)`: "the Browser" / "Docker inside".
  - `capabilityHeading(c)`: "Browser" / "Docker inside".
  - `approvingGives(c): string[]`: spec §5.6's list, exact.
  - `accessAsked(c)`: "the Browser" / "Docker inside". Used as "Asked for …", "asked for …" and "Needs …".
  - `blockerLine(b, handle: string, unsupported?: "rootless" | "remote" | "root"): string`: spec §5.6's exact human lines. The rootless line is "This factory can't run browsers because its Docker runs rootless."; the remote and root lines follow the same pattern.
- `formRequestViewSchema` gains:
  - `kind: z.enum(["form", "access"])`;
  - `capability: z.enum(ACCESS_CAPABILITIES).nullable()`;
  - `outcome: accessOutcomeSchema.nullable()`;
  - `blocker: z.enum(ACCESS_BLOCKERS).nullable()`, with `unsupported` optional.
- `formInfoSchema` gains `kind` and `capability`.

- [ ] **Step 1: Failing tests:**
  - "request_access args refuse docker in PR 1" (`safeParse({ capability: "docker", reason: "x" }).success === false`);
  - "the reason collapses whitespace and is refused at 501 characters";
  - `test.each` over `blockerLine` for every blocker, with the exact strings, @dev as handle;
  - `approvingGives("browser")` equals the three spec strings.
- [ ] **Step 2: Run** `pnpm vitest run packages/shared/src/access-requests.test.ts`; they fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.** Then `pnpm --filter @open-factory/shared exec tsc --noEmit`.
- [ ] **Step 5: Commit:** `feat(shared): access request schemas and copy`.

### Task 1.2: Schema: `kind`, `capability`, one open request per capability

**Files:**
- Modify: `packages/db/src/schema/agents.ts:356-396` (`formRequests`), then `pnpm db:generate`.
- Test: `packages/db/src/schema/agents.check.test.ts` (next to the form-request checks at `:109-123`).

**Interfaces:**
- Produces: columns `kind text NOT NULL DEFAULT 'form'` and `capability text NULL`. CHECK constraints (exact names, spec §5.1):
  - `form_requests_kind`: `kind IN ('form','access')`;
  - `form_requests_capability`: `capability IS NULL OR capability IN ('browser','docker')`;
  - `title` becomes nullable (proxy B2: no constant junk column);
  - `form_requests_kind_shape`: `(kind='form' AND capability IS NULL AND title IS NOT NULL) OR (kind='access' AND capability IS NOT NULL AND title IS NULL AND fields = '[]'::jsonb AND state <> 'provided')`.
- Unique index `form_requests_open_access_idx` on `(agent_id, capability) WHERE kind='access' AND state='open'`.

- [ ] **Step 1: Failing tests:** one `test.each`, each insert refused with its constraint name:
  - an access row with no capability;
  - a form row with a capability;
  - an access row with fields;
  - an access row in state `provided`;
  - an access row with a title, and a form row without one.

  Plus "a second open access request for the same agent and capability is refused (23505)", and "a declined one doesn't block a new open one".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Edit the schema; run `pnpm db:generate`.**
- [ ] **Step 4: Run with `DATABASE_URL` pinned; they pass.**
- [ ] **Step 5: Commit:** `feat(db): access requests on form_requests`.

### Task 1.3: `request_access` (MCP) and its refusals

**Files:**
- Modify: `apps/server/src/forms/form-service.ts`: add `requestAccess` next to `request` (`:104`), with deps `access?: () => AccessDeps`.
- Create: `apps/server/src/mcp/tools/request-access.ts`, modelled on `request-form.ts`. Register it in `apps/server/src/app.ts:1145`, beside `requestFormTool`.
- Modify: `apps/server/src/viewports/handoffs.ts:47` `BROWSER_OFF` = "Your Browser setting is off. Ask for it with request_access (capability browser); a human approves it." Also its test constant (`apps/server/src/mcp/tools/request-handoff.db.test.ts:24`).
- Modify: `apps/server/src/app.test.ts:66-77` `BASE_TOOLS` gains `"request_access"`.
- Test: `apps/server/src/mcp/tools/request-access.db.test.ts`

**Interfaces:**
- Consumes: Task 1.1 schemas. `browserSupport` (`apps/server/src/browser/support.ts:10`). `AgentConfigStore.browserOf` (`apps/server/src/agents/config-store.ts:135`). `AgentRuntimes.startedOf` (`apps/server/src/agents/runtimes.ts:387`).
- Produces:
  - `FormService.requestAccess(caller: AgentRecord, args: RequestAccessArgs): Promise<{ id: string; addressee: string }>`.
  - `type AccessDeps = { settingOn(ref: string, c: AccessCapability): Promise<boolean>; startedWith(agentId: string, c: AccessCapability): boolean | undefined; browserSupport(): Promise<{ ok: true } | { ok: false; reason: Unsupported }>; runtimeOf(ref: string): Promise<"docker" | "local" | undefined> }`. PR 3 adds `sysbox(): Promise<"present" | "absent" | "unknown">`, where it is real (proxy B3); PR 1 has no stub.
  - Exported refusal constants with spec §4's exact text: `SPAWNED_ACCESS`, `alreadyOn(c, pendingRestart: boolean)`, `alreadyAsked(c, id)`, `LOCAL_HAS_DOCKER`, `NO_SYSBOX`, `ACCESS_ENDED = "You can't request access: you were terminated."`.
  - Order of checks: spawned → ended → already on → open one exists (read in the tx; the unique index backs it, so map 23505 to `alreadyAsked`) → unsupported → no human up → cap.
  - The Inbox notice body is "<@ref> asked you for <capabilityName>.", with `title` = null, `fields = []` and `kind='access'`. The view's `title` is nullable, and the UI derives the heading from `capability`.
- Tool text: "Asked <human> to turn on <capabilityName> for you (request <id>). If they approve, you restart with it on and get a notice; you can keep working." The description names the Browser only.

- [ ] **Step 1: Failing tests:**
  - "stores one open access request addressed to the first human up, and its Inbox item";
  - a `test.each` of refusals with the exact text: spawned; archived; Browser already on; already on while the running process started without it (with the "It applies at your next restart, when you're idle." suffix, Review Focus 4); an open request exists; rootless setup (`browserUnsupportedMessage("rootless") + " Ask a human."`); no human up;
  - "after a decline the agent may ask again at once";
  - "the tool list has request_access" (`app.test.ts`);
  - "request_handoff with the Browser off names request_access".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `request-access.db.test.ts`, `request-handoff.db.test.ts` and `app.test.ts`; they pass.
- [ ] **Step 5: Commit:** `feat: request_access for the Browser`.

### Task 1.4: Approve

**Files:**
- Modify: `apps/server/src/agents/config-service.ts`:
  - add `settingCapability` next to `grantingSecrets` (`:425`); same lock, restore and `grantSaved` pattern (`:504-532`);
  - add `setCapabilityInYaml(text, c, on): string | null` next to `grantInYaml` (`:804`).
- Modify: `apps/server/src/agents/config-changes.ts:197-222` (`configSaved` opts gain `requestedBy?: string`) and `:530-543` (`apply`: `wake` is also true when `requestedBy === agent.ref`; `config_changed` carries `requestedBy`).
- Modify: `packages/shared/src/events.ts:265`: `config_changed` gains `requestedBy: z.string().optional()`.
- Modify: `apps/server/src/agents/notices.ts:6-31`: add `"access_approved"` to `NoticeType` and `SESSION_PROOF_NOTICES`. Add `notices.accessApproved({ by, capability })`: "<by> approved your request: your browser is on." / "… Docker inside is on."
- Modify: `apps/server/src/forms/form-service.ts`:
  - `approve(user, id)`;
  - `forAddressee` returns `kind`, `capability`, `outcome` and `blocker` (computed from `AccessDeps`);
  - `answer` refuses `kind='access'` with a 400.
- Modify: `apps/server/src/routes/form-requests.ts`: `POST /api/form-requests/:id/approve` (empty body; response `formRequestResponseSchema`).
- Modify: `apps/server/src/forms/form-view.ts:60-89`: map the new columns into the view (`outcome` from `answers.outcome`).
- Test: `apps/server/src/forms/access-approve.db.test.ts` and `apps/server/src/routes/form-requests.test.ts`

**Interfaces:**
- Produces:
  - `ConfigService.settingCapability<T>(ref: string, c: AccessCapability, fn: (set: (tx: Exec, o: { actor: HumanActor; requestedBy: string }) => Promise<boolean>) => Promise<T>): Promise<T>`. `set` returns false when the setting is already on (nothing written).
  - `FormService.approve(user: { id: string; actor: HumanActor }, id: string): Promise<FormRequestView & { agentRef: string }>`.
- Approve flow (spec §5.3):
  - `lockOpen` (`form-service.ts:560`), then the blockers;
  - a blocker → `ApiError(409, "cannot_approve", blockerLine(...))`, and the request stays open;
  - setting already on → resolve `already_on` with `resolved_by` = **null** ("by the factory"): the approver didn't turn it on, and §5.4's auto-resolve missed it (a file edit), so the real actor is unknown (proxy A2);
  - otherwise `set`, then state `answered`, `answers = { outcome: "approved" }`, resolve the Inbox item (`this.resolved`, `:493`);
  - after the commit: insert the `access_approved` notice. Adopt it without waking when the agent has a process (`runtimes.adoptNotice`, `runtimes.ts:600`); otherwise deliver it (`this.deliver`).

  The waking restart comes from `configSaved` with `requestedBy`.

- [ ] **Step 1: Failing tests:**
  - "approve writes browser.enabled: true in agent.yaml as the human, resolves the request as approved, and records config_changed with requestedBy";
  - "approve on an agent with a live process adopts access_approved without waking and requests a waking restart" (fake runtime: assert `requestRestart` got `wake: true` and the notice row isn't delivered before the restart);
  - "approve on a hibernated agent delivers access_approved";
  - "two approves at once: one write, one notice, the other 409 not_open" (Review Focus 1);
  - "approve after the setting was turned on resolves as already_on, never an error" (Review Focus 2);
  - "agent.yaml that doesn't parse: 409 config_needs_repair, request still open, file unchanged" (Review Focus 3);
  - "a non-addressee gets 404; answer on an access request is 400; approve on a form is 400";
  - "a rootless setup at approve: 409 cannot_approve with the human line; GET shows blocker browser_unsupported".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the two test files plus `apps/server/src/forms/form-answer.db.test.ts`; they pass.**
- [ ] **Step 5: Commit:** `feat: approve an access request`.

### Task 1.5: Auto-resolve "already on", decline and expiry copy, withdrawal

**Files:**
- Modify: `apps/server/src/agents/config-changes.ts:560-590` (`apply`): when `changes` include `BROWSER_TURNED_ON` (`packages/shared/src/config-changes.ts:138`), call the narrow callback `onCapabilityOn(agentId, capability, actor)`. `ConfigChanges` takes it as a dependency, and `app.ts` wires it to `forms.resolveAlreadyOn` after both are built. `ConfigChanges` never imports `FormService`, so there is no cycle (proxy E).
- Modify: `apps/server/src/forms/form-service.ts`: `resolveAlreadyOn(agentId, c, actor: Actor | null)`.
- Modify: `apps/server/src/agents/notices.ts:161-168`: `formDeclined` and `formExpired` take an optional `capability` and use spec §5.5's exact access copy.
- Test: `apps/server/src/forms/access-lifecycle.db.test.ts`

**Interfaces:**
- Produces: `FormService.resolveAlreadyOn(agentId: string, c: AccessCapability, by: Actor | null): Promise<void>`. It resolves the open request as `answered` with `{ outcome: "already_on" }`. `resolved_by` is the actor's principal; a Chief of Staff actor's owner is shown by the web, and the stored value is the CoS principal. Null for a file edit. It resolves the Inbox item and publishes, with no notice to the agent.

- [ ] **Step 1: Failing tests:**
  - "a human turning the Browser on in Config resolves the open request as already_on with resolved_by";
  - "a profile write that turns it on for two agents resolves each agent's request";
  - "turning it on with no open request writes nothing";
  - "decline sends 'Dana declined your request for the Browser: \"…\"' and without a note '… for the Browser.'";
  - "expiry sends the access expiry line";
  - "archiving the requester withdraws its access request".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, plus `apps/server/src/forms/form-lifecycle.db.test.ts`; they pass.**
- [ ] **Step 5: Commit:** `feat: access requests resolve when the setting is already on`.

### Task 1.6: Inbox item and push

**Files:**
- Modify: `apps/server/src/inbox/inbox-store.ts:486-515` (`formsOf`): select `kind` and `capability`.
- Modify: `packages/shared/src/notification-copy.ts:147,205-222`: an access item's body is "Needs " + `accessAsked(c)`. A group mixing kinds keeps "N requests". The title stays `aboutTitle` (`:214`), so the push reads "@dev · Needs the Browser".
- Test: `packages/shared/src/notification-copy.test.ts` and `apps/server/src/routes/inbox.test.ts`

- [ ] **Step 1: Failing tests:**
  - "an open access item pushes 'Needs the Browser' titled with the requester";
  - "an access request and a form from one agent group as '2 requests'";
  - "the Inbox item carries kind and capability".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; they pass.**
- [ ] **Step 5: Commit:** `feat: access requests in the Inbox and push`.

### Task 1.7: Web: `AccessRequest`

Apply `react-best-practices` and `composition-patterns`.
- A sibling `AccessRequest` card, not boolean props on `OpenCard`: `FormRequest` (`form-request.tsx:83`) dispatches on `request.kind`.
- Extract the shared shell pieces (`OpenUntil` :581, `DeclineRow` :619, `NotOpenLine` :159, `Stamp` :1112, `RestartLine` :1251) as exports, unchanged. There are no new contexts.

**Files:**
- Create: `apps/web/src/features/forms/access-request.tsx`
- Modify:
  - `apps/web/src/features/forms/form-request.tsx` (dispatch on `kind`; `STATE_WORD` :144 maps an access request's `outcome` to "Approved" / "Already on");
  - `apps/web/src/features/forms/api.ts` (`useApprove(id, agentRef)`, settling like `useSettle`);
  - `apps/web/src/features/inbox/form-row.ts:7-27` (`formLine`: open "Asked for the Browser"; resolved word from the outcome; the second row line is the reason);
  - `apps/web/src/features/chat/form-entry.tsx:32` (the speaker line "asked for the Browser").
- Test: `apps/web/src/features/forms/access-request.test.tsx` and `apps/web/src/features/inbox/form-row.test.ts`

**Interfaces:**
- Produces: `AccessRequest({ request, agentRef, place, live }: { request: FormRequestView & { kind: "access" }; agentRef: string; place: "chat" | "inbox"; live?: boolean })`.
- Behaviour, exact from spec §5.6:
  - an `h3` heading with `capabilityHeading`, `tabIndex={-1}`, focused in the Inbox pane on fine pointers. Approve is never autofocused, and Approve has no ⌘/Ctrl+Enter;
  - the lead-in plus `<ul>` from `approvingGives`;
  - no Summary line;
  - "Approving…" with a spinner; Decline is held while pending;
  - `blocker` → the failure line (`role="alert"`), and Approve is `aria-disabled` plus `aria-describedby`;
  - a 409 `cannot_approve` → the same line, and focus goes back to Approve;
  - an `already_on` response → that resolved entry;
  - resolved heads per spec §5.6's table, with glyphs Check, SlidersHorizontal, X, Clock and Undo2;
  - resolved while focus is inside → focus moves to the entry and the polite region announces it.

- [ ] **Step 1: Failing tests:**
  - "open card: heading names the Browser, the list shows the three lines, no summary line";
  - "in the Inbox the heading takes focus, never Approve; in chat nothing";
  - "Enter with focus on the heading doesn't approve";
  - "a blocker shows the human line and Approve does nothing on click";
  - "pending: 'Approving…', Decline held";
  - "409 cannot_approve shows the line and focus returns to Approve";
  - a `test.each` over resolved heads (approved, already_on by you / by Dana / by the factory, declined, expired, withdrawn) with exact text;
  - "the restart line shows only while the requester is restarting, within 10 minutes";
  - "form-row: 'Asked for the Browser', then 'Approved · 11:53'".
- [ ] **Step 2: Run; they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, plus `apps/web/src/features/forms/form-request.test.tsx`; they pass.** Then `pnpm --filter @open-factory/web exec tsc --noEmit`.
- [ ] **Step 5: Commit:** `feat(web): the access request card`.

### Task 1.8: Web: the Session line of a requested grant

**Files:**
- Modify: `apps/web/src/features/session/timeline-row.tsx:696` (`config_changed`): with `requestedBy`, the line reads "Turned on Browser · by Dana, requested by @dev", system tier, with `@dev` as a Mention chip.
- Test: `apps/web/src/features/session/timeline-row.test.tsx` (or the existing config_changed test file)

- [ ] **Step 1: Failing test:** "config_changed with requestedBy renders 'by Dana, requested by @dev'".
- [ ] **Step 2: Run; it fails.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run; it passes.**
- [ ] **Step 5: Commit:** `feat(web): requested-by on config changes`.

### Task 1.9: DESIGN.md amendments A, B, G, H and docs

**Files:**
- Modify: `DESIGN.md`:
  - **A:** an "Access request" paragraph after the Form request paragraph (`:336`);
  - **B:** change "Only Answered and Provided carry a check" to "Only Answered, Provided and Approved carry a check; Already on carries the settings glyph";
  - **G:** the Notifications sheet (`:409`) and the Form request push sentence gain "Needs the Browser" / "Needs Docker inside";
  - **H:** Risk acknowledgements (`:385`) gain: "Capability grants (the Browser, Docker inside) are disclosed by the request card's list and the setting's note; they are not risk acknowledgements."
- Modify: `apps/docs/src/content/docs/concepts/form-requests.md` (a "Requesting access" section: the tool, its refusals, approve and decline) and `apps/docs/src/content/docs/self-hosting/browser.md` (agents can ask with `request_access`).

- [ ] **Step 1: Edit, using the spec's exact wording; DESIGN.md is ASD-STE-style prose, as around it.**
- [ ] **Step 2:** `pnpm --filter @open-factory/docs build` passes.
- [ ] **Step 3: Commit:** `docs: access requests (DESIGN.md amendments A, B, G, H)`.

### Task 1.10: PR 1 wrap-up
- [ ] Whole-branch review (`superpowers:requesting-code-review`), with a scoped security review of Approve: the addressee-only boundary and the human-only setting.
- [ ] Screenshots, 390px and desktop, light and dark:
  - the open card in chat and in the Inbox pane;
  - a blocker;
  - pending;
  - each resolved head;
  - the Inbox row;
  - the Session line.

  Use `PORT=3181` and `FACTORY_HOME=/tmp/docker-inside-home-p1`. Send every screenshot to the designer and copy the tech lead.
- [ ] Pre-push checklist (spec-pipeline `references/open-factory.md`): fast-forwards on main; Or Levi only, no trailers; leak-shape grep clean; no stray files; the pinned tests; web and server `tsc` (shared schemas changed); biome on the changed files.
- [ ] Push. PR #348 already exists as a draft: replace its body's "Changes" with the real changes.
- [ ] Watch CI in the background and fix failures. Report to the tech lead with CI green, with per-task model, fix rounds and minutes.

---

## PR 2 — `feat/docker-inside-2`: the base image

### Task 2.1: Docker Engine in `base`

**Files:**
- Modify: `images/base/Dockerfile`:
  - a new step after the `gh` step (`:30-38`): Docker's apt repository with its signed key, then `docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin iptables`, pinned by `ARG DOCKER_VERSION` to an apt version string;
  - `groupadd --system docker`, and in step 5 (`:61-79`) `usermod -aG docker agent`;
  - the label `io.open-factory.docker-engine="${DOCKER_VERSION}"` in step 14 (`:254-259`).

  No `VOLUME`.
- Create: `images/base/docker-version` (the pin, read by `base-image.yml`'s resolve job, like `codex-version`).
- Modify: `images/base/check-binaries.sh`: also `docker --version`, `dockerd --version`, `docker compose version` and `docker buildx version`, run with `--entrypoint` (no daemon).
- Modify: `.github/workflows/base-image.yml` (resolve `docker_version`) and `base-image-build.yml` (the build-arg).
- Test: `images/base/test/smoke.sh`, new section `docker`.

- [ ] **Step 1:** Add the `docker` smoke section: "the image has the docker CLI, dockerd, compose and buildx at the pinned version; agent is in the docker group".
- [ ] **Step 2:** Build locally: `docker build -t open-factory-base:di-p2 --build-arg CLAUDE_CODE_VERSION=$(cat images/base/claude-code-version) --build-arg CODEX_VERSION=$(cat images/base/codex-version) --build-arg AGENT_BROWSER_VERSION=$(cat images/base/agent-browser-version) --build-arg DOCKER_VERSION=$(cat images/base/docker-version) images/base`. Then `SMOKE_SECTIONS=docker images/base/test/smoke.sh open-factory-base:di-p2 $(cat images/base/claude-code-version)`. It fails before the change and passes after.
- [ ] **Step 3:** Record the image size change in the PR body (expected about 200 MB).
- [ ] **Step 4: Commit:** `feat(image): Docker Engine in base`.

### Task 2.2: The entrypoint starts dockerd; the `docker` stand-in

**Files:**
- Modify: `images/base/entrypoint.sh`. Between step 6 (`:71`) and the ready marker (`:74`):
  - when `DOCKER_INSIDE=1` and running as root: start `dockerd --group docker` in the background, logging to `/var/log/dockerd.log`, and poll `docker info` for up to 45 s. **If dockerd exits or never answers, the start goes on** (proxy C1, the Q7 rule): it writes `/run/open-factory/docker-failed`, logs the last 20 lines of the log, and continues;
  - `DOCKER_INSIDE` values: unset/`0` (off), `1` (on), `unavailable:no_sysbox` or `unavailable:unknown` (proxy A1); there is no exit-code path for other values (proxy B5);
  - the ready marker is touched after the dockerd attempt, whether it succeeded or not.
- Create: `images/base/docker-standin.sh`, installed as `/opt/factory/bin/docker` (first on PATH, `Dockerfile:13`):
  - when `/var/run/docker.sock` exists, `exec /usr/bin/docker "$@"`;
  - when `DOCKER_INSIDE=unavailable:no_sysbox`: "Docker inside is on for this agent, but this host can't run it (no Sysbox). A human has to fix the host." (stderr, exit 1);
  - when `DOCKER_INSIDE=unavailable:unknown`: "Docker inside is on for this agent, but this host can't run it right now (Docker couldn't be checked). A human has to look at the host." (stderr, exit 1);
  - when `/run/open-factory/docker-failed` exists: "Docker inside didn't start; see /var/log/dockerd.log." (stderr, exit 1);
  - else: "Docker isn't enabled for this agent. Ask for it with the request_access tool (capability docker); a human can approve it." (stderr, exit 1).
  - The entrypoint exports `DOCKER_INSIDE` into the dropped environment (`setpriv … env …`, `:78-79`), so `docker exec` sessions see it too. Note that `docker exec` takes the container's `Env`, which the factory sets (Task 3.4).
- Modify: `.github/workflows/base-image.yml:41`: shellcheck adds `images/base/docker-standin.sh`.
- Test: `images/base/test/smoke.sh`, section `docker`.

**What is verified here, and what isn't:**
- **Verified:** both stand-in messages and exit codes; that `DOCKER_INSIDE=1` under runc (dockerd can't run there) still becomes ready within 45 s, writes `docker-failed`, and the stand-in prints the didn't-start message; never privileged; `/usr/bin/docker` is reached when a socket exists. For the last one, the smoke test creates a fake socket with `nc -lU` in a test container, unprivileged, and checks that `docker version --format x` attempts it (the stand-in's exec path).
- **Not verified (spec §3.1 V2):** a dockerd that really starts. It needs Sysbox, so do not try `--privileged`.

- [ ] **Step 1: Failing smoke assertions,** as listed above. Each uses `docker run --rm` with `-e HOST_UID/HOST_GID`, never `--privileged`.
- [ ] **Step 2: Rebuild; run** `SMOKE_SECTIONS="docker entrypoint" images/base/test/smoke.sh …`. The new assertions fail.
- [ ] **Step 3: Implement; shellcheck both scripts** (`docker run --rm -v "$PWD:/m" koalaman/shellcheck:stable …`, since the host has no shellcheck).
- [ ] **Step 4: Rebuild; the smoke sections pass,** including the old `entrypoint` and `ownership` ones.
- [ ] **Step 5: Commit:** `feat(image): dockerd on DOCKER_INSIDE=1, and the docker stand-in`.

### Task 2.3: CI: the Sysbox smoke test on a GitHub runner

**Files:**
- Create: `images/base/test/sysbox-check/`: `run-check.sh`, `Dockerfile.check` and `README.md`, copied from the tech lead's kit (`/home/ubuntu/open-factory/agents/3d2wsq84/workspace/sysbox-check/`). Point `Dockerfile.check` at the built image, so its own Docker install step is dropped now that `base` has Engine, and `check-entrypoint.sh` goes (the real entrypoint does it).
- Modify: `.github/workflows/base-image-build.yml`: after Smoke test (`:96-111`), on both arches (see the PR 2 slice on `feat/docker-inside-2`), a step "Sysbox smoke":
  - download `sysbox-ce_0.7.2.linux_<arch>.deb`;
  - `sha256sum -c` against that arch's digest: amd64 `50cde0e1124c2f028792ca66ab6b3949730ec38768dca1ef93d669802275ddd9`, arm64 `b565c1ae4fbd4df4892e771edf121e4308db5b4699402b45768d00cda52ea2e9`;
  - `sudo apt-get install -y jq ./sysbox-ce_0.7.2.linux_<arch>.deb`;
  - run `run-check.sh single` with `BASE` = the built ref.

  The runner is a throwaway VM, so this does not touch our host. arm64: skip with a log line unless an arm64 .deb exists for v0.7.2 (check the release assets while writing the step).
- Modify: `apps/docs/src/content/docs/contributing/development.md`: one paragraph on the Sysbox CI step.

**What is verified here, and what isn't:**
- **Verified:** the step runs in CI on the PR, and the YAML is valid. Its results on a non-AWS kernel count toward V1–V10 as "CI evidence", not as V12 (our kernel).
- **Not verified:** V15 itself until the PR's CI runs. Record its result in the PR body.

- [ ] **Step 1:** Write the step and the kit; `bash -n` every script; shellcheck them in a container.
- [ ] **Step 2: Commit:** `ci(image): Sysbox smoke on the runners`.
- [ ] **Step 3:** After pushing (Task 2.4), read the step's log. Record each PASS or FAIL in spec §3.1 as "CI evidence (runner kernel <uname -r>)" in one commit: `docs(spec): Sysbox CI evidence`.

### Task 2.4: PR 2 wrap-up
- [ ] Whole-branch review, with a scoped security review of the entrypoint: the root-only dockerd start, the drop still happens, and no `--privileged` anywhere.
- [ ] No UI, so no screenshots and no designer review. Say so in the report.
- [ ] Pre-push checklist; push; draft PR based on `feat/docker-inside`; watch CI (Base image workflow included); report.

---

## PR 3 — `feat/docker-inside-3`: server

### Task 3.1: The setting in shared: schema, policy, change lines, verbs

**Files:**
- Create: in `packages/shared/src/browser-config.ts`'s style, `packages/shared/src/docker-config.ts`: `dockerYamlSchema = strictObject({ enabled: z.boolean().default(false) })`, `toDockerConfig`, `dockerConfigSchema`.
- Modify:
  - `packages/shared/src/profiles.ts:77,99,138` and `packages/shared/src/agent-config.ts:67,87`: the `docker` key;
  - `packages/shared/src/agent-policy.ts:14,82,195`: `docker` is on no editable list; an agent's change is refused with `DOCKER_HUMANS_ONLY = "The Docker inside setting is for humans."`;
  - `packages/shared/src/config-changes.ts:136-170`: `DOCKER_TURNED_ON = "docker inside: off → on"` and `DOCKER_TURNED_OFF`, emitted like `browserLines`;
  - `packages/shared/src/chat-actions.ts:38,62`: `docker_on` and `docker_off`;
  - `packages/shared/src/access-requests.ts`: `OFFERED_CAPABILITIES` is deleted; `requestAccessArgsSchema` uses `ACCESS_CAPABILITIES` directly, so there is one list (proxy B3).
- Test: `packages/shared/src/docker-config.test.ts`, `agent-policy.test.ts` and `config-changes.test.ts`

- [ ] **Step 1: Failing tests:**
  - "agent.yaml and profile.yaml parse docker.enabled, default off";
  - "an agent actor's change under docker: is refused with the exact sentence; a human's passes";
  - "turning it on gives 'docker inside: off → on'";
  - "request_access args accept docker".
- [ ] **Step 2–4: Run; they fail; implement; they pass.**
- [ ] **Step 5: Commit:** `feat(shared): the Docker inside setting`.

### Task 3.2: Sensitive changes and the setting's reader

**Files:**
- Modify: `apps/server/src/chief-of-staff/config-actions.ts`:
  - `:15` `ReviewSection` gains `"docker"`;
  - `:22` `docker_on | docker_off`;
  - `:64-65` the push rules;
  - `:88-96` `docker_on: "docker"`, `docker_off: null`;
  - `:117-120` "Turned on Docker inside for <to>" / "Turned off Docker inside for <to>".
- Modify: `apps/server/src/agents/config-store.ts:135`: `dockerOf(ref): Promise<{ enabled: boolean }>`, as lenient as `browserOf`.
- Test: `apps/server/src/chief-of-staff/config-actions.test.ts`

- [ ] **Step 1: Failing tests:**
  - "a Chief of Staff turning Docker inside on records docker_on with Review section docker";
  - "turning it off records docker_off with no Review".
- [ ] **Step 2–4.**
- [ ] **Step 5: Commit:** `feat: Docker inside as a sensitive change`.

### Task 3.3: Sysbox detection

**Files:**
- Modify: `apps/server/src/runtime/docker/client.ts:54-55,274-277`: `info()` also returns `runtimes: string[]` (the keys of `docker.info().Runtimes`).
- Create: `apps/server/src/runtime/docker/sysbox.ts`:
  - `DOCKER_INSIDE_RUNTIME = "sysbox-runc"`;
  - `sysboxSupport(d: { docker: Pick<DockerClient, "info"> }, o?: { fresh?: boolean }): Promise<"present" | "absent" | "unknown">`. It is cached for 60 s; `fresh` skips the cache. An `info()` that throws gives `unknown`.
- Modify: `apps/server/src/agents/config-service.ts:166-182`: a `dockerSupportIssue` beside `browserSupportIssue`. It is a warning on `docker.enabled` when the setting is on and Sysbox is `absent`: "This host has no Sysbox; it starts without Docker inside".
- Modify:
  - `packages/shared/src/agents.ts:383` (`agentConfigResponseSchema`) and `packages/shared/src/config.ts:49` (`profileConfigResponseSchema`): `host: z.object({ sysbox: z.enum(["present","absent","unknown"]) })`;
  - the two GET routes: `apps/server/src/routes/agents.ts:182` and the profile config route.
- Wire in `apps/server/src/app.ts` beside `browserSupport` (`:409,614`). `AccessDeps.sysbox` (Task 1.3) now uses it.
- Test: `apps/server/src/runtime/docker/sysbox.test.ts` (fake docker) and `apps/server/src/routes/agents.config.test.ts`

**What is verified here, and what isn't:**
- **Verified:** `absent` on this host, for real. Do one manual read with `docker info --format '{{json .Runtimes}}'` (read-only), plus fake-docker tests for `present` and `unknown`.
- **Not verified:** V13 (`present` against a real Sysbox).

- [ ] **Step 1: Failing tests:**
  - a `test.each` over `{runc}` → absent, `{runc, sysbox-runc}` → present, a throwing info → unknown;
  - "the cache holds 60 s; fresh re-reads";
  - "GET config carries host.sysbox";
  - "the warning shows only while docker.enabled is on and Sysbox is absent".
- [ ] **Step 2–4.**
- [ ] **Step 5: Commit:** `feat: Sysbox detection`.

### Task 3.4: The container spec, the start mode and the data folder

**Files:**
- Modify: `apps/server/src/runtime/docker/spec-hash.ts:9-41,61-64`:
  - `SpecInputs` gains `dockerInside: "on" | "unavailable" | "off"` and `dockerDataDir?: string`;
  - `on` adds `HostConfig.Runtime = DOCKER_INSIDE_RUNTIME`, the bind `dockerDataDir → /var/lib/docker` (rw) and `Env` `DOCKER_INSIDE=1`;
  - `unavailable` adds only `DOCKER_INSIDE=unavailable`;
  - `off` adds nothing (an unchanged hash for today's agents).
- Modify: `apps/server/src/runtime/docker/containers.ts:52-70,131-201`: pass the two through `createOptions`, `ensure` and `specHash`/`recheck`.
- Modify: `apps/server/src/agents/start.ts:52-55,515-526`: `DockerLaunch` gains `dockerInside` and `dockerDataDir`. The mode is decided at prepare:
  - setting off → `off`;
  - setting on and runtime local → `off` (Q6);
  - setting on and Sysbox `present` (read with `fresh: true`) → `on`;
  - Sysbox `absent` → `unavailable:no_sysbox`; `unknown` → `unavailable:unknown` (Q7, proxy A1).
- Modify: `apps/server/src/workspace/paths.ts:20`: `dockerDataDir(factoryHome, ref) = path.join(agentStateDir(...), "docker")`. Create it with mode 0700 before an `on` create, like `browser/manager.ts:553`.
- Modify: `apps/server/src/agents/agent-runtime.ts:3966-3973`: pass the launch fields through.
- Modify: `apps/server/src/runtime/docker/containers.ts:22-23,` `waitReady`: an `on` container waits up to `DOCKER_INSIDE_READY_TIMEOUT_MS = 60_000` (spec §6.3; dockerd's own wait is 45 s, and a failed dockerd still becomes ready). Every other container keeps `READY_TIMEOUT_MS` (30 s). Test: "an `on` container's ready wait is 60 s, the others' 30 s". V2 measures the real start time.
- Test: `apps/server/src/runtime/docker/containers.test.ts`, a new `spec-hash.test.ts` and `apps/server/src/agents/start.test.ts` (or the existing start test file)

**What is verified here, and what isn't:**
- **Verified:** the hash changes and the create options for each mode (fake docker); `off` keeps today's hash byte-equal; the fallback mode on this host.
- **Setuid gate (proxy A5):** if PR 2's CI shows V4 failing (an inner root plants a setuid-root file on the host), the fix is part of this task, before anything else in PR 3: a `nosuid` workspace mount, or a Sysbox ID-mapping option. The tech lead picks which from the CI evidence.
- **Not verified:** V1, V3, V5 and V8 (a real `sysbox-runc` container; the 5 s stop with an inner dockerd). The stop timeout stays `STOP_T_SECONDS = 5` (`containers.ts:19`), and V8 decides whether it changes.

- [ ] **Step 1: Failing tests:**
  - "off: the create options equal today's (hash unchanged for an agent without docker)";
  - "on: Runtime sysbox-runc, the data bind on /var/lib/docker, DOCKER_INSIDE=1";
  - "unavailable: no runtime and no bind, DOCKER_INSIDE=unavailable, never Privileged" (assert `Privileged` is absent and no mount targets `/var/run/docker.sock`);
  - "turning the setting on re-creates the container (hash differs)";
  - a `test.each` over the start-mode table: off/local/present/absent/unknown.
- [ ] **Step 2–4.**
- [ ] **Step 5: Commit:** `feat: Docker inside in the container spec`.

### Task 3.5: Fallback notice, no-engine detection, and the agent's status

**Files:**
- Modify: `apps/server/src/agents/notices.ts`:
  - `NoticeType` gains `docker_inside_unavailable`;
  - `notices.dockerInsideUnavailable(reason: "no_sysbox" | "unknown" | "no_engine" | "failed")`: "Docker inside is on, but this host has no Sysbox, so this start runs without it." / "… but this host can't run it right now (Docker couldn't be checked), so this start runs without it." / "… but this image has no Docker Engine, so this start runs without it." / "… but Docker inside didn't start; see /var/log/dockerd.log in the sandbox.". The CPO confirms the two new lines with PR 3's decision comment (proxy A1, C1).
- Modify: `apps/server/src/agents/agent-runtime.ts` (after `ensureContainer`):
  - read `io.open-factory.docker-engine` from the image (`docker.imageLabel`, used at `containers.ts:197-200`). When the mode is `on` and the label is missing, the state is `no_engine`;
  - after the ready wait, check for `/run/open-factory/docker-failed` (one `execRun`); when it exists, the state is `failed` (proxy C1);
  - keep the last start's state in the runtime (`dockerInsideState`);
  - deliver the notice only when the state changes from the last start's, and order it after a pending `access_approved`.
- Modify: the agent status/summary schema (`packages/shared` `AgentSummary`, as `browser` is published at `agent-runtime.ts:5738`): `dockerInside: "off" | "on" | "no_sysbox" | "unknown" | "no_engine" | "failed" | "local" | null`.
- Test: `apps/server/src/agents/docker-inside.db.test.ts`

- [ ] **Step 1: Failing tests:**
  - "an agent with the setting on, on a host without Sysbox, starts with DOCKER_INSIDE=unavailable and gets one docker_inside_unavailable notice";
  - "a second start in the same state sends no second notice";
  - "an image without the engine label gives no_engine";
  - "the summary reads no_sysbox / local / on".
- [ ] **Step 2–4.**
- [ ] **Step 5: Commit:** `feat: Docker inside falls back and says why`.

### Task 3.6: Disk use and deletion of the data folder

**Files:**
- Create: `apps/server/src/runtime/docker/docker-data.ts`:
  - `dockerDataUsage(ref): Promise<{ bytes: number } | { bytes: null } | null>`: null when there is no folder; `{ bytes: null }` when it isn't measured within 1000 ms. **Always** through a helper container `docker run --rm --network none -v <dir>:/d:ro <defaultImage> du -sb /d` (runc, unprivileged). One path (proxy B4): under Sysbox the inner root owns the files. If V10 later shows the factory user can do it directly, swap it to the plain call and drop the helper. Don't keep both;
  - `removeDockerData(ref)`: **always** the helper container `rm -rf /s/docker` with `-v <stateDir>:/s` (same rule).
- Modify: `apps/server/src/workspace/workspace.ts:203-204`: `deleteWorkspace` calls `removeDockerData` before removing the state folder.
- Modify: `apps/server/src/routes/agents.ts`: `GET /api/agents/:ref/docker-usage` → `{ bytes: number | null } | { folder: false }`. Humans only; an agent token gets 404, as `?section=browser` paths do.
- Test: `apps/server/src/runtime/docker/docker-data.test.ts` and `apps/server/src/routes/agents.test.ts`

**What is verified here, and what isn't:**
- **Verified:** with the factory user's own files (this host): the usage, the timeout giving null, the deletion, and the helper path through a fake docker that receives the right command.
- **Not verified:** V10 (inner-root-owned files).

- [ ] **Step 1: Failing tests:**
  - "usage of a folder with a 1 MB file is ≥ 1 MB";
  - "no folder → folder: false";
  - "a du slower than 1 s → bytes null";
  - "remove runs the helper with the state dir bound and no privilege";
  - "an agent token gets 404 on docker-usage".
- [ ] **Step 2–4.**
- [ ] **Step 5: Commit:** `feat: Docker data usage and cleanup`.

### Task 3.7: `request_access("docker")`

**Files:**
- Modify: `apps/server/src/forms/form-service.ts`:
  - the refusals for docker: local → `LOCAL_HAS_DOCKER`; Sysbox `absent` → `NO_SYSBOX`; `unknown` doesn't refuse;
  - the approve blockers `no_sysbox` and `local`;
  - `settingCapability(…, "docker")` writes `docker.enabled: true`.
- Modify: `apps/server/src/agents/config-changes.ts`: auto-resolve on `DOCKER_TURNED_ON` as well (Task 1.5).
- Modify: `apps/server/src/mcp/tools/request-access.ts`: the description names both capabilities.
- Test: extend `request-access.db.test.ts` and `access-approve.db.test.ts`

**What is verified here, and what isn't:**
- **Verified:** every refusal and blocker on this host (`absent`); with a fake `present`, approve writes the setting, the notice reads "… Docker inside is on.", and the restart is requested with wake.
- **Not verified:** V13 (the real happy path) and V14.

- [ ] **Step 1: Failing tests:**
  - `test.each` refusals: docker from a local agent, docker with Sysbox absent, docker already on;
  - "with Sysbox present, approve turns docker.enabled on with requestedBy and adopts the notice";
  - "a human turning Docker inside on resolves the open docker request as already_on".
- [ ] **Step 2–4.**
- [ ] **Step 5: Commit:** `feat: request_access for Docker inside`.

### Task 3.8: Smoke on this host

- [ ] Build the PR 2 image locally (`open-factory-base:di-p3`). Start the server with `PORT=3181`, `FACTORY_HOME=/tmp/docker-inside-home-p3`, `FACTORY_DEFAULT_IMAGE=open-factory-base:di-p3` and the test database. Create a Docker-runtime agent with `docker.enabled: true`.
- [ ] Check:
  - the container has no `Runtime` override and no `/var/lib/docker` bind (`docker inspect … | tr -d '\000'`);
  - `DOCKER_INSIDE=unavailable`;
  - one fallback notice;
  - `docker ps` inside prints the "can't run it (no Sysbox)" message;
  - turning the setting off re-creates the container without the env.
- [ ] Turn it off and terminate the agent; the state folder is gone. Stop the server by its pid file. Remove the test agent's containers by name.
- [ ] Add any new not-verified item to spec §3.1 and commit: `docs(spec): PR 3 Sysbox verification rows`.

### Task 3.9: PR 3 wrap-up
- [ ] Whole-branch review, with a scoped security review: the human-only setting, never privileged, the helper container's mounts, and the usage route's audience.
- [ ] No new UI, so no screenshots. Say so.
- [ ] Pre-push checklist (shared schemas changed: web and server `tsc`, and grep the tests for fixtures of the changed responses `GET /api/agents/:ref/config` and the agent summary); push; draft PR based on `feat/docker-inside` (PR 1; PR 2 is on main, proxy D2); watch CI; report.

---

## PR 4 — `feat/docker-inside-4`: web and docs

### Task 4.1: The Docker inside section and the held checkbox

Apply `react-best-practices` and `composition-patterns`:
- The section is its own component, keyed on `(draftRuntime, savedOn, draftOn, sysbox)` through one pure `dockerSectionState()`, not nested booleans.
- The held checkbox is a variant of the existing checkbox (an `held` prop on the form-control component with `aria-disabled`, `aria-describedby` and inert handlers), not a new control family.

**Files:**
- Create: `apps/web/src/features/config/docker-section.tsx` and `apps/web/src/features/config/docker-section-state.ts`.
- Modify:
  - the checkbox form control (in the `components/ui` checkbox used by `browser-section.tsx:164`): a `held` variant;
  - `apps/web/src/features/config/config-form.tsx:84` (after `<BrowserSection />`);
  - `apps/web/src/features/config/section-nav.tsx:17,94` (`HUMANS_ONLY` gains `docker`, plus a nav entry);
  - `apps/web/src/features/profiles/profile-config-tab.tsx:76,101`.
- Test: `apps/web/src/features/config/docker-section.test.tsx` and `docker-section-state.test.ts`

**Interfaces:**
- Produces: `dockerSectionState(i: { draftRuntime: "docker" | "local"; savedOn: boolean; draftOn: boolean; sysbox: "present" | "absent" | "unknown"; issue?: "no_sysbox" | "no_engine" }): { control: "checkbox" | "held" | "readonly"; note: { tone: "error" | "warning" | "muted" | "help"; text: string; link?: "docs" } | null }`.
  - It follows spec §8.1's table and the draft-vs-saved rule: `held` and `readonly` only while saved and draft are both off.
  - Note priority: error > warning > held reason > turning-off > help, with the exact CPO strings.

- [ ] **Step 1: Failing tests:**
  - a `test.each` over the §8.1 table rows and the draft/saved combinations;
  - "a held checkbox ignores click and Space, stays focusable, is described by 'Needs Sysbox on the host'";
  - "saved on + Local: uncheck, then re-check; focus stays on the checkbox" (Review Focus 5);
  - "an agent viewer has no Docker inside nav entry";
  - "a Chief of Staff's own Config shows 'Docker inside · Off' read-only";
  - "Review's ?section=docker scrolls to the section in every state".
- [ ] **Step 2–4.**
- [ ] **Step 5: Commit:** `feat(web): the Docker inside section`.

### Task 4.2: The data line and the save bar

**Files:**
- Modify: `apps/web/src/features/config/docker-section.tsx`: `DockerDataLine`, a query to `GET /api/agents/:ref/docker-usage`, agents only.
  - The value slot is reserved while measuring, with no spinner;
  - "Docker data · 3.2 GB" with tabular numerals, using the file browser's byte formatter (reuse it; find it with `grep -rn "formatBytes" apps/web/src`);
  - after 1 s, or on an error, "—" with the accessible name and title "Not measured", and a late value replaces it;
  - no folder → no line;
  - with the saved setting off and data kept, the muted reclaim line.
- Modify: the save bar's consequence line where config consequences are worded (find "Restarts @" in `apps/web/src/features/config`): turning `docker.enabled` either way gives "Recreates @dev's container when idle. Its Docker data is kept."
- Test: `docker-section.test.tsx` (extend)

- [ ] **Step 1: Failing tests:** the five data-line states, and the save-bar line on toggle.
- [ ] **Step 2–4.**
- [ ] **Step 5: Commit:** `feat(web): Docker data line`.

### Task 4.3: Agent details row, action rows, and the card for docker

**Files:**
- Modify: `apps/web/src/features/session/agent-details.tsx:567,669`: `DockerInsideRow`, beside `BrowserRow`, from the summary's `dockerInside`: On / Off / "On · no Sysbox" / "On · not used (Local)", text only. For humans, Off links to `?section=docker`.
- Modify: `apps/web/src/features/chat/action-copy.ts:67,82-98`: `docker_on` and `docker_off` copy, and `REVIEWED` and `REVIEW_SECTION` get `docker`. Also `apps/web/src/features/chat/action-row.tsx:212`.
- Test: `apps/web/src/test/agent-details.test.tsx` and the action-row test file; `access-request.test.tsx` adds the docker list and the `no_sysbox` / `local` blocker lines.

- [ ] **Step 1: Failing tests:**
  - a `test.each` over the row values;
  - "docker_on renders 'Turned on Docker inside for @dev' with Review; docker_off without";
  - "the docker card lists the three Docker lines; the no_sysbox blocker holds Approve".
- [ ] **Step 2–4.**
- [ ] **Step 5: Commit:** `feat(web): Docker inside in Agent details and action rows`.

### Task 4.4: DESIGN.md amendments C–F and docs

**Files:**
- Modify: `DESIGN.md`:
  - **C:** a "Docker inside section" paragraph after the Browser section in Forms (`:322`);
  - **D:** the held checkbox in Form controls (`:299`);
  - **E:** the Docker inside row in Agent details (`:268`);
  - **F:** "Docker inside · Off" beside "Browser · Off" in the Chief of Staff's built-in lines.
- Create: `apps/docs/src/content/docs/self-hosting/docker-inside.md`, with spec §8.4's contents:
  - installing Sysbox CE v0.7.2 with its sha256, and the `bip` and `default-address-pools` note;
  - the setting;
  - hibernate stops inner containers;
  - `docker login` with a secret;
  - the known limits.

  Add it to the docs sidebar config next to `browser.md`. Link it from `docker-runtime.md` and `limitations.md`. This page is the section's docs link (`/self-hosting/docker-inside/`).
- [ ] **Step 1: Edit.** **Step 2:** `pnpm --filter @open-factory/docs build`. **Step 3: Commit:** `docs: Docker inside (DESIGN.md amendments C–F)`.

### Task 4.5: PR 4 wrap-up
- [ ] Whole-branch review.
- [ ] Screenshots, 390px and desktop, light and dark, with `PORT=3181` and `FACTORY_HOME=/tmp/docker-inside-home-p4`:
  - every §8.1 state: present, absent-held, absent-on with warning, Local off read-only, Local on;
  - draft-off over saved-on;
  - the data line's states;
  - the Agent details row values;
  - the docker_on row;
  - the docker request card with a blocker.

  `present` comes from the component test harness only. There is no test hook in the server (proxy B1). Send every screenshot to the designer and copy the tech lead.
- [ ] Pre-push checklist; push; draft PR based on `feat/docker-inside-3`; watch CI; report. The last PR's body closes #349.
