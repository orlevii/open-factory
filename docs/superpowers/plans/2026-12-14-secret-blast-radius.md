# Reduce secret blast radius: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No secret value is in an agent's environment. `bwn run <command>` fetches the agent's granted secrets from the agent listener, gives them to that one command, and scrubs them from its output. MCP servers that need secrets are wrapped automatically.

**Architecture:**
- **Server:** a new agent-listener route, `POST /api/secrets`, authenticated by the per-process agent token and grant-checked against the agent's current effective config. It logs every fetch.
- **CLI:** `bwn run` fetches the secrets, spawns the child over plain pipes, and pushes stdout and stderr through a byte-level scrubber with an overlap buffer.
- **Cutover:** removes secrets from `buildAgentEnv`, wraps stdio MCP servers in `bwn run`, refuses secrets in places that can't be wrapped, and mirrors permission rules for `bwn run`.

**Tech Stack:** TypeScript (Node 24), Fastify, Drizzle/Postgres, vitest, esbuild (single-file `bwn.js`), React (web), Astro Starlight (docs).

**Spec:** `docs/superpowers/specs/2026-12-14-secret-blast-radius-design.md`. Decision record: GitHub issue #414. Draft PR: #413.

## Hard rules

1. **Commits** are authored and committed by Or Levi, with no `Co-Authored-By` trailer: `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`. After any rebase, re-check author and committer on every commit, because a rebase rewrites the committer (`GIT_COMMITTER_NAME="Or Levi" GIT_COMMITTER_EMAIL=orlevi128@gmail.com git rebase …`). Check with `git log --format='%an|%cn %b' <base>..`.
2. **Never merge, never force-push, never use `git stash`.** The stash is shared across every worktree.
3. **Never run the full test suite locally** (the host has 2 vCPUs, and CI is the gate). Run the changed files' tests, scoped typecheck and lint. Don't use `vitest related` on shared modules, because its import graph is nearly the whole suite.
4. **Test databases and servers** use your own Postgres port (5433+) and your own `PORT`/`FACTORY_HOME`. Never use :5432, :3000 or :3001, which are live. Pin `DATABASE_URL` on every test command, because the main checkout's `.env` points at the live database.
5. **The machine is shared with the live factory.** Stop processes only by your own pid file or port, never `pkill`/`killall` by pattern. Put scratch files only in your own `/tmp/<name>` directory, never in the worktree. Delete only there, with absolute paths, and never after a `cd` in the same command.
6. **If a command is denied,** stop and report the command and the reason to whoever briefed you. Don't make the same change by another route until they reply. Exception: "Classifier unavailable" means the check was down, so retry after a short wait.
7. **Never print secrets or environment values.** Never run `env`, `printenv`, `set` or anything that dumps the environment. Pipe raw Docker exec streams through `tr -d '\000'`, because a NUL byte in tool output breaks the session recorder.
8. **On GitHub use plain names only:** no factory mentions, and every `@handle` in backticks.
9. **Keep the repo binary-clean:** no images or other binaries committed. Screenshots go to `/tmp`.
10. **Product questions go to the CPO,** and design questions to the designer. The tech-lead rules on technical questions.

Note: on this branch the home variable in rule 4 is `BROWNIE_HOME` (the product was renamed from Open Factory).

**Task-specific rules:**
- **Root commands:** root commands in agent containers use absolute paths and the fixed system PATH, never the agent's PATH (hardening #362, keep it). This applies to every task that touches containers, the Dockerfile, the entrypoint, or how `bwn` reaches the host PATH.
- **Synthetic values only:** tests use values like `synthetic-gh-0123456789`, never real ones. A test that spawns a child passes an explicit, minimal synthetic env, never `process.env`, so the developer's real env can't reach the output.
- **Test Postgres for this task:**
  - Start it once: `docker run -d --name tl-secrets-pg -p 5508:5432 -e POSTGRES_PASSWORD=postgres postgres:18`. The spare is 5509, and the app PORT is 3208 (spare 3209).
  - Stop it by name: `docker rm -f tl-secrets-pg`.
  - Every server test command is prefixed `DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5508/postgres`, written `$DB` below.
- **Scoped checks per task:** `pnpm vitest run <files>`, then `pnpm --filter <pkg> exec tsc --noEmit`, then `pnpm biome check <files>`.

## Rollout (spec §6a)

The stack merges together and deploys as one normal server deploy; no image rebuild (Docker agents get `bwn` from the host bundle mount). The deploy's server restart stops every agent process, so no agent keeps secrets in its env afterwards; before that restart, already-running agents still have them. Rollback is a plain revert (no data changes unless B1 is taken). Task 14b is the acceptance gate.

When Or rules on D1 and D3, delete the appendix he didn't pick (A1, B1) so the plan holds no dead branches.

## Spec deltas (found while reading the code; applied to the spec in the same commit)

1. **The autoMode deny lists are prose.** `autoMode.soft_deny` and `autoMode.hard_deny` are prose rules for the classifier, not `Bash(…)` patterns, so §5.5a mirroring applies only to `permissions.deny` and `permissions.ask`. The new `autoMode.environment` line covers the classifier.
2. **`agent-policy.ts` needs no change.** Agent-actor writes already refuse any `${…}` reference in an MCP server ("MCP server X can't reference Y"). The new warnings go in `profiles/validate.ts` (`validateEffective`), `kits/validate.ts` and `agents/config-validate.ts`.
3. **Codex start failures split in two.** Today `toCodexMcp` fails the whole start for any inexpressible server. After this change, servers refused **because of a secret** are left out with a notice (§5.5); the existing non-secret Codex refusals (an unsupported type, a renamed non-secret var) stay start failures.
4. **Notice plumbing:** `PreparedSpec` gains `mcpNotice`, posted by `agent-runtime.ts` exactly like `browserNotice`, with the new notice type `mcp_left_out`.
5. **Signals:** when bwn's stdin is a TTY, a terminal's Ctrl-C or Ctrl-\ already reaches the child, which is in the same process group, so bwn forwards SIGINT and SIGQUIT only when stdin is not a TTY. It always forwards SIGTERM and SIGHUP.
6. **The host listener URL** is `http://127.0.0.1:${config.agentPort}`, the same base `start.ts` already uses for a local agent's `mcpUrl`.
7. **The Codex MCP env claim is verified.** The installed Codex 0.172.0 binary contains rmcp's default MCP env list (`LOGNAME`, `SHELL`, `__CF_USER_TEXT_ENCODING`, `LC_ALL`, `TMPDIR`, `TZ`, with `HOME`/`PATH`/`USER`/`LANG`/`TERM` elsewhere in rodata). So a stdio MCP server gets only those plus its table's `env`/`env_vars`, as §5.5 says. Task 12's smoke step re-checks this end to end.

## Global Constraints

