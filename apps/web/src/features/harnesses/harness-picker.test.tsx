import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  credential,
  harnessesBody,
  harnessesBothBody,
  mockWorld,
} from "@/test/agent-screens-fixtures";
import { json } from "@/test/mock-api";
import { HarnessPicker } from "./harness-picker";
import { useHarnessOptions } from "./use-harness-options";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const bothInstalled = (over: Partial<{ codexInstalled: boolean }> = {}) => ({
  "GET /api/harnesses": () =>
    json(
      over.codexInstalled === false
        ? {
            harnesses: [
              harnessesBody.harnesses[0],
              { ...harnessesBothBody.harnesses[1], installed: false },
            ],
          }
        : harnessesBothBody,
    ),
});

const claudeTwo = [credential("work"), credential("home")];

/** Mounts the hook and the picker it feeds, the way a form does. */
function Form({
  lockedBy,
  onChange = () => {},
}: {
  lockedBy?: string;
  onChange?: (id: string) => void;
}) {
  const { options, preferred } = useHarnessOptions();
  if (!options) return null;
  return (
    <HarnessPicker value={preferred} onChange={onChange} options={options} lockedBy={lockedBy} />
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test("two installed harnesses render as cards with each one's credential status", async () => {
  mockWorld({ credentials: claudeTwo, extra: bothInstalled() });
  render(<Form />, { wrapper });
  const claude = await screen.findByRole("radio", { name: "Claude Code" });
  expect(claude).toHaveAccessibleDescription("2 credentials");
  const codex = screen.getByRole("radio", { name: "Codex" });
  expect(codex).toHaveAccessibleDescription("Not signed in");
});

test("a harness that isn't installed is a disabled card saying Not installed", async () => {
  mockWorld({ credentials: claudeTwo, extra: bothInstalled({ codexInstalled: false }) });
  render(<Form />, { wrapper });
  const codex = await screen.findByRole("radio", { name: "Codex" });
  expect(codex).toBeDisabled();
  expect(codex).toHaveAccessibleDescription("Not installed");
});

test("one usable harness is a read-only line, not a radiogroup", async () => {
  mockWorld({ credentials: claudeTwo, extra: { "GET /api/harnesses": () => json(harnessesBody) } });
  render(<Form />, { wrapper });
  expect(await screen.findByText("Harness · Claude Code")).toBeInTheDocument();
  expect(screen.queryByRole("radiogroup")).toBeNull();
});

test("lockedBy disables every card and says why", async () => {
  mockWorld({ credentials: claudeTwo, extra: bothInstalled() });
  render(<Form lockedBy="backend-dev" />, { wrapper });
  const group = await screen.findByRole("radiogroup");
  for (const radio of screen.getAllByRole("radio")) expect(radio).toBeDisabled();
  expect(group).toHaveAccessibleDescription("Set by profile backend-dev. Choose Blank to change.");
});

test("arrows move and select; onChange gets the id", async () => {
  mockWorld({ credentials: claudeTwo, extra: bothInstalled() });
  const onChange = vi.fn();
  render(<Form onChange={onChange} />, { wrapper });
  const claude = await screen.findByRole("radio", { name: "Claude Code" });
  claude.focus();
  // Radix moves focus after the keydown and selects only while the arrow is still held, so hold it down.
  await userEvent.keyboard("[ArrowRight>]");
  await waitFor(() => expect(onChange).toHaveBeenCalledWith("codex"));
  await userEvent.keyboard("[/ArrowRight]");
});

describe("preferred harness", () => {
  test.each([
    {
      name: "last used installed → it",
      last: "codex",
      codexInstalled: true,
      expected: "codex",
    },
    {
      name: "last used not installed → first with a credential",
      last: "codex",
      codexInstalled: false,
      expected: "claude",
    },
    {
      name: "none with a credential → first installed",
      last: undefined,
      codexInstalled: true,
      credentials: [] as ReturnType<typeof credential>[],
      expected: "claude",
    },
  ])("$name", async ({ last, codexInstalled, credentials, expected }) => {
    if (last) localStorage.setItem("of-last-harness", last);
    mockWorld({
      credentials: credentials ?? claudeTwo,
      extra: bothInstalled({ codexInstalled }),
    });
    const { result } = renderHook(() => useHarnessOptions(), { wrapper });
    await waitFor(() => expect(result.current.options).toBeDefined());
    expect(result.current.preferred).toBe(expected);
  });
});
