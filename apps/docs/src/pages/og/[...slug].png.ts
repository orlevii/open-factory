import { getCollection } from "astro:content";
import type { APIRoute, GetStaticPaths } from "astro";
import {
  authorNames,
  DEFAULT_META,
  DEFAULT_TITLE,
  formatDate,
  renderCard,
  sectionName,
} from "../../og/card";

// One card per published docs page and blog post, plus the default card used by the landing page and the blog index.
export const getStaticPaths: GetStaticPaths = async () => {
  const entries = await getCollection("docs", (e) => !e.data.draft);
  const pages = entries
    .filter((e) => e.id !== "index" && e.id !== "blog")
    .map((e) => {
      const isPost = e.id.startsWith("blog/");
      const meta = isPost
        ? [authorNames(e.data.authors ?? []), formatDate(e.data.date)].filter(Boolean).join(" · ")
        : (sectionName(e.id) ?? DEFAULT_META);
      return { params: { slug: e.id }, props: { title: e.data.title, meta } };
    });
  return [
    { params: { slug: "default" }, props: { title: DEFAULT_TITLE, meta: DEFAULT_META } },
    ...pages,
  ];
};

export const GET: APIRoute = async ({ props }) => {
  const png = await renderCard(props.title as string, props.meta as string);
  return new Response(png, { headers: { "Content-Type": "image/png" } });
};
