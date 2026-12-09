import { type AgentConfigResponse, HARNESSES, type HarnessId } from "@open-factory/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { installInputModality } from "@/lib/input-modality";
import { type HarnessProps, ScopeHarness } from "@/test/config-harness";
import { json, mockApi } from "@/test/mock-api";
import { renderInRouter } from "@/test/render-in-router";
import type { IdentityDraft } from "./identity";
import { RUN_SETTINGS_COPY } from "./messages";
import { ProfileRunSettingsSection, RunSettingsSection } from "./run-settings-section";
import { RuntimeRiskContext } from "./runtime-risk";
import type { RawTarget } from "./scope";

let off = () => {};
let factory: Record<string, unknown>;
beforeEach(() => {
  off = installInputModality();
  factory = {
    warmWindowMinutes: 70,
    memberUpdateDebounceSeconds: 30,
    loopGuardMessages: 10,
    loopGuardWindowMinutes: 10,
    allowLocalRuntime: true,
    updatedAt: null,
    updatedBy: null,
  };
  mockApi({
    "GET /api/settings/factory": () => json(factory),
    "GET /api/harnesses/claude/models": () =>
      json({ models: ["opus", "sonnet", "haiku"].map((id) => ({ id })) }),
    "GET /api/credentials": () =>
      json({
        credentials: [
          credential("team-max"),
          credential("personal"),
          credential("openai-key", "codex"),
        ],
      }),
  });
});
afterEach(() => off());

const credential = (name: string, harness = "claude") => ({
  name,
  harness,
  kind: "oauth_token",
  lastVerifiedAt: null,
  lastError: null,
  expiresAt: null,
  rejected: false,
  usedBy: [],
  archivedUsedBy: [],
  profilesUsing: 0,
  createdBy: null,
  createdAt: "2026-11-01T00:00:00.000Z",
  rateLimit: null,
});

const EFFECTIVE: NonNullable<AgentConfigResponse["effective"]> = {
  values: {
    model: "opus",
    effort: "low",
    image: "ghcr.io/acme/base:latest",
    warmWindowMinutes: 70,
    credential: "team-max",
    runtime: "docker",
  },
  sources: { warmWindowMinutes: "factory", image: "factory" },
};

function show(
  props: HarnessProps & {
    readOnly?: boolean;
    disabledReason?: string;
    harness?: HarnessId | null;
    onShowRaw?: (at: RawTarget) => void;
  } = {},
) {
  const { harness = "claude", ...rest } = props;
  return renderInRouter(
    <ScopeHarness yaml={{ runtime: "docker", effort: "low" }} effective={EFFECTIVE} {...rest}>
      <RunSettingsSection harness={harness} />
    </ScopeHarness>,
  );
}

const LABELS: Record<"model" | "effort" | "credential" | "image", string> = {
  model: "Model",
  effort: "Effort",
  credential: "Credential",
  image: "Image",
};

/** A run setting's row, found by its label. */
const row = (label: string) =>
  screen
    .getByText(label, { selector: "[data-run-setting] *" })
    .closest("[data-run-setting]") as HTMLElement;

const harnessRow = () =>
  screen.getByText(/^Harness · /).closest("[data-run-setting]") as HTMLElement;
const runtimeRow = () =>
  screen.getByText("Runtime · Docker").closest("[data-run-setting]") as HTMLElement;

test("an unset model reads Claude Code default, with no default link or Override", async () => {
  show({ yaml: { runtime: "docker" } });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const model = row("Model");
  expect(within(model).getByRole("combobox", { name: "Model" })).toHaveTextContent(
    RUN_SETTINGS_COPY.claudeDefault,
  );
  expect(screen.queryByRole("link", { name: "Factory default for model" })).toBeNull();
  for (const k of ["model", "effort", "credential", "image"] as const)
    expect(
      within(row(LABELS[k])).queryByRole("button", { name: /Override|Use default/ }),
    ).toBeNull();
});

