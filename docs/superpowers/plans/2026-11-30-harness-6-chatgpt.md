# Harness PR 6: ChatGPT Sign-in for Codex (untested) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A human adds a Codex credential by signing in with a ChatGPT account through Codex's device-code login. The factory keeps one host-owned `auth.json` per account and mounts it into every Codex agent that uses it. **It ships untested against a real account** (Or has no Codex subscription), and the PR title, body and UI say so.

**Architecture:** A `CodexDeviceLogin` service runs `codex app-server` on the host in a throwaway home under `FACTORY_HOME/state/codex-login/<attemptId>/` and calls `account/login/start {type:"chatgptDeviceCode"}`. It shows the URL and code, waits for `account/login/completed`, reads `auth.json` back with the hardened reader, and stores it per account. The Codex adapter bind-mounts that one file. The runtime restarts an agent once on an auth failure before showing "Sign in again". Everything is tested with the fake Codex (PR 4) and fake files; nothing here makes a network call in tests.

**Tech Stack:** TypeScript, Node `fs` (`O_NOFOLLOW`), Fastify, Zod, Drizzle/Postgres, React 19 + TanStack Query, shadcn/Radix, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-30-harness-pluggable-design.md`. Sections: §14 (the flow), §8.1 (data, the in-place write rule), §8.3 (restart once), §17.3, §17.4 (UI states), §4 F4/F21 (verified), §21.7, §20.2 row 6. Reference: `.worktrees/harness-fixtures/research/paperclip.md` (read-back checks, per-account store).

**Before Task 1:** rebase onto PR 5's final head and check these names against the code; where one differs, follow the code and note it in the PR body:
- PR 4's JSON-RPC client `CodexRpc` (`packages/harness/src/codex/rpc.ts`: `request(method, params)`, `onNotification`, `close()`);
- the fake Codex scenario format (`packages/harness/testing/fake-codex.mjs`);
- the adapter's `deliverCredential(c): CredentialDelivery` with `mounts`;
- `credentials.harness` and `kind` with the CHECK on the pair (PR 2);
- `config.codexBin` (`FACTORY_CODEX_BIN`).

## Global Constraints

- **Untested, flagged:**
  - The PR title ends in `(untested: no ChatGPT account)`.
  - The body lists what was run (F4: device-code start returns URL and code; F21: a symlinked `auth.json` is written through) and what wasn't (a completed login, a token refresh, refresh races, the refresh write path).
- **No secret leaves its file:** no log line, event, API response or error carries any part of `auth.json`, the user code (except in the owner's attempt view, like today's sign-in URL) or the account id. Logs use `{ userId, attemptId, reason }` with a fixed reason.
- **Files:**
  - Throwaway home `state/codex-login/<attemptId>/` (dir 0700) holds `config.toml` = `cli_auth_credentials_store = "file"\n`. It's deleted when the attempt ends, always (success, failure, cancel, timeout, server stop).
  - The account file is `state/credentials/codex/<account_id>/auth.json` (dir 0700, file 0600).
- **In-place write rule (§8.1):**
  - The first write of an account file is atomic (temp + rename, before any container mounts it).
  - Every later write is in place on the same inode (open `r+`, truncate, write, fsync), never rename and never delete-then-create.
- **Account id as a path segment:** it must match `^[A-Za-z0-9._-]{1,128}$` and not be `.` or `..`; anything else is a read-back failure.
- **Timeout:** 5 minutes (`CODEX_LOGIN_TTL_MS = 5 * 60_000`), then `account/login/cancel {loginId}` and the attempt ends `expired`.
- **One attempt per human at a time** (a new start replaces the old, like today's sign-in), plus the global cap of 3 live attempts.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`, no trailer, one commit per task.
- **Exact copy (§17.4, §8.3):**
  - Before start:
    - the notes `Device sign-in is beta: turn it on in ChatGPT → Settings → Security first.` and `API keys are recommended for large fleets.`;
    - the badge `Untested · beta` with the warning icon;
    - the button `Start sign-in`.
  - Waiting:
    - the link text is the URL, with the accessible description `Opens ChatGPT in a new tab`;
    - `Copy code`;
    - the pending line `Waiting for you to approve in ChatGPT…`;
    - the note `Code expires in 5 minutes.`;
    - `Cancel`.
  - Terminal:
    - `The code expired. Start sign-in again.`;
    - toasts `Added <name>` / `Updated <name>`;
    - failure `The sign-in didn't produce a usable login. Try again.` with `Retry`.
  - After a second auth failure: `Sign in again` (the action) and the Inbox notice `Codex credential <name> needs you to sign in again.`
