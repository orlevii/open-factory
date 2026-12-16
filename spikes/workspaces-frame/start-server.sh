#!/bin/bash
# usage: start-server.sh a|b [chips]   (throwaway scratch; clean env, own ports)
x=$1; T=/tmp/dev-ws-check
if [ "$x" = a ]; then PORT=3221; BP=13221; AP=3231; DB=5520; ORIG="https://shell.localhost:3223,https://other.localhost:3223,https://c.localhost:3221,https://d.localhost:3221,https://e.localhost:3221,https://f.localhost:3221"; else PORT=3222; BP=13222; AP=3232; DB=5521; ORIG="https://shell.localhost:3223"; fi
cd /home/ubuntu/projects/open-factory/.worktrees/workspaces-check/apps/server || exit 1
chips=""; [ "$2" = chips ] && chips="SPIKE_CHIPS=1"
echo $$ > $T/pids/server-$x.pid
exec env -i PATH="$PATH" HOME=/tmp/dev-ws-check/home-$x NODE_EXTRA_CA_CERTS=$T/certs/c.pem $chips \
  DATABASE_URL="postgres://postgres:spike@127.0.0.1:$DB/brownie" BROWNIE_SECRET_KEY="$(cat $T/secret-$x)" \
  BROWNIE_HOME=$T/home-$x PORT=$BP BROWNIE_AGENT_PORT=$AP PUBLIC_URL=https://$x.localhost:$PORT \
  BROWNIE_CLIENT_ORIGINS="$ORIG" LOG_LEVEL=warn SPIKE_TRACE=1 SPIKE_OIDC=https://oidc.localhost:3224 SPIKE_OIDC_INTERNAL=http://127.0.0.1:13224 SPIKE_WEB_ROOT=$T/web-dist \
  node --import tsx src/index.ts
