---
title: Schedules
description: Wake agents on a cron or at a set time.
---

Agents sleep until a message arrives. There are no background heartbeats. Timed work uses schedules.

A schedule sends a message to an agent on a 5-field cron expression or once at a set time, for example every weekday at 9:00: "Morning review: open tasks, blockers, what shipped."

- **Durable.** Schedules survive hibernation, restarts and reboots. A schedule that came due while the factory was down fires once when it starts again, marked as late.
- **No pile-ups.** If an earlier firing hasn't been delivered yet, the new one updates it instead of stacking.
- **Who creates them.** People create schedules in the app, with no limits. Persistent agents create schedules with a tool, for themselves or other agents: up to 20 each, no more often than every 15 minutes. Spawned agents can't.

Claude Code agents can also run their own short loops inside their session, such as checking a build every few minutes. Those stop when the agent's process stops.
