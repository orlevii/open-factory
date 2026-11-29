import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import type { ComboOption } from "@/components/ui/combobox";
import { projectsQueryOptions } from "@/features/settings/api";
import {
  FromKits,
  type KitWinner,
  SectionTotals,
  useKitGroup,
  useOwnSource,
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

const NONE: readonly string[] = [];
/** A project has no value beyond its name: an overridden layer's line is its source alone. */
const noValue = () => null;
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Two lines: the project's name (mono), then its host path, muted. */
const renderProject = (o: ComboOption) => (
  <span className="grid min-w-0">
    <span className="font-mono text-[0.8125rem] whitespace-normal [overflow-wrap:anywhere]">
      {o.label}
    </span>
    {o.keywords?.[0] ? (
      <span className="font-mono text-xs whitespace-normal text-muted-foreground [overflow-wrap:anywhere]">
        {o.keywords[0]}
      </span>
    ) : null}
  </span>
);

/**
 * Spec §13.3: the projects this agent is granted (agent.yaml `projects`), picked from the registered ones; then,
 * read-only, the projects a kit grants that this agent doesn't list. Names only.
 */
export function ProjectsSection() {
  const { state, meta, actions } = useConfigScope();
  const ownRead = readList(readAt(state.doc, FIELD_PATHS.projects));
  const ownItems = ownRead.ok ? ownRead.items : NONE;
  const ownKeys = useMemo(() => new Set(ownItems), [ownItems]);
  const kits = useKitGroup("projects", ownKeys);
  const source = useOwnSource(kits, noValue);
  const { update } = actions;
  const override = (e: KitWinner<true>) => {
    flushSync(() => update(FIELD_PATHS.projects, (prev) => [...asList(prev), e.key]));
    return document.querySelector<HTMLElement>(
      `[data-list="projects"] [data-row-value="${CSS.escape(e.key)}"]`,
    );
  };
  return (
    <Section
      id="projects"
      title="Projects"
      totals={<SectionTotals own={ownItems.length} group={kits} />}
    >
      <ListField
        field="projects"
        label="Projects"
        noun="project"
        group={meta.ownGroup}
        mono
        source={source}
        labelAction={(slot) => <ProjectPicker slot={slot} />}
      />
      {kits ? (
        <FromKits entries={kits.fromKits} pending={kits.pending}>
          {(e) => (
            <CapabilityRow
              key={e.key}
              rowKey={e.key}
              line1={<span className="font-mono text-[0.8125rem]">{e.key}</span>}
              line2={
                <OverrideDisclosure
                  subject={e.key}
                  source={e.source}
                  sourceLabel={
                    <SourceLabel
                      source={e.source}
                      param="project"
                      subject={e.key}
                      ownGroup={meta.ownGroup}
                    />
                  }
                  ownGroup={meta.ownGroup}
                  overridden={e.overridden.map((o) => ({ source: o.source, value: null }))}
                />
              }
              menu={
                <KitRowMenu
                  subject={e.key}
                  source={e.source}
                  param="project"
                  ownGroup={meta.ownGroup}
                  onOverride={meta.readOnly ? undefined : () => override(e)}
                />
              }
            />
          )}
        </FromKits>
      ) : null}
    </Section>
  );
}

function ProjectPicker({ slot }: { slot: AddSlot }) {
  const q = useQuery(projectsQueryOptions);
  const own = readList(readAt(useConfigScope().state.doc, FIELD_PATHS.projects));
  const picked = own.ok ? own.items : NONE;
  const options = useMemo(
    () =>
      (q.data ?? []).map(
        (p): ComboOption => ({ value: p.name, label: p.name, keywords: [p.hostPath] }),
      ),
    [q.data],
  );
  return (
    <PickAddMany
      slot={slot}
      label={CONFIG_COPY.addProject}
      options={options}
      emptyText={pickEmpty(q, "No projects yet.")}
      renderOption={renderProject}
      picked={picked}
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
          {CONFIG_COPY.addProject}
        </Button>
      }
    />
  );
}
