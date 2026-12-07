# Your Chief of Staff: onboarding, a personal agent, and form requests

Task T-10. Every human gets a **Chief of Staff**: a private agent that reports to them, can do anything they can in the factory (except manage users), and builds and runs the rest of the org for them. A first-run onboarding connects an AI account and creates it. Separately, **any agent** can ask a human for details with a **form request** (text, a choice, or a secret that goes straight to the vault).

Sources:
- **Or's 17 decisions** in T-10. They win on behaviour.
- **The approved design** by the product designer (`chief-of-staff-design.md`, the CPO's handoff). It wins on screens and copy. This spec cites its sections as "design §n" rather than copying them.
- **The CPO's build clarifications** P1–P5 and U1–U4 on T-10.
- **Or's answers through the owner proxy.** Decisions rated 3/5 or lower are listed in §13; the full log is in the decision issue.
- **Visibility** (who can see a Chief of Staff) has its own spec: [`2026-12-06-chief-of-staff-visibility.md`](2026-12-06-chief-of-staff-visibility.md).

Pre-release: no backward compatibility, no data migrations. Schema changes ship as generated Drizzle migrations only.

## 1. Why

Setting up a factory today means filling in forms: sign in to Claude, create a profile, create an agent with "Can manage the org". Only the first person ever sees those steps. Or wants every person to talk to one agent that does this for them, and wants agents to stop asking for tokens in chat.

### Done means (from T-10)
1. A new person signs up, connects an account, meets their Chief of Staff and asks it to "build my team". It creates agents that report to them.
2. A second person gets their own Chief of Staff, and neither can see the other's.
3. An agent asks for a GitHub token by form. The human provides it from chat or the Inbox, either as a new value or an existing secret. The agent uses it after a restart, without the value appearing anywhere.

### Goals
- **Onboarding:** one gated, full-screen flow for every human, with the same two steps for everyone (P1).
- **The Chief of Staff:** one per human, private, with built-in instructions, and parity with a human's org powers. Every change it makes shows as an action row.
- **manage_org goes away.** The Chief of Staff is the only agent with org tools.
- **Form requests:** one stored request, shown in two places, with three field types and a value-free secret path.

### Non-goals (v1)
- Approval cards for risky steps. Trust the model; asking first is by instruction only (decision 10).
- Personal credentials (credentials stay shared, decision 11).
- Users: inviting or disabling them stays human-only.
- Cloning a repo from a git URL (§5.2; a follow-up).
- Tools that read agents' Session transcripts or human↔agent chats (§3.7; an accepted v1 limit).
- Secrets the agent process can't read (egress proxy). A permission system.

### Anti-goals
- A secret value in any chat row, message, notice, toast, push, log, draft, query cache or model context.
- A Chief of Staff reachable by anyone but its owner (the visibility spec).
- A change made by a Chief of Staff that its owner can't see in its chat.

## 2. Delivery: two stacks, eight PRs

Or merges whole stacks. **A1–A6 must not be merged partially**: A1 removes manage_org, so org tools exist only once A1–A3 land. A1's PR body says so.

| PR | Branch | Scope |
|---|---|---|
| A1 | `feat/chief-of-staff` | The Chief of Staff agent (server): schema, create and rename, locks, built-in instructions, welcome, owner disable, manage_org removed, `actsAsHuman` permission predicate (§3) |
| A2 | `feat/chief-of-staff-2` | Visibility (server), per the visibility spec, plus `reply` |
| A3 | `feat/chief-of-staff-3` | Parity tools (server) (§5) |
| A4 | `feat/chief-of-staff-4` | Action rows: frames, storage, chat rendering, toasts (server+web) (§6) |
| A5 | `feat/chief-of-staff-5` | Onboarding: flag, gate, `/onboarding`, setup steps removed (server+web) (§7) |
| A6 | `feat/chief-of-staff-6` | The Chief of Staff in the shell: pinned slot, `g c`, palette, Inbox line, starter rows, header lock, attributed-sender rendering (web) (§8) |
| B1 | `feat/chief-of-staff-7` | Form requests (server) (§9) |
| B2 | `feat/chief-of-staff-8` | `FormRequest` (web), Settings → Secrets "Provided by" (§9) |

**Every commit** is authored and committed by Or Levi, with no Co-Authored-By trailer: `env -u GIT_AUTHOR_NAME -u GIT_AUTHOR_EMAIL -u GIT_COMMITTER_NAME -u GIT_COMMITTER_EMAIL git commit …`. Check with `git log --format='%an <%ae> | %cn'` before every push.

Stack B follows A for now (the CTO may run it in parallel once A2 exists). Each PR carries its DESIGN.md amendments (§11).

## 3. The Chief of Staff (A1)

### 3.1 Data
- `agents.chief_of_staff boolean not null default false`.
- CHECK `NOT chief_of_staff OR kind = 'persistent'`.
- Partial unique index on `(reports_to) WHERE chief_of_staff`, so there is one per human.
- The owner is `reports_to`, a human principal (decision 5). There is no owner column.
- `agents.manage_org` and its CHECK are dropped.

### 3.2 Create, rename, locks
- **Create: `POST /api/me/chief-of-staff`** `{ displayName, credential, harness?, model?, effort?, acknowledgedRisk? }`. `acknowledgedRisk` is required whenever the runtime resolves to local.
  - Only for the signed-in human, and only if they have none: a second create is 409 `chief_of_staff_exists`.
  - **Its id is derived:** a uuidv5 of the owner's user id under a fixed namespace (CTO). There's one per human and it can't be archived, so the face is known before creation and stays the same across restarts, with no reservation store.
  - The handle is derived: `<owner-handle>-<slug(displayName)>`, with a numeric suffix when taken (U1, E1).
  - Runtime: Docker when available. Otherwise local if `allowLocalRuntime`, else 409 with the design §4.2 sentence.
    - The onboarding preview (`GET /api/onboarding`, §7.5) reports runtime `"unavailable"` in that case instead of failing; only create keeps the 409 `docker_unavailable`, so §7.3's load-failure state stays for real failures only.
  - No profile is copied. Its config is built-in (§3.4).
  - Sets the owner's onboarding flag to `done` in the same transaction.
  - Writes the welcome (§3.5).
- **Rename:** through the normal identity save (`displayName`). The handle is unchanged after creation.
- **Handle:** fixed at creation; any change is refused: "A Chief of Staff's handle is built in." Description and display name stay editable.
- **Locked for everyone, the Chief of Staff included:**
  - `reports_to` can't be changed: "A Chief of Staff always reports to its owner."
  - It can't be archived: "A Chief of Staff can't be archived." This applies to the REST archive route and the `archive_agent` tool, and the web shows no Archive (design §8).
  - Nobody can report to a Chief of Staff (create, identity save, spawn): "A Chief of Staff manages no agents." (decision 8).
  - It never spawns. It has no `may_spawn`, and the spawn tools are never registered for it (P3).
- **The agents it creates** report to its owner when `reports_to` is left out. `create_agent`'s `reports_to` becomes optional for a Chief of Staff caller (decision 8), and it may name any agent or human its owner can see.

### 3.3 The permission predicate (decision 17)
- `Actor` (`packages/shared/src/actor.ts`) gains `actsFor?: string` on the agent variant: the owner's user id when the agent is a Chief of Staff. It is read fresh from the row for each MCP call, as manage_org is today.
- One function: `actsAsHuman(actor): boolean` (`packages/shared/src/actor.ts`). It returns true for a human, or for a Chief of Staff whose owner may do it. Today "the owner may" means the owner is enabled, since every human is an admin. The function is the one seam where roles plug in later.
- **Every human-only check becomes `!actsAsHuman(actor)`** in place of `actor.kind === "agent"`:
  - the agent policy (`AGENT_EDITABLE` and frozen fields, `packages/shared/src/agent-policy.ts`), so a Chief of Staff may write image, permission mode and `browser`, add or re-point tier-2 secret and env names (`agent-policy.ts:233–239`; plain `secrets`/`env` edits are already allowed), and remove deny/ask rules. On the runtime, a Chief of Staff chooses the runtime at create and may change another agent's or a profile's runtime (`write_profile_file`, `create_profile` copy/from_agent included) as a human can (the harness's risk acknowledgement is required for local where a human needs it); its own runtime is locked except the owner's Local→Docker. Plain agents never change a runtime.
  - the local runtime (`agent-service.ts:698–740`, `assertNotLocal`, `assertAgentNotLocal` and `assertCreateNotLocal`; `profile-index.ts`, `kit-index.ts`);
  - config repair (`config-service.ts:673`);
  - `config-validate.ts:296`;
  - unarchive (`agent-service.ts:1286`);
  - task permission (`tasks/permission.ts`).
- **What stays human-only**, with no tool and no `actsAsHuman` path: inviting and disabling users, typing a secret or credential value, and the Claude and ChatGPT sign-in flows (decision 7).
- **Containment checks stay agent-wide:** the symlink refusals (profile-index.ts, kit-index.ts) apply to every agent actor, a Chief of Staff included; they guard the host filesystem, not authority.
- **Schedule limits stay agent-wide too, deliberately:** a Chief of Staff's crons fire no more often than every 15 minutes and its one-offs are at most a year ahead (`scheduling/schedule-service.ts:71`, `isAgent`; cron at :226, one-off at :248). They guard against agent loops, not authority.
- `restart_agent` reaches any agent for a Chief of Staff, which replaces the manage_org branch.
- **Each refactored check** keeps its refusal test for a regular agent and gains the Chief of Staff case.

### 3.4 Its config and built-in instructions
- **Changeable** by its owner and by itself: display name, model with effort, credential and kits. A changed credential is what rescues it when its credential is removed.
- **Locked:** role and instructions, `settings.json`, `mcp.json`, skills, env and projects, plus runtime, image, permission mode, `browser` and the warm window. Its capabilities come only from kits (decision 5, Q3).
  - **One runtime exception:** its owner may move it from Local to Docker (owner only; the Chief of Staff itself can't). Otherwise one created on Local because Docker was missing would stay unsandboxed for good. Docker→Local is never offered for the Chief of Staff itself. Confirmed by the CPO (clarification 19).
- **Kits are its capability path by design:** it may create and edit kits (the default kit included) and add them to itself, including kits that carry secrets. That is guarded by the ask-first rule and the action rows, not by a lock.
- **What's in its config, written once at create** (my call):
  - `agent.yaml`: `credential`, `model`, `effort`, `kits: []`, the runtime chosen at create, and nothing else;
  - `settings.json` and `mcp.json`: the harness's defaults for a new blank agent;
  - `config/AGENTS.md`: empty and unused.

  The role is not a file. `chiefOfStaffSection` renders it into the instructions at every start, so a factory upgrade updates every Chief of Staff with no migration.
  - **One exception:** a secret granted to it through its own form request uses the normal grant (§9.6). It shows under "Used by" like any grant.
  - Locked writes are refused: "A Chief of Staff's <file or key> is built in."
  - Config (web) shows the locked sections read-only, without the AGENTS.md editor or its raw tab, without Description (its "How others see it" help doesn't fit an agent nobody else messages first) and without Save as profile; Persona reads "Its role is built in and updates with the factory." (`apps/web/src/features/config/persona-section.tsx:20`, `identity-section.tsx:85`, `config-page.tsx:159,269`). The locked sections have no note of their own: one page-level note under the Config tabs says what is built in (§8).
- **The instructions** are built into the factory: a `chiefOfStaffSection` in `workspace/instructions.ts` replaces `managingOrgSection` and holds its role. It covers:
  - What it is: it builds and runs the factory for its owner, and others can't message it first.
  - The org tools (today's text, updated for §5), plus "agents you create report to <owner> unless asked otherwise".
  - **Ask first (decision 10, Q5), as a principle with cases.** Ask the owner in chat before a step that can't be undone, that other people will see or feel, or that widens what an agent can reach outside its sandbox. Otherwise act; the action row discloses it.
    - Cases: local runtime or unsandboxing; loosening a permission mode; granting a secret or credential to an agent, itself included; creating a project or pointing one at another folder, and adding a folder skill source (they bring a host folder into agents); deleting anything; removing a credential; changing factory settings; changing or restarting an agent that reports to another human; replacing a secret's value (`workspace/chief-of-staff-section.ts:33`).
    - Not cases: archiving, Browser on, creating agents. "Build my team" proposes before acting anyway.
  - **Role templates (decision 12),** proposed under "Build my team" after asking about the owner's work:
    - a coding team: lead, dev, reviewer;
    - a non-coding pair: researcher, writer.

    Each template gives a one-line description and an AGENTS.md role, which it writes with `create_agent` and `write_agent_file`. No profiles are seeded.
  - **Secrets:** it never types a value. To get one, it uses a form request with a secret field. API keys for new credentials also come through a form (decision 7).
  - **The `reply` rule** for agents that answer it is in their own instructions (visibility spec §6.1).

### 3.5 The welcome (design §5.1)
- At creation, the factory writes a `kind='message'` row from the Chief of Staff to its owner with the welcome text, marked delivered. No model turn runs. The text depends on the facts at creation:
  - the first human's version;
  - the invited version, with N other persistent agents visible to the owner (temporary agents and other people's Chiefs of Staff excluded) and up to two handles as mentions.
- **Its context (T4):** the welcome reaches the Chief of Staff on its first delivered batch, as a leading `system` envelope: "You already greeted <owner> with this message: …". It is part of its session from the first turn.

### 3.6 A disabled owner (decision 5, Q2)
- Disabling the owner stops the Chief of Staff. `UserAdmin.disable` interrupts and hibernates it.
- While the owner is disabled, the supervisor refuses to start it. Messages to it (only `reply`s can arrive) stay queued.
- It stays invisible to everyone. Re-enabling brings it back unchanged; it wakes on the next message.
- `manages_agents` (`user-admin.ts:77`) ignores Chiefs of Staff.

### 3.7 What it reads
- Its visibility is its owner's, minus the owner's Inbox (visibility spec §2).
- Through tools it reads org state: agents and their config and status, tasks, schedules, usage, profiles, kits, the library, and credentials, secrets and projects by name.
- **Accepted v1 limit** (Q2, 3/5): no tool reads an agent's Session transcript or a human↔agent chat. For those it asks the agent.

### 3.8 manage_org removed
Deleted:
- the column;
- `manageOrg` in the shared schemas (`agents.ts:149,341,351,417`);
- the config hash field (`config-service.ts:61–66`);
- `org-tools.ts:171–188` (gated on `chief_of_staff`);
- `app.ts:1051`;
- `restart-agent.ts:59–73`;
- `instructions.ts:103,145–163,355`;
- the web field `manage-org-field.tsx`, `permissions-section.tsx:73`, `sections.ts:87`, `agent-details.tsx:668`;
- the setup steps' "Can manage the org" text (A5 deletes the steps).

factory-manager becomes a regular agent (P5).

## 4. Visibility (A2)

See the visibility spec. A2 also adds `reply` (visibility §6.1) and the refusal of a Chief of Staff's `send_message` to humans other than its owner (visibility §6.3).

## 5. Parity tools (A3)

Org tools are registered for a Chief of Staff only. Each new tool calls the same service method the REST route calls, with the Chief of Staff's `Actor`, so human rules and refusals are shared. Results never contain a value or host-path secret.

### 5.1 New tools
| Tool | Service | Notes |
|---|---|---|
| `create_project(name, host_path)`, `update_project(name, host_path)`, `delete_project(name)` | `ProjectService` | The same as Settings → Projects (Q1: a path, as a human does today) |
| `add_skill_source(...)`, `update_skill_source(id)`, `remove_skill_source(id)` | `SourcesService` | Mirrors `/api/library/sources*` (preview, add, update, delete). `list_library` exists |
| `rename_secret(key, display_name)`, `delete_secret(key)` | `SecretService` | No value tool, ever. Grant and revoke are `secrets:` edits in agent.yaml or kit.yaml; adding or re-pointing a tier-2 name is now allowed through `actsAsHuman` (§3.3) |
| `delete_credential(name)` | `CredentialService` | Assigning is the `credential` key, already editable. Adding needs a human, or a form for an API key (§9) |
| `get_factory_settings()`, `update_factory_settings(patch)` | settings service | `patchFactorySettingsSchema` as is |

### 5.2 Changed tools
- `create_agent`: `reports_to` optional (§3.2); takes an optional `acknowledged_risk`, the harness's local-risk id (the human path's `acknowledgedRisk`; no boolean). A Chief of Staff chooses the runtime at create as a human can: local on a harness that declares a local risk (Codex) needs that id, refused with the REST risk sentence without it; Claude Code's local needs none; refused with today's sentence while the factory turns local off, a profile that itself names local included. A plain agent still can't reach local.
- `write_agent_file`, `write_profile_file`, `write_kit_file`: frozen fields and `browser` allowed via `actsAsHuman`. `write_agent_file`, `write_profile_file` and `create_profile` take the same optional `acknowledged_risk`: a Chief of Staff may change another agent's runtime, or a profile's, as a human can (the harness's risk acknowledgement is required for local where a human needs it); its own runtime is locked except the owner's Local→Docker. Plain agents never change a runtime ("Only a human can change the runtime.").
- `unarchive_agent`: the manage_org refusal is gone.
- `list_org_resources`: secrets' `used_by` counts only visible agents.

Connecting a repo stays possible in plain chat: the Chief of Staff asks for the path on the server.

**Follow-up, filed separately:** `create_project(git_url)`, which clones under `FACTORY_HOME/projects/<name>`, for humans and the Chief of Staff alike. The `name + hostPath` shape stays compatible.

## 6. Action rows (A4)

### 6.1 What gets a row (Q4)
Every org write a Chief of Staff makes, success or failure:
- **agents:** create, identity, config file write, archive, unarchive, restart;
- **profiles:** create, write, delete;
- **kits:** create, write, delete;
- **projects:** create, update, delete;
- **skill sources:** add, update, remove;
- **secrets:** grant and revoke (from config writes), rename, delete;
- **credentials:** assign (from config writes), remove;
- **factory settings;**
- **schedules:** create, update, cancel. No Chief of Staff tool updates a schedule today: `schedule_updated` is emitted only by the REST edit (`scheduling/schedule-service.ts:550`), whose human actor records nothing. The verb stays for a future tool;
- **tasks:** create, assign, status change.

Messages get no row; they are speech.

### 6.2 Storage and frames
- **Stored as `messages` rows** (CTO): `kind='system'`, `notice='chat_action'`, from the Chief of Staff to its owner, `state='delivered'`, with a new `action jsonb` payload `{ verb, subjectKind, subject, effect, detail, carrierRef?, handle, change, object, target, count, failed, reason, turnId }`. `detail` is the second name a sentence needs: the assignee's ref (`task_assigned`), the new status key (`task_status`), the target's ref (`schedule_created`; on a failed row too, when the call named one that resolves), or a loosening or granting row's Review section key (none for Browser turned off or a secret revoked); else null. `carrierRef` is a kit row's one visible carrier, present only then. A sensitive row also stores its parts, so the web renders it from words and names, not from the sentence: `change` (the sensitive change; a kit's row keeps `kit_updated` as its verb), `object` (the secret's display name or the credential's name it quotes, else null), `target` (`{ kind: "agent", ref, handle }`, or `{ kind: "kit", name }` when a kit's change reached several carriers) and `count` (those carriers, with a kit target only); all four are null on every other row. `handle` (the subject agent's) and the agent target's `handle` are snapshots of the agent's handle when the row is written, set only when the owner can see that agent then (never a hidden Chief of Staff's; null for a failed create's tried handle, any other subject kind, and rows stored before them), so the chat names an agent that is gone since without its ref. `effect` stays the plain sentence for logs and Review's accessible name. A subject or effect never holds a control or bidi character (`OrgActions.emit` strips them), and a secret's display name refuses them. They hold no values, ever. They are inserted directly, so they make no Inbox item and are never an unread chat. There is no separate table.
- **One recording path, at the service boundary** (CTO): every service write that takes an `Actor` emits through `OrgActions.emit`, which publishes `org_action` (AgentService calls it from `orgAction`, `agents/agent-service.ts:288`, and a create through `ConfigChanges.agentCreated`). When the actor is a Chief of Staff, it stores the row and publishes the frames.
  - **Config writes** emit from `ConfigChanges.configSaved`, using `sensitiveChanges` (`chief-of-staff/config-actions.ts:60`), which compares the two sides' effective configs, or their parsed files when a side doesn't resolve. Each sensitive change is one row with a plain effect and a Review link (table below); a write with none is one plain `agent_updated`.
  - **Kit writes** record from `ConfigChanges.kitSaved`: one row per sensitive change (not per carrier), counting only the carriers the owner can see ("to kit ops (12 agents)", the kit its target; "to @dev" with `carrierRef` and the agent its target when there is one). A change that reached only hidden carriers stores no row; with no row left, the write is one plain `kit_updated`.
  - **Refusals** for a Chief of Staff actor go through `recordRefusal` (`mcp/tools/org-errors.ts:39`) for any `ApiError` a write tool answers (`toolErrorOf`), and from the task, schedule and restart tools. An `update_task` with both a status and an assignee gives two failed rows, in a success's order (assigned, then status). The reason is the tool's sentence through `storedReason`: one line, URL userinfo stripped, at most 200 characters; an unknown mention's sentence is replaced by "A mention in the text isn't anyone in this factory."
  - **Order:** the rows of one write are stamped with strictly increasing instants (`OrgActions.stamp`), so the chat shows them in the order they were emitted.
  - There are no per-tool wrappers.
- **`org_action`** (`packages/shared/src/ws.ts:152`) widens its `action` enum to these verbs plus `subjectKind`, and carries `detail` when the action has a second name that is a status or a ref (not a Review key), so a toast reads "moved T-12 to Done" or "scheduled a message to @x". It is published for Chief of Staff actors, with `by` = its ref. Who receives it:
  - **Its owner** gets every verb, each exactly once: the four broadcast kinds through `publishAll` (which reaches the owner too), the rest through `publishToUser`. Their chat updates from `chat_changed`, and toasts follow §6.3. A failed action publishes no frame (`chief-of-staff/org-actions.ts:286`).
  - **Everyone else** gets only today's four kinds (`agent_created`, `agent_archived`, `agent_unarchived`, `profile_created`), under the attributed sender (visibility §5).
  - **A change whose subject is any Chief of Staff** (itself, or another human's) goes to its owner only.
- **`ChatStore.page`** returns `action` entries (a new `chatEntrySchema` kind) **grouped by turn**. The model acts before it reports, so sorting by time alone would put the rows above the message (design §7). The rule is the same live and on reload:
  - Each row attaches to the **next** Chief of Staff message in the same turn.
  - Rows after the turn's last message sit at the turn's end.
  - A row with no turn sits at its own time.
  - A message stamped at the instant one turn ends and the next starts belongs to the next turn.
  - While live, rows still waiting for their message sit at the bottom of the turn, above the working line. When the message arrives it is inserted above them and fades in. The rows themselves don't move or fade again.
  - Each entry carries where the server placed it, so the web cache keeps that place: `placedAt` (the instant it sits after, or null at the bottom) and `rank`, plus `subjectExists` and `createdAt`.
  - Action rows are read by their own query, not inside the thread's `threadWhere`: the message cursor and `limit` count messages only, so a page can hold more than `limit` entries.

**Verbs, glyphs and copy** (12px muted glyph, 13px muted text, subject in medium as a link with a resting underline; a gone subject medium muted, no underline):

| Verb | Glyph | Sentence | Link |
|---|---|---|---|
| created / updated / archived / unarchived (agent) | plus / pencil / archive / unarchive | "Created agent @x", "Updated @x", "Archived @x", "Unarchived @x"; an archived or terminated agent keeps its chip in its ended state; an agent the server can't name is plain medium muted text with no link and no chip: a hidden Chief of Staff its owner label, else "@handle" from the row's snapshot, else "an agent" ("Created an agent"); a ref is never shown | the agent's Chat |
| restarted | rotate | "Restarted @x" | the agent's Chat |
| created / updated / deleted (profile, kit) | plus / pencil / trash | "Created profile dev", "Updated kit github", "Deleted kit github" | its page |
| created / updated / deleted (project) | plus / pencil / trash | "Added project site", "Changed project site", "Removed project site" | Settings → Projects |
| added / updated / removed (skill source) | plus / pencil / trash | "Added skills from owner/repo", … | Library |
| renamed / deleted (secret) | key | "Renamed secret GitHub token", "Deleted secret GitHub token" | Settings → Secrets |
| removed (credential) | key | "Removed credential work-claude" | Settings → Credentials |
| settings | sliders | "Changed factory settings" | Settings → Factory |
| scheduled / updated / cancelled (schedule) | clock | "Scheduled S-3, a message to @x" ("Scheduled a message to @x" with no key), "Changed schedule S-3", "Cancelled schedule S-3" | Schedules |
| created / assigned / status (task) | plus / arrow / check | "Created task T-12", "Assigned T-12 to @dev", "Moved T-12 to Done" | the task |
| **Sensitive effects** (end with a ghost "Review") | | "Turned on Browser for @dev", "Unsandboxed @dev", "Granted GitHub token to @dev", "Revoked GitHub token from @dev", "Gave @dev the work-claude credential", "Loosened permissions for @dev", "Granted npm token to kit ops (12 agents)"; rendered from the row's parts, each agent as its Mention chip and a kit as a link to its page | Review → the agent's Config section with the `?<section>=` deep-link tint: Browser, runtime row, secrets, credential, permissions. A kit row with several carriers opens the kit's page. Only a change that loosens or grants has Review: "Turned off Browser for @dev" and "Revoked GitHub token from @dev" narrow, so they have none. Review is hidden once its subject, or a kit row's one carrier, is gone. Its accessible name is "Review <effect>" |
| failed | crimson alert | "Couldn't create agent @x" + muted reason | none |

- On create, the sensitive effects are computed from the new agent's resolved config (profile and kits included) and follow "Created agent"; a credential is left out at create.
- **A subject that no longer exists** (deleted, or a failed create) is plain text, with no link and no arrow.
- **Secret rows** name the secret's display name, never a value. They go to the owner only, so no other human's toast ever names a secret (DESIGN 12.7 as amended, §11).

### 6.3 Web
- Rendering per design §7:
  - one 28px muted line per action;
  - sensitive and failed rows always show and never count toward the five; past five plain rows **in one turn's group**, the rest of its plain rows fold into "and N more" at the group's end, N counting only those. It links to the list when they are all one kind, and expands in place when the kinds are mixed. Rows have no row menu;
  - failures get a crimson glyph and text.
- **Motion:** a row that arrives live fades in over 150ms (opacity only), never on load; under reduced motion it appears at once.
- **Toasts** (`org-toasts.ts`):
  - inside its chat: none;
  - its owner elsewhere: **one toast per turn**, with a stable id, updated in place while the turn runs. The id is keyed on the web's `turnStartedAt` for that agent (the frame carries no turn id, so none leaks to the humans who get broadcast kinds). It starts as "<display name> created @x" and becomes "<display name> made 6 changes · Open chat" (CPO). A toast already on screen counts up and never stacks a second one;
  - others: only the four broadcast kinds, "<owner label> created @x".

  Open goes to the subject (or the chat, for a burst), never to it for others.

## 7. Onboarding (A5)

### 7.1 The flag
- `users.onboarding text not null default 'pending'`, CHECK in `pending|skipped|done`.
- Existing users get `pending` too: P1 gives one flow for everyone, with no special case and no backfill.
- `GET /api/me` (`meSchema`) returns `onboarding` and `chiefOfStaff: { ref, displayName } | null`. The pinned slot reads these, and `displayName` refreshes on `principal_updated` after a rename.

### 7.2 The gate and the addresses
- **Redirect:** `_app.tsx` `beforeLoad` redirects to `/onboarding?next=<path+search>` while `onboarding === 'pending'`.
- **Sign-in and sign-up** (`sign-in.tsx:70`, `sign-up.tsx:141`) change from `/inbox` to `/`, so the gate decides.
- **`/onboarding`** is a top-level route beside `sign-in.tsx`, outside the shell, with its own session guard. If the flag is `done`, it redirects to `next` or `/inbox`.
- **Addresses:** `/onboarding` is step 1. `/onboarding?step=2[&credential=<name>]` is step 2.
  - Step 2 without `credential` uses the first usable (not rejected) credential; a named one that is missing or rejected, or no usable credential at all, redirects to step 1.
  - The pinned slot, the Inbox line, the palette and `g c` (with no Chief of Staff) open `?step=2`.
  - Closing the tab after step 1 lands on step 1 again at the next visit (the gate). Its radio group then preselects the credential the user just added: the newest with `created_by` = them, else the first. So it's still one press to step 2.
- **`next` is validated** as a same-origin path, or `/inbox` is used.

### 7.3 Layout shared by both steps (design §1–§2)
- **Frame:** the auth-page column: 24px Wordmark top left, **Sign out** top right, a 448px column centred about 96px from the top, 16px gutters on mobile.
  - It reuses `AuthCard`'s `min-h-svh` and `env(safe-area-inset-top/bottom)` padding, so the top line clears the status bar in the installed app.
  - Browser title "Set up · Open Factory".
- **Header:** "Step N of 2" always shows (P1), then an Archivo 22/700 heading and one muted help line.
  - Exception (CPO accepted): step 1's credentials-exist screen (§7.4) has no help line under its heading.
  - Step 2 always has "← Back"; step 1 has none.
- **Focus and keys:** focus moves to the heading on arrival at each step, and Tab then follows reading order. Enter submits where there is one field.
- **Buttons:** 32px on fine pointers, 40px on touch. The primary is graphite (steel in dark), never orange, and full-width on mobile.
- **Phone keyboard:** a focused field (API key, code, name) scrolls into view above it. Inputs use 16px text on touch.
- **Loading:** until every query a step needs resolves, it draws static skeleton plates at real size (DESIGN.md Empty states and loading), with Start or Continue disabled-shaped.
  - Step 1 needs `/api/credentials` and the live attempts (`GET /api/claude-sign-in`, `GET /api/codex-sign-in`). It never draws Idle rows first and then jumps to Waiting, which would also let a second click start a second attempt.
  - Step 2 needs `GET /api/onboarding`. Its skeleton includes a 48px avatar plate.
- **Load failure:** one crimson line, "Couldn't load this step.", and a ghost Retry. The heading and Sign out stay.

### 7.4 Step 1: Connect your AI account (design §3; P1: shown to everyone)
**One host owns the states:** `OnboardingConnect` (A5) runs the design §3.3 state machine for Claude, ChatGPT and the API-key expansion. It hosts `SignInPanel`/`useSignIn`, `ChatgptSignIn`/`useCodexSignIn` and `AddCredentialForm` (inline frame), and supplies the footer primary they leave to their host.
- **Idle:** the method rows.
- **Starting:** the pressed row shows a spinner and "Starting…"; the other rows are disabled-shaped.
- **Waiting:** replaces the rows, with the flow's instructions and Cancel. Elapsed time shows after 10 s.
- **Connected:** "Connected as <account>". **Continue** becomes the primary and takes focus. No auto-advance.
- **Failed:** a crimson line with the reason, and the rows return.
- **Cancelled:** back to Idle.
- While the API-key expansion is open, its **Connect** is the page's one primary. Continue is absent until something is connected.
- **Refresh:** the live attempts are per user, in memory, for 10 minutes for Claude and 5 for ChatGPT (`credentials/sign-in/attempts.ts:21`, `harnesses/codex/sign-in/device-login.ts:22`). A refresh resumes at Waiting or Connected. A server restart loses them, which is accepted (T8).

**No credential exists:** the three methods (design §3.1).

**Credentials exist:** the radio group (design §3.2), under the heading "Which AI account should it use?" with no help line (§7.3).
- The radios are "Use the factory's <Claude|Codex> account" (the account named from the credential's harness) and "Add my own". The muted line "Shared with everyone in this factory" sits under the radios.
- "Use the factory's <harness> account" is preselected. With several credentials, the first row is the existing credential Select. If they span harnesses it reads "Use a factory account" and each option names its harness.
- "Added by <name>" shows when `created_by` is set. Every credential that exists today has it null, so the line is omitted for those. It needs a new `credentials.created_by` column (a user id, nullable), set by `POST /api/credentials` and by the sign-in flows.
- "Add my own" reveals the three methods inside `OnboardingConnect`. A credential added there becomes the selected one.

**Continue** goes to `?step=2&credential=<name>`. **Back** from step 2 keeps `credential`, and the radio group preselects it.

### 7.5 Step 2: Meet your Chief of Staff (design §4)
- **`GET /api/onboarding?credential=&name=`** returns:
  - `chief: { ref }`: the ref of the derived id (§3.2), so the face shown is the face kept, across restarts too;
  - `defaultName: "Chief of Staff"`;
  - `handle`: the resolved handle for `name`, with the numeric suffix applied when taken;
  - `options`: the harnesses this credential can run (`[]` when its harness isn't installed, and then `models`, `recommendedModel` and `efforts` are empty/null too), the models with the recommended one, effort, and `runtime`: `"docker"` when Docker answers, else `"local"` when local runtimes are allowed, else `"unavailable"` (`chief-of-staff-service.ts` `preview`, `onboarding.ts` `onboardingSchema`). The preview never refuses for want of a runtime: `"unavailable"` is an HTTP 200, and only the create answers 409 `docker_unavailable`. `name` follows the create's display-name rule (trimmed, at most 80; over that is 400); blank means the default name.

  The web draws the face from `chief.ref` with the existing `botParts`.
- **The create** is `POST /api/me/chief-of-staff` (not under `/api/onboarding`). Its `harness` defaults to the credential's harness; an explicit harness that doesn't match the credential's is a 400 `config_invalid` that says so ("work is a Claude Code credential; @or-chief-of-staff runs on Codex."). The runtime is never the body's: Docker when it answers, else Local.
- **Name:** edited in place (design §4).
  - The display-name length rule applies, and an empty name reverts to the default.
  - While editing, the input has `aria-label="Name"`. The pencil is a 40px button labelled "Rename".
  - The handle line is the input's `aria-describedby`, not a live region. It is refetched when the name is committed (Enter or blur), never per keystroke, so the preview always equals the handle created (suffix included).
  - A name that slugs to nothing (e.g. "幕僚长", "🤖") gives `<owner-handle>-chief-of-staff`, never `<owner-handle>-`.
- **Options:** drawn only when a control has more than one value.
- **Runtime:** whenever it will be local, step 2 shows the read-only line "Runtime · Local · full access" with the warning badge (it is local only because Docker is missing).
  - Options never offers the runtime: Local is used only because Docker is missing, and then needs the Risk acknowledgement: a risk paragraph behind a left rule, plus one checkbox (CPO: no unsandboxed agent without consent).
  - Start is refused until the box is ticked, but stays enabled (DESIGN.md: validated on submit only, and no disabled primary). Pressing Start with the box unticked puts "Tick this to continue." in the checkbox's note line, moves focus to the checkbox, and creates nothing.
  - With runtime `"unavailable"` (neither Docker nor Local), step 2 doesn't offer Local or show the risk checkbox, and Start shows the design §4.2 sentence inline (the 409 `docker_unavailable` from create).
- **Start:** `POST /api/me/chief-of-staff` (§3.2). It navigates to `/agents/<ref>/chat` as soon as that returns, without waiting for the runtime.
  - **Pending:** the spinner and "Starting…". Skip, Back and the name edit are disabled-shaped, and elapsed time shows after 10 s.
  - **409 `chief_of_staff_exists`** (created in another tab): navigate to the existing chat. It's not an error.
  - **A rejected credential:** "That AI account was rejected." followed by the link "Choose another account", which goes back to step 1 and takes focus (CPO; wording per the A5 design review). Settings is behind the gate, so the design §4.2 sentence can't be used.
  - **Other errors:** inline per design §4.2. The name and Options survive.
- **Skip for now:** `POST /api/onboarding/skip` sets `skipped`, then goes to `next` or `/inbox`. A skipped user may come back at `?step=2` at any time.

### 7.6 Removed
- `GET /api/setup` (`routes/setup.ts`, `app.ts:852`).
- `features/setup/*`.
- Its consumers: `inbox.tsx:28,77`, `inbox-list.tsx:229`, `inbox-pane.tsx:576`, `narrow-item.tsx:60`, `_app.tsx:179`, and the `["setup"]` cache writes in `add-credential-form.tsx`, `new-profile-form.tsx` and `new-agent-sheet.tsx`.
- Its tests.

## 8. The Chief of Staff in the shell (A6)

- **The pinned slot** (design §6) sits in `app-sidebar.tsx` between the Search group (which ends at :216) and the nav's group (:219), rendered at :218, reading `me.chiefOfStaff` and the agent's live status.
  - Accessible name built from its display name: "<display name>, working, 2 unread". The placeholder row's name is "Meet your Chief of Staff", and it opens `/onboarding?step=2`.
  - It appears in the icon rail and as the first row of the mobile drawer.
  - It is excluded from `SidebarAgentTree` and the Agents index.
- **`g c`** (`global-shortcuts.tsx`, `shortcuts-sheet.tsx`, and DESIGN.md's Keyboard shortcuts bullet). The palette gets a Go-to entry, "Chief of Staff". With no Chief of Staff, both open step 2, and the entry reads "Meet your Chief of Staff".
- **The Inbox empty line:** an empty Inbox for a human with no Chief of Staff shows one muted "Meet your Chief of Staff" line linking to step 2 (design §6; the CPO amends 12.1 to this condition).
- **Starter rows** (design §5.2), in `chat-view.tsx`:
  - **When they show:** the thread is a Chief of Staff's and holds only the welcome. That's derived from the thread, so nothing is stored, and they leave instantly on the first send and never return.
  - **Variants:** the first human and invited humans see different rows. The server sends `starters: "first" | "invited"` on the chat page for a Chief of Staff. It derives this at render time from state: "invited" when the owner can see any persistent agent other than their Chief of Staff (the welcome's own count), counted as of the welcome's `created_at`, so an agent made after the welcome doesn't change its rows. The welcome and the rows read one helper, `otherAgents` (`apps/server/src/chief-of-staff/other-agents.ts:9`; used at `chief-of-staff-service.ts:134` and in `starters`, `agents/chat-store.ts:208–211`). Nothing is stored and no text is parsed.
  - **The third row** is "Schedule a daily summary" for both variants (the CPO, replacing "Connect a repo"). Copy is per the refreshed design §5.2.
  - **Fill, never send:** a click or Enter fills through the composer's draft store and never sends. If the composer holds a draft, the prompt goes on a new line and never replaces it.
  - **Focus:** it moves to the composer with the caret at the end, synchronously in the click handler so iOS raises the keyboard. "Hand me one thing" ends with a space.
  - **Accessibility:** each row is a button with `aria-describedby` on its second line. The reading order is welcome, rows, composer.
- **The header lock** (design §5.3): right after the agent name (`apps/web/src/features/agents/agent-header.tsx:168`), a 12px muted lock with `role="img"` and `aria-label="Only you can message this agent"`. On fine pointers the tooltip shows on hover; on touch, a tap shows it, with a 40px hit area.
- **Attributed sender:** a principal item with `private` renders as the default face plus `ownerLabel`, with no chip fill, link, hover card or handle, and it is not focusable.
  - **Sizes:** inline in prose, the chip's `min(1em,16px)`; 16px in Inbox rows and pickers; 20px as a sender in chat and session timelines (DESIGN.md Avatars).
  - **Truncation:** the label truncates before the time and keeps the full text in `title`.
  - **Where:** mentions, session timeline senders, task creator and assignee, Inbox rows, org toasts and push titles (visibility §7).
- **Locked Config sections** (§3.4) follow DESIGN.md Forms: a row never says "can't change".
  - Locked rows render as read-only lines with no Change, e.g. "Runtime · Docker", "Browser · Off". The runtime line keeps the "Local · full access" warning badge when it applies, and shows Change only for the owner's Local→Docker move.
  - One page-level note under the Config tabs, not one per section: "Most of a Chief of Staff's setup is built in. You can change its name, model, effort, credential and kits." While its runtime is Local, ", and move it to Docker" goes before the period (`apps/web/src/features/config/messages.ts:33`, rendered at `config-page.tsx:564`). Locked sections, Identity included, carry no note of their own. They are not disabled controls.
  - Agent details' Browser row reads "Off" and doesn't link to a Browser section.

## 9. Form requests (B1, B2)

Behaviour and every screen follow design §10. This section covers the data, the server and the rules. Every claim about today's code below was checked against `35a2e13b` (`feat/chief-of-staff-4`); line numbers are as of that commit.

### 9.1 `request_form` (MCP, every agent)
`request_form({ title, reason, fields })`:
- `title`: 1–80 characters.
- `reason`: 1–500 characters; whitespace is collapsed.
- `fields`: 1–8 entries, each `{ name, label, type: "text"|"choice"|"secret", required = true, options?, default?, for? }`.
  - **choice:** 2–20 options; `default` must be one of them.
  - **secret:** `name` is the env var. It must match `ENV_NAME` and not be reserved (`packages/shared/src/env-names.ts:11,44`, `isReservedEnvName`).
  - **`for`:** an agent arg; it names who receives the secret. It is limited to the requester or its reports, direct or indirect. A Chief of Staff may name any agent its owner can see (U4). A text or choice field takes no `for`.
  - **The receiver must be a persistent agent** (my call). A grant is an agent.yaml write, and `ConfigService` refuses spawned agents (`apps/server/src/agents/config-service.ts:382–388`, `assertConfigurable`: "Spawned agents can't be edited; terminate it instead.").
    - A spawned requester must name a persistent `for`, such as its spawner.
    - Otherwise the call is refused: "A spawned agent can't receive a secret; name a persistent agent with for."
- **Refused:**
  - duplicate field names: field names must be distinct, which also covers two secret fields with the same `(for, name)` (design 13.2);
  - two secret fields stored under the same key (`secretKeyFor`), even with different names (`packages/shared/src/form-requests.ts:209–230`, `requestFormArgsSchema`);
  - no human up the reporting line;
  - a requester archived or terminated by the time the request is stored ("You can't request forms: you were terminated.", the other tools' words). The request locks the requester's agent row (`FOR SHARE`), so an archive or terminate in flight either refuses it or withdraws it (§9.7).
- **The addressee** is `firstHumanUp(requester)`. For a Chief of Staff that is its owner.
- **Returns:** "Asked <human> (request <id>). Their answer arrives as a message; you can keep working."
- **Several open requests per agent** are allowed (decision 15).
- **Open requests are capped at 10 per agent** (`OPEN_CAP` in `apps/server/src/forms/form-service.ts`, checked in the insert's transaction). Agents can't withdraw, so without a cap one loop floods the addressee's Inbox; a request past its 24 hours (§9.7) does not count, so the cap frees on an answer or expiry.

### 9.2 Data
- **`form_requests`:**
  - `id`, `agent_id` (the requester), `user_id` (the addressee), `title`, `reason`, `fields jsonb`;
  - `state` in `open|answered|provided|declined|expired|withdrawn`;
  - `answers jsonb`: text and choice values, plus per secret field `{ mode: "new"|"existing", secretKey }`, never a value;
  - `decline_note`, `message_id`, `created_at`, `resolved_at`, `resolved_by`.
  - A CHECK covers the state, and a partial index on open requests.
- **The link:** `messages.form_request_id`, with a CHECK requiring `kind='system'` and `notice='form_requested'`, as with handoffs (`packages/db/src/schema/agents.ts:277`).
- **`secrets`:** add `provided_by` (a user id) and `provided_at`. They are set when a form creates a secret or replaces its value.
- **One shared module** (`packages/shared/src/form-requests.ts`) holds what server and card must agree on:
  - the field schema;
  - `looksSecret` (§9.5);
  - `secretKeyFor(envName)` (`GH_TOKEN` → `gh-token`);
  - the existing-secret match that preselects a picker option (a secret whose key equals `secretKeyFor(name)`, or whose display name equals the label, case-insensitive).

### 9.3 Two places, one request
- **Inbox:** `InboxStore.createHumanMessage({ kind: "system", notice: "form_requested", formRequestId, to: { userId } })`, in the tool's transaction.
  - `form_requested` joins the notify filter (`apps/server/src/inbox/inbox-store.ts:579–588`, which lists `agent_errored`, `loop_held` and `handoff_requested` today).
  - It stays unread until it is resolved or read (design §10.4).
  - `toEntries` attaches a `form` sub-object: `{ id, state, title, fieldCount, secretFieldCount, resolvedAt }`.
    - One rule (`secretsAsked` in `packages/shared/src/form-requests.ts`) for the row, the chat's speaker line and the push: when `secretFieldCount = fieldCount`, the count: "Asked for a secret" / "Needs a secret" for one, "Asked for 2 secrets" / "Needs 2 secrets" for more; otherwise "Asked for some details" / "Needs your input". Never a name.
    - **Provide** when `secretFieldCount = fieldCount`.
- **Chat:** a `form_request` kind in `chatEntrySchema`. `ChatStore.page` merges the requests between that user and that agent by `created_at`. The resolved block is the only history entry (design 13.5).
  - The request's `system` message is not a chat message (`unreadChats` counts `kind='message'` only, `inbox-store.ts:609–620`), so one request is one Inbox item, never also an unread chat.
- **Only the addressee ever sees the card.** Design §10.2's "read-only" state is dropped (CPO, for privacy).
- **Push** (design §10.5; `packages/shared/src/notification-copy.ts:135` `groupOf`, `:265` `burstsOf`):
  - group key `form:<agentRef>`;
  - body "Needs a secret" ("Needs 2 secrets"), "Needs your input" or "N requests";
  - shown, like a chat burst, while the requester's chat or the newest request's Inbox pane (`/inbox?item=<id>`) is visible: then not pushed;
  - title the requester's handle, or for a Chief of Staff to its owner, its display name;
  - opens `/inbox?item=<oldest open id>`.
- **Live:** every state change publishes `inbox_changed` to the addressee and `chat_changed` for that thread.

### 9.4 Routes (addressee only; anyone else gets 404)
- `GET /api/form-requests/:id`: the request with its fields and state.
- `GET /api/form-requests/:id/secrets`: the picker feed.
  - Per secret: `{ key, displayName, usedBy: <count of agents visible to the addressee> }`.
  - Per secret field: `{ newValueKey, replaces: boolean, preselect: key | null, grantedAs: <env name already mapped to each key on that field's receiving agent> }`. This is computed per field, because fields can name different receivers.
  - So the card knows before submit whether it shows "Replaces the current value; agents using it restart." or "@dev already has *GitHub token* as `GH_TOKEN`." (design §10.1).
  - Never a value, a length or a hint.
- `POST /api/form-requests/:id/answer`, body `{ answers: { [fieldName]: { value: string } | { secret: { mode: "new", value } | { mode: "existing", key } } | null } }`.
  - Pino wildcards match one level only, so the existing `*.value` and `*.*.value` paths (`apps/server/src/app.ts:246–264`) don't reach this body. B1 adds explicit redact paths: `req.body.answers.*.value` and `req.body.answers.*.secret.value`.
  - A test logs a failing answer request and asserts the value isn't in the output.
- `POST /api/form-requests/:id/decline`: `{ note? }`. Over 500 characters gives a 400; the card says "At most 500 characters." in the note line on submit.
- **The answer and decline routes check expiry themselves** (`created_at + 24h`), because the sweep only runs on the Scheduler tick.
- **A request that's no longer open** answers 409 `not_open` with `{ state, resolvedAt }`. The card turns into that state's resolved entry with the matching line, and anything typed is discarded:
  - "Already answered at 11:53."
  - "Already declined at 11:54."
  - "This request expired at 11:51."
  - "@dev no longer needs this."

### 9.5 The guard (design §10.3)
- `looksSecret(nameOrLabel)` in `packages/shared`: password, passphrase, token, API key, secret, private key or credential, case-insensitive, with common separators.
- The card and pane use it, and so does the tool's result: it adds a warning line when a text field looks like a secret: "Field X looks like a secret; ask for it as type secret."
- It never blocks.

### 9.6 Answering: atomic delivery (design 13.3)
All of these succeed together, or nothing changes:
1. **Validate:** required fields, choice membership, and the secret mode against what exists.
2. **For each secret field:**
   - The key a new value uses is `secretKeyFor(name)`. The rule matches **by key only**; display names never matter for replacing.
   - `new`, with no secret of that key: create it. The display name comes from the label, and `provided_by` is the addressee.
   - `new`, when a secret with that key exists: replace its value, and set `provided_by` to the addressee. Every agent using it restarts at its next idle moment: `SecretService.replaceValue` → `restartAll` → `runtimes.requestRestart` (`apps/server/src/secrets/secret-service.ts:205,51`, `apps/server/src/agents/runtimes.ts:550`). This was design 13.7, resolved by the CPO. The card has already said so (§9.4 `replaces`), and the human reached this path by switching away from the preselected existing secret.
   - `existing`: no value is touched.
3. **Grant each secret** to the receiving agent: set `secrets: { <ENV>: <key> }` in its agent.yaml through `ConfigService`, as the addressee (a human actor). That runs the normal change lines, notice and idle restart. If it's already granted under that name, nothing is written and nothing restarts. The grant is a standing one (decision 14).
4. **Resolve** the request (`answered`, or `provided` if every field is a secret). Resolve the Inbox item and publish.
5. **Tell the requester** with a `system` notice `form_answered`. It lists text and choice answers verbatim, secrets as "GH_TOKEN provided" (or "… provided for @dev" when `for` differs), and skipped optional fields as skipped.

**Order for atomicity:**
- The DB writes (secrets, request, inbox, notice) run in one transaction.
- The agent.yaml writes happen inside it, under the agent's config lock, after the secret rows. A file write that fails aborts the transaction.
- If the commit fails after a file was written, the previous file content is restored before the error returns.
- The builder may restructure this, but the guarantee holds.

**Secret values:** they pass only through the request handler into `SecretService`. They are never logged, never stored outside `valueEnc`, never echoed, and never placed in a notice.

### 9.7 Decline, expiry, withdrawal
- **Decline:** state `declined`, `decline_note` stored. The requester gets a `form_declined` notice with the note (human text, quoted as untrusted).
- **Expiry:** 24 hours from `created_at`, swept on the Scheduler tick like `HandoffService.expireDue` (`apps/server/src/viewports/handoffs.ts:205`, wired at `apps/server/src/app.ts:532` and `apps/server/src/scheduling/scheduler.ts:32,313`), and checked by the routes too (§9.4). The state becomes `expired`, and the requester gets a `form_expired` notice ("It can ask again").
- **Withdrawal:** when the requester is archived or terminated, every open request becomes `withdrawn` (U3). It never happens on a re-ask.

### 9.8 Web (B2)
- **One `FormRequest` component** for the chat card and the Inbox pane (`apps/web/src/features/inbox/inbox-pane.tsx:412–416`, the `PaneBody` dispatch, `/inbox?item=`, full-width below 1024px). It has every state in design §10.2 except read-only (§9.3). It has the secret modes and picker (§10.1), the guard and mobile (§10.6).
- **The restart line** (design §10.2, 13.8): an answered or provided entry with a provided secret shows one muted polite line, "@dev is restarting to use it" ("@dev and @builder are restarting to use them"; "@dev, @builder and 1 more …" past two), naming only this request's secret receivers (the requester, or a field's `for`) that the viewer can see, while each has `restartPending` or is `queued` in the live agents list, and only within 10 minutes of `resolvedAt` (a timeout, no poll). A receiver leaves the line once it runs again; nothing shows on a reload once they are up, or for a text-only answer (`apps/web/src/features/forms/form-request.tsx:1141`, receivers from `secretReceivers` at `form-request-state.ts:315`).
- **Field values** live only in component state:
  - no draft store, URL or query cache;
  - cleared on submit and on a failed secret submit.
- **The masked multi-line secret field** (there is none today: `PasswordInput`, used at `apps/web/src/features/settings/forms/shared.tsx:54,87`, is a single-line `<Input type="password"|"text">`, `apps/web/src/components/password-input.tsx:11–12`):
  - a `textarea` with `-webkit-text-security: disc`, one line tall at rest, growing to six;
  - `autocomplete="off"`, `autocorrect="off"`, `autocapitalize="off"`, `spellcheck={false}`, `data-1p-ignore`, `data-lpignore="true"`;
  - 16px text on touch;
  - the reveal eye hides it again on blur and on submit;
  - trailing whitespace and newlines are trimmed.
  - **Browsers without `-webkit-text-security`** (check Firefox at build time): a single-line `type=password` whose paste handler keeps the pasted newlines in state.
  - **The B2 PR's test plan** includes a manual check on iOS Safari and Android Chrome that the keyboard doesn't suggest or learn the value, and that password managers don't offer to save it.
- **Motion:**
  - a card collapses to its resolved entry instantly, with no height animation, and the timeline keeps its scroll place;
  - a card or resolved entry that arrives live fades in over 150ms (opacity only), never on load;
  - Decline's expansion is instant;
  - under reduced motion, spinners stop and the label carries the meaning.
- **Phone keyboard:** a focused field in a tall card scrolls into view above both the keyboard and the composer (`scroll-margin-bottom` = the composer's height).
- **Settings → Secrets:** "Provided by <name> · <date>" as the row's second line when `provided_by` is set (design §10.7).

## 10. Testing

Per AGENTS.md: observable behaviour, failure cases, and a crossing test for every security boundary. By area:
- **Visibility:** the table in the visibility spec.
- **`actsAsHuman`:** each human-only check refuses a regular agent and allows a Chief of Staff. One `test.each` per policy file.
- **Locks:**
  - archive, `reports_to` change and reporting to a Chief of Staff are refused, whoever asks;
  - a second Chief of Staff gives 409;
  - owner disable stops it, and start is refused while disabled.
- **The welcome:** stored at create with the right facts (N excludes other people's Chiefs of Staff), delivered as context on the first batch.
- **Action rows:**
  - a create by a Chief of Staff stores a row and publishes `org_action` to its owner;
  - others get only the four broadcast kinds;
  - a refused create stores a failure row;
  - a turn's rows come after its last message;
  - no row holds a secret value (grant a secret, assert the row text).
- **Onboarding:**
  - the gate redirects a pending user with `next`;
  - `?step=2` without a usable credential redirects to step 1;
  - skip sets `skipped`;
  - Start creates and lands in the chat, and a 409 lands in the existing chat;
  - the face ref shown at step 2 equals the created agent's ref;
  - the handle preview equals the created handle, including a suffix and an empty slug;
  - a refresh during Claude sign-in resumes Waiting, and no Idle rows are shown first.
- **Form requests:**
  - tool validation refusals;
  - only the addressee can read or answer;
  - delivery is atomic (a failed grant leaves no secret and no state change);
  - "already granted" doesn't restart;
  - expiry is enforced by the route before the sweep;
  - the 409 carries the true state;
  - withdrawal;
  - the push copy holds no title, label, value or secret name;
  - the value never reaches logs, notices or chat entries.

## 11. DESIGN.md amendments

These are design §12, applied by the PR that builds each piece, with these changes:

| Amendment | PR | Change from design §12 |
|---|---|---|
| 12.1 Empty states, and the setup steps removed | A5 | The line shows on "an empty Inbox for a human with no Chief of Staff" (CPO) |
| 12.2 Onboarding | A5 | Delete "; one step when the human already has a credential to use". After "a radio group (graphite radios)" add "preselecting the factory's account; "Add my own" reveals the methods". Add: "Step N of 2" always shows, and step 2 has Back |
| 12.3 Navigation slot | A6 | — |
| 12.4 Starter rows, action rows, attributed sender | A6; action rows in A4 | "org management" → "a loosened permission mode". Add tasks and schedules to the objects, and "assigned" and "removed" to the verbs. Credential assign is a sensitive effect row (CPO). Attributed sender: add the collision rule ("Or L.'s Chief of Staff", then the full name) |
| 12.5 Form request | B2 | Drop the read-only state (CPO) |
| 12.6 Push copy | B1 | — |
| 12.7 Don'ts | A5 (sign-in rows) and B2 | The new Don't reads "Don't show a secret's value anywhere, or its name in a push." (CPO). The matching Do for harness labels ("in those three places") adds "and onboarding's sign-in rows" |
| 12.8 Agent views lock | A6 | — |
| Keyboard shortcuts bullet | A6 | Add `g c` |
| Layout → Two panes (full-width notices below 1024px) | B2 | Add form requests |

## 12. Builder's calls
- The exact module layout for `chiefOfStaffSection` and the role templates' wording. The templates are short; the CPO may tune their copy.
- Refusals map a tool to the verb it attempted in `TOOL_ACTIONS` (`chief-of-staff/org-actions.ts:133`). A new write tool must be added there, or its refusal records no row; a test checks that every write tool a Chief of Staff is offered has an entry (`chief-of-staff/org-actions.db.test.ts:623`). Successful restarts are recorded from the MCP tool (`mcp/tools/restart-agent.ts:158`).
- Action rows come from their own query, not the thread query, and are placed by turn: `actions()` (`agents/chat-store.ts:219–322`) places each row with `placeAction` (`agents/chat-placement.ts:42`, called at `chat-store.ts:289`). Form requests are merged into the page in memory by `created_at`: `forms()` (`agents/chat-store.ts:330–347`) reads the agent's requests to this user in the page's window, and `page` adds each under its `created_at` key and sorts the page (`chat-store.ts:181–184`).

## 13. Decisions rated 3/5 or lower (for Or's end review)
| # | Decision | Rating |
|---|---|---|
| Q1 | Projects register a host path; cloning from a git URL is a follow-up. The CPO replaced the "Connect a repo" starter with "Schedule a daily summary" | 3 |
| Q2 | No transcript or chat reading tools in v1; this narrows decision 9's wording | 3 |
| Q3 | A Chief of Staff's own form request may grant secrets to it, despite its locked env | 3 |
| Q4 | Tasks (create, assign, status) get action rows too | 3 |
| Q5 | Ask-first cases: archiving and Browser-on dropped; changing another human's agents and replacing a secret's value added | 3 |
| N1 | Others see the default face from the ref; an owner-changed avatar doesn't reach them | 3 |
| R1 | Action rows are `messages` rows (`kind='system'`, `notice='chat_action'`, `action jsonb`), not a separate `chat_actions` table | 3 |
| R2 | Actions are recorded on one path at the service boundary (`OrgActions.emit`), with refusals in `toolErrorOf`, not by per-tool MCP wrappers | 3 |
| R3 | A Chief of Staff's id is a uuidv5 of its owner's user id, so step 2's face is the face kept; there is no reservation store | 3 |
| G3 | Which starter rows show is derived from the welcome's own count as of its `created_at`; nothing is stored | 3 |

The CPO's clarifications 12–19 settled every UX item; nothing is pending.
