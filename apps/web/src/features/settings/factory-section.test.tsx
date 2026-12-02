import type { FactorySettingsDto } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { factorySettingsQueryOptions } from "@/features/settings/api";
import { json, mockApi } from "@/test/mock-api";
import { FactorySection } from "./factory-section";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const settings = (o: Partial<FactorySettingsDto> = {}): FactorySettingsDto => ({
  warmWindowMinutes: 70,
  memberUpdateDebounceSeconds: 30,
  loopGuardMessages: 10,
  loopGuardWindowMinutes: 10,
  allowLocalRuntime: false,
  updatedAt: null,
  updatedBy: null,
  ...o,
});

function renderSection(s: FactorySettingsDto) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  qc.setQueryData(factorySettingsQueryOptions.queryKey, s);
  render(
    <QueryClientProvider client={qc}>
      <FactorySection />
    </QueryClientProvider>,
  );
}

test("Settings → Factory shows no agent defaults", () => {
  mockApi({});
  renderSection(settings());
  expect(screen.queryByRole("group", { name: "Defaults for agents" })).toBeNull();
  expect(screen.getByRole("spinbutton", { name: "Warm window" })).toHaveValue(70);
  expect(screen.getByRole("spinbutton", { name: "Member-update debounce" })).toHaveValue(30);
  expect(screen.getByRole("spinbutton", { name: "Loop guard limit" })).toHaveValue(10);
  expect(screen.getByRole("spinbutton", { name: "Loop guard window" })).toHaveValue(10);
  for (const name of ["Model", "Effort", "Image", "Default credential"])
    expect(screen.queryByRole("combobox", { name })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Image" })).toBeNull();
  expect(screen.queryByRole("group", { name: "Runtime" })).toBeNull();
});

test("saving sends only the changed operating settings", async () => {
  const api = mockApi({
    "PATCH /api/settings/factory": () => json(settings({ warmWindowMinutes: 90 })),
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
