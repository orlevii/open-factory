import type { KitSummary } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, Ellipsis, Lock, Plus } from "lucide-react";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { IssueIcon } from "@/components/code-editor/issue-list";
import { FieldNote, noteDescribedBy } from "@/components/field-note";
import {
  AdaptiveMenu,
  AdaptiveMenuContent,
  AdaptiveMenuItem,
  AdaptiveMenuSeparator,
  AdaptiveMenuTrigger,
} from "@/components/ui/adaptive-menu";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { UntrustedProse } from "@/components/untrusted-text";
import { kitsQueryOptions } from "@/features/kits/api";
import { cn } from "@/lib/utils";
import type { RowNote } from "./config-list";
import { FIELD_PATHS } from "./fields";
import { KITS_COPY, kitPlace } from "./messages";
import { pickEmpty } from "./pick-add";
import { placeNotes, withRest } from "./row-notes";
import { useConfigScope, useFieldNote } from "./scope";
import { Section, WrongType } from "./section";
import { readAt, readList } from "./tolerant";

const PATH = FIELD_PATHS.kits;
const FIELD_ID = "field-kits";
const INDEX = /^\d+$/;
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const NO_OPTIONS: ComboOption[] = [];
/** Carried kits stay listed (disabled, "Added"), so the Combobox's own opening snapshot is always empty. */
const NONE_ADDED = new Set<string>();

/** On coarse pointers the row's icon buttons are visible 40px boxes 4px apart, so their hit areas never overlap. */
const ICON_GROUP =
  "flex shrink-0 items-center pointer-coarse:gap-1 pointer-coarse:[&_[data-size^=icon]]:size-10";
const ROW =
  "flex min-h-10 items-center gap-2 rounded-md px-2 outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px]";
const NUMBER = "w-5 shrink-0 text-right text-[0.8125rem] tabular-nums text-muted-foreground";
const NAME = "min-w-0 flex-1 py-1.5 font-mono text-[0.8125rem] [overflow-wrap:anywhere]";

type Direction = "up" | "down";

/**
 * Spec §13.3: the kits this config carries, as a numbered ordered list with no drag. `default` is row 1, locked; every
 * other row moves up or down (buttons and its ⋯ menu) and can be removed. A move is a draft change to `kits:`, applied
 * at once with no animation; focus stays on the moved row and its new place is announced. A kit that no longer exists
 * (or doesn't load) is a crimson row whose only action is Remove.
 */
