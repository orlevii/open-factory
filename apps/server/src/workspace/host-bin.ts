import { mkdir, rename, symlink, unlink } from "node:fs/promises";
import path from "node:path";
import { hostBinDir } from "./paths.ts";

/**
 * Makes `<brownieHome>/bin/bwn` a symlink to the CLI bundle and returns its path. An existing link is re-pointed
 * atomically (link to a temp name, then rename), so a concurrent start never sees it missing.
 */
export async function ensureHostBin(brownieHome: string, cliBundle: string): Promise<string> {
  const dir = hostBinDir(brownieHome);
  await mkdir(dir, { recursive: true });
  const bin = path.join(dir, "bwn");
  const tmp = path.join(dir, `.bwn.${process.pid}.${Date.now()}`);
  await symlink(cliBundle, tmp);
  try {
    await rename(tmp, bin);
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
  return bin;
}
