import { describe, expect, test } from "vitest";
import { brandHeader, chromeMetadata } from "./brands.ts";

describe("chromeMetadata", () => {
  test("Chrome 158 reproduces real Chrome 158's measured brand list (HANDOFF, T-6)", () => {
    const m = chromeMetadata("158.0.8127.107", "x86");
    expect(m.brands).toEqual([
      { brand: "Chromium", version: "158" },
      { brand: "Not.A/Brand", version: "24" },
      { brand: "Google Chrome", version: "158" },
    ]);
    expect(m.fullVersionList).toEqual([
      { brand: "Chromium", version: "158.0.8127.107" },
      { brand: "Not.A/Brand", version: "24.0.0.0" },
      { brand: "Google Chrome", version: "158.0.8127.107" },
    ]);
    expect(m).toMatchObject({
      platform: "Linux",
      platformVersion: "",
      architecture: "x86",
      model: "",
      mobile: false,
      bitness: "64",
      wow64: false,
    });
  });

  test.each([
    // [full version, grease brand, grease version, the list's order], worked by hand from §5.1:
    // 156: c[2], c[3]; ["8","99","24"][0]; order 0 → (grease, Chromium, Google Chrome)
    ["156.0.8078.114", "Not:A-Brand", "8", ["Not:A-Brand", "Chromium", "Google Chrome"]],
    // 157: c[3], c[4]; [1]; order 1 = [0,2,1] → grease at 0, Chromium at 2, Google Chrome at 1
    ["157.0.8100.1", "Not-A.Brand", "99", ["Not-A.Brand", "Google Chrome", "Chromium"]],
    // 159: c[5], c[6]; [0]; order 3 = [1,2,0] → grease at 1, Chromium at 2, Google Chrome at 0
    ["159.0.8200.5", "Not/A)Brand", "8", ["Google Chrome", "Not/A)Brand", "Chromium"]],
  ])("Chrome %s: grease %s, version %s, in Chrome's order", (full, grease, gv, order) => {
    const major = full.split(".")[0];
    const m = chromeMetadata(full, "arm");
    const v = (b: string) => (b === grease ? gv : major);
    const fv = (b: string) => (b === grease ? `${gv}.0.0.0` : full);
    expect(m.brands).toEqual(order.map((brand) => ({ brand, version: v(brand) })));
    expect(m.fullVersionList).toEqual(order.map((brand) => ({ brand, version: fv(brand) })));
    expect(m.architecture).toBe("arm");
  });

  test("matches real Chrome headers seen in the wild (120, 124, 131)", () => {
    expect(brandHeader(chromeMetadata("120.0.6099.71", "x86").brands)).toBe(
      '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
    );
    expect(brandHeader(chromeMetadata("124.0.6367.60", "x86").brands)).toBe(
      '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
    );
    expect(brandHeader(chromeMetadata("131.0.6778.85", "x86").brands)).toBe(
      '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
    );
  });
});

describe("brandHeader", () => {
  test("formats a sec-ch-ua list", () => {
    expect(brandHeader(chromeMetadata("158.0.8127.107", "x86").brands)).toBe(
      '"Chromium";v="158", "Not.A/Brand";v="24", "Google Chrome";v="158"',
    );
  });

  test("escapes quotes and backslashes as a structured-header string", () => {
    expect(brandHeader([{ brand: 'a"b\\c', version: "1" }])).toBe('"a\\"b\\\\c";v="1"');
  });
});
