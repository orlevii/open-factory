import { ADD } from "~/copy.ts";
import type { AddResult } from "~/lib/add-checks.ts";

/** Where a passing add ends until the frames land (PR3b): the server answered and this app can talk to it. */
export function Checked({ result }: { result: Extract<AddResult, { ok: true }> }) {
  return (
    <div role="status" className="grid gap-1">
      <p className="font-medium">{ADD.passed}</p>
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
        {result.info.team.name} · {result.host}
      </p>
    </div>
  );
}
