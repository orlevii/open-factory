# Slim audit: legacy, edge-case and dead code (T-9, Phase 1)

Date: 2026-12-02. Base: `main` at 12f5fb1b. Audit only: nothing has been removed yet. Phase 2 removes what the owner approves, by item number (for example "L1–L9, E3 drop, B all, T1–T8").

Method: eight read-only subagents swept the repo by area (server agents; server routes/mcp/spawning/profiles/kits; the rest of the server; web session/chat/inbox; web config/agents/settings; the rest of web; `packages/harness`; db/shared/cli/scripts/docs). The tech lead then re-checked each kept item: the code was read at the cited lines, and for "unused" claims, call sites were grepped over `apps packages scripts images`, tests and `.mjs` included. Subagent claims that didn't hold were dropped (see "Checked and not included" at the end). Line numbers are at 12f5fb1b.

## Summary

The profiles/kits, factory-defaults and harness-seam transitions landed cleanly. There's no live `template`, `overlay`, `can_spawn`, `credential_id`-on-agent, `defaultModel`/`resolveRunSettings`, `claudeCodeVersion` or `TRACKED_TOOLS`-in-server code left. PR #201's removals hold. What remains:

- template-era code nobody calls;
- one "old way beside the new way" (the web's static Claude model list beside the adapter's `models()`);
- support for older Claude Code output shapes that no recorded trace contains;
- tests that AGENTS.md's testing standards forbid (tombstones, CSS classes, self-literal checks).

The two big line counts are generated files: the drizzle migration history and the vendored Codex protocol types. Both are owner calls (E1, E2).

| Section | Hand-written lines removable (approx.) | Generated lines (if approved) |
|---|---|---|
| 1. Legacy / backward-compat (L1–L11) | ~200 | — |
| 2. Flagged edge cases (E1–E16), if every "drop/simplify" is approved | ~70 | ~140,000 (E1 migration snapshots) + ~6,400 (E2 protocol types) |
| 3. Bloat / dead code (B1–B10) | ~80 (+~40 optional dedup) | — |
| 4. Tests (T1–T10) | ~550–650 | — |
| **Total** | **~900–1,050** | **~146,000** |

**Top 10 wins**

1. **E1** Squash the 45 drizzle migrations into one baseline: removes ~140k lines of snapshot JSON and 44 SQL files. Needs a one-time DB reset or a re-baseline of the live factory.
2. **E2** Prune the vendored Codex protocol types to what the code imports: 540 of 800 files, ~6,400 of 8,940 lines.
3. **T5** Remove the ~120 CSS-class and className assertions in 27 web test files, which AGENTS.md forbids.
4. **L2** + **T6** Delete the dead template-era backup path (`backupDiffering`, `utcStamp`, `SafeFs.copyOut`/`moveOut`) and its tests: ~75 source and ~80 test lines.
5. **E5** + **T6** Drop the Claude usage fallback for results without `model_usage_since_last_result` (all 44 recorded traces have the field): ~20 source and ~87 test lines.
6. **T2–T4** Delete ~15 tombstone tests or assertions ("/api/templates is gone", "no reset-persona route", "old ?default= link", "Edit agent stays gone" and others).
7. **L3** Make the web read Claude's models from the adapter like Codex does, and delete the static `MODEL_ALIASES`/`MODEL_IDS`/`EFFORTS` path in the web: ~60 lines, one UI decision.
8. **T9** Remove the Claude-name → `args` re-implementation in `session-fixtures.ts`: ~50 lines, and session tests then build neutral events.
9. **L1** Delete the S5 "FACTORY_AGENT_URL on the human port" upgrade warning, its README note and its test: ~30 lines.
10. **B1–B3** Delete four dead profile hooks, the unused `SidebarGroupLabel` and the unused `isFactoryCall`: ~50 lines.

---

## 1. Legacy / Backward-Compat Code to Remove

**L1. S5 upgrade warning for `FACTORY_AGENT_URL` on the human port.**
- `apps/server/src/app.ts:177-180`: `AGENT_URL_ON_HUMAN_PORT_WARNING` and its comment ("Spec §5.3's upgrade note: an S5 setup may still point FACTORY_AGENT_URL at the human port").
- `app.ts:705-707`: the boot check.
- `README.md:85`: the "Upgrading from an earlier version" bullet.
- Superseded by the separate agent listener (`FACTORY_AGENT_PORT`). Pre-release has no upgrade path (ADR 0028).
- The `config.ts` check that `agentPort !== PORT` is a different, live check; it stays.
- Test: T6.
- ~8 source lines + 1 doc line.

