import { useQuery } from "@tanstack/react-query";
import { Link, type LinkOptions, type LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { libraryGroupOf, libraryQueryOptions } from "@/lib/library";

/** Where a skill (or a path inside it) lives in the app. The router encodes each param once. */
export function skillHref(group: string, name: string, path = ""): LinkOptions {
  return { to: "/skills/$group/$name/$", params: { group, name, _splat: path } };
}

export function SkillLink({
  group,
  name,
  path,
  className,
  isolate = false,
  children,
  ...rest
}: {
  group: string;
  name: string;
  path?: string;
  className?: string;
  /** The link sits inside a row that selects, toggles or handles keys: a click or key on it then only follows the
   *  link. Off by default, because a Skills list row is itself a SkillLink whose keys (`j`/`k`) the list handles. */
  isolate?: boolean;
  children: ReactNode;
} & Omit<LinkProps, "to" | "params">) {
  return (
    <Link
      {...rest}
      {...skillHref(group, name, path)}
      className={className}
      onClick={(e) => {
        if (isolate) e.stopPropagation();
      }}
      onKeyDown={(e) => {
        if (isolate) e.stopPropagation();
      }}
    >
      {children}
    </Link>
  );
}

/** A Library skill by name only. Waits on the cached Library list; plain text until it resolves. */
export function LibrarySkillLink({
  name,
  className,
  isolate,
  children,
}: {
  name: string;
  className?: string;
  isolate?: boolean;
  children?: ReactNode;
}) {
  const group = useQuery({
    ...libraryQueryOptions,
    select: (data) => libraryGroupOf(data, name),
  }).data;
  if (group === undefined) return <>{children ?? name}</>;
  return (
    <SkillLink
      group={group}
      name={name}
      {...(className ? { className } : {})}
      {...(isolate ? { isolate } : {})}
    >
      {children ?? name}
    </SkillLink>
  );
}
