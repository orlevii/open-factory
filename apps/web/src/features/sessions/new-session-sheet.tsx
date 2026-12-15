import { ApiError, sessionNameLimit } from "@brownie/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { CircleAlert } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FieldShell } from "@/components/field-shell";
import { useOutcome } from "@/components/forms/form-outcome";
import { useFieldErrors } from "@/components/forms/use-field-errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SheetBody } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { agentsListQueryOptions } from "@/features/session/api";
import { requestComposerFocus } from "@/features/session/session-commands";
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
  COUNTER_FROM,
  NAME_MAX,
  NEW_SESSION,
  nameTooLong,
  noRoomForName,
  sessionHandlePreview,
} from "./copy";

type Spec = {
  kind: "new-session";
  sourceRef: string;
  sourceHandle: string;
  parentRef: string;
  parentHandle: string;
};
type Start = "main" | "empty";
/** `from` is what the person picked; unset until they do, so the default follows whether main can be forked. */
type Values = { message: string; name: string; from?: Start };

const FIELDS = ["name"] as const;
type Field = (typeof FIELDS)[number];
const BLANK = (): Values => ({ message: "", name: "" });

/**
 * The longest name that fits with the agent's handle, never below 0: the shared `sessionNameLimit`, so the counter is
 * right from the first keystroke. A name_too_long answer's `limit` replaces it once one comes back.
 */
export const localNameLimit = (parentHandle: string): number =>
  Math.max(0, sessionNameLimit(parentHandle));

const finePointer = () =>
  typeof window.matchMedia !== "function" || !window.matchMedia("(pointer: coarse)").matches;

