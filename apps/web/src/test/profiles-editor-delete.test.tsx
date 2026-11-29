import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { closeSheet } from "@/features/sheets/sheet-store";
import { json, type MockApi, mockApi } from "@/test/mock-api";
import { alice, renderApp } from "@/test/render-app";

vi.mock("@/components/code-editor/code-editor", () =>
  Promise.reject(new Error("Failed to fetch dynamically imported module")),
);
vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));
afterEach(() => {
  act(() => closeSheet());
  vi.unstubAllGlobals();
});

type Agent = { ref: string; handle: string; archived: boolean };
const agent = (n: number, archived = false): Agent => ({
  ref: `a${String(n).padStart(7, "0")}`,
  handle: `dev${n}`,
  archived,
});
const detail = (spawnableBy: Agent[] = []) => ({
  profile: {
    name: "designer",
    path: "/h/of/profiles/designer",
    issues: [],
    spawnableBy,
    avatar: { version: null, tooLarge: false },
    config: {
      displayName: "Designer",
      description: "Reviews designs.",
      permissionMode: "auto",
      skills: [],
      secrets: [],
      env: {},
    },
    files: [
      { file: "profile.yaml", content: "description: Reviews designs.\n", hash: "h-y1" },
      { file: "AGENTS.md", content: "# Designer\n", hash: "h-a1" },
      { file: "settings.json", content: "{}\n", hash: "h-s1" },
      { file: "mcp.json", content: null, hash: null },
    ],
  },
});
const inUse = (agents: Agent[]) =>
  json(
    {
      error: {
        code: "profile_in_use",
        message: `Can't delete designer: ${agents.map((a) => `<@${a.ref}|${a.handle}>`).join(", ")} may spawn it. Remove it from their Spawning first.`,
        agents,
      },
    },
    409,
  );

function setup(over: Record<string, () => Response> = {}, spawnableBy: Agent[] = []): MockApi {
  return mockApi({
    "GET /api/profiles/designer": () => json(detail(spawnableBy)),
    "GET /api/profiles/designer/config": () =>
      json({
        doc: { yaml: { description: "Reviews designs." }, settings: {}, mcp: { mcpServers: {} } },
        hashes: { "profile.yaml": "h-y1", "settings.json": "h-s1", "mcp.json": null },
        issues: [],
        bundledSkills: [],
      }),
    "GET /api/library/skills": () => json({ hostDir: "/s", groups: [] }),
    "GET /api/secrets": () => json({ secrets: [] }),
    "GET /api/profiles": () => json({ dir: "/p", profiles: [] }),
    ...over,
  });
}

async function pressDelete() {
  const r = renderApp("/profiles/designer", alice);
  await userEvent.click(await screen.findByRole("button", { name: "Delete…" }));
  return r;
}
const deletes = (api: MockApi) => api.calls.filter((c) => c.method === "DELETE");

test("a permitted delete is a destructive confirm naming the files; agents made from it are unaffected", async () => {
  const api = setup({ "DELETE /api/profiles/designer": () => json(null, 204) });
  const { router } = await pressDelete();
  const dialog = screen.getByRole("alertdialog", { name: "Delete profile designer?" });
  expect(dialog).toHaveTextContent("/h/of/profiles/designer");
  expect(dialog).toHaveTextContent("profile.yaml, AGENTS.md and settings.json");
  expect(dialog).toHaveTextContent("Agents already created from it are unaffected.");
  expect(deletes(api)).toHaveLength(0);
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete profile designer" }));
  expect(await screen.findByText("Deleted designer.")).toBeInTheDocument();
  expect(deletes(api)).toHaveLength(1);
  expect(router.state.location.pathname).toBe("/profiles");
});

test("a 409 turns the confirm into the refusal: the agents as links, archived marked, Close only", async () => {
  const blockers = [agent(1), agent(2, true)];
  const api = setup({ "DELETE /api/profiles/designer": () => inUse(blockers) });
  const { router } = await pressDelete();
  await userEvent.click(
    within(screen.getByRole("alertdialog")).getByRole("button", {
      name: "Delete profile designer",
    }),
  );
  const refusal = await screen.findByRole("alertdialog", { name: "Delete profile designer" });
  expect(refusal).toHaveTextContent(
    "Can't delete designer: @dev1, @dev2 (archived) may spawn it. Remove it from their Spawning first.",
  );
  expect(within(refusal).getByRole("link", { name: "@dev1" })).toHaveAttribute(
    "href",
    `/agents/${blockers[0]?.ref}/config`,
  );
  // Close only: no destructive action, no raw mention syntax.
  expect(
    within(refusal)
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["Close"]);
  expect(refusal).not.toHaveTextContent("<@");
  expect(deletes(api)).toHaveLength(1);
  await userEvent.click(within(refusal).getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(router.state.location.pathname).toBe("/profiles/designer");
});

test("agents the page already knows: Delete opens the refusal at once, capped at 8 with Show all", async () => {
  const blockers = Array.from({ length: 10 }, (_, i) => agent(i + 1));
  const api = setup({}, blockers);
  await pressDelete();
  const refusal = screen.getByRole("alertdialog", { name: "Delete profile designer" });
  expect(within(refusal).getAllByRole("link")).toHaveLength(8);
  expect(refusal).toHaveTextContent("@dev8 and 2 more may spawn it.");
  await userEvent.click(within(refusal).getByRole("button", { name: "Show all" }));
  expect(within(refusal).getAllByRole("link")).toHaveLength(10);
  expect(within(refusal).queryByRole("button", { name: "Show all" })).toBeNull();
  expect(deletes(api)).toHaveLength(0);
});
