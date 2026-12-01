import { execFile } from "node:child_process";
import type { HarnessId } from "@open-factory/shared";
import type { HarnessAdapter, HarnessOverrides, HarnessRegistry, ImageLabels } from "./types.ts";

const PROBE_TIMEOUT_MS = 5_000;

/** Whether `<bin> --version` exits 0 within the timeout. No shell: the path is one argv entry. */
export function binaryAnswers(bin: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(bin, ["--version"], { timeout: PROBE_TIMEOUT_MS, windowsHide: true }, (err) =>
      resolve(!err),
    );
  });
}

/** Whether the image carries the adapter's label: undefined when Docker can't say (no daemon, image not pulled yet). */
async function imageCarries(
  docker: ImageLabels,
  image: string,
  label: string,
): Promise<boolean | undefined> {
  const answer = async () => {
    if ((await docker.imageId(image)) === undefined) return undefined;
    return (await docker.imageLabel(image, label)) !== undefined;
  };
  try {
    return await Promise.race([
      answer(),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), PROBE_TIMEOUT_MS).unref()),
    ]);
  } catch {
    return undefined;
  }
}

/** The adapters by id, with a test's overrides merged over the real ones (only the overridden parts are replaced). */
export function createHarnessRegistry(
  adapters: readonly HarnessAdapter[],
  overrides: HarnessOverrides = {},
  probeWith?: { docker: ImageLabels; image: string; binaryAnswers?: typeof binaryAnswers },
): HarnessRegistry {
  const byId = new Map<HarnessId, HarnessAdapter>(
    adapters.map((a) => [a.id, { ...a, ...overrides[a.id] }]),
  );
  const found = new Map<HarnessId, boolean>();
  return {
    get(id) {
      const a = byId.get(id);
      if (!a) throw new Error(`No harness adapter for ${id}.`);
      return a;
    },
    all: () => [...byId.values()],
    installed: (id) => found.get(id) ?? false,
    async probe() {
      const run = probeWith?.binaryAnswers ?? binaryAnswers;
      await Promise.all(
        [...byId.values()].map(async (a) => {
          const [hostOk, imageOk] = await Promise.all([
            run(a.binary.host),
            probeWith
              ? imageCarries(probeWith.docker, probeWith.image, a.binary.imageLabel)
              : undefined,
          ]);
          found.set(a.id, hostOk && (imageOk ?? true));
        }),
      );
    },
  };
}
