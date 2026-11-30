import path from "node:path";
import { ApiError } from "../errors.ts";

const INVALID_PATH = "That isn't a valid path.";

/** "" is the root. Throws ApiError(400, "invalid_path", "That isn't a valid path.") */
export function parseWalkedPath(raw: string): string[] {
  if (raw === "") return [];
  if (raw.includes("\0") || raw.startsWith("/"))
    throw new ApiError(400, "invalid_path", INVALID_PATH);
  const segments = raw.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new ApiError(400, "invalid_path", INVALID_PATH);
    }
  }
  return segments;
}

export function resolveWalked(workdir: string, segments: string[]): string {
  return path.join(workdir, ...segments);
}
