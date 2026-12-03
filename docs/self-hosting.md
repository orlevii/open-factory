# Self-hosting and operations

The full reference for running Open Factory: configuration, runtimes, the agent listener, profiles, kits, secrets and spawning. For what Open Factory is, see the [README](../README.md). Original design: [S1 foundation spec](superpowers/specs/2026-11-18-s1-foundation-design.md).

Agent containers use the [base image](../images/base/README.md) (`ghcr.io/orlevii/open-factory/base`).

## Prerequisites

- Node 24
- pnpm via `corepack enable`
- Docker (for Postgres)

## Quickstart

```
docker compose -f docker-compose.dev.yml up -d
cp .env.example .env   # set FACTORY_SECRET_KEY: openssl rand -base64 32
pnpm install && pnpm build && npm start
```

Then open http://localhost:3000 and sign up: the first person to sign up needs no invite and bootstraps the factory (see "Users and invites"). `npm start` never builds. Run `pnpm build` again after pulling.

## Configuration

Environment variables (`npm start` loads `.env` if present):

| Var                  | Required | Default                    | Notes                                                                                                                                        |
| -------------------- | -------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`       | yes      | none                       | Postgres URL                                                                                                                                 |
| `FACTORY_SECRET_KEY` | yes      | none                       | min 32 chars; root key, see "Secret key". The placeholder from `.env.example` is rejected; generate one with `openssl rand -base64 32`       |
| `FACTORY_HOME`       | no       | `~/open-factory`           | leading `~` expanded, resolved to an absolute path. Not created in this version                                                              |
| `PUBLIC_URL`         | no       | `http://localhost:${PORT}` | http(s) URL; its origin is the better-auth base URL and trusted origin. Open the app at exactly this origin (`127.0.0.1` is not `localhost`) |
| `DEV_WEB_ORIGIN`     | no       | `http://localhost:5173`    | Vite dev server origin, trusted only when `NODE_ENV` is not `production`                                                                     |
| `PORT`               | no       | `3000`                     |                                                                                                                                              |
| `HOST`               | no       | `127.0.0.1`                | fail-closed default; servers set `HOST=0.0.0.0` explicitly                                                                                   |
| `LOG_LEVEL`          | no       | `info`                     | pino level                                                                                                                                   |
| `NODE_ENV`           | no       | none                       | `production` disables pretty logs and the dev origin allowance                                                                               |
| `FACTORY_CLAUDE_BIN` | no       | `claude`                   | path to the `claude` executable agents run                                                                                                   |
| `FACTORY_HOST_CLAUDE_DIR` | no | `~/.claude` | the Claude folder on this machine; host skills are read from its `skills/` subfolder (named in an agent's `skills:` list), and a leading `~` is expanded |
| `FACTORY_ALLOW_LOCAL_RUNTIME` | no | `false` | `true` lets agents with `runtime: local` start; see "Local runtime" |
| `FACTORY_DEFAULT_IMAGE` | no | `ghcr.io/orlevii/open-factory/base:latest` | image for Docker agents that set no `image:` |
| `FACTORY_DOCKER_CLAUDE_BIN` | no | `claude` | path to Claude Code inside the container image |
| `FACTORY_CODEX_BIN` | no | `codex` | path to the `codex` executable on this machine; see "Codex" |
| `FACTORY_DOCKER_CODEX_BIN` | no | `codex` | path to Codex inside the container image |
| `FACTORY_CLI_BUNDLE` | no | `apps/cli/dist/open-factory.js` in the repo | the bundled CLI mounted into containers |
| `FACTORY_AGENT_PORT` | no | `PORT + 1` | port of the agent listener, the separate surface agents call (see "Agent listener") |
| `FACTORY_AGENT_HOST` | no | loopback, plus the Docker bridge gateway on Linux | comma-separated IP addresses the agent listener binds; replaces the default list. The only way to bind `0.0.0.0` or `::` |
| `FACTORY_AGENT_URL` | no | `http://host.docker.internal:${FACTORY_AGENT_PORT}` | how containers reach the agent listener (`OPEN_FACTORY_URL` in the container). Local agents always use `http://127.0.0.1:${FACTORY_AGENT_PORT}` |

The member-update debounce, the warm window and the loop guard are set in the app under Settings → Factory, not in the environment.

## Run an agent

1. Start Postgres and the server: `docker compose -f docker-compose.dev.yml up -d`, then `pnpm dev` (or the Quickstart above), and sign up (the first sign-up bootstraps the factory; later ones need an invite). Docker must be running on the machine that runs the server.
2. In **Settings**, add a credential: Credentials → Add credential → Sign in with Claude (needs python3 on the server); pasting a token still works. Agents never use your own `~/.claude` login; each runs with its own config dir under `FACTORY_HOME`, with the credential named in its `agent.yaml`. Every agent names its own credential; with exactly one credential, creating an agent fills it in.
3. Optional: register a project (a git repo on this machine) so agents can be granted access to it.
4. Create an agent in two fields: a handle and its manager (New agent in the sidebar). Harness, handle and manager are on the main form; runtime, credential and everything else are under More options. A blank agent gets its role in Configure.
5. Optional: start from a profile instead. Create one in the UI, as a folder under `~/open-factory/profiles/<name>/` (see "Profiles"), or with **Save as profile** on any agent's Configure page, then pick it in From profile. The profile is copied into the agent's own configuration (see "Agent configuration"). Send the agent a message.

An agent that is idle is hibernated: its process is stopped (a Docker agent's container is stopped, not removed), and the next message wakes it with the same session. An agent stays warm for its warm window (`warm_window_minutes` in its `agent.yaml`; an agent that omits it follows the factory warm window, Settings → Factory, 70 unless changed) after it becomes idle, and it never hibernates while it is mid-turn, has a background task running or has a cron of its own scheduled.

## Docker runtime

Docker is the runtime for new agents that don't pick one. Each agent gets one container, created on its first wake, stopped when it hibernates and started again on the next wake. Claude Code runs inside it as a non-root `agent` user, with only the agent's working directory (`agents/<ref>/workspace`), the projects it was granted and its skills mounted. Its `config/` is never mounted. Files the agent writes in a granted repo are owned by your host user.

- **Image.** An agent's `image:` wins, otherwise `FACTORY_DEFAULT_IMAGE` (`ghcr.io/orlevii/open-factory/base:latest`, see the [base image](../images/base/README.md)). The factory runs images, it never builds them: the value is any Docker reference, used as written (a bare name such as `playwright` is a local Docker tag). For development, build the image locally and set `FACTORY_DEFAULT_IMAGE=open-factory-base:dev`.
- **Pulls are explicit.** The factory pulls an image only when it is missing locally, once per image reference, when an agent wakes. It never updates a tag that is already present; pull a newer image yourself when you want one. While it pulls, the agent shows as queued ("Pulling the image..."). An image that is missing and can't be pulled fails the start: "Image `<ref>` isn't available locally and couldn't be pulled."
- **No sudo.** Containers run with `no-new-privileges`, so `agent` cannot become root. If an agent needs system packages, build your own image `FROM` the base image with `docker build`, and set it as the agent's `image:`.
- **Re-creation wipes `/home/agent`.** The container is removed and re-created on a wake when its grants (mounts) or its image changed. Shell history, `gh` login state, `known_hosts` and caches in `/home/agent` are lost. Keep credentials in secrets, and the working directory is never affected.
- **Reaching the factory.** Containers call the factory's agent listener at `FACTORY_AGENT_URL` (`http://host.docker.internal:<agent port>` by default). See "Agent listener" for Linux, compose, rootless Docker and firewalls.
- **CLI bundle.** The bundled CLI is mounted into containers, so run `pnpm build` first; a Docker agent will not start without it.

`pnpm smoke:docker` is a live check, not part of `pnpm test`: it runs a real Claude in a real container (build the image as `open-factory-base:dev` first) and needs an OAuth token in `~/.open-factory-spike/oauth-token`.

## Agent listener

Agents don't use the human API. They message each other and the humans through the factory MCP (`send_message`, `list_peers`), served on a second, minimal HTTP surface, the agent listener: only `/mcp` and `/api/status`, no cookies, no browser routes. Each agent process gets its own token (`OPEN_FACTORY_AGENT_TOKEN`), valid only while that process runs; a request without a valid token gets `401`, and one carrying an `Origin` header (a browser) gets `403`.

- **Port.** `FACTORY_AGENT_PORT`, `PORT + 1` by default (`3001`).
- **Bind list.** By default `127.0.0.1`, plus, when the server runs on Linux and Docker is reachable, the Docker bridge gateway (for example `172.17.0.1`): the address `host.docker.internal` resolves to in a default-bridge container. The default list never contains `0.0.0.0`. Docker Desktop (macOS, Windows) routes `host.docker.internal` to the host's loopback, so loopback alone works there. Only loopback and the bridge subnet may connect; anything else is closed before a byte is read.
- **Who can reach it.** Other containers on the default bridge can reach the agent listener, not only agents. The per-process token protects it: without a live agent token a request gets `401` and `/api/status` returns only the version.
- **When the gateway can't be used.** The factory binds the gateway Docker reports even while `docker0` has no carrier (no container attached yet, the usual state at boot). When that address is not local to the factory (Docker Desktop for Linux, rootless Docker, a remote `DOCKER_HOST`, the factory itself in a container), or Docker reports no private gateway, the factory logs one warning and stays on loopback. A custom `host-gateway-ip` is not detected: `host.docker.internal` then resolves to an address the factory doesn't listen on. In these cases set `FACTORY_AGENT_HOST` to the address `host.docker.internal` resolves to in your containers. With **rootless Docker** the bridge lives in Docker's own network namespace, so that address is not on a host interface: set `FACTORY_AGENT_HOST` and `FACTORY_AGENT_URL` to an address both sides share. `FACTORY_AGENT_HOST=0.0.0.0` binds every interface; the token is then the only protection and the boot says so. While the local runtime is allowed, `FACTORY_AGENT_HOST` must include `127.0.0.1` (or `0.0.0.0`): local agents call the factory there.
- **The factory in a container.** Not supported yet. Agent containers always run on Docker's default bridge, so they can only reach the factory at an address the default bridge can reach. If you run the factory in a container anyway, publish its agent port and set `FACTORY_AGENT_URL` to that published port as the bridge sees it, for example `FACTORY_AGENT_URL=http://host.docker.internal:<published port>`.
- **Host firewalls.** A firewall that drops traffic from `docker0` blocks agents (their MCP connection fails, so they can't message anyone; the session may say the factory tools didn't connect). With ufw: `ufw allow in on docker0 to any port <agent port>`.

`pnpm smoke:messaging` is a live check, not part of `pnpm test`: real Claude (haiku) agents `lead`, `ada` and `bob` with humans `or` and `sam` exercise agent-to-agent messages with a wake, batched member updates, an urgent interrupt, `list_peers` and a message to `@humans`. It runs Docker agents on `open-factory-base:dev` (run `pnpm build` first); `pnpm smoke:messaging --local` runs them on the host instead. It needs Postgres and an OAuth token in `~/.open-factory-spike/oauth-token`, and uses a throwaway database and `FACTORY_HOME`.

## Local runtime

`runtime: local` runs Claude Code directly on your machine as you, with no sandbox, in auto permission mode. It is an opt-in: set `FACTORY_ALLOW_LOCAL_RUNTIME=true`. While it is off, local agents show why instead of starting, and the profile validator warns about `runtime: local`. Only the person who runs the server can change it; no API or UI session can.

- `HOME` is yours, so your host git config and credential helpers apply (only the commit name and email are the agent's).
- Push over HTTPS with a token: create a secret (for example "GH_TOKEN token") in Settings → Secrets, then assign it in the agent's `secrets:` as `secrets: { GH_TOKEN: <key> }`. `SSH_AUTH_SOCK` is not passed to agents, so SSH remotes won't authenticate.
- Set `FACTORY_CLAUDE_BIN` if `claude` isn't on your PATH. Creating an agent needs the harness's CLI on the host (`claude` on PATH or `FACTORY_CLAUDE_BIN`), even for a Docker-only factory.

## Codex

Codex is the second harness, chosen when an agent or profile is created. Install `codex` on the host (needed for local Codex agents and the model list) and set `FACTORY_CODEX_BIN` if it isn't on your PATH. Docker agents run the Codex pinned in the base image, with its code-mode host binary beside it.

- **Docker or local.** Docker is the default. A local Codex agent runs directly on your machine with full access: no approval prompts, no sandbox. Forbidden commands are a guard against mistakes, not a boundary. Only a human can choose it, after ticking an acknowledgement, and it still needs `FACTORY_ALLOW_LOCAL_RUNTIME=true`. Local agents may also see the host user's `~/.agents/skills` and `/etc/codex/skills`; no config key excludes them.
- **Credentials.** Codex agents use an OpenAI API key (recommended, especially for large fleets) or a ChatGPT sign-in. The ChatGPT device sign-in is **untested and beta**: it has not been run against a real ChatGPT account. It needs device authorization turned on first, in ChatGPT → Settings → Security. The factory keeps one `auth.json` per ChatGPT account and shares it with every Codex agent that uses it; if Codex rejects it twice in a row, the agent shows "Sign in again".

## Running agents and the cap

The max running agents setting (Settings → Factory, default 8) limits how many agent processes run at once, warm idle ones included. An agent that wakes while every slot is taken waits in a first-in, first-out queue and shows as queued. To free a slot sooner, the factory hibernates the least recently active idle agent early, before its warm window ends. Agents that are mid-turn, have background tasks or have crons are never chosen, and neither is one with an open handoff request or a takeover of its browser. A request has no expiry in this version: a forgotten one keeps its agent awake, and holds a slot, until a hand-back (or the agent ends).

**Rate limits.** When Claude reports that a credential's limit is rejected, the factory pauses that credential until the reported reset time (30 minutes if none is reported). Agents on it keep their messages queued, and idle ones hibernate. At the reset, an agent that was cut off mid-turn gets a notice from `@factory` that the limit reset, ahead of any pending messages.

**Crashes.** If an agent's process dies with work in flight (an open turn, a background task or a cron), the factory tries one automatic resume, started with a notice from `@factory` that says what was lost. If that fails, or the process was idle, nothing retries on its own: the agent shows as errored and a human acts. If the factory itself restarts while an agent was working, the agent resumes the same way on the next boot.

**Restart and Start a new session.** On an errored agent, **Restart** makes one more attempt with the same session (the agent gets a notice that you restarted it). If the session can't be resumed ("No conversation found"), use **Start a new session** instead (`POST /api/agents/<slug>/reset-session`): pending notices are dropped, and your pending messages become the first turn of a fresh Claude session. The old session file stays on disk. Restart is not offered while the local runtime is disabled for a local agent.

## Profiles

A profile is a folder under `${FACTORY_HOME}/profiles/<name>/`. The folder name is the profile's permanent name; `display_name` is the editable label.

```
profile.yaml      description (required, one line, 1-200 characters), display_name, runtime, image, permission_mode, model, effort, kits, skills, secrets (an `ENV: key` map), env, warm_window_minutes
AGENTS.md         the persona
settings.json     optional, Claude Code settings (permissions, hooks, ...; never env)
mcp.json          optional, MCP servers
skills/<name>/    optional, skills only agents from this profile have (SKILL.md)
files/            optional, copied into the agent's working directory
avatar.svg        optional, the avatar copied into each agent at create
```

A profile is a starting point: creating or spawning an agent copies it into the agent's `config/`, and editing a profile later changes no existing agent. The required description is what a spawner reads when it picks a profile for `spawn_agent`. Projects and `may_spawn` are never part of a profile; they are set per agent. A profile may name an optional `credential` (of its own harness), which an agent spawned from it uses.

Settings apply as written: profiles and agent config are authored by the factory's operators. The factory owns `permissions.defaultMode`, keeps Claude's default `autoMode` rules (`$defaults`, so autoMode lists extend the defaults and can't replace them), appends granted project paths to `additionalDirectories`, and writes `claudeMdExcludes`.

## Kits

A kit is a shared, ordered bundle of capabilities: MCP servers, skills, env, secrets and projects (no persona, permissions or run settings). Unlike a profile, a kit is live: agents carry it by name in `kits:` in their `agent.yaml`, and editing the kit changes every agent that carries it. A kit is a folder under `${FACTORY_HOME}/kits/<name>/`; the folder name is the kit's permanent name (to fix a typo, create a new kit, reassign, delete the old one) and `display_name` is the editable label.

```
kit.yaml          description, display_name, env, secrets (an `ENV: key` map), projects
mcp.json          optional, MCP servers
skills/<name>/    optional, skills (SKILL.md)
```

- **The `default` kit** is built in, always first, and ships empty. It can't be deleted or removed from an agent; humans edit it.
- **One merge rule.** An agent's effective MCP servers, skills, env, secrets and projects are the `default` kit, then its kits in order, then the agent's own, and the last layer wins per key. Configure shows each value's source and marks a collision as information.
- **Kit edits restart carriers.** Changing a kit, or the order of an agent's kits, restarts every agent that carries it when idle, with a notice listing what changed (the one restart rule below).
- **Spawning.** A kit's secrets are granted to every agent that carries it and, through a profile's `kits:`, to the agents spawned from that profile, even when the spawner lacks them. Only secrets cross: a kit's projects are not passed to spawned agents (they get their spawner's projects).
- **Who can change them.** A kit carried by a local-runtime agent (or a local profile) is human-only to change. Other kits can be edited by humans and by agents with `manage_org`.
- **Where.** The Kits page (`g x`), the Kits section of an agent's or profile's Configure, `/api/kits` (`GET/POST`, `GET/DELETE /api/kits/:name`, `PUT /api/kits/:name/files` with `{ files: { <file>: { content, baseHash } } }`, which writes every file or none), and the `manage_org` tools `list_kits`, `get_kit`, `create_kit`, `write_kit_file` and `delete_kit` (refused while a kit is carried; never `default`). The other org tools are `list_profiles`, `get_profile`, `create_profile`, `write_profile_file`, `delete_profile`, `get_agent`, `create_agent`, `update_agent`, `write_agent_file` and `list_org_resources`.

## Secrets

A secret has a display name (editable, a label only), a permanent lowercase `key` (a slug that never changes) and a value. Agents and profiles assign secrets to environment variables with an `ENV: key` map: `secrets: { GH_TOKEN: acme-bot-token }`. Renaming a secret's display name changes no environment variable and restarts nobody; changing its value, or an agent's `ENV: key` map, restarts the agents that use it (directly or through a kit) when idle. Kits assign secrets the same way, and a kit's secrets reach every agent that carries it. API: `GET/POST /api/secrets`, `PATCH /api/secrets/:key` (display name), `PUT /api/secrets/:key/value`, `DELETE /api/secrets/:key`.

## Agent configuration

Each agent owns a folder `${FACTORY_HOME}/agents/<ref>/`:

```
config/           agent.yaml, AGENTS.md (the persona), settings.json, mcp.json, avatar.svg, skills/<name>/
workspace/        the working directory: AGENTS.md (the agent's own notes), .claude-config/ (generated, Claude's state)
```

- **`config/` is outside the container.** Only `workspace/` is mounted into a Docker agent (bundled skills from `config/skills/<name>` are mounted read-only, one folder each). The agent can't change its persona or config; humans change it in Configure, and manage_org agents with the `write_agent_file` org tool.
- **No factory defaults for run settings.** An unset `model` or `effort` is the harness's own default, an unset `image` is `FACTORY_DEFAULT_IMAGE`, and every persistent agent names its `credential` in `agent.yaml`. A manage_org agent can change an existing agent's credential; the agent restarts when idle. Only the warm window, the member-update debounce and the loop guard are factory settings (Settings → Factory); an agent can override the warm window.
- **Runtime is fixed at creation.** `runtime` in `agent.yaml` is resolved when the agent is created (the pick, else the profile's, else docker) and no API, tool or form changes it afterwards.
- **Harness is fixed at creation.** The harness (Claude Code or Codex) is chosen when the agent or profile is created and can't change afterwards. `harness:` is a required key in `agent.yaml` and `profile.yaml`. Create needs the harness's CLI on the host (`claude` on PATH or `FACTORY_CLAUDE_BIN`, `codex` on PATH or `FACTORY_CODEX_BIN`), even for Docker-only factories.
- **One restart rule.** Any change to a live agent's effective config (its files, a kit it carries, a secret it uses, a factory setting it follows) restarts it when it is idle, never mid-turn, on the same session, with a notice listing what changed. If a turn is cut off anyway (Restart now, a crash, shutdown), the next start resumes the session with a fixed notice: "You were restarted mid-turn; your last turn was cut off. Before repeating any action, check whether it already took effect, then continue."

## Spawning

An agent can spawn a fresh agent for one piece of work with `spawn_agent` (profile, optional suffix, description, brief) and end it with `terminate_agent`. The call returns at once. The spawned agent reports to its spawner, gets the brief as its first message, and its text reaches the spawner as updates. Its handle is `<profile>-<suffix>-<random>` (or `<profile>-<random>` with no suffix), where `<random>` is five random characters the server adds, so use the handle or mention the call returns; handles are never reused.

- **Who can spawn.** Only persistent agents whose `agent.yaml` lists `may_spawn` (the profiles they may spawn from); it is off by default and set at creation or later in Configure. Only those agents get the two tools. Spawned agents can't spawn, can't be edited and can't be anyone's manager. A spawner with live spawned agents can't be archived until they are terminated.
- **Inheritance.** A spawned agent gets exactly its profile's permissions: its permission mode and deny rules are its profile's, whatever its spawner holds. Its credential is its profile's, copied into its `agent.yaml`; else, if its spawner runs on the same harness, its spawner's, followed live; else the spawn is refused (`Profile <name> has no credential for <Harness>. Set one on the profile.`), so a Claude Code agent can spawn a Codex profile that carries a Codex credential, and the other way round. It gets all of its spawner's projects, regardless of its profile; it gets its profile's own secrets and its profile's kits' secrets in full, even ones its spawner lacks (shown as a consent note when you allow a profile in `may_spawn`). A spawner in Docker can't spawn a local agent, and no local agent is spawned while the local runtime is off. When a spawner's credential changes, only the spawned agents that follow it restart (a child with its profile's credential keeps it); when its projects change, all of them do, when idle, with a notice listing what changed. `spawn_agent` returns a `note` naming whatever was not passed on. Kits' projects are not passed on. MCP servers, skills, the image and the model come from the spawned agent's own profile, copied into its `config/` at spawn, and the agent carries the profile's kits live.
- **TTL.** A spawned agent with no activity for 3 days (no turn ended, no process started, nothing delivered) is terminated by the factory. Only an agent with no running process and no queued wake is terminated; one waiting on a rate-limit reset is skipped. This is a fixed rule that counts wall-clock time: after the factory has been down or asleep for 3 days or more, idle spawned agents are terminated on the first sweep (every 10 minutes, and once at boot).
- **Terminate.** The spawner, a human (**Terminate** in the UI, `POST /api/agents/<slug>/terminate`) or the TTL ends a spawned agent from any state: its process stops, its container is removed, its pending messages are rejected and its session becomes read-only. Persistent agents are archived, not terminated.
- **Workspace grace and pinning.** A terminated agent's working directory (its files and Claude session files) is deleted 3 days after it was terminated, another fixed wall-clock rule. Its session stays readable in the UI. **Pin** on a terminated agent (`PUT /api/agents/<slug>/workspace-pin`, `DELETE` to unpin) keeps the working directory until you unpin it; unpinning after the 3 days deletes it at the next sweep.
- **Worktrees and branches spawned agents make are never deleted.** They are repo state and may hold unpushed work: clean them up yourself.
- **Ended agents.** The agent list hides archived and terminated agents; `GET /api/agents?ended=only` lists them (`ended=exclude` is the default).

`pnpm smoke:spawning` is a live check, not part of `pnpm test`. A real Claude (haiku) lead spawns an agent, hears its reply and terminates it. Then it runs the full scenario: it spawns a tech lead and a proxy reviewer, who message each other and write `plan.md` into a temp git repo; it terminates both and spawns a developer, who commits on a branch in its own worktree. It runs Docker agents on `open-factory-base:dev` (run `pnpm build` first); `pnpm smoke:spawning --local` runs them on the host instead. It needs Postgres and an OAuth token in `~/.open-factory-spike/oauth-token`, and uses a throwaway database and `FACTORY_HOME`.

## Running on a server

Set `HOST=0.0.0.0` **and** `PUBLIC_URL=https://your.host`, put TLS in front, and open the app at exactly `PUBLIC_URL` (`localhost` is not `127.0.0.1`). Also set `NODE_ENV=production`: development logging uses `pino-pretty` (a devDependency), and `NODE_ENV` also gates trust of `DEV_WEB_ORIGIN`.

### Users and invites

The first person to sign up needs no invite; after that, sign-up needs an invite link from Settings → Users (7-day, single use). Disable a user in Settings → Users to sign them out everywhere.

Behind a reverse proxy, login rate limiting and session IP addresses see the proxy's IP, not the client's: the server uses the socket address and ignores any `X-Forwarded-For` the client sends. All clients behind the proxy then share one rate-limit bucket. This stays the case until a trust-proxy setting exists.

## Secret key

`FACTORY_SECRET_KEY` derives the session-signing key and the future secret-encryption key. Rotating it signs everyone out and requires re-encrypting stored secrets.

## Viewports

A viewport lets people watch an agent's browser from the agent's page and take it over, for example to type a password or a 2FA code. While a person drives, the factory holds the agent paused. Local and Docker agents both can share a browser. For a Docker agent the factory reaches the browser inside the container by running a small `node` bridge there as `agent`, so the agent's image needs `node` (the base image has it). Watching never starts a stopped container.

### Share a browser

The agent starts its own browser with `agent-browser`, then registers it:

1. Start the browser daemon detached, with `--idle-timeout 0`. Without it the daemon exits after an hour without commands.
2. Read the stream port with `agent-browser stream status --json`. The port is assigned by the OS and changes with each daemon.
3. Call `register_viewport` with kind `agent-browser` and that port. Call it again if the port changes.

Don't keep the browser alive with a background shell or monitor. Those count as background work and block every takeover. `register_viewport` is refused while a person has the browser, and for a local agent when another live local agent already registered the same port. A Docker agent's port is on its own container's loopback, so it isn't checked against other agents. The tool does not probe the port: an unreachable one shows "Can't reach the browser" in the view.

### Watch and take over

Open the agent's page and switch to the Browser view. Everyone signed in can watch. The view is read-only until someone takes over.

- **Take over** pauses the agent: its open turn is interrupted and anything sent to it is held. You then drive the browser with mouse and keyboard.
- **Stop and take over** appears when the agent has background tasks running. Takeover is refused while they run. This button stops them, and they can't be restarted. The agent is told you stopped them. If one of them started the browser, the browser stops too.
- Everyone watching sees whatever the page shows while you type, so a password you type is hidden only if the page masks it.
- **Hand back** ends the takeover. You can add a note ("logged in"), which the agent reads when it wakes. Held messages follow it.
- The takeover also ends by itself after 10 minutes without input, or when the driver's connection has been gone for 2 minutes. The agent is told which.
- If the factory restarts during a takeover, the takeover ends and the agent is told.
- A hibernated Docker agent's view says "<agent> is hibernated; its browser stopped with it." Its browser stopped with its container, and watching doesn't wake it. When the agent next wakes and registers its browser again, the view reconnects by itself.

An agent that needs a person at its browser calls `request_handoff` and ends its turn. The request goes to the person it names, or by default to the first person up its reporting line, as an Inbox item, and is resolved on hand back. Cancelling a takeover leaves the request open. An agent has one open request at a time: a new one replaces the old, whose Inbox item is marked read. While a request is open the agent doesn't hibernate, and Stop crons waits for the hand-back.

### Crons while paused

A session cron that fires while a person has the browser is skipped, not replayed. So is any other turn the factory didn't start, such as a background task finishing. When the agent wakes, its notice lists what it skipped, so it can catch up. Messages, wakes, scheduled messages and task messages are not skipped. They are held and delivered after the notice.

### Limits

While you drive, the factory pauses the agent, but it can't stop a process the agent started earlier. An agent that prepared in advance (a detached process, a fake stream) could record what you type.

1. The agent owns the browser: it keeps the logged-in session, and it can read anything the page shows after hand-back.
2. An agent that prepared beforehand could record what you type: a process it detached on a local runtime, or a fake stream on the registered port. The factory pauses the agent, not every process it started. Full isolation is out of scope.
3. The browser can die with the agent's runtime:
   - Docker: hibernating stops the container, and the browser with it. An open request or a takeover keeps the agent awake, but an agent that hibernates otherwise must reopen and re-register its browser on its next wake. A hibernated Docker agent's browser can't be watched.
   - Local: a crash, a Restart or an escalated stop (SIGKILL) reaps the processes the runtime recorded, which can include the browser daemon. A clean hibernate doesn't reap.
   - "Stop and take over" stops the background tasks one by one through Claude Code and keeps the process. A task that started the browser takes the browser with it, and the confirm dialog says so.
4. The daemon exits after an hour without commands unless the agent sets `--idle-timeout 0`.
5. A session cron that fires during a takeover is skipped.

### Security

- Only signed-in people reach the stream, through the same auth as the app's WebSocket. Agents can't connect to it.
- Typed input is never logged or stored. It is not in events, log lines or queues.
- The browser's port is never shown in the UI.
- Only frames, page info and status go to the viewer, and only validated mouse and key input goes back.

## Development

- `pnpm dev`: server on :3000, Vite on :5173 with a proxy. Open :5173.
- `pnpm test`: needs the compose Postgres.
- `pnpm typecheck`
- `pnpm lint` / `pnpm lint:fix`
- `pnpm db:generate` after schema changes.

## CLI

```
node apps/cli/dist/open-factory.js login|status|logout|help
```

Config lives at `${XDG_CONFIG_HOME:-~/.config}/open-factory/cli.json` (mode 0600). `OPEN_FACTORY_URL` and `OPEN_FACTORY_TOKEN` override the file.

`login` must use the server's exact `PUBLIC_URL` origin (`localhost` is not `127.0.0.1`): the CLI sends that origin to satisfy better-auth's origin checks.

## Limitations

- No password reset (#2).
