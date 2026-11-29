import type { ConfigDoc, TemplateConfigResponse } from "@open-factory/shared";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CONFIG_PAGE_COPY, CONFIG_PAGE_MSG, TEMPLATE_TAB_COPY } from "@/features/config/messages";
import { type Handler, json, type MockApi, mockApi } from "@/test/mock-api";
import { alice, renderApp } from "@/test/render-app";

// The editor's chunk fails, so each file tab is the textarea the editor falls back to.
vi.mock("@/components/code-editor/code-editor", () =>
  Promise.reject(new Error("Failed to fetch dynamically imported module")),
);
vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));
afterEach(() => vi.unstubAllGlobals());

const yamlError = { severity: "error", file: "template.yaml", message: "YAML: bad", line: 1 };
const SETTINGS = '{\n  "futureKey": { "x": [1, 2] }\n}\n';
const detail = (issues: unknown[] = [], settings = SETTINGS, hash = "h-s1") => ({
  template: {
    name: "dev",
    path: "/h/of/templates/dev",
    issues,
    avatar: { version: null, tooLarge: false },
    files: [
      { file: "template.yaml", content: "name: dev\n", hash: "h-y1" },
      { file: "AGENTS.md", content: "# Dev\n", hash: "h-a1" },
      { file: "settings.json", content: settings, hash },
      { file: "mcp.json", content: null, hash: null },
    ],
  },
});
// `futureKey`: a settings.json key the form doesn't know, which a form save must keep (AC 12).
// Env lives in template.yaml (spec §7.3): the form's Environment section reads it from the yaml part.
const DOC: ConfigDoc = {
  yaml: { env: { LOG_LEVEL: "debug" } },
  settings: { futureKey: { x: [1, 2] } },
  mcp: { mcpServers: {} },
};
const tcfg = (over: Partial<TemplateConfigResponse> = {}): TemplateConfigResponse => ({
  doc: DOC,
  hashes: { "template.yaml": "h-y1", "settings.json": "h-s1", "mcp.json": null },
  issues: [],
  localSkills: [],
  ...over,
});

let tpl: ReturnType<typeof detail>;
let config: TemplateConfigResponse;
let putConfig: Handler;
let api: MockApi;

beforeEach(() => {
  tpl = detail();
  config = tcfg();
  putConfig = () =>
    json({
      hashes: { "template.yaml": "h-y1", "settings.json": "h-s2", "mcp.json": null },
      issues: [],
    });
  api = mockApi({
    "GET /api/templates/dev": () => json(tpl),
    "GET /api/templates/dev/config": () => json(config),
    "PUT /api/templates/dev/config": (b, u) => putConfig(b, u),
    "PUT /api/templates/dev/files/settings.json": () => json({ hash: "h-s2", issues: [] }),
    "POST /api/templates/dev/validate": () => json({ issues: [] }),
    "GET /api/library/skills": () => json({ hostDir: "/s", groups: [] }),
    "GET /api/secrets": () => json({ secrets: [] }),
    "GET /api/templates": () => json({ dir: "/t", templates: [] }),
  });
});

const tab = (name: RegExp) => screen.getByRole("tab", { name });
const calls = (method: string, url: string) =>
  api.calls.filter((c) => c.method === method && c.url === url);
/** The footer of the tab on screen (Configuration stays mounted, hidden, behind a file tab). */
const footer = () =>
  document.querySelector("[role=tabpanel]:not([hidden]) [data-slot=page-footer]") as HTMLElement;

async function open() {
  const r = renderApp("/templates/dev", alice);
  await screen.findByRole("heading", { level: 2, name: "Model" });
  return r;
}
async function toFile(name: string) {
  await userEvent.click(tab(new RegExp(name.replace(".", "\\."))));
  return waitFor(() => {
    const t = screen.getByRole("textbox", { name }) as HTMLTextAreaElement;
    expect(t).toHaveAttribute("aria-labelledby");
    return t;
  });
}
const warmWindow = () => screen.getByRole("textbox", { name: "Warm window" });
const setWarmWindow = async (minutes: string) => {
  await userEvent.clear(warmWindow());
  await userEvent.type(warmWindow(), minutes);
};

test("a valid template opens on Configuration, first, set apart from the file tabs", async () => {
  await open();
  const tabs = screen.getAllByRole("tab");
  expect(tabs[0]).toHaveAccessibleName("Configuration");
  expect(tabs[0]).toHaveAttribute("aria-selected", "true");
  expect(tabs[0]?.nextElementSibling).toHaveAttribute("aria-hidden", "true");
  // Env from template.yaml, and no spawnable templates (can_spawn is gone).
  expect(screen.getByText("LOG_LEVEL")).toBeInTheDocument();
  expect(screen.queryByText(/Spawnable templates/)).toBeNull();
});

