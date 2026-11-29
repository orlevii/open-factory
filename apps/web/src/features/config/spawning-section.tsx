import { isStrictEnvDisplayName, type profileSummarySchema } from "@open-factory/shared";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import type { ComboOption } from "@/components/ui/combobox";
import { UntrustedProse } from "@/components/untrusted-text";
import { profilesQueryOptions } from "@/features/profiles/api";
import type { AddSlot } from "./config-list";
import { FIELD_PATHS } from "./fields";
import { ListField } from "./list-field";
import { CONFIG_COPY, profileMissing } from "./messages";
import { PickAddMany, pickEmpty } from "./pick-add";
import { useConfigScope } from "./scope";
import { Section } from "./section";
import { readAt, readList } from "./tolerant";

type ProfileSummary = z.infer<typeof profileSummarySchema>;

const NONE: readonly string[] = [];
const NO_PROFILES: readonly ProfileSummary[] = [];

/** Two lines: the profile's name (mono), then its description, muted. */
const renderProfile = (o: ComboOption) => (
  <span className="grid min-w-0">
    <span className="font-mono text-[0.8125rem] whitespace-normal [overflow-wrap:anywhere]">
      {o.label}
    </span>
    {o.keywords?.[0] ? (
      <span className="text-xs whitespace-normal text-muted-foreground">
        <UntrustedProse text={o.keywords[0]} />
      </span>
    ) : null}
  </span>
);

/** The profiles an agent may spawn: those without errors (spec §9: the names that exist and are valid). */
export const validOf = (profiles: readonly ProfileSummary[]) =>
  new Map(profiles.filter((t) => t.errors === 0).map((t) => [t.name, t] as const));

/**
 * Spec §9, §13.3 "Spawning": agent.yaml `may_spawn`. Empty reads "Off" with "Allow profiles…". A name that no
 * longer names a valid profile is a red row, never removed by itself.
 */
export function SpawningSection() {
  const q = useQuery(profilesQueryOptions);
  const profiles = q.data?.profiles ?? NO_PROFILES;
  const valid = useMemo(() => validOf(profiles), [profiles]);
  const own = readList(readAt(useConfigScope().state.doc, FIELD_PATHS.maySpawn));
  const picked = own.ok ? own.items : NONE;
  // Only once a list is in (a failed refetch keeps the last one): a row isn't missing while it loads.
  const loaded = q.data !== undefined;
  const rowCheck = useCallback(
    (name: string) => (loaded && !valid.has(name) ? profileMissing(name) : undefined),
    [loaded, valid],
  );
  const format = useCallback(
    (name: string) => <ProfileRowText name={name} description={valid.get(name)?.description} />,
    [valid],
  );
  return (
    <Section id="spawning" title="Spawning">
      <ListField
        field="maySpawn"
        label="May spawn"
        noun="profile"
        format={format}
        rowCheck={rowCheck}
        empty={
          <p className="px-2 py-1.5 text-sm text-muted-foreground">{CONFIG_COPY.spawningOff}</p>
        }
        labelAction={(slot) => (
          <SpawnPicker
            slot={slot}
            valid={valid}
            picked={picked}
            isPending={q.isPending}
            isError={q.isError}
          />
        )}
      />
    </Section>
  );
}

function ProfileRowText({ name, description }: { name: string; description?: string }) {
  return (
    <span className="grid">
      <span className="font-mono text-[0.8125rem] [overflow-wrap:anywhere]">{name}</span>
      {description ? (
        <span className="text-[0.8125rem] text-muted-foreground">
          <UntrustedProse text={description} />
        </span>
      ) : null}
    </span>
  );
}

/** A profile's secret env names for the consent note: the strict ones, then a count of the rest (never echoed). */
function secretsGranted(names: readonly string[]): string {
  const shown = names.filter(isStrictEnvDisplayName);
  const hidden = names.length - shown.length;
  if (shown.length === 0) return hidden === 1 ? "1 entry" : `${hidden} entries`;
  return hidden > 0 ? `${shown.join(", ")} and ${hidden} more` : shown.join(", ");
}

/** The "Allow profiles…" Multi-pick over `valid`, with the consent line for each allowed profile that has secrets. */
export function SpawnPicker({
  slot,
  valid,
  picked,
  isPending,
  isError,
}: {
  slot: AddSlot;
  valid: ReadonlyMap<string, ProfileSummary>;
  /** The profiles already allowed. */
  picked: readonly string[];
  isPending: boolean;
  isError: boolean;
}) {
  const options = useMemo(
    () =>
      [...valid.values()].map(
        (t): ComboOption => ({
          value: t.name,
          label: t.name,
          keywords: [t.description, t.displayName],
        }),
      ),
    [valid],
  );
  // One consent line per allowed profile that has secrets. `secretEnvNames` is the server's view of what spawning it
  // adds: the profile's own secrets plus those of the kits in its `kits:` list. The `default` kit is never among them: a
  // profile's `kits:` can't list it (and every agent carries it anyway). Only strict env names are echoed; the others
  // are counted, so the grant is never under-reported.
  const notes = picked.flatMap((name) => {
    const all = valid.get(name)?.secretEnvNames ?? NONE;
    return all.length > 0 ? [{ name, text: secretsGranted(all) }] : [];
  });
  const footer =
    notes.length > 0 ? (
      <div className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
        {notes.map((n) => (
          <p key={n.name}>
            Spawned agents get {n.name}'s secrets: {n.text}.
          </p>
        ))}
      </div>
    ) : undefined;
  const label = picked.length === 0 ? CONFIG_COPY.allowProfiles : CONFIG_COPY.addProfile;
  return (
    <PickAddMany
      slot={slot}
      label={label}
      options={options}
      emptyText={pickEmpty({ isPending, isError }, "No profiles to allow.")}
      renderOption={renderProfile}
      footer={footer}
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
          {label}
        </Button>
      }
    />
  );
}
