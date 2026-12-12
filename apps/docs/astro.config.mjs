import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";
import starlightBlog from "starlight-blog";
import starlightLlmsTxt from "starlight-llms-txt";
import { analyticsHead } from "./src/analytics.mjs";
import { authors } from "./src/authors.mjs";
import { SITE_DESCRIPTION } from "./src/og/meta.ts";

const items = (dir, slugs) => slugs.map((slug) => ({ slug: `${dir}/${slug}` }));

export default defineConfig({
  site: "https://orlevii.github.io",
  base: "/open-factory",
  integrations: [
    starlight({
      title: "Open Factory",
      description: SITE_DESCRIPTION,
      logo: {
        light: "../../brand/horizontal-color.svg",
        dark: "../../brand/horizontal-dark.svg",
        replacesTitle: true,
        alt: "Open Factory",
      },
      favicon: "/favicon.svg",
      head: analyticsHead(),
      social: [
        { icon: "github", label: "GitHub", href: "https://github.com/orlevii/open-factory" },
      ],
      editLink: { baseUrl: "https://github.com/orlevii/open-factory/edit/main/apps/docs/" },
      components: {
        PageTitle: "./src/components/PageTitle.astro",
        Footer: "./src/components/Footer.astro",
      },
      routeMiddleware: "./src/routeData.ts",
      plugins: [
        starlightBlog({
          postCount: 20,
          metrics: { readingTime: true },
          authors,
        }),
        starlightLlmsTxt(),
      ],
      customCss: [
        "@fontsource-variable/geist",
        "@fontsource-variable/archivo",
        "@fontsource-variable/geist-mono",
        "./src/styles/brand.css",
        "./src/styles/blog.css",
      ],
      sidebar: [
        {
          label: "Getting started",
          items: items("getting-started", ["introduction", "quickstart"]),
        },
        {
          label: "Concepts",
          items: items("concepts", [
            "chief-of-staff",
            "agents",
            "reporting-line",
            "sessions-and-messages",
            "form-requests",
            "spawning",
            "branches",
            "profiles",
            "kits",
            "tasks",
            "schedules",
          ]),
        },
        {
          label: "Compare",
          items: items("compare", [
            "alternatives",
            "paperclip",
            "multica",
            "claude-code-agent-teams",
          ]),
        },
        {
          label: "Self-hosting",
          items: items("self-hosting", [
            "overview",
            "installation",
            "configuration",
            "run-an-agent",
            "docker-runtime",
            "agent-listener",
            "local-runtime",
            "codex",
            "rate-limits-crashes-and-restarts",
            "profiles",
            "kits",
            "secrets",
            "agent-configuration",
            "spawning",
            "browser",
            "docker-inside",
            "running-on-a-server",
            "releases",
            "cli",
            "limitations",
          ]),
        },
        {
          label: "Contributing",
          items: items("contributing", ["contributing", "development", "screenshots", "blog"]),
        },
      ],
    }),
  ],
});
