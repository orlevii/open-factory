import type { CredentialSummary, FactorySettingsDto } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { credentialsQueryOptions, factorySettingsQueryOptions } from "@/features/settings/api";
import { json, type MockApi, mockApi } from "@/test/mock-api";
import { FactorySection } from "./factory-section";

const navigate = vi.fn();
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<typeof import("@tanstack/react-router")>()),
  useNavigate: () => navigate,
}));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const HELP =
  "Agents that don't set their own follow these. Changing one restarts those agents when idle.";

const settings = (o: Partial<FactorySettingsDto> = {}): FactorySettingsDto => ({
  warmWindowMinutes: 70,
  memberUpdateDebounceSeconds: 30,
  loopGuardMessages: 10,
  loopGuardWindowMinutes: 10,
  defaultRuntime: "docker",
  allowLocalRuntime: false,
  defaultImage: "ghcr.io/x/base:latest",
  updatedAt: null,
  updatedBy: null,
  inheritors: { model: [], effort: [], image: [], credential: [] },
  ...o,
});
const cred = (name: string): CredentialSummary => ({
  name,
  kind: "api_key",
  lastVerifiedAt: null,
  lastError: null,
  expiresAt: null,
  rejected: false,
  usedBy: [],
  archivedUsedBy: [],
  rateLimit: null,
});

function renderSection(
  s: FactorySettingsDto,
  props: { arriveAt?: "model" | "effort" | "credential" | "image" | "warmWindowMinutes" } = {},
  creds = [cred("team-max"), cred("personal")],
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  qc.setQueryData(factorySettingsQueryOptions.queryKey, s);
  qc.setQueryData(credentialsQueryOptions.queryKey, creds);
  render(
    <QueryClientProvider client={qc}>
      <FactorySection {...props} />
    </QueryClientProvider>,
  );
  return qc;
}

const patches = (api: MockApi) => api.calls.filter((c) => c.method === "PATCH").map((c) => c.body);
const group = () => screen.getByRole("group", { name: "Defaults for agents" });

test("the Defaults for agents group has Model, Effort, Runtime, Image and Default credential, with its help", () => {
  mockApi({});
  renderSection(settings({ defaultModel: "opus", defaultCredential: "team-max" }));
  const g = group();
  expect(g).toHaveAccessibleDescription(HELP);
  expect(within(g).getByRole("combobox", { name: "Model" })).toHaveTextContent("opus");
  expect(within(g).getByRole("combobox", { name: "Effort" })).toHaveTextContent(
    "Claude Code default",
  );
  expect(within(g).getByRole("group", { name: "Runtime" })).toBeInTheDocument();
  expect(within(g).getByRole("textbox", { name: "Image" })).toHaveValue("ghcr.io/x/base:latest");
  expect(within(g).getByRole("combobox", { name: "Default credential" })).toHaveTextContent(
    "team-max",
  );
});

test("Runtime notes it applies to new agents only, and offers Local only when the factory allows it", () => {
  mockApi({});
  renderSection(settings());
  const runtime = within(group()).getByRole("group", { name: "Runtime" });
  expect(runtime).toHaveAccessibleDescription("Applies to new agents only.");
  expect(within(runtime).getByRole("radio", { name: "Docker" })).toBeChecked();
  expect(within(runtime).queryByRole("radio", { name: "Local" })).toBeNull();
});

