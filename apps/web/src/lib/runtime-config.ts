import { apiConfig } from "@brownie/shared";

/**
 * Set by the hosted client app's shell (`window.__BROWNIE__`) before this bundle loads; absent when the server serves
 * the web app itself, which keeps every default (same origin, cookie session, router at "/").
 */
export interface RuntimeConfig {
  /** The server's origin, no trailing slash ("" = same origin). */
  apiBase: string;
  /** The path this app is mounted at ("/" or "/w/<id>"). */
  basePath: string;
  /** The server's bearer token (client app only). */
  token?: string;
}

declare global {
  interface Window {
    __BROWNIE__?: Partial<RuntimeConfig>;
  }
}

export const runtimeConfig: RuntimeConfig = {
  apiBase: window.__BROWNIE__?.apiBase ?? "",
  basePath: window.__BROWNIE__?.basePath ?? "/",
  ...(window.__BROWNIE__?.token ? { token: window.__BROWNIE__.token } : {}),
};

apiConfig.baseUrl = runtimeConfig.apiBase;
if (runtimeConfig.token) apiConfig.token = () => runtimeConfig.token;

/** True when the app is hosted by the client shell (cross-origin API, bearer token). */
export const isHosted = runtimeConfig.apiBase !== "";
