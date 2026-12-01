import type {
  AgentConfigResponse,
  AgentSummary,
  ConfigureAgentResponse,
} from "@open-factory/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { notify } from "@/components/ui/toaster";
import { resetRestartLatch } from "@/features/agents/lifecycle";
import { CONFIG_PAGE_MSG } from "@/features/config/messages";
import { type Handler, json, type MockApi, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { agentSummary, detail } from "@/test/session-fixtures";

// The editor's chunk fails, so a raw tab is the textarea the page falls back to.
vi.mock("@/components/code-editor/code-editor", () =>
  Promise.reject(new Error("Failed to fetch dynamically imported module")),
);
vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));
vi.mock("@/components/ui/toaster", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/toaster")>()),
  notify: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(notify).mockClear();
  resetRestartLatch();
});

const ANA = refFor("ana");
const file = (content: string | null, hash: string | null) => ({ content, hash });
const identity = (handle: string, version: string): AgentConfigResponse["identity"] => ({
  values: {
    displayName: "Ana",
    handle,
    description: "Reviews code.",
    reportsTo: { kind: "human", ref: refFor("or"), handle: "or" },
    color: null,
    manageOrg: false,
  },
  version,
});
const cfg = (over: Partial<AgentConfigResponse> = {}): AgentConfigResponse => ({
  files: {
    "agent.yaml": file("runtime: docker\nmodel: sonnet\n", "h-yaml"),
    "AGENTS.md": file("You review.\n", "h-md"),
    "settings.json": file(null, null),
    "mcp.json": file(null, null),
  },
  issues: [],
  identity: identity("ana", "v1"),
  effective: null,
  status: null,
  changes: [],
  bundledSkills: [],
  capabilities: null,
  spawnedFrom: null,
  ...over,
});

let agent: Partial<AgentSummary>;
let config: AgentConfigResponse;
let put: Handler;
let api: MockApi;
let others: AgentSummary[];

/** A save that renames @ana to `to`: the identity at its next version, and a restart asked. */
const renameTo = (to: string, version: string) => () => {
  agent = { ...agent, handle: to };
  config = cfg({ identity: identity(to, version), status: "restarting" });
  return json({
    agent: agentSummary({ ...agent, ref: ANA }),
    identity: config.identity,
    saved: { identity: true, files: false },
    restart: { self: true, reports: 0 },
  } satisfies ConfigureAgentResponse);
};

beforeEach(() => {
  agent = { ref: ANA, handle: "ana", displayName: "Ana", status: "working" };
  config = cfg();
  others = [];
  put = renameTo("bob", "v2");
  api = mockApi({
    [`GET /api/agents/${ANA}`]: () => json(detail(agent)),
    [`GET /api/agents/${ANA}/config`]: () => json(config),
    [`PUT /api/agents/${ANA}/configure`]: (b, u) => put(b, u),
    "GET /api/agents?ended=exclude": () =>
      json({ agents: [agentSummary(agent), ...others], running: { count: 1 } }),
    "GET /api/settings/factory": () =>
      json({
        warmWindowMinutes: 70,
        memberUpdateDebounceSeconds: 30,
        loopGuardMessages: 10,
        loopGuardWindowMinutes: 10,
        defaultRuntime: "docker",
        defaultModel: "opus",
        defaultCredential: "team-max",
        allowLocalRuntime: true,
        defaultImage: "ghcr.io/acme/base:latest",
        updatedAt: null,
        inheritors: { model: [], effort: [], image: [], credential: [] },
        updatedBy: null,
      }),
    "GET /api/credentials": () => json({ credentials: [] }),
  });
});

const puts = () => api.calls.filter((c) => c.method === "PUT");
const footer = () => document.querySelector("[data-slot=page-footer]") as HTMLElement;
const save = () => screen.getByRole("button", { name: "Save changes" });
const status = () => document.querySelector("[data-slot=config-status]") as HTMLElement;
const displayName = () => screen.getByRole("textbox", { name: "Display name" });

async function open() {
  renderApp(`/agents/${ANA}/config`, alice);
  await screen.findByRole("heading", { level: 2, name: "Identity" });
}

async function rename(to: string) {
  await userEvent.click(screen.getByRole("button", { name: "Change" }));
  const handle = screen.getByRole("textbox", { name: "Handle" });
  await userEvent.clear(handle);
  await userEvent.type(handle, to);
}