test("Runtime offers Local when allowed, and saving sends it", async () => {
  const api = mockApi({
    "PATCH /api/settings/factory": () =>
      json(settings({ allowLocalRuntime: true, defaultRuntime: "local" })),
  });
  renderSection(settings({ allowLocalRuntime: true }));
  await userEvent.click(screen.getByRole("radio", { name: "Local" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(patches(api)).toHaveLength(1));
  expect(patches(api)[0]).toEqual({ defaultRuntime: "local" });
});

test("Local refused by the server (the runtime was turned off meanwhile) shows on the Runtime row", async () => {
  mockApi({
    "PATCH /api/settings/factory": () =>
      json(
        {
          error: {
            code: "invalid_settings",
            message: "Local is off on this factory.",
            fields: { defaultRuntime: "Local is off on this factory." },
          },
        },
        400,
      ),
  });
  renderSection(settings({ allowLocalRuntime: true }));
  await userEvent.click(screen.getByRole("radio", { name: "Local" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(screen.getByRole("group", { name: "Runtime" })).toHaveAccessibleDescription(
      /Local is off on this factory\./,
    ),
  );
  expect(screen.queryByText("Couldn't save. Try again.")).toBeNull();
});

test("the credential picker offers the credentials by name and None", async () => {
  mockApi({});
  renderSection(settings({ defaultCredential: "team-max" }));
  await userEvent.click(screen.getByRole("combobox", { name: "Default credential" }));
  const names = screen.getAllByRole("option").map((o) => o.textContent);
  expect(names).toEqual(["None", "team-max", "personal"]);
});

test("clearing a default sends null", async () => {
  const api = mockApi({
    "PATCH /api/settings/factory": () => json(settings()),
  });
  renderSection(settings({ defaultModel: "opus" }));
  await userEvent.click(screen.getByRole("combobox", { name: "Model" }));
  await userEvent.click(await screen.findByRole("option", { name: "Claude Code default" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(patches(api)).toHaveLength(1));
  expect(patches(api)[0]).toEqual({ defaultModel: null });
  expect(await screen.findByText("Saved.")).toBeInTheDocument();
});

test("emptying the image sends null (back to the server's image)", async () => {
  const api = mockApi({ "PATCH /api/settings/factory": () => json(settings()) });
  renderSection(settings());
  await userEvent.clear(screen.getByRole("textbox", { name: "Image" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(patches(api)).toHaveLength(1));
  expect(patches(api)[0]).toEqual({ defaultImage: null });
});

test("a refused credential clear says In use by 3 agents. and lists them in place, archived marked", async () => {
  const api = mockApi({
    "PATCH /api/settings/factory": () =>
      json(
        {
          error: {
            code: "credential_in_use",
            message: "In use by 3 agents.",
            usedBy: ["dev", "qa"],
            archivedUsedBy: ["old"],
          },
        },
        409,
      ),
  });
  renderSection(settings({ defaultCredential: "team-max" }));
  await userEvent.click(screen.getByRole("combobox", { name: "Default credential" }));
  await userEvent.click(await screen.findByRole("option", { name: "None" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(patches(api)).toHaveLength(1));
  expect(patches(api)[0]).toEqual({ defaultCredential: null });
  const picker = screen.getByRole("combobox", { name: "Default credential" });
  await waitFor(() => expect(picker).toHaveAccessibleDescription(/In use by 3 agents\./));
  const list = screen.getByRole("list", { name: "Agents using the default credential" });
  expect(
    within(list)
      .getAllByRole("listitem")
      .map((li) => li.textContent),
  ).toEqual(["@dev", "@qa", "@old (archived)"]);
  // No generic failure line on top of the field's own note.
  expect(screen.queryByText("Couldn't save. Try again.")).toBeNull();
});

test("a ghost credential shows the server's field error on the picker", async () => {
  mockApi({
    "PATCH /api/settings/factory": () =>
      json(
        {
          error: {
            code: "invalid_settings",
            message: "Choose a credential.",
            fields: { defaultCredential: "Choose a credential." },
          },
        },
        400,
      ),
  });
  renderSection(settings());
  await userEvent.click(screen.getByRole("combobox", { name: "Default credential" }));
  await userEvent.click(await screen.findByRole("option", { name: "personal" }));
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(
      screen.getByRole("combobox", { name: "Default credential" }),
    ).toHaveAccessibleDescription("Choose a credential."),
  );
});

test("?default=model scrolls to and tints the Model row once, focusing it, then clears the param", async () => {
  mockApi({});
  renderSection(settings(), { arriveAt: "model" });
  const row = document.querySelector<HTMLElement>('[data-default="model"]');
  await waitFor(() => expect(row).toHaveAttribute("data-arrived"));
  expect(row).toHaveFocus();
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "center" });
  expect(navigate).toHaveBeenCalledWith({ to: "/settings/factory", search: {}, replace: true });
  expect(document.querySelectorAll("[data-arrived]")).toHaveLength(1);
});

test("?default=warmWindowMinutes arrives on the warm window row", async () => {
  mockApi({});
  renderSection(settings(), { arriveAt: "warmWindowMinutes" });
  const row = document.querySelector<HTMLElement>('[data-default="warmWindowMinutes"]');
  await waitFor(() => expect(row).toHaveAttribute("data-arrived"));
});

const heir = (handle: string, archived = false) => ({ handle, archived });
const inheritors = {
  model: [heir("dev"), heir("qa")],
  effort: [heir("dev")],
  image: [],
  credential: [heir("dev"), heir("kid"), heir("old", true)],
};

test("each restarting default notes how many agents inherit it; Runtime only says it applies to new agents", () => {
  mockApi({});
  renderSection(settings({ defaultCredential: "team-max", inheritors }));
  const g = group();
  expect(within(g).getByRole("combobox", { name: "Model" })).toHaveAccessibleDescription(
    "Used by 2 agents.",
  );
  expect(within(g).getByRole("combobox", { name: "Effort" })).toHaveAccessibleDescription(
    "Used by 1 agent.",
  );
  // Nobody inherits the image: its note keeps the help alone.
  expect(within(g).getByRole("textbox", { name: "Image" })).toHaveAccessibleDescription(
    "Empty uses the server's image.",
  );
  expect(
    within(g).getByRole("combobox", { name: "Default credential" }),
  ).toHaveAccessibleDescription("Used by 3 agents.");
  expect(within(g).getByRole("group", { name: "Runtime" })).toHaveAccessibleDescription(
    "Applies to new agents only.",
  );
});

test("the image note adds the count to its help", () => {
  mockApi({});
  renderSection(settings({ inheritors: { ...inheritors, image: [heir("dev")] } }));
  expect(screen.getByRole("textbox", { name: "Image" })).toHaveAccessibleDescription(
    "Empty uses the server's image. Used by 1 agent.",
  );
});

test("the footer counts the agents that inherit any changed default once, archived ones left out", async () => {
  mockApi({});
  renderSection(settings({ defaultCredential: "team-max", inheritors }));
  expect(screen.queryByText(/^Restarts/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("combobox", { name: "Model" }));
  await userEvent.click(await screen.findByRole("option", { name: "sonnet" }));
  expect(screen.getByText("Restarts 2 agents when idle.")).toBeInTheDocument();
  // Effort's only heir, @dev, already restarts for the model.
  await userEvent.click(screen.getByRole("combobox", { name: "Effort" }));
  await userEvent.click(await screen.findByRole("option", { name: "high" }));
  expect(screen.getByText("Restarts 2 agents when idle.")).toBeInTheDocument();
  // The credential adds @kid; archived @old never restarts.
  await userEvent.click(screen.getByRole("combobox", { name: "Default credential" }));
  await userEvent.click(await screen.findByRole("option", { name: "personal" }));
  expect(screen.getByText("Restarts 3 agents when idle.")).toBeInTheDocument();
});

test("changing the credential back to the saved one drops the count", async () => {
  mockApi({});
  renderSection(settings({ defaultCredential: "team-max", inheritors }));
  await userEvent.click(screen.getByRole("combobox", { name: "Default credential" }));
  await userEvent.click(await screen.findByRole("option", { name: "personal" }));
  expect(screen.getByText("Restarts 2 agents when idle.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("combobox", { name: "Default credential" }));
  await userEvent.click(await screen.findByRole("option", { name: "team-max" }));
  expect(screen.queryByText(/^Restarts/)).not.toBeInTheDocument();
});

test("the warm window and the runtime restart nobody: no footer count", async () => {
  mockApi({});
  renderSection(
    settings({ allowLocalRuntime: true, inheritors: { ...inheritors, image: [heir("dev")] } }),
  );
  const warm = screen.getByRole("spinbutton", { name: "Default warm window" });
  await userEvent.clear(warm);
  await userEvent.type(warm, "90");
  await userEvent.click(screen.getByRole("radio", { name: "Local" }));
  expect(screen.queryByText(/^Restarts/)).not.toBeInTheDocument();
  await userEvent.type(screen.getByRole("textbox", { name: "Image" }), "2");
  expect(screen.getByText("Restarts 1 agent when idle.")).toBeInTheDocument();
});
