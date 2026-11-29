import { useId } from "react";
import { FieldShell } from "@/components/field-shell";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { FIELD_PATHS } from "./fields";
import { CONFIG_COPY, RUNTIME_COPY } from "./messages";
import { useConfigScope, useFieldNote } from "./scope";
import { Section, WrongType } from "./section";
import { readAt, readString } from "./tolerant";

/**
 * Spec §7.3, §13.3 "Permissions and harness settings": the agent's own, never inherited. The permission mode lives in
 * agent.yaml (`permission_mode`, default auto; not a run setting, §7.1); rules, hooks and the rest are settings.json,
 * edited in its file tab. Bypass needs Docker: on a local agent it is `aria-disabled` and described.
 */
export function PermissionsSection() {
  const s = useConfigScope();
  const note = useFieldNote("permissionMode");
  const name = useId();
  const noteId = useId();
  const { doc } = s.state;
  const { readOnly, onShowRaw } = s.meta;
  const { update } = s.actions;
  const modeRead = readString(readAt(doc, FIELD_PATHS.permissionMode));
  const runtimeRead = readString(readAt(doc, FIELD_PATHS.runtime));
  const local = runtimeRead.ok && runtimeRead.value === "local";
  const mode = (modeRead.ok && modeRead.value) || "auto";

  return (
    <Section title={CONFIG_COPY.permissionsTitle}>
      {modeRead.ok ? (
        <FieldShell
          name="permissionMode"
          label="Permission mode"
          plainLabel
          help={local ? RUNTIME_COPY.bypassNeedsDocker : undefined}
          error={note.error}
          warning={note.warning}
        >
          {({ describedBy }) => (
            <SegmentedControl
              legend="Permission mode"
              name={name}
              value={mode}
              describedBy={describedBy}
              options={[
                { value: "auto", label: "Auto" },
                {
                  value: "bypass",
                  label: "Bypass",
                  ...(local ? { unavailable: true, describedBy } : {}),
                },
              ]}
              onChange={(v) => {
                if (readOnly) return;
                update(FIELD_PATHS.permissionMode, () => v);
              }}
            />
          )}
        </FieldShell>
      ) : (
        <WrongType field="permissionMode" label="Permission mode" />
      )}
      <div className="grid gap-1">
        <p id={noteId} className="text-[0.8125rem] text-muted-foreground">
          {CONFIG_COPY.settingsFileNote}
        </p>
        {onShowRaw ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="justify-self-start"
            aria-describedby={noteId}
            onClick={() => onShowRaw({ file: "settings.json" })}
          >
            {CONFIG_COPY.showInRaw}
          </Button>
        ) : null}
      </div>
    </Section>
  );
}
