import { createRequire } from "node:module";

const require = createRequire(
  "/home/ubuntu/projects/open-factory/.worktrees/client-spike/package.json",
);
const { chromium } = require("playwright-core");
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto("http://localhost:3220/");
const out = await page.evaluate(async () => {
  const A = "http://localhost:3218",
    r = {};
  const j = async (p, o = {}) => {
    const x = await fetch(A + p, o);
    let b;
    try {
      b = await x.json();
    } catch {}
    return { s: x.status, b };
  };
  // 1 sign-in: token from set-auth-token header (needs expose-headers)
  const si = await fetch(A + "/api/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "a@example.test", password: "password-12345" }),
  });
  const tok = si.headers.get("set-auth-token");
  r.signIn = { status: si.status, tokenReadable: !!tok };
  const H = { authorization: "Bearer " + tok };
  r.me = (await j("/api/me", { headers: H })).s;
  r.meNoToken = (await j("/api/me")).s;
  r.cookieSent = document.cookie === "";
  // 2 upload via XHR with custom headers
  r.upload = await new Promise((res) => {
    const x = new XMLHttpRequest();
    x.open("POST", A + "/api/agents/zzzzzzzz/uploads");
    x.setRequestHeader("authorization", H.authorization);
    x.setRequestHeader("content-type", "application/octet-stream");
    x.setRequestHeader("x-upload-name", "a.txt");
    x.onload = () => res({ status: x.status, body: x.responseText.slice(0, 80) });
    x.onerror = () => res("network/CORS error");
    x.send(new Blob(["hi"]));
  });
  // 3 <img> with plain url (no cookie) vs signed link
  const load = (src) =>
    new Promise((res) => {
      const i = new Image();
      i.onload = () => res("loaded");
      i.onerror = () => res("error");
      i.src = src;
    });
  r.imgPlain = await load(A + "/api/profiles/demo/avatar.svg");
  const ln = await j("/api/links", {
    method: "POST",
    headers: { ...H, "content-type": "application/json" },
    body: JSON.stringify({ url: "/api/profiles/demo/avatar.svg" }),
  });
  r.imgSigned = await load(A + ln.b.url);
  r.imgSignedTampered = await load(A + ln.b.url.replace("avatar.svg", "avatar.svg%2e"));
  const other = await j("/api/links", {
    method: "POST",
    headers: { ...H, "content-type": "application/json" },
    body: JSON.stringify({ url: "/api/me" }),
  });
  r.signedLinkForMe = (await fetch(A + other.b.url)).status;
  r.signedLinkWrongPath = await load(
    A + ln.b.url.replace("/profiles/demo/avatar.svg", "/profiles/other/avatar.svg"),
  );
  // 4 WebSocket: browsers cannot set Authorization
  const ws = (url) =>
    new Promise((res) => {
      const w = new WebSocket(url);
      const t = setTimeout(() => res("timeout"), 4000);
      w.onopen = () => {
        clearTimeout(t);
        res("open");
        w.close();
      };
      w.onerror = () => {
        clearTimeout(t);
        res("error");
      };
    });
  r.wsNoAuth = await ws("ws://localhost:3218/api/ws");
  r.wsTokenQuery = await ws("ws://localhost:3218/api/ws?access_token=" + tok);
  const wl = await j("/api/links", {
    method: "POST",
    headers: { ...H, "content-type": "application/json" },
    body: JSON.stringify({ url: "/api/ws" }),
  });
  r.wsSigned = await ws("ws://localhost:3218" + wl.b.url);
  return r;
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
