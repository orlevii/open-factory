import type { TemplateIssue } from "@open-factory/shared";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getSheetState, resetSheets } from "@/features/sheets/sheet-store";
import { installInputModality } from "@/lib/input-modality";
import { type HarnessProps, ScopeHarness } from "@/test/config-harness";
import { json, mockApi } from "@/test/mock-api";
import { EnvironmentSection } from "./environment-section";
import { CONFIG_FIELD_MSG } from "./messages";

let off = () => {};
beforeEach(() => {
  off = installInputModality();
  resetSheets();
  mockApi({
    "GET /api/secrets": () =>
      json({
        secrets: ["GH_TOKEN", "NPM_TOKEN"].map((name) => ({
          name,
          updatedAt: "2026-11-01T00:00:00Z",
          usedBy: [],
          archivedUsedBy: [],
        })),
      }),
  });
});
afterEach(() => off());

function show(props: HarnessProps & { readOnly?: boolean } = {}) {
  const { readOnly, ...draft } = props;
  return render(
    <ScopeHarness yaml={{ runtime: "docker" }} readOnly={readOnly} {...draft}>
      <EnvironmentSection />
    </ScopeHarness>,
  );
}

const section = () => screen.getByRole("region", { name: "Environment and secrets" });
const nameBox = () => screen.getByRole("textbox", { name: "Add variable name" });
const valueBox = () => screen.getByRole("textbox", { name: "Add variable value" });
const note = () => document.getElementById("field-env-error");

test("adding env LOG_LEVEL writes env.LOG_LEVEL in the yaml draft; its value edits in place; remove drops it", async () => {
  const onYaml = vi.fn();
  show({ onYaml });
  await userEvent.type(nameBox(), "LOG_LEVEL");
  await userEvent.type(valueBox(), "debug{Enter}");
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", env: { LOG_LEVEL: "debug" } });
  expect(nameBox()).toHaveFocus();
  await userEvent.type(screen.getByRole("textbox", { name: "Value of LOG_LEVEL" }), "!");
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", env: { LOG_LEVEL: "debug!" } });
  await userEvent.click(screen.getByRole("button", { name: "Remove variable LOG_LEVEL" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker" });
});

test("one This agent group: env literals and secret names from agent.yaml, counted once; settings.json env isn't read", () => {
  show({
    yaml: { runtime: "docker", env: { LOG_LEVEL: "debug" }, secrets: ["GH_TOKEN"] },
    files: { "settings.json": '{ "env": { "FROM_SETTINGS": "x" } }\n' },
  });
  const s = section();
  expect(within(s).getByText("This agent · 2")).toBeInTheDocument();
  expect(within(s).getByRole("textbox", { name: "Value of LOG_LEVEL" })).toHaveValue("debug");
  expect(within(s).getByText("GH_TOKEN")).toBeInTheDocument();
  expect(within(s).queryByText("FROM_SETTINGS")).toBeNull();
  expect(within(s).queryByText(/From template/)).toBeNull();
});

test.each([
  ["OPEN_FACTORY_TOKEN", "Reserved by the factory."],
  ["PATH", "Reserved by the factory."],
  ["bad-name", "Use A–Z, 0–9 and _."],
])("the env name %s is refused: %s", async (name, message) => {
  const onYaml = vi.fn();
  show({ onYaml });
  await userEvent.type(nameBox(), `${name}{Enter}`);
  expect(note()).toHaveTextContent(message);
  expect(onYaml).not.toHaveBeenCalled();
});

test("a name already set here, as a literal or a secret, is refused: Already set here: pick one.", async () => {
  const onYaml = vi.fn();
  show({ yaml: { runtime: "docker", secrets: ["GH_TOKEN"] }, onYaml });
  await userEvent.type(nameBox(), "GH_TOKEN{Enter}");
  expect(note()).toHaveTextContent(CONFIG_FIELD_MSG.alreadySetHere);
  expect(CONFIG_FIELD_MSG.alreadySetHere).toBe("Already set here: pick one.");
  expect(onYaml).not.toHaveBeenCalled();
});

test("a picked secret is added to secrets; a name set as a literal isn't offered", async () => {
  const onYaml = vi.fn();
  show({ yaml: { runtime: "docker", env: { NPM_TOKEN: "x" } }, onYaml });
  await userEvent.click(screen.getByRole("combobox", { name: "Add secret" }));
  const list = await screen.findByRole("listbox");
  expect(within(list).queryByRole("option", { name: "NPM_TOKEN" })).toBeNull();
  await userEvent.click(within(list).getByRole("option", { name: "GH_TOKEN" }));
  expect(onYaml).toHaveBeenLastCalledWith({
    runtime: "docker",
    env: { NPM_TOKEN: "x" },
    secrets: ["GH_TOKEN"],
  });
  await userEvent.click(screen.getByRole("button", { name: "Remove secret GH_TOKEN" }));
  expect(onYaml).toHaveBeenLastCalledWith({ runtime: "docker", env: { NPM_TOKEN: "x" } });
});

test("New secret opens the add-secret sheet", async () => {
  show();
  await userEvent.click(screen.getByRole("button", { name: "New secret" }));
  expect(getSheetState().parent).toMatchObject({ kind: "add-secret" });
});

test("a reserved name made in the file shows the error on its row, literal and secret", () => {
  show({
    yaml: { runtime: "docker", env: { ANTHROPIC_API_KEY: "x" }, secrets: ["CLAUDE_CONFIG_DIR"] },
  });
  expect(screen.getAllByText("Reserved by the factory.")).toHaveLength(2);
});

test("server issues land under their rows: env by name, secrets by index", () => {
  const issue = (path: string, message: string): TemplateIssue => ({
    severity: "error",
    file: "agent.yaml",
    path,
    message,
  });
  show({
    yaml: { runtime: "docker", env: { LOG: "debug" }, secrets: ["GH_TOKEN", "GONE"] },
    issues: [issue("env.LOG", "Bad env."), issue("secrets.1", "Secret GONE isn't set.")],
  });
  const row = (n: string) => screen.getByText(n, { selector: "span" }).closest("li") as HTMLElement;
  expect(within(row("LOG")).getByText("Bad env.")).toBeInTheDocument();
  expect(within(row("GONE")).getByText("Secret GONE isn't set.")).toBeInTheDocument();
});

test("a value is shown only inside its own input; read-only shows no add row and no remove", () => {
  show({ yaml: { runtime: "docker", env: { LOG: "debug" } }, readOnly: true });
  expect(screen.queryByRole("textbox", { name: "Add variable name" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Value of LOG" })).toHaveAttribute("readonly");
});

test("removing one of a repeated secret name (Raw JSON made it) keeps the other row", async () => {
  const onYaml = vi.fn();
  show({ yaml: { runtime: "docker", secrets: ["GH_TOKEN", "NPM_TOKEN", "GH_TOKEN"] }, onYaml });
  const rows = await screen.findAllByRole("button", { name: /^Remove secret/ });
  await userEvent.click(rows[2] as HTMLElement);
  expect(onYaml).toHaveBeenLastCalledWith({
    runtime: "docker",
    secrets: ["GH_TOKEN", "NPM_TOKEN"],
  });
});
