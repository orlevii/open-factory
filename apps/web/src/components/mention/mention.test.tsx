import type { VisiblePrincipalItem } from "@open-factory/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fromClipboard } from "@/components/composer/mention-ranges";
import { Markdown } from "@/components/markdown/markdown";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createQueryClient } from "@/lib/query-client";
import { json, mockApi } from "@/test/mock-api";

const principal = (
  p: Partial<VisiblePrincipalItem> & Pick<VisiblePrincipalItem, "ref" | "handle">,
) =>
  ({
    id: `id-${p.ref}`,
    kind: "agent",
    name: p.handle,
    state: "live",
    avatar: { avatarVersion: null, color: null },
    ...p,
  }) satisfies VisiblePrincipalItem;

const DEV = principal({ ref: "k7x2m9qd", handle: "dev", name: "Dev Agent" });
const OLD = principal({
  ref: "n4n4n4n4",
  handle: "old-dev",
  name: "Ada Lovelace",
  state: "terminated",
});
const SAM = principal({
  ref: "s5s5s5s5",
  handle: "sam",
  name: "Sam Lee",
  kind: "human",
  avatar: null,
});
const ONLY = (ps: VisiblePrincipalItem[]) => json({ principals: ps });

let frames: FrameRequestCallback[];
const runFrame = () =>
  act(() => {
    for (const f of frames.splice(0)) f(0);
  });
beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
});
afterEach(() => vi.unstubAllGlobals());

function setup(everyone: VisiblePrincipalItem[], late: VisiblePrincipalItem[] = []) {
  mockApi({
    "GET /api/principals": () => ONLY(everyone),
    "GET /api/principals?": (_b, url) => {
      const refs = new URL(url, "http://x").searchParams.get("refs")?.split(",") ?? [];
      return ONLY([...everyone, ...late].filter((p) => refs.includes(p.ref)));
    },
  });
}

