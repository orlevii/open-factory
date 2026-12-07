import { Eye, EyeOff } from "lucide-react";
import {
  type ClipboardEvent,
  type ComponentProps,
  type FocusEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/** The value to submit: trailing whitespace and newlines are never part of a pasted secret. */
export const trimSecret = (value: string): string => value.trimEnd();

const supportsTextSecurity = () =>
  typeof CSS !== "undefined" &&
  typeof CSS.supports === "function" &&
  CSS.supports("-webkit-text-security", "disc");

// A password input's value can't hold a line feed (the browser strips it), so the fallback shows each one as
// U+2028, which it keeps and masks like any other character.
const LINE_MARK = "\u2028";
// Any line ending (CRLF, lone CR, LF) is one line break; the value handed to the parent only ever holds "\n".
const toDisplay = (v: string) => v.replace(/\r\n|\r|\n/g, LINE_MARK);
const fromDisplay = (v: string) => v.replace(/\r\n|\r/g, "\n").replaceAll(LINE_MARK, "\n");

type Props = Omit<ComponentProps<"textarea">, "value" | "onChange" | "name" | "type" | "rows"> & {
  value: string;
  onChange: (value: string) => void;
};

/**
 * A masked, multi-line secret field. Controlled; never given a `name` so password managers have nothing to latch
 * onto. The reveal eye hides the value again when focus leaves the field and when the enclosing form submits.
 * Submit `trimSecret(value)`.
 */
export function SecretTextarea({
  value,
  onChange,
  className,
  onBlur: onBlurProp,
  ...props
}: Props) {
  const [shown, setShown] = useState(false);
  const [native] = useState(supportsTextSecurity);
  const wrapRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const label = props["aria-label"];
  const caret = useRef<number | null>(null);

  useEffect(() => {
    // Read once: a field outside a <form> never re-masks on submit (B2.2 renders it inside a form).
    const form = fieldRef.current?.form;
    if (!form) return;
    const hide = () => setShown(false);
    form.addEventListener("submit", hide);
    return () => form.removeEventListener("submit", hide);
  }, []);

  useLayoutEffect(() => {
    if (caret.current === null) return;
    fieldRef.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

  const remask = (e: FocusEvent) => {
    if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) setShown(false);
  };
  const onFieldBlur = (e: FocusEvent<HTMLTextAreaElement>) => {
    onBlurProp?.(e);
    remask(e);
  };

  const shared = {
    ...props,
    onBlur: onFieldBlur,
    autoComplete: "off",
    autoCorrect: "off",
    autoCapitalize: "off",
    spellCheck: false,
    "data-1p-ignore": true,
    "data-lpignore": "true",
  } as const;

  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    props.onPaste?.(e as unknown as ClipboardEvent<HTMLTextAreaElement>);
    const el = e.currentTarget;
    const text = e.clipboardData.getData("text");
    if (!text) return;
    e.preventDefault();
    const shownValue = toDisplay(value);
    const start = el.selectionStart ?? shownValue.length;
    const end = el.selectionEnd ?? start;
    const inserted = toDisplay(text);
    caret.current = start + inserted.length;
    onChange(fromDisplay(shownValue.slice(0, start) + inserted + shownValue.slice(end)));
  };

  return (
    <div ref={wrapRef} className="relative min-w-0">
      {native ? (
        <Textarea
          {...shared}
          ref={fieldRef}
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            // One line at rest, six at most (then it scrolls): six lines of 1.25rem (1.5rem on touch) plus the 1.125rem
            // of padding and border = 8.625rem (10.125rem).
            "min-h-9 max-h-[8.625rem] pointer-coarse:max-h-[10.125rem] resize-none overflow-y-auto pr-10 font-mono leading-5 pointer-coarse:leading-6",
            !shown && "[-webkit-text-security:disc]",
            className,
          )}
        />
      ) : (
        <Input
          {...(shared as unknown as ComponentProps<"input">)}
          ref={fieldRef}
          type={shown ? "text" : "password"}
          value={toDisplay(value)}
          onChange={(e) => onChange(fromDisplay(e.target.value))}
          onPaste={paste}
          className={cn("h-9 pr-10 font-mono", className)}
        />
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={`${shown ? "Hide" : "Show"}${label ? ` ${label}` : ""}`}
        aria-pressed={shown}
        onBlur={remask}
        // Keep focus in the field, so the blur that hides the value is only ever a real leave.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShown((s) => !s)}
        className="absolute top-1 right-1"
      >
        {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </Button>
    </div>
  );
}
