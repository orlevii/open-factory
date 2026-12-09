# Open Factory base image

`ghcr.io/orlevii/open-factory/base` — Ubuntu 24.04 with a full developer toolchain, Claude Code and Codex, for linux/amd64 and linux/arm64. It holds only the `open-factory` CLI (a root-owned copy in `/usr/local/bin`); the factory bind-mounts its own CLI at `/opt/factory/bin/open-factory`, which comes first on `PATH`, and reaches its MCP server over HTTP. Upgrading Claude Code or Codex means rebuilding the image.

## Contents

- **System:** build-essential, pkg-config, libssl-dev, libffi-dev, libyaml-dev, zlib1g-dev, curl, wget, git, gh, ripgrep, fd, jq, yq (mikefarah), unzip, zip, less, vim, htop, openssh-client, gnupg, tmux, sudo, tini; `en_US.UTF-8`; UTC (set `TZ` to change). The shell is bash
- **mise:** `/usr/local/bin/mise`, pinned and verified against `mise.sha256`. It manages every versioned tool; see [Tools and mise](#tools-and-mise)
- **Default tools:** Node 24 with pnpm, and Python 3.12 with uv and poetry. Node, Python and pnpm are mise system installs under `/usr/local/share/mise`, selected by `/etc/mise/config.toml`; they run offline
- **Claude Code:** `/usr/local/bin/claude`, auto-updater disabled. The version is the `io.open-factory.claude.version` label
- **Codex:** `/usr/local/bin/codex` and its code-mode host `/usr/local/bin/codex-code-mode-host` (Codex runs every tool through it), pinned release tarballs verified against `codex.sha256` and `codex-code-mode-host.sha256`. The version is the `io.open-factory.codex.version` label
- **User:** non-root `agent` (bash). Everything the image ships is root-owned and read-only; the agent writes only its tools folder, its home and its mounts. `agent` has passwordless `sudo`, but the factory runs containers with `no-new-privileges`, so it doesn't work there

## Tools and mise

`/opt/factory/tools` is the tools folder. The factory mounts a per-agent host folder there that survives restarts, recreates and image upgrades; without a mount, the entrypoint gives the image's empty folder to `agent`. It holds:

- mise's installs, shims, cache and state (`MISE_DATA_DIR`, `MISE_CACHE_DIR`, `MISE_STATE_DIR`);
- the uv, pip, poetry and npm caches, and the pnpm store (`$PNPM_HOME/store`);
- global installs: `npm i -g` (`npm_config_prefix`), `uv tool install` (`UV_TOOL_DIR`, `UV_TOOL_BIN_DIR`), `pnpm add -g` (`PNPM_HOME`), `cargo install` (`CARGO_HOME`), `go install` (`GOPATH`), plus `RUSTUP_HOME` and `COREPACK_HOME`. Their `bin` folders are on `PATH`.

uv copies instead of hardlinking (`UV_LINK_MODE=copy`): its cache and the projects are on different mounts.

mise's shims come first on the agent's `PATH`, with auto-install on. A repo's `mise.toml`, `.tool-versions`, `.nvmrc`, `.node-version` or `.python-version` picks the version of a tool that has a shim (the image's defaults, or anything installed before) on first use, and mise installs it into the tools folder; outside a pinned repo the image's defaults run. A tool the image doesn't have yet (Go, Rust…) has no shim until it is installed: `mise use <tool>@<version>` adds it, and `mise install` installs everything a repo's config asks for. Every mise config is trusted (`trusted_config_paths = ["/"]`): the agent runs the repo's code anyway.

