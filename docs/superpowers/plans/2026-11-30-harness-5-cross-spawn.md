# Harness PR 5: Cross-harness Spawn — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let any agent spawn a profile on any harness, with the child running on exactly its profile's permissions and on the right credential: the profile's, else a same-harness spawner's, else refused.

**Architecture:** PR 2 already removed spawn-time permission inheritance (§9.3), so a child already gets its profile's permissions. This PR adds the optional `credential` key to profiles, one shared spawn check that both the server and the web call (the runtime refusals moved out of `inherit.ts`, plus the new credential refusal), the child's credential resolution, the in-use rule across profiles, the harness in `spawn_agent`'s listing and in the pickers, and the consent note. No new tables.

**Tech Stack:** TypeScript, Fastify, Zod (`@open-factory/shared`), Drizzle/Postgres, React 19 + TanStack Query, shadcn/Radix, Vitest + Testing Library, Biome.

**Spec:** `docs/superpowers/specs/2026-11-30-harness-pluggable-design.md`. Sections: §9.3, §9.4, §15 (tool errors, `spawn_agent` lines, org tools), §16, §17.6, §17.3 (in-use copy), §18.3, §18.4 (PR 5 run), §20.2 row 5. The earlier plans are `2026-11-30-harness-{1..4}-*.md`.

**Before Task 1:** rebase onto PR 4's final head and check each "from PR n" interface named below against the code. Where one differs, follow the code and note it in the PR body. The names assumed:
- `HarnessId` and `harnessLabel(id)` in `packages/shared/src/harnesses/`;
- `agentYamlSchema`/`profileYamlShape` with a required `harness`;
- `credentials.harness`;
- `HarnessRegistry.get(id)`;
- the trimmed `inheritFrom` (runtime + projects only);
- fake Claude and fake Codex in `deps.harnesses`.

## Global Constraints

- **No backward compatibility (ADR 0028).** `agentYamlText`'s exclusion of `credential` for spawn copies is replaced, not flagged. Generated migration only (none expected).
- **Reset step (PR body):** none.
- **Commits:** `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`, no Co-Authored-By trailer, one commit per task.
- **Credential at spawn (§9.4), in order:**
  1. the profile's `credential`, **copied** into the child's `agent.yaml`;
  2. else, if the spawner's harness equals the profile's, the spawner's credential, followed live (the child's yaml has no `credential`);
  3. else refuse.
  
  `spawn_agent` gets no credential parameter.
- **Permissions (§9.3):** nothing in this PR merges, compares or checks spawner and child permissions. `may_spawn` is the only gate. The runtime refusals stay (local child under a Docker spawner; local while the factory disallows it).
- **Exact copy:**
  - Agent-facing (tool error): `Profile <name> has no credential for <Harness label>. Set one on the profile.`
  - Human-facing (picker option note, Create): `Profile <name> has no credential yet. Set one on the profile before this agent can spawn it.` with a "Set a credential" link to the profile (designer, 2026-11-30): warning icon (accessible label "Warning") plus words, never colour alone; under the option's harness line and again on the saved list row; tied to the option with `aria-describedby`; never a toast.
  - Wrong-harness credential at write: `<cred> is a <Harness label> credential; <subject> runs on <Harness label>.`, where `<subject>` is `@<handle>` or `profile <name>`.
  - Delete in use (§17.3): `Used by <mentions> and <n> profile(s). Switch them first.` (singular `1 profile`, plural `2 profiles`; omit the "and … profiles" part when there are none).
  - `spawn_agent` line: `- <name> (<Harness label>): <description>.[ Skills: …][. Kits: …]`.
  - Labels are "Claude Code" and "Codex", never bare "Claude" (§17.0).
- **One check, two renderings (§17.6):** every refusal is a `SpawnRefusal` reason from `spawnCheck`. The server renders it with `agentText`, the web with `humanText`. The picker never runs its own logic.
- **Composition (composition-patterns):** the consent note is derived from the profile summary at render (react-best-practices `rerender-derived-state`), never stored. No boolean props for its parts.

## Review Focus

