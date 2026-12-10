import { render } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { AgentName } from "./agent-tree";

test("a branch's head is trimmed and a doubled space before ' · ' collapses, so the ellipsis sits one space from it; the text reads whole", () => {
  const { container } = render(
    <AgentName agent={{ displayName: "Factory Chief  · pricing", kind: "branch" }} />,
  );
  const [head, tail] = container.querySelectorAll("[aria-hidden=true]");
  expect(head?.textContent).toBe("Factory Chief");
  expect(tail?.textContent).toBe(" · pricing");
  expect(container.querySelector(".sr-only")?.textContent).toBe("Factory Chief  · pricing");
});

test("the usual single space still splits as head and ' · tail'", () => {
  const { container } = render(
    <AgentName agent={{ displayName: "Factory CPO · ab12", kind: "ephemeral" }} />,
  );
  const [head, tail] = container.querySelectorAll("[aria-hidden=true]");
  expect(head?.textContent).toBe("Factory CPO");
  expect(tail?.textContent).toBe(" · ab12");
});

test("a truncated head's tail moves back over the blank its ellipsis leaves, so ' · tail' sits against the ellipsis", () => {
  // jsdom has no layout: fake one. The head's box is 100px, its text overflows, glyphs are 8px and the ellipsis 10px.
  const observed: Array<() => void> = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: (entries: Array<{ target: Element }>) => void) {}
      observe(target: Element) {
        observed.push(() => this.cb([{ target }]));
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const restore = [
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100),
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400),
    vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({ font: "", measureText: () => ({ width: 10 }) } as never),
  ];
  const rangeRect = Range.prototype.getBoundingClientRect;
  Range.prototype.getBoundingClientRect = function (this: Range) {
    return { width: this.endOffset * 8 } as DOMRect;
  };
  const { container } = render(
    <AgentName
      agent={{
        displayName: "Factory Chief Growth and Retention Officer · experiments",
        kind: "branch",
      }}
    />,
  );
  for (const cb of observed) cb();
  const [head, tail] = container.querySelectorAll<HTMLElement>("[aria-hidden=true]");
  // 11 glyphs (88px) and the ellipsis (10px) fill 98px of 100: the tail moves back 2px.
  expect(tail?.style.transform).toBe("translateX(-2px)");
  // The head truncates as before; the tail never does.
  expect(head).toHaveClass("min-w-0", "truncate");
  expect(tail).toHaveClass("shrink-0", "whitespace-pre");
  for (const r of restore) r.mockRestore();
  Range.prototype.getBoundingClientRect = rangeRect;
  vi.unstubAllGlobals();
});

test("a head that fits moves nothing", () => {
  const { container } = render(
    <AgentName agent={{ displayName: "Factory CPO · pricing", kind: "branch" }} />,
  );
  const [, tail] = container.querySelectorAll<HTMLElement>("[aria-hidden=true]");
  expect(tail?.style.transform).toBe("");
});
