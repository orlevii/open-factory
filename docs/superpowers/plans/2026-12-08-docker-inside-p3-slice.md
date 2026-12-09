# T-11 PR 3 slice refresh: server (`feat/docker-inside-3`)

Refreshed by the tech lead on 2026-12-08 against `origin/feat/docker-inside` at `e1b749ec` (PR 1, ready). PR 2's contract was read from `origin/feat/docker-inside-2`. **This file overrides the plan's Tasks 3.1–3.9 where they differ.** Everything not listed here stands as written in `docs/superpowers/plans/2026-12-08-docker-inside.md`. Spec: `docs/superpowers/specs/2026-12-08-docker-inside.md` (§6, §7, §3.1; §6.6 now holds the V4 evidence).

## Base: PR 1 alone, not a merge of PR 2
- `feat/docker-inside-3` stacks on `feat/docker-inside` only. PR 2 (#350) is based on main, red on V4, and waiting for Or's ruling. Merging an unmerged, red branch into PR 3 would put PR 2's diff into PR 3's review and tie the two stacks together.
- PR 3 needs nothing from PR 2's files. It needs only the **contract**, fixed in PR 2 and mirrored here as server constants:
  - the image label `io.open-factory.docker-engine` (`images/base/Dockerfile` on PR 2, step 14);
  - the env `DOCKER_INSIDE`: `1`, `unavailable:no_sysbox` or `unavailable:unknown`;
  - the marker `/run/open-factory/docker-failed`, which the entrypoint writes when dockerd doesn't come up; the container still becomes ready (proxy C1).
- Every test uses the fake Docker client (`apps/server/src/runtime/docker/testing/fake-docker.ts`). The smoke test (Task 3.8) uses the image already on the host, `ghcr.io/orlevii/open-factory/base:latest`. **No local image build in PR 3.**
- Or merges PR 2 before PR 3; the PR body says so.

## Scope (CTO, 2026-12-08)
- **In:**
  - the setting;
  - Sysbox detection;
  - `sysbox-runc` in the container spec;
  - the data mount;
  - the fallback reasons;
  - the `docker exec` user fix (below);
  - the Chief of Staff refusal for docker;
  - `request_access("docker")`;
  - disk use;
  - removing the data folder and the workspace through the helper container (spec §6.6, V4-del).
- **Out, as a marked seam:** the V4 hardening (spec §6.6 A, `host_not_hardened`). **Write no code for it** until Or rules. The seam is where the start mode is decided (Task 3.4): after Sysbox reads `present` and before the mode becomes `on`. Leave one comment there: `// T-11 §6.6 A (pending Or): the nosuid,nodev host-mount check goes here.` Add no enum value, flag or stub.

## Facts re-checked at e1b749ec (the plan's citations moved)
- `packages/shared/src/access-requests.ts:8` `ACCESS_CAPABILITIES` (already has `docker`); `:12` `OFFERED_CAPABILITIES = ["browser"]`; `:25` the args enum uses it. Task 3.1 deletes `OFFERED_CAPABILITIES`.
- The access code is in `apps/server/src/forms/form-service.ts`, with `settingCapability` in `apps/server/src/agents/config-service.ts`. The tool is `apps/server/src/mcp/tools/request-access.ts`. The tests are `apps/server/src/forms/access-approve.db.test.ts` and `access-lifecycle.db.test.ts`; the plan's `request-access.db.test.ts` is wrong, so extend those two.
- `form-service.ts:73`: the Chief of Staff refusal for the Browser. It becomes per capability (below).
- `apps/server/src/agents/config-store.ts:135` `browserOf`; `apps/server/src/runtime/docker/client.ts:54–55,274–276` `info()`.
- `packages/shared/src/agents.ts:383` `agentConfigResponseSchema`; `packages/shared/src/config.ts:48` `profileConfigResponseSchema`.
- `apps/server/src/agents/start.ts:51` `DockerLaunch`.
- `apps/server/src/agents/agent-runtime.ts:3971` the `ensure` call (was 3966); `:5743` the browser status (was 5738).
- `apps/server/src/workspace/workspace.ts:203–204`: `deleteWorkspace` removes the workdir, then the state folder.
- `apps/server/src/runtime/docker/exec-transport.ts:18` `AGENT_USER = "agent"`, used at `:78`, `:87` and `:121`.

## Corrections and additions to the plan

### 1. New must-solve: the exec user under Sysbox (from PR 2's CI)
- **What happens:** under `sysbox-runc`, `docker exec -u agent` resolves to uid 1000 (the build-time id), although the entrypoint remapped agent to `HOST_UID` (`getent passwd agent` shows the new id in the same container). `-u <uid>:<gid>` resolves correctly but has no supplementary groups, so it loses the `docker` group.
- **The fix (tech lead, certainty 4), for every Docker-runtime exec, not only Docker inside, so there is one path:**
  - `exec-transport.ts` execs with the **numeric** `User: "<HOST_UID>:<HOST_GID>"` (the ids `ContainerManager` already holds), never the name `agent`;
  - it sets `HOME=/home/agent`, `USER=agent`, `LOGNAME=agent` and `SHELL=/usr/bin/zsh` in the exec env explicitly, exactly as the entrypoint's own drop does (`images/base/entrypoint.sh:78–79`). Then nothing depends on Docker's passwd lookup;
  - the socket's group comes from PR 2 (below), so no supplementary group is needed.
- **The PR 2 side** (the tech lead asks PR 2's dev; it is not PR 3's code): after dockerd is up, the entrypoint runs `chgrp "$gid" /var/run/docker.sock && chmod 0660 /var/run/docker.sock`, where `$gid` is the remapped primary group. Then the numeric exec user reaches the socket through its primary group.
- **Tests:**
  - "every Docker exec uses the numeric uid:gid and the explicit HOME/USER/LOGNAME/SHELL", for the harness exec, the home scrub and `execRun`;
  - the existing exec-transport tests are updated.
- **Not verified:** a new row V16 in spec §3.1: "under sysbox-runc, the harness exec runs as HOST_UID with HOME=/home/agent and can use the socket". Run it in PR 2's CI kit when it runs again.

### 2. The start mode and the env (Task 3.4)
- The modes are `off | on | unavailable:no_sysbox | unavailable:unknown`. `unavailable:*` sets `Env` `DOCKER_INSIDE=unavailable:<reason>`, with no runtime and no data bind.
- Test names: "unavailable:no_sysbox: no runtime and no bind, DOCKER_INSIDE=unavailable:no_sysbox, never Privileged". The same for `unknown`.
- The proxy A5 "setuid gate" paragraph in Task 3.4 is **replaced** by the seam above: no V4 code in PR 3.

### 3. The Chief of Staff and docker (Task 3.7)
- `request_access("docker")` from a Chief of Staff is refused at once, like the Browser (`form-service.ts:73`): "Your Docker inside setting is built in to a Chief of Staff and can't change." Make the constant a function of the capability (`chiefBuiltInAccess(c)`), so there is one rule.
- An Approve whose write fails with 409 `built_in` maps to `cannot_approve` (PR 1's rule).
- The order of the docker refusals: spawned → Chief of Staff → already on → open request → local → Sysbox `absent`. `unknown` doesn't refuse.

### 4. Removing the workspace (Task 3.6, spec §6.6 V4-del)
- `deleteWorkspace` (`workspace.ts:203–204`): when the agent's Docker data folder exists, remove **the workdir and the state folder** through the helper container. Inner root may have left root-owned subfolders in the workspace, which the factory user can't empty.
- Agents with no data folder keep today's `SafeFs.removeAll`.
- The helper's image is `config.defaultImage`, pulled through `ContainerManager.ensureImage` first; the run is runc, unprivileged, `--network none`.
- Test: "an agent with a docker data folder has its workdir and state folder removed by the helper; one without keeps SafeFs".

### 5. The Session line for a Docker grant (parked in PR 1)
- Task 3.1's `DOCKER_TURNED_ON` line goes through `config_changed` with `requestedBy`, like the Browser. That is server data only; PR 4 renders it.
- Test: "approving docker writes config_changed with the docker line and requestedBy".

### 6. The smoke test on this host (Task 3.8, replaced)
- Ports **5483** (Postgres) and **3183** (server); `FACTORY_HOME=/tmp/docker-inside-home-p3`; `FACTORY_DEFAULT_IMAGE=ghcr.io/orlevii/open-factory/base:latest` (the old image, which has no Docker Engine and no stand-in). Never `--privileged`, and no build.
- Create a Docker-runtime agent with `docker.enabled: true`. Check:
  - `docker inspect` (piped through `tr -d '\000'`): no `Runtime` override, no `/var/lib/docker` bind, `DOCKER_INSIDE=unavailable:no_sysbox`;
  - the agent got exactly one `docker_inside_unavailable` notice, and a restart sends no second one;
  - the summary reads `no_sysbox`, and `GET …/config` has `host.sysbox = "absent"`;
  - `request_access("docker")` through the MCP tool is refused with the no-Sysbox line;
  - turning the setting off re-creates the container without the env;
  - the harness exec runs as `HOST_UID` with `HOME=/home/agent` (`docker top` or `/proc/<pid>/status` through `docker exec` as root, piped through `tr -d '\000'`).
- The stand-in's messages are PR 2's smoke test, not this one.
- Terminate the agent: the state folder is gone. Stop the server by its pid file, and remove the test agent's containers by name.

### 7. Task 3.9
- The draft PR is based on `feat/docker-inside`. Name the merge order in the body: PR 2 before PR 3.
- The security review covers: the human-only setting; never privileged on any path; the helper container's mounts (only the agent's own state folder and workdir); the usage route's audience; the numeric exec user.
- No UI, so no screenshots; say so.
