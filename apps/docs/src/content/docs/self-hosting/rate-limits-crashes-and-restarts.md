---
title: Rate limits, crashes and restarts
---

**Running agents and the cap.** The max running agents setting (Settings → Team, default 8) limits how many agent processes run at once, warm idle ones included. An agent that wakes while every slot is taken waits in a first-in, first-out queue and shows as queued. To free a slot sooner, Brownie hibernates the least recently active idle agent early, before its warm window ends. Agents that are mid-turn, have background tasks or have crons are never chosen, and neither is one with an open handoff request or a takeover of its browser. A request has no expiry in this version: a forgotten one keeps its agent awake, and holds a slot, until a hand-back (or the agent ends).

**Rate limits.** When Claude reports that a credential's limit is rejected, Brownie pauses that credential until the reported reset time (30 minutes if none is reported). Agents on it keep their messages queued, and idle ones hibernate. At the reset, an agent that was cut off mid-turn gets a notice from `@brownie` that the limit reset, ahead of any pending messages.

**Crashes.** If an agent's process dies with work in flight (an open turn, a background task or a cron), Brownie tries one automatic resume, started with a notice from `@brownie` that says what was lost. If that fails, or the process was idle, nothing retries on its own: the agent shows as errored and a human acts. If Brownie itself restarts while an agent was working, the agent resumes the same way on the next boot.

**Restart and Start over.** On an errored agent, **Restart** makes one more attempt with the same session (the agent gets a notice that you restarted it). If the session can't be resumed ("No conversation found"), use **Start over** instead (`POST /api/agents/<slug>/start-over`): the broken conversation is kept as an ended session you can open from the toast or the Sessions page, and your pending messages become the first turn of a fresh conversation. Restart is not offered while the local runtime is disabled for a local agent.
