import {
  AGENT_CONFIG_FILES,
  type AgentConfigFile,
  type AgentConfigResponse,
  ApiError,
  type PutAgentConfigBody,
  type PutAgentConfigResponse,
  type TemplateIssue,
  templateIssueSchema,
} from "@open-factory/shared";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { agentConfigQueryOptions, cacheSavedAgentConfig, saveAgentConfigMutation } from "./api";
import { rebase } from "./rebase";
import { writeYamlRecord } from "./yaml-record";

export type Loaded<T> = { value: T; version: string };
/** `null` means "no edits". `base` is what the edits started from; `conflicts` come from the last rebase. */
type Edits<T> = { edits: T; base: Loaded<T>; conflicts: readonly string[] };

const NONE: readonly string[] = [];

/**
 * The template editor's draft of a template's configuration (spec §12.4), shared by the form and Raw JSON. Everything the page reads is
 * derived in render from one state and the loaded value: there is no initialize step and no effect.
 */
export function useConfigDraft<T>(loaded: Loaded<T>) {
  const [s, setS] = useState<Edits<T> | null>(null);
  // Discarded edits, for Undo, until the next edit. A ref: nothing renders from it.
  const discarded = useRef<Edits<T> | null>(null);
  const { value, version } = loaded;

  // Stable while the loaded value is: the form's rows hand it down.
  const setDraft = useCallback(
    (update: (prev: T) => T) => {
      discarded.current = null;
      setS((prev) => {
        // The first edit snapshots the base it started from, inside the updater.
        const base = prev?.base ?? { value, version };
        return {
          edits: update(prev?.edits ?? base.value),
          base,
          conflicts: prev?.conflicts ?? NONE,
        };
      });
    },
    [value, version],
  );

  const discard = useCallback(() => {
    // A second Discard while clean keeps the first one's Undo.
    if (s) discarded.current = s;
    setS(null);
  }, [s]);

  const undoDiscard = useCallback(() => {
    const d = discarded.current;
    discarded.current = null;
    if (d) setS(d);
  }, []);

  /** An edit that didn't reach the draft (Raw JSON that doesn't parse) still ends Undo, as every edit does. */
  const touch = useCallback(() => {
    discarded.current = null;
  }, []);

  /** After a save: the edits are now the loaded value, and there is nothing to undo. */
  const reset = useCallback(() => {
    discarded.current = null;
    setS(null);
  }, []);

  /**
   * After a 409 or a refetch with drift: re-apply my edits (base → draft) over the loaded value, or over `onto` when the
   * caller has just fetched it and it hasn't rendered yet (Reload). Still unsaved.
   */
  const rebaseDraft = useCallback(
    (onto: Loaded<T> = { value, version }) => {
      if (!s || s.base.version === onto.version) return;
      const r = rebase(s.base.value, s.edits, onto.value);
      setS({
        edits: r.value,
        base: onto,
        conflicts: [...new Set([...s.conflicts, ...r.conflicts])],
      });
    },
    [s, value, version],
  );

  return {
    draft: s ? s.edits : value,
    setDraft,
    dirty: s !== null,
    drift: s !== null && s.base.version !== version,
    /** The version a save sends as `baseVersion`: what the edits started from, else the loaded one. */
    baseVersion: s ? s.base.version : version,
    /** The value the edits started from (the loaded one while clean): what "my changes" are measured against. */
    baseValue: s ? s.base.value : value,
    conflicts: s ? s.conflicts : NONE,
    discard,
    undoDiscard,
    touch,
    reset,
    rebase: rebaseDraft,
  };
}

type Rec = Record<string, unknown>;
type FileState = { content: string; hash: string | null };
/** One edited file: its text, and the file as it was read when the edit started (what a save is checked against). */
type FileEdit = { content: string; base: FileState };
type FileEdits = Partial<Record<AgentConfigFile, FileEdit>>;

const NO_EDITS: FileEdits = {};
const issuesBody = z.object({ issues: z.array(templateIssueSchema) });
const read = (files: AgentConfigResponse["files"], f: AgentConfigFile): FileState => ({
  content: files[f].content ?? "",
  hash: files[f].hash,
});

