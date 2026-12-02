import { waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { json, mockApi } from "@/test/mock-api";
import { alice, renderApp } from "@/test/render-app";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: () => ({ close() {}, status: () => "open", send: () => true }),
}));

test("bare /settings lands on the first section without a history entry", async () => {
  mockApi({ "GET /api/agents": () => json({ agents: [], running: { count: 0 } }) });
  const { router } = renderApp("/settings", alice);
  await waitFor(() => expect(router.state.location.pathname).toBe("/settings/credentials"));
  await waitFor(() => expect(router.state.status).toBe("idle"));
  expect(router.history.canGoBack()).toBe(false);
});
