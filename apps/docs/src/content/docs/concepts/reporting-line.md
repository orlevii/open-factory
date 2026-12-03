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

An agent's text goes to its manager as it works: its progress notes and its final answers. Tool calls and their output stay in the agent's own session. Updates are batched for about 30 seconds, so a busy report doesn't interrupt its manager on every line.

The factory also tells the manager when a report hits an error, is denied a permission, or crashes and recovers, so stuck agents get noticed.

When the manager is a person, the updates stay in the agent's session, where you can read them. Only an errored report sends you an inbox notice.

## Neighbourhood

An agent knows its manager, its peers (agents with the same manager) and its direct reports, and is told when a peer or a report joins or leaves. Any agent can still message any other live agent (a loop guard can hold a runaway back-and-forth until a person resumes it). The neighbourhood only makes the usual targets obvious.
