import type { RowState as RowStateName, SkillGroupsResponse } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { memo, type ReactNode, useCallback, useMemo } from "react";
import { flushSync } from "react-dom";
import { MiddleTruncate } from "@/components/middle-truncate";
import { Button } from "@/components/ui/button";
import type { ComboOption } from "@/components/ui/combobox";
import { UntrustedProse } from "@/components/untrusted-text";
import { count, pinLabel, sourceLabel } from "@/features/skills/format";
import { LINK } from "@/features/skills/helpers";
import { RowState } from "@/features/skills/row-state";
import { LibrarySkillLink, SkillLink } from "@/features/skills/skill-link";
import { libraryQueryOptions } from "@/lib/library";
import {
  FromKits,
  type KitWinner,
  SectionTotals,
  useKitGroup,
  useOwnSource,
  type ValueOf,
} from "./capability-groups";
import { CapabilityRow, KitRowMenu, SourceLabel } from "./capability-row";
import type { AddSlot } from "./config-list";
import { FIELD_PATHS } from "./fields";
import { ListField } from "./list-field";
import { CONFIG_COPY } from "./messages";
import { OverrideDisclosure } from "./override-disclosure";
import { PickAddMany, pickEmpty } from "./pick-add";
import { useConfigScope } from "./scope";
import { Section } from "./section";
import { readAt, readList } from "./tolerant";

/** Two lines (spec §10.5): the name (mono, wraps), then the description, muted, one line. */
const renderSkill = (o: ComboOption) => (
  <span className="grid min-w-0">
    <span className="font-mono text-[0.8125rem] whitespace-normal [overflow-wrap:anywhere]">
      {o.label}
    </span>
    {o.keywords?.[0] ? (
      <span className="truncate text-xs text-muted-foreground">
        <UntrustedProse text={o.keywords[0]} />
      </span>
    ) : null}
  </span>
);

/** A group's heading: a source's path or repo is long, so it truncates in the middle. */
// A source's last segment is what tells sources apart: the head goes first, then the segment cuts from its start; a
// filter's match in the name stays in view whatever is cut around it.
const renderGroup = (group: string, match?: [number, number]) =>
  match ? <MiddleTruncate text={group} keep={match} /> : <MiddleTruncate text={group} keepEnd />;

const NO_SKILLS: readonly string[] = [];

type Where = { tag: string | undefined; state: RowStateName | undefined };

/** Name to where it comes from and its state, over every group a skill can be listed in. A usable entry wins a clash. */
function whereByName(data: SkillGroupsResponse | undefined): ReadonlyMap<string, Where> {
  const m = new Map<string, Where & { ok: boolean }>();
  for (const g of data?.groups ?? []) {
    if (g.kind === "profile" || g.kind === "kit") continue;
    const tag =
      g.kind === "host"
        ? "Host"
        : g.kind === "source"
          ? [g.source.kind === "github" ? "GitHub" : "Folder", pinLabel(g.source)]
              .filter(Boolean)
              .join(" · ")
          : undefined;
    for (const s of g.skills) {
      if (m.get(s.name)?.ok) continue;
      m.set(s.name, { tag, state: s.state === "ok" ? undefined : s.state, ok: s.state === "ok" });
    }
  }
  return m;
}

/** The names the Library offers (host and source groups), whatever their state. */
function libraryNames(data: SkillGroupsResponse | undefined): ReadonlySet<string> {
  const names = new Set<string>();
  for (const g of data?.groups ?? []) {
    if (g.kind !== "host" && g.kind !== "source") continue;
    for (const s of g.skills) names.add(s.name);
  }
  return names;
}

/**
 * The Library list is in the cache from the route's prefetch (R-B1), so the section never starts a fetch on mount; with
 * an empty cache it fetches once. Window focus and `library_changed` keep it current.
 */
const pickerQuery = { ...libraryQueryOptions, refetchOnMount: false } as const;

const NO_LIST: ReadonlyMap<string, Where> = new Map();

type SkillValue = ValueOf<"skills">;
/** A skill's source badge (spec §13.0): "Library" or "bundled". */
const skillBadge = (v: SkillValue): ReactNode =>
  v.kind === "bundled" ? CONFIG_COPY.bundled : CONFIG_COPY.library;
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Spec §13.3: this agent's own skills first: Library skills (agent.yaml `skills`, picked here) and the bundled
 * `config/skills/` folders, read-only (they are edited on the host). One namespace: a bundled name isn't offered. Then,
 * read-only, the skills a kit adds (Library or bundled in the kit) that this agent doesn't have.
 */
