import type { FastifyReply } from "fastify";
import { expect, test } from "vitest";
import { contentDisposition, servedFileHeaders } from "./served-file.ts";

test("contentDisposition: the ASCII name stays in filename=, the original goes UTF-8 encoded in filename*", () => {
  expect(contentDisposition("attachment", "notes.md", "notes.md")).toBe(
    "attachment; filename=\"notes.md\"; filename*=UTF-8''notes.md",
  );
  expect(contentDisposition("inline", "_.png", "café (1)!.png")).toBe(
    "inline; filename=\"_.png\"; filename*=UTF-8''caf%C3%A9%20%281%29%21.png",
  );
});

/** A reply stand-in that records the headers `servedFileHeaders` sets. */
const recordingReply = () => {
  const headers: Record<string, string> = {};
  const reply = {
    header(name: string, value: string) {
      headers[name] = value;
      return reply;
    },
  };
  return { reply: reply as unknown as FastifyReply, headers };
};

test("a served file can't be framed", () => {
  const { reply, headers } = recordingReply();
  servedFileHeaders(reply, {
    mime: "text/html",
    type: "inline",
    asciiName: "a.html",
    originalName: "a.html",
  });
  expect(headers["content-security-policy"]).toBe(
    "default-src 'none'; sandbox; frame-ancestors 'none'",
  );
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
});

test("a served file with its own CSP still can't be framed", () => {
  const { reply, headers } = recordingReply();
  servedFileHeaders(reply, {
    mime: "image/svg+xml",
    type: "inline",
    asciiName: "a.svg",
    originalName: "a.svg",
    csp: "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  });
  expect(headers["content-security-policy"]).toBe(
    "default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors 'none'",
  );
});
