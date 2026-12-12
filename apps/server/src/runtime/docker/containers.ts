import { chmod, mkdir } from "node:fs/promises";
import type { Mount } from "@open-factory/harness";
import type { HarnessId } from "@open-factory/shared";
import type { RuntimeLog } from "../../agents/agent-runtime.ts";
import { AgentStartError } from "../../agents/errors.ts";
import { withTimeout } from "../../with-timeout.ts";
import { checkMounts, type MountCheckContext } from "../../workspace/mounts.ts";
import type { ContainerCreateOptions, ContainerInfo, DockerClient } from "./client.ts";
import { containerSpec, type DockerInsideMode, specHash } from "./spec-hash.ts";

export { specHash };

export const LABEL_AGENT_ID = "io.open-factory.agent-id";
export const LABEL_SPEC_HASH = "io.open-factory.spec-hash";
export const LABEL_IMAGE_ID = "io.open-factory.image-id";
/** The image reference the agent asked for; the container runs the image by id. */
export const LABEL_IMAGE = "io.open-factory.image";

/** Spec §5/§11 timings. */
export const STOP_T_SECONDS = 5;
/** A container stop that hasn't answered by then is reported as failed (it never hangs a job). */
export const STOP_BOUND_MS = STOP_T_SECONDS * 1000 + 10_000;
export const READY_POLL_MS = 200;
export const READY_TIMEOUT_MS = 30_000;
/** An `on` container's ready wait (T-11 spec §6.3): dockerd's own wait is 45 s, and a failed dockerd still becomes ready. */
export const DOCKER_INSIDE_READY_TIMEOUT_MS = 60_000;
export const READY_MARKER = "/run/open-factory/ready";
/** The image label of an image that carries Docker Engine (T-11 spec §6.7; PR 2 writes it). */
export const DOCKER_ENGINE_LABEL = "io.open-factory.docker-engine";
/** Written by the entrypoint when dockerd doesn't come up; the container is ready all the same (T-11 proxy C1). */
export const DOCKER_FAILED_MARKER = "/run/open-factory/docker-failed";
/**
 * Every exec the factory runs as root names its binary by absolute path and brings its own PATH. The image's PATH
 * starts with tool folders the agent can write, so a name looked up there could be the agent's file.
 */
export const ROOT_EXEC_ENV = ["PATH=/usr/sbin:/usr/bin:/sbin:/bin"];
/** The ready check (spec §11.1), as root. */
export const READY_CHECK = {
  cmd: ["/usr/bin/test", "-f", READY_MARKER],
  user: "root",
  env: ROOT_EXEC_ENV,
};
const LOG_TAIL_LINES = 50;
const LOGS_BOUND_MS = 5_000;
const LIST_BOUND_MS = 10_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const ROOT_REFUSED = "The factory runs as root; Docker agents need a non-root host user.";

/** The image went missing after the pull check (removed meanwhile): the next wake must check and pull again. */
export class ImageMissingError extends AgentStartError {
  constructor(readonly image: string) {
    super(`The image ${image} isn't available locally.`);
    this.name = "ImageMissingError";
  }
}

export function containerName(ref: string): string {
  return `open-factory-${ref}`;
}

/**
 * Spec §11.1: the S2 contract plus hardening. `Cmd` is the image default (`sleep infinity`), `Init` is unset (the
 * image's ENTRYPOINT runs tini), the network and pid namespaces are Docker's defaults, and the only mounts are the
 * ones passed in, which `ContainerManager.ensure` takes from `checkMounts` alone. `Image` is the image id that was
 * hashed (a tag retagged meanwhile can't swap it). Everything but the name and the labels comes from
 * `containerSpec`, which is what the spec hash covers.
 */
