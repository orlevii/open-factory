import { visibleControls } from "@/components/untrusted-text";
import { useFileRoot } from "@/features/files/root";

/** `plate`: an SVG, whose drawing may be dark on transparent: it always sits on the light diagram plate, in dark mode
 *  too (as mermaid does), where a raster image sits on the card. */
export function ImageFile({
  path,
  name,
  plate = false,
}: {
  path: string;
  name: string;
  plate?: boolean;
}) {
  const root = useFileRoot();
  return (
    // On a plate, so a tiny image shows as one: centred, never scaled up.
    <div
      className={`mt-2 flex min-h-48 items-center justify-center rounded-md border border-border p-4 ${plate ? "bg-(--diagram-bg)" : "bg-card"}`}
    >
      <img
        src={root.rawUrl(path)}
        alt={visibleControls(name)}
        className="h-auto max-h-[70vh] w-auto max-w-full object-contain"
      />
    </div>
  );
}