test("after a rename, the status region reads the rename line first, then Restarting when idle.; no toast", async () => {
  await open();
  await rename("bob");
  await userEvent.click(save());
  await waitFor(() => expect(status()).toHaveTextContent("@ana is now @bob"));
  expect(status()).toHaveAttribute("role", "status");
  const undo = within(status()).getByRole("button", { name: "Undo rename to @bob" });
  expect(undo).toHaveTextContent("Undo");
  // An action, not muted text: ink, a ghost button with the 40px touch hit area.
  expect(undo.className).toContain("text-foreground");
  expect(undo).toHaveAttribute("data-variant", "ghost");
  expect(undo.className).toContain("hit-40");
  await waitFor(() => expect(status()).toHaveTextContent(CONFIG_PAGE_MSG.restartingWhenIdle));
  const text = status().textContent ?? "";
  expect(text.indexOf("@ana is now @bob")).toBeLessThan(
    text.indexOf(CONFIG_PAGE_MSG.restartingWhenIdle),
  );
  expect(notify).not.toHaveBeenCalled();
});

test("Undo sends the old handle at the new version as its own write; the restart state stays", async () => {
  await open();
  await rename("bob");
  await userEvent.click(save());
  const undo = await within(status()).findByRole("button", { name: "Undo rename to @bob" });
  put = renameTo("ana", "v3");
  await userEvent.click(undo);
  await waitFor(() => expect(puts()).toHaveLength(2));
  expect(puts()[1]?.body).toEqual({ identity: { handle: "ana", version: "v2" } });
  await waitFor(() => expect(status()).not.toHaveTextContent("is now"));
  expect(status()).toHaveTextContent(CONFIG_PAGE_MSG.restartingWhenIdle);
  expect(notify).not.toHaveBeenCalled();
});

test("a successful Undo moves focus to the handle line's Change (the Undo button goes away)", async () => {
  await open();
  await rename("bob");
  await userEvent.click(save());
  const undo = await within(status()).findByRole("button", { name: "Undo rename to @bob" });
  put = renameTo("ana", "v3");
  await userEvent.click(undo);
  await waitFor(() => expect(status()).not.toHaveTextContent("is now"));
  const section = document.getElementById("identity") as HTMLElement;
  await waitFor(() =>
    expect(within(section).getByRole("button", { name: "Change" })).toHaveFocus(),
  );
});

test("Undo's failure shows on the rename line", async () => {
  await open();
  await rename("bob");
  await userEvent.click(save());
  const undo = await within(status()).findByRole("button", { name: "Undo rename to @bob" });
  put = () =>
    json(
      {
        error: {
          code: "handle_taken",
          message: "Handle taken.",
          fields: { handle: "Handle taken." },
        },
      },
      409,
    );
  await userEvent.click(undo);
  await waitFor(() => expect(status()).toHaveTextContent("Handle taken."));
  expect(status()).toHaveTextContent("@ana is now @bob");
});

test("a saved rename closes the handle editor: Handle @bob · Change, and Undo is a ghost button with a touch hit area", async () => {
  await open();
  await rename("bob");
  await userEvent.click(save());
  await waitFor(() => expect(status()).toHaveTextContent("@ana is now @bob"));
  const section = document.getElementById("identity") as HTMLElement;
  await waitFor(() =>
    expect(within(section).queryByRole("textbox", { name: "Handle" })).toBeNull(),
  );
  expect(within(section).getByText("@bob")).toBeInTheDocument();
  expect(within(section).getByRole("button", { name: "Change" })).toBeInTheDocument();
  const undo = within(status()).getByRole("button", { name: "Undo rename to @bob" });
  expect(undo).toHaveAttribute("data-variant", "ghost");
  expect(undo.className).toContain("hit-40");
  expect(undo.className).toContain("text-[0.8125rem]");
});

test("a successful Undo says so in the status region: Handle is @ana again.", async () => {
  await open();
  await rename("bob");
  await userEvent.click(save());
  const undo = await within(status()).findByRole("button", { name: "Undo rename to @bob" });
  put = renameTo("ana", "v3");
  await userEvent.click(undo);
  await waitFor(() => expect(status()).toHaveTextContent("Handle is @ana again."));
  expect(status()).not.toHaveTextContent("is now");
  // The next edit ends it, like the rename line.
  await userEvent.type(displayName(), "!");
  expect(status()).not.toHaveTextContent("again");
});

test("while Undo's write is in flight the identity is read-only; an edit after it saves at the Undo's version", async () => {
  await open();
  await rename("bob");
  await userEvent.click(save());
  const undo = await within(status()).findByRole("button", { name: "Undo rename to @bob" });
  let release = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const back = renameTo("ana", "v3");
  put = async () => {
    await gate;
    return back();
  };
  await userEvent.click(undo);
  await waitFor(() => expect(puts()).toHaveLength(2));
  await userEvent.type(displayName(), "!");
  expect(displayName()).toHaveValue("Ana");
  expect(displayName()).toHaveAttribute("readonly");
  release();
  await waitFor(() => expect(status()).toHaveTextContent("Handle is @ana again."));
  await waitFor(() => expect(displayName()).not.toHaveAttribute("readonly"));
  put = () =>
    json({
      agent: agentSummary({ ...agent, ref: ANA, displayName: "Ana!" }),
      identity: {
        ...identity("ana", "v4"),
        values: { ...identity("ana", "v4").values, displayName: "Ana!" },
      },
      saved: { identity: true, files: false },
      restart: { self: true, reports: 0 },
    } satisfies ConfigureAgentResponse);
  await userEvent.type(displayName(), "!");
  await userEvent.click(save());
  await waitFor(() => expect(puts()).toHaveLength(3));
  expect(puts()[2]?.body).toEqual({ identity: { displayName: "Ana!", version: "v3" } });
});

