# Spike: agent branches (T-13), 2026-12-10

A spike, not a spec. It asks one question: can a second harness process share an agent's workspace and container, start from a fork of its session at the last completed turn, and be stopped, archived and resumed on its own? Base: main at `badab6b8`. Harnesses: Claude Code 2.1.340 on the host (2.1.331 in the image), codex-cli 0.172.0.

## How it was run

- **Claude:** the real `claude` CLI (`-p`, model `haiku`), with the token passed through the environment from a file by path. About 20 tiny calls, roughly $0.03 in total.
- **Codex: no OpenAI credential was available, so every Codex run used a local mock of the Responses API.** The real `codex app-server` binary ran with a spike-only `CODEX_HOME` whose `config.toml` points a custom `model_provider` at `http://<host>:3191/v1`. The mock answers `SEES:<code words found anywhere in the request body>`. That makes the model-bound context observable: if a fork's request contains `BANANA`, the in-flight turn leaked. Cost: $0.
  - Verified this way: the app-server protocol, `thread/fork`, `thread/resume`, compaction, rollout files, concurrent processes.
  - **UNVERIFIED:** anything that needs the real OpenAI backend or a real credential (the key file mounted into the container, ChatGPT account auth refresh, real model behaviour).
- **Docker:** my own container `spike-branches-c1` from `ghcr.io/orlevii/open-factory/base:main`, with the workspace bind-mounted at the same path as on the host (as the factory does) and harnesses started by `docker exec -i -u 1000:1000 -w <ws>`, wrapped like `HARNESS_WRAPPER` (`echo $$ > /tmp/open-factory-harness.pid && exec "$0" "$@"`).
- **Not tested:** the factory's own start helpers, server and DB. The spike drives the harness CLIs directly. The server-side effects in item 5 come from reading the code and are marked as such.
- Scripts: `docs/spikes/2026-12-10-agent-branches-scripts/` (mock Responses server, Codex JSON-RPC client, MCP stub, the Docker exec wrapper).

## Results

| # | Item | Claude local | Claude Docker | Codex local | Codex Docker |
|---|------|--------------|---------------|-------------|--------------|
| 1 | Two harness processes, one workspace (and one container), no breakage | PASS | PASS | PASS (mock) | PASS (mock) |
| 2 | Fork at last completed turn while the parent is mid-turn | PASS | PASS | PASS (mock) | PASS (mock) |
| 3 | Per-branch MCP identity | PASS | PASS | PARTIAL: mechanism read, not run | PARTIAL: same |
| 4 | Stop one process, the other keeps running, container stays up | PASS (by pid) | PASS (by in-container pid) | PASS (mock) | PASS (mock), caveat below |
| 5 | Config and credential files safe with two processes | FAIL as built, fix proven | FAIL as built (PID file shown live), fix proven | FAIL as built (code), fix PARTIAL | FAIL as built (code), fix PARTIAL |
| 6 | Unarchive: resume continues the same session | PASS | PASS | PASS (mock) | PASS (mock) |

"FAIL as built" in item 5 means today's factory code would break; the harness processes themselves coped.

Side questions:

| Question | Claude | Codex |
|----------|--------|-------|
| Compact "around a brief" before the first turn | PASS: `/compact <instructions>` works in `-p` mode on the fork | PARTIAL: `thread/compact/start` works but takes only `threadId`, no instructions. A brief must go in the first user turn or the instruction file. `developerInstructions` is applied on `thread/start` but **ignored on `thread/fork`** and on `thread/resume` of a loaded thread. |
| Fork copy size | About 160 KB for a one-turn session (most of it duplicated request blobs); my own real 70-tool-call session is 1.1 MB. No sidecar folder appeared in these runs (UNVERIFIED for sessions with subagents or large tool results). | About 34 KB per rollout for a two-turn thread. |

## Evidence

### 2. Fork while the parent is mid-turn

**Claude local** (`CLAUDE_CONFIG_DIR` shared). Parent turn 1: "remember PINEAPPLE". Parent turn 2 is held in flight by a bash loop waiting for a gate file ("remember BANANA"). While it runs, the snapshot is cut and forked:

```
snapshot: JSONL cut before the last real user prompt (type=user, content not a tool_result),
          trailing queue-operation/api-request-route/atis-latch/cost-state/last-prompt lines dropped
          (parent had 38 lines, cut at 24); copied as <new-uuid>.jsonl in the same projects dir
claude -p --resume <new-uuid> --fork-session "What code words do you remember? ..."
-> "I remember PINEAPPLE; I don't know BANANA, since you never gave it to me."
```

The parent then finished (`DONE-BANANA`), and its JSONL kept growing only from its own process. The fork got a new session id. Docker gave the same result, with the answer `PINEAPPLE`.

