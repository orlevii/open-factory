#!/usr/bin/env bash
# Runners spike (check 7): the drive, the sidecar mount, an agent container on volumes, the TCP
# relay and one agent turn, on a Docker host that runs in a VM (macOS with Colima).
# Never merged. It uses no real credentials: the model API is a stub on the host.
#
# Env: P (name prefix), SHARE_ROOT (a path the daemon resolves), STUB_BIND, STUB_PORT,
# DRIVE_PORT, HOST_GW ("auto" or an --add-host value for host.docker.internal).
set -uo pipefail

P=${P:-spike}
SHARE_ROOT=${SHARE_ROOT:-/var/lib/brownie-share/spike}
STUB_BIND=${STUB_BIND:-127.0.0.1}
STUB_PORT=${STUB_PORT:-18080}
DRIVE_PORT=${DRIVE_PORT:-17070}
DRIVE_BIND=${DRIVE_BIND:-127.0.0.1}
HOST_GW=${HOST_GW:-auto}
HERE=$(cd "$(dirname "$0")" && pwd)

SRV=ghcr.io/mindmount-ai/mindmount-server:0.0.1-rc.1
MNT=ghcr.io/mindmount-ai/mindmount:0.0.1-rc.1
BASE=ghcr.io/usebrownie/brownie/base:main
PG=public.ecr.aws/docker/library/postgres:17
S3=rustfs/rustfs:1.0.4@sha256:ed9210d6411d77ffceb70d94b964a3cb7d225983368bc25bebe01e995293dcc2
ALPINE=public.ecr.aws/docker/library/alpine:3.20
DEBIAN=public.ecr.aws/docker/library/debian:bookworm-slim

RESULTS=()
step() { echo; echo "=== $*"; }
pass() { echo "PASS: $*"; RESULTS+=("PASS: $*"); }
fail() { echo "FAIL: $*"; RESULTS+=("FAIL: $*"); }
note() { echo "NOTE: $*"; RESULTS+=("NOTE: $*"); }
summary() {
  echo; echo "=== Summary"
  printf '%s\n' "${RESULTS[@]}"
  printf '%s\n' "${RESULTS[@]}" | grep -q '^FAIL' && return 1 || return 0
}
die() { fail "$*"; summary; exit 1; }
x() { docker exec "$@" 2>&1 | tr -d '\000'; }
now() { python3 -c 'import time; print(time.time())'; }

cleanup() {
  echo; echo "=== Cleanup"
  docker stop -t 30 $P-mount-a1 >/dev/null 2>&1
  docker rm -f $P-agent-a1 $P-mount-a1 $P-relay $P-mm $P-s3 $P-pg >/dev/null 2>&1
  docker run --rm --user 0 --cap-drop ALL --cap-add SYS_ADMIN --cap-add DAC_OVERRIDE \
    --security-opt apparmor:unconfined --network none -v "$SHARE_ROOT:/share:rshared" $DEBIAN \
    /bin/sh -c 'for m in $(/usr/bin/awk "\$2 ~ /^\\/share\\// {print \$2}" /proc/mounts | /usr/bin/sort -r); do /bin/umount -l -c "$m"; done; /bin/rm -rf --one-file-system /share/a1' \
    && echo "share folder cleaned" || echo "share cleanup failed"
  docker volume rm $P-home-a1 $P-keys >/dev/null 2>&1
  docker network rm $P-infra $P-relay-out $P-drive $P-net-a1 >/dev/null 2>&1
  [ -n "${STUB_PID:-}" ] && kill "$STUB_PID" 2>/dev/null
  [ -n "${TMP:-}" ] && rm -rf "$TMP"
}
trap cleanup EXIT

step "Docker"
docker version --format 'server {{.Server.Version}} {{.Server.Os}}/{{.Server.Arch}}' || die "Docker didn't start"
docker info --format 'os={{.OperatingSystem}} kernel={{.KernelVersion}} root={{.DockerRootDir}}'
pass "Docker is up"

step "Pull images"
for i in $SRV $MNT $BASE $PG $S3 $ALPINE $DEBIAN; do docker pull -q "$i" >/dev/null || die "pull $i"; done
pass "images pulled"

step "Networks"
docker network create $P-infra >/dev/null
docker network create $P-relay-out >/dev/null
docker network create --internal $P-drive >/dev/null
docker network create --internal $P-net-a1 >/dev/null
pass "networks: infra, relay-out, drive (internal), net-a1 (internal)"

