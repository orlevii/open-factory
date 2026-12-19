import path from "node:path";
import type { DriveClient } from "../client.ts";
import { createFakeDrive } from "./fake-drive.ts";

const drives = new Map<string, ReturnType<typeof createFakeDrive>>();

/**
 * The fake drive of a test's `BROWNIE_HOME`: the same one for every helper that is given the same home, so a store, an
 * index and an app built over one home share their trees without passing the drive around.
 */
export function driveOfHome(home: string): DriveClient & ReturnType<typeof createFakeDrive> {
  const key = path.resolve(home);
  let d = drives.get(key);
  if (!d) {
    d = createFakeDrive();
    drives.set(key, d);
  }
  return d;
}
