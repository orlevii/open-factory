import {
  type AnyEvent,
  type Envelope,
  isFactEnvelope,
  type SessionEvent,
} from "@open-factory/shared";
import type { EventStore } from "./event-store.ts";

/** One line of a session's digest: what the agent said, did, received or how a turn ended (spec §4.4). */
export type DigestEntry =
  | { seq: number; at: string; type: "text"; text: string }
  | {
      seq: number;
      at: string;
      type: "tool";
      callId: string;
      line: string;
      outcome: "ok" | "error" | "pending";
    }
  | { seq: number; at: string; type: "input"; line: string }
  | { seq: number; at: string; type: "turn"; line: string };

type ToolCallEvent = Extract<AnyEvent, { type: "tool_call" }>;

const TEXT_BYTES = 4096;
const TOOL_CHARS = 200;
const INPUT_CHARS = 120;
const PAGE = 200;
/** A call reads at most this many windows of PAGE events. */
const MAX_WINDOWS = 50;
const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: false });

/** The first `n` code points (never a split surrogate pair). */
function clip(s: string, n: number): string {
  const cps = Array.from(s);
  return cps.length > n ? cps.slice(0, n).join("") : s;
}

/** At most TEXT_BYTES of UTF-8, the `…` included, cut on a code point boundary. */
function capText(s: string): string {
  const bytes = enc.encode(s);
  if (bytes.length <= TEXT_BYTES) return s;
  let end = TEXT_BYTES - enc.encode("…").length;
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end--; // back off continuation bytes
  return `${dec.decode(bytes.subarray(0, end))}…`;
}

/** The recipient a factory `send_message` names, when it names one. */
function mcpRecipient(args: unknown): string | undefined {
  if (!args || typeof args !== "object" || !("to" in args)) return undefined;
  const to = (args as { to: unknown }).to;
  if (typeof to === "string") return to;
  if (Array.isArray(to) && to.every((x) => typeof x === "string")) return to.join(", ");
  return undefined;
}

/** A tool call as one line: its operation and target, newlines collapsed, at most 200 characters. */
export function toolLine(call: ToolCallEvent): string {
  const a = call.args;
  let line: string;
  switch (a.op) {
    case "shell":
      line = `shell: ${a.command}`;
      break;
    case "read":
      line = `read: ${a.path}`;
      break;
    case "edit": {
      const [first, ...rest] = a.files;
      line = `edit: ${first?.path ?? ""}${rest.length ? ` +${rest.length} more` : ""}`;
      break;
    }
    case "search":
      line = `search: "${a.pattern ?? ""}"${a.path ? ` in ${a.path}` : ""}`;
      break;
    case "web":
      line = `web: ${a.url ?? a.query ?? ""}`;
      break;
    case "subagent":
      line = `subagent: ${a.description ?? ""}`;
      break;
    case "mcp": {
      const to =
        a.server === "factory" && a.tool === "send_message" ? mcpRecipient(a.arguments) : undefined;
      line = `mcp: ${a.server}.${a.tool}${to ? ` → ${to}` : ""}`;
      break;
    }
    case "plan":
      line = `plan: ${a.steps.length} steps`;
      break;
    case "other":
      line = `other: ${call.name}`;
      break;
  }
  return clip(line.replace(/\r\n?|\n/g, " "), TOOL_CHARS);
}

/** An envelope as one input line; a fact (a factory notice about a subject) reads as a fact, not as speech. */
function inputLine(env: Envelope): string {
  if (isFactEnvelope(env))
    return `fact from ${env.from}: ${clip(`${env.about} ${env.fact}`, INPUT_CHARS)}`;
  return `${env.kind} from ${env.from}: ${clip(env.body, INPUT_CHARS)}`;
}

/**
 * The digest of a window of session events, oldest→newest in, newest→oldest out. Only the agent's own top-level
 * speech and tool calls (no subagent events), the input it received and its turn boundaries are entries.
 */