1. **A profile's credential is deleted or renamed by hand on the host after the spawn list was set.** Expected: the spawn fails with `Profile <name> is missing or invalid; ask your manager to fix it.`, nothing is materialized, and the picker marks the profile invalid. Test in Task 3.
2. **A same-harness child that took the profile's credential, when the spawner's credential changes.** Expected: the child does not restart and keeps its own credential. A child following the spawner does restart. Test in Task 3.
3. **A profile naming a credential of the wrong harness, edited by hand.** Expected: the profile scans as invalid with the wrong-harness message at `credential`, and it is not spawnable. Test in Task 1.
4. **Deleting a credential that only a profile names.** Expected: 409 `credential_in_use` listing the profile, nothing deleted. Test in Task 2.
5. **A human creating an agent from a profile whose credential belongs to another harness than the one picked.** Not reachable (Create filters profiles by harness), but `pickProfile` must preselect only a credential of the picked harness. Test in Task 6.

---

### Task 1: `credential` on profiles, validated against the harness

**Files:**
- Modify: `packages/shared/src/profiles.ts` (`profileYamlShape`, `profileConfigSchema`, `profileSummarySchema`)
- Modify: `apps/server/src/agents/config-validate.ts` (reference checks)
- Modify: `packages/shared/src/org-tools.ts` (`create_profile` input), `apps/server/src/mcp/tools/org-tools.ts`
- Test: `apps/server/src/agents/config-validate.test.ts`, `apps/server/src/mcp/tools/org-tools.db.test.ts`

**Interfaces:**
- Consumes: `credentials.harness` (PR 2), `harnessLabel(id): string` (PR 2).
- Produces:
  - `profileYamlShape.credential: nameSchema.optional()`;
  - `ProfileConfig.credential?: string`;
  - `profileSummarySchema` gains `harness: HarnessId`, `credential?: string` and `permissionMode?: "auto" | "bypass"` (Claude Code only);
  - `credentialHarnessIssue(cred: {name: string; harness: HarnessId}, subject: string, subjectHarness: HarnessId): string | null`, exported from `config-validate.ts`.

- [ ] **Step 1: Write failing tests**

In `config-validate.test.ts`:
- `test.each` over writers human and manage_org: "a profile naming a credential of its own harness is accepted", writing `profile.yaml` with `harness: codex`, `credential: team-key` (a codex credential). Expect no issues.
- "a profile naming a credential of another harness is refused at credential": `harness: codex`, `credential: team-max` (claude). Expect one issue at path `credential` with message `team-max is a Claude Code credential; profile designer runs on Codex.`
- "a profile naming a missing credential is refused": message `No such credential.` at `credential` (constant, no echo, as for secret keys).

In `org-tools.db.test.ts`: "create_profile with a credential writes it to profile.yaml". Read the file back and expect `credential: team-key`.

- [ ] **Step 2: Run them, expect FAIL** (`Unknown field.` at `credential`)

Run: `pnpm test:related apps/server/src/agents/config-validate.ts apps/server/src/mcp/tools/org-tools.ts`

- [ ] **Step 3: Implement.** Add the key to the shapes. In the reference-check stage of `validateConfigWrite` (the one that checks secret keys exist), look the credential up by name and call `credentialHarnessIssue`. Use the same check for `agent.yaml`, replacing PR 1's existence-only check, with subject `@<handle>`. Add `credential` (optional, a name) to `create_profile`/`write_profile_file`'s schema.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit** `feat(shared,server): profiles may name a credential of their own harness`

### Task 2: One in-use rule across agents and profiles

**Files:**
- Modify: `apps/server/src/agents/config-read-model.ts` (`usesCredential`, add `profilesUsing`)
- Modify: `apps/server/src/credentials/credential-service.ts` (`inUse`, summary `usedBy`)
- Modify: `packages/shared/src/settings.ts` (`credentialSummarySchema` gains `profilesUsing: number`)
- Test: `apps/server/src/credentials/credential-service.test.ts`

**Interfaces:**
- Consumes: `ProfileIndex.all()` (profile configs with `credential?`).
- Produces:
  - `ConfigReadModel.credentialUsers(name): Promise<{ agents: ConfigUser[]; profiles: string[] }>`;
  - `ApiError(409, "credential_in_use", …, { usedBy, archivedUsedBy, profiles })`;
  - `CredentialSummary.profilesUsing`.

