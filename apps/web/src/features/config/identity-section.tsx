import { useLayoutEffect, useRef } from "react";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import {
  ColourField,
  DescriptionField,
  DisplayNameField,
  HandleField,
  ManagerField,
} from "@/features/agents/identity";
import { useHandleTaken } from "@/features/principals/use-handle-taken";
import { useChiefLock } from "./chief-lock";
import { IDENTITY_KEYS, type IdentityKey, type IdentityValues, identityCheck } from "./identity";
import { IDENTITY_COPY } from "./messages";
import { useConfigScope } from "./scope";
import { Section } from "./section";

/**
 * Configure's first section (spec §13.3a): display name, "Handle @dev · Change", description, manager and colour, over
 * the identity slice of the page's one draft. Each field is checked as it is left; a refused save (a client check or the
 * server's "Handle taken.") puts its message on the field and moves focus there. Renders nothing outside an agent's form.
 * A Chief of Staff's handle and manager are built in (CoS spec §3.2): read-only lines, under the page's one note.
 */
export function IdentitySection({ avatarVersion }: { avatarVersion: string | null }) {
  const { identity, meta } = useConfigScope();
  const root = useRef<HTMLElement>(null);
  const taken = useHandleTaken(identity?.agentRef);
  const chief = useChiefLock() !== null;
  const values = identity?.values;
  const savedHandle = identity?.saved.handle;
  const check = (k: IdentityKey) => () => {
    if (!values) return undefined;
    const own = identityCheck(k, values);
    if (own || k !== "handle" || values.handle === savedHandle) return own;
    return taken(values.handle);
  };
  const fe = useFieldErrors<IdentityKey>({
    form: root,
    fields: IDENTITY_KEYS,
    checks: {
      displayName: check("displayName"),
      handle: check("handle"),
      description: check("description"),
      reportsTo: check("reportsTo"),
    },
  });

  // A refusal is a new object each time: its messages replace the field errors and focus the first one.
  const refused = identity?.refused ?? null;
  const server = useRef(fe.server);
  server.current = fe.server;
  useLayoutEffect(() => {
    if (refused) server.current(refused.fields);
  }, [refused]);

  if (!identity || !values) return null;
  const { readOnly } = meta;
  const busy = Boolean(identity.busy);
  const set = <K extends IdentityKey>(k: K, v: IdentityValues[K]) => {
    fe.change(k);
    identity.set(k, v);
  };

  return (
    <Section id="identity" ref={root} title={IDENTITY_COPY.title}>
      <DisplayNameField
        value={values.displayName}
        onChange={(v) => set("displayName", v)}
        onBlur={() => fe.blur("displayName")}
        error={fe.errors.displayName}
        readOnly={readOnly}
        busy={busy}
      />
      <HandleField
        mode="edit"
        original={identity.saved.handle}
        value={values.handle}
        onChange={(v) => set("handle", v)}
        onBlur={() => fe.blur("handle")}
        error={fe.errors.handle}
        readOnly={readOnly || chief}
        busy={busy}
      />
      {/* A Chief of Staff has no description: its help ("How others see it") is wrong for an agent nobody else
          messages first. */}
      {chief ? null : (
        <DescriptionField
          value={values.description}
          onChange={(v) => set("description", v)}
          onBlur={() => fe.blur("description")}
          error={fe.errors.description}
          readOnly={readOnly}
          busy={busy}
        />
      )}
      <ManagerField
        agentRef={identity.agentRef}
        value={values.reportsTo}
        onChange={(v) => set("reportsTo", v ?? "")}
        error={fe.errors.reportsTo}
        readOnly={readOnly || chief}
      />
      <ColourField
        agentRef={identity.agentRef}
        value={values.color}
        onChange={(v) => set("color", v)}
        avatarVersion={avatarVersion}
        error={fe.errors.color}
        readOnly={readOnly}
      />
    </Section>
  );
}
