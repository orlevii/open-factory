import { apiConfig, apiFetch } from "@brownie/shared";
import { z } from "zod";

/**
 * SPIKE T-20 (throwaway): embedded mode. The shell frames `/?embed=1`; the framed UI runs on a bearer token kept in its own
 * (partitioned) storage and talks to the shell by postMessage (origin-checked: the parent's origin must be one the server
 * lists in `/api/shell`).
 */
const V = 1;
const sp = new URLSearchParams(location.search);
if (sp.get("embed") === "1") {
  try {
    sessionStorage.setItem("brownie.embed", "1");
  } catch {}
}
export const embedded = (() => {
  try {
    return sp.get("embed") === "1" || sessionStorage.getItem("brownie.embed") === "1";
  } catch {
    return sp.get("embed") === "1";
  }
})();

// ?auth=cookie: test the cookie-only (CHIPS) variant: no bearer token, no signed links.
try {
  if (sp.get("auth")) sessionStorage.setItem("brownie.auth", sp.get("auth") as string);
} catch {}
export const cookieOnly = (() => {
  try {
    return sessionStorage.getItem("brownie.auth") === "cookie";
  } catch {
    return sp.get("auth") === "cookie";
  }
})();

let memToken: string | undefined;
export const storage = { ok: true as boolean, error: "" };
export function getToken(): string | undefined {
  if (cookieOnly) return undefined;
  try {
    return localStorage.getItem("brownie.token") ?? memToken;
  } catch {
    return memToken;
  }
}
let parentOrigin: string | undefined;
let allowed: string[] = [];
const outbox: unknown[] = [];

function post(msg: Record<string, unknown>) {
  const full = { brownie: V, ...msg };
  if (!parentOrigin) {
    outbox.push(full);
    return;
  }
  window.parent.postMessage(full, parentOrigin);
}

export function setToken(t: string | undefined) {
  if (cookieOnly) {
    if (embedded) post(t ? { type: "signed-in" } : { type: "signed-out" });
    return;
  }
  memToken = t;
  try {
    if (t) localStorage.setItem("brownie.token", t);
    else localStorage.removeItem("brownie.token");
    storage.ok = true;
  } catch (e) {
    storage.ok = false;
    storage.error = String(e);
  }
  if (embedded) post(t ? { type: "signed-in", token: t } : { type: "signed-out" });
}
export function captureToken(res: Response) {
  const t = res.headers.get("set-auth-token");
  if (t) setToken(t);
}

/** A 60 s signed copy of an /api path (images, downloads, WebSockets: a frame can't count on the cookie). */
export async function signedPath(path: string): Promise<string> {
  if (cookieOnly) return path;
  const { url } = await apiFetch("/api/links", {
    method: "POST",
    body: { url: path },
    schema: z.object({ url: z.string() }),
  });
  return url;
}

if (embedded) {
  apiConfig.token = getToken;
  const inFrame = window.parent !== window;
  if (inFrame) {
    void fetch("/api/shell")
      .then((r) => r.json())
      .then((j: { allowedOrigins: string[] }) => {
        allowed = j.allowedOrigins;
        window.parent.postMessage({ brownie: V, type: "hello" }, "*");
      });
    window.addEventListener("message", (e) => {
      if (e.source !== window.parent || !allowed.includes(e.origin)) return;
      const m = e.data as { brownie?: number; type?: string; token?: string; path?: string };
      if (m?.brownie !== V) return;
      if (!parentOrigin) {
        parentOrigin = e.origin;
        for (const q of outbox.splice(0)) window.parent.postMessage(q, parentOrigin);
      }
      if (m.type === "token" && m.token && !getToken()) {
        setToken(m.token);
        window.dispatchEvent(new CustomEvent("brownie:token"));
      }
      if (m.type === "navigate" && m.path) window.dispatchEvent(new CustomEvent("brownie:navigate", { detail: m.path }));
    });
  }
}

/** A popup sign-in (provider refuses frames): the popup is same-origin with this page and returns the session token. */
export function startPopupSignIn(): Promise<string> {
  return new Promise((resolve, reject) => {
    const w = window.open("/api/shell/oauth/start", "brownie-oauth", "popup,width=480,height=640");
    if (!w) return reject(new Error("popup blocked"));
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.data?.brownie !== "oauth-token") return;
      window.removeEventListener("message", onMsg);
      resolve(String(e.data.token));
    };
    window.addEventListener("message", onMsg);
  });
}

export function reportRoute(path: string) {
  if (!embedded) return;
  const u = new URL(path, location.origin);
  u.searchParams.delete("embed");
  u.searchParams.delete("auth");
  post({ type: "route", path: u.pathname + u.search });
}
