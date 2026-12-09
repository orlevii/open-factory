#!/bin/bash
# open-factory base image entrypoint (spec §5.2):
# remap `agent` to HOST_UID/HOST_GID, hand an unmounted tools folder to the agent, start dockerd when DOCKER_INSIDE=1, write the ready marker,
# then run the command as agent.
set -euo pipefail

# Root looks commands up in system folders only. The image's PATH starts with tool folders the agent can write;
# the agent's command gets that PATH back at the drop.
readonly AGENT_PATH="${PATH:-/usr/local/bin:/usr/bin:/bin}"
export PATH=/usr/sbin:/usr/bin:/sbin:/bin

readonly AGENT=agent
readonly AGENT_HOME=/home/agent
readonly TOOLS_DIR=/opt/factory/tools
readonly READY_DIR=/run/open-factory
readonly READY="$READY_DIR/ready"
readonly MAX_ID=2147483647

log() { echo "open-factory-entrypoint: $*" >&2; }
die() {
  log "$*"
  exit 64
}

# 1. Not root: we cannot remap.
if [ "$(id -u)" -ne 0 ]; then
  if [ -n "${HOST_UID:-}" ] || [ -n "${HOST_GID:-}" ]; then
    die 'must start as root to remap agent to HOST_UID/HOST_GID; do not end your user image with "USER agent"'
  fi
  log "not running as root; skipping the UID/GID remap"
  export PATH="$AGENT_PATH"
  exec "$@"
fi

# 2. A partial run must never look complete.
mkdir -p "$READY_DIR"
rm -f "$READY"

valid_id() {
  [[ "$1" =~ ^[1-9][0-9]*$ ]] && [ "${#1}" -le 10 ] && ((10#$1 <= MAX_ID))
}

# 3–6. Validate and remap.
if [ -z "${HOST_UID:-}" ] && [ -z "${HOST_GID:-}" ]; then
  log "HOST_UID/HOST_GID not set; running as agent with the built-in 1000:1000"
  uid="$(id -u "$AGENT")"
  gid="$(id -g "$AGENT")"
else
  if [ -z "${HOST_UID:-}" ] || [ -z "${HOST_GID:-}" ]; then
    die "set both HOST_UID and HOST_GID, or neither"
  fi
  valid_id "$HOST_UID" || die "HOST_UID must be an integer in 1..$MAX_ID (got '$HOST_UID'); 0 (root) is refused"
  valid_id "$HOST_GID" || die "HOST_GID must be an integer in 1..$MAX_ID (got '$HOST_GID'); 0 (root) is refused"
  uid="$HOST_UID"
  gid="$HOST_GID"
  changed=0

  if [ "$gid" -ne "$(id -g "$AGENT")" ]; then
    if getent group "$gid" >/dev/null; then
      usermod -g "$gid" "$AGENT" # adopt the existing group (e.g. 20/dialout for macOS hosts)
    else
      groupmod -g "$gid" "$AGENT" # also updates agent's primary GID; does not chown
    fi
    changed=1
  fi

  if [ "$uid" -ne "$(id -u "$AGENT")" ]; then
    if getent passwd "$uid" >/dev/null; then
      usermod -o -u "$uid" "$AGENT" # duplicate UID; agent's passwd line is first, so names resolve to agent
    else
      usermod -u "$uid" "$AGENT"
    fi
    changed=1
  fi

  if [ "$changed" -eq 1 ]; then
    chown -R "$uid:$gid" "$AGENT_HOME"
  fi
fi

# 7. Remap done.

# 7a. The tools folder (mise installs, package caches). The factory mounts the agent's own folder here; without a
# mount, the image's empty mount point becomes the agent's. Only the folder itself is chowned, never its contents, and
# its parent /opt/factory is root-owned, so the agent can't have put a link in its place.
if ! /usr/bin/mountpoint -q "$TOOLS_DIR"; then
  chown "$uid:$gid" "$TOOLS_DIR"
fi

# 7b. dockerd, only when DOCKER_INSIDE=1 (the factory sets it on a Sysbox host). Never fatal: on
# failure, leave a marker for the docker stand-in and continue, so the agent still starts.
# A socket or pid file left by an earlier start (the container filesystem survives a stop) must never pass for a live daemon.
rm -f "$READY_DIR/docker-failed" /var/run/docker.sock /var/run/docker.pid
rm -rf /var/run/docker /run/containerd # stale containerd pid and state from an unclean stop
if [ "${DOCKER_INSIDE:-}" = 1 ]; then
  /usr/bin/dockerd --group docker >/var/log/dockerd.log 2>&1 &
  dockerd_pid=$!
  dockerd_up=0
  for _ in $(seq 1 90); do
    if env -u DOCKER_HOST -u DOCKER_CONTEXT /usr/bin/docker -H unix:///var/run/docker.sock info >/dev/null 2>&1; then
      dockerd_up=1
      break
    fi
    if ! kill -0 "$dockerd_pid" 2>/dev/null; then
      break
    fi
    sleep 0.5
  done
  if [ "$dockerd_up" -eq 1 ]; then
    log "dockerd is up"
    # The harness execs by numeric HOST_UID:HOST_GID, which carries no supplementary groups (under Sysbox the name
    # `agent` resolves to the build-time uid), so the socket belongs to the agent's primary group.
    chgrp "$gid" /var/run/docker.sock && chmod 0660 /var/run/docker.sock
  else
    touch "$READY_DIR/docker-failed" || true
    kill -9 "$dockerd_pid" 2>/dev/null || true # a hung dockerd must not come up after we said it failed
    wait "$dockerd_pid" 2>/dev/null || true
    rm -f /var/run/docker.sock # dockerd may have bound it before it died; the stand-in trusts the socket
    log "dockerd did not start; last lines of /var/log/dockerd.log:"
    tail -n 20 /var/log/dockerd.log >&2 || true
  fi
fi

touch "$READY"

# 8. Drop privileges. Explicit IDs and group list: --init-groups would look the name up by UID.
# DOCKER_INSIDE is not cleared here: env below inherits it, and the docker stand-in reads it.
groups="$(id -G "$AGENT" | tr ' ' ',')"
exec /usr/bin/setpriv --reuid="$uid" --regid="$gid" --groups="$groups" \
  /usr/bin/env PATH="$AGENT_PATH" HOME="$AGENT_HOME" USER="$AGENT" LOGNAME="$AGENT" SHELL=/bin/bash "$@"
