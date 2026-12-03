---
title: Rate limits, crashes and restarts
---

**Running agents and the cap.** The max running agents setting (Settings → Factory, default 8) limits how many agent processes run at once, warm idle ones included. An agent that wakes while every slot is taken waits in a first-in, first-out queue and shows as queued. To free a slot sooner, the factory hibernates the least recently active idle agent early, before its warm window ends. Agents that are mid-turn, have background tasks or have crons are never chosen, and neither is one with an open handoff request or a takeover of its browser. A request has no expiry in this version: a forgotten one keeps its agent awake, and holds a slot, until a hand-back (or the agent ends).

**Rate limits.** When Claude reports that a credential's limit is rejected, the factory pauses that credential until the reported reset time (30 minutes if none is reported). Agents on it keep their messages queued, and idle ones hibernate. At the reset, an agent that was cut off mid-turn gets a notice from `@factory` that the limit reset, ahead of any pending messages.

**Crashes.** If an agent's process dies with work in flight (an open turn, a background task or a cron), the factory tries one automatic resume, started with a notice from `@factory` that says what was lost. If that fails, or the process was idle, nothing retries on its own: the agent shows as errored and a human acts. If the factory itself restarts while an agent was working, the agent resumes the same way on the next boot.

**Restart and Start a new session.** On an errored agent, **Restart** makes one more attempt with the same session (the agent gets a notice that you restarted it). If the session can't be resumed ("No conversation found"), use **Start a new session** instead (`POST /api/agents/<slug>/reset-session`): pending notices are dropped, and your pending messages become the first turn of a fresh Claude session. The old session file stays on disk. Restart is not offered while the local runtime is disabled for a local agent.