- **Values:** no secret value in `AgentRuntimeSpec.env`, in any file Brownie writes, in any log line or in any error message. Messages may name an env var only when it passes `isStrictEnvDisplayName`.
- **Placeholder:** `••••NAME`, built from four U+2022 BULLET characters followed by the env name.
- **Scrub threshold:** 6 bytes (UTF-8). Shorter values are injected but not scrubbed, and bwn prints one note.
- **Idle flush:** 100 ms.
- **Fetch timeout:** 10 s.
- **Exit codes:**
  - the child's own code, or `128 + signal number` if it died of a signal;
  - bwn's own failures: 125;
  - not executable: 126;
  - not found: 127.
- **Env names:**
  - `BROWNIE_URL` (reused, now set on both runtimes; not `BROWNIE_AGENT_URL`, which is server config);
  - `BROWNIE_AGENT_TOKEN`;
  - the child never gets `BROWNIE_AGENT_TOKEN` or `AGENT_BROWSER_CDP_HEADERS`.
- **bwn paths:** Docker `/opt/brownie/bin/bwn` (`CLI_BUNDLE_TARGET`); host `<brownieHome>/bin/bwn`.
- **Copy (verbatim from spec §5.5, §5.7, §5.8):**
  - Instructions: "Secrets granted to you: {names}. They aren't in your environment, so `env` won't show them. To run a command that needs them, use `bwn run <command>` (for example `bwn run gh pr create …`). It gives that one command every granted secret under these names, and its output shows them as ••••NAME. Never write a secret's value to a file, message or commit."
  - Remote-header issue: "Secrets can't go in a remote server's headers: the agent would be able to read them. Run the server locally (stdio) instead."
  - Placement issue: "Secrets can only be a whole env value of a local server: set `NAME: \"${SECRET}\"` in its env."
  - Settings: "Secrets agents can use with `bwn run` when their configuration grants them. Values can't be viewed after saving."
- **Compatibility:** none, and no migrations. Every agent, kit and profile moves at once in PR 3.
- **Stack:** each PR is CI-green alone. PRs 1 and 2 are additive; PR 3 is the cutover.

## Review Focus

1. **bwn killed with SIGKILL** (a harness cancels a tool by killing it): the child is orphaned and keeps running. Expected: no secret is ever printed unscrubbed, because the child's pipes break and it gets EPIPE/SIGPIPE. Test in Task 7: kill bwn with SIGKILL, and assert nothing from the child reaches bwn's stdout after that point.
2. **Large and fast output** (an `npm install` log, `cat` of a big file): the scrubber must not be quadratic, and back-pressure must hold. Test in Task 5: 5 MB of output with a value every 4 KB, written in 64 KB chunks, scrubbed in under 1 s, all values replaced.
3. **A value in its own output, split at every byte offset across two writes.** Test in Task 5 (property-style loop over the offsets).
4. **Two grants sharing one value, and a value that is a substring of another.** Expected: the longest match wins and the name is the first in grant order. Test in Task 4.
5. **A stdio MCP server's JSON-RPC traffic through `bwn run`**: byte-identical, no CRLF and no buffering stall on a newline-terminated message. Test in Task 7: echo round-trip with a 100 ms idle hold. A complete line that is not a prefix of any pattern must not be held.

---

# PR 1: spec, plan and the server endpoint (additive)

### Task 1: Extract the grant opener

**Files:**
- Create: `apps/server/src/secrets/granted.ts`
- Modify: `apps/server/src/agents/start.ts` (the secret loop, ~L333-349)
- Test: `apps/server/src/secrets/granted.db.test.ts`

**Interfaces:**
- Produces: `openGrantedSecrets(d: { db: Db; vault: Vault }, env: Effective["capabilities"]["env"]): Promise<GrantedSecret[]>`, where `type GrantedSecret = { env: string; value: string }`, in the effective config's order. It throws `secretStartError("missing" | "undecryptable", env)` exactly as start does today. Literal entries are skipped.

- [ ] **Step 1: Write the failing tests** in `granted.db.test.ts` (use `createTestDb`; vault from the test helpers):
  - `opens every secret entry in order and skips literals`: given env entries `[GH_TOKEN→secret gh, LOG→literal "x", NPM_TOKEN→secret npm]` with stored values `synthetic-gh-0123456789` and `synthetic-npm-0123456789`, expect `[{env:"GH_TOKEN",…},{env:"NPM_TOKEN",…}]`.
  - `two names may share a key`: both entries are returned with the same value.
  - `a missing key throws the start error naming the env var`: the error message equals `secretStartError("missing","GH_TOKEN").message`.
  - `an undecryptable row throws the undecryptable start error`: corrupt `valueEnc`.
- [ ] **Step 2: Run and verify they fail.** `$DB pnpm vitest run apps/server/src/secrets/granted.db.test.ts`. Expected: FAIL, with the module not found.
- [ ] **Step 3: Implement `openGrantedSecrets`,** moving the loop out of `start.ts`. In `start.ts`, replace the loop with a call; it keeps `literals` as today and builds `secrets` from the result. Start behaviour is unchanged.
- [ ] **Step 4: Run the new test and `apps/server/src/agents/start.test.ts`.** Both pass.
- [ ] **Step 5: Commit** `refactor(secrets): one grant opener for start and fetch`.

### Task 2: `POST /api/secrets` on the agent listener

**Files:**
- Create: `apps/server/src/secrets/agent-fetch.ts`
- Modify: `apps/server/src/mcp/listener.ts` (`AgentListenerInput`, the token hook, the routes, `LISTENER_ROUTES`), `apps/server/src/app.ts` (`listenForAgents` wiring; pass `vault`)
- Test: `apps/server/src/mcp/listener.test.ts`, `apps/server/src/secrets/agent-fetch.db.test.ts`

**Interfaces:**
- Consumes: `openGrantedSecrets` (Task 1).
- Produces:
  - `type SecretsFetch = { ok: true; secrets: GrantedSecret[] } | { ok: false; message: string }`
  - `createSecretsFetch(d: { db: Db; vault: Vault; resolver: ConfigResolver; log: FastifyBaseLogger }): (agentId: string) => Promise<SecretsFetch>`
  - `AgentListenerInput.secrets: (agentId: string) => Promise<SecretsFetch>`
  - The HTTP contract: `POST /api/secrets` → `200 {"secrets":[{"env","value"}]}` with `Cache-Control: no-store`; `401 {error:{code:"unauthorized"}}`; `409 {error:{code:"secret_unavailable", message}}`.

