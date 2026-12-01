import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { SegmentedControl } from "./segmented-control";

test("arrow keys move the selection and report typed values", async () => {
  const onChange = vi.fn();
  render(<SegmentedControl legend="Range" name="r" value={7} onChange={onChange}
    options={[{ value: 7, label: "7 days" }, { value: 30, label: "30 days" }]} />);
  const seven = screen.getByRole("radio", { name: "7 days" });
  seven.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(onChange).toHaveBeenCalledWith(30);
});

test("wrap: a content-width track whose segments may wrap and keep a 40px touch target", () => {
  render(<SegmentedControl wrap legend="Runtime" name="w" value="a" onChange={() => {}}
    options={[{ value: "a", label: "Docker" }, { value: "b", label: "Local" }]} />);
  const track = document.querySelector("[data-slot=segmented-track]");
  expect(track?.className).toContain("flex-wrap");
  expect(track?.className).toContain("justify-self-start");
  expect(track?.className).not.toMatch(/(^| )w-full/);
  expect(screen.getByRole("radio", { name: "Docker" }).closest("label")?.className).toContain("pointer-coarse:min-h-10");
});
