import type { templateSummarySchema } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import type { ComboOption } from "@/components/ui/combobox";
import { UntrustedProse } from "@/components/untrusted-text";
import { templatesQueryOptions } from "@/features/templates/api";
import type { AddSlot } from "./config-list";
import { FIELD_PATHS } from "./fields";
import { ListField } from "./list-field";
import { CONFIG_COPY, templateMissing } from "./messages";
import { PickAddMany, pickEmpty } from "./pick-add";
import { useConfigScope } from "./scope";
import { Section } from "./section";
import { readAt, readList } from "./tolerant";

type TemplateSummary = z.infer<typeof templateSummarySchema>;

const NONE: readonly string[] = [];
const NO_TEMPLATES: readonly TemplateSummary[] = [];

/** Two lines: the template's name (mono), then its description, muted. */
const renderTemplate = (o: ComboOption) => (
  <span className="grid min-w-0">
    <span className="font-mono text-[0.8125rem] whitespace-normal [overflow-wrap:anywhere]">
      {o.label}
    </span>
    {o.keywords?.[0] ? (
      <span className="text-xs whitespace-normal text-muted-foreground">
        <UntrustedProse text={o.keywords[0]} />
      </span>
    ) : null}
  </span>
);

/** The templates an agent may spawn: those without errors (spec §9: the names that exist and are valid). */
const validOf = (templates: readonly TemplateSummary[]) =>
  new Map(templates.filter((t) => t.errors === 0).map((t) => [t.name, t] as const));

/**
 * Spec §9, §13.3 "Spawning": agent.yaml `may_spawn`. Empty reads "Off" with "Allow templates…". A name that no
 * longer names a valid template is a red row, never removed by itself.
 */
export function SpawningSection() {
  const q = useQuery(templatesQueryOptions);
  const templates = q.data?.templates ?? NO_TEMPLATES;
  const valid = useMemo(() => validOf(templates), [templates]);
  // Only once a list is in (a failed refetch keeps the last one): a row isn't missing while it loads.
  const loaded = q.data !== undefined;
  const rowCheck = useCallback(
    (name: string) => (loaded && !valid.has(name) ? templateMissing(name) : undefined),
    [loaded, valid],
  );
  const format = useCallback(
    (name: string) => <TemplateRowText name={name} description={valid.get(name)?.description} />,
    [valid],
  );
  return (
    <Section title="Spawning">
      <ListField
        field="maySpawn"
        label="May spawn"
        noun="template"
        format={format}
        rowCheck={rowCheck}
        empty={
          <p className="px-2 py-1.5 text-sm text-muted-foreground">{CONFIG_COPY.spawningOff}</p>
        }
        labelAction={(slot) => (
          <SpawnPicker slot={slot} valid={valid} isPending={q.isPending} isError={q.isError} />
        )}
      />
    </Section>
  );
}

function TemplateRowText({ name, description }: { name: string; description?: string }) {
  return (
    <span className="grid">
      <span className="font-mono text-[0.8125rem] [overflow-wrap:anywhere]">{name}</span>
      {description ? (
        <span className="text-[0.8125rem] text-muted-foreground">
          <UntrustedProse text={description} />
        </span>
      ) : null}
    </span>
  );
}

function SpawnPicker({
  slot,
  valid,
  isPending,
  isError,
}: {
  slot: AddSlot;
  valid: ReadonlyMap<string, TemplateSummary>;
  isPending: boolean;
  isError: boolean;
}) {
  const own = readList(readAt(useConfigScope().state.doc, FIELD_PATHS.maySpawn));
  const picked = own.ok ? own.items : NONE;
  const options = useMemo(
    () =>
      [...valid.values()].map(
        (t): ComboOption => ({
          value: t.name,
          label: t.name,
          keywords: [t.description ?? "", ...(t.displayName ? [t.displayName] : [])],
        }),
      ),
    [valid],
  );
  const label = picked.length === 0 ? CONFIG_COPY.allowTemplates : CONFIG_COPY.addTemplate;
  return (
    <PickAddMany
      slot={slot}
      label={label}
      options={options}
      emptyText={pickEmpty({ isPending, isError }, "No templates to allow.")}
      renderOption={renderTemplate}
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
          {label}
        </Button>
      }
    />
  );
}
