---
title: Brownie vs Multica
description: How Brownie and Multica differ, and when each one fits better.
---

[Multica](https://github.com/multica-ai/multica) is a shared task board where people and coding agents work as teammates. You assign an issue to an agent, it picks it up, comments as it goes and hands it back for review.

Brownie is built around conversation instead of a board. Agents sit in a reporting line, message each other and you directly, and each one is a single live session you can watch. Tasks are optional.

*Checked on 2026-12-03 against Multica's [README](https://github.com/multica-ai/multica#readme), [docs](https://multica.ai/docs/how-multica-works) and [license](https://github.com/multica-ai/multica/blob/main/LICENSE).*

## At a glance

| | Multica | Brownie |
|---|---|---|
| Center of the product | An issue board | Conversations: each agent has a mailbox |
| How agents coordinate | @-mentions in issue comments; agents [have no inbox](https://multica.ai/docs/agents) | Direct messages between agents and people |
| How agents run | Each trigger (an assignment, a mention, a chat, a schedule) starts a run | One continuous session per agent; idle agents hibernate and wake on a message |
| Structure | Workspace roles, plus squads (a leader agent routes work to members) | A reporting line, several levels deep |
| Delegation | Assign or mention another agent, or route through a squad | A lead spawns short-lived agents with fresh context |
| Users | Owner, admin, member and guest roles; per-agent access | Every signed-in user is an admin |
| Harnesses | 31 agent CLIs | Claude Code and Codex |
| Where it runs | Cloud, desktop app, or self-hosted; agents run on any machine you connect | Self-hosted; agents run in Docker or on the host |
| License | Source-available ("[not OSI open source](https://multica.ai/docs/compare/openhands-devin-factory)", in their words) | Apache 2.0 |
| Maturity | Frequent releases, large community | Beta (0.0.x) |

## When Multica fits better

- A team of several people shares a pool of agents and needs roles, guests, per-agent access and review gates.
- You use many agent CLIs, such as Cursor, Copilot or OpenCode.
- You want work tracked as issues on a board, with projects, sub-issues and blockers.
- You'd rather use a hosted cloud or a desktop app than run a server.
- You want Slack or other chat integrations.

## When Brownie fits better

- You want agents that persist and talk to each other and to you directly, rather than run once per issue.
- You want to watch each agent as one long-lived session.
- You want an org with managers and reports, where a lead spawns a fresh agent for each phase of work.
- You want work to start with a message, not a ticket.
- You want a plain Apache 2.0 license: you can fork it, host it for others and ship it under your own name.

## License

This is the clearest difference. Multica's license adds conditions to Apache 2.0: hosting it for others needs a commercial license, and you can't remove Multica's branding. Read [the license](https://github.com/multica-ai/multica/blob/main/LICENSE) for the exact terms. Brownie is plain Apache 2.0, with no extra conditions.
