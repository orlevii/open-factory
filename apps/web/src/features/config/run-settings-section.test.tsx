import type { AgentConfigResponse } from "@open-factory/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { installInputModality } from "@/lib/input-modality";
import { type HarnessProps, ScopeHarness } from "@/test/config-harness";
import { json, mockApi } from "@/test/mock-api";
import { renderInRouter } from "@/test/render-in-router";
import { RUN_SETTINGS_COPY } from "./messages";
import { RunSettingsSection } from "./run-settings-section";

let off = () => {};
let factory: Record<string, unknown>;
beforeEach(() => {
  off = installInputModality();
  factory = {
    warmWindowMinutes: 70,
    memberUpdateDebounceSeconds: 30,
    loopGuardMessages: 10,
    loopGuardWindowMinutes: 10,
    defaultRuntime: "docker",
    defaultModel: "opus",
    defaultEffort: "high",
    defaultCredential: "team-max",
    allowLocalRuntime: true,
    defaultImage: "ghcr.io/acme/base:latest",
    updatedAt: null,
    inheritors: { model: [], effort: [], image: [], credential: [] },
    updatedBy: null,
  };
  mockApi({
    "GET /api/settings/factory": () => json(factory),
    "GET /api/credentials": () =>
      json({
        credentials: [credential("team-max"), credential("personal")],
      }),
  });
});
afterEach(() => off());

const credential = (name: string) => ({
  name,
  kind: "oauth_token",
  lastVerifiedAt: null,
  lastError: null,
  expiresAt: null,
  rejected: false,
  usedBy: [],
  archivedUsedBy: [],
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
  sources: {
    model: "factory",
    effort: "agent",
    image: "factory",
    warmWindowMinutes: "factory",
    credential: "factory",
  },
};

function show(props: HarnessProps & { readOnly?: boolean } = {}) {
  return renderInRouter(
    <ScopeHarness yaml={{ runtime: "docker", effort: "low" }} effective={EFFECTIVE} {...props}>
      <RunSettingsSection />
    </ScopeHarness>,
  );
}

/** A run setting's row, found by its label. */
const row = (label: string) =>
  screen
    .getByText(label, { selector: "[data-run-setting] *" })
    .closest("[data-run-setting]") as HTMLElement;

test("an inherited model shows the factory default's value, 'Factory default' linked to Settings, and Override", async () => {
  show();
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const model = row("Model");
  expect(within(model).getByText("opus")).toBeInTheDocument();
  expect(within(model).getByRole("link", { name: "Factory default for model" })).toHaveAttribute(
    "href",
    "/settings/factory?default=model",
  );
  expect(within(model).getByRole("button", { name: "Override model" })).toBeInTheDocument();
  expect(within(model).queryByText(RUN_SETTINGS_COPY.setHere)).toBeNull();
});

test("a set row reads 'Set here', and 'Use default' removes the key from agent.yaml", async () => {
  const onYaml = vi.fn();
  show({ yaml: { runtime: "docker", model: "sonnet", effort: "low" }, onYaml });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const model = row("Model");
  expect(within(model).getByText(RUN_SETTINGS_COPY.setHere)).toBeInTheDocument();
  expect(within(model).getByRole("combobox", { name: "Model" })).toHaveTextContent("sonnet");
  await userEvent.click(within(model).getByRole("button", { name: "Use default model" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", effort: "low" });
  // The row is inherited again, with focus on its Override.
  const again = row("Model");
  expect(await within(again).findByText(RUN_SETTINGS_COPY.factoryDefault)).toBeInTheDocument();
  expect(within(again).getByRole("button", { name: "Override model" })).toHaveFocus();
});

test("Override writes the current default into agent.yaml and focuses its editor", async () => {
  const onYaml = vi.fn();
  show({ onYaml });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  await userEvent.click(await screen.findByRole("button", { name: "Override model" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", effort: "low", model: "opus" });
  expect(screen.getByRole("combobox", { name: "Model" })).toHaveFocus();
  expect(within(row("Model")).getByText(RUN_SETTINGS_COPY.setHere)).toBeInTheDocument();
});

test("Override with no factory default opens the editor and writes nothing until a pick", async () => {
  delete factory.defaultModel;
  const onYaml = vi.fn();
  show({ onYaml, effective: null });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(
    await within(row("Model")).findByText(RUN_SETTINGS_COPY.claudeDefault),
  ).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Override model" }));
  expect(onYaml).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("combobox", { name: "Model" }));
  await userEvent.click(await screen.findByRole("option", { name: "haiku" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", effort: "low", model: "haiku" });
});

test("rows: Model, Effort, Credential, Image, Warm window, then Runtime with a ghost Change", async () => {
  show();
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const labels = [...document.querySelectorAll("[data-run-setting]")].map((r) =>
    r.getAttribute("data-run-setting"),
  );
  expect(labels).toEqual([
    "model",
    "effort",
    "credential",
    "image",
    "warmWindowMinutes",
    "runtime",
  ]);
  const runtime = row("Runtime");
  expect(runtime).toHaveTextContent("Docker");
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
  expect(row("Runtime")).toHaveTextContent("Docker");
  expect(within(row("Runtime")).queryByRole("button")).toBeNull();
});

test("inherited values come from the factory's defaults, as the draft stands", async () => {
  show();
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(await within(row("Credential")).findByText("team-max")).toBeInTheDocument();
  expect(within(row("Image")).getByText("ghcr.io/acme/base:latest")).toBeInTheDocument();
  expect(within(row("Warm window")).getByText("70 minutes")).toBeInTheDocument();
  expect(within(row("Credential")).getByRole("link")).toHaveAttribute(
    "href",
    "/settings/factory?default=credential",
  );
});

test("an unparseable agent.yaml (a hand edit) shows the defaults with no actions, and never throws", async () => {
  show({ files: { "agent.yaml": "model: [\n" }, effective: null });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(await within(row("Model")).findByText("opus")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Override model" })).toBeNull();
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
    readOnly: true,
  });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  const value = (label: string) =>
    within(row(label)).getByText(label, { selector: "dt" }).nextElementSibling;
  expect(value("Model")).toHaveTextContent("sonnet");
  expect(value("Effort")).toHaveTextContent("low");
  expect(value("Credential")).toHaveTextContent("work");
  expect(value("Image")).toHaveTextContent("ghcr.io/acme/own:1");
  expect(value("Warm window")).toHaveTextContent("30 minutes");
  expect(screen.queryAllByRole("combobox")).toEqual([]);
  expect(screen.queryAllByRole("textbox")).toEqual([]);
  expect(screen.queryAllByRole("button")).toEqual([]);
});
