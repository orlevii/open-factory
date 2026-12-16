import { createContext, type ReactNode, use } from "react";
import type { Store } from "~/lib/store.ts";

/** The one open store, provided once at the root (state / actions / meta, so PR3b can grow it). */
export type StoreContextValue = {
  state: Record<string, never>;
  actions: Record<string, never>;
  meta: { store: Store };
};

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ store, children }: { store: Store; children: ReactNode }) {
  return (
    <StoreContext value={{ state: {}, actions: {}, meta: { store } }}>{children}</StoreContext>
  );
}

export function useStoreContext(): StoreContextValue {
  const ctx = use(StoreContext);
  if (!ctx) throw new Error("useStoreContext outside <StoreProvider>");
  return ctx;
}
