import { screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { hostGroup, library, skill } from "@/features/skills/fixtures";
import { entry, listing, textFile } from "@/test/files-fixtures";
import { json, mockApi } from "@/test/mock-api";
import { stubPageWidth } from "@/test/page-width";
import { alice, renderApp } from "@/test/render-app";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));

Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;

test("a SKILL.md whose front matter doesn't parse shows the frontmatter error with hostile characters as tokens", async () => {
  stubPageWidth(1440);
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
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
    "GET /api/library/skills/host/tdd/list?": () => json(listing("", [entry("SKILL.md", "file")])),
    "GET /api/library/skills/host/tdd/file?path=SKILL.md": () =>
      json(textFile("SKILL.md", "---\nname: [x\n---\n# x\n", "h0")),
  });
  renderApp("/skills/host/tdd/SKILL.md", alice);
  const line = await screen.findByText(/^SKILL\.md frontmatter doesn't parse:/);
  expect(line).toHaveTextContent("SKILL.md frontmatter doesn't parse: bad⟨U+202E⟩indent⟨U+200B⟩");
  expect(line.textContent).not.toContain("‮");
});
