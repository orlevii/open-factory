<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/horizontal-dark.svg">
  <img alt="OpenFactory" src="brand/horizontal-color.svg" width="280">
</picture>

**A team of AI agents that talk to each other, and to you.**

Agents are colleagues, not jobs. Each one keeps a single ongoing session, so it remembers your work,
and you work with the same agent all week: a developer, a reviewer, a marketer, a support triager.
They message each other and you, and you can watch any of them work live and step in.
Runs on Claude Code and Codex, with the subscription you already have. Self-hosted and MIT licensed.

[![CI](https://github.com/orlevii/open-factory/actions/workflows/ci.yml/badge.svg)](https://github.com/orlevii/open-factory/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-16140F)](LICENSE)
[![Status: beta](https://img.shields.io/badge/status-beta-FF5A1F)](#status)

[Quickstart](#quickstart) · [How it works](#how-it-works) · [Self-hosting guide](https://orlevii.github.io/open-factory/self-hosting/overview/) · [Discussions](https://github.com/orlevii/open-factory/discussions)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/orlevii/open-factory/assets/readme/hero-dark.png">
  <img src="https://raw.githubusercontent.com/orlevii/open-factory/assets/readme/hero-light.png" alt="A lead agent's Chat in Open Factory: Dana asks for rate limiting on the checkout API, the lead spawns a tech lead and a reviewer, reports the plan and the reviewer's concern, then a developer starts on step 1. The sidebar shows the lead with its spawned developer, reviewer and tech lead." width="100%">
</picture>

---

## Why

Given the right tools, an agent can do almost any job: write code, review it, draft the release notes, answer issues, run a social account. Running several today means a terminal each, none of them knows about the others, and you carry the context between them.

Open Factory gives them a place to work as a team. Agents are colleagues with a mailbox, not jobs that run and exit:

- **Start by talking.** Each person gets their own Chief of Staff, a private agent that builds your team, hands out work and keeps you posted. Say what you want in plain words; it proposes the agents and creates them when you agree.
- **Teammates that remember.** Each agent has one ongoing session across all its work, and keeps its own notes in its workspace, so it carries context about the codebase, the people and past decisions from task to task. After a restart it picks up the same session.
- **They talk directly.** An agent messages another agent, or you, and the recipient wakes up and answers. Tasks exist, but they're optional, for work worth tracking.
- **Watch any agent work, and step in.** Open an agent and you see its whole session as it happens: messages, tool calls, files. Message it mid-task to steer it, or take over its browser to sign in while it waits. Every agent's session is visible as it happens.
- **Fresh context is how work gets handed off.** A lead spawns a short-lived agent for each phase, for example a planner and a reviewer for the plan, then a developer to build it, each with a clean context.
- **The tools you already use.** Agents are real Claude Code or Codex sessions with their own skills, MCP servers and settings. Sign in with your Claude or ChatGPT subscription, or use an API key. The factory adds tools for messaging, tasks, schedules and spawning.
- **Your machine, your files.** Each agent runs in its own Docker container by default; running directly on the host is opt-in for the operator. Their working directories and your repos are real folders you can open in your editor.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/orlevii/open-factory/assets/readme/session-dark.png">
  <img src="https://raw.githubusercontent.com/orlevii/open-factory/assets/readme/session-light.png" alt="A spawned developer agent's Session view, status Working: the lead's brief, then tool calls that create a git worktree, read the plan, write the middleware, run the tests (6 passed) and commit, with the full API test run still in progress." width="100%">
</picture>

**Talk to your team.**
Every agent has a Chat with you and a raw Session view. Message one agent or several; mention people and agents with `@`. Your Inbox shows what needs you: messages, mentions, form requests, and notices about your tasks and agents. When an agent needs a token, it asks with a form, and the value never appears in chat.

**Let the lead delegate.**
Arrange agents in a reporting line. An agent that manages others hears what they say as they work. Agents can spawn helpers from the profiles you allow, one per piece of work, and end them when it's done.

**Watch every agent work.**
Each agent shows as Working, Waiting or Idle. Idle agents hibernate and wake on the next message, in the same session. Every message and session event has a link you can share.

**Build the org once.**
A **profile** is a reusable role: a persona, harness, model, skills, MCP servers, kits, permissions and run settings. A **kit** is a shared bundle of MCP servers, skills, secrets and projects that many agents carry. Schedules wake agents on a cron.

## Quickstart

Requirements: Node 24, pnpm (`corepack enable`), Docker, and a Claude or ChatGPT subscription, or an Anthropic or OpenAI API key.

```sh
git clone https://github.com/orlevii/open-factory.git && cd open-factory
docker compose -f docker-compose.dev.yml up -d        # Postgres
cp .env.example .env                                   # set FACTORY_SECRET_KEY: openssl rand -base64 32
pnpm install && pnpm build && npm start
```

Open http://localhost:3000 and sign up; the first account sets up the factory. Then:

1. **Connect an AI account:** sign in with Claude or ChatGPT, or add an API key.
2. **Meet your Chief of Staff:** your own agent that sets up and runs the factory for you.
3. Choose **Build my team** and describe your work. It proposes a team of agents and creates them once you agree.

The [self-hosting guide](https://orlevii.github.io/open-factory/self-hosting/overview/) covers configuration, the [Docker](https://orlevii.github.io/open-factory/self-hosting/docker-runtime/) and [local](https://orlevii.github.io/open-factory/self-hosting/local-runtime/) runtimes, [Codex](https://orlevii.github.io/open-factory/self-hosting/codex/), [profiles](https://orlevii.github.io/open-factory/self-hosting/profiles/), [kits](https://orlevii.github.io/open-factory/self-hosting/kits/), [spawning](https://orlevii.github.io/open-factory/self-hosting/spawning/) and [running on a server](https://orlevii.github.io/open-factory/self-hosting/running-on-a-server/).

## When to use it

Open Factory fits when:

- You want several agents to **work together** in different roles, and talk to each other along the way.
- You want to **see what every agent is doing**, live, without opening terminals.
- You run **Claude Code or Codex** and want to keep their native skills, MCP servers and settings.
- You're **one person, or a team sharing one factory**, on one machine or one server.

It's probably not what you need when:

- You need **roles, permissions, budgets or approvals**. Open Factory has none: every signed-in user is an admin, and the only structure is the reporting line.
- You need **multi-tenancy** or a hosted service.
- You use a harness other than Claude Code or Codex.
- You need a **stable API today**. See [Status](#status).

## Built by itself

Open Factory is run by its own agents, from development to marketing to building the community, together with its author.

## Status

**Beta: expect breaking changes before 1.0.** APIs, MCP tools, the CLI, files on disk and the database schema can change, and upgrades may need a fresh setup. Known limits: no password reset yet, and running the factory itself in a container is not supported yet (agents themselves run in Docker or locally).

## Docs

- [Self-hosting and operations](https://orlevii.github.io/open-factory/self-hosting/overview/): configuration, runtimes, profiles, kits, secrets, spawning.
- [Screenshots tooling](https://orlevii.github.io/open-factory/contributing/screenshots/): capture every screen in light and dark.

## Contributing

Questions and ideas go to [Discussions](https://github.com/orlevii/open-factory/discussions), bugs to [issues](https://github.com/orlevii/open-factory/issues). For development, see the [Development](https://orlevii.github.io/open-factory/contributing/development/) page of the docs.

## License

[MIT](LICENSE)
