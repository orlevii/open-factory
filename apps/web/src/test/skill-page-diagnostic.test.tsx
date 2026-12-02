import { screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { hostGroup, library, skill } from "@/features/skills/fixtures";
import { json, mockApi } from "@/test/mock-api";
import { alice, renderApp } from "@/test/render-app";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));
// The CodeMirror diagnostic (a lint tooltip) can't be read in jsdom: show what the page hands the file browser.
vi.mock("@/features/files/file-browser", () => ({
  FileBrowser: ({ forceSource }: { forceSource?: { diagnostics: { message: string }[] } }) => (
    <output data-testid="diagnostic">{forceSource?.diagnostics[0]?.message}</output>
  ),
}));

test("the frontmatter diagnostic handed to the editor shows hostile characters as tokens", async () => {
  mockApi({
    "GET /api/library/skills": () => json(library([hostGroup([skill("tdd")])])),
    "GET /api/library/skills/host/tdd": () =>
      json({
        ...skill("tdd"),
        group: "host",
        hooks: [],
        users: { agents: [], profiles: [], kits: [] },
        frontmatter: [],
        frontmatterError: "bad‮indent​",
        files: { shown: 1, total: 1 },
      }),
  });
  renderApp("/skills/host/tdd/SKILL.md", alice);
  expect(await screen.findByTestId("diagnostic")).toHaveTextContent("bad⟨U+202E⟩indent⟨U+200B⟩");
});
