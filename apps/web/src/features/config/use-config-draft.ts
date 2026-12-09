import {
  AGENT_CONFIG_FILES,
  type AgentConfigFile,
  type AgentConfigResponse,
  ApiError,
  type CapabilityView,
  type ConfigureAgentBody,
  type ConfigureAgentResponse,
  type ProfileIssue,
  profileIssueSchema,
} from "@open-factory/shared";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import { agentConfigQueryOptions, cacheConfigured, configureAgentMutation } from "./api";
import {
  changedKeys,
  IDENTITY_KEYS,
  type IdentityDraft,
  type IdentityKey,
  type IdentityValues,
  identityBody,
  identityCheck,
  identityValues,
} from "./identity";
import { writeYamlRecord } from "./yaml-record";

type Rec = Record<string, unknown>;
type FileState = { content: string; hash: string | null };
/** One edited file: its text, and the file as it was read when the edit started (what a save is checked against). */
type FileEdit = { content: string; base: FileState };
type FileEdits = Partial<Record<AgentConfigFile, FileEdit>>;
/**
 * The edited identity, and what it is compared against and saved at: the identity and version as read when the edit
 * started (like a file's base hash, a refetch while editing never moves them). An edit that outlives a save of the
 * identity is rebased onto what the server read back after it.
 */
type IdentityEdit = { values: IdentityValues; base: IdentityValues; version: string };
type Refused = IdentityDraft["refused"];

const NO_EDITS: FileEdits = {};
const issuesBody = z.object({ issues: z.array(profileIssueSchema) });
const read = (files: AgentConfigResponse["files"], f: AgentConfigFile): FileState => ({
  content: files[f].content ?? "",
  hash: files[f].hash,
});

/**
 * A config draft as the form reads it (spec §13.3): the files as edited, what the page shows beside them, the edits,
 * and the save. `R` is what a save resolves to: the agent's PUT response, or a profile's.
 */
export type ConfigDraft<R = unknown> = {
  state: {
    /** Every file's text as edited: the loaded text where unedited, "" for an absent file. */
    files: Record<AgentConfigFile, string>;
    /** The files as saved (what the edits are against): the form compares a pending change with them. */
    saved?: Readonly<Record<AgentConfigFile, string>>;
    dirty: ReadonlySet<AgentConfigFile>;
    /** The last refused save's issues while there is one, else the loaded files' issues. */
    issues: readonly ProfileIssue[];
    effective: AgentConfigResponse["effective"];
    status: AgentConfigResponse["status"];
    /** The change lines behind the status ("What changed"); empty without one. */
    changes: AgentConfigResponse["changes"];
    /** The bundled skills' names (`config/skills/`): read-only rows, edited on the host, never here. */
    bundledSkills: AgentConfigResponse["bundledSkills"];
    /**
     * The saved effective capabilities with their sources (spec §7.2): the kits in layer order, and per key the winner
     * and what it overrides. Null where there is none (a kit's own form, files that don't parse).
     */
    capabilities: CapabilityView | null;
    /** The factory host's facts (Sysbox, for the Docker inside setting); absent where a form has none. */
    host?: AgentConfigResponse["host"];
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
    save: (opts?: SaveOptions) => Promise<R | null>;
    /**
     * After a stale save: fetches the files as they are now and drops the edits (nothing is merged, spec §8.3). A
     * failed fetch rejects and keeps the edits.
     */
    reload: () => Promise<void>;
  };
  meta: { saving: boolean; stale: boolean };
};
/** What a save sends beside the files: the id of the risk the human acknowledged (spec §17.1a). */
export type SaveOptions = { acknowledgedRisk?: string };
/** The agent's draft: its files, and its identity beside them (spec §13.3a), saved by one request. */
export type AgentConfigDraft = ConfigDraft<ConfigureAgentResponse> & { identity: IdentityDraft };

/**
 * The Configure page's draft of an agent's config files and identity (spec §8.3, §13.3, §13.3a), shared by the form and
 * the raw tabs. Each edited file keeps the hash it was read at, and the identity the version, so a refetch while editing
 * never moves what a save is checked against; display state is derived in render. One save sends both. The page
 * renders it once the GET is in the cache (the route loader puts it there).
 */
