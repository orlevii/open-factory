---
title: Built-in browser
---

The factory can run a real Chromium for each agent, in its own container. The agent drives it with `agent-browser`, and the factory keeps it up while the agent is awake, so cookies and sign-ins last across the agent's sleeps. The older [Viewports](../viewports/) page still covers bringing your own browser until that is removed.

## Turn it on

The Browser setting is off by default, and only people can change it: `browser: { enabled: true }` in the agent's `agent.yaml`, or in a profile's `profile.yaml`. An agent can't turn it on for itself. Changing it restarts the agent's session to apply it. A profile's setting is copied into an agent when the agent is created from it, so editing a profile later changes no existing agent.

Turning it off removes the browser container when the agent's session restarts; for an agent that is not running, the container is removed at the next factory start. The browser's profile (cookies and sign-ins) stays with the agent's workspace until the workspace is deleted.

## What the agent gets

An agent with the setting on has `agent-browser` already pointed at its own browser. It runs `agent-browser open <url>` and the rest as usual, and never launches another browser or passes `--headless`. The browser starts on the agent's first command: a cold start takes about a second and a half. The first ever start downloads the browser image, which can take a minute; the agent is told to try again.

If a command fails, the agent is told what it means: 504 means the browser is starting, 502 means it couldn't start (a notice says why), and 423 means a person has taken it.

## Lifecycle

- The browser starts when the agent first uses it and stays up while the agent is awake. It has no idle timer of its own.
- When the agent hibernates, the factory closes the browser gracefully and stops its container. A graceful close keeps cookies and the open tabs, and they come back on the next start.
- If the browser has to be force-stopped (the factory falls back to `docker stop` when the graceful close doesn't finish), tabs and cookies are not restored: the next start opens one empty tab and anything not yet written to disk is lost.
- When the factory shuts down, awake browsers are closed gracefully, except the browser of an agent with an open handoff request: it stays running across the restart.
- Terminating or archiving an agent removes its browser container. A browser container whose agent this factory doesn't know is left alone; remove it with `docker rm -f open-factory-browser-<ref>`.

## Memory and size

Each awake browser uses about 580 MB of memory. There is no cap. The browser image is a separate image from the agent's, pulled the first time it's needed.

## Files

- The agent's workspace is mounted into the browser read-only, at the same path the agent sees. `agent-browser upload <selector> <path>` works with any file in the workspace.
- Downloads land in `downloads/` in the workspace. There is no size cap and no cleanup.
- `agent-browser download <selector> <path>` is refused over CDP. The agent clicks the download link instead, then reads the file from `downloads/`.

## Supported setups

Only setups someone has checked are listed as supported:

- Linux with rootful Docker: checked in CI and on a Linux host.
- Docker Desktop for Mac and for Windows: unverified. They are expected to work, but nobody has checked yet.

Not supported: rootless Docker, a remote `DOCKER_HOST`, and a factory running as root. On these the agent still runs, but its browser doesn't start, and the agent gets a notice.

## Prerequisites

Both runtimes need Docker on the factory's computer for the browser container. A local agent also needs `agent-browser` on the host, at the version the factory expects (`images/base/agent-browser-version`, currently 0.45.0): `npm i -g agent-browser@0.45.0`. If it is missing or a different version, the agent still starts, with a notice. Docker agents get `agent-browser` from the `base` image.

## Limits

- **The agent drives a signed-in browser, so it can read what the browser holds, including cookies.** Hiding the profile folder only stops copying the files.
- **Local agents run as the same OS user** as the factory and are usually in the `docker` group. They can reach the browser's port and token file, read the profile folder, or `docker exec` into the browser container. A Docker agent can't do any of that.
- **The browser reaches your LAN**, like any desktop browser on this computer.
- **Memory:** about 580 MB per awake browser, with no cap.
