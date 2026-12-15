import { ApiError, sessionNameLimit } from "@brownie/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FieldShell } from "@/components/field-shell";
import { useOutcome } from "@/components/forms/form-outcome";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { Input } from "@/components/ui/input";
import { SheetBody } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import {
  clearDraft,
  clearDraftIf,
  draftGeneration,
  peekDraft,
  useSheetDraft,
} from "@/features/sheets/drafts";
import { useFocusOnOpen } from "@/features/sheets/focus-on-open";
import { SheetFormFooter } from "@/features/sheets/form-footer";
import type { BodyProps } from "@/features/sheets/sheet-bodies";
import { getSheetState } from "@/features/sheets/sheet-store";
import { startSession } from "./api";
import {
  NAME_MAX,
  NEW_SESSION,
  nameTooLong,
  noCompletedTurn,
  sessionHandlePreview,
  slug,
  startLabel,
} from "./copy";

type Spec = {
  kind: "new-session";
  sourceRef: string;
  sourceHandle: string;
  parentRef: string;
  parentHandle: string;
};
type Values = { brief: string; name: string };

const FIELDS = ["brief", "name"] as const;
type Field = (typeof FIELDS)[number];
const BLANK = (): Values => ({ brief: "", name: "" });
/** The counter shows this many characters before the limit. */
const COUNTER_FROM = 6;

/**
 * The longest name that fits with the agent's handle, never below 0: the shared `sessionNameLimit`, so the counter is
 * right from the first keystroke. A name_too_long answer's `nameLimit` replaces it once one comes back.
 */
export const localNameLimit = (parentHandle: string): number =>
  Math.max(0, sessionNameLimit(parentHandle));

/**
 * The New session sheet (design §2.3-2.5). Values live in the draft, keyed by the source: closing never asks, and the
 * brief and name come back on the next open from the same source. Checks run on leave and on submit, never while
 * typing; the name's limit is computed from the parent's handle as the server does, then the server's `nameLimit` from
 * a name_too_long answer; never `maxLength`.
 */
