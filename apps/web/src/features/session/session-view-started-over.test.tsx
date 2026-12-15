import type { ServerMessage } from "@brownie/shared";
import { screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { resetSheets } from "@/features/sheets/sheet-store";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { alice, renderApp } from "@/test/render-app";
import { agentSummary, resetSeq, se } from "@/test/session-fixtures";

vi.mock("@/lib/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("@/lib/ws", () => ({
  connectWs: (o: { onMessage?: (m: ServerMessage) => void; onOpen?: () => void }) => {
    setTimeout(() => o.onOpen?.(), 0);
    return { close() {}, status: () => "open", send: () => true };
  },
}));
afterEach(() => {
  resetSheets();
  resetSeq();
  vi.unstubAllGlobals();
});

// A Chief of Staff's ex-main is a session whose parent is the Chief of Staff; its own `chiefOfStaff` is false.
test("a Chief of Staff's ex-main shows Started over with the earlier conversation kept, in the Session view", async () => {
  resetSeq();
  const handle = "cos-old";
  const ref = refFor(handle);
  const agent = agentSummary({
    handle,
    displayName: "Chief of Staff · old",
    kind: "session",
    chiefOfStaff: false,
    session: {
      name: "old",
      firstLine: "",
      parentRef: refFor("cos"),
      startedAt: "2026-12-10T10:00:00.000Z",
      parentArchived: false,
      parentChiefOfStaff: true,
    },
  });
  mockApi({
    [`GET /api/agents/${ref}`]: () => json({ agent, queue: [], lastSeq: 1 }),
    [`GET /api/agents/${ref}/events?`]: () =>
      json({
        hasMore: { before: false, after: false },
        events: [se({ type: "session_reset", by: "@or", endedSession: "k7x2m9qd" })],
      }),
    "GET /api/agents?ended=exclude": () => json({ agents: [agent], running: { count: 0 } }),
    "GET /api/agents?ended=only": () => json({ agents: [], more: false, running: { count: 0 } }),
    "GET /api/principals": () => json({ principals: [] }),
  });
  renderApp(`/agents/${ref}/session`, alice);
  await waitFor(() =>
    expect(screen.getByText(/The earlier conversation is kept\./)).toBeInTheDocument(),
  );
});
