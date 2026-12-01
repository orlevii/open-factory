import { z } from "zod";
import { nameSchema } from "./names.ts";

export const CODEX_SIGN_IN_STATES = [
  "starting",
  "awaiting_approval",
  "storing",
  "settled",
  "expired",
  "failed",
] as const;
export type CodexSignInState = (typeof CODEX_SIGN_IN_STATES)[number];

/** Spec §14: the one verification page a Codex device sign-in may name (F4). */
export const CODEX_VERIFICATION_URL = "https://auth.openai.com/codex/device";
export const CODEX_USER_CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4,5}$/;

export const codexAttemptViewSchema = z.strictObject({
  attemptId: z.string().min(1),
  state: z.enum(CODEX_SIGN_IN_STATES),
  verificationUrl: z.string().url().optional(),
  userCode: z.string().optional(),
  purpose: z.enum(["create", "replace"]),
  name: z.string().optional(),
  outcome: z.enum(["added", "updated"]).optional(),
  /** Why a failed attempt failed, when the web can say more than "try again": a fixed code, never free text. */
  failure: z.enum(["name_taken", "account_mismatch"]).optional(),
});
export type CodexAttemptView = z.infer<typeof codexAttemptViewSchema>;

export const codexSignInStatusSchema = z.object({
  available: z.boolean(),
  attempt: codexAttemptViewSchema.nullable(),
});
export const codexAttemptResponseSchema = z.object({ attempt: codexAttemptViewSchema });
export const startCodexSignInBodySchema = z.strictObject({
  name: nameSchema.optional(),
  replace: nameSchema.optional(),
});