step "The drive: postgres, rustfs, migrate, mindmount-server"
TMP=$(mktemp -d)
cat > "$TMP/01.sql" <<'SQL'
CREATE ROLE mindmount_owner LOGIN PASSWORD 'owner';
CREATE ROLE mindmount_app NOLOGIN;
CREATE ROLE mindmount_server LOGIN PASSWORD 'server' IN ROLE mindmount_app;
CREATE DATABASE mindmount OWNER mindmount_owner;
SQL
cat > "$TMP/mm.toml" <<'TOML'
[auth]
mode = "jwt"
[[auth.issuers]]
issuer = "mindmount-dev"
audience = "mindmount"
public_key_file = "/keys/dev-keys/issuer.pub"
TOML
docker create --name $P-pg --network $P-infra --network-alias postgres -e POSTGRES_PASSWORD=postgres $PG >/dev/null
docker cp "$TMP/01.sql" $P-pg:/docker-entrypoint-initdb.d/01.sql
docker start $P-pg >/dev/null
docker run -d --name $P-s3 --network $P-infra --network-alias s3 \
  -e RUSTFS_ACCESS_KEY=spikekey -e RUSTFS_SECRET_KEY=spikesecret \
  --entrypoint sh $S3 -c 'mkdir -p /data/mindmount && exec /entrypoint.sh rustfs' >/dev/null
docker volume create $P-keys >/dev/null
docker run --rm --user 0 -v $P-keys:/k $SRV keys generate --out /k/dev-keys >/dev/null || die "keys generate"
for i in $(seq 1 60); do docker exec $P-pg pg_isready -U postgres -d mindmount >/dev/null 2>&1 && break; sleep 1; done
docker run --rm --network $P-infra \
  -e MINDMOUNT_MIGRATE_DATABASE_URL=postgres://mindmount_owner:owner@postgres:5432/mindmount $SRV migrate || die "migrate"
docker create --name $P-mm --network $P-infra -p $DRIVE_BIND:$DRIVE_PORT:7070 \
  -e MINDMOUNT_CONFIG=/etc/mm.toml \
  -e MINDMOUNT_DATABASE_URL=postgres://mindmount_server:server@postgres:5432/mindmount \
  -e MINDMOUNT_BLOBS__BACKEND=s3 -e MINDMOUNT_BLOBS__BUCKET=mindmount \
  -e MINDMOUNT_BLOBS__ENDPOINT=http://s3:9000 -e MINDMOUNT_BLOBS__FORCE_PATH_STYLE=true \
  -e AWS_ACCESS_KEY_ID=spikekey -e AWS_SECRET_ACCESS_KEY=spikesecret -e AWS_REGION=us-east-1 \
  -v $P-keys:/keys:ro $SRV serve >/dev/null
docker cp "$TMP/mm.toml" $P-mm:/etc/mm.toml
docker start $P-mm >/dev/null
mint() { docker run --rm --user 0 -v $P-keys:/k:ro $SRV token mint --key /k/dev-keys/issuer.key \
  --tenant brownie --sub "$1" --scope "$2" --ttl 7200 2>/dev/null | tr -d '\000\r\n'; }
ADMIN=$(mint brownie fs:admin)
A1=$(mint a1 "fs:read fs:write")
[ -n "$ADMIN" ] && [ -n "$A1" ] || die "token mint"
api() { curl -sS -H "Authorization: Bearer $ADMIN" "$@"; }
up=0
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $ADMIN" "http://$DRIVE_BIND:$DRIVE_PORT/v1/stat?path=/")
  [ "$code" = 200 ] && up=1 && break; sleep 1
done
[ $up = 1 ] || { docker logs $P-mm 2>&1 | tail -20; die "the drive didn't answer on $DRIVE_BIND:$DRIVE_PORT"; }
pass "the drive answers on the host's $DRIVE_BIND:$DRIVE_PORT"
api -X PUT -H 'Content-Type: application/json' "http://$DRIVE_BIND:$DRIVE_PORT/v1/acl" \
  -d '{"path":"/agents/a1","entries":[{"principal_type":"user","principal_id":"a1","can_read":true,"can_write":true}]}' >/dev/null
api -X PUT -H 'Content-Type: application/json' "http://$DRIVE_BIND:$DRIVE_PORT/v1/anchors" -d '{"path":"/agents/a1","history":"off"}' >/dev/null
api -X PUT -H 'Content-Type: application/octet-stream' --data-binary 'hello from the API' \
  "http://$DRIVE_BIND:$DRIVE_PORT/v1/files/agents/a1/hello.txt" >/dev/null

