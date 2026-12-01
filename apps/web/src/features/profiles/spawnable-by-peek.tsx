import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { profileQueryOptions } from "./api";

const agents = (n: number) => `${n} ${n === 1 ? "agent" : "agents"}`;

/** The list's "may spawn it" (spec §13.5): a count that opens a peek of the agents whose `may_spawn` names the
 *  profile, archived ones marked. The list only carries the count; the names load when the peek opens. */
export function SpawnableByPeek({ name, count }: { name: string; count: number }) {
  const [open, setOpen] = useState(false);
  const { data, isError } = useQuery({ ...profileQueryOptions(name), enabled: open });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`${agents(count)} may spawn ${name}`}
          className="relative z-10 shrink-0 text-[0.8125rem] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {agents(count)}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        role="dialog"
        aria-label={`May spawn ${name}`}
        collisionPadding={8}
        className="w-64 text-[0.8125rem] leading-[1.125rem]"
      >
        <p className="font-medium">
          May spawn <span className="font-mono">{name}</span>
        </p>
        {data ? (
          <ul className="grid gap-1">
            {data.spawnableBy.map((a) => (
              <li key={a.ref} className="min-w-0 [overflow-wrap:anywhere]">
                <Link
                  to="/agents/$ref/chat"
                  params={{ ref: a.ref }}
                  className="font-mono underline-offset-4 hover:underline"
                >
                  @{a.handle}
                </Link>
                {a.archived && <span className="text-muted-foreground"> (archived)</span>}
              </li>
            ))}
          </ul>
        ) : isError ? (
          <p role="alert" className="text-muted-foreground">
            Couldn't load the agents.
          </p>
        ) : (
          <div className="grid gap-1.5" aria-hidden="true">
            {Array.from({ length: Math.min(count, 4) }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders with no identity
              <Skeleton key={i} className="h-4 w-24" />
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
