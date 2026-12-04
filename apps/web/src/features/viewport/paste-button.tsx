import { VIEWPORT_PASTE_MAX } from "@open-factory/shared";
import { ClipboardPasteIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { platform } from "./device";
import { cutPaste } from "./paste-sink";
import { isLive, useViewport } from "./viewport-context";

/**
 * The phone's Paste (browser spec §8.6, design B5): a button in the driving strip on a touch screen and,
 * when the clipboard can't be read, its inline fallback row (`PasteRow`). One provider shares them:
 *
 * - `state.open`: the "Paste here" row is out.
 * - `actions.press()`: the button's press. With the last `focus{}` not editable it only says "Tap a text
 *   field first, then Paste." (it stays enabled: the rect can be stale). Else `clipboard.readText()`
 *   inside the tap (iOS shows its own Paste bubble), then one `paste{text}`; nothing is said, since the
 *   remote field shows it. On iOS a `NotAllowedError` is the person dismissing the bubble: nothing happens.
 *   `readText` missing, a `NotAllowedError` elsewhere (Android's denied permission) or with
 *   `clipboard-read` denied, or any other failure opens the row.
 * - `actions.send(text)`: the row's paste: one `paste{text}`, the row collapses, "Pasted · <time>".
 * - `actions.close({ ring })`: Esc or Cancel. Focus goes back to Paste, or to the keyboard field if the
 *   keyboard was up when Paste was pressed. After a paste or a tap Paste gets no focus ring (`ring` false);
 *   Esc and a keyed Cancel keep it. The row also closes when the source stops being live.
 *
 * Pasted text goes to the socket and nowhere else: never state, the DOM or the strip.
 */

type PasteContextValue = {
  state: { open: boolean };
  actions: { press(): void; send(text: string): void; close(how?: { ring?: boolean }): void };
  meta: {
    buttonRef: RefObject<HTMLButtonElement | null>;
    fieldRef: RefObject<HTMLInputElement | null>;
  };
};

const PasteContext = createContext<PasteContextValue | null>(null);

export function usePaste(): PasteContextValue {
  const v = useContext(PasteContext);
  if (!v) throw new Error("Paste parts must be inside a PasteProvider");
  return v;
}

/** The clipboard-read permission is denied (a browser that can't say: not denied). */
async function readDenied(): Promise<boolean> {
  try {
    const status = await navigator.permissions?.query({ name: "clipboard-read" as PermissionName });
    return status?.state === "denied";
  } catch {
    return false;
  }
}

/** A `NotAllowedError` is the person dismissing iOS's Paste bubble; anywhere else (Android's denied
 *  permission) or with the permission denied, it can't be read, so the row opens. */
async function dismissed(e: unknown): Promise<boolean> {
  if (!(e instanceof DOMException) || e.name !== "NotAllowedError") return false;
  if (platform() !== "ios") return false;
  return !(await readDenied());
}

export function PasteProvider({ children }: { children: ReactNode }) {
  const { state, actions: viewport, meta } = useViewport();
  const { keyboardRef } = meta;
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const fieldRef = useRef<HTMLInputElement | null>(null);
  /** The keyboard was up when Paste was pressed: focus goes back to its field. */
  const keyboardUp = useRef(false);
  const editable = state.focus?.editable;
  const editableRef = useRef(editable);
  editableRef.current = editable;

  const paste = useCallback(
    (raw: string) => {
      const { text, cut } = cutPaste(raw);
      if (text === "") return false;
      viewport.paste(text);
      if (cut) viewport.notify({ kind: "paste_truncated", max: VIEWPORT_PASTE_MAX });
      return true;
    },
    [viewport],
  );
  const restoreFocus = useCallback(
    (ring: boolean) => {
      const field = keyboardRef.current;
      if (keyboardUp.current && field) field.focus({ preventScroll: true });
      else buttonRef.current?.focus({ focusVisible: ring });
    },
    [keyboardRef],
  );
  const close = useCallback(
    ({ ring = true }: { ring?: boolean } = {}) => {
      // Focus leaves the row's field before it goes, so it never drops to the page.
      restoreFocus(ring);
      setOpen(false);
    },
    [restoreFocus],
  );
  // No source, nothing to paste into: the row goes with the Paste button.
  const live = isLive(state);
  useEffect(() => {
    if (open && !live) close({ ring: false });
  }, [open, live, close]);
  const openRow = useCallback(() => {
    // Rendered and focused inside the tap when it can be, so iOS raises the keyboard for the field.
    flushSync(() => setOpen(true));
    fieldRef.current?.focus();
  }, []);
  const press = useCallback(() => {
    if (editableRef.current === false) {
      viewport.notify({ kind: "paste_no_field" });
      return;
    }
    keyboardUp.current =
      keyboardRef.current !== null && document.activeElement === keyboardRef.current;
    const read = navigator.clipboard?.readText?.bind(navigator.clipboard);
    if (!read) {
      openRow();
      return;
    }
    read().then(
      (text) => paste(text),
      async (e: unknown) => {
        if (!(await dismissed(e))) openRow();
      },
    );
  }, [viewport, keyboardRef, paste, openRow]);
  const send = useCallback(
    (text: string) => {
      if (!paste(text)) return;
      close({ ring: false });
      viewport.notify({ kind: "pasted" });
    },
    [paste, close, viewport],
  );
  const value = useMemo<PasteContextValue>(
    () => ({
      state: { open },
      actions: { press, send, close },
      meta: { buttonRef, fieldRef },
    }),
    [open, press, send, close],
  );
  return <PasteContext.Provider value={value}>{children}</PasteContext.Provider>;
}

/** The 40px ghost Paste, in the driving strip on a touch screen while the browser is live. Pressing it
 *  doesn't take focus, so a keyboard that's up stays up (as the Keyboard toggle). */
export function PasteButton() {
  const { state } = useViewport();
  const { actions, meta } = usePaste();
  if (state.you !== "driver" || state.phase !== "driving" || !isLive(state)) return null;
  return (
    <Button
      ref={meta.buttonRef}
      variant="ghost"
      onMouseDown={(e) => e.preventDefault()}
      onClick={actions.press}
      className="h-10"
    >
      <ClipboardPasteIcon aria-hidden />
      Paste
    </Button>
  );
}
