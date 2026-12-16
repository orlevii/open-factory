import { useEffect, useRef, useState } from "react";
import { FrameUrlError, frameUrl } from "~/lib/frame-url.ts";
import { useFrameRegistry, useWorkspaces } from "~/workspaces/provider.tsx";
import { createFrameBus } from "./bus.ts";

/**
 * Spec §8.3, exactly. Never removed; a break gets the narrowest added flag (never a top-navigation one without
 * user activation), or goes to the tech lead.
 */
const SANDBOX =
  "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";
const ALLOW = "clipboard-read; clipboard-write; fullscreen";

/**
 * One workspace's frame. Its `src` is computed once, at mount, from `initialPath`: after that the frame owns its
 * navigation and the shell's URL only mirrors it, so a later URL change must never reload it. An inactive frame is
 * `hidden` and keeps running (its unread stays live).
 */
export function WorkspaceFrame({
  host,
  origin,
  name,
  v,
  initialPath,
  hidden,
}: {
  host: string;
  origin: string;
  /** The team name: the frame's accessible title. */
  name: string;
  /** The negotiated contract version. */
  v: number;
  initialPath: string;
  hidden: boolean;
}) {
  const { meta } = useWorkspaces();
  const registry = useFrameRegistry();
  const ref = useRef<HTMLIFrameElement>(null);
  const [src] = useState(() => {
    const embed = { shellOrigin: meta.shellOrigin, v };
    for (const path of [initialPath, "/"]) {
      try {
        return frameUrl(origin, path, embed).href;
      } catch (error) {
        if (!(error instanceof FrameUrlError)) throw error;
      }
    }
    return null;
  });

  // This frame's bus: messages count only from its own window and origin, at its version.
  useEffect(
    () =>
      registry.register(
        host,
        createFrameBus({
          origin,
          v,
          window: () => ref.current?.contentWindow ?? null,
          onMessage: (m) => registry.deliver(host, m),
        }),
      ),
    [registry, host, origin, v],
  );

  if (src === null) return null;
  return (
    <iframe
      ref={ref}
      src={src}
      title={name}
      sandbox={SANDBOX}
      allow={ALLOW}
      referrerPolicy="no-referrer"
      hidden={hidden}
      className="size-full border-0"
    />
  );
}
