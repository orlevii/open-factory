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

/**
 * The address row (browser spec §8.4): the URL at rest (the registrable domain in ink, `splitHost`) and
 * the driver's edit mode. A placeholder for the plate's slot: Task 4.7 fills it in.
 */
export function Address() {
  return null;
}
