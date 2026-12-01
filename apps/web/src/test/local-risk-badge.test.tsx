import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { harnessesBothBody } from "@/test/agent-screens-fixtures";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { conversation, detail } from "@/test/session-fixtures";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));
const json = (data: unknown) =>
  new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });

let agent: Parameters<typeof detail>[0];
beforeEach(() => {
  agent = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith(`/api/agents/${refFor("dev")}/events`)) return json(conversation());
      if (url === `/api/agents/${refFor("dev")}`) return json(detail(agent));
      if (url === "/api/harnesses") return json(harnessesBothBody);
      return new Response(JSON.stringify({ error: { code: "not_found" } }), { status: 404 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

async function open() {
  renderApp(`/agents/${refFor("dev")}/session`, alice);
  return screen.findByRole("banner");
}

test("a local Codex agent's header subtitle reads Codex · Local ⚠ full access, the icon named Warning", async () => {
  agent = { harness: "codex", runtime: "local" };
  const header = await open();
  const sub = await within(header).findByText(/full access/);
  expect(sub.parentElement).toHaveTextContent("Codex · Local full access");
  expect(within(header).getByRole("img", { name: "Warning" })).toBeInTheDocument();
});

test("a local run on a harness with no localRisk, and a Docker Codex agent, show no badge", async () => {
  agent = { harness: "claude", runtime: "local" };
  const header = await open();
  await screen.findByText("Two entries.");
  expect(within(header).queryByText(/full access/)).toBeNull();
});

test("a Docker Codex agent shows no badge in the header", async () => {
  agent = { harness: "codex", runtime: "docker" };
  const header = await open();
  await screen.findByText("Two entries.");
  expect(within(header).queryByRole("img", { name: "Warning" })).toBeNull();
});

test("Agent details carries the Local · full access badge for a local Codex agent", async () => {
  agent = { harness: "codex", runtime: "local" };
  await open();
  const toggle = screen.getByRole("button", { name: "Agent details" });
  if (toggle.getAttribute("aria-expanded") !== "true") await userEvent.click(toggle);
  const panel = await waitFor(() => {
    const el = document.getElementById("agent-details");
    expect(el).not.toBeNull();
    return el as HTMLElement;
  });
  expect(await within(panel).findByText("Local · full access")).toBeInTheDocument();
  expect(within(panel).getByRole("img", { name: "Warning" })).toBeInTheDocument();
});
