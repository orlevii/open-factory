import type { AgentStatus } from "@brownie/shared";
import { CircleAlert } from "lucide-react";
import { type CSSProperties, memo, useState } from "react";
import { useAvatarSeed } from "@/features/agents/use-agent-index";
import { useSignedUrl } from "@/lib/signed-url";
import { type BotParts, botParts } from "../lib/brownie-bot";
import { WorkingEyes } from "./working-eyes";

/** Parts are a pure function of the agent's ref (stable across renames), so one result serves every avatar of that agent. */
const PARTS = new Map<string, BotParts>();
export function partsFor(agentRef: string): BotParts {
  let p = PARTS.get(agentRef);
  if (!p) {
    p = botParts(agentRef);
    PARTS.set(agentRef, p);
  }
  return p;
}

// Shapes live in a 24x24 box, integer coordinates only.
const HEADS = [
  <polygon key="h" points="6,3 18,3 23,12 18,21 6,21 1,12" />,
  <circle key="c" cx="12" cy="12" r="10" />,
  <rect key="r" x="2" y="2" width="20" height="20" rx="5" />,
  <polygon key="o" points="8,2 16,2 22,8 22,16 16,22 8,22 2,16 2,8" />,
];
const EYES = [
  <g key="e0">
    <circle cx="8" cy="10" r="2" />
    <circle cx="16" cy="10" r="2" />
  </g>,
  <g key="e1">
    <rect x="6" y="8" width="4" height="4" />
    <rect x="14" y="8" width="4" height="4" />
  </g>,
  <rect key="e2" x="5" y="9" width="14" height="3" rx="1" />,
  <g key="e3">
    <rect x="7" y="7" width="2" height="6" />
    <rect x="15" y="7" width="2" height="6" />
  </g>,
  <g key="e4">
    <circle cx="12" cy="10" r="3" />
  </g>,
  <g key="e5">
    <polygon points="6,12 10,12 8,8" />
    <polygon points="14,12 18,12 16,8" />
  </g>,
];
const MOUTHS = [
  <rect key="m0" x="8" y="15" width="8" height="2" />,
  <rect key="m1" x="10" y="15" width="4" height="3" />,
  <polygon key="m2" points="8,15 16,15 12,18" />,
  <g key="m3">
    <rect x="8" y="16" width="2" height="2" />
    <rect x="11" y="16" width="2" height="2" />
    <rect x="14" y="16" width="2" height="2" />
  </g>,
];
const ACCESSORIES = [
  null,
  <rect key="a1" x="11" y="0" width="2" height="3" />,
  <g key="a2">
    <rect x="0" y="9" width="2" height="6" />
    <rect x="22" y="9" width="2" height="6" />
  </g>,
  <polygon key="a3" points="9,3 12,0 15,3" />,
  <g key="a4">
    <rect x="8" y="0" width="2" height="3" />
    <rect x="14" y="0" width="2" height="3" />
  </g>,
];

const BotSvg = memo(function BotSvg({
  agentRef,
  color,
  size,
}: {
  agentRef: string;
  color: number | null;
  size: number;
}) {
  const p = partsFor(agentRef);
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      className="absolute inset-0 overflow-visible"
    >
      <g fill={`var(--avatar-${color ?? p.fill})`} stroke="var(--border)" strokeWidth="1">
        {HEADS[p.head]}
      </g>
      <g fill="var(--avatar-ink)">
        {EYES[p.eyes]}
        {MOUTHS[p.mouth]}
        {ACCESSORIES[p.accessory]}
      </g>
    </svg>
  );
});

/** The status shape that doubles as the avatar badge: shape, never colour alone. Null at rest. */
export function StatusMark({
  status,
  size,
  eyes = "md",
  glyph = size * 2,
}: {
  status: AgentStatus;
  /** Diameter of the dot and the ring. */
  size: number;
  /** The working eyes' size: `badge` on an avatar, `md` beside a label. */
  eyes?: "badge" | "md";
  /** Box of the errored glyph (StatusBadge draws it at twice the dot). */
  glyph?: number;
}) {
  const box = { width: size, height: size } satisfies CSSProperties;
  switch (status) {
    case "working":
      return <WorkingEyes size={eyes} data-status-mark={status} />;
    case "errored":
      return (
        <CircleAlert
          data-status-mark={status}
          aria-hidden="true"
          width={glyph}
          height={glyph}
          className="fill-destructive stroke-card text-destructive"
        />
      );
    case "rate_limited":
      return (
        <span
          data-status-mark={status}
          data-status-dot
          style={box}
          className="rounded-full bg-warning transition-[background-color] duration-150"
        />
      );
    case "paused":
      // Two 2px bars with a 2px gap, never animated; the colour is the ink of a human attending.
      return (
        <span
          data-status-mark={status}
          aria-hidden="true"
          style={{ width: 6, height: size, gap: 2 }}
          className="inline-flex"
        >
          <span className="h-full w-0.5 bg-(--status-paused)" />
          <span className="h-full w-0.5 bg-(--status-paused)" />
        </span>
      );
    case "queued":
      return (
        <span
          data-status-mark={status}
          style={{ ...box, borderColor: "var(--status-queued)" }}
          className="rounded-full border-[1.5px] border-solid transition-[border-color] duration-150"
        />
      );
    case "waiting": {
      // A ring with its left half filled: the half-disc reads as "waiting" without colour alone.
      const c = size / 2;
      const r = (size - 1.5) / 2;
      return (
        <svg
          data-status-mark={status}
          viewBox={`0 0 ${size} ${size}`}
          aria-hidden="true"
          style={box}
          className="block"
        >
          <circle
            cx={c}
            cy={c}
            r={r}
            fill="none"
            stroke="var(--status-waiting)"
            strokeWidth={1.5}
          />
          <path
            d={`M${c} ${c - r} A${r} ${r} 0 0 0 ${c} ${c + r} Z`}
            fill="var(--status-waiting)"
          />
        </svg>
      );
    }
    default:
      return null;
  }
}

