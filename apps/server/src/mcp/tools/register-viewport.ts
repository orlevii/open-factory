import { z } from "zod";
import type { AgentRuntimes } from "../../agents/runtimes.ts";
import type { AgentRecord } from "../../principals/principal-store.ts";
import type { ViewportStore } from "../../viewports/store.ts";
import {
  callerOf,
  type McpServer,
  type ToolContext,
  type ToolRegistration,
  toolError,
} from "../server.ts";

type RegisterViewportDeps = {
  /** The agent holding the token, as the registration built it. */
  caller: AgentRecord;
  viewports: Pick<ViewportStore, "upsert" | "portHolder" | "isLocal">;
  runtimes: Pick<AgentRuntimes, "load">;
};

const registerViewportSchema = z.object({
  kind: z.literal("agent-browser").describe("The kind of browser; agent-browser is the only one"),
  port: z
    .number()
    .int()
    .min(1024)
    .max(65535)
    .describe("The port `agent-browser stream status --json` reports"),
});

/**
 * `register_viewport(kind, port)` (viewport spec §3.3), registered for every agent: stores the viewport, records
 * `viewport_registered` and tells the viewers. A local agent can't take a port another live local agent holds, which
 * stops it from pointing its viewport at that agent's browser; Docker agents each have their own loopback. The port is
 * not probed: an unreachable one shows as "Can't reach the browser" in the view.
 */
export function registerViewportTool(d: RegisterViewportDeps): ToolRegistration {
  return {
    register(server: McpServer) {
      server.registerTool(
        "register_viewport",
        {
          description:
            'Share your browser so people can watch it from your page. Find its port with `agent-browser stream status --json` and pass it here; call this again if the port changes. Keep the browser daemon detached: start it with `--idle-timeout 0`, because it exits after an hour idle. Never keep it alive with a background shell or monitor: those are tracked background work, so they block every takeover, and "Stop and take over" would end them.',
          inputSchema: registerViewportSchema,
        },
        async (args: z.infer<typeof registerViewportSchema>, tctx: ToolContext) => {
          const id = callerOf(tctx);
          if (id !== d.caller.id) throw new Error("register_viewport was built for another caller");
          if ((await d.viewports.isLocal(id)) && (await d.viewports.portHolder(args.port, id)))
            return toolError(
              "That port is another agent's browser on this machine. Use the port your own browser reports.",
            );
          await d.viewports.upsert(id, args);
          const rt = await d.runtimes.load(id);
          await rt?.viewportChanged(args);
          return {
            content: [
              {
                type: "text" as const,
                text: "Registered: people can now watch your browser on your page.",
              },
            ],
          };
        },
      );
    },
  };
}
