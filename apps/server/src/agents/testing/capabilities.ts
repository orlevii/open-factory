import { type Capabilities, type Layer, resolveCapabilities } from "@open-factory/shared";

/** The capabilities of an agent whose kits hold nothing: its own layer alone, through the one merge rule. */
export const ownCapabilities = (own: Partial<Omit<Layer, "source">> = {}): Capabilities =>
  resolveCapabilities([
    {
      source: { kind: "own" },
      env: {},
      secrets: {},
      mcpServers: {},
      skills: [],
      projects: [],
      ...own,
    },
  ]);
