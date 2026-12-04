#!/usr/bin/env bash
# Smoke test for the browser image (spec §3). Usage: smoke.sh <image>
# Runs it as a uid with no passwd entry (4242:4242) and as 501:20 (Mac-style), under the
# committed seccomp profile with every capability dropped. Needs docker, curl and node 24.
set -euo pipefail

image="${1:?usage: smoke.sh <image>}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
seccomp="$here/../seccomp/chromium.json"
tmp="$(mktemp -d)"
c=""

cleanup() {
  [ -z "$c" ] || docker rm -f "$c" >/dev/null 2>&1 || true
  # The profiles are owned by the uids the container ran as: clear them as root.
  docker run --rm --user 0 --entrypoint sh -v "$tmp:/t" "$image" -c 'rm -rf /t/*' >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

ok() { echo "ok $*"; }
fail() {
  echo "FAIL: $*" >&2
  [ -z "$c" ] || docker logs "$c" 2>&1 | tail -30 >&2 || true
  exit 1
}

run_as() {
  local user="$1" token port code status
  echo "== run as $user"
  token="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  mkdir -p "$tmp/${user%%:*}/profile"
  chmod 0777 "$tmp/${user%%:*}/profile"
  printf '%s' "$token" >"$tmp/${user%%:*}/token"
  chmod 0644 "$tmp/${user%%:*}/token"
  c="browser-smoke-${user%%:*}-$$"
  docker run -d --name "$c" --user "$user" \
    --security-opt "seccomp=$seccomp" --cap-drop ALL --security-opt no-new-privileges \
    --init --shm-size 1g -p 127.0.0.1::9410 \
    -v "$tmp/${user%%:*}/profile:/profile" -v "$tmp/${user%%:*}/token:/run/browser/token:ro" \
    "$image" >/dev/null
  ok "run_as $user"

  port="$(docker port "$c" 9410/tcp | head -1 | sed 's/.*://')"
  for _ in $(seq 1 100); do
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/json/version" || true)"
    [ "$code" = 401 ] && break
    sleep 0.2
  done
  [ "$code" = 401 ] || fail "no token: want 401, got $code"
  ok "401 without the token"

  # Chromium may take a moment after the forwarder is up.
  for _ in $(seq 1 100); do
    version="$(curl -s -H "Authorization: Bearer $token" "http://127.0.0.1:$port/json/version" || true)"
    echo "$version" | grep -q webSocketDebuggerUrl && break
    sleep 0.2
  done
  echo "$version" | jq -e '(.Browser | startswith("Chrome/")) and (.webSocketDebuggerUrl | length > 0)' >/dev/null ||
    fail "/json/version: $version"
  ok "version $(echo "$version" | jq -r .Browser)"

  [ "$(node "$here/cdp.mjs" "$port" "$token" load about:blank)" = loaded ] || fail "about:blank did not load"
  ok "page load"

  node "$here/cdp.mjs" "$port" "$token" close >/dev/null || fail "Browser.close"
  status="$(timeout 5 docker wait "$c")" || fail "container still running 5 s after Browser.close"
  [ "$status" = 0 ] || fail "exit code $status"
  ok "Browser.close exits 0"

  docker rm -f "$c" >/dev/null
  c=""
}

run_as 4242:4242
run_as 501:20
echo "smoke passed"
