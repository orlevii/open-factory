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
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FileBrowser } from "@/features/files/file-browser";
import { type FileRoot, FileRootProvider } from "@/features/files/root";
import { createQueryClient } from "@/lib/query-client";
import { mintLinks } from "@/test/fake-links";
import { entry, folderFile, listing, svgFile, textFile } from "@/test/files-fixtures";
import { mockApi } from "@/test/mock-api";
import { stubPageWidth } from "@/test/page-width";

type Fake = {
  files: Record<string, OpenFile>;
  tree: Record<string, FolderListing>;
  fail?: (path: string) => Error | undefined;
};

function fakeRoot(f: Fake): FileRoot {
  return {
    key: ["fake"],
    label: "Fake",
    list: async (path) => {
      const l = f.tree[path];
      if (!l) throw new ApiError(404, "path_not_found", "no");
      return l;
    },
    open: async (path) => {
      const e = f.fail?.(path);
      if (e) throw e;
      const file = f.files[path];
      if (!file) throw new ApiError(404, "path_not_found", "no");
      return file;
    },
    rawPath: (path, download) => `/api/raw/${path}${download ? "?download=1" : ""}`,
    href: (path) => ({ to: "/s/$", params: { _splat: path } }) as unknown as LinkOptions, // a test route, outside the app's typed tree
    pinned: true,
    textCap: 1000,
  };
}

function Harness({ root, children }: { root: FileRoot; children(path: string): ReactNode }) {
  const pathname = useLocation({ select: (l) => l.pathname });
  return (
    <FileRootProvider root={root}>{children(pathname.replace(/^\/s\/?/, ""))}</FileRootProvider>
  );
}

function renderBrowser(
  root: FileRoot,
  at: string,
  props: Omit<Parameters<typeof FileBrowser>[0], "path" | "header">,
) {
  const qc = createQueryClient({ queries: { retry: false } });
  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={qc}>
        <Harness root={root}>
          {(path) => <FileBrowser path={path} header={() => <h1>Skill</h1>} {...props} />}
        </Harness>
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
  return { qc, router, ...render(<RouterProvider router={router} />) };
}

// jsdom has no Range geometry; a focused CodeMirror measures its cursor and selection with it.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

beforeEach(() => {
  stubPageWidth(1440);
  mockApi({ "POST /api/links": mintLinks() });
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const tree = { "": listing("", [entry("a.txt", "file"), entry("b.txt", "file")]) };

test("a viewer's editor is read-only", async () => {
  const root = fakeRoot({ tree, files: { "a.txt": textFile("a.txt", "hello", "h1") } });
  renderBrowser(root, "/s/a.txt", {});
  await screen.findByRole("textbox", { name: "a.txt" });
  // The lazy editor replaces the textarea fallback once its chunk arrives.
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "a.txt" })).toHaveAttribute("aria-readonly", "true"),
  );
});

test("typing in a viewer's editor changes nothing", async () => {
  const root = fakeRoot({ tree, files: { "a.txt": textFile("a.txt", "hello", "h1") } });
  renderBrowser(root, "/s/a.txt", {});
  await screen.findByRole("textbox", { name: "a.txt" });
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "a.txt" })).toHaveAttribute("aria-readonly", "true"),
  );
  const editor = screen.getByRole("textbox", { name: "a.txt" });
  await userEvent.type(editor, "xyz");
  expect(editor).toHaveTextContent("hello");
  expect(editor).not.toHaveTextContent("xyz");
});

/** A viewer whose file changed on disk and was refetched (the fetch counter proves the refetch ran). */
async function viewerAfterRefetch() {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const f: Fake = {
    tree,
    files: { "a.txt": textFile("a.txt", "hello", "h1"), "b.txt": textFile("b.txt", "other", "h2") },
  };
  const root = fakeRoot(f);
  const realOpen = root.open;
  let opens = 0;
  root.open = (path) => {
    opens++;
    return realOpen(path);
  };
  const { qc, router } = renderBrowser(root, "/s/a.txt", {});
  await screen.findByRole("textbox", { name: "a.txt" });
  const before = opens;
  f.files["a.txt"] = textFile("a.txt", "changed", "h9");
  await qc.invalidateQueries({ queryKey: ["fake"] });
  await waitFor(() => expect(opens).toBeGreaterThan(before));
  return { router, confirm };
}

test("a viewer has no Save changes button", async () => {
  await viewerAfterRefetch();
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
});

test("a viewer has no Discard button", async () => {
  await viewerAfterRefetch();
  expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
});

test("a viewer shows no Changed on disk note after the file changes", async () => {
  await viewerAfterRefetch();
  expect(screen.queryByText(/Changed on disk/)).toBeNull();
});

