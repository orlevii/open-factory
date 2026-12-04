import { defineRouteMiddleware } from "@astrojs/starlight/route-data";
import { cardSlug, cardUrl, DEFAULT_ALT } from "./og/card";

// Add the social card to every page's head. Starlight already sets og:title, og:url and twitter:card.
export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  const slug = cardSlug(route.id);
  const url = cardUrl(context.site ?? "https://orlevii.github.io", import.meta.env.BASE_URL, slug);
  const alt = slug === "default" ? DEFAULT_ALT : route.entry.data.title;
  route.head.push(
    { tag: "meta", attrs: { property: "og:image", content: url } },
    { tag: "meta", attrs: { property: "og:image:width", content: "1200" } },
    { tag: "meta", attrs: { property: "og:image:height", content: "630" } },
    { tag: "meta", attrs: { property: "og:image:alt", content: alt } },
    { tag: "meta", attrs: { name: "twitter:image", content: url } },
  );
});
