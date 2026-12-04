import { normalizeBrowserUrl } from "@open-factory/shared/browser-config";
import { CircleAlert } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { MiddleTruncate } from "@/components/middle-truncate";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Isolated, UntrustedProse, visibleControls } from "@/components/untrusted-text";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { parseUrl } from "./page-url";
import { PhoneTabs } from "./tab-row";
import { activeTab, useViewport, type ViewportTab } from "./viewport-context";

/** Two-label public suffixes common enough to matter: under one, the registrable domain takes three
 *  labels (bbc.co.uk). Not the full Public Suffix List; a miss emphasises one label too few. */
const TWO_PART_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "me.uk",
  "ltd.uk",
  "plc.uk",
  "net.uk",
  "sch.uk",
  "nhs.uk",
  "co.jp",
  "ne.jp",
  "or.jp",
  "ac.jp",
  "go.jp",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "gov.au",
  "co.nz",
  "org.nz",
  "net.nz",
  "co.za",
  "org.za",
  "com.br",
  "com.cn",
  "net.cn",
  "org.cn",
  "com.mx",
  "co.in",
  "net.in",
  "org.in",
  "co.il",
  "org.il",
  "ac.il",
  "co.kr",
  "or.kr",
  "com.tw",
  "com.hk",
  "com.sg",
  "com.tr",
  "com.ar",
  "co.id",
  "com.my",
  "com.ph",
  "com.vn",
  "com.ua",
  "com.pl",
  "co.th",
  "com.sa",
  "com.eg",
  "com.pk",
  "com.ng",
]);

/** The host split into its muted head and its registrable domain (in ink): the last two labels, or
 *  three under a known two-part public suffix. An IP address or a one-label host is all registrable. */
export function splitHost(fqdn: string): { head: string; registrable: string } {
  // A fully qualified host's trailing dot names the root, not a label: `paypal.com.evil.com.` is evil.com.
  const host = fqdn.replace(/\.$/, "");
  const ip = /^\[.*\]$/.test(host) || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const labels = host.split(".");
  if (ip || labels.length <= 2) return { head: "", registrable: host };
  const take = TWO_PART_SUFFIXES.has(labels.slice(-2).join(".")) ? 3 : 2;
  if (labels.length <= take) return { head: "", registrable: host };
  return {
    head: `${labels.slice(0, -take).join(".")}.`,
    registrable: labels.slice(-take).join("."),
  };
}

/** The error under the address field: one rule, at most 40 characters (DESIGN Validation). */
export const BAD_URL = "Type a web address (http or https)";

const driving = (s: { you: string; phase: string }) => s.you === "driver" && s.phase === "driving";

/** The row's box: 32px with 4px insets on a desktop (the chrome bar's second row), 40px on a phone. */
function AddressRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-8 min-w-0 items-center gap-2 px-1 text-[0.8125rem] max-md:h-auto max-md:min-h-10">
      {children}
    </div>
  );
}

/** "Not secure" before an http URL; nothing for https. */
function NotSecure({ url }: { url: URL | null }) {
  if (url?.protocol !== "http:") return null;
  return <span className="shrink-0 pl-1.5 text-muted-foreground">Not secure</span>;
}

/** A host's text with a break opportunity after each dot (a phone's narrow row wraps there, never cuts). */
function Dotted({ text }: { text: string }) {
  const parts = text.split(".");
  return parts.map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a fixed split of one string
    <Fragment key={i}>
      {i > 0 && (
        <>
          .<wbr />
        </>
      )}
      {part}
    </Fragment>
  ));
}

/** The host, never truncated, in mono: its registrable domain in ink and the rest muted. On a phone it
 *  wraps at the dots when it doesn't fit (the row grows); on a desktop it never shrinks. */
function HostText({ host }: { host: string }) {
  const { head, registrable } = splitHost(host);
  return (
    <span className="font-mono md:shrink-0 max-md:min-w-0">
      {head && (
        <span className="text-muted-foreground">
          <Dotted text={head} />
        </span>
      )}
      <span className="text-foreground">
        <Dotted text={registrable} />
      </span>
    </span>
  );
}

