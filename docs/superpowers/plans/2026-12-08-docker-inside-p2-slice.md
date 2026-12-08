# T-11 PR 2 slice refresh: the base image (`feat/docker-inside-2`)

Refreshed by the tech lead on 2026-12-08 against `origin/main` at `646474a8`. The spec and the whole plan are on `feat/docker-inside` (PR 1, still unmerged). Read them read-only from the PR 1 worktree:
- spec: `/home/ubuntu/projects/open-factory/.worktrees/docker-inside/docs/superpowers/specs/2026-12-08-docker-inside.md` (§2, §3, §3.1, §6.2–6.4, §6.6);
- plan: `/home/ubuntu/projects/open-factory/.worktrees/docker-inside/docs/superpowers/plans/2026-12-08-docker-inside.md`, Tasks 2.1–2.4.

**This file overrides the plan's Tasks 2.1–2.4 where they differ.** Everything not listed below stands as written in the plan.

## Facts re-checked on main (unchanged since the spec)
- `images/base/Dockerfile`: PATH `:13`, the `gh` step `:30–38`, the agent user `:61–79`, labels `:254–259`, ENTRYPOINT `:261–263`.
- `images/base/entrypoint.sh`: the remap `:36–71`, the ready marker `:74`, the `setpriv` drop `:78–79`.
- `.github/workflows/base-image.yml:41` (shellcheck); `base-image-build.yml:96–111` (Smoke test, with the image built `load: true` in test mode at `:62–78`).
- `apps/docs/src/content/docs/contributing/development.md` exists.
- **The stand-in isn't hidden by a mount:** the factory binds only the file `/opt/factory/bin/open-factory` (`CLI_BUNDLE_TARGET`, `apps/server/src/workspace/mounts.ts:9`), never the folder, so `/opt/factory/bin/docker` stays visible.

## Corrections to the plan
1. **Base is `main`, not PR 1** (proxy D2). Open the draft PR against `main`. Task 2.4's "draft PR based on `feat/docker-inside`" is wrong; use `main`.
2. **The build budget (CTO):**
   - **one** native **arm64** local build of `base` (this host is aarch64 with no amd64 emulation; the CTO approved the swap), run in the background under `nice -n 19`. amd64 is covered by CI. The CTO also approved one tail-layer rebuild for the tini fix. That is the last one; any further build needs the CTO's OK;
   - no multi-arch builds, no `--no-cache`;
   - CI is the main check for the image.

   So:
   - Write Tasks 2.1 and 2.2's Dockerfile changes **together**, then build once.
   - **"Fails before"** is shown against the image already on the host (`ghcr.io/orlevii/open-factory/base:latest`), not against a second build.
   - **To iterate on `entrypoint.sh` and `docker-standin.sh` after the build,** bind-mount the edited scripts over the built image instead of rebuilding: `-v "$PWD/images/base/entrypoint.sh:/usr/local/bin/open-factory-entrypoint:ro"` and `-v "$PWD/images/base/docker-standin.sh:/opt/factory/bin/docker:ro"`.
   - If a Dockerfile change is needed after the one build, ask the tech lead; it costs a second build, which needs the CTO's OK.
3. **Ports**, only if needed: Postgres 5482, server 3182. The image work shouldn't need either.
4. **The docker group and `HOST_GID`:** if `HOST_GID` equals the image's `docker` group id, the entrypoint's `usermod -g` adopts that group (`entrypoint.sh:51–52`). That is harmless: the socket exists only when Docker inside is on. Add no special case, but put one smoke assertion on a normal `HOST_GID`: agent is in `docker` and its primary group is `HOST_GID`.
5. **The Sysbox kit in CI (Task 2.3):**
   - `start_agent` in `run-check.sh` must fail when `/run/open-factory/docker-failed` exists. With proxy C1 the container still becomes ready when dockerd fails, so readiness alone proves nothing.
   - Drop `check-entrypoint.sh` and the kit's Docker install step, and point `Dockerfile.check` at the built ref (or drop the file and use the ref directly).
   - The kit's source is `/home/ubuntu/open-factory/agents/3d2wsq84/workspace/sysbox-check/`.
6. **The CI evidence goes in the PR body, not the spec** (Task 2.3 step 3). The spec isn't on this branch. Post each PASS or FAIL with the runner's `uname -r` in the PR body and send it to the tech lead, who records it in spec §3.1 on PR 1's branch.
7. **The Sysbox step is blocking** (proxy D3): no allow-failure and no skip switch. If it is flaky on the runner's kernel, report it; don't work around it.
8. **Both arches:** v0.7.2 ships an arm64 .deb, so the Sysbox step runs on amd64 and arm64. The sha256 values from the release's asset digests:
   - amd64 `50cde0e1124c2f028792ca66ab6b3949730ec38768dca1ef93d669802275ddd9`;
   - arm64 `b565c1ae4fbd4df4892e771edf121e4308db5b4699402b45768d00cda52ea2e9`.

   The arm64 runner's result is the closer evidence for our host, which is arm64 as well.
9. **Never `--privileged`,** not even to make a dockerd start locally (spec §2, §3.1 V2). On this host, dockerd under runc is expected to fail, and that exercises the C1 path.
