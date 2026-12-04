# Browser image

The factory's built-in browser: one container per agent running Debian's Chromium under Xvfb, with a token-checking CDP forwarder in front. Spec: `docs/superpowers/specs/2026-12-04-builtin-browser.md` (§3, §6.3). It is not built from `images/base`.

## Contents

- `chromium` (Debian bookworm build), `xvfb`, `xauth`
- fonts: liberation, noto core, noto CJK, noto color emoji, dejavu, freefont
- `nginx-light`: the forwarder on `0.0.0.0:9410`, proxying to Chromium's CDP on `127.0.0.1:9222`
- `tinyproxy`: the optional proxy helper on `127.0.0.1:8118`
- `tini`, `ca-certificates`

No node, agent-browser or Playwright. About 1.4 GB uncompressed (Chromium adds about 500 MB).

## Licences

Debian's `chromium` is BSD-3-Clause and others (its source comes from Debian: `apt-get source chromium`). tinyproxy is GPL-2.0-or-later. nginx is BSD-2-Clause. The fonts are OFL or Apache-2.0 or similar free licences (see each package's `/usr/share/doc/<pkg>/copyright`).

## Contract

- Entrypoint: `tini -- /usr/local/bin/launch.sh`. It runs as any uid (the factory passes the host uid:gid; no user exists in the image) with `HOME=/tmp/home`.
- Mounts: `/profile` (rw), `/run/browser/token` (ro, required: the forwarder token), `/run/browser/proxy.conf` (ro, optional tinyproxy config).
- Env: `TZ`, `LANG`, and `BROWSER_PROXY=1` when `proxy.conf` is mounted.
- Port: 9410. Requests need `Authorization: Bearer <token>`; without it they get 401.
- Exit: 0 when Chromium exits (for example after `Browser.close`).

## Run it by hand

```sh
mkdir -p /tmp/bp && chmod 777 /tmp/bp
printf '%s' secret > /tmp/token
docker run --rm --user 4242:4242 \
  --security-opt seccomp=images/browser/seccomp/chromium.json \
  --cap-drop ALL --security-opt no-new-privileges --init --shm-size 1g \
  -p 127.0.0.1:9410:9410 \
  -v /tmp/bp:/profile -v /tmp/token:/run/browser/token:ro \
  open-factory-browser:test
curl -H 'Authorization: Bearer secret' http://127.0.0.1:9410/json/version
```

Smoke test: `docker build -t open-factory-browser:test images/browser && images/browser/test/smoke.sh open-factory-browser:test` (needs docker, curl, jq and node 24).

## Seccomp

Chromium's sandbox needs user namespaces, so the container runs with `seccomp/chromium.json`, which is Docker's default profile plus a recorded diff: `clone`, `clone3`, `unshare`, `setns` and `chroot` allowed without the capability or argument filters (`seccomp/diff.json`, each rule with its reason). `seccomp/generate.sh` rebuilds it from the pinned `seccomp/upstream-default.json` (commit noted in the script). `--no-sandbox` is never used.
