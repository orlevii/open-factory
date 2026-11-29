import {
  isStrictEnvDisplayName,
  type ProfileConfig,
  type ProfileIssue,
} from "@open-factory/shared";
import { Link } from "@tanstack/react-router";
import { Plus, TriangleAlert } from "lucide-react";
import { type FocusEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { FieldShell } from "@/components/field-shell";
import { Button } from "@/components/ui/button";
import { Combobox, type ComboOption } from "@/components/ui/combobox";
import { UntrustedProse } from "@/components/untrusted-text";
import type { MissingSecret } from "@/features/agents/agent-form-state";
import { INVALID_SECRET_ENTRY } from "@/features/config/messages";
import { renderProfileOption } from "@/features/profiles/profile-name";
import { type InlineAdd, InlineAddTrigger } from "@/features/sheets/inline-add";

export type ProfileOption = {
  name: string;
  displayName: string;
  description: string;
  errors: number;
};

const linkClass =
  "text-foreground underline underline-offset-4 decoration-muted-foreground hover:decoration-ring";

/**
 * New agent's Profile (§6.2, spec §13.1) on `FieldShell`: a Combobox whose options show the display name (the
 * trigger's text) with the description as the second line; profiles with errors are listed disabled. "New profile" is
 * the field's action. With no profile the picker is hidden and "No profiles yet." stands in; with every profile broken,
 * a link to fix them. `onBlur` runs when the trigger loses focus with the list closed (with its event), and when the
 * list closes (after the pick has rendered, with none).
 */
export function ProfileField({
  value,
  onChange,
  profiles,
  onNewProfile,
  error,
  onBlur,
  describedBy,
  children,
}: {
  value: string;
  onChange(name: string): void;
  profiles: ProfileOption[];
  onNewProfile(): void;
  error?: string;
  onBlur?(e?: FocusEvent): void;
  /** Extra ids describing the trigger (the summary below it). */
  describedBy?: string;
  /** Below the field: the chosen profile's summary. */
  children?: ReactNode;
}) {
  const [listOpen, setListOpen] = useState(false);
  const opened = useRef(false);
  // Opening the Combobox moves focus into its filter, so the trigger blurs on open: validate when the list closes,
  // once the chosen value has rendered. An effect, not the close handler: the close fires before the pick renders, and
  // this is the only moment the field has been left with its final value. No event, so the hook counts it as a blur.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the list closes
  useEffect(() => {
    if (listOpen || !opened.current) return;
    opened.current = false;
    onBlur?.();
  }, [listOpen]);

  const ready = profiles.filter((p) => p.errors === 0);
  const broken = profiles.filter((p) => p.errors > 0);
  const options = useMemo(
    () =>
      profiles.map(
        (p): ComboOption =>
          p.errors > 0
            ? { value: p.name, label: `${p.name} (has errors)`, disabled: true }
            : {
                value: p.name,
                label: p.displayName || p.name,
                keywords: [p.description, p.name],
              },
      ),
    [profiles],
  );
  // No picker to label: the empty state's text stands in for it, so a failing submit focuses it and it carries the note.
  const empty = (a: { id: string; describedBy?: string; invalid: boolean }) => ({
    id: a.id,
    tabIndex: -1,
    "aria-describedby": a.describedBy,
    "aria-invalid": a.invalid || undefined,
    className: "text-[0.8125rem] text-muted-foreground",
  });
  return (
    <FieldShell
      name="profile"
      label="Profile"
      plainLabel={ready.length === 0}
      error={error}
      describedBy={describedBy}
      action={
        <Button
          type="button"
          variant="ghost"
          size="sm"
          inForm
          data-skip-validate
          onClick={onNewProfile}
        >
          <Plus aria-hidden="true" data-icon="inline-start" />
          New profile
        </Button>
      }
      below={children}
    >
      {(a) =>
        profiles.length === 0 ? (
          <p {...empty(a)}>No profiles yet.</p>
        ) : ready.length === 0 ? (
          <p {...empty(a)}>
            No profile is ready: fix the errors in{" "}
            {broken.length === 1 ? (
              <Link
                to="/profiles/$name"
                params={{ name: broken[0]?.name ?? "" }}
                className={`font-mono ${linkClass}`}
              >
                {broken[0]?.name}
              </Link>
            ) : (
              <Link to="/profiles" className={linkClass}>
                {broken.length} profiles
              </Link>
            )}
            .
          </p>
        ) : (
          <Combobox
            id={a.id}
            aria-label="Profile"
            aria-invalid={a.invalid || undefined}
            aria-describedby={a.describedBy}
            // A name no ready profile has (an unknown or broken `profile`) shows unchosen: the placeholder.
            value={ready.some((p) => p.name === value) ? value : ""}
            onValueChange={onChange}
            options={options}
            placeholder="Choose a profile"
            emptyText="No profile matches."
            renderOption={renderProfileOption}
            onOpen={() => {
              opened.current = true;
              setListOpen(true);
            }}
            onClose={() => setListOpen(false)}
            onBlur={(e) => !listOpen && onBlur?.(e)}
          />
        )
      }
    </FieldShell>
  );
}

/** What the chosen profile brings: its description in full (touch has no `title`), then the warnings that would stop
 *  its agents starting: the validator's runtime warning and secrets that aren't set, each with "Add secret" (§7.3)
 *  when the form can stack that sheet. */
export function ProfileSummary({
  config,
  issues,
  missingSecrets,
  addSecret,
  secretForm,
}: {
  config: ProfileConfig;
  issues: ProfileIssue[];
  missingSecrets: MissingSecret[];
  /** The inline Add secret: each missing secret opens it with its name; `secretForm` is the open form. */
  addSecret?: InlineAdd;
  secretForm?: ReactNode;
}) {
  const runtimeWarnings = issues
    .filter((i) => i.severity === "warning" && i.path === "runtime")
    .map((i) => i.message);
  // Only names plain enough to echo (spec §6): a token pasted as a name is never shown.
  const shownSecretEnvs = Object.keys(config.secrets).filter(isStrictEnvDisplayName).sort();
  const parts = [
    config.runtime === "docker" ? "Docker" : config.runtime === "local" ? "Unsandboxed" : "",
    config.model && `model ${config.model}`,
    config.skills.length > 0 && `skills: ${config.skills.join(", ")}`,
    shownSecretEnvs.length > 0 && `secrets: ${shownSecretEnvs.join(", ")}`,
  ].filter(Boolean);
  return (
    <div id="profile-summary" className="grid gap-1 text-[0.8125rem] leading-[1.125rem]">
      {config.description && (
        <p className="text-muted-foreground [overflow-wrap:anywhere]">
          <UntrustedProse text={config.description} />
        </p>
      )}
      {parts.length > 0 && <p className="text-muted-foreground">{parts.join(" · ")}</p>}
      {runtimeWarnings.map((w) => (
        <Warning key={w}>{w}</Warning>
      ))}
      {missingSecrets.map((s) => (
        <Warning
          key={s.env}
          action={
            addSecret && (
              // Seeds the display name with the key, so the derived key is the one the profile names.
              <InlineAddTrigger add={addSecret} seed={{ name: s.key }}>
                Add secret
              </InlineAddTrigger>
            )
          }
        >
          <MissingSecretLine env={s.env} /> The agent won't start until you add it.
        </Warning>
      ))}
      {secretForm}
    </div>
  );
}

/**
 * "Secret for GH_TOKEN isn't set." The env name is echoed only when it passes the strict display check (spec §6), so a
 * token pasted where a name belongs is never shown; otherwise the constant.
 */
export function MissingSecretLine({ env }: { env: string }) {
  if (!isStrictEnvDisplayName(env)) return <>{INVALID_SECRET_ENTRY}</>;
  return (
    <>
      {/* Env names have no break points. */}
      Secret for <code className="font-mono [overflow-wrap:anywhere]">{env}</code> isn't set.
    </>
  );
}

function Warning({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-start gap-1.5">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
      <span className="min-w-0 flex-1">{children}</span>
      {action && <span className="-my-1 shrink-0">{action}</span>}
    </div>
  );
}