**Codex local and Docker** (mock). The parent starts turn 2 (`GATE remember BANANA`) and the mock holds the response. A second `codex app-server` process calls `thread/fork {threadId, lastTurnId=<turn1 id>, cwd}`:

```
fork thread ... turns in fork: 1 forkedFrom <parent thread>
mock log: REQ words=PINEAPPLE      last_user="Which words do you see?"     (fork)
          REQ words=PINEAPPLE,BANANA last_user="GATE remember BANANA"      (parent)
```

The fork saw only turn 1. The `lastTurnId` truncation works on the rollout while it is being appended to. A fork in a **separate `CODEX_HOME`** that holds only a copy of the parent rollout (no sqlite state, no other files) also works: `thread/fork` finds the thread by scanning `sessions/`, and the fork's request again carried `PINEAPPLE` only. Quirk: `thread/read` and `thread/turns/list` on such a copied thread return no turns, so the last completed turn id must be taken from the rollout itself (`event_msg` `task_complete` events carry `turn_id`).

Finding "the last completed turn" without a harness call:
- Claude: the last real user prompt starts the in-flight turn; cut before it.
- Codex: the last `task_complete.turn_id` in the rollout.

Not run (UNVERIFIED): `--resume <parent> --fork-session` directly, with no truncated copy, would include the in-flight lines, so the copy is needed.

### 3. Per-branch MCP identity

The factory writes one `.mcp.json` with `"headers":{"Authorization":"Bearer ${OPEN_FACTORY_AGENT_TOKEN}"}` (`apps/server/src/workspace/mcp.ts`), and the token goes in each process's env (`buildAgentEnv`). Claude expands the variable per process. So **the shared `.mcp.json` need not differ**; only the env does.

Evidence (stub MCP server logging the `Authorization` header, two processes sharing one workspace and one `.mcp.json`, local and in the container):

```
POST initialize               auth=Bearer tok-parent    /  auth=Bearer tok-branch
POST tools/list               auth=Bearer tok-parent    /  auth=Bearer tok-branch
POST tools/call (whoami)      -> "identity=Bearer tok-branch"  (local run, each process got its own)
```

Codex: `config.toml` uses `bearer_token_env_var` (`apps/server/src/harnesses/codex/mcp.ts`), the same mechanism. Not run against the stub; the mock-based runs did not carry the factory MCP server. **UNVERIFIED in practice, expected to work.**

### 4. Stopping one process

Docker, Claude: two processes in the container (pids 74 parent, 175 branch). `kill -TERM 74` as the agent user: the container stayed `Up`, pid 175 stayed alive and finished its gated turn (`DONE-B2`). Codex: SIGTERM to one app-server; the second finished its in-flight turn afterwards; resume afterwards worked. Caveat for Codex Docker: the test killed the `docker exec` client, which does not signal the in-container process. The factory's own terminate path (`signalHarness`, below) has the same limit and the same solution: a per-process pid file.

### 5. What breaks with two processes (proven and code-read)

**Proven live (Claude, Docker):** `HARNESS_PID_FILE` is the fixed `/tmp/open-factory-harness.pid`. Observed:

```
parent started:   pid file = 74
branch started:   pid file = 143   (branch pid, exited afterwards)
second branch run while parent (74) still running: pid file = 175
```

`signalHarness` in `runtime/docker/exec-transport.ts` reads the file, checks `/proc/<pid>/comm == claude`, and sends SIGTERM. For both processes the comm is `claude`, so a stop of the parent would SIGTERM the branch (the check cannot tell them apart), or find a dead pid and fall back to `forceKill`.

**Proven live:** `SafeFs.writeFile` is tmp + rename, so rewriting an identical `.mcp.json` or `settings.json` under a running reader is harmless. Rewriting different content is not: `CLAUDE.md` and `settings.json` name the agent (`@handle`, peers, manager, granted projects), so a branch with its own handle would overwrite the parent's instructions on disk.

**Per-process `CLAUDE_CONFIG_DIR` works (proven):** each process got its own `CLAUDE.md` and answered with its own name over the same workspace and the same forked history.

**Code-read, not run through the factory (UNVERIFIED as behaviour):**
- `createPrepareStart` (`agents/start.ts`): the workspace lock is keyed by agent ref. A branch has its own ref but the same workdir, so two prepares would run in parallel over the same files. Then `stopIfRunning(agent.id, ref)` for a Docker start (or `remove` for a local start) runs "before any host-side write". With a shared container it would **stop the container under the running parent**.
- `DockerTransport.forceKill` calls `containers.stop(spec.agentId, spec.ref)`, which stops the whole container, killing the sibling.
- The home scrub (`HOME_SCRUB`, Codex `.agents/skills`) runs in `scrubbed()` before every Docker harness start, in the shared container home. A branch start would delete what the parent's Codex process reads.
- `releaseCodexKey` (`harnesses/codex/credential.ts`): "stop" empties `state/agents/<ref>/codex-auth.json` and `<agentDir>/workspace/.codex-home/auth.json` in place. If branch and parent share the key file or the workspace `auth.json`, stopping one blanks the other's credential. (Claude has no credential file; its token is env only.)
- `prepareCodexWorkspace` empties `.codex-home/skills` and `rules`, rewrites `config.toml`, and re-places `auth.json`: same sharing problem as Claude's config.

