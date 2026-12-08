# T-11 PR 4 slice refresh: web and docs (`feat/docker-inside-4`)

Refreshed by the tech lead on 2026-12-08 against `origin/feat/docker-inside-3` at `583f594a` (PR 3, #355, ready). **This file overrides the plan's Tasks 4.1–4.5 where they differ.** Everything not listed here stands as written in `docs/superpowers/plans/2026-12-08-docker-inside.md`. Spec: `docs/superpowers/specs/2026-12-08-docker-inside.md` (§8, §9 C–F, §3.1).

## Base and merge order
- `feat/docker-inside-4` stacks on `feat/docker-inside-3` (PR 3 → PR 1). The draft PR is based on `feat/docker-inside-3`.
- The merge order goes in the PR body: **#350 (PR 2) → #348 (PR 1) → #355 (PR 3) → this PR**.
- This is the last PR of T-11, so its body says **"Closes #349"**. The other three say "Part of #349"; don't change them.
- **Out, as in PR 3:** the V4 hardening (spec §6.6 A, `host_not_hardened`). Add no UI state, copy or enum value for it. If Or picks A, its copy and UI come as a separate change.
- **No image build**, local or otherwise. Nothing in PR 4 needs one.

## Ports and the local server
- Postgres **5484**, server **3184**, `FACTORY_HOME=/tmp/docker-inside-home-p4`. Pin `DATABASE_URL` on every command; the main checkout's `.env` points at the live :5432.
- Never touch :3000, :3001 or :5432. Stop your server by its own pid file or port. **Never `pkill -f` by pattern** (a PR 3 implementer did once; it is a rule breach).
- This host has no Sysbox. To screenshot the `present` states, use the server's test seam for the Sysbox probe or a web-level fixture. Never install Sysbox, and never change or restart the host's Docker.

## Facts re-checked at 583f594a
- `apps/server/src/profiles/yaml-write.ts:16` `FORM_OWNED_KEYS`: `display_name, description, model, effort, warm_window_minutes, skills, secrets, runtime, image, permission_mode, browser`. It has **no `docker`**. `applyConfigToYaml` (`:45`) uses it.
- `packages/shared/src/config-changes.ts`: `BROWSER_TURNED_ON` `:138`, `DOCKER_TURNED_OFF` `:140`, `DOCKER_TURNED_ON` `:142` (emitted at `:164`); the change-summary `KINDS` table is at about `:299–312`. `kindOf` falls back to `line.split(": ", 1)[0]`. The labels in the table are lower case (`browser proxy`); the Browser's own line gets `browser` from the fallback, and the docker lines get `docker inside` the same way, by accident, not by rule.
- `apps/web/src/features/config/config-form.tsx:84` `<BrowserSection />`; `apps/web/src/features/profiles/profile-config-tab.tsx:101` (import `:16`).
- `apps/web/src/features/config/section-nav.tsx:17` `HUMANS_ONLY = new Set(["browser"])`; `:96` the filter.
- `apps/web/src/features/session/agent-details.tsx:567` `BrowserRow`; `:669` where it renders.
- `apps/web/src/features/chat/action-copy.ts:67` `browser_on`; `:84` `REVIEWED`; `:93` `REVIEW_SECTION`. `apps/web/src/features/chat/action-row.tsx:212` the `browser_on` case.
- `apps/web/src/features/session/config-changed-line.tsx:48`: the one-line "Turned on Browser · by …, requested by …" form, keyed on `BROWSER_TURNED_ON` only.
- `packages/shared/src/access-requests.ts`: the docker card copy is already in PR 1 (`capabilityHeading` `:78`, `approvingGives` `:83`, `blockerLine` `:97` with `no_sysbox` and `local`). PR 4 adds no card copy; it only screenshots the docker card.
- `packages/shared/src/agents.ts:89` `dockerInsideSchema` = `off | on | no_sysbox | unknown | no_engine | failed | local`; `:122` the summary's `dockerInside`, nullable.
- `apps/server/src/agents/agent-runtime.ts:3081`: `dockerInside` is `this.dockerInsideState ?? null`; the state is set only by a start (`:3854`, derived at `:5800–5812`).
- `apps/server/src/agents/notices.ts:202–211` `dockerInsideUnavailable`; the `failed` line at `:210` still has the old copy.
- `packages/shared/src/docker-config.ts:23,27`: `sysboxSupportSchema` and `hostFactsSchema` (the config payload's `host.sysbox`).
- `apps/server/src/routes/agents.ts:96`: `GET /api/agents/:ref/docker-usage` (PR 3).
- The docs folder is `apps/docs/src/content/docs/self-hosting/`; `browser.md` is the model for the new `docker-inside.md`.

## Corrections and additions to the plan

### 0. New first task: profile saves and the change-summary label (CTO, must-solve)
Without the first, a profile's Configuration save silently drops `docker`. The second makes the docker label a rule, so a later change to the line's wording can't change the summary.
- **`FORM_OWNED_KEYS`:** add `"docker"` to the list in `yaml-write.ts:16`.
  - Test (server, `yaml-write` unit test): "a profile Configuration save writes `docker.enabled: true`, and a later save that doesn't touch the section keeps it".
  - Test: "turning it off in the form writes `docker.enabled: false`, not a missing key", if that is the rule the Browser follows; match the Browser exactly.
- **The change-summary label:** add an explicit entry to `KINDS` in `config-changes.ts`, next to the Browser entries, `{ test: /^docker inside: /, label: "docker inside" }`, lower case like the rest of the table.
  - Test (shared): "the docker on and off lines are summarised under the label `docker inside`", for both `DOCKER_TURNED_ON` and `DOCKER_TURNED_OFF`.
- Do this as its own commit before 4.1, so the reviewer sees it alone.

### 1. The Session line for a Docker grant (parked from PR 1 and PR 3)
- PR 3 writes `config_changed` with `DOCKER_TURNED_ON` and `requestedBy` (PR 3 slice §5). Render it like the Browser in `config-changed-line.tsx:48`: "Turned on Docker inside · by @x, requested by @dev".
- Make the check one function of the two lines, not a second copy of the block: the heading comes from `capabilityHeading`.
- Web test: "a docker grant with requestedBy reads on one line"; "without requestedBy it is the normal change list".

### 2. CPO copy, Clarification 11 (2026-12-08)
- **The notice (server, one line):** `notices.ts:210`, the `failed` line, becomes exactly:
  "Docker inside is on, but its daemon didn't start this time; see /var/log/dockerd.log in the sandbox."
  It is server copy, but PR 3 is ready, so the fix lands here. Update the notice test.
- **The Agent details row values** (spec §8.2, plus Clarification 11):

| `dockerInside` | Value |
|---|---|
| `on` | On |
| `off` | Off (for humans, a link to `?section=docker`) |
| `no_sysbox` | On · no Sysbox |
| `unknown` | On · couldn't check |
| `failed` | On · didn't start |
| `local` | On · not used (Local) |
| `no_engine` | **Owed to the CPO.** Placeholder "On · no Docker Engine"; the tech lead sends it in the PR 4 copy batch. |

- **The Config warnings** (one note slot, spec §8.1 priority: error > warning > held reason > turning-off note > help):
  - `failed` at the last start: "Docker inside didn't start last time; see the agent's session."
  - `unknown` (Sysbox couldn't be checked) while the setting is on: "This host's Docker couldn't be checked; it starts without Docker inside."
  - The no-Sysbox and no-Docker-Engine warnings stay as in §8.1. Only one fallback warning shows. The order: no Sysbox > couldn't check > no Docker Engine > didn't start.
  - `unknown` still leaves the box **enabled** and makes no claim before the setting is on (§8.1).
- The `docker` stand-in's lines (items 5–8 of the batch) are PR 2's; nothing here.

### 3. `dockerInside` before the first start (from the PR 3 dev's follow-up, ruled)
- **The problem:** `dockerInside` comes only from a start, so after a factory restart, or for an agent that hasn't started since, it is `null` and the Agent details row disappears, although the setting is on.
- **Ruling (tech lead, certainty 4):** when there is no start record, the server derives the state from the config and the host facts, with no Docker call per summary:
  - runtime Local: setting on → `local`; off → `off`;
  - runtime Docker, setting off → `off`;
  - setting on and Sysbox `absent` → `no_sysbox`; `unknown` → `unknown`; `present` → `on`.
  - `no_engine` and `failed` are known only from a start, so they never come from this path.
  - Terminated and archived agents stay `null`.
- Use the Sysbox value the config route already reads (the same cached detection), not a new probe.
- This is a small server change in `agent-runtime.ts` near `:3081`. Test (server): "an agent with docker on and no start yet reports `on` / `no_sysbox` / `local` from config and host facts; a terminated one reports null".
- The row then always shows for a non-terminated agent, as the Browser row does.

### 4. Task 4.1, the section
- As the plan, with these checks:
  - `HUMANS_ONLY` (`section-nav.tsx:17`) gains `docker`;
  - the section goes after `<BrowserSection />` in **both** `config-form.tsx:84` and `profile-config-tab.tsx:101`;
  - the profile editor shows the section but never the data line (§8.1).
- Designer #28 (draft vs saved) has its own web test, as the spec says: saved on + Local, uncheck, then re-check.
- A Chief of Staff's own Config: `<Locked>` with "Docker inside · Off" (amendment F).

### 5. Task 4.2, the data line and the save bar
- The data line reads `GET /api/agents/:ref/docker-usage` (PR 3). The ~1 s budget and "—" ("Not measured") are as §8.1. The value uses the file browser's byte formatter; find it there, don't write a new one.
- The save bar line: "Recreates @dev's container when idle. Its Docker data is kept." (CPO).

### 6. Task 4.3, the Agent details row and the action rows
- The row values are in §2 above.
- `docker_on` joins `REVIEWED` and `REVIEW_SECTION` (`action-copy.ts:84,93`) and `action-row.tsx:212`. `docker_off` has no Review.

### 7. Task 4.4, DESIGN.md and the docs
- DESIGN.md amendments C–F as spec §9. Each one cites the component that builds it.
- The docs page `apps/docs/src/content/docs/self-hosting/docker-inside.md`, with the §8.4 list. Add these, which came after the spec:
  - the host's architecture: Sysbox ships separate amd64 and arm64 packages;
  - V4: an inner container's root acts as root inside the agent's own mounts. Tell humans to grant Docker-inside agents only projects they would let the agent rewrite, and give the repair command `sudo chown -R <user>: <path>`. Leave a `<!-- T-11 §6.6 A pending -->` marker where the host step goes if Or picks A. Write no host step now;
  - inner containers stop on hibernate, and the data is kept until the agent is terminated.
- The section's "Needs Sysbox on the host" docs link points at this page.

### 8. Task 4.5, screenshots and the PR
- **Screenshots to the designer** (`<@v4xddk4z|designer-docker-inside-hvucn>` in factory tools), desktop and 390 px, light and dark:
  - every §8.1 state row (Docker × present/unknown/absent × off/on, Local × off/on), the held checkbox with focus, and the Chief of Staff's locked line;
  - the new fallback warnings: couldn't check, didn't start, no Docker Engine;
  - the data line: measured, "—", and the off-with-data line;
  - the Agent details row in each value of §2;
  - the docker request card: open, `no_sysbox` blocker, `local` blocker, Approved, Already on;
  - the Session line for a docker grant, and the `docker_on` action row with Review.
- Per-task metrics as in PR 1–3: model, review rounds, minutes. Send them with the PR link.
- The PR body: the merge order, "Closes #349", the screenshots, and the not-verified list (spec §3.1, all V rows still open on real Sysbox).

## Owed by the tech lead during PR 4
- The CPO copy batch: the `no_engine` row value, and anything new the dev finds.
- PR 4's decision comment on the PR, linked from #349.