async function renderMd(ui: ReactNode) {
  const qc = createQueryClient({ queries: { retry: false } });
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={qc}>
        <TooltipProvider>{ui}</TooltipProvider>
      </QueryClientProvider>
    ),
  });
  const chat = createRoute({
    getParentRoute: () => root,
    path: "/agents/$ref/chat",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([chat]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const utils = render(<RouterProvider router={router} />);
  await waitFor(() => expect(router.state.status).toBe("idle"));
  return utils;
}

test("a mention renders as a link to the agent's chat named by its current handle", async () => {
  setup([DEV]);
  await renderMd(<Markdown source={`Ask <@${DEV.ref}|stale-handle> please`} />);
  const link = await screen.findByRole("link", { name: "@dev, Dev Agent" });
  expect(link).toHaveAttribute("href", `/agents/${DEV.ref}/chat`);
  expect(screen.queryByText(/stale-handle/)).toBeNull();
});

test("mentions on either side of a single line break both render, with the break between them", async () => {
  setup([DEV, SAM]);
  const { container } = await renderMd(
    <Markdown source={`Ask <@${DEV.ref}>\nthen <@${SAM.ref}>`} />,
  );
  expect(await screen.findByRole("link", { name: "@dev, Dev Agent" })).toBeInTheDocument();
  expect(await screen.findByText("@sam")).toBeInTheDocument();
  const p = container.querySelector("p");
  expect(p?.querySelectorAll("br")).toHaveLength(1);
});

test("a human mention is not a link", async () => {
  setup([SAM]);
  await renderMd(<Markdown source={`cc <@${SAM.ref}>`} />);
  expect(await screen.findByText("@sam")).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText(", Sam Lee")).toBeInTheDocument();
});

test("a terminated agent's chip says terminated to a screen reader", async () => {
  setup([OLD]);
  await renderMd(<Markdown source={`<@${OLD.ref}>`} />);
  expect(
    await screen.findByRole("link", { name: "@old-dev, Ada Lovelace, terminated" }),
  ).toBeInTheDocument();
});

// B4 Q117: a deleted branch (the principals list flags it, its handle its stored name): marked, no "@", no link.
test("a deleted branch's mention reads 'Factory CPO · pricing (deleted)', muted, with no @ and no link", async () => {
  const GONE = principal({
    ref: "g6g6g6g6",
    handle: "Factory CPO · pricing",
    name: "Factory CPO · pricing",
    state: "archived",
    deleted: true,
  });
  setup([GONE]);
  const { container } = await renderMd(<Markdown source={`From <@${GONE.ref}> today`} />);
  const name = await screen.findByTitle("Factory CPO · pricing (deleted)");
  expect(name).toHaveClass("text-muted-foreground");
  expect(screen.queryByRole("link")).toBeNull();
  expect(container).not.toHaveTextContent("@");
});

// B5 Task 0 (Q134): no agent list or detail holds the branch; its principal item alone names the parent.
test("the mention chip of an ended branch that no cache holds shows the parent's avatar", async () => {
  const CPO = principal({ ref: "p1p1p1p1", handle: "of-cpo", name: "Factory CPO" });
  const BRANCH = principal({
    ref: "b2b2b2b2",
    handle: "of-cpo-pricing",
    name: "Factory CPO · pricing",
    state: "archived",
    parentRef: CPO.ref,
  });
  setup([CPO, BRANCH]);
  await renderMd(<Markdown source={`<@${CPO.ref}> and <@${BRANCH.ref}>`} />);
  const face = async (name: RegExp) =>
    (await screen.findByRole("link", { name })).querySelector("svg")?.outerHTML;
  const parentFace = await face(/^@of-cpo, /);
  expect(parentFace).toBeDefined();
  expect(await face(/^@of-cpo-pricing, /)).toBe(parentFace);
});

test("a mention inside a code span renders as text", async () => {
  setup([DEV]);
  const { container } = await renderMd(<Markdown source={`Write \`<@${DEV.ref}>\` literally`} />);
  expect(container.querySelector("code")).toHaveTextContent(`<@${DEV.ref}>`);
  expect(screen.queryByRole("link")).toBeNull();
});

test("text that looks like a mention but isn't a ref stays text", async () => {
  setup([DEV]);
  // The first three characters of "uuuuuuuu" aren't in the ref alphabet.
  await renderMd(<Markdown source={"see <@uuuuuuuu> here"} />);
  expect(screen.getByText(/see <@uuuuuuuu> here/)).toBeInTheDocument();
});

test("a ref missing from the cache shows @… then the handle, never @unknown", async () => {
  setup([SAM], [DEV]);
  await renderMd(<Markdown source={`<@${DEV.ref}>`} />);
  expect(await screen.findByText("@…")).toBeInTheDocument();
  expect(screen.queryByText("@unknown")).toBeNull();
  await runFrame();
  expect(await screen.findByRole("link", { name: "@dev, Dev Agent" })).toBeInTheDocument();
  expect(screen.queryByText("@…")).toBeNull();
});

test("a ref nobody has reads @unknown and says so to a screen reader", async () => {
  setup([SAM]);
  await renderMd(<Markdown source={`<@${DEV.ref}>`} />);
  await waitFor(() => expect(frames.length).toBeGreaterThan(0));
  await runFrame();
  expect(await screen.findByText("@unknown")).toBeInTheDocument();
  expect(
    screen.getByText(", This mention doesn't match anyone in this factory"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
});

test("a mention inside a link renders as plain text, not a nested link", async () => {
  setup([DEV]);
  await renderMd(<Markdown source={`[open <@${DEV.ref}> now](/inbox)`} />);
  const outer = await screen.findByRole("link", { name: /open @dev/ });
  expect(within(outer).queryByRole("link")).toBeNull();
  expect(outer.querySelector("a")).toBeNull();
});

test("a tool output shows a mention as raw text", async () => {
  setup([DEV]);
  await renderMd(<Markdown source={`result <@${DEV.ref}>`} mentions={false} untrusted />);
  expect(screen.getByText(`result <@${DEV.ref}>`)).toBeInTheDocument();
  expect(screen.queryByRole("link")).toBeNull();
});

test("an untrusted body (a schedule's message) still shows mentions as chips", async () => {
  setup([DEV]);
  await renderMd(<Markdown source={`ping <@${DEV.ref}>`} untrusted variant="detail" />);
  expect(await screen.findByRole("link", { name: "@dev, Dev Agent" })).toBeInTheDocument();
});

test("copying a message with a chip puts @handle in text/plain and the mention in text/html", async () => {
  setup([DEV]);
  const { container } = await renderMd(<Markdown source={`Ask <@${DEV.ref}> now`} />);
  await screen.findByRole("link", { name: "@dev, Dev Agent" });
  const prose = container.querySelector("p") as HTMLElement;
  const range = document.createRange();
  range.selectNodeContents(prose);
  const sel = window.getSelection() as Selection;
  sel.removeAllRanges();
  sel.addRange(range);
  const setData = vi.fn();
  const ev = new Event("copy", { bubbles: true, cancelable: true });
  Object.assign(ev, { clipboardData: { setData } });
  act(() => {
    prose.dispatchEvent(ev);
  });
  expect(ev.defaultPrevented).toBe(true);
  const data = Object.fromEntries(setData.mock.calls);
  expect(data["text/plain"]).toBe("Ask @dev now");
  expect(data["text/html"]).toBe(`Ask <span data-of-mention="${DEV.ref}">@dev</span> now`);
});

test("copying lines with a chip keeps one line break per break, in text/plain and text/html (T-10)", async () => {
  setup([DEV]);
  const { container } = await renderMd(<Markdown source={`Ask <@${DEV.ref}>\nthen me\nnow`} />);
  await screen.findByRole("link", { name: "@dev, Dev Agent" });
  const prose = container.querySelector("p") as HTMLElement;
  const range = document.createRange();
  range.selectNodeContents(prose);
  const sel = window.getSelection() as Selection;
  sel.removeAllRanges();
  sel.addRange(range);
  const setData = vi.fn();
  const ev = new Event("copy", { bubbles: true, cancelable: true });
  Object.assign(ev, { clipboardData: { setData } });
  act(() => {
    prose.dispatchEvent(ev);
  });
  const data = Object.fromEntries(setData.mock.calls);
  expect(data["text/plain"]).toBe("Ask @dev\nthen me\nnow");
  // Pasted back into the composer, the HTML gives the same text.
  const pasted = fromClipboard({ html: data["text/html"], text: "" }, () => "dev");
  expect(pasted.text).toBe("Ask @dev\nthen me\nnow");
});

test("copying text with no chip leaves the browser's own copy alone", async () => {
  setup([DEV]);
  const { container } = await renderMd(<Markdown source={"plain words"} />);
  const prose = container.querySelector("p") as HTMLElement;
  const range = document.createRange();
  range.selectNodeContents(prose);
  const sel = window.getSelection() as Selection;
  sel.removeAllRanges();
  sel.addRange(range);
  const setData = vi.fn();
  const ev = new Event("copy", { bubbles: true, cancelable: true });
  Object.assign(ev, { clipboardData: { setData } });
  fireEvent(prose, ev);
  expect(ev.defaultPrevented).toBe(false);
  expect(setData).not.toHaveBeenCalled();
});
