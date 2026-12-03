#!/usr/bin/env bash
# Smoke test for the browser tag of ghcr.io/orlevii/open-factory/base (viewports spec §10).
# Run smoke.sh on the same image as well: the browser stage must not break the base.
# Usage: smoke-browser.sh IMAGE_REF
#   IMAGE_REF   local tag, or repo@sha256:... (pulled first)
set -euo pipefail

image="${1:?usage: smoke-browser.sh IMAGE_REF}"
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
want_version="$(tr -d '\n' <"$dir/agent-browser-version")"

host_uid="$(id -u)"
host_gid="$(id -g)"
c="open-factory-smoke-browser-$$"

cleanup() { docker rm -f "$c" >/dev/null 2>&1 || true; }
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
fail() {
  echo "SMOKE FAIL: $*" >&2
  exit 1
}

if [[ "$image" == *@sha256:* ]]; then
  step "pull $image"
  docker pull "$image"
fi

step "start (detached, the S5 path, with the factory's no-new-privileges)"
# Mirrors the factory's container spec (apps/server/src/runtime/docker/spec-hash.ts): SECURITY_OPT and TMPFS.
docker run -d --name "$c" --tmpfs /run/open-factory --security-opt no-new-privileges:true \
  -e HOST_UID="$host_uid" -e HOST_GID="$host_gid" "$image" >/dev/null
ready=
for _ in $(seq 1 60); do
  if docker exec "$c" test -f /run/open-factory/ready 2>/dev/null; then
    ready=1
    break
  fi
  sleep 0.5
done
if [ -z "$ready" ]; then
  docker logs "$c" >&2 || true
  fail "no ready marker after 30s"
fi

step "agent-browser as agent"
# shellcheck disable=SC2016 # the snippet must expand inside the container, not on the host
out="$(timeout 180 docker exec -u agent -w /home/agent "$c" bash -c '
  set -euo pipefail
  echo "uid=$(id -u)"
  agent-browser --version
  agent-browser --session smoke open "data:text/html,<title>vp-ok</title><h1>hi</h1>" >&2
  echo "title=$(agent-browser --session smoke get title)"
  shot="$(mktemp -d)/smoke.png"
  agent-browser --session smoke screenshot "$shot" >&2
  echo "screenshot_bytes=$(stat -c %s "$shot" 2>/dev/null || echo 0)"
  status="$(agent-browser --session smoke stream status --json)"
  echo "$status" >&2
  jq -e ".success == true and .data.enabled == true and .data.connected == true and (.data.port | type == \"number\" and . > 0)" <<<"$status" >/dev/null \
    || { echo "stream status: want success, enabled, connected and a port" >&2; exit 1; }
  echo "port=$(jq -r .data.port <<<"$status")"
  agent-browser --session smoke close >&2
  echo closed=ok
')" || fail "agent-browser as agent failed:"$'\n'"$out"
echo "$out"
grep -qx "uid=${host_uid}" <<<"$out" || fail "not run as the host uid"
grep -qxF "agent-browser ${want_version}" <<<"$out" || fail "agent-browser version: want ${want_version}"
grep -qx 'title=vp-ok' <<<"$out" || fail "page title: want vp-ok"
grep -Eqx 'screenshot_bytes=[1-9][0-9]*' <<<"$out" || fail "empty or missing screenshot"
grep -Eqx 'port=[0-9]+' <<<"$out" || fail "no stream port"
grep -qx 'closed=ok' <<<"$out" || fail "close failed"

step "a project's own Playwright install keeps the image's Chromium (PLAYWRIGHT_SKIP_BROWSER_GC)"
# A real `playwright install` by a Playwright whose browsers.json names another Chromium revision
# (the pinned playwright-core with its chromium revision edited; downloads go to an unreachable
# host, so nothing is fetched). Its cache GC runs before the download. Last, as a control, the same
# install without the variable must collect the Chromium, which proves the check means something.
# This step is destructive, so it runs after every other check.
pw_version="$(tr -d '\n' <"$dir/playwright-version")"
# shellcheck disable=SC2016 # the snippet must expand inside the container, not on the host
out="$(timeout 300 docker exec -u agent -w /home/agent -e PW_VERSION="$pw_version" "$c" bash -c '
  set -euo pipefail
  [ "${PLAYWRIGHT_SKIP_BROWSER_GC:-}" = 1 ] || { echo "PLAYWRIGHT_SKIP_BROWSER_GC is not 1 in the image" >&2; exit 1; }
  target="$(readlink -e /usr/local/bin/chromium)"
  d="$(mktemp -d)"
  npm i --prefix "$d" --no-update-notifier --no-save --no-package-lock --no-audit --no-fund --ignore-scripts "playwright-core@${PW_VERSION}" >/dev/null
  core="$d/node_modules/playwright-core"
  jq "(.browsers[] | select(.name == \"chromium\") | .revision) = \"1\"" "$core/browsers.json" >"$d/browsers.json"
  mv "$d/browsers.json" "$core/browsers.json"
  other_install() { PLAYWRIGHT_DOWNLOAD_HOST=https://127.0.0.1:9 node "$core/cli.js" install --no-shell chromium >"$d/log" 2>&1 || true; }
  other_install
  if readlink -e /usr/local/bin/chromium >/dev/null && /usr/local/bin/chromium --version >/dev/null; then
    echo gc_skipped=ok
  else
    cat "$d/log" >&2
  fi
  (unset PLAYWRIGHT_SKIP_BROWSER_GC; other_install)
  if [ ! -e "$target" ] && grep -q "Removing unused browser" "$d/log"; then echo gc_control=ok; else cat "$d/log" >&2; fi
')" || fail "Playwright GC check failed:"$'\n'"$out"
echo "$out"
grep -qx 'gc_skipped=ok' <<<"$out" || fail "a project's playwright install removed the image's Chromium"
grep -qx 'gc_control=ok' <<<"$out" || fail "control: without PLAYWRIGHT_SKIP_BROWSER_GC the install did not collect the Chromium, so the GC check proves nothing"

step "browser smoke checks passed"
