import type { FileEntry, FolderListing as Listing } from "@open-factory/shared";
import { Link } from "@tanstack/react-router";
import { formatCount, formatModified, formatSize } from "@/features/files/format";
import { joinPath, nameOf, segmentsOf, toSplat } from "@/features/files/paths";

const kindLabel = (e: FileEntry): string => {
  if (e.kind === "broken") return "link, target missing";
  if (e.isLink) return `link to ${e.linkTarget ?? ""}`;
  return e.kind;
};

const details = (e: FileEntry, now: Date): string =>
  [
    e.kind === "file" && e.size !== undefined ? formatSize(e.size) : undefined,
    e.modifiedAt ? formatModified(e.modifiedAt, now) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");

export function FolderListing({
  agentRef,
  listing,
  now,
}: {
  agentRef: string;
  listing: Listing;
  now: Date;
}) {
  const label = `${nameOf(listing.path) || "Files"} contents`;
  if (listing.entries.length === 0 && listing.total === 0)
    return <p className="py-2 text-[0.8125rem] text-muted-foreground">This folder is empty.</p>;
  return (
    <div className="@container min-w-0">
      <ul aria-label={label} className="grid">
        {listing.entries.map((e) => (
          <li key={e.name}>
            <Link
              to="/agents/$ref/files/$"
              params={{
                ref: agentRef,
                _splat: toSplat(joinPath([...segmentsOf(listing.path), e.name])),
              }}
              data-path={joinPath([...segmentsOf(listing.path), e.name])}
              aria-label={`${e.name}, ${kindLabel(e)}`}
              className="of-row grid min-h-8 items-center gap-x-4 px-2 py-1 text-[0.8125rem] leading-[1.125rem] pointer-coarse:min-h-10 focus-visible:outline-2 focus-visible:outline-offset-[-2px] @min-[40rem]:grid-cols-[minmax(0,1fr)_6rem_10rem]"
            >
              <span className="break-words">{e.name}</span>
              <span className="text-muted-foreground tabular-nums @min-[40rem]:hidden">
                {details(e, now)}
              </span>
              <span className="hidden text-right text-muted-foreground tabular-nums @min-[40rem]:block">
                {e.kind === "file" && e.size !== undefined ? formatSize(e.size) : ""}
              </span>
              <span className="hidden text-muted-foreground tabular-nums @min-[40rem]:block">
                {e.modifiedAt ? formatModified(e.modifiedAt, now) : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {listing.total > listing.entries.length && (
        <p className="px-2 py-2 text-[0.8125rem] text-muted-foreground">
          Showing {formatCount(listing.entries.length)} of {formatCount(listing.total)} items. The
          rest aren't listed; open one by its address.
        </p>
      )}
    </div>
  );
}
