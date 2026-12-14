import { z } from "zod";
import { avatarColorSchema } from "./avatar.ts";
import { handleSchema } from "./handle.ts";

export const principalStateSchema = z.enum(["live", "archived", "terminated", "disabled"]);

/**
 * What a mention chip needs to draw one principal; `avatar` is what `AgentAvatar` takes, null for a human. An agent's
 * avatar image is `GET /api/agents/:ref/avatar.svg?v=<avatarVersion>` (its own `config/avatar.svg`).
 */
export const visiblePrincipalItemSchema = z.object({
  id: z.string(),
  ref: z.string(),
  kind: z.enum(["agent", "human"]),
  handle: z.string(),
  name: z.string(),
  state: principalStateSchema,
  avatar: z
    .object({
      avatarVersion: z.string().nullable(),
      color: avatarColorSchema.nullable(),
    })
    .nullable(),
  /** B4 Q117: a deleted session; `handle` and `name` are then its stored display name, which the web marks. */
  deleted: z.literal(true).optional(),
  /**
   * B5 Q134: a session's parent. A session wears its parent's face: `avatar` is already the parent's (read at request
   * time), and the web seeds the generated face from this ref, so a chip needs no agent list or detail to draw it.
   */
  parentRef: z.string().optional(),
  private: z.undefined().optional(),
});
export type VisiblePrincipalItem = z.infer<typeof visiblePrincipalItemSchema>;

/**
 * Vis §5: a Chief of Staff the viewer can't see, given by ref only (`?refs=` and mention rendering): no id, handle,
 * name, colour or avatar version, only the owner label. The web draws the default face from the ref.
 */
export const redactedPrincipalItemSchema = z.strictObject({
  ref: z.string(),
  kind: z.literal("agent"),
  private: z.strictObject({ ownerLabel: z.string() }),
});
export type RedactedPrincipalItem = z.infer<typeof redactedPrincipalItemSchema>;

export const principalItemSchema = z.union([
  visiblePrincipalItemSchema,
  redactedPrincipalItemSchema,
]);
export type PrincipalItem = z.infer<typeof principalItemSchema>;

export const principalsResponseSchema = z.object({ principals: z.array(principalItemSchema) });
export type PrincipalsResponse = z.infer<typeof principalsResponseSchema>;

export const MAX_PRINCIPAL_REFS = 100;
/** `?refs=a,b`: the refs to list; absent lists everyone. */
export const principalsQuerySchema = z.object({
  refs: z
    .string()
    .transform((s) => s.split(",").filter(Boolean))
    .pipe(z.array(z.string()).max(MAX_PRINCIPAL_REFS))
    .optional(),
});

/** `PATCH /api/me`: the signed-in person's own name and handle; either or both. */
export const patchMeBodySchema = z
  .strictObject({
    name: z.string().trim().min(1, "Enter a name").max(80, "Use up to 80 characters"),
    handle: handleSchema,
  })
  .partial();
export type PatchMeBody = z.infer<typeof patchMeBodySchema>;
