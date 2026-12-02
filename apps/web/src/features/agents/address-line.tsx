import { cn } from "cn";
import { type FocusEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { AgentAvatar } from "@/components/agent-avatar";
import { FieldShell } from "@/components/field-shell";
import { Button, IN_FORM } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { derivedHandle } from "@/features/agents/agent-form-state";
import { useTakenNames } from "@/features/agents/derive-handle";

const EMPTY: ReadonlySet<string> = new Set();
const HELP =
  "How agents and people mention this agent, like @team-lead. Lowercase letters, numbers and hyphens.";
const EDIT_HELP = `${HELP} Everything already written shows the new handle. The old one is free for anyone.`;

/** The avatar slot. A new agent has no face yet (it comes from the ref the server makes), so it shows a plain plate. */
function Plate({
  agentRef,
  avatar,
}: {
  agentRef: string | undefined;
  avatar: AddressAvatar | undefined;
}) {
  if (agentRef === undefined || !avatar)
    return (
      <span
        aria-hidden="true"
        className="inline-block size-5 shrink-0 rounded-full border border-input bg-card"
      />
    );
  return (
    <AgentAvatar
      agentRef={agentRef}
      avatarVersion={avatar.avatarVersion}
      color={avatar.color}
      size={20}
    />
  );
}

/** What the edit line draws: the agent's own face, as the colour field shows it. */
export type AddressAvatar = {
  avatarVersion: string | null;
  color: number | null;
};

export function AddressLine({
  name,
  handle,
  handleTouched,
  onHandle,
  onResume,
  onBlur,
  error,
  suggestion,
  forceOpen,
  onOpened,
  agentRef,
  avatar,
  className,
}: {
  name: string;
  handle: string;
  handleTouched: boolean;
  onHandle: (handle: string) => void;
  /** Create mode: the handle follows the display name again (Match name, Esc, or an emptied field). */
  onResume: () => void;
  /** Leaving the handle input, with its event (the form's validate-on-blur). */
  onBlur?: (e: FocusEvent<HTMLInputElement>) => void;
  /** The handle's error; it opens the line, so the note under the input can show it. */
  error?: string;
  /** Create mode: a free handle the server would take instead of the one that is taken. */
  suggestion?: string;
  forceOpen?: boolean;
  onOpened?: () => void;
  /** Edit mode: the agent being renamed. The handle is its own, nothing derives from the name, and the help says what a rename does. */
  agentRef?: string;
  /** Edit mode: the agent's avatar and colour, so the avatar here is the one the colour field shows. */
  avatar?: AddressAvatar;
  /** The closed line's own class: a create form uses it to sit the line in the Display name's note slot. */
  className?: string;
}) {
  const edit = agentRef !== undefined;
  // Until the taken-sets answer, the derivation shows without a suffix (§6.3).
  const taken = useTakenNames(!edit);
  // Following the name: the same derivation as the form sends (effectiveHandle), base included (the line says it is taken).
  const following = !(edit || handleTouched);
  const derived = derivedHandle(name, taken ?? EMPTY);
  const shown = following ? derived.handle : handle;
  const base = following ? derived.base : undefined;
  const [open, setOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);

  // State-only guard: a force request or an error opens the field (a closed line would hide it).
  if ((forceOpen || error) && !open) setOpen(true);
  // A force request also moves focus, whether the field just opened or already was.
  useEffect(() => {
    if (!forceOpen) return;
    inputRef.current?.focus();
    onOpened?.();
  }, [forceOpen, onOpened]);

  // Create mode only: Esc collapses the field (and stops there, so the sheet stays), an empty field resumes following.
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (edit || e.key !== "Escape") return;
    e.stopPropagation();
    setOpen(false);
    onResume();
  };
  const onChange = (value: string) => {
    if (!edit && value === "") onResume();
    else onHandle(value);
  };

  if (open) {
    return (
      <div className="flex items-start gap-2">
        <span className="mt-2.5">
          <Plate agentRef={agentRef} avatar={avatar} />
        </span>
        <div className="min-w-0 flex-1">
          <FieldShell
            name="handle"
            label="Handle"
            error={error}
            help={edit ? EDIT_HELP : HELP}
            action={
              !edit && handleTouched ? (
                <Button type="button" variant="ghost" size="sm" inForm onClick={onResume}>
                  Match name
                </Button>
              ) : undefined
            }
            below={
              error && suggestion ? (
                <p className="text-muted-foreground">
                  Try{" "}
                  <button
                    type="button"
                    className={`font-mono text-foreground underline underline-offset-2 ${IN_FORM}`}
                    onClick={() => onHandle(suggestion)}
                  >
                    @{suggestion}
                  </button>
                  .
                </p>
              ) : undefined
            }
          >
            {(a) => (
              <div className="relative flex items-center">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 font-mono text-sm text-muted-foreground"
                >
                  @
                </span>
                <Input
                  id={a.id}
                  name="handle"
                  ref={inputRef}
                  aria-invalid={a.invalid || undefined}
                  aria-describedby={a.describedBy}
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  className="h-9 pl-7 font-mono"
                  value={shown}
                  onChange={(e) => onChange(e.target.value)}
                  onBlur={onBlur}
                  onKeyDown={onKeyDown}
                />
              </div>
            )}
          </FieldShell>
        </div>
      </div>
    );
  }
  return (
    <p
      className={cn(
        "flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-muted-foreground",
        className,
      )}
    >
      <Plate agentRef={agentRef} avatar={avatar} />
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {shown ? (
          <>
            Handle{" "}
            <b className="font-mono font-normal text-foreground [overflow-wrap:anywhere]">
              @{shown}
            </b>
            {base ? (
              <>
                {" "}
                <span className="whitespace-nowrap">
                  <span aria-hidden="true">·</span> @{base} is taken.
                </span>
              </>
            ) : null}
          </>
        ) : (
          "Handle: choose one"
        )}
      </span>{" "}
      <span className="whitespace-nowrap">
        <span aria-hidden="true">·</span>{" "}
        <button
          type="button"
          className={`shrink-0 whitespace-nowrap underline underline-offset-2 hover:text-foreground ${IN_FORM}`}
          // Opening the address doesn't count as leaving the Display name (DESIGN.md Validation).
          data-skip-validate
          onClick={() => setOpen(true)}
        >
          Change
        </button>
      </span>
    </p>
  );
}