export function createOptions(i: {
  name: string;
  image: string;
  imageId: string;
  mounts: Mount[];
  uid: number;
  gid: number;
  agentId: string;
  specHash: string;
  toolsDir: string;
  dockerInside?: DockerInsideMode;
  dockerDataDir?: string;
}): ContainerCreateOptions {
  return {
    name: i.name,
    ...containerSpec(i),
    Labels: {
      [LABEL_AGENT_ID]: i.agentId,
      [LABEL_SPEC_HASH]: i.specHash,
      [LABEL_IMAGE_ID]: i.imageId,
      [LABEL_IMAGE]: i.image,
    },
  };
}

export interface EnsureResult {
  containerId: string;
  action: "created" | "recreated" | "started";
  imageId: string;
  /** The image reference the container was created from (its `LABEL_IMAGE`); the running container's own when one is kept. */
  image?: string;
  /** A re-create only: the image reference the replaced container was created from (its `LABEL_IMAGE`), when it had one. */
  previousImage?: string;
  /** Each harness's version from its adapter's `imageLabel`; absent when the image doesn't carry the label. */
  harnessVersions: Partial<Record<HarnessId, string>>;
  /**
   * An `on` start only: whether the image carries the Docker Engine label, and whether dockerd failed to start (the
   * entrypoint's marker, read once the container is ready).
   */
  dockerInside?: { engine: boolean; failed: boolean };
}

/** One container per agent, found by name and labels (no DB column). Spec §11.1–11.3. */
export class ContainerManager {
  private readonly docker: DockerClient;
  private readonly log: RuntimeLog;
  private readonly imageLabels: () => Record<HarnessId, string>;
  private readonly uid: number | undefined;
  private readonly gid: number | undefined;

  /**
   * `uid`/`gid` override the host ids written into the container (tests run on hosts with different ids). They can't
   * bypass the root refusal: `ensure` refuses when either the server's own ids or the given ones are root.
   */
  constructor(d: {
    docker: DockerClient;
    log: RuntimeLog;
    uid?: number;
    gid?: number;
    /** Every adapter's `binary.imageLabel` by harness id, read per `ensure` (the registry is built after this). */
    imageLabels: () => Record<HarnessId, string>;
  }) {
    this.imageLabels = d.imageLabels;
    this.docker = d.docker;
    this.log = d.log;
    this.uid = d.uid ?? process.getuid?.();
    this.gid = d.gid ?? process.getgid?.();
  }

  /**
   * The numeric `uid:gid` every Docker exec runs as. Numeric on purpose: `docker exec -u agent` resolves the name to the
   * build-time uid under sysbox-runc, not the id the entrypoint remapped agent to.
   */
  execUser(): string {
    if (this.uid === undefined || this.gid === undefined)
      throw new Error("The factory's host uid and gid are unknown.");
    return `${this.uid}:${this.gid}`;
  }

  /** Pulls only when the image is missing locally, never to update a present tag (spec §11.2). */
  async ensureImage(ref: string, signal: AbortSignal): Promise<void> {
    if ((await this.docker.imageId(ref)) !== undefined) return;
    this.log.info({ image: ref }, "pulling image");
    await this.docker.pull(ref, signal);
  }

  /** Pulls `ref` whether or not it is present: how a moving tag (`:main`) is brought up to date. */
  async pullLatest(ref: string, signal: AbortSignal): Promise<void> {
    await this.docker.pull(ref, signal);
  }

  /** Stops the agent's container when it runs (bounded). True when it was running. */
  async stopIfRunning(agentId: string, ref: string): Promise<boolean> {
    const c = await this.ours(agentId, ref);
    if (!c?.running) return false;
    await this.boundedStop(c.id);
    return true;
  }

