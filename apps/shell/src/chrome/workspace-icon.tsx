import { useState } from "react";
import { SMALL_REVERSED, SMALL_VIEWBOX } from "@/components/brand-paths";
import { cn } from "@/lib/utils";

/**
 * The default workspace icon: the same Brownie mark on a Fudge tile as apps/web's DefaultIcon, drawn here from the
 * shared brand paths because the shell may not import that component (biome's allow-list).
 */
function DefaultTile({ className }: { className?: string | undefined }) {
  return (
    <span
      aria-hidden="true"
      // The mark is inset by a size relative to the tile itself: percentage padding would resolve against the parent's
      // width (56px a side in a 375px phone header).
      className={cn("grid shrink-0 place-items-center rounded-[21%] bg-(--brand-fudge)", className)}
    >
      <svg viewBox={SMALL_VIEWBOX} aria-hidden="true" className="block size-[70%]">
        <path fill="var(--brand-caramel)" d={SMALL_REVERSED.d} />
        {SMALL_REVERSED.eyes.map((eye) => (
          <circle
            key={`${eye.cx}-${eye.cy}`}
            fill="var(--brand-paper)"
            cx={eye.cx}
            cy={eye.cy}
            r={eye.r}
          />
        ))}
      </svg>
    </span>
  );
}

function TeamImage({ url, className }: { url: string; className?: string | undefined }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <DefaultTile className={className} />;
  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className={cn("shrink-0 rounded-[21%] object-cover", className)}
    />
  );
}

/**
 * A workspace's icon: its team icon, or the default tile when there is none or it doesn't load. It is decoration
 * (the name is always beside it), so it is hidden from assistive technology. `className` sizes it (`size-5`, `size-10`).
 */
export function WorkspaceIcon({
  iconUrl,
  className,
}: {
  iconUrl: string | null;
  className?: string;
}) {
  // Keyed by the url, so a new url gets a fresh chance to load.
  return iconUrl === null ? (
    <DefaultTile className={className} />
  ) : (
    <TeamImage key={iconUrl} url={iconUrl} className={className} />
  );
}
