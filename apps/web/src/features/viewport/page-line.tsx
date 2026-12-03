import { MiddleTruncate } from "@/components/middle-truncate";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { UntrustedProse } from "@/components/untrusted-text";
import { useViewport } from "./viewport-context";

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

/** The URL when it is http(s) with a host, else null: anything else renders nothing of the raw string
 *  (which could carry a port or a look-alike). */
function parse(url: string): URL | null {
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname ? u : null;
  } catch {
    return null;
  }
}

/**
 * The page line (design 16). The host comes from `new URL(u).hostname`, so a look-alike IDN domain
 * shows as `xn--…`; it is never truncated, and its registrable domain is in ink. The path is
 * middle-truncated. The title is untrusted prose, bidi-isolated and cut at the end, with the full title
 * in a tooltip; on a phone only the host shows and the title stays its accessible text. The agent
 * controls every string here: they render as text, never as a link or HTML.
 */
export function PageLine() {
  const { state } = useViewport();
  const page = state.page;
  // The line belongs to the frame it vouches for: kept across control and phase changes, hidden only
  // while there is no source (no frame to read it against).
  if (!page || state.source !== "live") return null;
  const u = parse(page.url);
  // `hostname`, never `host`: the port never shows.
  const host = u?.hostname ?? "";
  const { head, registrable } = splitHost(host);
  const path = u ? `${u.pathname}${u.search}` : "";
  return (
    <div className="flex min-h-8 min-w-0 items-center gap-2 text-[0.8125rem]">
      {u?.protocol === "http:" && (
        <span className="shrink-0 text-muted-foreground">Not secure</span>
      )}
      {host && (
        <span className="shrink-0 font-mono">
          {head && <span className="text-muted-foreground">{head}</span>}
          <span className="text-foreground">{registrable}</span>
        </span>
      )}
      {path && path !== "/" && (
        <span className="min-w-0 max-w-[40%] font-mono text-muted-foreground max-md:hidden">
          <MiddleTruncate text={path} />
        </span>
      )}
      {page.title && (
        <Tooltip>
          <TooltipTrigger asChild>
            {/* A button only so the tooltip opens from the keyboard too; pressing it does nothing. */}
            <button type="button" className="min-w-0 flex-1 truncate text-left max-md:sr-only">
              <UntrustedProse text={page.title} />
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-sm">
            <UntrustedProse text={page.title} />
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
