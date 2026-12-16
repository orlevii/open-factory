import type { TeamSettingsDto } from "@brownie/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { teamSettingsQueryOptions } from "@/features/settings/api";
import { json, mockApi } from "@/test/mock-api";
import { TeamSection } from "./team-section";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const settings = (o: Partial<TeamSettingsDto> = {}): TeamSettingsDto => ({
  name: "",
  warmWindowMinutes: 70,
  loopGuardMessages: 10,
  loopGuardWindowMinutes: 10,
  allowLocalRuntime: false,
  updatedAt: null,
  updatedBy: null,
  ...o,
});

function renderSection(s: TeamSettingsDto) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  qc.setQueryData(teamSettingsQueryOptions.queryKey, s);
  render(
    <QueryClientProvider client={qc}>
      <TeamSection />
    </QueryClientProvider>,
  );
}

test("Settings → Team shows no agent defaults", () => {
  mockApi({});
  renderSection(settings());
  expect(screen.queryByRole("group", { name: "Defaults for agents" })).toBeNull();
  expect(screen.getByRole("spinbutton", { name: "Warm window" })).toHaveValue(70);
  expect(screen.getByRole("spinbutton", { name: "Loop guard limit" })).toHaveValue(10);
  expect(screen.getByRole("spinbutton", { name: "Loop guard window" })).toHaveValue(10);
  for (const name of ["Model", "Effort", "Image", "Default credential"])
    expect(screen.queryByRole("combobox", { name })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Image" })).toBeNull();
  expect(screen.queryByRole("group", { name: "Runtime" })).toBeNull();
});

test("saving sends only the changed operating settings", async () => {
  const api = mockApi({
    "PATCH /api/settings/team": () => json(settings({ warmWindowMinutes: 90 })),
  });
  renderSection(settings());
  const warm = screen.getByRole("spinbutton", { name: "Warm window" });
  await userEvent.clear(warm);
  await userEvent.type(warm, "90");
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(api.calls.filter((c) => c.method === "PATCH")).toHaveLength(1));
  expect(api.calls.find((c) => c.method === "PATCH")?.body).toEqual({ warmWindowMinutes: 90 });
  expect(screen.queryByText(/^Restarts/)).toBeNull();
});

test("the local runtime row reads Allowed or Not allowed", () => {
  mockApi({});
  renderSection(settings({ allowLocalRuntime: true }));
  expect(screen.getByText("Local runtime: Allowed")).toBeInTheDocument();
});

// ---- Workspace and Apps groups (design §9) ----

const discovery = (o: { name?: string; iconUrl?: string | null; origins?: string[] } = {}) => ({
  contract: { version: 1, min: 1 },
  server: { version: "1" },
  origin: "https://x.example",
  team: {
    name: o.name ?? "Brownie",
    iconUrl: o.iconUrl ?? null,
    maskableIconUrl: o.iconUrl ?? null,
  },
  push: { key: "k" },
  allowed: true,
  apps: { origins: o.origins ?? ["https://web.usebrownie.co"] },
});

test("a renamed team is saved by the save bar", async () => {
  const api = mockApi({
    "GET /api/shell": () => json(discovery()),
    "PATCH /api/settings/team": () => json(settings({ name: "mindmount" })),
  });
  renderSection(settings());
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "mindmount");
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(api.calls.some((c) => c.method === "PATCH")).toBe(true));
  expect(api.calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "mindmount" });
});

test("a name over 40 characters shows the error and isn't sent", async () => {
  const api = mockApi({ "GET /api/shell": () => json(discovery()) });
  renderSection(settings());
  await userEvent.click(screen.getByRole("textbox", { name: "Name" }));
  await userEvent.paste("x".repeat(41));
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  // (The save bar keeps its own, empty, alert region.)
  await waitFor(() =>
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toContain(
      "Use 40 characters or fewer.",
    ),
  );
  expect(api.calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
});

test("the counter shows from 32 characters", async () => {
  mockApi({ "GET /api/shell": () => json(discovery()) });
  renderSection(settings());
  const name = screen.getByRole("textbox", { name: "Name" });
  await userEvent.click(name);
  await userEvent.paste("x".repeat(31));
  expect(screen.queryByText("31 / 40")).toBeNull();
  await userEvent.paste("x");
  expect(screen.getByText("32 / 40")).toBeInTheDocument();
});

test("an image that is too small is refused before cropping", async () => {
  class SmallImage {
    naturalWidth = 100;
    naturalHeight = 100;
    onload: (() => void) | null = null;
    set src(_: string) {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal("Image", SmallImage);
  URL.createObjectURL = vi.fn(() => "blob:fake");
  URL.revokeObjectURL = vi.fn();
  mockApi({ "GET /api/shell": () => json(discovery()) });
  renderSection(settings());
  await userEvent.upload(
    screen.getByLabelText("Upload image"),
    new File([new Uint8Array(10)], "a.png", { type: "image/png" }),
  );
  expect(await screen.findByText("Use an image at least 256 × 256.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Use this image" })).toBeNull();
});

test("a reset sends DELETE before the PATCH", async () => {
  const api = mockApi({
    "GET /api/shell": () => json(discovery({ iconUrl: "/api/team/icon/0123456789abcdef.png" })),
    "DELETE /api/team/icon": () => json(null, 204),
    "PATCH /api/settings/team": () => json(settings({ name: "mindmount" })),
  });
  renderSection(settings());
  await userEvent.click(await screen.findByRole("button", { name: "Reset to default" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "mindmount");
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(api.calls.some((c) => c.method === "PATCH")).toBe(true));
  const writes = api.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url}`);
  expect(writes).toEqual(["DELETE /api/team/icon", "PATCH /api/settings/team"]);
});

test("the Reset button only shows for a custom icon", async () => {
  mockApi({ "GET /api/shell": () => json(discovery()) });
  renderSection(settings());
  expect(await screen.findByText(/Brownie mark \(default\)/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Reset to default" })).toBeNull();
});

test("the Apps group is read only", async () => {
  mockApi({
    "GET /api/shell": () =>
      json(discovery({ origins: ["https://web.usebrownie.co", "https://apps.example.org"] })),
  });
  renderSection(settings());
  expect(await screen.findByText("Allow the Brownie app: On")).toBeInTheDocument();
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.getByText("https://apps.example.org")).toBeInTheDocument();
  expect(screen.getByText("Set in this server's configuration.")).toBeInTheDocument();
});

test("the Apps group says Off when the Brownie app is not allowed", async () => {
  mockApi({ "GET /api/shell": () => json(discovery({ origins: [] })) });
  renderSection(settings());
  expect(await screen.findByText("Allow the Brownie app: Off")).toBeInTheDocument();
});
