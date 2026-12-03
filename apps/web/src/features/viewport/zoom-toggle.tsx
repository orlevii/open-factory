import { ZoomInIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useViewport, useZoom } from "./viewport-context";

/**
 * The 40px Zoom toggle (`Viewport.Zoom`), in the driving strip on a touch screen (spec §8.3, amendment E):
 * fit ↔ 2.5x around the frame box's centre, the same zoom a double-tap toggles. `aria-pressed` is
 * whether the frame is zoomed. Pressing it doesn't take focus, so the phone keyboard stays up. It is
 * there only while the browser is live.
 */
export function ZoomToggle() {
  const { state } = useViewport();
  const zoom = useZoom();
  // With no source there is nothing to zoom into.
  if (state.you !== "driver" || state.phase !== "driving" || state.source !== "live") return null;
  return (
    <Button
      variant="ghost"
      aria-pressed={zoom.scale !== 1}
      onMouseDown={(e) => e.preventDefault()}
      onClick={zoom.toggle}
      // Pressed takes the selected fill, as the current view does (a ghost toggle has no other cue).
      className="h-10 aria-pressed:bg-selected aria-pressed:hover:bg-selected"
    >
      <ZoomInIcon aria-hidden />
      Zoom
    </Button>
  );
}
