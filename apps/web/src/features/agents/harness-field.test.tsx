import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { HarnessField } from "./harness-field";

const both = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
] as const;

test("one installed harness is a read-only line, not a control", () => {
  render(<HarnessField value="claude" onChange={() => {}} harnesses={[both[0]]} />);
  expect(screen.getByText("Harness · Claude Code")).toBeInTheDocument();
  expect(screen.queryByRole("radiogroup")).toBeNull();
});

test("several are a radiogroup named Harness whose choice reports the id", async () => {
  const onChange = vi.fn();
  render(<HarnessField value="claude" onChange={onChange} harnesses={both} />);
  expect(screen.getByRole("radiogroup", { name: "Harness" })).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: "Claude Code" })).toBeChecked();
  await userEvent.click(screen.getByRole("radio", { name: "Codex" }));
  expect(onChange).toHaveBeenCalledWith("codex");
});

test("none installed renders nothing", () => {
  const { container } = render(
    <HarnessField value={undefined} onChange={() => {}} harnesses={[]} />,
  );
  expect(container).toBeEmptyDOMElement();
});
