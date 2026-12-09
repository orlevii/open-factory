import {
  type AccessCapability,
  BROWSER_TURNED_ON,
  capabilityHeading,
  DOCKER_TURNED_ON,
} from "@open-factory/shared";
import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { InlineMentions } from "@/components/mention/inline-mentions";
import { Mention } from "@/components/mention/mention";
import { usePrincipal } from "@/features/principals/use-principal";
import { useSelfRef } from "@/lib/session";
import { formatBy } from "./format-by";
import { ShowAll } from "./message-block";

/** More lines than this get a Show all: the clamp itself is CSS, so nothing is measured in JS. */
const SHOWN = 2;

/** Who made the change, as the access-request card's resolver line names them: a person by display name in plain text
 *  ("you" for the viewer, "the factory" for no one), never a chip or a handle; an agent as its Mention chip. What names
 *  no principal, or one not known yet, reads as it does elsewhere. */
function ByName({ by }: { by: string }) {
  const b = formatBy(by);
  const found = usePrincipal(b.kind === "mention" ? b.ref : "");
  const self = useSelfRef();
  if (b.kind === "ttl") return "the factory";
  if (b.kind === "mention" && b.ref === self) return "you";
  if (b.kind === "mention" && found.status === "found")
    return found.principal.kind === "agent" ? (
      <Mention principalRef={b.ref} />
    ) : (
      found.principal.name
    );
  return <InlineMentions text={by} />;
}

/** The access grant a change list turned on (its capability), or null: the Browser's and Docker inside's own lines. */
const GRANT_LINES = new Map<string, AccessCapability>([
  [BROWSER_TURNED_ON, "browser"],
  [DOCKER_TURNED_ON, "docker"],
]);
function grantOf(changes: string[]): AccessCapability | null {
  for (const c of changes) {
    const cap = GRANT_LINES.get(c);
    if (cap) return cap;
  }
  return null;
}

/**
 * "Configuration changed by Dana Lee · 3 changes" (I2 §7.3; a person by name, an agent as a chip, #357): the change
 * lines are the secret-safe ones the server wrote (names and kinds, never an env, MCP or header value). The list is two muted lines until Show all, whatever the
 * width, and breaks anywhere so one long name can't widen the row. Only the clamp class toggles.
 *
 * An approved access request (`requestedBy`, spec §5.6) that turned the Browser or Docker inside on reads on one line:
 * "Turned on Docker inside · by Dana Lee, requested by @dev": the person by display name in plain text, the requester
 * as a Mention.
 */
export function ConfigChangedLine({
  by,
  changes,
  requestedBy,
  rowProps,
}: {
  by: string;
  changes: string[];
  requestedBy?: string;
  rowProps?: Record<string, unknown>;
}) {
  const [all, setAll] = useState(false);
  const n = changes.length;
  const clamped = !all && n > SHOWN;
  const grant = requestedBy === undefined ? null : grantOf(changes);
  if (requestedBy !== undefined && grant !== null)
    return (
      <div {...rowProps} className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
        <p className="flex items-center gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0">
          <SlidersHorizontal aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            Turned on {capabilityHeading(grant)} · by <ByName by={by} />, requested by{" "}
            <Mention principalRef={requestedBy} />
          </span>
        </p>
      </div>
    );
  return (
    <div {...rowProps} className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
      <p className="flex items-center gap-1.5 [&_svg]:size-3.5 [&_svg]:shrink-0">
        <SlidersHorizontal aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          Configuration changed by <ByName by={by} /> · {n} {n === 1 ? "change" : "changes"}
        </span>
      </p>
      {n > 0 && (
        <ul
          data-changes
          className={`pl-5 [overflow-wrap:anywhere] ${clamped ? "line-clamp-2" : ""}`}
        >
          {changes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      {clamped && (
        <div className="pl-5">
          <ShowAll onShow={() => setAll(true)} />
        </div>
      )}
    </div>
  );
}
