import type { HarnessId } from "@open-factory/shared";
import type { HarnessAdapter, HarnessOverrides, HarnessRegistry } from "./types.ts";

/** The adapters by id, with a test's overrides merged over the real ones (only the overridden parts are replaced). */
export function createHarnessRegistry(
  adapters: readonly HarnessAdapter[],
  overrides: HarnessOverrides = {},
): HarnessRegistry {
  const byId = new Map<HarnessId, HarnessAdapter>(
    adapters.map((a) => [a.id, { ...a, ...overrides[a.id] }]),
  );
  return {
    get(id) {
      const a = byId.get(id);
      if (!a) throw new Error(`No harness adapter for ${id}.`);
      return a;
    },
    all: () => [...byId.values()],
  };
}
