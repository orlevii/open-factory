// Social cards (Open Graph images), 1200x630. Generated at build by src/pages/og/[...slug].png.ts, never committed.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Resvg } from "@resvg/resvg-js";
import satori from "satori";
import logoSvg from "../../../../brand/horizontal-color.svg?raw";
import { authors } from "../authors.mjs";

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

// Copy lives here, in one place.
export const DEFAULT_TITLE = "Open Factory";
export const DEFAULT_META = "A team of AI agents that talk to each other, and to you.";
export const DEFAULT_ALT = "Open Factory: a team of AI agents that talk to each other, and to you.";

const GROUND = "#F1F6FF";
const INK = "#061431";
const BAND = "#122D62";
const MUTED = "#4D5B75";

const SECTIONS: Record<string, string> = {
  "getting-started": "Getting started",
  concepts: "Concepts",
  compare: "Compare",
  "self-hosting": "Self-hosting",
  contributing: "Contributing",
};

/** "Concepts" for `concepts/agents`; undefined for pages outside a section. */
export function sectionName(id: string): string | undefined {
  return SECTIONS[id.split("/")[0] ?? ""];
}

/** "Or Levi, Open Factory CMO"; unknown keys are shown as written. */
export function authorNames(keys: readonly string[]): string {
  return keys.map((k) => (authors as Record<string, { name: string }>)[k]?.name ?? k).join(", ");
}

/** "Dec 3, 2026", in UTC so the build machine's time zone never moves the day. */
export function formatDate(date: Date): string {
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** The page id that owns a card, or "default" for the landing page, the blog index and anything outside a section. */
export function cardSlug(id: string): string {
  return id === "index" || id === "blog" || id === "" ? "default" : id;
}

/** Absolute URL of a card: `https://host/<base>/og/<slug>.png`. */
export function cardUrl(site: string | URL, base: string, slug: string): string {
  const origin = new URL(site).origin;
  const prefix = base.replace(/\/+$/, "");
  return `${origin}${prefix}/og/${slug}.png`;
}

const require = createRequire(import.meta.url);
const font = (pkg: string, file: string) => readFileSync(require.resolve(`${pkg}/files/${file}`));

let assets:
  | { fonts: { name: string; data: Buffer; weight: 500 | 700; style: "normal" }[]; logo: string }
  | undefined;
function load() {
  if (assets) return assets;
  assets = {
    fonts: [
      {
        name: "Archivo",
        data: font("@fontsource/archivo", "archivo-latin-700-normal.woff"),
        weight: 700,
        style: "normal",
      },
      {
        name: "Geist",
        data: font("@fontsource/geist-sans", "geist-sans-latin-500-normal.woff"),
        weight: 500,
        style: "normal",
      },
    ],
    logo: `data:image/svg+xml;base64,${Buffer.from(logoSvg).toString("base64")}`,
  };
  return assets;
}

// The logo's viewBox is 876.28 x 158.58; at 44px tall it is about 243px wide.
const LOGO_HEIGHT = 44;
const LOGO_WIDTH = Math.round((LOGO_HEIGHT * 876.28) / 158.58);

type Node = { type: string; props: Record<string, unknown> };
const el = (
  type: string,
  style: Record<string, unknown>,
  children?: unknown,
  extra: Record<string, unknown> = {},
): Node => ({
  type,
  props: { style, children, ...extra },
});

/** The card as a satori element tree. */
export function cardTree(title: string, meta: string): Node {
  const { logo } = load();
  // The 80px margin is the inner box's offset from every edge, so the layout does not depend on box-sizing.
  const inner = el(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-between",
      position: "absolute",
      top: 80,
      left: 80,
      right: 80,
      bottom: 80,
    },
    [
      el("img", { height: LOGO_HEIGHT, width: LOGO_WIDTH }, undefined, {
        src: logo,
        width: LOGO_WIDTH,
        height: LOGO_HEIGHT,
      }),
      el("div", { display: "flex", flexDirection: "column" }, [
        el(
          "div",
          {
            fontFamily: "Archivo",
            fontWeight: 700,
            fontSize: 68,
            lineHeight: 1.1,
            color: INK,
            lineClamp: 3,
            textOverflow: "ellipsis",
          },
          title,
        ),
        el(
          "div",
          { fontFamily: "Geist", fontWeight: 500, fontSize: 28, color: MUTED, marginTop: 28 },
          meta,
        ),
      ]),
    ],
  );
  const bar = el(
    "div",
    {
      position: "absolute",
      left: 0,
      bottom: 0,
      width: CARD_WIDTH,
      height: 6,
      backgroundColor: BAND,
    },
    "",
  );
  return el(
    "div",
    {
      display: "flex",
      position: "relative",
      width: CARD_WIDTH,
      height: CARD_HEIGHT,
      backgroundColor: GROUND,
    },
    [inner, bar],
  );
}

/** Render a card to PNG bytes. */
export async function renderCard(title: string, meta: string): Promise<Uint8Array> {
  const svg = await satori(cardTree(title, meta) as never, {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    fonts: load().fonts,
  });
  return new Resvg(svg, { fitTo: { mode: "width", value: CARD_WIDTH } }).render().asPng();
}
