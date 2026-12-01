import { z } from "zod";
import { acknowledgedRiskSchema, profileIssueSchema } from "./profiles.ts";

export const configDocSchema = z.object({
  yaml: z.record(z.string(), z.unknown()),
  settings: z.record(z.string(), z.unknown()),
  // Loose: a profile's mcp.json may carry other top-level keys, which a save must keep.
  mcp: z.looseObject({ mcpServers: z.record(z.string(), z.unknown()) }),
});

/** A profile or an agent config as three file-shaped parts (the yaml file, settings.json, mcp.json). */
export type ConfigDoc = {
  yaml: Record<string, unknown>;
  settings: Record<string, unknown>;
  mcp: { mcpServers: Record<string, unknown> };
};

/** The three files a profile's configuration lives in, and the hashes the editor sends back (`null`: absent). */
export const CONFIG_FILES = ["profile.yaml", "settings.json", "mcp.json"] as const;
export const configHashesSchema = z.object({
  "profile.yaml": z.string().nullable(),
  "settings.json": z.string().nullable(),
  "mcp.json": z.string().nullable(),
});
export type ConfigHashes = z.infer<typeof configHashesSchema>;

/**
 * `GET /api/profiles/:name/config` (I2 §12.1). `doc` is null while the profile has errors. `bundledSkills` is the
 * profile's own `skills/` folder names.
 */
export const profileConfigResponseSchema = z.object({
  doc: configDocSchema.nullable(),
  hashes: configHashesSchema,
  issues: z.array(profileIssueSchema),
  bundledSkills: z.array(z.string()),
});
export type ProfileConfigResponse = z.infer<typeof profileConfigResponseSchema>;

export const putProfileConfigBodySchema = z.object({
  doc: configDocSchema,
  baseHashes: configHashesSchema,
  acknowledgedRisk: acknowledgedRiskSchema.optional(),
});
export type PutProfileConfigBody = z.infer<typeof putProfileConfigBodySchema>;

/** The hashes after the save, and the issues of the profile as written (warnings only: an error is a 400). */
export const putProfileConfigResponseSchema = z.object({
  hashes: configHashesSchema,
  issues: z.array(profileIssueSchema),
});
