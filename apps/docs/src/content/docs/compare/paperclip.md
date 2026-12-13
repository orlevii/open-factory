---
title: Brownie vs Paperclip
description: How Brownie and Paperclip differ, and when each one fits better.
---

[Paperclip](https://github.com/paperclipai/paperclip) and Brownie both run teams of AI agents with an org chart, and both are permissively licensed (Paperclip MIT, Brownie Apache 2.0) and self-hosted. They answer different questions.

Paperclip runs a company of agents. In its own words: "Manage business goals, not pull requests." Work moves through tickets, agents wake in short bursts, and governance (budgets, approvals, audit) is at the center.

Brownie runs a team you work alongside. Agents message each other and you directly, each one is a single live session you can watch, and tasks are optional.

*Checked on 2026-12-03 against Paperclip's [README](https://github.com/paperclipai/paperclip#readme) and [docs](https://docs.paperclip.ing/).*

## At a glance

| | Paperclip | Brownie |
|---|---|---|
| How agents coordinate | Tickets: managers assign tasks, reports post updates in comments | Messages: agents message each other and you; tasks are optional |
| How agents run | In short [heartbeats](https://docs.paperclip.ing/guides/org/agents/), with no context held between runs | One continuous session per agent; idle agents hibernate and wake on a message |
| Watching an agent | Run transcripts and logs | The agent's whole session, live |
| Delegation | Assign tasks to existing agents; hiring can need approval | A lead spawns short-lived agents with fresh context for each phase |
| Budgets and approvals | Budgets with hard stops, approval gates, audit log | None. Usage tracking with estimated cost |
| Users | Roles, permissions, several organizations | Every signed-in user is an admin |
| Harnesses | 13 adapters, including Claude Code, Codex, Gemini, Cursor, OpenCode | Claude Code and Codex |
| Install | One `npx` command, or Docker | Clone, build and run (about 5 commands); no one-command start yet |
| Telemetry | Anonymous usage telemetry, on by default, can be turned off | None sent by Brownie (Claude Code and Codex keep their own telemetry settings) |
| Maturity | Frequent releases, large community | Beta (0.0.x) |

## When Paperclip fits better

- You need to cap spend, with budgets and hard stops per agent or project.
- Several people share one install and need roles, approvals or an audit trail.
- You use harnesses beyond Claude Code and Codex, or want agents in cloud sandboxes.
- Your work is shaped like tickets: goals broken into tasks, with a board and routines.
- You want a mature project with plugins and a large community.

## When Brownie fits better

- You want agents to talk to each other directly, the way a lead and a reviewer do, and to talk to you in the same way.
- You want to watch each agent as one continuous live session.
- You want leads to hand each phase of work to a fresh agent: a tech lead and a reviewer for the plan, then a developer to build it.
- You use Claude Code or Codex and want fewer concepts to set up: no budgets, approvals or roles.
- You're one developer or a small team that trusts each other.

## Cost

Neither project charges for the software. You pay for the models.

In Paperclip, each heartbeat is a model call, so its docs suggest setting budgets before you turn heartbeats on.

In Brownie, there are no periodic calls. An agent spends tokens only when something starts a turn: a message, a task, a schedule, or a background job or loop the agent set up itself. Brownie shows tokens and estimated cost per agent, but it can't cap spend.
