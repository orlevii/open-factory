import type { AgentSummary } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { resetRestartLatch } from "@/features/agents/lifecycle";
import { RestartNowButton } from "@/features/session/restart-now-button";
import { mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";

vi.mock("@/components/ui/toaster", () => ({ notify: vi.fn() }));

afterEach(() => {
  cleanup();
  resetRestartLatch();
  vi.unstubAllGlobals();
});

test("a held Restart now makes no request and is described by the reason", async () => {
  const api = mockApi({});
  const takeover = {
    by: "<@orref01>",
    name: "Or Levi",
    since: "2026-12-03T10:00:00.000Z",
    paused: true,
  } as unknown as AgentSummary["takeover"];
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <RestartNowButton agent={{ ref: refFor("dev"), handle: "dev", takeover }} />
    </QueryClientProvider>,
  );
  const button = screen.getByRole("button", { name: "Restart now" });
  expect(button).toHaveAttribute("aria-disabled", "true");
  const reason = document.getElementById(button.getAttribute("aria-describedby") ?? "");
  expect(reason).toHaveTextContent("Or Levi has its browser");
  await userEvent.setup().click(button);
  expect(api.calls.filter((c) => c.url !== "/api/me")).toEqual([]);
});
