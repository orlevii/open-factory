import { z } from "zod";

/** The harnesses the factory knows. An agent's or a profile's `harness` is one of these, required and fixed. */
export const harnessIdSchema = z.enum(["claude", "codex"], {
  error: "Use a harness id, like claude.",
});
export type HarnessId = z.infer<typeof harnessIdSchema>;
