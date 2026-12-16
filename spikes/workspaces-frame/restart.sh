#!/bin/bash
# usage: restart.sh [chips]  — restarts both servers (own pid files only)
T=/tmp/dev-ws-check; D=$(dirname "$(readlink -f "$0")")
for x in a b; do [ -f $T/pids/server-$x.pid ] && kill $(cat $T/pids/server-$x.pid) 2>/dev/null; done
sleep 3
for x in a b; do ($D/start-server.sh $x $1 >$T/logs/server-$x.log 2>&1 &); done
for p in 3221 3222; do for i in $(seq 40); do curl -sk -m 2 https://localhost:$p/api/status >/dev/null 2>&1 && break; sleep 1; done; done
