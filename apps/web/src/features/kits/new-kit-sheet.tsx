import {
  ApiError,
  type KitDetail,
  type KitSummary,
  kitDescriptionSchema,
  NAME_PATTERN,
  RESERVED_KIT_NAMES,
} from "@open-factory/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { FormField } from "@/components/form-field";
import { useOutcome } from "@/components/forms/form-outcome";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { Button } from "@/components/ui/button";
import { notify } from "@/components/ui/toaster";
import { deriveHandle } from "@/features/agents/derive-handle";
import { FOLDER_NAME_HELP } from "@/features/profiles/profile-name";
import { FormFrame } from "@/features/settings/forms/form-frame";
import { refreshList, withItem, writeToList } from "@/features/sheets/add-to-list";
import {
  clearDraft,
  clearDraftIf,
  draftGeneration,
  peekDraft,
  useSheetDraft,
} from "@/features/sheets/drafts";
import type { BodyProps } from "@/features/sheets/sheet-bodies";
import { closeSheet, getSheetState, openSheet } from "@/features/sheets/sheet-store";
import { FORM_MSG } from "@/lib/form-messages.ts";
import { createKit, kitsQueryOptions } from "./api";

type Field = "displayName" | "name" | "description";
type Values = { displayName: string; name: string; revealed: boolean; description: string };
const blank = (): Values => ({ displayName: "", name: "", revealed: false, description: "" });
const FIELDS: readonly Field[] = ["displayName", "name", "description"];
const NEW_KIT = { kind: "new-kit" } as const;

type KitList = { kits: KitSummary[] };
/** The list's row for a kit just created. */
const summaryOf = (k: KitDetail): KitSummary => ({
  name: k.name,
  displayName: k.displayName,
  description: k.description,
  valid: k.valid,
  issues: k.issues.length,
  carriedBy: k.carriedBy,
});

function check(
  field: Field,
  v: { displayName: string; name: string; description: string },
  taken: ReadonlySet<string>,
) {
  if (field === "displayName") {
    if (v.displayName.trim() === "") return FORM_MSG.enterDisplayName;
    // createKitBodySchema's display name rule (1 to 80 after trimming); its `strict` wrapper has no `.shape`.
    return v.displayName.trim().length <= 80 ? undefined : FORM_MSG.displayNameRequired;
  }
  if (field === "name") {
    // One constant per rule (spec §13.6): the syntax, then taken (a listed kit or a reserved name).
    if (!NAME_PATTERN.test(v.name)) return FORM_MSG.kitNameSyntax;
    return taken.has(v.name) ? FORM_MSG.kitNameTaken : undefined;
  }
  const r = kitDescriptionSchema.safeParse(v.description);
  return r.success ? undefined : r.error.issues[0]?.message;
}

/**
 * The New kit sheet (spec §13.6): Display name, the folder line derived from it (Change makes it editable; names are
 * permanent, §18a), then an optional one-line Description. A success opens the new kit's editor (as New profile does);
 * dismissed before the result, a toast with Open, never a navigation.
 */
