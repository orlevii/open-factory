import { schema } from "@open-factory/db";
import { normaliseRef, RESERVED_HANDLES } from "@open-factory/shared";
import { plainMentionWarning } from "@open-factory/shared/mentions";
import { eq } from "drizzle-orm";
import {
  type AgentRecord,
  agentRecords,
  type Principal,
  principalsByHandles,
  principalsByRefs,
  type Tx,
} from "./principal-store.ts";
import type { Viewer } from "./viewer.ts";

/** `@humans` was an address for every person; people are addressed by handle now (spec §4.5). */
export const HUMANS_SEND_REFUSAL =
  "`@humans` isn't a handle. Message people by handle; list_peers lists them.";

export type ArgResolution =
  | { kind: "principal"; p: Principal; warning?: string }
  | { kind: "reserved"; name: string }
  | { kind: "channel"; name: string }
  | { kind: "unknown_ref"; ref: string }
  | { kind: "none"; name: string };

const RESERVED: readonly string[] = RESERVED_HANDLES;
/** A full mention: its name may be a ref in any case, or a handle written in a ref's place; the label is ignored. */
const MENTION = /^<@([0-9A-Za-z][0-9A-Za-z-]*)(?:\|[^<>\n]*)?>$/;

type Parsed =
  | { kind: "channel"; name: string }
  | { kind: "mention"; name: string; ref: string | undefined; written: string }
  | { kind: "plain"; raw: string; ref: string | undefined; name: string };

function parse(raw: string): Parsed {
  if (raw.startsWith("#")) return { kind: "channel", name: raw };
  const mention = MENTION.exec(raw);
  if (mention) {
    const x = mention[1] as string;
    return { kind: "mention", name: x.toLowerCase(), ref: normaliseRef(x), written: raw };
  }
  return {
    kind: "plain",
    raw,
    ref: normaliseRef(raw),
    name: raw.startsWith("@") ? raw.slice(1) : raw,
  };
}

/**
 * Resolves principal arguments with one lookup by ref and one by handle. Accepts `<@ref|…>`, `<@ref>`, a bare ref,
 * `@handle` or `handle`. A plain handle resolves with a warning; only a full mention whose ref is unknown is `unknown_ref`.
 * Archived and ended agents resolve (callers refuse them). Only principals `viewer` may see resolve: a hidden Chief of
 * Staff is unknown (vis §5), never redacted.
 */
export async function resolveArgs(
  tx: Tx,
  raws: readonly string[],
  viewer: Viewer,
): Promise<ArgResolution[]> {
  const parsed = raws.map((r) => parse(r.trim()));
  const refs = new Set<string>();
  const handles = new Set<string>();
  for (const p of parsed) {
    if (p.kind === "channel") continue;
    if (p.ref) refs.add(p.ref);
    if (p.kind === "mention") handles.add(p.name);
    else if (!RESERVED.includes(p.name)) handles.add(p.name);
  }
  const [byRef, byHandle] = await Promise.all([
    principalsByRefs(tx, [...refs], viewer),
    principalsByHandles(tx, [...handles], viewer),
  ]);
  const warn = (written: string, p: Principal) =>
    plainMentionWarning({ written, ref: p.ref, handle: p.handle });
  return parsed.map((p): ArgResolution => {
    if (p.kind === "channel") return { kind: "channel", name: p.name };
    const known = p.ref ? byRef.get(p.ref) : undefined;
    if (p.kind === "mention") {
      if (known) return { kind: "principal", p: known };
      const asHandle = byHandle.get(p.name);
      if (asHandle) return { kind: "principal", p: asHandle, warning: warn(p.written, asHandle) };
      return { kind: "unknown_ref", ref: p.ref ?? p.name };
    }
    if (known) return { kind: "principal", p: known };
    if (RESERVED.includes(p.name)) return { kind: "reserved", name: p.name };
    const hit = byHandle.get(p.name);
    if (hit) return { kind: "principal", p: hit, warning: warn(`@${p.name}`, hit) };
    return { kind: "none", name: p.name };
  });
}

export const resolveArg = async (tx: Tx, raw: string, viewer: Viewer): Promise<ArgResolution> =>
  (await resolveArgs(tx, [raw], viewer))[0] as ArgResolution;

export type AgentArg =
  | { kind: "agent"; row: AgentRecord; ref: string; handle: string; warning?: string }
  | { kind: "unknown_ref"; ref: string }
  /** Not an agent: unknown, a person, reserved or a channel. `name` is the resolved handle, else the argument without its `@`. */
  | { kind: "not_agent"; name: string };

/** `resolveArg` for a tool that names an agent: the agent's row (by id, fresh), or why it isn't one. */
export async function resolveAgentArg(tx: Tx, raw: string, viewer: Viewer): Promise<AgentArg> {
  const r = await resolveArg(tx, raw, viewer);
  if (r.kind === "unknown_ref") return r;
  if (r.kind === "principal" && r.p.kind === "agent") {
    const [row] = await agentRecords(tx, viewer, eq(schema.agents.id, r.p.id));
    if (row)
      return {
        kind: "agent",
        row,
        ref: r.p.ref,
        handle: r.p.handle,
        ...(r.warning ? { warning: r.warning } : {}),
      };
  }
  return {
    kind: "not_agent",
    name: r.kind === "principal" ? r.p.handle : raw.trim().replace(/^@/, ""),
  };
}
