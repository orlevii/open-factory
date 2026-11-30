import type { ProfileIssue } from "@open-factory/shared";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ProfileConfigForm } from "@/features/profiles/profile-config-tab";
import { installInputModality } from "@/lib/input-modality";
import { DraftHarness, type HarnessProps } from "@/test/config-harness";
import { json, mockApi } from "@/test/mock-api";
import { renderInRouter } from "@/test/render-in-router";
import { AgentConfigForm } from "./config-form";
import type { RawTarget } from "./scope";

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
        inheritors: { model: [], effort: [], image: [], credential: [] },
        updatedBy: null,
      }),
  });
});
afterEach(() => off());

const issue = (over: Partial<ProfileIssue> & Pick<ProfileIssue, "message">): ProfileIssue => ({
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
  expect(headings()).toEqual([
    "Run settings",
    "Kits",
    "Environment and secrets",
    "MCP servers",
    "Skills",
    "Projects",
    "Permissions and harness settings",
    "Persona",
    "Spawning",
  ]);
});

test("the profile's form: its identity, then Run settings without a credential (an unset model reads Claude Code default); no projects, persona or spawning", async () => {
  renderInRouter(
    <DraftHarness yaml={{ description: "Reviews designs." }}>
      {(d) => <ProfileConfigForm {...d} name="designer" />}
    </DraftHarness>,
  );
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(headings()).toEqual([
    "Profile",
    "Run settings",
    "Kits",
    "Environment and secrets",
    "MCP servers",
    "Skills",
    "Permissions and harness settings",
  ]);
  expect(screen.getByRole("textbox", { name: "Description" })).toHaveValue("Reviews designs.");
  expect(screen.getByRole("textbox", { name: "Display name" })).toHaveAttribute(
    "placeholder",
    "designer",
  );
  expect(screen.getByText("Can't be changed later.")).toBeInTheDocument();
  expect(screen.queryByText("Credential")).toBeNull();
  expect(await screen.findByRole("combobox", { name: "Model" })).toHaveTextContent(
    "Claude Code default",
  );
  expect(screen.queryByRole("link", { name: "Factory default for model" })).toBeNull();
});

test("issues no field owns are listed at the top with 'Show in file' to their file and line; owned ones land on their field", async () => {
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
  // The issues block and every section render over the unparsed file (its lists read empty); none throws.
  expect(headings()).toHaveLength(10);
  expect(screen.getByText("Off")).toBeInTheDocument();
});

test("read-only: a set row's value is text and no row offers an action", async () => {
  showAgent({ yaml: { runtime: "docker", model: "sonnet" }, readOnly: true });
  await screen.findByRole("heading", { level: 2, name: "Run settings" });
  expect(screen.queryByRole("combobox", { name: "Model" })).toBeNull();
  expect(screen.getByText("Model", { selector: "dt" }).nextElementSibling).toHaveTextContent(
    "sonnet",
  );
  expect(screen.queryByRole("button", { name: /^(Override|Use default)/ })).toBeNull();
});