export default function NewKitSheet({ sheetId, close }: BodyProps<typeof NEW_KIT>) {
  const draft = useSheetDraft<Values>("new-kit", blank);
  const [v, setV] = useState<Values>(draft.start);
  const [restored, setRestored] = useState(draft.restored);
  const o = useOutcome();
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const kits = useQuery(kitsQueryOptions);
  const qc = useQueryClient();
  const router = useRouter();
  const taken = useMemo(
    () => new Set([...(kits.data?.kits.map((k) => k.name) ?? []), ...RESERVED_KIT_NAMES]),
    [kits.data],
  );
  // The reserved names are in `taken`, so "Default" derives default-2: only a hand-typed one is refused.
  const derived = useMemo(() => deriveHandle(v.displayName, taken), [v.displayName, taken]);
  const name = v.revealed ? v.name : derived;
  const stillOpen = () => getSheetState().parent?.id === sheetId;

  // The latest values, so two updates in one event never build on a stale closure.
  const latest = useRef(v);
  const update = (patch: Partial<Values>) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setV(next);
    draft.save(next);
  };
  const reveal = () => {
    if (!latest.current.revealed) update({ revealed: true, name });
  };

  // Name stays folded unless the display name is there but yields no folder ("!!!").
  const checks = {
    displayName: () => check("displayName", { ...v, name }, taken),
    name: () =>
      !v.revealed && !name
        ? v.displayName.trim() !== ""
          ? check("name", { ...v, name: "" }, taken)
          : undefined
        : check("name", { ...v, name }, taken),
    description: () => check("description", { ...v, name }, taken),
  };
  const f = useFieldErrors<Field>({ form, fields: FIELDS, checks });

  function done(created: string, snapshot: unknown) {
    const openEditor = () => void router.navigate({ to: "/kits/$name", params: { name: created } });
    if (stillOpen()) {
      clearDraft("new-kit");
      closeSheet();
      openEditor();
      return;
    }
    // A late success clears the draft only if it still holds the submitted values; a New kit reopened on those
    // untouched values closes, so the same kit can't be created twice.
    if (clearDraftIf("new-kit", snapshot) && getSheetState().parent?.kind === "new-kit")
      closeSheet();
    notify({ text: `Created ${created}.`, action: { label: "Open", run: openEditor } });
  }

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      o.clear();
      if (checks.name() && !v.revealed) reveal();
      if (!f.submit()) return;
      setPending(true);
      const generation = draftGeneration();
      const snapshot = peekDraft("new-kit");
      const description = v.description.trim();
      try {
        const k = await createKit({
          name,
          displayName: v.displayName.trim(),
          ...(description ? { description } : {}),
        });
        if (draftGeneration() !== generation) return;
        const listKey = kitsQueryOptions.queryKey;
        await writeToList<KitList>(qc, listKey, (old) => ({
          ...old,
          kits: withItem(summaryOf(k))(old.kits),
        }));
        if (draftGeneration() !== generation) return;
        done(k.name, snapshot);
        refreshList(qc, listKey);
      } catch (err) {
        const message =
          err instanceof ApiError ? err.message : "Couldn't create the kit. Try again.";
        if (!stillOpen()) {
          if (draftGeneration() === generation)
            notify({
              text: message,
              action: { label: "Open form", run: () => openSheet(NEW_KIT) },
            });
          return;
        }
        const fields: Record<string, string> =
          err instanceof ApiError ? { ...((err.body.fields ?? {}) as Record<string, string>) } : {};
        if (err instanceof ApiError && err.code === "folder_exists" && fields.name)
          fields.name = FORM_MSG.kitNameTaken;
        if (fields.name) reveal();
        if (!f.server(fields)) o.fail(message);
      } finally {
        setPending(false);
      }
    } finally {
      inFlight.current = false;
    }
  }

  return (
    <FormFrame
      frame="sheet"
      label="New kit"
      onSubmit={() => void submit()}
      onCancel={close}
      submitLabel="Create kit"
      pendingLabel="Creating…"
      pending={pending}
      outcome={o.outcome}
      ref={form}
      left={
        restored && (
          <span className="inline-flex items-center">
            Draft restored ·
            <Button
              type="button"
              variant="ghost"
              size="sm"
              inForm
              data-skip-validate
              onClick={() => {
                draft.clear();
                latest.current = blank();
                setV(latest.current);
                f.reset();
                o.clear();
                setRestored(false);
              }}
            >
              Discard
            </Button>
          </span>
        )
      }
    >
      <FormField
        name="kit-displayName"
        label="Display name"
        error={f.errors.displayName}
        value={v.displayName}
        onChange={(e) => {
          update({ displayName: e.target.value });
          f.change("displayName");
        }}
        onBlur={(e) => f.blur("displayName", e)}
        autoComplete="off"
      />
      {v.revealed ? (
        <FormField
          name="kit-name"
          label="Folder name"
          help={FOLDER_NAME_HELP}
          error={f.errors.name}
          value={v.name}
          onChange={(e) => {
            update({ name: e.target.value });
            f.change("name");
          }}
          onBlur={(e) => f.blur("name", e)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="font-mono"
        />
      ) : (
        <p className="flex flex-wrap items-center gap-x-2 text-[0.8125rem] leading-[1.125rem]">
          <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{name || "…"}</span>
          <span className="text-muted-foreground">{FOLDER_NAME_HELP}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            inForm
            data-skip-validate
            onClick={() => update({ revealed: true, name })}
          >
            Change
          </Button>
        </p>
      )}
      <FormField
        name="kit-description"
        label="Description"
        error={f.errors.description}
        value={v.description}
        onChange={(e) => {
          update({ description: e.target.value });
          f.change("description");
        }}
        onBlur={(e) => f.blur("description", e)}
        autoComplete="off"
      />
    </FormFrame>
  );
}
