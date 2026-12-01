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
  cacheReadTokens: 0,
  turns: 3,
  ...o,
});

test("an incomplete dollar total says Claude Code only", () => {
  render(<UsageTotals total={totals({ costComplete: false })} own={totals()} persistent={false} />);
  expect(screen.getByText(/\$1\.20 \(Claude Code only\)/)).toBeTruthy();
});

test("a complete total has no note", () => {
  render(<UsageTotals total={totals()} own={totals()} persistent={false} />);
  expect(screen.queryByText(/Claude Code only/)).toBeNull();
  expect(screen.getByText("$1.20")).toBeTruthy();
});

test("a total with no costed turn reads a dash and keeps its tokens", () => {
  render(
    <UsageTotals
      total={totals({ costUsd: null, costComplete: false })}
      own={totals()}
      persistent={false}
    />,
  );
  expect(screen.getByText("—")).toBeTruthy();
  expect(screen.queryByText(/Claude Code only/)).toBeNull();
  expect(screen.getByText(/1k in/)).toBeTruthy();
});
