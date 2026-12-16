import { ApiError, type FolderListing, type OpenFile } from "@brownie/shared";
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
import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FileBrowser } from "@/features/files/file-browser";
import { MarkdownFile } from "@/features/files/markdown-file";
import { type FileRoot, FileRootProvider } from "@/features/files/root";
import { useMarkdownView } from "@/features/files/use-markdown-view";
import { createQueryClient } from "@/lib/query-client";
import { mintLinks } from "@/test/fake-links";
import { entry, listing, textFile } from "@/test/files-fixtures";
import { mockApi } from "@/test/mock-api";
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
    rawPath: (path, download) => `/api/raw/${path}${download ? "?download=1" : ""}`,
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
  mockApi({ "POST /api/links": mintLinks() });
  Element.prototype.scrollIntoView = vi.fn();
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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
  expect(localStorage.getItem("bwn-markdown-view-readonly")).toBe("source");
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
  const img = await screen.findByRole("img", { name: "p" });
  expect(img.getAttribute("src")).toMatch(/^\/api\/raw\/p\.png\?uid=u1&sid=s1&exp=\d+&sig=sig\d+$/);
});

test("a non-markdown text file has no View control; a markdown file does", async () => {
  const first = renderBrowser(fakeRoot({ "a.txt": textFile("a.txt", "hello", "h1") }), "/s/a.txt");
  await screen.findByRole("textbox", { name: "a.txt" });
  expect(screen.queryByRole("radio", { name: "Source" })).not.toBeInTheDocument();
  first.unmount();
  renderBrowser(fakeRoot(md("# Patterns")), "/s/a.md");
  expect(await screen.findByRole("radio", { name: "Source" })).toBeInTheDocument();
});

test("one hidden item reads singular", async () => {
  renderBrowser(fakeRoot(md("a <!-- x -->")), "/s/a.md");
  expect(await screen.findByText(/Rendering hides 1 item ·/)).toBeInTheDocument();
});

test("the hidden count is stable across a re-render and toggling back", async () => {
  renderBrowser(fakeRoot(md("a <!-- x --> <b>c</b> ‮")), "/s/a.md");
  await screen.findByText(/Rendering hides 4 items/);
  await userEvent.click(screen.getByRole("radio", { name: "Source" }));
  await screen.findByRole("textbox", { name: "a.md" });
  await userEvent.click(screen.getByRole("radio", { name: "Rendered" }));
  expect(await screen.findByText(/Rendering hides 4 items/)).toBeInTheDocument();
});

test("forceSource shows the source, its diagnostics and no toggle", () => {
  render(
    <FileRootProvider root={fakeRoot({})}>
      <MarkdownFile
        path="SKILL.md"
        text="# x"
        source={<div>the source</div>}
        strip={(actions) => <div>strip{actions}</div>}
        forceSource={{ diagnostics: [{ line: 3, message: "bad name" } as never] }}
      />
    </FileRootProvider>,
  );
  expect(screen.getByText("the source")).toBeInTheDocument();
  expect(screen.getByText("SKILL.md frontmatter doesn't parse: bad name")).toBeInTheDocument();
  expect(screen.queryByRole("radio", { name: "Source" })).not.toBeInTheDocument();
});

const hookFor = (root: FileRoot) => ({
  wrapper: ({ children }: { children: ReactNode }) => (
    <FileRootProvider root={root}>{children}</FileRootProvider>
  ),
});
const readOnly = () => fakeRoot({});
const editable = (): FileRoot => ({
  ...fakeRoot({}),
  save: async () => {
    throw new Error("unused");
  },
});

test("a read-only root opens markdown Rendered", () => {
  const { result } = renderHook(() => useMarkdownView(), hookFor(readOnly()));
  expect(result.current[0]).toBe("rendered");
});

test("an editable root opens markdown in Source", () => {
  const { result } = renderHook(() => useMarkdownView(), hookFor(editable()));
  expect(result.current[0]).toBe("source");
});

test("the choice is remembered for its own kind of root only", () => {
  const ro = renderHook(() => useMarkdownView(), hookFor(readOnly()));
  const ed = renderHook(() => useMarkdownView(), hookFor(editable()));
  act(() => ro.result.current[1]("source"));
  expect(ro.result.current[0]).toBe("source");
  expect(ed.result.current[0]).toBe("source");
  act(() => ed.result.current[1]("rendered"));
  expect(ed.result.current[0]).toBe("rendered");
  expect(ro.result.current[0]).toBe("source");
});

test("another tab's choice arrives as a storage event", () => {
  const { result } = renderHook(() => useMarkdownView(), hookFor(readOnly()));
  expect(result.current[0]).toBe("rendered");
  localStorage.setItem("bwn-markdown-view-readonly", "source");
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: "bwn-markdown-view-readonly" }));
  });
  expect(result.current[0]).toBe("source");
});

test("when storage can't be written the choice still holds until reload", () => {
  const { result } = renderHook(() => useMarkdownView(), hookFor(readOnly()));
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  act(() => result.current[1]("source"));
  expect(result.current[0]).toBe("source");
  vi.restoreAllMocks();
  act(() => result.current[1]("rendered"));
  expect(result.current[0]).toBe("rendered");
});

test("front matter with duplicate keys renders without a key warning", async () => {
  const err = vi.spyOn(console, "error").mockImplementation(() => {});
  renderBrowser(fakeRoot(md("---\nname: a\nname: b\n---\nx")), "/s/a.md");
  // The YAML parser rejects duplicate keys, so the block is not a table; either way nothing may warn.
  await screen.findByRole("radio", { name: "Source" });
  expect(err.mock.calls.flat().join(" ")).not.toMatch(/unique "key"/);
});

test("a self-referencing front matter alias renders without crashing the page", async () => {
  renderBrowser(fakeRoot(md("---\nname: tdd\nmetadata: &x [*x]\n---\n# Patterns")), "/s/a.md");
  expect(await screen.findByRole("heading", { name: "Patterns" })).toBeInTheDocument();
  expect(screen.getByRole("row", { name: /metadata\s*\[unrepresentable\]/ })).toBeInTheDocument();
});
