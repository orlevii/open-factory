---
title: Profiles
---

A profile is a folder under `${FACTORY_HOME}/profiles/<name>/`. The folder name is the profile's permanent name; `display_name` is the editable label.

```
profile.yaml      description (required, one line, 1-200 characters), display_name, runtime, image, permission_mode, model, effort, kits, skills, secrets (an `ENV: key` map), env, warm_window_minutes
AGENTS.md         the persona
settings.json     optional, Claude Code settings (permissions, hooks, ...; never env)
mcp.json          optional, MCP servers
skills/<name>/    optional, skills only agents from this profile have (SKILL.md)
files/            optional, copied into the agent's working directory
avatar.svg        optional, the avatar copied into each agent at create
```

A profile is a starting point: creating or spawning an agent copies it into the agent's `config/`, and editing a profile later changes no existing agent. The required description is what a spawner reads when it picks a profile for `spawn_agent`. Projects and `may_spawn` are never part of a profile; they are set per agent. A profile may name an optional `credential` (of its own harness), which an agent spawned from it uses.

Settings apply as written: profiles and agent config are authored by the factory's operators. The factory owns `permissions.defaultMode`, keeps Claude's default `autoMode` rules (`$defaults`, so autoMode lists extend the defaults and can't replace them), appends granted project paths to `additionalDirectories`, and writes `claudeMdExcludes`.
