import http from "node:http";
import type { AddressInfo } from "node:net";

export type SeenRequest = { path: string; cookie?: string; secChUa?: string };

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

const page = (title: string, body = "") =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;

/**
 * The real-browser tests' pages (spec §16), served on the host and reached from the browser container through its
 * network's gateway:
 * - `/page/<name>`: a page titled `<name>`;
 * - `/cookie/<value>`: sets the persistent cookie `kept=<value>`;
 * - `/upload`: a file input `#file` that shows the chosen file's name and size in `#picked`;
 * - `/download-page`: a link `#dl` to `/download`, an attachment;
 * - `/headers`: echoes `sec-ch-ua` and `sec-ch-ua-full-version-list` as JSON.
 */
export async function startTestPages(host: string): Promise<TestPages> {
  const seen: SeenRequest[] = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://pages.local");
    seen.push({
      path: url.pathname,
      cookie: req.headers.cookie,
      secChUa: req.headers["sec-ch-ua"] as string | undefined,
    });
    const html = (body: string, headers: Record<string, string> = {}) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...headers });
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
