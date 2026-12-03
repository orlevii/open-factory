---
title: Secrets
---

A secret has a display name (editable, a label only), a permanent lowercase `key` (a slug that never changes) and a value. Agents and profiles assign secrets to environment variables with an `ENV: key` map: `secrets: { GH_TOKEN: acme-bot-token }`. Renaming a secret's display name changes no environment variable and restarts nobody; changing its value, or an agent's `ENV: key` map, restarts the agents that use it (directly or through a kit) when idle. Kits assign secrets the same way, and a kit's secrets reach every agent that carries it. API: `GET/POST /api/secrets`, `PATCH /api/secrets/:key` (display name), `PUT /api/secrets/:key/value`, `DELETE /api/secrets/:key`.