test("clearing the model removes the key from agent.yaml", async () => {
  const onYaml = vi.fn();
  show({ yaml: { runtime: "docker", model: "my-model" }, onYaml });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await userEvent.clear(await screen.findByRole("textbox", { name: "Custom model" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker" });
});

test("the image is always an input: the server's image is its placeholder, and clearing removes the key", async () => {
  const onYaml = vi.fn();
  show({ yaml: { runtime: "docker", image: "ghcr.io/acme/own:1" }, onYaml });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const image = screen.getByRole("textbox", { name: "Image" });
  expect(image).toHaveAttribute("placeholder", "ghcr.io/acme/base:latest");
  await userEvent.clear(image);
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker" });
});

test("an empty image shows the resolved reference middle-truncated over the field, full in its tooltip", async () => {
  show({ yaml: { runtime: "docker" } });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const image = screen.getByRole("textbox", { name: "Image" });
  expect(image).toHaveAttribute("title", "ghcr.io/acme/base:latest");
  const shown = document.querySelector("[data-image-placeholder]");
  expect(shown).toHaveAttribute("aria-hidden", "true");
  expect(shown?.textContent).toContain("base:latest");
  expect(screen.getByText(RUN_SETTINGS_COPY.imageNote)).toBeInTheDocument();
  await userEvent.type(image, "x");
  expect(document.querySelector("[data-image-placeholder]")).toBeNull();
});

test("with no effective config (a profile) the placeholder is the server's default image", async () => {
  show({ effective: null });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(screen.getByRole("textbox", { name: "Image" })).toHaveAttribute(
    "placeholder",
    "ghcr.io/orlevii/open-factory/base:main",
  );
});

test("before any image is known the field shows no placeholder, not prose drawn as a reference", async () => {
  show({ effective: null, noHost: true });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(screen.getByRole("textbox", { name: "Image" })).not.toHaveAttribute("placeholder");
  expect(document.querySelector("[data-image-placeholder]")).toBeNull();
});

test("the credential is always its picker", async () => {
  const onYaml = vi.fn();
  show({ onYaml });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await userEvent.click(screen.getByRole("combobox", { name: "Credential" }));
  await userEvent.click(await screen.findByRole("option", { name: "personal" }));
  expect(onYaml).toHaveBeenLastCalledWith({
    runtime: "docker",
    effort: "low",
    credential: "personal",
  });
});

test("the credential picker lists only the agent's harness's credentials", async () => {
  show();
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await userEvent.click(screen.getByRole("combobox", { name: "Credential" }));
  expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual([
    "team-max",
    "personal",
  ]);
});

test("an inherited warm window shows the factory's value, 'Factory setting' linked to Settings, and Override", async () => {
  show();
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const warm = row("Warm window");
  expect(await within(warm).findByText("70 minutes")).toBeInTheDocument();
  expect(within(warm).getByRole("link", { name: "Factory setting" })).toHaveAttribute(
    "href",
    "/settings/factory",
  );
  expect(within(warm).getByRole("button", { name: "Override warm window" })).toBeInTheDocument();
});

test("Override writes the factory's warm window into agent.yaml; 'Use default' removes the key and refocuses Override", async () => {
  const onYaml = vi.fn();
  show({ onYaml });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await userEvent.click(await screen.findByRole("button", { name: "Override warm window" }));
  expect(onYaml).toHaveBeenLastCalledWith({
    runtime: "docker",
    effort: "low",
    warm_window_minutes: 70,
  });
  expect(screen.getByRole("textbox", { name: "Warm window" })).toHaveFocus();
  expect(within(row("Warm window")).getByText(RUN_SETTINGS_COPY.setHere)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Use default warm window" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", effort: "low" });
  expect(await screen.findByRole("button", { name: "Override warm window" })).toHaveFocus();
});

test("rows: Harness, Runtime with a ghost Change, then Model, Effort, Credential, Image, Warm window", async () => {
  show();
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const labels = [...document.querySelectorAll("[data-run-setting]")].map((r) =>
    r.getAttribute("data-run-setting"),
  );
  expect(labels).toEqual([
    "harness",
    "runtime",
    "model",
    "effort",
    "credential",
    "image",
    "warmWindowMinutes",
  ]);
  const runtime = runtimeRow();
  expect(runtime).toHaveTextContent("Runtime · Docker");
  expect(within(runtime).getByRole("button", { name: "Change runtime" })).toBeInTheDocument();
  expect(within(runtime).queryByRole("link")).toBeNull();
});

test("Change opens Docker | Local; picking Local writes runtime: local (Task 27)", async () => {
  const onYaml = vi.fn();
  show({ onYaml });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await userEvent.click(screen.getByRole("button", { name: "Change runtime" }));
  const group = screen.getByRole("group", { name: "Runtime" });
  expect(within(group).getByRole("radio", { name: "Docker" })).toBeChecked();
  await userEvent.click(within(group).getByRole("radio", { name: "Local" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "local", effort: "low" });
});

test("switching to Local takes Bypass back to Auto: bypass needs Docker", async () => {
  const onYaml = vi.fn();
  show({ yaml: { runtime: "docker", effort: "low", permission_mode: "bypass" }, onYaml });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await userEvent.click(screen.getByRole("button", { name: "Change runtime" }));
  await userEvent.click(screen.getByRole("radio", { name: "Local" }));
  expect(onYaml).toHaveBeenLastCalledWith({
    runtime: "local",
    effort: "low",
    permission_mode: "auto",
  });
});

test("Local is unavailable, with the reason, while the factory refuses it", async () => {
  factory.allowLocalRuntime = false;
  const onYaml = vi.fn();
  show({ onYaml });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await userEvent.click(await screen.findByRole("button", { name: "Change runtime" }));
  const local = screen.getByRole("radio", { name: "Local" });
  expect(local).toHaveAttribute("aria-disabled", "true");
  await userEvent.click(local);
  expect(onYaml).not.toHaveBeenCalled();
  expect(screen.getByText(/FACTORY_ALLOW_LOCAL_RUNTIME/)).toBeInTheDocument();
});

test("a read-only config (a spawned agent) shows the runtime and no Change", async () => {
  show({ readOnly: true });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(runtimeRow()).toHaveTextContent("Runtime · Docker");
  expect(within(runtimeRow()).queryByRole("button")).toBeNull();
});

test("an unparseable agent.yaml (a hand edit) shows the warm window with no Override, and never throws", async () => {
  show({ files: { "agent.yaml": "model: [\n" }, effective: null });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(await within(row("Warm window")).findByText("70 minutes")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Override warm window" })).toBeNull();
});

test("the Harness row names the harness, fixed at creation", async () => {
  show();
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(harnessRow()).toHaveTextContent("Harness · Claude Code");
  expect(harnessRow()).toHaveTextContent("Fixed at creation.");
});

test("an unparseable agent.yaml shows the harness as Unknown (never a guessed one), still fixed", async () => {
  show({ files: { "agent.yaml": "model: [\n" }, effective: null, harness: null });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(harnessRow()).toHaveTextContent("Harness · Unknown");
  expect(harnessRow()).toHaveTextContent(
    "Couldn't read agent.yaml. Fix the file to see the harness.",
  );
  expect(harnessRow()).not.toHaveTextContent("Fixed at creation.");
  expect(harnessRow().querySelector("svg")).not.toBeNull();
  expect(screen.queryByText(/Claude Code$/)).toBeNull();
});

test("the unreadable-file note links agent.yaml to its tab", async () => {
  const onShowRaw = vi.fn();
  show({ files: { "agent.yaml": "model: [\n" }, effective: null, harness: null, onShowRaw });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await userEvent.click(within(harnessRow()).getByRole("button", { name: "agent.yaml" }));
  expect(onShowRaw).toHaveBeenCalledWith({ file: "agent.yaml" });
});

test("Fixed at creation. sits under Harness only; Runtime has exactly its one reserved note line, no extra slot", async () => {
  show();
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(screen.getAllByText("Fixed at creation.")).toHaveLength(1);
  expect(runtimeRow().querySelectorAll(".field-note")).toHaveLength(1);
  expect(runtimeRow().querySelector("p[aria-hidden='true']")).toBeNull();
  // The row sits in the field-stack's own gap: no wrapper margin or gap of its own.
});

test("an unreadable agent.yaml shows the Credential as a muted Unknown, not Pick a credential", async () => {
  show({
    files: { "agent.yaml": "model: [\n" },
    effective: null,
    harness: null,
    disabledReason: "Unreadable.",
  });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const select = screen.getByRole("combobox", { name: "Credential" });
  expect(select).toHaveTextContent("Unknown");
  expect(select).toBeDisabled();
  expect(select).toHaveAttribute("data-placeholder");
  expect(screen.queryByText("Pick a credential")).toBeNull();
  expect(screen.getAllByText("Fix agent.yaml to change these.").length).toBeGreaterThan(0);
});

test("an unreadable agent.yaml shows Model and Effort as a muted Unknown, not Claude Code default", async () => {
  show({
    files: { "agent.yaml": "model: [\n" },
    effective: null,
    harness: null,
    disabledReason: "Unreadable.",
  });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  for (const name of ["Model", "Effort"]) {
    const select = screen.getByRole("combobox", { name });
    expect(select).toHaveTextContent("Unknown");
    expect(select).toBeDisabled();
    expect(select).toHaveAttribute("data-placeholder");
  }
  expect(screen.queryByText(RUN_SETTINGS_COPY.claudeDefault)).toBeNull();
});

test("read-only page: set rows are text (credential, image, warm window), with no input or select", async () => {
  show({
    yaml: {
      runtime: "docker",
      model: "sonnet",
      effort: "low",
      credential: "work",
      image: "ghcr.io/acme/own:1",
      warm_window_minutes: 30,
    },
    effective: { ...EFFECTIVE, values: { ...EFFECTIVE.values, credential: "work" } },
    readOnly: true,
  });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const value = (label: string) =>
    within(row(label)).getByText(label, { selector: "dt" }).nextElementSibling;
  expect(value("Model")).toHaveTextContent("sonnet");
  expect(value("Effort")).toHaveTextContent("Low");
  expect(value("Credential")).toHaveTextContent("work");
  expect(value("Image")).toHaveTextContent("ghcr.io/acme/own:1");
  expect(value("Warm window")).toHaveTextContent("30 minutes");
  expect(screen.queryAllByRole("combobox")).toEqual([]);
  expect(screen.queryAllByRole("textbox")).toEqual([]);
  expect(screen.queryAllByRole("button")).toEqual([]);
});

const codexModels = {
  models: [
    {
      id: "gpt-6.2-sol",
      label: "GPT-6.2 Sol",
      default: true,
      efforts: ["low", "medium", "high"],
      defaultEffort: "medium",
    },
    { id: "gpt-6-luna", label: "GPT-6 Luna", efforts: ["low", "ultra"] },
  ],
};
const withCodexModels = (route: () => Response | Promise<Response>) =>
  mockApi({
    "GET /api/settings/factory": () => json(factory),
    "GET /api/credentials": () => json({ credentials: [] }),
    "GET /api/harnesses/codex/models": route,
  });

test("a Codex agent's Model reads the default model's name, and lists the harness's own models", async () => {
  withCodexModels(() => json(codexModels));
  show({ harness: "codex", yaml: { runtime: "docker" } });
  const model = await screen.findByRole("combobox", { name: "Model" });
  await waitFor(() => expect(model).toHaveTextContent("Codex default (gpt-6.2-sol)"));
  await userEvent.click(model);
  expect(await screen.findByRole("option", { name: "GPT-6 Luna" })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: "opus" })).toBeNull();
});

test("a Codex agent's Effort lists the efforts of its model (the default model's when unset)", async () => {
  withCodexModels(() => json(codexModels));
  show({ harness: "codex", yaml: { runtime: "docker" } });
  const effort = await screen.findByRole("combobox", { name: "Effort" });
  await userEvent.click(effort);
  const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
  expect(names).toEqual(["Model default", "Low", "Medium", "High"]);
});

test("when the model list fails the Codex model reads Codex default, with no spinner", async () => {
  withCodexModels(() => json({ error: { code: "boom", message: "boom" } }, 500));
  show({ harness: "codex", yaml: { runtime: "docker" } });
  const model = await screen.findByRole("combobox", { name: "Model" });
  expect(model).toHaveTextContent("Codex default");
  expect(screen.queryByRole("progressbar")).toBeNull();
  await waitFor(() => expect(model).toHaveTextContent(/^Codex default$/));
});

test("a set Codex model isn't Custom while the list loads, and isn't once it has", async () => {
  let land: () => void = () => {};
  const gate = new Promise<void>((r) => {
    land = r;
  });
  withCodexModels(async () => {
    await gate;
    return json(codexModels);
  });
  show({ harness: "codex", yaml: { runtime: "docker", model: "gpt-6-luna" } });
  const model = await screen.findByRole("combobox", { name: "Model" });
  expect(model).not.toHaveTextContent("Custom");
  expect(screen.queryByRole("textbox", { name: "Custom model" })).toBeNull();
  land();
  await waitFor(() => expect(model).toHaveTextContent("GPT-6 Luna"));
  expect(screen.queryByRole("textbox", { name: "Custom model" })).toBeNull();
});

// --- Local Codex: the risk acknowledgement of a runtime change (spec §17.1a, §17.2) ---

const HARNESS_LIST = {
  harnesses: [
    {
      id: "claude",
      label: "Claude Code",
      installed: true,
      harnessCapabilities: HARNESSES.claude.capabilities,
      credentialKinds: ["oauth_token"],
      runtimes: ["docker", "local"],
    },
    {
      id: "codex",
      label: "Codex",
      installed: true,
      harnessCapabilities: HARNESSES.codex.capabilities,
      credentialKinds: ["api_key"],
      runtimes: ["docker", "local"],
      localRisk: "codex-local",
    },
  ],
};
const withHarnesses = () =>
  mockApi({
    "GET /api/settings/factory": () => json(factory),
    "GET /api/credentials": () => json({ credentials: [] }),
    "GET /api/harnesses": () => json(HARNESS_LIST),
    "GET /api/harnesses/codex/models": () => json({ models: [] }),
  });
const block = () => document.querySelector("[data-local-risk]");
const ACK =
  "I understand this agent can read and change anything on this machine that the factory's user can.";

async function pickLocal() {
  await userEvent.click(await screen.findByRole("button", { name: "Change runtime" }));
  await userEvent.click(screen.getByRole("radio", { name: "Local" }));
}

test("a Codex agent saved as Docker: picking Local opens the risk block under the row; Docker removes it and resets the box", async () => {
  withHarnesses();
  show({ harness: "codex", yaml: { harness: "codex", runtime: "docker" } });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await screen.findByRole("button", { name: "Change runtime" });
  await pickLocal();
  await waitFor(() => expect(block()).not.toBeNull());
  expect(runtimeRowAny()).toContainElement(block() as HTMLElement);
  expect(
    screen.getByText(/^Codex will run directly on this machine with full access\./),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("checkbox", { name: ACK }));
  expect(screen.getByRole("checkbox", { name: ACK })).toBeChecked();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Local runtime needs your confirmation below.",
  );
  await userEvent.click(screen.getByRole("radio", { name: "Docker" }));
  expect(block()).toBeNull();
  await userEvent.click(screen.getByRole("radio", { name: "Local" }));
  expect(screen.getByRole("checkbox", { name: ACK })).not.toBeChecked();
});

test("an unchecked box refused by Save shows its error in the Runtime row's note line", async () => {
  withHarnesses();
  const risk = { checked: false, refused: true, setChecked() {}, refuse() {}, reset() {} };
  renderInRouter(
    <RuntimeRiskContext value={risk}>
      <ScopeHarness yaml={{ harness: "codex", runtime: "docker" }} identity={identity}>
        <RunSettingsSection harness="codex" />
      </ScopeHarness>
    </RuntimeRiskContext>,
  );
  await pickLocal();
  expect(screen.getByRole("checkbox", { name: ACK })).toHaveAttribute("aria-invalid", "true");
  expect(
    screen.getByText("Confirm that you understand before switching @ana to the local runtime."),
  ).toBeInTheDocument();
});

test("a Codex agent already saved as Local shows the badge and its note, and picking Local asks nothing", async () => {
  withHarnesses();
  show({ harness: "codex", yaml: { harness: "codex", runtime: "local" } });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await screen.findByText("Local · full access");
  const runtime = screen.getByText("Runtime · Local").closest("[data-run-setting]") as HTMLElement;
  await waitFor(() => expect(within(runtime).getByText("Local · full access")).toBeInTheDocument());
  expect(within(runtime).getByRole("img", { name: "Warning" })).toBeInTheDocument();
  expect(runtime).toHaveTextContent("Runs directly on this machine.");
  expect(block()).toBeNull();
  await userEvent.click(within(runtime).getByRole("button", { name: "Change runtime" }));
  await userEvent.click(screen.getByRole("radio", { name: "Docker" }));
  await userEvent.click(screen.getByRole("radio", { name: "Local" }));
  expect(block()).toBeNull();
});

test("a harness with no local risk (Claude Code) asks nothing for Local", async () => {
  const api = withHarnesses();
  show({ harness: "claude", yaml: { harness: "claude", runtime: "docker" } });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await waitFor(() => expect(api.calls.some((c) => c.url === "/api/harnesses")).toBe(true));
  await act(async () => {});
  await pickLocal();
  expect(block()).toBeNull();
});

test("the profile editor's block names the profile's agents", async () => {
  withHarnesses();
  renderInRouter(
    <ScopeHarness yaml={{ harness: "codex", runtime: "docker" }}>
      <ProfileRunSettingsSection />
    </ScopeHarness>,
  );
  await pickLocal();
  expect(
    screen.getByRole("checkbox", {
      name: "I understand agents from this profile can read and change anything on this machine that the factory's user can.",
    }),
  ).toBeInTheDocument();
});

const identity: IdentityDraft = {
  agentRef: "a1b2c3d4",
  values: {
    displayName: "Ana",
    handle: "ana",
    description: "",
    reportsTo: "k7x2m9qd",
    color: null,
  },
  saved: {
    displayName: "Ana",
    handle: "ana",
    description: "",
    reportsTo: "k7x2m9qd",
    color: null,
  },
  set() {},
  changed: [],
  refused: null,
};
const runtimeRowAny = () => document.querySelector("[data-run-setting=runtime]") as HTMLElement;
