---
title: Viewports
---

A viewport lets people watch an agent's browser from the agent's page and take it over, for example to type a password or a 2FA code. While a person drives, the factory holds the agent paused. Local and Docker agents both can share a browser. For a Docker agent the factory reaches the browser inside the container by running a small `node` bridge there as `agent`, so the agent's image needs `node` (the base image has it). Watching never starts a stopped container.

## Share a browser

A local agent uses the browser tooling on your machine. A Docker agent needs one in its image: the default base image has none. Set the agent's `image:` to `ghcr.io/orlevii/open-factory/base:browser`, which adds `agent-browser` and a headless Chromium (about 1.2 GB larger than `base`; see the [base image](https://github.com/orlevii/open-factory/blob/main/images/base/README.md)). Changing an agent's image re-creates its container on the next wake. Or build your own image with a browser and `agent-browser` in it.

The agent starts its own browser with `agent-browser`, then registers it:

1. Start the browser daemon detached, with `--idle-timeout 0`. Without it the daemon exits after an hour without commands.
2. Read the stream port with `agent-browser stream status --json`. The port is assigned by the OS and changes with each daemon.
3. Call `register_viewport` with kind `agent-browser` and that port. Call it again if the port changes.

Don't keep the browser alive with a background shell or monitor. Those count as background work and block every takeover. `register_viewport` is refused while a person has the browser, and for a local agent when another live local agent already registered the same port. A Docker agent's port is on its own container's loopback, so it isn't checked against other agents. The tool does not probe the port: an unreachable one shows "Can't reach the browser" in the view.

## Watch and take over

Open the agent's page and switch to the Browser view. Everyone signed in can watch. The view is read-only until someone takes over.

- **Take over** pauses the agent: its open turn is interrupted and anything sent to it is held. You then drive the browser with mouse and keyboard.
- **Stop and take over** appears when the agent has background tasks running. Takeover is refused while they run. This button stops them, and they can't be restarted. The agent is told you stopped them. If one of them started the browser, the browser stops too.
- Everyone watching sees whatever the page shows while you type, so a password you type is hidden only if the page masks it.
- A Firefox-based browser, such as Camoufox, shows no text cursor in the view: its frames are screenshots, and Firefox screenshots never draw the cursor. The field's focus highlight shows where typing goes. Chrome and Chromium show the cursor.
- Paste (⌘V, Ctrl+V or Shift+Insert) types the clipboard into the browser while the view has focus, up to 2,000 characters.
- **Hand back** ends the takeover. You can add a note ("logged in"), which the agent reads when it wakes. Held messages follow it.
- The takeover also ends by itself after 10 minutes without input, or when the driver's connection has been gone for 2 minutes. The agent is told which.
- If the factory restarts during a takeover, the takeover ends and the agent is told.
- A hibernated Docker agent's view says "<agent> is hibernated; its browser stopped with it." and "It comes back when <agent> wakes up". Its browser stopped with its container, and watching doesn't wake it. When the agent next wakes and registers its browser again, the view reconnects by itself.

An agent that needs a person at its browser calls `request_handoff` and ends its turn. The request goes to the person it names, or by default to the first person up its reporting line, as an Inbox item, and is resolved on hand back. Cancelling a takeover leaves the request open. An agent has one open request at a time: a new one replaces the old, whose Inbox item is marked read. While a request is open the agent doesn't hibernate, and Stop crons waits for the hand-back.

## Crons while paused

A session cron that fires while a person has the browser is skipped, not replayed. So is any other turn the factory didn't start, such as a background task finishing. When the agent wakes, its notice lists what it skipped, so it can catch up. Messages, wakes, scheduled messages and task messages are not skipped. They are held and delivered after the notice.

## Limits

While you drive, the factory pauses the agent, but it can't stop a process the agent started earlier. An agent that prepared in advance (a detached process, a fake stream) could record what you type.

1. The agent owns the browser: it keeps the logged-in session, and it can read anything the page shows after hand-back.
2. An agent that prepared beforehand could record what you type: a process it detached on a local runtime, or a fake stream on the registered port. The factory pauses the agent, not every process it started. Full isolation is out of scope.
3. The browser can die with the agent's runtime:
   - Docker: hibernating stops the container, and the browser with it. An open request or a takeover keeps the agent awake, but an agent that hibernates otherwise must reopen and re-register its browser on its next wake. A hibernated Docker agent's browser can't be watched.
   - Local: a crash, a Restart or an escalated stop (SIGKILL) reaps the processes the runtime recorded, which can include the browser daemon. A clean hibernate doesn't reap.
   - "Stop and take over" stops the background tasks one by one through Claude Code and keeps the process. A task that started the browser takes the browser with it, and the confirm dialog says so.
4. The daemon exits after an hour without commands unless the agent sets `--idle-timeout 0`.
5. A session cron that fires during a takeover is skipped.
6. Switching an agent's runtime clears its Browser view, but doesn't end a takeover or an open handoff request: they hold the switch's restart and keep the agent awake until a hand-back or **Restart now**, so Restart now after the switch. A browser the agent registers before that restart is treated as on the new runtime already.

The rule that two local agents can't register the same port is a guard against accidents, not a boundary: an agent that can forward a port (with socat, or through host.docker.internal on Docker Desktop) could point its viewport at another browser. See limit 2.

## Security

- Only signed-in people reach the stream, through the same auth as the app's WebSocket. Agents can't connect to it.
- Typed input is never logged or stored. It is not in events, log lines or queues.
- The browser's port is never shown in the UI.
- Only frames, page info and status go to the viewer, and only validated mouse and key input goes back.
