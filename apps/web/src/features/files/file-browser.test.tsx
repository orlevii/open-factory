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
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { FileBrowser } from "@/features/files/file-browser";
import { type FileRoot, FileRootProvider } from "@/features/files/root";
import { createQueryClient } from "@/lib/query-client";
import { entry, folderFile, listing, textFile } from "@/test/files-fixtures";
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
    rawUrl: (path, download) => `/raw/${path}${download ? "?download=1" : ""}`,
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

beforeEach(() => {
  stubPageWidth(1440);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.restoreAllMocks());

const tree = { "": listing("", [entry("a.txt", "file"), entry("b.txt", "file")]) };

test("a text file opens in a read-only editor that typing doesn't change", async () => {
  const root = fakeRoot({ tree, files: { "a.txt": textFile("a.txt", "hello", "h1") } });
  renderBrowser(root, "/s/a.txt", {});
  await screen.findByRole("textbox", { name: "a.txt" });
  // The lazy editor replaces the textarea fallback once its chunk arrives.
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "a.txt" })).toHaveAttribute("aria-readonly", "true"),
  );
  const editor = screen.getByRole("textbox", { name: "a.txt" });
  await userEvent.type(editor, "xyz");
  expect(editor).toHaveTextContent("hello");
  expect(editor).not.toHaveTextContent("xyz");
});

test("a viewer has no save bar, no disk note, no Refresh, and leaving asks nothing", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const f: Fake = {
    tree,
    files: { "a.txt": textFile("a.txt", "hello", "h1"), "b.txt": textFile("b.txt", "other", "h2") },
  };
  const { qc, router } = renderBrowser(fakeRoot(f), "/s/a.txt", {});
  await screen.findByRole("textbox", { name: "a.txt" });
  f.files["a.txt"] = textFile("a.txt", "changed", "h9");
  await qc.invalidateQueries({ queryKey: ["fake"] });
  await waitFor(() =>
    expect(qc.getQueryData(["fake", "file", "a.txt"])).toMatchObject({ view: { hash: "h9" } }),
  );
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
  expect(screen.queryByText(/Changed on disk/)).toBeNull();
  expect(screen.queryByRole("button", { name: /Refresh/ })).toBeNull();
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

test("gone replaces the body when its test says the root is gone", async () => {
  const f: Fake = {
    tree,
    files: {},
    fail: () => new ApiError(404, "skill_gone", "gone"),
  };
  renderBrowser(fakeRoot(f), "/s/a.txt", {
    gone: {
      when: (e) => e instanceof ApiError && e.code === "skill_gone",
      render: <p>This skill is gone</p>,
    },
    lead: <p>Lead</p>,
  });
  expect(await screen.findByText("This skill is gone")).toBeInTheDocument();
  expect(screen.queryByRole("tree")).toBeNull();
});
