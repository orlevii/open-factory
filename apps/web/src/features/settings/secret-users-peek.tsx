import type { SecretSummary } from "@open-factory/shared";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useRefOfHandle } from "@/features/principals/use-principal";
import { linkClass, monoClass } from "@/features/settings/shared";

type Users = SecretSummary["usedBy"];

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "3 kits · 2 profiles · 9 agents": the list's used-by text. Empty when nothing uses it. */
export const usedByText = (u: Users) =>
  [
    u.kits.length > 0 && plural(u.kits.length, "kit", "kits"),
    u.profiles.length > 0 && plural(u.profiles.length, "profile", "profiles"),
    u.agents.length > 0 && plural(u.agents.length, "agent", "agents"),
  ]
    .filter(Boolean)
    .join(" · ");

/** Kits, profiles, then agents (archived ones marked), as links. Past `limit` the rest wait behind Show all. */
export function SecretUsersList({ users, limit }: { users: Users; limit?: number }) {
  const refOf = useRefOfHandle();
  const [all, setAll] = useState(false);
  const items = [
    ...users.kits.map((name) => ({ id: `k:${name}`, name, kind: "kit" as const })),
    ...users.profiles.map((name) => ({ id: `p:${name}`, name, kind: "profile" as const })),
    ...users.agents.map((a) => ({
      id: `a:${a.handle}`,
      name: a.handle,
      kind: "agent" as const,
      ...a,
    })),
  ];
  const shown = all || limit === undefined ? items : items.slice(0, limit);
  const hidden = items.length - shown.length;
  return (
    <>
      <ul className="grid gap-1">
        {shown.map((it) => {
          const ref = it.kind === "agent" ? refOf(it.name) : undefined;
          return (
            <li key={it.id} className="min-w-0 [overflow-wrap:anywhere]">
              {it.kind === "kit" ? (
                <Link
                  to="/kits/$name"
                  params={{ name: it.name }}
                  className={`${monoClass} ${linkClass}`}
                >
                  {it.name}
                </Link>
              ) : it.kind === "profile" ? (
                <Link
                  to="/profiles/$name"
                  params={{ name: it.name }}
                  className={`${monoClass} ${linkClass}`}
                >
                  {it.name}
                </Link>
              ) : ref ? (
                <Link
                  to="/agents/$ref/chat"
                  params={{ ref }}
                  className={`${monoClass} ${linkClass}`}
                >
                  @{it.name}
                </Link>
              ) : (
                <span className={monoClass}>@{it.name}</span>
              )}
              {it.kind === "agent" && it.archived && (
                <span className="text-muted-foreground"> (archived)</span>
              )}
            </li>
          );
        })}
      </ul>
      {hidden > 0 && (
        <div>
          <Button type="button" variant="ghost" size="xs" onClick={() => setAll(true)}>
            Show all
          </Button>
        </div>
      )}
    </>
  );
}

/** The list's "used by" (spec §13.7): `3 kits · 2 profiles · 9 agents`, opening a peek of who uses the secret. */
export function SecretUsersPeek({ secret }: { secret: SecretSummary }) {
  const text = usedByText(secret.usedBy);
  if (!text) return <span className="text-muted-foreground">Not used</span>;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={`${text} use ${secret.displayName}`}
          className="shrink-0 text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {text}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        role="dialog"
        aria-label={`Used by ${secret.displayName}`}
        collisionPadding={8}
        className="w-64 text-[0.8125rem] leading-[1.125rem]"
      >
        <p className="font-medium">Used by</p>
        <SecretUsersList users={secret.usedBy} />
      </PopoverContent>
    </Popover>
  );
}