export type AgentConfigDraft = {
  state: {
    /** Every file's text as edited: the loaded text where unedited, "" for an absent file. */
    files: Record<AgentConfigFile, string>;
    dirty: ReadonlySet<AgentConfigFile>;
    /** The last refused save's issues while there is one, else the loaded files' issues. */
    issues: readonly TemplateIssue[];
    effective: AgentConfigResponse["effective"];
    status: AgentConfigResponse["status"];
    /** The change lines behind the status ("What changed"); empty without one. */
    changes: AgentConfigResponse["changes"];
    /** The bundled skills' names (`config/skills/`): read-only rows, edited on the host, never here. */
    bundledSkills: AgentConfigResponse["bundledSkills"];
  };
  actions: {
    setFile: (file: AgentConfigFile, next: (prev: string) => string) => void;
    /** Edits agent.yaml as a record; a no-op while the file doesn't parse as a mapping. */
    setYaml: (update: (prev: Rec) => Rec) => void;
    discard: () => void;
    /**
     * Sends the dirty files with the hashes they were read at. Resolves to the response, or null when nothing was
     * sent, the files changed since they were read (`meta.stale`) or the server refused them (`state.issues`).
     * Throws any other error.
     */
    save: () => Promise<PutAgentConfigResponse | null>;
    /** After a stale save: fetches the files as they are now and drops the edits (nothing is merged, spec §8.3). */
    reload: () => Promise<void>;
  };
  meta: { saving: boolean; stale: boolean };
};

/**
 * The Configure page's draft of an agent's config files (spec §8.3, §13.3), shared by the form and the raw tabs. Each
 * edited file keeps the hash it was read at, so a refetch while editing never moves what a save is checked against;
 * display state is derived in render. The page renders it once the GET is in the cache (the route loader puts it there).
 */
export function useAgentConfigDraft(ref: string): AgentConfigDraft {
  const qc = useQueryClient();
  const { data, refetch } = useSuspenseQuery(agentConfigQueryOptions(ref));
  const { mutateAsync, isPending } = useMutation(saveAgentConfigMutation(ref));
  const [edits, setEdits] = useState<FileEdits>(NO_EDITS);
  const [stale, setStale] = useState(false);
  const [refused, setRefused] = useState<readonly TemplateIssue[] | null>(null);
  const loaded = data.files;

  const files = useMemo(
    () =>
      Object.fromEntries(
        AGENT_CONFIG_FILES.map((f) => [f, edits[f]?.content ?? read(loaded, f).content]),
      ) as Record<AgentConfigFile, string>,
    [edits, loaded],
  );
  // An edit back to the text it started from is dropped (setFile), so every kept edit is a change.
  const dirty = useMemo(
    () => new Set(AGENT_CONFIG_FILES.filter((f) => edits[f] !== undefined)),
    [edits],
  );

  const setFile = useCallback(
    (file: AgentConfigFile, next: (prev: string) => string) =>
      setEdits((prev) => {
        const base = prev[file]?.base ?? read(loaded, file);
        const content = next(prev[file]?.content ?? base.content);
        const { [file]: _was, ...rest } = prev;
        return content === base.content ? rest : { ...rest, [file]: { content, base } };
      }),
    [loaded],
  );

  const setYaml = useCallback(
    (update: (prev: Rec) => Rec) => setFile("agent.yaml", (text) => writeYamlRecord(text, update)),
    [setFile],
  );

  const settle = useCallback(() => {
    setEdits(NO_EDITS);
    setStale(false);
    setRefused(null);
  }, []);

  const save = useCallback(async () => {
    const changes: PutAgentConfigBody["changes"] = {};
    for (const f of AGENT_CONFIG_FILES) {
      const e = edits[f];
      if (e) changes[f] = { content: e.content, baseHash: e.base.hash };
    }
    if (Object.keys(changes).length === 0) return null;
    try {
      const r = await mutateAsync({ changes });
      // Same tick: the saved files land in the cache as the edits that were sent leave the draft.
      cacheSavedAgentConfig(qc, ref, r);
      setEdits((prev) => {
        const out: FileEdits = {};
        for (const f of AGENT_CONFIG_FILES) {
          const e = prev[f];
          if (e && e.content !== changes[f]?.content) out[f] = e;
        }
        return out;
      });
      setStale(false);
      setRefused(null);
      return r;
    } catch (e) {
      if (e instanceof ApiError && e.code === "config_stale") {
        setStale(true);
        return null;
      }
      const body =
        e instanceof ApiError && e.code === "config_invalid" ? issuesBody.safeParse(e.body) : null;
      if (body?.success) {
        setRefused(body.data.issues);
        return null;
      }
      throw e;
    }
  }, [edits, mutateAsync, qc, ref]);

  const reload = useCallback(async () => {
    await refetch();
    settle();
  }, [refetch, settle]);

  const actions = useMemo(
    () => ({ setFile, setYaml, discard: settle, save, reload }),
    [setFile, setYaml, settle, save, reload],
  );

  return {
    state: {
      files,
      dirty,
      issues: refused ?? data.issues,
      effective: data.effective,
      status: data.status,
      changes: data.changes,
      bundledSkills: data.bundledSkills,
    },
    actions,
    meta: { saving: isPending, stale },
  };
}
