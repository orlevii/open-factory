# syntax=docker/dockerfile:1
# ghcr.io/orlevii/open-factory/base — see images/base/README.md and
# docs/superpowers/specs/2026-11-18-s2-base-image-design.md

ARG UV_VERSION=0.13.7
FROM ghcr.io/astral-sh/uv:${UV_VERSION} AS uv

FROM ubuntu:24.04 AS base

ARG DEBIAN_FRONTEND=noninteractive
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

ENV PATH=/opt/factory/bin:/opt/uv/bin:/opt/nvm/current/bin:/opt/cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    NVM_DIR=/opt/nvm RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo \
    UV_PYTHON_INSTALL_DIR=/opt/uv/python UV_PYTHON_BIN_DIR=/opt/uv/bin \
    UV_TOOL_DIR=/opt/uv/tools UV_TOOL_BIN_DIR=/opt/uv/bin \
    COREPACK_HOME=/opt/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    DISABLE_AUTOUPDATER=1 LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8

# 2. apt packages, locale, timezone
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      build-essential ca-certificates curl wget git ripgrep fd-find jq unzip zip less vim htop \
      openssh-client gnupg tmux locales tzdata sudo zsh tini xz-utils \
 && ln -s /usr/bin/fdfind /usr/local/bin/fd \
 && locale-gen en_US.UTF-8 \
 && ln -sf /usr/share/zoneinfo/Etc/UTC /etc/localtime && echo Etc/UTC > /etc/timezone \
 && rm -rf /var/lib/apt/lists/*

# 3. gh from GitHub's official apt repository
RUN install -d -m 0755 /etc/apt/keyrings \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
      -o /etc/apt/keyrings/githubcli-archive-keyring.gpg \
 && chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
      > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/*

# 4. yq (mikefarah), checksum-verified
ARG YQ_VERSION=v4.54.3
RUN <<'EOF'
set -euo pipefail
arch="$(dpkg --print-architecture)"
base="https://github.com/mikefarah/yq/releases/download/${YQ_VERSION}"
tmp="$(mktemp -d)"
cd "$tmp"
curl -fsSL "$base/yq_linux_${arch}" -o "yq_linux_${arch}"
curl -fsSL "$base/checksums" -o checksums
curl -fsSL "$base/checksums_hashes_order" -o checksums_hashes_order
# checksums lines are "<file> <hash1> <hash2> ..."; the hash order is listed one per line.
idx="$(grep -nx 'SHA-256' checksums_hashes_order | cut -d: -f1)"
want="$(awk -v f="yq_linux_${arch}" -v n="$((idx + 1))" '$1 == f { print $n }' checksums)"
[[ "$want" =~ ^[0-9a-f]{64}$ ]] || { echo "no SHA-256 for yq_linux_${arch}" >&2; exit 1; }
echo "${want}  yq_linux_${arch}" | sha256sum -c -
install -m 0755 "yq_linux_${arch}" /usr/local/bin/yq
cd /
rm -rf "$tmp"
EOF

# 5. agent user (1000:1000), first after root in passwd/group (spec §5.3), passwordless sudo
RUN <<'EOF'
set -euo pipefail
userdel --remove ubuntu
if getent group ubuntu >/dev/null; then groupdel ubuntu; fi
groupadd --gid 1000 agent
useradd --uid 1000 --gid 1000 --create-home --home-dir /home/agent --shell /usr/bin/zsh agent
for f in /etc/passwd /etc/group; do
  line="$(grep '^agent:' "$f")"
  { grep '^root:' "$f"; echo "$line"; grep -v -e '^root:' -e '^agent:' "$f"; } > "$f.new"
  cat "$f.new" > "$f"   # keep the original file's mode and owner
  rm "$f.new"
done
[ "$(sed -n 2p /etc/passwd | cut -d: -f1)" = agent ]
echo 'agent ALL=(ALL:ALL) NOPASSWD: ALL' > /etc/sudoers.d/agent
chmod 0440 /etc/sudoers.d/agent
visudo -cf /etc/sudoers.d/agent
install -d -m 0755 /opt/factory/bin /run/open-factory
EOF

# 6. oh-my-zsh at a pinned commit (fetch by SHA: a shallow clone can't check out an older commit)
ARG OHMYZSH_COMMIT=6010fb6260f359e71d99ba25f05f9215809b3ed2
RUN <<'EOF'
set -euo pipefail
git init -q /home/agent/.oh-my-zsh
cd /home/agent/.oh-my-zsh
git remote add origin https://github.com/ohmyzsh/ohmyzsh.git
git fetch -q --depth 1 origin "$OHMYZSH_COMMIT"
git checkout -q FETCH_HEAD
cp templates/zshrc.zsh-template /home/agent/.zshrc
# No self-update from inside agent containers; the image is rebuilt instead.
sed -i "s/^# zstyle ':omz:update' mode disabled/zstyle ':omz:update' mode disabled/" /home/agent/.zshrc
grep -q "^zstyle ':omz:update' mode disabled" /home/agent/.zshrc
cat >> /home/agent/.zshrc <<'ZSHRC'

# nvm command for interactive shells (node itself is on PATH via the image ENV)
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
ZSHRC
chown -R agent:agent /home/agent
EOF

# 7. Rust: rustup-init verified by sha256, minimal profile + rustfmt + clippy
ARG RUSTUP_VERSION=1.29.3
RUN <<'EOF'
set -euo pipefail
case "$(uname -m)" in
  x86_64) target=x86_64-unknown-linux-gnu ;;
  aarch64) target=aarch64-unknown-linux-gnu ;;
  *) echo "unsupported arch $(uname -m)" >&2; exit 1 ;;
esac
base="https://static.rust-lang.org/rustup/archive/${RUSTUP_VERSION}/${target}"
tmp="$(mktemp -d)"
cd "$tmp"
# The .sha256 file reads "<hash> *./rustup-init", so the binary must be ./rustup-init in the cwd.
curl -fsSL "$base/rustup-init" -o rustup-init
curl -fsSL "$base/rustup-init.sha256" -o rustup-init.sha256
sha256sum -c rustup-init.sha256
chmod +x rustup-init
./rustup-init -y --no-modify-path --profile minimal --default-toolchain stable
rustup component add rustfmt clippy
cd /
rm -rf "$tmp" "$RUSTUP_HOME/downloads" "$RUSTUP_HOME/tmp"
chmod -R a+rwX "$RUSTUP_HOME" "$CARGO_HOME"
EOF

# 8. Python: uv-managed 3.12 as python/python3/python3.12, poetry via uv tool
COPY --from=uv /uv /uvx /usr/local/bin/
RUN <<'EOF'
set -euo pipefail
uv python install 3.12 --default
uv tool install poetry
uv cache clean
rm -rf /root/.cache/uv
for b in python python3 python3.12 poetry; do test -x "/opt/uv/bin/$b"; done
chmod -R a+rwX /opt/uv
EOF

# 9. Node: nvm + Node 24 (latest 24.x), /opt/nvm/current, pnpm pinned via corepack with sha512
ARG NVM_VERSION=v0.41.0
ARG PNPM_VERSION=12.19.0
ARG PNPM_SHA512=87327b6619853205834e4be59ba3a231e303d9f5e435912ede3312b7539b79af890942f6513b05a4690745666888045c09b33fc420c2cd2d3bd95c01ba21dbeb
RUN <<'EOF'
set -euo pipefail
git clone -q --depth 1 --branch "$NVM_VERSION" https://github.com/nvm-sh/nvm.git "$NVM_DIR"
# nvm.sh may return non-zero when no default exists yet; check for the function instead.
. "$NVM_DIR/nvm.sh" || true
command -v nvm >/dev/null
nvm install 24
nvm alias default 24
ln -s "$(dirname "$(dirname "$(nvm which default)")")" "$NVM_DIR/current"
corepack enable pnpm
corepack install -g "pnpm@${PNPM_VERSION}+sha512.${PNPM_SHA512}"
# pnpm 12 fetches its native binary into COREPACK_HOME on first run; pre-warm it so agents work offline.
# The native binary is trusted through the pinned pnpm package's own integrity, not covered by PNPM_SHA512.
pnpm -v
nvm cache clear
npm cache clean --force
rm -rf /root/.npm /root/.cache
chmod -R a+rwX "$NVM_DIR" "$COREPACK_HOME"
EOF

# 10. entrypoint
COPY --chmod=0755 entrypoint.sh /usr/local/bin/open-factory-entrypoint

# 11. Claude Code: exact pinned binary, verified against the release manifest's sha256
ARG CLAUDE_CODE_VERSION
RUN <<'EOF'
set -euo pipefail
if [[ ! "${CLAUDE_CODE_VERSION:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "build-arg CLAUDE_CODE_VERSION is required (e.g. 2.1.331), got '${CLAUDE_CODE_VERSION:-}'" >&2
  exit 1
fi
case "$(uname -m)" in
  x86_64) platform=linux-x64 ;;
  aarch64) platform=linux-arm64 ;;
  *) echo "unsupported arch $(uname -m)" >&2; exit 1 ;;
esac
base="https://downloads.claude.ai/claude-code-releases/${CLAUDE_CODE_VERSION}"
checksum="$(curl -fsSL "$base/manifest.json" | jq -r --arg p "$platform" '.platforms[$p].checksum // empty')"
if [[ ! "$checksum" =~ ^[0-9a-f]{64}$ ]]; then
  echo "no valid checksum for $platform in $base/manifest.json" >&2
  exit 1
fi
tmp="$(mktemp -d)"
curl -fsSL "$base/$platform/claude" -o "$tmp/claude"
echo "${checksum}  $tmp/claude" | sha256sum -c -
install -m 0755 "$tmp/claude" /usr/local/bin/claude
rm -rf "$tmp"
EOF

# 12. Codex: pinned release tarball, verified against the committed codex.sha256
ARG CODEX_VERSION
COPY codex.sha256 codex-code-mode-host.sha256 /tmp/
RUN <<'EOF'
set -euo pipefail
if [[ ! "${CODEX_VERSION:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "build-arg CODEX_VERSION is required (e.g. 0.172.0), got '${CODEX_VERSION:-}'" >&2
  exit 1
fi
arch="$(uname -m)"
case "$arch" in
  x86_64|aarch64) triple="${arch}-unknown-linux-musl" ;;
  *) echo "unsupported arch $arch" >&2; exit 1 ;;
esac
tmp="$(mktemp -d)"
cd "$tmp"
curl -fsSL "https://github.com/openai/codex/releases/download/rust-v${CODEX_VERSION}/codex-${triple}.tar.gz" -o "codex-${triple}.tar.gz"
want="$(awk -v a="$arch" '$2 == a { print $1 }' /tmp/codex.sha256)"
[[ "$want" =~ ^[0-9a-f]{64}$ ]] || { echo "no sha256 for $arch in codex.sha256" >&2; exit 1; }
echo "${want}  codex-${triple}.tar.gz" | sha256sum -c -
tar -xzf "codex-${triple}.tar.gz"
install -m 0755 "codex-${triple}" /usr/local/bin/codex
# Codex runs every tool (shell, apply_patch, MCP) through its code-mode host, looked up next to its own binary:
# without it, code mode fails closed and the agent can only talk.
curl -fsSL "https://github.com/openai/codex/releases/download/rust-v${CODEX_VERSION}/codex-code-mode-host-${triple}.tar.gz" -o "codex-code-mode-host-${triple}.tar.gz"
want="$(awk -v a="$arch" '$2 == a { print $1 }' /tmp/codex-code-mode-host.sha256)"
[[ "$want" =~ ^[0-9a-f]{64}$ ]] || { echo "no code-mode host sha256 for $arch in codex-code-mode-host.sha256" >&2; exit 1; }
echo "${want}  codex-code-mode-host-${triple}.tar.gz" | sha256sum -c -
tar -xzf "codex-code-mode-host-${triple}.tar.gz"
install -m 0755 "codex-code-mode-host-${triple}" /usr/local/bin/codex-code-mode-host
cd /
rm -rf "$tmp" /tmp/codex.sha256 /tmp/codex-code-mode-host.sha256
EOF

# 13. agent-browser: exact pinned npm package (npm's registry integrity covers it). Part of the base
# so that every image has the CLI; the browser stage adds the Chromium it drives.
ARG AGENT_BROWSER_VERSION
RUN <<'EOF2'
set -euo pipefail
if [[ ! "${AGENT_BROWSER_VERSION:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "build-arg AGENT_BROWSER_VERSION is required (see images/base/agent-browser-version), got '${AGENT_BROWSER_VERSION:-}'" >&2
  exit 1
fi
# --ignore-scripts: agent-browser's postinstall falls back to an unverified GitHub download when
# its platform package is missing. The native binary must come from the platform package instead;
# the launcher links it on the first run.
npm i -g --ignore-scripts "agent-browser@${AGENT_BROWSER_VERSION}"
root="$(npm root -g)"
case "$(uname -m)" in
  x86_64) pkg=cli-linux-x64-gnu ;;
  aarch64) pkg=cli-linux-arm64-gnu ;;
  *) echo "unsupported arch $(uname -m)" >&2; exit 1 ;;
esac
test -x "$root/agent-browser/node_modules/@agent-browser/$pkg/bin/agent-browser" \
  || { echo "agent-browser platform package @agent-browser/$pkg is missing" >&2; exit 1; }
[ "$(agent-browser --version)" = "agent-browser ${AGENT_BROWSER_VERSION}" ]
npm cache clean --force
rm -rf /root/.npm /root/.cache
# Like the toolchains above: agent can upgrade agent-browser.
chmod -R a+rwX "$root/agent-browser"
EOF2

# 14. metadata
LABEL org.opencontainers.image.source="https://github.com/orlevii/open-factory" \
      org.opencontainers.image.description="Open Factory agent base image: Ubuntu 24.04, developer toolchain, Claude Code, Codex and agent-browser" \
      org.opencontainers.image.licenses="MIT" \
      io.open-factory.claude.version="${CLAUDE_CODE_VERSION}" \
      io.open-factory.codex.version="${CODEX_VERSION}" \
      io.open-factory.agent-browser.version="${AGENT_BROWSER_VERSION}"

USER root
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/open-factory-entrypoint"]
CMD ["sleep", "infinity"]

# ---------------------------------------------------------------------------------------------
# browser: the base (which has agent-browser) plus a headless Chromium (spec 2026-12-03-viewport §10).
# Published as the browser-* tags until the standalone browser image replaces it.
# agent-browser's own `install` downloads Chrome for Testing, which has no linux/arm64 build, so
# Chromium comes from Playwright (pinned in playwright-version). Trust: both npm packages are
# installed by exact version, so npm's registry integrity covers them. The Chromium and ffmpeg
# archives are not npm packages: the pinned Playwright names their URLs, and this step downloads
# them itself and checks each against the committed playwright-<name>.sha256 (chromium, ffmpeg)
# BEFORE extracting it. Each of those files starts with `# playwright <version>`, which must equal
# PLAYWRIGHT_VERSION: a playwright-version bump fails the build until playwright-sha256.sh is rerun
# and its diff reviewed, and a changed archive fails it at the checksum.
# A named build context `base` (docker-image://<published base digest>, as CI does) replaces the
# base stage above; without one, the base stage is built from this file.
FROM base AS browser

ARG PLAYWRIGHT_VERSION
# PLAYWRIGHT_SKIP_BROWSER_GC: any later `playwright install` (an agent's project with its own
# Playwright version) would otherwise garbage-collect every browser in /opt/ms-playwright that its
# own version doesn't use, including this Chromium, and leave /usr/local/bin/chromium dangling.
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
    PLAYWRIGHT_SKIP_BROWSER_GC=1 \
    AGENT_BROWSER_EXECUTABLE_PATH=/usr/local/bin/chromium
COPY playwright-*.sha256 /tmp/playwright-sha256/
# Chromium and its apt deps (the ~1 GB layer).
RUN <<'EOF2'
set -euo pipefail
if [[ ! "${PLAYWRIGHT_VERSION:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "build-arg PLAYWRIGHT_VERSION is required (see images/base/playwright-version), got '${PLAYWRIGHT_VERSION:-}'" >&2
  exit 1
fi
for sums in /tmp/playwright-sha256/*.sha256; do
  if [ "$(head -n 1 "$sums")" != "# playwright ${PLAYWRIGHT_VERSION}" ]; then
    echo "$(basename "$sums") is for '$(head -n 1 "$sums")', not '# playwright ${PLAYWRIGHT_VERSION}'. After bumping playwright-version, run images/base/playwright-sha256.sh and review the diff." >&2
    exit 1
  fi
done
arch="$(uname -m)"
tmp="$(mktemp -d)"
npm i --prefix "$tmp/pw" --no-save --no-package-lock --no-audit --no-fund --ignore-scripts "playwright@${PLAYWRIGHT_VERSION}"
pw="$tmp/pw/node_modules/.bin/playwright"
[ "$("$pw" --version)" = "Version ${PLAYWRIGHT_VERSION}" ]
# Ask the pinned Playwright what it would download here (its own URLs and install dirs), then
# download, verify and extract each archive the way Playwright does (unzip + INSTALLATION_COMPLETE).
"$pw" install --dry-run --no-shell chromium > "$tmp/plan"
mapfile -t downloads < <(awk '/^  Install location:/ { loc = $3 } /^  Download url:/ { print loc, $3 }' "$tmp/plan")
[ "${#downloads[@]}" -gt 0 ] || { echo "Playwright lists no downloads:" >&2; cat "$tmp/plan" >&2; exit 1; }
for d in "${downloads[@]}"; do
  loc="${d%% *}"
  url="${d#* }"
  name="$(basename "$loc")"
  name="${name%-*}"
  [[ "$loc" == "$PLAYWRIGHT_BROWSERS_PATH"/* ]] || { echo "unexpected install location for $name: $loc" >&2; exit 1; }
  [[ "$url" == https://* ]] || { echo "refusing a non-https URL for $name: $url" >&2; exit 1; }
  sums="/tmp/playwright-sha256/playwright-${name}.sha256"
  [ -f "$sums" ] || { echo "Playwright ${PLAYWRIGHT_VERSION} downloads $name, which has no committed playwright-${name}.sha256" >&2; exit 1; }
  want="$(awk -v a="$arch" '$2 == a { print $1 }' "$sums")"
  [[ "$want" =~ ^[0-9a-f]{64}$ ]] || { echo "no sha256 for $arch in playwright-${name}.sha256" >&2; exit 1; }
  curl -fsSL "$url" -o "$tmp/$name.zip"
  if ! echo "${want}  $tmp/$name.zip" | sha256sum -c -; then
    echo "$url does not match playwright-${name}.sha256 for $arch. If playwright-version was bumped, run images/base/playwright-sha256.sh and review the diff." >&2
    exit 1
  fi
  mkdir -p "$loc"
  unzip -q "$tmp/$name.zip" -d "$loc"
  touch "$loc/INSTALLATION_COMPLETE"
  rm "$tmp/$name.zip"
done
# Playwright now installs only the apt deps: the browsers are already in place, and any download
# it still attempted would go to an unreachable host and fail the build. Nothing may land in
# /opt/ms-playwright that was not hash-checked above, so its listing (type, mode, file size, path,
# link target) must not change. Two exceptions, neither a binary: the empty
# <browser>/DEPENDENCIES_VALIDATED markers (Playwright's 30-day cache of its host check), and
# .links/, Playwright's registry of the installs that use these browsers (path files); its only
# entry names $tmp, which is about to be deleted, so it is removed.
listing() {
  find "$PLAYWRIGHT_BROWSERS_PATH" -path "$PLAYWRIGHT_BROWSERS_PATH/.links" -prune \
    -o -type f -printf '%y %m %s %p\n' -o -printf '%y %m %p %l\n' \
    | grep -Ev "^f [0-7]+ 0 ${PLAYWRIGHT_BROWSERS_PATH}/[^/]+/DEPENDENCIES_VALIDATED\$" | LC_ALL=C sort
}
listing > "$tmp/before"
PLAYWRIGHT_DOWNLOAD_HOST=https://127.0.0.1:9 "$pw" install --with-deps --no-shell chromium
listing > "$tmp/after"
if ! diff -u "$tmp/before" "$tmp/after" >&2; then
  echo "playwright install --with-deps changed $PLAYWRIGHT_BROWSERS_PATH (above); only the hash-checked archives may be there" >&2
  exit 1
fi
rm -rf "$PLAYWRIGHT_BROWSERS_PATH/.links"
chrome=("$PLAYWRIGHT_BROWSERS_PATH"/chromium-*/chrome-linux*/chrome)
[ "${#chrome[@]}" -eq 1 ] && [ -x "${chrome[0]}" ] || { echo "expected one Playwright chromium, got: ${chrome[*]}" >&2; exit 1; }
ln -s "${chrome[0]}" "$AGENT_BROWSER_EXECUTABLE_PATH"
"$AGENT_BROWSER_EXECUTABLE_PATH" --version
npm cache clean --force
rm -rf "$tmp" /tmp/playwright-sha256 /var/lib/apt/lists/* /root/.npm /root/.cache
# Like the toolchains above: agent can add Playwright browsers.
chmod -R a+rwX "$PLAYWRIGHT_BROWSERS_PATH"
EOF2

LABEL org.opencontainers.image.description="Open Factory agent browser image: the base image plus a headless Chromium (agent-browser comes with the base)" \
      io.open-factory.playwright.version="${PLAYWRIGHT_VERSION}"

# A plain docker build (no --target) builds the base; the browser stage is opt-in.
FROM base
