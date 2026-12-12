# Codex app-server fixtures

Traffic from `codex app-server` 0.172.0 (JSONL over stdio), consumed by the Codex mapper and driver tests and
replayed by `testing/fake-codex.mjs` (`createFakeCodex`, scenarios in `testing/codex-scenarios/`).

## Format

One JSON record per line: `{"dir": ">>" | "<<", "t": <ms>, "line": "<the JSONL line, as a string>"}`.
`>>` is client to server, `<<` is server to client. Line numbers below are 1-based file lines, inclusive. The fake
replays only `<<` records, skips responses (it answers requests itself), and rewrites `threadId`, `turnId` and
`rootTurnId` to the ids it issued, so a scenario can reuse any slice on any thread. A `<<` record with both `id` and
`method` is a server request: the fake gives it a fresh id and waits for the client's answer.

## Recorded files (`main`, `resume`, `nocode`)

Recorded with a throwaway spike client against the real binary on an API key, model `gpt-6-luna` (`gpt-5-nano` for the
first, ephemeral thread), effort `low`, `approvalPolicy: "never"`, `sandbox: "danger-full-access"`.
`main` is one process: login, then turns on thread `01a22d77-9ac5-…`. `resume` is a second process that resumed that
thread. `nocode` is a third process whose model had `code mode` disabled (the shell tool refuses).
Scrubbed before commit: the API key was already `<REDACTED_KEY>` in the login request; the scratch paths became
`/workspace` (cwd) and `/workspace/.codex-home` (home); the host name, installation id and OS string in `initialize`
and `remoteControl/status/changed` became placeholders; `/usr/bin/zsh` became `/bin/bash`. A test greps every file
here for `sk-…`, `userId`, `account_id`, `email` and the recording host's home path.

### `main.jsonl`

| Slice | Lines | What it holds |
|---|---|---|
| handshake | 1-9 | `initialize`, `initialized`, `account/login/start` (key redacted), `account/rateLimits/read` error: `chatgpt authentication required to read rate limits` (API-key auth has no rate-limit read) |
| first thread | 10-32 | ephemeral `gpt-5-nano` thread and a "hello" turn (with a reasoning item) |
| hello (replayed) | 40-51 | `thread/settings/updated`, `thread/status/changed`, `turn/started`, `userMessage`, `agentMessage` + deltas, `thread/tokenUsage/updated`, `thread/readState/changed`, `turn/completed completed`. Request at 36, response at 39 |
| shell | 54-91 | a `commandExecution` (`echo spike-ok && ls -a`), two `agentMessage`s, `completed`. Request at 52, response at 53 |
| edit add + update | 94-135 | two `fileChange` items (`add` then `update`, with `diff`), each followed by `turn/diff/updated`. Request at 92, response at 93 |
| forbidden turn | 138-174 | a command the policy refused: no `commandExecution` item, the final `agentMessage` says it was rejected by policy. Request at 136, response at 137 |
| subagent turn | 178-200 | parent `subAgentActivity` (`started`/`completed`), child thread `…be7f-…` with its own `thread/status/changed`, `turn/started` (`rootTurnId` is the parent turn), `agentMessage` "4", child `turn/completed`; then a `collabAgentToolCall` `wait`. Request at 175, response at 176. The recording ends before the parent's final message, so the `subagent` scenario appends `synthetic/subagent-tail` |
| steer + interrupt | 177-178, 203-231 | the spike sent a second `turn/start` while the subagent turn was active, so it joined that turn. Lines 177-178 are `thread/status/changed active` and `turn/started`; 203-219 are the `sleep 25` turn's start (`userMessage`, reasoning, `agentMessage`, `commandExecution inProgress`); steer request at 220, response at 221; 222-226 are the steered `userMessage` (and a token update); interrupt request at 227, response at 229; 228-231 are `tokenUsage`, `thread/status/changed idle`, `turn/completed interrupted` |

Notes for the mapper: the `thread/start` response is line 14, `thread/started` 15. A turn's `turn/completed.items` is a
summary of agent messages; the deltas and `item/*` events carry the live text. Child-thread events carry the child's
`threadId` and the root `turnId` only in `rootTurnId`.

### `resume.jsonl`

| Slice | Lines | What it holds |
|---|---|---|
| handshake | 1-5 | `initialize` and `initialized` in a new process |
| resume | 6-11 | `thread/resume` request; `deprecationNotice`, `warning`, `thread/status/changed`; response at 10 (the `thread/resume` result template the fake answers with); `tokenUsage` |
| turn after resume | 12-28 | a turn that answers from the resumed history: `turn/start`, `turn/started`, `agentMessage`, `turn/completed completed` (14-28 replayed) |

### `nocode.jsonl`

| Slice | Lines | What it holds |
|---|---|---|
| resume | 1-10 | as `resume` |
| shell refused | 11-59 | the same `touch …/marker` request as `main`'s forbidden turn, but the tool refused because code mode was disabled; no `commandExecution` item, a final `agentMessage` explains it (turn lines 14-59) |

