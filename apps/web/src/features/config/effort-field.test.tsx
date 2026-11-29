import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { installInputModality } from "@/lib/input-modality";
import { ScopeHarness } from "@/test/config-harness";
import { EffortField } from "./effort-field";

let off = () => {};
beforeEach(() => {
  off = installInputModality();
});
afterEach(() => off());

const trigger = () => screen.getByRole("combobox", { name: "Effort" });

test("with an unset label (a template's) it is the first item; without one an unset effort shows nothing", () => {
  const { unmount } = render(
    <ScopeHarness>
      <EffortField unsetLabel="Claude Code default" />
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
      <EffortField unsetLabel="Claude Code default" />
    </ScopeHarness>,
  );
  expect(trigger()).toHaveTextContent("high");
  await userEvent.click(trigger());
  await userEvent.click(await screen.findByRole("option", { name: "low" }));
  expect(onYaml).toHaveBeenLastCalledWith({ effort: "low" });
  await userEvent.click(trigger());
  await userEvent.click(await screen.findByRole("option", { name: "Claude Code default" }));
  expect(onYaml).toHaveBeenLastCalledWith({});
});
