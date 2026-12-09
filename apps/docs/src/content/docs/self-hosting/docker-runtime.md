---
title: Docker runtime
---

Docker is the runtime for new agents that don't pick one. Each agent gets one container, created on its first wake, stopped when it hibernates and started again on the next wake. Claude Code runs inside it as a non-root `agent` user, with only the agent's working directory (`agents/<ref>/workspace`), the projects it was granted and its skills mounted. Its `config/` is never mounted. Files the agent writes in a granted repo are owned by your host user.

- **Image.** An agent's `image:` wins, otherwise `FACTORY_DEFAULT_IMAGE` (`ghcr.io/orlevii/open-factory/base:latest`, see the [base image](https://github.com/orlevii/open-factory/blob/main/images/base/README.md)). The factory runs images, it never builds them: the value is any Docker reference, used as written (a bare name such as `playwright` is a local Docker tag). For a browser, turn on the agent's [Browser setting](../browser/): the browser runs in its own container, so the agent's image needs nothing more. For development, build the image locally and set `FACTORY_DEFAULT_IMAGE=open-factory-base:dev`.
- **Pulls are explicit.** The factory pulls an image only when it is missing locally, once per image reference, when an agent wakes. It never updates a tag that is already present; pull a newer image yourself when you want one. While it pulls, the agent shows as queued ("Pulling the image..."). An image that is missing and can't be pulled fails the start: "Image `<ref>` isn't available locally and couldn't be pulled."
- **No sudo.** Containers run with `no-new-privileges`, so `agent` cannot become root. If an agent needs system packages, build your own image `FROM` the base image with `docker build`, and set it as the agent's `image:`.
- **Re-creation wipes `/home/agent`.** The container is removed and re-created on a wake when its grants (mounts) or its image changed. Shell history, `gh` login state, `known_hosts` and caches in `/home/agent` are lost. Keep credentials in secrets, and the working directory is never affected.
- **Reaching the factory.** Containers call the factory's agent listener at `FACTORY_AGENT_URL` (`http://host.docker.internal:<agent port>` by default). See "Agent listener" for Linux, compose, rootless Docker and firewalls.
- **Docker inside.** An agent can run its own Docker Engine inside its container, under Sysbox, with the agent's [Docker inside](../docker-inside/) setting. It needs Sysbox on the host, and the inner containers stop when the agent hibernates.
- **CLI bundle.** The bundled CLI is mounted into containers, so run `pnpm build` first; a Docker agent will not start without it.

`pnpm smoke:docker` is a live check, not part of `pnpm test`: it runs a real Claude in a real container (build the image as `open-factory-base:dev` first) and needs an OAuth token in `~/.open-factory-spike/oauth-token`.
