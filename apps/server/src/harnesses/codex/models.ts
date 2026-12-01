import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { codexEfforts } from "@open-factory/shared";
import type { ModelInfo } from "../types.ts";

const TIMEOUT_MS = 10_000;

/** Per binary and its `codex --version` output: the list `model/list` gave (spec §13.6). Only a non-empty list is kept, so a failure retries. */
const byVersion = new Map<string, ModelInfo[]>();
/** The newest list per binary, for the synchronous `efforts` lookup. */
const latest = new Map<string, ModelInfo[]>();
const inFlight = new Map<string, Promise<ModelInfo[]>>();

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** `codex --version` per binary for the process lifetime (a binary changes only with a restart); a failure is asked again. */
const versions = new Map<string, Promise<string | undefined>>();

function versionOf(bin: string): Promise<string | undefined> {
  const known = versions.get(bin);
  if (known) return known;
  const probe = new Promise<string | undefined>((resolve) => {
    execFile(bin, ["--version"], { timeout: TIMEOUT_MS, windowsHide: true }, (err, out) =>
      resolve(err ? undefined : String(out).trim() || undefined),
    );
  }).then((v) => {
    if (v === undefined) versions.delete(bin);
    return v;
  });
  versions.set(bin, probe);
  return probe;
}

/** One entry of `model/list`'s `data`; undefined when it isn't a model we can offer (malformed, or hidden). */
function modelOf(raw: unknown): ModelInfo | undefined {
  if (!isRec(raw) || typeof raw.id !== "string" || raw.hidden === true) return undefined;
  const efforts = Array.isArray(raw.supportedReasoningEfforts)
    ? raw.supportedReasoningEfforts.flatMap((e) =>
        isRec(e) && typeof e.reasoningEffort === "string" ? [e.reasoningEffort] : [],
      )
    : [];
  return {
    id: raw.id,
    label: typeof raw.displayName === "string" ? raw.displayName : raw.id,
    efforts,
    ...(typeof raw.defaultReasoningEffort === "string"
      ? { defaultEffort: raw.defaultReasoningEffort }
      : {}),
    default: raw.isDefault === true,
  };
}

/** Starts `app-server`, asks `model/list` once (it needs no key, F18) and kills the process. Never throws. */
async function listModels(bin: string): Promise<ModelInfo[]> {
  const home = await mkdtemp(path.join(tmpdir(), "codex-models-"));
  const child = spawn(bin, ["app-server"], {
    env: { PATH: process.env.PATH ?? "", CODEX_HOME: home },
    stdio: ["pipe", "pipe", "ignore"],
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const waiting = new Map<number, (r: unknown) => void>();
    const gone = new Promise<never>((_, reject) => {
      child.on("error", reject);
      child.on("close", () => reject(new Error("exited")));
      timer = setTimeout(() => reject(new Error("timed out")), TIMEOUT_MS);
    });
    child.stdin.on("error", () => {});
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        const m: unknown = JSON.parse(line);
        if (isRec(m) && typeof m.id === "number" && "result" in m) waiting.get(m.id)?.(m.result);
      } catch {}
    });
    let next = 0;
    const call = (method: string, params: unknown) => {
      const id = ++next;
      const answer = new Promise<unknown>((r) => waiting.set(id, r));
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
      return Promise.race([answer, gone]);
    };
    await call("initialize", {
      clientInfo: { name: "open-factory", title: "Open Factory", version: "1" },
      capabilities: { experimentalApi: false },
    });
    child.stdin.write(`${JSON.stringify({ method: "initialized", params: {} })}\n`);
    const out = await call("model/list", {});
    const data = isRec(out) && Array.isArray(out.data) ? out.data : [];
    return data.flatMap((m) => modelOf(m) ?? []);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    child.kill("SIGKILL");
    await rm(home, { recursive: true, force: true });
  }
}

/**
 * The models Codex offers (spec §13.6): run once per binary version and cached in memory. A binary that doesn't
 * answer gives `[]` (and is asked again next time).
 */
export async function codexModels(bin: string): Promise<ModelInfo[]> {
  const version = await versionOf(bin);
  if (version === undefined) return [];
  const key = `${bin}\0${version}`;
  const hit = byVersion.get(key);
  if (hit) {
    latest.set(bin, hit);
    return hit;
  }
  const pending = inFlight.get(key) ?? listModels(bin).finally(() => inFlight.delete(key));
  inFlight.set(key, pending);
  const list = await pending;
  if (list.length > 0) {
    byVersion.set(key, list);
    latest.set(bin, list);
  }
  return list;
}

/** The efforts of `model` from the last list loaded for `bin`; no model: the default model's. Empty when unknown. */
export function codexEffortsOf(bin: string, model?: string): readonly string[] {
  const list = latest.get(bin) ?? [];
  const m = model === undefined ? list.find((x) => x.default) : list.find((x) => x.id === model);
  return codexEfforts(m);
}