/** The URL at rest (design 16, browser spec §8.4): the host, then the path and query, middle-truncated
 *  and muted. The scheme is hidden ("Not secure" says http). The agent controls every string here: it is
 *  text, never a link. */
function UrlText({ url }: { url: URL | null }) {
  if (!url) return null;
  const path = `${url.pathname}${url.search}`;
  return (
    <span className="flex min-w-0 items-center">
      <HostText host={url.hostname} />
      {path !== "/" && (
        <span className="min-w-0 font-mono text-muted-foreground">
          <MiddleTruncate text={path} />
        </span>
      )}
    </span>
  );
}

/** The active tab's URL, parsed (null for about:blank and anything not http(s)), and the tab. */
function useActivePage(): { tab: ViewportTab | undefined; url: URL | null } {
  const { state } = useViewport();
  const tab = activeTab(state);
  return { tab, url: tab ? parseUrl(tab.url) : null };
}

/**
 * The address at rest, for viewers (and the driver's other phases): "Not secure", then the URL. The page
 * title is the agent's text: its full form is the URL's tooltip, which opens from the keyboard too (the
 * URL is then a button that does nothing). A page that isn't http(s) (an error page, `about:blank`) has
 * no URL to show: its title is the text, muted, and there is no button.
 */
export function AddressDisplay() {
  const { tab, url } = useActivePage();
  const title = tab?.title ?? "";
  return (
    <AddressRow>
      <NotSecure url={url} />
      {title && url ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="flex h-7 min-w-0 flex-1 items-center rounded-md px-1.5 text-left"
            >
              <UrlText url={url} />
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-sm">
            <UntrustedProse text={title} />
          </TooltipContent>
        </Tooltip>
      ) : (
        <span className="flex min-w-0 flex-1 px-1.5">
          {url ? (
            <UrlText url={url} />
          ) : (
            title && (
              <span className="min-w-0 truncate text-muted-foreground">
                <Isolated>{visibleControls(title)}</Isolated>
              </span>
            )
          )}
        </span>
      )}
    </AddressRow>
  );
}

/**
 * The driver's address field (design B7). Focus shows the full `href` and selects it. The draft: while
 * the field has focus, or its value differs from the URL, a `tabs` update never overwrites it. Enter
 * checks it with the server's own rule (`normalizeBrowserUrl`; the server stays the guard) and sends
 * `navigate`; Enter and Esc then show the live URL again and put focus back in the frame. A bad address
 * shows its error in a popover under the field (no reserved line, so the frame never moves, A5); it
 * closes on the keystroke that fixes it, on Esc or on blur. `children` is the URL at rest, drawn over the
 * field while it isn't being edited. `onDone` follows an Enter or an Esc.
 */
