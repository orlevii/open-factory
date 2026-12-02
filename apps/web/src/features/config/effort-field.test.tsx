import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { installInputModality } from "@/lib/input-modality";
import { ScopeHarness } from "@/test/config-harness";
import { EffortField } from "./effort-field";

const EFFORTS = ["low", "medium", "high"];

let off = () => {};
beforeEach(() => {
  off = installInputModality();
});
afterEach(() => off());

const trigger = () => screen.getByRole("combobox", { name: "Effort" });

test("with an unset label (a profile's) it is the first item; without one an unset effort shows nothing", () => {
  const { unmount } = render(
    <ScopeHarness>
      <EffortField unsetLabel="Claude Code default" efforts={EFFORTS} />
    </ScopeHarness>,
  );
  expect(trigger()).toHaveTextContent("Claude Code default");
  unmount();
  render(
    <ScopeHarness>
      <EffortField />
    </ScopeHarness>,
  );
  expect(trigger()).toHaveTextContent("");
});

test("picking an effort writes it into agent.yaml, and the unset item removes it", async () => {
  const onYaml = vi.fn();
  render(
    <ScopeHarness yaml={{ effort: "high" }} onYaml={onYaml}>
      <EffortField unsetLabel="Claude Code default" efforts={EFFORTS} />
    </ScopeHarness>,
  );
  expect(trigger()).toHaveTextContent("High");
  await userEvent.click(trigger());
  await userEvent.click(await screen.findByRole("option", { name: "Low" }));
  expect(onYaml).toHaveBeenLastCalledWith({ effort: "low" });
  await userEvent.click(trigger());
  await userEvent.click(await screen.findByRole("option", { name: "Claude Code default" }));
  expect(onYaml).toHaveBeenLastCalledWith({});
});

/** A read-only value: its label (a term) and the text beside it. */
const staticValue = (label: string) =>
  screen.getByText(label, { selector: "dt" }).nextElementSibling as HTMLElement;

test("read-only page: the effort is text, with no select", () => {
  render(
    <ScopeHarness yaml={{ effort: "high" }} readOnly>
      <EffortField />
    </ScopeHarness>,
  );
  expect(staticValue("Effort")).toHaveTextContent("High");
  expect(screen.queryByRole("combobox")).toBeNull();
});
