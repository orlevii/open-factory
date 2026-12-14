---
title: Secrets
---

A secret has a display name (editable, a label only), a permanent lowercase `key` (a slug that never changes) and a value. Agents and profiles grant secrets under a name with an `ENV: key` map: `secrets: { GH_TOKEN: acme-bot-token }`. Kits grant secrets the same way, and a kit's secrets reach every agent that carries it.

Renaming a secret's display name changes no grant and restarts nobody; changing its value, or an agent's `ENV: key` map, restarts the agents that use it (directly or through a kit) when idle.

## How agents use a secret

A granted secret is **not** in the agent's environment, so `env` shows nothing. To run a command that needs one, the agent puts `bwn run --` in front of it:

```sh
bwn run -- gh pr create --title "Fix the build"
```

`bwn run` fetches every secret the agent is granted, gives them to that one command under their granted names (`GH_TOKEN`, and so on), and replaces them in the command's output with `••••NAME`. `bwn run -- env` prints `GH_TOKEN=••••GH_TOKEN`. The command runs directly, not in a shell; for shell syntax use `bwn run -- sh -c '…'`. Run outside an agent, `bwn run` stops with an error.

A secret is checked when the agent starts: a missing or unreadable one stops the start, and the message names the variable when it has a plain name. After that the value is fetched when a command asks for it, from the agent's current grants, so a grant you remove stops working for a running agent at its next `bwn run`.

Output scrubbing covers the raw value, its base64 forms and its URL-encoded forms, on the command's stdout and stderr. A value shorter than 6 characters is still given to the command but is not masked, and `bwn run` says so. A value split across two writes more than 100 ms apart can slip through.

## MCP servers

Write `${GH_TOKEN}` in an MCP server's `env` as before. When Brownie generates the agent's MCP configuration it starts a local (stdio) server through `bwn run`, so the server gets the secret and its output is scrubbed too.

- A secret works as a **whole value** of a local server's env: `GH_TOKEN: "${GH_TOKEN}"`. A secret inside `args`, or mixed with other text in an env value, can't be delivered.
- A **remote** (HTTP) server can't use a secret in its headers or URL: the agent's harness connects to it directly, so there is nothing to wrap. Run the server locally (stdio) instead.
- A server that can't be served is left out of the agent's configuration. The agent still starts, the issue shows in Configure, and the agent gets a notice.

## What this protects

Secrets stay out of agents' environment and command output, so a stray `env`, a debug print or an error dump doesn't leak them into a session, message or commit. This guards against accidents, not against an agent that deliberately reads its secrets. For that, grant each agent only what it needs. An agent on the host runtime can also reach Brownie's own files, so use Docker for agents you don't fully trust.

Two things to know. An agent's own token (`BROWNIE_AGENT_TOKEN`) stays in its environment, because that is how `bwn run` and the Brownie tools authenticate, and it can fetch the agent's granted secrets. The command `bwn run` starts doesn't get the token, and `bwn run` masks it in output. And a Codex agent's model key is a file the agent can read.

## API

`GET/POST /api/secrets`, `PATCH /api/secrets/:key` (display name), `PUT /api/secrets/:key/value`, `DELETE /api/secrets/:key`. Agents fetch their own secrets on the [agent listener](../agent-listener/), not here.
