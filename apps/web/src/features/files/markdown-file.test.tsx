import { ApiError, type FolderListing, type OpenFile } from "@open-factory/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import type { LinkOptions } from "@tanstack/react-router";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FileBrowser } from "@/features/files/file-browser";
import { type FileRoot, FileRootProvider } from "@/features/files/root";
import { createQueryClient } from "@/lib/query-client";
import { entry, listing, textFile } from "@/test/files-fixtures";
import { stubPageWidth } from "@/test/page-width";

function fakeRoot(files: Record<string, OpenFile>): FileRoot {
  const tree: Record<string, FolderListing> = {
    "": listing("", [entry("a.md", "file"), entry("b.md", "file"), entry("a.txt", "file")]),
  };
  return {
    key: ["fake"],
    label: "Fake",
    list: async (path) => {
      const l = tree[path];
      if (!l) throw new ApiError(404, "path_not_found", "no");
      return l;
    },
    open: async (path) => {
      const file = files[path];
      if (!file) throw new ApiError(404, "path_not_found", "no");
      return file;
    },
    rawUrl: (path, download) => `/raw/${path}${download ? "?download=1" : ""}`,
    href: (path) => ({ to: "/s/$", params: { _splat: path } }) as unknown as LinkOptions,
    pinned: true,
    textCap: 1000,
  };
}

function Harness({ root }: { root: FileRoot }) {
  const path = useLocation({ select: (l) => l.pathname }).replace(/^\/s\/?/, "");
  return (
    <FileRootProvider root={root}>
      <FileBrowser path={path} header={() => <h1>Skill</h1>} />
    </FileRootProvider>
  );
}

function renderBrowser(root: FileRoot, at: string) {
  const qc = createQueryClient({ queries: { retry: false } });
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={qc}>
        <Harness root={root} />
      </QueryClientProvider>
    ),
  });
  const splat = createRoute({
    getParentRoute: () => rootRoute,
    path: "/s/$",
    component: () => null,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([splat]),
    history: createMemoryHistory({ initialEntries: [at] }),
  });
  return render(<RouterProvider router={router} />);
}

Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

beforeEach(() => {
  stubPageWidth(1440);
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

const md = (content: string) => ({ "a.md": textFile("a.md", content, "h1") });

test("a markdown file opens rendered, without the code editor", async () => {
  renderBrowser(fakeRoot(md("# Patterns")), "/s/a.md");
  expect(await screen.findByRole("heading", { name: "Patterns" })).toBeInTheDocument();
  expect(screen.queryByRole("textbox", { name: "a.md" })).not.toBeInTheDocument();
});

test("choosing Source shows the editor with the raw text", async () => {
  renderBrowser(fakeRoot(md("# Patterns")), "/s/a.md");
  await screen.findByRole("heading", { name: "Patterns" });
  await userEvent.click(screen.getByRole("radio", { name: "Source" }));
  expect(await screen.findByRole("textbox", { name: "a.md" })).toHaveTextContent("# Patterns");
});

test("the view choice is remembered across a remount", async () => {
  const root = fakeRoot(md("# Patterns"));
  const first = renderBrowser(root, "/s/a.md");
  await screen.findByRole("heading", { name: "Patterns" });
  await userEvent.click(screen.getByRole("radio", { name: "Source" }));
  first.unmount();
  renderBrowser(root, "/s/a.md");
  expect(await screen.findByRole("textbox", { name: "a.md" })).toBeInTheDocument();
});

test("the view choice is stored in localStorage", async () => {
  renderBrowser(fakeRoot(md("# Patterns")), "/s/a.md");
  await screen.findByRole("heading", { name: "Patterns" });
  await userEvent.click(screen.getByRole("radio", { name: "Source" }));
  expect(localStorage.getItem("of-markdown-view")).toBe("source");
});

test("front matter renders as a table row", async () => {
  renderBrowser(fakeRoot(md("---\nname: tdd\n---\n# Patterns")), "/s/a.md");
  const row = await screen.findByRole("row", { name: /name\s*tdd/ });
  expect(row).toBeInTheDocument();
});

test("the front matter fences are not rendered as text", async () => {
  renderBrowser(fakeRoot(md("---\nname: tdd\n---\n# Patterns")), "/s/a.md");
  await screen.findByRole("heading", { name: "Patterns" });
  expect(screen.queryByText("---")).not.toBeInTheDocument();
});

test("hidden content is counted in a line under the strip", async () => {
  renderBrowser(fakeRoot(md("a <!-- x --> <b>c</b> ‮")), "/s/a.md");
  expect(await screen.findByText(/Rendering hides 4 items/)).toBeInTheDocument();
});

test("View source on the hidden line switches to Source", async () => {
  renderBrowser(fakeRoot(md("a <!-- x --> <b>c</b> ‮")), "/s/a.md");
  await userEvent.click(await screen.findByRole("button", { name: "View source" }));
  expect(await screen.findByRole("textbox", { name: "a.md" })).toBeInTheDocument();
});

test("a file with nothing hidden has no hidden line", async () => {
  renderBrowser(fakeRoot(md("# Patterns")), "/s/a.md");
  await screen.findByRole("heading", { name: "Patterns" });
  expect(screen.queryByText(/Rendering hides/)).not.toBeInTheDocument();
});

test("a relative link opens that file in the browser", async () => {
  const files = { ...md("[b](./b.md)"), "b.md": textFile("b.md", "# B", "h2") };
  renderBrowser(fakeRoot(files), "/s/a.md");
  await userEvent.click(await screen.findByRole("link", { name: "b" }));
  expect(await screen.findByRole("heading", { name: "b.md" })).toBeInTheDocument();
});

test("a relative image loads from the root's raw url", async () => {
  renderBrowser(fakeRoot(md("![p](./p.png)")), "/s/a.md");
  expect(await screen.findByRole("img", { name: "p" })).toHaveAttribute("src", "/raw/p.png");
});

test("a non-markdown text file has no View control", async () => {
  renderBrowser(fakeRoot({ "a.txt": textFile("a.txt", "hello", "h1") }), "/s/a.txt");
  await screen.findByRole("textbox", { name: "a.txt" });
  expect(screen.queryByRole("group", { name: "View" })).not.toBeInTheDocument();
});

test("front matter values do not carry raw invisible characters", async () => {
  renderBrowser(fakeRoot(md("---\nname: t‮d\n---\nx")), "/s/a.md");
  const row = await screen.findByRole("row", { name: /name/ });
  expect(row.textContent).not.toContain("‮");
});
