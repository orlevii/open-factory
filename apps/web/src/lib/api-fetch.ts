import { type ApiFetchOptions, apiFetch as sharedApiFetch } from "@brownie/shared";
import { bearerFetch } from "./auth-transport";

/** The web app's `apiFetch`: every API request goes through `bearerFetch` (an embedded frame's token). */
export function apiFetch<T>(path: string, opts: Omit<ApiFetchOptions<T>, "fetchImpl">): Promise<T> {
  return sharedApiFetch(path, { ...opts, fetchImpl: bearerFetch });
}
