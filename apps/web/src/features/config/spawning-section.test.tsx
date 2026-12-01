import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { installInputModality } from "@/lib/input-modality";
import { type HarnessProps, ScopeHarness } from "@/test/config-harness";
import { json, mockApi } from "@/test/mock-api";
import { SpawningSection } from "./spawning-section";

const tpl = (name: string, description?: string, errors = 0) => ({
  name,
  ...(description ? { description } : {}),
  errors,
  warnings: 0,
});

let off = () => {};
beforeEach(() => {
  off = installInputModality();
  mockApi({
    "GET /api/templates": () =>
      json({
        dir: "/t",
        templates: [
          tpl("designer", "Reviews UI against DESIGN.md."),
          tpl("dev", "Implements tasks."),
          tpl("broken", "Has errors.", 2),
        ],
      }),
  });
});
afterEach(() => off());

function show(props: HarnessProps & { readOnly?: boolean } = {}) {
  const { readOnly, ...draft } = props;
  return render(
    <ScopeHarness yaml={{ runtime: "docker" }} readOnly={readOnly} {...draft}>
      <SpawningSection />
    </ScopeHarness>,
  );
}

const section = () => screen.getByRole("region", { name: "Spawning" });

test("empty reads Off, with the ghost Allow templates…", async () => {
  show();
  expect(within(section()).getByText("Off")).toBeInTheDocument();
  expect(within(section()).getByRole("button", { name: "Allow templates…" })).toBeInTheDocument();
});

test("picking designer writes may_spawn: [designer]; the picker lists valid templates with their descriptions", async () => {
  const onYaml = vi.fn();
  show({ onYaml });
  await userEvent.click(screen.getByRole("button", { name: "Allow templates…" }));
  const list = await screen.findByRole("listbox");
  expect(within(list).getByText("Reviews UI against DESIGN.md.")).toBeInTheDocument();
  // A template with errors can't be spawned: it is not offered.
  expect(within(list).queryByText("broken")).toBeNull();
  await userEvent.click(within(list).getByRole("option", { name: /designer/ }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", may_spawn: ["designer"] });
  await userEvent.keyboard("{Escape}");
  expect(within(section()).queryByText("Off")).toBeNull();
  expect(within(section()).getByText("designer")).toBeInTheDocument();
});

test("a missing or invalid template stays as a red row and is never removed by itself", async () => {
  const onYaml = vi.fn();
  show({ yaml: { runtime: "docker", may_spawn: ["dev", "gone", "broken"] }, onYaml });
  expect(await within(section()).findByText("Template gone is missing")).toBeInTheDocument();
  expect(within(section()).getByText("Template broken is missing")).toBeInTheDocument();
  expect(within(section()).getByText("Template gone is missing").closest("p")).toHaveClass(
    "text-destructive",
  );
  expect(within(section()).getByText("Implements tasks.")).toBeInTheDocument();
  expect(onYaml).not.toHaveBeenCalled();
  await userEvent.click(within(section()).getByRole("button", { name: "Remove template 2" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", may_spawn: ["dev", "broken"] });
});

test("read-only: no picker and no remove", () => {
  show({ yaml: { runtime: "docker", may_spawn: ["dev"] }, readOnly: true });
  expect(within(section()).queryByRole("button")).toBeNull();
});

test("a failed background refetch keeps the red missing rows", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  show({ yaml: { runtime: "docker", may_spawn: ["gone"] }, client });
  expect(await within(section()).findByText("Template gone is missing")).toBeInTheDocument();
  mockApi({ "GET /api/templates": () => json({ error: { code: "x", message: "x" } }, 500) });
  await client.refetchQueries({ queryKey: ["templates"] });
  expect(within(section()).getByText("Template gone is missing")).toBeInTheDocument();
});
