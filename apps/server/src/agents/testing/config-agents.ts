import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type Db, schema } from "@brownie/db";
import { seedTestPrincipal, testManagerUserId } from "../../test/principals.ts";
import { agentConfigDir } from "../../workspace/paths.ts";

/**
 * An agent row and its `config/agent.yaml` under `brownieHome`, for tests of what reads agent config files. Given a
 * `reportsTo` (its spawner) or terminated, the agent is a spawned one.
 */
export async function seedConfigAgent(
  db: Db,
  brownieHome: string,
  a: {
    handle: string;
    /** The agent.yaml text (default `harness: claude\nruntime: local`); `null` writes no file. */
    yaml?: string | null;
    archived?: boolean;
    terminated?: boolean;
    kind?: "persistent" | "ephemeral" | "session";
    reportsTo?: string;
  },
): Promise<{ id: string; ref: string; handle: string }> {
  const id = randomUUID();
  const { ref } = await seedTestPrincipal(db, "agent", a.handle, id);
  const kind = a.kind ?? (a.terminated || a.reportsTo ? "ephemeral" : "persistent");
  await db.insert(schema.agents).values({
    id,
    displayName: a.handle,
    kind,
    reportsTo: a.reportsTo ?? (await testManagerUserId(db)),
    startedBy: kind === "session" ? await testManagerUserId(db) : null,
    archivedAt: a.archived ? new Date() : null,
    terminatedAt: a.terminated ? new Date() : null,
  });
  const yaml = a.yaml === undefined ? "harness: claude\nruntime: local\n" : a.yaml;
  const dir = agentConfigDir(brownieHome, ref);
  mkdirSync(dir, { recursive: true });
  if (yaml !== null) writeFileSync(path.join(dir, "agent.yaml"), yaml);
  return { id, ref, handle: a.handle };
}
