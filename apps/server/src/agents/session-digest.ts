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
  if (isFactEnvelope(env)) return `fact from ${env.from}: ${env.about} ${env.fact}`;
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
  store: Pick<EventStore, "page" | "toolOutcomes">,
  agentId: string,
  q: { before?: number; limit: number },
): Promise<{ entries: DigestEntry[]; next?: number }> {
  let events: SessionEvent[] = [];
  let all: DigestEntry[] = [];
  let cursor = q.before;
  let reached = false;
  for (;;) {
    const page = await store.page(agentId, { before: cursor, limit: PAGE });
    if (!page) {
      reached = true;
      break;
    }
    events = [...page.events, ...events];
    all = digest(events);
    if (!page.hasMore.before) {
      reached = true;
      break;
    }
    if (all.length >= q.limit) break;
    // An empty page (every row of it a type the digest never shows) still moves the cursor back.
    cursor = page.events[0]?.seq ?? Math.max(1, (cursor ?? 0) - PAGE);
  }

  let entries = all.slice(0, q.limit);
  const edge = entries.at(-1)?.seq;
  // An event whose entries are split by the cut is left whole for the next page, so `next` re-reads it.
  if (all.length > entries.length && all[entries.length]?.seq === edge) {
    const whole = entries.filter((e) => e.seq !== edge);
    if (whole.length) entries = whole;
  }
  await resolveOutcomes(store, agentId, entries, events[0]?.seq ?? 0);
  const cut = entries.at(-1)?.seq;
  const more = all.length > entries.length || !reached;
  return cut !== undefined && more ? { entries, next: cut } : { entries };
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