## End-to-end files (`e2e-*`)

Recorded through the factory itself (T-8 Task 15): a Docker Codex agent on `brownie-base:codex`, model `gpt-6-luna`, effort
`low`, driven from the web UI, with a throwaway tee wrapper as the container's codex binary. `>>` lines are exactly what
the factory's driver wrote. Scrubbed: the workspace became `/workspace` (and `/workspace/.codex-home`), the container
id in `remoteControl/status/changed` became `<host>`, the installation id became zeros, the OS in `userAgent` became
`<os>; <arch>`. Agent and human refs, message ids and thread ids are the throwaway factory's own.

| File | Lines | What it holds |
|---|---|---|
| `e2e-1-no-code-host` | 1-8 | handshake and `thread/start` (the factory's thread settings) |
| | 9-28 | hello turn: `warning` "Code Mode is unavailable because failed to spawn code-mode host…" (the image then lacked `codex-code-mode-host`), `userMessage` with `clientId` echoing `clientUserMessageId`, reply |
| | 29-192 | three turns (shell, file edit, `send_message`) whose tools all failed closed without the code-mode host: no tool items, only `agentMessage`s saying so |
| `e2e-2-resume-tools-interrupt` | 1-11 | a new process (after a restart, on the fixed image) resuming the same thread: `thread/resume`, `deprecationNotice`, response at 10 |
| | 12-89 | recall + shell: `commandExecution` `/usr/bin/zsh -lc 'echo hi && ls'` at 45-46 |
| | 90-164 | file edit: `fileChange` `add` at 118-119, `turn/diff/updated` |
| | 165-205 | `mcpToolCall` server `factory` tool `send_message` at 190-191 (result `status: inbox`) |
| | 206-232 | `sleep 20` interrupted: `turn/interrupt` at 227, `turn/completed interrupted` at 231; the command was not killed: its `item/completed` (`completed`, exit 0, ~20 s) arrives at 232, after the turn ended |
| `e2e-3-mcp-call-id` | 1-36 | a resumed process whose `send_message` (20-21) the factory linked to the row through `_meta.callId` (Codex sends the `mcpToolCall` item id there) |

## Synthetic (`synthetic/`)

Written by hand from the vendored schema (`src/codex/protocol`) for what the spike did not produce. All use thread
`00000000-0000-7000-8000-000000000001` and turn `00000000-0000-7000-8000-0000000000a1`; the fake rewrites both.
They have not been seen from a real binary, so replace them with recordings when one is captured.

| File | Lines | What it holds |
|---|---|---|
| `compact.jsonl` | 1-8 | `turn/started`, `item/started` + `item/completed` `contextCompaction`, the deprecated `thread/compacted`, `tokenUsage`, `turn/completed completed` |
| `user-input.jsonl` | 1-10 | 1-4 turn start with the user message; 5 the `item/tool/requestUserInput` server request (one question, two options, `isBlocking: true`); 6-10 `agentMessage` and `turn/completed` |
| `spend-limit.jsonl` | 1-9 | two `error {willRetry: true}` (`responseStreamDisconnected`), then `error {willRetry: false, codexErrorInfo: "apiKeySpendLimitExceeded"}`, `turn/completed failed` with the same `error` |
| `auth-failure.jsonl` | 1-9 | the observed bad-key sequence: two `error {willRetry: true}` (`responseStreamDisconnected` 401), `error {willRetry: false, codexErrorInfo: {httpConnectionFailed: {httpStatusCode: 401}}}`, `turn/completed failed` |
| `rate-limit.jsonl` | 1-7 | the same with `codexErrorInfo: "rateLimitExceeded"` (no scenario uses it yet) |
| `unknown-notification.jsonl` | 1-12 | `mcpServer/startupStatus/updated` for `factory` (`starting`, `ready`), a turn with `thread/goal/updated` between the user message and the reply |
| `subagent-tail.jsonl` | 1-5 | the parent's final `agentMessage` "4" and `turn/completed completed`, appended after `main` 178-200 |

## Scenarios

| Scenario | `onTurn` | Others |
|---|---|---|
| `reply` | `main` 40-51 | |
| `shell` | `main` 54-91 | |
| `edit` | `main` 94-135 | |
| `subagent` | `main` 178-200, `synthetic/subagent-tail` 1-5 | |
| `interrupt` | `main` 177-178, 203-219, then `hang` | `onSteer` `main` 222-226; `onInterrupt` `main` 228-231 |
| `compact` | `main` 40-51 | `onCompact` `synthetic/compact` 1-8 |
| `user-input` | `synthetic/user-input` 1-4, 5, 6-10 | |
| `spend-limit` | `synthetic/spend-limit` 1-9 | |
| `auth-failure` | `synthetic/auth-failure` 1-9 | |
| `unknown-notification` | `synthetic/unknown-notification` 1-12 | |

The fake persists a thread only after its first `turn/start` (as Codex does), so `thread/resume` of a thread that
never had a turn answers `-32600 "no rollout found for thread id <id>"`; `knownThread(id)` marks one as resumable.