  /**
   * A factory-owned folder private to the agent's state: made 0700 when missing, and an existing one is set to 0700 too
   * (`mkdir`'s mode applies only to a folder it creates). Best effort: a failed chmod is logged and the start goes on.
   */
  private async privateDir(dir: string): Promise<void> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700).catch((err: unknown) =>
      this.log.warn({ err, dir }, "setting a folder's mode to 0700 failed"),
    );
  }

  /**
   * Makes the agent's container exist with the current spec, running and ready. `mounts` are always re-checked here
   * with `checkMounts` (the only source of the container's mounts): once to compute the spec hash and again
   * immediately before the create and before the start, including when a stopped container is reused, because bind
   * sources resolve again at every container start. The Docker inside mode (absent: `off`) and its data folder are
   * not mounts: they are factory-owned, so they never pass `checkMounts`.
   */
  async ensure(i: {
    agentId: string;
    ref: string;
    image: string;
    mounts: Mount[];
    mountCheck: MountCheckContext;
    /** The agent's factory-owned tools folder, created 0700 before a create and bound read-write. */
    toolsDir: string;
    dockerInside?: DockerInsideMode;
    dockerDataDir?: string;
    /**
     * Another process of the workspace runs in the container (B1, tech-lead ruling Q66): a spec change doesn't re-create
     * a running container under it. This start uses the container as it is; the first start with no other process
     * re-creates it.
     */
    othersLive?: boolean;
  }): Promise<EnsureResult> {
    const dockerInside = i.dockerInside ?? "off";
    const { uid, gid } = this;
    // The server's own ids too, so an injected non-root id never hides a factory running as root (spec §11.1).
    const root = [uid, gid, process.getuid?.(), process.getgid?.()].includes(0);
    if (uid === undefined || gid === undefined || root) throw new AgentStartError(ROOT_REFUSED);

    const imageId = await this.docker.imageId(i.image);
    if (imageId === undefined) throw new ImageMissingError(i.image);

    const checked = await checkMounts(i.mounts, i.mountCheck);
    const inside = { toolsDir: i.toolsDir, dockerInside, dockerDataDir: i.dockerDataDir };
    const hash = specHash({ imageId, mounts: checked, uid, gid, ...inside });
    /** Re-runs `checkMounts` right before a create or start and refuses a spec that changed meanwhile. */
    const recheck = async (): Promise<typeof checked> => {
      const again = await checkMounts(i.mounts, i.mountCheck);
      if (specHash({ imageId, mounts: again, uid, gid, ...inside }) !== hash)
        throw new AgentStartError(
          "The agent's mounts changed while its container was being prepared. Try again.",
        );
      return again;
    };

    const name = containerName(i.ref);
    let existing = await this.ours(i.agentId, i.ref);
    let action: EnsureResult["action"] = "started";
    // What the container actually runs: the new image's, unless a running container is kept across a spec change.
    let runImageId = imageId;
    let runImage = i.image;
    let previousImage: string | undefined;
    if (existing && existing.labels[LABEL_SPEC_HASH] !== hash && i.othersLive && existing.running) {
      this.log.info(
        { container: existing.id, ref: i.ref },
        "container spec changed; another process of the workspace runs, so the running container is kept",
      );
      runImageId = existing.labels[LABEL_IMAGE_ID] ?? imageId;
      runImage = existing.labels[LABEL_IMAGE] ?? i.image;
    } else if (existing && existing.labels[LABEL_SPEC_HASH] !== hash) {
      this.log.info({ container: existing.id, ref: i.ref }, "re-creating container (spec changed)");
      previousImage = existing.labels[LABEL_IMAGE];
      await this.boundedStop(existing.id);
      await this.docker.remove(existing.id);
      existing = undefined;
      action = "recreated";
    }

    // The tools folder is factory-owned: private to the agent's state, 0700. Made before every start, a reused container
    // included: a bind source that is missing would be created by Docker as root.
    await this.privateDir(i.toolsDir);

    let id: string;
    let running: boolean;
    if (existing) {
      id = existing.id;
      running = existing.running;
    } else {
      const mounts = await recheck();
      // The data folder is factory-owned and private to the agent's state: 0700, before the inner root can write to it.
      if (dockerInside === "on" && i.dockerDataDir) await this.privateDir(i.dockerDataDir);
      id = await this.docker.create(
        createOptions({
          name,
          image: i.image,
          imageId,
          mounts,
          uid,
          gid,
          agentId: i.agentId,
          specHash: hash,
          ...inside,
        }),
      );
      running = false;
      if (action !== "recreated") action = "created";
      this.log.info({ container: id, ref: i.ref, imageId }, `container ${action}`);
    }

    if (!running) {
      await recheck();
      await this.docker.start(id);
    }
    await this.waitReady(
      id,
      name,
      dockerInside === "on" ? DOCKER_INSIDE_READY_TIMEOUT_MS : READY_TIMEOUT_MS,
    );

    const harnessVersions: Partial<Record<HarnessId, string>> = {};
    for (const [harness, label] of Object.entries(this.imageLabels()) as [HarnessId, string][]) {
      const version = await this.docker.imageLabel(runImageId, label);
      if (version) harnessVersions[harness] = version;
    }
    const dockerInsideProbe =
      dockerInside === "on" ? await this.dockerInsideProbe(runImageId, id) : undefined;
    return {
      containerId: id,
      action,
      imageId: runImageId,
      image: runImage,
      ...(action === "recreated" && previousImage ? { previousImage } : {}),
      harnessVersions,
      ...(dockerInsideProbe ? { dockerInside: dockerInsideProbe } : {}),
    };
  }

  /**
   * T-11 §6.7: an `on` container's Docker state after it is ready. The engine label says the image can run dockerd; only
   * then can the entrypoint's failed marker exist (one exec as root, bounded like the ready check).
   */
  private async dockerInsideProbe(
    imageId: string,
    id: string,
  ): Promise<{ engine: boolean; failed: boolean }> {
    const engine = Boolean(await this.docker.imageLabel(imageId, DOCKER_ENGINE_LABEL));
    if (!engine) return { engine, failed: false };
    const r = await withTimeout(
      this.docker.execRun(id, {
        cmd: ["/usr/bin/test", "-f", DOCKER_FAILED_MARKER],
        user: "root",
        env: ROOT_EXEC_ENV,
      }),
      READY_TIMEOUT_MS,
      "the Docker inside check timed out",
    );
    return { engine, failed: r.code === 0 };
  }

  /** Stops (never removes: unarchive must keep working) the agent's container. A missing or stopped one is fine. */
  async stop(agentId: string, ref: string): Promise<void> {
    await this.stopIfRunning(agentId, ref);
  }

  /**
   * The last resort when a stop failed twice (spec §9.6, Restart of a `stop_failed` agent): force-remove the agent's
   * container (Docker kills it first). Bounded like a stop. A missing container is fine.
   */
  async forceRemove(agentId: string, ref: string): Promise<boolean> {
    const c = await this.ours(agentId, ref);
    if (!c) return false;
    await withTimeout(
      this.docker.remove(c.id, { force: true }),
      STOP_BOUND_MS,
      `Removing container ${c.id} didn't finish within ${STOP_BOUND_MS / 1000} s.`,
    );
    this.log.warn({ container: c.id, ref }, "container removed after its stop failed");
    return true;
  }

  /**
   * Termination (S7 §8 step 4): stop the agent's container when it runs, then remove it (archive and hibernate only
   * stop it). Each step is bounded like a stop. A missing container is fine; false when there was none.
   */
  async remove(agentId: string, ref: string): Promise<boolean> {
    const c = await this.ours(agentId, ref);
    if (!c) return false;
    if (c.running) await this.boundedStop(c.id);
    await withTimeout(
      this.docker.remove(c.id),
      STOP_BOUND_MS,
      `Removing container ${c.id} didn't finish within ${STOP_BOUND_MS / 1000} s.`,
    );
    this.log.info({ container: c.id, ref }, "container removed (agent terminated)");
    return true;
  }

  /**
   * Removes a container `listOurs` returned, running or stopped (S7 §8 step 5, §12: a terminated agent's leftover),
   * by id and with force (Docker kills it first). Bounded like a stop.
   */
  async removeListed(id: string): Promise<void> {
    await withTimeout(
      this.docker.remove(id, { force: true }),
      STOP_BOUND_MS,
      `Removing container ${id} didn't finish within ${STOP_BOUND_MS / 1000} s.`,
    );
  }

  async isRunning(agentId: string, ref: string): Promise<boolean> {
    return (await this.ours(agentId, ref))?.running ?? false;
  }

  /**
   * The agent's container by name, only when its agent-id label says it is this agent's: the factory never starts,
   * stops or removes a container it didn't create.
   */
  private async ours(agentId: string, ref: string): Promise<ContainerInfo | undefined> {
    const name = containerName(ref);
    const c = await this.docker.findContainer(name);
    if (c && c.labels[LABEL_AGENT_ID] !== agentId)
      throw new AgentStartError(`A container named ${name} exists that the factory didn't create.`);
    return c;
  }

  /** Every container labelled with an agent id (spec §5.7 step 2), bounded so a hung daemon can't hold up boot. */
  async listOurs(): Promise<{ id: string; agentId: string; running: boolean }[]> {
    const listed = await withTimeout(
      this.docker.listByLabel(LABEL_AGENT_ID),
      LIST_BOUND_MS,
      `Listing containers didn't finish within ${LIST_BOUND_MS / 1000} s.`,
    );
    return listed.flatMap((c) => {
      const agentId = c.labels[LABEL_AGENT_ID];
      return agentId ? [{ id: c.id, agentId, running: c.running }] : [];
    });
  }

  /**
   * Stops a container `listOurs` returned (boot, spec §5.7 step 2), by id: its label already says it is ours, so it
   * needn't be found again by name. Bounded, never removed.
   */
  async stopListed(id: string): Promise<void> {
    await this.boundedStop(id);
  }

  /** `container.stop({t: 5})`, bounded so a Docker daemon that never answers can't hang the caller. */
  private async boundedStop(id: string): Promise<void> {
    await withTimeout(
      this.docker.stop(id, STOP_T_SECONDS),
      STOP_BOUND_MS,
      `Stopping container ${id} didn't finish within ${STOP_BOUND_MS / 1000} s.`,
    );
  }

  /** Polls for the ready marker as root (spec §11.1); fails with the last 50 log lines on timeout or exit. */
  private async waitReady(id: string, name: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const left = () => Math.max(0, deadline - Date.now());
      try {
        // Each call is bounded by the time left, so one exec the daemon never answers can't outlast the deadline.
        const r = await withTimeout(
          this.docker.execRun(id, READY_CHECK),
          left(),
          "ready check timed out",
        );
        if (r.code === 0) return;
      } catch {
        // An exec fails once the container has exited (checked below) or when the deadline passes.
      }
      const state = await withTimeout(
        this.docker.findContainer(name),
        left(),
        "inspect timed out",
      ).then(
        (c) => (c?.running ? "running" : "exited"),
        () => "unknown", // no answer in time: the deadline check below decides
      );
      if (state === "exited")
        return this.failStart(id, "The agent's container exited before it was ready.");
      if (Date.now() >= deadline)
        return this.failStart(
          id,
          `The agent's container wasn't ready within ${timeoutMs / 1000} s.`,
        );
      await sleep(READY_POLL_MS);
    }
  }

  private async failStart(id: string, why: string): Promise<never> {
    let logs: string;
    try {
      logs = (
        await withTimeout(this.docker.logsTail(id, LOG_TAIL_LINES), LOGS_BOUND_MS, "timed out")
      ).trimEnd();
    } catch (err) {
      logs = `(container logs unavailable: ${(err as Error).message})`;
    }
    try {
      await this.boundedStop(id); // don't leave a half-started container running
    } catch (err) {
      this.log.warn({ container: id, err }, "stopping a container that failed to start failed");
    }
    throw new AgentStartError(logs ? `${why}\n${logs}` : why);
  }
}