export function SkillsSection() {
  const { state, meta, actions } = useConfigScope();
  const bundled = state.bundledSkills;
  const ownRead = readList(readAt(state.doc, FIELD_PATHS.skills));
  const ownItems = ownRead.ok ? ownRead.items : NO_SKILLS;
  const ownKeys = useMemo(() => new Set([...bundled, ...ownItems]), [bundled, ownItems]);
  const group = useKitGroup("skills", ownKeys);
  const source = useOwnSource(group, skillBadge);
  const { update } = actions;
  // "Override in this agent": the Library skill of the same name, as this agent's own.
  const override = (e: KitWinner<SkillValue>) => {
    flushSync(() => update(FIELD_PATHS.skills, (prev) => [...asList(prev), e.key]));
    return document.querySelector<HTMLElement>(
      `[data-list="skills"] [data-row-value="${CSS.escape(e.key)}"]`,
    );
  };
  const q = useQuery(pickerQuery);
  const where = useMemo(() => (q.data ? whereByName(q.data) : NO_LIST), [q.data]);
  const library = useMemo(() => libraryNames(q.data), [q.data]);
  // Stable while the Library list is: the rows are memoised.
  const format = useCallback(
    (name: string) => <SkillRowText name={name} where={where.get(name)} />,
    [where],
  );
  return (
    <Section
      id="skills"
      title="Skills"
      totals={<SectionTotals own={ownItems.length + bundled.length} group={group} />}
    >
      <ListField
        field="skills"
        label="Skills"
        noun="skill"
        group={meta.ownGroup}
        mono
        lead={
          bundled.length > 0 ? (
            <BundledSkills names={bundled} source={source} group={meta.bundledGroup} />
          ) : null
        }
        leadCount={bundled.length}
        format={format}
        source={source}
        labelAction={(slot) => (
          <SkillPicker
            slot={slot}
            bundled={bundled}
            data={q.data}
            isPending={q.isPending}
            isError={q.isError}
          />
        )}
      />
      {group ? (
        <FromKits entries={group.fromKits} pending={group.pending}>
          {(e) => (
            <CapabilityRow
              key={e.key}
              rowKey={e.key}
              line1={
                <span className="flex flex-wrap items-baseline gap-x-3">
                  <span className="font-mono text-[0.8125rem]">
                    {e.value.kind === "library" ? (
                      <LibrarySkillLink name={e.key} className={LINK} isolate />
                    ) : e.source.kind === "kit" ? (
                      <SkillLink
                        group={`kit:${e.source.name}`}
                        name={e.key}
                        className={LINK}
                        isolate
                      >
                        {e.key}
                      </SkillLink>
                    ) : (
                      e.key
                    )}
                  </span>
                  <span className="text-[0.8125rem] text-muted-foreground">
                    {skillBadge(e.value)}
                  </span>
                </span>
              }
              line2={
                <OverrideDisclosure
                  subject={e.key}
                  source={e.source}
                  sourceLabel={
                    <SourceLabel
                      source={e.source}
                      param="skill"
                      subject={e.key}
                      ownGroup={meta.ownGroup}
                    />
                  }
                  ownGroup={meta.ownGroup}
                  overridden={e.overridden.map((o) => ({
                    source: o.source,
                    value: skillBadge(o.value),
                  }))}
                />
              }
              menu={
                <KitRowMenu
                  subject={e.key}
                  source={e.source}
                  param="skill"
                  ownGroup={meta.ownGroup}
                  // Spec §7: a later layer's Library skill overrides an earlier bundled one, so a kit's bundled skill is
                  // overridable when the Library has a skill of that name.
                  onOverride={
                    meta.readOnly || (e.value.kind !== "library" && !library.has(e.key))
                      ? undefined
                      : () => override(e)
                  }
                />
              }
            />
          )}
        </FromKits>
      ) : null}
    </Section>
  );
}