**L2. Template-era backup path.**
- `apps/server/src/workspace/files.ts:82-124`: `backupDiffering` and `utcStamp`. They backed up workdir files before a live template change. Its comment still cites `applyTargets`, which no longer exists.
- `apps/server/src/workspace/safe-fs.ts:225-256`: `SafeFs.copyOut`, whose only caller is `backupDiffering`, and `SafeFs.moveOut`, which has no caller at all.
- Grep: `backupDiffering`, `utcStamp` and `copyOut` appear only in their own files and tests. `moveOut` appears only at its definition.
- Superseded by profiles being copy-only (profiles-and-kits spec §4: "the template change flow … deleted").
- Drop the now-unused imports with it. The path-walking core of `SafeFs` (`entry`, `readIfRegular`) stays: other callers use it.
- Tests: T6.
- ~75 lines.

**L3. Static Claude model and effort lists in the web, beside the adapter's `models()`.**
- `packages/shared/src/models.ts:3-10` (`MODEL_ALIASES`, `MODEL_IDS`) and `packages/shared/src/profiles.ts:11` (`EFFORTS`).
- Web consumers:
  - `apps/web/src/features/config/run-settings-section.tsx:50-80`: `HARNESS_MODELS.claude.listed: false`, and the `!meta`/`!listed` returns that hard-wire "Claude Code default".
  - `model-field.tsx:25, 126-145`: `KNOWN`, and the "Aliases" / "Model ids" groups used when `models` is undefined.
  - `effort-field.tsx:23`: `efforts = EFFORTS`.
  - `agents/create-agent-form.tsx:514-527, 554`.
- Superseded by `HarnessAdapter.models()`/`efforts()` (harness-pluggable spec §5, §13.6). The Claude adapter already serves the same list (`apps/server/src/harnesses/claude/index.ts:51`) through `harnessModelsQueryOptions`, which Codex uses.
- Fix: set Claude to `listed: true`; the constants then live only in the Claude adapter. `modelSchema`/`MODEL_MSG` stay; they are neutral argv safety.
- **Decision for the owner:** the Claude picker loses its "Aliases" / "Model ids" grouping, unless the adapter's `models()` returns a group per model.
- ~60 lines.

**L4. The `Task` tool alias, left over from PR #201.**
- `packages/harness/src/claude/mapper.ts:133` (`TRACKED_TOOLS` contains `"Task"`) and `:210` (`name === "Agent" || name === "Task"`).
- PR #201 removed the alias from `ops.ts`. No fixture contains `"name":"Task"`.
- Test: T6.
- 2 lines.

**L5. A route that accepts old `?default=` links.**
- `apps/web/src/routes/_app/settings.factory.tsx:6-7`: `validateSearch: () => ({})`, with the comment "an old `?default=model` link lands here with the param dropped".
- Superseded by the dropped factory defaults (harness-pluggable §7).
- Test: T4.
- 2 lines.

**L6. Comments and tolerance for the removed factory defaults.**
- `packages/shared/src/settings.ts:117` ("Keys that are no longer settings are ignored") and `:146` ("a removed default (model, effort, runtime, image, credential) is an unknown field").
- The behaviour stays: strict PATCH, and an unknown key in a stored row is ignored. The compat framing goes.
- Tests: T3.
- ~3 lines.

**L7. A hand-written shim for `loopHold`.**
- `apps/web/src/features/inbox/notification-copy.ts:4-19`: `LoopHold`, `NotifiableItem` and `NotifiableChat`. The comment reads "Until PR 3 adds `inboxItemSchema.loopHold`".
- That PR landed: `packages/shared/src/messaging.ts:101,151` has `loopHoldSchema` and `InboxItem.loopHold`.
- Use `InboxItem` and `ChatRow` directly, and update `notification-copy.test.ts:6-12, 86`.
- ~16 lines.

**L8. Claude names in harness-neutral code (pre-seam leftovers).** Renames and moves, not behaviour changes.
- `packages/harness/src/types.ts:10-14, 27`: `ClaudeLaunch` is the `harness` field of every spec, Codex included. Rename it `HarnessLaunch`.
- `packages/harness/src/claude/process.ts` exports `DriverLog` and `StderrTail`, which Codex imports from the Claude file (`codex/process.ts:4`, `codex/driver.ts:2`, `codex/rpc.ts:1`).
  - `silent` and `exitWithin` are duplicated verbatim: `claude/process.ts:27,47` and `codex/process.ts:21,61`.
  - Move them to one neutral module.
