---
title: Codex
---

Codex is the second harness, chosen when an agent or profile is created. Install `codex` on the host (needed for local Codex agents and the model list) and set `FACTORY_CODEX_BIN` if it isn't on your PATH. Docker agents run the Codex pinned in the base image, with its code-mode host binary beside it.

- **Docker or local.** Docker is the default. A local Codex agent runs directly on your machine with full access: no approval prompts, no sandbox. Forbidden commands are a guard against mistakes, not a boundary. Only a human can choose it, after ticking an acknowledgement, and it still needs `FACTORY_ALLOW_LOCAL_RUNTIME=true`. Local agents may also see the host user's `~/.agents/skills` and `/etc/codex/skills`; no config key excludes them.
- **Credentials.** Codex agents use an OpenAI API key (recommended, especially for large fleets) or a ChatGPT sign-in. The ChatGPT device sign-in is **untested and beta**: it has not been run against a real ChatGPT account. It needs device authorization turned on first, in ChatGPT → Settings → Security. The factory keeps one `auth.json` per ChatGPT account and shares it with every Codex agent that uses it; if Codex rejects it twice in a row, the agent shows "Sign in again".
