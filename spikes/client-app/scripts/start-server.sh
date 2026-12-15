#!/bin/bash
# usage: start-server.sh a|b   (spike scratch script)
x=$1; if [ "$x" = a ]; then PORT=3218; AP=3228; DB=5518; else PORT=3219; AP=3229; DB=5519; fi
cd /home/ubuntu/projects/open-factory/.worktrees/client-spike/apps/server
export DATABASE_URL="postgres://postgres:spike@127.0.0.1:$DB/brownie"
export BROWNIE_SECRET_KEY="$(cat /tmp/dev-spike-client/secret-$x)"
export BROWNIE_HOME=/tmp/dev-spike-client/home-$x PORT=$PORT BROWNIE_AGENT_PORT=$AP
export PUBLIC_URL=http://localhost:$PORT BROWNIE_CLIENT_ORIGINS=http://localhost:3220 LOG_LEVEL=warn
echo $$ > /tmp/dev-spike-client/server-$x.pid
export SPIKE_VERSION=${SPIKE_VERSION:-0.0.1}
exec node --import tsx src/index.ts
