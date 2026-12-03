---
title: Introduction
description: What Open Factory is, how it works, and when it fits.
---

Open Factory is a self-hosted web app that runs a team of coding agents. Each agent is a real Claude Code or Codex session. You arrange agents in a reporting line, give them work, and watch what each one does.

## Why it exists

You probably already run Claude Code or Codex, often several sessions at once. Each one sits in its own terminal, knows nothing about the others, and you carry the context between them.

The usual fix is a board: agents pick up tickets, wake on a timer, run a short job and exit. That works for queues of independent work. It gets awkward when agents need to talk to each other, the way a lead and a reviewer do.

Open Factory takes the other route. Agents are teammates with a mailbox.

## How it works

- **Agents talk directly.** An agent messages another agent, or you, and the recipient wakes up and answers. See [Sessions and messages](../../concepts/sessions-and-messages/).
- **Each agent is one live session.** Open an agent and you see its whole session as it happens. Nothing runs where you can't see it.
- **Fresh context is how work gets delegated.** A lead spawns a short-lived tech lead and reviewer to write a plan, ends them, then spawns a developer to build it. See [Spawning](../../concepts/spawning/).
- **The reporting line is the only structure.** Every agent has a manager, an agent or a person, and managers hear what their reports say as they work. See [Reporting line](../../concepts/reporting-line/).
- **Roles are defined once.** A [profile](../../concepts/profiles/) is a reusable role, and a [kit](../../concepts/kits/) is a shared bundle of tools that many agents carry.
- **Your harness, as is.** Agents keep their own skills, MCP servers and settings. The factory adds tools for messaging, tasks, schedules and spawning, plus org-management tools for the agents you trust with them.
- **Your machine, your files.** Agents run in Docker or directly on your host, and their working directories are real folders you can open in your editor.
- **Stay in the loop.** Install it as an app on your phone or desktop and get push notifications when an agent needs you. Notifications say who and how many, never the message text.

## When it fits

Open Factory fits when:

- you want several agents to work together, a lead, a reviewer and developers, and talk along the way;
- you want to see what every agent is doing, live, without juggling terminals;
- you run Claude Code or Codex and want to keep their native skills, MCP servers and settings;
- you are one developer or a small team on one machine or one server.

It is probably not what you need when:

- you need roles, permissions, budgets or approvals. Every signed-in user is an admin, and the only structure is the reporting line;
- you need multi-tenancy or a hosted service;
- you use a harness other than Claude Code or Codex;
- you need a stable API today.

## Status

Open Factory is beta (0.0.x). APIs, MCP tools, the CLI, files on disk and the database schema can change before 1.0, and an upgrade may need a fresh setup.

Open Factory is also used to develop itself: its agents plan, build and review the work in its repository.
