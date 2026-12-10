import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { DeletedName } from "./deleted-name";

test("deleted-name draws 'Factory CPO · pricing (deleted)' with no @ and no link, in muted text", () => {
  const { container } = render(<DeletedName name="Factory CPO · pricing" />);
  const name = screen.getByText("Factory CPO · pricing (deleted)");
  expect(container).toHaveTextContent(/^Factory CPO · pricing \(deleted\)$/);
  expect(container.textContent).not.toContain("@");
  expect(container.querySelector("a")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  expect(name).toHaveClass("text-muted-foreground");
  expect(name).toHaveAttribute("title", "Factory CPO · pricing (deleted)");
});
