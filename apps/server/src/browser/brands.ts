export type Brand = { brand: string; version: string };
export type UaMetadata = {
  brands: Brand[];
  fullVersionList: Brand[];
  platform: "Linux";
  platformVersion: "";
  architecture: "x86" | "arm";
  model: "";
  mobile: false;
  bitness: "64";
  wow64: false;
};

const GREASE_CHARS = [" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_"];
const GREASE_VERSIONS = ["8", "99", "24"];
/** Where (grease, Chromium, Google Chrome) go in the list, by `major % 6`. */
const ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

/**
 * Google Chrome's UA-CH metadata for Chromium's version (spec §5.1): Chrome's GREASE algorithm, seeded by the major
 * version, names the grease brand, its version and the list's order. Reproduces real Chrome 158's list exactly.
 */
export function chromeMetadata(fullVersion: string, arch: "x86" | "arm"): UaMetadata {
  const major = fullVersion.split(".")[0] ?? fullVersion;
  const s = Number.parseInt(major, 10) || 0;
  const grease = `Not${GREASE_CHARS[s % 11]}A${GREASE_CHARS[(s + 1) % 11]}Brand`;
  const greaseVersion = GREASE_VERSIONS[s % 3] as string;
  const order = ORDERS[s % 6] as number[];
  const list = (version: string, greased: string): Brand[] => {
    const items = [
      { brand: grease, version: greased },
      { brand: "Chromium", version },
      { brand: "Google Chrome", version },
    ];
    const out: Brand[] = [];
    items.forEach((b, i) => {
      out[order[i] as number] = b;
    });
    return out;
  };
  return {
    brands: list(major, greaseVersion),
    fullVersionList: list(fullVersion, `${greaseVersion}.0.0.0`),
    platform: "Linux",
    platformVersion: "",
    architecture: arch,
    model: "",
    mobile: false,
    bitness: "64",
    wow64: false,
  };
}

const quoted = (s: string) => `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

/** A `sec-ch-ua` (or `-full-version-list`) value: `"B";v="1", …`. */
export function brandHeader(list: Brand[]): string {
  return list.map((b) => `${quoted(b.brand)};v=${quoted(b.version)}`).join(", ");
}
