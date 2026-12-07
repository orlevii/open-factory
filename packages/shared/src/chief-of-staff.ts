import { z } from "zod";
import { harnessIdSchema } from "./harnesses/index.ts";
import { modelSchema } from "./models.ts";
import { nameSchema } from "./names.ts";
import { acknowledgedRiskSchema, effortSchema } from "./profiles.ts";

/** The sentences a Chief of Staff's locks refuse with (exact, spec §3.2). */
export const CHIEF_LOCKS = {
  reportsTo: "A Chief of Staff always reports to its owner.",
  archive: "A Chief of Staff can't be archived.",
  manages: "A Chief of Staff manages no agents.",
  profile: "A Chief of Staff's role is built in, so it can't be saved as a profile.",
} as const;

/** The refusal for a write to something a Chief of Staff has built in: a file or an `agent.yaml` key (spec §3.4). */
export const chiefBuiltIn = (what: string): string => `A Chief of Staff's ${what} is built in.`;

/** The Chief of Staff's display name: create and the onboarding preview apply this one rule. */
export const chiefDisplayNameSchema = z.string().trim().min(1, "Enter a display name.").max(80);

/**
 * `POST /api/me/chief-of-staff` (spec §3.2): the owner is the signed-in human, so the body names none. The runtime is
 * not the body's: Docker when available, else local; `acknowledgedRisk` is required when it resolves to local.
 */
export const createChiefOfStaffBodySchema = z.object({
  displayName: chiefDisplayNameSchema,
  credential: nameSchema,
  harness: harnessIdSchema.optional(),
  model: modelSchema.optional(),
  effort: effortSchema.optional(),
  acknowledgedRisk: acknowledgedRiskSchema.optional(),
});
export type CreateChiefOfStaffBody = z.infer<typeof createChiefOfStaffBodySchema>;
