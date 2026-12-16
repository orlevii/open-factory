import { useState } from "react";
import { SMALL_REVERSED, SMALL_VIEWBOX } from "@/components/brand-paths";
import { Button } from "@/components/ui/button";
import { TRUST_BAR } from "~/copy.ts";
import { findWorkspace, useWorkspaces } from "~/workspaces/provider.tsx";

/** How much of the end of the address stays visible when it has to be cut in the middle. */
const ADDRESS_TAIL = 14;

/** The address a person checks: the host for https (the scheme says nothing), the scheme kept when it isn't https. */
export function displayAddress(origin: string): string {
  return origin.replace(/^https:\/\//, "");
}

/**
 * The default team icon at 20px: the same Brownie mark on a Fudge tile as apps/web's DefaultIcon, drawn here from the
 * shared brand paths because the shell may not import that component (biome's allow-list).
 */
function DefaultTile() {
  return (
    <span
      aria-hidden="true"
      className="block size-5 shrink-0 rounded-[21%] bg-(--brand-fudge) p-[3px]"
    >
      <svg viewBox={SMALL_VIEWBOX} aria-hidden="true" className="block size-full">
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

/** The team icon at 20px, or the default tile when there is none or it doesn't load. */
function BarIcon({ url }: { url: string | null }) {
  const [broken, setBroken] = useState(false);
  if (url === null || broken) return <DefaultTile />;
  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className="size-5 shrink-0 rounded-[21%] object-cover"
    />
  );
}

/** The address, cut in the middle if it can't fit: the end (which names the registrable domain) always shows. */
function Address({ value }: { value: string }) {
  const head = value.length > ADDRESS_TAIL ? value.slice(0, -ADDRESS_TAIL) : "";
  const tail = value.slice(head.length);
  return (
    <span title={value} className="flex min-w-0 shrink font-mono text-[13px] text-muted-foreground">
      <span className="min-w-0 truncate">{head}</span>
      <span className="shrink-0 whitespace-nowrap">{tail}</span>
    </span>
  );
}

/**
 * The 40px bar over the current workspace's frame (design §4.3) while it is a pending add being signed in to, or
 * signed out. The name and the address come from the stored (or pending) record, never from a message: the page in
 * the frame can't dress up as another server. A sign-in popup replaces the line with "Waiting…" or the blocked line.
 */
export function TrustBar() {
  const { state, actions } = useWorkspaces();
  const host = state.current;
  const ws = host === null ? undefined : findWorkspace(state, host);
  const status = host === null ? undefined : state.status[host];
  if (host === null || !ws || (status !== "pending-add" && status !== "signed-out")) return null;

  const waiting = state.waitingForPopup[host] === true;
  const blocked = state.popupBlocked[host] === true;
  const address = displayAddress(ws.origin);

  let action: React.ReactNode = null;
  if (waiting) {
    action = (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="shrink-0"
        onClick={() => actions.cancelPopup(host)}
      >
        {TRUST_BAR.cancel}
      </Button>
    );
  } else if (blocked) {
    action = (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="shrink-0"
        onClick={() => actions.retryPopup(host)}
      >
        {TRUST_BAR.tryAgain}
      </Button>
    );
  } else if (status === "pending-add") {
    action = (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="shrink-0"
        onClick={() => actions.cancelPending()}
      >
        {TRUST_BAR.cancel}
      </Button>
    );
  }

  return (
    <section
      aria-label={address}
      className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-background px-3 text-sm"
    >
      <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-2">
        {waiting || blocked ? null : (
          <>
            <BarIcon url={ws.iconUrl} />
            <span className="min-w-16 shrink-[100] truncate font-medium">
              {status === "pending-add"
                ? TRUST_BAR.signingIn(ws.name)
                : TRUST_BAR.signedOut(ws.name)}
            </span>
            <span aria-hidden="true" className="shrink-0 text-muted-foreground">
              ·
            </span>
            <Address value={address} />
          </>
        )}
        {/* The live regions are always there and only their text changes, so a screen reader announces it. */}
        <span role="status" className={waiting ? "truncate" : "sr-only"}>
          {waiting ? TRUST_BAR.waiting : ""}
        </span>
        <span role="alert" className={blocked ? "truncate" : "sr-only"}>
          {blocked ? TRUST_BAR.blocked : ""}
        </span>
      </div>
      {action}
    </section>
  );
}
