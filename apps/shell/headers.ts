/**
 * The shell's response headers (spec §8.7). One source: the Vite dev server sends devHeaders(), and
 * the build writes SHELL_HEADERS into dist/_headers, which scripts/check-build.ts checks again.
 */

type Csp = Record<string, string[]>;

const PRODUCTION_CSP: Csp = {
  "default-src": ["'self'"],
  // The boundary: no script runs unless it is a file the shell serves. Never add an unsafe-* here.
  "script-src": ["'self'"],
  // radix-ui (react-remove-scroll), vaul and sonner inject <style> at runtime; the boundary is
  // script-src, which stays 'self' (decision D11/Q21)
  "style-src": ["'self'", "'unsafe-inline'"],
  "img-src": ["'self'", "https:", "data:"],
  // People add arbitrary servers, so their API and their frames are any https origin.
  "connect-src": ["https:"],
  "frame-src": ["https:"],
  "worker-src": ["'self'"],
  "manifest-src": ["'self'"],
  "object-src": ["'none'"],
  "base-uri": ["'none'"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'none'"],
  "require-trusted-types-for": ["'script'"],
  // The one policy the shell creates: it passes the worker script's URL to serviceWorker.register (push/registrations.ts).
  // No 'allow-duplicates' and no `default`: nothing else may make a policy.
  "trusted-types": ["brownie-sw"],
};

/**
 * Dev only (Vite's dev server, never a build): local servers over http, Vite's HMR socket, React
 * Refresh's inline preamble, and no Trusted Types (Vite's client doesn't use a policy).
 */
const DEV_CSP: Csp = {
  ...PRODUCTION_CSP,
  "script-src": ["'self'", "'unsafe-inline'"],
  "connect-src": ["https:", "http://localhost:*", "ws://localhost:*"],
  "frame-src": ["https:", "http://localhost:*"],
  "require-trusted-types-for": [],
  "trusted-types": [],
};

function serialize(csp: Csp): string {
  return Object.entries(csp)
    .filter(([, sources]) => sources.length > 0)
    .map(([directive, sources]) => [directive, ...sources].join(" "))
    .join("; ");
}

function withCsp(csp: Csp): Record<string, string> {
  return {
    "Content-Security-Policy": serialize(csp),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
}

/** Every production shell response (spec §8.7). */
export const SHELL_HEADERS: Record<string, string> = withCsp(PRODUCTION_CSP);

/** The dev server's headers: the production ones with the dev CSP. */
export function devHeaders(): Record<string, string> {
  return withCsp(DEV_CSP);
}

/** A headers object's CSP as directive → sources. */
export function cspOf(headers: Record<string, string>): Map<string, string[]> {
  return parseCsp(headers["Content-Security-Policy"] ?? "");
}

/** A CSP header value as directive → sources. */
export function parseCsp(value: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of value.split(";")) {
    const [directive, ...sources] = part.trim().split(/\s+/);
    if (directive) out.set(directive.toLowerCase(), sources);
  }
  return out;
}
