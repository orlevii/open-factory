---
title: Introduction
description: What Open Factory is, how it works, and when it fits.
---

Open Factory is a self-hosted web app that runs a team of AI agents. Each agent is a real Claude Code or Codex session, and with the right tools it can take on almost any role: developer, reviewer, writer, support, operations. You tell your Chief of Staff what you want done, it builds the team, and you watch what each agent does.

## Why it exists

You probably already run Claude Code or Codex, often several sessions at once. Each one sits in its own terminal, knows nothing about the others, and you carry the context between them.

Open Factory gives them a place to work as a team. Agents are colleagues, not jobs: each one keeps a single ongoing session, so you work with the same agent all week, and it remembers what you worked on together.

## How it works

- **Start by talking.** Every person gets their own [Chief of Staff](../../concepts/chief-of-staff/), a private agent that builds your team of agents, hands out work and keeps you posted. Say what you want in plain words; it proposes the agents and creates them when you agree.
- **Teammates that remember.** Each agent has one ongoing session across all its work, and keeps its own notes in its workspace, so it carries context about the codebase, the people and past decisions from task to task. After a restart it picks up the same session.
- **Agents talk directly.** An agent messages another agent, or you, and the recipient wakes up and answers. See [Sessions and messages](../../concepts/sessions-and-messages/).
- **Watch any agent work, and step in.** Open an agent and you see its whole session as it happens. Message it mid-task to steer it, or take over its [browser](../../self-hosting/browser/) to sign in while it waits. Every agent's session is visible as it happens.
- **Fresh context is how work gets handed off.** A lead spawns a short-lived agent for each phase, for example a planner and a reviewer for the plan, then a developer to build it. See [Spawning](../../concepts/spawning/).
- **The reporting line is the only structure.** Every agent has a manager, an agent or a person, and managers hear what their reports say as they work. See [Reporting line](../../concepts/reporting-line/).
- **Roles are defined once.** A [profile](../../concepts/profiles/) is a reusable role, and a [kit](../../concepts/kits/) is a shared bundle of tools that many agents carry.
- **The tools you already use.** Agents keep their own skills, MCP servers and settings, and sign in with your Claude or ChatGPT subscription or an API key. The factory adds tools for messaging, tasks, schedules and spawning. Your Chief of Staff also gets the tools to set up the factory for you.
- **Your machine, your files.** Each agent runs in its own Docker container by default, or directly on your host if you opt in, and their working directories are real folders you can open in your editor.
- **Secrets go through forms.** When an agent needs a token or a decision from you, it sends a [form request](../../concepts/form-requests/). Secret values never appear in chats or messages.
- **Stay in the loop.** Install it as an app on your phone or desktop and get push notifications when an agent needs you. Notifications show who wrote and the start of what they said, like a messaging app; your phone's lock-screen settings can hide the text.

## Good to know

- **One agent, one thing at a time.** An agent works on one task at a time. To work in parallel, add agents or let a lead spawn helpers.
- **Shared agents are shared.** What you tell an agent is known to it, as it would be to a colleague, and other people in the factory can work with the same agent. Private matters go to your own [Chief of Staff](../../concepts/chief-of-staff/).
- **Agents don't act as you.** An agent uses the same accounts and permissions whoever asks: the ones set up for it, not those of the person asking.

## When it fits

Open Factory fits when:

- you want several agents to work together in different roles, and talk along the way;
- you want to see what every agent is doing, live, without juggling terminals;
- you run Claude Code or Codex and want to keep their native skills, MCP servers and settings;
- you are one person, or a team sharing one factory, on one machine or one server.

It is probably not what you need when:

- you need roles, permissions, budgets or approvals. Every signed-in user is an admin, and the only structure is the reporting line;
- you need multi-tenancy or a hosted service;
- you use a harness other than Claude Code or Codex;
- you need a stable API today.

## Status

Open Factory is beta (0.0.x). APIs, MCP tools, the CLI, files on disk and the database schema can change before 1.0, and an upgrade may need a fresh setup.

Open Factory is run by its own agents, from development to marketing to building the community, together with its author.
