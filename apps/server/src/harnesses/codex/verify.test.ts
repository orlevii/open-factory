import { expect, test } from "vitest";
import { verifyCodexKey } from "./verify.ts";

const KEY = "sk-test-FAKE-verify";
function stub(r: Response | Error) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (r instanceof Error) throw r;
    return r;
  };
  return { fn: fn as typeof fetch, calls };
}

test("200 is verified, and the request is GET /v1/models with the bearer key", async () => {
  const s = stub(new Response("{}", { status: 200 }));
  expect(await verifyCodexKey(KEY, s.fn)).toEqual({ ok: true });
  expect(s.calls).toHaveLength(1);
  expect(s.calls[0]?.url).toBe("https://api.openai.com/v1/models");
  expect(s.calls[0]?.init?.method ?? "GET").toBe("GET");
  expect(new Headers(s.calls[0]?.init?.headers).get("authorization")).toBe(`Bearer ${KEY}`);
});

test.each([401, 403])("%i is rejected", async (status) => {
  const r = await verifyCodexKey(KEY, stub(new Response("no", { status })).fn);
  expect(r).toMatchObject({ ok: false, kind: "rejected" });
  expect(JSON.stringify(r)).not.toContain(KEY);
});

test.each([500, 429, 404])("%i is couldn't verify", async (status) => {
  const r = await verifyCodexKey(KEY, stub(new Response("x", { status })).fn);
  expect(r).toEqual({
    ok: false,
    kind: "unreachable",
    message: "Couldn't reach OpenAI. Try again.",
  });
});

test("a network error is couldn't verify and never carries the key", async () => {
  const r = await verifyCodexKey(KEY, stub(new Error(`connect failed for ${KEY}`)).fn);
  expect(r).toEqual({
    ok: false,
    kind: "unreachable",
    message: "Couldn't reach OpenAI. Try again.",
  });
  expect(JSON.stringify(r)).not.toContain(KEY);
});
