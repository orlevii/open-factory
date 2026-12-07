import { createContext, type ReactNode, use } from "react";
import { CONFIG_COPY } from "./messages";
import { ReadOnlyScope } from "./scope";

/** The form is a Chief of Staff's (CoS spec §3.4): `owner` when the viewer is its owner. */
export type ChiefLock = { owner: boolean };

export const ChiefLockContext = createContext<ChiefLock | null>(null);
export const useChiefLock = (): ChiefLock | null => use(ChiefLockContext);

const BuiltInContext = createContext(false);
/** Inside a section a Chief of Staff has built in. */
export const useBuiltIn = (): boolean => use(BuiltInContext);

/** A built-in section: every field read-only as text, and the section carries the one note (`Section` draws it). */
export function BuiltIn({ children }: { children: ReactNode }) {
  return (
    <BuiltInContext value={true}>
      <ReadOnlyScope>{children}</ReadOnlyScope>
    </BuiltInContext>
  );
}

/** "Built into the Chief of Staff.": a section's one note, in its note slot under the heading. */
export function BuiltInNote({ id }: { id?: string }) {
  return (
    <p id={id} className="text-[0.8125rem] leading-[1.125rem] text-muted-foreground">
      {CONFIG_COPY.chiefBuiltIn}
    </p>
  );
}