export function digest(events: SessionEvent[]): DigestEntry[] {
  const outcomes = new Map<string, boolean>();
  for (const { event } of events)
    if (event.type === "tool_result" && event.parentCallId === undefined)
      outcomes.set(event.callId, event.isError);

  const out: DigestEntry[] = [];
  for (const { seq, at, event } of events) {
    switch (event.type) {
      case "assistant_text":
        if (event.parentCallId === undefined)
          out.push({ seq, at, type: "text", text: capText(event.text) });
        break;
      case "tool_call": {
        if (event.parentCallId !== undefined) break;
        const isError = outcomes.get(event.callId);
        out.push({
          seq,
          at,
          type: "tool",
          callId: event.callId,
          line: toolLine(event),
          outcome: isError === undefined ? "pending" : isError ? "error" : "ok",
        });
        break;
      }
      case "message_in":
        for (const env of event.messages)
          out.push({ seq, at, type: "input", line: inputLine(env) });
        break;
      case "operator_input":
        out.push({
          seq,
          at,
          type: "input",
          line: `operator input: ${clip(event.text, INPUT_CHARS)}`,
        });
        break;
      case "turn_started":
        out.push({ seq, at, type: "turn", line: "turn started" });
        break;
      case "turn_end":
        out.push({
          seq,
          at,
          type: "turn",
          line: event.isError
            ? `turn ended (error: ${event.terminalReason ?? "unknown"})`
            : "turn ended",
        });
        break;
      default:
        break;
    }
  }
  return out.reverse();
}

/**
 * One page of the digest, newest first: walks back a page of events at a time until it has `limit` entries or reaches
 * the session's first event. `next` is the seq to pass as `before` for the older entries, when there are any.
 * Tool outcomes are resolved across pages: the window's own results first, then one `toolOutcomes` query for the
 * page's calls still without one (their result may sit on a newer page), so only a call that really has no
 * stored result shows `pending`.
 */
export async function readDigestPage(
  store: Pick<EventStore, "toolOutcomes"> & {
    page(
      agentId: string,
      q: { before?: number; limit: number },
    ): Promise<{
      events: SessionEvent[];
      from?: number;
      hasMore: { before: boolean; after: boolean };
    } | null>;
  },
  agentId: string,
  q: { before?: number; limit: number },
): Promise<{ entries: DigestEntry[]; next?: number }> {
  const all: DigestEntry[] = [];
  let oldest = 0; // the oldest seq read so far
  let cursor = q.before;
  let reached = false;
  for (let windows = 0; windows < MAX_WINDOWS; windows++) {
    const page = await store.page(agentId, { before: cursor, limit: PAGE });
    if (!page) {
      reached = true;
      break;
    }
    // Only the new window is digested (its own results settle its calls; older ones go through `resolveOutcomes`).
    for (const e of digest(page.events)) all.push(e);
    oldest = page.events[0]?.seq ?? oldest;
    if (!page.hasMore.before) {
      reached = true;
      break;
    }
    // An empty window (every row of it a kind the store never returns) still moves the cursor back, to where it began.
    cursor = page.events[0]?.seq ?? page.from ?? Math.max(1, (cursor ?? 0) - PAGE);
    if (all.length >= q.limit) break;
  }

  let entries = all.slice(0, q.limit);
  const edge = entries.at(-1)?.seq;
  // An event is never split: one cut by the limit is left whole for the next page (`next` re-reads it), and when it
  // is the only event on this page it comes back in full, past `limit`.
  if (all.length > entries.length && all[entries.length]?.seq === edge) {
    const whole = entries.filter((e) => e.seq !== edge);
    entries = whole.length ? whole : all.filter((e) => e.seq === edge);
  }
  await resolveOutcomes(store, agentId, entries, oldest);
  const more = all.length > entries.length || !reached;
  // With no entries yet the cap was hit mid-walk: `next` is the cursor the walk reached.
  const next = entries.length ? entries.at(-1)?.seq : cursor;
  return next !== undefined && more ? { entries, next } : { entries };
}

/** Settles the `pending` tool entries of a page from the results stored after the window's oldest event. */
async function resolveOutcomes(
  store: Pick<EventStore, "toolOutcomes">,
  agentId: string,
  entries: DigestEntry[],
  afterSeq: number,
): Promise<void> {
  const pending = entries.filter((e) => e.type === "tool" && e.outcome === "pending");
  if (!pending.length) return;
  const ids = pending.flatMap((e) => (e.type === "tool" ? [e.callId] : []));
  const found = await store.toolOutcomes(agentId, ids, afterSeq);
  for (const e of pending)
    if (e.type === "tool") {
      const isError = found.get(e.callId);
      if (isError !== undefined) e.outcome = isError ? "error" : "ok";
    }
}
