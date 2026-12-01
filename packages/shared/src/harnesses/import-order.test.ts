import { beforeEach, describe, expect, test, vi } from "vitest";

// Each entry point loads first in a fresh module graph. A cycle that only breaks
// when a given module evaluates first (the TDZ on credentialKindSchema) fails here.
const entries = {
  "../settings.ts": () => import("../settings.ts"),
  "./api.ts": () => import("./api.ts"),
  "./index.ts": () => import("./index.ts"),
  "./claude.ts": () => import("./claude.ts"),
} as const;

describe("module entry order", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  for (const [name, load] of Object.entries(entries)) {
    test(`${name} loads first without a TDZ throw and credentialKindSchema is defined`, async () => {
      const mod = await load();
      expect(mod).toBeDefined();
      const kinds = await import("./credential-kind.ts");
      expect(kinds.credentialKindSchema).toBeDefined();
      expect(kinds.credentialKindSchema.safeParse("api_key").success).toBe(true);
      if (name === "../settings.ts") {
        expect((mod as typeof import("../settings.ts")).credentialKindSchema).toBe(
          kinds.credentialKindSchema,
        );
      }
    });
  }
});
