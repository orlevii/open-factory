import { CONFIG_LIMITS, type LayerSource, type McpViewValue } from "@open-factory/shared";
import { Plus, X } from "lucide-react";
import {
  memo,
  type ReactNode,
  type TransitionEvent,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { IssueIcon } from "@/components/code-editor/issue-list";
import { FieldNote, noteDescribedBy } from "@/components/field-note";
import { Button } from "@/components/ui/button";
import { arrive, useArrivalTint } from "@/lib/use-arrival";
import { cn } from "@/lib/utils";
import {
  FromKits,
  type KitWinner,
  type LayerValue,
  SectionTotals,
  useKitGroup,
} from "./capability-groups";
import { CapabilityRow, KitRowMenu, SourceLabel } from "./capability-row";
import type { RowNote } from "./config-list";
import { FIELD_PATHS } from "./fields";
import { secretEnvNames } from "./insert-secret";
import { McpDialog } from "./mcp-dialog";
import {
  fromDraft,
  isFormShaped,
  type ServerDraft,
  serverExecutable,
  serverKind,
  serverSummary,
  toDraft,
} from "./mcp-entry";
import { CONFIG_COPY, CONFIG_FIELD_MSG } from "./messages";
import { OverrideDisclosure } from "./override-disclosure";
import { entryFor, placeNotes, withRest } from "./row-notes";
import { useConfigScope, useFieldNote } from "./scope";
import { Section, WrongType } from "./section";
import { isRec, readAt } from "./tolerant";

const PATH = FIELD_PATHS.mcp;

/** What a row may show of a server: its name, kind and summary. Built once per entry; never a value. */
type RowView = {
  name: string;
  kind?: string;
  summary?: string;
  /** A command server runs code; `executable` is its safe-to-show program, absent when it might hold a secret. */
  runsCode?: boolean;
  executable?: string;
  editable: boolean;
};

function view(name: string, entry: unknown): RowView {
  if (!isFormShaped(entry)) return { name, editable: false };
  return {
    name,
    kind: serverKind(entry) === "url" ? CONFIG_COPY.kindUrl : CONFIG_COPY.kindCommand,
    summary: serverSummary(entry),
    runsCode: serverKind(entry) === "command",
    executable: serverExecutable(entry),
    editable: true,
  };
}

const servers = (r: unknown): [string, unknown][] => (isRec(r) ? Object.entries(r) : []);

const OWN: LayerSource = { kind: "own" };

/** A view summary as an mcp.json entry: what it runs or where it connects, its env names with empty values to fill. */
function entryOf(v: McpViewValue): Record<string, unknown> {
  return {
    ...(v.type === undefined ? {} : { type: v.type }),
    ...(v.command === undefined ? {} : { command: v.command }),
    ...(v.args === undefined ? {} : { args: v.args }),
    ...(v.url === undefined ? {} : { url: v.url }),
    ...(v.envNames.length > 0 ? { env: Object.fromEntries(v.envNames.map((n) => [n, ""])) } : {}),
  };
}

/** A layer's server in the collision disclosure: its row summary ("npx · 2 args", or the URL's host). */
const mcpLine = (v: McpViewValue): ReactNode => serverSummary(entryOf(v));

const overridesOf = (
  name: string,
  source: LayerSource,
  sourceLabel: ReactNode,
  overridden: readonly LayerValue<McpViewValue>[],
  ownGroup: string,
) => (
  <OverrideDisclosure
    subject={name}
    source={source}
    sourceLabel={sourceLabel}
    ownGroup={ownGroup}
    overridden={overridden.map((o) => ({ source: o.source, value: mcpLine(o.value) }))}
  />
);

/**
 * Which dialog is open: a server of this group by name, or a new one. `open` goes false while the dialog leaves, so
 * its content stays for the exit; `initial` is the kept draft for that server, or its stored entry.
 */
type Editing = { name: string | null; seq: number; open: boolean; initial: ServerDraft } | null;
/** Where focus goes when the dialog has closed: the row (tinted when a change was applied), else the Add button. */
type Landing = { name: string | null; tint: boolean };

/**
 * Spec §13.3: this agent's own servers (mcp.json) first, edited here; then, read-only, the servers a kit adds that this
 * agent doesn't define, each with its source and what it overrides.
 */
export function McpSection() {
  return <McpField />;
}

function McpField() {
  const s = useConfigScope();
  const note = useFieldNote("mcp");
  const { update } = s.actions;
  const { readOnly } = s.meta;
  const [editing, setEditing] = useState<Editing>(null);
  // A dismissed dialog keeps its draft, per server (a new one under ""), for as long as the form lives.
  const drafts = useRef(new Map<string, ServerDraft>());
  const landing = useRef<Landing | null>(null);
  const seq = useRef(0);
  const groupId = useId();
  const reasonId = useId();
  const ownListEl = useRef<HTMLUListElement>(null);
  const addEl = useRef<HTMLButtonElement>(null);
  const { arrival, start, onArrivedEnd } = useArrivalTint();
  const [arrivedName, setArrivedName] = useState<string>();

  const own = readAt(s.state.doc, PATH);
  const ownRec = own.ok && (own.value === undefined || isRec(own.value)) ? own.value : null;
  const ownEntries = useMemo(() => servers(ownRec), [ownRec]);
  const ownViews = useMemo(() => ownEntries.map(([n, e]) => view(n, e)), [ownEntries]);
  const ownNames = useMemo(() => new Set(ownEntries.map(([n]) => n)), [ownEntries]);
  const group = useKitGroup("mcpServers", ownNames);
  const { ownGroup } = s.meta;

  // Insert secret offers this file's secret-backed env names (`${GH_TOKEN}`), never secret keys.
  const ownSecrets = readAt(s.state.doc, FIELD_PATHS.envSecrets);
  const ownSecretsMap = ownSecrets.ok ? ownSecrets.value : undefined;
  const secretNames = useMemo(() => secretEnvNames(ownSecretsMap), [ownSecretsMap]);

  const items = s.state.byField.get("mcp")?.items;
  // Issue paths run below the server name (`gh.env.T`), and a name may hold dots (`ctx.io`): each goes to the longest
  // server name it starts with. One with no row goes to the field's note (review I1).
  const { rows: rowNotes, rest } = useMemo(() => {
    const names = [...ownNames].sort((a, b) => b.length - a.length);
    return placeNotes(items, (k) => entryFor(k, names));
  }, [items, ownNames]);
  const shown = withRest(note, rest);

  const ownEntriesRef = useRef(ownEntries);
  useLayoutEffect(() => {
    ownEntriesRef.current = ownEntries;
  });
  const open = useCallback((name: string | null) => {
    const source = name === null ? undefined : ownEntriesRef.current.find(([n]) => n === name)?.[1];
    seq.current += 1;
    setEditing({
      name,
      seq: seq.current,
      open: true,
      initial:
        drafts.current.get(name ?? "") ?? toDraft(name ?? "", isRec(source) ? source : undefined),
    });
  }, []);

  const openEdit = useCallback((name: string) => open(name), [open]);
  // "Override in this agent": a new own server prefilled from the kit's (its env values are never sent here, so their
  // names come empty to fill); Apply adds it.
  const overrideKit = (e: KitWinner<McpViewValue>) => {
    seq.current += 1;
    setEditing({
      name: null,
      seq: seq.current,
      open: true,
      initial: toDraft(e.key, entryOf(e.value)),
    });
    return null;
  };

  const remove = useCallback(
    (name: string, index: number) => {
      flushSync(() => {
        drafts.current.delete(name);
        update(PATH, (prev) => {
          if (!isRec(prev)) return prev;
          return Object.fromEntries(Object.entries(prev).filter(([k]) => k !== name));
        });
      });
      const rows = ownListEl.current?.children;
      const row = rows?.[index] ?? rows?.[index - 1];
      (row?.querySelector<HTMLElement>("button[data-remove]") ?? addEl.current)?.focus();
    },
    [update],
  );

  const closeDialog = () => setEditing((e) => (e ? { ...e, open: false } : e));

  const apply = (d: ServerDraft, original: string | null) => {
    const name = d.name.trim();
    const entry = fromDraft(d);
    update(PATH, (prev) => {
      const entries = isRec(prev) ? Object.entries(prev) : [];
      // A rename keeps the server's place; a new one goes last.
      const at = original === null ? -1 : entries.findIndex(([k]) => k === original);
      const kept = entries.filter(([k]) => k !== name || k === original);
      if (at < 0) return Object.fromEntries([...kept, [name, entry]]);
      return Object.fromEntries(kept.map(([k, v]) => (k === original ? [name, entry] : [k, v])));
    });
    drafts.current.delete(original ?? "");
    landing.current = { name, tint: true };
    closeDialog();
  };

  const dismiss = (d: ServerDraft) => {
    if (!editing) return;
    drafts.current.set(editing.name ?? "", d);
    landing.current = { name: editing.name, tint: false };
    closeDialog();
  };

  const land = (e: Event) => {
    e.preventDefault();
    const at = landing.current;
    landing.current = null;
    const row =
      at?.name != null
        ? ownListEl.current?.querySelector<HTMLElement>(`[data-mcp-row="${CSS.escape(at.name)}"]`)
        : null;
    if (!row) return addEl.current?.focus();
    arrive(row);
    if (at?.tint) {
      setArrivedName(at.name ?? undefined);
      start();
    }
  };

  if (ownRec === null)
    return (
      <Section id="mcp" title="MCP servers">
        <WrongType field="mcp" label="MCP servers" />
      </Section>
    );

  const atLimit = ownEntries.length >= CONFIG_LIMITS.mcpServers;
  // At the limit Add stays focusable and says why, beside it.
  const addServer = readOnly ? null : (
    <span className="flex items-center gap-2">
      {atLimit ? (
        <span id={reasonId} className="text-[0.8125rem] text-muted-foreground">
          {CONFIG_FIELD_MSG.tooManyServers}
        </span>
      ) : null}
      <Button
        ref={addEl}
        type="button"
        variant="ghost"
        size="sm"
        aria-disabled={atLimit || undefined}
        aria-describedby={atLimit ? reasonId : undefined}
        aria-haspopup="dialog"
        onClick={() => !atLimit && open(null)}
      >
        <Plus aria-hidden="true" />
        {CONFIG_COPY.addServer}
      </Button>
    </span>
  );

  const taken = new Set(ownNames);
  if (editing?.name != null) taken.delete(editing.name);

  const ownList = (
    <ul ref={ownListEl} aria-labelledby={`${groupId}-own`} className="grid gap-1">
      {ownViews.map((v, i) => (
        <li
          key={v.name}
          data-mcp-row={v.name}
          tabIndex={-1}
          className="rounded-md outline-none" // ui-contract:allow programmatic focus target, not interactive
          {...(arrivedName === v.name && arrival
            ? {
                "data-arrived": arrival === "fading" ? "fading" : "",
                onTransitionEnd: (e: TransitionEvent<HTMLLIElement>) => {
                  if (e.target !== e.currentTarget || arrival !== "fading") return;
                  if (e.propertyName && e.propertyName !== "opacity") return;
                  onArrivedEnd();
                },
              }
            : {})}
        >
          <ServerRow
            view={v}
            index={i}
            note={rowNotes.get(v.name)}
            source={
              group?.upstream.get(v.name)
                ? overridesOf(
                    v.name,
                    OWN,
                    ownGroup.toLowerCase(),
                    group.upstream.get(v.name) ?? [],
                    ownGroup,
                  )
                : null
            }
            onEdit={readOnly || !v.editable ? undefined : openEdit}
            onRemove={readOnly ? undefined : remove}
          />
        </li>
      ))}
    </ul>
  );

  return (
    <Section
      id="mcp"
      title="MCP servers"
      totals={<SectionTotals own={ownViews.length} group={group} />}
    >
      <fieldset
        data-field=""
        className="grid min-w-0 gap-1.5"
        aria-describedby={noteDescribedBy("field-mcp", {
          error: shown.error,
          warning: shown.warning,
        })}
        aria-invalid={shown.error ? true : undefined}
      >
        <legend className="sr-only">MCP servers</legend>
        <div className="grid gap-1">
          <div className="flex min-h-7 items-center justify-between gap-2">
            <p id={`${groupId}-own`} className="text-[0.8125rem] text-muted-foreground">
              {s.meta.ownGroup} · {ownViews.length}
            </p>
            {addServer}
          </div>
          {ownList}
        </div>
        <FieldNote id="field-mcp" error={shown.error} warning={shown.warning} />
      </fieldset>
      {group ? (
        <FromKits entries={group.fromKits} pending={group.pending}>
          {(e) => (
            <CapabilityRow
              key={e.key}
              rowKey={e.key}
              line1={<ServerText view={view(e.key, entryOf(e.value))} />}
              line2={overridesOf(
                e.key,
                e.source,
                <SourceLabel source={e.source} param="mcp" subject={e.key} ownGroup={ownGroup} />,
                e.overridden,
                ownGroup,
              )}
              menu={
                <KitRowMenu
                  subject={e.key}
                  source={e.source}
                  param="mcp"
                  ownGroup={ownGroup}
                  onOverride={readOnly ? undefined : () => overrideKit(e)}
                />
              }
            />
          )}
        </FromKits>
      ) : null}
      {editing ? (
        <McpDialog
          key={editing.seq}
          open={editing.open}
          initial={editing.initial}
          original={editing.name}
          taken={taken}
          secretEnvNames={secretNames}
          onApply={apply}
          onDismiss={dismiss}
          onCloseAutoFocus={land}
        />
      ) : null}
    </Section>
  );
}

/**
 * One server: line 1 is the name (a button that opens its dialog, when editable; wrapping) and the kind, line 2 the muted summary. The args, the full URL, the
 * headers and env values are never shown here: tokens hide in them.
 */
const ServerRow = memo(function ServerRow({
  view: v,
  index = 0,
  note,
  source,
  onEdit,
  onRemove,
}: {
  view: RowView;
  index?: number;
  note?: RowNote;
  /** Line 2 when this server overrides a kit's. */
  source?: ReactNode;
  onEdit?: (name: string) => void;
  onRemove?: (name: string, index: number) => void;
}) {
  const noteId = useId();
  return (
    <div className="flex min-h-8 items-start gap-2 rounded-md px-2 pointer-coarse:min-h-10">
      <div className="min-w-0 flex-1 py-1.5">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          {onEdit ? (
            <button
              type="button"
              data-edit={v.name}
              aria-haspopup="dialog"
              aria-describedby={note ? noteId : undefined}
              className="-mx-1 min-w-0 rounded-sm px-1 text-left font-mono text-[0.8125rem] underline-offset-4 [overflow-wrap:anywhere] hover:underline"
              onClick={() => onEdit(v.name)}
            >
              {v.name}
            </button>
          ) : (
            <span className="min-w-0 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
              {v.name}
            </span>
          )}
          {v.kind ? <span className="text-[0.8125rem] text-muted-foreground">{v.kind}</span> : null}
        </p>
        <ServerDetails view={v} />
        {source}
        {note ? (
          <p
            id={noteId}
            className={cn(
              "flex items-start gap-1.5 pt-1 text-[0.8125rem]",
              note.severity === "error" ? "text-destructive" : "text-foreground",
            )}
          >
            <IssueIcon severity={note.severity} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{note.message}</span>
          </p>
        ) : null}
      </div>
      {onRemove ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="mt-0.5 shrink-0"
          data-remove=""
          aria-label={`Remove ${v.name}`}
          aria-describedby={note ? noteId : undefined}
          onClick={() => onRemove(v.name, index)}
        >
          <X aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
});

/** A server's summary line and, for a command, "Runs code" and its program in full (spec §13.0 "MCP server rows"). */
function ServerDetails({ view: v }: { view: RowView }) {
  return (
    <>
      {v.summary ? (
        <p className="text-[0.8125rem] text-muted-foreground [overflow-wrap:anywhere]">
          {v.summary}
        </p>
      ) : (
        <p className="text-[0.8125rem] text-muted-foreground">{CONFIG_FIELD_MSG.editInRaw}</p>
      )}
      {v.runsCode ? (
        <p className="text-[0.8125rem] text-muted-foreground">
          <span className="text-xs">{CONFIG_COPY.runsCode}</span>
          {v.executable ? (
            <>
              {" "}
              <bdi className="font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">
                {v.executable}
              </bdi>
            </>
          ) : null}
        </p>
      ) : null}
    </>
  );
}

/** A kit's server, read-only: line 1 of its row is the name and kind, then the summary and "Runs code". */
function ServerText({ view: v }: { view: RowView }) {
  return (
    <>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="min-w-0 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
          {v.name}
        </span>
        {v.kind ? <span className="text-[0.8125rem] text-muted-foreground">{v.kind}</span> : null}
      </p>
      <ServerDetails view={v} />
    </>
  );
}
