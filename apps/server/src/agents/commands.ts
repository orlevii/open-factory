import {
  type AgentCommandsResponse,
  type Command,
  commandSchema,
  deniedReason,
} from "@open-factory/shared";

/** The reason a command's name is on the denylist. A skill is flagged by its name only, never by an alias. */
const denial = (c: Command): string | undefined => deniedReason(c.name);

/**
 * Every command the menu may show: the stored session list, or before the first start the harness's built-in
 * commands (`builtins`), then the agent's skills the list doesn't have yet. Nothing is dropped; a name on the denylist carries
 * its reason in `denied`, so the menu can say why it can't run. Entries outside the schema's bounds are dropped.
 */
export function commandList(
  stored: Command[] | undefined,
  configSkills: string[],
  builtins: readonly Command[],
): Command[] {
  const base = stored ?? builtins;
  const out: Command[] = [];
  const seen = new Set<string>();
  const add = ({ denied: _ignored, ...c }: Command) => {
    if (seen.has(c.name)) return;
    seen.add(c.name);
    const denied = denial(c);
    out.push(denied ? { ...c, denied } : c);
  };
  for (const raw of base) {
    const parsed = commandSchema.safeParse(raw);
    if (parsed.success) add(parsed.data);
  }
  if (!stored) {
    for (const name of configSkills) {
      const parsed = commandSchema.safeParse({ name, description: "", argumentHint: "" });
      if (parsed.success) add(parsed.data);
    }
  }
  return out;
}

/** The lowercase names and aliases `classifyInput` treats as commands for an agent. */
export function knownCommandNames(
  stored: Command[] | undefined,
  configSkills: string[],
  builtins: readonly Command[],
): Set<string> {
  return new Set(
    commandList(stored, configSkills, builtins).flatMap((c) =>
      [c.name, ...(c.aliases ?? [])].map((n) => n.toLowerCase()),
    ),
  );
}

/**
 * The GET body (U3 §13.3). Before the first start, the harness's built-ins and the agent's skills (`source: "profile"`).
 * After it, the session's list; `stale` when the agent now has a skill that list lacks, which the next start
 * picks up.
 */
export function commandsResponse(
  stored: { commands: Command[]; at: Date } | undefined,
  configSkills: string[],
  builtins: readonly Command[],
): AgentCommandsResponse {
  if (!stored)
    return {
      commands: commandList(undefined, configSkills, builtins),
      source: "profile",
      at: null,
      stale: false,
    };
  const have = new Set(stored.commands.map((c) => c.name));
  return {
    commands: commandList(stored.commands, [], []),
    source: "session",
    at: stored.at.toISOString(),
    stale: configSkills.some((s) => !have.has(s)),
  };
}
