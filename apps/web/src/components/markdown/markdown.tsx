import { Link, type LinkOptions } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { memo, type ReactNode, useId, useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { inAppPath } from "@/lib/in-app-path";
import { useSignedUrl } from "@/lib/signed-url";
import { InAppLink } from "../in-app-link";
import { onCopyMentions } from "../mention/copy-mentions";
import { InsideLinkContext, MarkdownMention } from "../mention/mention";
import { remarkMentions } from "../mention/remark-mentions";
import { visibleControls } from "../untrusted-text";
import { CodeBlock, PlainCode } from "./code-block";
import { type HiddenCount, remarkHide } from "./hidden";
import { MermaidBlock } from "./mermaid-block";

/** The bit of a hast node the image rewrite reads (react-markdown's tree, without importing hast). */
type HastNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  value?: string;
};

const IMAGE_ALT_MAX = 80;
const SCHEME = /^[a-z][a-z\d+.-]*:/i;
const SAFE_SCHEME = /^(?:https?|mailto):/i;

/** A link worth an `<a>`: http(s), mailto, or a path or fragment in the app. Not an empty href (the
 *  sanitizer's answer to `javascript:`), another scheme, or a protocol-relative `//host` (another
 *  site, opened in this tab). */
function safeHref(href: unknown): href is string {
  if (typeof href !== "string") return false;
  const h = href.trim();
  if (!h || h.startsWith("//")) return false;
  return SCHEME.test(h) ? SAFE_SCHEME.test(h) : true;
}
const HTTP = /^https?:\/\//i;

export type MarkdownLinks = {
  /** A relative link: the in-app target, or null to render it as inert text. */
  link(href: string): LinkOptions | null;
  /** A relative image: the same-origin `/api/…` path to load (the browser gets it as a signed link), or null to keep
   *  it a link/text. */
  image(src: string): string | null;
};

/** A path in the document's own tree (not `#frag`, a scheme, or `//host`): `links` decides what it is. */
const isRelative = (href: string): boolean => {
  const h = href.trim();
  return !!h && !h.startsWith("#") && !h.startsWith("//") && !SCHEME.test(h);
};

/** "Image: <alt>", the alt cut to 80 characters, else the source's host (U3 §9.3). */
function imageLabel(alt: string, src: string): string {
  const a = alt.trim();
  if (a) return `Image: ${a.length > IMAGE_ALT_MAX ? `${a.slice(0, IMAGE_ALT_MAX - 1)}…` : a}`;
  try {
    return `Image: ${new URL(src).host}`;
  } catch {
    return "Image";
  }
}

/** Nothing loads from arbitrary hosts (U3 §9.3): every `img` becomes a link to its source reading
 *  "Image: <alt>", or plain text when it is already inside a link or its source isn't http(s).
 *  A rehype step, so the result goes through the same `a` renderer and URL sanitizing as any link. */
function imagesAsLinks(links?: MarkdownLinks) {
  const walk = (node: HastNode, inLink: boolean) => {
    const children = node.children;
    if (!children) return;
    for (const [i, child] of children.entries()) {
      if (child.type !== "element") continue;
      if (child.tagName === "img") {
        const src = typeof child.properties?.src === "string" ? child.properties.src : "";
        const alt = typeof child.properties?.alt === "string" ? child.properties.alt : "";
        const text: HastNode = { type: "text", value: imageLabel(alt, src) };
        // The one image that loads: a relative source `links.image` turns into a same-origin URL.
        const url = links && isRelative(src) ? links.image(src) : null;
        children[i] = url
          ? {
              type: "element",
              tagName: "img",
              properties: { src: url, alt: visibleControls(alt), loading: "lazy" },
              children: [],
            }
          : inLink || !HTTP.test(src)
            ? text
            : {
                type: "element",
                tagName: "a",
                properties: { href: src, ...(alt.trim() ? { title: alt } : {}) },
                children: [text],
              };
      } else walk(child, inLink || child.tagName === "a");
    }
  };
  return (tree: HastNode) => walk(tree, false);
}

function SignedImage({ path, alt }: { path: string | null; alt: string }) {
  const src = useSignedUrl(path);
  return src ? <img src={src} alt={alt} loading="lazy" /> : null;
}

/** `bwn-mention` is the element the remark plugin emits; it is not an HTML element, so `Components` lacks it. */
type MentionComponents = Components & {
  "bwn-mention": (props: { principalRef?: string }) => ReactNode;
};

