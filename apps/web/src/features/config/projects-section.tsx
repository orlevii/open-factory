import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import type { ComboOption } from "@/components/ui/combobox";
import { projectsQueryOptions } from "@/features/settings/api";
import type { AddSlot } from "./config-list";
import { FIELD_PATHS } from "./fields";
import { ListField } from "./list-field";
import { CONFIG_COPY } from "./messages";
import { PickAddMany, pickEmpty } from "./pick-add";
import { useConfigScope } from "./scope";
import { Section } from "./section";
import { readAt, readList } from "./tolerant";

const NONE: readonly string[] = [];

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

/** Spec §13.3: the projects this agent is granted (agent.yaml `projects`), one group, picked from the registered ones. */
export function ProjectsSection() {
  const group = useConfigScope().meta.ownGroup;
  return (
    <Section title="Projects">
      <ListField
        field="projects"
        label="Projects"
        noun="project"
        group={group}
        mono
        labelAction={(slot) => <ProjectPicker slot={slot} />}
      />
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