- [ ] **Step 1: Write the failing listener tests** in `listener.test.ts`. Extend `start()` with a default `secrets: async () => ({ ok: true, secrets: [] })`.
  - `POST /api/secrets without or with a bad token is 401, and the provider is never called`.
  - `an ended agent's token gets 401 on /api/secrets`.
  - `a valid token returns the provider's secrets with Cache-Control no-store`: assert the provider received the token's agentId, and the body is `{secrets:[{env:"GH_TOKEN",value:"synthetic-gh-0123456789"}]}`.
  - `a refused fetch is 409 secret_unavailable with the provider's message`.
  - Update the C2 classification test: `LISTENER_ROUTES` gains `{ method: "POST", url: "/api/secrets", auth: "agent token" }`, and the token-route list becomes `["/mcp", "/api/secrets"]`.
- [ ] **Step 2: Write the failing provider tests** in `agent-fetch.db.test.ts`. Use the `makeTestApp` patterns from `start.test.ts` to create agents, kits and profiles, and inject a capturing logger.
  - `returns the agent's own and its kits' granted secrets`.
  - `a spawned agent gets its own kits' and copied profile's secrets, never its spawner's`.
  - `a grant removed from agent.yaml after start is not returned`: edit agent.yaml through the config service, then fetch.
  - `an archived or missing agent is refused`: `{ok:false}`.
  - `a missing secret is refused with the start sentence`.
  - `logs one "secrets fetched" line with agent ref and env names, never a value`: assert the captured log object has `{ agent: <ref>, names: ["GH_TOKEN"], outcome: "ok" }` and that `JSON.stringify(captured)` doesn't contain `synthetic-`.
- [ ] **Step 3: Run and verify they fail.** `$DB pnpm vitest run apps/server/src/mcp/listener.test.ts apps/server/src/secrets/agent-fetch.db.test.ts`.
- [ ] **Step 4: Implement.**
  - **Listener:** the token hook covers `POST /mcp` and `POST /api/secrets`.
  - **The route** calls `i.secrets(req.agentId)`. It never logs the body; the listener already redacts `authorization`.
  - **The provider** loads the agent with `agentRecords(db, SYSTEM, eq(id))`. An archived or missing agent → `{ok:false, message:"Unauthorized"}`, which the route maps to 401.
  - **Spawned agents:** for `kind === "ephemeral"`, use `activeSpawnerOf`.
  - **Grant resolution:** `resolver.effective(agent, spawnerRow)`, then `openGrantedSecrets`. Catch `AgentStartError` into `{ok:false, message: err.message}`.
  - **Log line:** `log.info({ agent: ref, names, outcome }, "secrets fetched")`, with `outcome` `"ok"` or `"refused"`.
- [ ] **Step 5: Run the tests;** they pass. Scoped typecheck: `pnpm --filter @brownie/server exec tsc --noEmit`.
- [ ] **Step 6: Commit** `feat(secrets): agent-listener secrets endpoint`.

### Task 3: `BROWNIE_URL` on both runtimes and `bwn` on a host agent's PATH

Root commands in agent containers use absolute paths and the fixed system PATH, never the agent's PATH (hardening #362, keep it). This task adds no root exec. Docker is unchanged: `/opt/brownie/bin/bwn` is already first on the image's PATH.

**Files:**
- Create: `apps/server/src/workspace/host-bin.ts`
- Modify: `apps/server/src/agents/runtime-spec.ts` (`buildAgentEnv` extra: `listenerUrl: string`, `hostBinDir?: string`), `apps/server/src/agents/start.ts` (pass both), `apps/server/src/app.ts` (call `ensureHostBin` at boot when `config.allowLocalRuntime`), `apps/server/src/workspace/paths.ts` (`hostBinDir(brownieHome)`)
- Test: `apps/server/src/agents/runtime-spec.test.ts`, `apps/server/src/workspace/host-bin.test.ts`

**Interfaces:**
- Produces:
  - `hostBinDir(brownieHome: string): string` → `<brownieHome>/bin`
  - `ensureHostBin(brownieHome: string, cliBundle: string): Promise<string>`, which returns the bwn path and, at boot, creates `<brownieHome>/bin/bwn` as a symlink to `cliBundle` or atomically re-points it (link to a temp name, then rename). No refuse cases: a host agent runs as the server's OS user and could rewrite the directory anyway (proxy review).
  - `buildAgentEnv(…, { …, listenerUrl, hostBinDir? }, runtime)` sets `BROWNIE_URL` on both runtimes (today Docker only; the Docker-only `delete env.BROWNIE_URL` / set block becomes unconditional). On `local` with `hostBinDir`, it sets `PATH = hostBinDir + ":" + serverPATH`.

- [ ] **Step 1: Write the failing tests.**
  - `runtime-spec.test.ts`:
    - `sets BROWNIE_URL to the listener on docker and local`;
    - `prepends the host bin dir to a local agent's PATH and leaves docker's PATH unset`;
    - `a yaml env named BROWNIE_URL never reaches the env`, since the reserved-name filter holds.
  - `host-bin.test.ts` (in `/tmp`-style temp dirs from `mkdtemp`):
    - `creates bin/bwn as a link to the bundle`;
    - `re-points a stale link`.
- [ ] **Step 2: Run and verify they fail.** `$DB pnpm vitest run apps/server/src/agents/runtime-spec.test.ts apps/server/src/workspace/host-bin.test.ts`.
- [ ] **Step 3: Implement.** In `start.ts`, `listenerUrl = docker ? d.config.agentUrl : \`http://127.0.0.1:${d.config.agentPort}\``. `hostBinDir` is passed for local starts only.
- [ ] **Step 4: Run the tests;** they pass. Also run `apps/server/src/agents/start.test.ts`.
- [ ] **Step 5: Commit** `feat(secrets): listener URL and host bwn for agents`.

**Deferred from PR 1 review (nit):** `secrets/agent-fetch.ts` imports `activeSpawnerOf` from `agents/start.ts`; move it into a small shared module to decouple the two (no cycle today).

**PR 1 done when:** the draft PR #413 body's "Changes" lists Tasks 1-3, and CI is green.

---

# PR 2: `bwn run` (additive)

All files are under `apps/cli/src/run/` unless named otherwise. Tests run with `pnpm vitest run apps/cli/src/run/<file>.test.ts`; no DB is needed.

### Task 4: Scrub patterns

**Files:**
- Create: `apps/cli/src/run/patterns.ts`
- Test: `apps/cli/src/run/patterns.test.ts`

**Interfaces:**
- Produces:
  - `type Secret = { name: string; value: string }`
  - `type Pattern = { bytes: Buffer; label: Buffer }`, where `label` is `Buffer.from("••••" + name)`
  - `buildPatterns(secrets: Secret[]): { patterns: Pattern[]; unmasked: string[] }`, where `unmasked` holds the names of values under 6 bytes, and `patterns` is deduplicated by bytes (the first name in input order wins) and sorted longest first.

