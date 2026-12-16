#!/usr/bin/env bash
# The checks CI runs on the built app before it may be published to Cloudflare Pages (shell-deploy.yml).
set -eu
dist="$(dirname "$0")/../dist"

# _headers carries the cache and security headers.
test -f "$dist/_headers" || { echo "::error::dist/_headers is missing"; exit 1; }
# Pages serves index.html for unknown paths only when there is no 404.html.
if [ -e "$dist/404.html" ]; then echo "::error::dist/404.html breaks the SPA fallback"; exit 1; fi
grep -q "require-trusted-types-for 'script'" "$dist/_headers" || { echo "::error::the CSP lost require-trusted-types-for"; exit 1; }
grep -q "trusted-types brownie-sw" "$dist/_headers" || { echo "::error::the CSP lost trusted-types brownie-sw"; exit 1; }