- [ ] **Step 1: Write failing tests**
- "deleting a credential only a profile names is refused with 409 and lists the profile". Expect body `{ code: "credential_in_use", profiles: ["designer"] }` and message `Used by 1 profile. Switch them first.`; the row still exists.
- "the in-use message names agents and counts profiles": two agents and two profiles give `Used by @dev, @lead and 2 profiles. Switch them first.`
- "a credential's summary counts the profiles that name it": `profilesUsing: 1`.

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement.** `credentialUsers` reads agents as today (PR 1 made it plain equality) plus valid and invalid profiles whose parsed yaml names it. An invalid profile still counts if its raw yaml names the credential, so no dangling reference is created. `inUse` composes the §17.3 sentence. The existing archived-agents sentence stays as the separate branch it is today.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit** `feat(server): a credential named by a profile is in use`

### Task 3: The shared spawn check and the credential at spawn

**Files:**
- Create: `packages/shared/src/spawn-check.ts`
- Modify: `apps/server/src/spawning/inherit.ts` (its runtime refusals move to `spawnCheck`; `inheritFrom` calls it)
- Modify: `apps/server/src/spawning/spawn-service.ts` (`copyOf` keeps the profile's `credential`; `check` adds the credential rule)
- Modify: `apps/server/src/agents/config-resolver.ts` (ephemeral branch, ~:234-247)
- Modify: `apps/server/src/agents/config-changes.ts` (`restartChildren` only for children that follow the spawner's credential)
- Test: `packages/shared/src/spawn-check.test.ts`, `apps/server/src/spawning/spawn-service.test.ts`, `apps/server/src/agents/config-changes.flow.test.ts`

**Interfaces:**
- Produces:

```ts
export type SpawnRefusal =
  | { kind: "local_under_docker"; profile: string }
  | { kind: "local_disallowed"; profile: string }
  | { kind: "no_credential"; profile: string; harness: HarnessId };
export function spawnCheck(i: {
  spawner: { harness: HarnessId; runtime: "docker" | "local" };
  profile: { name: string; harness: HarnessId; runtime: "docker" | "local"; credential?: string };
  localRuntimeAllowed: boolean;
}): SpawnRefusal | null;
export function agentText(r: SpawnRefusal): string;   // tool errors
export function humanText(r: SpawnRefusal): string;   // picker and Create
```

- `agentText` keeps today's runtime sentences verbatim (`<Profile x> runs locally, outside the sandbox you run in, so you can't spawn it.` / `… needs the local runtime, which this factory doesn't allow.`), plus the §Global no-credential copy.
- The check order is `local_under_docker`, `local_disallowed`, `no_credential`.

- [ ] **Step 1: Write failing tests**

`spawn-check.test.ts`:
- `test.each` over every refusal and over three allowed cases: same harness without a profile credential; cross harness with a profile credential; same harness with one. Assert the reason and both texts, e.g. `agentText` = `Profile designer-codex has no credential for Codex. Set one on the profile.` and `humanText` = `Profile designer-codex has no credential. Set one on the profile.`

`spawn-service.test.ts` (fake Claude + fake Codex registry):
- "a Claude Code lead spawning a Codex profile with no credential is refused and nothing is materialized". Expect the tool error text, no `agents/<ref>` folder, no row.
- "a profile's credential is copied into the child's agent.yaml": the child's `config/agent.yaml` has `credential: team-key`.
- "a same-harness profile without a credential leaves the child's yaml without one, and the child starts on the spawner's credential": `started_credential_id` = the spawner's.
- "a profile credential deleted by hand on the host fails the spawn as missing or invalid" (Review Focus 1).

`config-changes.flow.test.ts`:
- "a spawner's credential change restarts only the children that follow it". Two live children: one with its own `credential`, one without. Change the spawner's credential. Expect a restart request and config notice for the follower only (Review Focus 2).

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Implement**
- `copyOf` drops `credential` from the excluded keys (projects stay excluded).
- `check()` builds the `spawnCheck` input from the spawner's started config (`harness`, runtime from `spawnerHolds`' runtime part) and the copy, and returns `fail(agentText(r))`.
- `inheritFrom` calls `spawnCheck` for the runtime refusals, so there's one owner.
- Resolver ephemeral branch:
  - if `yaml.credential` is set, keep it (no follow);
  - else, if the spawner's harness equals the child's, take `s.config.credential`;
  - else throw `AgentStartError(agentText({kind:"no_credential", …}))` (a hand edit could reach this).
- `restartChildren` filters to children whose yaml has no `credential` when the change list includes the credential. Projects changes still restart every child.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit** `feat: the credential at spawn: the profile's, else a same-harness spawner's, else refused`

### Task 4: Cross-harness children run end to end (fakes)

**Files:**
- Test: `apps/server/src/spawning/scenario.test.ts` (extend)

**Interfaces:**
- Consumes: Task 3, PR 2's registry fakes, PR 4's fake Codex scenarios.

- [ ] **Step 1: Write the failing tests** (they fail before Task 3; on Task 3's head they pin the wiring)
- "a Claude Code lead spawns a Codex profile and the child runs on Codex with its profile's permissions". Assert:
  - the child's process was started by the codex fake driver;
  - its `CODEX_HOME/config.toml` exists;
  - `rules/factory.rules` holds exactly the profile's `forbidden_commands`;
  - the lead's `settings.json` deny rules appear nowhere in the child's workspace;
  - the child answers its brief (fake reply reaches the lead as an update).
- "a Codex lead spawns a Claude Code profile in bypass and the child runs bypass": the child's generated `settings.json` has `defaultMode: "bypassPermissions"` and only the profile's deny rules.
- "a cross-harness child gets its spawner's projects": the child's granted projects equal the lead's.

- [ ] **Step 2: Run** `pnpm test:related apps/server/src/spawning/spawn-service.ts`, expect PASS. If any fails, fix the wiring in the owning file (registry lookup by the child's harness, not the spawner's) and note it in the commit.

- [ ] **Step 3: Commit** `test(server): cross-harness spawns run on the child's harness with its profile's permissions`

### Task 5: `spawn_agent` lists each profile's harness

**Files:**
- Modify: `apps/server/src/mcp/tools/spawn-agent.ts` (`SpawnableProfile`, `spawnProfilesBlock`)
- Modify: `apps/server/src/profiles/profile-index.ts` (`spawnable` adds `harness`)
- Test: `apps/server/src/mcp/tools/spawn-agent.test.ts`

**Interfaces:**
- Produces: `SpawnableProfile.harness: HarnessId`.

- [ ] **Step 1: Write the failing test.** "each profile line names its harness": profiles designer (codex) and dev (claude) give the lines `- designer (Codex): Reviews UI.` and `- dev (Claude Code): Builds.`, sorted by name. A description containing `(Claude Code)` doesn't change the format (whitespace collapse unchanged).

- [ ] **Step 2: Run, expect FAIL** → **Step 3: Implement** → **Step 4: PASS**

- [ ] **Step 5: Commit** `feat(server): spawn_agent lists each profile's harness`

### Task 6: Web: pickers, consent note and Create preselect

**Files:**
- Modify: `apps/web/src/features/config/spawning-section.tsx` (`SpawnPicker`, `renderProfile`)
- Create: `apps/web/src/features/config/consent-note.ts`
- Modify: `apps/web/src/features/agents/use-create-agent-state.ts` (`pickProfile`)
- Test: `apps/web/src/features/config/spawning-section.test.tsx`, `apps/web/src/features/config/consent-note.test.ts`, `apps/web/src/features/agents/create-agent-form.test.tsx`

**Interfaces:**
- Consumes: `ProfileSummary.{harness, credential, permissionMode, secretEnvNames}` (Task 1); `spawnCheck`/`humanText` (Task 3); the agent's own `harness`, `runtime` and the factory's `allowLocalRuntime` (already on the config page).
- Produces: `consentNote(p: ProfileSummary): string | null`.

- [ ] **Step 1: Write failing tests**

`consent-note.test.ts`: `test.each`:
- secrets only → `Spawned agents get designer's secrets: FIGMA_TOKEN.` (today's text);
- plus a credential → `Spawned agents get designer's secrets: FIGMA_TOKEN. They use credential team-key.`;
- a Codex profile → adds `They run on Codex, with no approval prompts. Its limits are its container and the profile's forbidden commands.` (kept in sync with the Codex Permissions note, spec §17.2);
- a **local** Codex profile → adds `They run on Codex directly on this machine, with full access and no approval prompts.` instead of the container sentence, and its option carries the `⚠ Local · full access` badge (spec §17.1a);
- a Claude Code bypass profile → adds `They run without permission checks (bypass mode).`, or `They run on Claude Code without permission checks (bypass mode).` when the spawner is on another harness;
- the note is one muted paragraph (no bullets, no icon, never behind a disclosure), ordered secrets → credential → permissions, every sentence starting "Spawned agents" or "They"; the credential name is plain text. When the option also has a refusal note, the refusal comes first (designer, 2026-11-30);
- an auto Claude Code profile with nothing else → `null`.

`spawning-section.test.tsx`:
- "each option's second line names the harness": the option for designer has the text `Reviews UI · Codex`.
- "a profile the spawn check would refuse carries the human refusal on its option". The agent is Claude Code and the profile is Codex with no credential. Expect the option's description `Profile designer-codex has no credential. Set one on the profile.`, and the option is still selectable (`may_spawn` may be set before the credential).
- "picking a Codex profile shows the consent note": the footer has the composed note.

`create-agent-form.test.tsx`:
- "picking a profile preselects its credential, which stays changeable": the Credential field shows team-key and can be changed to ci-key.
- "a profile credential of another harness is never preselected" (Review Focus 5).

- [ ] **Step 2: Run, expect FAIL**

Run: `pnpm test:related apps/web/src/features/config/spawning-section.tsx apps/web/src/features/agents/use-create-agent-state.ts`

- [ ] **Step 3: Implement**
- `consentNote` joins the parts in the order secrets, credential, permissions, as separate sentences.
- `renderProfile` gets the second line `<description> · <harnessLabel>` plus the `humanText` note when `spawnCheck` refuses. That note is muted, on its own line, and wraps.
- `pickProfile` sets the credential only when `profile.credential` belongs to the picked harness (look it up in the credentials query).

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Commit** `feat(web): spawn pickers show the harness, the consent note names what a profile grants`

### Task 7: Docs and the real run

(The Claude Code side of the cross-harness run uses the real OAuth token file `/home/ubuntu/.open-factory-oauth-token`, by path only, under the token rules in the PR 2 plan's Task 12 Step 3b. The Codex side still needs of-cto's OK.)

**Files:**
- Modify: `README.md` (the "Spawning" paragraph: the credential at spawn, cross-harness)
- Modify: `docs/superpowers/specs/2026-11-28-profiles-and-kits-design.md` §9 table: the credential row becomes "the profile's, else a same-harness spawner's (live), else refused (T-8 §9.4)"
- PR body: the CPO note for ADR 0037 ("spawn permission grants the profile's credential")

- [ ] **Step 1: Update the docs** as above. No test.

- [ ] **Step 2: Real run (paid; ask the CTO first, with what it checks and about 4 turns on `gpt-6-luna`, effort `low`).**
  - Setup: a throwaway `FACTORY_HOME`, test Postgres on port 5445 (never :5432), never ports 3000/3001, Or's factory secret `OPENAI_API_KEY` as a Codex credential.
  - Then:
    1. A Claude Code lead with `may_spawn: [codex-helper]` spawns a Codex profile that carries the credential; the child answers and its reply reaches the lead.
    2. A Codex lead spawns a Claude Code profile with no credential (same-harness fallback impossible): the tool error reads `Profile dev has no credential for Claude Code. Set one on the profile.`
    3. A Codex lead spawns a Claude Code profile that names a Claude Code credential; it answers.
  - Screenshot both Session views. Record the token use in the PR body.

- [ ] **Step 3: Commit** `docs: credential at spawn and cross-harness spawning`
