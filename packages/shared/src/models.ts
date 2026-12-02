import { z } from "zod";

export const MODEL_MSG = {
  chars: "Use letters, digits and . _ : - [ ]",
  dash: "Can't start with a dash.",
} as const;

/** Passed to the CLI as `--model <m>`: a leading dash could be read as another flag. */
export const modelSchema = z
  .string()
  .regex(/^[A-Za-z0-9._[\]:-]{1,100}$/, MODEL_MSG.chars)
  .refine((v) => !v.startsWith("-"), MODEL_MSG.dash);
