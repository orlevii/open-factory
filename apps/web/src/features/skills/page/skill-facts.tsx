import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { UntrustedProse } from "@/components/untrusted-text";
import { libraryQueryOptions, selectSkillRow, skillQueryOptions, sourceIdOf } from "@/lib/library";
import { count, pinLabel, sourceLabel } from "../format";
import { LINK } from "../helpers";
import { PinButton } from "../peeks/sections";
import { RowState, skillRowState } from "../row-state";

const MUTED = "text-[0.8125rem] leading-[1.125rem] text-muted-foreground";

type Source = NonNullable<
  ReturnType<typeof selectSkillRow> extends (d: never) => infer R ? R : never
>;

/** "Used by 3 agents · 2 profiles · 1 kit", zero parts dropped. */
function usedByLine(u: { agents: unknown[]; profiles: unknown[]; kits: unknown[] }): string {
  const parts = [
    ...(u.agents.length > 0 ? [count(u.agents.length, "agent")] : []),
    ...(u.profiles.length > 0 ? [count(u.profiles.length, "profile")] : []),
    ...(u.kits.length > 0 ? [count(u.kits.length, "kit")] : []),
  ];
  return parts.length === 0
    ? "No agents, profiles or kits use it."
    : `Used by ${parts.join(" · ")}`;
}

function SourceFrom({ id, source }: { id: string; source: Source["source"] }) {
  const navigate = useNavigate();
  const pin = source ? pinLabel(source) : undefined;
  return (
    <span>
      From{" "}
      <button
        type="button"
        className={`${LINK} text-left`}
        onClick={() =>
          void navigate({
            to: "/skills",
            // The arrival the Skills page reads (use-library-arrival); the router's state type has no `peek`.
            state: { peek: { kind: "source", id } } as unknown as Record<string, never>,
          })
        }
      >
        <UntrustedProse text={source ? sourceLabel(source) : "source"} />
      </button>
      {pin !== undefined && " · "}
      {source?.kind === "github" && source.pin ? (
        <PinButton sha={source.pin} />
      ) : (
        pin && <span>{pin}</span>
      )}
    </span>
  );
}

function From({ group, source }: { group: string; source: Source["source"] }) {
  if (group === "host") return <span>From the host's skills folder · Live</span>;
  if (group.startsWith("profile:")) {
    const name = group.slice("profile:".length);
    return (
      <span>
        From profile{" "}
        <Link to="/profiles/$name" params={{ name }} className={LINK}>
          <UntrustedProse text={name} />
        </Link>
      </span>
    );
  }
  if (group.startsWith("kit:")) {
    const name = group.slice("kit:".length);
    return (
      <span>
        From kit{" "}
        <Link to="/kits/$name" params={{ name }} className={LINK}>
          <UntrustedProse text={name} />
        </Link>
      </span>
    );
  }
  const id = sourceIdOf(group);
  if (id !== undefined) return <SourceFrom id={id} source={source} />;
  return <span>Not found anywhere</span>;
}

/** The skill's facts under the header: where it comes from, its state word, whether it runs code, who uses it.
 *  `compact` (a file view): below 40rem only the first line stays; the Overview keeps them all. */
export function SkillFacts({
  group,
  name,
  compact = false,
}: {
  group: string;
  name: string;
  compact?: boolean;
}) {
  const { data: cached } = useQuery({
    ...libraryQueryOptions,
    select: selectSkillRow(group, name),
  });
  const detail = useQuery(skillQueryOptions(group, name)).data;
  const row = detail ?? cached?.row;
  const state = row ? skillRowState(row.state, row.fetchAgain) : undefined;
  return (
    <div className={`space-y-0.5 ${compact ? "@max-[40rem]:[&>:not(:first-child)]:hidden" : ""}`}>
      <p className={MUTED}>
        <From group={group} source={cached?.source} />
      </p>
      {state && (
        <p className="flex items-center gap-2 text-[0.8125rem]">
          <RowState state={state} />
        </p>
      )}
      {detail && detail.hooks.length > 0 && (
        <p className="flex items-center gap-1.5 text-[0.8125rem]">
          <TriangleAlert aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
          Runs code ({count(detail.hooks.length, "hook")})
        </p>
      )}
      {detail && <p className={MUTED}>{usedByLine(detail.users)}</p>}
    </div>
  );
}
