#!/usr/bin/env bash
# Shell compatibility: runs this checkout's shell contract tests (the `shell-contract` vitest project) against the
# server of the latest GitHub Release, built from that tag's source (Brownie has no server image).
#
# CI only (the `shell-compat` job in ci.yml). It starts a server and a Postgres-backed database, so never run it
# against live ports. Needs: gh, git, pnpm, node, openssl, curl, a reachable Postgres in DATABASE_URL.
#
# Skips with a notice (exit 0) when there is no release yet, or when the release has no shell contract
# (`GET /api/shell` is 404: the tech lead's ruling, #435. Any other failure fails).
#
# Env: GITHUB_REPOSITORY and GH_TOKEN (gh), DATABASE_URL, RUNNER_TEMP (scratch dir, default /tmp).
# For local testing only:
#   SHELL_COMPAT_REF   a commit-ish to use instead of the latest release tag
#   SHELL_COMPAT_PORT  the server's port instead of 3100 (the agent port is that + 1)
set -euo pipefail

scratch="${RUNNER_TEMP:-/tmp}"
port="${SHELL_COMPAT_PORT:-3100}"
agent_port=$((port + 1))
client_origin="http://localhost:5999"
base="http://localhost:${port}"
main_dir="$PWD"
release_dir="$scratch/release"

cleanup() {
  if [ -f "$scratch/server.pid" ]; then
    kill "$(cat "$scratch/server.pid")" 2>/dev/null || true
    rm -f "$scratch/server.pid"
  fi
  if [ -d "$release_dir" ]; then
    git -C "$main_dir" worktree remove --force "$release_dir" 2>/dev/null || true
  fi
}
trap cleanup EXIT

if [ -n "${SHELL_COMPAT_REF:-}" ]; then
  tag="$SHELL_COMPAT_REF"
  ref="$tag"
else
  if ! tag=$(gh release view --repo "$GITHUB_REPOSITORY" --json tagName -q .tagName 2> "$scratch/gh.err"); then
    # Skip only when there is no release. Auth, rate limit and network errors fail.
    if grep -qi "release not found" "$scratch/gh.err"; then
      echo "::notice title=Shell compatibility::No release yet: skipped. This job turns itself on with the first release."
      exit 0
    fi
    echo "::error::could not read the latest release: $(head -c 300 "$scratch/gh.err")"
    exit 1
  fi
  git fetch --depth 1 origin "refs/tags/$tag:refs/tags/$tag"
  ref="refs/tags/$tag"
fi

git worktree add --detach "$release_dir" "$ref"

# The tag's own lockfile and node_modules, never main's.
(cd "$release_dir" && pnpm install --frozen-lockfile && pnpm build)

secret=$(openssl rand -hex 32)
# So the log tail of a failed boot can never show it.
echo "::add-mask::$secret"
(
  cd "$release_dir"
  # NODE_ENV=development so an http://localhost client origin is accepted (spec §4.1).
  PORT="$port" \
    BROWNIE_AGENT_PORT="$agent_port" \
    PUBLIC_URL="$base" \
    BROWNIE_HOME="$scratch/home" \
    BROWNIE_SECRET_KEY="$secret" \
    BROWNIE_CLIENT_ORIGINS="$client_origin" \
    NODE_ENV=development \
    nohup node apps/server/dist/index.js > "$scratch/server.log" 2>&1 &
  echo $! > "$scratch/server.pid"
)

ready=false
for _ in $(seq 1 60); do
  if [ "$(curl -s -o /dev/null -w '%{http_code}' "$base/api/status" || true)" = 200 ]; then
    ready=true
    break
  fi
  sleep 1
done
if [ "$ready" != true ]; then
  echo "::error::the server of $tag did not answer /api/status within 60 s"
  tail -n 50 "$scratch/server.log"
  exit 1
fi

if [ "$(curl -s -o /dev/null -w '%{http_code}' "$base/api/shell" || true)" = 404 ]; then
  echo "::notice title=Shell compatibility::the latest release $tag has no shell contract; skipped."
  exit 0
fi

echo "Running the shell contract tests against $tag"
cd "$main_dir"
CONTRACT_SERVER_URL="$base" CONTRACT_CLIENT_ORIGIN="$client_origin" pnpm vitest run --project shell-contract