test("a pinned viewer has no Refresh button", async () => {
  await viewerAfterRefetch();
  expect(screen.queryByRole("button", { name: /Refresh/ })).toBeNull();
});

test("a viewer navigates away without a confirm", async () => {
  const { router, confirm } = await viewerAfterRefetch();
  await router.navigate({ href: "/s/b.txt" });
  await screen.findByRole("textbox", { name: "b.txt" });
  expect(confirm).not.toHaveBeenCalled();
});

test("the overview stands at the root in place of its listing", async () => {
  const f: Fake = { tree, files: { "": folderFile("") } };
  renderBrowser(fakeRoot(f), "/s/", { overview: <p>The overview</p> });
  expect(await screen.findByText("The overview")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /a\.txt/ })).toBeNull();
});

const isGone = (e: unknown) => e instanceof ApiError && e.code === "skill_gone";

test("gone replaces the body when its test says the root is gone", async () => {
  const f: Fake = { tree, files: {}, fail: () => new ApiError(404, "skill_gone", "gone") };
  renderBrowser(fakeRoot(f), "/s/a.txt", {
    gone: { when: isGone, render: <p>This skill is gone</p> },
    lead: <p>Lead</p>,
  });
  expect(await screen.findByText("This skill is gone")).toBeInTheDocument();
  expect(screen.queryByRole("tree")).toBeNull();
  expect(screen.getByText("Lead")).toBeInTheDocument();
});

function editableRoot(f: Fake): FileRoot {
  return { ...fakeRoot(f), save: async () => textFile("a.txt", "", "h3") as never };
}

test("a deleted workspace does not replace a held draft", async () => {
  let dead = false;
  const f: Fake = {
    tree,
    files: { "a.txt": textFile("a.txt", "hello", "h1") },
    fail: () => (dead ? new ApiError(404, "skill_gone", "gone") : undefined),
  };
  const { qc } = renderBrowser(editableRoot(f), "/s/a.txt", {
    gone: { when: isGone, render: <p>This skill is gone</p> },
  });
  const editor = await screen.findByRole("textbox", { name: "a.txt" });
  await userEvent.type(editor, "xyz");
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "a.txt" })).toHaveTextContent("xyz"),
  );
  dead = true;
  await qc.invalidateQueries({ queryKey: ["fake"] });
  await waitFor(() => expect(qc.getQueryState(["fake", "file", "a.txt"])?.status).toBe("error"));
  expect(screen.queryByText("This skill is gone")).toBeNull();
  expect(screen.getByRole("textbox", { name: "a.txt" })).toHaveTextContent("xyz");
});

test("a deleted workspace replaces the body of an editable root with no draft", async () => {
  let dead = false;
  const f: Fake = {
    tree,
    files: { "a.txt": textFile("a.txt", "hello", "h1") },
    fail: () => (dead ? new ApiError(404, "skill_gone", "gone") : undefined),
  };
  const { qc } = renderBrowser(editableRoot(f), "/s/a.txt", {
    gone: { when: isGone, render: <p>This skill is gone</p> },
  });
  await screen.findByRole("textbox", { name: "a.txt" });
  dead = true;
  await qc.invalidateQueries({ queryKey: ["fake"] });
  expect(await screen.findByText("This skill is gone")).toBeInTheDocument();
});

test("an SVG shows as an image of its raw URL", async () => {
  const f: Fake = {
    tree: { "": listing("", [entry("logo.svg", "file")]) },
    files: { "logo.svg": svgFile("logo.svg") },
  };
  renderBrowser(fakeRoot(f), "/s/logo.svg", {});
  const img = await screen.findByRole("img", { name: "logo.svg" });
  expect(img.getAttribute("src")).toMatch(
    /^\/api\/raw\/logo\.svg\?uid=u1&sid=s1&exp=\d+&sig=sig\d+$/,
  );
});

test("an SVG is never drawn inline on its plate", async () => {
  const f: Fake = {
    tree: { "": listing("", [entry("logo.svg", "file")]) },
    files: { "logo.svg": svgFile("logo.svg") },
  };
  renderBrowser(fakeRoot(f), "/s/logo.svg", {});
  const image = await screen.findByRole("img", { name: "logo.svg" });
  const plate = image.parentElement as HTMLElement;
  // The plate holds the image from the raw route and nothing else: no markup of any kind.
  expect(plate.children).toHaveLength(1);
  expect(plate.querySelectorAll("svg, script, object, embed, iframe, foreignObject")).toHaveLength(
    0,
  );
  expect(image.tagName).toBe("IMG");
  // Anywhere in the page, any svg is a decorative icon outside the plate, never the file's own drawing.
  const svgs = [...document.body.querySelectorAll("svg")];
  for (const svg of svgs) {
    expect(plate.contains(svg)).toBe(false);
    expect(svg.getAttribute("aria-hidden")).toBe("true");
  }
  expect(
    document.body.querySelectorAll("script, object, embed, iframe, foreignObject"),
  ).toHaveLength(0);
});

