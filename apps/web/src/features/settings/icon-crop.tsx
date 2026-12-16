import {
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import {
  clampOffset,
  coverScale,
  cropOf,
  type Offset,
  renderIcon,
  renderMaskable,
  VIEWPORT,
} from "./icon-render";
import { smallClass } from "./shared";

/** The two PNGs one crop makes. */
export interface CroppedIcon {
  icon: Blob;
  maskable: Blob;
}

/** What the page's Save calls to use the crop as it stands (null when the image couldn't be used). */
export interface IconCropHandle {
  render: () => Promise<CroppedIcon | null>;
}

const NUDGE = 8;
const MAX_ZOOM = 4;

/**
 * The in-place crop (design §9.1): a 192px viewport with the image behind it. Drag, arrow keys (focus the area) or
 * the zoom slider position it; **Use this image** renders the two PNGs.
 */
export function IconCrop({
  image,
  onUse,
  onCancel,
  ref,
}: {
  ref?: Ref<IconCropHandle>;
  image: HTMLImageElement;
  onUse: (icons: CroppedIcon) => void;
  onCancel: () => void;
}) {
  const w = image.naturalWidth;
  const h = image.naturalHeight;
  const min = coverScale(w, h);
  const max = min * MAX_ZOOM;
  const [scale, setScale] = useState(min);
  // Centred to start.
  const [offset, setOffset] = useState<Offset>(() => ({
    x: (VIEWPORT - w * min) / 2,
    y: (VIEWPORT - h * min) / 2,
  }));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const drag = useRef<{ from: Offset; at: Offset } | null>(null);
  const hintId = useId();

  const move = (next: Offset, s = scale) => setOffset(clampOffset(next, s, w, h));

  function zoom(next: number) {
    // Zoom about the viewport's centre.
    const c = VIEWPORT / 2;
    const k = next / scale;
    setScale(next);
    setOffset(clampOffset({ x: c - (c - offset.x) * k, y: c - (c - offset.y) * k }, next, w, h));
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { from: { x: e.clientX, y: e.clientY }, at: offset };
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (d) move({ x: d.at.x + e.clientX - d.from.x, y: d.at.y + e.clientY - d.from.y });
  }
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = NUDGE;
    // The arrow moves the image the way the key points.
    const by: Record<string, Offset> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const d = by[e.key];
    if (!d) return;
    e.preventDefault();
    move({ x: offset.x + d.x, y: offset.y + d.y });
  }

  async function render(): Promise<CroppedIcon | null> {
    setBusy(true);
    setFailed(false);
    try {
      const crop = cropOf(offset, scale);
      const [icon, maskable] = await Promise.all([
        renderIcon(image, crop),
        renderMaskable(image, crop),
      ]);
      return { icon, maskable };
    } catch {
      setFailed(true);
      setBusy(false);
      return null;
    }
  }
  useImperativeHandle(ref, () => ({ render }));

  async function use() {
    const icons = await render();
    if (icons) onUse(icons);
  }

  return (
    <div className="grid gap-3">
      {/* biome-ignore lint/a11y/useSemanticElements: a 2-D drag surface has no native element; it is a focusable group with arrow-key nudging */}
      <div
        role="group"
        aria-label="Crop area"
        aria-describedby={hintId}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the crop area takes arrow keys, the keyboard's way to drag
        tabIndex={0} // ui-contract:allow keyboard-operable crop surface
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onKeyDown={onKeyDown}
        style={{ width: VIEWPORT, height: VIEWPORT }}
        className="relative cursor-grab touch-none overflow-hidden rounded-[21%] border border-border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:cursor-grabbing"
      >
        <img
          src={image.src}
          alt=""
          draggable={false}
          style={{
            width: w * scale,
            height: h * scale,
            transform: `translate(${offset.x}px, ${offset.y}px)`,
          }}
          className="pointer-events-none absolute top-0 left-0 max-w-none select-none"
        />
      </div>
      <p id={hintId} className={`${smallClass} text-muted-foreground`}>
        Drag the image, or focus it and use the arrow keys.
      </p>
      <label className="flex max-w-[192px] flex-col gap-1.5 text-[0.8125rem] font-medium">
        Zoom
        <input
          type="range"
          min={min}
          max={max}
          step={(max - min) / 100}
          value={scale}
          onChange={(e) => zoom(Number(e.target.value))}
          className="w-full accent-primary"
        />
      </label>
      {failed ? (
        <p role="alert" className={`${smallClass} text-destructive`}>
          This image couldn't be used.
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="button" size="sm" inForm onClick={() => void use()} disabled={busy}>
          Use this image
        </Button>
        <Button type="button" variant="ghost" size="sm" inForm onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