/** Statuses that draw a badge; the rest (idle, hibernated, terminated) draw nothing and cut no hole. */
const MARKED: ReadonlySet<AgentStatus> = new Set([
  "working",
  "errored",
  "rate_limited",
  "queued",
  "waiting",
  "paused",
]);

/** Badge geometry per avatar size (spec §5.1): the badge's box (its longest side) and the shape's sizes. */
function badgeFor(status: AgentStatus, avatar: 16 | 20 | 24 | 48) {
  // Waiting, queued and paused are always 6px: their shape is too fine to read at 4px (paused is 2x6 bars).
  const dot =
    status === "waiting" || status === "queued" || status === "paused" || avatar !== 16 ? 6 : 4;
  // The badge eyes are 2 × 3px dots with a 1px gap at every avatar size: a 7 × 3 box, wider than tall.
  const box = status === "working" ? 7 : status === "paused" ? 6 : dot;
  // Paused's mark is a square: its corners sit ~4.2px from the centre, past the round hole's 4px radius, so it
  // needs a 10px hole (box + 4) to keep a plate-coloured gap all round. Round marks need box + 2.
  const hole = box + (status === "paused" ? 4 : 2);
  return { dot, box, hole };
}

export const AgentAvatar = memo(function AgentAvatar({
  agentRef,
  avatarVersion,
  color,
  size,
  status,
  parentRef,
}: {
  agentRef: string;
  /** A session's parent when the caller knows it (a principal item): its face is seeded from there, no cache read. */
  parentRef?: string;
  /** The version of the agent's own `config/avatar.svg`, null when it has none (the generated bot shows). */
  avatarVersion?: string | null;
  /** The chosen identity colour 1..12, null for Auto (seeded from the agentRef, a session's parent's). Required so no call site forgets it. */
  color: number | null;
  size: 16 | 20 | 24 | 48;
  status?: AgentStatus;
}) {
  // A session's face is its parent's: every site that draws one (header, chips, mentions, rows) gets it from here. The
  // image keeps the session's own URL: the server serves the parent's file there, after checking the session.
  const seed = useAvatarSeed(agentRef, parentRef);
  const path = avatarVersion
    ? `/api/agents/${encodeURIComponent(agentRef)}/avatar.svg?v=${encodeURIComponent(avatarVersion)}`
    : null;
  // The image is loaded by the browser itself, so it carries a signed link (the face shows until it is minted).
  const src = useSignedUrl(path);
  const badge = status && MARKED.has(status) ? badgeFor(status, size) : null;
  return (
    <span
      data-agent-avatar
      aria-hidden="true"
      className="relative inline-block shrink-0"
      style={{ width: size, height: size }}
    >
      <span
        className={badge ? "bwn-avatar-cut absolute inset-0" : "absolute inset-0"}
        style={
          badge
            ? ({ "--mark": `${badge.box}px`, "--hole": `${badge.hole}px` } as CSSProperties)
            : undefined
        }
      >
        <BotSvg agentRef={seed} color={color} size={size} />
        {path && src ? <OverrideImg key={path} src={src} /> : null}
      </span>
      {status && badge ? (
        <span
          className="absolute flex items-center justify-center"
          style={{ right: 0, bottom: 0, width: badge.box, height: badge.box }}
        >
          <StatusMark status={status} size={badge.dot} eyes="badge" glyph={badge.dot} />
        </span>
      ) : null}
    </span>
  );
});

/** Keyed on the unsigned path by the parent, so a new version starts with `failed` reset. */
function OverrideImg({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      src={src}
      alt=""
      decoding="async"
      onError={() => setFailed(true)}
      className="absolute inset-0 size-full rounded-full bg-card object-contain"
    />
  );
}
