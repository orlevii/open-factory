---
title: Open Factory vs Claude Code Agent Teams
description: When Claude Code's built-in agent teams are enough, and when a standing team in Open Factory fits better.
---

Claude Code can already run several agents. [Subagents](https://code.claude.com/docs/en/sub-agents) take on work for the main session and report back. [Agent Teams](https://code.claude.com/docs/en/agent-teams) go further: a lead and teammates share a task list and message each other.

If one of those covers your work, start there. There's nothing to install or host.

Open Factory is for when the team needs to outlive a single session: agents that stay around for days, report to each other, and that you and others can reach from a browser.

*Checked on 2026-12-03 against the [Claude Code docs](https://code.claude.com/docs/en/agent-teams). Agent Teams is experimental and turned off by default.*

## At a glance

| | Claude Code Agent Teams | Open Factory |
|---|---|---|
| Lifetime | One team for the length of one Claude Code session | Persistent agents; each keeps one session for its whole life |
| Structure | One lead and its teammates | A reporting line, several levels deep |
| Where it runs | Your terminal, on one machine | A self-hosted web app; agents in Docker or on the host |
| Who can join | You, in that terminal | Anyone signed in to your factory, from any browser or the installed app |
| Harnesses | Claude Code | Claude Code and Codex, in the same team |
| Status | Experimental, off by default | Beta (0.0.x) |
| Setup | An environment variable | A server, a database and a build |

## When Agent Teams is enough

- The work fits in one sitting: a parallel review, a refactor across modules, a research fan-out.
- You're the only person involved, at your own terminal.
- You use only Claude Code.

## When Open Factory fits better

- You want standing roles, such as a lead, a reviewer or an ops agent, that keep their context and pick up the next message days later.
- You want agents to report to other agents, with you as the manager at the top.
- You want to message any agent from a browser or the installed app, get a push notification when it needs you, and watch its session live.
- You want Claude Code and Codex agents on the same team.

## They work together

Claude Code agents in Open Factory are real Claude Code sessions, so they keep everything Claude Code does, subagents included. An Open Factory agent can fan out to its own subagents in its session, and spawn other Open Factory agents when work needs a fresh context of its own.
