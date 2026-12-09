import { lstat } from "node:fs/promises";
import { withTimeout } from "../../with-timeout.ts";
import { agentStateDir, agentWorkdir, dockerDataDir, toolsDir } from "../../workspace/paths.ts";
import type { ContainerCreateOptions, DockerClient } from "./client.ts";
import type { ContainerManager } from "./containers.ts";

/** A measure that takes longer than this is reported as not measured (T-11 spec §6.6). */
export const USAGE_BUDGET_MS = 1000;
/** A deletion runs to its end, bounded so a stuck daemon can't hold the agent's lock forever. */
export const DELETE_BUDGET_MS = 5 * 60_000;
/** Boot's listing of leftover helpers, bounded so a hung daemon can't hold up boot. */
const LIST_BOUND_MS = 10_000;

/**
 * Every helper container carries this label, its value the factory's home, so one a crash left behind is found and
 * removed by its own factory, never by another factory on the same daemon.
 */
export const LABEL_HELPER = "io.open-factory.helper";

export type DockerDataUsage = { bytes: number } | { bytes: null } | null;

interface HelperJob {
  /** The binary the helper runs, by absolute path (the image's entrypoint is replaced, so no entrypoint script runs, and
   *  the image's PATH starts with folders the agent can write). */
  entrypoint: string;
  args: string[];
  /** Bind mounts, `source:target[:ro]`: only folders the agent owns. */
  binds: string[];
}

type HelperResult = { code: number | null; stdout: string } | "timeout";

/** Whether `p` is a real folder (a symlink in its place doesn't count: a bind would follow it). */
async function isRealDir(p: string): Promise<boolean> {
  try {
    return (await lstat(p)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * An agent's Docker data folder (T-11 spec §6.6, V10): inner root owns the files in it, so the factory user may not be
 * able to measure or delete it. Every read and deletion goes through a short-lived helper container: runc, no
 * privilege, no network, and only the agent's own folders bound.
 */
export class DockerData {
  constructor(
    private readonly d: {
      docker: DockerClient;
      containers: Pick<ContainerManager, "ensureImage">;
      factoryHome: string;
      /** The helper's image: `config.defaultImage`, which carries `du` and `find`. */
      image: string;
      log: { warn: (o: object, msg: string) => void };
    },
  ) {}

  /** The agent has a Docker data folder (a Docker inside start creates it; an agent without Docker inside has none). */
  async hasFolder(ref: string): Promise<boolean> {
    return isRealDir(dockerDataDir(this.d.factoryHome, ref));
  }

  /**
   * The bytes of the agent's Docker data folder, measured by the helper within `USAGE_BUDGET_MS`. Null when there is no
   * folder; `bytes: null` when it wasn't measured in time or the helper failed.
   */
  async usage(ref: string): Promise<DockerDataUsage> {
    return this.measure(ref, dockerDataDir(this.d.factoryHome, ref), "the Docker data folder");
  }

  /** The bytes of the agent's tools folder (T-12), measured like the Docker data folder. */
  async toolsUsage(ref: string): Promise<DockerDataUsage> {
    return this.measure(ref, toolsDir(this.d.factoryHome, ref), "the tools folder");
  }

  private async measure(ref: string, dir: string, what: string): Promise<DockerDataUsage> {
    if (!(await isRealDir(dir))) return null;
    let r: HelperResult;
    try {
      r = await this.run(
        { entrypoint: "/usr/bin/du", args: ["-sb", "/d"], binds: [`${dir}:/d:ro`] },
        USAGE_BUDGET_MS,
      );
    } catch (err) {
      // A failed image pull or run reads as "not measured", never an error to the caller.
      this.d.log.warn({ ref, err }, `measuring ${what} failed`);
      return { bytes: null };
    }
    if (r === "timeout") return { bytes: null };
    const size = /^(\d+)\s/.exec(r.stdout);
    if (r.code !== 0 || !size) {
      this.d.log.warn({ ref, code: r.code }, `measuring ${what} failed`);
      return { bytes: null };
    }
    return { bytes: Number(size[1]) };
  }

  /**
   * Empties the agent's workdir and state folder through the helper (T-11 spec §6.6): inner root may have left
   * root-owned subfolders that the factory user can't delete. Only those two folders are bound, and a missing one is
   * skipped (a bind would create it as root). The caller removes the emptied folders. Throws when the helper fails.
   */
  async emptyAgentFolders(ref: string): Promise<void> {
    const mounts: { target: string; source: string }[] = [];
    for (const [target, source] of [
      ["/w", agentWorkdir(this.d.factoryHome, ref)],
      ["/s", agentStateDir(this.d.factoryHome, ref)],
    ] as const) {
      if (await isRealDir(source)) mounts.push({ target, source });
    }
    if (mounts.length === 0) return;
    const r = await this.run(
      {
        entrypoint: "/usr/bin/find",
        args: [...mounts.map((m) => m.target), "-mindepth", "1", "-delete"],
        binds: mounts.map((m) => `${m.source}:${m.target}`),
      },
      DELETE_BUDGET_MS,
    );
    if (r === "timeout" || r.code !== 0)
      throw new Error(`Emptying the agent's folders through the helper container failed (${ref}).`);
  }

  /**
   * Removes this factory's helper containers that a crash or a failed removal left behind (each run's own cleanup is
   * in `run`). Called at boot, before any helper runs. Never throws: an unreachable daemon, a listing past its bound or
   * a failed removal is logged.
   */
  async removeLeftovers(): Promise<void> {
    try {
      const listed = await withTimeout(
        this.d.docker.listByLabel(LABEL_HELPER),
        LIST_BOUND_MS,
        `Listing helper containers didn't finish within ${LIST_BOUND_MS / 1000} s.`,
      );
      const left = listed.filter((c) => c.labels[LABEL_HELPER] === this.d.factoryHome);
      for (const c of left)
        await this.d.docker
          .remove(c.id, { force: true })
          .catch((err: unknown) =>
            this.d.log.warn(
              { err, container: c.id },
              "removing a leftover helper container failed",
            ),
          );
    } catch (err) {
      this.d.log.warn({ err }, "listing leftover helper containers failed");
    }
  }

  /**
   * One helper run: the image is pulled when missing, then the container runs to its exit. The budget covers the pull
   * and the run; past it, "timeout" (the pull is aborted, and the container is removed).
   */
  private async run(job: HelperJob, budgetMs: number): Promise<HelperResult> {
    const ac = new AbortController();
    const started = Date.now();
    const timer = setTimeout(() => ac.abort(), budgetMs);
    const options: ContainerCreateOptions = {
      Image: this.d.image,
      Labels: { [LABEL_HELPER]: this.d.factoryHome },
      Entrypoint: [job.entrypoint],
      Cmd: job.args,
      // Root with only the file-access capabilities `du` and `find -delete` need: the image's own USER may be non-root.
      User: "0:0",
      HostConfig: {
        Binds: job.binds,
        NetworkMode: "none",
        CapDrop: ["ALL"],
        CapAdd: ["DAC_OVERRIDE", "DAC_READ_SEARCH", "FOWNER"],
        SecurityOpt: ["no-new-privileges"],
      },
    };
    try {
      await this.d.containers.ensureImage(this.d.image, ac.signal);
      return await this.d.docker.runToExit(
        options,
        Math.max(0, budgetMs - (Date.now() - started)),
        {
          // The run's result stands; the labelled container is removed at the next boot (`removeLeftovers`).
          onRemoveError: (err) => this.d.log.warn({ err }, "removing a helper container failed"),
        },
      );
    } catch (err) {
      if (ac.signal.aborted) return "timeout";
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}
