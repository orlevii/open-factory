// Maps every recorded stream-json trace through the current mapper into SessionEvent[] JSON, the
// inputs of the Claude Code parity goldens (apps/web/src/test/parity.test.tsx). Run it with
// `pnpm parity:inputs`; regenerating after a mapper change shows exactly what the change does to the
// Session view's input.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createMapperState, flushMapper, mapLine } from "../src/claude/mapper.ts";
import { FIXTURES_DIR } from "../src/test-fixtures.ts";

const here = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(here, "../../../apps/web/src/test/parity/inputs");
const U3_DIR = join(FIXTURES_DIR, "u3");
const START = Date.parse("2026-11-18T10:00:00.000Z");
const AGENT_REF = "dev-ref";

/** Object keys sorted at every depth, so a regenerated file diffs only where the events change. */
function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, stable((v as Record<string, unknown>)[k])]),
    );
  return v;
}

function mapFixture(lines: unknown[]) {
  const state = createMapperState({ resumed: false });
  const events: unknown[] = [];
  lines.forEach((line, i) => {
    events.push(...mapLine(line, state, i + 1).events);
  });
  events.push(...flushMapper(state));
  let turn = 0;
  let turnId: string | null = null;
  return events.map((event, i) => {
    const type = (event as { type: string }).type;
    if (type === "turn_started") {
      turn += 1;
      turnId = `t${turn}`;
    }
    const seq = i + 1;
    const row = {
      seq,
      agentRef: AGENT_REF,
      turnId,
      at: new Date(START + seq * 1000).toISOString(),
      event,
    };
    if (type === "turn_end") turnId = null;
    return row;
  });
}

/** A top-level fixture is stream-json stdout as is. A u3 trace wraps each line in the driver's record
 *  (`t`, `dir`); only the `out` records are stdout, the `in` and `exit` records are not. */
const stdoutLines = (file: string, u3: boolean): unknown[] => {
  const records = readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Record<string, unknown>);
  if (!u3) return records;
  return records.filter((r) => r.dir === "out").map(({ t: _t, dir: _dir, ...line }) => line);
};

const sources: { name: string; lines: unknown[] }[] = [
  ...readdirSync(FIXTURES_DIR)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => ({
      name: f.replace(/\.jsonl$/, ""),
      lines: stdoutLines(join(FIXTURES_DIR, f), false),
    })),
  ...readdirSync(U3_DIR)
    .filter((f) => f.endsWith(".jsonl"))
    .map((f) => ({
      name: f.replace(/\.jsonl$/, ""),
      lines: stdoutLines(join(U3_DIR, f), true),
    })),
];

const names = new Set<string>();
for (const s of sources) {
  if (names.has(s.name)) throw new Error(`duplicate fixture name: ${s.name}`);
  names.add(s.name);
}

rmSync(OUT_DIR, { recursive: true, force: true });
mkdirSync(OUT_DIR, { recursive: true });
for (const { name, lines } of sources) {
  const events = mapFixture(lines);
  writeFileSync(join(OUT_DIR, `${name}.json`), `${JSON.stringify(stable(events), null, 2)}\n`);
}
console.log(`wrote ${sources.length} inputs to ${OUT_DIR}`);
