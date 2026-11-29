import { useId } from "react";
import { Button } from "@/components/ui/button";
import { CONFIG_COPY } from "./messages";
import { PermissionModeField } from "./permission-mode-field";
import { useConfigScope } from "./scope";
import { Section } from "./section";

/**
 * Spec §7.3, §13.3 "Permissions and harness settings": the agent's own, never inherited. The permission mode lives in
 * agent.yaml (`permission_mode`, default auto; not a run setting, §7.1); rules, hooks and the rest are settings.json,
 * edited in its file tab. Bypass needs Docker: on a local agent it is `aria-disabled` and described.
 */
export function PermissionsSection() {
  const s = useConfigScope();
  const noteId = useId();
  const { onShowRaw } = s.meta;

  return (
    <Section title={CONFIG_COPY.permissionsTitle}>
      <PermissionModeField />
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
