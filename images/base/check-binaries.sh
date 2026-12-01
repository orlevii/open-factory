#!/usr/bin/env bash
# Usage: check-binaries.sh <image>
# Runs `claude --version` and `codex --version` inside the image and compares them with
# the pins in claude-code-version and codex-version.
set -euo pipefail
image="${1:?usage: check-binaries.sh <image>}"
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
want_claude="$(tr -d '\n' < "$dir/claude-code-version")"
want_codex="$(tr -d '\n' < "$dir/codex-version")"
fail=0
check() {
  local bin="$1" want="$2" got
  got="$(docker run --rm --entrypoint "$bin" "$image" --version)"
  if [[ "$got" == "$want" || "$got" == "$want "* || "$got" == "$bin-cli $want" ]]; then
    echo "ok: $bin $want"
  else
    echo "FAIL: $bin reports '$got', pinned $want" >&2
    fail=1
  fi
}
check claude "$want_claude"
check codex "$want_codex"
exit "$fail"
