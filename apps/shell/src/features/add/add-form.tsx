import { type FormEvent, useEffect, useRef, useState } from "react";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ADD, failureView } from "~/copy.ts";
import { type AddResult, runAddChecks } from "~/lib/add-checks.ts";
import { discover } from "~/lib/discovery.ts";
import { useWorkspaces } from "~/workspaces/provider.tsx";

type Passed = Extract<AddResult, { ok: true }>;
type Failed = Extract<AddResult, { ok: false }>;

const canHover = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;

/**
 * The address field and its ordered checks (design §4). Validates on submit only. A passed check calls
 * `onAdded`, which opens the workspace (stored once it signs in); the form stays busy until it settles, and a store
 * that refuses it is the storage failure.
 */
export function AddForm({
  initialServer,
  onAdded,
  onCancel,
  onOpenExisting,
}: {
  /** `/add?server=<host>`: fills the field and runs the checks on load. */
  initialServer?: string | undefined;
  onAdded: (result: Passed) => void | Promise<void>;
  /** Absent on first run. */
  onCancel?: () => void;
  /** "Open it": the workspace that is already added. */
  onOpenExisting: (host: string) => void;
}) {
  const { meta } = useWorkspaces();
  const [value, setValue] = useState(initialServer ?? "");
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState<Failed | null>(null);
  // Counts failures: keys the alert, so the same sentence twice is a new alert and is announced again.
  const [attempt, setAttempt] = useState(0);
  const [focusOnMount] = useState(canHover);
  const started = useRef(false);
  // A ref, not state: two submits in one tick both see it.
  const inFlight = useRef(false);
  // Whether a failure takes focus: yes after a click or Enter; on load only where the field autofocuses
  // (a touch keyboard shouldn't pop up unasked).
  const focusOnFailure = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const blockAction = useRef<HTMLElement>(null);

  function fail(result: Failed) {
    setFailed(result);
    setAttempt((n) => n + 1);
  }

  async function check(input: string, takeFocus: boolean) {
    if (inFlight.current) return;
    inFlight.current = true;
    focusOnFailure.current = takeFocus;
    setChecking(true);
    setFailed(null);
    try {
      const result = await runAddChecks(input, {
        discover,
        store: meta.store,
        dev: import.meta.env.DEV,
      });
      if (result.ok) {
        try {
          await onAdded(result);
        } catch {
          fail({ ok: false, failure: "storage", host: result.host, origin: result.origin });
        }
      } else fail(result);
    } finally {
      inFlight.current = false;
      setChecking(false);
    }
  }

  // After a failure: to the block's action when there is one (it's the way on), else back to the field.
  useEffect(() => {
    if (attempt === 0 || !focusOnFailure.current) return;
    (blockAction.current ?? field.current)?.focus();
  }, [attempt]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the checks run once, on load
  useEffect(() => {
    // Strict mode runs effects twice; the checks run once.
    if (started.current || !initialServer) return;
    started.current = true;
    void check(initialServer, focusOnMount);
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    void check(value, true);
  }

  const view = failed ? failureView(failed) : null;
  const note = view?.kind === "note" ? view : null;
  const block = view?.kind === "block" ? view : null;
  const external = failed?.origin;

  return (
    <form onSubmit={submit} noValidate className="grid gap-3">
      <div className="grid gap-2">
        <FormField
          ref={field}
          name="server"
          label={ADD.label}
          help={ADD.note}
          error={note?.text}
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          // 16px so iOS doesn't zoom on focus.
          className="text-base"
          placeholder={ADD.placeholder}
          value={value}
          readOnly={checking}
          autoFocus={focusOnMount}
          onChange={(e) => setValue(e.target.value)}
        />
        {/* The note line shows the error; this announces it, once per failure. */}
        {note ? (
          <p key={attempt} role="alert" className="sr-only">
            {note.text}
          </p>
        ) : null}
        {note?.useHttps || note?.retry || note?.openIt ? (
          <div className="-mt-1 -ml-2.5 pointer-coarse:-ml-3 flex gap-2">
            {note.useHttps ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                inForm
                onClick={() => {
                  setValue(note.useHttps ?? "");
                  setFailed(null);
                  // This button goes with the note: focus stays in the form, not on the page.
                  field.current?.focus();
                }}
              >
                {`Use ${note.useHttps}`}
              </Button>
            ) : null}
            {note.retry ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                inForm
                onClick={() => {
                  // The button goes while the checks run: focus waits on the field.
                  field.current?.focus();
                  void check(value, true);
                }}
              >
                {ADD.tryAgain}
              </Button>
            ) : null}
            {note.openIt && failed?.host ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                inForm
                onClick={() => failed.host && onOpenExisting(failed.host)}
              >
                {ADD.openIt}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {block ? (
        <div className="grid gap-2 text-sm">
          <p key={attempt} role="alert" className="[overflow-wrap:anywhere]">
            {block.text}
          </p>
          <div className="-ml-2.5 pointer-coarse:-ml-3">
            {block.action.kind === "link" && external ? (
              <Button asChild variant="ghost" size="sm" inForm>
                <a
                  ref={(el) => {
                    blockAction.current = el;
                  }}
                  href={external}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {block.action.label}
                </a>
              </Button>
            ) : (
              <Button
                ref={(el) => {
                  blockAction.current = el;
                }}
                type="button"
                variant="ghost"
                size="sm"
                inForm
                onClick={() => window.location.reload()}
              >
                {block.action.label}
              </Button>
            )}
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-3">
        {/* aria-disabled, not disabled: a disabled button drops focus to the page. check() refuses the repeat. */}
        <Button
          type="submit"
          aria-disabled={checking || undefined}
          aria-busy={checking || undefined}
        >
          {checking ? <Spinner size="text" /> : null}
          {checking ? ADD.checking : ADD.continue}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {ADD.cancel}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