export function useAgentConfigDraft(ref: string): AgentConfigDraft {
  const qc = useQueryClient();
  const { data, refetch } = useSuspenseQuery(agentConfigQueryOptions(ref));
  const { mutateAsync, isPending } = useMutation(configureAgentMutation(ref));
  const [edits, setEdits] = useState<FileEdits>(NO_EDITS);
  const [idEdit, setIdEdit] = useState<IdentityEdit | null>(null);
  const [idRefused, setIdRefused] = useState<Refused>(null);
  const [stale, setStale] = useState(false);
  const [refused, setRefused] = useState<readonly ProfileIssue[] | null>(null);
  const loaded = data.files;
  const loadedIdentity = useMemo(
    () => identityValues(data.identity.values),
    [data.identity.values],
  );
  const loadedVersion = data.identity.version;

  const files = useMemo(
    () =>
      Object.fromEntries(
        AGENT_CONFIG_FILES.map((f) => [f, edits[f]?.content ?? read(loaded, f).content]),
      ) as Record<AgentConfigFile, string>,
    [edits, loaded],
  );
  const savedFiles = useMemo(
    () =>
      Object.fromEntries(AGENT_CONFIG_FILES.map((f) => [f, read(loaded, f).content])) as Record<
        AgentConfigFile,
        string
      >,
    [loaded],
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

  // A field put back to the value the edit started from leaves no edit: a draft that changes nothing is clean (DA2).
  const setIdentity = useCallback(
    <K extends IdentityKey>(k: K, v: IdentityValues[K]) =>
      setIdEdit((prev) => {
        const base = prev?.base ?? loadedIdentity;
        const values = { ...(prev?.values ?? base), [k]: v };
        if (changedKeys(values, base).length === 0) return null;
        return { values, base, version: prev ? prev.version : loadedVersion };
      }),
    [loadedIdentity, loadedVersion],
  );
  const idChanged = useMemo(
    () => (idEdit ? changedKeys(idEdit.values, idEdit.base) : []),
    [idEdit],
  );

  const settle = useCallback(() => {
    setEdits(NO_EDITS);
    setIdEdit(null);
    setIdRefused(null);
    setStale(false);
    setRefused(null);
  }, []);

  const save = useCallback(
    async (opts?: SaveOptions) => {
      const changes: NonNullable<ConfigureAgentBody["files"]> = {};
      for (const f of AGENT_CONFIG_FILES) {
        const e = edits[f];
        if (e) changes[f] = { content: e.content, baseHash: e.base.hash };
      }
      const sendFiles = Object.keys(changes).length > 0;
      const sent = idEdit && idChanged.length > 0 ? idEdit : null;
      if (!sendFiles && !sent) return null;
      if (sent) {
        // The server's rules, checked before sending so the message lands on the field (the server stays the backstop).
        const fields: NonNullable<Refused>["fields"] = {};
        for (const k of idChanged) {
          const m = identityCheck(k, sent.values);
          if (m) fields[k] = m;
        }
        if (Object.keys(fields).length > 0) {
          setIdRefused({ fields });
          return null;
        }
      }
      const body: ConfigureAgentBody = {
        ...(sent ? { identity: identityBody(sent.values, idChanged, sent.version) } : {}),
        ...(sendFiles ? { files: changes } : {}),
        ...(opts?.acknowledgedRisk ? { acknowledgedRisk: opts.acknowledgedRisk } : {}),
      };
      try {
        const r = await mutateAsync(body);
        // Same tick: what saved lands in the cache as the edits that were sent leave the draft. An edit made while the
        // save was in flight stays: on a sent file it is based on the file as saved (its new hash), so the next save
        // isn't stale; on a file the save didn't send it keeps the base it was edited against.
        cacheConfigured(qc, ref, r);
        const savedFiles = r.files;
        if (savedFiles)
          setEdits((prev) => {
            const out: FileEdits = {};
            for (const f of AGENT_CONFIG_FILES) {
              const e = prev[f];
              if (!e) continue;
              const was = changes[f];
              // A file this save didn't send keeps its base: a host change to it since must still refuse as stale.
              if (!was) {
                out[f] = e;
                continue;
              }
              if (e.content === was.content) continue;
              const base = read(savedFiles, f);
              if (e.content !== base.content) out[f] = { content: e.content, base };
            }
            return out;
          });
        // A partial save (`failed: "identity"`) keeps the identity edit as it was: the files are the new baseline and
        // only the identity stays dirty, to try again.
        const savedIdentity = r.identity;
        if (sent && r.saved.identity)
          setIdEdit((prev) => {
            if (!prev || changedKeys(prev.values, sent.values).length === 0) return null;
            // Edited while saving: the edit stays, now against the server's values at their new version.
            if (!savedIdentity) return prev;
            const base = identityValues(savedIdentity.values);
            if (changedKeys(prev.values, base).length === 0) return null;
            return { values: prev.values, base, version: savedIdentity.version };
          });
        setIdRefused(null);
        setStale(false);
        setRefused(null);
        return r;
      } catch (e) {
        if (e instanceof ApiError && e.code === "config_stale") {
          setStale(true);
          return null;
        }
        const body =
          e instanceof ApiError && e.code === "config_invalid"
            ? issuesBody.safeParse(e.body)
            : null;
        if (body?.success) {
          setRefused(body.data.issues);
          return null;
        }
        const fields = sent && e instanceof ApiError ? identityFields(e.body) : null;
        if (fields) {
          setIdRefused({ fields });
          return null;
        }
        throw e;
      }
    },
    [edits, idEdit, idChanged, mutateAsync, qc, ref],
  );

  const reload = useCallback(async () => {
    // A failed fetch keeps the edits: dropping them against stale files would lose them for nothing.
    await refetch({ throwOnError: true });
    settle();
  }, [refetch, settle]);

  const actions = useMemo(
    () => ({ setFile, setYaml, discard: settle, save, reload }),
    [setFile, setYaml, settle, save, reload],
  );

  const identity = useMemo(
    (): IdentityDraft => ({
      agentRef: ref,
      values: idEdit?.values ?? loadedIdentity,
      saved: idEdit?.base ?? loadedIdentity,
      set: setIdentity,
      changed: idChanged,
      refused: idRefused,
    }),
    [ref, idEdit, loadedIdentity, setIdentity, idChanged, idRefused],
  );

  return {
    identity,
    state: {
      files,
      saved: savedFiles,
      dirty,
      issues: refused ?? data.issues,
      effective: data.effective,
      status: data.status,
      changes: data.changes,
      bundledSkills: data.bundledSkills,
      capabilities: data.capabilities,
      host: data.host,
    },
    actions,
    meta: { saving: isPending, stale },
  };
}

const fieldsBody = z.object({ fields: z.record(z.string(), z.string()) });
/** A refusal's messages for identity fields (`{ fields: { handle: "Handle taken." } }`); null when it names none. */
export function identityFields(body: unknown): NonNullable<Refused>["fields"] | null {
  const p = fieldsBody.safeParse(body);
  if (!p.success) return null;
  const out: NonNullable<Refused>["fields"] = {};
  for (const k of IDENTITY_KEYS) {
    const m = p.data.fields[k];
    if (m) out[k] = m;
  }
  return Object.keys(out).length > 0 ? out : null;
}
