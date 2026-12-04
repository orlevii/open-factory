import type Docker from "dockerode";
import { expect, test } from "vitest";
import { dockerodeClient } from "./client.ts";

/** A dockerode stand-in with only the network calls `ensureNetwork` makes. */
function networkStub(o: { exists: boolean; createStatus?: number }) {
  const created: unknown[] = [];
  const stub = {
    getNetwork: () => ({
      inspect: async () => {
        if (!o.exists) throw Object.assign(new Error("no such network"), { statusCode: 404 });
        return {};
      },
    }),
    createNetwork: async (opts: unknown) => {
      created.push(opts);
      if (o.createStatus)
        throw Object.assign(new Error("create failed"), { statusCode: o.createStatus });
      return {};
    },
  };
  return { created, docker: stub as unknown as Docker };
}

test("ensureNetwork creates a missing network with CheckDuplicate and ICC off", async () => {
  const { created, docker } = networkStub({ exists: false });
  await dockerodeClient(docker).ensureNetwork("open-factory-browser", { iccOff: true });
  expect(created).toEqual([
    {
      Name: "open-factory-browser",
      Driver: "bridge",
      CheckDuplicate: true,
      Options: { "com.docker.network.bridge.enable_icc": "false" },
    },
  ]);
});

test("ensureNetwork leaves an existing network alone and treats a concurrent create (409) as done", async () => {
  const existing = networkStub({ exists: true });
  await dockerodeClient(existing.docker).ensureNetwork("n", { iccOff: true });
  expect(existing.created).toEqual([]);

  const raced = networkStub({ exists: false, createStatus: 409 });
  await expect(dockerodeClient(raced.docker).ensureNetwork("n", { iccOff: true })).resolves.toBe(
    undefined,
  );
});
