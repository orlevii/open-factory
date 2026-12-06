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
| A1 | `feat/cos` | The Chief of Staff agent (server): schema, create and rename, locks, built-in instructions, welcome, owner disable, manage_org removed, `actsAsHuman` permission predicate (§3) |
| A2 | `feat/cos-2` | Visibility (server), per the visibility spec, plus `reply` |
| A3 | `feat/cos-3` | Parity tools (server) (§5) |
| A4 | `feat/cos-4` | Action rows: frames, storage, chat rendering, toasts (server+web) (§6) |
| A5 | `feat/cos-5` | Onboarding: flag, gate, `/onboarding`, setup steps removed (server+web) (§7) |
| A6 | `feat/cos-6` | The Chief of Staff in the shell: pinned slot, `g c`, palette, Inbox line, starter rows, header lock, attributed-sender rendering (web) (§8) |
| B1 | `feat/cos-7` | Form requests (server) (§9) |
| B2 | `feat/cos-8` | `FormRequest` (web), Settings → Secrets "Provided by" (§9) |

Stack B follows A for now (the CTO may run it in parallel once A2 exists). Each PR carries its DESIGN.md amendments (§11).

## 3. The Chief of Staff (A1)

### 3.1 Data
- `agents.chief_of_staff boolean not null default false`.
- CHECK `NOT chief_of_staff OR kind = 'persistent'`.
- Partial unique index on `(reports_to) WHERE chief_of_staff`, so there is one per human.
- The owner is `reports_to`, a human principal (decision 5). There is no owner column.
- `agents.manage_org` and its CHECK are dropped.

### 3.2 Create, rename, locks
- **Create: `POST /api/me/chief-of-staff`** `{ id, displayName, credential, harness?, model?, effort? }`.
  - Only for the signed-in human, and only if they have none: a second create is 409 `chief_of_staff_exists`.
  - `id` is the reservation from onboarding (§7.4). An unknown or foreign reservation is 400.
  - The handle is derived: `<owner-handle>-<slug(displayName)>`, with a numeric suffix when taken (U1, E1).
  - Runtime: Docker when available. Otherwise local if `allowLocalRuntime`, else 409 with the design §4.2 sentence.
  - No profile is copied. Its config is built-in (§3.4).
  - Sets the owner's onboarding flag to `done` in the same transaction.
  - Writes the welcome (§3.5).
- **Rename:** through the normal identity save (`displayName`). The handle is unchanged after creation.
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
  - the agent policy (`AGENT_EDITABLE` and frozen fields, `packages/shared/src/agent-policy.ts`), so a Chief of Staff may write runtime, image, permission mode and `browser`, add or re-point tier-2 secret and env names (`agent-policy.ts:233–239`; plain `secrets`/`env` edits are already allowed), and remove deny/ask rules;
  - the local runtime (`agent-service.ts:617–658`, `profile-index.ts`, `kit-index.ts`);
  - config repair (`config-service.ts:533`);
  - `config-validate.ts:293`;
  - unarchive (`agent-service.ts:1128`);
  - task permission (`tasks/permission.ts`).
- **What stays human-only**, with no tool and no `actsAsHuman` path: inviting and disabling users, typing a secret or credential value, and the Claude and ChatGPT sign-in flows (decision 7).
- `restart_agent` reaches any agent for a Chief of Staff, which replaces the manage_org branch.
- **Each refactored check** keeps its refusal test for a regular agent and gains the Chief of Staff case.

### 3.4 Its config and built-in instructions
- **Changeable** by its owner and by itself: display name, model with effort, credential and kits. A changed credential is what rescues it when its credential is removed.
- **Locked:** role and instructions, `settings.json`, `mcp.json`, skills, env and projects, plus runtime, image, permission mode, `browser` and the warm window. Its capabilities come only from kits (decision 5, Q3).
- **What's in its config, written once at create** (my call):
  - `agent.yaml`: `credential`, `model`, `effort`, `kits: []`, the runtime chosen at create, and nothing else;
  - `settings.json` and `mcp.json`: the harness's defaults for a new blank agent;
  - `config/AGENTS.md`: empty and unused.

  The role is not a file. `chiefOfStaffSection` renders it into the instructions at every start, so a factory upgrade updates every Chief of Staff with no migration.
  - **One exception:** a secret granted to it through its own form request uses the normal grant (§9.6). It shows under "Used by" like any grant.
  - Locked writes are refused: "A Chief of Staff's <file or key> is built in."
  - Config (web) shows the locked sections read-only, without the AGENTS.md editor.
