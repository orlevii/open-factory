import type { FolderListing as Listing } from "@open-factory/shared";

export function FolderListing({ listing }: { listing: Listing }) {
  return (
    <ul>
      {listing.entries.map((e) => (
        <li key={e.name}>{e.name}</li>
      ))}
    </ul>
  );
}
