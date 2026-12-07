import { z } from "zod";
import { harnessIdSchema, modelInfoSchema } from "./harnesses/index.ts";
import { nameSchema } from "./names.ts";

/** The name a Chief of Staff starts with (spec §7.5). */
export const CHIEF_OF_STAFF_DEFAULT_NAME = "Chief of Staff";

/** `GET /api/onboarding?credential=&name=`: the credential step 2 will use and the name being previewed. */
export const onboardingQuerySchema = z.object({
  credential: nameSchema,
  name: z.string().max(200).optional(),
});
export type OnboardingQuery = z.infer<typeof onboardingQuerySchema>;

/**
 * `GET /api/onboarding` (spec §7.5): the face to be kept (`chief.ref`, known before creation), the handle `name` resolves
 * to (suffix included), and what the credential can run with. Never anything of the credential's value.
 */
export const onboardingSchema = z.object({
  chief: z.object({ ref: z.string() }),
  defaultName: z.literal(CHIEF_OF_STAFF_DEFAULT_NAME),
  handle: z.string(),
  options: z.object({
    /** The installed harnesses this credential can run. */
    harnesses: z.array(harnessIdSchema),
    /** The first harness's models, each with its efforts where it has them. */
    models: z.array(modelInfoSchema),
    recommendedModel: z.string().nullable(),
    /** The recommended model's efforts. */
    efforts: z.array(z.string()),
    /** The runtime the Chief of Staff will get: Docker when it answers, else Local. */
    runtime: z.enum(["docker", "local"]),
  }),
});
export type Onboarding = z.infer<typeof onboardingSchema>;
