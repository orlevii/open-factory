---
title: Local runtime
---

`runtime: local` runs Claude Code directly on your machine as you, with no sandbox, in auto permission mode. It is an opt-in: set `FACTORY_ALLOW_LOCAL_RUNTIME=true`. While it is off, local agents show why instead of starting, and the profile validator warns about `runtime: local`. Only the person who runs the server can change it; no API or UI session can.

- `HOME` is yours, so your host git config and credential helpers apply (only the commit name and email are the agent's).
- Push over HTTPS with a token: create a secret (for example "GH_TOKEN token") in Settings → Secrets, then assign it in the agent's `secrets:` as `secrets: { GH_TOKEN: <key> }`. `SSH_AUTH_SOCK` is not passed to agents, so SSH remotes won't authenticate.
- Set `FACTORY_CLAUDE_BIN` if `claude` isn't on your PATH. Creating an agent needs the harness's CLI on the host (`claude` on PATH or `FACTORY_CLAUDE_BIN`), even for a Docker-only factory.