test("an executable file's strip says Runs code", async () => {
  const f: Fake = {
    tree: { "": listing("", [entry("run.sh", "file", { executable: true })]) },
    files: { "run.sh": { ...textFile("run.sh", "echo hi", "h1"), executable: true } },
  };
  renderBrowser(fakeRoot(f), "/s/run.sh", {});
  expect(await screen.findByText("Runs code")).toBeInTheDocument();
});

test("a file that runs nothing has no Runs code mark", async () => {
  const f: Fake = { tree, files: { "a.txt": textFile("a.txt", "hello", "h1") } };
  renderBrowser(fakeRoot(f), "/s/a.txt", {});
  await screen.findByRole("textbox", { name: "a.txt" });
  expect(screen.queryByText("Runs code")).toBeNull();
});

test("an executable file's tree row is named as running code", async () => {
  const f: Fake = {
    tree: { "": listing("", [entry("run.sh", "file", { executable: true })]) },
    files: { "run.sh": { ...textFile("run.sh", "echo hi", "h1"), executable: true } },
  };
  renderBrowser(fakeRoot(f), "/s/run.sh", {});
  expect(await screen.findByRole("treeitem", { name: "run.sh, runs code" })).toBeInTheDocument();
});

test("an executable file's listing row is named as running code", async () => {
  const f: Fake = {
    tree: { "": listing("", [entry("run.sh", "file", { executable: true })]) },
    files: { "": folderFile("") },
  };
  renderBrowser(fakeRoot(f), "/s/", {});
  expect(await screen.findByRole("link", { name: /^run\.sh, .*, runs code$/ })).toBeInTheDocument();
});

const BIDI = "evil‮fdp.sh";

test("a tree row's accessible names show an invisible character as a token", async () => {
  const f: Fake = {
    tree: {
      "": listing("", [entry(BIDI, "file", { executable: true }), entry(`d${BIDI}`, "folder")]),
    },
    files: { [BIDI]: { ...textFile(BIDI, "x", "h1"), executable: true } },
  };
  renderBrowser(fakeRoot(f), `/s/${BIDI}`, {});
  const rows = await screen.findAllByRole("treeitem");
  const names = rows.map((r) => r.getAttribute("aria-label") ?? "");
  expect(names.some((n) => n.includes("evil⟨U+202E⟩fdp.sh, runs code"))).toBe(true);
  for (const el of document.querySelectorAll("[aria-label]"))
    expect(el.getAttribute("aria-label")).not.toContain("‮");
});

test("a listing row's accessible name shows an invisible character as a token", async () => {
  const f: Fake = {
    tree: { "": listing("", [entry(BIDI, "file")]) },
    files: { "": folderFile("") },
  };
  renderBrowser(fakeRoot(f), "/s/", {});
  const link = await screen.findByRole("link", { name: /^evil⟨U\+202E⟩fdp\.sh, file$/ });
  expect(link).toBeInTheDocument();
  for (const el of document.querySelectorAll("[aria-label]"))
    expect(el.getAttribute("aria-label")).not.toContain("‮");
});

test("the root row is current only on the root, and is the first of its level", async () => {
  const f: Fake = {
    tree,
    files: { "": folderFile(""), "a.txt": textFile("a.txt", "x", "h1") },
  };
  const { router } = renderBrowser(fakeRoot(f), "/s/a.txt", { overview: <p>O</p> });
  const root = await screen.findByRole("treeitem", { name: "Fake" });
  await waitFor(() => expect(root).not.toHaveAttribute("aria-current"));
  expect(root).toHaveAttribute("aria-level", "1");
  expect(root).toHaveAttribute("aria-posinset", "1");
  const first = await screen.findByRole("treeitem", { name: "a.txt" });
  await waitFor(() => expect(first).toHaveAttribute("aria-current", "page"));
  expect(first).toHaveAttribute("aria-posinset", "2");
  expect(first).toHaveAttribute("aria-setsize", "3");
  expect(root).toHaveAttribute("aria-setsize", "3");
  await router.navigate({ href: "/s/" });
  await screen.findByText("O");
  expect(screen.getByRole("treeitem", { name: "Fake" })).toHaveAttribute("aria-current", "page");
});
