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
