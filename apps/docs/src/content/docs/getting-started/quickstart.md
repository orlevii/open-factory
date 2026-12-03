---
title: Quickstart
description: Run Open Factory on your machine and talk to your first agent.
---

## Requirements

- Node 24 and pnpm (`corepack enable`)
- Docker, for Postgres and for agents that run in containers
- A Claude account or Anthropic API key, or an OpenAI API key for Codex agents

## Install and start

```sh
git clone https://github.com/orlevii/open-factory.git && cd open-factory
docker compose -f docker-compose.dev.yml up -d        # Postgres
cp .env.example .env                                   # set FACTORY_SECRET_KEY: openssl rand -base64 32
pnpm install && pnpm build && npm start
```

Open http://localhost:3000 and sign up. The first account sets up the factory; later accounts need an invite.

`npm start` never builds. Run `pnpm build` again after you pull.

## Your first agent

1. **Add a credential.** In **Settings → Credentials**, sign in with Claude, or add a Codex credential. Agents use this credential, never your own `~/.claude` login.
2. **Create an agent.** Choose **New agent** in the sidebar and give it a handle. You are its manager by default.
3. **Send it a message.** Its Chat opens. Ask it for something small and watch its session.

## Next steps

- Give agents access to a repository: register it as a **project** in Settings and grant it to the agent.
- Save a role you will reuse as a [profile](../../concepts/profiles/).
- Let a lead delegate: allow it to [spawn](../../concepts/spawning/) agents from your profiles.
- Read about the [Docker and local runtimes](../../self-hosting/docker-runtime/) and [configuration](../../self-hosting/configuration/).
