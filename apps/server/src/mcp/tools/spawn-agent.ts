import { type AgentStatus, spawnAgentToolSchema } from "@open-factory/shared";
import {
  callerOf,
  type McpServer,
  type ToolContext,
  type ToolRegistration,
  textResult,
  toolError,
  toolUseIdOf,
} from "../server.ts";

export type SpawnArgs = { template: string; suffix?: string; description: string; prompt: string };
export type SpawnResult =
  | {
      ok: true;
      handle: string;
      /** The new agent as `<@ref|handle>`. */
      mention: string;
      agentId: string;
      status: AgentStatus;
      note?: string;
      warnings?: string[];
    }
  | { ok: false; message: string };
/** What a spawner is told about one template it may spawn. */
export type SpawnableTemplate = { name: string; description: string; skills: string[] };

/**
 * The "Your templates:" block of `spawn_agent`'s description: one line per allowed template. A description's whitespace
 * collapses to single spaces, so it can't break out of its line or pose as another entry.
 */
export function spawnTemplatesBlock(templates: SpawnableTemplate[]): string {
  const lines = templates.map((t) => {
    const description = t.description.replace(/\s+/g, " ").trim() || "(no description)";
    if (!t.skills.length) return `- ${t.name}: ${description}`;
    const end = /[.!?]$/.test(description) ? "" : ".";
    return `- ${t.name}: ${description}${end} Skills: ${t.skills.join(", ")}`;
  });
  return ["Your templates:", ...lines].join("\n");
}

export interface SpawnPort {
  spawn(callerId: string, args: SpawnArgs, toolUseId: string | null): Promise<SpawnResult>;
}

/**
 * `spawn_agent` (spec §7.1). Registered only for a caller that `maySpawn`; the template enum is its allowlist, and the
 * description lists each allowed template's description and skills.
 */
export function spawnAgentTool(d: {
  spawn: SpawnPort;
  templates: [SpawnableTemplate, ...SpawnableTemplate[]];
}): ToolRegistration {
  const names = d.templates.map((t) => t.name) as [string, ...string[]];
  return {
    register(server: McpServer) {
      server.registerTool(
        "spawn_agent",
        {
          description:
            "Spawn a fresh agent from one of your templates for one phase of work. Returns at once: the agent reports to you, its text reaches you as updates, and you can message it. Its first message is your prompt, so make the brief complete and name, by mention, the collaborators it will work with.\n\n" +
            spawnTemplatesBlock(d.templates),
          inputSchema: spawnAgentToolSchema(names),
        },
        async (args: SpawnArgs, tctx: ToolContext) => {
          const r = await d.spawn.spawn(callerOf(tctx), args, toolUseIdOf(tctx));
          if (!r.ok) return toolError(r.message);
          return textResult({
            handle: r.handle,
            mention: r.mention,
            agent_id: r.agentId,
            status: r.status,
            ...(r.note ? { note: r.note } : {}),
            ...(r.warnings?.length ? { warnings: r.warnings } : {}),
          });
        },
      );
    },
  };
}