- `packages/shared/src/commands.ts:11, 54-58`: `MAX_CLAUDE_CODE_VERSION` bounds both harnesses' versions. Rename it `MAX_HARNESS_VERSION`.
- `apps/web/src/features/usage/format.ts:18-27`: the copy `CLAUDE_CODE_ONLY = "(Claude Code only)"` explains a missing cost. Reword it neutrally, and update its tests.
- `packages/harness/src/transport/types.ts:10` and `transport/local.ts:6`: the comments say "Claude process".
- ~15 lines net.

**L9. Claude's built-in command snapshot is the pre-start command list for every harness.**
- `apps/server/src/agents/commands.ts:17-19`: `stored ?? CLAUDE_BUILTINS` is used by `commandsResponse` and by `knownCommandNames`, which feeds `classifyInput` in `routes/agents.ts:404` and `mcp/tools/send-command.ts:112`.
- A Codex agent that hasn't started yet therefore "knows" `/clear`, `/context` and the rest. The web hides the menu by capability (`composer.tsx:282`), so the leak shows only in classification.
- Superseded by the adapter seam. The snapshot (`packages/shared/src/claude-builtins.ts`, 360 generated lines) should come from the Claude adapter, and an empty list from Codex.
- Net ~0 lines; it fixes the seam.

**L10. Template-era variable names.**
- `apps/server/src/workspace/settings.ts:10, 51-72` (`SettingsInput.tpl`, `tplAuto`), `workspace/mcp.ts:3` (`buildMcpJson(tplMcp)`) and `harnesses/claude/workspace.ts:42`.
- They hold the agent's own effective settings and MCP config. Rename them; 0 lines.

**L11. Stale history and compat wording in docs and comments.** ~15 lines.
- `README.md:57` ("Defaults come from the factory (runtime, credential, kits)"): wrong since the defaults were dropped.
- `README.md:178` ("This replaces the earlier `archived=` query").
- `PRODUCT.md:50`: lists "non-Claude harnesses" as a non-goal, but Codex ships.
- `PRODUCT.md:18,29,31` and `AGENTS.md` "About the project": say Claude Code only.
- `apps/server/src/agents/config-resolver.ts:97`: "(a hand edit, or a file from before the key)".
- `apps/server/src/harnesses/index.ts:15-16`: "as the single injected driver did before".
- `apps/server/src/harnesses/codex/adapter.ts:17, 56, 98`: "Later tasks build…", "Task 10 assembles the rest…".
- `apps/server/scripts/smoke-{spawning,scheduling,messaging,tasks}.ts` and `src/test/helpers.ts:55`: "(no longer env vars)".
- `packages/shared/src/agent-config.ts:48`: says `can_spawn`; the key is now `may_spawn`.
- `apps/web/src/features/sheets/sheet-bodies.ts:~44`: "PR1 registers …; PR2 the rest".
- `packages/harness/fixtures/README.md` and `mapper.test.ts:62-63`: "dropped before U3" era wording.

---

## 2. Flagged Edge-Case Logic

Answer each by number: keep / simplify / drop. Certainty (1–5) is how sure the recommendation is.

### 2a. Repository-level choices

