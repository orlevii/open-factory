# Claude Code mid-turn durability spike (2026-11-29)

Question (Or): if Claude Code is stopped mid-turn, can it continue where it stopped? Feeds T-4 §8.3.
Claude Code 2.1.332, `--model haiku` (claude-haiku-5-5). Host Linux. About 10 short runs.

## TL;DR
1. **Transcript after a kill**
   - A partial streamed assistant message is **not** persisted (SIGTERM or SIGKILL). Only the user prompt is on disk.
   - A pending `tool_use` **is** persisted, and it is the only thing recorded from the interrupted turn.
   - After SIGTERM the transcript also holds a synthetic `tool_result` (`"Exit code 137"`), because the tool child was killed with it.
   - After SIGKILL there is no `tool_result` at all. On the next resume Claude Code adds one itself: `[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown. Check whether it took effect before relying on it or running it again.]`
2. **Resume behaviour**
   - Resume does **not** continue the turn by itself. With no new input it did nothing: no output, not even `system/init`. It only appended a synthetic `"No response requested."` assistant message (`model:"<synthetic>"`) to close the dangling turn.
   - A nudge user message does continue correctly. The model had full context, did **not** re-run the finished or interrupted tool, and for a half-streamed answer it just wrote the answer from scratch.
3. **Factory today**
   - It resumes the same session with `--resume <sessionId>`, and it **does** send a notice into the session through the normal message queue. Restart paths that don't record a notice are listed under the gaps below.
   - Gaps are listed in §3.
4. **Recommendation**
   - Always resume the same session, then send a fixed "you were restarted mid-turn" message.
   - Tell the agent to check side effects before redoing anything, because a SIGKILLed Bash child can **survive and finish**.

## 1. Experiments
Setup, all under `/tmp/spike`:
- `CLAUDE_CONFIG_DIR=/tmp/spike/cfg`, with only `.credentials.json` copied in.
- Launch flags mirror `packages/harness/src/claude/args.ts`:
  `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --dangerously-skip-permissions --model haiku [--resume <id>]`
- Stdin is held open through a FIFO, as the factory does. The harness is `/tmp/spike/bin/run.sh <name> <SIGNAL> <trigger-regex> <prompt> [resume-id]`.
- It sends the signal 1–3 s after the trigger appears in stdout.
  - Tool trigger: the `"name":"Bash"` tool_use.
  - Text trigger: the first `text_delta`.
