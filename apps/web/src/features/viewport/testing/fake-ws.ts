import { act } from "@testing-library/react";
import { vi } from "vitest";
import { withMintedLinks } from "@/test/fake-links";

/** A stand-in for the browser's WebSocket (the network boundary): tests open it, serve server
 *  messages through it and read what the client sent. Install it with `stubViewportGlobals()`. */
export class FakeWs {
  static instances: FakeWs[] = [];
  static OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  onclose?: (e: { code: number; reason: string }) => void;
  onmessage?: (e: { data: string }) => void;
  sent: { type: string; [k: string]: unknown }[] = [];
  constructor(public url: string) {
    FakeWs.instances.push(this);
  }
  send = vi.fn((d: string) => {
    this.sent.push(JSON.parse(d));
  });
  close = vi.fn(() => {
    this.readyState = 3;
  });
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  serve(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  drop(code = 1006, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

export const lastWs = () => FakeWs.instances.at(-1) as FakeWs;

/** A connect attempt mints its signed link first: let that settle, so the attempt's socket exists. */
export const minted = () => act(async () => {});

/** The socket (behind the signed-link mint), and the canvas drawing path (decode, rAF, 2d context) jsdom lacks. */
export function stubViewportGlobals() {
  FakeWs.instances = [];
  vi.stubGlobal("WebSocket", FakeWs);
  withMintedLinks();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ close: vi.fn() })),
  );
  vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => {
    cb(0);
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
}

export const frameMessage = (seq: number) => ({
  type: "frame",
  seq,
  jpeg: btoa("jpeg"),
  width: 1280,
  height: 800,
});
