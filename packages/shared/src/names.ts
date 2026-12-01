import { z } from "zod";
import { MSG } from "./messages.ts";

export const NAME_PATTERN = /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/;
export const HOST_SKILL_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;

const lengthRules = (min: number, max: number, msg: string) =>
  z.string().min(min, msg).max(max, msg);
const charRules = (schema: z.ZodString, pattern: RegExp) =>
  schema
    .regex(/^[a-z]/, MSG.startLetter)
    .regex(/^[a-z0-9-]+$/, MSG.nameChars)
    .regex(/[^-]$/, MSG.noTrailingHyphen)
    .regex(pattern, MSG.nameChars);

export const nameSchema = charRules(lengthRules(2, 40, MSG.nameLength), NAME_PATTERN);
/** A secret's permanent key: the same rule as any name, but one constant message for every failure. */
export const secretKeySchema = z.string().regex(NAME_PATTERN, MSG.secretKeySyntax);
export const hostSkillSchema = z
  .string()
  .regex(HOST_SKILL_PATTERN, "Not a valid skill folder name.");
