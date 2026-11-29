import { isStrictEnvDisplayName } from "@open-factory/shared";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CONFIG_COPY } from "./messages";
import { isRec } from "./tolerant";

/** Where a value's caret was when it was left: saved on blur (which also covers touch), in a ref, never in state. */
export type Caret = { start: number; end: number };

/**
 * `${NAME}` into `value` at the saved caret (else at the end), and where the caret goes after it. A caret saved before
 * a later edit shortened the value is clamped.
 */
export function insertReference(
  value: string,
  name: string,
  caret: Caret | null,
): { value: string; at: number } {
  const token = `\${${name}}`;
  const start = Math.min(caret?.start ?? value.length, value.length);
  const end = Math.max(start, Math.min(caret?.end ?? value.length, value.length));
  return { value: value.slice(0, start) + token + value.slice(end), at: start + token.length };
}

/**
 * The env names a `${NAME}` reference may use for a secret: the file's own `secrets:` map's names, sorted. Only names
 * plain enough to show (spec §6): a token pasted as a name is never offered.
 */
export function secretEnvNames(secrets: unknown): string[] {
  return isRec(secrets) ? Object.keys(secrets).filter(isStrictEnvDisplayName).sort() : [];
}

/**
 * "Insert secret" (spec §13.0), the ghost action in a value's label row. It opens a popover from its trigger with the
 * secret-backed env names this agent or profile sets (`${GH_TOKEN}` reads the env var, never a secret's key). The caller
 * inserts (`onPick`) and moves focus into its value, so the popover doesn't return focus to this trigger then.
 */
export function InsertSecret({
  label,
  names,
  onPick,
}: {
  /** "Insert secret into header value 2": rows repeat, so each trigger names its value. */
  label: string;
  /** From `secretEnvNames`. */
  names: readonly string[];
  onPick: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const picked = useRef(false);
  const pick = (name: string) => {
    picked.current = true;
    setOpen(false);
    onPick(name);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="xs" aria-label={label}>
          {CONFIG_COPY.insertSecret}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label={CONFIG_COPY.insertSecret}
        className="w-[min(18rem,calc(100vw-2rem))] gap-1 p-1"
        onCloseAutoFocus={(e) => {
          // A pick moves focus into the value: don't pull it back to the trigger.
          if (picked.current) e.preventDefault();
          picked.current = false;
        }}
      >
        {names.length === 0 ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">{CONFIG_COPY.noSecretEnv}</p>
        ) : (
          <ul aria-label="Secrets" className="grid max-h-60 overflow-y-auto overscroll-contain">
            {names.map((n) => (
              <li key={n}>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start font-mono text-[0.8125rem] [overflow-wrap:anywhere]"
                  onClick={() => pick(n)}
                >
                  {n}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