export function KitsSection() {
  const s = useConfigScope();
  const { update } = s.actions;
  const { readOnly } = s.meta;
  const own = readList(readAt(s.state.doc, PATH));
  const kits = own.ok ? own.items : null;
  const list = useQuery(kitsQueryOptions);
  const listed = useMemo(
    () => (list.data ? new Set(list.data.kits.map((k) => k.name)) : null),
    [list.data],
  );
  const view = s.state.capabilities;
  const missing = useMemo(() => {
    const m = new Set<string>();
    for (const k of view?.kits ?? []) if (k.missing) m.add(k.name);
    for (const k of kits ?? []) if (listed && !listed.has(k)) m.add(k);
    return m;
  }, [view, kits, listed]);
  const [said, setSaid] = useState("");
  const rows = useRef(new Map<string, HTMLLIElement>());
  const register = useCallback((name: string, el: HTMLLIElement | null) => {
    if (el) rows.current.set(name, el);
    else rows.current.delete(name);
  }, []);

  // Read at event time: a row's handlers stay stable while the list changes around it.
  const kitsNow = useRef(kits);
  kitsNow.current = kits;

  const move = useCallback(
    (name: string, dir: Direction, focus: boolean) => {
      const now = kitsNow.current ?? [];
      const from = now.indexOf(name);
      const to = dir === "up" ? from - 1 : from + 1;
      if (from < 0 || to < 0 || to >= now.length) return;
      flushSync(() =>
        update(PATH, (prev) => {
          const next = [...asList(prev)];
          const [item] = next.splice(from, 1);
          next.splice(to, 0, item);
          return next;
        }),
      );
      // `default` is row 1, so the kit at index `to` is row `to + 2`.
      setSaid(kitPlace(name, to + 2, now.length + 1));
      if (!focus) return;
      // The same button in the row's new place; at an end (now disabled), its other move.
      const row = rows.current.get(name);
      const same = row?.querySelector<HTMLButtonElement>(`[data-move=${dir}]`);
      const other = row?.querySelector<HTMLButtonElement>(
        `[data-move=${dir === "up" ? "down" : "up"}]`,
      );
      (same && !same.disabled ? same : other)?.focus();
    },
    [update],
  );

  const remove = useCallback(
    (name: string) => {
      const now = kitsNow.current ?? [];
      const at = now.indexOf(name);
      if (at < 0) return;
      flushSync(() => update(PATH, (prev) => asList(prev).filter((_, i) => i !== at)));
      setSaid(KITS_COPY.removed(name));
      // The row (and a menu inside it) is gone: focus the next row's first action, the previous one's, or Add. After
      // the menu's own focus return, which runs once it unmounts.
      const next = now[at + 1] ?? now[at - 1];
      setTimeout(() => {
        const row = next ? rows.current.get(next) : undefined;
        const target =
          row?.querySelector<HTMLElement>("button:not(:disabled)") ??
          document.getElementById(FIELD_ID);
        target?.focus();
      }, 0);
    },
    [update],
  );

  const note = useFieldNote("kits");
  const items = s.state.byField.get("kits")?.items;
  const { rowNotes, rest } = useMemo(() => {
    const count = kits?.length ?? 0;
    const { rows: m, rest } = placeNotes(items, (k) =>
      INDEX.test(k) && Number(k) < count ? Number(k) : undefined,
    );
    return { rowNotes: m, rest };
  }, [items, kits]);
  const shown = withRest(note, rest);

  if (!kits)
    return (
      <Section id="kits" title={KITS_COPY.title}>
        <WrongType field="kits" label={KITS_COPY.title} />
      </Section>
    );

  const movable = kits.length;
  const describedBy = noteDescribedBy(FIELD_ID, shown);
  return (
    <Section
      id="kits"
      title={KITS_COPY.title}
      action={
        readOnly ? null : (
          <KitPicker
            kits={kits}
            data={list.data?.kits}
            isPending={list.isPending}
            isError={list.isError && !list.data}
            describedBy={describedBy}
            invalid={Boolean(shown.error)}
            onAdd={(name) =>
              update(PATH, (prev) => (asList(prev).includes(name) ? prev : [...asList(prev), name]))
            }
            announce={setSaid}
          />
        )
      }
    >
      <div className="grid gap-1.5">
        <p className="text-[0.8125rem] text-muted-foreground">{KITS_COPY.help}</p>
        <ol aria-label={KITS_COPY.title} aria-describedby={describedBy} className="grid">
          <li className={ROW}>
            <span className={NUMBER}>1</span>
            <Lock aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            <span className={NAME}>default</span>
            <span className="shrink-0 py-1.5 text-[0.8125rem] text-muted-foreground">
              {KITS_COPY.alwaysFirst}
            </span>
          </li>
          {kits.map((name, i) => (
            <KitRow
              // A name is listed once (the schema refuses a repeat); a hand-edited repeat still gets its own row.
              key={kits.indexOf(name) === i ? name : `${name}#${i}`}
              name={name}
              index={i}
              count={movable}
              missing={missing.has(name)}
              note={rowNotes.get(i)}
              readOnly={readOnly}
              register={register}
              onMove={move}
              onRemove={remove}
            />
          ))}
        </ol>
        <FieldNote id={FIELD_ID} error={shown.error} warning={shown.warning} />
        <span role="status" className="sr-only">
          {said}
        </span>
      </div>
    </Section>
  );
}

