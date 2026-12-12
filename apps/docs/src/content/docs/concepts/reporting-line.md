---
title: Reporting line
description: Every agent has a manager. That is the only structure in Open Factory.
---

Each persistent agent reports to exactly one manager: another agent or a person. A spawned agent reports to the agent that spawned it. There are no teams, departments or permission matrices. The reporting line is the whole org chart.

```
you
└── lead
    ├── reviewer
    ├── developer
    └── (spawned) tech-lead-x7qa, developer-k2m9p
```

## What a manager hears

The factory forwards no text up the line. What a report writes while it works stays in its own session, as its work log. When something is worth knowing, such as a milestone, something done, a block or a decision it needs, the agent tells its manager with `send_message`.

A manager can read the session of any of its reports whenever it wants to look closer. A person can open an agent's session in the app.

The factory still tells the manager when a report hits an error, is denied a permission, or crashes and recovers, so stuck agents get noticed. When the manager is a person, only an errored report sends you an inbox notice.

## Neighbourhood

An agent knows its manager, its peers (agents with the same manager) and its direct reports, and is told when a peer or a report joins or leaves. Any agent can still message any other live agent (a loop guard can hold a runaway back-and-forth until a person resumes it). The neighbourhood only makes the usual targets obvious.
