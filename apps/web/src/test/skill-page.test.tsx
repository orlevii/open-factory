import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import { hostGroup, library, skill, source, sourceGroup } from "@/features/skills/fixtures";
import { entry, listing, textFile } from "@/test/files-fixtures";
import { json, mockApi } from "@/test/mock-api";
import { stubPageWidth } from "@/test/page-width";
import { alice, renderApp } from "@/test/render-app";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));

beforeEach(() => {
  stubPageWidth(1440);
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});

Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;

const detail = (group: string, name: string) => ({
  ...skill(name),
  group,
  hooks: [],
  users: { agents: [], profiles: [], kits: [] },
  frontmatter: [],
  frontmatterError: null,
  files: { shown: 2, total: 2 },
});

const GH = source("s1", { kind: "github" });
const FOLDER = source("s2", { kind: "folder", repo: null, path: "/skills", pin: null });

function serve(group: string, name: string) {
  const base = `/api/library/skills/${encodeURIComponent(group)}/${encodeURIComponent(name)}`;
  return mockApi({
    "GET /api/library/skills": () =>
      json(
        library([
          hostGroup([skill("tdd")]),
          sourceGroup(GH, [skill("gh")]),
          sourceGroup(FOLDER, [skill("fo")]),
        ]),
      ),
    [`GET ${base}`]: () => json(detail(group, name)),
    [`GET ${base}/list?`]: () =>
      json(listing("", [entry("scripts", "folder"), entry("SKILL.md", "file")])),
    [`GET ${base}/file?path=scripts%2Frun.sh`]: () =>
      json(textFile("scripts/run.sh", "echo hi", "h")),
    [`GET ${base}/file?path=`]: () =>
      json({ path: "", size: 0, modifiedAt: "2026-11-20T10:00:00.000Z", view: { kind: "folder" } }),
  });
}

test("a skill page has the skill's name as its heading and document title", async () => {
  serve("host", "tdd");
  renderApp("/skills/host/tdd", alice);
  expect(await screen.findByRole("heading", { level: 1, name: "tdd" })).toBeInTheDocument();
  await waitFor(() => expect(document.title).toBe("tdd · Skills · Open Factory"));
});

test("the sidebar keeps Skills current on a skill page", async () => {
  serve("host", "tdd");
  renderApp("/skills/host/tdd", alice);
  await screen.findByRole("heading", { level: 1, name: "tdd" });
  const nav = screen
    .getAllByRole("link", { name: "Skills" })
    .find((a) => a.getAttribute("aria-current") === "page");
  expect(nav).toBeDefined();
});

test("a file path in the address opens that file read-only", async () => {
  serve("host", "tdd");
  renderApp("/skills/host/tdd/scripts/run.sh", alice);
  expect(await screen.findByText("echo hi")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  const box = await screen.findByRole("textbox", { name: "run.sh" });
  // The code editor is a read-only textarea until CodeMirror loads, then aria-readonly.
  expect(box).toHaveAttribute("readonly");
});

test("the document title names the open file, then the skill", async () => {
  serve("host", "tdd");
  renderApp("/skills/host/tdd/scripts/run.sh", alice);
  await screen.findByText("echo hi");
  await waitFor(() => expect(document.title).toBe("run.sh · tdd · Skills · Open Factory"));
});

test("Home lands on the root row; Enter opens the Overview; ArrowDown goes to the first entry", async () => {
  serve("host", "tdd");
  const { router } = renderApp("/skills/host/tdd/scripts/run.sh", alice);
  const tree = await screen.findByRole("tree");
  await within(tree).findAllByRole("treeitem", { name: "SKILL.md" });
  const last = [...tree.querySelectorAll<HTMLElement>('[role="treeitem"]')].at(-1) as HTMLElement;
  last.focus();
  await userEvent.keyboard("{Home}");
  const root = within(tree).getByRole("treeitem", { name: "tdd" });
  expect(root).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  expect(tree.querySelectorAll('[role="treeitem"]')[1]).toHaveFocus();
  expect(tree.querySelectorAll('[role="treeitem"]')[1]).toHaveAttribute("data-path", "scripts");
  await userEvent.keyboard("{ArrowUp}{Enter}");
  await waitFor(() => expect(router.state.location.pathname).toBe("/skills/host/tdd"));
});

test("a folder source's skill has Refresh", async () => {
  serve("source:s2", "fo");
  renderApp("/skills/source%3As2/fo", alice);
  expect(await screen.findByRole("button", { name: "Refresh" })).toBeInTheDocument();
});

test("a GitHub source's skill has no Refresh", async () => {
  serve("source:s1", "gh");
  renderApp("/skills/source%3As1/gh", alice);
  await screen.findByRole("heading", { level: 1, name: "gh" });
  expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
});

test("the tree leads with a row named for the skill that opens the overview", async () => {
  serve("host", "tdd");
  renderApp("/skills/host/tdd/scripts/run.sh", alice);
  const tree = await screen.findByRole("tree");
  expect(within(tree).getByRole("treeitem", { name: "tdd" })).toHaveAttribute(
    "href",
    "/skills/host/tdd",
  );
});
