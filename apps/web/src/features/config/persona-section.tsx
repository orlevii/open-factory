import { FieldShell } from "@/components/field-shell";
import { Textarea } from "@/components/ui/textarea";
import { StaticValue } from "@/features/agents/identity";
import { CONFIG_COPY } from "./messages";
import { useConfigScope } from "./scope";
import { Section } from "./section";

/**
 * Spec §8.4, §13.3: the persona is `config/AGENTS.md`, edited here as the same draft its file tab edits. The
 * workspace's AGENTS.md is the agent's own notes: never shown here.
 */
export function PersonaSection() {
  const s = useConfigScope();
  const text = s.state.files["AGENTS.md"];
  const { setFile } = s.actions;
  const { readOnly, asText } = s.meta;
  if (asText)
    return (
      <Section id="persona" title="Persona">
        <StaticValue label="Persona" name="persona" mono pre={Boolean(text)} muted={!text}>
          {text || CONFIG_COPY.none}
        </StaticValue>
      </Section>
    );
  return (
    <Section id="persona" title="Persona">
      <FieldShell name="persona" label="Persona" hideLabel help={CONFIG_COPY.personaHelp}>
        {({ id, describedBy }) => (
          <Textarea
            id={id}
            value={text}
            readOnly={readOnly}
            spellCheck
            className="min-h-32 font-mono text-[0.8125rem]"
            aria-describedby={describedBy}
            onChange={(e) => {
              const next = e.target.value;
              setFile("AGENTS.md", () => next);
            }}
          />
        )}
      </FieldShell>
    </Section>
  );
}
