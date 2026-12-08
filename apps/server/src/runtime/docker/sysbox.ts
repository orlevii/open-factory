import type { SysboxSupport } from "@open-factory/shared";
import { withTimeout } from "../../with-timeout.ts";
import type { DockerClient } from "./client.ts";

/** The OCI runtime Docker inside runs an agent under (Sysbox's own runtime name). */
export const DOCKER_INSIDE_RUNTIME = "sysbox-runc";

/** How long the daemon has to answer `info()`: a reading is on hot paths (Config GETs, a start under the agent lock). */
const INFO_TIMEOUT_MS = 3000;

/** How long a present or absent reading holds before the daemon is asked again. */
export const TTL_MS = 60_000;

/**
 * The last reading per daemon client, so each app (and each test's fake) keeps its own. `unknown` is kept too, for
 * `peekSysbox`; `sysboxSupport` never answers from an `unknown` reading.
 */
const readings = new WeakMap<object, { at: number; value: SysboxSupport }>();
/** The ask under way per daemon client: a refresh while one runs shares its answer. */
const inflight = new WeakMap<object, Promise<SysboxSupport>>();

/**
 * Whether this host's Docker daemon lists the Sysbox runtime (spec §4, §6). `unknown` when the daemon can't be asked.
 * A present or absent reading is cached for 60 s (`unknown` never is); `fresh` skips the cache (a start decides on a fresh reading). `now` is the clock.
 */
export async function sysboxSupport(
  d: { docker: Pick<DockerClient, "info"> },
  o: { fresh?: boolean; now?: () => number } = {},
): Promise<SysboxSupport> {
  const now = o.now ?? Date.now;
  const hit = readings.get(d.docker);
  if (!o.fresh && hit && hit.value !== "unknown" && now() - hit.at < TTL_MS) return hit.value;
  const value: SysboxSupport = await withTimeout(
    Promise.resolve().then(() => d.docker.info()),
    INFO_TIMEOUT_MS,
    `Docker didn't answer info() within ${INFO_TIMEOUT_MS / 1000} s.`,
  ).then(
    (info) => (info.runtimes.includes(DOCKER_INSIDE_RUNTIME) ? "present" : "absent"),
    () => "unknown",
  );
  // A transient `unknown` must not wipe out what the daemon last said: the peek keeps a present or absent reading.
  const last = readings.get(d.docker);
  if (value !== "unknown" || last === undefined || last.value === "unknown")
    readings.set(d.docker, { at: now(), value });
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
  const ask = sysboxSupport(d, { fresh: true }).finally(() => inflight.delete(d.docker));
  inflight.set(d.docker, ask);
  return ask;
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