- [ ] **Step 1: Write the failing tests:**
  - `raw value`;
  - `base64 standard and url-safe, unpadded`: for `synthetic-gh-0123456789`, both `Buffer.from(v).toString("base64").replace(/=+$/,"")` and its `base64url` are present;
  - `the embedded base64 cores at offsets 1 and 2`: `base64("user:" + v)` contains one of the cores (Basic auth), for prefixes of lengths 0-5;
  - `URL encoded, lower-case hex and form variants only when they differ`: a value with `/`, `+` and a space;
  - `values under 6 bytes are unmasked and produce no pattern`;
  - `two names with the same value keep the first name`;
  - `a core shorter than 6 characters is dropped`.
- [ ] **Step 2: Run and verify they fail.**
- [ ] **Step 3: Implement `buildPatterns`.** The base64 alignment core (the algorithm the tests don't fully pin):
  ```ts
  // For k in 0..2: encode k zero bytes + value; keep only characters whose 6 bits all come from the value.
  const enc = Buffer.concat([Buffer.alloc(k), v]).toString("base64").replace(/=+$/, "");
  const core = enc.slice(Math.ceil((8 * k) / 6), Math.floor((8 * (k + v.length)) / 6));
  ```
  Each core also gets a url-safe twin (`+`→`-`, `/`→`_`).
- [ ] **Step 4: Run the tests;** they pass.
- [ ] **Step 5: Commit** `feat(cli): scrub patterns for bwn run`.

### Task 5: Stream scrubber with overlap buffer

**Files:**
- Create: `apps/cli/src/run/scrubber.ts`
- Test: `apps/cli/src/run/scrubber.test.ts`

**Interfaces:**
- Consumes: `Pattern` (Task 4).
- Produces: `class Scrubber { constructor(patterns: Pattern[], out: (b: Buffer) => void, opts?: { idleMs?: number }); push(chunk: Buffer): void; end(): void }`. `idleMs` defaults to 100.
  - Output is emitted in order. After each `push`, everything is emitted except the held tail: the longest suffix of the not-yet-matched input that is a proper prefix of some pattern.
  - The held tail is flushed (scrubbed) on `end()` or after `idleMs` with no push.
  - With no patterns, it is a pass-through.

- [ ] **Step 1: Write the failing tests** (vitest fake timers for the idle tests):
  - `replaces a raw value in one chunk`: the output is `token=••••GH_TOKEN\n`.
  - `catches a value split at every byte offset across two pushes`: loop the offset from 1 to `len-1`.
  - `catches a value split across three pushes`.
  - `flushes a held prefix after 100 ms idle`: push `"abc synth"` (a prefix of the value), advance 99 ms, then nothing more; advance 1 ms, and `"abc synth"` is out.
  - `a newline-terminated line that is not a pattern prefix is emitted immediately` (Review Focus 5).
  - `longest pattern wins at a position` and `the substring case` (Review Focus 4).
  - `binary passthrough: random bytes without patterns come out byte-identical`.
  - `5 MB with a value every 4 KB in 64 KB chunks is scrubbed in under 1 s` (Review Focus 2).
  - `end() flushes and stops the timer`.
- [ ] **Step 2: Run and verify they fail.**
- [ ] **Step 3: Implement.** Use a first-byte index (`Map<number, Pattern[]>`) and check candidates at each position, longest first. A handful of patterns makes Aho-Corasick unnecessary. The scan is linear in input times the candidates per byte.
- [ ] **Step 4: Run the tests;** they pass.
- [ ] **Step 5: Commit** `feat(cli): streaming scrubber with overlap buffer`.

### Task 6: Fetch the granted secrets

**Files:**
- Create: `apps/cli/src/run/fetch-secrets.ts`
- Test: `apps/cli/src/run/fetch-secrets.test.ts`

**Interfaces:**
- Produces:
  - `class RunError extends Error { constructor(message: string, readonly code: 125 | 126 | 127) }`
  - `fetchSecrets(env: Record<string, string | undefined>, fetchFn: typeof fetch): Promise<Secret[]>`. It reads only `BROWNIE_URL` and `BROWNIE_AGENT_TOKEN`, POSTs to `${url}/api/secrets` with `Authorization: Bearer <token>` and a 10 s `AbortSignal.timeout`, and maps `{env,value}` to `{name,value}`.

- [ ] **Step 1: Write the failing tests** against a local `node:http` server on port 0:
  - `outside an agent`: either variable missing → `RunError("bwn run works only inside a Brownie agent.", 125)`.
  - `401 → "bwn run: this agent's token was refused."` (125).
  - `409 → "bwn run: " + the server's message` (125).
  - `unreachable → "bwn run: can't reach Brownie at <url>."` (125).
  - `200 maps the secrets`.
  - `no error message ever contains the token`: assert on every error path.
- [ ] **Step 2: Run and verify they fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests;** they pass.
- [ ] **Step 5: Commit** `feat(cli): bwn run fetches granted secrets`.

### Task 7: `bwn run`: launch seam, child env, signals and exit codes

**Files:**
- Create: `apps/cli/src/run/launch.ts`, `apps/cli/src/commands/run.ts`
- Modify: `apps/cli/src/commands.ts` (register `run`; extend `Io`), `apps/cli/src/index.ts` (supply the process-level IO), `apps/cli/src/commands/help.ts` (summary line)
- Test: `apps/cli/src/commands/run.test.ts`

**Interfaces:**
- Consumes: Tasks 4-6.
- Produces:
  - `type Launched = { stdout: Readable; stderr: Readable; kill(sig: NodeJS.Signals): void; exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }> }`
  - `launchPipes(command: string, args: string[], env: Record<string, string>): Launched`. This is **the pty seam** (spec §5.6): `spawn` with `stdio: ["inherit", "pipe", "pipe"]` and `shell: false`. ENOENT → `RunError(…, 127)`; EACCES → 126.
  - `Io.proc?: { stdout: Writable; stderr: Writable; stdinIsTTY: boolean; onSignal(sig: NodeJS.Signals, fn: () => void): () => void }`. `index.ts` supplies it from `process`.
  - `runCommand(args: string[], io: Io): Promise<number>`, registered as `{ name: "run", summary: "Run a command with this agent's secrets: bwn run [--env NAME=SECRET]... [--] <command> [args...]" }`.
  - **Argument parsing:** leading `--env TARGET=NAME` pairs, an optional `--`, then the command. `TARGET` must match `ENV_NAME` and not start with `BROWNIE_`. `NAME` must be a fetched secret name, else `RunError("bwn run: no granted secret named NAME.", 125)`. No command → a usage error (125).
  - **Child env:** `io.env` minus `BROWNIE_AGENT_TOKEN` and `AGENT_BROWSER_CDP_HEADERS`, plus every secret, plus the aliases.
  - **Scrubbing:** patterns come from the secrets plus `{ name: "BROWNIE_AGENT_TOKEN", value: token }`. stdout and stderr each go through their own `Scrubber` into `io.proc.stdout`/`stderr`.
  - **The short-value note:** "bwn run: NAME is shorter than 6 characters, so it isn't masked in output." once per name, on stderr, before launch.
  - **Signals:** SIGTERM and SIGHUP are always forwarded; SIGINT and SIGQUIT only when `!stdinIsTTY` (spec delta 5).
  - **Return value:** the child's code, `128 + os.constants.signals[signal]`, or `RunError.code`. The result is returned only after both scrubbers have ended.
  - **Errors:** printed to stderr with the `bwn run:` prefix. The `run` function in `commands.ts` returns `RunError.code` for a `RunError` instead of 1.

- [ ] **Step 1: Write the failing tests.**
  - **Setup:** a stub listener on port 0 returns `[{env:"GH_TOKEN",value:"synthetic-gh-0123456789"}]`. `io.env` is exactly `{ PATH: process.env.PATH, BROWNIE_URL, BROWNIE_AGENT_TOKEN: "synthetic-token-abcdefgh" }`, plus `AGENT_BROWSER_CDP_HEADERS` where noted. `io.proc` captures Buffers. Children are `process.execPath` with `-e`.
  - `injects the secret under its name`: the child prints `process.env.GH_TOKEN.length`, and the output is `23\n`.
  - `the child's output is scrubbed`: the child prints the value → `••••GH_TOKEN`.
  - `bwn run env shows no values`: the child is `/usr/bin/env` with the synthetic env. The output contains `GH_TOKEN=••••GH_TOKEN`, and the token isn't there.
  - `the child gets no agent token and no browser CDP headers`.
  - `--env aliases a target name`: `--env GITHUB_PERSONAL_ACCESS_TOKEN=GH_TOKEN` → the child sees the value under both names.
  - `--env with an unknown secret is 125` and `--env with a BROWNIE_ target is 125`.
  - `stdin passes through and JSON-RPC round-trips byte-identical`: the child echoes stdin lines. Pipe a `{"jsonrpc":"2.0","id":1}\n` in, and the output is byte-identical, with no CR (Review Focus 5).
  - `exit code passes through`: `process.exit(7)` → 7.
  - `SIGTERM is forwarded and returns 143`: the child traps nothing and sleeps; send SIGTERM through `onSignal`.
  - `a missing command is 127; a non-executable file is 126`.
  - `outside an agent is 125 and spawns nothing`.
  - `a short secret is injected, unmasked, with one note`.
  - `after bwn is SIGKILLed, nothing more of the child's output reaches bwn's stdout`: run the built `bwn.js` as a real subprocess for this one test (Review Focus 1).
- [ ] **Step 2: Run and verify they fail.** `pnpm vitest run apps/cli/src/commands/run.test.ts apps/cli/src/cli.test.ts`.
- [ ] **Step 3: Implement** per the Interfaces block.
- [ ] **Step 4: Run the tests;** they pass. Then build the bundle and check that the help lists `run`: `pnpm --filter @brownie/cli build && node apps/cli/dist/bwn.js help`. The bundle stays one file with no native modules (`ls apps/cli/dist` shows only `bwn.js`).
- [ ] **Step 5: Typecheck and lint.** `pnpm --filter @brownie/cli exec tsc --noEmit && pnpm biome check apps/cli`.
- [ ] **Step 6: Commit** `feat(cli): bwn run with output scrubbing`.

**Deferred from PR 2 review (not blocking):**
- `patterns.ts`: `encodeURIComponent` throws on a value with a lone surrogate, so `bwn run` fails closed (125, "something went wrong").
- `scrubber.ts`: worst-case scan cost is O(n x pattern length), so a long, highly self-repetitive secret over repetitive output can exceed the 1 s / 5 MB budget (measured 1.3 s). A KMP table or Aho-Corasick would fix it if PEM-sized secrets matter.
- `scrubber.test.ts`: the randomized test compares chunked against single-chunk output of the same scrubber, not an independent reference.
- Overlapping secrets (the end of one value is the start of another) can leave a fragment of the second visible after the first's label.
- A start error ("command not found") prints the command name unscrubbed; the agent typed it.
- `bwn run sh -c 'daemon &'` waits for the background job unless bwn is signalled; after a signal the drain stops 500 ms after the child exits.
- Encodings outside spec 5.4 (hex, `encodeURI`-style, MIME-wrapped base64) are not scrubbed.

---

# PR 3: the cutover

### Task 8: Secrets out of the agent env

**Files:**
- Modify: `apps/server/src/agents/runtime-spec.ts` (drop `secrets` from `buildAgentEnv` and its assertion), `apps/server/src/agents/start.ts` (call `openGrantedSecrets` for the check, discard the values, and keep only `names` for the instructions)
- Modify tests that rely on secrets in the env. Find them with `grep -rlnE "secrets:" apps/server/src --include='*.test.ts' | xargs grep -lnE "\.env\b|env\["`. Known ones: `runtime-spec.test.ts`, `start.test.ts`, `assembled.test.ts`, `runtime/docker/docker.int.test.ts` (the fake Claude's `FAKE_CLAUDE_SCENARIO`/`FAKE_CLAUDE_DIR` move from `secrets:` to a literal `env:` in its agent.yaml, and the `replaceValue` lines go), `spawning/scenario.test.ts`, `forms/form-answer.db.test.ts`, `browser/browser.int.test.ts`.
- Test: `apps/server/src/agents/runtime-spec.test.ts`, `apps/server/src/agents/start.test.ts`

**Interfaces:**
- Produces: the `buildAgentEnv` extra no longer has a `secrets` field. `start.ts` passes `secretNames: string[]` to the instructions (unchanged name).

- [ ] **Step 1: Write the failing tests.**
  - `start.test.ts`: `a started agent's spec env holds no secret value, on docker and local`. Grant `GH_TOKEN`, start, and assert `Object.values(spec.env)` doesn't contain `synthetic-gh-0123456789`, and `spec.env.GH_TOKEN` is undefined.
  - `start.test.ts`: `a missing secret still fails the start with today's sentence`.
- [ ] **Step 2: Run and verify they fail.** `$DB pnpm vitest run apps/server/src/agents/start.test.ts apps/server/src/agents/runtime-spec.test.ts`.
- [ ] **Step 3: Implement,** then update each listed test to the new contract.
- [ ] **Step 4: Run each listed test file** (the docker integration test runs only where Docker is available; CI covers it).
- [ ] **Step 5: Commit** `feat(secrets)!: secrets leave the agent env`.

### Task 9: The MCP secret classifier (shared)

**Files:**
- Create: `packages/shared/src/mcp-secrets.ts` (export from the shared barrel)
- Test: `packages/shared/src/mcp-secrets.test.ts`

**Interfaces:**
- Produces:
  - `type McpSecretPlan = | { kind: "plain" } | { kind: "wrap"; aliases: [target: string, secret: string][]; dropEnv: string[] } | { kind: "refused"; reason: "remote" | "placement"; path: (string | number)[] }`
  - `planMcpSecrets(server: unknown, secretNames: ReadonlySet<string>): McpSecretPlan`
  - `MCP_SECRET_MSG: { remote: string; placement: string }`, with the copy from Global Constraints.
- **Rules:**
  - A server with `url`: any `${S}` of a secret in `url` or a header → `refused/remote`.
  - A server with `command`: `${S}` of a secret in `command`, `args` or `cwd`, or mixed with text in an env value → `refused/placement`.
  - A whole-value env `T: "${S}"` → `dropEnv` gets `T`. If `T !== S`, `aliases` also gets `[T, S]`.
  - No secret referenced → `plain`.
  - References to non-secret names are ignored here.

- [ ] **Step 1: Write the failing tests,** one per rule, plus: `a non-secret ${LOG} reference stays plain`, `same-name GH_TOKEN is dropped with no alias`, and `the path points at the offending value`.
- [ ] **Step 2: Run and verify they fail.** `pnpm vitest run packages/shared/src/mcp-secrets.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests;** they pass.
- [ ] **Step 5: Commit** `feat(shared): classify MCP servers that reference secrets`.

### Task 10: Claude: wrap, leave out, notice

**Files:**
- Modify:
  - `apps/server/src/workspace/mcp.ts` (`buildMcpJson`);
  - `apps/server/src/harnesses/claude/workspace.ts`;
  - `apps/server/src/harnesses/types.ts` (`WorkspaceContext` gains `bwnPath: string`; `PreparedWorkspace` gains `mcpLeftOut: { server: string; message: string }[]`);
  - `apps/server/src/workspace/workspace.ts` (compute `bwnPath`: Docker `CLI_BUNDLE_TARGET`, local `hostBinDir(brownieHome) + "/bwn"`);
  - `apps/server/src/agents/start.ts` (`PreparedSpec.mcpNotice`);
  - `apps/server/src/agents/agent-runtime.ts` (post it next to `browserNotice`);
  - `apps/server/src/agents/notices.ts` (`NoticeType` `"mcp_left_out"`; `notices.mcpLeftOut(items)`).
- Test: `apps/server/src/workspace/mcp.test.ts` (new), `apps/server/src/agents/start.test.ts`

Root commands in agent containers use absolute paths and the fixed system PATH, never the agent's PATH (hardening #362, keep it). The generated `.mcp.json` uses the absolute bwn path.

**Interfaces:**
- Consumes: `planMcpSecrets` (Task 9).
- Produces:
  - `buildMcpJson(agentMcp, brownie: { url: string }, o: { bwnPath: string; secretNames: ReadonlySet<string> }): { json: { mcpServers: Record<string, unknown> }; leftOut: { server: string; message: string }[] }`
  - **A wrapped entry:** `{ ...entry, command: bwnPath, args: ["run", ...aliases.flatMap(([t, s]) => ["--env", \`${t}=${s}\`]), "--", entry.command, ...entry.args], env: entry.env minus dropEnv }`.
  - **Notice text:** `notices.mcpLeftOut([{server, message}])` → "MCP server {server} was left out: {message}", one line per server.

- [ ] **Step 1: Write the failing tests:**
  - `wraps a stdio server whose env references a secret`;
  - `adds --env for a renamed reference`;
  - `drops the same-name entry`;
  - `leaves out a remote server with a secret header and reports it`;
  - `leaves out a stdio server with a secret in args`;
  - `the brownie server is untouched`;
  - `a server without secrets is byte-identical`;
  - in `start.test.ts`: `a left-out server becomes an mcp_left_out notice and the agent starts`.
- [ ] **Step 2: Run and verify they fail.** `$DB pnpm vitest run apps/server/src/workspace/mcp.test.ts apps/server/src/agents/start.test.ts`.
- [ ] **Step 3: Implement.** `secretNames` are the effective env entries of kind secret.
- [ ] **Step 4: Run the tests;** they pass.
- [ ] **Step 5: Commit** `feat(secrets): wrap Claude MCP servers in bwn run`.

### Task 11: Codex: wrap, leave out, pass bwn's variables

**Files:**
- Modify: `apps/server/src/harnesses/codex/mcp.ts` (`toCodexMcp`), `apps/server/src/harnesses/codex/workspace.ts`
- Test: `apps/server/src/harnesses/codex/mcp.test.ts`, `apps/server/src/harnesses/codex/workspace.test.ts`

**Interfaces:**
- Consumes: `planMcpSecrets`, `WorkspaceContext.bwnPath`, `PreparedWorkspace.mcpLeftOut` (Task 10).
- Produces: `toCodexMcp(servers, brownie, o: { bwnPath: string; secretNames: ReadonlySet<string> }): { ok: true; tables: Record<string, CodexMcpServer>; leftOut: {server; message}[] } | { ok: false; issues: CodexMcpIssue[] }`.
  - The classifier runs before the existing translation.
  - `refused` → left out (not a start failure).
  - `wrap` → `command = bwnPath`, `args` as in Task 10, the env minus `dropEnv`, and `env_vars` gets `"BROWNIE_AGENT_TOKEN", "BROWNIE_URL"` (plus any remaining non-secret same-name vars).
  - The existing non-secret refusals still fail the start (spec delta 3).

- [ ] **Step 1: Write the failing tests:**
  - `a wrapped stdio table runs bwn with env_vars for the token and listener URL`;
  - `a secret same-name env_vars entry is dropped`;
  - `a secret bearer header is left out, not a start failure`;
  - `a non-secret renamed var still refuses the start`;
  - in `workspace.test.ts`: `config.toml holds no secret value and the left-out server's notice reaches PreparedWorkspace`.
- [ ] **Step 2: Run and verify they fail.** `pnpm vitest run apps/server/src/harnesses/codex/mcp.test.ts apps/server/src/harnesses/codex/workspace.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests;** they pass.
- [ ] **Step 5: Smoke check (spec delta 7).**
  - Using the host Codex, `node --import tsx apps/server/scripts/smoke-harness.ts` (or the closest existing Codex smoke). Run it with a synthetic grant and a stdio MCP server that prints `process.env.GH_TOKEN?.length` to its stderr log. That confirms the wrapped server gets the value, and that bwn authenticates through the `env_vars`.
  - Use `PORT=3208`, `BROWNIE_HOME=/tmp/tl-secrets/home` and `$DB`. Record the result in the PR body. If the smoke can't run on this host, say so and leave it to CI/review.
- [ ] **Step 6: Commit** `feat(secrets): wrap Codex MCP servers in bwn run`.

### Task 12: Permission rules follow `bwn run`

**Files:**
- Modify: `apps/server/src/workspace/settings.ts` (`buildSettings`, `brownieEnvironment`), `apps/server/src/harnesses/codex/workspace.ts` (mirror `perms.forbidden` before `renderRules`)
- Create: `apps/server/src/workspace/bwn-rules.ts`
- Test: `apps/server/src/workspace/settings.test.ts`, `apps/server/src/workspace/bwn-rules.test.ts`, `apps/server/src/harnesses/codex/workspace.test.ts`

**Interfaces:**
- Produces:
  - `mirrorClaudeRules(rules: string[], bwnPath: string): string[]`. For each `Bash(<p>)`, it adds `Bash(bwn run <p>)`, `Bash(bwn run -- <p>)` and the same two with `bwnPath` in place of `bwn`. Non-Bash rules pass unchanged. The result is deduplicated.
  - `mirrorCodexPrefixes(prefixes: string[][], bwnPath: string): string[][]`. For each prefix `P`, it adds `["bwn","run",...P]`, `["bwn","run","--",...P]` and the same with `bwnPath`.
  - `SettingsInput` gains `bwnPath`. `buildSettings` mirrors `permissions.deny` (after adding `BUILT_IN_TEAM_TOOLS`) and `permissions.ask`, and `brownieEnvironment` adds the line: "`bwn run <command>` runs <command> with this agent's granted secrets in its environment and masks them in its output; judge the inner command as if it ran directly."
  - Mirrored rules exist only in the generated files, never in the user's.

- [ ] **Step 1: Write the failing tests:**
  - `Bash(git push --force:*) gains its bwn run twins`;
  - `a non-Bash deny rule is unchanged`;
  - `ask rules are mirrored too`;
  - `autoMode.environment carries the bwn run line`;
  - `Codex forbidden prefixes gain bwn run twins in brownie.rules`;
  - `the user's own settings document is not mutated`.
- [ ] **Step 2: Run and verify they fail.** `pnpm vitest run apps/server/src/workspace/settings.test.ts apps/server/src/workspace/bwn-rules.test.ts apps/server/src/harnesses/codex/workspace.test.ts`.
- [ ] **Step 3: Implement.** `bwnPath` comes from `WorkspaceContext` (Task 10).
- [ ] **Step 4: Run the tests;** they pass.
- [ ] **Step 5: Commit** `feat(secrets): permission rules follow bwn run`.

### Task 13: Config warnings for secrets that can't be delivered

**Files:**
- Modify: `apps/server/src/profiles/validate.ts` (`validateEffective`, next to the "isn't a secret or env var here" loop), `apps/server/src/kits/validate.ts`, `apps/server/src/agents/config-validate.ts`
- Test: `apps/server/src/profiles/validate.test.ts`, `apps/server/src/kits/validate.test.ts`, `apps/server/src/agents/config-validate.test.ts`

**Interfaces:**
- Consumes: `planMcpSecrets`, `MCP_SECRET_MSG`.
- **Behaviour:**
  - Each validator calls `planMcpSecrets(server, ownSecretNames)`, where the names come from the file's own `secrets:` map.
  - A `refused` plan adds a **warning** (never an error) at `["mcpServers", server, ...path]` with `MCP_SECRET_MSG[reason]`.
  - The agent-actor write policy (`agent-policy.ts`) is unchanged (spec delta 2).

- [ ] **Step 1: Write the failing tests,** one per validator:
  - `a secret in a remote header is a warning with the remote copy`;
  - `a secret in args is a warning with the placement copy`;
  - `a whole-value env reference is not an issue`;
  - `the warning never blocks a save` (the write path returns ok).
- [ ] **Step 2: Run and verify they fail.** `$DB pnpm vitest run apps/server/src/profiles/validate.test.ts apps/server/src/agents/config-validate.test.ts apps/server/src/kits/validate.test.ts`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests;** they pass.
- [ ] **Step 5: Commit** `feat(secrets): warn when a secret can't reach an MCP server`.

### Task 14: Agent instructions

**Files:**
- Modify: `apps/server/src/workspace/instructions.ts` (~L393-397)
- Test: `apps/server/src/workspace/instructions.test.ts`, `apps/server/src/agents/start.test.ts` (the three "Environment variables provided to you" expectations at ~L387, L705, L928)

- [ ] **Step 1: Update the tests** to the CPO copy in Global Constraints, with names joined by ", ", e.g. "Secrets granted to you: GH_TOKEN, NPM_TOKEN. They aren't in your environment, …". Also assert `not.toContain("Environment variables provided to you")` and the absence of the line with no grants.
- [ ] **Step 2: Run and verify they fail.** `$DB pnpm vitest run apps/server/src/workspace/instructions.test.ts apps/server/src/agents/start.test.ts`.
- [ ] **Step 3: Implement** with the exact copy.
- [ ] **Step 4: Run the tests;** they pass.
- [ ] **Step 5: Commit** `feat(secrets): instructions teach bwn run`.

**Deferred from PR 3 review (not blocking, known limits):**
- Permission mirroring (Task 12): Codex prefix rules can't express `bwn run --env …`, so it is not mirrored on Codex. Other spellings slip past both harnesses' rules: `./bwn`, `env bwn run`, `command bwn run`, `bwn run sh -c …`, `/usr/local/bin/bwn`, and `--env=` forms on Codex. Rules in a workspace's own `.claude/settings*.json` are not mirrored (agent-writable anyway).
- The extra Claude twins `Bash(bwn run * <base> *)` over-match for short bases (deny `Bash(rm:*)` also denies `bwn run gh pr create --body "rm old files"`). An empty-prefix user rule `Bash(:*)` yields twins that deny every `bwn run`.
- `agents/config-service.ts` warns per effective config; a per-file validator still warns when a later layer overrides the granted name with a literal (false positive).
- Codex: an `sse` server that mentions a secret fails the start rather than being left out. Claude/Codex: a string-`url` server with a secret in env/args is refused with the "remote" copy.
- `request-form.ts` tool description still says a secret "is the env var it's granted as": PR 4 copy.
- `runtime/docker/docker.int.test.ts` is gated by `BROWNIE_DOCKER_TESTS`, which CI doesn't set; its rewritten setup (fake Claude settings as agent.yaml `env:`) has not run anywhere yet.
- Task 14b gates (need a real harness): Claude passes its process env (`BROWNIE_URL`, `BROWNIE_AGENT_TOKEN`) to a wrapped stdio MCP child; Codex `env_vars` forwarding and Codex's default MCP env include PATH (bwn's shebang needs `node`); Claude accepts mid-rule `*` twins without rejecting settings.json (`/permissions` lists them); a deny fires through `bwn run --env X=Y -- git push --force`; Codex execpolicy matches the absolute bwn path literally; the Task 11 smoke check was not run.

**PR 3 done when:**
- `grep -rn "secretEnv\|secrets\[env\]" apps/server/src/agents` finds no value delivery;
- each task's tests pass;
- scoped typecheck passes: `pnpm --filter @brownie/server exec tsc --noEmit && pnpm --filter @brownie/shared exec tsc --noEmit`;
- CI is green.

---

# PR 4: web copy and docs

React tasks follow react-best-practices and composition-patterns:
- **No boolean prop** such as `allowSecrets` on the pair row: the parent composes the value action.
- **Ternaries, not `&&`,** for conditional rendering.
- **No component defined inside a component.**
- **Hoist static JSX.**

### Task 14b: Manual end-to-end acceptance (after PR 3, before marking the stack ready)

Run on a test instance only: Postgres on 5508, app `PORT=3208`, its own `BROWNIE_HOME` under `/tmp/tl-secrets`; never the live server (:3000/:3001/:5432). Use a synthetic grant (e.g. a throwaway scratch-repo token created for this test, or synthetic values where no real call is needed), never a live credential. Root commands in agent containers use absolute paths and the fixed system PATH, never the agent's PATH (hardening #362, keep it).

For Claude and Codex, each on Docker and on the host:
- [ ] `env` (run by the agent, its output read only for names) shows no granted value.
- [ ] `bwn run env` shows each granted name as `••••NAME`.
- [ ] `bwn run gh auth status` succeeds.
- [ ] `bwn run git push` to a scratch repo succeeds. Note: nothing in the image or server configures a git credential helper, so check what makes push work (e.g. `gh auth setup-git`'s helper reading `GH_TOKEN` from the `bwn run` env), and that a plain `git push` fails clearly. If the instructions' example should show `bwn run git push`, tell the tech lead (the copy is the CPO's).
- [ ] A stdio MCP server whose env references a secret is wrapped and its tools work.
- [ ] A `permissions.deny` / Codex forbidden rule fires through `bwn run`.
- [ ] Record the results (a table, no values) in the PR 3 body.

---

### Task 15: Settings copy and "Insert secret" only on env rows

**Files:**
- Modify: `apps/web/src/features/settings/secrets-section.tsx:90`, `apps/web/src/features/config/mcp-dialog.tsx` (the `Pairs`/pair-row `FieldShell action`)
- Test: `apps/web/src/features/config/mcp-section.test.tsx`, `apps/web/src/features/settings/secrets-section.test.tsx` (new)

**Interfaces:**
- **Pair rows:** the pair row takes `valueAction?: ReactNode` in place of `secretEnvNames`. `Pairs` builds `<InsertSecret …/>` for `which === "env"`, and passes nothing for `"headers"`. `secretEnvNames` stops at `Pairs`.
- **Copy:** the description is "Secrets agents can use with `bwn run` when their configuration grants them. Values can't be viewed after saving."

- [ ] **Step 1: Write the failing tests:**
  - `an env row offers Insert secret`;
  - `a header row offers no Insert secret`;
  - `the Secrets section description names bwn run`.
- [ ] **Step 2: Run and verify they fail.** `pnpm vitest run --project web apps/web/src/features/config/mcp-section.test.tsx apps/web/src/features/settings/secrets-section.test.tsx`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests,** then `pnpm --filter @brownie/web exec tsc --noEmit` and `pnpm biome check apps/web/src/features/config apps/web/src/features/settings`.
- [ ] **Step 5: Commit** `feat(web): secrets copy and no secret insert in headers`.

### Task 16: Docs

**Files:**
- Modify:
  - `apps/docs/src/content/docs/self-hosting/secrets.md` (the main page: grants, `bwn run`, MCP wrapping, the remote-header limit, and the threat-model paragraph verbatim from spec §5.8);
  - `self-hosting/kits.md`, `self-hosting/profiles.md`, `concepts/kits.md` (secrets aren't env vars);
  - `concepts/form-requests.md:26` ("granted to the agent as an en…");
  - `self-hosting/docker-inside.md:56` (`bwn run docker login …`);
  - `self-hosting/configuration.mdx` (note `BROWNIE_URL` is set for agents on both runtimes);
  - `self-hosting/agent-listener.md` (the new `POST /api/secrets` route and its auth).
- Test: `pnpm vitest run apps/docs/src` (the docs' own tests, if any touch these pages), and `pnpm --filter @brownie/docs build` to /tmp output if the build supports an out dir; otherwise the default.

- [ ] **Step 1: Edit the pages.** Plain language; no claim beyond the threat model. Copy the paragraph verbatim.
- [ ] **Step 2: Check** that `grep -rniE "environment variables? (agents|provided)|as an env var" apps/docs/src/content/docs` has no stale claim about secrets.
- [ ] **Step 3: Build or test the docs** as above.
- [ ] **Step 4: Commit** `docs(secrets): bwn run, MCP wrapping and the threat model`.

---

# Appendix A: only if Or overrides D1 (pty)

### Task A1: pty launcher behind the seam

Root commands in agent containers use absolute paths and the fixed system PATH, never the agent's PATH (hardening #362, keep it).

**Files:**
- Create: `apps/cli/src/run/launch-pty.ts` (the bridge script as a constant, derived from `apps/server/src/credentials/sign-in/pty-bridge.ts`)
- Modify: `images/base/Dockerfile` (add `python3-minimal` to the apt list), `apps/cli/src/commands/run.ts` (choose the launcher)
- Test: `apps/cli/src/run/launch-pty.test.ts`

**Interfaces:**
- `launchPty(command, args, env): Launched` (the same type as `launchPipes`), run as `/usr/bin/python3 -I -S -c BRIDGE` in the container. On the host, `python3` is resolved once and probed with `-I -S -c "import pty"`.
- The bridge forwards SIGTERM, SIGHUP, SIGINT and SIGQUIT to the child's process group, relays SIGWINCH (TIOCGWINSZ from fd 0 → the master), and exits with `waitstatus_to_exitcode`, or `128+n` for a signal.
- It is chosen only when `io.proc.stdinIsTTY && stdout.isTTY`. Otherwise, or when the probe fails, pipes are used with one note: "bwn run: no pseudo-terminal available here; using plain pipes."
- stdout and stderr merge into the one scrubbed stream.

- [ ] Tests: `exit code passes through`, `SIGTERM reaches the child and returns 143`, `a TTY check inside the child sees a tty`, `output is scrubbed`, `falls back to pipes with the note when python3 is absent`. Then implement and commit `feat(cli): pty for bwn run on a terminal`.

# Appendix B: only if Or overrides D3 (fetch table)

### Task B1: `secret_fetches` table

**Files:**
- Modify: `packages/db/src/schema.ts` (`secret_fetches`: `id`, `agent_id` FK → `principals.id` on delete cascade, `names text[]`, `outcome text`, `at timestamptz default now()`), plus a generated migration (`pnpm --filter @brownie/db generate`), `apps/server/src/secrets/agent-fetch.ts` (insert a row next to the log line)
- Test: `apps/server/src/secrets/agent-fetch.db.test.ts` (`a fetch writes one row with names and no value`)
- Commit: `feat(secrets): record secret fetches`.
