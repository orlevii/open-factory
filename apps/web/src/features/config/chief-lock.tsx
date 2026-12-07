import { createContext, type ReactNode, use } from "react";
import { ReadOnlyScope } from "./scope";

/** The form is a Chief of Staff's (CoS spec §3.4): `owner` when the viewer is its owner. */
export type ChiefLock = { owner: boolean };

export const ChiefLockContext = createContext<ChiefLock | null>(null);
export const useChiefLock = (): ChiefLock | null => use(ChiefLockContext);

const BuiltInContext = createContext(false);
/** Inside a section a Chief of Staff has built in. */
export const useBuiltIn = (): boolean => use(BuiltInContext);

/** A built-in section: every field read-only as text, with no note of its own (the page carries the one note). */
export function BuiltIn({ children }: { children: ReactNode }) {
  return (
    <BuiltInContext value={true}>
      <ReadOnlyScope>{children}</ReadOnlyScope>
    </BuiltInContext>
  );
}
