#!/bin/bash
# usage: run.sh <script> [args]  — runs a script/*.mjs under Xvfb with the locally-unpacked WebKit libs (see findings, "WebKit on this host")
export GIO_EXTRA_MODULES=/tmp/dev-ws-check/gn/usr/lib/aarch64-linux-gnu/gio/modules SSL_CERT_FILE=/tmp/dev-ws-check/certs/c.pem PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1
D=$(dirname "$(readlink -f "$0")")
s=$1; shift
exec timeout 280 xvfb-run -a node $D/scripts/$s "$@"
