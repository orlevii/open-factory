---
title: Configuration
---

Environment variables (`npm start` loads `.env` if present):

| Var                  | Required | Default                    | Notes                                                                                                                                        |
| -------------------- | -------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`       | yes      | none                       | Postgres URL                                                                                                                                 |
| `FACTORY_SECRET_KEY` | yes      | none                       | min 32 chars; root key, see "Secret key". The placeholder from `.env.example` is rejected; generate one with `openssl rand -base64 32`       |
| `FACTORY_HOME`       | no       | `~/open-factory`           | leading `~` expanded, resolved to an absolute path. Not created in this version                                                              |
| `PUBLIC_URL`         | no       | `http://localhost:${PORT}` | http(s) URL; its origin is the better-auth base URL and trusted origin. Open the app at exactly this origin (`127.0.0.1` is not `localhost`) |
| `DEV_WEB_ORIGIN`     | no       | `http://localhost:5173`    | Vite dev server origin, trusted only when `NODE_ENV` is not `production`                                                                     |
| `PORT`               | no       | `3000`                     |                                                                                                                                              |
| `HOST`               | no       | `127.0.0.1`                | fail-closed default; servers set `HOST=0.0.0.0` explicitly                                                                                   |
| `LOG_LEVEL`          | no       | `info`                     | pino level                                                                                                                                   |
| `NODE_ENV`           | no       | none                       | `production` disables pretty logs and the dev origin allowance                                                                               |
| `FACTORY_CLAUDE_BIN` | no       | `claude`                   | path to the `claude` executable agents run                                                                                                   |
| `FACTORY_HOST_CLAUDE_DIR` | no | `~/.claude` | the Claude folder on this machine; host skills are read from its `skills/` subfolder (named in an agent's `skills:` list), and a leading `~` is expanded |
| `FACTORY_ALLOW_LOCAL_RUNTIME` | no | `false` | `true` lets agents with `runtime: local` start; see "Local runtime" |
| `FACTORY_DEFAULT_IMAGE` | no | `ghcr.io/orlevii/open-factory/base:latest` | image for Docker agents that set no `image:` |
| `FACTORY_DOCKER_CLAUDE_BIN` | no | `claude` | path to Claude Code inside the container image |
| `FACTORY_CODEX_BIN` | no | `codex` | path to the `codex` executable on this machine; see "Codex" |
| `FACTORY_DOCKER_CODEX_BIN` | no | `codex` | path to Codex inside the container image |
| `FACTORY_CLI_BUNDLE` | no | `apps/cli/dist/open-factory.js` in the repo | the bundled CLI mounted into containers |
| `FACTORY_AGENT_PORT` | no | `PORT + 1` | port of the agent listener, the separate surface agents call (see "Agent listener") |
| `FACTORY_AGENT_HOST` | no | loopback, plus the Docker bridge gateway on Linux | comma-separated IP addresses the agent listener binds; replaces the default list. The only way to bind `0.0.0.0` or `::` |
| `FACTORY_AGENT_URL` | no | `http://host.docker.internal:${FACTORY_AGENT_PORT}` | how containers reach the agent listener (`OPEN_FACTORY_URL` in the container). Local agents always use `http://127.0.0.1:${FACTORY_AGENT_PORT}` |

The member-update debounce, the warm window and the loop guard are set in the app under Settings → Factory, not in the environment.
