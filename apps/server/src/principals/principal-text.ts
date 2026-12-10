import {
  agentMentionOf,
  applyMentions,
  type MentionLookup,
  type MentionPrincipal,
  plainMentionWarning,
  renderMentions,
  scanMentions,
  unknownRefError,
} from "@open-factory/shared/mentions";
import { ApiError, FieldError } from "../errors.ts";
import { principalsByHandles, principalsByRefs, type Tx } from "./principal-store.ts";
import type { Viewer } from "./viewer.ts";

/** What a human sees on the field that holds an unknown mention. At most 40 characters (the I4 form rule). */
export const UNKNOWN_MENTION_FIELD_MESSAGE = "This mention doesn't match anyone";

/**
 * A mention-holding field names a ref nobody has. For an agent it is a tool error (its message is the sentences that say
 * what to do), and nothing is written.
 */
export class UnknownMentionsError extends ApiError {
  constructor(readonly refs: string[]) {
    super(400, "unknown_mention", refs.map(unknownRefError).join("\n"));
    this.name = "UnknownMentionsError";
  }
}

/**
 * Spec §4.3: scan the text, make one query by ref (the tokens) and one by handle (the plain names and the token names),
 * then rewrite every mention to `<@ref>`. Only an agent's plain `@handle` resolves; a human's stays text. An unknown ref
 * throws. Warnings are the plain-mention sentences. Pass the transaction the write runs in. Only principals the writer
 * (`viewer`) may see resolve: a hidden Chief of Staff's ref is unknown (vis §5).
 */
export async function resolveText(
  tx: Tx,
  text: string,
  writer: "agent" | "human",
  viewer: Viewer,
): Promise<{ text: string; refs: string[]; warnings: string[] }> {
  const scan = scanMentions(text);
  if (!scan.tokens.length && !scan.plain.length) return { text, refs: [], warnings: [] };
  const resolvePlain = writer === "agent";
  const handles = new Set(scan.tokens.map((t) => t.name));
  if (resolvePlain) for (const p of scan.plain) handles.add(p.name);
  const [byRef, byHandle] = await Promise.all([
    principalsByRefs(tx, [...new Set(scan.tokens.map((t) => t.ref))], viewer),
    principalsByHandles(tx, [...handles], viewer),
  ]);
  const lookup: MentionLookup = { byRef, byHandle };
  const applied = applyMentions(text, scan, lookup, { resolvePlain });
  if (applied.unknownRefs.length) throw new UnknownMentionsError(applied.unknownRefs);
  return {
    text: applied.text,
    refs: applied.refs,
    warnings: [...new Set(applied.warnings.map(plainMentionWarning))],
  };
}

/**
 * `resolveText` for a named field: a human's unknown mention is a 400 on that field (`unknown_mention`), an agent's throws
 * `UnknownMentionsError`. Warnings are pushed onto `warnings`, deduplicated by the caller's result.
 */
export async function resolveField(
  tx: Tx,
  text: string,
  writer: "agent" | "human",
  field: string,
  viewer: Viewer,
  warnings?: string[],
): Promise<{ text: string; refs: string[] }> {
  try {
    const r = await resolveText(tx, text, writer, viewer);
    if (warnings) for (const w of r.warnings) if (!warnings.includes(w)) warnings.push(w);
    return { text: r.text, refs: r.refs };
  } catch (e) {
    if (e instanceof UnknownMentionsError && writer === "human")
      throw new FieldError(field, UNKNOWN_MENTION_FIELD_MESSAGE, "unknown_mention");
    throw e;
  }
}

/**
 * For rendering to `viewer`: one query for every ref in the texts. An unknown ref gives `undefined`; a Chief of Staff
 * the viewer can't see gives its owner label, and a deleted branch its shown label, which render bare (vis §5.1).
 */
export async function mentionLookupFor(
  tx: Tx,
  texts: readonly string[],
  viewer: Viewer,
): Promise<(ref: string) => MentionPrincipal | undefined> {
  const refs = new Set<string>();
  for (const t of texts) for (const tok of scanMentions(t).tokens) refs.add(tok.ref);
  const byRef = await principalsByRefs(tx, [...refs], viewer, { redacted: true });
  return (ref) => {
    const p = byRef.get(ref);
    if (!p) return undefined;
    if ("private" in p) return { ref: p.ref, label: p.private.ownerLabel };
    // B3 §8.5: a deleted branch renders bare, as its stored name marked deleted (never its `~<ref>` handle).
    return p.deleted ? { ref: p.ref, label: p.handle } : p;
  };
}

/** What a tool result needs to show principals to an agent: mentions for handles, and stored text with its mentions rendered. */
export type AgentFacing = {
  /** The `<@ref|handle>` mention of a handle (bare or with `@`); `@handle` when no principal holds it (`@factory`). */
  mention(handle: string): string;
  /** Stored text with every `<@ref>` rendered as `<@ref|handle>`. */
  render(text: string): string;
};

/** One query by handle and one by ref, for a tool result shown to `viewer` (spec §4.4). */
export async function agentFacing(
  tx: Tx,
  want: { handles?: readonly string[]; texts?: readonly string[] },
  viewer: Viewer,
): Promise<AgentFacing> {
  const bare = (h: string) => h.replace(/^@/, "");
  const [byHandle, lookup] = await Promise.all([
    principalsByHandles(tx, [...new Set((want.handles ?? []).map(bare))], viewer),
    mentionLookupFor(tx, want.texts ?? [], viewer),
  ]);
  return {
    mention: (h) => {
      const p = byHandle.get(bare(h));
      return p ? agentMentionOf(p) : `@${bare(h)}`;
    },
    render: (text) => renderMentions(text, lookup, "agent"),
  };
}
