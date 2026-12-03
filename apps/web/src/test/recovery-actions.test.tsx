import type { AgentSummary } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { resetRestartLatch } from "@/features/agents/lifecycle";
import { RecoveryActions } from "@/features/session/recovery-actions";
import { json, mockApi } from "@/test/mock-api";
import { refFor } from "@/test/refs";
import { agentSummary } from "@/test/session-fixtures";

vi.mock("@/components/ui/toaster", () => ({ notify: vi.fn() }));

afterEach(() => {
  cleanup();
  resetRestartLatch();
  vi.unstubAllGlobals();
});

const takeover = {
  by: "<@orref01>",
  name: "Or Levi",
  since: "2026-12-03T10:00:00.000Z",
  paused: true,
} as unknown as AgentSummary["takeover"];

function renderActions(agent: AgentSummary) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <RecoveryActions agent={agent} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const restartUrl = `/api/agents/${refFor("dev")}/restart`;

test("an errored agent that nobody has taken over restarts", async () => {
  const api = mockApi({ [`POST ${restartUrl}`]: () => json({ status: "restarted_idle" }, 202) });
  renderActions(agentSummary({ status: "errored", errorKind: "crash", takeover: null }));
  const button = screen.getByRole("button", { name: "Restart" });
  expect(button).not.toHaveAttribute("aria-disabled");
  await userEvent.setup().click(button);
  await vi.waitFor(() => expect(api.calls.filter((c) => c.url === restartUrl)).toHaveLength(1));
});

test("an errored agent under a takeover holds Restart with the reason, for click and Enter", async () => {
  const api = mockApi({});
  renderActions(agentSummary({ status: "errored", errorKind: "crash", takeover }));
  const button = screen.getByRole("button", { name: "Restart" });
  expect(button).toHaveAttribute("aria-disabled", "true");
  const reason = document.getElementById(button.getAttribute("aria-describedby") ?? "");
  expect(reason).toHaveTextContent("Or Levi has its browser");
  const u = userEvent.setup();
  await u.click(button);
  button.focus();
  await u.keyboard("{Enter}");
  expect(api.calls.filter((c) => c.url !== "/api/me")).toEqual([]);
});

test("a held Start a new session opens no dialog and posts nothing", async () => {
  const api = mockApi({});
  renderActions(agentSummary({ status: "errored", errorKind: "resume", takeover }));
  const button = screen.getByRole("button", { name: "Start a new session" });
  expect(button).toHaveAttribute("aria-disabled", "true");
  const u = userEvent.setup();
  await u.click(button);
  button.focus();
  await u.keyboard("{Enter}");
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(api.calls.filter((c) => c.url !== "/api/me")).toEqual([]);
});