- **Composition:** the panel is one compound component (`ChatgptSignIn.Before`, `.Waiting`, `.Done`) selected by the attempt state, with no boolean variant props. Derived text (expired, success) comes from state, never stored separately.

## Review Focus

1. **`auth.json` replaced by a symlink, made group-readable, oversized, owned by someone else, or holding `OPENAI_API_KEY`, between Codex's write and our read.** Expected: the one fixed failure message, nothing stored, home deleted. Test in Task 2.
2. **An `account_id` with `/` or `..`.** Expected: refused as an unusable login, no directory created outside `state/credentials/codex/`. Test in Task 2.
3. **Signing in again with the same account while agents run with the file mounted.** Expected: the inode is unchanged, so the running containers see the new tokens, and the credential row is updated (not duplicated), with the toast `Updated <name>`. Test in Task 3.
4. **The human closes the sheet or the server stops mid-attempt.** Expected: the app-server child is killed, `account/login/cancel` is sent if possible, and the throwaway home is gone. Test in Task 1.
5. **An auth failure, then a successful turn, then another auth failure days later.** Expected: each episode gets its own single silent restart. The counter resets on success, so a long-lived agent isn't pushed to "Sign in again" by two unrelated failures. Test in Task 5.

---

### Task 1: `CodexDeviceLogin`: attempts over app-server

**Files:**
- Create: `apps/server/src/harnesses/codex/sign-in/device-login.ts`
- Create: `packages/shared/src/codex-sign-in.ts` (attempt view schema)
- Create: `packages/harness/testing/scenarios/codex-login-{ok,fail,silent}.json` (fake Codex scenarios)
- Test: `apps/server/src/harnesses/codex/sign-in/device-login.test.ts`

**Interfaces:**
- Consumes: `CodexRpc` (PR 4), `config.codexBin`, `config.factoryHome`.
- Produces:

```ts
export const CODEX_SIGN_IN_STATES = ["starting", "awaiting_approval", "storing", "settled", "expired", "failed"] as const;
export const codexAttemptViewSchema = z.strictObject({
  attemptId: z.string(), state: z.enum(CODEX_SIGN_IN_STATES),
  verificationUrl: z.string().url().optional(), userCode: z.string().optional(),
  purpose: z.enum(["create", "replace"]), name: z.string().optional(),
  outcome: z.enum(["added", "updated"]).optional(),
});
class CodexDeviceLogin {
  start(userId: string, p: { name?: string; replace?: string }): Promise<CodexAttemptView>;
  view(userId: string): CodexAttemptView | null;
  wait(userId: string, attemptId: string): Promise<CodexAttemptView>;   // long-poll ≤ 50 s, as today's sign-in
  cancel(userId: string, attemptId: string): Promise<void>;
  close(): Promise<void>;                                                // server stop
}
```

- `storing` hands off to Task 2's `readAuthFile` and Task 3's `ChatgptAccounts.save`. Both are injected as deps, so this task tests them as fakes.
- `verificationUrl` must equal `https://auth.openai.com/codex/device` exactly (F4); anything else → `failed`.
- `userCode` must match `^[A-Z0-9]{4}-[A-Z0-9]{4,5}$`, else `failed`.

