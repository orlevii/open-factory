import { describe, expect, it } from "vitest";
import { canonicalJson, emptyDoc } from "./config-merge.ts";

describe("canonicalJson and emptyDoc", () => {
  it("sorts keys at every depth", () =>
    expect(canonicalJson({ b: [{ d: 1, c: 2 }], a: 1 })).toBe('{"a":1,"b":[{"c":2,"d":1}]}'));
  it("emptyDoc is a fresh empty doc", () => {
    expect(emptyDoc()).toEqual({ yaml: {}, settings: {}, mcp: { mcpServers: {} } });
    expect(emptyDoc()).not.toBe(emptyDoc());
  });
});