**Per-agent files that must become per-process:**

| Today (per agent) | Becomes (per process) |
|-------------------|-----------------------|
| `<ws>/.claude-config/` (CLAUDE.md, settings.json, projects/, shell snapshots) | `<ws>/.claude-config-<procid>/`; the branch's has its own CLAUDE.md. Proven. |
| `<ws>/.codex-home/` (config.toml, AGENTS.md, rules, sessions, auth.json) | `<ws>/.codex-home-<procid>/`. Proven for fork with copied rollout; auth.json handling UNVERIFIED. |
| `/tmp/open-factory-harness.pid` in the container | `/tmp/open-factory-harness-<procid>.pid`. Same comm check. |
| `state/agents/<ref>/codex-auth.json` + emptied-on-stop | One key file per process (or refcount), emptied only when its own process stops. |
| Workspace lock keyed by ref | Key by workdir (or hold both), so two prepares never interleave. |
| `containers.stopIfRunning` at start; `forceKill` stops the container | Container is stopped only when the last process of the workspace stops. Kill a single process by its in-container pid. |
| Docker home scrub at every start | Scrub only when no sibling process is running (or only at container create). |

Stays shared: the workspace itself, `.mcp.json` (identical; identity comes from env), `.claude/skills` and `.agents/skills` links (identical). Note: Claude's `memory/` folder is keyed by cwd inside the config dir, so with per-process config dirs the branch no longer shares the parent's auto-memory. Decide if that is wanted.

Not a problem: `session_events.seq` and the serial queue are per agent row; a branch is its own agent row, so they work unchanged.

### 6. Unarchive / resume

Claude (local and Docker): `--resume <fork session id>` in a later process answered with the fork's own history (`DONE-B2` last reply; code word PINEAPPLE) and the same `session_id`. Codex (local and Docker, mock): `thread/resume {threadId: <fork>}` in a new app-server returned the same id with the previous turns (3 and 5 turns) and the next turn's request carried the earlier context. Nothing in the harness depends on the process being new.

### Compaction around a brief

Claude: `claude -p --resume <fork> --fork-session "/compact Keep only: ... Brief for the branch: ..."` wrote a `compact_boundary` and a summary message that carried the brief; a later `--resume` of the compacted session answered "I was briefed as @zed-branch ... with a brief to investigate fruit". Codex: `thread/compact/start {threadId}` issues the fixed "CONTEXT CHECKPOINT COMPACTION" request; there is no instruction parameter. Put the brief in the first user turn or in the per-process `AGENTS.md`.

## Recommended fork approach

Claude:
1. Take the parent session JSONL and cut it before the last real user prompt (and drop the trailing bookkeeping lines), as above. In-flight and completed turns are told apart by the JSONL alone.
2. Write the cut as `<snapshot-uuid>.jsonl` under the branch's own `<cfg>/projects/<encoded cwd>/` (plus the sidecar folder `<sid>/` if present: UNVERIFIED), then start with `--resume <snapshot-uuid> --fork-session`. The init event reports the new session id; store it as the branch's `session_id`. Whether the snapshot file can be deleted after the fork was not tested (UNVERIFIED); keep it until it is.
3. Optional: first input `/compact <brief>`.

Codex:
1. Copy the parent rollout (`sessions/Y/M/D/rollout-*-<threadId>.jsonl`) into the branch's `CODEX_HOME` (or share the home; both worked).
2. Start `codex app-server`, then `thread/fork {threadId, lastTurnId: <last task_complete turn_id>, cwd, approvalPolicy, sandbox}`. Store the returned thread id. Put the brief in the first user turn.

Both: each process gets its own config dir, pid file and credential file (table above); `OPEN_FACTORY_AGENT_TOKEN` per process; one container, stopped by the last process.

## Risks

