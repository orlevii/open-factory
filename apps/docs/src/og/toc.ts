// Which blog posts get an "On this page" column. Pure, so it can be tested without Astro.

export type TocItem = { depth: number; slug: string; text: string; children: TocItem[] };

/** A post shows a table of contents only if it has at least this many h2 headings. h3s are listed but do not count. */
export const MIN_H2_FOR_TOC = 3;

/**
 * Starlight's ToC for a blog post, or undefined when the post is too short for one.
 * Starlight adds a first "Overview" item for the page title; the post title is already on screen, so it is dropped.
 */
export function postToc<T extends { items: TocItem[] }>(toc: T | undefined): T | undefined {
  if (!toc) return undefined;
  const items = toc.items.filter((i) => i.slug !== "_top");
  const h2 = items.filter((i) => i.depth === 2).length;
  return h2 >= MIN_H2_FOR_TOC ? { ...toc, items } : undefined;
}

/** True for a post page (`blog/<slug>`), false for the index, pagination, tag and author pages. */
export function isPostId(id: string): boolean {
  return (
    id.startsWith("blog/") &&
    !id.startsWith("blog/tags/") &&
    !id.startsWith("blog/authors/") &&
    !/^blog\/\d+$/.test(id)
  );
}