function makeComponents(
  newTabNoteId: string,
  untrusted: boolean,
  links?: MarkdownLinks,
): MentionComponents {
  return {
    a: ({ href, title, children }) => {
      // The sanitizer empties a javascript: href rather than dropping the link, and an empty or
      // foreign-scheme href would still navigate the whole app away: such a link is its text only.
      if (!safeHref(href))
        return (
          <span data-inert-link title={title}>
            {children}
          </span>
        );
      if (links && isRelative(href)) {
        const target = links.link(href);
        return target ? (
          <Link {...target}>
            <InsideLinkContext value>{children}</InsideLinkContext>
          </Link>
        ) : (
          <span data-inert-link title={title}>
            {children}
          </span>
        );
      }
      // An absolute link to this server opens in the app, in every mode.
      const inApp = typeof href === "string" && HTTP.test(href) ? inAppPath(href) : null;
      if (inApp !== null)
        return (
          <InAppLink path={inApp} title={title}>
            <InsideLinkContext value>{children}</InsideLinkContext>
          </InAppLink>
        );
      const external = typeof href === "string" && HTTP.test(href);
      return external ? (
        // The accessible name stays the link text; "Opens in a new tab" is a shared description.
        <a
          href={href}
          title={title}
          target="_blank"
          rel="noopener noreferrer"
          aria-describedby={newTabNoteId}
        >
          <InsideLinkContext value>{children}</InsideLinkContext>
          <ArrowUpRight aria-hidden="true" className="ml-0.5 inline size-3 align-[-0.1em]" />
        </a>
      ) : (
        <a href={href} title={title}>
          <InsideLinkContext value>{children}</InsideLinkContext>
        </a>
      );
    },
    // The one image that renders is a `links.image` path: it loads by a signed link (nothing shows until it is minted).
    img: ({ src, alt }) => (
      <SignedImage path={typeof src === "string" ? src : null} alt={alt ?? ""} />
    ),
    "bwn-mention": ({ principalRef }: { principalRef?: string }) => (
      <MarkdownMention principalRef={principalRef} />
    ),
    // Wide tables scroll inside their own box instead of widening the page.
    table: ({ children }) => (
      <div className="md-table">
        <table>{children}</table>
      </div>
    ),
    // Fenced blocks arrive as <pre><code>: `pre` owns block rendering, `code` stays inline-only.
    pre: ({ node }) => {
      const codeEl = node?.children[0];
      const props = codeEl && codeEl.type === "element" ? codeEl.properties : {};
      const classes = Array.isArray(props.className) ? props.className.map(String) : [];
      const lang = classes.find((c) => c.startsWith("language-"))?.slice("language-".length);
      const text =
        codeEl && codeEl.type === "element"
          ? codeEl.children
              .map((c) => (c.type === "text" ? c.value : ""))
              .join("")
              .replace(/\n$/, "")
          : "";
      // Untrusted text (tool output) never drives the diagram renderer: its source shows as code.
      if (lang === "mermaid")
        return untrusted ? <PlainCode code={text} /> : <MermaidBlock source={text} />;
      // Every fence this renderer sees is closed (persisted text); the streaming tail renders its
      // open fence with `closed={false}` (U3 §10).
      if (lang) return <CodeBlock code={text} lang={lang} closed />;
      return <PlainCode code={text} />;
    },
    code: ({ className, children }) => <code className={className}>{children}</code>,
    // Bidi (U3 §7.2): each block takes the direction of its own first strong character.
    // The hast props are spread through: GFM footnotes carry an id and the label's sr-only class.
    p: ({ node: _n, ...props }) => <p dir="auto" {...props} />,
    li: ({ node: _n, ...props }) => <li dir="auto" {...props} />,
    blockquote: ({ node: _n, ...props }) => <blockquote dir="auto" {...props} />,
    h1: ({ node: _n, ...props }) => <h1 dir="auto" {...props} />,
    h2: ({ node: _n, ...props }) => <h2 dir="auto" {...props} />,
    h3: ({ node: _n, ...props }) => <h3 dir="auto" {...props} />,
    h4: ({ node: _n, ...props }) => <h4 dir="auto" {...props} />,
    h5: ({ node: _n, ...props }) => <h5 dir="auto" {...props} />,
    h6: ({ node: _n, ...props }) => <h6 dir="auto" {...props} />,
  };
}

/** No setext headings: a line of `---` (or `===`) under text never turns that text into a heading.
 *  `---` is always a separator and `===` is text; `#` headings are the only kind. */
function noSetextHeadings(this: unknown) {
  // The processor (unified isn't a direct dependency, so its type is narrowed here).
  const data = (this as { data(): { micromarkExtensions?: unknown[] } }).data();
  const extensions = data.micromarkExtensions ?? [];
  extensions.push({ disable: { null: ["setextUnderline"] } });
  data.micromarkExtensions = extensions;
}

