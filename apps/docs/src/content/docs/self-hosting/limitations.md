---
title: Limitations
---

- No password reset (#2).
- A local agent's [built-in browser](../browser/) isn't isolated from the agent: local agents run as the same OS user and are usually in the `docker` group, so they can reach the browser's port and token file, read its profile folder, or `docker exec` into its container, and a takeover can't cut them off. A Docker agent can't do any of that. See the browser's [limits](../browser/#limits).
- [Docker inside](../docker-inside/#known-limits) runs Docker in an agent's container under Sysbox, which shares the host's kernel. Inner root can change files in the agent's own mounts, and Sysbox has known hangs under heavy container churn.
