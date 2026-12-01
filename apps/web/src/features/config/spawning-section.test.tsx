import { QueryClient } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { installInputModality } from "@/lib/input-modality";
import { type HarnessProps, ScopeHarness } from "@/test/config-harness";
import { json, mockApi } from "@/test/mock-api";
import { SpawningSection } from "./spawning-section";

const profile = (name: string, description: string, errors = 0, secretEnvNames: string[] = []) => ({
  name,
  displayName: name,
  description,
  errors,
  warnings: 0,
  spawnableBy: 0,
  secretEnvNames,
});

let off = () => {};
beforeEach(() => {
  off = installInputModality();
  mockApi({
    "GET /api/profiles": () =>
      json({
        dir: "/p",
        profiles: [
          profile("designer", "Reviews UI against DESIGN.md.", 0, ["FIGMA_TOKEN", "bad-name"]),
          profile("dev", "Implements tasks."),
          profile("bot", "Uses lowercase names.", 0, ["gh_token", "x-y"]),
          profile("broken", "Has errors.", 2),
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

test("empty reads Off, with the ghost Allow profiles…", async () => {
  show();
  expect(within(section()).getByText("Off")).toBeInTheDocument();
  expect(within(section()).getByRole("button", { name: "Allow profiles…" })).toBeInTheDocument();
});

test("picking designer writes may_spawn: [designer]; the picker lists valid profiles with their descriptions", async () => {
  const onYaml = vi.fn();
  show({ onYaml });
  await userEvent.click(screen.getByRole("button", { name: "Allow profiles…" }));
  const list = await screen.findByRole("listbox");
  expect(within(list).getByText("Reviews UI against DESIGN.md.")).toBeInTheDocument();
  // A profile with errors can't be spawned: it is not offered.
  expect(within(list).queryByText("broken")).toBeNull();
  await userEvent.click(within(list).getByRole("option", { name: /designer/ }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", may_spawn: ["designer"] });
  await userEvent.keyboard("{Escape}");
  expect(within(section()).queryByText("Off")).toBeNull();
  expect(within(section()).getByText("designer")).toBeInTheDocument();
  // The button now adds another; no consent note yet (secrets on spawn land with PR 3).
  expect(within(section()).getByRole("button", { name: "Add profile" })).toBeInTheDocument();
  expect(within(section()).queryByText(/Spawned agents get/)).toBeNull();
});

test("a missing or invalid profile stays as a red row and is never removed by itself", async () => {
  const onYaml = vi.fn();
  show({ yaml: { runtime: "docker", may_spawn: ["dev", "gone", "broken"] }, onYaml });
  expect(await within(section()).findByText("Profile gone is missing")).toBeInTheDocument();
  expect(within(section()).getByText("Profile broken is missing")).toBeInTheDocument();
  expect(within(section()).getByText("Profile gone is missing").closest("p")).toHaveClass(
    "text-destructive",
  );
  expect(within(section()).getByText("Implements tasks.")).toBeInTheDocument();
  expect(onYaml).not.toHaveBeenCalled();
  await userEvent.click(within(section()).getByRole("button", { name: "Remove profile 2" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", may_spawn: ["dev", "broken"] });
});

test("read-only: the list's rows are text: no picker, no input and no remove", () => {
  show({ yaml: { runtime: "docker", may_spawn: ["dev"] }, readOnly: true });
  expect(within(section()).queryByRole("button")).toBeNull();
  expect(within(section()).queryByRole("textbox")).toBeNull();
  expect(within(section()).queryByRole("combobox")).toBeNull();
  expect(within(section()).getByText("dev")).toBeInTheDocument();
});

test("a failed background refetch keeps the red missing rows", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  show({ yaml: { runtime: "docker", may_spawn: ["gone"] }, client });
  expect(await within(section()).findByText("Profile gone is missing")).toBeInTheDocument();
  mockApi({ "GET /api/profiles": () => json({ error: { code: "x", message: "x" } }, 500) });
  await client.refetchQueries({ queryKey: ["profiles"] });
  expect(within(section()).getByText("Profile gone is missing")).toBeInTheDocument();
});

test("picking a profile with secrets shows the consent note in the picker footer; one without shows none", async () => {
  show();
  await userEvent.click(screen.getByRole("button", { name: "Allow profiles…" }));
  const list = await screen.findByRole("listbox");
  await userEvent.click(within(list).getByRole("option", { name: /dev/ }));
  expect(screen.queryByText(/Spawned agents get/)).toBeNull();
  await userEvent.click(within(list).getByRole("option", { name: /designer/ }));
  // A name that isn't a strict env name is counted, never echoed: the grant is never under-reported.
  expect(
    await screen.findByText("Spawned agents get designer's secrets: FIGMA_TOKEN and 1 more."),
  ).toBeInTheDocument();
  await userEvent.click(within(list).getByRole("option", { name: /bot/ }));
  expect(
    await screen.findByText("Spawned agents get bot's secrets: 2 entries."),
  ).toBeInTheDocument();
  expect(screen.queryByText(/bad-name|gh_token|x-y/)).toBeNull();
});

test("the consent note names a profile's kit secrets: designer's kit design maps FIGMA_TOKEN", async () => {
  // The server folds the kits' maps into secretEnvNames (a profile's kits: never lists default); the note shows them as given.
  mockApi({
    "GET /api/profiles": () =>
      json({
        dir: "/p",
        profiles: [profile("designer", "Designs.", 0, ["FIGMA_TOKEN"])],
      }),
  });
  show();
  await userEvent.click(screen.getByRole("button", { name: "Allow profiles…" }));
  const list = await screen.findByRole("listbox");
  await userEvent.click(within(list).getByRole("option", { name: /designer/ }));
  expect(
    await screen.findByText("Spawned agents get designer's secrets: FIGMA_TOKEN."),
  ).toBeInTheDocument();
});