- [ ] **Step 1: Write failing tests** (fake Codex, fake clock)
- "starting a sign-in shows the verification URL and the code". Fake scenario `codex-login-ok` answers `account/login/start` with `{type:"chatgptDeviceCode", loginId, verificationUrl:"https://auth.openai.com/codex/device", userCode:"ABCD-EFGH5"}`. Expect `state: "awaiting_approval"` with both fields.
- "the throwaway home holds only the file-store config": while awaiting, `state/codex-login/<id>/config.toml` is exactly `cli_auth_credentials_store = "file"\n` and the dir mode is 0700.
- "login/completed with success moves to storing and settles via the store". The fake emits `account/login/completed {success:true}`; expect `readAuthFile` called with `<home>/auth.json`, then `settled` with `outcome: "added"`.
- "login/completed with success:false fails with the fixed message" (`codex-login-fail`).
- "five minutes without completion expires the attempt, cancels the login and deletes the home" (`codex-login-silent`, advance 5 min). Expect `account/login/cancel {loginId}` was sent and the dir is gone.
- "cancel kills app-server and deletes the home" (Review Focus 4); also "close() ends every live attempt".
- "an unexpected verification URL fails the attempt".
- "a fourth live attempt is refused", with today's cap error constant.

- [ ] **Step 2: Run, expect FAIL**

Run: `pnpm test:related apps/server/src/harnesses/codex/sign-in/device-login.ts`

- [ ] **Step 3: Implement.** Model the attempt lifecycle on `credentials/sign-in/attempts.ts` (replace-per-user, cap, tombstones, long-poll), not its PTY parts. Spawn `config.codexBin app-server --disable plugins --disable remote_plugin --disable apps` with env `{PATH, HOME: <home>, CODEX_HOME: <home>}` only (no factory env).

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit** `feat(server): Codex device sign-in attempts over app-server`

### Task 2: The hardened `auth.json` read-back

**Files:**
- Create: `apps/server/src/harnesses/codex/sign-in/read-auth.ts`
- Test: `apps/server/src/harnesses/codex/sign-in/read-auth.test.ts`

**Interfaces:**
- Produces:
  - `readAuthFile(path: string, owner: { uid: number }): Promise<{ ok: true; accountId: string; bytes: Buffer } | { ok: false }>`;
  - `UNUSABLE_LOGIN = "The sign-in didn't produce a usable login. Try again."`

- [ ] **Step 1: Write failing tests.** `test.each` over a temp dir, each case expecting `{ ok: false }`:
  - the final file is a symlink;
  - a directory component is a symlink;
  - mode 0640;
  - owned by another uid (simulated through the `owner` parameter);
  - 64 KiB + 1 byte;
  - not JSON;
  - no `tokens.account_id`;
  - no token among `id_token`/`access_token`/`refresh_token`;
  - `OPENAI_API_KEY` set to a non-null value;
  - `account_id` of `../x`, `a/b` or `..` (Review Focus 2).

  One valid file → `{ ok: true, accountId }` with the bytes unchanged. A test also asserts that no thrown error's message contains the file's content.

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**
- Walk each path component with `lstat`, refusing any symlink.
- Open the final file with `O_RDONLY | O_NOFOLLOW` and `fstat` the descriptor: regular file, `uid` match, `(mode & 0o777) === 0o600`, `size ≤ 65536`.
- Read through the same descriptor, parse and validate with a zod schema.
- Every catch maps to `{ ok: false }`.
- `auth_mode` isn't asserted to a literal, since the ChatGPT value is unverified (spec §14 lists it as untested). Record that in a comment and in the PR body.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit** `feat(server): read a Codex auth.json back without following links`

### Task 3: One file per account, and the credential row

**Files:**
- Create: `apps/server/src/harnesses/codex/sign-in/accounts.ts`
- Modify: `packages/db/src/schema/factory.ts` (`credentials.account_key text`, unique on `(harness, account_key)`, and `kind` `chatgpt` allowed for `codex` in the CHECK), plus the generated migration
- Modify: `apps/server/src/credentials/credential-service.ts` (create/update from a sign-in; delete removes the account folder)
- Test: `apps/server/src/harnesses/codex/sign-in/accounts.test.ts`, `apps/server/src/credentials/credential-service.test.ts`

**Interfaces:**
- Produces:
  - `ChatgptAccounts.pathOf(accountId): string`;
  - `ChatgptAccounts.save(accountId, bytes): Promise<void>`: atomic on first write, in place after;
  - `ChatgptAccounts.remove(accountId)`;
  - `CredentialService.fromChatgptSignIn({ userId, name?, replace?, accountId, bytes }): Promise<{ outcome: "added" | "updated"; credential: CredentialSummary }>`.

