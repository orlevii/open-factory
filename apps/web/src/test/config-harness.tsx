import type { AgentConfigFile, AgentConfigResponse, TemplateIssue } from "@open-factory/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { stringify } from "yaml";
import { ConfigFormScope, type RawTarget } from "@/features/config/scope";
import type { AgentConfigDraft } from "@/features/config/use-config-draft";
import { readYamlRecord, writeYamlRecord } from "@/features/config/yaml-record";

type Files = Record<AgentConfigFile, string>;
type Rec = Record<string, unknown>;

/** Test-only: a fresh query client per render (the pickers read host skills, secrets and templates through it). */
export function QueryWrap({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** agent.yaml's text for a record: `{}` is an empty file. */
export const yamlText = (v: Rec) => (Object.keys(v).length === 0 ? "" : stringify(v));

export type HarnessProps = {
  /** agent.yaml as a record (the common case), or `files` for any file's text. */
  yaml?: Rec;
  files?: Partial<Files>;
  issues?: TemplateIssue[];
  effective?: AgentConfigResponse["effective"];
  status?: AgentConfigResponse["status"];
  stale?: boolean;
  /** Hears agent.yaml as a record after every change (null while it doesn't parse as a mapping). */
  onYaml?: (v: Rec | null) => void;
  onFiles?: (files: Files) => void;
};

/** A draft over local state, shaped as `useAgentConfigDraft` returns it. */
function useLocalDraft({
  yaml = {},
  files: start,
  issues = [],
  effective = null,
  status = null,
  stale = false,
  onYaml,
  onFiles,
}: HarnessProps): AgentConfigDraft {
  const [initial] = useState<Files>(() => ({
    "agent.yaml": yamlText(yaml),
    "AGENTS.md": "",
    "settings.json": "",
    "mcp.json": "",
    ...start,
  }));
  const [files, setFiles] = useState(initial);
  const setFile: AgentConfigDraft["actions"]["setFile"] = (f, next) =>
    setFiles((p) => {
      const out = { ...p, [f]: next(p[f]) };
      onFiles?.(out);
      if (f === "agent.yaml") onYaml?.(readYamlRecord(out[f]));
      return out;
    });
  const dirty = new Set(
    (Object.keys(files) as AgentConfigFile[]).filter((f) => files[f] !== initial[f]),
  );
  return {
    state: { files, dirty, issues, effective, status, changes: [] },
    actions: {
      setFile,
      setYaml: (u) => setFile("agent.yaml", (t) => writeYamlRecord(t, u)),
      discard: () => setFiles(initial),
      save: async () => null,
      reload: async () => {},
    },
    meta: { saving: false, stale },
  };
}

/** Test-only: a local draft handed to `children` (a form variant takes it whole). */
export function DraftHarness({
  children,
  ...props
}: HarnessProps & { children: (d: AgentConfigDraft) => ReactNode }) {
  const d = useLocalDraft(props);
  return <QueryWrap>{children(d)}</QueryWrap>;
}

/** Test-only: the form's provider over a local draft, for a field or a section on its own. */
export function ScopeHarness({
  readOnly,
  disabledReason,
  onShowRaw,
  children,
  ...props
}: HarnessProps & {
  readOnly?: boolean;
  disabledReason?: string;
  onShowRaw?: (at: RawTarget) => void;
  children: ReactNode;
}) {
  return (
    <DraftHarness {...props}>
      {(d) => (
        <ConfigFormScope
          {...d}
          readOnly={readOnly}
          disabledReason={disabledReason}
          onShowRaw={onShowRaw}
        >
          {children}
        </ConfigFormScope>
      )}
    </DraftHarness>
  );
}
