import { useQuery } from "@tanstack/react-query";
import { FieldNote, type HelpLink, noteDescribedBy } from "@/components/field-note";
import { ReadOnlyLine } from "@/components/read-only-line";
import { Checkbox } from "@/components/ui/checkbox";
import { StaticValue } from "@/features/agents/identity";
import { agentDetailQueryOptions } from "@/features/session/api";
import { useViewerIsHuman } from "@/lib/session";
import { cn } from "@/lib/utils";
import { useBuiltIn } from "./chief-lock";
import { type DockerIssue, type DockerNote, dockerSectionState } from "./docker-section-state";
import { FIELD_PATHS } from "./fields";
import { DOCKER_SETTING_COPY as COPY } from "./messages";
import { useConfigScope, useFieldNote } from "./scope";
import { Section, WrongType } from "./section";
import { isRec, readAt, readString } from "./tolerant";

const DOCKER = ["yaml", "docker"] as const;
const DOCS_LINK: HelpLink = { href: COPY.docsUrl, label: COPY.docsLink };

/**
 * The Docker inside setting (T-11 spec §8.1): a checkbox "Docker inside" with its one note, humans only. A Chief of
 * Staff's own Config shows it as a built-in line, and a read-only page as text. Which control and note show is one
 * pure function (`dockerSectionState`) of the draft, the saved config, the host's Sysbox and the last start.
 */
export function DockerSection() {
  const human = useViewerIsHuman();
  const { asText } = useConfigScope().meta;
  const builtIn = useBuiltIn();
  if (!human) return null;
  return (
    <Section id="docker" title={COPY.title}>
      {builtIn ? <DockerLine /> : asText ? <DockerAsText /> : <DockerForm />}
    </Section>
  );
}

/** The setting as the draft holds it, and as saved; the runtime and Sysbox it depends on. */
function useDockerDraft() {
  const s = useConfigScope();
  const at = readAt(s.state.doc, DOCKER);
  const docker = at.ok && isRec(at.value) ? at.value : undefined;
  const saved = s.state.savedYaml?.docker;
  const runtime = readString(readAt(s.state.doc, FIELD_PATHS.runtime));
  return {
    bad: !at.ok || (at.value !== undefined && !isRec(at.value)),
    on: docker?.enabled === true,
    savedOn: isRec(saved) && saved.enabled === true,
    draftRuntime:
      runtime.ok && runtime.value === "local" ? ("local" as const) : ("docker" as const),
    // Host facts the payload doesn't carry (a form without them) make no claim.
    sysbox: s.state.host?.sysbox ?? ("unknown" as const),
  };
}

/** The agent's last start's Docker inside problem, from its summary. A profile has no agent, so none. */
function useLastStartIssue(): DockerIssue | undefined {
  const ref = useConfigScope().identity?.agentRef;
  const { data } = useQuery({ ...agentDetailQueryOptions(ref ?? ""), enabled: ref !== undefined });
  const state = data?.agent.dockerInside;
  return state === "no_engine" || state === "failed" ? state : undefined;
}

/** A Chief of Staff's: "Docker inside · Off", a read-only line under the section's note, with no Change. */
function DockerLine() {
  const { on } = useDockerDraft();
  return <ReadOnlyLine label={COPY.label}>{on ? COPY.on : COPY.off}</ReadOnlyLine>;
}

function DockerAsText() {
  const { on } = useDockerDraft();
  return <StaticValue label={COPY.label}>{on ? COPY.on : COPY.off}</StaticValue>;
}

/** The note's tone as FieldNote's slots: an error or a warning replaces the help line. */
function noteSlots(n: DockerNote | null) {
  if (n?.tone === "error") return { error: n.text };
  if (n?.tone === "warning") return { warning: n.text };
  return { help: n?.text };
}

function DockerForm() {
  const s = useConfigScope();
  const d = useDockerDraft();
  const issue = useLastStartIssue();
  const note = useFieldNote("dockerEnabled");
  if (d.bad) return <WrongType field="dockerEnabled" label={COPY.label} />;
  const state = dockerSectionState({
    draftRuntime: d.draftRuntime,
    savedOn: d.savedOn,
    draftOn: d.on,
    sysbox: d.sysbox,
    issue,
    error: note.error,
    warning: note.warning,
  });
  const slots = noteSlots(state.note);
  const noteProps = { ...slots, helpLink: state.note?.link === "docs" ? DOCS_LINK : undefined };
  const id = "field-dockerEnabled";
  const { readOnly } = s.meta;
  if (state.control === "readonly")
    return (
      <div data-field="" className="grid min-w-0 gap-1.5">
        <ReadOnlyLine label={COPY.label} describedBy={noteDescribedBy(id, slots)}>
          {COPY.off}
        </ReadOnlyLine>
        <FieldNote id={id} {...noteProps} />
      </div>
    );
  const held = state.control === "held";
  return (
    <div data-field="" className="grid min-w-0 gap-1.5">
      <div className="flex min-h-7 items-center gap-2">
        <Checkbox
          id={id}
          name="dockerEnabled"
          checked={d.on}
          held={held}
          disabled={readOnly}
          aria-describedby={noteDescribedBy(id, slots)}
          aria-invalid={note.error ? true : undefined}
          onCheckedChange={(c) =>
            // Off removes the key (the default is off), as Browser does.
            s.actions.update(FIELD_PATHS.dockerEnabled, () => (c === true ? true : undefined))
          }
        />
        <label
          htmlFor={id}
          className={cn(
            "text-[0.8125rem] font-medium leading-none",
            held && "text-muted-foreground",
          )}
        >
          {COPY.label}
        </label>
      </div>
      <FieldNote id={id} {...noteProps} />
    </div>
  );
}
