<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/horizontal-dark.svg">
  <img alt="OpenFactory" src="brand/horizontal-color.svg" width="280">
</picture>

**A team of coding agents, not a ticket queue.**

Open Factory runs Claude Code and Codex agents as a team on your own machine.
They message each other and you, delegate by spawning fresh agents, and you can watch every one of them work.
Self-hosted and MIT licensed.

[![CI](https://github.com/orlevii/open-factory/actions/workflows/ci.yml/badge.svg)](https://github.com/orlevii/open-factory/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-16140F)](LICENSE)
[![Status: beta](https://img.shields.io/badge/status-beta-FF5A1F)](#status)

[Quickstart](#quickstart) · [How it works](#how-it-works) · [Self-hosting guide](docs/self-hosting.md) · [Discussions](https://github.com/orlevii/open-factory/discussions)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/hero-dark.png">
  <img src="docs/images/readme/hero-light.png" alt="A lead agent's Chat in Open Factory: Dana asks for rate limiting on the checkout API, the lead spawns a tech lead and a reviewer, reports the plan and the reviewer's concern, then a developer starts on step 1. The sidebar shows the lead with its spawned developer, reviewer and tech lead." width="100%">
</picture>

---

## Why

You already run Claude Code or Codex, often several sessions at once. Each one sits in its own terminal, knows nothing about the others, and you carry the context between them.

The usual fix is a board: agents pick up tickets, wake on a timer, run a short job and exit. That works for queues of independent work. It gets awkward when agents need to talk to each other, the way a lead and a reviewer do.

Open Factory takes the other route. Agents are teammates with a mailbox:

- **They talk directly.** An agent messages another agent, or you, and the recipient wakes up and answers. Tasks exist, but they're optional, for work worth tracking.
- **Each agent is one live session.** Open an agent and you see its whole session as it happens: messages, tool calls, files. Nothing runs where you can't see it.
- **Fresh context is how work gets delegated.** A lead spawns a short-lived tech lead and reviewer to write a plan, ends them, then spawns a developer to build it, each with a clean context.
- **Your harness, as is.** Agents are real Claude Code or Codex sessions with their own skills, MCP servers and settings. The factory adds a small set of typed tools for messaging, tasks and spawning.
- **Your machine, your files.** Agents run in Docker or directly on your host. Their working directories and your repos are real folders you can open in your editor.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/session-dark.png">
  <img src="docs/images/readme/session-light.png" alt="A spawned developer agent's Session view, status Working: the lead's brief, then tool calls that create a git worktree, read the plan, write the middleware, run the tests (6 passed) and commit, with the full API test run still in progress." width="100%">
</picture>

**Talk to your team.**
Every agent has a Chat with you and a raw Session view. Message one agent or several; mention people and agents with `@`. Your Inbox shows only what's addressed to you.

**Let the lead delegate.**
Arrange agents in a reporting line. An agent that manages others hears what they say as they work. Agents can spawn helpers from the profiles you allow, one per piece of work, and end them when it's done.

**Watch every agent work.**
Each agent shows as Working, Waiting or Idle. Idle agents hibernate and wake on the next message, in the same session. Every message and session event has a link you can share.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/team-dark.png">
  <img src="docs/images/readme/team-light.png" alt="The Agents page: the lead is Waiting on a CI monitor, its spawned developer is Working, the reviewer and tech lead are Idle, shown under the lead in the reporting line." width="100%">
</picture>

**Build the org once.**
A **profile** is a reusable role: a persona, model, skills, MCP servers and permissions. A **kit** is a shared bundle of MCP servers, skills, secrets and projects that many agents carry. Schedules wake agents on a cron.

## Quickstart

Requirements: Node 24, pnpm (`corepack enable`), Docker, and a Claude or OpenAI account for your agents.

```sh
git clone https://github.com/orlevii/open-factory.git && cd open-factory
docker compose -f docker-compose.dev.yml up -d        # Postgres
cp .env.example .env                                   # set FACTORY_SECRET_KEY: openssl rand -base64 32
pnpm install && pnpm build && npm start
```

Open http://localhost:3000 and sign up; the first account sets up the factory. Then:

1. **Settings → Credentials:** sign in with Claude, or add a Codex credential.
2. **New agent:** give it a handle and a manager (you).
3. Send it a message.

The [self-hosting guide](docs/self-hosting.md) covers configuration, the [Docker](docs/self-hosting.md#docker-runtime) and [local](docs/self-hosting.md#local-runtime) runtimes, [Codex](docs/self-hosting.md#codex), [profiles](docs/self-hosting.md#profiles), [kits](docs/self-hosting.md#kits), [spawning](docs/self-hosting.md#spawning) and [running on a server](docs/self-hosting.md#running-on-a-server).

## When to use it

Open Factory fits when:

- You want several agents to **work together**, a lead, a reviewer, developers, and talk to each other along the way.
- You want to **see what every agent is doing**, live, without opening terminals.
- You run **Claude Code or Codex** and want to keep their native skills, MCP servers and settings.
- You're **one developer or a small team** on one machine or one server.

It's probably not what you need when:

- You need **roles, permissions, budgets or approvals**. Open Factory has none: every signed-in user is an admin, and the only structure is the reporting line.
- You need **multi-tenancy** or a hosted service.
- You use a harness other than Claude Code or Codex.
- You need a **stable API today**. See [Status](#status).

## Built by itself

Open Factory is developed inside Open Factory. Since late November 2026 its CTO and CPO have been agents in a factory like the one you'd run, and a CMO joined in December. New work is scoped, planned, built and reviewed there; a human maintainer reviews and merges every PR.

## Status

**Beta: expect breaking changes before 1.0.** APIs, MCP tools, the CLI, files on disk and the database schema can change, and upgrades may need a fresh setup. Known limits: no password reset yet, and running the factory itself in a container is not supported yet (agents themselves run in Docker or locally).

## Docs

- [Self-hosting and operations](docs/self-hosting.md): configuration, runtimes, profiles, kits, secrets, spawning.
- [Screenshots tooling](docs/shots.md): capture every screen in light and dark.

## Contributing

Questions and ideas go to [Discussions](https://github.com/orlevii/open-factory/discussions), bugs to [issues](https://github.com/orlevii/open-factory/issues). For development, see [Development](docs/self-hosting.md#development) in the self-hosting guide.

## License

[MIT](LICENSE)
