import {
  type Actor,
  actorBy,
  createAgentToolSchema,
  createProfileToolSchema,
  deleteProfileToolSchema,
  getAgentToolSchema,
  getProfileToolSchema,
  LIBRARY_LIST_MAX,
  listLibraryToolSchema,
  type PatchAgentBody,
  updateAgentToolSchema,
  writeAgentFileToolSchema,
  writeProfileFileToolSchema,
} from "@open-factory/shared";
import { agentMentionOf } from "@open-factory/shared/mentions";
import { z } from "zod";
import type { AgentService } from "../../agents/agent-service.ts";
import type { ConfigService } from "../../agents/config-service.ts";
import { OrgRefusedError } from "../../agents/errors.ts";
import type { EventBus } from "../../agents/event-bus.ts";
import type { CredentialService } from "../../credentials/credential-service.ts";
import { ApiError } from "../../errors.ts";
import type { LibraryIndex } from "../../library/library-index.ts";
import type { AgentRecord } from "../../principals/principal-store.ts";
import type { AgentFacing } from "../../principals/principal-text.ts";
import type { ProfileIndex } from "../../profiles/profile-index.ts";
import type { ProjectService } from "../../projects/project-service.ts";
import type { SecretService } from "../../secrets/secret-service.ts";
import {
  callerOf,
  type McpServer,
  type ToolContext,
  type ToolRegistration,
  textResult,
} from "../server.ts";
import { toolErrorOf } from "./org-errors.ts";

export type OrgToolDeps = {
  loadAgent(id: string): Promise<AgentRecord | undefined>;
  /** The caller's principal ref: the agent actor is named by its mention in stored text. */
  principalRef(id: string): Promise<string | undefined>;
  /** Mentions for the handles a result names and a renderer for the stored text it returns (spec §4.4). */
  facing(want: { handles?: readonly string[]; texts?: readonly string[] }): Promise<AgentFacing>;
  agents: AgentService;
  config: ConfigService;
  profiles: ProfileIndex;
  library: LibraryIndex;
  credentials: CredentialService;
  secrets: SecretService;
  projects: ProjectService;
  /** Profile creation publishes its `org_action` toast here, after the commit (spec §8.3). */
  bus: Pick<EventBus, "publishAll">;
  /** The factory default credential's name, read at each call: `list_org_resources` marks it. */
  defaultCredential: () => string | undefined;
};

type AgentActor = Extract<Actor, { kind: "agent" }>;

/** `warnings` in a result only when there is one, deduplicated. */
const warned = (...w: (string | undefined)[]) => {
  const all = [...new Set(w.filter((x): x is string => !!x))];
  return all.length ? { warnings: all } : {};
};
const matches = (query: string | undefined, ...texts: (string | undefined)[]) => {
  const q = query?.trim().toLowerCase();
  return !q || texts.some((t) => t?.toLowerCase().includes(q));
};
const shortPin = (commit: string | null | undefined) => (commit ? commit.slice(0, 7) : null);

/**
 * The org tools (I7 §7.1), registered only for a `manage_org` caller (§5.2). Results are one text block of compact
 * JSON. Every handler first re-reads the caller (the second gate), then calls the service the human route calls with
 * the agent `Actor`; a service refusal is the same sentence a human gets (`toolErrorOf`). No result holds a secret or
 * credential value or a host path: they return names, references and hashes only.
 */
