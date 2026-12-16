import { QueryClientProvider } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { createQueryClient } from "@/lib/query-client";
import { useDocumentTitle } from "@/lib/use-document-title";
import { discovery } from "@/test/fake-shell";
import { json, mockApi } from "@/test/mock-api";
import { renderEmbedded } from "@/test/render-embedded";
import { EmbeddedAppearance, EmbeddedUnread } from "./embedded-bridge";

afterEach(() => vi.unstubAllGlobals());

const withQueries = (ui: ReactElement) => (
  <QueryClientProvider client={createQueryClient({ queries: { retry: false } })}>
    {ui}
  </QueryClientProvider>
);

test("the shell's theme is not stored as the server's own preference", () => {
  localStorage.clear();
  renderEmbedded(<EmbeddedAppearance />, { theme: "dark" });
  expect(localStorage.getItem("bwn-theme")).toBeNull();
});

test("an unread count over the contract's cap is reported as the cap", async () => {
  mockApi({ "GET /api/inbox/unread-count": () => json({ count: 5_000_000, byAgent: {} }) });
  const { sent } = renderEmbedded(withQueries(<EmbeddedUnread />));
  await waitFor(() => expect(sent()).toContainEqual(expect.objectContaining({ type: "unread" })));
  expect(sent().filter((m) => m.type === "unread")).toEqual([
    expect.objectContaining({ count: 1_000_000 }),
  ]);
});

function Titled({ page }: { page: string }) {
  useDocumentTitle(page);
  return null;
}

test("a title over the contract's 200 is cut without splitting a character", async () => {
  mockApi({ "GET /api/shell": () => json(discovery) });
  // The emoji's two code units sit at 199 and 200: cutting at 200 would leave half of it.
  const page = `${"a".repeat(199)}😀`;
  const { sent } = renderEmbedded(withQueries(<Titled page={page} />));
  await waitFor(() => expect(document.title).toBe(`${page} · mindmount`));
  const titles = sent().filter((m) => m.type === "title");
  expect(titles.at(-1)).toEqual(expect.objectContaining({ title: "a".repeat(199) }));
});
