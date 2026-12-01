import { z } from "zod";
import { harnessIdSchema } from "./id.ts";

/** `GET /api/harnesses`: the harnesses the factory knows and whether each is installed on this server (spec §6.2). */
export const harnessListSchema = z.object({
  harnesses: z.array(
    z.object({
      id: harnessIdSchema,
      label: z.string(),
      installed: z.boolean(),
      harnessCapabilities: z.object({
        backgroundTasks: z.boolean(),
        monitors: z.boolean(),
        subagents: z.boolean(),
        crons: z.boolean(),
        compaction: z.boolean(),
        slashCommands: z.boolean(),
        interrupt: z.boolean(),
        rateLimitSignals: z.boolean(),
        permissionDenials: z.boolean(),
        midTurnInput: z.enum(["tool-boundary", "steer"]),
        selfStartedTurns: z.boolean(),
      }),
      credentialKinds: z.array(z.string()),
      runtimes: z.array(z.enum(["docker", "local"])),
    }),
  ),
});
export type HarnessList = z.infer<typeof harnessListSchema>;

/** The refusal and the Settings note for a harness the server can't run (spec §6.2). */
export const HARNESS_NOT_INSTALLED = (label: string) => `${label} isn't installed on this server.`;
