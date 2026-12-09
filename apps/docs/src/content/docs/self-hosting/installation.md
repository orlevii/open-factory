---
title: Prerequisites and quickstart
---

## Prerequisites

- Node 24
- pnpm via `corepack enable`
- Docker (for Postgres)


## Quickstart

```
docker compose -f docker-compose.dev.yml up -d
cp .env.example .env   # set FACTORY_SECRET_KEY: openssl rand -base64 32
pnpm install && pnpm build && npm start
```

Then open http://localhost:3000 and sign up: the first person to sign up needs no invite and bootstraps the factory (see "Users and invites"). `npm start` never builds. Run `pnpm build` again after pulling. To run a release rather than `main`, check out its tag first; see [Releases and upgrades](../releases/).