step "The stub listener and model API on the host ($STUB_BIND:$STUB_PORT)"
python3 -u "$HERE/stub.py" "$STUB_BIND" "$STUB_PORT" > "$TMP/stub.log" 2>&1 &
STUB_PID=$!
echo $STUB_PID > "$TMP/stub.pid"
ok=0
for i in $(seq 1 40); do curl -sS -m 2 "http://$STUB_BIND:$STUB_PORT/api/status" 2>/dev/null && ok=1 && break; sleep 0.5; done
[ $ok = 1 ] || { cat "$TMP/stub.log"; ps -p $STUB_PID || true; die "stub didn't start"; }
echo

step "host.docker.internal from a container"
if [ "$HOST_GW" = auto ]; then
  if docker run --rm --network $P-relay-out $ALPINE getent hosts host.docker.internal; then
    ADDHOST=()
    note "host.docker.internal resolves natively"
  else
    LIMA=$(docker run --rm --network $P-relay-out $ALPINE getent hosts host.lima.internal | awk '{print $1}')
    if [ -n "$LIMA" ]; then
      ADDHOST=(--add-host "host.docker.internal:$LIMA")
      note "host.docker.internal doesn't resolve on Colima; mapped to host.lima.internal ($LIMA)"
    else
      ADDHOST=(--add-host "host.docker.internal:host-gateway")
      note "host.docker.internal mapped to host-gateway"
    fi
  fi
else
  ADDHOST=(--add-host "host.docker.internal:$HOST_GW")
fi

step "The relay (TCP to host.docker.internal)"
printf 'FROM %s\nRUN apk add --no-cache socat && adduser -D -u 10001 relay\nUSER 10001\n' "$ALPINE" | docker build -q -t $P-relay - >/dev/null || die "relay image"
docker create --name $P-relay --network $P-relay-out ${ADDHOST[@]+"${ADDHOST[@]}"} \
  --cap-drop ALL --security-opt no-new-privileges:true --read-only $P-relay \
  sh -c "socat TCP-LISTEN:7000,fork,reuseaddr TCP:host.docker.internal:$STUB_PORT & exec socat TCP-LISTEN:7070,fork,reuseaddr TCP:host.docker.internal:$DRIVE_PORT" >/dev/null
docker network connect --alias brownie $P-net-a1 $P-relay
docker network connect --alias drive $P-drive $P-relay
docker start $P-relay >/dev/null
sleep 1
out=$(docker run --rm --network $P-drive $ALPINE wget -q -O- --header "Authorization: Bearer $ADMIN" "http://drive:7070/v1/stat?path=/" 2>&1)
echo "$out" | head -c 300; echo
echo "$out" | grep -q '"path"' && pass "the drive through the relay (drive:7070 -> host.docker.internal:$DRIVE_PORT)" || fail "the drive through the relay"

