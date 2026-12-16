import { describe, expect, test } from "vitest";
import { canonicalHost } from "./host.ts";

const example = { ok: true, host: "brownie.example.com", origin: "https://brownie.example.com" };

describe("canonicalHost", () => {
  test.each([
    "Brownie.Example.com.",
    "https://brownie.example.com:443/inbox?x=1#y",
    "brownie.example.com/",
  ])("%j is brownie.example.com", (input) => {
    expect(canonicalHost(input)).toEqual(example);
  });

  // Review focus 4: every odd form a person might type is one key, so the
  // "already added" check catches duplicates.
  test.each([
    "brownie.example.com",
    "BROWNIE.EXAMPLE.COM",
    "  brownie.example.com  ",
    "brownie.example.com.",
    "brownie.example.com:443",
    "brownie.example.com.:443",
    "brownie.example.com/inbox",
    "brownie.example.com/",
    "brownie.example.com?x=1",
    "brownie.example.com#y",
    "https://brownie.example.com",
    "HTTPS://Brownie.Example.Com/",
    "https://brownie.example.com:443/tasks/T-1?x=1#y",
    "https://brownie.example.com.",
  ])("the odd form %j canonicalizes to one key", (input) => {
    expect(canonicalHost(input)).toEqual(example);
  });

  test("an IDN becomes punycode", () => {
    expect(canonicalHost("bücher.example")).toEqual({
      ok: true,
      host: "xn--bcher-kva.example",
      origin: "https://xn--bcher-kva.example",
    });
    expect(canonicalHost("https://BÜCHER.example/")).toEqual(
      canonicalHost("xn--bcher-kva.example"),
    );
  });

  test("a port other than 443 is kept", () => {
    expect(canonicalHost("brownie.example.com:8443")).toEqual({
      ok: true,
      host: "brownie.example.com:8443",
      origin: "https://brownie.example.com:8443",
    });
  });

  test.each(["", "  ", "\t\n"])("%j is empty", (input) => {
    expect(canonicalHost(input)).toEqual({ ok: false, reason: "empty" });
  });

  test.each([
    "https://user:pw@x.example",
    "https://user@x.example",
    "user@x.example",
    "not a host",
    "https://",
    "https:///x.example",
    "ftp://x.example",
    "wss://x.example",
    "javascript:alert(1)",
    "x.example:0",
    "x.example:99999",
    "x.example:abc",
    "x..",
    ".",
    "x.exa\tmple.com",
    "x.exa\nmple.com",
    "x.example\\evil.example",
    "https:\\\\x.example",
    "evil.example\\@x.example",
    "x.example\u0000",
    // A malformed scheme is a typo of a URL, not a single-label host called `https`.
    "https:/brownie.example.com",
    "https:brownie.example.com",
    "http:/brownie.example.com",
    "https//brownie.example.com",
    "https:",
    // Only letters, digits, dots and hyphens make a host (after punycode).
    "x*.example",
    "*.example.com",
    "x;y.example",
    "x,y.example",
    "x%2ey.example",
    "x%40y.example",
    "x_y.example",
    "x!.example",
    "x$y.example",
  ])("%j is invalid", (input) => {
    expect(canonicalHost(input)).toEqual({ ok: false, reason: "invalid" });
  });

  test("http is refused with the https suggestion", () => {
    expect(canonicalHost("http://x.example")).toEqual({
      ok: false,
      reason: "not-https",
      suggestion: "https://x.example",
    });
    expect(canonicalHost("HTTP://X.example:8443/inbox")).toEqual({
      ok: false,
      reason: "not-https",
      suggestion: "https://x.example:8443",
    });
  });

  test.each([
    "localhost",
    "LOCALHOST.",
    "localhost:3226",
    "https://localhost",
    "app.localhost",
    "nas.local",
    "nas.home.arpa",
    "home.arpa",
    "local",
    "internal",
    "lan",
    "db.internal",
    "box.lan",
    "NAS.LOCAL.",
    "intranet",
    "10.0.0.2",
    "127.0.0.1",
    "127.0.0.1.",
    "192.168.1.1:8443",
    "8.8.8.8",
    "[::1]",
    "https://[::1]:8443/",
    "[fe80::1]",
    "[::ffff:127.0.0.1]",
    // Numeric IPv4 forms the URL parser normalizes to dotted decimal.
    "2130706433",
    "0x7f.1",
    "0x7f000001",
    "0177.0.0.1",
    "127.1",
  ])("%j is local", (input) => {
    expect(canonicalHost(input)).toEqual({ ok: false, reason: "local" });
  });

  test("a local http host gets no https suggestion", () => {
    expect(canonicalHost("http://10.0.0.2")).toEqual({ ok: false, reason: "not-https" });
    expect(canonicalHost("http://nas.local")).toEqual({ ok: false, reason: "not-https" });
  });

  test("http://localhost:<port> is allowed only in the dev build", () => {
    expect(canonicalHost("http://localhost:3226", { dev: true })).toEqual({
      ok: true,
      host: "localhost:3226",
      origin: "http://localhost:3226",
    });
    expect(canonicalHost("http://LocalHost:3226/inbox", { dev: true })).toEqual({
      ok: true,
      host: "localhost:3226",
      origin: "http://localhost:3226",
    });
    expect(canonicalHost("http://localhost:3226")).toEqual({ ok: false, reason: "not-https" });
  });

  test("dev allows nothing else that is local", () => {
    const dev = { dev: true };
    expect(canonicalHost("http://localhost", dev)).toEqual({ ok: false, reason: "not-https" });
    expect(canonicalHost("localhost:3226", dev)).toEqual({ ok: false, reason: "local" });
    expect(canonicalHost("http://127.0.0.1:3226", dev)).toEqual({ ok: false, reason: "not-https" });
    expect(canonicalHost("http://app.localhost:3226", dev)).toEqual({
      ok: false,
      reason: "not-https",
    });
    expect(canonicalHost("http://user@localhost:3226", dev)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
});
