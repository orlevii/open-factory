import { expect, test } from "vitest";
import { mapPoint } from "./map-point";

const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect;
const fit = { scale: 1, x: 0, y: 0 };
const frame = { width: 1280, height: 800 };

test("a point on a fitted frame maps to frame pixels, rounded down", () => {
  const r = rect(10, 20, 640, 400);
  expect(mapPoint(10, 20, r, frame, fit)).toEqual({ x: 0, y: 0 });
  expect(mapPoint(10 + 320, 20 + 200, r, frame, fit)).toEqual({ x: 640, y: 400 });
  // 0.4 CSS px into the box is 0.8 frame px: pixel 0.
  expect(mapPoint(10.4, 20.4, r, frame, fit)).toEqual({ x: 0, y: 0 });
  expect(mapPoint(10 + 639.9, 20 + 399.9, r, frame, fit)).toEqual({ x: 1279, y: 799 });
});

test.each([
  // A wide box: the image is 640x400 in the middle, 180 px of letterbox each side.
  {
    axis: "left and right",
    r: rect(0, 0, 1000, 400),
    inside: [180, 0],
    outside: [
      [179, 10],
      [820, 10],
    ],
  },
  // A tall box: the image is 640x400, 300 px of letterbox above and below.
  {
    axis: "above and below",
    r: rect(0, 0, 640, 1000),
    inside: [0, 300],
    outside: [
      [10, 299],
      [10, 700],
    ],
  },
])("a point in the letterbox maps to null ($axis)", ({ r, inside, outside }) => {
  expect(mapPoint(inside[0] as number, inside[1] as number, r, frame, fit)).toEqual({ x: 0, y: 0 });
  for (const [x, y] of outside)
    expect(mapPoint(x as number, y as number, r, frame, fit)).toBeNull();
});

test("a point outside the box maps to null", () => {
  const r = rect(10, 20, 640, 400);
  expect(mapPoint(9, 100, r, frame, fit)).toBeNull();
  expect(mapPoint(100, 19, r, frame, fit)).toBeNull();
  expect(mapPoint(650, 100, r, frame, fit)).toBeNull();
});

test("a zoomed frame maps through the zoom (translate, then scale, from the box's top-left)", () => {
  const r = rect(10, 20, 640, 400);
  // 2.5x, panned so the box shows the image from (800, 500) box px: the box's centre is (448, 280) unzoomed.
  const zoom = { scale: 2.5, x: -800, y: -500 };
  expect(mapPoint(10 + 320, 20 + 200, r, frame, zoom)).toEqual({ x: 896, y: 560 });
  // The zoomed image's own edge: past it is null, even though it is inside the box.
  const edge = { scale: 2.5, x: -1000, y: 0 };
  expect(mapPoint(10 + 600, 20 + 10, r, frame, edge)).toBeNull();
});

test("a zoomed and letterboxed frame drops the letterbox on both axes", () => {
  const r = rect(0, 0, 1000, 1000);
  // fit 0.78125: the image is 1000x625, 187.5 px of letterbox above and below; at 2x from the origin.
  const zoom = { scale: 2, x: 0, y: 0 };
  expect(mapPoint(100, 374, r, frame, zoom)).toBeNull(); // 187 unzoomed: letterbox
  expect(mapPoint(100, 376, r, frame, zoom)).toEqual({ x: 64, y: 0 });
});

test.each([
  ["an empty frame", rect(0, 0, 640, 400), { width: 0, height: 800 }, fit],
  ["an empty box", rect(0, 0, 0, 0), frame, fit],
  ["a zero zoom", rect(0, 0, 640, 400), frame, { scale: 0, x: 0, y: 0 }],
])("%s maps nothing", (_, r, f, z) => {
  expect(mapPoint(1, 1, r, f, z)).toBeNull();
});

test("mapPoint subtracts liftY", () => {
  const r = rect(0, 0, 640, 400);
  // Lifted 100px above the keyboard: what shows at y 50 is the box's y 150, frame y 300.
  expect(mapPoint(100, 50, r, frame, fit, 100)).toEqual({ x: 200, y: 300 });
  // On top of a zoom: 2.5x at the top-left, lifted 40px.
  expect(mapPoint(100, 60, r, frame, { scale: 2.5, x: 0, y: 0 }, 40)).toEqual({ x: 80, y: 80 });
  expect(mapPoint(100, 50, r, frame, fit, 0)).toEqual(mapPoint(100, 50, r, frame, fit));
});
