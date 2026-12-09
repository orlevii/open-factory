import type { SysboxSupport } from "@open-factory/shared";
import { withTimeout } from "../../with-timeout.ts";
import type { DockerClient } from "./client.ts";

/** The OCI runtime Docker inside runs an agent under (Sysbox's own runtime name). */
export const DOCKER_INSIDE_RUNTIME = "sysbox-runc";

/** How long the daemon has to answer `info()`: a reading is on hot paths (Config GETs, a start under the agent lock). */
const INFO_TIMEOUT_MS = 3000;

/** How long a present or absent reading holds before the daemon is asked again. */
export const TTL_MS = 60_000;

/** The answer `sysboxSupport` holds for TTL_MS per daemon client, so each app (and each test's fake) keeps its own. */
const cache = new WeakMap<object, { at: number; value: SysboxSupport }>();
/**
 * What `peekSysbox` shows per daemon client: the last reading of either path, `unknown` included. It is a separate store
 * so a background refresh (the boot warm-up) never feeds the answer a start or an Approve reads.
 */
const readings = new WeakMap<object, { at: number; value: SysboxSupport }>();
/** The ask under way per daemon client: a refresh while one runs shares its answer. */
const inflight = new WeakMap<object, Promise<SysboxSupport>>();

/** Asks the daemon once; `unknown` when it can't answer. */
async function ask(d: { docker: Pick<DockerClient, "info"> }): Promise<SysboxSupport> {
  return withTimeout(
    Promise.resolve().then(() => d.docker.info()),
    INFO_TIMEOUT_MS,
    `Docker didn't answer info() within ${INFO_TIMEOUT_MS / 1000} s.`,
  ).then(
    (info) => (info.runtimes.includes(DOCKER_INSIDE_RUNTIME) ? "present" : "absent"),
    () => "unknown",
  );
}

/** A transient `unknown` must not wipe out what the daemon last said: the peek keeps a present or absent reading. */
function record(docker: object, value: SysboxSupport, at: number): void {
  const last = readings.get(docker);
  if (value !== "unknown" || last === undefined || last.value === "unknown")
    readings.set(docker, { at, value });
}

/**
 * Whether this host's Docker daemon lists the Sysbox runtime (spec §4, §6). `unknown` when the daemon can't be asked.
 * Only a daemon's answer is held for TTL_MS: an `unknown` is asked again on the next read.
 */
export async function sysboxSupport(
  d: { docker: Pick<DockerClient, "info"> },
  o: { fresh?: boolean; now?: () => number } = {},
): Promise<SysboxSupport> {
  const now = o.now ?? Date.now;
  const hit = cache.get(d.docker);
  if (!o.fresh && hit && now() - hit.at < TTL_MS) return hit.value;
  const value = await ask(d);
  if (value !== "unknown") cache.set(d.docker, { at: now(), value });
  record(d.docker, value, now());
  return value;
}

/**
 * The last reading of this daemon, however old, `unknown` included; undefined before any. It never asks the daemon, so
 * a summary can read it synchronously (T-11 ruling §3).
 */
export function peekSysbox(docker: object): SysboxSupport | undefined {
  return readings.get(docker)?.value;
}

/** When the peeked reading was taken (the `now` clock's ms), undefined before any. */
export function peekedAt(docker: object): number | undefined {
  return readings.get(docker)?.at;
}

/**
 * A fresh reading, one ask of the daemon at a time: a refresh made while one is under way gets that ask's answer. The
 * reading is kept for `peekSysbox` (`unknown` too).
 */
export function refreshSysbox(d: { docker: Pick<DockerClient, "info"> }): Promise<SysboxSupport> {
  const running = inflight.get(d.docker);
  if (running) return running;
  const asked = ask(d)
    .then((value) => {
      record(d.docker, value, Date.now());
      return value;
    })
    .finally(() => inflight.delete(d.docker));
  inflight.set(d.docker, asked);
  return asked;
}

/** What an agent runtime reads of the host's Sysbox: the last reading, and a refresh of it (ruling §3). */
export interface SysboxPort {
  peek(): SysboxSupport | undefined;
  /** When `peek`'s reading was taken (epoch ms); an `unknown` one older than a minute is worth asking again. */
  peekedAt(): number | undefined;
  refresh(): Promise<SysboxSupport>;
}

export function sysboxPort(d: { docker: Pick<DockerClient, "info"> }): SysboxPort {
  return {
    peek: () => peekSysbox(d.docker),
    peekedAt: () => peekedAt(d.docker),
    refresh: () => refreshSysbox(d),
  };
}
