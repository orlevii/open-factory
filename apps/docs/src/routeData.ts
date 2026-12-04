import { defineRouteMiddleware } from "@astrojs/starlight/route-data";
import { cardSlug, cardUrl, DEFAULT_ALT } from "./og/card";
import { pageDescription, pageType } from "./og/meta";
import { isPostId, postToc } from "./og/toc";

type Tag = { tag: string; attrs?: Record<string, string | boolean | undefined> };

// Add the social card to every page's head, and set the description and og:type where Starlight's defaults are wrong.
// Starlight already sets og:title, og:url and twitter:card.
export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  // Long posts get an "On this page" column; short ones get none.
  if (isPostId(route.id)) route.toc = postToc(route.toc);

  const head = route.head as Tag[];
  const slug = cardSlug(route.id);
  const url = cardUrl(context.site ?? "https://orlevii.github.io", import.meta.env.BASE_URL, slug);
  const alt = slug === "default" ? DEFAULT_ALT : route.entry.data.title;

  const description = pageDescription(route.id, route.entry.data.excerpt);
  const type = pageType(route.id);
  for (const t of head) {
    if (t.tag !== "meta" || !t.attrs) continue;
    if (description && (t.attrs.name === "description" || t.attrs.property === "og:description")) {
      t.attrs.content = description;
    }
    if (t.attrs.property === "og:type") t.attrs.content = type;
  }

  head.push(
    { tag: "meta", attrs: { property: "og:image", content: url } },
    { tag: "meta", attrs: { property: "og:image:width", content: "1200" } },
    { tag: "meta", attrs: { property: "og:image:height", content: "630" } },
    { tag: "meta", attrs: { property: "og:image:alt", content: alt } },
    { tag: "meta", attrs: { name: "twitter:image", content: url } },
  );
});
