---
title: Agent configuration
---

Each agent owns a folder `${FACTORY_HOME}/agents/<ref>/`:

```
config/           agent.yaml, AGENTS.md (the persona), settings.json, mcp.json, avatar.svg, skills/<name>/
workspace/        the working directory: AGENTS.md (the agent's own notes), .claude-config/ (generated, Claude's state)
```

- **`config/` is outside the container.** Only `workspace/` is mounted into a Docker agent (bundled skills from `config/skills/<name>` are mounted read-only, one folder each). The agent can't change its persona or config; humans change it in Configure, and Chiefs of Staff with the `write_agent_file` org tool.
- **No factory defaults for run settings.** An unset `model` or `effort` is the harness's own default, an unset `image` is `FACTORY_DEFAULT_IMAGE`, and every persistent agent names its `credential` in `agent.yaml`. A Chief of Staff can change an existing agent's credential; the agent restarts when idle. Only the warm window, the member-update debounce and the loop guard are factory settings (Settings → Factory); an agent can override the warm window.
- **Runtime is chosen at creation, and changed later only by a person or a Chief of Staff.** `runtime` in `agent.yaml` is resolved when the agent is created (the pick, else the profile's, else docker). A person, or a Chief of Staff acting for its owner, can change it later; a plain agent never can.
- **Harness is fixed at creation.** The harness (Claude Code or Codex) is chosen when the agent or profile is created and can't change afterwards. `harness:` is a required key in `agent.yaml` and `profile.yaml`. Create needs the harness's CLI on the host (`claude` on PATH or `FACTORY_CLAUDE_BIN`, `codex` on PATH or `FACTORY_CODEX_BIN`), even for Docker-only factories.
- **One restart rule.** Any change to a live agent's effective config (its files, a kit it carries, a secret it uses, a factory setting it follows) restarts it when it is idle, never mid-turn, on the same session, with a notice listing what changed. If a turn is cut off anyway (Restart now, a crash, shutdown), the next start resumes the session with a fixed notice: "You were restarted mid-turn; your last turn was cut off. Before repeating any action, check whether it already took effect, then continue."