test("the template's own skills/ folders are bundled skill rows", async () => {
  config = tcfg({ localSkills: ["review"] });
  await open();
  const skills = screen.getByRole("heading", { level: 2, name: /^Skills/ }).closest("section");
  expect(within(skills as HTMLElement).getByText("review")).toBeInTheDocument();
  expect(within(skills as HTMLElement).getByText("bundled")).toBeInTheDocument();
});

test("a broken template opens on template.yaml, and its Configuration form is read-only", async () => {
  tpl = detail([yamlError]);
  config = tcfg({ doc: null });
  renderApp("/templates/dev", alice);
  await waitFor(() => expect(tab(/template\.yaml/)).toHaveAttribute("aria-selected", "true"));
  await userEvent.click(tab(/^Configuration/));
  expect(await screen.findByText(TEMPLATE_TAB_COPY.broken)).toBeInTheDocument();
  expect(warmWindow()).toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "Save changes" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
});

test("a dirty form makes the config file tabs read-only, and marks the Configuration tab", async () => {
  await open();
  await setWarmWindow("30");
  expect(tab(/^Configuration/)).toHaveAccessibleName(/^Configuration\s*\(unsaved\)$/);
  const settings = await toFile("settings.json");
  expect(settings).toHaveAttribute("readonly");
  expect(screen.getByText("Unsaved changes in Configuration.")).toBeInTheDocument();
  // AGENTS.md isn't configuration: it stays editable.
  await userEvent.click(tab(/AGENTS\.md/));
  expect(screen.queryByText("Unsaved changes in Configuration.")).toBeNull();
});

test("a dirty config file makes the form read-only, with a jump to it", async () => {
  await open();
  const settings = await toFile("settings.json");
  expect(footer()).not.toHaveAttribute("data-sticky");
  fireEvent.change(settings, { target: { value: `${SETTINGS} ` } });
  // The file tabs use the page footer too: sticky while dirty.
  expect(footer()).toHaveAttribute("data-sticky");
  await userEvent.click(tab(/^Configuration/));
  // Once: the footer's notice, which describes the held Save; the form only offers the jump.
  const line = await within(footer()).findByText(
    "settings.json has unsaved edits. Save or discard them first.",
  );
  const save = screen.getByRole("button", { name: "Save changes" });
  expect(save.getAttribute("aria-describedby")).toBe(line.id);
  expect(
    screen.getAllByText("settings.json has unsaved edits. Save or discard them first."),
  ).toHaveLength(1);
  expect(warmWindow()).toHaveAttribute("readonly");
  await userEvent.click(screen.getByRole("button", { name: "Open settings.json" }));
  expect(tab(/settings\.json/)).toHaveAttribute("aria-selected", "true");
});

test("after a file-tab save with the form clean, the form reloads silently", async () => {
  await open();
  const before = calls("GET", "/api/templates/dev/config").length;
  const settings = await toFile("settings.json");
  const next = '{\n  "futureKey": { "x": [1, 2, 3] }\n}\n';
  fireEvent.change(settings, { target: { value: next } });
  // What the form then reads (a stand-in for any change the files make to it).
  config = tcfg({
    doc: { ...DOC, yaml: { env: { FROM_FILE: "1" } }, settings: { futureKey: { x: [1, 2, 3] } } },
    hashes: { "template.yaml": "h-y1", "settings.json": "h-s2", "mcp.json": null },
  });
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() =>
    expect(calls("GET", "/api/templates/dev/config").length).toBeGreaterThan(before),
  );
  await userEvent.click(tab(/^Configuration/));
  expect(await screen.findByText("FROM_FILE")).toBeInTheDocument();
  // Silent: the form's footer shows no outcome and stays in the flow.
  expect(within(footer()).queryByRole("alert")).toBeEmptyDOMElement();
  expect(within(footer()).getAllByRole("status")[0]).toBeEmptyDOMElement();
  expect(footer()).not.toHaveAttribute("data-sticky");
});

test("a Configuration save sends the doc with the base hashes, then the file tabs read the files again", async () => {
  await open();
  await setWarmWindow("30");
  tpl = detail([], SETTINGS, "h-s2");
  tpl.template.files[0] = {
    file: "template.yaml",
    content: "name: dev\nwarm_window_minutes: 30\n",
    hash: "h-y2",
  };
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await within(footer()).findByText(CONFIG_PAGE_MSG.saved)).toBeInTheDocument();
  expect(calls("PUT", "/api/templates/dev/config")[0]?.body).toEqual({
    doc: { ...DOC, yaml: { env: { LOG_LEVEL: "debug" }, warm_window_minutes: 30 } },
    baseHashes: { "template.yaml": "h-y1", "settings.json": "h-s1", "mcp.json": null },
  });
  const yaml = await toFile("template.yaml");
  expect(yaml.value).toContain("warm_window_minutes: 30");
  expect(yaml).not.toHaveAttribute("readonly");
});

