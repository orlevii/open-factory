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
  expect(head).toHaveClass("min-w-0", "overflow-hidden", "text-ellipsis", "whitespace-pre");
  expect(head).not.toHaveClass("shrink-0");
  expect(tail).toHaveClass("shrink-0", "whitespace-pre");
  expect(head.parentElement).toHaveClass("inline-flex", "min-w-0");
});

test("a name with no ' · ' keeps ' (deleted)' as its tail", () => {
  const { container } = render(<DeletedName name="pricing" />);
  expect(container.querySelector("[data-deleted-head]")?.textContent).toBe("pricing");
  expect(container.querySelector("[data-deleted-tail]")?.textContent).toBe(" (deleted)");
});
