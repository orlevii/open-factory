import { z } from "zod";

/** The `docker:` key of agent.yaml and profile.yaml as written (snake_case, strict). The Docker inside setting (humans only). */
export const dockerYamlSchema = z
  .object({
    enabled: z.boolean().default(false),
  })
  .strict();
export type DockerYaml = z.input<typeof dockerYamlSchema>;

/** The shape stored on a config (`AgentYaml`, `ProfileConfig`). */
export const dockerConfigSchema = z.object({
  enabled: z.boolean(),
});
export type DockerConfig = z.infer<typeof dockerConfigSchema>;

/** The written `docker:` key as DockerConfig; an absent key is off. */
export function toDockerConfig(y: DockerYaml | undefined): DockerConfig {
  return { enabled: y?.enabled ?? false };
}

/** Whether the host's Docker can run Docker inside (spec §4): Sysbox listed, not listed, or the daemon can't be asked. */
export const sysboxSupportSchema = z.enum(["present", "absent", "unknown"]);
export type SysboxSupport = z.infer<typeof sysboxSupportSchema>;

/** The factory host's facts the config responses carry (`host`). */
export const hostFactsSchema = z.object({
  sysbox: sysboxSupportSchema,
  /** The image an agent or profile that names none runs: the server's default (`base:<tag>` or the operator's override). */
  defaultImage: z.string(),
});