export default function NewSessionSheet({ spec, sheetId, close }: BodyProps<Spec>) {
  const draftKey = `new-session:${spec.sourceRef}` as const;
  const draft = useSheetDraft<Values>(draftKey, BLANK);
  const qc = useQueryClient();
  const router = useRouter();
  const values = useRef<Values>(draft.start);
  const [v, setV] = useState<Values>(draft.start);
  const [restored, setRestored] = useState(draft.restored);
  const [pending, setPending] = useState(false);
  const [serverLimit, setServerLimit] = useState<number | undefined>();
  const inFlight = useRef(false);
  const o = useOutcome();
  const form = useRef<HTMLFormElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  useFocusOnOpen(form);

  const update = (patch: Partial<Values>) => {
    values.current = { ...values.current, ...patch };
    setV(values.current);
    draft.save(values.current);
  };
  const { brief, name } = v;
  const trimmed = name.trim();
  const limit = Math.min(NAME_MAX, serverLimit ?? localNameLimit(spec.parentHandle));
  const usable = slug(name) !== "";
  // The handle the sheet shows, computed here from the original parent.
  const handle = sessionHandlePreview(spec.parentHandle, name);
  const named = trimmed !== "" && usable;

  const checks = {
    brief: () => (brief.trim() === "" ? NEW_SESSION.brief.empty : undefined),
    name: () => {
      if (trimmed === "") return undefined;
      if (trimmed.length > limit) return nameTooLong(limit, spec.parentHandle);
      return undefined;
    },
  };
  const f = useFieldErrors<Field>({ form, fields: FIELDS, checks });

  const stillOpen = () => getSheetState().parent?.id === sheetId;

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    // A ref, not `pending`: a second submit can arrive before the first one's state has rendered.
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      o.clear();
      if (!f.submit()) return;
      setPending(true);
      const snapshot = peekDraft(draftKey);
      const generation = draftGeneration();
      const body = { firstMessage: brief, ...(trimmed ? { name: trimmed } : {}) };
      try {
        const agent = await startSession(spec.sourceRef, body);
        if (draftGeneration() !== generation) return;
        void qc.invalidateQueries({ queryKey: ["agents"] });
        if (stillOpen()) {
          clearDraft(draftKey);
          close();
          // The new session's page reveals its parent in the sidebar by itself.
          void router.navigate({ to: "/agents/$ref/chat", params: { ref: agent.ref } });
        } else clearDraftIf(draftKey, snapshot);
      } catch (err) {
        // Enabled before the focus below: a field inside a disabled fieldset takes none.
        flushSync(() => setPending(false));
        const code = err instanceof ApiError ? err.code : undefined;
        if (code === "name_too_long") {
          const real = Number((err as ApiError).body.nameLimit);
          if (Number.isFinite(real)) setServerLimit(real);
          f.set(
            "name",
            nameTooLong(
              Math.min(NAME_MAX, Number.isFinite(real) ? real : limit),
              spec.parentHandle,
            ),
            { focus: true },
          );
        } else if (code === "no_completed_turn") o.fail(noCompletedTurn(spec.sourceHandle));
        // The server's sentence names why (CPO, 2026-12-10): "@x has ended, so it can't have sessions."
        else if (code === "sessions_unavailable") o.fail((err as ApiError).message);
        else o.fail(NEW_SESSION.failed);
      }
    } finally {
      inFlight.current = false;
    }
  }

  function briefKey(e: KeyboardEvent<HTMLTextAreaElement>) {
    // A form field, not a composer: Enter adds a line, Cmd/Ctrl+Enter submits.
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      form.current?.requestSubmit();
    }
  }

  const over = trimmed.length - limit;
  // From six characters before the limit; under a limit of 6 or less, from the first character (an empty name is fine:
  // the session is unnamed, so nothing is counted).
  const counter =
    trimmed.length > 0 && trimmed.length >= limit - COUNTER_FROM ? (
      over > 0 ? (
        <span className="inline-flex items-center gap-1 text-[0.8125rem] text-destructive">
          <CircleAlert aria-hidden="true" className="size-3.5" />−{over}
        </span>
      ) : (
        <span className="text-[0.8125rem] text-muted-foreground">
          {limit - trimmed.length} left
        </span>
      )
    ) : null;
  const handleLine = named
    ? `Handle @${handle}`
    : `Handle @${sessionHandlePreview(spec.parentHandle, "")} · ${NEW_SESSION.handleShortCode}`;

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="field-stack">
        <fieldset disabled={pending} className="field-stack">
          <FieldShell
            name="brief"
            label={NEW_SESSION.brief.label}
            error={f.errors.brief}
            help={NEW_SESSION.brief.note}
          >
            {(a) => (
              <Textarea
                id={a.id}
                name="brief"
                rows={5}
                value={brief}
                placeholder={NEW_SESSION.brief.placeholder}
                // It grows with its text up to 40svh, then scrolls: no resize handle (N1).
                className="max-h-[40svh] min-h-[7.5rem] resize-none"
                aria-invalid={a.invalid || undefined}
                aria-describedby={a.describedBy}
                onChange={(e) => {
                  update({ brief: e.target.value });
                  f.change("brief");
                }}
                onBlur={(e) => f.blur("brief", e)}
                onKeyDown={briefKey}
              />
            )}
          </FieldShell>
          <FieldShell
            name="name"
            label={
              <>
                {NEW_SESSION.name.label}{" "}
                <span className="font-normal text-muted-foreground">
                  {NEW_SESSION.name.optional}
                </span>
              </>
            }
            error={f.errors.name}
            help={handleLine}
            action={counter}
          >
            {(a) => (
              <Input
                ref={nameInput}
                id={a.id}
                name="name"
                value={name}
                autoComplete="off"
                placeholder={NEW_SESSION.name.placeholder}
                aria-invalid={a.invalid || undefined}
                aria-describedby={a.describedBy}
                onChange={(e) => {
                  update({ name: e.target.value });
                  f.change("name");
                }}
                onBlur={(e) => f.blur("name", e)}
              />
            )}
          </FieldShell>
        </fieldset>
      </SheetBody>
      <SheetFormFooter
        outcome={o.outcome}
        submitLabel={startLabel(named ? handle : undefined)}
        pendingLabel={NEW_SESSION.pending}
        pending={pending}
        restored={restored}
        onDiscard={() => {
          draft.clear();
          const fresh = BLANK();
          values.current = fresh;
          setV(fresh);
          f.reset();
          o.clear();
          setRestored(false);
        }}
      />
    </form>
  );
}