function AddressField({
  className,
  onDone,
  children,
}: {
  className?: string;
  onDone?(): void;
  children?: ReactNode;
}) {
  const { actions, meta } = useViewport();
  const { url } = useActivePage();
  const href = url?.href ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState(false);
  const errorId = useId();
  /** The click that focused the field mustn't undo its select-all on mouseup. */
  const selecting = useRef(false);
  const value = draft ?? href;
  const atRest = !focused && draft === null && children !== undefined;
  const leave = () => {
    setDraft(null);
    setError(false);
    meta.boxRef.current?.focus({ preventScroll: true });
    onDone?.();
  };
  return (
    <Popover open={error} onOpenChange={(open) => !open && setError(false)}>
      <PopoverAnchor asChild>
        <div className="relative flex min-w-0 flex-1 items-center">
          <input
            ref={meta.addressRef}
            type="text"
            aria-label="Address"
            aria-invalid={error || undefined}
            aria-describedby={error ? errorId : undefined}
            value={value}
            enterKeyHint="go"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            onFocus={(e) => {
              setFocused(true);
              if (draft === null) setDraft(href);
              e.currentTarget.select();
              // The whole URL stays selected, but the field shows its start: the origin first.
              e.currentTarget.scrollLeft = 0;
              selecting.current = true;
            }}
            onMouseUp={(e) => {
              if (selecting.current) e.preventDefault();
              selecting.current = false;
            }}
            onBlur={() => {
              setFocused(false);
              setError(false);
              if (draft === href) setDraft(null);
            }}
            onChange={(e) => {
              setDraft(e.target.value);
              if (error && normalizeBrowserUrl(e.target.value).ok) setError(false);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter") {
                e.preventDefault();
                const next = normalizeBrowserUrl(value);
                if (!next.ok) return setError(true);
                actions.navigate(next.url);
                leave();
              } else if (e.key === "Escape") {
                e.preventDefault();
                leave();
              }
            }}
            className={cn(
              "h-7 w-full min-w-0 rounded-md border border-transparent bg-transparent px-1.5 text-[0.8125rem] outline-none field-edge-transition hover:bg-muted focus:border-input focus:bg-card aria-invalid:border-destructive pointer-coarse:text-base",
              atRest && "text-transparent",
              className,
            )}
          />
          {atRest && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex min-w-0 items-center px-[calc(0.375rem+1px)]"
            >
              {children}
            </span>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        role="alert"
        align="start"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          if (e.target === meta.addressRef.current) e.preventDefault();
        }}
        className="w-auto flex-row items-center gap-1.5 text-[0.8125rem] text-destructive"
      >
        <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
        <span id={errorId}>{BAD_URL}</span>
      </PopoverContent>
    </Popover>
  );
}

/** The driver's address row on a desktop: "Not secure", then the field, showing the URL at rest. */
export function AddressEdit() {
  const { url } = useActivePage();
  return (
    <AddressRow>
      <NotSecure url={url} />
      <AddressField>
        <UrlText url={url} />
      </AddressField>
    </AddressRow>
  );
}

/**
 * The phone's one 40px row (browser spec §8.4): the host as the address, then the tab count. A driver
 * taps the host to turn the row into the URL field (16px, full width) with a ghost Cancel.
 */
export function PhoneAddress() {
  const { state, meta } = useViewport();
  const { url } = useActivePage();
  const [editing, setEditing] = useState(false);
  const canEdit = driving(state);
  if (editing && !canEdit) setEditing(false);
  const { addressRef, boxRef, startAddressEdit } = meta;
  useEffect(() => {
    if (editing) addressRef.current?.focus();
  }, [editing, addressRef]);
  // ⌘L / Ctrl+L in the frame (a phone with a keyboard): there is no field yet, so the edit mode starts.
  useEffect(() => {
    if (!canEdit) return;
    startAddressEdit.current = () => setEditing(true);
    return () => {
      startAddressEdit.current = null;
    };
  }, [canEdit, startAddressEdit]);
  if (editing)
    return (
      <AddressRow>
        <AddressField className="h-9 text-base" onDone={() => setEditing(false)} />
        <Button
          variant="ghost"
          // Pressing Cancel mustn't blur the field first (and drop the phone's keyboard mid-tap).
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setEditing(false);
            boxRef.current?.focus({ preventScroll: true });
          }}
        >
          Cancel
        </Button>
      </AddressRow>
    );
  const host = url?.hostname ?? "";
  return (
    <AddressRow>
      <NotSecure url={url} />
      {canEdit ? (
        <button
          type="button"
          aria-label={host ? `Edit address: ${host}` : "Edit address"}
          onClick={() => setEditing(true)}
          className="flex min-h-10 min-w-0 flex-1 items-center rounded-md px-1.5 text-left"
        >
          {host && <HostText host={host} />}
        </button>
      ) : (
        <span className="flex min-h-10 min-w-0 flex-1 items-center px-1.5">
          {host && <HostText host={host} />}
        </span>
      )}
      <PhoneTabs />
    </AddressRow>
  );
}

/**
 * The address row (browser spec §8.4): the URL at rest for viewers, the driver's field, or the phone's
 * one row (with the tab count: the phone has no tab row).
 */
export function Address() {
  const { state } = useViewport();
  const mobile = useIsMobile();
  if (mobile) return <PhoneAddress />;
  return driving(state) ? <AddressEdit /> : <AddressDisplay />;
}
