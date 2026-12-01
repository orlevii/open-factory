import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { ConfigList } from "./config-list";
import { CONFIG_FIELD_MSG } from "./messages";

function Harness({
  group,
  start = [],
  onReject = () => {},
}: {
  group?: string;
  start?: string[];
  onReject?: (m: string) => void;
}) {
  const [own, setOwn] = useState<readonly string[]>(start);
  const [error, setError] = useState<string>();
  return (
    <ConfigList
      name="allow"
      label="Allow rules"
      noun="allow rule"
      mono
      own={own}
      group={group}
      error={error}
      onAdd={(v) => setOwn((l) => [...l, v])}
      onRemove={(i) => setOwn((l) => l.filter((_, j) => j !== i))}
      onReject={(m) => {
        setError(m);
        onReject(m);
      }}
      onInput={() => setError(undefined)}
    />
  );
}

test("with a group, the rows sit under it, labelled once with a count; there is no other group", () => {
  render(<Harness group="This agent" start={["Read", "Write"]} />);
  const mine = screen.getByRole("list", { name: "This agent · 2" });
  expect(within(mine).getByRole("button", { name: "Remove allow rule 1" })).toBeInTheDocument();
  expect(screen.getAllByRole("list")).toHaveLength(1);
  // The section heading names the list: its legend is for assistive tech only, never a second visible label.
  const legend = screen.getByRole("group").querySelector("legend") as HTMLElement;
  expect(legend.className).toContain("sr-only");
});

test("without a group the list is one unlabelled group", () => {
  render(<Harness start={["Read"]} />);
  expect(screen.getAllByRole("list")).toHaveLength(1);
  expect(screen.queryByText(/This agent/)).toBeNull();
});

test("the empty slot stands in for no rows", () => {
  render(
    <ConfigList
      name="spawn"
      label="May spawn"
      noun="profile"
      own={[]}
      empty={<p>Off</p>}
      onAdd={() => {}}
      onRemove={() => {}}
      onReject={() => {}}
      onInput={() => {}}
    />,
  );
  expect(screen.getByText("Off")).toBeInTheDocument();
  expect(screen.queryByRole("list")).toBeNull();
});

test("Enter adds a row and clears the input; the new row is scrolled into view", async () => {
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  render(<Harness />);
  const input = screen.getByRole("textbox", { name: "Add allow rule" });
  await userEvent.type(input, "  Bash(ls:*)  {Enter}");
  expect(screen.getByRole("list", { name: undefined })).toHaveTextContent("Bash(ls:*)");
  expect(input).toHaveValue("");
  expect(input).toHaveFocus();
  expect(scroll).toHaveBeenCalled();
  expect(scroll.mock.contexts.at(-1)).toHaveTextContent("Bash(ls:*)");
  scroll.mockRestore();
});

test("a duplicate is rejected with 'Already in the list.' and scrolls to the match", async () => {
  const onReject = vi.fn();
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
  render(<Harness group="This agent" start={["Bash(t30:*)"]} onReject={onReject} />);
  await userEvent.type(
    screen.getByRole("textbox", { name: "Add allow rule" }),
    "Bash(t30:*){Enter}",
  );
  expect(onReject).toHaveBeenCalledWith(CONFIG_FIELD_MSG.duplicate);
  expect(screen.getByText(CONFIG_FIELD_MSG.duplicate)).toBeInTheDocument();
  expect(
    within(screen.getByRole("list", { name: "This agent · 1" })).getAllByRole("listitem"),
  ).toHaveLength(1);
  expect(scroll.mock.contexts.at(-1)).toHaveTextContent("Bash(t30:*)");
  scroll.mockRestore();
  expect(document.getElementById("field-allow-error")).toHaveAttribute("data-shown");
  // Typing again clears the note (FieldNote keeps the text in its hidden layer).
  await userEvent.type(screen.getByRole("textbox", { name: "Add allow rule" }), "x");
  expect(document.getElementById("field-allow-error")).not.toHaveAttribute("data-shown");
});

test("remove moves focus to the next remove button, else to the add input", async () => {
  render(<Harness start={["a", "b", "c"]} />);
  await userEvent.click(screen.getByRole("button", { name: "Remove allow rule 2" }));
  expect(screen.getByRole("list")).not.toHaveTextContent("b");
  // "c" is now row 2.
  expect(screen.getByRole("button", { name: "Remove allow rule 2" })).toHaveFocus();
  await userEvent.click(screen.getByRole("button", { name: "Remove allow rule 2" }));
  expect(screen.getByRole("textbox", { name: "Add allow rule" })).toHaveFocus();
});

test("read-only shows no add row and no remove buttons", () => {
  render(
    <ConfigList
      name="deny"
      label="Deny rules"
      noun="deny rule"
      own={["a"]}
      readOnly
      onAdd={() => {}}
      onRemove={() => {}}
      onReject={() => {}}
      onInput={() => {}}
    />,
  );
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

test("a row note shows under that row; an error describes the row's remove button", () => {
  render(
    <ConfigList
      name="allow"
      label="Allow rules"
      noun="allow rule"
      own={["a", "b", "c"]}
      rowNotes={
        new Map([
          [1, { message: "Bad rule.", severity: "error" as const }],
          [2, { message: "Odd rule.", severity: "warning" as const }],
        ])
      }
      onAdd={() => {}}
      onRemove={() => {}}
      onReject={() => {}}
      onInput={() => {}}
    />,
  );
  const rows = screen.getAllByRole("listitem");
  expect(within(rows[1] as HTMLElement).getByText("Bad rule.")).toBeInTheDocument();
  expect(within(rows[2] as HTMLElement).getByText("Odd rule.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove allow rule 2" })).toHaveAccessibleDescription(
    "Bad rule.",
  );
});

test("removing one of a repeated value (Raw JSON made it) still focuses the next remove button", async () => {
  render(<Harness start={["a", "a", "b"]} />);
  await userEvent.click(screen.getByRole("button", { name: "Remove allow rule 1" }));
  expect(screen.getByRole("button", { name: "Remove allow rule 1" })).toHaveFocus();
});
