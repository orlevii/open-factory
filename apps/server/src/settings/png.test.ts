import { expect, test } from "vitest";
import { testJpeg, testPng } from "../test/png.ts";
import { pngSize } from "./png.ts";

test("reads a PNG's size from its header", () => {
  expect(pngSize(testPng(256, 256))).toEqual({ width: 256, height: 256 });
  expect(pngSize(testPng(512, 511))).toEqual({ width: 512, height: 511 });
});

test("a JPEG is not a PNG", () => {
  expect(pngSize(testJpeg())).toBeNull();
});

test("a truncated header is not a PNG", () => {
  expect(pngSize(testPng(256, 256).subarray(0, 12))).toBeNull();
  // The signature and chunk type are there, the height is cut off.
  expect(pngSize(testPng(256, 256).subarray(0, 23))).toBeNull();
});

test("a PNG whose first chunk is not IHDR is not read", () => {
  const png = testPng(256, 256);
  png.write("IDAT", 12, "ascii");
  expect(pngSize(png)).toBeNull();
});