/**
 * The New session sheet (design §4.2). Values live in the draft, keyed by the source: closing never asks, and the
 * choice, the first message and the name come back on the next open from the same source. Nothing is required. The
 * name is checked on leave and on submit, never while typing; its limit is computed from the agent's handle as the
 * server does, then the server's `limit` from a name_too_long answer; never `maxLength`.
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
  const [fine] = useState(finePointer);
  const inFlight = useRef(false);
  const o = useOutcome();
  const form = useRef<HTMLFormElement>(null);
  // The first message takes focus on a fine pointer only: on touch the keyboard would cover the sheet.
  useFocusOnOpen(form, fine ? "textarea" : "[data-never-focused]");

  // Whether main has finished a turn (the list is warm from the opener); unknown counts as yes, and the server's 409 corrects it.
  const agents = useQuery(agentsListQueryOptions("exclude"));
  const parent = agents.data?.find((a) => a.ref === spec.parentRef);
  const canStartFromMain = parent?.canStartFromMain ?? true;

  const update = (patch: Partial<Values>, persist = true) => {
    values.current = { ...values.current, ...patch };
    setV(values.current);
    if (persist) draft.save(values.current);
  };
  const { message, name } = v;
  const from: Start = canStartFromMain ? (v.from ?? "main") : "empty";
  const trimmed = name.trim();
  const limit = Math.min(NAME_MAX, serverLimit ?? localNameLimit(spec.parentHandle));
  // At a limit of 0 the handle leaves no room for a name: the field is replaced by a sentence.
  const noRoom = limit <= 0;

  const checks = {
    name: () =>
      !noRoom && trimmed.length > limit ? nameTooLong(limit, spec.parentHandle) : undefined,
  };
  const f = useFieldErrors<Field>({ form, fields: FIELDS, checks });

  const stillOpen = () => getSheetState().parent?.id === sheetId;
  const hasMessage = message.trim() !== "";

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
      const body = {
        from,
        ...(hasMessage ? { firstMessage: message } : {}),
        ...(trimmed && !noRoom ? { name: trimmed } : {}),
      };
      try {
        const agent = await startSession(spec.sourceRef, body);
        if (draftGeneration() !== generation) return;
        void qc.invalidateQueries({ queryKey: ["agents"] });
        if (stillOpen()) {
          clearDraft(draftKey);
          close();
          // The new session's page reveals its agent in the sidebar by itself.
          void router.navigate({ to: "/agents/$ref/chat", params: { ref: agent.ref } });
          if (!hasMessage && fine) requestComposerFocus(agent.ref);
        } else clearDraftIf(draftKey, snapshot);
      } catch (err) {
        // Enabled before the focus below: a field inside a disabled fieldset takes none.
        flushSync(() => setPending(false));
        const code = err instanceof ApiError ? err.code : undefined;
        if (code === "name_too_long") {
          const real = Number((err as ApiError).body.limit);
          if (Number.isFinite(real)) setServerLimit(real);
          f.set(
            "name",
            nameTooLong(
              Math.min(NAME_MAX, Number.isFinite(real) ? real : limit),
              spec.parentHandle,
            ),
            { focus: true },
          );
        } else if (code === "fork_failed")
          o.fail(
            NEW_SESSION.forkFailed,
            <Button
              type="button"
              variant="ghost"
              size="sm"
              inForm
              className="h-auto min-h-0 -translate-y-px px-1 py-0 align-baseline text-foreground underline underline-offset-2"
              data-skip-validate
              onClick={() => {
                update({ from: "empty" });
                o.clear();
                // The button unmounts with the outcome; focus goes to the choice it just made.
                form.current
                  ?.querySelector<HTMLInputElement>('input[name="from"][value="empty"]')
                  ?.focus();
              }}
            >
              {NEW_SESSION.startEmptyInstead}
            </Button>,
          );
        // The server's sentence says why ("@x can start sessions from main once it finishes a turn."); Empty still works.
        else if (code === "no_completed_turn") {
          // Forced by the server, not chosen: shown now, never saved into the draft.
          update({ from: "empty" }, false);
          void qc.invalidateQueries({ queryKey: ["agents"] });
          o.fail((err as ApiError).message);
        }
        // "@x has ended, so it can't have sessions." (CPO, 2026-12-10)
        else if (code === "sessions_unavailable") o.fail((err as ApiError).message);
        else o.fail(NEW_SESSION.failed);
      }
    } finally {
      inFlight.current = false;
    }
  }

  function messageKey(e: KeyboardEvent<HTMLTextAreaElement>) {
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
  const handleLine = `Handle @${sessionHandlePreview(spec.parentHandle, name)} · ${NEW_SESSION.handleShortCode}`;
  const unavailableId = "new-session-from-main-unavailable";

  return (
    <form ref={form} onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="field-stack">
        <fieldset disabled={pending} className="field-stack">
          <div className="grid min-w-0 gap-1.5">
            <SegmentedControl
              legend={NEW_SESSION.start.legend}
              legendVisible
              name="from"
              value={from}
              options={[
                {
                  value: "main",
                  label: NEW_SESSION.start.main,
                  unavailable: !canStartFromMain,
                  describedBy: canStartFromMain ? undefined : unavailableId,
                },
                { value: "empty", label: NEW_SESSION.start.empty },
              ]}
              onChange={(next) => {
                update({ from: next });
                // A fork failure was about From main; choosing again starts fresh.
                o.clear();
              }}
            />
            <p className="text-[0.8125rem] text-muted-foreground">
              {from === "main"
                ? NEW_SESSION.start.mainNote(spec.parentHandle)
                : NEW_SESSION.start.emptyNote}
            </p>
            {canStartFromMain ? null : (
              <p id={unavailableId} className="text-[0.8125rem] text-muted-foreground">
                {NEW_SESSION.start.mainDisabled(spec.parentHandle)}
              </p>
            )}
          </div>
          <FieldShell
            name="message"
            label={
              <>
                {NEW_SESSION.message.label}{" "}
                <span className="font-normal text-muted-foreground">
                  {NEW_SESSION.message.optional}
                </span>
              </>
            }
            help={hasMessage ? NEW_SESSION.message.withText : NEW_SESSION.message.empty}
          >
            {(a) => (
              <Textarea
                id={a.id}
                name="message"
                rows={5}
                value={message}
                placeholder={NEW_SESSION.message.placeholder}
                // It grows with its text up to 40svh, then scrolls: no resize handle (N1).
                className="max-h-[40svh] min-h-[7.5rem] resize-none"
                aria-describedby={a.describedBy}
                onChange={(e) => update({ message: e.target.value })}
                onKeyDown={messageKey}
              />
            )}
          </FieldShell>
          {noRoom ? (
            <p className="text-[0.8125rem] text-muted-foreground">
              {noRoomForName(spec.parentHandle)}
            </p>
          ) : (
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
          )}
        </fieldset>
      </SheetBody>
      <SheetFormFooter
        outcome={o.outcome}
        submitLabel={NEW_SESSION.submit}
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
          setServerLimit(undefined);
        }}
      />
    </form>
  );
}
