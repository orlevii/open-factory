import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ColourField, colourName } from "@/features/agents/identity/colour-field";
import { refFor } from "@/test/refs";

function Harness({
  start = null,
  avatarVersion,
}: {
  start?: number | null;
  avatarVersion?: string;
}) {
  const [v, setV] = useState<number | null>(start);
  return (
    <TooltipProvider>
      <ColourField
        agentRef={refFor("lead")}
        value={v}
        onChange={setV}
        avatarVersion={avatarVersion ?? null}
      />
    </TooltipProvider>
  );
}

test("thirteen radios, Auto first, one tab stop on the selected one", () => {
  render(<Harness start={4} />);
  const radios = screen.getAllByRole("radio");
  expect(radios.map((r) => r.getAttribute("aria-label")).slice(0, 3)).toEqual([
    "Auto",
    "Olive",
    "Moss",
  ]);
  expect(radios).toHaveLength(13);
  expect(radios.filter((r) => r.tabIndex === 0).map((r) => r.getAttribute("aria-label"))).toEqual([
    "Teal",
  ]);
});

test("the group is named once, by the legend", () => {
  render(<Harness start={4} />);
  expect(screen.getByRole("radiogroup", { name: "Colour · Teal" })).toBeInTheDocument();
});

test("arrow keys with Alt, Ctrl or Meta are left to the browser", async () => {
  render(<Harness start={4} />);
  screen.getByRole("radio", { name: "Teal" }).focus();
  await userEvent.keyboard(
    "{Alt>}{ArrowRight}{/Alt}{Control>}{ArrowLeft}{/Control}{Meta>}{Home}{/Meta}",
  );
  expect(screen.getByRole("radio", { name: "Teal" })).toHaveAttribute("aria-checked", "true");
});

test("a hue's name shows as a tooltip on focus", async () => {
  vi.useRealTimers();
  render(<Harness />);
  await userEvent.tab();
  expect(await screen.findByRole("tooltip")).toHaveTextContent("Auto");
});

test("colourName names Auto's seeded hue and a chosen one", () => {
  expect(colourName(4, "lead")).toBe("Teal");
  expect(colourName(null, "lead")).toMatch(/^Auto \(\w+\)$/);
});
