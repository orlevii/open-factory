#!/bin/sh
# Regenerates chromium.json: Docker's default seccomp profile plus the recorded
# diff in diff.json (the namespace syscalls Chromium's sandbox needs).
#
# upstream-default.json is a pinned copy of seccomp/default.json from
# https://github.com/moby/profiles at commit
#   9ee3204f0d0cfa19ca2c6a7b0fcf5a2b353954ae   (2026-11-10)
# (moby/moby moved the file there; it is what Docker vendors). To sync, download
# that file at a newer commit, update the commit above, and rerun this script.
#
# Every syscall named in diff.json is first removed from the upstream rules
# (they are gated on capabilities, or argument-filtered, and a second rule for
# the same syscall would conflict), then diff.json's rules are appended.
# Output is deterministic: keys sorted, upstream rule order kept.
set -eu

dir=$(cd "$(dirname "$0")" && pwd)

jq -S --slurpfile diff "$dir/diff.json" '
  ($diff[0].syscalls | map(.names) | add) as $replaced
  | .syscalls |= (
      map(.names |= map(select(. as $n | $replaced | index($n) | not)))
      | map(select(.names | length > 0))
      + $diff[0].syscalls
    )
' "$dir/upstream-default.json" > "$dir/chromium.json.tmp"
mv "$dir/chromium.json.tmp" "$dir/chromium.json"
