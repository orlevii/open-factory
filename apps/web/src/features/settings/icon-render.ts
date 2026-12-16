/** The crop viewport's side in CSS pixels (design §9.1). */
export const VIEWPORT = 192;
const ICON_SIZE = 256;
const MASKABLE_SIZE = 512;
/**
 * The crop sits at 56% of the maskable tile (287 of 512), the rest is the Fudge fill. The maskable safe zone is a
 * circle 80% of the icon wide, and the largest square inside it is 80% / sqrt(2) = 56.6%: at 80% a circular mask
 * (many Android launchers) cuts the crop's corners. 56%, not 57%, so antialiasing doesn't nick them.
 */
const MASKABLE_CONTENT = 287;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/webp"];

const TYPE_MESSAGE = "Use a PNG, JPG or WebP under 2 MB.";
const SMALL_MESSAGE = "Use an image at least 256 × 256.";

/** A square of the source image, in source pixels. */
export interface Crop {
  x: number;
  y: number;
  size: number;
}
export interface Offset {
  x: number;
  y: number;
}

/** Decodes a chosen file, or throws an `Error` whose message is the sentence to show. The caller revokes `img.src`. */
export async function readImageFile(file: File): Promise<HTMLImageElement> {
  if (!TYPES.includes(file.type) || file.size > MAX_FILE_BYTES) throw new Error(TYPE_MESSAGE);
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(TYPE_MESSAGE));
      img.src = url;
    });
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
  if (img.naturalWidth < ICON_SIZE || img.naturalHeight < ICON_SIZE) {
    URL.revokeObjectURL(url);
    throw new Error(SMALL_MESSAGE);
  }
  return img;
}

/** The scale (viewport px per source px) at which the image just covers the viewport: the zoom floor. */
export const coverScale = (width: number, height: number) => VIEWPORT / Math.min(width, height);

/** Keeps the image covering the viewport. `offset` is the image's top-left corner inside the viewport. */
export function clampOffset(offset: Offset, scale: number, width: number, height: number): Offset {
  const clamp = (v: number, side: number) => Math.min(0, Math.max(VIEWPORT - side * scale, v));
  return { x: clamp(offset.x, width), y: clamp(offset.y, height) };
}

/** The viewport's square in source pixels. */
export const cropOf = (offset: Offset, scale: number): Crop => ({
  x: 0 - offset.x / scale,
  y: 0 - offset.y / scale,
  size: VIEWPORT / scale,
});

function canvasOf(size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't crop images.");
  ctx.imageSmoothingQuality = "high";
  return { canvas, ctx };
}

const toPng = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("The image couldn't be saved."))),
      "image/png",
    ),
  );

/** The crop as a 256×256 PNG. */
export async function renderIcon(img: CanvasImageSource, crop: Crop): Promise<Blob> {
  const { canvas, ctx } = canvasOf(ICON_SIZE);
  ctx.drawImage(img, crop.x, crop.y, crop.size, crop.size, 0, 0, ICON_SIZE, ICON_SIZE);
  return toPng(canvas);
}

/** The Fudge token from the stylesheet the app already has (`--brand-fudge`), never a literal here. */
function fudge(): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--brand-fudge").trim();
  if (!v) throw new Error("The brand colour is missing from the stylesheet.");
  return v;
}

/** The crop as a 512×512 PNG for a maskable icon: a Fudge fill, the crop at 56% in the middle. */
export async function renderMaskable(img: CanvasImageSource, crop: Crop): Promise<Blob> {
  const { canvas, ctx } = canvasOf(MASKABLE_SIZE);
  ctx.fillStyle = fudge();
  ctx.fillRect(0, 0, MASKABLE_SIZE, MASKABLE_SIZE);
  // A whole pixel: 112.5 would blur the crop's edges.
  const inset = Math.floor((MASKABLE_SIZE - MASKABLE_CONTENT) / 2);
  ctx.drawImage(
    img,
    crop.x,
    crop.y,
    crop.size,
    crop.size,
    inset,
    inset,
    MASKABLE_CONTENT,
    MASKABLE_CONTENT,
  );
  return toPng(canvas);
}