The folders on `PATH` that the agent can write (the tools folder's shims and bin folders) are on the agent's `PATH` only: the entrypoint runs as root with a system-only `PATH`, and the smoke test checks that no command planted there ever runs as root.


## Runtime contract

> **Do not end a user image with `USER agent`.** The entrypoint must start as root to remap `agent`; it drops privileges itself. With `HOST_UID`/`HOST_GID` set and a non-root start, the container exits with code 64.

| Item                   | Contract                                                                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `HOST_UID`, `HOST_GID` | Both or neither, integers ≥ 1. `agent` is remapped to them at start, so files written through bind mounts are owned by the host user. Unset: runs as `1000:1000` with a warning. `0`, partial or invalid values: exit 64 |
| PID 1                  | `tini`                                                                                                                                                                                                                   |
| Default command        | `sleep infinity` (keeps the container alive for `docker exec`)                                                                                                                                                           |
| Ready marker           | `/run/open-factory/ready` appears once the remap for this start has finished. Launchers mount a tmpfs at `/run/open-factory` so a stop clears it                                                                         |
| Running commands       | `docker exec -u agent -w <dir> <container> <cmd>`. A plain `docker exec` without `-u` runs as **root**                                                                                                                   |
| CLI mount              | The factory mounts the CLI read-only at `/opt/factory/bin/open-factory` (already on `PATH`)                                                                                                                              |

Interactive use:

```
docker run --rm -it -e HOST_UID=$(id -u) -e HOST_GID=$(id -g) ghcr.io/orlevii/open-factory/base:main bash
```

## Extending

Build custom images `FROM ghcr.io/orlevii/open-factory/base:<version>` (the version of the factory that runs them) and rebuild them after each factory upgrade. The image's `USER` is root, so `apt-get` works directly. Leave `USER` as root at the end.

```dockerfile
FROM ghcr.io/orlevii/open-factory/base:<version>
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client \
 && rm -rf /var/lib/apt/lists/*
```

The image's environment points every tool's installs and caches at the tools folder, and the factory mounts each agent's own folder over it. Anything a `RUN` step leaves in `/opt/factory/tools` is hidden at runtime, and without a mount it leaves root-owned files the agent can't write. Install system-wide instead, and keep caches out of the image:

```dockerfile
FROM ghcr.io/orlevii/open-factory/base:<version>
# A mise tool for every agent: a system install, then select it in the system config.
RUN export MISE_DATA_DIR=/usr/local/share/mise MISE_CACHE_DIR=/tmp/mise-cache MISE_STATE_DIR=/tmp/mise-state \
 && mise install --system go@1.25 && mise reshim \
 && mkdir -p /etc/mise/conf.d \
 && printf '[tools]\ngo = "%s"\n' "$(mise latest --installed go@1.25)" > /etc/mise/conf.d/go.toml \
 && rm -rf /tmp/mise-cache /tmp/mise-state
# A global npm CLI and a uv tool, root-owned under /usr/local.
RUN npm i -g --prefix /usr/local --cache /tmp/npm-cache some-cli && rm -rf /tmp/npm-cache
RUN UV_TOOL_DIR=/usr/local/share/uv/tools UV_TOOL_BIN_DIR=/usr/local/bin UV_CACHE_DIR=/tmp/uv-cache \
      uv tool install ruff && rm -rf /tmp/uv-cache
```

mise reads every `/etc/mise/conf.d/*.toml` after `/etc/mise/config.toml`. A Playwright browser goes to a root-owned folder:

```dockerfile
FROM ghcr.io/orlevii/open-factory/base:<version>
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
RUN npm_config_cache=/tmp/npm-cache npx -y playwright install --with-deps chromium && rm -rf /tmp/npm-cache
```

A `RUN` step that runs `node`, `npm`, `python` or `pnpm` goes through mise's shims, and mise keeps its own state in the tools folder. End the Dockerfile by emptying it:

```dockerfile
RUN find /opt/factory/tools -mindepth 1 -delete
```

Check with `docker run --rm --entrypoint ls <image> -A /opt/factory/tools`, which should print nothing.

## agent-browser

Every base image has the `agent-browser` CLI, pinned by `agent-browser-version`. It has no browser of its own: an agent with the Browser setting on drives the factory's browser container (`ghcr.io/orlevii/open-factory/browser`, see [Built-in browser](https://orlevii.github.io/open-factory/self-hosting/browser/)) through `AGENT_BROWSER_CDP`. The old `base:browser` image (the base plus a Playwright Chromium) is gone.

## Tags

- `0.0.N`: release `v0.0.N`, published by the Release workflow (an unchanged image is the previous release retagged); a factory built at that tag runs it by default
- `main`: the newest build of `main` that passed the smoke tests on both arches (also rebuilt weekly)

There is no `latest`.

Every tag is a manifest list for linux/amd64 and linux/arm64. Pin a digest for full reproducibility.

## Development

```
v=$(curl -fsSL https://downloads.claude.ai/claude-code-releases/latest)
pnpm install --frozen-lockfile && pnpm --filter @open-factory/cli build   # the image copies the built CLI
docker build -t open-factory-base:test --build-context cli=apps/cli/dist --build-arg CLAUDE_CODE_VERSION=$v --build-arg DOCKER_VERSION=$(cat images/base/docker-version) --build-arg CODEX_VERSION=$(cat images/base/codex-version) --build-arg AGENT_BROWSER_VERSION=$(cat images/base/agent-browser-version) images/base
images/base/test/smoke.sh open-factory-base:test $v   # on macOS add SMOKE_SKIP_OWNERSHIP=1
```

The contract checks need GNU coreutils `timeout` on PATH (on macOS: `brew install coreutils`; `gtimeout` alone is not enough unless aliased).

Hand-pinned versions (`YQ_VERSION`, `UV_VERSION`, `MISE_VERSION` with `mise.sha256`, `PNPM_VERSION`) are `ARG`s in the Dockerfile. When bumping, pick a release at least 7 days old; `mise.sha256` holds the `SHASUMS256.txt` lines of the two Linux binaries. Node 24 and Python 3.12 take the newest patch release at build time.

The build reads an optional `github_token` secret (mise lists GitHub releases while it installs the default tools): add `--secret id=github_token,env=GITHUB_TOKEN` when the unauthenticated rate limit gets in the way.