- [ ] **Step 1: Write failing tests**
- "a first sign-in creates the account file 0600 in a 0700 dir and a codex/chatgpt credential row with the account key".
- "signing in again with the same account rewrites the file in place and updates the same row" (Review Focus 3). Record the inode before and after, expect equal. Expect one row, `outcome: "updated"`, `rejected_at` cleared, and an idle restart requested for the credential's users (today's replace behaviour).
- "a new name colliding with an existing credential is refused" (today's name-taken error).
- "deleting an unused chatgpt credential removes its account folder"; "deleting one in use is refused" (PR 5's in-use rule).

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement.** No `value_enc` for `chatgpt` (null). The CHECK becomes: `value_enc` is not null unless `kind = 'chatgpt'`. Generate the migration with the repo's drizzle command. Plug `save` + `fromChatgptSignIn` into Task 1's `storing` step.

- [ ] **Step 4: Run, expect PASS** → **Step 5: Commit** `feat(server): one host-owned auth.json per ChatGPT account`

### Task 4: Mount the account file into Codex agents

**Files:**
- Modify: `apps/server/src/harnesses/codex/credentials.ts` (`deliverCredential` for `chatgpt`)
- Modify: `apps/server/src/runtime/docker/mounts.ts` (`checkMounts`: allow exactly a credential account file under `state/credentials/codex/`)
- Test: `apps/server/src/harnesses/codex/credentials.test.ts`, `apps/server/src/runtime/docker/mounts.test.ts`

**Interfaces:**
- Produces: for `chatgpt`, `CredentialDelivery = { env: {}, files: [], mounts: [{ source: pathOf(accountKey), target: "<workspace>/.codex-home/auth.json", readOnly: false }] }`.

- [ ] **Step 1: Write failing tests**
- "a chatgpt credential mounts its one account file read-write onto the agent's auth.json", with no key file written under `state/agents/<ref>/`.
- "checkMounts accepts the account file and refuses any other path under state/" (e.g. the account *directory*, or another agent's key file).

- [ ] **Step 2: FAIL** → **Step 3: Implement** → **Step 4: PASS**

- [ ] **Step 5: Commit** `feat(server): Codex agents on a ChatGPT credential share its one auth.json`

### Task 5: Restart once on an auth failure, then "Sign in again"

**Files:**
- Modify: `apps/server/src/agents/agent-runtime.ts` (the `error` branch of `onEvent`)
- Modify: `apps/server/src/credentials/credential-service.ts` (`markRejected` reuse)
- Test: `apps/server/src/agents/agent-runtime.codex-auth.test.ts`

**Interfaces:**
- Consumes: PR 4's `error { code: "auth" }` from the Codex driver; the started credential's kind.
- Produces: runtime state `authRestarted: boolean`, reset on any `turn_end` with `isError: false`.

- [ ] **Step 1: Write failing tests** (fake Codex emitting an auth failure)
- "a chatgpt agent's first auth failure restarts it once with no Errored status and no Inbox item". Assert:
  - the status stream never contains `errored`;
  - one restart (`process_started{reason:"auth_retry"}`);
  - no inbox row.
- "a second auth failure before any successful turn errors the agent with Sign in again". Expect `setErrored` with `fix: "credentials"`, the credential's `rejected_at` set, and the Inbox notice `Codex credential team-chatgpt needs you to sign in again.`
- "a successful turn resets the one-restart allowance" (Review Focus 5).
- "an API-key agent's auth failure errors at once" (no restart; message `OpenAI rejected this key.`).

- [ ] **Step 2: FAIL** → **Step 3: Implement** in the runtime's existing restart path (a cut restart that resumes the same thread). → **Step 4: PASS**

- [ ] **Step 5: Commit** `feat(server): a ChatGPT credential's auth failure restarts the agent once`

### Task 6: Routes

**Files:**
- Create: `apps/server/src/routes/codex-sign-in.ts` (registered in `app.ts` next to `claude-sign-in`)
- Test: `apps/server/src/routes/codex-sign-in.test.ts`

**Interfaces:**
- Produces:
  - `GET /api/codex-sign-in` → `{ available, attempt }`; `available` is false when the codex binary isn't installed (§6.2);
  - `POST /api/codex-sign-in` `{ name?, replace? }`;
  - `POST /api/codex-sign-in/wait` `{ attemptId }`;
  - `DELETE /api/codex-sign-in/:attemptId`.
  
  Humans only: an agent principal gets 403, as today's sign-in routes do.

- [ ] **Step 1: Write failing tests**
- "an agent can't start a ChatGPT sign-in (403)".
- "another human can't see or cancel my attempt" (404).
- "the attempt view never includes the account id or file content": walk the JSON, with no `account` key and no token-like strings.
- "replace on a non-chatgpt credential is refused (409, today's sign_in_state constant)".

- [ ] **Step 2: FAIL** → **Step 3: Implement** mirroring `routes/claude-sign-in.ts` → **Step 4: PASS**

- [ ] **Step 5: Commit** `feat(server): ChatGPT sign-in routes`

### Task 7: Web: the device sign-in panel and Sign in again

**Files:**
- Create: `apps/web/src/features/settings/codex-sign-in/{api.ts,use-codex-sign-in.ts,chatgpt-sign-in.tsx}`
- Modify: `apps/web/src/features/settings/forms/add-credential-form.tsx` (Codex kind "Sign in with ChatGPT")
- Modify: `apps/web/src/features/sheets/sign-in-again-sheet.tsx` (by kind: `chatgpt` → this panel with `replace`; `api_key` → a single key field, "Replace key")
- Test: `apps/web/src/features/settings/codex-sign-in/chatgpt-sign-in.test.tsx`, `apps/web/src/features/sheets/sign-in-again-sheet.test.tsx`

**Interfaces:**
- Consumes: Task 6 routes; `codexAttemptViewSchema`.
- Produces: `<ChatgptSignIn purpose="create" | "replace" name?>` with the compound parts `.Before`, `.Waiting` and `.Done`.

- [ ] **Step 1: Write failing tests** (MSW for the routes, fake timers)
- "before starting, the beta notes and the Untested · beta badge are shown and the button reads Start sign-in". The badge is text plus an icon with an accessible name, never colour alone.
- "waiting shows the link, the code with a spaced accessible name, Copy code, a polite pending line and a static expiry note":
  - the link `href` is the URL and has `target="_blank"`;
  - the code's accessible name is `A B C D - E F G H 5`;
  - Copy writes the raw code to the clipboard;
  - the pending line has `role="status"`;
  - no text changes over 60 s of fake time (no countdown).
- "Cancel sends DELETE and returns to Before".
- "expired shows The code expired. Start sign-in again. and keeps the last code visible until a new start".
- "success closes the sheet and toasts Added team-chatgpt", plus a variant for `Updated`.
- "failure shows the fixed message inline with Retry".
- "Sign in again on a chatgpt credential opens this panel in replace mode; on an api_key credential it opens a key field labelled Replace key".

- [ ] **Step 2: FAIL**

Run: `pnpm test:related apps/web/src/features/settings/codex-sign-in/chatgpt-sign-in.tsx`

- [ ] **Step 3: Implement**
- Follow `features/settings/sign-in/sign-in-panel.tsx`'s long-poll hook pattern (TanStack Query mutation + wait loop).
- The code is mono, at least `1.25rem`, and breaks at the dash at 375px (`overflow-wrap:anywhere` on the dash span).
- The pending spinner sits beside its label.
- No new colours: `warning` for the badge icon, `crimson` + icon for the failure.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit** `feat(web): Sign in with ChatGPT for Codex (untested)`

### Task 8: Docs and the untested flags

**Files:**
- Modify: `README.md` (Codex credentials: an API key is recommended; ChatGPT device sign-in is untested and beta, and needs device auth turned on in ChatGPT's security settings)
- PR body: the CPO note for ADR 0027 (sign-in per harness; ChatGPT device login untested), the run/not-run list, and the unverified items (§4: the refresh write path; `auth_mode` value)

- [ ] **Step 1: Update the README.** Verify by reading it; no test.

- [ ] **Step 2: Manual smoke without an account** (free, no paid call): with a throwaway `FACTORY_HOME`, start a sign-in from the UI and check that a real URL and code appear (as in F4), then Cancel and confirm the throwaway home is gone. Do **not** complete the login.

- [ ] **Step 3: Commit** `docs: ChatGPT sign-in for Codex (untested)`
