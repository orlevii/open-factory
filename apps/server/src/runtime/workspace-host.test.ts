import { expect, test, vi } from "vitest";
import type { CleanupTarget } from "../agents/agent-runtime.ts";
import { dockerCleanup } from "../agents/runtimes.ts";
import { WorkspaceHosts } from "./workspace-host.ts";

/** B1 has no branch kind: two agents share an owner only through this stub (B2 adds the real case). */
const owners = vi.hoisted(() => new Map<string, string>());
vi.mock("../agents/workspace-owner.ts", () => ({
  workspaceOwner: (a: { id: string }) => owners.get(a.id) ?? a.id,
  ownerRef: async () => {
    throw new Error("not used here");
  },
}));

test("acquire and release are idempotent per process; live lists the workspace's processes", () => {
  const h = new WorkspaceHosts();
  expect(h.live("o")).toEqual(new Set());
  h.acquire("o", "o");
  h.acquire("o", "o");
  h.acquire("o", "b");
  expect(h.live("o")).toEqual(new Set(["o", "b"]));
  expect(h.live("other")).toEqual(new Set());
  expect(h.othersLive("o", "o")).toBe(true);
  expect(h.othersLive("other", "x")).toBe(false);
  expect(h.release("o", "b")).toBe(1);
  expect(h.release("o", "b")).toBe(1);
  expect(h.othersLive("o", "o")).toBe(false);
  expect(h.release("o", "o")).toBe(0);
  expect(h.release("o", "o")).toBe(0);
  expect(h.release("never", "x")).toBe(0);
});

test("joined: only a process that acquired while another was live", () => {
  const h = new WorkspaceHosts();
  expect(h.joined("o", "o")).toBe(false); // never acquired: not joined, so the scrub runs
  h.acquire("o", "o");
  h.acquire("o", "b");
  expect(h.joined("o", "o")).toBe(false);
  expect(h.joined("o", "b")).toBe(true);
  h.release("o", "o");
  expect(h.joined("o", "b")).toBe(true); // what counts is the moment it acquired
  h.release("o", "b");
  expect(h.joined("o", "b")).toBe(false);
  h.acquire("o", "b");
  expect(h.joined("o", "b")).toBe(false);
});

test("release returns the processes left; the container stop runs only at zero", async () => {
  owners.set("b", "o");
  const stops: [string, string][] = [];
  const hosts = new WorkspaceHosts();
  const cleanup = dockerCleanup(
    {
      stopIfRunning: async (id, ref) => {
        stops.push([id, ref]);
        return true;
      },
    },
    { refOfAgent: async (id) => `ref-${id}` },
    hosts,
  );
  const target = (id: string) => ({ id, runtime: "docker" }) as CleanupTarget;
  hosts.acquire("o", "o");
  hosts.acquire("o", "b");

  // The branch's process ends first: the owner's process still runs in the container.
  expect(await cleanup(target("b"))).toBeUndefined();
  expect(stops).toEqual([]);
  expect(hosts.live("o")).toEqual(new Set(["o"]));

  // The last process: the owner's container (its id and ref, never the branch's) is stopped.
  expect(await cleanup(target("o"))).toEqual({ container: "stopped" });
  expect(stops).toEqual([["o", "ref-o"]]);

  // A cleanup with nothing acquired (a boot leftover, a Restart's retry) stops as before.
  expect(await cleanup(target("o"))).toEqual({ container: "stopped" });
  expect(stops).toHaveLength(2);
  owners.clear();
});
