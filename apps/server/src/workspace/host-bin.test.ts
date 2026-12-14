import { mkdtempSync, readlinkSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { ensureHostBin } from "./host-bin.ts";
import { hostBinDir } from "./paths.ts";

const tmp = () => mkdtempSync(path.join(tmpdir(), "host-bin-"));

test("creates bin/bwn as a link to the bundle", async () => {
  const home = tmp();
  const bin = await ensureHostBin(home, "/cli/bwn.js");
  expect(bin).toBe(path.join(hostBinDir(home), "bwn"));
  expect(readlinkSync(bin)).toBe("/cli/bwn.js");
});

test("re-points a stale link", async () => {
  const home = tmp();
  await ensureHostBin(home, "/old/bwn.js");
  symlinkSync("/x", path.join(hostBinDir(home), "stray"));
  const bin = await ensureHostBin(home, "/new/bwn.js");
  expect(readlinkSync(bin)).toBe("/new/bwn.js");
  expect(readlinkSync(await ensureHostBin(home, "/new/bwn.js"))).toBe("/new/bwn.js");
});
