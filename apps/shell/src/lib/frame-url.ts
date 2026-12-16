// The one URL builder for a workspace's frame, and its inverse (spec §5.5, T10).
// Deep links, `route`, `navigate`, notification clicks and the add flow all go
// through here, so a path from a server, a message or the address bar can never
// take a frame (or the shell's URL) to another origin.

import { SHELL_CONTRACT_VERSION } from "@brownie/shared";
import { canonicalHost } from "./host.ts";

export class FrameUrlError extends Error {
  override name = "FrameUrlError";
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching controls is the point
const UNSAFE = /[\u0000-\u001f\u007f\\]/;
// `//host`, or a leading slash or backslash hidden behind (repeated) percent-encoding,
// which a router that decodes the path would read as a protocol-relative URL.
const LEADING_CROSSING = /^\/(?:\/|%(?:25)*(?:2f|5c))/i;
const DEV_HOST = /^localhost:[1-9]\d{0,4}$/;

/** `dev: false` is how a test sees a production build; nothing else passes it. */
export type FrameUrlOptions = { dev?: boolean };

// A local dev server (http://localhost:<port>) is accepted in a dev build only.
// `import.meta.env.DEV` is `false` in a production build, so the minifier drops
// every localhost branch below: production can't be talked into one.
function devAllowed(opts: FrameUrlOptions): boolean {
  return import.meta.env.DEV && opts.dev !== false;
}

// A canonical origin: https, or (dev build only) http for a localhost dev server.
function isOrigin(value: string, dev: boolean): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.origin !== value) return false;
  if (url.protocol === "https:") return true;
  return dev && url.protocol === "http:" && url.hostname === "localhost";
}

// A workspace key exactly as canonicalHost produces it (or, dev build only, localhost:<port>).
function isHostKey(host: string, dev: boolean): boolean {
  if (dev && DEV_HOST.test(host)) return true;
  const result = canonicalHost(host);
  return result.ok && result.host === host;
}

function originOfHost(host: string, dev: boolean): string {
  return dev && DEV_HOST.test(host) ? `http://${host}` : `https://${host}`;
}

function isSafePath(path: string): boolean {
  return path.startsWith("/") && !UNSAFE.test(path) && !LEADING_CROSSING.test(path);
}

function assertOnOrigin(url: URL, origin: string): URL {
  if (url.origin !== origin || LEADING_CROSSING.test(url.pathname)) {
    throw new FrameUrlError(`${url.href} is not on ${origin}`);
  }
  return url;
}

// A server path (it must start with one `/`) resolved on the origin, which must stay the same.
function resolvePath(origin: string, path: string): URL {
  if (!isSafePath(path))
    throw new FrameUrlError(`not a path on ${origin}: ${JSON.stringify(path)}`);
  return assertOnOrigin(new URL(path, origin), origin);
}

export function frameUrl(
  origin: string,
  path: string,
  embed: { shellOrigin: string; v: number },
  opts: FrameUrlOptions = {},
): URL {
  const dev = devAllowed(opts);
  if (!isOrigin(origin, dev)) throw new FrameUrlError(`not an origin: ${JSON.stringify(origin)}`);
  if (!isOrigin(embed.shellOrigin, dev))
    throw new FrameUrlError(`not an origin: ${JSON.stringify(embed.shellOrigin)}`);
  if (!Number.isInteger(embed.v) || embed.v < 1 || embed.v > SHELL_CONTRACT_VERSION) {
    throw new FrameUrlError(`not a contract version: ${embed.v}`);
  }
  const url = resolvePath(origin, path);
  // Any `embed` or `v` the path carried is dropped, so the server only ever sees
  // ours. The rest of the query is kept as written (`searchParams.set` would
  // re-encode it, turning `%20` into `+`).
  const rest = withoutEmbed(url.search);
  url.search = `${rest === "" ? "?" : `${rest}&`}embed=${encodeURIComponent(embed.shellOrigin)}&v=${embed.v}`;
  return url;
}

const EMBED_PARAMS = new Set(["embed", "v"]);

function paramName(part: string): string {
  const raw = part.split("=", 1)[0]?.replaceAll("+", " ") ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// Drops `embed` and `v` and keeps every other parameter exactly as written.
function withoutEmbed(search: string): string {
  const kept = search
    .slice(1)
    .split("&")
    .filter((part) => part !== "" && !EMBED_PARAMS.has(paramName(part)));
  return kept.length === 0 ? "" : `?${kept.join("&")}`;
}

// The inverse of frameUrl: the shell URL `/w/<host><path>` mirroring a frame's
// URL (or a server path), without `embed` and `v`.
export function shellPath(host: string, url: URL | string, opts: FrameUrlOptions = {}): string {
  const dev = devAllowed(opts);
  if (!isHostKey(host, dev))
    throw new FrameUrlError(`not a workspace host: ${JSON.stringify(host)}`);
  const origin = originOfHost(host, dev);
  let resolved: URL;
  if (typeof url === "string") {
    if (url.startsWith("/")) {
      resolved = resolvePath(origin, url);
    } else {
      if (UNSAFE.test(url))
        throw new FrameUrlError(`not a URL on ${origin}: ${JSON.stringify(url)}`);
      try {
        resolved = assertOnOrigin(new URL(url), origin);
      } catch (error) {
        if (error instanceof FrameUrlError) throw error;
        throw new FrameUrlError(`not a URL: ${JSON.stringify(url)}`);
      }
    }
  } else {
    resolved = assertOnOrigin(url, origin);
  }
  return `/w/${host}${resolved.pathname}${withoutEmbed(resolved.search)}${resolved.hash}`;
}

const SHELL_PATH = /^\/w\/([^/]+)(\/.*)?$/;

// `/w/<host>[/<path>]` → the workspace host and the server path; anything else is null.
export function parseShellPath(
  pathname: string,
  opts: FrameUrlOptions = {},
): { host: string; path: string } | null {
  const match = SHELL_PATH.exec(pathname);
  if (match === null) return null;
  const host = match[1] ?? "";
  const path = match[2] ?? "/";
  if (!isHostKey(host, devAllowed(opts)) || !isSafePath(path)) return null;
  return { host, path };
}