// remark-breaks: a single newline inside a paragraph is a line break, as people mean it in chat.
const REMARK_PLUGINS = [remarkGfm, remarkBreaks, noSetextHeadings];
const REMARK_PLUGINS_WITH_MENTIONS = [remarkGfm, remarkBreaks, noSetextHeadings, remarkMentions];
const REHYPE_PLUGINS = [imagesAsLinks];
export const PROSE_CLASS = "prose prose-sm prose-bwn max-w-none";
export const VARIANT_CLASS = {
  default: "",
  detail: " prose-bwn-detail",
  work: " prose-bwn-work",
} as const;

/** The parsed markdown alone: no wrapper, the new-tab note's id given by the caller. */
const MarkdownBody = memo(function MarkdownBody({
  source,
  untrusted,
  mentions,
  noteId,
  links,
  hidden,
}: {
  source: string;
  untrusted: boolean;
  mentions: boolean;
  noteId: string;
  links?: MarkdownLinks;
  hidden?: HiddenCount;
}) {
  const components = useMemo(
    () => makeComponents(noteId, untrusted, links),
    [noteId, untrusted, links],
  );
  const remarkPlugins = useMemo(() => {
    const base = mentions ? REMARK_PLUGINS_WITH_MENTIONS : REMARK_PLUGINS;
    // Hiding runs last on the mdast tree: html is dropped and invisible characters removed before rendering.
    return hidden ? [...base, remarkHide(hidden)] : base;
  }, [mentions, hidden]);
  const rehypePlugins = useMemo(
    () =>
      links ? [[imagesAsLinks, links] as [typeof imagesAsLinks, MarkdownLinks]] : REHYPE_PLUGINS,
    [links],
  );
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={components}
    >
      {source}
    </ReactMarkdown>
  );
});

type MarkdownProps = {
  source: string;
  /** "detail": a task body, comment or any speaker's markdown in a session; headings step down one
   *  size (a document never outranks its title). "work": tool output, 13/20 (U3 §7.3). */
  variant?: "default" | "detail" | "work";
  /** Text from outside (tool results, fetched pages, U3 §9.3): mermaid fences render as code. */
  untrusted?: boolean;
  /** `<@ref>` renders as a chip (default). Mono tool input and output pass false and show the raw text. */
  mentions?: boolean;
  /** Relative links and images in the document (a skill file): without it every image is a link and a
   *  relative href stays a plain anchor. */
  links?: MarkdownLinks;
  /** When set, html and invisible characters are dropped and counted into it. */
  hidden?: HiddenCount;
} & (
  | { bare?: false; noteId?: undefined }
  /** U3 §11.4: one block among siblings in a container that owns the `prose` classes and the
   *  "Opens in a new tab" note, whose id is `noteId`; `variant` comes from the container. */
  | { bare: true; noteId: string }
);

/** GFM markdown, no raw HTML (no rehype-raw), default URL sanitizing, no image ever loads (each is a
 *  link). Callers constrain the width. Memoized on its props: a parent re-render with the same props
 *  doesn't parse again. */
export const Markdown = memo(function Markdown(props: MarkdownProps) {
  const untrusted = props.untrusted ?? false;
  const mentions = props.mentions ?? true;
  if (props.bare)
    return (
      <MarkdownBody
        source={props.source}
        untrusted={untrusted}
        mentions={mentions}
        noteId={props.noteId}
        links={props.links}
        hidden={props.hidden}
      />
    );
  return (
    <ProseMarkdown
      source={props.source}
      variant={props.variant ?? "default"}
      untrusted={untrusted}
      mentions={mentions}
      links={props.links}
      hidden={props.hidden}
    />
  );
});

function ProseMarkdown({
  source,
  variant,
  untrusted,
  mentions,
  links,
  hidden,
}: {
  source: string;
  variant: "default" | "detail" | "work";
  untrusted: boolean;
  mentions: boolean;
  links?: MarkdownLinks;
  hidden?: HiddenCount;
}) {
  const newTabNoteId = useId();
  return (
    <>
      <div
        className={`${PROSE_CLASS}${VARIANT_CLASS[variant]}`}
        onCopy={mentions ? onCopyMentions : undefined}
      >
        <MarkdownBody
          source={source}
          untrusted={untrusted}
          mentions={mentions}
          noteId={newTabNoteId}
          links={links}
          hidden={hidden}
        />
      </div>
      {/* After the prose, never in it: as its last child it would keep the last block's bottom
          margin (typography zeroes only the last child's), and rows inside a turn would drift apart. */}
      <NewTabNote id={newTabNoteId} />
    </>
  );
}

/** The shared description every external link points at. */
export function NewTabNote({ id }: { id: string }) {
  return (
    <span id={id} hidden>
      Opens in a new tab
    </span>
  );
}