test("a second Configuration save sends the hashes the first one returned", async () => {
  await open();
  await setWarmWindow("30");
  // The server as the first save leaves it (the refetch after it reads this).
  config = tcfg({
    doc: { ...DOC, yaml: { ...DOC.yaml, warm_window_minutes: 30 } },
    hashes: { "template.yaml": "h-y1", "settings.json": "h-s2", "mcp.json": null },
  });
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await within(footer()).findByText(CONFIG_PAGE_MSG.saved)).toBeInTheDocument();
  await setWarmWindow("45");
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(calls("PUT", "/api/templates/dev/config")).toHaveLength(2));
  expect(calls("PUT", "/api/templates/dev/config")[1]?.body).toMatchObject({
    doc: { yaml: { warm_window_minutes: 45 } },
    baseHashes: { "template.yaml": "h-y1", "settings.json": "h-s2", "mcp.json": null },
  });
});

test("changed on disk: the stale line with Reload, which drops the edits and shows the files as they are", async () => {
  await open();
  await setWarmWindow("30");
  putConfig = () => json({ error: { code: "changed_on_disk", message: "Changed on disk." } }, 409);
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await within(footer()).findByText(CONFIG_PAGE_COPY.stale)).toBeInTheDocument();
  config = tcfg({
    doc: { ...DOC, yaml: { model: "opus", warm_window_minutes: 45 } },
    hashes: { "template.yaml": "h-y2", "settings.json": "h-s1", "mcp.json": null },
  });
  putConfig = () =>
    json({
      hashes: { "template.yaml": "h-y3", "settings.json": "h-s1", "mcp.json": null },
      issues: [],
    });
  await userEvent.click(within(footer()).getByRole("button", { name: "Reload" }));
  await waitFor(() => expect(within(footer()).queryByText(CONFIG_PAGE_COPY.stale)).toBeNull());
  expect(warmWindow()).toHaveValue("45");
  await setWarmWindow("50");
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(calls("PUT", "/api/templates/dev/config")).toHaveLength(2));
  expect(calls("PUT", "/api/templates/dev/config")[1]?.body).toEqual({
    doc: {
      yaml: { model: "opus", warm_window_minutes: 50 },
      settings: { futureKey: { x: [1, 2] } },
      mcp: { mcpServers: {} },
    },
    baseHashes: { "template.yaml": "h-y2", "settings.json": "h-s1", "mcp.json": null },
  });
});

test("Discard drops the edits", async () => {
  await open();
  await setWarmWindow("30");
  await userEvent.click(screen.getByRole("button", { name: "Discard" }));
  expect(warmWindow()).toHaveValue("");
  expect(within(footer()).getByText(CONFIG_PAGE_MSG.discarded)).toBeInTheDocument();
});

test("Discard drops a dismissed MCP server draft, and a draft survives a visit to mcp.json", async () => {
  await open();
  await userEvent.click(screen.getByRole("button", { name: "Add server" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "gh");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await userEvent.click(tab(/mcp\.json/));
  await userEvent.click(tab(/^Configuration/));
  await userEvent.click(screen.getByRole("button", { name: "Add server" }));
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("gh");
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await setWarmWindow("30");
  await userEvent.click(screen.getByRole("button", { name: "Discard" }));
  await userEvent.click(screen.getByRole("button", { name: "Add server" }));
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("");
});

test("the File select lists every tab with its marks, and choosing one selects that tab", async () => {
  tpl = detail([{ severity: "error", file: "settings.json", message: "JSON: bad", line: 1 }]);
  renderApp("/templates/dev", alice);
  // An error in settings.json opens template.yaml; the form (its doc mocked valid) is a click away.
  await userEvent.click(await screen.findByRole("tab", { name: /^Configuration/ }));
  await screen.findByRole("heading", { level: 2, name: "Model" });
  await setWarmWindow("30");
  const picker = screen.getByRole("combobox", { name: "File" });
  await userEvent.click(picker);
  const names = screen.getAllByRole("option").map((o) => o.textContent);
  expect(names).toEqual([
    "Configuration (unsaved)",
    "template.yaml",
    "AGENTS.md",
    "settings.json (has errors)",
    "mcp.json",
  ]);
  await userEvent.click(screen.getByRole("option", { name: "AGENTS.md" }));
  expect(tab(/AGENTS\.md/)).toHaveAttribute("aria-selected", "true");
});
