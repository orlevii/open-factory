import { afterEach, expect, test, vi } from "vitest";
import {
  clampOffset,
  coverScale,
  cropOf,
  readImageFile,
  renderMaskable,
  VIEWPORT,
} from "./icon-render";

const { createObjectURL, revokeObjectURL } = URL;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

/** jsdom decodes no images: a stand-in `Image` that "loads" with the given natural size. */
function stubImage(width: number, height: number) {
  class FakeImage {
    naturalWidth = width;
    naturalHeight = height;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_: string) {
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal("Image", FakeImage);
  URL.createObjectURL = vi.fn(() => "blob:fake");
  URL.revokeObjectURL = vi.fn();
}

const file = (type: string, bytes = 10) => new File([new Uint8Array(bytes)], "x", { type });

test("a file that is not a PNG, JPEG or WebP is refused with the design's sentence", async () => {
  stubImage(300, 300);
  await expect(readImageFile(file("image/svg+xml"))).rejects.toThrow(
    "Use a PNG, JPG or WebP under 2 MB.",
  );
});

test("a file over 2 MB is refused", async () => {
  stubImage(300, 300);
  await expect(readImageFile(file("image/png", 2 * 1024 * 1024 + 1))).rejects.toThrow(
    "Use a PNG, JPG or WebP under 2 MB.",
  );
});

test("an image under 256 x 256 is refused", async () => {
  stubImage(100, 100);
  await expect(readImageFile(file("image/png"))).rejects.toThrow(
    "Use an image at least 256 × 256.",
  );
  stubImage(256, 255);
  await expect(readImageFile(file("image/jpeg"))).rejects.toThrow(
    "Use an image at least 256 × 256.",
  );
});

test("an image that cannot be decoded is refused with the type sentence", async () => {
  class Broken {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_: string) {
      queueMicrotask(() => this.onerror?.());
    }
  }
  vi.stubGlobal("Image", Broken);
  URL.createObjectURL = vi.fn(() => "blob:fake");
  URL.revokeObjectURL = vi.fn();
  await expect(readImageFile(file("image/webp"))).rejects.toThrow(
    "Use a PNG, JPG or WebP under 2 MB.",
  );
});

test("a good image is returned decoded", async () => {
  stubImage(400, 300);
  const img = await readImageFile(file("image/webp"));
  expect(img.naturalWidth).toBe(400);
});

test("the crop covers the viewport: the zoom floor fits the short side, and the image cannot be dragged off", () => {
  const scale = coverScale(400, 300);
  expect(scale).toBeCloseTo(VIEWPORT / 300);
  // Dragged far right and down: pinned to the top-left corner of the image.
  expect(clampOffset({ x: 500, y: 500 }, scale, 400, 300)).toEqual({ x: 0, y: 0 });
  // Dragged far left: the image's right edge meets the viewport's.
  const left = clampOffset({ x: -9999, y: 0 }, scale, 400, 300);
  expect(left.x).toBeCloseTo(VIEWPORT - 400 * scale);
});

test("the crop square is in source pixels", () => {
  const scale = coverScale(400, 300);
  const crop = cropOf({ x: 0, y: 0 }, scale);
  expect(crop).toEqual({ x: 0, y: 0, size: 300 });
  const zoomed = cropOf({ x: -scale * 2 * 50, y: 0 }, scale * 2);
  expect(zoomed).toEqual({ x: 50, y: 0, size: 150 });
});

// jsdom has no canvas, so the real PNG output (256 and 512 px) is a browser check; here a stand-in canvas
// shows what the maskable draws: the Fudge token as the fill and the crop at 56%, centred (the largest square inside the 80% safe-zone circle is 56.6%, so a circular mask keeps its corners).
test("the maskable is a 512 px square: Fudge fill with the crop at 56%, centred", async () => {
  document.documentElement.style.setProperty("--brand-fudge", "#123456");
  const calls: unknown[][] = [];
  const fills: string[] = [];
  const ctx = {
    set fillStyle(v: string) {
      fills.push(v);
    },
    fillRect: (...a: unknown[]) => calls.push(["fillRect", ...a]),
    drawImage: (...a: unknown[]) => calls.push(["drawImage", ...a.slice(1)]),
  };
  let size = 0;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    cb,
  ) {
    size = this.width;
    cb(new Blob(["png"], { type: "image/png" }));
  });
  await renderMaskable({} as CanvasImageSource, { x: 10, y: 20, size: 200 });
  document.documentElement.style.removeProperty("--brand-fudge");
  expect(size).toBe(512);
  expect(fills).toContain("#123456");
  expect(calls).toContainEqual(["fillRect", 0, 0, 512, 512]);
  expect(calls).toContainEqual(["drawImage", 10, 20, 200, 200, 112, 112, 287, 287]);
});
