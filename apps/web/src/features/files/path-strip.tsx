import { Link } from "@tanstack/react-router";
import { ArrowLeft, Ellipsis } from "lucide-react";
import { Fragment } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { joinPath, nameOf, parentOf, segmentsOf, toSplat } from "@/features/files/paths";

const MAX_SEGMENTS = 3;
const linkClass = "underline-offset-4 hover:underline";

type CrumbData = { name: string; path: string };

function FolderLink({
  agentRef,
  path,
  children,
}: {
  agentRef: string;
  path: string;
  children: string;
}) {
  return (
    <Link
      to="/agents/$ref/files/$"
      params={{ ref: agentRef, _splat: toSplat(path) }}
      className={linkClass}
    >
      {children}
    </Link>
  );
}

/** The breadcrumb under the page header: Files, each ancestor a link, the current segment plain. */
export function PathStrip({
  agentRef,
  path,
  linkTarget,
  drill,
}: {
  agentRef: string;
  path: string;
  linkTarget?: string | undefined;
  drill: boolean;
}) {
  const segments = segmentsOf(path);
  const crumbs: CrumbData[] = segments.map((name, i) => ({
    name,
    path: joinPath(segments.slice(0, i + 1)),
  }));
  const current = crumbs.at(-1);
  const ancestors = crumbs.slice(0, -1);
  const collapsed = segments.length > MAX_SEGMENTS;
  const first = collapsed ? ancestors.slice(0, 1) : ancestors;
  const hidden = collapsed ? ancestors.slice(1, -1) : [];
  const last = collapsed ? ancestors.slice(-1) : [];
  const parent = parentOf(path);
  return (
    <div className="grid gap-1 border-b py-2 text-[0.8125rem] leading-[1.125rem]">
      <div className="flex min-h-6 flex-wrap items-center gap-x-1.5 gap-y-1">
        {drill && path !== "" && (
          <Button asChild variant="ghost" size="sm">
            <Link to="/agents/$ref/files/$" params={{ ref: agentRef, _splat: toSplat(parent) }}>
              <ArrowLeft aria-hidden="true" />
              {parent === "" ? "Files" : nameOf(parent)}
            </Link>
          </Button>
        )}
        <nav aria-label="Path" className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
          {current ? (
            <FolderLink agentRef={agentRef} path="">
              Files
            </FolderLink>
          ) : (
            <span aria-current="page">Files</span>
          )}
          {first.map((c) => (
            <Crumb key={c.path} agentRef={agentRef} crumb={c} />
          ))}
          {hidden.length > 0 && (
            <>
              <Separator />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" aria-label="More folders">
                    <Ellipsis aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {hidden.map((c) => (
                    <DropdownMenuItem key={c.path} asChild>
                      <Link
                        to="/agents/$ref/files/$"
                        params={{ ref: agentRef, _splat: toSplat(c.path) }}
                      >
                        {c.name}
                      </Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
          {last.map((c) => (
            <Crumb key={c.path} agentRef={agentRef} crumb={c} />
          ))}
          {current && (
            <>
              <Separator />
              <span aria-current="page" className="break-words font-medium">
                {current.name}
              </span>
            </>
          )}
        </nav>
      </div>
      {linkTarget !== undefined && (
        <p className="break-all font-mono text-xs text-muted-foreground">
          → <code>{linkTarget}</code>
        </p>
      )}
    </div>
  );
}

function Separator() {
  return (
    <span aria-hidden="true" className="text-muted-foreground">
      /
    </span>
  );
}

function Crumb({ agentRef, crumb }: { agentRef: string; crumb: CrumbData }) {
  return (
    <Fragment>
      <Separator />
      <FolderLink agentRef={agentRef} path={crumb.path}>
        {crumb.name}
      </FolderLink>
    </Fragment>
  );
}