/** The bundled `skills/` folders: always loaded, edited on the host, never here. */
const BundledSkills = memo(function BundledSkills({
  names,
  source,
  group,
}: {
  names: readonly string[];
  source: (name: string) => ReactNode;
  /** The skill-page group of these folders (a profile's or kit's); none for an agent's, which has no page. */
  group: string | undefined;
}) {
  return (
    <ul aria-label="Bundled skills" className="grid">
      {names.map((n) => (
        <li
          key={n}
          data-row-value={n}
          tabIndex={-1}
          className="flex min-h-8 items-start gap-2 rounded-md px-2 outline-none pointer-coarse:min-h-10"
        >
          <span className="min-w-0 flex-1 py-1.5">
            <span className="flex items-start gap-2">
              <span className="min-w-0 flex-1 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
                {group ? (
                  <SkillLink group={group} name={n} isolate>
                    {n}
                  </SkillLink>
                ) : (
                  n
                )}
              </span>
              <span className="shrink-0 text-[0.8125rem] text-muted-foreground">
                {CONFIG_COPY.bundled}
              </span>
            </span>
            {source(n)}
          </span>
        </li>
      ))}
    </ul>
  );
});

/** A selected row (spec §13.0): the name, the "Library" badge, where it comes from and its pin, and any state. */
const SkillRowText = memo(function SkillRowText({
  name,
  where,
}: {
  name: string;
  where: Where | undefined;
}) {
  return (
    <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <span className="min-w-0 font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
        <LibrarySkillLink name={name} className={LINK} isolate />
      </span>
      {/* "Library · Host": the dot separates the two words, and the pair wraps as one. */}
      <span className="inline-flex gap-1.5 text-[0.8125rem] text-muted-foreground">
        <span>{CONFIG_COPY.library}</span>
        {where?.tag ? (
          <>
            <span aria-hidden="true">·</span>
            <span>{where.tag}</span>
          </>
        ) : null}
      </span>
      {where?.state ? <RowState state={where.state} /> : null}
    </span>
  );
});

const NO_OPTIONS: ComboOption[] = [];
const SKILL_NOUN = { one: "skill", many: "skills" };

/**
 * The skills a start can use and this agent doesn't bundle: hidden, unusable and missing ones are left out.
 * `leftOut` counts names, not entries: a name offered as usable from any group (the `whereByName` rule) isn't left out.
 */
function pickable(data: SkillGroupsResponse | undefined, local: ReadonlySet<string>) {
  const options: ComboOption[] = [];
  const usable = new Set<string>();
  const unusable = new Set<string>();
  for (const g of data?.groups ?? []) {
    if (g.kind === "profile" || g.kind === "kit" || g.kind === "unknown") continue;
    const group = g.kind === "host" ? "Host" : sourceLabel(g.source);
    for (const s of g.skills) {
      if (local.has(s.name)) continue;
      if (s.state !== "ok") unusable.add(s.name);
      else {
        usable.add(s.name);
        options.push({ value: s.name, label: s.name, keywords: [s.description], group });
      }
    }
  }
  const leftOut = [...unusable].filter((n) => !usable.has(n)).length;
  return { options, leftOut };
}

function SkillPicker({
  slot,
  bundled,
  data,
  isPending,
  isError,
}: {
  slot: AddSlot;
  bundled: readonly string[];
  data: SkillGroupsResponse | undefined;
  isPending: boolean;
  isError: boolean;
}) {
  const own = readList(readAt(useConfigScope().state.doc, FIELD_PATHS.skills));
  const picked = own.ok ? own.items : NO_SKILLS;
  // The bundled names are a primitive key too.
  const localKey = bundled.join("\0");
  const { options, leftOut } = useMemo(
    () => pickable(data, new Set(localKey ? localKey.split("\0") : [])),
    [data, localKey],
  );
  const emptyText =
    isError || isPending
      ? pickEmpty({ isPending, isError }, "")
      : options.length > 0
        ? CONFIG_COPY.allSkillsAdded
        : // Skills exist but none can be used here: the footer says so, and "No skills" would contradict it.
          leftOut === 0
          ? CONFIG_COPY.noSkills
          : "";
  return (
    <PickAddMany
      slot={slot}
      label="Add skill"
      options={isError || isPending ? NO_OPTIONS : options}
      emptyText={emptyText}
      renderOption={renderSkill}
      renderGroup={renderGroup}
      groupRows
      noun={SKILL_NOUN}
      picked={picked}
      footer={
        leftOut > 0 ? (
          <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
            {count(leftOut, "skill")} can't be used here: hidden or unusable.
          </p>
        ) : undefined
      }
      trigger={
        <Button
          type="button"
          variant="ghost"
          inForm
          id={slot.id}
          aria-describedby={slot.describedBy}
          aria-invalid={slot.invalid || undefined}
        >
          <Plus aria-hidden="true" data-icon="inline-start" />
          Add skill
        </Button>
      }
    />
  );
}
