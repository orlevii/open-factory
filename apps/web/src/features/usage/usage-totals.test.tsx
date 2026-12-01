import type { Totals } from "@open-factory/shared";
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import { UsageTotals } from "./usage-totals";

const totals = (o: Partial<Totals> = {}): Totals => ({
  costUsd: 1.2,
  costComplete: true,
  inputTokens: 1000,
  outputTokens: 500,
  cacheWriteTokens: 0,
  cachedInputTokens: 0,
  turns: 3,
  ...o,
});

test("an incomplete dollar total says Claude Code only", () => {
  render(
    <UsageTotals
      total={totals({ costComplete: false })}
      own={totals()}
      spawned={[]}
      persistent={false}
    />,
  );
  expect(screen.getByText(/\$1\.20 \(Claude Code only\)/)).toBeTruthy();
});

test("a complete total has no note", () => {
  render(<UsageTotals total={totals()} own={totals()} spawned={[]} persistent={false} />);
  expect(screen.queryByText(/Claude Code only/)).toBeNull();
  expect(screen.getByText("$1.20")).toBeTruthy();
});

test("a total with no costed turn reads a dash and keeps its tokens", () => {
  render(
    <UsageTotals
      total={totals({ costUsd: null, costComplete: false })}
      own={totals()}
      spawned={[]}
      persistent={false}
    />,
  );
  expect(screen.getByText("—")).toBeTruthy();
  expect(screen.queryByText(/Claude Code only/)).toBeNull();
  expect(screen.getByText(/1k in/)).toBeTruthy();
});

test("the spawned sub-line is labelled only when a spawned part lacks cost", () => {
  const own = totals({ costComplete: false, turns: 2 });
  const child = totals({ costUsd: 0.5, turns: 1 });
  const total = totals({ costUsd: 1.7, costComplete: false, turns: 3 });
  render(<UsageTotals total={total} own={own} spawned={[child]} persistent />);
  const line = screen.getByText(/^Own /);
  expect(line.textContent).toContain("Own $1.20 (Claude Code only)");
  expect(line.textContent).toMatch(/spawned \$0\.50$/);
});

test("the spawned sub-line carries the note when a spawned part lacks cost", () => {
  const child = totals({ costUsd: 0.5, costComplete: false, turns: 1 });
  const total = totals({ costUsd: 1.7, costComplete: false, turns: 3 });
  render(<UsageTotals total={total} own={totals({ turns: 2 })} spawned={[child]} persistent />);
  expect(screen.getByText(/^Own /).textContent).toMatch(/spawned \$0\.50 \(Claude Code only\)$/);
});