const KitRow = memo(function KitRow({
  name,
  index,
  count,
  missing,
  note,
  readOnly,
  register,
  onMove,
  onRemove,
}: {
  name: string;
  index: number;
  count: number;
  missing: boolean;
  note: RowNote | undefined;
  readOnly: boolean;
  register: (name: string, el: HTMLLIElement | null) => void;
  onMove: (name: string, dir: Direction, focus: boolean) => void;
  onRemove: (name: string) => void;
}) {
  const first = index === 0;
  const last = index === count - 1;
  return (
    <li
      ref={(el) => {
        register(name, el);
        return () => register(name, null);
      }}
      data-kit={name}
      tabIndex={-1}
      className="grid"
    >
      <div className={ROW}>
        <span className={NUMBER}>{index + 2}</span>
        <span className={cn(NAME, "pl-5.5")}>{name}</span>
        {missing ? (
          <span className="flex shrink-0 items-center gap-1.5 text-[0.8125rem] text-destructive">
            <IssueIcon severity="error" />
            <span className="text-destructive">{KITS_COPY.missing}</span>
            {readOnly ? null : (
              <>
                <span aria-hidden="true">·</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  aria-label={`${KITS_COPY.remove} ${name}`}
                  onClick={() => onRemove(name)}
                >
                  {KITS_COPY.remove}
                </Button>
              </>
            )}
          </span>
        ) : readOnly ? null : (
          <div className={ICON_GROUP}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-move="up"
              aria-label={`Move ${name} up`}
              disabled={first}
              onClick={() => onMove(name, "up", true)}
            >
              <ArrowUp aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-move="down"
              aria-label={`Move ${name} down`}
              disabled={last}
              onClick={() => onMove(name, "down", true)}
            >
              <ArrowDown aria-hidden="true" />
            </Button>
            <AdaptiveMenu title={name}>
              <AdaptiveMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Actions for ${name}`}
                >
                  <Ellipsis aria-hidden="true" />
                </Button>
              </AdaptiveMenuTrigger>
              <AdaptiveMenuContent align="end">
                <AdaptiveMenuItem disabled={first} onSelect={() => onMove(name, "up", false)}>
                  {KITS_COPY.moveUp}
                </AdaptiveMenuItem>
                <AdaptiveMenuItem disabled={last} onSelect={() => onMove(name, "down", false)}>
                  {KITS_COPY.moveDown}
                </AdaptiveMenuItem>
                <AdaptiveMenuSeparator />
                <AdaptiveMenuItem variant="destructive" onSelect={() => onRemove(name)}>
                  {KITS_COPY.remove}
                </AdaptiveMenuItem>
              </AdaptiveMenuContent>
            </AdaptiveMenu>
          </div>
        )}
      </div>
      {note ? (
        <p
          className={cn(
            "flex items-start gap-1.5 pb-1 pl-9.5 text-[0.8125rem]",
            note.severity === "error" ? "text-destructive" : "text-foreground",
          )}
        >
          <IssueIcon severity={note.severity} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{note.message}</span>
        </p>
      ) : null}
    </li>
  );
});

/** Two lines: the name (mono), then the description, muted; a carried kit says "Added". */
const renderKit = (o: ComboOption) => (
  <span className="flex min-w-0 items-center gap-2">
    <span className="grid min-w-0 flex-1">
      <span className="font-mono text-[0.8125rem] whitespace-normal [overflow-wrap:anywhere]">
        {o.label}
      </span>
      {o.keywords?.[0] ? (
        <span className="truncate text-xs text-muted-foreground">
          <UntrustedProse text={o.keywords[0]} />
        </span>
      ) : null}
    </span>
    {o.disabled ? (
      <span className="shrink-0 text-xs text-muted-foreground">{KITS_COPY.added}</span>
    ) : null}
  </span>
);

/**
 * Add (spec §13.3): the Multi-pick Combobox over every kit but `default`. Kits already carried stay listed, disabled
 * and marked Added; the footer says `default` is always included. With no kits besides `default`, a link to Kits.
 */
export function KitPicker({
  kits,
  data,
  isPending,
  isError,
  describedBy,
  invalid,
  onAdd,
  announce,
}: {
  kits: readonly string[];
  data: KitSummary[] | undefined;
  isPending: boolean;
  isError: boolean;
  describedBy: string | undefined;
  invalid: boolean;
  onAdd: (name: string) => void;
  announce: (text: string) => void;
}) {
  const carriedKey = kits.join("\0");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `carriedKey` is the primitive form of `kits`
  const options = useMemo((): ComboOption[] => {
    const carried = new Set(kits);
    return (data ?? [])
      .filter((k) => k.name !== "default")
      .map((k) => ({
        value: k.name,
        label: k.name,
        keywords: [k.description],
        ...(carried.has(k.name) ? { disabled: true } : {}),
      }));
  }, [data, carriedKey]);
  const multiple = useMemo(() => ({ added: NONE_ADDED, announce }), [announce]);

  if (data && options.length === 0)
    return (
      <Button variant="ghost" inForm asChild>
        <Link to="/kits" id={FIELD_ID}>
          <Plus aria-hidden="true" data-icon="inline-start" />
          {KITS_COPY.createKit}
        </Link>
      </Button>
    );
  return (
    <Combobox
      value=""
      onValueChange={onAdd}
      options={isError || !data ? NO_OPTIONS : options}
      emptyText={pickEmpty({ isPending, isError }, "")}
      aria-label={KITS_COPY.add}
      renderOption={renderKit}
      footer={
        <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
          {KITS_COPY.defaultIncluded}
        </p>
      }
      multiple={multiple}
      onOpen={() => announce("")}
      trigger={
        <Button
          type="button"
          variant="ghost"
          inForm
          id={FIELD_ID}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
        >
          <Plus aria-hidden="true" data-icon="inline-start" />
          {KITS_COPY.add}
        </Button>
      }
    />
  );
}