**E1. Squash the drizzle migrations into one baseline.**
- `packages/db/migrations/`: 45 SQL files (0000–0044, 876 lines) and 46 meta JSON files (~140,000 lines of snapshots).
- Early files create what later files drop: `agents.template/config/runtime/slug`, `templates`, `agent_project_grants`, `secrets.name` and others.
- The only data statement is the `factory_settings` singleton seed (`0010:44`).
- What it protects: an existing database upgrades in place. That includes the live factory, which runs this code on Postgres.
- Cost of squashing: the live factory needs either a DB reset (agents, tasks and messages lost, as every kits PR already required), or a manual re-baseline (write the new baseline's hash into `drizzle.__drizzle_migrations` and keep the data).
  - Tests adapt by themselves: the test template DB is keyed by the migrations-folder hash.
- **Recommendation:** simplify (squash), but only alongside the next change that already forces a reset, or at release. Certainty 3.

**E2. Prune the vendored Codex app-server protocol types.**
- `packages/harness/src/codex/protocol/`: 800 generated files, 8,940 lines.
- Only `ServerNotification` is imported (type-only, in `codex/mapper.ts:11`, `codex/process.ts:16` and `mapper.test.ts:7`). Its import closure is 260 files, 2,479 lines.
- What it protects: CI's `codex-protocol` job (`.github/workflows/ci.yml:93-104`) runs `codex:protocol --check`, a `diff -r` against freshly generated output. That diff catches protocol drift when the pinned Codex version moves.
- Pruning means teaching `scripts/codex-protocol.mjs` to keep only the closure, in both generate and check.
- **Recommendation:** simplify (prune in the generator), low priority; it is generated code nobody edits. Certainty 2.

### 2b. Compatibility with external tool versions (Claude Code / Codex CLI)

These are about the CLIs we run, not our own old versions. The pinned versions are Claude Code 2.1.331 (`images/base/claude-code-version`) and Codex 0.172.0.

**E3. Usage for a result without `model_usage_since_last_result`.**
- Where: `packages/harness/src/claude/mapper.ts:511-533`, which computes per-turn usage as the difference of cumulative `modelUsage`/`total_cost_usd`, plus the `prevCost`/`prevModelUsage` state at `:40-41, 78-79`.
- The edge case: an older Claude Code that didn't send the per-turn field.
- Evidence: all 44 recorded traces carry the field.
- **Recommendation:** drop. Certainty 4. Test: T6.

**E4. The tab-separated Read line prefix.**
- Where: `packages/harness/src/claude/read-result.ts:1-2`, where `(?:→|\t)` accepts the older `N\ttext` form.
- The current CLI prints `N→text`, and no fixture needs the tab form.
- **Recommendation:** drop `|\t`. Certainty 4. Test: T6.

**E5. The `MultiEdit` tool.**
- Where: `packages/harness/src/claude/ops.ts:21, 254` and `mapper.ts:135`.
- Evidence: no fixture or fake contains `MultiEdit`. It is a tool from older Claude Code versions.
- I haven't checked against the 2.1.331 binary that it is gone. Before dropping it, one look at the init tool list of a fresh trace settles that.
- **Recommendation:** drop after that check. Certainty 3. Test: T6.

**E6. `fallback_model` in `model_refusal_fallback`.**
- Where: `mapper.ts:362`, `e.message ?? e.fallback_model ?? "A fallback model took over"`.
- No fixture has the field; only a hand-built test does.
- **Recommendation:** simplify to `e.message ?? default`. Certainty 2.

**E7. The long-form `claude setup-token` URL.**
- Where: `apps/server/src/credentials/sign-in/setup-token.ts:72-90`. Since 2.1.331 the CLI prints a short opaque-id link (`:71`). The old long query-string form is still validated key by key (`REQUIRED`, `MAX_EXTRA_KEYS`).
- What it protects: the user is never shown a URL that isn't Anthropic's OAuth page.
- The security checks are **kept** whatever is decided: exact origin, no `#`, no `sk-ant-` anywhere.
- **Recommendation:** simplify (accept only the short form). Certainty 3: a CLI may still fall back to the long form; unverified.

**E8. Two speculative unrecoverable-resume patterns.**
- Where: `apps/server/src/harnesses/claude/index.ts:9-26`. Two HTTP 400 patterns (`diagnostics.previous_message_id`, `Could not process image`) are, by their own comment, "documented by the Agent SDK and unverified".
- What they protect: an endless resume loop on a session that can't recover.
- If wrong, they wipe a session that could have resumed, but they only match those exact strings.
- **Recommendation:** keep. Certainty 3.

**E9. Codex `isNotSteerable` checks two error shapes.**
- Where: `packages/harness/src/codex/process.ts:48-58`. It searches both the `err.data` JSON and `err.message` (`activeTurnNotSteerable`, `/not steerable/i`), because the wire shape is "unverified".
- What it protects: input sent during a compaction or review turn is held, not lost.
- **Recommendation:** simplify to one check once a real 0.172.0 error is recorded. Certainty 2.

**E10. Rate-limit fields at the top level vs in `unifiedWindows`.**
- Where: `mapper.ts` `rate_limit_event`: top-level `utilization`/`resetsAt` win over `unifiedWindows[type]`.
- Fixtures show the fields only inside `unifiedWindows`.
- **Recommendation:** simplify if no current CLI emits the top-level fields. Certainty 2.

**E11. Internal Claude commands are hidden from the menu.**
- Where: `packages/shared/src/commands.ts:31-43`. Claude built-ins whose name starts with `_` (2.1.331's `__remote-workflow`) are dropped.
- What it protects: plumbing commands stay out of the command menu.
- **Recommendation:** keep. Certainty 4.

### 2c. Product edge cases

**E12. A schedule firing into a terminated agent.**
- Where: `apps/server/src/scheduling/scheduler.ts:250-257`. The comment says "Cannot happen (termination deletes its schedules)"; if it does happen, the schedule is soft-deleted.
- What it protects: a schedule left behind if termination ever misses one.
- **Recommendation:** keep. Certainty 3. It is 8 cheap lines that heal the data. Dropping it is safe only if termination deleting schedules is covered by a test (not checked here).

**E13. Factory settings read key by key.**
- Where: `packages/shared/src/settings.ts:119-135`, `readFactorySettingsValues`. A missing, hand-edited or out-of-range key in the stored jsonb reads as its default, so boot never fails.
- What it protects: a factory that won't boot after a hand edit.
- **Recommendation:** keep the per-key tolerance and drop only the compat wording (L6). Certainty 3.

**E14. Cleanup when the runtime of record is unknown.**
- Where: `packages/db/src/schema/agents.ts:26-31` (`RuntimeJournal.runtime?`), `apps/server/src/agents/runtimes.ts:81-120` and `config-store.ts:57` (`RuntimeOfRecord "unknown"`).
- When the runtime can't be read (a corrupt `agent.yaml`, or a journal with no `runtime`), cleanup both reaps a local process and stops a container.
- What it protects: a leaked process or container.
- **Recommendation:** keep. Certainty 4.

**E15. Test suites that pin internals on purpose.** Owner call; no lines are counted for these.
- `apps/web/src/features/session/timeline-perf.test.tsx` (999 lines) counts renders ("re-renders exactly one row", `itemPropsEqual` units at `:604-660`, buildRows run once).
  - It is a deliberate performance guard. It also breaks "no implementation details".
  - Recommendation: keep the render-count scenarios and drop the `itemPropsEqual` unit tests (~25 lines). Certainty 2.
- `packages/harness/src/claude/mapper.test.ts:1376-1399` plus `__snapshots__/mapper.test.ts.snap`: a sha256 digest of all mapped events. It is opaque: it can only say "something changed".
  - Recommendation: keep while the parity goldens are the only other whole-trace guard. Certainty 2.
- `apps/web/src/styles.test.ts` (73 lines): regex checks on `styles.css`. "The tooth breathes only under no-preference" guards reduced motion; another test pins a 4.5:1 contrast token.
  - Recommendation: keep, since they're accessibility rules a browser check would miss in CI. Certainty 2.
- `apps/server/src/harnesses/index.test.ts`: spies on `createClaudeAdapter` and asserts the wiring (`verifyDriver` is a second driver with no logger).
  - Looks like an implementation-detail test, but it is the only guard on "the credential check's process output, which can echo the token, is never logged".
  - Recommendation: keep. Certainty 4.
- `apps/server/src/credentials/sign-in/pty-bridge.test.ts:6-19`: checks the source text of the `String.raw` Python bridge for `${` and stray backticks.
  - It protects against interpolation into a script run on the host.
  - Recommendation: keep. Certainty 3.
- `apps/web/src/test/ui-contract.test.ts`: the owner already decided to keep it, cut to three checks, in PR #201. Not reopened.

### 2d. Security boundaries: keep (listed so nobody removes them as "defensive")

**E16.** Each of these looks hyper-defensive but protects a boundary. **Recommendation: keep all. Certainty 5.**
- Env:
  - `apps/server/src/agents/runtime-spec.ts:42-49`: reserved env names (`LD_PRELOAD`, `OPEN_FACTORY_*`, credential vars) are filtered again after the resolver refused them. A bypassed check can't reach the process.
  - `config-resolver.ts:257-263`: the same refusal at start, for hand-edited files.
- Symlinks and path escape out of an agent-controlled workdir:
  - `workspace/safe-fs.ts` (minus L2's dead methods), `workspace/agent-folders.ts`, `workspace/mounts.ts` and `files/workspace-files.ts` (`O_NONBLOCK` so a FIFO can't hang a read).
  - `agents/config-store.ts:85-110`, `profile-copy.ts:34`, `profiles/profile-index.ts` (lstat on every skill entry, `readNoFollow`) and `profiles/avatar.ts:36` (hard-link refusal).
  - `uploads/store.ts` and `uploads/git-exclude.ts`.
- `profiles/validate.ts:57-64` `RESERVED_FILES`: profile files can't shadow the generated `CLAUDE.md`, `.claude*`, `.mcp.json`, `.factory` or `projects`.
- `packages/shared/src/harnesses/claude-settings-keys.ts`: an agent can't enable hooks, `apiKeyHelper`, plugins or `statusLine` through its own settings.
- `packages/harness/src/envelope.ts` (`neutraliseEnvelopeTags`, `quoteReported`, attribute escaping): message bodies can't forge `<factory-message>` envelopes, senders or `urgent`. This is the prompt-injection boundary.
- Secret redaction:
  - `redactOutput` in `profiles/validate.ts` and `config-resolver.ts:119`;
  - `redactWsUrl` for Monitor URLs in `claude/mapper.ts`;
  - `credentials/sign-in/host-pty.ts`: an env allow-list for the sign-in CLI.
- Served SVGs, files and git:
  - SVG avatar responses (`routes/profiles.ts:90-97`, `routes/agents.ts:207-214`): `CSP default-src 'none'; sandbox` and `nosniff`.
  - `routes/files.ts:114`: an ASCII filename fallback in `Content-Disposition` prevents header injection.
  - `library/git.ts`: `ALLOWED_GIT_OPTIONS` and `GIT_FLAGS` block option injection.
- Listeners and auth:
  - `mcp/listener.ts` and `mcp/bind-hosts.ts`: the agent port refuses non-agent callers.
  - `apps/web/src/lib/session.ts:11-22`: only a 401 signs the user out, so a 5xx during a restart doesn't.
- Input bounds:
  - `packages/shared/src/commands.ts:5-30`: bounds on command names (project skills are agent-writable and become `"/"+name`).
  - `effortSchema`/`modelSchema`: one argv entry each, never read as a flag.
  - `apps/web/src/features/config/tolerant.ts:60-70`: `__proto__` stays a plain key in the Raw editor.
- `apps/cli/src/config-store.ts:36-54`: the token file is written atomically with mode 0600 in a 0700 directory.

---

## 3. General Bloat / Dead Code

Every "unused" item below was grepped over `apps packages scripts images` (`.ts .tsx .mjs`, tests included). The only hits are the definition, or the definition and its export list.

**B1.** Four dead hooks in `apps/web/src/features/profiles/api.ts`:
- `useProfiles` (`:73`), `useProfileConfig` (`:75`), `useCreateProfile` (`:83-90`) and `useWriteProfileFile` (`:105-116`).
- Callers use the plain functions and query options instead.
- ~30 lines.

**B2.** `apps/web/src/components/ui/sidebar.tsx:342-358, 476`: `SidebarGroupLabel` is never imported. It is the only unused shadcn primitive left. ~18 lines.

**B3.** `apps/web/src/features/session/rows.ts:290-292`: `isFactoryCall` has no caller, and `factoryTool` just below duplicates its predicate. 3 lines.

**B4.** `apps/server/src/agents/runtime-spec.ts:58-59`: `delete env.DISABLE_UPDATES` is a no-op.
- `DISABLE_UPDATES` is a reserved name (`packages/shared/src/env-names.ts:26`), so `allowed()` already strips it from the yaml env and secrets, and it isn't in `ENV_ALLOWLIST`.
- The test row `runtime-spec.test.ts:68` still holds through the reserved filter.
- 2 lines.

**B5.** `apps/web/src/lib/theme.ts:84` repeats the `typeof window.matchMedia !== "function"` check already done at `:77`, so it is unreachable. 1 line.

**B6.** Unused types: `HarnessList` (`packages/shared/src/harnesses/api.ts:43`) and `PrincipalState` (`packages/shared/src/principals.ts:6`). 2 lines.

**B7.** `packages/harness/testing/fake-claude.mjs:12`: the `FAKE_CLAUDE_VERSION` env knob is never set anywhere. Hard-code the version. 1 line.

**B8.** `vitest.config.ts:15`: the include `apps/server/scripts/*.test.ts` matches no file. 1 line.

**B9.** `apps/server/src/harnesses/codex/adapter.ts:16` re-exports `codexContextFile` and `prepareCodexWorkspace`, and only a test uses it. Point `adapter.test.ts` at `workspace.ts`. 1 line.

**B10.** Optional cleanups, with no deletion of behaviour:
- *Dedup in `apps/server/src/routes/agents.ts` (unverified count, ~40 lines):*
  - the same 409/503 mapping of `AgentArchivedError`/`AgentTerminatedError`/`AgentStartError` appears in ~5 handlers;
  - the SVG header chain is repeated in `routes/profiles.ts`;
  - a shared `lifecycleRefusal()` and `svgReply()` would replace them.
- *Over-exported symbols:* ~150 `export`s are used only inside their own file. Un-exporting them (by hand or with knip) shrinks the API surface, not the line count.
- *Fold the Codex adapter's staged-build helpers* `codexModelHooks`/`codexCredentialHooks` into `createCodexAdapter` (`codex/adapter.ts`, ~20 lines).

---

## 4. Tests to Remove or Update

**T1.** Delete `apps/web/src/test/no-edit-agent.test.ts` (whole file, 46 lines). It is a tombstone that git-greps the repo to prove "Edit agent" stays gone; AGENTS.md forbids tombstones.

**T2.** Server tombstones:
- `apps/server/src/routes/agents.config.test.ts:246-249`: "there is no reset-persona route". Delete.
- `apps/server/src/routes/profiles.test.ts:394-403`: `/api/templates*` "is gone (404)". Delete.
- `apps/server/src/routes/settings-routes.test.ts:37-72`: parses `printRoutes()` to pin the route table, then checks that the old `PUT /api/secrets/GH_TOKEN` is a 404. Delete. Secrets behaviour is covered by the CRUD tests in the same file.
- `settings-routes.test.ts:136`: `not.toHaveProperty("templates")`. Delete the line.
- `apps/server/src/mcp/tools/org-tools.profiles.db.test.ts:125-126`: the "no template tool is registered" loop. Delete it and rename the test.
- `apps/server/src/mcp/tools/org-tools.db.test.ts:512-513`: the `overlay`/`overlay_hash`/`template` absence loop. Delete.
- `apps/server/src/projects/project-service.test.ts:200`: the `templates` absence assertion. Delete the line and rename the test for the in-use refusal it checks.
- `apps/server/src/workspace/instructions.test.ts:525`: `not.toContain("- Template:")`. Delete the line and drop "no template line" from the test name.
- `apps/server/src/routes/settings.test.ts:172-178`: "PATCH with a removed default key". Rewrite it with an unknown key (`{ bogus: 1 }`), named for the strict-PATCH rule.
- `apps/server/src/agents/config-resolver.test.ts:168-177`: "a hand-kept secrets: list (the old shape)". Delete. `agent.yaml` strictness is covered by `agent-config.test.ts`.
- `apps/server/src/agents/agent-service.test.ts:350-357`: "PATCH is identity only: runtime, credential and projects are unknown keys" names the removed fields. Rewrite it as one unknown-key case, or delete it. Certainty 3.
- `apps/server/src/supervisor/supervisor.test.ts:169`: "more agents than the old cap of 8". Keep the body, which checks that no agent is hibernated under load, and rename it without "old cap".

**T3.** Shared tombstones:
- `packages/shared/src/settings.test.ts:75-84`: "patching a removed default is refused". Delete.
- `settings.test.ts:86-99`: "a stored row with old default keys…". Rewrite it as "an unknown stored key is ignored" with a neutral key, or delete it (see E13).
- `packages/shared/src/profiles.test.ts:97-101`: drop the `template:` line and the "not template" title.
- `packages/shared/src/agent-config.test.ts:52-66`: "refuses the old list shape at secrets". Rename it to the rule ("secrets must be a map").

**T4.** Web tombstones:
- `apps/web/src/test/settings-factory.test.tsx:359-365`: "an old ?default=model link" (goes with L5). Delete.
- `apps/web/src/test/agent-config-page.test.tsx:231`: no "Factory default for model" link. Delete the line.
- `apps/web/src/test/agents-tree.test.tsx:113`: `/credential|template/` link absence. Delete the line.
- `apps/web/src/test/agent-details.test.tsx:499, 508`: "no template" title and assertion. Delete the assertion and rename.
- `apps/web/src/test/settings-redirects.test.tsx:20-25`: "in-app links point at the new routes" checks only an href. Delete it. Certainty 3.

**T5.** CSS-class and className assertions, which AGENTS.md forbids.
- There are ~120 assertions across 27 web test files. The largest are:
  - `test/agent-config-page.test.tsx` (18; for example `:257-259, 269-295, 645-646, 724-728, 762`);
  - `features/session/background-task-row.test.tsx` (15) and `features/session/background-tasks.test.tsx` (9);
  - `features/config/capability-groups.test.tsx` (9) and `features/agents/new-agent-sheet.test.tsx` (9);
  - `features/config/config-states.test.tsx` (7) and `features/profiles/save-as-profile-form.test.tsx` (6);
  - `features/session/quiet-rows.test.tsx` and `features/config/section-nav.test.tsx` (5 each);
  - `test/profiles.test.tsx`, `test/kits.test.tsx` and `components/ui/segmented-control.test.tsx` (4 each, and the last one's "wrap" test is entirely class strings);
  - and 15 files with 1–3 each.
- Where a class stands for semantics (`sr-only` legends, error colour), assert the role, accessible name, `aria-invalid` or `role="alert"` instead. Delete the rest.
- `test/agents-tree.test.tsx:63-64, 142, 204` assert `style.paddingLeft`. Assert `data-depth` instead.
- ~120 lines.

**T6.** Tests of code removed in sections 1–2:
- L2: `apps/server/src/workspace/files.test.ts:19-47, 96-126` (`backupDiffering`/`utcStamp`, ~60 lines) and `safe-fs.test.ts:129-146` (`copyOut`, 18 lines).
- L1: `apps/server/src/app.test.ts:47-68` (the upgrade warning, 22 lines).
- E3: `packages/harness/src/claude/mapper.test.ts:724-810` (cumulative usage fallback, ~87 lines).
- E4: `packages/harness/src/claude/read-result.test.ts:11-16` (older tab prefix).
- L4: `packages/harness/src/claude/ops.test.ts:18` (the `Task` row).
- E5: `ops.test.ts:8` and `mapper.test.ts:1145` (the `MultiEdit` rows).

**T7.** Existence-only checks and constants compared with their own literal:
- `apps/server/src/harnesses/codex/codex-adapter.test.ts:22-40`: "the Codex adapter's fixed values", including `typeof … === "function"`. Delete, ~20 lines.
- `packages/harness/src/claude/mapper.test.ts:518-520`: "every ignored type has a reason".
- `packages/harness/testing/fake-codex.test.ts:67-71`: "prints its version" (tests the fake).
- `packages/shared/src/claude-builtins.test.ts:36-39`: "context and clear are in it".
- `packages/shared/src/agent-config.test.ts:159-166`: `AGENT_CONFIG_FILES` compared with its own literal.
- ~40 lines.

**T8.** Call counts of internals:
- `apps/web/src/features/session/row-menu.test.tsx:262-270`: "a builder is called only when the menu first opens" counts a `vi.fn` builder. It is internal laziness. Delete.
- Unverified candidates, to check one by one in Phase 2: the `mount` counts in `raw-block.test.tsx:108, 221`, the `requestAnimationFrame` counts in `use-session-batching.test.tsx:183-193`, and `credential-service.test.ts:851` (`warn` called once; assert the line instead).

**T9.** `apps/web/src/test/session-fixtures.ts:29-82`: `toolCallEv` re-implements the Claude adapter's name → `args` mapping (Bash, Read, Edit, MultiEdit, Grep and so on), so web tests build neutral rows from Claude tool names.
- Make `args` required and delete the mapping. The callers in `features/session/tools/*.test.tsx` then pass neutral args.
- ~50 lines net, with a mechanical edit across the session tests.

**T10.** Weak assertions to strengthen, with no deletion:
- `toBeDefined()` checks in `credentials/credential-service.test.ts:963`, `workspace/hardening.test.ts:224`, `scheduling/scheduler.e2e.test.ts:55` and `runtime/docker/docker.int.test.ts:530`.
- Near-duplicates to fold into `test.each`: `components/ui/kbd.test.tsx:23-54`, and the ended completed/failed/stopped tests in `session/background-task-row.test.tsx`. Unverified; check in Phase 2.

---

## Checked and not included

These subagent claims didn't survive verification, or are deliberate:
- The "Override warm window" flow in `profile-config-tab.test.tsx` was called a defaults-era leftover. The button is live (`:340`; the warm window keeps its per-agent override).
- The `harnesses/index.test.ts` "wiring" test was suggested for deletion. It is the only guard on credential-check output never being logged (E15).
- `legacy: "stateless"` in `mcp/server.ts:72` is the MCP library's own option name for stateless mode, which the design relies on. It isn't our legacy.
- A `setDebounce` helper copy-pasted across the smoke scripts: not found.
- `instructions.test.ts:562` `for (const gone of …)` tests capability-gated sections (Codex has no `send_command`). It is behaviour, not a tombstone.
- `org-tools.profiles.db.test.ts:259-260` ("credential, projects, may_spawn" absent): this is the Save-as-profile rule that drops agent-only keys. It is behaviour.
- `ui-contract.test.ts` was kept by the owner's decision in PR #201.
