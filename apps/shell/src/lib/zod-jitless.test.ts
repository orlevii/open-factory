import { expect, test, vi } from "vitest";
import { z } from "zod";

// The shell's CSP has no 'unsafe-eval'. Zod's object fast path probes `new Function` once, and the browser reports
// that probe as a CSP violation on every load even though zod catches the throw.
test("parsing an object never probes eval", async () => {
  await import("./zod-jitless.ts");
  const probe = vi.spyOn(globalThis, "Function");
  z.object({ type: z.literal("ready") }).parse({ type: "ready" });
  expect(probe).not.toHaveBeenCalled();
});
