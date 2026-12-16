import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { IconCrop } from "./icon-crop";

afterEach(() => vi.restoreAllMocks());

/** jsdom has no canvas: a stand-in records where the icon's crop square was drawn from. */
function stubCanvas() {
  const drawn: number[][] = [];
  const ctx = {
    fillRect: () => {},
    drawImage: (_img: unknown, ...a: number[]) => drawn.push(a),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) =>
    cb(new Blob(["png"], { type: "image/png" })),
  );
  document.documentElement.style.setProperty("--brand-fudge", "#123456");
  return drawn;
}

function wide() {
  const img = Object.assign(document.createElement("img"), { src: "blob:fake" });
  Object.defineProperty(img, "naturalWidth", { value: 400 });
  Object.defineProperty(img, "naturalHeight", { value: 300 });
  return img;
}

/** Renders the crop, lets `act` move things, clicks Use and returns what the icon's crop drew from. */
async function cropAfter(act: () => Promise<void>) {
  const drawn = stubCanvas();
  const onUse = vi.fn();
  render(<IconCrop image={wide()} onUse={onUse} onCancel={() => {}} />);
  await act();
  await userEvent.click(screen.getByRole("button", { name: "Use this image" }));
  await waitFor(() => expect(onUse).toHaveBeenCalled());
  return drawn[0]?.slice(0, 3) ?? [];
}

// Cover scale for 400x300 is 192/300 = 0.64; the image starts centred, so 50 source px are cut each side.
test("the crop starts centred on the image", async () => {
  expect(await cropAfter(async () => {})).toEqual([50, 0, 300]);
});

test("an arrow key moves the image under the crop area", async () => {
  const [x, y, size] = await cropAfter(async () => {
    screen.getByRole("group", { name: "Crop area" }).focus();
    await userEvent.keyboard("{ArrowRight}");
  });
  // Right moves the image right by 8 viewport px: the crop reads 8 / 0.64 = 12.5 source px further left.
  expect(x).toBeCloseTo(37.5);
  expect(y).toBeCloseTo(0);
  expect(size).toBeCloseTo(300);
});

test("the zoom slider shrinks the crop square, to a quarter at its end", async () => {
  const [, , size] = await cropAfter(async () => {
    const zoom = screen.getByRole("slider", { name: "Zoom" });
    expect(Number(zoom.getAttribute("max"))).toBeCloseTo(Number(zoom.getAttribute("min")) * 4);
    fireEvent.change(zoom, { target: { value: zoom.getAttribute("max") } });
  });
  expect(size).toBeCloseTo(75);
});

test("Cancel gives the image up", async () => {
  stubCanvas();
  const onCancel = vi.fn();
  render(<IconCrop image={wide()} onUse={() => {}} onCancel={onCancel} />);
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalled();
});
