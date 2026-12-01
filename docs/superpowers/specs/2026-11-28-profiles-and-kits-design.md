# Agent Profiles and Kits: Technical Design

Task: T-4. Replace templates and the I2 per-agent overlay with **agent profiles** (copy-only definitions of agents that don't exist yet) and **kits** (live, shared, ordered, harness-neutral bundles of capabilities), so a working agent needs only a handle and a manager, and shared access is set once.

Product source: `docs/product/initiatives/profiles-and-kits.md` and the concepts `agent-profile`, `kit`, `agent-config` and `secret`. Decisions: ADR 0032 (profiles are copies), 0033 (kits are config, not teams), 0034 (two chains), 0035 (secrets as `ENV: key`), 0036 (spawning off by default), 0037 (spawn permission grants kit secrets), 0039 (kits are harness-neutral). It changes ADRs 0006, 0010, 0017, 0023 and 0024, and keeps 0025 (manage_org) and 0028 (no compatibility).

The design was settled with Or in the scoping session (2026-11-27, Q8–Q21). The gaps were settled with Or's owner-proxy on 2026-11-28 (decision log: §19). Or then reviewed the spec and made the final calls in §18a, which override any proxy answer they touch. **Break track**: no backward compatibility and no migration (ADR 0028). Schema changes ship as the generated migration only. Each PR states its reset step, and Or re-sets the factory up by hand after deploying.

## 1. Goal

1. **Creating an agent is two fields.** A persistent agent needs a handle and a manager. Everything else comes from defaults, and the persona is optional.
2. **Profiles are copies.** Creating an agent from a profile copies it, and afterwards they're independent. "Save as profile" copies the other way. The I2 overlay and every live link between an agent and a template are gone.
3. **Shared access is set once.** A secret added to a kit reaches every agent carrying that kit.
4. **Two tokens for one tool coexist.** A secret has a display name and a key, and is assigned as `ENV_NAME: secret-key`.
5. **Spawning is a deliberate grant.** It's off by default. The `may_spawn` list is set by humans and manage_org agents, and it authorizes the spawned profile's secrets.
6. **An agent can't edit its own config.** Config sits beside the workspace, and only the workspace is mounted into a Docker agent.

## 2. Acceptance criteria (the whole initiative)

1. `FACTORY_HOME` holds `profiles/<name>/`, `kits/<name>/` and `agents/<ref>/{config,workspace}/`. There is no `templates/` folder, no `agents.config` overlay column, no `agents.template` column and no `agent_project_grants` table.
2. A human creates a persistent agent from just a handle and a manager. It starts, using the factory defaults, and answers a message.
3. Two GitHub tokens are held as two secrets and assigned to one agent as `GH_TOKEN` and `GH_TOKEN_PERSONAL`. A secret's key, a kit's name and a profile's name are permanent; their display names can change, which changes no env var and restarts nobody. A reserved env name is refused as a target.
4. Adding a secret to a kit reaches every live agent carrying the kit: they restart when idle, and the new env var is present.
5. Configure shows each effective value with its source and marks every collision, e.g. `GH_TOKEN ← kit "acme" (overrides kit "github")`.
6. A Docker agent can't see its `config/` folder. This is checked from inside a real container.
7. A new agent can't spawn anything until a human or a manage_org agent sets its `may_spawn`.
8. The CTO, holding no `FIGMA_TOKEN`, spawns a designer whose profile carries kit `design` (which holds `FIGMA_TOKEN`), and the designer has `FIGMA_TOKEN`.
9. Editing a profile changes no agent created from it.
10. An agent is saved as a profile, and a new agent is created from that profile.
11. `spawn_agent` lists each allowed profile's description, skills (including bundled ones) and kit names.
12. The sidebar's human sheet is "Your account". Org tools are renamed (§11).

## 3. Scope

In: everything in §2, the org tools, the web pages (Create, Configure, Profiles, Kits, Secrets, Settings → Factory defaults, Your account), the product docs and ADR notes.

Out (from the initiative): teams, groups or any org meaning for kits; kits setting run settings; changing how the reporting line is stored; starter profiles; seeded `default` kit content (it ships empty); a safe self-edit subset for agents (still deferred, ADR 0025); spawners exploring profiles on the file system (follow-up, §20).

## 4. Inventory: today → after

| Today | After |
|---|---|
| `templates/<name>/` (`template.yaml`, `AGENTS.md`, `settings.json`, `mcp.json`, `skills/`, `files/`, `avatar.svg`), `templates` DB index | `profiles/<name>/` (`profile.yaml`, same other files), `profiles` DB index (§5.5) |
| `agents.template` + `agents.config` (I2 overlay), `mergeConfig`, `ConfigResolver` merging template + overlay, live template change flow (I2 §7), Reset persona (I2 §9) | `agents/<ref>/config/` holds the agent's full config. `ConfigResolver` builds the two chains (§7). The overlay, `mergeConfig`, the template change flow and Reset persona are deleted |
| Workdir `agents/<ref>/` with `AGENTS.md` (persona, agent-editable), `.claude-config/`, `.mcp.json` | `agents/<ref>/workspace/` (mounted) with `AGENTS.md` as the agent's **notes**, `.claude-config/` (harness state, regenerated). The persona is in `config/AGENTS.md` (§8.4) |
| `secrets.name` is the env var (`^[A-Z_][A-Z0-9_]*$`); template/overlay `secrets: [NAME]` | `secrets.key` (slug) + `secrets.display_name`; `secrets: { ENV_NAME: key }` in kits, profiles and agents |
| `agent_project_grants` | `projects: [name]` in `agent.yaml` and `kit.yaml` |
| `agents.credential_id` | `credential: <name>` in `agent.yaml`, or the factory default |
| `can_spawn` on the template (and overlay) | `may_spawn` on the agent only |
| Spawned agent: template secrets ∩ spawner's | Spawned agent: the profile's secrets in full (own + kits'); projects and credential from the spawner (§9) |
| Factory settings: warm window, debounce, loop guard | + default model, effort, runtime, image, credential (§7.1) |
| `list_templates`, `get_template`, `create_template`, `write_template_file`, `update_agent.config` | `*_profile`, `*_kit`, `write_agent_file` (§11) |
| Web: Templates, Configuration (overlay form), New agent sheet, "Edit profile" sheet | Profiles, Kits, Configure (sources and collisions), fast Create, "Your account" (§13) |

## 5. Data model and layout

### 5.1 On disk

```
${FACTORY_HOME}/
  profiles/<name>/
    profile.yaml     description (required), run settings, permission_mode, kits, skills, env, secrets
    AGENTS.md        persona (optional)
    settings.json    optional: harness settings and permission rules
    mcp.json         optional: { mcpServers: { … } }
    skills/<name>/   optional bundled skills
    files/           optional, copied into the workspace at creation
    avatar.svg       optional
  kits/<name>/
    kit.yaml         description, skills, env, secrets, projects
    mcp.json         optional
    skills/<name>/   optional bundled skills
  agents/<ref>/
    config/          agent.yaml, AGENTS.md, settings.json, mcp.json, skills/<name>/, avatar.svg
    workspace/       the working directory: the only part mounted into a Docker agent
      AGENTS.md      the agent's own notes (loaded natively by Claude Code)
      .claude-config/  CLAUDE_CONFIG_DIR: sessions, memory, generated settings and context
  state/agents/<ref>/  factory-owned per-agent state (unchanged)
```

- `kits/default/` is created at boot when it's missing, with `kit.yaml: { description: "Every agent carries this kit first." }`, and it can't be deleted.
- Names for profiles and kits follow `nameSchema`, and `new` is reserved (web route), as it is for templates today.
- Hidden entries are ignored, and a symlink anywhere inside a profile, kit or `config/` is a validation error. This is today's template rule, with `SafeFs` and the `realpath` checks from `resolveTemplateSkills` extended to all three.

### 5.2 `profile.yaml`

```yaml
display_name: Designer                              # optional, 1–80; editable; defaults to the folder name
description: Reviews UI and UX against DESIGN.md.   # required: one line, 1–200 chars after trim
model: claude-opus-5-5          # optional run settings (§7.1)
effort: high
runtime: docker                 # optional; applied only at creation (§7.1)
image: ghcr.io/acme/agent:1     # optional
warm_window_minutes: 90         # optional
permission_mode: auto           # auto | bypass; default auto
kits: [github, design]          # ordered, by name; never "default" (always implicit and first)
skills: [frontend-design]       # Library skills by name
env: { LOG_LEVEL: debug }       # literal values
secrets: { FIGMA_TOKEN: figma-bot-token }   # ENV_NAME: secret key
```

A profile never holds projects, `may_spawn` or manage_org (it may hold an optional `credential`, T-8 §9.4). Those keys are "Unknown field." errors, which states ADR 0025's "manage_org can't be minted by hiring" and ADR 0036's "spawning is a deliberate grant" in the schema. `name` and `local_skills` are gone: the folder is the name, and bundled `skills/` are always on. **The folder name (slug) is permanent; `display_name` is the editable label** the UI shows (Or, §18a). An agent created from a profile gets its handle as its display name unless one is given.

### 5.3 `kit.yaml`

```yaml
display_name: GitHub (acme)                        # optional, 1–80; editable; defaults to the folder name
description: GitHub access for the acme repos      # optional, one line, ≤200
skills: [gh]
env: { GH_HOST: github.com }
secrets: { GH_TOKEN: acme-bot-token, GH_TOKEN_PERSONAL: personal-github-token }
projects: [acme-api]
```

Plus `mcp.json` and `skills/`. Any other key (`model`, `permission_mode`, `kits`, …) is "Unknown field." (ADR 0039: kits hold only MCP servers, skills, env, secrets and projects). A kit has no `settings.json` and no `AGENTS.md`. Those files in a kit folder are validation errors, so a kit can't carry a permission rule even by accident.

### 5.4 `agent.yaml`

The `profile.yaml` shape minus `description` (the agent's description is identity, in the DB), plus:

```yaml
runtime: docker               # required here: resolved at creation; only a human changes it after (§7.1)
credential: team-max          # optional: unset follows the factory default
projects: [acme-api]          # optional
may_spawn: [designer, dev]    # optional: profile names; absent or [] = spawning off
```

A spawned agent's `agent.yaml` is written at spawn (§9) and is never edited (spawned agents can't be configured, as today).

### 5.5 Database

- `secrets`: `id`, `key` (unique, `nameSchema`: lowercase slug), `display_name` (1–80), `value_enc`, timestamps. The AAD stays `secrets:<id>`. **The key is permanent** (Or, §18a); only `display_name` and the value change. `name` is dropped.
- `agents`: drop `template`, `config` and `runtime` (runtime moves to `agent.yaml`, and the list views read it through the config read model below). `credential_id` is renamed `started_credential_id`: **run state, not config**. It's the credential the current or last process started on, written at each start. It keeps what reads it today working (the rate-limit pause checks in `EventStore.owedAgents`/`ttlCandidates`, the supervisor's `credentialOf`). The `agents_live_credential` CHECK is dropped, since the credential lives in `agent.yaml`. What an agent *should* use is `agent.yaml` or the factory default. Keep identity and org: `id`, `display_name`, `description`, `kind`, `reports_to`, `manage_org`, `color`, status columns, journal.
- **`manage_org` stays in the DB and is never a config key.** manage_org agents write other agents' config files, so a flag in `agent.yaml` could be minted by any of them (ADR 0025). A code comment on the column says so.
- `templates` table → `profiles` (`name`, `config`, `issues`, `content_hash`, `valid`, `scanned_at`; `last_valid` is dropped, since nothing diffs against a previous template any more). A new `kits` table has the same shape. Both are indexes of the folders, rescanned the way templates are today. **The files are the truth.**
- `agent_project_grants` is dropped.
- `factory_settings.settings` gains `defaultModel`, `defaultEffort`, `defaultRuntime` (`docker`), `defaultImage` (initially `FACTORY_DEFAULT_IMAGE`) and `defaultCredential` (a credential name, or unset).
- **Config read model.** "Who uses secret x / credential y / project z / kit k / profile p" is answered by reading every non-terminated agent's `agent.yaml` (§14) and the kits' and profiles' indexes. The builder may add an in-memory cache invalidated on every config write and rescan, but no DB column duplicates a config fact.

Reset step for the PR that lands this: drop the database and delete `FACTORY_HOME/agents` and `FACTORY_HOME/templates`. Or recreates agents, kits and profiles by hand.

## 6. Secrets

- **Shape.** A secret has a display name ("Personal GitHub token"), a key (`personal-github-token`) and a write-only value. The Secrets page lists display name, key, updated and used by (kits, profiles and agents, by name).
- **Assignment.** Kits, profiles and agents assign secrets as `secrets: { ENV_NAME: key }`. The env name is always explicit and never derived from the key.
- **Validation at every write** (UI, REST, org tools): each env name passes the env-name rules (§7.4), and each key must name an existing secret ("No such secret.", shown at the entry's path). Validation messages are constants and never echo a key or an env name, because a pasted token could stand in either place (I2 §7.2 rule).
- **Keys are permanent** (Or, §18a). The display name is freely editable and changes nothing an agent sees. A typo in a key is fixed by creating a new secret, reassigning it where it's used, and deleting the old one. There's no reference-rewrite mechanism anywhere in this initiative.
- **Rotate** (new value): restart every live agent whose effective env includes the key, as today.
- **Delete**: allowed even while in use (revoking a leaked value must be possible). The confirm lists the users, they restart, and their next start fails closed with "Secret for GH_TOKEN isn't set. Add it in Settings → Secrets." until it's fixed. Start messages name the **env var**, never the key, and only when it matches the strict form `^[A-Z_][A-Z0-9_]{0,63}$`; otherwise they use the constant "A secret entry in this agent's config is invalid." So no hand-edited token reaches events or the Inbox (CTO). References in files stay, and Configure marks them missing.
- **Missing key at start** fails the start, as today, with the message rule above. A value is never logged and never returned by any API or tool.

## 7. Effective config: two chains, plus harness settings

### 7.1 Run settings: factory defaults → the agent

| Setting | Factory default | Live? |
|---|---|---|
| model, effort, image, warm window | Settings → Factory | yes: an agent that doesn't set it follows the current default at its next start |
| credential | Settings → Factory "Default credential" | yes |
| runtime | Settings → Factory "Default runtime" (docker) | **no**: the default applies only at creation and is written into `agent.yaml`, so a default change never flips a running agent's sandbox. It's the one named exception. **A human may change one agent's runtime afterwards** (Or, 2026-11-29); agents never can (§7.1a) |

- A key in `agent.yaml` wins over the default, and leaving it out inherits.
- **Credential resolution at create:** the explicit pick, else the factory default, else the only credential if exactly one exists, else refuse: "Set a default credential in Settings → Factory, or pick one."
- **The default credential is "in use".** Deleting or clearing it is refused while any agent relies on it (ADR 0010). The refusal lists those agents, archived ones marked, as today's `archivedUsedBy`.
- Kits never hold run settings (ADR 0034).

### 7.1a Changing an agent's runtime (Or, 2026-11-29)

- **Who**: humans only, by editing `runtime` in `agent.yaml` (the Configure Runtime control or the raw tab). For an agent actor the validator refuses any change: "Only a human can change the runtime." This is I7's frozen field, so there's no docker → local escape. Local is offered only when the factory allows the local runtime.
- **Effect**: a runtime change is a change to effective config, so the one restart rule applies (§8.3). The agent restarts when idle, never mid-turn, and comes back on `--resume` of the **same session**: the workspace and `.claude-config/` are at the same host path under both runtimes. The change notice says "runtime: docker → local".
- **Cleanup** of the old process uses the runtime it **started** with (from the journal), never the file (PR 1 Task 10b).
- **Spawned agents** of a lead whose runtime changes keep theirs. The spawn-time refusals (no local child from a docker spawner) apply only at spawn.
- A spawned agent's runtime can't be changed (its config is read-only).
- `permission_mode` is not a run setting. It's a permission, on the profile or agent only, defaulting to `auto` (§7.3).

### 7.2 Capabilities: `default` kit → kits in order → the agent's own

The layers, in order, are `kits/default`, then each kit in the agent's `kits:` list, then the agent's own config (`agent.yaml`, `mcp.json`, `skills/`). **One rule for every key: the last layer that defines a key wins. Nothing is ever removed, and layers only add or override.**

| Capability | Key | Value |
|---|---|---|
| Env and secrets | env name | a literal (`env:`) or a secret key (`secrets:`): **one namespace** |
| MCP servers | server name | the whole server entry (no deep merge) |
| Skills | skill name | a Library skill (listed by name) or a bundled folder (`skills/<name>/`): **one namespace** |
| Projects | project name | a grant (the union, since the key is the value) |

- **Collision** = a key defined by more than one layer. The winner is the last layer, and every loser is recorded. Collisions are legal and shown (§13.3), never refused. This holds across sources: a later kit's literal `GH_TOKEN` overrides an earlier kit's secret `GH_TOKEN`, and a later bundled `gh` overrides an earlier Library `gh`, and the reverse.
- **Inside one layer** a key may be defined once. The same env name under both `env:` and `secrets:` is an error. So is the same skill both listed and bundled. The message is the constant "Already set here: pick one." at the entry's path, never echoing the name.
- No removal or masking. To not have something, don't carry the kit, or split it. The `default` kit's entries can be overridden, never removed.
- `kits:` may not name `default` (it's implicit) or the same kit twice. A kit that doesn't exist is an error at write and fails the start.
- The result is an **effective config with sources**: for each key, the value, the source layer and the overridden layers. One function, `resolveCapabilities(layers)`, owns the rule. Configure, `get_agent`, the start and `spawn_agent`'s listing all read it.

### 7.3 Permission rules and harness settings: the agent's own

`settings.json` (Claude Code's `permissions`, `autoMode`, hooks, …) and `permission_mode` live only on the profile and agent (ADR 0039). They're never in a kit and never in a chain.

- `settings.json` may not set `env`. Env has one home, `env:`/`secrets:` in the yaml. It may not set `permissions.defaultMode` either (as today).
- A spawned agent's permissions are exactly its profile's: no deny union and no stricter mode (T-8 §9.3).
- Deny and ask rules, `soft_deny` and `hard_deny` entries can be removed only by a human (ADR 0025). That's enforced at the shared validator by diffing old against new (§10.2), so a raw `settings.json` write can't bypass it.

### 7.4 Env names

One module owns the env-name rules, with two tiers:

1. **Reserved for everyone**: the factory-owned names (`isFactoryEnvName`: `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY`, git identity, `DISABLE_*UPDATE*`, `OPEN_FACTORY_*`), process-critical names (`PATH`, `HOME`, `USER`, `SHELL`, `TMPDIR`, `LD_*`, `DYLD_*`) and the `ENV_NAME` syntax. Refused in `env:`, `secrets:` and MCP server `env`, whoever writes.
2. **Refused for agent actors**: today's `AGENT_REFUSED_ENV` (proxies, TLS, loaders such as `NODE_OPTIONS`, `ANTHROPIC_*`, `CLAUDE_CODE_*`, `*_HELPER`) and `${X}` references to them. A human may still set `HTTPS_PROXY` or a Claude Code tuning variable (`CLAUDE_CODE_MAX_OUTPUT_TOKENS`) in a kit or agent, as they can in `settings.json` today. (Tech-lead call: a single list for everyone would take those away from humans.)

`isReservedSecretName`, `isFactoryEnvName` and `isRefusedEnv` merge into this one module.

### 7.5 What a start does

`ConfigResolver.effective(agent)` reads `config/`, the kits and the factory defaults, and returns the run settings, the capabilities with their sources, the settings document and the persona. Any error (an invalid file, a missing kit, secret or Library skill) fails the start with a message naming where to fix it ("Kit github has errors. Fix it in Kits.", "The configuration of @dev is invalid. Fix it in Configure."). `Workspace.prepare` then writes, under `workspace/.claude-config/`, the generated `settings.json` (the agent's `settings.json`, exactly), the generated context (`CLAUDE.md`, with the persona rendered from `config/AGENTS.md`), `.mcp.json` from the effective MCP servers, and the `.claude/skills/` links. Secrets and env go to the process env only. Everything generated is rewritten at every start, as today.

## 8. Agent config lifecycle

### 8.1 Create (fast)

`POST /api/agents { handle, reports_to, profile?, runtime?, display_name?, description?, credential?, kits?, may_spawn?, projects?, manage_org? }`

- Required: `handle` and `reports_to`. `display_name` defaults to the handle. `runtime` is resolved as: explicit, else the profile's, else the factory default. Afterwards only a human can change it (§7.1a). The Create sheet shows a Runtime choice under More only when the factory allows local.
- Without a profile: `config/agent.yaml` holds `runtime: <factory default>` plus whatever fields were given. There's no persona, and `workspace/AGENTS.md` is created empty.
- With `profile`: the profile folder is **copied** into `config/` (`profile.yaml` → `agent.yaml`, minus `description`, plus `runtime` resolved). `files/` goes into `workspace/`. The profile's description becomes the agent's description unless one is given. Explicit fields override the copied ones.
- `manage_org` is human-only (as today). Creating a local-runtime agent is human-only (I7).

### 8.2 Save as profile

`POST /api/profiles { name, from_agent: <ref>, description }` copies `config/` into `profiles/<name>/`. It drops `credential`, `projects` and `may_spawn`, keeps `runtime` as the profile's runtime (which a create from the profile still resolves at creation), copies `config/avatar.svg`, and never copies the workspace or its notes. The description is required. The dialog prefills the agent's description and refuses a multi-line one.

### 8.3 Edit

- **UI/REST**: one atomic `PUT /api/agents/:ref/configure` with the changed files and identity (see below and §13.3a), which both the structured form (§13.3) and the raw tabs save through.
- **Concurrency**: every write carries the hash it read. A stale hash is rejected with "This configuration changed since you opened it. Reload to see the change." Nothing is merged.
- **Restarts — one rule**: any change to a live agent's effective config (its own files, a kit it carries, the `default` kit, a secret it uses rotated or deleted, a factory default it inherits) requests a restart when idle, with the passive change notice listing what changed (today's `describeChanges` lines, rebuilt on effective-config snapshots). A display-name change changes nothing effective and restarts nobody.
- **A config-change restart never interrupts work** (Or, §18a). The restart is requested and waits until the agent is idle: not mid-turn, and not while it has background work running (background shell tasks, subagents, a pending scheduled wake it's handling). A busy agent restarts when it next goes idle, and it's never killed to apply config. The restart keeps the session: the agent comes back on `--resume` of the same session, with the change notice delivered as its next input. If anything does force a restart mid-turn (crash recovery, an OOM restart, a human's "Restart now"), the agent likewise resumes its session rather than starting fresh. This is today's `requestRestart({ changes, wake })` contract. The builder must confirm that "idle" covers background work, and close the gap if it doesn't.
- **A cut-off turn is always resumed** (CTO spike, `docs/superpowers/reports/2026-11-29-claude-code-mid-turn-durability.md`). Resuming a session keeps its context, but Claude Code doesn't continue a cut-off turn by itself. So every stop path (a human's Restart now, crash, OOM, shutdown) records whether a turn was open. When one was, the next start wakes the agent with one fixed notice: "You were restarted mid-turn; your last turn was cut off. Before repeating any action, check whether it already took effect, then continue." Stops send SIGTERM first and still reap descendants, because a SIGKILLed tool child can survive and finish on its own.
- "Idle" means no open turn, nothing in flight, no non-ambient background task and no owed notification. Ambient tasks (monitors) don't block a restart, as today.
- **REST** saves a page-form draft as one atomic `PUT /api/agents/:ref/configure { identity?: { …, version }, files?: { name: { content, baseHash } } }` (§13.3a). Every file is checked and written, or none are. There is no `PUT /api/agents/:ref/config`. The org tool still writes one file at a time.

### 8.4 Persona and notes

- The persona is `config/AGENTS.md`, edited by humans and manage_org agents. At each start it's rendered into the generated context under a "Your role" heading. The agent can't change it.
- `workspace/AGENTS.md` is the agent's own **notes** file. Claude Code loads it natively, the agent owns it, and it's never copied into a profile. The generated context's workspace line becomes: "Keep notes you want to carry forward in AGENTS.md in your working directory; your role above is set by your managers." Nowhere in the UI or the docs is the workspace file called the persona.
- Reset persona (I2 §9) is deleted: there's no template to reset from.

### 8.5 Archive, unarchive, delete

Unchanged in behaviour. `config/` and `workspace/` stay with an archived agent, and a terminated spawned agent's `agents/<ref>/` is reaped as today.

## 9. Spawning

- **`may_spawn`** is on the agent only, in `agent.yaml`, and empty by default (ADR 0036). It's set at creation or later, by a human or a manage_org agent, and a manage_org agent may set its own. Spawned agents never hold the spawn tools (depth one, ADR 0006). `maySpawn(agent)` = a live persistent agent with a non-empty `may_spawn`.
- **`spawn_agent`**: the `profile` enum is the agent's `may_spawn` names that exist and are valid. The description lists one line per profile, sorted by name (stable for the prompt cache), with whitespace collapsed:
  `- designer: Reviews UI and UX against DESIGN.md. Skills: figma, frontend-design. Kits: design`
  Skills are the profile's effective skills (own Library, own bundled, its kits'; the `default` kit excluded), and kits are its `kits:`. Env and secret names are never listed.
- **What a spawned agent gets**:

| | From |
|---|---|
| persona, `settings.json`, `mcp.json`, skills, env, model, effort, image, warm window | the profile, **copied** into `config/` at spawn |
| kits | the profile's `kits:`, copied; **live**, like any agent's |
| secrets | **the profile's, in full**: its own `secrets:` and its kits' (and the `default` kit's), even when the spawner lacks them. The spawn permission is the grant (ADR 0037, widened to the profile's own secrets) |
| projects | **exactly the spawner's effective projects**. The profile's kit projects are not applied, and the spawn result notes them ("Not passed on: projects acme-web."). Only secrets cross the spawn boundary |
| credential | the profile's, else a same-harness spawner's (live), else refused (T-8 §9.4) |
| runtime | the profile's (default: the factory default). Refusals as today: a local profile from a Docker spawner, local when the factory doesn't allow it |
| permission mode | the profile's, exactly (T-8 §9.3) |
| deny rules | the profile's, exactly (T-8 §9.3) |

- The spawned agent's projects follow its spawner live at each start (today's behaviour), so its `agent.yaml` holds no `projects`. Its credential is the profile's, copied into its `agent.yaml` at spawn; when the profile names none, the resolver reads a same-harness spawner's credential live (T-8 §9.4). A child with its own credential counts as a user of it (delete is refused, rotation restarts the child); one without follows its spawner's.
- `inheritFrom` loses its secret intersection and its `dropped.secrets`. It keeps the runtime and mode refusals and the project note (no deny union, T-8 §9.3).

## 10. Who can edit what: security boundaries

### 10.1 Actors

| Action | Human | manage_org agent | Other agent |
|---|---|---|---|
| Create, edit or delete profiles and kits; edit `default` | ✓ | ✓ | ✗ |
| Assign kits, set `may_spawn`, write any agent's config | ✓ | ✓ (its own too) | ✗ (not even its own) |
| Create secrets, edit display names, replace values or delete; read values | ✓ (values write-only) | ✗ | ✗ |
| Assign existing secret keys in kits, profiles and agents | ✓ | ✓ | ✗ |
| Set or clear `manage_org` | ✓ | ✗ | ✗ |
| Remove deny, ask, soft_deny or hard_deny entries | ✓ | ✗ | ✗ |
| Pick `runtime` at creation; change it afterwards (§7.1a) | ✓ | docker only at creation; never changes it | ✗ |
| Change `image` or `permission_mode` (I7 frozen fields) | ✓ | ✗ | ✗ |
| Touch a local-runtime agent or profile, or add a local profile to `may_spawn` | ✓ | ✗ | ✗ |
| Write a kit carried by any local-runtime agent (non-terminated, archived included) or local profile, `default` included once one exists | ✓ | ✗ | ✗ |
| Factory defaults, the default credential | ✓ | ✗ | ✗ |

### 10.2 One validator

Every write (web form, raw file editor, REST, org tool) of a profile, kit or agent file goes through **one** `validateConfigWrite({ target, before, after, actor })`:

1. It parses and runs the schema (§5.2–5.4).
2. It runs the in-layer duplicate rules (§7.2) and the env-name tier 1 rules (§7.4).
3. It checks references: kits, secret keys, projects and `may_spawn` profiles exist, and the projects are registered.
4. When `actor.kind === "agent"`, it runs the I7 agent policy against `before`/`after`, kept whole:
   - **rule 1, the allow-list** (`AGENT_EDITABLE`): an agent may change only the listed keys. Everything else must stay canonically equal: for example, it can't add `hooks`, `apiKeyHelper` or `statusLine`. The lists carry over: `settings.json` keeps `permissions.allow/ask/deny`, `autoMode.environment/soft_deny/hard_deny` (`env.*` is gone, §7.3), `mcp.json` keeps `mcpServers.*`, and every yaml key except the frozen ones is editable;
   - the frozen fields (`image`, `permission_mode`);
   - the add-only deny lists (the diff);
   - env tier 2;
   - the local-runtime rules (rule 7, extended to kits: §10.1);
   - the plugin rules where they still apply.
5. Then it writes atomically under the target's lock.

An issue refuses the whole write. Hand edits on the host aren't validated at write: they're validated when read (scan or start) and shown as issues. **Hand edits don't request restarts** (tech-lead call, proxy agreed). They take effect at the agent's next start. Configure stays honest: the runtime already keeps the effective config the process started with (`started`), so when the current effective config differs, Configure shows "Changes apply at next start" with a Restart button. Nothing new is stored. Restarts with a change notice come only from writes through the factory, which hold both `before` and `after`. Keeping today's restart-on-hand-edit would need a stored "before" snapshot of every config, which is a second source of truth.

### 10.3 What's mounted

A Docker agent gets `workspace/` (rw), its granted projects (rw), the Library skill folders and the effective bundled skill folders (ro: a kit's or the agent's `config/skills/<name>`, each checked by exact `realpath` as template skills are today), and the CLI bundle (ro). Never `config/`, `kits/`, `profiles/` or `state/`. `checkMounts` gains these as forbidden roots. **A local-runtime agent runs unsandboxed and could edit any file under `FACTORY_HOME`: true today and unchanged, documented as an accepted limitation.**

### 10.3a Kits and the local runtime

A kit's `mcp.json` server or bundled skill is an unsandboxed host command on a local-runtime agent. So I7 rule 7 extends to kits: an agent actor can't write a kit carried by any local-runtime agent (non-terminated, archived included) or local profile. The refusal reads "Kit x is carried by local-runtime agent @y; only a human can change it." It lives in the same `touchesLocalRuntime` predicate every write service calls. Accepted consequence, confirmed by Or (§18a): in a factory with a local agent, `default` is human-only. **For now**: a narrower rule (e.g. allowing agent writes to the parts that can't run code) is a possible later relaxation (§20). Env tier 1 always includes the names the factory injects (credential, config dir, `OPEN_FACTORY_*`), so no kit can replace an agent's credential.

### 10.4 Why manage_org can't be minted

It's not a key in any file (§5.5), so no config write can grant it, and only a human sets the DB flag. Spawn permission grants secrets, never manage_org: a spawned agent is never manage_org.

## 11. Org tools (manage_org only)

| Before | After |
|---|---|
| `list_templates`, `get_template` | `list_profiles` (name, description, kits, valid), `get_profile` (files with hashes, issues, effective capabilities with sources) |
| `create_template { name, display_name, description, from? }` | `create_profile { name, description, from?: profile name \| from_agent?: agent }` (from an agent is Save as profile) |
| `write_template_file` | `write_profile_file { name, file, content, base_hash }` |
| — | `delete_profile` (refused while any `may_spawn` names it). No rename: the name is permanent, and `display_name` is edited in `profile.yaml` |
| — | `list_kits`, `get_kit`, `create_kit { name, description, from? }`, `write_kit_file`, `delete_kit` (refused while carried; never `default`). No rename (`display_name` in `kit.yaml`) |
| `create_agent { template, …, config }` | `create_agent { handle, reports_to, profile?, display_name?, description?, credential?, kits?, may_spawn?, projects? }` |
| `get_agent` (overlay + hash + effective) | `get_agent`: identity, config files with hashes, effective config with a source per value and the collisions (secret keys, never values) |
| `update_agent { …, credential, projects, config, base_hash }` | `update_agent { target, display_name?, description?, reports_to? }`: identity only |
| — | `write_agent_file { target, file, content, base_hash }`: the only way to change config, kits and may_spawn included |
| `list_org_resources` | `list_org_resources`: credentials (name, kind, which is the default), secrets (display name, key, used-by count), projects (name). Never values or paths |

`file` is one of `agent.yaml`/`profile.yaml`/`kit.yaml`, `AGENTS.md`, `settings.json` or `mcp.json`, according to the target. Bundled skill folders are written only by humans in this initiative (as template `skills/` are today). All write tools share §10.2, and the per-kind names make the rename visible. Tool descriptions say plainly that assigning a secret grants its value to that agent, as I7 does today.

## 12. REST API

The resource shape mirrors the tools: `/api/profiles[/:name[/files/:file]]`, `/api/kits[/:name]` with `PUT /api/kits/:name/files { files: { [file]: { content, baseHash } } }` (one request writes every changed kit file, all or none), `/api/agents/:ref/config` (GET only: files + hashes + the effective view with sources + the identity and its version) with `PUT /api/agents/:ref/configure` (Configure's one save, §13.3a; it returns the saved identity's new values and version), `/api/secrets` (keyed by `key`; `PATCH` for the display name only; `PUT …/value` to rotate) and `/api/settings/factory` (+ defaults). `/api/templates/*` and the overlay routes are deleted.

## 13. UI

Reviewed by the designer against DESIGN.md (2026-11-28), and folded in here. The text sketches give the structure, not the pixels. The DESIGN.md amendments are in §16.

### 13.0 Shared patterns

- **Configuration is a page form** (DESIGN "Page forms"). Configure, the profile editor, the kit editor and Settings → Factory each keep one draft per file. Every row, kit-list and run-setting edit is a draft change. The footer is Discard / Save changes. Leaving with a dirty draft asks first. Above the footer, an outcome line states the consequence before Save:
  - Configure: "Restarts @dev when idle." when the agent is live, "Applies at next start." when it isn't.
  - Kit editor: "Reaches 4 agents; they restart when idle. 2 profiles use it (no restart)." For `default`: "Reaches all 14 agents." That's a plain note, not a confirm dialog.
  - Settings → Factory: "Restarts 6 agents when idle." (the agents that inherit the changed setting).
  - A kit reorder adds "Reordering changes 1 value: GH_TOKEN."
  Each editor has a Configuration tab first, then mono file tabs (`agent.yaml`/`profile.yaml`/`kit.yaml`, `AGENTS.md`, `settings.json`, `mcp.json`), shown as a Select below 40rem. The raw tabs use the hash guard (§8.3).
- **Row anatomy** (capability rows everywhere). Rows are two lines, `min-h-8` (40px on touch), and values wrap and never truncate.
  - Line 1: the key in mono (env name, server name, skill name, project), then the value in Geist. A secret shows its display name, then its key in mono muted. A literal shows its value.
  - Line 2, muted 13px: the **source**, e.g. "kit acme", with the kit name in mono and linked to the kit. At ≥md, line 2 moves to a right-hand column. Below md and at 200% text it stays under the value.
  - Plain text, no chips. Kit sections never show a source line, because every row is "this kit".
- **Collisions are information, not warnings.** The winner's line 2 reads "kit acme · overrides kit github ▸", or "overrides 2 kits ▸". The disclosure (one chevron, rotating only on its own click, content not animated) lists each overridden layer and its value on one line each ("kit github · secret personal-token"), showing literals and secret keys, never values. When a literal overrides a secret, the line says "was a secret". Colour: none (no ochre, no crimson). Accessible name: "GH_TOKEN, from kit acme, overrides kit github". The spec prose calls this the value's **source**, a different word from DESIGN's "provenance", which means fetched from outside.
- **Missing references** are the only crimson rows: alert icon plus words, e.g. "Secret for GH_TOKEN isn't set · Add it" (≤40 characters; the long form goes on line 2). The fix link opens Settings → Secrets, or the inline create for a human.
- **MCP server rows** are third-party code (DESIGN "Untrusted text"). They carry a "Runs code" label, then the command in full: mono, pre-wrap, bidi-isolated, never truncated. Editing a server stays the existing Dialog.
- **Skills** carry a "Library" or "bundled" text badge.
- **The `ENV: key` row** (Add secret in Configure, profile and kit):
  - Env name (mono): typed, never silently derived. An uppercased key may be pre-filled as editable typed text.
  - Secret: a Combobox, with the display name first and the key in mono as the second line.
  - A note slot. When the name exists in a lower layer, it shows the muted non-error note "Overrides kit github.".
  - For a human, an inline "New secret" disclosure under the Secret field (DESIGN prerequisite rule). A manage_org agent never sees it.
  Errors, each ≤40 characters: "Reserved by the factory." (tier 1), "Use A–Z, 0–9 and _." (syntax), "Already set here: pick one." (in-layer duplicate). Tier 2 messages are for agent actors only.
- **Refused deletes** never use a disabled button. Delete opens a Dialog listing the blockers with links (capped at 8 with Show all, archived ones marked "(archived)"), with Close only. A permitted delete is an ordinary destructive confirm that names what's lost.
- **Empty states** are one muted line plus the primary action, with no illustrations.

### 13.1 Create agent (sheet; a bottom drawer below md)

```
New agent
  Handle        [ dev            ]              ← focus here; "Handle taken." on blur
  Manager       [ You (Or · @orlevi) ▾ ]        ← or the agent whose row's + was pressed
  From profile  [ none ▾ ]   None: a blank agent. Add its role in Configure.
  ▸ More options   Docker · Factory default credential · default kit · spawning off
      Display name  [ dev ]                     (derived from the handle)
      Description   [                    ]
      Runtime       Docker | Local              (only when the factory allows local; humans only)
      Credential    [ Factory default (team-max) ▾ ]   ▸ New credential
      Kits          1 default (always first) · [Add]
      May spawn     Off · Allow profiles…
      Projects      [Add]
      ☐ Can manage the org                      (absent for agent actors, not disabled)
                                          [ Create @dev ]
```

- Only Handle and Manager are required. Enter submits.
- The handle comes first and the display name is derived. This is DESIGN amendment A1, since the handle is the only name the form asks for.
- From profile is a Combobox, with each profile's description as the option's second line. It's hidden entirely when no profiles exist.
- Picking a profile fills More (description, kits) and updates the collapsed summary ("+ github, design"). Every field stays editable.
- **More opens itself** when a field inside it needs attention. The fast path's one real failure, no usable credential, appears on the Credential field ("Pick a credential.", with the long form beneath). The field offers inline credential creation for humans.
- After Create, the new row arrives in the sidebar with the arrival tint, with no toast when the row is visible. When it isn't (a closed drawer below md, a collapsed manager, the icon rail), a toast "Created @dev" with Open.
- Persona, MCP, skills and settings are edited on Configure.

### 13.2 Settings → Factory: defaults

There's a new "Defaults for agents" group: Model, Effort, Runtime, Image and Default credential.

- Runtime offers Local only when the factory allows it. Its note reads "Applies to new agents only." because runtime is the one non-live default.
- Each field's note shows "Used by N agents" (the agents inheriting it).
- Clearing or deleting the default credential while it's relied on is refused. The field note reads "In use by 3 agents." and the list appears in place, with archived agents marked.
- The page-form footer states the restart count (§13.0).

### 13.3 Configure (agent)

```
@dev · Configure                                [Save as profile]
  Restarting when idle.  ▸ What changed           ← or: "Changes apply at next start · Restart"
Run settings
  Model        claude-opus-5-5   Factory default            Override
  Effort       high              Set here                   Use default
  Credential   team-max          Factory default            Override
  Runtime      Docker                                     Change (humans)
Kits   Later kits override earlier ones.                    Add
  1 🔒 default           Always first
  2    github            ↑ ↓ ⋯
  3    acme              ↑ ↓ ⋯
Environment and secrets · 6 · 1 overridden
  This agent · 2                                            Add env · Add secret
    LOG_LEVEL   debug
    GH_TOKEN    Acme bot token  acme-bot-token   this agent · overrides kit github ▸
  From kits · 4
    SENTRY_DSN  Sentry DSN  sentry-dsn           default kit
    …
MCP servers · Skills · Projects       (same two groups)
Permissions and harness settings      (settings.json form)
Persona                               (config/AGENTS.md editor)
Spawning   Off                                              Allow profiles…
───────────────────────────────────────────────────────────
Restarts @dev when idle.                      Discard   Save changes
```

- **Run settings.** An inherited row shows the current default value and "Factory default", linked to Settings with `?default=model` (deep-link arrival tint), plus a ghost "Override". An overridden row shows "Set here" and "Use default". Runtime shows its value. For a human there's a ghost "Change" that opens a Docker | Local choice (Local only when the factory allows it), saved through the page form with the footer "Restarts @dev when idle.". For an agent actor it's read-only.
- **Kits** are a numbered ordered list with no drag in v1.
  - `default` is row 1, with a lock icon and "Always first", and has no move and no Remove.
  - Every other row has ghost Move up / Move down (40px targets, with labels), and the same items plus Remove sit in its ⋯ menu.
  - A move is a draft change, applied instantly with no animation. Focus follows the row, and a polite announcement reads "github is now 3 of 3".
  - Add opens the Multi-pick Combobox. Kits already carried show as Added, and the footer note reads "default is always included". With no kits besides default, Add reads "Create a kit".
- **Capability sections** (Environment and secrets, MCP servers, Skills, Projects) each show the one effective list in two groups, each labelled once with a count:
  - **This agent · n** comes first: editable, with the add row, never collapsed. An agent value that overrides a kit lives here and carries "overrides kit x". The losing kit value is not listed as its own row; it's in the disclosure.
  - **From kits · n**: read-only, full contrast, in layer order (default, then kits as listed) and then by name, collapsed past 8 with Show all. When one kit overrides another, only the winner is listed, with its "overrides…" line.
  - The section label carries the totals once: "Environment and secrets · 6 · 1 overridden".
  - Each kit row's ⋯ menu offers "Override in this agent", which adds a prefilled own row (last wins), and "Edit kit" (humans, or manage_org agents in the agent UI). "Edit kit" navigates to `/kits/github?env=GH_TOKEN`, and the dirty-leave prompt applies. The menu becomes a bottom drawer below md.
- **Status line.** Directly under the header, in the note-slot style and announced politely, never repeated per section:
  - after a factory write, "Restarting when idle." (passive);
  - after a hand edit on the host, "Changes apply at next start" with a Restart button.
  Both carry the `describeChanges` lines behind "What changed".
- **Spawning.** Empty reads "Off" with "Allow profiles…". The picker is a Multi-pick Combobox of valid profiles, each with its description as the second line. Picking one shows the consent note "Spawned agents get designer's secrets: FIGMA_TOKEN (and its kits')." Local profiles aren't offered to agent actors, and the note says why. A deleted or invalid profile in the list shows as a red row ("Profile x is missing") and is never auto-removed.
- **Persona** edits `config/AGENTS.md`. The workspace notes aren't shown.
- A spawned agent's Configure is read-only, as today. No IDs or hashes appear anywhere.

### 13.3a One Configure page: Edit agent merged in (T-5, PR "4b configure")

Or approved this on 2026-11-29: **one page configures an agent, and the Edit agent sheet is deleted.** Two screens with names that sound alike (Edit agent for DB fields, Configure for files) both held model and effort, and identity saves restarted the agent anyway.

- **Sections, in order:**
  1. **Identity**: display name, "Handle @dev · Change" (the rename flow moves here), description (help: "How others see it. Its instructions are in Persona."), manager, colour.
  2. Run settings
  3. Kits
  4. Environment and secrets
  5. MCP servers
  6. Skills
  7. Projects
  8. **Permissions**: "Can manage the org" first (humans only, as today), then the `settings.json` form.
  9. Persona
  10. Spawning

  Identity has no file. It's in the form only, never in the raw file tabs.
- **One draft, one footer.** The outcome line is computed from the whole draft:
  - colour only → "Saves without a restart.";
  - anything else → "Restarts @dev when idle.", or "Restarts @dev and 2 running reports when idle." (singular "and 1 running report") when the display name, description, manager **or handle** changes, because the reports' context names their manager by handle (proxy, certainty 3; if this proves costly, restarting only the agent itself is acceptable). A **handle rename** restarts too, because the generated context opens with `You are <@ref|handle>` (proxy Q3; this overrides the designer's restart-free proposal). Routes key on the ref, so a rename never breaks the URL. So does a **"Can manage the org"** change, because its tools and context change;
  - the agent isn't running → "Applies at next start."
- **One request.** `PUT /api/agents/:ref/configure { identity?: { …, version }, files?: { … } }`:
  1. Validate everything (the identity rules, `validateConfigWrite`, the file base hashes, and the **identity version**: a hash of the identity fields, not `updated_at`, which changes on every activity. A stale version gets the same "This configuration changed since you opened it. Reload to see the change.").
  2. Write the files (atomic multi-file).
  3. Write the identity row.
  Step 1 runs under the config lock and covers every failure that can be designed for: schemas, file base hashes, the identity version, and **the handle being free**. After it, only a genuine DB error can cause a partial save. When that happens:
  - The saved part becomes the page's clean baseline, and only the failed part stays dirty.
  - The outcome line reads "Configuration saved; identity not saved. Try again." (always this copy; the cause is logged on the server, never shown). The reverse can't occur with files-then-identity ordering.
  - The change event, the notice and the restart request reflect only what actually saved. Identity-only saves emit the existing identity events and notices (rename, manager change), not `config_changed`.
  - The `update_agent` org tool writes identity through this same path (one validator, one restart set).
  The server refuses configure writes to archived agents: "Unarchive @x to change it."
  `PUT /api/agents/:ref/config` and `PATCH /api/agents/:ref` no longer exist; the route is `PUT /api/agents/:ref/configure`. `GET /api/agents/:ref/config` has top-level `identity: {values, version}` and `spawnedFrom`, and the configure response carries the new identity version.
  A handle conflict at save sets the Handle field error ("Handle taken.") and moves focus there, rather than only the outcome line.
- **Handle rename** is part of the one Save. "Handle @dev · Change" opens an inline input, not a dialog. It validates on blur ("Handle taken.", "Use a–z, 0–9 and -."). While changed, it reads "Handle @builder · was @dev", counts as dirty, and Discard restores it.
  After the save, the page's status region reads "@dev is now @builder · Undo". There's no toast, because the page is still there. The line stays until the next edit or until you leave. Undo reverts only the handle, as its own write, and can fail (shown on that line) if @dev was taken in the meantime.
  The status region is one polite live region. The rename line comes first, then the restart state ("Restarting when idle." / "Changes apply at next start" + Restart).
- **Can manage the org** is a DB flag with its own entry in the draft diff, behind the same footer. A one-line help under it reads "Gives @dev the org tools: create and configure agents, kits and profiles." It is absent, not disabled, for agent actors, and shown as static On/Off on read-only pages.
- **Colour** reads "Colour isn't offered" when the agent has an `avatar.svg` (DESIGN "Agent identity"). A spawned agent's colour is Auto, shown read-only.
- **In-page jump.** The ten sections get the Settings sub-nav pattern: a 180px list from md, and a Select above the content below 40rem. `?section=` deep links land there with the DESIGN "Rows" arrival (scroll to centre, focus, a 6% tint for 2s).
- **Raw tab note.** The `agent.yaml` tab shows one muted line: "Identity is edited on the Configuration tab."
- **Naming** (designer's split, PR 1 Task 28): entry points use the verb **Configure**, and the page h1, the document title "Configuration · @dev" and the first tab use the noun **Configuration**. "Edit" is no longer used as a word for agents. "Your account" and "Edit kit" stay.
- **Entry points:**
  - the agent menu's Edit and Configure become one item, "Configure";
  - agent details' "Edit agent" button becomes "Configure", and the name and manager rows link to `?section=identity`;
  - the session header gets a Configure button;
  - the command palette has "Configure @dev";
  - every link that opened Edit agent (the `settings/shared.tsx` handle links, `timeline-row`, …) goes to Configure at the right section.
- **Read-only states:**
  - **Spawned**: the whole page is read-only, with one line: "Spawned by @cto from profile designer. Its settings are fixed." The agent menu now shows Configure for spawned agents.
  - **Archived**: read-only, with "Unarchive to change it" in the header status line.
  - In every read-only state, the footer is hidden.
  - **Terminated**: there's no entry point. A direct URL shows "@dev was terminated. Its configuration is gone." with a link to the session.
- **Deleted:** `edit-agent-sheet.tsx`, its sheet-store kind, its tests, and every code path that opens it (ADR 0028). Identity field parts (handle, display name, description, manager, colour) become shared components, which PR 5's Create reuses.
- **DESIGN.md (done in PR 4b; the row of the sidebar is also active on the agent's Configuration page):** the sheets-vs-pages rule ("Create and identity edits stay sheets") becomes "Create stays a sheet; an agent's identity is edited on Configure." The "Overlays" exception names Configuration pages for agents, profiles and kits only. Every "Edit agent" mention goes (e.g. "Edit agent → Colour" becomes "Configure → Identity → Colour").
- **Done when:**
  - no Edit agent sheet exists, and no code path opens it;
  - every identity field and manage_org is edited on Configure, and the outcome line is right for colour-only, identity, config and not-running;
  - spawned and archived agents see Configure read-only, and terminated agents get the terminated state;
  - tests cover the outcome line, the read-only states, the entry points, the stale identity version and the partial-failure message.

### 13.4 Save as profile

An outline "Save as profile" in the Configure header (below a 40rem header it moves, with the Chat and Session links, into one ⋯, the row's last item: Chat, Session, Save as profile) opens a right sheet:

- Name: typed as a display name, with the derived folder name shown beneath as a mono line with Change and the help "Can't be changed later."
- Description: prefilled from the agent, one line, required.
- A "What's saved" note: "Saved: persona, settings, MCP, skills, env, secrets, kits. Not saved: credential, projects, spawning, notes." Then a **consent line** listing the secret env names the profile will carry ("Carries secrets: FIGMA_TOKEN, GH_TOKEN"), never values, because spawning the profile grants them.

On success a toast offers "View profile".

### 13.5 Profiles (top-level nav)

- **List** columns:
  - display name, with the permanent name in mono beneath;
  - description, clamped to two lines (wraps at 200% text);
  - kits;
  - issues ("2 issues" in text, never colour alone; a missing description is an issue);
  - "may spawn it", as a count ("3 agents") that opens a peek.
  Below md each row stacks. The empty state is "No profiles yet." plus New profile.
- **New profile** is a normal sheet (no longer stacked, because a profile isn't a prerequisite for an agent): a display name with the derived folder-name line (Change; "Can't be changed later."), required description, and Copy from (a profile or nothing).
- **The editor** is a page, with the same form as Configure in **profile mode**:
  - The **description** comes first: a single-line input, 1–200 characters, validated on blur ("Add a one-line description." / "200 characters at most." / "One line only.", the last for a pasted line break). A counter shows from 160 characters.
  - Run settings show "Factory default" for unset keys. There's no credential, projects or spawning.
  - Kit rows show their source.
- **Delete**: a refusal Dialog when the profile is named in a `may_spawn` ("Can't delete designer: @cto, @dev may spawn it. Remove it from their Spawning first."). Otherwise a destructive confirm, "Delete profile designer", that names the profile's files and says agents already created from it are unaffected.

### 13.6 Kits (top-level nav)

- **List** columns:
  - display name, with the permanent name in mono beneath;
  - description;
  - carried by ("4 agents · 2 profiles");
  - issues.
  `default` is pinned first with "Always included" and no Delete. Below md each row stacks. The empty state is the `default` row plus "No other kits yet." and New kit.
- **New kit**: a sheet with a display name, the derived folder-name line (Change; "Can't be changed later.") and an optional description.
- The editor shows the display name as an editable field, and the folder name as a permanent mono line ("Can't be changed later."). There's no Rename. A typo is fixed with create new → reassign → delete.
- **The editor** is a page with the capability sections only (no source lines) and the `kit.yaml`/`mcp.json` raw tabs. The footer outcome line gives the blast radius (§13.0). Arrival via `?env=NAME` (or `?mcp=`, `?skill=`) tints the row.
- **Delete**: a refusal Dialog listing the carriers (agents and profiles, archived marked). Otherwise a destructive confirm.

### 13.7 Secrets (Settings → Secrets)

- **Columns**: display name, key (mono, wraps anywhere), updated, used by. Used by is a count ("3 kits · 2 profiles · 9 agents") that opens a peek with the full list. There's a Search field, as on Skills. Below md each row stacks. The empty state is "No secrets yet." plus Add secret.
- **Add / Edit**: type the display name, and the key shows beneath as a mono line "Key personal-github-token · Change". Key errors: "Key already in use." / "Use lowercase letters, digits, -.". The value is a masked field with the reveal eye and is write-only: in Edit it's never prefilled, and "Replace value" is its own action. In Edit, the key is a permanent mono line ("Can't be changed later."), and only the display name is editable.
- **Delete** (allowed in use): a Dialog that names the consequence, "Delete Personal GitHub token? 3 agents restart and fail to start until it's reassigned.", with the users listed (capped at 8, archived marked) and the button "Delete secret".

### 13.8 Your account

The "Edit profile" sheet in the sidebar user menu is renamed **"Your account"** (menu item, sheet title, aria label, help copy, tests), with the same fields. The rename toast "@dev is now @builder" stays. "Profile" now means agent profiles only.

## 14. Deleting and naming

| Thing | Delete | Rename |
|---|---|---|
| Secret | allowed in use (fail-closed starts, §6) | key: never; display name: free |
| Kit | refused while carried by any agent or profile; `default` never | name: never; display name: free |
| Profile | refused while named in any `may_spawn`; otherwise always (agents are copies) | name: never; display name: free |
| Default credential | refused while relied on | n/a |
| Project | refused while named in any `agent.yaml` or `kit.yaml` (today: while granted) | as today |

"Any agent" in these refusals and in used-by lists means every non-terminated agent, **archived included** and marked as archived, so unarchiving never meets a dangling reference. Restarts and fail-closed starts concern only live (non-archived) agents.

## 15. Testing

- **Unit**: `resolveCapabilities` (last wins per key, in-layer duplicates, cross-source overrides, source and collision lists, `default` first), the run-settings chain (live defaults, runtime fixed), `validateConfigWrite` (each refusal, deny-diff for agent actors, frozen fields, env tiers), a secret key, kit name or profile name being refused as an edit, `inheritFrom` (profile secrets granted, projects from spawner, runtime and mode refusals), `spawnProfilesBlock` (sorted, one line, skills incl. bundled, kits, no default kit).
- **DB tests**: secret delete/rotate restart sets, display-name edits restarting nobody, the default credential in use, kit and profile delete refusals, the org tool shapes, no tool result containing a secret or credential value (I7's scan, kept).
- **Assembled system** (V4): one test per done-when in §17, through REST/MCP and a real start: two GitHub tokens as two env vars; a kit secret added → carrier restarts and has it; the CTO-without-`FIGMA_TOKEN` spawns a designer that has it; a new agent has no `spawn_agent`; editing a profile leaves agents unchanged; fast create → start → answer; save as profile → recreate.
- **Docker** (`start.docker.test.ts`): from inside a real container, `ls agents/<ref>/config` fails and the persona file isn't readable. The test doesn't just assert on the mount list.
- **Web**: Configure renders sources and collision markers from a fixture, Create submits with handle + manager only, Kits/Profiles delete refusals render the carriers, Your account rename.
- **Restart safety** (assembled system, PR 1): change a factory default while an agent is mid-turn, and assert the turn completes uninterrupted, the restart happens only after idle, and the next turn runs on the same session id with its earlier context. Repeat with a background task running at turn end: no restart until it completes. Force a restart mid-turn and assert the session resumes.
- **Manual acceptance** before the last PR is called done: the slice 3 scenario (the CTO spawns a designer whose design kit holds `FIGMA_TOKEN`) on a fresh factory.

## 16. Docs and ADR updates

In the PR that ships each piece. The concept and ADR notes flip to shipped in the final PR.

- `docs/product/concepts/`: `agent-profile`, `kit`, `agent-config` (add the persona-vs-notes split, runtime fixed at creation, restarts on any effective change) and `secret` move to `state: shipped`. Delete `agent-template.md`, and update `agent.md`, `spawning.md` (secrets now granted by spawn permission, projects from the spawner) and `credential.md` (the default credential).
- `architecture/`: `workspace.md` (layout, mounts), `data-model.md`, `permissions.md` (the validator, deny diff, actors table).
- `behavior/administration.md`: Profiles, Kits, Secrets, defaults, Your account.
- ADR notes: 0006 (spawned agents get profile secrets), 0010 (credential in `agent.yaml`, the default credential counts as in use), 0017 (templates → profiles on disk), 0023 (overlay removed), 0024 (agents own their skill list), **0037 amended**: "the profile's secrets, its own and its kits'", and "only secrets cross; projects come from the spawner".
- `README.md`, `AGENTS.md`, `PRODUCT.md`: replace template wording.
- `DESIGN.md` (designer's amendments, in the PR that ships each page):
  - **A1 Forms**: an exception for a form whose only name is an identifier (an agent's handle). It's the first field, and the display name is derived under More. "Template's folder" becomes "profile's or kit's folder".
  - **A2 Configuration lists**: the two groups "This agent" and "From kits" replace "From template … This agent", with the row anatomy, source line, "overrides kit x" disclosure and no chips or warning colour (§13.0).
  - **A3 Navigation**: Inbox, Tasks, Profiles, Kits, Skills, Schedules, Usage, Settings, then Agents. Secrets stays under Settings. Kits needs a new shortcut key, because `g k` is Skills.
  - **A4 Overlays**: "Configuration (agent, profile, kit) is a page". The "New template … stacked sheet" line is dropped, "Template editor" becomes "Profile and kit editor", and the destructive-confirm example becomes deleting a profile, kit or secret.
  - **A5**: "Source" for config layers, distinct from "provenance" (fetched from outside).
  - **A6 Agent identity**: "a profile's `avatar.svg`" (copied at create).
  - **A7 User menu**: "Your account".
  - **A8**: drag-to-reorder stays unused in v1. "Gesture UI" is amended only if it's added later.
- The generated agent context (`claude-md.ts`): the persona section, the notes line, "Managing the org" with the new tool names.

## 17. Stacked PR split

Each PR branches off the previous one (the first off `main`), leaves the factory working, states its reset step (drop the DB, delete the named `FACTORY_HOME` folders) and updates the docs it touches. Nothing merges until Or says so. The order puts config on disk first, so the `ENV: key` map is written once, into its final files, and no PR builds something a later one deletes (proxy Q19).

| PR | Scope | Done when |
|---|---|---|
| **1. Agent config on disk** | Templates stay the copy source until PR 2: create still takes a template, `template.yaml` loses `can_spawn` and gains `env:` (and `settings.json` loses `env`), so the copy into `agent.yaml` is verbatim. `PATCH` runtime is deleted. `agents/<ref>/{config,workspace}`; `agent.yaml`; the overlay, `mergeConfig`, the template change flow and Reset persona deleted; a template is **copied** into `config/` at create and spawn; persona in `config/AGENTS.md`, notes in `workspace/AGENTS.md`; factory defaults (model, effort, runtime, image, credential) and the live run-settings chain, runtime fixed; `credential`/`projects` into `agent.yaml` (`agent_project_grants` dropped; `credential_id` becomes run-state `started_credential_id`); `may_spawn` on the agent (off by default, replaces `can_spawn`); `validateConfigWrite` + `write_agent_file`; `update_agent` identity only; Configure rewritten for run settings + the agent's own config (no kits yet); mounts exclude `config/`; one restart rule | A Docker agent can't see its `config/` (real container); editing a template changes no existing agent; an agent with no `credential` follows a changed default after its idle restart; a new agent has no `spawn_agent` until `may_spawn` is set; a manage_org agent can't remove a deny rule through `write_agent_file`; **a config change while the agent is mid-turn, or idle-in-turn with background work running, doesn't interrupt it: the agent finishes, restarts when idle, and resumes the same session (same session id, earlier context intact), and a forced mid-turn restart also resumes the session** (assembled-system test, §15); a human's Restart now mid-turn resumes the same session with the cut-off notice, and the agent doesn't sit idle. Reset: drop DB, delete `agents/` |
| **2. Profiles** | `templates/` → `profiles/`, `template.yaml` → `profile.yaml` (required one-line description; editable `display_name`; no `name`, `local_skills`, `can_spawn`, credential or projects); Profiles page; profile org tools (`list/get/create/write/delete_profile`); `create_profile from_agent` (server side of Save as profile); `spawn_agent` takes `profile`; delete refused while in a `may_spawn`; permanent folder name + editable `display_name` | A profile without a description is refused; a profile's display name can be edited and its name can't; editing a profile changes no agent created from it; `spawn_agent` lists descriptions and skills (bundled included). Reset: delete `templates/` |
| **3. Secrets** | `secrets.key` + `display_name`; `secrets: { ENV: key }` in `agent.yaml` and `profile.yaml`; the env-name module (built in PR 1) applied to secret targets; permanent key + editable display name; Secrets page; spawned agents get the **profile's own** secrets without the spawner holding them (intersection removed) | Two GitHub tokens are assigned to one agent as `GH_TOKEN` and `GH_TOKEN_PERSONAL`; reserved env names are refused; editing a secret's display name changes no env var and restarts nobody; its key can't be edited. Reset: drop DB |
| **4. Kits** | `kits/` + `kits` index; `default` kit created at boot; `kits:` on agents and profiles; `resolveCapabilities` with sources; Configure sources, collisions and the Kits section; Kits page; kit org tools; permanent kit name + editable `display_name`; spawn grants kit secrets; kit projects not passed to spawned agents; `spawn_agent` lines gain kit names and kit skills; kit edits restart carriers | Adding a secret to a kit reaches every carrying agent on its next (idle) start; Configure shows each value's source and marks a collision; the CTO spawns a designer whose design kit holds `FIGMA_TOKEN` without the CTO holding it (manual acceptance too). Reset: none beyond creating kits |
| **4b. Configure (T-5)** | §13.3a: Edit agent merged into Configure; shared identity field parts; one save endpoint; read-only states; entry points; DESIGN.md sheets-vs-pages rule | the §13.3a done-whens. Reset: none |
| **5. Fast create, Save as profile, Your account** | Create sheet (handle + manager, From profile, More); Save as profile dialog on the agent menu; "Edit profile" → "Your account"; concept docs and ADR notes flip to shipped | A new agent is created from just a handle and a manager and answers a message; an agent is saved as a profile and re-created from it; the sidebar sheet reads "Your account" |

## 18. Decisions that amend written ADRs (for one-pass confirmation)

1. **A profile's own secrets are granted on spawn**, not only its kits'. This widens ADR 0037's wording. **Approved by Or**: "if the lead has permission to spawn this profile, it's legit. It's about separation of concerns, maybe the lead doesn't need this secret to operate."
2. **Kit projects are not passed to spawned agents**: only secrets cross the spawn boundary. This clarifies ADR 0037's "kits in full" (4).
3. **The runtime default applies only at creation**, the one non-live run setting, which refines ADR 0034's live chain. **Or (2026-11-29): humans can change an agent's runtime afterwards; agents can't** (§7.1a).
4. **Deny-rule removal is refused for non-human actors at the shared validator**, by diff. This keeps ADR 0025 now that `settings.json` is written whole (5).
5. **`manage_org` stays in the DB**, never in a config file (ADR 0025) (4).
6. **The default credential counts as "in use"** for deletion. This extends ADR 0010 (4).
7. **Factory default changes restart inheriting agents when idle**, the same rule as kit edits. **Approved by Or, on the condition** that the restart never interrupts a turn or background work, and that the agent resumes its session (§8.3, PR 1 done-when).

### 18a. Or's decisions (2026-11-28 review of #222)

These are final and override the proxy's answers where they differ.

1. **Q12 approved**: spawn grants the profile's own secrets (rationale above).
2. **Q16 approved with a condition**: a config-change restart waits for idle, never interrupts a turn or background work, and resumes the session. A forced mid-turn restart resumes too. There's a done-when for it.
3. **Q21: humans only** edit kits carried by local-runtime agents, `default` included, for now. A possible later relaxation.
4. **Q8 and D2 reversed: no renaming.** A kit's name, a profile's name and a secret's key are permanent. Display names are editable for all three. A typo is fixed with create new → reassign → delete, and there's no reference-rewrite mechanism.
5. **The delete asymmetry stays**: a secret in use can be deleted, and a kit or profile in use can't.
6. **The PR order is approved**: config → profiles → secrets → kits → fast create.

The low-stakes items (Q2, Q6, Q7, Q9, Q14, Q17) stand as written.

## 19. Decision log

Every gap question put to the owner-proxy (2026-11-28), its alternatives, the answer and the certainty (1–5), in brief. The full log with the reasoning goes on the issue.

| # | Question | Decision | Rejected | Cert. |
|---|---|---|---|---|
| 1 | Same MCP server name in two kits | Last wins, marked on Configure | Refuse (a second rule; fails far from the edit) | 4 |
| 2 | Library vs bundled skill namespace | One map, last layer wins whatever the source; listed + bundled in one layer is an error | Bundled always wins; silent dedupe | 4 (in-layer error 3) |
| 3 | Removing an earlier layer's entry | No: add or override only | `remove:` list | 4 |
| 4 | Spawned agent's projects | Exactly the spawner's; kit projects dropped and noted | Union; intersection | 4 |
| 5 | Env vs secrets | One env-name namespace; in-layer duplicate an error; one owner for reserved names | Separate namespaces; secrets beat env | 4 |
| 6 | Persona vs notes | Persona in `config/AGENTS.md`, rendered at each start; `workspace/AGENTS.md` is notes | Seed persona once into the workspace | 5 (notes mechanism 3) |
| 7 | Factory defaults | Model, effort, runtime, image, credential; live; single-credential fallback | No runtime default | 4 (fallback 3) |
| 8 | Renaming a secret key | **Or: keys are permanent**, display name editable (the proxy had said rename with rewrite) | Rename with reference rewrite | Or |
| 9 | Deleting in use | Secret allowed; kit and profile refused with carriers (**Or: the asymmetry stays**); no rename | Auto-removing `may_spawn` entries | 3–4 |
| 10 | `may_spawn` on profiles | Never; agent only; manage_org may set its own | Copied from the profile | 4 |
| 11 | `spawn_agent` listing | Description, effective skills (bundled incl., `default` excl.), kit names; sorted | Listing env/secret names | 4 |
| 12 | Profile's own secrets | Allowed, and granted on spawn. **Or: approved** | Kits only | Or |
| 13 | Config storage | Files in `config/`; identity/org in DB; runtime fixed | Live runtime | 4 |
| 14 | Org tools | Per-kind tools, one validator, file writes only | Dedicated kit/may_spawn fields (3); one generic write tool (2, tech-lead call) | 3–5 |
| 15 | Configure | Effective lists with sources; "Off" for spawning; no IDs | — | 4 |
| 16 | Restarts | One rule, factory defaults included. **Or: approved, if it never interrupts a turn or background work and resumes the session** | Defaults on next start only | Or |
| 17 | Profile description | Required, one line, ≤200 | — | 5 (200 is 3) |
| 18 | Create sheet | Handle + manager; From profile; collapsed More | — | 4 |
| 19 | PR order | Config on disk → profiles → secrets → kits → create | Product slice order (throwaway work) | 4 |
| 20 | Shipping content | Empty `default` kit, no starter profiles | — | 4 |
| 21 | Kits carried by local-runtime agents | Rule 7 extended: agent actors can't write them; `default` human-only once a local agent exists. **Or: confirmed, for now** | Per-section carve-out (possible later); no restriction | Or |
| 22 | Configure list shape (designer) | One effective list per section, grouped "This agent" then "From kits" (layer order, collapsed past 8); collisions as muted information | Flat list (buries the add row) | 4 |
| 23 | Renaming kits and profiles (designer) | **Or: names are permanent; editable display names; fix a typo by create → reassign → delete** (the proxy had said rename with rewrite) | Rename with reference rewrite; "replace everywhere" | Or |

Tech-lead calls (not put to the proxy, or told to it as FYI without a veto):
- the harness state dir stays in `workspace/` and is regenerated each start;
- `settings.json` may not set `env`;
- two env-name tiers in one module, so humans may still set proxy and Claude Code tuning vars (FYI, no veto);
- hand edits on disk apply at the next start without a restart, and Configure shows "Changes apply at next start" (FYI, no veto);
- I7's rule-1 allow-list is kept for agent actors;
- `agents.credential_id` becomes run-state `started_credential_id`;
- create takes `runtime`, which is fixed afterwards;
- archived agents count for delete refusals and used-by;
- `avatar.svg` is copied to the agent at create;
- spawned agents follow the spawner's projects and credential live;
- profiles get their own PR rather than folding into PR 1;
- per-kind org tools rather than one generic write tool.

## 20. Follow-ups (separate issues)

- **Spawners exploring profiles on the file system** (Or, 2026-11-28): a read-only `profiles/` view for spawners, so they can read the full persona and skills before choosing. Weigh a Docker mount or read path, prompt-cache stability and the extra calls.
- Agents writing bundled skill folders through org tools.
- Relaxing the human-only rule for kits carried by local-runtime agents (Or, §18a item 3).
- A safe self-edit subset for agents (ADR 0025, still deferred).
- Starter profiles (ideas/2026-11-23-starter-profiles).
