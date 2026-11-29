import type { TemplateIssue } from "@open-factory/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { installInputModality } from "@/lib/input-modality";
import { DraftHarness, type HarnessProps } from "@/test/config-harness";
import { json, mockApi } from "@/test/mock-api";
import { renderInRouter } from "@/test/render-in-router";
import { AgentConfigForm, TemplateConfigForm } from "./config-form";
import type { RawTarget } from "./scope";

// The capability sections are Task 20's (their own tests); here they stand in by their headings, so this file covers
// the form's composition: which sections, in which order, and the issues no field owns.
vi.mock("./environment-section", () => ({
  EnvironmentSection: () => <h2>Environment</h2>,
}));
vi.mock("./mcp-section", () => ({ McpSection: () => <h2>MCP servers</h2> }));
vi.mock("./skills-section", () => ({ SkillsSection: () => <h2>Skills</h2> }));
vi.mock("./behavior-section", () => ({ BehaviorSection: () => <h2>Behavior</h2> }));

let off = () => {};
beforeEach(() => {
  off = installInputModality();
  mockApi({
    "GET /api/settings/factory": () =>
      json({
        warmWindowMinutes: 70,
        memberUpdateDebounceSeconds: 30,
        loopGuardMessages: 10,
        loopGuardWindowMinutes: 10,
        defaultRuntime: "docker",
        defaultModel: "opus",
        allowLocalRuntime: true,
        defaultImage: "ghcr.io/acme/base:latest",
        updatedAt: null,
        updatedBy: null,
      }),
  });
});
afterEach(() => off());

const issue = (over: Partial<TemplateIssue> & Pick<TemplateIssue, "message">): TemplateIssue => ({
  severity: "error",
  file: "agent.yaml",
  ...over,
});

function showAgent(
  props: HarnessProps & { readOnly?: boolean; onShowRaw?: (at: RawTarget) => void } = {},
) {
  const { readOnly, onShowRaw, ...draft } = props;
  return renderInRouter(
    <DraftHarness yaml={{ runtime: "docker" }} {...draft}>
      {(d) => <AgentConfigForm {...d} readOnly={readOnly} onShowRaw={onShowRaw} />}
    </DraftHarness>,
  );
}

const headings = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);

test("the agent's form: Run settings first, then its sections; no Runtime or Model section of its own", async () => {
  showAgent();
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(headings()).toEqual(["Run settings", "Environment", "MCP servers", "Skills", "Behavior"]);
});

test("the template's form keeps Runtime and Model, whose unset item is Claude Code default", async () => {
  renderInRouter(
    <DraftHarness yaml={{ runtime: "docker" }}>
      {(d) => <TemplateConfigForm {...d} />}
    </DraftHarness>,
  );
  await screen.findByRole("heading", { level: 2, name: "Runtime" });
  expect(headings()).toEqual([
    "Runtime",
    "Model",
    "Skills",
    "MCP servers",
    "Environment",
    "Behavior",
  ]);
  expect(screen.getByRole("combobox", { name: "Model" })).toHaveTextContent("Claude Code default");
  expect(screen.queryByText("Run settings")).toBeNull();
});

test("issues no field owns are listed at the top with 'Show in Raw JSON' to their file and line; owned ones land on their field", async () => {
  const onShowRaw = vi.fn();
  showAgent({
    yaml: { runtime: "docker", model: "sonnet" },
    onShowRaw,
    issues: [
      issue({ message: "Unknown key colour.", line: 4 }),
      issue({ file: "settings.json", path: "permissions.allow.0", message: "Not a rule." }),
      issue({ path: "model", message: "Not a model here." }),
    ],
  });
  const block = (await screen.findByText("Issues the form can't show")).closest(
    "section",
  ) as HTMLElement;
  expect(within(block).getByText("Unknown key colour.")).toBeInTheDocument();
  expect(within(block).getByText("Not a rule.")).toBeInTheDocument();
  expect(within(block).queryByText("Not a model here.")).toBeNull();
  expect(document.getElementById("field-model-error")).toHaveTextContent("Not a model here.");
  await userEvent.click(
    within(block).getAllByRole("button", { name: "Show in file" })[0] as HTMLElement,
  );
  expect(onShowRaw).toHaveBeenCalledWith({ file: "agent.yaml", line: 4 });
});

test("no issues, no block", async () => {
  showAgent();
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(screen.queryByText("Issues the form can't show")).toBeNull();
});

test("a hand-edited agent.yaml that doesn't parse: the form renders, its issue listed, nothing throws", async () => {
  showAgent({
    files: { "agent.yaml": "runtime: docker\nmodel: [\n" },
    issues: [issue({ message: "agent.yaml isn't valid YAML.", line: 2 })],
    effective: null,
  });
  expect(await screen.findByText("agent.yaml isn't valid YAML.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 2, name: "Run settings" })).toBeInTheDocument();
});

test("read-only: a set row's editor is disabled and no row offers an action", async () => {
  showAgent({ yaml: { runtime: "docker", model: "sonnet" }, readOnly: true });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(screen.getByRole("combobox", { name: "Model" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: /^(Override|Use default)/ })).toBeNull();
});
