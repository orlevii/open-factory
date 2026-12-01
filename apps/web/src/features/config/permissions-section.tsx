import { useId } from "react";
import { Button } from "@/components/ui/button";
import { ManageOrgField } from "@/features/agents/identity";
import { CONFIG_COPY } from "./messages";
import { PermissionModeField } from "./permission-mode-field";
import { useConfigScope } from "./scope";
import { Section } from "./section";

/**
 * Spec §7.3, §13.3, §13.3a "Permissions and harness settings": the agent's own, never inherited. An agent's form opens
 * with "Can manage the org" (a DB flag in the identity draft, human-only: the web is a human's), its value as text on a
 * read-only page, absent in a profile's or kit's form. The permission mode lives in
 * agent.yaml (`permission_mode`, default auto; not a run setting, §7.1); rules, hooks and the rest are settings.json,
 * edited in its file tab. Bypass needs Docker: on a local agent it is `aria-disabled` and described.
 */
export function PermissionsSection() {
  const s = useConfigScope();
  const noteId = useId();
  const { onShowRaw, readOnly } = s.meta;
  const { identity } = s;

  return (
    <Section id="permissions" title={CONFIG_COPY.permissionsTitle}>
      {identity ? (
        <ManageOrgField
          variant={{ kind: "configure", handle: identity.saved.handle }}
          value={identity.values.manageOrg}
          onChange={(v) => identity.set("manageOrg", v)}
          readOnly={readOnly}
          busy={identity.busy}
        />
      ) : null}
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
