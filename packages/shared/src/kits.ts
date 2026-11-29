import { z } from "zod";
import {
  addInLayerEnvIssues,
  CONFIG_LIMITS,
  envMapSchema,
  secretsMapSchema,
  strict,
} from "./config-base.ts";
import { hostSkillSchema, nameSchema } from "./names.ts";

/** The files a kit folder holds that the factory reads (spec §5). */
export const KIT_FILES = ["kit.yaml", "mcp.json"] as const;
export type KitFile = (typeof KIT_FILES)[number];

/** Constant messages only: a message never carries a value (spec §7.2). */
export const KIT_MSG = {
  defaultIncluded: "The default kit is always included.",
  alreadyListed: "Already listed.",
  oneLine: "One line only.",
  tooLong: "Keep it under 200 characters.",
  kitExists: "A kit with this name exists.",
  defaultUndeletable: "The default kit can't be deleted.",
  noSuchKit: "No such kit.",
} as const;

/** The default kit's kit.yaml, written at boot and on every scan while `kits/default/` is missing (spec §5.1). */
export const DEFAULT_KIT_DESCRIPTION = "Every agent carries this kit first.";

/**
 * Or §18a item 3: an agent actor can't change a kit carried by a local-runtime agent or profile. `name` is a kit name
 * (`nameSchema`), never a value from a file.
 */
export const kitLocalRefusal = (name: string) =>
  `Kit ${name} is carried by a local-runtime agent; only a human can change it.`;

/** The default kit is always included, so `default` is never listed; and a kit is listed once. */
export const kitsListSchema = z
  .array(nameSchema)
  .max(50)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    list.forEach((name, i) => {
      if (name === "default")
        ctx.addIssue({ code: "custom", path: [i], message: KIT_MSG.defaultIncluded });
      else if (seen.has(name))
        ctx.addIssue({ code: "custom", path: [i], message: KIT_MSG.alreadyListed });
      seen.add(name);
    });
  });

/** A kit's optional one-line description. */
export const kitDescriptionSchema = z
  .string()
  .trim()
  .max(200, KIT_MSG.tooLong)
  .refine((s) => !/[\r\n]/.test(s), KIT_MSG.oneLine);

/** kit.yaml as written (snake_case, strict). Every field is optional; a kit is an additive bundle. */
export const kitYamlSchema = strict({
  display_name: z.string().trim().min(1).max(80).optional(),
  description: kitDescriptionSchema.optional(),
  skills: z.array(hostSkillSchema).max(CONFIG_LIMITS.listItems).optional(),
  env: envMapSchema.optional(),
  secrets: secretsMapSchema.optional(),
  projects: z.array(nameSchema).max(CONFIG_LIMITS.listItems).optional(),
}).superRefine((y, ctx) =>
  addInLayerEnvIssues({ env: y.env ?? {}, secrets: y.secrets ?? {} }, ctx),
);
export type KitYaml = z.output<typeof kitYamlSchema>;

/** Names creation refuses: `new` is the web's static route beside `/kits/$name`; `default` is the always-on kit. */
export const RESERVED_KIT_NAMES: readonly string[] = ["new", "default"];
export const isReservedKitName = (name: string) => RESERVED_KIT_NAMES.includes(name);

export type KitSummary = {
  name: string;
  displayName: string;
  description: string;
  valid: boolean;
  issues: number;
  carriedBy: { agents: number; profiles: number };
};
/** A kit's folder as the API shows it: summary, files and issues, the parsed kit.yaml, bundled skills and carriers. */
export type KitDetail = Omit<KitSummary, "issues"> & {
  path: string;
  files: { file: KitFile; content: string | null; hash: string | null }[];
  issues: { severity: "error" | "warning"; file: string; message: string; path?: string }[];
  /** The parsed kit.yaml; null when it doesn't parse or fails the schema. */
  config: KitYaml | null;
  /** The real folders under `skills/`, sorted. */
  bundledSkills: string[];
  /** Every non-terminated agent (archived marked) and profile that carries it (every one, for `default`). */
  carriers: { agents: { handle: string; archived: boolean }[]; profiles: string[] };
};
