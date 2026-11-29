import type { TemplateIssue } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { memo, type ReactNode, useId, useMemo } from "react";
import { CodeText } from "@/components/code-text";
import { Button } from "@/components/ui/button";
import { factorySettingsQueryOptions } from "@/features/settings/api";
import { IssueIcon, sortIssues } from "@/components/code-editor/issue-list";
import { EffortField } from "./effort-field";
import { EnvironmentSection } from "./environment-section";
import { McpSection } from "./mcp-section";
import { CONFIG_COPY } from "./messages";
import { ModelField } from "./model-field";
import { NumberField } from "./number-field";
import { PermissionsSection } from "./permissions-section";
import { PersonaSection } from "./persona-section";
import { ProjectsSection } from "./projects-section";
import { RunSettingsSection } from "./run-settings-section";
import { RuntimeSection } from "./runtime-section";
import { type ConfigFormProps, ConfigFormScope, issueOwner, type RawTarget } from "./scope";
import { Section } from "./section";
import { SkillsSection } from "./skills-section";
import { SpawningSection } from "./spawning-section";

export type { ConfigFormProps, RawTarget } from "./scope";

/**
 * The provider and the issues no field owns, listed once at the top with a way into the file's raw tab. Every field
 * owns its issues by file and path (the scope maps them), so each issue shows somewhere.
 */
function FormShell({ children, ...props }: ConfigFormProps & { children: ReactNode }) {
  const { issues } = props.state;
  const unmapped = useMemo(
    () => sortIssues(issues.filter((i) => issueOwner(i) === null)),
    [issues],
  );
  return (
    <ConfigFormScope {...props}>
      {unmapped.length > 0 ? <IssuesBlock issues={unmapped} onShowRaw={props.onShowRaw} /> : null}
      {children}
    </ConfigFormScope>
  );
}

/**
 * An agent's Configuration form (spec §13.3): Run settings, its capability sections (each "This agent" only in PR 1),
 * then permissions, persona and spawning, over the draft of its config files (`useAgentConfigDraft`), shared with the
 * raw tabs. Every edit is a draft change.
 */
export function AgentConfigForm(props: ConfigFormProps) {
  return (
    <FormShell {...props}>
      <RunSettingsSection />
      <EnvironmentSection />
      <McpSection />
      <SkillsSection />
      <ProjectsSection />
      <PermissionsSection />
      <PersonaSection />
      <SpawningSection />
    </FormShell>
  );
}

/**
 * A template's Configuration form (spec §12.2): where its agents run and their model (nothing is inherited, so unset
 * reads "Claude Code default"), then the same sections as an agent's (env lives in template.yaml), and the warm
 * window. The template's own `skills/` folders are its bundled skills (`state.bundledSkills`).
 */
export function TemplateConfigForm(props: ConfigFormProps) {
  return (
    <FormShell {...props}>
      <RuntimeSection />
      <Section title="Model">
        <ModelField unsetLabel={CONFIG_COPY.claudeCodeDefault} />
        <EffortField unsetLabel={CONFIG_COPY.claudeCodeDefault} />
      </Section>
      <SkillsSection />
      <McpSection />
      <EnvironmentSection />
      <BehaviorSection />
    </FormShell>
  );
}

/** The warm window: empty uses the factory default, which the placeholder shows. */
function BehaviorSection() {
  const fallback = useQuery(factorySettingsQueryOptions).data?.warmWindowMinutes;
  return (
    <Section title="Behavior">
      <NumberField
        field="warmWindow"
        label="Warm window"
        help={CONFIG_COPY.warmWindowHelp}
        fallback={fallback}
      />
    </Section>
  );
}

const IssuesBlock = memo(function IssuesBlock({
  issues,
  onShowRaw,
}: {
  issues: readonly TemplateIssue[];
  onShowRaw?: (at: RawTarget) => void;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="grid gap-2 rounded-lg border border-border bg-card p-3"
    >
      <h2 id={id} className="text-[0.8125rem] font-medium">
        {CONFIG_COPY.issuesHeading}
      </h2>
      <ul className="grid gap-1.5">
        {issues.map((i, n) => {
          const msgId = `${id}-${n}`;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a list that is replaced as a whole
            <li key={n} className="flex items-start gap-2 text-sm leading-5">
              <IssueIcon severity={i.severity} />
              <span id={msgId} className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="sr-only">{i.severity === "error" ? "Error: " : "Warning: "}</span>
                <CodeText text={i.message} />
                {i.path ? (
                  <span className="ml-1.5 font-mono text-[0.8125rem] text-muted-foreground">
                    {i.path}
                  </span>
                ) : null}
              </span>
              {onShowRaw ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-describedby={msgId}
                  onClick={() =>
                    onShowRaw({
                      file: i.file,
                      ...(i.path !== undefined ? { path: i.path } : {}),
                      ...(i.line !== undefined ? { line: i.line } : {}),
                    })
                  }
                >
                  {CONFIG_COPY.showInRaw}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
});
