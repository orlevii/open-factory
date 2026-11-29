import { canonicalJson } from "./config-merge.ts";

export type LayerSource = { kind: "default" } | { kind: "kit"; name: string } | { kind: "own" };
export type Layer = {
  source: LayerSource;
  /** Literals. */
  env: Record<string, string>;
  /** ENV name -> secret key. */
  secrets: Record<string, string>;
  /** Whole entries. */
  mcpServers: Record<string, unknown>;
  skills: { name: string; kind: "library" | "bundled"; dir?: string }[];
  projects: string[];
};
export type Entry<V> = {
  key: string;
  value: V;
  source: LayerSource;
  /** Earlier layers' values for the same key, oldest first. */
  overridden: { source: LayerSource; value: V }[];
};
export type EnvValue = { kind: "literal"; value: string } | { kind: "secret"; key: string };
export type SkillValue = { kind: "library" | "bundled"; dir?: string };
export type Capabilities = {
  env: Entry<EnvValue>[];
  mcpServers: Entry<unknown>[];
  skills: Entry<SkillValue>[];
  projects: Entry<true>[];
};

type Defined<V> = { key: string; value: V };

/** The one merge rule: per key, the last layer that defines it wins; nothing is removed. */
function merge<V>(layers: Layer[], defs: (l: Layer) => Defined<V>[]): Entry<V>[] {
  const byKey = new Map<string, { layer: number; value: V }[]>();
  layers.forEach((l, layer) => {
    // A layer defines a key once; if a caller repeats one, the later definition replaces the earlier.
    const own = new Map<string, V>();
    for (const d of defs(l)) own.set(d.key, d.value);
    for (const [key, value] of own) {
      const list = byKey.get(key) ?? [];
      list.push({ layer, value });
      byKey.set(key, list);
    }
  });
  const out: (Entry<V> & { layer: number })[] = [];
  for (const [key, list] of byKey) {
    const win = list[list.length - 1];
    if (!win) continue;
    const src = (i: number) => (layers[i] as Layer).source;
    out.push({
      key,
      value: win.value,
      source: src(win.layer),
      overridden: list.slice(0, -1).map((o) => ({ source: src(o.layer), value: o.value })),
      layer: win.layer,
    });
  }
  out.sort((x, y) => x.layer - y.layer || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
  return out.map(({ layer: _layer, ...e }) => e);
}

/** Layers in order (default, kits as listed, own); the last to define a key wins. */
export function resolveCapabilities(layers: Layer[]): Capabilities {
  return {
    // Literal env and secret mapping share one key space. In-layer duplicates are validated
    // elsewhere; if one reaches here, the secret (listed after env) wins rather than crashing.
    env: merge<EnvValue>(layers, (l) => [
      ...Object.entries(l.env).map(([key, value]) => ({
        key,
        value: { kind: "literal", value } as EnvValue,
      })),
      ...Object.entries(l.secrets).map(([key, k]) => ({
        key,
        value: { kind: "secret", key: k } as EnvValue,
      })),
    ]),
    mcpServers: merge<unknown>(layers, (l) =>
      Object.entries(l.mcpServers).map(([key, value]) => ({ key, value })),
    ),
    skills: merge<SkillValue>(layers, (l) =>
      l.skills.map((s) => ({
        key: s.name,
        value: s.dir === undefined ? { kind: s.kind } : { kind: s.kind, dir: s.dir },
      })),
    ),
    projects: merge<true>(layers, (l) => l.projects.map((key) => ({ key, value: true as const }))),
  };
}

const same = (a: LayerSource, b: LayerSource) => canonicalJson(a) === canonicalJson(b);

function changed<V>(before: Entry<V>[], after: Entry<V>[], id: (v: V) => string): string[] {
  const b = new Map(before.map((e) => [e.key, e]));
  const a = new Map(after.map((e) => [e.key, e]));
  const out: string[] = [];
  for (const key of new Set([...b.keys(), ...a.keys()])) {
    const x = b.get(key);
    const y = a.get(key);
    if (!x || !y || id(x.value) !== id(y.value) || !same(x.source, y.source)) out.push(key);
  }
  return out;
}

/** Sorted key NAMES (never values) whose effective value or winner changed, added or removed. */
export function capabilityChanges(before: Capabilities, after: Capabilities): string[] {
  const names = new Set([
    ...changed(before.env, after.env, canonicalJson),
    ...changed(before.mcpServers, after.mcpServers, canonicalJson),
    ...changed(before.skills, after.skills, canonicalJson),
    ...changed(before.projects, after.projects, canonicalJson),
  ]);
  return [...names].sort();
}
