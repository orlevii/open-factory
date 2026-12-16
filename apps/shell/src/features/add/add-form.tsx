import { CircleAlert } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { ADD, failureView } from "~/copy.ts";
import { type AddResult, runAddChecks } from "~/lib/add-checks.ts";
import { discover } from "~/lib/discovery.ts";
import { useStoreContext } from "~/workspaces/store-context.tsx";

type Passed = Extract<AddResult, { ok: true }>;
type Failed = Extract<AddResult, { ok: false }>;

const canHover = () =>
  typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;

/**
 * The address field and its ordered checks (design §4). Validates on submit only. A passed check calls
 * `onAdded`; storing the workspace and framing its sign-in is the caller's (PR3b).
 */
export function AddForm({
  initialServer,
  onAdded,
  onCancel,
  onOpenExisting,
}: {
  /** `/add?server=<host>`: fills the field and runs the checks on load. */
  initialServer?: string | undefined;
  onAdded: (result: Passed) => void;
  /** Absent on first run. */
  onCancel?: () => void;
  /** "Open it": the workspace that is already added. */
  onOpenExisting: (host: string) => void;
}) {
  const { meta } = useStoreContext();
  const [value, setValue] = useState(initialServer ?? "");
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState<Failed | null>(null);
  const [focusOnMount] = useState(canHover);
  const started = useRef(false);

  async function check(input: string) {
    setChecking(true);
    setFailed(null);
    try {
      const result = await runAddChecks(input, {
        discover,
        store: meta.store,
        dev: import.meta.env.DEV,
      });
      if (result.ok) onAdded(result);
      else setFailed(result);
    } finally {
      setChecking(false);
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the checks run once, on load
  useEffect(() => {
    // Strict mode runs effects twice; the checks run once.
    if (started.current || !initialServer) return;
    started.current = true;
    void check(initialServer);
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!checking) void check(value);
  }

  const view = failed ? failureView(failed) : null;
  const note = view?.kind === "note" ? view : null;
  const block = view?.kind === "block" ? view : null;
  const external = failed?.origin;

  return (
    <form onSubmit={submit} noValidate className="grid gap-3">
      <div className="grid gap-2">
        <Label htmlFor="server">{ADD.label}</Label>
        <Input
          id="server"
          name="server"
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          // 16px so iOS doesn't zoom on focus.
          className="h-9 text-base"
          placeholder={ADD.placeholder}
          value={value}
          readOnly={checking}
          autoFocus={focusOnMount}
          aria-invalid={note ? true : undefined}
          aria-describedby="server-note"
          onChange={(e) => setValue(e.target.value)}
        />
        {/* One reserved line: an error replaces the help in place, so nothing below moves. */}
        <p
          id="server-note"
          role={note ? "alert" : undefined}
          className={`min-h-[1.125rem] text-[0.8125rem] leading-[1.125rem] ${note ? "text-destructive" : "text-muted-foreground"}`}
        >
          {note ? (
            <span className="flex items-start gap-1.5">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{note.text}</span>
            </span>
          ) : (
            ADD.note
          )}
        </p>
        {note?.useHttps || note?.retry || note?.openIt ? (
          <div className="-mt-1 flex gap-2">
            {note.useHttps ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setValue(note.useHttps ?? "");
                  setFailed(null);
                }}
              >
                {`Use ${note.useHttps}`}
              </Button>
            ) : null}
            {note.retry ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => void check(value)}>
                {ADD.tryAgain}
              </Button>
            ) : null}
            {note.openIt && failed?.host ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => failed.host && onOpenExisting(failed.host)}
              >
                {ADD.openIt}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {block ? (
        <div role="alert" className="grid gap-2 text-sm">
          <p className="[overflow-wrap:anywhere]">{block.text}</p>
          <div>
            {block.action.kind === "link" && external ? (
              <Button asChild variant="outline" size="sm">
                <a href={external} target="_blank" rel="noopener noreferrer">
                  {block.action.label}
                </a>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => window.location.reload()}
              >
                {block.action.label}
              </Button>
            )}
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-3">
        <Button type="submit" className="h-9" disabled={checking}>
          {checking ? <Spinner size="text" /> : null}
          {checking ? ADD.checking : ADD.continue}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" className="h-9" onClick={onCancel}>
            {ADD.cancel}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
