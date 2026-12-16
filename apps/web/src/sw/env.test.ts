import { afterEach, expect, test, vi } from "vitest";
import { webWorkerEnv } from "./env";

afterEach(() => vi.unstubAllGlobals());

test.each([
  ["a mark-read", "/api/inbox/i1/read", { method: "POST" }],
  [
    "the dismiss report",
    "/api/push/dismissable",
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
  ],
])("the server's own worker sends %s with its session cookie", async (_, path, init) => {
  const fetch = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetch);
  await webWorkerEnv.api(path, init);
  expect(fetch).toHaveBeenCalledWith(path, { ...init, credentials: "same-origin" });
});
