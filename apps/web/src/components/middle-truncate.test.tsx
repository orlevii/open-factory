import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { MiddleTruncate } from "./middle-truncate";

test("the head shrinks first; the last segment is capped at the line and truncates only then", () => {
  const { container } = render(
    <MiddleTruncate text="/home/profiles/platform-reliability-incident-commanders" />,
  );
  const [head, tail] = container.querySelectorAll("[aria-hidden=true]");
  expect(head).toHaveTextContent("/home/profiles");
  expect(tail).toHaveTextContent("/platform-reliability-incident-commanders");
});

test("a handle (no '/') truncates in the middle: its head and its tail both stay", () => {
  const { container } = render(<MiddleTruncate text="@marketing-team" />);
  const [head, tail] = container.querySelectorAll("[aria-hidden=true]");
  expect(head).toHaveTextContent("@marketi");
  expect(tail).toHaveTextContent("ng-team");
  expect(container.querySelector(".sr-only")).toHaveTextContent("@marketing-team");
});

test("a file name that must keep its extension cuts its last segment from the start", () => {
  const { container } = render(
    <MiddleTruncate keepEnd text="/work/src/features/session/a-very-long-component-name.tsx" />,
  );
  const tail = container.querySelectorAll("[aria-hidden=true]")[1] as HTMLElement;
  expect(tail).toHaveAttribute("dir", "rtl");
  expect(tail.firstElementChild).toHaveAttribute("dir", "ltr");
  expect(tail).toHaveTextContent("/a-very-long-component-name.tsx");
});

test("headMin: a name that fits renders whole, with no gap between its parts", () => {
  const { container } = render(<MiddleTruncate keepEnd headMin text="notes.md" />);
  const parts = container.querySelectorAll("[aria-hidden=true]");
  expect(parts).toHaveLength(1);
  expect(parts[0]).toHaveTextContent("notes.md");
});

test("headMin: once the name overflows it splits, keeping a few characters of the head", () => {
  // Every part reports more content than room: the whole name doesn't fit.
  const sw = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(300);
  const cw = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
  const { container } = render(
    <MiddleTruncate
      keepEnd
      headMin
      text="my-very-long-design-review-notes-for-the-chip-final-v2.md"
    />,
  );
  expect(container.querySelectorAll("[aria-hidden=true]")).toHaveLength(2);
  expect(container.querySelector(".sr-only")).toHaveTextContent(
    "my-very-long-design-review-notes-for-the-chip-final-v2.md",
  );
  sw.mockRestore();
  cw.mockRestore();
});

test("keep: the kept range stays whole; what is before it cuts from its start and what is after it from its end", () => {
  const text = "/src/acme-platform-engineering/shared-skills";
  const at = text.indexOf("platform");
  const { container } = render(<MiddleTruncate text={text} keep={[at, at + 8]} />);
  const parts = [...container.querySelectorAll<HTMLElement>("[aria-hidden=true]")];
  expect(parts.map((p) => p.textContent)).toEqual([
    "/src/acme-",
    "platform",
    "-engineering/shared-skills",
  ]);
  expect(parts[0]).toHaveAttribute("dir", "rtl");
  expect(parts[1]?.className).toContain("shrink-0");
  expect(screen.getByText(text)).toHaveClass("sr-only");
});

test.each([
  ["Factory CPO · pricing", ["Factory CPO", " · pricing"]],
  ["Factory CPO · copy-review", ["Factory CPO ·", " copy-review"]],
])("a cut at a space keeps it: %s", (text, expected) => {
  const { container } = render(<MiddleTruncate text={text} />);
  const parts = [...container.querySelectorAll<HTMLElement>("[aria-hidden=true]")];
  expect(parts.map((p) => p.textContent)).toEqual(expected);
  for (const p of parts) {
    // `nowrap` (truncate) strips a part's edge space in a flex row; `pre` keeps it and still never wraps.
    expect(p).toHaveClass("whitespace-pre", "overflow-hidden", "text-ellipsis");
    expect(p).not.toHaveClass("truncate");
  }
});
