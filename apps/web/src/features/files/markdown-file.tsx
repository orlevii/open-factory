import { type ReactNode, useMemo } from "react";
import type { Diag } from "@/components/code-editor/code-editor-setup";
import { splitFrontmatter } from "@/components/markdown/frontmatter";
import { countHidden, type HiddenCount, total } from "@/components/markdown/hidden";
import { Markdown, type MarkdownLinks } from "@/components/markdown/markdown";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { UntrustedProse, visibleControls } from "@/components/untrusted-text";
import { resolveRelative } from "@/features/files/paths";
import { type FileRoot, useFileRoot } from "@/features/files/root";
import { type MarkdownView, useMarkdownView } from "@/features/files/use-markdown-view";

const MARKDOWN_PATH = /\.(?:md|markdown|mdx)$/i;

export const isMarkdownPath = (path: string): boolean => MARKDOWN_PATH.test(path);

/** Links and images of a document at `from`, resolved inside the root: a link opens in the browser, an image
 *  loads from the root's raw url. Anything that escapes the root or isn't a path is null (inert). */
export function rootLinks(root: FileRoot, from: string): MarkdownLinks {
  return {
    link(href) {
      const r = resolveRelative(from, href);
      return r ? root.href(r.path) : null;
    },
    image(src) {
      const r = resolveRelative(from, src);
      return r ? root.rawUrl(r.path) : null;
    },
  };
}

const VIEW_OPTIONS = [
  { value: "rendered", label: "Rendered" },
  { value: "source", label: "Source" },
] as const;

/** The Rendered/Source segmented control, for a FileStrip's actions. */
function ViewToggle({ view, onChange }: { view: MarkdownView; onChange(v: MarkdownView): void }) {
  return (
    <SegmentedControl
      legend="View"
      name="markdown-view"
      size="sm"
      value={view}
      options={VIEW_OPTIONS}
      onChange={onChange}
    />
  );
}

/** A markdown file: the toggle goes into the strip's actions (`strip`), the body follows the view. `text` is the
 *  text to render (a draft's, when editable); `source` is the Source body. */
export function MarkdownFile({
  path,
  text,
  source,
  strip,
  forceSource,
}: {
  path: string;
  text: string;
  /** The Source body (ReadOnlyTextFile's CodeSurface or the editable one). */
  source: ReactNode;
  /** The file's FileStrip, given the toggle for its actions slot. */
  strip: (actions: ReactNode) => ReactNode;
  /** Forces Source for this visit (an unusable SKILL.md) and shows these diagnostics. */
  forceSource?: { diagnostics: readonly Diag[] };
}) {
  const [view, setView] = useMarkdownView();
  const hidden = useMemo(() => countHidden(splitFrontmatter(text).body), [text]);
  if (forceSource) {
    return (
      <>
        {strip(null)}
        {forceSource.diagnostics.length > 0 && (
          <ul className="shrink-0 pb-2 text-[0.8125rem]">
            {forceSource.diagnostics.map((d) => (
              <li key={`${d.line}:${d.column ?? 0}:${d.message}`}>
                Line {d.line}: <UntrustedProse text={d.message} />
              </li>
            ))}
          </ul>
        )}
        {source}
      </>
    );
  }
  return (
    <>
      {strip(<ViewToggle view={view} onChange={setView} />)}
      {view === "rendered" && total(hidden) > 0 && (
        <p className="shrink-0 pb-2 text-[0.8125rem] text-muted-foreground">
          Rendering hides {total(hidden)} {total(hidden) === 1 ? "item" : "items"} ·{" "}
          <button
            type="button"
            className="underline underline-offset-2 hover:text-foreground"
            onClick={() => setView("source")}
          >
            View source
          </button>
        </p>
      )}
      {view === "rendered" ? (
        <div className="min-h-0 flex-1 overflow-y-auto pb-2">
          <RenderedMarkdown path={path} text={text} hidden={hidden} />
        </div>
      ) : (
        source
      )}
    </>
  );
}

/** Front matter as a table, then the body. The text is untrusted: keys and values show their invisible
 *  characters, the body is markdown without html, and links stay inside the root. */
export function RenderedMarkdown({
  path,
  text,
  hidden,
}: {
  path: string;
  text: string;
  hidden: HiddenCount;
}) {
  const root = useFileRoot();
  const links = useMemo(() => rootLinks(root, path), [root, path]);
  const { rows, body } = useMemo(() => splitFrontmatter(text), [text]);
  // The body's own counter: Markdown writes into it while rendering, the caller's count stays as computed.
  const counter = useMemo<HiddenCount>(() => ({ ...hidden }), [hidden]);
  return (
    <div className="max-w-3xl">
      {rows !== null && rows.length > 0 && (
        <table className="mb-4 w-full border-collapse text-[0.8125rem]">
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b align-top">
                <th scope="row" className="py-1.5 pr-4 text-left font-mono font-normal">
                  {visibleControls(r.key)}
                </th>
                <td className="whitespace-pre-wrap py-1.5">
                  <UntrustedProse text={r.value} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Markdown source={body} variant="detail" untrusted links={links} hidden={counter} />
    </div>
  );
}