- **The per-process file list is the real work.** Every item in the table is a bug if left alone; the PID file and container stop are silent (wrong process killed, sibling killed).
- **Snapshot cut is by heuristic on an undocumented JSONL format** (Claude). A format change breaks it quietly. Cheap guard: after forking, check the branch's first reply or session record contains no turn newer than the cut.
- **Truncating a JSONL while the parent appends** is a race: read the file once, cut in memory, write the copy. Do not truncate the parent file.
- **Codex `thread/read` on a copied rollout returns no turns**, so the cut point must come from the rollout file; and `developerInstructions` on fork is ignored in 0.172.0. Both may change with versions.
- **Size:** a real session is about 1 MB (Claude), growing. Copy cost is small, but every branch is a full copy of the parent's context to the model on first turn (cost and rate-limit), unless compacted.
- **Docker `exec` client kill does not stop the in-container process** (Codex runs): termination has to go through the in-container pid.
- **Same credential:** a branch uses the parent's Claude token / Codex key at the same time; rate limits are shared. A release of the credential on one stop must not blank the other's.
- **Shared auto-memory** (`memory/` under the config dir by cwd) is shared today; per-process config dirs make it per-process. Decide.

## UNVERIFIED

- Everything Codex needing a real OpenAI backend or credential (key file mount, account auth refresh, real model behaviour, real `/compact` quality). The mock proves the protocol and the context only.
- Codex MCP identity against a live server (mechanism read only).
- Factory-level behaviour with two processes (the start helper, lock, container manager, supervisor, DB). Item 5's server-side failures are from reading code, not from running the factory.
- Claude sidecar folders (`<sid>/`) with subagents or large tool results.
- That the snapshot file can be deleted after the fork.
- `--fork-session` without the truncated copy including the in-flight turn (expected from the file contents).
- Docker in `on` (Docker inside) mode, browser, the Sysbox runtime.

## Real backend (2026-12-10, B0)

T-13 stack B, check B0 (spec §9.2). The spike's Codex items re-run against the real OpenAI backend, with Or's test-only API key from the dev environment. Never the live factory's credentials. The CTO approved the plan and its cost first.

- **Harness and model:** codex-cli 0.172.0 (host and `ghcr.io/orlevii/open-factory/base:main`), model `gpt-6-luna` at `low` effort (`model/list` offered it), prompts of one sentence in and one word out.
- **Credential:** the key reached Codex only as the factory delivers it: one key file per process (`{"auth_mode":"apikey",…}`, mode 0600, under `/tmp/branches-b0/keys/`), with each `CODEX_HOME/auth.json` a symlink to its own file. In Docker the `keys/` folder was mounted read-only. It was never in argv or output, and it was deleted at the end, with the containers.
- **Layout:** one workspace `ws/`, the parent's `CODEX_HOME` at `ws/.codex-home` and the branch's at `ws/.codex-home-branch` (spec §5). The factory MCP server was the spike's `mcp-stub.mjs`, with `bearer_token_env_var = "OPEN_FACTORY_AGENT_TOKEN"` and a different token per process.
- **Scripts:** `b0-run.mjs` (`node b0-run.mjs local|docker`), `b0-lib.mjs`, `b0-home.sh`, `b0-keys.mjs`.

| Check | Local | Docker (one container) |
|---|---|---|
| The anchor is the last `task_complete` turn id while the parent's turn 2 runs | PASS | PASS |
| Fork in a separate `CODEX_HOME` holding only a copy of the parent rollout, `thread/fork {lastTurnId}` mid-turn: knows turn 1's word (PINEAPPLE), not the in-flight turn 2's (BANANA) | PASS | PASS |
| Two app-servers in one workspace (and container): the parent's in-flight turn completes | PASS | PASS |
| MCP identity per process: the stub logged `Bearer TOKEN-PARENT` and `Bearer TOKEN-BRANCH` on `tools/call whoami` (closes the spike's PARTIAL) | PASS | PASS |
| Emptying the parent's key file leaves the branch running a turn | PASS | PASS |
| Stopping one process (Docker: `kill -TERM -<pgid>` by its in-container pid file, written inside `setsid`) while the other works: the other finishes its turn | PASS | PASS |
| The container stays up | n/a | PASS |
| `thread/resume` of the fork in a new app-server keeps the thread id (4 turns) | PASS | PASS |
| `thread/compact/start` on the fork (a `compacted` entry in its rollout), then the next turn still answers from the brief given in the fork's first turn (MANGO) | PASS | PASS |

**Base image facts (for B1):** `/usr/bin/setsid` and `/bin/kill` exist in `base:main`. The `setsid /bin/sh -c 'echo $$ > F; exec …'` wrapper recorded the session leader's pid, and a group kill by that pid stopped only that process.

**Cost:** 18 turns plus a one-turn probe: 221,279 input tokens (130,785 cached, 90,443 cache writes) and 213 output tokens. That is about **$0.013** at gpt-6-luna list prices ($0.10/M input, $0.01/M cached, $0.125/M cache write, $0.50/M output). The compaction requests may not be in the per-turn usage; even so, the total is under $0.03.

**Still unverified:** a ChatGPT-account token refresh through a branch's symlinked `auth.json` (no spike ChatGPT account).

**Outcome:** all checks pass, so B2 sets the Codex adapter's `caps.branches = true` (spec §9.2), and Codex branches ship in v1.