step "The agent container on volumes (spec 8.2), then the sidecar"
SHARE=$SHARE_ROOT/a1
docker volume create $P-home-a1 >/dev/null
ENVS=(-e HOME=/home/agent -e BROWNIE_URL=http://brownie:7000 -e BROWNIE_DRIVE=/home/agent/.drive/fs)
agent_up() {
  docker run -d --name $P-agent-a1 --network $P-net-a1 --user 1000:1000 --cap-drop ALL \
    --security-opt no-new-privileges:true --read-only --tmpfs /tmp:rw,nosuid,nodev,exec,mode=1777 \
    -v $P-home-a1:/home/agent -v "$SHARE:/home/agent/.drive:rslave" "${ENVS[@]}" -w /home/agent \
    --entrypoint /usr/bin/tini $BASE -- /usr/bin/sleep infinity >/dev/null
}
agent_up || die "agent container"
UIDMAP=$(x $P-agent-a1 cat /proc/self/uid_map | awk '{print $1, $2, $3}')
note "agent uid_map: $UIDMAP"
sidecar_up() {
  docker run -d --name $P-mount-a1 --network $P-drive --device /dev/fuse --cap-add SYS_ADMIN \
    --security-opt apparmor:unconfined --tmpfs /run/mm:mode=0700 \
    -v "$SHARE:/shared:rshared" --entrypoint /bin/sh $MNT \
    -c 'mkdir -p /shared/fs; while [ ! -s /run/mm/token ]; do sleep 0.05; done; exec mindmount mount /shared/fs --uid 1000 --gid 1000 --server http://drive:7070 --tenant brownie --token-file /run/mm/token --cache-dir /run/mm/cache' >/dev/null || return 1
  printf '%s' "$A1" | docker exec -i $P-mount-a1 /bin/sh -c 'cat > /run/mm/token'
  for i in $(seq 1 300); do docker exec $P-mount-a1 test -f /shared/fs/.mindmount/status 2>/dev/null && return 0; sleep 0.05; done
  return 1
}
t0=$(now)
if sidecar_up; then
  t1=$(now); pass "sidecar mount ready in $(python3 -c "print(round($t1-$t0,2))") s"
else
  docker logs $P-mount-a1 2>&1 | tail -20; die "the sidecar mount didn't come up"
fi
x $P-mount-a1 sh -c 'grep " /shared/fs " /proc/mounts'

step "Propagation into the running agent"
got=$(x $P-agent-a1 cat /home/agent/.drive/fs/agents/a1/hello.txt)
echo "agent reads: $got"
[ "$got" = "hello from the API" ] && pass "the mount propagated into the running agent (read)" || fail "propagation (read): $got"
x $P-agent-a1 sh -c 'echo from-agent > /home/agent/.drive/fs/agents/a1/agent.txt && echo more >> /home/agent/.drive/fs/agents/a1/agent.txt && ls -ln /home/agent/.drive/fs/agents/a1'
sleep 2
back=$(api "http://$DRIVE_BIND:$DRIVE_PORT/v1/files/agents/a1/agent.txt")
echo "API reads: $back"
[ "$back" = "$(printf 'from-agent\nmore')" ] && pass "an agent write and append reached the drive" || fail "agent write: $back"

step "Sidecar restart: graceful stop, new mount, agent not restarted"
docker stop -t 30 $P-mount-a1 >/dev/null; docker rm $P-mount-a1 >/dev/null
sidecar_up || die "sidecar restart"
got=$(x $P-agent-a1 cat /home/agent/.drive/fs/agents/a1/hello.txt)
[ "$got" = "hello from the API" ] && pass "after a sidecar restart the running agent sees the new mount" || fail "after sidecar restart: $got"

step "The home volume survives the container"
x $P-agent-a1 sh -c 'echo kept > /home/agent/kept.txt'
docker rm -f $P-agent-a1 >/dev/null
agent_up || die "agent re-create"
got=$(x $P-agent-a1 cat /home/agent/kept.txt)
[ "$got" = kept ] && pass "the home volume kept its file across containers" || fail "home volume: $got"
got=$(x $P-agent-a1 cat /home/agent/.drive/fs/agents/a1/hello.txt)
[ "$got" = "hello from the API" ] && pass "a re-created agent sees the live mount" || fail "re-created agent drive: $got"

step "The agent reaches Brownie through the relay, and nothing else"
st=$(x $P-agent-a1 curl -sS -m 10 http://brownie:7000/api/status)
echo "status: $st"
echo "$st" | grep -q '"serverId": "spike"' && pass "the agent reached the host's listener over TCP (brownie:7000 -> host.docker.internal:$STUB_PORT)" || fail "relay to listener: $st"
if x $P-agent-a1 curl -sS -m 5 -o /dev/null https://example.com >/dev/null 2>&1; then note "the agent's network reaches the internet directly"; else note "the agent's internal network has no direct egress"; fi
if x $P-agent-a1 curl -sS -m 5 -o /dev/null http://drive:7070/ >/dev/null 2>&1; then fail "the agent reached drive:7070"; else pass "the agent can't reach drive:7070"; fi

step "One agent turn (Claude Code against the stub model API, through the relay)"
x $P-agent-a1 sh -c 'claude --version'
turn() {
  docker exec -e ANTHROPIC_BASE_URL=http://brownie:7000 -e ANTHROPIC_API_KEY=sk-ant-spike-stub-not-a-key \
    -e CLAUDE_CONFIG_DIR="$1" -e DISABLE_AUTOUPDATER=1 -e CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    -e DISABLE_TELEMETRY=1 $P-agent-a1 timeout 180 claude -p "Reply with the word ok." --output-format json 2>&1 | tr -d '\000'
}
out=$(turn /home/agent/.drive/fs/agents/a1/.claude)
echo "$out" | tail -c 1500; echo
if echo "$out" | grep -q 'spike-turn-ok'; then
  pass "one Claude Code turn completed with its config dir on the drive"
  tree=$(api "http://$DRIVE_BIND:$DRIVE_PORT/v1/tree?path=/agents/a1/.claude&depth=6")
  echo "$tree" | grep -o '"[^"]*\.jsonl"' | head -5
  echo "$tree" | grep -q '\.jsonl' && pass "the turn's transcript is on the drive (seen through the API)" || fail "no transcript on the drive"
else
  fail "the turn with config on the drive"
  out=$(turn /home/agent/.claude)
  echo "$out" | tail -c 1500; echo
  echo "$out" | grep -q 'spike-turn-ok' && pass "one Claude Code turn completed with its config dir in the home" || fail "the turn with config in the home"
fi
echo "--- stub log"; tail -20 "$TMP/stub.log"

summary
