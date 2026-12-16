import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mintLinks, mintRequests } from "@/test/fake-links";
import { json, type MockApi, mockApi } from "@/test/mock-api";
import { clearSignedUrls, signedUrl, useSignedUrl, useSignedUrls } from "./signed-url";

let api: MockApi;
beforeEach(() => {
  clearSignedUrls();
  api = mockApi({ "POST /api/links": mintLinks() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const mints = () => mintRequests(api.calls);
const flush = () => act(async () => {});

function Avatar({ path }: { path: string }) {
  const src = useSignedUrl(path);
  return src ? <img alt={path} src={src} /> : <span>loading {path}</span>;
}

function Gallery({ paths }: { paths: string[] }) {
  const links = useSignedUrls(paths);
  return (
    <ul>
      {paths.map((p) => (
        <li key={p}>{links.get(p) ?? "pending"}</li>
      ))}
    </ul>
  );
}

test("fifty avatars cost one mint request", async () => {
  const paths = Array.from({ length: 50 }, (_, i) => `/api/agents/a${i}/avatar`);
  render(
    <div>
      {paths.map((p) => (
        <Avatar key={p} path={p} />
      ))}
    </div>,
  );
  await flush();
  expect(mints()).toEqual([paths]);
  for (const p of paths)
    expect(screen.getByRole("img", { name: p }).getAttribute("src")).toMatch(
      new RegExp(`^${p}\\?uid=u1&sid=s1&exp=\\d+&sig=sig\\d+$`),
    );
});

test("150 paths are minted in two batches and all resolve", async () => {
  const paths = Array.from({ length: 150 }, (_, i) => `/api/files/raw?path=img${i}.png`);
  render(<Gallery paths={paths} />);
  await flush();
  expect(mints().map((b) => b.length)).toEqual([100, 50]);
  expect(mints().flat().sort()).toEqual([...paths].sort());
  const items = screen.getAllByRole("listitem").map((li) => li.textContent);
  expect(items.filter((t) => t?.includes("&sig="))).toHaveLength(150);
});

test("a cached link is reused until 10 s before expiry, then re-minted", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const first = await signedUrl("/api/agents/a/avatar");
  vi.advanceTimersByTime(49_000);
  expect(await signedUrl("/api/agents/a/avatar")).toBe(first);
  expect(mints()).toHaveLength(1);
  vi.advanceTimersByTime(1_000);
  const second = await signedUrl("/api/agents/a/avatar");
  expect(second).not.toBe(first);
  expect(mints()).toHaveLength(2);
});

test("a link left on screen is replaced before it expires, once per lifetime", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  render(<Avatar path="/api/agents/a/avatar" />);
  await flush();
  const img = () => screen.getByRole("img").getAttribute("src");
  const first = img();
  await act(async () => vi.advanceTimersByTime(49_999));
  expect(img()).toBe(first);
  await act(async () => vi.advanceTimersByTime(1));
  expect(img()).not.toBe(first);
  expect(mints()).toHaveLength(2);
  // An hour on screen: one mint per 50 s, never a loop.
  for (let i = 0; i < 70; i++) await act(async () => vi.advanceTimersByTime(50_000));
  expect(mints()).toHaveLength(72);
  expect(img()).toContain("&sig=sig72");
});

test("an unmounted image stops re-minting", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const view = render(<Avatar path="/api/agents/a/avatar" />);
  await flush();
  view.unmount();
  await act(async () => vi.advanceTimersByTime(600_000));
  expect(mints()).toHaveLength(1);
});

test("asks for a path already being minted share its request", async () => {
  const a = signedUrl("/api/agents/a/avatar");
  await Promise.resolve(); // the batch has gone out
  const b = signedUrl("/api/agents/a/avatar");
  expect(await b).toBe(await a);
  expect(mints()).toEqual([["/api/agents/a/avatar"]]);
});

test("a failed mint isn't cached: the next ask mints again", async () => {
  api.on("POST /api/links", () => json({ error: { code: "internal", message: "boom" } }, 500));
  await expect(signedUrl("/api/agents/a/avatar")).rejects.toThrow();
  api.on("POST /api/links", mintLinks());
  await expect(signedUrl("/api/agents/a/avatar")).resolves.toContain("&sig=");
  expect(mints()).toHaveLength(2);
});

test("a fresh link is minted anew even when one is cached", async () => {
  const cached = await signedUrl("/api/ws");
  const fresh = await signedUrl("/api/ws", { fresh: true });
  expect(fresh).not.toBe(cached);
  expect(await signedUrl("/api/ws")).toBe(cached);
  expect(mints()).toHaveLength(2);
});

test.each(["https://evil.example/api/x", "//evil.example/api/x", "/assets/x.png"])(
  "%s is refused without a request, and doesn't spoil the batch it was asked with",
  async (bad) => {
    const good = signedUrl("/api/agents/a/avatar");
    await expect(signedUrl(bad)).rejects.toThrow();
    await expect(good).resolves.toContain("&sig=");
    expect(mints()).toEqual([["/api/agents/a/avatar"]]);
  },
);
