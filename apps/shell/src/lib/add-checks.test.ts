import { describe, expect, test, vi } from "vitest";
import { type AddFailure, runAddChecks } from "./add-checks.ts";
import type { DiscoveryResult } from "./discovery.ts";
import type { Workspace } from "./store.ts";

const info = (over: Record<string, unknown> = {}) => ({
  contract: { version: 1, min: 1 },
  server: { version: "1.4.0" },
  origin: "https://a.example",
  team: { name: "Team A", iconUrl: null, maskableIconUrl: null },
  push: { key: "k" },
  allowed: true,
  apps: { origins: [] },
  ...over,
});
const answer = (r: DiscoveryResult) => ({ discover: vi.fn(async () => r) });
const ok = (over?: Record<string, unknown>): DiscoveryResult => ({ kind: "ok", info: info(over) });
const store = (existing?: Partial<Workspace>) => ({
  get: vi.fn(async () => existing as Workspace | undefined),
});

describe("runAddChecks", () => {
  test.each<{
    name: string;
    input: string;
    found?: DiscoveryResult;
    exists?: boolean;
    failure: AddFailure;
  }>([
    { name: "an empty field", input: "  ", failure: "empty" },
    { name: "something that isn't an address", input: "ftp://a.example", failure: "invalid" },
    { name: "an http address", input: "http://a.example", failure: "not-https" },
    { name: "a private address", input: "https://192.168.1.5", failure: "local" },
    {
      name: "a browser that is offline",
      input: "a.example",
      found: { kind: "offline" },
      failure: "offline",
    },
    {
      name: "a server that doesn't answer",
      input: "a.example",
      found: { kind: "unreachable" },
      failure: "unreachable",
    },
    {
      name: "a site that isn't Brownie",
      input: "a.example",
      found: { kind: "not-brownie" },
      failure: "not-brownie",
    },
    {
      name: "a server that doesn't allow this app",
      input: "a.example",
      found: ok({ allowed: false }),
      failure: "not-allowed",
    },
    {
      name: "a server whose contract is older than the app supports",
      input: "a.example",
      found: ok({ contract: { version: 0, min: 0 } }),
      failure: "too-old",
    },
    {
      name: "a server that needs a newer app",
      input: "a.example",
      found: ok({ contract: { version: 3, min: 3 } }),
      failure: "needs-newer-app",
    },
    {
      name: "a server already added",
      input: "a.example",
      found: ok(),
      exists: true,
      failure: "exists",
    },
  ])("$name fails as $failure", async ({ input, found, exists, failure }) => {
    const result = await runAddChecks(input, {
      ...answer(found ?? { kind: "unreachable" }),
      store: store(exists ? { host: "a.example" } : undefined),
      dev: false,
    });
    expect(result).toMatchObject({ ok: false, failure });
  });

  test("an http address is refused before any network call", async () => {
    const deps = { ...answer(ok()), store: store(), dev: false };
    expect(await runAddChecks("http://a.example", deps)).toMatchObject({
      ok: false,
      failure: "not-https",
      suggestion: "https://a.example",
    });
    expect(deps.discover).not.toHaveBeenCalled();
    expect(deps.store.get).not.toHaveBeenCalled();
  });

  test("a failed check stops the later ones", async () => {
    const deps = {
      ...answer(ok({ allowed: false, contract: { version: 0, min: 0 } })),
      store: store(),
      dev: false,
    };
    expect(await runAddChecks("a.example", deps)).toMatchObject({ failure: "not-allowed" });
    expect(deps.store.get).not.toHaveBeenCalled();
  });

  test("a failure names the host, the origin and the server's version for its action and sentence", async () => {
    const result = await runAddChecks("https://A.example/", {
      ...answer(ok({ contract: { version: 0, min: 0 } })),
      store: store(),
      dev: false,
    });
    expect(result).toEqual({
      ok: false,
      failure: "too-old",
      host: "a.example",
      origin: "https://a.example",
      serverVersion: "1.4.0",
    });
  });

  test("a passing server comes back with its canonical host, discovery and negotiated version", async () => {
    const found = ok({ contract: { version: 2, min: 1 } });
    const result = await runAddChecks("https://A.example:443/", {
      ...answer(found),
      store: store(),
      dev: false,
    });
    expect(result).toMatchObject({
      ok: true,
      host: "a.example",
      origin: "https://a.example",
      v: 1,
    });
  });

  test("http://localhost:<port> passes in a dev build and is refused in a production build", async () => {
    const found = ok({ origin: "http://localhost:3230" });
    const dev = await runAddChecks("http://localhost:3230", {
      ...answer(found),
      store: store(),
      dev: true,
    });
    expect(dev).toMatchObject({
      ok: true,
      host: "localhost:3230",
      origin: "http://localhost:3230",
    });
    const prod = await runAddChecks("http://localhost:3230", {
      ...answer(found),
      store: store(),
      dev: false,
    });
    expect(prod).toMatchObject({ ok: false, failure: "not-https" });
  });
});
