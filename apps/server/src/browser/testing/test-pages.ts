import http from "node:http";
import type { AddressInfo } from "node:net";

export type SeenRequest = {
  path: string;
  /** The query string, with its `?` (or ""). */
  search: string;
  cookie?: string;
  referer?: string;
  /** The client address the request came from (the browser container's, or its proxy's). */
  remote?: string;
  secChUa?: string;
  secChUaFull?: string;
};

export type TestPages = {
  /** The base URL the browser container uses: the browser network's gateway, which is this host. */
  readonly base: string;
  /** Every request served, in order (cookie and `sec-ch-ua` headers included). */
  readonly seen: readonly SeenRequest[];
  close(): Promise<void>;
};

/** The file `/download` serves as an attachment. */
export const DOWNLOAD_NAME = "report.txt";
export const DOWNLOAD_BODY = "a file the browser downloaded\n";

/** A page's own JavaScript: what `navigator.userAgentData` says, sent back as `/js-brands?from=<name>&b=<json>`. */
const brandsScript = (name: string) =>
  `<script src="/headers.js?sub=1&amp;from=${name}"></script><script>
const b = navigator.userAgentData ? navigator.userAgentData.brands.map((x) => x.brand) : null;
new Image().src = "/js-brands?from=${name}&b=" + encodeURIComponent(JSON.stringify(b));
</script>`;

/** Gathers the page's ICE candidates (a data channel, no STUN server) and reports them once gathering ends or 5 s pass. */
const webrtcScript = `<script>
const found = [];
let sent = false;
const report = () => {
  if (sent) return;
  sent = true;
  const from = new URLSearchParams(location.search).get("from") || "";
  new Image().src =
    "/webrtc-report?from=" + encodeURIComponent(from) + "&c=" + encodeURIComponent(JSON.stringify(found));
};
const pc = new RTCPeerConnection({ iceServers: [] });
pc.createDataChannel("leak");
pc.onicecandidate = (e) => (e.candidate ? found.push(e.candidate.candidate) : report());
pc.createOffer().then((o) => pc.setLocalDescription(o));
setTimeout(report, 5000);
</script>`;

const page = (title: string, body = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

/**
 * The real-browser tests' pages (spec §16), served on the host and reached from the browser container through its
 * network's gateway:
 * - `/page/<name>`: a page titled `<name>`;
 * - `/cookie/<value>`: sets the persistent cookie `kept=<value>`;
 * - `/upload`: a file input `#file` that shows the chosen file's name and size in `#picked`;
 * - `/download-page`: a link `#dl` to `/download`, an attachment;
 * - `/headers`: echoes `sec-ch-ua` and `sec-ch-ua-full-version-list` as JSON;
 * - `/brands/<name>`: loads the subresource `/headers.js?sub=1&from=<name>` and reports its JavaScript's
 *   `navigator.userAgentData` brands to `/js-brands?from=<name>&b=<json>`;
 * - `/webrtc?from=<name>`: gathers WebRTC ICE candidates (no STUN server) and reports them to
 *   `/webrtc-report?from=<name>&c=<json>`;
 * - `/opener`: links that open `/brands/popup` (`#pop`, keeping its opener) and `/brands/popup-noopener` (`#pop2`) in
 *   a new tab.
 * Every HTML page asks for `Sec-CH-UA-Full-Version-List` (`Accept-CH`), so later requests to its origin carry it. UA
 * client hints go to secure origins only: the brand pages are reached through a loopback origin in the container.
 */
export async function startTestPages(host: string): Promise<TestPages> {
  const seen: SeenRequest[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://pages.local");
    seen.push({
      path: url.pathname,
      search: url.search,
      cookie: req.headers.cookie,
      referer: req.headers.referer,
      remote: req.socket.remoteAddress?.replace(/^::ffff:/, ""),
      secChUa: req.headers["sec-ch-ua"] as string | undefined,
      secChUaFull: req.headers["sec-ch-ua-full-version-list"] as string | undefined,
    });
    const html = (body: string, headers: Record<string, string> = {}) => {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "accept-ch": "Sec-CH-UA-Full-Version-List",
        ...headers,
      });
      res.end(body);
    };
    const [, kind, arg = ""] = url.pathname.split("/");
    switch (kind) {
      case "page":
        return html(page(arg));
      case "cookie":
        return html(page(`cookie ${arg}`), {
          "set-cookie": `kept=${encodeURIComponent(arg)}; Path=/; Max-Age=86400; SameSite=Lax`,
        });
      case "upload":
        return html(
          page(
            "upload",
            `<input id="file" type="file"><p id="picked"></p><script>
document.getElementById("file").addEventListener("change", (e) => {
  const f = e.target.files[0];
  document.getElementById("picked").textContent = f ? f.name + " " + f.size : "";
});</script>`,
          ),
        );
      case "download-page":
        return html(page("download", `<a id="dl" href="/download">Download</a>`));
      case "download":
        res.writeHead(200, {
          "content-type": "application/octet-stream",
          "content-disposition": `attachment; filename="${DOWNLOAD_NAME}"`,
        });
        return res.end(DOWNLOAD_BODY);
      case "brands":
        return html(page(arg, brandsScript(arg)));
      case "opener":
        return html(
          page(
            "opener",
            `<a id="pop" href="/brands/popup" target="_blank" rel="opener">Popup</a>
<a id="pop2" href="/brands/popup-noopener" target="_blank">Popup without opener</a>`,
          ),
        );
      case "webrtc":
        return html(page("webrtc", webrtcScript));
      case "webrtc-report":
        res.writeHead(204).end();
        return;
      case "headers.js":
        res.writeHead(200, { "content-type": "text/javascript" });
        return res.end("// a subresource\n");
      case "js-brands":
        res.writeHead(204).end();
        return;
      case "headers":
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(
          JSON.stringify({
            "sec-ch-ua": req.headers["sec-ch-ua"] ?? null,
            "sec-ch-ua-full-version-list": req.headers["sec-ch-ua-full-version-list"] ?? null,
          }),
        );
      default:
        res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://${host}:${port}`,
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