test("Esc in the handle input puts the handle back and returns focus to Change", async () => {
  await open();
  await rename("bob");
  await userEvent.keyboard("{Escape}");
  const section = document.getElementById("identity") as HTMLElement;
  expect(within(section).queryByRole("textbox", { name: "Handle" })).toBeNull();
  expect(within(section).getByRole("button", { name: "Change" })).toHaveFocus();
  expect(within(section).getByText("@ana")).toBeInTheDocument();
});

test("the handle line is set in rem, and Change is a ghost button that grows to 40px on touch", async () => {
  await open();
  const change = screen.getByRole("button", { name: "Change" });
  expect(change).toHaveAttribute("data-variant", "ghost");
  expect(change.className).toContain("pointer-coarse:min-h-10");
  const line = change.closest("p") as HTMLElement;
  expect(line.className).toContain("text-[0.8125rem]");
  expect(line.className).not.toMatch(/text-\[\d+px\]/);
});

test("the next edit ends the rename line", async () => {
  await open();
  await rename("bob");
  await userEvent.click(save());
  await waitFor(() => expect(status()).toHaveTextContent("@ana is now @bob"));
  await userEvent.type(displayName(), "!");
  expect(status()).not.toHaveTextContent("is now");
});

test("before saving, the outcome line names the saved handle and the running reports", async () => {
  others = [
    agentSummary({
      handle: "r1",
      status: "idle",
      reportsTo: { kind: "agent", ref: ANA, handle: "ana" },
    }),
    agentSummary({
      handle: "r2",
      status: "working",
      reportsTo: { kind: "agent", ref: ANA, handle: "ana" },
    }),
    agentSummary({
      handle: "r3",
      status: "hibernated",
      reportsTo: { kind: "agent", ref: ANA, handle: "ana" },
    }),
    agentSummary({ handle: "x", status: "idle" }),
  ];
  await open();
  await rename("bob");
  await waitFor(() =>
    expect(
      within(footer()).getByText("Restarts @ana and 2 running reports when idle."),
    ).toBeInTheDocument(),
  );
});

test("colour only: Saves without a restart.", async () => {
  await open();
  const swatches = within(screen.getByRole("radiogroup")).getAllByRole("radio");
  const other = swatches.find((s) => s.getAttribute("aria-checked") !== "true") as HTMLElement;
  await userEvent.click(other);
  expect(within(footer()).getByText("Saves without a restart.")).toBeInTheDocument();
});

test("colour only on an agent that isn't running: still Saves without a restart. (colour wins)", async () => {
  agent = { ...agent, status: "hibernated" };
  await open();
  const swatches = within(screen.getByRole("radiogroup")).getAllByRole("radio");
  const other = swatches.find((s) => s.getAttribute("aria-checked") !== "true") as HTMLElement;
  await userEvent.click(other);
  expect(within(footer()).getByText("Saves without a restart.")).toBeInTheDocument();
  // Anything else on a hibernated agent applies at its next start.
  await userEvent.type(displayName(), "!");
  expect(within(footer()).getByText("Applies at next start.")).toBeInTheDocument();
});

test("a rate-limited agent is running (the server restarts it), and so is a rate-limited report", async () => {
  agent = { ...agent, status: "rate_limited" };
  others = [
    agentSummary({
      handle: "r1",
      status: "rate_limited",
      reportsTo: { kind: "agent", ref: ANA, handle: "ana" },
    }),
  ];
  await open();
  await userEvent.type(displayName(), "!");
  await waitFor(() =>
    expect(
      within(footer()).getByText("Restarts @ana and 1 running report when idle."),
    ).toBeInTheDocument(),
  );
});

test("a draft that changes a field and puts it back is clean: no outcome line, no dirty footer", async () => {
  await open();
  await userEvent.type(displayName(), "!");
  expect(within(footer()).getByText("Restarts @ana when idle.")).toBeInTheDocument();
  await userEvent.type(displayName(), "{Backspace}");
  expect(within(footer()).queryByText("Restarts @ana when idle.")).toBeNull();
  expect(footer()).not.toHaveAttribute("data-sticky");
});
