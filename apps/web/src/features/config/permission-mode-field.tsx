import { useId } from "react";
import { FieldShell } from "@/components/field-shell";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { StaticValue } from "@/features/agents/identity";
import { FIELD_PATHS } from "./fields";
import { RUNTIME_COPY } from "./messages";
import { useConfigScope, useFieldNote } from "./scope";
import { WrongType } from "./section";
import { readAt, readString } from "./tolerant";

const MODE_LABEL: Record<string, string> = { auto: "Auto", bypass: "Bypass" };

/**
 * agent.yaml's `permission_mode` (Auto or Bypass). Bypass needs Docker, so on a local runtime it is `aria-disabled`
 * and described. `help` is the note shown when the runtime is not local (it then reads RUNTIME_COPY.bypassNeedsDocker,
 * or `localHelp` when a caller has its own note for that case).
 */
export function PermissionModeField({
  help,
  localHelp = RUNTIME_COPY.bypassNeedsDocker,
}: {
  help?: string;
  localHelp?: string;
}) {
  const s = useConfigScope();
  const note = useFieldNote("permissionMode");
  const name = useId();
  const { doc } = s.state;
  const { readOnly } = s.meta;
  const { update } = s.actions;
  const modeRead = readString(readAt(doc, FIELD_PATHS.permissionMode));
  const runtimeRead = readString(readAt(doc, FIELD_PATHS.runtime));
  const local = runtimeRead.ok && runtimeRead.value === "local";
  const mode = (modeRead.ok && modeRead.value) || "auto";
  if (!modeRead.ok) return <WrongType field="permissionMode" label="Permission mode" />;
  if (s.meta.asText)
    return (
      <StaticValue
        label="Permission mode"
        name="permissionMode"
        error={note.error}
        warning={note.warning}
      >
        {MODE_LABEL[mode] ?? mode}
      </StaticValue>
    );
  return (
    <FieldShell
      name="permissionMode"
      label="Permission mode"
      plainLabel
      help={local ? localHelp : help}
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
  );
}
