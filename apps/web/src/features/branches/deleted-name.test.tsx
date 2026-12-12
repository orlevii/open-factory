import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { DeletedName } from "./deleted-name";

test("deleted-name draws 'Factory CPO · pricing (deleted)' with no @ and no link, in muted text", () => {
  const { container } = render(<DeletedName name="Factory CPO · pricing" />);
  const name = screen.getByTitle("Factory CPO · pricing (deleted)");
  expect(container).toHaveTextContent(/^Factory CPO · pricing \(deleted\)$/);
  expect(container.textContent).not.toContain("@");
  expect(container.querySelector("a")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  expect(name).toHaveClass("text-muted-foreground");
});

test("short of room it cuts the head and keeps ' · pricing (deleted)' whole (S7)", () => {
  const { container } = render(<DeletedName name="Factory CPO · pricing" />);
  const head = container.querySelector("[data-deleted-head]") as HTMLElement;
  const tail = container.querySelector("[data-deleted-tail]") as HTMLElement;
  // Text nodes exactly, spaces kept (pre, never nowrap).
  expect(head.textContent).toBe("Factory CPO");
  expect(tail.textContent).toBe(" · pricing (deleted)");
  expect(head).toHaveClass("min-w-0", "[.flex>*>&]:text-ellipsis");
  expect(head).not.toHaveClass("shrink-0");
  expect(tail).toHaveClass("shrink-0", "[.flex>*>&]:whitespace-pre");
  // Inline in prose (wraps); a flex box only directly in a caller's flex row, where it truncates.
  expect(head.parentElement).not.toHaveClass("inline-flex", "flex");
  expect(head.parentElement).toHaveClass("[.flex>&]:flex", "min-w-0");
  expect(head).toHaveClass("[.flex>*>&]:overflow-hidden", "[.flex>*>&]:whitespace-pre");
});

test("a name with no ' · ' keeps ' (deleted)' as its tail", () => {
  const { container } = render(<DeletedName name="pricing" />);
  expect(container.querySelector("[data-deleted-head]")?.textContent).toBe("pricing");
  expect(container.querySelector("[data-deleted-tail]")?.textContent).toBe(" (deleted)");
});

test("a head's trailing space moves to the tail so the ellipsis sits one space from ' · '", () => {
  const { container } = render(<DeletedName name="Factory CPO  · pricing" />);
  expect(container.querySelector("[data-deleted-head]")?.textContent).toBe("Factory CPO");
  expect(container.querySelector("[data-deleted-tail]")?.textContent).toBe("  · pricing (deleted)");
});
