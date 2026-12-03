#!/usr/bin/env bash
# Usage: playwright-sha256.sh
# Regenerates playwright-<name>.sha256 (chromium, ffmpeg; next to this script) for the Playwright
# version in playwright-version. Run it after bumping playwright-version, then review the diff: the
# browser build fails until these files name that version (their `# playwright <version>` line) and
# match the archives that Playwright release downloads.
# For each arch it asks that exact Playwright release which archives it would download for
# Ubuntu 24.04 (install --dry-run, as the Dockerfile does), downloads them over TLS and records
# their sha256. Needs node/npm, curl, awk and sha256sum (the base image has them all).
set -euo pipefail
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
version="$(tr -d '\n' < "$dir/playwright-version")"
if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "playwright-version must be one x.y.z version, got: '$version'" >&2
  exit 1
fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/out" "$tmp/dl"
npm i --prefix "$tmp/pw" --no-save --no-package-lock --no-audit --no-fund --ignore-scripts "playwright@${version}" >/dev/null
pw="$tmp/pw/node_modules/.bin/playwright"
[ "$("$pw" --version)" = "Version ${version}" ] || { echo "installed Playwright is not ${version}" >&2; exit 1; }
# Same arch names as codex.sha256 (uname -m); the Playwright platform names of the base image's OS.
for pair in x86_64:ubuntu24.04-x64 aarch64:ubuntu24.04-arm64; do
  arch="${pair%%:*}"
  PLAYWRIGHT_HOST_PLATFORM_OVERRIDE="${pair#*:}" PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
    "$pw" install --dry-run --no-shell chromium > "$tmp/plan-$arch"
  mapfile -t downloads < <(awk '/^  Install location:/ { loc = $3 } /^  Download url:/ { print loc, $3 }' "$tmp/plan-$arch")
  [ "${#downloads[@]}" -gt 0 ] || { echo "Playwright lists no downloads for $arch" >&2; exit 1; }
  for d in "${downloads[@]}"; do
    loc="${d%% *}"
    url="${d#* }"
    name="$(basename "$loc")"
    name="${name%-*}"
    [[ "$url" == https://* ]] || { echo "refusing a non-https URL for $name: $url" >&2; exit 1; }
    curl -fsSL "$url" -o "$tmp/dl/$name-$arch.zip"
    hash="$(sha256sum "$tmp/dl/$name-$arch.zip" | cut -d' ' -f1)"
    sums="$tmp/out/playwright-$name.sha256"
    # The Dockerfile requires this line to equal its PLAYWRIGHT_VERSION; awk's `$2 == arch` skips it.
    [ -f "$sums" ] || echo "# playwright ${version}" > "$sums"
    echo "${hash}  ${arch}" >> "$sums"
    echo "$name $arch $url $hash"
  done
done
rm -f "$dir"/playwright-*.sha256
cp "$tmp"/out/playwright-*.sha256 "$dir/"