- Tool: `/tmp/spike/slow.sh`. It appends `start <pid>` to `side.log`, sleeps 30 s, then appends `end <pid>`. This makes duplicated side effects visible. (Inline `sleep 30; echo` is blocked by Claude Code's own tool guard in this version, so a script was used.)

| # | Scenario | Signal | Transcript after kill | Nudge `"You were restarted mid-turn; continue where you left off."` on resume |
|---|---|---|---|---|
| A | Tool running (`slow.sh`) | SIGTERM | user, assistant `tool_use`, user `tool_result` `"Exit code 137"` (is_error). Child killed, no `end` in side.log. | Model says the script was killed, **did not re-run it** (side.log shows no new start). |
| B | Tool running | SIGKILL | user, assistant `tool_use`, **no tool_result**. Child **orphaned and finished** 30 s later (`end` written to side.log). | After resume the transcript gains the synthetic `[Tool call interrupted…]` tool_result, then `"No response requested."`. Model says outcome unknown, **declines to re-run** because of side-effect risk. |
| C | Streaming text (74 text_deltas had been sent) | SIGTERM | only the user prompt line. No assistant line. | Model writes the full essay fresh. |
| D | Streaming text | SIGKILL | same as C | same as C |

Resume with no input (case A session, stdin held 12 s): exit 0, **0 bytes of stdout**, the model was not called. The transcript grew by `"No response requested."` (synthetic, `stop_sequence`), plus bookkeeping lines.

Excerpt, case B after resume (content trimmed):
```
user       "Use the Bash tool exactly once to run: /tmp/spike/slow.sh ..."
assistant  tool_use Bash {"command":"/tmp/spike/slow.sh"}
user       tool_result is_error "[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown. Check whether it took effect before relying on it or running it again.]"
assistant  <synthetic> "No response requested."
user       "You were restarted mid-turn; continue where you left off."
assistant  "The /tmp/spike/slow.sh call was interrupted ... I haven't run it again, because you asked for exactly one run and a rerun could repeat side effects."
```
Raw transcripts are under `/tmp/spike/cfg/projects/-tmp-spike-work/*.jsonl`. They may be gone later; the excerpts above are the record.

## 2. How the factory starts Claude
`packages/harness/src/claude/args.ts`: `-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages`, then `--dangerously-skip-permissions` or `--permission-mode auto`, then `--resume <id>` when set, `--model`, `--effort`.
`agent-runtime.ts` ~L2801: `resumeSessionId = row.sessionId`, then `driver.start(spec, {resumeSessionId})`. So it **always resumes the same session** when one exists. `reapBeforeLocalStart` first kills the previous process tree from the runtime journal (pids of claude and its descendants).

## 3. Factory vs what Claude Code needs
- **Crash.** `recordCrash` adds a `crash` notice (`"Your previous process stopped unexpectedly (signal X) during a turn…"`), then `beginAttempt("crash_recovery")` wakes the agent with it. The notice goes in as a user message, which is the nudge Claude Code needs. This matches the spike.
- **Shutdown.** `recordLostWork` adds a `factory_restarted` notice (`"…Check the state of that work and continue where you left off."`), only when `turnWasOpen || anyLost`. `boot_resume` wakes the agent.
- **Apply-changes restart ("Restart now" or idle-gated).** Reading `recordLostWork` (not run), `reason === "apply_changes"` adds only `config_continue` (when `wake`) or `restart_crons`. Neither mentions a cut-off turn, and nothing records "a turn was open". **Unverified:** whether another path covers this. If a mid-turn "Restart now" has no deliverable, the agent may sit idle with the interrupted turn closed by `"No response requested."`, and the work is silently dropped. This is the main gap for §8.3.
- **Re-run risk.** The factory's own notices don't tell the agent that tool outcomes may be unknown. Claude Code adds that text itself only in the SIGKILL case.

## 4. Recommendation (minimum)
1. Keep resuming the same session. The spike shows context and finished tool calls survive.
2. On **any** stop that cut a turn short (crash, OOM, SIGKILL, "Restart now", shutdown), make sure a wake with a fixed user message follows. Suggested text: *"You were restarted mid-turn (config change or crash). Your last turn was cut off. Before repeating any action, check whether it already took effect (files, git, messages sent, tasks), then continue where you left off."*
   - Needs a `turnWasOpen` signal on `apply_changes` and crash paths. `live.turnOpen` already exists for crashes.
   - Without a new user message nothing runs.
3. Preferred stop for "Restart now" is SIGTERM, and the factory should still reap descendants either way. SIGKILL can orphan a running tool that completes by itself. The existing journal reap covers this on local runtimes. **Unverified** for docker.
4. Risks:
   - Duplicate side effect. Observed that the model declined to re-run, but for a non-idempotent tool this is up to the model. The "check before repeating" wording matters.
   - Partial text is lost, so the user sees the answer regenerated, not continued.
   - The synthetic `"No response requested."` line will appear in transcripts. Any transcript/UI mapper should tolerate `model:"<synthetic>"`.

## Unverified / not tested
- Docker runtime, agent with MCP or background tasks, a Task subagent mid-flight, and compaction mid-turn.
- Mid-turn kill with multiple parallel tool calls (only one tool_use tested).
- Non-haiku models. Behaviour of the re-run decision is model-judgement and tested with N=1 per case.
- Whether `--resume` with a nudge sent as a stream-json user message after the init line differs from the nudge sent first (the spike sent it first, as the factory's queue does).
- The factory code paths in §3 were read, not run. The `apply_changes` gap is an inference from reading `recordLostWork`.
