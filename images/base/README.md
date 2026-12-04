# Open Factory base image

`ghcr.io/orlevii/open-factory/base` — Ubuntu 24.04 with a full developer toolchain, Claude Code and Codex, for linux/amd64 and linux/arm64. It contains **no factory code**: the factory bind-mounts the `open-factory` CLI and reaches its MCP server over HTTP, so factory updates never need a rebuild. Upgrading Claude Code or Codex means rebuilding the image.

## Contents

- **System:** build-essential, curl, wget, git, gh, ripgrep, fd, jq, yq (mikefarah), unzip, zip, less, vim, htop, openssh-client, gnupg, tmux, sudo, tini; zsh + oh-my-zsh; `en_US.UTF-8`; UTC (set `TZ` to change)
- **Python:** uv with Python 3.12 as `python`/`python3`, poetry. Install packages with uv (`uv add`, `uv tool install`, `uv pip install` into a venv); `python3 -m pip install` into the managed Python is refused (externally managed; there is no bare `pip`)
- **Node:** nvm + Node 24 (`/opt/nvm/current/bin` on `PATH`, so non-interactive shells find `node`), pnpm via corepack
- **Rust:** rustup stable (minimal profile + rustfmt, clippy)
- **Claude Code:** `/usr/local/bin/claude`, auto-updater disabled. The version is the `io.open-factory.claude.version` label
- **Codex:** `/usr/local/bin/codex` and its code-mode host `/usr/local/bin/codex-code-mode-host` (Codex runs every tool through it), pinned release tarballs verified against `codex.sha256` and `codex-code-mode-host.sha256`. The version is the `io.open-factory.codex.version` label
- **User:** non-root `agent` (zsh). Toolchains live in world-writable `/opt` dirs, so `agent` can `npm i -g`, `cargo install`, `uv tool install` and `rustup component add`. `agent` has passwordless `sudo` for apt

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
docker run --rm -it -e HOST_UID=$(id -u) -e HOST_GID=$(id -g) ghcr.io/orlevii/open-factory/base:latest zsh
```

## Extending

The image's `USER` is root, so `apt-get` works directly. Leave `USER` as root at the end.

```dockerfile
FROM ghcr.io/orlevii/open-factory/base:latest
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client \
 && rm -rf /var/lib/apt/lists/*
```

```dockerfile
FROM ghcr.io/orlevii/open-factory/base:latest
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
RUN npx -y playwright install --with-deps chromium && chmod -R a+rwX /opt/playwright
```

## Browser image

`ghcr.io/orlevii/open-factory/base:browser` is the base plus a headless Chromium (from Playwright, in `/opt/ms-playwright`), so an agent can share a browser as a [viewport](https://orlevii.github.io/open-factory/self-hosting/viewports/). It is about 1.2 GB larger than `base`, and the default base image has no browser. Set it as the agent's `image:`. The `agent-browser` CLI itself is in every base image, pinned by `agent-browser-version`; only the Chromium it drives is browser-only.

The published browser image is built from the exact published base digest of the same run, so `browser-sha-<short>` is `sha-<short>` plus the browser layers.

Trust: `agent-browser` (in the base) and Playwright are npm packages installed by exact version, so npm's registry integrity covers them. The Chromium and ffmpeg archives are not npm packages: the build asks the pinned Playwright for their URLs, downloads them itself and checks each against the committed `playwright-chromium.sha256` / `playwright-ffmpeg.sha256` before extracting it; a mismatch fails the build, and so does anything else Playwright would add to `/opt/ms-playwright`. The image sets `PLAYWRIGHT_SKIP_BROWSER_GC=1`, so a project's own `playwright install` (another version) adds its browsers next to this Chromium instead of deleting it. Chromium runs without its own sandbox inside the container, so the container is the only isolation boundary around the browser.

## Tags

- `latest`: the newest build of `main` that passed the smoke tests on both arches (also rebuilt weekly)
- `sha-<short>`: the build of that `main` commit; never overwritten
- `X.Y.Z`, `X.Y`: from `base-vX.Y.Z` git tags (these never move `latest`)

The `browser` image has the same tags with a `browser-` prefix: `browser` (like `latest`), `browser-sha-<short>`, `browser-X.Y.Z` and `browser-X.Y`.

The browser tags are published after the base tags of the same run, so `browser` can lag `latest` by design: while that leg runs, or for good when it fails (the base tags still go out). Re-running the failed browser leg of an older run moves the browser tags back to that run's commit; to catch up, dispatch a new run instead.

Every tag is a manifest list for linux/amd64 and linux/arm64. Pin a digest for full reproducibility.

## Development

```
v=$(curl -fsSL https://downloads.claude.ai/claude-code-releases/latest)
docker build --target base -t open-factory-base:test --build-arg CLAUDE_CODE_VERSION=$v --build-arg CODEX_VERSION=$(cat images/base/codex-version) --build-arg AGENT_BROWSER_VERSION=$(cat images/base/agent-browser-version) images/base
images/base/test/smoke.sh open-factory-base:test $v   # on macOS add SMOKE_SKIP_OWNERSHIP=1
```

The browser image is the `browser` stage of the same Dockerfile. Every build needs the pinned agent-browser version (the base installs the CLI); the browser stage also needs the Playwright version:

```
docker build --target browser -t open-factory-base:browser-test --build-arg CLAUDE_CODE_VERSION=$v --build-arg CODEX_VERSION=$(cat images/base/codex-version) --build-arg AGENT_BROWSER_VERSION=$(cat images/base/agent-browser-version) --build-arg PLAYWRIGHT_VERSION=$(cat images/base/playwright-version) images/base
```

Without a build context the `browser` stage builds the base stage from the Dockerfile. To build it on an existing base image instead (as CI does with the published base digest), add `--build-context base=docker-image://<image>`.

A plain `docker build` with no `--target` builds the base too. The contract checks need GNU coreutils `timeout` on PATH (on macOS: `brew install coreutils`; `gtimeout` alone is not enough unless aliased).

Hand-pinned versions (`YQ_VERSION`, `RUSTUP_VERSION`, `UV_VERSION`, `NVM_VERSION`, `PNPM_VERSION` + `PNPM_SHA512`, `OHMYZSH_COMMIT`) are `ARG`s in the Dockerfile. When bumping, pick a release at least 7 days old; `PNPM_SHA512` is the hex form of `npm view pnpm@<version> dist.integrity`.

Bumping `playwright-version` (same 7-day rule) also means new Chromium and ffmpeg hashes: run `images/base/playwright-sha256.sh` (needs node/npm and curl, for example inside the base image), which asks that Playwright release for its linux x86_64 and aarch64 archive URLs, downloads them and rewrites `playwright-<name>.sha256` (`chromium`, `ffmpeg`), each starting with a `# playwright <version>` line. Review the diff. The browser build fails until that line equals `playwright-version` and the hashes match. The Dockerfile copies `playwright-*.sha256`, so if a future Playwright downloads a third archive, the script writes its file and the build picks it up.
