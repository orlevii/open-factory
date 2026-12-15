import type { z } from "zod";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    /** The whole parsed `error` object: extra fields such as `fields`, `currentHash`, `usedBy`, `output`. */
    public readonly body: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * Where calls go and who they are: empty for the same-origin web app; the hosted client app sets both once per
 * workspace (an absolute server URL and that server's bearer token).
 */
export const apiConfig: { baseUrl: string; token?: () => string | undefined } = { baseUrl: "" };

export interface ApiFetchOptions<T> {
  baseUrl?: string;
  token?: string;
  method?: string;
  body?: unknown;
  /** Sent raw as `text/plain; charset=utf-8`. Exclusive with `body`. */
  text?: string;
  schema: z.ZodType<T>;
  fetchImpl?: typeof fetch;
  /** Aborts the request (React Query passes one so a query nobody watches any more is cancelled). */
  signal?: AbortSignal;
}

export async function apiFetch<T>(path: string, opts: ApiFetchOptions<T>): Promise<T> {
  if (opts.body !== undefined && opts.text !== undefined) {
    throw new Error("apiFetch takes body or text, not both");
  }
  const headers = new Headers();
  const token = opts.token ?? apiConfig.token?.();
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (opts.body !== undefined) headers.set("content-type", "application/json");
  if (opts.text !== undefined) headers.set("content-type", "text/plain; charset=utf-8");
  const res = await (opts.fetchImpl ?? fetch)(`${opts.baseUrl ?? apiConfig.baseUrl}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body:
      opts.text !== undefined
        ? opts.text
        : opts.body === undefined
          ? undefined
          : JSON.stringify(opts.body),
    // A hosted client talks to another origin with a bearer token: no cookies (and no CORS credentials mode).
    credentials: (opts.baseUrl ?? apiConfig.baseUrl) ? "omit" : "include",
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!res.ok) {
    const d = data as
      | {
          error?: { code?: string; message?: string } & Record<string, unknown>;
          code?: string;
          message?: string;
        }
      | undefined;
    const code = d?.error?.code ?? d?.code ?? `http_${res.status}`;
    const message = d?.error?.message ?? d?.message ?? (res.statusText || `HTTP ${res.status}`);
    throw new ApiError(res.status, code, message, d?.error ?? {});
  }
  return opts.schema.parse(data);
}