- **The instructions** are built into the factory: a `chiefOfStaffSection` in `workspace/instructions.ts` replaces `managingOrgSection` and holds its role. It covers:
  - What it is: it builds and runs the factory for its owner, and others can't message it first.
  - The org tools (today's text, updated for §5), plus "agents you create report to <owner> unless asked otherwise".
  - **Ask first (decision 10, Q5), as a principle with cases.** Ask the owner in chat before a step that can't be undone, that other people will see or feel, or that widens what an agent can reach outside its sandbox. Otherwise act; the action row discloses it.
    - Cases: local runtime or unsandboxing; loosening a permission mode; granting a secret or credential to an agent; deleting anything; removing a credential; changing factory settings; changing or restarting an agent that reports to another human; replacing a secret's value.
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
  - the invited version, with N other agents visible to the owner (other people's Chiefs of Staff excluded) and up to two handles as mentions.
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
- `create_agent`: `reports_to` optional (§3.2); runtime `local` allowed via `actsAsHuman`.
- `write_agent_file`, `write_profile_file`, `write_kit_file`: frozen fields and `browser` allowed via `actsAsHuman`.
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
- **schedules:** create, update, cancel;
- **tasks:** create, assign, status change.

Messages get no row; they are speech.

### 6.2 Storage and frames
- **New table `chat_actions`:** `id`, `agent_id` (the Chief of Staff), `user_id` (its owner), `verb`, `subject_kind`, `subject` (a ref or a name), `effect` (a sentence for sensitive changes, or null), `failed boolean`, `reason`, `created_at`. It holds no values, ever.
- **One recorder:** a wrapper around every org tool handler for a Chief of Staff caller. On success it records what the service returned. On a refusal or error it records `failed` with the refusal sentence.
- **Config writes:** effect lines come from the existing change lines (`restart-changes.ts`, `config-changes.ts`). The sensitive ones get a plain effect and a Review link (design §7): "Turned on Browser for @dev", "Unsandboxed @dev", "Granted GitHub token to @dev", "Loosened permissions for @dev".
- **`org_action`** (`packages/shared/src/ws.ts:146`) widens its `action` enum to these verbs plus `subject_kind`. It is published for Chief of Staff actors, with `by` = its ref. Who receives it (my call):
  - **Its owner** gets every verb. Their chat updates from `chat_changed`, and toasts follow §6.3.
  - **Everyone else** gets only today's four broadcast kinds (`agent_created`, `agent_archived`, `agent_unarchived`, `profile_created`), under the attributed sender (visibility §5). Nobody else gets a toast for an update, a setting or a task.
  - **A change whose subject is the Chief of Staff itself** (its own credential, model or kits) goes to its owner only.
- **`ChatStore.page`** merges `chat_actions` for (owner, Chief of Staff) by time, as a new `chatEntrySchema` kind `action`, the same way `turn_outcome` is merged.

### 6.3 Web
- Rendering per design §7:
  - one 28px muted line per action;
  - runs of more than five collapse to "and N more", linking to the list;
  - failures get a crimson glyph and text.
- **Toasts** (`org-toasts.ts`):
  - inside its chat: none;
  - its owner elsewhere: "<display name> created @x";
  - others: "<owner label> created @x".

  Open goes to the subject, never to it.

## 7. Onboarding (A5)

### 7.1 The flag
- `users.onboarding text not null default 'pending'`, CHECK in `pending|skipped|done`.
- Existing users get `pending` too: P1 gives one flow for everyone, with no special case and no backfill.
- `GET /api/me` (`meSchema`) returns `onboarding` and `chiefOfStaff: { ref, displayName } | null`. The pinned slot reads these.

### 7.2 The gate
- **Redirect:** `_app.tsx` `beforeLoad` redirects to `/onboarding?next=<path+search>` while `onboarding === 'pending'`.
- **Sign-in and sign-up** (`sign-in.tsx:70`, `sign-up.tsx:141`) change from `/inbox` to `/`, so the gate decides.
- **`/onboarding`** is a top-level route beside `sign-in.tsx`, outside the shell, with its own session guard. If the flag is `done`, it redirects to `next` or `/inbox`. A `skipped` user may open it, at step 2 by default.
- **`next` is validated** as a same-origin path, or `/inbox` is used.

### 7.3 Step 1: Connect your AI account (design §3; P1: shown to everyone)
**No credential exists:** the three methods, inline (design §3.1).
- Sign in with Claude reuses `useSignIn` and `SignInPanel`. Sign in with ChatGPT reuses `useCodexSignIn` and `ChatgptSignIn`. "Use an API key or token" reuses `AddCredentialForm` in its inline frame.
- States follow design §3.3.
- **Refresh:** `GET /api/claude-sign-in` and `GET /api/codex-sign-in` already return the user's live attempt (held per user in memory, 10 min). A refresh resumes at "Waiting" or "Connected". A server restart loses it, which is accepted (T8).

**Credentials exist:** the radio group (design §3.2). "Use the factory's <harness> account" is preselected; with several credentials it's the existing credential Select. "Added by <name>" needs a new `credentials.created_by` column (a user id, null for none), set by `POST /api/credentials` and by the sign-in flows. "Add my own" reveals the three methods.

**Continue:** carries the chosen credential to step 2 as `?credential=<name>`, so a refresh keeps it.

### 7.4 Step 2: Meet your Chief of Staff (design §4)
- **`GET /api/onboarding`** returns:
  - `reservation: { id, ref }`: a UUID held per user in memory and reused until creation, so the avatar shown is the avatar kept. A server restart issues a new one, which is accepted;
  - `defaultName: "Chief of Staff"`;
  - the handle preview rule;
  - `options`: the harnesses this credential can run, the models with the recommended one, effort, and whether there's a runtime choice.

  The web draws the face from `reservation.ref` with the existing `botParts`.
- **Name:** edited inline. The handle preview follows `<owner-handle>-<slug>`; the server adds the suffix on conflict.
- **Options:** shown only when a control has more than one value.
- **Start:** `POST /api/me/chief-of-staff` (§3.2), then navigates to `/agents/<ref>/chat` as soon as it returns, without waiting for the runtime. Errors appear inline (design §4.2).
- **Skip for now:** `POST /api/onboarding/skip` sets `skipped`, then goes to `next` or `/inbox`.
- **Back** to step 1, and **Sign out**, are on both steps.

### 7.5 Removed
- `GET /api/setup` (`routes/setup.ts`, `app.ts:852`).
- `features/setup/*`.
- Its consumers: `inbox.tsx:28,77`, `inbox-list.tsx:229`, `inbox-pane.tsx:576`, `narrow-item.tsx:60`, `_app.tsx:179`.
- Its tests.

## 8. The Chief of Staff in the shell (A6)

- **The pinned slot** (design §6) sits in `app-sidebar.tsx` between the Search group (:224) and the nav (:226), reading `me.chiefOfStaff` and the agent's live status.
  - With none, it shows "Meet your Chief of Staff", which opens `/onboarding`.
  - It appears in the icon rail and as the first row of the mobile drawer.
  - It is excluded from `SidebarAgentTree` and the Agents index.
- **`g c`** (`global-shortcuts.tsx`, `shortcuts-sheet.tsx`). The palette gets a "Chief of Staff" Go-to entry.
- **The Inbox empty line:** with no Chief of Staff, one muted "Meet your Chief of Staff" line linking to step 2 (design §6).
- **Starter rows** (design §5.2), in `chat-view.tsx`:
  - Shown when the thread is a Chief of Staff's and holds only the welcome. That's derived from the thread, so nothing is stored, and they never return after the first send.
  - A click or Enter fills the composer and never sends.
  - The first human and invited humans see different variants, chosen by the welcome's facts. The server sends `starters: "first" | "invited"` on the chat page for a Chief of Staff.
  - The third row is **"Schedule a daily summary"** for both variants (the CPO, replacing "Connect a repo"). Copy is per the refreshed design §5.2.
- **The header lock** (design §5.3): a 12px muted lock with the tooltip "Only you can message this agent".
- **Attributed sender:** a principal item with `private` renders as the 20px default face plus `ownerLabel`, with no chip, link or hover card. It is used wherever a principal renders: mentions, session timeline senders, task creator and assignee, Inbox rows and org toasts.

## 9. Form requests (B1, B2)

Behaviour and every screen follow design §10. This section covers the data, the server and the rules.

### 9.1 `request_form` (MCP, every agent)
`request_form({ title, reason, fields })`:
- `title`: 1–80 characters.
- `reason`: 1–500 characters; whitespace is collapsed.
- `fields`: 1–8 entries, each `{ name, label, type: "text"|"choice"|"secret", required = true, options?, default?, for? }`.
  - **choice:** 2–20 options; `default` must be one of them.
  - **secret:** `name` is the env var. It must pass the env-name rules and not be reserved (`env-names.ts`).
  - **`for`:** an agent arg; it names who receives the secret. It is limited to the requester or its reports, direct or indirect. A Chief of Staff may name any agent its owner can see (U4). A text or choice field takes no `for`.
  - **The receiver must be a persistent agent** (my call). A grant is an agent.yaml write, and `ConfigService` refuses spawned agents (`config-service.ts:374–380`).
    - A spawned requester must name a persistent `for`, such as its spawner.
    - Otherwise the call is refused: "A spawned agent can't receive a secret; name a persistent agent with for."
- **Refused:**
  - two secret fields with the same `(for, name)` (design 13.2);
  - duplicate field names;
  - no human up the reporting line.
- **The addressee** is `firstHumanUp(requester)`. For a Chief of Staff that is its owner.
- **Returns:** "Asked <human> (request <id>). Their answer arrives as a message; you can keep working."
- **Several open requests per agent** are allowed (decision 15).

### 9.2 Data
- **`form_requests`:**
  - `id`, `agent_id` (the requester), `user_id` (the addressee), `title`, `reason`, `fields jsonb`;
  - `state` in `open|answered|provided|declined|expired|withdrawn`;
  - `answers jsonb`: text and choice values, plus per secret field `{ mode: "new"|"existing", secretKey }`, never a value;
  - `decline_note`, `message_id`, `created_at`, `resolved_at`, `resolved_by`.
  - A CHECK covers the state, and a partial index on open requests.
- **The link:** `messages.form_request_id`, with a CHECK requiring `kind='system'` and `notice='form_requested'`, as with handoffs.
- **`secrets`:** add `provided_by` (a user id) and `provided_at`. They are set when a form creates a secret or replaces its value.

### 9.3 Two places, one request
- **Inbox:** `InboxStore.createHumanMessage({ kind: "system", notice: "form_requested", formRequestId, to: { userId } })`, in the tool's transaction.
  - `form_requested` joins the notify filter (`inbox-store.ts:526`).
  - It stays unread until it is resolved or read (design §10.4).
  - `toEntries` attaches a `form` sub-object: id, state, title, `asksSecretOnly`.
- **Chat:** a `form_request` kind in `chatEntrySchema`. `ChatStore.page` merges the requests between that user and that agent by `created_at`. The resolved block is the only history entry (design 13.5).
- **Push** (design §10.5, `notification-copy.ts`):
  - group key `form:<agentRef>`;
  - body "Needs a secret", "Needs your input" or "N requests";
  - title the requester's handle, or for a Chief of Staff to its owner, its display name;
  - opens `/inbox?item=<oldest open id>`.
- **Live:** every state change publishes `inbox_changed` to the addressee and `chat_changed` for that thread.

### 9.4 Routes (addressee only; anyone else gets 404)
- `GET /api/form-requests/:id`: the request with its fields and state.
- `GET /api/form-requests/:id/secrets`: the picker feed. Per secret: `{ key, displayName, usedBy: <count of agents visible to the addressee>, grantedAs: <env name already mapped to this key on the receiving agent, or null> }`. It also returns, per secret field, `newValueKey` (the key a new value would use, §9.6) and `replaces: boolean`, so the card shows "Replaces the current value; agents using it restart." before submit (design §10.1). Never a value, a length or a hint.
- `POST /api/form-requests/:id/answer`, body `{ answers: { [fieldName]: { value: string } | { secret: { mode: "new", value } | { mode: "existing", key } } | null } }`. Pino wildcards match one level only, so the existing `*.value` paths (`app.ts:237–255`) don't reach this body. B1 adds explicit redact paths: `req.body.answers.*.value` and `req.body.answers.*.secret.value`. A test logs a failing answer request and asserts the value isn't in the output.
- `POST /api/form-requests/:id/decline`: `{ note? }`, up to 500 characters.
- **A resolved request** answers 409 `already_resolved`, with `resolvedAt` ("Already answered at 11:53.").

### 9.5 The guard (design §10.3)
- `looksSecret(nameOrLabel)` in `packages/shared`: password, passphrase, token, API key, secret, private key or credential, case-insensitive, with common separators.
- The card and pane use it, and so does the tool's result: it adds a warning line when a text field looks like a secret: "Field X looks like a secret; ask for it as type secret."
- It never blocks.

### 9.6 Answering: atomic delivery (design 13.3)
All of these succeed together, or nothing changes:
1. **Validate:** required fields, choice membership, and the secret mode against what exists.
2. **For each secret field:**
   - The key a new value uses is derived from the env name alone (`GH_TOKEN` → `gh-token`). The rule matches **by key only**; display names never matter.
   - `new`, with no secret of that key: create it. The display name comes from the label, and `provided_by` is the addressee.
   - `new`, when a secret with that key exists: replace its value, and set `provided_by` to the addressee. Every agent using it restarts (design 13.7, resolved by the CPO). The card has already said so (§9.4 `replaces`), and the human reached this path by switching away from the preselected existing secret.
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
- **Expiry:** 24 hours from `created_at`, swept on the Scheduler tick like `HandoffService.expireDue`. The state becomes `expired`, and the requester gets a `form_expired` notice ("It can ask again").
- **Withdrawal:** when the requester is archived or terminated, every open request becomes `withdrawn` (U3). It never happens on a re-ask.

### 9.8 Web (B2)
- **One `FormRequest` component** for the chat card and the Inbox pane (`inbox-pane.tsx:408` dispatch, `/inbox?item=`). It has every state in design §10.2, the secret modes and picker (§10.1), the guard, mobile (§10.6) and the read-only state.
- **Field values** live only in component state:
  - no draft store, URL or query cache;
  - cleared on submit and on a failed secret submit;
  - the secret field is masked and multi-line, with `autocomplete="off"`.
- **Settings → Secrets:** "Provided by <name> · <date>" as the row's second line when `provided_by` is set (design §10.7).

## 10. Testing

Per AGENTS.md: observable behaviour, failure cases, and a crossing test for every security boundary. By area:
- **Visibility:** the 26-row table in the visibility spec.
- **`actsAsHuman`:** each human-only check refuses a regular agent and allows a Chief of Staff. One `test.each` per policy file.
- **Locks:**
  - archive, `reports_to` change and reporting to a Chief of Staff are refused, whoever asks;
  - a second Chief of Staff gives 409;
  - owner disable stops it, and start is refused while disabled.
- **The welcome:** stored at create with the right facts (N excludes other people's Chiefs of Staff), delivered as context on the first batch.
- **Action rows:** a create by a Chief of Staff stores a row and publishes `org_action`; a refused create stores a failure row; no row holds a secret value (grant a secret, assert the row text).
- **Onboarding:**
  - the gate redirects a pending user with `next`;
  - skip sets `skipped`;
  - Start creates and lands in the chat;
  - the reservation is stable across GETs;
  - a refresh during Claude sign-in resumes "Waiting".
- **Form requests:**
  - tool validation refusals;
  - only the addressee can read or answer;
  - delivery is atomic (a failed grant leaves no secret and no state change);
  - "already granted" doesn't restart;
  - expiry and withdrawal;
  - the push copy holds no title, label, value or secret name;
  - the value never reaches logs, notices or chat entries.

## 11. DESIGN.md amendments

These are design §12, applied by the PR that builds each piece:

| Amendment | PR |
|---|---|
| 12.1 Empty states, and the setup steps removed | A5 |
| 12.2 Onboarding | A5, with P1's change: drop "one step when the human already has a credential to use"; both steps always show, and step 1 is the radio group when a credential exists |
| 12.3 Navigation slot | A6 |
| 12.4 Starter rows and attributed sender | A6; action rows in A4 |
| 12.5 Form request | B2 |
| 12.6 Push copy | B1 |
| 12.7 Don'ts | A5 (sign-in rows) and B2 (secret names) |
| 12.8 Agent views lock | A6 |

## 12. Builder's calls
- The exact module layout for `chiefOfStaffSection` and the role templates' wording. The templates are short; the CPO may tune their copy.
- How the org-tool wrapper maps tools to verbs (§6.2).
- Whether `chat_actions` and `form_requests` merge into `ChatStore.page` in SQL or in memory per page.

## 13. Decisions rated 3/5 or lower (for Or's end review)
| # | Decision | Rating |
|---|---|---|
| Q1 | Projects register a host path; cloning from a git URL is a follow-up. The CPO replaced the "Connect a repo" starter with "Schedule a daily summary" | 3 |
| Q2 | No transcript or chat reading tools in v1; this narrows decision 9's wording | 3 |
| Q3 | A Chief of Staff's own form request may grant secrets to it, despite its locked env | 3 |
| Q4 | Tasks (create, assign, status) get action rows too | 3 |
| Q5 | Ask-first cases: archiving and Browser-on dropped; changing another human's agents and replacing a secret's value added | 3 |
| N1 | Others see the default face from the ref; an owner-changed avatar doesn't reach them | 3 |