export function orgTools(d: OrgToolDeps): ToolRegistration[] {
  /** The call-time check: the caller must still exist, be live and hold the flag. */
  const actorOf = async (tctx: ToolContext): Promise<AgentActor> => {
    const row = await d.loadAgent(callerOf(tctx));
    if (!row || row.archivedAt || row.terminatedAt || !row.manageOrg)
      throw new OrgRefusedError(
        row
          ? `@${row.handle} can't manage the org any more.`
          : "You can't manage the org any more.",
      );
    const ref = await d.principalRef(row.id);
    if (!ref)
      throw new OrgRefusedError(
        `@${row.handle} has no principal; ask a human to check the factory.`,
      );
    return { kind: "agent", id: row.id, ref, handle: row.handle };
  };
  const handler =
    <A>(fn: (args: A, actor: AgentActor) => Promise<unknown>) =>
    async (args: A, tctx: ToolContext) => {
      try {
        return textResult(await fn(args, await actorOf(tctx)));
      } catch (err) {
        return toolErrorOf(err);
      }
    };
  const tool = <S extends z.ZodType>(
    name: string,
    description: string,
    inputSchema: S,
    run: (args: z.infer<S>, actor: AgentActor) => Promise<unknown>,
  ): ToolRegistration => ({
    register(server: McpServer) {
      // The SDK's overloads can't resolve a generic schema; its input type is `z.infer<S>`, which `handler` takes.
      server.registerTool(
        name,
        { description, inputSchema: inputSchema as z.ZodType<z.infer<S>> },
        handler(run),
      );
    },
  });
  const noArgs = z.object({});

  return [
    tool(
      "list_profiles",
      "List the agent profiles: name, display name, description and whether it is valid.",
      noArgs,
      async () =>
        (await d.profiles.scan()).map((r) => ({
          name: r.name,
          display_name: r.config?.displayName ?? r.name,
          description: r.config?.description ?? "",
          valid: !r.issues.some((i) => i.severity === "error"),
        })),
    ),
    tool(
      "get_profile",
      "Read a profile: its four files (profile.yaml, settings.json, mcp.json, AGENTS.md) with their hashes (pass one back as base_hash to write_profile_file), its issues and its config (null while profile.yaml has errors), bundled skills included.",
      getProfileToolSchema,
      async ({ name }) => {
        const v = await d.profiles.orgView(name.trim());
        return { name: name.trim(), ...v };
      },
    ),
    tool(
      "create_profile",
      "Create a profile: a new scaffold, a copy of a profile (from) with its files and skills, or an agent's config saved as a profile (from_agent), without its credential, projects and may_spawn. The name can't be changed later; the description is one line. Returns its name and issues. Every human sees a toast.",
      createProfileToolSchema,
      async (a, actor) => {
        const b = {
          name: a.name,
          description: a.description,
          ...(a.display_name !== undefined ? { displayName: a.display_name } : {}),
        };
        let issues: Awaited<ReturnType<ProfileIndex["create"]>>["issues"];
        let warning: string | undefined;
        if (a.from !== undefined)
          ({ issues } = await d.profiles.copyFrom({ ...b, from: a.from.trim() }, actor));
        else if (a.from_agent !== undefined) {
          const agent = await d.agents.agentOf(a.from_agent);
          warning = agent.warning;
          ({ issues } = await d.profiles.fromAgent({ ...b, agentRef: agent.ref }, actor));
        } else ({ issues } = await d.profiles.create(b, actor));
        d.bus.publishAll({
          type: "org_action",
          action: "profile_created",
          by: actorBy(actor),
          subject: a.name,
        });
        return { name: a.name, issues, ...warned(warning) };
      },
    ),
    tool(
      "write_profile_file",
      "Replace one of a profile's four files (profile.yaml, settings.json, mcp.json, AGENTS.md) with the whole new content. base_hash is the hash get_profile gave you for it; null only for a file that doesn't exist yet. A write that causes an error is refused whole, and runtime, image and permission mode are for humans. Editing a profile changes no agent created from it. In profile.yaml, `secrets` is an `ENV: key` map (e.g. `secrets: { GH_TOKEN: acme-bot-token }`), and assigning a secret grants its value to that agent. Returns the new hash and the profile's issues.",
      writeProfileFileToolSchema,
      async (a, actor) => {
        try {
          return await d.profiles.writeFile(a.name, a.file, a.content, a.base_hash, actor);
        } catch (err) {
          // A stale hash is a 409 for humans; the agent is told which file to re-read.
          if (err instanceof ApiError && err.code === "changed_on_disk")
            throw new OrgRefusedError(
              `${a.file} changed since you read it; call get_profile again.`,
            );
          throw err;
        }
      },
    ),
    tool(
      "delete_profile",
      "Delete a profile: its folder and everything in it. Refused while any agent (archived ones too) may spawn it; the refusal names them. Agents created from it keep their own copy.",
      deleteProfileToolSchema,
      async ({ name }, actor) => {
        await d.profiles.remove(name.trim(), actor);
        return { name: name.trim(), deleted: true };
      },
    ),
    tool(
      "get_agent",
      "Read an agent: its identity and manager, its four config files (agent.yaml, settings.json, mcp.json, AGENTS.md) each with its hash (pass it back as base_hash to write_agent_file), its effective run settings with where each comes from (agent or factory), its secrets (each env name with its secret key and that secret's display name, null when no such secret exists yet), and the issues in its files. References, never secret or credential values.",
      getAgentToolSchema,
      async ({ target }) => {
        const { ref, mention, warning } = await d.agents.agentOf(target);
        const [a, { config: cfg, secrets: secretMap }, known] = await Promise.all([
          d.agents.summary(ref),
          d.config.getConfigAndSecrets(ref),
          d.secrets.list(),
        ]);
        // A key with no row (not created yet) has a null display name: the key is never echoed as a label.
        const labels = new Map(known.map((s) => [s.key, s.displayName]));
        const secrets = Object.entries(secretMap)
          .sort(([x], [y]) => x.localeCompare(y))
          .map(([env, key]) => ({ env, key, display_name: labels.get(key) ?? null }));
        const facing = await d.facing({ texts: [a.description] });
        return {
          handle: a.handle,
          mention,
          display_name: a.displayName,
          description: facing.render(a.description),
          kind: a.kind,
          reports_to: agentMentionOf(a.reportsTo),
          manage_org: a.manageOrg,
          status: a.status,
          archived: a.archivedAt !== null,
          files: cfg.files,
          effective: cfg.effective,
          secrets,
          issues: cfg.issues,
          ...warned(warning),
        };
      },
    ),
    tool(
      "create_agent",
      "Create a persistent agent from a profile, the way a human does in New agent: the profile's files are copied into the agent, so later profile edits don't reach it. reports_to is required: an agent or a person, as <@ref|handle>. Without credential it follows the factory default; without may_spawn it can't spawn. It never gets manage_org.",
      createAgentToolSchema,
      async (a, actor) => {
        const handle = a.handle.trim().replace(/^@/, "");
        const manager = await d.agents.managerHandleOf(a.reports_to);
        const mentionWarnings: string[] = [];
        await d.agents.create(
          {
            profile: a.profile.trim(),
            handle,
            displayName: a.display_name,
            description: a.description,
            reportsTo: manager.handle,
            ...(a.credential !== undefined ? { credential: a.credential.trim() } : {}),
            ...(a.projects ? { projects: a.projects } : {}),
            ...(a.may_spawn ? { maySpawn: a.may_spawn } : {}),
          },
          actor,
          mentionWarnings,
        );
        const mention = (await d.facing({ handles: [handle] })).mention(handle);
        return {
          handle,
          mention,
          status: "created",
          note: `${mention} is created and starts when it gets its first message.`,
          ...warned(manager.warning, ...mentionWarnings),
        };
      },
    ),
    tool(
      "update_agent",
      "Change an agent's display name, description or manager. A field you leave out is unchanged. Its configuration is changed with write_agent_file. The result's restart is a hint that a restart was requested, not a guarantee (an errored or hibernated agent does not restart).",
      updateAgentToolSchema,
      async (a, actor) => {
        const { ref, handle, mention, warning } = await d.agents.agentOf(a.target);
        const manager =
          a.reports_to !== undefined ? await d.agents.managerHandleOf(a.reports_to) : undefined;
        const before = await d.agents.summary(ref);
        const patch: PatchAgentBody = {
          ...(a.display_name !== undefined ? { displayName: a.display_name } : {}),
          ...(a.description !== undefined ? { description: a.description } : {}),
          ...(manager ? { reportsTo: manager.handle } : {}),
        };
        const mentionWarnings: string[] = [];
        const after = await d.agents.update(ref, patch, actor, mentionWarnings);
        const changed: string[] = [
          ...(after.displayName !== before.displayName ? ["display_name"] : []),
          ...(after.description !== before.description ? ["description"] : []),
          ...(after.reportsTo.handle !== before.reportsTo.handle ? ["reports_to"] : []),
        ];
        const restart = changed.length > 0 && !before.archivedAt && before.status !== "hibernated";
        return {
          handle,
          mention,
          changed,
          restart,
          ...warned(warning, manager?.warning, ...mentionWarnings),
        };
      },
    ),
    tool(
      "write_agent_file",
      "Replace one of an agent's config files (agent.yaml, settings.json, mcp.json, AGENTS.md) with the whole new content: the only way to change its configuration, may_spawn included. base_hash is the hash get_agent gave you for that file; null only for a file that doesn't exist yet. The file is validated first and a write with an error is refused whole; you can add deny and ask rules but not remove them, and the runtime is fixed. In agent.yaml, `secrets` is an `ENV: key` map (e.g. `secrets: { GH_TOKEN: acme-bot-token }`), and assigning a secret grants its value to that agent. Returns the new hash, the change lines and whether a restart (when idle) was requested.",
      writeAgentFileToolSchema,
      async (a, actor) => {
        const { ref, warning } = await d.agents.agentOf(a.target);
        const r = await d.config.save(
          ref,
          { [a.file]: { content: a.content, baseHash: a.base_hash } },
          actor,
        );
        return {
          hash: r.files[a.file].hash,
          changes: r.changes,
          restart: r.restartChecked,
          ...warned(warning),
        };
      },
    ),
    tool(
      "archive_agent",
      "Archive an agent (not yourself). Refused while it has reports; the refusal names them.",
      getAgentToolSchema,
      async ({ target }, actor) => {
        const { ref, mention, warning } = await d.agents.agentOf(target);
        const a = await d.agents.archive(ref, actor);
        return {
          handle: a.handle,
          mention,
          archived: true,
          ...warned(warning),
        };
      },
    ),
    tool(
      "unarchive_agent",
      "Unarchive an agent. Refused when its manager is archived, or when it can manage the org.",
      getAgentToolSchema,
      async ({ target }, actor) => {
        const { ref, mention, warning } = await d.agents.agentOf(target);
        const a = await d.agents.unarchive(ref, actor);
        return {
          handle: a.handle,
          mention,
          archived: false,
          ...warned(warning),
        };
      },
    ),
    tool(
      "list_library",
      "List the Library's skills. Narrow with query.",
      listLibraryToolSchema,
      async ({ query }) => {
        const groups = await d.library.skills();
        const skills = groups.flatMap((g) => {
          const source =
            g.kind === "host"
              ? "host"
              : g.kind === "source"
                ? g.source.kind
                : g.kind === "profile"
                  ? `profile:${g.profile}`
                  : g.kind === "kit"
                    ? `kit:${g.kit}`
                    : "unknown";
          const pin = g.kind === "source" ? shortPin(g.source.pin) : null;
          return g.skills
            .filter((s) => matches(query, s.name, s.description))
            .map((s) => ({
              name: s.name,
              description: s.description,
              source,
              ...(pin ? { pin } : {}),
              state: s.state,
            }));
        });
        const more = skills.length > LIBRARY_LIST_MAX;
        return {
          skills: skills.slice(0, LIBRARY_LIST_MAX),
          ...(more
            ? {
                more: true,
                note: `Showing the first ${LIBRARY_LIST_MAX} of a list; narrow query.`,
              }
            : {}),
        };
      },
    ),
    tool(
      "list_org_resources",
      "List the credentials (name, kind, and default: true on the factory default), secrets (display_name, key, and used_by: how many profiles and agents use it) and projects you can give an agent, by name. Never values or paths.",
      noArgs,
      async () => {
        const [credentials, secrets, projects] = await Promise.all([
          d.credentials.list(),
          d.secrets.list(),
          d.projects.list(),
        ]);
        const byDefault = d.defaultCredential();
        return {
          credentials: credentials.map((c) => ({
            name: c.name,
            kind: c.kind,
            ...(c.name === byDefault ? { default: true } : {}),
          })),
          secrets: secrets.map((s) => ({
            display_name: s.displayName,
            key: s.key,
            used_by: s.usedBy.profiles.length + s.usedBy.agents.length,
          })),
          projects: projects.map((p) => ({ name: p.name })),
        };
      },
    ),
  ];
}
