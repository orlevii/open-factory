import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { teamIdentity } from "./shell.ts";

const path = (absolute: string) => new URL(absolute).pathname;

/** The icon-independent part of the manifest, as the static file was. */
const BASE = {
  id: "/",
  description: "Your agents, their messages and your inbox.",
  start_url: "/",
  scope: "/",
  display: "standalone",
  background_color: "#15171A",
  theme_color: "#15171A",
};
const MONOCHROME = {
  src: "/icons/icon-monochrome-512.png",
  sizes: "512x512",
  type: "image/png",
  purpose: "monochrome",
};
const DEFAULT_ICONS = [
  { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
  { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
  { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  MONOCHROME,
];

/**
 * The web app manifest (spec §4.5): the installed app is named for the team and shows the team icon, else Brownie's
 * own. Public, and always revalidated, so a rename shows on the next load.
 */
export const manifestRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get("/manifest.webmanifest", async (_req, reply) => {
    const { name, iconUrl, maskableIconUrl } = teamIdentity(app);
    const icons =
      iconUrl && maskableIconUrl
        ? [
            { src: path(iconUrl), sizes: "256x256", type: "image/png", purpose: "any" },
            {
              src: path(maskableIconUrl),
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
            MONOCHROME,
          ]
        : DEFAULT_ICONS;
    reply.header("content-type", "application/manifest+json").header("cache-control", "no-cache");
    return { ...BASE, name, short_name: name, icons };
  });
};
