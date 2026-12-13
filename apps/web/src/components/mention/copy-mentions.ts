import type { ClipboardEvent } from "react";

const CHIP = "[data-bwn-mention]";
export const BLOCKS = new Set([
  "P",
  "LI",
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "PRE",
  "BLOCKQUOTE",
  "TR",
]);

/** The fragment's text, one line break between blocks. */
function textOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  const el = node as Element;
  if (el.nodeName === "BR") return "\n";
  const inner = Array.from(node.childNodes, textOf).join("");
  return BLOCKS.has(el.nodeName) ? `${inner}\n` : inner;
}

/**
 * An `onCopy` for a container that may hold chips: the selection goes to `text/plain` with `@handle` and to
 * `text/html` with `<span data-bwn-mention="ref">@handle</span>` (a composer paste reads these back into mentions).
 * A selection with no chip in it is left to the browser.
 */
export function onCopyMentions(e: ClipboardEvent<HTMLElement>): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !e.clipboardData) return;
  const wrap = document.createElement("div");
  wrap.append(sel.getRangeAt(0).cloneContents());
  const chips = wrap.querySelectorAll<HTMLElement>(CHIP);
  if (chips.length === 0) return;
  // Markdown writes "\n" after every <br> (a line break, T-10); the <br> is the break, so drop that
  // newline, or the copy (and a composer paste of its HTML) would read two.
  for (const br of wrap.querySelectorAll("br")) {
    const next = br.nextSibling;
    if (next?.nodeType === Node.TEXT_NODE && next.textContent?.startsWith("\n"))
      next.textContent = next.textContent.slice(1);
  }
  for (const chip of chips) {
    const span = document.createElement("span");
    span.dataset.bwnMention = chip.dataset.bwnMention ?? "";
    span.textContent = `@${chip.dataset.handle ?? ""}`;
    chip.replaceWith(span);
  }
  e.clipboardData.setData("text/plain", textOf(wrap).replace(/\n$/, ""));
  e.clipboardData.setData("text/html", wrap.innerHTML);
  e.preventDefault();
}
