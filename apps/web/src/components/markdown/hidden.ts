import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { isInvisible } from "../untrusted-text";

export type HiddenCount = { comments: number; html: number; invisible: number };

export const total = (h: HiddenCount): number => h.comments + h.html + h.invisible;

/** The bit of an mdast node the plugin reads (the mdast types aren't a direct dependency). */
type MdNode = {
  type: string;
  value?: string;
  lang?: string | null;
  meta?: string | null;
  title?: string | null;
  alt?: string | null;
  children?: MdNode[];
};
type MdastRoot = MdNode;

const COMMENTS = /<!--[\s\S]*?-->/g;

/** True only when the whole node is comments and whitespace: a comment followed by other markup is html. */
const isOnlyComments = (html: string): boolean => html.replace(COMMENTS, "").trim() === "";

/** `s` without invisible/bidi/control characters, each one counted. */
function strip(s: string, count: HiddenCount): string {
  let out = "";
  let found = 0;
  for (const c of s) {
    if (isInvisible(c.codePointAt(0) ?? 0)) found++;
    else out += c;
  }
  if (found === 0) return s;
  count.invisible += found;
  return out;
}

function walk(node: MdNode, count: HiddenCount): void {
  if (
    typeof node.value === "string" &&
    (node.type === "text" || node.type === "inlineCode" || node.type === "code")
  )
    node.value = strip(node.value, count);
  if (typeof node.lang === "string") node.lang = strip(node.lang, count);
  if (typeof node.meta === "string") node.meta = strip(node.meta, count);
  if (typeof node.title === "string") node.title = strip(node.title, count);
  if (typeof node.alt === "string") node.alt = strip(node.alt, count);
  const children = node.children;
  if (!children) return;
  const kept: MdNode[] = [];
  for (const child of children) {
    if (child.type === "html") {
      if (isOnlyComments(child.value ?? "")) count.comments++;
      else count.html++;
      continue;
    }
    walk(child, count);
    kept.push(child);
  }
  node.children = kept;
}

/** Drops `html` nodes (a comment counts as a comment, anything else as html) and removes invisible, bidi and
 *  control characters from text, inline and block code (with lang and meta), link titles and image alts, counting each. The counter is reset
 *  on every run, so a re-render doesn't double it. */
export function remarkHide(count: HiddenCount): () => (tree: MdastRoot) => void {
  return () => (tree) => {
    count.comments = 0;
    count.html = 0;
    count.invisible = 0;
    walk(tree, count);
  };
}

/** What a source hides: parsed once with remark-parse and GFM, then the plugin above run over it. */
export function countHidden(source: string): HiddenCount {
  const count: HiddenCount = { comments: 0, html: 0, invisible: 0 };
  const processor = unified().use(remarkParse).use(remarkGfm).use(remarkHide(count));
  processor.runSync(processor.parse(source));
  return count;
}
